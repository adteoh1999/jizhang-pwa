// 第 6 件 Task 9：js/view-fx.js 外观切换动效、开场退场（vtExit）、动画中补送点按（installTapRelay）。
// 设计 §6、§12 第 14 项；简报 .superpowers/sdd/2026-12-11-nav-theme/task-9-brief.md；数值照手机样品 docs/nav-theme/sample/index.html
// （pick、exitSplash、document 的 click 监听）。
// 假 document：startViewTransition 记下回呼，ready／finished／updateCallbackDone 由测试控制，照浏览器的规矩：
//   - 回呼要等测试叫 run()（浏览器拍好旧画面才叫）；回呼丢错 → 三个 promise 都 reject 同一个错；
//   - skipTransition()：回呼还没跑就先跑，ready reject；finished 跟着回呼的结果（skipSettles: false 时等测试自己结束）。
// 假 documentElement.animate 记下 keyframes 与 options（含 pseudoElement）；回传的动画物件记下被 cancel 几次（doc.handles）。
// localStorage 换成假的（getter，finally 还原）：不碰 Node 自己的 localStorage（会印 ExperimentalWarning）。
// 每条测试都收 unhandledRejection：有就红。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as fx from '../js/view-fx.js';
import { startSplash, splashExitHome, _resetSplash, SPLASH_HOLD_MS } from '../js/splash.js';
import { installTgChrome, _resetTgChrome } from '../js/tg-chrome.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { stripComments } from './helpers/strip-comments.js';

const ROOT = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
const R390 = Math.sqrt(390 ** 2 + 844 ** 2); // 右上角到左下角（390×844）
const EASE_OUT_QUAD = 'cubic-bezier(.25, .46, .45, .94)';
const NEW_ROOT = '::view-transition-new(root)';
const OLD_ROOT = '::view-transition-old(root)';
const NEW_GLOW = '::view-transition-new(theme-glow)';
// 设计 §6 的光晕三色（甲留着当纪录，用户 12-11 15:0x 选乙）
const DESIGN_GLOW = {
  a: ['rgba(214,250,255,.95)', 'rgba(96,170,255,.85)', 'rgba(170,120,255,.6)'],
  b: ['rgba(250,255,210,.95)', 'rgba(231,254,84,.85)', 'rgba(191,232,236,.65)'],
};

// ---------------- 假 DOM ----------------
class El {
  constructor(doc, tag) {
    this.doc = doc;
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parent = null;
    this.listeners = [];
    this.dataset = {};
    this.cls = new Set();
    const style = {};
    Object.defineProperty(style, 'setProperty', { value: (k, v) => { style[k] = String(v); } });
    Object.defineProperty(style, 'removeProperty', { value: (k) => { delete style[k]; } });
    this.style = style;
    const self = this;
    this.classList = {
      add: (...ns) => { for (const n of ns) self.cls.add(n); },
      remove: (...ns) => { for (const n of ns) self.cls.delete(n); },
      contains: (n) => self.cls.has(n),
      toggle: (n, on = !self.cls.has(n)) => { if (on) self.cls.add(n); else self.cls.delete(n); return on; },
    };
  }

  get className() { return [...this.cls].join(' '); }

  set className(v) { this.cls = new Set(String(v).split(/\s+/).filter(Boolean)); }

  append(...cs) { for (const c of cs) { c.remove(); c.parent = this; this.children.push(c); } }

  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }

  matches(sel) { return sel.startsWith('.') ? this.cls.has(sel.slice(1)) : this.tagName === sel.toUpperCase(); }

  closest(sel) {
    for (let n = this; n; n = n.parent) if (n.matches(sel)) return n;
    return null;
  }

  addEventListener(type, fn) { this.listeners.push({ type, fn }); }

  removeEventListener(type, fn) { this.listeners = this.listeners.filter((l) => !(l.type === type && l.fn === fn)); }

  // 冒泡：自己 → 祖先 → document（同浏览器）
  dispatchEvent(ev) {
    ev.target = this;
    for (let n = this; n; n = n.parent) for (const l of [...n.listeners]) if (l.type === ev.type) l.fn(ev);
    if (ev.bubbles) for (const l of [...this.doc.listeners]) if (l.type === ev.type) l.fn(ev);
    return true;
  }
}

class FakeMouseEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.init = init;
    this.bubbles = init.bubbles === true;
    this.cancelable = init.cancelable === true;
    this.clientX = init.clientX;
    this.clientY = init.clientY;
    this.isTrusted = false; // 程式送的都不是使用者按的
  }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

function fakeTransition(cb, { skipSettles = true } = {}) {
  const ready = deferred();
  const finished = deferred();
  const done = deferred();
  const t = {
    ready: ready.promise, finished: finished.promise, updateCallbackDone: done.promise,
    skips: 0, ran: false, error: null,
    // 浏览器拍好旧画面后才叫回呼；回呼丢错 → 三个都 reject 同一个错
    run() {
      if (t.ran) return;
      t.ran = true;
      try {
        cb();
        done.resolve();
      } catch (e) {
        t.error = e;
        done.reject(e);
        ready.reject(e);
        finished.reject(e);
      }
    },
    becomeReady() { if (!t.error) ready.resolve(); },
    finish() { if (!t.error) finished.resolve(); },
    failFinish(e) { finished.reject(e); },
    skipTransition() {
      t.skips += 1;
      t.run();
      if (t.error) return;
      ready.reject(new Error('AbortError：被跳过')); // 已经 resolve 的话不会变
      if (skipSettles) finished.resolve();
    },
  };
  return t;
}

function fakeDoc({ vt = true, startThrows = false, skipSettles = true, cancelThrows = false } = {}) {
  const doc = { listeners: [], anims: [], handles: [], vts: [], points: [], starts: 0, pointAt: null };
  const html = new El(doc, 'html');
  const body = new El(doc, 'body');
  html.append(body);
  html.animate = (keyframes, options) => {
    doc.anims.push({ keyframes, options });
    // 回传的动画物件记下被 cancel 几次（doc.handles，顺序同 doc.anims）；cancelThrows：cancel 记一次再丢错
    const h = {
      pseudo: options.pseudoElement, cancels: 0, finished: Promise.resolve(),
      cancel() { h.cancels += 1; if (cancelThrows) throw new Error('cancel 丢错'); },
    };
    doc.handles.push(h);
    return h;
  };
  Object.assign(doc, {
    documentElement: html,
    body,
    createElement: (tag) => new El(doc, tag),
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } };
      walk(html);
      return out;
    },
    addEventListener(type, fn) { doc.listeners.push({ type, fn }); },
    removeEventListener(type, fn) { doc.listeners = doc.listeners.filter((l) => !(l.type === type && l.fn === fn)); },
    elementFromPoint(x, y) { doc.points.push([x, y]); return doc.pointAt; },
  });
  if (vt) {
    doc.startViewTransition = (cb) => {
      doc.starts += 1;
      if (startThrows) throw new Error('startViewTransition 丢错');
      const t = fakeTransition(cb, { skipSettles });
      doc.vts.push(t);
      return t;
    };
  }
  return doc;
}

// 假 window：手机深浅色、减少动态效果（matchMedia）、画面现在的 color-scheme（照 data-theme，没有就跟手机；shownTheme 读的）
function fakeWin({ dark = false, reduced = false } = {}) {
  const state = { dark, reduced };
  const fired = [];
  const DARK_Q = '(prefers-color-scheme: dark)';
  const RM_Q = '(prefers-reduced-motion: reduce)';
  const matchMedia = (q) => ({
    media: q,
    get matches() { return q === DARK_Q ? state.dark : q === RM_Q ? state.reduced : false; },
    addEventListener() {}, removeEventListener() {},
  });
  return {
    state, fired, innerWidth: 390, innerHeight: 844, matchMedia,
    getComputedStyle: (el) => ({
      get colorScheme() {
        const v = el.dataset.theme;
        return v === 'dark' || v === 'light' ? v : (state.dark ? 'dark' : 'light');
      },
    }),
    addEventListener() {}, removeEventListener() {},
    dispatchEvent(e) { fired.push(e.type); return true; },
  };
}

function fakeStorage(init = {}) {
  const map = new Map(Object.entries(init));
  const writes = [];
  return {
    map, writes,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { writes.push([k, String(v)]); map.set(k, String(v)); },
  };
}

