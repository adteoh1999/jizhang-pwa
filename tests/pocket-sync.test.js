// Pocket 第 3 段：账目多一栏 pocket_id 的同步。
// 规则：这次真的动过 Pocket 的列（本机多一个 pocket_set: 1）才上传这一栏；没动过就跟以前一模一样，服务器的值不会被洗掉、
// 也不会被旧手机的旧值盖回去（审核 I-2）。pocket_id 这个键只在「现在在某个 Pocket」时才有。
// 测试资料一律假店名、假 uuid。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upsertRows, selectPage, UPLOAD_COLUMNS, PULL_COLUMNS } from '../js/rest.js';
import { SUPABASE_URL } from '../js/config.js';
import { createSync, BATCH_SIZE, FULL_SYNC_EVERY_MS } from '../js/sync.js';
import { createStore } from '../js/store.js';
import { buildTransaction, markDeleted, markRestored, defaultCategories, ValidationError } from '../js/model.js';
import { createMemoryDb } from './helpers/memory-db.js';

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const P2 = 'bbbbbbbb-0000-4000-8000-000000000002';
const ME = 'u-1';
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const jsonRes = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
const lunch = { kind: 'expense', amountMinor: 1250, categoryId: 'food', occurredOn: '2026-12-21', note: '假店甲' };

// ---------- 假服务器：columns= 有写的栏才改（同 PostgREST），较旧的略过（同 lww_guard） ----------
function fakeServer({ onPost } = {}) {
  let us = 0;
  const stamp = () => `2026-12-22T08:00:00.${String(++us).padStart(6, '0')}+00:00`;
  const data = { transactions: new Map(), categories: new Map(), category_keywords: new Map(), cards: new Map() };
  for (const c of defaultCategories()) data.categories.set(c.id, { ...c, server_updated_at: stamp() });
  const posts = [];
  const gets = [];
  const f = async (url, init = {}) => {
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    if (init.method === 'POST') {
      const rows = JSON.parse(init.body);
      const columns = u.searchParams.get('columns').split(',');
      const req = { url: String(url), table, rows, columns, body: init.body };
      posts.push(req);
      const custom = onPost && onPost(req);
      if (custom) return custom;
      const back = [];
      for (const r of rows) {
        const id = r.id ?? r.keyword;
        const old = data[table].get(id);
        if (old && Date.parse(old.updated_at) >= Date.parse(r.updated_at)) continue;
        const rec = { ...(table === 'transactions' ? { via: null, source: 'manual', pocket_id: null } : {}), ...old };
        for (const c of columns) rec[c] = r[c] === undefined ? null : r[c];
        rec.server_updated_at = stamp();
        data[table].set(id, rec);
        back.push({ id, updated_at: r.updated_at });
      }
      return jsonRes(201, back);
    }
    gets.push({ url: String(url), table });
    let rows = [...data[table].values()].sort((a, b) => (a.server_updated_at < b.server_updated_at ? -1 : 1));
    const gt = u.searchParams.get('server_updated_at');
    if (gt) rows = rows.filter((r) => Date.parse(r.server_updated_at) > Date.parse(gt.slice(3)));
    const or = u.searchParams.get('or');
    if (or) { const ts = /gt\."([^"]+)"/.exec(or)[1]; rows = rows.filter((r) => r.server_updated_at > ts); }
    const sel = u.searchParams.get('select').split(',');
    return jsonRes(200, rows.map((r) => Object.fromEntries(sel.map((c) => [c.split(':')[0], r[c.split(':').pop()] ?? null]))));
  };
  const put = (row) => data.transactions.set(row.id, { ...row, server_updated_at: stamp() });
  return { f, data, posts, gets, put, txPosts: () => posts.filter((p) => p.table === 'transactions') };
}

// 一台设备（各自的资料库、时钟、uuid 起点）
async function device(server, { seed = 0, at = '2026-12-22T09:00:00.000Z' } = {}) {
  let n = seed;
  let t = Date.parse(at);
  let clock = Date.parse('2026-12-22T10:00:00Z');
  const db = createMemoryDb();
  const writes = [];
  const raw = db.write.bind(db);
  db.write = (c) => { writes.push(c); return raw(c); };
  const store = createStore({ db, now: () => new Date((t += 1000)), uuid: () => U(++n) });
  await store.init();
  await store.setMeta('owner_user_id', ME);
  await store.setMeta('syncErrorVersion', 'v');
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  const sync = server && createSync({
    store, fetchFn: server.f, userId: ME, appVersion: 'v',
    getSession: async () => ({ session: { access_token: 'tok', user_id: ME } }),
    now: () => clock, setTimer: () => 0, clearTimer: () => {},
    isOnline: () => true, win: new EventTarget(), doc, locks: null,
  });
  return {
    db, store, sync, writes,
    later: (ms) => { clock += ms; },
    row: async (id) => (await db.getAll('transactions')).find((r) => r.id === id),
    warnless: async (fn) => { const o = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = o; } },
  };
}
const remote = (id, o = {}) => ({
  id, kind: 'expense', amount_minor: 4200, category_id: 'food', occurred_on: '2026-12-20', note: '假店乙',
  created_at: '2026-12-20T01:02:03.456789+00:00', updated_at: '2026-12-22T07:00:00.123456+00:00', deleted: false,
  via: null, source: 'manual', pocket_id: null, server_updated_at: '2026-12-22T07:00:01.000001+00:00', ...o,
});
const apply = (store, rows) => store.applyRemote('transactions', rows, { owner: ME });

