// 「卡包到期提醒」（设置 ›「提醒」）和「付款通知」（「自动记账」那页进来）：同一页两用（topic），只换标题和几句字。
// 只有一区「这台手机」：没开时一颗「开启这台手机的通知」；已开时「通知已开」、「发一则测试通知」、「关掉这台手机的通知」。
// 一台手机只有一个订阅，两种提醒一起开、一起关；开着就一定都存成「这个 App」（push.js pushStatus、pushEnable）。
// - 画什么由纯函数 remindView 决定；画面只做接线。
// - 页开着时，结果提示写在那一区下面的状态字（p.remind-msg）＋读屏朗读（announce）：子页面盖住 toast（app.css .toast z-index 80 <
//   .nav-page 100；toast.js 有浮层就 inert），所以页开着不用 toast。一次只一句，下一个动作开始时清掉；
//   排在说明小字前面、主要文字色，出来时捲到看得到。
// - 页已经关了才做完：改用底部提示条说结果（toastClosed → toast.js showToastLater：等浮层都关、等现在的提示条收起才出；
//   成功 4 秒、失败 8 秒）；关着时不重读 status、不念（提示条自己是 role="status"）。之后又开过这页的话，成功那两句不说。
// - 页面开着时从 iPhone 设置回来（visibilitychange → visible）就「安静重读」status：不先切成读取中、画面不动；
//   读成功才换成新状态，读失败保留原来的画面（原本就是读取中／读不到的照常换成读不到）。
// - 同时只做一件事（开启、测试、关掉）：做的时候按钮都停用（aria-disabled，焦点不会被丢掉），按了不做事。
//   开启最坏约 80 秒、关掉约 27 秒，按钮写「正在开启…」「正在关闭…」。
// - 叫 push-sub 照 auto-control.js 的 autoCall：离线先挡 → getValidSession（等锁最多 3 秒）核对账号 → 叫 → 401 换新一次再叫 →
//   还是 401 或登录失效 → relogin；换了账号 → switched。
// - 开页马上开始等注册（regPromise＝pushReady 回的那个 promise：开启时原样传给 pushEnable，不另外包）。
// - 不记日志（订阅网址、token 都不能进日志）。import 时不碰 document／window（只在函数里用）。
import { h } from './dom.js';
import { pushLayer } from './nav.js';
import { showToastLater } from './toast.js';
import { trapFocus } from './dialogs.js';
import { announce } from './announce.js';
import { pageBar, focusPageStart } from './page-bar.js';
import { getValidSession } from '../auth.js';
import { VAPID_PUBLIC_KEY } from '../config.js';
import {
  pushEnv, pushPermission, pushReady, pushGetReg, pushLocalSub, callPushSub, pushStatus, pushEnable, pushDisable,
} from '../push.js';

// relogin、switched：照抄 auto-control.js 的 AUTO_NET（已定稿的两句）
export const REMIND_TEXT = Object.freeze({
  section: '提醒',
  row: '卡包到期提醒',
  title: '卡包到期提醒',
  back: '设置',
  deviceTitle: '这台手机',
  enable: '开启这台手机的通知',
  enabling: '正在开启…',
  disabling: '正在关闭…',
  onLabel: '通知', // 已开时第一列：左「通知」、右「已开」
  on: '已开',
  test: '发一则测试通知',
  off: '关掉这台手机的通知',
  note: '只有从主屏幕打开的记账 App 收得到。换手机、删掉图标重加，要再开一次。',
  onNote: '手机关机、或在 iPhone 设置里关掉通知，就收不到。',
  offBoth: '关掉的话，付款通知在这台手机也会一起停。', // 只给有「付款通知」的人看（hasPay）
  needHome: '要从主屏幕的记账 App 打开才能开通知',
  denied: '通知被关掉了，到 iPhone 设置 › 记账 打开',
  unsupported: '这台手机收不到 App 通知（要 iOS 16.4 以上）。',
  loadFail: '暂时连不上，稍后再试。',
  saveFail: '没存到，稍后再试。',
  noKey: '暂时开不了，稍后再试。',
  testSent: '测试通知发出去了。几秒内没收到，看看 iPhone 设置里通知有没有开。',
  limited: '测试太多次了，一小时后再试。',
  testFail: '测试通知没发出去，稍后再试。',
  testGone: '这台手机的通知失效了，再开一次就好。',
  loading: '正在读取…',
  relogin: '登录已过期，请先在「个人」页「同步」那一列重新登录。',
  switched: '账号已更换，请重新整理。',
  // 页关了才做完的提示条。其他结果照页上那句
  enabled: '这台手机的通知开好了。',
  disabled: '这台手机的通知关掉了。',
});
/** 「付款通知」那页：只有这三句不一样。 */
export const PAY_TEXT = Object.freeze({
  ...REMIND_TEXT, row: '付款通知', title: '付款通知', offBoth: '关掉的话，卡包到期提醒在这台手机也会一起停。',
});

