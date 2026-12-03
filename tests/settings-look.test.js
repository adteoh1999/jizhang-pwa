// 改版 C Task 15：设置与子页面、对话框、底部选单、提示条换新样子（设计 §5.9、§5.11；值照 cfull.css／样品 v3；
// 主控裁定 task-15-rulings.md）。导航岛的测试在 tabbar.test.js。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, contrast, stackBg, ratio } from './helpers/contrast.js';

// 三块 token 都要有、两块深色同值
const same3 = (n, l, d) => assert.deepEqual([light[n], mediaDark[n], attrDark[n]], [l, d, d], n);
// 所有规则（含 @media 里面的）：{ sel, body }
const allRules = () => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

// ---------- 材质与按下底色（裁定 4、5） ----------
test('对话框、底部选单材质照 cfull 的米白／暗橄榄，透明度 .94（三块都有、两块深色同值）', () => {
  same3('--alert-material', 'rgba(250, 251, 245, 0.94)', 'rgba(38, 39, 34, 0.94)');
  same3('--sheet-material', 'rgba(250, 251, 245, 0.94)', 'rgba(38, 39, 34, 0.94)');
});

test('底部选单「取消」钮底色照 cfull：浅 #FAFBF5、深 #26271F', () => {
  same3('--sheet-cancel-bg', '#FAFBF5', '#26271F');
});

test('按下底色 --press-bg 照 cfull：浅 #EEF1E2、深 #23241F', () => {
  same3('--press-bg', '#EEF1E2', '#23241F');
});

// 「删除」红字压在对话框上，对话框后面最坏是深色「记一笔」按钮（C 预览 light-alert 正是这样）
for (const theme of ['light', 'dark']) {
  test(`${theme} 对话框红字压在「--btn-bg＋遮罩 --dim＋对话框材质」≥ 4.5（最坏情况）`, () => {
    const r = contrast(color(theme, '--red-text'), stackBg(theme, ['--btn-bg', '--dim', '--alert-material']));
    assert.ok(r >= 4.5, `${r.toFixed(2)} < 4.5`);
  });
}

test('没选中的分类格按下：底色照旧 --press-bg，再变淡 .7（跟选中格按下一致；新底色跟 --icon-bg 几乎一样）', () => {
  const b = blockAfter(css, '\n.cat-tile:not([aria-pressed="true"]):active .cat-tile-icon {');
  assert.match(b, /background:\s*var\(--press-bg\)/);
  assert.match(b, /opacity:\s*0\.7/);
});

// ---------- 对话框（裁定 9） ----------
test('对话框：圆角 24、cfull 的投影；米白材质＋模糊照旧', () => {
  const a = blockAfter(css, '\n.alert {');
  assert.match(a, /border-radius:\s*24px;/);
  assert.match(a, /box-shadow:\s*0 24px 50px -20px rgba\(28, 30, 18, 0\.45\);/);
  assert.match(a, /background:\s*var\(--alert-material\);/);
  assert.match(a, /(^|[^-])backdrop-filter:\s*saturate\(180%\) blur\(30px\);/);
});

test('对话框输入框：--seg-track 底、圆角 10（跟记一笔日期胶囊同一种填色）', () => {
  const i = blockAfter(css, '\n.alert-input {');
  assert.match(i, /background:\s*var\(--seg-track\);/);
  assert.match(i, /border-radius:\s*10px;/);
});

test('对话框底部按钮的焦点框内缩 10px：外缘内缩 8 ≥ 圆角 24×(1−1/√2)≈7.03，四个角不被圆角切掉', () => {
  const m = css.match(/\n\.alert-button:focus-visible \{ outline-offset: -(\d+)px; \}/);
  assert.ok(m, '.alert-button:focus-visible 单行写法');
  const R = Number(blockAfter(css, '\n.alert {').match(/border-radius:\s*(\d+)px;/)[1]);
  const inset = Number(m[1]) - 2;   // 焦点框 2px，画在 offset 那条边的外侧
  assert.ok(inset >= R * (1 - Math.SQRT1_2), `外缘内缩 ${inset} < ${(R * (1 - Math.SQRT1_2)).toFixed(2)}`);
  assert.equal(Number(m[1]), 10);
});

