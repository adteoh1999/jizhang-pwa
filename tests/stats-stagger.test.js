// 改版 C Task 18：统计页分类列错开进场与换月份（设计 §6.4；主控裁定 task-18-rulings.md 第 2、7、13–16 条）。
// staggerTargets 是汇出的纯函数（跟 playRings 一样用假 window 测）；接线读原始码（mountStats 在闭包里，Node 没有 DOM）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as SV from '../js/ui/stats-view.js';

const src = readFileSync(new URL('../js/ui/stats-view.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
// 比顺序、数次数前先拿掉行尾 // 注释（stats-view.js 的字串里没有 //）
const code = src.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
// 切出一个函数：起点写完整（含括号）、只能有一处；终点是函数结尾的「\n  }\n」
const fnOf = (head) => {
  const a = code.indexOf(head);
  assert.ok(a >= 0, `找不到 ${head}`);
  assert.equal(code.indexOf(head, a + 1), -1, `${head} 不只一处`);
  const b = code.indexOf('\n  }\n', a);
  assert.ok(b > a, `${head} 找不到结尾`);
  return code.slice(a, b);
};

function withWindow(innerHeight, run) {
  const keep = globalThis.window;
  globalThis.window = { innerHeight };
  try { return run(); } finally { if (keep === undefined) delete globalThis.window; else globalThis.window = keep; }
}

test('staggerTargets（纯函数）：这个月这一类没记录 → 只排那句空白提示；有列 → 照当下位置量，视窗里看得到的前 10 列（回列的元素，照画面顺序）', () => {
  const { staggerTargets } = SV;
  assert.equal(typeof staggerTargets, 'function');
  const emptyEl = { name: 'drawerEmpty' };
  assert.deepEqual(withWindow(844, () => staggerTargets([], emptyEl)), [emptyEl]);
  assert.equal(withWindow(844, () => staggerTargets([], emptyEl))[0], emptyEl, '就是那个节点');
  // 15 列、每列高 62、间距 8，第一列从 −100 开始（捲上去了）；视窗 0..844 → 看得到第 1..13 列，取前 10 个
  let measured = 0;
  const rows = Array.from({ length: 15 }, (_, i) => {
    const top = -100 + i * 70;
    const el = { i, getBoundingClientRect: () => { measured += 1; return { top, bottom: top + 62 }; } };
    return { el, ring: {}, view: {} };
  });
  const got = withWindow(844, () => staggerTargets(rows, emptyEl));
  assert.deepEqual(got.map((el) => el.i), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const el of got) assert.equal(el, rows[el.i].el, '回列的元素本身');
  assert.equal(measured, 15, '分类最多二三十列：每列量一次');
  // 视窗变矮（只看得到第 1..3 列）→ 只排这 3 列；刚好碰到视窗底的不算
  assert.deepEqual(withWindow(180, () => staggerTargets(rows, emptyEl)).map((el) => el.i), [1, 2, 3]);
  assert.deepEqual(withWindow(110, () => staggerTargets(rows, emptyEl)).map((el) => el.i), [1, 2]);
});

test('进入统计页：（月份过期先重画）→ 图进场（先换成今天的）→ 小圆环转 → 分类列错开进场（先让圆环量位置再动列，裁定 13）', () => {
  const en = fnOf('function enter() {');
  assert.match(en, /^function enter\(\) \{\n {4}if \(viewMonth\.resolve\(store\.transactions\(\)\)\.month !== lastMonth\) render\(\);\n {4}paintChart\(\);\n {4}chart\.enter\(\);\n {4}playRings\(catRows\);\n {4}playStagger\(staggerTargets\(catRows, drawerEmpty\)\);$/);
});

test('错开进场只在换月份（swap 之后）与进入统计页跑：切换支出／收入照旧整块淡入、资料更新与背景被首页换月只重画（裁定 13、14）', () => {
  assert.doesNotMatch(fnOf('function setKind(k) {'), /playStagger|monthSlide/, '切换支出／收入不跑错开进场');
  assert.doesNotMatch(fnOf('function render() {'), /playStagger|monthSlide|staggerTargets/, '重画本身不播（第一次画在背景、资料更新、背景回来）');
  assert.equal((code.match(/\bplayStagger\(/g) || []).length, 2, '刚好两处：swapMonth、enter');
  assert.match(fnOf('function swapMonth() {'), /playStagger\(/);
  assert.match(fnOf('function enter() {'), /playStagger\(/);
  assert.equal((code.match(/\bmonthSlide\.reveal\(\)/g) || []).length, 1, '只有 swapMonth reveal（背景被首页换月不碰退场）');
  assert.match(code, /\n {2}viewMonth\.subscribe\(\(m, src\) => \{ if \(src !== 'stats'\) render\(\); \}\);/);
});

test('换月份的退场对象是分类列（ul.stats-group），DOM 不动；摘要、切换、图、合计、空白提示都不在里面；方向拿掉（裁定 2、3）', () => {
  assert.match(code, /\n {2}const list = h\('ul', \{ class: 'stats-group', role: 'list' \}\);/);
  assert.match(code, /\n {2}const monthSlide = createMonthSlide\(list, swapMonth\);/);
  assert.equal((code.match(/createMonthSlide\(/g) || []).length, 1);
  assert.match(code, /h\('section', \{ class: 'stats-drawer', 'aria-labelledby': 'stats-drawer-title' \},\s*h\('div', \{ class: 'home-drawer-head' \},\s*h\('h2', \{ class: 'home-drawer-title', id: 'stats-drawer-title' \}, '分类'\), drawerTotal\),\s*list, drawerEmpty\);/);
  assert.match(code, /const body = h\('div', \{ class: 'stats-body' \}, summary, h\('div', \{ class: 'stats-segs' \}, seg\.element, chart\.switcher\), chart\.card, drawer\);/);
  const go = fnOf('function goToMonth(next) {');
  assert.doesNotMatch(go, /\bdelta\b/, '点图换月不再算方向（设计 §6.4「不再整块横滑」）');
  assert.match(go, /\n {4}monthSlide\.slide\(\);$/);
});

test('空列表守门补强（扫描 C14，接 stats-glass.test.js「分类列表不能藏起来」）：分类列 list 不能用属性、行内样式或 :empty 藏起来', () => {
  for (const bad of [/\blist\.toggleAttribute\(\s*'hidden'/, /\blist\.setAttribute\(\s*'hidden'/, /\blist\.style\.display\b/]) {
    assert.doesNotMatch(src, bad, `stats-view.js 不能 ${bad}`);
  }
  assert.doesNotMatch(css, /\.stats-group:empty\b/, 'CSS 不能用 :empty 藏空的分类列表');
});
