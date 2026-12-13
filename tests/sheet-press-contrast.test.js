// 第一批 Task 6c（整理清单二-5 第 3 点；用户 2026-12-13 答 C1 选修，推翻阶段 7「这次不改」的旧裁定）：
// 底部选单（dialogs.js actionSheet）里红色按钮（「删除」「放弃修改」）按下时，红字对按下底色的对比不比换暖色前淡（不追 4.5）。
// 会开出红色选单钮的地方：entry-sheet.js 删除这笔／放弃修改（components.js confirmDiscard）、categories-page.js 删分类（编辑面板与列尾两个入口）、
//   keywords-page.js 删关键词。
// 选单「后面」是什么（Task 6c 审核修正 I-1：上面 5 个流程 × 390／320 宽 × 17／53px 字级 × 浅深，无头 Chrome 实量 40 种）：
//   页面或编辑面板的底 --sky-top（子页面是 --sky-* 渐变）、卡片 --drawer（编辑面板 .entry-card、分类清单 .inset-group）、
//   分类圆标 --icon-bg，以及底下元素的字（面板的红字 --red-text、名字 --ink、说明 --ink-2）。没有一种是主按钮 --btn-bg。
//   字当成「不透明底」算是最坏情况（实际选单组有 30px 模糊，字会被抹开；实拍像素都比公式高）。
// 叠法：后面 → 选单遮罩 .overlay（--dim）→ 选单组 .sheet-group（--sheet-material）→ 按钮按下的底；字＝按钮的 color。
//   选单组的 backdrop-filter（模糊、饱和）只影响透过来的 6%，公式不算。
// 门槛：
//   - 后面是页面底 --sky-top 时：浅 3.99、深 3.53（换暖色前审核量的，出处 docs/redesign-c/cleanup-review-2026-12-13.md 第 13 行；
//     测试执行时不读 docs/，抄成常数）。降低透明度／增加对比度（选单组不透明）也用这两个数。
//   - 每一种叠法：都不能比「同一叠法、按下底换回换暖色前的 --fill」淡（照 tests/fill-clarity.test.js:51-56 的做法现算，PRE 值抄自
//     fill-clarity.test.js:16-19，e7c5154）。
// 按钮的字色、按下底色从 app.css 的规则读（照优先度挑赢的那条），不写死 token 名；规则只认 var(--…)（专案惯例：颜色用 token）。
// 提到 .sheet-button 的规则这支测试都要看得懂：看不懂、或不确定会不会套到选单里的红色钮 → 直接失败（只放行白名单）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter, namesAndValues } from './helpers/css-tokens.js';
import { tokens, parse, over, ratio } from './helpers/contrast.js';

const MIN = { light: 3.99, dark: 3.53 }; // 后面是页面底时，换暖色前（cleanup-review-2026-12-13.md 第 13 行）
// 换暖色前（e7c5154）的 --fill：抄自 tests/fill-clarity.test.js:16-19
const PRE_FILL = { light: 'rgba(120, 120, 128, 0.2)', dark: 'rgba(120, 120, 128, 0.36)' };
// 按下底 vs 没按下底至少要差这么多（看得出被按下）。不是用户定的：是实作者挑的下限，只挡「按下底几乎透明」。
// 参考：换暖色前（PRE 的 --fill）是浅 1.259、深 1.552；6c 修之前（--fill）浅 1.358、深 1.782；修之后（--ink-tint）浅 1.206、深 1.379。
// 用户对「按下要多明显」的答复出来后，这个数要跟着调。
const SEEN_PRESS = 1.15;

