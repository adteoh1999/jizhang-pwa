// 期与到期（js/card-periods.js）：马来西亚今天、到期日、第一期、上下一期、卡片状态、大卡挑哪张、排序
// 日期全部写死字串；只有 todayMY 测 Date。Task 21 会把这档逐字做成服务器复本，所以这里锁的值两边都要一样。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  todayMY, dueDateOf, firstPeriod, nextPeriod, prevPeriod, cardState, heroPick, sortCards,
} from '../js/card-periods.js';

const pick = (s) => ({ status: s.status, days: s.days, payTarget: s.payTarget, urgent: s.urgent, dueShown: s.dueShown });

test('todayMY：UTC 16:00 换日，跟手机时区无关', () => {
  assert.equal(todayMY(new Date('2026-12-04T15:59:59.999Z')), '2026-12-04');
  assert.equal(todayMY(new Date('2026-12-04T16:00:00.000Z')), '2026-12-05');
});
test('dueDateOf：月底与闰年', () => {
  const m31 = { due_kind: 'monthly', due_month: null, due_day: 31 };
  assert.equal(dueDateOf(m31, '2026-02'), '2026-02-28'); assert.equal(dueDateOf(m31, '2028-02'), '2028-02-29');
  assert.equal(dueDateOf(m31, '2026-04'), '2026-04-30');
  const y229 = { due_kind: 'yearly', due_month: 2, due_day: 29 };
  assert.equal(dueDateOf(y229, '2027'), '2027-02-28'); assert.equal(dueDateOf(y229, '2028'), '2028-02-29');
});
test('firstPeriod：到期日等于开始日算这一期', () => {
  const m15 = { due_kind: 'monthly', due_month: null, due_day: 15 };
  assert.equal(firstPeriod(m15, '2026-12-15'), '2026-12'); assert.equal(firstPeriod(m15, '2026-12-16'), '2027-01');
  assert.equal(firstPeriod({ due_kind: 'yearly', due_month: 3, due_day: 8 }, '2026-12-05'), '2027');
  assert.equal(nextPeriod(m15, '2026-12'), '2027-01'); assert.equal(prevPeriod(m15, '2027-01'), '2026-12');
});
const T = '2026-12-05';
const mk = (day, paid, extra = {}) => ({ due_kind: 'monthly', due_month: null, due_day: day, paid_through: paid, start_on: '2026-10-01', ...extra });
test('cardState 各状态', () => {
  assert.deepEqual(pick(cardState(mk(15, ''), T)), { status: 'over', days: 20, payTarget: '2026-11', urgent: true, dueShown: '2026-11-15' });
  assert.deepEqual(pick(cardState(mk(15, '2026-11'), T)), { status: 'far', days: 10, payTarget: '2026-12', urgent: false, dueShown: '2026-12-15' });
  assert.deepEqual(pick(cardState(mk(15, '2026-12'), T)), { status: 'paid', days: 10, payTarget: null, urgent: false, dueShown: '2026-12-15' });
  assert.deepEqual(pick(cardState(mk(5, '2026-11'), T)), { status: 'today', days: 0, payTarget: '2026-12', urgent: true, dueShown: '2026-12-05' });
  assert.deepEqual(pick(cardState(mk(8, '2026-11'), T)), { status: 'soon', days: 3, payTarget: '2026-12', urgent: true, dueShown: '2026-12-08' });
  assert.equal(cardState(mk(6, '2026-11'), T).days, 1);
  assert.deepEqual(pick(cardState(mk(1, '', { start_on: T }), T)), { status: 'far', days: 27, payTarget: '2027-01', urgent: false, dueShown: '2027-01-01' });
  assert.equal(cardState(mk(15, '2026'), T).status, 'over');        // 格式对不上当没还
  assert.deepEqual(pick(cardState({ due_kind: 'none', due_month: null, due_day: null, paid_through: '', start_on: T }, T)),
    { status: 'none', days: null, payTarget: null, urgent: false, dueShown: null });
});
test('cardState：过期好几期只标最近一期（答 7A）', () => { assert.equal(cardState(mk(1, '', { start_on: '2026-08-01' }), T).payTarget, '2026-12'); });
test('cardState.nextUnpaid：paid → 下下期', () => { assert.deepEqual(cardState(mk(15, '2026-12'), T).nextUnpaid, { period: '2027-01', due: '2027-01-15' }); });
test('cardState：「这期还了」没有 payTarget（r3：过了到期日、轮到下一期才再出现）', () => {
  const s = cardState(mk(15, '2027-01'), T);           // 已经还到下一期也一样
  assert.equal(s.status, 'paid'); assert.equal(s.payTarget, null);
  assert.deepEqual(s.nextUnpaid, { period: '2027-02', due: '2027-02-15' });
});
test('cardState：到期日当天已还仍是「这期还了」，隔天才轮到下一期（r3 主控裁定）', () => {
  assert.deepEqual(pick(cardState(mk(5, '2026-12'), '2026-12-05')), { status: 'paid', days: 0, payTarget: null, urgent: false, dueShown: '2026-12-05' });
  assert.deepEqual(pick(cardState(mk(5, '2026-12'), '2026-12-06')), { status: 'far', days: 30, payTarget: '2027-01', urgent: false, dueShown: '2027-01-05' });
  assert.deepEqual(pick(cardState(mk(5, '2026-11'), '2026-12-05')), { status: 'today', days: 0, payTarget: '2026-12', urgent: true, dueShown: '2026-12-05' });   // 没还照旧「今天到期」
  const y = { due_kind: 'yearly', due_month: 12, due_day: 5, paid_through: '2026', start_on: '2026-01-01' };
  assert.equal(cardState(y, '2026-12-05').status, 'paid'); assert.equal(cardState(y, '2026-12-06').payTarget, '2027');
  // 两条 paid 都成立（到期日当天、而且下一期也还了）→ 先看 next（审核 S3）
  assert.deepEqual(pick(cardState(mk(5, '2027-01'), '2026-12-05')), { status: 'paid', days: 31, payTarget: null, urgent: false, dueShown: '2027-01-05' });
});
test('cardState：还没到期的这一期可以提早还（far 的 payTarget＝next）', () => {
  assert.equal(cardState(mk(15, '2026-11'), T).payTarget, '2026-12');
});

