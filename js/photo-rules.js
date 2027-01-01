// 拍单据、传截图（v6.2）：AI 看完以后，这笔记在哪天、往哪几天找「记过了」、底下要不要多说一句。全部是纯函数。
import { dayNumber, formatDay, shiftDay } from './dates.js';
import { findTwin } from './note-parse.js';
import { HOLD_MINOR, stationOf } from './fuel.js';

const DAYS_BACK = 60; // 比这更早的当成看错了
const LOOK_BACK = 3;  // 图上看不到日期，往回看几天

/** 今天写「今天」，其他写真的日子（12 月 30 日）。60 天内不会看错年，才不写年份。 */
export function photoDay(date, today) {
  if (date === today) return '今天';
  const near = dayNumber(today) - dayNumber(date) <= DAYS_BACK;
  return formatDay(date, near ? date : today).replace(/ 周.$/, '');
}

/**
 * a：ai-photo 回的那包（state、clear、date）。day：首页亮着的那天（今天＝null）。
 * 回 { occurredOn（记在哪天）, look: [[从, 到, 只看自动记的], …]（这几段日子里有一样的就是记过了）, tip（底下那句，没有就空的） }。
 */
export function photoPlan(a, { today, day }) {
  const lit = day ?? today;
  const date = a.date && a.date <= today ? a.date : ''; // 比今天晚：可能把到期日看成开单日
  const back = [...new Set([lit, today])].map((d) => [shiftDay(d, -LOOK_BACK), d]); // 看不到日期：亮着的那几天，和刚付、刚自动记的
  const oldest = shiftDay(today, -DAYS_BACK);
  const blur = a.clear ? '' : '金额有点糊，看一下对不对';
  if (a.state === 'unpaid') { // 单上写的是开单那天，不是付钱那天
    return { occurredOn: lit, look: date ? [[date > oldest ? date : oldest, today]] : back, tip: blur };
  }
  if (!date) return { occurredOn: lit, look: back, tip: blur };
  const near = [[date, date], [shiftDay(date, -1), shiftDay(date, 1), true]]; // 半夜前后付的，自动记的可能差一天
  if (date >= oldest) return { occurredOn: date, look: near, tip: blur };
  return { occurredOn: lit, look: [...near, ...back], tip: blur || `图上写 ${photoDay(date, today)}，太久了，先记在${lit === today ? '' : ' '}${photoDay(lit, today)}` };
}

/** 已经有的那一笔；没有回 null。 */
export function photoTwin(a, plan, txs) {
  for (const [from, to, auto] of plan.look) {
    const t = findTwin({ kind: a.kind, amount_minor: a.amount_minor, occurred_on: to }, auto ? txs.filter((x) => x.via) : txs, from);
    if (t) return t;
  }
  return null;
}

/**
 * 油站先扣了 RM 200、还没填实际的那一笔（has：js/fuel.js 的）：单据上的才是实际金额。没有回 null。
 * 要同一个牌子；单据认不出牌子的，分类是交通就算。单上那天的先，再来前后各一天。txs：新的在前（store.transactions()）。
 */
export function photoFuel(a, categoryId, { today, day }, txs, has) {
  const brand = stationOf(a.merchant);
  if (a.kind !== 'expense' || a.amount_minor >= HOLD_MINOR || (!brand && categoryId !== 'transport')) return null;
  // 店名整段拿去认：has 已经认过是油站（切到「 · 」），牌子从前面找起，不会认到后面的卡名
  const mine = txs.filter((t) => has(t.id) && t.amount_minor === HOLD_MINOR && (!brand || stationOf(t.note) === brand));
  for (const [from, to] of photoPlan({ ...a, state: 'paid' }, { today, day }).look) { // 看成还没付的，也照单上那天找
    const t = mine.find((x) => x.occurred_on >= from && x.occurred_on <= to);
    if (t) return t;
  }
  return null;
}
