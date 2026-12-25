import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { css, blockAfter, namesAndValues, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { SPLASH_BAR } from '../js/appearance.js';

const root = new URL('../', import.meta.url);

test('dark tokens are defined identically in both dark blocks', () => {
  assert.ok(Object.keys(attrDark).length > 20);
  assert.deepEqual(mediaDark, attrDark);
});

test('every dark token also exists in the light :root', () => {
  for (const name of Object.keys(attrDark)) assert.ok(light[name] !== undefined, name);
});

test('every literal-colour light token also exists in both dark blocks', () => {
  for (const [name, val] of Object.entries(light)) {
    if (val.startsWith('var(')) continue;
    assert.ok(mediaDark[name] !== undefined, `media dark: ${name}`);
    assert.ok(attrDark[name] !== undefined, `attr dark: ${name}`);
  }
});

test('html rule has no background (body background must propagate under .sky)', () => {
  assert.ok(!/background/.test(blockAfter(css, '\nhtml {')));
  // body 底色＝天空顶端色：iOS 26 取样页面底色给状态栏上色，必须与天空顶端、theme-color 同色
  assert.match(blockAfter(css, '\nbody {'), /background:\s*var\(--sky-top\)/);
});

test('empty 44px nav-bar is gone (titles sit right under the status bar)', () => {
  assert.ok(!/\.nav-bar\b/.test(css));
  assert.ok(!/'nav-bar'/.test(readFileSync(new URL('js/app.js', root), 'utf8')));
});

// 整页晨雾：.sky、子页面、阻挡画面共用同一条规则（一条连续渐变，顶端 sky-top）
const MIST_RULE = '\n.sky,\n.nav-page,\n.overlay.overlay-blocking {';
const MIST_GRADIENT = 'linear-gradient(180deg, var(--sky-top) 0%, var(--sky-mid) 30%, var(--sky-low) 65%, var(--sky-bottom) 100%)';

test('status bar seam: every full-screen top layer has sky-top as background-color (iOS 26 samples it)', () => {
  const body = blockAfter(css, MIST_RULE);
  assert.match(body, /background-color:\s*var\(--sky-top\)/);
  assert.ok(body.includes(`background-image: ${MIST_GRADIENT};`), 'one continuous mist gradient');
  // 子页面与阻挡画面自己的规则不能再另设背景（否则会盖掉共用的渐变）
  assert.ok(!/background/.test(blockAfter(css, '\n.nav-page {')));
  assert.ok(!/background/.test(blockAfter(css, '\n.overlay-blocking {')));
});

test('mist background has no clouds or fade band (no blocks, no seams)', () => {
  assert.ok(!/\.sky::before/.test(css));
  assert.ok(!/radial-gradient/.test(blockAfter(css, '\n.sky {')));
  for (const gone of ['--cloud', '--cloud-soft', '--sky-hi', '--sky-tint', '--halo-opacity', '--halo-pink', '--halo-mint']) {
    assert.ok(!(gone in light), gone);
    assert.ok(!css.includes(`var(${gone})`), `still used: ${gone}`);
  }
});

const hexRgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16)).join(', ');

