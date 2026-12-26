// Pocket 第 4a 段：画面叫服务器的那一层（js/pocket-api.js 的 createPockets）、名字整理、清单是几点拿的、分段控件的 set。
// 假 fetch，绝不连网；资料一律假名字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPockets } from '../js/pocket-api.js';
import { cleanName } from '../js/pocket.js';
import { optionSegmented } from '../js/ui/components.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { FakeNode, fakeDom } from './helpers/fake-dom.js';
import { loadBoth, fakeFetch, jsonRes, envOf } from './helpers/edge-fn.js';

const A = 'u-A';
const P1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const P2 = 'bbbbbbbb-0000-4000-8000-000000000002';
const pocket = (id, o = {}) => ({
  id, name: '假旅行', limit_minor: 100000, owner: true, invite: null,
  members: [{ no: 1, slot: 0, name: '假名1', me: true, owner: true, left: false, spent: null }], ...o,
});
const flush = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r)); };
const res = (status, obj) => new Response(typeof obj === 'string' ? obj : JSON.stringify(obj), { status });

// answers：每次 fetch 依序拿一个（函数就叫它）；gate() 做一个自己决定什么时候回的
function gate() {
  let open;
  const p = new Promise((r) => { open = r; });
  return { wait: () => p, open };
}
async function setup(answers = [], { owner = A, sessions = null, online = true } = {}) {
  let t = Date.parse('2026-12-22T09:00:00.000Z');
  const db = createMemoryDb();
  const store = createStore({ db, now: () => new Date((t += 1000)) });
  await store.init();
  if (owner) await store.setMeta('owner_user_id', owner);
  const calls = [];
  const asked = [];
  const fetchFn = async (url, init) => {
    calls.push({ ...JSON.parse(init.body), auth: init.headers.Authorization });
    assert.ok(answers.length > 0, '多送了请求');
    const a = answers.shift();
    return typeof a === 'function' ? a() : a;
  };
  const api = createPockets({
    store, fetchFn, userId: A, isOnline: () => online,
    getSession: async (failed) => { asked.push(failed); return sessions ? sessions.shift() : { session: { user_id: A, access_token: failed ? 'tok-2' : 'tok-1' } }; },
  });
  return { db, store, api, calls, asked };
}
async function quiet(fn) {
  const lines = [];
  const keep = [console.warn, console.error];
  console.warn = (...a) => { lines.push(a.join(' ')); };
  console.error = console.warn;
  try { return { r: await fn(), lines }; } finally { [console.warn, console.error] = keep; }
}

// ---------- 拿清单 ----------
test('load：拿清单、存起来、记下是几点拿的；还没拿过 → pocketsAt 是 null，重开 App 也记得', async () => {
  const { db, store, api, calls } = await setup([res(200, { pockets: [pocket(P1)] })]);
  assert.equal(store.pocketsAt(), null);
  assert.deepEqual(await api.load(), { ok: true });
  assert.deepEqual(calls, [{ action: 'list', auth: 'Bearer tok-1' }]);
  assert.deepEqual(store.pockets().map((p) => p.id), [P1]);
  const at = store.pocketsAt();
  assert.equal(typeof at, 'number');
  const again = createStore({ db });
  await again.init();
  assert.equal(again.pocketsAt(), at);
  // 只存明细，不算「拿过清单的时间」
  await store.savePockets({ rows: { [P1]: { pocket: pocket(P1), rows: [], more: false } } }, { owner: A });
  assert.equal(store.pocketsAt(), at);
});

test('load：清单是空的也算拿过', async () => {
  const { store, api } = await setup([res(200, { pockets: [] })]);
  await api.load();
  assert.deepEqual(store.pockets(), []);
  assert.notEqual(store.pocketsAt(), null);
});

