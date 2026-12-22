// index.html 的开场标记、css 的 .splash、内嵌 script 的「重新整理不画开场／开场期间状态栏」、js/appearance.js 的 SPLASH_BAR／syncThemeColor／endSplashBar。
// 2026-12-21 换 C 款时照新的改（用户同意）：里面只剩一张画布和状态字（画面由 js/splash-c.js 画，tests/splash-c.test.js）；
// 状态栏先黑（SPLASH_BAR）、转亮后黄绿（SPLASH_BAR_LIT）。退场在 js/splash.js（tests/splash.test.js）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { stripComments } from './helpers/strip-comments.js';
import * as A from '../js/appearance.js';
import { TG_SKY_TOP } from '../js/tg-chrome.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const BAR = '#1C1C1B';
const LIGHT = light['--sky-top'];
const DARK = attrDark['--sky-top'];
const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

// ---------- HTML 小工具：只解析 <body> 里面（div／canvas／script src／noscript 与文字），每个字元都要被吃到 ----------
function parseBody() {
  const a = html.indexOf('<body>');
  const b = html.indexOf('</body>');
  assert.ok(a >= 0 && b > a, '找得到 <body>…</body>');
  const src = html.slice(a + '<body>'.length, b);
  const top = { tag: '#body', attrs: {}, kids: [] };
  const stack = [top];
  let eaten = 0;
  for (const m of src.matchAll(/<(\/?)([a-z]+)((?:\s+[\w-]+="[^"]*")*)\s*>|([^<]+)/g)) {
    eaten += m[0].length;
    const cur = stack[stack.length - 1];
    if (m[4] !== undefined) { cur.kids.push({ text: m[4] }); continue; }
    if (m[1]) { assert.equal(cur.tag, m[2], `结束标签对不上：</${m[2]}>`); stack.pop(); continue; }
    const node = { tag: m[2], attrs: Object.fromEntries([...m[3].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]])), kids: [] };
    cur.kids.push(node);
    stack.push(node);
  }
  assert.equal(eaten, src.length, '<body> 里每个字元都要解析到（没有解析不了的标签）');
  assert.equal(stack.length, 1, '标签都有关');
  return top;
}
const els = (n) => n.kids.filter((k) => k.tag);
const textOf = (n) => (n.text !== undefined ? n.text : n.kids.map(textOf).join(''));
const shape = (n) => n.kids.map((k) => (k.tag ? `${k.tag}.${k.attrs.class}` : JSON.stringify(k.text)));

function splashEl() {
  const first = els(parseBody())[0];
  assert.ok(first, 'body 里有元素');
  assert.equal(first.attrs.id, 'splash', 'body 第一个元素要是 #splash');
  return first;
}

// ---------- CSS 小工具（css 已去注释）：逐字走大括号，每条规则记下选择器、内容、位置、外层 @ 区块 ----------
function scan(src = css) {
  const out = [];
  const stack = [];
  let last = 0;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (c === '{') { stack.push({ prelude: src.slice(last, i).trim(), open: i }); last = i + 1; }
    else if (c === '}') {
      const t = stack.pop();
      assert.ok(t, `多出来的 }（位置 ${i}）`);
      out.push({ sel: t.prelude, body: src.slice(t.open + 1, i), at: t.open, parents: stack.map((s) => s.prelude) });
      last = i + 1;
    } else if (c === ';') last = i + 1;
  }
  assert.equal(stack.length, 0, '大括号要配对');
  return out;
}
const ALL = scan();
const TOP = ALL.filter((r) => r.parents.length === 0);
const decls = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], norm(m[2])]));
function topRule(sel) {
  const hits = TOP.filter((r) => r.sel === sel);
  assert.equal(hits.length, 1, `最外层 ${sel} 规则要刚好一条（找到 ${hits.length}）`);
  return hits[0];
}
const topDecls = (sel) => decls(topRule(sel).body);
function frames(name) {
  assert.equal(css.split(`@keyframes ${name} {`).length - 1, 1, `@keyframes ${name} 要刚好一个`);
  const f = ALL.filter((r) => r.parents[r.parents.length - 1] === `@keyframes ${name}`).map((r) => [r.sel, decls(r.body)]);
  assert.ok(f.length > 0, `@keyframes ${name} 里有影格`);
  return f;
}
/** 逗号分开（括号里的逗号不算），取每段第一个字＝动画名字。 */
function animNames(value) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of value) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim().split(/\s+/)[0]).filter((n) => n && n !== 'none');
}

