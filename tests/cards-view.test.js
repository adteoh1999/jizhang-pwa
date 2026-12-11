// 卡包画面的字（js/ui/cards-view.js，纯函数）：期待值一律照设计附录 A 原句与 Task 10 简报的例子。
// 卡片用 buildCard 做（栏位跟真的一样），状态用 cardState／heroPick 算（介面跟真的一样）。
// 隐藏用的点点一律从 home.js 取 MASK，不在这里写特殊字元。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as V from '../js/ui/cards-view.js';
import { buildCard } from '../js/cards.js';
import { cardState, heroPick } from '../js/card-periods.js';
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

test('rowSubText：类型 · 有金额显示金额、没有才显示卡号；两个都没有只写类型；隐藏照样遮', () => {
  assert.equal(V.rowSubText(mk({ first4: '5412', last4: '3456' }), false), 'Credit · 5412 **** 3456');
  assert.equal(V.rowSubText(mk({ type: '车贷', amountMinor: 125000 }), false), '车贷 · RM 1,250.00 / 月');
  assert.equal(V.rowSubText(mk({ type: '保险', dueKind: 'yearly', dueMonth: 3, dueDay: 8, amountMinor: 240000 }), false),
    '保险 · RM 2,400.00 / 年');
  assert.equal(V.rowSubText(mk({ type: '借记卡' }), false), 'Debit');
  // 金额与卡号都有 → 金额（清单一行放不下两个）
  const both = mk({ first4: '5412', last4: '3456', amountMinor: 125000 });
  assert.equal(V.rowSubText(both, false), 'Credit · RM 1,250.00 / 月');
  assert.equal(V.rowSubText(none({ type: '学费', amountMinor: 50000 }), false), '学费 · RM 500.00');
  // 隐藏
  const hidAmt = V.rowSubText(mk({ type: '车贷', amountMinor: 125000 }), true);
  const hidNum = V.rowSubText(mk({ first4: '5412', last4: '3456' }), true);
  assert.equal(hidAmt, `车贷 · RM ${MASK} / 月`);
  assert.equal(hidNum, `Credit · ${HID}`);
  assert.equal(V.rowSubText(both, true), `Credit · RM ${MASK} / 月`);
  for (const s of [hidAmt, hidNum, V.rowSubText(both, true)]) assert.doesNotMatch(s, /[0-9]/);
  assert.equal(V.rowSubText(mk({ type: '借记卡' }), true), 'Debit');
});

// 修正轮 1（差异 3、5）：卡号中间那段画面要变淡、清单卡号要等宽字 → 画面拆段，字一个都不变
const NUM_CASES = [
  mk({ first4: '5412', last4: '3456' }), mk({ first4: '5412' }), mk({ last4: '3456' }), mk({ type: '借记卡' }),
  mk({ type: '车贷', amountMinor: 125000 }), mk({ first4: '5412', last4: '3456', amountMinor: 125000 }),
  mk({ type: '保险', dueKind: 'yearly', dueMonth: 3, dueDay: 8, amountMinor: 240000 }),
  none({ type: '学费', amountMinor: 50000 }), none({ type: '借记卡', first4: '4026', last4: '7788' }),
  mk({ type: '子女教育储蓄分期付款计划', last4: '0001' }),
];

test('numberParts（修正轮 1）：卡号拆三段 [前 4 位, 中间 ****, 后 4 位]，接起来（空一格）＝numberText；只填一边另一边是 ****；隐藏 [圆点, ****, 圆点]；都没填 → null', () => {
  assert.deepEqual(V.numberParts(mk({ first4: '5412', last4: '3456' }), false), ['5412', '****', '3456']);
  assert.deepEqual(V.numberParts(mk({ first4: '5412' }), false), ['5412', '****', '****']);
  assert.deepEqual(V.numberParts(mk({ last4: '3456' }), false), ['****', '****', '3456']);
  assert.deepEqual(V.numberParts(mk({ first4: '5412', last4: '3456' }), true), [MASK, '****', MASK]);
  assert.equal(V.numberParts(mk({}), false), null);
  assert.equal(V.numberParts(mk({}), true), null);
  for (const c of NUM_CASES) {
    for (const hidden of [false, true]) {
      const p = V.numberParts(c, hidden);
      assert.equal(p === null ? '' : p.join(' '), V.numberText(c, hidden), `${c.type} ${c.first4}/${c.last4} hidden=${hidden}`);
      if (p !== null) assert.equal(p[1], '****', '中间那段一律 ****');
    }
  }
});

