// 小轮 B2：App 下载 source（服务器的「谁记的」：manual／bot／import）、只补 source、编辑照抄。
// 本机只留 'bot'（账单列的「AI」小标签要用）；其他值一律不放键。规则跟 via 一样：只下载、绝不上传、不参加新旧比较。
// 测试资料一律假店名、假 uuid。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectPage, upsertRows, UPLOAD_COLUMNS, PULL_COLUMNS } from '../js/rest.js';
import { createStore } from '../js/store.js';
import { buildTransaction } from '../js/model.js';
import { createMemoryDb } from './helpers/memory-db.js';

const fakeUuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ID = fakeUuid(900);

async function setup() {
  let n = 0;
  let t = Date.parse('2026-11-25T10:00:00.000Z');
  const db = createMemoryDb();
  const store = createStore({ db, now: () => new Date((t += 1000)), uuid: () => fakeUuid(++n) });
  await store.init();
  await store.setMeta('owner_user_id', 'u-1');
  return { db, store };
}
// 远端列（服务器回的形状）；没给 source 就是「旧版 App 拉的样子」（没有 source 键）
const remoteTx = (o = {}) => ({
  id: ID, kind: 'expense', amount_minor: 4200, category_id: 'food', occurred_on: '2026-11-21', note: '假店甲',
  created_at: '2026-11-21T01:02:03.456789+00:00', updated_at: '2026-11-25T12:00:00.123456+00:00', deleted: false,
  server_updated_at: '2026-11-25T12:00:00.223456+00:00', user_id: 'u-1', ...o,
});
const rowOf = async (db, id = ID) => (await db.getAll('transactions')).find((r) => r.id === id);
const cached = (store, id = ID) => store.transactions().find((t) => t.id === id);
const apply = (store, rows, o = {}) => store.applyRemote('transactions', rows, { owner: 'u-1', ...o });

function recorder(body = []) {
  const calls = [];
  const f = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify(body), { status: 200 }); };
  f.calls = calls;
  return f;
}

// ---------- 栏位 ----------
test('栏位：上传栏位都没有 source；下载只有 transactions 有', () => {
  for (const t of Object.keys(UPLOAD_COLUMNS)) assert.ok(!UPLOAD_COLUMNS[t].includes('source'), t);
  assert.ok(PULL_COLUMNS.transactions.includes('source'));
  for (const t of Object.keys(PULL_COLUMNS)) if (t !== 'transactions') assert.ok(!PULL_COLUMNS[t].includes('source'), t);
});

test('selectPage：账目的 select= 含 source；分类不含', async () => {
  const f = recorder();
  await selectPage(f, 'transactions', {}, 'tok');
  await selectPage(f, 'categories', {}, 'tok');
  const sel = f.calls.map((c) => new URL(c.url).searchParams.get('select').split(','));
  assert.ok(sel[0].includes('source'), sel[0].join(','));
  assert.ok(!sel[1].includes('source'));
});

test('upsertRows：本机列带 source 也不上传（body 与 columns= 都没有）', async () => {
  const f = recorder([]);
  const row = {
    id: ID, kind: 'expense', amount_minor: 1, category_id: 'food', occurred_on: '2026-11-20', note: '',
    created_at: '2026-11-20T00:00:00.000Z', updated_at: '2026-11-20T00:00:00.000Z', deleted: false, dirty: 1, source: 'bot',
  };
  await upsertRows(f, 'transactions', [row], 'tok');
  const { url, init } = f.calls[0];
  assert.ok(!new URL(url).searchParams.get('columns').split(',').includes('source'));
  assert.ok(!('source' in JSON.parse(init.body)[0]));
});

// ---------- applyRemote：下载 ----------
test('applyRemote：远端新列 source bot → 本机（资料库与快取）有 source', async () => {
  const { db, store } = await setup();
  assert.equal(await apply(store, [remoteTx({ source: 'bot' })]), 1);
  assert.equal((await rowOf(db)).source, 'bot');
  assert.equal(cached(store).source, 'bot');
});

test('applyRemote：manual、import、没给、怪值 → 本机不放 source 键', async () => {
  const { db, store } = await setup();
  const vals = ['manual', 'import', null, undefined, 'BOT', 'bot ', '', 1, true, { v: 'bot' }, ['bot']];
  assert.equal(await apply(store, vals.map((source, i) => remoteTx({ id: fakeUuid(100 + i), source }))), vals.length);
  for (let i = 0; i < vals.length; i++) assert.ok(!('source' in (await rowOf(db, fakeUuid(100 + i)))), JSON.stringify(vals[i]));
});

