// 外观（深浅色）设定（第 6 件，设计 §5）：读写 localStorage、套到 <html data-theme> 与两个 theme-color、读画面现在是深还是浅。
// 只存这台设备的 localStorage：主屏幕 App／浏览器用 jz_appearance，Telegram 用 jz_appearance_tg；值只有 system／light／dark，
// 读不到、读坏、丢错一律当 system（跟随）。登出、删号不清。
// import 时不碰 document／window（Node 测试会 import 这一串）：只在函数里用，默认参数用 globalThis.document?.… 的写法。
// 只准 import tg-chrome.js；tg-chrome.js 不准 import 这里（避免互相 import）。这里的函数都不丢错。
// 第一帧由 index.html 内嵌 script 先套一次（它不能 import，键名与颜色是抄过去的，tests/appearance-inline 检查）。
import { TG_SKY_TOP, setTgAppearance, setTopTint, tgScheme } from './tg-chrome.js';

export const APPEARANCE_KEYS = { pwa: 'jz_appearance', telegram: 'jz_appearance_tg' };

// 状态栏退路（设计 §5）：true＝两个 theme-color 跟着选的颜色；真机看了旧 iOS 状态栏字看不清就改 false
// （状态栏维持手机的颜色）。改 false 时 index.html 内嵌 script 改 theme-color 那几行也要一起拿掉。
export const THEME_COLOR_FOLLOWS_CHOICE = true;

const PREFS = ['system', 'light', 'dark'];
const isPref = (v) => typeof v === 'string' && PREFS.includes(v);
const forcedOf = (pref) => (pref === 'light' || pref === 'dark' ? pref : null);
const keyOf = (platform) => (platform === 'telegram' ? APPEARANCE_KEYS.telegram : APPEARANCE_KEYS.pwa);
const attempt = (fn) => { try { fn(); } catch { /* 这个环境不支援：忽略 */ } };

