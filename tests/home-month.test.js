// v3.8 首页按月份显示（用户 2026-12-01 同意；与统计页连动；fable-reviewer 方案审核 r2）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardLabelText, emptyText, meterText, cardView, listAnim } from '../js/ui/home.js';
import { shouldAnimateCard } from '../js/ui/motion.js';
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
  assert.deepEqual(emptyText('2026-10', '2026-12'), { title: '10 月没有记录', sub: '要补记的话，记一笔时把日期选到 10 月' });
  assert.deepEqual(emptyText('2027-02', '2026-12'), { title: '2 月没有记录', sub: '' }, '未来的空月份不说「补记」');
});

test('meterText／cardView：没有收入的那句跟着月份（读屏不再在 11 月念「本月」）', () => {
  assert.equal(meterText({ state: 'none', pct: 0 }, '11 月'), '11 月还没有收入');
  assert.equal(meterText({ state: 'none', pct: 0 }), '本月还没有收入');
  assert.equal(meterText({ state: 'ratio', pct: 40 }, '11 月'), '已花掉收入的 40%');
  const m = cardView({ balance: -500, income: 0, expense: 500 }, false, '11 月').meter;
  assert.equal(m.label, '11 月还没有收入');
  assert.equal(m.note, '11 月还没有收入');
  assert.equal(cardView({ balance: 0, income: 0, expense: 0 }, true, '11 月').meter.note, '已花掉收入的 ••%', '隐藏时照旧');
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

test('render：列表、共 N 笔、显示更多都只算这个月；空的时候放空白提示、不显示笔数', () => {
  const render = slice(js, 'function render(', 'function setOffset(');
  assert.match(render, /const monthTx = all\.filter\(\(t\) => monthOf\(t\.occurred_on\) === view\.month\);/);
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
  assert.match(go, /slide\(delta\);/);
  assert.match(js, /onNext: \(\) => \{ const \{ month, max \} = viewMonth\.resolve\(store\.transactions\(\)\); if \(month < max\) goMonth\(1\); \}/);
  assert.match(js, /const slide = createMonthSlide\(body, \(\) => requestRender\('month'\)\);/);
});

test('连动：统计页改了月份 → 首页照常排队重画；切回首页时月份过期就重画；回前景跨日照旧', () => {
  assert.match(js, /viewMonth\.subscribe\(\(m, src\) => \{ if \(src !== 'home'\) requestRender\('month'\); \}\);/);
  const enter = slice(js, 'function enter() {', '\n  }');
  assert.match(enter, /if \(viewMonth\.resolve\(store\.transactions\(\)\)\.month !== lastMonth\) requestRender\('month'\);/);
  assert.match(js, /if \(document\.visibilityState === 'visible' && todayLocal\(\) !== today\) requestRender\('wake'\);/);
});

// ---------- app.js ----------
test('app.js：首页没有大标题右边的月份；同一个 viewMonth 给两页；切回首页呼叫 enter；月份变了别的分页回顶端', () => {
  assert.ok(!/aside/.test(app), 'TABS 与骨架都不再有 aside');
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

test('CSS：空白提示（日历图示框同分类图示淡框；标题 headline；说明 subhead 灰字、平均断行）', () => {
  const box = rule('.home-empty-state');
  assert.match(box, /flex-direction:\s*column/);
  assert.match(box, /align-items:\s*center/);
  assert.match(box, /text-align:\s*center/);
  const ic = rule('.home-empty-icon');
  assert.match(ic, /width:\s*56px/);
  assert.match(ic, /height:\s*56px/);
  assert.match(ic, /color:\s*var\(--icon-ink\)/);
  assert.match(ic, /box-shadow:\s*inset 0 0 0 1px var\(--icon-line\)/);
  assert.match(rule('.home-empty-title'), /font:\s*var\(--font-headline\)/);
  const sub = rule('.home-empty-sub');
  assert.match(sub, /font:\s*var\(--font-subhead\)/);
  assert.match(sub, /color:\s*var\(--secondary-label\)/);
  assert.match(sub, /text-wrap:\s*balance/);
  for (const sel of ['.home-body', '.home-empty-state', '.home-empty-icon', '.home-empty-title', '.home-empty-sub']) {
    assert.ok(!/animation|transition|backdrop-filter|will-change/.test(rule(sel)), `${sel} 不加动画／模糊`);
  }
});
