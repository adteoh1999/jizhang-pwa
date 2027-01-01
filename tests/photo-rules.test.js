// 拍单据、传截图（v6.2）：AI 看完以后，App 怎么定日期、往哪几天找「记过了」。今天＝2027-01-02。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findTwin, sameDayTwin } from '../js/note-parse.js';
import { photoDay, photoFuel, photoPlan, photoTwin } from '../js/photo-rules.js';
import { photoJudge } from '../supabase/functions/ai-photo/index.ts';
import { RECEIPTS, RECEIPTS_TODAY } from './helpers/receipts.js';

const today = RECEIPTS_TODAY;
const ok = (over = {}) => ({ state: 'paid', kind: 'expense', amount_minor: 1800, clear: true, date: '', ...over });
const plan = (over, day = null) => photoPlan(ok(over), { today, day });
let n = 0;
const tx = (over = {}) => ({ id: `t${++n}`, kind: 'expense', amount_minor: 1800, category_id: 'food', note: '', occurred_on: today, created_at: `2027-01-02T0${n % 9}:00:00.000Z`, deleted: false, ...over });

test('findTwin：同收支、同金额、那几天里没删的一笔；自己不算', () => {
  const me = { kind: 'expense', amount_minor: 1800, occurred_on: '2026-12-31' };
  const at = (day, over = {}) => tx({ occurred_on: day, ...over });
  const same = at('2026-12-31');
  assert.equal(findTwin(me, [same]), same);
  assert.equal(findTwin({ ...me, id: same.id }, [same]), null);
  assert.equal(findTwin(me, [at('2026-12-31', { deleted: true }), at('2026-12-31', { kind: 'income' }), at('2026-12-31', { amount_minor: 1801 }), at('2026-12-30'), at('2027-01-01')]), null);
  assert.equal(findTwin(me, []), null);
  // 往回看到哪一天：两头都算
  const first = at('2026-12-28');
  assert.equal(findTwin(me, [first, at('2026-12-27'), at('2027-01-01')], '2026-12-28'), first);
  assert.equal(findTwin(me, [at('2026-12-27')], '2026-12-28'), null);
});

test('findTwin：好几笔拿日期最近的，同一天拿最后记的', () => {
  const me = { kind: 'expense', amount_minor: 1800, occurred_on: '2026-12-31' };
  const old = tx({ occurred_on: '2026-12-29', created_at: '2027-01-02T09:00:00.000Z' });
  const early = tx({ occurred_on: '2026-12-30', created_at: '2026-12-30T01:00:00.000Z' });
  const late = tx({ occurred_on: '2026-12-30', created_at: '2026-12-30T02:00:00.000Z' });
  for (const list of [[old, early, late], [late, early, old]]) assert.equal(findTwin(me, list, '2026-12-28'), late);
});

test('sameDayTwin 照旧只看同一天，回有没有', () => {
  const me = tx({ occurred_on: '2026-12-31' });
  assert.equal(sameDayTwin(me, [me, tx({ occurred_on: '2026-12-31' })]), true);
  assert.equal(sameDayTwin(me, [me, tx({ occurred_on: '2026-12-30' })]), false);
});

test('付了的：照图上的日期记；那一天全部比，前后各一天只跟自动记的比', () => {
  const look = [['2026-12-31', '2026-12-31'], ['2026-12-30', '2027-01-01', true]];
  assert.deepEqual(plan({ date: '2026-12-31' }), { occurredOn: '2026-12-31', look, tip: '' });
  assert.deepEqual(plan({ date: today }, '2026-12-20'), { occurredOn: today, look: [[today, today], ['2027-01-01', '2027-01-03', true]], tip: '' });
  assert.deepEqual(plan({ date: '2026-12-31', state: 'pending' }), { occurredOn: '2026-12-31', look, tip: '' });
});