// ---- 以下 heroPick／sortCards 三条照简报 Interfaces 的规则补完整 ----
const card = (id, name, day, paid, extra = {}) => ({ id, name, ...mk(day, paid, extra) });
const none = (id, name) => ({ id, name, due_kind: 'none', due_month: null, due_day: null, paid_through: '', start_on: T });
const ids = (arr) => arr.map((c) => c.id);

test('heroPick 五种 mode 照判断顺序；全部没到期日是 noDue 不是 allPaid；用户 21:5x 的例子（12-05、Maybank 12-15 没还 → quiet、next＝Maybank 2026-12-15）', () => {
  // 1. 没有卡 → empty
  assert.deepEqual(heroPick([], T), { mode: 'empty', card: null, next: null, rest: [] });

  const over = card('u1', 'CIMB', 15, '');                 // 已过 20 天
  const paidA = card('p1', 'Maybank', 15, '2026-12');      // 这期还了，dueShown 12-15，nextUnpaid 2027-01-15
  const paidB = card('p2', 'HSBC', 20, '2026-12');         // 这期还了，dueShown 12-20，nextUnpaid 2027-01-20
  const paidToday = card('p3', 'RHB', 5, '2026-12');       // 到期日当天已还 → 这期还了，dueShown 12-05，nextUnpaid 2027-01-05
  const noneA = none('n1', 'Alpha');
  const noneB = none('n2', 'Beta');

  // 2. 有 urgent → urgent（就算其他卡都还了、或没到期日）；大卡＝那张，rest＝其余（sortCards）
  let h = heroPick([paidA, noneA, over], T);
  assert.equal(h.mode, 'urgent'); assert.equal(h.card, over); assert.equal(h.next, null);
  assert.deepEqual(ids(h.rest), ['p1', 'n1']);

  // 3. 全部没到期日 → noDue（不是 allPaid：「有到期日的卡全部还了」在没有到期日的卡时也成立，所以 noDue 要先判断）
  assert.deepEqual(heroPick([noneB, noneA], T), { mode: 'noDue', card: null, next: null, rest: [noneA, noneB] });
  assert.deepEqual(heroPick([noneA], T), { mode: 'noDue', card: null, next: null, rest: [noneA] });

  // 4. 有到期日的卡全部「这期还了」（没到期日的不算）→ allPaid；next＝nextUnpaid.due 最早那张
  h = heroPick([paidB, noneA, paidA, paidToday], T);
  assert.equal(h.mode, 'allPaid'); assert.equal(h.card, null);
  assert.deepEqual(h.next, { card: paidToday, due: '2027-01-05' });
  assert.deepEqual(ids(h.rest), ['p3', 'p1', 'p2', 'n1']);

  // 5. 至少一张还超过 3 天没还（far）→ quiet；用户例子：今天 12-05、Maybank 每月 15 号、已还到 2026-11
  const maybank = card('m1', 'Maybank', 15, '2026-11');
  assert.deepEqual(heroPick([maybank], T), { mode: 'quiet', card: null, next: { card: maybank, due: '2026-12-15' }, rest: [maybank] });
  h = heroPick([paidToday, noneA, maybank], T);
  assert.equal(h.mode, 'quiet'); assert.equal(h.card, null);
  assert.deepEqual(h.next, { card: maybank, due: '2026-12-15' });
  assert.deepEqual(ids(h.rest), ['m1', 'p3', 'n1']);   // 不急的按下一期还没还的到期日：m1 12-15 在 p3 2027-01-05 前（修正轮 1）

  // quiet 的 next 看全部有到期日的卡（也看「这期还了」那几张的下一期），不是只看 far 那几张
  const yearlyFar = { id: 'y1', name: 'Allianz', due_kind: 'yearly', due_month: 3, due_day: 8, paid_through: '2026', start_on: '2026-01-01' };  // far，nextUnpaid 2027-03-08
  h = heroPick([yearlyFar, paidA], T);
  assert.equal(h.mode, 'quiet');
  assert.deepEqual(h.next, { card: paidA, due: '2027-01-15' });

  // next 同日按名称（localeCompare 'zh-Hans-CN'：bank 在 CIMB 前；id 故意排反，先比 id 就会错），再按 id
  const farCimb = card('x1', 'CIMB', 15, '2026-11');
  const farBank = card('x2', 'bank', 15, '2026-11');
  assert.deepEqual(heroPick([farCimb, farBank], T).next, { card: farBank, due: '2026-12-15' });
  const sameB = card('z2', 'Maybank', 15, '2026-11');
  const sameA = card('z1', 'Maybank', 15, '2026-11');
  assert.deepEqual(heroPick([sameB, sameA], T).next, { card: sameA, due: '2026-12-15' });
});

