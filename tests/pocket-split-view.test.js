// Pocket 分摊：从一个 Pocket 变成画面要的东西（js/pocket-split.js 的后半）。名字、账都是假的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bump, dueLine, evenStart, giveItems, leaveSay, mineByPeriod, pairName, pcts, periodSplit, pillOf, rawRow, removeSay, splitCards, splitMembers, stampText, whenText,
} from '../js/pocket-split.js';

const month = { from: null, mode: 'month', starts: null, ends: null, limit_minor: 200000 };
const custom = (starts, ends, from = starts) => ({ from, mode: 'custom', starts, ends, limit_minor: 200000 });
const G = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const given = (n, from, to, v, day, at = `${day}T04:00:00+00:00`) => ({ id: G(n), from, to, v, day, at });
const NAMES = { 1: '小明', 2: '小美', 3: '阿伟', 4: 'May' };
/** by＝{ 编号: { 期名: 仙 } }（我的不用写，另外给 mineBy）。 */
function pocket({ me = 1, n = 2, by = {}, rules = [month], left = [], ...o } = {}) {
  return {
    id: 'p', name: '家用', limit_minor: 200000, owner: me === 1, rules, splits: [], given: [],
    members: Array.from({ length: n }, (_, i) => i + 1).map((no) => ({
      no, slot: no - 1, name: NAMES[no], me: no === me, owner: no === 1, left: left.includes(no), av: null,
      spent: no === me ? null : Object.values(by[no] ?? {}).reduce((a, b) => a + b, 0), by: no === me ? null : by[no] ?? {},
    })), ...o,
  };
}
const even = (from, ...nos) => ({ from, mode: 'even', w: Object.fromEntries(nos.map((no) => [no, 1])) });
const own = (from, w) => ({ from, mode: 'own', w });
const DEC = '2026-12';
const JAN = '2027-01';
const TODAY = '2027-01-05';
const at = (p, mineBy, o = {}) => splitCards(p, mineBy, { key: DEC, cur: DEC, periods: [DEC], today: '2026-12-31', shown: new Set(), olds: [], ...o });

// ---------- 资料 ----------
test('mineByPeriod：我的账一次加好每一期（下一期的、以前的各归各）', () => {
  const tx = (occurred_on, amount_minor) => ({ occurred_on, amount_minor });
  const list = [tx('2026-12-31', 100), tx('2027-01-01', 20), tx('2026-12-01', 3), tx('2027-01-31', 4)];
  assert.deepEqual(mineByPeriod([month], list), { [DEC]: 103, [JAN]: 24 });
  assert.deepEqual(mineByPeriod([], list), { all: 127 });
  assert.deepEqual(mineByPeriod([custom('2026-12-24', '2026-12-31', null)], list), { '2026-12-24': 103, next: 24 });
});

test('periodSplit：付了的跟「谁花了多少」同一个数；给过的照日期算在哪一期', () => {
  const p = pocket({ by: { 2: { [DEC]: 35000, [JAN]: 900 } }, splits: [even(null, 1, 2)], given: [given(1, 2, 1, 5000, '2026-12-30'), given(2, 2, 1, 70, '2027-01-02')] });
  const r = periodSplit(p, { [DEC]: 85000 }, DEC);
  assert.deepEqual([r.paid, r.all, r.due, r.owes, r.given.map((g) => g.id)], [{ 1: 85000, 2: 35000 }, 120000, { 1: 60000, 2: 60000 }, [[2, 1, 20000]], [G(1)]]);
  assert.equal(periodSplit(p, {}, JAN).paid[1], 0, '那一期我没花：0，不是漏掉');
});

test('periodSplit：没设、关掉、手机里存着的旧资料（没有这两栏）→ 没有卡、没有该付', () => {
  const old = pocket({ by: { 2: { [DEC]: 35000 } } });
  delete old.splits;
  delete old.given;
  for (const p of [old, pocket({ by: { 2: { [DEC]: 35000 } }, splits: [even(null, 1, 2), { from: '2026-12-01', mode: 'off', w: {} }] })]) {
    const r = periodSplit(p, { [DEC]: 85000 }, DEC);
    assert.deepEqual([r.row, r.due, r.owes, r.all], [null, {}, [], 120000]);
    assert.deepEqual(at(p, { [DEC]: 85000 }), { cards: [], between: [] });
  }
});