// ---------- rest.js ----------
test('栏位：下载多 pocket_id（排最后）；固定的上传栏位没有它', () => {
  assert.deepEqual([...PULL_COLUMNS.transactions], [...UPLOAD_COLUMNS.transactions, 'via', 'source', 'pocket_id']);
  for (const t of Object.keys(UPLOAD_COLUMNS)) assert.ok(!UPLOAD_COLUMNS[t].includes('pocket_id'), t);
  for (const t of Object.keys(PULL_COLUMNS)) if (t !== 'transactions') assert.ok(!PULL_COLUMNS[t].includes('pocket_id'), t);
});

const TX_URL = `${SUPABASE_URL}/rest/v1/transactions?on_conflict=user_id,id&columns=id,kind,amount_minor,category_id,occurred_on,note,created_at,updated_at,deleted&select=id,updated_at`;
const TX_URL_POCKET = `${SUPABASE_URL}/rest/v1/transactions?on_conflict=user_id,id&columns=id,kind,amount_minor,category_id,occurred_on,note,created_at,updated_at,deleted,pocket_id&select=id,updated_at`;

test('upsertRows：没开 pocket → 网址和内容跟 v4.7 逐字一样（列上有键也不送）；开了才多 pocket_id；别的表开了也不多', async () => {
  const calls = [];
  const f = async (url, init) => { calls.push({ url: String(url), body: init.body }); return jsonRes(201, []); };
  const row = {
    id: U(1), kind: 'expense', amount_minor: 1, category_id: 'food', occurred_on: '2026-12-20', note: '',
    created_at: '2026-12-20T00:00:00.000Z', updated_at: '2026-12-20T00:00:00.000Z', deleted: false, dirty: 1,
  };
  await upsertRows(f, 'transactions', [row], 'tok');
  await upsertRows(f, 'transactions', [{ ...row, pocket_id: P1 }], 'tok');
  await upsertRows(f, 'transactions', [{ ...row, pocket_id: P1 }, row], 'tok', { pocket: true });
  await upsertRows(f, 'categories', [], 'tok', { pocket: true });
  const plain = '{"id":"00000000-0000-4000-8000-000000000001","kind":"expense","amount_minor":1,"category_id":"food","occurred_on":"2026-12-20","note":"","created_at":"2026-12-20T00:00:00.000Z","updated_at":"2026-12-20T00:00:00.000Z","deleted":false}';
  assert.deepEqual(calls[0], { url: TX_URL, body: `[${plain}]` });
  assert.deepEqual(calls[1], { url: TX_URL, body: `[${plain}]` });
  assert.equal(calls[2].url, TX_URL_POCKET);
  assert.deepEqual(JSON.parse(calls[2].body).map((r) => r.pocket_id), [P1, null]);
  assert.ok(!calls[3].url.includes('pocket_id'));
});

test('selectPage：账目的 select= 有 pocket_id', async () => {
  let url = '';
  await selectPage(async (u) => { url = String(u); return jsonRes(200, []); }, 'transactions', {}, 'tok');
  assert.ok(new URL(url).searchParams.get('select').endsWith(',via,source,pocket_id,server_updated_at'), url);
});

// ---------- model.js ----------
const ctx = { now: new Date('2026-12-22T09:00:00.000Z'), uuid: () => U(1) };

