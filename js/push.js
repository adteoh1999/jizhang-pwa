// App 推送（第二批 Task 6）：判断这台手机能不能开通知、订阅／取消、叫服务器的 push-sub。
// - 全部可注入 win（预设 globalThis）与 fetchFn，测试不连网；载入这个档时不碰 window／document／navigator（都在函数里才读）。
// - 「确定没有」和「查不到」分开：pushGetReg／pushLocalSub 回 { ok: true, … } 是确定的结果（reg／sub 是 null＝确定没有），
//   逾时、丢错回 { ok: false }（冷启动慢不能当成没订阅）。
// - 订阅的手势规则（WebKit PushManager.cpp）：权限还没定时，要「用户刚按过」才会问；所以 pushEnable 前面只做同步检查，
//   第一个非同步呼叫就是 Notification.requestPermission()；同意（granted）之后再等注册、subscribe 就不需要手势。
// - 这档不记日志：订阅网址、金钥、登录 token 都不能进日志。
// - 每个计时器到最后都清掉或已经到期：iPhone 上不留挂着的计时器，node --test 也不会被拖住。
import { SUPABASE_URL, SUPABASE_KEY, VAPID_PUBLIC_KEY } from './config.js';

export const PUSH_SUB_URL = `${SUPABASE_URL}/functions/v1/push-sub`;
const PUSH_SUB_MS = 15_000;          // push-sub 最坏约 7 秒（查身份 3＋rpc 4）；测试通知由呼叫的人传 25 秒
const PUSH_READY_MS = 3000;          // serviceWorker.ready
const PUSH_STEP_MS = 1000;           // getRegistration、getSubscription、pushDetach 的本机 unsubscribe
const PUSH_DETACH_SERVER_MS = 2000;  // pushDetach 的服务器 unsubscribe
const PUSH_DETACH_TOTAL_MS = 3000;   // pushDetach 整体（它在登出的锁里被等）
const PUSH_READY_RETRY_MS = 10_000;  // pushEnable：开页时的 ready 回 null（多半只是冷启动慢）→ 再等一次
const PUSH_SUBSCRIBE_MS = 20_000;    // pushEnable 的 subscribe()（要连 Apple）
const PUSH_TOKEN_MS = 15_000;        // getToken()（getValidSession：等锁＋刷新凭证）
const PUSH_DISABLE_SERVER_MS = 8000; // pushDisable 的服务器 unsubscribe
const PUSH_DISABLE_LOCAL_MS = 3000;  // pushDisable 的本机 unsubscribe()
const PUSH_STANDALONE = '(display-mode: standalone)';
const PUSH_PERMS = ['default', 'granted', 'denied'];
const PUSH_TOPICS = ['card_remind', 'auto'];  // 卡包到期提醒、付款通知：服务器分开存「发到哪里」
const PUSH_DEVICES = ['mine', 'other', 'none'];

const pushIsObj = (b) => !!b && typeof b === 'object' && !Array.isArray(b);

// 跑 run()，最多等 ms：回 { ok: true, value }；逾时、丢错（含同步丢）回 { ok: false }。结束时清掉计时器
function pushWithin(run, ms) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const end = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    timer = setTimeout(() => end({ ok: false }), ms);
    new Promise((r) => r(run())).then((value) => end({ ok: true, value }), () => end({ ok: false }));
  });
}