// 假 Telegram webApp（照 tests/tg-chrome-appearance.test.js；HapticFeedback 记下震动）
function fakeWa({ colorScheme = 'light', buzz = [] } = {}) {
  return {
    version: '8.0', colorScheme,
    isVersionAtLeast: () => true,
    setHeaderColor() {}, setBackgroundColor() {}, disableVerticalSwipes() {},
    onEvent() {},
    BackButton: { show() {}, hide() {}, onClick() {} },
    HapticFeedback: {
      selectionChanged: () => buzz.push('selection'),
      impactOccurred: (k) => buzz.push(`impact:${k}`),
      notificationOccurred: (k) => buzz.push(`notify:${k}`),
    },
  };
}
const NAV = { depth: () => 0, canPop: () => false, popLayer() {}, onDepthChange: () => () => {} };

/**
 * 换上假 document、window、matchMedia、MouseEvent、localStorage 跑 fn；收 unhandledRejection；
 * 结束把还在播的 transition 跳过（view-fx.js 的「正在跑」才会清掉）、拆掉 tg-chrome、还原全域。
 * opts：vt、startThrows、skipSettles、cancelThrows（假 document）；dark、reduced（假 window）；storage（初值）；timers（假 setTimeout）。
 */
async function withEnv(t, opts, fn) {
  const keys = ['document', 'window', 'matchMedia', 'MouseEvent', 'localStorage'];
  const keep = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const doc = fakeDoc(opts);
  const win = fakeWin(opts);
  const store = fakeStorage(opts.storage);
  const define = (k, v) => Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
  define('document', doc);
  define('window', win);
  define('matchMedia', win.matchMedia);
  define('MouseEvent', FakeMouseEvent);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => store });
  const unhandled = [];
  const onUnhandled = (e) => { unhandled.push(e); };
  process.on('unhandledRejection', onUnhandled);
  if (opts.timers) t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await fn({ doc, win, store, html: doc.documentElement });
    await tick();
    await tick();
    assert.deepEqual(unhandled, [], '没有 unhandledRejection');
  } finally {
    for (const v of doc.vts) { v.skipTransition(); v.finish(); }
    await tick();
    process.off('unhandledRejection', onUnhandled);
    if (opts.timers) t.mock.timers.reset();
    _resetTgChrome();
    for (const k of keys) {
      if (keep[k]) Object.defineProperty(globalThis, k, keep[k]);
      else delete globalThis[k];
    }
  }
}

const glows = (doc) => doc.querySelectorAll('.theme-glow');
const animsAt = (doc, pseudo) => doc.anims.filter((a) => a.options.pseudoElement === pseudo);
// 使用者点到画面：浏览器送的（isTrusted），动画中点到的是根元素
function tap(doc, extra = {}) {
  const ev = { type: 'click', isTrusted: true, target: doc.documentElement, clientX: 300, clientY: 500, ...extra };
  for (const l of [...doc.listeners]) if (l.type === 'click') l.fn(ev);
}

// ---------------- 数值 ----------------
test('revealOrigin：innerWidth 390 → { x: 390, y: 0 }（固定右上角）', () => {
  assert.deepEqual(fx.revealOrigin({ innerWidth: 390, innerHeight: 844 }), { x: 390, y: 0 });
  assert.deepEqual(fx.revealOrigin({ innerWidth: 320, innerHeight: 568 }), { x: 320, y: 0 });
});

test('revealRadius：(390,0,390,844) → √(390²+844²)；(0,0,390,844) 也一样（到最远角）', () => {
  assert.equal(fx.revealRadius(390, 0, 390, 844), R390);
  assert.equal(fx.revealRadius(0, 0, 390, 844), R390);
  assert.equal(fx.revealRadius(195, 422, 390, 844), Math.sqrt(195 ** 2 + 422 ** 2), '正中间：到角落');
});

test("GLOW_PICK 是 'b'；GLOW 甲乙 ＝ 设计 §6 的值；THEME_FX、SPLASH_FX ＝ 手机样品的值", () => {
  assert.equal(fx.GLOW_PICK, 'b');
  assert.deepEqual(fx.GLOW, DESIGN_GLOW);
  assert.deepEqual(fx.GLOW[fx.GLOW_PICK], DESIGN_GLOW.b);
  assert.deepEqual(fx.THEME_FX, { coverMs: 380, blurMs: 620, blurPx: 12, fadeMs: 200 });
  assert.deepEqual(fx.SPLASH_FX, { fadeMs: 260, blurMs: 460, blurPx: 12, heroMs: 500, wordMs: 200 });
});

test('vtSupported：document 有 startViewTransition 函数才算', () => {
  assert.equal(fx.vtSupported({ startViewTransition() {} }), true);
  assert.equal(fx.vtSupported({}), false);
  assert.equal(fx.vtSupported({ startViewTransition: true }), false);
  assert.equal(fx.vtSupported(null), false);
  assert.equal(fx.vtSupported(), false, 'Node 里没有 document');
});

// ---------------- switchAppearance ----------------
test('switchAppearance：shownTheme 与新颜色一样 → 没开 view transition、有写设定（同步写，按下马上看得到）', async (t) => {
  await withEnv(t, { storage: { jz_appearance: 'dark' }, dark: true }, async ({ doc, store, html }) => {
    // 手机深色、画面深色（跟随）：从「深色」改「跟随手机」
    const p = fx.switchAppearance('pwa', 'system');
    assert.ok(p && typeof p.then === 'function', '回传 promise');
    assert.deepEqual(store.writes, [['jz_appearance', 'system']], '第一个 await 之前就写了');
    assert.equal(doc.starts, 0, '没开 view transition');
    assert.equal(await p, undefined);
    assert.equal(html.classList.contains('vt-theme'), false);
    assert.deepEqual(doc.anims, []);
  });
});

test('switchAppearance：Telegram「跟随」照 tgScheme，不照手机（手机浅、Telegram 深、画面深 → 选「跟随 Telegram」不播）', async (t) => {
  await withEnv(t, { dark: false, storage: { jz_appearance_tg: 'dark' } }, async ({ doc, win, store, html }) => {
    installTgChrome(fakeWa({ colorScheme: 'dark' }), { root: html, win, nav: NAV, defer: (f) => f() });
    assert.equal(html.dataset.theme, 'dark', '前提：画面深');
    const p = fx.switchAppearance('telegram', 'system');
    assert.equal(doc.starts, 0, '不播');
    assert.deepEqual(store.writes, [['jz_appearance_tg', 'system']]);
    await p;
    assert.equal(html.dataset.theme, 'dark');
  });
});

test('switchAppearance：不支援 → 直接 setAppearance（同步）', async (t) => {
  await withEnv(t, { vt: false }, async ({ doc, store, html, win }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    assert.deepEqual(store.writes, [['jz_appearance', 'dark']]);
    assert.equal(html.dataset.theme, 'dark');
    assert.deepEqual(win.fired, ['jizhang:theme-changed']);
    await p;
    assert.equal(html.classList.contains('vt-theme'), false);
    assert.deepEqual(doc.anims, []);
  });
});

test('switchAppearance：不是 system／light／dark → 不写、不播', async (t) => {
  await withEnv(t, {}, async ({ doc, store }) => {
    await fx.switchAppearance('pwa', 'bogus');
    assert.deepEqual(store.writes, []);
    assert.equal(doc.starts, 0);
  });
});

test('switchAppearance：减少动态效果 → <html> 有 vt-theme、只有 opacity 淡入淡出（200ms）、没有 clip-path、没有 blur、没有光晕元素；finished 后没有 vt-theme', async (t) => {
  await withEnv(t, { reduced: true }, async ({ doc, html, store }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    assert.equal(doc.vts.length, 1);
    assert.ok(html.classList.contains('vt-theme'), '开始就加 vt-theme（old／new 的 animation: none 靠它）');
    const vt = doc.vts[0];
    vt.run();
    assert.equal(html.dataset.theme, 'dark');
    assert.deepEqual(store.writes, [['jz_appearance', 'dark']]);
    assert.equal(glows(doc).length, 0, '没有光晕元素');
    vt.becomeReady();
    await tick();
    assert.deepEqual(doc.anims, [
      { keyframes: { opacity: [1, 0] }, options: { duration: 200, fill: 'forwards', pseudoElement: OLD_ROOT } },
      { keyframes: { opacity: [0, 1] }, options: { duration: 200, fill: 'forwards', pseudoElement: NEW_ROOT } },
    ]);
    assert.ok(html.classList.contains('vt-theme'), '播的时候还在');
    vt.finish();
    await p;
    assert.equal(html.classList.contains('vt-theme'), false);
  });
});

