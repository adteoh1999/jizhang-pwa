// v3.8：统计页改用共用的「正在看的月份」（与首页连动）、› 上限＝本月与最晚记录月份取大；
// 换月份统一走 goToMonth（‹ › 与点「每月」的柱子）；图（花钱日历、每月）的接线（用户 2026-12-25）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { monthEmptyText } from '../js/stats.js';

const sv = readFileSync(new URL('../js/ui/stats-view.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, `找不到 ${to}`);
  return s.slice(a, b);
};

test('统计页：月份来自共用 viewMonth（不再自己记本月）', () => {
  assert.match(sv, /export function mountStats\(root, store, \{ viewMonth, onSeeDay \}\)/);
  assert.ok(!/let curMonth/.test(sv), '不再自己记本月');
  const render = slice(sv, 'function render() {', '\n  }\n');
  // 用户 12-03 ⑥（Task 18）：render 里没人用的 cur 拿掉
  assert.match(render, /const \{ month, max \} = viewMonth\.resolve\(all\);/);
  assert.match(render, /paintChart\(\);/, '重画时图直接换成新的数字，不播');
  assert.match(render, /switcher\.set\(month, month >= max\)/);
  assert.match(render, /lastMonth = month;/);
});

test('统计页：› 在点击当下用最新上限判断；换月份通知来源 stats、标题马上更新', () => {
  const sw = slice(sv, 'mountMonthSwitch({', '\n  });');
  assert.match(sw, /onNext: \(\) => \{ const \{ month, max \} = viewMonth\.resolve\(store\.transactions\(\)\); if \(month < max\) goMonth\(1\); \}/);
  // ‹ › 的 goMonth 与点柱子都走 goToMonth（设月份、通知来源 stats、标题、换月淡出都在那里）
  assert.match(slice(sv, 'function goMonth(delta) {', '\n  }\n'), /goToMonth\(shiftMonth\(viewMonth\.get\(\), delta\)\);/);
  const go = slice(sv, 'function goToMonth(next) {', '\n  }\n');
  assert.match(go, /viewMonth\.set\(next, 'stats'\);/);
  assert.match(go, /const \{ month, max \} = viewMonth\.resolve\(store\.transactions\(\)\);/);
  assert.match(go, /switcher\.set\(month, month >= max\);/);
  // 清单 stats-month.test.js:41「改」（Task 18）：方向拿掉，变数改叫 monthSlide
  assert.match(go, /monthSlide\.slide\(\);/);
});

test('统计页：别的页改了月份 → 背景重画；进入统计页时月份过期就先重画', () => {
  assert.match(sv, /viewMonth\.subscribe\(\(m, src\) => \{ if \(src !== 'stats'\) render\(\); \}\);/);
  const enter = slice(sv, 'function enter() {', '\n  }\n');
  assert.match(enter, /if \(viewMonth\.resolve\(store\.transactions\(\)\)\.month !== lastMonth\) render\(\);/);
  assert.ok(enter.indexOf('render()') > 0 && enter.indexOf('render()') < enter.indexOf('chart.enter()'), '先重画再播进场');
});

test('app.js：建一个 viewMonth，传给统计页', () => {
  assert.equal((app.match(/createViewMonth\(\)/g) || []).length, 1, '只建一个');
  assert.match(app, /const viewMonth = createViewMonth\(\);/);
  assert.match(app, /mountStats\([^\n]*\{ viewMonth, onSeeDay: seeDay \}\)/);
});

// ---------- 图的接线（用户 2026-12-25：每天｜每月） ----------
test('图：拿到全部的账、正在看的月份、最晚的月份、哪一种、今天；分类卡给它一起滑', () => {
  assert.match(sv, /const chart = mountSpendChart\(\{ onMonth: \(m\) => goToMonth\(m\), onSeeDay, below: drawer \}\);/);
  const paint = slice(sv, 'function paintChart(how) {', '\n  }\n');
  assert.match(paint, /const all = store\.transactions\(\);\s*const \{ month, max \} = viewMonth\.resolve\(all\);\s*chart\.update\(\{ txs: all, month, max, kind, today: todayLocal\(\) \}, how\);$/);
  assert.match(sv, /h\('div', \{ class: 'stats-segs' \}, seg\.element, chart\.switcher\)/, '「每天｜每月」跟「支出｜收入」同一行');
});

test('换月份、换支出／收入：图马上换、播动效，不等分类列淡出', () => {
  assert.match(slice(sv, 'function setKind(k) {', '\n  }\n'), /kind = k;\n\s*paintChart\('pop'\);[^\n]*\n\s*render\(\);/);
  const go = slice(sv, 'function goToMonth(next) {', '\n  }\n');
  assert.match(go, /const from = viewMonth\.get\(\);/);
  assert.match(go, /if \(next === from\) return;/);
  assert.ok(go.indexOf("viewMonth.set(next, 'stats')") < go.indexOf("paintChart('pop')"), '先设月份再画');
  assert.match(go, /paintChart\('pop'\);[^\n]*\n\s*monthSlide\.slide\(\);/);
  assert.doesNotMatch(slice(sv, 'function goMonth(delta) {', '\n  }\n'), /viewMonth\.set\(/, '‹ › 不能只设 viewMonth');
});

test('换月份与淡出共用 month-switch.js（序号在那里）', () => {
  assert.match(sv, /createMonthSlide\(list, /);
  assert.match(sv, /mountMonthSwitch\(\{/);
  assert.ok(!/switchSeq/.test(sv), '统计页不再自己管序号');
});

test('首页说「回今天」（离开超过 10 分钟）→ 图也回每天、今天', () => {
  assert.match(sv, /viewMonth\.subscribe\(\(m, src, back\) => \{ if \(back\) chart\.toDay\(\); \}\);/);
});

test('「看这天」：首页换成那天、从最上面开始看、切到首页（走导航同一条路）；键盘按的，焦点跟到首页那颗', () => {
  assert.match(slice(app, 'const seeDay = (day) => {', '\n  };\n'), /const had = screens\.get\('stats'\)\.contains\(document\.activeElement\);[^\n]*\n\s*viewMonth\.setDay\(day, 'stats'\);\s*scrollPos\.delete\('home'\);[^\n]*\n\s*tabbar\.select\('home'\);\s*if \(had\) document\.getElementById\('tab-home'\)\.focus\(\{ preventScroll: true \}\);/);
  const bar = readFileSync(new URL('../js/ui/tabbar.js', import.meta.url), 'utf8');
  assert.match(bar, /return \{ setSelected, setBadge, select: onSelect, element: bar \};/);
});

test('这个月这一类没记录 → 分类区照样显示、写定稿字；这一类从来没记录 → 分类区藏起来', () => {
  assert.equal(monthEmptyText('expense'), '这个月还没有支出记录');
  assert.equal(monthEmptyText('income'), '这个月还没有收入记录');
  assert.match(sv, /const drawerEmpty = h\('p', \{ class: 'stats-empty' \}\);/);
  assert.match(slice(sv, "const drawer = h('section'", ';\n'), /list, drawerEmpty\)$/);
  const render = slice(sv, 'function render() {', '\n  }\n');
  assert.match(render, /drawer\.hidden = !all\.some\(\(t\) => t\.kind === kind\);/);
  assert.match(render, /drawerEmpty\.hidden = rows\.length > 0;/);
  assert.match(render, /drawerEmpty\.textContent = monthEmptyText\(kind\);/);
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const empty = slice(css, '\n.stats-empty {', '}');
  assert.match(empty, /text-align:\s*center/);
  assert.match(empty, /color:\s*var\(--ink-2\)/);
});

test('旧的每月面积图拿掉：档案、样式、离线清单都没有了；新图在离线清单里', () => {
  for (const f of ['js/chart.js', 'js/ui/month-trend.js']) assert.ok(!existsSync(new URL(`../${f}`, import.meta.url)), f);
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.trend-|--trend-/);
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.doesNotMatch(sw, /month-trend|'\.\/js\/chart\.js'/);
  for (const f of ['./js/spend-chart.js', './js/ui/spend-chart.js']) assert.ok(sw.includes(`'${f}'`), f);
});
