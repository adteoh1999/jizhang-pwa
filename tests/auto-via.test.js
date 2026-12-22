// Task 8（auto）：App 下载 via、只补 via、编辑照抄。
// via 是服务器说了算的栏位（TNG 通知自动记的账是 'tng'）：App 只下载、绝不上传；本机任何写入都不能把它弄丢。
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
// 远端列（服务器回的形状）；没给 via 就是「旧版 App 拉的样子」（没有 via 键）
const remoteTx = (o = {}) => ({
  id: ID, kind: 'expense', amount_minor: 4200, category_id: 'food', occurred_on: '2026-11-21', note: '假店甲',
  created_at: '2026-11-21T01:02:03.456789+00:00', updated_at: '2026-11-25T12:00:00.123456+00:00', deleted: false,
  server_updated_at: '2026-11-25T12:00:00.223456+00:00', user_id: 'u-1', source: 'bot', ...o,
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

// ---------- 栏位：上传不含 via、下载含 via ----------
test('栏位：上传栏位没有 via；下载栏位＝上传栏位，只有 transactions 多 via、source、pocket_id', () => {
  assert.ok(!UPLOAD_COLUMNS.transactions.includes('via'));
  for (const t of Object.keys(UPLOAD_COLUMNS)) assert.ok(!UPLOAD_COLUMNS[t].includes('via'), t);
  assert.deepEqual([...PULL_COLUMNS.transactions], [...UPLOAD_COLUMNS.transactions, 'via', 'source', 'pocket_id']);
  assert.deepEqual([...PULL_COLUMNS.categories], [...UPLOAD_COLUMNS.categories]);
  assert.deepEqual([...PULL_COLUMNS.category_keywords], [...UPLOAD_COLUMNS.category_keywords]);
  assert.deepEqual(Object.keys(PULL_COLUMNS).sort(), Object.keys(UPLOAD_COLUMNS).sort());
  assert.ok(Object.isFrozen(PULL_COLUMNS) && Object.isFrozen(PULL_COLUMNS.transactions));
});

test('selectPage：账目的 select= 含 via；分类、关键词不含', async () => {
  const f = recorder();
  await selectPage(f, 'transactions', {}, 'tok');
  await selectPage(f, 'categories', {}, 'tok');
  await selectPage(f, 'category_keywords', {}, 'tok');
  const sel = f.calls.map((c) => new URL(c.url).searchParams.get('select').split(','));
  assert.ok(sel[0].includes('via'), sel[0].join(','));
  assert.deepEqual(sel[0], [...UPLOAD_COLUMNS.transactions, 'via', 'source', 'pocket_id', 'server_updated_at']);
  assert.ok(!sel[1].includes('via'));
  assert.ok(!sel[2].includes('via'));
});

test('upsertRows：本机列带 via 也不上传（body 与 columns= 都没有 via）', async () => {
  const f = recorder([]);
  const row = {
    id: ID, kind: 'expense', amount_minor: 1, category_id: 'food', occurred_on: '2026-11-20', note: '',
    created_at: '2026-11-20T00:00:00.000Z', updated_at: '2026-11-20T00:00:00.000Z', deleted: false, dirty: 1, via: 'tng',
  };
  await upsertRows(f, 'transactions', [row], 'tok');
  const { url, init } = f.calls[0];
  const columns = new URL(url).searchParams.get('columns').split(',');
  assert.ok(!columns.includes('via'), columns.join(','));
  const body = JSON.parse(init.body);
  assert.ok(!('via' in body[0]));
  assert.ok(!init.body.includes('via'));
});

// ---------- applyRemote：下载 via ----------
test('applyRemote：远端新列带 via tng → 本机（资料库与快取）有 via', async () => {
  const { db, store } = await setup();
  assert.equal(await apply(store, [remoteTx({ via: 'tng' })]), 1);
  assert.equal((await rowOf(db)).via, 'tng');
  assert.equal(cached(store).via, 'tng');
  assert.equal((await rowOf(db)).dirty, 0);
});

test('applyRemote：远端 via 是 null 或没有 via 键 → 本机不放 via 键（不是 null）', async () => {
  const { db, store } = await setup();
  assert.equal(await apply(store, [remoteTx({ via: null }), remoteTx({ id: fakeUuid(901) })]), 2);
  for (const id of [ID, fakeUuid(901)]) {
    assert.ok(!('via' in (await rowOf(db, id))), id);
    assert.ok(!('via' in cached(store, id)), id);
  }
});

test('applyRemote：远端 via 不合格（TNG!、太短、太长、数字、空白、换行…）→ 当 null、不放键；边界内的照收', async () => {
  const { db, store } = await setup();
  const bad = ['TNG!', 'Tng', 't', 'a' + 'b'.repeat(20), 123, ' tng', 'tng ', 'tng\n', '1tng', '_tng', 'tng-x', '', true, { v: 'tng' }];
  const good = ['ab', 'a' + 'b'.repeat(19), 'apple_pay2', 'tng'];
  const rows = [...bad, ...good].map((via, i) => remoteTx({ id: fakeUuid(100 + i), via }));
  assert.equal(await apply(store, rows), rows.length);
  for (let i = 0; i < bad.length; i++) {
    const r = await rowOf(db, fakeUuid(100 + i));
    assert.ok(!('via' in r), `不合格的 ${JSON.stringify(bad[i])} 不该留下`);
  }
  for (let i = 0; i < good.length; i++) {
    assert.equal((await rowOf(db, fakeUuid(100 + bad.length + i))).via, good[i]);
  }
});

test('applyRemote：分类表的远端列就算带 via 也不收（via 只属于账目）', async () => {
  const { db, store } = await setup();
  const n = await store.applyRemote('categories', [{
    id: 'c-new', kind: 'expense', name: '假分类', icon: 'paw', sort: 9, updated_at: '2026-11-25T12:00:00+00:00',
    deleted: false, server_updated_at: '2026-11-25T12:00:00+00:00', via: 'tng',
  }], { owner: 'u-1' });
  assert.equal(n, 1);
  const c = (await db.getAll('categories')).find((r) => r.id === 'c-new');
  assert.ok(!('via' in c));
});

// ---------- applyRemote：只补 via（整列不采用时） ----------
test('只补 via：旧版先拉过（本机同 id、时间相同、没 via）→ 只补 via，dirty、updated_at、其他栏都不变；算 1 笔、通知画面', async () => {
  const { db, store } = await setup();
  assert.equal(await apply(store, [remoteTx()]), 1); // 旧版 App 拉的：没有 via
  const before = await rowOf(db);
  assert.ok(!('via' in before));
  let hits = 0;
  store.subscribe(() => hits++);
  const calls = db.calls.length;
  const n = await apply(store, [remoteTx({ via: 'tng', note: '远端别的栏也不该被拿来盖', amount_minor: 1 })],
    { meta: { 'cursor:transactions': { ts: 'T', id: 'I' } } });
  assert.equal(n, 1); // sync.js 只有 adopted > 0 才通知画面：只补 via 也要算
  assert.equal(hits, 1);
  assert.equal(db.calls.length - calls, 1); // via 与游标同一次写入
  assert.deepEqual(await rowOf(db), { ...before, via: 'tng' });
  assert.deepEqual({ ...cached(store) }, { ...before, via: 'tng' });
  assert.deepEqual(await store.getMeta('cursor:transactions'), { ts: 'T', id: 'I' });
});

test('只补 via：本机 dirty 1（有 sync_error）、远端较旧但带 via → 只补 via，dirty 仍 1，sync_error 与其他栏不动', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx()]);
  const mine = await store.saveTransaction({ id: ID, kind: 'expense', amountMinor: 7, categoryId: 'food', occurredOn: '2026-11-20', note: '我改的' });
  await store.markSyncError('transactions', ID, '23514', mine.updated_at);
  const before = await rowOf(db);
  assert.equal(before.dirty, 1);
  assert.ok(before.sync_error);
  const n = await apply(store, [remoteTx({ via: 'tng' })]); // 远端 updated_at 比本机旧
  assert.equal(n, 1);
  const after = await rowOf(db);
  assert.deepEqual(after, { ...before, via: 'tng' });
  assert.equal(after.dirty, 1);
  assert.equal(after.amount_minor, 7);
  assert.deepEqual(after.sync_error, before.sync_error);
  assert.equal(store.syncCounts().txErrors, 1);
});

