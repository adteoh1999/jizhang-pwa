import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';

// 统计页：摘要卡（改版 C 是柠檬卡，见 green-card.test.js）、青色分类卡与小圆环（改版 C Task 13）
const root = new URL('../', import.meta.url);
const statsJs = readFileSync(new URL('js/ui/stats-view.js', root), 'utf8');

// stats-view.js 里 mountStats 的内层函数（两格缩排）原始码：从 head（写完整，含括号与「{」）到它自己的「\n  }\n」
function fnSrc(head) {
  const a = statsJs.indexOf(head);
  assert.ok(a >= 0, `找不到 ${head}`);
  assert.equal(statsJs.indexOf(head, a + 1), -1, `${head} 应该只有一个`);
  const b = statsJs.indexOf('\n  }\n', a);
  assert.ok(b > a, `${head} 的结尾`);
  return statsJs.slice(a, b);
}

// 区块里「声明符合 decl」的那几条规则的选择器（逗号拆开、去空白）
const selectorsWith = (block, decl) => {
  const out = [];
  for (const m of block.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (decl.test(m[2])) out.push(...m[1].split(',').map((x) => x.trim()));
  }
  return out;
};

test('summary: three columns; long amounts / narrow screens switch to three rows (narrow rule last)', () => {
  assert.match(blockAfter(css, '\n.stats-summary {'), /grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/);
  const longAt = css.indexOf('\n.stats-summary.is-long {');
  const narrowAt = css.indexOf('.stats-summary', css.indexOf('@media (max-width: 359px)', longAt));
  assert.ok(longAt > 0 && narrowAt > longAt, 'narrow-screen rule after .is-long');
  // 字级上限：大字级时三格不挤爆
  assert.match(blockAfter(css, '\n.stats-sum-v {'), /min\(0\.8824rem, 15px\)/);
});

