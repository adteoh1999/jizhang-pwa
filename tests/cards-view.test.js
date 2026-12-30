// 卡包画面的字（js/ui/cards-view.js，纯函数）：期待值一律照设计附录 A 原句与 Task 10 简报的例子。
// 卡片用 buildCard 做（栏位跟真的一样），状态用 cardState 算（介面跟真的一样）。
// 隐藏用的点点一律从 home.js 取 MASK，不在这里写特殊字元。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as V from '../js/ui/cards-view.js';
import { buildCard } from '../js/cards.js';
import { cardState } from '../js/card-periods.js';
import { MASK } from '../js/ui/home.js';

let seq = 0;
const deps = {
  now: new Date('2026-12-01T04:00:00.000Z'),
  uuid: () => { seq += 1; return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`; },
  today: '2026-12-01', // start_on 一律 2026-12-01
};
const mk = (patch) => buildCard({ name: 'Maybank', type: '信用卡', dueKind: 'monthly', dueDay: 15, ...patch }, null, deps);
const none = (patch) => mk({ dueKind: 'none', dueDay: undefined, ...patch });
const HID = `${MASK} **** ${MASK}`; // 附录 A：卡号「•••• **** ••••」

test('dueRuleText：每月 15 号、每年 3 月 8 号、没设到期日回空字串', () => {
  assert.equal(V.dueRuleText(mk({ dueDay: 15 })), '每月 15 号');
  assert.equal(V.dueRuleText(mk({ dueDay: 1 })), '每月 1 号');
  assert.equal(V.dueRuleText(mk({ dueKind: 'yearly', dueMonth: 3, dueDay: 8 })), '每年 3 月 8 号');
  assert.equal(V.dueRuleText(none()), '');
});

test('statusText：还有 N 天／明天到期／今天到期／已过 N 天／这期还了／没设到期日', () => {
  const c = mk({ dueDay: 15 });
  const at = (card, today, status) => {
    const st = cardState(card, today);
    assert.equal(st.status, status, `${today} 应该是 ${status}`);
    return V.statusText(st);
  };
  assert.equal(at(c, '2026-12-05', 'far'), '还有 10 天');
  assert.equal(at(c, '2026-12-12', 'soon'), '还有 3 天');
  assert.equal(at(c, '2026-12-14', 'soon'), '明天到期');
  assert.equal(at(c, '2026-12-15', 'today'), '今天到期');
  assert.equal(at(c, '2026-12-17', 'over'), '已过 2 天');
  assert.equal(at({ ...c, paid_through: '2026-12' }, '2026-12-05', 'paid'), '这期还了');
  assert.equal(at({ ...c, paid_through: '2026-12' }, '2026-12-15', 'paid'), '这期还了'); // 到期日当天已还（r3）
  assert.equal(at(none(), '2026-12-05', 'none'), '没设到期日');
});

test('dueLine：「每月 15 号 · 还有 3 天」、每年同样写法；没设到期日只写「没设到期日」', () => {
  const c = mk({ dueDay: 15 });
  assert.equal(V.dueLine(c, cardState(c, '2026-12-12')), '每月 15 号 · 还有 3 天');
  assert.equal(V.dueLine(c, cardState(c, '2026-12-14')), '每月 15 号 · 明天到期');
  assert.equal(V.dueLine(c, cardState(c, '2026-12-15')), '每月 15 号 · 今天到期');
  assert.equal(V.dueLine(c, cardState(c, '2026-12-17')), '每月 15 号 · 已过 2 天');
  const p = { ...c, paid_through: '2026-12' };
  assert.equal(V.dueLine(p, cardState(p, '2026-12-05')), '每月 15 号 · 这期还了');
  const y = mk({ dueKind: 'yearly', dueMonth: 3, dueDay: 8 }); // 第一期 2027（2027-03-08）
  assert.equal(V.dueLine(y, cardState(y, '2027-03-10')), '每年 3 月 8 号 · 已过 2 天');
  assert.equal(V.dueLine(y, cardState(y, '2027-03-05')), '每年 3 月 8 号 · 还有 3 天');
  const n = none();
  assert.equal(V.dueLine(n, cardState(n, '2026-12-05')), '没设到期日');
});

test('numberText：前后都填、只填一边、都没填；隐藏时有填一律「•••• **** ••••」、没有任何数字', () => {
  const both = mk({ first4: '5412', last4: '3456' });
  const first = mk({ first4: '5412' });
  const last = mk({ last4: '3456' });
  const neither = mk({});
  assert.equal(V.numberText(both, false), '5412 **** 3456');
  assert.equal(V.numberText(first, false), '5412 **** ****');
  assert.equal(V.numberText(last, false), '**** **** 3456');
  assert.equal(V.numberText(neither, false), '');
  assert.equal(V.numberText(mk({ type: '借记卡', first4: '1234', last4: '9876' }), false), '1234 **** 9876');
  assert.equal(V.numberText(mk({ type: '车贷', first4: '5412', last4: '3456' }), false), ''); // 不是卡，buildCard 存空字串
  for (const c of [both, first, last]) {
    const out = V.numberText(c, true);
    assert.equal(out, HID);
    assert.doesNotMatch(out, /[0-9]/);
  }
  assert.equal(V.numberText(neither, true), '');
});

test('amountText：每月「/ 月」、每年一律「/ 年」、没设到期日不加后缀、没填金额回空；隐藏时金额换 RM ••••、后缀照留', () => {
  const m = mk({ type: '车贷', amountMinor: 125000 });
  const y = mk({ type: '保险', dueKind: 'yearly', dueMonth: 3, dueDay: 8, amountMinor: 240000 });
  const n = none({ type: '车贷', amountMinor: 125000 });
  const blank = mk({ type: '车贷' });
  assert.equal(V.amountText(m, false), 'RM 1,250.00 / 月');
  assert.equal(V.amountText(y, false), 'RM 2,400.00 / 年');
  assert.equal(V.amountText(n, false), 'RM 1,250.00');
  assert.equal(V.amountText(blank, false), '');
  assert.equal(V.amountText(m, true), `RM ${MASK} / 月`);
  assert.equal(V.amountText(y, true), `RM ${MASK} / 年`);
  assert.equal(V.amountText(n, true), `RM ${MASK}`);
  assert.equal(V.amountText(blank, true), '');
  for (const c of [m, y, n]) assert.doesNotMatch(V.amountText(c, true), /[0-9]/);
});

test('dayText：「12 月 15 号」，月日不补 0、不写年', () => {
  assert.equal(V.dayText('2026-12-15'), '12 月 15 号');
  assert.equal(V.dayText('2027-01-05'), '1 月 5 号');
});

// ---------------- 钱包里的卡上写什么（v5.9，设计 README「卡面跟 v5.7 不同的」「每一种情况」）；今天一律写在每条里 ----------------
const at = (card, today, opts) => V.stackView(card, cardState(card, today), opts);
const NUM = { first4: '5412', last4: '3348' };

test('stackView 还很久：后面「还有 12 天」；摊开大字「还有 12 天」＋右边金额；抽出来才看到「每月 15 号」＋卡号；没有小牌、没有印章', () => {
  const c = mk({ ...NUM, amountMinor: 124060 });
  const v = at(c, '2026-12-03', { first: true });
  assert.deepEqual([v.name, v.type], ['Maybank', 'Credit']);
  assert.deepEqual(v.tail, { kind: '', text: '还有 12 天' });
  assert.deepEqual(v.line, ['每月 15 号', '5412 **** 3348']);
  assert.deepEqual(v.big, { kind: 'days', pre: '还有', main: '12', post: '天' });
  assert.deepEqual(v.amount, ['RM 1,240.60', ' / 月']);
  assert.equal(v.tag, null, '不急的，就算排第一也没有「最先要还」');
  assert.deepEqual([v.paid, v.stamp], [false, '']);
  assert.deepEqual(at(mk({ type: '保险', dueKind: 'yearly', dueMonth: 3, dueDay: 8, amountMinor: 240000 }), '2026-12-03').amount, ['RM 2,400.00', ' / 年']);
  assert.deepEqual(at(mk({}), '2026-12-03').amount, ['', '']);
  assert.deepEqual(at(mk({}), '2026-12-03').line, ['每月 15 号', '']);
});

test('stackView 3 天内、明天、今天：后面是小白牌；最急的那张才有「最先要还」；明天、今天是一句字，不是数字', () => {
  const c = mk({});
  const soon = at(c, '2026-12-12', { first: true });
  assert.deepEqual(soon.tail, { kind: 'near', text: '还有 3 天' });
  assert.deepEqual(soon.big, { kind: 'days', pre: '还有', main: '3', post: '天' });
  assert.deepEqual(soon.tag, { kind: 'near', text: '最先要还' });
  assert.equal(at(c, '2026-12-12').tag, null);
  const tomorrow = at(c, '2026-12-14');
  assert.deepEqual(tomorrow.tail, { kind: 'near', text: '明天到期' });
  assert.deepEqual(tomorrow.big, { kind: 'word', pre: '', main: '明天到期', post: '' });
  const today = at(c, '2026-12-15', { first: true });
  assert.deepEqual(today.tail, { kind: 'near', text: '今天到期' });
  assert.deepEqual(today.big, { kind: 'word', pre: '', main: '今天到期', post: '' });
  assert.deepEqual(today.tag, { kind: 'near', text: '最先要还' });
});

test('stackView 过期：红字小白牌「已过 2 天」、摊开「过期了」（不是最急的那张也有）；过了 1 天也是数字', () => {
  const c = mk({});
  const v = at(c, '2026-12-17');
  assert.deepEqual(v.tail, { kind: 'over', text: '已过 2 天' });
  assert.deepEqual(v.big, { kind: 'days', pre: '已过', main: '2', post: '天' });
  assert.deepEqual(v.tag, { kind: 'over', text: '过期了' });
  assert.deepEqual(v.line, ['每月 15 号', '']);
  assert.deepEqual(at(c, '2026-12-16', { first: true }).big, { kind: 'days', pre: '已过', main: '1', post: '天' });
  assert.deepEqual(at(c, '2026-12-16', { first: true }).tag, { kind: 'over', text: '过期了' });
});

test('stackView 还了：大字「下次 1 月 15 号」、小牌「这期还了」（勾由画面画）、金额搬到最下面那行、印章写哪个月；过期才按的（状态已经是下一期）在那一下也这样写', () => {
  const paid = { ...mk({ ...NUM, amountMinor: 124060 }), paid_through: '2026-12' };
  const v = at(paid, '2026-12-14', { first: true });
  assert.deepEqual(v.tail, { kind: 'paid', text: '这期还了' });
  assert.deepEqual(v.tag, { kind: 'paid', text: '这期还了' });
  assert.deepEqual(v.line, ['每月 15 号 · RM 1,240.60', '5412 **** 3348']);
  assert.deepEqual(v.big, { kind: 'word', pre: '', main: '下次 1 月 15 号', post: '' });
  assert.deepEqual([v.paid, v.stamp], [true, '12 月']);
  assert.deepEqual(v.amount, ['RM 1,240.60', ' / 月'], '字照样给：画面要让它淡掉，不是突然不见');
  // 11 月 15 号那期过期 → 12 月 12 号才按：状态是「还有 3 天」，那一下照样先写「这期还了」
  const late = { ...mk({}), start_on: '2026-10-01', paid_through: '2026-11' };
  assert.equal(cardState(late, '2026-12-12').status, 'soon');
  const w = at(late, '2026-12-12', { first: true, done: true });
  assert.deepEqual(w.tail, { kind: 'paid', text: '这期还了' });
  assert.deepEqual(w.line, ['每月 15 号', '']);
  assert.equal(w.big.main, '下次 12 月 15 号');
  assert.deepEqual([w.tag.text, w.stamp], ['这期还了', '11 月']);
  assert.equal(w.tapFront, '打开 Maybank，Credit，这期还了，下次 12 月 15 号');
});

test('stackView 刚按了「我还了」、别台却把到期日改成不设：照样写「这期还了」，不丢错（丢错整叠会空掉）', () => {
  const v = at({ due_kind: 'none', due_month: null, due_day: null, name: 'CIMB Bank', type: '信用卡', first4: '4364', last4: '0921', amount_minor: null, start_on: '2026-01-01', paid_through: '2026-12' }, '2026-12-29', { done: true });
  assert.deepEqual([v.tail.text, v.line, v.big, v.stamp], ['这期还了', ['', '4364 **** 0921'], { kind: 'word', pre: '', main: '这期还了', post: '' }, '12 月']);
});

test('stackView 印章：每月的写那一期的月份、一年一次的写「2027 年」；还没还的没有', () => {
  const yearly = { ...mk({ type: '保险', dueKind: 'yearly', dueMonth: 3, dueDay: 8 }), paid_through: '2027' };
  assert.equal(at(yearly, '2026-12-03').stamp, '2027 年');
  assert.equal(at({ ...mk({}), paid_through: '2027-01' }, '2026-12-29').stamp, '1 月');
  assert.equal(at({ ...mk({}), paid_through: '2026-12' }, '2027-01-10').stamp, '', '下一期开始了就没有');
});

test('stackView 没设到期日：后面写「**** 0417」、摊开大字卡号、最下面「没设到期日」；没有卡号就大字写「没设到期日」、最下面空着；只填前 4 位的写前 4 位', () => {
  const v = at(none({ name: 'GXBank', type: '借记卡', first4: '4895', last4: '0417' }), '2026-12-05');
  assert.deepEqual(v.tail, { kind: '', text: '**** 0417' });
  assert.deepEqual(v.line, ['没设到期日', '']);
  assert.deepEqual(v.big, { kind: 'word', pre: '', main: '4895 **** 0417', post: '' });
  const bare = at(none(), '2026-12-05', { first: true });
  assert.deepEqual(bare.tail, { kind: '', text: '' });
  assert.deepEqual(bare.line, ['', '']);
  assert.equal(bare.big.main, '没设到期日');
  assert.equal(bare.tag, null);
  assert.equal(at(none({ first4: '4895' }), '2026-12-05').tail.text, '4895 ****');
  assert.deepEqual(at(none({ type: '学费', amountMinor: 50000 }), '2026-12-05').amount, ['RM 500.00', '']);
});

test('stackView 眼睛关着：卡号、金额全部换成点点，天数照样看得到；整份没有卡号、金额的数字', () => {
  const c = mk({ ...NUM, amountMinor: 124060 });
  const v = at(c, '2026-12-03', { hidden: true });
  assert.equal(v.tail.text, '还有 12 天');
  assert.equal(v.line[1], HID);
  assert.deepEqual(v.amount, [`RM ${MASK}`, ' / 月']);
  assert.equal(v.tapFront, '打开 Maybank，Credit，还有 12 天，每月 15 号，已隐藏');
  const g = at(none({ name: 'GXBank', type: '借记卡', first4: '4895', last4: '0417', amountMinor: 5000 }), '2026-12-05', { hidden: true, twin: true });
  assert.equal(g.tail.text, `**** ${MASK}`);
  assert.equal(g.big.main, HID);
  const done = at({ ...c, paid_through: '2026-12' }, '2026-12-03', { hidden: true });
  assert.equal(done.line[0], `每月 15 号 · RM ${MASK}`);
  assert.equal(g.type, `Debit ${MASK}`);
  for (const x of [v, g, done]) assert.doesNotMatch(JSON.stringify(x), /5412|3348|4895|0417|1,240|50\.00/);
  // 只填一边、只有前 4 位：都看不出填了哪一边
  assert.equal(at(none({ first4: '4895' }), '2026-12-05', { hidden: true }).tail.text, `**** ${MASK}`);
});

test('stackView 类型：名字里已经有就不写（不分大小写）；两张名字、类型都一样 → 加后 4 位；没填后 4 位就不加', () => {
  const type = (patch, opts) => at(mk(patch), '2026-12-03', opts).type;
  assert.equal(type({ name: 'Myvi 车贷', type: '车贷' }), '');
  assert.equal(type({ name: '车贷 Myvi', type: '车贷' }), '');
  assert.equal(type({ name: 'maybank credit' }), '');
  assert.equal(type({ name: 'Maybank Credit' }), '');
  assert.equal(type({ name: 'Maybank', type: '借记卡' }), 'Debit');
  assert.equal(type({ name: 'Great Eastern', type: '保险' }), '保险');
  assert.equal(type({ ...NUM }, { twin: true }), 'Credit 3348');
  assert.equal(type({ name: 'Maybank Credit', ...NUM }, { twin: true }), '3348');
  assert.equal(type({}, { twin: true }), 'Credit');
});

test('stackView 读屏：没抽出来的「把 CIMB Bank 抽出来，还有 10 天，…」；抽出来的「打开 Maybank，…」；中文名字不空格；logo 不念', () => {
  const c = mk({ name: 'CIMB Bank', ...NUM, amountMinor: 68530 });
  const v = at(c, '2026-12-05', { first: true });
  assert.equal(v.tapBack, '把 CIMB Bank 抽出来，还有 10 天，Credit');
  assert.equal(v.tapFront, '打开 CIMB Bank，Credit，还有 10 天，每月 15 号，5412 **** 3348，RM 685.30 / 月');
  const house = at(mk({ name: '房贷', type: '房贷' }), '2026-12-13', { first: true });
  assert.equal(house.tapBack, '把房贷抽出来，还有 2 天');
  assert.equal(house.tapFront, '打开房贷，最先要还，还有 2 天，每月 15 号');
  assert.equal(at(none(), '2026-12-05').tapFront, '打开 Maybank，Credit，没设到期日');
  assert.equal(at(none(), '2026-12-05').tapBack, '把 Maybank 抽出来，没设到期日，Credit');
  assert.equal(at(none({ ...NUM }), '2026-12-05').tapBack, '把 Maybank 抽出来，没设到期日，Credit，5412 **** 3348');
  assert.equal(at(none({ ...NUM }), '2026-12-05', { hidden: true }).tapBack, '把 Maybank 抽出来，没设到期日，Credit，已隐藏');
});

test('twinIds：另一张名字（不分大小写）和类型都一样的；同到期提醒的规则（supabase/sql/16）', () => {
  const a = mk({ name: 'Maybank', last4: '1111' });
  const b = mk({ name: 'MAYBANK', last4: '2222' });
  const debit = mk({ name: 'Maybank', type: '借记卡' });
  const other = mk({ name: 'CIMB Bank' });
  assert.deepEqual([...V.twinIds([a, debit, b, other])].sort(), [a.id, b.id].sort());
  assert.equal(V.twinIds([a, debit, other]).size, 0);
});

test('badgeLabel：没有快到期 → 「卡包」；有 → 「卡包，2 张快到期」', () => {
  assert.equal(V.badgeLabel(0), '卡包');
  assert.equal(V.badgeLabel(2), '卡包，2 张快到期');
  assert.equal(V.badgeLabel(1), '卡包，1 张快到期');
});

test('nameWith：名称最后一个字或后面第一个字（各自 NFKC）是英文字母或数字才空一格', () => {
  assert.equal(V.nameWith('Maybank', '还款'), 'Maybank 还款');               // 英文结尾
  assert.equal(V.nameWith('信用卡2', '还款'), '信用卡2 还款');               // 数字结尾
  assert.equal(V.nameWith('房贷', '还款'), '房贷还款');                      // 中文接中文
  assert.equal(V.nameWith('房贷', '12 月 1 号那期还了 ✓'), '房贷 12 月 1 号那期还了 ✓'); // 中文接数字
  assert.equal(V.nameWith('房贷', 'ABC'), '房贷 ABC');                       // 中文接英文
  assert.equal(V.nameWith('ＣＩＭＢ', '还款'), 'ＣＩＭＢ 还款');              // 全形英文字母（NFKC 后算），名称原样不改
  assert.equal(V.nameWith('车贷１', '还款'), '车贷１ 还款');                 // 全形数字
  assert.equal(V.nameWith('房贷', '１２ 月'), '房贷 １２ 月');                // 后面第一个字是全形数字
  assert.equal(V.nameWith('车贷（旧）', '还款'), '车贷（旧）还款');            // 括号结尾不空
  assert.equal(V.nameWith('Maybank (Visa)', '还款'), 'Maybank (Visa)还款');  // 半形括号也不空
  assert.equal(V.nameWith('card_', '还款'), 'card_还款');                    // 底线是符号，不算
  assert.equal(V.nameWith('Café', '还款'), 'Café还款');                      // 只认 A–Z、a–z、0–9
  assert.equal(V.nameWith('车贷🚗', '还款'), '车贷🚗还款');                  // emoji 不算
});

test('payNote／payLabel：「Maybank 还款」「Public Bank 车贷还款」；「Maybank 我还了」「房贷我还了」', () => {
  assert.equal(V.payNote(mk({ name: 'Maybank' })), 'Maybank 还款');
  assert.equal(V.payNote(mk({ name: 'Public Bank 车贷', type: '车贷' })), 'Public Bank 车贷还款');
  assert.equal(V.payLabel(mk({ name: 'Maybank' })), 'Maybank 我还了');
  assert.equal(V.payLabel(mk({ name: '房贷', type: '房贷' })), '房贷我还了');
});

test('paidToast：平常「这期还了 ✓」；过期才按 → 「12 月 1 号那期还了 ✓」；名称接字照 nameWith', () => {
  const may = mk({ name: 'Maybank' });
  const house = mk({ name: '房贷', type: '房贷' });
  assert.equal(V.paidToast(may), 'Maybank 这期还了 ✓');
  assert.equal(V.paidToast(house), '房贷这期还了 ✓');
  assert.equal(V.paidToast(may, null), 'Maybank 这期还了 ✓');
  assert.equal(V.paidToast(may, '2026-12-01'), 'Maybank 12 月 1 号那期还了 ✓');
  assert.equal(V.paidToast(house, '2026-12-01'), '房贷 12 月 1 号那期还了 ✓');
});

test('recordedToast／UNDONE_TOAST：「记好了：账单 RM 1,250.00（Public Bank 车贷）」括号里用显示名；「撤销了」', () => {
  assert.equal(V.recordedToast('账单', 125000, mk({ name: 'Public Bank 车贷', type: '车贷' })),
    '记好了：账单 RM 1,250.00（Public Bank 车贷）');
  assert.equal(V.recordedToast('账单', 125000, mk({ name: 'Maybank' })), '记好了：账单 RM 1,250.00（Maybank Credit）');
  assert.equal(V.UNDONE_TOAST, '撤销了');
});

test('unpaidToast：有删账目 → 「改回还没还，也删掉了 账单 RM 1,250.00」；没有 → 「Maybank 改回还没还」「房贷改回还没还」', () => {
  const may = mk({ name: 'Maybank' });
  const tx = { id: 'x', kind: 'expense', amount_minor: 125000, category_id: 'bills', note: 'Maybank 还款' };
  assert.equal(V.unpaidToast(may, tx, '账单'), '改回还没还，也删掉了 账单 RM 1,250.00');
  assert.equal(V.unpaidToast(may, null, '账单'), 'Maybank 改回还没还');
  assert.equal(V.unpaidToast(mk({ name: '房贷', type: '房贷' }), null, '账单'), '房贷改回还没还');
});

// Task 17c-1 第 5 题（用户 2026-12-10）：眼睛藏金额时，卡包提示条里的金额也遮成「RM ••••」（同卡包隐藏金额的写法）
test('recordedToast／unpaidToast 第 4 个参数 hidden：true → 金额换成「RM ••••」、整句没有数字；false 或不给 → 照旧显示金额', () => {
  const pb = mk({ name: 'Public Bank 车贷', type: '车贷' });
  const may = mk({ name: 'Maybank' });
  const tx = { id: 'x', kind: 'expense', amount_minor: 125000, category_id: 'bills', note: 'Maybank 还款' };
  const rec = V.recordedToast('账单', 125000, pb, true);
  const unp = V.unpaidToast(may, tx, '账单', true);
  assert.equal(rec, `记好了：账单 RM ${MASK}（Public Bank 车贷）`);
  assert.equal(unp, `改回还没还，也删掉了 账单 RM ${MASK}`);
  for (const s of [rec, unp]) assert.doesNotMatch(s, /[0-9]/);
  // 括号里的显示名照旧（显示名本身没有数字）
  assert.equal(V.recordedToast('账单', 125000, may, true), `记好了：账单 RM ${MASK}（Maybank Credit）`);
  // false 或不给：照旧
  assert.equal(V.recordedToast('账单', 125000, pb, false), '记好了：账单 RM 1,250.00（Public Bank 车贷）');
  assert.equal(V.unpaidToast(may, tx, '账单', false), '改回还没还，也删掉了 账单 RM 1,250.00');
  // 没有账目的那句本来就没有金额：藏不藏都一样
  assert.equal(V.unpaidToast(may, null, '账单', true), 'Maybank 改回还没还');
  assert.equal(V.unpaidToast(mk({ name: '房贷', type: '房贷' }), null, null, true), '房贷改回还没还');
});

test('cardGlyph：没有银行 logo 的卡用什么图示——信用卡、借记卡＝card；车贷＝car（小车，不是交通的巴士）、房贷＝house；保险＝shield、其他＝other', () => {
  assert.equal(V.cardGlyph(mk({ type: '信用卡' })), 'card');
  assert.equal(V.cardGlyph(mk({ type: '借记卡' })), 'card');
  assert.equal(V.cardGlyph(mk({ type: '车贷' })), 'car');
  assert.equal(V.cardGlyph(mk({ type: '房贷' })), 'house');
  assert.equal(V.cardGlyph(mk({ type: '保险' })), 'shield');
  assert.equal(V.cardGlyph(mk({ type: '学费' })), 'other');
  assert.equal(V.cardGlyph(mk({ type: '' })), 'other'); // 没打字存成「其他」
});

test('srHiddenText：隐藏时读屏念「已隐藏」', () => {
  assert.equal(V.srHiddenText, '已隐藏');
});
