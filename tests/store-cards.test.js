// 第 4 件 Task 6：rest 的卡片栏位与主键、store 的卡片「表」（本机存在 meta 的 card:<id>，值带 ledgerId）与账号流程。
// db 永远看不到 cards 键：卡片写入换成 meta 的 card:<id>；载入时 ledgerId 对不上的是「旧卡片键」，下一次核对账本的写入一起删掉。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { ValidationError } from '../js/model.js';
import { UPLOAD_COLUMNS, PULL_COLUMNS, TABLE_KEY, upsertRows, selectPage } from '../js/rest.js';
import { SUPABASE_URL } from '../js/config.js';

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const L1 = 'ledger-1';
const OLD = 'ledger-0';
let clock = Date.parse('2026-12-05T10:00:00.000Z');
const now = () => new Date(clock);

// meta：init 之前先写进资料库的键（ledgerId、owner、预先放好的 card:*）
async function setup({ meta = {}, uuid } = {}) {
  let n = 0;
  const db = createMemoryDb();
  if (Object.keys(meta).length) await db.write({ meta });
  const before = db.calls.length;
  const store = createStore({ db, now, ...(uuid === null ? {} : { uuid: uuid || (() => U(++n)) }) });
  await store.init();
  return { db, store, initCalls: db.calls.slice(before) };
}
// 记下每一次送给 db.write 的 changes（深拷贝）
function spy(db) {
  const seen = [];
  const write = db.write.bind(db);
  db.write = (c) => { seen.push(structuredClone(c)); return write(c); };
  return seen;
}
const cardKeys = (db) => db.metaKeys().filter((k) => k.startsWith('card:'));
const key = (id) => `card:${id}`;
// 资料库里的一张卡（同步拉回来的形状＋dirty）
const rawCard = (id, o = {}) => ({
  id, kind: 'credit', type: '信用卡', name: '旧卡', first4: '', last4: '', due_kind: 'none', due_month: null, due_day: null,
  amount_minor: null, record_expense: false, category_id: 'bills', note: '', paid_through: '', start_on: '2026-12-01',
  sort: 0, updated_at: '2026-12-01T00:00:00.000Z', deleted: false, dirty: 0, ...o,
});
const credit = { name: 'Maybank', type: '信用卡', first4: '', last4: '1234', dueKind: 'monthly', dueDay: 15 };
const tx = { kind: 'expense', amountMinor: 100, categoryId: 'food', occurredOn: '2026-12-05', note: '' };
const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---------- rest ----------
const B = `${SUPABASE_URL}/rest/v1`;
function fakeFetch(body = []) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return { status: 200, json: async () => body }; };
  return { fn, calls };
}

test('rest：cards 的上传、下载栏位', () => {
  assert.deepEqual([...UPLOAD_COLUMNS.cards], ['id', 'kind', 'type', 'name', 'first4', 'last4', 'due_kind', 'due_month', 'due_day',
    'amount_minor', 'record_expense', 'category_id', 'note', 'paid_through', 'start_on', 'sort', 'updated_at', 'deleted']);
  assert.deepEqual([...PULL_COLUMNS.cards], [...UPLOAD_COLUMNS.cards]);
  assert.ok(Object.isFrozen(UPLOAD_COLUMNS.cards));
});

test('rest：cards 的主键是 id——上传 on_conflict=user_id,id、select 用 id（不是别名）；拉取的排序与 keyset 也用 id；body 只送上传栏位', async () => {
  const f = fakeFetch();
  const cols = UPLOAD_COLUMNS.cards.join(',');
  await upsertRows(f.fn, 'cards', [{ ...rawCard(U(7)), dirty: 1, sync_error: { code: 'x' }, ledgerId: L1 }], 'tok');
  await selectPage(f.fn, 'cards', {}, 'tok');
  await selectPage(f.fn, 'cards', { after: { ts: '2026-12-05T00:00:00+00:00', id: U(7) } }, 'tok');
  assert.equal(f.calls[0].url, `${B}/cards?on_conflict=user_id,id&columns=${cols}&select=id,updated_at`);
  assert.deepEqual(Object.keys(JSON.parse(f.calls[0].init.body)[0]), [...UPLOAD_COLUMNS.cards]);
  assert.equal(f.calls[1].url, `${B}/cards?select=${cols},server_updated_at&order=server_updated_at.asc,id.asc&limit=1000`);
  assert.equal(f.calls[2].url, `${B}/cards?select=${cols},server_updated_at&order=server_updated_at.asc,id.asc&limit=1000`
    + `&or=(server_updated_at.gt.%222026-12-05T00%3A00%3A00%2B00%3A00%22,and(server_updated_at.eq.%222026-12-05T00%3A00%3A00%2B00%3A00%22,id.gt.%22${U(7)}%22))`);
});