test('删了账号的人：名单里还有他的编号，算的时候当没有；送回服务器比对的照原样', () => {
  const p = pocket({ n: 3, by: { 2: { [DEC]: 35000 } }, splits: [even(null, 1, 2, 3)] });
  p.members = p.members.filter((m) => m.no !== 3);
  const s = periodSplit(p, { [DEC]: 85000 }, DEC);
  assert.deepEqual([s.row.w, s.due, s.owes], [{ 1: 1, 2: 1 }, { 1: 60000, 2: 60000 }, [[2, 1, 25000]]]);
  assert.equal(pillOf(p, s, DEC, DEC).text, '50 / 50');
  const { cards } = at(p, { [DEC]: 85000 });
  assert.deepEqual(cards.map((c) => c.id), ['n2-1']);
  assert.deepEqual(giveItems(p, cards[0].parts, () => 'x')[0].split, { from: null, mode: 'even', w: { 1: 1, 2: 1, 3: 1 } });
  assert.deepEqual(rawRow(p, DEC), { from: null, mode: 'even', w: { 1: 1, 2: 1, 3: 1 } });
  assert.equal(rawRow(pocket(), DEC), null);
});

test('periodSplit：退出了的人，花过的算他自己的；名单里还有他（以前的期）就照样一起分', () => {
  const p = pocket({ n: 3, left: [3], by: { 2: { [DEC]: 35000 }, 3: { [DEC]: 700 } }, splits: [even(null, 1, 2)] });
  const s = periodSplit(p, { [DEC]: 85000 }, DEC);
  assert.deepEqual([s.paid, s.all, s.due, s.owes], [{ 1: 85000, 2: 35000, 3: 700 }, 120700, { 1: 60000, 2: 60000, 3: 700 }, [[2, 1, 25000]]]);
  const was = periodSplit({ ...p, splits: [even(null, 1, 2, 3)] }, { [DEC]: 85000 }, DEC);
  assert.deepEqual([was.due, was.owes], [{ 1: 40234, 2: 40233, 3: 40233 }, [[3, 1, 39533], [2, 1, 5233]]]);
});

test('periodSplit：面板试算可以带另一份名单；看的是那一期最后一天用的那一列', () => {
  const p = pocket({ by: { 2: { [DEC]: 35000, [JAN]: 100 } }, splits: [even('2026-12-01', 1, 2), own('2027-01-01', { 1: 70, 2: 30 })] });
  assert.equal(periodSplit(p, { [DEC]: 85000 }, DEC).row.mode, 'even');
  assert.equal(periodSplit(p, {}, JAN).row.mode, 'own');
  assert.equal(periodSplit(p, {}, '2026-11').row, null);
  assert.deepEqual(periodSplit(p, { [DEC]: 85000 }, DEC, own(null, { 1: 62, 2: 38 })).owes, [[2, 1, 10600]]);
});

// ---------- 那一颗 ----------
test('pillOf：还没设、我在前面的比例、平分、按比例、有人还没算进来', () => {
  const pill = (o, rows, key = DEC, cur = DEC) => { const p = pocket({ ...o, splits: rows }); return pillOf(p, periodSplit(p, {}, key), key, cur); };
  assert.deepEqual(pill({}, []), { text: '分摊', fresh: false });
  assert.deepEqual(pill({}, [even(null, 1, 2)]), { text: '50 / 50', fresh: false });
  assert.deepEqual(pill({}, [own(null, { 1: 70, 2: 30 })]), { text: '70 / 30', fresh: false });
  assert.deepEqual(pill({ me: 2 }, [own(null, { 1: 70, 2: 30 })]), { text: '30 / 70', fresh: false });
  assert.deepEqual(pill({ n: 3 }, [even(null, 1, 2, 3)]), { text: '平分', fresh: false });
  assert.deepEqual(pill({ n: 3 }, [own(null, { 1: 40, 2: 35, 3: 25 })]), { text: '按比例', fresh: false });
  assert.deepEqual(pill({ n: 3 }, [own(null, { 1: 70, 2: 30 })]), { text: '重新设', fresh: true });
  assert.deepEqual(pill({ n: 3, me: 2 }, [own(null, { 1: 70, 2: 30 })]), { text: '30 / 70', fresh: true }, '不是建的人：没得重新设，写原本的');
  assert.deepEqual(pill({ n: 3, me: 3 }, [own(null, { 1: 70, 2: 30 })]), { text: '按比例', fresh: true });
  // 以前的期：后来才进来、那时没花过的，不叫他重新设；那时花过的要
  assert.deepEqual(pill({ n: 3 }, [own(null, { 1: 70, 2: 30 })], DEC, JAN), { text: '70 / 30', fresh: false });
  assert.deepEqual(pill({ n: 3, by: { 3: { [DEC]: 500 } } }, [own(null, { 1: 70, 2: 30 })], DEC, JAN), { text: '重新设', fresh: true });
  // 退出了一个：剩下的照 40 比 35，换算成合计 100
  assert.deepEqual(pill({ n: 3, left: [3] }, [own(null, { 1: 40, 2: 35 })]), { text: '53 / 47', fresh: false });
});

