// 第 4 件 Task 7：store 的「我还了」（payCard）、「改回还没还」（unpayCard）、「撤销」（revertCardChange）。
// 卡片存在 meta 的 card:<id>（值带 ledgerId）；卡片与账目一律同一次写入（db.calls 记每一次写入的键）。
// 固定 now：2026-12-05T02:00:00Z＝马来西亚 12-05 10:00（纽约还是 12-04 21:00）。每条测试用自己的时钟。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { ValidationError } from '../js/model.js';
import { paymentTxId } from '../js/cards.js';
import { cardState, todayMY } from '../js/card-periods.js';

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const L1 = 'ledger-1';
const NOW = '2026-12-05T02:00:00.000Z';
const DAY_MS = 86400000;

// 每条测试自己的时钟（不共用可变的全局时钟）
function makeClock(iso = NOW) {
  let t = Date.parse(iso);
  return { now: () => new Date(t), advance(ms) { t += ms; } };
}

// 资料库里的一张卡（同步拉回来的形状）。预设：每月 3 号到期、10-01 开始（第一期 2026-10）、已还到 11 月
// → 马来西亚 12-05 时 12 月已过、还没还（payTarget＝2026-12）
const rawCard = (id, o = {}) => ({
  id, kind: 'credit', type: '信用卡', name: 'Maybank', first4: '', last4: '1234', due_kind: 'monthly', due_month: null, due_day: 3,
  amount_minor: 125000, record_expense: true, category_id: 'bills', note: '', paid_through: '2026-11', start_on: '2026-10-01',
  sort: 0, updated_at: '2026-12-01T00:00:00.000Z', deleted: false, dirty: 0, ...o,
});
const A = U(1);
const pay = { amountMinor: 125000, categoryId: 'bills', note: 'Maybank 还款' };
// 编辑面板存卡片（到期规则不变 → paid_through、start_on 照旧）
const editInput = (o = {}) => ({
  id: A, name: 'Maybank', type: '信用卡', last4: '1234', dueKind: 'monthly', dueDay: 3,
  amountMinor: 125000, recordExpense: true, categoryId: 'bills', ...o,
});
// 那一期「我还了」先前记好的那笔（还没删）
const paidTx = (cardId, period, o = {}) => ({
  id: paymentTxId(cardId, period), kind: 'expense', amount_minor: 125000, category_id: 'bills', occurred_on: '2026-12-03',
  note: 'Maybank 还款', created_at: '2026-12-03T04:00:00.000Z', updated_at: '2026-12-03T04:00:00.000Z', deleted: false, dirty: 0, ...o,
});

// cards：init 前先写进资料库的卡（值带 ledgerId）；txs：先放好的账目
async function setup({ cards = [rawCard(A)], txs = [], clock = makeClock() } = {}) {
  const db = createMemoryDb();
  const meta = { ledgerId: L1 };
  for (const c of cards) meta[`card:${c.id}`] = { ...c, ledgerId: L1 };
  await db.write({ meta, ...(txs.length ? { transactions: txs } : {}) });
  let n = 100;
  const store = createStore({ db, now: clock.now, uuid: () => U(++n) });
  await store.init();
  return { db, store, clock };
}
// 资料库里的卡片列（拿掉值里的 ledgerId）
async function cardRow(db, id) {
  const { ledgerId: _drop, ...row } = await db.getMeta(`card:${id}`);
  return row;
}
const allTx = (db) => db.getAll('transactions');
const txRow = async (db, id) => (await allTx(db)).find((t) => t.id === id);
// before 之后每一次写入的键（排序后比，不看键的先后）
const writesSince = (db, before) => db.calls.slice(before).map((keys) => [...keys].sort());
const later = (a, b) => Date.parse(a) > Date.parse(b);
const isField = (field) => (e) => {
  assert.ok(e instanceof ValidationError, `应该是 ValidationError，实际是 ${e && e.name}：${e && e.message}`);
  assert.equal(e.field, field);
  return true;
};

// ---------- 我还了（payCard） ----------
test('只标已还：paid_through 更新、updated_at 变大、没有账目、一次写入；回 { token, tx: null }', async () => {
  const { db, store } = await setup({ cards: [rawCard(A, { sync_error: { code: '23514', at: '2026-12-02T00:00:00.000Z' } })] });
  let local = 0;
  store.onLocalWrite(() => local++);
  const before = db.calls.length;
  const res = await store.payCard(A, { period: '2026-12' });
  assert.equal(res.tx, null);
  assert.ok(res.token);
  const row = await cardRow(db, A);
  assert.ok(later(row.updated_at, '2026-12-01T00:00:00.000Z'));
  // 只改 paid_through、updated_at、dirty，拿掉 sync_error，其他栏位不动
  assert.deepEqual(row, { ...rawCard(A), paid_through: '2026-12', updated_at: NOW, dirty: 1 });
  assert.deepEqual(store.cardById(A), row);
  assert.deepEqual(await allTx(db), []);
  assert.deepEqual(writesSince(db, before), [['meta']]);
  assert.equal(local, 1);
});

test('记成支出：账目 id＝paymentTxId、没给日期 → 马来西亚当天、备注照传、跟卡片同一次写入；回 tx 是写入的那笔', async () => {
  const { db, store } = await setup();
  const before = db.calls.length;
  const res = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  const id = paymentTxId(A, '2026-12');
  assert.deepEqual(res.tx, {
    id, kind: 'expense', amount_minor: 125000, category_id: 'bills', occurred_on: '2026-12-05', note: 'Maybank 还款',
    created_at: NOW, updated_at: NOW, deleted: false, dirty: 1,
  });
  assert.ok(Object.isFrozen(res.tx));
  assert.deepEqual(await txRow(db, id), { ...res.tx });
  assert.deepEqual(store.transactions(), [res.tx]);
  assert.equal((await cardRow(db, A)).paid_through, '2026-12');
  assert.deepEqual(writesSince(db, before), [['meta', 'transactions']]);
});

