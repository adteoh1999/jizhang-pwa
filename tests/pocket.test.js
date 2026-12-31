// Pocket 第 3 段：别人的账放哪里、怎么算（js/pocket.js 纯函数＋js/store.js 的快取）。
// 最要紧的一条：别人的账绝不进 store.transactions()，首页、统计、CSV、同步都碰不到。
// 测试资料一律假店名、假名字、假 uuid。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TONES, byline, myPocketTxs, pocketTotals, pocketDays, pocketKeys, pocketMore, memberColor, periodTxs, pocketPeople, stackOrder, toneOf } from '../js/pocket.js';
import { rowsAsk } from '../js/pocket-period.js';
import { createStore } from '../js/store.js';
import { summarizeMonth } from '../js/stats.js';
import { MAX_MINOR } from '../js/money.js';
import { createMemoryDb } from './helpers/memory-db.js';

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const P2 = 'bbbbbbbb-0000-4000-8000-000000000002';
const P3 = 'cccccccc-0000-4000-8000-000000000003';
const member = (no, o = {}) => ({ no, slot: no - 1, name: `假名${no}`, me: false, owner: no === 1, left: false, spent: 0, ...o });
const pocket = (id, o = {}) => ({
  id, name: '假旅行', limit_minor: 100000, owner: true, invite: null, members: [member(1, { me: true, spent: null }), member(2, { spent: 2500 })], ...o,
});
const own = (n, o = {}) => ({
  id: U(n), kind: 'expense', amount_minor: 100, category_id: 'food', occurred_on: '2026-12-20', note: '',
  created_at: '2026-12-20T01:00:00.000Z', updated_at: '2026-12-20T01:00:00.000Z', deleted: false, dirty: 0, pocket_id: P1, ...o,
});
const theirs = (n, o = {}) => ({
  id: U(n), no: 2, amount_minor: 200, note: '假店乙', occurred_on: '2026-12-20', created_at: '2026-12-20T02:00:00.123456+00:00',
  cat_name: '餐饮', cat_icon: 'food', mark: null, ...o,
});

// ---------- 谁记的 ----------
test('byline：中日韩文字、全角标点后面不空格，其他空一格', () => {
  const cases = [
    ['我', '我记的'], ['小明', '小明记的'], ['Daniel', 'Daniel 记的'], ['さくら', 'さくら记的'], ['サリー', 'サリー记的'], ['ユキ', 'ユキ记的'], ['민수', '민수记的'],
    ['小明2', '小明2 记的'], ['小明🍋', '小明🍋 记的'], ['阿May', '阿May 记的'], ['May姐', 'May姐记的'], ['小明（爸）', '小明（爸）记的'], ['小明(爸)', '小明(爸) 记的'],
    ['𠮷', '𠮷记的'],
  ];
  for (const [name, want] of cases) assert.equal(byline(name), want);
});

// ---------- 我自己的那几笔 ----------
test('myPocketTxs：同一个 Pocket、支出、没删的才算', () => {
  const list = [
    own(1), own(2, { pocket_id: P2 }), own(3, { deleted: true }), own(4, { kind: 'income' }), own(5, { pocket_id: null }), own(6),
  ];
  const none = own(7);
  delete none.pocket_id;
  assert.deepEqual(myPocketTxs([...list, none], P1).map((t) => t.id), [U(1), U(6)]);
});

// ---------- 合计 ----------
test('pocketTotals：我的从本机算、别人的从清单拿（含已退出）；还剩可以是负的；刚好花完不算超出', () => {
  const p = pocket(P1, { limit_minor: 10000, members: [member(1, { me: true, spent: null }), member(2, { spent: 2500 }), member(3, { left: true, spent: 700 })] });
  assert.deepEqual(pocketTotals(p, [own(1), own(2, { amount_minor: 900 })]), { mine: 1000, others: 3200, spent: 4200, limit: 10000, left: 5800, over: false });
  assert.deepEqual(pocketTotals(p, [own(1, { amount_minor: 6800 })]), { mine: 6800, others: 3200, spent: 10000, limit: 10000, left: 0, over: false });
  assert.deepEqual(pocketTotals(p, [own(1, { amount_minor: 6801 })]), { mine: 6801, others: 3200, spent: 10001, limit: 10000, left: -1, over: true });
  assert.deepEqual(pocketTotals(p, []), { mine: 0, others: 3200, spent: 3200, limit: 10000, left: 6800, over: false });
});

