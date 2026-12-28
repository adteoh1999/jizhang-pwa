// 自动记账页的状态（createTngController，不碰 DOM）：操作失败后安静地再问（问不到就保留原画面）、在路上的旧状态晚到不套用、
// AI 开关送出时念「正在更新…」、create／reset 失败后的 status 用 5 秒逾时。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTngController, tngRefreshAfterAction, keyAction, TNG_STATUS_AFTER_FAIL_MS } from '../js/auto-control.js';

const KEY = 'jza_AbCdEfGhIjKlMnOpQrStUvWxYz0123-_';
const res = (status, obj) => new Response(obj === undefined ? null : JSON.stringify(obj), { status });
const SETUP = { state: 'setup', paused: null, tg: true, tested_at: null, seen_at: null, recorded_at: null, ai_ok: {}, today: {} };
const ON = { ...SETUP, state: 'on', tested_at: '2026-12-01T10:00:00.000Z', seen_at: '2026-12-01T11:00:00.000Z' };
const PAUSED = { ...SETUP, state: 'paused', paused: 'user' };

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

// 假 auto-key：按 action 各自排队回（Response，或 (body) => Response／Promise<Response>）；记下每次的 body
function fakeByAction(map, log = []) {
  const q = Object.fromEntries(Object.entries(map).map(([k, v]) => [k, [...v]]));
  const f = async (url, init) => {
    const body = JSON.parse(init.body);
    log.push(`fetch:${body.action}`);
    f.calls.push(body);
    const next = q[body.action] && q[body.action].shift();
    if (next === undefined) throw new Error(`测试：${body.action} 没有预设的回应`);
    return typeof next === 'function' ? next(body) : next;
  };
  f.calls = [];
  return f;
}
const depsOf = (fetchFn) => ({
  fetchFn, userId: 'u-A', isOnline: () => true,
  getSession: async () => ({ session: { access_token: 'tok-u-A', user_id: 'u-A' } }),
});

// ---------------- 纯函数 ----------------

test('tngRefreshAfterAction：操作成功 → normal（问不到就显示错误）；失败 → quiet（问不到就保留原画面）', () => {
  assert.equal(tngRefreshAfterAction({ ok: true, data: {} }), 'normal');
  assert.equal(tngRefreshAfterAction({ ok: false, reason: 'net', message: '' }), 'quiet');
  assert.equal(tngRefreshAfterAction({ ok: false, reason: 'conflict', code: 'none' }), 'quiet');
  assert.equal(tngRefreshAfterAction(null), 'quiet');
});

// ---------------- create／reset 失败后的 status 用 5 秒逾时 ----------------

async function delaysOf(fn) {
  const orig = globalThis.setTimeout;
  const seen = [];
  globalThis.setTimeout = (cb, ms, ...a) => { seen.push(ms); return orig(cb, ms, ...a); };
  try { await fn(); } finally { globalThis.setTimeout = orig; }
  return seen;
}

test('keyAction：create／reset 失败后马上问的 status 用 5000 ms 逾时；成功时照预设 15000', async () => {
  assert.equal(TNG_STATUS_AFTER_FAIL_MS, 5000);
  const failSeen = await delaysOf(() => keyAction(depsOf(fakeByAction({ create: [res(503, {})], status: [res(200, SETUP)] })), 'create'));
  assert.deepEqual(failSeen.filter((ms) => ms >= 1000), [15000, 5000]);
  const okSeen = await delaysOf(() => keyAction(depsOf(fakeByAction({ reset: [res(200, { key: KEY })], status: [res(200, SETUP)] })), 'reset'));
  assert.deepEqual(okSeen.filter((ms) => ms >= 1000), [15000, 15000]);
  // 409／429 等明确失败也算失败
  const limitSeen = await delaysOf(() => keyAction(depsOf(fakeByAction({ create: [res(429, {})], status: [res(200, { state: 'off' })] })), 'create'));
  assert.deepEqual(limitSeen.filter((ms) => ms >= 1000), [15000, 5000]);
});

// ---------------- 控制器：基本 ----------------

test('控制器 refresh：成功套用；一般失败 → 错误画面；quiet 失败 → 保留原画面（还没画面时才显示错误）', async () => {
  const f = fakeByAction({ status: [res(503, {}), res(503, {}), res(200, ON), res(503, {}), res(503, {})] });
  let changes = 0;
  const c = createTngController(depsOf(f), { onChange: () => { changes += 1; } });
  await c.refresh({ quiet: true }); // 还没有画面：quiet 也只能显示错误
  assert.equal(c.st().state, 'error');
  await c.refresh();
  assert.equal(c.st().state, 'error');
  await c.refresh();
  assert.equal(c.st().state, 'on');
  await c.refresh({ quiet: true });
  assert.equal(c.st().state, 'on', 'quiet 失败保留原画面');
  await c.refresh();
  assert.equal(c.st().state, 'error', '一般失败显示错误');
  assert.equal(changes, 5);
});

// ---------------- 第 2 轮：新密钥要测试成功（tested_at 有值）才收起 ----------------
// SQL 的 reset 只清 last_test_at、不清 last_seen_at：收过通知的人 reset 后，状态马上就是 on（tested_at 是 null）。
// 所以「收起密钥／清 lost」看 tested_at，不看 state。
const ON_UNTESTED = { ...ON, tested_at: null };   // seen_at 还在（reset 前收过通知）

