// 第 4 件 Task 8：卡片的同步——旧卡片键的游标自愈、设置页「无法同步」明细、护栏、同步引擎的第四张表（cards）。
// 测试绝不连网：store 用真的＋记忆体资料库；用到同步引擎的 fetch 一律是假的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStore } from '../js/store.js';
import { createSync, ensureClaimed, backoffDelay } from '../js/sync.js';
import { UPLOAD_COLUMNS } from '../js/rest.js';
import { syncErrorMessage } from '../js/ui/settings.js';
import { createMemoryDb } from './helpers/memory-db.js';

const ME = 'u-1';
const L1 = 'ledger-1';
const OLD = 'ledger-0';
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const key = (id) => `card:${id}`;
const hasOwn = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
// 资料库里的一张卡（同步拉回来的形状＋dirty）
const rawCard = (id, o = {}) => ({
  id, kind: 'credit', type: '信用卡', name: '旧卡', first4: '', last4: '', due_kind: 'none', due_month: null, due_day: null,
  amount_minor: null, record_expense: false, category_id: 'bills', note: '', paid_through: '', start_on: '2026-12-01',
  sort: 0, updated_at: '2026-12-01T00:00:00.000Z', deleted: false, dirty: 0, ...o,
});
// 服务器回来的一张卡（没有 dirty，多 user_id、server_updated_at）
const remoteCard = (id, o = {}) => {
  const { dirty: _d, ...r } = rawCard(id, o);
  return { ...r, user_id: ME, server_updated_at: '2026-12-05T01:00:00.000001+00:00' };
};
const tx = { kind: 'expense', amountMinor: 100, categoryId: 'food', occurredOn: '2026-12-05', note: '' };
const credit = { name: 'Maybank', type: '信用卡', first4: '', last4: '1234', dueKind: 'monthly', dueDay: 15 };

// 资料库先放好 meta，再开一个分页的 store（base：这个分页新建 id 的起点，两个分页不撞）
async function seed(meta) {
  const db = createMemoryDb();
  await db.write({ meta });
  return db;
}
async function openStore(db, { base = 100 } = {}) {
  let t = Date.parse('2026-12-05T10:00:00.000Z');
  let n = base;
  const store = createStore({ db, now: () => new Date((t += 1000)), uuid: () => U(++n) });
  await store.init();
  return store;
}
// 记下之后每一次送给 db.write 的 changes（深拷贝）
function spy(db) {
  const seen = [];
  const write = db.write.bind(db);
  db.write = (c) => { seen.push(structuredClone(c)); return write(c); };
  return seen;
}
const touchesCursor = (c) => hasOwn(c.meta, 'cursor:cards');

// ---------- 游标自愈（主控裁定，Task 6 审核后）----------
test('旧卡片键真的被删的那次写入：同一次把 cursor:cards 写成 null（盖过 applyRemote 自带的游标）；cursorOf 回 null，下一轮卡片完整拉取', async () => {
  const db = await seed({ ledgerId: L1, owner_user_id: ME, [key(U(1))]: { ...rawCard(U(1)), ledgerId: OLD } });
  // 落后的分页：载入时 card:U1 还是别的账本的 → 旧卡片键
  const lag = await openStore(db, { base: 100 });
  // 另一个分页：拉回 U1，以目前账本写回同一个键（同一次写入自己写的不删），游标同一次写入
  const fresh = await openStore(db, { base: 200 });
  assert.equal(await fresh.applyRemote('cards', [remoteCard(U(1), { name: '好卡' })], { owner: ME, meta: { 'cursor:cards': { ts: 'S1', id: U(1), at: 1 } } }), 1);
  assert.deepEqual(await db.getMeta('cursor:cards'), { ts: 'S1', id: U(1), at: 1, ledgerId: L1 });
  assert.equal((await db.getMeta(key(U(1)))).name, '好卡');
  // 落后的分页还不知道：拉回另一张卡 U2（自带游标），同一次写入删掉它以为过期的 card:U1——其实是刚写回的好卡
  const seen = spy(db);
  assert.equal(await lag.applyRemote('cards', [remoteCard(U(2))], { owner: ME, meta: { 'cursor:cards': { ts: 'S2', id: U(2), at: 2 } } }), 1);
  assert.equal(seen.length, 1, '删旧键与游标是同一次写入');
  assert.deepEqual(seen[0].removeMeta, [key(U(1))]);
  assert.ok(touchesCursor(seen[0]), Object.keys(seen[0].meta || {}).join(','));
  assert.equal(seen[0].meta['cursor:cards'], null, '盖过 applyRemote 自带的游标');
  assert.equal(await db.getMeta(key(U(1))), undefined, '好卡被误删');
  assert.ok(await db.getMeta(key(U(2))), '这次拉回的卡照写');
  assert.equal(await db.getMeta('cursor:cards'), null);
  // 两个分页读到的卡片游标都是 null → 同步引擎下一轮卡片从头完整拉取，误删的 U1 会补回来
  assert.equal(await lag.cursorOf('cards'), null);
  assert.equal(await fresh.cursorOf('cards'), null);
});

