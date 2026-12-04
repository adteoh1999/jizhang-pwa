// 改版 C Task 20-1（⑤，用户 2026-12-04 同意照 C 预览）：三个淡色变数换成暖色。
// 数值照 C 预览 docs/redesign-c/full/cfull.css（浅色第 22 行、深色第 50 行；设计 §4.2「数值以 cfull.css 为准」）：
// 浅色＝墨色 #282828 的淡层，深色＝米白 #F1F3E6 的淡层（两块深色同值）。只换值、不增删名字（名字由 css-vars 两个方向管）。
// 用到的地方：对话框、底部选单按下的底色，已删除／未分类的灰圆底，「显示更多」，金额选取底色，TNG 密钥框与开关轨道，邀请页次要钮与标签等。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';

// token → [浅色 :root, 深色（@media dark 的 :root:not([data-theme="light"]) 与 :root[data-theme="dark"]）]
const WARM = {
  '--fill': ['rgba(40, 40, 40, 0.08)', 'rgba(241, 243, 230, 0.10)'],
  '--ink-tint': ['rgba(40, 40, 40, 0.05)', 'rgba(241, 243, 230, 0.06)'],
  '--ink-sel': ['rgba(40, 40, 40, 0.14)', 'rgba(241, 243, 230, 0.2)'],
};

for (const [name, [l, d]] of Object.entries(WARM)) {
  test(`${name} 照 C 预览换暖色：浅 ${l}、深 ${d}（三块都有、两块深色同值）`, () => {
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