test('summary JS: split RM for the eye, full amount for VoiceOver, is-long from the pure function', () => {
  assert.match(statsJs, /summaryIsLong\(/);
  assert.match(statsJs, /'sr-only'/);
  assert.match(statsJs, /rmParts\(/);
  // 三格看得到的金额都要 aria-hidden，各自配一个 sr-only
  assert.equal((statsJs.match(/class: 'stats-sum-v[^']*', 'aria-hidden': 'true'/g) || []).length, 3);
  assert.equal((statsJs.match(/class: 'stats-sum-v/g) || []).length, 3);
  assert.equal((statsJs.match(/class: 'sr-only'/g) || []).length, 4, '3 summary + 1 row sr-only');
  // sr-only 真的填了完整金额，而且真的放进每一格
  assert.match(statsJs, /sr\.textContent = formatRM\(minor, \{ sign \}\)/);
  assert.match(statsJs, /const cell = \(label, el, sr\) => h\([^;]*\bel, sr\)/);
  for (const k of ['income', 'expense', 'balance']) {
    assert.match(statsJs, new RegExp(`cell\\('[^']+', ${k}El, ${k}Sr\\)`), `${k} cell wires el + sr`);
  }
  // 三格顺序：收入｜支出｜结余（从 tests/gold-accent.test.js 搬来，改版 C Task 7）
  assert.match(statsJs, /cell\('收入', incomeEl, incomeSr\), cell\('支出', expenseEl, expenseSr\), cell\('结余', balanceEl, balanceSr\)\)/);
});

// 清单 stats-glass.test.js:44「改」（Task 13）：分类条拿掉，slideX／--bar-w 那两行删；读屏与结构那几行留
test('category rows JS: data-icon on the row, RM split + sr-only（单色化后 data-icon 留着无样式）', () => {
  assert.match(statsJs, /class: 'stats-row', 'data-icon': iconAttr/);
  assert.match(statsJs, /class: 'stats-row-pct'/);
  assert.match(statsJs, /class: 'stats-row-amount', 'aria-hidden': 'true'[^\n]*\n\s*h\('span', \{ class: 'sr-only' \}, formatRM\(/);
});

// ---------------- 改版 C Task 13：青色分类卡＋小圆环（样品 v3 .cat-card）----------------
test('分类列（改版 C Task 13）：图示外面套小圆环（50／4.5、stats、中间 20px 图示）→ 名称＋百分比 → 金额；没有分类条；已删除／未分类的圆环加 is-muted', () => {
  const src = fnSrc('  function catRow(r) {');
  assert.match(src, /const view = \{ mode: 'ratio', fill: r\.ratio \};/);
  assert.match(src, /const ring = mountRing\(\{ size: 50, stroke: 4\.5, variant: 'stats', center: icon\(cat \? cat\.icon : 'other', 20\) \}\);/);
  assert.match(src, /if \(!iconAttr\) ring\.el\.classList\.add\('is-muted'\);/);
  assert.match(src, /ring\.set\(view, \{ anim: 'none' \}\);/, '建列时直接画好（要不要从 0 转由 playRings 决定）');
  // 列的顺序：圆环 → 文字（名称、百分比）→ 金额（aria-hidden）＋完整金额（sr-only）
  assert.match(src, /h\('li', \{ class: 'stats-row', 'data-icon': iconAttr \},\s*ring\.el,\s*h\('span', \{ class: 'stats-row-text' \},\s*h\('span', \{ class: 'stats-row-name' \}, name\),\s*h\('span', \{ class: 'stats-row-pct' \}, formatPercent\(r\.ratio\)\)\),\s*h\('span', \{ class: 'stats-row-amount', 'aria-hidden': 'true' \}/);
  assert.match(src, /return \{ el, ring, view \};/);
  // 旧的分类条、旧的图示框、两行排法都拿掉
  assert.doesNotMatch(statsJs, /stats-bar|slideX|barWidth|--bar-w|home-row-icon|stats-row-line/);
  assert.match(statsJs, /^import \{ mountRing \} from '\.\/ring\.js';$/m);
  // Task 18（裁定 25）：错开进场 playStagger 也从 stagger.js 汇入，照旧逐字锁整行
  assert.match(statsJs, /^import \{ visibleTargets, playStagger \} from '\.\/stagger\.js';$/m);
  assert.match(statsJs, /^import \{ fade \} from '\.\/motion\.js';$/m, 'motion.js 只剩 fade（分类条的滑入拿掉了）');
});

test('playRings：视窗里看得到的前 8 个小圆环从 0 转（每个 760ms、延迟 80＋min(i,6)×55ms，照样品 v3），其余直接画（none）', async () => {
  const { playRings } = await import('../js/ui/stats-view.js');
  const calls = [];
  // 15 列、每列高 62、间距 8，第一列从 −100 开始（捲上去了）；视窗 0..844
  const rows = Array.from({ length: 15 }, (_, i) => {
    const top = -100 + i * 70;
    return {
      el: { getBoundingClientRect: () => ({ top, bottom: top + 62 }) },
      view: { mode: 'ratio', fill: (i + 1) / 20 },
      ring: { set: (view, opts) => calls.push({ i, view, opts }) },
    };
  });
  const keep = globalThis.window;
  globalThis.window = { innerHeight: 844 };
  try { playRings(rows); } finally { if (keep === undefined) delete globalThis.window; else globalThis.window = keep; }
  assert.deepEqual(calls.map((c) => c.i).sort((a, b) => a - b), rows.map((_, i) => i), '每列刚好 set 一次');
  for (const c of calls) assert.equal(c.view, rows[c.i].view, `第 ${c.i} 列用自己的 view`);
  const opt = Object.fromEntries(calls.map((c) => [c.i, c.opts]));
  const delays = [80, 135, 190, 245, 300, 355, 410, 410];
  for (let k = 0; k < 8; k++) assert.deepEqual(opt[k + 1], { anim: 'from0', dur: 760, delay: delays[k] }, `第 ${k + 1} 列`);
  for (const i of [0, 9, 10, 11, 12, 13, 14]) assert.deepEqual(opt[i], { anim: 'none' }, `第 ${i} 列不转`);
});

test('playRings 时机（审核 S2）：进页面、切换支出／收入、换月份（新列画好之后）才转；资料更新、别页改月份、背景回来只重画', () => {
  assert.equal((statsJs.match(/playRings\(catRows\)/g) || []).length, 3, '刚好三处');
  const code = (s) => s.replace(/\/\/[^\n]*/g, '');   // 只比语句顺序：行尾注释拿掉
  // 切换支出／收入：图先换（播动效）→ 重画 → 分类列整块淡入（现有 fade，200ms）→ 小圆环转
  assert.match(code(fnSrc('  function setKind(k) {')), /paintChart\('pop'\);\s*render\(\);\s*fade\(list, 'in'\);\s*fade\(drawerEmpty, 'in'\);\s*playRings\(catRows\);/);
  // 换月份（Task 18，裁定 13）：分类列淡出后换资料 → 新列画好 → 回到不透明 → 小圆环转（新列画好之后才转）→
  // 错开进场（先让圆环量位置再动列：错开进场一开始就把列往下移 12px）
  assert.match(code(fnSrc('  function swapMonth() {')), /render\(\);\s*monthSlide\.reveal\(\);\s*playRings\(catRows\);\s*playStagger\(staggerTargets\(catRows, drawerEmpty\)\);/);
  assert.match(statsJs, /const monthSlide = createMonthSlide\(list, swapMonth\);/);
  assert.match(code(fnSrc('  function enter() {')), /chart\.enter\(\);\s*playRings\(catRows\);/);
  assert.doesNotMatch(fnSrc('  function render() {'), /playRings/);
  assert.match(statsJs, /store\.subscribe\(render\);/);
  assert.match(statsJs, /viewMonth\.subscribe\(\(m, src\) => \{ if \(src !== 'stats'\) render\(\); \}\);/);
  assert.match(statsJs, /const onWake = \(\) => \{ if \(document\.visibilityState === 'visible'\) render\(\); \};/);
});

test('分类卡标题：这个月这一类没记录时「共 RM 0.00」藏起来（下面那句已经说了）；新列存进 catRows 给 playRings 用', () => {
  const src = fnSrc('  function render() {');
  assert.match(src, /drawerTotal\.hidden = rows\.length === 0;/);
  assert.match(src, /catRows = rows\.map\(catRow\);\s*list\.replaceChildren\(\.\.\.catRows\.map\(\(c\) => c\.el\)\);/);
});

// ---------------- Task 13 CSS（样品 v3 .sum-card、.cat-card、.sm-ring）----------------
// 选择器单独一条、写在行首，而且只有一条（同 home-cards.test.js）
function rule(sel) {
  const marker = `\n${sel} {`;
  assert.equal(css.split(marker).length - 1, 1, `${sel} 应该刚好有一条规则`);
  return blockAfter(css, marker);
}
const rem = (px) => `calc\\(${px}rem / 17\\)`;
const allRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

test('摘要卡（样品 v3 .sum-card）：圆角 26、四边看起来 24、名称到金额 8（v5.4）；名称 13/1.2 一般字重、三格都是 --card-ink-2（「结余」金字拿掉）', () => {
  const s = rule('.stats-summary');
  assert.match(s, /border-radius:\s*26px;/);
  assert.match(s, /margin-top:\s*6px;/);
  assert.match(s, /padding:\s*22\.5px 12px 21\.5px;/);
  for (const r of allRules.filter((x) => /(^|\s)\.stats-summary(\.is-long)?$/.test(x.sel) && /grid-template-columns:\s*1fr/.test(x.body))) assert.match(r.body, /padding:\s*9px 23\.5px/, '一列一个的那种');
  const item = rule('.stats-sum-item');
  assert.match(item, /gap:\s*1\.5px;/);
  assert.match(item, /padding:\s*0 4px 0 11\.5px;/);
  const k = rule('.stats-sum-k');
  assert.match(k, /font:\s*400 0\.7647rem\/1\.2 var\(--font-family\);/);
  assert.match(k, /color:\s*var\(--card-ink-2\);/);
  assert.ok(!css.includes('.stats-sum-item:last-child'), '「结余」金字规则拿掉');
  // 统计页的规则都不再用 --card-gold；欢迎页示意卡标签改用 --card-ink-2 之后（Task 17）没人用，token 拿掉
  assert.deepEqual(allRules.filter((r) => /\.stats-/.test(r.sel) && /--card-gold/.test(r.body)).map((r) => r.sel), []);
  for (const t of [light, mediaDark, attrDark]) assert.ok(!('--card-gold' in t), '每一份颜色设定里都已经没有 --card-gold');
});

test('摘要卡格间分隔线 --card-line：柠檬卡上用深灰 14%（样品 .sum-item + .sum-item），三块同值', () => {
  for (const [name, t] of [['浅色', light], ['系统深色', mediaDark], ['data-theme 深色', attrDark]]) {
    assert.equal(t['--card-line'], 'rgba(40, 40, 40, 0.14)', name);
  }
});

test('分类列 CSS（样品 v3 .cat-row）：列间距 8；列内距看起来 12/16/12/12、图示到字 12、圆角 20、半白底；圆环 → 文字（名称 17/22、百分比 13/18 纯灰字）→ 金额 17/22；字级 ÷17 rem', () => {
  const g = rule('.stats-group');
  assert.match(g, /display:\s*grid;/);
  assert.match(g, new RegExp(`gap:\\s*${rem(8)};`));
  assert.match(g, /padding:\s*0;/);
  const row = rule('.stats-row');
  assert.match(row, /display:\s*flex;/);
  assert.match(row, /align-items:\s*center;/);
  assert.match(row, /gap:\s*min\(calc\(11\.5rem \/ 17\), 16px\);/);
  assert.match(row, /padding:\s*calc\(12rem \/ 17\) min\(calc\(16rem \/ 17\), 16px\) calc\(12rem \/ 17\) min\(calc\(12rem \/ 17\), 12px\);/);
  assert.match(row, /border-radius:\s*20px;/);
  assert.match(row, /background:\s*var\(--aqua-row\);/);
  assert.ok(!css.includes('.stats-row + .stats-row'), '列之间不再画细线（每列一张小卡）');
  const text = rule('.stats-row-text');
  for (const d of [/min-width:\s*0;/, /display:\s*grid;/, /gap:\s*calc\(0\.5rem \/ 17\);/]) assert.match(text, d);   // flex 见下一条
  const name = rule('.stats-row-name');
  for (const d of [/font:\s*var\(--font-body\);/, /font-weight:\s*500;/, /line-height:\s*calc\(1rem \* 22 \/ 17\);/,
    /overflow:\s*hidden;/, /text-overflow:\s*ellipsis;/, /white-space:\s*nowrap;/]) assert.match(name, d);
  // 百分比：纯灰字（没有底色，从 icon-tiles.test.js 搬来）
  const pct = rule('.stats-row-pct');
  for (const d of [/font:\s*var\(--font-footnote\);/, /font-weight:\s*600;/, /line-height:\s*calc\(1rem \* 18 \/ 17\);/,
    /font-variant-numeric:\s*tabular-nums;/, /color:\s*var\(--ink-2\);/]) assert.match(pct, d);
  assert.ok(!/background/.test(pct), '百分比没有底色');
  const amt = rule('.stats-row-amount');
  for (const d of [/flex:\s*none;/, /font:\s*var\(--font-body\);/, /font-weight:\s*600;/, /line-height:\s*calc\(1rem \* 22 \/ 17\);/,
    /font-variant-numeric:\s*tabular-nums;/, /white-space:\s*nowrap;/]) assert.match(amt, d);
  assert.match(rule('.stats-row-amount small'), /color:\s*var\(--ink-2\);/);
  // 空状态（样品 .empty）：上下 26、左右 10、置中灰字
  const empty = rule('.stats-empty');
  assert.match(empty, new RegExp(`padding:\\s*${rem(26)} 10px;`));
  assert.match(empty, /text-align:\s*center;/);
  assert.match(empty, /color:\s*var\(--ink-2\);/);
  // 分类条与旧的图示方块拿掉
  assert.doesNotMatch(css, /\.stats-bar|\.stats-row-line|\.stats-row \.home-row-icon/);
});

// Task 13 溢出量测：320 宽＋大字级时，网格的 auto 栏被列的最小宽度撑到比卡宽（列超出分类卡），硬挤又会让百分比压到金额
test('分类列不溢出（大字级、窄屏、长金额）：列宽锁在卡内；名称区至少 60/17rem、金额留「RM 9,999.99」的宽，放不下时金额换到下一行靠右', () => {
  assert.match(rule('.stats-group'), /grid-template-columns:\s*minmax\(0, 1fr\);/);
  const row = rule('.stats-row');
  assert.match(row, /flex-wrap:\s*wrap;/);
  assert.match(row, new RegExp(`row-gap:\\s*${rem(4)};`));
  assert.match(rule('.stats-row-text'), new RegExp(`flex:\\s*1 1 ${rem(60)};`));
  const amt = rule('.stats-row-amount');
  assert.match(amt, new RegExp(`min-width:\\s*${rem(96)};`));   // 每列同一个宽：同一个字级下，一般金额的列一起换行或一起不换
  assert.match(amt, /margin-left:\s*auto;/);
  assert.match(amt, /text-align:\s*right;/);
});

test('统计小圆环 token（样品 v3 --sm-*、--aqua-card-shadow）：浅 #9AA7A8（冷一点的灰，用户 2026-12-23；不透明，起点那颗圆头才不会叠出一颗灰点）→ ink、深 青 → 柠檬；三块都有、两块深色相同；分类条的旧 token 拿掉', () => {
  assert.deepEqual(
    ['--ring-s-from', '--ring-s-to', '--ring-s-track', '--ring-s-icon', '--aqua-row', '--aqua-shadow'].map((n) => light[n]),
    ['#9AA7A8', '#282828', '#BFD4D6', 'rgba(255, 255, 255, 0.72)', 'rgba(255, 255, 255, 0.5)',
      'inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 -18px 30px -24px rgba(20, 80, 90, 0.5)']);
  for (const [name, t] of [['系统深色', mediaDark], ['data-theme 深色', attrDark]]) {
    assert.deepEqual(
      ['--ring-s-from', '--ring-s-to', '--ring-s-track', '--ring-s-icon', '--aqua-row', '--aqua-shadow'].map((n) => t[n]),
      ['#BFE8EC', '#E7FE54', 'rgba(191, 232, 236, 0.16)', 'rgba(255, 255, 255, 0.07)', 'rgba(255, 255, 255, 0.05)',
        'inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 -18px 30px -24px rgba(0, 0, 0, 0.6)'], name);
  }
  for (const n of ['--stats-track', '--bar-from', '--bar-to', '--bar-fade']) assert.ok(!css.includes(n), `${n} 拿掉`);
});

test('统计小圆环 CSS（样品 .sm-ring）：.rg-stats 换上 --ring-s-* 渐变与底圈；中间圆底内缩「线宽＋3px」、半白底、--ink 字形；已删除／未分类 is-muted 灰底＋次要色', () => {
  const r = rule('.rg-stats');
  assert.match(r, /--ring-from:\s*var\(--ring-s-from\);/);
  assert.match(r, /--ring-to:\s*var\(--ring-s-to\);/);
  assert.match(r, /--ring-track:\s*var\(--ring-s-track\);/);
  const mid = rule('.rg-stats .rg-mid');
  for (const d of [/inset:\s*calc\(var\(--rg-w\) \+ 3px\);/, /border-radius:\s*50%;/, /background:\s*var\(--ring-s-icon\);/, /color:\s*var\(--ink\);/]) assert.match(mid, d);
  const muted = rule('.rg-stats.is-muted .rg-mid');
  assert.match(muted, /background:\s*var\(--fill\);/);
  assert.match(muted, /color:\s*var\(--ink-2\);/);
});

// ---------------- cmp7 对照修正（第 46、47、53 项）：分类卡、摘要金额照样品 v3 ----------------
// line-height 刚好一条，回传 [值, 位置]；要写在 font 简写之后（简写会把行高重设成 normal）
function lineHeightIn(body) {
  const all = [...body.matchAll(/line-height:\s*([^;]+);/g)];
  assert.equal(all.length, 1, `line-height 应该刚好一条：${body}`);
  return [all[0][1].trim(), all[0].index];
}

test('分类列金额的小「RM」（cmp7 第 46 项）：行高跟金额一样（样品 .cat-amt small 没写行高、继承 22px → 金额行框 24、基线离列 40）；font 简写不带「/行高」，line-height: inherit 写在后面', () => {
  const s = rule('.stats-row-amount small');
  const iFont = s.search(/font:\s*600 0\.6471rem var\(--font-family\);/);
  const [lh, iLh] = lineHeightIn(s);
  assert.equal(lh, 'inherit');
  assert.ok(iFont >= 0 && iLh > iFont, s);
  assert.match(s, /color:\s*var\(--ink-2\);/);
});

test('空月份那句（cmp7 第 47 项）：上下外距 1em、行高 1.3（样品 <p class="empty">：浏览器预设外距 1em、继承 body 的 1.3）；内距照旧；前面空的分类列表不藏起来', () => {
  const e = rule('.stats-empty');
  assert.deepEqual(e.match(/\bmargin[\w-]*:\s*[^;]+;/g), ['margin: 1em 0;']);
  const iFont = e.search(/font:\s*var\(--font-subhead\);/);
  const [lh, iLh] = lineHeightIn(e);
  assert.equal(lh, '1.3');
  assert.ok(iFont >= 0 && iLh > iFont, e);
  assert.match(e, new RegExp(`padding:\\s*${rem(26)} 10px;`));
  // 外距不合并的前提（实量：标题行下距 10＋这句上距 1em 都算，同样品）：这句前面是空的 ul.stats-group（grid，空的时候高 0）。
  // 列表要是藏起来，这句的上距会跟标题行下距合并、卡矮 10
  assert.match(rule('.stats-group'), /display:\s*grid;/);
  assert.doesNotMatch(statsJs, /\blist\.hidden\b/, '分类列表不能藏起来');
});

test('「RM」跟数字之间（cmp7 第 53 项）：不用空格字元，改用小字右距（样品 .sum-v small 2px、.cat-amt small 3px）；读屏照旧读 formatRM 的完整金额', () => {
  const set = fnSrc('  function setMoney(el, sr, minor, sign) {');
  assert.match(set, /el\.replaceChildren\(p\.sign, h\('small', \{\}, 'RM'\), p\.num\);/);
  assert.match(set, /sr\.textContent = formatRM\(minor, \{ sign \}\);/);
  const row = fnSrc('  function catRow(r) {');
  assert.match(row, /h\('span', \{ class: 'stats-row-amount', 'aria-hidden': 'true' \}, h\('small', \{\}, 'RM'\), amt\.num\),\n\s*h\('span', \{ class: 'sr-only' \}, formatRM\(r\.total, \{ sign: 'none' \}\)\)\);/);
  // 整个档案：小「RM」后面不再接空白开头的字串
  assert.doesNotMatch(statsJs, /h\('small', \{\}, 'RM'\),\s*[`'"]\s/);
  // 右距：摘要金额只缩不放（照它字级的 min() 写法）；分类列跟着大字级放大（÷17 rem）
  assert.match(rule('.stats-sum-v small'), /margin-right:\s*min\(calc\(2rem \/ 17\), 2px\);/);
  assert.match(rule('.stats-row-amount small'), /margin-right:\s*calc\(3rem \/ 17\);/);
});