test('switchAppearance：一般 → new(root) clip-path 从右上角 circle(0px at 390px 0px) 到 circle(√(390²+844²)px at 390px 0px)（380ms、easeOutQuad）、blur(12px)→blur(0px)（620ms、ease-out）；浅→深、深→浅圆心一样；旧快照不动', async (t) => {
  for (const [from, pick] of [['light', 'dark'], ['dark', 'light']]) {
    await withEnv(t, { storage: { jz_appearance: from } }, async ({ doc, html }) => {
      html.dataset.theme = from;
      const p = fx.switchAppearance('pwa', pick);
      assert.ok(html.classList.contains('vt-theme'), `${from}→${pick}：开始就加 vt-theme`);
      const vt = doc.vts[0];
      vt.run();
      assert.equal(html.dataset.theme, pick);
      vt.becomeReady();
      await tick();
      assert.deepEqual(animsAt(doc, NEW_ROOT), [
        {
          keyframes: { clipPath: ['circle(0px at 390px 0px)', `circle(${R390}px at 390px 0px)`] },
          options: { duration: 380, easing: EASE_OUT_QUAD, fill: 'forwards', pseudoElement: NEW_ROOT },
        },
        {
          keyframes: { filter: ['blur(12px)', 'blur(0px)'] },
          options: { duration: 620, easing: 'ease-out', fill: 'forwards', pseudoElement: NEW_ROOT },
        },
      ], `${from}→${pick}`);
      assert.deepEqual(animsAt(doc, OLD_ROOT), [], '旧画面快照不动，被新画面盖掉');
      vt.finish();
      await p;
    });
  }
});

test('switchAppearance：光晕 → new(theme-glow) scale(0)→scale(R/200)（380ms、easeOutQuad）、opacity [1,1,0]／offset [0,.55,1] 580ms；元素 left 390px、top 0px、--g1–--g3 ＝ GLOW.b；580ms 后元素自己的 opacity 是 0', async (t) => {
  await withEnv(t, { timers: true }, async ({ doc }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    const vt = doc.vts[0];
    vt.run();
    const gs = glows(doc);
    assert.equal(gs.length, 1);
    const [g] = gs;
    assert.equal(g.tagName, 'DIV');
    assert.equal(g.className, 'theme-glow');
    assert.equal(g.parent, doc.body);
    assert.equal(g.style.left, '390px');
    assert.equal(g.style.top, '0px');
    assert.deepEqual([g.style['--g1'], g.style['--g2'], g.style['--g3']], DESIGN_GLOW.b);
    vt.becomeReady();
    await tick();
    const glowAnims = animsAt(doc, NEW_GLOW);
    assert.deepEqual(glowAnims, [
      {
        keyframes: { transform: ['scale(0)', `scale(${R390 / 200})`] },
        options: { duration: 380, easing: EASE_OUT_QUAD, fill: 'forwards', pseudoElement: NEW_GLOW },
      },
      {
        keyframes: { opacity: [1, 1, 0], offset: [0, 0.55, 1] },
        options: { duration: 580, fill: 'forwards', pseudoElement: NEW_GLOW },
      },
    ]);
    for (const a of glowAnims) {
      for (const k of Object.keys(a.keyframes)) assert.ok(['transform', 'opacity', 'offset'].includes(k), `光晕只动 transform／opacity（${k}）`);
    }
    t.mock.timers.tick(579);
    assert.notEqual(g.style.opacity, '0', '579ms 还没设');
    t.mock.timers.tick(1);
    assert.equal(g.style.opacity, '0', '580ms 元素自己 opacity 0');
    vt.finish();
    await p;
  });
});

test('switchAppearance：开始 transition 之前光晕元素不在 DOM，回呼跑完才在', async (t) => {
  await withEnv(t, {}, async ({ doc }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    assert.equal(doc.vts.length, 1, '前提：开了 transition');
    assert.equal(glows(doc).length, 0, '旧快照里没有光晕');
    doc.vts[0].run();
    assert.equal(glows(doc).length, 1, '回呼跑完才在');
    doc.vts[0].becomeReady();
    doc.vts[0].finish();
    await p;
  });
});

test('switchAppearance：播到一半再按 → 上一个 skipTransition、最后 data-theme 是第二次的；上一个收尾不拿掉第二个的 vt-theme；只剩一个光晕', async (t) => {
  await withEnv(t, {}, async ({ doc, html, store }) => {
    const p1 = fx.switchAppearance('pwa', 'dark');
    const a = doc.vts[0];
    a.run();
    a.becomeReady();
    await tick();
    assert.equal(html.dataset.theme, 'dark');
    const p2 = fx.switchAppearance('pwa', 'light');
    assert.equal(a.skips, 1, '上一个 skipTransition');
    assert.equal(doc.vts.length, 2);
    assert.equal(glows(doc).length, 0, '开始新的之前拿掉旧光晕（不然旧快照里有它、新旧都叫 theme-glow）');
    await tick(); // 上一个的 finished 已经 resolve：它的收尾跑完了
    assert.ok(html.classList.contains('vt-theme'), '上一个收尾时不能拿掉第二个要用的 vt-theme');
    const b = doc.vts[1];
    b.run();
    assert.equal(glows(doc).length, 1, '只有第二个的光晕');
    b.becomeReady();
    await tick();
    b.finish();
    await Promise.all([p1, p2]);
    assert.equal(html.dataset.theme, 'light');
    assert.equal(store.map.get('jz_appearance'), 'light');
    assert.equal(html.classList.contains('vt-theme'), false);
    assert.equal(glows(doc).length, 0);
  });
});

// 整条分支最后审核 I-2b：「最后按的赢」。现在浅色：按「深色」（回呼要下一帧才跑）→ 同一帧内又选回「浅色」或「跟随手机」
// （画面还是浅，走「颜色一样」那条、马上存）→ 第一次的回呼这时才跑。每个 apply（同步那条、回呼里、收尾保险）都要套
// 最后一次要求的值，不是自己闭包里的；不然设定和画面会变成深色（最后按的明明是浅）。
// 画面照现有测试的读法：data-theme（「跟随」会删掉）＋假 window 的 color-scheme（shownTheme 读的）。
test('switchAppearance 最后按的赢：浅色时按「深色」、回呼还没跑就选回「浅色」或「跟随手机」→ 第一次的回呼之后才跑（或回呼没跑就收尾）：最后存的、画面都是最后按的那个', async (t) => {
  const cases = [
    { last: 'light', late: 'run' },
    { last: 'system', late: 'run' },
    { last: 'light', late: 'finish-only' }, // 回呼一直没跑、finished 就来了：收尾保险那条
  ];
  for (const { last, late } of cases) {
    const name = `${last}／${late}`;
    await withEnv(t, { storage: { jz_appearance: 'light' } }, async ({ doc, html, store, win }) => {
      const p1 = fx.switchAppearance('pwa', 'dark');
      assert.equal(doc.vts.length, 1, `${name}：前提：按「深色」开了 transition`);
      const a = doc.vts[0];
      assert.equal(a.ran, false, `${name}：前提：回呼还没跑`);
      if (late === 'finish-only') a.skipTransition = () => { a.skips += 1; }; // 跳过也叫不动回呼
      const p2 = fx.switchAppearance('pwa', last);
      assert.equal(doc.vts.length, 1, `${name}：画面还是浅、颜色一样：没开新的`);
      assert.equal(store.map.get('jz_appearance'), last, `${name}：马上存`);
      if (late === 'run') {
        a.run(); // 第一次的回呼这时才跑（已经跑过就不再跑）
        a.becomeReady();
        await tick();
      }
      a.finish();
      await Promise.all([p1, p2]);
      await tick();
      assert.equal(store.map.get('jz_appearance'), last, `${name}：最后存的是最后按的`);
      assert.equal(html.dataset.theme, last === 'light' ? 'light' : undefined, `${name}：data-theme 跟着最后按的`);
      assert.equal(win.getComputedStyle(html).colorScheme, 'light', `${name}：画面是浅色`);
      assert.equal(html.classList.contains('vt-theme'), false, `${name}：没有 vt-theme`);
      assert.equal(glows(doc).length, 0, `${name}：没有光晕`);
    });
  }
});

