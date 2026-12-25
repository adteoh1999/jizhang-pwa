// 付款通知（v5.1）：App 里管「还没按的问句」的那层（js/auto-asks.js）。假 fetch，绝不连网；资料一律假名字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAutoAsks, followSync } from '../js/auto-asks.js';
import { SUPABASE_URL } from '../js/config.js';

const A = 'u-A';
const ask = (id, o = {}) => ({
  id, ask: 'add', src: 'tng', reason: 'big', kind: 'expense', amount_minor: 120000, category_id: 'auto_tng', occurred_on: '2026-12-24', note: 'FAKE MART',
  created_at: '2026-12-24T03:59:00+00:00', similar: null, ...o,
});
const TX = { id: 'p1', kind: 'expense', amount_minor: 120000, category_id: 'auto_tng', occurred_on: '2026-12-24', note: 'FAKE MART', deleted: false };
const res = (status, obj) => new Response(typeof obj === 'string' ? obj : JSON.stringify(obj), { status });
const listed = (...ids) => res(200, { asks: ids.map((id) => ask(id)) });
const ids = (api) => api.list().map((a) => a.id);
const flush = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r)); };
function gate() {
  let open;
  const p = new Promise((r) => { open = r; });
  return { wait: () => p, open };
}
// answers：每次 fetch 依序拿一个（函数就叫它）
function setup(answers = [], { owner = A, enabled = async () => true, sessions = null, online = true, meta } = {}) {
  const calls = [];
  const asked = [];
  const seen = [];
  const api = createAutoAsks({
    store: { getMeta: meta ?? (async (k) => (k === 'owner_user_id' ? owner : undefined)) },
    fetchFn: async (url, init) => {
      calls.push({ fn: url.replace(`${SUPABASE_URL}/functions/v1/`, ''), ...JSON.parse(init.body), auth: init.headers.Authorization });
      assert.ok(answers.length > 0, '多送了请求');
      const a = answers.shift();
      return typeof a === 'function' ? a() : a;
    },
    userId: A, enabled, isOnline: () => online,
    getSession: async (failed) => { asked.push(failed); return sessions ? sessions.shift() : { session: { user_id: A, access_token: failed ? 'tok-2' : 'tok-1' } }; },
  });
  const off = api.subscribe((list) => seen.push(list.map((a) => a.id)));
  return { api, calls, asked, seen, off, answers };
}
async function quiet(fn) {
  const lines = [];
  const keep = [console.warn, console.error];
  console.warn = (...a) => { lines.push(a.join(' ')); };
  console.error = console.warn;
  try { return { r: await fn(), lines }; } finally { [console.warn, console.error] = keep; }
}
const clean = (lines) => assert.ok(!/FAKE|120000|tok-|p1/.test(lines.join('\n')), lines.join('\n'));

test('refresh：拿清单、通知一次；清单没变不再通知；取消订阅后不叫', async () => {
  const { api, calls, seen, off } = setup([listed('p2', 'p1'), listed('p2', 'p1'), listed()]);
  assert.deepEqual(api.list(), []);
  await api.refresh();
  assert.deepEqual(calls, [{ fn: 'auto-ask', action: 'list', auth: 'Bearer tok-1' }]);
  assert.deepEqual(api.list(), [ask('p2'), ask('p1')]);
  await api.refresh();
  assert.deepEqual(seen, [['p2', 'p1']]);
  off();
  await api.refresh();
  assert.deepEqual(ids(api), []);
  assert.deepEqual(seen, [['p2', 'p1']]);
});

