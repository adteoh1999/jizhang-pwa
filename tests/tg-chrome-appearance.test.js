// 第 6 件 Task 2：Telegram 照 App 的外观设定（设计 §5）。
// js/tg-chrome.js 的 setTgAppearance／tgScheme／tgBackAvailable，与 js/appearance.js 的 Telegram 分支（applyAppearance、followDark）。
// 假 webApp 照 tests/tg-chrome.test.js 的写法；nav 用真的 nav.js；颜色一律从 TG_SKY_TOP 取。
// 不呼叫 readAppearance／setAppearance（不碰 localStorage，Node 会印 ExperimentalWarning）。
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as tg from '../js/tg-chrome.js';
import { applyAppearance, followDark, THEME_COLOR_FOLLOWS_CHOICE } from '../js/appearance.js';
import { depth, canPop, popLayer, onDepthChange } from '../js/ui/nav.js';

const { installTgChrome, TG_SKY_TOP, _resetTgChrome } = tg;
// 这次新加的三个用解构取：还没实作时是 undefined，每条测试各自红在「不是函数」，不会整档载不进来
const { setTgAppearance, tgScheme, tgBackAvailable } = tg;

const NAV = { depth, canPop, popLayer, onDepthChange };
const LIGHT = TG_SKY_TOP.light;
const DARK = TG_SKY_TOP.dark;

function cmp(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

function fakeWa({ version = '8.0', colorScheme = 'light' } = {}) {
  const calls = [];
  const handlers = {};
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const wa = {
    version, colorScheme,
    isVersionAtLeast: (v) => cmp(version, v) >= 0,
    setHeaderColor: rec('header'),
    setBackgroundColor: rec('bg'),
    disableVerticalSwipes: rec('noswipe'),
    onEvent(name, fn) { (handlers[name] ??= []).push(fn); },
    BackButton: { show: rec('show'), hide: rec('hide'), onClick() {} },
  };
  const emit = (name) => { for (const f of handlers[name] ?? []) f(); };
  return { wa, calls, emit };
}

// dataset 用 Proxy 记下每一次设／删（确认「第一次写就是对的颜色」、「applyAppearance 自己没碰 data-theme」）
function fakeRoot() {
  const writes = [];
  const dataset = new Proxy({}, {
    set(t, k, v) { writes.push(['set', String(k), v]); t[k] = v; return true; },
    deleteProperty(t, k) { writes.push(['delete', String(k)]); delete t[k]; return true; },
  });
  return { dataset, writes, style: { setProperty() {}, removeProperty() {} } };
}

function setup(opts = {}) {
  const f = fakeWa(opts);
  const root = fakeRoot();
  const win = new EventTarget();
  const ok = installTgChrome(f.wa, { root, win, nav: NAV, defer: () => {} });
  return { ...f, root, win, ok };
}

const names = (calls, n) => calls.filter((c) => c[0] === n);

// 收 tg-chrome 发的 jizhang:theme-changed：记下当时的 data-theme 与最后一次顶栏／底色（确认是「设完以后」才发）
function listen(s) {
  const seen = [];
  s.win.addEventListener('jizhang:theme-changed', () => {
    seen.push({ theme: s.root.dataset.theme, header: names(s.calls, 'header').at(-1)?.[1], bg: names(s.calls, 'bg').at(-1)?.[1] });
  });
  return seen;
}

// applyAppearance 用的假页面（同 tests/appearance.test.js 的 fakeDom，root 换成会记录的）
function fakeMeta(media, content) {
  const attrs = { name: 'theme-color', media, content };
  return { attrs, setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; } };
}
function fakePage() {
  const metas = [fakeMeta('(prefers-color-scheme: light)', '#000000'), fakeMeta('(prefers-color-scheme: dark)', '#000000')];
  const root = fakeRoot();
  const doc = { querySelectorAll: (sel) => (sel === 'meta[name="theme-color"]' ? metas : []) };
  const events = [];
  const win = { dispatchEvent: (e) => { events.push(e.type); return true; } };
  return { metas, root, events, deps: { root, doc, win } };
}
const contents = (metas) => metas.map((m) => m.attrs.content);
// 选了浅／深时两个 meta 的期待跟着状态栏退路常数走（同 tests/appearance.test.js:48）
const chosenMetas = (pref) => (THEME_COLOR_FOLLOWS_CHOICE ? [TG_SKY_TOP[pref], TG_SKY_TOP[pref]] : [LIGHT, DARK]);

