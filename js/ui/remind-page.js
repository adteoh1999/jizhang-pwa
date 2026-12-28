// 第二批 Task 7：卡包到期提醒子页面（设置 ›「提醒」›「卡包到期提醒」）；v5.1「付款通知」同一页两用（topic），两页的选择分开存。两区：
//   「发到哪里」：三个选项 Telegram／这个 App／两个都要（选择跟着账号走：Telegram 小程序里也能选），选了马上叫 push-sub set-channel；
//     下面「发一则测试通知」（v4.9）：选哪边就测哪边，两个都要就两边都发；两边都发不了（这台没开、没连 Telegram）就不放按钮；
//   「这台手机」：开启这台手机的通知（只有主屏幕 App 有）、已开时「关掉这台手机的通知」。
// - 画什么由纯函数 remindView 决定；画面只做接线。骨架照 appearance-page.js：pageBar、nav-page、radiogroup／radio 打勾。
// - 页开着时，结果提示写在那一区下面的状态字（p.remind-msg）＋读屏朗读（announce）：子页面盖住 toast（app.css .toast z-index 80 <
//   .nav-page 100；toast.js 有浮层就 inert），所以页开着不用 toast（主控 12-14 裁定）。一次只一句，下一个动作开始时清掉；
//   排在那一区说明小字前面、主要文字色，出来时捲到看得到（审核修正 1）。
// - 页已经关了才做完（第二批 Task 14，用户 12-15 下午答 P1）：改用底部提示条说结果（toastClosed → toast.js showToastLater：
//   等浮层都关、等现在的提示条收起才出；成功 4 秒、失败 8 秒）；关着时不重读 status、不念（提示条自己是 role="status"）。
//   这页之后又开过的话，成功那三句不说（修正 1 I-2）。
// - 页面开着时从 iPhone 设置回来（visibilitychange → visible）就重读 status（审核修正 5）。这次是「安静重读」（Task 9 修正 2）：
//   不先切成读取中、画面不动；读成功才换成新状态，读失败保留原来的画面（原本就是读取中／读不到的照常换成读不到）。
// - 「这台手机」那区写的是环境那句（needHome、unsupported、denied）时，读取中、读不到在「发到哪里」下面写一行（同状态字的样子）
//   ＋读屏念（Task 9 修正 1）；主屏幕 App 本来由「这台手机」那区写，不两处都写。
// - 同时只做一件事（存选项、开启、测试、关掉）：做的时候选项与按钮都停用（aria-disabled，焦点不会被丢掉），按了不做事。
//   开启最坏约 63 秒、关掉约 27 秒（Task 6 复审建议 2），按钮写「正在开启…」「正在关闭…」。
// - 叫 push-sub 照 auto-control.js 的 autoCall：离线先挡 → getValidSession（等锁最多 3 秒）核对账号 → 叫 → 401 换新一次再叫 →
//   还是 401 或登录失效 → relogin；换了账号 → switched。
// - 开页马上开始等注册（regPromise＝pushReady 回的那个 promise，Task 6 复审建议 1：开启时原样传给 pushEnable，不另外包）。
// - 不记日志（订阅网址、token 都不能进日志）。import 时不碰 document／window（只在函数里用）。
import { h } from './dom.js';
import { icon } from './icons.js';
import { pushLayer } from './nav.js';
import { showToastLater } from './toast.js';
import { trapFocus } from './dialogs.js';
import { announce } from './announce.js';
import { pageBar, focusPageStart } from './page-bar.js';
import { getValidSession } from '../auth.js';
import { VAPID_PUBLIC_KEY } from '../config.js';
import {
  pushEnv, pushPermission, pushReady, pushGetReg, pushLocalSub, callPushSub, pushEnable, pushDisable,
} from '../push.js';

