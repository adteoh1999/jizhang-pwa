// 卡包大卡的外观（第 4 件 A1 Task 13；数值照预览 docs/cards-loans/preview-tools/tp_cp.css .cp-hero*，审核 M11）：
// 柠檬底、按压、后叠两张、亮光全部吃首页柠檬卡的规则（js 给 .home-card、.home-card-wrap 两个类名），这里只锁卡包段自己加的：
// 盖掉高度与内距、卡上字只用 --card-*（已过期只有小圆点用 --over-text；外圈用户 2026-12-10 拿掉）、「我还了」用新 token --card-btn-fg、
// 点按范围、焦点框、卡包段不加模糊与 will-change。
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
// 选择器单独一条、写在行首，而且只有一条
function rule(sel) {
  const marker = `\n${sel} {`;
  const i = css.indexOf(marker);
  assert.ok(i >= 0, `找不到规则 ${sel}`);
  assert.equal(css.indexOf(marker, i + 1), -1, `${sel} 的规则要刚好一条`);
  const a = css.indexOf('{', i);
  return { at: i, d: decls(css.slice(a + 1, css.indexOf('}', a))) };
}
// 大卡自己的规则：选择器清单里有一段以 .cards-hero 开头（含 .cards-hero .cards-pay）
const heroRules = () => allRules.filter((r) => r.parts.some((p) => p.startsWith('.cards-hero')));

test('新 token --card-btn-fg：浅 :root、@media 深色、[data-theme="dark"] 三块都是 #E7FE54；压在 --card-ink 上对比 ≥ 4.5', () => {
  for (const [name, t] of [['light', light], ['mediaDark', mediaDark], ['attrDark', attrDark]]) {
    assert.equal(t['--card-btn-fg'], '#E7FE54', name);
    assert.equal(t['--card-ink'], '#282828', name);
    const r = contrast(parse(t['--card-btn-fg']), parse(t['--card-ink']).rgb);   // 前景给整个 parse 结果（含透明度），底给 rgb
    assert.ok(r >= 4.5, `${name}：${r.toFixed(2)} < 4.5`);
  }
});

test('.cards-hero 盖掉首页卡的 min-height 与内距（min-height: auto、看起来四边 24），写在 .home-card 规则后面；不写成 .home-card.cards-hero、不带 transition', () => {
  const hero = rule('.cards-hero');
  assert.equal(hero.d['min-height'], 'auto');
  assert.equal(hero.d.padding, '20.5px 24px 24px');
  assert.equal(rule('.cards-hero-main::before').d.inset, '-20.5px -24px -24px', '铺满整张卡的那层跟着内距');
  const home = rule('.home-card');
  assert.ok(hero.at > home.at, '同优先度靠文件顺序才盖得过');
  assert.ok(!/\.home-card\.cards-hero/.test(css), '不准写成 .home-card.cards-hero');
  for (const r of allRules.filter((x) => x.parts.some((p) => /^\.cards-hero(?![\w-])/.test(p)))) {
    assert.ok(!/transition/.test(r.body), `${r.sel} 不能带 transition（按压的 transition 只留首页卡那两条）`);
  }
  assert.equal(rule('.cards-hero-wrap').d['margin-top'], '16px', '离分段 16');
});

test('大卡上的字色只用 --card-*（浅深都是柠檬卡；已过期也一样）；底色、外框、焦点框也只用 --card-*，不写死颜色；--over-text 只准用在已过期的小圆点（外圈用户 2026-12-10 拿掉）', () => {
  const rules = heroRules();
  assert.ok(rules.length >= 8, `要抓得到大卡的规则（${rules.length}）`);
  const TOKEN = /var\(--([\w-]+)\)/g;
  const DOT = '.cards-hero-status.is-over::before';
  for (const r of rules) {
    for (const [prop, value] of Object.entries(decls(r.body))) {
      if (!/^(color|background(-color)?|outline(-color)?|border(-[\w-]+)?|box-shadow|fill|stroke)$/.test(prop)) continue;
      assert.ok(!/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i.test(value), `${r.sel} ${prop}: ${value} 不能写死颜色`);
      for (const [, n] of value.matchAll(TOKEN)) {
        if (prop === 'box-shadow' && n === 'add-shadow') continue;   // 「我还了」的浮起投影（同「记一笔」）
        if (r.sel === DOT && prop === 'background' && n === 'over-text') continue;
        assert.ok(n.startsWith('card-'), `${r.sel} ${prop} 用了 --${n}`);
      }
      if (prop === 'color') assert.match(value, /^(var\(--card-[\w-]+\)|inherit|currentColor)$/, `${r.sel} color: ${value}`);
    }
  }
});

