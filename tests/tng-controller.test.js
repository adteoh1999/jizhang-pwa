// Task 10 修正第 1 轮：TNG 页的状态机（createTngController，不碰 DOM）——
// 操作失败后安静地再问状态（问不到就保留原画面，不能把显示密钥的画面换成错误页）、
// 在路上的旧状态晚到不能冲掉刚拿到的密钥（gate.invalidate）、AI 开关送出时念「正在更新…」、
// 回来没密钥时［重新产生密钥］先确认、create／reset 失败后的 status 用 5 秒逾时。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TNG_COPY, createTngController, tngRefreshAfterAction, tngRegenConfirm, keyAction, TNG_STATUS_AFTER_FAIL_MS,
} from '../js/ui/tng-page.js';

const T = TNG_COPY;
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
const snap = (c) => c.snapshot();

// ---------------- 纯函数 ----------------

test('tngRefreshAfterAction：操作成功 → normal（问不到就显示错误）；失败 → quiet（问不到就保留原画面）', () => {
  assert.equal(tngRefreshAfterAction({ ok: true, data: {} }), 'normal');
  assert.equal(tngRefreshAfterAction({ ok: false, reason: 'net', message: T.net }), 'quiet');
  assert.equal(tngRefreshAfterAction({ ok: false, reason: 'conflict', code: 'none' }), 'quiet');
  assert.equal(tngRefreshAfterAction(null), 'quiet');
});

test('tngRegenConfirm：回来没密钥（不是 lost）→ 先确认（破坏性）；lost 画面不确认', () => {
  assert.deepEqual(tngRegenConfirm(false), {
    title: '重新产生密钥？',
    message: '重新产生后，快捷指令里的旧密钥马上就不能用了，要把新的贴进去。',
    confirmLabel: '重新产生',
    cancelLabel: '取消',
    destructive: true,
  });
  assert.equal(tngRegenConfirm(true), null);
});

test('有密钥的四种状态（waiting、on、paused 各种原因、tg）：画面有［重新产生密钥］，按下先弹确认（用户 2026-12-02）；lost 照旧不确认', async () => {
  const want = {
    title: '重新产生密钥？',
    message: '重新产生后，快捷指令里的旧密钥马上就不能用了，要把新的贴进去。',
    confirmLabel: '重新产生',
    cancelLabel: '取消',
    destructive: true,
  };
  for (const st of [
    { ...ON, state: 'waiting', seen_at: null },
    ON,
    { ...ON, state: 'paused', paused: 'user' },
    { ...ON, state: 'paused', paused: 'tg_blocked' },
    { ...ON, state: 'paused', paused: 'x' },
    { ...ON, state: 'tg', tg: false },
  ]) {
    const c = createTngController(depsOf(fakeByAction({ status: [res(200, st)] })));
    await c.refresh();
    const what = `${st.state} ${st.paused}`;
    assert.equal(c.view().state, st.state, what);
    const b = c.view().buttons;
    assert.ok(b.includes('regen'), what);
    assert.equal(b.indexOf('regen') + 1, b.indexOf('revoke'), `${what}：［重新产生密钥］紧接在［作废密钥］前面`);
    // 画面（openTngPage 的 doKey）用 tngRegenConfirm(snapshot().lost) 决定要不要先确认
    assert.equal(snap(c).lost, false, what);
    assert.deepEqual(tngRegenConfirm(snap(c).lost), want, what);
  }
  // lost 画面：［重新产生密钥］不确认
  const f = fakeByAction({ reset: [res(503, {})], status: [res(200, SETUP)] });
  const c = createTngController(depsOf(f));
  await c.keyAction('reset');
  assert.deepEqual(c.view().buttons, ['regen', 'revoke']);
  assert.equal(tngRegenConfirm(snap(c).lost), null);
});

test('TNG_COPY.aiUpdating：「正在更新…」', () => {
  assert.equal(T.aiUpdating, '正在更新…');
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
  assert.equal(snap(c).st.state, 'error');
  await c.refresh();
  assert.equal(snap(c).st.state, 'error');
  await c.refresh();
  assert.equal(snap(c).st.state, 'on');
  await c.refresh({ quiet: true });
  assert.equal(snap(c).st.state, 'on', 'quiet 失败保留原画面');
  await c.refresh();
  assert.equal(snap(c).st.state, 'error', '一般失败显示错误');
  assert.equal(changes, 5);
});