test('没有旧卡片键要删：不碰 cursor:cards', async () => {
  const C0 = { ts: 'S0', id: U(9), at: 0, ledgerId: L1 };
  // ① 完全没有旧卡片键：用户写入、带 owner 的同步写回都不送 cursor:cards；applyRemote 自带的游标照写（带 ledgerId）
  const db = await seed({ ledgerId: L1, owner_user_id: ME, 'cursor:cards': C0, [key(U(1))]: { ...rawCard(U(1)), ledgerId: L1 } });
  const store = await openStore(db);
  const seen = spy(db);
  await store.saveTransaction(tx);
  await store.saveCard(credit);
  await store.markUploaded('cards', await store.pendingRows('cards'), [], { owner: ME });
  await store.setMeta('fullSyncAt', 5, { owner: ME });
  assert.equal(seen.length, 4);
  for (const c of seen) assert.ok(!touchesCursor(c) && !('removeMeta' in c), Object.keys(c).join(','));
  assert.deepEqual(await db.getMeta('cursor:cards'), C0);
  await store.applyRemote('cards', [remoteCard(U(2))], { owner: ME, meta: { 'cursor:cards': { ts: 'S3', id: U(2), at: 3 } } });
  assert.deepEqual(await db.getMeta('cursor:cards'), { ts: 'S3', id: U(2), at: 3, ledgerId: L1 });

  // ② 旧卡片键只有这次写入自己写回的那个（拉回同一张卡）：没有真的删 → 照写自带的游标
  const db2 = await seed({ ledgerId: L1, owner_user_id: ME, [key(U(1))]: { ...rawCard(U(1)), ledgerId: OLD } });
  const s2 = await openStore(db2);
  const seen2 = spy(db2);
  assert.equal(await s2.applyRemote('cards', [remoteCard(U(1))], { owner: ME, meta: { 'cursor:cards': { ts: 'S4', id: U(1), at: 4 } } }), 1);
  assert.equal(seen2.length, 1);
  assert.ok(!('removeMeta' in seen2[0]), Object.keys(seen2[0]).join(','));
  assert.deepEqual(await db2.getMeta('cursor:cards'), { ts: 'S4', id: U(1), at: 4, ledgerId: L1 });

  // ③ 有旧卡片键、但这次写入没核对账本（markUploaded 不带 owner）→ 不删旧键、不碰游标
  const db3 = await seed({
    ledgerId: L1, owner_user_id: ME, 'cursor:cards': C0,
    [key(U(1))]: { ...rawCard(U(1)), ledgerId: OLD },
    [key(U(2))]: { ...rawCard(U(2), { dirty: 1 }), ledgerId: L1 },
  });
  const s3 = await openStore(db3);
  const seen3 = spy(db3);
  await s3.markUploaded('cards', await s3.pendingRows('cards'), []);
  assert.equal(seen3.length, 1);
  assert.ok(!touchesCursor(seen3[0]) && !('removeMeta' in seen3[0]), Object.keys(seen3[0]).join(','));
  assert.deepEqual(await db3.getMeta('cursor:cards'), C0);
  assert.ok(await db3.getMeta(key(U(1))));

  // ④ 旧卡片键删过一次（清单清空）之后：再写游标、再写入，都不碰游标
  await s3.saveTransaction(tx);
  assert.equal(await db3.getMeta(key(U(1))), undefined);
  await s3.applyRemote('cards', [], { owner: ME, meta: { 'cursor:cards': { ts: 'S5', id: U(5), at: 5 } } });
  const n = seen3.length;
  await s3.saveTransaction(tx);
  await s3.saveCard(credit);
  assert.equal(seen3.length - n, 2);
  for (const c of seen3.slice(n)) assert.ok(!touchesCursor(c), Object.keys(c).join(','));
  assert.deepEqual(await db3.getMeta('cursor:cards'), { ts: 'S5', id: U(5), at: 5, ledgerId: L1 });
});

