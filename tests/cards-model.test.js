// 卡片模型（js/cards.js）：类型、挡完整卡号、栏位检查、「我还了」那笔账目的固定 id、显示名
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  TYPE_PRESETS, kindOfType, CARD_NAME_MAX, CARD_TYPE_MAX, CARD_NOTE_MAX,
  looksLikeCardNumber, buildCard, paymentTxId, cardLabel, typeText,
} from '../js/cards.js';
import { ValidationError } from '../js/model.js';
import { MAX_MINOR } from '../js/money.js';

const now = new Date('2026-12-05T09:00:00.000Z');
const TODAY = '2026-12-05';
const deps = { now, uuid: () => 'new-id', today: TODAY };
const noNewId = { now, uuid: () => { throw new Error('编辑时不该产生新 id'); }, today: TODAY };
const fieldOf = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof ValidationError, String(e)); return e.field; } return null; };
const base = {
  name: ' Maybank ', type: '信用卡', first4: '5412', last4: '3456',
  dueKind: 'monthly', dueMonth: null, dueDay: 15, amountMinor: 125000,
  categoryId: 'bills', note: ' 自动扣款 ',
};
const build = (patch) => buildCard({ ...base, ...patch }, null, deps);
const errOf = (patch) => fieldOf(() => build(patch));

const BLOCK = ['4111 1111 1111 1111', '4111-1111-1111-1111', '4111\u20131111\u20131111\u20131111', '卡号4111111111111111到期',
  '４１１１１１１１１１１１１１１１', '378282246310005', '6212345678901234', '6212 3456 7890 1232'];
const PASS = ['0123456789', '01234567890', '900101145678', '4111111111111112', '5412345678901234', '1234567890123',
  '41111111111111110000', 'RM 1,250.00', '车贷户口 1234567890123', ''];

test('TYPE_PRESETS 冻结、上限常数、kindOfType（信用卡→credit、借记卡→debit、其他一律 other）', () => {
  assert.deepEqual([...TYPE_PRESETS], ['信用卡', '借记卡', '车贷', '房贷', '保险']);
  assert.ok(Object.isFrozen(TYPE_PRESETS));
  assert.equal(CARD_NAME_MAX, 30);
  assert.equal(CARD_TYPE_MAX, 12);
  assert.equal(CARD_NOTE_MAX, 200);
  assert.equal(kindOfType('信用卡'), 'credit');
  assert.equal(kindOfType('借记卡'), 'debit');
  for (const t of ['车贷', '房贷', '保险', '其他', '学费']) assert.equal(kindOfType(t), 'other', t);
});

test('looksLikeCardNumber：挡（去空格、横线与长横线、全形；13–19 位过 Luhn；62 开头不管校验）', () => {
  for (const s of BLOCK) assert.equal(looksLikeCardNumber(s), true, s);
});
test('looksLikeCardNumber：不挡', () => {
  for (const s of PASS) assert.equal(looksLikeCardNumber(s), false, s);
});
test('护栏：样本本身没被编辑工具改写（全形数字仍是全形、长横线仍是 U+2013）', () => {
  assert.ok(BLOCK.some((s) => /^[０-９]{16}$/.test(s)), '全形样本不见了');
  assert.ok(BLOCK.some((s) => s.split(String.fromCodePoint(0x2013)).length === 4), '长横线样本不见了');
});
test('looksLikeCardNumber：各种横线（U+2010–2015、U+2212、U+FF0D）与全形空格、不换行空格都当分隔去掉', () => {
  for (const cp of [0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212, 0xFF0D, 0x3000, 0x00A0]) {
    const sep = String.fromCodePoint(cp);
    assert.equal(looksLikeCardNumber(['4111', '1111', '1111', '1111'].join(sep)), true, cp.toString(16));
    assert.equal(looksLikeCardNumber(['4111', '1111', '1111', '1112'].join(sep)), false, cp.toString(16));
  }
});