// ---------- 分期（v4.9） ----------
const MONTH = [{ from: null, mode: 'month', starts: null, ends: null, limit_minor: 5000 }, { from: '2026-12-01', mode: 'month', starts: null, ends: null, limit_minor: 8000 }];
const TRIP = (ends = '2026-12-28') => [{ from: null, mode: 'custom', starts: '2026-12-24', ends, limit_minor: 5000 }];
const on = (n, occurred_on, o = {}) => own(n, { occurred_on, ...o });

test('pocketTotals：只算那一期——我的照日期、别人的照服务器加好的（含已退出）、额度也是那一期的', () => {
  const p = pocket(P1, { limit_minor: 8000, rules: MONTH, members: [
    member(1, { me: true, spent: null, by: null }), member(2, { spent: 2500, by: { '2026-11': 2000, '2026-12': 500 } }), member(3, { left: true, spent: 700, by: { '2026-11': 700 } }), member(4, { by: {} }),
  ] });
  const mine = [on(1, '2026-11-30'), on(2, '2026-12-01', { amount_minor: 300 }), on(3, '2027-01-01', { amount_minor: 9000 })];
  assert.deepEqual(pocketTotals(p, mine, '2026-11'), { mine: 100, others: 2700, spent: 2800, limit: 5000, left: 2200, over: false });
  assert.deepEqual(pocketTotals(p, mine, '2026-12'), { mine: 300, others: 500, spent: 800, limit: 8000, left: 7200, over: false });
  assert.deepEqual(pocketTotals(p, mine, '2026-10'), { mine: 0, others: 0, spent: 0, limit: 5000, left: 5000, over: false });
  assert.deepEqual(pocketTotals(p, mine), { mine: 9400, others: 3200, spent: 12600, limit: 8000, left: -4600, over: true }, '没说哪一期＝从头加到现在');
});

test('v4.8 存下来的旧资料（没有 rules、by）照旧当「不重新算」', () => {
  const p = pocket(P1);
  assert.deepEqual([pocketKeys(p, [on(1, '2026-11-30')]), pocketTotals(p, [on(1, '2026-11-30')], 'all').spent], [['all'], 2600]);
  assert.deepEqual(periodTxs([on(1, '2026-11-30')], [], 'all', true).length, 1);
});

test('pocketKeys：有账的期名——我的从本机算、别人的（含已退出）看服务器的；收入、删掉的不算，开始以前先买的算在那一期', () => {
  const p = (by) => pocket(P1, { rules: TRIP(), members: [member(1, { me: true, spent: null, by: null }), member(2, { by: {} }), member(3, { left: true, by })] });
  const keys = (txs, by = {}) => pocketKeys(p(by), myPocketTxs(txs, P1));
  assert.deepEqual(keys([on(1, '2026-12-25', { kind: 'income' }), on(2, '2026-12-25', { deleted: true }), on(3, '2026-12-25', { pocket_id: P2 })]), [], '里面没有账');
  assert.deepEqual(keys([on(1, '2026-10-01')]), ['2026-12-24'], '先买好的机票');
  assert.deepEqual(keys([], { '2026-12-24': 700 }), ['2026-12-24'], '只有已经退出的人记过');
  assert.deepEqual(keys([on(1, '2026-12-25'), on(2, '2026-12-30')], { '2026-12-24': 700 }), ['2026-12-24', 'next'], '不重复');
});

test('periodTxs：这一期的；要「以后的账」时才加上日期晚过这一期的，更早的永远不加', () => {
  const txs = [on(1, '2026-11-30'), on(2, '2026-12-31'), on(3, '2027-01-01'), on(4, '2027-02-01')];
  const ids = (...a) => periodTxs(...a).map((t) => Number(t.id.slice(-2)));
  assert.deepEqual([ids(txs, MONTH, '2026-12', false), ids(txs, MONTH, '2026-12', true), ids(txs, MONTH, '2026-11', false)], [[2], [2, 3, 4], [1]]);
  // 只把结束往后延：期名一样。拿现在这一期时一定连以后的一起拿，所以手机存的那份不用重拿就是对的
  const kept = [on(1, '2026-12-25'), on(2, '2026-12-30')];
  assert.deepEqual([ids(kept, TRIP(), '2026-12-24', false), ids(kept, TRIP('2026-12-31'), '2026-12-24', false)], [[1], [1, 2]]);
});

test('pocketTotals：清单里自己那格就算有数字也不算（不会算两次）', () => {
  const p = pocket(P1, { members: [member(1, { me: true, spent: 999 }), member(2, { spent: 1 })] });
  assert.equal(pocketTotals(p, [own(1)]).spent, 101);
});

