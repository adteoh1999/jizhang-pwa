// 自动记账跟服务器说话的部分：tngWhen、auto-key 客户端（callAutoKey）、autoCall／keyAction／setAi…，用假 fetch 测。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callAutoKey } from '../js/auto-api.js';
import { AUTO_NET, tngWhen, autoCall, keyAction, setAi, simpleAction, loadStatus, createLatestGate } from '../js/auto-control.js';
import { SUPABASE_URL, SUPABASE_KEY } from '../js/config.js';

const T = AUTO_NET;
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
// 去掉注释（/* */ 与行首或空白后的 //）：注释里提到 localStorage 不算
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const URL_AK = `${SUPABASE_URL}/functions/v1/auto-key`;
const KEY = 'jza_AbCdEfGhIjKlMnOpQrStUvWxYz0123-_';
const res = (status, obj) => new Response(obj === undefined ? null : JSON.stringify(obj), { status });
const hangUntilAbort = (url, init) => new Promise((_, reject) => {
  init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
});
// 记下 setTimeout 的毫秒数（锁住默认超时）
async function delaysOf(fn) {
  const orig = globalThis.setTimeout;
  const seen = [];
  globalThis.setTimeout = (cb, ms, ...a) => { seen.push(ms); return orig(cb, ms, ...a); };
  try { await fn(); } finally { globalThis.setTimeout = orig; }
  return seen;
}
// 把 console 各种输出都收起来（确认密钥没被印出来）
async function captureConsole(fn) {
  const names = ['log', 'info', 'warn', 'error', 'debug'];
  const orig = Object.fromEntries(names.map((n) => [n, console[n]]));
  const out = [];
  for (const n of names) console[n] = (...a) => { out.push(a.map(String).join(' ')); };
  try { await fn(); } finally { for (const n of names) console[n] = orig[n]; }
  return out;
}

// 假 auto-key：replies 依序回（每个是 Response 或 (body) => Response）；记下每次的 action、body、token
function fakeAk(replies) {
  const calls = [];
  const queue = [...replies];
  const f = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, init, body, auth: init.headers && init.headers.Authorization });
    const next = queue.shift();
    if (next === undefined) throw new Error('测试：没有预设的回应');
    return typeof next === 'function' ? next(body, init, url) : next;
  };
  f.calls = calls;
  return f;
}
const sess = (id = 'u-A', tok = `tok-${id}`) => ({ access_token: tok, user_id: id });
function depsOf(fetchFn, { online = true, sessions = [sess()], userId = 'u-A' } = {}) {
  const asked = [];
  let i = 0;
  const getSession = async (failedToken) => {
    asked.push(failedToken);
    const s = sessions[Math.min(i, sessions.length - 1)];
    i += 1;
    return typeof s === 'function' ? s() : { session: s };
  };
  return { deps: { fetchFn, userId, isOnline: () => online, getSession }, asked };
}

const ST_ON = {
  state: 'on', paused: null, tg: true, tested_at: '2026-12-01T10:00:00.000Z', seen_at: null, recorded_at: null,
  ai_ok: {}, today: { received: 3, recorded: 2, asked: 0, dropped: 1, unsupported: 0, unnotified: 0 },
};

// ---------------- 定稿文字（Global Constraints，逐字） ----------------

// ---------------- tngWhen ----------------

test('AUTO_NET：句子逐字（都是定稿过的）', () => {
  assert.deepEqual({ ...AUTO_NET }, {
    never: '还没有', net: '暂时连不上，请稍后再试',
    relogin: '登录已过期，请先在「个人」页「同步」那一列重新登录。', switched: '账号已更换，请重新整理。', aiUpdating: '正在更新…',
  });
});

test('tngWhen：null／空／坏字串 →「还没有」', () => {
  const now = new Date(2026, 11, 2, 21, 0);
  assert.equal(tngWhen(null, now), '还没有');
  assert.equal(tngWhen('', now), '还没有');
  assert.equal(tngWhen('不是时间', now), '还没有');
  assert.equal(tngWhen(undefined, now), '还没有');
});