// 审核后补量（⚠️3）：焦点框画在钮里面（内缩 10），钮高固定 44 时，23px 字的行框（29.76）上下各压进框 2.88px（无头 Chrome 量过）。
// 上下内距跟着字级算——17px 时 11（钮高照旧 44，外观不变），字大了钮跟着长高；窄钮的长标签在大字级会折成两行（例如「仍要解除连接」），两行也要够。
// 17px（以及更小）只锁「不重叠」：17px 现在离框 1px，要不要到 2px 等主控决定（会改到 17px 的样子）
test('对话框按钮上下内距跟着字级算：17px 钮高照旧 44；19／21／23／28px 字的行框离焦点框内缘 ≥ 2px（一行、两行都是）', () => {
  const b = blockAfter(css, '\n.alert-button {');
  assert.match(b, /min-height:\s*var\(--hit\);/);
  // 「上下 左右」：只在括号外的空白切（max(…, calc(…)) 里的空白不切）
  const splitTop = (s) => {
    const out = [''];
    let depth = 0;
    for (const ch of s.trim()) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (/\s/.test(ch) && depth === 0) { if (out[out.length - 1]) out.push(''); } else out[out.length - 1] += ch;
    }
    return out;
  };
  const pad = splitTop(b.match(/(?:^|;)\s*padding:\s*([^;]+);/)[1]);
  assert.equal(pad.length, 2, `padding 要写「上下 左右」两个值：${pad.join(' ')}`);
  assert.equal(pad[1], '8px', '左右内距照旧 8px');
  const padAt = (v, r) => {
    const mx = v.match(/^max\((.+?),\s*(.+)\)$/);
    if (mx) return Math.max(padAt(mx[1], r), padAt(mx[2], r));
    let m = v.match(/^calc\(1rem \* (\d+(?:\.\d+)?) \/ (\d+(?:\.\d+)?)\)$/);
    if (m) return (r * Number(m[1])) / Number(m[2]);
    m = v.match(/^(\d+(?:\.\d+)?)rem$/);
    if (m) return r * Number(m[1]);
    m = v.match(/^(\d+(?:\.\d+)?)(?:px)?$/);
    if (m) return Number(m[1]);
    return assert.fail(`看不懂的上下内距：${v}`);
  };
  const lhK = Number(css.match(/--font-body:\s*400 1rem\/([\d.]+)/)[1]);   // 行高＝字级 × 1.294
  const hit = Number(css.match(/--hit:\s*(\d+)px;/)[1]);
  const inset = Number(css.match(/\n\.alert-button:focus-visible \{ outline-offset: -(\d+)px; \}/)[1]);   // 焦点框内缘离钮边
  const height = (r, lines) => Math.max(hit, lines * lhK * r + 2 * padAt(pad[0], r));
  const gap = (r, lines) => (height(r, lines) - lines * lhK * r) / 2 - inset;   // 钮里的字（行框）上下置中
  assert.equal(height(17, 1), 44, '17px 一行：钮高要照旧 44');
  for (const r of [14, 15, 16, 17]) {
    for (const lines of [1, 2]) assert.ok(gap(r, lines) >= 0, `${r}px ${lines} 行：字的行框压进焦点框 ${(-gap(r, lines)).toFixed(2)}px`);
  }
  for (const r of [19, 21, 23, 28]) {
    for (const lines of [1, 2]) assert.ok(gap(r, lines) >= 2, `${r}px ${lines} 行：字的行框离焦点框内缘 ${gap(r, lines).toFixed(2)}px（要 ≥ 2）`);
  }
});

// 直排时主轴是直的：沿用 .alert-button 的 flex: 1 1 0，0 就变成高度的起点，钮高卡在 min-height 44，
// 内距长大后 23px 的字会掉出钮外（无头 Chrome 量到行框底超出焦点框 10.62px）。直排的钮要照内容长高
test('直排（三个以上）对话框按钮：flex: none，钮高跟着内容（不沿用 flex: 1 1 0）', () => {
  const m = css.match(/\n\.alert-buttons\.is-stacked \.alert-button \{([^}]*)\}/);
  assert.ok(m, '要有 .alert-buttons.is-stacked .alert-button 规则');
  assert.match(m[1], /(?:^|;)\s*flex:\s*none;/);
});

test('阻挡画面的黑色药丸（也是 .alert-button）：焦点框画在外面，不跟着长高——上下内距照旧 0、左右 8', () => {
  const b = blockAfter(css, '\n.overlay-blocking .alert-button {');
  assert.match(b, /(?:^|;)\s*padding:\s*0 8px;/);
});

// ---------- 底部选单（裁定 10） ----------
test('底部选单：选项组与取消钮圆角 22；选项组用 --sheet-material、取消钮用 --sheet-cancel-bg', () => {
  const g = blockAfter(css, '\n.sheet-group {');
  assert.match(g, /border-radius:\s*22px;/);
  assert.match(g, /background:\s*var\(--sheet-material\);/);
  const c = blockAfter(css, '\n.sheet-cancel {');
  assert.match(c, /border-radius:\s*22px;/);
  assert.match(c, /background:\s*var\(--sheet-cancel-bg\);/);
});

