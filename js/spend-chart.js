// 统计页的图（花钱日历＋每月，用户 2026-12-25 选定）的算法：每天、每月的合计、平均一天、选哪天、大小、上面的字、读屏。不碰 DOM。
// 只看账的日期字串，不用 Date：哪个时区结果都一样。画面在 js/ui/spend-chart.js。
import { formatRM, rmParts } from './money.js';
import { dayNumber, formatDay, formatMonthTitle, monthOf, shiftMonth } from './dates.js';

const MAX_MONTHS = 12;
const KINDS = { expense: '支出', income: '收入' };
const rm = (minor) => formatRM(minor, { sign: 'none' });

/** 一个月一根柱子 [{ month, total, count }]：从第一笔账（不分收支，切收支时柱子才不会换位置）排到 endMonth，最多最后 max 个月。 */
export function monthBars(txs, kind, endMonth, max = MAX_MONTHS) {
  const sums = new Map();
  let first = endMonth;
  for (const t of txs) {
    const month = monthOf(t.occurred_on);
    if (month < first) first = month;
    if (t.kind !== kind) continue;
    const s = sums.get(month) ?? { total: 0, count: 0 };
    sums.set(month, { total: s.total + t.amount_minor, count: s.count + 1 });
  }
  const floor = shiftMonth(endMonth, 1 - max);
  const out = [];
  for (let month = first > floor ? first : floor; month <= endMonth; month = shiftMonth(month, 1)) {
    out.push({ month, total: 0, count: 0, ...sums.get(month) });
  }
  return out;
}

/**
 * 那个月的每一天 [{ date, total, count, any（那天有账，不分收支）, future（还没到） }]，和整个月的 total、count、any、avg。
 * avg＝平均一天：这个月算到今天、其他月份算整个月、第一笔账在这个月就从那天算起；还没到的日子先记好的账不算进去。
 */
export function monthDays(txs, month, kind, today) {
  const n = dayNumber(`${shiftMonth(month, 1)}-01`) - dayNumber(`${month}-01`);
  const days = Array.from({ length: n }, (_, i) => {
    const date = `${month}-${String(i + 1).padStart(2, '0')}`;
    return { date, total: 0, count: 0, any: false, future: date > today };
  });
  const out = { days, total: 0, count: 0, any: false, avg: 0 };
  let first = null;
  for (const t of txs) {
    if (first === null || t.occurred_on < first) first = t.occurred_on;
    if (monthOf(t.occurred_on) !== month) continue;
    const day = days[Number(t.occurred_on.slice(8)) - 1];
    day.any = out.any = true;
    if (t.kind !== kind) continue;
    day.total += t.amount_minor;
    day.count += 1;
    out.total += t.amount_minor;
    out.count += 1;
  }
  const from = first > days[0].date ? first : days[0].date;
  let to = monthOf(today) === month ? today : days[n - 1].date;
  if (from > to) to = days[n - 1].date;
  const seen = days.filter((d) => d.date >= from && d.date <= to);
  if (seen.length) out.avg = seen.reduce((sum, d) => sum + d.total, 0) / seen.length;
  return out;
}

/** 底色第几级（1 最淡）：跟平均一天比。没有平均（只有还没到的账）→ 2。 */
export function dayLevel(total, avg) {
  if (!avg) return 2;
  return total <= avg * 0.5 ? 1 : total <= avg ? 2 : total <= avg * 1.6 ? 3 : 4;
}

/**
 * 选中哪天。进来、换月份（keep null）：这个月是今天，别的月份是最后有账的那天，整个月没账 → null（跟首页同一个规则）。
 * 换支出收入（keep＝原来那天）、或正在看收入：那天没有这一种账 → 跳到这个月最后有的那天；整个月都没有就留着。
 */
export function pickDay({ days }, { month, today, kind, keep }) {
  const last = (has) => days.reduce((hit, d) => (has(d) ? d.date : hit), null);
  const day = keep ?? (monthOf(today) === month ? today : last((d) => d.any));
  if (keep === null && kind !== 'income') return day;
  return days.some((d) => d.date === day && d.count) ? day : last((d) => d.count) ?? day;
}

/** 格子、柱子下面的金额：整数、有逗号、不写 RM；不到 RM 1 写「<1」。 */
export function wholeRM(minor) {
  return minor > 0 && minor < 100 ? '<1' : rmParts(Math.round(minor / 100) * 100, { sign: 'none' }).num.slice(0, -3);
}

