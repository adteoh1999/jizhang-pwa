import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  balanceSizeClass, balanceParts, meterText, countText, flowSizeClass,
  HIDE_KEY, MASK, readHidden, writeHidden, cardView, eyeButtonState, floatText, floatSum, flipEnterable, mergeReason, rowTapAllowed, paintCardEarly, enterTargets, newDayKeys, reconcile, syncChildren, pruneBefore,
} from '../js/ui/home.js';
import { rowIconAttr } from '../js/ui/icons.js';

test('balanceSizeClass：整数部分字元数（含 U+2212 与逗号）≤5 / 6–9 / ≥10', () => {
  assert.equal(balanceSizeClass(123450), '');               // 1,234
  assert.equal(balanceSizeClass(-123450), 'is-long');       // −1,234
  assert.equal(balanceSizeClass(1234567), 'is-long');       // 12,345
  assert.equal(balanceSizeClass(123456700), 'is-long');     // 1,234,567
  assert.equal(balanceSizeClass(999999999900), 'is-xlong'); // 9,999,999,999
});

test('balanceSizeClass 边界', () => {
  assert.equal(balanceSizeClass(0), '');                  // 0
  assert.equal(balanceSizeClass(999999), '');             // 9,999（5）
  assert.equal(balanceSizeClass(-99999), '');             // −999（4）
  assert.equal(balanceSizeClass(1000000), 'is-long');     // 10,000（6）
  assert.equal(balanceSizeClass(-999999), 'is-long');     // −9,999（6）
  assert.equal(balanceSizeClass(999999900), 'is-long');   // 9,999,999（9）
  assert.equal(balanceSizeClass(1000000000), 'is-xlong'); // 10,000,000（10）
  assert.equal(balanceSizeClass(-100000000), 'is-xlong'); // −1,000,000（10）
});

test('meterText：三种状态的逐字文案', () => {
  assert.equal(meterText({ state: 'ratio', pct: 68 }), '已花掉收入的 68%');
  assert.equal(meterText({ state: 'ratio', pct: 0 }), '已花掉收入的 0%');
  assert.equal(meterText({ state: 'over', pct: 100 }), '支出已超过收入');
  assert.equal(meterText({ state: 'none', pct: 0 }), '本月还没有收入');
});

test('countText：共 N 笔', () => {
  assert.equal(countText(0), '共 0 笔');
  assert.equal(countText(230), '共 230 笔');
});

test('flowSizeClass：收入 / 支出金额字串 ≥13 字元缩一级', () => {
  assert.equal(flowSizeClass(9999999), '');          // RM 99,999.99（12）
  assert.equal(flowSizeClass(99999999), 'is-small'); // RM 999,999.99（13）
  assert.equal(flowSizeClass(10002345599), 'is-small');
});

test('balanceParts：sign / 整数 / .角，负数 sign 为 U+2212（显示在 RM 之前）', () => {
  assert.deepEqual(balanceParts(123450), { sign: '', int: '1,234', dec: '.50' });
  assert.deepEqual(balanceParts(-5), { sign: '−', int: '0', dec: '.05' });
  assert.deepEqual(balanceParts(0), { sign: '', int: '0', dec: '.00' });
});

test('rowIconAttr：有效分类 → iconKey；已删除 / 未分类 → null', () => {
  assert.equal(rowIconAttr({ icon: 'food', deleted: false }), 'food');
  assert.equal(rowIconAttr({ icon: 'not-a-real-icon', deleted: false }), 'other');
  assert.equal(rowIconAttr({ icon: 'food', deleted: true }), null);
  assert.equal(rowIconAttr(null), null);
  assert.equal(rowIconAttr(undefined), null);
});

