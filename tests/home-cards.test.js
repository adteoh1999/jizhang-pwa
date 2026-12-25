// 改版 C Task 9（设计 §5.3、样品 v3 第 177–194 行）：首页账单每笔一张卡、分类圆形图示、账单区拿掉米白底板。
// 版面数值照样品 v3，px ÷ 17 写成 rem（大字级时一起放大）；左右对齐样品（标题与日期在 16 边距内再缩 4px）。
// 只锁外观与「看起来是外观、其实是功能」的 CSS；左滑、删除钮宽度动画、touch-action 由 redesign-locks／theme-tokens 锁。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, contrast } from './helpers/contrast.js';

// 选择器单独一条、写在行首，而且只有一条（避免取到同名的别条规则）
function rule(sel) {
  const marker = `\n${sel} {`;
  assert.equal(css.split(marker).length - 1, 1, `${sel} 应该刚好有一条规则`);
  return blockAfter(css, marker);
}
const flat = (s) => s.replace(/\s+/g, ' ');
// 所有最内层规则（含 @media 里的）
const allRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
const rem = (px) => `calc\\(${px}rem / 17\\)`;

// ---------- token ----------
test('token：--row-shadow、--icon-bg 照样品 v3（浅色三层、深色两层），三块都有、两块深色相同', () => {
  assert.equal(light['--row-shadow'],
    'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 0 0 1px rgba(40, 40, 40, 0.045), 0 8px 16px -12px rgba(60, 66, 20, 0.3)');
  assert.equal(light['--icon-bg'], '#EEF1E2');
  for (const t of [mediaDark, attrDark]) {
    assert.equal(t['--row-shadow'], 'inset 0 1px 0 rgba(255, 255, 255, 0.04), 0 0 0 1px rgba(241, 243, 230, 0.05)');
    assert.equal(t['--icon-bg'], '#26271F');
  }
});

for (const theme of ['light', 'dark']) {
  test(`${theme}：分类圆标的字形（--ink）压在圆底（--icon-bg）上 ≥ 3（图形）`, () => {
    const r = contrast(color(theme, '--ink'), color(theme, '--icon-bg').rgb);
    assert.ok(r >= 3, `${r.toFixed(2)} < 3`);
  });
}

