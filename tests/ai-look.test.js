// 「AI 记账」整页（v6.0）的样式：尺寸照设计档 sizes.json；不要卡（只动 transform、opacity，没有模糊）；减少动态、增加对比度。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';

const rule = (sel) => { const b = blockAfter(css, `\n${sel} {`); assert.ok(b, sel); return b; };
const RULES = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] })).filter((r) => /\.aip|\.is-full/.test(r.sel));
const at = (name) => { const i = css.indexOf(`@media (${name}) {`, css.indexOf('\n.aip {')); assert.ok(i > 0, name); let n = 0; for (let k = css.indexOf('{', i); k < css.length; k += 1) { if (css[k] === '{') n += 1; else if (css[k] === '}' && --n === 0) return css.slice(i, k); } return ''; };

test('整页：满宽满高、没有圆角、从 104% 滑上来 0.5 秒；后面那页不变暗', () => {
  const panel = rule('.overlay-modal.is-full .modal-sheet');
  for (const re of [/height:\s*100%;/, /max-width:\s*none;/, /border-radius:\s*0;/, /transform:\s*translateY\(104%\);/]) assert.match(panel, re);
  assert.match(rule('.overlay-modal.is-full .modal-sheet:not(.is-dragging)'), /transition:\s*transform 0\.5s var\(--ease-out\);/);
  assert.match(rule('.overlay.is-full'), /background:\s*none;/);
});

test('不要卡：整页和里面的东西只动 transform、opacity（输入条的框例外）；没有模糊', () => {
  assert.ok(RULES.length > 40, String(RULES.length));
  let n = 0;
  for (const { sel, body } of RULES) {
    assert.doesNotMatch(body, /filter\s*:/, sel);
    for (const m of body.matchAll(/transition:\s*([^;]+);/g)) for (const one of m[1].split(/,(?![^(]*\))/)) { n += 1; assert.match(one.trim(), /^(transform|opacity|none)\b/, `${sel}：${one}`); }
  }
  assert.ok(n > 8);
  const frames = [...css.matchAll(/@keyframes (aip-[\w-]+) /g)].map((m) => m[1]);
  assert.ok(frames.length >= 3);
  for (const f of frames) for (const m of blockAfter(css, `@keyframes ${f} `).matchAll(/([\w-]+)\s*:/g)) assert.match(m[1], /^(transform|opacity)$/, f);
});

test('颜色：浅色和两块深色都有同一组；整页最上缘接状态栏的颜色', () => {
  const keys = (t) => Object.keys(t).filter((k) => k.startsWith('--aip-')).sort();
  assert.ok(keys(light).length >= 20);
  assert.deepEqual([keys(mediaDark), keys(attrDark)], [keys(light), keys(light)]);
  for (const k of keys(light)) assert.equal(mediaDark[k], attrDark[k], k);
  assert.match(rule('.modal-sheet.is-ai'), /background:\s*linear-gradient\(180deg, var\(--sky-top\), transparent 40px\), var\(--aip-bg\);/);
});

test('讯息区自己捲、上下各 16 慢慢淡掉、内距 14 16 20；输入条固定在下面、跟着键盘', () => {
  const log = rule('.aip-log');
  for (const re of [/overflow-y:\s*auto;/, /overscroll-behavior:\s*contain;/, /padding:\s*14px 16px 20px;/, /scroll-padding:\s*16px 0 20px;/]) assert.match(log, re);
  for (const p of ['-webkit-mask-image', 'mask-image']) assert.match(log, new RegExp(`\\n\\s*${p}: linear-gradient\\(transparent, #000 16px, #000 calc\\(100% - 16px\\), transparent\\);`));
  assert.match(rule('.modal-sheet.is-ai .modal-sheet-body'), /overflow:\s*visible;/);
  assert.match(rule('.aip-amt'), /font:\s*600 min\(1rem, calc\(\(100vw - 110px\) \/ 9\.6\)\)\/1\.294/, '字最大：最长的金额也不凸出');
  assert.match(rule('.aip-head'), /font:\s*650 min\(1\.1765rem, 34px\)\/1\.3/);
  assert.match(rule('.overlay.is-full .modal-sheet-title'), /opacity:\s*0;/, '整页一建好就藏着：跟着后来才加的 is-ai，打开时会先亮再淡掉');
  assert.match(rule('.aip'), /padding-bottom:\s*max\(calc\(max\(var\(--keyboard, 0px\), var\(--keyboard-guess, 0px\)\) \+ 8px\), var\(--safe-bottom\), 16px\);/);
  assert.match(rule('.aip-bar'), /flex:\s*none;/);
});

test('输入条：字不小于 16（iPhone 才不会放大整页）、最多 3 行再多自己捲；量灰字的跟它同一种字', () => {
  assert.match(rule('.aip-input'), /font-size:\s*max\(16px, min\(1rem, 13vw\)\);/, '最窄＋字最大：旁边多了照片那颗，「zus 6.9」还放得进一行');
  assert.match(rule('.aip-input'), /max-height:\s*calc\(3 \* 1\.294em\);/);
  assert.match(rule('.aip-input'), /line-height:\s*1\.294;/);
  assert.match(rule('.aip-ruler'), /font-size:\s*max\(16px, min\(1rem, 13vw\)\);/);
});

