// v3.8：统计页改用共用的「正在看的月份」（与首页连动）、› 上限＝本月与最晚记录月份取大；
// 改版 C Task 12：换月份统一走 goToMonth（‹ › 与点面积图），面积图窗口的最后一个月＝上限，进场 playDraw
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
  assert.match(sv, /export function mountStats\(root, store, \{ viewMonth \}\)/);
  assert.ok(!/let curMonth/.test(sv), '不再自己记本月');
  const render = slice(sv, 'function render() {', '\n  }\n');
  // 用户 12-03 ⑥（Task 18）：render 里没人用的 cur 拿掉
  assert.match(render, /const \{ month, max \} = viewMonth\.resolve\(all\);/);
  // Task 12：新面积图不收 future（未来月份就是图上一个点）；窗口的最后一个月＝切换器能到的最晚月份 max
  assert.match(render, /monthlySeries\(all, kind, max\)/);
  assert.match(render, /switcher\.set\(month, month >= max\)/);
  assert.match(render, /lastMonth = month;/);
});

test('统计页：› 在点击当下用最新上限判断；换月份通知来源 stats、标题马上更新', () => {
  const sw = slice(sv, 'mountMonthSwitch({', '\n  });');
  assert.match(sw, /onNext: \(\) => \{ const \{ month, max \} = viewMonth\.resolve\(store\.transactions\(\)\); if \(month < max\) goMonth\(1\); \}/);
  // Task 12：‹ › 的 goMonth 与点面积图都走 goToMonth（设月份、通知来源 stats、标题、换月淡出都在那里）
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
  assert.ok(enter.indexOf('render()') < enter.indexOf('chart.playDraw()'), '先重画再播进场');
});

test('app.js：建一个 viewMonth，传给统计页', () => {
  assert.equal((app.match(/createViewMonth\(\)/g) || []).length, 1, '只建一个');
  assert.match(app, /const viewMonth = createViewMonth\(\);/);
  assert.match(app, /mountStats\([^\n]*\{ viewMonth \}\)/);
});