test('看不到日期、日期比今天晚：记在首页亮着的那天，往回找 3 天', () => {
  const none = { occurredOn: today, look: [['2026-12-30', today]], tip: '' };
  assert.deepEqual(plan({}), none);
  assert.deepEqual(plan({ date: '2027-01-03' }), none);
  assert.deepEqual(plan({ date: '2027-02-28' }), none);
  // 亮着的不是今天：那几天和最近 3 天都找（刚付、刚自动记的那笔在今天）
  assert.deepEqual(plan({}, '2026-12-20'), { occurredOn: '2026-12-20', look: [['2026-12-17', '2026-12-20'], ['2026-12-30', today]], tip: '' });
  assert.deepEqual(plan({ state: 'unpaid' }, '2026-12-20').look, [['2026-12-17', '2026-12-20'], ['2026-12-30', today]]);
});

test('60 天刚好还算；再早就当成看错，记在亮着的那天、说一声，图上那天也找', () => {
  assert.deepEqual(plan({ date: '2026-11-03' }), { occurredOn: '2026-11-03', look: [['2026-11-03', '2026-11-03'], ['2026-11-02', '2026-11-04', true]], tip: '' }); // 刚好 60 天
  assert.deepEqual(plan({ date: '2026-11-02' }), {
    occurredOn: today, look: [['2026-11-02', '2026-11-02'], ['2026-11-01', '2026-11-03', true], ['2026-12-30', today]], tip: '图上写 2026 年 11 月 2 日，太久了，先记在今天',
  });
  assert.equal(photoPlan(ok({ date: '2026-08-03' }), { today: '2026-12-31', day: null }).tip, '图上写 8 月 3 日，太久了，先记在今天');
  assert.equal(photoPlan(ok({ date: '2026-08-03' }), { today: '2026-12-31', day: '2026-12-20' }).tip, '图上写 8 月 3 日，太久了，先记在 12 月 20 日');
});

test('还没付的：记在亮着的那天，从单上那天一直找到今天，最多 60 天', () => {
  const un = (date, day) => plan({ state: 'unpaid', date }, day);
  assert.deepEqual(un('2026-12-28'), { occurredOn: today, look: [['2026-12-28', today]], tip: '' });
  assert.deepEqual(un('2026-12-28', '2026-12-20'), { occurredOn: '2026-12-20', look: [['2026-12-28', today]], tip: '' });
  assert.deepEqual(un('2026-11-03').look, [['2026-11-03', today]]);
  assert.deepEqual(un('2026-08-03'), { occurredOn: today, look: [['2026-11-03', today]], tip: '' });
  assert.deepEqual(un(''), { occurredOn: today, look: [['2026-12-30', today]], tip: '' });
  assert.deepEqual(un('2027-01-15'), { occurredOn: today, look: [['2026-12-30', today]], tip: '' }); // 到期日看成开单日
});

test('金额有点糊：先说这一句，不说日期', () => {
  assert.equal(plan({ clear: false, date: '2026-12-31' }).tip, '金额有点糊，看一下对不对');
  assert.equal(plan({ clear: false, date: '2026-08-03' }).tip, '金额有点糊，看一下对不对');
});

test('photoTwin：那几段日子里有一笔就是记过了，写真的日子', () => {
  const a = ok({ state: 'unpaid', amount_minor: 13245, date: '2026-12-28' });
  const paid = tx({ amount_minor: 13245, occurred_on: '2026-12-30' });
  assert.equal(photoTwin(a, photoPlan(a, { today, day: null }), [tx(), paid]), paid);
  assert.equal(photoTwin(a, photoPlan(a, { today, day: null }), [tx({ amount_minor: 13245, occurred_on: '2026-12-27' })]), null);
  const old = ok({ date: '2026-08-03' });
  const then = tx({ occurred_on: '2026-08-03' });
  assert.equal(photoTwin(old, photoPlan(old, { today, day: null }), [tx({ occurred_on: '2026-12-29' }), then]), then);
});