test('pcts：几 % 加起来一定是 100，差的算几成最多的（一样多算建的人）；全是 0 的当平分', () => {
  assert.deepEqual(pcts({ 1: 40, 2: 35 }, 1), { 1: 53, 2: 47 });
  assert.deepEqual(pcts({ 1: 1, 2: 1, 3: 1 }, 1), { 1: 34, 2: 33, 3: 33 });
  assert.deepEqual(pcts({ 1: 1, 2: 1, 3: 1 }, 2), { 1: 33, 2: 34, 3: 33 });
  assert.deepEqual(pcts({ 1: 0, 2: 0 }, 1), { 1: 50, 2: 50 });
  assert.deepEqual(pcts({ 1: 0, 2: 100 }, 1), { 1: 0, 2: 100 });
  assert.deepEqual(pcts({ 1: 0, 2: 10, 3: 10, 4: 10, 5: 10, 6: 10, 7: 10, 8: 10 }, 1)[1], 0, '建的人本来就是 0%：不能多出几 %，差的算几成最多的');
  assert.deepEqual(pcts({ 2: 33, 3: 33, 4: 33 }, 1), { 2: 34, 3: 33, 4: 33 }, '建的人不在名单里：编号最小的补');
  // 7 个人平分：其他人四舍五入都是 14，建的人 16；不会变成负的
  for (let n = 2; n <= 8; n += 1) {
    const v = Object.values(pcts(Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, 1])), 1));
    assert.ok(v.every((x) => x >= 0) && v.reduce((a, b) => a + b, 0) === 100, String(n));
  }
});

// ---------- 每个人那行小字 ----------
test('dueLine：该付、付清了、还没算进来；没设、没有账、退出了又不在名单里的不写', () => {
  const who = (p, mineBy, no, key = DEC, cur = DEC) => dueLine(periodSplit(p, mineBy, key), p.members.find((m) => m.no === no), key, cur);
  const base = { by: { 2: { [DEC]: 35000 } }, splits: [even(null, 1, 2)] };
  const mine = { [DEC]: 85000 };
  assert.deepEqual(who(pocket(base), mine, 2), { kind: 'due', v: 60000, x: 0.5 });
  assert.deepEqual(who(pocket({ ...base, given: [given(1, 2, 1, 25000, '2026-12-31')] }), mine, 2), { kind: 'clear', v: 60000, x: 0.5 });
  assert.deepEqual(who(pocket({ ...base, by: { 2: { [DEC]: 85000 } } }), mine, 2), { kind: 'due', v: 85000, x: 0.5 }, '本来就不差、没给过的：写该付');
  assert.equal(who(pocket({ ...base, splits: [] }), mine, 2), null);
  assert.equal(who(pocket({ splits: [even(null, 1, 2)] }), {}, 2), null, '还没有账');
  const three = { ...base, n: 3, splits: [own(null, { 1: 70, 2: 30 })] };
  assert.deepEqual(who(pocket(three), mine, 3), { kind: 'out' });
  assert.equal(who(pocket(three), mine, 3, DEC, JAN), null, '以前的期、那时没花过：不提');
  assert.deepEqual(who(pocket({ ...three, by: { ...base.by, 3: { [DEC]: 900 } } }), mine, 3, DEC, JAN), { kind: 'out' });
  assert.equal(who(pocket({ ...three, left: [3], by: { ...base.by, 3: { [DEC]: 900 } } }), mine, 3), null);
  assert.equal(who(pocket({ ...base, left: [2], splits: [even(null, 1)] }), mine, 1), null, '名单只剩自己一个：该付就是付了，不写');
  // 给过，后来又花钱：又差了，不能还写付清了
  assert.deepEqual(who(pocket({ ...base, given: [given(1, 2, 1, 25000, '2026-12-31')] }), { [DEC]: 95000 }, 2), { kind: 'due', v: 65000, x: 0.5 });
  // 补多了的人，该付会比一共花的还多：那一格停在最右边
  const over = pocket({ n: 3, by: {}, left: [3], splits: [own(null, { 1: 100, 2: 0 })], given: [given(1, 1, 3, 1000, '2026-12-31')] });
  assert.deepEqual(who(over, { [DEC]: 10000 }, 1), { kind: 'clear', v: 11000, x: 1 });
  // 给过、后来账删掉：该付不会是负的，那一格也不会跑出去
  const odd = pocket({ n: 3, by: { 2: { [DEC]: 100 } }, splits: [even(null, 1, 2)], given: [given(1, 3, 2, 90000, '2026-12-31')] });
  for (const no of [1, 2]) { const d = who(odd, {}, no); assert.ok(d.v >= 0 && d.x >= 0 && d.x <= 1); }
});

