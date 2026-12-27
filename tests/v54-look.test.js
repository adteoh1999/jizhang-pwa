// v5.4：其他页照 Pocket 的间距和小字（用户 2026-12-27）。看得见的间距用 scripts/radius-audit/gaps.mjs 在真浏览器量，这里锁住颜色怎么算、哪些卡要换字色、关键的样式数字
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  for (const [name, n] of [['--card-ink-2', 150], ['--ring-track', 32]]) {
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
  ['.settings-section:first-child', 'margin-top', '6px'], ['.settings-header', 'padding', '4.5px 4px 6px'], ['.settings-footer', 'padding', '5px 4px 0'], ['.settings-footer', 'margin-bottom', '-2px'],
  ['.nav-page-body > .settings-section:first-child', 'margin-top', '0'], ['.nav-page-body .segmented', 'margin', '0 0 16px'], ['.inset-row-chevron', 'margin-left', '-2px'], ['.inset-row-chevron', 'margin-right', '-4.5px'], ['.appearance-check', 'margin-right', '-3px'],
  ['.info-para', 'margin', '11px 0'], ['.info-steps', 'margin', '0 0 11px'], ['.info-action', 'margin-top', '16px'], ['.info-note', 'padding-top', '5px'],
  ['.pk-page .nav-page-body', 'padding-top', '10px'],   // Pocket 里面照 v5.3，不跟别的子页一起变
  ['.kw-add', 'margin-bottom', '16px'], ['.kw-notice', 'margin', '0 0 8px'], ['.kw-input', 'padding-inline', '0'],
  ['.cat-grid', 'padding', '12px 6px 9.5px'], ['.icon-grid', 'row-gap', '4px'], ['.icon-grid', 'padding-block', '10px'], ['.icon-grid .cat-tile', 'min-height', '60px'],
  ['.field-error', 'padding', '5px 4px 0'], ['.card-from-list', 'padding', '0 4px'],
  // 第 2 轮：21–37 和没看过图的画面
  ['.me-card', 'padding', '24px'], ['.me-card', 'gap', '12px 18px'], ['.me-card', 'margin-top', '5.5px'], ['.me-chips', 'margin-top', '9px'],
  ['.invite-list .cat-row-plus', 'margin', '0 -3.3px'], ['.kw-add .cat-row-plus', 'margin', '0 -3.3px'], ['.invite-row-text', 'padding', '5.5px 0'], ['.invite-row-text > .invite-code', 'margin-bottom', '-3px'], ['.use-remove', 'margin-right', '-6px'],
  ['.info-steps li + li', 'margin-top', '8px'], ['.invite-big-code', 'margin', '-6.5px 0 0'], ['.invite-result-hint', 'margin', '-19px 0 -3px'],
  ['.card-type-custom', 'margin-top', '16px'], ['.card-due .card-due-rows', 'margin-top', '16px'], ['.pk-form .segmented + .pk-dates', 'margin-top', '16px'], ['.card-sheet-actions', 'gap', '16px'], ['.card-from-list', 'margin', '2px 0 -14.5px'], ['.card-from-list', 'display', 'block'], ['.card-from-list', 'position', 'relative'],
  ['.bank-scroll', 'margin', '7px -6px 0'], ['.bank-title', 'padding', '14px 10px 0'], ['.bank-cell', 'gap', '5.5px'], ['.bank-cell', 'padding', '5.5px 0 3.5px'], ['.bank-own', 'margin', '9px 6px 0'],
  ['.ai-card', 'padding', '12px'], ['.ai-ask', 'padding', '12px'], ['.ai-card-head', 'padding', '2px 4px 14px'], ['.ai-hint', 'margin', '-2.5px 4px 6.5px'], ['.ai-ask-text', 'padding', '0 4px 14px'], ['.ai-btn', 'border-radius', '11px'], ['.ai-cat', 'border-radius', '11px'], ['.ai-undone', 'padding', '4px 6px 4px 15px'], ['.ai-back', 'padding', '0 10px'],
  ['.pay-q', 'margin-top', '-1px'], ['.pay-box > *', 'margin-top', '13px'], ['.pay-box.is-wait', 'min-height', '137px'], ['.pay-rest', 'margin-top', '2px'], ['.pay-bar', 'margin-top', '16px'],
  ['.alert-body', 'padding', '22px 16px 21px'], ['.alert-message', 'margin-top', '2px'], ['.pk-tones', 'margin', '-6.5px 0 -8.5px'],
  ['.login', 'padding', 'var(--safe-top) calc(var(--margin) + var(--safe-right)) 0 calc(var(--margin) + var(--safe-left))'], ['.wl-brand', 'gap', '12px'], ['.wl-stage', 'width', 'min(100% - 16px, 342px)'], ['.wl-layer-card', 'top', '10px'],
  ['.wl-card', 'padding', '21.5px 23.5px 19.5px'], ['.wl-amt', 'margin-top', '-3.5px'], ['.wl-flow', 'margin-top', '16.5px'], ['.wl-tx', 'padding', '7.5px 16px 7.5px 12px'], ['.wl-tx-t', 'gap', '4px'], ['.login-title.login-title-welcome', 'padding', '8px 4px 28px'],
  ['.login-back', 'margin-left', '-14px'], ['.login-body .login-sub', 'margin-bottom', '16px'], ['.login-footnote', 'margin-top', '13px'], ['.login-input + .login-field', 'margin-top', '15px'], ['.login-form .login-primary', 'margin-top', '4px'], ['.login-code', 'margin-top', '-4px'], ['.login-resend', 'margin-top', '-4px'], ['.login-spam', 'margin-top', '-8px'],
  ['.login-link-note', 'margin', '-8px 0 22.5px'], ['.login-link-note ~ .login-error:not(:empty)', 'margin', '-10.5px 0 13.5px'], ['.login-link-note ~ .login-notice:not(:empty)', 'margin', '-10.5px 0 13.5px'], ['.login-form > .login-error:not(:empty)', 'margin-bottom', '3.5px'], ['.login-form > .login-notice:not(:empty)', 'margin', '6px 0 -2.5px'],
];
test('间距：每个地方的样式数字', () => {
  const val = (sel, prop) => rules.filter((r) => r.sels.includes(sel)).flatMap((r) => [...r.body.matchAll(new RegExp(`(?<![\\w-])${prop}:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim()));
  assert.deepEqual(SPACE.map(([s, p]) => [s, p, val(s, p)[0]]), SPACE);
  // 自己不写 gap 的：不管选择器写多长，指到它的规则都不能有
  const gapOn = (re) => rules.filter((r) => r.sels.some((x) => re.test(x)) && /(^|[\s;])(row-)?gap:/.test(r.body)).map((r) => r.sels.join(', '));
  assert.ok(rules.some((r) => r.sels.includes('.wl-flow-item')));
  assert.deepEqual(gapOn(/\.wl-flow-item$/), [], '示范卡「收入」→ 金额 8');
  assert.deepEqual(gapOn(/^\.entry$/), ['.entry'], '面板的 gap 只有这一条');
  assert.deepEqual(gapOn(/\.pk-form$/), [], 'Pocket 面板跟别的面板同一个间距：说明 → 下一个小标题 24');
});

test('大金额的 RM、负号、小数跟数字同一个颜色（用户 2026-12-27）：不自己写颜色，深浅、增加对比度都跟着数字', () => {
  const parts = ['.home-balance-cur', '.home-balance-sign', '.home-balance-dec', '.wl-amt-cur', '.wl-amt-dec', '.sc-amt small', '.sc-amt i'];
  for (const p of parts) {
    const mine = rules.filter((r) => r.sels.some((s) => s === p || s.endsWith(` ${p}`)));
    assert.ok(mine.length, p);
    assert.deepEqual(mine.filter((r) => /(^|[\s;])color:/.test(r.body)).map((r) => r.sels.join(', ')), [], p);
  }
  assert.ok(!css.includes('--card-ink-dec'), '没人用的颜色不留');
});

test('登录页：钮、输入框离边 16，直接写在页面上的字再让 4＝20；以后新加的字要归到其中一边', () => {
  const inset = rules.find((r) => r.sels.includes('.login-field') && /padding-inline:\s*4px;/.test(r.body));
  assert.ok(inset);
  const login = readFileSync(new URL('../js/ui/login.js', import.meta.url), 'utf8');
  // 卡、钮、输入框、六格，和包在别的东西里面的（外面那层让过了）
  const BOX = ['login', 'login-step', 'login-welcome', 'login-body', 'login-form', 'login-back', 'login-primary', 'login-secondary', 'login-input', 'login-input-invite', 'login-code', 'login-cells', 'login-cell', 'login-code-input', 'login-hint', 'login-label', 'login-link', 'login-resend-text', 'wl-badge', 'wl-name', 'wl-cta', 'wl-hero'];
  const used = [...new Set([...login.matchAll(/class: '([^']+)'/g)].flatMap((m) => m[1].split(' ')).filter((c) => /^(login|wl)(-|$)/.test(c)))].filter((c) => !/^wl-(stage|layer|card|amt|flow|tx)/.test(c));
  const ALSO = { 'login-link-lead': 'login-sub', 'login-link-note': 'login-field-hint', 'login-title-welcome': 'login-title' }; // 同一个元素还有另一个 class
  assert.ok(used.length >= 25, `${used.length}`);
  assert.deepEqual(used.filter((c) => !BOX.includes(c) && !inset.sels.includes(`.${ALSO[c] ?? c}`)), []);
  assert.deepEqual(inset.sels.filter((s) => !used.includes(s.slice(1))), []);
});