test('tngWhen：同一天（装置本地时间）→「今天下午 8:15」，跟首页同一种写法；半夜 00:05 也是今天', () => {
  const now = new Date(2026, 11, 2, 21, 0);
  assert.equal(tngWhen(new Date(2026, 11, 2, 20, 15).toISOString(), now), '今天下午 8:15');
  assert.equal(tngWhen(new Date(2026, 11, 2, 0, 5).toISOString(), now), '今天上午 12:05');
  const early = new Date(2026, 11, 2, 0, 6);
  assert.equal(tngWhen(new Date(2026, 11, 2, 0, 5).toISOString(), early), '今天上午 12:05');
  // 前一天 23:59 不是今天
  assert.equal(tngWhen(new Date(2026, 11, 1, 23, 59).toISOString(), early), '昨天下午 11:59');
});

test('tngWhen：前一天 →「昨天下午 8:15」，跨月、跨年都算', () => {
  assert.equal(tngWhen(new Date(2026, 11, 1, 20, 15).toISOString(), new Date(2026, 11, 2, 9, 0)), '昨天下午 8:15');
  // 跨月：12 月 1 日 00:05 看 11 月 30 日 23:50
  assert.equal(tngWhen(new Date(2026, 10, 30, 23, 50).toISOString(), new Date(2026, 11, 1, 0, 5)), '昨天下午 11:50');
  // 跨年
  assert.equal(tngWhen(new Date(2026, 11, 31, 8, 3).toISOString(), new Date(2027, 0, 1, 10, 0)), '昨天上午 8:03');
});

test('tngWhen：其他 →「12 月 1 日下午 8:15」（月日不补零）；不同年份前面加年', () => {
  const now = new Date(2026, 11, 3, 9, 0);
  assert.equal(tngWhen(new Date(2026, 11, 1, 20, 15).toISOString(), now), '12 月 1 日下午 8:15');
  assert.equal(tngWhen(new Date(2026, 10, 28, 7, 5).toISOString(), now), '11 月 28 日上午 7:05');
  assert.equal(tngWhen(new Date(2025, 11, 1, 20, 15).toISOString(), now), '2025 年 12 月 1 日下午 8:15');
  // 手机时钟慢、时间在「明天」：照日期显示，不说今天
  assert.equal(tngWhen(new Date(2026, 11, 4, 1, 0).toISOString(), now), '12 月 4 日上午 1:00');
});

// ---------------- tngView ----------------

// ---------------- 有密钥的画面都有［重新产生密钥］（用户 2026-12-02） ----------------

test('createLatestGate：只用最新一次的结果；按了动作（invalidate）之前在路上的状态都作废', () => {
  const g = createLatestGate();
  const a = g.begin();
  const b = g.begin();
  assert.equal(g.isLatest(a), false);
  assert.equal(g.isLatest(b), true);
  g.invalidate(); // 例如回到前景的背景查询还在路上，用户按了「开启」：晚到的旧状态不能盖掉密钥
  assert.equal(g.isLatest(b), false);
  const c = g.begin();
  assert.equal(g.isLatest(c), true);
});

// ---------------- callAutoKey ----------------

test('callAutoKey：POST functions/v1/auto-key，带 apikey、Bearer token、JSON；body 是 {action, ...args}', async () => {
  const f = fakeAk([res(200, { state: 'off' }), res(200, { ok: true }), res(200, {})]);
  const r = await callAutoKey(f, 'tok-1', 'status');
  assert.deepEqual(r, { status: 200, body: { state: 'off' } });
  const c = f.calls[0];
  assert.equal(c.url, URL_AK);
  assert.equal(c.init.method, 'POST');
  assert.equal(c.init.headers.apikey, SUPABASE_KEY);
  assert.equal(c.init.headers.Authorization, 'Bearer tok-1');
  assert.equal(c.init.headers['Content-Type'], 'application/json');
  assert.deepEqual(c.body, { action: 'status' });
  await callAutoKey(f, 'tok-1', 'ai-consent', { src: 'tng', on: true });
  assert.deepEqual(f.calls[1].body, { action: 'ai-consent', src: 'tng', on: true });
  await callAutoKey(f, 'tok-1', 'pause', { action: 'revoke' });
  assert.equal(f.calls[2].body.action, 'pause', 'args 里的 action 不能盖掉第三个参数');
});

test('callAutoKey：逾时 → {status:0, body:null}；网络错误也是 0', async () => {
  assert.deepEqual(await callAutoKey(fakeAk([hangUntilAbort]), 't', 'create', {}, { timeoutMs: 20 }), { status: 0, body: null });
  const boom = async () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(await callAutoKey(boom, 't', 'status'), { status: 0, body: null });
});