afterEach(() => {
  _resetTgChrome();
  for (let i = 0; i < 100 && depth() > 0; i += 1) popLayer();
});

test("设定 dark、Telegram 浅色 → data-theme 'dark'、setHeaderColor(TG_SKY_TOP.dark) 一次、setBackgroundColor 一次", () => {
  setTgAppearance('dark');
  const s = setup({ colorScheme: 'light' });
  assert.equal(s.ok, true);
  assert.equal(s.root.dataset.theme, 'dark');
  assert.deepEqual(names(s.calls, 'header'), [['header', DARK]]);
  assert.deepEqual(names(s.calls, 'bg'), [['bg', DARK]]);
  s.emit('themeChanged'); // Telegram 还是浅色：不重设
  assert.equal(names(s.calls, 'header').length, 1);
  assert.equal(names(s.calls, 'bg').length, 1);
});

test('设定 light 时 Telegram 换成深色（themeChanged）→ 不变、不多叫 setHeaderColor、不发 jizhang:theme-changed', () => {
  setTgAppearance('light');
  const s = setup({ colorScheme: 'light' });
  const seen = listen(s);
  const header = names(s.calls, 'header').length;
  const bg = names(s.calls, 'bg').length;
  s.wa.colorScheme = 'dark';
  s.emit('themeChanged');
  assert.equal(s.root.dataset.theme, 'light');
  assert.equal(names(s.calls, 'header').length, header);
  assert.equal(names(s.calls, 'bg').length, bg);
  assert.deepEqual(seen, []);

  // 反过来：设定 dark 时 Telegram 深 → 浅 → 深 → 浅，一样不动
  _resetTgChrome();
  setTgAppearance('dark');
  const d = setup({ colorScheme: 'dark' });
  const seenD = listen(d);
  for (const c of ['light', 'dark', 'light']) {
    d.wa.colorScheme = c;
    d.emit('themeChanged');
  }
  assert.equal(d.root.dataset.theme, 'dark');
  assert.deepEqual(names(d.calls, 'header'), [['header', DARK]]);
  assert.deepEqual(names(d.calls, 'bg'), [['bg', DARK]]);
  assert.deepEqual(seenD, []);
});

test("装上之后改 setTgAppearance('system') → 照 Telegram 的 colorScheme 重套，并发 jizhang:theme-changed", () => {
  setTgAppearance('light');
  const s = setup({ colorScheme: 'dark' });
  assert.equal(s.root.dataset.theme, 'light');
  const seen = listen(s);
  setTgAppearance('system');
  assert.equal(s.root.dataset.theme, 'dark');
  assert.deepEqual(names(s.calls, 'header').at(-1), ['header', DARK]);
  assert.deepEqual(names(s.calls, 'bg').at(-1), ['bg', DARK]);
  assert.deepEqual(seen, [{ theme: 'dark', header: DARK, bg: DARK }], '设完以后才发、只发一次');

  // 颜色没变（现在已经是深色）→ 跳过：不重设、不发
  const header = names(s.calls, 'header').length;
  setTgAppearance('dark');
  setTgAppearance('system');
  assert.equal(names(s.calls, 'header').length, header);
  assert.equal(seen.length, 1);

  // 跟随时 Telegram 自己换成浅色 → 跟着换，也发
  s.wa.colorScheme = 'light';
  s.emit('themeChanged');
  assert.equal(s.root.dataset.theme, 'light');
  assert.deepEqual(seen.at(-1), { theme: 'light', header: LIGHT, bg: LIGHT });
  assert.equal(seen.length, 2);

  // 怪值当「跟随」
  setTgAppearance('dark');
  assert.equal(seen.length, 3);
  setTgAppearance('blue');
  assert.equal(s.root.dataset.theme, 'light', "怪值当 'system'：照 Telegram（浅色）");
  assert.equal(seen.length, 4);

  // win 没有 dispatchEvent、或 dispatchEvent 丢错：照样换色、不丢错
  for (const win of [null, {}, { dispatchEvent() { throw new Error('boom'); } }]) {
    _resetTgChrome();
    const f = fakeWa({ colorScheme: 'light' });
    const root = fakeRoot();
    installTgChrome(f.wa, { root, win, nav: NAV, defer: () => {} });
    assert.doesNotThrow(() => setTgAppearance('dark'));
    assert.equal(root.dataset.theme, 'dark', String(win && Object.keys(win)));
  }
});