test('heroPick：urgent 同级排序（over > today > soon；同级到期早的先；再名称）、rest 不含大卡那张', () => {
  const over = card('o1', 'Zulu', 15, '');                 // over，dueShown 11-15
  const today = card('t1', 'Bravo', 5, '2026-11');         // today，dueShown 12-05
  const soon = card('s1', 'Alpha', 8, '2026-11');          // soon，dueShown 12-08
  let h = heroPick([soon, today, over], T);
  assert.equal(h.mode, 'urgent'); assert.equal(h.card, over);
  assert.deepEqual(ids(h.rest), ['t1', 's1']);
  h = heroPick([soon, today], T);
  assert.equal(h.card, today); assert.deepEqual(ids(h.rest), ['s1']);

  // 同级（都已过）：到期早的先，名称排前面也不管
  const over15 = card('o2', 'Zulu', 15, '');               // dueShown 2026-11-15
  const over1 = card('o3', 'Aaa', 1, '');                  // dueShown 2026-12-01
  assert.equal(heroPick([over1, over15], T).card, over15);
  // 同级（都 3 天内）：到期早的先
  const soon8 = card('s2', 'Alpha', 8, '2026-11');
  const soon7 = card('s3', 'Zulu', 7, '2026-11');
  assert.equal(heroPick([soon8, soon7], T).card, soon7);
  // 同级同一天：按名称（localeCompare：bank 在 CIMB 前），再按 id
  const soonCimb = card('s4', 'CIMB', 8, '2026-11');
  const soonBank = card('s5', 'bank', 8, '2026-11');
  assert.equal(heroPick([soonCimb, soonBank], T).card, soonBank);
  const soonM2 = card('s7', 'Maybank', 8, '2026-11');
  const soonM1 = card('s6', 'Maybank', 8, '2026-11');
  assert.equal(heroPick([soonM2, soonM1], T).card, soonM1);

  // rest 不含大卡那张，其余全部都在（sortCards 顺序）
  const n = none('n1', 'Alpha');
  const paid = card('p1', 'Maybank', 15, '2026-12');
  h = heroPick([soonCimb, n, over, paid, soonBank], T);
  assert.equal(h.card, over);
  assert.equal(h.rest.includes(over), false);
  assert.equal(h.rest.length, 4);
  assert.deepEqual(ids(h.rest), ['s5', 's4', 'p1', 'n1']);
});