test('护栏（主控裁定 2026-12-06：cards 的主键靠「在 UPLOAD_COLUMNS 里 → id」，不写进 TABLE_KEY）：TABLE_KEY 仍是原本三个键；未知的表照旧报错', async () => {
  assert.deepEqual(TABLE_KEY, { transactions: 'id', categories: 'id', category_keywords: 'keyword' });
  await assert.rejects(upsertRows(fakeFetch().fn, 'nope', [], 'tok'), /未知的表/);
  await assert.rejects(selectPage(fakeFetch().fn, 'nope', {}, 'tok'), /未知的表/);
});

// ---------- store：存、改、删 ----------
test('saveCard：存进 meta 的 card:<id>（值带 ledgerId）、cards() 看得到、dirty 1、通知本地写入；今天用马来西亚日期', async () => {
  clock = Date.parse('2026-12-05T16:30:00.000Z'); // UTC 与纽约还是 12-05，马来西亚已经 12-06
  const { db, store } = await setup({ meta: { ledgerId: L1 } });
  let local = 0;
  let hits = 0;
  store.onLocalWrite(() => local++);
  store.subscribe(() => hits++);
  const before = db.calls.length;
  const rec = await store.saveCard(credit);
  assert.equal(rec.id, U(1));
  assert.equal(rec.dirty, 1);
  assert.equal(rec.start_on, '2026-12-06');
  assert.equal(rec.updated_at, '2026-12-05T16:30:00.000Z');
  assert.ok(Object.isFrozen(rec));
  assert.deepEqual(db.calls.slice(before), [['meta']]);
  assert.deepEqual(await db.getMeta(key(rec.id)), { ...rec, ledgerId: L1 });
  assert.deepEqual(store.cards(), [rec]);
  assert.ok(Object.isFrozen(store.cards()[0]));
  assert.ok(!('ledgerId' in store.cards()[0]), '快取的列不带 ledgerId');
  assert.deepEqual(store.cardById(rec.id), rec);
  assert.equal(local, 1);
  assert.equal(hits, 1);
  // 修改：同一个 id、同一个键
  clock += 1000;
  const edited = await store.saveCard({ ...credit, id: rec.id, name: 'Maybank 白金' });
  assert.equal(edited.id, rec.id);
  assert.equal((await db.getMeta(key(rec.id))).name, 'Maybank 白金');
  assert.deepEqual(cardKeys(db), [key(rec.id)]);
  assert.equal(store.cards().length, 1);
  assert.equal(local, 2);
  clock = Date.parse('2026-12-05T10:00:00.000Z');
});

test('saveCard：卡 id 一定是小写 uuid——预设 uuid 新增；带的 id 本地找不到又不是小写 uuid → 换新 uuid；小写 uuid 照用', async () => {
  const { db, store } = await setup({ meta: { ledgerId: L1 }, uuid: null }); // 不注入假的 uuid
  const a = await store.saveCard(credit);
  assert.match(a.id, LOWER_UUID);
  assert.deepEqual(cardKeys(db), [key(a.id)]);
  const f = await setup({ meta: { ledgerId: L1 } });
  const b = await f.store.saveCard({ ...credit, id: 'not-a-uuid' });
  assert.equal(b.id, U(1));
  const upper = 'ABCDEF00-0000-4000-8000-0000000000AA'; // 合格 uuid，但有大写
  assert.notEqual(upper, upper.toLowerCase());
  const c = await f.store.saveCard({ ...credit, id: upper });
  assert.equal(c.id, U(2));
  const d = await f.store.saveCard({ ...credit, id: U(78) });
  assert.equal(d.id, U(78));
  assert.deepEqual(cardKeys(f.db), [key(U(1)), key(U(2)), key(U(78))]);
});

