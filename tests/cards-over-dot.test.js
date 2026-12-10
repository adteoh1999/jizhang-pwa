// Task 17c-3（用户 2026-12-10「1. B，只换深色清单那颗点」）：卡包清单那列「已过期」小圆点
// 浅色照旧 --over-text；深色（系统深色＋没选浅色、手动选深色 data-theme="dark"）改 --red——
// --over-text #A11F33 压深色列底 --drawer #1B1C18 只有 2.25:1（非文字图形要 ≥ 3），--red 4.99。
// 做法：新 token --row-over-dot（浅 var(--over-text)、两块深色 var(--red)），规则 .card-row-status.is-over::before 只用它。
// 不写成「深色 @media 里另一条元件规则」：tests/theme-tokens.test.js「分深浅的规则只在 token 区与后备区」不准。
// 大卡的小圆点、--over-text／--red 本身的值、「已过 N 天」的字色、其他状态的圆点都不动（护栏那条，用变异确认）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, parse, contrast, stackBg } from './helpers/contrast.js';

const DOT = '.card-row-status.is-over::before';
const HERO_DOT = '.cards-hero-status.is-over::before';
// 三种情况各自看到的 token：浅色（也包括系统深色但手动选浅色：深色 @media 那块只选 :root:not([data-theme="light"])）、
// 系统深色＋没选浅色、手动选深色
const THEMES = [
  ['浅色', light],
  ['系统深色', { ...light, ...mediaDark }],
  ['手动选深色', { ...light, ...attrDark }],
];

// 选择器单独一条、写在行首，而且只有一条（同 cards-list.test.js 的 rule）
const decls = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+)(?:;|$)/g)].map((m) => [m[1], m[2].trim()]));
function rule(sel) {
  const marker = `\n${sel} {`;
  const i = css.indexOf(marker);
  assert.ok(i >= 0, `找不到规则 ${sel}`);
  assert.equal(css.indexOf(marker, i + 1), -1, `${sel} 的规则要刚好一条`);
  const a = css.indexOf('{', i);
  return { at: i, d: decls(css.slice(a + 1, css.indexOf('}', a))) };
}
// 所有最内层规则（@media 里的也算）
const allRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), parts: m[1].split(',').map((s) => s.trim()), body: m[2], at: m.index }));
// 位置 i 外面包了哪些区块（由外到内的选择器／@media 字串）
function where(i) {
  const stack = [];
  let from = 0;
  for (let k = 0; k < i; k++) {
    if (css[k] === '{') { stack.push(css.slice(from, k).trim()); from = k + 1; }
    else if (css[k] === '}') { stack.pop(); from = k + 1; }
  }
  return stack;
}
// 从 token 名一路跟着 var(--x) 往下找：{ names: 经过的 token 名, value: 最后的色号 }
function chain(t, name) {
  const names = [name];
  let v = t[name];
  for (;;) {
    assert.ok(v !== undefined, `${names.at(-1)} 没有宣告`);
    const m = v.match(/^var\((--[\w-]+)\)$/);
    if (!m) return { names, value: v };
    assert.ok(names.length < 10, `${name} 绕太多层`);
    names.push(m[1]);
    v = t[m[1]];
  }
}
const tokenOf = (value) => {
  const m = String(value).match(/^var\((--[\w-]+)\)$/);
  assert.ok(m, `要是单一个 var(--x)：${value}`);
  return m[1];
};

test('深色（系统深色＋没选浅色、手动选深色）：清单已过期小圆点＝--red（经 --row-over-dot）', () => {
  assert.equal(rule(DOT).d.background, 'var(--row-over-dot)', '清单已过期小圆点只用 --row-over-dot');
  for (const [name, t] of THEMES.slice(1)) {
    const c = chain(t, '--row-over-dot');
    assert.deepEqual(c.names, ['--row-over-dot', '--red'], `${name}：要走到 --red`);
    assert.equal(c.value, t['--red'], name);
  }
  assert.equal(mediaDark['--row-over-dot'], 'var(--red)');
  assert.equal(attrDark['--row-over-dot'], 'var(--red)');
});

