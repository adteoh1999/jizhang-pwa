// 第 6 件 Task 11：开场（index.html 的 #splash，Task 10 画的）怎么退、什么时候退（设计 §7；数值照手机样品
// docs/nav-theme/sample/index.html 的 lettersDone、exitSplash）。
// - 字母是 CSS 自己在动（css .splash 的 --splash-letters）；这里只等它出完（lettersDone），再停 SPLASH_HOLD_MS，首页才进来（splashExitHome）。
// - 错误画面、对话框、阻挡画面要马上看得到：splashLeave 不等字母，马上 0.2 秒淡掉
//   （fatal.js 的 renderFatal、浮层打开、jizhang:blocked、10 秒保险都会叫它）。
// - 登录页（login.js 的 mountLogin）等字出完：splashLeaveWhenReady 等同一个 ready 才照一般退场淡出（Task 12e，用户 12-13 选）。
// - 模组单例（一页只有一个开场）。只 import view-fx.js、ui/motion.js；import 时不碰 document／window（fatal.js 在 Node 测试里也会 import）。
// - 开场没启动（没有 #splash、重新整理时 <html> 有 no-splash）或已经退了：splashLeave／splashLeaveWhenReady／splashStatus 什么都不做、不碰 document；
//   splashExitHome 同步执行 update。
import { vtExit, vtSupported } from './view-fx.js';
import { reducedMotion } from './ui/motion.js';

export const SPLASH_LETTERS_MS = 800;   // 字出来要多久＝css .splash 的 --splash-letters: .8s（tests/splash.test 对照）
export const SPLASH_HOLD_MS = 300;      // 字出完停多久
export const SPLASH_GRACE_MS = 800;     // 保底多给的时间：字母动画没跑完（在背景、系统暂停动画）也照样往下走
export const SPLASH_REDUCED_MS = 300;   // 减少动态效果时整个字淡入的时间＝css splash-word-in .3s
export const SPLASH_MAX_MS = 10000;     // 开场最多盖 10 秒（css 的 15 秒保底在它之后，只管 JS 没载到）

const LEAVE_MS = 200;          // splashLeave：马上淡掉
const EXIT_MS = 300;           // splashExitHome 不缩卡（不支援、深链进卡包）：样品 exitSplash 的 300ms
const EXIT_REDUCED_MS = 200;   // 同上，减少动态效果：样品 FX.fade
const FADE_SPARE_MS = 100;     // 淡出动画的 finished 迟迟不来：多等这么久就直接移除（boot 在等它，之后才注册 Service Worker）
const noop = () => {};

// 正在盖着的开场（startSplash 建，_resetSplash 清）。phase：
// 'shown' 盖着／'morph' exitFx 已经开始（回呼会藏开场）／'leaving' 淡出中／'gone' 已移除
// pending：splashExitHome 在等 ready（被 splashLeave 叫走时当下要跑的）；waiting：splashLeaveWhenReady 在等 ready（记号，被接手就清掉）
let S = null;

const isTime = (n) => typeof n === 'number' && Number.isFinite(n);

/**
 * 字出完了没：resolve 的值＝字出完到现在已经过了几毫秒（≥ 0）。永远不 reject。
 * 等 .splash-word 里（含字母）所有动画 finished（reject 也当完成），同时跟保底计时赛跑（保底先到 → 0）。
 * 没有动画（CSS 没载到）→ 马上 0（当作刚出完）。找不到 .splash-word、没有 getAnimations、或它丢错 → 只等保底。
 * 结束时间＝每个动画 startTime＋getComputedTiming().endTime 的最大值；任何一项读不到、不是数字、或丢错 → 0。
 */
