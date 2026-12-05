// 改版 C Task 20-4 ②：首页卡后叠两张在增加对比度时留着、加一圈 --ink-2 实线（.72，同 20-2 其他卡片；用户 2026-12-05「留着，不藏。」）。
// 那圈线画在卡外（box-shadow 外圈），压在页面底（整页渐变四色）上：非文字对比浅深都要 ≥ 3。
// 两张的底 --aqua、--peek-2 浅深都要不透明（降低透明度时不用另外换底色）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { color, contrast, stackBg } from './helpers/contrast.js';

const SKIES = ['--sky-top', '--sky-mid', '--sky-low', '--sky-bottom'];

for (const theme of ['light', 'dark']) {
  test(`${theme}：后叠两张的增加对比度实线 --ink-2 压页面底四色都 ≥ 3`, () => {
    const ring = color(theme, '--ink-2');
    for (const sky of SKIES) {
      const r = contrast(ring, stackBg(theme, [sky]));
      assert.ok(r >= 3, `${theme} --ink-2 对 ${sky}：${r.toFixed(2)}`);
    }
  });
  test(`${theme}：后叠两张的底 --aqua、--peek-2 不透明（降低透明度不用另换底色）`, () => {
    for (const name of ['--aqua', '--peek-2']) assert.equal(color(theme, name).a, 1, `${theme} ${name}`);
  });
}