test('applyRemote：分类表的远端列就算带 source 也不收', async () => {
  const { db, store } = await setup();
  await store.applyRemote('categories', [{
    id: 'c-new', kind: 'expense', name: '假分类', icon: 'paw', sort: 9, updated_at: '2026-11-25T12:00:00+00:00',
    deleted: false, server_updated_at: '2026-11-25T12:00:00+00:00', source: 'bot',
  }], { owner: 'u-1' });
  assert.ok(!('source' in (await db.getAll('categories')).find((r) => r.id === 'c-new')));
});

// ---------- applyRemote：只补（整列不采用时） ----------
test('只补 source：旧版先拉过（时间相同、本机没 source）→ 只补这一栏，其他栏都不变；算 1 笔、通知画面、跟游标同一次写入', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx()]);
  const before = await rowOf(db);
  assert.ok(!('source' in before));
  let hits = 0;
  store.subscribe(() => hits++);
  const calls = db.calls.length;
  const n = await apply(store, [remoteTx({ source: 'bot', note: '远端别的栏不该被拿来盖', amount_minor: 1 })],
    { meta: { 'cursor:transactions': { ts: 'T', id: 'I' } } });
  assert.equal(n, 1);
  assert.equal(hits, 1);
  assert.equal(db.calls.length - calls, 1);
  assert.deepEqual(await rowOf(db), { ...before, source: 'bot' });
  assert.deepEqual({ ...cached(store) }, { ...before, source: 'bot' });
});

test('只补 source：本机有没上传的修改（dirty 1、有 sync_error）、远端较旧 → 修改、dirty、updated_at、sync_error 都不动', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx()]);
  const mine = await store.saveTransaction({ id: ID, kind: 'expense', amountMinor: 7, categoryId: 'food', occurredOn: '2026-11-20', note: '我改的' });
  await store.markSyncError('transactions', ID, '23514', mine.updated_at);
  const before = await rowOf(db);
  assert.equal(await apply(store, [remoteTx({ source: 'bot' })]), 1);
  assert.equal(before.dirty, 1);
  assert.deepEqual(await rowOf(db), { ...before, source: 'bot' });
});

test('只补 source 时本机的 via 不会掉；只补 via 时本机的 source 不会掉', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx({ via: 'tng' }), remoteTx({ id: fakeUuid(901), source: 'bot' })]);
  assert.equal(await apply(store, [remoteTx({ via: 'tng', source: 'bot' }), remoteTx({ id: fakeUuid(901), source: 'bot', via: 'applepay' })]), 2);
  const a = await rowOf(db);
  const b = await rowOf(db, fakeUuid(901));
  assert.deepEqual([a.via, a.source], ['tng', 'bot']);
  assert.deepEqual([b.via, b.source], ['applepay', 'bot']);
});

test('via 与 source 同时变 → 一次补好、只算 1 笔', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx()]);
  const before = await rowOf(db);
  assert.equal(await apply(store, [remoteTx({ via: 'tng', source: 'bot' })]), 1);
  assert.deepEqual(await rowOf(db), { ...before, via: 'tng', source: 'bot' });
});

test('不写入：两边一样（都是 bot；或本机没有、远端 manual／没给）→ 不写、回 0（完整对账不重写整本）', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx({ source: 'bot' }), remoteTx({ id: fakeUuid(901), source: 'manual' })]);
  const calls = db.calls.length;
  assert.equal(await apply(store, [remoteTx({ source: 'bot' }), remoteTx({ id: fakeUuid(901), source: 'manual' })]), 0);
  assert.equal(await apply(store, [remoteTx({ id: fakeUuid(901), source: 'import' }), remoteTx({ id: fakeUuid(901) })]), 0);
  assert.equal(db.calls.length, calls);
});

test('服务器说了算：本机 bot、远端时间相同但是 manual → 本机拿掉 source 键，其他不动', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx({ source: 'bot', via: 'tng' })]);
  const { source: _drop, ...rest } = await rowOf(db);
  assert.equal(await apply(store, [remoteTx({ source: 'manual', via: 'tng' })]), 1);
  assert.deepEqual(await rowOf(db), rest);
});

test('远端严格较新 → 整列采用并带 source', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx()]);
  assert.equal(await apply(store, [remoteTx({ source: 'bot', updated_at: '2026-11-26T00:00:00+00:00', amount_minor: 9900 })]), 1);
  const row = await rowOf(db);
  assert.deepEqual([row.source, row.dirty, row.amount_minor], ['bot', 0, 9900]);
});

