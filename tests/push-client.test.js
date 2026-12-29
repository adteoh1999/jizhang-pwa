// 第二批 Task 6：js/push.js（App 这边的推送工具）。
// 全部注入假的 win（matchMedia、navigator.serviceWorker 的 getRegistration／ready、PushManager、Notification）与假 fetch：
// 不连网（假 fetch 遇到 push-sub 以外的网址就丢错）、不碰真的 window／navigator（另有一条用陷阱证明载入时也不碰）。
// 金钥：config 的 VAPID_PUBLIC_KEY 现在是空字串，测试当场用 WebCrypto 产生 P-256 公钥当 publicKey。
// 时限：一律传很短的时限（50–150ms）配「永远不回」的假物件，断言 1 秒内回来；预设值另用 delaysOf 记下 setTimeout 的毫秒数。
// 测试资料全是假的：订阅网址 https://web.push.apple.com/QFAKE…、假金钥字串、假 token。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SUPABASE_URL, SUPABASE_KEY, VAPID_PUBLIC_KEY } from '../js/config.js';
import {
  PUSH_SUB_URL, pushEnv, pushPermission, pushReady, pushGetReg, pushLocalSub, callPushSub,
  pushSubJson, pushStatus, pushEnable, pushDisable, pushDetach, pushCheckOnOpen,
} from '../js/push.js';

const URL_PS = `${SUPABASE_URL}/functions/v1/push-sub`;
const EP = 'https://web.push.apple.com/QFAKE000000000000000000000001';
const P256 = `B${'F'.repeat(86)}`;          // 87 字假金钥（只原样传给服务器）
const AUTH = 'FAKEauthFAKEauthFAKEau';       // 22 字假 auth

// 测试当场产生的 VAPID 公钥（raw 65 bytes → base64url 87 字）
const KP = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const RAW = new Uint8Array(await crypto.subtle.exportKey('raw', KP.publicKey));
const PUB = Buffer.from(RAW).toString('base64url');

const res = (status, obj) => new Response(obj === undefined ? null : JSON.stringify(obj), { status });
const never = () => new Promise(() => {});
// 开启：subscribe 之后，卡包提醒和付款通知各存一次「这个 App」（v5.8）
const SAVED = () => [res(200, { ok: true }), res(200, { ok: true })];
const SUBBED = () => [res(200, { ok: true, channel: null }), ...SAVED()];
const APP_BOTH = [{ topic: 'card_remind', channel: 'app', action: 'set-channel' }, { topic: 'auto', channel: 'app', action: 'set-channel' }];
const tick = () => new Promise((r) => setImmediate(r));
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
// 一直不回、只靠 signal 中断的假 fetch：Node 的 AbortSignal 计时器不撑事件循环，所以另开 1 秒保底（到了＝逾时没触发），中断时清掉
const hangUntilAbort = (url, init) => new Promise((_, reject) => {
  const guard = setTimeout(() => reject(new Error('测试：逾时没触发')), 1000);
  init.signal.addEventListener('abort', () => { clearTimeout(guard); reject(new DOMException('aborted', 'AbortError')); });
});
// 假 push-sub：replies 依序回（Response 或 (url, init) => …）；记下每次的网址、init、body；log 有给就记「fetch:动作」
function fakeFetch(replies = [], log = null) {
  const calls = [];
  const queue = [...replies];
  const f = async (url, init) => {
    const body = init && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url, init, body });
    if (log) log.push(`fetch:${body && body.action}`);
    if (url !== URL_PS) throw new Error('测试：没设定的网址');
    const next = queue.shift();
    if (next === undefined) throw new Error('测试：没有预设的回应');
    return typeof next === 'function' ? next(url, init) : next;
  };
  f.calls = calls;
  return f;
}
// 记下 setTimeout 的毫秒数（锁住预设时限）；finally 还原
async function delaysOf(fn) {
  const orig = globalThis.setTimeout;
  const seen = [];
  globalThis.setTimeout = (cb, ms, ...a) => { seen.push(ms); return orig(cb, ms, ...a); };
  try { await fn(); } finally { globalThis.setTimeout = orig; }
  return seen;
}
// fn 回来、再等 waitMs 之后，还有几个 setTimeout 没到期也没被清掉；finally 还原
async function pendingTimersAfter(fn, waitMs = 30) {
  const origSet = globalThis.setTimeout;
  const origClear = globalThis.clearTimeout;
  const live = new Set();
  globalThis.setTimeout = (cb, ms, ...a) => {
    const h = origSet((...x) => { live.delete(h); cb(...x); }, ms, ...a);
    live.add(h);
    return h;
  };
  globalThis.clearTimeout = (h) => { live.delete(h); return origClear(h); };
  try {
    await fn();
    await new Promise((r) => origSet(r, waitMs));
    return live.size;
  } finally {
    globalThis.setTimeout = origSet;
    globalThis.clearTimeout = origClear;
  }
}
// 等 p 最多 ms：还没回就回「测试：一直没回」（RED 时看得清楚，不会卡到整档逾时）；计时器一定清掉
async function orHang(p, ms = 1000) {
  let t = null;
  const hang = new Promise((r) => { t = setTimeout(() => r('测试：一直没回'), ms); });
  try {
    return await Promise.race([p, hang]);
  } finally {
    clearTimeout(t);
  }
}
// 一直不回、只靠 signal 中断的假 fetch（不另开保底计时器：用在 orHang 里，orHang 自己有 1 秒保底；也才不会算进挂着的计时器）
const abortOnly = (url, init) => new Promise((_, reject) => {
  init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
});
async function timed(fn) {
  const t = performance.now();
  const v = await fn();
  return { v, ms: performance.now() - t };
}

// 假 win。log 记下呼叫顺序（requestPermission、ready、getRegistration、getSubscription、subscribe、unsubscribe）。
// 预设：主屏幕模式、三样都在、权限 granted、本机已有订阅；各方法可换成自订的（例如永远不回、丢错）
function fakeWin({
  standalone = true, navStandalone, sw = true, pm = true, notif = true,
  permission = 'granted', ask = 'granted', hasSub = true, endpoint = EP,
  getRegistration, getSubscription, unsubscribe, ready, subscribe,
} = {}) {
  const log = [];
  const subOpts = [];
  const state = { sub: null };
  const sub = {
    endpoint,
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: P256, auth: AUTH } }),
    unsubscribe() {
      log.push('unsubscribe');
      if (unsubscribe) return unsubscribe(state);
      state.sub = null;
      return Promise.resolve(true);
    },
  };
  if (hasSub) state.sub = sub;
  const pushManager = {
    getSubscription() {
      log.push('getSubscription');
      return getSubscription ? getSubscription(state) : Promise.resolve(state.sub);
    },
    subscribe(opts) {
      log.push('subscribe');
      subOpts.push(opts);
      if (subscribe) return subscribe(opts);
      state.sub = sub;
      return Promise.resolve(sub);
    },
  };
  const reg = { active: {}, pushManager };
  const navigator = {};
  if (sw) {
    navigator.serviceWorker = {
      getRegistration() {
        log.push('getRegistration');
        return getRegistration ? getRegistration(reg) : Promise.resolve(reg);
      },
      get ready() {
        log.push('ready');
        return ready ? ready(reg) : Promise.resolve(reg);
      },
    };
  }
  if (navStandalone !== undefined) navigator.standalone = navStandalone;
  const win = { navigator, matchMedia: (q) => ({ media: q, matches: q === '(display-mode: standalone)' && standalone }) };
  if (pm) win.PushManager = function PushManager() {};
  if (notif) {
    win.Notification = {
      permission,
      requestPermission() {
        log.push('requestPermission');
        return typeof ask === 'function' ? ask() : Promise.resolve(ask);
      },
    };
  }
  return { win, log, reg, sub, state, subOpts };
}

// ---------------- 前提、载入 ----------------