// ---------- 读 css（helpers/css-tokens.js 的 css 已去掉 /* */ 注释） ----------
const STATEMENT_AT = /^(?:\s*@(?:charset|import|namespace|layer)\b[^;{}]*;)+\s*$/; // 不带大括号、以分号结束的 @ 规则
const GROUP_AT = /^@(?:media|supports|container|layer)\b/; // 里面是一般规则
/** 所有样式规则：[{ sel, body, media }]（media＝在 @media 等区块里）；@keyframes、@font-face 之类跳过 */
function allRules(src, media = false) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open < 0) {
      assert.ok(src.slice(i).trim() === '' || STATEMENT_AT.test(src.slice(i)), `看不懂的结尾：${src.slice(i, i + 40)}`);
      break;
    }
    let sel = src.slice(i, open).trim();
    // 前面有 @charset "utf-8"; 之类不带大括号的 @ 规则：切掉最后一个分号之前的部分（要是看不懂就失败）
    const semi = sel.lastIndexOf(';');
    if (semi >= 0) {
      assert.ok(STATEMENT_AT.test(sel.slice(0, semi + 1)), `选择器前面有看不懂的分号段（要更新 tests/sheet-press-contrast.test.js）：${sel.slice(0, 60)}`);
      sel = sel.slice(semi + 1).trim();
    }
    let depth = 0; let k = open;
    for (; k < src.length; k++) {
      if (src[k] === '{') depth++;
      else if (src[k] === '}' && --depth === 0) break;
    }
    assert.ok(k < src.length, `大括号没配对：${sel.slice(0, 40)}`);
    const body = src.slice(open + 1, k);
    if (GROUP_AT.test(sel)) out.push(...allRules(body, true));
    else if (!sel.startsWith('@')) out.push({ sel, body, media });
    i = k + 1;
  }
  return out;
}
const RULES = allRules(css);
const topRules = () => RULES.filter((r) => !r.media);
const sheetSel = (sel) => /\.sheet-button\b/.test(sel);
/** 规则内容里某些属性的值（按分号拆，最后一条没写分号也算）；props 是「a|b」形式 */
const decls = (body, props) => body.split(';').map((s) => s.trim()).filter(Boolean)
  .map((s) => [s.slice(0, s.indexOf(':')).trim(), s.slice(s.indexOf(':') + 1).trim()])
  .filter(([p]) => new RegExp(`^(?:${props})$`).test(p)).map(([, v]) => v);

// 选单按钮所在的祖先（dialogs.js actionSheet：.overlay.overlay-sheet.is-visible > .action-sheet > .sheet-group > button.sheet-button）
const ANCESTOR_CLASSES = new Set(['overlay', 'overlay-sheet', 'is-visible', 'action-sheet', 'sheet-group']);
const BUTTON_CLASSES = new Set(['sheet-button', 'is-destructive']);
// 白名单：提到 .sheet-button 但确定不会套到选单组里的红色钮（「取消」是 .sheet-button.sheet-cancel，在选单组外面）
const NOT_RED_BUTTON = (sel) => /\.sheet-cancel\b/.test(sel);
/**
 * 这个选择器（逗号拆开后的一段）会不会套到「选单组里的红色钮」：pressed＝按着（:active）。
 * 只看得懂「类名＋:active、后代空格」。提到 .sheet-button 却看不懂（标签名、> + ~、其他伪类…）、
 * 或类名不在上面两张表里（不确定会不会套用）→ 直接失败；只有白名单可以不套用。
 * 回 null（不套用）或优先度（类名＋伪类个数）。
 */
function applies(sel, pressed) {
  if (!sheetSel(sel) || NOT_RED_BUTTON(sel)) return null;
  const parts = sel.split(/\s+/);
  for (const p of parts) assert.match(p, /^(?:\.[\w-]+)+(?::active)?$/, `看不懂的选择器（要更新 tests/sheet-press-contrast.test.js）：${sel}`);
  const last = parts.pop();
  assert.ok(parts.every((p) => !/:active\b/.test(p)), `祖先上的 :active 看不懂：${sel}`);
  const cls = (s) => s.replace(/:active$/, '').split('.').filter(Boolean);
  const lastCls = cls(last);
  const up = parts.flatMap(cls);
  assert.ok(lastCls.includes('sheet-button') && lastCls.every((c) => BUTTON_CLASSES.has(c)) && up.every((c) => ANCESTOR_CLASSES.has(c)),
    `提到 .sheet-button，但不确定会不会套到选单里的红色钮（要更新测试的类名表或白名单）：${sel}`);
  const active = /:active$/.test(last);
  if (active && !pressed) return null;
  return lastCls.length + up.length + (active ? 1 : 0);
}
/** 选单组里红色钮（按着／没按）某个属性的值：照优先度挑赢的（一样高取后面那条）。没有规则设 → null。 */
function winning(props, pressed) {
  let best = null;
  for (const r of topRules()) {
    for (const s of r.sel.split(',').map((x) => x.trim())) {
      const spec = applies(s, pressed);
      if (spec === null) continue;
      const vals = decls(r.body, props);
      if (!vals.length) continue;
      if (!best || spec >= best.spec) best = { spec, value: vals[vals.length - 1], sel: s };
    }
  }
  return best;
}
const tokenOf = (hit, what) => {
  assert.ok(hit, `找不到设定${what}的规则`);
  const m = hit.value.match(/^var\((--[\w-]+)\)$/);
  assert.ok(m, `${hit.sel} 的${what}要用 token（var(--…)），现在是 ${hit.value}`);
  return m[1];
};

