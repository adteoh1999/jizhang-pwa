// 第 6 件 Task 1：index.html 内嵌 script 第一帧套外观（设计 §5「第一帧就对」）。
// 取内嵌 script 的方法同 tests/telegram-env.test.js:68 的 inlineScript()，用 vm 跑；颜色从 CSS 的 --sky-top 取（同 tests/tg-chrome.test.js:87）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { THEME_COLOR_FOLLOWS_CHOICE } from '../js/appearance.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const SDK = 'https://telegram.org/js/telegram-web-app.js?65';
const LIGHT = light['--sky-top'];
const DARK = attrDark['--sky-top'];
// 选了浅／深时两个 meta 应该是什么：跟着 js/appearance.js 的状态栏退路常数走（true → 都是选的颜色；false → 不动）。
// 内嵌 script 不能 import 这个常数：有人把常数改 false、忘了拿掉内嵌 script 改 theme-color 那行，这里会红（审核 Minor 2）。
const chosen = (color) => (THEME_COLOR_FOLLOWS_CHOICE ? [color, color] : [LIGHT, DARK]);

function inlineScript() {
  const m = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="module")[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(m.length, 1, 'index.html 应该刚好有一段内嵌脚本');
  return m[0][1];
}

function fakeStorage(init = {}, { throws = false } = {}) {
  const m = new Map(Object.entries(init));
  const asked = [];
  const bad = () => { throw new Error('SecurityError'); };
  return {
    map: m, asked,
    getItem: throws ? bad : (k) => { asked.push(k); return m.has(k) ? m.get(k) : null; },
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

// local：省略＝没有 localStorage；'throw'＝取用 localStorage 就丢错；物件＝当 localStorage 用
function fakeWin({ hash = '', session = {}, sessionThrows = false, local, bridge = false } = {}) {
  const scripts = [];
  const htmlAttrs = {};
  const metas = [fakeMeta('(prefers-color-scheme: light)', LIGHT), fakeMeta('(prefers-color-scheme: dark)', DARK)];
  const win = {
    location: { hash, pathname: '/', search: '' },
    sessionStorage: fakeStorage(session, { throws: sessionThrows }),
    // 这档只测「第一帧套外观」：当成重新整理，内嵌 script 的开场那段（Task 10）就不会把 meta 改成柠檬（主控裁定 10-1）
    performance: { getEntriesByType: (t) => (t === 'navigation' ? [{ type: 'reload' }] : []) },
    scripts, htmlAttrs, metas,
    document: {
      documentElement: {
        setAttribute(k, v) { htmlAttrs[k] = String(v); },
        getAttribute(k) { return k in htmlAttrs ? htmlAttrs[k] : null; },
      },
      querySelectorAll: (sel) => (sel === 'meta[name="theme-color"]' ? metas : []),
      createElement: (tag) => ({ tag, src: '', onload: null, onerror: null }),
      head: { appendChild: (el) => { scripts.push(el); } },
    },
  };
  if (local === 'throw') Object.defineProperty(win, 'localStorage', { get() { throw new Error('SecurityError'); } });
  else if (local !== undefined) win.localStorage = local;
  if (bridge) win.TelegramWebviewProxy = { postEvent() {} };
  return win;
}

function runInline(win) {
  const ctx = vm.createContext({ window: win, setTimeout, Promise });
  vm.runInContext(inlineScript(), ctx);
  return win;
}

const contents = (w) => w.metas.map((m) => m.attrs.content);

test("内嵌 script：jz_appearance＝dark → <html> data-theme 'dark'、两个 theme-color 等于 css --sky-top 深色值", () => {
  assert.equal(DARK, mediaDark['--sky-top'], 'CSS 两块深色的 --sky-top 要一样');
  const d = runInline(fakeWin({ local: fakeStorage({ jz_appearance: 'dark' }) }));
  assert.deepEqual(d.htmlAttrs, { 'data-theme': 'dark' });
  assert.deepEqual(contents(d), chosen(DARK), '跟着 THEME_COLOR_FOLLOWS_CHOICE（默认 true＝两个都是深色值）');
  const l = runInline(fakeWin({ local: fakeStorage({ jz_appearance: 'light' }) }));
  assert.deepEqual(l.htmlAttrs, { 'data-theme': 'light' });
  assert.deepEqual(contents(l), chosen(LIGHT));
});

test('内嵌 script：hash 带 tgWebAppData → 读 jz_appearance_tg，不读 jz_appearance', () => {
  const s = fakeStorage({ jz_appearance: 'dark', jz_appearance_tg: 'light' });
  const t = runInline(fakeWin({ hash: '#tgWebAppData=abc&tgWebAppVersion=8.0', local: s }));
  assert.deepEqual(s.asked, ['jz_appearance_tg']);
  assert.deepEqual(t.htmlAttrs, { 'data-theme': 'light' });
  assert.deepEqual(contents(t), chosen(LIGHT));
  // 对照：没有 hash → 读 jz_appearance
  const s2 = fakeStorage({ jz_appearance: 'dark', jz_appearance_tg: 'light' });
  const p = runInline(fakeWin({ hash: '#other=1', local: s2 }));
  assert.deepEqual(s2.asked, ['jz_appearance']);
  assert.deepEqual(p.htmlAttrs, { 'data-theme': 'dark' });
});

test('内嵌 script：没有 hash 但 sessionStorage 有 jz_tg（重新整理后）→ 读 jz_appearance_tg；sessionStorage 丢错 → 照 hash 判断', () => {
  const s = fakeStorage({ jz_appearance: 'light', jz_appearance_tg: 'dark' });
  const t = runInline(fakeWin({ session: { jz_tg: '1' }, local: s }));
  assert.deepEqual(s.asked, ['jz_appearance_tg']);
  assert.deepEqual(t.htmlAttrs, { 'data-theme': 'dark' });
  // sessionStorage 丢错：没有 hash → 当 PWA；有 hash → 当 Telegram
  const s2 = fakeStorage({ jz_appearance: 'light', jz_appearance_tg: 'dark' });
  const p = runInline(fakeWin({ sessionThrows: true, local: s2 }));
  assert.deepEqual(s2.asked, ['jz_appearance']);
  assert.deepEqual(p.htmlAttrs, { 'data-theme': 'light' });
  const s3 = fakeStorage({ jz_appearance: 'light', jz_appearance_tg: 'dark' });
  const h = runInline(fakeWin({ hash: '#tgWebAppData=abc', sessionThrows: true, local: s3 }));
  assert.deepEqual(s3.asked, ['jz_appearance_tg']);
  assert.deepEqual(h.htmlAttrs, { 'data-theme': 'dark' });
});

test('内嵌 script：localStorage 丢错／不存在 → 不设 data-theme、不丢错；有桥接时后面的 Telegram SDK 照样插进去（护栏）', () => {
  const cases = [
    ['没有 localStorage', undefined],
    ['取用 localStorage 丢错', 'throw'],
    ['getItem 丢错', fakeStorage({ jz_appearance: 'dark', jz_appearance_tg: 'dark' }, { throws: true })],
    ['没有 getItem', {}],
  ];
  for (const hash of ['', '#tgWebAppData=abc']) {
    for (const [name, local] of cases) {
      const w = fakeWin({ hash, local, bridge: true });
      assert.doesNotThrow(() => runInline(w), `${name} ${hash}`);
      assert.deepEqual(w.htmlAttrs, {}, `${name} ${hash}`);
      assert.deepEqual(contents(w), [LIGHT, DARK], `${name} ${hash}：meta 不动`);
      assert.equal(w.scripts.length, 1, `${name} ${hash}：照样插 SDK`);
      assert.equal(w.scripts[0].src, SDK);
      assert.equal(typeof w.__tgSdk?.then, 'function', `${name} ${hash}：有 __tgSdk`);
    }
  }
});

test('内嵌 script：localStorage 有 dark，但 document 只有 createElement 和 head（没有 documentElement、querySelectorAll）→ 不丢错、SDK 照样插进去（护栏）', () => {
  for (const hash of ['', '#tgWebAppData=abc']) {
    const s = fakeStorage({ jz_appearance: 'dark', jz_appearance_tg: 'dark' });
    const w = fakeWin({ hash, local: s, bridge: true });
    delete w.document.documentElement;
    delete w.document.querySelectorAll;
    assert.deepEqual(Object.keys(w.document).sort(), ['createElement', 'head'], hash);
    assert.doesNotThrow(() => runInline(w), hash);
    assert.equal(s.asked.length, 1, `${hash}：确实读到设定、走到了套用那步`);
    assert.deepEqual(w.htmlAttrs, {}, hash);
    assert.equal(w.scripts.length, 1, `${hash}：照样插 SDK`);
    assert.equal(w.scripts[0].src, SDK);
    assert.equal(typeof w.__tgSdk?.then, 'function', `${hash}：有 __tgSdk`);
  }
});

test('内嵌 script：值是 system 或怪值 → 不设 data-theme（护栏）', () => {
  for (const v of ['system', 'blue', '', 'DARK', 'dark ', 'null']) {
    const w = runInline(fakeWin({ local: fakeStorage({ jz_appearance: v }) }));
    assert.deepEqual(w.htmlAttrs, {}, JSON.stringify(v));
    assert.deepEqual(contents(w), [LIGHT, DARK], `${JSON.stringify(v)}：meta 不动`);
  }
});