test('callAutoKey：预设逾时 15 秒', async () => {
  const seen = await delaysOf(() => callAutoKey(fakeAk([res(200, {})]), 't', 'status'));
  assert.ok(seen.includes(15000), String(seen));
});

test('callAutoKey：不是 JSON、是阵列 → body null；状态码照传', async () => {
  const f = fakeAk([new Response('<html>', { status: 502 }), res(200, [1]), res(409, { code: 'none' })]);
  assert.deepEqual(await callAutoKey(f, 't', 'status'), { status: 502, body: null });
  assert.deepEqual(await callAutoKey(f, 't', 'status'), { status: 200, body: null });
  assert.deepEqual(await callAutoKey(f, 't', 'reset'), { status: 409, body: { code: 'none' } });
});

test('callAutoKey：日志不印回应内容（密钥）', async () => {
  const out = await captureConsole(async () => {
    await callAutoKey(fakeAk([res(200, { key: KEY })]), 't', 'create');
    await callAutoKey(fakeAk([res(503, { key: KEY, error: 'x' })]), 't', 'create');
  });
  assert.ok(!out.some((l) => l.includes(KEY) || l.includes('tok-')), out.join('\n'));
});

// ---------------- autoCall（拿登录、401 换新一次、错误对应） ----------------

test('autoCall：成功 → {ok:true, data}，用这个账号的 token', async () => {
  const f = fakeAk([res(200, { state: 'off' })]);
  const { deps } = depsOf(f);
  assert.deepEqual(await autoCall(deps, 'status'), { ok: true, data: { state: 'off' } });
  assert.equal(f.calls[0].auth, 'Bearer tok-u-A');
});

test('autoCall：离线不叫服务器 → offline「暂时连不上」', async () => {
  const f = fakeAk([]);
  const { deps } = depsOf(f, { online: false });
  assert.deepEqual(await autoCall(deps, 'create'), { ok: false, reason: 'offline', message: T.net });
  assert.equal(f.calls.length, 0);
});

test('autoCall：401 → 用失败的 token 换新一次再叫；再 401 → 重新登录', async () => {
  const f = fakeAk([res(401, { error: '请重新登录后再试' }), res(200, { ok: true })]);
  const { deps, asked } = depsOf(f, { sessions: [sess('u-A', 'old'), sess('u-A', 'new')] });
  assert.deepEqual(await autoCall(deps, 'pause'), { ok: true, data: { ok: true } });
  assert.deepEqual(asked, [null, 'old']);
  assert.deepEqual(f.calls.map((c) => c.auth), ['Bearer old', 'Bearer new']);
  const g = fakeAk([res(401, {}), res(401, {})]);
  assert.deepEqual(await autoCall(depsOf(g).deps, 'pause'), { ok: false, reason: 'relogin', message: T.relogin });
  assert.equal(g.calls.length, 2);
});

test('autoCall：登录失效 → relogin；拿不到登录 → offline（没送出）；登录的已不是这个账号 → switched（都不叫服务器）', async () => {
  const f = fakeAk([]);
  assert.deepEqual(await autoCall(depsOf(f, { sessions: [() => ({ invalid: true })] }).deps, 'status'), { ok: false, reason: 'relogin', message: T.relogin });
  assert.deepEqual(await autoCall(depsOf(f, { sessions: [() => ({ retry: true })] }).deps, 'status'), { ok: false, reason: 'offline', message: T.net });
  assert.deepEqual(await autoCall(depsOf(f, { sessions: [sess('u-B')] }).deps, 'status'), { ok: false, reason: 'switched', message: T.switched });
  assert.equal(f.calls.length, 0);
});

