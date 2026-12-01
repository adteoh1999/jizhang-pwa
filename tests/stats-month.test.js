// v3.8：统计页改用共用的「正在看的月份」（与首页连动）、› 上限＝本月与最晚记录月份取大、未来月份走势图文字
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { trendEmptyText } from '../js/chart.js';

const sv = readFileSync(new URL('../js/ui/stats-view.js', import.meta.url), 'utf8');
const tc = readFileSync(new URL('../js/ui/trend-chart.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, `找不到 ${to}`);
  return s.slice(a, b);
};

test('trendEmptyText：未来月份（且这一类有记录）→「还没到这个月」，其他照旧', () => {
  assert.equal(trendEmptyText('expense', false), '这个月还没有支出记录');
  assert.equal(trendEmptyText('income', false), '这个月还没有收入记录');
  assert.equal(trendEmptyText('expense', true), '还没到这个月');
  assert.equal(trendEmptyText('income', true), '还没到这个月');
});

test('走势图：空状态文字走 trendEmptyText，未来只在这一类有记录时算', () => {
  const upd = slice(tc, 'empty.textContent', ';');
  assert.match(upd, /trendEmptyText\(kind, future && hasRecords\)/);
  assert.match(tc, /future = false/);
});

test('统计页：月份来自共用 viewMonth（不再自己记本月）', () => {
  assert.match(sv, /export function mountStats\(root, store, \{ viewMonth \}\)/);
  assert.ok(!/let curMonth/.test(sv), '不再自己记本月');
  const render = slice(sv, 'function render() {', '\n  }\n');
  assert.match(render, /const \{ month, cur, max \} = viewMonth\.resolve\(all\);/);
  assert.match(render, /future: month > cur/);
  assert.match(render, /switcher\.set\(month, month >= max\)/);
  assert.match(render, /lastMonth = month;/);
});

test('统计页：› 在点击当下用最新上限判断；换月份通知来源 stats、标题马上更新', () => {
  const sw = slice(sv, 'mountMonthSwitch({', '\n  });');
  assert.match(sw, /onNext: \(\) => \{ const \{ month, max \} = viewMonth\.resolve\(store\.transactions\(\)\); if \(month < max\) goMonth\(1\); \}/);
  const go = slice(sv, 'function goMonth(delta) {', '\n  }\n');
  assert.match(go, /viewMonth\.set\(shiftMonth\(viewMonth\.get\(\), delta\), 'stats'\);/);
  assert.match(go, /const \{ month, max \} = viewMonth\.resolve\(store\.transactions\(\)\);/);
  assert.match(go, /switcher\.set\(month, month >= max\);/);
  assert.match(go, /slide\(delta\);/);
});

test('统计页：别的页改了月份 → 背景重画；进入统计页时月份过期就先重画', () => {
  assert.match(sv, /viewMonth\.subscribe\(\(m, src\) => \{ if \(src !== 'stats'\) render\(\); \}\);/);
  const enter = slice(sv, 'function enter() {', '\n  }\n');
  assert.match(enter, /if \(viewMonth\.resolve\(store\.transactions\(\)\)\.month !== lastMonth\) render\(\);/);
  assert.ok(enter.indexOf('render()') < enter.indexOf('chart.playReveal()'), '先重画再播进场');
});

test('app.js：建一个 viewMonth，传给统计页', () => {
  assert.equal((app.match(/createViewMonth\(\)/g) || []).length, 1, '只建一个');
  assert.match(app, /const viewMonth = createViewMonth\(\);/);
  assert.match(app, /mountStats\([^\n]*\{ viewMonth \}\)/);
});