test('switchAppearance 最后按的赢：「颜色一样」那条遇到还没结束的深浅色切换 → 叫它的 skipTransition（不播浅→浅的空动效）；正在跑的是开场退场就不叫', async (t) => {
  await withEnv(t, { skipSettles: false }, async ({ doc, store }) => {
    const p1 = fx.switchAppearance('pwa', 'dark');
    const a = doc.vts[0];
    assert.equal(a.skips, 0, '前提：还没跳过');
    const p2 = fx.switchAppearance('pwa', 'light');
    assert.equal(doc.vts.length, 1, '颜色一样：没开新的');
    assert.equal(a.skips, 1, '叫旧切换的 skipTransition 一次');
    a.finish();
    await Promise.all([p1, p2]);
    assert.equal(store.map.get('jz_appearance'), 'light');
  });
  await withEnv(t, {}, async ({ doc }) => {
    const p0 = fx.vtExit({ update: () => {} });
    const e = doc.vts[0];
    const p = fx.switchAppearance('pwa', 'light'); // 画面浅、选浅：颜色一样
    assert.equal(doc.vts.length, 1, '前提：颜色一样，没开新的');
    assert.equal(e.skips, 0, '开场退场不是深浅色切换：不跳过');
    e.run();
    e.becomeReady();
    e.finish();
    await Promise.all([p0, p]);
  });
});

test('switchAppearance：finished 后 <html> 没有 vt-theme、光晕元素不在 DOM；ready reject（被跳过）、callback 丢错也一样清掉，没有 unhandledRejection', async (t) => {
  // finished
  await withEnv(t, {}, async ({ doc, html }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    assert.equal(glows(doc).length, 1);
    vt.finish();
    await p;
    assert.equal(html.classList.contains('vt-theme'), false);
    assert.equal(glows(doc).length, 0);
  });
  // ready reject：还没 ready 就被跳过（例如在背景）
  await withEnv(t, {}, async ({ doc, html }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    doc.vts[0].skipTransition();
    await p;
    assert.equal(html.classList.contains('vt-theme'), false);
    assert.equal(glows(doc).length, 0);
    assert.deepEqual(doc.anims, [], 'ready 没成功就不播');
  });
  // callback 丢错（建光晕时出事）：ready、finished、updateCallbackDone 都 reject
  await withEnv(t, {}, async ({ doc, html }) => {
    doc.body.append = () => { throw new Error('append 丢错'); };
    const p = fx.switchAppearance('pwa', 'dark');
    doc.vts[0].run();
    assert.ok(doc.vts[0].error, '前提：回呼真的丢错了');
    assert.equal(await p, undefined, '不往外丢');
    assert.equal(html.classList.contains('vt-theme'), false);
    assert.equal(glows(doc).length, 0);
  });
  // finished reject
  await withEnv(t, { skipSettles: false }, async ({ doc, html }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    doc.vts[0].run();
    doc.vts[0].becomeReady();
    await tick();
    doc.vts[0].failFinish(new Error('finished reject'));
    await p;
    assert.equal(html.classList.contains('vt-theme'), false);
    assert.equal(glows(doc).length, 0);
  });
});

// 每条路最后都要刚好呼叫一次 setAppearance（它会发 theme-changed，外观页才会重画；方向键选完也一样）
test('switchAppearance：每条路都刚好 setAppearance 一次、promise 一定 resolve（颜色一样、不支援、减少动态、一般、被跳过、回呼丢错、startViewTransition 本身丢错）', async (t) => {
  const paths = [
    { name: '颜色一样', opts: { storage: { jz_appearance: 'light' } }, pick: 'light', sync: true },
    { name: '不支援', opts: { vt: false }, pick: 'dark', sync: true },
    { name: '减少动态', opts: { reduced: true }, pick: 'dark', drive: (vt) => { vt.run(); vt.becomeReady(); vt.finish(); } },
    { name: '一般', opts: {}, pick: 'dark', drive: (vt) => { vt.run(); vt.becomeReady(); vt.finish(); } },
    { name: '被跳过', opts: {}, pick: 'dark', drive: (vt) => { vt.skipTransition(); } },
    {
      name: '回呼丢错', opts: {}, pick: 'dark',
      before: (doc) => { doc.body.append = () => { throw new Error('append 丢错'); }; },
      drive: (vt) => { vt.run(); },
    },
    { name: 'startViewTransition 本身丢错', opts: { startThrows: true }, pick: 'dark', sync: true },
  ];
  for (const path of paths) {
    await withEnv(t, path.opts, async ({ doc, store, html, win }) => {
      path.before?.(doc);
      const p = fx.switchAppearance('pwa', path.pick);
      if (path.sync) assert.equal(store.writes.length, 1, `${path.name}：第一个 await 之前就写了`);
      if (path.drive) {
        assert.equal(doc.vts.length, 1, `${path.name}：前提：开了 transition`);
        path.drive(doc.vts[0]);
      }
      assert.equal(await p, undefined, `${path.name}：resolve`);
      await tick();
      assert.deepEqual(store.writes, [['jz_appearance', path.pick]], `${path.name}：setAppearance 刚好一次`);
      assert.deepEqual(win.fired, ['jizhang:theme-changed'], `${path.name}：theme-changed 一次`);
      assert.equal(html.classList.contains('vt-theme'), false, `${path.name}：没有 vt-theme`);
      assert.equal(glows(doc).length, 0, `${path.name}：没有光晕`);
    });
  }
});

test("Telegram 里每次 switchAppearance 都 haptic('selection')（颜色一样也发）；PWA 不发", async (t) => {
  await withEnv(t, {}, async ({ doc, html, win }) => {
    const buzz = [];
    installTgChrome(fakeWa({ colorScheme: 'light', buzz }), { root: html, win, nav: NAV, defer: (f) => f() });
    await fx.switchAppearance('telegram', 'light'); // 画面浅、选浅：不播
    assert.equal(doc.starts, 0, '前提：颜色一样不播');
    assert.deepEqual(buzz, ['selection']);
    const p = fx.switchAppearance('telegram', 'dark');
    assert.deepEqual(buzz, ['selection', 'selection'], '播的时候也发、只发一次');
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    vt.finish();
    await p;
    assert.equal(html.dataset.theme, 'dark');
    assert.deepEqual(buzz, ['selection', 'selection']);
  });
  // PWA（就算 tg-chrome 装着，也不叫 haptic）
  await withEnv(t, {}, async ({ doc, html, win }) => {
    const buzz = [];
    installTgChrome(fakeWa({ colorScheme: 'light', buzz }), { root: html, win, nav: NAV, defer: (f) => f() });
    await fx.switchAppearance('pwa', 'light');
    const p = fx.switchAppearance('pwa', 'dark');
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    vt.finish();
    await p;
    assert.deepEqual(buzz, []);
  });
});

// ---------------- installTapRelay ----------------
function buttonUnderFinger(doc) {
  const btn = doc.createElement('button');
  const label = doc.createElement('span');
  btn.append(label);
  doc.body.append(btn);
  const got = [];
  btn.addEventListener('click', (e) => { got.push(e); });
  return { btn, label, got };
}

test('installTapRelay：切换深浅色时点到根元素（isTrusted、e.target === documentElement）→ skipTransition 一次；finished 后对 elementFromPoint(同一点).closest(button) 送一个 click，座标一样', async (t) => {
  await withEnv(t, { skipSettles: false }, async ({ doc }) => {
    const off = fx.installTapRelay(doc);
    const { btn, label, got } = buttonUnderFinger(doc);
    doc.pointAt = label;
    const p = fx.switchAppearance('pwa', 'dark');
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    tap(doc, { clientX: 300, clientY: 500 });
    assert.equal(vt.skips, 1, 'skipTransition 一次');
    await tick();
    assert.deepEqual(doc.points, [], 'finished 之前不找按钮');
    vt.finish();
    await tick();
    assert.deepEqual(doc.points, [[300, 500]], '同一点');
    assert.equal(got.length, 1, '送一个 click');
    const [e] = got;
    assert.ok(e instanceof FakeMouseEvent, '用 MouseEvent');
    assert.equal(e.target, btn, '送给 closest 找到的 button 本身，不是手指下的子元素');
    assert.equal(e.type, 'click');
    assert.deepEqual(e.init, { bubbles: true, cancelable: true, clientX: 300, clientY: 500 });
    await p;
    off();
  });
});

