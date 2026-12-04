// 统计页每月面积图（改版 C Task 12，设计 §5.6、§6.4–6.5；样子照样品 v3 .trend-card）：
// 元件 mountMonthTrend 用最小的假 DOM 跑行为（照 tests/ring.test.js 的做法）；统计页接线读原始码；样子读 CSS。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { CHART, monotonePath, monthPoints, curveYAt, drawSteps, trendTipText, trendSummary, trendMonthLabel } from '../js/chart.js';
import { shiftMonth } from '../js/dates.js';
import { DUR } from '../js/ui/motion.js';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const SRC = read('js/ui/month-trend.js');
const sv = read('js/ui/stats-view.js');

// 切出原始码的一段：起点、终点都要找得到，终点在起点之后
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, `找不到 ${to}`);
  return s.slice(a, b);
};

function jsFiles(dir) {
  const out = [];
  for (const e of readdirSync(new URL(dir, root), { withFileTypes: true })) {
    const rel = `${dir}${e.name}`;
    if (e.isDirectory()) out.push(...jsFiles(`${rel}/`));
    else if (e.name.endsWith('.js')) out.push(rel);
  }
  return out;
}

// ---------------- 假 DOM（只够 h()、SVG 元素与 mountMonthTrend 用）----------------
class FakeNode {}
function fakeDom() {
  const anims = [];   // 每次 el.animate（依呼叫顺序）；cancel 过的标 cancelled
  const sets = [];    // setAttribute 纪录 [元素, 名, 值]
  const mk = (tag) => {
    const el = new FakeNode();
    const cls = new Set();
    const own = [];
    const on = {};
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [], hidden: false,
      style: { transform: '', opacity: '', left: '', width: '', setProperty(k, v) { this[k] = v; } },
      setAttribute(k, v) {
        const s = String(v);
        sets.push([el, k, s]);
        if (k === 'class') el.className = s;
        else if (k === 'hidden') el.hidden = true;
        else el.attrs[k] = s;
      },
      getAttribute(k) { return k in el.attrs ? el.attrs[k] : null; },
      removeAttribute(k) { if (k === 'hidden') el.hidden = false; delete el.attrs[k]; },
      append(...cs) { el.children.push(...cs); },
      replaceChildren(...cs) { el.children = [...cs]; },
      addEventListener(type, fn) { (on[type] ||= []).push(fn); },
      fire(type) { for (const fn of on[type] || []) fn({ type, currentTarget: el, target: el, preventDefault() {} }); },
      classList: {
        add: (...ns) => ns.forEach((n) => cls.add(n)),
        remove: (...ns) => ns.forEach((n) => cls.delete(n)),
        toggle: (n, force = !cls.has(n)) => { if (force) cls.add(n); else cls.delete(n); return force; },
        contains: (n) => cls.has(n),
      },
      animate(keyframes, options) {
        const a = { el, keyframes, options, id: '', cancelled: false, cancel() { this.cancelled = true; } };
        own.push(a); anims.push(a);
        return a;
      },
      getAnimations({ subtree = false } = {}) {
        const mine = own.filter((a) => !a.cancelled);
        return subtree ? [...mine, ...el.children.filter((c) => c instanceof FakeNode).flatMap((c) => c.getAnimations({ subtree: true }))] : mine;
      },
    });
    Object.defineProperty(el, 'className', {
      get: () => [...cls].join(' '),
      set: (v) => { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((n) => cls.add(n)); },
    });
    Object.defineProperty(el, 'textContent', {
      get: () => el.children.map((c) => (c instanceof FakeNode ? c.textContent : String(c))).join(''),
      set: (v) => { el.children = [String(v)]; },
    });
    return el;
  };
  return { document: { createElement: (t) => mk(t), createElementNS: (_ns, t) => mk(t) }, anims, sets };
}