// VAPID 公钥（base64url 87 字）→ 65 bytes（第一个是 0x04）；格式不对回 null。同步做完（pushEnable 在问权限前要用）
function pushKeyBytes(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]{87}$/.test(s)) return null;
  let bin;
  try {
    bin = atob(`${s.replace(/-/g, '+').replace(/_/g, '/')}=`);
  } catch {
    return null;
  }
  if (bin.length !== 65 || bin.charCodeAt(0) !== 4) return null;
  const out = new Uint8Array(65);
  for (let i = 0; i < 65; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * 这台能不能开通知：不是主屏幕模式 → browser；缺 serviceWorker、PushManager、Notification → unsupported。
 * 顺序照这个（Safari 分页里就算缺功能也先说「要从主屏幕打开」）。
 */
export function pushEnv({ win = globalThis } = {}) {
  try {
    const nav = win.navigator;
    let standalone = false;
    try {
      standalone = typeof win.matchMedia === 'function' && !!win.matchMedia(PUSH_STANDALONE).matches;
    } catch {
      standalone = false;
    }
    if (!standalone && !(nav && nav.standalone === true)) return 'browser';
    if (!nav || !nav.serviceWorker || !win.PushManager || !win.Notification) return 'unsupported';
    return 'ok';
  } catch {
    return 'unsupported';
  }
}

/** 通知权限：default／granted／denied；没有 Notification 或值看不懂 → unsupported。 */
export function pushPermission(win = globalThis) {
  try {
    const n = win.Notification;
    const p = n ? n.permission : undefined;
    return PUSH_PERMS.includes(p) ? p : 'unsupported';
  } catch {
    return 'unsupported';
  }
}

/** 等 serviceWorker.ready（有 active worker 才会回，subscribe 要用这个）；逾时、丢错、没有 → null。 */
export async function pushReady(win = globalThis, { timeoutMs = PUSH_READY_MS } = {}) {
  const r = await pushWithin(() => win.navigator.serviceWorker.ready, timeoutMs);
  return r.ok && r.value ? r.value : null;
}

/**
 * 取注册（getRegistration；只有 waiting 的注册也查得到订阅，开 App 核对用这个）：
 * 回 undefined → { ok: true, reg: null }（确定没注册）；逾时、丢错、没有 serviceWorker → { ok: false }（查不到）。
 */
export async function pushGetReg(win = globalThis, { timeoutMs = PUSH_STEP_MS } = {}) {
  const r = await pushWithin(() => win.navigator.serviceWorker.getRegistration(), timeoutMs);
  if (!r.ok) return { ok: false };
  return { ok: true, reg: r.value || null };
}

/**
 * 本机订阅（getSubscription）：回 null → { ok: true, sub: null }（确定没订阅）；逾时、丢错、reg 是 null → { ok: false }（查不到）。
 */
export async function pushLocalSub(reg, { timeoutMs = PUSH_STEP_MS } = {}) {
  if (!reg) return { ok: false };
  const r = await pushWithin(() => reg.pushManager.getSubscription(), timeoutMs);
  if (!r.ok) return { ok: false };
  return { ok: true, sub: r.value || null };
}

/**
 * 叫 push-sub（照 auto-api.js 的 callAutoKey）：回 { status, body }；body 是物件或 null（不是 JSON、是阵列都当 null）。
 * 逾时、网络错误 → { status: 0, body: null }。逾时用 AbortController（旧 iOS 没有 AbortSignal.timeout）。
 * payload 是 { ...args, action }：args 盖不掉 action。不记日志（回应、token 都不印）。
 */
export async function callPushSub(fetchFn, accessToken, action, args = {}, { timeoutMs = PUSH_SUB_MS } = {}) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  try {
    const res = await fetchFn(PUSH_SUB_URL, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...args, action }),
      signal: ctrl.signal,
    });
    let body = null;
    try { body = await res.json(); } catch { /* 不是 JSON */ }
    // 读内容时计时器到期（标头已到、内容被中止）也算逾时
    if (timedOut && body === null) return { status: 0, body: null };
    return { status: res.status, body: pushIsObj(body) ? body : null };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