test('浅色清单小圆点照旧 --over-text；系统深色但手动选浅色（data-theme="light"）也照旧：--row-over-dot 全档只在三块 token 区宣告', () => {
  const c = chain(light, '--row-over-dot');
  assert.deepEqual(c.names, ['--row-over-dot', '--over-text']);
  assert.equal(c.value, light['--over-text']);
  // 手动选浅色时深色两块都选不到（@media 那块是 :root:not([data-theme="light"])、另一块是 [data-theme="dark"]），只剩浅色 :root；
  // 别的地方（例如增加对比度的后备区）不准再宣告，不然会盖掉
  const got = [...css.matchAll(/--row-over-dot\s*:\s*([^;]+);/g)].map((m) => [where(m.index), m[1].trim()]);
  assert.deepEqual(got, [
    [[':root'], 'var(--over-text)'],
    [['@media (prefers-color-scheme: dark)', ':root:not([data-theme="light"])'], 'var(--red)'],
    [[':root[data-theme="dark"]'], 'var(--red)'],
  ]);
  // 规则写在最外层（不分深浅、增加对比度都吃同一条），而且没有别的规则再改这颗点的底色
  const hits = allRules.filter((r) => r.parts.includes(DOT));
  assert.deepEqual(hits.map((r) => [where(r.at), decls(r.body).background]), [[[], 'var(--row-over-dot)']]);
  // --row-over-dot 只给清单这颗点用（大卡不准用）
  assert.equal([...css.matchAll(/var\(\s*--row-over-dot\s*\)/g)].length, 1);
});

test('护栏：大卡小圆点浅深都照旧 --over-text；--over-text、--red 的值不动；「已过 N 天」字色、其他状态的圆点不动', () => {
  assert.equal(rule(HERO_DOT).d.background, 'var(--over-text)');
  assert.equal(allRules.filter((r) => r.parts.includes(HERO_DOT)).length, 1, '大卡小圆点只有一条规则');
  for (const [name, t] of THEMES) {
    assert.deepEqual(chain(t, '--over-text'), { names: ['--over-text'], value: '#A11F33' }, `${name} --over-text`);
  }
  assert.deepEqual(THEMES.map(([, t]) => t['--red']), ['rgb(255, 56, 60)', 'rgb(255, 66, 69)', 'rgb(255, 66, 69)']);
  // 「已过 N 天」的字：没有规则单独改已过期状态字的颜色（跟整列 --ink）
  for (const r of allRules.filter((x) => x.parts.some((p) => p.includes('.card-row-status.is-over') && !p.includes('::')))) {
    assert.ok(!('color' in decls(r.body)), `${r.sel} 不准改「已过 N 天」的字色`);
  }
  // 其他状态的圆点跟字同色
  assert.equal(rule('.card-row-status::before').d.background, 'currentColor');
});

test('对比度：清单已过期小圆点对列底（.card-row 的 background）——浅色、深色都 ≥ 3；增加对比度没有另外换列底或点', () => {
  const bg = tokenOf(rule('.card-row').d.background);
  for (const theme of ['light', 'dark']) {
    const r = contrast(color(theme, '--row-over-dot'), stackBg(theme, [bg]));
    assert.ok(r >= 3, `${theme}：${r.toFixed(2)}`);
  }
  // 系统深色那块也算一次（helpers 的 dark 是 [data-theme="dark"] 那块）
  const sys = THEMES[1][1];
  const rs = contrast(parse(chain(sys, '--row-over-dot').value), parse(chain(sys, bg).value).rgb);
  assert.ok(rs >= 3, `系统深色：${rs.toFixed(2)}`);
  // 增加对比度：.card-row 只换外圈（box-shadow），不换底色——全档只有最外层基础规则给 .card-row 底色；
  // 列底 token 也只在三块 token 区宣告（增加对比度的后备区没有换它）
  const withBg = allRules.filter((y) => y.parts.includes('.card-row') && Object.keys(decls(y.body)).some((k) => /^background(-color)?$/.test(k)));
  assert.deepEqual(withBg.map((y) => [where(y.at), decls(y.body).background]), [[[], `var(${bg})`]], '只有最外层基础规则给列底');
  const bgDecl = [...css.matchAll(new RegExp(`(?<![\\w-])${bg}\\s*:`, 'g'))].map((m) => where(m.index));
  assert.deepEqual(bgDecl, [[':root'], ['@media (prefers-color-scheme: dark)', ':root:not([data-theme="light"])'], [':root[data-theme="dark"]']], `${bg} 只在三块 token 区宣告`);
});
