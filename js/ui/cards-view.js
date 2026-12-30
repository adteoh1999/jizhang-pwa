// 卡包画面的字（纯函数，不碰 DOM）：卡包页那一叠、编辑面板、「我还了」流程都照用。
// 字照设计附录 A（含「A1 开工前补的字」）与 Task 10 简报的例子；钱包里的卡（stackView）照 2026-12-30 设计档。
// 金额格式用 money.js 的 formatRM；隐藏用的点点用首页同一个 MASK。
import { formatRM } from '../money.js';
import { kindOfType, cardLabel, typeText } from '../cards.js';
import { MASK } from './home.js';

export const srHiddenText = '已隐藏';          // 隐藏时卡号、金额的读屏
export const UNDONE_TOAST = '撤销了';
const HIDDEN_AMOUNT = `RM ${MASK}`;
const SUFFIX = { monthly: ' / 月', yearly: ' / 年' }; // 每年规则一律「/ 年」；没设到期日不加后缀
const ALNUM = /^[A-Za-z0-9]$/;

// 名称接后面的字：名称最后一个字或后面第一个字（各自 NFKC 后，所以全形英文字母、全形数字也算）
// 是英文字母或数字 [A-Za-z0-9] → 中间空一格；两边都不是（中文、括号、符号、空白、emoji）→ 不空。
// 只拿来判断，输出照用原本的名称。
export function nameWith(name, text) {
  const end = [...name.normalize('NFKC')].pop() ?? '';
  const start = [...text.normalize('NFKC')][0] ?? '';
  return ALNUM.test(end) || ALNUM.test(start) ? `${name} ${text}` : `${name}${text}`;
}

// 'YYYY-MM-DD' → 「12 月 15 号」（月、日不补 0，不写年）
export function dayText(date) {
  const [, m, d] = date.split('-').map(Number);
  return `${m} 月 ${d} 号`;
}

// 「每月 15 号」「每年 3 月 8 号」；没设到期日 → ''
export function dueRuleText(card) {
  if (card.due_kind === 'monthly') return `每月 ${card.due_day} 号`;
  if (card.due_kind === 'yearly') return `每年 ${card.due_month} 月 ${card.due_day} 号`;
  return '';
}

// cardState 的结果 → 到期状态的字
export function statusText(st) {
  switch (st.status) {
    case 'over': return `已过 ${st.days} 天`;
    case 'today': return '今天到期';
    case 'paid': return '这期还了';
    case 'soon':
    case 'far': return st.days === 1 ? '明天到期' : `还有 ${st.days} 天`;
    default: return '没设到期日';
  }
}

// 「每月 15 号 · 还有 3 天」；没设到期日只写「没设到期日」
export function dueLine(card, st) {
  const rule = dueRuleText(card);
  return rule === '' ? statusText(st) : `${rule} · ${statusText(st)}`;
}

// 卡号：「5412 **** 3456」，只填一边另一边是 ****，都没填 → ''；隐藏且有填 →「•••• **** ••••」（看不出填了哪一边）
export function numberText(card, hidden) {
  const first = card.first4 || '';
  const last = card.last4 || '';
  if (first === '' && last === '') return '';
  return hidden ? `${MASK} **** ${MASK}` : `${first || '****'} **** ${last || '****'}`;
}

// 每期金额：「RM 1,250.00 / 月」「RM 2,400.00 / 年」、没设到期日「RM 1,250.00」、没填 → ''；
// 隐藏时金额换成「RM ••••」、后缀照留
export function amountText(card, hidden) {
  const a = card.amount_minor;
  if (a === null || a === undefined) return '';
  return (hidden ? HIDDEN_AMOUNT : formatRM(a)) + (SUFFIX[card.due_kind] || '');
}

const has = (name, word) => name.normalize('NFKC').toLowerCase().includes(word.toLowerCase());

/** 另一张名字（不分大小写）和类型都一样的卡的 id：这几张类型后面要加后 4 位（同到期提醒的规则，supabase/sql/16-card-remind-last4.sql）。 */
export function twinIds(cards) {
  const key = (c) => JSON.stringify([c.name.toLowerCase(), c.type]);
  const n = new Map();
  for (const c of cards) n.set(key(c), (n.get(key(c)) ?? 0) + 1);
  return new Set(cards.filter((c) => n.get(key(c)) > 1).map((c) => c.id));
}

// 印章写哪个月的那一期：「1 月」；一年一次的「2027 年」（只记得还到哪一期，不记得哪天按的）
function stampText(period) {
  if (typeof period !== 'string') return '';
  const [year, month] = period.split('-');
  return month ? `${Number(month)} 月` : `${year} 年`;
}

/**
 * 钱包里的卡上写什么（v5.9，设计 README「一、长什么样」「五、每一种情况」）：tail＝一条时右边那句，big／amount／tag＝摊开时的，
 * line＝抽出来才看得到的最下面两行，stamp＝印章第二行。
 * first＝最急的那张；twin＝在 twinIds 里；done＝刚按了「我还了」（过期才按的，状态已经是下一期的，那一下也先写这期还了）。
 */
