// v5.4：其他页照 Pocket 的间距和小字（用户 2026-12-27）。看得见的间距用 scripts/radius-audit/gaps.mjs 在真浏览器量，这里锁住颜色怎么算、哪些卡要换字色、关键的样式数字
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, contrast, parse, stackBg } from './helpers/contrast.js';

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' ')), body: m[2] }));
const LEMON = '#E7FE54';

// [字的 token, 压在什么底上, 浅色每个颜色减多少, 深色加多少]：三个颜色减（加）同一个数，色调才跟底一样、不会灰
const INKS = [
  ['--ink-2', ['--sky-top'], 144, 151],
  ['--ink-2-card', ['--drawer'], 147, 150],
  ['--ink-2-fill', ['--drawer', '--fill'], 127, 125],
  ['--ink-2-aqua', ['--aqua'], 142, 135],
  ['--ink-3', ['--sky-top'], 81, 89],
  ['--ink-3-card', ['--drawer'], 84, 86],
];
test('第二层、第三层的字：实色，每个颜色跟底差同一个数（浅底减、深底加）；深色两块一样', () => {
  for (const [name, base, minus, plus] of INKS) {
    for (const [theme, n] of [['light', -minus], ['dark', plus]]) {
      const c = color(theme, name);
      assert.equal(c.a, 1, `${theme} ${name} 不能半透明`);
      stackBg(theme, base).forEach((v, i) => assert.ok(Math.abs(c.rgb[i] - (v + n)) <= 1.5, `${theme} ${name} 第 ${i + 1} 个颜色 ${c.rgb[i]}，照算是 ${(v + n).toFixed(1)}`));
    }
    assert.equal(mediaDark[name], attrDark[name], name);
  }
  // 柠檬卡、两种圆环的底圈（深浅的柠檬卡都一样）
  const lemon = parse(LEMON).rgb;
  for (const [name, n] of [['--card-ink-2', 150], ['--card-ink-dec', 150], ['--ring-track', 32]]) {
    for (const t of [light, mediaDark, attrDark]) assert.deepEqual(parse(t[name]).rgb, lemon.map((v) => Math.max(0, v - n)), name);
  }
  assert.deepEqual(parse(light['--ring-s-track']).rgb, stackBg('light', ['--aqua', '--aqua-row']).map((v) => Math.round(v) - 32));
});

test('看得清楚：第二层的字压在自己的底上都 ≥ 4.5', () => {
  for (const theme of ['light', 'dark']) {
    for (const [name, ...bases] of [['--ink-2', ['--sky-top'], ['--sky-bottom']], ['--ink-2-card', ['--drawer']], ['--ink-2-fill', ['--drawer', '--fill'], ['--sky-bottom', '--seg-track']], ['--ink-2-aqua', ['--aqua'], ['--aqua', '--aqua-row']]]) {
      for (const base of bases) { const r = contrast(color(theme, name), stackBg(theme, base)); assert.ok(r >= 4.5, `${theme} ${name} 压 ${base.join('＋')}：${r.toFixed(2)}`); }
    }
    for (const [name, base] of [['--ink-2-card', '--alert-material'], ['--ink-2-card', '--sheet-material']]) {
      const r = contrast(color(theme, name), color(theme, base).rgb);
      assert.ok(r >= 4.5, `${theme} ${name} 压 ${base}：${r.toFixed(2)}`);
    }
    for (const stop of ['#ECFF6E', LEMON, '#DFF645']) assert.ok(contrast(color(theme, '--card-ink-2'), parse(stop).rgb) >= 4.5, `柠檬 ${stop}`);
  }
});

