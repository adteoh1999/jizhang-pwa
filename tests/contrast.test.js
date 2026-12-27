import { test } from 'node:test';
import assert from 'node:assert/strict';
import { color, contrast, stackBg } from './helpers/contrast.js';
import { css } from './helpers/css-tokens.js';

// 不透明底：[前景 token, 背景 token, 最低值]
const PAIRS = [
  ['--ink-2-card', '--drawer', 4.5], ['--income', '--drawer', 4.5],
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
  // 登录输入框、验证码六格（改版 C Task 17 改米白 --drawer 底）：输入字、六格数字是 --ink（占位字 --ink-2-card 压 --drawer 在第一行）
  ['--ink', '--drawer', 4.5],
  // B 改版（2026-11-27）中性元件：「储存」字（改版 C：浅 #282828、深柠檬）、单色分类图示（非文字 ≥3）
  ['--accent-text', '--drawer', 4.5], ['--icon-ink', '--drawer', 3],
  // 改版 C 统计分类卡（Task 13）：「共 RM x」、空状态那句等次要字压在青色卡上（设计 §4 量过 浅 5.12、深 6.39）
  ['--ink-2-aqua', '--aqua', 4.5],
  // 提示条的字压提示条底
  ['--toast-fg', '--toast-bg', 4.5],
  // T1 墨绿小岛：选中深色字压薄荷胶囊
  ['--tab-on', '--tab-pill', 4.5],
];

// 半透明叠层：[前景, [最底的不透明底, 往上叠的半透明层…], 最低值]
// 次要字 --ink-2 压在抽屉＋--ink-tint 淡底：原本是统计页灰色百分比胶囊（改版 C Task 13 换小圆环后拿掉，百分比改成纯灰字、由 stats-glass.test.js 管）；
// 现在没有元件这样配，留着当底线：之后谁在抽屉上的 --ink-tint 淡底放次要字都要 ≥ 4.5
const GREY_PILL = [['--ink-2-fill', ['--drawer', '--ink-tint'], 4.5]];
// T1 墨绿小岛：未选字（10.5px）压在「白抽屉＋半透明墨绿岛」上（岛下最亮的情况），用户 2026-11-27 要求达 4.5
// 改版 C 统计分类卡（Task 13）：每列是半白小卡（--aqua-row）叠在青色卡上——百分比、小 RM 的次要字 ≥4.5；
// 小圆环中间圆底（--ring-s-icon）上的分类字形、已删除／未分类的灰底（--fill）上的次要色字形（图形 ≥3）
const STACKS = GREY_PILL
  .concat([['--tab-off', ['--drawer', '--tab-island'], 4.5]])
  .concat([
    ['--ink-2-aqua', ['--aqua', '--aqua-row'], 4.5],
    ['--ink', ['--aqua', '--aqua-row', '--ring-s-icon'], 3],
    ['--ink-2-aqua', ['--aqua', '--aqua-row', '--fill'], 3],
    // 灰底上的字（v5.4）：分段没选的（压在页面、面板上）、卡片里的标签
    ['--ink-2-fill', ['--sky-top', '--seg-track'], 4.5], ['--ink-2-fill', ['--sky-bottom', '--seg-track'], 4.5], ['--ink-2-fill', ['--drawer', '--fill'], 4.5],
  ]);

// 欢迎页卡后那团光（--wl-glow）：上面只有示意卡。小字现在是实色，压在光上会不够清楚，所以锁住「光照不到卡片外面的字」（v5.4）
test('欢迎页的光晕不会超出放示意卡那一块：外面的小字压不到它', () => {
  const g = css.match(/\.wl-hero::before \{[^}]*?top: calc\(50% - (\d+)px\);\s*height: (\d+)px;\s*background: radial-gradient\([\d.]+% ([\d.]+)% at 50% ([\d.]+)%, var\(--wl-glow\), transparent ([\d.]+)%\)/);
  assert.ok(g, '光晕的写法');
  const [up, h, ry, cy, end] = g.slice(1).map(Number);
  const mid = -up + (h * cy) / 100;
  const r = (h * ry * end) / 1e4;
  const half = Number(css.match(/\n\.wl-hero \{[^}]*min-height: (\d+)px/)[1]) / 2;
  assert.ok(mid - r >= -half && mid + r <= half, `光从 ${mid - r} 到 ${mid + r}，那一块是 ±${half}`);
});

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