test('测试前提：产生的公钥是 87 字 base64url、解出 65 bytes 第一个是 0x04；PUSH_SUB_URL 是 push-sub 的网址', () => {
  assert.equal(PUB.length, 87);
  assert.match(PUB, /^[A-Za-z0-9_-]{87}$/);
  assert.equal(RAW.length, 65);
  assert.equal(RAW[0], 4);
  assert.equal(PUSH_SUB_URL, URL_PS);
});

test('载入 push.js 时不碰 window、document、navigator（另载一份新的模组实例，用取值陷阱记下）', async () => {
  const names = ['window', 'document', 'navigator'];
  const saved = names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]);
  const touched = [];
  try {
    for (const n of names) {
      Object.defineProperty(globalThis, n, { configurable: true, get() { touched.push(n); return undefined; } });
    }
    void globalThis.navigator; // 对照：陷阱真的记得到
    assert.deepEqual(touched, ['navigator']);
    touched.length = 0;
    const m = await import(`../js/push.js?fresh=${Date.now()}`);
    assert.equal(typeof m.pushEnable, 'function');
    assert.deepEqual(touched, []);
  } finally {
    for (const [n, d] of saved) {
      if (d) Object.defineProperty(globalThis, n, d);
      else delete globalThis[n];
    }
  }
});

test('原始码：push.js 一行 console 都没有（订阅网址、金钥、token 都不能进日志）', () => {
  const src = readFileSync(new URL('../js/push.js', import.meta.url), 'utf8');
  assert.ok(src.includes('export async function pushEnable('), '读到的是 push.js');
  assert.doesNotMatch(src, /console\./);
});

// ---------------- pushEnv、pushPermission ----------------

test('pushEnv：不是主屏幕模式（matchMedia 与 navigator.standalone 都不是）→ browser，先于 unsupported', () => {
  assert.equal(pushEnv({ win: fakeWin({ standalone: false }).win }), 'browser');
  assert.equal(pushEnv({ win: fakeWin({ standalone: false, navStandalone: false }).win }), 'browser');
  assert.equal(pushEnv({ win: fakeWin({ standalone: false, pm: false, notif: false, sw: false }).win }), 'browser');
  const noMm = fakeWin().win;
  delete noMm.matchMedia;
  assert.equal(pushEnv({ win: noMm }), 'browser', '没有 matchMedia 也不是主屏幕');
  const badMm = fakeWin().win;
  badMm.matchMedia = () => { throw new Error('x'); };
  assert.equal(pushEnv({ win: badMm }), 'browser', 'matchMedia 丢错当成不是主屏幕');
});

test('pushEnv：主屏幕模式但缺 serviceWorker、PushManager、Notification 任何一个 → unsupported', () => {
  assert.equal(pushEnv({ win: fakeWin({ sw: false }).win }), 'unsupported');
  assert.equal(pushEnv({ win: fakeWin({ pm: false }).win }), 'unsupported');
  assert.equal(pushEnv({ win: fakeWin({ notif: false }).win }), 'unsupported');
});

test('pushEnv：主屏幕模式（matchMedia standalone，或旧 iOS 的 navigator.standalone）而且三样都在 → ok', () => {
  assert.equal(pushEnv({ win: fakeWin().win }), 'ok');
  assert.equal(pushEnv({ win: fakeWin({ standalone: false, navStandalone: true }).win }), 'ok');
});

test('pushPermission：照 Notification.permission；没有 Notification、值看不懂 → unsupported', () => {
  for (const p of ['default', 'granted', 'denied']) assert.equal(pushPermission(fakeWin({ permission: p }).win), p);
  assert.equal(pushPermission(fakeWin({ notif: false }).win), 'unsupported');
  assert.equal(pushPermission(fakeWin({ permission: 'prompt' }).win), 'unsupported');
});

// ---------------- pushReady ----------------

test('pushReady：回 serviceWorker.ready 的注册；没有 serviceWorker、丢错、reject、回空 → null', async () => {
  const a = fakeWin();
  assert.equal(await pushReady(a.win), a.reg);
  assert.deepEqual(a.log, ['ready']);
  assert.equal(await pushReady(fakeWin({ sw: false }).win), null);
  assert.equal(await pushReady({}), null);
  assert.equal(await pushReady(fakeWin({ ready: () => { throw new Error('x'); } }).win), null);
  assert.equal(await pushReady(fakeWin({ ready: () => Promise.reject(new Error('x')) }).win), null);
  assert.equal(await pushReady(fakeWin({ ready: () => Promise.resolve(undefined) }).win), null);
});

test('pushReady：ready 一直不回 → 时限到回 null（timeoutMs 50，1 秒内）', async () => {
  const { v, ms } = await timed(() => pushReady(fakeWin({ ready: never }).win, { timeoutMs: 50 }));
  assert.equal(v, null);
  assert.ok(ms < 1000, `${ms}ms`);
});

test('pushReady：预设时限 3 秒', async () => {
  const seen = await delaysOf(() => pushReady(fakeWin().win));
  assert.ok(seen.includes(3000), String(seen));
});

// ---------------- pushGetReg ----------------

test('pushGetReg：有注册 → { ok: true, reg }；getRegistration 回 undefined → { ok: true, reg: null }（确定没注册）', async () => {
  const a = fakeWin();
  assert.deepEqual(await pushGetReg(a.win), { ok: true, reg: a.reg });
  assert.deepEqual(a.log, ['getRegistration'], '用 getRegistration、不用 ready');
  assert.deepEqual(await pushGetReg(fakeWin({ getRegistration: () => Promise.resolve(undefined) }).win), { ok: true, reg: null });
});

test('pushGetReg：逾时、丢错（同步丢、reject）、没有 serviceWorker → { ok: false }（查不到，不是确定没有）', async () => {
  const { v, ms } = await timed(() => pushGetReg(fakeWin({ getRegistration: never }).win, { timeoutMs: 50 }));
  assert.deepEqual(v, { ok: false });
  assert.ok(ms < 1000, `${ms}ms`);
  assert.deepEqual(await pushGetReg(fakeWin({ getRegistration: () => { throw new Error('x'); } }).win), { ok: false });
  assert.deepEqual(await pushGetReg(fakeWin({ getRegistration: () => Promise.reject(new Error('x')) }).win), { ok: false });
  assert.deepEqual(await pushGetReg(fakeWin({ sw: false }).win), { ok: false });
  assert.deepEqual(await pushGetReg({}), { ok: false });
});

test('pushGetReg：预设时限 1 秒', async () => {
  const seen = await delaysOf(() => pushGetReg(fakeWin().win));
  assert.ok(seen.includes(1000), String(seen));
});

// ---------------- pushLocalSub ----------------

test('pushLocalSub：有订阅 → { ok: true, sub }；getSubscription 回 null → { ok: true, sub: null }（确定没订阅）', async () => {
  const a = fakeWin();
  assert.deepEqual(await pushLocalSub(a.reg), { ok: true, sub: a.sub });
  const b = fakeWin({ hasSub: false });
  assert.deepEqual(await pushLocalSub(b.reg), { ok: true, sub: null });
});

test('pushLocalSub：逾时、丢错（同步丢、reject）、reg 是 null → { ok: false }（查不到，不是确定没有）', async () => {
  const a = fakeWin({ getSubscription: never });
  const { v, ms } = await timed(() => pushLocalSub(a.reg, { timeoutMs: 50 }));
  assert.deepEqual(v, { ok: false });
  assert.ok(ms < 1000, `${ms}ms`);
  assert.deepEqual(await pushLocalSub(fakeWin({ getSubscription: () => { throw new Error('x'); } }).reg), { ok: false });
  assert.deepEqual(await pushLocalSub(fakeWin({ getSubscription: () => Promise.reject(new Error('x')) }).reg), { ok: false });
  assert.deepEqual(await pushLocalSub(null), { ok: false });
  assert.deepEqual(await pushLocalSub(undefined), { ok: false });
  assert.deepEqual(await pushLocalSub({}), { ok: false }, '没有 pushManager');
});