test('pocketTotals：8 个人都花到最大金额，还是准确的整数', () => {
  const members = [member(1, { me: true, spent: null })];
  for (let i = 2; i <= 8; i++) members.push(member(i, { spent: MAX_MINOR * 3000 }));
  const t = pocketTotals(pocket(P1, { limit_minor: 1, members }), Array.from({ length: 3000 }, (_, i) => own(i + 1, { amount_minor: MAX_MINOR })));
  assert.equal(t.spent, MAX_MINOR * 24000);
  assert.ok(Number.isSafeInteger(t.spent) && Number.isSafeInteger(t.left));
  assert.equal(t.left, 1 - MAX_MINOR * 24000);
});

// ---------- 明细 ----------
test('pocketDays：我的和别人的合起来，照日期、记的时间新到旧，照日期分组；看得出是谁的', () => {
  const mine = [own(1, { occurred_on: '2026-12-19' }), own(2, { created_at: '2026-12-20T03:00:00.000Z' })];
  const rows = [theirs(9), theirs(8, { occurred_on: '2026-12-21', no: 3 })];
  const days = pocketDays(mine, rows, 1, 30);
  assert.deepEqual(days.map((d) => [d.date, d.items.map((t) => [t.id, t.no, t.mine])]), [
    ['2026-12-21', [[U(8), 3, false]]],
    ['2026-12-20', [[U(2), 1, true], [U(9), 2, false]]],
    ['2026-12-19', [[U(1), 1, true]]],
  ]);
  assert.equal(days[1].items[1].cat_name, '餐饮');
  assert.equal(days[1].items[0].category_id, 'food');
});

test('pocketDays：两个人同一个 id 的账两笔都在，键不一样', () => {
  const [d] = pocketDays([own(5)], [theirs(5), theirs(5, { no: 3 })], 1, 30);
  assert.equal(d.items.length, 3);
  assert.equal(new Set(d.items.map((t) => t.key)).size, 3);
});

test('pocketDays：只拿合起来的前 n 笔，不改传进来的东西', () => {
  const mine = Array.from({ length: 20 }, (_, i) => own(i + 1, { created_at: `2026-12-20T01:00:${String(i * 2).padStart(2, '0')}.000Z` }));
  const rows = Array.from({ length: 20 }, (_, i) => theirs(100 + i, { created_at: `2026-12-20T01:00:${String(i * 2 + 1).padStart(2, '0')}.000Z` }));
  const before = JSON.stringify([mine, rows]);
  const items = pocketDays(mine, rows, 1, 30).flatMap((d) => d.items);
  assert.equal(items.length, 30);
  assert.equal(items[0].id, U(119));
  assert.equal(items[1].id, U(20));
  assert.equal(items.filter((t) => t.mine).length, 15);
  assert.equal(JSON.stringify([mine, rows]), before);
  assert.equal(pocketDays([], [], 1, 30).length, 0);
});

test('pocketMore：合起来超过 n 笔、或服务器说还有 → true', () => {
  const mine = Array.from({ length: 20 }, (_, i) => own(i + 1));
  const rows = Array.from({ length: 10 }, (_, i) => theirs(100 + i));
  assert.equal(pocketMore(mine, rows, false, 30), false);
  assert.equal(pocketMore(mine, rows, false, 29), true);
  assert.equal(pocketMore(mine, rows, true, 30), true);
});

// ---------- 颜色、圆环 ----------
test('memberColor：自己一种；其他人 0–6 不重复，不管我是第几格；退出的人留着原本那一格的颜色', () => {
  for (let mySlot = 0; mySlot < 8; mySlot++) {
    const all = Array.from({ length: 8 }, (_, s) => member(s + 1, { slot: s, me: s === mySlot }));
    const me = all[mySlot];
    assert.equal(memberColor(me, me), 'me');
    assert.deepEqual(all.filter((m) => !m.me).map((m) => memberColor(m, me)), [0, 1, 2, 3, 4, 5, 6]);
  }
  const me = (slot) => member(1, { me: true, slot });
  assert.deepEqual([0, 1, 6, 7].map((slot) => memberColor(member(3, { left: true, slot }), me(0))), [0, 0, 5, 6], '退出前那一格；他的格子后来给了我也有颜色');
  assert.equal(memberColor(member(3, { left: true, slot: 7 }), me(7)), 0, '最后一格换我坐：不能跑出 0–6（没有 is-7 的颜色）');
});

