// Pocket 分摊怎么算（js/pocket-split.js）。钱的算法：fixtures/pocket-split.json 的 47 条是手算的答案（设计 2026-12-31），每一条都要一样。
// 金额一律是仙；人用成员编号。名字、账都是假的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { owes, past, rowAt, split } from '../js/pocket-split.js';

const ALL = JSON.parse(readFileSync(new URL('./fixtures/pocket-split.json', import.meta.url), 'utf8'));

test('答案一共 47 条（少抄了会红）', () => {
  assert.deepEqual([ALL.一期.length, ALL.以前没给的.length, ALL.用哪一列.length], [32, 5, 10]);
});
for (const c of ALL.一期) test(`一期：${c.说明}`, () => {
  const r = split(c);
  assert.deepEqual({ due: r.due, owes: r.owes }, { due: c.due, owes: c.owes });
});
for (const c of ALL.以前没给的) test(`以前没给的：${c.说明}`, () => assert.deepEqual(past(c.list), c.cards));
for (const c of ALL.用哪一列) test(`用哪一列：${c.说明}`, () => assert.deepEqual(rowAt(c.splits, c.last)?.w ?? null, c.w));

// ---------- 随便出题，规则都要成立 ----------
let seed = 20270101;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
/** 一题：2–8 个人，平分或自己填（合计 100），有的已经给过几次。 */
function quiz() {
  const n = 2 + rnd(7);
  const nos = Array.from({ length: n }, (_, i) => i + 1);
  const paid = Object.fromEntries(nos.map((no) => [no, rnd(4) ? rnd(200000) : 0]));
  const w = Object.fromEntries(nos.map((no) => [no, 1]));
  if (rnd(2)) {
    let rest = 100;
    for (const no of nos.slice(1)) { w[no] = rnd(rest + 1); rest -= w[no]; }
    w[1] = rest;
  }
  const given = Array.from({ length: rnd(4) }, () => { const a = 1 + rnd(n); return [a, (a % n) + 1, 1 + rnd(50000)]; });
  return { paid, w, given, owner: 1 + rnd(n) };
}
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

test('随机 3000 题：该付加起来＝一共花的、差多少加起来＝0、照卡补完就没有卡了', () => {
  for (let i = 0; i < 3000; i += 1) {
    const q = quiz();
    const r = split(q);
    const say = JSON.stringify(q);
    assert.equal(sum(r.due), sum(q.paid), say);
    assert.equal(sum(r.net), 0, say);
    assert.ok(Object.values(r.due).every(Number.isInteger), say);
    assert.ok(r.owes.length < Object.keys(q.paid).length && r.owes.every(([a, b, v]) => a !== b && v >= 5), say);
    assert.deepEqual(split({ ...q, given: [...q.given, ...r.owes] }).owes, [], say);
  }
});

test('随机 1000 题：给过的先后不一样，算出来一样（每台手机要一样）', () => {
  for (let i = 0; i < 1000; i += 1) {
    const q = quiz();
    const r = split(q);
    assert.deepEqual(split({ ...q, given: [...q.given].reverse() }), r);
  }
});

test('没有人：不出错', () => {
  assert.deepEqual(owes({}), []);
  assert.deepEqual(split({ paid: {}, w: {}, owner: 1 }), { due: {}, net: {}, owes: [] });
});
