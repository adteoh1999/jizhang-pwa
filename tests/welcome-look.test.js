// 改版 C Task 17：欢迎页、登录、验证码换新样子（设计 §5.12；值照 cfull.css:163、:174-190；主控裁定 task-17-rulings.md）。
// 文字一律不改；文字、效能守则、进场、矮屏的测试照旧在 tests/login-ui.test.js。
// 对比度：输入字压 --drawer、次要字压淡柠檬光晕在 tests/contrast.test.js（裁定 3、9）；徽章、圆环头端、错误框、小卡圆标在这里（裁定 14）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, contrast, stackBg, parse, over, ratio } from './helpers/contrast.js';

// 所有规则（含 @media 里面的）：{ sel, body }
const allRules = () => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
// 宣告 → { 属性: 值 }
const decls = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
// 顶层区块（一般规则或 @media）：prelude＝大括号前面的字，body＝大括号里面，start＝在 css 里的位置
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
      if (--depth === 0) { out.push({ start: from, prelude: src.slice(from, open).trim(), body: src.slice(open + 1, k) }); from = k + 1; }
    } else if (ch === ';' && depth === 0) from = k + 1;
  }
  return out;
}
const TOP = topLevelBlocks(css);
// 最外层（不在 @media 里）、选择器刚好是 sel 的那一条规则（.wl-card 也在柠檬卡共用规则的选择器清单里，所以比对整个选择器）
function base(sel) {
  const hits = TOP.filter((b) => b.prelude === sel);
  assert.equal(hits.length, 1, `${sel} 最外层应该刚好有一条规则`);
  return hits[0].body;
}
// 规则里某个属性用的 token（值要刚好是 var(--x)）
function tokenOf(sel, prop) {
  const v = decls(base(sel))[prop];
  const m = v && v.match(/^var\((--[\w-]+)\)$/);
  assert.ok(m, `${sel} 的 ${prop} 要写成 var(--token)（现在是 ${v}）`);
  return m[1];
}

// ---------- 「账」徽章（裁定 5；设计 §4.1、§5.12） ----------
test('「账」徽章：底 --sel-bg、字 --sel-ink、小点 --sel-ink、投影 --sel-shadow（浅＝深底柠檬字、深＝柠檬底深字）；不写色号，也没有别的规则（深色 @media 等）改它的颜色', () => {
  assert.equal(tokenOf('.wl-badge', 'background'), '--sel-bg');
  assert.equal(tokenOf('.wl-badge', 'color'), '--sel-ink');
  assert.equal(tokenOf('.wl-badge', 'box-shadow'), '--sel-shadow');
  assert.equal(tokenOf('.wl-badge::after', 'background'), '--sel-ink');
  // Telegram 用 data-theme 决定深浅：徽章的深浅只能走 token（cfull.css:191 那条 @media dark 不抄）
  const COLOR_PROP = /(^|;)\s*(background(-color|-image)?|color|box-shadow)\s*:/;
  const touching = allRules().filter((r) => r.sel.split(',').some((s) => /\.wl-badge\b/.test(s)) && COLOR_PROP.test(r.body)).map((r) => r.sel);
  assert.deepEqual(touching, ['.wl-badge', '.wl-badge::after']);
  for (const sel of touching) assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(base(sel)), `${sel} 不写色号`);
});

for (const theme of ['light', 'dark']) {
  test(`${theme}「账」徽章：字压徽章底 ≥ 4.5`, () => {
    const r = contrast(color(theme, tokenOf('.wl-badge', 'color')), stackBg(theme, [tokenOf('.wl-badge', 'background')]));
    assert.ok(r >= 4.5, `${r.toFixed(2)} < 4.5`);
  });
}

// ---------- 示意卡（裁定 6、7；cfull.css:177-186） ----------
test('示意卡：圆角 26；「本月结余」标签 600、15px、--card-ink-2（卡片家族只用 --card-* 字色）；收入支出那排右边留 70px 给小圆环', () => {
  assert.equal(decls(base('.wl-card'))['border-radius'], '26px');
  const label = decls(base('.wl-card-label'));
  assert.equal(label.font, '600 15px/1.33 var(--font-family)');
  assert.equal(label.color, 'var(--card-ink-2)');
  assert.equal(decls(base('.wl-flow'))['padding-right'], '70px');
});