// ---------- Pocket 的颜色 ----------
test('TONES：6 个颜色照用户给的顺序、名字；跟服务器收的一样', () => {
  assert.deepEqual(TONES.map((x) => [x.key, x.name]), [
    ['lemon', '柠檬'], ['aqua', '青'], ['orange', '橘'], ['lilac', '紫'], ['mint', '绿'], ['sky', '蓝'],
  ]);
  const fn = readFileSync(new URL('../supabase/functions/pocket/index.ts', import.meta.url), 'utf8').match(/^const PK_TONES = \[(.+)\];/m);
  assert.ok(fn);
  assert.deepEqual(TONES.map((x) => x.key), fn[1].split(', ').map((s) => s.slice(1, -1)));
});

test('toneOf：没有颜色、空的、这一版不认得的 → 柠檬（旧资料、以后的新颜色都不会弄坏画面）', () => {
  assert.deepEqual([{}, { color: null }, { color: 'red' }, { color: 'LILAC' }, { color: 'lilac' }, { color: 'sky' }].map(toneOf), ['lemon', 'lemon', 'lemon', 'lemon', 'lilac', 'sky']);
});

// ---------- 谁花了多少 ----------
test('pocketPeople：我第一；其他照花最多的排、一样多照加入先后；退出而且花过的最后，没花过的不列', () => {
  const p = pocket(P1, { members: [
    member(4, { spent: 500 }), member(2, { me: true, spent: null }), member(3, { spent: 900 }), member(1, { spent: 500 }),
    member(5, { left: true, spent: 100 }), member(6, { left: true, spent: 0 }), member(7, { spent: 0 }), member(8, { left: true, spent: 5000, slot: 1 }),
  ] });
  const got = pocketPeople(p, [own(1), own(2, { amount_minor: 50 })], 'all', false);
  assert.deepEqual(got.map(({ share: _share, ...m }) => m), [
    { no: 2, name: '我', color: 'me', left: false, av: undefined, spent: 150 },
    { no: 3, name: '假名3', color: 1, left: false, av: undefined, spent: 900 },
    { no: 1, name: '假名1', color: 0, left: false, av: undefined, spent: 500 },
    { no: 4, name: '假名4', color: 2, left: false, av: undefined, spent: 500 },
    { no: 7, name: '假名7', color: 5, left: false, av: undefined, spent: 0 },
    { no: 8, name: '假名8', color: 1, left: true, av: undefined, spent: 5000 },
    { no: 5, name: '假名5', color: 3, left: true, av: undefined, spent: 100 },
  ]);
  assert.equal(got.reduce((n, m) => n + m.spent, 0), pocketTotals(p, [own(1), own(2, { amount_minor: 50 })]).spent, '加起来就是合计');
  assert.deepEqual(p.members.map((m) => m.no), [4, 2, 3, 1, 5, 6, 7, 8], '不改传进来的');
});

test('pocketPeople：横条＝他占大家一共花的几成（退出的也算在一共里），不是占额度几成；都没花就是 0', () => {
  const p = pocket(P1, { limit_minor: 1, members: [member(1, { me: true, spent: null }), member(2, { spent: 600 }), member(3), member(4, { left: true, spent: 300 })] });
  assert.deepEqual(pocketPeople(p, [own(1)], 'all', false).map((m) => [m.no, m.share]), [[1, 0.1], [2, 0.6], [3, 0], [4, 0.3]]);
  assert.deepEqual(pocketPeople(pocket(P1, { members: [member(1, { me: true, spent: null }), member(2)] }), [], 'all', false).map((m) => m.share), [0, 0]);
});

test('stackOrder：没碰过的照原本先后排在前面，碰过的照先后排在后面（最后一个＝最前面那张）；不在清单里的略过；不改传进来的', () => {
  const list = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const ids = (recent) => stackOrder(list, recent).map((p) => p.id).join('');
  assert.deepEqual([[], ['a'], ['d'], ['c', 'a'], ['x', 'b'], ['d', 'c', 'b', 'a']].map(ids), ['abcd', 'bcda', 'abcd', 'bdca', 'acdb', 'dcba']);
  assert.equal(list.map((p) => p.id).join(''), 'abcd');
  assert.deepEqual(stackOrder([], ['a']), []);
});

test('rowsAsk：跟服务器拿哪一期——不重新算的不带；现在这一期存起来、多拿以后的；翻以前的不存', () => {
  const s = (key, cur, later, rules = MONTH) => rowsAsk({ rules, key, cur, later });
  assert.equal(s('all', 'all', true), undefined);
  assert.deepEqual(s('2026-12', '2026-12', true), { key: '2026-12', after: '2026-12-31', save: true });
  assert.deepEqual(s('2026-11', '2026-12', false), { key: '2026-11', after: null, save: false });
  assert.deepEqual(s('2026-12-28', '2026-12', true, [{ from: '2026-12-28', mode: 'custom', starts: '2026-12-28', ends: '2026-12-31', limit_minor: 1 }]), { key: '2026-12-28', after: '2026-12-31', save: false });
});