// ---------- 字 ----------
test('pairName：要补给、补给了，英文名字和中文中间空一格', () => {
  const t = (from, to, done, me = 1) => pairName(pocket({ me, n: 4 }), from, to, done);
  assert.equal(t(2, 1), '小美要补给你');
  assert.equal(t(1, 2), '你要补给小美');
  assert.equal(t(2, 3), '小美要补给阿伟');
  assert.equal(t(4, 1), 'May 要补给你');
  assert.equal(t(1, 4), '你要补给 May');
  assert.equal(t(2, 4), '小美要补给 May');
  assert.equal(t(2, 1, true), '小美补给你了');
  assert.equal(t(1, 2, true), '你补给小美了');
  assert.equal(t(1, 4, true), '你补给 May 了');
  assert.equal(t(3, 2, true), '阿伟补给小美了');
  assert.equal(t(1, 2, false, 2), '小明要补给你');
});

test('whenText：12 月、11–12 月、跨年、太久以前、自定义的上一期', () => {
  const w = (keys, { rules = [month], periods = keys.concat(JAN), cur = JAN, today = TODAY } = {}) => whenText(rules, keys, { periods, cur, today });
  assert.equal(w([DEC]), '12 月');
  assert.equal(w(['2026-11', DEC]), '11–12 月');
  assert.equal(w([DEC, '2026-10'], { periods: ['2026-10', '2026-11', DEC, JAN] }), '10–12 月', '照先后，不照送来的次序');
  assert.equal(w(['2026-11', JAN], { periods: ['2026-11', DEC, JAN, '2027-02'], cur: '2027-02', today: '2027-02-03' }), '11–1 月');
  assert.equal(w(['2026-02'], {}), '2 月');
  assert.equal(w(['2026-01'], {}), '2026 年 1 月', '跟这个月同名：写年份');
  assert.equal(w(['2026-01', DEC], {}), '以前 2 期');
  const rules = [custom('2026-12-01', '2026-12-05', null), custom('2026-12-10', '2026-12-20', '2026-12-06'), custom('2027-01-01', '2027-01-20', '2026-12-21')];
  const o = { rules, periods: rules.map((r) => r.starts), cur: '2027-01-01' };
  assert.equal(w(['2026-12-10'], o), '上一期');
  assert.equal(w(['2026-12-01'], o), '2026 年 12 月 1–5 日');
  assert.equal(w(['2026-12-01', '2026-12-10'], o), '以前 2 期');
});

// ---------- 卡 ----------
const base = { by: { 2: { [DEC]: 35000 } }, splits: [even(null, 1, 2)] };
const mine = { [DEC]: 85000 };

test('splitCards：这一期要补的一张；带着送给服务器要的东西', () => {
  const p = pocket(base);
  const { cards, between } = at(p, mine);
  assert.deepEqual(cards, [{ id: 'n2-1', done: false, from: 2, to: 1, v: 25000, text: '小美要补给你', parts: [{ key: DEC, from: 2, to: 1, v: 25000 }] }]);
  assert.deepEqual(between, []);
  let n = 0;
  assert.deepEqual(giveItems(p, cards[0].parts, () => `id${(n += 1)}`), [{ id: 'id1', key: DEC, from: 2, to: 1, v: 25000, seen: [], split: { from: null, mode: 'even', w: { 1: 1, 2: 1 } } }]);
});

