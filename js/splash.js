// 开场（index.html 的 #splash）怎么退、什么时候退。画面是 js/splash-c.js 自己播的（C 款，用户 2026-12-20 选），两边靠 window.__splashC 接。
// - 进首页（splashExitHome）、登录页（splashLeaveWhenReady）：等 C 款播完才 0.18 秒淡掉（照原档）；首页先画在底下。
// - 错误画面、对话框、阻挡画面要马上看得到：splashLeave 不等，马上淡掉（fatal.js 的 renderFatal、浮层打开、jizhang:blocked 会叫它）。
// - 播完还没好：停在定稿，写「正在读取…」；从开场开始算 4 秒还没好，也先进首页的样子（onSlow；用户 12-21：不能一直卡在开场）。
// - 点一下跳过时不能顺便按到首页：最后一次按之后 0.4 秒内，淡完了还挡在最上面（连点）；移除时手指还按着 → 吃掉放开那一下和接着的连点。
// - 模组单例（一页只有一个开场）。import 时不碰 document／window（fatal.js 在 Node 测试里也会 import）。
// - 开场没启动（没有 #splash、重新整理时 <html> 有 no-splash）或已经退了：splashLeave／splashLeaveWhenReady 什么都不做；splashExitHome 同步执行 update。
import { reducedMotion } from './ui/motion.js';

export const SPLASH_MAX_MS = 4000;             // 从开场画第一格算起，最多盖多久（css 的 15 秒保底只管 JS 没载到）
export const SPLASH_WAIT_TEXT = '正在读取…';
export const SPLASH_FADE_MS = 180;             // C 款原档的退场

const MIN_LEFT_MS = 1000;      // JS 很晚才载到时，至少再给资料这么久
const WAIT_TEXT_MS = 400;      // 播完多久还没好才写字（免得只闪一下）
const FADE_SPARE_MS = 100;     // 淡出动画的 finished 迟迟不来：多等这么久就直接移除（boot 在等它，之后才注册 Service Worker）
const TAP_GUARD_MS = 400;
const noop = () => {};

// 正在盖着的开场（startSplash 建，_resetSplash 清）。phase：'shown' 盖着／'leaving' 淡出中／'gone' 已移除
// pending：splashExitHome 在等播完（被 splashLeave 叫走时当下要跑的）；waiting：splashLeaveWhenReady 在等播完（记号，被接手就清掉）
let S = null;

function teardown(s) {
  for (const off of s.cleanups.splice(0)) {
    try { off(); } catch (e) { console.error(e); }
  }
}

// 手指按着开场、开场移除后才放开：浏览器会把这一下算在底下的首页 → 吃掉，连同放开后 0.4 秒内接着点的。
// 不等放开才移除：放开的事件可能不来，会一直盖着
function eatRelease({ win, now }) {
  let pressed = true;     // 有一下还没放开（按在开场上的、或接着连点的）
  let last = -Infinity;   // 最后一次吃掉的时间
  const late = () => now() - last >= TAP_GUARD_MS;
  const eat = (e) => {
    if (!pressed && late()) { off(); return; }
    pressed = false;
    last = now();
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const press = () => { if (late()) off(); else pressed = true; };
  const off = () => {
    win.removeEventListener('click', eat, true);
    win.removeEventListener('pointerdown', press, true);
  };
  win.addEventListener('click', eat, true);
  win.addEventListener('pointerdown', press, true);
}

function removeNow(s) {
  if (s.opening?.held) eatRelease(s);
  s.el.hidden = true;
  s.el.remove();
  s.phase = 'gone';
  try { s.opening?.stop(); } catch (e) { console.error(e); }
  s.markGone();
}

// 开场淡出（只动 opacity），淡完移除；刚按过就再挡一下
function fadeAway(s) {
  let done = false;
  const end = () => {
    const left = (s.opening?.tapAt ?? -Infinity) + TAP_GUARD_MS - s.now();
    if (left > 0) s.setTimer(end, left);
    else removeNow(s);
  };
  const finish = () => {
    if (done) return;
    done = true;
    end();
  };
  let anim = null;
  try {
    anim = s.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: SPLASH_FADE_MS, easing: 'ease-out', fill: 'forwards' });
  } catch { /* 不支援 WAAPI：直接移除 */ }
  if (!anim) { finish(); return; }
  anim.finished?.then(finish, finish);   // 旧浏览器没有 finished：靠下面的计时
  s.setTimer(finish, SPLASH_FADE_MS + FADE_SPARE_MS);
}

// 开始退：先把底下的画面画好（draw），状态栏才换回来（onEnd），再淡掉
function leave(s, draw) {
  s.phase = 'leaving';
  s.pending = null;
  s.waiting = null;
  teardown(s);
  if (draw) draw();
  try { s.onEnd(); } catch (e) { console.error(e); }
  fadeAway(s);
}

