import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { ValidationError, timeValue } from '../js/model.js';

// 合法 uuid 格式（CSV 导入只认 uuid）
const fakeUuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = () => new Date('2026-11-20T10:00:00.000Z');
async function setup() {
  let n = 0;
  const db = createMemoryDb();
  const store = createStore({ db, now, uuid: () => fakeUuid(++n) });
  await store.init();
  return { db, store };
}
const input = (o = {}) => ({ kind: 'expense', amountMinor: 1250, categoryId: 'food', occurredOn: '2026-11-20', note: '', ...o });

test('init 建默认分类且不重复', async () => {
  const { store } = await setup();
  assert.equal(store.categories('expense').length, 6);
  assert.equal(store.categories('income').length, 4);
  await store.init();
  assert.equal(store.categories('expense').length, 6);
});

test('存一笔：dirty=1、订阅通知 1 次', async () => {
  const { db, store } = await setup();
  let hits = 0;
  store.subscribe(() => hits++);
  await store.saveTransaction(input());
  assert.equal(store.transactions().length, 1);
  assert.equal((await db.getAll('transactions'))[0].dirty, 1);
  assert.equal(hits, 1);
});

test('删除与还原', async () => {
  const { db, store } = await setup();
  const t = await store.saveTransaction(input());
  await store.deleteTransaction(t.id);
  assert.equal(store.transactions().length, 0);
  assert.equal((await db.getAll('transactions'))[0].deleted, true);
  await store.restoreTransaction(t.id);
  assert.equal(store.transactions().length, 1);
  await assert.rejects(store.deleteTransaction('nope'), /找不到这笔记录/);
});

test('重复删除不写入也不通知', async () => {
  const { db, store } = await setup();
  const t = await store.saveTransaction(input());
  await store.deleteTransaction(t.id);
  const calls = db.calls.length;
  let hits = 0;
  store.subscribe(() => hits++);
  await store.deleteTransaction(t.id);
  assert.equal(db.calls.length, calls);
  assert.equal(hits, 0);
});

test('删分类后旧账单仍在、名称可查', async () => {
  const { store } = await setup();
  await store.saveTransaction(input());
  await store.deleteCategory('food');
  assert.ok(!store.categories('expense').some((c) => c.id === 'food'));
  assert.equal(store.categoryById('food').name, '餐饮');
  assert.equal(store.transactions().length, 1);
  // 旧账单用已删分类仍可编辑
  const t = store.transactions()[0];
  await store.saveTransaction(input({ id: t.id, amountMinor: 300 }));
  await assert.rejects(store.deleteCategory('nope'), /找不到这个分类/);
});

test('放回删掉的分类：照平常同步（dirty 是 1、时间变新）；没删的不写；不存在就说找不到', async () => {
  const { db, store } = await setup();
  await store.deleteCategory('food');
  const gone = store.categoryById('food');
  await store.restoreCategory('food');
  assert.ok(store.categories('expense').some((c) => c.id === 'food'));
  const saved = (await db.getAll('categories')).find((c) => c.id === 'food');
  assert.deepEqual([saved.deleted, saved.dirty], [false, 1]);
  assert.ok(saved.updated_at > gone.updated_at);
  const calls = db.calls.length;
  await store.restoreCategory('food');
  assert.equal(db.calls.length, calls);
  await assert.rejects(store.restoreCategory('nope'), /找不到这个分类/);
});

test('分类 kind 不符或不存在 → ValidationError category', async () => {
  const { store } = await setup();
  await assert.rejects(store.saveTransaction(input({ categoryId: 'salary' })), (e) => e instanceof ValidationError && e.field === 'category');
  await assert.rejects(store.saveTransaction(input({ categoryId: 'zzz' })), (e) => e.field === 'category');
});

test('write 失败：reject、快取不变、后续写入照常', async () => {
  const { db, store } = await setup();
  let hits = 0;
  store.subscribe(() => hits++);
  db.failNextWrite(new Error('quota'));
  await assert.rejects(store.saveTransaction(input()), /quota/);
  assert.equal(store.transactions().length, 0);
  assert.equal(hits, 0);
  await store.saveTransaction(input());
  assert.equal(store.transactions().length, 1);
});

