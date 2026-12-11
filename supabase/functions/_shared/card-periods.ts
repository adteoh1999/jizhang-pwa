// 卡片的期与到期：js/card-periods.js 的服务器复本（Task 21，给 card-remind 用），再加 js/cards.js 的 typeText、cardLabel、
// js/ui/cards-view.js 的 nameWith、dayText。逻辑逐行相同，只加型别标注与 cp／CP_ 前缀（打包后跟别的 _shared 档在同一个档，
// 名字不能撞）；dayNumber、paidOf 多加 export 给 card-remind 用。heroPick、sortCards 没搬。
// tests/card-periods-parity.test.js 用矩阵比对两边结果完全相同：改 App 那几个函数时，这里要一起改。
// 全部用马来西亚日期（固定 UTC+8、没有夏令时），跟服务器时区无关：只用 UTC 系列与字串算术，绝不用本地时间的 getter。
// 打包规则：这个档不能 import 别档；顶层名字一律 cp 开头（不分大小写）。
//
// 规则 rule＝卡片的 { due_kind, due_month, due_day }；期代号：每月 'YYYY-MM'、每年 'YYYY'。
// 日期字串一律 'YYYY-MM-DD'，同格式可以直接用字串比大小；期代号也一样（同一种规则内）。

export type CpRule = { due_kind: string; due_month: number | null; due_day: number | null };
export type CpCard = CpRule & { paid_through?: unknown; start_on: string };
export type CpState = {
  status: string; days: number | null; cur: string | null; next: string | null; payTarget: string | null;
  urgent: boolean; dueShown: string | null; nextUnpaid: { period: string; due: string | null } | null;
};

const CP_DAY_MS = 86400000;
const CP_MY_OFFSET_MS = 8 * 3600_000;
export const CP_PERIOD_MONTH = /^([0-9]{4})-(0[1-9]|1[0-2])$/;   // 同 js/cards.js 与服务器 paid_through 的检查
export const CP_PERIOD_YEAR = /^[0-9]{4}$/;

const cpPad = (n: number, w = 2) => String(n).padStart(w, '0');
const cpIsDated = (rule: CpRule) => rule.due_kind === 'monthly' || rule.due_kind === 'yearly';

// 'YYYY-MM-DD' → 天数序号（App 的 dayNumber 没 export；这里 export 给 card-remind 算「还有几天」）
export function cpDayNumber(s: string): number {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / CP_DAY_MS;
}

// 那个月有几天（m 是 1–12）：下个月的第 0 天＝这个月最后一天
function cpDaysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// 马来西亚的今天 'YYYY-MM-DD'：UTC 16:00 换日
export function cpTodayMY(now: Date): string {
  return new Date(now.getTime() + CP_MY_OFFSET_MS).toISOString().slice(0, 10);
}

// 某一期的到期日：超过月底算月底；每年 2 月 29 日遇平年算 28 日。没设到期日 → null
export function cpDueDateOf(rule: CpRule, period: string): string | null {
  if (rule.due_kind === 'monthly') {
    const [y, m] = period.split('-').map(Number);
    return `${cpPad(y, 4)}-${cpPad(m)}-${cpPad(Math.min(rule.due_day as number, cpDaysInMonth(y, m)))}`;
  }
  if (rule.due_kind === 'yearly') {
    const y = Number(period);
    const m = rule.due_month as number;
    return `${cpPad(y, 4)}-${cpPad(m)}-${cpPad(Math.min(rule.due_day as number, cpDaysInMonth(y, m)))}`;
  }
  return null;
}

export function cpNextPeriod(rule: CpRule, p: string): string | null {
  return cpShiftPeriod(rule, p, 1);
}

export function cpPrevPeriod(rule: CpRule, p: string): string | null {
  return cpShiftPeriod(rule, p, -1);
}

function cpShiftPeriod(rule: CpRule, p: string, delta: number): string | null {
  if (rule.due_kind === 'monthly') {
    const [y, m] = p.split('-').map(Number);
    const idx = y * 12 + (m - 1) + delta;
    return `${cpPad(Math.floor(idx / 12), 4)}-${cpPad((idx % 12) + 1)}`;
  }
  if (rule.due_kind === 'yearly') return cpPad(Number(p) + delta, 4);
  return null;
}

// 包含某一天的那一期（还没看到期日是早是晚）
function cpPeriodOfDate(rule: CpRule, date: string): string {
  return rule.due_kind === 'monthly' ? date.slice(0, 7) : date.slice(0, 4);
}

// 第一期：到期日 ≥ startOn 的第一期（到期日等于开始日算这一期）
export function cpFirstPeriod(rule: CpRule, startOn: string): string | null {
  if (!cpIsDated(rule)) return null;
  const p = cpPeriodOfDate(rule, startOn);
  return (cpDueDateOf(rule, p) as string) >= startOn ? p : cpNextPeriod(rule, p);
}

// 已还到哪一期：格式跟规则对不上（每月不是 'YYYY-MM'、每年不是 'YYYY'、不是字串）当 ''（还没还过）
// （App 的 paidOf 没 export；这里 export 给 card-remind 判断「这期还了没」）
export function cpPaidOf(rule: CpRule, paidThrough: unknown): string {
  if (typeof paidThrough !== 'string') return '';
  const re = rule.due_kind === 'monthly' ? CP_PERIOD_MONTH : CP_PERIOD_YEAR;
  return re.test(paidThrough) ? paidThrough : '';
}