// 降低透明度／增加对比度的那块（选单组材质改不透明）
const opaqueBlock = blockAfter(css, '@media (prefers-contrast: more), (prefers-reduced-transparency: reduce)');
const OPAQUE = { light: namesAndValues(blockAfter(opaqueBlock, ':root {')), dark: namesAndValues(blockAfter(opaqueBlock, ':root[data-theme="dark"] {')) };

// token 名 → 颜色字串（跟着 var(--x) 往下找；ov 里有的名字用 ov 的值）——照 tests/fill-clarity.test.js 的 val／layer
function val(theme, name, ov, depth = 0) {
  if (name in ov) return ov[name];
  const v = tokens[theme][name];
  assert.ok(v !== undefined && depth < 10, `token ${name} (${theme})`);
  const m = v.match(/^var\((--[\w-]+)\)$/);
  return m ? val(theme, m[1], ov, depth + 1) : v;
}
function layer(theme, ov, [base, ...ups]) {
  const b = parse(val(theme, base, ov));
  assert.equal(b.a, 1, `${base} 要不透明`);
  return ups.reduce((bg, n) => { const c = parse(val(theme, n, ov)); return over(bg, c.rgb, c.a); }, b.rgb);
}
/** 红字、按下底 token、没按下的叠色、按下的叠色、换暖色前按下的叠色 */
function press(t, ov, under) {
  const fg = parse(val(t, tokenOf(winning('color', true), '字色'), ov));
  assert.equal(fg.a, 1, '红字要不透明');
  const pressTok = tokenOf(winning('background|background-color', true), '按下底色');
  assert.equal(winning('background|background-color', false), null, '选单按钮没按下时不该有底色规则（量测假设）');
  const plain = layer(t, ov, under);
  const pre = parse(PRE_FILL[t]);
  return { fg, pressTok, plain, pressed: layer(t, ov, [...under, pressTok]), prePressed: over(plain, pre.rgb, pre.a) };
}

// ---------- 后面是页面底（审核量的叠法）：固定门槛 ----------
// [主题, 说明, 选单组底下的叠层（不含按钮）, 覆盖的 token]
const MODES = ['light', 'dark'].flatMap((t) => [
  [t, '一般', ['--sky-top', '--dim', '--sheet-material'], {}],
  [t, '降低透明度／增加对比度（选单组不透明）', ['--sheet-material'], OPAQUE[t]],
]);
for (const [t, what, under, ov] of MODES) {
  test(`${t} ${what}：选单红色钮按下时，红字对按下底色 ≥ 换暖色前 ${MIN[t]}；按下看得出来`, () => {
    const p = press(t, ov, under);
    const r = ratio(p.fg.rgb, p.pressed);
    assert.ok(r >= MIN[t], `${t} ${what}：按下 ${r.toFixed(3)} < ${MIN[t]}（按下底 ${p.pressTok}）`);
    const seen = ratio(p.plain, p.pressed);
    assert.ok(seen >= SEEN_PRESS, `${t} ${what}：按下底 vs 没按下只差 ${seen.toFixed(3)}（要 ≥ ${SEEN_PRESS}）`);
  });
}

