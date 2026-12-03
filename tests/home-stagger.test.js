// 改版 C Task 18：首页账单列表错开进场与换月份（设计 §6.4；主控裁定 task-18-rulings.md 第 1、4–8 条）。
// takeStagger 是纯函数（逐列真值表，扫描 B4）；接线读原始码（mountHome 在闭包里，Node 没有 DOM）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as home from '../js/ui/home.js';

const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
// 比顺序前先拿掉行尾 // 注释（home.js 的引号字串里没有 //：tests/home-ring.test.js 的守卫锁着）
const code = js.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
// 切出一段：起点写完整（含括号）、只能有一处；终点在起点之后
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  assert.equal(s.indexOf(from, a + 1), -1, `${from} 不只一处`);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, `${from} 之后找不到 ${JSON.stringify(to)}`);
  return s.slice(a, b);
};
const renderSrc = () => slice(code, "function render(reason = 'data') {", 'function setOffset(');

test('takeStagger（纯函数）：旗标是 true 而且是资料变动、换月份、切回首页才跑；显示更多、背景回来、没有旗标都不跑', () => {
  const { takeStagger } = home;
  assert.equal(typeof takeStagger, 'function');
  const rows = [
    // [情况, 旗标, reason, 跑不跑]
    ['打开 App 第一次画', true, 'data', true],
    ['自己按 ‹ ›', true, 'month', true],
    ['按 ‹ › 后 100ms 空档内进了资料（合并成 data）', true, 'data', true],
    ['切回首页（闲置）', true, 'enter', true],
    ['切回首页、月份过期', true, 'month', true],
    ['同步、realtime', false, 'data', false],
    ['存好一笔、撤销', false, 'data', false],
    ['存好后跳月（reason data、月份变了）', false, 'data', false],
    ['统计页通知换月（背景）', false, 'month', false],
    ['显示更多', false, 'more', false],
    ['背景回来', false, 'wake', false],
    ['旗标 true 但先来的是显示更多（延后时被合并）', true, 'more', false],
    ['旗标 true 但先来的是背景回来', true, 'wake', false],
    ['没有旗标的 enter', false, 'enter', false],
  ];
  for (const [name, flag, reason, want] of rows) assert.equal(takeStagger(flag, reason), want, name);
  for (const flag of [1, 'true', {}, null, undefined]) assert.equal(takeStagger(flag, 'month'), false, `旗标要是 true：${String(flag)}`);
});