test('字最大也放得下：大标题、日期、卡上的字、列、合计各自有上限', () => {
  for (const [sel, size] of [['.aip-h1', 'min(2rem, 12.5vw)/1.206'], ['.aip-day', 'min(0.8824rem, 5.5vw)/1.333'], ['.aip-hero-title', 'min(1.5882rem, 44px)/1.259'], ['.aip-hero-text', 'min(0.8824rem, 28px, 6.9vw)/1.533'], ['.aip-try', 'min(0.9412rem, 28px)/1.375'], ['.aip-total', 'min(0.9412rem, 30px)/1.25']]) assert.ok(rule(sel).includes(size), `${sel} ${size}`);
});

test('前后：圆扣在卡后面、手搭在卡前面；等答案的卡最矮 60', () => {
  const z = (sel) => Number(rule(sel).match(/z-index:\s*(\d+);/)?.[1]);
  assert.deepEqual(['.aip-seat', '.aip-card', '.aip-hero-card', '.aip-hand'].map(z), [1, 2, 2, 3]);
  assert.match(rule('.aip-card'), /min-height:\s*60px;/);
});

test('「想问 AI」那张卡和答案卡底下那行：放不下一行时各行差不多长，最后一行不会只剩一两个字', () => {
  for (const sel of ['.aip-ask-title', '.aip-ask-text', '.aip-tip', '.aip-fail']) assert.match(rule(sel), /text-wrap:\s*balance;/, sel);
  assert.match(rule('.aip-tip'), /font-size:\s*min\(1em, calc\(\(100vw - 72px\) \/ 7\.1\)\);/, '最窄＋字最大：「逗号后面空一格」7 个字放得进一行，不会只剩「一格」');
  assert.match(rule('.aip-bit'), /display:\s*inline-block;/, '一小句是一整块');
});

test('正在等他选要不要问 AI：前面几张「在记」的点停着，不会一直动', () => {
  assert.match(rule('.aip-log:has(.aip-ask) .aip-dots > i'), /animation-play-state:\s*paused;/);
});

test('按得到的至少 44', () => {
  for (const sel of ['.aip-undo', '.aip-back', '.aip-drop']) assert.match(rule(sel), /min-height:\s*var\(--hit\);/, sel);
  assert.match(rule('.aip-ask-two button'), /min-height:\s*46px;/);
  assert.match(rule('.aip-row'), /min-height:\s*62px;/);
  assert.match(rule('.aip-go'), /width:\s*56px;\s*height:\s*56px;/);
  assert.match(rule('.modal-sheet-action.is-icon'), /width:\s*var\(--hit\);\s*height:\s*var\(--hit\);/);
});

test('名字太长只缩名字，后面的日子不会被切掉', () => {
  assert.match(rule('.aip-sub'), /display:\s*flex;/);
  assert.match(rule('.aip-note'), /min-width:\s*0;[^}]*text-overflow:\s*ellipsis;/);
  assert.match(rule('.aip-when'), /flex:\s*none;/);
});

test('圆扣升起来的时间照 sizes.json：搬过去以后 80／280 毫秒开始（第一句、之后），手再晚；没升起来以前看不到', () => {
  assert.match(rule('.aip-turn'), /--d:\s*0\.04s;/);
  assert.match(rule('.aip-turn:first-child'), /--d:\s*0\.2s;/);
  const seat = rule('.aip-seat');
  assert.match(seat, /opacity:\s*0;/);
  assert.match(seat, /transform:\s*translateY\(66%\);/);
  assert.match(rule('.aip-seat.is-up'), /transition:\s*transform 0\.56s cubic-bezier\(0\.28, 1\.42, 0\.42, 1\) calc\(var\(--d\) \+ 80ms\), opacity 0s linear calc\(var\(--d\) \+ 80ms\);/);
  assert.match(rule('.aip-card'), /animation:\s*ai-pop 0\.4s [^;]*calc\(var\(--d\) \+ 0\.08s\) both;/);
});

test('减少动态：不滑、不跳、没有硬币，整页最多淡一下；增加对比度：卡、列、输入条、钮都有线', () => {
  const calm = at('prefers-reduced-motion: reduce');
  assert.match(calm, /\.aip, \.aip \*, \.aip \*::before, \.aip \*::after \{ animation: none !important; transition: none !important; \}/);
  assert.match(calm, /\.overlay\.is-full \.modal-sheet-title \{ transition: none; \}/);
  assert.match(css, /\n {2}\.overlay-modal\.is-full \.modal-sheet(?:, [^{]+)? \{[^}]*transform: none;[^}]*transition: none;/);
  const more = css.slice(css.lastIndexOf('@media (prefers-contrast: more) {'));
  const lines = [...more.matchAll(/^ {2}([^{}]+) \{ [^}]*box-shadow: (?:inset )?0 0 0 1px var\(--ink-2\);/gm)].flatMap((x) => x[1].split(', '));
  for (const sel of ['.aip-card', '.aip-in', '.aip-try', '.aip-bubble', '.aip-items', '.aip-undo', '.aip-ask-two button', '.aip-hero-card']) assert.ok(lines.includes(sel), sel);
});