// ---------- 提示条（裁定 8：照 C 预览 light-toast，不照样品的小胶囊） ----------
test('提示条：圆角 20、cfull 的投影；离导航岛 16（样品 .toast 的 92＝离底 14＋岛高 62＋16）', () => {
  const t = blockAfter(css, '\n.toast {');
  assert.match(t, /border-radius:\s*20px;/);
  assert.match(t, /box-shadow:\s*0 14px 30px -14px rgba\(28, 30, 18, 0\.6\);/);
  assert.match(t, /bottom:\s*calc\(var\(--tabbar-total\) \+ 16px\);/);
});

test('提示条满宽靠 left／right 置中，不用 translate(-50%)（减少动态时 transform: none 会让它偏右）', () => {
  const t = blockAfter(css, '\n.toast {');
  assert.match(t, /left:\s*calc\(var\(--margin\) \+ var\(--safe-left\)\);/);
  assert.match(t, /right:\s*calc\(var\(--margin\) \+ var\(--safe-right\)\);/);
  const toastRules = allRules().filter((r) => /\.toast\b/.test(r.sel));
  assert.ok(toastRules.length >= 3, '.toast 规则');
  for (const r of toastRules) assert.ok(!/translate\(\s*-50%/.test(r.body), `${r.sel} 不能用 translate(-50%)`);
});

// 提示条高 48：「撤销」钮 36（.toast-action min-height）＋上下内距 6（无头 Chrome 量过 48；没有按钮时是 min-height 44）
test('有提示条时页底：岛＋16＋提示条高 48＋最后一张卡到提示条上缘 44（跟 ㊵ 卡到岛上缘同一个距离）', () => {
  assert.match(blockAfter(css, '\n.toast-action {'), /min-height:\s*36px;/);
  assert.match(blockAfter(css, '\n.toast {'), /padding:\s*6px 6px 6px 16px;/);
  const want = '\nbody.has-toast .shell { --shell-pad-bottom: calc(var(--tabbar-total) + 16px + 48px + 44px); }';
  const now = (css.match(/\nbody\.has-toast \.shell \{[^}]*\}/) || ['（没有）'])[0].trim();
  assert.ok(css.includes(want), `要有：${want.trim()}；现在：${now}`);
});

// ---------- 设置与子页面分组卡（裁定 11；设计 §5.9；样品 v3 .panel／.set-row） ----------
// 共用：设置、TNG、邀请码、分类、关键词页
test('分组卡＝米白浮起卡：--drawer、--row-shadow、圆角 22，没有淡框；列照旧裁成圆角', () => {
  const g = blockAfter(css, '\n.inset-group {');
  assert.match(g, /background:\s*var\(--drawer\);/);
  assert.match(g, /box-shadow:\s*var\(--row-shadow\);/);
  assert.match(g, /border-radius:\s*22px;/);
  assert.doesNotMatch(g, /--hairline/);
  assert.match(g, /overflow:\s*hidden;/);
});

test('分组列：最小高 54、内距 8／16／8／18（样品 .set-row）；列不铺底色，卡片上缘的亮边才露得出来（样品 .set-row 没有底色）', () => {
  const r = blockAfter(css, '\n.inset-row {');
  assert.match(r, /min-height:\s*54px;/);
  assert.match(r, /padding:\s*8px 16px 8px 18px;/);
  assert.doesNotMatch(r, /background/);
  assert.doesNotMatch(blockAfter(css, '\n.cat-row-main {'), /background/);
  assert.match(blockAfter(css, '\nbutton.inset-row:active {'), /background:\s*var\(--press-bg\)/);
  assert.match(blockAfter(css, '\n.cat-row-main:active {'), /background:\s*var\(--press-bg\)/);
});

test('组内分隔线照旧内缩到文字起点（设计 §5.9；样品满宽，阶段末标「有意不同」）：列左内距 18，线也从 18 开始', () => {
  const s = blockAfter(css, '\n.inset-row + .inset-row::before {');
  assert.match(s, /left:\s*18px;/);
  assert.match(s, /right:\s*0;/);
  assert.match(s, /background:\s*var\(--hairline\);/);
});

