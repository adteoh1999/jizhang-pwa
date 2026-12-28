// 当地日期工具：一律用当地 getFullYear/getMonth/getDate，绝不用 toISOString。
const pad = (n, w = 2) => String(n).padStart(w, '0');
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function toLocalDateString(d) {
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayLocal(now = new Date()) {
  return toLocalDateString(now);
}

/** 「下午 3:56」。 */
export const clockTime = (d) => `${d.getHours() < 12 ? '上午' : '下午'} ${d.getHours() % 12 || 12}:${pad(d.getMinutes())}`;

/** 几点记的（created_at）→「下午 3:56」。跟账的日期不是同一天（补记、导入的旧账、日期写成别天）、看不懂的 → null。时区同 todayLocal。 */
export function recordedTime(createdAt, day) {
  const d = new Date(createdAt);
  return toLocalDateString(d) === day ? clockTime(d) : null;
}

export function monthOf(dateStr) {
  return dateStr.slice(0, 7);
}

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${pad(Math.floor(idx / 12), 4)}-${pad((idx % 12) + 1)}`;
}

export function formatMonthTitle(month) {
  const [y, m] = month.split('-').map(Number);
  return `${y} 年 ${m} 月`;
}

export function isValidDateString(s) {
  if (typeof s !== 'string') return false;
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** 记账日期最多可以比今天晚几天。 */
export const MAX_DAYS_AHEAD = 365;

// 与时区无关：用 UTC 纯算术得到天数序号与星期
export function dayNumber(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
}

/** 往前／往后几天（跨月、跨年都对；与时区无关）。 */
export function shiftDay(dateStr, delta) {
  const d = new Date((dayNumber(dateStr) + delta) * 86400000);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 'YYYY-MM-DD' → 「12 月 18 日 周五」；跟今天不同年才写年份。 */
export function formatDay(dateStr, today) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const sameYear = y === Number(today.slice(0, 4));
  return `${sameYear ? '' : `${y} 年 `}${m} 月 ${d} 日 ${wd}`;   // 改版 C：加空格，同「2026 年 12 月」（用户 2026-12-02）
}

/** 同 formatDay，但今天、昨天写「今天」「昨天」。 */
export function formatDayHeader(dateStr, today) {
  const diff = dayNumber(today) - dayNumber(dateStr);
  return diff === 0 ? '今天' : diff === 1 ? '昨天' : formatDay(dateStr, today);
}