test('控制器 keyAction：拿到密钥 → snapshot 有 key、画面是 setup＋拷贝；不叫 onChange（画面由呼叫的人在关遮罩后重画）', async () => {
  const f = fakeByAction({ create: [res(200, { key: KEY })], status: [res(200, SETUP)] });
  let changes = 0;
  const c = createTngController(depsOf(f), { onChange: () => { changes += 1; } });
  const r = await c.keyAction('create');
  assert.deepEqual(r, { message: null });
  assert.equal(snap(c).key, KEY);
  assert.equal(snap(c).lost, false);
  assert.deepEqual(c.view().buttons, ['copy', 'revoke']);
  assert.equal(changes, 0);
});

test('控制器 keyAction：503 而状态不是 off → lost；之后 refresh 到 off → lost 清掉', async () => {
  const f = fakeByAction({ reset: [res(503, {})], status: [res(200, SETUP), res(200, { state: 'off' })] });
  const c = createTngController(depsOf(f));
  await c.keyAction('reset');
  assert.equal(snap(c).lost, true);
  assert.deepEqual(c.view().lines, [T.lost]);
  await c.refresh();
  assert.equal(snap(c).lost, false);
  assert.equal(c.view().state, 'off');
});

test('控制器：lost 之后状态回到 waiting／on（旧密钥其实还能用）→ lost 清掉、画面不是 lost（Task 10 遗留）', async () => {
  const WAITING = { ...SETUP, state: 'waiting', tested_at: '2026-12-01T10:00:00.000Z' };
  for (const back of [ON, WAITING]) {
    // 从快捷指令 App 回来（visibilitychange）再问一次：用旧密钥测试成功了
    const f = fakeByAction({ reset: [res(503, {})], status: [res(200, SETUP), res(200, back)] });
    const c = createTngController(depsOf(f));
    await c.keyAction('reset');
    assert.equal(snap(c).lost, true);
    assert.deepEqual(c.view().lines, [T.lost]);
    await c.refresh({ quiet: true });
    assert.equal(snap(c).lost, false, back.state);
    assert.equal(c.view().state, back.state);
    assert.ok(!c.view().lines.includes(T.lost), back.state);
    // reset 没拿到回应、马上问到的状态就是 waiting／on → 一开始就不是 lost
    const f2 = fakeByAction({ reset: [res(503, {})], status: [res(200, back)] });
    const c2 = createTngController(depsOf(f2));
    await c2.keyAction('reset');
    assert.equal(snap(c2).lost, false, back.state);
    assert.equal(c2.view().state, back.state);
  }
});

test('控制器：lost 之后状态还是 setup／tg／paused → lost 留着（还不知道旧密钥能不能用）', async () => {
  for (const back of [SETUP, PAUSED, { ...SETUP, state: 'tg', tg: false }]) {
    const f = fakeByAction({ reset: [res(503, {})], status: [res(200, SETUP), res(200, back)] });
    const c = createTngController(depsOf(f));
    await c.keyAction('reset');
    await c.refresh({ quiet: true });
    assert.equal(snap(c).lost, true, back.state);
    assert.deepEqual(c.view().lines, [T.lost], back.state);
  }
});

// ---------------- 第 2 轮：新密钥要测试成功（tested_at 有值）才收起 ----------------
// SQL 的 reset 只清 last_test_at、不清 last_seen_at：收过通知的人 reset 后，状态马上就是 on（tested_at 是 null）。
// 所以「收起密钥／清 lost」看 tested_at，不看 state。
const ON_UNTESTED = { ...ON, tested_at: null };   // seen_at 还在（reset 前收过通知）

test('第 2 轮 (a)(b)：reset 时 seen_at 还在 → 状态 on 但 tested_at null → 密钥＋三步照样显示、不是 lost；tested_at 有值才收起', async () => {
  const f = fakeByAction({ reset: [res(200, { key: KEY })], status: [res(200, ON_UNTESTED), res(200, ON_UNTESTED), res(200, ON)] });
  const c = createTngController(depsOf(f));
  await c.keyAction('reset');
  assert.equal(snap(c).key, KEY);
  assert.equal(snap(c).lost, false);
  assert.deepEqual(c.view(), { state: 'setup', lines: [T.keyOnce, ...T.steps], buttons: ['copy', 'revoke'] });
  // 再问一次还是没测过 → 密钥还在
  await c.refresh({ quiet: true });
  assert.equal(snap(c).key, KEY);
  assert.deepEqual(c.view().buttons, ['copy', 'revoke']);
  // 测试成功（tested_at 有值）→ 密钥收起、显示已开启
  await c.refresh({ quiet: true });
  assert.equal(snap(c).key, null);
  assert.equal(c.view().state, 'on');
});