test('autoCall：409 → conflict＋code；429 → 服务器那句（只认白名单）；0／5xx／2xx 内容不对 → net；403／400 → error（暂时连不上）', async () => {
  const one = async (reply) => autoCall(depsOf(fakeAk([reply])).deps, 'create');
  assert.deepEqual(await one(res(409, { code: 'exists' })), { ok: false, reason: 'conflict', code: 'exists', message: T.net });
  assert.deepEqual(await one(res(409, {})), { ok: false, reason: 'conflict', code: null, message: T.net });
  assert.deepEqual(await one(res(429, { error: '密钥产生太多次了，明天这个时候再试。' })), { ok: false, reason: 'limited', message: '密钥产生太多次了，明天这个时候再试。' });
  assert.deepEqual(await one(res(429, { error: '<b>乱句</b>' })), { ok: false, reason: 'limited', message: T.net });
  assert.deepEqual(await one(res(503, { error: '暂时无法连接，请稍后再试' })), { ok: false, reason: 'net', message: T.net });
  assert.deepEqual(await one(res(500)), { ok: false, reason: 'net', message: T.net });
  assert.deepEqual(await one(new Response('x', { status: 200 })), { ok: false, reason: 'net', message: T.net });
  assert.deepEqual(await one(res(403, { error: '没有权限' })), { ok: false, reason: 'error', message: T.net });
  assert.deepEqual(await one(res(400, { error: '看不懂这个请求' })), { ok: false, reason: 'error', message: T.net });
  const r = await autoCall(depsOf(fakeAk([hangUntilAbort])).deps, 'create', {}, { timeoutMs: 20 });
  assert.deepEqual(r, { ok: false, reason: 'net', message: T.net });
});

test('loadStatus：state 不认得、不是物件 → 当失败', async () => {
  assert.deepEqual(await loadStatus(depsOf(fakeAk([res(200, { state: 'on', tg: true })])).deps), { ok: true, st: { state: 'on', tg: true } });
  assert.deepEqual(await loadStatus(depsOf(fakeAk([res(200, { state: 'nope' })])).deps), { ok: false, reason: 'net', message: T.net });
  assert.deepEqual(await loadStatus(depsOf(fakeAk([res(401), res(401)])).deps), { ok: false, reason: 'relogin', message: T.relogin });
});

// ---------------- keyAction（开启／重新产生，之后马上再问状态） ----------------

const SETUP = { state: 'setup', paused: null, tg: true, tested_at: null, seen_at: null, recorded_at: null, ai_ok: {}, today: {} };

test('keyAction create 成功：拿到密钥，马上问状态', async () => {
  const f = fakeAk([res(200, { key: KEY }), res(200, SETUP)]);
  const r = await keyAction(depsOf(f).deps, 'create');
  assert.deepEqual(r, { key: KEY, lost: false, st: SETUP, message: null });
  assert.deepEqual(f.calls.map((c) => c.body.action), ['create', 'status']);
});

test('keyAction：create 拿到密钥但状态问不到 → 先当 setup，密钥不丢', async () => {
  const f = fakeAk([res(200, { key: KEY }), res(503, {})]);
  assert.deepEqual(await keyAction(depsOf(f).deps, 'create'), { key: KEY, lost: false, st: { state: 'setup' }, message: null });
});

test('keyAction：create／reset 503／500／逾时 → 马上问状态；不是 off → lost（可能已经换了）', async () => {
  for (const [action, fail, st] of [
    ['create', res(503, { error: '暂时无法连接，请稍后再试' }), SETUP],
    ['create', res(500), { ...SETUP, state: 'tg', tg: false }],
    ['reset', hangUntilAbort, { ...ST_ON }],
    ['reset', res(200, { key: 'bad' }), SETUP], // 200 但密钥格式不对：资料库可能已经换了
  ]) {
    const f = fakeAk([fail, res(200, st)]);
    const deps = depsOf(f).deps;
    const r = await keyAction(deps, action, { timeoutMs: 20 });
    assert.deepEqual(r, { key: null, lost: true, st, message: null }, `${action} ${st.state}`);
    assert.deepEqual(f.calls.map((c) => c.body.action), [action, 'status']);
  }
});

test('keyAction：没拿到回应、状态是 off → 不是 lost，说「暂时连不上」', async () => {
  const f = fakeAk([res(503, {}), res(200, { state: 'off' })]);
  assert.deepEqual(await keyAction(depsOf(f).deps, 'create'), { key: null, lost: false, st: { state: 'off' }, message: T.net });
});

test('keyAction：没拿到回应、状态也问不到 → 错误画面，lost 先记着（重试问到不是 off 再说）', async () => {
  const f = fakeAk([res(503, {}), res(503, {})]);
  assert.deepEqual(await keyAction(depsOf(f).deps, 'reset'), { key: null, lost: true, st: { state: 'error', message: T.net }, message: null });
});

