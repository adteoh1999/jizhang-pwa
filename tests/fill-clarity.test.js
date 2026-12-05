// 改版 C Task 20-4 ⑦（用户 2026-12-05：「加深，至少跟换暖色前一样清楚。」）：--fill、--ink-tint 加深透明度
// （RGB 照暖色、不改元件用哪个 token），三处淡色至少跟换暖色前（e7c5154，Task 20-1 之前）一样清楚。
// 「换暖色前」＝同一套 token、只把这两个名字换回 e7c5154 的值，用同一个公式算（不取整）；现在的对比要 ≥ 它。
// ΔE00（色差）测试里没有现成实作，只写在报告（task-20-4-report.md 第 4 节）。
// a TNG 开关关着：白钮 vs 轨道（浅色；深色另由 tng-look.test.js「≥ 3」管）、轨道 vs 卡底（分组卡 --drawer）
// b 邀请页「分享」次要钮 vs 页面底（整页渐变四色都比）、TNG 密钥框 vs 卡底
// c 已删除／未分类灰圆 vs 一般圆 --icon-bg、统计页圆环中间 灰 vs 一般 --ring-s-icon（都叠在 --aqua＋--aqua-row 上）
import test from 'node:test';
import assert from 'node:assert/strict';
import { tokens, parse, over, ratio } from './helpers/contrast.js';

// e7c5154（换暖色前）的值：浅 :root；深＝两块深色（同值）
const PRE = {
  light: { '--fill': 'rgba(120, 120, 128, 0.2)', '--ink-tint': 'rgba(10, 12, 18, 0.08)' },
  dark: { '--fill': 'rgba(120, 120, 128, 0.36)', '--ink-tint': 'rgba(242, 245, 243, 0.10)' },
};

/** token 名 → 颜色字串（跟着 var(--x) 往下找）；ov 里有的名字用 ov 的值 */
function val(theme, name, ov, depth = 0) {
  if (name in ov) return ov[name];
  const v = tokens[theme][name];
  assert.ok(v !== undefined && depth < 10, `token ${name} (${theme})`);
  const m = v.match(/^var\((--[\w-]+)\)$/);
  return m ? val(theme, m[1], ov, depth + 1) : v;
}
/** [最底的不透明 token, 往上叠的半透明 token…] → 叠完的 rgb */
function layer(theme, ov, [base, ...ups]) {
  const b = parse(val(theme, base, ov));
  assert.equal(b.a, 1, `${base} 要不透明`);
  return ups.reduce((bg, n) => { const c = parse(val(theme, n, ov)); return over(bg, c.rgb, c.a); }, b.rgb);
}
const pairRatio = (theme, ov, A, B) => ratio(layer(theme, ov, A), layer(theme, ov, B));

const SKIES = ['--sky-top', '--sky-mid', '--sky-low', '--sky-bottom'];
// [主题, 说明, 一层, 另一层]
const CASES = [
  ['light', 'a TNG 开关关着：白钮 vs 轨道', ['--switch-knob'], ['--drawer', '--fill']],
  ...['light', 'dark'].flatMap((t) => [
    [t, 'a TNG 开关关着：轨道 vs 卡底', ['--drawer', '--fill'], ['--drawer']],
    [t, 'b TNG 密钥框 vs 卡底', ['--drawer', '--ink-tint'], ['--drawer']],
    ...SKIES.map((s) => [t, `b 邀请页「分享」vs 页面底 ${s}`, [s, '--ink-tint'], [s]]),
    [t, 'c 已删除／未分类灰圆 vs 一般圆', ['--drawer', '--fill'], ['--icon-bg']],
    [t, 'c 统计页圆环中间：灰 vs 一般', ['--aqua', '--aqua-row', '--fill'], ['--aqua', '--aqua-row', '--ring-s-icon']],
  ]),
];

for (const [t, what, A, B] of CASES) {
  const pre = pairRatio(t, PRE[t], A, B);
  test(`${t} ${what}：对比不低于换暖色前（${pre.toFixed(2)}）`, () => {
    const now = pairRatio(t, {}, A, B);
    assert.ok(now >= pre, `${t} ${what}：现在 ${now.toFixed(4)}，换暖色前 ${pre.toFixed(4)}`);
  });
}

test('换暖色前的值真的换进去了（不是拿现在的值跟自己比）', () => {
  for (const t of ['light', 'dark']) {
    for (const n of ['--fill', '--ink-tint']) assert.notEqual(val(t, n, {}), PRE[t][n], `${t} ${n}`);
  }
});