test('没有账本代号（全新安装）：值里的 ledgerId 是 null，重开看得到', async () => {
  const { db, store } = await setup();
  const a = await store.saveCard(credit);
  assert.equal((await db.getMeta(key(a.id))).ledgerId, null);
  assert.ok('ledgerId' in (await db.getMeta(key(a.id))));
  const again = createStore({ db, now });
  await again.init();
  assert.deepEqual(again.cards(), [a]);
});

test('saveCard 不合格：丢 ValidationError，资料库与快取都不变', async () => {
  const { db, store } = await setup({ meta: { ledgerId: L1 } });
  let local = 0;
  store.onLocalWrite(() => local++);
  const before = db.calls.length;
  const keys = db.metaKeys();
  await assert.rejects(store.saveCard({ ...credit, name: '  ' }), (e) => e instanceof ValidationError && e.field === 'name');
  await assert.rejects(store.saveCard({ ...credit, name: '卡 4111 1111 1111 1111' }), (e) => e instanceof ValidationError && e.field === 'name-cardno');
  await assert.rejects(store.saveCard({ ...credit, last4: '12' }), (e) => e instanceof ValidationError && e.field === 'last4');
  assert.equal(db.calls.length, before);
  assert.deepEqual(db.metaKeys(), keys);
  assert.deepEqual(store.cards(), []);
  assert.equal(local, 0);
});

test('deleteCard：标删除、cards() 不含、cardById 也不回、hasOwnedData 仍 true；再删一次不写；找不到 → 报错', async () => {
  const { db, store } = await setup({ meta: { ledgerId: L1 } });
  const a = await store.saveCard(credit);
  await store.saveCard({ ...credit, name: 'CIMB' });
  let local = 0;
  store.onLocalWrite(() => local++);
  clock += 1000;
  await store.deleteCard(a.id);
  const saved = await db.getMeta(key(a.id));
  assert.equal(saved.deleted, true);
  assert.equal(saved.dirty, 1);
  assert.equal(saved.ledgerId, L1);
  assert.ok(saved.updated_at > a.updated_at);
  assert.deepEqual(store.cards().map((c) => c.name), ['CIMB']);
  assert.equal(store.cardById(a.id), undefined);
  assert.equal(local, 1);
  const before = db.calls.length;
  await store.deleteCard(a.id);
  assert.equal(db.calls.length, before);
  await assert.rejects(store.deleteCard(U(999)), /找不到/);
  await store.deleteCard(store.cards()[0].id);
  assert.deepEqual(store.cards(), []);
  assert.equal(store.hasOwnedData(), true, '有卡片列（含已删除）就算有资料');
  clock = Date.parse('2026-12-05T10:00:00.000Z');
});

test('别的分页换了账本：saveCard、deleteCard 丢 LedgerChanged、什么都没写、通知画面', async () => {
  const { db, store } = await setup({ meta: { ledgerId: L1 } });
  const a = await store.saveCard(credit);
  let changed = 0;
  store.onLedgerChanged(() => changed++);
  await db.write({ meta: { ledgerId: 'ledger-2' } });
  const before = db.calls.length;
  await assert.rejects(store.saveCard({ ...credit, name: 'CIMB' }), (e) => e.name === 'LedgerChanged');
  await assert.rejects(store.deleteCard(a.id), (e) => e.name === 'LedgerChanged');
  assert.equal(db.calls.length, before);
  assert.deepEqual(cardKeys(db), [key(a.id)]);
  assert.equal((await db.getMeta(key(a.id))).deleted, false);
  assert.deepEqual(store.cards().map((c) => c.id), [a.id]);
  assert.equal(changed, 2);
});

