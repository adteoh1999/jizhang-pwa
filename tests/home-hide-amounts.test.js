// 第一批 Task 6e：眼睛连账单列金额、每天小计、左滑删除钮的读屏名字、首页左滑删除的提示条也藏（圆环眼睛设计二；用户答 C3＋12-13 补充）。
// 首页在 mountHome 闭包里、Node 没有 DOM（tests/home-tng.test.js:52）：纯函数直接测，接线读原始码。
// home.js 用命名空间取：新函数还没有时这档照样载入、在断言红（不是 import 错）。
// 藏着时一律「RM ••••」：不带正负号、不用收入颜色；读屏念「已隐藏」（看得到的字 aria-hidden，同结余卡 flowValue）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as home from '../js/ui/home.js';

const MINUS = String.fromCodePoint(0x2212);   // formatRM 的负号（不直接写进原始码，免得跟连字号看混）
const HIDDEN = `RM ${home.MASK}`;             // 「RM ••••」（首页自己的遮住写法，cardView 也是这样）
const fn = (name) => {
  assert.equal(typeof home[name], 'function', `home.js 要汇出 ${name}`);
  return home[name];
};

// ---------- 纯函数 ----------
test('rowAmountView 支出：「−RM 18.50」、没有 is-income、读屏同字（跟改之前一样）', () => {
  assert.deepEqual(fn('rowAmountView')({ kind: 'expense', amount_minor: 1850 }, false),
    { text: `${MINUS}RM 18.50`, cls: 'home-row-amount', sr: `${MINUS}RM 18.50` });
});

test('rowAmountView 收入：「+RM 5,000.00」、有 is-income（绿字）、读屏同字', () => {
  assert.deepEqual(fn('rowAmountView')({ kind: 'income', amount_minor: 500000 }, false),
    { text: '+RM 5,000.00', cls: 'home-row-amount is-income', sr: '+RM 5,000.00' });
});

test('rowAmountView 藏着：收入、支出都是「RM ••••」、不带正负号、没有 is-income、读屏「已隐藏」', () => {
  const want = { text: HIDDEN, cls: 'home-row-amount', sr: '已隐藏' };
  assert.equal(HIDDEN, 'RM ••••');
  // 整个物件逐字比：cls 只有 home-row-amount（没有 is-income）、text 没有正负号
  for (const tx of [{ kind: 'expense', amount_minor: 1850 }, { kind: 'income', amount_minor: 500000 }, { kind: 'income', amount_minor: 9999999999 }]) {
    assert.deepEqual(fn('rowAmountView')(tx, true), want, JSON.stringify(tx));
  }
});

test('dayNetView：正数带「+」、负数「−」、0 不带；藏着时一律「RM ••••」、读屏「已隐藏」', () => {
  const f = fn('dayNetView');
  assert.deepEqual(f(1000, false), { text: '+RM 10.00', sr: '+RM 10.00' });
  assert.deepEqual(f(-1850, false), { text: `${MINUS}RM 18.50`, sr: `${MINUS}RM 18.50` });
  assert.deepEqual(f(0, false), { text: 'RM 0.00', sr: 'RM 0.00' });
  for (const n of [1000, -1850, 0, 123456789]) assert.deepEqual(f(n, true), { text: HIDDEN, sr: '已隐藏' }, String(n));
});

test('rowDeleteLabel：显示时「删除 午餐 −RM 18.50」（跟改之前同字）；藏着时「删除 午餐，金额已隐藏」', () => {
  const f = fn('rowDeleteLabel');
  assert.equal(f('午餐', `${MINUS}RM 18.50`, false), `删除 午餐 ${MINUS}RM 18.50`);
  assert.equal(f('薪水', '+RM 5,000.00', false), '删除 薪水 +RM 5,000.00');
  assert.equal(f('午餐', `${MINUS}RM 18.50`, true), '删除 午餐，金额已隐藏');
});