test('只补 via：本机 dirty 1（没 sync_error）、远端较旧带 via → 补 via 后仍待上传，上传内容没有 via', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx()]);
  await store.saveTransaction({ id: ID, kind: 'expense', amountMinor: 8, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  assert.equal(await apply(store, [remoteTx({ via: 'tng' })]), 1);
  const pending = await store.pendingRows('transactions');
  assert.deepEqual(pending.map((r) => r.id), [ID]);
  assert.equal(pending[0].via, 'tng');
  assert.equal(pending[0].amount_minor, 8);
  const f = recorder([]);
  await upsertRows(f, 'transactions', pending, 'tok');
  assert.ok(!f.calls[0].init.body.includes('via'));
  assert.equal((await rowOf(db)).dirty, 1);
});

test('不写入：本机没 via 键、远端 via 是 null（或没 via 键）、时间相同 → 不写、回 0（回退／完整对账不重写整本）', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx()]);
  let hits = 0;
  store.subscribe(() => hits++);
  const calls = db.calls.length;
  assert.equal(await apply(store, [remoteTx({ via: null })]), 0);
  assert.equal(await apply(store, [remoteTx()]), 0);
  assert.equal(await apply(store, [remoteTx({ via: 'BAD!' })]), 0); // 不合格＝null，一样不写
  assert.equal(db.calls.length, calls);
  assert.equal(hits, 0);
  assert.ok(!('via' in (await rowOf(db))));
});