// ---------- 旧卡片键（审核 S1）----------
test('init：ledgerId 对不上（或没有 ledgerId 键、值不是物件、键跟 id 对不上）的 card:* 看不到；下一次 local 写入把它们删掉；init 补默认分类那次不删', async () => {
  const good = rawCard(U(101));
  const { db, store, initCalls } = await setup({ meta: {
    ledgerId: L1,
    [key(U(101))]: { ...good, ledgerId: L1 },
    [key(U(102))]: { ...rawCard(U(102)), ledgerId: OLD },
    [key(U(103))]: rawCard(U(103)), // 值里没有 ledgerId 键
    [key(U(104))]: { ...rawCard(U(104)), ledgerId: null },
    [key(U(105))]: { ...rawCard(U(999)), ledgerId: L1 }, // 键跟值的 id 对不上
    [key(U(106))]: null,
  } });
  assert.deepEqual(store.cards(), [good]);
  for (const n of [102, 103, 104, 105, 106, 999]) assert.equal(store.cardById(U(n)), undefined, String(n));
  // init 补默认分类那次（没核对账本）不删
  assert.deepEqual(initCalls, [['categories']]);
  assert.equal(cardKeys(db).length, 6);
  // 下一次用户写入（核对账本）：同一次写入删掉
  const before = db.calls.length;
  await store.saveTransaction(tx);
  assert.equal(db.calls.length - before, 1);
  assert.deepEqual(db.calls.at(-1).sort(), ['meta', 'removeMeta', 'transactions']);
  assert.equal(await db.getMeta('cursor:cards'), null);
  assert.deepEqual(cardKeys(db), [key(U(101))]);
  // 再下一次就没东西要删：不送 removeMeta
  await store.saveTransaction(tx);
  assert.deepEqual(db.calls.at(-1), ['transactions']);
});

test('init：只有旧卡片键时，hasOwnedData、unsyncedInfo 都不算它们', async () => {
  const { store } = await setup({ meta: { ledgerId: L1, [key(U(102))]: { ...rawCard(U(102), { dirty: 1 }), ledgerId: OLD } } });
  assert.equal(store.hasOwnedData(), false);
  // all（还没归属、整本都算）也不算旧卡片键；没改过的默认分类本来就不算
  assert.deepEqual(store.unsyncedInfo({ all: true }), { any: false, txCount: 0 });
  assert.deepEqual(store.unsyncedInfo(), { any: false, txCount: 0 });
  assert.equal(store.syncCounts().pending, 0);
  assert.deepEqual(await store.pendingRows('cards'), []);
});

test('旧卡片键：init／reloadFromDb 整份换掉清单——别的分页把同一个键以目前账本写回后，这个分页的写入不会删它；新出现的旧键会删', async () => {
  for (const how of ['reloadFromDb', 'init']) {
    const { db, store } = await setup({ meta: { ledgerId: L1, [key(U(102))]: { ...rawCard(U(102)), ledgerId: OLD } } });
    assert.deepEqual(store.cards(), []);
    // 别的分页：拉回同一张卡、以目前账本写回；另外多出一个旧键
    await db.write({ meta: {
      [key(U(102))]: { ...rawCard(U(102), { name: '好卡' }), ledgerId: L1 },
      [key(U(103))]: { ...rawCard(U(103)), ledgerId: OLD },
    } });
    const r = await store[how]();
    if (how === 'reloadFromDb') assert.equal(r, 'ok');
    assert.deepEqual(store.cards().map((c) => c.name), ['好卡'], how);
    await store.saveTransaction(tx);
    assert.equal((await db.getMeta(key(U(102)))).name, '好卡', `${how}：好卡不能被删`);
    assert.deepEqual(cardKeys(db), [key(U(102))], `${how}：新的旧键要删`);
  }
});

test('旧卡片键：同一次写入又写了同一个键的不算旧、不删（applyRemote 拉回同一张卡）', async () => {
  const { db, store } = await setup({ meta: {
    ledgerId: L1, owner_user_id: 'u-A',
    [key(U(102))]: { ...rawCard(U(102)), ledgerId: OLD },
    [key(U(103))]: rawCard(U(103)),
  } });
  const seen = spy(db);
  const { dirty: _d, ...remote } = rawCard(U(102), { name: '拉回来的', updated_at: '2026-12-05T01:00:00.000Z' });
  assert.equal(await store.applyRemote('cards', [remote], { owner: 'u-A' }), 1);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].removeMeta, [key(U(103))]);
  const saved = await db.getMeta(key(U(102)));
  assert.equal(saved.name, '拉回来的');
  assert.equal(saved.ledgerId, L1);
  assert.deepEqual(cardKeys(db), [key(U(102))]);
  assert.deepEqual(store.cards().map((c) => c.id), [U(102)]);
});