test('buildTransaction：给了 pocketId 就用；没给就照抄旧的；真的变了才标 pocket_set（传成功之前一直留着）', () => {
  const a = buildTransaction({ ...lunch, pocketId: P1 }, null, ctx);
  assert.deepEqual([a.pocket_id, a.pocket_set], [P1, 1]);
  const again = buildTransaction(lunch, a, ctx);
  assert.deepEqual([again.pocket_id, again.pocket_set], [P1, 1], '还没传上去，第二次修改不能弄丢');
  const synced = { ...a };
  delete synced.pocket_set;
  for (const input of [lunch, { ...lunch, pocketId: P1 }]) {
    const b = buildTransaction(input, synced, ctx);
    assert.equal(b.pocket_id, P1);
    assert.ok(!has(b, 'pocket_set'), '没换 Pocket 就不标');
  }
  const moved = buildTransaction({ ...lunch, pocketId: P2 }, synced, ctx);
  assert.deepEqual([moved.pocket_id, moved.pocket_set], [P2, 1]);
  const out = buildTransaction({ ...lunch, pocketId: null }, synced, ctx);
  assert.ok(!has(out, 'pocket_id'));
  assert.equal(out.pocket_set, 1);
  const outAgain = buildTransaction(lunch, out, ctx);
  assert.ok(!has(outAgain, 'pocket_id'));
  assert.equal(outAgain.pocket_set, 1, '还没传上去的「拿出来」不能被第二次修改弄丢');
});

test('buildTransaction：没放进 Pocket 的账，给 null、不给都跟以前一模一样（没用 Pocket 的人不会多传东西）', () => {
  const plain = buildTransaction(lunch, null, ctx);
  for (const existing of [null, plain]) for (const pocketId of [undefined, null]) {
    const r = buildTransaction({ ...lunch, pocketId }, existing, ctx);
    assert.ok(!has(r, 'pocket_id') && !has(r, 'pocket_set'));
  }
});

test('buildTransaction：收入不能在 Pocket——改成收入 → 拿出来；新增的收入带了 → 丢掉', () => {
  const pay = { ...lunch, kind: 'income', categoryId: 'salary' };
  const a = { ...buildTransaction({ ...lunch, pocketId: P1 }, null, ctx) };
  delete a.pocket_set;
  for (const input of [pay, { ...pay, pocketId: P2 }]) {
    const b = buildTransaction(input, a, ctx);
    assert.ok(!has(b, 'pocket_id'));
    assert.equal(b.pocket_set, 1);
  }
  for (const [input, existing] of [[{ ...pay, pocketId: P1 }, null], [pay, buildTransaction(lunch, null, ctx)]]) {
    const b = buildTransaction(input, existing, ctx);
    assert.ok(!has(b, 'pocket_id') && !has(b, 'pocket_set'));
  }
});

test('buildTransaction：pocketId 不是 null 也不是小写 uuid → ValidationError（不然上传会一直被拒）', () => {
  for (const bad of ['', 'x', P1.toUpperCase(), 0, {}, true]) {
    assert.throws(() => buildTransaction({ ...lunch, pocketId: bad }, null, ctx),
      (e) => e instanceof ValidationError && e.field === 'pocket', String(bad));
  }
});

test('删除、撤销删除：Pocket 和「还没传」的记号都还在', () => {
  const a = buildTransaction({ ...lunch, pocketId: P1 }, null, ctx);
  const del = markDeleted(a, ctx.now);
  assert.deepEqual([del.pocket_id, del.pocket_set], [P1, 1]);
  const back = markRestored(del, ctx.now);
  assert.deepEqual([back.pocket_id, back.pocket_set], [P1, 1]);
});

// ---------- store.js：下载 ----------
test('applyRemote：小写 uuid 才存；null、没有、大写、乱写都不放键', async () => {
  const { store, row } = await device();
  await apply(store, [
    remote(U(901), { pocket_id: P1 }), remote(U(902)), remote(U(903), { pocket_id: undefined }),
    remote(U(904), { pocket_id: P1.toUpperCase() }), remote(U(905), { pocket_id: 7 }),
  ]);
  assert.equal((await row(U(901))).pocket_id, P1);
  assert.equal(store.transactions().find((t) => t.id === U(901)).pocket_id, P1);
  for (const n of [902, 903, 904, 905]) assert.ok(!has(await row(U(n)), 'pocket_id'), String(n));
});

test('applyRemote：远端较新、已经拿出来 → 本机的键跟着拿掉', async () => {
  const { store, row } = await device();
  await apply(store, [remote(U(901), { pocket_id: P1 })]);
  await apply(store, [remote(U(901), { updated_at: '2026-12-22T07:30:00+00:00' })]);
  assert.ok(!has(await row(U(901)), 'pocket_id'));
});

test('applyRemote：时间相同、不是待上传、两边不同 → 只补这一栏；一样就一笔都不写', async () => {
  const { store, row, writes } = await device();
  const old = remote(U(901));
  delete old.pocket_id; // 旧版 App 拉的样子
  await apply(store, [old]);
  const before = await row(U(901));
  assert.equal(await apply(store, [remote(U(901), { pocket_id: P1 })]), 1);
  assert.deepEqual(await row(U(901)), { ...before, pocket_id: P1 });
  const n = writes.length;
  assert.equal(await apply(store, [remote(U(901), { pocket_id: P1 })]), 0);
  assert.equal(writes.length, n);
  assert.equal(await apply(store, [remote(U(901))]), 1); // 反过来：服务器没有 → 拿掉键
  assert.deepEqual(await row(U(901)), before);
});