test('不是用自动记账的人（enabled 是 false）→ 一个请求都不送、清单是空的；问的时候出错也一样，不丢错', async () => {
  const { api, calls } = setup([], { enabled: async () => false });
  await api.refresh();
  assert.deepEqual(api.list(), []);
  assert.equal(calls.length, 0);
  let on = true;
  const b = setup([listed('p1')], { enabled: async () => on });
  await b.api.refresh();
  on = false;
  await b.api.refresh();
  assert.deepEqual(ids(b.api), [], '后来不是了：清掉');
  const c = setup([], { enabled: async () => { throw new Error('FAKE 坏了'); } });
  const { lines } = await quiet(() => c.api.refresh());
  assert.equal(c.calls.length, 0);
  assert.equal(lines.length, 1);
  clean(lines);
});

test('两个 refresh 一起叫只送一次；之后再叫才送新的', async () => {
  const g = gate();
  const { api, calls } = setup([g.wait, listed('p2')]);
  const both = Promise.all([api.refresh(), api.refresh()]);
  await flush();
  assert.equal(calls.length, 1);
  g.open(listed('p1'));
  await both;
  assert.deepEqual(ids(api), ['p1']);
  await api.refresh();
  assert.deepEqual(ids(api), ['p2']);
});

test('answer：送编号和 true／false；按成了从清单拿掉、通知，把结果交出去（另一边先按的也是结果）', async () => {
  for (const [yes, state, tx] of [[true, 'yes', TX], [false, 'no', null], [true, 'no', null], [false, 'yes', TX], [true, 'yes', { ...TX, deleted: true }], [true, 'gone', null]]) {
    const { api, calls, seen } = setup([listed('p2', 'p1'), res(200, { state, tx })]);
    await api.refresh();
    assert.deepEqual(await api.answer(ask('p1'), yes), { ok: true, state, tx });
    assert.deepEqual(calls[1], { fn: 'auto-ask', action: 'answer', id: 'p1', ask: 'add', yes, again: false, auth: 'Bearer tok-1' });
    assert.deepEqual(ids(api), ['p2']);
    assert.deepEqual(seen, [['p2', 'p1'], ['p2']]);
    await flush();
    assert.equal(calls.length, 2, '没有多送');
  }
});

test('answer：要撤销的照它自己那种送；「还是要记」多带 again（那时它已经不在清单里）', async () => {
  const { api, calls } = setup([listed('p1'), res(200, { state: 'no', tx: null }), res(200, { state: 'yes', tx: TX }), res(200, { state: 'yes', tx: { ...TX, deleted: true } })]);
  await api.refresh();
  await api.answer(ask('p1'), false);
  assert.deepEqual(ids(api), []);
  assert.deepEqual(await api.answer(ask('p1'), true, { again: true }), { ok: true, state: 'yes', tx: TX });
  assert.deepEqual(await api.answer(ask('p3', { ask: 'undo' }), true), { ok: true, state: 'yes', tx: { ...TX, deleted: true } });
  assert.deepEqual(calls.slice(2).map(({ id, ask: a, yes, again }) => [id, a, yes, again]), [['p1', 'add', true, true], ['p3', 'undo', true, false]]);
});

test('answer：没按成（open）→ 交出去、问句留着，可以再按', async () => {
  const { api, seen } = setup([listed('p1'), res(200, { state: 'open', tx: null }), res(200, { state: 'yes', tx: TX })]);
  await api.refresh();
  assert.deepEqual(await api.answer(ask('p1'), true), { ok: true, state: 'open', tx: null });
  assert.deepEqual(ids(api), ['p1']);
  assert.equal(seen.length, 1);
  assert.deepEqual(await api.answer(ask('p1'), true), { ok: true, state: 'yes', tx: TX });
  assert.deepEqual(ids(api), []);
});