test('CSS：窄屏缩级写在同优先级的基础规则之后（靠文件顺序压过）；320 宽圆环缩到 88px', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const narrow = [...css.matchAll(/@media \(max-width: 359px\) \{/g)].map((m) => m.index);
  // 首页两个（下面检查）＋统计页摘要卡一个（v2.4，在文件后面）；改版 C 圆环缩小写进现有区块，不新增（设计 §5.2）
  assert.equal(narrow.length, 3);
  // 基础规则要存在，而且「最后一次出现」也在媒体查询之前（防止以后有人在后面再写一条同名基础规则）
  const after = (rule, i) => assert.ok(css.indexOf(rule) >= 0 && css.lastIndexOf(rule) < i, rule);
  after('\n.home-balance.is-xlong .home-balance-dec {', narrow[0]);   // 顶格＝基础规则（媒体查询里的有缩进）
  after('\n.home-balance-sign {', narrow[0]);
  after('\n.home-balance-cur {', narrow[0]);
  after('\n.home-balance-int {', narrow[0]);
  after('\n.home-balance-dec {', narrow[0]);
  after('\n.home-flow-v.is-small {', narrow[1]);
  after('\n.home-flow-v {', narrow[1]);
  assert.match(css.slice(narrow[0], css.indexOf('\n}', narrow[0])), /\.home-balance\.is-long \.home-balance-int/);
  const n1 = css.slice(narrow[1], css.indexOf('\n}', narrow[1]));
  assert.match(n1, /\.home-flow-v \{/);
  // 圆环（改版 C 设计 §5.2）：mountRing 把大小写在行内的 --rg-s（样式表盖不过），窄屏直接盖 width／height；
  // 里面全是百分比，线宽不用动。偶数：奇数会让半圆窗口落在半个像素上出细缝。
  // .home-card .rg-home 比 .rg 多一个 class，不靠文件顺序（圆环的基础规则写在后面）
  assert.match(n1, /\.home-card \.rg-home \{ width: 88px; height: 88px; \}/);
  // 中间的字跟着缩，一样「只缩不放」min(rem, px)
  assert.match(n1, /\.home-card \.rg-home \.rg-mid b \{ font-size: min\([\d.]+rem, \d+px\); \}/);
  // 上限：圆环 88、线宽 11 → 内圈直径 66。最宽的「999%+」18px 时超出内圈 2.4px（Task 7 无头 Chrome 量），16px 才放得下
  const cap = Number(n1.match(/\.rg-mid b \{ font-size: min\([\d.]+rem, (\d+)px\)/)[1]);
  assert.ok(cap <= 16, `窄屏圆环大字上限 ${cap}px`);
});

// 字开到最大（iPhone 最大约 53px）、手机最窄时，收入、支出的金额要放得进卡片（整理清单第 34 条）；平常大小一点都不变
test('CSS：收入 / 支出的字有上限——320 到 440 宽、字 14 到 53 都不凸出卡片；字 28 以内跟以前一样大', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const body = (sel, from = 0) => { const i = css.indexOf(`\n${sel} {`, from); assert.ok(i >= 0, sel); return css.slice(i, css.indexOf('}', i)); };
  const narrow = body('  .home-flow-v', css.indexOf('\n.home-flow-v.is-small {'));   // 359 以下那块（有缩进）
  const num = (text, re, why) => { const m = re.exec(text); assert.ok(m, why); return Number(m[1]); };
  const FIT = /--fit: calc\(\(100vw - 80px\) \/ ([\d.]+)\);/;   // 80＝画面两边各 16＋卡片两边各 24（7 种宽度都量过）
  const REM = /min\(([\d.]+)rem, var\(--fit\)\)/;
  // 每一级最长的金额，和它在 1px 字时多宽（无头 Chrome 量的）；第二级到 RM 999,999,999.99 都一样宽
  const LOOKS = [
    { cls: '', most: 9999999, wide: 6.58, sel: '.home-flow-v', was: 1, wasNarrow: 0.8824 },
    { cls: 'is-small', most: 19999999998, wide: 9.37, sel: '.home-flow-v.is-small', was: 0.8824, wasNarrow: 0.8824 },
  ];
  for (const { cls, most, wide, sel, was, wasNarrow } of LOOKS) {
    assert.equal(flowSizeClass(most), cls);
    const fit = num(body(sel), FIT, `${sel} 要有 --fit`);
    const rem = num(body(sel), REM, `${sel} 的字级要有上限`);
    assert.ok(fit - wide < 0.1, `${sel} 缩到刚好放得下就好，不要缩过头`);
    const remNarrow = cls ? rem : num(narrow, REM, '窄屏那条的字级也要有上限');   // .is-small 比窄屏那条优先
    for (let w = 320; w <= 440; w += 1) for (let font = 14; font <= 53; font += 1) {
      const base = w < 360 ? remNarrow : rem;
      const px = Math.min(base * font, (w - 80) / fit);
      assert.ok(px * wide <= w - 80, `${sel} ${w} 宽、字 ${font}：${(px * wide).toFixed(1)} 放不进 ${w - 80}`);
      if (font <= 28) assert.equal(px, (w < 360 ? wasNarrow : was) * font, `${sel} ${w} 宽、字 ${font} 要跟以前一样大`);
    }
  }
});

test('CSS：结余卡不用模糊；旧的彩虹光晕与让开逻辑都拿掉', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const gone of ['--halo-', '--glow-dx', 'cqw', '.home-card.is-long']) assert.ok(!css.includes(gone), gone);
  const card = css.slice(css.indexOf('\n.home-card {'), css.indexOf('.home-card-label'));
  assert.ok(!/backdrop-filter|filter:/.test(card));
  assert.match(css, /\.screen\[data-screen="home"\] \{ isolation: isolate; \}/);
  // 包装层不能自己建层叠上下文，否则光球会盖到大标题与「记一笔」上（只检查基础规则，媒体查询里的覆盖不在范围内）
  const wrap = css.slice(css.indexOf('\n.home-card-wrap {'), css.indexOf('\n.home-card-wrap::before'));
  assert.ok(!/isolation|z-index|transform|opacity|filter|contain|will-change|mask|clip-path|mix-blend-mode|perspective/.test(wrap));
  assert.ok(!/position:\s*(fixed|sticky)/.test(wrap));
});

// ---------- 眼睛：隐藏金额 ----------
function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    map: m,
  };
}
const throwing = {
  getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); },
};

