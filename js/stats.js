// 统计：输入都是未删除的 Transaction 阵列
import { monthOf } from './dates.js';
import { timeValue } from './model.js';
import { rmParts } from './money.js';

export function summarizeMonth(txs, month) {
  let income = 0;
  let expense = 0;
  for (const t of txs) {
    if (monthOf(t.occurred_on) !== month) continue;
    if (t.kind === 'income') income += t.amount_minor;
    else if (t.kind === 'expense') expense += t.amount_minor;
  }
  return { income, expense, balance: income - expense };
}

/** 首页比例线：收入为 0 → none；支出超过收入 → over（满格）；否则 ratio（四舍五入整数百分比）。单位 sen。 */
export function spendMeter(income, expense) {
  if (!(income > 0)) return { state: 'none', pct: 0 };
  if (expense > income) return { state: 'over', pct: 100 };
  return { state: 'ratio', pct: Math.round((expense / income) * 100) };
}

export function byCategory(txs, month, kind) {
  const totals = new Map();
  let sum = 0;
  for (const t of txs) {
    if (t.kind !== kind || monthOf(t.occurred_on) !== month) continue;
    totals.set(t.category_id, (totals.get(t.category_id) || 0) + t.amount_minor);
    sum += t.amount_minor;
  }
  if (sum === 0) return [];
  return [...totals.entries()]
    .map(([category_id, total]) => ({ category_id, total, ratio: total / sum }))
    .sort((a, b) => b.total - a.total || (a.category_id < b.category_id ? -1 : a.category_id > b.category_id ? 1 : 0));
}

/** 统计页分类区：这个月这一类没有记录时的一句（定稿字，不改）。 */
export function monthEmptyText(kind) {
  return kind === 'income' ? '这个月还没有收入记录' : '这个月还没有支出记录';
}

const cmpDesc = (a, b) => (a < b ? 1 : a > b ? -1 : 0);

// 日期新→旧；同日 created_at 新→旧，再以 id 保证顺序固定
export function compareTx(a, b) {
  return cmpDesc(a.occurred_on, b.occurred_on)
    || cmpDesc(timeValue(a.created_at), timeValue(b.created_at))
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function groupByDate(txs) {
  const groups = new Map();
  for (const t of [...txs].sort(compareTx)) {
    let g = groups.get(t.occurred_on);
    if (!g) {
      g = { date: t.occurred_on, items: [], net: 0 };
      groups.set(t.occurred_on, g);
    }
    g.items.push(t);
    g.net += t.kind === 'income' ? t.amount_minor : -t.amount_minor;
  }
  return [...groups.values()];
}

/** 百分比显示：极小占比显示「<1%」；四舍五入到 100 但并非全部时显示「99%」。 */
export function formatPercent(ratio) {
  if (ratio > 0 && ratio < 0.005) return '<1%';
  const p = Math.round(ratio * 100);
  if (p >= 100 && ratio < 1) return '99%';
  return `${p}%`;
}

/** 统计页摘要卡：收入、支出、结余任一个的数字部分（含负号）超过 8 个字元 → 一行三格放不下，改成三行。
 *  收入 / 支出不带符号；结余负数带「−」。 */
export function summaryIsLong([income, expense, balance]) {
  const len = (v, sign) => { const p = rmParts(v, { sign }); return p.sign.length + p.num.length; };
  return len(income, 'none') > 8 || len(expense, 'none') > 8 || len(balance, 'negative') > 8;
}