test('sortCards：urgent（按到期日）→ 其他有到期日（按下一期还没还的到期日 nextUnpaid.due：「这期还了」的排到下一期）→ 没到期日（名称）', () => {
  const over = card('o1', 'Zulu', 15, '');                 // urgent，dueShown 11-15
  const soon = card('s1', 'Yankee', 8, '2026-11');         // urgent，dueShown 12-08
  const paidToday = card('p1', 'Alpha', 5, '2026-12');     // 不急，这期还了：dueShown 12-05，下一期没还的 2027-01-05（排在 12-15 那几张后面）
  const farCimb = card('f0', 'CIMB', 15, '2026-11');       // 不急，12-15
  const farBank = card('f2', 'bank', 15, '2026-11');       // 同到期日按名称（bank 在 CIMB 前；id 故意排反）
  const farBank1 = card('f1', 'bank', 15, '2026-11');      // 同名按 id（放在 f2 后面传进去）
  const paid20 = card('p2', 'Aaa', 20, '2026-12');         // 不急，这期还了：dueShown 12-20，下一期没还的 2027-01-20
  const nZeta = none('n1', 'Zeta');
  const nAlpha = none('n2', 'alpha');
  const nAlpha0 = none('n0', 'alpha');
  const nZhong = none('n3', '中信');
  const nAn = none('n4', '安联');                           // 拼音 an 在 zhong 前（'zh-Hans-CN'）
  const input = [nZeta, paid20, farCimb, soon, nAlpha, nZhong, farBank, paidToday, over, farBank1, nAn, nAlpha0];
  const before = [...input];
  const out = sortCards(input, T);
  assert.deepEqual(ids(out), ['o1', 's1', 'f1', 'f2', 'f0', 'p1', 'p2', 'n4', 'n3', 'n0', 'n2', 'n1']);
  assert.deepEqual(input, before);                           // 不改传进来的阵列
  assert.deepEqual(sortCards([], T), []);
});