test('load：同一时间只送一个；一起叫的拿到同一个结果，之后再叫才送新的', async () => {
  const g = gate();
  const { api, calls } = await setup([() => g.wait(), res(200, { pockets: [] })]);
  const two = [api.load(), api.load()];
  await flush();
  assert.equal(calls.length, 1);
  g.open(res(200, { pockets: [pocket(P1)] }));
  assert.deepEqual(await Promise.all(two), [{ ok: true }, { ok: true }]);
  await api.load();
  assert.equal(calls.length, 2);
});

test('建了之后，先前送出、晚到的清单不收（不会把刚建好的盖掉），改拿一次新的', async () => {
  const old = gate();
  const { store, api, calls } = await setup([() => old.wait(), res(200, { id: P2 }), res(200, { pockets: [pocket(P1), pocket(P2)] })]);
  const first = api.load();
  await flush();
  assert.deepEqual(await api.act('create', { name: '假家用', limit: 1, me: '甲' }), { ok: true, data: { id: P2 } });
  assert.deepEqual(await api.load(), { ok: true });
  assert.equal(store.pockets().length, 2);
  old.open(res(200, { pockets: [pocket(P1)] }));
  assert.deepEqual((await quiet(() => first)).r.ok, false, '答案已经用完：重拿那次失败，但旧的没有被存');
  assert.equal(store.pockets().length, 2, '旧的回应没有盖掉新的');
  assert.deepEqual(calls.map((c) => c.action), ['list', 'create', 'list', 'list']);
});

test('动作还没回来时送出的清单也不收（服务器可能还没建好）', async () => {
  const making = gate();
  const early = gate();
  const { store, api } = await setup([() => making.wait(), () => early.wait(), res(200, { pockets: [pocket(P1)] })]);
  const act = api.act('create', { name: '假旅行', limit: 1, me: '甲' });
  await flush();
  const load = api.load();
  await flush();
  making.open(res(200, { id: P1 }));
  await act;
  early.open(res(200, { pockets: [] }));
  assert.deepEqual(await load, { ok: true });
  assert.deepEqual(store.pockets().map((p) => p.id), [P1]);
});

// ---------- 每种结果 ----------
test('还没开始同步、账本是别人的、没网络：一个请求都不送', async () => {
  for (const [opts, reason] of [[{ owner: null }, 'unclaimed'], [{ owner: 'u-B' }, 'switched'], [{ online: false }, 'offline']]) {
    const { api, calls, asked } = await setup([], opts);
    assert.deepEqual(await api.load(), { ok: false, reason });
    assert.deepEqual(await api.act('join', { code: 'X', me: '甲' }), { ok: false, reason });
    assert.deepEqual([calls.length, asked.length], [0, 0], reason);
  }
});

test('登录：过期 → relogin；换了账号 → switched；暂时拿不到 → net；401 换新 token 再送一次，还是 401 → relogin', async () => {
  const one = async (sessions, answers = []) => { const s = await setup(answers, { sessions }); return { r: (await quiet(() => s.api.load())).r, ...s }; };
  assert.deepEqual((await one([{ invalid: true }])).r, { ok: false, reason: 'relogin' });
  assert.deepEqual((await one([{ session: { user_id: 'u-B', access_token: 't' } }])).r, { ok: false, reason: 'switched' });
  assert.deepEqual((await one([{ retry: true }])).r, { ok: false, reason: 'net' });
  const back = await setup([res(401, {}), res(200, { pockets: [] })]);
  assert.deepEqual((await quiet(() => back.api.load())).r, { ok: true });
  assert.deepEqual(back.calls.map((c) => c.auth), ['Bearer tok-1', 'Bearer tok-2']);
  assert.deepEqual(back.asked, [null, 'tok-1']);
  const no = await setup([res(401, {}), res(401, {})]);
  assert.deepEqual((await quiet(() => no.api.load())).r, { ok: false, reason: 'relogin' });
});