test('同 id 连续 save 两次（不 await）只有一笔，created_at 不变', async () => {
  let t = Date.parse('2026-11-20T10:00:00.000Z');
  const db = createMemoryDb();
  let n = 0;
  const store = createStore({ db, now: () => new Date((t += 1000)), uuid: () => fakeUuid(++n) });
  await store.init();
  const p1 = store.saveTransaction(input({ id: fakeUuid(901) }));
  const p2 = store.saveTransaction(input({ id: fakeUuid(901), amountMinor: 500 }));
  const [a, b] = await Promise.all([p1, p2]);
  assert.equal(store.transactions().length, 1);
  assert.equal((await db.getAll('transactions')).length, 1);
  assert.equal(b.created_at, a.created_at);
  assert.ok(timeValue(b.updated_at) > timeValue(a.updated_at));
  assert.equal(store.transactions()[0].amount_minor, 500);
});

test('save 已删除纪录的 id 会复活它', async () => {
  const { store } = await setup();
  const t = await store.saveTransaction(input({ id: fakeUuid(902) }));
  await store.deleteTransaction(t.id);
  const r = await store.saveTransaction(input({ id: fakeUuid(902), amountMinor: 700 }));
  assert.equal(r.deleted, false);
  assert.equal(store.transactions().length, 1);
});

test('restoreTransaction 找不到 id → 抛错', async () => {
  const { store } = await setup();
  await assert.rejects(store.restoreTransaction('nope'), /找不到这笔记录/);
});

test('setMeta 不通知订阅者', async () => {
  const { store } = await setup();
  let hits = 0;
  store.subscribe(() => hits++);
  await store.setMeta('k', 1);
  assert.equal(hits, 0);
});

test('init 与 save 并发：快取仍含已存的纪录', async () => {
  const { store } = await setup();
  const p = store.saveTransaction(input({ id: fakeUuid(903) }));
  const q = store.init();
  await Promise.all([p, q]);
  assert.equal(store.transactions().length, 1);
});

test('applyImport 后改动 plan 不影响快取', async () => {
  const { store } = await setup();
  const p = store.previewImport('date,kind,amount,category\r\n2026-11-01,expense,10.00,餐饮\r\n');
  await store.applyImport(p.plan);
  p.plan.txs[0].note = 'hacked';
  assert.equal(store.transactions()[0].note, '');
});

test('transactions() 回传的对象不能改动快取', async () => {
  const { store } = await setup();
  await store.saveTransaction(input());
  const t = store.transactions()[0];
  assert.throws(() => { 'use strict'; t.amount_minor = 1; });
  assert.equal(store.transactions()[0].amount_minor, 1250);
});

test('saveCategory：新分类 sort 取同 kind 最大 +1（含已删除）', async () => {
  const { store } = await setup();
  await store.deleteCategory('other');
  const c = await store.saveCategory({ kind: 'expense', name: '宠物', icon: 'other' });
  assert.equal(c.sort, 6);
  const e = await store.saveCategory({ id: c.id, kind: 'expense', name: '宠物店', icon: 'other' });
  assert.equal(e.sort, 6);
  assert.equal(e.name, '宠物店');
});

test('categories()：sort 一样时照编号排（同 Telegram bot），先来后到、重新打开 App 都不会变；不一样的照旧', async () => {
  const { store, db } = await setup();
  await store.setMeta('owner_user_id', 'u-1');
  const cat = (id, sort) => ({ id, kind: 'expense', name: id, icon: 'other', sort, updated_at: '2026-12-10T00:00:00.000Z', deleted: false });
  const order = (s) => s.categories('expense').map((c) => c.id).filter((id) => id.startsWith('z-'));
  assert.equal(await store.applyRemote('categories', [cat('z-c', 6), cat('z-b', 6), cat('z-a', 9), cat('z-d', 5.5)], { owner: 'u-1' }), 4);
  assert.deepEqual(order(store), ['z-d', 'z-b', 'z-c', 'z-a']);
  const again = createStore({ db });
  await again.init();
  assert.deepEqual(order(again), ['z-d', 'z-b', 'z-c', 'z-a']);
});