test('sortCards（修正轮 1，设计 §6.2「其他有到期日的按下次到期日」）：卡包样品那组——12-18 Great Eastern 每年 12 月 28 号这期还了、Hong Leong 每月 1 号还没还 → Hong Leong（1 月 1 号）在前，Great Eastern（下一期 2027-12-28）在后', () => {
  const T18 = '2026-12-18';
  const ge = { id: 'c-ge', name: 'Great Eastern', due_kind: 'yearly', due_month: 12, due_day: 28, paid_through: '2026', start_on: '2026-12-02' };
  const hl = { id: 'c-hl', name: 'Hong Leong', due_kind: 'monthly', due_month: null, due_day: 1, paid_through: '', start_on: '2026-12-02' };
  assert.equal(cardState(ge, T18).status, 'paid', '前提：Great Eastern 这期还了');
  assert.equal(cardState(ge, T18).dueShown, '2026-12-28', '前提：画面照旧写这期 12-28');
  assert.equal(cardState(ge, T18).nextUnpaid.due, '2027-12-28');
  assert.equal(cardState(hl, T18).status, 'far', '前提：Hong Leong 还没还、不急');
  assert.deepEqual(ids(sortCards([ge, hl], T18)), ['c-hl', 'c-ge']);
  assert.deepEqual(ids(sortCards([hl, ge], T18)), ['c-hl', 'c-ge']);
});

test('护栏（修正轮 1）：快到期／已过的卡 dueShown 一定等于 nextUnpaid.due（第一组照旧按 dueShown；两个值一样，所以第一组用哪个比结果都相同）', () => {
  let seen = 0;
  for (const day of [1, 3, 5, 6, 8, 15, 28, 31]) {
    for (const paid of ['', '2026-10', '2026-11', '2026-12']) {
      for (const today of ['2026-12-01', '2026-12-05', '2026-12-31', '2027-01-02']) {
        const st = cardState(mk(day, paid), today);
        if (!st.urgent) continue;
        seen++;
        assert.equal(st.dueShown, st.nextUnpaid.due, `每月 ${day} 号、已还到「${paid}」、今天 ${today}`);
      }
    }
  }
  assert.ok(seen >= 20, `要真的量到快到期／已过的卡（${seen} 张）`);
  // 修正轮 2（主控 17:27）：加每年到期的卡——已过、今天到期、快到期（含跨年的第一期），三种都要真的量到
  const yearly = [
    [12, 1, '', '2026-12-05'],        // 已过 4 天
    [11, 20, '2025', '2026-12-05'],   // 已还到去年、今年那期过了
    [12, 5, '', '2026-12-05'],        // 今天到期
    [12, 7, '', '2026-12-05'],        // 快到期（还有 2 天）
    [1, 2, '', '2026-12-31'],         // 跨年：第一期是 2027-01-02，还有 2 天
  ];
  const kinds = new Set();
  for (const [month, day, paid, today] of yearly) {
    const st = cardState(mk(day, paid, { due_kind: 'yearly', due_month: month }), today);
    const label = `每年 ${month} 月 ${day} 号、已还到「${paid}」、今天 ${today}`;
    assert.ok(st.urgent, `${label} 要是快到期／已过（现在 ${st.status}）`);
    kinds.add(st.status);
    assert.equal(st.dueShown, st.nextUnpaid.due, label);
  }
  assert.deepEqual([...kinds].sort(), ['over', 'soon', 'today'], '每年的卡三种都要量到');
});

// ---- 以下是补充的护栏／边界（简报 Interfaces 有写、Step 1 没列值的部分） ----

test('护栏：todayMY 不用本地时间的 getter（马来西亚时区跑全套也抓得到）', () => {
  class LocalTrap extends Date {}
  for (const k of ['getFullYear', 'getMonth', 'getDate', 'getDay', 'getHours', 'getMinutes', 'getTimezoneOffset', 'toLocaleDateString', 'toLocaleString', 'toDateString', 'toString']) {
    LocalTrap.prototype[k] = () => { throw new Error(`todayMY 用了本地时间 ${k}`); };
  }
  assert.equal(todayMY(new LocalTrap('2026-12-04T16:00:00.000Z')), '2026-12-05');
  assert.equal(todayMY(new LocalTrap('2026-12-31T15:59:59.999Z')), '2026-12-31');
  assert.equal(todayMY(new LocalTrap('2026-12-31T16:00:00.000Z')), '2027-01-01');
});