/** 换上假 DOM（reduced：减少动态效果）跑 fn，结束还原全域。 */
async function withChart(fn, { reduced = false } = {}) {
  const keep = { document: globalThis.document, Node: globalThis.Node, matchMedia: globalThis.matchMedia };
  const dom = fakeDom();
  globalThis.document = dom.document;
  globalThis.Node = FakeNode;
  if (reduced) globalThis.matchMedia = (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' });
  try {
    const { mountMonthTrend } = await import('../js/ui/month-trend.js');
    const container = dom.document.createElement('div');
    const picks = [];
    const chart = mountMonthTrend(container, { onPick: (m) => picks.push(m) });
    assert.equal(container.children.length, 1, '卡片挂进 container');
    await fn({ chart, card: container.children[0], dom, picks });
  } finally {
    for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  }
}

const tree = (el) => [el, ...el.children.filter((c) => c instanceof FakeNode).flatMap(tree)];
const kids = (el) => el.children.filter((c) => c instanceof FakeNode);
function find(rootEl, name) {
  const hit = tree(rootEl).filter((e) => e.classList.contains(name));
  assert.equal(hit.length, 1, `.${name} 应该刚好一个`);
  return hit[0];
}
// 'translate(12.5%, 40%)' → [12.5, 40]；'translateX(50%)' → [50]（一定要是百分比）
function nums(t) {
  const m = /^translateX?\((.+)\)$/.exec(t);
  assert.ok(m, `transform 格式：${t}`);
  return m[1].split(',').map((s) => {
    const v = s.trim();
    assert.ok(v.endsWith('%'), `要用百分比（不量宽度）：${t}`);
    return Number(v.slice(0, -1));
  });
}
const pct = (s) => { assert.ok(String(s).endsWith('%'), `要用百分比：${s}`); return Number(String(s).slice(0, -1)); };
const pctX = (x) => (x / CHART.W) * 100;
const pctY = (y) => (y / CHART.H) * 100;
const close = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;

// 从 start 起连续的月份
const run = (start, ...totals) => totals.map((total, i) => ({ month: shiftMonth(start, i), total }));
// 样品 v3 的 2026 年每月支出（sen）；4 月没记账
const S12 = run('2026-01', 216595, 341523, 217460, 0, 227520, 278631, 202964, 221299, 264918, 209120, 343200, 548444);
const MARKS = ['trend-focus-at', 'trend-guide-at', 'trend-tip-at'];

// ---------------- 元件：update ----------------

test('mountMonthTrend：一般（12 个月）——固定 viewBox 画线与面积、每月一个按钮与横轴数字、正在看的月份标记全用百分比', async () => {
  await withChart(({ chart, card }) => {
    chart.update({ series: S12, month: '2026-12', kind: 'expense' });
    assert.ok(card.classList.contains('trend-card'));
    assert.equal(find(card, 'trend-title').textContent, '每月支出');
    assert.equal(find(card, 'trend-sub').textContent, '最近 12 个月');
    assert.equal(find(card, 'trend-sub').hidden, false);
    const svg = find(card, 'trend-svg');
    assert.equal(svg.attrs.viewBox, `0 0 ${CHART.W} ${CHART.H}`);
    assert.equal(svg.attrs.preserveAspectRatio, 'none');
    const pts = monthPoints(S12);
    const d = monotonePath(pts);
    assert.equal(find(card, 'trend-line').attrs.d, d);
    const area = find(card, 'trend-area').attrs.d;
    assert.ok(area.startsWith(d) && area.endsWith('Z'), area);
    // 读屏：图是一个 group（一句摘要）；线、标记、横轴数字都 aria-hidden
    const box = find(card, 'trend-box');
    assert.equal(box.attrs.role, 'group');
    assert.equal(box.attrs['aria-label'], trendSummary(S12, 'expense'));
    for (const c of ['trend-win', 'trend-marks', 'trend-axis']) assert.equal(find(card, c).attrs['aria-hidden'], 'true', c);
    // 每个月一个按钮：读屏句子、选中的 aria-current="date"、点按区左右连成一片（百分比）
    const btns = kids(find(card, 'trend-hit'));
    assert.equal(btns.length, 12);
    let edge = 0;
    btns.forEach((b, i) => {
      assert.equal(b.tagName, 'BUTTON');
      assert.equal(b.attrs.type, 'button');
      assert.equal(b.attrs['aria-label'], trendMonthLabel(S12[i].month, 'expense', S12[i].total));
      assert.equal(b.attrs['aria-current'] ?? null, i === 11 ? 'date' : null, `按钮 ${i}`);
      const l = pct(b.style.left);
      const w = pct(b.style.width);
      assert.ok(close(l, edge), `按钮 ${i} 左缘 ${l} ≠ ${edge}`);
      assert.ok(l <= pctX(pts[i][0]) && pctX(pts[i][0]) <= l + w, `按钮 ${i} 要盖住那个月的点`);
      edge = l + w;
    });
    assert.ok(close(edge, 100), `点按区到右缘：${edge}`);
    // 横轴：月份数字 1–12、位置用百分比、正在看的月份加 on
    const ticks = kids(find(card, 'trend-axis'));
    assert.deepEqual(ticks.map((t) => t.textContent), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
    ticks.forEach((t, i) => {
      assert.ok(close(pct(t.style.left), pctX(pts[i][0])), `横轴 ${i}`);
      assert.equal(t.classList.contains('on'), i === 11, `横轴 ${i} on`);
    });
    // 标记：圆点 translate(x%, y%)、虚线 translateX(x%)；12 月在后 1/3 → 泡泡右缘贴图右缘
    const [x, y] = pts[11];
    const [fx, fy] = nums(find(card, 'trend-focus-at').style.transform);
    assert.ok(close(fx, pctX(x)) && close(fy, pctY(y)), `圆点 ${fx}, ${fy}`);
    assert.ok(close(nums(find(card, 'trend-guide-at').style.transform)[0], pctX(x)));
    assert.deepEqual(nums(find(card, 'trend-tip-at').style.transform), [100]);
    assert.deepEqual(nums(find(card, 'trend-tip').style.transform), [-100]);
    assert.equal(find(card, 'trend-tip').textContent, trendTipText('2026-12', 548444));
    for (const c of MARKS) assert.equal(find(card, c).style.opacity, '', c);
    assert.equal(find(card, 'trend-note').hidden, true);
    assert.equal(find(card, 'trend-empty').hidden, true);
    assert.equal(find(card, 'trend-single-at').hidden, true, '一般模式没有单点');
    // 中间 1/3 → 置中在 x；前 1/3 → 左缘贴图左缘
    chart.update({ series: S12, month: '2026-06', kind: 'expense' });
    assert.ok(close(nums(find(card, 'trend-tip-at').style.transform)[0], pctX(pts[5][0])));
    assert.deepEqual(nums(find(card, 'trend-tip').style.transform), [-50]);
    chart.update({ series: S12, month: '2026-02', kind: 'expense' });
    assert.deepEqual(nums(find(card, 'trend-tip-at').style.transform), [0]);
    assert.deepEqual(nums(find(card, 'trend-tip').style.transform), [0]);
  });
});

test('mountMonthTrend：资料没变（series 与 kind 一样）只移标记，不重画线、横轴、按钮；换类型或资料变了才重画', async () => {
  await withChart(({ chart, card, dom }) => {
    chart.update({ series: S12, month: '2026-12', kind: 'expense' });
    const axis = find(card, 'trend-axis');
    const hit = find(card, 'trend-hit');
    const line = find(card, 'trend-line');
    const axisKids = axis.children;
    const hitKids = hit.children;
    const dSets = () => dom.sets.filter(([el, k]) => el === line && k === 'd').length;
    const n0 = dSets();
    // 背景重画：新的阵列、一样的值
    chart.update({ series: S12.map((m) => ({ ...m })), month: '2026-03', kind: 'expense' });
    assert.equal(axis.children, axisKids, '横轴没重建');
    assert.equal(hit.children, hitKids, '按钮没重建');
    assert.equal(dSets(), n0, '线没重画');
    assert.equal(hitKids[2].attrs['aria-current'], 'date');
    assert.equal(hitKids[11].attrs['aria-current'] ?? null, null);
    assert.ok(kids(axis)[2].classList.contains('on') && !kids(axis)[11].classList.contains('on'));
    const [x, y] = monthPoints(S12)[2];
    const [fx, fy] = nums(find(card, 'trend-focus-at').style.transform);
    assert.ok(close(fx, pctX(x)) && close(fy, pctY(y)));
    assert.equal(find(card, 'trend-tip').textContent, trendTipText('2026-03', S12[2].total));
    // 换类型（数字一样）→ 重画：标题、按钮读屏句子都换
    chart.update({ series: S12, month: '2026-03', kind: 'income' });
    assert.notEqual(hit.children, hitKids, '换类型要重建按钮');
    assert.equal(find(card, 'trend-title').textContent, '每月收入');
    assert.equal(kids(hit)[0].attrs['aria-label'], trendMonthLabel('2026-01', 'income', S12[0].total));
    // 资料变了 → 重画线
    const n1 = dSets();
    const more = S12.map((m, i) => (i === 11 ? { ...m, total: m.total + 100 } : m));
    chart.update({ series: more, month: '2026-03', kind: 'income' });
    assert.ok(dSets() > n1, '资料变了要重画线');
    assert.equal(line.attrs.d, monotonePath(monthPoints(more)));
  });
});

test('mountMonthTrend：看的月份不在窗口 → 不标记（透明、没有 aria-current、横轴不加粗），下面写一句（早于第一笔／12 个月以前分开说）', async () => {
  await withChart(({ chart, card }) => {
    const five = run('2026-08', 500, 0, 1200, 300, 800);   // 2026-08..2026-12
    const note = find(card, 'trend-note');
    chart.update({ series: five, month: '2026-03', kind: 'expense' });
    for (const c of MARKS) assert.equal(find(card, c).style.opacity, '0', c);
    assert.ok(kids(find(card, 'trend-hit')).every((b) => !('aria-current' in b.attrs)));
    assert.ok(kids(find(card, 'trend-axis')).every((t) => !t.classList.contains('on')));
    assert.equal(note.hidden, false);
    assert.equal(note.textContent, '2026 年 8 月才开始记支出');
    chart.update({ series: five, month: '2025-10', kind: 'expense' });
    assert.equal(note.textContent, '这个月不在最近 12 个月里');
    chart.update({ series: five, month: '2026-09', kind: 'expense' });
    for (const c of MARKS) assert.equal(find(card, c).style.opacity, '', c);
    assert.equal(note.hidden, true);
    assert.equal(kids(find(card, 'trend-hit'))[1].attrs['aria-current'], 'date');
  });
});

test('mountMonthTrend：从来没记录（empty）不画图、只写一句；只有 1 个月（dot）只画一个点、不画横线；全是 0（zeros）贴底线＋说明', async () => {
  await withChart(({ chart, card }) => {
    const box = find(card, 'trend-box');
    const axis = find(card, 'trend-axis');
    const empty = find(card, 'trend-empty');
    const note = find(card, 'trend-note');
    const single = find(card, 'trend-single-at');
    const base = pctY(CHART.H - CHART.PB);
    chart.update({ series: [], month: '2026-12', kind: 'expense' });
    assert.equal(box.hidden, true);
    assert.equal(axis.hidden, true);
    assert.equal(find(card, 'trend-sub').hidden, true);
    assert.equal(empty.hidden, false);
    assert.equal(empty.textContent, '还没有支出记录');
    assert.equal(note.hidden, true, '不要两句叠在一起');
    // 只有 1 个月：一个点在正中、没有线；整个图都可以点
    chart.update({ series: run('2026-12', 52800), month: '2026-12', kind: 'expense' });
    assert.equal(box.hidden, false);
    assert.equal(axis.hidden, false);
    assert.equal(empty.hidden, true);
    assert.equal(find(card, 'trend-line').attrs.d, '');
    assert.equal(find(card, 'trend-area').attrs.d, '');
    assert.equal(single.hidden, false);
    const [sx, sy] = nums(single.style.transform);
    assert.ok(close(sx, 50) && close(sy, pctY(CHART.PT)), single.style.transform);
    const btns = kids(find(card, 'trend-hit'));
    assert.equal(btns.length, 1);
    assert.ok(close(pct(btns[0].style.left), 0) && close(pct(btns[0].style.width), 100), '只有一个月：整个图都可以点');
    assert.deepEqual(kids(axis).map((t) => t.textContent), ['12']);
    assert.equal(note.hidden, true);
    // 只有 1 个月而且是 0：点贴在底线
    chart.update({ series: run('2026-12', 0), month: '2026-12', kind: 'expense' });
    assert.ok(close(nums(single.style.transform)[1], base));
    assert.ok(close(nums(find(card, 'trend-focus-at').style.transform)[1], base));
    // 最近 12 个月全是 0：贴底的 0 线＋说明，标记照样在（泡泡 RM 0.00）
    const zeros = run('2025-03', ...Array(12).fill(0));
    chart.update({ series: zeros, month: '2026-02', kind: 'income' });
    assert.equal(single.hidden, true);
    assert.equal(find(card, 'trend-line').attrs.d, monotonePath(monthPoints(zeros)));
    assert.equal(note.hidden, false);
    assert.equal(note.textContent, '最近 12 个月都没有收入');
    assert.ok(close(nums(find(card, 'trend-focus-at').style.transform)[1], base));
    assert.equal(find(card, 'trend-tip').textContent, '2 月 · RM 0.00');
  });
});

test('mountMonthTrend：点图上某个月的按钮 → onPick(那个月)；重画后的新按钮也接得上', async () => {
  await withChart(({ chart, card, picks }) => {
    chart.update({ series: S12, month: '2026-12', kind: 'expense' });
    const btns = kids(find(card, 'trend-hit'));
    btns[3].fire('click');
    btns[11].fire('click');
    assert.deepEqual(picks, ['2026-04', '2026-12']);
    chart.update({ series: run('2026-11', 100, 200), month: '2026-12', kind: 'expense' });
    kids(find(card, 'trend-hit'))[0].fire('click');
    assert.deepEqual(picks, ['2026-04', '2026-12', '2026-11']);
  });
});

// ---------------- 元件：playDraw ----------------

test('playDraw（一般）：窗口与内容反向位移（40 格 easeOutCubic、linear、DUR.draw＝900）、带路点沿着曲线、标记 72% 后淡入（总长 draw＋220）', async () => {
  assert.equal(DUR.draw, 900, '样品 v3 的 900ms');
  await withChart(({ chart, card, dom }) => {
    chart.update({ series: S12, month: '2026-12', kind: 'expense' });
    const before = dom.anims.length;
    chart.playDraw();
    const mine = dom.anims.slice(before);
    const of = (c) => {
      const el = find(card, c);
      const a = mine.filter((x) => x.el === el && !x.cancelled);
      assert.equal(a.length, 1, `.${c} 一个动画`);
      return a[0];
    };
    const steps = drawSteps();
    const win = of('trend-win');
    const inner = of('trend-inner');
    for (const a of [win, inner]) {
      assert.equal(a.options.duration, DUR.draw);
      assert.equal(a.options.easing, 'linear');
      assert.equal(a.keyframes.length, 41);
    }
    steps.forEach(({ t, e }, i) => {
      assert.ok(close(win.keyframes[i].offset, t, 1e-9) && close(inner.keyframes[i].offset, t, 1e-9), `offset ${i}`);
      assert.ok(close(nums(win.keyframes[i].transform)[0], -(1 - e) * 100), `窗口 ${i}：${win.keyframes[i].transform}`);
      assert.ok(close(nums(inner.keyframes[i].transform)[0], (1 - e) * 100), `内容 ${i}：${inner.keyframes[i].transform}`);
    });
    // 带路点：x＝窗口边缘（夹在第一个与最后一个点之间）、y＝curveYAt；淡入淡出照样品
    const pts = monthPoints(S12);
    const pen = of('trend-pen-at');
    assert.equal(pen.keyframes.length, 41);
    assert.equal(pen.options.duration, DUR.draw);
    assert.equal(pen.options.easing, 'linear');
    steps.forEach(({ t, e }, i) => {
      const x = Math.min(pts[11][0], Math.max(pts[0][0], e * CHART.W));
      const [px, py] = nums(pen.keyframes[i].transform);
      assert.ok(close(px, pctX(x)) && close(py, pctY(curveYAt(pts, x))), `带路点 ${i}：${pen.keyframes[i].transform}`);
      const op = t < 0.05 ? t * 20 : t > 0.8 ? (1 - t) / 0.2 : 1;
      assert.ok(close(pen.keyframes[i].opacity, op, 1e-6), `带路点透明度 ${i}`);
    });
    for (const c of MARKS) {
      const a = of(c);
      assert.deepEqual(a.keyframes, [{ opacity: 0 }, { opacity: 0, offset: 0.72 }, { opacity: 1 }]);
      assert.equal(a.options.duration, DUR.draw + 220);
      assert.equal(a.options.easing, 'linear');
    }
    for (const a of mine) for (const kf of a.keyframes) {
      assert.ok(Object.keys(kf).every((k) => ['offset', 'transform', 'opacity'].includes(k)), `只动 transform／opacity：${Object.keys(kf)}`);
    }
    // 再播一次：先停掉上一次（不叠两份）
    const live = () => dom.anims.filter((a) => !a.cancelled).length;
    const n = live();
    const b2 = dom.anims.length;
    chart.playDraw();
    assert.equal(live(), n);
    const second = dom.anims.slice(b2);
    // 换月（资料没变）：进场照播完
    chart.update({ series: S12, month: '2026-05', kind: 'expense' });
    assert.ok(second.every((a) => !a.cancelled), '换月不停进场');
    // 画到一半资料变了 → 停掉进场（带路点不会沿着旧的线走）
    chart.update({ series: run('2026-01', 1, 2, 3), month: '2026-03', kind: 'expense' });
    assert.ok(second.every((a) => a.cancelled), '资料变了要停掉进场');
  });
});

// Task 18 C9（裁定 24）：上面那条带路点的期望是用同一套公式（curveYAt）算的，curveYAt 本身写错也会照过 →
// 补写死的数字（用真的元件跑出来再抄）。第 4、10、20 格落在曲线中间（第 2、6、10 段）；第 0、40 格只会夹在两端，不挑
test('playDraw 带路点（写死的数字）：一般模式第 4、10、20 格；每个月都是 0 → 41 格的 y 全贴底线', async () => {
  await withChart(({ chart, card, dom }) => {
    const penAnim = (from) => {
      const el = find(card, 'trend-pen-at');
      const a = dom.anims.slice(from).filter((x) => x.el === el && !x.cancelled);
      assert.equal(a.length, 1, '带路点一个动画');
      return a[0];
    };
    chart.update({ series: S12, month: '2026-12', kind: 'expense' });
    let before = dom.anims.length;
    chart.playDraw();
    const pen = penAnim(before);
    assert.equal(pen.keyframes[4].transform, 'translate(27.1%, 89.676%)');
    assert.equal(pen.keyframes[10].transform, 'translate(57.813%, 68.809%)');
    assert.equal(pen.keyframes[20].transform, 'translate(87.5%, 51.609%)');
    chart.update({ series: run('2025-03', ...Array(12).fill(0)), month: '2025-04', kind: 'income' });
    before = dom.anims.length;
    chart.playDraw();
    const flat = penAnim(before);
    assert.equal(flat.keyframes.length, 41);
    // 底线 y＝H − PB＝146 → 146 ÷ 156 ≈ 93.59%
    flat.keyframes.forEach((kf, i) => assert.equal(nums(kf.transform)[1], 93.59, `第 ${i} 格贴底线：${kf.transform}`));
  });
});

test('playDraw（减少动态效果）：只淡入（线、标记），不画、不移、没有带路点', async () => {
  await withChart(({ chart, card, dom }) => {
    chart.update({ series: S12, month: '2026-12', kind: 'expense' });
    const before = dom.anims.length;
    chart.playDraw();
    const mine = dom.anims.slice(before).filter((a) => !a.cancelled);
    assert.ok(mine.length > 0);
    for (const a of mine) for (const kf of a.keyframes) {
      assert.deepEqual(Object.keys(kf).filter((k) => k !== 'offset'), ['opacity'], '只淡入');
    }
    const els = new Set(mine.map((a) => a.el));
    for (const c of ['trend-win', ...MARKS]) assert.ok(els.has(find(card, c)), `${c} 淡入`);
    assert.ok(!els.has(find(card, 'trend-pen-at')), '没有带路点');
  }, { reduced: true });
});

test('playDraw（减少动态效果、只有 1 个月）：单点淡入（不弹、没有线可画）', async () => {
  await withChart(({ chart, card, dom }) => {
    chart.update({ series: run('2026-12', 52800), month: '2026-12', kind: 'expense' });
    const before = dom.anims.length;
    chart.playDraw();
    const mine = dom.anims.slice(before);
    const els = new Set(mine.map((a) => a.el));
    assert.ok(els.has(find(card, 'trend-single')), '单点淡入');
    assert.ok(!els.has(find(card, 'trend-win')), '没有线可画');
    for (const a of mine) for (const kf of a.keyframes) {
      assert.deepEqual(Object.keys(kf).filter((k) => k !== 'offset'), ['opacity'], '只淡入');
    }
  }, { reduced: true });
});

test('playDraw：只有 1 个月 → 点从中心出现（不画线、没有带路点）；没有资料不播；看的月份不在窗口时标记不淡入', async () => {
  await withChart(({ chart, card, dom }) => {
    chart.update({ series: run('2026-12', 52800), month: '2026-12', kind: 'expense' });
    let before = dom.anims.length;
    chart.playDraw();
    let mine = dom.anims.slice(before);
    const els = new Set(mine.map((a) => a.el));
    assert.ok(!els.has(find(card, 'trend-win')) && !els.has(find(card, 'trend-pen-at')), '不画线、没有带路点');
    const pop = mine.find((a) => a.el === find(card, 'trend-single'));
    assert.ok(pop, '单点从中心出现');
    assert.match(pop.keyframes[0].transform, /^scale\(/);
    assert.equal(pop.keyframes[0].opacity, 0);
    chart.update({ series: [], month: '2026-12', kind: 'expense' });
    before = dom.anims.length;
    chart.playDraw();
    assert.equal(dom.anims.length, before, '没有图就不播');
    chart.update({ series: S12, month: '2025-06', kind: 'expense' });
    before = dom.anims.length;
    chart.playDraw();
    mine = dom.anims.slice(before);
    for (const c of MARKS) assert.ok(!mine.some((a) => a.el === find(card, c)), `${c} 不淡入`);
    assert.ok(mine.some((a) => a.el === find(card, 'trend-win')), '线照画');
  });
});

test('playDraw：进场途中换到窗口外的月份 → 标记的淡入停掉（不会在旧位置闪一下）；线照画完', async () => {
  await withChart(({ chart, card, dom }) => {
    chart.update({ series: S12, month: '2026-12', kind: 'expense' });
    const before = dom.anims.length;
    chart.playDraw();
    const mine = dom.anims.slice(before);
    chart.update({ series: S12, month: '2025-06', kind: 'expense' });
    for (const c of MARKS) {
      const a = mine.filter((x) => x.el === find(card, c));
      assert.equal(a.length, 1, `${c} 有淡入`);
      assert.ok(a[0].cancelled, `${c} 淡入停掉`);
    }
    for (const c of ['trend-win', 'trend-inner', 'trend-pen-at']) {
      assert.ok(mine.some((x) => x.el === find(card, c)) && mine.filter((x) => x.el === find(card, c)).every((x) => !x.cancelled), `${c} 照画完`);
    }
  });
});

// Task 18 C7（裁定 22）：标记第一次定位、或从窗口外回来时，不要从旧位置／左上角飞过来。
// 那一次在标记层（.trend-marks）加 is-placing，CSS 让标记只过渡 opacity（位置直接跳过去、只淡入）；之后在窗口内换月先拿掉再设新位置，
// 同一个同步步骤内，过渡照常从旧的有效位置滑过去（month-trend.js 不准强制重排：下一条锁）
test('标记第一次定位、从窗口外回来、从空资料变有资料：标记层加 is-placing；接着在窗口内换月、同月再画一次就拿掉', async () => {
  await withChart(({ chart, card }) => {
    const layer = find(card, 'trend-marks');
    const placing = () => layer.classList.contains('is-placing');
    assert.equal(placing(), false, '还没画');
    chart.update({ series: S12, month: '2026-12', kind: 'expense' });
    assert.equal(placing(), true, '第一次定位');
    chart.update({ series: S12, month: '2026-11', kind: 'expense' });
    assert.equal(placing(), false, '窗口内换月：拿掉（从旧的有效位置滑过去）');
    assert.ok(close(nums(find(card, 'trend-focus-at').style.transform)[0], pctX(monthPoints(S12)[10][0])), '位置照设');
    chart.update({ series: S12, month: '2025-06', kind: 'expense' });
    assert.equal(find(card, 'trend-focus-at').style.opacity, '0', '窗口外：藏起来');
    chart.update({ series: S12, month: '2026-03', kind: 'expense' });
    assert.equal(placing(), true, '从窗口外回来');
    chart.update({ series: S12, month: '2026-03', kind: 'expense' });
    assert.equal(placing(), false, '同一个月再画一次（位置没变）也拿掉');
    chart.update({ series: [], month: '2026-03', kind: 'income' });
    chart.update({ series: run('2026-02', 0, 1500, 0), month: '2026-03', kind: 'income' });
    assert.equal(placing(), true, '从空资料变有资料也算第一次');
    chart.update({ series: run('2026-02', 0, 1500, 0), month: '2026-02', kind: 'income' });
    assert.equal(placing(), false);
  });
});

test('month-trend.js：固定座标（viewBox 用 CHART、preserveAspectRatio none），不量宽度（统计页在背景也会重画，隐藏时宽度是 0），不挡页面捲动', () => {
  assert.match(SRC, /viewBox: `0 0 \$\{W\} \$\{H\}`/);
  assert.match(SRC, /preserveAspectRatio: 'none'/);
  for (const bad of ['getBoundingClientRect', 'clientWidth', 'clientHeight', 'offsetWidth', 'offsetHeight', 'ResizeObserver',
    'getComputedStyle', 'touch-action', 'touchAction', 'preventDefault', 'setPointerCapture']) {
    assert.ok(!SRC.includes(bad), `month-trend.js 不能用 ${bad}`);
  }
});

// ---------------- 统计页接线（读原始码）----------------

test('统计页：点图上的月份走 goToMonth（跟 ‹ › 同一条路；只设 viewMonth 统计页不会重画）；点到正在看的月份不做事', () => {
  assert.match(sv, /const chart = mountMonthTrend\(chartSlot, \{ onPick: \(m\) => goToMonth\(m\) \}\);/);
  const goMonth = slice(sv, 'function goMonth(delta) {', '\n  }\n');
  assert.match(goMonth, /goToMonth\(shiftMonth\(viewMonth\.get\(\), delta\)\);/);
  assert.doesNotMatch(goMonth, /viewMonth\.set\(/, '‹ › 不能只设 viewMonth');
  const go = slice(sv, 'function goToMonth(next) {', '\n  }\n');
  assert.match(go, /const from = viewMonth\.get\(\);/);
  assert.match(go, /if \(next === from\) return;/);
});

test('统计页：切换支出／收入 → 面积图重画进场（playDraw，设计 §6.4）；进入统计页也播 playDraw', () => {
  const setKind = slice(sv, 'function setKind(k) {', '\n  }\n');
  assert.match(setKind, /kind = k;\n\s*render\(\);\n\s*chart\.playDraw\(\);/);
  const enter = slice(sv, 'function enter() {', '\n  }\n');
  assert.match(enter, /chart\.playDraw\(\);/);
  assert.doesNotMatch(sv, /playReveal/);
});

test('统计页：这个月这一类没记录 → 分类区照样显示、写定稿字；这一类从来没记录（图卡写一句）→ 分类区藏起来', () => {
  assert.match(sv, /const drawerEmpty = h\('p', \{ class: 'stats-empty' \}\);/);
  const drawer = slice(sv, "const drawer = h('section'", ';\n');
  assert.match(drawer, /list, drawerEmpty\)$/);
  const render = slice(sv, 'function render() {', '\n  }\n');
  assert.match(render, /const series = monthlySeries\(all, kind, max\);\n\s*chart\.update\(\{ series, month, kind \}\);/);
  assert.match(render, /drawer\.hidden = series\.length === 0;/);
  assert.match(render, /drawerEmpty\.hidden = rows\.length > 0;/);
  assert.match(render, /drawerEmpty\.textContent = monthEmptyText\(kind\);/);
  const empty = blockAfter(css, '\n.stats-empty {');
  assert.match(empty, /text-align:\s*center/);
  assert.match(empty, /color:\s*var\(--ink-2\)/);
});

test('拿掉累计走势：trend-chart.js 删了、js/ 没有人再用旧函数；sw.js 的 ASSETS 换成 month-trend.js', () => {
  assert.ok(!existsSync(new URL('js/ui/trend-chart.js', root)), 'trend-chart.js 要删');
  const gone = /\b(dayX|snapDay|trendState|trendLabel|revealPercent|trendEmptyText|cumulativeByDay|mountTrendChart|playReveal)\b/;
  const files = jsFiles('js/');
  assert.ok(files.includes('js/ui/month-trend.js') && files.length > 20);
  for (const f of files) assert.doesNotMatch(read(f), gone, f);
  const sw = read('sw.js');
  assert.ok(sw.includes("'./js/ui/month-trend.js'"), 'ASSETS 有 month-trend.js');
  assert.ok(!sw.includes('trend-chart'), 'ASSETS 没有 trend-chart.js');
});

// ---------------- 样子（读 CSS）----------------

test('token：--trend-from／--trend-to／--trend-fill 三块都有（浅：ink 32% → ink、青色淡填；深：青 → 柠檬）；旧图的 --chart-dot、--gold-deep 拿掉', () => {
  const want = {
    '--trend-from': ['rgba(40, 40, 40, 0.32)', '#BFE8EC'],
    '--trend-to': ['#282828', '#E7FE54'],
    '--trend-fill': ['rgba(191, 232, 236, 0.85)', 'rgba(191, 232, 236, 0.22)'],
  };
  for (const [n, [l, d]] of Object.entries(want)) {
    assert.equal(light[n], l, `浅 ${n}`);
    assert.equal(mediaDark[n], d, `系统深色 ${n}`);
    assert.equal(attrDark[n], d, `深 ${n}`);
  }
  for (const gone of ['--chart-dot', '--gold-deep']) {
    assert.ok(!(gone in light) && !(gone in mediaDark) && !(gone in attrDark), gone);
    assert.ok(!css.includes(`var(${gone})`), `还在用 ${gone}`);
  }
});

test('面积图卡样子照样品 v3：卡片（16 上距、内距 16/12/10、圆角 28、--drawer、--row-shadow）、图高 156＝viewBox 高、线宽 3 圆头、渐层 token、底线 hairline、圆点', () => {
  const card = blockAfter(css, '\n.trend-card {');
  for (const re of [/margin-top:\s*16px/, /padding:\s*16px 12px 10px/, /border-radius:\s*28px/, /background:\s*var\(--drawer\)/, /box-shadow:\s*var\(--row-shadow\)/]) {
    assert.match(card, re);
  }
  assert.match(blockAfter(css, '\n.trend-box {'), /height:\s*156px/);
  assert.equal(CHART.H, 156, 'viewBox 高＝图高：上下的距离直接是 px（虚线、底线对得上）');
  const line = blockAfter(css, '\n.trend-line {');
  for (const re of [/fill:\s*none/, /stroke-width:\s*3\b/, /stroke-linecap:\s*round/, /stroke-linejoin:\s*round/, /vector-effect:\s*non-scaling-stroke/]) {
    assert.match(line, re);
  }
  assert.match(blockAfter(css, '\n.trend-base {'), /stroke:\s*var\(--hairline\)/);
  assert.match(blockAfter(css, '\n.trend-lg0 {'), /stop-color:\s*var\(--trend-from\)/);
  assert.match(blockAfter(css, '\n.trend-lg1 {'), /stop-color:\s*var\(--trend-to\)/);
  assert.match(blockAfter(css, '\n.trend-ag0 {'), /stop-color:\s*var\(--trend-fill\)/);
  const ag1 = blockAfter(css, '\n.trend-ag1 {');
  assert.match(ag1, /stop-color:\s*var\(--trend-fill\)/);
  assert.match(ag1, /stop-opacity:\s*0;/);
  const focus = blockAfter(css, '\n.trend-focus {');
  for (const re of [/width:\s*14px/, /height:\s*14px/, /background:\s*var\(--trend-to\)/, /box-shadow:\s*0 0 0 3px var\(--drawer\), 0 3px 8px/]) assert.match(focus, re);
  const pen = blockAfter(css, '\n.trend-pen, .trend-single {');
  for (const re of [/width:\s*10px/, /background:\s*var\(--trend-to\)/, /box-shadow:\s*0 0 0 3px var\(--drawer\)/]) assert.match(pen, re);
  assert.match(blockAfter(css, '\n.trend-guide {'), new RegExp(`bottom:\\s*${CHART.PB}px`));
});

test('标记换月：圆点、虚线、泡泡 transition transform 460ms cubic-bezier(0.3, 1.15, 0.5, 1)、opacity 200ms；减少动态效果只留 opacity', () => {
  const SEL = '.trend-focus-at, .trend-guide-at, .trend-tip-at, .trend-tip {';
  assert.match(blockAfter(css, `\n${SEL}`), /transition:\s*transform 460ms cubic-bezier\(0\.3, 1\.15, 0\.5, 1\), opacity 200ms ease;/);
  const RM = '@media (prefers-reduced-motion: reduce)';
  let found = 0;
  for (let i = css.indexOf(RM); i >= 0; i = css.indexOf(RM, i + 1)) {
    const body = blockAfter(css, RM, i);
    if (!body.includes(SEL)) continue;
    found += 1;
    const rule = blockAfter(body, SEL);
    assert.match(rule, /transition:\s*opacity 200ms ease;/);
    assert.doesNotMatch(rule, /transform/);
  }
  assert.equal(found, 1, '减少动态效果的规则刚好一条');
});

// Task 18 C7（裁定 22）：上面两条的写法不动；新规则每段都加 .trend-marks.is-placing，那两条的选择器计数照过
test('标记第一次定位、从窗口外回来（标记层 is-placing）：圆点、虚线、泡泡只过渡 opacity（位置直接跳过去）；刚好一条、写在原本的过渡规则之后', () => {
  const ORIG = '\n.trend-focus-at, .trend-guide-at, .trend-tip-at, .trend-tip {';
  const SEL = '\n.trend-marks.is-placing .trend-focus-at, .trend-marks.is-placing .trend-guide-at, .trend-marks.is-placing .trend-tip-at, .trend-marks.is-placing .trend-tip {';
  const a = css.indexOf(SEL);
  assert.ok(a >= 0, '找不到 is-placing 的规则');
  assert.equal(css.indexOf(SEL, a + 1), -1, '刚好一条');
  assert.ok(css.indexOf(ORIG) >= 0 && a > css.indexOf(ORIG), '写在原本的过渡规则之后');
  assert.match(blockAfter(css, SEL), /^\s*transition:\s*opacity 200ms ease;\s*$/, '只过渡 opacity');
});

test('泡泡与横轴：泡泡 --toast-bg／--toast-fg、内距 5/10、圆角 12、13px 600 只缩不放、数字等宽；横轴 11px 只缩不放、选中月份 ink 粗体；说明 13px ink-2；点按区不挡捲动', () => {
  const tip = blockAfter(css, '\n.trend-tip {');
  for (const re of [/background:\s*var\(--toast-bg\)/, /color:\s*var\(--toast-fg\)/, /padding:\s*5px 10px/, /border-radius:\s*12px/,
    /font:\s*600 min\(0\.7647rem, 13px\)\/16px var\(--font-family\)/, /font-variant-numeric:\s*tabular-nums/, /white-space:\s*nowrap/]) {
    assert.match(tip, re);
  }
  const tick = blockAfter(css, '\n.trend-axis span {');
  assert.match(tick, /font:\s*500 min\(0\.6471rem, 11px\)\/14px var\(--font-family\)/);
  assert.match(tick, /color:\s*var\(--ink-2\)/);
  const on = blockAfter(css, '\n.trend-axis span.on {');
  assert.match(on, /color:\s*var\(--ink\)/);
  assert.match(on, /font-weight:\s*700/);
  const note = blockAfter(css, '\n.trend-note {');
  assert.match(note, /font:\s*var\(--font-footnote\)/);
  assert.match(note, /color:\s*var\(--ink-2\)/);
  const rules = [...css.matchAll(/\n(\.trend-[^{]*)\{([^}]*)\}/g)];
  assert.ok(rules.length >= 15, `面积图规则 ${rules.length} 条`);
  for (const [, sel, body] of rules) assert.doesNotMatch(body, /touch-action/, sel);
});

// ---------------- cmp7 对照修正（第 45、48 项）：行高照样品 v3 ----------------
// 只在元件上另写行高，共用字型 token 不动（--font-subhead、--font-footnote 很多地方在用；同 cmp4 月份标题的修法）。
// 规则：选择器写在行首、整份 CSS（已去掉注释）刚好一条；line-height 刚好一条，而且写在 font 简写之后（简写会把行高重设成 normal）
function onlyRule(sel) {
  const marker = `\n${sel} {`;
  const a = css.indexOf(marker);
  assert.ok(a >= 0, `找不到 ${sel}`);
  assert.equal(css.indexOf(marker, a + 1), -1, `${sel} 应该只有一条`);
  const b = css.indexOf('}', a + marker.length);
  assert.ok(b > a + marker.length, `${sel} 没有结尾`);
  return css.slice(a + marker.length, b);
}
function lineHeightOf(body) {
  const all = [...body.matchAll(/line-height:\s*([^;]+);/g)];
  assert.equal(all.length, 1, `line-height 应该刚好一条：${body}`);
  return [all[0][1].trim(), all[0].index];
}

test('面积图卡标题（cmp7 第 45 项）：行高 20/17rem（样品 .trend-title 15px/20px；token 的 1.333 只有 19.996，字被取整往上 1px）；写在 font 简写之后，token 不动', () => {
  const t = onlyRule('.trend-title');
  const iFont = t.search(/font:\s*var\(--font-subhead\);/);
  const [lh, iLh] = lineHeightOf(t);
  assert.equal(lh, 'calc(1rem * 20 / 17)');
  assert.ok(iFont >= 0 && iLh > iFont, t);
  assert.match(t, /font-weight:\s*600;/);
  assert.match(css, /--font-subhead:\s*400 0\.8824rem\/1\.333 var\(--font-family\);/);
});

test('面积图下面的说明句（cmp7 第 48 项）：行高 1.3（样品 .trend-note 继承 body 的 1.3 → 16.9；token 的 1.385 是 18，图卡高 1.09px）；写在 font 简写之后，token 不动', () => {
  const n = onlyRule('.trend-note');
  const iFont = n.search(/font:\s*var\(--font-footnote\);/);
  const [lh, iLh] = lineHeightOf(n);
  assert.equal(lh, '1.3');
  assert.ok(iFont >= 0 && iLh > iFont, n);
  assert.match(n, /margin:\s*2px 8px 4px;/);
  assert.match(css, /--font-footnote:\s*400 0\.7647rem\/1\.385 var\(--font-family\);/);
});
