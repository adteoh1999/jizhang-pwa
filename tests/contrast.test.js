import { test } from 'node:test';
import assert from 'node:assert/strict';
import { color, contrast, stackBg } from './helpers/contrast.js';

// 不透明底：[前景 token, 背景 token, 最低值]
const PAIRS = [
  ['--ink-2', '--drawer', 4.5], ['--income', '--drawer', 4.5],
['--btn-fg', '--btn-bg', 4.5]   /* 2026-11-27 用户同意门槛 7→4.5（WCAG AA）；改版 C：浅色米白字压 #282828、深色深字压柠檬 */, ['--red-text', '--drawer', 4.5],
  // 直接压在整页晨雾上的次要字（统计页、设置页）：渐变的四个色都要过
  ['--ink-2', '--sky-top', 4.5], ['--ink-2', '--sky-mid', 4.5],
  ['--ink-2', '--sky-low', 4.5], ['--ink-2', '--sky-bottom', 4.5],
  // 改版 C（Task 4）：收入字（设计 §4.2 量过 浅 5.51–5.95、深 11.32）压在晨雾上，同样四个色都要过
  ['--income', '--sky-top', 4.5], ['--income', '--sky-mid', 4.5],
  ['--income', '--sky-low', 4.5], ['--income', '--sky-bottom', 4.5],
  // 登录页（2d）错误字直接压在晨雾上
  ['--login-error', '--sky-top', 4.5], ['--login-error', '--sky-mid', 4.5],
  ['--login-error', '--sky-low', 4.5], ['--login-error', '--sky-bottom', 4.5],
  // 登录输入框、验证码六格（改版 C Task 17 改米白 --drawer 底）：输入字、六格数字是 --ink（占位字 --ink-2 压 --drawer 在第一行）
  ['--ink', '--drawer', 4.5],
  // B 改版（2026-11-27）中性元件：「储存」字（改版 C：浅 #282828、深柠檬）、单色分类图示（非文字 ≥3）
  ['--accent-text', '--drawer', 4.5], ['--icon-ink', '--drawer', 3],
  // 改版 C 统计分类卡（Task 13）：「共 RM x」、空状态那句等次要字压在青色卡上（设计 §4 量过 浅 5.12、深 6.39）
  ['--ink-2', '--aqua', 4.5],
  // 改版 C 每月面积图（Task 12）：线的最深处与选中圆点 --trend-to 压在卡底（非文字 ≥3）；金额泡泡的字压泡泡底
  ['--trend-to', '--drawer', 3], ['--toast-fg', '--toast-bg', 4.5],
  // T1 墨绿小岛：选中深色字压薄荷胶囊
  ['--tab-on', '--tab-pill', 4.5],
];

// 半透明叠层：[前景, [最底的不透明底, 往上叠的半透明层…], 最低值]
// 次要字 --ink-2 压在抽屉＋--ink-tint 淡底：原本是统计页灰色百分比胶囊（改版 C Task 13 换小圆环后拿掉，百分比改成纯灰字、由 stats-glass.test.js 管）；
// 现在没有元件这样配，留着当底线：之后谁在抽屉上的 --ink-tint 淡底放次要字都要 ≥ 4.5
const GREY_PILL = [['--ink-2', ['--drawer', '--ink-tint'], 4.5]];
// 欢迎页卡后光晕（--wl-glow，改版 C 淡柠檬；深色取 .25 才过）压在背景上：上面若有页面字也要 ≥4.5
// T1 墨绿小岛：未选字（10.5px）压在「白抽屉＋半透明墨绿岛」上（岛下最亮的情况），用户 2026-11-27 要求达 4.5
// 改版 C 统计分类卡（Task 13）：每列是半白小卡（--aqua-row）叠在青色卡上——百分比、小 RM 的次要字 ≥4.5；
// 小圆环中间圆底（--ring-s-icon）上的分类字形、已删除／未分类的灰底（--fill）上的次要色字形（图形 ≥3）
const STACKS = GREY_PILL
  .concat([['--tab-off', ['--drawer', '--tab-island'], 4.5]])
  .concat([
    ['--ink-2', ['--aqua', '--aqua-row'], 4.5],
    ['--ink', ['--aqua', '--aqua-row', '--ring-s-icon'], 3],
    ['--ink-2', ['--aqua', '--aqua-row', '--fill'], 3],
  ])
  .concat(['--sky-top', '--sky-mid', '--sky-low', '--sky-bottom'].flatMap((sky) => [
    ['--ink-2', [sky, '--wl-glow'], 4.5],
  ]));

for (const theme of ['light', 'dark']) {
  for (const [fg, bg, min] of PAIRS) {
    test(`${theme} ${fg} on ${bg} >= ${min}`, () => {
      const r = contrast(color(theme, fg), stackBg(theme, [bg]));
      assert.ok(r >= min, `${r.toFixed(2)} < ${min}`);
    });
  }
  for (const [fg, layers, min] of STACKS) {
    test(`${theme} ${fg} on ${layers.join(' + ')} >= ${min}`, () => {
      const r = contrast(color(theme, fg), stackBg(theme, layers));
      assert.ok(r >= min, `${r.toFixed(2)} < ${min}`);
    });
  }
}

// 结余卡、统计摘要卡（深绿卡）的字对比改由 tests/green-card.test.js 负责（2026-11-27 B 改版拿掉光球与玻璃）。
