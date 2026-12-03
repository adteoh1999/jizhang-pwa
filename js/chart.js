// 走势图纯函数：单调三次曲线、逐日吸附、标签文案；统计页每月面积图的资料（每月总额、座标、曲线上的 y）。不碰 DOM。
import { formatRM } from './money.js';
import { monthOf, shiftMonth } from './dates.js';

/** 走势图的座标系（SVG viewBox 0 0 W H；上方留 PT 给黑色标签）。 */
export const CHART = { W: 340, H: 170, PL: 6, PR: 6, PT: 40, PB: 10 };

/** 第 day 天（1 起）在 viewBox 里的 x。 */
export function dayX(day, days) {
  return CHART.PL + ((day - 1) / Math.max(1, days - 1)) * (CHART.W - CHART.PL - CHART.PR);
}

/** 走势线揭开到哪里（占图宽的 %）：对到最后有值那天的 x，夹在 0–100。 */
export function revealPercent(xLast, W) {
  return Math.min(100, Math.max(0, (xLast / W) * 100));
}

const f1 = (n) => n.toFixed(1);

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

/**
 * 指标位置 → 吸附到最近的一天，夹在 1..lastDay（不会跑到今天之后或月份以外）。
 * px：相对于图表盒子左缘的 CSS px；boxWidth：盒子宽（0 = 还没排版 → 回传 lastDay）。
 */
export function snapDay(px, boxWidth, days, lastDay) {
  if (!(boxWidth > 0)) return lastDay;
  const x = (px / boxWidth) * CHART.W;
  const d = Math.round(((x - CHART.PL) / (CHART.W - CHART.PL - CHART.PR)) * (days - 1)) + 1;
  return Math.min(Math.max(1, d), lastDay);
}

/**
 * 走势图状态（单一来源：hasRecords = 这个月这一类有没有记录，由 byCategory 判断）。
 * values：cumulativeByDay 的结果。回传 { mode: 'empty'|'dot'|'line', lastDay, total, ys }。
 * - 没有记录 → empty（图卡显示空状态文字）。
 * - 有记录但到今天累计仍是 0（只有未来日期的记录）→ 贴底的平线，不是空状态。
 * ys：每一天（1..lastDay）在 viewBox 里的 y；total 为 0 时一律贴底（不除以 0）。
 */
export function trendState(values, hasRecords) {
  let lastDay = 0;
  for (let i = 0; i < values.length; i++) if (values[i] !== null) lastDay = i + 1;
  const total = lastDay ? values[lastDay - 1] : 0;
  const base = CHART.H - CHART.PB;
  const ys = values.slice(0, lastDay)
    .map((v) => (total > 0 ? CHART.PT + (1 - v / total) * (base - CHART.PT) : base));
  const mode = !hasRecords || !lastDay ? 'empty' : lastDay === 1 ? 'dot' : 'line';
  return { mode, lastDay, total, ys };
}

/** 走势图空状态文字：future＝未来月份而且这一类有记录（日期还没到，线画不出来）。 */
export function trendEmptyText(kind, future) {
  if (future) return '还没到这个月';
  return kind === 'income' ? '这个月还没有收入记录' : '这个月还没有支出记录';
}

/** 标签 / aria-valuetext：「11月18日 累计 RM 528.00」。 */
export function trendLabel(month, day, minor) {
  return `${Number(month.slice(5, 7))}月${day}日 累计 ${formatRM(minor, { sign: 'none' })}`;
}

// ── 每月面积图（统计页）：每个点＝那个月自己的总额（不是累计）──

/**
 * 这一类每个月的总额（sen 整数）：从这一类第一笔记录的月份开始，到 endMonth（含）为止，
 * 最多最后 max 个月；中间没记账的月份 total 0；endMonth 之后的记录不算。
 * 这一类没有记录、或第一笔在 endMonth 之后 → []。txs：未删除的账（呼叫端已过滤）。
 * 只用 'YYYY-MM' 字串比较与 shiftMonth，不用 Date：哪个时区结果都一样。
 */
export function monthlySeries(txs, kind, endMonth, max = 12) {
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
 * x 超出两端就夹到两端；0 个点 → 底线（H−PB）；1 个点 → 那个点的 y。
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
