// Pocket「多久重新算」（v4.9）：每笔账照日期算在哪一期、标题和那几句字。纯函数，不读时钟、不碰资料库。
// rules＝pocket.rules（服务器给的，旧到新）：[{ from, mode: 'month'|'custom', starts, ends, limit_minor }]，from 是 null＝最早。没有列＝不重新算。
// today＝马来西亚的今天（entryDate 的除外）。
// 期名：'all'（不重新算）、'2026-12'（那个月）、'2026-12-24'（自定义，用开始日期）、'next'（上一期结束了、下一期还没开）。
// 跟服务器的 private.pocket_key（supabase/sql/12-pocket-period.sql）是同一套，改一边一定要改另一边。
import { MAX_DAYS_AHEAD, dayNumber, formatMonthTitle, isValidDateString, monthOf, shiftDay, shiftMonth } from './dates.js';

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
const last = (list) => list[list.length - 1];
const customOf = (rules, key) => rules.find((r) => r.mode === 'custom' && r.starts === key);

export const rulesOf = (pocket) => pocket.rules ?? []; // v4.8 存下来的没有这一栏
export const lastRule = (pocket) => last(rulesOf(pocket));

/** 那一天的账算在哪一期。 */
export function periodKey(rules, day) {
  const r = last(rules.filter((x) => (x.from ?? '') <= day));
  if (!r) return 'all';
  if (r.mode === 'month') return monthOf(day);
  return day <= r.ends ? r.starts : 'next';
}

/** 现在是哪一种选法：'none'、'month'，或最后一期的开始日期。改分期时送给服务器比对（p_was）。 */
export function ruleName(rules) {
  const r = last(rules);
  if (!r) return 'none';
  return r.mode === 'month' ? 'month' : r.starts;
}

/** 现在这一期。自定义结束了、下一期还没开 → 还是刚结束的那一期。 */
export function currentKey(rules, today) {
  const key = periodKey(rules, today);
  return key === 'next' ? ruleName(rules) : key;
}

/**
 * 翻得到的每一期，旧到新。keys＝有账的期名（js/pocket.js 的 pocketKeys）。
 * 自定义每一期都在；按月的那段从第一笔账的月份到这个月（被自定义切断就到切断的那个月）。照规则走、不照日期排：
 * 一个月中间夹了一期自定义时，那个月只列一次、排在后面。
 */
export function periodList(rules, keys, today) {
  if (rules.length === 0) return ['all'];
  const months = keys.filter((k) => MONTH_KEY.test(k));
  const out = new Set();
  const add = (k) => { out.delete(k); out.add(k); };
  rules.forEach((r, i) => {
    if (r.mode === 'custom') { add(r.starts); return; }
    const next = rules.slice(i).find((x) => x.mode === 'custom');
    const end = next ? shiftDay(next.from, -1) : null;
    const inside = months.filter((m) => m >= monthOf(r.from ?? '') && (!end || m <= monthOf(end)));
    if ((r.from ?? '') <= today && (!end || today <= end)) inside.push(monthOf(today));
    const to = end && end < today ? monthOf(end) : monthOf(today);
    for (let m = inside.sort()[0]; m && m <= to; m = shiftMonth(m, 1)) add(m);
  });
  return [...out];
}

/** 那一期真的从哪天到哪天；不重新算 → null。月份被自定义切走的头尾不算。 */
export function periodSpan(rules, key) {
  if (key === 'all') return null;
  const c = customOf(rules, key);
  if (c) return { from: c.starts, to: c.ends };
  const days = [];
  for (let d = `${key}-01`; monthOf(d) === key; d = shiftDay(d, 1)) days.push(d);
  const own = days.filter((d) => periodKey(rules, d) === key);
  return { from: own[0] ?? days[0], to: last(own) ?? last(days) };
}

/** 要跟服务器拿哪一期的账（清单、里面同一套，存起来的那份才不会互相弄坏）；不重新算的 → undefined。later＝日期更晚的也要；save＝要存进手机（只存现在这一期）。 */
export const rowsAsk = ({ rules, key, cur, later }) => (key === 'all' ? undefined
  : { key, after: later ? periodSpan(rules, key).to : null, save: key === cur });

/** 那一期的额度（仙）。一个月里有好几列的，用最后那列。 */
export function periodLimit(pocket, key) {
  const rules = rulesOf(pocket);
  const r = customOf(rules, key) ?? last(rules.filter((x) => x.mode === 'month' && monthOf(x.from ?? '') <= key));
  return key === 'all' || !r ? pocket.limit_minor : r.limit_minor;
}