test('applyRemote：本机待上传 → 以本机为准（补 via 时也不动 Pocket）', async () => {
  const { store, row } = await device();
  await apply(store, [remote(U(901), { pocket_id: P1 }), remote(U(902)), remote(U(903), { pocket_id: P1 })]);
  await store.saveTransaction({ ...lunch, id: U(901), pocketId: null });
  await store.saveTransaction({ ...lunch, id: U(902) });
  await store.saveTransaction({ ...lunch, id: U(903) });
  assert.equal(await apply(store, [901, 902, 903].map((n) => remote(U(n), { pocket_id: P2, via: 'tng' }))), 3);
  const [a, b, c] = [await row(U(901)), await row(U(902)), await row(U(903))];
  assert.deepEqual([a.via, b.via, c.via], ['tng', 'tng', 'tng']);
  assert.ok(!has(a, 'pocket_id') && a.pocket_set === 1);
  assert.ok(!has(b, 'pocket_id') && !has(b, 'pocket_set'));
  assert.ok(c.pocket_id === P1 && !has(c, 'pocket_set'), '没动过 Pocket 的，等传完拉回来再改');
  assert.equal(await apply(store, [remote(U(901), { pocket_id: P2, via: 'tng' })]), 0);
});

// ---------- store.js：上传写回 ----------
test('markUploaded：传成功 → 「还没传」的记号拿掉、Pocket 留着；上传途中又改过的不动', async () => {
  const { store, row } = await device();
  await apply(store, [remote(U(901), { pocket_id: P1 }), remote(U(903), { pocket_id: P1 })]);
  await store.saveTransaction({ ...lunch, id: U(901), pocketId: null });
  const b = await store.saveTransaction({ ...lunch, pocketId: P1 });
  await store.saveTransaction({ ...lunch, id: U(903), pocketId: null });
  const sent = await store.pendingRows('transactions');
  await store.saveTransaction({ ...lunch, id: U(903), amountMinor: 999 });
  await store.markUploaded('transactions', sent, sent.filter((r) => r.id !== b.id), { owner: ME }); // b 不在回传里＝服务器的比较新、被略过
  const a = await row(U(901));
  assert.ok(!has(a, 'pocket_id') && !has(a, 'pocket_set') && a.dirty === 0);
  const bNow = await row(b.id);
  assert.ok(bNow.pocket_id === P1 && !has(bNow, 'pocket_set') && bNow.dirty === 0);
  const c = await row(U(903));
  assert.ok(c.dirty === 1 && c.pocket_set === 1 && !has(c, 'pocket_id'), '还没传成功，记号要留着');
});

test('CSV：导出没有这一栏；同 id 重新导入，键还在', async () => {
  const { store, row } = await device();
  const a = await store.saveTransaction({ ...lunch, pocketId: P1 });
  const csv = store.exportCSV();
  assert.ok(!/pocket/i.test(csv) && !csv.includes(P1));
  const edited = csv.replace('假店甲', '假店丙').replace(a.updated_at, '2030-01-01T00:00:00.000Z');
  const { plan } = store.previewImport(edited);
  assert.equal(plan.imported, 1);
  await store.applyImport(plan);
  const r = await row(a.id);
  assert.equal(r.note, '假店丙');
  assert.equal(r.pocket_id, P1);
});

test('「我还了」和它的撤销：那笔账已经在 Pocket → 记完、撤销完都还在（卡片记成收入的，撤销后也放回去）', async () => {
  for (const kind of ['expense', 'income']) {
    const { store, row } = await device();
    const card = await store.saveCard({
      kind: 'bank', type: 'credit', name: '假卡甲', dueKind: 'monthly', dueDay: 28, amountMinor: null, recordExpense: true, categoryId: 'bills', note: '',
    });
    const period = '2026-12';
    const tx = { amountMinor: 5000, categoryId: 'bills', note: '假还款' };
    const first = await store.payCard(card.id, { period, tx });
    await store.saveTransaction({ ...lunch, id: first.tx.id, pocketId: P1 });
    await store.unpayCard(card.id);
    await store.saveTransaction({ ...lunch, id: first.tx.id });
    const again = await store.payCard(card.id, { period, tx: { ...tx, kind, categoryId: kind === 'income' ? 'other_income' : 'bills' } });
    assert.equal((await row(first.tx.id)).pocket_id, kind === 'income' ? undefined : P1, kind);
    await store.revertCardChange(again.token);
    const back = await row(first.tx.id);
    assert.equal(back.note, '假店甲');
    assert.equal(back.pocket_id, P1, kind);
  }
});

