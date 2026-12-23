// Pocket 第 3 段：别人的账放哪里、怎么算（js/pocket.js 纯函数＋js/store.js 的快取）。
// 最要紧的一条：别人的账绝不进 store.transactions()，首页、统计、CSV、同步都碰不到。
// 测试资料一律假店名、假名字、假 uuid。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byline, myPocketTxs, pocketTotals, pocketDays, pocketKeys, pocketMore, memberColor, periodTxs, pocketRing } from '../js/pocket.js';
import { createStore } from '../js/store.js';
import { summarizeMonth } from '../js/stats.js';
import { MAX_MINOR } from '../js/money.js';
import { createMemoryDb } from './helpers/memory-db.js';

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const P2 = 'bbbbbbbb-0000-4000-8000-000000000002';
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
test('memberColor：自己、已退出各一种；其他人 0–6 不重复，不管我是第几格', () => {
  for (let mySlot = 0; mySlot < 8; mySlot++) {
    const all = Array.from({ length: 8 }, (_, s) => member(s + 1, { slot: s, me: s === mySlot }));
    const me = all[mySlot];
    assert.equal(memberColor(me, me), 'me');
    assert.deepEqual(all.filter((m) => !m.me).map((m) => memberColor(m, me)), [0, 1, 2, 3, 4, 5, 6]);
  }
  assert.equal(memberColor(member(3, { left: true }), member(1, { me: true })), 'left');
});

test('pocketRing：跟首页圆环同一套数字，读屏说的是额度', () => {
  assert.deepEqual(pocketRing(100000, 42000, false), { mode: 'ratio', fill: 0.42, big: '42%', small: '已花', label: '已花掉额度的 42%' });
  assert.deepEqual(pocketRing(100000, 100, false), { mode: 'ratio', fill: 0.001, big: '<1%', small: '已花', label: '已花掉额度的不到 1%' });
  assert.deepEqual(pocketRing(100000, 0, false), { mode: 'ratio', fill: 0, big: '0%', small: '已花', label: '已花掉额度的 0%' });
  assert.deepEqual(pocketRing(100000, 100000, false), { mode: 'ratio', fill: 1, big: '100%', small: '已花', label: '已花掉额度的 100%' });
  assert.deepEqual(pocketRing(100000, 142000, false), { mode: 'over', fill: 1, big: '142%', small: '超支', label: '支出已超过额度' });
  assert.deepEqual(pocketRing(1, 142000, false), { mode: 'over', fill: 1, big: '999%+', small: '超支', label: '支出已超过额度' });
  const hidden = { mode: 'hidden', fill: 0, big: '••%', small: '已花', label: '花费比例已隐藏' };
  assert.deepEqual(pocketRing(100000, 142000, true), hidden);
  assert.deepEqual(pocketRing(100000, 1, true), hidden);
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
