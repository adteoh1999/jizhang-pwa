// 第 6 件 Task 1：js/appearance.js（外观设定读写、套到 <html> 与 theme-color、读画面现在是深还是浅）。
// 全部用假的 storage／root／doc／win；颜色一律从 TG_SKY_TOP 取，不写死。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APPEARANCE_KEYS, THEME_COLOR_FOLLOWS_CHOICE, readAppearance, writeAppearance, systemPrefersDark, followDark,
  effectiveTheme, shownTheme, appearanceLabel, applyAppearance, setAppearance, syncThemeColor, tintTop,
} from '../js/appearance.js';
import { TG_SKY_TOP } from '../js/tg-chrome.js';
import { light, attrDark } from './helpers/css-tokens.js';
import { TONES } from '../js/pocket.js';

function fakeStorage(init = {}, { throws = false } = {}) {
  const m = new Map(Object.entries(init));
  const bad = () => { throw new Error('SecurityError'); };
  return {
    map: m,
    getItem: throws ? bad : (k) => (m.has(k) ? m.get(k) : null),
    setItem: throws ? bad : (k, v) => { m.set(k, String(v)); },
  };
}

function fakeMeta(media, content) {
  const attrs = { name: 'theme-color', media, content };
  return {
    media, attrs,
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
  };
}

// 假 root 用 dataset；假 doc 的 querySelectorAll 只认 theme-color 那两个 meta（跟 index.html 一样，浅色那个在前）
function fakeDom() {
  const metas = [
    fakeMeta('(prefers-color-scheme: light)', TG_SKY_TOP.light),
    fakeMeta('(prefers-color-scheme: dark)', TG_SKY_TOP.dark),
  ];
  const root = { dataset: {} };
  const doc = { querySelectorAll: (sel) => (sel === 'meta[name="theme-color"]' ? metas : []) };
  const events = [];
  const win = { dispatchEvent: (e) => { events.push(e.type); return true; } };
  return { metas, root, doc, win, events, deps: { root, doc, win } };
}

const contents = (metas) => metas.map((m) => m.attrs.content);
const LIGHT = TG_SKY_TOP.light;
const DARK = TG_SKY_TOP.dark;
// 选了浅／深时两个 meta 应该是什么：跟着状态栏退路常数走（true → 都是选的颜色；false → 维持手机的颜色）。
// 期待值不写死 true：常数改 false 时这档跟着改期待，内嵌 script 没跟着改的话 tests/appearance-inline 会红（审核 Minor 2）。
const chosenMetas = (pref, follows = THEME_COLOR_FOLLOWS_CHOICE) => (follows ? [TG_SKY_TOP[pref], TG_SKY_TOP[pref]] : [LIGHT, DARK]);

// ---------- 读写 ----------
test("readAppearance：没存、怪值（'blue'、''）、storage.getItem 丢错 → 'system'", () => {
  assert.equal(readAppearance('pwa', fakeStorage()), 'system');
  assert.equal(readAppearance('telegram', fakeStorage()), 'system');
  for (const v of ['blue', '', 'DARK', ' dark', 'null']) {
    assert.equal(readAppearance('pwa', fakeStorage({ jz_appearance: v })), 'system', v);
    assert.equal(readAppearance('telegram', fakeStorage({ jz_appearance_tg: v })), 'system', v);
  }
  assert.equal(readAppearance('pwa', fakeStorage({}, { throws: true })), 'system');
  assert.equal(readAppearance('pwa', null), 'system');
  assert.equal(readAppearance('pwa', {}), 'system', '没有 getItem');
});

test('readAppearance：pwa 读 jz_appearance、telegram 读 jz_appearance_tg，互不影响', () => {
  assert.deepEqual(APPEARANCE_KEYS, { pwa: 'jz_appearance', telegram: 'jz_appearance_tg' });
  const both = fakeStorage({ jz_appearance: 'dark', jz_appearance_tg: 'light' });
  assert.equal(readAppearance('pwa', both), 'dark');
  assert.equal(readAppearance('telegram', both), 'light');
  assert.equal(readAppearance('telegram', fakeStorage({ jz_appearance: 'dark' })), 'system', '只有 PWA 的键');
  assert.equal(readAppearance('pwa', fakeStorage({ jz_appearance_tg: 'dark' })), 'system', '只有 Telegram 的键');
});

