// 油站先扣 RM 200（v5.5）：哪几笔要提醒他填实际的、跟问句合在一起的清单、只改金额（js/fuel.js、store.setAmount）。资料一律假名字，绝不连网。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFuel, isFuelHold, stationOf } from '../js/fuel.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { wpFuelHold } from '../supabase/functions/_shared/wallet-parse.ts';

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const DAY = 86400000;
const A = 'u-A';
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const POCKET = 'aaaaaaaa-0000-4000-8000-000000000001';
const fuel = (n, o = {}) => ({
  id: ID(n), kind: 'expense', amount_minor: 20000, category_id: 'transport', occurred_on: '2026-12-24', note: 'FAKE SHELL · FAKEBANK · 柔佛州 FAKETOWN', deleted: false, dirty: 0,
  created_at: '2026-12-24T04:00:00.000Z', updated_at: '2026-12-24T04:00:00.000Z', source: 'bot', via: 'applepay', ...o,
});
const ask = (n) => ({ id: ID(n), ask: 'add', kind: 'expense', amount_minor: 120000, note: 'FAKE MART' });
const flush = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r)); };

async function setup({ txs = [], asks: list = [], meta = {}, now = () => NOW } = {}) {
  const db = createMemoryDb();
  await db.write({ transactions: txs, meta: { owner_user_id: A, ...meta } });
  const store = createStore({ db, now: () => new Date(NOW) });
  await store.init();
  const subs = new Set();
  const asks = { list: () => list, subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }, set(next) { list = next; for (const fn of subs) fn(list); } };
  const api = createFuel({ store, asks, now });
  const seen = [];
  api.subscribe((l) => seen.push(l.map((a) => a.id)));
  return { db, store, asks, api, seen, ids: () => api.list().map((a) => a.id) };
}
const pull = (store, rows) => store.applyRemote('transactions', rows, { owner: A });

// ---------------- 哪几笔 ----------------
test('要提醒的：Apple Pay 自动记的支出、店名是油站、还停在 RM 200.00、14 天内', () => {
  const is = (o = {}, now = NOW) => isFuelHold(fuel(1, o), now);
  assert.equal(is(), true);
  assert.deepEqual({
    tng: is({ via: 'tng' }), self: is({ via: undefined }), income: is({ kind: 'income' }), less: is({ amount_minor: 19999 }), more: is({ amount_minor: 20001 }), other: is({ note: 'FAKE CAFE · FAKEBANK' }),
    card: is({ note: 'FAKE CAFE · SHELL FAKEBANK · 柔佛州 FAKETOWN' }), empty: is({ note: '' }), odd: is({ created_at: undefined }),
  }, { tng: false, self: false, income: false, less: false, more: false, other: false, card: false, empty: false, odd: false }, '卡名、地点里有油站的字不算');
  const at = Date.parse('2026-12-24T04:00:00.000Z');
  assert.deepEqual([is({}, at), is({}, at + 14 * DAY - 1), is({}, at + 14 * DAY), is({}, at - 60000)], [true, true, false, true], '一记好就算（手机的钟慢一点也算），满 14 天不算');
  assert.deepEqual([is({ note: 'fake shell' }), is({ category_id: 'food', pocket_id: POCKET }), is({ updated_at: '2026-12-24T05:00:00.000Z' })], [true, true, true], '只改过分类、放进 Pocket 的照样提醒');
});

test('油站名单跟服务器（wallet-parse.ts）一样：同一批店名两边答案相同，名单的字也相同', () => {
  const names = [
    'FAKE SHELL', 'Shell Fake', 'FAKE PETRONAS', 'PETRON FAKE', 'fake caltex', 'BHP FAKE', 'FAKE BHPetrol', 'SHELL-FAKE STATION', 'FAKE (SHELL)', '假油站SHELL', 'BH PETROL', 'Bhpetrol', 'FAKE BH  PETROL STATION',
    'B H P FAKE', 'BHP ETROL', 'PETRO NAS FAKE', 'Pet Ron', 'CAL TEX', 'SH ELL FAKE', '_SHELL_',
    'FAKE SEASHELL CAFE', 'FAKE SHELLOUT', 'SHELL2U FAKE', 'PETRONASFAKE', 'FAKE BHPS', 'FAKE CAFE', '', 'BH FAKE', 'BH PARK', 'BH PETROLEUM FAKE', 'FAKEBH PETROL', 'BH PETROLFAKE', 'FAKE SEA SHELLS', 'BH-PETROL2U',
    '2SHELL', 'SEASHELL SHELL', 'SHELLOUT SHELL',
  ];
  const mine = names.map((n) => [n, isFuelHold(fuel(1, { note: n }), NOW)]);
  assert.deepEqual(mine, names.map((n) => [n, wpFuelHold(n, 20000)]));
  assert.equal(mine.filter(([, yes]) => yes).length, 22);
  const words = (f) => { const all = readFileSync(new URL(f, import.meta.url), 'utf8').match(/\['shell'[^\]]*\]/g); assert.equal(all?.length, 1, f); return all[0]; };
  assert.equal(words('../js/fuel.js'), words('../supabase/functions/_shared/wallet-parse.ts'));
});