test('splitCards：给了 → 印章；又花钱 → 只算新的，印章在下面；第二次写「第 2 次」', () => {
  const g1 = given(1, 2, 1, 25000, '2026-12-31');
  const one = at(pocket({ ...base, given: [g1] }), mine).cards;
  assert.deepEqual(one, [{ id: `d${G(1)}`, done: true, from: 2, to: 1, v: 25000, text: '小美补给你了 · 12 月 31 日', ids: [G(1)] }]);
  const more = at(pocket({ ...base, given: [g1] }), { [DEC]: 103000 }).cards;
  assert.deepEqual(more.map((c) => [c.id, c.v]), [['n2-1', 9000], [`d${G(1)}`, 25000]]);
  assert.deepEqual(giveItems(pocket({ ...base, given: [g1] }), more[0].parts, () => 'x')[0].seen, [G(1)], '这一对已经给过的也要带上');
  const g2 = given(2, 2, 1, 9000, '2026-12-31', '2026-12-31T05:00:00+00:00');
  const p2 = pocket({ ...base, given: [g1, g2] });
  assert.deepEqual(at(p2, { [DEC]: 103000 }).cards.map((c) => c.text), ['小美补给你了 · 12 月 31 日 · 第 2 次'], '平常只看得到最近那张');
  assert.deepEqual(at(p2, { [DEC]: 103000 }, { shown: new Set([G(1)]) }).cards.map((c) => c.text),
    ['小美补给你了 · 12 月 31 日 · 第 2 次', '小美补给你了 · 12 月 31 日'], '这次打开看过的留着，新的在上面');
});

test('splitCards：换方向以后按的也是同一对人（第 2 次）；印章写按的那天（马来西亚时间）', () => {
  const p = pocket({ ...base, splits: [own(null, { 1: 70, 2: 30 })], given: [given(1, 2, 1, 25000, '2026-12-30'), given(2, 1, 2, 24000, '2026-12-31', '2026-12-31T17:30:00+00:00')] });
  assert.deepEqual(at(p, mine, { today: TODAY }).cards.map((c) => c.text), ['你补给小美了 · 1 月 1 日 · 第 2 次']);
});

test('splitCards：别人之间的另外放，没有我的事；给了的写「补给了」', () => {
  const p = pocket({ n: 4, by: { 2: { [DEC]: 46000 }, 3: { [DEC]: 4000 }, 4: { [DEC]: 20000 } }, splits: [even(null, 1, 2, 3, 4)] });
  const a = at(p, { [DEC]: 10000 });
  assert.deepEqual(a.cards.map((c) => [c.text, c.v]), [['你要补给小美', 10000]]);
  assert.deepEqual(a.between, [{ id: 'n3-2', done: false, from: 3, to: 2, v: 16000, text: '阿伟要补给小美' }]);
  const b = at({ ...p, given: [given(1, 3, 2, 16000, '2026-12-31')] }, { [DEC]: 10000 });
  assert.deepEqual(b.between, [{ id: `d${G(1)}`, done: true, from: 3, to: 2, v: 16000, text: '阿伟补给小美了', ids: [G(1)] }]);
  const twice = { ...p, given: [given(1, 3, 2, 10000, '2026-12-30'), given(2, 3, 2, 6000, '2026-12-31')] };
  assert.deepEqual(at(twice, { [DEC]: 10000 }).between.map((c) => c.v), [6000], '一对人平常只列最近那次，跟印章一样');
  assert.deepEqual(at(twice, { [DEC]: 10000 }, { shown: new Set([G(1)]) }).between.map((c) => c.v), [10000, 6000], '这次打开看过的留着');
  assert.deepEqual(b.cards.map((c) => c.id), ['n1-2']);
});

test('splitCards：以前没给的在最上面，只在现在这一期、只列跟我有关的；翻到那一期看到它自己的', () => {
  const p = pocket({
    n: 3, by: { 2: { '2026-11': 30000, [DEC]: 0, [JAN]: 0 }, 3: { '2026-11': 0, [DEC]: 0, [JAN]: 0 } },
    splits: [even(null, 1, 2, 3)],
  });
  const periods = ['2026-11', DEC, JAN];
  const o = { key: JAN, cur: JAN, periods, today: TODAY };
  const a = at(p, { [DEC]: 6000, [JAN]: 3000 }, o);
  // 11 月：2 号花 300，1、3 号各欠她 100；12 月：我花 60，2、3 号各欠我 20
  assert.deepEqual(a.cards.map((c) => [c.id, c.text, c.v, c.parts]), [
    ['p1-2', '11–12 月，你要补给小美', 8000, [{ key: '2026-11', from: 1, to: 2, v: 10000 }, { key: DEC, from: 2, to: 1, v: 2000 }]],
    ['p3-1', '12 月，阿伟要补给你', 2000, [{ key: DEC, from: 3, to: 1, v: 2000 }]],
    ['n2-1', '小美要补给你', 1000, [{ key: JAN, from: 2, to: 1, v: 1000 }]],
    ['n3-1', '阿伟要补给你', 1000, [{ key: JAN, from: 3, to: 1, v: 1000 }]],
  ]);
  assert.deepEqual(a.between, [], '别人之间以前没给的不列');
  assert.deepEqual(at(p, { [DEC]: 6000, [JAN]: 3000 }, { ...o, key: '2026-11' }).cards.map((c) => c.text), ['你要补给小美']);
});