test('paymentTxId：卡 id 的随机部分＋期代号，固定、小写、版本 8', () => {
  const C = 'a1b2c3d4-e5f6-4a7b-9c8d-0e1f2a3b4c5d';
  assert.equal(paymentTxId(C, '2026-12'), 'a1b2c3d4-e5f6-8a7b-8c8d-000000202612');
  assert.equal(paymentTxId(C, '2027-01'), 'a1b2c3d4-e5f6-8a7b-8c8d-000000202701');
  assert.equal(paymentTxId(C, '2026'), 'a1b2c3d4-e5f6-8a7b-8c8d-000000202600');
  assert.equal(paymentTxId(C.toUpperCase(), '2026-12'), 'a1b2c3d4-e5f6-8a7b-8c8d-000000202612');
  assert.throws(() => paymentTxId('not-a-uuid', '2026-12')); assert.throws(() => paymentTxId(C, '2026-13'));
});
test('paymentTxId：形状是小写 uuid、版本位与变体位都是 8；不同卡同一期不同；坏卡 id、坏期代号丢错', () => {
  const C = 'a1b2c3d4-e5f6-4a7b-9c8d-0e1f2a3b4c5d';
  const D = 'f9e8d7c6-b5a4-4321-a0fe-dcba98765432';
  const shape = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;
  for (const id of [C, D]) for (const p of ['2026-12', '2026']) assert.match(paymentTxId(id, p), shape);
  assert.equal(paymentTxId(D, '2026-12'), 'f9e8d7c6-b5a4-8321-80fe-000000202612');
  assert.notEqual(paymentTxId(C, '2026-12'), paymentTxId(D, '2026-12'));
  for (const bad of [null, undefined, '', 'a1b2c3d4-e5f6-4a7b-9c8d-0e1f2a3b4c5', 'a1b2c3d4-e5f6-4a7b-9c8d-0e1f2a3b4c5dd',
    'g1b2c3d4-e5f6-4a7b-9c8d-0e1f2a3b4c5d']) assert.throws(() => paymentTxId(bad, '2026-12'), String(bad));
  for (const bad of ['2026-00', '2026-1', '202612', '26-12', '2026-12-01', '', null, undefined]) {
    assert.throws(() => paymentTxId(C, bad), String(bad));
  }
});

test('buildCard 新增：trim、kind 跟着类型、start_on＝today、paid_through 空、信用卡 recordExpense 没给＝false、其他＝true、分类没给＝bills', () => {
  assert.deepEqual(build({}), {
    id: 'new-id', kind: 'credit', type: '信用卡', name: 'Maybank', first4: '5412', last4: '3456',
    due_kind: 'monthly', due_month: null, due_day: 15, amount_minor: 125000, record_expense: false,
    category_id: 'bills', note: '自动扣款', paid_through: '', start_on: TODAY, sort: 0,
    updated_at: now.toISOString(), deleted: false, dirty: 1,
  });
  assert.equal(build({ id: 'given-id' }).id, 'given-id');
  const debit = build({ type: '借记卡' });
  assert.equal(debit.kind, 'debit');
  assert.equal(debit.record_expense, true);
  for (const t of ['车贷', '房贷', '保险']) {
    const r = build({ type: t });
    assert.equal(r.kind, 'other', t);
    assert.equal(r.type, t);
    assert.equal(r.record_expense, true, t);
  }
  const custom = build({ type: ' 学费 ' });
  assert.equal(custom.type, '学费');
  assert.equal(custom.kind, 'other');
  assert.equal(build({ recordExpense: true }).record_expense, true);
  assert.equal(build({ type: '车贷', recordExpense: false }).record_expense, false);
  for (const c of [undefined, null, '']) assert.equal(build({ categoryId: c }).category_id, 'bills', String(c));
  assert.equal(build({ categoryId: 'food' }).category_id, 'food');
  assert.equal(build({ categoryId: 'x'.repeat(64) }).category_id, 'x'.repeat(64));
  for (const c of ['   ', 'x'.repeat(65), 12, {}]) assert.equal(errOf({ categoryId: c }), 'category', String(c));
});

