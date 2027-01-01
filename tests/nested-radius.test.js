// 第 6 件 Task 5b：嵌套圆角。
// 一、规则函数（scripts/radius-audit/rule.mjs）：用户原文第 3、4 点（内圆角 r 怎么算）、主控裁定 r2 第 9、10 点。
// 二、读 CSS 原文的锁：每一处改过的内圆角（新值）；数值来自 scripts/radius-audit/run.mjs 实际量到的 R、d（表：docs/nav-theme/nested-radius/表.md）。
// 三、--check 的判定（scripts/radius-audit/report.mjs）：新增配对只提示、少了才失败；例外要对上类别与钉的数值；防空过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetRadius, roundHalf, isPillOrCircle } from '../scripts/radius-audit/rule.mjs';
import { css } from './helpers/css-tokens.js';
import * as report from '../scripts/radius-audit/report.mjs';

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
  assert.ok(drawer[0].d.some(([k, v]) => k === 'padding' && v === '21px 12px 12px'));
});

// ---------- 三、--check 的判定（scripts/radius-audit/report.mjs），用合成资料测（Task 5b 审核修正回合 1）----------
// 一个画面 a、一个组合 390-浅；列只放 checkAgainst／slim 会读的栏位
const COMBO = '390-浅';
const row = (child, parent, corner, status, extra = {}) => ({ child, parent, corner, status, R: 14, d: 4, dx: 4, dy: 4, r: 11, target: 10, stroke: null, ...extra });
const keyOf = (x) => `${x.child} ← ${x.parent} ${x.corner}`;
const runOf = (rows, state = 'base', scenario = 'a') => ({ combo: COMBO, scenario, state, rows });
function checkWith({ runs, base = {}, exceptions = [], only = null }) {
  const screens = { a: { [COMBO]: base } };
  return report.checkAgainst({ runs }, {
    baseline: { B: {}, screens: report.compactScreens(screens) }, exceptions,
    inv: [{ key: 'js/a.js#openA', line: 1, kind: 'function' }], NOT_SCREEN: {}, SCENARIOS: [{ id: 'a', covers: ['js/a.js#openA'] }],
    only, combos: [{ id: COMBO }],
  });
}
const failLines = (out) => out.lines.filter((l) => l.startsWith('✗'));
const infoLines = (out) => out.lines.filter((l) => !l.startsWith('✗'));
const SEG = { child: 'div.s::before', parent: 'div.s' };
const segException = (extra = {}) => ({ ...SEG, status: 'fix-near', pin: { r: 11, target: 10 }, kind: '锁定测试，等用户同意', reason: '测试', ...extra });

test('嵌套圆角检查：baseline 没有的新配对只印出来、不算失败', () => {
  const p1 = row('div.c1', 'div.p', 'tl', 'ok');
  const p2 = row('div.c2', 'div.p', 'tl', 'ok');
  const out = checkWith({ runs: [runOf([p1, p2])], base: { base: [keyOf(p1)] } });
  assert.equal(out.ok, true, `新配对不该算失败：\n${out.lines.join('\n')}`);
  assert.ok(infoLines(out).some((l) => l.includes(keyOf(p2))), `要印出新增的配对 ${keyOf(p2)}：\n${out.lines.join('\n')}`);
});

test('嵌套圆角检查：有东西把页面或面板撑宽、左右推得动 → 算失败，说得出是哪一个', () => {
  const p1 = row('div.c1', 'div.p', 'tl', 'ok');
  const base = { base: [keyOf(p1)] };
  const out = checkWith({ runs: [{ ...runOf([p1]), wide: ['nav-page-body 推得动 17 ← pkw-tick'] }], base });
  assert.deepEqual([out.ok, failLines(out).slice(0, -1)], [false, ['✗ a 390-浅 base 左右推得动：nav-page-body 推得动 17 ← pkw-tick']]);
  assert.equal(checkWith({ runs: [{ ...runOf([p1]), wide: [] }], base }).ok, true);
});

test('嵌套圆角检查：baseline 有、这次少了的配对照旧算失败', () => {
  const p1 = row('div.c1', 'div.p', 'tl', 'ok');
  const p2 = row('div.c2', 'div.p', 'tl', 'ok');
  const out = checkWith({ runs: [runOf([p1])], base: { base: [keyOf(p1), keyOf(p2)] } });
  assert.equal(out.ok, false);
  assert.ok(failLines(out).some((l) => l.includes('少了') && l.includes(keyOf(p2))), out.lines.join('\n'));
});

