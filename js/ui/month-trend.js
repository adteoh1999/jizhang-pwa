// 统计页每月面积图（改版 C Task 12，设计 §5.6、§6.4–6.5；样子照样品 v3）：每个点＝那个月的总额，最多最近 12 个月。
// - 线与面积画在固定座标的 SVG（viewBox 用 CHART、preserveAspectRatio none），不量宽度：统计页在背景也会重画，隐藏时宽度是 0。
// - 圆点、虚线、泡泡、带路点、横轴数字用 HTML（放进 SVG 会跟着横向拉伸变形），位置一律用百分比。
// - 资料（kind＋每月总额）没变就不重画，只把标记移到新月份（CSS transition 移 transform）。
// - [hig-components-content] 读屏：图是一个 group（一句摘要），每个月一个按钮（点了切到那个月，选中的 aria-current）；
//   线、标记、横轴数字都 aria-hidden。
import { h } from './dom.js';
import {
  CHART, monthPoints, monotonePath, curveYAt, trendMode, trendTipText, trendTipPlace,
  trendNote, trendSummary, trendMonthLabel, drawSteps,
} from '../chart.js';
import { animate, fade, cancelAnims, reducedMotion, DUR } from './motion.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ENTER = 'trend-enter';   // 进场动画的 id：重播、资料变了只停自己的
let uid = 0;                   // 渐层 id 不重复

