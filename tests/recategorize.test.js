// AI 记账（v5.0）：账先存好，AI 后来才回分类。那笔从存好到现在没被改过，才换分类；不然答案丢掉（设计 §7）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';

const fakeUuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const input = (o = {}) => ({ kind: 'expense', amountMinor: 690, categoryId: 'other', occurredOn: '2026-12-08', note: 'Zus', byAi: true, ...o });

async function setup() {
  let n = 0;
  let t = Date.parse('2026-12-24T01:00:00.000Z');
  const db = createMemoryDb();
  const store = createStore({ db, now: () => new Date((t += 1000)), uuid: () => fakeUuid(++n) });
  await store.init();
  const row = async (id) => (await db.getAll('transactions')).find((r) => r.id === id);
  return { db, store, row };
}
const to = (tx, o = {}) => ({ kind: 'expense', categoryId: 'food', ifUpdatedAt: tx.updated_at, ...o });

test('没被改过 → 只有分类和 updated_at 变，回改好的那笔、通知画面', async () => {
  const { store, row } = await setup();
  const tx = await store.saveTransaction(input({ pocketId: P1 }));
  await store.markUploaded('transactions', [tx], [{ id: tx.id, updated_at: tx.updated_at }]);
  const before = await row(tx.id);
  let hits = 0;
  store.subscribe(() => hits++);
  const got = await store.recategorize(tx.id, to(tx));
  const after = await row(tx.id);
  assert.deepEqual({ ...got }, after);
  assert.ok(after.updated_at > before.updated_at);
  assert.deepEqual(after, { ...before, category_id: 'food', updated_at: after.updated_at, dirty: 1 });
  assert.equal(after.source, 'bot');
  assert.equal(after.pocket_id, P1);
  assert.equal(hits, 1);
});

test('AI 说是收入 → 收支、分类一起换；在 Pocket 里的跟着拿出来（收入不能在 Pocket）', async () => {
  const { store, row } = await setup();
  const tx = await store.saveTransaction(input({ pocketId: P1 }));
  await store.recategorize(tx.id, to(tx, { kind: 'income', categoryId: 'salary' }));
  const after = await row(tx.id);
  assert.deepEqual([after.kind, after.category_id, after.amount_minor, after.occurred_on, after.note], ['income', 'salary', 690, '2026-12-08', 'Zus']);
  assert.ok(!('pocket_id' in after));
});

test('Telegram、自动记来的账换分类：从哪来的还在，之前传不上去的记号清掉', async () => {
  const { db, store, row } = await setup();
  const tx = await store.saveTransaction(input());
  await db.write({ transactions: [{ ...(await row(tx.id)), via: 'tng', dirty: 0, sync_error: '23514' }] });
  await store.init();
  await store.recategorize(tx.id, to(tx));
  const after = await row(tx.id);
  assert.deepEqual([after.via, after.source, after.category_id, after.dirty], ['tng', 'bot', 'food', 1]);
  assert.ok(!after.sync_error);
});

test('改过、删了、找不到、分类不合用 → 回 null，什么都没写、不通知画面', async () => {
  const { db, store, row } = await setup();
  const tx = await store.saveTransaction(input());
  const gone = await store.saveTransaction(input());
  await store.deleteTransaction(gone.id);
  const goneNow = await row(gone.id);
  const cat = await store.saveCategory({ kind: 'expense', name: '假分类', icon: 'other' });
  await store.deleteCategory(cat.id);
  const calls = db.calls.length;
  let hits = 0;
  store.subscribe(() => hits++);
  const tries = [
    [tx.id, to(tx, { ifUpdatedAt: '2026-12-24T00:00:00.000Z' })], [tx.id, to(tx, { ifUpdatedAt: undefined })],
    [gone.id, to(gone)], [gone.id, to(goneNow)], [fakeUuid(999), to(tx)],
    [tx.id, to(tx, { categoryId: 'nope' })], [tx.id, to(tx, { categoryId: cat.id })], [tx.id, to(tx, { categoryId: 'salary' })],
  ];
  for (const [id, want] of tries) assert.equal(await store.recategorize(id, want), null, JSON.stringify([id, want]));
  assert.equal(db.calls.length, calls);
  assert.equal(hits, 0);
});

test('刚按撤销、还没写完 AI 就回来 → 还是删掉的', async () => {
  const { store, row } = await setup();
  const tx = await store.saveTransaction(input());
  const del = store.deleteTransaction(tx.id);
  assert.equal(await store.recategorize(tx.id, to(tx)), null);
  await del;
  const after = await row(tx.id);
  assert.equal(after.deleted, true);
  assert.equal(after.category_id, 'other');
});

test('刚在别处改金额、还没写完 AI 就回来 → 金额是新的，分类没被换', async () => {
  const { store, row } = await setup();
  const tx = await store.saveTransaction(input());
  const edit = store.saveTransaction({ ...input({ amountMinor: 1200 }), id: tx.id });
  assert.equal(await store.recategorize(tx.id, to(tx)), null);
  await edit;
  const after = await row(tx.id);
  assert.deepEqual([after.amount_minor, after.category_id], [1200, 'other']);
});