const REMIND_TOPIC = 'card_remind';
const REMIND_TEST_MS = 25_000;   // 测试通知：push-sub 那边最坏约 20 秒
const REMIND_LOCK_MS = 3000;     // getValidSession 等锁（不带会无限等）
const REMIND_LOCAL_MS = 1000;    // 410 时取消本机订阅
const REMIND_PAY_MS = 4000;      // payOn 整体：「自动记账」那页要等它才画
const REMIND_FAIL_TOAST_MS = 8000; // 关页后才做完、失败的提示条（登录过期那句很长）

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

// 开页序号：每开一次 +1，两页一起算（开的是同一个开关；也拿来做元素 id）。关页后才做完的成功那句，轮到要出时拿来比
let seq = 0;

// 关页专用：页已经关了才做完 → 用底部提示条说结果。交给 toast.js 的 showToastLater：
// 等浮层都关了才出（提示条有浮层时是 inert、又被子页面盖住），再等现在没有提示条（不取代别处删一笔的「撤销」）。
// openSeq：成功那两句（enabled、disabled）带开这页时的序号；轮到要出时这页之后又开过（序号变了）就丢掉——
// 新开的那页可能已经改过（例如旧的「开好了」在新页按了关掉之后才冒出来）。失败的照出（那件事还是没做成）
function toastClosed(text, { fail = false, openSeq = null } = {}) {
  showToastLater(text, {
    ...(fail ? { duration: REMIND_FAIL_TOAST_MS } : {}),
    ...(openSeq === null ? {} : { skipIf: () => seq !== openSeq }),
  });
}

/**
 * 「这台手机」画哪一种（纯函数），照顺序第一个成立的。
 *   env：pushEnv 的结果；permission：pushPermission 的结果；status：pushStatus 的 { device, subs, app }｜'loading'｜'fail'；
 *   local：本机有订阅；regReady：开页时的 regPromise 已经有结果（不管是注册还是 null）。
 * 'on' 要条件都齐：少一个就可能收不到，不准写「通知已开」。
 */
export function remindView({ env, permission, status, local = false, regReady = false } = {}) {
  if (env === 'browser') return 'needHome';
  if (env !== 'ok') return 'unsupported';
  if (permission === 'denied') return 'denied';
  if (!isObj(status)) return status === 'loading' ? 'loading' : 'fail';
  if (status.app && local && permission === 'granted') return 'on';
  return regReady ? 'enable' : 'loading';
}