const MIN_SIZE = 11;
// 每个字几个 em 宽：系统字、粗 650、等宽数字、字距 -0.02em，真浏览器在 11px 量的（越大越窄，所以不会算少）
const em = (text) => [...text].reduce((w, c) => w + (c === '万' ? 0.98 : c === ',' || c === '.' ? 0.325 : 0.65), 0);
/** 金额放进 width（px）：左右各留 1，先缩小（最小 11）；还放不下写「1.2万」；再不行 → null（只留颜色）。 */
export function fitAmount(minor, width, size) {
  const wan = minor / 1000000;
  const texts = [wholeRM(minor)];
  if (wan >= 1) texts.push(`${Math.round(wan * 10) / 10}万`, `${Math.round(wan)}万`);
  for (const text of texts) {
    const w = em(text);
    if ((width + 1.5) / w >= MIN_SIZE) return { text, size: Math.min(size, Math.max(MIN_SIZE, (width - 2) / w)) }; // 1.5：最小的字还可以把头尾自己的空白凸出去
  }
  return null;
}

/** 图里每样东西多大（px）。width：卡里面的宽；root：手机设的字级（平常 17）；rows：日历几行；count：几根柱子（含还没到的）。 */
export function chartGeo(width, root, rows, count) {
  const k = Math.min(1.3, Math.max(1, root / 17));   // 图里的字跟着放大，到 1.3 倍为止（再大格子放不下）
  const cw = (width - 36) / 7;
  const ch = 43 * k;
  const gridY = 13 + 18 * k;                         // 星期那行：上 8、高 18、下 5
  const many = count > 6;
  const pill = many ? 48 : Math.min(48, Math.floor((width - 40) / 6));
  const step = many ? 58 : (width - pill - 6) / 5;
  const pillH = 206;
  return {
    k, cw, ch, gridY, colStep: cw + 6, rowStep: ch + 5, dayH: gridY + rows * (ch + 5) - 5,
    many, pill, step, pillH, barY: 12, inner: many ? 54 + 58 * (count - 1) : width, monthH: 12 + pillH + 8 + 36 * k + 4,
    label: Math.min(13 * k, (step - 4) / 2.6),        // 「12 月」最多 2.6 个字宽
    center: (i) => pill / 2 + 3 + step * i,
    // 小圆扣（22）的中心：右边界左 4；格子窄就往右让，不压到几号（两位数 13 宽），最多坐在两格中间
    botX: Math.min(cw + 3, Math.max(cw - 4, cw / 2 + 6.5 * k + 11.5)),
  };
}

/** 超过 6 根时滑到哪（px）：第 i 根看得到就停在 from，不然滑到刚好看得到（左边 34 会淡掉，不算看得到）。i 是 -1 就停着。 */
export function rollTo({ step, pill, inner }, i, width, from) {
  const most = inner - width;
  let to = Math.min(most, from);
  if (i >= 0) to = Math.max(step * i + pill + 6 - width, Math.min(to, step * i - 34));
  return Math.min(most, Math.max(0, to));
}

/** 每根柱子多高：最多的那个月是满的；最矮一颗圆扣；没账是 0（选中的要放得下圆扣）。 */
export function barHeights(bars, month, { pill, pillH }) {
  const top = Math.max(...bars.map((b) => b.total));
  return bars.map((b) => (b.total ? Math.max(pill, (b.total / top) * pillH) : b.month === month ? pill : 0));
}

const nothing = (any, kind) => `没有${any ? KINDS[kind] : '记账'}`;
const monthName = (month) => `${Number(month.slice(5))} 月`;

/** 「12 月 25 日 周五 · 3 笔」 */
export function dayLine(day, kind, today) {
  return `${formatDay(day.date, today)} · ${day.count ? `${day.count} 笔` : nothing(day.any, kind)}`;
}
/** 「12 月 · 56 笔」「3 月没有记账」 */
export function monthLine({ count, any }, month, kind) {
  return monthName(month) + (count ? ` · ${count} 笔` : nothing(any, kind));
}
/** 读屏：一格 */
export function dayLabel(day, kind, today) {
  const date = formatDay(day.date, today).replace(/ 周.$/, '');
  if (day.count) return `${date}，${KINDS[kind]} ${rm(day.total)}，${day.count} 笔`;
  return `${date}，${day.future ? '还没到' : nothing(day.any, kind)}`;
}
/** 读屏：一根柱子。next：还没到的月份 */
export function barLabel({ month, total, next }, kind, today) {
  const name = month.slice(0, 4) === today.slice(0, 4) ? monthName(month) : formatMonthTitle(month);
  return `${name}，${next ? '还没到' : `${KINDS[kind]} ${rm(total)}`}`;
}
