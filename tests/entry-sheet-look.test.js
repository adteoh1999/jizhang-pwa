// 改版 C Task 14（设计 §5.5、§5.8）：记一笔面板与首页「记一笔」按钮的外观。
// 面板外框、卡片、分类格、分段控件、日期备注列是四个面板（记一笔、关键词、分类、邀请码）共用的元件，
// 统计页的支出／收入也用同一个分段控件；数值照样品 v3（docs/redesign-c/proto/c-sample-v3.html）与 Task 14 主控裁定。
// 浅深差异只走 token（设计 §4.1）。改了外观的旧测试在 tests/icon-tiles.test.js（清单准改的那几条）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, contrast, stackBg } from './helpers/contrast.js';

// ---------- 小工具 ----------
/** 所有「最内层」规则：{ sel, body }（@media 里的规则也抓得到）。 */
const rules = (src = css) => [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
const selList = (sel) => sel.split(',').map((s) => s.trim());

// ---------- 分类格（设计 §5.8，样品 v3 .e-cat-ic）：48px 圆形；选中＝--sel-bg 圆＋--sel-ink 字形＋一点投影 ----------
test('选中色 token：--sel-bg／--sel-ink 浅 #282828／#E7FE54、深 #E7FE54／#282828（三块都有）', () => {
  assert.deepEqual([light['--sel-bg'], light['--sel-ink']], ['#282828', '#E7FE54']);
  for (const t of [mediaDark, attrDark]) assert.deepEqual([t['--sel-bg'], t['--sel-ink']], ['#E7FE54', '#282828']);
});

test('选中分类的投影 --sel-shadow 照样品（0 8px 14px -8px rgba(40, 40, 30, 0.6)），浅深同值、三块都有', () => {
  for (const t of [light, mediaDark, attrDark]) assert.equal(t['--sel-shadow'], '0 8px 14px -8px rgba(40, 40, 30, 0.6)');
});

test('分类圆标没有颜色过渡（样品 .e-cat-ic 没有），减少动态效果那条也不再列它', () => {
  const hits = rules().filter((r) => selList(r.sel).some((s) => /\.cat-tile-icon$/.test(s)));
  assert.ok(hits.length >= 3, '找得到分类圆标的规则');
  for (const r of hits) assert.ok(!/transition/.test(r.body), `${r.sel} 不能有 transition`);
});

// ---------- 首页「记一笔」（设计 §5.5，样品 v3 .add）：深色实心胶囊，浅深只靠 token ----------
test('「记一笔」的投影 --add-shadow 照样品（上缘亮边＋往下的柔和阴影），浅深同值、三块都有', () => {
  const want = 'inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 14px 26px -14px rgba(40, 40, 30, 0.6)';
  for (const t of [light, mediaDark, attrDark]) assert.equal(t['--add-shadow'], want);
});

test('首页「记一笔」浅深只靠 token：规则里没有色号，也没有深色专用的 @media／[data-theme] 规则', () => {
  const hits = rules().filter((r) => /\.home-add\b/.test(r.sel));
  assert.ok(hits.length >= 3, '找得到「记一笔」的规则');
  for (const r of hits) assert.ok(!/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(r.body), `${r.sel} 规则里不能写色号：${r.body.trim()}`);
  for (const m of css.matchAll(/@media[^{]*prefers-color-scheme[^{]*\{/g)) {
    assert.ok(!blockAfter(css, m[0], m.index).includes('.home-add'), `深色 @media 里有 .home-add：${m[0]}`);
  }
  assert.ok(!rules().some((r) => /\.home-add\b/.test(r.sel) && /data-theme/.test(r.sel)), '[data-theme] 选择器里有 .home-add');
});

// ---------- 分段控件（设计 §5.8，样品 v3 .seg）：淡轨道＋米白滑块，圆角 14／10；统计页、记一笔、关键词、分类、邀请码共用 ----------
test('分段控件：轨道圆角 14、滑块 10、按钮（焦点框的形状）10；高度照旧 44（cmp7 第 19a 项有意不同）', () => {
  const seg = blockAfter(css, '\n.segmented {');
  assert.match(seg, /border-radius:\s*14px/);
  assert.match(seg, /min-height:\s*var\(--hit\)/);
  assert.match(blockAfter(css, '\n.segmented::before {'), /border-radius:\s*10px/);
  assert.match(blockAfter(css, '\n.segment {'), /border-radius:\s*10px/);
});

test('分段控件字色：没选的 --ink-2-fill（压在灰轨道上）、选中的 --ink；字色过渡照留，减少动态效果时关掉', () => {
  const b = blockAfter(css, '\n.segment {');
  assert.match(b, /color:\s*var\(--ink-2-fill\)/);
  assert.match(b, /transition:\s*color 0\.2s ease/);
  assert.match(blockAfter(css, '\n.segment[aria-checked="true"] {'), /color:\s*var\(--ink\)/);
  const rm = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{/g)].map((m) => blockAfter(css, m[0], m.index)).join('\n');
  assert.match(rm, /\.segment \{ transition: none; \}/);
});

test('分段控件 token 照样品：轨道浅 rgba(40, 40, 40, 0.07)／深 rgba(241, 243, 230, 0.08)；滑块浅 #FAFBF5／深 #4D4F46（主控裁定）；滑块投影浅照样品、深照旧', () => {
  assert.equal(light['--seg-track'], 'rgba(40, 40, 40, 0.07)');
  assert.equal(light['--seg-thumb'], '#FAFBF5');
  assert.equal(light['--seg-shadow'], '0 1px 2px rgba(40, 40, 30, 0.08), 0 3px 10px rgba(40, 40, 30, 0.08)');
  for (const t of [mediaDark, attrDark]) {
    assert.equal(t['--seg-track'], 'rgba(241, 243, 230, 0.08)');
    assert.equal(t['--seg-thumb'], '#4D4F46');   // 样品 #2B2C27 过不了 icon-tiles 深色门槛 1.5（只有 1.017），同色调放大到 1.66
    assert.equal(t['--seg-shadow'], '0 1px 2px rgba(0, 0, 0, 0.4)');
  }
});

for (const theme of ['light', 'dark']) {
  test(`${theme} 分段控件没选的字 --ink-2 压在「页面底＋轨道」≥ 4.5（晨雾四个色都要过）`, () => {
    for (const sky of ['--sky-top', '--sky-mid', '--sky-low', '--sky-bottom']) {
      const r = contrast(color(theme, '--ink-2'), stackBg(theme, [sky, '--seg-track']));
      assert.ok(r >= 4.5, `${sky}：${r.toFixed(2)} < 4.5`);
    }
  });
}

// ---------- 面板外框（设计 §5.8，样品 v3 .sheet）：四个面板共用；高度、宽度、拖拉、键盘避让都不动（主控裁定第 2 条） ----------
test('面板外框：--sky-top 底、上圆角 32、往上的柔和投影（样品 .sheet）；高度、最大宽度照旧', () => {
  const sheet = blockAfter(css, '\n.modal-sheet {');
  assert.match(sheet, /background:\s*var\(--sky-top\)/);
  assert.match(sheet, /border-radius:\s*32px 32px 0 0/);
  assert.match(sheet, /box-shadow:\s*0 -10px 40px -10px rgba\(28, 30, 18, 0\.35\)/);
  assert.match(sheet, /height:\s*calc\(100% - var\(--safe-top\) - 10px\)/);
  assert.match(sheet, /max-width:\s*600px/);
});

test('把手 36×5、圆角 3、离面板上缘 6、--grabber（浅 rgba(40, 40, 40, 0.22)、深 rgba(241, 243, 230, 0.25)）', () => {
  const g = blockAfter(css, '\n.modal-sheet-grabber {');
  assert.match(g, /width:\s*36px/);
  assert.match(g, /height:\s*5px/);
  assert.match(g, /border-radius:\s*3px/);
  assert.match(g, /background:\s*var\(--grabber\)/);
  assert.match(blockAfter(css, '\n.modal-sheet-header {'), /padding:\s*6px calc\(var\(--safe-right\)\) 0 calc\(var\(--safe-left\)\)/);
  assert.equal(light['--grabber'], 'rgba(40, 40, 40, 0.22)');
  for (const t of [mediaDark, attrDark]) assert.equal(t['--grabber'], 'rgba(241, 243, 230, 0.25)');
});

test('标题列高 50、左右内距 6；「取消」「储存」左右内距 12、圆角 12、「取消」--ink（样品 .sheet-bar／.sheet-btn）；子页面导航条 --navbar-h 照旧 44', () => {
  const bar = blockAfter(css, '\n.modal-sheet-bar {');
  assert.match(bar, /min-height:\s*50px/);
  assert.match(bar, /padding:\s*0 6px/);
  const act = blockAfter(css, '\n.modal-sheet-action {');
  assert.match(act, /min-height:\s*var\(--hit\)/);
  assert.match(act, /padding:\s*0 12px/);
  assert.match(act, /border-radius:\s*12px/);
  assert.match(act, /color:\s*var\(--ink\)/);
  assert.match(css, /--navbar-h:\s*44px/);
});

test('「储存」字重 700（设计写「粗体」）、--accent-text', () => {
  const save = blockAfter(css, '\n.modal-sheet-action.is-bold {');
  assert.match(save, /font-weight:\s*700/);
  assert.match(save, /color:\s*var\(--accent-text\)/);
});

test('面板内容（样品 .sheet-body）：上距 2、左右 16（加安全区）、下距照旧含 --keyboard；块跟块 16（v5.4）；面板里的分段控件不另加上下距', () => {
  assert.match(blockAfter(css, '\n.modal-sheet-body {'),
    /padding:\s*2px calc\(var\(--margin\) \+ var\(--safe-right\)\) calc\(var\(--safe-bottom\) \+ 24px \+ var\(--keyboard, 0px\)\) calc\(var\(--margin\) \+ var\(--safe-left\)\)/);
  const entry = blockAfter(css, '\n.entry {');
  assert.match(entry, /gap:\s*16px/);
  assert.ok(!/padding/.test(entry), '.entry 不另加上距');
  assert.match(blockAfter(css, '\n.modal-sheet-body .segmented {'), /margin:\s*0/);
});

for (const theme of ['light', 'dark']) {
  test(`${theme} 「删除这笔」与验证错误的红字 --red-text 压在新面板底 --sky-top ≥ 4.5`, () => {
    const r = contrast(color(theme, '--red-text'), stackBg(theme, ['--sky-top']));
    assert.ok(r >= 4.5, `${r.toFixed(2)} < 4.5`);
  });
}

// ---------- 卡片（设计 §5.8，样品 v3 .e-card／.e-amt／.e-label）：金额、分类、日期＋备注都是米白浮起卡 ----------
test('记一笔的卡片：米白浮起卡（--drawer、圆角 22、--row-shadow）；分类卡不再另设透明底', () => {
  const card = blockAfter(css, '\n.entry-card {');
  assert.match(card, /border-radius:\s*22px/);
  assert.match(card, /background:\s*var\(--drawer\)/);
  assert.match(card, /box-shadow:\s*var\(--row-shadow\)/);
  for (const r of rules()) {
    if (!selList(r.sel).some((s) => s.includes('.entry-card') && s.includes('.cat-card'))) continue;
    assert.ok(!/background|box-shadow/.test(r.body), `${r.sel} 不能另设底色或阴影`);
  }
});

test('金额卡（样品 .e-amt）：最小高 76、RM 看起来离左 16、米白浮起卡；RM 用 title3（600 20/25）--ink-2；数字字重 500、字距 -0.02em、字级照旧', () => {
  const row = blockAfter(css, '\n.entry-amount-row {');
  assert.match(row, /min-height:\s*76px/);
  assert.match(row, /padding:\s*13px 16px 15px 15px/);
  assert.match(row, /border-radius:\s*22px/);
  assert.match(row, /background:\s*var\(--drawer\)/);
  assert.match(row, /box-shadow:\s*var\(--row-shadow\)/);
  const pre = blockAfter(css, '\n.entry-amount-prefix {');
  assert.match(pre, /font:\s*var\(--font-title3\)/);
  assert.match(pre, /color:\s*var\(--ink-2\)/);
  const input = blockAfter(css, '\n.entry-amount-input {');
  assert.match(input, /font-weight:\s*500/);
  assert.match(input, /letter-spacing:\s*-0\.02em/);
  assert.match(input, /font-size:\s*min\(calc\(1rem \* 2\.6\), 64px\)/);
});

test('金额错误：红框跟 --row-shadow 叠在一起（浮起阴影不被盖掉）', () => {
  assert.match(blockAfter(css, '\n.entry-amount.has-error .entry-amount-row {'), /box-shadow:\s*inset 0 0 0 1px var\(--red\),\s*var\(--row-shadow\)/);
});

test('区段标题：footnote 13/18、--ink-2，页边 20、看起来离上一块 24、离下面的卡 8；面板最上面那个上面不多加', () => {
  const lab = blockAfter(css, '\n.entry-section-label {');
  assert.match(lab, /font:\s*var\(--font-footnote\)/);
  assert.match(lab, /color:\s*var\(--ink-2\)/);
  assert.match(lab, /padding:\s*4\.5px 4px 5\.5px/);
  assert.match(blockAfter(css, '\n.entry > .entry-section:first-child > .entry-section-label {'), /padding-top:\s*0/);
});

test('增加对比度：分类卡现在也是卡片，跟其他卡一起加实线边（不再排除 .cat-card）', () => {
  const marker = '@media (prefers-contrast: more) {';
  let hc = '';
  for (let i = css.indexOf(marker); i >= 0; i = css.indexOf(marker, i + 1)) hc += blockAfter(css, marker, i) + '\n';
  const r = rules(hc).find((x) => selList(x.sel).includes('.entry-card'));
  assert.ok(r, '.entry-card 要在增加对比度的加框规则里');
  assert.match(r.body, /border:\s*1px solid var\(--ink-2\)/);
  assert.ok(!hc.includes(':not(.cat-card)'), '不再排除分类卡');
});

// ---------- 日期、备注列（设计 §5.8，样品 v3 .e-row／.e-date）：日期是灰胶囊（用户 2026-12-02 真机选定） ----------
test('日期、备注列（样品 .e-row）：列高 52、标签 --font-body（17/22）、备注上下内距 15', () => {
  assert.match(blockAfter(css, '\n.entry-row {'), /min-height:\s*52px/);
  assert.match(blockAfter(css, '\n.entry-row-label {'), /font:\s*var\(--font-body\)/);
  assert.match(blockAfter(css, '\n.entry-note {'), /padding:\s*15px 0/);
});

test('日期灰胶囊（样品 .e-date）：拿掉系统外观、靠右、等宽数字、跟备注同字级；--seg-track 底、圆角 10、内距 6／10、最小高 34', () => {
  const d = blockAfter(css, '\n.entry-input[type="date"] {');
  assert.match(d, /-webkit-appearance:\s*none/);
  assert.match(d, /(^|[^-])appearance:\s*none/);
  assert.match(d, /margin-left:\s*auto/);
  assert.match(d, /text-align:\s*right/);
  assert.match(d, /font-variant-numeric:\s*tabular-nums/);
  assert.ok(!/font-size|font:/.test(d), '不另设字级（跟备注同一条 .entry-input）');
  assert.match(d, /background:\s*var\(--seg-track\)/);
  assert.match(d, /border-radius:\s*10px/);
  assert.match(d, /padding:\s*6px 10px/);
  assert.match(d, /min-height:\s*34px/);
});

test('日期框里系统画的部分：值靠右（iOS）、桌面 Chrome 拿掉日历小图示与内距；键盘焦点框照旧', () => {
  const sub = (p) => blockAfter(css, `\n.entry-input[type="date"]::-webkit-${p} {`);
  assert.match(sub('date-and-time-value'), /text-align:\s*right/);
  assert.match(sub('date-and-time-value'), /margin:\s*0/);
  assert.match(sub('calendar-picker-indicator'), /display:\s*none/);
  assert.match(sub('datetime-edit'), /padding:\s*0/);
  assert.match(sub('datetime-edit-fields-wrapper'), /padding:\s*0/);
  assert.match(blockAfter(css, '\n.entry-input[type="date"]:focus-visible {'), /outline:\s*2px solid var\(--ink\)/);
});

// ---------- 分类格（裁定第 12 条，样品 v3 .e-grid／.e-cat／.e-cat-name）：这些值改版前就跟样品一样，这里锁住（量测见 task-14-report） ----------
test('分类格（样品 .e-grid／.e-cat）：每列 4 格 minmax(0, 1fr)、间距 6／4、内距 12／6；格最小高 76、内距 4／2、圆角 12；名称 caption 12/16 --ink-2、放不下用省略号，选中 --ink 600', () => {
  const g = blockAfter(css, '\n.cat-grid {');
  assert.match(g, /grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(g, /gap:\s*6px 4px/);
  assert.match(g, /padding:\s*12px 6px/);
  const t = blockAfter(css, '\n.cat-tile {');
  assert.match(t, /min-height:\s*76px/);
  assert.match(t, /padding:\s*4px 2px/);
  assert.match(t, /border-radius:\s*12px/);
  assert.match(t, /(^|[^-])gap:\s*6px/);
  const n = blockAfter(css, '\n.cat-tile-name {');
  assert.match(n, /font:\s*var\(--font-caption\)/);
  assert.match(n, /color:\s*var\(--ink-2\)/);
  assert.match(n, /text-overflow:\s*ellipsis/);
  assert.match(css, /--font-caption:\s*400 0\.7059rem\/1\.333 /, 'caption＝12/16（÷17 的 rem，大字级会跟着放大）');
  const on = blockAfter(css, '\n.cat-tile[aria-pressed="true"] .cat-tile-name {');
  assert.match(on, /color:\s*var\(--ink\)/);
  assert.match(on, /font-weight:\s*600/);
});

// ---------- 记在别的日子那一条（用户 2026-12-22：面板上要一眼看得出是哪天） ----------
test('「记在 …」：跟首页选中的那格同一对颜色、字对比够；圆角＝一行高的一半，大字折成几行时还是圆角方块、不会变成椭圆', () => {
  const b = blockAfter(css, '\n.entry-day {');
  assert.match(b, /background:\s*var\(--sel-bg\);\s*color:\s*var\(--sel-ink\);/);
  for (const t of ['light', 'dark']) assert.ok(contrast(color(t, '--sel-ink'), stackBg(t, ['--sel-bg'])) >= 7);
  // 字放大有上限（同面板标题 25px，用户 2026-12-23）；内距、圆角跟着字走，不跟着手机的字级
  assert.match(b, /padding:\s*calc\(5em \/ 17\) calc\(14em \/ 17\);\s*border-radius:\s*calc\(16em \/ 17\);/);
  assert.match(b, /font:\s*var\(--font-headline\);\s*font-size:\s*min\(1rem, 25px\);/, '一行 22＋上下各 5＝32');
  assert.match(blockAfter(css, '\n.modal-sheet-title {'), /font-size:\s*min\(1rem, 25px\);/);
});