// ---------- 内嵌 script 小工具（取法同 tests/telegram-env.test.js:68、tests/appearance-inline.test.js） ----------
function inlineScript() {
  const m = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="module")[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(m.length, 1, 'index.html 应该刚好有一段内嵌脚本');
  return m[0][1];
}
function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { map: m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } };
}
function fakeMeta(media, content) {
  const attrs = { name: 'theme-color', media, content };
  return { media, attrs, setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; } };
}
// perf：'ok'＝getEntriesByType('navigation') 回 [{ type: nav }]；'none'＝没有 performance；'nofn'＝没有 getEntriesByType；'throw'＝丢错；'empty'＝空清单
// mm：false＝没有 matchMedia；dark：matchMedia 说手机是深色
function fakeWin({ local, nav = 'navigate', perf = 'ok', dark = false, mm = true, className = '' } = {}) {
  const htmlAttrs = {};
  const root = {
    className,
    setAttribute(k, v) { htmlAttrs[k] = String(v); },
    getAttribute(k) { return k in htmlAttrs ? htmlAttrs[k] : null; },
  };
  const metas = [fakeMeta('(prefers-color-scheme: light)', LIGHT), fakeMeta('(prefers-color-scheme: dark)', DARK)];
  const asked = [];
  const win = {
    location: { hash: '', pathname: '/', search: '' },
    sessionStorage: fakeStorage(),
    root, htmlAttrs, metas, asked, scripts: [],
    document: {
      documentElement: root,
      querySelectorAll: (sel) => (sel === 'meta[name="theme-color"]' ? metas : []),
      createElement: (tag) => ({ tag, src: '', onload: null, onerror: null }),
      head: { appendChild: (el) => { win.scripts.push(el); } },
    },
  };
  if (local) win.localStorage = local;
  if (perf === 'ok') win.performance = { getEntriesByType: (t) => { asked.push(t); return t === 'navigation' ? [{ type: nav }] : []; } };
  else if (perf === 'nofn') win.performance = {};
  else if (perf === 'throw') win.performance = { getEntriesByType: () => { throw new Error('nope'); } };
  else if (perf === 'empty') win.performance = { getEntriesByType: () => [] };
  if (mm) win.matchMedia = (q) => ({ matches: q === '(prefers-color-scheme: dark)' ? dark : false });
  return win;
}
function runInline(win) {
  vm.runInContext(inlineScript(), vm.createContext({ window: win, setTimeout, Promise }));
  return win;
}
const contents = (w) => w.metas.map((m) => m.attrs.content);
const classes = (w) => w.root.className.split(/\s+/).filter(Boolean);
// 选了浅／深时两个 meta 应该是什么：跟着状态栏退路常数走（同 tests/appearance-inline.test.js:16）
const chosen = (color) => (A.THEME_COLOR_FOLLOWS_CHOICE ? [color, color] : [LIGHT, DARK]);
const chosenMetas = (pref) => (A.THEME_COLOR_FOLLOWS_CHOICE ? [TG_SKY_TOP[pref], TG_SKY_TOP[pref]] : [TG_SKY_TOP.light, TG_SKY_TOP.dark]);

// ---------- appearance.js 的假 DOM：root 用 dataset＋classList；win.getComputedStyle 回画面现在的 color-scheme ----------
function fakeClassList(init) {
  const s = new Set(init);
  return { set: s, contains: (c) => s.has(c), add: (...c) => c.forEach((x) => s.add(x)), remove: (...c) => c.forEach((x) => s.delete(x)) };
}
// scheme：画面现在的 color-scheme；没给就照 data-theme，再没有就 light
function fakeDom({ cls = [], theme, scheme, metaInit } = {}) {
  const metas = [
    fakeMeta('(prefers-color-scheme: light)', metaInit ?? TG_SKY_TOP.light),
    fakeMeta('(prefers-color-scheme: dark)', metaInit ?? TG_SKY_TOP.dark),
  ];
  const root = { dataset: theme ? { theme } : {}, classList: fakeClassList(cls) };
  const doc = { querySelectorAll: (sel) => (sel === 'meta[name="theme-color"]' ? metas : []) };
  const events = [];
  const win = {
    dispatchEvent: (e) => { events.push(e.type); return true; },
    getComputedStyle: (el) => ({ get colorScheme() { return scheme ?? (el.dataset.theme === 'dark' ? 'dark' : 'light'); } }),
  };
  return { metas, root, doc, win, events, deps: { root, doc, win } };
}
const metaOf = (d) => d.metas.map((m) => m.attrs.content);

