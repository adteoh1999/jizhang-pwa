// 卡片模型（卡包）：类型、栏位检查、挡完整卡号、「我还了」那笔账目的固定 id、显示名（纯函数，不碰时间与储存）
import { MAX_MINOR } from './money.js';
import { nextUpdatedAt, ValidationError } from './model.js';

export const TYPE_PRESETS = Object.freeze(['信用卡', '借记卡', '车贷', '房贷', '保险']);
// 字数一律用码点数（跟服务器 char_length 一样，emoji 算 1）
export const CARD_NAME_MAX = 30;
export const CARD_TYPE_MAX = 12;
export const CARD_NOTE_MAX = 200;
const CATEGORY_ID_MAX = 64;
const OTHER_TYPE = '其他';
const DEFAULT_CATEGORY = 'bills';
// 每年的到期日：各月最多几号（2 月可以填 29，平年由期的计算算月底）
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const FOUR_DIGITS = /^[0-9]{4}$/;
// 一串数字：数字组之间只隔着 1 个以上分隔符的算同一串。分隔符＝空白、半形 -、半形句点 .（全形句点 NFKC 后也是；
// 中文句号「。」不算）、全形横线 U+FF0D、
// U+2010 到 U+2015 各种长短横线、减号 U+2212（iOS 会把 -- 自动换成长横线）、软连字符 U+00AD、
// 零宽 U+200B 到 U+200D、U+2060、长音符 U+30FC（复制贴上时常夹带这些看不见、或长得像横线的字）
const DIGIT_SERIES = /[0-9]+(?:[\s\-.\uFF0D\u2010-\u2015\u2212\u00AD\u200B-\u200D\u2060\u30FC]+[0-9]+)*/g;
// 找数字串之前先跳过（整个换成 #：切断数字串、也不算进去；用户 2026-12-06）：
// 年月日写法——年-月-日、日-月-年（4 位年 19xx／20xx，月 1–12、日 1–31 可补 0），三段用同一个 -、/ 或 .；
// 马来西亚身份证号——6 位-2 位-4 位（用 - 连接）。前后都不能紧接数字，免得从更长的数字中间切出来；
// 年-月-日前面也不能是「数字＋- 或 .」：黏在别的数字组后面的不算日期（卡号接有效期 4111-1111-1111-2028-12-28；审核 I-1）。
// 不用 lookbehind（较旧的 iOS Safari 不支援，载入就语法错误）：第 1 组连前面的字元（或开头）一起对到，换成 '$1#' 放回去
const DATE_YMD = /(^|[^0-9.\-]|(?:^|[^0-9])[.\-])(?:19|20)[0-9]{2}([-/.])(?:0?[1-9]|1[0-2])\2(?:0?[1-9]|[12][0-9]|3[01])(?![0-9])/g;
const DATE_DMY = /(^|[^0-9])(?:0?[1-9]|[12][0-9]|3[01])([-/.])(?:0?[1-9]|1[0-2])\2(?:19|20)[0-9]{2}(?![0-9])/g;
const MY_IC = /(^|[^0-9])[0-9]{6}-[0-9]{2}-[0-9]{4}(?![0-9])/g;
const PERIOD_MONTH = /^([0-9]{4})-(0[1-9]|1[0-2])$/;
const PERIOD_YEAR = /^[0-9]{4}$/;

const codePoints = (s) => [...s].length;

export function kindOfType(type) {
  if (type === '信用卡') return 'credit';
  if (type === '借记卡') return 'debit';
  return 'other';
}

// 显示用的类型字（用户 2026-12-11）：信用卡→Credit、借记卡→Debit，其他照原字；存的 type 不变。
// 用 if 比对、不用物件查表（自己打的类型是「constructor」之类的字也照原字）
export function typeText(type) {
  if (type === '信用卡') return 'Credit';
  if (type === '借记卡') return 'Debit';
  return type;
}