export function lettersDone(el, { reduced = reducedMotion, setTimer = setTimeout, timeline = globalThis.document?.timeline } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    let isReduced = false;
    try { isReduced = !!reduced(); } catch { /* 读不到：当没有减少动态 */ }
    try {
      setTimer(() => finish(0), (isReduced ? SPLASH_REDUCED_MS : SPLASH_LETTERS_MS) + SPLASH_GRACE_MS);
    } catch {
      finish(0); // 连计时都排不了：当作刚出完，不卡住开场
      return;
    }
    let anims;
    try {
      anims = el.querySelector('.splash-word').getAnimations({ subtree: true });
    } catch {
      return; // 只等保底
    }
    if (!Array.isArray(anims)) return;
    if (anims.length === 0) { finish(0); return; }
    Promise.all(anims.map((a) => Promise.resolve(a.finished).catch(noop))).then(() => {
      let end = -Infinity;
      try {
        for (const a of anims) {
          const start = a.startTime;
          const stop = a.effect.getComputedTiming().endTime;
          if (!isTime(start) || !isTime(stop)) { finish(0); return; }
          end = Math.max(end, start + stop);
        }
        const now = timeline.currentTime;
        finish(isTime(now) ? Math.max(0, now - end) : 0);
      } catch {
        finish(0);
      }
    }, () => finish(0));
  });
}

// 拿掉 startSplash 接上的监听（浮层、jizhang:blocked）；一个丢错不影响其他
function teardown(s) {
  for (const off of s.cleanups.splice(0)) {
    try { off(); } catch { /* 忽略 */ }
  }
}

// 现在有没有减少动态效果；读不到当没有（splashExitHome、splashLeaveWhenReady 选淡出时间用）
function reducedNow(s) {
  try { return !!s.reduced(); } catch { return false; }
}

// 开场开始退的那一刻：只呼叫一次 onEnd（boot 传 endSplashBar：状态栏从柠檬换回来）
function callEnd(s) {
  if (s.ended) return;
  s.ended = true;
  try { s.onEnd(); } catch (e) { console.error(e); }
}

function removeNow(s) {
  try { s.el.hidden = true; } catch { /* 忽略 */ }
  try { s.el.remove(); } catch { /* 忽略 */ }
  s.phase = 'gone';
  s.markGone();
}

// 开场淡出（只动 opacity），淡完 hidden 并移除。停在透明（fill forwards）是因为淡完马上移除，不会留在画面上
function fadeAway(s, ms) {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    removeNow(s);
  };
  let anim = null;
  try {
    anim = s.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease', fill: 'forwards' });
  } catch { /* 不支援 WAAPI：直接移除 */ }
  if (anim && anim.finished && typeof anim.finished.then === 'function') {
    anim.finished.then(finish, finish);
    try { s.setTimer(finish, ms + FADE_SPARE_MS); } catch { /* 忽略：靠 finished */ }
  } else {
    finish();
  }
}

/**
 * boot 一开始呼叫一次（第二次起不做事，除非 _resetSplash）。找不到开场、或 <html> 有 no-splash（重新整理）→ 什么都不做。
 * 一开始就算好 ready（字出完＋再停 SPLASH_HOLD_MS）；浮层打开、jizhang:blocked、SPLASH_MAX_MS 到 → splashLeave。
 * onDepthChange（ui/nav.js 的）、onEnd 由 boot 传进来（这个档不 import 其他 ui 档）。
 */
