// 卡包画面的字（纯函数，不碰 DOM）：卡包页、大卡、清单、编辑面板、「我还了」流程都照用。
// 字一律照设计附录 A（含「A1 开工前补的字」）与 Task 10 简报的例子；新字不在这里自己写。
// 金额格式用 money.js 的 formatRM；隐藏用的点点用首页同一个 MASK。
import { formatRM } from '../money.js';
import { kindOfType, cardLabel } from '../cards.js';
import { MASK } from './home.js';

export const srHiddenText = '已隐藏';          // 隐藏时卡号、金额的读屏
export const UNDONE_TOAST = '撤销了';
const HIDDEN_NUMBER = `${MASK} **** ${MASK}`;  // 有填卡号、隐藏时一律这样（看不出填了哪一边）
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

// 卡号：「5412 **** 3456」，只填一边另一边写 ****，都没填 → ''；隐藏且有填 → 「•••• **** ••••」
export function numberText(card, hidden) {
  const first = card.first4 || '';
  const last = card.last4 || '';
  if (first === '' && last === '') return '';
  if (hidden) return HIDDEN_NUMBER;
  return `${first || '****'} **** ${last || '****'}`;
}

// 每期金额：「RM 1,250.00 / 月」「RM 2,400.00 / 年」、没设到期日「RM 1,250.00」、没填 → ''；
// 隐藏时金额换成「RM ••••」、后缀照留
export function amountText(card, hidden) {
  const a = card.amount_minor;
  if (a === null || a === undefined) return '';
  return (hidden ? HIDDEN_AMOUNT : formatRM(a)) + (SUFFIX[card.due_kind] || '');
}

// 清单第二行：类型 ·（有金额显示金额，没有才显示卡号）；两个都没有只写类型
export function rowSubText(card, hidden) {
  const detail = amountText(card, hidden) || numberText(card, hidden);
  return detail === '' ? card.type : `${card.type} · ${detail}`;
}

// 清单第二行的读屏（Task 10 审核）：隐藏时金额／卡号那段念「已隐藏」、不念圆点（「信用卡 · 已隐藏」）；
// 不隐藏、或只有类型 → 跟画面同一句
export function rowSubSrText(card, hidden) {
  const shown = rowSubText(card, false);
  return hidden && shown !== card.type ? `${card.type} · ${srHiddenText}` : shown;
}

// 「下一笔：Maybank · 12 月 15 号」；next＝heroPick 的 { card, due }
export function nextLine(next) {
  return `下一笔：${next.card.name} · ${dayText(next.due)}`;
}

// 大卡上的字（设计 §8）：pick＝heroPick 的结果
export function heroText(pick) {
  switch (pick.mode) {
    case 'urgent': return { kicker: '最先要还', title: null, sub: null };
    case 'allPaid': return { kicker: null, title: '这期都还了 ✓', sub: nextLine(pick.next) };
    case 'quiet': return { kicker: null, title: '这几天不用还', sub: nextLine(pick.next) };
    case 'noDue': return { kicker: null, title: '没有要还的', sub: null };
    default: return { kicker: null, title: null, sub: null }; // empty：不显示大卡
  }
}

// 清单标题：大卡是某一张 →「其他 N 张」（没有其他卡 → null）；大卡不是某一张 →「共 N 张」；没有卡 → null
export function listTitle(pick) {
  if (pick.mode === 'empty') return null;
  if (pick.mode === 'urgent') return pick.rest.length > 0 ? `其他 ${pick.rest.length} 张` : null;
  return `共 ${pick.rest.length} 张`;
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

// 有记账的提示条：「记好了：账单 RM 1,250.00（Public Bank 车贷）」，括号里用显示名
export function recordedToast(catName, minor, card) {
  return `记好了：${catName} ${formatRM(minor)}（${cardLabel(card)}）`;
}

// 改回还没还的提示条：有删账目 →「改回还没还，也删掉了 账单 RM 1,250.00」；没有 →「Maybank 改回还没还」
export function unpaidToast(card, deletedTx, catName) {
  if (deletedTx) return `改回还没还，也删掉了 ${catName} ${formatRM(deletedTx.amount_minor)}`;
  return nameWith(card.name, '改回还没还');
}

// 清单列的圆形图示：信用卡、借记卡＝card（各自的底色）；车贷＝transport、房贷＝house（loan 底色）；
// 保险＝shield、其他（含自己打的类型）＝other（plain 底色）
export function rowIcon(card) {
  const kind = kindOfType(card.type);
  if (kind === 'credit' || kind === 'debit') return { glyph: 'card', tone: kind };
  if (card.type === '车贷') return { glyph: 'transport', tone: 'loan' };
  if (card.type === '房贷') return { glyph: 'house', tone: 'loan' };
  if (card.type === '保险') return { glyph: 'shield', tone: 'plain' };
  return { glyph: 'other', tone: 'plain' };
}