test('嵌套圆角检查：新配对照样走规则检查（差 ≥0.5 又不在例外里就失败）', () => {
  const p1 = row('div.c1', 'div.p', 'tl', 'ok');
  const p3 = row('div.c3', 'div.p', 'tl', 'fix', { r: 20, target: 10 });
  const out = checkWith({ runs: [runOf([p1, p3])], base: { base: [keyOf(p1)] } });
  assert.equal(out.ok, false);
  assert.ok(failLines(out).some((l) => l.includes('div.c3 ← div.p 左上') && l.includes('r 20 → 10')), `要有规则检查的失败行：\n${out.lines.join('\n')}`);
});

test('嵌套圆角检查：例外只放过写明的那一类（类别不符要失败）', () => {
  // 焦点框的例外不放过同一个焦点状态里的「有变形」
  const tf = row('div.t', 'div.p', 'tl', 'transform', { R: 0, d: null, r: 20, target: null });
  const focusExc = { state: 'focus', status: 'focus', kind: '焦点框（这次不改）', reason: '测试' };
  const out1 = checkWith({ runs: [runOf([tf], 'focus')], base: { focus: [keyOf(tf)] }, exceptions: [focusExc] });
  assert.equal(out1.ok, false, `焦点框例外放过了「有变形」：\n${out1.lines.join('\n')}`);
  // 滑块的例外钉「差一点」；被改成 8（差 2，变成「要改」）就不放过
  const seg8 = row(SEG.child, SEG.parent, 'tl', 'fix', { r: 8, target: 10 });
  const out2 = checkWith({ runs: [runOf([seg8])], base: { base: [keyOf(seg8)] }, exceptions: [segException()] });
  assert.equal(out2.ok, false, `滑块改成 8 还被例外放过：\n${out2.lines.join('\n')}`);
});

test('嵌套圆角检查：例外钉的数值对不上要失败', () => {
  const seg = row(SEG.child, SEG.parent, 'tl', 'fix-near', { r: 10.5, target: 10 });
  const out = checkWith({ runs: [runOf([seg])], base: { base: [keyOf(seg)] }, exceptions: [segException()] });
  assert.equal(out.ok, false, `r 10.5 跟钉的 11 不同，不该放过：\n${out.lines.join('\n')}`);
  assert.ok(failLines(out).some((l) => l.includes(SEG.child) && l.includes('钉')), out.lines.join('\n'));
});

test('嵌套圆角检查：例外的类别、数值都对得上才放过', () => {
  const seg = row(SEG.child, SEG.parent, 'tl', 'fix-near', { r: 11, target: 10 });
  const out = checkWith({ runs: [runOf([seg])], base: { base: [keyOf(seg)] }, exceptions: [segException()] });
  assert.equal(out.ok, true, out.lines.join('\n'));
  assert.ok(infoLines(out).some((l) => l.includes('例外（不算失败）×1') && l.includes(SEG.child)), out.lines.join('\n'));
});

test('嵌套圆角检查：没用到的例外也印出来（不算失败）', () => {
  const seg = row(SEG.child, SEG.parent, 'tl', 'fix-near', { r: 11, target: 10 });
  const unused = { child: 'div.zzz', parent: 'div.p', status: 'fix', kind: '测试用', reason: '测试' };
  const out = checkWith({ runs: [runOf([seg])], base: { base: [keyOf(seg)] }, exceptions: [segException(), unused] });
  assert.equal(out.ok, true, out.lines.join('\n'));
  assert.ok(infoLines(out).some((l) => l.includes('没用到') && l.includes('div.zzz')), out.lines.join('\n'));
});

test('嵌套圆角检查：例外没写 status 要失败（不准放过任何一类）', () => {
  const seg = row(SEG.child, SEG.parent, 'tl', 'fix-near', { r: 11, target: 10 });
  const old = { ...SEG, kind: '旧格式', reason: '测试' };
  const out = checkWith({ runs: [runOf([seg])], base: { base: [keyOf(seg)] }, exceptions: [old] });
  assert.equal(out.ok, false, `没写 status 的例外放过了：\n${out.lines.join('\n')}`);
  assert.ok(failLines(out).some((l) => l.includes('status')), out.lines.join('\n'));
});