test('认得出是哪个牌子：BHPetrol、BHP 是同一家，Petron 跟 Petronas 不是；不是油站就空的', () => {
  const all = { 'FAKE SHELL': 'shell', 'SH ELL FAKE': 'shell', 'Petronas Fake': 'petronas', 'PETRON FAKE': 'petron', 'Cal Tex': 'caltex', 'BHP FAKE': 'bhp', 'BHPetrol': 'bhp', 'FAKE BH  PETROL STATION': 'bhp', 'FAKE SEASHELL CAFE': '', '': '' };
  assert.deepEqual(Object.fromEntries(Object.keys(all).map((n) => [n, stationOf(n)])), all);
});

test('旧的 iPhone 也读得了：不用「前面不是…」那种写法（旧 Safari 整个档会载不进来）', () => {
  assert.doesNotMatch(readFileSync(new URL('../js/fuel.js', import.meta.url), 'utf8'), /\(\?<[!=]/);
});

// ---------------- 清单 ----------------
test('清单：问句在前、油站那几笔在后（新的先）；删掉的、改过金额的不在', async () => {
  const { ids, api } = await setup({
    asks: [ask(9)],
    txs: [fuel(1), fuel(2, { created_at: '2026-12-24T06:00:00.000Z' }), fuel(3, { deleted: true }), fuel(4, { amount_minor: 15333 })],
  });
  await flush();
  assert.deepEqual(ids(), [ID(9), ID(2), ID(1)]);
  assert.deepEqual([api.has(ID(1)), api.has(ID(9)), api.has(ID(3)), api.has(ID(4))], [true, false, false, false]);
});

test('一记好就进清单、改了金额就不见；清单真的变了才通知（别的账进来、只改分类不通知）', async () => {
  const { store, seen, ids, asks } = await setup();
  await flush();
  assert.deepEqual([ids(), seen], [[], []]);
  await pull(store, [fuel(1, { created_at: '2026-12-24T12:00:00.000Z' })]);
  assert.deepEqual([ids(), seen], [[ID(1)], [[ID(1)]]]);
  await pull(store, [fuel(2, { note: 'FAKE CAFE' })]);
  await store.recategorize(ID(1), { kind: 'expense', categoryId: 'food', ifUpdatedAt: '2026-12-24T04:00:00.000Z' });
  assert.equal(seen.length, 1);
  asks.set([ask(9)]);
  assert.deepEqual(seen.slice(1), [[ID(9), ID(1)]], '问句变了照样通知');
  await store.setAmount(ID(1), { amountMinor: 15333, ifUpdatedAt: store.transactions().find((t) => t.id === ID(1)).updated_at });
  assert.deepEqual([ids(), seen.slice(2)], [[ID(9)], [[ID(9)]]]);
});

test('同一笔也在问「要撤销吗」：只算一笔（先问撤销）；按了不撤销就轮到它', async () => {
  const { ids, api, asks } = await setup({ asks: [{ ...ask(1), ask: 'undo' }], txs: [fuel(1), fuel(2)] });
  await flush();
  assert.deepEqual([ids(), api.list()[0].ask, api.has(ID(1))], [[ID(1), ID(2)], 'undo', true]);
  asks.set([]);
  assert.deepEqual(ids(), [ID(1), ID(2)]);
});

test('取消订阅后不叫；一个画面出错不影响别的', async () => {
  const { store, api, seen } = await setup();
  await flush();
  const lines = [];
  const keep = console.warn;
  console.warn = (...a) => lines.push(a.join(' '));
  try {
    const off = api.subscribe(() => { throw new TypeError('FAKE SHELL'); });
    api.subscribe(() => seen.push('later'));
    await pull(store, [fuel(1)]);
    assert.deepEqual([seen, lines], [[[ID(1)], 'later'], ['[fuel] 画面出错：TypeError']]);
    off();
    await store.deleteTransaction(ID(1));
    assert.equal(lines.length, 1);
  } finally { console.warn = keep; }
});

// ---------------- 就是 RM 200.00 ----------------
test('按过「就是 RM 200.00」：不再提醒，重新打开也记得；别的那笔照样提醒', async () => {
  const { api, ids, seen, store, asks } = await setup({ txs: [fuel(1), fuel(2)] });
  await flush();
  await api.keep(ID(2));
  assert.deepEqual([ids(), api.has(ID(2)), seen.at(-1)], [[ID(1)], false, [ID(1)]]);
  await api.keep(ID(1));
  const again = createFuel({ store, asks, now: () => NOW });
  await flush();
  assert.deepEqual([again.list(), store.transactions().map((t) => t.amount_minor)], [[], [20000, 20000]], '两笔都记得；账没动');
});

test('这台手机换成别人的账本：「按过哪几笔」也清掉', async () => {
  const { api, store } = await setup({ txs: [fuel(1)] });
  await flush();
  await api.keep(ID(1));
  assert.deepEqual(await store.getMeta('fuelOk'), [ID(1)]);
  await store.resetForAccount('u-B');
  assert.equal(await store.getMeta('fuelOk') ?? null, null);
});

test('还没从手机读出「按过哪几笔」以前不提醒（不会先闪一下）；读不到就照样提醒；存不进就丢出来、照样提醒', async () => {
  const { store, asks } = await setup({ txs: [fuel(1)], meta: { fuelOk: [ID(1)] } });
  const { getMeta, setMeta } = store;
  let open;
  store.getMeta = () => new Promise((r) => { open = r; });
  const slow = createFuel({ store, asks, now: () => NOW });
  await flush();
  await pull(store, [fuel(7, { amount_minor: 900 })]); // 同步先到
  assert.deepEqual(slow.list(), []);
  open([]);
  await flush();
  assert.deepEqual(slow.list().map((t) => t.id), [ID(1)]);
  store.getMeta = async () => { throw new Error('x'); };
  const broken = createFuel({ store, asks, now: () => NOW });
  await flush();
  assert.equal(broken.has(ID(1)), true);
  store.setMeta = async () => { throw new TypeError('x'); };
  await assert.rejects(broken.keep(ID(1)), TypeError);
  await pull(store, [fuel(8, { amount_minor: 900 })]);
  assert.equal(broken.has(ID(1)), true, '之后又有别的账进来也照样提醒');
  Object.assign(store, { getMeta, setMeta });
  const real = createFuel({ store, asks, now: () => NOW });
  await flush();
  assert.equal(real.has(ID(1)), false, '上次按过的');
});

// ---------------- 只改金额 ----------------
test('setAmount：只有金额变，分类、日子、备注、Pocket、怎么记的都不动；会传上去', async () => {
  const before = fuel(1, { pocket_id: POCKET });
  const { store, db } = await setup({ txs: [before] });
  let local = 0;
  store.onLocalWrite(() => { local += 1; });
  const got = await store.setAmount(ID(1), { amountMinor: 15333, ifUpdatedAt: before.updated_at });
  const want = { ...before, amount_minor: 15333, dirty: 1, updated_at: new Date(NOW).toISOString() };
  assert.deepEqual({ ...got }, want);
  assert.deepEqual([await db.getAll('transactions'), local], [[want], 1]);
});

test('setAmount：同一下被改过、删了、没有那笔 → 回 null、什么都不写；分类不在这台手机上也改得了；金额不对丢错', async () => {
  const { store, db } = await setup({ txs: [fuel(1, { category_id: 'auto_applepay' }), fuel(2, { deleted: true })] });
  const at = '2026-12-24T04:00:00.000Z';
  assert.deepEqual([
    await store.setAmount(ID(1), { amountMinor: 100, ifUpdatedAt: '2026-12-24T04:00:00.001Z' }),
    await store.setAmount(ID(2), { amountMinor: 100, ifUpdatedAt: at }),
    await store.setAmount(ID(3), { amountMinor: 100, ifUpdatedAt: at }),
  ], [null, null, null]);
  await assert.rejects(store.setAmount(ID(1), { amountMinor: 0, ifUpdatedAt: at }), { name: 'ValidationError', field: 'amount' });
  assert.deepEqual((await db.getAll('transactions')).map((t) => [t.amount_minor, t.dirty]), [[20000, 0], [20000, 0]]);
  assert.equal((await store.setAmount(ID(1), { amountMinor: 4315, ifUpdatedAt: at })).category_id, 'auto_applepay');
});

test('sw.js 的离线清单有 fuel.js', () => {
  assert.match(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), /^ {2}'\.\/js\/fuel\.js',$/m);
});