test('dueDateOf：一般日子补零、每年的月份', () => {
  assert.equal(dueDateOf({ due_kind: 'monthly', due_month: null, due_day: 1 }, '2026-01'), '2026-01-01');
  assert.equal(dueDateOf({ due_kind: 'monthly', due_month: null, due_day: 30 }, '2026-02'), '2026-02-28');
  assert.equal(dueDateOf({ due_kind: 'monthly', due_month: null, due_day: 31 }, '2026-12'), '2026-12-31');
  assert.equal(dueDateOf({ due_kind: 'yearly', due_month: 3, due_day: 8 }, '2027'), '2027-03-08');
  assert.equal(dueDateOf({ due_kind: 'yearly', due_month: 2, due_day: 29 }, '2100'), '2100-02-28');   // 整百年不是闰年
  assert.equal(dueDateOf({ due_kind: 'yearly', due_month: 2, due_day: 29 }, '2000'), '2000-02-29');   // 整四百年是闰年
});

test('firstPeriod／nextPeriod／prevPeriod：跨年、每年、月底', () => {
  const m31 = { due_kind: 'monthly', due_month: null, due_day: 31 };
  assert.equal(firstPeriod(m31, '2026-02-28'), '2026-02');   // 2 月的到期日夹到 28 号，等于开始日
  assert.equal(firstPeriod(m31, '2026-12-31'), '2026-12');
  const y229 = { due_kind: 'yearly', due_month: 2, due_day: 29 };
  assert.equal(firstPeriod(y229, '2027-02-28'), '2027');
  assert.equal(firstPeriod(y229, '2027-03-01'), '2028');
  const y125 = { due_kind: 'yearly', due_month: 12, due_day: 5 };
  assert.equal(firstPeriod(y125, '2026-01-01'), '2026');
  assert.equal(nextPeriod(m31, '2026-01'), '2026-02'); assert.equal(prevPeriod(m31, '2026-01'), '2025-12');
  assert.equal(nextPeriod(y125, '2026'), '2027'); assert.equal(prevPeriod(y125, '2026'), '2025');
});

test('cardState：cur／next／nextUnpaid（Task 21 直接用 cur、next）', () => {
  const full = (s) => ({ status: s.status, cur: s.cur, next: s.next, nextUnpaid: s.nextUnpaid });
  assert.deepEqual(full(cardState(mk(15, ''), T)), { status: 'over', cur: '2026-11', next: '2026-12', nextUnpaid: { period: '2026-11', due: '2026-11-15' } });
  assert.deepEqual(full(cardState(mk(5, '2026-11'), T)), { status: 'today', cur: '2026-12', next: '2027-01', nextUnpaid: { period: '2026-12', due: '2026-12-05' } });
  assert.deepEqual(full(cardState(mk(8, '2026-11'), T)), { status: 'soon', cur: '2026-11', next: '2026-12', nextUnpaid: { period: '2026-12', due: '2026-12-08' } });
  assert.deepEqual(full(cardState(mk(15, '2026-11'), T)), { status: 'far', cur: '2026-11', next: '2026-12', nextUnpaid: { period: '2026-12', due: '2026-12-15' } });
  assert.deepEqual(full(cardState(mk(1, '', { start_on: T }), T)), { status: 'far', cur: null, next: '2027-01', nextUnpaid: { period: '2027-01', due: '2027-01-01' } });
  assert.deepEqual(full(cardState(mk(5, '2026-12'), T)), { status: 'paid', cur: '2026-12', next: '2027-01', nextUnpaid: { period: '2027-01', due: '2027-01-05' } });
  assert.deepEqual(full(cardState({ due_kind: 'none', due_month: null, due_day: null, paid_through: '', start_on: T }, T)),
    { status: 'none', cur: null, next: null, nextUnpaid: null });
});