test('buildCard：名称空→name；超过 30 码点→name（emoji 算 1）；名称／备注像卡号→name-cardno／note-cardno', () => {
  for (const n of ['', '   ', undefined, null, 12]) assert.equal(errOf({ name: n }), 'name', String(n));
  assert.equal(build({ name: 'a'.repeat(30) }).name, 'a'.repeat(30));
  assert.equal(build({ name: ` ${'a'.repeat(30)} ` }).name, 'a'.repeat(30));
  assert.equal(errOf({ name: 'a'.repeat(31) }), 'name');
  const smile = String.fromCodePoint(0x1F600);
  assert.equal(build({ name: smile.repeat(30) }).name, smile.repeat(30));
  assert.equal(errOf({ name: smile.repeat(31) }), 'name');
  assert.equal(errOf({ name: 'Maybank 4111 1111 1111 1111' }), 'name-cardno');
  assert.equal(errOf({ name: '6212 3456 7890 1234' }), 'name-cardno');
  assert.equal(build({ name: '车贷 0123456789' }).name, '车贷 0123456789');
  // 备注
  for (const n of [undefined, null, '']) assert.equal(build({ note: n }).note, '', String(n));
  assert.equal(build({ note: 'x'.repeat(200) }).note, 'x'.repeat(200));
  assert.equal(build({ note: smile.repeat(200) }).note, smile.repeat(200));
  assert.equal(errOf({ note: 'x'.repeat(201) }), 'note');
  assert.equal(errOf({ note: smile.repeat(201) }), 'note');
  assert.equal(errOf({ note: '卡号4111111111111111到期' }), 'note-cardno');
  assert.equal(errOf({ note: '４１１１ １１１１ 1111 1111' }), 'note-cardno');
  assert.equal(build({ note: ' 车贷户口 1234567890123 ' }).note, '车贷户口 1234567890123');
});

test('buildCard：first4/last4 只收 "" 或 4 个半形数字；类型不是信用卡借记卡时一律存 ""', () => {
  for (const t of ['信用卡', '借记卡']) {
    const r = build({ type: t, first4: '0000', last4: '9999' });
    assert.equal(r.first4, '0000', t);
    assert.equal(r.last4, '9999', t);
    const e = build({ type: t, first4: '', last4: '' });
    assert.equal(e.first4, '', t);
    assert.equal(e.last4, '', t);
  }
  for (const bad of ['123', '12345', 'abcd', '１２３４', ' 1234', '1234 ', 1234]) {
    assert.equal(errOf({ first4: bad }), 'first4', String(bad));
    assert.equal(errOf({ last4: bad }), 'last4', String(bad));
    assert.equal(errOf({ type: '借记卡', first4: bad }), 'first4', String(bad));
  }
  for (const t of ['车贷', '房贷', '保险', '学费', '']) {
    const r = build({ type: t, first4: '1234', last4: '5678' });
    assert.equal(r.first4, '', t);
    assert.equal(r.last4, '', t);
    const odd = build({ type: t, first4: '12', last4: 'abcd' });
    assert.equal(odd.first4, '', t);
    assert.equal(odd.last4, '', t);
  }
});

test('buildCard：到期形状——none 两个都 null；monthly 1–31；yearly 月 1–12、日不超过那个月（2 月可 29、4 月 31 → due）', () => {
  const none = build({ dueKind: 'none', dueMonth: 5, dueDay: 10 });
  assert.equal(none.due_kind, 'none');
  assert.equal(none.due_month, null);
  assert.equal(none.due_day, null);
  for (const d of [1, 28, 31]) {
    const r = build({ dueKind: 'monthly', dueMonth: 3, dueDay: d });
    assert.equal(r.due_kind, 'monthly');
    assert.equal(r.due_month, null, String(d));
    assert.equal(r.due_day, d);
  }
  for (const d of [0, 32, -1, 1.5, '15', null, undefined]) assert.equal(errOf({ dueKind: 'monthly', dueDay: d }), 'due', String(d));
  for (const [m, d] of [[1, 31], [2, 29], [4, 30], [6, 30], [9, 30], [11, 30], [12, 31], [12, 1]]) {
    const r = build({ dueKind: 'yearly', dueMonth: m, dueDay: d });
    assert.equal(r.due_kind, 'yearly');
    assert.equal(r.due_month, m);
    assert.equal(r.due_day, d);
  }
  for (const [m, d] of [[2, 30], [4, 31], [6, 31], [9, 31], [11, 31], [13, 1], [0, 1], [null, 5], [6, null], ['3', 10], [3, 0], [1, 32]]) {
    assert.equal(errOf({ dueKind: 'yearly', dueMonth: m, dueDay: d }), 'due', `${m}/${d}`);
  }
  for (const k of ['weekly', '', undefined, null]) assert.equal(errOf({ dueKind: k }), 'due', String(k));
});