// ---------- 账单区：没有底板 ----------
test('首页账单区没有米白底板：没有底色、圆角、阴影、满版负边距，也没有 ::before 顶端阴影；照旧撑满剩下的高度', () => {
  const d = rule('.home-drawer');
  assert.doesNotMatch(d, /background|border-radius|box-shadow/);
  assert.doesNotMatch(d, /calc\(-1|shell-pad-bottom|safe-/, '不再往左右、往下伸出去');
  assert.match(d, /flex:\s*1 0 auto;/);
  assert.match(d, new RegExp(`margin-top:\\s*${rem(28)};`), '跟「记一笔」距离 28（样品 .list-head 上距）');
  assert.ok(!css.includes('.home-drawer::before'), '首页不再有顶端阴影');
  for (const r of allRules) {
    const parts = r.sel.split(',').map((s) => s.trim());
    assert.ok(!(parts.some((p) => p.startsWith('.home-drawer')) && parts.some((p) => p.startsWith('.stats-drawer'))),
      `首页与统计页抽屉要分开写：${r.sel}`);
  }
});

// 原本锁「统计抽屉 Task 13 前不动」；Task 13 改成锁新的青色分类卡（清单外，主控 2026-12-03 同意改这一条）
test('统计页分类卡（改版 C Task 13，样品 v3 .cat-card）：上距 18、内距 18/12/12、四角 30、青色底＋青色卡投影；不再满版、不再撑到底、没有顶端阴影', () => {
  const s = flat(rule('.stats-drawer'));
  for (const decl of ['margin-top: 18px;', 'padding: 18px 12px 12px;', 'border-radius: 30px;', 'background: var(--aqua);',
    'box-shadow: var(--aqua-shadow);']) assert.ok(s.includes(decl), `分类卡少了 ${decl}`);
  assert.doesNotMatch(s, /calc\(-1|shell-pad-bottom|flex:/, '不再往左右、往下伸出去，也不撑到底');
  assert.ok(!css.includes('.stats-drawer::before'), '没有顶端阴影');
  // 标题行：统计页另开 .stats-drawer .home-drawer-head（样品 .cat-card .list-head：左右缩 8、下距 10）；基础规则照旧
  const h = rule('.stats-drawer .home-drawer-head');
  assert.match(h, new RegExp(`margin:\\s*0 8px ${rem(10)};`));
  assert.match(h, /padding:\s*0;/);
  assert.match(rule('.home-drawer-head'), /padding:\s*4px calc\(20px \+ var\(--safe-right\)\) 6px calc\(20px \+ var\(--safe-left\)\);/);
});

// 用户 2026-12-25：字调到最大时「分类」和「共 RM」一行放不下就换到下一行（原本「分类」被挤成直的、合计凸出卡外）
test('统计页「分类｜共 RM」：一行放不下就换行；合计最宽时也留在卡里', () => {
  const h = flat(rule('.stats-drawer .home-drawer-head'));
  assert.match(h, /flex-wrap: wrap;/);
  assert.match(h, /row-gap: 2px;/);
  const c = flat(rule('.stats-drawer .home-drawer-count'));
  assert.match(c, new RegExp(`font-size: min\\(${rem(13)}, 9\\.5vw\\);`), '320 宽、最大的字：平常的合计一行放得下');
  assert.match(c, /white-space: normal;/, '一亿元再换一行');
});

// ---------- 版面（样品 v3 第 178–181 行） ----------
test('「账单」标题行：左右缩 4px、下距 4（样品 .list-head）', () => {
  const h = rule('.home-drawer .home-drawer-head');
  assert.match(h, new RegExp(`margin:\\s*0 4px ${rem(4)};`));
  assert.match(h, /padding:\s*0;/);
});

test('日期标题在卡片外：上 18、左右 4px、下 8；13/18 灰字、数字等宽（样品 .day）', () => {
  const h = rule('.home-day-header');
  assert.match(h, new RegExp(`margin:\\s*${rem(18)} 4px ${rem(8)};`));
  assert.match(h, /padding:\s*0;/);
  assert.match(h, /font:\s*var\(--font-footnote\);/);
  assert.match(h, /color:\s*var\(--ink-2\);/);
  assert.match(h, /font-variant-numeric:\s*tabular-nums;/);
});

test('每天一组：卡片之间间距 8、组本身没有底色（样品 .rows）', () => {
  const g = rule('.home-group');
  assert.match(g, /display:\s*grid;/);
  assert.match(g, new RegExp(`gap:\\s*${rem(8)};`));
  assert.doesNotMatch(g, /background/);
  assert.match(g, /isolation:\s*isolate;/, '列内容的 z-index 不能跑出这一组');
});

// ---------- 每笔一张卡 ----------
test('li.home-row 本身就是卡片：米白、圆角 20、--row-shadow、overflow: hidden', () => {
  const r = rule('.home-row');
  assert.match(r, /position:\s*relative;/);
  assert.match(r, /overflow:\s*hidden;/);
  assert.match(r, /border-radius:\s*20px;/);
  assert.match(r, /background:\s*var\(--drawer\);/);
  assert.match(r, /box-shadow:\s*var\(--row-shadow\);/);
});

test('阴影是静态的：账单列的规则不动画 box-shadow、没有 animation', () => {
  for (const r of allRules) {
    if (!/\.home-row(?![\w-])/.test(r.sel)) continue;
    assert.doesNotMatch(r.body, /transition[^;]*(box-shadow|all)|animation/, r.sel);
  }
});

test('列内容：最小高 66、内距 10/16/10/12、图示与文字间距 12（样品 .row；卡片在页面边距里，不再加安全区）', () => {
  const c = rule('.home-row-content');
  assert.match(c, new RegExp(`min-height:\\s*${rem(66)};`));
  assert.match(c, new RegExp(`padding:\\s*${rem(10)} ${rem(16)} ${rem(10)} ${rem(12)};`));
  assert.match(c, new RegExp(`gap:\\s*${rem(12)};`));
  assert.match(c, /align-items:\s*center;/);
  assert.doesNotMatch(c, /safe-/);
});

test('列内容层：没滑开时透明（卡片上缘亮边才看得到）；滑开时米白不透明（盖住底下的红色删除钮）', () => {
  assert.match(rule('.home-row-content'), /background:\s*transparent;/);
  assert.match(rule('.home-row.is-revealed .home-row-content'), /background:\s*var\(--drawer\);/);
});

test('删除钮在卡片里、跟卡片同圆角（贴齐上右下，被卡片的圆角＋overflow 裁）', () => {
  const r = rule('.home-row');
  assert.match(r, /overflow:\s*hidden;/);
  assert.match(r, /border-radius:\s*20px;/);
  const d = rule('.home-row-delete');
  assert.match(d, /position:\s*absolute;/);
  for (const side of ['top', 'right', 'bottom']) assert.match(d, new RegExp(`(^|[^-])${side}:\\s*0;`), `删除钮 ${side} 要贴齐卡片`);
  assert.doesNotMatch(d, /border-radius/, '圆角交给卡片裁，删除钮自己不另设');
});

test('列上的字：名称 17 中等、备注 13 灰字、金额 17 半粗等宽不换行（样品 .row-name／.row-note／.row-amt）', () => {
  const n = rule('.home-row-name');
  assert.match(n, /font:\s*var\(--font-body\);/);
  assert.match(n, /font-weight:\s*500;/);
  const note = rule('.home-row-note');
  assert.match(note, /font:\s*var\(--font-footnote\);/);
  assert.match(note, /color:\s*var\(--ink-2\);/);
  const a = rule('.home-row-amount');
  assert.match(a, /font-weight:\s*600;/);
  assert.match(a, /font-variant-numeric:\s*tabular-nums;/);
  assert.match(a, /flex:\s*none;/, '照内容宽，平常不折行（字最大时怎么办见 row-wrap.test.js）');
});

test('名称、金额行高 22（同样品；token 的 1.294 算出 21.998，字会被取整往上 1px，同月份标题的写法）', () => {
  for (const sel of ['.home-row-name', '.home-row-amount']) {
    const b = rule(sel);
    const font = b.search(/font:\s*var\(--font-body\);/);
    const lh = b.search(/line-height:\s*calc\(1rem \* 22 \/ 17\);/);
    assert.ok(font >= 0 && lh > font, `${sel}：line-height 要写在 font 简写之后`);
  }
});

test('增加对比度时，账单分类圆标照旧有实线框（灰色已删除圆标照旧没有），规则排在基础规则之后', () => {
  const marker = '@media (prefers-contrast: more) {';
  let found = -1;
  for (let i = css.indexOf(marker); i >= 0; i = css.indexOf(marker, i + 1)) {
    for (const m of blockAfter(css, marker, i).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const parts = m[1].split(',').map((s) => s.trim());
      if (parts.includes('.home-row .home-row-icon:not(.is-muted)') && /box-shadow:\s*inset 0 0 0 1px var\(--ink-2\)/.test(m[2])) found = i;
    }
  }
  assert.ok(found >= 0, '增加对比度区块要有 .home-row .home-row-icon:not(.is-muted) 的实线框');
  assert.ok(found > css.indexOf('\n.home-row .home-row-icon {'), '要排在基础规则之后');
});

// ---------- Task 9 审核留下的两个小问题（Task 10 一并修） ----------
test('圆标底色不靠运气：已删除灰底、TNG 无底色两条规则写在 40px 圆标规则之后（同优先度 0,2,0，后写的赢）', () => {
  const base = css.indexOf('\n.home-row .home-row-icon {');
  assert.ok(base >= 0, '找不到 .home-row .home-row-icon');
  assert.equal(css.split('\n.home-row .home-row-icon {').length - 1, 1);
  for (const sel of ['.home-row-icon.is-muted', '.home-row-icon.is-tng']) {
    const marker = `\n${sel} {`;
    assert.equal(css.split(marker).length - 1, 1, `${sel} 应该刚好有一条规则`);
    assert.ok(css.indexOf(marker) > base, `${sel} 要写在 .home-row .home-row-icon 之后，不然会被圆标底色盖掉`);
  }
});

test('键盘焦点框不被卡片圆角裁：列内容只在 :focus-visible 时跟卡片同圆角（平常不加，滑开时右缘才不会缺角）', () => {
  const f = rule('.home-row-content:focus-visible');
  assert.match(f, /outline-offset:\s*-2px;/);
  assert.match(f, /border-radius:\s*inherit;/);
  for (const r of allRules) {
    if (!/border-radius/.test(r.body)) continue;
    for (const p of r.sel.split(',').map((s) => s.trim())) {
      if (!/\.home-row-content(?![\w-])/.test(p)) continue;
      assert.ok(p.includes(':focus-visible'), `「${p}」让列内容平常就有圆角`);
    }
  }
});

test('删除钮焦点框：右侧两角（贴着卡片圆角的那两角）跟卡片同圆角；左侧两角在卡片里面，不用圆', () => {
  const d = rule('.home-row-delete:focus-visible');
  assert.match(d, /border-top-right-radius:\s*inherit;/);
  assert.match(d, /border-bottom-right-radius:\s*inherit;/);
  assert.doesNotMatch(d, /border-radius\s*:|left-radius/);
  assert.match(d, /outline-offset:\s*-4px;/);
});

test('「显示更多」跟卡片同宽（账单区不再满版，不用再扣安全区）', () => {
  const m = rule('.home-more');
  assert.match(m, /width:\s*100%;/);
  assert.match(m, /margin:\s*12px 0 0;/);
  assert.doesNotMatch(m, /safe-/);
});
