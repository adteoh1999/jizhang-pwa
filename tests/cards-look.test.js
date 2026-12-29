// 卡包段（css 15b）的外观：页首、编辑面板的颜色只走 token、减少动态只淡、不加模糊与 will-change。
// 那一叠卡（.bkc）的颜色跟着银行走、不跟深浅色，数值在 banks.js；它的样式在 cards-stack.test.js「样式」。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { parse, contrast } from './helpers/contrast.js';

const raw = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
// 所有最内层规则（@media 里的也算）：{ sel, parts, body, at }
const allRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  sel: m[1].trim(), parts: m[1].split(',').map((s) => s.trim()), body: m[2], at: m.index,
}));
// 规则最后一条没写分号也要认（Task 17 第二段 A1：不然最后一条写死颜色会整条跳过）
const decls = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+)(?:;|$)/g)].map((m) => [m[1], m[2].trim()]));

test('新 token --card-btn-fg：浅 :root、@media 深色、[data-theme="dark"] 三块都是 #E7FE54；压在 --card-ink 上对比 ≥ 4.5', () => {
  for (const [name, t] of [['light', light], ['mediaDark', mediaDark], ['attrDark', attrDark]]) {
    assert.equal(t['--card-btn-fg'], '#E7FE54', name);
    assert.equal(t['--card-ink'], '#282828', name);
    const r = contrast(parse(t['--card-btn-fg']), parse(t['--card-ink']).rgb);   // 前景给整个 parse 结果（含透明度），底给 rgb
    assert.ok(r >= 4.5, `${name}：${r.toFixed(2)} < 4.5`);
  }
});

test('已过期小圆点的外圈拿掉（用户 2026-12-10：淡红光叠在柠檬上变土黄）：浅 :root、@media 深色、[data-theme="dark"] 三块都没有 --over-ring；全档（不算注释）没有 --over-ring', () => {
  for (const [name, t] of [['light', light], ['mediaDark', mediaDark], ['attrDark', attrDark]]) {
    assert.ok(!('--over-ring' in t), `${name} 不能再有 --over-ring`);
  }
  assert.doesNotMatch(css, /--over-ring/, '全档不准再定义或用 --over-ring（含 var(--over-ring)）');
});