test('手机时区在纽约也记马来西亚日期：now 2026-12-04T16:30Z、没给日期 → occurred_on 2026-12-05', async () => {
  // 16:30Z：UTC 与纽约都还是 12-04，马来西亚已经 12-05 00:30
  const { db, store } = await setup({ clock: makeClock('2026-12-04T16:30:00.000Z') });
  const res = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  assert.equal(res.tx.occurred_on, '2026-12-05');
  assert.equal((await txRow(db, res.tx.id)).occurred_on, '2026-12-05');
});

test('给了 occurredOn 照用', async () => {
  const { db, store } = await setup();
  const res = await store.payCard(A, { period: '2026-12', tx: { ...pay, occurredOn: '2026-12-01' } });
  assert.equal(res.tx.occurred_on, '2026-12-01');
  assert.equal((await txRow(db, res.tx.id)).occurred_on, '2026-12-01');
});

test('分类被删：一键路径 → other；strictCategory → ValidationError(category)、什么都没写', async () => {
  const [B, C, D] = [U(2), U(3), U(4)];
  const { db, store } = await setup({ cards: [rawCard(A), rawCard(B), rawCard(C), rawCard(D)] });
  await store.deleteCategory('bills');
  // 一键：分类被删 → other；收支不对（记收入却给支出分类）→ other_income；分类不存在 → other
  const a = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  assert.equal(a.tx.category_id, 'other');
  const b = await store.payCard(B, { period: '2026-12', tx: { ...pay, kind: 'income', categoryId: 'food' } });
  assert.equal(b.tx.kind, 'income');
  assert.equal(b.tx.category_id, 'other_income');
  const c = await store.payCard(C, { period: '2026-12', tx: { ...pay, categoryId: 'nope' } });
  assert.equal(c.tx.category_id, 'other');
  // 面板路径：同样三种 → ValidationError(category)，卡片与账目都没写
  const before = db.calls.length;
  const txsBefore = await allTx(db);
  await assert.rejects(store.payCard(D, { period: '2026-12', tx: { ...pay }, strictCategory: true }), isField('category'));
  await assert.rejects(store.payCard(D, { period: '2026-12', tx: { ...pay, kind: 'income', categoryId: 'food' }, strictCategory: true }), isField('category'));
  await assert.rejects(store.payCard(D, { period: '2026-12', tx: { ...pay, categoryId: 'nope' }, strictCategory: true }), isField('category'));
  assert.equal(db.calls.length, before);
  assert.deepEqual(await cardRow(db, D), rawCard(D));
  assert.deepEqual(await allTx(db), txsBefore);
  // 分类合格时面板路径照用
  const d = await store.payCard(D, { period: '2026-12', tx: { ...pay, categoryId: 'food' }, strictCategory: true });
  assert.equal(d.tx.category_id, 'food');
});