test('buildCard：金额 null 或 1..MAX_MINOR，其他→amount；自订类型 1–12 码点，空字串存「其他」', () => {
  assert.equal(build({ amountMinor: null }).amount_minor, null);
  assert.equal(build({ amountMinor: undefined }).amount_minor, null);
  assert.equal(build({ amountMinor: 1 }).amount_minor, 1);
  assert.equal(build({ amountMinor: MAX_MINOR }).amount_minor, MAX_MINOR);
  for (const a of [0, -1, MAX_MINOR + 1, 1.5, '100', NaN]) assert.equal(errOf({ amountMinor: a }), 'amount', String(a));
  assert.equal(build({ type: 'a'.repeat(12) }).type, 'a'.repeat(12));
  assert.equal(errOf({ type: 'a'.repeat(13) }), 'type');
  const smile = String.fromCodePoint(0x1F600);
  assert.equal(build({ type: smile.repeat(12) }).type, smile.repeat(12));
  assert.equal(errOf({ type: smile.repeat(13) }), 'type');
  for (const t of ['', '   ']) {
    const r = build({ type: t });
    assert.equal(r.type, '其他', JSON.stringify(t));
    assert.equal(r.kind, 'other');
  }
});

test('buildCard 编辑：沿用 id、start_on、paid_through；到期规则（kind/month/day 任一）改了 → start_on＝today、paid_through＝""；updated_at 用 nextUpdatedAt', () => {
  const monthly = { ...build({}), id: 'c1', start_on: '2026-01-10', paid_through: '2026-11', updated_at: '2026-12-05T09:00:00.000Z', dirty: 0 };
  // 规则不变（只改名称、金额；monthly 时给的 dueMonth 不算规则）→ 沿用
  const same = buildCard({ ...base, id: 'other-id', name: 'Maybank 白金', amountMinor: 99, dueMonth: 7 }, monthly, noNewId);
  assert.equal(same.id, 'c1');
  assert.equal(same.name, 'Maybank 白金');
  assert.equal(same.amount_minor, 99);
  assert.equal(same.start_on, '2026-01-10');
  assert.equal(same.paid_through, '2026-11');
  assert.equal(same.updated_at, '2026-12-05T09:00:00.001Z');
  assert.equal(same.deleted, false);
  assert.equal(same.dirty, 1);
  // 旧时间比现在早 → 用现在
  assert.equal(buildCard(base, { ...monthly, updated_at: '2026-12-01T00:00:00.000Z' }, noNewId).updated_at, now.toISOString());
  // 改几号、改成每年、改成不用 → 从今天重算
  for (const patch of [{ dueDay: 20 }, { dueKind: 'yearly', dueMonth: 12, dueDay: 15 }, { dueKind: 'none' }]) {
    const r = buildCard({ ...base, ...patch }, monthly, noNewId);
    assert.equal(r.id, 'c1');
    assert.equal(r.start_on, TODAY, JSON.stringify(patch));
    assert.equal(r.paid_through, '', JSON.stringify(patch));
  }
  // 每年的：只改月、只改日都算改了；都不改就沿用
  const yearlyIn = { ...base, type: '保险', dueKind: 'yearly', dueMonth: 3, dueDay: 10 };
  const yearly = { ...buildCard(yearlyIn, null, deps), id: 'c2', start_on: '2025-02-01', paid_through: '2026', updated_at: '2026-12-04T00:00:00.000Z' };
  const keep = buildCard(yearlyIn, yearly, noNewId);
  assert.equal(keep.start_on, '2025-02-01');
  assert.equal(keep.paid_through, '2026');
  for (const patch of [{ dueMonth: 4 }, { dueDay: 11 }]) {
    const r = buildCard({ ...yearlyIn, ...patch }, yearly, noNewId);
    assert.equal(r.start_on, TODAY, JSON.stringify(patch));
    assert.equal(r.paid_through, '', JSON.stringify(patch));
  }
  // 已删除的旧列再存 → deleted 回 false
  assert.equal(buildCard(base, { ...monthly, deleted: true }, noNewId).deleted, false);
});