test('answer：同一个还在送的时候再按（要记或不用）→ busy、不送第二次；别的可以；送完又能按', async () => {
  const g = gate();
  const { api, calls } = setup([listed('p2', 'p1'), g.wait, res(200, { state: 'no', tx: null }), listed('p1'), res(200, { state: 'yes', tx: TX })]);
  await api.refresh();
  const first = api.answer(ask('p1'), true);
  await flush();
  assert.deepEqual(await api.answer(ask('p1'), true), { ok: false, reason: 'busy' });
  assert.deepEqual(await api.answer(ask('p1'), false), { ok: false, reason: 'busy' });
  assert.deepEqual(await api.answer(ask('p2'), false), { ok: true, state: 'no', tx: null });
  assert.equal(calls.length, 3);
  g.open(res(503, { error: 'x' }));
  const { r } = await quiet(async () => { const out = await first; await flush(); return out; });
  assert.deepEqual(r, { ok: false, reason: 'net' });
  assert.equal((await api.answer(ask('p1'), true)).state, 'yes');
});

test('按完之后才回来的旧清单不收（不会把按过的放回来），改拿一次新的', async () => {
  const old = gate();
  const { api, calls, seen } = setup([listed('p2', 'p1'), old.wait, res(200, { state: 'yes', tx: TX }), listed('p2')]);
  await api.refresh();
  const late = api.refresh();
  await flush();
  await api.answer(ask('p1'), true);
  old.open(listed('p2', 'p1'));
  await late;
  assert.deepEqual(ids(api), ['p2']);
  assert.deepEqual(seen, [['p2', 'p1'], ['p2']]);
  assert.deepEqual(calls.map((c) => c.action), ['list', 'list', 'answer', 'list']);
});

test('按的时候送出去的旧请求没回来，之后的 refresh 会送新的（不等旧的）', async () => {
  const old = gate();
  const { api, calls } = setup([old.wait, res(200, { state: 'no', tx: null }), listed('p2'), listed('p2')]);
  const late = api.refresh();
  await flush();
  await api.answer(ask('p1'), false);
  await api.refresh();
  assert.deepEqual(ids(api), ['p2']);
  old.open(listed('p1'));
  await late;
  assert.deepEqual(ids(api), ['p2']);
  assert.deepEqual(calls.map((c) => c.action), ['list', 'answer', 'list', 'list']);
});

test('按完还没回来、清单先到（里面还有它）→ 回来是记好了，照样拿掉', async () => {
  const g = gate();
  const { api } = setup([listed('p1'), g.wait, listed('p2', 'p1')]);
  await api.refresh();
  const p = api.answer(ask('p1'), true);
  await flush();
  await api.refresh();
  assert.deepEqual(ids(api), ['p2', 'p1']);
  g.open(res(200, { state: 'yes', tx: TX }));
  await p;
  assert.deepEqual(ids(api), ['p2']);
});

test('连不上（不知道服务器做了没有）→ 自己马上重拿一次清单：其实记好了的会不见，免得他以为没记到、再手动记一笔', async () => {
  const { api, calls, seen } = setup([listed('p1'), () => { throw new TypeError('回应丢了'); }, listed()]);
  await api.refresh();
  const { r } = await quiet(async () => { const out = await api.answer(ask('p1'), true); await flush(); return out; });
  assert.deepEqual(r, { ok: false, reason: 'net' });
  assert.deepEqual(calls.map((c) => c.action), ['list', 'answer', 'list']);
  assert.deepEqual(seen, [['p1'], []]);
});

test('按了连不上之前送出的旧清单也不收', async () => {
  const old = gate();
  const { api, calls } = setup([old.wait, res(503, {}), listed()]);
  const late = api.refresh();
  await flush();
  await quiet(() => api.answer(ask('p1'), true));
  old.open(listed('p1'));
  await quiet(() => late);
  assert.deepEqual(ids(api), []);
  assert.deepEqual(calls.map((c) => c.action), ['list', 'answer', 'list']);
});

