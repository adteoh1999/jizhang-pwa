// 卡包大卡的外观（第 4 件 A1 Task 13；数值照预览 docs/cards-loans/preview-tools/tp_cp.css .cp-hero*，审核 M11）：
// 柠檬底、按压、后叠两张、亮光全部吃首页柠檬卡的规则（js 给 .home-card、.home-card-wrap 两个类名），这里只锁卡包段自己加的：
// 盖掉高度与内距、卡上字只用 --card-*（已过期只有小圆点用 --over-text＋外圈 --over-ring）、「我还了」用新 token --card-btn-fg、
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
const decls = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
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

test('.cards-hero 盖掉首页卡的 min-height 与内距（min-height: auto、padding: 20px 22px），写在 .home-card 规则后面；不写成 .home-card.cards-hero、不带 transition', () => {
  const hero = rule('.cards-hero');
  assert.equal(hero.d['min-height'], 'auto');
  assert.equal(hero.d.padding, '20px 22px');
  const home = rule('.home-card');
  assert.ok(hero.at > home.at, '同优先度靠文件顺序才盖得过');
  assert.ok(!/\.home-card\.cards-hero/.test(css), '不准写成 .home-card.cards-hero');
  for (const r of allRules.filter((x) => x.parts.some((p) => /^\.cards-hero(?![\w-])/.test(p)))) {
    assert.ok(!/transition/.test(r.body), `${r.sel} 不能带 transition（按压的 transition 只留首页卡那两条）`);
  }
  assert.equal(rule('.cards-hero-wrap').d['margin-top'], '6px', '同预览 .cp-hero-wrap');
});

test('大卡上的字色只用 --card-*（浅深都是柠檬卡；已过期也一样）；底色、外框、焦点框也只用 --card-*，不写死颜色；--over-text／--over-ring 只准用在已过期的小圆点', () => {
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
        if (r.sel === DOT && ((prop === 'background' && n === 'over-text') || (prop === 'box-shadow' && n === 'over-ring'))) continue;
        assert.ok(n.startsWith('card-'), `${r.sel} ${prop} 用了 --${n}`);
      }
      if (prop === 'color') assert.match(value, /^(var\(--card-[\w-]+\)|inherit|currentColor)$/, `${r.sel} color: ${value}`);
    }
  }
});

test('新 token --over-ring（已过期小圆点外圈）：浅 :root、@media 深色、[data-theme="dark"] 三块都是 rgba(161, 31, 51, 0.28)（＝--over-text 的 28%，照样品 color-mix 28%）', () => {
  for (const [name, t] of [['light', light], ['mediaDark', mediaDark], ['attrDark', attrDark]]) {
    assert.equal(t['--over-ring'], 'rgba(161, 31, 51, 0.28)', name);
    const ring = parse(t['--over-ring']);
    assert.deepEqual(ring.rgb, parse(t['--over-text']).rgb, `${name}：跟 --over-text 同一个红`);
    assert.equal(ring.a, 0.28, name);
  }
});

test('大字状态一律 --card-ink（已过期也一样，照样品 .cp-st）；只有已过期的小圆点是 --over-text 加 3px 外圈 --over-ring；其他状态的小圆点跟字同色', () => {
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
  assert.equal(over['box-shadow'], '0 0 0 3px var(--over-ring)');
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
  assert.equal(pay.height, '40px');
  assert.equal(pay.position, 'relative');
  assert.equal(pay['z-index'], '1');
  const hit = rule('.cards-hero .cards-pay::after').d;
  assert.equal(hit.content, '""');
  assert.equal(hit.position, 'absolute');
  const [top, , bottom = top] = hit.inset.split(/\s+/).map(parseFloat);
  assert.ok(parseFloat(pay.height) - top - bottom >= 44, `点按范围 ${parseFloat(pay.height) - top - bottom}`);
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