// 审核 M-5：编辑时没给 recordExpense 不能悄悄改回类型预设
test('buildCard 编辑时没给 recordExpense → 沿用旧值（信用卡旧值 true 不会被改回 false；其他类型旧值 false 不会被改回 true）；给了布林照用；新增照旧用类型预设', () => {
  const credit = { ...build({}), id: 'c1', record_expense: true, updated_at: '2026-12-05T09:00:00.000Z' };
  const loanIn = { ...base, type: '车贷' };
  const loan = { ...buildCard(loanIn, null, deps), id: 'c3', record_expense: false, updated_at: '2026-12-05T09:00:00.000Z' };
  // 没给（没有这个键、或 undefined）→ 沿用旧值
  assert.equal(buildCard(base, credit, noNewId).record_expense, true);
  assert.equal(buildCard({ ...base, recordExpense: undefined }, credit, noNewId).record_expense, true);
  assert.equal(buildCard(loanIn, loan, noNewId).record_expense, false);
  assert.equal(buildCard({ ...loanIn, recordExpense: undefined }, loan, noNewId).record_expense, false);
  // 规则改了、名称改了也一样沿用（record_expense 跟到期规则无关）
  assert.equal(buildCard({ ...base, dueDay: 20, name: 'Maybank 白金' }, credit, noNewId).record_expense, true);
  // 给了布林就用给的
  assert.equal(buildCard({ ...base, recordExpense: false }, credit, noNewId).record_expense, false);
  assert.equal(buildCard({ ...loanIn, recordExpense: true }, loan, noNewId).record_expense, true);
  // 旧列的值不是布林（坏掉的旧资料）→ 用类型预设，不存 undefined（服务器栏位 not null）
  const { record_expense: _drop, ...noFlag } = credit;
  assert.equal(buildCard(base, noFlag, noNewId).record_expense, false);
  assert.equal(buildCard(loanIn, { ...loan, record_expense: null }, noNewId).record_expense, true);
  // 新增照旧：类型预设
  assert.equal(build({}).record_expense, false);
  assert.equal(buildCard(loanIn, null, deps).record_expense, true);
});

// 审核 M-6 附带：规则没变时沿用旧的 paid_through，旧列缺这栏不能存 undefined
test("buildCard 编辑时旧列缺 paid_through（规则没变）→ 存成 ''（null 也一样）", () => {
  const { paid_through: _drop, ...old } = { ...build({}), id: 'c1', start_on: '2026-01-10', updated_at: '2026-12-05T09:00:00.000Z' };
  const r = buildCard(base, old, noNewId);
  assert.equal(r.paid_through, '');
  assert.equal(r.start_on, '2026-01-10'); // 规则没变：其他照旧
  assert.equal(buildCard(base, { ...old, paid_through: null }, noNewId).paid_through, '');
  // 有值照旧沿用
  assert.equal(buildCard(base, { ...old, paid_through: '2026-11' }, noNewId).paid_through, '2026-11');
});

test('cardLabel：「Maybank／信用卡」→「Maybank Credit」（用户 2026-12-11）；「Public Bank 车贷／车贷」→「Public Bank 车贷」', () => {
  assert.equal(cardLabel({ name: 'Maybank', type: '信用卡' }), 'Maybank Credit');
  assert.equal(cardLabel({ name: 'Public Bank 车贷', type: '车贷' }), 'Public Bank 车贷');
  assert.equal(cardLabel({ name: '孩子学费', type: '其他' }), '孩子学费 其他');
});