function luhnOk(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

const cardLike = (digits) => digits.startsWith('62') || luhnOk(digits);

// 像完整卡号：全形转半形、先跳过年月日写法与身份证号之后，同一串里任何相邻几组数字接起来（含只有一组、含整串）
// 是 13 到 19 位，而且 62 开头或通过 Luhn 校验。卡号后面紧接有效期、背面 3 码（「4111 1111 1111 1111 12/28」）
// 或日期也挡得到；保期「2026-12-05 - 2027-12-04」、身份证号紧接手机号不会接成卡号；单一组不拆开（20 位以上的一整组不挡）。
export function looksLikeCardNumber(text) {
  if (typeof text !== 'string' || text === '') return false;
  const cleaned = text.normalize('NFKC').replace(DATE_YMD, '$1#').replace(DATE_DMY, '$1#').replace(MY_IC, '$1#');
  for (const series of cleaned.match(DIGIT_SERIES) || []) {
    const groups = series.match(/[0-9]+/g);
    for (let i = 0; i < groups.length; i += 1) {
      let joined = '';
      for (let j = i; j < groups.length; j += 1) {
        joined += groups[j];
        if (joined.length > 19) break; // 再接下去只会更长
        if (joined.length >= 13 && cardLike(joined)) return true;
      }
    }
  }
  return false;
}

// 卡号前 4／后 4：没填＝空字串，有填就要刚好 4 个半形数字
function fourDigits(value, field) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || !FOUR_DIGITS.test(value)) throw new ValidationError(field);
  return value;
}

function dueOf(kind, month, day) {
  if (kind === 'none') return { due_kind: 'none', due_month: null, due_day: null };
  if (kind === 'monthly') {
    if (!Number.isInteger(day) || day < 1 || day > 31) throw new ValidationError('due');
    return { due_kind: 'monthly', due_month: null, due_day: day };
  }
  if (kind === 'yearly') {
    if (!Number.isInteger(month) || month < 1 || month > 12) throw new ValidationError('due');
    if (!Number.isInteger(day) || day < 1 || day > MONTH_DAYS[month - 1]) throw new ValidationError('due');
    return { due_kind: 'yearly', due_month: month, due_day: day };
  }
  throw new ValidationError('due');
}

function categoryOf(id) {
  if (id === undefined || id === null || id === '') return DEFAULT_CATEGORY;
  if (typeof id !== 'string') throw new ValidationError('category');
  const v = id.trim();
  const n = codePoints(v);
  if (n < 1 || n > CATEGORY_ID_MAX) throw new ValidationError('category');
  return v;
}

const newId = (id, uuid) => (typeof id === 'string' && id !== '' ? id : uuid());

// 检查顺序照编辑面板由上到下：名称、类型、卡号前后 4、到期、金额、分类、备注
export function buildCard(input, existing, { now, uuid, today }) {
  if (typeof input.name !== 'string') throw new ValidationError('name');
  const name = input.name.trim();
  if (name === '' || codePoints(name) > CARD_NAME_MAX) throw new ValidationError('name');
  if (looksLikeCardNumber(name)) throw new ValidationError('name-cardno');

  if (typeof input.type !== 'string') throw new ValidationError('type');
  const type = input.type.trim() || OTHER_TYPE;
  if (codePoints(type) > CARD_TYPE_MAX) throw new ValidationError('type');
  const kind = kindOfType(type);

  // 只有信用卡、借记卡才有卡号前后 4；其他类型不管填了什么一律存空字串
  const hasNumbers = kind === 'credit' || kind === 'debit';
  const first4 = hasNumbers ? fourDigits(input.first4, 'first4') : '';
  const last4 = hasNumbers ? fourDigits(input.last4, 'last4') : '';

  const due = dueOf(input.dueKind, input.dueMonth, input.dueDay);

  const a = input.amountMinor;
  if (a !== undefined && a !== null && (!Number.isInteger(a) || a < 1 || a > MAX_MINOR)) throw new ValidationError('amount');

  // 给了布林就用给的。没给：编辑沿用旧值（不悄悄改掉用户设的开关，审核 M-5；旧值不是布林才用预设）；
  // 新增用预设——信用卡预设关（刷卡时多半已经记过，免得重复算钱），其他预设开
  const recordExpense = typeof input.recordExpense === 'boolean' ? input.recordExpense
    : existing && typeof existing.record_expense === 'boolean' ? existing.record_expense
      : kind !== 'credit';
  const categoryId = categoryOf(input.categoryId);

  const note = input.note === undefined || input.note === null ? '' : String(input.note).trim();
  if (codePoints(note) > CARD_NOTE_MAX) throw new ValidationError('note');
  if (looksLikeCardNumber(note)) throw new ValidationError('note-cardno');

  // 新增、或到期规则（几月几号、每月每年）改了 → 从今天重新算期，旧的「已还到」作废
  const ruleChanged = !existing
    || existing.due_kind !== due.due_kind
    || (existing.due_month ?? null) !== due.due_month
    || (existing.due_day ?? null) !== due.due_day;

  return {
    id: existing ? existing.id : newId(input.id, uuid),
    kind,
    type,
    name,
    first4,
    last4,
    due_kind: due.due_kind,
    due_month: due.due_month,
    due_day: due.due_day,
    amount_minor: a === undefined || a === null ? null : a,
    record_expense: recordExpense,
    category_id: categoryId,
    note,
    paid_through: ruleChanged ? '' : (existing.paid_through ?? ''), // 旧列缺这栏 → ''（不存 undefined）
    start_on: ruleChanged ? today : existing.start_on,
    sort: 0,
    updated_at: nextUpdatedAt(existing?.updated_at, now),
    deleted: false,
    dirty: 1,
  };
}