test('服务器的错误码照样交出去；断线、5xx、看不懂的 2xx → net；其他 → error；不认得的 code 不往外传', async () => {
  const cases = [
    [res(409, { code: 'many' }), { ok: false, reason: 'many' }],
    [res(400, { code: 'bad' }), { ok: false, reason: 'bad' }],
    [res(409, { code: 'full' }), { ok: false, reason: 'full' }],
    [res(409, { code: 'already', id: P1 }), { ok: false, reason: 'already', id: P1 }],
    [res(429, { code: 'limited' }), { ok: false, reason: 'limited' }],
    [res(404, { code: 'gone' }), { ok: false, reason: 'gone' }],
    [res(409, { code: 'overlap' }), { ok: false, reason: 'overlap' }],
    [res(409, { code: 'changed' }), { ok: false, reason: 'changed' }],
    [res(404, { code: 'NOT_FOUND', message: 'x' }), { ok: false, reason: 'error' }],
    [res(400, { error: '看不懂这个请求' }), { ok: false, reason: 'error' }],
    [res(503, { error: 'x' }), { ok: false, reason: 'net' }],
    [res(200, '<html>'), { ok: false, reason: 'net' }],
    [() => { throw new TypeError('offline'); }, { ok: false, reason: 'net' }],
  ];
  for (const [answer, want] of cases) {
    const { api } = await setup([answer]);
    assert.deepEqual((await quiet(() => api.act('join', { code: 'X', me: '甲' }))).r, want);
  }
});

test('load：清单不是阵列 → net；存不进去 → error；存的时候已经换了账号 → switched；都不丢错、旧的还在', async () => {
  const bad = await setup([res(200, { pockets: {} })]);
  assert.deepEqual((await quiet(() => bad.api.load())).r, { ok: false, reason: 'net' });
  const full = await setup([res(200, { pockets: [pocket(P1)] })]);
  full.db.failNextWrite(new Error('假旅行 满了'));
  const { r, lines } = await quiet(() => full.api.load());
  assert.deepEqual(r, { ok: false, reason: 'error' });
  assert.deepEqual(full.store.pockets(), []);
  assert.ok(lines.length === 1 && !lines[0].includes('假旅行'), '日志只记错误种类');
  const g = gate();
  const gone = await setup([() => g.wait()]);
  const p = gone.api.load();
  await flush();
  await gone.store.setMeta('owner_user_id', 'u-B');
  g.open(res(200, { pockets: [pocket(P1)] }));
  assert.deepEqual(await p, { ok: false, reason: 'switched' });
  assert.deepEqual(gone.store.pockets(), []);
});