test('「我还了」的撤销：原本不在 Pocket 的账，记完才放进去的 → 撤销后一起拿出来（写回原本的样子）', async () => {
  const { store, row } = await device();
  const card = await store.saveCard({
    kind: 'bank', type: 'credit', name: '假卡甲', dueKind: 'monthly', dueDay: 28, amountMinor: null, recordExpense: true, categoryId: 'bills', note: '',
  });
  const pay = { period: '2026-12', tx: { amountMinor: 5000, categoryId: 'bills', note: '假还款' } };
  const { tx } = await store.payCard(card.id, pay);
  await store.unpayCard(card.id);
  await store.saveTransaction({ ...lunch, id: tx.id });
  const again = await store.payCard(card.id, pay);
  await store.saveTransaction({ ...lunch, id: tx.id, pocketId: P1 });
  await store.revertCardChange(again.token);
  const back = await row(tx.id);
  assert.equal(back.note, '假店甲');
  assert.ok(!has(back, 'pocket_id'));
  assert.equal(back.pocket_set, 1, '可能已经传上去了，要再传一次「拿出来」');
});

// ---------- 整轮同步 ----------
test('没放进 Pocket 的账：只有一个上传请求，网址跟以前逐字一样', async () => {
  const server = fakeServer();
  const { store, sync } = await device(server);
  await store.saveTransaction(lunch);
  assert.equal(await sync.syncNow(), 'ok');
  assert.deepEqual(server.txPosts().map((p) => p.url), [TX_URL]);
  assert.ok(!server.txPosts()[0].body.includes('pocket'));
});

test('混了两种：没动 Pocket 的先传、动过的后传，只有第二个请求带 pocket_id', async () => {
  const server = fakeServer();
  const { store, sync, row } = await device(server);
  const b = await store.saveTransaction({ ...lunch, pocketId: P1 });
  const a = await store.saveTransaction(lunch);
  assert.equal(await sync.syncNow(), 'ok');
  assert.deepEqual(server.txPosts().map((p) => [p.url, p.rows.map((r) => r.id)]), [[TX_URL, [a.id]], [TX_URL_POCKET, [b.id]]]);
  assert.equal(server.data.transactions.get(b.id).pocket_id, P1);
  assert.equal((await row(b.id)).pocket_id, P1);
  assert.ok(!has(await row(a.id), 'pocket_id'));
  assert.equal(store.syncCounts().pending, 0);
});

test(`两堆各自照 ${BATCH_SIZE} 笔切`, async () => {
  const server = fakeServer();
  const { store, sync } = await device(server);
  for (let i = 0; i < BATCH_SIZE + 1; i++) await store.saveTransaction({ ...lunch, pocketId: P1 });
  for (let i = 0; i < 3; i++) await store.saveTransaction(lunch);
  assert.equal(await sync.syncNow(), 'ok');
  assert.deepEqual(server.txPosts().map((p) => [p.rows.length, p.columns.includes('pocket_id')]), [[3, false], [BATCH_SIZE, true], [1, true]]);
});

test('旧版拉过、本机不知道在哪个 Pocket 的账改金额 → 上传不带 pocket_id、服务器的不会被洗掉、拉回来补上', async () => {
  const server = fakeServer();
  const { store, sync, row } = await device(server);
  const old = remote(U(901));
  delete old.pocket_id;
  await apply(store, [old]);
  server.put(remote(U(901), { pocket_id: P1 }));
  await store.saveTransaction({ ...lunch, id: U(901), amountMinor: 777 });
  assert.equal(await sync.syncNow(), 'ok');
  assert.deepEqual(server.txPosts().map((p) => p.url), [TX_URL]);
  const s = server.data.transactions.get(U(901));
  assert.equal(s.amount_minor, 777);
  assert.equal(s.pocket_id, P1);
  const r = await row(U(901));
  assert.equal(r.amount_minor, 777);
  assert.equal(r.pocket_id, P1);
  assert.equal(r.dirty, 0);
});

test('拿出来 → 上传带 null；另一台拉到后也拿掉；之后再改一次，跟以前一样传', async () => {
  const server = fakeServer();
  const a = await device(server);
  const b = await device(server, { seed: 100 });
  const tx = await a.store.saveTransaction({ ...lunch, pocketId: P1 });
  assert.equal(await a.sync.syncNow(), 'ok');
  assert.equal(await b.sync.syncNow(), 'ok');
  assert.equal((await b.row(tx.id)).pocket_id, P1);
  await a.store.saveTransaction({ ...lunch, id: tx.id, pocketId: null });
  assert.equal(await a.sync.syncNow(), 'ok');
  const sent = server.txPosts().pop();
  assert.equal(sent.url, TX_URL_POCKET);
  assert.equal(sent.rows[0].pocket_id, null);
  assert.ok(!has(await a.row(tx.id), 'pocket_id'));
  assert.equal(await b.sync.syncNow(), 'ok');
  assert.ok(!has(await b.row(tx.id), 'pocket_id'));
  await a.store.saveTransaction({ ...lunch, id: tx.id, amountMinor: 1 });
  assert.equal(await a.sync.syncNow(), 'ok');
  assert.equal(server.txPosts().pop().url, TX_URL);
});