test('pocketPeople：眼睛关着 → 其他人只照加入先后（看顺序也猜不到谁花最多）', () => {
  const p = pocket(P1, { members: [member(1, { spent: 5 }), member(2, { me: true, spent: null }), member(3, { spent: 900 }), member(4, { left: true, spent: 1 }), member(5, { left: true, spent: 70 })] });
  assert.deepEqual(pocketPeople(p, [], 'all', true).map((m) => m.no), [2, 1, 3, 4, 5]);
  assert.deepEqual(pocketPeople(p, [], 'all', false).map((m) => m.no), [2, 3, 1, 5, 4]);
});

test('pocketPeople：分摊的名单里有他，退出了、那一期没花过也列（看得到他该付多少）', () => {
  const p = pocket(P1, { rules: MONTH, members: [member(1, { me: true, spent: null }), member(2, { left: true, spent: 0, by: {} }), member(3, { left: true, spent: 0, by: {} })] });
  assert.deepEqual(pocketPeople(p, [], '2026-12', false, { 1: 1, 2: 0 }).map((m) => m.no), [1, 2]);
});

test('pocketPeople：只看那一期——我的照日期、别人的照服务器加好的；那一期没花过的退出者不列', () => {
  const p = pocket(P1, { rules: MONTH, members: [member(1, { me: true, spent: null }), member(2, { spent: 900, by: { '2026-11': 900 } }), member(3, { left: true, spent: 7, by: { '2026-12': 7 } })] });
  const txs = [on(1, '2026-11-02'), on(2, '2026-12-05', { amount_minor: 30 })];
  assert.deepEqual(['2026-11', '2026-12'].map((k) => pocketPeople(p, txs, k, false).map((m) => [m.no, m.spent])), [[[1, 100], [2, 900]], [[1, 30], [2, 0], [3, 7]]]);
});

// ---------- 快取 ----------
const A = 'u-A';
async function setup() {
  let n = 0;
  let t = Date.parse('2026-12-22T09:00:00.000Z');
  const db = createMemoryDb();
  const make = () => createStore({ db, now: () => new Date((t += 1000)), uuid: () => U(++n) });
  const store = make();
  await store.init();
  await store.setMeta('owner_user_id', A);
  return { db, store, make };
}
const got = (id, o = {}) => ({ pocket: pocket(id, o), rows: [theirs(9)], more: false });

test('store.pockets：还没拿过 → 空的；存了清单拿得回来，重开 App、别的分页重读也在', async () => {
  const { store, make } = await setup();
  assert.deepEqual(store.pockets(), []);
  assert.equal(store.pocketById(P1), undefined);
  assert.equal(store.pocketRows(P1), null);
  const other = make();
  await other.init();
  assert.equal(await store.savePockets({ list: [pocket(P1), pocket(P2, { name: '假家用' })] }, { owner: A }), true);
  assert.deepEqual(store.pockets().map((p) => [p.id, p.name]), [[P1, '假旅行'], [P2, '假家用']]);
  assert.equal(store.pocketById(P2).name, '假家用');
  assert.equal(store.pocketRows(P1), null);
  await other.reloadFromDb();
  assert.equal(other.pockets().length, 2);
  const again = make();
  await again.init();
  assert.deepEqual(again.pockets(), [pocket(P1), pocket(P2, { name: '假家用' })]);
});

test('store.savePockets：存一个的明细 → 顺便盖掉清单里那一个；其他的不动', async () => {
  const { store } = await setup();
  await store.savePockets({ list: [pocket(P1), pocket(P2)] }, { owner: A });
  await store.savePockets({ rows: { [P2]: got(P2, { name: '假家用' }) } }, { owner: A });
  await store.savePockets({ rows: { [P1]: { ...got(P1, { limit_minor: 5 }), more: true } } }, { owner: A });
  assert.deepEqual(store.pockets().map((p) => [p.name, p.limit_minor]), [['假旅行', 5], ['假家用', 100000]]);
  const r = store.pocketRows(P1);
  assert.deepEqual([r.rows, r.more, typeof r.at], [[theirs(9, { created_at: '2026-12-20T02:00:00.123Z' })], true, 'number']);
  assert.equal(store.pocketRows(P2).more, false);
});

