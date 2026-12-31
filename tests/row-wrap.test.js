// 改版 C Task 20-4 ⑪（用户 2026-12-05 选 A：字很大时首页账单的金额换到第二行）：照统计页分类列 .stats-row 的做法——
// 列允许换行、名称区留最小宽、金额留「−RM 9,999.99」的宽，放不下时金额整块换到下一行、靠右。不用 JS 量、不用 @container、不新增 @media。
// 差别：金额保留宽只在「最宽的一般金额放不下」时才生效（min-width 用 clamp 算）：
//   图示 40＋两个间距 12＋名称最小宽 78＋金额保留宽 116（都 ÷17 rem）＞ 列内宽（100%）→ 保留宽 116；放得下 → 0（金额照内容宽，跟现在一样）。
// 所以一般字级（17px）任何宽度的版面都跟现在一样；同一个字级、同一个宽度下，一般金额（到 RM 9,999.99）的列一起换或一起不换；
// 超长金额（RM 10,000 起，比保留宽还宽）自己换。
// 名称最小宽 78：17px、320 宽时「40＋12＋78＋12＋116＝258」还放得下列内宽 260（留 2px 给 iPhone 字宽的小差异）；
// 78 放得下 4 个中文字（68）与预设分类「TNG 自动」（约 73.4）。金额保留宽 116：「−RM 9,999.99」「+RM 9,999.99」17px 量到 115.64。
// 保留宽封顶在列内宽（min(…, 100%)）：辅助字级 40px 起，116 跟着字放大会比列内宽还宽，金额框伸出列外、靠右的字被列的圆角裁掉。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css } from './helpers/css-tokens.js';