test('作废的旧清单收尾时，不会让正在拿的新清单被重复送', async () => {
  const old = gate(); const mid = gate(); const last = gate();
  const { api, calls } = setup([old.wait, res(200, { state: 'yes', tx: TX }), mid.wait, last.wait]);
  const late = api.refresh();
  await flush();
  await api.answer(ask('p1'), true);
  const second = api.refresh();
  let third;
  second.then(() => { third = api.refresh(); });
  old.open(listed('p1'));
  await flush();
  mid.open(listed('p2'));
  await late;
  await flush();
  assert.equal(calls.length, 4);
  const fourth = api.refresh();
  await flush();
  assert.equal(calls.length, 4, '第三次还没回来，再叫要共用');
  last.open(listed('p3'));
  await Promise.all([third, fourth]);
  assert.deepEqual(ids(api), ['p3']);
});

test('没送出：没网络、账本是别人的、还没开始同步', async () => {
  for (const [o, reason] of [[{ online: false }, 'offline'], [{ owner: 'u-B' }, 'switched'], [{ owner: null }, 'unclaimed']]) {
    const { api, calls } = setup([], o);
    await api.refresh();
    assert.deepEqual(await api.answer(ask('p1'), true), { ok: false, reason });
    assert.equal(calls.length, 0);
  }
  const { api } = setup([listed('p1')], { sessions: [{ session: { user_id: A, access_token: 'x' } }, { session: null }, { session: null }] });
  await api.refresh();
  assert.equal((await api.answer(ask('p1'), true)).ok, false);
  assert.deepEqual(ids(api), ['p1'], '问句留着');
});

test('登录：401 换新凭证再送一次，还是 401 → relogin；过期 → relogin；换了账号 → switched；暂时拿不到 → net', async () => {
  const a = setup([res(401, {}), res(200, { state: 'yes', tx: TX })]);
  const one = await quiet(() => a.api.answer(ask('p1'), true));
  assert.equal(one.r.state, 'yes');
  assert.deepEqual(a.calls.map((c) => c.auth), ['Bearer tok-1', 'Bearer tok-2']);
  assert.deepEqual(a.asked, [null, 'tok-1']);
  assert.deepEqual(one.lines, ['[auto-ask] answer 失败：HTTP 401']);
  const b = setup([res(401, {}), res(401, {})]);
  assert.deepEqual((await quiet(() => b.api.answer(ask('p1'), true))).r, { ok: false, reason: 'relogin' });
  for (const [s, reason] of [[{ invalid: true }, 'relogin'], [{ session: { user_id: 'u-B', access_token: 'x' } }, 'switched'], [{ session: null }, 'net']]) {
    const c = setup([], { sessions: [s] });
    assert.deepEqual(await c.api.answer(ask('p1'), true), { ok: false, reason });
  }
});

test('拿清单也一样：401 换新凭证再送一次', async () => {
  const { api, calls } = setup([res(401, {}), listed('p1')]);
  await quiet(() => api.refresh());
  assert.deepEqual(ids(api), ['p1']);
  assert.deepEqual(calls.map((c) => c.auth), ['Bearer tok-1', 'Bearer tok-2']);
});

test('服务器坏了、断线、看不懂的回应 → net；其他 → error；清单和问句都留着，日志没有内容', async () => {
  for (const [bad, reason] of [
    [() => { throw new TypeError('FAKE'); }, 'net'], [res(503, { error: 'FAKE' }), 'net'], [res(200, '<html>FAKE'), 'net'], [res(200, { state: 'maybe', tx: null }), 'net'],
    [res(200, {}), 'net'], [res(403, { error: 'FAKE' }), 'error'], [res(400, { error: 'FAKE' }), 'error'], [res(404, 'FAKE'), 'error'],
  ]) {
    const { api, seen, calls } = setup([listed('p1'), bad, res(503, {})]);
    await api.refresh();
    const { r, lines } = await quiet(async () => { const out = await api.answer(ask('p1'), true); await flush(); return out; });
    assert.deepEqual(r, { ok: false, reason });
    assert.equal(calls.length, reason === 'net' ? 3 : 2);
    assert.deepEqual(ids(api), ['p1']);
    assert.equal(seen.length, 1);
    clean(lines);
  }
  for (const bad of [() => { throw new TypeError('FAKE'); }, () => res(503, {}), () => res(200, { asks: null }), () => res(200, '[]'), () => res(404, 'FAKE')]) {
    const { api, seen } = setup([listed('p1'), bad]);
    await api.refresh();
    clean((await quiet(() => api.refresh())).lines);
    assert.deepEqual(ids(api), ['p1']);
    assert.equal(seen.length, 1);
  }
});