test('旧卡片键：只搭在核对账本的写入——同步写回（ownerCommit）会删；markUploaded 不带 owner（没核对账本）不删', async () => {
  const { db, store } = await setup({ meta: {
    ledgerId: L1, owner_user_id: 'u-A',
    [key(U(101))]: { ...rawCard(U(101), { dirty: 1 }), ledgerId: L1 },
    [key(U(201))]: { ...rawCard(U(201), { dirty: 1 }), ledgerId: L1 },
    [key(U(102))]: { ...rawCard(U(102)), ledgerId: OLD },
  } });
  const sent = await store.pendingRows('cards');
  await store.markUploaded('cards', sent.filter((r) => r.id === U(101)), []);
  assert.equal((await db.getMeta(key(U(101)))).dirty, 0);
  assert.ok(await db.getMeta(key(U(102))), '没核对账本的写入不删');
  await store.markUploaded('cards', sent.filter((r) => r.id === U(201)), [], { owner: 'u-A' });
  assert.equal((await db.getMeta(key(U(201)))).dirty, 0);
  assert.equal(await db.getMeta(key(U(102))), undefined, 'ownerCommit 一起删');
});

test('旧卡片键：写入成功后清空清单；写入失败保留到下一次', async () => {
  const { db, store } = await setup({ meta: { ledgerId: L1, [key(U(102))]: { ...rawCard(U(102)), ledgerId: OLD } } });
  db.failNextWrite(new Error('disk'));
  await assert.rejects(store.saveTransaction(tx), /disk/);
  assert.ok(await db.getMeta(key(U(102))), '失败：还在');
  await store.saveTransaction(tx);
  assert.equal(await db.getMeta(key(U(102))), undefined, '下一次成功的写入删掉');
  // 同一个旧键又出现（这个分页没有重读，不知道）：清单已清空，不再送 removeMeta
  await db.write({ meta: { [key(U(102))]: { ...rawCard(U(102)), ledgerId: OLD } } });
  const seen = spy(db);
  await store.saveTransaction(tx);
  assert.ok(!('removeMeta' in seen[0]), Object.keys(seen[0]).join(','));
  assert.ok(await db.getMeta(key(U(102))));
});

// ---------- 别的分页、换账号、清空 ----------
test('reloadFromDb：别的分页写的、删的卡片都跟上，通知画面；账本换了 → ledger-changed、快取不换', async () => {
  const { db, store } = await setup({ meta: { ledgerId: L1 } });
  const mine = await store.saveCard(credit);
  let hits = 0;
  let changed = 0;
  store.subscribe(() => hits++);
  store.onLedgerChanged(() => changed++);
  await db.write({ meta: { [key(U(201))]: { ...rawCard(U(201), { name: '别的分页' }), ledgerId: L1 } } });
  assert.equal(await store.reloadFromDb(), 'ok');
  assert.equal(hits, 1);
  assert.deepEqual(store.cards().map((c) => c.id).sort(), [mine.id, U(201)].sort());
  assert.equal(store.cardById(U(201)).name, '别的分页');
  await db.write({ removeMeta: [key(mine.id)] });
  assert.equal(await store.reloadFromDb(), 'ok');
  assert.deepEqual(store.cards().map((c) => c.id), [U(201)]);
  await db.write({ meta: { ledgerId: 'ledger-2', [key(U(202))]: { ...rawCard(U(202)), ledgerId: 'ledger-2' } } });
  assert.equal(await store.reloadFromDb(), 'ledger-changed');
  assert.equal(changed, 1);
  assert.deepEqual(store.cards().map((c) => c.id), [U(201)]);
});

test('resetForAccount：一次写入清掉所有 card:*（含这个分页不知道的）、cursor:cards＝null、快取清空；之后存的卡带新账本', async () => {
  const { db, store } = await setup({ meta: {
    ledgerId: L1, owner_user_id: 'u-A', 'cursor:cards': { ts: 'T', id: 'I', ledgerId: L1 },
    [key(U(102))]: { ...rawCard(U(102)), ledgerId: OLD },
  } });
  await store.saveCard(credit);
  await db.write({ meta: { [key(U(301))]: { ...rawCard(U(301)), ledgerId: L1 } } }); // 这个分页不知道
  const before = db.calls.length;
  await store.resetForAccount('u-B', { meta: { lastUserId: 'u-B' } });
  assert.equal(db.calls.length - before, 1);
  assert.deepEqual(cardKeys(db), []);
  assert.ok(db.metaKeys().includes('cursor:cards'));
  assert.equal(await db.getMeta('cursor:cards'), null);
  assert.deepEqual(store.cards(), []);
  assert.equal(store.hasOwnedData(), false);
  assert.equal(await db.getMeta('owner_user_id'), 'u-B');
  const c = await store.saveCard(credit);
  const lid = await db.getMeta('ledgerId');
  assert.notEqual(lid, L1);
  assert.equal((await db.getMeta(key(c.id))).ledgerId, lid);
});