test('store.savePockets：别人的账的时间先整理成标准写法（iOS Safari 看不懂微秒，排序会乱）；看不懂的留原样', async () => {
  const { store } = await setup();
  await store.savePockets({ list: [pocket(P1)], rows: { [P1]: { ...got(P1), rows: [theirs(9), theirs(8, { created_at: '看不懂' })] } } }, { owner: A });
  assert.deepEqual(store.pocketRows(P1).rows.map((r) => r.created_at), ['2026-12-20T02:00:00.123Z', '看不懂']);
});

test('store.savePockets：记住这份账是哪一期的（没写的、v4.8 存的旧资料＝all，重开 App 也记得）；没给 rows＝只更新那个 Pocket，存的账不动', async () => {
  const { db, store } = await setup();
  await store.savePockets({ list: [pocket(P1), pocket(P2)], rows: { [P1]: got(P1), [P2]: { ...got(P2), key: '2026-12' } } }, { owner: A });
  assert.deepEqual([store.pocketRows(P1).key, store.pocketRows(P2).key], ['all', '2026-12']);
  const before = store.pocketRows(P2);
  await store.savePockets({ rows: { [P2]: { pocket: pocket(P2, { limit_minor: 5 }) } } }, { owner: A });
  assert.deepEqual([store.pocketRows(P2), store.pocketById(P2).limit_minor], [before, 5]);
  await store.savePockets({ list: [pocket(P1), pocket(P2)] }, { owner: A }); // 换一份清单也不会忘记
  const again = createStore({ db });
  await again.init();
  assert.deepEqual([again.pocketRows(P1).key, again.pocketRows(P2).key], ['all', '2026-12']);
  const old = await db.getMeta('pocketCache'); // v4.8 存的：没有 key 这一栏
  delete old.rows[P1].key;
  await db.write({ meta: { pocketCache: old } });
  await again.reloadFromDb();
  assert.equal(again.pocketRows(P1).key, 'all');
});

test('store.savePockets：连着叫两次（没等前一个写完）→ 后面那个接着前面的结果', async () => {
  const { store } = await setup();
  await Promise.all([
    store.savePockets({ list: [pocket(P1)] }, { owner: A }),
    store.savePockets({ rows: { [P1]: got(P1) } }, { owner: A }),
  ]);
  assert.deepEqual(store.pockets().map((p) => p.id), [P1]);
  assert.equal(store.pocketRows(P1).rows.length, 1);
});

test('store.savePockets：清单里没有了的 Pocket，明细一起删；不在清单里的明细不收（晚到的回应不会把它带回来）', async () => {
  const { db, store } = await setup();
  await store.savePockets({ list: [pocket(P1), pocket(P2)], rows: { [P1]: got(P1), [P2]: got(P2) } }, { owner: A });
  await store.savePockets({ list: [pocket(P2)] }, { owner: A });
  assert.equal(store.pocketRows(P1), null);
  assert.equal(store.pocketRows(P2).rows.length, 1);
  assert.ok(!JSON.stringify(await db.getMeta('pocketCache')).includes(P1));
  await store.savePockets({ rows: { [P1]: got(P1) } }, { owner: A });
  assert.deepEqual(store.pockets().map((p) => p.id), [P2]);
  assert.equal(store.pocketRows(P1), null);
});

test('store.savePockets：清单的 id 或名字变了才通知画面', async () => {
  const { store } = await setup();
  let n = 0;
  store.subscribe(() => { n++; });
  const save = async (x) => { n = 0; await store.savePockets(x, { owner: A }); return n; };
  assert.equal(await save({ list: [pocket(P1)] }), 1);
  assert.equal(await save({ list: [pocket(P1, { limit_minor: 7 })] }), 0);
  assert.equal(await save({ rows: { [P1]: got(P1) } }), 0);
  assert.equal(await save({ rows: { [P1]: got(P1, { name: '假露营' }) } }), 1);
  assert.equal(await save({ list: [] }), 1);
  let seen = null;
  store.subscribe(() => { seen = store.pockets().length; });
  await store.savePockets({ list: [pocket(P1)] }, { owner: A });
  assert.equal(seen, 1, '通知的时候已经是新的');
});

// ---------- 最近用过（清单怎么叠） ----------
const three = [P1, P2, P3].map((id) => pocket(id));
const stack = (store) => store.pocketStack().map((p) => p.id[0]).join('');