test('卡包段（15b）和那一叠卡没有 backdrop-filter、will-change', () => {
  const a = raw.indexOf('卡包 Cards');
  assert.ok(a >= 0, '找不到卡包段的标题');
  const b = raw.indexOf('/* =====', a);
  assert.ok(b > a, '卡包段要有结尾（下一段的标题）');
  const seg = raw.slice(a, b).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(seg, /\n\.cards-empty \{/, '切出来的段落里要有卡包的规则');
  assert.doesNotMatch(seg, /backdrop-filter|will-change/);
  const stack = allRules.filter((r) => /\.bkc/.test(r.sel));
  assert.ok(stack.length >= 40, `要抓得到那一叠的规则（${stack.length}）`);
  for (const r of stack) assert.doesNotMatch(r.body, /backdrop-filter|will-change/, r.sel);
});

// ---------- 颜色只走 token、减少动态只淡 ----------
// 顶层区块（一般规则或 @media）：start＝区块开头、end＝右大括号；prelude＝大括号前面的字（照 hc-edges.test.js 的写法）
function topLevelBlocks(src) {
  const out = [];
  let depth = 0;
  let from = 0;
  let open = -1;
  for (let k = 0; k < src.length; k++) {
    const ch = src[k];
    if (ch === '{') {
      if (depth++ === 0) open = k;
    } else if (ch === '}') {
      if (--depth === 0) { out.push({ start: from, open, end: k, prelude: src.slice(from, open).trim() }); from = k + 1; }
    } else if (ch === ';' && depth === 0) from = k + 1;
  }
  return out;
}
const TOP = topLevelBlocks(css);
// 规则在哪个顶层 @ 区块里（最外层的规则回 null）
const outer = (at) => {
  const b = TOP.find((x) => x.open < at && at < x.end);
  return b && b.prelude.startsWith('@') ? b.prelude : null;
};
// 卡包自己的规则：页首、编辑面板（选择器清单里有一段是卡包的类名）
const MINE = (p) => /^(\.cards?-|\.screen\[data-screen="cards"\])/.test(p) || /(^|\s)\.card-sheet\b/.test(p);
const mineRules = () => allRules.filter((r) => r.parts.some(MINE));

// 颜色类属性的值除了 var(--…)、数字与单位，只准有这些英文字（Task 17 第二段 A1：颜色名不列举，yellow、blue、orange 都要红）：
// none、transparent、currentColor、inherit，加上边框／外框的线型与阴影的 inset
const COLOR_WORDS_OK = ['none', 'transparent', 'currentColor', 'inherit', 'solid', 'dashed', 'dotted', 'double', 'inset'];
test('卡包的规则（页首、编辑面板，含 @media 里的）颜色只用 token：color、background、outline、border、box-shadow、fill、stroke 不写死色号、不用颜色名（值里只准 var(--…)、数字与单位、none、transparent、currentColor、inherit、线型与 inset）', () => {
  const rules = mineRules();
  assert.ok(rules.length >= 40, `要抓得到卡包的规则（${rules.length}）`);
  assert.ok(rules.some((r) => r.sel === '.card-select') && rules.some((r) => r.sel === '.cards-ibtn'), '编辑面板、页首都要抓到');
  const ok = new Set(COLOR_WORDS_OK.map((w) => w.toLowerCase()));
  for (const r of rules) {
    for (const [prop, value] of Object.entries(decls(r.body))) {
      if (!/^(color|background(-color|-image)?|outline(-color)?|border(-[\w-]+)?|box-shadow|fill|stroke|caret-color|accent-color)$/.test(prop)) continue;
      assert.ok(!/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch|lab|lch|color-mix)\(/i.test(value), `${r.sel} ${prop}: ${value} 不能写死颜色`);
      // 去掉 token（token 名例如 --red 不算颜色名）与数字（含单位），剩下的英文字都要在允许清单里
      const bare = value.replace(/var\(--[\w-]+\)/g, ' ').replace(/(^|[\s,(])-?(\d+\.?\d*|\.\d+)(px|r?em|%|vh|vw|deg)?(?=$|[\s,)])/gi, '$1 ');
      for (const w of bare.match(/[a-z][\w-]*/gi) || []) {
        assert.ok(ok.has(w.toLowerCase()), `${r.sel} ${prop}: ${value} 不能有「${w}」（颜色名或写死的值；只准 token）`);
      }
    }
  }
});

test('减少动态效果：卡包里按下会缩放／位移的（:active、.is-pressed 的 transform／scale／translate），在顶层 @media (prefers-reduced-motion: reduce) 都有同一个选择器改成 none，而且写在基础规则之后（同优先度靠文件顺序才盖得过）', () => {
  const RM = '@media (prefers-reduced-motion: reduce)';
  const moving = [];
  for (const r of mineRules().filter((x) => outer(x.at) === null)) {
    const d = decls(r.body);
    for (const prop of ['transform', 'scale', 'translate']) {
      if (prop in d && d[prop] !== 'none') for (const p of r.parts) if (MINE(p) && /:active|\.is-pressed/.test(p)) moving.push([p, prop, r.at]);
    }
  }
  assert.ok(moving.length >= 1, `要抓得到按下会动的规则（${JSON.stringify(moving)}）`);
  const rm = allRules.filter((x) => outer(x.at) === RM);
  for (const [sel, prop, baseAt] of moving) {
    assert.ok(rm.some((x) => x.parts.includes(sel) && decls(x.body)[prop] === 'none'), `${sel} 的 ${prop} 在减少动态效果里要改成 none`);
    // 覆盖写在基础规则前面会被基础规则盖回去
    const offs = rm.filter((x) => x.parts.includes(sel) && prop in decls(x.body));
    assert.ok(offs.every((x) => x.at > baseAt), `${sel} 的 ${prop}：减少动态效果的覆盖要写在基础规则之后（基础 ${baseAt}，覆盖 ${offs.map((x) => x.at).join('、')}）`);
  }
});