test('已过期小圆点的外圈拿掉（用户 2026-12-10：淡红光叠在柠檬上变土黄）：浅 :root、@media 深色、[data-theme="dark"] 三块都没有 --over-ring；全档（不算注释）没有 --over-ring', () => {
  for (const [name, t] of [['light', light], ['mediaDark', mediaDark], ['attrDark', attrDark]]) {
    assert.ok(!('--over-ring' in t), `${name} 不能再有 --over-ring`);
  }
  assert.doesNotMatch(css, /--over-ring/, '全档不准再定义或用 --over-ring（含 var(--over-ring)）');
});

test('大字状态一律 --card-ink（已过期也一样，照样品 .cp-st）；只有已过期的小圆点是 --over-text（没有外圈，用户 2026-12-10）；其他状态的小圆点跟字同色', () => {
  assert.equal(rule('.cards-hero-status').d.color, 'var(--card-ink)');
  // 已过期的字不是 --over-text：选到状态字本身（不是 ::before）的规则都不准把 color 改成别的
  const textRules = allRules.filter((r) => r.parts.some((p) => p.startsWith('.cards-hero-status') && !p.includes('::')));
  assert.ok(textRules.length >= 1, '要抓得到状态字的规则');
  for (const r of textRules) {
    const c = decls(r.body).color;
    if (r.sel === '.cards-hero-status') continue;
    assert.equal(c, undefined, `${r.sel} 不准改字色（${c}）`);
  }
  assert.ok(!/over-text/.test(rule('.cards-hero-status').d.color));
  const dot = rule('.cards-hero-status::before').d;
  assert.equal(dot.content, '""');
  assert.equal(dot.background, 'currentColor');
  const over = rule('.cards-hero-status.is-over::before').d;
  assert.equal(over.background, 'var(--over-text)');
  assert.equal(over['box-shadow'], undefined, '已过期小圆点没有外圈（用户 2026-12-10）');
  for (const r of allRules.filter((x) => x.parts.some((p) => p.startsWith('.cards-hero-status') && p.endsWith('::before')))) {
    assert.ok(!('box-shadow' in decls(r.body)), `${r.sel} 不准给小圆点加外圈`);
  }
  assert.ok(rule('.cards-hero-status.is-over::before').at > rule('.cards-hero-status::before').at, '写在一般圆点后面才盖得过');
});

test('大字一句、「下一笔：…」放不下就在字中间换行（overflow-wrap: anywhere，同名称；长店名、大字级不撑出卡外）', () => {
  assert.equal(rule('.cards-hero-title').d['overflow-wrap'], 'anywhere');
  assert.equal(rule('.cards-hero-sub').d['overflow-wrap'], 'anywhere');
});

test('「我还了」：底 --card-ink、字 --card-btn-fg（不用 --btn-bg：深色是柠檬，柠檬压柠檬看不见）；看起来 40 高、点按范围 ≥ 44；叠在 main 的点按层上面', () => {
  const pay = rule('.cards-hero .cards-pay').d;
  assert.equal(pay.background, 'var(--card-ink)');
  assert.equal(pay.color, 'var(--card-btn-fg)');
  assert.equal(pay['min-height'], 'max(40px, 1.6em)');   // 修正轮 1：高度跟字走（原本 height: 40px）
  assert.equal(pay.position, 'relative');
  assert.equal(pay['z-index'], '1');
  const hit = rule('.cards-hero .cards-pay::after').d;
  assert.equal(hit.content, '""');
  assert.equal(hit.position, 'absolute');
  const [top, , bottom = top] = hit.inset.split(/\s+/).map(parseFloat);
  assert.ok(40 - top - bottom >= 44, `预设字级（看起来 40 高）点按范围 ${40 - top - bottom}`);
  assert.equal(rule('.cards-hero .cards-pay:focus-visible').d['outline-color'], 'var(--card-ink)', '全域焦点框 --ink 深色是浅色，压在柠檬上看不见');
});

