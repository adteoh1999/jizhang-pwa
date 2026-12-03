import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeMonth, byCategory, groupByDate, spendMeter } from '../js/stats.js';

const T = (id, kind, amt, cat, day, created = '2026-11-01T00:00:00.000Z') => ({
  id, kind, amount_minor: amt, category_id: cat, occurred_on: day, note: '',
  created_at: created, updated_at: created, deleted: false, dirty: 0,
});
const txs = [
  T('a', 'expense', 1000, 'food', '2026-11-20', '2026-11-20T08:00:00.000Z'),
  T('b', 'expense', 2000, 'transport', '2026-11-20', '2026-11-20T09:00:00.000Z'),
  T('d', 'income', 50000, 'salary', '2026-11-20', '2026-11-20T09:00:00.000Z'),
  T('c', 'expense', 3000, 'food', '2026-11-05'),
  T('e', 'expense', 700, 'fun', '2026-10-31'),
];

test('summarizeMonth', () => {
  assert.deepEqual(summarizeMonth(txs, '2026-11'), { income: 50000, expense: 6000, balance: 44000 });
  assert.deepEqual(summarizeMonth(txs, '2026-10'), { income: 0, expense: 700, balance: -700 });
  assert.deepEqual(summarizeMonth(txs, '2026-09'), { income: 0, expense: 0, balance: 0 });
});

test('byCategory 排序与 ratio', () => {
  const r = byCategory(txs, '2026-11', 'expense');
  assert.deepEqual(r.map((x) => x.category_id), ['food', 'transport']);
  assert.equal(r[0].total, 4000);
  assert.ok(Math.abs(r.reduce((s, x) => s + x.ratio, 0) - 1) < 1e-9);
  assert.ok(Math.abs(r[0].ratio - 4000 / 6000) < 1e-9);
  assert.deepEqual(byCategory(txs, '2026-09', 'expense'), []);
  assert.deepEqual(byCategory(txs, '2026-10', 'income'), []);
});

test('groupByDate 顺序与 net，同 created_at 依 id', () => {
  const g = groupByDate(txs);
  assert.deepEqual(g.map((x) => x.date), ['2026-11-20', '2026-11-05', '2026-10-31']);
  assert.deepEqual(g[0].items.map((x) => x.id), ['b', 'd', 'a']);
  assert.equal(g[0].net, 50000 - 3000);
  assert.equal(g[1].net, -3000);
  assert.deepEqual(groupByDate([]), []);
});

test('groupByDate 同日 created_at 用时间数值比较（不同格式）', () => {
  const a = T('a', 'expense', 1, 'food', '2026-11-20', '2026-11-20T10:00:00.000Z');
  const b = T('b', 'expense', 1, 'food', '2026-11-20', '2026-11-20T18:30:00+08:00');
  assert.deepEqual(groupByDate([a, b])[0].items.map((x) => x.id), ['b', 'a']);
});

test('groupByDate created_at 字串顺序与时间顺序不一致时以时间为准', () => {
  const c = T('c', 'expense', 1, 'food', '2026-11-20', '2026-11-20T18:30:00+08:00'); // 10:30Z
  const d = T('d', 'expense', 1, 'food', '2026-11-20', '2026-11-20T12:00:00.000Z');
  assert.deepEqual(groupByDate([c, d])[0].items.map((x) => x.id), ['d', 'c']);
});

test('spendMeter', () => {
  assert.deepEqual(spendMeter(0, 0), { state: 'none', pct: 0 });
  assert.deepEqual(spendMeter(0, 500), { state: 'none', pct: 0 });
  assert.deepEqual(spendMeter(380000, 256550), { state: 'ratio', pct: 68 });
  assert.deepEqual(spendMeter(1000, 1000), { state: 'ratio', pct: 100 });
  assert.deepEqual(spendMeter(1000, 1001), { state: 'over', pct: 100 });
  assert.deepEqual(spendMeter(100000, 1), { state: 'ratio', pct: 0 });
});

test('summaryIsLong：数字部分（含负号）超过 8 个字元才改三行', async () => {
  const { summaryIsLong } = await import('../js/stats.js');
  assert.equal(summaryIsLong([888888, 0, 0]), false);       // 8,888.88
  assert.equal(summaryIsLong([0, 888888, 888888]), false);
  assert.equal(summaryIsLong([1000000, 0, 0]), true);       // 10,000.00
  assert.equal(summaryIsLong([0, 1000000, 0]), true);
  assert.equal(summaryIsLong([0, 0, -88888]), false);       // −888.88
  assert.equal(summaryIsLong([0, 0, -888888]), true);       // −8,888.88（9 个字元）
  assert.equal(summaryIsLong([0, 0, 888888]), false);
});
