// 第一批 Task 6c（整理清单二-5 第 3 点；用户 2026-12-13 答 C1 选修，推翻阶段 7「这次不改」的旧裁定）：
// 「删除这笔记录？」底部选单（entry-sheet.js confirmDelete → dialogs.js actionSheet）里红色「删除」按下时，
// 红字对按下底色的对比不比换暖色前淡（不追 4.5）。
// 门槛＝换暖色前的对比：浅 3.99、深 3.53（出处：docs/redesign-c/cleanup-review-2026-12-13.md 第 13 行，阶段 7 审核量的；
// 测试执行时不读 docs/，抄成常数）。换暖色后、修之前量到的是浅 3.68、深 3.1。
// 叠层（无头 Chrome 照 App 流程实量，Task 6 Step 0）：编辑面板 .modal-sheet（--sky-top，不透明）→ 选单遮罩 .overlay（--dim）
//   → 选单组 .sheet-group（--sheet-material）→ 按钮按下的底；字＝按钮的 color。
//   选单组的 backdrop-filter（模糊、饱和）只影响透过来的 6%，公式不算（实拍像素跟公式差 ≤ 0.03）。
// 降低透明度／增加对比度：选单组改成不透明（app.css 那块 @media 的 --sheet-material），也一起算。
// 按钮的字色、按下底色从 app.css 的规则读（照优先度挑赢的那条），不写死 token 名；规则只认 var(--…)（专案惯例：颜色用 token）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter, namesAndValues } from './helpers/css-tokens.js';
import { tokens, parse, over, ratio } from './helpers/contrast.js';

const MIN = { light: 3.99, dark: 3.53 }; // 换暖色前（cleanup-review-2026-12-13.md 第 13 行）
const SEEN_PRESS = 1.15; // 按下底 vs 没按下底至少要差这么多（看得出被按下；我自己定的，修之前是浅 1.36、深 1.78）

// ---------- 读 css（helpers/css-tokens.js 的 css 已去掉 /* */ 注释） ----------
/** 最外层的规则（不含 @media 里的）：[{ sel, body, at }] */
function topRules(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open < 0) break;
    const sel = src.slice(i, open).trim();
    let depth = 0; let k = open;
    for (; k < src.length; k++) {
      if (src[k] === '{') depth++;
      else if (src[k] === '}' && --depth === 0) break;
    }
    assert.ok(k < src.length, `大括号没配对：${sel.slice(0, 40)}`);
    if (!sel.startsWith('@')) out.push({ sel, body: src.slice(open + 1, k), at: open });
    i = k + 1;
  }
  return out;
}
/** 所有最内层的规则（含 @media 里的）：「选择器 { 没有大括号的内容 }」 */
const innerRules = (src) => [...src.matchAll(/(?<=^|[{}])\s*([^{}@]+?)\s*\{([^{}]*)\}/g)].map((m) => ({ sel: m[1], body: m[2] }));
/** 规则内容里某些属性的值（按分号拆，最后一条没写分号也算）；props 是「a|b」形式 */
const decls = (body, props) => body.split(';').map((s) => s.trim()).filter(Boolean)
  .map((s) => [s.slice(0, s.indexOf(':')).trim(), s.slice(s.indexOf(':') + 1).trim()])
  .filter(([p]) => new RegExp(`^(?:${props})$`).test(p)).map(([, v]) => v);

// 选单按钮所在的祖先（dialogs.js actionSheet：.overlay.overlay-sheet.is-visible > .action-sheet > .sheet-group > button.sheet-button）
const ANCESTOR_CLASSES = new Set(['overlay', 'overlay-sheet', 'is-visible', 'action-sheet', 'sheet-group']);
const BUTTON_CLASSES = new Set(['sheet-button', 'is-destructive']);
/**
 * 这个选择器（逗号拆开后的一段）会不会套到「选单组里的红色删除钮」：pressed＝按着（:active）。
 * 只看得懂「类名＋:active、后代空格」；提到 .sheet-button 却有看不懂的写法 → 直接失败（请更新这支测试）。
 * 回 null（不套用）或优先度（类名＋伪类个数）。
 */
