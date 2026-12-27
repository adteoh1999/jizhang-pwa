// 统计页的图（花钱日历＋每月，用户 2026-12-25 选定）：样子读 css/app.css，行为用假 DOM 跑 js/ui/spend-chart.js。
// 数字抄自设计的 chart.json
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, contrast, parse, ratio, resolve } from './helpers/contrast.js';
import { FakeNode, fakeDom, fire } from './helpers/fake-dom.js';

// ---------------- 样子 ----------------
const rule = (sel) => blockAfter(css, `\n${sel} {`);
const stops = (theme, name) => [...resolve(theme, name).matchAll(/#[0-9A-F]{6}/gi)].map((m) => parse(m[0]).rgb);

test('颜色照 chart.json，浅色一份、深色两块一样', () => {
  const want = {
    '--sc-1': ['#E9F5F4', '#1E2A2A'], '--sc-2': ['#CFECEF', '#213E41'], '--sc-3': ['#A5DAE0', '#28555B'], '--sc-4': ['#6FC0C9', '#32717A'],
    '--sc-tile': ['linear-gradient(180deg, #3A3A35, #1F1F1D)', 'linear-gradient(180deg, #E7FE54, #E7FE54)'], '--sc-tile-ink': ['#E7FE54', '#282828'],
    '--sc-track': ['rgba(40, 40, 40, 0.05)', 'rgba(241, 243, 230, 0.055)'], '--sc-track-next': ['rgba(40, 40, 40, 0.032)', 'rgba(241, 243, 230, 0.035)'],
    '--sc-bar': ['linear-gradient(180deg, #CFF0F3, #BFE8EC 40%, #A6DBE1)', 'linear-gradient(180deg, #3F868D, #2F6B72 40%, #24565C)'],
    '--sc-line': ['rgba(231, 254, 84, 0)', 'rgba(231, 254, 84, 0.62)'], '--sc-edge': ['rgba(231, 254, 84, 0)', 'rgba(231, 254, 84, 0.7)'],
    '--sc-n1': ['#434F4E', '#D4E0E0'], '--sc-n2': ['#324F52', '#C8E5E8'], '--sc-n3': ['#184D53', '#BCE9EF'], '--sc-n4': ['#004851', '#F1F3E6'],
  };
  for (const [name, [l, d]] of Object.entries(want)) {
    assert.equal(light[name], l, name);
    assert.equal(mediaDark[name], d, `${name} 跟系统的深色`);
    assert.equal(attrDark[name], d, `${name} App 里选的深色`);
  }
});

for (const theme of ['light', 'dark']) {
  test(`${theme} 看得清楚：四级底色上的几号和金额、选中那格、柱子上的字，都 ≥ 4.5`, () => {
    const ink = color(theme, '--ink').rgb;
    for (const n of [1, 2, 3, 4]) {
      const bg = color(theme, `--sc-${n}`).rgb;
      const day = contrast(color(theme, `--sc-n${n}`), bg);
      assert.ok(day >= 4.5, `第 ${n} 级的几号 ${day.toFixed(2)}`);
      assert.ok(ratio(ink, bg) >= 4.5, `第 ${n} 级的金额`);
    }
    for (const s of stops(theme, '--sc-tile')) assert.ok(ratio(color(theme, '--sc-tile-ink').rgb, s) >= 4.5, '选中那格');
    const card = color(theme, '--drawer').rgb;
    assert.ok(ratio(color(theme, '--ink-2-card').rgb, card) >= 4.5, '没账的 0、小数、平常的几号');
  });
}
test('几号的颜色都是实色、不靠变淡（v5.4）：四级各照自己的底；没账的照次要字；还没到的更淡、不能点；选中的跟黑块上的字', () => {
  for (const n of [1, 2, 3, 4]) assert.match(rule(`.sc-day.lv${n} span`), new RegExp(`color:\\s*var\\(--sc-n${n}\\)`));
  assert.match(rule('.sc-day span'), /color:\s*var\(--ink-2\)/);
  assert.match(rule('.sc-day:disabled span'), /color:\s*var\(--ink-3\)/);
  assert.match(css, /\.sc-card:not\(\[data-wait\]\) \.sc-day\[aria-pressed="true"\] span \{ color:\s*inherit; \}/);
  for (const sel of ['.sc-amt i', '.sc-bar.is-zero .sc-bar-v']) assert.match(rule(sel), /color:\s*var\(--ink-2\)/, sel);
  assert.match(rule('.sc-bar.is-next .sc-bar-m'), /color:\s*var\(--ink-3\)/);
  const faded = [...css.matchAll(/([^{}]*\.sc-(?:day|amt|bar)[^{}]*)\{([^{}]*)\}/g)].filter(([, , b]) => /opacity:\s*0?\.\d/.test(b)).map(([, s]) => s.trim()).filter((s) => !s.endsWith(':active'));
  assert.deepEqual(faded, []);
});

test('格子：圆角 12（卡 28 − 内距 16）、点的范围补到缝和 48 高；字不会超出格子', () => {
  assert.match(rule('.sc-card'), /border-radius:\s*28px/);
  assert.match(rule('.sc-day::before, .sc-tile'), /border-radius:\s*12px/);
  assert.match(rule('.sc-day::after'), /inset:\s*-2\.5px -3px/);
  assert.match(rule('.sc-day'), /white-space:\s*nowrap/);
});

test('会左右滑的那层：上面多留 40（圆扣跳起来不会被切掉）；看每天时不收手指、不能滑；超过 6 根左边才淡掉', () => {
  assert.match(rule('.sc-roll'), /inset:\s*-40px -16px -16px/);
  assert.match(rule('.sc-roll'), /pointer-events:\s*none/);
  assert.match(rule('.sc-roll'), /overflow:\s*hidden/);
  assert.match(rule('.sc-card.is-month .sc-roll'), /pointer-events:\s*auto/);
  assert.match(rule('.sc-card.is-month.is-many .sc-roll'), /overflow-x:\s*auto/);
  assert.match(rule('.sc-card.is-month.is-many .sc-roll'), /mask-image:\s*linear-gradient\(90deg, transparent 16px, #000 calc\(16px \+ var\(--fade, 34px\)\)\)/);
  assert.match(rule('.sc-x'), /pointer-events:\s*none/);
});

test('圆扣盖在黑块上面：黑块、选中那格的层级只在日历里算，不会漏出去盖住后面那层的圆扣', () => {
  assert.match(rule('.sc-days'), /isolation: isolate;/);
  assert.match(rule('.sc-tile'), /z-index: 1;/);
  assert.doesNotMatch(rule('.sc-roll') + rule('.sc-x'), /z-index/);
});

test('看不到的那一层整个藏起来（读屏、键盘到不了）', () => {
  assert.match(rule('.sc-card.is-month .sc-days'), /visibility:\s*hidden/);
  assert.match(rule('.sc-card:not(.is-month) .sc-bars'), /visibility:\s*hidden/);
  assert.match(rule('.sc-see.is-gone'), /visibility:\s*hidden/);
});

test('动效的时间和曲线照 chart.json；只动 transform、opacity（和藏起来、字色）', () => {
  assert.match(rule('.sc-tile'), /transition:\s*transform 420ms cubic-bezier\(0\.4, 0, 0\.15, 1\)/);
  assert.match(css, /\.sc-card:not\(\[data-wait\]\) \.sc-day\[aria-pressed="true"\] \{[^}]*color:\s*var\(--sc-tile-ink\)[^}]*transition:\s*color 160ms 200ms/);
  assert.match(rule('.sc-fil'), /transition:\s*transform 580ms cubic-bezier\(0\.25, 1\.35, 0\.4, 1\)/);
  assert.match(rule('.sc-card:not(.is-month) .sc-fil'), /transition:\s*transform 200ms ease-in/);
  assert.match(rule('.sc-size'), /transition:\s*transform 460ms cubic-bezier\(0\.3, 1\.3, 0\.5, 1\)/);
  assert.match(rule('.sc-card.is-month .sc-days'), /scale\(0\.95\)/);
  const bad = [...css.matchAll(/([^{}]*\.sc-[^{}]*)\{([^{}]*)\}/g)].flatMap(([, sel, body]) => [...body.matchAll(/transition:([^;]*);/g)]
    .flatMap((m) => m[1].split(/,(?![^(]*\))/).map((p) => p.trim().split(' ')[0])).filter((p) => !['transform', 'opacity', 'visibility', 'color', 'none', 'none!important'].includes(p)).map((p) => `${sel.trim()}：${p}`));
  assert.deepEqual(bad, []);
});

test('减少动态效果：过渡全关；增加对比度：卡、有账的格子、柱子、圆扣、「看这天」都有实线边', () => {
  const calm = css.slice(css.indexOf('\n.sc-card {'));
  assert.match(blockAfter(calm, '@media (prefers-reduced-motion: reduce)'), /\.sc-card \*, \.sc-card \*::before \{ transition: none !important; \}/);
  const hc = css.slice(css.lastIndexOf('.home-add, .sc-card, .inset-group'));
  assert.match(hc, /^\.home-add, \.sc-card, \.inset-group, \.info-card \{ box-shadow: 0 0 0 1px var\(--ink-2\); \}/);
  assert.match(hc, /\.sc-day\[class\*="lv"\]::before, \.sc-trk::after, \.sc-q, \.sc-see \{ box-shadow: inset 0 0 0 1px var\(--ink-2\); \}/);
  assert.match(hc, /\.sc-x \.bot-edge \{ stroke: var\(--ink-2\); \}/);
  assert.match(hc, /\.sc-bar\.is-next \.sc-bar-m \{ color: var\(--ink-2\); \}/, '还没到的月份：字不再淡');
});

test('第二行：左 58、右 42、隔 12；字很大放不下就分两行', () => {
  assert.match(rule('.stats-segs'), /display:\s*flex[^}]*flex-wrap:\s*wrap[^}]*gap:\s*12px[^}]*margin:\s*16px 0 0/s);
  assert.match(rule('.stats-segs > .segmented'), /flex:\s*42 1 5\.88rem[^}]*margin:\s*0/s);
  assert.match(rule('.stats-segs > .segmented:first-child'), /flex:\s*58 1 8\.12rem/);
  assert.match(rule('.stats-segs .segment'), /line-height: 1\.2;/, '两组的字一样高（不然差 1px）');
});