test('splitCards：这一期关掉分摊，以前没给的还是在', () => {
  const p = pocket({ ...base, splits: [even(null, 1, 2), { from: '2027-01-01', mode: 'off', w: {} }] });
  assert.deepEqual(at(p, mine, { key: JAN, cur: JAN, periods: [DEC, JAN], today: TODAY }).cards.map((c) => c.text), ['12 月，小美要补给你']);
});

test('splitCards：关掉分摊以后，那一期给过的也不写（没有「谁补给谁」了）；再打开又在', () => {
  const g = [given(1, 2, 1, 25000, '2026-12-31')];
  assert.deepEqual(at(pocket({ ...base, given: g, splits: [even(null, 1, 2), { from: '2026-12-01', mode: 'off', w: {} }] }), mine), { cards: [], between: [] });
  assert.equal(at(pocket({ ...base, given: g }), mine).cards.length, 1);
});

test('splitCards：三个人，各跟我一对：两张印章都看得到、不会写成第 2 次；送出去的只带同一对的', () => {
  const p = pocket({
    n: 3, by: { 2: { [DEC]: 0 }, 3: { [DEC]: 0 } }, splits: [even(null, 1, 2, 3)],
    given: [given(1, 2, 1, 3000, '2026-12-30'), given(2, 3, 1, 3000, '2026-12-31')],
  });
  const done = at(p, { [DEC]: 9000 });
  assert.deepEqual([done.cards.map((c) => c.text), done.between], [['阿伟补给你了 · 12 月 31 日', '小美补给你了 · 12 月 30 日'], []]);
  const again = at(p, { [DEC]: 18000 }).cards.filter((c) => !c.done);
  assert.deepEqual(again.map((c) => [c.from, c.v, giveItems(p, c.parts, () => 'x')[0].seen]), [[2, 3000, [G(1)]], [3, 3000, [G(2)]]]);
});

test('splitCards：以前那张盖了章，两期方向相反、后面那期比较多：写合起来是谁补给谁', () => {
  const p = pocket({ splits: [even(null, 1, 2)], given: [given(1, 1, 2, 5000, '2026-11-30', '2027-01-05T01:00:00+00:00'), given(2, 2, 1, 20000, '2026-12-31', '2027-01-05T01:00:00+00:00')] });
  const { cards } = at(p, {}, { key: JAN, cur: JAN, periods: ['2026-11', DEC, JAN], today: TODAY, olds: [[G(1), G(2)]] });
  assert.deepEqual(cards.filter((c) => c.id[0] === 'o').map((c) => [c.from, c.to, c.v, c.text]), [[2, 1, 15000, '11–12 月，小美补给你了 · 1 月 5 日']]);
});

test('splitCards：以前那张盖了章：这次打开留着（合成一张），下次进来没有，翻到那一期看得到', () => {
  const p = pocket({
    by: { 2: { '2026-11': 0, [DEC]: 30000 } }, splits: [even(null, 1, 2)],
    given: [given(1, 2, 1, 20000, '2026-11-30', '2027-01-05T01:00:00+00:00'), given(2, 1, 2, 5000, '2026-12-31', '2027-01-05T01:00:00+00:00')],
  });
  const by = { '2026-11': 40000, [DEC]: 20000 };
  const o = { key: JAN, cur: JAN, periods: ['2026-11', DEC, JAN], today: TODAY };
  assert.deepEqual(at(p, by, o).cards, []);
  assert.deepEqual(at(p, by, { ...o, olds: [[G(1), G(2)]] }).cards, [
    { id: `o${G(1)}`, done: true, from: 2, to: 1, v: 15000, text: '11–12 月，小美补给你了 · 1 月 5 日', ids: [G(1), G(2)] },
  ]);
  assert.deepEqual(at({ ...p, given: [] }, by, { ...o, olds: [[G(1), G(2)]] }).cards.map((c) => c.id), ['p2-1'], '改回了：印章没有，卡回来');
  assert.deepEqual(at(p, by, { ...o, key: DEC }).cards.map((c) => c.text), ['你补给小美了 · 1 月 5 日']);
});

