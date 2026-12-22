// v3.8 首页按月份显示（用户 2026-12-01 同意；与统计页连动；fable-reviewer 方案审核 r2）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardLabelText, emptyText, meterText, cardView, listAnim, jumpTarget, jumpPlan, paintCardEarly } from '../js/ui/home.js';
import { shouldAnimateCard, markSaved, peekSaved, takeSavedForList, markUndo, peekUndo, clearUndo } from '../js/ui/motion.js';
import { ICON_DATA } from '../js/ui/icons.js';

const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, `找不到 ${to}`);
  return s.slice(a, b);
};
const rule = (sel) => slice(css, `\n${sel} {`, '}');

// ---------- 纯函数 ----------
test('cardLabelText：本月「本月结余」，其他月「N 月结余」（不写年份）', () => {
  assert.equal(cardLabelText('2026-12', '2026-12'), '本月结余');
  assert.equal(cardLabelText('2026-11', '2026-12'), '11 月结余');
  assert.equal(cardLabelText('2025-12', '2026-12'), '12 月结余');
  assert.equal(cardLabelText('2027-01', '2026-12'), '1 月结余');
});

test('emptyText：本月／以前的月份／未来的月份', () => {
  assert.deepEqual(emptyText('2026-12', '2026-12'), { title: '12 月还没有记账', sub: '点上面的「记一笔」开始记账' });
  assert.deepEqual(emptyText('2026-10', '2026-12'), { title: '10 月没有记账', sub: '要补记的话，记一笔时把日期选到 10 月' });
  assert.deepEqual(emptyText('2027-02', '2026-12'), { title: '2 月没有记账', sub: '' }, '未来的空月份不说「补记」');
});

test('meterText／cardView：没有收入的那句跟着月份（读屏不再在 11 月念「本月」）', () => {
  assert.equal(meterText({ state: 'none', pct: 0 }, '11 月'), '11 月还没有收入');
  assert.equal(meterText({ state: 'none', pct: 0 }), '本月还没有收入');
  assert.equal(meterText({ state: 'ratio', pct: 40 }, '11 月'), '已花掉收入的 40%');
  // 改版 C：比例线换圆环，句子搬到 ring.label（读屏）；圆环中间小字是「还没收入」
  const r = cardView({ balance: -500, income: 0, expense: 500 }, false, '11 月').ring;
  assert.equal(r.label, '11 月还没有收入');
  assert.equal(r.small, '还没收入');
  // 隐藏时整个圆环是固定的隐藏物件：带月份字也不露「还没有收入」
  assert.deepEqual(cardView({ balance: 0, income: 0, expense: 0 }, true, '11 月').ring,
    { mode: 'hidden', fill: 0, big: '••%', small: '已花', label: '花费比例已隐藏' }, '隐藏时照旧');
});

test('listAnim：月份变了不补位（只让本机刚存那笔进场），其他照旧', () => {
  const a = (reason, first, localSize, monthChanged) => listAnim({ reason, first, localSize, monthChanged });
  assert.equal(a('data', false, 0, false), 'flip');
  assert.equal(a('data', false, 1, false), 'enter');
  assert.equal(a('data', true, 0, false), 'none', '第一次不动');
  assert.equal(a('wake', false, 0, false), 'none');
  assert.equal(a('more', false, 0, false), 'none');
  assert.equal(a('month', false, 0, true), 'none', '自己按 ‹ ›');
  assert.equal(a('data', false, 0, true), 'none', '被上限拉回／month 被合并成 data（审核 I-5）');
  assert.equal(a('data', false, 1, true), 'enter', '跳到刚存那笔的月份：只让它进场');
});

test('换月份不是资料变动：卡片数字不滚、比例线不滑', () => {
  assert.equal(shouldAnimateCard({ first: false, hidden: false, reason: 'month' }), false);
});

test('icons：日历介面图示（空白提示用）', () => {
  assert.ok(Array.isArray(ICON_DATA.calendar) && ICON_DATA.calendar.length > 0);
  for (const d of ICON_DATA.calendar) assert.ok(typeof d === 'string' && d.trim().length > 0);
});