test('cardState：月底与闰年走到状态里', () => {
  const c31 = (paid, start = '2026-10-01') => mk(31, paid, { start_on: start });
  assert.deepEqual(pick(cardState(c31('2027-01'), '2027-02-27')), { status: 'soon', days: 1, payTarget: '2027-02', urgent: true, dueShown: '2027-02-28' });
  assert.deepEqual(pick(cardState(c31('2027-01'), '2027-02-28')), { status: 'today', days: 0, payTarget: '2027-02', urgent: true, dueShown: '2027-02-28' });
  assert.deepEqual(pick(cardState(c31('2028-01', '2027-12-01'), '2028-02-28')), { status: 'soon', days: 1, payTarget: '2028-02', urgent: true, dueShown: '2028-02-29' });
  assert.deepEqual(pick(cardState(c31('2026-12', '2026-12-01'), '2027-01-01')), { status: 'far', days: 30, payTarget: '2027-01', urgent: false, dueShown: '2027-01-31' });
});

test('cardState：paid_through 格式不合（含不存在的月份、非字串）当没还', () => {
  assert.equal(cardState(mk(15, '2026-13'), T).status, 'over');
  assert.equal(cardState(mk(15, null), T).status, 'over');
  assert.equal(cardState(mk(15, undefined), T).status, 'over');
  const y = { due_kind: 'yearly', due_month: 3, due_day: 8, paid_through: '2026-03', start_on: '2025-01-01' };
  assert.equal(cardState(y, T).status, 'over');
  assert.equal(cardState({ ...y, paid_through: '2026' }, T).status, 'far');
});

// ---- A1-0：Task 5 审核 minor 补的三个边界（护栏：程式本来就该对；期待值照设计 §6.2 手算，算法写在每条注释） ----

test('护栏 A1-0-1：还没到第一期（cur 是 null）但已提早还了第一期 → 这期还了、没有按钮、3 天内也不算快到期', () => {
  // 每月 15 号、今天＝开始日＝2026-12-13。第一期：12 月的到期日 12-15 ≥ 12-13 → '2026-12'。
  // cur：12 月的到期日 12-15 > 今天 → 退一期 '2026-11'，早于第一期 → 没有 cur（null）；next＝第一期 '2026-12'。
  // paid_through＝'2026-12' ≥ next → 「这期还了」，显示 next 的到期日 12-15，days＝15−13＝2，没有按钮、不急。
  const s = cardState(mk(15, '2026-12', { start_on: '2026-12-13' }), '2026-12-13');
  assert.equal(s.cur, null);                               // 前提：真的是 cur 为 null 这一支
  assert.equal(s.next, '2026-12');
  assert.deepEqual(pick(s), { status: 'paid', days: 2, payTarget: null, urgent: false, dueShown: '2026-12-15' });
  // 对照组：同一张卡没还 → 2 天内到期（soon）、按钮标第一期、算快到期
  assert.deepEqual(pick(cardState(mk(15, '', { start_on: '2026-12-13' }), '2026-12-13')),
    { status: 'soon', days: 2, payTarget: '2026-12', urgent: true, dueShown: '2026-12-15' });
});

test('护栏 A1-0-2：start_on＝到期日＝今天、还没还 → 第一期就是今天到期', () => {
  // 每月 5 号、开始日＝今天＝2026-12-05。第一期：12 月到期日 12-05 ≥ 开始日 12-05（等于算这一期）→ '2026-12'。
  // cur：12 月到期日 12-05 ≤ 今天 → '2026-12'，不早于第一期 → cur＝第一期；paid_through 空（''）< cur → 「今天到期」。
  // days＝今天−到期日＝0，按钮标第一期 '2026-12'，算快到期。
  const s = cardState(mk(5, '', { start_on: '2026-12-05' }), '2026-12-05');
  assert.equal(s.cur, '2026-12');                          // 前提：第一期就是 cur
  assert.deepEqual(pick(s), { status: 'today', days: 0, payTarget: '2026-12', urgent: true, dueShown: '2026-12-05' });
});