// 圆角 22：焦点框外缘内缩（offset 减框宽 2）要 ≥ 22×(1−1/√2)≈6.44，首尾列碰到卡片圆角的那两个角才不会被切
// （无头 Chrome 量过：-8px 每个角少 1 个像素，-9px 起四个角完整）
for (const sel of ['.inset-row', '.cat-row-main', '.cat-row-delete']) {
  test(`${sel} 焦点框内缩 9px：圆角 22 的首尾列，焦点框四个角不被切掉`, () => {
    const rules = allRules().filter((r) => r.sel === `${sel}:focus-visible`);
    assert.equal(rules.length, 1, `${sel}:focus-visible 只有一条`);
    const m = rules[0].body.match(/outline-offset:\s*-(\d+)px/);
    assert.ok(m, 'outline-offset 是负数 px');
    assert.ok(Number(m[1]) - 2 >= 22 * (1 - Math.SQRT1_2), `外缘内缩 ${Number(m[1]) - 2} < 6.44`);
    assert.equal(Number(m[1]), 9);
  });
}

// ---------- 说明页卡片（裁定 12；cfull.css .info-card） ----------
test('说明页卡片＝同样的新卡：底色照写 var(--bg-grouped-secondary)（＝--drawer）、--row-shadow、圆角 22、内距 4／18，没有淡框', () => {
  const c = blockAfter(css, '\n.info-card {');
  assert.match(c, /background:\s*var\(--bg-grouped-secondary\);/);
  assert.match(c, /box-shadow:\s*var\(--row-shadow\);/);
  assert.match(c, /border-radius:\s*22px;/);
  assert.match(c, /padding:\s*4px 18px;/);
  assert.doesNotMatch(c, /--hairline/);
});