test("装上之前先 setTgAppearance('dark') → 装上时第一次就是 dark", () => {
  setTgAppearance('dark');
  const s = setup({ colorScheme: 'light' });
  assert.deepEqual(s.root.writes.filter((w) => w[1] === 'theme'), [['set', 'theme', 'dark']], 'data-theme 第一次写就是 dark（不先闪浅色）');
  assert.deepEqual(names(s.calls, 'header'), [['header', DARK]]);
  assert.deepEqual(names(s.calls, 'bg'), [['bg', DARK]]);

  // 反过来：Telegram 深色、先设 light
  _resetTgChrome();
  setTgAppearance('light');
  const t = setup({ colorScheme: 'dark' });
  assert.deepEqual(t.root.writes.filter((w) => w[1] === 'theme'), [['set', 'theme', 'light']]);
  assert.deepEqual(names(t.calls, 'header'), [['header', LIGHT]]);
  assert.deepEqual(names(t.calls, 'bg'), [['bg', LIGHT]]);
});

test("tgScheme：Telegram dark、设定 light → 'dark'；没装 → null", () => {
  assert.equal(tgScheme(), null, '没装');
  setTgAppearance('light');
  assert.equal(tgScheme(), null, '只记了设定、还没装');
  const s = setup({ colorScheme: 'dark' });
  assert.equal(s.root.dataset.theme, 'light', '画面照设定');
  assert.equal(tgScheme(), 'dark', 'tgScheme 不管设定');
  s.wa.colorScheme = 'light';
  s.emit('themeChanged');
  assert.equal(tgScheme(), 'light');
  s.wa.colorScheme = 'night';
  s.emit('themeChanged');
  assert.equal(tgScheme(), 'light', "怪值当 'light'（同 themeOf）");
  _resetTgChrome();
  assert.equal(tgScheme(), null, 'reset 后');

  // colorScheme 的 getter 丢错：当浅色，不丢错
  const f = fakeWa({ colorScheme: 'dark' });
  Object.defineProperty(f.wa, 'colorScheme', { get() { throw new Error('boom'); } });
  installTgChrome(f.wa, { root: fakeRoot(), win: new EventTarget(), nav: NAV, defer: () => {} });
  assert.equal(tgScheme(), 'light');
});

