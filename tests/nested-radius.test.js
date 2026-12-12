// 第 6 件 Task 5b：嵌套圆角。
// 一、规则函数（scripts/radius-audit/rule.mjs）：用户原文第 3、4 点（内圆角 r 怎么算）、主控裁定 r2 第 9、10 点。
// 二、读 CSS 原文的锁：每一处改过的内圆角（新值）——改圆角的提交再加。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetRadius, roundHalf, isPillOrCircle } from '../scripts/radius-audit/rule.mjs';

const EPS = 1e-9;
const near = (got, want, msg) => assert.ok(Math.abs(got - want) <= EPS, `${msg}：得到 ${got}，应为 ${want}`);

test('targetRadius：d ≤ 0.5R → R－d', () => {
  near(targetRadius({ R: 22, d: 0, B: 14, shortSide: 100 }), 22, 'd 0');
  near(targetRadius({ R: 22, d: 8, B: 14, shortSide: 100 }), 14, 'd 8');
  near(targetRadius({ R: 22, d: 11, B: 14, shortSide: 100 }), 11, 'd 11（刚好 0.5R）');
});

test('targetRadius：0.5R＜d ≤ 1.25R → 0.5R', () => {
  near(targetRadius({ R: 22, d: 12, B: 14, shortSide: 100 }), 11, 'd 12');
  near(targetRadius({ R: 22, d: 27.5, B: 14, shortSide: 100 }), 11, 'd 27.5（刚好 1.25R）');
});

test('targetRadius：1.25R＜d＜2R 线性到 B', () => {
  near(targetRadius({ R: 22, d: 33, B: 14, shortSide: 100 }), 12, 'd 33 B 14');
  near(targetRadius({ R: 22, d: 33, B: 8, shortSide: 100 }), 10, 'd 33 B 8');
});

test('targetRadius：d ≥ 2R → B', () => {
  near(targetRadius({ R: 22, d: 44, B: 14, shortSide: 100 }), 14, 'd 44（刚好 2R）');
  near(targetRadius({ R: 22, d: 60, B: 14, shortSide: 100 }), 14, 'd 60');
});

test('targetRadius：R＝0 → B；d < 0 → null', () => {
  near(targetRadius({ R: 0, d: 0, B: 6, shortSide: 100 }), 6, 'R 0');
  assert.equal(targetRadius({ R: 22, d: -1, B: 14, shortSide: 100 }), null);
});

test('targetRadius：不超过短边一半', () => {
  near(targetRadius({ R: 22, d: 2, B: 10, shortSide: 30 }), 15, '短边 30');
});

test('roundHalf：四舍五入到 0.5px', () => {
  assert.equal(roundHalf(12.000000000000002), 12);
  assert.equal(roundHalf(10.26), 10.5);
  assert.equal(roundHalf(10.2), 10);
});

test('isPillOrCircle：胶囊、圆形维持', () => {
  assert.equal(isPillOrCircle({ r: 0, width: 40, height: 40, declared: '50%' }), true);
  assert.equal(isPillOrCircle({ r: 0, width: 120, height: 40, declared: '999px' }), true);
  assert.equal(isPillOrCircle({ r: 20, width: 120, height: 40, declared: '20px' }), true);
  assert.equal(isPillOrCircle({ r: 12, width: 120, height: 40, declared: '12px' }), false);
});