test('wipeLocal：卡片清掉（快取、card:*、cursor:cards）', async () => {
  const { db, store } = await setup({ meta: { ledgerId: L1, owner_user_id: 'u-A', 'cursor:cards': { ts: 'T', id: 'I', ledgerId: L1 } } });
  await store.saveCard(credit);
  await db.write({ meta: { [key(U(301))]: { ...rawCard(U(301)), ledgerId: L1 } } });
  await store.wipeLocal();
  assert.deepEqual(cardKeys(db), []);
  assert.equal(await db.getMeta('cursor:cards'), undefined);
  assert.deepEqual(store.cards(), []);
  assert.equal(store.hasOwnedData(), false);
});

test('markAllForUpload：卡片也标 dirty 1（同一次写入、核对还没主人）；已有主人 → MetaMismatch、卡片不变', async () => {
  const { db, store } = await setup({ meta: {
    ledgerId: L1,
    [key(U(101))]: { ...rawCard(U(101)), ledgerId: L1 },
    [key(U(102))]: { ...rawCard(U(102), { dirty: 1 }), ledgerId: L1 },
  } });
  const before = db.calls.length;
  await store.markAllForUpload({ meta: { owner_user_id: 'u-A' } });
  assert.equal(db.calls.length - before, 1);
  for (const n of [101, 102]) {
    const saved = await db.getMeta(key(U(n)));
    assert.equal(saved.dirty, 1, String(n));
    assert.equal(saved.ledgerId, L1, String(n));
    assert.equal(saved.updated_at, '2026-12-01T00:00:00.000Z', '不改 updated_at');
    assert.equal(store.cardById(U(n)).dirty, 1);
  }
  assert.equal(await db.getMeta('owner_user_id'), 'u-A');

  const f = await setup({ meta: { ledgerId: L1, owner_user_id: 'u-X', [key(U(101))]: { ...rawCard(U(101)), ledgerId: L1 } } });
  await assert.rejects(f.store.markAllForUpload({ meta: { owner_user_id: 'u-A' } }), (e) => e.name === 'MetaMismatch');
  assert.equal((await f.db.getMeta(key(U(101)))).dirty, 0);
  assert.equal(f.store.cardById(U(101)).dirty, 0);
});

// ---------- 同步状态与同步方法 ----------
test('unsyncedInfo／syncCounts／syncErrorRows 算进卡片', async () => {
  const { store } = await setup({ meta: { ledgerId: L1, owner_user_id: 'u-A', [key(U(101))]: { ...rawCard(U(101)), ledgerId: L1 } } });
  assert.deepEqual(store.unsyncedInfo(), { any: false, txCount: 0 });
  assert.equal(store.hasOwnedData(), true);
  const a = await store.saveCard(credit);
  assert.deepEqual(store.unsyncedInfo(), { any: true, txCount: 0 });
  assert.deepEqual(store.syncCounts(), { pending: 1, errors: 0, txPending: 0, txErrors: 0 });
  await store.markSyncError('cards', a.id, '23514', a.updated_at, { owner: 'u-A' });
  assert.deepEqual(store.syncCounts(), { pending: 0, errors: 1, txPending: 0, txErrors: 0 });
  const rows = store.syncErrorRows();
  assert.deepEqual(Object.keys(rows).sort(), ['cards', 'cats', 'kws', 'txs']);
  assert.deepEqual(rows.cards.map((c) => [c.id, c.sync_error.code]), [[a.id, '23514']]);
  assert.ok(Object.isFrozen(rows.cards[0]));
  assert.deepEqual(store.unsyncedInfo(), { any: true, txCount: 0 });
  // 清掉 sync_error、上传成功 → 都归零
  assert.equal(await store.clearSyncErrors({ owner: 'u-A' }), 1);
  assert.deepEqual(store.syncErrorRows().cards, []);
  const sent = await store.pendingRows('cards');
  await store.markUploaded('cards', sent, [], { owner: 'u-A' });
  assert.deepEqual(store.unsyncedInfo(), { any: false, txCount: 0 });
  assert.deepEqual(store.syncCounts(), { pending: 0, errors: 0, txPending: 0, txErrors: 0 });
});

