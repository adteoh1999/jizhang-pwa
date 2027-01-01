// 拍单据、传截图（v6.2）的样式：尺寸照设计档 sizes.json 抄成常数；整页的共同规则（不要卡、颜色两套都有）在 ai-look.test.js。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter } from './helpers/css-tokens.js';

const rule = (sel) => { const b = blockAfter(css, `\n${sel} {`); assert.ok(b, sel); return b; };
const has = (sel, ...parts) => { const b = rule(sel).replace(/\s+/g, ' '); for (const p of parts) assert.ok(b.includes(p), `${sel}：${p}`); };
const mediaAll = (q) => { // 那个条件的所有区块，接在一起
  let out = '';
  for (let i = css.indexOf(`@media (${q}) {`); i >= 0; i = css.indexOf(`@media (${q}) {`, i + 1)) out += blockAfter(css, `@media (${q}) {`, i);
  return out;
};

test('照片那颗：46、离左下角 5，字从 51 开始；输入条长高时留在左下角', () => {
  has('.aip-pic', 'position: absolute;', 'left: 5px;', 'bottom: 5px;', 'width: 46px;', 'height: 46px;');
  has('.aip-in', 'position: relative;', 'padding: 17px 16px 17px 51px;');
});

test('大卡的两句：最窄的手机也跟以前一样两行，「试试看」才留得下一列', () => {
  const last = css.lastIndexOf('@media (max-width: 359px) {', css.indexOf('.stats-summary .stats-sum-item + .stats-sum-item { box-shadow'));
  assert.match(blockAfter(css, '@media (max-width: 359px) {', last), /\n {2}\.aip-hero-text \{ margin-right: -18px; \}/);
  assert.ok(last > css.indexOf('\n.aip-hero-text {'), '写在基础规则后面才盖得过');
});

test('小图：白边 4、圆角 22 22 7 22、裁掉多的看上面；从右下角长出来 460', () => {
  has('.aip-photo', 'border-radius: 22px 22px 7px 22px;', 'overflow: hidden;', 'box-shadow: var(--aip-photo-shadow);', 'background: var(--aip-photo);', 'transform-origin: 100% 100%;', 'animation: aip-photo 0.46s cubic-bezier(0.2, 0.95, 0.25, 1.08) var(--d) both;');
  has('.aip-photo > img', 'object-fit: cover;', 'object-position: 50% 0;');
  has('.aip-photo.is-gone > img', 'opacity: 0;');
  assert.match(blockAfter(css, '@keyframes aip-photo '), /from \{ opacity: 0; transform: translateY\(26px\) scale\(0\.72\); \}/);
  has('.aip-me.is-photo', 'animation: none;');
  has('.aip-me.is-photo + .aip-answer', 'margin-top: 24px;');
});

test('光：图的 46%、底下一条 2；来回 1050；没在看就停着、250 淡掉', () => {
  has('.aip-beam', 'height: 46%;', 'border-bottom: 2px solid #E7FE54;', 'opacity: 0;', 'animation: aip-beam 1.05s cubic-bezier(0.45, 0, 0.55, 1) infinite alternate paused;', 'transition: opacity 0.25s;', 'pointer-events: none;');
  has('.aip-photo.is-looking > .aip-beam', 'opacity: 1;', 'animation-play-state: running;');
});

test('看原图那行：钮高 36、按得到 44；字可以换行；[再试一次]、[改金额、日期] 高 44', () => {
  has('.aip-src', 'flex-wrap: wrap;', 'margin-top: 10px;');
  has('.aip-src > button', 'min-height: 36px;', 'border-radius: 18px;', 'position: relative;');
  has('.aip-src > button::after', 'inset: -4px 0;');
  has('.aip-seen', 'min-width: 0;', 'overflow-wrap: anywhere;');
  has('.aip-again', 'display: block;', 'min-height: var(--hit);', 'margin: 12px 0 0 auto;', 'border-radius: 22px;');
  has('.aip-edit', 'min-height: var(--hit);', 'color: var(--ink);', 'margin-top: 6px;');
});