// ---------------- 竞速：旧状态晚到不能冲掉刚拿到的密钥（原本只有 headless 验，现在 node 就能测） ----------------

test('竞速：操作（暂停）之前发出的背景 status 晚到，不能把画面盖回暂停前', async () => {
  const stale = deferred();
  const log = [];
  const f = fakeByAction({ status: [() => stale.promise, res(200, PAUSED)], pause: [res(200, { ok: true })] }, log);
  const c = createTngController(depsOf(f));
  const bg = c.refresh({ quiet: true });
  for (let i = 0; i < 20 && !log.includes('fetch:status'); i += 1) await tick();
  await c.act('pause');
  assert.equal(c.st().state, 'paused');
  stale.resolve(res(200, ON));
  await bg;
  assert.equal(c.st().state, 'paused');
});

// 按下动作之前发出的背景 status，在动作请求还在路上时先到 → 要丢掉（画面不会闪回旧的）
async function staleDuringAction(action, run, after) {
  const stale = deferred();
  const reply = deferred();
  const log = [];
  const ON2 = { ...ON, today: { received: 9 } };
  const f = fakeByAction({ status: [res(200, ON), () => stale.promise, res(200, after)], [action]: [() => reply.promise] }, log);
  let changes = 0;
  const c = createTngController(depsOf(f), { onChange: () => { changes += 1; } });
  await c.refresh();
  assert.equal(changes, 1);
  const bg = c.refresh({ quiet: true });
  for (let i = 0; i < 20 && log.filter((l) => l === 'fetch:status').length < 2; i += 1) await tick();
  const p = run(c);
  for (let i = 0; i < 20 && !log.includes(`fetch:${action}`); i += 1) await tick();
  assert.ok(log.includes(`fetch:${action}`));
  stale.resolve(res(200, ON2)); // 按下之前发出的查询，这时才到
  await bg;
  assert.equal(changes, 1, `${action}：旧查询不能套用、不能重画`);
  assert.notEqual(c.st(), ON2);
  reply.resolve(res(200, { ok: true }));
  await p;
  assert.equal(changes, 2);
  return c;
}

test('竞速：暂停请求还在路上时，之前发出的背景 status 先到 → 丢掉', async () => {
  const c = await staleDuringAction('pause', (ctl) => ctl.act('pause'), PAUSED);
  assert.equal(c.st().state, 'paused');
});

test('竞速：AI 开关请求还在路上时，之前发出的背景 status 先到 → 丢掉', async () => {
  const c = await staleDuringAction('ai-consent', (ctl) => ctl.ai(true), { ...ON, ai_ok: { tng: true } });
  assert.equal(c.st().ai_ok.tng, true);
});

// ---------------- 操作失败：安静地再问，问不到就保留原画面 ----------------

test('已开启时 AI 开关失败、状态问不到 → 保留已开启画面', async () => {
  const f = fakeByAction({ status: [res(200, ON), res(503, {})], 'ai-consent': [res(503, {})] });
  const c = createTngController(depsOf(f));
  await c.refresh();
  const r = await c.ai(true);
  assert.equal(r.ok, false);
  assert.equal(c.st().state, 'on');
});

test('操作成功 → 一般再问：状态问不到就显示错误页（不会假装成功）', async () => {
  const f = fakeByAction({ status: [res(200, ON), res(503, {})], pause: [res(200, { ok: true })] });
  const c = createTngController(depsOf(f));
  await c.refresh();
  const r = await c.act('pause');
  assert.equal(r.ok, true);
  assert.equal(c.st().state, 'error');
});

test('act 只接受 pause／resume／revoke', async () => {
  const c = createTngController(depsOf(fakeByAction({})));
  await assert.rejects(() => c.act('create'));
});

// ---------------- AI 开关：送出时念「正在更新…」 ----------------

test('AI 开关：送出前念「正在更新…」；送 {src:tng, on}；之后再问状态', async () => {
  const log = [];
  const f = fakeByAction({ status: [res(200, ON), res(200, { ...ON, ai_ok: { tng: true } })], 'ai-consent': [res(200, { ok: true })] }, log);
  const c = createTngController(depsOf(f), { announce: (t) => log.push(`announce:${t}`) });
  await c.refresh();
  await c.ai(true);
  assert.deepEqual(log, ['fetch:status', 'announce:正在更新…', 'fetch:ai-consent', 'fetch:status']);
  assert.deepEqual(f.calls[1], { action: 'ai-consent', src: 'tng', on: true });
  assert.equal(c.st().ai_ok.tng, true);
});

// ---------------- 关页 ----------------

test('dispose：之后晚到的状态不再通知画面、也不再问', async () => {
  const late = deferred();
  const log = [];
  const f = fakeByAction({ status: [() => late.promise] }, log);
  let changes = 0;
  const c = createTngController(depsOf(f), { onChange: () => { changes += 1; } });
  const p = c.refresh({ quiet: true });
  for (let i = 0; i < 20 && log.length < 1; i += 1) await tick();
  c.dispose();
  late.resolve(res(200, SETUP));
  await p;
  await c.refresh();
  assert.deepEqual([changes, log.length], [0, 1]);
});
