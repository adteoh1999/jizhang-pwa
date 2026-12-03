// 统计页每月面积图的纯函数：每月总额、座标、单调三次曲线（路径与曲线上的 y）、泡泡字与位置、说明句、读屏句子、进场取样。不碰 DOM。
import { formatRM } from './money.js';
import { monthOf, shiftMonth, formatMonthTitle } from './dates.js';

/**
 * 面积图的座标系：SVG viewBox 0 0 W H、preserveAspectRatio none——横向跟着卡片宽度伸缩，直向 1:1
 * （H＝图高 156px，上下的距离直接是 px）。上方留 PT 给金额泡泡，下方留 PB；左右留 PL、PR 给圆点。
 */
export const CHART = { W: 340, H: 156, PL: 16, PR: 16, PT: 44, PB: 10 };

/** 最多画最近几个月。 */
const MAX_MONTHS = 12;

const f1 = (n) => n.toFixed(1);
const kindWord = (kind) => (kind === 'income' ? '收入' : '支出');
const rm = (minor) => formatRM(minor, { sign: 'none' });

/**
 * 单调三次插值的切线（monotonePath 与 curveYAt 共用这一份）。points 至少 2 个、x 递增。
 * 回传 dx（每段宽）与 t（每个点的切线斜率）：两端用该段斜率；中间用加权调和平均，
 * 相邻斜率异号或为 0 时取 0。
 */
function monotoneTangents(points) {
  const n = points.length;
  const dx = [];
  const m = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = points[i + 1][0] - points[i][0];
    m[i] = (points[i + 1][1] - points[i][1]) / dx[i];
  }
  const t = new Array(n);
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    t[i] = m[i - 1] * m[i] <= 0
      ? 0
      : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  }
  return { dx, t };
}

/**
 * Fritsch–Carlson 单调三次插值 → SVG path（M … C …，数字保留 1 位小数）。
 * points 的 x 必须递增。0 或 1 个点回传 ''（呼叫端自己画圆点）。
 * 切线见 monotoneTangents；每段控制点在该段三等分处（x0＋dx/3、x1−dx/3），
 * 不会超出该段两端 y 的范围：不会冲到 0 以下，也不会出现资料里没有的高峰。
 */
