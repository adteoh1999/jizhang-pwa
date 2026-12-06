// 卡片的期与到期（第 4 件「卡包」的核心算法）。全部用马来西亚日期（固定 UTC+8、没有夏令时），跟手机时区无关。
// 纯函数、不读时钟（只有 todayMY 收一个 Date）、不 import 任何档：Task 21 会把这档逐字做成服务器提醒用的复本，
// 再用矩阵比对两边结果，所以日数差自己用 Date.UTC 纯算术算，只用 UTC 系列与字串算术，绝不用本地时间的 getter。
//
// 规则 rule＝卡片的 { due_kind, due_month, due_day }；期代号：每月 'YYYY-MM'、每年 'YYYY'。
// 日期字串一律 'YYYY-MM-DD'，同格式可以直接用字串比大小；期代号也一样（同一种规则内）。

const DAY_MS = 86400000;
const MY_OFFSET_MS = 8 * 3600_000;
export const PERIOD_MONTH = /^([0-9]{4})-(0[1-9]|1[0-2])$/;   // 同 js/cards.js 与服务器 paid_through 的检查
export const PERIOD_YEAR = /^[0-9]{4}$/;

const pad = (n, w = 2) => String(n).padStart(w, '0');
const isDated = (rule) => rule.due_kind === 'monthly' || rule.due_kind === 'yearly';