test("applyAppearance(…, { platform: 'telegram' }) → 呼叫 setTgAppearance；followDark('telegram') 照 tgScheme", () => {
  // 外观那边的 root 跟 tg-chrome 的 root 分开：确认 applyAppearance 自己不碰 data-theme（Telegram 里 data-theme 由 tg-chrome 设）
  const page = fakePage();
  const tgDeps = { ...page.deps, platform: 'telegram' };

  // 还没装：设定先交给 tg-chrome 记着，装上时第一次就照设定
  applyAppearance('dark', tgDeps);
  const s = setup({ colorScheme: 'light' });
  assert.equal(s.root.dataset.theme, 'dark');
  assert.deepEqual(names(s.calls, 'header'), [['header', DARK]]);
  assert.deepEqual(contents(page.metas), chosenMetas('dark'), '两个 meta 照改（同 PWA）');

  // 已经装了：马上重套
  applyAppearance('system', tgDeps);
  assert.equal(s.root.dataset.theme, 'light', '跟随 Telegram（浅色）');
  assert.deepEqual(names(s.calls, 'header').at(-1), ['header', LIGHT]);
  assert.deepEqual(contents(page.metas), [LIGHT, DARK], '跟随：两个 meta 各回自己 media 的颜色');
  applyAppearance('dark', tgDeps);
  assert.equal(s.root.dataset.theme, 'dark');
  assert.deepEqual(names(s.calls, 'bg').at(-1), ['bg', DARK]);
  assert.deepEqual(contents(page.metas), chosenMetas('dark'));
  applyAppearance('light', tgDeps);
  assert.equal(s.root.dataset.theme, 'light');
  assert.deepEqual(contents(page.metas), chosenMetas('light'));

  assert.deepEqual(page.root.writes, [], 'applyAppearance 在 Telegram 路不直接设／删 data-theme');
  assert.deepEqual(page.events, Array(4).fill('jizhang:theme-changed'), 'applyAppearance 每次照样发事件');

  // 对照：同样的假页面走 PWA 路，会记到 data-theme 的设／删（证明上面的「没碰」量得到）
  const pwa = fakePage();
  applyAppearance('dark', pwa.deps);
  applyAppearance('system', pwa.deps);
  assert.deepEqual(pwa.root.writes, [['set', 'theme', 'dark'], ['delete', 'theme']]);

  // followDark('telegram')：看 Telegram 的深浅，不看手机，也不看设定（现在设定是 light）
  const had = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    globalThis.window = { matchMedia: () => ({ matches: true }) }; // 手机深色
    assert.equal(followDark('pwa'), true, '对照：PWA 看手机');
    assert.equal(followDark('telegram'), false, 'Telegram 浅色：手机深也不算');
    s.wa.colorScheme = 'dark';
    s.emit('themeChanged');
    assert.equal(s.root.dataset.theme, 'light', '设定 light：画面不跟');
    assert.equal(followDark('telegram'), true, 'Telegram 深色（画面照设定是浅的）');
    globalThis.window = { matchMedia: () => ({ matches: false }) }; // 手机浅色
    assert.equal(followDark('pwa'), false);
    assert.equal(followDark('telegram'), true, 'Telegram 深色：手机浅也一样');
    _resetTgChrome();
    globalThis.window = { matchMedia: () => ({ matches: true }) };
    assert.equal(followDark('telegram'), false, '没装（tgScheme 是 null）→ false，不退回看手机');
  } finally {
    if (had) Object.defineProperty(globalThis, 'window', had);
    else delete globalThis.window;
  }
});

test('tgBackAvailable：6.1 → true；6.0 → false；没装 → false', () => {
  assert.equal(tgBackAvailable(), false, '没装');
  setup({ version: '6.1' });
  assert.equal(tgBackAvailable(), true);
  _resetTgChrome();
  assert.equal(tgBackAvailable(), false, 'reset 后');
  setup({ version: '6.0' });
  assert.equal(tgBackAvailable(), false);
  _resetTgChrome();
  setup({ version: '8.0' });
  assert.equal(tgBackAvailable(), true);
  _resetTgChrome();
  const f = fakeWa();
  f.wa.isVersionAtLeast = () => { throw new Error('boom'); };
  installTgChrome(f.wa, { root: fakeRoot(), win: new EventTarget(), nav: NAV, defer: () => {} });
  assert.equal(tgBackAvailable(), false, 'isVersionAtLeast 丢错 → 当没有');
});

test('_resetTgChrome 后设定回 system', () => {
  setTgAppearance('dark');
  _resetTgChrome();
  const a = setup({ colorScheme: 'light' });
  assert.equal(a.root.dataset.theme, 'light', '没装时设的 dark 被清掉');

  setTgAppearance('dark');
  assert.equal(a.root.dataset.theme, 'dark');
  _resetTgChrome();
  const b = setup({ colorScheme: 'light' });
  assert.equal(b.root.dataset.theme, 'light', '装着时设的 dark 也清掉');
});

