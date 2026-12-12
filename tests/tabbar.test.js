import test from 'node:test';
import assert from 'node:assert/strict';
import { pillIndex } from '../js/ui/tabbar.js';
import { css, blockAfter, namesAndValues, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, contrast, stackBg, parse, over } from './helpers/contrast.js';

test('pillIndex returns tab position', () => {
  const tabs = [{ id: 'home' }, { id: 'stats' }, { id: 'settings' }];
  assert.equal(pillIndex(tabs, 'home'), 0);
  assert.equal(pillIndex(tabs, 'stats'), 1);
  assert.equal(pillIndex(tabs, 'settings'), 2);
  assert.equal(pillIndex(tabs, 'nope'), 0);
});

test('tabbar.js 用 tabIcon（线条／实心双版本），不再用单版 icon()', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../js/ui/tabbar.js', import.meta.url), 'utf8');
  const imp = src.indexOf("import { tabIcon } from './icons.js';");
  assert.ok(imp >= 0, 'import tabIcon');
  const call = src.indexOf('tabIcon(t.icon)');
  assert.ok(call >= 0, 'tabIcon(t.icon) 呼叫');
  assert.ok(!/\bicon\(t\.icon/.test(src), '不再呼叫 icon(t.icon, …)');
});

// ---- 改版 C 导航岛（Task 15，设计 §5.7；样子照样品 v3 .tabbar／.pill／.tab，token 值照 cfull.css:20-21、:48-49） ----
// 浅＝米白半透明岛、深色胶囊、柠檬图示与字；深＝深色岛、柠檬胶囊、深色图示与字。未选字 ink .72。
const TAB_TOKENS = {
  '--tab-island': ['rgba(250, 251, 245, 0.86)', 'rgba(34, 35, 31, 0.86)'],
  '--tab-pill': ['#282828', '#E7FE54'],
  '--tab-on': ['#E7FE54', '#282828'],
  '--tab-off': ['rgba(40, 40, 40, 0.72)', 'rgba(241, 243, 230, 0.72)'],
  '--tab-shadow': [
    'inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(40, 40, 40, 0.07), 0 6px 14px -6px rgba(60, 66, 20, 0.25), 0 22px 40px -18px rgba(60, 66, 20, 0.4)',
    'inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 0 0 1px rgba(241, 243, 230, 0.08), 0 20px 40px -18px rgba(0, 0, 0, 0.8)',
  ],
};
const allRules = () => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

test('导航岛 token 照 cfull：浅＝米白岛＋深色胶囊柠檬字、深＝深岛＋柠檬胶囊深字（三块都有、两块深色同值）', () => {
  for (const [n, [l, d]] of Object.entries(TAB_TOKENS)) {
    assert.deepEqual([light[n], mediaDark[n], attrDark[n]], [l, d, d], n);
  }
});

test('导航岛离底 14；页底留 120（岛高 62＋离底 14＋最后一张卡到岛上缘 44，样品 v3 .app／.tabbar）', () => {
  assert.match(css, /--tabbar-h:\s*62px;/);
  assert.match(css, /--tabbar-gap:\s*14px;/);
  assert.match(blockAfter(css, '\n.tabbar {'), /bottom:\s*calc\(var\(--tabbar-gap\) \+ var\(--safe-bottom\)\)/);
  assert.match(blockAfter(css, '\n.shell {'), /--shell-pad-bottom:\s*calc\(var\(--tabbar-total\) \+ 44px\);/);
});

test('导航字 600、15px、行高 12px（样图方向 C 选中格的字；固定字级，不跟 Dynamic Type 放大）', () => {
  const lab = blockAfter(css, '\n.tabbar-label {');
  assert.match(lab, /font-size:\s*15px;/);
  assert.match(lab, /font-weight:\s*600;/);
  assert.match(lab, /line-height:\s*12px;/);
});

test('胶囊没有投影（样品 .pill 没有；写死的白色上缘拿掉）', () => {
  const pills = allRules().filter((r) => /\.tabbar-pill\b/.test(r.sel));
  assert.ok(pills.length >= 1, '.tabbar-pill 规则');
  for (const r of pills) assert.ok(!/box-shadow/.test(r.body), `${r.sel} 不能有 box-shadow`);
});

test('选中的图示不放大（样品没有）；按下缩放维持 .88（设计 §5.7「照旧」）', () => {
  const sel = allRules().filter((r) => /\.tabbar-item\[aria-selected="true"\][^,]*\bsvg\b/.test(r.sel));
  for (const r of sel) assert.ok(!/transform/.test(r.body), `${r.sel} 不能再放大`);
  assert.match(blockAfter(css, '\n.tabbar-item:active svg {'), /transform:\s*scale\(0\.88\)/);
});

// 对比度：未选字 --tab-off 压在「岛底下最坏的底色＋半透明岛」上（设计 §5.7 审核 G6），浅深都 ≥4.5。
// 柠檬卡最亮处没有 token：#ECFF6E 叠白光 .45（.home-card／.stats-summary／.wl-card 的柠檬渐层右上白光）＝#F5FFAF
const LIME_TOP = '#F5FFAF';
const island = (theme) => color(theme, '--tab-island');
for (const theme of ['light', 'dark']) {
  for (const base of ['--aqua', '--btn-bg']) {
    test(`${theme} 导航未选字 --tab-off 压在「${base}＋岛」≥ 4.5（最坏情况）`, () => {
      const r = contrast(color(theme, '--tab-off'), stackBg(theme, [base, '--tab-island']));
      assert.ok(r >= 4.5, `${r.toFixed(2)} < 4.5`);
    });
  }
  test(`${theme} 导航未选字 --tab-off 压在「柠檬卡最亮处 ${LIME_TOP}＋岛」≥ 4.5（最坏情况）`, () => {
    const i = island(theme);
    const r = contrast(color(theme, '--tab-off'), over(parse(LIME_TOP).rgb, i.rgb, i.a));
    assert.ok(r >= 4.5, `${r.toFixed(2)} < 4.5`);
  });
}

// 增加对比度／降低透明度：岛换成不透明的后备色（Task 4：浅 #FAFBF5、深 #22231F），未选字压在上面也要 ≥4.5
function fallbackIsland() {
  const MARK = '@media (prefers-contrast: more), (prefers-reduced-transparency: reduce) {';
  let at = css.indexOf(MARK);
  while (at >= 0 && !/^\s*:root\s*\{/.test(blockAfter(css, MARK, at))) at = css.indexOf(MARK, at + 1);
  assert.ok(at >= 0, '找不到后备区');
  const fb = blockAfter(css, MARK, at);
  const sys = blockAfter(css, '@media (prefers-contrast: more) and (prefers-color-scheme: dark)');
  const v = {
    light: namesAndValues(blockAfter(fb, ':root {'))['--tab-island'],
    dark: namesAndValues(blockAfter(fb, ':root[data-theme="dark"] {'))['--tab-island'],
    sysDark: namesAndValues(blockAfter(sys, ':root:not([data-theme="light"])'))['--tab-island'],
  };
  assert.equal(v.sysDark, v.dark, '两块深色后备同值');
  return v;
}
for (const theme of ['light', 'dark']) {
  test(`${theme} 增加对比度／降低透明度：未选字 --tab-off 压在不透明后备岛上 ≥ 4.5`, () => {
    const fb = parse(fallbackIsland()[theme]);
    assert.equal(fb.a, 1, '后备岛不透明');
    const r = contrast(color(theme, '--tab-off'), fb.rgb);
    assert.ok(r >= 4.5, `${r.toFixed(2)} < 4.5`);
  });
}