test('第 2 轮：手上有密钥、暂停中测试成功（tested_at 有值）→ 密钥也收起；状态问不到（error）不收', async () => {
  const f = fakeByAction({ reset: [res(200, { key: KEY })], status: [res(200, PAUSED), res(503, {}), res(200, { ...PAUSED, tested_at: '2026-12-01T12:00:00.000Z' })] });
  const c = createTngController(depsOf(f));
  await c.keyAction('reset');
  assert.equal(snap(c).key, KEY);
  await c.refresh();
  assert.equal(c.view().state, 'error');
  assert.equal(snap(c).key, KEY, '问不到状态不能丢密钥');
  await c.refresh();
  assert.equal(snap(c).key, null);
  assert.deepEqual(c.view(), { state: 'paused', lines: [T.paused], buttons: ['resume', 'regen', 'revoke'] });
});

test('第 2 轮 (c)：lost＋状态 on 但 tested_at null（reset 真的换了钥匙）→ 还是 lost；tested_at 有值（旧密钥测试成功）→ lost 清掉', async () => {
  const f = fakeByAction({ reset: [res(503, {})], status: [res(200, ON_UNTESTED), res(200, ON_UNTESTED), res(200, ON)] });
  const c = createTngController(depsOf(f));
  await c.keyAction('reset');
  assert.equal(snap(c).lost, true);
  assert.deepEqual(c.view().lines, [T.lost]);
  await c.refresh({ quiet: true });
  assert.equal(snap(c).lost, true);
  assert.deepEqual(c.view().lines, [T.lost]);
  await c.refresh({ quiet: true });
  assert.equal(snap(c).lost, false);
  assert.equal(c.view().state, 'on');
});

// ---------------- 竞速：旧状态晚到不能冲掉刚拿到的密钥（原本只有 headless 验，现在 node 就能测） ----------------

test('竞速：回到前景的背景 status（旧的 off）还在路上，用户按「开启」拿到密钥 → 旧回应晚到被丢掉，密钥还在', async () => {
  const stale = deferred();
  const log = [];
  const f = fakeByAction({
    status: [() => stale.promise, res(200, SETUP)],
    create: [res(200, { key: KEY })],
  }, log);
  const c = createTngController(depsOf(f));
  const bg = c.refresh({ quiet: true }); // 背景查询（会拿到旧的 off）
  for (let i = 0; i < 20 && !log.includes('fetch:status'); i += 1) await tick();
  assert.deepEqual(log, ['fetch:status'], '背景查询先送出');
  await c.keyAction('create');
  assert.equal(snap(c).key, KEY);
  stale.resolve(res(200, { state: 'off' })); // 旧回应这时才到
  await bg;
  assert.equal(snap(c).key, KEY, '密钥不能被旧的 off 清掉');
  assert.equal(c.view().state, 'setup');
  assert.deepEqual(c.view().buttons, ['copy', 'revoke']);
});