test('rowSubSrText（用户 2026-12-11）：读屏念显示字 Credit／Debit；只有类型的信用卡、借记卡隐藏时照念类型、不念「已隐藏」；有卡号或金额隐藏念「类型 · 已隐藏」', () => {
  assert.equal(V.rowSubSrText(mk({}), true), 'Credit');
  assert.equal(V.rowSubSrText(mk({ type: '借记卡' }), true), 'Debit');
  assert.equal(V.rowSubSrText(mk({}), false), 'Credit');
  assert.equal(V.rowSubSrText(mk({ first4: '5412', last4: '3456' }), true), 'Credit · 已隐藏');
  assert.equal(V.rowSubSrText(mk({ first4: '5412', last4: '3456' }), false), 'Credit · 5412 **** 3456');
  assert.equal(V.rowSubSrText(mk({ type: '借记卡', amountMinor: 125000 }), true), 'Debit · 已隐藏');
  assert.equal(V.rowSubSrText(mk({ type: '车贷', amountMinor: 125000 }), true), '车贷 · 已隐藏');
  assert.equal(V.rowSubSrText(mk({ type: '车贷' }), true), '车贷');
});

test('rowSubParts（修正轮 1）：清单第二行拆成 { text, num }——有金额（或什么都没有）num＝null、text 就是整句；只有卡号 text＝「类型 · 」、num＝numberParts；接起来（text＋num 空一格）＝rowSubText，一个字都不差', () => {
  assert.deepEqual(V.rowSubParts(mk({ first4: '5412', last4: '3456' }), false), { text: 'Credit · ', num: ['5412', '****', '3456'] });
  assert.deepEqual(V.rowSubParts(mk({ first4: '5412', last4: '3456' }), true), { text: 'Credit · ', num: [MASK, '****', MASK] });
  assert.deepEqual(V.rowSubParts(mk({ type: '车贷', amountMinor: 125000 }), false), { text: '车贷 · RM 1,250.00 / 月', num: null });
  assert.deepEqual(V.rowSubParts(mk({ type: '借记卡' }), true), { text: 'Debit', num: null });
  for (const c of NUM_CASES) {
    for (const hidden of [false, true]) {
      const p = V.rowSubParts(c, hidden);
      assert.equal(p.text + (p.num === null ? '' : p.num.join(' ')), V.rowSubText(c, hidden), `${c.type} hidden=${hidden}`);
      assert.deepEqual(p.num, V.amountText(c, hidden) === '' ? V.numberParts(c, hidden) : null, '有金额就不显示卡号');
    }
  }
});

test('dayText：「12 月 15 号」，月日不补 0、不写年', () => {
  assert.equal(V.dayText('2026-12-15'), '12 月 15 号');
  assert.equal(V.dayText('2027-01-05'), '1 月 5 号');
});

test('nextLine：「下一笔：Maybank · 12 月 15 号」（用名称）', () => {
  assert.equal(V.nextLine({ card: mk({ name: 'Maybank' }), due: '2026-12-15' }), '下一笔：Maybank · 12 月 15 号');
  assert.equal(V.nextLine({ card: mk({ name: 'Public Bank 车贷', type: '车贷' }), due: '2027-01-15' }),
    '下一笔：Public Bank 车贷 · 1 月 15 号');
});

// 设计 §8「大卡显示什么」；今天一律 2026-12-05
const T = '2026-12-05';
const far = (name, day) => mk({ name, dueDay: day });