test('pushLocalSub：预设时限 1 秒', async () => {
  const seen = await delaysOf(() => pushLocalSub(fakeWin().reg));
  assert.ok(seen.includes(1000), String(seen));
});

// ---------------- callPushSub ----------------

test('callPushSub：POST push-sub，带 apikey、Bearer token、JSON；body 是 { ...args, action }，args 盖不掉 action', async () => {
  const ST = { channel: null, tg: false, device: 'none', subs: 0 };
  const f = fakeFetch([res(200, ST), res(200, { ok: true }), res(200, ST)]);
  assert.deepEqual(await callPushSub(f, 'tok-A', 'status', { endpoint: EP }), { status: 200, body: ST });
  const c = f.calls[0];
  assert.equal(c.url, URL_PS);
  assert.equal(c.init.method, 'POST');
  assert.deepEqual(c.init.headers, { apikey: SUPABASE_KEY, Authorization: 'Bearer tok-A', 'Content-Type': 'application/json' });
  assert.deepEqual(c.body, { endpoint: EP, action: 'status' });
  assert.ok(c.init.signal instanceof AbortSignal, '带 signal（逾时用）');
  await callPushSub(f, 'tok-A', 'unsubscribe', { endpoint: EP, action: 'test' });
  assert.deepEqual(f.calls[1].body, { endpoint: EP, action: 'unsubscribe' }, 'args 里的 action 不能盖掉第三个参数');
  await callPushSub(f, 'tok-A', 'status');
  assert.deepEqual(f.calls[2].body, { action: 'status' }, 'args 预设 {}');
});

test('callPushSub：逾时 → { status: 0, body: null }、signal 有中断；网络错误、没有 fetch 也是 0', async () => {
  const f = fakeFetch([hangUntilAbort]);
  const { v, ms } = await timed(() => callPushSub(f, 'tok-A', 'test', { endpoint: EP }, { timeoutMs: 50 }));
  assert.deepEqual(v, { status: 0, body: null });
  assert.ok(ms < 1000, `${ms}ms`);
  assert.equal(f.calls[0].init.signal.aborted, true);
  const boom = async () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(await callPushSub(boom, 'tok-A', 'status'), { status: 0, body: null });
  assert.deepEqual(await callPushSub(undefined, 'tok-A', 'status'), { status: 0, body: null });
});

test('callPushSub：不是 JSON、是阵列 → body null；状态码照传（404、429 的 body 原样给）', async () => {
  const f = fakeFetch([
    new Response('<html>', { status: 502 }), res(200, [1]), res(404, { code: 'none' }), res(429, { error: '慢一点' }), res(204),
  ]);
  assert.deepEqual(await callPushSub(f, 't', 'status'), { status: 502, body: null });
  assert.deepEqual(await callPushSub(f, 't', 'status'), { status: 200, body: null });
  assert.deepEqual(await callPushSub(f, 't', 'test', { endpoint: EP }), { status: 404, body: { code: 'none' } });
  assert.deepEqual(await callPushSub(f, 't', 'test', { endpoint: EP }), { status: 429, body: { error: '慢一点' } });
  assert.deepEqual(await callPushSub(f, 't', 'status'), { status: 204, body: null });
});

test('callPushSub：预设时限 15 秒；传入的时限照用（测试通知用 25 秒）', async () => {
  const seen = await delaysOf(() => callPushSub(fakeFetch([res(200, {})]), 't', 'status'));
  assert.ok(seen.includes(15000), String(seen));
  const seen2 = await delaysOf(() => callPushSub(fakeFetch([res(200, {})]), 't', 'test', { endpoint: EP }, { timeoutMs: 25000 }));
  assert.ok(seen2.includes(25000) && !seen2.includes(15000), String(seen2));
});

// ---------------- pushSubJson ----------------

test('pushSubJson：从 toJSON() 取 endpoint 与 p256dh、auth，其他栏位不带', () => {
  const { sub } = fakeWin();
  assert.deepEqual(pushSubJson(sub), { endpoint: EP, keys: { p256dh: P256, auth: AUTH } });
});

// ---------------- pushEnable ----------------

test('pushEnable：前面只有同步检查，第一个非同步呼叫就是 requestPermission（叫了不 await，马上已叫 1 次；regPromise 还没好也一样）', async () => {
  const permD = deferred();
  const regD = deferred();
  const { win, log, reg, subOpts } = fakeWin({ hasSub: false, ask: () => permD.promise });
  const f = fakeFetch(SUBBED());
  const p = pushEnable({ win, regPromise: regD.promise, fetchFn: f, getToken: async () => 'tok-A', publicKey: PUB });
  assert.deepEqual([...log], ['requestPermission'], '同步就叫了 requestPermission，前面没有别的呼叫'); // 复本：失败讯息印的是当下的值
  permD.resolve('granted');
  await tick();
  assert.deepEqual([...log], ['requestPermission'], '注册还没好：还不 subscribe');
  regD.resolve(reg);
  assert.equal(await p, 'ok');
  assert.deepEqual(log, ['requestPermission', 'subscribe']);
  assert.equal(subOpts.length, 1);
  assert.deepEqual(Object.keys(subOpts[0]).sort(), ['applicationServerKey', 'userVisibleOnly']);
  assert.equal(subOpts[0].userVisibleOnly, true);
  assert.ok(subOpts[0].applicationServerKey instanceof Uint8Array, 'applicationServerKey 是 Uint8Array');
  assert.deepEqual([...subOpts[0].applicationServerKey], [...RAW], '公钥解成 65 bytes，跟产生的一样');
});

test('pushEnable：服务器 200 → ok；subscribe 送 { endpoint, keys: { p256dh, auth }, action }、Bearer 是 getToken 给的', async () => {
  const { win, reg } = fakeWin({ hasSub: false });
  const f = fakeFetch(SUBBED());
  assert.equal(await pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: f, getToken: async () => 'tok-B', publicKey: PUB }), 'ok');
  assert.ok(f.calls.length > 0);
  assert.ok(f.calls.every((c) => c.init.headers.Authorization === 'Bearer tok-B'));
  assert.deepEqual(f.calls[0].body, { endpoint: EP, keys: { p256dh: P256, auth: AUTH }, action: 'subscribe' });
});

test('v5.8 pushEnable：订阅好以后，卡包提醒和付款通知都存成「这个 App」；两个都存到才算开好', async () => {
  const run = async (replies) => {
    const { win, reg, state, sub } = fakeWin({ hasSub: false });
    const f = fakeFetch(replies);
    const r = await pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: f, getToken: async () => 'tok-A', publicKey: PUB });
    assert.equal(state.sub, sub, '本机订阅留着，下次按会重用');
    return { r, later: f.calls.slice(1).map((c) => c.body) };
  };
  // 服务器说已经是 app 也照存：那句说的只是卡包的
  for (const channel of [null, 'telegram', 'both', 'app']) {
    const { r, later } = await run([res(200, { ok: true, channel }), ...SAVED()]);
    assert.equal(r, 'ok', String(channel));
    assert.deepEqual(later, APP_BOTH, String(channel));
  }
  const ok = () => res(200, { ok: true });
  const no = () => res(503, { error: 'x' });
  const down = () => { throw new TypeError('Failed to fetch'); };
  for (const [a, b] of [[no(), ok()], [ok(), no()], [no(), no()], [ok(), down], [down, ok()]]) {
    const { r, later } = await run([res(200, { ok: true, channel: 'app' }), a, b]);
    assert.equal(r, 'error');
    assert.deepEqual(later, APP_BOTH, '一个存不到，另一个照样存');
  }
});