// 画面文字（简报 REMIND_TEXT；草稿用户 12-14 答「全部照用」）。
// relogin、switched：照抄 auto-control.js 的 AUTO_NET（已定稿的两句，主控裁定不另外写）
export const REMIND_TEXT = Object.freeze({
  section: '提醒',
  row: '卡包到期提醒',
  title: '卡包到期提醒',
  back: '设置',
  groupTitle: '发到哪里',
  telegram: 'Telegram',
  app: '这个 App',
  both: '两个都要',
  needTg: '先连 Telegram',
  deviceTitle: '这台手机',
  enable: '开启这台手机的通知',
  enabling: '正在开启…',
  disabling: '正在关闭…',
  on: '这台手机：通知已开',
  test: '发一则测试通知',
  off: '关掉这台手机的通知',
  note: '只有从主屏幕打开的记账 App 收得到。换手机、删掉图标重加，要再开一次。',
  onNote: '手机关机、或在 iPhone 设置里关掉通知，就收不到。',
  offBoth: '关掉的话，付款通知在这台手机也会一起停。', // v5.1：一台手机只有一个订阅；只给有「付款通知」的人看（hasPay）
  needHome: '要从主屏幕的记账 App 打开才能开通知',
  denied: '通知被关掉了，到 iPhone 设置 › 记账 打开',
  unsupported: '这台手机收不到 App 通知（要 iOS 16.4 以上）。',
  loadFail: '暂时连不上，稍后再试。',
  saveFail: '没存到，稍后再试。',
  noKey: '暂时开不了，稍后再试。',
  testSent: '测试通知发出去了。几秒内没收到，看看 iPhone 设置里通知有没有开。',
  // v4.9：选哪边测哪边（用户 12-23 逐字定）。要从主屏幕打开才测得到手机的地方（Telegram、Safari 分页）用 testHomeOff／testHomeOn：
  // 程式不知道主屏幕的 App 是哪一台，只知道有几台开了通知
  testTg: '测试通知发出去了，去 Telegram 看。',
  testBoth: '两边都发出去了，看看这台手机和 Telegram。',
  testNoDevice: 'Telegram 发出去了。这台手机还没开通知，所以没有发。',
  testHomeOff: 'Telegram 发出去了。主屏幕的记账 App 还没开通知，所以没有发。',
  testHomeOn: 'Telegram 发出去了。手机通知要打开主屏幕的记账 App 来测。',
  testNoApp: 'Telegram 发出去了，这台手机没发出去，稍后再试。',
  testNoTg: '这台手机发出去了，Telegram 没发出去，稍后再试。',
  limited: '测试太多次了，一小时后再试。',
  testFail: '测试通知没发出去，稍后再试。',
  testGone: '这台手机的通知失效了，再开一次就好。',
  appInTg: '主屏幕的记账 App',
  noDevice: '还没有手机开通知，App 收不到提醒。',
  pick: '还没选发到哪里，选一个才会提醒你。', // 在「付款通知」那页开了手机、这边还没选（v5.1）
  loading: '正在读取…',
  relogin: '登录已过期，请先在「个人」页「同步」那一列重新登录。',
  switched: '账号已更换，请重新整理。',
  // 第二批 Task 14：页关了才做完的提示条（草稿，做完一起问用户）。其他结果照页上那句
  picked: '卡包到期提醒改好了。',
  enabled: '这台手机的通知开好了。',
  disabled: '这台手机的通知关掉了。',
});
/** 「付款通知」那页（v5.1）：只有这五句不一样。 */
export const PAY_TEXT = Object.freeze({
  ...REMIND_TEXT, row: '付款通知', title: '付款通知', noDevice: '还没有手机开通知，App 收不到付款通知。', picked: '付款通知改好了。',
  offBoth: '关掉的话，卡包到期提醒在这台手机也会一起停。',
});

const REMIND_CHANNELS = ['telegram', 'app', 'both'];
const REMIND_DEVICES = ['mine', 'other', 'none'];
const REMIND_TOPIC = 'card_remind';
const REMIND_TEST_MS = 25_000;   // 测试通知：push-sub 那边最坏约 20 秒
const REMIND_LOCK_MS = 3000;     // getValidSession 等锁（不带会无限等）
const REMIND_LOCAL_MS = 1000;    // 410 时取消本机订阅
const REMIND_FAIL_TOAST_MS = 8000; // 关页后才做完、失败的提示条（登录过期那句很长；app.js 第一次用 Telegram 进入那条也是 8 秒）
const STEP = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

// 开页序号：每开一次这页 +1（也拿来做元素 id）。关页后才做完的成功那句，轮到要出时拿来比（修正 1 I-2）
let seq = 0;
const lastOpen = {}; // 「发到哪里」那句分开记：卡包和付款通知是两页，开另一页看不到这页改了什么（v5.1）