test('store.touchPocket：当下就排到最后（最前面那张）；清单本来的先后不变；重开 App 还在；清单里没有的不理', async () => {
  const { db, store, make } = await setup();
  await store.savePockets({ list: three }, { owner: A });
  assert.equal(stack(store), 'abc', '没碰过：照服务器的先后');
  store.touchPocket(P1);
  assert.equal(stack(store), 'bca', '不用等存好');
  store.touchPocket(P2);
  store.touchPocket('没有这个');
  assert.equal(stack(store), 'cab');
  store.touchPocket(P1);
  assert.equal(stack(store), 'cba', '再点一次：换到最前面，不会变两张');
  assert.deepEqual(store.pockets().map((p) => p.id), [P1, P2, P3]);
  assert.throws(() => { store.pocketStack()[0].name = '改掉'; }, TypeError, '给出去的不能改');
  await store.setMeta('等前面的写完', 1);
  assert.deepEqual((await db.getMeta('pocketCache')).recent, [P2, P1]);
  const again = make();
  await again.init();
  assert.equal(stack(again), 'cba');
});

test('更新前就存着的清单（没有「最近用过」）：照原本的先后，点了照样换到前面', async () => {
  const { db, store, make } = await setup();
  await store.savePockets({ list: three }, { owner: A });
  const { recent: _recent, ...v52 } = await db.getMeta('pocketCache');
  await db.write({ meta: { pocketCache: v52 } });
  const again = make();
  await again.init();
  assert.equal(stack(again), 'abc');
  again.touchPocket(P1);
  assert.equal(stack(again), 'bca');
});

test('store.touchPocket：重新拿清单、拿账都还记得；不在清单里的清掉（再出现也不算用过）', async () => {
  const { db, store } = await setup();
  await store.savePockets({ list: three }, { owner: A });
  store.touchPocket(P1);
  store.touchPocket(P2);
  await store.savePockets({ rows: { [P3]: got(P3) } }, { owner: A });
  assert.equal(stack(store), 'cab');
  await store.savePockets({ list: [three[0], three[2]] }, { owner: A });
  assert.equal(stack(store), 'ca');
  assert.deepEqual((await db.getMeta('pocketCache')).recent, [P1]);
  await store.savePockets({ list: three }, { owner: A });
  assert.equal(stack(store), 'bca');
});

test('store.touchPocket：清单正在写进资料库的时候点的，两边都留着', async () => {
  const { db, store, make } = await setup();
  await store.savePockets({ list: three }, { owner: A });
  const { write } = db;
  db.write = async (x) => { db.write = write; store.touchPocket(P1); await write(x); };
  await store.savePockets({ list: [...three.slice(0, 2), pocket(P3, { name: '新名字' })] }, { owner: A });
  assert.equal(stack(store), 'bca');
  assert.equal(store.pocketById(P3).name, '新名字');
  await store.setMeta('等前面的写完', 1);
  const again = make();
  await again.init();
  assert.deepEqual([stack(again), again.pocketById(P3).name], ['bca', '新名字']);
});

test('记过账也算用过：新的一笔、把一笔换进去（通知画面的那一刻就排好了）；只改金额、拿出来、别台手机同步下来的都不算', async () => {
  const { store } = await setup();
  await store.savePockets({ list: three }, { owner: A });
  let seen = '';
  store.subscribe(() => { seen = stack(store); });
  const input = { kind: 'expense', amountMinor: 100, categoryId: 'food', occurredOn: '2026-12-20', note: '' };
  const a = await store.saveTransaction({ ...input, pocketId: P1 });
  assert.equal(seen, 'bca');
  const b = await store.saveTransaction(input);
  assert.equal(stack(store), 'bca');
  await store.saveTransaction({ ...input, id: b.id, pocketId: P2 });
  assert.equal(seen, 'cab');
  await store.saveTransaction({ ...input, id: a.id, amountMinor: 200 });
  await store.saveTransaction({ ...input, id: a.id, pocketId: null });
  await store.applyRemote('transactions', [{ ...own(70), pocket_id: P3 }], { owner: A });
  assert.equal(store.transactions().length, 3);
  assert.equal(stack(store), 'cab');
  await store.deleteTransaction(a.id);
  await store.saveTransaction({ ...input, pocketId: P3 });
  assert.equal(stack(store), 'abc');
  await store.deleteTransaction(b.id);
  await store.restoreTransaction(b.id);
  await store.saveTransaction({ ...input, kind: 'income', categoryId: 'salary', pocketId: P1 });
  assert.equal(stack(store), 'abc', '删掉、撤销、收入都不算');
});

test('账没存成（别的分页换了账本）：照样说没存成，不会因为换顺序多丢别的错', async () => {
  const { db, store } = await setup();
  await store.savePockets({ list: three }, { owner: A });
  await db.write({ meta: { ledgerId: '别的分页' } });
  const keep = console.error;
  console.error = () => {};
  try {
    await assert.rejects(store.saveTransaction({ kind: 'expense', amountMinor: 100, categoryId: 'food', occurredOn: '2026-12-20', note: '', pocketId: P1 }), { name: 'LedgerChanged' });
    await new Promise((r) => { setImmediate(r); });
  } finally { console.error = keep; }
  assert.equal((await db.getMeta('pocketCache')).recent.length, 0);
});