export function monotonePath(points) {
  const n = points.length;
  if (n < 2) return '';
  const { dx, t } = monotoneTangents(points);
  let d = `M${f1(points[0][0])} ${f1(points[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const h3 = dx[i] / 3;
    d += ` C${f1(x0 + h3)} ${f1(y0 + t[i] * h3)} ${f1(x1 - h3)} ${f1(y1 - t[i + 1] * h3)} ${f1(x1)} ${f1(y1)}`;
  }
  return d;
}

// ── 每月面积图（统计页）：每个点＝那个月自己的总额（不是累计）──

/**
 * 这一类每个月的总额（sen 整数）：从这一类第一笔记录的月份开始，到 endMonth（含）为止，
 * 最多最后 max 个月；中间没记账的月份 total 0；endMonth 之后的记录不算。
 * 这一类没有记录、或第一笔在 endMonth 之后 → []。txs：未删除的账（呼叫端已过滤）。
 * endMonth 必须是 'YYYY-MM'。只用 'YYYY-MM' 字串比较与 shiftMonth，不用 Date：哪个时区结果都一样。
 */
export function monthlySeries(txs, kind, endMonth, max = MAX_MONTHS) {
  const totals = new Map();
  let first = null;
  for (const t of txs) {
    if (t.kind !== kind) continue;
    const mo = monthOf(t.occurred_on);
    totals.set(mo, (totals.get(mo) || 0) + t.amount_minor);
    if (first === null || mo < first) first = mo;
  }
  if (first === null) return [];
  const floor = shiftMonth(endMonth, -(max - 1));
  const out = [];
  // 第一笔在 endMonth 之后 → 起点已经超过 endMonth，一个月也不排 → []
  for (let mo = first > floor ? first : floor; mo <= endMonth; mo = shiftMonth(mo, 1)) {
    out.push({ month: mo, total: totals.get(mo) || 0 });
  }
  return out;
}

/** 面积图要画什么：没有月份 → empty；只有 1 个月 → dot；每个月都是 0 → zeros（贴底平线）；其他 → line。 */
export function trendMode(series) {
  if (series.length === 0) return 'empty';
  if (series.length === 1) return 'dot';
  if (series.every((s) => s.total === 0)) return 'zeros';
  return 'line';
}

/**
 * 每月资料 → viewBox 座标 [x, y]（不四舍五入，monotonePath 自己取 1 位小数）。
 * x：2 个点以上均分整个宽度（PL 到 W−PR，不固定 12 格）；只有 1 个点放正中。
 * y：最高的月份对齐 PT、0 在底线（H−PB）；全部 0 → 全贴底线（不除以 0）。
 */
export function monthPoints(series) {
  const n = series.length;
  if (n === 0) return [];
  const base = CHART.H - CHART.PB;
  const span = CHART.W - CHART.PL - CHART.PR;
  const top = Math.max(...series.map((s) => s.total));
  return series.map((s, i) => [
    n === 1 ? CHART.PL + span / 2 : CHART.PL + (i * span) / (n - 1),
    top > 0 ? base - (s.total / top) * (base - CHART.PT) : base,
  ]);
}

/**
 * 曲线在 x 处的 y（带路小圆点用）：跟 monotonePath 同一套切线（monotoneTangents）与控制点。
 * 每段用自己的 dx（不假设等距）；控制点 x 在三等分处，所以 x(t) 是直线，t＝(x − x_i) / dx_i。
 * x 必须是有限数（NaN 会回 NaN）；超出两端就夹到两端；0 个点 → 底线（H−PB）；1 个点 → 那个点的 y。
 */
export function curveYAt(points, x) {
  const n = points.length;
  if (n === 0) return CHART.H - CHART.PB;
  if (n === 1) return points[0][1];
  if (x <= points[0][0]) return points[0][1];
  if (x >= points[n - 1][0]) return points[n - 1][1];
  const { dx, t } = monotoneTangents(points);
  let i = 0;
  while (i < n - 2 && x > points[i + 1][0]) i++;
  const s = (x - points[i][0]) / dx[i];
  const u = 1 - s;
  const h3 = dx[i] / 3;
  const y0 = points[i][1];
  const y1 = points[i + 1][1];
  const c1 = y0 + t[i] * h3;
  const c2 = y1 - t[i + 1] * h3;
  return u * u * u * y0 + 3 * u * u * s * c1 + 3 * u * s * s * c2 + s * s * s * y1;
}

/** 金额泡泡的字：「12 月 · RM 5,484.44」（「月」前有空格；金额不带正负号）。 */
export function trendTipText(month, minor) {
  return `${Number(month.slice(5, 7))} 月 · ${rm(minor)}`;
}

/**
 * 泡泡放哪里（全用百分比，不量宽度）：x（viewBox）在前 1/3 → 泡泡左缘贴图左缘；后 1/3 → 右缘贴图右缘；
 * 中间 → 置中在 x。outer：跟图一样宽的外层往右移图宽的几 %；inner：泡泡自己往左移自身宽的几 %（0／−50／−100）。
 */
export function trendTipPlace(x) {
  const { W } = CHART;
  if (x < W / 3) return { outer: 0, inner: 0 };
  if (x > (2 * W) / 3) return { outer: 100, inner: -100 };
  return { outer: (x / W) * 100, inner: -50 };
}

/**
 * 图下方（或图卡里）的一句话；一般情况回 ''（不写字）。
 * - 这一类从来没记录（series 空）→「还没有支出记录」（图卡只写这一句，不画图）。
 * - 看的月份比窗口最后一个月早 12 个月以上 →「这个月不在最近 12 个月里」。
 * - 看的月份在 12 个月内、但早于这一类第一笔 →「2026 年 8 月才开始记支出」（第一笔的年月；用户 2026-12-03 定稿，
 *   唯一一笔记在下个月、看本月时也说得通）。
 * - 每个月都是 0（更早有记录）→「最近 12 个月都没有支出」。
 * series 必须是 monthlySeries 用默认 max（12）算出来的：「才开始记」写 series[0] 的年月，
 * 窗口没截掉第一笔时它才是真正的第一笔（截掉时上一条「不在最近 12 个月里」会先拦下）；
 * 传较小的 max 会把窗口起点说成「才开始记」。
 */
export function trendNote(series, month, kind) {
  const word = kindWord(kind);
  if (series.length === 0) return `还没有${word}记录`;
  if (month < shiftMonth(series[series.length - 1].month, -(MAX_MONTHS - 1))) return '这个月不在最近 12 个月里';
  if (month < series[0].month) return `${formatMonthTitle(series[0].month)}才开始记${word}`;
  if (series.every((s) => s.total === 0)) return `最近 12 个月都没有${word}`;
  return '';
}

/**
 * 图的读屏摘要（role="group" 的 aria-label）：用实际数字、月份写全，不用「大幅」「略」这类字。
 * 最高、最低同额时取最近的月份；每个月一样 →「都是 RM x」。
 */
export function trendSummary(series, kind) {
  const word = kindWord(kind);
  if (series.length === 0) return `还没有${word}记录`;
  const first = series[0];
  if (series.length === 1) return `每月${word}，只有 ${formatMonthTitle(first.month)}，${rm(first.total)}`;
  const span = `每月${word}，${formatMonthTitle(first.month)}到 ${formatMonthTitle(series[series.length - 1].month)}`;
  if (series.every((s) => s.total === first.total)) return `${span}都是 ${rm(first.total)}`;
  let hi = first;
  let lo = first;
  for (const s of series) {
    if (s.total >= hi.total) hi = s;
    if (s.total <= lo.total) lo = s;
  }
  return `${span}，最高 ${formatMonthTitle(hi.month)} ${rm(hi.total)}，最低 ${formatMonthTitle(lo.month)} ${rm(lo.total)}`;
}

/** 每个月按钮的读屏句子：「2026 年 11 月，支出 RM 1,234.00」。 */
export function trendMonthLabel(month, kind, minor) {
  return `${formatMonthTitle(month)}，${kindWord(kind)} ${rm(minor)}`;
}

/** 进场取样（照样品 v3）：n 格（n＋1 个点），t 均分 0–1，e＝easeOutCubic(t)；动画用 linear 走这些点。 */
export function drawSteps(n = 40) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return { t, e: 1 - (1 - t) ** 3 };
  });
}