test('writeAppearance：只收 system／light／dark；setItem 丢错回 false', () => {
  for (const v of ['system', 'light', 'dark']) {
    const s = fakeStorage();
    assert.equal(writeAppearance('pwa', v, s), true, v);
    assert.deepEqual([...s.map], [['jz_appearance', v]], v);
    const t = fakeStorage();
    assert.equal(writeAppearance('telegram', v, t), true, v);
    assert.deepEqual([...t.map], [['jz_appearance_tg', v]], v);
  }
  for (const v of ['blue', '', 'DARK', null, undefined, 1, {}]) {
    const s = fakeStorage();
    assert.equal(writeAppearance('pwa', v, s), false, String(v));
    assert.equal(s.map.size, 0, `不合格的值不写：${String(v)}`);
  }
  assert.equal(writeAppearance('pwa', 'dark', fakeStorage({}, { throws: true })), false);
  assert.equal(writeAppearance('pwa', 'dark', null), false);
  assert.equal(writeAppearance('pwa', 'dark', {}), false, '没有 setItem');
});

test("readAppearance／writeAppearance 不给 storage：取 localStorage 本身丢错 → 'system'／false，不丢错；拿得到就用它", () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
    assert.equal(readAppearance('pwa'), 'system');
    assert.equal(writeAppearance('pwa', 'dark'), false);
    const s = fakeStorage({ jz_appearance_tg: 'dark' });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { return s; } });
    assert.equal(readAppearance('telegram'), 'dark');
    assert.equal(writeAppearance('pwa', 'light'), true);
    assert.equal(s.map.get('jz_appearance'), 'light');
  } finally {
    if (had) Object.defineProperty(globalThis, 'localStorage', had);
    else delete globalThis.localStorage;
  }
});

// ---------- 深浅 ----------
test("effectiveTheme：system＋true → 'dark'；light 永远 'light'；dark 永远 'dark'", () => {
  assert.equal(effectiveTheme('system', true), 'dark');
  assert.equal(effectiveTheme('system', false), 'light');
  for (const f of [true, false]) {
    assert.equal(effectiveTheme('light', f), 'light');
    assert.equal(effectiveTheme('dark', f), 'dark');
  }
  assert.equal(effectiveTheme('blue', true), 'dark', '怪值当「跟随」');
  assert.equal(effectiveTheme(undefined, false), 'light', '怪值当「跟随」');
});

test("systemPrefersDark／followDark('pwa')：matchMedia 说深色 → true；没有 matchMedia、丢错 → false", () => {
  const asked = [];
  const winOf = (matches) => {
    const w = {
      matchMedia(q) {
        if (this !== w) throw new TypeError('Illegal invocation'); // 浏览器的 matchMedia 要用 window 呼叫
        asked.push(q);
        return { matches };
      },
    };
    return w;
  };
  assert.equal(systemPrefersDark(winOf(true)), true);
  assert.equal(systemPrefersDark(winOf(false)), false);
  assert.deepEqual(asked, ['(prefers-color-scheme: dark)', '(prefers-color-scheme: dark)']);
  assert.equal(systemPrefersDark({}), false);
  assert.equal(systemPrefersDark({ matchMedia() { throw new Error('x'); } }), false);
  assert.equal(systemPrefersDark({ matchMedia: () => null }), false);
  assert.equal(systemPrefersDark(null), false);
  assert.equal(systemPrefersDark(), false, 'Node 没有 window');
  const had = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    globalThis.window = winOf(true);
    assert.equal(followDark('pwa'), true);
    globalThis.window = winOf(false);
    assert.equal(followDark('pwa'), false);
  } finally {
    if (had) Object.defineProperty(globalThis, 'window', had);
    else delete globalThis.window;
  }
});

test('appearanceLabel：pwa system →「跟随手机」；telegram system →「跟随 Telegram」；light「浅色」；dark「深色」', () => {
  assert.equal(appearanceLabel('system', 'pwa'), '跟随手机');
  assert.equal(appearanceLabel('system', 'telegram'), '跟随 Telegram');
  for (const p of ['pwa', 'telegram']) {
    assert.equal(appearanceLabel('light', p), '浅色', p);
    assert.equal(appearanceLabel('dark', p), '深色', p);
  }
});

// ---------- 套用 ----------
test("applyAppearance：dark → data-theme='dark'，两个 theme-color 都等于 TG_SKY_TOP.dark；再 system → 没有 data-theme，两个 meta 各回 TG_SKY_TOP.light／.dark", () => {
  // 两个 meta 的期待跟着 THEME_COLOR_FOLLOWS_CHOICE 走（默认 true＝都等于 TG_SKY_TOP.dark）；false 那条路见「themeColorFollowsChoice 可注入」那条
  const d = fakeDom();
  applyAppearance('dark', d.deps);
  assert.equal(d.root.dataset.theme, 'dark');
  assert.deepEqual(contents(d.metas), chosenMetas('dark'));
  applyAppearance('system', d.deps);
  assert.equal('theme' in d.root.dataset, false, '跟随：删掉 data-theme');
  assert.deepEqual(contents(d.metas), [TG_SKY_TOP.light, TG_SKY_TOP.dark]);
  applyAppearance('light', d.deps);
  assert.equal(d.root.dataset.theme, 'light');
  assert.deepEqual(contents(d.metas), chosenMetas('light'));
  applyAppearance('blue', d.deps);
  assert.equal('theme' in d.root.dataset, false, '怪值当「跟随」');
  assert.deepEqual(contents(d.metas), [TG_SKY_TOP.light, TG_SKY_TOP.dark]);
});