test('nav bar material and the opaque fallbacks equal sky-top', () => {
  assert.equal(light['--bar-material'], `rgba(${hexRgb(light['--sky-top'])}, 0.94)`);
  assert.equal(attrDark['--bar-material'], `rgba(${hexRgb(attrDark['--sky-top'])}, 0.94)`);
  const fallbacks = [...css.matchAll(/--bar-material: (#[0-9A-F]{6});/gi)].map((m) => m[1]);
  assert.deepEqual(fallbacks, [light['--sky-top'], attrDark['--sky-top'], attrDark['--sky-top']]);
});

// 改版 C 新五色（设计 §4.2，数值以 docs/redesign-c/full/cfull.css 为准）：[token, 浅色, 深色]
// 状态栏＝sky-top（浅 #F1F3E6、深 #121310）；深色两块相同由第一条测试负责
const SPEC_COLORS = [
  ['--sky-top', '#F1F3E6', '#121310'],
  ['--sky-mid', '#F1F3E6', '#121310'],
  ['--sky-low', '#EFF1E3', '#131411'],
  ['--sky-bottom', '#ECEFDF', '#141512'],
  ['--ink', '#282828', '#F1F3E6'],
  ['--ink-2', 'rgba(40, 40, 40, 0.72)', 'rgba(241, 243, 230, 0.72)'],
  ['--ink-3', 'rgba(40, 40, 40, 0.4)', 'rgba(241, 243, 230, 0.4)'],
  ['--drawer', '#FAFBF5', '#1B1C18'],
  ['--btn-bg', '#282828', '#E7FE54'],
  ['--btn-fg', '#FAFBF5', '#282828'],
  ['--accent-text', '#282828', '#E7FE54'],
  ['--income', '#4A6B00', '#C3DD6A'],
  ['--hairline', 'rgba(40, 40, 40, 0.08)', 'rgba(241, 243, 230, 0.08)'],
  ['--separator', 'rgba(40, 40, 40, 0.12)', 'rgba(241, 243, 230, 0.12)'],
  ['--toast-bg', '#282828', '#F1F3E6'],
  ['--bar-material', 'rgba(241, 243, 230, 0.94)', 'rgba(18, 19, 16, 0.94)'],
  ['--dim', 'rgba(28, 30, 18, 0.26)', 'rgba(0, 0, 0, 0.5)'],
];

test('spec colors are used verbatim', () => {
  assert.deepEqual(SPEC_COLORS.map(([n]) => [n, light[n], attrDark[n]]), SPEC_COLORS);
});

test('old names are kept as aliases of the new tokens', () => {
  assert.equal(light['--label'], 'var(--ink)');
  for (const gone of ['--accent', '--accent-tint', '--accent-sel', '--green', '--bg-grouped', '--sheet-bg', '--cell-bg']) assert.ok(!(gone in light), gone);
  assert.equal(light['--bg-grouped-secondary'], 'var(--drawer)');
});

test('no blue accent literal remains', () => {
  assert.ok(!/rgb\(0,\s*1[34]\d,\s*255\)/.test(css));
});

function blurSelectors(src) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of src.matchAll(re)) {
    if (/(^|[^-])backdrop-filter\s*:(?!\s*none;)/.test(m[2])) out.push(m[1].trim().split('\n').pop().trim());
  }
  return out;
}
test('backdrop-filter used exactly on the 5 allowed selectors', () => {
  assert.deepEqual(blurSelectors(css).sort(), ['.alert', '.nav-page-bar', '.sheet-group', '.tabbar-cap', '.tabbar-side']);
});

test('no forbidden perf patterns', () => {
  for (const bad of ['filter: blur', 'background-attachment: fixed', 'will-change']) {
    assert.ok(!css.replace(/backdrop-filter: [^;]*/g, '').includes(bad), bad);
  }
});

test('manifest and theme-color use the sky colors（manifest 的 background_color 是开场第一格的黑，2026-12-21）', () => {
  const man = JSON.parse(readFileSync(new URL('manifest.webmanifest', root), 'utf8'));
  assert.equal(man.background_color, SPLASH_BAR);   // 安卓的启动画面底色＝C 款开场第一格
  assert.equal(man.theme_color, light['--sky-top']);
  const html = readFileSync(new URL('index.html', root), 'utf8');
  assert.ok(html.includes(`<meta name="theme-color" content="${light['--sky-top']}" media="(prefers-color-scheme: light)">`));
  assert.ok(html.includes(`<meta name="theme-color" content="${attrDark['--sky-top']}" media="(prefers-color-scheme: dark)">`));
});

test('app.js prepends the .sky layer', () => {
  const js = readFileSync(new URL('js/app.js', root), 'utf8');
  assert.match(js, /document\.body\.prepend\(h\('div', \{ class: 'sky'/);
});

test('--spring：基础值是后备，@supports linear() 区块等于 motion.js 算出的字串；没有 --spring-sheet', async () => {
  const { SPRING, SPRING_FALLBACK } = await import('../js/ui/motion.js');
  const base = namesAndValues(blockAfter(css, ':root {', css.lastIndexOf(':root {', css.indexOf('--ease-out'))));
  assert.equal(base['--spring'], SPRING_FALLBACK);
  assert.ok(!css.includes('--spring-sheet'), '--spring-sheet 已删除');
  assert.equal(base['--sheet-in-dur'], '0.32s');
  assert.equal(base['--sheet-in-ease'], 'cubic-bezier(0.2, 0.8, 0.2, 1)');
  const sup = blockAfter(css, '@supports (transition-timing-function: linear(0, 1))');
  const v = namesAndValues(blockAfter(sup, ':root {'));
  assert.equal(v['--spring'], SPRING);
  assert.ok(css.indexOf('--ease-out') >= 0);
  assert.ok(css.indexOf('@supports (transition-timing-function: linear(0, 1))') > css.indexOf('--ease-out'),
    '@supports 要放在第一个 :root 之后');
});

test('JS 也不能用 will-change', () => {
  const dir = new URL('js/', root);
  const walk = (u) => readdirSync(u, { withFileTypes: true }).flatMap((d) => (d.isDirectory()
    ? walk(new URL(`${d.name}/`, u)) : d.name.endsWith('.js') ? [new URL(d.name, u)] : []));
  for (const f of walk(dir)) assert.ok(!/will-?change/i.test(readFileSync(f, 'utf8')), f.pathname);
});

test('标签栏胶囊 0.25s、图示 0.2s，回弹用 var(--spring)', () => {
  assert.match(blockAfter(css, '\n.tabbar-pill {'), /transition:\s*transform 0\.25s var\(--spring\)/);
  assert.match(blockAfter(css, '\n.tabbar-item svg {'), /transition:\s*transform 0\.2s var\(--spring\)/);
});

test('v2.3.1 时长：面板退场 0.25s、遮罩 0.2s、toast 0.2s、action sheet 0.25s、子页面 0.25s、列左滑 0.2s', () => {
  assert.match(blockAfter(css, '\n.modal-sheet {'), /transition:\s*transform 0\.25s var\(--ease-out\)/);
  assert.match(blockAfter(css, '\n.overlay {'), /transition:\s*opacity 0\.2s ease/);
  assert.match(blockAfter(css, '\n.toast {'), /transition:\s*opacity 0\.2s ease, transform 0\.2s var\(--ease-out\)/);
  assert.match(blockAfter(css, '\n.action-sheet {'), /transition:\s*transform 0\.25s var\(--ease-out\)/);
  assert.match(blockAfter(css, '\n.nav-page {'), /transition:\s*transform 0\.25s var\(--ease-out\)/);
  assert.match(css, /\.home-row-content\.is-animating \{ transition: transform 0\.2s var\(--ease-out\); \}/);
  assert.match(css, /\.home-row-delete\.is-animating \{ transition: width 0\.2s var\(--ease-out\); \}/);
  const sheet = readFileSync(new URL('js/ui/sheet.js', root), 'utf8');
  assert.match(sheet, /setTimeout\(endEntering, 450\)/);
  assert.match(sheet, /setTimeout\(remove, 350\)/);
});

test('数字滚轮：容器裁切、行高等于格高，非数字段保留空格', () => {
  const roll = blockAfter(css, '\n.roll {');
  assert.match(roll, /overflow-y:\s*clip/);   // 只裁上下
  assert.match(roll, /overflow-x:\s*visible/);
  assert.match(roll, /line-height:\s*var\(--roll-h\)/);
  assert.match(blockAfter(css, '\n.roll > span {'), /white-space:\s*pre/);
});

test('记一笔面板：进场用 --sheet-in-dur / --sheet-in-ease（只在 is-entering），减弱动态用同一个选择器关掉，不再有实色延伸', () => {
  const SEL = '.overlay-modal.is-visible .modal-sheet.is-entering {';
  assert.match(blockAfter(css, '\n' + SEL), /transition:\s*transform var\(--sheet-in-dur\) var\(--sheet-in-ease\)/);
  const rm = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\)/g)].map((m) => blockAfter(css, '@media (prefers-reduced-motion: reduce)', m.index));
  // 只看那条规则自己的 {…}（同一区块后面别的 transition: none 不算）
  const own = (b) => { const i = b.indexOf(SEL.slice(0, -2)); return b.slice(i, b.indexOf('}', i)); };
  assert.ok(rm.some((b) => b.includes(SEL.slice(0, -2)) && /transition:\s*none/.test(own(b))), '减弱动态要盖过进场规则');
  assert.ok(!/0 40px 0 0 var\(--drawer\)/.test(blockAfter(css, '\n.modal-sheet {')), '不回弹就不需要底部实色延伸');
});

test('sheet.js / entry-sheet.js：退场登记、分类轻弹；不再有储存变勾（v2.3.1）', () => {
  const sheet = readFileSync(new URL('js/ui/sheet.js', root), 'utf8');
  assert.match(sheet, /trackExit\(/);
  assert.match(sheet, /is-entering/);
  const entry = readFileSync(new URL('js/ui/entry-sheet.js', root), 'utf8');
  assert.match(entry, /scale\(0\.8\)/);
  assert.ok(!/icon\('check'/.test(entry), '不再有 ✓');
  assert.ok(!/showSaved\(/.test(entry), '不再有 showSaved');
  assert.ok(!/DUR\.check/.test(entry), '不再等 ✓');
  assert.ok(!/modal-sheet-check|modal-sheet-saved-text|is-saved/.test(css), '只为 ✓ 的 CSS 已删');
});

test('记一笔：存好马上关（中间不能等）', () => {
  const enterIdx = css.indexOf('\n.overlay-modal.is-visible .modal-sheet.is-entering {');
  const rmIdx = css.lastIndexOf('.overlay-modal.is-visible .modal-sheet.is-entering');
  assert.ok(enterIdx >= 0 && rmIdx > enterIdx + 1, '减弱动态规则要写在进场规则之后（且两条都存在）');
  const entry = readFileSync(new URL('js/ui/entry-sheet.js', root), 'utf8');
  const save = entry.slice(entry.indexOf('async function save('), entry.indexOf('async function confirmDelete('));
  // 存好就马上关：saveTransaction 之后、close() 之前不能再 await；is-saving 在 close 之前加上
  const iSave = save.indexOf('saveTransaction(');
  const iSaving = save.indexOf("classList.add('is-saving')");
  const iClose = save.indexOf('sheet.close()');
  assert.ok(iSave >= 0 && iSaving > iSave && iClose > iSaving, '顺序：存好 → is-saving → close');
  // 存好到关闭之间：不能 await，也不能用计时器 / then 延后关闭（注释里写到这些字会误报，改写时留意）
  const gap = save.slice(save.indexOf(';', iSave), iClose);
  assert.ok(!/await|setTimeout|requestAnimationFrame|\.then\(/.test(gap), '存好到关闭之间不能等');
  assert.equal(entry.split('popSelected(').length - 1, 2, 'popSelected 只有定义与一个呼叫点');
  assert.match(blockAfter(css, '\n.modal-sheet.is-saving .modal-sheet-body {'), /pointer-events:\s*none/);
  const sheet = readFileSync(new URL('js/ui/sheet.js', root), 'utf8');
  assert.ok(!/if \(reducedMotion\(\)\) release\(\)/.test(sheet), '减弱动态不能提早放行（焦点还原之前）');
  assert.ok(sheet.indexOf('overlay.remove(); release();') > 0);
});

test('切换分页：.screens 横向裁切；app.js 对新分页淡入滑动，切到统计页呼叫 enter()', () => {
  assert.match(blockAfter(css, '\n.screens {'), /overflow-x:\s*clip/);
  const app = readFileSync(new URL('js/app.js', root), 'utf8');
  assert.match(app, /translateX\(\$\{dir \* 8\}px\)/);
  assert.match(app, /duration: DUR\.tab, easing: EASE_OUT/);
  assert.match(app, /duration: DUR\.tab/);
  assert.match(app, /id: 'tab'/);
  assert.match(app, /stats\.enter\(\)/);
  const stats = readFileSync(new URL('js/ui/stats-view.js', root), 'utf8');
  assert.match(stats, /return \{ enter/);
});

test('切换分页：动画本身带 id、减弱动态或不支援 overflow clip 时只淡入；方向键按住不重复切', () => {
  const app = readFileSync(new URL('js/app.js', root), 'utf8');
  assert.match(app, /fade\(next, 'in', \{ id: 'tab' \}\)/);
  assert.match(app, /clipSupported\(\)/);
  assert.ok(!/matchMedia\('\(prefers-reduced-motion/.test(app), '统一用 reducedMotion()');
  const tabbar = readFileSync(new URL('js/ui/tabbar.js', root), 'utf8');
  assert.match(tabbar, /e\.repeat/);
});

test('entry-sheet：新增与编辑都标记「本机刚存」，没存成就清掉', () => {
  const entry = readFileSync(new URL('js/ui/entry-sheet.js', root), 'utf8');
  const save = entry.slice(entry.indexOf('async function save('), entry.indexOf('async function confirmDelete('));
  const iMark = save.indexOf('markSaved(id, !tx)');
  const iSave = save.indexOf('saveTransaction(');
  assert.ok(iMark >= 0 && iSave > iMark, '储存前标记（新增与编辑都标）');
  const iCatch = save.indexOf('catch (e)');
  assert.ok(iCatch > iSave && save.indexOf('unmarkSaved(id)', iCatch) > iCatch, '没存成要清掉');
});

// ---- T1 墨绿小岛导航栏（B 改版 2026-11-27） ----
const tabRules = () => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] })).filter((r) => /\.tab(bar|-ic)/.test(r.sel));

test('导航：胶囊＋个人圆钮整组置中（宽＝胶囊＋间距＋圆钮）、离底部避开安全区；胶囊与圆钮都是米白半透明底（深色模式深底）＋原本的模糊、深色底色胶囊（深色模式柠檬）', () => {
  const bar = blockAfter(css, '\n.tabbar {');
  assert.match(bar, /margin-inline:\s*auto/);
  assert.match(bar, /width:\s*calc\(var\(--tab-cap-w\) \+ var\(--tab-side-gap\) \+ var\(--tabbar-h\)\)/);
  assert.match(bar, /bottom:\s*calc\(var\(--tabbar-gap\) \+ var\(--safe-bottom\)\)/);
  for (const glass of ['\n.tabbar-cap {', '\n.tabbar-side {']) assert.match(blockAfter(css, glass), /background:\s*var\(--tab-island\)/, glass);
  for (const glass of ['\n.tabbar-cap {', '\n.tabbar-side {']) assert.match(blockAfter(css, glass), /backdrop-filter:\s*saturate\(180%\) blur\(20px\)/, glass);
  assert.match(blockAfter(css, '\n.tabbar-pill {'), /background:\s*var\(--tab-pill\)/);
  assert.match(css, /--tabbar-h:\s*62px/);
  for (const t of [light, mediaDark, attrDark]) {
    for (const n of ['--tab-island', '--tab-pill', '--tab-on', '--tab-off', '--tab-shadow']) assert.ok(t[n], `missing ${n}`);
    assert.ok(!('--tab-glass' in t), '--tab-glass 拿掉');
  }
  assert.ok(!css.includes('--tab-glass'));
});

test('导航岛字色：选中 --tab-on、未选 --tab-off；焦点框跟字同色，在岛上与胶囊上都看得见', () => {
  assert.match(blockAfter(css, '\n.tabbar-item {'), /color:\s*var\(--tab-off\)/);
  const body = (sel) => tabRules().filter((r) => r.sel === sel).map((r) => r.body).join('\n');
  assert.match(body('.tabbar-item[aria-selected="true"]'), /color:\s*var\(--tab-on\)/);
  assert.match(body('.tabbar-item:focus-visible'), /outline-color:\s*var\(--tab-off\)/);
  assert.match(body('.tabbar-item[aria-selected="true"]:focus-visible'), /outline-color:\s*var\(--tab-on\)/);
});

test('导航图示：线条／实心只切 opacity；没有 CSS stroke-width 盖掉 SVG 的 1.8；减弱动态一起关', () => {
  for (const r of tabRules()) assert.ok(!/stroke-width/.test(r.body), `${r.sel} 不能设 stroke-width`);
  const solid = tabRules().find((r) => r.sel === '.tab-ic-solid');
  assert.ok(solid, '.tab-ic-solid');
  assert.match(solid.body, /opacity:\s*0/);
  const groups = tabRules().find((r) => r.sel.includes('.tab-ic-line') && /transition/.test(r.body));
  assert.ok(groups, 'tab-ic transition');
  assert.match(groups.body, /transition:\s*opacity 0\.18s ease/);
  assert.ok(!/transform/.test(groups.body.match(/transition:[^;]*/)[0]), '图示切换只动 opacity');
  const on = tabRules().filter((r) => r.sel.startsWith('.tabbar-item[aria-selected="true"] .tab-ic'));
  assert.ok(on.some((r) => /\.tab-ic-line/.test(r.sel) && /opacity:\s*0/.test(r.body)), '选中时线条版藏');
  assert.ok(on.some((r) => /\.tab-ic-solid/.test(r.sel) && /opacity:\s*1/.test(r.body)), '选中时实心版出');
  const rm = blockAfter(css, '@media (prefers-reduced-motion: reduce) {', css.indexOf('\n.tabbar-pill {'));
  assert.match(rm, /\.tab-ic-line/);
  assert.match(rm, /\.tab-ic-solid/);
});

// ---- 改版 C：浅深规则（设计 §4.1、§4.3） ----
// 顶层区块（规则或 @media）：start..end 含选择器，body 是大括号里面
function topLevelBlocks(src) {
  const out = [];
  let depth = 0, from = 0, open = -1;
  for (let k = 0; k < src.length; k++) {
    const ch = src[k];
    if (ch === '{') { if (depth++ === 0) open = k; }
    else if (ch === '}') {
      if (--depth === 0) { out.push({ start: from, end: k + 1, prelude: src.slice(from, open).trim(), body: src.slice(open + 1, k) }); from = k + 1; }
    } else if (ch === ';' && depth === 0) from = k + 1;
  }
  return out;
}
const ROOT_SEL = /^:root(:not\(\[data-theme="light"\]\)|\[data-theme="dark"\])?$/;
const onlyDecls = (body) => body.split(';').map((d) => d.trim()).filter(Boolean).every((d) => /^(--[\w-]+|color-scheme)\s*:/.test(d));
// @media 里只有 :root 系列选择器、只宣告 token（没有元件规则）→ 回传 [{ sel, vals }]；不是就回 null
function rootTokenRules(body) {
  const rules = [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  if (!rules.length || body.replace(/[^{}]+\{[^{}]*\}/g, '').trim()) return null;
  const out = rules.map((m) => ({ sel: m[1].trim(), body: m[2] }));
  return out.every((r) => ROOT_SEL.test(r.sel) && onlyDecls(r.body)) ? out.map((r) => ({ sel: r.sel, vals: namesAndValues(r.body) })) : null;
}
// 增加对比度／降低透明度的后备区：顶层 @media（prefers-contrast／prefers-reduced-transparency），里面只换 :root 的 token
const fallbackBlocks = () => topLevelBlocks(css)
  .filter((b) => /^@media\b/.test(b.prelude) && /prefers-contrast|prefers-reduced-transparency/.test(b.prelude) && rootTokenRules(b.body));

test('增加对比度／降低透明度：四个材质改不透明', () => {
  // 设计 §4.3：导航岛、子页导航条（＝sky-top，状态栏规则）、对话框、底部选单；--glass 用 --drawer 的不透明值（主控裁定）
  const NAMES = ['--glass', '--tab-island', '--bar-material', '--alert-material', '--sheet-material'];
  const LIGHT = { '--glass': '#FAFBF5', '--tab-island': '#FAFBF5', '--bar-material': '#F1F3E6', '--alert-material': '#FAFBF5', '--sheet-material': '#FAFBF5' };
  const DARK = { '--glass': '#1B1C18', '--tab-island': '#22231F', '--bar-material': '#121310', '--alert-material': '#262722', '--sheet-material': '#262722' };
  const blocks = fallbackBlocks();
  const got = blocks.flatMap((b) => rootTokenRules(b.body).map(({ sel, vals }) => [
    /prefers-color-scheme:\s*dark/.test(b.prelude) ? '系统深色' : '不分深浅', sel,
    Object.fromEntries(NAMES.map((n) => [n, vals[n]])),
  ]));
  assert.deepEqual(got, [
    ['不分深浅', ':root', LIGHT],
    ['不分深浅', ':root[data-theme="dark"]', DARK],
    ['系统深色', ':root:not([data-theme="light"])', DARK],
  ]);
  // 只换底色：不写 backdrop-filter（写 none 也会被「模糊刚好 4 处」那条算进去）
  for (const b of blocks) assert.ok(!/backdrop-filter/.test(b.body), b.prelude);
});

test('分深浅的规则（prefers-color-scheme: dark／light、light-dark()、[data-theme]）只在 token 区与后备区', () => {
  // 设计 §4.1：浅深不同一律走 token。Telegram 用 data-theme 决定深浅，元件规则写进 @media dark 会在 Telegram 主题跟系统不同时用错颜色
  const blocks = topLevelBlocks(css);
  const i = blocks.findIndex((b) => b.prelude === ':root');
  assert.ok(i >= 0, '找不到浅色 token 区 :root');
  // token 区＝浅色 :root、@media (prefers-color-scheme: dark)、:root[data-theme="dark"] 三块相连，都只宣告 token
  assert.deepEqual(blocks.slice(i, i + 3).map((b) => b.prelude), [':root', '@media (prefers-color-scheme: dark)', ':root[data-theme="dark"]']);
  assert.ok(onlyDecls(blocks[i].body) && onlyDecls(blocks[i + 2].body) && rootTokenRules(blocks[i + 1].body), 'token 区只能宣告 token');
  const allowed = [[blocks[i].start, blocks[i + 2].end], ...fallbackBlocks().map((b) => [b.start, b.end])];
  // 浅色那边的写法也一样（Task 4 审核 Minor 1，Task 20-1 补）：prefers-color-scheme: light、light-dark(…)、[data-theme="light"] 只准在同一组范围
  const hits = [...css.matchAll(/prefers-color-scheme:\s*(?:dark|light)|light-dark\(|\[data-theme=["']?(?:dark|light)["']?\]/g)];
  assert.ok(hits.length >= 2, '至少 token 区那两处');
  const outside = hits.filter((m) => !allowed.some(([s, e]) => m.index >= s && m.index < e))
    .map((m) => css.slice(Math.max(0, m.index - 40), m.index + 60).replace(/\s+/g, ' '));
  assert.deepEqual(outside, []);
});

// cmp7 第 49 项：提示条与面积图泡泡的字色照改版定稿（cfull.css 的 --toast-fg；样品 v3 泡泡的 --toast-ink 同值），底色不变
test('--toast-fg 照定稿：浅 #FAFBF5、深 #282828（三块都有、两块深色同值）；--toast-bg 照旧', () => {
  assert.deepEqual([light['--toast-fg'], mediaDark['--toast-fg'], attrDark['--toast-fg']], ['#FAFBF5', '#282828', '#282828']);
  assert.deepEqual([light['--toast-bg'], mediaDark['--toast-bg'], attrDark['--toast-bg']], ['#282828', '#F1F3E6', '#F1F3E6']);
});