test('底部一排放不下（320 宽、大字级）：「我还了」整个换到下一行、靠右，卡号不被挤成两行（Task 13 截图 320 宽发现）', () => {
  const foot = rule('.cards-hero-foot').d;
  assert.equal(foot.display, 'flex');
  assert.equal(foot['flex-wrap'], 'wrap');
  assert.equal(rule('.cards-hero .cards-pay').d['margin-left'], 'auto', '换到下一行时照样靠右');
});

test('main 的点按层（::before）盖满整张大卡：往外撑的距离＝.cards-hero 的内距；焦点框画在这层、用 --card-ink', () => {
  const layer = rule('.cards-hero-main::before').d;
  assert.equal(layer.content, '""');
  assert.equal(layer.position, 'absolute');
  const pad = rule('.cards-hero').d.padding.split(/\s+/).map(parseFloat);
  assert.deepEqual(layer.inset.split(/\s+/).map(parseFloat), pad.map((v) => -v));
  assert.equal(rule('.cards-hero-main:focus-visible').d.outline, 'none');
  assert.match(rule('.cards-hero-main:focus-visible::before').d.outline, /^2px solid var\(--card-ink\)$/);
  const main = rule('.cards-hero-main').d;
  assert.equal(main['text-align'], 'left', '按钮预设置中，大卡的字靠左');
  assert.equal(main.width, '100%');
});