test('另一台还没拉到最新就改同一笔的金额 → 不会把「拿出来」「换 Pocket」盖回去（审核 I-2）', async () => {
  for (const next of [null, P2]) {
    const server = fakeServer();
    const a = await device(server);
    const b = await device(server, { seed: 100, at: '2026-12-22T09:30:00.000Z' });
    const tx = await a.store.saveTransaction({ ...lunch, pocketId: P1 });
    await a.sync.syncNow();
    await b.sync.syncNow();
    assert.equal((await b.row(tx.id)).pocket_id, P1);
    await a.store.saveTransaction({ ...lunch, id: tx.id, pocketId: next });
    assert.equal(await a.sync.syncNow(), 'ok');
    await b.store.saveTransaction({ ...lunch, id: tx.id, amountMinor: 888 }); // 这时乙手机上还写着 P1
    assert.equal(await b.sync.syncNow(), 'ok');
    const s = server.data.transactions.get(tx.id);
    assert.deepEqual([s.amount_minor, s.pocket_id], [888, next]);
    assert.equal(await a.sync.syncNow(), 'ok');
    for (const d of [a, b]) {
      const r = await d.row(tx.id);
      assert.deepEqual([r.amount_minor, r.pocket_id ?? null, r.dirty], [888, next, 0]);
    }
  }
});

test('完整对账发现服务器少了一笔 → 重传时 Pocket 一起传', async () => {
  const server = fakeServer();
  const d = await device(server);
  const tx = await d.store.saveTransaction({ ...lunch, pocketId: P1 });
  const plain = await d.store.saveTransaction(lunch);
  assert.equal(await d.sync.syncNow(), 'ok');
  server.data.transactions.clear();
  const before = server.txPosts().length;
  d.later(FULL_SYNC_EVERY_MS + 1000);
  await d.warnless(() => d.sync.syncNow());
  await d.warnless(() => d.sync.syncNow());
  assert.equal(server.data.transactions.get(tx.id).pocket_id, P1);
  assert.equal(server.data.transactions.get(plain.id).pocket_id, null);
  assert.deepEqual(server.txPosts().slice(before).map((p) => p.url), [TX_URL, TX_URL_POCKET], '没放进 Pocket 的那笔照旧传');
  const r = await d.row(tx.id);
  assert.deepEqual([r.pocket_id, has(r, 'pocket_set'), d.store.syncCounts().pending], [P1, false, 0]);
});

test('完整对账：旧版拉过的账补上这一栏；都一样的时候一笔都不写', async () => {
  const server = fakeServer();
  const { store, sync, row, writes, later } = await device(server);
  const old = remote(U(901));
  delete old.pocket_id;
  await apply(store, [old]);
  server.put(remote(U(901), { pocket_id: P1 }));
  server.put(remote(U(902)));
  assert.equal(await sync.syncNow(), 'ok');
  assert.equal((await row(U(901))).pocket_id, P1);
  later(FULL_SYNC_EVERY_MS + 1000);
  const n = writes.length;
  assert.equal(await sync.syncNow(), 'ok');
  assert.ok(writes.length > n, '这轮真的有跑完整对账（游标、时间会写）');
  assert.deepEqual(writes.slice(n).filter((w) => w.transactions), []);
});

test('动过 Pocket 的那批连不上 → 照样下载（bot 记的账收得到），这轮回 fail；好了以后自己补传', async () => {
  let down = true;
  const server = fakeServer({ onPost: (p) => (down && p.columns.includes('pocket_id') ? jsonRes(500, { code: 'XX000' }) : null) });
  const d = await device(server);
  server.put(remote(U(950), { source: 'bot' }));
  const a = await d.store.saveTransaction(lunch);
  const b = await d.store.saveTransaction({ ...lunch, pocketId: P1 });
  await d.store.saveKeyword({ keyword: 'grab', categoryId: 'transport' });
  assert.equal(await d.warnless(() => d.sync.syncNow()), 'fail');
  assert.ok(server.posts.some((p) => p.table === 'category_keywords'), '后面的关键词照样上传');
  assert.equal((await d.row(U(950))).source, 'bot');
  assert.equal((await d.row(a.id)).dirty, 0);
  const waiting = await d.row(b.id);
  assert.equal(waiting.dirty, 1);
  assert.equal(waiting.pocket_id, P1);
  assert.equal(waiting.sync_error, undefined);
  assert.equal(d.sync.diagnostics().failures, 1);
  down = false;
  assert.equal(await d.sync.syncNow(), 'ok');
  assert.equal(server.data.transactions.get(b.id).pocket_id, P1);
  assert.equal(d.store.syncCounts().pending, 0);
});