test('同步方法：pendingRows／markSyncError／clearSyncErrors／markUploaded／applyRemote／markMissingForUpload 对 cards 照常', async () => {
  const { db, store } = await setup({ meta: { ledgerId: L1, owner_user_id: 'u-A' } });
  const o = { owner: 'u-A' };
  const a = await store.saveCard(credit);
  const pend = await store.pendingRows('cards');
  assert.deepEqual(pend, [{ ...a }]);
  assert.ok(!Object.isFrozen(pend[0]));
  assert.ok(!('ledgerId' in pend[0]));
  // 坏资料：标 sync_error（存进 card:<id>），不再待上传；清掉后又待上传
  assert.equal(await store.markSyncError('cards', a.id, '23514', a.updated_at, o), true);
  assert.equal((await db.getMeta(key(a.id))).sync_error.code, '23514');
  assert.equal((await db.getMeta(key(a.id))).ledgerId, L1);
  assert.deepEqual(await store.pendingRows('cards'), []);
  assert.equal(await store.clearSyncErrors(o), 1);
  assert.ok(!('sync_error' in (await db.getMeta(key(a.id)))));
  // 上传成功：dirty 0；服务器回的时间不同 → 写回服务器的
  await store.markUploaded('cards', pend, [{ id: a.id, updated_at: '2026-12-05T10:00:00.5+00:00' }], o);
  const up = await db.getMeta(key(a.id));
  assert.equal(up.dirty, 0);
  assert.equal(up.updated_at, '2026-12-05T10:00:00.500Z');
  assert.equal(up.ledgerId, L1);
  assert.equal(store.cardById(a.id).updated_at, '2026-12-05T10:00:00.500Z');
  // 拉回：只留上传栏位、dirty 0、值带 ledgerId；游标同一次写入、自动带 ledgerId
  const remote = { ...rawCard(U(401), { name: '服务器的', updated_at: '2026-12-05T09:00:00.123456+00:00' }), user_id: 'u-A', server_updated_at: 'S' };
  delete remote.dirty;
  const before = db.calls.length;
  assert.equal(await store.applyRemote('cards', [remote], { ...o, meta: { 'cursor:cards': { ts: 'S', id: U(401), at: 5 } } }), 1);
  assert.equal(db.calls.length - before, 1);
  const got = await db.getMeta(key(U(401)));
  assert.deepEqual(Object.keys(got).sort(), [...UPLOAD_COLUMNS.cards, 'dirty', 'ledgerId'].sort());
  assert.equal(got.dirty, 0);
  assert.equal(got.updated_at, '2026-12-05T09:00:00.123Z');
  assert.equal(got.ledgerId, L1);
  assert.deepEqual(await db.getMeta('cursor:cards'), { ts: 'S', id: U(401), at: 5, ledgerId: L1 });
  assert.equal(store.cardById(U(401)).name, '服务器的');
  // 拉回删除 → 看不到
  assert.equal(await store.applyRemote('cards', [{ ...remote, deleted: true, updated_at: '2026-12-05T09:30:00+00:00' }], o), 1);
  assert.equal(store.cardById(U(401)), undefined);
  assert.equal((await db.getMeta(key(U(401)))).deleted, true);
  // 完整对账：服务器没有的（dirty 0）重新标待上传
  assert.equal(await store.markMissingForUpload('cards', new Set([a.id]), o), 1);
  assert.equal((await db.getMeta(key(U(401)))).dirty, 1);
  assert.equal((await db.getMeta(key(a.id))).dirty, 0);
  // owner 不符 → 什么都不写
  const n = db.calls.length;
  assert.equal(await store.applyRemote('cards', [{ ...remote, id: U(402) }], { owner: 'u-B' }), null);
  assert.equal(db.calls.length, n);
});