test('还没付、还在处理的那一笔：淡的；没得按的列不会像钮一样变淡', () => {
  has('.aip-items.is-ghost', 'background: var(--aip-ghost);');
  assert.match(css, /\n\.is-ghost \.home-row-icon, \.is-ghost \.aip-name, \.is-ghost \.aip-amt \{ opacity: 0\.62; \}/);
  assert.doesNotMatch(css, /\n\.aip-row:active/);
  has('button.aip-row:active', 'opacity: 0.6;');
});

test('先问的两颗（图的）一样宽', () => {
  has('.aip-ask-two.is-even button + button', 'flex: 1 1 5.6rem;');
});

test('大图：盖满、最上面接状态栏的黑；没打开以前看不到，关的时候看得到它缩回去', () => {
  has('.pview', 'position: fixed;', 'inset: 0;', 'z-index: 100;');
  has('.pview::before', 'linear-gradient(#10100E, rgba(16, 17, 14, 0) 72px), rgba(16, 17, 14, 0.92)', 'opacity: 0;', 'transition: opacity 0.26s;');
  has('.pview.is-on::before', 'opacity: 1;');
  has('.pview-pic', 'border-radius: 16px;', 'transform-origin: 0 0;', 'visibility: hidden;', 'transition: visibility 0s 0.3s;');
  has('.pview.is-on .pview-pic', 'visibility: visible;', 'transition: none;');
  has('.pview-close', 'top: calc(var(--safe-top) + 4px);', 'right: 16px;', 'width: 44px;', 'height: 44px;', 'opacity: 0;');
  has('.pview.is-on > .pview-close', 'opacity: 1;');
  has('.pview-scroll', 'position: absolute;', 'inset: 0;', 'overflow: hidden;');
  has('.pview-scroll.is-tall', 'overflow-y: auto;', 'padding-bottom: 40px;', 'overscroll-behavior: contain;');
  const strip = css.indexOf(':where(body:has(> .pview.is-on)) .top-strip { background-color: #10100E; }');
  assert.ok(strip > css.indexOf(':where(body:has(> .overlay.is-full.is-visible)) .top-strip') && strip < css.indexOf(':where(body:has(> .overlay-blocking)) .top-strip'), '开大图时状态栏跟着黑；阻挡画面出来就回去');
});

test('大图只动 transform、opacity：没有模糊、没有影子的动画', () => {
  const all = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /\.pview/.test(m[1]));
  assert.ok(all.length >= 10, String(all.length));
  for (const [, sel, body] of all) {
    assert.doesNotMatch(body, /filter\s*:/, sel);
    for (const m of body.matchAll(/transition:\s*([^;]+);/g)) assert.match(m[1].trim(), /^(opacity|visibility|none|transform)\b[^,]*$/, sel);
  }
});

test('减少动态：没有光、不慢慢变黑；增加对比度：小图、钮、淡的那一笔都有线、不再变淡', () => {
  const calm = mediaAll('prefers-reduced-motion: reduce');
  assert.match(calm, /\.aip-beam \{ display: none; \}/);
  assert.match(calm, /\.pview::before, \.pview-close \{ transition: none; \}/);
  const more = mediaAll('prefers-contrast: more');
  const lines = [...more.matchAll(/([^{}]+)\{ box-shadow: inset 0 0 0 1px var\(--ink-2\); \}/g)].flatMap((m) => m[1].split(',').map((s) => s.trim()));
  for (const sel of ['.aip-src > button', '.aip-again', '.aip-items.is-ghost']) assert.ok(lines.includes(sel), sel);
  assert.match(more, /\.aip-photo \{ box-shadow: 0 0 0 4px var\(--aip-bubble\), 0 0 0 5px var\(--ink-2\); \}/);
  assert.match(more, /\.is-ghost \.home-row-icon, \.is-ghost \.aip-name, \.is-ghost \.aip-amt \{ opacity: 1; \}/);
  assert.match(more, /\.pview-close \{ box-shadow: inset 0 0 0 1px #F1F3E6; \}/);
});