/** 订阅物件 → 送给 push-sub subscribe 的 { endpoint, keys: { p256dh, auth } }（从 toJSON()，其他栏位不带）。 */
export function pushSubJson(sub) {
  const j = sub.toJSON();
  const keys = pushIsObj(j.keys) ? j.keys : {};
  return { endpoint: j.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

// 都存成「这个 App」：服务器可能还存着以前选的别的，或没选过，那样卡包提醒一则都不会推送。全部存到才 true
async function pushUseApp(call, topics = PUSH_TOPICS) {
  const rs = await Promise.all(topics.map((topic) => call('set-channel', { topic, channel: 'app' })));
  return rs.every((r) => r.status === 200);
}

/**
 * 这台手机的通知现在怎样。call(动作, 参数)：回 { status, body }，或 { reason }（登录过期、换了账号）；endpoint：本机订阅的网址，没有是 null。
 * 两个选择一起问；这台是我的、存的却不是「这个 App」→ 当场补存那一个。
 * 回 { device, subs, app }，app＝这台是我的而且两个都确定存着「这个 App」（要这样才可以写「通知已开」）；问不到 → { reason }（没有原因是 null）。
 */
export async function pushStatus(call, endpoint = null) {
  const rs = await Promise.all(PUSH_TOPICS.map((topic) => call('status', { topic, ...(endpoint ? { endpoint } : {}) })));
  const bad = rs.find(({ status, body }, i) => status !== 200 || !body || !PUSH_DEVICES.includes(body.device) || !(Number.isInteger(body.subs) && body.subs >= 0)
    || (body.topic === 'auto') !== (PUSH_TOPICS[i] === 'auto')); // 付款通知的回应会写明 topic：对不上＝服务器回的是另一种
  if (bad) return { reason: bad.reason || null };
  const { device, subs } = rs[0].body;
  const left = PUSH_TOPICS.filter((_, i) => rs[i].body.channel !== 'app');
  return { device, subs, app: device === 'mine' && (left.length === 0 || await pushUseApp(call, left)) };
}

/**
 * 开启这台手机的通知（要在按钮的点按里直接叫，前面不能有 await）。
 * 同步检查：publicKey 不是合格的 87 字 base64url、没有 Notification、没有 serviceWorker 或 PushManager → unsupported
 * （都不叫 requestPermission）。第一个非同步呼叫就是 requestPermission（不加时限：用户可以看着系统对话框很久）；
 * 不是 granted → denied；granted 才等 regPromise（开页时就开始的 pushReady；没传就现在才等 pushReady）；
 * 回 null（多半只是冷启动慢）→ 再等一次 pushReady 10 秒，还是 null → error（不回 unsupported，免得对新手机说太旧）
 * → subscribe（subscribeMs，逾时 → error）→ getToken（tokenMs，逾时、丢错、null → error）→ push-sub subscribe → 两个选择都存成「这个 App」→ 才 ok。
 * 服务器失败时本机订阅留着（下次按 subscribe 会拿回同一个）。最坏约 20＋15＋15＋15 秒（加上等注册）。
 */
export async function pushEnable({
  win = globalThis, regPromise, fetchFn, getToken, publicKey = VAPID_PUBLIC_KEY,
  subscribeMs = PUSH_SUBSCRIBE_MS, tokenMs = PUSH_TOKEN_MS,
} = {}) {
  const key = pushKeyBytes(publicKey);
  if (!key) return 'unsupported';
  let n = null;
  let can = false;
  try {
    n = win.Notification;
    can = !!(win.navigator && win.navigator.serviceWorker && win.PushManager);
  } catch {
    n = null;
  }
  if (!can || !n || typeof n.requestPermission !== 'function') return 'unsupported';
  try {
    const perm = await n.requestPermission();
    if (perm !== 'granted') return 'denied';
    let reg = await (regPromise === undefined ? pushReady(win) : regPromise);
    if (!reg) reg = await pushReady(win, { timeoutMs: PUSH_READY_RETRY_MS });
    if (!reg) return 'error';
    const s = await pushWithin(() => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), subscribeMs);
    if (!s.ok || !s.value) return 'error';
    const t = await pushWithin(() => getToken(), tokenMs);
    if (!t.ok || !t.value) return 'error';
    const call = (action, args) => callPushSub(fetchFn, t.value, action, args);
    const r = await call('subscribe', pushSubJson(s.value));
    return r.status === 200 && await pushUseApp(call) ? 'ok' : 'error';
  } catch {
    return 'error';
  }
}

/**
 * 关掉这台手机的通知：有订阅 → getToken（tokenMs；逾时、丢错当没 token）→ 有 token 才叫服务器 unsubscribe
 * （serverMs；失败也继续）→ 本机 unsubscribe()（localMs）：resolve 就算 ok，逾时、丢错 → error。
 * 本来就没订阅 → ok；查不到 → error。偏好不动。
 */
export async function pushDisable({
  reg, fetchFn, getToken,
  tokenMs = PUSH_TOKEN_MS, serverMs = PUSH_DISABLE_SERVER_MS, localMs = PUSH_DISABLE_LOCAL_MS,
} = {}) {
  const l = await pushLocalSub(reg);
  if (!l.ok) return 'error';
  if (!l.sub) return 'ok';
  const sub = l.sub;
  try {
    const t = await pushWithin(() => getToken(), tokenMs);
    if (t.ok && t.value) await callPushSub(fetchFn, t.value, 'unsubscribe', { endpoint: sub.endpoint }, { timeoutMs: serverMs });
  } catch { /* 服务器那步失败也继续：本机取消了就收不到 */ }
  const u = await pushWithin(() => sub.unsubscribe(), localMs);
  return u.ok ? 'ok' : 'error';
}

/**
 * 登出、删账号时关掉这台手机的订阅。绝不丢错、整体最多 totalMs 就回（它在登出的锁里被等）。
 * 没有 serviceWorker／PushManager 立刻回。取注册 1 秒 → 取订阅 1 秒 → 服务器 unsubscribe（有 token 才叫，2 秒）
 * 与本机 unsubscribe()（1 秒）同时送；每一步的时限都不超过剩下的时间，所以计时器最晚在 totalMs 到期。
 * 到时就回，没做完的放着。
 */
export function pushDetach({ win = globalThis, fetchFn, token = null, totalMs = PUSH_DETACH_TOTAL_MS } = {}) {
  let can = false;
  try {
    const nav = win.navigator;
    can = !!(nav && nav.serviceWorker && win.PushManager);
  } catch {
    can = false;
  }
  if (!can) return Promise.resolve();
  return new Promise((resolve) => {
    const deadline = Date.now() + totalMs;
    const left = (ms) => Math.max(0, Math.min(ms, deadline - Date.now()));
    let done = false;
    let cap = null;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(cap);
      resolve();
    };
    cap = setTimeout(finish, totalMs);
    (async () => {
      const g = await pushGetReg(win, { timeoutMs: left(PUSH_STEP_MS) });
      if (done || !g.ok || !g.reg) return;
      const l = await pushLocalSub(g.reg, { timeoutMs: left(PUSH_STEP_MS) });
      if (done || !l.ok || !l.sub) return;
      const sub = l.sub;
      const endpoint = sub.endpoint;
      await Promise.allSettled([
        token && typeof endpoint === 'string'
          ? callPushSub(fetchFn, token, 'unsubscribe', { endpoint }, { timeoutMs: left(PUSH_DETACH_SERVER_MS) })
          : null,
        pushWithin(() => sub.unsubscribe(), left(PUSH_STEP_MS)),
      ]);
    })().catch(() => {}).finally(finish);
  });
}