// ---------- home.js 形状 ----------
test('mountHome：拿共用 viewMonth，不再用大标题右边的月份字', () => {
  assert.match(js, /export function mountHome\(root, store, \{ viewMonth, storage = defaultStorage\(\) \} = \{\}\)/);
  assert.ok(!/monthEl/.test(js), 'monthEl 已拿掉');
  assert.match(js, /root\.replaceChildren\(switcher\.element, body\);/);
  assert.match(js, /const body = h\('div', \{ class: 'home-body' \}, cardWrap, addBtn, drawer\);/);
  assert.match(js, /return \{ enter \};\n\}/);
});

test('updateCard：月份来自 viewMonth；卡片标题与「没有收入」跟着月份；月份变了数字不滚', () => {
  const uc = slice(js, 'function updateCard(', 'function paintCard(');
  assert.match(uc, /view = viewMonth\.resolve\(all\);/);
  assert.match(uc, /summarizeMonth\(all, view\.month\)/);
  assert.match(uc, /cardLabel\.textContent = cardLabelText\(view\.month, view\.cur\);/);
  assert.match(uc, /switcher\.set\(view\.month, view\.month >= view\.max\);/);
  assert.match(uc, /paintCard\(anim && !cardMoved\);/);
  const pc = slice(js, 'function paintCard(', 'function setHidden(');
  assert.match(pc, /cardView\(lastSummary, hidden, cardWord\)/);
});

// 用户 2026-12-22 改：列表、共 N 笔原本算整个月 → 只算正在看的那天（变数名照旧）
test('render：列表、共 N 笔、显示更多都只算正在看的那天；空的时候放空白提示、不显示笔数', () => {
  const render = slice(js, 'function render(', 'function setOffset(');
  assert.match(render, /const monthTx = all\.filter\(\(t\) => t\.occurred_on === viewMonth\.getDay\(\)\);/);
  assert.match(render, /countEl\.textContent = monthTx\.length \? countText\(monthTx\.length\) : '';/);
  assert.match(render, /groupByDate\(monthTx\)/);
  assert.ok(!/groupByDate\(all\)/.test(render));
  assert.match(render, /moreBtn\.hidden = monthTx\.length <= shown;/);
  const empty = slice(render, 'if (monthTx.length === 0) {', 'return;');
  assert.match(empty, /list\.replaceChildren\(emptyState\(\)\);/);
});

test('render：月份变了 → 回到 200 笔、不补位、首页在画面上就回顶端（审核 I-5、Minor 8）', () => {
  const render = slice(js, 'function render(', 'function setOffset(');
  assert.match(render, /const monthChanged = lastMonth !== null && lastMonth !== view\.month;/);
  assert.match(render, /if \(monthChanged\) shown = PAGE;/);
  assert.ok(render.indexOf('if (monthChanged) shown = PAGE;') < render.indexOf('let budget = shown;'), '先重设再算笔数');
  assert.match(render, /const mode = listAnim\(\{ reason, first, localSize: local\.size, monthChanged \}\);/);
  assert.match(render, /const before = mode === 'flip' && !list\.closest\('\[hidden\]'\) \? snapshotTops\(list\) : null;/);
  assert.match(render, /if \(monthChanged && !list\.closest\('\[hidden\]'\)\) window\.scrollTo\(0, 0\);/);
  assert.match(render, /lastMonth = view\.month;/);
});

test('换月份：先关上滑开的列；‹ › 改共用月份（来源 home）、标题马上变；› 在点击当下看上限', () => {
  const go = slice(js, 'function goMonth(delta) {', '\n  }\n');
  assert.ok(go.indexOf('closeOpenRow();') >= 0 && go.indexOf('closeOpenRow();') < go.indexOf('viewMonth.set('), '先关列');
  assert.match(go, /viewMonth\.set\(shiftMonth\(viewMonth\.get\(\), delta\), 'home'\);/);
  assert.match(go, /switcher\.set\(month, month >= max\);/);
  assert.match(go, /monthSlide\.slide\(\);/);
  assert.match(js, /onNext: \(\) => \{ const \{ month, max \} = viewMonth\.resolve\(store\.transactions\(\)\); if \(month < max\) goMonth\(1\); \}/);
  // 清单 home-month.test.js:115「改」（Task 18）：退场对象从整块 body 缩小成账单列表、方向拿掉（tests/home-stagger.test.js 锁细节）
  assert.match(js, /const monthSlide = createMonthSlide\(list, \(\) => requestRender\('month'\)\);/);
});