test('不写入：本机已有 via tng、远端也是 tng、时间相同 → 不写、回 0；带游标时只写游标', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx({ via: 'tng' })]);
  const calls = db.calls.length;
  assert.equal(await apply(store, [remoteTx({ via: 'tng' })]), 0);
  assert.equal(db.calls.length, calls);
  assert.equal(await apply(store, [remoteTx({ via: 'tng' })], { meta: { 'cursor:transactions': { ts: 'T', id: 'I' } } }), 0);
  assert.deepEqual(db.calls.slice(calls), [['meta']]);
});

test('服务器说了算：本机 via tng、远端时间相同但 via 是 null → 本机去掉 via 键，其他不动、算 1 笔', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx({ via: 'tng' })]);
  const before = await rowOf(db);
  assert.equal(await apply(store, [remoteTx({ via: null })]), 1);
  const { via: _drop, ...rest } = before;
  assert.deepEqual(await rowOf(db), rest);
});

test('只补 via 也算进回传笔数（混合：1 笔补 via、1 笔新列、1 笔没变化 → 2）；silent 照算但不通知', async () => {
  const { store } = await setup();
  await apply(store, [remoteTx(), remoteTx({ id: fakeUuid(901), via: 'tng' })]);
  let hits = 0;
  store.subscribe(() => hits++);
  const n = await apply(store, [remoteTx({ via: 'tng' }), remoteTx({ id: fakeUuid(902) }), remoteTx({ id: fakeUuid(901), via: 'tng' })], { silent: true });
  assert.equal(n, 2);
  assert.equal(hits, 0);
  assert.equal(cached(store).via, 'tng');
});

