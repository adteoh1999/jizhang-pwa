// 改版 C Task 20-2：增加对比度时圆环、走势线改单色、底圈 .2（设计 §4.3；主控裁定 R2-5），以及图形对比 ≥ 3 四组（R2-6）。
// 单色用现成 token 转手（不写 [data-theme]、不写深色 @media）：渐变起点换成头端那个 token；底圈换新 token --ring-track-hc／--ring-s-track-hc。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, contrast, stackBg, parse } from './helpers/contrast.js';

const HC = '@media (prefers-contrast: more)';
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
      if (--depth === 0) { out.push({ start: from, open, end: k, prelude: src.slice(from, open).trim(), body: src.slice(open + 1, k) }); from = k + 1; }
    } else if (ch === ';' && depth === 0) from = k + 1;
  }
  return out;
}
const TOP = topLevelBlocks(css);
const decls = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const selList = (s) => s.split(',').map((x) => x.trim());
const rulesIn = (b) => [...b.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: selList(m[1]), d: decls(m[2]), at: b.open + 1 + m.index }));
const hcRules = () => TOP.filter((b) => b.prelude === HC).flatMap(rulesIn);
const baseRules = () => TOP.filter((b) => !b.prelude.startsWith('@')).map((b) => ({ sels: selList(b.prelude), d: decls(b.body), at: b.start }));
function baseAt(sel) {
  const hits = baseRules().filter((r) => r.sels.includes(sel));
  assert.ok(hits.length, `找不到基础规则 ${sel}`);
  return Math.max(...hits.map((r) => r.at));
}
// 增加对比度里刚好一条「选择器清单含 sel、有 prop」的规则；回传 { v, at }
function hcOne(sel, prop) {
  const hits = hcRules().filter((r) => r.sels.includes(sel) && prop in r.d);
  assert.equal(hits.length, 1, `${sel} 的增加对比度 ${prop} 要刚好一条（现在 ${hits.length} 条）`);
  return { v: hits[0].d[prop], at: hits[0].at };
}

// ---------- R2-5 新 token（三块都有、当次就用到） ----------
test('R2-5 新 token：--ring-track-hc 三块都是 rgba(40, 40, 40, 0.2)；--ring-s-track-hc 浅 rgba(40, 40, 40, 0.2)、两块深色 rgba(241, 243, 230, 0.2)', () => {
  assert.deepEqual([light['--ring-track-hc'], mediaDark['--ring-track-hc'], attrDark['--ring-track-hc']],
    ['rgba(40, 40, 40, 0.2)', 'rgba(40, 40, 40, 0.2)', 'rgba(40, 40, 40, 0.2)']);
  assert.deepEqual([light['--ring-s-track-hc'], mediaDark['--ring-s-track-hc'], attrDark['--ring-s-track-hc']],
    ['rgba(40, 40, 40, 0.2)', 'rgba(241, 243, 230, 0.2)', 'rgba(241, 243, 230, 0.2)']);
});

// ---------- R2-5 规则 ----------
test('R2-5 增加对比度：圆环起点＝头端（--ring-from 换成 var(--ring-to)）、底圈 var(--ring-track-hc)；写在 .rg-stats 基础规则之后（才盖得过它换的 --ring-from）', () => {
  const from = hcOne('.rg', '--ring-from');
  assert.equal(from.v, 'var(--ring-to)');
  assert.equal(hcOne('.rg', '--ring-track').v, 'var(--ring-track-hc)');
  assert.ok(from.at > baseAt('.rg-stats'), '要排在 .rg-stats 基础规则之后');
});

test('R2-5 增加对比度：统计小圆环底圈 var(--ring-s-track-hc)，排在上面那条 .rg 之后（同优先度，后写的赢）', () => {
  const s = hcOne('.rg-stats', '--ring-track');
  assert.equal(s.v, 'var(--ring-s-track-hc)');
  assert.ok(s.at > hcOne('.rg', '--ring-track').at, '要排在 .rg 那条之后');
});

test('R2-5 增加对比度：超支整圈红（--over-from 换成 var(--over-to)，写在红层 .rg-over 上：红色只能画在红层里，隐藏金额不露超支）', () => {
  assert.equal(hcOne('.rg-over', '--over-from').v, 'var(--over-to)');
  assert.ok(!hcRules().some((r) => /var\(--over-(from|to)\)/.test(Object.values(r.d).join(';')) && r.sels.some((s) => !/\.rg-over\b|\.is-over\b/.test(s))),
    '用到超支颜色的增加对比度规则只能在红层或 .is-over 上');
});

test('R2-5 增加对比度：欢迎页示意卡的静态小圆环一起单色、底圈 .2', () => {
  assert.equal(hcOne('.wl-card::after', '--ring-from').v, 'var(--ring-to)');
  assert.equal(hcOne('.wl-card::after', '--ring-track').v, 'var(--ring-track-hc)');
});

test('R2-5 增加对比度：走势线单色（起点 stop 换成 var(--trend-to)），排在基础规则之后', () => {
  const lg = hcOne('.trend-lg0', 'stop-color');
  assert.equal(lg.v, 'var(--trend-to)');
  assert.ok(lg.at > baseAt('.trend-lg0'));
});

// ---------- R2-6 图形对比 ≥ 3（设计 §4.3：圆环头端对卡底、走势线最深处对页面底） ----------
const LEMON_DARKEST = '#DFF645';   // 柠檬渐变最暗的一站（green-card.test.js 核对过）
const SKIES = ['--sky-top', '--sky-mid', '--sky-low', '--sky-bottom'];
for (const theme of ['light', 'dark']) {
  for (const head of ['--ring-to', '--over-to']) {
    test(`R2-6 ${theme} 圆环头端 ${head} 压柠檬卡最暗处 ${LEMON_DARKEST} ≥ 3`, () => {
      const r = contrast(color(theme, head), parse(LEMON_DARKEST).rgb);
      assert.ok(r >= 3, `${r.toFixed(2)} < 3`);
    });
  }
  for (const stack of [['--aqua'], ['--aqua', '--aqua-row']]) {
    test(`R2-6 ${theme} 统计小圆环头端 --ring-s-to 压 ${stack.join('＋')} ≥ 3`, () => {
      const r = contrast(color(theme, '--ring-s-to'), stackBg(theme, stack));
      assert.ok(r >= 3, `${r.toFixed(2)} < 3`);
    });
  }
  test(`R2-6 ${theme} 走势线最深处 --trend-to 压四个页面底色（${SKIES.join('、')}）都 ≥ 3`, () => {
    for (const sky of SKIES) {
      const r = contrast(color(theme, '--trend-to'), stackBg(theme, [sky]));
      assert.ok(r >= 3, `${sky}：${r.toFixed(2)} < 3`);
    }
  });
}