test('嵌套圆角检查：一个画面状态都没量到要失败', () => {
  const out = checkWith({ runs: [] });
  assert.equal(out.ok, false, `0 个画面状态照样通过：\n${out.lines.join('\n')}`);
  assert.ok(!out.lines.some((l) => l.startsWith('✓ 通过')), out.lines.join('\n'));
});

test('嵌套圆角检查：--only 写了不存在的画面要失败', () => {
  const p1 = row('div.c1', 'div.p', 'tl', 'ok');
  const out = checkWith({ runs: [runOf([p1])], base: { base: [keyOf(p1)] }, only: ['a', 'apperance'] });
  assert.equal(out.ok, false, out.lines.join('\n'));
  assert.ok(failLines(out).some((l) => l.includes('apperance')), out.lines.join('\n'));
});

test('嵌套圆角检查：checkSelection 抓 --only、--combos 打错的名字', () => {
  assert.equal(typeof report.checkSelection, 'function', 'report.mjs 要导出 checkSelection');
  const ids = { scenarioIds: ['a', 'b'], comboIds: ['390-浅', '320-深'] };
  assert.deepEqual(report.checkSelection({ only: ['a'], combos: ['390-浅'], ...ids }), []);
  assert.deepEqual(report.checkSelection({ only: null, combos: null, ...ids }), []);
  const e1 = report.checkSelection({ only: ['apperance'], combos: null, ...ids });
  assert.equal(e1.length, 1); assert.ok(e1[0].includes('apperance'), e1[0]);
  const e2 = report.checkSelection({ only: null, combos: ['390-qian'], ...ids });
  assert.equal(e2.length, 1); assert.ok(e2[0].includes('390-qian'), e2[0]);
  assert.equal(report.checkSelection({ only: [], combos: null, ...ids }).length, 1, '--only 空清单也要报');
});

test('嵌套圆角检查：重冻 baseline 前跟旧的比，列出新增、少了的配对与 B 的变动', () => {
  assert.equal(typeof report.diffBaselines, 'function', 'report.mjs 要导出 diffBaselines');
  assert.equal(typeof report.formatBaselineDiff, 'function', 'report.mjs 要导出 formatBaselineDiff');
  const mk = (screens, B) => ({ B, screens: report.compactScreens(screens) });
  const oldBl = mk({ a: { [COMBO]: { base: ['k1', 'k2'] } } }, { 'x@390': { tl: { v: 10, src: 'a.css:1' } }, 'z@390': { tl: { v: 6, src: 'a.css:5' } } });
  const newBl = mk({ a: { [COMBO]: { base: ['k2', 'k3'], focus: ['k4'] } } }, { 'x@390': { tl: { v: 12, src: 'a.css:1' } }, 'z@390': { tl: { v: 6, src: 'a.css:9' } }, 'y@390': { tl: { v: 8, src: 'a.css:3' } } });
  const d = report.diffBaselines(oldBl, newBl);
  assert.ok(d.added.some((k) => k.includes('base') && k.includes('k3')), JSON.stringify(d.added));
  assert.ok(d.added.some((k) => k.includes('focus') && k.includes('k4')), JSON.stringify(d.added));
  assert.ok(!d.added.some((k) => k.includes('k2')), 'k2 两边都有，不算新增');
  assert.deepEqual(d.removed.filter((k) => k.includes('k1')).length, 1, JSON.stringify(d.removed));
  assert.deepEqual(d.bChanged, ['x@390'], '只算数值变了的（来源行号变了不算）');
  assert.deepEqual(d.bAdded, ['y@390']);
  assert.deepEqual(d.bRemoved, []);
  const text = report.formatBaselineDiff(d).join('\n');
  assert.ok(text.includes('k3') && text.includes('k1'), text);
});

test('嵌套圆角检查：变异自检要在「不通过、而且失败行里有改坏的元件」才算抓到', () => {
  assert.equal(typeof report.mutationCaught, 'function', 'report.mjs 要导出 mutationCaught');
  const el = 'span.appearance-mini';
  assert.equal(report.mutationCaught({ ok: false, lines: [`✗ appearance 390-浅 base：${el} ← div.x 左上 要改（R 21 d 5 r 9 → 16）`] }, el), true);
  assert.equal(report.mutationCaught({ ok: true, lines: [`· ${el}`] }, el), false, '通过就是没抓到');
  assert.equal(report.mutationCaught({ ok: false, lines: ['✗ 别的元件 要改', `· 例外 ${el}`] }, el), false, '失败行里要有改坏的元件');
});