// 卡片的到期规则（四个栏位）：改了就从今天重新算期（上面 buildCard 的 ruleChanged），旧的「已还到」、按下当时算的期都对不上。
// store.js（撤销「我还了」「改回还没还」前核对规则没变）与卡包页（「过期才按」的集合：规则变了就拿掉）共用这一份（Task 18b）
export const RULE_FIELDS = Object.freeze(['due_kind', 'due_month', 'due_day', 'start_on']);
export function ruleOf(card) {
  return Object.freeze(Object.fromEntries(RULE_FIELDS.map((k) => [k, card[k] ?? null])));
}
export function sameRule(card, rule) {
  return RULE_FIELDS.every((k) => (card[k] ?? null) === rule[k]);
}

// 「我还了」记的那笔账目 id：卡 id 的随机部分（跳过它自己的版本位、变体位，共 18 个十六进制）＋期代号。
// 版本位写 8（App 自己产生的 id 都是 v4，永远撞不到）；同一张卡不同期一定不同；同一期不管按几次都是同一个 id。
export function paymentTxId(cardId, period) {
  const c = typeof cardId === 'string' ? cardId.replace(/-/g, '').toLowerCase() : '';
  if (!/^[0-9a-f]{32}$/.test(c)) throw new Error('paymentTxId: card id 不是 uuid');
  const p = typeof period === 'string' ? period : '';
  const m = PERIOD_MONTH.exec(p);
  let digits;
  if (m) digits = m[1] + m[2];
  else if (PERIOD_YEAR.test(p)) digits = `${p}00`;
  else throw new Error('paymentTxId: 期代号不对');
  const r = c.slice(0, 12) + c.slice(13, 16) + c.slice(17, 20);
  const h = `${r.slice(0, 12)}8${r.slice(12, 15)}8${r.slice(15, 18)}000000${digits}`;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// 名称里有整个英文字 Credit 或 Debit：不分大小写；前后不紧接英文字母或数字（「Accredit」「Credit2」不算）。
// 不用 lookbehind（较旧的 iOS Safari 不支援）：前面那个字元（或开头）放进第 1 组一起对
const CARD_WORD = /(^|[^A-Za-z0-9])(credit|debit)(?![A-Za-z0-9])/i;

// 显示名：名称已经以存的类型结尾（「Public Bank 车贷」「Maybank 信用卡」）就只用名称；
// 信用卡、借记卡（显示字跟存的字不同）的名称里已经有整个字 Credit 或 Debit（「Public Bank Credit Card」；NFKC 后判断，
// 输出照用原名称）也只用名称（用户 2026-12-11，只用在这两种）；不然接上显示用的类型字（「Maybank Credit」「Maybank 房贷」）
export function cardLabel(card) {
  if (card.name.endsWith(card.type)) return card.name;
  const shown = typeText(card.type);
  if (shown !== card.type && CARD_WORD.test(card.name.normalize('NFKC'))) return card.name;
  return `${card.name} ${shown}`;
}