test('护栏 A1-0-3：每年规则提早还——今年已还、明年还没到 → far／soon（看天数）、按钮标明年；明年也还了 → 这期还了、没有按钮', () => {
  // (a) 每年 3 月 8 号、开始日 2025-01-01（第一期 '2025'）、今天 2026-12-05。
  //     cur：2026 的到期日 2026-03-08 ≤ 今天 → '2026'；next＝'2027'（到期日 2027-03-08）。
  //     paid_through＝'2026'：不小于 cur、也没到 next → 看天数：12-05→12-31 是 26 天＋1 月 31＋2 月 28（2027 平年）＋8＝93 天 > 3 → far。
  const y38 = (paid) => ({ due_kind: 'yearly', due_month: 3, due_day: 8, paid_through: paid, start_on: '2025-01-01' });
  assert.deepEqual(pick(cardState(y38('2026'), '2026-12-05')), { status: 'far', days: 93, payTarget: '2027', urgent: false, dueShown: '2027-03-08' });
  //     明年也标已还（paid_through＝'2027' ≥ next）→ 这期还了，显示 next 的到期日 2027-03-08（同样 93 天），没有按钮、不急。
  assert.deepEqual(pick(cardState(y38('2027'), '2026-12-05')), { status: 'paid', days: 93, payTarget: null, urgent: false, dueShown: '2027-03-08' });
  // (b) 每年 1 月 2 号、开始日 2025-06-01（第一期 '2026'）、今天 2026-12-30（跨年前几天）。
  //     cur：2026 的到期日 2026-01-02 ≤ 今天 → '2026'；next＝'2027'（到期日 2027-01-02）。
  //     paid_through＝'2026' → 看天数：12-30→12-31 是 1 天＋2＝3 天 ≤ 3 → soon、按钮标 '2027'、算快到期。
  const y12 = (paid) => ({ due_kind: 'yearly', due_month: 1, due_day: 2, paid_through: paid, start_on: '2025-06-01' });
  assert.deepEqual(pick(cardState(y12('2026'), '2026-12-30')), { status: 'soon', days: 3, payTarget: '2027', urgent: true, dueShown: '2027-01-02' });
  //     明年也还了 → 这期还了（3 天内也不急）、没有按钮。
  assert.deepEqual(pick(cardState(y12('2027'), '2026-12-30')), { status: 'paid', days: 3, payTarget: null, urgent: false, dueShown: '2027-01-02' });
});

test('护栏 A1-0-4：每年规则跨年过期——12 月 20 号到期、今天隔年 1 月 10 号、去年那期没还 → 已过 21 天、按钮标去年', () => {
  // 每年 12 月 20 号、开始日 2025-06-01（第一期 '2025'）、已还到 '2025'、今天 2027-01-10。
  // cur：2027 的到期日 2027-12-20 > 今天 → 退一期 '2026'（到期日 2026-12-20），不早于第一期；next＝'2027'。
  // paid_through＝'2025' < cur '2026' → 到期日早于今天 → 「已过」；days＝12-20→12-31 是 11 天＋10＝21；按钮标 '2026'，算快到期。
  const s = cardState({ due_kind: 'yearly', due_month: 12, due_day: 20, paid_through: '2025', start_on: '2025-06-01' }, '2027-01-10');
  assert.equal(s.cur, '2026'); assert.equal(s.next, '2027');   // 前提：跨年退回去年那期
  assert.deepEqual(pick(s), { status: 'over', days: 21, payTarget: '2026', urgent: true, dueShown: '2026-12-20' });
});