test('typeText：信用卡→Credit、借记卡→Debit，其他照原字（用户 2026-12-11；只管显示）', () => {
  assert.equal(typeText('信用卡'), 'Credit');
  assert.equal(typeText('借记卡'), 'Debit');
  for (const t of ['车贷', '房贷', '保险', '其他', 'Credit', 'iPhone', '', 'constructor', 'toString', '__proto__']) assert.equal(typeText(t), t, t);
});

test('cardLabel：信用卡、借记卡接 Credit／Debit；名称以存的类型结尾只用名称；信用卡、借记卡的名称里有整个字 Credit 或 Debit（不分大小写、NFKC）只用名称（用户 2026-12-11）', () => {
  const L = (name, type) => cardLabel({ name, type });
  assert.equal(L('Maybank', '信用卡'), 'Maybank Credit');
  assert.equal(L('RHB', '借记卡'), 'RHB Debit');
  assert.equal(L('Maybank 信用卡', '信用卡'), 'Maybank 信用卡');
  assert.equal(L('Public Bank 车贷', '车贷'), 'Public Bank 车贷');
  assert.equal(L('孩子学费', '其他'), '孩子学费 其他');
  for (const n of ['Maybank Credit', 'maybank credit', 'Public Bank Credit Card', 'Public Bank DEBIT Card', 'Credit 大众', '大众Credit卡', 'Ｃｒｅｄｉｔ 卡', 'credit', 'A-Credit']) {
    assert.equal(L(n, '信用卡'), n, n);
  }
  assert.equal(L('CIMB Debit', '借记卡'), 'CIMB Debit');
  assert.equal(L('CIMB Credit', '借记卡'), 'CIMB Credit');      // 两个字都算
  for (const n of ['Accredit', 'Credits', 'Credit2', 'Creditcard']) assert.equal(L(n, '信用卡'), `${n} Credit`, n);
  assert.equal(L('2Debit', '借记卡'), '2Debit Debit');
  assert.equal(L('Credit Union', '车贷'), 'Credit Union 车贷');   // 用户 16:3x 选 A：只用在信用卡、借记卡
  assert.equal(L('Debit', '其他'), 'Debit 其他');
  assert.equal(L('X', 'Credit'), 'X Credit');                    // 自己打的类型照原字
});

// ---- 审核修正（r3 Task 4 审核后主控裁定）：数字组之间只隔分隔符算同一串，同一串里相邻几组接起来 13–19 位都检查 ----
const ZW_SAMPLE = '4111\u200b1111\u200b1111\u200b1111';
const SHY_SAMPLE = '4111\u00ad1111\u00ad1111\u00ad1111';

test('looksLikeCardNumber（审核修正）：卡号后面接有效期、背面 3 码也挡；零宽空格、软连字符夹在中间也挡', () => {
  for (const s of ['4111 1111 1111 1111 12/28', '4111 1111 1111 1111 123', '4111111111111111 12/28', ZW_SAMPLE, SHY_SAMPLE]) {
    assert.equal(looksLikeCardNumber(s), true, JSON.stringify(s));
  }
});
test('护栏（审核修正）：13、19 位两端——13 位过 Luhn、19 位 62 开头挡；12 位、20 位单一组（62 开头）与两个 10 位电话不挡', () => {
  for (const s of ['4222222222222', '6212345678901234567']) assert.equal(looksLikeCardNumber(s), true, s);
  for (const s of ['621234567890', '62123456789012345678', '0123456789 0312345678']) assert.equal(looksLikeCardNumber(s), false, s);
});
test('looksLikeCardNumber（审核修正，实作后补）：卡号前面还隔空格接着别的数字组也挡（不只从每串第一组开始接）', () => {
  // 12＋4111…1111 接成 14、18 位都不过 Luhn（总和 28、34），要从第二组开始接 16 位才对到
  assert.equal(looksLikeCardNumber('分行 12 4111 1111 1111 1111'), true);
});
test('looksLikeCardNumber（审核修正）：软连字符 U+00AD、零宽 U+200B、U+200C、U+200D、U+2060、长音符 U+30FC 也当分隔', () => {
  for (const cp of [0x00AD, 0x200B, 0x200C, 0x200D, 0x2060, 0x30FC]) {
    const sep = String.fromCodePoint(cp);
    assert.equal(looksLikeCardNumber(['4111', '1111', '1111', '1111'].join(sep)), true, cp.toString(16));
    assert.equal(looksLikeCardNumber(['4111', '1111', '1111', '1112'].join(sep)), false, cp.toString(16));
  }
});
test('护栏：零宽空格、软连字符样本本身没被改写（各夹 3 个 U+200B／U+00AD，去掉后是 16 位）', () => {
  assert.equal(ZW_SAMPLE.split(String.fromCodePoint(0x200B)).length, 4);
  assert.equal(SHY_SAMPLE.split(String.fromCodePoint(0x00AD)).length, 4);
  assert.equal(ZW_SAMPLE.split(String.fromCodePoint(0x200B)).join(''), '4111111111111111');
  assert.equal(SHY_SAMPLE.split(String.fromCodePoint(0x00AD)).join(''), '4111111111111111');
});