// 增加对比度（档尾）的规则：要排在基础规则之后才压得过（同优先级靠文件顺序）
function contrastRules() {
  const marker = '@media (prefers-contrast: more) {';
  const out = [];
  for (let i = css.indexOf(marker); i >= 0; i = css.indexOf(marker, i + 1)) {
    for (const m of blockAfter(css, marker, i).matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push({ sel: m[1].trim(), body: m[2], at: i });
  }
  return out;
}
const hasSel = (sel, name) => sel.split(',').map((s) => s.trim()).includes(name);

test('增加对比度：说明页卡片跟分组卡一样换成一圈 --ink-2 实线（亮边拿掉，设计 §4.3），排在基础规则之后', () => {
  const r = contrastRules().find((x) => hasSel(x.sel, '.info-card') && /box-shadow:\s*0 0 0 1px var\(--ink-2\);/.test(x.body));
  assert.ok(r, '.info-card 高对比加框');
  assert.ok(r.at > css.indexOf('\n.info-card {'), '要在基础规则之后');
});

// ---------- 分类页的分类图示（裁定 13） ----------
test('分类页的分类图示＝圆形、--icon-bg 底、--ink 字形、没有框（另开 .cat-row .home-row-icon，写在基础规则之后）', () => {
  const at = css.indexOf('\n.cat-row .home-row-icon {');
  assert.ok(at >= 0, '.cat-row .home-row-icon');
  assert.ok(at > css.indexOf('\n.home-row-icon {'), '写在基础 .home-row-icon 之后');
  const b = blockAfter(css, '\n.cat-row .home-row-icon {');
  assert.match(b, /border-radius:\s*50%;/);
  assert.match(b, /background:\s*var\(--icon-bg\);/);
  assert.match(b, /color:\s*var\(--ink\);/);
  assert.match(b, /box-shadow:\s*none;/);
});

test('增加对比度：分类页圆标也加 --ink-2 内框（同账单列的写法，灰色已删除／未分类不加），排在 .cat-row .home-row-icon 之后', () => {
  const r = contrastRules().find((x) => hasSel(x.sel, '.cat-row .home-row-icon:not(.is-muted)') && /box-shadow:\s*inset 0 0 0 1px var\(--ink-2\);/.test(x.body));
  assert.ok(r, '.cat-row .home-row-icon:not(.is-muted) 高对比加框');
  assert.ok(r.at > css.indexOf('\n.cat-row .home-row-icon {'), '要在 .cat-row .home-row-icon 之后');
});

test('关键词页的分类小图示维持 16px 行内字形（锁现状：不加圆底、不加框）', async () => {
  const k = blockAfter(css, '\n.kw-cat-icon {');
  assert.doesNotMatch(k, /background|border-radius|box-shadow/);
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../js/ui/keywords-page.js', import.meta.url), 'utf8');
  assert.ok(src.includes("h('span', { class: 'kw-cat-icon' }, icon(v.iconKey, 16))"), '16px 字形');
});

// ---------- 主要动作按钮（裁定 14；设计 §5.9） ----------
// 打开 @adjizhangbot（说明页）、邀请码结果的「复制」、设置页「有新版本 · 更新」
const MAIN_BUTTONS = [['.info-action', '\n.info-action {'], ['.invite-action', '\n.invite-action {'], ['button.update-action', '\nbutton.update-action {']];

test('主要动作按钮已经是深色胶囊（--btn-bg／--btn-fg、圆角 999px，深色模式柠檬）：锁现状；「分享」次要钮照旧淡底', () => {
  for (const [name, marker] of MAIN_BUTTONS) {
    const b = blockAfter(css, marker);
    assert.match(b, /background:\s*var\(--btn-bg\);/, name);
    assert.match(b, /color:\s*var\(--btn-fg\);/, name);
    assert.match(b, /border-radius:\s*999px;/, name);
  }
  assert.match(blockAfter(css, '\n.invite-action.is-secondary {'), /background:\s*var\(--ink-tint\);/);
});

test('主要动作按钮加 cfull 的浮起投影（上缘细亮边＋往下柔和阴影）；次要钮不加', () => {
  const SHADOW = 'box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 12px 22px -14px rgba(40, 40, 30, 0.55);';
  for (const sel of ['.info-action', '.invite-action:not(.is-secondary)', 'button.update-action']) {
    assert.ok(allRules().some((r) => hasSel(r.sel, sel) && r.body.includes(SHADOW)), `${sel} 投影`);
  }
  assert.ok(!allRules().some((r) => r.sel.split(',').some((s) => /\.invite-action\.is-secondary/.test(s)) && /box-shadow/.test(r.body)
    && !/prefers-contrast/.test(r.sel)), '次要钮不加投影');
});

// ---------- 邀请码步进器（裁定 19） ----------
// 样子＝同一种面板里的日期灰胶囊（--seg-track 底、圆角 10；用户 2026-12-02 真机选的「灰胶囊」）：步进器在面板的米白卡（--drawer）里
test('步进器按钮＝日期灰胶囊的样子（--seg-track 底、圆角 10、--ink 字）：锁现状', () => {
  const s = blockAfter(css, '\n.stepper-button {');
  assert.match(s, /background:\s*var\(--seg-track\);/);
  assert.match(s, /border-radius:\s*10px;/);
  assert.match(s, /color:\s*var\(--ink\);/);
  assert.match(blockAfter(css, '\n.entry-input[type="date"] {'), /background:\s*var\(--seg-track\);/);
});

for (const theme of ['light', 'dark']) {
  test(`${theme} 步进器「−／＋」压在「米白卡＋--seg-track」≥ 4.5；按钮底对卡片 ≥ 1.1 看得出边界（iOS 原生步进器约 1.15／1.33）`, () => {
    const btn = stackBg(theme, ['--drawer', '--seg-track']);
    const r = contrast(color(theme, '--ink'), btn);
    assert.ok(r >= 4.5, `字 ${r.toFixed(2)} < 4.5`);
    const edge = ratio(btn, stackBg(theme, ['--drawer']));
    assert.ok(edge >= 1.1, `边界 ${edge.toFixed(3)} < 1.1`);
  });
}

// ---------- 面板输入框行高（裁定 20） ----------
// 量过（无头 Chrome 390 宽、浅色）：行高 normal 时没有切字，但 17px 日期字比「日期」标签低 3.5px（样品 2.5px）；
// 补 1.294 后 2.5px＝样品。四个面板共用：记一笔日期／备注、关键词、分类名称、邀请码备注
test('面板输入框行高 1.294（--font-body 的比例，样品 .e-input 17px/22px）；字级照旧 max(16px, 1rem)（iOS 不放大）', () => {
  assert.match(css, /--font-body:\s*400 1rem\/1\.294 /);
  const i = blockAfter(css, '\n.entry-input {');
  assert.match(i, /line-height:\s*1\.294;/);
  assert.match(i, /font-size:\s*max\(16px, 1rem\);/);
});

// ---------- 记一笔「删除这笔」（裁定 21） ----------
for (const theme of ['light', 'dark']) {
  test(`${theme} 「删除这笔」圆角 22（跟面板里的卡一样）、透明底＋发丝边；红字 --red-text 压在面板底 --sky-top ≥ 4.5`, () => {
    const d = blockAfter(css, '\n.entry-delete {');
    assert.match(d, /border-radius:\s*22px;/);
    assert.match(d, /background:\s*transparent;/);
    assert.match(d, /border:\s*1px solid var\(--separator\);/);
    assert.match(d, /color:\s*var\(--red-text\);/);
    const r = contrast(color(theme, '--red-text'), stackBg(theme, ['--sky-top']));
    assert.ok(r >= 4.5, `${r.toFixed(2)} < 4.5`);
  });
}
