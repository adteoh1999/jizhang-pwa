// 改版 C Task 20-1（⑤，用户 2026-12-04 同意照 C 预览）：三个淡色变数换成暖色。
// RGB 照 C 预览 docs/redesign-c/full/cfull.css（浅色第 22 行、深色第 50 行；设计 §4.2「数值以 cfull.css 为准」）；
// 透明度不再是 cfull 的值：Task 20-4 ⑦、⑦ 补加深过（见下面 WARM 上方的注释）：
// 浅色＝墨色 #282828 的淡层，深色＝米白 #F1F3E6 的淡层（两块深色同值）。只换值、不增删名字（名字由 css-vars 两个方向管）。
// 用到的地方：对话框、底部选单按下的底色，已删除／未分类的灰圆底，「显示更多」，金额选取底色，TNG 密钥框与开关轨道，邀请页次要钮与标签等。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';

// token → [浅色 :root, 深色（@media dark 的 :root:not([data-theme="light"]) 与 :root[data-theme="dark"]）]
// Task 20-4 ⑦（用户 2026-12-05「加深，至少跟换暖色前一样清楚」）：--fill、--ink-tint 只加深透明度（RGB 照暖色），
// 取「刚好跟换暖色前一样清楚」的最小值（对比在 fill-clarity.test.js）。
// Task 20-4 ⑦ 补（主控裁定 2026-12-05）：--ink-tint 加深后「显示更多」按下跟平常差太少，--ink-sel 也只加深透明度，
// 取按下 vs 平常回到跟换暖色前一样看得出来的最小值（对比同样在 fill-clarity.test.js）。
const WARM = {
  '--fill': ['rgba(40, 40, 40, 0.16)', 'rgba(241, 243, 230, 0.19)'],
  '--ink-tint': ['rgba(40, 40, 40, 0.10)', 'rgba(241, 243, 230, 0.11)'],
  '--ink-sel': ['rgba(40, 40, 40, 0.20)', 'rgba(241, 243, 230, 0.22)'],
};

for (const [name, [l, d]] of Object.entries(WARM)) {
  test(`${name} 暖色（RGB 照 C 预览）：浅 ${l}、深 ${d}（三块都有、两块深色同值）`, () => {
    assert.deepEqual([light[name], mediaDark[name], attrDark[name]], [l, d, d]);
  });
}

// 只在三块 token 区宣告：别的规则（元件里、@media 里）再宣告一次，那一块画面就不是上面的值
test('三个淡色变数各只宣告 3 次（就是三块 token 区那 3 次）', () => {
  for (const name of Object.keys(WARM)) {
    const n = [...css.matchAll(new RegExp(`(?<![\\w-])${name}\\s*:`, 'g'))].length;
    assert.equal(n, 3, `${name} 宣告了 ${n} 次`);
  }
});