// ---------- 审核修正第 1 回合 ----------
test('护栏：装上时颜色从无到有也算「真的变了」→ 发 1 次 jizhang:theme-changed，设完以后才发', () => {
  for (const [pref, scheme, want] of [['system', 'dark', 'dark'], ['light', 'dark', 'light'], ['dark', 'light', 'dark']]) {
    _resetTgChrome();
    setTgAppearance(pref);
    const f = fakeWa({ colorScheme: scheme });
    const root = fakeRoot();
    const win = new EventTarget();
    const seen = [];
    win.addEventListener('jizhang:theme-changed', () => {
      seen.push({ theme: root.dataset.theme, header: names(f.calls, 'header').at(-1)?.[1], bg: names(f.calls, 'bg').at(-1)?.[1] });
    });
    installTgChrome(f.wa, { root, win, nav: NAV, defer: () => {} });
    assert.deepEqual(seen, [{ theme: want, header: TG_SKY_TOP[want], bg: TG_SKY_TOP[want] }], `${pref}／Telegram ${scheme}`);
  }
});

test('Telegram 里按外观（同一个 win）：颜色有变 → 收到 2 次 jizhang:theme-changed，两次当下两个 meta 都已是新值；颜色没变 → 只有 applyAppearance 那 1 次', () => {
  const f = fakeWa({ colorScheme: 'light' });
  const root = fakeRoot();
  const win = new EventTarget();
  installTgChrome(f.wa, { root, win, nav: NAV, defer: () => {} });
  const page = fakePage();
  page.metas[0].attrs.content = LIGHT; // 跟随时的样子（同 index.html）
  page.metas[1].attrs.content = DARK;
  const seen = [];
  win.addEventListener('jizhang:theme-changed', () => { seen.push({ metas: contents(page.metas), theme: root.dataset.theme }); });
  // themeColorFollowsChoice 写明 true：两个 meta 一定会跟着选的颜色变，「旧值／新值」才分得出来（不随状态栏退路常数变）
  const deps = { root: page.root, doc: page.deps.doc, win, platform: 'telegram', themeColorFollowsChoice: true };

  applyAppearance('dark', deps); // 浅 → 深：tg-chrome 发一次、applyAppearance 再发一次
  assert.deepEqual(seen, [{ metas: [DARK, DARK], theme: 'dark' }, { metas: [DARK, DARK], theme: 'dark' }], 'dark：第一次事件时 meta 已是新值');
  seen.length = 0;
  applyAppearance('system', deps); // 深 → 跟随 Telegram（浅）
  assert.deepEqual(seen, [{ metas: [LIGHT, DARK], theme: 'light' }, { metas: [LIGHT, DARK], theme: 'light' }], 'system：第一次事件时 meta 已是新值');

  seen.length = 0;
  applyAppearance('light', deps); // 画面已经是浅色（设定跟 Telegram 一样）：tg-chrome 跳过
  assert.deepEqual(seen, [{ metas: [LIGHT, LIGHT], theme: 'light' }], 'light：颜色没变，只有 applyAppearance 那 1 次');
  seen.length = 0;
  applyAppearance('system', deps);
  assert.deepEqual(seen, [{ metas: [LIGHT, DARK], theme: 'light' }], 'system：颜色没变，只有 1 次');
});

test('护栏：tg-chrome.js 不 import appearance.js（import 方向只准 appearance.js → tg-chrome.js）', () => {
  // 不先去注释：tg-chrome.js 第 4 行的行注释里有「ui/」接星号，去区块注释的正则会把它当开头、一路吞到后面的结尾记号，
  // 连中间的 import 行一起吞掉（变异检查发现）。import 叙述写在行首（可有空白），注释行不会以 import 开头。
  const raw = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const importsOf = (s) => [...s.matchAll(/^[ \t]*import\b[^;]*;/gm)].map((m) => m[0]);
  const chrome = raw('js/tg-chrome.js');
  assert.equal(importsOf(chrome).some((l) => /appearance/.test(l)), false, importsOf(chrome).join('\n'));
  assert.doesNotMatch(chrome, /\bimport\s*\(/, '也不准动态 import');
  // 对照：同一个找法在 appearance.js 找得到它 import tg-chrome.js 那行
  assert.ok(importsOf(raw('js/appearance.js')).some((l) => /from '\.\/tg-chrome\.js'/.test(l)));
});