test('readHidden / writeHidden：存 \'1\'，显示时删掉键；读写失败当作显示、不抛错', () => {
  const st = memStorage();
  assert.equal(readHidden(st), false);
  writeHidden(st, true);
  assert.equal(st.map.get(HIDE_KEY), '1');
  assert.equal(readHidden(st), true);
  writeHidden(st, false);
  assert.equal(st.map.has(HIDE_KEY), false);
  assert.equal(readHidden(memStorage({ [HIDE_KEY]: 'yes' })), false);
  assert.equal(readHidden(null), false);
  assert.equal(readHidden(throwing), false);
  assert.doesNotThrow(() => writeHidden(throwing, true));
  assert.doesNotThrow(() => writeHidden(null, true));
});

test('cardView 显示：与原本格式相同', () => {
  const v = cardView({ balance: -1234567, income: 100000000, expense: 101234567 }, false);
  assert.equal(v.sign, '\u2212');
  assert.equal(v.int, '12,345');
  assert.equal(v.dec, '.67');
  assert.equal(v.sizeCls, 'is-long');
  assert.equal(v.balSr, '\u2212RM 12,345.67');
  assert.deepEqual(v.income, { text: 'RM 1,000,000.00', sr: 'RM 1,000,000.00', cls: 'is-small' });
  assert.equal(v.expense.text, 'RM 1,012,345.67');
});

test('cardView 隐藏：数字、负号、缩级都不留，读屏读「已隐藏」', () => {
  const big = cardView({ balance: -999999999900, income: 100000000, expense: 101234567 }, true);
  const small = cardView({ balance: 500, income: 500, expense: 0 }, true);
  assert.deepEqual(big, small, '金额大小与正负都看不出来');
  assert.equal(big.sign, '');
  assert.equal(big.int, MASK);
  assert.equal(big.dec, '');
  assert.equal(big.sizeCls, '');
  assert.equal(big.balSr, '已隐藏');
  for (const f of [big.income, big.expense]) assert.deepEqual(f, { text: `RM ${MASK}`, sr: '已隐藏', cls: '' });
  const { fill, ...ringRest } = big.ring;   // 填满比例固定 0（下面另外检查），其余不能有数字
  assert.equal(fill, 0);
  assert.ok(!/\d/.test(JSON.stringify({ ...big, ring: ringRest })), '不能有任何数字');
  // 圆环（改版 C）：一般 / 超支 / 收入 0 三种情况隐藏后完全一样（看不出结余正负，也不露超支）
  const ratio = cardView({ balance: 3200, income: 10000, expense: 6800 }, true);
  const none = cardView({ balance: 0, income: 0, expense: 0 }, true);
  const over = cardView({ balance: -500, income: 100, expense: 600 }, true);
  for (const v of [ratio, none, over]) assert.deepEqual(v, big);
  assert.deepEqual(big.ring, { mode: 'hidden', fill: 0, big: '••%', small: '已花', label: '花费比例已隐藏' });
});

test('cardView 显示：圆环栏位（mode、fill、big、small、label），读屏句子跟原本相同', () => {
  assert.deepEqual(cardView({ balance: 3200, income: 10000, expense: 6800 }, false).ring,
    { mode: 'ratio', fill: 0.68, big: '68%', small: '已花', label: '已花掉收入的 68%' });
  assert.deepEqual(cardView({ balance: 0, income: 0, expense: 0 }, false).ring,
    { mode: 'zero', fill: 0, big: '—', small: '还没收入', label: '本月还没有收入' });
  assert.deepEqual(cardView({ balance: -500, income: 100, expense: 600 }, false).ring,
    { mode: 'over', fill: 1, big: '600%', small: '超支', label: '支出已超过收入' });
});

// 从 tests/meter-gradient.test.js 搬来（Task 2 清单：功能，跟「cardView 隐藏」同组）
test('cardView：隐藏不露超支——只有显示金额且超支时 ring.mode 才是 over；隐藏时一律 hidden', () => {
  const cases = [
    [{ balance: -500, income: 100, expense: 600 }, false, 'over'],
    [{ balance: 3200, income: 10000, expense: 6800 }, false, 'ratio'],
    [{ balance: 0, income: 10000, expense: 10000 }, false, 'ratio'],
    [{ balance: 0, income: 0, expense: 0 }, false, 'zero'],
    [{ balance: -500, income: 0, expense: 500 }, false, 'zero'],
    [{ balance: -500, income: 100, expense: 600 }, true, 'hidden'],
    [{ balance: 3200, income: 10000, expense: 6800 }, true, 'hidden'],
    [{ balance: -500, income: 0, expense: 500 }, true, 'hidden'],
  ];
  for (const [s, hidden, want] of cases) assert.equal(cardView(s, hidden).ring.mode, want, JSON.stringify([s, hidden]));
});

