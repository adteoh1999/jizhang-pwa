// 第 6 件 Task 10：index.html 里的开场画面（底色＋8 个字母升起）、内嵌 script 的「重新整理不画开场／开场期间状态栏柠檬」、
// js/appearance.js 的 SPLASH_BAR／syncThemeColor／endSplashBar。简报 .superpowers/sdd/2026-12-11-nav-theme/task-10-brief.md；
// 数值照手机样品 docs/nav-theme/sample/index.html 的开场（.fx-rise、.c1–.c8）。退场与开机接线是 Task 11（js/splash.js）。
// 用户 12-13 上线后修改（用户同意改这个档的旧测试，账本 fix6）：开场不分深浅——手机、App 是深是浅，一律整片柠檬、状态栏柠檬；
// 柠檬最上面加「先平 64px 再淡出 120px」的顶端淡出层（右上白光不碰状态栏，没有缝）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { stripComments } from './helpers/strip-comments.js';
import * as A from '../js/appearance.js';
import { TG_SKY_TOP } from '../js/tg-chrome.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const BAR = '#ECFF6E';
const LIGHT = light['--sky-top'];
const DARK = attrDark['--sky-top'];
const CARD_SEL = ['.home-card', '.stats-summary', '.wl-card'];
// 顶端淡出层每一格 [不透明度, 位置 px]（用户 12-13 选「先平 64px 再淡出 120px」；中间三格是 smoothstep 在 1/4、1/2、3/4 的值，手算）
const FADE = [[1, 0], [1, 64], [0.84, 94], [0.5, 124], [0.16, 154], [0, 184]];
const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