test('米白底的东西都换上白卡那一套字色（以后新加白卡也要）；青卡换青卡的', () => {
  const swap = rules.find((r) => /--ink-2:\s*var\(--ink-2-card\)/.test(r.body));
  assert.ok(swap, '有一条把白卡的字色换掉');
  for (const d of ['--ink-3: var(--ink-3-card);', '--secondary-label: var(--ink-2-card);', '--tertiary-label: var(--ink-3-card);']) assert.ok(swap.body.includes(d), d);
  const white = rules.filter((r) => /background(-color)?:\s*var\(--(drawer|bg-grouped-secondary|alert-material|sheet-material)\)/.test(r.body)).flatMap((r) => r.sels);
  assert.ok(white.length >= 17, `找得到白卡（${white.length}）`);
  // 不用换的：空月份那个圆里只有图示（用 --icon-ink）；看着金额的那一列本来就在 .home-row 里面
  const SKIP = ['.home-empty-icon', '.home-row.is-revealed .home-row-content'];
  assert.deepEqual(white.filter((s) => !swap.sels.includes(s) && !SKIP.includes(s)), []);
  assert.deepEqual(swap.sels.filter((s) => !white.includes(s)), [], '换字色的都真的是白卡');
  assert.match(rules.find((r) => r.sels.includes('.stats-drawer')).body, /--ink-2:\s*var\(--ink-2-aqua\)/);
});

test('灰底上的字用灰底那个颜色；大卡卡号中间的 **** 是柠檬卡的小字色', () => {
  for (const s of ['.segment', '.cat-tile-badge', '.use-tag']) assert.match(rules.find((r) => r.sels.includes(s) && /(^|[\s;])color:/.test(r.body)).body, /color:\s*var\(--ink-2-fill\)/, s);
});

// 看得见的边要刚好是 4、8、12、16、20、24、32，所以样式里会有 0.5、1 这种（字的上下本来就空一点）。改这些数字，要重跑 gaps.mjs
const SPACE = [
  ['.home-flow-item', 'column-gap', '7.5px'], ['.day-bar', 'margin-top', 'calc(13.5rem / 17)'], ['.home-card-wrap', 'margin-bottom', '56px'],
  ['.sc-card', 'padding', '21px 16px 16px'], ['.sc-head', 'min-height', '60px'], ['.sc-line', 'margin', '0 7px'], ['.sc-sum', 'margin', '6px 0 0 7px'], ['.sc-see', 'margin-top', '-1px'], ['.sc-lane', 'left', '16px'],
  ['.cards-actions', 'gap', '12px'], ['.cards-actions', 'padding', '0 0 10px'], ['.cards-hero-foot', 'margin-top', '10.5px'],
  ['.settings-section:first-child', 'margin-top', '6px'], ['.settings-header', 'padding', '4.5px 4px 6px'], ['.settings-footer', 'padding', '5px 4px 0'], ['.settings-footer', 'margin-bottom', '-1.5px'],
  ['.nav-page-body > .settings-section:first-child', 'margin-top', '0'], ['.nav-page-body .segmented', 'margin', '0 0 16px'], ['.inset-row-chevron', 'margin-left', '-2px'],
  ['.info-para', 'margin', '11px 0'], ['.info-steps', 'margin', '0 0 11px'], ['.info-action', 'margin-top', '16px'], ['.info-note', 'padding-top', '5px'],
  ['.pk-page .nav-page-body', 'padding-top', '10px'],   // Pocket 里面照 v5.3，不跟别的子页一起变
  ['.kw-add', 'margin-bottom', '16px'], ['.kw-notice', 'margin', '0 0 8px'], ['.kw-input', 'padding-inline', '0'],
  ['.cat-grid', 'padding', '12px 6px 9.5px'], ['.icon-grid', 'row-gap', '4px'], ['.icon-grid', 'padding-block', '10px'], ['.icon-grid .cat-tile', 'min-height', '60px'],
  ['.field-error', 'padding', '5px 4px 0'], ['.card-from-list', 'padding', '0 4px'],
];
test('间距：每个地方的样式数字', () => {
  const val = (sel, prop) => rules.filter((r) => r.sels.includes(sel)).flatMap((r) => [...r.body.matchAll(new RegExp(`(?<![\\w-])${prop}:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim()));
  assert.deepEqual(SPACE.map(([s, p]) => [s, p, val(s, p)[0]]), SPACE);
});