function applies(sel, pressed) {
  if (!/\.sheet-button\b/.test(sel)) return null;
  assert.ok(!/[>+~[(*#]|::|:(?!active\b)/.test(sel), `看不懂的选择器（要更新 tests/sheet-press-contrast.test.js）：${sel}`);
  const parts = sel.split(/\s+/);
  const last = parts.pop();
  const active = /:active\b/.test(last);
  if (active && !pressed) return null;
  const cls = (s) => s.replace(/:active\b/g, '').split('.').filter(Boolean);
  const lastCls = cls(last);
  if (!lastCls.includes('sheet-button') || !lastCls.every((c) => BUTTON_CLASSES.has(c))) return null;
  assert.ok(parts.every((p) => !/:active\b/.test(p)), `祖先上的 :active 看不懂：${sel}`);
  const up = parts.flatMap(cls);
  if (!up.every((c) => ANCESTOR_CLASSES.has(c))) return null;
  return lastCls.length + up.length + (active ? 1 : 0);
}
/** 选单组里红色删除钮（按着／没按）某个属性的值：照优先度挑赢的（一样高取后面那条）。没有规则设 → null。 */
function winning(props, pressed) {
  let best = null;
  for (const r of topRules(css)) {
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

// [主题, 说明, 选单组底下的叠层（不含按钮）, 覆盖的 token]
const MODES = ['light', 'dark'].flatMap((t) => [
  [t, '一般', ['--sky-top', '--dim', '--sheet-material'], {}],
  [t, '降低透明度／增加对比度（选单组不透明）', ['--sheet-material'], OPAQUE[t]],
]);

for (const [t, what, under, ov] of MODES) {
  test(`${t} ${what}：选单红色「删除」按下时，红字对按下底色 ≥ 换暖色前 ${MIN[t]}；按下看得出来`, () => {
    const fg = parse(val(t, tokenOf(winning('color', true), '字色'), ov));
    assert.equal(fg.a, 1, '红字要不透明');
    const pressTok = tokenOf(winning('background|background-color', true), '按下底色');
    const plain = layer(t, ov, under);
    const pressed = layer(t, ov, [...under, pressTok]);
    const r = ratio(fg.rgb, pressed);
    assert.ok(r >= MIN[t], `${t} ${what}：按下 ${r.toFixed(3)} < ${MIN[t]}（按下底 ${pressTok}）`);
    // 没按下时按钮没有底（只有选单组），按下的底要看得出来
    assert.equal(winning('background|background-color', false), null, '选单按钮没按下时不该有底色规则（量测假设）');
    const seen = ratio(plain, pressed);
    assert.ok(seen >= SEEN_PRESS, `${t} ${what}：按下底 vs 没按下只差 ${seen.toFixed(3)}（要 ≥ ${SEEN_PRESS}）`);
  });
}

test('一般（不是红色）选单按钮的按下样式不变：.sheet-group .sheet-button:active 刚好一条、只写 background: var(--fill)', () => {
  const rs = topRules(css).filter((r) => r.sel === '.sheet-group .sheet-button:active');
  assert.equal(rs.length, 1, `.sheet-group .sheet-button:active 要刚好一条（现在 ${rs.length} 条）`);
  const ds = rs[0].body.split(';').map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(ds, ['background: var(--fill)'], '.sheet-group .sheet-button:active 的内容');
  // 一般按钮按下时赢的就是这条（没有别的规则把一般按钮的按下底改掉）
  const normal = topRules(css).flatMap((r) => r.sel.split(',').map((s) => ({ s: s.trim(), r })))
    .filter(({ s }) => /\.sheet-button\b/.test(s) && /:active\b/.test(s) && !/is-destructive|sheet-cancel/.test(s));
  assert.deepEqual(normal.map(({ s }) => s), ['.sheet-group .sheet-button:active'], '只有这一条管一般选单按钮按下');
});

test('@media 里没有改选单按钮按下样式的规则（上面只读最外层规则，这里确认没漏）', () => {
  const top = new Set(topRules(css).map((r) => `${r.sel}{${r.body}}`));
  const inMedia = innerRules(css).filter((r) => /\.sheet-button\b/.test(r.sel) && /:active\b/.test(r.sel) && !top.has(`${r.sel}{${r.body}}`));
  assert.deepEqual(inMedia.map((r) => r.sel), []);
});