// 关页专用（第二批 Task 14）：页已经关了才做完 → 用底部提示条说结果。交给 toast.js 的 showToastLater（修正 1 I-1）：
// 等浮层都关了才出（提示条有浮层时是 inert、又被子页面盖住；关页后马上又开了别的页，直接出会压在底下，方案审核必须改 4），
// 再等现在没有提示条（不取代别处删一笔的「撤销」）。代价：在别页待很久，回来才看到。成功用提示条预设的 4 秒；失败（fail）8 秒。
// openSeq（修正 1 I-2）：成功那三句（picked、enabled、disabled）带开这页时的序号；轮到要出时这页之后又开过（序号变了）就丢掉——
// 新开的那页可能已经改过（例如旧的「开好了」在新页按了关掉之后才冒出来）。失败的照出（那件事还是没做成）
function toastClosed(text, { fail = false, openSeq = null, topic = null } = {}) {
  showToastLater(text, {
    ...(fail ? { duration: REMIND_FAIL_TOAST_MS } : {}),
    ...(openSeq === null ? {} : { skipIf: () => (topic ? lastOpen[topic] : seq) !== openSeq }),
  });
}

// push-sub status 回的 { channel, tg, device, subs } 格式对不对（同服务器 psStatusOk）
function statusOk(s) {
  return isObj(s) && (s.channel === null || REMIND_CHANNELS.includes(s.channel)) && typeof s.tg === 'boolean'
    && REMIND_DEVICES.includes(s.device) && Number.isInteger(s.subs) && s.subs >= 0;
}

/**
 * 决定画什么（纯函数）。输入 { env, permission, status, local, regReady }：
 *   env：pushEnv 的结果；permission：pushPermission 的结果；status：{ channel, tg, device, subs }｜'loading'｜'fail'；
 *   local：本机有订阅；regReady：开页时的 regPromise 已经有结果（不管是注册还是 null）。
 * 回 { checked, disabled, note, device, test }：
 *   status 不是物件（读取中、读不到）→ 三个都停用、都不勾；
 *   checked：channel 有值就勾它（Telegram 解除连接后存的 telegram／both 也照勾）；channel null → 有 Telegram 勾 telegram、没有都不勾；
 *   disabled：没 Telegram → telegram、both；note：勾 app／both 而且 subs 是 0 → 'noDevice'；都没勾、但有手机开了 → 'pick'；
 *   device 照顺序第一个成立的（复审 S5）：① env telegram／browser → needHome，env 其他不是 ok → unsupported
 *   ② 权限 denied → denied ③ 读取中 → loading、读不到 → fail ④ device mine＋本机有订阅＋权限 granted → on
 *   ⑤ 注册还没好 → loading ⑥ 其他 → enable。
 *   test：按「发一则测试通知」发到哪几边 { app, tg }——照勾的那项，App 要这台已开、Telegram 要有连；两边都不行（含读取中、读不到）是 null。
 */
export function remindView({ env, permission, status, local = false, regReady = false } = {}) {
  const s = isObj(status) ? status : null;
  let checked = null;
  let disabled = [...REMIND_CHANNELS];
  let note = null;
  if (s) {
    if (REMIND_CHANNELS.includes(s.channel)) checked = s.channel;
    else if (s.tg) checked = 'telegram';
    disabled = s.tg ? [] : ['telegram', 'both'];
    if ((checked === 'app' || checked === 'both') && s.subs === 0) note = 'noDevice';
    else if (!checked && s.subs > 0) note = 'pick';
  }
  let device;
  if (env === 'telegram' || env === 'browser') device = 'needHome';
  else if (env !== 'ok') device = 'unsupported';
  else if (permission === 'denied') device = 'denied';
  else if (!s) device = status === 'loading' ? 'loading' : 'fail';
  else if (s.device === 'mine' && local && permission === 'granted') device = 'on';
  else if (!regReady) device = 'loading';
  else device = 'enable';
  const test = { app: device === 'on' && (checked === 'app' || checked === 'both'), tg: !!s && s.tg && (checked === 'telegram' || checked === 'both') };
  return { checked, disabled, note, device, test: test.app || test.tg ? test : null };
}

// 跑 run()，最多等 ms；逾时、丢错都当做完（410 时取消本机订阅用）。计时器一定清掉
function remindWithin(run, ms) {
  return new Promise((resolve) => {
    let timer = null;
    const end = () => { clearTimeout(timer); resolve(); };
    timer = setTimeout(end, ms);
    new Promise((r) => r(run())).then(end, end);
  });
}