test('meta 读写', async () => {
  const { store } = await setup();
  assert.equal(await store.getMeta('k'), undefined);
  await store.setMeta('k', { a: 1 });
  assert.deepEqual(await store.getMeta('k'), { a: 1 });
});

test('订阅：listener 抛错不影响 store；可取消', async () => {
  const { store } = await setup();
  const origErr = console.error; console.error = () => {};
  let hits = 0;
  try {
    store.subscribe(() => { throw new Error('boom'); });
    const off = store.subscribe(() => hits++);
    await store.saveTransaction(input());
    off();
    await store.saveTransaction(input());
  } finally { console.error = origErr; }
  assert.equal(hits, 1);
  assert.equal(store.transactions().length, 2);
});

test('previewImport(exportCSV()) → imported 0、skipped N；坏格式 throw', async () => {
  const { store } = await setup();
  await store.saveTransaction(input());
  await store.saveTransaction(input({ amountMinor: 99 }));
  const p = store.previewImport(store.exportCSV());
  assert.equal(p.imported, 0);
  assert.equal(p.skipped, 2);
  assert.equal(p.newCategoryCount, 0);
  assert.throws(() => store.previewImport('a,b\r\n1,2'), /CSV 格式不对/);
});

test('导入建新分类：分类与账单同一次 db.write', async () => {
  const { db, store } = await setup();
  const csv = 'date,kind,amount,category\r\n2026-11-01,expense,10.00,猫粮\r\n';
  const p = store.previewImport(csv);
  assert.equal(p.newCategoryCount, 1);
  assert.equal(db.calls.length, 1); // 只有 init 的默认分类，预览不写入
  const r = await store.applyImport(p.plan);
  assert.deepEqual(r, { imported: 1, skipped: 0 });
  assert.equal(db.calls.length, 2);
  assert.deepEqual(db.calls[1].sort(), ['categories', 'transactions']);
  assert.equal(store.transactions().length, 1);
  await store.applyImport({ txs: [], newCategories: [], imported: 0, skipped: 3 });
  assert.equal(db.calls.length, 2);
});

test('exportCSV 含已删分类名称', async () => {
  const { store } = await setup();
  await store.saveTransaction(input());
  await store.deleteCategory('food');
  assert.match(store.exportCSV(), /餐饮/);
});

test('db.js 可在 Node 载入', async () => {
  const m = await import('../js/db.js');
  assert.equal(typeof m.openDatabase, 'function');
});

// ---------- 一次存好几笔（圆扣一句好几笔，v6.0） ----------
test('saveTransactions：一次写进资料库、只通知一次；照写的先后排，后面的比较新', async () => {
  const { db, store } = await setup();
  let hits = 0;
  let local = 0;
  store.subscribe(() => hits++);
  store.onLocalWrite(() => local++);
  const writes = db.calls.length;
  const out = await store.saveTransactions([input({ note: '打油', byAi: true }), input({ note: 'Toll' }), input({ note: 'Mamak' })]);
  assert.deepEqual([db.calls.length - writes, hits, local], [1, 1, 1]);
  assert.deepEqual(out.map((r) => r.note), ['打油', 'Toll', 'Mamak']);
  assert.deepEqual([out[0].source, 'source' in out[1]], ['bot', false]);
  assert.deepEqual(store.transactions().map((r) => r.note), ['Mamak', 'Toll', '打油'], '同一天：最后写的在最上面');
});

test('saveTransactions：有一笔不合格，一笔都不存', async () => {
  const { db, store } = await setup();
  const writes = db.calls.length;
  await assert.rejects(store.saveTransactions([input({ note: '好的' }), input({ amountMinor: 0 })]), ValidationError);
  await assert.rejects(store.saveTransactions([input({ note: '好的' }), input({ categoryId: 'salary' })]), ValidationError);
  assert.deepEqual([store.transactions().length, db.calls.length - writes], [0, 0]);
});