// ---------- HTML 小工具：只解析 <body> 里面（div／span／noscript 与文字），每个字元都要被吃到 ----------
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
function stops(value) {
  const g = norm(value).match(/linear-gradient\(170deg, (#[0-9A-F]{6}) 0%, (#[0-9A-F]{6}) 55%, (#[0-9A-F]{6}) 100%\)/);
  assert.ok(g, `找得到 170deg 三段柠檬：${value}`);
  return g.slice(1);
}
/** 首页卡共用的柠檬规则（同 tests/green-card.test.js:88 的找法：三个卡片选择器都在、有 170deg；只看最外层）。 */
function sharedLemon() {
  const hits = TOP.filter((r) => CARD_SEL.every((s) => r.sel.split(',').map((x) => x.trim()).includes(s)) && /linear-gradient\(170deg/.test(r.body));
  assert.equal(hits.length, 1, '首页卡共用柠檬规则要刚好一条');
  return decls(hits[0].body).background;
}
/** 逗号分开（括号里的逗号不算），每段去头尾空白。 */
function layers(value) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of norm(value)) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}
/** .splash 的 --splash-lemon 分层（没有就空阵列）。 */
const lemonLayers = () => layers(topDecls('.splash')['--splash-lemon'] ?? '');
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
test('index.html：body 第一个元素是 #splash（class splash、aria-hidden="true"），里面依序 .splash-card、.splash-word、.splash-status；.splash-word 的字是「my ledger」', () => {
  const sp = splashEl();
  assert.equal(sp.tag, 'div');
  assert.deepEqual(sp.attrs, { id: 'splash', class: 'splash', 'aria-hidden': 'true' });
  assert.deepEqual(shape(sp), ['div.splash-card', 'div.splash-word', 'div.splash-status'], '标签之间不放空白');
  const [card, word, status] = sp.kids;
  assert.deepEqual(card.kids, [], '.splash-card 是空的');
  assert.deepEqual(status.kids, [], '.splash-status 是空的（慢的时候 Task 11 才写字）');
  assert.equal(textOf(word), 'my ledger');
  assert.equal((html.match(/id="splash"/g) || []).length, 1, 'id splash 只有一个');
});

test('字母：.splash-ch 刚好 8 个，依序 m y l e d g e r，各有 splash-c1…splash-c8；分在两个 .splash-w（my／ledger），中间只有一个空格', () => {
  const word = splashEl().kids[1];
  assert.equal(word?.attrs?.class, 'splash-word', '#splash 第二个是 .splash-word');
  assert.deepEqual(shape(word), ['span.splash-w', '" "', 'span.splash-w']);
  const [w1, , w2] = word.kids;
  for (const w of [w1, w2]) assert.ok(w.kids.every((k) => k.tag === 'span'), '.splash-w 里只有字母、没有空白');
  assert.equal(textOf(w1), 'my');
  assert.equal(textOf(w2), 'ledger');
  const chs = [...w1.kids, ...w2.kids];
  assert.equal(chs.length, 8);
  assert.deepEqual(chs.map(textOf), ['m', 'y', 'l', 'e', 'd', 'g', 'e', 'r']);
  chs.forEach((c, i) => {
    assert.deepEqual(c.attrs, { class: `splash-ch splash-c${i + 1}` }, `第 ${i + 1} 个字母`);
    assert.equal(c.kids.length, 1, `第 ${i + 1} 个字母只有一个字`);
  });
  assert.equal((html.match(/\bsplash-ch\b/g) || []).length, 8, '整份 index.html 只有这 8 个字母');
});

// =====================================================================
// CSS
// =====================================================================
test('CSS：.splash-c1…c8 的 --k 依序 0、.176、.422、.572、.71、.832、.934、1', () => {
  const K = ['0', '.176', '.422', '.572', '.71', '.832', '.934', '1'];
  assert.deepEqual(K.map((_, i) => topDecls(`.splash-c${i + 1}`)['--k']), K);
});

test('CSS：@keyframes splash-letter-up 只有 transform（translateY(1.3em) → none）；.splash-ch 的 animation 是上面那串（时长 ×.55、延迟 ×.45×--k、cubic-bezier(.2, .9, .25, 1)、both）', () => {
  assert.deepEqual(frames('splash-letter-up'), [['from', { transform: 'translateY(1.3em)' }], ['to', { transform: 'none' }]]);
  const ch = topDecls('.splash-ch');
  assert.equal(ch.animation, 'splash-letter-up calc(var(--splash-letters) * .55) cubic-bezier(.2, .9, .25, 1) calc(var(--splash-letters) * .45 * var(--k)) both');
  assert.equal(ch.display, 'inline-block', 'transform 要在 inline-block 上才有用');
});

test('CSS：.splash 的 --splash-letters 是 .8s；z-index 比 app.css 其他所有 z-index 都大；app.css 里没有 #splash 选择器', () => {
  const sp = topDecls('.splash');
  assert.equal(sp['--splash-letters'], '.8s');
  const z = Number(sp['z-index']);
  assert.ok(Number.isInteger(z), `.splash 的 z-index 是整数：${sp['z-index']}`);
  const others = ALL.filter((r) => !r.body.includes('{') && r.sel !== '.splash')
    .flatMap((r) => [...r.body.matchAll(/z-index:\s*(-?\d+)/g)].map((m) => [r.sel, Number(m[1])]));
  assert.ok(others.length > 10, `找得到其他 z-index（${others.length}）`);
  const max = others.reduce((a, b) => (b[1] > a[1] ? b : a));
  assert.ok(z > max[1], `.splash ${z} 要大过其他最大的 ${max[0]} ${max[1]}`);
  assert.doesNotMatch(css, /#splash\b/, 'CSS 只用 .splash');
});

test('CSS：.no-splash .splash 有 display: none，而且写在设 display: grid 的 .splash 规则后面', () => {
  const base = TOP.filter((r) => r.sel === '.splash' && decls(r.body).display === 'grid');
  assert.equal(base.length, 1, '设 display: grid 的 .splash 规则');
  const hide = topRule('.no-splash .splash');
  assert.equal(decls(hide.body).display, 'none');
  assert.ok(hide.at > base[0].at, `.no-splash .splash（${hide.at}）要在 .splash（${base[0].at}）后面`);
});

test('CSS：.splash 有 splash-give-up 15s 保底；splash-give-up 只有 visibility: hidden；15 秒 > SPLASH_MAX_MS（Task 11 加常数后，这条在 splash.test 对照）', () => {
  const anim = topDecls('.splash').animation;
  // Task 12c：改成 from, to 都 hidden＋forwards（只写 to＋both 在 Chrome 播完进度是 0.9999999999998899，永远算 visible）
  assert.equal(anim, 'splash-give-up 1ms linear 15s forwards');
  assert.deepEqual(frames('splash-give-up'), [['from, to', { visibility: 'hidden' }]]);
  const m = anim.match(/^splash-give-up \S+ linear (\d+(?:\.\d+)?)s forwards$/);
  assert.ok(m, '读得到延迟');
  // 15 秒保底要比开场最长时间（10 秒保险，Task 11 的 SPLASH_MAX_MS）晚；跟常数的对照写在 Task 11 的 tests/splash.test.js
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

test('CSS：开场不分深浅（用户 12-13）——浅色 :root、两块深色都没有 --splash-* token；.splash 的底色写死 #ECFF6E', () => {
  for (const [name, block] of [['浅 :root', light], ['@media 深色', mediaDark], ['data-theme 深色', attrDark]]) {
    assert.deepEqual(Object.keys(block).filter((k) => k.startsWith('--splash-')), [], `${name}：不放开场 token`);
  }
  assert.equal(topDecls('.splash')['background-color'], '#ECFF6E');
});

test('CSS：.splash-w 有 clip-path: inset(0)、padding .1em .08em .2em、margin -.1em -.08em -.2em', () => {
  const w = topDecls('.splash-w');
  assert.equal(w['clip-path'], 'inset(0)');
  assert.equal(w.padding, '.1em .08em .2em');
  assert.equal(w.margin, '-.1em -.08em -.2em');
  assert.equal(w.display, 'inline-block');
  assert.equal(w.position, 'relative');
});

test('CSS：减少动态效果区块里 .splash-ch 没有动画、.splash-word 用 splash-word-in .3s；splash-word-in 只有 opacity', () => {
  const RM = '@media (prefers-reduced-motion: reduce)';
  const rm = ALL.filter((r) => r.parents.length === 1 && r.parents[0] === RM);
  const ch = rm.filter((r) => r.sel === '.splash-ch');
  assert.equal(ch.length, 1, '减少动态效果里的 .splash-ch 刚好一条');
  assert.equal(decls(ch[0].body).animation, 'none');
  assert.ok(ch[0].at > topRule('.splash-ch').at, '要写在 .splash-ch 基础规则后面（同优先度靠顺序）');
  const word = rm.filter((r) => r.sel === '.splash-word');
  assert.equal(word.length, 1, '减少动态效果里的 .splash-word 刚好一条');
  assert.equal(decls(word[0].body).animation, 'splash-word-in .3s ease both');
  assert.deepEqual(frames('splash-word-in'), [['from', { opacity: '0' }], ['to', { opacity: '1' }]]);
});

// 用户 12-13：开场不分深浅。开场规则（选择器里有 .splash）用到的 var(--x)：在任何 :root 区块（含深色、增加对比度那几块）定义的，
// 每一处的值都要跟浅色 :root 一样；没在 :root 定义的，要是开场规则自己定义的（--splash-letters、--splash-lemon、--k）。
test('CSS：开场规则用到的每个 var(--x) 不会跟深浅变：所有 :root 区块的值都跟浅色一样；不在 :root 的要是开场规则自己定义的', () => {
  const rules = ALL.filter((r) => !r.body.includes('{') && /\.splash(?:-[\w-]+)?(?![\w-])/.test(r.sel));
  assert.ok(rules.length >= 10, `找得到开场规则（${rules.length}）`);
  const used = new Set();
  const own = new Set();
  for (const r of rules) {
    for (const m of r.body.matchAll(/var\((--[\w-]+)/g)) used.add(m[1]);
    for (const k of Object.keys(decls(r.body))) if (k.startsWith('--')) own.add(k);
  }
  for (const n of ['--card-ink', '--card-ink-2', '--splash-lemon', '--splash-letters', '--k']) assert.ok(used.has(n), `开场有用到 ${n}：${[...used].join(' ')}`);
  const isRoot = (r) => r.sel.split(',').every((s) => s.trim().startsWith(':root'));
  assert.ok(ALL.filter((r) => !r.body.includes('{') && isRoot(r)).length >= 5, '找得到 :root 区块');
  for (const name of used) {
    if (own.has(name)) continue;   // 开场规则自己定义的（--k、--splash-lemon、--splash-letters），值在开场规则里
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
// 所以锁「允许清单」：选择器里提到 splash 的规则（含 @keyframes、退场的 :root.vt-splash），外层区块＋选择器要刚好是下面这些。
// 以后真的要加开场规则，先想清楚会不会跟深浅变，再把它加进这份清单。
const SPLASH_RULES = [
  ['', '.splash'], ['', '@keyframes splash-give-up'], ['', '.no-splash .splash'], ['', '.splash-card'], ['', '.splash-word'], ['', '.splash-w'],
  ['', '.splash-ch'], ['', '.splash-c1'], ['', '.splash-c2'], ['', '.splash-c3'], ['', '.splash-c4'], ['', '.splash-c5'], ['', '.splash-c6'],
  ['', '.splash-c7'], ['', '.splash-c8'], ['', '@keyframes splash-letter-up'], ['', '.splash-status'],
  ['@media (prefers-reduced-motion: reduce)', '.splash-ch'], ['@media (prefers-reduced-motion: reduce)', '.splash-word'], ['', '@keyframes splash-word-in'],
  ['', ':root.vt-splash::view-transition-old(root), :root.vt-splash::view-transition-new(root)'],
  ['', ':root.vt-splash::view-transition-group(hero)'], ['', ':root.vt-splash::view-transition-old(splash-word)'],
];
test('CSS：提到 splash 的规则只有允许清单里那些（外层只能是最外层或减少动态效果；深色区块、data-theme 都不准碰开场；开场规则里面不准再包一层）', () => {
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

test('CSS：开场柠檬 --splash-lemon（写在 .splash）依序三层：顶端淡出、右上白光、170deg；后两层＝首页卡共用柠檬规则（green-card.test.js:88 找到的那条）；.splash 底图与 .splash-card 都用它', () => {
  const L = lemonLayers();
  assert.equal(L.length, 3, `三层：${L.join(' | ')}`);
  assert.match(L[0], /^linear-gradient\(180deg, /, '第一层是由上往下的淡出');
  assert.equal(`${L[1]}, ${L[2]}`, sharedLemon(), '后两层＝首页卡共用规则（白光在前、170deg 在后）');
  assert.deepEqual(stops(L[2]), ['#ECFF6E', '#E7FE54', '#DFF645']);
  assert.equal(topDecls('.splash')['background-image'], 'var(--splash-lemon)');
  assert.equal(topDecls('.splash-card').background, 'var(--splash-lemon)');
});

// 用户 12-13 选 B：最上面 64px 整片不透明的平柠檬（比多数 iPhone 状态栏高，超出一点也落在淡出最平的那段；开头图是整个萤幕，假设最上面被状态栏盖住、真机看），
// 再用 120px 照 smoothstep 淡到全透明，露出右上白光。真的画出来有没有缝，tests/startup-images 量开头图的像素。
test('CSS：顶端淡出层每一格都是 #ECFF6E（rgba(236, 255, 110, a)）；0–64px 不透明、184px 全透明、中间 0.84／0.5／0.16（94／124／154px）', () => {
  const m = (lemonLayers()[0] ?? '').match(/^linear-gradient\(180deg, (.*)\)$/);
  assert.ok(m, '找得到 linear-gradient(180deg, …)');
  const got = layers(m[1]).map((s) => {
    const x = s.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\) (\d+)(?:px)?$/);
    assert.ok(x, `看不懂这一格：${s}`);
    return { rgb: [Number(x[1]), Number(x[2]), Number(x[3])], a: Number(x[4]), at: Number(x[5]) };
  });
  assert.deepEqual(got.map((g) => [g.a, g.at]), FADE);
  for (const g of got) assert.deepEqual(g.rgb, [236, 255, 110], '颜色都是 #ECFF6E');
});

test('CSS：开场的 keyframes 名字都以 splash- 开头', () => {
  const names = new Set();
  for (const r of ALL.filter((x) => !x.body.includes('{') && /\.splash(?:-[\w-]+)?(?![\w-])/.test(x.sel))) {
    const d = decls(r.body);
    for (const k of ['animation', 'animation-name']) if (d[k]) animNames(d[k]).forEach((n) => names.add(n));
  }
  assert.deepEqual([...names].sort(), ['splash-give-up', 'splash-letter-up', 'splash-word-in']);
  for (const n of names) {
    assert.ok(n.startsWith('splash-'), n);
    assert.equal(css.split(`@keyframes ${n} {`).length - 1, 1, `@keyframes ${n} 刚好一个`);
  }
});

// 简报没列、另加：开场最要紧的底色写法（iOS 26 状态栏取样 background-color）与其余版面
test('CSS：.splash 底色是纯色 background-color: #ECFF6E、渐层另放 background-image；.splash-card 盖满（100%×100%、没有圆角）；.splash-word、.splash-status 照简报（状态字 var(--card-ink-2)）', () => {
  const sp = topDecls('.splash');
  assert.equal(sp['background-color'], '#ECFF6E');
  assert.equal(sp['background-image'], 'var(--splash-lemon)');
  assert.ok(!('background' in sp), '不写 background 简写（会把 background-color 一起盖掉）');
  for (const [k, v] of [['position', 'fixed'], ['inset', '0'], ['display', 'grid'], ['place-items', 'center']]) assert.equal(sp[k], v, k);
  const card = topDecls('.splash-card');
  for (const [k, v] of [['position', 'absolute'], ['inset', '0'],
    ['width', '100%'], ['height', '100%'], ['view-transition-name', 'hero']]) {
    assert.equal(card[k], v, `.splash-card ${k}`);
  }
  // fix6 截图量到：网页高 797（390×844 扣 47pt 状态栏）时，top: 50%＋translate(-50%) 落在半个点上，
  // 第 2 列实体像素漏出右上白光（跟上一列差 16）；改 inset: 0、不用 translate 就没有（tmp/fix6 exp-v1）
  for (const k of ['left', 'top', 'transform', 'translate']) assert.ok(!(k in card), `.splash-card 不写 ${k}（单数高度会落在半个点上、顶端漏光）`);
  assert.ok(!('border-radius' in card), '.splash-card 盖满整个画面，不写圆角');
  assert.equal(card.background, 'var(--splash-lemon)');
  const word = topDecls('.splash-word');
  for (const [k, v] of [['position', 'relative'], ['view-transition-name', 'splash-word'], ['font-size', '38px'], ['font-weight', '700'],
    ['letter-spacing', '-0.035em'], ['line-height', '1.2'], ['color', 'var(--card-ink)'], ['white-space', 'nowrap']]) {
    assert.equal(word[k], v, `.splash-word ${k}`);
  }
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
  assert.deepEqual(contents(rl), chosen(LIGHT), '选了浅色、重新整理：照第一帧套外观，不变柠檬');
  assert.deepEqual(classes(runInline(fakeWin({ nav: 'reload', className: 'x' }))), ['x', 'no-splash'], '原本的 className 留着');
  for (const nav of ['navigate', 'back_forward']) {
    assert.ok(!classes(runInline(fakeWin({ nav }))).includes('no-splash'), nav);
  }
  // 读不到这次是怎么打开的（没有 performance、没有 getEntriesByType、丢错、空清单）：当一般打开（主控裁定 10-1）——
  // 照样画开场（没有 no-splash），状态栏也跟开场一样变柠檬（用户 12-13 起手机深色也一样）
  for (const perf of ['none', 'nofn', 'throw', 'empty']) {
    for (const dark of [false, true]) {
      const tag = `${perf}、手机${dark ? '深' : '浅'}色`;
      const w = fakeWin({ perf, dark });
      assert.doesNotThrow(() => runInline(w), tag);
      assert.deepEqual(classes(w), ['splash-bar'], `${tag}：有 splash-bar、没有 no-splash`);
      assert.deepEqual(contents(w), ['#ECFF6E', '#ECFF6E'], `${tag}：两个 theme-color 都是柠檬`);
    }
  }
  const broken = fakeWin({ nav: 'reload' });
  broken.document = null;
  assert.doesNotThrow(() => runInline(broken), 'document 坏掉也不丢错');
});

test('内嵌 script：开场不分深浅（用户 12-13）——跟随（手机浅／深）、没有 matchMedia、选浅色、选深色、Telegram 选深色：两个 theme-color 都是 #ECFF6E、有 splash-bar；data-theme 照第一帧套外观', () => {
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
    assert.deepEqual(contents(w), ['#ECFF6E', '#ECFF6E'], `${name}：两个 theme-color 都是柠檬`);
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

test("SPLASH_BAR＝'#ECFF6E'＝内嵌 script 里那个字串＝.splash 的 background-color＝顶端淡出层的颜色＝170deg 的第一色", () => {
  assert.equal(A.SPLASH_BAR, '#ECFF6E');
  const s = stripComments(inlineScript());
  const lits = [...s.matchAll(/setAttribute\('content', '(#[0-9A-Fa-f]{6})'\)/g)].map((m) => m[1]);
  assert.deepEqual(lits, [A.SPLASH_BAR], '内嵌 script 写柠檬的那一个字串');
  assert.equal(topDecls('.splash')['background-color'], A.SPLASH_BAR);
  const L = lemonLayers();
  const rgb = (L[0] ?? '').match(/^linear-gradient\(180deg, rgba\((\d+), (\d+), (\d+), 1\) 0,/);
  assert.ok(rgb, `淡出层第一格：${L[0]}`);
  assert.equal(`#${rgb.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase(), A.SPLASH_BAR);
  assert.equal(stops(L[2] ?? '')[0], A.SPLASH_BAR);
  assert.equal(BAR, A.SPLASH_BAR);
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
    assert.deepEqual(metaOf(darkShown), [A.SPLASH_BAR, A.SPLASH_BAR], `splash-bar＋深色 ${pref}：开场不分深浅，一样柠檬`);
    const off = fakeDom({ scheme: 'light' });
    A.syncThemeColor(pref, off.deps);
    assert.deepEqual(metaOf(off), want[pref], `没有 splash-bar ${pref}`);
  }
  // 开场期间 boot 再套一次外观（applyAppearance 呼叫 syncThemeColor）：柠檬不会被盖掉；data-theme 照设
  const boot = fakeDom({ cls: ['splash-bar'], scheme: 'light', metaInit: A.SPLASH_BAR });
  A.applyAppearance('light', boot.deps);
  assert.deepEqual(metaOf(boot), [A.SPLASH_BAR, A.SPLASH_BAR]);
  assert.deepEqual(boot.root.dataset, { theme: 'light' });
  const bootDark = fakeDom({ cls: ['splash-bar'], scheme: 'dark', metaInit: A.SPLASH_BAR });
  A.applyAppearance('dark', bootDark.deps);
  assert.deepEqual(metaOf(bootDark), [A.SPLASH_BAR, A.SPLASH_BAR], '选深色、开场期间 boot 再套一次：柠檬也不会被盖掉');
  assert.deepEqual(bootDark.root.dataset, { theme: 'dark' });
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

test("endSplashBar：拿掉 splash-bar；data-theme 'dark' → 两个 meta 都是 TG_SKY_TOP.dark；没有 data-theme → 各回 light／dark；doc 没有 querySelectorAll 也不丢错", () => {
  assert.equal(typeof A.endSplashBar, 'function', 'endSplashBar 要 export');
  const d = fakeDom({ cls: ['splash-bar', 'other'], theme: 'dark', metaInit: A.SPLASH_BAR });
  A.endSplashBar(d.deps);
  assert.deepEqual([...d.root.classList.set], ['other'], '只拿掉 splash-bar');
  assert.deepEqual(metaOf(d), chosenMetas('dark'));
  assert.deepEqual(metaOf(d), A.THEME_COLOR_FOLLOWS_CHOICE ? [TG_SKY_TOP.dark, TG_SKY_TOP.dark] : [TG_SKY_TOP.light, TG_SKY_TOP.dark]);
  // 开场退场：先拿掉 splash-bar 再写，所以不会留着柠檬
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