test('远端严格较新（盖掉本机 dirty）→ 整列采用并带 via，dirty 0', async () => {
  const { db, store } = await setup();
  await apply(store, [remoteTx()]);
  await store.saveTransaction({ id: ID, kind: 'expense', amountMinor: 7, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  assert.equal(await apply(store, [remoteTx({ via: 'tng', updated_at: '2026-11-26T00:00:00+00:00', amount_minor: 9900 })]), 1);
  const row = await rowOf(db);
  assert.deepEqual([row.via, row.dirty, row.amount_minor], ['tng', 0, 9900]);
});

// ---------- buildTransaction：编辑照抄 ----------
const ctx = { now: new Date('2026-11-26T00:00:00.000Z'), uuid: () => fakeUuid(1) };
const inp = (o = {}) => ({ kind: 'expense', amountMinor: 300, categoryId: 'food', occurredOn: '2026-11-20', note: '', ...o });
const oldRec = (o = {}) => ({
  id: ID, kind: 'expense', amount_minor: 100, category_id: 'food', occurred_on: '2026-11-19', note: '',
  created_at: '2026-11-19T00:00:00.000Z', updated_at: '2026-11-19T00:00:00.000Z', deleted: false, dirty: 0, ...o,
});

test('buildTransaction：旧记录有字串 via → 回传带同一个 via；没有旧记录／旧记录没 via → 没有 via 键', () => {
  assert.equal(buildTransaction(inp({ id: ID }), oldRec({ via: 'tng' }), ctx).via, 'tng');
  assert.ok(!('via' in buildTransaction(inp(), null, ctx)));
  assert.ok(!('via' in buildTransaction(inp({ id: ID }), oldRec(), ctx)));
  assert.ok(!('via' in buildTransaction(inp({ id: ID }), oldRec({ via: null }), ctx)));
  assert.ok(!('via' in buildTransaction(inp({ id: ID }), oldRec({ via: 5 }), ctx)));
});

test('buildTransaction：App 自己不能设 via（input 带 via 也不理）', () => {
  assert.ok(!('via' in buildTransaction(inp({ via: 'tng' }), null, ctx)));
  assert.equal(buildTransaction(inp({ id: ID, via: 'evil' }), oldRec({ via: 'tng' }), ctx).via, 'tng');
});

// ---------- 本机写入路径都保留 via ----------
async function withTngRow() {
  const { db, store } = await setup();
  await apply(store, [remoteTx({ via: 'tng' })]);
  return { db, store };
}

test('编辑（saveTransaction 同 id）→ via 还在；上传写回（markUploaded）后也还在', async () => {
  const { db, store } = await withTngRow();
  const rec = await store.saveTransaction({ id: ID, kind: 'expense', amountMinor: 5555, categoryId: 'food', occurredOn: '2026-11-22', note: '改过' });
  assert.equal(rec.via, 'tng');
  assert.equal((await rowOf(db)).via, 'tng');
  assert.equal(cached(store).via, 'tng');
  assert.equal((await rowOf(db)).amount_minor, 5555);
  const sent = await store.pendingRows('transactions');
  await store.markUploaded('transactions', sent, [{ id: ID, updated_at: '2026-11-27T00:00:00.000000+00:00' }]);
  const row = await rowOf(db);
  assert.deepEqual([row.via, row.dirty, row.updated_at], ['tng', 0, '2026-11-27T00:00:00.000Z']);
});

test('CSV 导入同 id（较新）→ 盖掉内容但 via 还在', async () => {
  const { db, store } = await withTngRow();
  const csv = `id,date,kind,amount,category,note,updated_at\n${ID},2026-11-22,expense,50.00,餐饮,假店乙,2026-11-26T00:00:00.000Z\n`;
  const { plan, imported } = store.previewImport(csv);
  assert.equal(imported, 1);
  await store.applyImport(plan);
  const row = await rowOf(db);
  assert.deepEqual([row.via, row.amount_minor, row.note, row.dirty], ['tng', 5000, '假店乙', 1]);
  assert.equal(cached(store).via, 'tng');
});

test('删除（markDeleted）、还原（markRestored）→ via 都还在', async () => {
  const { db, store } = await withTngRow();
  await store.deleteTransaction(ID);
  let row = await rowOf(db);
  assert.deepEqual([row.deleted, row.via], [true, 'tng']);
  await store.restoreTransaction(ID);
  row = await rowOf(db);
  assert.deepEqual([row.deleted, row.via], [false, 'tng']);
  assert.equal(cached(store).via, 'tng');
});

test('删除后 CSV 导入同 id（复活）→ via 还在', async () => {
  const { db, store } = await withTngRow();
  await store.deleteTransaction(ID);
  const csv = `id,date,kind,amount,category,note,updated_at\n${ID},2026-11-22,expense,1.00,餐饮,,2026-11-20T00:00:00.000Z\n`;
  const { plan, imported } = store.previewImport(csv);
  assert.equal(imported, 1);
  await store.applyImport(plan);
  const row = await rowOf(db);
  assert.deepEqual([row.deleted, row.via], [false, 'tng']);
});