test('超支才显示「支出已超过收入」、隐藏时不显示（跟圆环用同一个 cardView 结果）', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8')
    .split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');   // 只剩注释提到也不能过
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // 一开始就藏着；字固定
  assert.match(js, /const overNote = h\('p', \{ class: 'home-over-note', 'aria-hidden': 'true', hidden: true \}, '支出已超过收入'\);/);
  // paintCard：看 cardView 的 ring.mode——隐藏时 mode 是 hidden（上一条测试），所以超支也不显示
  const pc = js.slice(js.indexOf('function paintCard('), js.indexOf('function setHidden('));
  assert.ok(pc.length > 0, 'paintCard 写在 setHidden 前面');
  const iView = pc.indexOf('const v = cardView(lastSummary, hidden, cardWord);');
  const iNote = pc.indexOf("overNote.hidden = v.ring.mode !== 'over';");
  assert.ok(iView >= 0 && iNote > iView, '用同一个 v 决定显示');
  assert.equal(js.split('overNote.hidden').length - 1, 1, '只有这一处改它');
  // 卡上专用红字（对比见 tests/green-card.test.js）
  const note = css.slice(css.indexOf('\n.home-over-note {'));
  assert.ok(css.includes('\n.home-over-note {'), '要有 .home-over-note 规则');
  assert.match(note.slice(0, note.indexOf('}')), /color:\s*var\(--over-text\)/);
});

// 从 tests/meter-gradient.test.js 搬来（Task 2 清单：账单收入颜色）
test('CSS：账单列表的收入金额用 --income', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.home-row-amount\.is-income \{[^}]*color:\s*var\(--income\)/);
});

test('eyeButtonState：标签说「按了会怎样」', () => {
  assert.deepEqual(eyeButtonState(false), { label: '隐藏金额', icon: 'eye' });
  assert.deepEqual(eyeButtonState(true), { label: '显示金额', icon: 'eye-off' });
});

test('一次记了好几笔：飘的是加起来的；一笔照旧，刚好抵掉就不飘', async () => {
  const out = (n) => ({ kind: 'expense', amount_minor: n }), inc = (n) => ({ kind: 'income', amount_minor: n });
  const say = (...txs) => { const sum = floatSum(txs); return sum && floatText(sum); };
  assert.deepEqual([say(out(1800)), say(out(8000), out(650), out(1800)), say(inc(300000), out(1200)), say(out(500), inc(500)), say()],
    ['\u2212RM 18.00', '\u2212RM 104.50', '+RM 2,988.00', null, null]);
  const home = (await import('node:fs')).readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  assert.match(home, /function floatUp\(tx\) \{\s*if \(!tx\) return;/, '没有要飘的就不画');
  assert.match(home, /if \(anim\) floatUp\(floatSum\(floats\.map\(\(id\) => all\.find\(\(t\) => t\.id === id\)\)\.filter\(\(tx\) => tx && monthOf\(tx\.occurred_on\) === view\.month\)\)\);/);
});

test('floatText：收入 +RM、支出 U+2212 RM', () => {
  assert.equal(floatText({ kind: 'income', amount_minor: 480000 }), '+RM 4,800.00');
  assert.equal(floatText({ kind: 'expense', amount_minor: 3800 }), '\u2212RM 38.00');
});

test('CSS：收入 / 支出滚轮的格高等于那一行的行高（卡片高度不会因滚动改变）', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const v = css.slice(css.indexOf('\n.home-flow-v {'));
  const lh = v.slice(0, v.indexOf('}')).match(/font:\s*\d+\s+[^/]+\/([\d.]+)\s/)[1];
  assert.match(css, new RegExp(`\\.home-flow-v \\.roll \\{[^}]*--roll-h:\\s*${lh.replace('.', '\\.')}em`));
});

test('paintCardEarly：没有浮层且有待画变动才先画卡片', () => {
  assert.equal(paintCardEarly({ depth: 0, pendingReason: 'data' }), true);
  assert.equal(paintCardEarly({ depth: 1, pendingReason: 'data' }), false);
  assert.equal(paintCardEarly({ depth: 0, pendingReason: null }), false);
});

