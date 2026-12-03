// 改版 C 错开进场的共用纯函数（设计 §6.4）：延迟表、视窗里看得到的前 N 个（照当下捲动位置算，不是 DOM 前 N 个）。
// Task 13 先放这两个（统计小圆环用 visibleTargets）；Task 18 再加 playStagger。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staggerDelay, visibleTargets } from '../js/ui/stagger.js';

test('staggerDelay：前 10 个照设计 §6.4（0、35、65 … 182ms），之后都是 190', () => {
  assert.deepEqual(Array.from({ length: 10 }, (_, i) => staggerDelay(i)), [0, 35, 65, 90, 112, 130, 146, 160, 172, 182]);
  for (const i of [10, 11, 25, 500]) assert.equal(staggerDelay(i), 190, `第 ${i} 个`);
});

// 照画面顺序往下排的假项目：第 i 个 top＝start＋i×h、bottom＝top＋h；el 原样回传（什么都可以）
const rows = (n, h, start = 0) => Array.from({ length: n }, (_, i) => ({ el: `r${i}`, top: start + i * h, bottom: start + (i + 1) * h }));

test('visibleTargets：视窗外的不回（上面捲出去的、下面还没到的）；跨过边缘的算；刚好碰到边不算', () => {
  // 视窗 100..400、每列 70：r0 0–70 在上面外；r1 跨上缘、r5 跨下缘；r6 420– 在下面外
  assert.deepEqual(visibleTargets(rows(8, 70), 100, 400), ['r1', 'r2', 'r3', 'r4', 'r5']);
  // 刚好碰到边：bottom＝视窗上缘、top＝视窗下缘，都不算看得到
  const edge = [{ el: 'a', top: 0, bottom: 100 }, { el: 'b', top: 100, bottom: 200 }, { el: 'c', top: 400, bottom: 470 }];
  assert.deepEqual(visibleTargets(edge, 100, 400), ['b']);
  assert.deepEqual(visibleTargets([], 0, 800), []);
});

test('visibleTargets：最多 max 个，从视窗里第一个开始算（不是 DOM 前 max 个）；max 预设 10', () => {
  // 捲到中间：每列 50、从 −250 开始 → r0–r4 在视窗（0..1000）上面，看得到的是 r5–r24
  const list = rows(40, 50, -250);
  assert.deepEqual(visibleTargets(list, 0, 1000, 8), ['r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11', 'r12']);
  const ten = visibleTargets(list, 0, 1000);
  assert.equal(ten.length, 10);
  assert.deepEqual([ten[0], ten[9]], ['r5', 'r14']);
  // 看得到的比 max 少：全部回传
  assert.deepEqual(visibleTargets(rows(3, 50), 0, 1000, 8), ['r0', 'r1', 'r2']);
});