// 跑 run()，最多等 ms：回它的值；逾时、丢错都回 undefined。计时器一定清掉
function remindWithin(run, ms) {
  return new Promise((resolve) => {
    let timer = null;
    const end = (v) => { clearTimeout(timer); resolve(v); };
    timer = setTimeout(end, ms);
    new Promise((r) => r(run())).then(end, () => end());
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

// 本机的注册、订阅（没有是 null）；known：查得到（冷启动慢、丢错＝false，不能当成没订阅）
async function localSub(win) {
  const g = await pushGetReg(win);
  const l = g.ok && g.reg ? await pushLocalSub(g.reg) : g;
  return { known: l.ok, reg: g.reg || null, sub: l.sub || null };
}
const askStatus = (deps, sub) => pushStatus((action, args) => remindCall(deps, action, args), sub && typeof sub.endpoint === 'string' ? sub.endpoint : null);

/**
 * 「自动记账」那页右边写的「开着」「还没开」。回 { on, subs }：on＝这台手机的通知开着没（跟这页同一个 remindView），
 * 从浏览器打开、本机查不到是 null（不知道就不写）；subs＝这个账号有几台开着。问不到、超过 4 秒 → null。
 */
export async function payOn(deps) {
  const { win } = deps;
  const env = pushEnv({ win });
  const r = await remindWithin(async () => {
    const { known, sub } = env === 'ok' ? await localSub(win) : { known: env !== 'browser', sub: null };
    const status = await askStatus(deps, sub);
    if (!status.device) return null;
    return { on: known ? remindView({ env, permission: pushPermission(win), status, local: !!sub, regReady: true }) === 'on' : null, subs: status.subs };
  }, REMIND_PAY_MS);
  return r || null;
}

/**
 * 推入卡包到期提醒页（topic 'auto'＝付款通知页）。
 * hasPay：他也收得到付款通知（卡包那页多说一句「会一起停」）；fetchFn：叫服务器用；win：推送相关的全域（预设 globalThis，测试注入假的）；publicKey：VAPID 公钥（预设 config 的，给测试注入）。
 * from：返回键的字；onClosed：关掉时叫。回 { close }。
 */
export function openRemindPage(store, session, { topic = REMIND_TOPIC, from = REMIND_TEXT.back, onClosed = () => {}, hasPay = false, fetchFn, win = globalThis, publicKey = VAPID_PUBLIC_KEY } = {}) {
  const pay = topic !== REMIND_TOPIC;
  const T = pay ? PAY_TEXT : REMIND_TEXT;
  const opener = document.activeElement;
  const uid = `remind-${++seq}`;
  const myOpen = seq; // 关页后才做完的成功那句要比
  const userId = session.user_id;
  const deps = { store, fetchFn, userId, win };
  const env = pushEnv({ win });
  // 开启／关掉用的 token。session 不是开页的那个人（别的分页换了账号）→ null：
  // 开启 → pushEnable 回 error（不会把这台手机订给别人）；关掉 → 跳过服务器、只取消本机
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
  let regReady = false;
  let busy = null;         // 正在做的事：'enable'｜'disable'｜'test'｜null
  let msg = null;          // 状态字｜null
  let scrollMsg = false;   // say() 之后第一次画出状态字时捲到看得到
  let loadSeq = 0;
  let last = '';           // 上次画的是什么（状态、忙碌、读不到的那句）
  let notes = [];          // 下面的小字

  const top = pageBar({ backLabel: from, onBack: () => close(), title: T.title, titleId: `${uid}-title` });
  const headId = `${uid}-device`;
  const group = h('div', { class: 'inset-group' });
  const foot = h('div', { class: 'remind-foot' });
  const body = h('div', { class: 'nav-page-body remind-body' },
    h('section', { class: 'settings-section', 'aria-labelledby': headId }, h('h2', { class: 'settings-header', id: headId }, T.deviceTitle), group, foot));
  const el = h('div', { class: 'nav-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title` }, top.bar, body);
  trapFocus(el, el);

  const view = () => remindView({ env, permission: pushPermission(win), status, local: !!sub, regReady });
  const footer = (text, extra = '') => h('p', { class: `settings-footer${extra}` }, text);
  const textRow = (text, detail) => h('div', { class: 'inset-row' }, h('span', { class: 'inset-row-label' }, text), detail && h('span', { class: 'inset-row-detail' }, detail));
  const actRow = (name, text, onClick) => h('button', {
    type: 'button', class: 'inset-row is-action', 'data-act': name, 'aria-disabled': busy ? 'true' : null, on: { click: onClick },
  }, h('span', { class: 'inset-row-label' }, text));

  function render() {
    if (closed) return;
    renderDevice(view());
    // 状态字排在说明小字的前面、紧贴那组列；颜色是主要文字色（app.css .remind-body .remind-msg）
    const msgEl = msg && footer(msg, ' remind-msg');
    foot.replaceChildren(...[msgEl, ...notes.map((n) => footer(n))].filter(Boolean));
    // 刚 say() 过：捲到看得到（旧浏览器、测试的假 DOM 没有 scrollIntoView 就不捲）
    if (scrollMsg && msgEl) {
      scrollMsg = false;
      if (typeof msgEl.scrollIntoView === 'function') msgEl.scrollIntoView({ block: 'nearest' });
    }
  }

  // 状态或忙碌有变才重建（焦点原本在这一区的话放回同一颗按钮；那颗不在了就放第一列，读屏从状态念起）
  function renderDevice(device) {
    const sig = JSON.stringify([device, busy, failText]);
    if (sig === last) return;
    last = sig;
    const a = document.activeElement;
    const hadFocus = group.contains(a);
    const act = hadFocus && a.getAttribute ? a.getAttribute('data-act') : null;
    let lines;
    if (device === 'enable') {
      lines = [actRow('enable', busy === 'enable' ? T.enabling : T.enable, onEnable)];
      notes = [T.note];
    } else if (device === 'on') {
      lines = [textRow(T.onLabel, T.on), actRow('test', T.test, onTest), actRow('off', busy === 'disable' ? T.disabling : T.off, onDisable)];
      notes = [...(pay || hasPay ? [T.offBoth] : []), T.onNote, T.note];
    } else {
      lines = [textRow(device === 'fail' ? failText : T[device])]; // loading、needHome、unsupported、denied：字的键同名
      notes = [];
    }
    group.replaceChildren(...lines);
    if (hadFocus) {
      const again = act ? group.querySelector(`[data-act="${act}"]`) : null;
      const target = again || lines[0];
      if (!again && target.tagName !== 'BUTTON') target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    }
  }

  // 说结果：页开着 → 状态字＋读屏（新的盖旧的，一次只一句）；页已经关了 → 关页专用的提示条（fail＝失败，留 8 秒）
  function tell(text, fail = false) {
    if (closed) {
      toastClosed(text, { fail });
      return;
    }
    msg = text;
    scrollMsg = true;
    announce(text);
  }

  // 读本机订阅与 status（开页、开启成功、测试回 404／410、关掉之后）。只用最新一次的结果。
  // quiet（回前景重读）：不先切成读取中；正在做事 → 丢掉这次结果；
  // 读不到时原本是读到的 → 原来的 status 与画面都不动（原本是读取中、读不到 → 照常换成读不到，不会停在读取中）
  async function load(quiet = false) {
    if (env !== 'ok') return; // 画的是环境那句，不用问服务器
    const my = ++loadSeq;
    if (!quiet) {
      status = 'loading';
      render();
    }
    const next = await localSub(win);
    const got = await askStatus(deps, next.sub);
    if (closed || my !== loadSeq) return;
    if (quiet && (busy || (!got.device && isObj(status)))) return;
    ({ reg, sub } = next);
    status = got.device ? got : 'fail';
    if (!got.device) failText = T[got.reason] || T.loadFail;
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

  // 开启：点按里直接叫 pushEnable（前面不能有 await：iPhone 要「用户刚按过」才会问权限）
  function onEnable() {
    if (closed || busy || view() !== 'enable') return;
    const p = pushEnable({ win, regPromise, fetchFn, getToken, publicKey });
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
      } else tell(r === 'unsupported' ? T.noKey : T.saveFail, true); // unsupported＝金钥还没设好
    });
  }

  // 发一则测试通知到这台手机（付款通知那页写明 topic：通知上的字、按了去哪里不同）
  function onTest() {
    if (closed || busy || view() !== 'on') return;
    const mine = sub;
    run('test', async () => {
      const r = await remindCall(deps, 'test', { ...(pay ? { topic } : {}), endpoint: mine.endpoint }, { timeoutMs: REMIND_TEST_MS });
      if (r.reason) {
        tell(T[r.reason], true);
        return;
      }
      // 网关、平台自己也会回 404／429／401：连 body 一起看才算是 push-sub 的答案
      const b = r.body || {};
      const gone = r.status === 410 && b.code === 'gone';
      if (gone || (r.status === 404 && b.code === 'none')) { // 这台的订阅没了
        // gone：服务器那列已删：本机失效的订阅也取消，不然下次开启可能拿回同一个、形成「开启 → 测试 → 410」的循环（关着时也取消，再说）
        if (gone) await remindWithin(() => mine.unsubscribe(), REMIND_LOCAL_MS);
        if (!closed) await load();
        // 关着时（或重读还没回来就关页）：直接说这台的通知失效了。页开着：重读后页面回到开启按钮那样才说；
        // 没读到就只留页面上的失败字；服务器又说这台是你的、本机订阅也还在（还是已开）也不说
        if (closed || view() === 'enable') tell(T.testGone, true);
        return;
      }
      const sent = r.status === 200 && b.ok === true;
      if (sent) tell(T.testSent);
      else tell(r.status === 429 && typeof b.error === 'string' ? T.limited : T.testFail, true);
    });
  }

  // 关掉：存的「发到哪里」不动
  function onDisable() {
    if (closed || busy || view() !== 'on') return;
    run('disable', async () => {
      const r = await pushDisable({ reg, fetchFn, getToken });
      if (r !== 'ok') tell(T.saveFail, true);
      if (!closed) await load();
      // 关着时关好的（或重读还没回来就关页）：说一声。关不掉的那句上面已经说了，不重复
      if (closed && r === 'ok') toastClosed(T.disabled, { openSeq: myOpen });
    });
  }

  // 从 iPhone 设置（打开／关掉通知）回来：页面变成看得到就安静重读（见 load）；正在做事时不读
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

  // 开页马上开始等注册（不等它）；只有主屏幕 App 用得到（浏览器分页、旧手机不碰 serviceWorker）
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
