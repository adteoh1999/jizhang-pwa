// 第 6 件 Task 9：外观切换动效、开场退场的 View Transitions、动画中补送点按（设计 §6、§12 第 14 项）。
// 数值一律照手机样品 docs/nav-theme/sample/index.html（pick、exitSplash、document 的 click 监听；用户在 iPhone 上试过不卡）。
// - 切换深浅色（switchAppearance）：只在外观页按的时候播。新画面快照用圆形 clip-path 从右上角盖过来，同时由糊变清楚；
//   光晕元素（只在新画面）跟着圆的边缘放大、快盖满时淡掉，只动 transform／opacity。
// - 快照上的 clip-path 与滤镜 blur 只准写在这个档（全局限制；tests/view-fx.test.js 的护栏会扫 js/ 与 css/）。
// - 动画中整个画面被动画层盖住，手指点到的是根元素：installTapRelay 先结束动画，切换深浅色时再把这一下补送给手指下的按钮。
// 只 import appearance.js、tg-chrome.js（haptic）、ui/motion.js。import 时不碰 document／window（只在函数里用）。
// switchAppearance 绝不丢错、绝不 reject（外观页的 onPick 没接 promise）；每条路都刚好呼叫一次 setAppearance（它会发
// jizhang:theme-changed，外观页、设置页靠它重画）。
import { setAppearance, effectiveTheme, followDark, shownTheme } from './appearance.js';
import { haptic } from './tg-chrome.js';
import { reducedMotion } from './ui/motion.js';

export const THEME_FX = Object.freeze({ coverMs: 380, blurMs: 620, blurPx: 12, fadeMs: 200 });
export const SPLASH_FX = Object.freeze({ fadeMs: 260, blurMs: 460, blurPx: 12, heroMs: 500, wordMs: 200 });
// 开场缩卡的 finished 迟迟不来（例如缩卡那 0.5 秒里切到背景）：heroMs 之后再多等这么久就自己收尾
// （boot 在等 vtExit，之后才注册 Service Worker；整条分支最后审核 I-1）
export const VT_SPARE_MS = 1500;
// 光晕三色（设计 §6）：甲 青→蓝→紫（留着当纪录）、乙 柠檬→青（用户 12-11 15:0x 选乙）
export const GLOW = Object.freeze({
  a: Object.freeze(['rgba(214,250,255,.95)', 'rgba(96,170,255,.85)', 'rgba(170,120,255,.6)']),
  b: Object.freeze(['rgba(250,255,210,.95)', 'rgba(231,254,84,.85)', 'rgba(191,232,236,.65)']),
});
export const GLOW_PICK = 'b';

const PREFS = ['system', 'light', 'dark'];
const EASE_OUT_QUAD = 'cubic-bezier(.25, .46, .45, .94)';
const SPLASH_EASE = 'cubic-bezier(.2, .8, .2, 1)';
const OLD_ROOT = '::view-transition-old(root)';
const NEW_ROOT = '::view-transition-new(root)';
const NEW_GLOW = '::view-transition-new(theme-glow)';
const GLOW_HALF = 200; // 光晕元素 400px 的一半（css/app.css .theme-glow）：scale(R / 200) 时圆圈刚好贴着圆的边缘
const CLASS = { theme: 'vt-theme', splash: 'vt-splash' };
const noop = () => {};

// 正在跑的 transition 与它是哪一种（'theme'／'splash'）：开始时设、结束（含 reject）时清
let running = null;
// 最后一次要求的外观 { platform, pref }（整条分支最后审核 I-2b「最后按的赢」）：switchAppearance 每次（pref 合格）一开始就更新；
// 每个 apply（同步那条、回呼里、收尾保险）一律套它，不套自己闭包里的（前一次的回呼晚一帧才跑，不能把后来按的盖掉）
let wanted = null;

/** 这个浏览器有没有 View Transitions。 */
export function vtSupported(doc = globalThis.document) {
  try { return typeof doc?.startViewTransition === 'function'; } catch { return false; }
}

/** 圆心：固定视窗右上角（用户 12-11 15:0x：不管手指按哪里，浅变深、深变浅都一样）。 */
export function revealOrigin(win = globalThis.window) {
  return { x: win.innerWidth, y: 0 };
}

/** 圆心到最远角的距离（圆心在右上角时＝√(w²+h²)）。 */
export function revealRadius(x, y, w, h) {
  return Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
}

// 浏览器的 promise 可能 reject（被跳过、回呼丢错）：一律接住，不留没接的错误
function swallow(p) {
  if (p && typeof p.then === 'function') p.then(noop, noop);
}

// 结束：还是自己才清「正在跑」；同一种的新 transition 已经开始，就不拿掉它要用的 class
function settle(me, root) {
  if (running === me) running = null;
  if (running?.kind !== me.kind) root.classList.remove(CLASS[me.kind]);
}

