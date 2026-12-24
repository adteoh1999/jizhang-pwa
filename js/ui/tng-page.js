// TNG 自动记账子画面（Task 10，试用期只有站主看得到）：设置 › 管理 ›「TNG 自动记账」。
// 开启（产生密钥，只显示这一次）、看状态、测试说明、暂停／继续、作废密钥、「认不出的交给 AI」开关。
// 跟服务器说话的部分（autoCall、loadStatus、keyAction、setAi、simpleAction）与画面文字（tngView、tngWhen）
// 是纯函数或只靠注入的 fetch，测试直接叫；画面（openTngPage）只做接线，照邀请码页、关键词页的导航推入。
// 密钥只放在 openTngPage 里的一个变数：不写进 console、localStorage、IndexedDB、网址；关页就丢。
import { h } from './dom.js';
import { icon } from './icons.js';
import { pushLayer } from './nav.js';
import { confirmDialog, messageDialog, busyOverlay, trapFocus } from './dialogs.js';
import { announce } from './announce.js';
import { openInfoPage } from './info-page.js';
import { pageBar, focusPageStart } from './page-bar.js';
import { callAutoKey } from '../auto-api.js';
import { getValidSession } from '../auth.js';
import { readOwnerFlag } from '../owner-check.js';
import { readTgStatus, refreshTgStatus } from '../tg-status.js';

export const TNG_COPY = Object.freeze({
  title: 'TNG 自动记账',
  back: '设置',
  // ---- 用户 2026-12-01 夜定稿（Global Constraints，逐字；改字要先问用户）；用户 12-14 答 3a：「RM1,000」→「RM 1,000」----
  offIntro: '用 TNG 付完钱，账会自己记好，bot 也会跟你说一声记了什么；RM 1,000 以上、同一天你已经自己记过一样金额的、或别人转钱给你，会先问你。iPhone 的快捷指令只会把 TNG 通知里有 RM 的那句、通知时间和来自哪个 App 传给记账服务器，服务器不会留着原文。要 iOS 27 以上，也要先连好 Telegram。',
  trial: '试用这段时间，你的通知原文会先留 14 天，拿来改进辨认，之后就删掉。',
  // aiConsent：用户 2026-12-03 改定（AI 不再选分类、不再收到分类名称；并进 v4.0）
  aiConsent: '有的 TNG 通知认不出来，就会把那整句通知交给 AI 服务商帮忙看，服务商一般最多存 30 天。24 小时内最多 10 次，也算进你 24 小时 30 次的 AI 次数里（bot、AI 记账合起来算）。',
  // ---- 状态句（用户 2026-12-02 看过定稿，逐字）----
  loading: '正在载入…',
  keyOnce: '这是你的密钥，只会显示这一次。',
  // 三步说明：用户 2026-12-02 照真画面逐字定稿（设计 §5.10；内层引号用「」）
  steps: Object.freeze([
    '① 把密钥贴进快捷指令「TNG 记账」最上面的「文本」那格。',
    '② 打开「TNG 记账」→ 右上「编辑」→ 按下面的 ▶。出现「允许」时选「允许」，看到「✅ 连上了」就好。',
    '③ 第一格「的通知时」旁边的 > 里打开「自动化」；再到 ⓘ ›「隐私」打开「锁定时允许运行」。',
  ]),
  keyGone: '密钥只会显示一次。如果还没贴进快捷指令，按［重新产生密钥］。',
  lost: '新密钥可能已经产生了，但没传到这里。按［重新产生密钥］，再把新的贴进快捷指令。',
  waiting: '连上了，等第一则 TNG 通知进来。',
  reminder: '不用了的话，记得也到快捷指令把自动化关掉。iPhone 偶尔会漏掉通知，发现漏了就截图传给 bot。',
  noTg: '还没连接 Telegram，连好后会自动恢复。',
  // 用户自己按的、不认得原因的暂停都用这句；用户 12-14 答 3b：钥匙共用，两页都写「TNG、Apple Pay」（Apple Pay 页暂停时也用这句；句号是照这页其他句子补的）
  paused: '暂停中，TNG、Apple Pay 付款都不会自动记。',
  pausedBlocked: '你把 bot 封锁了，到 Telegram 解除封锁，再回来按［继续］。',
  seen: (when) => `最近收到通知：${when}`,
  recorded: (when) => `最近一次自动记：${when}`,
  // 四个数字对上 SQL 的 received／recorded／asked／dropped（整体审核 I-1：先问的也要看得到，加起来才对得上）。
  // 第一批 Task 5：svc_auto_key_status 不分来源，Apple Pay（钱包）的通知也算进去 → 写明「含 Apple Pay」（用户 12-13 要求，12-14 答第一批问题第 2 题定稿）
  today: (received, recorded, asked, dropped) => `今天收到 ${received} 则（含 Apple Pay）、记了 ${recorded} 笔、先问 ${asked} 则、略过 ${dropped} 则`,
  unsupported: (n) => `有 ${n} 则通知认不出是不是 TNG 的，没处理。`,
  unnotified: (n) => `有 ${n} 笔记好了，但 bot 没通知到你，可以到账单看。`,
  never: '还没有',
  aiTitle: '认不出的交给 AI？',
  aiAgree: '同意',
  aiUpdating: '正在更新…',
  regenTitle: '重新产生密钥？',
  regenConfirm: '重新产生后，快捷指令里的旧密钥马上就不能用了，要把新的贴进去。',
  regenButton: '重新产生',
  cancel: '取消',
  aiNote: '作废密钥会一起取消 AI 同意，重新开启后要再同意一次。',
  revokeTitle: '作废密钥？',
  revokeConfirm: '作废后快捷指令就不能用了，要重新开启才能再用。',
  revokeButton: '作废',
  revoked: '已作废',
  copied: '已拷贝',
  copyFail: '拷贝不了，长按密钥自己拷贝。',
  creating: '正在产生密钥…',
  keyFailTitle: '没能产生密钥',
  failTitle: '没能完成',
  net: '暂时连不上，请稍后再试',
  relogin: '登录已过期，请先在「个人」页「同步」那一列重新登录。', // 第 6 件附录 A（同步列搬到个人页）
  switched: '账号已更换，请重新整理。',
});
const T = TNG_COPY;