/** 拿到 localStorage；取用本身就可能丢错（Safari 停用网站资料、某些 WebView）。拿不到 → null。 */
function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** 读设定：'system' | 'light' | 'dark'。没存、怪值、丢错 → 'system'。 */
export function readAppearance(platform, storage = defaultStorage()) {
  try {
    const v = storage.getItem(keyOf(platform));
    return isPref(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

/** 存设定：只收 system／light／dark；不合格的值不写、回 false；存不了（丢错）回 false。 */
export function writeAppearance(platform, pref, storage = defaultStorage()) {
  if (!isPref(pref)) return false;
  try {
    storage.setItem(keyOf(platform), pref);
    return true;
  } catch {
    return false;
  }
}

/** 手机现在是不是深色（prefers-color-scheme）。没有 matchMedia、丢错 → false。 */
export function systemPrefersDark(win = globalThis.window) {
  try { return win.matchMedia('(prefers-color-scheme: dark)')?.matches === true; } catch { return false; }
}

/** 「跟随」时跟的那一边是不是深色：PWA 看手机；Telegram 看 Telegram 的深浅（不看手机；tg-chrome 没装 → false）。 */
export function followDark(platform) {
  if (platform === 'telegram') return tgScheme() === 'dark';
  return systemPrefersDark();
}

/** 设定＋「跟随的那边是不是深色」→ 画面应该是 'light' | 'dark'。怪值当「跟随」。 */
export function effectiveTheme(pref, followIsDark) {
  return forcedOf(pref) ?? (followIsDark ? 'dark' : 'light');
}

/** 画面现在是深还是浅：读 <html> 的 color-scheme（token 区每块都有）。读不到 → 'light'。 */
export function shownTheme(root = globalThis.document?.documentElement, win = globalThis.window) {
  try { return win.getComputedStyle(root).colorScheme === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
}

/** 设置页、外观页显示的名字（设计附录 A）。 */
export function appearanceLabel(pref, platform) {
  if (pref === 'light') return '浅色';
  if (pref === 'dark') return '深色';
  return platform === 'telegram' ? '跟随 Telegram' : '跟随手机';
}

// 开场期间的状态栏颜色（开场不分深浅）：先是 C 款第一格的黑，画面转亮后（<html> 有 splash-lit）换黄绿，跟着动画走（用户 2026-12-21 定）。
// index.html 内嵌 script、css .splash 的 background-color 抄了黑的；js/splash-c.js 抄了亮的（tests/splash-markup 对照），它的 tint 另有第一格、定稿最上面一排的数字。
export const SPLASH_BAR = '#1C1C1B';
export const SPLASH_BAR_LIT = '#F2FC85';

let topTint = null; // Pocket 明细开着：最上面跟着它的颜色 { light, dark }；平常 null

// 两个 theme-color：开场还在（bar 是开场的颜色）→ 两个都是它；选了浅／深（而且退路开关是 true）→ 两个都是那个颜色；其他 → 各回自己 media 的颜色。
// media 用 getAttribute 读：旧浏览器的 meta 元素可能没有 media 这个 DOM 属性（审核 Minor 1）。
function applyThemeColor(doc, forced, follows, bar) {
  const metas = doc.querySelectorAll('meta[name="theme-color"]');
  for (let i = 0; i < metas.length; i += 1) {
    const m = metas[i];
    attempt(() => {
      const own = /dark/.test(String(m.getAttribute('media') ?? '')) ? 'dark' : 'light';
      m.setAttribute('content', bar || (topTint || TG_SKY_TOP)[forced && follows ? forced : own]);
    });
  }
}

/**
 * 照设定写两个 theme-color（applyAppearance 用的就是这个）。不丢错。
 * 开场还没退（<html> 有 splash-bar）→ 两个都写开场现在的颜色：开场期间 boot 再套一次外观也不会盖掉它。
 * win：现在用不到（以前用来读画面深浅），呼叫的地方都还在传，参数留着。
 * themeColorFollowsChoice：测试注入用（同 applyAppearance），App 程式不准传。
 */
export function syncThemeColor(pref, {
  root = globalThis.document?.documentElement, doc = globalThis.document, win = globalThis.window,
  themeColorFollowsChoice = THEME_COLOR_FOLLOWS_CHOICE,
} = {}) {
  let bar = null;
  attempt(() => { if (root.classList.contains('splash-bar')) bar = root.classList.contains('splash-lit') ? SPLASH_BAR_LIT : SPLASH_BAR; });
  attempt(() => applyThemeColor(doc, forcedOf(pref), themeColorFollowsChoice === true, bar));
}

/** <html> 现在选的（data-theme）；没有、怪值、读不到 → 'system'。 */
function prefOn(root) {
  try { return forcedOf(root.dataset.theme) ?? 'system'; } catch { return 'system'; }
}

const WASH = { light: 0.55, dark: 0.12 }; // 同 css 的 --pk-wash（tests/appearance 对照）
/** 底色淡淡盖在页面最上面的颜色上 → '#RRGGBB'。 */
const washed = (base, mode) => `#${[1, 3, 5].map((i) => {
  const [a, b] = [base, TG_SKY_TOP[mode]].map((hex) => parseInt(hex.slice(i, i + 2), 16));
  return Math.round(a * WASH[mode] + b * (1 - WASH[mode])).toString(16).padStart(2, '0');
}).join('').toUpperCase()}`;

/**
 * 最上面（状态栏、Telegram 顶栏）跟着 Pocket 的颜色。base＝'#RRGGBB'；null＝还原。不丢错。
 * .top-strip（iOS 26 起状态栏看它）浓淡、变暗由 css 算，这里只给颜色；theme-color 和 Telegram 要自己算好。
 */
export function tintTop(base, {
  root = globalThis.document?.documentElement, doc = globalThis.document, win = globalThis.window,
} = {}) {
  topTint = base ? { light: washed(base, 'light'), dark: washed(base, 'dark') } : null;
  attempt(() => {
    const { style } = doc.querySelector('.top-strip');
    if (base) style.setProperty('--pk-tone', base); else style.removeProperty('--pk-tone');
  });
  setTopTint(topTint);
  syncThemeColor(prefOn(root), { root, doc, win });
}

/**
 * 开场开始退的那一刻（Task 11 呼叫）：拿掉 <html> 的 splash-bar、splash-lit，两个 theme-color 照 <html> 现在的 data-theme
 * （'light'／'dark'；没有或怪值就当 'system'）写回去；#splash 的底色换成首页最上面的颜色（画布盖着看不到，iOS 26 起状态栏看它）。不丢错。
 */
export function endSplashBar({
  root = globalThis.document?.documentElement, doc = globalThis.document, win = globalThis.window,
} = {}) {
  attempt(() => root.classList.remove('splash-bar', 'splash-lit'));
  attempt(() => syncThemeColor(prefOn(root), { root, doc, win }));
  attempt(() => {
    const css = doc.getElementById('splash').style;
    const home = () => { css.backgroundColor = 'var(--sky-top)'; };
    // 还是 SPLASH_BAR_LIT＝刚换成黄绿、还没画出来（多半是点了跳过；照常播的话早换成差 1 的颜色）：隔两格再换，不然系统从黑直接淡过去、中间一条灰的
    if (css.backgroundColor === 'rgb(242, 252, 133)') win.requestAnimationFrame(() => win.requestAnimationFrame(home));
    else home();
  });
}

/**
 * 把设定套到画面（不存）。PWA：light／dark → <html data-theme>；跟随（或怪值）→ 删掉 data-theme，交给 CSS 媒体查询。
 * Telegram：交给 tg-chrome 的 setTgAppearance（data-theme 与 Telegram 顶栏／底色由它设；还没装就先记着），这里不直接碰 data-theme。
 * 两个 meta 两边一样改，而且最先改。最后发 jizhang:theme-changed（Telegram 里颜色有变时，tg-chrome 会先发一次，共两次）。
 * 每一步各自包 try，前面出错后面照做。
 * themeColorFollowsChoice：测试注入用（跑 THEME_COLOR_FOLLOWS_CHOICE 是 false 的那条路），App 程式不准传。
 */
export function applyAppearance(pref, {
  root = globalThis.document?.documentElement, doc = globalThis.document, platform = 'pwa', win = globalThis.window,
  themeColorFollowsChoice = THEME_COLOR_FOLLOWS_CHOICE,
} = {}) {
  const forced = forcedOf(pref);
  // meta 先写：Telegram 路的 setTgAppearance 颜色有变时会同步发一次 jizhang:theme-changed，那时 meta 要已经是新值（审核 Minor 2）
  syncThemeColor(pref, { root, doc, win, themeColorFollowsChoice });
  if (platform === 'telegram') {
    attempt(() => setTgAppearance(pref));
  } else {
    attempt(() => {
      if (forced) root.dataset.theme = forced;
      else delete root.dataset.theme;
    });
  }
  attempt(() => win.dispatchEvent(new Event('jizhang:theme-changed')));
}

/**
 * 存＋套（外观页按下时用）。存不了也照样套：这次开启有效。deps：{ storage, root, doc, win }。
 * 不是 system／light／dark → 什么都不做：不写入，也不套用成「跟随」（审核 Minor 5）。
 */
export function setAppearance(platform, pref, { storage = defaultStorage(), ...deps } = {}) {
  if (!isPref(pref)) return;
  writeAppearance(platform, pref, storage);
  applyAppearance(pref, { ...deps, platform });
}