// 收尾时取消这次自己建的动画（裁定 9-4）：fill 'forwards' 的动画结束后还一直生效，下一次转场新建同名伪元素时又套上去
// （例如旧画面 opacity 停在 0，下次切换就看不到旧画面）。只在 finished 之后叫（伪元素已经不在，取消不会闪）；
// 一个丢错不影响其他、绝不丢错；取消过的拿出清单，不会取消两次。
function cancelAll(anims) {
  for (const a of anims.splice(0)) {
    try { a.cancel(); } catch { /* 取消失败：忽略 */ }
  }
}

// 拿掉画面上所有光晕（新旧快照里不能各有一个都叫 theme-glow，旧快照里也不能有）
function dropGlows(doc) {
  for (const g of doc.querySelectorAll('.theme-glow')) g.remove();
}

function makeGlow(doc, x, y) {
  const el = doc.createElement('div');
  el.className = 'theme-glow';
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  const [g1, g2, g3] = GLOW[GLOW_PICK];
  el.style.setProperty('--g1', g1);
  el.style.setProperty('--g2', g2);
  el.style.setProperty('--g3', g3);
  doc.body.append(el);
  return el;
}

/**
 * 外观页按下时用：存＋套用，颜色有变才播切换动效。回 Promise<void>（动画全部收尾后 resolve；绝不 reject）。
 * platform：'pwa' | 'telegram'；pref：'system' | 'light' | 'dark'。deps：{ doc, win }（测试注入；不给用全域）。
 * 颜色一样、不支援、startViewTransition 本身丢错：在第一个 await 之前同步 setAppearance（按下马上存、马上重画）。
 */
export function switchAppearance(platform, pref, deps = {}) {
  const { doc = globalThis.document, win = globalThis.window } = deps ?? {};
  const valid = PREFS.includes(pref);
  if (valid) wanted = { platform, pref };
  let applied = false;
  // 套最后一次要求的值；pref 不合格的这次只套自己的（setAppearance 会忽略），不去动别人要求的
  const apply = () => {
    if (applied) return;
    applied = true;
    const w = valid ? wanted : { platform, pref };
    setAppearance(w.platform, w.pref, { root: doc?.documentElement, doc, win });
  };
  try {
    if (platform === 'telegram') haptic('selection');
    const root = doc.documentElement;
    const same = valid && shownTheme(root, win) === effectiveTheme(pref, followDark(platform));
    if (!valid || same || !vtSupported(doc)) {
      apply();
      // 颜色一样、但前一次按的深浅色切换还没结束：结束它，不让它播一个颜色没变的空动效（I-2b，主控裁定）
      if (same && running?.kind === 'theme') {
        try { running.vt.skipTransition(); } catch { /* 已经结束：忽略 */ }
      }
      return Promise.resolve();
    }
    if (running) {
      try { running.vt.skipTransition(); } catch { /* 已经结束：忽略 */ }
    }
    dropGlows(doc);
    const reduced = reducedMotion();
    const { x, y } = revealOrigin(win);
    const r = revealRadius(x, y, win.innerWidth, win.innerHeight);
    let glow = null;
    root.classList.add(CLASS.theme);
    let vt;
    try {
      // 光晕在回呼里才建：旧快照里才没有它
      vt = doc.startViewTransition(() => {
        apply();
        if (reduced) return;
        dropGlows(doc);
        glow = makeGlow(doc, x, y);
      });
    } catch {
      root.classList.remove(CLASS.theme);
      apply();
      return Promise.resolve();
    }
    const me = { vt, kind: 'theme' };
    running = me;
    swallow(vt.updateCallbackDone);
    const anims = []; // 这次建的动画：收尾时 cancelAll
    const play = (keyframes, options) => { anims.push(root.animate(keyframes, options)); };
    vt.ready.then(() => {
      if (reduced) {
        play({ opacity: [1, 0] }, { duration: THEME_FX.fadeMs, fill: 'forwards', pseudoElement: OLD_ROOT });
        play({ opacity: [0, 1] }, { duration: THEME_FX.fadeMs, fill: 'forwards', pseudoElement: NEW_ROOT });
        return;
      }
      const at = `at ${x}px ${y}px`;
      play({ clipPath: [`circle(0px ${at})`, `circle(${r}px ${at})`] },
        { duration: THEME_FX.coverMs, easing: EASE_OUT_QUAD, fill: 'forwards', pseudoElement: NEW_ROOT });
      play({ filter: [`blur(${THEME_FX.blurPx}px)`, 'blur(0px)'] },
        { duration: THEME_FX.blurMs, easing: 'ease-out', fill: 'forwards', pseudoElement: NEW_ROOT });
      play({ transform: ['scale(0)', `scale(${r / GLOW_HALF})`] },
        { duration: THEME_FX.coverMs, easing: EASE_OUT_QUAD, fill: 'forwards', pseudoElement: NEW_GLOW });
      play({ opacity: [1, 1, 0], offset: [0, 0.55, 1] },
        { duration: THEME_FX.blurMs - 40, fill: 'forwards', pseudoElement: NEW_GLOW });
      // 同一时间把光晕元素自己也藏起来：动画结束、快照拿掉的那一刻不会闪出一个圈
      const mine = glow;
      setTimeout(() => { if (mine) mine.style.opacity = '0'; }, THEME_FX.blurMs - 40);
    }).catch(noop); // 被跳过、在背景、回呼丢错：不播，照样收尾
    return new Promise((resolve) => {
      const end = () => {
        try {
          cancelAll(anims);
          settle(me, root);
          if (glow) glow.remove();
          apply(); // 保险：回呼一定会跑（规格），这里只是确保设定一定套上
        } catch { /* 收尾出错：忽略 */ }
        resolve();
      };
      vt.finished.then(end, end);
    });
  } catch {
    apply();
    return Promise.resolve();
  }
}