/**
 * 叫 push-sub（照 auto-control.js autoCall）：离线先挡（不送）→ 拿 session（等锁最多 3 秒；核对是不是开页的那个人）→ 叫 →
 * 401 用 failedToken 换新一次再叫。回 { reason: 'relogin'｜'switched' } 或 callPushSub 的 { status, body }
 * （离线、拿不到 session 当 { status: 0, body: null }）。不会 reject。
 */
async function remindCall({ store, fetchFn, userId, win }, action, args = {}, opts = {}) {
  let online = true;
  try { online = !(win.navigator && win.navigator.onLine === false); } catch { online = true; }
  if (!online) return { status: 0, body: null };
  let token = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let got;
    try {
      got = await getValidSession(store, fetchFn, { failedToken: token, waitMs: REMIND_LOCK_MS });
    } catch {
      return { status: 0, body: null };
    }
    if (!got || got.invalid) return { reason: 'relogin' };
    if (!got.session) return { status: 0, body: null };
    if (got.session.user_id !== userId) return { reason: 'switched' };
    token = got.session.access_token;
    const r = await callPushSub(fetchFn, token, action, args, opts);
    if (r.status !== 401) return r;
  }
  return { reason: 'relogin' };
}

// 付款通知：旧的 push-sub 不认得 topic，会回卡包的选择 → 当读不到
const remindGot = (r, topic) => !r.reason && r.status === 200 && statusOk(r.body) && r.body.topic === topic;

/** 「付款通知」现在选哪边（「自动记账」那页用）：{ channel, tg, subs… }，问不到是 null。 */
export async function payChannel(deps) {
  const r = await remindCall(deps, 'status', { topic: 'auto' }, { timeoutMs: 4000 });
  return remindGot(r, 'auto') ? r.body : null;
}

/**
 * 推入卡包到期提醒页（topic 'auto'＝付款通知页）。telegram：在 Telegram 小程序里（「这个 App」那项改叫「主屏幕的记账 App」、这台手机那区只写 needHome）；
 * hasPay：他也收得到付款通知（卡包那页多说一句「会一起停」）；fetchFn：叫服务器用；win：推送相关的全域（预设 globalThis，测试注入假的）；publicKey：VAPID 公钥（预设 config 的，给测试注入）。
 * from：返回键的字；onClosed：关掉时叫。回 { close }。
 */
