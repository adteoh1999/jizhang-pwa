import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monotonePath } from '../js/chart.js';

// 解析 `M x y C c1x c1y c2x c2y x y …` → 每段 { y0, c1y, c2y, y1 }
function segments(d) {
  const nums = (str) => str.trim().split(/\s+/).map(Number);
  let y0 = nums(/^M([^C]+)/.exec(d)[1])[1];
  const out = [];
  for (const m of d.matchAll(/C([^C]+)/g)) {
    const [, c1y, , c2y, , y1] = nums(m[1]);
    out.push({ y0, c1y, c2y, y1 });
    y0 = y1;
  }
  return out;
}

test('monotonePath never overshoots between points', () => {
  const pts = [[0, 100], [10, 100], [20, 20], [30, 20], [40, 0]];
  const d = monotonePath(pts);
  const segs = segments(d);
  assert.equal(segs.length, 4);
  for (const seg of segs) { // 每段 C 的两个控制点 y 必须介于该段两端 y 之间
    assert.ok(seg.c1y >= Math.min(seg.y0, seg.y1) - 1e-9 && seg.c1y <= Math.max(seg.y0, seg.y1) + 1e-9);
    assert.ok(seg.c2y >= Math.min(seg.y0, seg.y1) - 1e-9 && seg.c2y <= Math.max(seg.y0, seg.y1) + 1e-9);
  }
});

test('monotonePath short inputs', () => {
  assert.equal(monotonePath([]), ''); assert.equal(monotonePath([[5, 5]]), '');
});

test('monotonePath two points and 1-decimal formatting', () => {
  assert.equal(monotonePath([[0, 10], [3, 1]]), 'M0.0 10.0 C1.0 7.0 2.0 4.0 3.0 1.0');
  for (const n of monotonePath([[0.123, 5.55], [7.77, 1.01], [9, 1]]).match(/-?\d+(\.\d+)?/g)) {
    assert.match(n, /^-?\d+\.\d$/);
  }
});

// 原本是「走势图揭开层…」那条（清单 chart.test.js:104「改」）：累计走势的揭开层（trend-chart.js 整档删）那几行拿掉，
// 统计页换月份接线留着（:113 createMonthSlide(body, 在 Task 18 跟新签名改：退场对象从整块 body 缩小成分类列 list）；
// :116 分类条错开延迟 Math.min(i, 5) 在 Task 13 跟分类条一起拿掉（小圆环的延迟由 tests/stats-glass.test.js 的 playRings 测试锁）。
test('统计页换月份接线：切换器与换月淡出共用 month-switch.js（序号在那里）', async () => {
  const { readFileSync } = await import('node:fs');
  const sv = readFileSync(new URL('../js/ui/stats-view.js', import.meta.url), 'utf8');
  // v3.8：换月份（序号、退场、保险计时）搬到共用的 js/ui/month-switch.js（tests/month-switch.test.js 锁）
  assert.match(sv, /createMonthSlide\(list, /);
  assert.match(sv, /mountMonthSwitch\(\{/);
  assert.ok(!/switchSeq/.test(sv), '统计页不再自己管序号');
});