// ---------- 本机写入路径都保留 ----------
const ctx = { now: new Date('2026-11-26T00:00:00.000Z'), uuid: () => fakeUuid(1) };
const inp = (o = {}) => ({ kind: 'expense', amountMinor: 300, categoryId: 'food', occurredOn: '2026-11-20', note: '', ...o });
const oldRec = (o = {}) => ({
  id: ID, kind: 'expense', amount_minor: 100, category_id: 'food', occurred_on: '2026-11-19', note: '',
  created_at: '2026-11-19T00:00:00.000Z', updated_at: '2026-11-19T00:00:00.000Z', deleted: false, dirty: 0, ...o,
});

test('buildTransaction：旧记录 source 是 bot → 照抄；没有旧记录、旧记录没有或是别的值 → 不放键', () => {
  assert.equal(buildTransaction(inp({ id: ID }), oldRec({ source: 'bot' }), ctx).source, 'bot');
  assert.ok(!('source' in buildTransaction(inp(), null, ctx)));
  for (const source of [undefined, null, 'manual', 5]) assert.ok(!('source' in buildTransaction(inp({ id: ID }), oldRec({ source }), ctx)), String(source));
});

test('buildTransaction：App 自己不能设 source（input 带也不理）', () => {
  assert.ok(!('source' in buildTransaction(inp({ source: 'bot' }), null, ctx)));
});

test('buildTransaction：AI 记账新增的（byAi: true）标 bot；改旧账时不会凭空多出来；别的值不理', () => {
  assert.equal(buildTransaction(inp({ byAi: true }), null, ctx).source, 'bot');
  assert.ok(!('byAi' in buildTransaction(inp({ byAi: true }), null, ctx)));
  assert.ok(!('source' in buildTransaction(inp({ id: ID, byAi: true }), oldRec(), ctx)));
  for (const byAi of ['x', 1, false, null]) assert.ok(!('source' in buildTransaction(inp({ byAi }), null, ctx)), String(byAi));
});

test('upsertRows：开了 source 才多这一栏（排在 pocket_id 后面）；别的表开了也不多', async () => {
  const f = recorder([]);
  const row = { ...oldRec({ source: 'bot' }), updated_at: '2026-11-20T00:00:00.000Z' };
  await upsertRows(f, 'transactions', [row], 'tok', { source: true });
  await upsertRows(f, 'transactions', [row], 'tok', { pocket: true, source: true });
  await upsertRows(f, 'categories', [], 'tok', { source: true });
  const cols = f.calls.map((c) => new URL(c.url).searchParams.get('columns'));
  assert.ok(cols[0].endsWith(',deleted,source'), cols[0]);
  assert.ok(cols[1].endsWith(',deleted,pocket_id,source'), cols[1]);
  assert.equal(cols[2], UPLOAD_COLUMNS.categories.join(','));
  assert.equal(JSON.parse(f.calls[0].init.body)[0].source, 'bot');
  assert.deepEqual([JSON.parse(f.calls[1].init.body)[0]].map((r) => [r.pocket_id, r.source]), [[null, 'bot']]);
});

test('编辑、删除、还原、上传写回、CSV 导入同 id → source 都还在', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx({ source: 'bot' })]);
  const steps = [
    ['编辑', () => store.saveTransaction({ id: ID, kind: 'expense', amountMinor: 5555, categoryId: 'transport', occurredOn: '2026-11-22', note: '改过' })],
    ['删除', () => store.deleteTransaction(ID)],
    ['还原', () => store.restoreTransaction(ID)],
    ['上传写回', async () => store.markUploaded('transactions', await store.pendingRows('transactions'), [{ id: ID, updated_at: '2026-11-27T00:00:00.000000+00:00' }])],
    ['CSV 导入', () => store.applyImport(store.previewImport(`id,date,kind,amount,category,note,updated_at\n${ID},2026-11-22,expense,50.00,餐饮,假店乙,2026-11-28T00:00:00.000Z\n`).plan)],
  ];
  for (const [name, run] of steps) {
    await run();
    assert.equal((await rowOf(db)).source, 'bot', name);
    if (name !== '删除') assert.equal(cached(store).source, 'bot', name); // 删掉的不在 transactions() 里
  }
  assert.equal((await rowOf(db)).amount_minor, 5000, 'CSV 那步真的有盖掉内容');
});