test('旗标：初值 true（第一次画出首页算）；自己按 ‹ › 在淡出之前设；背景被统计页通知换月不设；render 每次都取走（一行、不用 if），空月份提前 return 之前就取走', () => {
  assert.match(code, /\n {2}let staggerNext = true;/);
  assert.equal((code.match(/\bstaggerNext = true;/g) || []).length, 3, '宣告、goMonth、enter');
  assert.equal((code.match(/\bstaggerNext = false;/g) || []).length, 1, '只有 render 取走');
  const go = slice(code, 'function goMonth(delta) {', '\n  }\n');
  const iSet = go.indexOf('staggerNext = true;');
  const iSlide = go.indexOf('monthSlide.slide();');
  assert.ok(iSet >= 0 && iSlide > iSet, '先设旗标再淡出（不支援动画时 slide 会马上 swap、马上重画）');
  const sub = code.match(/\n {2}viewMonth\.subscribe\([^\n]*\n/);
  assert.ok(sub, '找不到 viewMonth.subscribe');
  assert.doesNotMatch(sub[0], /staggerNext/, '背景被统计页换月不设旗标');
  const r = renderSrc();
  assert.match(r, /\n {4}const stagger = takeStagger\(staggerNext, reason\); staggerNext = false;\n/);
  const iTake = r.indexOf('const stagger = takeStagger(');
  const iEmpty = r.indexOf('if (monthTx.length === 0) {');
  assert.ok(iTake >= 0 && iEmpty > iTake, '每次画都取走（含空月份提前 return）');
});

test('enter()：只在会重画时设旗标（月份过期或闲置），另起一行写在原本两句之前；不闲置不设（不然会留给下一次不相干的重画）', () => {
  const en = slice(code, 'function enter() {', '\n  }\n');
  assert.match(en, /^function enter\(\) \{\n {4}if \(viewMonth\.resolve\(store\.transactions\(\)\)\.month !== lastMonth \|\| isIdle\(\)\) staggerNext = true;\n {4}if \(viewMonth\.resolve\(store\.transactions\(\)\)\.month !== lastMonth\) requestRender\('month'\);\n {4}else if \(isIdle\(\)\) requestRender\('enter'\);$/);
});

test('换月份的退场对象是账单列表（div.home-list），不是整块 home-body：柠檬卡、「记一笔」、切换器留在原地', () => {
  assert.match(code, /\n {2}const list = h\('div', \{ class: 'home-list' \}\);/);
  assert.match(code, /\n {2}const monthSlide = createMonthSlide\(list, \(\) => requestRender\('month'\)\);/);
  assert.equal((code.match(/createMonthSlide\(/g) || []).length, 1);
  assert.doesNotMatch(code, /\bslide\(delta\)/, '方向拿掉了');
  // home-body 照留（版面用），但不是退场对象；list 里面只有日期区块（或空白提示），没有卡片与「记一笔」
  assert.match(code, /const body = h\('div', \{ class: 'home-body' \}, cardWrap, addBtn, drawer\);/);
  assert.match(code, /h\('section', \{ class: 'home-drawer', 'aria-labelledby': 'home-drawer-title' \},\s*h\('div', \{ class: 'home-drawer-head' \},\s*h\('h2', \{ class: 'home-drawer-title', id: 'home-drawer-title' \}, '账单'\), countEl\),\s*list, moreBtn\);/);
});

test('render：画好列表 → 还原捲动位置 → reveal（回到不透明）→ 量位置 → 错开进场，全在同一个同步工作里；只在不补位、不进场（listAnim 回 none）时跑；首页藏着不播', () => {
  const r = renderSrc();
  const iScroll = r.indexOf('else if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);');
  const iEnterBranch = r.indexOf("} else if (mode === 'enter'");
  const iCall = r.indexOf("revealList(stagger && mode === 'none', () => measureVisible(staggerEls(dayOrder), window.innerHeight));");
  assert.ok(iScroll >= 0, '还原捲动那行');
  assert.ok(iEnterBranch > iScroll, '本机刚存进场分支');
  assert.ok(iCall > iEnterBranch, '还原捲动、补位／本机刚存进场之后才 reveal＋错开进场');
  assert.doesNotMatch(r, /\bawait\b|setTimeout|requestAnimationFrame|queueMicrotask/, 'render 里没有 await／计时器');
  // 小函数：先 reveal，再（要播、首页没藏着时）量位置＋错开进场；targets 是函数 → reveal 之后才量
  const rl = slice(code, 'function revealList(play, targets) {', '\n  }\n');
  assert.match(rl, /^function revealList\(play, targets\) \{\n {4}monthSlide\.reveal\(\);\n {4}if \(play && !list\.closest\('\[hidden\]'\)\) playStagger\(targets\(\)\);$/);
});

test('进场对象照画面顺序：每天「日期标题 h2 → 那天的每张卡」（buildDay 留着标题的参照），交给 measureVisible（量到视窗底就停、最多 10 个）', () => {
  const bd = slice(code, 'function buildDay(date) {', '\n  }\n');
  assert.match(bd, /const headEl = h\('h2', \{ class: 'home-day-header' \}, labelEl, netEl\);/);
  assert.match(bd, /h\('section', \{ class: 'home-day', 'data-flip': `d\$\{date\}` \},\s*headEl, ul\)/);
  assert.match(bd, /return \{ el, headEl, labelEl, netEl, ul, label: null, net: null \};/);
  const se = slice(code, 'function staggerEls(keys) {', '\n  }\n');
  assert.match(se, /for \(const k of keys\) \{/);
  assert.match(se, /out\.push\(d\.headEl, \.\.\.d\.ul\.children\);/);
  assert.match(js, /^import \{ measureVisible, playStagger \} from '\.\/stagger\.js';$/m);
});

test('空月份：用「这个月有没有资料」判断（不是 visibleTargets 回空）；空白提示当一个进场对象，同一个小函数，紧接在原本那个 return 之前', () => {
  const r = renderSrc();
  const iEmpty = r.indexOf('if (monthTx.length === 0) {');
  const iRet = r.indexOf('return;', iEmpty);
  assert.ok(iEmpty >= 0 && iRet > iEmpty, '空月份那段');
  const empty = r.slice(iEmpty, iRet);
  assert.match(empty, /list\.replaceChildren\(emptyState\(\)\);/);
  const iTop = empty.indexOf("if (monthChanged && !list.closest('[hidden]')) window.scrollTo(0, 0);");
  const iCall = empty.indexOf('revealList(stagger, () => [...list.children]);');
  assert.ok(iTop >= 0 && iCall > iTop, '回顶端之后才 reveal＋进场');
  assert.match(empty, /revealList\(stagger, \(\) => \[\.\.\.list\.children\]\);\s*$/, '紧接在原本那个 return 前面');
  assert.equal((r.match(/revealList\(/g) || []).length, 2, '空月份与一般各一处');
  assert.doesNotMatch(code, /visibleTargets/, '首页不用「visibleTargets 回空」判断');
});