test('v5.8 pushEnable：订阅没成功 → 不存选择', async () => {
  const { win, reg } = fakeWin({ hasSub: false });
  const f = fakeFetch([res(503, { error: 'x' }), ...SAVED()]);
  assert.equal(await pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: f, getToken: async () => 'tok-A', publicKey: PUB }), 'error');
  assert.deepEqual(f.calls.map((c) => c.body.action), ['subscribe']);
});

test('pushEnable：拒绝或没回答（denied、default）→ denied，不 subscribe、不连服务器', async () => {
  for (const ask of ['denied', 'default']) {
    const { win, log, reg } = fakeWin({ hasSub: false, ask });
    const f = fakeFetch([]);
    assert.equal(await pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: f, getToken: async () => 'tok-A', publicKey: PUB }), 'denied', ask);
    assert.deepEqual(log, ['requestPermission'], ask);
    assert.equal(f.calls.length, 0, ask);
  }
});

test('pushEnable：publicKey 空字串、格式不对、没有 Notification → unsupported，而且不叫 requestPermission', async () => {
  const bad = ['', PUB.slice(1), `${PUB}=`, `A${PUB.slice(1)}`, `${PUB.slice(0, 86)}+`, null, 123];
  for (const publicKey of bad) {
    const { win, log, reg } = fakeWin({ hasSub: false });
    const f = fakeFetch([]);
    assert.equal(await pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: f, getToken: async () => 'tok-A', publicKey }), 'unsupported', String(publicKey));
    assert.deepEqual(log, [], String(publicKey));
    assert.equal(f.calls.length, 0);
  }
  const { win, log, reg } = fakeWin({ hasSub: false, notif: false });
  assert.equal(await pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: fakeFetch([]), getToken: async () => 'tok-A', publicKey: PUB }), 'unsupported');
  assert.deepEqual(log, []);
});

test('pushEnable：regPromise 回 null、再等一次 ready 也是 null → error（不说手机太旧），不 subscribe、不连服务器', async () => {
  const { win, log } = fakeWin({ hasSub: false, ready: () => Promise.resolve(undefined) });
  const f = fakeFetch([]);
  assert.equal(await pushEnable({ win, regPromise: Promise.resolve(null), fetchFn: f, getToken: async () => 'tok-A', publicKey: PUB }), 'error');
  assert.deepEqual(log, ['requestPermission', 'ready']);
  assert.equal(f.calls.length, 0);
});

test('pushEnable：regPromise 回 null（冷启动慢）→ 再等一次 ready（10 秒）拿到注册 → 照样 subscribe → ok', async () => {
  const { win, log } = fakeWin({ hasSub: false });
  const f = fakeFetch(SUBBED());
  let r;
  const seen = await delaysOf(async () => {
    r = await pushEnable({ win, regPromise: Promise.resolve(null), fetchFn: f, getToken: async () => 'tok-A', publicKey: PUB });
  });
  assert.equal(r, 'ok');
  assert.deepEqual(log, ['requestPermission', 'ready', 'subscribe']);
  assert.ok(seen.includes(10000), String(seen));
  assert.equal(f.calls.length, 3);
});

test('pushEnable：没传 regPromise → 同意之后才读 ready（顺序 requestPermission → ready → subscribe）；拒绝时没读 ready', async () => {
  const a = fakeWin({ hasSub: false });
  assert.equal(await pushEnable({ win: a.win, fetchFn: fakeFetch(SUBBED()), getToken: async () => 'tok-A', publicKey: PUB }), 'ok');
  assert.deepEqual(a.log, ['requestPermission', 'ready', 'subscribe']);
  const b = fakeWin({ hasSub: false, ask: 'denied' });
  assert.equal(await pushEnable({ win: b.win, fetchFn: fakeFetch([]), getToken: async () => 'tok-A', publicKey: PUB }), 'denied');
  assert.deepEqual(b.log, ['requestPermission']);
});

test('pushEnable：没传 regPromise、ready 两次都拿不到（先等 3 秒、再等 10 秒）→ error，不 subscribe、不连服务器（复审建议 3）', async () => {
  const { win, log } = fakeWin({ hasSub: false, ready: () => Promise.resolve(null) });
  const f = fakeFetch([]);
  let r;
  const seen = await delaysOf(async () => {
    r = await pushEnable({ win, fetchFn: f, getToken: async () => 'tok-A', publicKey: PUB });
  });
  assert.equal(r, 'error');
  assert.deepEqual(log, ['requestPermission', 'ready', 'ready']);
  assert.ok(seen.includes(3000), String(seen));
  assert.ok(seen.includes(10000), String(seen));
  assert.equal(f.calls.length, 0);
});

test('pushEnable：没有 serviceWorker 或 PushManager → unsupported，而且不叫 requestPermission（同步检查）', async () => {
  for (const o of [{ sw: false }, { pm: false }]) {
    const { win, log, reg } = fakeWin({ hasSub: false, ...o });
    const f = fakeFetch([]);
    assert.equal(await pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: f, getToken: async () => 'tok-A', publicKey: PUB }), 'unsupported', JSON.stringify(o));
    assert.deepEqual(log, [], JSON.stringify(o));
    assert.equal(f.calls.length, 0);
  }
});

test('pushEnable：subscribe() 一直不回 → subscribeMs 到了回 error，不连服务器、回来后没有挂着的计时器', async () => {
  const { win, reg } = fakeWin({ hasSub: false, subscribe: never });
  const f = fakeFetch([]);
  let r;
  const live = await pendingTimersAfter(async () => {
    r = await orHang(pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: f, getToken: async () => 'tok-A', publicKey: PUB, subscribeMs: 50 }));
  });
  assert.equal(r, 'error');
  assert.equal(f.calls.length, 0);
  assert.equal(live, 0);
});

test('pushEnable：getToken() 一直不回 → tokenMs 到了回 error，不连服务器、回来后没有挂着的计时器', async () => {
  const { win, reg, state, sub } = fakeWin({ hasSub: false });
  const f = fakeFetch([]);
  let r;
  const live = await pendingTimersAfter(async () => {
    r = await orHang(pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: f, getToken: never, publicKey: PUB, tokenMs: 50 }));
  });
  assert.equal(r, 'error');
  assert.equal(f.calls.length, 0);
  assert.equal(live, 0);
  assert.equal(state.sub, sub, '本机订阅留着（下次按会重用）');
});

test('pushEnable：预设 subscribe 20 秒、getToken 15 秒（另外 3 个 15 秒是 push-sub：订阅、存两个选择）；等 requestPermission 时不开计时器', async () => {
  const permD = deferred();
  const { win, reg } = fakeWin({ hasSub: false, ask: () => permD.promise });
  const orig = globalThis.setTimeout;
  const seen = [];
  globalThis.setTimeout = (cb, ms, ...a) => { seen.push(ms); return orig(cb, ms, ...a); };
  try {
    const p = pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: fakeFetch(SUBBED()), getToken: async () => 'tok-A', publicKey: PUB });
    await tick();
    assert.deepEqual([...seen], [], '用户还在看系统对话框：不计时');
    permD.resolve('granted');
    assert.equal(await p, 'ok');
  } finally {
    globalThis.setTimeout = orig;
  }
  assert.ok(seen.includes(20000), String(seen));
  assert.equal(seen.filter((x) => x === 15000).length, 4, String(seen));
});

test('pushEnable：服务器失败（503、连不上、400）→ error，本机订阅留着（不叫 unsubscribe，下次按会重用）', async () => {
  for (const reply of [res(503, { error: 'x' }), () => { throw new TypeError('Failed to fetch'); }, res(400, { error: 'x' })]) {
    const { win, log, reg, state, sub } = fakeWin({ hasSub: false });
    const f = fakeFetch([reply]);
    assert.equal(await pushEnable({ win, regPromise: Promise.resolve(reg), fetchFn: f, getToken: async () => 'tok-A', publicKey: PUB }), 'error');
    assert.deepEqual(log, ['requestPermission', 'subscribe']);
    assert.equal(state.sub, sub, '本机订阅还在');
  }
});