// ---------------- 行为（假 DOM） ----------------
const T = '2026-12-25';
const tx = (occurred_on, rm, kind = 'expense') => ({ kind, amount_minor: Math.round(rm * 100), occurred_on });
const OUT11 = [88.4, 52.6, 134.9, 36.2, 47.5, 61.8, 28.7, 95.3, 118.6, 24.9, 53.4];
const OUT12 = [42.5, 18.9, 0, 126, 64.2, 88.1, 23.4, 12.5, 56, 41.1, 0, 210.3, 96.8, 35, 27.6, 61.4, 18, 74.9, 152, 118.5, 33.2, 47.8, 29.9, 64.85, 86.8];
const day = (m, n) => `2026-${m}-${String(n).padStart(2, '0')}`;
const SAMPLE = [...OUT11.map((v, i) => tx(day(11, 20 + i), v)), ...OUT12.flatMap((v, i) => (v ? [tx(day(12, i + 1), v)] : [])), tx(day(11, 25), 2800, 'income'), tx(day(12, 1), 3000, 'income')];
const YEAR = Array.from({ length: 14 }, (_, i) => tx(`${i < 1 ? 2025 : i < 13 ? 2026 : 2027}-${String(((i + 11) % 12) + 1).padStart(2, '0')}-05`, 100 + i * 10)).filter((t) => t.occurred_on <= T);

