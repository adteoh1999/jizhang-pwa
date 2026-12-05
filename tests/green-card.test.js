// 改版 C 柠檬卡（设计 §5.1）：首页结余卡、统计摘要卡、欢迎页示意卡共用一套柠檬卡（浅深都是柠檬）。
// 重点：卡上字一律用 --card-* token（反向扫描）、字对「柠檬卡最暗处 #DFF645」≥4.5、长金额不会被裁、首页卡后叠两张。
// （档名沿用 B 改版的 green-card；Task 2 清单 2026-12-02 用户同意留 :69／:81／:93／:118 改成检查柠檬卡）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, parse, contrast } from './helpers/contrast.js';

// ---------- 小工具 ----------
/** 所有「最内层」规则：{ sel, body }（@media 里的规则也抓得到；选择器只含该规则自己）。 */
function rules(src = css) {
  return [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
}
const selList = (sel) => sel.split(',').map((s) => s.trim());
/** 拿掉 @media／@supports 等 @ 区块（含巢状大括号），只留最外层的规则。 */
function topLevel(src = css) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    if (src[i] !== '@') { out += src[i]; continue; }
    let d = 0, k = src.indexOf('{', i);
    for (; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && --d === 0) break; }
    i = k;
  }
  return out;
}
/** 某个选择器在最外层规则里的所有宣告（后写的盖前面的）。 */
function declsOf(sel) {
  const out = {};
  for (const r of rules(topLevel())) {
    if (!selList(r.sel).includes(sel)) continue;
    for (const m of r.body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  }
  return out;
}
const stripLineComments = (s) => s.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
const homeJs = stripLineComments(readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8'));
const ringJs = readFileSync(new URL('../js/ui/ring.js', import.meta.url), 'utf8');

const CARD_SEL = ['.home-card', '.stats-summary', '.wl-card'];
const LEMON_DARKEST = '#DFF645';   // 柠檬卡渐变最暗的一站（卡上深色字最差的情况，下面的规则测试会核对）
// 深绿卡、比例线专用的旧 token：柠檬卡换上后没人用，一起拿掉（还有人用的 --card-gold、--meter-to、--card-glow 等 Task 12／13／17 才拿）
const GONE_TOKENS = ['--card-1', '--card-2', '--card-3', '--card-sheen-mint', '--card-sheen-white', '--card-gold-edge',
  '--meter-from', '--meter-over-from', '--meter-over-to'];

// ---------- token ----------
test('柠檬卡 token：卡上字三块同值（--card-ink-dec 是 .72，审核 R5）；后叠两张与投影浅深各一组；深绿卡、比例线专用 token 拿掉', () => {
  for (const t of [light, mediaDark, attrDark]) {
    assert.equal(t['--card-ink'], '#282828');
    assert.equal(t['--card-ink-2'], 'rgba(40, 40, 40, 0.72)');
    assert.equal(t['--card-ink-dec'], 'rgba(40, 40, 40, 0.72)');
    for (const n of GONE_TOKENS) assert.ok(!(n in t), `still has ${n}`);
  }
  // 后叠：青、米（用户 2026-12-02 试样品后加深第二张）；两张的投影（样品 v3 的 --peek-shadow）
  assert.equal(light['--aqua'], '#BFE8EC');
  assert.equal(light['--peek-2'], '#D5DBBE');
  assert.equal(light['--peek-shadow'], '0 12px 20px -16px rgba(20, 80, 90, 0.45)');
  for (const t of [mediaDark, attrDark]) {
    assert.equal(t['--aqua'], '#1D3B3E');
    assert.equal(t['--peek-2'], '#30312A');
    assert.equal(t['--peek-shadow'], '0 12px 20px -16px rgba(0, 0, 0, 0.6)');
  }
  assert.equal(light['--card-shadow'],
    'inset 0 1px 0 rgba(255, 255, 255, 0.7), 0 2px 4px rgba(60, 72, 0, 0.12), 0 30px 50px -28px rgba(70, 84, 0, 0.55)');
  for (const n of GONE_TOKENS) assert.ok(!css.includes(`var(${n})`), `still used: ${n}`);
});

test('深色 --card-shadow 不含彩色：只有 rgba(0, 0, 0, …) 投影与白色亮边（inset）', () => {
  for (const t of [mediaDark, attrDark]) {
    const v = t['--card-shadow'];
    assert.ok(v, '深色要有 --card-shadow');
    assert.ok(!/#[0-9a-f]{3,8}\b|\brgb\(|hsla?\(/i.test(v), `只用 rgba：${v}`);
    const layers = v.split(/,\s*(?![^()]*\))/);
    assert.ok(layers.length >= 2, v);
    for (const layer of layers) {
      const c = layer.match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/);
      assert.ok(c, `每层都要有颜色：${layer}`);
      const rgb = c.slice(1, 4).map(Number);
      const black = rgb.every((x) => x === 0);
      const white = rgb.every((x) => x === 255);
      assert.ok(black || (white && /^\s*inset\b/.test(layer)), `深色投影只能是黑，白色只能是亮边：${layer}`);
    }
  }
});

// ---------- 共用外观 ----------
test('三张卡共用一条柠檬规则：右上白光＋170deg 三段柠檬、字色 --card-ink、--card-shadow；没有反光边、没有细纹', () => {
  const base = rules().find((r) => CARD_SEL.every((s) => selList(r.sel).includes(s)) && /linear-gradient\(170deg/.test(r.body));
  assert.ok(base, '找不到三张卡共用的柠檬规则');
  assert.match(base.body, /radial-gradient\(120% 100% at 100% 0%, rgba\(255, 255, 255, 0\.45\), transparent 50%\)/);
  const g = base.body.match(/linear-gradient\(170deg, (#[0-9A-F]{6}) 0%, (#[0-9A-F]{6}) 55%, (#[0-9A-F]{6}) 100%\)/);
  assert.ok(g, '柠檬渐变');
  assert.deepEqual(g.slice(1), ['#ECFF6E', '#E7FE54', '#DFF645']);
  // 下面对比度用的「最暗处」真的是渐变里最暗的一站（白光只会更亮）：对黑的对比最小
  const dark = g.slice(1).map((hex) => [hex, contrast(parse('#000000'), parse(hex).rgb)]).sort((a, b) => a[1] - b[1])[0][0];
  assert.equal(dark, LEMON_DARKEST);
  assert.match(base.body, /color:\s*var\(--card-ink\)/);
  assert.match(base.body, /box-shadow:\s*var\(--card-shadow\)/);
  assert.match(base.body, /isolation:\s*isolate/);
  assert.ok(!/repeating-/.test(css), '卡片不要细纹');
  // 左上 1px 白亮边拿掉，跟样品 v3 一样（用户 2026-12-02 决定 a）：三张卡都不再有 ::before
  // 卡名后面接任何修饰（.is-x、:not(…)）再接 ::before 都算（审核 Minor 3）
  const EDGE_RE = /\.(home-card|stats-summary|wl-card)(?![\w-])[^\s,>+~]*::before/;
  const hits = rules().filter((r) => selList(r.sel).some((s) => EDGE_RE.test(s)));
  assert.equal(hits.length, 0, `还有反光边规则：${hits.map((r) => r.sel).join(' | ')}`);
  assert.ok(!/mask-composite/.test(css), '反光边的 mask 挖空也拿掉');
});

test('反向扫描：卡片家族的规则只用 --card-* 的字色，不混进页面的黑字／蓝字／细线', () => {
  // 柠檬卡浅深都是柠檬：卡上字用 --ink 的话深色模式会变成浅色字（改版 C：比例线换成圆环、超支那行字）
  const family = /\.(home-card|home-balance|home-flow|home-over|home-float|rg-home|stats-summary|stats-sum|wl-card|wl-amt|wl-flow|wl-bar)\b/;
  const bad = /var\(--(ink|ink-2|ink-3|income|hairline|track|label|secondary-label)\)/;
  const offenders = rules().filter((r) => family.test(r.sel) && !/home-card-wrap/.test(r.sel) && bad.test(r.body))
    .map((r) => `${r.sel} → ${r.body.match(bad)[0]}`);
  assert.deepEqual(offenders, []);
});

// ---------- 对比度：柠檬卡最暗处（深色字最差的情况） ----------
for (const theme of ['light', 'dark']) {
  for (const fg of ['--card-ink', '--card-ink-2', '--card-ink-dec', '--over-text']) {   // --over-text：「支出已超过收入」、超支圆环中间字
    test(`${theme} ${fg} 压在柠檬卡最暗处 ${LEMON_DARKEST} ≥ 4.5`, () => {
      const r = contrast(color(theme, fg), parse(LEMON_DARKEST).rgb);
      assert.ok(r >= 4.5, `${r.toFixed(2)} < 4.5`);
    });
  }
}

// ---------- 首页卡版面 ----------
test('首页卡：flex 直排、圆角 30；底部（收入支出＋圆环）沉底、放不下就换行；不能裁切（长金额、大字级会把卡撑高）', () => {
  const card = blockAfter(css, '\n.home-card {');
  assert.match(card, /min-height:\s*246px/);   // 最矮 246（同样品 v3），内容多了由内容撑高
  assert.match(card, /display:\s*flex/);
  assert.match(card, /flex-direction:\s*column/);
  assert.match(card, /padding:\s*22px 24px;/);
  assert.match(card, /border-radius:\s*30px/);
  assert.ok(!/(^|[\s;])(height|max-height|overflow|contain)\s*:/.test(card), '不能有固定高度、overflow、contain');
  for (const r of rules().filter((x) => selList(x.sel).includes('.home-card'))) {
    assert.ok(!/(^|[\s;])(height|max-height|overflow[-\w]*|contain)\s*:/.test(r.body), `${r.sel} 不能裁切`);
  }
  // 底部一排：收入支出（含超支那行）在左、圆环在右；放不下（大字级、长金额）圆环自己换到下一行、仍靠右（设计 §5.2：以不溢出为准）
  const foot = blockAfter(css, '\n.home-card-foot {');
  assert.match(foot, /margin-top:\s*auto/);
  assert.match(foot, /display:\s*flex/);
  assert.match(foot, /flex-wrap:\s*wrap/);
  assert.match(foot, /align-items:\s*flex-end/);
  const flow = blockAfter(css, '\n.home-flow {');
  assert.match(flow, /flex:\s*1 1 auto/);
  assert.match(flow, /min-width:\s*0/);
  assert.match(blockAfter(css, '\n.home-flow-item {'), /flex-wrap:\s*wrap/);   // 连「标签＋金额」都放不下：金额换到标签下面
  assert.match(blockAfter(css, '\n.rg-home {'), /margin-left:\s*auto/);
  assert.match(homeJs, /h\('div', \{ class: 'home-card-foot' \},\s*h\('div', \{ class: 'home-flow' \},[^;]*overNote\),\s*ring\.el\)\);/);
  // 不用信用卡比例（样品 v3 没有）：有 aspect-ratio 时明写的 min-height 会取消「内容撑高」的下限，大字级内容会超出卡片
  for (const r of rules().filter((x) => selList(x.sel).includes('.home-card'))) {
    assert.ok(!/aspect-ratio/.test(r.body), `${r.sel} 不能有 aspect-ratio`);
  }
});

test('圆环中间的字「只缩不放」：首页圆环的字级一律 min(rem, px)（大字级不撑出圆环，设计 §5.2）', () => {
  const hits = rules().filter((r) => selList(r.sel).some((s) => /\.rg-home\b.*\.rg-mid/.test(s)) && /font(-size)?:/.test(r.body));
  assert.ok(hits.length >= 2, '基础规则的 b、small');
  for (const r of hits) {
    const sizes = [...r.body.matchAll(/font(?:-size)?:\s*([^;]+);/g)].map((m) => m[1]);
    for (const v of sizes) assert.match(v, /min\([\d.]+rem, \d+px\)/, `${r.sel}：${v}`);
  }
});

test('首页卡读屏：圆环 role=img＋aria-label 念比例那句、中间字 aria-hidden；超支那行显示时不是 display:none、不重复念', () => {
  // 圆环：偶数大小（奇数会让半圆窗口落在半个像素上出细缝）；挂上就先 set（第一次 set 之前 role=img 没有 aria-label）
  assert.match(homeJs, /const ring = mountRing\(\{ size: 108, stroke: 11, variant: 'home' \}\);\n\s*ring\.set\(ringView\(0, 0, hidden\), \{ anim: 'none' \}\);/);
  // paintCard：圆环画 cardView 的 ring（读屏念 ring.label）
  const pc = homeJs.slice(homeJs.indexOf('function paintCard('), homeJs.indexOf('function setHidden('));
  assert.match(pc, /ring\.set\(v\.ring, \{ anim: 'none' \}\);/);
  // 旧比例线整个拿掉：同一张卡读屏只念圆环那句（旧 meterText 四舍五入，99.999% 会念 100%，圆环念 99%）
  for (const gone of ['meterBar', 'meterFill', 'meterNote', 'home-meter', 'slideX(']) assert.ok(!homeJs.includes(gone), gone);
  assert.ok(!/\.home-meter/.test(css), '比例线的 CSS 拿掉');
  // ring.js：role=img、中间字 aria-hidden（行为测试在 tests/ring.test.js）
  assert.match(ringJs, /role: 'img'/);
  assert.match(ringJs, /h\('span', \{ class: 'rg-mid', 'aria-hidden': 'true' \}/);
  // 超支那行：「支出已超过收入」由圆环念（ring.label），这行 aria-hidden 不重复念；显示时不能被 CSS 藏掉
  assert.match(homeJs, /class: 'home-over-note', 'aria-hidden': 'true'/);
  const note = blockAfter(css, '\n.home-over-note {');
  assert.ok(!/display:\s*none|clip-path|visibility:\s*hidden|opacity:\s*0|position:\s*absolute/.test(note), note);
});

test('首页卡：眼睛的焦点框在柠檬卡上看得见（全域焦点框 --ink 深色模式是浅色，压在柠檬上看不见）', () => {
  assert.match(css, /\.home-card > \.home-eye:focus-visible \{[^}]*outline-color:\s*var\(--card-ink\)/);
});

// ---------- 首页卡后叠两张 ----------
test('首页卡后叠两张（用户 2026-12-02 真机后改，设计 §5.1）：青露 20px、左右缩 22、下圆角 24；米露 36px、左右缩 42、下圆角 20；都有投影；下方留 42px', () => {
  assert.equal(declsOf('.home-card-wrap')['margin-bottom'], '42px');
  // 下方 42 ＝ 米露 36 ＋ 空 6：紧接着的「记一笔」不另加上间距（样品 v3 的 .add 没有 margin-top），不然空隙变 24
  assert.match(homeJs, /h\('div', \{ class: 'home-body' \}, cardWrap, addBtn,/);
  const addTop = declsOf('.home-add')['margin-top'] ?? '0';
  assert.equal(parseFloat(addTop), 0, `.home-add margin-top ${addTop}`);
  const want = {
    '.home-card-wrap::before': { background: 'var(--aqua)', bottom: '-20px', left: '22px', right: '22px', 'border-radius': '0 0 24px 24px', 'z-index': '-1' },
    '.home-card-wrap::after': { background: 'var(--peek-2)', bottom: '-36px', left: '42px', right: '42px', 'border-radius': '0 0 20px 20px', 'z-index': '-2' },
  };
  for (const [sel, w] of Object.entries(want)) {
    const d = declsOf(sel);
    for (const [k, v] of Object.entries(w)) assert.equal(d[k], v, `${sel} ${k}`);
    assert.equal(d.content, '""', sel);
    assert.equal(d.position, 'absolute', sel);
    assert.equal(d['pointer-events'], 'none', sel);
    assert.equal(d['box-shadow'], 'var(--peek-shadow)', sel);
    // 上缘要藏在卡片后面：高度扣掉露出的部分，至少还有卡片下圆角（30）那么高
    assert.ok(parseFloat(d.height) + parseFloat(d.bottom) >= 30, `${sel} height ${d.height}`);
  }
});

// ---------- 增加对比度 / 降低透明度 ----------
// Task 20-4 ②（用户 2026-12-05「留着，不藏。」）：后叠两张在增加对比度、降低透明度时照常显示（两张的底 --aqua、--peek-2 本来就不透明）；
// 增加对比度时两张的投影都换成一圈 --ink-2 实线（同 20-2 其他卡片）；降低透明度不加边；欢迎页光晕照旧关掉。两张一起管（Task 7 审核：不会只剩一张）
test('增加对比度／降低透明度：后叠两张照常显示、增加对比度时两张一起加一圈 --ink-2 实线；欢迎页光晕照旧关掉；卡片维持柠檬（不改成 --glass）', () => {
  const PEEKS = ['.home-card-wrap::before', '.home-card-wrap::after'];
  const isPeek = (s) => /home-card-wrap[^,]*::(?:before|after)/.test(s);
  const tops = [];
  for (let k = 0, depth = 0, from = 0, open = -1; k < css.length; k++) {
    if (css[k] === '{') { if (depth++ === 0) open = k; }
    else if (css[k] === '}') { if (--depth === 0) { tops.push({ prelude: css.slice(from, open).trim(), body: css.slice(open + 1, k) }); from = k + 1; } }
    else if (css[k] === ';' && depth === 0) from = k + 1;
  }
  const fallback = tops.filter((b) => /^@media\b/.test(b.prelude) && /prefers-contrast|prefers-reduced-transparency/.test(b.prelude));
  assert.ok(fallback.length >= 2, '增加对比度／降低透明度区块');
  // 1) 两种 @media（含合写的）里都不藏后叠两张：display none、visibility hidden、opacity 0、content none 都不行
  const hide = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?![.\d])|content\s*:\s*none)/;
  for (const b of fallback) for (const r of rules(b.body)) {
    for (const s of selList(r.sel)) if (isPeek(s)) assert.doesNotMatch(r.body, hide, `${b.prelude}：${s} 不能藏`);
  }
  // 2) 增加对比度：两张在同一条规则里，投影换成一圈 --ink-2 实线
  const hc = fallback.filter((b) => b.prelude === '@media (prefers-contrast: more)').flatMap((b) => rules(b.body))
    .filter((r) => selList(r.sel).some(isPeek) && /(?:^|;)\s*box-shadow\s*:/.test(r.body));
  assert.equal(hc.length, 1, `后叠两张的增加对比度 box-shadow 规则要刚好一条（现在 ${hc.length} 条）`);
  for (const p of PEEKS) assert.ok(selList(hc[0].sel).includes(p), `${p} 也要在那条里（两张一起）`);
  assert.match(hc[0].body, /(?:^|;)\s*box-shadow:\s*0 0 0 1px var\(--ink-2\);/);
  // 降低透明度（含跟增加对比度合写的）不加边
  for (const b of fallback.filter((x) => /prefers-reduced-transparency/.test(x.prelude))) for (const r of rules(b.body)) {
    for (const s of selList(r.sel)) if (isPeek(s)) assert.doesNotMatch(r.body, /(?:^|;)\s*(?:box-shadow|border)/, `${b.prelude}：${s} 降低透明度不加边`);
  }
  // 3) 欢迎页光晕照旧关掉（增加对比度、降低透明度合写那块）；柠檬卡不改成玻璃色
  const halo = fallback.filter((b) => /prefers-contrast: more/.test(b.prelude) && /prefers-reduced-transparency: reduce/.test(b.prelude))
    .flatMap((b) => rules(b.body)).filter((r) => selList(r.sel).includes('.wl-hero::before'));
  assert.equal(halo.length, 1, '光晕规则');
  assert.match(halo[0].body, /display:\s*none/);
  for (const b of fallback) for (const r of rules(b.body)) {
    if (/\.(home-card|stats-summary|wl-card)\b/.test(r.sel)) assert.ok(!/var\(--glass\)/.test(r.body), `${r.sel} 不改成玻璃色`);
  }
});