test('第一批连不上 → 跟以前一样马上停（动过 Pocket 的不传、也不下载）', async () => {
  const server = fakeServer({ onPost: (p) => (p.table === 'transactions' ? jsonRes(500, { code: 'XX000' }) : null) });
  const d = await device(server);
  await d.store.saveTransaction(lunch);
  await d.store.saveTransaction({ ...lunch, pocketId: P1 });
  assert.equal(await d.warnless(() => d.sync.syncNow()), 'fail');
  assert.deepEqual(server.txPosts().map((p) => p.url), [TX_URL]);
  assert.deepEqual(server.gets, []);
});

test('动过 Pocket 的那批有坏资料 → 逐笔重传时每一笔也带 pocket_id，只标坏的那笔', async () => {
  let badId = '';
  const server = fakeServer({ onPost: (p) => (p.rows.some((r) => r.id === badId) ? jsonRes(400, { code: '23514' }) : null) });
  const d = await device(server);
  const good = await d.store.saveTransaction({ ...lunch, pocketId: P1 });
  const bad = await d.store.saveTransaction({ ...lunch, pocketId: P1 });
  badId = bad.id;
  assert.equal(await d.warnless(() => d.sync.syncNow()), 'ok');
  assert.deepEqual(server.txPosts().map((p) => [p.rows.length, p.url]), [[2, TX_URL_POCKET], [1, TX_URL_POCKET], [1, TX_URL_POCKET]]);
  assert.equal(server.data.transactions.get(good.id).pocket_id, P1);
  assert.deepEqual(d.store.syncErrorRows().txs.map((t) => t.id), [bad.id]);
  badId = ''; // 服务器修好了、App 换新版 → 重试时照样带 Pocket
  await d.store.clearSyncErrors({ owner: ME });
  assert.equal(await d.sync.syncNow(), 'ok');
  assert.equal(server.txPosts().pop().url, TX_URL_POCKET);
  assert.equal(server.data.transactions.get(bad.id).pocket_id, P1);
});

test('换 Pocket 的那笔，服务器上已经有更新的 → 上传被略过，本机跟回服务器的，不留「还没传」的记号', async () => {
  const server = fakeServer();
  const a = await device(server);
  const b = await device(server, { seed: 100 });
  const tx = await a.store.saveTransaction({ ...lunch, pocketId: P1 });
  await a.sync.syncNow();
  await b.sync.syncNow();
  a.later(60_000);
  await a.store.saveTransaction({ ...lunch, id: tx.id, amountMinor: 888 });
  await a.sync.syncNow();
  await b.store.saveTransaction({ ...lunch, id: tx.id, pocketId: P2 });
  assert.equal(await b.sync.syncNow(), 'ok');
  assert.equal(server.txPosts().pop().url, TX_URL_POCKET);
  const r = await b.row(tx.id);
  assert.deepEqual([r.amount_minor, r.pocket_id, has(r, 'pocket_set'), r.dirty], [888, P1, false, 0]);
  assert.equal(server.data.transactions.get(tx.id).pocket_id, P1);
});

test('动过 Pocket 的那批：401 换新 token 后重送还是带 pocket_id；传到一半换了账号 → 马上停、不下载', async () => {
  let first = true;
  const s1 = fakeServer({ onPost: (p) => { if (p.table !== 'transactions' || !first) return null; first = false; return jsonRes(401, {}); } });
  const a = await device(s1);
  const tx = await a.store.saveTransaction({ ...lunch, pocketId: P1 });
  assert.equal(await a.sync.syncNow(), 'ok');
  assert.deepEqual(s1.txPosts().map((p) => p.url), [TX_URL_POCKET, TX_URL_POCKET]);
  assert.equal(s1.data.transactions.get(tx.id).pocket_id, P1);

  let b = null;
  const s2 = fakeServer({ onPost: (p) => { if (p.table === 'transactions') b.db.write({ meta: { owner_user_id: 'u-2' } }); return null; } });
  b = await device(s2);
  await b.store.saveTransaction({ ...lunch, pocketId: P1 });
  await b.warnless(() => b.sync.syncNow());
  assert.equal(b.sync.status().state, 'other-owner');
  assert.deepEqual(s2.gets, []);
});