// 所有规则（含 @media 里面的）：{ sel, body, depth }
const rules = () => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => {
  const at = m.index + m[0].indexOf(m[1].trim());
  const before = css.slice(0, at);
  const depth = (before.match(/\{/g) || []).length - (before.match(/\}/g) || []).length;
  return { sel: m[1].trim(), body: m[2], depth };
});
const decls = (body, prop) => [...body.matchAll(new RegExp(`(?<![\\w-])${prop}\\s*:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim());
const only = (sel) => {
  const r = rules().filter((x) => x.sel === sel && x.depth === 0);
  assert.equal(r.length, 1, `${sel} 最外层要刚好一条（现在 ${r.length} 条）`);
  return r[0].body;
};
const one = (body, prop, what) => {
  const v = decls(body, prop);
  assert.equal(v.length, 1, `${what} 的 ${prop} 要刚好一个（现在 ${JSON.stringify(v)}）`);
  return v[0];
};
const RESERVE = 'clamp(0px, (40px + 218rem / 17 - 100%) * 1000, min(116rem / 17, 100%))';

test('.home-row-content 允许换行；换行时两行间距 4（同统计页 row-gap，写在 gap 之后）；原本的 flex、置中、间距 12 照旧', () => {
  const b = only('.home-row-content');
  assert.equal(one(b, 'display', '.home-row-content'), 'flex');
  assert.equal(one(b, 'flex-wrap', '.home-row-content'), 'wrap');
  assert.equal(one(b, 'row-gap', '.home-row-content'), 'calc(4rem / 17)');
  assert.equal(one(b, 'gap', '.home-row-content'), 'calc(12rem / 17)');
  assert.equal(one(b, 'align-items', '.home-row-content'), 'center');
  // 先后：gap 是简写（同时设 row-gap 与 column-gap），写在 row-gap 后面会把行距盖回 12，所以 row-gap 一定要写在 gap 之后
  const at = (prop) => b.search(new RegExp(`(?<![\\w-])${prop}\\s*:`));
  assert.ok(at('row-gap') > at('gap'), `.home-row-content 的 row-gap 要写在 gap 之后（现在 row-gap 在第 ${at('row-gap')} 字、gap 在第 ${at('gap')} 字）`);
});

test('.home-row-text：名称区最小宽 78/17rem（伸缩基准），可以长也可以缩到 0', () => {
  const b = only('.home-row-text');
  assert.equal(one(b, 'flex', '.home-row-text'), '1 1 calc(78rem / 17)');
  assert.equal(one(b, 'min-width', '.home-row-text'), '0');
});

test(`.home-row-amount：不缩、靠右（margin-left: auto、text-align: right）、保留宽 ${RESERVE}`, () => {
  const b = only('.home-row-amount');
  assert.equal(one(b, 'flex', '.home-row-amount'), 'none');
  assert.equal(one(b, 'margin-left', '.home-row-amount'), 'auto');
  assert.equal(one(b, 'text-align', '.home-row-amount'), 'right');
  assert.equal(one(b, 'min-width', '.home-row-amount'), RESERVE);
  // 平常照内容宽、不会折行；比列内宽还宽（字最大的 RM 10,000 以上）才在 RM 后面折，不会凸出去被裁掉
  assert.equal(one(b, 'max-width', '.home-row-amount'), '100%');
  assert.deepEqual([decls(b, 'white-space'), one(b, 'overflow-wrap', '.home-row-amount')], [[], 'anywhere']);
});

test('字开到最大：一般金额（−RM 9,999.99，17px 量到 115.64）整个放得进列里；17–33px 照旧跟着手机的字级（用户 2026-12-23：最窄的手机金额凸出去）', () => {
  const v = one(only('.home-row-amount'), 'font-size', '.home-row-amount');
  assert.equal(v, 'min(1rem, (100vw - 2 * var(--margin) - 28rem / 17) / 6.9)', '28＝列的左右内距 12＋16');
  const px = (w, fs) => Math.min(fs, (w - 32 - (28 * fs) / 17) / 6.9);
  for (const w of [320, 375, 390, 430]) {
    for (const fs of [14, 17, 19, 23, 28, 33]) assert.equal(px(w, fs), fs, `${w} 宽 ${fs}px 不该缩`);
    for (const fs of [40, 47, 53]) assert.ok((115.64 / 17) * px(w, fs) <= w - 32 - (28 * fs) / 17, `${w} 宽 ${fs}px`);
  }
});

test('日期那一行：合计放不下就自己换到下一行、靠右；日期至少留 4 个字宽；平常照旧日期自己折行', () => {
  assert.equal(one(only('.home-day-header'), 'flex-wrap', '.home-day-header'), 'wrap');
  assert.equal(one(only('.home-day-header'), 'gap', '.home-day-header'), '0 12px');
  const label = only('.home-day-header > :first-child');
  assert.deepEqual([one(label, 'flex', '日期'), one(label, 'min-width', '日期'), one(label, 'text-wrap', '日期')], ['1 1 4em', '0', 'balance'], '折行时不会剩「一」自己一行');
  const net = only('.home-day-net');
  assert.deepEqual([one(net, 'flex', '合计'), one(net, 'max-width', '合计'), one(net, 'margin-left', '合计'), one(net, 'text-align', '合计'), decls(net, 'white-space')], ['none', '100%', 'auto', 'right', []]);
});

test('保留宽算式里的数字跟版面对得上：40px＝分类圆标宽，218＝两个间距 12＋名称最小宽 78＋金额保留宽 116', () => {
  // 圆标：一般分类与 TNG 图标都是 .home-row .home-row-icon 的 40×40（TNG 只改圆角）。
  // 不算：基础 .home-row-icon（36px 方块，分类管理页用；权重比 .home-row .home-row-icon 低）、圆标里的 img、分类管理页 .cat-row 的、AI 记账答案卡 .aip-row 的（不用这个算式）
  const icon = only('.home-row .home-row-icon');
  assert.equal(one(icon, 'width', '.home-row .home-row-icon'), '40px');
  const skip = (sel) => sel === '.home-row .home-row-icon' || sel === '.home-row-icon' || /\bimg\b/.test(sel) || sel.startsWith('.cat-row ') || sel.startsWith('.aip-row ');
  for (const r of rules().filter((x) => /home-row-icon/.test(x.sel) && !skip(x.sel))) {
    assert.deepEqual(decls(r.body, 'width'), [], `${r.sel} 不能另改圆标宽`);
    assert.deepEqual(decls(r.body, 'margin(?:-left|-right)?'), [], `${r.sel} 不能加左右外距`);
  }
  const g = one(only('.home-row-content'), 'gap', '.home-row-content').match(/^calc\((\d+)rem \/ 17\)$/);
  const n = one(only('.home-row-text'), 'flex', '.home-row-text').match(/^1 1 calc\((\d+)rem \/ 17\)$/);
  assert.ok(g && n, `间距、名称最小宽要写成 calc(Nrem / 17)（现在 ${JSON.stringify([g && g[0], n && n[0]])}）`);
  const gap = Number(g[1]);
  const nameMin = Number(n[1]);
  const m = RESERVE.match(/^clamp\(0px, \((\d+)px \+ (\d+)rem \/ 17 - 100%\) \* 1000, min\((\d+)rem \/ 17, 100%\)\)$/);
  assert.ok(m, '保留宽算式格式');
  assert.equal(Number(m[1]), 40);
  assert.equal(Number(m[2]), 2 * gap + nameMin + Number(m[3]), `218 要等于 2×${gap}＋${nameMin}＋${m[3]}`);
});

test('一般字级以下（14–17px）在 320–430 宽：保留宽不生效（版面跟现在一样），17px、320 宽还留 2px 余量；33px 任何宽都换行；字再大保留宽也不超过列内宽', () => {
  const margin = css.match(/--margin:\s*(\d+)px;/g);
  assert.equal(margin.length, 1, '--margin 只宣告一次');
  const page = Number(margin[0].match(/(\d+)px/)[1]);
  const pad = one(only('.home-row-content'), 'padding', '.home-row-content');
  const [, , r, , l] = pad.match(/^calc\((\d+)rem \/ 17\) calc\((\d+)rem \/ 17\) calc\((\d+)rem \/ 17\) calc\((\d+)rem \/ 17\)$/).map(Number);
  // 照 CSS 实际写的保留宽算（有没有封顶都读得出来，格式另由上面逐字锁）
  const val = one(only('.home-row-amount'), 'min-width', '.home-row-amount');
  const mm = val.match(/^clamp\(0px, \((\d+)px \+ (\d+)rem \/ 17 - 100%\) \* 1000, (?:min\((\d+)rem \/ 17, 100%\)|(\d+)rem \/ 17)\)$/);
  assert.ok(mm, `金额保留宽算式格式（现在 ${val}）`);
  const [icon, sum] = [Number(mm[1]), Number(mm[2])];
  const keep = Number(mm[3] || mm[4]);
  // 列内宽＝视窗 − 两边页面边距 − 列的左右内距；保留宽生效的条件＝ 图示 + sum·fs/17 − 内宽 > 0
  const inner = (w, fs) => w - 2 * page - ((l + r) * fs) / 17;
  const over = (w, fs) => icon + (sum * fs) / 17 - inner(w, fs);
  const reserve = (w, fs) => Math.max(0, Math.min(over(w, fs) * 1000, mm[3] ? Math.min((keep * fs) / 17, inner(w, fs)) : (keep * fs) / 17));
  for (const w of [320, 375, 390, 414, 430]) {
    for (const fs of [14, 15, 16, 17]) assert.ok(over(w, fs) <= 0, `${w} 宽 ${fs}px 不该换行（差 ${over(w, fs).toFixed(2)}）`);
    assert.ok(over(w, 33) > 0, `${w} 宽 33px 要换行`);
    // iOS 字级到辅助功能最大 53px：金额框（保留宽）不能比列内宽还宽，不然靠右的金额字伸出列外被裁掉
    for (const fs of [19, 21, 23, 28, 33, 40, 47, 53]) {
      assert.ok(reserve(w, fs) <= inner(w, fs) + 1e-9, `${w} 宽 ${fs}px：保留宽 ${reserve(w, fs).toFixed(2)} 比列内宽 ${inner(w, fs).toFixed(2)} 还宽`);
    }
  }
  assert.ok(over(320, 17) <= -2, `17px、320 宽要留 2px 余量（现在 ${(-over(320, 17)).toFixed(2)}）`);
});

test('只有这三条最外层规则管换行与宽度：@media 里没有改它们的 flex、宽度、外距、对齐；全档没有 @container', () => {
  const SEL = /\.home-row-(?:content|text|amount)(?![\w-])/;
  const PROPS = ['flex', 'flex-wrap', 'flex-basis', 'flex-grow', 'flex-shrink', 'min-width', 'max-width', 'width', 'margin-left', 'margin', 'text-align', 'row-gap', 'gap', 'order'];
  for (const r of rules().filter((x) => SEL.test(x.sel))) {
    const top = r.depth === 0 && ['.home-row-content', '.home-row-text', '.home-row-amount'].includes(r.sel);
    if (top) continue;
    for (const p of PROPS) assert.deepEqual(decls(r.body, p), [], `${r.sel}（深度 ${r.depth}）不能再改 ${p}`);
  }
  assert.doesNotMatch(css, /@container|container-type|container-name/);
});