// ---------- 设置页「无法同步」明细 ----------
test('syncErrorMessage：卡片一行「卡包 · Maybank 信用卡」；名字已含类型不重复（「Public Bank 车贷」）', async () => {
  const visa = rawCard(U(1), { name: 'Maybank', type: '信用卡' });
  const loan = rawCard(U(2), { kind: 'loan', name: 'Public Bank 车贷', type: '车贷' });
  const linesOf = (m) => {
    const parts = m.split('\n\n');
    assert.equal(parts.length, 2, m);
    assert.match(parts[0], /修改后会重新上传/);
    return parts[1].split('\n');
  };
  // 排在关键词后面
  assert.deepEqual(
    linesOf(syncErrorMessage({ txs: [], cats: [{ name: '宠物' }], kws: [{ keyword: 'grab' }], cards: [visa, loan] }, () => undefined)),
    ['分类 · 宠物', '关键词 · grab', '卡包 · Maybank 信用卡', '卡包 · Public Bank 车贷'],
  );
  // 跟其他行一起受「最多 8 行」限制：7 个关键词＋2 张卡 → 第 8 行是第一张卡，其余算进「还有 1 项」
  const kws = Array.from({ length: 7 }, (_, i) => ({ keyword: `k${i}` }));
  assert.deepEqual(
    linesOf(syncErrorMessage({ kws, cards: [visa, loan] }, () => undefined)),
    [...kws.map((k) => `关键词 · ${k.keyword}`), '卡包 · Maybank 信用卡', '还有 1 项'],
  );
  // 设置页传的是 store.syncErrorRows()：有 sync_error 的卡才列
  const db = await seed({
    ledgerId: L1, owner_user_id: ME,
    [key(U(3))]: { ...rawCard(U(3), { kind: 'loan', name: 'Public Bank 车贷', type: '车贷', dirty: 1, sync_error: { code: '23514', at: '2026-12-05T00:00:00.000Z' } }), ledgerId: L1 },
    [key(U(4))]: { ...rawCard(U(4), { name: '没出错的卡' }), ledgerId: L1 },
  });
  const store = await openStore(db);
  assert.deepEqual(linesOf(syncErrorMessage(store.syncErrorRows(), (id) => store.categoryById(id))), ['卡包 · Public Bank 车贷']);
});

// ---------- 护栏（本来就绿：防以后改坏；用变异确认会红）----------
// 去掉注释：先 /* */，再 //（前面是冒号的不算，免得吃掉网址）
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