// 'YYYY-MM-DD' → 天数序号（同 js/dates.js 的 dayNumber，那个没 export，这里自己算）
function dayNumber(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

// 那个月有几天（m 是 1–12）：下个月的第 0 天＝这个月最后一天
function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// 马来西亚的今天 'YYYY-MM-DD'：UTC 16:00 换日
export function todayMY(now) {
  return new Date(now.getTime() + MY_OFFSET_MS).toISOString().slice(0, 10);
}

// 某一期的到期日：超过月底算月底；每年 2 月 29 日遇平年算 28 日。没设到期日 → null
export function dueDateOf(rule, period) {
  if (rule.due_kind === 'monthly') {
    const [y, m] = period.split('-').map(Number);
    return `${pad(y, 4)}-${pad(m)}-${pad(Math.min(rule.due_day, daysInMonth(y, m)))}`;
  }
  if (rule.due_kind === 'yearly') {
    const y = Number(period);
    const m = rule.due_month;
    return `${pad(y, 4)}-${pad(m)}-${pad(Math.min(rule.due_day, daysInMonth(y, m)))}`;
  }
  return null;
}

export function nextPeriod(rule, p) {
  return shiftPeriod(rule, p, 1);
}

export function prevPeriod(rule, p) {
  return shiftPeriod(rule, p, -1);
}

function shiftPeriod(rule, p, delta) {
  if (rule.due_kind === 'monthly') {
    const [y, m] = p.split('-').map(Number);
    const idx = y * 12 + (m - 1) + delta;
    return `${pad(Math.floor(idx / 12), 4)}-${pad((idx % 12) + 1)}`;
  }
  if (rule.due_kind === 'yearly') return pad(Number(p) + delta, 4);
  return null;
}

// 包含某一天的那一期（还没看到期日是早是晚）
function periodOfDate(rule, date) {
  return rule.due_kind === 'monthly' ? date.slice(0, 7) : date.slice(0, 4);
}

// 第一期：到期日 ≥ startOn 的第一期（到期日等于开始日算这一期）
export function firstPeriod(rule, startOn) {
  if (!isDated(rule)) return null;
  const p = periodOfDate(rule, startOn);
  return dueDateOf(rule, p) >= startOn ? p : nextPeriod(rule, p);
}

// 已还到哪一期：格式跟规则对不上（每月不是 'YYYY-MM'、每年不是 'YYYY'、不是字串）当 ''（还没还过）
function paidOf(rule, paidThrough) {
  if (typeof paidThrough !== 'string') return '';
  const re = rule.due_kind === 'monthly' ? PERIOD_MONTH : PERIOD_YEAR;
  return re.test(paidThrough) ? paidThrough : '';
}

const NONE_STATE = Object.freeze({
  status: 'none', days: null, cur: null, next: null, payTarget: null, urgent: false, dueShown: null, nextUnpaid: null,
});

// 一张卡在 today（马来西亚日期）的状态，判断顺序照设计 §6.2：
// cur＝到期日 ≤ today 的最后一期（早于第一期＝null）；next＝cur 的下一期（没有 cur＝第一期）。
// 1. cur 存在且还没还 → today／over（只标最近一期，更早没还的不另外显示，答 7A）
// 2. 已还到 next 以后 → paid（显示 next 的到期日）——两条 paid 都成立时先看这条（审核 S3）
// 3. cur 的到期日就是今天、cur 已还 → 也是 paid（到期日当天还算这一期，隔天才轮到下一期；r3）
// 4. 不然 → next 离今天 ≤ 3 天 soon、> 3 天 far
// 「这期还了」没有「我还了」（payTarget null），过了到期日、轮到下一期才再出现（r3 用户 23:4x）。
export function cardState(card, today) {
  if (!isDated(card)) return { ...NONE_STATE };
  const rule = card;
  const first = firstPeriod(rule, card.start_on);
  let cur = periodOfDate(rule, today);
  if (dueDateOf(rule, cur) > today) cur = prevPeriod(rule, cur);
  if (cur < first) cur = null;
  const next = cur === null ? first : nextPeriod(rule, cur);
  const paid = paidOf(rule, card.paid_through);
  const todayN = dayNumber(today);

  if (cur !== null && paid < cur) {
    const due = dueDateOf(rule, cur);
    return {
      status: due === today ? 'today' : 'over',
      days: todayN - dayNumber(due),
      cur, next, payTarget: cur, urgent: true, dueShown: due,
      nextUnpaid: { period: cur, due },
    };
  }
  const nextDue = dueDateOf(rule, next);
  if (paid >= next || (cur !== null && dueDateOf(rule, cur) === today)) {
    const dueShown = paid >= next ? nextDue : today;
    const after = nextPeriod(rule, paid);
    return {
      status: 'paid',
      days: dayNumber(dueShown) - todayN,
      cur, next, payTarget: null, urgent: false, dueShown,
      nextUnpaid: { period: after, due: dueDateOf(rule, after) },
    };
  }
  const days = dayNumber(nextDue) - todayN;
  const soon = days <= 3;
  return {
    status: soon ? 'soon' : 'far',
    days,
    cur, next, payTarget: next, urgent: soon, dueShown: nextDue,
    nextUnpaid: { period: next, due: nextDue },
  };
}

const byName = (a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN');
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byDate = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const URGENT_RANK = { over: 0, today: 1, soon: 2 };

// 排序（设计 §6.2）：快到期／已过的在前（按到期日 dueShown）→ 其他有到期日的（按下次到期日＝下一期还没还的
// nextUnpaid.due：「这期还了」的卡排到它下一期的到期日，修正轮 1）→ 没到期日的（按名称）；同值按名称、再按 id。
// 回新阵列，不改传进来的。
export function sortCards(cards, today) {
  const states = new Map(cards.map((c) => [c, cardState(c, today)]));
  const group = (s) => (s.urgent ? 0 : s.status === 'none' ? 2 : 1);
  const dateKey = (s) => (group(s) === 1 ? s.nextUnpaid.due : s.dueShown);   // 没到期日的是 null
  return [...cards].sort((a, b) => {
    const sa = states.get(a);
    const sb = states.get(b);
    return group(sa) - group(sb)
      || byDate(dateKey(sa), dateKey(sb))   // 同一组才比到这里；没到期日的两边都是 null → 0，直接比名称
      || byName(a, b)
      || byId(a, b);
  });
}

// 大卡挑哪张（设计 §8），判断顺序：
// 1. 没有卡 → empty  2. 有快到期／已过的 → urgent（最急那张：已过 > 今天 > 3 天内，同级到期早的先，再名称、再 id）
// 3. 全部没设到期日 → noDue  4. 有到期日的卡全部「这期还了」→ allPaid，不然 → quiet；
//    两者 next＝有到期日的卡里「还没还的最近一期」到期最早的 { card, due }（同日按名称、再 id）。
// rest：urgent 时是大卡以外的全部，其他 mode 是全部（都用 sortCards 排）。
export function heroPick(cards, today) {
  if (cards.length === 0) return { mode: 'empty', card: null, next: null, rest: [] };
  const states = new Map(cards.map((c) => [c, cardState(c, today)]));

  const urgent = cards.filter((c) => states.get(c).urgent);
  if (urgent.length > 0) {
    const [card] = [...urgent].sort((a, b) => {
      const sa = states.get(a);
      const sb = states.get(b);
      return URGENT_RANK[sa.status] - URGENT_RANK[sb.status]
        || byDate(sa.dueShown, sb.dueShown)
        || byName(a, b)
        || byId(a, b);
    });
    return { mode: 'urgent', card, next: null, rest: sortCards(cards.filter((c) => c !== card), today) };
  }

  const dated = cards.filter((c) => states.get(c).status !== 'none');
  if (dated.length === 0) return { mode: 'noDue', card: null, next: null, rest: sortCards(cards, today) };

  const mode = dated.every((c) => states.get(c).status === 'paid') ? 'allPaid' : 'quiet';
  const [first] = [...dated].sort((a, b) => byDate(states.get(a).nextUnpaid.due, states.get(b).nextUnpaid.due)
    || byName(a, b)
    || byId(a, b));
  return { mode, card: null, next: { card: first, due: states.get(first).nextUnpaid.due }, rest: sortCards(cards, today) };
}