export function openRemindPage(store, session, { topic = REMIND_TOPIC, from = REMIND_TEXT.back, onClosed = () => {}, hasPay = false, telegram = false, fetchFn, win = globalThis, publicKey = VAPID_PUBLIC_KEY } = {}) {
  const T = topic === REMIND_TOPIC ? REMIND_TEXT : PAY_TEXT;
  const which = topic === REMIND_TOPIC ? {} : { topic }; // 卡包那页的请求照旧不写
  const opener = document.activeElement;
  const uid = `remind-${++seq}`;
  const myOpen = seq; // 这页的开页序号（关页后才做完的成功那句要比，修正 1 I-2）
  lastOpen[topic] = seq;
  const userId = session.user_id;
  const deps = { store, fetchFn, userId, win };
  const env = pushEnv({ telegram: telegram ? true : null, win });
  // 开启／关掉用的 token（计划 Task 6「getToken 的写法」）。session 不是开页的那个人（别的分页换了账号）→ null：
  // 开启 → pushEnable 回 error（不会把这台手机订给别人）；关掉 → 跳过服务器、只取消本机（审核疑虑 2，主控 12-14 裁定）
  const getToken = async () => {
    try {
      const r = await getValidSession(store, fetchFn, { waitMs: REMIND_LOCK_MS });
      return r && r.session && r.session.user_id === userId ? r.session.access_token : null;
    } catch {
      return null;
    }
  };

  let closed = false;
  let status = 'loading';
  let failText = T.loadFail;
  let reg = null;          // 取到的注册（关掉用）
  let sub = null;          // 本机订阅（测试通知用它的网址；410 时取消它）
  let local = false;
  let regReady = false;
  let busy = null;         // 正在做的事：'channel'｜'enable'｜'disable'｜'test'｜null
  let msg = null;          // 状态字：{ where: 'group'｜'test'｜'device', text }｜null
  let scrollMsg = false;   // say() 之后第一次画出状态字时捲到看得到
  let loadSeq = 0;
  let lastDevice = '';     // 这台手机那区上次画的是什么（状态、忙碌、读不到的那句）
  let deviceNotes = [];    // 这台手机那区下面的小字
  let lastState = null;    // 「发到哪里」下面上次说的读取中／读不到那句（换了才念）

  const top = pageBar({ backLabel: from, onBack: () => close(), title: T.title, titleId: `${uid}-title` });

  // ---- 发到哪里：一组 radiogroup、三列 radio（打勾写法照外观页）----
  const groupHeadId = `${uid}-group`;
  const optLabel = (ch) => (ch === 'app' && telegram ? T.appInTg : T[ch]);
  const checks = REMIND_CHANNELS.map(() => h('span', { class: 'appearance-check', 'aria-hidden': 'true' }));
  const rows = REMIND_CHANNELS.map((ch) => h('button', {
    type: 'button', class: 'inset-row appearance-option', role: 'radio', on: { click: () => onPick(ch) },
  }));
  const group = h('div', { class: 'inset-group', role: 'radiogroup', 'aria-labelledby': groupHeadId }, rows);
  group.addEventListener('keydown', (e) => {
    const step = STEP[e.key];
    const at = rows.indexOf(e.target);
    if (!step || at === -1) return;
    e.preventDefault();
    if (e.repeat || busy) return; // 按住不放不要一直存；在存的时候不动
    const v = view();
    for (let k = 1; k < rows.length; k += 1) {
      const i = (((at + step * k) % rows.length) + rows.length) % rows.length;
      if (!v.disabled.includes(REMIND_CHANNELS[i])) {
        rows[i].focus();
        onPick(REMIND_CHANNELS[i]);
        return;
      }
    }
  });
  const groupFoot = h('div', { class: 'remind-foot' });
  const testBtn = h('button', { type: 'button', class: 'inset-row is-action', 'data-act': 'test', on: { click: () => onTest() } },
    h('span', { class: 'inset-row-label' }, T.test));
  const testBox = h('div', { class: 'inset-group remind-test' }, testBtn);
  const testFoot = h('div');
  const groupSection = h('section', { class: 'settings-section', 'aria-labelledby': groupHeadId },
    h('h2', { class: 'settings-header', id: groupHeadId }, T.groupTitle), group, groupFoot, testBox, testFoot);

  // ---- 这台手机 ----
  const deviceHeadId = `${uid}-device`;
  const deviceGroup = h('div', { class: 'inset-group' });
  const deviceFoot = h('div', { class: 'remind-foot' });
  const deviceSection = h('section', { class: 'settings-section', 'aria-labelledby': deviceHeadId },
    h('h2', { class: 'settings-header', id: deviceHeadId }, T.deviceTitle), deviceGroup, deviceFoot);

  const body = h('div', { class: 'nav-page-body remind-body' }, groupSection, deviceSection);
  const el = h('div', { class: 'nav-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title` }, top.bar, body);
  trapFocus(el, el);

  const view = () => remindView({ env, permission: pushPermission(win), status, local, regReady });
  const footer = (text, extra = '') => h('p', { class: `settings-footer${extra}` }, text);
  const textRow = (text) => h('div', { class: 'inset-row' }, h('span', { class: 'inset-row-label' }, text));
  const actRow = (name, text, onClick) => h('button', {
    type: 'button', class: 'inset-row is-action', 'data-act': name, 'aria-disabled': busy ? 'true' : null, on: { click: onClick },
  }, h('span', { class: 'inset-row-label' }, text));

  function render() {
    if (closed) return;
    const v = view();
    const noTg = isObj(status) && !status.tg;
    const stop = rows.find((r) => r.getAttribute('tabindex') === '0'); // 重画以前选着的那项
    let first = v.checked ? REMIND_CHANNELS.indexOf(v.checked) : REMIND_CHANNELS.findIndex((c) => !v.disabled.includes(c));
    if (first < 0) first = 0;
    rows.forEach((r, i) => {
      const ch = REMIND_CHANNELS[i];
      const on = v.checked === ch;
      r.setAttribute('aria-checked', String(on));
      r.setAttribute('tabindex', i === first ? '0' : '-1');
      if (busy || v.disabled.includes(ch)) r.setAttribute('aria-disabled', 'true');
      else r.removeAttribute('aria-disabled');
      checks[i].replaceChildren(...(on ? [icon('check', 20)] : []));
      // 右边小字「先连 Telegram」：没连 Telegram 时 Telegram、两个都要那两列才有。
      // 有小字的列加 has-long-detail（app.css 现成的：标签不缩不换行、小字可缩可换行），320 宽大字级时才不会叠字（Step 7 截图）
      const needTg = noTg && ch !== 'app';
      r.classList.toggle('has-long-detail', needTg);
      r.replaceChildren(...[
        h('span', { class: 'inset-row-label' }, optLabel(ch)),
        needTg ? h('span', { class: 'inset-row-detail' }, T.needTg) : null,
        checks[i],
      ].filter(Boolean));
    });
    // 状态字排在那一区说明小字的前面、紧贴那组列（审核 Important 1）；颜色是主要文字色（app.css .remind-body .remind-msg）
    const msgEl = msg ? footer(msg.text, ' remind-msg') : null;
    // 读取中、读不到，而「这台手机」那区写的是环境那句（Telegram、Safari 分页、旧手机、权限被关掉）：三个选项全停用，
    // 在「发到哪里」下面说一行（跟状态字同一种），换了才念（Task 9 修正 1）。noDevice 只在读到时才有，不会同时出现
    const stateText = !isObj(status) && v.device !== 'loading' && v.device !== 'fail'
      ? (status === 'loading' ? T.loading : failText) : null;
    if (stateText !== lastState) {
      lastState = stateText;
      if (stateText) announce(stateText);
    }
    groupFoot.replaceChildren(...[
      msg && msg.where === 'group' ? msgEl : null,
      stateText ? footer(stateText, ' remind-msg') : null,
      v.note ? footer(T[v.note]) : null,
    ].filter(Boolean));
    // 测试按钮：没得测就藏起来（焦点在它上面的话，放到选着的那项）；做事时停用
    if (!v.test && stop && testBox.contains(document.activeElement)) stop.focus({ preventScroll: true });
    testBox.hidden = !v.test;
    if (busy) testBtn.setAttribute('aria-disabled', 'true');
    else testBtn.removeAttribute('aria-disabled');
    testFoot.replaceChildren(...(msg && msg.where === 'test' ? [msgEl] : []));
    renderDevice(v.device, msg && msg.where === 'device' ? msgEl : null);
    // 刚 say() 过：捲到看得到（旧浏览器、测试的假 DOM 没有 scrollIntoView 就不捲）
    if (scrollMsg && msgEl) {
      scrollMsg = false;
      if (typeof msgEl.scrollIntoView === 'function') msgEl.scrollIntoView({ block: 'nearest' });
    }
  }

  // 这台手机那区：状态或忙碌有变才重建（焦点原本在这一区的话放回同一颗按钮；那颗不在了就放这一区第一列，读屏从状态念起）
  function renderDevice(device, msgEl) {
    const sig = JSON.stringify([device, busy, failText]);
    if (sig !== lastDevice) {
      lastDevice = sig;
      const a = document.activeElement;
      const hadFocus = deviceGroup.contains(a);
      const act = hadFocus && a.getAttribute ? a.getAttribute('data-act') : null;
      let lines;
      // 小字：开启 → note；已开 → 先 onNote 再 note（主控裁定 5）；其他状态没有
      if (device === 'enable') {
        lines = [actRow('enable', busy === 'enable' ? T.enabling : T.enable, onEnable)];
        deviceNotes = [T.note];
      } else if (device === 'on') {
        lines = [textRow(T.on), actRow('off', busy === 'disable' ? T.disabling : T.off, onDisable)];
        deviceNotes = [...(topic !== REMIND_TOPIC || hasPay ? [T.offBoth] : []), T.onNote, T.note];
      } else {
        const TEXT = { loading: T.loading, needHome: T.needHome, unsupported: T.unsupported, denied: T.denied, fail: failText };
        lines = [textRow(TEXT[device])];
        deviceNotes = [];
      }
      deviceGroup.replaceChildren(...lines);
      if (hadFocus) {
        const again = act ? deviceGroup.querySelector(`[data-act="${act}"]`) : null;
        const target = again || lines[0];
        if (!again && target.tagName !== 'BUTTON') target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
      }
    }
    deviceFoot.replaceChildren(...[msgEl, ...deviceNotes.map((n) => footer(n))].filter(Boolean));
  }

  // 状态字：新的盖旧的（一次只一句），读屏念
  function say(where, text) {
    if (closed) return;
    msg = { where, text };
    scrollMsg = true;
    announce(text);
  }

  // 说结果（Task 14）：页开着 → 那一区下面的状态字＋读屏（say，照旧）；页已经关了 → 关页专用的提示条（fail＝失败，留 8 秒）
  function tell(where, text, fail = false) {
    if (closed) toastClosed(text, { fail });
    else say(where, text);
  }

  // 读本机订阅与 status（开页、开启成功、测试回 404／410、关掉之后）。只用最新一次的结果。
  // quiet（回前景重读，Task 9 修正 2）：不先切成读取中；重读期间选了一项（status 换了）或正在做事 → 丢掉这次结果；
  // 读不到时原本是读到的 → 原来的 status 与画面都不动（原本是读取中、读不到 → 照常换成读不到，不会停在读取中）
  async function load(quiet = false) {
    const my = ++loadSeq;
    const before = status;
    if (!quiet) {
      status = 'loading';
      render();
    }
    let nextReg = null;
    let nextSub = null;
    if (env === 'ok') {
      const g = await pushGetReg(win);
      if (g.ok && g.reg) {
        nextReg = g.reg;
        const l = await pushLocalSub(g.reg);
        if (l.ok && l.sub) nextSub = l.sub;
      }
    }
    const endpoint = nextSub && typeof nextSub.endpoint === 'string' && nextSub.endpoint ? nextSub.endpoint : null;
    const r = await remindCall(deps, 'status', { ...which, ...(endpoint ? { endpoint } : {}) });
    if (closed || my !== loadSeq) return;
    const got = remindGot(r, which.topic);
    if (quiet && (busy || status !== before || (!got && isObj(status)))) return;
    reg = nextReg;
    sub = nextSub;
    local = !!nextSub;
    if (got) {
      status = { channel: r.body.channel, tg: r.body.tg, device: r.body.device, subs: r.body.subs };
    } else {
      status = 'fail';
      failText = r.reason ? T[r.reason] : T.loadFail;
    }
    render();
  }

  // 做一件事：开始时清掉状态字、标忙碌、重画；做完（不管成败）恢复
  function run(kind, work) {
    busy = kind;
    msg = null;
    render();
    Promise.resolve()
      .then(work)
      .catch(() => {})
      .then(() => {
        busy = null;
        render();
      });
  }

  // 选一项：马上打勾、存（set-channel）；存不进就打勾回原样
  function onPick(ch) {
    if (closed || busy) return;
    const v = view();
    if (!isObj(status) || v.disabled.includes(ch) || v.checked === ch) return;
    const prev = status.channel;
    status = { ...status, channel: ch };
    run('channel', async () => {
      const r = await remindCall(deps, 'set-channel', { topic, channel: ch });
      if (r.reason || r.status !== 200) {
        if (!closed && isObj(status)) status = { ...status, channel: prev };
        tell('group', r.reason ? T[r.reason] : T.saveFail, true);
      } else if (closed) toastClosed(T.picked, { openSeq: myOpen, topic }); // 页开着时打勾已经说明了，不另外说
    });
  }

  // 开启：点按里直接叫 pushEnable（前面不能有 await：iPhone 要「用户刚按过」才会问权限）
  function onEnable() {
    if (closed || busy || view().device !== 'enable') return;
    const p = pushEnable({ win, regPromise, fetchFn, getToken, publicKey, which });
    run('enable', async () => {
      const r = await p;
      if (r === 'ok') {
        if (!closed) await load();
        // 关着时开好的（或重读还没回来就关页）：说一声；页开着由重读画出「通知已开」
        if (closed) toastClosed(T.enabled, { openSeq: myOpen });
      } else if (r === 'denied') {
        // 页开着：重画时重读权限——还是 default（没回答系统对话框）就回到开启按钮，是 denied 才显示那句。
        // 关着时同一个规则：权限真的是 denied 才出提示条，还是 default 就不说
        if (closed && pushPermission(win) === 'denied') toastClosed(T.denied, { fail: true });
      }
      // unsupported（金钥还没设好）→ noKey；error → saveFail（用户 12-14 定稿，取代主控裁定 1）
      else if (r === 'unsupported') tell('device', T.noKey, true);
      else tell('device', T.saveFail, true);
    });
  }

  // 发一则测试通知：选哪边测哪边。只测这台时照 v4.8 的写法只带网址（函数还没更新、或退回去也测得到）
  function onTest() {
    const v = view();
    if (closed || busy || !v.test) return;
    const { app, tg } = v.test;
    const { subs } = status;
    const mine = app ? sub : null;
    run('test', async () => {
      const r = await remindCall(deps, 'test', { ...which, endpoint: mine ? mine.endpoint : null, ...(tg ? { telegram: true } : {}) }, { timeoutMs: REMIND_TEST_MS });
      if (r.reason) {
        tell('test', T[r.reason], true);
        return;
      }
      // 网关、平台自己也会回 404／429／401：连 body 一起看才算是 push-sub 的答案（Task 3 审核建议 4）
      const body = isObj(r.body) ? r.body : {};
      if (r.status === 429 && typeof body.error === 'string') {
        tell('test', T.limited, true);
        return;
      }
      // 两种回应写成一种：要 Telegram 的回 { app, tg }；只测这台的看状态码
      let got = {};
      if (r.status === 200) got = body.ok === true ? { app: 'ok' } : body;
      else if (r.status === 404 || r.status === 410) got = { app: body.code }; // none、gone；网关回的没有这两个字
      const lost = app && (got.app === 'gone' || got.app === 'none'); // 这台的订阅没了
      // gone：服务器那列已删：本机失效的订阅也取消，不然下次开启可能拿回同一个、形成「开启 → 测试 → 410」的循环（关着时也取消，再说）
      if (lost && got.app === 'gone') await remindWithin(() => mine.unsubscribe(), REMIND_LOCAL_MS);
      if (!closed && (lost || got.tg === 'none')) await load();
      const off = lost && (closed || view().device === 'enable');
      if (lost && !tg) {
        // 关着时（或重读还没回来就关页）：不重读，直接说这台的通知失效了。
        // 页开着：重读后页面回到开启按钮那样（view().device 是 enable）才说（用户 12-14 定稿、主控裁定；Task 9 修正 3）；
        // 没读到（loadFail、relogin、switched）就只留页面上的失败字；服务器又说这台是你的、本机订阅也还在（还是已开）也不说
        if (off) tell('device', T.testGone, true);
        return;
      }
      const appOk = got.app === 'ok';
      const tgOk = got.tg === 'ok';
      let text = T.testFail;
      if (!tg) text = appOk ? T.testSent : T.testFail;
      else if (v.checked !== 'both') text = tgOk ? T.testTg : T.testFail;
      else if (tgOk && (!app || off)) text = v.device !== 'needHome' ? T.testNoDevice : subs > 0 ? T.testHomeOn : T.testHomeOff;
      else if (tgOk) text = appOk ? T.testBoth : T.testNoApp;
      else if (appOk) text = T.testNoTg;
      tell('test', text, (app && !appOk) || (tg && !tgOk));
    });
  }

  // 关掉：偏好不动（关掉最后一台也不改回 Telegram，用户 12-14 答 Q8）
  function onDisable() {
    if (closed || busy || view().device !== 'on') return;
    run('disable', async () => {
      const r = await pushDisable({ reg, fetchFn, getToken });
      if (r !== 'ok') tell('device', T.saveFail, true);
      if (!closed) await load();
      // 关着时关好的（或重读还没回来就关页）：说一声。关不掉的那句上面已经说了（页开着写在页上、关着是提示条），不重复
      if (closed && r === 'ok') toastClosed(T.disabled, { openSeq: myOpen });
    });
  }

  // 从 iPhone 设置（打开／关掉通知）回来：页面变成看得到就重读 status（审核 Minor 2，主控 12-14 裁定）；正在做事时不读。
  // 安静重读（Task 9 修正 2）：画面不闪「正在读取…」、选项不停用；读不到保留原来的画面（见 load）
  function onVisible() {
    if (closed || busy) return;
    if (document.visibilityState !== 'visible') return;
    load(true);
  }

  const handle = pushLayer({
    element: el,
    onClose: () => {
      closed = true;
      document.removeEventListener('visibilitychange', onVisible);
      el.classList.remove('is-visible');
      const remove = () => el.remove();
      el.addEventListener('transitionend', (e) => { if (e.target === el) remove(); });
      setTimeout(remove, 450); // 后备
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
      onClosed();
    },
  });
  function close() { handle.close(); }

  // 开页马上开始等注册（不等它）；只有主屏幕 App 用得到（Telegram、Safari 分页、旧手机不碰 serviceWorker）
  const regPromise = env === 'ok' ? pushReady(win) : null;
  if (regPromise) regPromise.then(() => { regReady = true; render(); });

  render();
  document.body.append(el);
  document.addEventListener('visibilitychange', onVisible);
  focusPageStart(top);
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) el.classList.add('is-visible'); }));
  load();
  return { close };
}