export function startSplash({
  el = globalThis.document?.getElementById('splash'), reduced = reducedMotion, vt = vtSupported, exitFx = vtExit,
  setTimer = setTimeout, waitLetters = lettersDone, onDepthChange, onEnd = noop, win = globalThis.window,
} = {}) {
  if (S || !el) return;
  let off = false;
  try { off = el.ownerDocument.documentElement.classList.contains('no-splash'); } catch { /* 读不到：当一般打开 */ }
  if (off) return;
  const s = { el, reduced, vt, exitFx, setTimer, onEnd, phase: 'shown', ended: false, pending: null, waiting: null, cleanups: [] };
  s.gone = new Promise((r) => { s.markGone = r; });
  S = s;
  // 字母是 CSS 自己在动：这里只等它出完，再从「字真的出完」那一刻算停 0.3 秒（第一次打开时 JS 可能很晚才跑到这里）
  let first;
  try { first = waitLetters(el, { reduced, setTimer }); } catch { first = 0; }
  s.ready = Promise.resolve(first)
    .then((v) => (isTime(v) && v > 0 ? v : 0), () => 0)
    .then((elapsed) => {
      const rest = SPLASH_HOLD_MS - elapsed;
      if (rest > 0) return new Promise((r) => { setTimer(r, rest); });
      return undefined;
    })
    .catch(noop); // 排不了计时：当作已经好了（ready 永远 resolve）
  const leave = () => { if (S === s) splashLeave(); };
  if (typeof onDepthChange === 'function') {
    try {
      const unsubscribe = onDepthChange((d) => { if (d > 0) leave(); });
      if (typeof unsubscribe === 'function') s.cleanups.push(unsubscribe);
    } catch { /* 接不上：靠 10 秒保险 */ }
  }
  try {
    const onBlocked = () => leave();
    win.addEventListener('jizhang:blocked', onBlocked);
    s.cleanups.push(() => win.removeEventListener('jizhang:blocked', onBlocked));
  } catch { /* 没有 window：靠 10 秒保险 */ }
  try { setTimer(leave, SPLASH_MAX_MS); } catch { /* 排不了：交给 CSS 的 15 秒保底 */ }
}

/** 开场还盖着（还没开始退）。 */
export function splashActive() {
  return !!S && S.phase === 'shown';
}

/** 开场还没退完（盖着、缩卡中、淡出中）→ 移除时 resolve 的 promise；开场不在、已经退完 → null（不用等）。 */
export function splashGone() {
  return S && S.phase !== 'gone' ? S.gone : null;
}

/** 开场还盖着 → 字放进 .splash-status（只给眼睛看；读屏靠 renderLoading 的 announce）。其他时候什么都不做。 */
export function splashStatus(text) {
  if (!splashActive()) return;
  try { S.el.querySelector('.splash-status').textContent = String(text ?? ''); } catch { /* 旧 HTML 没有这一格：忽略 */ }
}

/**
 * 马上 0.2 秒淡出、之后 hidden 并移除；不等字母出完。只有开场还盖着的第一次有作用。
 * 首页已经在等字出完（splashExitHome 挂着）→ 那个 update 当下同步执行（不然开场淡掉、底下 #app 还是空的，会白一下）。
 * exitFx 已经开始（回呼还没跑）→ 什么都不做：回呼照常藏开场、执行 update。
 */
export function splashLeave() {
  const s = S;
  if (!s || s.phase !== 'shown') return;
  s.phase = 'leaving';
  teardown(s);
  callEnd(s);
  const run = s.pending;
  s.pending = null;
  if (run) run();
  fadeAway(s, LEAVE_MS);
}

/**
 * 进首页。update：画首页的同步函数（只会执行一次）。出错只有一条路：update 丢的错一律交给 onError(err)，
 * 这个函数自己不丢错、回传的 promise 不 reject（开场整个退完、或 update 跑完而开场不在时 resolve）。
 * update 回传 promise（不是同步函数）也当成错误：async 的错在 View Transitions 里会被吞掉。
 * update 一律拿到 { morph }（Task 12d，裁定 12d-1）：只有真的走 exitFx（开场缩成首页卡）的那次是 true；
 * 开场不在、不缩卡（morph false、减少动态、不支援）、被 splashLeave 叫走、exitFx 丢错或没呼叫 update 的保险都是 false。
 * 首页靠它决定后叠两张要不要滑上来（js/ui/home.js 的 playStackIn），所以 update 里不必自己判断减少动态、VT。
 * - 开场不在 → 同步执行 update。
 * - 开场在 → 先等 ready（字出完＋停 0.3 秒；资料已经好了，所以实际退场＝两者比较晚的那个）：
 *   morph、支援 View Transitions、没有减少动态 → exitFx（开场缩成首页卡）；包好的 update 先藏开场、呼叫 onEnd，exitFx 结束才移除开场。
 *   否则 → update 之后开场淡出（减少动态 200ms、其他 300ms）。
 */