// ---------- 选单后面实际出现过的每一种底（I-1 量测表）：不比同叠法的换暖色前淡 ----------
const BEHIND = [
  ['页面／编辑面板 --sky-top', ['--sky-top']],
  ...['--sky-mid', '--sky-low', '--sky-bottom'].map((s) => [`子页面渐变 ${s}`, [s]]),
  ['卡片 --drawer（编辑面板 .entry-card、分类清单 .inset-group）', ['--drawer']],
  ['分类圆标 --icon-bg', ['--icon-bg']],
  ['底下的红字 --red-text（编辑面板「删除这笔」「删除分类」）', ['--red-text']],
  ['底下的字 --ink（分类清单的名字）', ['--ink']],
  ['底下的次要字 --ink-2（叠在卡片上）', ['--drawer', '--ink-2']],
  ['底下的次要字 --ink-2（叠在面板上）', ['--sky-top', '--ink-2']],
];
for (const t of ['light', 'dark']) {
  for (const [what, behind] of BEHIND) {
    test(`${t} 选单后面是${what}：红色钮按下不比同叠法的换暖色前淡；按下看得出来`, () => {
      const p = press(t, {}, [...behind, '--dim', '--sheet-material']);
      const now = ratio(p.fg.rgb, p.pressed);
      const pre = ratio(p.fg.rgb, p.prePressed);
      assert.ok(now >= pre, `${t} ${what}：按下 ${now.toFixed(3)} < 换暖色前 ${pre.toFixed(3)}（按下底 ${p.pressTok}）`);
      const seen = ratio(p.plain, p.pressed);
      assert.ok(seen >= SEEN_PRESS, `${t} ${what}：按下底 vs 没按下只差 ${seen.toFixed(3)}（要 ≥ ${SEEN_PRESS}）`);
    });
  }
}

// ---------- 规则护栏 ----------
test('一般（不是红色）选单按钮的按下样式不变：.sheet-group .sheet-button:active 刚好一条、只写 background: var(--fill)', () => {
  const rs = topRules().filter((r) => r.sel === '.sheet-group .sheet-button:active');
  assert.equal(rs.length, 1, `.sheet-group .sheet-button:active 要刚好一条（现在 ${rs.length} 条）`);
  const ds = rs[0].body.split(';').map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(ds, ['background: var(--fill)'], '.sheet-group .sheet-button:active 的内容');
  // 一般按钮按下时赢的就是这条（没有别的规则把一般按钮的按下底改掉）
  const normal = topRules().flatMap((r) => r.sel.split(',').map((s) => s.trim()))
    .filter((s) => sheetSel(s) && /:active\b/.test(s) && !/is-destructive|sheet-cancel/.test(s));
  assert.deepEqual(normal, ['.sheet-group .sheet-button:active'], '只有这一条管一般选单按钮按下');
});

test('提到 .sheet-button 的规则都看得懂：每一条都判得出会不会套到选单里的红色钮（白名单以外）', () => {
  const sels = topRules().flatMap((r) => r.sel.split(',').map((s) => s.trim())).filter(sheetSel);
  assert.ok(sels.length >= 3, `应该至少读到原本那 3 条（.sheet-button 等），现在 ${sels.length}`);
  for (const s of sels) { applies(s, true); applies(s, false); }
});

test('提到 .sheet-button 的规则（含 @media 里）不准有 opacity、filter（会让字变淡，上面的对比算不到）', () => {
  const bad = RULES.filter((r) => sheetSel(r.sel) && decls(r.body, 'opacity|filter|-webkit-filter').length)
    .map((r) => `${r.media ? '@media 里 ' : ''}${r.sel}`);
  assert.deepEqual(bad, []);
});

test('@media 里没有提到 .sheet-button 的规则（上面只读最外层规则，这里确认没漏）', () => {
  assert.deepEqual(RULES.filter((r) => r.media && r.sel.split(',').some((s) => sheetSel(s.trim()))).map((r) => r.sel), []);
});

test('最外层规则一条都没漏读：读得到档案第一条（token 区块）和选单按钮的几条规则', () => {
  // 第一条 :root（helpers/css-tokens.js 读的 token 区块）：档案前面加了 @charset 之类也要读得到（app.css 不只一条 :root，所以比内容）
  const tokenBody = blockAfter(css, ':root {');
  assert.ok(topRules().some((r) => r.sel === ':root' && r.body === tokenBody), '没读到第一条 :root（token 区块）');
  const sels = new Set(topRules().map((r) => r.sel));
  for (const s of ['.sheet-button', '.sheet-button.is-destructive', '.sheet-group .sheet-button:active']) assert.ok(sels.has(s), `没读到 ${s}`);
});