const monthDay = (day) => `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8))} 日`;
const yearIf = (show, day) => (show ? `${Number(day.slice(0, 4))} 年 ` : '');

// 两头都不是今年的才写年份：「12 月 24–28 日」「12 月 28 日 – 1 月 3 日」「2026 年 12 月 24 日」
function rangeText(from, to, today) {
  const year = today.slice(0, 4);
  const show = from.slice(0, 4) !== year && to.slice(0, 4) !== year;
  const head = yearIf(show, from) + monthDay(from);
  if (from === to) return head;
  if (monthOf(from) === monthOf(to)) return `${head.slice(0, -2)}–${Number(to.slice(8))} 日`;
  return `${head} – ${yearIf(show && from.slice(0, 4) !== to.slice(0, 4), to)}${monthDay(to)}`;
}

/** 单独一天：「12 月 28 日」，不是今年才写年份。 */
export const dayText = (day, today) => rangeText(day, day, today);

export function periodTitle(rules, key, today) {
  const c = customOf(rules, key);
  return c ? rangeText(c.starts, c.ends, today) : formatMonthTitle(key);
}

/** 清单上用的短的：今年的月份不写年份。 */
export function periodShort(rules, key, today) {
  const title = periodTitle(rules, key, today);
  return !customOf(rules, key) && key.slice(0, 4) === today.slice(0, 4) ? title.split('年 ')[1] : title;
}

/** over 结束了没；text 自定义那行小字；waiting 最后一期结束了、下一期还没开（建的人可以开始新的一期）。 */
export function periodState(rules, key, today) {
  const span = periodSpan(rules, key);
  const over = span !== null && span.to < today;
  if (!customOf(rules, key)) return { over, text: '', waiting: false };
  const before = dayNumber(span.from) - dayNumber(today);
  const left = dayNumber(span.to) - dayNumber(today) + 1; // 含今天
  const text = over ? '结束了'
    : before > 1 ? `还有 ${before} 天开始`
      : before === 1 ? '明天开始'
        : left === 1 ? '今天最后一天' : `还剩 ${left} 天`;
  return { over, text, waiting: over && ruleName(rules) === key };
}

/** 清单卡右边那几个字：「12 月」「12 月 1–5 日」「1 月 2 日开始」「12 月 1–5 日 · 结束了」；不重新算 → ''。 */
export function periodLine(rules, key, today) {
  if (key === 'all') return '';
  const c = customOf(rules, key);
  if (c && c.starts > today) return `${dayText(c.starts, today)}开始`;
  return `${periodShort(rules, key, today)}${c && c.ends < today ? ' · 结束了' : ''}`;
}

/** 从这一期里面按「记一笔」，日期先填哪天。today＝手机的今天（日期格用的那个）。 */
export function entryDate(rules, key, today) {
  if (key === 'all' || periodKey(rules, today) === key) return today;
  const { from, to } = periodSpan(rules, key);
  if (to < today) return to;
  return from <= shiftDay(today, MAX_DAYS_AHEAD) ? from : today; // 太远的本来就不能记
}

const monthName = (key) => `${Number(key.slice(5))} 月`;

/** 记一笔选的日期不算在正在看的这一期：说清楚会算进哪里。算在这一期、日期还没选好 → ''。 */
export function entryNote(rules, key, day, today) {
  if (!isValidDateString(day)) return '';
  const into = periodKey(rules, day);
  if (into === key) return '';
  if (into !== 'next') return `这天的账会算进 ${MONTH_KEY.test(into) ? monthName(into) : `${periodTitle(rules, into, today)}那一期`}`;
  const c = ruleName(rules) === key && customOf(rules, key);
  return `${c ? `这一期到 ${dayText(c.ends, today)}，` : ''}这天的账会算进下一期`;
}

/** 明细日期后面那几个字：以后的账写算进哪里，自定义开始以前先买的写「开始之前」。 */
export function dayMark(rules, key, day, today) {
  const into = periodKey(rules, day);
  if (into === key) return customOf(rules, key) && day < key ? '开始之前' : '';
  if (into === 'next') return '算进下一期';
  return `算进 ${MONTH_KEY.test(into) ? monthName(into) : periodTitle(rules, into, today)}`;
}