test('pushEnable：getToken 回 null → error、不连服务器；subscribe 丢错、requestPermission 丢错或 reject、getToken 丢错 → error', async () => {
  const a = fakeWin({ hasSub: false });
  const fa = fakeFetch([]);
  assert.equal(await pushEnable({ win: a.win, regPromise: Promise.resolve(a.reg), fetchFn: fa, getToken: async () => null, publicKey: PUB }), 'error');
  assert.equal(fa.calls.length, 0);
  const cases = [
    { o: { subscribe: () => Promise.reject(new DOMException('x', 'NotAllowedError')) }, getToken: async () => 'tok-A' },
    { o: { ask: () => { throw new Error('x'); } }, getToken: async () => 'tok-A' },
    { o: { ask: () => Promise.reject(new Error('x')) }, getToken: async () => 'tok-A' },
    { o: {}, getToken: async () => { throw new Error('x'); } },
  ];
  for (const { o, getToken } of cases) {
    const b = fakeWin({ hasSub: false, ...o });
    const fb = fakeFetch([]);
    assert.equal(await pushEnable({ win: b.win, regPromise: Promise.resolve(b.reg), fetchFn: fb, getToken, publicKey: PUB }), 'error');
    assert.equal(fb.calls.length, 0);
  }
});

// 注意：金钥填入前（VAPID_PUBLIC_KEY 是空字串）这条没有鉴别力——拿掉预设值时 publicKey 是 undefined，
// 跟空字串一样回 unsupported、什么都不叫，两边照样相等。金钥那一步把公钥填进 config.js 之后要重跑这条，
// 并做一次「拿掉 publicKey 预设值」的变异，确认会红（那时明传会叫 requestPermission、没传不会）。
test('pushEnable：没传 publicKey＝用 config 的 VAPID_PUBLIC_KEY（结果、叫过什么都跟明传一样；金钥填入前没有鉴别力，填完要重跑＋变异）', async () => {
  const run = async (withKey) => {
    const { win, log, reg } = fakeWin({ hasSub: false, ask: 'denied' });
    const opts = { win, regPromise: Promise.resolve(reg), fetchFn: fakeFetch([]), getToken: async () => 'tok-A' };
    if (withKey) opts.publicKey = VAPID_PUBLIC_KEY;
    return { r: await pushEnable(opts), log };
  };
  assert.deepEqual(await run(false), await run(true));
});

// ---------------- pushDisable ----------------

test('pushDisable：有订阅 → 先服务器 unsubscribe（带 endpoint、Bearer）再本机 unsubscribe → ok', async () => {
  const { reg, log, state } = fakeWin();
  const f = fakeFetch([res(200, { ok: true })], log);
  assert.equal(await pushDisable({ reg, fetchFn: f, getToken: async () => 'tok-A' }), 'ok');
  assert.deepEqual(log, ['getSubscription', 'fetch:unsubscribe', 'unsubscribe']);
  assert.deepEqual(f.calls[0].body, { endpoint: EP, action: 'unsubscribe' });
  assert.equal(f.calls[0].init.headers.Authorization, 'Bearer tok-A');
  assert.equal(state.sub, null);
});

test('pushDisable：服务器失败（503、连不上）、getToken 回 null 或丢错 → 照样本机取消 → ok', async () => {
  const cases = [
    { replies: [res(503, { error: 'x' })], getToken: async () => 'tok-A', calls: 1 },
    { replies: [() => { throw new TypeError('Failed to fetch'); }], getToken: async () => 'tok-A', calls: 1 },
    { replies: [], getToken: async () => null, calls: 0 },
    { replies: [], getToken: async () => { throw new Error('x'); }, calls: 0 },
  ];
  for (const { replies, getToken, calls } of cases) {
    const { reg, log, state } = fakeWin();
    const f = fakeFetch(replies);
    assert.equal(await pushDisable({ reg, fetchFn: f, getToken }), 'ok');
    assert.equal(f.calls.length, calls);
    assert.equal(log.filter((x) => x === 'unsubscribe').length, 1);
    assert.equal(state.sub, null);
  }
});

test('pushDisable：本来就没订阅 → ok、不连服务器；查不到（丢错、reg 是 null）→ error；本机取消丢错 → error', async () => {
  const a = fakeWin({ hasSub: false });
  const fa = fakeFetch([]);
  assert.equal(await pushDisable({ reg: a.reg, fetchFn: fa, getToken: async () => 'tok-A' }), 'ok');
  assert.equal(fa.calls.length, 0);
  const b = fakeWin({ getSubscription: () => Promise.reject(new Error('x')) });
  assert.equal(await pushDisable({ reg: b.reg, fetchFn: fakeFetch([]), getToken: async () => 'tok-A' }), 'error');
  assert.ok(!b.log.includes('unsubscribe'));
  assert.equal(await pushDisable({ reg: null, fetchFn: fakeFetch([]), getToken: async () => 'tok-A' }), 'error');
  const c = fakeWin({ unsubscribe: () => Promise.reject(new Error('x')) });
  assert.equal(await pushDisable({ reg: c.reg, fetchFn: fakeFetch([res(200, { ok: true })]), getToken: async () => 'tok-A' }), 'error');
});

test('pushDisable：getToken() 一直不回 → tokenMs 到了当没 token：不叫服务器、照样本机取消 → ok', async () => {
  const { reg, log, state } = fakeWin();
  const f = fakeFetch([]);
  let r;
  const live = await pendingTimersAfter(async () => {
    r = await orHang(pushDisable({ reg, fetchFn: f, getToken: never, tokenMs: 50 }));
  });
  assert.equal(r, 'ok');
  assert.equal(f.calls.length, 0);
  assert.deepEqual(log, ['getSubscription', 'unsubscribe']);
  assert.equal(state.sub, null);
  assert.equal(live, 0);
});

test('pushDisable：服务器卡住 → serverMs 到了照样本机取消 → ok；本机 unsubscribe() 一直不回 → localMs 到了回 error', async () => {
  const a = fakeWin();
  const fa = fakeFetch([abortOnly], a.log);
  let ra;
  const liveA = await pendingTimersAfter(async () => {
    ra = await orHang(pushDisable({ reg: a.reg, fetchFn: fa, getToken: async () => 'tok-A', serverMs: 50 }));
  });
  assert.equal(ra, 'ok');
  assert.equal(fa.calls[0].init.signal.aborted, true, '服务器那步被中断');
  assert.deepEqual(a.log, ['getSubscription', 'fetch:unsubscribe', 'unsubscribe']);
  assert.equal(liveA, 0);
  const b = fakeWin({ unsubscribe: never });
  let rb;
  const liveB = await pendingTimersAfter(async () => {
    rb = await orHang(pushDisable({ reg: b.reg, fetchFn: fakeFetch([res(200, { ok: true })]), getToken: async () => 'tok-A', localMs: 50 }));
  });
  assert.equal(rb, 'error');
  assert.equal(liveB, 0);
});

test('pushDisable：预设 getToken 15 秒、服务器 8 秒、本机取消 3 秒（取订阅 1 秒）', async () => {
  const { reg } = fakeWin();
  const seen = await delaysOf(() => pushDisable({ reg, fetchFn: fakeFetch([res(200, { ok: true })]), getToken: async () => 'tok-A' }));
  for (const ms of [15000, 8000, 3000, 1000]) assert.ok(seen.includes(ms), `${ms}：${seen}`);
  assert.equal(seen.filter((x) => x === 15000).length, 1, `15 秒只有 getToken 那步（服务器那步是 8 秒，不是 callPushSub 的预设）：${seen}`);
});

// ---------------- pushDetach ----------------