test('applyAppearance：发出 jizhang:theme-changed；doc 没有 querySelectorAll 也不丢错', () => {
  const d = fakeDom();
  applyAppearance('light', d.deps);
  assert.deepEqual(d.events, ['jizhang:theme-changed']);
  applyAppearance('system', d.deps);
  assert.deepEqual(d.events, ['jizhang:theme-changed', 'jizhang:theme-changed']);

  const e = fakeDom();
  assert.doesNotThrow(() => applyAppearance('dark', { root: e.root, doc: {}, win: e.win }));
  assert.equal(e.root.dataset.theme, 'dark');
  assert.deepEqual(e.events, ['jizhang:theme-changed'], 'meta 那步出错，照样发事件');

  const f = fakeDom();
  assert.doesNotThrow(() => applyAppearance('dark', { root: null, doc: f.doc, win: f.win }));
  assert.deepEqual(contents(f.metas), chosenMetas('dark'), 'root 坏掉，meta 照样改');
  assert.deepEqual(f.events, ['jizhang:theme-changed']);

  assert.doesNotThrow(() => applyAppearance('dark', { root: null, doc: null, win: null }));
  assert.doesNotThrow(() => applyAppearance('dark', { win: { dispatchEvent() { throw new Error('x'); } } }));
  assert.doesNotThrow(() => applyAppearance('system'), 'Node 没有 document／window');
  const g = fakeDom();
  assert.doesNotThrow(() => applyAppearance('dark', { ...g.deps, platform: 'telegram' }), 'Telegram 分支不丢错');
  assert.deepEqual(g.events, ['jizhang:theme-changed']);
});

test('applyAppearance：themeColorFollowsChoice 可注入（状态栏退路）：false → data-theme 照设、两个 meta 维持手机的颜色；true → 都是选的颜色', () => {
  for (const follows of [false, true]) {
    const d = fakeDom();
    for (const m of d.metas) m.attrs.content = '#000000'; // 先弄脏：确认每次都真的写回去
    const deps = { ...d.deps, themeColorFollowsChoice: follows };
    applyAppearance('dark', deps);
    assert.equal(d.root.dataset.theme, 'dark', String(follows));
    assert.deepEqual(contents(d.metas), chosenMetas('dark', follows), `dark ${follows}`);
    applyAppearance('light', deps);
    assert.equal(d.root.dataset.theme, 'light', String(follows));
    assert.deepEqual(contents(d.metas), chosenMetas('light', follows), `light ${follows}`);
    applyAppearance('system', deps);
    assert.equal('theme' in d.root.dataset, false, String(follows));
    assert.deepEqual(contents(d.metas), [LIGHT, DARK], `system ${follows}`);
  }
});

test("applyAppearance：meta 没有 media 属性（旧浏览器）→ 照 getAttribute('media') 分浅深", () => {
  const metaOf = (media) => {
    const attrs = { name: 'theme-color', media, content: '#000000' };
    return { attrs, setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; } };
  };
  const metas = [metaOf('(prefers-color-scheme: light)'), metaOf('(prefers-color-scheme: dark)')];
  assert.equal('media' in metas[1], false, '假 meta 只有 getAttribute');
  const d = fakeDom();
  const doc = { querySelectorAll: (sel) => (sel === 'meta[name="theme-color"]' ? metas : []) };
  applyAppearance('system', { root: d.root, doc, win: d.win });
  assert.deepEqual(contents(metas), [LIGHT, DARK]);
});

test('setAppearance：写进那个平台的键，再套到画面；存不了也照样套（这次开启有效）', () => {
  const d = fakeDom();
  const s = fakeStorage();
  setAppearance('pwa', 'dark', { storage: s, ...d.deps });
  assert.deepEqual([...s.map], [['jz_appearance', 'dark']]);
  assert.equal(d.root.dataset.theme, 'dark');
  assert.deepEqual(contents(d.metas), chosenMetas('dark'));
  assert.deepEqual(d.events, ['jizhang:theme-changed']);

  const e = fakeDom();
  assert.doesNotThrow(() => setAppearance('pwa', 'light', { storage: fakeStorage({}, { throws: true }), ...e.deps }));
  assert.equal(e.root.dataset.theme, 'light');

  const t = fakeStorage();
  const g = fakeDom();
  assert.doesNotThrow(() => setAppearance('telegram', 'dark', { storage: t, ...g.deps }));
  assert.deepEqual([...t.map], [['jz_appearance_tg', 'dark']], 'Telegram 写自己的键');
  assert.deepEqual(g.events, ['jizhang:theme-changed']);
});