test('最近用过跟着账本走：换账号、登出就没有了，晚到的那一笔不会写回去；别的分页换了账本不丢错', async () => {
  for (const how of ['reset', 'wipe']) {
    const { db, store } = await setup();
    await store.savePockets({ list: three }, { owner: A });
    const done = how === 'reset' ? store.resetForAccount('u-B') : store.wipeLocal();
    store.touchPocket(P1);
    await done;
    await store.setMeta('等前面的写完', 1);
    assert.equal((await db.getMeta('pocketCache')) ?? null, null, how);
    assert.deepEqual(store.pocketStack(), [], how);
  }
  const { db, store } = await setup();
  await store.savePockets({ list: three }, { owner: A });
  await db.write({ meta: { ledgerId: '别的分页' } });
  const keep = console.error;
  const logs = [];
  console.error = (...x) => { logs.push(x.join(' ')); };
  try { store.touchPocket(P1); await store.getMeta('ledgerId'); await new Promise((r) => { setImmediate(r); }); } finally { console.error = keep; }
  assert.equal((await db.getMeta('pocketCache')).recent.length, 0, '没写进别人的账本');
  assert.deepEqual(logs, ['[pocket] 最近用过没存好：MetaMismatch']);
});

test('store.savePockets：换了账号（或没说是谁）→ 回 null、什么都不写', async () => {
  const { db, store } = await setup();
  await store.savePockets({ list: [pocket(P1)] }, { owner: A });
  const n = db.calls.length;
  assert.equal(await store.savePockets({ list: [] }, { owner: 'u-B' }), null);
  assert.equal(await store.savePockets({ list: [] }), null);
  assert.equal(db.calls.length, n);
  assert.equal(store.pockets().length, 1);
});

test('换账号、登出清空 → pockets 是空的（通知画面的那一刻就已经空了），资料库里也没有', async () => {
  for (const how of ['reset', 'wipe']) {
    const { db, store, make } = await setup();
    await store.savePockets({ list: [pocket(P1)], rows: { [P1]: got(P1) } }, { owner: A });
    let seen = -1;
    store.subscribe(() => { seen = store.pockets().length; });
    if (how === 'reset') await store.resetForAccount('u-B'); else await store.wipeLocal();
    assert.equal(seen, 0, how);
    assert.deepEqual(store.pockets(), [], how);
    assert.equal(store.pocketRows(P1), null, how);
    assert.equal((await db.getMeta('pocketCache')) ?? null, null, how);
    assert.equal(await store.savePockets({ list: [pocket(P1)] }, { owner: A }), null, `${how}：晚到的回应不写`);
    const again = make();
    await again.init();
    assert.deepEqual(again.pockets(), [], how);
  }
});

test('快取绑账本：资料库里那份不是目前账本的 → 当没有', async () => {
  const { db, store, make } = await setup();
  await store.savePockets({ list: [pocket(P1)] }, { owner: A });
  await db.write({ meta: { pocketCache: { ...(await db.getMeta('pocketCache')), ledgerId: 'old' } } });
  const again = make();
  await again.init();
  assert.deepEqual(again.pockets(), []);
});

test('写入失败 → 记忆体里的不变', async () => {
  const { db, store } = await setup();
  await store.savePockets({ list: [pocket(P1)] }, { owner: A });
  db.failNextWrite(new Error('满了'));
  await assert.rejects(() => store.savePockets({ list: [] }, { owner: A }), /满了/);
  assert.equal(store.pockets().length, 1);
});

test('别人的账不进 store.transactions()、本月合计、待上传、CSV', async () => {
  const { store } = await setup();
  await store.saveTransaction({ kind: 'expense', amountMinor: 100, categoryId: 'food', occurredOn: '2026-12-20', note: '我的', pocketId: P1 });
  const csv = store.exportCSV();
  await store.savePockets({ list: [pocket(P1)], rows: { [P1]: got(P1) } }, { owner: A });
  assert.equal(store.pocketRows(P1).rows.length, 1);
  assert.deepEqual(store.transactions().map((t) => t.note), ['我的']);
  assert.equal(summarizeMonth(store.transactions(), '2026-12').expense, 100);
  assert.equal(store.syncCounts().pending, 1);
  assert.equal(store.exportCSV(), csv);
});