export function splashExitHome(update, { morph = false, onError = noop } = {}) {
  let ran = false;
  const report = (err) => {
    try { onError(err); } catch (e) { console.error(e); }
  };
  // morphed：只有缩卡那条（exitFx 的回呼、在 View Transition 里）是 true，其他路都是 false
  const run = (morphed = false) => {
    if (ran) return;
    ran = true;
    const r = update({ morph: morphed });
    if (r && typeof r.then === 'function') {
      r.then(noop, noop);
      throw new TypeError('splashExitHome：update 要是同步函数');
    }
  };
  const runSafe = () => {
    try { run(); } catch (err) { report(err); }
  };
  const s = S;
  if (!s || s.phase !== 'shown' || s.pending) {
    runSafe();
    return Promise.resolve();
  }
  s.waiting = null; // 登录页在等字出完（splashLeaveWhenReady）：登录很快就成功了，进首页这条接手，那个不再做事
  return new Promise((resolve) => {
    const whenGone = () => { s.gone.then(() => resolve()); };
    const pending = () => { runSafe(); whenGone(); }; // splashLeave 叫走开场时：当下执行
    s.pending = pending;
    s.ready.then(() => {
      if (s.pending !== pending) return; // 已经被 splashLeave 叫走：update 已经跑过
      s.pending = null;
      if (S !== s || s.phase !== 'shown') { runSafe(); resolve(); return; }
      teardown(s);
      const reduced = reducedNow(s);
      let useFx = false;
      try { useFx = !!morph && !reduced && !!s.vt(); } catch { /* 读不到：当不支援 */ }
      if (useFx) {
        s.phase = 'morph';
        // 新画面里不能还有开场（开场卡也叫 hero）：先藏开场、开始退（onEnd），再画首页
        const wrapped = () => {
          s.el.hidden = true;
          callEnd(s);
          run(true);
        };
        const settle = (failed, err) => {
          callEnd(s);
          if (!ran) runSafe(); // exitFx 没呼叫 update（不该发生）：照样画首页
          else if (failed) report(err);
          removeNow(s);
          resolve();
        };
        let p;
        try { p = s.exitFx({ update: wrapped }); } catch (err) { p = Promise.reject(err); }
        Promise.resolve(p).then(() => settle(false), (err) => settle(true, err));
        return;
      }
      s.phase = 'leaving';
      let failed = false;
      let error;
      try { run(); } catch (err) { failed = true; error = err; }
      callEnd(s);
      fadeAway(s, reduced ? EXIT_REDUCED_MS : EXIT_MS);
      if (failed) report(error);
      whenGone();
    });
  });
}

/**
 * 登录页（第 6 件 Task 12e，用户 12-13 停点 3 选「等字出完」）：登录页照样马上画在开场底下，开场等 ready（跟进首页同一个：
 * 字出完＋停 0.3 秒）再照一般退场淡出（减少动态 200ms、其他 300ms；不缩卡），开始退时呼叫 onEnd。
 * - 开场不在、已经在退（不是 shown）、进首页那条已经在等（splashExitHome 挂着）、或已经在等 → 什么都不做（连叫两次只算一次）。
 * - 等的期间：splashLeave（错误页、浮层、阻挡画面、10 秒保险）→ 照旧马上走；splashExitHome（登录很快就成功）→ 进首页那条接手。
 *   两种情况等的这个都不再做事（不会淡两次）。
 */
export function splashLeaveWhenReady() {
  const s = S;
  if (!s || s.phase !== 'shown' || s.pending || s.waiting) return;
  const mine = {};
  s.waiting = mine;
  s.ready.then(() => {
    if (s.waiting !== mine) return; // splashExitHome 接手了
    s.waiting = null;
    if (S !== s || s.phase !== 'shown') return; // 已经被 splashLeave 叫走、或开场被换掉
    teardown(s);
    s.phase = 'leaving';
    callEnd(s);
    fadeAway(s, reducedNow(s) ? EXIT_REDUCED_MS : EXIT_MS);
  });
}

/** 测试用：忘掉现在的开场（拿掉监听）。 */
export function _resetSplash() {
  if (S) teardown(S);
  S = null;
}