/**
 * 开场「缩成首页卡」退场（Task 11 用；深链、减少动态、不支援都不进来，那些自己淡出）。
 * update：换成首页的函数（同步）。回 Promise<void>：全部结束后 resolve；update 丢过错就 reject 那个错（只记第一次）。
 * ready／finished 的 reject 一律吞掉（update 丢错时浏览器会让两个都 reject 同一个错，分不出是被跳过还是 update 出事，所以自己记）。
 * 保险：finished 过了 heroMs＋VT_SPARE_MS 还没来 → 先 skipTransition 再照样收尾、照样回结果（回呼还没跑的话，
 * splash.js 的 settle 会自己画首页；之后浏览器才叫回呼也不会画第二次，靠 splashExitHome 的 ran）。
 */
export function vtExit({ update } = {}) {
  const doc = globalThis.document;
  const root = doc.documentElement;
  let failed = false;
  let error;
  // 记下 update 丢的错，再照样丢给浏览器（浏览器才会跳过动画，不在半套好的画面上播）
  const run = () => {
    try {
      return update();
    } catch (e) {
      if (!failed) { failed = true; error = e; }
      throw e;
    }
  };
  const result = () => (failed ? Promise.reject(error) : Promise.resolve());
  root.classList.add(CLASS.splash);
  let vt;
  try {
    vt = doc.startViewTransition(run);
  } catch {
    root.classList.remove(CLASS.splash);
    try { run(); } catch { /* 已经记下 */ }
    return result();
  }
  const me = { vt, kind: 'splash' };
  running = me;
  swallow(vt.updateCallbackDone);
  const anims = []; // 这次建的动画：收尾时 cancelAll
  const play = (keyframes, options) => { anims.push(root.animate(keyframes, options)); };
  vt.ready.then(() => {
    play({ opacity: [1, 0] }, { duration: SPLASH_FX.fadeMs, easing: 'ease', fill: 'forwards', pseudoElement: OLD_ROOT });
    play({ opacity: [0, 1] }, { duration: SPLASH_FX.fadeMs, easing: 'ease', fill: 'forwards', pseudoElement: NEW_ROOT });
    play({ filter: [`blur(${SPLASH_FX.blurPx}px)`, 'blur(0px)'] },
      { duration: SPLASH_FX.blurMs, easing: SPLASH_EASE, fill: 'forwards', pseudoElement: NEW_ROOT });
  }).catch(noop);
  // finished 跟保险计时赛跑：先到的那个收尾，另一个之后什么都不做（只收尾一次、只 resolve 一次）
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const end = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        cancelAll(anims);
        settle(me, root);
      } catch { /* 收尾出错：忽略 */ }
      resolve();
    };
    vt.finished.then(end, end);
    try {
      timer = setTimeout(() => {
        if (done) return;
        try { vt.skipTransition(); } catch { /* 已经结束：忽略 */ }
        end();
      }, SPLASH_FX.heroMs + VT_SPARE_MS);
    } catch { /* 排不了计时：只靠 finished */ }
  }).then(result);
}

/**
 * 动画中补送点按（设计 §6「动画中又按」）：在 doc 上挂一个 click 监听，回传「拿掉监听」的函数。boot() 一开始挂一次。
 * 条件全对才动作：有正在跑的 transition、使用者按的（isTrusted；自己补送的那一下不算）、点到的是根元素。
 * 都先 skipTransition()。切换深浅色：等 finished（成功失败都一样）后找手指下的 <button>，补送一个同座标的 click。
 * 开场退场：只结束动画、不补送（首页还没看清楚，补送等于替用户乱按；设计 §12 第 14 项）。
 */
export function installTapRelay(doc = globalThis.document) {
  const onClick = (e) => {
    const cur = running;
    if (!cur || !e.isTrusted || e.target !== doc.documentElement) return;
    const { vt, kind } = cur;
    try { vt.skipTransition(); } catch { /* 已经结束：忽略 */ }
    if (kind !== 'theme') return;
    const { clientX, clientY } = e;
    const relay = () => {
      try {
        const button = doc.elementFromPoint(clientX, clientY)?.closest('button');
        if (button) button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY }));
      } catch { /* 找不到、送不了：忽略 */ }
    };
    vt.finished.then(relay, relay);
  };
  doc.addEventListener('click', onClick);
  return () => doc.removeEventListener('click', onClick);
}