// =====================================================================
// HTML
// =====================================================================
test('index.html：body 第一个元素是 #splash（class splash、aria-hidden="true"），里面只有画布和状态字；后面紧接 js/splash-c.js（普通 script，不是模组、不延后），再来才是 #app', () => {
  const sp = splashEl();
  assert.equal(sp.tag, 'div');
  assert.deepEqual(sp.attrs, { id: 'splash', class: 'splash', 'aria-hidden': 'true' });
  assert.deepEqual(shape(sp), ['canvas.splash-canvas', 'div.splash-status'], '标签之间不放空白');
  assert.deepEqual(sp.kids.map((k) => k.kids), [[], []], '都是空的（慢的时候 js/splash.js 才写字）');
  assert.equal((html.match(/id="splash"/g) || []).length, 1, 'id splash 只有一个');
  const [, script, app] = els(parseBody());
  assert.deepEqual([script.tag, script.attrs], ['script', { src: 'js/splash-c.js' }], '第一次上色前就画好第一格；没有 type="module"／defer／async');
  assert.equal(app.attrs.id, 'app');
  assert.equal((html.match(/splash-c\.js/g) || []).length, 1, '只载一次');
});

// =====================================================================
// CSS
// =====================================================================
test('CSS：.splash 的 z-index 比 app.css 其他所有 z-index 都大；app.css 里没有 #splash 选择器', () => {
  const sp = topDecls('.splash');
  const z = Number(sp['z-index']);
  assert.ok(Number.isInteger(z), `.splash 的 z-index 是整数：${sp['z-index']}`);
  const others = ALL.filter((r) => !r.body.includes('{') && r.sel !== '.splash')
    .flatMap((r) => [...r.body.matchAll(/z-index:\s*(-?\d+)/g)].map((m) => [r.sel, Number(m[1])]));
  assert.ok(others.length > 10, `找得到其他 z-index（${others.length}）`);
  const max = others.reduce((a, b) => (b[1] > a[1] ? b : a));
  assert.ok(z > max[1], `.splash ${z} 要大过其他最大的 ${max[0]} ${max[1]}`);
  assert.doesNotMatch(css, /#splash\b/, 'CSS 只用 .splash');
});

test('CSS：.no-splash .splash 有 display: none，而且写在 .splash 规则后面', () => {
  const base = [topRule('.splash')];
  const hide = topRule('.no-splash .splash');
  assert.equal(decls(hide.body).display, 'none');
  assert.ok(hide.at > base[0].at, `.no-splash .splash（${hide.at}）要在 .splash（${base[0].at}）后面`);
});

test('CSS：.splash 有 splash-give-up 15s 保底；splash-give-up 只有 visibility: hidden；跟 SPLASH_MAX_MS 的先后在 splash.test 对照', () => {
  const anim = topDecls('.splash').animation;
  // Task 12c：改成 from, to 都 hidden＋forwards（只写 to＋both 在 Chrome 播完进度是 0.9999999999998899，永远算 visible）
  assert.equal(anim, 'splash-give-up 1ms linear 15s forwards');
  assert.deepEqual(frames('splash-give-up'), [['from, to', { visibility: 'hidden' }]]);
  const m = anim.match(/^splash-give-up \S+ linear (\d+(?:\.\d+)?)s forwards$/);
  assert.ok(m, '读得到延迟');
  assert.equal(Number(m[1]) * 1000, 15000);
});

// Task 12c（停点 3 做错 1）：1ms 的 visibility 动画播完时，Chrome 算出的进度是 0.9999999999998899、不是 1；
// visibility 在 0～1 之间一律算 visible，所以只写 to 的单格永远不会藏。每一格都要是 hidden（0% 与 100% 都写到），
// 而且填充只能是 forwards：both／backwards 会把 0% 那格填进 15 秒延迟里，开场一开始就看不见。
test('CSS：splash-give-up 的 keyframes 每一格都是 visibility: hidden（0% 与 100% 都有，没有只写 to 的单格）；.splash 的填充只能是 forwards', () => {
  const OFFSET = { from: '0%', to: '100%' };
  const seen = new Set();
  for (const [sel, d] of frames('splash-give-up')) {
    assert.deepEqual(d, { visibility: 'hidden' }, `影格「${sel}」只能有 visibility: hidden`);
    for (const s of sel.split(',').map((x) => x.trim())) seen.add(OFFSET[s] || s);
  }
  assert.ok(seen.has('0%'), `0%（from）那格要有：${[...seen].join(' ')}`);
  assert.ok(seen.has('100%'), `100%（to）那格要有：${[...seen].join(' ')}`);
  const words = topDecls('.splash').animation.split(/\s+/);
  assert.equal(words[0], 'splash-give-up', '.splash 的 animation 只有 splash-give-up 一个');
  assert.ok(words.includes('forwards'), `填充要是 forwards：${words.join(' ')}`);
  assert.ok(!words.includes('both') && !words.includes('backwards'), `不能是 both／backwards（延迟期间会被填成 hidden）：${words.join(' ')}`);
});

test('CSS：开场不分深浅（用户 12-13）——浅色 :root、两块深色都没有 --splash-* token；.splash 的底色写死 #1C1C1B', () => {
  for (const [name, block] of [['浅 :root', light], ['@media 深色', mediaDark], ['data-theme 深色', attrDark]]) {
    assert.deepEqual(Object.keys(block).filter((k) => k.startsWith('--splash-')), [], `${name}：不放开场 token`);
  }
  assert.equal(topDecls('.splash')['background-color'], '#1C1C1B');
});

// 用户 12-13：开场不分深浅。开场规则（选择器里有 .splash）用到的 var(--x)：在任何 :root 区块（含深色、增加对比度那几块）定义的，
// 每一处的值都要跟浅色 :root 一样；没在 :root 定义的，要是开场规则自己定义的（现在没有）。
test('CSS：开场规则用到的每个 var(--x) 不会跟深浅变：所有 :root 区块的值都跟浅色一样；不在 :root 的要是开场规则自己定义的', () => {
  const rules = ALL.filter((r) => !r.body.includes('{') && /\.splash(?:-[\w-]+)?(?![\w-])/.test(r.sel));
  assert.ok(rules.length >= 4, `找得到开场规则（${rules.length}）`);
  const used = new Set();
  const own = new Set();
  for (const r of rules) {
    for (const m of r.body.matchAll(/var\((--[\w-]+)/g)) used.add(m[1]);
    for (const k of Object.keys(decls(r.body))) if (k.startsWith('--')) own.add(k);
  }
  assert.ok(used.has('--card-ink-2'), `状态字用 --card-ink-2：${[...used].join(' ')}`);
  const isRoot = (r) => r.sel.split(',').every((s) => s.trim().startsWith(':root'));
  assert.ok(ALL.filter((r) => !r.body.includes('{') && isRoot(r)).length >= 5, '找得到 :root 区块');
  for (const name of used) {
    if (own.has(name)) continue;   // 开场规则自己定义的，值在开场规则里
    // fix6 复审 N-5：整份 css 里所有定义这个名字的规则（不只 :root 开头的；例如 [data-theme="dark"] { … } 也算）
    const defs = ALL.filter((r) => !r.body.includes('{')).map((r) => [r, decls(r.body)[name]]).filter(([, v]) => v !== undefined);
    assert.ok(defs.length > 0, `${name} 不在 :root，也不是开场规则自己定义的`);
    assert.ok(light[name] !== undefined, `${name} 浅色 :root 要有`);
    for (const [r, v] of defs) {
      const where = [...r.parents, r.sel].join(' › ');
      assert.ok(isRoot(r), `${name} 在「${where}」也有定义：开场用到的 token 只准定义在 :root 区块（不然可能跟深浅变）`);
      assert.equal(v, norm(light[name]), `${name} 在「${where}」是 ${v}、浅色是 ${light[name]}：开场会跟深浅变`);
      // fix6 审核 S2：值里再套 var() 的话，三块字面一样、实际却可能跟深浅变
      assert.ok(!v.includes('var('), `${name} 在「${where}」的值不准再用 var()：${v}`);
    }
  }
  // 会自己跟深浅变的颜色写法也不准用（fix6 审核 S2；复审 N-6 加其他系统色与 inherit）
  const SYS = /light-dark\(|\b(?:canvas|canvastext|currentcolor|buttonface|buttontext|buttonborder|graytext|accentcolor|accentcolortext|field|fieldtext|highlight|highlighttext|linktext|visitedtext|activetext|selecteditem|selecteditemtext|mark|marktext|inherit)\b/i;
  for (const r of rules) {
    assert.doesNotMatch(r.body, SYS, `「${r.sel}」不准用 light-dark()、系统色（Canvas、CanvasText、GrayText…）、currentColor、inherit（会跟深浅变）`);
  }
});

// fix6 审核 M1：深色区块（@media 深色、[data-theme="dark"]）直接写 .splash* 规则的话，上一条只看 var() 挡不到。
// 所以锁「允许清单」：选择器里提到 splash 的规则（含 @keyframes），外层区块＋选择器要刚好是下面这些。
// 以后真的要加开场规则，先想清楚会不会跟深浅变，再把它加进这份清单。
const SPLASH_RULES = [
  ['', '.splash'], ['', '@keyframes splash-give-up'], ['', '.no-splash .splash'], ['', '.splash-canvas'], ['', '.splash-status'],
];
test('CSS：提到 splash 的规则只有允许清单里那些（外层只能是最外层；深色区块、data-theme 都不准碰开场；开场规则里面不准再包一层）', () => {
  const hits = ALL.filter((r) => /splash/i.test(r.sel));
  const got = hits.map((r) => [norm(r.parents.join(' › ')), norm(r.sel)]);
  assert.deepEqual(got, SPLASH_RULES);
  // 清单一样时这个迴圈一定过；它是防「有人把深色规则加进清单」（复审 N-3），不是多余的
  for (const [p, s] of got) {
    assert.doesNotMatch(`${p} ${s}`, /data-theme|prefers-color-scheme|prefers-contrast/, `「${p} ${s}」：开场不分深浅，不准挂在深浅／对比度条件下`);
  }
  // 复审 S-1：在开场规则里面再包一层（CSS 巢状：@media 深色 {…}、:root[data-theme="dark"] & {…}），里层选择器没有 splash 字样、清单挡不到
  for (const r of hits) {
    if (r.sel.startsWith('@keyframes')) continue;
    assert.ok(!r.body.includes('{'), `「${r.sel}」里面不准再包规则（巢状）：开场规则要平的，深浅条件才藏不进去`);
  }
});

test('CSS：开场的 keyframes 名字都以 splash- 开头', () => {
  const names = new Set();
  for (const r of ALL.filter((x) => !x.body.includes('{') && /\.splash(?:-[\w-]+)?(?![\w-])/.test(x.sel))) {
    const d = decls(r.body);
    for (const k of ['animation', 'animation-name']) if (d[k]) animNames(d[k]).forEach((n) => names.add(n));
  }
  assert.deepEqual([...names].sort(), ['splash-give-up']);
  for (const n of names) {
    assert.ok(n.startsWith('splash-'), n);
    assert.equal(css.split(`@keyframes ${n} {`).length - 1, 1, `@keyframes ${n} 刚好一个`);
  }
});

test('CSS：.splash 盖满、底色是纯色 background-color: #1C1C1B（iOS 26 状态栏取样）、挡得住点按；画布盖满；状态字照旧（var(--card-ink-2)）', () => {
  const sp = topDecls('.splash');
  assert.equal(sp['background-color'], '#1C1C1B');
  assert.ok(!('background' in sp) && !('background-image' in sp), '只有纯色（画面都在画布上）');
  for (const [k, v] of [['position', 'fixed'], ['inset', '0'], ['touch-action', 'manipulation']]) assert.equal(sp[k], v, k);
  assert.ok(!('pointer-events' in sp), '开场要接住点按（跳过时不能按到底下的首页）');
  const c = topDecls('.splash-canvas');
  for (const [k, v] of [['position', 'absolute'], ['inset', '0'], ['width', '100%'], ['height', '100%'], ['display', 'block']]) assert.equal(c[k], v, `.splash-canvas ${k}`);
  const st = topDecls('.splash-status');
  for (const [k, v] of [['position', 'absolute'], ['left', '0'], ['right', '0'], ['bottom', '22%'], ['text-align', 'center'],
    ['font-size', '14px'], ['color', 'var(--card-ink-2)']]) {
    assert.equal(st[k], v, `.splash-status ${k}`);
  }
});

// =====================================================================
// 内嵌 script
// =====================================================================
test("内嵌 script：navigation type 'reload' → <html> 有 no-splash、theme-color 不改、没有 splash-bar；'navigate' → 没有 no-splash；performance 不存在 → 不丢错", () => {
  const r = runInline(fakeWin({ nav: 'reload' }));
  assert.deepEqual(r.asked, ['navigation']);
  assert.deepEqual(classes(r), ['no-splash']);
  assert.deepEqual(contents(r), [LIGHT, DARK], '跟随、重新整理：meta 不动');
  const rd = runInline(fakeWin({ nav: 'reload', dark: true }));
  assert.deepEqual(classes(rd), ['no-splash'], '手机深色、重新整理：一样没有 splash-bar');
  assert.deepEqual(contents(rd), [LIGHT, DARK], '手机深色、重新整理：meta 不动');
  const rl = runInline(fakeWin({ nav: 'reload', local: fakeStorage({ jz_appearance: 'light' }) }));
  assert.deepEqual(classes(rl), ['no-splash']);
  assert.deepEqual(contents(rl), chosen(LIGHT), '选了浅色、重新整理：照第一帧套外观，不变黑');
  assert.deepEqual(classes(runInline(fakeWin({ nav: 'reload', className: 'x' }))), ['x', 'no-splash'], '原本的 className 留着');
  for (const nav of ['navigate', 'back_forward']) {
    assert.ok(!classes(runInline(fakeWin({ nav }))).includes('no-splash'), nav);
  }
  // 读不到这次是怎么打开的（没有 performance、没有 getEntriesByType、丢错、空清单）：当一般打开（主控裁定 10-1）——
  // 照样画开场（没有 no-splash），状态栏也跟开场一样先黑（手机深色也一样）
  for (const perf of ['none', 'nofn', 'throw', 'empty']) {
    for (const dark of [false, true]) {
      const tag = `${perf}、手机${dark ? '深' : '浅'}色`;
      const w = fakeWin({ perf, dark });
      assert.doesNotThrow(() => runInline(w), tag);
      assert.deepEqual(classes(w), ['splash-bar'], `${tag}：有 splash-bar、没有 no-splash`);
      assert.deepEqual(contents(w), [BAR, BAR], `${tag}：两个 theme-color 都是开场的黑`);
    }
  }
  const broken = fakeWin({ nav: 'reload' });
  broken.document = null;
  assert.doesNotThrow(() => runInline(broken), 'document 坏掉也不丢错');
});

test('内嵌 script：开场不分深浅（用户 12-13）——跟随（手机浅／深）、没有 matchMedia、选浅色、选深色、Telegram 选深色：两个 theme-color 都是 #1C1C1B、有 splash-bar；data-theme 照第一帧套外观', () => {
  const tgDark = fakeWin({ local: fakeStorage({ jz_appearance_tg: 'dark' }) });
  tgDark.location.hash = '#tgWebAppData=x';
  const cases = [
    ['跟随、手机浅色', fakeWin({ dark: false }), {}],
    ['跟随、手机深色', fakeWin({ dark: true }), {}],
    ['没有 matchMedia', fakeWin({ mm: false }), {}],
    ['选浅色、手机深色', fakeWin({ local: fakeStorage({ jz_appearance: 'light' }), dark: true }), { 'data-theme': 'light' }],
    ['选深色、手机浅色', fakeWin({ local: fakeStorage({ jz_appearance: 'dark' }) }), { 'data-theme': 'dark' }],
    ['选深色、手机深色', fakeWin({ local: fakeStorage({ jz_appearance: 'dark' }), dark: true }), { 'data-theme': 'dark' }],
    ['Telegram 选深色', tgDark, { 'data-theme': 'dark' }],
  ];
  for (const [name, w, attrs] of cases) {
    runInline(w);
    assert.deepEqual(w.htmlAttrs, attrs, `${name}：data-theme`);
    assert.deepEqual(contents(w), [BAR, BAR], `${name}：两个 theme-color 都是开场的黑`);
    assert.deepEqual(classes(w), ['splash-bar'], `${name}：有 splash-bar`);
  }
  for (const dark of [false, true]) {
    assert.deepEqual(classes(runInline(fakeWin({ className: 'x', dark }))), ['x', 'splash-bar'], `原本的 className 留着（手机${dark ? '深' : '浅'}色）`);
  }
});

test('内嵌 script：开场那段（var nav 到载 Telegram SDK 之前，去注释）不读深浅：没有 matchMedia、prefers-color-scheme、data-theme、getAttribute', () => {
  const s = stripComments(inlineScript());
  const a = s.indexOf("var nav = '';");
  const b = s.indexOf('if (w.TelegramWebviewProxy)');
  assert.ok(a >= 0, '找得到开场那段的开头');
  assert.ok(b > a, '找得到开场那段的结尾');
  const part = s.slice(a, b);
  assert.ok(part.includes("'splash-bar'") && part.includes("'no-splash'"), '切到的是开场那段');
  for (const bad of ['matchMedia', 'prefers-color-scheme', 'data-theme', 'getAttribute']) {
    assert.ok(!part.includes(bad), `开场那段不准出现 ${bad}（开场不分深浅）`);
  }
});

const SPLASH_LIT_RGB = 'rgb(242, 252, 133)'; // 浏览器读回来的 SPLASH_BAR_LIT
// iOS 26 起，状态栏那条由系统照「贴着最上面的固定层」的底色填；刚好跟画面一样大的（宽、高都不到 1.05 倍）只取第一次的颜色，之后都不换
// （WebKit LocalFrameView::fixedContainerEdges 的 preferExistingColor；用户 12-22 真机：画面转黄绿了，状态栏还是黑的）
test('CSS：.splash 比画面宽（最宽的 iPad 1376 也超过 1.05 倍），多出来的刚好是透明边框 → 画布、状态字的位置不变', () => {
  const sp = topDecls('.splash');
  const m = /^0 -(\d+)px$/.exec(sp.margin ?? '');
  assert.ok(m, `margin 要是「0 -Npx」：${sp.margin}`);
  const n = Number(m[1]);
  assert.ok((1376 + 2 * n) / 1376 > 1.05, `左右各多 ${n}px 不够宽`);
  assert.equal(sp.border, 'solid transparent');
  assert.equal(sp['border-width'], `0 ${n}px`, '边框要跟多出来的一样宽');
});

test('endSplashBar：#splash 的底色换成首页最上面的颜色（iOS 26 状态栏跟着开场一起淡回去）', () => {
  for (const cls of [['splash-bar', 'splash-lit'], ['splash-bar']]) {
    const d = fakeDom({ cls });
    const el = { style: { backgroundColor: 'rgb(242, 253, 134)' } };
    d.deps.doc.getElementById = (id) => (id === 'splash' ? el : null);
    A.endSplashBar(d.deps);
    assert.equal(el.style.backgroundColor, 'var(--sky-top)');
  }
});

test('endSplashBar：刚点了跳过（底色才换成黄绿、还没画出来）→ 隔两格才换成首页的颜色，系统才不会从黑直接淡过去、中间一条灰的', () => {
  assert.equal(SPLASH_LIT_RGB, `rgb(${[1, 3, 5].map((i) => parseInt(A.SPLASH_BAR_LIT.slice(i, i + 2), 16)).join(', ')})`);
  const d = fakeDom({ cls: ['splash-bar', 'splash-lit'] });
  const el = { style: { backgroundColor: SPLASH_LIT_RGB } };
  const q = [];
  d.deps.doc.getElementById = () => el;
  d.deps.win = { ...d.deps.win, requestAnimationFrame: (fn) => q.push(fn) };
  A.endSplashBar(d.deps);
  assert.equal(el.style.backgroundColor, SPLASH_LIT_RGB, '当下不换');
  q.shift()();
  assert.equal(el.style.backgroundColor, SPLASH_LIT_RGB, '第一格跟点的那一下是同一次画出来的');
  q.shift()();
  assert.equal(el.style.backgroundColor, 'var(--sky-top)');
  assert.equal(q.length, 0);
});

test("SPLASH_BAR＝'#1C1C1B'＝内嵌 script 里那个字串＝.splash 的 background-color；SPLASH_BAR_LIT＝'#F2FC85'＝js/splash-c.js 抄的那份", () => {
  assert.equal(A.SPLASH_BAR, BAR);
  const s = stripComments(inlineScript());
  const lits = [...s.matchAll(/setAttribute\('content', '(#[0-9A-Fa-f]{6})'\)/g)].map((m) => m[1]);
  assert.deepEqual(lits, [A.SPLASH_BAR], '内嵌 script 写开场颜色的那一个字串');
  assert.equal(topDecls('.splash')['background-color'], A.SPLASH_BAR);
  assert.equal(A.SPLASH_BAR_LIT, '#F2FC85');
  const c = stripComments(readFileSync(new URL('../js/splash-c.js', import.meta.url), 'utf8'));
  assert.equal(c.split(`'${A.SPLASH_BAR_LIT}'`).length - 1, 1, 'js/splash-c.js 不能 import，抄一份：要同一个颜色');
});

// =====================================================================
// js/appearance.js
// =====================================================================
test("syncThemeColor：root 有 splash-bar → 两个 meta 都是 SPLASH_BAR（画面浅色、深色都一样，用户 12-13）；没有 splash-bar → 照 pref（值同 applyAppearance 的测试，从 TG_SKY_TOP 取）", () => {
  assert.equal(typeof A.syncThemeColor, 'function', 'syncThemeColor 要 export');
  const want = { system: [TG_SKY_TOP.light, TG_SKY_TOP.dark], light: chosenMetas('light'), dark: chosenMetas('dark') };
  for (const pref of ['system', 'light', 'dark']) {
    const on = fakeDom({ cls: ['splash-bar'], scheme: 'light' });
    A.syncThemeColor(pref, on.deps);
    assert.deepEqual(metaOf(on), [A.SPLASH_BAR, A.SPLASH_BAR], `splash-bar＋浅色 ${pref}`);
    assert.deepEqual(on.root.dataset, {}, '只写 meta，不碰 data-theme');
    assert.ok(on.root.classList.contains('splash-bar'), '不拿掉 splash-bar（那是 endSplashBar 的事）');
    assert.deepEqual(on.events, [], '不发事件');
    const darkShown = fakeDom({ cls: ['splash-bar'], scheme: 'dark' });
    A.syncThemeColor(pref, darkShown.deps);
    assert.deepEqual(metaOf(darkShown), [A.SPLASH_BAR, A.SPLASH_BAR], `splash-bar＋深色 ${pref}：开场不分深浅，一样是黑`);
    const off = fakeDom({ scheme: 'light' });
    A.syncThemeColor(pref, off.deps);
    assert.deepEqual(metaOf(off), want[pref], `没有 splash-bar ${pref}`);
  }
  // 开场期间 boot 再套一次外观（applyAppearance 呼叫 syncThemeColor）：开场的颜色不会被盖掉；data-theme 照设
  const boot = fakeDom({ cls: ['splash-bar'], scheme: 'light', metaInit: A.SPLASH_BAR });
  A.applyAppearance('light', boot.deps);
  assert.deepEqual(metaOf(boot), [A.SPLASH_BAR, A.SPLASH_BAR]);
  assert.deepEqual(boot.root.dataset, { theme: 'light' });
  const bootDark = fakeDom({ cls: ['splash-bar'], scheme: 'dark', metaInit: A.SPLASH_BAR });
  A.applyAppearance('dark', bootDark.deps);
  assert.deepEqual(metaOf(bootDark), [A.SPLASH_BAR, A.SPLASH_BAR], '选深色、开场期间 boot 再套一次：开场的颜色也不会被盖掉');
  assert.deepEqual(bootDark.root.dataset, { theme: 'dark' });
  // 已经转亮（js/splash-c.js 加 splash-lit）：boot 这时再套外观，不会把黄绿写回黑
  const lit = fakeDom({ cls: ['splash-bar', 'splash-lit'], metaInit: A.SPLASH_BAR_LIT });
  A.applyAppearance('dark', lit.deps);
  assert.deepEqual(metaOf(lit), [A.SPLASH_BAR_LIT, A.SPLASH_BAR_LIT]);
  // root 没有 classList（旧的假 root）、doc 没有 querySelectorAll、什么都不给：不丢错
  const old = fakeDom();
  delete old.root.classList;
  assert.doesNotThrow(() => A.syncThemeColor('dark', old.deps));
  assert.deepEqual(metaOf(old), chosenMetas('dark'));
  assert.doesNotThrow(() => A.syncThemeColor('dark', { ...fakeDom({ cls: ['splash-bar'] }).deps, doc: {} }));
  assert.doesNotThrow(() => A.syncThemeColor('light'));
  // 退路开关注入 false（同 applyAppearance）：没有 splash-bar → 维持手机的颜色
  const keep = fakeDom();
  A.syncThemeColor('dark', { ...keep.deps, themeColorFollowsChoice: false });
  assert.deepEqual(metaOf(keep), [TG_SKY_TOP.light, TG_SKY_TOP.dark]);
});

test("endSplashBar：拿掉 splash-bar 与 splash-lit；data-theme 'dark' → 两个 meta 都是 TG_SKY_TOP.dark；没有 data-theme → 各回 light／dark；doc 没有 querySelectorAll 也不丢错", () => {
  assert.equal(typeof A.endSplashBar, 'function', 'endSplashBar 要 export');
  const d = fakeDom({ cls: ['splash-bar', 'splash-lit', 'other'], theme: 'dark', metaInit: A.SPLASH_BAR_LIT });
  A.endSplashBar(d.deps);
  assert.deepEqual([...d.root.classList.set], ['other'], '只拿掉开场的两个');
  assert.deepEqual(metaOf(d), chosenMetas('dark'));
  assert.deepEqual(metaOf(d), A.THEME_COLOR_FOLLOWS_CHOICE ? [TG_SKY_TOP.dark, TG_SKY_TOP.dark] : [TG_SKY_TOP.light, TG_SKY_TOP.dark]);
  // 开场退场：先拿掉 splash-bar 再写，所以不会留着开场的颜色
  const l = fakeDom({ cls: ['splash-bar'], theme: 'light', metaInit: A.SPLASH_BAR });
  A.endSplashBar(l.deps);
  assert.equal(l.root.classList.contains('splash-bar'), false);
  assert.deepEqual(metaOf(l), chosenMetas('light'));
  for (const theme of [undefined, 'blue']) {
    const s = fakeDom({ cls: ['splash-bar'], theme, metaInit: A.SPLASH_BAR });
    A.endSplashBar(s.deps);
    assert.equal(s.root.classList.contains('splash-bar'), false, String(theme));
    assert.deepEqual(metaOf(s), [TG_SKY_TOP.light, TG_SKY_TOP.dark], `${theme}：当跟随，各回自己的颜色`);
  }
  assert.deepEqual(l.events, [], '不发事件');
  const noQs = fakeDom({ cls: ['splash-bar'], theme: 'dark' });
  assert.doesNotThrow(() => A.endSplashBar({ ...noQs.deps, doc: {} }));
  assert.equal(noQs.root.classList.contains('splash-bar'), false, 'doc 坏了照样拿掉 splash-bar');
  assert.doesNotThrow(() => A.endSplashBar());
  assert.doesNotThrow(() => A.endSplashBar({ root: null, doc: null, win: null }));
  assert.doesNotThrow(() => A.endSplashBar({ root: {}, doc: {}, win: {} }));
});