test('pushDetach：没 token 只做本机取消（不连服务器）；本机没订阅就什么都不送', async () => {
  const a = fakeWin();
  const fa = fakeFetch([]);
  assert.equal(await pushDetach({ win: a.win, fetchFn: fa }), undefined);
  assert.equal(fa.calls.length, 0);
  assert.deepEqual(a.log, ['getRegistration', 'getSubscription', 'unsubscribe']);
  assert.equal(a.state.sub, null);
  const b = fakeWin({ hasSub: false });
  const fb = fakeFetch([]);
  await pushDetach({ win: b.win, fetchFn: fb, token: 'tok-A' });
  assert.equal(fb.calls.length, 0);
  assert.deepEqual(b.log, ['getRegistration', 'getSubscription']);
});

test('pushDetach：有 token → 服务器 unsubscribe（endpoint、Bearer）与本机 unsubscribe 都做', async () => {
  const { win, log, state } = fakeWin();
  const f = fakeFetch([res(200, { ok: true })]);
  await pushDetach({ win, fetchFn: f, token: 'tok-A' });
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0].body, { endpoint: EP, action: 'unsubscribe' });
  assert.equal(f.calls[0].init.headers.Authorization, 'Bearer tok-A');
  assert.equal(log.filter((x) => x === 'unsubscribe').length, 1);
  assert.equal(state.sub, null);
});

test('pushDetach：服务器卡住时本机 unsubscribe 照样被叫到（同时送：服务器请求被中断之前本机已经取消），整体时限到就回', async () => {
  const { win, log, state } = fakeWin();
  const aborted = deferred();
  // 服务器一直不回；被中断的那一刻记下本机取消叫过几次（先后送的话，要等服务器逾时之后才轮到本机）
  const f = fakeFetch([(url, init) => new Promise((_, reject) => {
    const guard = setTimeout(() => { aborted.resolve(-1); reject(new Error('测试：逾时没触发')); }, 1000);
    init.signal.addEventListener('abort', () => {
      clearTimeout(guard);
      aborted.resolve(log.filter((x) => x === 'unsubscribe').length);
      reject(new DOMException('aborted', 'AbortError'));
    });
  })]);
  const { v, ms } = await timed(() => pushDetach({ win, fetchFn: f, token: 'tok-A', totalMs: 150 }));
  assert.equal(v, undefined);
  assert.ok(ms < 1000, `${ms}ms`);
  assert.equal(f.calls.length, 1);
  assert.equal(await aborted.promise, 1, '服务器请求被中断时，本机已经取消过 1 次');
  assert.equal(log.filter((x) => x === 'unsubscribe').length, 1);
  assert.equal(state.sub, null);
});

test('pushDetach：本机 unsubscribe() 永远不回 → totalMs 内回（不丢错）', async () => {
  const { win, log } = fakeWin({ unsubscribe: never });
  const { v, ms } = await timed(() => pushDetach({ win, fetchFn: fakeFetch([]), totalMs: 100 }));
  assert.equal(v, undefined);
  assert.ok(ms < 1000, `${ms}ms`);
  assert.ok(log.includes('unsubscribe'));
});

test('pushDetach：getRegistration()、getSubscription() 永远不回 → totalMs 内回', async () => {
  const a = fakeWin({ getRegistration: never });
  const ra = await timed(() => pushDetach({ win: a.win, fetchFn: fakeFetch([]), token: 'tok-A', totalMs: 100 }));
  assert.equal(ra.v, undefined);
  assert.ok(ra.ms < 1000, `${ra.ms}ms`);
  assert.deepEqual(a.log, ['getRegistration']);
  const b = fakeWin({ getSubscription: never });
  const rb = await timed(() => pushDetach({ win: b.win, fetchFn: fakeFetch([]), token: 'tok-A', totalMs: 100 }));
  assert.equal(rb.v, undefined);
  assert.ok(rb.ms < 1000, `${rb.ms}ms`);
  assert.deepEqual(b.log, ['getRegistration', 'getSubscription']);
});

test('pushDetach：什么都丢错也不丢出来', async () => {
  const boom = () => { throw new Error('x'); };
  const throwingNav = { get navigator() { throw new Error('x'); }, PushManager() {} };
  assert.equal(await pushDetach({ win: throwingNav, fetchFn: fakeFetch([]), token: 'tok-A', totalMs: 100 }), undefined);
  assert.equal(await pushDetach({ win: fakeWin({ getRegistration: boom }).win, fetchFn: fakeFetch([]), token: 'tok-A', totalMs: 100 }), undefined);
  assert.equal(await pushDetach({ win: fakeWin({ getSubscription: () => Promise.reject(new Error('x')) }).win, fetchFn: fakeFetch([]), token: 'tok-A', totalMs: 100 }), undefined);
  const c = fakeWin({ unsubscribe: boom });
  assert.equal(await pushDetach({ win: c.win, fetchFn: async () => { throw new TypeError('Failed to fetch'); }, token: 'tok-A', totalMs: 100 }), undefined);
  assert.ok(c.log.includes('unsubscribe'));
  assert.equal(await pushDetach({ win: fakeWin().win, fetchFn: undefined, token: 'tok-A', totalMs: 100 }), undefined);
});

test('pushDetach：没有 serviceWorker／PushManager 立刻回、什么都不叫', async () => {
  for (const o of [{ sw: false }, { pm: false }]) {
    const { win, log } = fakeWin(o);
    const f = fakeFetch([]);
    const seen = await delaysOf(() => pushDetach({ win, fetchFn: f, token: 'tok-A' }));
    assert.deepEqual(log, []);
    assert.equal(f.calls.length, 0);
    assert.deepEqual(seen, [], '没有开计时器');
  }
  assert.equal(await pushDetach({ win: {}, fetchFn: fakeFetch([]) }), undefined);
});

test('pushDetach：回来之后没有挂着的计时器（每一步的时限不超过剩下的时间；做完的清掉）', async () => {
  // 服务器、本机取消都一直不回（服务器只靠 signal 中断；这里不另开保底计时器，免得算进挂着的计时器）
  const hang = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  const a = fakeWin({ unsubscribe: never });
  assert.equal(await pendingTimersAfter(() => pushDetach({ win: a.win, fetchFn: fakeFetch([hang]), token: 'tok-A', totalMs: 100 })), 0);
  const b = fakeWin({ getRegistration: never });
  assert.equal(await pendingTimersAfter(() => pushDetach({ win: b.win, fetchFn: fakeFetch([]), token: 'tok-A', totalMs: 100 })), 0);
  const c = fakeWin();
  assert.equal(await pendingTimersAfter(() => pushDetach({ win: c.win, fetchFn: fakeFetch([res(200, { ok: true })]), token: 'tok-A' })), 0, '做完马上回：整体 3 秒的计时器也清掉');
  // 对照：量法抓得到挂着的计时器
  assert.equal(await pendingTimersAfter(async () => { setTimeout(() => {}, 300); }), 1);
});

test('pushDetach：不带参数（pushDetach()）也不丢错', async () => {
  // 不带参数＝读真的 globalThis（Node 有 navigator、没有 serviceWorker）：只读、马上回，不开计时器
  let r = 'x';
  const seen = await delaysOf(async () => { r = await pushDetach(); });
  assert.equal(r, undefined);
  assert.deepEqual(seen, []);
});

test('pushDetach：预设整体 3 秒；取注册、取订阅、本机取消各 1 秒，服务器 2 秒', async () => {
  const { win } = fakeWin();
  const seen = await delaysOf(() => pushDetach({ win, fetchFn: fakeFetch([res(200, { ok: true })]), token: 'tok-A' }));
  assert.ok(seen.includes(3000), String(seen));
  assert.ok(seen.includes(2000), String(seen));
  assert.equal(seen.filter((x) => x === 1000).length, 3, String(seen));
});

