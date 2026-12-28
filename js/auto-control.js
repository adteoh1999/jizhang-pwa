// 自动记账跟服务器（auto-key）说话的部分：不碰画面。「自动记账」页、「一键设定」页共用。
// 密钥只在 keyAction 的回传值里：不写进 console、localStorage、IndexedDB、网址。
import { callAutoKey } from './auto-api.js';
import { getValidSession } from './auth.js';

/** 共用的句子（都是定稿过的）。 */
export const AUTO_NET = Object.freeze({
  never: '还没有',
  net: '暂时连不上，请稍后再试',
  relogin: '登录已过期，请先在「个人」页「同步」那一列重新登录。', // 第 6 件附录 A（同步列搬到个人页）
  switched: '账号已更换，请重新整理。',
  aiUpdating: '正在更新…',
});
const N = AUTO_NET;

// auto-key 的 state（supabase/functions/auto-key/index.ts akState）
export const STATES = ['off', 'tg', 'paused', 'setup', 'waiting', 'on'];

const pad2 = (n) => String(n).padStart(2, '0');
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * 时间显示（装置本地时间）：null／坏字串 →「还没有」；同一天 →「今天 20:15」；前一天 →「昨天 20:15」；
 * 其他 →「12 月 1 日 20:15」（不同年份前面加「2025 年 」；数字和年月日之间有空格，跟邀请码页一样，用户 2026-12-02）。
 */