test('示意卡右下小圆环 17%（纯 CSS 的 .wl-card::after，静态）：58px、右 20、下 18；conic-gradient 起点 --ring-from → 61deg 头端 --ring-to → 底圈 --ring-track；radial-gradient 挖洞（-webkit-mask 与 mask 都写）；头端压柠檬卡最暗处 ≥ 3（图形）', () => {
  const d = decls(base('.wl-card::after'));
  assert.deepEqual([d.content, d.position, d.right, d.bottom, d.width, d.height, d['border-radius']], ['""', 'absolute', '20px', '18px', '58px', '58px', '50%']);
  const m = (d.background || '').match(/^conic-gradient\(var\((--[\w-]+)\) 0deg, var\((--[\w-]+)\) (\d+)deg, var\((--[\w-]+)\) (\d+)deg\)$/);
  assert.ok(m, `圆环要是 conic-gradient（起点 0deg → 头端 N deg → 底圈）：${d.background}`);
  assert.deepEqual([m[1], m[2], m[4]], ['--ring-from', '--ring-to', '--ring-track']);
  assert.equal(m[3], '61', '17% × 360deg ＝ 61.2 → 61deg');
  assert.equal(m[5], m[3], '头端之后马上接底圈（硬边）');
  const MASK = 'radial-gradient(farthest-side, transparent calc(100% - 7.6px), #000 calc(100% - 7px))';
  assert.equal(d['-webkit-mask'], MASK);
  assert.equal(d.mask, MASK);
  assert.ok(!/animation|transition/.test(base('.wl-card::after')), '静态，不动画');
  for (const theme of ['light', 'dark']) {
    const r = contrast(color(theme, m[2]), parse('#DFF645').rgb);   // #DFF645＝柠檬渐变最暗的一站（green-card.test.js 核对过）
    assert.ok(r >= 3, `${theme} 圆环头端 ${r.toFixed(2)} < 3`);
  }
});

test('示意卡的假比例线拿掉：login.js 不再建 .wl-bar（不留空 DOM），CSS 没有 .wl-bar 规则（增加对比度那条也拿掉）', () => {
  const js = readFileSync(new URL('../js/ui/login.js', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '$1')).join('\n');
  assert.ok(!js.includes('wl-bar'), 'login.js 还在建 .wl-bar');
  assert.ok(!/\.wl-bar\b/.test(css), 'CSS 还有 .wl-bar 规则');
});

// ---------- 拿掉的旧 token（裁定 12） ----------
test('欢迎页改完没人用的旧 token 拿掉：--card-gold、--gold、--meter-to、--card-track、--card-glow、--panel-shadow、--field（三块都没有，CSS 也没人用）', () => {
  const GONE = ['--card-gold', '--gold', '--meter-to', '--card-track', '--card-glow', '--panel-shadow', '--field'];
  const left = [];
  for (const [name, t] of [['浅色', light], ['系统深色', mediaDark], ['data-theme 深色', attrDark]]) {
    for (const n of GONE) if (n in t) left.push(`${name} ${n}`);
  }
  assert.deepEqual(left, []);
  assert.deepEqual(GONE.filter((n) => css.includes(`var(${n})`)), [], '还有规则在用');
});