/**
 * boot 一开始呼叫一次（第二次起不做事，除非 _resetSplash）。找不到开场、或 <html> 有 no-splash（重新整理）→ 什么都不做。
 * 浮层打开、jizhang:blocked → splashLeave；时间到了还没好 → onSlow（把首页的样子画在底下）再退。
 * opening 是 js/splash-c.js 给的（没载到就是 null：不等、直接看资料）；onDepthChange（ui/nav.js 的）、onEnd、onSlow 由 boot 传进来。
 */
export function startSplash({
  el = globalThis.document?.getElementById('splash'), opening = globalThis.window?.__splashC ?? null, reduced = reducedMotion,
  setTimer = setTimeout, now = () => performance.now(), onDepthChange, onEnd = noop, onSlow = noop, win = globalThis.window,
} = {}) {
  if (S || !el || el.ownerDocument.documentElement.classList.contains('no-splash')) return;
  const s = { el, opening, reduced, setTimer: (fn, ms) => setTimer(fn, ms), now, win, onEnd, phase: 'shown', pending: null, waiting: null, cleanups: [] };
  s.gone = new Promise((r) => { s.markGone = r; });
  s.ready = Promise.resolve(opening?.done);
  S = s;
  const shown = () => S === s && s.phase === 'shown';
  s.ready.then(() => setTimer(() => {
    if (shown()) el.querySelector('.splash-status').textContent = SPLASH_WAIT_TEXT;
  }, WAIT_TEXT_MS));
  const onBlocked = () => splashLeave();
  win.addEventListener('jizhang:blocked', onBlocked);
  s.cleanups.push(() => win.removeEventListener('jizhang:blocked', onBlocked));
  if (onDepthChange) s.cleanups.push(onDepthChange((d) => { if (d > 0) splashLeave(); }));
  setTimer(() => {
    if (!shown()) return;
    if (!s.pending && !s.waiting) {   // 底下还是空的：首页、登录页都还没画
      try { onSlow(); } catch (e) { console.error(e); }
    }
    splashLeave();
  }, Math.max(MIN_LEFT_MS, SPLASH_MAX_MS - (now() - (opening?.at ?? now()))));
}

/** 开场还盖着（还没开始退）。 */
export function splashActive() {
  return !!S && S.phase === 'shown';
}

/** 开场还没退完（盖着、淡出中）→ 移除时 resolve 的 promise；开场不在、已经退完 → null（不用等）。 */
export function splashGone() {
  return S && S.phase !== 'gone' ? S.gone : null;
}

/** 马上淡出，不等播完。只有开场还盖着的第一次有作用。首页已经在等（splashExitHome 挂着）→ 当下先画好首页，不会白一下。 */
export function splashLeave() {
  if (splashActive()) leave(S, S.pending);
}

/**
 * 进首页。update：画首页的同步函数（只会执行一次）。出错只有一条路：update 丢的错一律交给 onError(err)，
 * 这个函数自己不丢错、回传的 promise 不 reject（开场整个退完、或开场不在而 update 跑完时 resolve）。
 * update 回传 promise（不是同步函数）也当成错误：后面的错没人接。
 * update 拿到 { reveal }：只有「开场照常播完才露出首页、没有减少动态」是 true，首页后叠两张这时才滑上来（js/ui/home.js 的 playStackIn）。
 */
export function splashExitHome(update, { onError = noop } = {}) {
  const run = (reveal) => {
    try {
      const r = update({ reveal });
      if (typeof r?.then === 'function') {
        r.then(noop, noop);
        throw new TypeError('splashExitHome：update 要是同步函数');
      }
    } catch (err) {
      try { onError(err); } catch (e) { console.error(e); }
    }
  };
  const s = S;
  if (!splashActive() || s.pending) {
    run(false);
    return Promise.resolve();
  }
  s.waiting = null;   // 登录页在等播完时很快就登录成功：进首页这条接手
  const pending = () => run(false);
  s.pending = pending;
  s.ready.then(() => { if (s.pending === pending) leave(s, () => run(!s.reduced())); });
  return s.gone;
}

/** 登录页：先画在开场底下，播完才淡掉（用户 12-13 选）。已经在退、进首页那条已经在等 → 什么都不做。 */
export function splashLeaveWhenReady() {
  const s = S;
  if (!splashActive() || s.pending || s.waiting) return;
  const mine = {};
  s.waiting = mine;
  s.ready.then(() => { if (s.waiting === mine) leave(s); });
}

/** 测试用：忘掉现在的开场（拿掉监听）。 */
export function _resetSplash() {
  if (S) teardown(S);
  S = null;
}