test('installTapRelay：没在播、点到的不是根元素、isTrusted 是 false（自己补送的那一下）→ 什么都不做；finished reject 也照样补送；elementFromPoint 回根元素、往上找不到 button → 不送', async (t) => {
  // 没在播
  await withEnv(t, {}, async ({ doc }) => {
    const off = fx.installTapRelay(doc);
    const { label, got } = buttonUnderFinger(doc);
    doc.pointAt = label;
    tap(doc);
    await tick();
    assert.deepEqual(doc.points, []);
    assert.equal(got.length, 0);
    off();
  });
  // 点到的不是根元素、isTrusted false
  await withEnv(t, { skipSettles: false }, async ({ doc }) => {
    const off = fx.installTapRelay(doc);
    const { btn, label, got } = buttonUnderFinger(doc);
    doc.pointAt = label;
    const p = fx.switchAppearance('pwa', 'dark');
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    tap(doc, { target: btn });
    tap(doc, { isTrusted: false });
    assert.equal(vt.skips, 0, '都不跳过');
    // 自己补送的那一下（真的 dispatchEvent 冒泡到 document）也不会再触发
    btn.dispatchEvent(new FakeMouseEvent('click', { bubbles: true }));
    assert.equal(vt.skips, 0);
    vt.finish();
    await p;
    assert.deepEqual(doc.points, []);
    assert.equal(got.length, 1, '只有测试自己送的那一下');
    off();
  });
  // finished reject 也照样补送
  await withEnv(t, { skipSettles: false }, async ({ doc }) => {
    const off = fx.installTapRelay(doc);
    const { label, got } = buttonUnderFinger(doc);
    doc.pointAt = label;
    const p = fx.switchAppearance('pwa', 'dark');
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    tap(doc);
    vt.failFinish(new Error('finished reject'));
    await p;
    await tick();
    assert.equal(got.length, 1);
    off();
  });
  // elementFromPoint 回根元素、往上找不到 button → 不送
  for (const at of ['root', 'no-button']) {
    await withEnv(t, {}, async ({ doc, html }) => {
      const off = fx.installTapRelay(doc);
      const { got } = buttonUnderFinger(doc);
      const sent = []; // 程式送的 click（不是使用者按的），送到哪里都会冒泡到 document
      doc.addEventListener('click', (e) => { if (!e.isTrusted) sent.push(e); });
      const plain = doc.createElement('div');
      doc.body.append(plain);
      doc.pointAt = at === 'root' ? html : plain;
      const p = fx.switchAppearance('pwa', 'dark');
      const vt = doc.vts[0];
      vt.run();
      vt.becomeReady();
      await tick();
      tap(doc);
      await p;
      await tick();
      assert.deepEqual(doc.points, [[300, 500]], `${at}：有找`);
      assert.equal(got.length, 0, `${at}：不送`);
      assert.equal(sent.length, 0, `${at}：哪里都不送`);
      off();
    });
  }
});

test('installTapRelay：vtExit 播的时候点到根元素 → 只 skipTransition 一次、finished 后不送 click；回传的函数呼叫后不再监听', async (t) => {
  await withEnv(t, { skipSettles: false }, async ({ doc }) => {
    const off = fx.installTapRelay(doc);
    const { label, got } = buttonUnderFinger(doc);
    doc.pointAt = label;
    const p = fx.vtExit({ update: () => {} });
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    tap(doc);
    assert.equal(vt.skips, 1, '只结束动画');
    vt.finish();
    await p;
    await tick();
    assert.deepEqual(doc.points, [], '不找按钮');
    assert.equal(got.length, 0, '不补送');
    assert.equal(doc.listeners.length, 1, '挂了一个 click 监听');
    off();
    assert.equal(doc.listeners.length, 0, '拿掉了');
    // 拿掉以后：切换深浅色时点根元素也不跳过
    const p2 = fx.switchAppearance('pwa', 'dark');
    const vt2 = doc.vts[1];
    vt2.run();
    vt2.becomeReady();
    await tick();
    tap(doc);
    assert.equal(vt2.skips, 0);
    vt2.finish();
    await p2;
  });
});

// ---------------- vtExit ----------------
test('vtExit：ready 后 old(root) opacity 1→0、new(root) opacity 0→1 各 260ms（ease）；new(root) blur(12px)→blur(0px) 460ms、没有 transform；跑的时候 <html> 有 vt-splash，finished 后没有', async (t) => {
  await withEnv(t, {}, async ({ doc, html }) => {
    let updates = 0;
    const p = fx.vtExit({ update: () => { updates += 1; } });
    assert.ok(html.classList.contains('vt-splash'), '开始就加 vt-splash');
    assert.equal(doc.vts.length, 1);
    const vt = doc.vts[0];
    vt.run();
    assert.equal(updates, 1);
    vt.becomeReady();
    await tick();
    assert.deepEqual(doc.anims, [
      { keyframes: { opacity: [1, 0] }, options: { duration: 260, easing: 'ease', fill: 'forwards', pseudoElement: OLD_ROOT } },
      { keyframes: { opacity: [0, 1] }, options: { duration: 260, easing: 'ease', fill: 'forwards', pseudoElement: NEW_ROOT } },
      {
        keyframes: { filter: ['blur(12px)', 'blur(0px)'] },
        options: { duration: 460, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'forwards', pseudoElement: NEW_ROOT },
      },
    ]);
    assert.ok(html.classList.contains('vt-splash'), '播的时候还在');
    vt.finish();
    assert.equal(await p, undefined);
    assert.equal(html.classList.contains('vt-splash'), false);
  });
});

test('vtExit：startViewTransition 丢错 → update 照跑、promise resolve、没有 vt-splash；ready reject（被跳过，update 没丢错）→ 一样清掉、resolve', async (t) => {
  await withEnv(t, { startThrows: true }, async ({ html }) => {
    let updates = 0;
    const p = fx.vtExit({ update: () => { updates += 1; } });
    assert.equal(updates, 1, 'update 照跑');
    assert.equal(html.classList.contains('vt-splash'), false);
    assert.equal(await p, undefined);
  });
  await withEnv(t, {}, async ({ doc, html }) => {
    let updates = 0;
    const p = fx.vtExit({ update: () => { updates += 1; } });
    doc.vts[0].skipTransition();
    assert.equal(await p, undefined);
    assert.equal(updates, 1);
    assert.equal(html.classList.contains('vt-splash'), false);
    assert.deepEqual(doc.anims, []);
  });
});

test('vtExit：update 丢错（照浏览器：回呼丢错时 ready、finished 都 reject 同一个错）→ 清掉 vt-splash、vtExit reject 那个错、只 reject 一次、没有 unhandledRejection；后备路里 update 再丢错也 reject 那个错', async (t) => {
  await withEnv(t, {}, async ({ doc, html }) => {
    const boom = new Error('update 丢错');
    const seen = { ok: 0, err: [] };
    const p = fx.vtExit({ update: () => { throw boom; } });
    p.then(() => { seen.ok += 1; }, (e) => { seen.err.push(e); });
    const vt = doc.vts[0];
    vt.run();
    assert.equal(vt.error, boom, '包好的 update 照样把错丢给浏览器（浏览器才会跳过动画）');
    vt.becomeReady();
    vt.finish();
    await tick();
    await tick();
    assert.deepEqual(seen, { ok: 0, err: [boom] }, 'reject 那个错、只一次');
    assert.equal(html.classList.contains('vt-splash'), false);
    assert.deepEqual(doc.anims, []);
  });
  await withEnv(t, { startThrows: true }, async ({ html }) => {
    const boom = new Error('后备路 update 丢错');
    let calls = 0;
    const p = fx.vtExit({ update: () => { calls += 1; throw boom; } });
    await assert.rejects(p, (e) => e === boom);
    assert.equal(calls, 1);
    assert.equal(html.classList.contains('vt-splash'), false);
  });
});