// ---- A0 补做 2c（用户 2026-12-06 Q3）：年月日写法、马来西亚身份证号（6-2-4）先跳过，不接成卡号；半形「.」也当分隔符 ----
const FW_DOT = String.fromCodePoint(0xFF0E); // 全形句点，NFKC 后是半形「.」
// 能存：looksLikeCardNumber 回 false，buildCard 存进备注也成功（照原样）
function assertSaves(s) {
  assert.equal(looksLikeCardNumber(s), false, JSON.stringify(s));
  assert.equal(build({ note: s }).note, s);
}

test('looksLikeCardNumber（A0 补做 2c）：保期年月日写法跳过、能存——2026-12-05 - 2027-12-04、05/12/2026 - 04/12/2027 等五种；2026-01-05 - 2027-01-04 四种', () => {
  // 用户的保险卡保期例子（两种日期写法），再试「/」年月日、「.」日月年、「-」日月年
  for (const s of ['2026-12-05 - 2027-12-04', '05/12/2026 - 04/12/2027', '2026/12/05 - 2027/12/04', '05.12.2026 - 04.12.2027', '05-12-2026 - 04-12-2027']) {
    assertSaves(s);
  }
  // 上面几组就算日期没跳过也接不出要挡的号码（变异看不出来），另加一组：没有日期规则时会接成 16 位、通过 Luhn
  // （年月日 2026010520270104、日月年 0501202604012027）。「/」不是分隔符、本来就接不起来，不另放
  for (const s of ['2026-01-05 - 2027-01-04', '2026.01.05 - 2027.01.04', '05-01-2026 - 04-01-2027', '05.01.2026 - 04.01.2027']) {
    assertSaves(s);
  }
  // 对照组：同样的数字只用空格隔开（不是年月日写法）→ 照挡
  assert.equal(looksLikeCardNumber('2026 01 05 2027 01 04'), true);
  assert.equal(looksLikeCardNumber('05 01 2026 04 01 2027'), true);
});

test('looksLikeCardNumber（A0 补做 2c）：手机号 012-345 6789 等四种、身份证号 900101-14-5678／900101145678、两者只隔空格或中间有字 → 照原本不挡、能存', () => {
  for (const s of ['012-345 6789', '0123456789', '+6012-345 6789', '011-1234 5678']) assertSaves(s);
  for (const s of ['900101-14-5678', '900101145678']) assertSaves(s);
  assertSaves('900101-14-5678 012-345 6789');
  assertSaves('身份证 900101-14-5678 手机 012-345 6789');
  // 上面那组就算身份证没跳过也接不出要挡的号码（变异看不出来），另加一组：没有身份证规则时，身份证后两组接上手机号
  // 14|5600|012|345|6789 会接成 16 位 1456000123456789、通过 Luhn
  assertSaves('900101-14-5600 012-345 6789');
  // 对照组：同样的数字，身份证不是「6-2-4 用 - 连接」的写法 → 照挡
  assert.equal(looksLikeCardNumber('900101 14 5600 012-345 6789'), true);
});