function s(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

const pc = (n) => `${+n.toFixed(3)}%`;
const px = (x) => pc((x / CHART.W) * 100);   // viewBox 的 x → 占图宽的 %
const py = (y) => pc((y / CHART.H) * 100);   // viewBox 的 y → 占图高的 %

/**
 * mountMonthTrend(container, { onPick }) → { update({ series, month, kind }), playDraw() }
 * series：monthlySeries 的结果；month：正在看的月份；kind：'expense'｜'income'；onPick(month)：点了图上某个月。
 */
export function mountMonthTrend(container, { onPick } = {}) {
  const { W, H, PL, PR, PT, PB } = CHART;
  const base = H - PB;
  const n = ++uid;

  const titleEl = h('h2', { class: 'trend-title' });
  const subEl = h('span', { class: 'trend-sub' }, '最近 12 个月');

  // 线：横向渐层（浅 → 深）；面积：直向淡填（往下淡到透明）。userSpaceOnUse：全是 0 的平线（高度 0）也画得出来
  const lg = s('linearGradient', { id: `trend-lg-${n}`, gradientUnits: 'userSpaceOnUse', x1: PL, y1: 0, x2: W - PR, y2: 0 });
  lg.append(s('stop', { offset: 0, class: 'trend-lg0' }), s('stop', { offset: 1, class: 'trend-lg1' }));
  const ag = s('linearGradient', { id: `trend-ag-${n}`, gradientUnits: 'userSpaceOnUse', x1: 0, y1: PT, x2: 0, y2: base });
  ag.append(s('stop', { offset: 0, class: 'trend-ag0' }), s('stop', { offset: 1, class: 'trend-ag1' }));
  const defs = s('defs');
  defs.append(lg, ag);
  const area = s('path', { class: 'trend-area', fill: `url(#trend-ag-${n})` });
  const line = s('path', { class: 'trend-line', stroke: `url(#trend-lg-${n})` });
  const svg = s('svg', { class: 'trend-svg', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
  svg.append(defs, s('line', { class: 'trend-base', x1: PL, y1: base + 0.5, x2: W - PR, y2: base + 0.5 }), area, line);
  // 进场：窗口（overflow 裁切）从左边外面推进来，里面的内容反向补正、留在原地 → 线由左往右露出
  const inner = h('div', { class: 'trend-inner' }, svg);
  const win = h('div', { class: 'trend-win', 'aria-hidden': 'true' }, inner);

  // 标记：每个都包在跟图一样大的 .trend-at 里，用百分比 translate 移到那个月（不量宽度）
  const focusAt = h('div', { class: 'trend-at trend-focus-at' }, h('span', { class: 'trend-focus' }));
  const guideAt = h('div', { class: 'trend-at trend-guide-at' }, h('span', { class: 'trend-guide' }));
  const tip = h('span', { class: 'trend-tip' });
  const tipAt = h('div', { class: 'trend-at trend-tip-at' }, tip);
  const penAt = h('div', { class: 'trend-at trend-pen-at' }, h('span', { class: 'trend-pen' }));
  const single = h('span', { class: 'trend-single' });
  const singleAt = h('div', { class: 'trend-at trend-single-at', hidden: true }, single);
  const MARKS = [focusAt, guideAt, tipAt];
  const marks = h('div', { class: 'trend-marks', 'aria-hidden': 'true' }, guideAt, singleAt, penAt, focusAt, tipAt);
  const hit = h('div', { class: 'trend-hit' });
  const box = h('div', { class: 'trend-box', role: 'group' }, win, marks, hit);
  const axis = h('div', { class: 'trend-axis', 'aria-hidden': 'true' });
  const note = h('p', { class: 'trend-note', hidden: true });
  const empty = h('p', { class: 'trend-empty', hidden: true });
  container.append(h('section', { class: 'trend-card' },
    h('div', { class: 'trend-head' }, titleEl, subEl), box, axis, note, empty));

  let key = null;      // 画过的资料（kind＋每月总额）：一样就不重画
  let series = [];
  let pts = [];
  let mode = 'empty';
  let kind = 'expense';
  let month = '';
  let placed = false;  // 圆点、虚线、泡泡现在有没有摆在有效位置（正在看的月份在窗口内；Task 18 C7）

  function stopEnter() {
    for (const el of [win, inner, penAt, single, ...MARKS]) cancelAnims(el, { id: ENTER });
  }

  function draw() {
    stopEnter();   // 画到一半资料变了：带路点不能沿着旧的线走
    mode = trendMode(series);
    pts = monthPoints(series);
    titleEl.textContent = kind === 'income' ? '每月收入' : '每月支出';
    const has = mode !== 'empty';
    box.hidden = !has;
    axis.hidden = !has;
    subEl.hidden = !has;
    empty.hidden = has;
    box.setAttribute('aria-label', trendSummary(series, kind));
    const d = mode === 'line' || mode === 'zeros' ? monotonePath(pts) : '';
    line.setAttribute('d', d);
    area.setAttribute('d', d && `${d} L${pts[pts.length - 1][0].toFixed(1)} ${base} L${pts[0][0].toFixed(1)} ${base} Z`);
    // 只有 1 个月：只画一个点（不画线）
    singleAt.hidden = mode !== 'dot';
    if (mode === 'dot') singleAt.style.transform = `translate(${px(pts[0][0])}, ${py(pts[0][1])})`;
    // 每个月：横轴数字（中心＝点的 x）＋一个按钮（点按区左右连成一片，分界在两个点的中间）
    const edge = (i) => (i <= 0 ? 0 : i >= pts.length ? W : (pts[i - 1][0] + pts[i][0]) / 2);
    axis.replaceChildren(...series.map((m, i) => {
      const t = h('span', {}, String(Number(m.month.slice(5, 7))));
      t.style.left = px(pts[i][0]);
      return t;
    }));
    hit.replaceChildren(...series.map((m, i) => {
      const b = h('button', {
        type: 'button',
        'aria-label': trendMonthLabel(m.month, kind, m.total),
        on: { click: () => { if (onPick) onPick(m.month); } },
      });
      b.style.left = px(edge(i));
      b.style.width = px(edge(i + 1) - edge(i));
      return b;
    }));
  }

  // 标出正在看的月份：圆点、虚线、泡泡用 transform 移过去（CSS transition）；不在窗口 → 不标记，下面写一句
  function mark() {
    const i = series.findIndex((m) => m.month === month);
    [...hit.children].forEach((b, j) => {
      if (j === i) b.setAttribute('aria-current', 'date');
      else b.removeAttribute('aria-current');
    });
    [...axis.children].forEach((t, j) => t.classList.toggle('on', j === i));
    const text = trendNote(series, month, kind);
    if (mode === 'empty') {   // 从来没记录：图卡只写这一句
      empty.textContent = text;
      note.hidden = true;
    } else {
      note.textContent = text;
      note.hidden = !text;
    }
    for (const el of MARKS) el.style.opacity = i >= 0 ? '' : '0';
    if (i < 0) {
      placed = false;
      for (const el of MARKS) cancelAnims(el, { id: ENTER });   // 进场途中换到窗口外的月份：标记不再淡入
      return;
    }
    // 第一次定位、从窗口外回来、从空资料变有资料：标记层加 is-placing（CSS 只过渡 opacity）→ 位置直接跳过去、只淡入，
    // 不会从旧位置或左上角飞过来（Task 18 C7）。之后在窗口内换月先拿掉再设新位置：同一个同步步骤内，过渡照常从旧的有效位置滑过去
    marks.classList.toggle('is-placing', !placed);
    placed = true;
    const [x, y] = pts[i];
    focusAt.style.transform = `translate(${px(x)}, ${py(y)})`;
    guideAt.style.transform = `translateX(${px(x)})`;
    const place = trendTipPlace(x);
    tipAt.style.transform = `translateX(${pc(place.outer)})`;
    tip.style.transform = `translateX(${pc(place.inner)})`;
    tip.textContent = trendTipText(month, series[i].total);
  }

  function update(next) {
    const sig = `${next.kind}|${next.series.map((m) => `${m.month}:${m.total}`).join(',')}`;
    if (sig !== key) {
      key = sig;
      kind = next.kind;
      series = next.series;
      draw();
    }
    month = next.month;
    mark();
  }

  // 进场（进入统计页、换支出／收入）：照样品 v3——40 格 easeOutCubic 取样、linear 播；带路点沿着曲线；
  // 标记画到 72% 之后才淡入。减少动态效果：只淡入。
  function playDraw() {
    stopEnter();
    if (mode === 'empty') return;
    const marksIn = series.some((m) => m.month === month) ? MARKS : [];
    const dot = mode === 'dot';
    if (reducedMotion()) {
      for (const el of [dot ? single : win, ...marksIn]) fade(el, 'in', { id: ENTER });
      return;
    }
    const later = [{ opacity: 0 }, { opacity: 0, offset: 0.72 }, { opacity: 1 }];
    if (dot) {   // 只有 1 个月：点从中心弹出（不画线、没有带路点）
      animate(single, [{ opacity: 0, transform: 'scale(0.3)' }, { opacity: 1, transform: 'scale(1)' }], { duration: DUR.dot, id: ENTER });
      for (const el of marksIn) animate(el, later, { duration: DUR.dot + 220, easing: 'linear', id: ENTER });
      return;
    }
    const steps = drawSteps();
    const opt = { duration: DUR.draw, easing: 'linear', id: ENTER };
    animate(win, steps.map(({ t, e }) => ({ offset: t, transform: `translateX(${pc(-(1 - e) * 100)})` })), opt);
    animate(inner, steps.map(({ t, e }) => ({ offset: t, transform: `translateX(${pc((1 - e) * 100)})` })), opt);
    // 带路点在露出的边缘（夹在第一个与最后一个点之间）；开头 5% 淡入、最后 20% 淡出
    const x0 = pts[0][0];
    const xn = pts[pts.length - 1][0];
    animate(penAt, steps.map(({ t, e }) => {
      const x = Math.min(xn, Math.max(x0, e * W));
      return {
        offset: t,
        transform: `translate(${px(x)}, ${py(curveYAt(pts, x))})`,
        opacity: t < 0.05 ? t * 20 : t > 0.8 ? (1 - t) / 0.2 : 1,
      };
    }), opt);
    for (const el of marksIn) animate(el, later, { duration: DUR.draw + 220, easing: 'linear', id: ENTER });
  }

  return { update, playDraw };
}