/** 挂上去给 fn 玩。width：卡里面多宽（0＝这一页藏着）；root：手机的字级；reduced：减少动态效果。时间用假的，t.mock.timers.tick 才会走。 */
async function play(t, fn, { width = 372, root = 17, reduced = false, data = {}, enter = true } = {}) {
  const keep = Object.fromEntries(['document', 'Node', 'matchMedia', 'getComputedStyle', 'ResizeObserver', 'requestAnimationFrame'].map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  const anims = [];
  const mk = dom.doc.createElement;
  dom.doc.createElement = (tag) => {
    const el = mk(tag);
    let own = [];
    el.scrollLeft = 0;
    el.scrolls = [];
    el.scrollTo = (o) => { el.scrolls.push(o); el.scrollLeft = o.left; };
    el.animate = (frames, opt) => { const a = { el, frames, ...opt, id: '', on: true, cancel() { a.on = false; own = own.filter((x) => x !== a); } }; own.push(a); anims.push(a); return a; };
    el.getAnimations = () => [...own];
    return el;
  };
  const observers = [];
  const api = { root };
  Object.assign(globalThis, {
    document: dom.doc, Node: FakeNode, matchMedia: () => ({ matches: reduced }),
    requestAnimationFrame: (fn) => fn(),   // 提示条要用
    getComputedStyle: () => ({ fontSize: `${api.root}px` }),
    ResizeObserver: class { constructor(cb) { this.cb = cb; observers.push(this); } observe(el) { this.el = el; } },
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  try {
    const { mountSpendChart } = await import('../js/ui/spend-chart.js');
    const calls = { month: [], see: [] };
    const below = dom.doc.createElement('section');
    const chart = mountSpendChart({ onMonth: (m) => calls.month.push(m), onSeeDay: (d) => calls.see.push(d), below });
    dom.doc.body.append(chart.switcher, chart.card, below);
    const $ = (s) => chart.card.querySelector(s);
    const $$ = (s) => chart.card.querySelectorAll(s);
    const body = $('.sc-body');
    body.clientWidth = width;
    let now = { txs: SAMPLE, month: '2026-12', max: '2026-12', kind: 'expense', today: T, ...data };
    Object.assign(api, {
      chart, calls, anims, below, body, dom, $, $$,
      update: (over = {}, how) => { now = { ...now, ...over }; chart.update(now, how); },
      cell: (n) => $$('.sc-day')[n - 1],
      cells: () => $$('.sc-day').filter((c) => !c.hidden),
      bars: () => $$('.sc-bar').filter((c) => !c.hidden),
      tap: (el) => { assert.ok(!el.disabled && !el.hidden, '按得到'); fire(el, 'click'); },
      show: (id) => api.tap(chart.switcher.querySelectorAll('button')[id === 'day' ? 0 : 1]),
      line: () => $('.sc-line').children.map((c) => c.textContent),
      sum: () => $('.sc-sum .sr-only').textContent,
      picked: () => $$('.sc-day').filter((c) => !c.hidden && c.getAttribute('aria-pressed') === 'true').map((c) => $$('.sc-day').indexOf(c) + 1),
      at: (sel) => { const m = [.../-?[\d.]+(?:e-?\d+)?/g[Symbol.matchAll]($(sel).style.transform)].map((x) => Math.round(Number(x[0]) * 1000) / 1000); return m.length > 1 ? m : m[0]; },
      resize: (w) => { body.clientWidth = w; for (const o of observers) if (o.el === chart.card) o.cb(); },   // 盯整张卡：只改字级时宽度不变，是上面那块变高
      settle: () => t.mock.timers.tick(3000),
    });
    api.update();
    if (enter) { chart.enter(); api.settle(); anims.length = 0; }
    await fn(api);
  } finally {
    t.mock.timers.reset();
    for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  }
}

test('每天：星期日开头、格子数对；有账的有底色和整数金额、没账的只有几号、还没到的不能点；选中今天', (t) => play(t, (c) => {
  assert.equal(c.$('.sc-week').textContent, '日一二三四五六');
  assert.equal(c.cells().length, 31);
  assert.equal(c.cell(1).style.gridColumnStart, '3', '2026-12-01 是星期二');
  assert.deepEqual([4, 1, 2, 18].map((n) => /lv\d/.exec(c.cell(n).className)[0]), ['lv4', 'lv2', 'lv1', 'lv3']);
  assert.deepEqual([4, 12, 24, 3, 26].map((n) => c.cell(n).querySelector('b').textContent), ['126', '210', '65', '', '']);
  assert.doesNotMatch(c.cell(3).className, /lv/);
  assert.deepEqual([3, 25, 26, 31].map((n) => c.cell(n).disabled), [false, false, true, true]);
  assert.equal(c.cell(25).getAttribute('aria-label'), '12 月 25 日，支出 RM 86.80，1 笔');
  assert.deepEqual(c.picked(), [25]);
  assert.deepEqual(c.line(), ['12 月 25 日 周五 · 1 笔', '平均一天 RM 61.19']);
  assert.equal(c.sum(), 'RM 86.80');
  assert.equal(c.$('.sc-amt').textContent, 'RM86.80');
  assert.equal(c.body.style.height, '266px');
}));

test('黑块、圆扣对准选中那格；圆扣只有一颗，日历里 22', (t) => play(t, (c) => {
  assert.equal(c.$$('.bot').length, 1);
  assert.deepEqual(c.at('.sc-tile'), [5 * 54, 3 * 48]);
  assert.equal(c.at('.sc-x'), 5 * 54 + 48 - 4 - 24, '中心在右边界左 4');
  assert.equal(c.at('.sc-y'), 31 + 3 * 48 + 2 - 24, '上边界下 2');
  assert.equal(c.at('.sc-size'), 0.458);
}));

test('点别天：字、黑块、圆扣跟着换，圆扣小跳一下；分类和月份不动；「看这天」带着那一天', (t) => play(t, (c) => {
  c.tap(c.cell(3));
  assert.deepEqual(c.picked(), [3]);
  assert.equal(c.line()[0], '12 月 3 日 周四 · 没有记账');
  assert.equal(c.sum(), 'RM 0.00');
  assert.deepEqual(c.at('.sc-tile'), [4 * 54, 0]);
  assert.deepEqual(c.anims.map((a) => [a.el.className, a.duration]), [['sc-hop', 520]]);
  c.tap(c.$('.sc-see'));
  assert.deepEqual([c.calls.see, c.calls.month], [['2026-12-03'], []]);
  const lean = c.anims[0].frames[1].transform;
  c.anims.length = 0;
  c.tap(c.cell(3));
  assert.equal(c.anims.length, 0, '点同一天不做事');
  c.tap(c.cell(4));
  assert.match(lean + c.anims[0].frames[1].transform, /rotate\(-10deg\).*rotate\(10deg\)|rotate\(10deg\).*rotate\(-10deg\)/, '一次歪左、一次歪右');
}));

test('先记好的未来的账：那天有颜色、点得到，还没账的才锁', (t) => play(t, (c) => {
  assert.match(c.cell(30).className, /lv/);
  assert.equal(c.cell(30).disabled, false);
  assert.equal(c.cell(29).disabled, true);
  c.tap(c.cell(30));
  assert.equal(c.sum(), 'RM 40.00');
}, { data: { txs: [...SAMPLE, tx(day(12, 30), 40)] } }));

test('按「每月」：柱子高低照最多的那个月、不到 6 个月后面补；圆扣坐在那根的头上；高度、字换掉；不换月份', (t) => play(t, (c) => {
  c.show('month');
  assert.ok(c.chart.card.classList.contains('is-month'));
  assert.deepEqual(c.bars().map((b) => b.querySelector('.sc-bar-m').textContent), ['11 月', '12 月', '1 月', '2 月', '3 月', '4 月']);
  assert.deepEqual(c.bars().map((b) => b.querySelector('.sc-bar-v').textContent), ['742', '1,530', '', '', '', '']);
  assert.deepEqual(c.bars().map((b) => b.classList.contains('is-next')), [false, false, true, true, true, true]);
  assert.deepEqual(c.bars().map((b) => b.getAttribute('aria-pressed')), ['false', 'true', 'false', 'false', 'false', 'false']);
  assert.equal(c.bars()[2].getAttribute('aria-label'), '2027 年 1 月，还没到');
  assert.equal(c.at('.sc-x'), 27 + 63.6 - 24);
  assert.equal(c.at('.sc-y'), 11, '满的那根：圆扣就是它的头');
  assert.equal(c.at('.sc-size'), 1);
  assert.equal(c.body.style.height, '266px');
  assert.deepEqual(c.line(), ['12 月 · 23 笔', '平均一天 RM 61.19']);
  assert.equal(c.sum(), 'RM 1,529.75');
  assert.ok(c.$('.sc-see').classList.contains('is-gone'));
  assert.deepEqual(c.calls.month, []);
  assert.ok(c.anims.some((a) => a.el.className === 'sc-hop' && a.duration === 660), '翻一圈');
  c.show('day');
  assert.deepEqual(c.picked(), [25], '回来还是那天');
  assert.ok(!c.chart.card.classList.contains('is-month') && !c.$('.sc-see').classList.contains('is-gone'));
}));

test('点别的月份：交给统计页换整页；点正在看的那根不做事；还没到的只提示', (t) => play(t, (c) => {
  c.show('month');
  c.tap(c.bars()[0]);
  assert.deepEqual(c.calls.month, ['2026-11']);
  c.tap(c.bars()[1]);
  assert.deepEqual(c.calls.month, ['2026-11'], '本来就在看 12 月');
  c.tap(c.bars()[2]);
  assert.deepEqual(c.calls.month, ['2026-11']);
  assert.match(c.dom.doc.body.textContent, /1 月还没到/);
  assert.deepEqual(c.bars().map((b) => b.getAttribute('aria-disabled')), ['false', 'false', 'true', 'true', 'true', 'true'], '读屏知道还不能选（按了还是有提示）');
}));

test('换月份：每月——圆扣跳到那根、两根的头尾换色；每天——格子重弹、选中最后有账的那天', (t) => play(t, (c) => {
  c.show('month');
  c.settle();
  c.anims.length = 0;
  c.update({ month: '2026-11' }, 'pop');
  assert.deepEqual(c.bars().map((b) => b.getAttribute('aria-pressed')).slice(0, 2), ['true', 'false']);
  assert.equal(c.at('.sc-x'), 27 - 24);
  assert.ok(c.anims.some((a) => a.el.className === 'sc-hop' && a.duration === 600));
  assert.deepEqual(c.line(), ['11 月 · 11 笔', '平均一天 RM 67.48']);
  c.show('day');
  assert.deepEqual(c.picked(), [30]);
  assert.equal(c.cells().length, 30);
  assert.equal(c.cell(1).style.gridColumnStart, '1', '2026-11-01 是星期日');
  c.settle();
  c.anims.length = 0;
  c.update({ month: '2026-12' }, 'pop');
  const pops = c.anims.filter((a) => a.el.classList.contains('sc-day'));
  assert.equal(pops.length, 31);
  assert.deepEqual([pops[0].duration, pops[0].delay, pops[9].delay], [460, 0, 90]);
  assert.equal(c.chart.card.getAttribute('data-wait'), 'tile', '黑块等格子弹好才出现；圆扣一直看得到');
}));

test('换收入：没有那种账就跳到最后有的那天；不写平均一天；每月的柱子换成收入', (t) => play(t, (c) => {
  c.update({ kind: 'income' }, 'pop');
  assert.deepEqual(c.picked(), [1]);
  assert.deepEqual(c.line(), ['12 月 1 日 周二 · 1 笔', '']);
  assert.equal(c.cells().filter((x) => /lv/.test(x.className)).length, 1);
  c.show('month');
  assert.deepEqual(c.bars().slice(0, 2).map((b) => b.querySelector('.sc-bar-v').textContent), ['2,800', '3,000']);
  c.update({ kind: 'expense' }, 'pop');
  c.show('day');
  assert.deepEqual(c.picked(), [1], '1 日也有支出：不动');
}));

test('整个月没有账：不选哪天、没有圆扣黑块、没有「看这天」；点一天就选中，黑块直接出现在那里（不从别处滑来）；每月那根圆扣坐最下面', (t) => play(t, (c) => {
  c.update({ month: '2026-10', txs: [...SAMPLE, tx('2026-09-03', 50)] }, 'pop');
  assert.deepEqual(c.picked(), []);
  assert.deepEqual(c.line(), ['10 月没有记账', '']);
  assert.equal(c.sum(), 'RM 0.00');
  assert.ok(c.$('.sc-x').classList.contains('is-gone') && c.$('.sc-tile').classList.contains('is-gone') && c.$('.sc-see').classList.contains('is-gone'));
  assert.ok(!c.anims.some((a) => a.el === c.$('.sc-tile')), '没有选中：等到了黑块也不闪');
  c.settle();
  assert.ok(!c.anims.some((a) => a.el === c.$('.sc-tile')), '没有选中：等到了黑块也不闪');
  c.anims.length = 0;
  const still = [];
  for (const el of [c.$('.sc-x'), c.$('.sc-tile')]) {
    let v = '';
    Object.defineProperty(el.style, 'transform', { get: () => v, set: (n) => { v = n; still.push(el.classList.contains('sc-still')); } });
  }
  c.tap(c.cell(8));
  assert.deepEqual(still, [true, true], '直接放好');
  assert.deepEqual(c.picked(), [8]);
  assert.ok(!c.$('.sc-x').classList.contains('is-gone') && !c.$('.sc-see').classList.contains('is-gone'));
  assert.equal(c.anims.length, 0, '刚出现：不跳');
  c.show('month');
  assert.deepEqual(c.bars().map((b) => b.querySelector('.sc-bar-v').textContent).slice(0, 4), ['50', '0', '742', '1,530']);
  assert.ok(c.bars()[1].classList.contains('is-zero'));
  assert.deepEqual(c.bars().map((b) => b.getAttribute('aria-disabled')), ['false', 'false', 'false', 'false', 'true', 'true'], '过去没账的月份照样能选');
  assert.equal(c.at('.sc-y'), 11 + 206 - 48);
}));

test('同步进来、刚记一笔：数字直接换，不重播、选中那天不变、元素不重建（焦点不会掉）', (t) => play(t, (c) => {
  c.tap(c.cell(9));
  c.settle();
  const el = c.cell(9);
  el.focus();
  c.anims.length = 0;
  c.update({ txs: [...SAMPLE, tx(day(12, 9), 44), tx(day(12, 3), 5)] });
  assert.deepEqual(c.picked(), [9]);
  assert.equal(c.cell(9), el);
  assert.equal(c.dom.doc.activeElement, el);
  assert.equal(el.querySelector('b').textContent, '100');
  assert.equal(c.cell(3).querySelector('b').textContent, '5');
  assert.equal(c.anims.length, 0);
}));

test('空的月份同步进来第一笔：选到有账的那天', (t) => play(t, (c) => {
  c.update({ month: '2026-10' });
  assert.deepEqual(c.picked(), []);
  c.update({ txs: [...SAMPLE, tx('2026-10-08', 9)] });
  assert.deepEqual(c.picked(), [8]);
}));

test('会不会打断动效：正在播的时候来了新资料，不关过渡；没在播才直接换', (t) => play(t, (c) => {
  const seen = [];
  const add = c.chart.card.classList.add;
  c.chart.card.classList.add = (...n) => { seen.push(...n); add(...n); };
  c.show('month');
  c.update({ txs: [...SAMPLE, tx(day(12, 9), 44)] });
  t.mock.timers.tick(950);   // 第 7 根晚 360 才开始长、长 580：940 才到
  c.update({ txs: [...SAMPLE, tx(day(12, 9), 45)] });
  assert.ok(!seen.includes('sc-still'), '柱子还在长：让它自己长到新的高度');
  c.settle();
  c.update({ txs: SAMPLE });
  assert.ok(seen.includes('sc-still'));
  assert.ok(!c.chart.card.classList.contains('sc-still'), '换完就拿掉');
}));

test('回「每天」：隔天、离开超过 10 分钟——切换回到每天、选今天；平常换月份、换收支都不动切换', (t) => play(t, (c) => {
  const on = () => c.chart.switcher.querySelectorAll('button').findIndex((b) => b.getAttribute('aria-checked') === 'true');
  c.tap(c.cell(9));
  c.show('month');
  c.update({ month: '2026-11' }, 'pop');
  c.update({ kind: 'income' }, 'pop');
  c.update({ month: '2026-12', kind: 'expense' });
  assert.equal(on(), 1, '记住他这次选的');
  c.chart.toDay();
  assert.equal(on(), 0);
  assert.deepEqual(c.picked(), [25]);
  c.show('month');
  c.update({ today: '2026-12-26' });
  assert.equal(on(), 0);
  assert.deepEqual(c.picked(), [26]);
}));

test('这一页藏着时只写字；进来才量宽度、排位置、播进场；每次进来都播，第一次慢一点', (t) => play(t, (c) => {
  const waits = [];
  const set = c.chart.card.setAttribute.bind(c.chart.card);
  c.chart.card.setAttribute = (k, v) => { if (k === 'data-wait') waits.push([v, c.chart.card.classList.contains('sc-still')]); set(k, v); };
  assert.equal(c.anims.length, 0);
  assert.equal(c.sum(), 'RM 86.80');
  assert.ok(!c.body.style.height);
  c.body.clientWidth = 372;
  c.chart.enter();
  assert.equal(c.body.style.height, '266px');
  let pops = c.anims.filter((a) => a.el.classList.contains('sc-day'));
  assert.deepEqual([pops.length, pops[5].delay], [31, 100]);
  assert.equal(c.chart.card.getAttribute('data-wait'), 'all', '黑块、圆扣最后才出现');
  assert.deepEqual(waits, [['all', true]], '马上不见，不是 160 毫秒淡掉（不然一进来先闪一下）');
  t.mock.timers.tick(899);
  assert.ok(c.chart.card.hasAttribute('data-wait'));
  t.mock.timers.tick(1);
  assert.ok(!c.chart.card.hasAttribute('data-wait'));
  c.anims.length = 0;
  c.chart.enter();
  pops = c.anims.filter((a) => a.el.classList.contains('sc-day'));
  assert.equal(pops[5].delay, 50);
  c.tap(c.cell(9));
  assert.ok(!c.chart.card.hasAttribute('data-wait'), '还没等到就点了：马上出现');
}, { width: 0, enter: false }));

test('在别的页时来了新账：先写字，进来才照新的排（圆扣、黑块、几行都对）', (t) => play(t, (c) => {
  c.resize(0);
  c.update({ month: '2026-08', txs: [...SAMPLE, tx('2026-08-30', 62)] });
  assert.equal(c.sum(), 'RM 62.00');
  assert.equal(c.body.style.height, '266px', '看不到：还没排');
  c.anims.length = 0;
  c.update({ month: '2026-12' }, 'pop');
  assert.equal(c.anims.length, 0, '看不到：不播');
  c.update({ month: '2026-08' });
  c.body.clientWidth = 372;
  c.chart.enter();
  assert.equal(c.body.style.height, '314px', '六行');
  assert.deepEqual(c.at('.sc-tile'), [0, 5 * 48]);
}));

test('在「每月」进来：柱子一根一根从下面长出来，圆扣等柱子长得差不多才出现', (t) => play(t, (c) => {
  c.show('month');
  c.settle();
  c.anims.length = 0;
  c.chart.enter();
  const grow = c.anims.filter((a) => a.el.className === 'sc-fil');
  assert.deepEqual(grow.slice(0, 2).map((a) => [a.frames[0].transform, a.duration, a.delay]), [['translateY(206px)', 580, 0], ['translateY(206px)', 580, 60]]);
  assert.equal(grow[1].frames[1].transform, 'translateY(0px)', '最多的那根长到顶');
  assert.equal(c.chart.card.getAttribute('data-wait'), 'all');
  t.mock.timers.tick(420);
  assert.ok(!c.chart.card.hasAttribute('data-wait'));
}));

test('没经过「进来」就看得到（宽度变了、转向、改字级）：照新的宽度排，不播', (t) => play(t, (c) => {
  c.resize(252);
  assert.equal(c.at('.sc-tile')[1], 3 * 48);
  assert.ok(Math.abs(c.at('.sc-tile')[0] - 5 * (216 / 7 + 6)) < 0.01);
  assert.ok(Math.abs(c.at('.sc-x') - (5 * (216 / 7 + 6) + 108 / 7 + 18 - 24)) < 0.01, '格子窄：小圆扣往右让，不压到几号');
  c.root = 34;
  c.resize(252);
  assert.equal(c.chart.card.style['--k'], '1.3', '只改了字级');
  assert.equal(c.anims.length, 0);
}));

test('超过 6 个月：可以滑、一打开停在最右边；换到画面外的月份先滑过去；左边滑到底就不淡', (t) => play(t, (c) => {
  c.show('month');
  const roll = c.$('.sc-roll');
  assert.ok(c.chart.card.classList.contains('is-many'));
  assert.equal(c.bars().length, 12);
  assert.equal(c.$('.sc-strip').style.width, `${692 + 32}px`);
  assert.equal(roll.scrollLeft, 692 - 372);
  assert.equal(c.at('.sc-x'), 27 + 58 * 11 - 24);
  assert.deepEqual([0, 5, 6, 8].map((i) => c.bars()[i].querySelector('.sc-fil').style.transitionDelay), ['0ms', '0ms', '0ms', '120ms'], '看得到的第一根先长');
  c.settle();
  roll.scrolls.length = 0;
  c.update({ month: '2026-11' }, 'pop');
  assert.equal(roll.scrolls.length, 0, '看得到：不滑');
  c.update({ month: '2026-02' }, 'pop');
  assert.deepEqual(roll.scrolls, [{ left: 58 - 34, behavior: 'smooth' }]);
  roll.scrollLeft = 0;
  fire(roll, 'scroll');
  assert.equal(roll.style['--fade'], '0px');
  assert.ok(!('--fade' in c.chart.card.style), '只设在会滑的那层：滑的时候不用整张卡重算');
  roll.scrollLeft = 200;
  c.resize(372);
  assert.equal(roll.scrollLeft, 200, '只是高度变了：不动他滑到的地方');
  fire(roll, 'scroll');
  assert.equal(roll.style['--fade'], '34px');
  c.body.style.height = '没动';
  fire(roll, 'scroll');
  assert.equal(c.body.style.height, '没动', '看每月时滑来滑去：不重排');
  c.show('day');
  assert.equal(c.at('.sc-x'), 4 * 54 + 20 + 200, '圆扣还在会滑的那层：要加上现在滑到哪');
  roll.scrollLeft = 204;
  fire(roll, 'scroll');
  assert.equal(c.at('.sc-x'), 4 * 54 + 20 + 204, '滑到一半按的：那层停下来之前又动了一点，跟着补上');
}, { data: { txs: YEAR } }));

test('进来时停在最右边，不是停在选中那根刚好看得到的地方', (t) => play(t, (c) => {
  assert.equal(c.$('.sc-roll').scrollLeft, 692 - 372);
}, { data: { txs: YEAR, month: '2026-11' } }));

test('按「每月」时选中的月份不在画面里：先换好位置再飞，圆扣从原来那天出发', (t) => play(t, (c) => {
  c.update({ month: '2026-01' }, 'pop');
  c.settle();
  const x = c.$('.sc-x');
  const seen = [];
  let v = x.style.transform;
  Object.defineProperty(x.style, 'transform', { get: () => v, set: (n) => { v = n; seen.push([n, c.$('.sc-roll').scrollLeft]); } });
  c.show('month');
  assert.deepEqual(seen.map(([n, s]) => [Math.round(parseFloat(n.slice(11))), s]), [[1 * 54 + 20 + 0, 0], [3, 0]]);
}, { data: { txs: YEAR } }));

test('看的月份没有柱子（比第一笔还早）：没有选中、没有圆扣，字照写', (t) => play(t, (c) => {
  c.show('month');
  c.update({ month: '2026-05' }, 'pop');
  assert.ok(c.bars().every((b) => b.getAttribute('aria-pressed') === 'false'));
  assert.ok(c.$('.sc-x').classList.contains('is-gone'));
  assert.equal(c.line()[0], '5 月没有记账');
}));

test('高度变了：下面的分类从原来的位置滑过来（360、只动 transform）；高度一样不播', (t) => play(t, (c) => {
  let top = 700;
  c.below.getBoundingClientRect = () => ({ top });
  Object.defineProperty(c.body.style, 'height', { get: () => '', set: (v) => { top = 434 + parseFloat(v); } });
  c.update({ month: '2026-08', txs: [...SAMPLE, tx('2026-08-01', 5)] }, 'pop');   // 8 月有六行
  const slides = c.anims.filter((a) => a.el === c.below);
  assert.deepEqual(slides.map((a) => [a.frames[0].transform, a.frames[1].transform, a.duration]), [['translateY(-48px)', 'none', 360]]);
  c.update({ month: '2026-12' }, 'pop');
  assert.deepEqual([slides[0].on, c.anims.filter((a) => a.el === c.below).length], [false, 2], '还没滑完又换：旧的停掉，从现在的位置接着滑');
  c.anims.length = 0;
  c.update({ month: '2026-08' });
  assert.equal(c.anims.filter((a) => a.el === c.below).length, 0, '不是他按的：直接换');
  c.update({ month: '2026-12' });
  c.show('month');
  assert.equal(c.anims.filter((a) => a.el === c.below).length, 0);
}));

test('减少动态效果：什么都不播、黑块马上出现、滑动直接跳过去', (t) => play(t, (c) => {
  let top = 0;
  c.below.getBoundingClientRect = () => ({ top: top += 48 });
  c.chart.enter();
  assert.ok(!c.chart.card.hasAttribute('data-wait'));
  c.tap(c.cell(9));
  c.show('month');
  c.update({ month: '2026-02' }, 'pop');
  assert.equal(c.anims.length, 0);
  assert.equal(c.$('.sc-roll').scrolls.pop().behavior, 'auto');
}, { reduced: true, data: { txs: YEAR } }));

test('大数字缩到放得下；格子里再不行就只留颜色；字很大、手机很窄时月份的字也放得进', (t) => play(t, (c) => {
  assert.deepEqual([9, 10, 11].map((n) => c.cell(n).querySelector('b').textContent), ['1.2万', '', '<1']);
  assert.match(c.cell(10).className, /lv4/);
  const sum = c.$('.sc-amt');
  sum.clientWidth = 200;
  sum.scrollWidth = 400;
  c.tap(c.cell(10));
  assert.equal(sum.style.fontSize, '22px', '封顶 44 的一半');
}, { width: 252, root: 32, data: { txs: [tx(day(12, 9), 12345), tx(day(12, 10), 99999999.99), tx(day(12, 11), 0.5)] } }));