/**
 * 开 App 核对这台手机的订阅是不是现在这个人的：
 *   不是主屏幕 App、权限不是 granted、确定没注册、确定没订阅 → skip（不用再试）；
 *   取注册、取订阅查不到（逾时、丢错）、订阅的 endpoint 不是非空字串、getToken 逾时（tokenMs）或给 null、
 *   status 连不上或不是 200、回的 device 看不懂 → retry；
 *   device other → pushDetach（带 token）→ 再查一次本机订阅：确定没了 → dropped，还在或查不到 → retry；
 *   device mine → 两个选择都存着「这个 App」（不是就当场补存）→ kept，存不到 → retry；none → kept；任何意外 → retry。
 * getToken：给 access_token 字串或 null（呼叫的人照 getValidSession 转：只有 { session } 才给 token）。
 */
export async function pushCheckOnOpen({ win = globalThis, fetchFn, getToken, tokenMs = PUSH_TOKEN_MS } = {}) {
  try {
    if (pushEnv({ win }) !== 'ok' || pushPermission(win) !== 'granted') return 'skip';
    const g = await pushGetReg(win);
    if (!g.ok) return 'retry';
    if (!g.reg) return 'skip';
    const l = await pushLocalSub(g.reg);
    if (!l.ok) return 'retry';
    if (!l.sub) return 'skip';
    const endpoint = l.sub.endpoint;
    if (typeof endpoint !== 'string' || endpoint === '') return 'retry';
    const t = await pushWithin(() => getToken(), tokenMs);
    if (!t.ok || !t.value) return 'retry';
    const token = t.value;
    const { device, app } = await pushStatus((action, args) => callPushSub(fetchFn, token, action, args), endpoint);
    if (device === 'none' || (device === 'mine' && app)) return 'kept';
    if (device !== 'other') return 'retry';
    await pushDetach({ win, fetchFn, token });
    const again = await pushLocalSub(g.reg);
    return again.ok && !again.sub ? 'dropped' : 'retry';
  } catch {
    return 'retry';
  }
}

