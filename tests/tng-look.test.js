// 改版 C Task 16：TNG 自动记账页换样子（设计 §5.10；主控裁定 task-16-rulings.md）。
// 版面、按钮、轮询、密钥显示与拷贝、开关逻辑都不动（tng-page.js 的逻辑与测试照旧）；三步说明与日期的字在 tests/tng-page.test.js。
// 「认不出的交给 AI」开关：只有打开（[aria-checked="true"]）时换成 --sel-bg 轨道、--sel-ink 圆钮；关着照旧白钮压 --fill 轨道。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, contrast, stackBg } from './helpers/contrast.js';

// 三块 token 都要有、两块深色同值
const same3 = (n, l, d) => assert.deepEqual([light[n], mediaDark[n], attrDark[n]], [l, d, d], n);
// 所有规则（含 @media 里面的）：{ sel, body }
const allRules = () => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
// 选择器（写在行首）只出现一次才取区块，避免取到同名的别条规则
function rule(sel) {
  const marker = `\n${sel} {`;
  assert.equal(css.split(marker).length - 1, 1, `${sel} 应该刚好有一条规则`);
  return blockAfter(css, marker);
}
// 规则里某个属性用的 token（值要刚好是 var(--x)）
function tokenOf(sel, prop) {
  const m = rule(sel).match(new RegExp(`(?:^|;)\\s*${prop}:\\s*var\\((--[\\w-]+)\\)\\s*;`));
  assert.ok(m, `${sel} 的 ${prop} 要写成 var(--token)`);
  return m[1];
}
// 顶层区块（一般规则或 @media）：prelude＝大括号前面的字，body＝大括号里面
function topLevelBlocks(src) {
  const out = [];
  let depth = 0;
  let from = 0;
  let open = -1;
  for (let k = 0; k < src.length; k++) {
    const ch = src[k];
    if (ch === '{') {
      if (depth++ === 0) open = k;
    } else if (ch === '}') {
      if (--depth === 0) { out.push({ prelude: src.slice(from, open).trim(), body: src.slice(open + 1, k) }); from = k + 1; }
    } else if (ch === ';' && depth === 0) from = k + 1;
  }
  return out;
}

const ON = '.tng-switch-row[aria-checked="true"]';

// ---------- 开关（设计 §5.10；裁定 1、2、3） ----------
test('开关圆钮 token：--switch-knob 浅深都是 #FFFFFF、--switch-knob-shadow 浅深都是 0 2px 4px rgba(0, 0, 0, 0.2)（照旧的值；三块都有、两块深色同值）', () => {
  same3('--switch-knob', '#FFFFFF', '#FFFFFF');
  same3('--switch-knob-shadow', '0 2px 4px rgba(0, 0, 0, 0.2)', '0 2px 4px rgba(0, 0, 0, 0.2)');
});

test('开关关着：照旧白钮＋投影压 --fill 轨道（圆钮改用 token --switch-knob、--switch-knob-shadow）', () => {
  assert.equal(tokenOf('.tng-switch', 'background'), '--fill');
  assert.equal(tokenOf('.tng-switch::after', 'background'), '--switch-knob');
  assert.equal(tokenOf('.tng-switch::after', 'box-shadow'), '--switch-knob-shadow');
});

test('开关打开（只有 [aria-checked="true"]）：轨道 --sel-bg、圆钮 --sel-ink；开关的颜色只有「关着」「打开」这四条规则在换', () => {
  assert.equal(tokenOf(`${ON} .tng-switch`, 'background'), '--sel-bg');
  assert.equal(tokenOf(`${ON} .tng-switch::after`, 'background'), '--sel-ink');
  // 没有别的状态（例如 aria-checked="false"、:not(…)、深色 @media）另外改开关的颜色
  const painted = allRules()
    .filter((r) => /\.tng-switch(?![-\w])/.test(r.sel) && /(^|[;\s])background(-color)?\s*:/.test(r.body))
    .map((r) => r.sel).sort();
  assert.deepEqual(painted, ['.tng-switch', '.tng-switch::after', `${ON} .tng-switch`, `${ON} .tng-switch::after`].sort());
});