test('本机资料库读不到 → error，不丢错；之后还能再按', async () => {
  let broken = true;
  const { api } = setup([res(200, { state: 'yes', tx: TX })], { meta: async () => { if (broken) throw new Error('FAKE'); return A; } });
  const { r, lines } = await quiet(() => api.answer(ask('p1'), true));
  assert.deepEqual(r, { ok: false, reason: 'error' });
  clean(lines);
  broken = false;
  assert.equal((await api.answer(ask('p1'), true)).state, 'yes');
});

test('stop：还没回来的回来了也不通知；之后 refresh、answer 都不送', async () => {
  const g = gate();
  const { api, calls, seen } = setup([g.wait]);
  const p = api.refresh();
  await flush();
  api.stop();
  g.open(listed('p1'));
  await p;
  assert.deepEqual(seen, []);
  await api.refresh();
  assert.deepEqual(await api.answer(ask('p1'), true), { ok: false, reason: 'switched' });
  assert.equal(calls.length, 1);
});

test('一个订阅的人丢错，不影响别人和结果', async () => {
  const { api, seen } = setup([listed('p1')]);
  api.subscribe(() => { throw new Error('FAKE 画面坏了'); });
  const got = [];
  api.subscribe((l) => got.push(l.length));
  const { lines } = await quiet(() => api.refresh());
  assert.deepEqual([seen, got], [[['p1']], [1]]);
  clean(lines);
});

test('sw.js 的离线清单有 auto-asks.js', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /^ {2}'\.\/js\/auto-asks\.js',$/m);
});

test('refresh 回「有没有真的拿到清单」：断线、服务器说不行、看不懂、不用问的人、停了都是 false；重拿第二次的看第二次', async () => {
  const cases = [[listed('p1'), true], [listed(), true], [() => { throw new TypeError('FAKE'); }, false], [res(503, {}), false], [res(200, { asks: 'FAKE' }), false]];
  for (const [answer, want] of cases) {
    const { api } = setup([answer]);
    assert.equal((await quiet(() => api.refresh())).r, want);
  }
  assert.equal(await setup([], { enabled: async () => false }).api.refresh(), false);
  assert.equal((await quiet(() => setup([], { enabled: async () => { throw new Error('FAKE'); } }).api.refresh())).r, false);
  const g = gate();
  const b = setup([listed('p1'), g.wait, res(200, { state: 'no', tx: null }), listed()]);
  await b.api.refresh();
  const late = b.api.refresh();
  await flush();
  await b.api.answer(ask('p1'), false);
  g.open(listed('p1'));
  assert.equal(await late, true);
  b.api.stop();
  assert.equal(await b.api.refresh(), false);
});

test('followSync：每轮同步做完重拿一次清单（成功、失败都算；还没开始同步、没网络那种没跑的不算）；同步停了（登出、阻挡画面）就跟着停', () => {
  let tell;
  const log = [];
  followSync({ refresh: () => log.push('refresh'), stop: () => log.push('stop') }, { subscribe: (fn) => { tell = (state) => fn({ state }); } });
  for (const s of ['offline', 'syncing', 'syncing', 'idle', 'idle', 'syncing', 'error', 'unclaimed']) tell(s);
  assert.deepEqual(log, ['refresh', 'refresh']);
  for (const s of ['syncing', 'stopped']) tell(s);
  assert.deepEqual(log, ['refresh', 'refresh', 'stop']);
});