test('heroText／listTitle：有急的 → 「最先要还」＋其他 N 张；只有那一张 → 没有清单标题', () => {
  const urgentCard = mk({ name: 'CIMB', dueDay: 7 }); // 还有 2 天
  const cards = [urgentCard, far('Maybank', 15), far('RHB', 10), far('HSBC', 20), far('AmBank', 25), far('UOB', 28)];
  const pick = heroPick(cards, T);
  assert.equal(pick.mode, 'urgent');
  assert.equal(pick.card, urgentCard);
  assert.deepEqual(V.heroText(pick), { kicker: '最先要还', title: null, sub: null });
  assert.equal(V.listTitle(pick), '其他 5 张');
  const alone = heroPick([urgentCard], T);
  assert.equal(alone.mode, 'urgent');
  assert.equal(V.listTitle(alone), null);
});

test('heroText／listTitle：都还了 → 「这期都还了 ✓」＋下一笔；没设到期日的卡不影响', () => {
  const paid = { ...mk({ name: 'Maybank', dueDay: 15 }), paid_through: '2026-12' };
  const pick = heroPick([paid, none({ name: '学费', type: '学费' })], T);
  assert.equal(pick.mode, 'allPaid');
  assert.deepEqual(V.heroText(pick), { kicker: null, title: '这期都还了 ✓', sub: '下一笔：Maybank · 1 月 15 号' });
  assert.equal(V.listTitle(pick), '共 2 张');
});

test('heroText／listTitle：有没还但超过 3 天 → 「这几天不用还」＋下一笔；共 N 张', () => {
  const cards = [far('Maybank', 15), far('RHB', 20), far('HSBC', 25), far('AmBank', 28), far('UOB', 10), none({ name: '学费', type: '学费' })];
  const pick = heroPick(cards, T);
  assert.equal(pick.mode, 'quiet');
  assert.deepEqual(V.heroText(pick), { kicker: null, title: '这几天不用还', sub: '下一笔：UOB · 12 月 10 号' });
  assert.equal(V.listTitle(pick), '共 6 张');
  // 附录 A 原例：今天 12 月 5 日、Maybank 12 月 15 日到期还没还
  const one = heroPick([far('Maybank', 15)], T);
  assert.deepEqual(V.heroText(one), { kicker: null, title: '这几天不用还', sub: '下一笔：Maybank · 12 月 15 号' });
});

test('heroText／listTitle：全部没设到期日 → 「没有要还的」、没有下一笔；没有卡 → 全部 null', () => {
  const pick = heroPick([none({ name: '学费', type: '学费' }), none({ name: 'Maybank' })], T);
  assert.equal(pick.mode, 'noDue');
  assert.deepEqual(V.heroText(pick), { kicker: null, title: '没有要还的', sub: null });
  assert.equal(V.listTitle(pick), '共 2 张');
  const empty = heroPick([], T);
  assert.equal(empty.mode, 'empty');
  assert.deepEqual(V.heroText(empty), { kicker: null, title: null, sub: null });
  assert.equal(V.listTitle(empty), null);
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

test('rowIcon：信用卡、借记卡＝card；车贷＝transport、房贷＝house（loan）；保险＝shield、其他＝other（plain）', () => {
  assert.deepEqual(V.rowIcon(mk({ type: '信用卡' })), { glyph: 'card', tone: 'credit' });
  assert.deepEqual(V.rowIcon(mk({ type: '借记卡' })), { glyph: 'card', tone: 'debit' });
  assert.deepEqual(V.rowIcon(mk({ type: '车贷' })), { glyph: 'transport', tone: 'loan' });
  assert.deepEqual(V.rowIcon(mk({ type: '房贷' })), { glyph: 'house', tone: 'loan' });
  assert.deepEqual(V.rowIcon(mk({ type: '保险' })), { glyph: 'shield', tone: 'plain' });
  assert.deepEqual(V.rowIcon(mk({ type: '学费' })), { glyph: 'other', tone: 'plain' });
  assert.deepEqual(V.rowIcon(mk({ type: '' })), { glyph: 'other', tone: 'plain' }); // 没打字存成「其他」
});

test('srHiddenText：隐藏时读屏念「已隐藏」', () => {
  assert.equal(V.srHiddenText, '已隐藏');
});