// ---------------- pushCheckOnOpen ----------------

const okToken = async () => 'tok-A';
const ST_MINE = { channel: 'app', tg: false, device: 'mine', subs: 1 };
// 两个 status 一起问：卡包提醒在前、付款通知在后
const two = (a, b = a) => [res(200, { ...ST_MINE, ...a }), res(200, { ...ST_MINE, ...b, topic: 'auto' })];
const ASK_BOTH = [{ topic: 'card_remind', endpoint: EP, action: 'status' }, { topic: 'auto', endpoint: EP, action: 'status' }];

// 假的 call（跟通知页、开 App 核对给的一样：(动作, 参数) → { status, body } 或 { reason }）
function fakeCall(replies) {
  const calls = [];
  const call = async (action, args) => { calls.push({ action, ...args }); return replies[calls.length - 1]; };
  return { call, calls };
}
const say = (status, body = null) => ({ status, body });
const ST = (o) => say(200, { ...ST_MINE, ...o });
const AU = (o) => ST({ ...o, topic: 'auto' }); // 付款通知的回应会写明

test('v5.8 pushStatus：两个选择一起问；这台是我的而且都存「这个 App」→ app true，不用再存', async () => {
  const { call, calls } = fakeCall([ST(), AU()]);
  assert.deepEqual(await pushStatus(call, EP), { device: 'mine', subs: 1, app: true });
  assert.deepEqual(calls, [{ action: 'status', topic: 'card_remind', endpoint: EP }, { action: 'status', topic: 'auto', endpoint: EP }]);
});

test('v5.8 pushStatus：这台是我的，但存的是 Telegram、两个都要、还没选 → 只补存那一个；存到才 app true', async () => {
  for (const old of ['telegram', 'both', null]) {
    for (const [a, b, topics] of [[old, 'app', ['card_remind']], ['app', old, ['auto']], [old, old, ['card_remind', 'auto']]]) {
      const saves = topics.map((topic) => ({ action: 'set-channel', topic, channel: 'app' }));
      const good = fakeCall([ST({ channel: a }), AU({ channel: b }), say(200, { ok: true }), say(200, { ok: true })]);
      assert.deepEqual(await pushStatus(good.call, EP), { device: 'mine', subs: 1, app: true }, `${a}／${b}`);
      assert.deepEqual(good.calls.slice(2), saves);
      const bad = fakeCall([ST({ channel: a }), AU({ channel: b }), ...topics.map((_, i) => (i === topics.length - 1 ? say(503) : say(200, { ok: true })))]);
      assert.equal((await pushStatus(bad.call, EP)).app, false, `${a}／${b} 存不到`);
      const off = fakeCall([ST({ channel: a }), AU({ channel: b }), ...topics.map(() => say(0))]);
      assert.equal((await pushStatus(off.call, EP)).app, false, `${a}／${b} 存的时候断网`);
    }
  }
});

test('v5.8 pushStatus：这台还没开（none）、是别人的（other）、没给网址 → app false，不动存的选择', async () => {
  for (const device of ['none', 'other']) {
    const { call, calls } = fakeCall([ST({ device, channel: null, subs: 2 }), AU({ device, channel: 'telegram', subs: 2 })]);
    assert.deepEqual(await pushStatus(call, EP), { device, subs: 2, app: false });
    assert.equal(calls.length, 2);
  }
  const { call, calls } = fakeCall([ST({ device: 'none', subs: 0 }), AU({ device: 'none', subs: 0 })]);
  assert.deepEqual(await pushStatus(call), { device: 'none', subs: 0, app: false });
  assert.deepEqual(calls, [{ action: 'status', topic: 'card_remind' }, { action: 'status', topic: 'auto' }], '没有网址就不写那一栏');
});

test('v5.8 pushStatus：有一个问不到、看不懂 → 回 { reason }（登录过期、换了账号照传；其他是 null），不存东西', async () => {
  const bads = [
    [{ reason: 'relogin' }, 'relogin'], [{ reason: 'switched' }, 'switched'],
    [say(0), null], [say(503, { error: 'x' }), null], [{ ...ST(), status: 503 }, null], [say(200), null],
    [ST({ device: 'weird' }), null], [ST({ device: undefined }), null], [ST({ subs: '1' }), null], [ST({ subs: -1 }), null],
  ];
  for (const [bad, reason] of bads) {
    const badAuto = bad.body ? { ...bad, body: { ...bad.body, topic: 'auto' } } : bad;
    for (const replies of [[bad, AU({ channel: null })], [ST({ channel: null }), badAuto]]) {
      const { call, calls } = fakeCall(replies);
      assert.deepEqual(await pushStatus(call, EP), { reason }, JSON.stringify(bad));
      assert.equal(calls.length, 2, JSON.stringify(bad));
    }
  }
  // 付款通知那份没写 topic（回的是卡包的）→ 当问不到
  assert.deepEqual(await pushStatus(fakeCall([ST(), ST()]).call, EP), { reason: null });
});

test('pushCheckOnOpen：不是主屏幕、缺功能、权限不是 granted → skip，什么都不查', async () => {
  for (const o of [{ standalone: false }, { pm: false }, { permission: 'default' }, { permission: 'denied' }]) {
    const { win, log } = fakeWin(o);
    const f = fakeFetch([]);
    assert.equal(await pushCheckOnOpen({ win, fetchFn: f, getToken: okToken }), 'skip', JSON.stringify(o));
    assert.deepEqual(log, [], JSON.stringify(o));
    assert.equal(f.calls.length, 0);
  }
});

test('pushCheckOnOpen：确定没注册、确定没订阅 → skip，不连服务器', async () => {
  const a = fakeWin({ getRegistration: () => Promise.resolve(undefined) });
  const fa = fakeFetch([]);
  assert.equal(await pushCheckOnOpen({ win: a.win, fetchFn: fa, getToken: okToken }), 'skip');
  assert.deepEqual(a.log, ['getRegistration']);
  assert.equal(fa.calls.length, 0);
  const b = fakeWin({ hasSub: false });
  const fb = fakeFetch([]);
  assert.equal(await pushCheckOnOpen({ win: b.win, fetchFn: fb, getToken: okToken }), 'skip');
  assert.deepEqual(b.log, ['getRegistration', 'getSubscription']);
  assert.equal(fb.calls.length, 0);
});

test('pushCheckOnOpen：getRegistration() 逾时 → retry（冷启动慢不能当成没订阅），不连服务器', async () => {
  const { win } = fakeWin({ getRegistration: never });
  const f = fakeFetch([]);
  const { v, ms } = await timed(() => pushCheckOnOpen({ win, fetchFn: f, getToken: okToken }));
  assert.equal(v, 'retry');
  assert.ok(ms < 2000, `${ms}ms`);
  assert.equal(f.calls.length, 0);
});

test('pushCheckOnOpen：getSubscription() 逾时 → retry，不连服务器', async () => {
  const { win } = fakeWin({ getSubscription: never });
  const f = fakeFetch([]);
  const { v, ms } = await timed(() => pushCheckOnOpen({ win, fetchFn: f, getToken: okToken }));
  assert.equal(v, 'retry');
  assert.ok(ms < 2000, `${ms}ms`);
  assert.equal(f.calls.length, 0);
});

test('pushCheckOnOpen：getRegistration、getSubscription 丢错或 reject → retry', async () => {
  const boom = () => { throw new Error('x'); };
  const rej = () => Promise.reject(new Error('x'));
  for (const o of [{ getRegistration: boom }, { getRegistration: rej }, { getSubscription: boom }, { getSubscription: rej }]) {
    const { win } = fakeWin(o);
    const f = fakeFetch([]);
    assert.equal(await pushCheckOnOpen({ win, fetchFn: f, getToken: okToken }), 'retry');
    assert.equal(f.calls.length, 0);
  }
});

