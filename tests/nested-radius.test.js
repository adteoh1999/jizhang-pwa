// 第 6 件 Task 5b：嵌套圆角。
// 一、规则函数（scripts/radius-audit/rule.mjs）：用户原文第 3、4 点（内圆角 r 怎么算）、主控裁定 r2 第 9、10 点。
// 二、读 CSS 原文的锁：每一处改过的内圆角（新值）；数值来自 scripts/radius-audit/run.mjs 实际量到的 R、d（表：docs/nav-theme/nested-radius/表.md）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetRadius, roundHalf, isPillOrCircle } from '../scripts/radius-audit/rule.mjs';
import { css } from './helpers/css-tokens.js';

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

// ---------- 二、读 CSS 原文的锁（css 已去掉注释）----------
// 顶层区块（一般规则或 @media）
function topLevelBlocks(src) {
  const out = [];
  let depth = 0; let from = 0; let open = -1;
  for (let k = 0; k < src.length; k++) {
    const ch = src[k];
    if (ch === '{') { if (depth++ === 0) open = k; }
    else if (ch === '}') { if (--depth === 0) { out.push({ prelude: src.slice(from, open).trim(), body: src.slice(open + 1, k) }); from = k + 1; } }
    else if (ch === ';' && depth === 0) from = k + 1;
  }
  return out;
}
const decls = (body) => [...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim().replace(/\s+/g, ' ')]);
// 不在任何 @media 里的规则
const plainRules = () => topLevelBlocks(css).filter((b) => !b.prelude.startsWith('@'))
  .map((b) => ({ sels: b.prelude.split(',').map((s) => s.trim()), d: decls(b.body) }));
const rulesFor = (sel) => plainRules().filter((r) => r.sels.includes(sel));

test('嵌套圆角：统计分类卡最后一列的下两角 18（父 .stats-drawer 外圆角 30、内间距 12 → R－d＝18；上两角照旧 20）', () => {
  const hits = rulesFor('.stats-drawer .stats-row:last-child');
  assert.equal(hits.length, 1, `.stats-drawer .stats-row:last-child 要刚好一条（现在 ${hits.length} 条）`);
  assert.deepEqual(hits[0].sels, ['.stats-drawer .stats-row:last-child'], '单独一条规则，不跟别的选择器合写');
  assert.deepEqual(hits[0].d, [['border-bottom-left-radius', '18px'], ['border-bottom-right-radius', '18px']], '只改下两角（上两角两边距离不一样，不动）');
  const base = rulesFor('.stats-row');
  assert.equal(base.length, 1);
  assert.ok(base[0].d.some(([k, v]) => k === 'border-radius' && v === '20px'), '基础规则 .stats-row 圆角照旧 20（B）');
  // 父的数值就是算 18 的依据：外圆角 30、下内间距 12
  const drawer = rulesFor('.stats-drawer');
  assert.equal(drawer.length, 1);
  assert.ok(drawer[0].d.some(([k, v]) => k === 'border-radius' && v === '30px'));
  assert.ok(drawer[0].d.some(([k, v]) => k === 'padding' && v === '18px 12px 12px'));
});