// ---------------- vtExit 保险计时（整条分支最后审核 I-1） ----------------
// 主屏幕 App 冷启动走缩卡时，finished 一直不来（例如缩卡那 0.5 秒里切到背景）：boot 停住不注册 Service Worker、
// 「正在跑」不清（之后每次点根元素都去跳过它）、vt-splash 不拿掉。heroMs＋VT_SPARE_MS 后自己 skipTransition 再收尾。
// skipSettles: false 的假 transition：skipTransition 会跑回呼，但 finished 不会自己来（同「切到背景」）。
const SPARE_MS = 1500;
const SPARE_WAIT = 500 + SPARE_MS; // SPLASH_FX.heroMs＋VT_SPARE_MS

test('vtExit 保险：VT_SPARE_MS 是 1500（export 给测试用）', () => {
  assert.equal(fx.VT_SPARE_MS, SPARE_MS);
  assert.equal(fx.SPLASH_FX.heroMs + fx.VT_SPARE_MS, SPARE_WAIT);
});

test('vtExit 保险：finished 一直不来 → heroMs＋VT_SPARE_MS（2000ms）后 resolve、1999ms 还在等；先叫 skipTransition；vt-splash 拿掉；「正在跑」已清（之后点根元素不再去跳过旧的）；update 丢错照样 reject 那个错', async (t) => {
  await withEnv(t, { timers: true, skipSettles: false }, async ({ doc, html }) => {
    const off = fx.installTapRelay(doc);
    let updates = 0;
    let done = 0;
    const p = fx.vtExit({ update: () => { updates += 1; } });
    p.then(() => { done += 1; });
    const vt = doc.vts[0];
    t.mock.timers.tick(SPARE_WAIT - 1);
    await tick();
    assert.equal(done, 0, `${SPARE_WAIT - 1}ms 还在等`);
    assert.equal(vt.skips, 0, '还没到：不跳过');
    assert.ok(html.classList.contains('vt-splash'), '还没到：vt-splash 还在');
    t.mock.timers.tick(1);
    await tick();
    assert.equal(done, 1, `${SPARE_WAIT}ms resolve`);
    assert.equal(await p, undefined);
    assert.equal(vt.skips, 1, '先叫 skipTransition');
    assert.equal(updates, 1, 'skipTransition 跑到回呼：update 一次');
    assert.equal(html.classList.contains('vt-splash'), false, 'vt-splash 拿掉');
    tap(doc);
    assert.equal(vt.skips, 1, '「正在跑」已清：点根元素不再去跳过旧的');
    off();
  });
  // 保险到时 skipTransition 才跑到回呼、update 丢错 → 照样 reject 那个错、只一次
  await withEnv(t, { timers: true, skipSettles: false }, async ({ html }) => {
    const boom = new Error('update 丢错');
    const seen = [];
    const p = fx.vtExit({ update: () => { throw boom; } });
    p.then(() => { seen.push('ok'); }, (e) => { seen.push(e); });
    t.mock.timers.tick(SPARE_WAIT);
    await tick();
    await tick();
    assert.deepEqual(seen, [boom], 'reject 那个错、只一次');
    assert.equal(html.classList.contains('vt-splash'), false);
  });
});

test('vtExit 保险：计时之前 finished 就来 → 照旧马上收尾；之后计时到了不再做事（不 skipTransition、不再取消动画）', async (t) => {
  await withEnv(t, { timers: true }, async ({ doc, html }) => {
    const p = fx.vtExit({ update: () => {} });
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    vt.finish();
    assert.equal(await p, undefined, 'finished 一来就 resolve（不等计时）');
    assert.equal(html.classList.contains('vt-splash'), false);
    assert.deepEqual(doc.handles.map((h) => h.cancels), [1, 1, 1], '前提：收尾取消了 3 个动画');
    t.mock.timers.tick(SPARE_WAIT);
    await tick();
    assert.equal(vt.skips, 0, '计时到了不再 skipTransition');
    assert.deepEqual(doc.handles.map((h) => h.cancels), [1, 1, 1], '不再收尾第二次');
  });
});

test('vtExit 保险接 splashExitHome：计时先到（跳过也叫不动回呼）→ 首页由 splash 的保险画一次（morph false）、开场移除；之后浏览器才叫回呼 → 不再画第二次', async (t) => {
  await withEnv(t, { timers: true, skipSettles: false }, async ({ doc }) => {
    try {
      const el = doc.createElement('div');
      el.ownerDocument = doc;
      doc.body.append(el);
      const ends = [];
      startSplash({
        el, reduced: () => false, vt: () => true, exitFx: fx.vtExit, waitLetters: () => 0, onEnd: () => { ends.push('end'); },
      });
      const homes = [];
      const errors = [];
      let resolved = 0;
      splashExitHome((exit) => { homes.push(exit.morph); }, { morph: true, onError: (e) => { errors.push(e); } })
        .then(() => { resolved += 1; });
      await tick();
      t.mock.timers.tick(SPLASH_HOLD_MS); // ready：字出完（0）＋停 0.3 秒
      await tick();
      assert.equal(doc.vts.length, 1, '前提：走缩卡（vtExit）');
      const vt = doc.vts[0];
      vt.skipTransition = () => { vt.skips += 1; }; // 在背景：跳过也叫不动回呼，finished 也不来
      t.mock.timers.tick(SPARE_WAIT);
      await tick();
      await tick();
      assert.equal(vt.skips, 1, '保险到了先 skipTransition');
      assert.deepEqual(homes, [false], '首页由 splash 的保险画一次（不是缩卡那次）');
      assert.deepEqual(ends, ['end'], 'onEnd 一次');
      assert.equal(el.parent, null, '开场移除');
      assert.equal(resolved, 1, 'splashExitHome resolve（boot 往下走）');
      vt.run(); // 浏览器之后才叫回呼
      assert.deepEqual(homes, [false], '不再画第二次');
      assert.deepEqual(ends, ['end'], 'onEnd 还是一次');
      assert.deepEqual(errors, []);
    } finally {
      _resetSplash();
    }
  });
});

// ---------------- 收尾取消动画（裁定 9-4） ----------------
// fill: 'forwards' 的动画结束后还一直生效，下一次转场新建同名伪元素时又套上去（Task 9 v4 实测：先跑 vtExit 或用减少动态切过一次，
// 下次切换 old(root) opacity 是 0、圆外看不到旧画面）。收尾时要把这次自己建的动画逐个 cancel()；太早取消（ready 后马上）动画就不播。
const cancelCounts = (doc) => doc.handles.map((h) => h.cancels);
const live = (doc) => doc.handles.filter((h) => h.cancels === 0);

test('收尾取消：switchAppearance 一般 → ready 后 4 个动画都还在（没提早取消）；finished 后每个刚好 cancel 一次', async (t) => {
  await withEnv(t, {}, async ({ doc }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    await tick();
    assert.equal(doc.handles.length, 4, '前提：建了 4 个动画');
    assert.deepEqual(cancelCounts(doc), [0, 0, 0, 0], '播的时候不能取消');
    vt.finish();
    await p;
    assert.deepEqual(cancelCounts(doc), [1, 1, 1, 1]);
  });
});

test('收尾取消：switchAppearance 减少动态 → 2 个淡入淡出 ready 后还在；finished 后每个刚好 cancel 一次', async (t) => {
  await withEnv(t, { reduced: true }, async ({ doc }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    await tick();
    assert.deepEqual(doc.handles.map((h) => h.pseudo), [OLD_ROOT, NEW_ROOT], '前提：建了 2 个动画');
    assert.deepEqual(cancelCounts(doc), [0, 0], '播的时候不能取消');
    vt.finish();
    await p;
    assert.deepEqual(cancelCounts(doc), [1, 1]);
  });
});