const CP_NONE_STATE: CpState = Object.freeze({
  status: 'none', days: null, cur: null, next: null, payTarget: null, urgent: false, dueShown: null, nextUnpaid: null,
});

// 一张卡在 today（马来西亚日期）的状态，判断顺序照设计 §6.2：
// cur＝到期日 ≤ today 的最后一期（早于第一期＝null）；next＝cur 的下一期（没有 cur＝第一期）。
// 1. cur 存在且还没还 → today／over（只标最近一期，更早没还的不另外显示，答 7A）
// 2. 已还到 next 以后 → paid（显示 next 的到期日）——两条 paid 都成立时先看这条（审核 S3）
// 3. cur 的到期日就是今天、cur 已还 → 也是 paid（到期日当天还算这一期，隔天才轮到下一期；r3）
// 4. 不然 → next 离今天 ≤ 3 天 soon、> 3 天 far
// 「这期还了」没有「我还了」（payTarget null），过了到期日、轮到下一期才再出现（r3 用户 23:4x）。
export function cpCardState(card: CpCard, today: string): CpState {
  if (!cpIsDated(card)) return { ...CP_NONE_STATE };
  const rule = card;
  const first = cpFirstPeriod(rule, card.start_on) as string;
  let cur: string | null = cpPeriodOfDate(rule, today);
  if ((cpDueDateOf(rule, cur) as string) > today) cur = cpPrevPeriod(rule, cur);
  if ((cur as string) < first) cur = null;
  const next = (cur === null ? first : cpNextPeriod(rule, cur)) as string;
  const paid = cpPaidOf(rule, card.paid_through);
  const todayN = cpDayNumber(today);

  if (cur !== null && paid < cur) {
    const due = cpDueDateOf(rule, cur) as string;
    return {
      status: due === today ? 'today' : 'over',
      days: todayN - cpDayNumber(due),
      cur, next, payTarget: cur, urgent: true, dueShown: due,
      nextUnpaid: { period: cur, due },
    };
  }
  const nextDue = cpDueDateOf(rule, next) as string;
  if (paid >= next || (cur !== null && cpDueDateOf(rule, cur) === today)) {
    const dueShown = paid >= next ? nextDue : today;
    const after = cpNextPeriod(rule, paid) as string;
    return {
      status: 'paid',
      days: cpDayNumber(dueShown) - todayN,
      cur, next, payTarget: null, urgent: false, dueShown,
      nextUnpaid: { period: after, due: cpDueDateOf(rule, after) },
    };
  }
  const days = cpDayNumber(nextDue) - todayN;
  const soon = days <= 3;
  return {
    status: soon ? 'soon' : 'far',
    days,
    cur, next, payTarget: next, urgent: soon, dueShown: nextDue,
    nextUnpaid: { period: next, due: nextDue },
  };
}

// ---- 以下四个是 App 画面用字的复本（js/cards.js typeText、cardLabel，js/ui/cards-view.js nameWith、dayText） ----

// 显示用的类型字（用户 2026-12-11）：信用卡→Credit、借记卡→Debit，其他照原字；存的 type 不变。
// 用 if 比对、不用物件查表（自己打的类型是「constructor」之类的字也照原字）
export function cpTypeText(type: string): string {
  if (type === '信用卡') return 'Credit';
  if (type === '借记卡') return 'Debit';
  return type;
}

// 名称里有整个英文字 Credit 或 Debit：不分大小写；前后不紧接英文字母或数字（「Accredit」「Credit2」不算）。
// 不用 lookbehind（同 App）：前面那个字元（或开头）放进第 1 组一起对
const CP_CARD_WORD = /(^|[^A-Za-z0-9])(credit|debit)(?![A-Za-z0-9])/i;

// 显示名：名称已经以存的类型结尾（「Public Bank 车贷」「Maybank 信用卡」）就只用名称；
// 信用卡、借记卡（显示字跟存的字不同）的名称里已经有整个字 Credit 或 Debit（「Public Bank Credit Card」；NFKC 后判断，
// 输出照用原名称）也只用名称（用户 2026-12-11，只用在这两种）；不然接上显示用的类型字（「Maybank Credit」「Maybank 房贷」）
export function cpCardLabel(card: { name: string; type: string }): string {
  if (card.name.endsWith(card.type)) return card.name;
  const shown = cpTypeText(card.type);
  if (shown !== card.type && CP_CARD_WORD.test(card.name.normalize('NFKC'))) return card.name;
  return `${card.name} ${shown}`;
}

const CP_ALNUM = /^[A-Za-z0-9]$/;

// 名称接后面的字：名称最后一个字或后面第一个字（各自 NFKC 后，所以全形英文字母、全形数字也算）
// 是英文字母或数字 [A-Za-z0-9] → 中间空一格；两边都不是（中文、括号、符号、空白、emoji）→ 不空。
// 只拿来判断，输出照用原本的名称。
export function cpNameWith(name: string, text: string): string {
  const end = [...name.normalize('NFKC')].pop() ?? '';
  const start = [...text.normalize('NFKC')][0] ?? '';
  return CP_ALNUM.test(end) || CP_ALNUM.test(start) ? `${name} ${text}` : `${name}${text}`;
}

// 'YYYY-MM-DD' → 「12 月 15 号」（月、日不补 0，不写年）
export function cpDayText(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${m} 月 ${d} 号`;
}