test('连动：统计页改了月份 → 首页照常排队重画；切回首页时月份过期就重画；回前景跨日照旧', () => {
  assert.match(js, /viewMonth\.subscribe\(\(m, src\) => \{ if \(src !== 'home'\) requestRender\('month'\); \}\);/);
  const enter = slice(js, 'function enter() {', '\n  }');
  assert.match(enter, /if \(viewMonth\.resolve\(store\.transactions\(\)\)\.month !== lastMonth\) requestRender\('month'\);/);
  assert.match(js, /if \(document\.visibilityState === 'visible' && todayLocal\(\) !== today\) requestRender\('wake'\);/);
});

// ---------- app.js ----------
test('app.js：首页没有大标题右边的月份；同一个 viewMonth 给两页；切回首页呼叫 enter；月份变了别的分页回顶端', () => {
  const tabs = slice(app, 'const TABS = [', '];');
  assert.ok(!/aside/.test(tabs), 'TABS 不再有 aside');
  assert.ok(!/large-title-aside|large-title-row|t\.aside/.test(app), '骨架不再有大标题右边的月份');
  assert.match(app, /const homeView = mountHome\(home\.querySelector\('\.screen-content'\), store, \{ viewMonth \}\);/);
  assert.match(app, /if \(id === 'home'\) homeView\.enter\(\);/);
  assert.match(app, /viewMonth\.subscribe\(\(\) => \{ for \(const id of \['home', 'stats'\]\) if \(id !== active\) scrollPos\.delete\(id\); \}\);/);
});

// ---------- CSS ----------
test('CSS：旧的大标题月份与旧空列表规则拿掉；.home-body 撑满（抽屉才撑得到底，审核 I-2）', () => {
  assert.ok(!css.includes('.large-title-aside'));
  assert.ok(!css.includes('.large-title-row'));
  assert.ok(!css.includes('\n.home-empty {'));
  const body = rule('.home-body');
  assert.match(body, /display:\s*flex/);
  assert.match(body, /flex-direction:\s*column/);
  assert.match(body, /flex:\s*1 0 auto/);
});

test('CSS：大标题对齐样品 v3（字距 −0.02em；上 14、左右 4、下 6；首页、统计、设置共用）', () => {
  const t = rule('.large-title');
  assert.match(t, /letter-spacing:\s*-0\.02em;/);
  assert.match(t, /padding:\s*14px 4px 6px;/);
});

test('CSS：空白提示（日历图示圆底，同账单分类圆标；标题 headline；说明 subhead 灰字、平均断行）', () => {
  const box = rule('.home-empty-state');
  assert.match(box, /flex-direction:\s*column/);
  assert.match(box, /align-items:\s*center/);
  assert.match(box, /text-align:\s*center/);
  const ic = rule('.home-empty-icon');
  assert.match(ic, /width:\s*56px/);
  assert.match(ic, /height:\s*56px/);
  // 改版 C（Task 9，设计 §5.3）：淡框改圆底、字形 --ink、没有框（icon-line）
  // 用户 2026-12-03 选 ㊳ B1：浅色、深色都用米白圆底（--drawer）＋账单卡阴影（--row-shadow）；--icon-bg 压在页面底上几乎看不见
  assert.match(ic, /border-radius:\s*50%/);
  assert.match(ic, /background:\s*var\(--drawer\)/);
  assert.doesNotMatch(ic, /--icon-bg/);
  assert.match(ic, /box-shadow:\s*var\(--row-shadow\)/);
  assert.match(ic, /color:\s*var\(--ink\)/);
  assert.doesNotMatch(ic, /icon-line/);
  assert.match(rule('.home-empty-title'), /font:\s*var\(--font-headline\)/);
  const sub = rule('.home-empty-sub');
  assert.match(sub, /font:\s*var\(--font-subhead\)/);
  assert.match(sub, /color:\s*var\(--secondary-label\)/);
  assert.match(sub, /text-wrap:\s*balance/);
  for (const sel of ['.home-body', '.home-empty-state', '.home-empty-icon', '.home-empty-title', '.home-empty-sub']) {
    assert.ok(!/animation|transition|backdrop-filter|will-change/.test(rule(sel)), `${sel} 不加动画／模糊`);
  }
});