test('stampText：还没盖章就先知道盖了会写什么（硬币飞的时候照它量位置），跟真的盖了一样', () => {
  const see = (p, mineBy, o, pick) => {
    const c = at(p, mineBy, o).cards.find((x) => !x.done && pick(x));
    const items = giveItems(p, c.parts, () => 'x').map((n, i) => ({ ...given(50 + i, n.from, n.to, n.v, n.key === o.cur ? o.today : `${n.key}-28`), at: `${o.today}T04:00:00+00:00` }));
    const now = { ...p, given: [...p.given, ...items] };
    const olds = c.id[0] === 'p' ? [items.map((g) => g.id)] : [];
    const got = splitCards(now, mineBy, { shown: new Set(), ...o, olds }).cards.find((x) => x.done && x.ids.includes(items[0].id));
    assert.equal(stampText(p, c, giveItems(p, c.parts, () => 'x')[0].seen.length + 1, o.today), got.text);
    return got.text;
  };
  const now = { key: DEC, cur: DEC, periods: [DEC], today: '2026-12-31' };
  const first = pocket({ by: { 2: { [DEC]: 35000 } }, splits: [even(null, 1, 2)] });
  assert.equal(see(first, { [DEC]: 85000 }, now, () => true), '小美补给你了 · 12 月 31 日');
  assert.equal(see({ ...first, given: [given(1, 2, 1, 25000, '2026-12-30')] }, { [DEC]: 103000 }, now, () => true), '小美补给你了 · 12 月 31 日 · 第 2 次');
  const late = { key: JAN, cur: JAN, periods: ['2026-11', DEC, JAN], today: TODAY };
  const old = pocket({ by: { 2: { '2026-11': 1000, [DEC]: 35000 } }, splits: [even(null, 1, 2)], given: [given(1, 2, 1, 100, '2026-11-30')] });
  assert.equal(see(old, { '2026-11': 9000, [DEC]: 85000 }, late, (x) => x.id[0] === 'p'), '11–12 月，小美补给你了 · 1 月 5 日', '以前的合成一张：没有第几次');
});

test('随机 400 题：以前没给的，照卡上每一期各记一笔以后，跟我有关的每一期都平了、那张卡不见；全部改回就跟原来一模一样', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const old = ['2026-10', '2026-11', DEC];
  const last = { '2026-10': '2026-10-31', '2026-11': '2026-11-30', [DEC]: '2026-12-31' };
  for (let i = 0; i < 400; i += 1) {
    const n = 2 + rnd(3);
    const spend = () => Object.fromEntries([...old, JAN].map((k) => [k, rnd(3) ? rnd(90000) : 0]));
    const p = pocket({ n, by: Object.fromEntries(Array.from({ length: n - 1 }, (_, k) => [k + 2, spend()])), splits: [even(null, ...Array.from({ length: n }, (_, k) => k + 1))] });
    const my = spend();
    const o = { key: JAN, cur: JAN, periods: [...old, JAN], today: TODAY };
    const see = (q) => at(q, my, o).cards.filter((c) => c.id[0] === 'p');
    const before = see(p);
    let id = 0;
    const paid = { ...p, given: before.flatMap((c) => giveItems(p, c.parts, () => G(id += 1)).map((g) => ({ ...given(1, g.from, g.to, g.v, last[g.key]), id: g.id }))) };
    // 另一对人之间还没给的，可能换人（每次都从最多的配起）：只看刚才按过的都清掉，总数没变
    const sumOf = (q, key) => periodSplit(q, my, key).owes.filter((x) => x[0] === 1 || x[1] === 1).reduce((s, [from, , v]) => s + (from === 1 ? v : -v), 0);
    for (const k of old) assert.ok(Math.abs(sumOf(paid, k)) <= 4 * n, JSON.stringify([i, k, p.members.map((m) => m.by), my]));
    assert.deepEqual(see({ ...paid, given: [] }), before);
  }
});