// ---------- 窄屏（裁定 13：主控选 A；改放进首页卡窄屏那块，不新增区块） ----------
// 选择器的最后一段（.a .b::after → .b::after）
const lastCompound = (s) => s.trim().split(/\s*[\s>+~]\s*/).pop();
// 选择器优先级 [id, class／属性／伪类, 元素／伪元素]；这里只会遇到简单选择器，遇到 :not( 之类就直接报错，不猜
function spec(sel) {
  const s = sel.trim();
  assert.ok(!/:(not|is|where|has)\(/.test(s), `优先级算不了：${s}`);
  const pseudoEl = (s.match(/::[\w-]+/g) || []).length;
  const rest = s.replace(/::[\w-]+/g, '');
  const ids = (rest.match(/#[\w-]+/g) || []).length;
  const classes = (rest.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) || []).length;
  const types = (rest.replace(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|:[\w-]+/g, ' ').match(/[a-z][\w-]*/gi) || []).length;
  return [ids, classes, types + pseudoEl];
}
const specDiff = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
test('窄屏（max-width: 359px，写进首页卡窄屏那块、不新增区块）：小圆环 44px、右 16、下 18；收入支出那排右内距 52、gap 10；金额 14px；选择器多一层 class，压过写在后面的基础规则（照 cfull 的 58px 圆环在 320 宽会压到「RM 513.50」）', () => {
  // 顶层的 @media (max-width: 359px)（不放进 max-height 的 @media 里）；一共几块由 home-format.test.js 锁，这里不数
  const blocks = TOP.filter((b) => b.prelude === '@media (max-width: 359px)' && /\.wl-/.test(b.body));
  assert.equal(blocks.length, 1, '欢迎页的窄屏规则写在同一块里');
  const inner = {};
  const sels = {};
  for (const m of blocks[0].body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    if (!/\.wl-/.test(sel)) continue;   // 同一块里还有首页卡的规则
    inner[lastCompound(sel)] = decls(m[2]);
    sels[lastCompound(sel)] = sel;
  }
  // 只改大小与位置：圆环的颜色、挖洞的 mask（线宽）照基础规则
  assert.deepEqual(inner, {
    '.wl-card::after': { width: '44px', height: '44px', right: '16px', bottom: '18px' },
    '.wl-flow': { 'padding-right': '52px', gap: '10px' },
    '.wl-flow-v': { 'font-size': '14px' },
  });
  // 欢迎页的基础规则写在后面，不能靠文件顺序：优先级要高过每一条最外层的同一段规则（跟同一块的 .home-card .rg-home 同一种写法）
  for (const [last, sel] of Object.entries(sels)) {
    const bases = TOP.filter((b) => !b.prelude.startsWith('@')).flatMap((b) => b.prelude.split(',').map((s) => s.trim())).filter((s) => lastCompound(s) === last);
    assert.ok(bases.length >= 1, `${last} 要有基础规则`);
    for (const s of bases) assert.ok(specDiff(spec(sel), spec(s)) > 0, `${sel} 的优先级要高过基础规则 ${s}`);
  }
});

// ---------- 米白账单小卡（裁定 8；cfull.css:187-188） ----------
test('米白账单小卡：--drawer 底、--row-shadow 浮起、圆角 20；倾斜与第二张整组 0.94 照旧', () => {
  const t = decls(base('.wl-tx'));
  assert.deepEqual([t.background, t['box-shadow'], t['border-radius']], ['var(--drawer)', 'var(--row-shadow)', '20px']);
  assert.equal(decls(base('.wl-layer-tx1 .wl-tx')).transform, 'rotate(2deg)');
  const t2 = decls(base('.wl-layer-tx2 .wl-tx'));
  assert.deepEqual([t2.transform, t2.opacity], ['rotate(-1.5deg) scale(0.96)', '0.94']);
});

test('增加对比度：米白账单小卡只留一圈 --ink-2 实线（浮起阴影拿掉，设计 §4.3），规则排在基础规则之后', () => {
  const at = TOP.filter((b) => b.prelude === '.wl-tx').map((b) => b.start)[0];
  const hits = TOP.filter((b) => b.prelude === '@media (prefers-contrast: more)').flatMap((b) =>
    [...b.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').map((s) => s.trim()).includes('.wl-tx'))
      .map((m) => ({ start: b.start, d: decls(m[2]) })));
  assert.equal(hits.length, 1, '.wl-tx 的增加对比度规则刚好一条');
  assert.equal(hits[0].d['box-shadow'], '0 0 0 1px var(--ink-2)');
  assert.ok(hits[0].start > at, '要排在基础规则之后');
});

const SKIES = ['--sky-top', '--sky-mid', '--sky-low', '--sky-bottom'];
for (const theme of ['light', 'dark']) {
  test(`${theme} 欢迎页账单小卡的分类圆标：字形压在「晨雾＋米白小卡＋圆底」上 ≥ 3（图形；第二张小卡整组半透明也算）`, () => {
    const card = tokenOf('.wl-tx', 'background');
    const tile = tokenOf('.wl-tx-ic', 'background');
    const glyph = color(theme, tokenOf('.wl-tx-ic', 'color'));
    const op2 = Number(decls(base('.wl-layer-tx2 .wl-tx')).opacity);   // 第二张小卡整组半透明（welcome-contrast.test.js 同一个算法）
    assert.ok(op2 > 0.5 && op2 <= 1, String(op2));
    for (const sky of SKIES) {
      for (const op of [1, op2]) {
        const under = color(theme, sky).rgb;
        const tileRgb = [card, tile].reduce((bg, n) => { const c = color(theme, n); return over(bg, c.rgb, c.a); }, under);
        const glyphRgb = over(tileRgb, glyph.rgb, glyph.a);
        const r = ratio(over(under, glyphRgb, op), over(under, tileRgb, op));   // 整组半透明：圆底与字形都和底下的晨雾混
        assert.ok(r >= 3, `${sky} 不透明度 ${op}：${r.toFixed(2)} < 3`);
      }
    }
  });
}

// ---------- 登录输入框、验证码六格（裁定 10；cfull.css:189-190） ----------
test('登录输入框与验证码六格：米白 --drawer 底、--row-shadow 浮起、1px 透明边框（保留，聚焦／错误换色时不跳版面）；聚焦、错误、目前那格、增加对比度的边照旧', () => {
  for (const sel of ['.login-input', '.login-cell']) {
    const d = decls(base(sel));
    assert.deepEqual([d.background, d.border, d['box-shadow']], ['var(--drawer)', '1px solid transparent', 'var(--row-shadow)'], sel);
  }
  // cfull 的聚焦也是「1px 边框＋1px 阴影」，跟现在一样（裁定 10）
  const focus = decls(base('.login-input:focus'));
  assert.deepEqual([focus['border-color'], focus['box-shadow']], ['var(--ink)', '0 0 0 1px var(--ink)']);
  const bad = decls(base('.login-input[aria-invalid="true"]'));
  assert.deepEqual([bad['border-color'], bad['box-shadow']], ['var(--login-error)', '0 0 0 1px var(--login-error)']);
  assert.equal(decls(base('.login-code:focus-within .login-cell.is-active')).border, '2px solid var(--ink)');
  // 增加对比度（或减少透明度）：透明边框换成 --ink-2 实线，排在基础规则之后
  const hc = TOP.filter((b) => b.prelude === '@media (prefers-contrast: more), (prefers-reduced-transparency: reduce)').flatMap((b) =>
    [...b.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === '.login-input, .login-cell')
      .map((m) => ({ start: b.start, d: decls(m[2]) })));
  assert.equal(hc.length, 1, '增加对比度的输入框规则刚好一条');
  assert.equal(hc[0].d['border-color'], 'var(--ink-2)');
  for (const sel of ['.login-input', '.login-cell']) {
    assert.ok(hc[0].start > TOP.find((b) => b.prelude === sel).start, `${sel} 的增加对比度规则要排在基础规则之后`);
  }
});

for (const theme of ['light', 'dark']) {
  test(`${theme} 登录输入框错误时的红框压米白底 ≥ 3（图形）`, () => {
    const r = contrast(color(theme, tokenOf('.login-input[aria-invalid="true"]', 'border-color')), stackBg(theme, [tokenOf('.login-input', 'background')]));
    assert.ok(r >= 3, `${r.toFixed(2)} < 3`);
  });
}

// ---------- 卡后光晕（裁定 9；cfull.css:176） ----------
// token 三块都要有，两块深色同值
function same3(name, lightV, darkV) {
  assert.equal(light[name], lightV, `浅色 ${name}`);
  assert.equal(mediaDark[name], darkV, `系统深色 ${name}`);
  assert.equal(attrDark[name], darkV, `data-theme 深色 ${name}`);
}
test('卡后光晕换成淡柠檬 --wl-glow：浅 .35（照 cfull）、深 .25（照 .35 深色次要字压光晕最浓处只有 3.70；裁定 9）', () => {
  same3('--wl-glow', 'rgba(231, 254, 84, 0.35)', 'rgba(231, 254, 84, 0.25)');
});

// ---------- 主按钮投影（裁定 11；cfull.css:163） ----------
test('登录页主按钮（欢迎页、登录、连接 Telegram 都是 .login-primary）跟其他主要动作按钮共用同一条浮起投影：投影在最外层只写一次，.login-primary 自己的规则不另写 box-shadow', () => {
  const SHADOW = 'inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 12px 22px -14px rgba(40, 40, 30, 0.55)';
  const hits = TOP.filter((b) => !b.prelude.startsWith('@') && decls(b.body)['box-shadow'] === SHADOW);
  assert.equal(hits.length, 1, '这组投影在最外层只写一次（不另抄一份）');
  const sels = hits[0].prelude.split(',').map((s) => s.trim());
  for (const s of ['.info-action', '.login-primary', '.invite-action:not(.is-secondary)', 'button.update-action']) {
    assert.ok(sels.includes(s), `共用投影的选择器清单要有 ${s}`);
  }
  const own = allRules().filter((r) => r.sel.split(',').some((s) => /\.login-primary\b/.test(s)) && /box-shadow/.test(r.body));
  assert.deepEqual(own.map((r) => r.sel), [hits[0].prelude], '.login-primary 只从共用那条拿投影');
});
