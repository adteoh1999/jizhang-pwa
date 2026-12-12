// B 改版（2026-11-27）中性元件：分类图示单色线条（不要彩色圆圈）、iOS 原生分段控件、次要按钮。
// （统计分类条那条在改版 C Task 13 跟分类条一起删；百分比纯灰字的检查搬到 tests/stats-glass.test.js）
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';

const rules = (src = css) => [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
const bodyOf = (sel) => {
  const hit = rules().filter((r) => r.sel.split(',').map((s) => s.trim()).includes(sel));
  assert.ok(hit.length, `missing rule ${sel}`);
  return hit.map((r) => r.body).join('\n');
};

test('彩色分类系统拿掉：没有 [data-icon="…"] 配色规则，也没有 --cat-* token', () => {
  assert.ok(!/\[data-icon="/.test(css), '还有 [data-icon="…"] 配色规则');
  assert.ok(!/--cat-(bg|fg|ink)/.test(css), '还有 --cat-* token');
});

// 清单 icon-tiles.test.js:18「改」：--bar-from／--bar-to 在 Task 13（统计分类条换小圆环）拿掉；
// --btn2-bg／--btn2-edge 在 Task 14（首页「记一笔」改深色实心胶囊）拿掉，都从清单删
test('图示 token：--icon-ink、--icon-line、--seg-thumb、--accent-text 在三块都有；--btn2-bg、--btn2-edge 拿掉了', () => {
  for (const t of [light, mediaDark, attrDark]) {
    for (const n of ['--icon-ink', '--icon-line', '--seg-thumb', '--seg-shadow', '--accent-text']) assert.ok(t[n], `missing ${n}`);
    for (const gone of ['--btn2-bg', '--btn2-edge']) assert.ok(!(gone in t), `${gone} 要拿掉`);
  }
  assert.ok(!css.includes('--btn2-'), '没有地方再用 --btn2-*');
  assert.equal(light['--accent-text'], '#282828');   // 改版 C 新五色（设计 §4.2）
  assert.equal(attrDark['--accent-text'], '#E7FE54');
  assert.equal(light['--icon-ink'], '#282828');
});

test('基础分类图示（.home-row-icon）：12px 圆角、透明底、淡框、单色字形；账单列表 40px、记一笔 48px、欢迎页账单小卡改圆形（--icon-bg 底、--ink 字形、没有框）', () => {
  // 改版 C：账单列表（Task 9，设计 §5.3）、记一笔分类格（Task 14，设计 §5.8）、欢迎页账单小卡（Task 17，设计 §5.12）改圆形；分类管理页（Task 15）另由 .cat-row .home-row-icon 改圆形
  const list = bodyOf('.home-row .home-row-icon');
  assert.match(list, /border-radius:\s*50%/);
  assert.match(list, /background:\s*var\(--icon-bg\)/);
  assert.match(list, /box-shadow:\s*none/);
  assert.match(list, /color:\s*var\(--ink\)/);
  const box = bodyOf('.home-row-icon');
  assert.match(box, /border-radius:\s*12px/);
  assert.match(box, /background:\s*transparent/);
  assert.match(box, /box-shadow:\s*inset 0 0 0 1px var\(--icon-line\)/);
  assert.match(box, /color:\s*var\(--icon-ink\)/);
  // 记一笔分类格（样品 v3 .e-cat-ic）：只看基础规则（增加对比度时另外加框，那条在 Task 20）
  const tile = blockAfter(css, '\n.cat-tile-icon {');
  assert.match(tile, /width:\s*48px/);
  assert.match(tile, /height:\s*48px/);
  assert.match(tile, /border-radius:\s*50%/);
  assert.match(tile, /background:\s*var\(--icon-bg\)/);
  assert.match(tile, /color:\s*var\(--ink\)/);
  assert.ok(!/box-shadow|--icon-line/.test(tile), '记一笔的分类圆没有框');
  // 欢迎页账单小卡的分类圆（cfull .wl-tx-ic）：只看基础规则（档尾增加对比度那条另外加框，下面另一条测试锁）
  const wl = blockAfter(css, '\n.wl-tx-ic {');
  assert.match(wl, /border-radius:\s*50%/);
  assert.match(wl, /background:\s*var\(--icon-bg\)/);
  assert.match(wl, /box-shadow:\s*none/);
  assert.match(wl, /color:\s*var\(--ink\)/);
  assert.ok(!/--icon-line|--icon-ink/.test(wl), '欢迎页的分类圆不再用淡框、线条图示色');
  assert.match(bodyOf('.home-row .home-row-icon'), /width:\s*40px/);
});

test('已删除／未分类／新增格：灰实心底＋次要色字形（看得出来，不是 --ink-3）', () => {
  for (const sel of ['.home-row-icon.is-muted', '.cat-tile.is-deleted .cat-tile-icon']) {
    const b = bodyOf(sel);
    assert.match(b, /color:\s*var\(--ink-2\)/, sel);
    assert.match(b, /background:\s*var\(--fill\)/, sel);
  }
});

test('记一笔选中的分类：--sel-bg 圆、--sel-ink 字形、--sel-shadow 投影，没有外框圈', () => {
  // 改版 C（Task 14，设计 §5.8）：浅＝深底柠檬字形、深＝柠檬底深字形；投影照样品 v3，是往下的柔和阴影，不是一圈框
  const b = bodyOf('.cat-tile[aria-pressed="true"] .cat-tile-icon');
  assert.match(b, /background:\s*var\(--sel-bg\)/);
  assert.match(b, /color:\s*var\(--sel-ink\)/);
  assert.match(b, /box-shadow:\s*var\(--sel-shadow\)/);
  for (const t of [light, mediaDark, attrDark]) {
    assert.ok(t['--sel-shadow'], 'missing --sel-shadow');
    assert.ok(!/inset|(^|,)\s*0 0 0 /.test(t['--sel-shadow']), `投影不能是外框圈：${t['--sel-shadow']}`);
  }
  assert.ok(!/filter/.test(bodyOf('.cat-tile:not([aria-pressed="true"]):active .cat-tile-icon')), '按压不用 filter');
});

test('分段控件：iOS 原生（--seg-track 轨道＋白滑块），不再用深绿；高对比时加框', () => {
  const seg = blockAfter(css, '\n.segmented {');
  assert.match(seg, /background:\s*var\(--seg-track\)/);
  const thumb = blockAfter(css, '\n.segmented::before {');
  assert.match(thumb, /background:\s*var\(--seg-thumb\)/);
  assert.match(thumb, /box-shadow:\s*var\(--seg-shadow\)/);
  assert.match(bodyOf('.segment[aria-checked="true"]'), /color:\s*var\(--ink\)/);
  for (const r of rules().filter((x) => /segment/.test(x.sel))) assert.ok(!/var\(--btn-bg\)|var\(--btn-fg\)/.test(r.body), r.sel);
  const marker = '@media (prefers-contrast: more) {';
  let hc = '';
  for (let i = css.indexOf(marker); i >= 0; i = css.indexOf(marker, i + 1)) hc += blockAfter(css, marker, i) + '\n';
  assert.match(hc, /\.segmented::before \{[^}]*box-shadow:\s*inset 0 0 0 1px var\(--ink-2\)/);
});

test('首页「记一笔」：深色实心胶囊（--btn-bg 底、--btn-fg 字、--add-shadow 投影，高 54、圆角 27），「＋」用 --sel-ink', () => {
  // 改版 C（Task 14，设计 §5.5，样品 v3 .add）：浅＝深底米白字、柠檬「＋」；深＝柠檬底深字、深「＋」
  const add = blockAfter(css, '\n.home-add {');
  assert.match(add, /background:\s*var\(--btn-bg\)/);
  assert.match(add, /color:\s*var\(--btn-fg\)/);
  assert.match(add, /box-shadow:\s*var\(--add-shadow\)/);
  assert.match(add, /min-height:\s*54px/);
  assert.match(add, /border-radius:\s*27px/);
  assert.match(add, /font:\s*var\(--font-headline\)/);
  assert.match(bodyOf('.home-add svg'), /color:\s*var\(--sel-ink\)/);
});

test('「储存」用 --accent-text 字（浅色墨色、深色柠檬），且写在 :disabled 之前（同优先级，禁用时才会变灰）', () => {
  const bold = css.indexOf('\n.modal-sheet-action.is-bold {');
  const dis = css.indexOf('\n.modal-sheet-action:disabled {');
  assert.ok(bold >= 0 && dis >= 0, 'both rules exist');
  assert.ok(bold < dis, '.is-bold 要在 :disabled 之前');
  assert.match(bodyOf('.modal-sheet-action.is-bold'), /color:\s*var\(--accent-text\)/);
});

test('设置等分组卡：改版 C 没有淡框，用浮起卡的 --row-shadow（不另设 --group-edge）', () => {
  assert.match(blockAfter(css, '\n.inset-group {'), /box-shadow:\s*var\(--row-shadow\)/);
  assert.ok(!css.includes('--group-edge'));
});

// ---------- 最终审核修正（2026-11-27） ----------
const tokensOf = { light, dark: { ...light, ...attrDark } };
function col(theme, name, depth = 0) {
  const v = tokensOf[theme][name];
  assert.ok(v !== undefined && depth < 10, `token ${name} (${theme})`);
  const ref = v.match(/^var\((--[\w-]+)\)$/);
  if (ref) return col(theme, ref[1], depth + 1);
  let m = v.match(/^#([0-9a-f]{6})$/i);
  if (m) return { rgb: [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)), a: 1 };
  m = v.match(/^rgba?\(([^)]+)\)$/);
  assert.ok(m, `unparseable ${v}`);
  const p = m[1].split(',').map(parseFloat);
  return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 };
}
const mix = (bg, c) => bg.map((x, i) => c.rgb[i] * c.a + x * (1 - c.a));
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (x, y) => { const [a, b] = [lum(x), lum(y)]; return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };

// I-1：深色模式滑块要看得出来（iOS 原生深色滑块约 #636366）；浅色靠白滑块＋阴影，与 iOS 原生相当
for (const [theme, min] of [['light', 1.08], ['dark', 1.5]]) {
  for (const bg of ['--drawer', '--sky-top', '--sky-mid', '--sky-low', '--sky-bottom']) {
    test(`${theme} 分段控件滑块对「${bg}＋轨道」≥ ${min}（看得出选了哪个）`, () => {
      const track = mix(col(theme, bg).rgb, col(theme, '--seg-track'));
      const thumb = mix(track, col(theme, '--seg-thumb'));
      const r = ratio(thumb, track);
      assert.ok(r >= min, `${r.toFixed(2)} < ${min}`);
    });
  }
}

const posOf = (sel) => { const i = css.indexOf(`\n${sel} {`); assert.ok(i >= 0, `missing ${sel}`); return i; };

test('I-2：已删除的分类被选中（编辑旧记录）仍显示选中样式（--sel-bg 圆、--sel-ink 字形），规则在「已删除」之后', () => {
  const sel = '.cat-tile.is-deleted[aria-pressed="true"] .cat-tile-icon';
  const at = posOf(sel);
  assert.ok(at > css.indexOf('\n.cat-tile.is-deleted .cat-tile-icon'), '要写在 .is-deleted 规则之后');
  const b = blockAfter(css, `\n${sel} {`);
  assert.match(b, /background:\s*var\(--sel-bg\)/);
  assert.match(b, /color:\s*var\(--sel-ink\)/);
});

test('M-1：按压回馈只给没选中的格（选中格的字形 --sel-ink：浅色柠檬、深色墨色，不会被按下的 --press-bg 底吃掉）', () => {
  assert.ok(!css.includes('\n.cat-tile:active .cat-tile-icon {'), '旧的按压规则会盖掉选中的 --sel-bg 底（浅色墨色、深色柠檬）');
  assert.match(blockAfter(css, '\n.cat-tile:not([aria-pressed="true"]):active .cat-tile-icon {'), /background:\s*var\(--press-bg\)/);
  assert.match(blockAfter(css, '\n.cat-tile[aria-pressed="true"]:active .cat-tile-icon {'), /opacity:\s*0\.7/);
});

// M-2／M-3：高对比的加框规则必须排在被覆盖的基础规则之后（同优先级靠文件顺序）
// 改版 C Task 20-4 ④（测试清单 ⑨，用户 2026-12-05「照测试清单原本定的做」）：深绿卡那行改柠檬卡；选择器清单跟新元件——
// 20-2 加了实线边、这条原本没列的元件（柠檬卡家族另两张、账单卡、导航岛、对话框、底部选单、子页导航条下缘、空月份圆图示、
// 青色分类卡、统计小圆环中间的圆底、TNG 开关圆钮）逐字锁 20-2 的写法：规则刚好一条、值一字不差、排在基础规则之后。
test('M-2／M-3：增加对比度时，图示框、白面板、柠檬卡都加实线边，且规则排在基础规则之后', () => {
  const marker = '@media (prefers-contrast: more) {';
  const blocks = [];
  for (let i = css.indexOf(marker); i >= 0; i = css.indexOf(marker, i + 1)) blocks.push({ at: i, body: blockAfter(css, marker, i) });
  const find = (selRe, declRe) => blocks.find((b) => [...b.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .some((m) => selRe.test(m[1]) && declRe.test(m[2])));
  for (const [sel, base] of [['.wl-tx-ic', '\n.wl-tx-ic {'], ['.home-add', '\n.home-add {'], ['.trend-card', '\n.trend-card {'], ['.inset-group', '\n.inset-group {']]) {
    const esc = sel.replace(/[.]/g, '\\.');
    const b = find(new RegExp(`(^|,|\\s)${esc}(\\s|,|$)`), /0 0 0 1px var\(--ink-2\)/);
    assert.ok(b, `${sel} 高对比加框`);
    assert.ok(b.at > css.indexOf(base), `${sel} 的高对比规则要在基础规则之后`);
  }
  assert.ok(find(/\.home-card/, /0 0 0 1px var\(--card-ink-2\)/), '柠檬卡高对比加一圈');
  const NEW = [
    ['.stats-summary', '0 0 0 1px var(--card-ink-2)', '\n.stats-summary {'],
    ['.wl-card', '0 0 0 1px var(--card-ink-2)', '\n.wl-card {'],
    ['.home-row', '0 0 0 1px var(--ink-2)', '\n.home-row {'],
    ['.tabbar-cap', '0 0 0 1px var(--ink-2)', '\n.tabbar-cap {'],
    ['.tabbar-side', '0 0 0 1px var(--ink-2)', '\n.tabbar-side {'],
    ['.alert', '0 0 0 1px var(--ink-2)', '\n.alert {'],
    ['.sheet-group', '0 0 0 1px var(--ink-2)', '\n.sheet-group {'],
    ['.sheet-cancel', '0 0 0 1px var(--ink-2)', '\n.sheet-cancel {'],
    ['.nav-page-bar', 'inset 0 -1px 0 var(--ink-2)', '\n.nav-page-bar {'],
    ['.home-empty-icon', '0 0 0 1px var(--ink-2)', '\n.home-empty-icon {'],
    ['.stats-drawer', '0 0 0 1px var(--ink-2)', '\n.stats-drawer {'],
    ['.rg-stats:not(.is-muted) .rg-mid', '0 0 0 1px var(--ink-2)', '\n.rg-stats .rg-mid {'],
    ['.tng-switch::after', '0 0 0 1px var(--ink-2)', '\n.tng-switch::after {'],
  ];
  for (const [sel, value, base] of NEW) {
    const hits = blocks.flatMap((b) => [...b.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => m[1].split(',').map((s) => s.trim()).includes(sel) && /(?:^|;)\s*box-shadow\s*:/.test(m[2]))
      .map((m) => ({ at: b.at, value: m[2].match(/(?:^|;)\s*box-shadow\s*:\s*([^;]+);/)[1].trim() })));
    assert.equal(hits.length, 1, `${sel} 的高对比 box-shadow 规则要刚好一条（现在 ${hits.length} 条）`);
    assert.equal(hits[0].value, value, `${sel} 高对比实线边`);
    assert.ok(css.lastIndexOf(base) >= 0, `找不到基础规则 ${base.trim()}`);
    assert.ok(hits[0].at > css.lastIndexOf(base), `${sel} 的高对比规则要在基础规则之后`);
  }
});