test('looksLikeCardNumber（A0 补做 2c）：测试卡号 4111111111111111 夹空格、「-」、半形「.」、全形「．」照挡；后面紧接 2026-12-05 或有效期 12/28 照挡；62 开头 6250 0123 4567 8901 照挡', () => {
  const dot = '4111.1111.1111.1111';
  for (const s of ['4111 1111 1111 1111', '4111-1111-1111-1111', dot, ['4111', '1111', '1111', '1111'].join(FW_DOT),
    '4111 1111 1111 1111 2026-12-05', '4111 1111 1111 1111 12/28', '6250 0123 4567 8901']) {
    assert.equal(looksLikeCardNumber(s), true, JSON.stringify(s));
  }
  assert.equal(errOf({ note: dot }), 'note-cardno');
  assert.equal(errOf({ name: `Visa ${dot}` }), 'name-cardno');
  // 「.」只是分隔符：不过校验的号码照样不挡
  assert.equal(looksLikeCardNumber('4111.1111.1111.1112'), false);
});

test('looksLikeCardNumber（A0 补做 2c）：三段分隔符不一样不算年月日（2026-12.05、05.12-2026），数字照算——接成 16 位过 Luhn 就挡', () => {
  // 2026-12.05 1234 5671 → 2026120512345671；05.12-2026 1234 5671 → 0512202612345671，都是 16 位、通过 Luhn
  assert.equal(looksLikeCardNumber('2026-12.05 1234 5671'), true);
  assert.equal(looksLikeCardNumber('05.12-2026 1234 5671'), true);
});

// ---- A0 补做修正回合 1（审核 Important 1；主控：不准用正则 lookbehind）----
test('年-月-日黏在别的数字组后面（「-」或「.」）不算日期：4111-1111-1111-2028-12-28、4111.1111.1111.2028.12.28 照挡', () => {
  // 测试卡号 4111111111112028（16 位、通过 Luhn），后面用同一个分隔符接有效期 12-28：「2028-12-28」前面是「1-」，不算日期
  assert.equal(looksLikeCardNumber('4111111111112028'), true);
  for (const s of ['4111-1111-1111-2028-12-28', '4111.1111.1111.2028.12.28']) {
    assert.equal(looksLikeCardNumber(s), true, s);
    assert.equal(errOf({ note: s }), 'note-cardno', s);
  }
  // 代价（可接受）：没空格的保期，第一个日期照样跳过；第二个黏在 05 后面不算日期，只留下 2027 12 04 共 8 位 → 不挡
  assertSaves('2026-12-05-2027-12-04');
});

// 去掉注释（块注释换成同样多的换行，行号不变；行注释前面是冒号的不算，免得吃掉网址）
const stripJsComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/(^|[^:])\/\/.*$/gm, '$1');
const lookbehindLines = (code) => stripJsComments(code).split('\n')
  .map((line, i) => (line.includes('(?<=') || line.includes('(?<!') ? i + 1 : 0)).filter((n) => n > 0);

// 较旧的 iOS Safari 不支援正则 lookbehind：载入那个档就语法错误（store.js import cards.js → 整个 App 打不开）
test('护栏：js/ 底下所有 .js 都不用正则 lookbehind（(?<= 、(?<!）', () => {
  // 先确认量法：程式里的 lookbehind 抓得到，注释里的不算，命名捕获组「(?<名字>」不算
  assert.deepEqual(lookbehindLines('const a = /(?<!x)y/;\nconst b = /(?<=x)y/;'), [1, 2]);
  assert.deepEqual(lookbehindLines('// (?<!x)\n/* (?<=x)\n(?<!x) */\nconst c = /(?<year>[0-9]{4})/; // (?<!x)'), []);
  assert.deepEqual(lookbehindLines('/* 多行\n注释 */\nconst d = /(?<!x)/;'), [3]);
  const root = new URL('../js/', import.meta.url);
  const files = readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.js')).sort();
  for (const f of ['cards.js', 'store.js', 'ui/settings.js']) assert.ok(files.includes(f), `没扫到 ${f}（共 ${files.length} 个档）`);
  const bad = [];
  for (const f of files) {
    for (const n of lookbehindLines(readFileSync(new URL(f, root), 'utf8'))) bad.push(`js/${f}:${n}`);
  }
  assert.deepEqual(bad, []);
});