test('开关规则没有色号、不分深浅（不写 prefers-color-scheme、[data-theme]）；@media 只留「减少动态」「增加对比度」两个', () => {
  const sw = allRules().filter((r) => r.sel.includes('.tng-switch'));
  assert.ok(sw.length >= 6, `开关规则只找到 ${sw.length} 条`);
  const LITERAL = /#[0-9a-f]{3,8}(?![\w-])|(?<![\w-])(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|(?<![\w-])(white|black)(?![\w-])/i;
  for (const r of sw) {
    assert.doesNotMatch(r.body, LITERAL, `${r.sel} 不能写色号`);
    assert.doesNotMatch(r.sel, /data-theme/, `${r.sel} 不能用 [data-theme]`);
  }
  const media = topLevelBlocks(css).filter((b) => /^@media\b/.test(b.prelude) && b.body.includes('.tng-switch')).map((b) => b.prelude);
  assert.deepEqual(media, ['@media (prefers-reduced-motion: reduce)', '@media (prefers-contrast: more)']);
});

// 圆钮对轨道（设计 §5.10、审核 S7）：开关在分组卡里，半透明轨道先叠在卡的底色上再算；token 从规则读（改规则就跟着算）
for (const theme of ['light', 'dark']) {
  test(`${theme} 开关打开：圆钮压轨道 ≥ 3`, () => {
    const track = stackBg(theme, [tokenOf('.inset-group', 'background'), tokenOf(`${ON} .tng-switch`, 'background')]);
    const r = contrast(color(theme, tokenOf(`${ON} .tng-switch::after`, 'background')), track);
    assert.ok(r >= 3, `${r.toFixed(2)} < 3`);
  });
}
// 关着只锁深色 ≥3。浅色不锁：用户 2026-12-03 选 A（照「关着照现在的白钮」），白钮压 --fill 只有 1.42（Task 20-4 ⑦ 加深 --fill 后；换暖色前 1.32），
// 跟 iOS 原生开关一样靠圆钮的投影和位置看出关着；要到 3，轨道得加深到墨色 50%，又会跟打开的深色轨道很像（task-16-rulings.md 第 1 条）。
// 浅色关着只锁现状：白钮＋投影、轨道 --fill（上面「开关关着」与 token 那两条）。
test('dark 开关关着：白钮压轨道 ≥ 3', () => {
  const track = stackBg('dark', [tokenOf('.inset-group', 'background'), tokenOf('.tng-switch', 'background')]);
  const r = contrast(color('dark', tokenOf('.tng-switch::after', 'background')), track);
  assert.ok(r >= 3, `${r.toFixed(2)} < 3`);
});

// ---------- 密钥框（设计 §5.10「密钥框淡底圆角 14」；裁定 5，照 cfull.css .tng-key） ----------
test('密钥框：淡底 --ink-tint、圆角 14、字照旧 --label', () => {
  const k = rule('.tng-key');
  assert.match(k, /(?:^|;)\s*background:\s*var\(--ink-tint\);/);
  assert.match(k, /(?:^|;)\s*border-radius:\s*14px;/);
  assert.match(k, /(?:^|;)\s*color:\s*var\(--label\);/);
});

for (const theme of ['light', 'dark']) {
  test(`${theme} 密钥字压在「说明卡＋密钥框淡底」≥ 4.5`, () => {
    const bg = stackBg(theme, [tokenOf('.info-card', 'background'), tokenOf('.tng-key', 'background')]);
    const r = contrast(color(theme, tokenOf('.tng-key', 'color')), bg);
    assert.ok(r >= 4.5, `${r.toFixed(2)} < 4.5`);
  });
}

// ---------- 卡片（设计 §5.10「状态文字卡、开关列、按钮组都用 §5.9 的卡片」；共用元件 Task 15 已换好，裁定 6 不准动） ----------
test('状态文字卡、开关列、按钮组都用 §5.9 的共用卡（.info-card／.inset-group）；TNG 自己的规则不改卡的底色、投影、圆角、框', () => {
  const src = readFileSync(new URL('../js/ui/tng-page.js', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  assert.ok(src.includes("h('div', { class: 'info-card tng-card', tabindex: '-1' },"), '状态文字卡是 .info-card');
  assert.ok(src.includes("h('div', { class: 'inset-group' }, sw)"), '开关列在 .inset-group 里');
  assert.ok(src.includes("h('div', { class: 'inset-group' }, rows)"), '一般列在 .inset-group 里');
  assert.ok(src.includes("h('div', { class: 'inset-group' }, keyRows)"), '密钥那组在 .inset-group 里');
  const own = allRules().filter((r) => /\.tng-(card|body|switch-row)(?![-\w])/.test(r.sel) && !/\.tng-switch(?![-\w])/.test(r.sel));
  assert.ok(own.length >= 3, `TNG 卡片／列的规则只找到 ${own.length} 条`);
  for (const r of own) {
    assert.doesNotMatch(r.body, /(^|[;\s])(background|box-shadow|border|border-radius)(-[\w-]+)?\s*:/, `${r.sel} 不能改卡片的样子`);
  }
});