// ---------- home.js 原始码形状 ----------
// 先去 /* */ 与 // 注释，只在注释里提到不能过（前提：home.js 的引号字串里没有 // 与 /*，由 tests/home-prev-income.test.js 的前提测试守着）
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
const js = stripComments(readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8'));
// 切出一段：起点写完整（含括号）、只能有一处；终点在起点之后
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  assert.equal(s.indexOf(from, a + 1), -1, `${from} 不只一处`);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, `${from} 之后找不到 ${JSON.stringify(to)}`);
  return s.slice(a, b);
};
// 失败时只印短讯息（不把整段原始码印出来）
const has = (s, re, msg) => assert.ok(re.test(s), msg);
const hasNot = (s, re, msg) => assert.ok(!re.test(s), msg);
// 列表重画、重建、重排、进场动画：眼睛切换不能走到这些
const REBUILD = /replaceChildren|syncChildren|requestRender|flushRender|(^|[^\w])render\(|buildRow\(|fillRow\(|buildDay\(|playStagger|playFlip|playEnter/;

test('fillRow：金额那一格照当下的眼睛画（rowAmountView(tx, hidden)），删除钮读屏名字用 rowDeleteLabel', () => {
  const fr = slice(js, '  function fillRow(rec, tx) {', '\n  }\n');
  has(fr, /rowAmountView\(tx, hidden\)/, 'fillRow 要用 rowAmountView(tx, hidden)');
  has(fr, /rec\.amt = \{/, '金额那一格记在 rec.amt（眼睛切换时只换它）');
  has(fr, /rec\.del\.setAttribute\('aria-label', rowDeleteLabel\(row\.name, rowAmountView\(tx, false\)\.text, hidden\)\);/,
    '删除钮读屏名字用 rowDeleteLabel(row.name, 显示时的金额字, hidden)');
});

test('fillRow：金额格的读屏结构——看得到的字那格 aria-hidden、读屏字那格 .sr-only（同每天小计格、结余卡 flowValue）', () => {
  const fr = slice(js, '  function fillRow(rec, tx) {', '\n  }\n');
  // 逐字锁整行、绑住 a.text／a.sr：图标格的 aria-hidden、名字格「TNG 自动记账，」的 .sr-only 不会误中
  has(fr, /const amtVis = h\('span', \{ 'aria-hidden': 'true' \}, a\.text\);/, '金额看得到的字那格要 aria-hidden（读屏只念旁边的读屏字）');
  has(fr, /const amtSr = h\('span', \{ class: 'sr-only' \}, a\.sr\);/, '金额读屏字那格要 .sr-only');
  // rec.amt 怎么接这两格也逐字锁：vis／sr 接反的话，眼睛一切换「已隐藏」写进看得到的那格、金额字写进读屏格（复审 m2）
  has(fr, /rec\.amt = \{ el: h\('span', \{ class: a\.cls \}, amtVis, amtSr\), vis: amtVis, sr: amtSr \};/,
    'rec.amt 的 vis 接看得到的字那格（amtVis）、sr 接读屏字那格（amtSr）');
});

test('setHidden：在 paintCard(false) 之外多叫 paintAmounts()；这段不重画列表（没有 replaceChildren／syncChildren／requestRender／render(）', () => {
  const sh = slice(js, 'function setHidden(next) {', 'function floatUp(tx) {');
  has(sh, /paintCard\(false\);/, 'paintCard(false) 照旧');
  has(sh, /paintAmounts\(\);/, 'setHidden 要叫 paintAmounts()');
  hasNot(sh, /replaceChildren|syncChildren|requestRender|(^|[^\w])render\(/, '眼睛切换不能重画、重排列表');
});

test('paintAmounts：只换所有列金额格与每天小计的字、class、读屏字、删除钮读屏名字，不重建、不重排、不进场', () => {
  const pa = slice(js, '  function paintRowAmount(rec) {', 'let dragging = 0;');
  has(pa, /function paintAmounts\(\) \{/, '要有 paintAmounts');
  hasNot(pa, REBUILD, 'paintAmounts 那几个函数不能重画、重建、重排列表或播进场');
  const row = slice(pa, 'function paintRowAmount(rec) {', '\n  }\n');
  has(row, /const a = rowAmountView\(rec\.tx, hidden\);/, '列金额照当下的眼睛');
  for (const w of ['rec.amt.vis.textContent = a.text;', 'rec.amt.sr.textContent = a.sr;', 'rec.amt.el.className = a.cls;']) {
    assert.ok(row.includes(w), `paintRowAmount 要有 ${w}`);
  }
  has(row, /rec\.del\.setAttribute\('aria-label', rowDeleteLabel\(rec\.name, rowAmountView\(rec\.tx, false\)\.text, hidden\)\);/, '删除钮读屏名字跟着换');
  const day = slice(pa, 'function paintDayNet(d) {', '\n  }\n');
  has(day, /const v = dayNetView\(d\.netMinor, hidden\);/, '每天小计照原值与当下的眼睛');
  const all = slice(pa, 'function paintAmounts() {', '\n  }\n');
  has(all, /for \(const rec of rows\.values\(\)\)[^\n]*paintRowAmount\(rec\);/, '每一列都换');
  has(all, /for \(const d of dayRecs\.values\(\)\) paintDayNet\(d\);/, '每天小计都换');
});

test('每天小计：buildDay 的小计格里放看得到的字＋读屏字；render 另记原值 d.netMinor，经 paintDayNet 画（不直接写 netEl 的字）', () => {
  const bd = slice(js, 'function buildDay(date) {', '\n  }\n');
  has(bd, /const netEl = h\('span', \{ class: 'home-day-net' \}, h\('span', \{ 'aria-hidden': 'true' \}\), h\('span', \{ class: 'sr-only' \}\)\);/,
    '小计格：aria-hidden 的字＋.sr-only 读屏字');
  const day = slice(js, 'function paintDayNet(d) {', '\n  }\n');
  has(day, /d\.netEl\.firstChild\.textContent = v\.text;/, '看得到的字');
  has(day, /d\.netEl\.lastChild\.textContent = v\.sr;/, '读屏字');
  const r = slice(js, "function render(reason = 'data') {", 'function setOffset(');
  has(r, /d\.netMinor = g\.net;\s*paintDayNet\(d\);/, 'render 记原值再画');
  hasNot(r, /netEl\.textContent/, 'render 不能直接写 netEl 的字（会把里面的两格冲掉）');
});

test('左滑删除：显示版那句原样、另算遮住版，两句都在滑出之前；showToast(msg, { 之前才照眼睛把 msg 换成遮住版', () => {
  const del = slice(js, 'function deleteRow(rec) {', '\n  }\n');
  const iShown = del.indexOf('deletedToastText(rec.tx, store.categoryById(rec.tx.category_id))');
  const iMasked = del.indexOf('deletedToastText(rec.tx, store.categoryById(rec.tx.category_id), true)');
  const iSlide = del.indexOf('slideOut(rec.el)');
  const iShow = del.indexOf('showToast(msg, {');
  assert.ok(iShown >= 0, '显示版那句原样在');
  assert.ok(iMasked >= 0, '要另算遮住版 deletedToastText(…, true)');
  assert.ok(iSlide > 0 && iShown < iSlide && iMasked < iSlide, '两句都在开始滑出之前算好（用滑掉时看到的那笔）');
  assert.ok(iShow > iSlide, 'showToast(msg, { 原样、在滑出之后');
  const m = del.match(/if \(hidden\) msg = msgHidden;/);
  assert.ok(m, '出提示条之前要照 hidden 把 msg 换成遮住版');
  assert.ok(m.index > iSlide && m.index < iShow, '换句子在滑出之后、showToast 之前（出提示条那一刻才看眼睛）');
  assert.equal(del.split('showToast(').length - 1, 1, 'deleteRow 只有一个 showToast');
});

// ---------- 第一批 Task 6f（用户 12-14 答第 9 题）：编辑面板按「删除」的提示条也跟着眼睛 ----------
// 首页点一列开的编辑面板（唯一有「删除」的）把眼睛交进去：amountsHidden: () => hidden（面板删完、出提示条那一刻才读）。
// 「＋ 新增」那颗没有删除、不传（tests/tg-chrome-wiring.test.js:85 逐字锁它）。
test('点列开编辑面板：传 amountsHidden: () => hidden（首页当下的眼睛）；「新增」那颗不传', () => {
  const click = slice(js, 'function onRowClick(rec) {', '\n  }\n');
  has(click, /openEntrySheet\(store, \{ transaction: rec\.tx, onAddCategory, amountsHidden: \(\) => hidden \}\);/,
    '点列开面板要传 amountsHidden: () => hidden');
  assert.equal(js.split('openEntrySheet(').length - 1, 2, 'home.js 只有两处开面板（新增、点列编辑）');
  assert.equal(js.split('amountsHidden').length - 1, 1, '只有点列编辑那一处传 amountsHidden');
});