// ---------- AI 记的账（v5.0）：多传 source ----------
const TX_URL_AI = TX_URL.replace(',deleted&', ',deleted,source&');
const TX_URL_AI_POCKET = TX_URL.replace(',deleted&', ',deleted,pocket_id,source&');

test('四种账各传一次：一般、换过 Pocket、AI 记的、AI 记的又换过 Pocket；拉回来 AI 的还是 AI', async () => {
  const server = fakeServer();
  const { store, sync, row } = await device(server);
  const d = await store.saveTransaction({ ...lunch, byAi: true, pocketId: P1 });
  const c = await store.saveTransaction({ ...lunch, byAi: true });
  const b = await store.saveTransaction({ ...lunch, pocketId: P1 });
  const a = await store.saveTransaction(lunch);
  assert.equal(await sync.syncNow(), 'ok');
  assert.deepEqual(server.txPosts().map((p) => [p.url, p.rows.map((r) => r.id)]),
    [[TX_URL, [a.id]], [TX_URL_POCKET, [b.id]], [TX_URL_AI, [c.id]], [TX_URL_AI_POCKET, [d.id]]]);
  assert.deepEqual([a, b, c, d].map((t) => server.data.transactions.get(t.id).source), ['manual', 'manual', 'bot', 'bot']);
  assert.deepEqual(await Promise.all([a, b, c, d].map(async (t) => (await row(t.id)).source)), [undefined, undefined, 'bot', 'bot']);
  assert.equal(store.syncCounts().pending, 0);
});

test('TNG、Apple Pay 自动记的账（有 via）改过 → 跟以前一样传，不带 source', async () => {
  const server = fakeServer();
  const { store, sync } = await device(server);
  await apply(store, [remote(U(901), { via: 'tng', source: 'bot' })]);
  await store.saveTransaction({ ...lunch, id: U(901) });
  assert.equal(await sync.syncNow(), 'ok');
  assert.deepEqual(server.txPosts().map((p) => p.url), [TX_URL]);
});

test('Telegram 打字记的账改过、AI 先放「其他」传上去后再改分类 → 都带 source，服务器是最后那个分类', async () => {
  const server = fakeServer();
  const { store, sync } = await device(server);
  await apply(store, [remote(U(901), { source: 'bot' })]);
  await store.saveTransaction({ ...lunch, id: U(901) });
  const tx = await store.saveTransaction({ ...lunch, categoryId: 'other', byAi: true });
  assert.equal(await sync.syncNow(), 'ok');
  assert.ok(await store.recategorize(tx.id, { kind: 'expense', categoryId: 'food', ifUpdatedAt: tx.updated_at }));
  assert.equal(await sync.syncNow(), 'ok');
  assert.deepEqual(server.txPosts().map((p) => [p.url, p.rows.length]), [[TX_URL_AI, 2], [TX_URL_AI, 1]]);
  const s = server.data.transactions.get(tx.id);
  assert.deepEqual([s.source, s.category_id], ['bot', 'food']);
});

test('AI 那堆连不上 → 照样下载，这轮回 fail；好了以后自己补传', async () => {
  let down = true;
  const server = fakeServer({ onPost: (r) => (down && r.columns.includes('source') ? jsonRes(500, {}) : null) });
  const d = await device(server);
  server.put(remote(U(901)));
  await d.store.saveTransaction({ ...lunch, byAi: true });
  await d.store.saveTransaction({ ...lunch, byAi: true, pocketId: P1 });
  await d.store.saveTransaction(lunch);
  assert.equal(await d.warnless(() => d.sync.syncNow()), 'fail');
  assert.ok(await d.row(U(901)), '别的账照样拉得到');
  assert.equal(server.txPosts().length, 3, '两堆 AI 的各试一次，不会只试第一堆');
  assert.equal(d.store.syncCounts().pending, 2);
  down = false;
  assert.equal(await d.sync.syncNow(), 'ok');
  assert.equal(d.store.syncCounts().pending, 0);
});

test('AI 那堆有坏资料 → 逐笔重传时每一笔也带 source，只标坏的那笔', async () => {
  let bad = null;
  const server = fakeServer({ onPost: (r) => (r.rows.some((x) => x.id === bad) ? jsonRes(400, { code: '23514' }) : null) });
  const d = await device(server);
  const x = await d.store.saveTransaction({ ...lunch, byAi: true });
  bad = x.id;
  await d.store.saveTransaction({ ...lunch, byAi: true });
  assert.equal(await d.warnless(() => d.sync.syncNow()), 'ok');
  assert.ok(server.txPosts().every((p) => p.url === TX_URL_AI));
  assert.equal(server.txPosts().length, 3);
  assert.deepEqual(d.store.syncErrorRows().txs.map((t) => t.id), [bad]);
});