test('cursorOf：cards 的游标带 ledgerId；账本对不上或没有 ledgerId 键 → null；其他表照旧', async () => {
  const { db, store } = await setup({ meta: { ledgerId: L1, owner_user_id: 'u-A', 'cursor:transactions': { ts: 'T', id: 'I' } } });
  assert.equal(await store.cursorOf('cards'), null);
  assert.equal(await store.cursorOf('categories'), null);
  assert.deepEqual(await store.cursorOf('transactions'), { ts: 'T', id: 'I' });
  await store.applyRemote('cards', [], { owner: 'u-A', meta: { 'cursor:cards': { ts: 'T2', id: 'I2', at: 1 } } });
  assert.deepEqual(await db.getMeta('cursor:cards'), { ts: 'T2', id: 'I2', at: 1, ledgerId: L1 });
  assert.deepEqual(await store.cursorOf('cards'), { ts: 'T2', id: 'I2', at: 1, ledgerId: L1 });
  await db.write({ meta: { 'cursor:cards': { ts: 'T2', id: 'I2', ledgerId: OLD } } });
  assert.equal(await store.cursorOf('cards'), null, '别的账本的游标');
  await db.write({ meta: { 'cursor:cards': { ts: 'T2', id: 'I2' } } });
  assert.equal(await store.cursorOf('cards'), null, '没有 ledgerId 键');
  await db.write({ meta: { 'cursor:cards': null } });
  assert.equal(await store.cursorOf('cards'), null);
  // 其他表：写游标不加 ledgerId、读游标不比 ledgerId
  await store.applyRemote('transactions', [], { owner: 'u-A', meta: { 'cursor:transactions': { ts: 'T3', id: 'I3' } } });
  assert.deepEqual(await db.getMeta('cursor:transactions'), { ts: 'T3', id: 'I3' });
  await db.write({ meta: { 'cursor:categories': { ts: 'T4', id: 'I4', ledgerId: OLD } } });
  assert.deepEqual(await store.cursorOf('categories'), { ts: 'T4', id: 'I4', ledgerId: OLD });
});

test('commit 送给 db 的 changes 从来没有 cards 键、没有空的 removeMeta；没有旧卡片键时 db.calls 跟以前一样', async () => {
  const { db, store } = await setup({ meta: { ledgerId: L1, owner_user_id: 'u-A' } });
  const seen = spy(db);
  const start = db.calls.length;
  const o = { owner: 'u-A' };
  const a = await store.saveCard(credit);
  const b = await store.saveCard({ ...credit, name: 'CIMB' });
  const pend = await store.pendingRows('cards');
  await store.markSyncError('cards', a.id, '23514', a.updated_at, o);
  await store.clearSyncErrors(o);
  await store.markUploaded('cards', pend, [], o);
  const { dirty: _d, ...remote } = rawCard(U(401));
  await store.applyRemote('cards', [remote], { ...o, meta: { 'cursor:cards': { ts: 'T', id: 'I' } } });
  let c0 = db.calls.length;
  await store.applyRemote('cards', [remote], { ...o, meta: { 'cursor:cards': { ts: 'T', id: 'I' } } });
  assert.deepEqual(db.calls.slice(c0), [['meta']], '只写游标');
  await store.markMissingForUpload('cards', new Set(), o);
  await store.deleteCard(b.id);
  c0 = db.calls.length;
  await store.saveTransaction(tx);
  assert.deepEqual(db.calls.slice(c0), [['transactions']]);
  await store.setMetas({ owner_user_id: null });
  await store.markAllForUpload({ meta: { owner_user_id: 'u-A' } });
  await store.resetForAccount('u-B');
  await store.wipeLocal();
  assert.ok(seen.length >= 14, String(seen.length));
  for (const c of seen) {
    const ks = Object.keys(c).join(',');
    assert.ok(!('cards' in c), ks);
    assert.ok(!(c.remove && 'cards' in c.remove), ks);
    assert.ok(!(c.clear || []).includes('cards'), ks);
    assert.ok(!('removeMeta' in c), `没有旧卡片键、没有要删的卡：不送 removeMeta（${ks}）`);
  }
  assert.ok(db.calls.slice(start).every((ks) => !ks.includes('cards') && !ks.includes('removeMeta')));
});