test('护栏：realtime.js 仍只订两张表（不加 cards）', () => {
  const code = stripComments(readFileSync(new URL('../js/realtime.js', import.meta.url), 'utf8'));
  const anchor = "const TABLES = ['";
  const start = code.indexOf(anchor);
  assert.ok(start >= 0, `找不到 ${anchor}`);
  const end = code.indexOf('];', start);
  assert.ok(end > start, '找不到 TABLES 的结尾');
  assert.equal(code.split('const TABLES').length, 2, '只有一个 TABLES');
  const list = [...code.slice(start, end).matchAll(/'([^']*)'/g)].map((m) => m[1]);
  assert.deepEqual(list, ['transactions', 'categories']);
  assert.ok(code.includes('postgres_changes: TABLES.flatMap('), '订阅清单来自 TABLES');
  assert.doesNotMatch(code, /['"`]cards['"`]/);
});

test('护栏：只有卡片、没有账目的设备登录 → ensureClaimed 直接认领、不问（ask 没被呼叫），卡片标 dirty 1', async () => {
  const db = await seed({ ledgerId: L1, [key(U(1))]: { ...rawCard(U(1)), ledgerId: L1 } });
  const store = await openStore(db);
  assert.equal(store.transactions().length, 0);
  assert.equal(store.cardById(U(1)).dirty, 0);
  let asked = 0;
  const st = await ensureClaimed(store, { user_id: ME }, { ask: async () => { asked++; return 'start'; } });
  assert.equal(asked, 0, '没有账目：不问');
  assert.equal(st, 'mine');
  assert.equal(await db.getMeta('owner_user_id'), ME);
  assert.equal((await db.getMeta(key(U(1)))).dirty, 1);
  assert.equal(store.cardById(U(1)).dirty, 1);
  assert.deepEqual((await store.pendingRows('cards')).map((r) => r.id), [U(1)]);
});

// ---------- 同步引擎：第四张表 cards ----------
const SESSION = { access_token: 'tok-1', refresh_token: 'r', expires_at: 0, user_id: ME, email: 'me@x.com' };
const T0 = Date.parse('2026-12-05T10:00:00.000Z');
const jsonRes = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

// 假服务器（不连网）：记下每个请求的方法、表、网址、送出的列。get(table, url)／post(table, rows) 回 Response 就用它，
// 回 null 用默认：GET 回空页；POST 回送出的 id、updated_at（关键词表的 id 是 keyword）
function fakeServer({ post, get } = {}) {
  const reqs = [];
  const f = async (url, init = {}) => {
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    const method = init.method || 'GET';
    const rows = method === 'GET' ? null : JSON.parse(init.body);
    reqs.push({ method, table, url: u, rows });
    if (method === 'GET') return (get && get(table, u)) || jsonRes(200, []);
    return (post && post(table, rows)) || jsonRes(201, rows.map((r) => ({ id: r.id ?? r.keyword, updated_at: r.updated_at })));
  };
  f.reqs = reqs;
  f.log = () => reqs.map((r) => `${r.method} ${r.table}`);
  return f;
}
// 同一张表连续几页只记一次
const squash = (log) => log.filter((x, i) => x !== log[i - 1]);
const firstGet = (server, table) => {
  const r = server.reqs.find((x) => x.method === 'GET' && x.table === table);
  assert.ok(r, `没有 GET ${table}`);
  return r.url;
};

// 已认领的账本（owner＝ME）、完整对账刚做过（不到期）；meta 可以再加游标
async function syncSetup(server, meta = {}) {
  const db = await seed({ ledgerId: L1, owner_user_id: ME, syncErrorVersion: 'v', fullSyncAt: T0, ...meta });
  const store = await openStore(db);
  const timers = [];
  const sync = createSync({
    store, fetchFn: server, userId: ME, appVersion: 'v',
    getSession: async () => ({ session: SESSION }),
    now: () => T0, setTimer: (fn, ms) => { timers.push(ms); return timers.length; }, clearTimer: () => {}, isOnline: () => true,
    win: new EventTarget(), doc: Object.assign(new EventTarget(), { visibilityState: 'visible' }), locks: null,
  });
  return { db, store, sync, timers };
}

test('同步一轮：上传与拉取顺序 categories → transactions → category_keywords → cards（假 fetch 记网址）', async () => {
  const server = fakeServer();
  const { db, store, sync } = await syncSetup(server);
  const card = await store.saveCard(credit); // 卡片最先存：顺序不跟着存的先后
  await store.saveKeyword({ keyword: 'grab', categoryId: 'transport' });
  await store.saveTransaction(tx);
  await store.saveCategory({ kind: 'expense', name: '宠物', icon: 'other' });
  assert.equal(await sync.syncNow(), 'ok');
  assert.deepEqual(server.log(), [
    'POST categories', 'POST transactions', 'POST category_keywords', 'POST cards',
    'GET categories', 'GET transactions', 'GET category_keywords', 'GET cards',
  ]);
  // 卡片上传：主键 id、只送上传栏位（没有 dirty、ledgerId）
  const post = server.reqs.find((r) => r.method === 'POST' && r.table === 'cards');
  assert.equal(post.url.pathname, '/rest/v1/cards');
  assert.equal(post.url.searchParams.get('on_conflict'), 'user_id,id');
  assert.deepEqual(post.rows.map((r) => r.id), [card.id]);
  assert.deepEqual(Object.keys(post.rows[0]).sort(), [...UPLOAD_COLUMNS.cards].sort());
  // 卡片拉取：照 server_updated_at、id 排序；没游标 → 完整拉取
  const get = firstGet(server, 'cards');
  assert.equal(get.searchParams.get('order'), 'server_updated_at.asc,id.asc');
  assert.equal(get.searchParams.get('or'), null);
  assert.equal(get.searchParams.get('server_updated_at'), null);
  assert.equal(store.syncCounts().pending, 0);
  assert.equal((await db.getMeta(key(card.id))).dirty, 0);
});

test('卡片上传 500：照样拉取四张表，这轮回 fail（退避）', async () => {
  const botTx = {
    id: U(88), kind: 'expense', amount_minor: 700, category_id: 'food', occurred_on: '2026-12-05', note: 'bot 记的',
    created_at: '2026-12-05T08:00:00.000Z', updated_at: '2026-12-05T08:00:00.000Z', deleted: false, server_updated_at: '2026-12-05T08:00:00.000001+00:00',
  };
  const other = remoteCard(U(7), { name: '别台的卡' });
  const served = new Set();
  const once = (table, body) => (served.has(table) ? null : (served.add(table), jsonRes(200, body)));
  const server = fakeServer({
    post: (table) => (table === 'cards' ? jsonRes(500, { code: 'XX000' }) : null),
    get: (table) => (table === 'transactions' ? once(table, [botTx]) : table === 'cards' ? once(table, [other]) : null),
  });
  const { store, sync, timers } = await syncSetup(server);
  const mine = await store.saveCard(credit);
  await store.saveTransaction(tx);
  assert.equal(await sync.syncNow(), 'fail');
  assert.deepEqual(squash(server.log()), [
    'POST transactions', 'POST cards',
    'GET categories', 'GET transactions', 'GET category_keywords', 'GET cards',
  ]);
  assert.deepEqual(store.transactions().map((t) => t.id).sort(), [botTx.id, server.reqs.find((r) => r.table === 'transactions' && r.method === 'POST').rows[0].id].sort(), 'bot 记的账有拉回');
  assert.equal(store.cardById(U(7)).name, '别台的卡', '别台的卡有拉回');
  assert.equal(store.syncCounts().txPending, 0, '账目已上传');
  assert.deepEqual((await store.pendingRows('cards')).map((r) => r.id), [mine.id], '自己的卡还在等，没标「无法同步」');
  assert.deepEqual(store.syncErrorRows().cards, []);
  // 这轮算失败：状态 error、连续失败 1 次、照退避排下一次重试
  assert.equal(sync.status().state, 'error');
  assert.equal(sync.diagnostics().failures, 1);
  assert.equal(sync.status().retryInMs, backoffDelay(1));
  assert.ok(timers.includes(backoffDelay(1)), String(timers));

  // 对照：只有关键词、卡片照样拉——账目上传 500 → 这轮马上停：不拉取，后面的卡片也不上传
  const s2 = fakeServer({ post: (table) => (table === 'transactions' ? jsonRes(500, { code: 'XX000' }) : null) });
  const r2 = await syncSetup(s2);
  await r2.store.saveCard(credit);
  await r2.store.saveTransaction(tx);
  assert.equal(await r2.sync.syncNow(), 'fail');
  assert.deepEqual(s2.log(), ['POST transactions']);
});

test('卡片的游标带 ledgerId；ledgerId 对不上 → 完整拉取（网址没有 or= 也没有 server_updated_at=gt）', async () => {
  const TS = '2026-12-05T08:00:00.000001+00:00';
  // 游标到达超过 5 分钟：有效的游标会用 keyset（or=）接着拉
  const cur = (extra = {}) => ({ ts: TS, id: U(9), at: T0 - 10 * 60_000, ...extra });
  const incremental = (u) => u.searchParams.get('or') !== null || u.searchParams.get('server_updated_at') !== null;
  for (const [label, cc] of [['别的账本的游标', cur({ ledgerId: OLD })], ['没有 ledgerId 键的游标', cur()]]) {
    const remote = remoteCard(U(7), { server_updated_at: '2026-12-05T09:00:00.000002+00:00' });
    let served = false;
    const server = fakeServer({ get: (table) => (table === 'cards' && !served ? (served = true, jsonRes(200, [remote])) : null) });
    const { db, store, sync } = await syncSetup(server, { 'cursor:cards': cc, 'cursor:transactions': cur() });
    assert.equal(await sync.syncNow(), 'ok', label);
    const c1 = firstGet(server, 'cards');
    assert.equal(c1.searchParams.get('or'), null, label);
    assert.equal(c1.searchParams.get('server_updated_at'), null, label);
    assert.ok(incremental(firstGet(server, 'transactions')), `${label}：对照——账目照游标增量`);
    // 拉完：卡片游标换成这一页最后一列，带目前账本
    assert.deepEqual(await db.getMeta('cursor:cards'), { ts: remote.server_updated_at, id: U(7), at: T0, ledgerId: L1 }, label);
    assert.ok(store.cardById(U(7)), label);
    // 下一轮：游标是目前账本的 → 卡片照游标增量拉
    server.reqs.length = 0;
    assert.equal(await sync.syncNow(), 'ok', label);
    assert.ok(incremental(firstGet(server, 'cards')), `${label}：下一轮增量`);
  }
  // 对照：一开始就是目前账本的游标 → 第一轮就接着游标拉（or= 带游标的 id）
  const server = fakeServer();
  const { sync } = await syncSetup(server, { 'cursor:cards': cur({ ledgerId: L1 }) });
  assert.equal(await sync.syncNow(), 'ok');
  const or = firstGet(server, 'cards').searchParams.get('or');
  assert.ok(or !== null && or.includes(U(9)), String(or));
});