test('连按两下同一期：第二下 ValidationError(period)、账目只有一笔', async () => {
  const { db, store } = await setup();
  // 第一下还没写完就按第二下（写入队列串行：第二下看到的是第一下写完的卡）
  const [first, second] = await Promise.allSettled([
    store.payCard(A, { period: '2026-12', tx: { ...pay } }),
    store.payCard(A, { period: '2026-12', tx: { ...pay } }),
  ]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  isField('period')(second.reason);
  assert.deepEqual((await allTx(db)).map((t) => t.id), [paymentTxId(A, '2026-12')]);
  assert.equal((await cardRow(db, A)).paid_through, '2026-12');
  // 写完之后再按一下也一样
  await assert.rejects(store.payCard(A, { period: '2026-12', tx: { ...pay } }), isField('period'));
  assert.equal((await allTx(db)).length, 1);
});

test('撤销后再按同一期：同一个 id 复活（deleted false）', async () => {
  const clock = makeClock();
  const { db, store } = await setup({ clock });
  const id = paymentTxId(A, '2026-12');
  const first = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  clock.advance(5000);
  await store.revertCardChange(first.token);
  const gone = await txRow(db, id);
  assert.equal(gone.deleted, true);
  assert.equal((await cardRow(db, A)).paid_through, '2026-11');
  assert.deepEqual(store.transactions(), []);
  clock.advance(5000);
  const again = await store.payCard(A, { period: '2026-12', tx: { ...pay, amountMinor: 130000 } });
  assert.equal(again.tx.id, id);
  const back = await txRow(db, id);
  assert.equal(back.deleted, false);
  assert.equal(back.amount_minor, 130000);
  assert.equal(back.created_at, first.tx.created_at); // 同一笔复活，不是新的一笔
  assert.ok(later(back.updated_at, gone.updated_at));
  assert.equal((await allTx(db)).length, 1);
  assert.equal((await cardRow(db, A)).paid_through, '2026-12');
  // 复活那次再撤销：按之前那笔是「已删除」→ 又标删除（不是写回内容）
  await store.revertCardChange(again.token);
  assert.equal((await txRow(db, id)).deleted, true);
  assert.equal((await cardRow(db, A)).paid_through, '2026-11');
});

test('别台已记了这一期（同 id 已存在、没删）→ 这次内容覆盖；revert 写回原内容、updated_at 比还款那次大', async () => {
  const id = paymentTxId(A, '2026-12');
  // 别台记的那笔：收支、金额、分类、日期、备注五栏都跟这次不同，才看得出每一栏都写回
  const other = {
    id, kind: 'income', amount_minor: 99900, category_id: 'side', occurred_on: '2026-12-04', note: '别台记的',
    created_at: '2026-12-04T03:00:00.000Z', updated_at: '2026-12-04T03:00:00.000Z', deleted: false, dirty: 0,
  };
  const clock = makeClock();
  const { db, store } = await setup({ txs: [other], clock });
  const res = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  assert.deepEqual(res.tx, {
    ...other, kind: 'expense', amount_minor: 125000, category_id: 'bills', occurred_on: '2026-12-05', note: 'Maybank 还款',
    updated_at: NOW, dirty: 1,
  });
  assert.equal((await allTx(db)).length, 1);
  clock.advance(3000);
  const before = db.calls.length;
  await store.revertCardChange(res.token);
  const row = await txRow(db, id);
  assert.deepEqual(row, { ...other, updated_at: row.updated_at, dirty: 1 });
  assert.ok(later(row.updated_at, res.tx.updated_at));
  assert.equal((await cardRow(db, A)).paid_through, '2026-11');
  assert.deepEqual(writesSince(db, before), [['meta', 'transactions']]);
});

test('revert：卡片与账目的 updated_at 都比还款那次大、dirty 1（上传不会被服务器略过）', async () => {
  // 时钟整条都不走（同一毫秒）：还原的 updated_at 也要比当下那列大
  const { db, store } = await setup();
  const res = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  const paidCard = await cardRow(db, A);
  // 还款之后：卡片改了名（到期规则不变）；账目已经上传（dirty 0）；卡片被服务器退回、标了 sync_error
  await store.saveCard(editInput({ name: 'Maybank 白金' }));
  const renamed = await cardRow(db, A);
  assert.equal(renamed.paid_through, '2026-12');
  await store.markUploaded('transactions', await store.pendingRows('transactions'), []);
  await store.markSyncError('cards', A, '23514', renamed.updated_at);
  assert.equal((await txRow(db, res.tx.id)).dirty, 0);
  assert.ok((await cardRow(db, A)).sync_error);
  const before = db.calls.length;
  await store.revertCardChange(res.token);
  const card = await cardRow(db, A);
  assert.ok(later(card.updated_at, paidCard.updated_at));
  assert.ok(later(card.updated_at, renamed.updated_at));
  // 用当下那列（新名字）只改回 paid_through，dirty 1、拿掉 sync_error
  assert.deepEqual(card, { ...renamed, paid_through: '2026-11', updated_at: card.updated_at, dirty: 1 });
  const t = await txRow(db, res.tx.id);
  assert.equal(t.deleted, true);
  assert.equal(t.dirty, 1);
  assert.ok(later(t.updated_at, res.tx.updated_at));
  assert.deepEqual(writesSince(db, before), [['meta', 'transactions']]);
});

test('revert：卡片之后又被改过（paid_through 不是这次写的值）→ 只还原账目', async () => {
  const { db, store } = await setup();
  const res = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  // 之后改了到期日（3 号 → 10 号）：paid_through 清空、从今天重算
  await store.saveCard(editInput({ dueDay: 10 }));
  const changed = await cardRow(db, A);
  assert.equal(changed.paid_through, '');
  const before = db.calls.length;
  await store.revertCardChange(res.token);
  assert.deepEqual(await cardRow(db, A), changed);
  assert.equal((await txRow(db, res.tx.id)).deleted, true);
  assert.deepEqual(writesSince(db, before), [['transactions']]);
  // 卡片之后被删掉（paid_through 还是这次写的值）→ 卡片也不动，只还原账目（简报介面「卡片已删除 → 不动」）
  const B = U(2);
  const f = await setup({ cards: [rawCard(B)] });
  const resB = await f.store.payCard(B, { period: '2026-12', tx: { ...pay } });
  await f.store.deleteCard(B);
  const gone = await cardRow(f.db, B);
  assert.equal(gone.deleted, true);
  assert.equal(gone.paid_through, '2026-12');
  const beforeB = f.db.calls.length;
  await f.store.revertCardChange(resB.token);
  assert.deepEqual(await cardRow(f.db, B), gone);
  assert.equal((await txRow(f.db, resB.tx.id)).deleted, true);
  assert.deepEqual(writesSince(f.db, beforeB), [['transactions']]);
});

// 护栏（本来就绿）：上一条改了到期日，修正顾虑 1 之后规则比对也会挡；这条只改 paid_through，单独测「paid_through 比对」
test('护栏：到期规则没变、只有 paid_through 之后被改过（别的分页／同步）→ 卡片不动、只还原账目', async () => {
  const { db, store } = await setup();
  const res = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  const edited = { ...(await cardRow(db, A)), paid_through: '2027-01' };
  await db.write({ meta: { [`card:${A}`]: { ...edited, ledgerId: L1 } } });
  assert.equal(await store.reloadFromDb(), 'ok');
  const before = db.calls.length;
  await store.revertCardChange(res.token);
  assert.deepEqual(await cardRow(db, A), edited);
  assert.equal((await txRow(db, res.tx.id)).deleted, true);
  assert.deepEqual(writesSince(db, before), [['transactions']]);
});

// 主控裁定（Task 7 顾虑 1）：还原卡片还要到期规则（due_kind、due_month、due_day、start_on）跟动作当时一样
test('revert：改回还没还退到 "" 之后改了到期规则（paid_through 仍是 ""）→ 卡片不动、只还原账目', async () => {
  const E = U(10); // 11-04 开始、每月 3 号 → 第一期 2026-12；已还到 12 月、那期的账还在
  const clock = makeClock();
  const { db, store } = await setup({
    cards: [rawCard(E, { start_on: '2026-11-04', paid_through: '2026-12' })], txs: [paidTx(E, '2026-12')], clock,
  });
  const res = await store.unpayCard(E);
  assert.equal((await cardRow(db, E)).paid_through, '');
  const deleted = await txRow(db, paidTx(E, '2026-12').id);
  assert.equal(deleted.deleted, true);
  // 编辑面板把「每月 3 号」改成「每年 3 月 1 号」：paid_through 重设成 ''（跟这次写的值一样）、start_on 改成今天
  clock.advance(1000);
  await store.saveCard(editInput({ id: E, dueKind: 'yearly', dueMonth: 3, dueDay: 1 }));
  const changed = await cardRow(db, E);
  assert.equal(changed.paid_through, '');
  assert.equal(changed.due_kind, 'yearly');
  const before = db.calls.length;
  await store.revertCardChange(res.token);
  assert.deepEqual(await cardRow(db, E), changed); // 不会把每月的 '2026-12' 写到每年的卡上
  const t = await txRow(db, deleted.id);
  assert.deepEqual(t, { ...deleted, deleted: false, updated_at: t.updated_at });
  assert.ok(later(t.updated_at, deleted.updated_at));
  assert.deepEqual(writesSince(db, before), [['transactions']]);
});

test('revert：到期规则四个栏位（due_kind、due_month、due_day、start_on）任何一个跟动作当时不同 → 卡片不动、只还原账目；都相同 → 卡片照样改回', async () => {
  const E = U(10);
  const Y = U(12);
  const eRow = rawCard(E, { start_on: '2026-11-04', paid_through: '2026-12' }); // 每月 3 号、第一期 2026-12
  const yRow = rawCard(Y, { due_kind: 'yearly', due_month: 3, due_day: 1, start_on: '2026-01-01', paid_through: '2026' }); // 每年、第一期 2026
  // 改回还没还退到 '' 之后，别的分页／同步只改了一个栏位（paid_through 仍是 ''）：直接写资料库再 reloadFromDb。
  // patch 是 null＝对照组（什么都没改，卡片照样改回）
  const cases = [
    ['对照组', eRow, '2026-12', null],
    ['due_kind', eRow, '2026-12', { due_kind: 'none' }],
    ['due_month', yRow, '2026', { due_month: 4 }],
    ['due_day', eRow, '2026-12', { due_day: 10 }],
    ['start_on', eRow, '2026-12', { start_on: '2026-11-20' }],
  ];
  for (const [name, row, period, patch] of cases) {
    const { db, store } = await setup({ cards: [row], txs: [paidTx(row.id, period)] });
    const res = await store.unpayCard(row.id);
    const after = await cardRow(db, row.id);
    assert.equal(after.paid_through, '', name);
    const edited = { ...after, ...patch };
    await db.write({ meta: { [`card:${row.id}`]: { ...edited, ledgerId: L1 } } });
    assert.equal(await store.reloadFromDb(), 'ok', name);
    const before = db.calls.length;
    await store.revertCardChange(res.token);
    const card = await cardRow(db, row.id);
    if (patch === null) {
      assert.equal(card.paid_through, period, name);
      assert.deepEqual(writesSince(db, before), [['meta', 'transactions']], name);
    } else {
      assert.deepEqual(card, edited, name);
      assert.deepEqual(writesSince(db, before), [['transactions']], name);
    }
    assert.equal((await txRow(db, paidTx(row.id, period).id)).deleted, false, name);
  }
});

test('period 不是 payTarget（例如提早两期）→ ValidationError(period)', async () => {
  const F = U(5); // 每月 20 号、已还到 11 月 → 马来西亚 12-05 时 12 月还没到期（payTarget＝2026-12）
  const fRow = rawCard(F, { due_day: 20 });
  const { db, store } = await setup({ cards: [fRow] });
  assert.equal(cardState(store.cardById(F), '2026-12-05').payTarget, '2026-12');
  const before = db.calls.length;
  for (const period of ['2027-01', '2027-02', '2026-11', '2026-10', '2026', '', undefined, null, 'abc']) {
    await assert.rejects(store.payCard(F, { period, tx: { ...pay } }), isField('period'), `period=${String(period)}`);
  }
  await assert.rejects(store.payCard(F), isField('period'));
  assert.equal(db.calls.length, before);
  assert.deepEqual(await cardRow(db, F), fRow);
  assert.deepEqual(await allTx(db), []);
});

test('「这期还了」的卡（payTarget null）：任何 period 都 ValidationError(period)、卡片与账目都没写（r3 用户 23:4x）', async () => {
  const P = U(6); // 每月 20 号、已还到 12 月（这一期提早还了）→ 「这期还了」
  const N = U(7); // 没设到期日
  const pRow = rawCard(P, { due_day: 20, paid_through: '2026-12' });
  const nRow = rawCard(N, { due_kind: 'none', due_day: null, paid_through: '' });
  const { db, store } = await setup({ cards: [pRow, nRow] });
  assert.equal(cardState(store.cardById(P), '2026-12-05').status, 'paid');
  assert.equal(cardState(store.cardById(P), '2026-12-05').payTarget, null);
  assert.equal(cardState(store.cardById(N), '2026-12-05').payTarget, null);
  const before = db.calls.length;
  for (const period of ['2026-12', '2027-01', '2026-11', '2027', '', undefined, null]) {
    await assert.rejects(store.payCard(P, { period, tx: { ...pay } }), isField('period'), `P period=${String(period)}`);
    await assert.rejects(store.payCard(N, { period, tx: { ...pay } }), isField('period'), `N period=${String(period)}`);
  }
  assert.equal(db.calls.length, before);
  assert.deepEqual(await cardRow(db, P), pRow);
  assert.deepEqual(await cardRow(db, N), nRow);
  assert.deepEqual(await allTx(db), []);
});

test('还没到期的这一期提早还（far → next）：paid_through＝next、账目 id 用 next；之后同一张再按 → ValidationError(period)', async () => {
  const F = U(5); // 每月 20 号、已还到 11 月：12 月还没到期
  const { db, store } = await setup({ cards: [rawCard(F, { due_day: 20 })] });
  const st = cardState(store.cardById(F), '2026-12-05');
  assert.equal(st.status, 'far');
  assert.equal(st.next, '2026-12');
  const res = await store.payCard(F, { period: '2026-12', tx: { ...pay } });
  assert.equal(res.tx.id, paymentTxId(F, '2026-12'));
  assert.equal((await cardRow(db, F)).paid_through, '2026-12');
  const before = db.calls.length;
  await assert.rejects(store.payCard(F, { period: '2027-01', tx: { ...pay } }), isField('period'));
  await assert.rejects(store.payCard(F, { period: '2026-12', tx: { ...pay } }), isField('period'));
  assert.equal(db.calls.length, before);
  assert.equal((await allTx(db)).length, 1);
});

test('到期日当天已还：再按 → ValidationError(period)；隔天（now 往后一天）payTarget＝下一期、可以按', async () => {
  const T = U(8); // 每月 5 号到期：马来西亚 12-05 就是到期日
  const clock = makeClock();
  const { db, store } = await setup({ cards: [rawCard(T, { due_day: 5 })], clock });
  assert.equal(cardState(store.cardById(T), '2026-12-05').status, 'today');
  await store.payCard(T, { period: '2026-12' });
  const before = db.calls.length;
  for (const period of ['2026-12', '2027-01']) {
    await assert.rejects(store.payCard(T, { period, tx: { ...pay } }), isField('period'), `period=${period}`);
  }
  assert.equal(db.calls.length, before);
  clock.advance(DAY_MS); // 马来西亚 12-06 10:00
  assert.equal(cardState(store.cardById(T), todayMY(clock.now())).payTarget, '2027-01');
  const res = await store.payCard(T, { period: '2027-01', tx: { ...pay } });
  assert.equal(res.tx.id, paymentTxId(T, '2027-01'));
  assert.equal(res.tx.occurred_on, '2026-12-06');
  assert.equal((await cardRow(db, T)).paid_through, '2027-01');
});

test('过期三期：payTarget 是最近一期、只记一笔', async () => {
  const O = U(9); // 每月 3 号、已还到 9 月 → 10、11、12 月都过了还没还
  const { db, store } = await setup({ cards: [rawCard(O, { start_on: '2026-08-01', paid_through: '2026-09' })] });
  const st = cardState(store.cardById(O), '2026-12-05');
  assert.equal(st.status, 'over');
  assert.equal(st.payTarget, '2026-12');
  for (const period of ['2026-10', '2026-11']) {
    await assert.rejects(store.payCard(O, { period, tx: { ...pay } }), isField('period'), `period=${period}`);
  }
  const res = await store.payCard(O, { period: '2026-12', tx: { ...pay } });
  assert.equal(res.tx.id, paymentTxId(O, '2026-12'));
  assert.equal((await cardRow(db, O)).paid_through, '2026-12');
  assert.deepEqual((await allTx(db)).map((t) => t.id), [paymentTxId(O, '2026-12')]);
});

// ---------- 改回还没还（unpayCard） ----------
test('改回还没还：退一期、删那期的账、回 deletedTx；revert 两边还原（新的 updated_at）', async () => {
  const clock = makeClock();
  const { db, store } = await setup({ clock });
  const paid = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  // 首页改过金额：删的、回给提示条的都是当下那笔
  clock.advance(1000);
  await store.saveTransaction({ id: paid.tx.id, kind: 'expense', amountMinor: 130000, categoryId: 'bills', occurredOn: '2026-12-05', note: 'Maybank 还款' });
  clock.advance(1000);
  const before = db.calls.length;
  const res = await store.unpayCard(A);
  const card = await cardRow(db, A);
  const t = await txRow(db, paid.tx.id);
  assert.equal(card.paid_through, '2026-11');
  assert.equal(card.dirty, 1);
  assert.equal(t.deleted, true);
  assert.equal(t.amount_minor, 130000);
  assert.deepEqual(res.deletedTx, t);
  assert.ok(Object.isFrozen(res.deletedTx));
  assert.equal(res.deletedTx.category_id, 'bills');
  assert.ok(res.token);
  assert.deepEqual(writesSince(db, before), [['meta', 'transactions']]);
  assert.deepEqual(store.transactions(), []);
  // 撤销（时钟没走）：卡片回 12 月、账目复活，两边都是新的修改
  const before2 = db.calls.length;
  await store.revertCardChange(res.token);
  const card2 = await cardRow(db, A);
  const t2 = await txRow(db, paid.tx.id);
  assert.deepEqual(card2, { ...card, paid_through: '2026-12', updated_at: card2.updated_at });
  assert.ok(later(card2.updated_at, card.updated_at));
  assert.deepEqual(t2, { ...t, deleted: false, updated_at: t2.updated_at });
  assert.ok(later(t2.updated_at, t.updated_at));
  assert.equal(t2.dirty, 1);
  assert.deepEqual(writesSince(db, before2), [['meta', 'transactions']]);
});

test('改回还没还：退到第一期之前 → paid_through ""', async () => {
  const E = U(10); // 11-04 才开始、每月 3 号 → 第一期是 2026-12；已还到 12 月
  const M = U(11); // 10-01 开始 → 第一期 2026-10；已还到 11 月 → 退到 10 月（就是第一期，不清空）
  const Y = U(12); // 每年 3 月 1 号、2026-01-01 开始 → 第一期 2026；已还到 2026 → 清空
  const { db, store } = await setup({
    cards: [
      rawCard(E, { start_on: '2026-11-04', paid_through: '2026-12' }),
      rawCard(M),
      rawCard(Y, { due_kind: 'yearly', due_month: 3, due_day: 1, start_on: '2026-01-01', paid_through: '2026' }),
    ],
  });
  const e = await store.unpayCard(E);
  assert.equal((await cardRow(db, E)).paid_through, '');
  assert.equal(e.deletedTx, null);
  await store.unpayCard(M);
  assert.equal((await cardRow(db, M)).paid_through, '2026-10');
  await store.unpayCard(Y);
  assert.equal((await cardRow(db, Y)).paid_through, '');
  // 清空后第一期又可以按
  assert.equal(cardState(store.cardById(E), '2026-12-05').payTarget, '2026-12');
});

test('改回还没还：那笔已经被删 → deletedTx null、只改卡片', async () => {
  const { db, store } = await setup();
  const paid = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  await store.deleteTransaction(paid.tx.id); // 首页删掉
  const deleted = await txRow(db, paid.tx.id);
  const before = db.calls.length;
  const res = await store.unpayCard(A);
  assert.equal(res.deletedTx, null);
  assert.equal((await cardRow(db, A)).paid_through, '2026-11');
  assert.deepEqual(await txRow(db, paid.tx.id), deleted);
  assert.deepEqual(writesSince(db, before), [['meta']]);
  // 撤销也只动卡片（那笔不会被复活）
  const before2 = db.calls.length;
  await store.revertCardChange(res.token);
  assert.equal((await cardRow(db, A)).paid_through, '2026-12');
  assert.deepEqual(await txRow(db, paid.tx.id), deleted);
  assert.deepEqual(writesSince(db, before2), [['meta']]);
});

test('改回还没还：paid_through 空 → ValidationError(period)', async () => {
  const row = rawCard(A, { paid_through: '' });
  const { db, store } = await setup({ cards: [row] });
  const before = db.calls.length;
  await assert.rejects(store.unpayCard(A), isField('period'));
  assert.equal(db.calls.length, before);
  assert.deepEqual(await cardRow(db, A), row);
});

// ---------- 撤销凭证（主控派工：token 不认得 → 丢错；简报清单以外多加的一条） ----------
test('撤销凭证看不懂（不是这个 store 发的）→ 丢错、什么都没写', async () => {
  const { db, store } = await setup();
  await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  const before = db.calls.length;
  for (const bad of [undefined, null, 'x', {}]) {
    await assert.rejects(store.revertCardChange(bad), Error, `token=${JSON.stringify(bad)}`);
  }
  assert.equal(db.calls.length, before);
  assert.equal((await cardRow(db, A)).paid_through, '2026-12');
});

// ---------- A0 整段审核修正 ----------
// 「看不懂的撤销凭证」那个错（拿一个不是 store 发的物件撤销一次，取它的 name 与 message 当标准）
async function unknownTokenError(store) {
  const e = await store.revertCardChange({}).then(() => null, (err) => err);
  assert.ok(e instanceof Error, '不认得的凭证应该丢错');
  return e;
}
const sameErrorAs = (ref) => (e) => {
  assert.ok(e instanceof Error, `应该丢错，实际是 ${e}`);
  assert.equal(e.name, ref.name);
  assert.equal(e.message, ref.message);
  return true;
};

// 审核 I-4：撤销成功之后凭证作废；不然「撤销 → 再按同一期」之后拿旧凭证再撤销，会把新的那次一起撤掉、把那笔标删除
test('撤销凭证只能用一次：我还了 → 撤销 → 再按同一期 → 拿旧凭证再撤销 → 丢错、卡片与账目都没变', async () => {
  const clock = makeClock();
  const { db, store } = await setup({ clock });
  const unknown = await unknownTokenError(store);
  const first = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  clock.advance(1000);
  await store.revertCardChange(first.token);
  clock.advance(1000);
  const again = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  const card = await cardRow(db, A);
  const t = await txRow(db, again.tx.id);
  assert.equal(card.paid_through, '2026-12');
  assert.equal(t.deleted, false);
  clock.advance(1000);
  const before = db.calls.length;
  await assert.rejects(store.revertCardChange(first.token), sameErrorAs(unknown));
  assert.equal(db.calls.length, before);
  assert.deepEqual(await cardRow(db, A), card);
  assert.deepEqual(await txRow(db, again.tx.id), t);
  assert.deepEqual(store.cardById(A), card);
  assert.deepEqual(store.transactions(), [t]);
  // 新的那次的凭证照样能用；用过一次也作废
  await store.revertCardChange(again.token);
  assert.equal((await cardRow(db, A)).paid_through, '2026-11');
  assert.equal((await txRow(db, again.tx.id)).deleted, true);
  const before2 = db.calls.length;
  await assert.rejects(store.revertCardChange(again.token), sameErrorAs(unknown));
  assert.equal(db.calls.length, before2);

  // 「改回还没还」的凭证也一样：改回 → 撤销 → 再改回 → 拿旧凭证再撤销 → 丢错（不会把第二次改回也撤掉）
  const f = await setup({ txs: [paidTx(A, '2026-11')], clock });
  const un1 = await f.store.unpayCard(A);
  clock.advance(1000);
  await f.store.revertCardChange(un1.token);
  assert.equal((await cardRow(f.db, A)).paid_through, '2026-11');
  clock.advance(1000);
  await f.store.unpayCard(A);
  const cardF = await cardRow(f.db, A);
  const txF = await txRow(f.db, paidTx(A, '2026-11').id);
  assert.equal(cardF.paid_through, '2026-10');
  assert.equal(txF.deleted, true);
  const beforeF = f.db.calls.length;
  await assert.rejects(f.store.revertCardChange(un1.token), sameErrorAs(unknown));
  assert.equal(f.db.calls.length, beforeF);
  assert.deepEqual(await cardRow(f.db, A), cardF);
  assert.deepEqual(await txRow(f.db, txF.id), txF);
});

// A4 附带（实作决定）：撤销这次没东西要写也算用过——不然之后状态变回来（例如又改回同一期），旧凭证还能撤到新的那次
test('撤销这次没东西要写（卡片之后改了到期规则、只标已还没记账）也算用过：再撤销 → 丢错、什么都没写', async () => {
  const { db, store } = await setup();
  const unknown = await unknownTokenError(store);
  const res = await store.payCard(A, { period: '2026-12' });
  await store.saveCard(editInput({ dueDay: 10 })); // 规则变了、paid_through 清空 → 撤销时卡片不动；没记账 → 账目也不用写
  const before = db.calls.length;
  await store.revertCardChange(res.token);
  assert.equal(db.calls.length, before);
  await assert.rejects(store.revertCardChange(res.token), sameErrorAs(unknown));
  assert.equal(db.calls.length, before);
});

// ---------- A0 补做 2d：同一张卡发新凭证时，之前发出、还没用掉的凭证一律作废 ----------
// 不然「我还了（凭证 1，没撤）→ 改回还没还 → 再我还了同一期」之后拿凭证 1 撤销：paid_through 又等于凭证 1 写的值、
// 规则没变 → 卡片退回 11 月、新记的那笔被标删除
async function payUnpayPay() {
  const clock = makeClock();
  const f = await setup({ clock });
  const first = await f.store.payCard(A, { period: '2026-12', tx: { ...pay } }); // 凭证 1（没用过）
  clock.advance(1000);
  const unpaid = await f.store.unpayCard(A); // 凭证 2（没用过）
  clock.advance(1000);
  const again = await f.store.payCard(A, { period: '2026-12', tx: { ...pay } }); // 凭证 3（最新）
  clock.advance(1000);
  return { ...f, clock, first, unpaid, again };
}

test('旧凭证没用过、同一张卡之后又有新动作 → 旧凭证作废：我还了 → 改回还没还 → 再我还了同一期 → 用第一张凭证撤销 → 丢错、卡片与账目都没变', async () => {
  const { db, store, first, unpaid, again } = await payUnpayPay();
  const unknown = await unknownTokenError(store);
  const card = await cardRow(db, A);
  const t = await txRow(db, again.tx.id);
  assert.equal(card.paid_through, '2026-12');
  assert.equal(t.deleted, false);
  const before = db.calls.length;
  await assert.rejects(store.revertCardChange(first.token), sameErrorAs(unknown));
  // 中间那张（改回还没还）也一样作废
  await assert.rejects(store.revertCardChange(unpaid.token), sameErrorAs(unknown));
  assert.equal(db.calls.length, before);
  assert.deepEqual(await cardRow(db, A), card);
  assert.deepEqual(await txRow(db, again.tx.id), t);
  assert.deepEqual(store.cardById(A), card);
  assert.deepEqual(store.transactions(), [t]);
});

// 护栏（本来就绿：改之前凭证从不提早作废；用变异确认会红）
test('最新那张凭证照样能撤销（上面情境最后一张撤销成功）', async () => {
  const { db, store, again } = await payUnpayPay();
  const before = db.calls.length;
  await store.revertCardChange(again.token);
  assert.equal((await cardRow(db, A)).paid_through, '2026-11');
  assert.equal((await txRow(db, again.tx.id)).deleted, true);
  assert.deepEqual(writesSince(db, before), [['meta', 'transactions']]);
  assert.deepEqual(store.transactions(), []);
});

// 护栏（本来就绿：改之前凭证从不提早作废；用变异确认会红）
test('不同卡的凭证互不影响：A 卡我还了（凭证 a）→ B 卡我还了（凭证 b）→ 凭证 a 照样能撤销', async () => {
  // paymentTxId 只取卡 id 前段的随机部分，U(n) 只差在最后 12 位 → 同一期会撞同一个账目 id；B 换一个前段不同的 id
  const B = '00000002-0000-4000-8000-000000000002';
  assert.notEqual(paymentTxId(B, '2026-12'), paymentTxId(A, '2026-12'));
  const clock = makeClock();
  const { db, store } = await setup({ cards: [rawCard(A), rawCard(B)], clock });
  const a = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  clock.advance(1000);
  const b = await store.payCard(B, { period: '2026-12', tx: { ...pay } });
  clock.advance(1000);
  await store.revertCardChange(a.token);
  assert.equal((await cardRow(db, A)).paid_through, '2026-11');
  assert.equal((await txRow(db, a.tx.id)).deleted, true);
  // B 卡没被动到；凭证 b 也照样能撤销
  assert.equal((await cardRow(db, B)).paid_through, '2026-12');
  assert.equal((await txRow(db, b.tx.id)).deleted, false);
  await store.revertCardChange(b.token);
  assert.equal((await cardRow(db, B)).paid_through, '2026-11');
  assert.equal((await txRow(db, b.tx.id)).deleted, true);
});

// 护栏（现在的程式从来不删凭证，所以本来就绿）：凭证要在撤销写入成功之后才作废，写入失败时还能再按一次撤销
test('护栏：撤销写入失败时凭证还能用：第一次 revert 的 db.write 丢错 → 再 revert 一次成功（LedgerChanged 也一样）', async () => {
  const clock = makeClock();
  const { db, store } = await setup({ clock });
  const res = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  clock.advance(1000);
  const boom = new Error('写入失败（测试）');
  db.failNextWrite(boom);
  const before = db.calls.length;
  await assert.rejects(store.revertCardChange(res.token), (e) => e === boom);
  assert.equal(db.calls.length, before);
  assert.equal((await cardRow(db, A)).paid_through, '2026-12');
  assert.equal((await txRow(db, res.tx.id)).deleted, false);
  await store.revertCardChange(res.token);
  assert.equal((await cardRow(db, A)).paid_through, '2026-11');
  assert.equal((await txRow(db, res.tx.id)).deleted, true);

  // 别的分页换了账本 → 撤销丢 LedgerChanged、什么都没写；账本换回来之后同一张凭证照样能用
  const f = await setup({ clock });
  const resF = await f.store.payCard(A, { period: '2026-12', tx: { ...pay } });
  await f.db.write({ meta: { ledgerId: 'ledger-2' } });
  const beforeF = f.db.calls.length;
  await assert.rejects(f.store.revertCardChange(resF.token), (e) => e.name === 'LedgerChanged');
  assert.equal(f.db.calls.length, beforeF);
  assert.equal((await cardRow(f.db, A)).paid_through, '2026-12');
  await f.db.write({ meta: { ledgerId: L1 } });
  await f.store.revertCardChange(resF.token);
  assert.equal((await cardRow(f.db, A)).paid_through, '2026-11');
  assert.equal((await txRow(f.db, resF.tx.id)).deleted, true);
});

// 护栏（主控裁定 Task 7 顾虑 2，行为不改）：一键路径的后备分类被用户删掉，照样记在它底下，不报错、也不复活分类
test('护栏：一键路径的后备分类 other 也被删掉 → 照样记在 other 底下、分类仍是已删除、这次写入没有 categories 键（收入用 other_income 也测一段）', async () => {
  const B = U(2);
  const { db, store } = await setup({ cards: [rawCard(A), rawCard(B)] });
  for (const id of ['bills', 'other', 'other_income']) await store.deleteCategory(id);
  const catsBefore = await db.getAll('categories');
  const before = db.calls.length;
  // 支出：给的分类 bills 已删除 → 后备 other（也已删除）
  const a = await store.payCard(A, { period: '2026-12', tx: { ...pay } });
  assert.equal(a.tx.kind, 'expense');
  assert.equal(a.tx.category_id, 'other');
  assert.equal((await txRow(db, a.tx.id)).category_id, 'other');
  // 收入：给的分类是支出分类（收支不对）→ 后备 other_income（也已删除）
  const b = await store.payCard(B, { period: '2026-12', tx: { ...pay, kind: 'income', categoryId: 'food' } });
  assert.equal(b.tx.kind, 'income');
  assert.equal(b.tx.category_id, 'other_income');
  assert.equal((await txRow(db, b.tx.id)).category_id, 'other_income');
  // 两次都是卡片＋账目同一次写入，没有 categories 键；分类一个都没动
  assert.deepEqual(writesSince(db, before), [['meta', 'transactions'], ['meta', 'transactions']]);
  assert.deepEqual(await db.getAll('categories'), catsBefore);
  assert.equal(store.categoryById('other').deleted, true);
  assert.equal(store.categoryById('other_income').deleted, true);
  assert.equal((await cardRow(db, A)).paid_through, '2026-12');
  assert.equal((await cardRow(db, B)).paid_through, '2026-12');
});

// 审核 M-6（纵深防御）：paid_through 的格式要跟卡片的规则对得上（同 js/card-periods.js 的 PERIOD_MONTH／PERIOD_YEAR）
test("改回还没还：paid_through 格式跟规则对不上（每月卡存了 '2026'）→ ValidationError(period)、什么都没写", async () => {
  const [M, M2, Y, N] = [U(20), U(21), U(22), U(23)];
  const rows = [
    rawCard(M, { paid_through: '2026' }), // 每月卡存了每年的期代号
    rawCard(M2, { paid_through: '2026-13' }), // 每月卡、月份不对
    rawCard(Y, { due_kind: 'yearly', due_month: 3, due_day: 1, start_on: '2026-01-01', paid_through: '2026-03' }), // 每年卡存了每月的
    rawCard(N, { due_kind: 'none', due_day: null, paid_through: '2026-11' }), // 没设到期日却有已还
  ];
  // 格式本身合法的那几张，先放好那一期「我还了」记的账（没删）：报错时不能被标删除
  const txs = [paidTx(M, '2026'), paidTx(Y, '2026-03'), paidTx(N, '2026-11')];
  const { db, store } = await setup({ cards: rows, txs });
  const before = db.calls.length;
  for (const row of rows) {
    await assert.rejects(store.unpayCard(row.id), isField('period'), row.paid_through);
    assert.deepEqual(await cardRow(db, row.id), row, row.paid_through);
    assert.deepEqual(store.cardById(row.id), row, row.paid_through);
  }
  assert.equal(db.calls.length, before);
  assert.deepEqual(await allTx(db), txs);
  // 对照：格式对的照样能改回（每月卡 '2026-11' → '2026-10'）
  const ok = await setup();
  await ok.store.unpayCard(A);
  assert.equal((await cardRow(ok.db, A)).paid_through, '2026-10');
});

// 护栏（审核：钱不记一半的保证）：带的账目不合格 → 卡片也不写
test('护栏：payCard 带的 tx 不合格（amountMinor 0）→ ValidationError、卡片 paid_through 没变、账目没写、db 没有写入', async () => {
  const { db, store } = await setup();
  const before = db.calls.length;
  await assert.rejects(store.payCard(A, { period: '2026-12', tx: { ...pay, amountMinor: 0 } }), isField('amount'));
  assert.equal(db.calls.length, before);
  assert.deepEqual(await cardRow(db, A), rawCard(A));
  assert.deepEqual(store.cardById(A), rawCard(A));
  assert.equal(store.cardById(A).paid_through, '2026-11');
  assert.deepEqual(await allTx(db), []);
  assert.deepEqual(store.transactions(), []);
});