test('home.js：卡片可以在浮层关掉时先画，列表只在 whenIdle 里画', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  const i = js.indexOf('onDepthChange(');
  assert.ok(i >= 0, '要监听 onDepthChange');
  const cb = js.slice(i, js.indexOf('\n  });', i));
  assert.match(cb, /paintCardEarly\(/);
  assert.match(cb, /updateCard\(/);
  assert.ok(!/flushRender\(|render\(/.test(cb), 'onDepthChange 里不能画列表');
  const rr = js.slice(js.indexOf('function requestRender('), js.indexOf('function flushRender('));
  assert.match(rr, /!isIdle\(\) && paintCardEarly\(/);
  const iEarly = rr.indexOf('updateCard(');
  assert.ok(iEarly >= 0 && iEarly < rr.indexOf('if (dragging > 0)'), '先画卡片在拖动判断之前');
  assert.match(rr.slice(rr.lastIndexOf('\n', iEarly), iEarly), /try \{/, '先画卡片出错不能挡住列表排队');
  assert.match(rr, /whenIdle\(\(\) => \{[\s\S]*flushRender\(\);/);
  // 隐藏金额：updateCard 用 shouldAnimateCard 决定动不动；只有要动才取飘字
  const uc = js.slice(js.indexOf('function updateCard('), js.indexOf('function paintCard('));
  assert.ok(uc.length > 0, '要有 updateCard（写在 paintCard 前面）');
  assert.match(uc, /shouldAnimateCard\(/);
  // 资料变动就取走飘字标记（隐藏时也取，免得之后误飘旧金额），只有 anim 才真的飘
  assert.match(uc, /const floats = [^\n]*takeFloats\(\)/);
  assert.ok(!/if \(anim\)[^\n]*takeFloats\(\)/.test(uc), '不能只在 anim 时才取');
  assert.match(uc, /if \(anim\)[^\n]*floats/);
  assert.ok(!/takeJustAdded|markJustAdded/.test(js), '旧标记已移除');
});

test('home.js：重画时机只有一个来源（whenIdle），拖动结束也走 requestRender', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  assert.ok(!/depth\(\)\s*>\s*0\)\s*\{\s*\n\s*if \(!idleQueued/.test(js) && !/if \(depth\(\) > 0\) \{\s*\n\s*if \(!idleQueued\)/.test(js), 'requestRender 不能自己判断 depth');
  assert.ok(!/renderPending && dragging === 0\) flushRender\(\)/.test(js), '拖动结束不能直接画');
  assert.match(js, /if \(pendingReason === null\) return;/);
});

test('home.js：切换眼睛时停掉金额动画、移除飘字，但不碰眼睛按钮', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  const body = js.slice(js.indexOf('function setHidden('), js.indexOf('function floatUp('));
  assert.match(body, /\.home-float/);
  assert.ok(!/cancelAnims\(summary, \{ subtree: true \}\)/.test(body), '整张卡一起取消会连眼睛按钮的过渡也取消');
});

test('CSS：飘字在标签那一行（眼睛左边），不压在结余数字上', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const blockOf = (src, marker) => { const i = src.indexOf(marker); assert.ok(i >= 0, marker); return src.slice(i, src.indexOf('}', i)); };
  const f = css.slice(css.indexOf('\n.home-card > .home-float {'));
  const body = f.slice(0, f.indexOf('}'));
  // 卡片上内距 21px、标签行高 20px → 标签中线 31px；飘字一行 22px（headline），top 20 → 中线 31，跟标签同一行
  // Task 20-4 ⑬：top 改成 rem 算式（17px 时 20；大字级跟着那一行，对齐检查在 float-align.test.js）
  assert.match(blockOf(css, '\n.home-card {'), /padding:\s*21px 24px 24px;/);
  assert.match(body, /top:\s*calc\(21px \+ 1rem \* 10 \/ 17 - 1rem \* 11 \/ 17\);/);
  assert.match(body, /right:\s*60px/);
  // 不压到眼睛：眼睛（44 宽）右距＋44 ≤ 飘字右距
  const eyeRight = Number(blockOf(css, '\n.home-card > .home-eye {').match(/\bright:\s*(\d+)px/)[1]);
  assert.ok(eyeRight + 44 <= 60, `眼睛右距 ${eyeRight}`);
});

// ---------- 阶段 4 样品对照（cmp4）：柠檬卡上半段跟样品 v3 一样（390×844、字级 17 时差 ≤0.25px） ----------
const cmp4Css = async () => {
  const { readFileSync } = await import('node:fs');
  return readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
};
const cmp4Block = (src, marker) => {
  const i = src.indexOf(marker);
  assert.ok(i >= 0, marker);
  const j = src.indexOf('}', i);
  assert.ok(j > i, `${marker} 没有结尾`);
  return src.slice(i, j);
};

test('CSS：版面左右边距一律 16（样品 v3；用户 2026-12-02 决定 d），宽屏不再改成 20', async () => {
  const css = await cmp4Css();
  const decls = [...css.matchAll(/--margin:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.deepEqual(decls, ['16px'], `--margin 只宣告一次、值 16px：${decls.join(', ')}`);
});

test('CSS：柠檬卡上距 6；「本月结余」行高 20/17rem、眼睛 top 10/17rem − 1（17px 时 9，跟那一行同一条中线）', async () => {
  const css = await cmp4Css();
  assert.match(cmp4Block(css, '\n.home-card-wrap {'), /margin-top:\s*6px;/);
  assert.match(cmp4Block(css, '\n.month-switch {'), /margin-bottom:\s*4px;/);
  const label = cmp4Block(css, '\n.home-card-label {');
  const iFont = label.search(/font:\s*600 0\.8235rem /);
  const iLh = label.search(/line-height:\s*calc\(1rem \* 20 \/ 17\);/);
  assert.ok(iFont >= 0 && iLh > iFont, label);   // 行高写在 font 简写后面
  // 眼睛 top＝行高的一半、同一条 rem 算式（Task 20-3 R3-4：大字级时跟着那一行往下；17px 时 9，对齐检查在 eye-align.test.js）
  assert.match(cmp4Block(css, '\n.home-card > .home-eye {'), /\btop:\s*calc\(1rem \* 10 \/ 17 - 1px\);/);
});

test('CSS：结余金额字级 50/24（÷17 的 rem）、上限 56/27；窄屏一般档同倍数、上限 44/21；RM 不加字距；上距 −3（看起来离标签 8）；超支负号 −6', async () => {
  const css = await cmp4Css();
  assert.match(cmp4Block(css, '\n.home-balance-int {'), /font:\s*600 min\(calc\(1rem \* 2\.9412\), 56px\)\/1 var\(--font-family\);/);
  assert.match(cmp4Block(css, '\n.home-balance-dec {'), /font:\s*600 min\(calc\(1rem \* 1\.4118\), 27px\)\/1 var\(--font-family\);/);
  const i = css.indexOf('@media (max-width: 359px) {');
  assert.ok(i >= 0);
  const narrow = css.slice(i, css.indexOf('\n}', i));
  assert.match(narrow, /\n {2}\.home-balance-int \{ font-size: min\(calc\(1rem \* 2\.9412\), 44px\); \}/);
  assert.match(narrow, /\n {2}\.home-balance-dec \{ font-size: min\(calc\(1rem \* 1\.4118\), 21px\); \}/);
  assert.ok(!/letter-spacing/.test(cmp4Block(css, '\n.home-balance-cur {')), 'RM 不加字距（样品 normal）');
  assert.match(cmp4Block(css, '\n.home-balance {'), /margin-top:\s*-3px;/);
  // 负号跟 RM 连在一起：抵掉 flex 间距 6px
  assert.match(cmp4Block(css, '\n.home-balance {'), /column-gap:\s*6px;/);
  assert.match(cmp4Block(css, '\n.home-balance-sign {'), /margin-right:\s*-6px;/);
});

test('CSS：结余的非数字段（逗号、小数点、••••）行高＝滚轮格高：隐藏金额时那一行不变矮、基线不跳', async () => {
  const css = await cmp4Css();
  assert.match(cmp4Block(css, '\n.home-balance .roll > span {'), /line-height:\s*var\(--roll-h\);/);
});

test('flipEnterable：只有「资料变动」的新列会滑入；显示更多、从背景回来、首次不会', () => {
  assert.equal(flipEnterable('data', false), true);
  assert.equal(flipEnterable('more', false), false);
  assert.equal(flipEnterable('wake', false), false);
  assert.equal(flipEnterable('data', true), false);
});

test('home.js：列与日期区块带 data-flip，render 前后量位置；左滑删除先滑出才删', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  assert.match(js, /'data-flip': `t\$\{tx\.id\}`/);
  assert.match(js, /'data-flip': `d\$\{date\}`/);
  assert.match(js, /snapshotTops\(list\)/);
  assert.match(js, /playFlip\(list,/);
  const del = js.slice(js.indexOf('function deleteRow('), js.indexOf('function attachSwipe('));
  assert.ok(del.indexOf('slideOut') >= 0 && del.indexOf('store.deleteTransaction') >= 0);
  assert.ok(del.indexOf('slideOut') < del.indexOf('store.deleteTransaction'), '要先滑出再删除');
  assert.match(del, /if \(rec\.deleting\) return;/);
  assert.match(del, /cancelAnims\(rec\.el, \{ id: 'row-out' \}\)/);
  // 删除成功就把旧 rec 从 rows 拿掉：之后撤销一定建新节点（旧节点停在透明）
  assert.match(del, /if \(rows\.get\(id\) === rec\) rows\.delete\(id\);/);
  const render = js.slice(js.indexOf('function render('), js.indexOf('function setOffset('));
  const iSnap = render.indexOf('snapshotTops(list)');
  const iMove = render.indexOf('syncChildren(');
  assert.ok(iSnap >= 0 && iMove > iSnap, '先量位置再搬节点');
  assert.ok(render.indexOf('window.scrollTo(0, scrollY)') < render.indexOf('playFlip(list,'));
  // 只有这次新出现的列（或新的日期区块）才滑入
  assert.match(render, /addedKeys\.has\(key\)/);
});

test('home.js：滑出中的列不能再打开编辑；首页隐藏时不做 FLIP；滑出有保险计时', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  const click = js.slice(js.indexOf('function onRowClick('), js.indexOf('function onRowClick(') + 300);
  assert.match(click, /if \(rec\.deleting\) return;/);
  assert.match(js, /list\.closest\('\[hidden\]'\)/);
  const out = js.slice(js.indexOf('function slideOut('), js.indexOf('function deleteRow('));
  assert.match(out, /setTimeout\(/);
});

test('mergeReason：多次变动合并，data 优先', () => {
  assert.equal(mergeReason(null, 'wake'), 'wake');
  assert.equal(mergeReason('wake', 'data'), 'data');
  assert.equal(mergeReason('data', 'more'), 'data');
  assert.equal(mergeReason('more', 'wake'), 'more');
});

test('rowTapAllowed：有还没画上去的变动时，不能点列（会拿到旧资料）', () => {
  assert.equal(rowTapAllowed(null), true);
  assert.equal(rowTapAllowed('data'), false);
  assert.equal(rowTapAllowed('wake'), false);
});

test('enterTargets 新区块只动区块', () => {
  assert.deepEqual(enterTargets([
    { rowKey: 't1', dayKey: 'd2026-11-22' }, { rowKey: 't2', dayKey: 'd2026-11-22' },
  ], new Set(['d2026-11-22'])), ['d2026-11-22']);
});

test('enterTargets 旧区块动列', () => {
  assert.deepEqual(enterTargets([{ rowKey: 't1', dayKey: 'd2026-11-20' }], new Set()), ['t1']);
  assert.deepEqual(enterTargets([], new Set(['d2026-11-20'])), []);
});

test('home.js：本机刚存 → 不量位置、不补位，只让新的一笔进场；标记一律在提前 return 之前取走', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  const render = js.slice(js.indexOf('function render('), js.indexOf('function setOffset('));
  const iTake = render.indexOf('const local = takeSavedForList();');
  const iEmpty = render.indexOf('if (monthTx.length === 0)');
  assert.ok(iTake >= 0 && iEmpty > iTake, 'takeSavedForList 在空列表提前 return 之前');
  assert.ok(!/\bif \(/.test(render.slice(0, iTake)), 'takeSavedForList 之前没有任何 if（无条件）');
  // v3.8：动画判断收进 listAnim（本机刚存 → 'enter'、其他资料变动 → 'flip'；月份变了不补位）
  assert.match(render, /const before = mode === 'flip' && /);
  const iBranch = render.indexOf("} else if (mode === 'enter'");
  assert.ok(iBranch >= 0, '本机刚存的进场分支');
  const branch = render.slice(iBranch);
  assert.match(branch, /^\} else if \(mode === 'enter' && !list\.closest\('\[hidden\]'\)\)/, '首页不在画面上不播');
  assert.match(branch, /enterTargets\(/);
  assert.match(branch, /playEnter\(/, '进场用共用的 playEnter（含减弱动态、取消旧动画）');
  assert.ok(!/querySelector\(/.test(branch), '不用 id 拼选择器');
  // 新区块：和上一次画出的日期比；每次 render 都更新（不在本机刚存的分支里），空列表时重设
  const iNew = render.indexOf('newDayKeys(days, lastDays)');
  const iSet = render.indexOf('lastDays = days;');
  assert.ok(iNew >= 0 && iSet > iNew && iSet < iBranch, '先算新区块再更新 lastDays，且在分支之外');
  assert.ok(render.slice(iEmpty, render.indexOf('return;', iEmpty)).includes('lastDays = new Set()'), '空列表时重设');
});

test('home.js：点到旧列先补画，再确认还是同一列', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  for (const name of ['function onRowClick(', 'function deleteRow(']) {
    const i = js.indexOf(name);
    assert.ok(i >= 0, name);
    const body = js.slice(i, js.indexOf('\n  }\n', i));
    const iFlush = body.indexOf('flushRender()');
    assert.ok(iFlush >= 0, `${name} 要先补画`);
    const iTap = body.indexOf('rowTapAllowed(');
    const iDel = body.indexOf('if (rec.deleting) return;');
    assert.ok(iTap > iFlush, `${name}：补画要在 rowTapAllowed 之前（否则补画永远跑不到）`);
    assert.ok(iDel >= 0 && iDel < iFlush, `${name}：删除中先挡掉`);
    assert.match(body.slice(0, iFlush), /pendingReason !== null && dragging === 0/);
    assert.match(body.slice(iFlush), /rows\.get\(rec\.id\) !== rec\) return/);
  }
  const click = js.slice(js.indexOf('function onRowClick('), js.indexOf('function slideOut('));
  assert.ok(!/await/.test(click), 'openEntrySheet 必须同步呼叫');
});

test('newDayKeys：这次有、上一次没有的日期区块', () => {
  assert.deepEqual([...newDayKeys(new Set(['d1', 'd2']), new Set(['d2']))], ['d1']);
  assert.equal(newDayKeys(new Set(['d1']), new Set(['d1'])).size, 0);
  assert.deepEqual([...newDayKeys(new Set(['d1']), new Set())], ['d1']);
});

// 套用 reconcile 的结果到阵列（模拟 DOM 的 remove / insertBefore）
function applyOps(current, { remove, moves }) {
  const a = current.filter((k) => !remove.includes(k));
  for (const [key, before] of moves) {
    const i = a.indexOf(key);
    if (i >= 0) a.splice(i, 1);
    if (before === null) a.push(key);
    else { const j = a.indexOf(before); assert.ok(j >= 0, `before ${before} 不在容器里`); a.splice(j, 0, key); }
  }
  return a;
}

test('reconcile 不变', () => {
  assert.deepEqual(reconcile(['a', 'b', 'c'], ['a', 'b', 'c']), { remove: [], moves: [] });
});

test('reconcile 顶端插入只动一个', () => {
  assert.deepEqual(reconcile(['b', 'c'], ['a', 'b', 'c']), { remove: [], moves: [['a', 'b']] });
});

test('reconcile 删除中间', () => {
  assert.deepEqual(reconcile(['a', 'b', 'c'], ['a', 'c']), { remove: ['b'], moves: [] });
});

test('reconcile 尾端新增', () => {
  assert.deepEqual(reconcile(['a'], ['a', 'b']), { remove: [], moves: [['b', null]] });
});

test('reconcile 换位与混合：套用后等于 next', () => {
  for (const [cur, next] of [
    [['a', 'b', 'c'], ['c', 'a', 'b']],
    [['a', 'b', 'c'], ['a', 'c', 'b']],
    [['a', 'b', 'c', 'd'], ['d', 'x', 'b']],
    [[], ['a', 'b']],
    [['a', 'b'], []],
  ]) {
    const ops = reconcile(cur, next);
    assert.deepEqual(applyOps(cur, ops), next, `${cur} → ${next}`);
  }
  assert.equal(reconcile(['a', 'b', 'c'], ['c', 'a', 'b']).moves.length, 1, '最后一个移到最前只动一次');
});

test('home.js：列表按日期区块重用节点，不再整个重建', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  const render = js.slice(js.indexOf('function render('), js.indexOf('function setOffset('));
  assert.ok(!/list\.replaceChildren\(\.\.\.frag\)/.test(render), '不能整个重建');
  const iEmpty = render.indexOf('if (monthTx.length === 0)');
  const emptyEnd = render.indexOf('return;', iEmpty);
  assert.equal((render.match(/list\.replaceChildren\(/g) || []).length, 1, '只有空列表分支会 replaceChildren');
  assert.ok(render.indexOf('list.replaceChildren(') < emptyEnd);
  assert.match(render, /if \(!d\) \{ d = buildDay\(/, '日期区块只在没有时才建');
  assert.equal((render.match(/buildDay\(/g) || []).length, 1);
  assert.ok((render.match(/syncChildren\(/g) || []).length >= 2, '日期区块与区块内的列都用 syncChildren（reconcile）');
  const iOn = render.indexOf('rendering = true;');
  const iOff = render.indexOf('rendering = false;');
  const iSync = render.indexOf('syncChildren(');
  assert.ok(iOn >= 0 && iSync > iOn && iOff > iSync, 'rendering 旗标包住搬动');
  assert.match(js, /const dayRecs = new Map\(\)/);
});

// 极简假 DOM：children 阵列、insertBefore 会把节点从原本的父层搬走、remove 自己脱离
function fakeEl(key) {
  const el = { dataset: { flip: key }, parent: null, remove() { if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1); el.parent = null; } };
  return el;
}
function fakeBox(els = []) {
  const box = { children: [], insertBefore(el, ref) {
    el.remove();
    const i = ref === null ? box.children.length : box.children.indexOf(ref);
    assert.ok(i >= 0, 'insertBefore 的 ref 不是子节点（真 DOM 会抛 NotFoundError）');
    box.children.splice(i, 0, el); el.parent = box;
  } };
  for (const el of els) box.insertBefore(el, null);
  return box;
}

test('syncChildren：同 key 的旧节点（删除后撤销、还没重画）被换成新节点', () => {
  const a = fakeEl('ta'); const oldB = fakeEl('tb'); const c = fakeEl('tc');
  const box = fakeBox([a, oldB, c]);
  const newB = fakeEl('tb');
  const map = { ta: a, tb: newB, tc: c };
  syncChildren(box, ['ta', 'tb', 'tc'], (k) => map[k]);
  assert.deepEqual(box.children, [a, newB, c]);
  assert.equal(oldB.parent, null);
});

test('syncChildren：没有 key 的节点（空列表提示）会被拿掉；列在区块之间搬动', () => {
  const empty = { dataset: {}, parent: null, remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; } };
  const list = fakeBox([empty]);
  const d1 = fakeEl('d1');
  syncChildren(list, ['d1'], (k) => ({ d1 }[k]));
  assert.deepEqual(list.children, [d1]);
  const x = fakeEl('tx');
  const u1 = fakeBox([x]); const u2 = fakeBox([]);
  syncChildren(u2, ['tx'], (k) => ({ tx: x }[k]));   // 新区块先处理：x 搬过去
  syncChildren(u1, [], (k) => ({ tx: x }[k]));       // 旧区块后处理：不能把 x 从新区块拿掉
  assert.deepEqual(u2.children, [x]);
  assert.deepEqual(u1.children, []);
});

test('reconcile 穷举：4 个 key 的所有子集排列，套用后都等于 next', () => {
  const keys = ['a', 'b', 'c', 'd'];
  const perms = (arr) => (arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perms([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p])));
  const subsets = [];
  for (let m = 0; m < 16; m++) subsets.push(keys.filter((_, i) => m & (1 << i)));
  const all = subsets.flatMap(perms);
  for (const cur of perms(keys)) for (const next of all) {
    assert.deepEqual(applyOps(cur, reconcile(cur, next)), next, `${cur} → ${next}`);
  }
});

test('pruneBefore：拿掉已不在 rows 的列（透明旧列），日期区块保留', () => {
  const before = new Map([['ta', 1], ['tb', 2], ['d2026-11-22', 0]]);
  pruneBefore(before, (id) => id === 'a');
  assert.deepEqual([...before.keys()], ['ta', 'd2026-11-22']);
});

test('home.js：量完位置就修剪旧列', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  const render = js.slice(js.indexOf('function render('), js.indexOf('function setOffset('));
  const iSnap = render.indexOf('snapshotTops(list)');
  const iPrune = render.indexOf('pruneBefore(before');
  assert.ok(iSnap >= 0 && iPrune > iSnap && iPrune < render.indexOf('rendering = true;'), '量完、搬动之前修剪');
});