// ---------- 名字 ----------
test('cleanName：跟服务器同一套（真的把名字送进 Edge Function 比对）', async () => {
  const ch = (...n) => String.fromCodePoint(...n);
  const names = [
    '出去玩', '  出去玩  ', `出${ch(0x200b)}去${ch(0xad)}玩${ch(0xfeff)}`, `a${ch(0x3000, 0x3000, 0xa0)}b`, '', '   ', ch(0x200b), 'x'.repeat(20), 'x'.repeat(21),
    ch(0x1f34b).repeat(20), ch(0x1f34b).repeat(21), `a${ch(9)}b`, `a${ch(10)}b`, `a${ch(0x2028)}b`, ch(0xd800), `a${ch(0x202e)}b`, 'a@b',
    `${ch(0x1f468, 0x200d, 0x1f469)}`,
  ];
  const UID = '44444444-4444-4444-8444-444444444444';
  const [[, { pkHandle }]] = await loadBoth('pocket');
  let ok = 0;
  for (const name of names) {
    const f = fakeFetch([['/auth/v1/user', () => jsonRes(200, { id: UID, email: 'a@example.invalid', app_metadata: { kind: 'email' } })], ['/rest/v1/rpc/', () => jsonRes(200, P1)]]);
    const { r } = await quiet(() => pkHandle(new Request('https://p.supabase.co/functions/v1/pocket', {
      method: 'POST', headers: { Origin: 'https://jizhang.adteoh.com', Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'create', id: P1, name, limit: 1, me: '甲' }),
    }), { env: envOf({ SUPABASE_URL: 'https://p.supabase.co', SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}' }), fetch: f }));
    const server = r.status === 200 ? f.callsTo('/rpc/')[0].body.p_name : null;
    assert.equal(cleanName(name, 20), server, JSON.stringify(name));
    if (server !== null) ok += 1;
  }
  assert.ok(ok >= 8 && ok < names.length, `收的、不收的都要有（收 ${ok} 个）`);
});

// ---------- 分段控件 ----------
test('optionSegmented 的 set：只换显示，不呼叫 onChange；不认得的不动', () => {
  const keep = [globalThis.document, globalThis.Node];
  const dom = fakeDom();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  try {
    const got = [];
    const seg = optionSegmented({ options: [{ id: 'a', label: '甲' }, { id: 'b', label: '乙' }], value: 'b', onChange: (v) => got.push(v), label: '选' });
    seg.set('a');
    assert.equal(seg.value(), 'a');
    assert.deepEqual(seg.element.querySelectorAll('.segment').map((b) => [b.getAttribute('aria-checked'), b.tabIndex]), [['true', 0], ['false', -1]]);
    assert.equal(seg.element.style['--i'], '0');
    seg.set('没有');
    assert.equal(seg.value(), 'a');
    assert.deepEqual(got, []);
  } finally {
    [globalThis.document, globalThis.Node] = keep;
    if (keep[0] === undefined) delete globalThis.document;
    if (keep[1] === undefined) delete globalThis.Node;
  }
});

// ---------- 某个 Pocket 的账（第 4b 段） ----------
const row = (n) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, no: 2, amount_minor: 100 * n, note: '假备注', occurred_on: '2026-12-20', created_at: '2026-12-20T01:00:00.000Z', cat_name: null, cat_icon: null, mark: null });

test('rows：带编号和笔数去拿，存起来；清单里那一个也换成新的', async () => {
  const { store, api, calls } = await setup([
    res(200, { pockets: [pocket(P1)] }),
    res(200, { pocket: pocket(P1, { limit_minor: 777 }), rows: [row(1)], more: true }),
  ]);
  await api.load();
  assert.deepEqual(await api.rows(P1, 30), { ok: true });
  assert.deepEqual(calls[1], { action: 'rows', pocket: P1, n: 30, auth: 'Bearer tok-1' });
  const got = store.pocketRows(P1);
  assert.deepEqual([got.rows.length, got.more, store.pocketById(P1).limit_minor], [1, true, 777]);
});

test('rows 带某一期：key、after 一起送，存的时候记住是哪一期的；没带 key 送出去的跟 v4.8 一字不差', async () => {
  const ok = () => res(200, { pocket: pocket(P1), rows: [row(1)], more: false });
  const { store, api, calls } = await setup([res(200, { pockets: [pocket(P1)] }), ok(), ok(), ok()]);
  await api.load();
  await api.rows(P1, 30, { key: '2026-12', after: '2026-12-31' });
  assert.equal(store.pocketRows(P1).key, '2026-12');
  await api.rows(P1, 30, { key: '2026-11' });
  await api.rows(P1, 30, { key: 'all', after: '2026-12-31' }); // 不重新算的
  assert.equal(store.pocketRows(P1).key, 'all');
  assert.deepEqual(calls.slice(1), [
    { action: 'rows', pocket: P1, n: 30, key: '2026-12', after: '2026-12-31', auth: 'Bearer tok-1' },
    { action: 'rows', pocket: P1, n: 30, key: '2026-11', auth: 'Bearer tok-1' },
    { action: 'rows', pocket: P1, n: 30, auth: 'Bearer tok-1' },
  ]);
});

test('rows save: false（翻以前的）：账只交给画面、不存进手机，时间照样整理；Pocket 自己有更新；失败、换了账号照旧', async () => {
  const { db, store, api } = await setup([
    res(200, { pockets: [pocket(P1)] }), res(200, { pocket: pocket(P1), rows: [row(1)], more: false }),
    res(200, { pocket: pocket(P1, { limit_minor: 777 }), rows: [{ ...row(2), created_at: '2026-12-20T01:00:00.123456+00:00' }], more: true }), res(404, { code: 'gone' }),
  ]);
  await api.load();
  await api.rows(P1, 30, { key: '2026-12' });
  const kept = store.pocketRows(P1);
  const old = { key: '2026-11', save: false };
  assert.deepEqual(await api.rows(P1, 30, old), { ok: true, data: { rows: [{ ...row(2), created_at: '2026-12-20T01:00:00.123Z' }], more: true } });
  assert.deepEqual([store.pocketRows(P1), store.pocketById(P1).limit_minor], [kept, 777]);
  assert.ok(!JSON.stringify(await db.getMeta('pocketCache')).includes(row(2).id), '资料库里也没有');
  assert.deepEqual((await quiet(() => api.rows(P1, 30, old))).r, { ok: false, reason: 'gone' });
  const g = gate();
  const other = await setup([res(200, { pockets: [pocket(P1)] }), () => g.wait()]);
  await other.api.load();
  const p = other.api.rows(P1, 30, old);
  await flush();
  await other.store.setMeta('owner_user_id', 'u-B');
  g.open(res(200, { pocket: pocket(P1), rows: [row(1)], more: false }));
  assert.deepEqual(await p, { ok: false, reason: 'switched' }, '别人的账号：连画面也不给');
});

test('退出、删掉成功：接下来的清单拿不拿得到都好，本机先拿掉它和别人的账；其他动作、没成功的都不动', async () => {
  for (const [action, answer, left] of [['leave', res(200, {}), [P2]], ['delete', res(200, {}), [P2]], ['revoke', res(200, {}), [P1, P2]], ['leave', res(500, {}), [P1, P2]]]) {
    const { store, api } = await setup([res(200, { pockets: [pocket(P1), pocket(P2)] }), res(200, { pocket: pocket(P1), rows: [row(1)], more: false }), answer]);
    await api.load();
    await api.rows(P1, 30);
    const at = store.pocketsAt();
    let drawn = 0;
    store.subscribe(() => { drawn += 1; });
    await quiet(() => api.act(action, { pocket: P1 }));
    assert.deepEqual(store.pockets().map((p) => p.id), left, action);
    assert.deepEqual([store.pocketRows(P1) === null, drawn], left.length === 1 ? [true, 1] : [false, 0]);
    assert.equal(store.pocketsAt(), at, '清单不是现在拿的，「上次更新」不能变');
  }
});

test('rows：404 → gone，本机的不动；看不懂的回应 → net，也不存', async () => {
  for (const [answer, reason] of [[res(404, { code: 'gone' }), 'gone'], [res(200, { pocket: pocket(P1) }), 'net'], [res(200, { rows: [], more: false }), 'net']]) {
    const { store, api } = await setup([res(200, { pockets: [pocket(P1)] }), answer]);
    await api.load();
    assert.deepEqual((await quiet(() => api.rows(P1, 30))).r, { ok: false, reason });
    assert.deepEqual([store.pocketRows(P1), store.pockets().length], [null, 1]);
  }
});

test('rows：做了一件事之后，先前送出、晚到的不收，改拿一次新的', async () => {
  const old = gate();
  const { store, api, calls } = await setup([
    res(200, { pockets: [pocket(P1)] }), () => old.wait(), res(200, {}), res(200, { pocket: pocket(P1, { name: '新名字' }), rows: [], more: false }),
  ]);
  await api.load();
  const p = api.rows(P1, 30);
  await flush();
  await api.act('edit', { pocket: P1, name: '新名字', limit: 1 });
  old.open(res(200, { pocket: pocket(P1, { name: '旧名字' }), rows: [], more: false }));
  assert.deepEqual(await p, { ok: true });
  assert.equal(store.pocketById(P1).name, '新名字');
  assert.deepEqual(calls.map((c) => c.action), ['list', 'rows', 'edit', 'rows']);
});

test('rows：同一个 Pocket 先问、后到的不存（清单先拿 30 笔，里面再按「看更早的」）；别的 Pocket、别期的不受影响', async () => {
  const [early, late] = [gate(), gate()];
  const few = { pocket: pocket(P1, { limit_minor: 1 }), rows: [row(1)], more: true };
  const { store, api, calls } = await setup([
    res(200, { pockets: [pocket(P1), pocket(P2)] }), () => early.wait(), () => late.wait(),
    res(200, { pocket: pocket(P1, { limit_minor: 777 }), rows: [row(1), row(2)], more: false }),
    res(200, { pocket: pocket(P1, { limit_minor: 777 }), rows: [], more: false }),
  ]);
  await api.load();
  const list = api.rows(P1, 30);
  await flush();
  const other = api.rows(P2, 30);
  await flush();
  assert.deepEqual(await api.rows(P1, 60), { ok: true });
  await api.rows(P1, 30, { key: '2026-11', save: false });
  early.open(res(200, few));
  assert.deepEqual(await list, { ok: true }, '有更新的在手机里：不算失败');
  assert.deepEqual([store.pocketRows(P1).rows.length, store.pocketRows(P1).more, store.pocketById(P1).limit_minor], [2, false, 777]);
  late.open(res(200, { pocket: pocket(P2), rows: [row(3)], more: false }));
  await other;
  assert.equal(store.pocketRows(P2).rows.length, 1, '另一个 Pocket 照样存');
  assert.equal(calls.length, 5);
});

test('rows：旧的先到、新的后到，两份都存；只翻过以前的，晚到的现在这一期照样存', async () => {
  const g = gate();
  const ok = (...n) => res(200, { pocket: pocket(P1), rows: n.map(row), more: false });
  const { store, api } = await setup([res(200, { pockets: [pocket(P1)] }), ok(1), ok(1, 2), () => g.wait(), ok(3)]);
  await api.load();
  await api.rows(P1, 30);
  assert.equal(store.pocketRows(P1).rows.length, 1);
  await api.rows(P1, 60);
  assert.equal(store.pocketRows(P1).rows.length, 2);
  const now = api.rows(P1, 90);
  await flush();
  await api.rows(P1, 30, { key: '2026-11', save: false });
  g.open(ok(1, 2, 3));
  await now;
  assert.equal(store.pocketRows(P1).rows.length, 3);
});

test('rows：后问的没拿到，先问的晚到照样存', async () => {
  const g = gate();
  const { store, api } = await setup([res(200, { pockets: [pocket(P1)] }), () => g.wait(), res(500, {})]);
  await api.load();
  const first = api.rows(P1, 30);
  await flush();
  assert.deepEqual((await quiet(() => api.rows(P1, 60))).r, { ok: false, reason: 'net' });
  g.open(res(200, { pocket: pocket(P1), rows: [row(1)], more: false }));
  assert.deepEqual(await first, { ok: true });
  assert.equal(store.pocketRows(P1).rows.length, 1);
});

test('rows：先问的还没到、中间做了一件事——有更新的在手机里就不再去拿（不会用 30 笔盖掉 60 笔）', async () => {
  const g = gate();
  const { store, api, calls } = await setup([
    res(200, { pockets: [pocket(P1)] }), () => g.wait(), res(200, {}), res(200, { pocket: pocket(P1), rows: [row(1), row(2)], more: false }),
  ]);
  await api.load();
  const list = api.rows(P1, 30);
  await flush();
  await api.act('edit', { pocket: P1, name: '新名字', limit: 1 });
  await api.rows(P1, 60);
  g.open(res(200, { pocket: pocket(P1), rows: [row(1)], more: true }));
  assert.deepEqual(await list, { ok: true });
  assert.equal(store.pocketRows(P1).rows.length, 2);
  assert.deepEqual(calls.map((c) => c.action), ['list', 'rows', 'edit', 'rows']);
});

test('rows：中间做了一件事、先问的重拿一次——还是算先问的，不盖掉后问的', async () => {
  const [early, big, again] = [gate(), gate(), gate()];
  const ans = (...n) => res(200, { pocket: pocket(P1), rows: n.map((x) => row(x)), more: false });
  const { store, api, calls } = await setup([res(200, { pockets: [pocket(P1)] }), () => early.wait(), res(200, {}), () => big.wait(), () => again.wait()]);
  await api.load();
  const list = api.rows(P1, 30);
  await flush();
  await api.act('edit', { pocket: P1, name: '新名字', limit: 1 });
  const older = api.rows(P1, 60);
  await flush();
  early.open(ans(1));
  await flush();
  assert.deepEqual(calls.map((c) => c.n), [undefined, 30, undefined, 60, 30], '先问的重拿了一次');
  big.open(ans(1, 2));
  await older;
  again.open(ans(1));
  assert.deepEqual(await list, { ok: true });
  assert.equal(store.pocketRows(P1).rows.length, 2);
});

test('rows：后问的存不进手机，先问的晚到照样存', async () => {
  const g = gate();
  const { store, api } = await setup([res(200, { pockets: [pocket(P1)] }), () => g.wait(), res(200, { pocket: pocket(P1), rows: [row(1), row(2)], more: false })]);
  await api.load();
  const first = api.rows(P1, 30);
  await flush();
  const { savePockets } = store;
  store.savePockets = async () => { throw new Error('存不进去'); };
  assert.deepEqual((await quiet(() => api.rows(P1, 60))).r, { ok: false, reason: 'error' });
  store.savePockets = savePockets;
  g.open(res(200, { pocket: pocket(P1), rows: [row(1)], more: false }));
  assert.deepEqual(await first, { ok: true });
  assert.equal(store.pocketRows(P1).rows.length, 1);
});

test('rows：后问的正在排队存，先问的刚好到——也不收', async () => {
  const g = gate();
  const { store, api } = await setup([res(200, { pockets: [pocket(P1)] }), () => g.wait(), res(200, { pocket: pocket(P1), rows: [row(1), row(2)], more: false })]);
  await api.load();
  const first = api.rows(P1, 30);
  await flush();
  const { savePockets } = store;
  let saves = 0;
  store.savePockets = async (...x) => {
    const r = savePockets(...x);
    if ((saves += 1) === 1) { g.open(res(200, { pocket: pocket(P1), rows: [row(1)], more: true })); await flush(); }
    return r;
  };
  assert.deepEqual(await api.rows(P1, 60), { ok: true });
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual([store.pocketRows(P1).rows.length, saves], [2, 1]);
});

test('rows：翻以前的先问、晚到——账照样交给画面', async () => {
  const g = gate();
  const ok = (n) => res(200, { pocket: pocket(P1), rows: [row(n)], more: false });
  const { api } = await setup([res(200, { pockets: [pocket(P1)] }), () => g.wait(), ok(1)]);
  await api.load();
  const old = api.rows(P1, 30, { key: '2026-11', save: false });
  await flush();
  await api.rows(P1, 30, { key: '2026-12' });
  g.open(ok(2));
  assert.deepEqual((await old).data.rows.map((r) => r.id), [row(2).id]);
});

test('rows：拿的时候换了账号 → 不存、回 switched', async () => {
  const g = gate();
  const { store, api } = await setup([res(200, { pockets: [pocket(P1)] }), () => g.wait()]);
  await api.load();
  const p = api.rows(P1, 30);
  await flush();
  await store.setMeta('owner_user_id', 'u-B');
  g.open(res(200, { pocket: pocket(P1), rows: [row(1)], more: false }));
  assert.deepEqual(await p, { ok: false, reason: 'switched' });
  assert.equal(store.pocketRows(P1), null);
});