// ---------- Task 4：存好一笔／撤销删除后跳到它的月份（用户 2026-12-01；审核 I-1、I-3） ----------

test('peekSaved：看「本机刚存」的 id（依标记顺序）但不清掉；takeSavedForList 之后就空了', () => {
  takeSavedForList();
  markSaved('a', true);
  markSaved('b', false);
  assert.deepEqual(peekSaved(), ['a', 'b']);
  assert.deepEqual(peekSaved(), ['a', 'b'], '看两次一样');
  takeSavedForList();
  assert.deepEqual(peekSaved(), [], '取走后同一标记不会再让它跳');
});

test('jumpTarget：最后一个找得到的那笔不在正在看的月份 → 回它的月份；否则 null', () => {
  const txs = [{ id: 'x', occurred_on: '2026-12-01' }, { id: 'y', occurred_on: '2026-10-05' }];
  assert.equal(jumpTarget(['x'], txs, '2026-11'), '2026-12');
  assert.equal(jumpTarget(['x'], txs, '2026-12'), null, '同月不跳（例如在 11 月改 11 月的旧账）');
  assert.equal(jumpTarget(['zzz'], txs, '2026-11'), null, '找不到（还没存进去、已删除）');
  assert.equal(jumpTarget([], txs, '2026-11'), null);
  assert.equal(jumpTarget(['y', 'x'], txs, '2026-11'), '2026-12', '看最后一个');
  assert.equal(jumpTarget(['x', 'zzz'], txs, '2026-11'), '2026-12', '最后一个找不到就往前找');
});

test('render：跳月在 updateCard 之前、takeSavedForList 之前（同一次同步执行，不会重复跳）', () => {
  const render = slice(js, 'function render(', 'function setOffset(');
  const iJump = render.indexOf('const undoHit = jumpToSaved(reason);');
  const iCard = render.indexOf('updateCard(reason)');
  const iTake = render.indexOf('takeSavedForList()');
  assert.ok(iJump >= 0 && iCard > iJump && iTake > iCard, '跳月 → 画卡片 → 取标记');
  assert.match(render, /if \(undoHit && monthChanged\) local\.add\(undoHit\);/);
  assert.ok(render.indexOf('local.add(undoHit)') < render.indexOf('listAnim('), '撤销那笔要算进进场');
  const j = slice(js, 'function jumpToSaved(reason) {', '\n  }\n');
  assert.match(j, /if \(reason !== 'data'\) return null;/);
  assert.match(j, /const plan = jumpPlan\(\{ savedIds: peekSaved\(\), undoId: peekUndo\(\), txs: all, month: viewMonth\.resolve\(all\)\.month \}\);/);
  assert.match(j, /if \(plan\.undoHit\) clearUndo\(plan\.undoHit\);/, '撤销那笔一命中就清掉（不然之后每次资料变动都会被拉回去）');
  assert.match(j, /if \(plan\.target\) viewMonth\.set\(plan\.target, 'home'\);/);
  assert.match(j, /return plan\.undoHit;/);
  assert.ok(!/undoJumpId/.test(js), '撤销标记改放共用的 motion.js（编辑面板的撤销也会跳）');
});

test('卡片先画：有待跳的月份就不先画（标题、卡片、列表一起换，审核 I-1）', () => {
  const rr = slice(js, 'function requestRender(', 'function flushRender(');
  assert.match(rr, /!isIdle\(\) && paintCardEarly\(\{ depth: depth\(\), pendingReason \}\) && !jumpPending\(\)/);
  const cb = slice(js, 'onDepthChange((d) => {', '\n  });');
  assert.match(cb, /paintCardEarly\(\{ depth: d, pendingReason \}\) && !jumpPending\(\)/);
});