// ---------- 面板 ----------
test('splitMembers：现在这一期＝现任成员，我第一；以前的期＝那时名单里的、那时花过的（退出了的也列，后来才进来的不列）', () => {
  const nos = (o, cur) => { const p = pocket({ n: 4, me: 2, left: [3], ...o }); return splitMembers(p, periodSplit(p, {}, DEC), DEC, cur).map((m) => m.no); };
  const splits = [even(null, 1, 2, 3)];
  assert.deepEqual(nos({ splits }, DEC), [2, 1, 4]);
  assert.deepEqual(nos({ splits }, JAN), [2, 1, 3], '4 号后来才进来：列了就要分他没参与的账');
  assert.deepEqual(nos({ splits, by: { 4: { [DEC]: 500 } } }, JAN), [2, 1, 4, 3], '那一期花过的要列');
  assert.deepEqual(nos({}, JAN), [2, 1, 4], '以前没设过：看不出谁在，列现任成员');
  assert.deepEqual(nos({ splits: [even(null, 2, 3)] }, JAN), [2, 3]);
  assert.deepEqual(nos({ splits: [even(null, 3)] }, JAN), [2, 1, 4, 3], '只剩一个人分不成：列现任成员');
});

test('evenStart：从平分换到自己填，其他人是一人几成往下取 5 的倍数，剩下的算建的人', () => {
  const start = (n) => evenStart(Array.from({ length: n }, (_, i) => i + 1), 1);
  assert.deepEqual(start(3), { 1: 40, 2: 30, 3: 30 });
  assert.deepEqual(start(4), { 1: 25, 2: 25, 3: 25, 4: 25 });
  assert.deepEqual(start(6), { 1: 25, 2: 15, 3: 15, 4: 15, 5: 15, 6: 15 });
  assert.deepEqual(start(8), { 1: 30, 2: 10, 3: 10, 4: 10, 5: 10, 6: 10, 7: 10, 8: 10 });
});

test('bump：一次加减 5，建的人剩多少就让多少；剩不到 5 加剩下的，减不到 5 减到 0', () => {
  assert.deepEqual(bump({ 1: 40, 2: 30, 3: 30 }, 2, 5, 1), { 1: 35, 2: 35, 3: 30 });
  assert.deepEqual(bump({ 1: 40, 2: 30, 3: 30 }, 2, -5, 1), { 1: 45, 2: 25, 3: 30 });
  assert.deepEqual(bump({ 1: 3, 2: 67, 3: 30 }, 2, 5, 1), { 1: 0, 2: 70, 3: 30 });
  assert.deepEqual(bump({ 1: 0, 2: 70, 3: 30 }, 2, 5, 1), { 1: 0, 2: 70, 3: 30 });
  assert.deepEqual(bump({ 1: 97, 2: 3 }, 2, -5, 1), { 1: 100, 2: 0 });
});

// ---------- 退出、移出那句 ----------
test('leaveSay、removeSay：现在这一期还没结清才多一句', () => {
  const rm = (v) => `RM ${(v / 100).toFixed(2)}`;
  const p = (me, o) => pocket({ me, n: 3, by: { 1: { [DEC]: 86000 }, 2: { [DEC]: 51600 }, 3: { [DEC]: 34400 } }, splits: [even(null, 1, 2, 3)], ...o });
  const say = (me, mineV, o) => { const q = p(me, o); return leaveSay(q, periodSplit(q, { [DEC]: mineV }, DEC), rm); };
  assert.equal(say(2, 51600), '你还要补给小明 RM 57.33，退出以后就不算了。');
  assert.equal(say(2, 51600, { given: [given(1, 2, 1, 5733, '2026-12-31')] }), '');
  assert.equal(say(2, 51600, { splits: [] }), '');
  const q = p(2, { by: { 1: { [DEC]: 0 }, 3: { [DEC]: 0 } } });
  assert.equal(leaveSay(q, periodSplit(q, { [DEC]: 9000 }, DEC), rm), '小明还要补给你 RM 30.00、阿伟还要补给你 RM 30.00，退出以后就不算了。');
  const many = p(2, { by: { 1: { [DEC]: 9000 }, 3: { [DEC]: 9000 } } });
  assert.equal(leaveSay(many, periodSplit(many, {}, DEC), rm), '你还要补给小明 RM 30.00、阿伟 RM 30.00，退出以后就不算了。');
  const o = p(1);
  const s = periodSplit(o, { [DEC]: 86000 }, DEC);
  assert.equal(removeSay(o, s, 3), '阿伟的分摊还没结清，移出以后由剩下的人分。');
  const four = pocket({ n: 4, by: { 4: { [DEC]: 100 } }, splits: [even(null, 1, 2, 4)] });
  assert.equal(removeSay(four, periodSplit(four, {}, DEC), 4), 'May 的分摊还没结清，移出以后由剩下的人分。');
  assert.equal(removeSay(four, periodSplit(four, {}, DEC), 3), '');
});