test('收尾取消：switchAppearance finished reject、播到一半被跳过 → 自己的动画都 cancel；被跳过的那个收尾不取消第二个正在播的动画', async (t) => {
  await withEnv(t, { skipSettles: false }, async ({ doc }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    doc.vts[0].run();
    doc.vts[0].becomeReady();
    await tick();
    assert.deepEqual(cancelCounts(doc), [0, 0, 0, 0], '前提：播的时候还在');
    doc.vts[0].failFinish(new Error('finished reject'));
    await p;
    assert.deepEqual(cancelCounts(doc), [1, 1, 1, 1]);
  });
  await withEnv(t, {}, async ({ doc }) => {
    const p1 = fx.switchAppearance('pwa', 'dark');
    const a = doc.vts[0];
    a.run();
    a.becomeReady();
    await tick();
    const first = doc.handles.slice();
    assert.equal(first.length, 4, '前提：第一个建了 4 个动画');
    const p2 = fx.switchAppearance('pwa', 'light');
    await tick();
    assert.deepEqual(first.map((h) => h.cancels), [1, 1, 1, 1], '第一个被跳过，收尾时取消自己的');
    const b = doc.vts[1];
    b.run();
    b.becomeReady();
    await tick();
    await tick();
    const second = doc.handles.slice(4);
    assert.equal(second.length, 4, '前提：第二个建了 4 个动画');
    assert.deepEqual(second.map((h) => h.cancels), [0, 0, 0, 0], '第二个还在播：不能被第一个的收尾取消');
    b.finish();
    await Promise.all([p1, p2]);
    assert.deepEqual(second.map((h) => h.cancels), [1, 1, 1, 1]);
  });
  // 被跳过的那个比较晚才结束（第二个的动画已经建好）：它的收尾只取消自己的
  await withEnv(t, { skipSettles: false }, async ({ doc }) => {
    const p1 = fx.switchAppearance('pwa', 'dark');
    const a = doc.vts[0];
    a.run();
    a.becomeReady();
    await tick();
    const first = doc.handles.slice();
    assert.equal(first.length, 4, '前提：第一个建了 4 个动画');
    const p2 = fx.switchAppearance('pwa', 'light');
    assert.equal(a.skips, 1, '前提：第一个被跳过');
    const b = doc.vts[1];
    b.run();
    b.becomeReady();
    await tick();
    await tick();
    const second = doc.handles.slice(4);
    assert.equal(second.length, 4, '前提：第二个建了 4 个动画');
    a.finish();
    await p1;
    assert.deepEqual(first.map((h) => h.cancels), [1, 1, 1, 1], '第一个收尾时取消自己的');
    assert.deepEqual(second.map((h) => h.cancels), [0, 0, 0, 0], '第二个还在播：不能被第一个的收尾取消');
    b.finish();
    await p2;
    assert.deepEqual(second.map((h) => h.cancels), [1, 1, 1, 1]);
  });
});

test('收尾取消：switchAppearance 每条路收尾后都没有还生效的动画（颜色一样、不支援、减少动态、一般、被跳过、回呼丢错、startViewTransition 本身丢错）', async (t) => {
  const paths = [
    { name: '颜色一样', opts: { storage: { jz_appearance: 'light' } }, pick: 'light', made: 0 },
    { name: '不支援', opts: { vt: false }, pick: 'dark', made: 0 },
    { name: '减少动态', opts: { reduced: true }, pick: 'dark', made: 2, drive: (vt) => { vt.run(); vt.becomeReady(); vt.finish(); } },
    { name: '一般', opts: {}, pick: 'dark', made: 4, drive: (vt) => { vt.run(); vt.becomeReady(); vt.finish(); } },
    { name: '被跳过', opts: {}, pick: 'dark', made: 0, drive: (vt) => { vt.skipTransition(); } },
    {
      name: '回呼丢错', opts: {}, pick: 'dark', made: 0,
      before: (doc) => { doc.body.append = () => { throw new Error('append 丢错'); }; },
      drive: (vt) => { vt.run(); },
    },
    { name: 'startViewTransition 本身丢错', opts: { startThrows: true }, pick: 'dark', made: 0 },
  ];
  for (const path of paths) {
    await withEnv(t, path.opts, async ({ doc }) => {
      path.before?.(doc);
      const p = fx.switchAppearance('pwa', path.pick);
      if (path.drive) path.drive(doc.vts[0]);
      assert.equal(await p, undefined, `${path.name}：resolve`);
      await tick();
      assert.equal(doc.handles.length, path.made, `${path.name}：前提：建了 ${path.made} 个动画`);
      assert.deepEqual(live(doc), [], `${path.name}：收尾后没有还生效的动画`);
    });
  }
});

test('收尾取消：vtExit → ready 后 3 个动画都还在；finished 成功、finished reject、播到一半被跳过，收尾后每个刚好 cancel 一次', async (t) => {
  await withEnv(t, {}, async ({ doc }) => {
    const p = fx.vtExit({ update: () => {} });
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    await tick();
    assert.deepEqual(doc.handles.map((h) => h.pseudo), [OLD_ROOT, NEW_ROOT, NEW_ROOT], '前提：建了 3 个动画');
    assert.deepEqual(cancelCounts(doc), [0, 0, 0], '播的时候不能取消');
    vt.finish();
    assert.equal(await p, undefined);
    assert.deepEqual(cancelCounts(doc), [1, 1, 1]);
  });
  await withEnv(t, { skipSettles: false }, async ({ doc }) => {
    const p = fx.vtExit({ update: () => {} });
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    assert.deepEqual(cancelCounts(doc), [0, 0, 0], '前提：播的时候还在');
    vt.failFinish(new Error('finished reject'));
    assert.equal(await p, undefined, 'update 没丢错：照样 resolve');
    assert.deepEqual(cancelCounts(doc), [1, 1, 1]);
  });
  await withEnv(t, {}, async ({ doc }) => {
    const p = fx.vtExit({ update: () => {} });
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    assert.deepEqual(cancelCounts(doc), [0, 0, 0], '前提：播的时候还在');
    vt.skipTransition();
    assert.equal(await p, undefined);
    assert.deepEqual(cancelCounts(doc), [1, 1, 1]);
  });
});

test('收尾取消：先跑一次 vtExit（或用减少动态切过一次），再切换 → 第二次 ready 时只剩这次自己的动画（没有 old(root) 的遗留，旧画面不会停在 opacity 0）；全部结束后没有遗留', async (t) => {
  await withEnv(t, {}, async ({ doc }) => {
    const p0 = fx.vtExit({ update: () => {} });
    doc.vts[0].run();
    doc.vts[0].becomeReady();
    await tick();
    doc.vts[0].finish();
    await p0;
    const p = fx.switchAppearance('pwa', 'dark');
    const vt = doc.vts[1];
    vt.run();
    vt.becomeReady();
    await tick();
    await tick();
    assert.deepEqual(live(doc).map((h) => h.pseudo), [NEW_ROOT, NEW_ROOT, NEW_GLOW, NEW_GLOW], '只剩这次切换自己的 4 个');
    vt.finish();
    await p;
    assert.deepEqual(live(doc), []);
  });
  await withEnv(t, { reduced: true }, async ({ doc, win }) => {
    const p0 = fx.switchAppearance('pwa', 'dark');
    doc.vts[0].run();
    doc.vts[0].becomeReady();
    await tick();
    doc.vts[0].finish();
    await p0;
    assert.equal(doc.handles.length, 2, '前提：减少动态建了 2 个');
    win.state.reduced = false;
    const p = fx.switchAppearance('pwa', 'light');
    const vt = doc.vts[1];
    vt.run();
    vt.becomeReady();
    await tick();
    await tick();
    assert.deepEqual(live(doc).map((h) => h.pseudo), [NEW_ROOT, NEW_ROOT, NEW_GLOW, NEW_GLOW], '只剩这次切换自己的 4 个');
    vt.finish();
    await p;
    assert.deepEqual(live(doc), []);
  });
});

test('收尾取消：cancel() 丢错 → 其他照样取消；switchAppearance、vtExit 照样 resolve，class、光晕照样清掉，没有 unhandledRejection', async (t) => {
  await withEnv(t, { cancelThrows: true }, async ({ doc, html }) => {
    const p = fx.switchAppearance('pwa', 'dark');
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    vt.finish();
    assert.equal(await p, undefined);
    assert.deepEqual(cancelCounts(doc), [1, 1, 1, 1], '一个丢错不影响其他');
    assert.equal(html.classList.contains('vt-theme'), false);
    assert.equal(glows(doc).length, 0);
  });
  await withEnv(t, { cancelThrows: true }, async ({ doc, html }) => {
    const p = fx.vtExit({ update: () => {} });
    const vt = doc.vts[0];
    vt.run();
    vt.becomeReady();
    await tick();
    vt.finish();
    assert.equal(await p, undefined);
    assert.deepEqual(cancelCounts(doc), [1, 1, 1], '一个丢错不影响其他');
    assert.equal(html.classList.contains('vt-splash'), false);
  });
});