test('付好了的、前一天后一天：自动记的（TNG、Apple Pay）才算记过，自己写的不算；差两天的不算；同一天的先说', () => {
  const a = ok({ date: '2026-12-31' });
  const find = (...txs) => photoTwin(a, photoPlan(a, { today, day: null }), txs);
  for (const day of ['2026-12-30', '2027-01-01']) {
    for (const via of ['tng', 'applepay']) { const t = tx({ occurred_on: day, via }); assert.equal(find(t), t, `${day} ${via}`); }
    for (const own of [{}, { via: null }, { source: 'bot' }]) assert.equal(find(tx({ occurred_on: day, ...own })), null, `${day} ${JSON.stringify(own)}`);
  }
  for (const day of ['2026-12-29', '2027-01-02']) assert.equal(find(tx({ occurred_on: day, via: 'tng' })), null, day);
  const next = tx({ occurred_on: '2027-01-01', via: 'tng' });
  const same = tx({ occurred_on: '2026-12-31' });
  assert.equal(find(next, same), same);
  assert.equal(find(tx({ occurred_on: '2027-01-01', via: 'tng', amount_minor: 1801 }), tx({ occurred_on: '2027-01-01', via: 'tng', kind: 'income' })), null);
  // 还没付的照旧：单上那天的前一天不看
  const bill = ok({ state: 'unpaid', date: '2026-12-31' });
  assert.equal(photoTwin(bill, photoPlan(bill, { today, day: null }), [tx({ occurred_on: '2026-12-30', via: 'tng' })]), null);
});

// ---------------- 油站先扣了 RM 200，是哪一笔 ----------------
const hold = (o = {}) => tx({ amount_minor: 20000, category_id: 'transport', note: 'PETRONAS CONTOH · 假卡 · 假地点', via: 'applepay', occurred_on: '2026-12-31', ...o });
const gas = (o = {}, txs = [hold()], { day = null, has = () => true } = {}) => photoFuel(ok({ amount_minor: 8000, merchant: 'Petronas Fake', fuel: true, date: '2026-12-31', ...o }), { today, day }, txs, has);

test('油站：同一天、前后一天的那笔；差两天的不算；同一天的先；单据比 200 少才算', () => {
  for (const day of ['2026-12-30', '2026-12-31', '2027-01-01']) { const t = hold({ occurred_on: day }); assert.equal(gas({}, [t]), t, day); }
  for (const day of ['2026-12-29', '2027-01-02']) assert.equal(gas({}, [hold({ occurred_on: day })]), null, day);
  const [next, same] = [hold({ occurred_on: '2027-01-01' }), hold()];
  assert.equal(gas({}, [next, same]), same);
  assert.deepEqual([19999, 20000, 20001].map((n) => gas({ amount_minor: n }) !== null), [true, false, false]);
  assert.equal(gas({ kind: 'income' }), null);
  assert.equal(gas({}, [hold()], { has: () => false }), null, '填过了、按过「就是 RM 200.00」的不算');
  assert.equal(gas({}, [hold({ amount_minor: 7500 })]), null, '别的手机刚填好、清单还没更新');
  assert.equal(gas({ state: 'unpaid' }, [hold({ occurred_on: '2026-12-30' })])?.occurred_on, '2026-12-30', '看成还没付的，找的日子也一样');
  assert.equal(gas({ state: 'unpaid' }, [hold({ occurred_on: today })]), null);
});

