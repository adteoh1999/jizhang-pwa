// 欢迎页（B 改版 2026-11-27）：示例卡（改版 C 换成柠檬卡，跟首页结余卡共用规则）的字由 tests/green-card.test.js 负责；
// 这里测账单小卡（白面板 --drawer）上的字，以及第二张小卡整组半透明（opacity）叠在背景上的情况。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { css } from './helpers/css-tokens.js';
import { color, over, ratio } from './helpers/contrast.js';

const layer = (theme, bg, name) => { const c = color(theme, name); return over(bg, c.rgb, c.a); };

// 第二张小卡整组半透明（.wl-layer-tx2 .wl-tx 的 opacity）
const TX2_OPACITY = Number(css.match(/\.wl-layer-tx2 \.wl-tx \{[^}]*opacity:\s*([\d.]+)/)[1]);
const SKIES = ['--sky-top', '--sky-mid', '--sky-low', '--sky-bottom'];

test('第二张小卡的透明度读得到', () => {
  assert.ok(TX2_OPACITY > 0.5 && TX2_OPACITY <= 1, String(TX2_OPACITY));
});

for (const theme of ['light', 'dark']) {
  for (const sky of SKIES) {
    for (const fg of ['--ink', '--ink-2-card', '--income']) {
      for (const op of [1, TX2_OPACITY]) {
        test(`${theme} 欢迎页小卡 ${fg}（不透明度 ${op}）：${sky}＋白面板 ≥ 4.5`, () => {
          const under = color(theme, sky).rgb;
          const panel = layer(theme, under, '--drawer');
          const text = layer(theme, panel, fg);
          const r = ratio(over(under, text, op), over(under, panel, op)); // 整组半透明：底色与文字都和底下混
          assert.ok(r >= 4.5, `${r.toFixed(2)} < 4.5`);
        });
      }
    }
  }
}