const PUSH_LOOP_DONE = ['kept', 'dropped', 'skip'];

/**
 * 开 App 核对要一直试到有结果（第二批 Task 8）：开头 stopped() 是 true（丢错也当 true）→ 一次都不跑、不挂监听；
 * 不然先挂 doc 的 visibilitychange（变成看得到才算）与 win 的 online 两个监听（只挂一次），再马上跑一次 check()。
 * 回 kept／dropped／skip → 移除监听、不再跑；回 retry（或丢错、reject、看不懂的值）→ 等事件再跑。
 * 同时只跑一个：跑着时来的事件只记一个旗标 pending（一轮慢的可能要 30 秒，中途连上网络不能漏掉），
 * 那一轮回 retry 而且 pending → 清掉旗标、马上补跑一次（好几个事件也只补一次）。
 * 每次要跑之前（含补跑）stopped() 是 true（例如出现阻挡画面）→ 移除监听、不跑。
 */
export function pushCheckLoop({ check, doc = globalThis.document, win = globalThis, stopped = () => false } = {}) {
  let running = false;
  let pending = false;
  let done = false;
  const isStopped = () => {
    try { return !!stopped(); } catch { return true; }
  };
  const onVisible = () => { if (!doc.hidden) run(); };
  const onOnline = () => { run(); };
  const end = () => {
    if (done) return;
    done = true;
    try { doc.removeEventListener('visibilitychange', onVisible); } catch { /* 忽略 */ }
    try { win.removeEventListener('online', onOnline); } catch { /* 忽略 */ }
  };
  function go() {
    running = true;
    new Promise((resolve) => resolve(check()))
      .then((r) => r, () => 'retry')
      .then((r) => {
        running = false;
        if (PUSH_LOOP_DONE.includes(r)) { end(); return; }
        if (pending) { pending = false; run(); }
      });
  }
  function run() {
    if (done) return;
    if (isStopped()) { end(); return; }
    if (running) { pending = true; return; }
    go();
  }
  if (isStopped()) return;
  try { doc.addEventListener('visibilitychange', onVisible); } catch { /* 忽略 */ }
  try { win.addEventListener('online', onOnline); } catch { /* 忽略 */ }
  run();
}