test('油站：AI 说是加油才找；两边都认得出牌子的要同一个牌子，认不出的不管', () => {
  const at = (note) => [hold({ note: `${note} · 假卡` })];
  const yes = (merchant, note, fuel = true) => gas({ merchant, fuel }, at(note)) !== null;
  assert.deepEqual([yes('Shell Fake', 'SHELL FAKE'), yes('BHPetrol Fake', 'BHP FAKE'), yes('B H Petrol', 'FAKE BHP'), yes('petronas', 'PETRONAS FAKE')], [true, true, true, true]);
  assert.deepEqual([yes('Shell Fake', 'PETRONAS FAKE'), yes('Petron Fake', 'PETRONAS FAKE'), yes('Petronas Fake', 'PETRON FAKE')], [false, false, false], '牌子不同');
  assert.deepEqual(['Stesen Minyak Contoh', '', 'Kedai Contoh'].map((m) => yes(m, 'PETRONAS FAKE')), [true, true, true]);
  assert.deepEqual(['Petronas Fake', 'Stesen Minyak Contoh', 'Toll Fake', ''].map((m) => yes(m, 'PETRONAS FAKE', false)), [false, false, false, false], '在油站买水、Toll、停车');
  const [shell, petronas] = [hold({ note: 'SHELL FAKE · 假卡' }), hold()];
  assert.equal(gas({}, [shell, petronas]), petronas, '同一天两家：拿牌子一样的');
  assert.equal(gas({}, [hold({ note: 'PETRONAS FAKE · SHELL 假卡' }), shell], {})?.note, 'PETRONAS FAKE · SHELL 假卡');
  assert.equal(gas({ merchant: 'Shell Fake' }, [hold({ note: 'PETRONAS FAKE · SHELL 假卡' })]), null, '卡名里的字不算牌子');
});

test('油站：单据看不到日期、日期太久，照平常的找法（亮着的那几天和最近 3 天）', () => {
  const t = hold({ occurred_on: '2026-12-30' });
  assert.equal(gas({ date: '' }, [t]), t);
  assert.equal(gas({ date: '' }, [t], { day: '2026-12-10' }), t);
  assert.equal(gas({ date: '2026-08-03' }, [t]), t);
  assert.equal(gas({ date: '' }, [hold({ occurred_on: '2026-12-29' })]), null);
});

test('photoDay：今天写「今天」，其他写真的日子；太久又不同年才写年份', () => {
  assert.equal(photoDay(today, today), '今天');
  assert.equal(photoDay('2027-01-01', today), '1 月 1 日');
  assert.equal(photoDay('2026-12-30', today), '12 月 30 日');
  assert.equal(photoDay('2026-08-03', today), '2026 年 8 月 3 日');
  assert.equal(photoDay('2026-08-03', '2026-12-31'), '8 月 3 日');
});

test('31 张：记的日期、金额、收支都照那张写的；同一笔再传，20 张都说记过了；那天油站先扣了 RM 200 的，只有加油的两张会问', () => {
  const cats = [['food', 'expense'], ['shopping', 'expense'], ['transport', 'expense'], ['bills', 'expense'], ['other', 'expense'], ['other_income', 'income']].map(([id, kind]) => ({ id, name: id, kind }));
  const seen = { ok: 0, hold: 0, no: 0 };
  const asks = [];
  for (const [name, raw, want] of RECEIPTS) {
    const a = photoJudge(raw, cats);
    seen[want.r] += 1;
    if (want.r === 'no') { assert.deepEqual(a, { r: 'no', why: want.why }, name); continue; }
    const p = photoPlan(a, { today, day: null });
    assert.equal(a.amount_minor, want.minor, name);
    assert.equal(photoTwin(a, p, [tx()]), null, name);
    if (photoFuel(a, { today, day: null }, [hold({ occurred_on: a.date || today })], () => true)) asks.push(name);
    if (want.r === 'hold') { assert.equal(a.state, want.hold, name); continue; }
    assert.deepEqual([a.state, a.kind, p.occurredOn, p.tip], ['paid', want.kind ?? 'expense', want.date, ''], name);
    const saved = tx({ kind: a.kind, amount_minor: a.amount_minor, occurred_on: p.occurredOn });
    assert.equal(photoTwin(a, p, [saved]), saved, name);
  }
  assert.deepEqual([seen, asks], [{ ok: 20, hold: 3, no: 8 }, ['06 油站.jpg', '31 油站 付款截图.png']]);
});