test('竞速：操作（暂停）之前发出的背景 status 晚到，不能把画面盖回暂停前', async () => {
  const stale = deferred();
  const log = [];
  const f = fakeByAction({ status: [() => stale.promise, res(200, PAUSED)], pause: [res(200, { ok: true })] }, log);
  const c = createTngController(depsOf(f));
  const bg = c.refresh({ quiet: true });
  for (let i = 0; i < 20 && !log.includes('fetch:status'); i += 1) await tick();
  await c.act('pause');
  assert.equal(c.view().state, 'paused');
  stale.resolve(res(200, ON));
  await bg;
  assert.equal(c.view().state, 'paused');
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
  assert.notEqual(c.snapshot().st, ON2);
  reply.resolve(res(200, { ok: true }));
  await p;
  assert.equal(changes, 2);
  return c;
}

test('竞速：暂停请求还在路上时，之前发出的背景 status 先到 → 丢掉', async () => {
  const c = await staleDuringAction('pause', (ctl) => ctl.act('pause'), PAUSED);
  assert.equal(c.view().state, 'paused');
});

test('竞速：AI 开关请求还在路上时，之前发出的背景 status 先到 → 丢掉', async () => {
  const c = await staleDuringAction('ai-consent', (ctl) => ctl.ai(true), { ...ON, ai_ok: { tng: true } });
  assert.equal(c.view().ai, true);
});

test('作废成功但状态问不到 → 错误页；重试时别的装置刚好又开了（setup）→ 不能把作废掉的旧密钥当成有效的显示', async () => {
  const f = fakeByAction({
    create: [res(200, { key: KEY })],
    status: [res(200, SETUP), res(503, {}), res(200, SETUP)],
    revoke: [res(200, { ok: true })],
  });
  const c = createTngController(depsOf(f));
  await c.keyAction('create');
  await c.act('revoke');
  assert.equal(c.view().state, 'error');
  assert.equal(c.snapshot().key, null);
  await c.refresh();
  assert.deepEqual(c.view(), { state: 'setup', lines: [T.keyGone, ...T.steps], buttons: ['regen', 'revoke'] });
});

// ---------------- 操作失败：安静地再问，问不到就保留原画面 ----------------

test('显示密钥时按［作废密钥］失败、状态也问不到 → 密钥画面还在（不换成错误页）', async () => {
  const f = fakeByAction({ create: [res(200, { key: KEY })], status: [res(200, SETUP), res(503, {})], revoke: [res(503, {})] });
  const c = createTngController(depsOf(f));
  await c.keyAction('create');
  const r = await c.act('revoke');
  assert.equal(r.ok, false);
  assert.equal(snap(c).key, KEY);
  assert.equal(c.view().state, 'setup');
  assert.deepEqual(c.view().buttons, ['copy', 'revoke']);
  assert.deepEqual(f.calls.map((b) => b.action), ['create', 'status', 'revoke', 'status']);
});

test('暂停中手上有密钥，按［继续］失败、状态问不到 → 密钥画面还在', async () => {
  const f = fakeByAction({ reset: [res(200, { key: KEY })], status: [res(200, PAUSED), res(500)], resume: [res(500)] });
  const c = createTngController(depsOf(f));
  await c.keyAction('reset');
  assert.deepEqual(c.view().buttons, ['copy', 'resume', 'revoke']);
  await c.act('resume');
  assert.equal(snap(c).key, KEY);
  assert.deepEqual(c.view().buttons, ['copy', 'resume', 'revoke']);
});

test('已开启时 AI 开关失败、状态问不到 → 保留已开启画面', async () => {
  const f = fakeByAction({ status: [res(200, ON), res(503, {})], 'ai-consent': [res(503, {})] });
  const c = createTngController(depsOf(f));
  await c.refresh();
  const r = await c.ai(true);
  assert.equal(r.ok, false);
  assert.equal(c.view().state, 'on');
});

test('操作成功 → 一般再问：状态问不到就显示错误页（不会假装成功）', async () => {
  const f = fakeByAction({ status: [res(200, ON), res(503, {})], pause: [res(200, { ok: true })] });
  const c = createTngController(depsOf(f));
  await c.refresh();
  const r = await c.act('pause');
  assert.equal(r.ok, true);
  assert.equal(c.view().state, 'error');
});

test('作废成功 → 密钥、lost 清掉，回到未开启', async () => {
  const f = fakeByAction({ create: [res(200, { key: KEY })], status: [res(200, SETUP), res(200, { state: 'off' })], revoke: [res(200, { ok: true })] });
  const c = createTngController(depsOf(f));
  await c.keyAction('create');
  await c.act('revoke');
  assert.equal(snap(c).key, null);
  assert.equal(c.view().state, 'off');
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
  assert.equal(c.view().ai, true);
});

// ---------------- 关页 ----------------

test('dispose：密钥丢掉；之后晚到的状态不再通知画面', async () => {
  const late = deferred();
  const log = [];
  const f = fakeByAction({ create: [res(200, { key: KEY })], status: [res(200, SETUP), () => late.promise] }, log);
  let changes = 0;
  const c = createTngController(depsOf(f), { onChange: () => { changes += 1; } });
  await c.keyAction('create');
  const p = c.refresh({ quiet: true });
  for (let i = 0; i < 20 && log.filter((l) => l === 'fetch:status').length < 2; i += 1) await tick();
  c.dispose();
  assert.equal(snap(c).key, null);
  late.resolve(res(200, SETUP));
  await p;
  assert.equal(changes, 0);
  assert.equal(snap(c).key, null);
});