test('keyAction：409（exists／none）→ 只重新整理，不弹说明；429 → 服务器那句', async () => {
  const f = fakeAk([res(409, { code: 'exists' }), res(200, SETUP)]);
  assert.deepEqual(await keyAction(depsOf(f).deps, 'create'), { key: null, lost: false, st: SETUP, message: null });
  const g = fakeAk([res(409, { code: 'none' }), res(200, { state: 'off' })]);
  assert.deepEqual(await keyAction(depsOf(g).deps, 'reset'), { key: null, lost: false, st: { state: 'off' }, message: null });
  const h = fakeAk([res(429, { error: '密钥产生太多次了，明天这个时候再试。' }), res(200, { state: 'off' })]);
  assert.deepEqual(await keyAction(depsOf(h).deps, 'create'), { key: null, lost: false, st: { state: 'off' }, message: '密钥产生太多次了，明天这个时候再试。' });
});

test('keyAction：离线 → 根本没送出，不是 lost', async () => {
  const f = fakeAk([]);
  const r = await keyAction(depsOf(f, { online: false }).deps, 'create');
  assert.deepEqual(r, { key: null, lost: false, st: { state: 'error', message: T.net }, message: T.net });
  assert.equal(f.calls.length, 0);
});

test('keyAction：密钥不进 console', async () => {
  const out = await captureConsole(async () => {
    await keyAction(depsOf(fakeAk([res(200, { key: KEY }), res(200, SETUP)])).deps, 'create');
    await keyAction(depsOf(fakeAk([res(200, { key: KEY }), res(500)])).deps, 'reset');
  });
  assert.ok(!out.some((l) => l.includes(KEY)), out.join('\n'));
});

// ---------------- AI 开关、暂停／继续／作废 ----------------

test('setAi：打开 → ai-consent {src:tng, on:true}；关掉 → on:false', async () => {
  const f = fakeAk([res(200, { ok: true }), res(200, { ok: true })]);
  const { deps } = depsOf(f);
  assert.deepEqual(await setAi(deps, true), { ok: true, data: { ok: true } });
  assert.deepEqual(await setAi(deps, false), { ok: true, data: { ok: true } });
  assert.deepEqual(f.calls.map((c) => c.body), [{ action: 'ai-consent', src: 'tng', on: true }, { action: 'ai-consent', src: 'tng', on: false }]);
});

test('simpleAction：只接受 pause／resume／revoke', async () => {
  const f = fakeAk([res(200, { ok: true }), res(200, { ok: true }), res(200, { ok: true })]);
  const { deps } = depsOf(f);
  for (const a of ['pause', 'resume', 'revoke']) assert.equal((await simpleAction(deps, a)).ok, true);
  assert.deepEqual(f.calls.map((c) => c.body), [{ action: 'pause' }, { action: 'resume' }, { action: 'revoke' }]);
  await assert.rejects(() => simpleAction(deps, 'create'));
});

// ---------------- 原始码：密钥不落地、新档进 sw.js ----------------

test('auto-control.js／auto-api.js：不碰 localStorage、sessionStorage、IndexedDB、store.setMeta、网址', () => {
  for (const p of ['../js/auto-control.js', '../js/auto-api.js']) {
    const src = code(read(p));
    assert.ok(src.length > 500, p);
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|IDBDatabase|setMeta|setMetas|history\.(push|replace)State|location\.(hash|search|href)\s*=/, p);
  }
});

test('自动记账这几个档：console 那几行都不提到密钥', () => {
  let seen = 0;
  for (const p of ['auto-api.js', 'auto-control.js', 'auto-setup.js', 'owner-check.js', 'ui/setup-page.js', 'ui/auto-page.js']) {
    for (const l of code(read(`../js/${p}`)).split('\n').filter((x) => /console\.\w+\(/.test(x))) {
      seen += 1;
      assert.doesNotMatch(l.slice(l.indexOf('console.')).replaceAll('auto-key', ''), /key\b|密钥/i, `${p}：${l}`); // auto-key 是函数的名字
    }
  }
  assert.ok(seen >= 5, `有找到那几行（${seen}）`);
});

test('sw.js ASSETS 有 auto-api.js 与 auto-control.js', () => {
  const sw = read('../sw.js');
  const start = sw.indexOf('const ASSETS = [');
  const end = sw.indexOf('];', start);
  assert.ok(start >= 0 && end > start);
  const assets = sw.slice(start, end);
  assert.ok(assets.includes("'./js/auto-api.js'"));
  assert.ok(assets.includes("'./js/auto-control.js'"));
});