test('卡包段（15b）没有 backdrop-filter、will-change；大卡的规则都在卡包段里', () => {
  const a = raw.indexOf('卡包 Cards');
  assert.ok(a >= 0, '找不到卡包段的标题');
  const b = raw.indexOf('/* =====', a);
  assert.ok(b > a, '卡包段要有结尾（下一段的标题）');
  const seg = raw.slice(a, b).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(seg, /\n\.cards-hero \{/, '切出来的段落里要有大卡的规则');
  assert.doesNotMatch(seg, /backdrop-filter|will-change/);
  for (const r of heroRules()) assert.ok(seg.includes(`${r.sel} {`), `${r.sel} 要写在卡包段`);
});

// ---------- Task 17 Step 2：颜色只走 token、减少动态只淡、增加对比度清单图示框 ----------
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
// 卡包自己的规则：页首、大卡、清单、编辑面板（选择器清单里有一段是卡包的类名）
const MINE = (p) => /^(\.cards?-|\.screen\[data-screen="cards"\])/.test(p) || /(^|\s)\.card-sheet\b/.test(p);
const mineRules = () => allRules.filter((r) => r.parts.some(MINE));

// 颜色类属性的值除了 var(--…)、数字与单位，只准有这些英文字（Task 17 第二段 A1：颜色名不列举，yellow、blue、orange 都要红）：
// none、transparent、currentColor、inherit，加上边框／外框的线型与阴影的 inset
const COLOR_WORDS_OK = ['none', 'transparent', 'currentColor', 'inherit', 'solid', 'dashed', 'dotted', 'double', 'inset'];
test('卡包的规则（页首、大卡、清单、编辑面板，含 @media 里的）颜色只用 token：color、background、outline、border、box-shadow、fill、stroke 不写死色号、不用颜色名（值里只准 var(--…)、数字与单位、none、transparent、currentColor、inherit、线型与 inset）', () => {
  const rules = mineRules();
  assert.ok(rules.length >= 60, `要抓得到卡包的规则（${rules.length}）`);
  assert.ok(rules.some((r) => r.sel === '.card-row') && rules.some((r) => r.sel === '.card-select') && rules.some((r) => r.sel === '.cards-ibtn'), '清单、编辑面板、页首都要抓到');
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

test('减少动态效果：卡包里按下会缩放／位移的（:active、.is-pressed 的 transform／scale／translate），在顶层 @media (prefers-reduced-motion: reduce) 都有同一个选择器改成 none，而且写在基础规则之后（同优先度靠文件顺序才盖得过）；清单按下的淡墨遮罩不在里面关掉（只淡入淡出）', () => {
  const RM = '@media (prefers-reduced-motion: reduce)';
  const moving = [];
  for (const r of mineRules().filter((x) => outer(x.at) === null)) {
    const d = decls(r.body);
    for (const prop of ['transform', 'scale', 'translate']) {
      if (prop in d && d[prop] !== 'none') for (const p of r.parts) if (MINE(p) && /:active|\.is-pressed/.test(p)) moving.push([p, prop, r.at]);
    }
  }
  assert.ok(moving.length >= 3, `要抓得到按下会动的规则（${JSON.stringify(moving)}）`);
  const rm = allRules.filter((x) => outer(x.at) === RM);
  for (const [sel, prop, baseAt] of moving) {
    assert.ok(rm.some((x) => x.parts.includes(sel) && decls(x.body)[prop] === 'none'), `${sel} 的 ${prop} 在减少动态效果里要改成 none`);
    // Task 17 第二段 A2（照 tests/cards-list.test.js:1408）：覆盖写在基础规则前面会被基础规则盖回去
    const offs = rm.filter((x) => x.parts.includes(sel) && prop in decls(x.body));
    assert.ok(offs.every((x) => x.at > baseAt), `${sel} 的 ${prop}：减少动态效果的覆盖要写在基础规则之后（基础 ${baseAt}，覆盖 ${offs.map((x) => x.at).join('、')}）`);
  }
  for (const x of rm.filter((y) => y.parts.some((p) => p.startsWith('.card-row') && p.includes('::after')))) {
    const d = decls(x.body);
    assert.ok(!('opacity' in d) && !('transition' in d) && !('transition-duration' in d), `${x.sel}：遮罩照样淡入淡出，不准关`);
  }
});

test('增加对比度：清单圆形图示（.card-row-ic）加一圈 --ink-2 内框，同首页账单列的分类圆标（图示底色对列底只有约 1.1–1.4:1）；写在顶层增加对比度区块、排在基础规则之后，只有一条', () => {
  const HC = '@media (prefers-contrast: more)';
  const base = rule('.card-row-ic');
  assert.equal(base.d['box-shadow'], undefined, '一般模式没有框');
  const hits = allRules.filter((r) => outer(r.at) === HC && r.parts.includes('.card-row-ic') && 'box-shadow' in decls(r.body));
  assert.equal(hits.length, 1, `.card-row-ic 的增加对比度框要刚好一条（现在 ${hits.length} 条）`);
  const home = allRules.filter((r) => outer(r.at) === HC && r.parts.includes('.home-row .home-row-icon:not(.is-muted)'));
  assert.equal(home.length, 1);
  assert.equal(decls(hits[0].body)['box-shadow'], decls(home[0].body)['box-shadow'], '跟首页账单列的分类圆标同一个值');
  assert.equal(decls(hits[0].body)['box-shadow'], 'inset 0 0 0 1px var(--ink-2)');
  assert.ok(hits[0].at > base.at, '要排在基础规则之后');
  // 其他选择器（例如 .card-row-ic.is-credit）没有在别处把框拿掉或改掉
  for (const r of allRules.filter((x) => x.parts.some((p) => /^\.card-row-ic\./.test(p)))) {
    assert.ok(!('box-shadow' in decls(r.body)), `${r.sel} 不准另外写 box-shadow`);
  }
});

test('（Task 14 审核 Minor 5）清单小「我还了」与占位：最小高跟字走 max(28px, N em)——预设字级照旧看起来 28、点按 44；字大时上下各留 ≥ 0.25em（行高 1，字不顶边）；占位同一组、两个都不另外写死高度', () => {
  const both = rule('.card-row-pay, .card-row-ghost').d;
  const m = /^max\(28px,\s*([\d.]+)em\)$/.exec(both['min-height']);
  assert.ok(m, `min-height 要是 max(28px, N em)（现在 ${both['min-height']}）`);
  const n = Number(m[1]);
  const f = /^600 ([\d.]+)rem\/1 /.exec(both.font);
  assert.ok(f, `字级与行高 1 要在同一条（现在 ${both.font}）`);
  const fontRem = Number(f[1]);
  assert.ok(n >= 1.5, `上下各留 ≥ 0.25em（${n}em）`);
  assert.ok(n * fontRem * 17 <= 28, `预设字级 17：${(n * fontRem * 17).toFixed(1)}px 要 ≤ 28，看起来照旧 28 高`);
  for (const root of [40, 53]) {
    const font = fontRem * root;
    assert.ok(Math.max(28, n * font) - font >= 0.5 * font - 0.01, `字级 ${root}：字 ${font.toFixed(1)}px，按钮 ${Math.max(28, n * font).toFixed(1)}px`);
  }
  for (const r of allRules.filter((x) => x.parts.some((p) => /^\.card-row-(pay|ghost)(?![\w-])/.test(p)))) {
    if (r.sel === '.card-row-pay, .card-row-ghost') continue;
    const d = decls(r.body);
    assert.ok(!('min-height' in d) && !('height' in d) && !('max-height' in d), `${r.sel} 不准另外写高度`);
  }
  const [top, , bottom = top] = rule('.card-row-pay::after').d.inset.split(/\s+/).map(parseFloat);
  assert.ok(28 - top - bottom >= 44, `预设字级点按范围 ${28 - top - bottom}`);
});

test('（修正轮 1，同上一条的做法）大卡「我还了」：最小高跟字走 max(40px, N em)——预设字级照旧看起来 40、点按 44；字级 40／53 字上下各留 ≥ 0.25em（行高 1，字不顶边、不掉出胶囊）；字垂直置中；不另外写死高度', () => {
  const pay = rule('.cards-hero .cards-pay').d;
  const m = /^max\(40px,\s*([\d.]+)em\)$/.exec(pay['min-height'] ?? '');
  assert.ok(m, `min-height 要是 max(40px, N em)（现在 ${pay['min-height']}）`);
  const n = Number(m[1]);
  const f = /^600 ([\d.]+)rem\/1 /.exec(pay.font);
  assert.ok(f, `字级与行高 1 要在同一条（现在 ${pay.font}）`);
  const fontRem = Number(f[1]);
  assert.ok(n >= 1.5, `上下各留 ≥ 0.25em（${n}em）`);
  assert.ok(n * fontRem * 17 <= 40, `预设字级 17：${(n * fontRem * 17).toFixed(1)}px 要 ≤ 40，看起来照旧 40 高`);
  for (const root of [40, 53]) {
    const font = fontRem * root;
    assert.ok(Math.max(40, n * font) - font >= 0.5 * font - 0.01, `字级 ${root}：字 ${font.toFixed(1)}px，按钮 ${Math.max(40, n * font).toFixed(1)}px`);
  }
  assert.ok(!('height' in pay) && !('max-height' in pay), '不写死高度');
  assert.equal(pay.display, 'inline-flex', '字垂直置中（同清单小「我还了」）');
  assert.equal(pay['align-items'], 'center');
  assert.equal(pay['justify-content'], 'center');
  for (const r of allRules.filter((x) => x.parts.some((p) => /^\.cards-hero \.cards-pay(?![\w-])/.test(p)))) {
    if (r.sel === '.cards-hero .cards-pay') continue;
    const d = decls(r.body);
    assert.ok(!('min-height' in d) && !('height' in d) && !('max-height' in d), `${r.sel} 不准另外写高度`);
  }
  const [top, , bottom = top] = rule('.cards-hero .cards-pay::after').d.inset.split(/\s+/).map(parseFloat);
  assert.ok(40 - top - bottom >= 44, `预设字级点按范围 ${40 - top - bottom}`);
});

test('（修正轮 2）大卡「我还了」圆角 999px（胶囊）：预设高 40 时跟 20px 一样，字级 40／53 长高了照样是胶囊；同清单小「我还了」；别的 .cards-hero .cards-pay 规则不另外写圆角', () => {
  assert.equal(rule('.cards-hero .cards-pay').d['border-radius'], '999px');
  assert.equal(rule('.card-row-pay, .card-row-ghost').d['border-radius'], '999px', '清单小「我还了」同一个值');
  for (const r of allRules.filter((x) => x.parts.some((p) => /^\.cards-hero \.cards-pay(?![\w-])/.test(p)))) {
    if (r.sel === '.cards-hero .cards-pay') continue;
    assert.ok(!Object.keys(decls(r.body)).some((k) => /radius/.test(k)), `${r.sel} 不准另外写圆角`);
  }
});

// ---------- Task 17 Step 4：无头 Chrome 量测矩阵量到的（先写测试、再修） ----------
// 大卡内容宽：卡片左右离画面各 --margin（.screen 左右内距；量测时安全区 0）、卡内距左右（.cards-hero padding 的左右值）；中文一个字约 1em 宽
// Task 17 第二段 A3：这些数值都从 CSS 读，读不到就红；另外锁住现在的值，之后改了 CSS 模型不会悄悄算错
const remOfFont = (d) => Number(/^\d+ ([\d.]+)rem\//.exec(d.font)?.[1]);
function heroModelInputs() {
  // 版面 token（--margin、--font-caption）在第二块顶层 :root（颜色那块之后），helpers 的 light 只读第一块；这里把顶层 :root 依序合起来
  const roots = TOP.filter((b) => b.prelude === ':root');
  assert.ok(roots.length >= 2, `要抓得到顶层 :root（${roots.length} 块）`);
  const tok = {};
  for (const b of roots) for (const m of css.slice(b.open + 1, b.end).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) tok[m[1]] = m[2].trim();
  const screen = rule('.screen').d;
  assert.equal(screen['padding-left'], 'calc(var(--margin) + var(--safe-left))', '页面左边距吃 --margin');
  assert.equal(screen['padding-right'], 'calc(var(--margin) + var(--safe-right))', '页面右边距吃 --margin');
  const margin = /^(\d+(?:\.\d+)?)px$/.exec(tok['--margin'] || '');
  assert.ok(margin, `读不到 --margin（${tok['--margin']}）`);
  const pad = (rule('.cards-hero').d.padding || '').split(/\s+/).filter(Boolean);
  assert.ok(pad.length >= 1 && pad.length <= 4 && pad.every((v) => /^\d+(\.\d+)?px$/.test(v)), `读不到 .cards-hero 的内距（${pad.join(' ')}）`);
  const caption = remOfFont({ font: tok['--font-caption'] || '' });
  assert.ok(caption > 0 && caption < 1, `读不到 --font-caption 的字级（${tok['--font-caption']}）`);
  return { margin: Number(margin[1]), padL: parseFloat(pad[3] ?? pad[1] ?? pad[0]), padR: parseFloat(pad[1] ?? pad[0]), caption };
}

test('大卡名称＋类型那一排（.cards-hero-top）放不下就把类型整个换到名称下一行：flex-wrap: wrap；名称 flex: 1 1 0、最少留 min(100%, N em) 才跟类型同一排；类型可以缩、长字在字中间换行（不撑出卡外、不压到名称）——Task 17 量测：自订类型 12 字在 320 宽＋字级 28 把名称挤成一字一行、类型盖到名称第一个字，字级 40 起类型超出卡片', () => {
  const top = rule('.cards-hero-top').d;
  assert.equal(top['flex-wrap'], 'wrap', '放不下时类型换到下一行');
  const name = rule('.cards-hero-name').d;
  assert.match(name.flex || '', /^1 1 0(%|px)?$/, `名称吃掉同一排剩下的空间、基准 0（现在 ${name.flex}）`);
  const m = /^min\(100%,\s*([\d.]+)em\)$/.exec(name['min-width'] || '');
  assert.ok(m, `名称最少宽要是 min(100%, N em)（现在 ${name['min-width']}）`);
  const n = Number(m[1]);
  assert.equal(name['overflow-wrap'], 'anywhere', '长名称照样换行、不裁掉');
  const type = rule('.cards-hero-type').d;
  assert.ok(!('flex' in type) || /^0 1 auto$/.test(type.flex), `类型要能缩（现在 flex: ${type.flex}）`);
  assert.equal(type['min-width'], '0', '类型能缩到比整串字窄');
  assert.equal(type['overflow-wrap'], 'anywhere', '类型一个长英文字也能在字中间换行');
  // 模型（同一排的条件：min(内容宽, N × 名称字级) ＋ 间距 ＋ 类型字数 × 类型字级 ≤ 内容宽）；页边距、大卡内距、类型字级从 CSS 读
  const { margin, padL, padR, caption } = heroModelInputs();
  assert.equal(rule('.cards-hero').d.padding, '20.5px 24px 24px', '大卡内距（改了要重看这个模型与量测截图）');
  assert.equal(margin, 16, '页边距 --margin 还是 16px（改了要重看这个模型）');
  assert.equal(caption, 0.7059, '类型字级 --font-caption 还是 12/16（改了要重看这个模型）');
  const heroInner = (vw) => vw - 2 * margin - padL - padR;
  const nameRem = remOfFont(name);
  assert.ok(nameRem > 1, `名称字级（${name.font}）`);
  const gap = parseFloat(top.gap);
  assert.match(type.font, /var\(--font-caption\)/, '类型照用 --font-caption');
  const sameRow = (vw, root, chars) => Math.min(heroInner(vw), n * nameRem * root) + gap + chars * caption * root <= heroInner(vw);
  assert.ok(sameRow(375, 17, 3), '预设字级、375 宽：「信用卡」照旧跟名称同一排');
  assert.ok(sameRow(375, 17, 12), '预设字级、375 宽：12 字的自订类型也照旧同一排（不改预设字级的样子）');
  assert.ok(sameRow(320, 17, 3), '预设字级、320 宽：「信用卡」照旧同一排');
  assert.ok(!sameRow(320, 17, 12), '320 宽：12 字的自订类型换到下一行（不然名称只剩不到 5 个字宽）');
  assert.ok(!sameRow(320, 53, 3), '320 宽＋字级 53：「信用卡」换到下一行，名称拿整排（CIMB 不再断成 CIM／B）');
});

test('大卡金额那行（.cards-hero-amt）放不下就在字中间换行（overflow-wrap: anywhere，同名称、大字一句）——Task 17 量测：RM 99,999,999.99 / 月在 320 宽＋字级 40 超出卡片', () => {
  assert.equal(rule('.cards-hero-amt').d['overflow-wrap'], 'anywhere');
  assert.equal(rule('.cards-hero-info').d['min-width'], '0', '底部一排的左边一块能缩，金额才会换行');
});

// ---------- Task 17 修正轮 1（主控 16:51）：卡号照样品 ----------
// 样品 tp_cp.css:46 .cp-num（大卡卡号）、:47 .cp-num .cp-mid（中间 **** 变淡、字距宽一点）、:133 .d3 .cp-rtext .cp-sub .cp-num（清单副行卡号）
test('卡号中间「****」（.card-num-mid，大卡与清单共用）照样品 tp_cp.css:47：字距 0.12em、不透明度 0.72；清单那行不另外写颜色；大卡上换成柠檬卡的小字实色（v5.4）', () => {
  const mid = rule('.card-num-mid').d;
  assert.equal(mid['letter-spacing'], '0.12em');
  assert.equal(mid.opacity, '0.72');
  for (const p of ['color', 'background', 'font', 'font-size', 'font-family']) assert.ok(!(p in mid), `.card-num-mid 不写 ${p}`);
  // 修正轮 2（主控 17:27 准改）：基础一条＋顶层增加对比度区块一条（opacity 1、排在基础之后），不在别处另外盖掉
  const parts = allRules.filter((r) => r.parts.some((p) => /(^|\s)\.card-num-mid(?![\w-])/.test(p)));
  assert.equal(parts.length, 4, `基础一条＋大卡一条＋增加对比度两条（现在 ${parts.length} 条）`);
  assert.deepEqual(rule('.cards-hero-num .card-num-mid').d, { color: 'var(--card-ink-2)', opacity: '1' });
  const base = rule('.card-num-mid');
  const hc = parts.filter((r) => outer(r.at) === '@media (prefers-contrast: more)');
  assert.equal(hc.length, 2, '另两条在顶层的 @media (prefers-contrast: more) 区块（不在别的 @media 里）');
  assert.equal(hc[0].sel, '.card-num-mid', '选择器单独一条');
  assert.deepEqual(decls(hc[0].body), { opacity: '1' }, '增加对比度时不变淡，别的都不改');
  assert.equal(hc[1].sel, '.cards-hero-num .card-num-mid');
  assert.deepEqual(decls(hc[1].body), { color: 'inherit' }, '大卡上的跟卡号同一个颜色');
  assert.ok(hc[0].at > base.at, '要排在基础规则之后（同优先度靠文件顺序才盖得过）');
});

test('清单副行卡号（.card-row-num）照样品 tp_cp.css:133＋:46：等宽字（跟大卡卡号同一组字体）、500、0.7647rem、字距 0.06em、tabular-nums；大卡卡号照旧', () => {
  const hero = rule('.cards-hero-num').d;
  assert.equal(hero.font, '500 1rem/1.2 ui-monospace, "SF Mono", Menlo, monospace', '大卡卡号照旧');
  assert.equal(hero['letter-spacing'], '0.08em');
  const row = rule('.card-row-num').d;
  assert.equal(row.font, '500 0.7647rem/1.2 ui-monospace, "SF Mono", Menlo, monospace');
  assert.equal(row['letter-spacing'], '0.06em');
  assert.equal(row['font-variant-numeric'], 'tabular-nums');
  assert.ok(!('color' in row), '字色跟着副行（--ink-2）');
  const sub = rule('.card-row-sub').d;
  assert.equal(sub['white-space'], 'nowrap', '副行照旧一行、放不下用省略号');
  assert.equal(sub['text-overflow'], 'ellipsis');
});