test('pushCheckOnOpen：getToken 回 null 或丢错 → retry、不连服务器；status 503、连不上、不是 JSON、device 看不懂 → retry', async () => {
  for (const getToken of [async () => null, async () => { throw new Error('x'); }]) {
    const { win, log } = fakeWin();
    const f = fakeFetch([]);
    assert.equal(await pushCheckOnOpen({ win, fetchFn: f, getToken }), 'retry');
    assert.equal(f.calls.length, 0);
    assert.ok(!log.includes('unsubscribe'));
  }
  const replies = [
    () => res(503, { error: 'x' }),
    () => { throw new TypeError('Failed to fetch'); },
    () => new Response('<html>', { status: 200 }),
    () => res(200, { ...ST_MINE, device: 'weird' }),
    () => res(401, { error: 'x' }),
  ];
  for (const reply of replies) {
    const { win, log } = fakeWin();
    const f = fakeFetch([reply, reply]);
    assert.equal(await pushCheckOnOpen({ win, fetchFn: f, getToken: okToken }), 'retry');
    assert.equal(f.calls.length, 2);
    assert.ok(!log.includes('unsubscribe'));
  }
});

test('v5.8 pushCheckOnOpen：旧服务器（付款通知那份没写 topic，回的是卡包的）、只有一份 device 看不懂 → retry，不存、不取消订阅', async () => {
  for (const replies of [
    [res(200, { ...ST_MINE, channel: null }), res(200, { ...ST_MINE, channel: null })],
    two({ device: 'weird', channel: null }, { channel: null }),
    two({ channel: null }, { device: 'weird', channel: null }),
  ]) {
    const { win, log } = fakeWin();
    const f = fakeFetch(replies);
    assert.equal(await pushCheckOnOpen({ win, fetchFn: f, getToken: okToken }), 'retry');
    assert.deepEqual(f.calls.map((c) => c.body), ASK_BOTH);
    assert.ok(!log.includes('unsubscribe'));
  }
});

test('pushCheckOnOpen：device mine、none → kept，不取消；两个 status 都带网址、Bearer 是 getToken 给的', async () => {
  for (const device of ['mine', 'none']) {
    const { win, log, state, sub } = fakeWin();
    const f = fakeFetch(two({ device }));
    assert.equal(await pushCheckOnOpen({ win, fetchFn: f, getToken: okToken }), 'kept', device);
    assert.deepEqual(f.calls.map((c) => c.body), ASK_BOTH);
    assert.ok(f.calls.every((c) => c.init.headers.Authorization === 'Bearer tok-A'));
    assert.ok(!log.includes('unsubscribe'));
    assert.equal(state.sub, sub);
  }
});

test('v5.8 pushCheckOnOpen：以前就开着通知、存的是 Telegram 或还没选 → 打开 App 就补存成「这个 App」；存不到 → retry', async () => {
  const run = async (replies) => {
    const { win, log } = fakeWin();
    const f = fakeFetch(replies);
    const r = await pushCheckOnOpen({ win, fetchFn: f, getToken: okToken });
    assert.ok(!log.includes('unsubscribe'), '订阅不动');
    assert.ok(f.calls.every((c) => c.init.headers.Authorization === 'Bearer tok-A'));
    return { r, later: f.calls.slice(2).map((c) => c.body) };
  };
  assert.deepEqual(await run([...two({ channel: null }, { channel: 'app' }), res(200, { ok: true })]), { r: 'kept', later: [APP_BOTH[0]] });
  assert.deepEqual(await run([...two({ channel: 'telegram' }, { channel: 'both' }), ...SAVED()]), { r: 'kept', later: APP_BOTH });
  assert.deepEqual(await run([...two({ channel: 'telegram' }, { channel: 'both' }), res(200, { ok: true }), res(503, { error: 'x' })]), { r: 'retry', later: APP_BOTH });
  // 这台还没登记（none）：不替他改
  assert.deepEqual(await run(two({ device: 'none', channel: null })), { r: 'kept', later: [] });
});

test('pushCheckOnOpen：device other → 带 token 关掉（服务器 unsubscribe＋本机取消）→ 再查本机确定没了 → dropped', async () => {
  const { win, log, state } = fakeWin();
  const f = fakeFetch([...two({ device: 'other' }), res(200, { ok: true })], log);
  assert.equal(await pushCheckOnOpen({ win, fetchFn: f, getToken: okToken }), 'dropped');
  assert.deepEqual(f.calls.map((c) => c.body), [...ASK_BOTH, { endpoint: EP, action: 'unsubscribe' }]);
  assert.equal(f.calls[2].init.headers.Authorization, 'Bearer tok-A');
  assert.equal(state.sub, null);
  assert.equal(log.at(-1), 'getSubscription', '最后再查一次本机');
  assert.ok(log.lastIndexOf('unsubscribe') < log.lastIndexOf('getSubscription'), '取消之后才再查');
  // 服务器那列删不掉（503）但本机确定没了 → 也是 dropped（服务器那列等推送回 410 再删）
  const b = fakeWin();
  const fb = fakeFetch([...two({ device: 'other' }), res(503, { error: 'x' })]);
  assert.equal(await pushCheckOnOpen({ win: b.win, fetchFn: fb, getToken: okToken }), 'dropped');
});

test('pushCheckOnOpen：device other 但关掉后本机订阅还在、或再查查不到 → retry', async () => {
  const a = fakeWin({ unsubscribe: () => Promise.resolve(true) }); // 回成功但其实没取消
  const fa = fakeFetch([...two({ device: 'other' }), res(200, { ok: true })]);
  assert.equal(await pushCheckOnOpen({ win: a.win, fetchFn: fa, getToken: okToken }), 'retry');
  assert.ok(a.log.includes('unsubscribe'));
  let n = 0;
  const b = fakeWin({ getSubscription: (st) => (++n >= 3 ? Promise.reject(new Error('x')) : Promise.resolve(st.sub)) });
  const fb = fakeFetch([...two({ device: 'other' }), res(200, { ok: true })]);
  assert.equal(await pushCheckOnOpen({ win: b.win, fetchFn: fb, getToken: okToken }), 'retry');
  assert.equal(n, 3, '第三次 getSubscription 是关掉之后的再查');
});

test('pushCheckOnOpen：getToken() 一直不回 → tokenMs 到了 retry、不连服务器、没有挂着的计时器；预设 15 秒（另外两个 15 秒是 status）', async () => {
  const { win } = fakeWin();
  const f = fakeFetch([]);
  let r;
  const live = await pendingTimersAfter(async () => {
    r = await orHang(pushCheckOnOpen({ win, fetchFn: f, getToken: never, tokenMs: 50 }));
  });
  assert.equal(r, 'retry');
  assert.equal(f.calls.length, 0);
  assert.equal(live, 0);
  const b = fakeWin();
  const seen = await delaysOf(() => pushCheckOnOpen({ win: b.win, fetchFn: fakeFetch(two({})), getToken: okToken }));
  assert.equal(seen.filter((x) => x === 15000).length, 3, String(seen));
});

test('pushCheckOnOpen：本机订阅的 endpoint 不是非空字串 → retry，不叫 getToken、不连服务器', async () => {
  const subs = [];
  for (const endpoint of ['', null, 123]) subs.push([String(endpoint), fakeWin({ endpoint })]);
  const gone = fakeWin();
  delete gone.sub.endpoint;
  subs.push(['没有这个属性', gone]);
  for (const [label, { win, log }] of subs) {
    const f = fakeFetch([res(200, ST_MINE)]);
    let asked = 0;
    const getToken = async () => { asked += 1; return 'tok-A'; };
    assert.equal(await pushCheckOnOpen({ win, fetchFn: f, getToken }), 'retry', label);
    assert.equal(asked, 0, label);
    assert.equal(f.calls.length, 0, label);
    assert.ok(!log.includes('unsubscribe'), label);
  }
});