/** 按钮 id → 文字（tngView 回传的 buttons 用 id）。 */
export const TNG_BUTTONS = Object.freeze({
  enable: '开启',
  'tg-connect': '先连接 Telegram',
  'tg-help': '打开说明',
  copy: '拷贝密钥',
  regen: '重新产生密钥',
  pause: '暂停',
  resume: '继续',
  revoke: '作废密钥',
  ai: '认不出的交给 AI',
  retry: '重试',
});

// auto-key 的 state（supabase/functions/auto-key/index.ts akState）
const STATES = ['off', 'tg', 'paused', 'setup', 'waiting', 'on'];

// ======================= 纯函数 =======================

const pad2 = (n) => String(n).padStart(2, '0');
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * 时间显示（装置本地时间）：null／坏字串 →「还没有」；同一天 →「今天 20:15」；前一天 →「昨天 20:15」；
 * 其他 →「12 月 1 日 20:15」（不同年份前面加「2025 年 」；数字和年月日之间有空格，跟邀请码页一样，用户 2026-12-02）。
 */
export function tngWhen(iso, now = new Date()) {
  if (typeof iso !== 'string' || iso === '') return T.never;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return T.never;
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (sameDay(d, now)) return `今天 ${hm}`;
  if (sameDay(d, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return `昨天 ${hm}`;
  const md = `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return d.getFullYear() === now.getFullYear() ? `${md} ${hm}` : `${d.getFullYear()} 年 ${md} ${hm}`;
}

const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
const pausedLine = (p) => (p === 'tg_blocked' ? T.pausedBlocked : T.paused);

/**
 * 画面要显示什么（纯函数）→ { state, lines, buttons[, ai] }。buttons 是 TNG_BUTTONS 的 id。
 * st：auto-key status 的回传（null＝载入中；{state:'error', message}＝问不到）。
 * key：这次 create／reset 拿到的密钥（只决定显不显示密钥区，lines 里不放密钥）。
 * lost：create／reset 没拿到回应而状态不是 off（可能已经换了密钥，要用户重新产生）。
 * tgLinked：只给未开启页用（有钥匙时以服务器的 state 'tg' 为准）；null＝还不知道，先让他开启。
 */
export function tngView(st, { owner = false, tgLinked = null, key = null, lost = false, now = new Date() } = {}) {
  if (!st) return { state: 'loading', lines: [T.loading], buttons: [] };
  if (st.state === 'error' || !STATES.includes(st.state)) {
    const msg = st.state === 'error' && typeof st.message === 'string' && st.message ? st.message : T.net;
    return { state: 'error', lines: [msg], buttons: ['retry'] };
  }
  if (st.state === 'off') {
    return { state: 'off', lines: owner ? [T.offIntro, T.trial] : [T.offIntro], buttons: [tgLinked === false ? 'tg-connect' : 'enable'] };
  }
  // 以下都有钥匙
  if (lost) return { state: st.state, lines: [T.lost], buttons: ['regen', 'revoke'] };
  const t = st.today && typeof st.today === 'object' ? st.today : {};
  // 来源不认识（认不出是不是 TNG 的通知）：setup、waiting、on 都显示（整体审核 I-2：第一次接通失败也看得到原因）
  const unsupported = count(t.unsupported) > 0 ? [T.unsupported(count(t.unsupported))] : [];
  // 手上有新密钥：设定中、没连 Telegram、暂停中，或还没测过（tested_at 是 null；reset 后服务器可能因为旧的 seen_at
  // 说 on，第 2 轮）→ 显示密钥＋三步，让用户一定拷贝得到
  if (key && (st.state === 'setup' || st.state === 'tg' || st.state === 'paused' || !st.tested_at)) {
    const lines = [T.keyOnce, ...T.steps];
    const buttons = ['copy'];
    if (st.state !== 'tg' && st.state !== 'paused') lines.push(...unsupported);
    if (st.state === 'tg') { lines.push(T.noTg); buttons.push('tg-help'); }
    if (st.state === 'paused') { lines.push(pausedLine(st.paused)); buttons.push('resume'); }
    buttons.push('revoke');
    return { state: 'setup', lines, buttons };
  }
  // 有密钥的画面都有［重新产生密钥］，紧接在［作废密钥］前面（用户 2026-12-02；按下先确认，见 tngRegenConfirm）
  switch (st.state) {
    case 'tg': return { state: 'tg', lines: [T.noTg], buttons: ['tg-help', 'regen', 'revoke'] };
    case 'paused': return { state: 'paused', lines: [pausedLine(st.paused)], buttons: ['resume', 'regen', 'revoke'] };
    case 'setup': return { state: 'setup', lines: [T.keyGone, ...T.steps, ...unsupported], buttons: ['regen', 'revoke'] };
    case 'waiting': return { state: 'waiting', lines: [T.waiting, ...unsupported, T.reminder], buttons: ['regen', 'revoke'] };
    default: {
      const lines = [
        T.seen(tngWhen(st.seen_at, now)),
        T.recorded(tngWhen(st.recorded_at, now)),
        T.today(count(t.received), count(t.recorded), count(t.asked), count(t.dropped)),
        ...unsupported,
      ];
      if (count(t.unnotified) > 0) lines.push(T.unnotified(count(t.unnotified)));
      lines.push(T.reminder);
      const ai = !!(st.ai_ok && typeof st.ai_ok === 'object' && st.ai_ok.tng === true);
      return { state: 'on', lines, buttons: ['ai', 'pause', 'regen', 'revoke'], ai };
    }
  }
}

/**
 * 按钮分组（纯函数；画面照这个由上往下画）：primary 大按钮 →（AI 开关另外画）→ rows 一般列 →
 * key 密钥那组：［重新产生密钥］第一列（一般列，不是红字）、［作废密钥］（红字）在它下面（用户 2026-12-02）。
 * 顺序照这里固定的排法，不照 buttons 的顺序；copy、ai 另外画，不在这里。
 */
export function tngButtonGroups(buttons) {
  const pick = (ids) => ids.filter((id) => buttons.includes(id));
  return {
    primary: pick(['enable', 'tg-connect', 'retry']),
    rows: pick(['tg-help', 'pause', 'resume']),
    key: pick(['regen', 'revoke']),
  };
}

/**
 * AI 开关要不要「滑过去」（纯函数；Task 19 ⑮）：前后两个画面都有开关、而且开关的值变了 → 回旧值（'true'／'false'），
 * render 重画后先设回旧值、读一次版面、再设新值，圆钮的过渡才播得出来；第一次画、前一个或下一个画面没有开关、值没变 → null。
 */
export function tngSwitchFrom(prev, next) {
  const has = (v) => !!v && Array.isArray(v.buttons) && v.buttons.includes('ai');
  if (!has(prev) || !has(next) || !!prev.ai === !!next.ai) return null;
  return prev.ai ? 'true' : 'false';
}

export const TNG_POLL_MS = 5000;
export const TNG_POLL_MAX_MS = 3 * 60 * 1000;
export const TNG_STATUS_AFTER_FAIL_MS = 5000; // create／reset 失败后马上问的 status 逾时

/**
 * 要不要再问一次状态（纯函数）：页面看得到、离开始不到 3 分钟、不是 lost（要用户先重新产生），而且
 * 设定中，或手上有新密钥（key）而还没测过（tested_at 是 null；reset 后服务器可能因为旧的 seen_at 说 on，第 2 轮）。
 */
export function tngShouldPoll(st, { hidden = false, elapsedMs = 0, lost = false, key = false } = {}) {
  if (!st || hidden || lost || elapsedMs > TNG_POLL_MAX_MS) return false;
  return st.state === 'setup' || (!!key && !st.tested_at && (st.state === 'on' || st.state === 'waiting'));
}

/**
 * 只用最新一次的结果：begin() 拿号码、isLatest(号码) 看是不是最新；invalidate() 让之前拿的号码全部作废
 *（按了动作时叫：在路上的背景查询晚到，不能把刚拿到的密钥或新状态盖回旧的）。
 */
export function createLatestGate() {
  let n = 0;
  return { begin: () => { n += 1; return n; }, invalidate: () => { n += 1; }, isLatest: (k) => k === n };
}

// ======================= 跟服务器说话（不碰画面） =======================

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
  if (!isOnline()) return fail('offline', T.net);
  let token = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let got;
    try {
      got = await getSession(token);
    } catch {
      return fail('offline', T.net);
    }
    if (!got || got.invalid) return fail('relogin', T.relogin);
    if (!got.session) return fail('offline', T.net);
    if (got.session.user_id !== userId) return fail('switched', T.switched);
    token = got.session.access_token;
    const r = await callAutoKey(fetchFn, token, action, args, timeoutMs === undefined ? {} : { timeoutMs });
    if (r.status >= 200 && r.status < 300) return r.body ? { ok: true, data: r.body } : fail('net', T.net);
    if (r.status === 401) continue;
    if (r.status === 409) return { ok: false, reason: 'conflict', code: r.body && typeof r.body.code === 'string' ? r.body.code : null, message: T.net };
    if (r.status === 429) return fail('limited', r.body && LIMIT_MESSAGES.includes(r.body.error) ? r.body.error : T.net);
    if (r.status === 0 || r.status >= 500) return fail('net', T.net);
    return fail('error', T.net);
  }
  return fail('relogin', T.relogin);
}

/** 问状态：{ok:true, st} 或 {ok:false, reason, message}；state 不认得当 net。 */
export async function loadStatus(deps, opts = {}) {
  const r = await autoCall(deps, 'status', {}, opts);
  if (!r.ok) return fail(r.reason, r.message);
  return STATES.includes(r.data.state) ? { ok: true, st: r.data } : fail('net', T.net);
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
  if (maybe && st.state === 'off') message = T.net;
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
 * 成功 → 'normal'（问不到就显示错误页，不假装成功）；失败 → 'quiet'（问不到就保留原画面——
 * 画面上可能正显示只出现一次的密钥，不能换成错误页）。
 */
export const tngRefreshAfterAction = (r) => (r && r.ok ? 'normal' : 'quiet');

/**
 * ［重新产生密钥］要不要先确认（纯函数，审核 Minor 4）：有密钥的画面（setup、waiting、on、paused、tg）都要
 *（旧密钥会马上失效；用户 2026-12-02）；lost 画面不用。
 */
export function tngRegenConfirm(lost) {
  if (lost) return null;
  return { title: T.regenTitle, message: T.regenConfirm, confirmLabel: T.regenButton, cancelLabel: T.cancel, destructive: true };
}

/**
 * TNG 页的状态机（不碰 DOM，审核 Important 2：竞速保护要有 repo 测试）。持有最新状态 st、这次拿到的密钥 key、lost。
 *   refresh({quiet})：问状态，只用最后发出的那个（createLatestGate）；quiet 问不到就保留原画面。有结果就叫 onChange。
 *   keyAction(action)：开启／重新产生；先作废在路上的查询，再套用结果（不叫 onChange：呼叫的人关掉遮罩后自己重画）。
 *   act(action)：暂停／继续／作废；ai(on)：AI 开关（送出前念「正在更新…」）。都先作废在路上的查询，
 *     再照 tngRefreshAfterAction 一般或安静地再问一次；回 autoCall 的结果（失败说明由画面弹）。
 *   view({owner, tgLinked, now})：tngView 的结果；snapshot()：{st, key, lost}；inflight()：在路上的查询数；
 *   dispose()：关页——丢掉密钥，之后的结果都不再通知。
 * 密钥只放在这个闭包里：不写进 console、储存、网址。
 */
export function createTngController(deps, { announce = () => {}, onChange = () => {} } = {}) {
  let st = null;
  let key = null;
  let lost = false;
  let inflight = 0;
  let disposed = false;
  const gate = createLatestGate();

  // 收到新状态：没钥匙 → 密钥、lost 都清掉；测试成功过（tested_at 有值）→ 密钥用不到了，lost 也清掉
  //（旧密钥其实还能用，不要叫用户重新产生；Task 10 遗留）。
  // 不看 state（第 2 轮）：SQL 的 reset 只清 last_test_at、不清 last_seen_at，收过通知的人 reset 后马上就是 on
  //（tested_at 是 null），这时新密钥还没贴、还没测，不能收起；lost 也不能清（钥匙可能真的换了）。
  // 状态问不到（error）没有 tested_at：照旧都不动。
  function apply(next) {
    st = next;
    if (st && (st.state === 'off' || st.tested_at)) { key = null; lost = false; }
  }

  async function refresh({ quiet = false } = {}) {
    if (disposed) return;
    const my = gate.begin();
    inflight += 1;
    let s;
    try {
      s = await loadStatus(deps);
    } finally {
      inflight -= 1;
    }
    if (disposed || !gate.isLatest(my)) return;
    if (s.ok) apply(s.st);
    else if (!quiet || !st || st.state === 'error') apply({ state: 'error', message: s.message });
    onChange();
  }

  async function doKey(action) {
    gate.invalidate(); // 按下之前发出的背景查询晚到（例如旧的 off），不能冲掉等一下拿到的密钥
    const r = await keyAction(deps, action);
    if (disposed) return { message: null };
    if (r.key) { key = r.key; lost = false; } else if (r.lost) { key = null; lost = true; }
    apply(r.st);
    return { message: r.message };
  }

  async function afterAction(r) {
    if (!disposed) await refresh({ quiet: tngRefreshAfterAction(r) === 'quiet' });
    return r;
  }

  async function act(action) {
    if (!['pause', 'resume', 'revoke'].includes(action)) throw new Error('只接受 pause／resume／revoke');
    gate.invalidate();
    const r = await simpleAction(deps, action);
    if (r.ok && action === 'revoke' && !disposed) { key = null; lost = false; }
    return afterAction(r);
  }

  async function ai(on) {
    gate.invalidate();
    announce(T.aiUpdating); // 审核 Minor 7：开关画面要等回应才变，先让读屏知道在处理
    return afterAction(await setAi(deps, on));
  }

  return {
    refresh,
    keyAction: doKey,
    act,
    ai,
    view: (opts = {}) => tngView(st, { ...opts, key, lost }),
    snapshot: () => ({ st, key, lost }),
    inflight: () => inflight,
    dispose: () => { disposed = true; key = null; gate.invalidate(); },
  };
}

// ======================= 画面（DOM；Task 11 headless 截图确认） =======================

let seq = 0;

/**
 * openTngPage(store, session, { telegram?, fetchFn?, from? }) → { close }：从设置页推入，返回键「‹ 设置」。
 * telegram：在 Telegram Mini App 里（一定连着 Telegram）。
 * from：返回键的字（打开它的那一页；同 openInfoPage）。第一批 Task 5：从 Apple Pay 页跳过来时写「返回」。
 */
export function openTngPage(store, session, { telegram = false, fetchFn = (url, init) => fetch(url, init), from = T.back } = {}) {
  const opener = document.activeElement;
  const uid = `tngpage-${++seq}`;
  const userId = session ? session.user_id : null;
  let closed = false;
  let owner = false;
  let tgLinked = telegram ? true : null;
  let busy = false;
  let pollStart = Date.now();
  let lastSig = '';
  let view = tngView(null);
  let copyTimer = null;
  // 状态、密钥、竞速保护都在控制器里（有 repo 测试）；这里只管画面
  const ctl = createTngController({ store, fetchFn, userId }, { announce, onChange: () => render() });

  // 顶栏：Telegram 里没有 App 的返回键（pageBar）
  const top = pageBar({ backLabel: from, onBack: () => close(), title: T.title, titleId: `${uid}-title` });
  const body = h('div', { class: 'nav-page-body tng-body' });
  const page = h('div', { class: 'nav-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title` }, top.bar, body);
  trapFocus(page, page);

  const actButton = (id, cls, extra = {}) => h('button', {
    type: 'button', class: cls, 'data-act': id, on: { click: () => onAct(id) }, ...extra,
  }, TNG_BUTTONS[id]);

  function keyBlock(key) {
    // 等宽字、可长按选取（同邀请码）；复制不了时选起来让用户自己拷贝
    const keyText = h('p', { class: 'tng-key', translate: 'no' }, key);
    const hint = h('p', { class: 'tng-key-hint', hidden: true });
    const copyBtn = actButton('copy', 'invite-action pressable');
    copyBtn.addEventListener('click', () => onCopy(copyBtn, keyText, hint));
    return [keyText, h('div', { class: 'invite-actions tng-key-actions' }, copyBtn), hint];
  }

  function render() {
    if (closed) return;
    const { key } = ctl.snapshot();
    const next = ctl.view({ owner, tgLinked, now: new Date() });
    const sig = JSON.stringify([next, !!key]);
    if (sig === lastSig) return;
    const prevState = view.state;
    const slideFrom = tngSwitchFrom(view, next);   // 开关的值变了：记下旧值，重画后让圆钮从旧位置滑过去（Task 19 ⑮）
    lastSig = sig;
    view = next;
    const a = document.activeElement;
    const hadFocus = body.contains(a);
    const act = hadFocus && a.dataset ? a.dataset.act : undefined;

    const paras = view.lines.map((t) => h('p', { class: 'info-para' }, t));
    const card = h('div', { class: 'info-card tng-card', tabindex: '-1' },
      view.buttons.includes('copy') && key ? [paras[0], ...keyBlock(key), ...paras.slice(1)] : paras);
    const has = (id) => view.buttons.includes(id);
    const groups = tngButtonGroups(view.buttons);
    const primary = groups.primary.map((id) => actButton(id, 'info-action tng-primary pressable'));
    const rows = groups.rows.map((id) => {
      const b = actButton(id, 'inset-row is-action');
      if (id === 'tg-help') { // 推入说明页：列尾 chevron
        b.replaceChildren(h('span', { class: 'inset-row-label' }, TNG_BUTTONS[id]),
          h('span', { class: 'inset-row-chevron', 'aria-hidden': 'true' }, icon('chevron-right', 16)));
      }
      return b;
    });
    // 密钥那组：［重新产生密钥］一般列（按下先确认）在上、［作废密钥］红字在下
    const keyRows = groups.key.map((id) => actButton(id, id === 'revoke' ? 'inset-row is-destructive' : 'inset-row is-action'));
    let aiGroup = null;
    if (has('ai')) {
      const noteId = `${uid}-ai-note`;
      const sw = h('button', {
        type: 'button', class: 'inset-row tng-switch-row', role: 'switch', 'aria-checked': view.ai ? 'true' : 'false',
        'aria-describedby': noteId, 'data-act': 'ai', on: { click: () => onAct('ai') },
      }, h('span', { class: 'inset-row-label' }, TNG_BUTTONS.ai), h('span', { class: 'tng-switch', 'aria-hidden': 'true' }));
      aiGroup = h('section', { class: 'settings-section' },
        h('div', { class: 'inset-group' }, sw), h('p', { class: 'settings-footer', id: noteId }, T.aiNote));
    }
    // replaceChildren 会把 null 当成文字「null」：先滤掉
    body.replaceChildren(...[
      card,
      ...primary,
      aiGroup,
      rows.length ? h('section', { class: 'settings-section' }, h('div', { class: 'inset-group' }, rows)) : null,
      keyRows.length ? h('section', { class: 'settings-section' }, h('div', { class: 'inset-group' }, keyRows)) : null,
    ].filter(Boolean));
    // 开关是新画的、没有「前一个样子」，直接画成新值不会动：先设回旧值、读一次版面（浏览器先算好旧位置）、再设新值，圆钮才滑过去。
    // 三步在同一个同步步骤里做完，中间不会画出一帧（Task 19 ⑮；减少动态效果时 CSS 不过渡，直接到位）
    if (slideFrom) {
      const sw = aiGroup.querySelector('[role="switch"]');
      sw.setAttribute('aria-checked', slideFrom);
      void sw.offsetWidth;
      sw.setAttribute('aria-checked', view.ai ? 'true' : 'false');
    }
    if (busy) markBusy(true);
    // 焦点：原本那颗按钮还在就放回去；不在了（例如按了「开启」）→ 放到说明卡，读屏从头念
    if (hadFocus) {
      const again = act ? body.querySelector(`[data-act="${act}"]`) : null;
      (again || card).focus({ preventScroll: true });
    }
    // 状态变了（例如测试成功）：念第一句，不打断（第一次载入不念）
    if (prevState !== 'loading' && prevState !== view.state && !hadFocus) announce(view.lines[0]);
  }

  function markBusy(on) {
    for (const b of body.querySelectorAll('[data-act]')) {
      if (b.dataset.act === 'copy') continue; // 拷贝不跟服务器说话
      if (on) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
    }
  }

  async function run(fn) {
    if (busy || closed) return;
    busy = true;
    markBusy(true);
    try {
      await fn();
    } catch (e) {
      console.warn(`[tng] 出错：${e && e.name ? e.name : '未知'}`);
    } finally {
      busy = false;
      if (!closed) markBusy(false);
    }
  }

  const showFail = (r) => messageDialog({ title: T.failTitle, message: r.message });

  function doKey(action) {
    return run(async () => {
      // 重新产生：旧密钥会马上失效，先确认（lost 画面不用）
      const confirm = action === 'reset' ? tngRegenConfirm(ctl.snapshot().lost) : null;
      if (confirm && !(await confirmDialog(confirm))) return;
      const unblock = busyOverlay(T.creating); // 挡住画面：密钥只回一次，途中不能关页
      let r;
      try {
        r = await ctl.keyAction(action);
      } finally {
        unblock();
      }
      pollStart = Date.now();
      render(); // 遮罩关了才重画：焦点先回到原本的按钮，按钮不在了就移到说明卡
      if (r.message) await messageDialog({ title: T.keyFailTitle, message: r.message });
    });
  }

  function onAct(id) {
    if (closed) return;
    if (id === 'copy') return; // keyBlock 另外接
    if (id === 'tg-connect' || id === 'tg-help') { openInfoPage('telegram', { from: T.title }); return; }
    if (busy) return;
    if (id === 'retry') { run(() => ctl.refresh()); return; }
    if (id === 'enable') { doKey('create'); return; }
    if (id === 'regen') { doKey('reset'); return; }
    if (id === 'pause' || id === 'resume') {
      // 控制器先再问一次状态（失败时安静地问：问不到就保留原画面），再说明失败原因
      run(async () => {
        const r = await ctl.act(id);
        if (!r.ok) await showFail(r);
      });
      return;
    }
    if (id === 'revoke') {
      run(async () => {
        const ok = await confirmDialog({ title: T.revokeTitle, message: T.revokeConfirm, confirmLabel: T.revokeButton, destructive: true });
        if (!ok) return;
        const r = await ctl.act('revoke');
        if (r.ok) announce(T.revoked); else await showFail(r);
      });
      return;
    }
    if (id === 'ai') {
      const on = !view.ai;
      run(async () => {
        // 打开前一定先看同意文字（定稿逐字）；关掉直接关
        if (on && !(await confirmDialog({ title: T.aiTitle, message: T.aiConsent, confirmLabel: T.aiAgree }))) return;
        const r = await ctl.ai(on);
        if (!r.ok && r.reason !== 'conflict') await showFail(r); // 409 none：钥匙不在了，重新整理就会看到
      });
    }
  }

  async function onCopy(btn, keyText, hint) {
    const k = ctl.snapshot().key;
    if (!k || closed) return;
    let ok = false;
    try {
      const cb = globalThis.navigator && globalThis.navigator.clipboard;
      if (cb && typeof cb.writeText === 'function') { await cb.writeText(k); ok = true; }
    } catch {
      ok = false;
    }
    if (closed) return;
    clearTimeout(copyTimer);
    if (ok) {
      btn.textContent = T.copied;
      announce(T.copied);
      copyTimer = setTimeout(() => { btn.textContent = TNG_BUTTONS.copy; }, 2000);
      return;
    }
    // 拷贝不了（Telegram 里、权限被拒）：选起画面上的密钥，让用户长按拷贝
    const sel = globalThis.getSelection && globalThis.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(keyText);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    hint.textContent = T.copyFail;
    hint.hidden = false;
    announce(T.copyFail);
  }

  // 设定中：页面看得到时每 5 秒问一次、最多 3 分钟；从快捷指令 App 回来（看得到了）重新算 3 分钟并马上问一次
  const pollTimer = setInterval(() => {
    if (closed || busy || ctl.inflight() > 0) return;
    const { st, lost, key } = ctl.snapshot();
    if (tngShouldPoll(st, { hidden: document.hidden, elapsedMs: Date.now() - pollStart, lost, key: !!key })) ctl.refresh({ quiet: true });
  }, TNG_POLL_MS);
  const onVisible = () => {
    if (closed || document.hidden) return;
    pollStart = Date.now();
    if (!busy) ctl.refresh({ quiet: true });
  };
  document.addEventListener('visibilitychange', onVisible);

  const handle = pushLayer({
    element: page,
    onClose: () => {
      closed = true;
      ctl.dispose(); // 密钥丢掉
      clearInterval(pollTimer);
      clearTimeout(copyTimer);
      document.removeEventListener('visibilitychange', onVisible);
      page.classList.remove('is-visible');
      const remove = () => page.remove();
      page.addEventListener('transitionend', (e) => { if (e.target === page) remove(); });
      setTimeout(remove, 450); // 后备
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
    },
  });
  function close() { handle.close(); }

  render();
  document.body.append(page);
  focusPageStart(top);
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) page.classList.add('is-visible'); }));

  // 先读本机的站主快取与 Telegram 状态（快），再问服务器
  (async () => {
    try {
      owner = await readOwnerFlag(store, userId);
    } catch {
      owner = false;
    }
    if (!telegram) {
      try {
        const v = await readTgStatus(store, userId);
        if (v) tgLinked = v.linked;
      } catch { /* 不知道就先让他开启 */ }
      refreshTgStatus(store, { fetchFn, userId })
        .then((v) => { if (v && !closed) { tgLinked = v.linked; render(); } })
        .catch(() => {});
    }
    await ctl.refresh();
  })().catch((e) => console.warn(`[tng] 载入出错：${e && e.name ? e.name : '未知'}`));

  return { close };
}