export function stackView(card, st, { hidden = false, first = false, twin = false, done = false } = {}) {
  const paid = done || st.status === 'paid';
  const none = !paid && st.status === 'none';
  const over = !paid && st.status === 'over';
  const near = !paid && st.urgent;
  const state = paid ? '这期还了' : statusText(st);
  const num = numberText(card, hidden);
  const rule = dueRuleText(card);
  const next = paid && st.nextUnpaid ? `下次 ${dayText(st.nextUnpaid.due)}` : ''; // 刚按完、别台把到期日改成不设：没有下次
  const typeWord = has(card.name, typeText(card.type)) ? '' : typeText(card.type);
  const type = (last) => [typeWord, twin && last].filter(Boolean).join(' ');
  const last4 = card.last4 || '';
  const amount = amountText(card, hidden);
  const [rm, per] = amount.split(' / ');
  const tag = paid ? { kind: 'paid', text: state } : over ? { kind: 'over', text: '过期了' } : near && first ? { kind: 'near', text: '最先要还' } : null;
  const days = !paid && !none && (over || st.days > 1);
  // 读屏：卡号、金额隐藏时合起来念一次「已隐藏」；同名的两张要分得出来，所以类型（和没设到期日那张的卡号）也念
  const say = (...parts) => parts.filter(Boolean).join('，');
  const secret = (...parts) => (hidden && parts.some(Boolean) ? srHiddenText : say(...parts));
  const srType = type(hidden ? '' : last4);
  const out = nameWith(card.name, '抽出来');
  return {
    name: card.name,
    type: type(last4 && (hidden ? MASK : last4)),
    tail: {
      kind: paid ? 'paid' : over ? 'over' : near ? 'near' : '',
      text: !none ? state : num === '' ? '' : hidden ? `**** ${MASK}` : last4 ? `**** ${last4}` : `${card.first4} ****`,
    },
    tag,
    paid,
    stamp: paid ? stampText(card.paid_through) : '',
    line: none ? [num && state, ''] : [[rule, paid && rm].filter(Boolean).join(' · '), num],
    big: days ? { kind: 'days', pre: over ? '已过' : '还有', main: String(st.days), post: '天' }
      : { kind: 'word', pre: '', main: next || (none && num) || state, post: '' },
    amount: [rm, per ? ` / ${per}` : ''],
    tapBack: say(`把${/^[A-Za-z0-9]/.test(card.name.normalize('NFKC')) ? ' ' : ''}${out}`, state, srType, none && secret(num)),
    tapFront: say(nameWith('打开', card.name), srType, tag?.kind === 'near' && tag.text, state, next || rule, secret(num, amount)),
  };
}

// 导航岛「卡包」分页的读屏：有快到期的卡 →「卡包，2 张快到期」
export function badgeLabel(n) {
  return n > 0 ? `卡包，${n} 张快到期` : '卡包';
}

// 「我还了」记的那笔备注：「Maybank 还款」「Public Bank 车贷还款」
export function payNote(card) {
  return nameWith(card.name, '还款');
}

// 「我还了」按钮的读屏：「Maybank 我还了」「房贷我还了」（画面上照样只写「我还了」）
export function payLabel(card) {
  return nameWith(card.name, '我还了');
}

// 只标已还的提示条：「Maybank 这期还了 ✓」；过期才按 → 给那期的到期日 →「Maybank 12 月 1 号那期还了 ✓」
export function paidToast(card, overdueDue = null) {
  return nameWith(card.name, overdueDue ? `${dayText(overdueDue)}那期还了 ✓` : '这期还了 ✓');
}

// 有记账的提示条：「记好了：账单 RM 1,250.00（Public Bank 车贷）」，括号里用显示名；
// hidden（眼睛藏金额，用户 2026-12-10）→ 金额换成「RM ••••」（同卡包隐藏金额的写法）
export function recordedToast(catName, minor, card, hidden = false) {
  return `记好了：${catName} ${hidden ? HIDDEN_AMOUNT : formatRM(minor)}（${cardLabel(card)}）`;
}

// 改回还没还的提示条：有删账目 →「改回还没还，也删掉了 账单 RM 1,250.00」（hidden → 金额换成「RM ••••」）；
// 没有 →「Maybank 改回还没还」
export function unpaidToast(card, deletedTx, catName, hidden = false) {
  if (deletedTx) return `改回还没还，也删掉了 ${catName} ${hidden ? HIDDEN_AMOUNT : formatRM(deletedTx.amount_minor)}`;
  return nameWith(card.name, '改回还没还');
}

// 没有银行 logo 的卡放什么图示：Credit、Debit＝卡、车贷＝车子、房贷＝房子、保险＝盾牌、其他（含自己打的类型）＝三个点
export function cardGlyph(card) {
  if (kindOfType(card.type) !== 'other') return 'card';
  return { 车贷: 'car', 房贷: 'house', 保险: 'shield' }[card.type] ?? 'other';
}