test('setAppearance：不是 system／light／dark 的值 → 什么都不做（不写入、data-theme 与 meta 不变、不发事件）', () => {
  for (const v of ['blue', '', 'DARK', null, undefined, 1, {}]) {
    const d = fakeDom();
    d.root.dataset.theme = 'dark';
    for (const m of d.metas) m.attrs.content = DARK;
    const s = fakeStorage({ jz_appearance: 'dark' });
    assert.doesNotThrow(() => setAppearance('pwa', v, { storage: s, ...d.deps }), String(v));
    assert.equal(d.root.dataset.theme, 'dark', String(v));
    assert.deepEqual(contents(d.metas), [DARK, DARK], String(v));
    assert.deepEqual(d.events, [], String(v));
    assert.deepEqual([...s.map], [['jz_appearance', 'dark']], String(v));
  }
});

// ---------- 读画面 ----------
test("shownTheme：getComputedStyle 回 colorScheme 'dark' → 'dark'；丢错 → 'light'", () => {
  const root = {};
  const winOf = (cs) => ({ getComputedStyle: (el) => (el === root ? { colorScheme: cs } : { colorScheme: 'wrong-element' }) });
  assert.equal(shownTheme(root, winOf('dark')), 'dark');
  assert.equal(shownTheme(root, winOf('light')), 'light');
  assert.equal(shownTheme(root, winOf('')), 'light');
  assert.equal(shownTheme(root, { getComputedStyle: () => { throw new Error('x'); } }), 'light');
  assert.equal(shownTheme(root, {}), 'light');
  assert.equal(shownTheme(root, null), 'light');
  assert.equal(shownTheme(), 'light', 'Node 没有 document／window');
});

// ---------- Pocket 明细：最上面跟着它的颜色 ----------
/** 底色淡淡盖在页面最上面的颜色上：浓淡同 css 的 --pk-wash。 */
const washed = (base, t) => `#${[1, 3, 5].map((i) => {
  const [a, b] = [base, t['--sky-top']].map((h) => parseInt(h.slice(i, i + 2), 16));
  const w = Number(t['--pk-wash']);
  return Math.round(a * w + b * (1 - w)).toString(16).padStart(2, '0');
}).join('').toUpperCase()}`;
test('tintTop：两个 theme-color、最上面那条换成 Pocket 的颜色；跟随、选浅、选深都对；中途再套外观不会盖掉；null 还原', () => {
  for (const { base } of TONES) {
    const [l, d] = [washed(base, light), washed(base, attrDark)];
    const x = fakeDom();
    const props = {};
    const strip = { style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } } };
    x.doc.querySelector = (sel) => (sel === '.top-strip' ? strip : null);
    try {
      tintTop(base, x.deps);
      assert.deepEqual([contents(x.metas), props], [[l, d], { '--pk-tone': base }], '跟随：各照各的');
      applyAppearance('dark', x.deps);
      assert.deepEqual(contents(x.metas), THEME_COLOR_FOLLOWS_CHOICE ? [d, d] : [l, d], '中途改成深色');
      tintTop(base, x.deps);
      assert.deepEqual(contents(x.metas), THEME_COLOR_FOLLOWS_CHOICE ? [d, d] : [l, d], '照 <html> 现在选的');
      syncThemeColor('light', x.deps);
      assert.deepEqual(contents(x.metas), THEME_COLOR_FOLLOWS_CHOICE ? [l, l] : [l, d]);
      delete x.root.dataset.theme;
      tintTop(null, x.deps);
      assert.deepEqual([contents(x.metas), props], [[LIGHT, DARK], {}]);
      applyAppearance('dark', x.deps);
      assert.deepEqual(contents(x.metas), chosenMetas('dark'), '还原以后不会再跑出来');
    } finally { tintTop(null, x.deps); }
  }
});

test('tintTop：没有那条、没有 document 都不丢错', () => {
  const x = fakeDom();
  try {
    assert.doesNotThrow(() => tintTop('#BFE8EC', x.deps));
    assert.equal(contents(x.metas)[0], washed('#BFE8EC', light));
    assert.doesNotThrow(() => tintTop('#BFE8EC'));
    assert.doesNotThrow(() => tintTop('#BFE8EC', { root: null, doc: null, win: null }));
  } finally { tintTop(null, x.deps); }
});