// ---------------- CSS ----------------
const decls = (body) => body.split(';').map((s) => s.trim()).filter(Boolean);
const seconds = (body, prop) => {
  const m = new RegExp(`(?:^|;)\\s*${prop}:\\s*(\\d*\\.?\\d+)s\\s*(?:;|$)`).exec(body);
  assert.ok(m, `找不到 ${prop}`);
  return Math.round(Number(m[1]) * 1000);
};

test('css：:root.vt-theme、:root.vt-splash 后面直接接 ::view-transition-（中间没有空格）；old／new(root) animation: none＋mix-blend-mode: normal；new(theme-glow) animation: none', () => {
  const uses = [...css.matchAll(/vt-(theme|splash)/g)];
  assert.ok(uses.length >= 7, `前提：找得到这些规则（现在 ${uses.length} 处）`);
  for (const m of uses) {
    assert.match(css.slice(m.index - 6, m.index + 40), /^:root\.vt-(theme|splash)::view-transition-/, `第 ${m.index} 字：${css.slice(m.index - 6, m.index + 40)}`);
  }
  assert.doesNotMatch(css, /\.vt-(theme|splash)\s+::/, '写成后代选择器会对不到');
  for (const cls of ['vt-theme', 'vt-splash']) {
    const body = blockAfter(css, `\n:root.${cls}::view-transition-old(root), :root.${cls}::view-transition-new(root) {`);
    assert.deepEqual(decls(body), ['animation: none', 'mix-blend-mode: normal'], cls);
  }
  assert.deepEqual(decls(blockAfter(css, '\n:root.vt-theme::view-transition-new(theme-glow) {')), ['animation: none']);
});

test('css：vt-splash 的 group(hero) 时长＝SPLASH_FX.heroMs、曲线 cubic-bezier(.2, .8, .2, 1)；old(splash-word) 时长＝SPLASH_FX.wordMs', () => {
  const hero = blockAfter(css, '\n:root.vt-splash::view-transition-group(hero) {');
  assert.equal(seconds(hero, 'animation-duration'), fx.SPLASH_FX.heroMs);
  const ease = /animation-timing-function:\s*cubic-bezier\(([^)]*)\)/.exec(hero);
  assert.ok(ease, '有 animation-timing-function');
  assert.deepEqual(ease[1].split(',').map(Number), [0.2, 0.8, 0.2, 1]);
  assert.equal(decls(hero).length, 2, '只有这两条');
  const word = blockAfter(css, '\n:root.vt-splash::view-transition-old(splash-word) {');
  assert.equal(seconds(word, 'animation-duration'), fx.SPLASH_FX.wordMs);
  assert.equal(decls(word).length, 1);
});

test('css：.theme-glow 400px、-200px、view-transition-name: theme-glow、渐层 86%／92%／96.5%／99%／100%（样品 .glow）', () => {
  assert.deepEqual(decls(blockAfter(css, '\n.theme-glow {')), [
    'position: fixed',
    'width: 400px',
    'height: 400px',
    'margin: -200px 0 0 -200px',
    'border-radius: 50%',
    'pointer-events: none',
    'view-transition-name: theme-glow',
    'background: radial-gradient(circle closest-side, transparent 86%, var(--g1) 92%, var(--g2) 96.5%, var(--g3) 99%, transparent 100%)',
  ]);
});

// ---------------- 接线（读原文） ----------------
test('app.js：boot() 一开始呼叫一次 installTapRelay()（import 自 ./view-fx.js）', () => {
  const app = stripComments(read('js/app.js'));
  assert.match(app, /^import \{ installTapRelay \} from '\.\/view-fx\.js';$/m);
  const head = 'async function boot() {';
  const a = app.indexOf(head);
  assert.ok(a >= 0, '找不到 async function boot() {');
  const b = app.indexOf('\n}\n', a);
  assert.ok(b > a, '找不到 boot 的结尾');
  const body = app.slice(a + head.length, b);
  assert.match(body, /^\s*installTapRelay\(\);/, 'boot 的第一句');
  assert.equal(app.split('installTapRelay(').length - 1, 1, '整个 app.js 只呼叫一次');
});

test('外观页：onPick 默认走 switchAppearance（import 自 ../view-fx.js），不再直接 setAppearance', () => {
  const src = stripComments(read('js/ui/appearance-page.js'));
  assert.match(src, /^import \{ switchAppearance \} from '\.\.\/view-fx\.js';$/m);
  assert.match(src, /onPick = \(pref\) => switchAppearance\(platform, pref\)/);
  assert.doesNotMatch(src, /\bsetAppearance\b/);
});

test('sw.js 离线清单有 view-fx.js（一行一个、两格缩排）', () => {
  assert.match(read('sw.js'), /\n {2}'\.\/js\/view-fx\.js',\n/);
});

// ---------------- 护栏：滤镜的 blur 只准在 js/view-fx.js ----------------
// 量法：去掉注释（JS 用上面的去注释工具；CSS 只有 /* */），CSS 再去掉 backdrop-filter 整个宣告（5 处毛玻璃，
// 照 tests/theme-tokens.test.js:117）；一行里「blur( 后面紧接数字或 ${」或「同一行有 filter 又有 blur(」就算。
// 输入框失焦的 .blur() 不算（括号里是空的、同一行没有 filter）。
function blurLines(src, kind) {
  const s = kind === 'css'
    ? src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/backdrop-filter\s*:[^;]*/g, '')
    : stripComments(src);
  const hits = [];
  s.split('\n').forEach((line, k) => {
    if (/blur\(\s*(?:\d|\$\{)/.test(line) || (/filter/.test(line) && /blur\(/.test(line))) hits.push(k + 1);
  });
  return hits;
}
function sourceFiles(dir) {
  return readdirSync(new URL(`${dir}/`, ROOT), { recursive: true })
    .map((f) => `${dir}/${String(f).split('\\').join('/')}`)
    .filter((f) => f.endsWith('.js') || f.endsWith('.css'))
    .sort();
}

test('护栏量法自我检查：滤镜的 blur 抓得到；.blur()、backdrop-filter、注释里的不算', () => {
  assert.deepEqual(blurLines("a.animate({ filter: ['blur(12px)', 'blur(0px)'] });", 'js'), [1]);
  assert.deepEqual(blurLines('const f = `blur(${n}px)`;', 'js'), [1]);
  assert.deepEqual(blurLines("el.style.filter = 'blur(' + n + 'px)';", 'js'), [1]);
  assert.deepEqual(blurLines('.x { filter: blur(var(--b)); }', 'css'), [1]);
  assert.deepEqual(blurLines('.x {\n  filter: blur(4px);\n}', 'css'), [2]);
  assert.deepEqual(blurLines('input.blur();\n// filter: blur(4px)\n/* blur(4px) */', 'js'), []);
  assert.deepEqual(blurLines('.a { -webkit-backdrop-filter: saturate(180%) blur(20px); backdrop-filter: saturate(180%) blur(20px); }', 'css'), []);
  assert.deepEqual(blurLines('/* filter: blur(4px) */\n.b { color: red; }', 'css'), []);
});

test('护栏：js/ 与 css/ 底下，只有 js/view-fx.js 出现滤镜的 blur', () => {
  const files = [...sourceFiles('js'), ...sourceFiles('css')];
  assert.ok(files.length > 50, `前提：扫到 js/、css/（现在 ${files.length} 个档）`);
  for (const f of ['js/app.js', 'js/ui/settings.js', 'css/app.css']) assert.ok(files.includes(f), `没扫到 ${f}`);
  const bad = [];
  for (const f of files) {
    if (f === 'js/view-fx.js') continue;
    for (const n of blurLines(read(f), f.endsWith('.css') ? 'css' : 'js')) bad.push(`${f}:${n}`);
  }
  assert.deepEqual(bad, []);
  // 对照：输入框失焦的 .blur() 真的在被扫的档里（不算）
  assert.ok(files.some((f) => f.endsWith('.js') && /\.blur\(\)/.test(read(f))), 'js/ 里有 .blur()（不算）');
});

test('护栏对照组：js/view-fx.js 自己的滤镜 blur 量得到（切换深浅色、开场退场）', () => {
  assert.ok(blurLines(read('js/view-fx.js'), 'js').length >= 2, 'view-fx.js 里至少两处');
});