test('撤销删除（首页左滑与编辑面板两处）：先标记要跳的 id 再还原；还原失败就清掉', () => {
  const del = slice(js, 'function deleteRow(rec) {', '\n  // ---------- 左滑手势');
  const es = readFileSync(new URL('../js/ui/entry-sheet.js', import.meta.url), 'utf8');
  const sheetDel = slice(es, 'async function confirmDelete()', '\n  // ---------- 打开');
  for (const [name, src] of [['首页', del], ['编辑面板', sheetDel]]) {
    const act = slice(src, 'onAction: () => {', 'messageDialog(');   // 两处缩排不同：切到 catch 里的对话框为止
    assert.ok(act.indexOf('markUndo(id);') >= 0 && act.indexOf('markUndo(id);') < act.indexOf('store.restoreTransaction(id)'), `${name}：先标记再还原`);
    assert.match(act, /\.catch\(\(e\) => \{\s*clearUndo\(id\);/, `${name}：还原失败清掉`);
  }
});

test('markUndo／peekUndo／clearUndo：只记最近一笔；clearUndo 只清同一个 id', () => {
  clearUndo(peekUndo());
  assert.equal(peekUndo(), null);
  markUndo('a');
  markUndo('b');
  assert.equal(peekUndo(), 'b', '只记最近一笔');
  clearUndo('a');
  assert.equal(peekUndo(), 'b', '别的 id 不清');
  clearUndo('b');
  assert.equal(peekUndo(), null);
});

test('jumpPlan：撤销那笔命中就回 undoHit（由呼叫端清掉）；还原还没写进去就不算', () => {
  const txs = [{ id: 'x', occurred_on: '2026-12-01' }, { id: 'y', occurred_on: '2026-10-05' }];
  assert.deepEqual(jumpPlan({ savedIds: [], undoId: 'y', txs, month: '2026-11' }), { target: '2026-10', undoHit: 'y' }, '命中 → 跳过去、回报命中');
  assert.deepEqual(jumpPlan({ savedIds: [], undoId: 'zzz', txs, month: '2026-11' }), { target: null, undoHit: null }, '还原还没写进去：不跳、不清');
  assert.deepEqual(jumpPlan({ savedIds: [], undoId: 'y', txs, month: '2026-10' }), { target: null, undoHit: 'y' }, '同月撤销：命中但不跳（照样清掉）');
  assert.deepEqual(jumpPlan({ savedIds: ['x'], undoId: 'y', txs, month: '2026-11' }), { target: '2026-10', undoHit: 'y' }, '撤销排最后、优先');
  assert.deepEqual(jumpPlan({ savedIds: ['x'], undoId: null, txs, month: '2026-11' }), { target: '2026-12', undoHit: null }, '只有刚存的');
  assert.deepEqual(jumpPlan({ savedIds: [], undoId: null, txs, month: '2026-11' }), { target: null, undoHit: null });
});

test('jumpPending 也走 jumpPlan（跟真的跳月同一个判断）', () => {
  const jp = slice(js, 'function jumpPending() {', '\n  }');
  assert.match(jp, /return jumpPlan\(\{ savedIds: peekSaved\(\), undoId: peekUndo\(\), txs: all, month: viewMonth\.resolve\(all\)\.month \}\)\.target !== null;/);
});

test('paintCardEarly：只有换月份（month）时不先画卡片——卡片要跟滑进来的内容一起换（审核 Minor 2）', () => {
  assert.equal(paintCardEarly({ depth: 0, pendingReason: 'month' }), false);
  assert.equal(paintCardEarly({ depth: 0, pendingReason: 'data' }), true);
  assert.equal(paintCardEarly({ depth: 0, pendingReason: 'wake' }), true);
});

test('删掉这个月最后一笔时焦点在列表里 → 移到「记一笔」（不掉到 body，审核 Minor 7）', () => {
  const render = slice(js, 'function render(', 'function setOffset(');
  const empty = slice(render, 'if (monthTx.length === 0) {', 'return;');
  assert.match(empty, /if \(hadFocus\) addBtn\.focus\(\{ preventScroll: true \}\);/);
  assert.ok(render.indexOf('const hadFocus =') < render.indexOf('if (monthTx.length === 0) {'), 'hadFocus 要在空列表分支之前量');
});