export function tngWhen(iso, now = new Date()) {
  if (typeof iso !== 'string' || iso === '') return N.never;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return N.never;
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (sameDay(d, now)) return `今天 ${hm}`;
  if (sameDay(d, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return `昨天 ${hm}`;
  const md = `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return d.getFullYear() === now.getFullYear() ? `${md} ${hm}` : `${d.getFullYear()} 年 ${md} ${hm}`;
}

export const TNG_STATUS_AFTER_FAIL_MS = 5000; // create／reset 失败后马上问的 status 逾时

/**
 * 只用最新一次的结果：begin() 拿号码、isLatest(号码) 看是不是最新；invalidate() 让之前拿的号码全部作废
 *（按了动作时叫：在路上的背景查询晚到，不能把刚拿到的密钥或新状态盖回旧的）。
 */
export function createLatestGate() {
  let n = 0;
  return { begin: () => { n += 1; return n; }, invalidate: () => { n += 1; }, isLatest: (k) => k === n };
}

const defaultOnline = () => (globalThis.navigator ? globalThis.navigator.onLine !== false : true);
const fail = (reason, message) => ({ ok: false, reason, message });
const LIMIT_MESSAGES = ['密钥产生太多次了，明天这个时候再试。']; // auto-key 429 的句子：只有这句原样显示（用户 2026-12-02 定稿）
const KEY_RE = /^jza_[A-Za-z0-9_-]{32}$/;

/**
 * 叫 auto-key（每个动作共用）：离线先挡 → 拿可用的 session（必须是 userId）→ 叫 → 401 换新一次再叫。
 * 回 {ok:true, data} 或 {ok:false, reason, message[, code]}。reason：
 *   offline（没送出：离线、拿不到登录）| net（送出了但没有明确答案：逾时、网络、5xx、2xx 内容不对）
 *   | relogin | switched | conflict（409，code 'exists'／'none'）| limited（429）| error（其他，例如 403、400）。
 * 401／403／5xx 的画面文字一律「暂时连不上」（401 换不到新登录才说重新登录）。不会 reject。
 * deps：store、fetchFn、userId、isOnline；测试可注入 getSession(failedToken)。
 */
export async function autoCall(deps, action, args = {}, { timeoutMs } = {}) {
  const { store, fetchFn, userId, isOnline = defaultOnline } = deps;
  const getSession = deps.getSession || ((failedToken) => getValidSession(store, fetchFn, { failedToken }));
  if (!isOnline()) return fail('offline', N.net);
  let token = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let got;
    try {
      got = await getSession(token);
    } catch {
      return fail('offline', N.net);
    }
    if (!got || got.invalid) return fail('relogin', N.relogin);
    if (!got.session) return fail('offline', N.net);
    if (got.session.user_id !== userId) return fail('switched', N.switched);
    token = got.session.access_token;
    const r = await callAutoKey(fetchFn, token, action, args, timeoutMs === undefined ? {} : { timeoutMs });
    if (r.status >= 200 && r.status < 300) return r.body ? { ok: true, data: r.body } : fail('net', N.net);
    if (r.status === 401) continue;
    if (r.status === 409) return { ok: false, reason: 'conflict', code: r.body && typeof r.body.code === 'string' ? r.body.code : null, message: N.net };
    if (r.status === 429) return fail('limited', r.body && LIMIT_MESSAGES.includes(r.body.error) ? r.body.error : N.net);
    if (r.status === 0 || r.status >= 500) return fail('net', N.net);
    return fail('error', N.net);
  }
  return fail('relogin', N.relogin);
}

/** 问状态：{ok:true, st} 或 {ok:false, reason, message}；state 不认得当 net。 */
export async function loadStatus(deps, opts = {}) {
  const r = await autoCall(deps, 'status', {}, opts);
  if (!r.ok) return fail(r.reason, r.message);
  return STATES.includes(r.data.state) ? { ok: true, st: r.data } : fail('net', N.net);
}

/**
 * 开启（create）或重新产生（reset）密钥，然后马上再问一次状态。回 { key, lost, st, message }：
 *   key：拿到的密钥（只这一次）或 null；
 *   lost：送出了却没拿到密钥（逾时／5xx／格式不对），而状态不是 off → 资料库可能已经换了（交接 Task 5）；
 *         状态也问不到时先当 lost（重试问到 off 再清）；
 *   st：最新状态；问不到 → 拿到密钥时先当 {state:'setup'}（密钥不能丢），否则 {state:'error', message}；
 *   message：要弹出的说明（409 只重新整理、不说明；没拿到回应而状态是 off →「暂时连不上」）。
 */
export async function keyAction(deps, action, opts = {}) {
  if (action !== 'create' && action !== 'reset') throw new Error('只接受 create／reset');
  const r = await autoCall(deps, action, {}, opts);
  let key = null;
  let maybe = false;
  let message = null;
  if (r.ok) {
    if (typeof r.data.key === 'string' && KEY_RE.test(r.data.key)) key = r.data.key;
    else maybe = true;
  } else if (r.reason === 'net') {
    maybe = true;
  } else if (r.reason !== 'conflict') {
    message = r.message;
  }
  // 失败后马上问的 status 只等 5 秒（审核 Minor 5：用户已经等过一次，不要再卡 15 秒）
  const s = await loadStatus(deps, key ? opts : { timeoutMs: TNG_STATUS_AFTER_FAIL_MS });
  let st;
  if (s.ok) st = s.st;
  else st = key ? { state: 'setup' } : { state: 'error', message: s.message };
  if (maybe && st.state === 'off') message = N.net;
  return { key, lost: maybe && st.state !== 'off', st, message };
}

/** 「认不出的交给 AI」：打开／关掉（ai-consent，这次只有 tng）。回 autoCall 的结果。 */
export function setAi(deps, on) {
  return autoCall(deps, 'ai-consent', { src: 'tng', on: on === true });
}

/** 暂停／继续／作废。回 autoCall 的结果。 */
export async function simpleAction(deps, action) {
  if (!['pause', 'resume', 'revoke'].includes(action)) throw new Error('只接受 pause／resume／revoke');
  return autoCall(deps, action);
}

/**
 * 操作（暂停／继续／作废／AI）之后怎么再问状态（纯函数，审核 Important 1）：
 * 成功 → 'normal'（问不到就显示错误页，不假装成功）；失败 → 'quiet'（问不到就保留原画面）。
 */
export const tngRefreshAfterAction = (r) => (r && r.ok ? 'normal' : 'quiet');

/**
 * 「自动记账」页的状态（不碰画面）。
 *   refresh({quiet})：问状态，只用最后发出的那个（createLatestGate）；quiet 问不到就保留原画面。有结果就叫 onChange。
 *   act(action)：暂停／继续／作废；ai(on)：AI 开关（送出前念「正在更新…」）。都先作废在路上的查询，
 *     再照 tngRefreshAfterAction 一般或安静地再问一次；回 autoCall 的结果（失败说明由画面弹）。
 *   st()：最新状态；dispose()：关页，之后的结果都不再通知。
 */
export function createTngController(deps, { announce = () => {}, onChange = () => {} } = {}) {
  let st = null;
  let disposed = false;
  const gate = createLatestGate();

  async function refresh({ quiet = false } = {}) {
    if (disposed) return;
    const my = gate.begin();
    const s = await loadStatus(deps);
    if (disposed || !gate.isLatest(my)) return;
    if (s.ok) st = s.st;
    else if (!quiet || !st || st.state === 'error') st = { state: 'error', message: s.message };
    onChange();
  }

  async function afterAction(r) {
    await refresh({ quiet: tngRefreshAfterAction(r) === 'quiet' });
    return r;
  }

  async function act(action) {
    gate.invalidate();
    return afterAction(await simpleAction(deps, action));
  }

  async function ai(on) {
    gate.invalidate();
    announce(N.aiUpdating); // 审核 Minor 7：开关画面要等回应才变，先让读屏知道在处理
    return afterAction(await setAi(deps, on));
  }

  return { refresh, act, ai, st: () => st, dispose: () => { disposed = true; } };
}
