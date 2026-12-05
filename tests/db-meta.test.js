// 第 4 件 Task 3：卡片放在现有 meta 表的 card:<id> 键（不升级资料库）。
// db.js 新能力：listMeta(prefix) 按前缀读；write 的 removeMeta（按键删）、clearMetaPrefix（按前缀清）。
// 用假的 indexedDB（照 db-upgrade.test.js）：假 objectStore 会记录每个呼叫、也真的存资料；假 IDBKeyRange 记录 bound；
// 假 db.transaction(names) 拿不在 names 里的表会丢 NotFoundError（真浏览器也一样）。
// memory-db（测试用的记忆体版）同一组行为在最后一段。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { openDatabase, DB_VERSION, STORES } from '../js/db.js';
import { createMemoryDb } from './helpers/memory-db.js';

const KEY_PATH = { transactions: 'id', categories: 'id', category_keywords: 'id', meta: 'key' };
const CARD_RANGE = { lower: 'card:', upper: 'card:\uffff' };

function fakeIdb({ meta = {} } = {}) {
  const log = [];
  const data = Object.fromEntries(Object.keys(KEY_PATH).map((s) => [s, new Map()]));
  for (const [key, value] of Object.entries(meta)) data.meta.set(key, { key, value });
  const isRange = (a) => a !== null && typeof a === 'object' && 'lower' in a && 'upper' in a;
  const inRange = (k, r) => k >= r.lower && k <= r.upper; // bound() 预设两端都含
  const sortedKeys = (s) => [...data[s].keys()].sort();
  const request = (result) => {
    const r = { result, error: null };
    queueMicrotask(() => r.onsuccess && r.onsuccess());
    return r;
  };
  const keyRange = {
    bound(lower, upper) { log.push(['bound', lower, upper]); return { lower, upper }; },
  };
  const makeStore = (s) => ({
    clear() { log.push([s, 'clear']); data[s].clear(); return request(undefined); },
    delete(arg) {
      log.push([s, 'delete', arg]);
      if (isRange(arg)) { for (const k of sortedKeys(s)) if (inRange(k, arg)) data[s].delete(k); } else data[s].delete(arg);
      return request(undefined);
    },
    put(rec) { const k = rec[KEY_PATH[s]]; log.push([s, 'put', k]); data[s].set(k, structuredClone(rec)); return request(k); },
    get(key) { log.push([s, 'get', key]); return request(data[s].has(key) ? structuredClone(data[s].get(key)) : undefined); },
    getAll(range) {
      log.push([s, 'getAll', range]);
      const keys = sortedKeys(s).filter((k) => range === undefined || inRange(k, range));
      return request(keys.map((k) => structuredClone(data[s].get(k))));
    },
  });
  const db = {
    objectStoreNames: { contains: (n) => n in data },
    transaction(names, mode = 'readonly') {
      const list = Array.isArray(names) ? [...names] : [names];
      for (const n of list) if (!(n in data)) throw Object.assign(new Error(`没有 ${n} 表`), { name: 'NotFoundError' });
      log.push(['tx', list, mode]);
      const tx = {
        error: null,
        ended: false,
        objectStore(n) {
          if (!list.includes(n)) throw Object.assign(new Error(`${n} 不在这个 transaction 的表清单里`), { name: 'NotFoundError' });
          return makeStore(n);
        },
        abort() {
          if (tx.ended) return;
          tx.ended = true;
          log.push(['abort']);
          queueMicrotask(() => tx.onabort && tx.onabort());
        },
      };
      // 所有请求（微任务）都处理完才 complete
      setTimeout(() => { if (!tx.ended) { tx.ended = true; if (tx.oncomplete) tx.oncomplete(); } }, 0);
      return tx;
    },
    close() {},
  };
  const reqs = [];
  return {
    log, data, keyRange,
    idb: { open(name, version) { const req = { name, version, result: db, error: null }; reqs.push(req); return req; } },
    reqs,
  };
}

async function open(meta) {
  const f = fakeIdb({ meta });
  const p = openDatabase('t', { idb: f.idb, keyRange: f.keyRange });
  f.reqs[0].onsuccess();
  return { f, db: await p };
}
const metaOf = (f) => Object.fromEntries([...f.data.meta.values()].map((r) => [r.key, r.value]));
const since = (f, n) => f.log.slice(n);
const txs = (entries) => entries.filter((e) => e[0] === 'tx');
const bounds = (entries) => entries.filter((e) => e[0] === 'bound');
const storeOps = (entries) => entries.filter((e) => e[0] !== 'tx' && e[0] !== 'bound' && e[0] !== 'abort');

// 护栏测试（本来就绿，防以后改坏）：卡片不升级资料库。变异确认：DB_VERSION 改 3 会红。
test('DB_VERSION 仍是 2、STORES 不变', () => { assert.equal(DB_VERSION, 2); assert.deepEqual(STORES, ['transactions', 'categories', 'category_keywords']); });

test('listMeta：用 bound(prefix, prefix + "\\uffff") 读 meta，回 [{key, value}]', async () => {
  const { f, db } = await open({
    'card:b': { name: 'B' }, 'card:a': { name: 'A' }, card: 1, 'card;x': 2, cardx: 3, 'cursor:cards': { ts: 'T' }, owner_user_id: 'u',
  });
  const n = f.log.length;
  assert.deepEqual(await db.listMeta('card:'), [{ key: 'card:a', value: { name: 'A' } }, { key: 'card:b', value: { name: 'B' } }]);
  const after = since(f, n);
  assert.deepEqual(bounds(after), [['bound', 'card:', 'card:\uffff']]);
  assert.deepEqual(txs(after), [['tx', ['meta'], 'readonly']]);
  assert.deepEqual(storeOps(after), [['meta', 'getAll', CARD_RANGE]]);
  assert.deepEqual(await db.listMeta('loan:'), [], '没有符合的 → 空阵列');
  // 程式里写成 '\uffff' 跳脱写法，不直接打那个字元（两个档都一样）
  for (const file of ['../js/db.js', './helpers/memory-db.js']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(src, /'\\uffff'/, `${file} 要有 '\\uffff' 跳脱写法`);
    assert.ok(!src.includes('\uffff'), `${file} 不准直接打 U+FFFF 字元`);
  }
});

test('write({ removeMeta, clearMetaPrefix, meta })：同一个 transaction，顺序 clearMeta → clearMetaPrefix → removeMeta → put', async () => {
  // ① 顺序：带 clearMeta、一张表的写入，看假 objectStore 的呼叫纪录
  {
    const { f, db } = await open({ x: 1 });
    const n = f.log.length;
    await db.write({ clearMeta: true, clearMetaPrefix: ['card:'], removeMeta: ['x'], transactions: [{ id: 't1' }], meta: { k: 1 } });
    const after = since(f, n);
    assert.deepEqual(txs(after), [['tx', ['transactions', 'meta'], 'readwrite']], '同一个 transaction');
    assert.deepEqual(bounds(after), [['bound', 'card:', 'card:\uffff']]);
    assert.deepEqual(storeOps(after), [
      ['meta', 'clear'],
      ['meta', 'delete', CARD_RANGE],
      ['meta', 'delete', 'x'],
      ['transactions', 'put', 't1'],
      ['meta', 'put', 'k'],
    ]);
  }
  // ② 结果：先删后写，同一次写回来的键留下新值；范围外、不相干的键不动
  {
    const { f, db } = await open({
      'card:a': { n: 1 }, 'card:b': { n: 2 }, card: 0, 'cursor:cards': { ts: 'old' }, 'cursor:transactions': { ts: 'T' }, owner_user_id: 'u',
    });
    await db.write({ clearMetaPrefix: ['card:'], removeMeta: ['cursor:cards'], meta: { 'card:c': { n: 3 }, 'cursor:cards': { ts: 'new' } } });
    assert.deepEqual(metaOf(f), { 'card:c': { n: 3 }, card: 0, 'cursor:cards': { ts: 'new' }, 'cursor:transactions': { ts: 'T' }, owner_user_id: 'u' });
  }
  // ③ 多个前缀、多个键
  {
    const { f, db } = await open({ 'card:a': 1, 'loan:a': 2, keep: 3, x: 4, y: 5 });
    await db.write({ clearMetaPrefix: ['card:', 'loan:'], removeMeta: ['x', 'y'] });
    assert.deepEqual(metaOf(f), { keep: 3 });
  }
});

test('write 只带 removeMeta（或只带 clearMetaPrefix）：transaction 的表清单含 meta', async () => {
  for (const [label, changes, left] of [
    ['只带 removeMeta', { removeMeta: ['card:a'] }, { 'card:b': 2, keep: 3 }],
    ['只带 clearMetaPrefix', { clearMetaPrefix: ['card:'] }, { keep: 3 }],
  ]) {
    const { f, db } = await open({ 'card:a': 1, 'card:b': 2, keep: 3 });
    const n = f.log.length;
    await db.write(changes);
    assert.deepEqual(txs(since(f, n)), [['tx', ['meta'], 'readwrite']], label);
    assert.deepEqual(metaOf(f), left, label);
  }
  // 跟别的表一起写：表清单也要有 meta（假 transaction 拿不在清单里的表会丢 NotFoundError，跟真浏览器一样）
  for (const [label, extra] of [['removeMeta', { removeMeta: ['card:a'] }], ['clearMetaPrefix', { clearMetaPrefix: ['card:'] }]]) {
    const { f, db } = await open({ 'card:a': 1, keep: 3 });
    const n = f.log.length;
    await db.write({ transactions: [{ id: 't1' }], ...extra });
    assert.deepEqual(txs(since(f, n)), [['tx', ['transactions', 'meta'], 'readwrite']], label);
    assert.deepEqual(metaOf(f), { keep: 3 }, label);
    assert.ok(f.data.transactions.has('t1'), label);
  }
});

test('write 带 expect 不符：removeMeta、clearMetaPrefix 都没做（MetaMismatch）', async () => {
  const seed = { ledgerId: 'L1', 'card:a': { n: 1 }, 'cursor:cards': { ts: 'T' } };
  const changes = (ledgerId) => ({
    expect: { ledgerId }, clearMetaPrefix: ['card:'], removeMeta: ['cursor:cards'], meta: { 'card:b': { n: 2 } },
  });
  const { f, db } = await open(seed);
  const n = f.log.length;
  await assert.rejects(db.write(changes('L2')), (e) => e.name === 'MetaMismatch');
  const after = since(f, n);
  assert.deepEqual(storeOps(after), [['meta', 'get', 'ledgerId']], '只读了 expect 的键，没有 clear／delete／put');
  assert.ok(after.some((e) => e[0] === 'abort'), '整个 transaction 中止');
  assert.deepEqual(metaOf(f), seed);
  // 对照组：expect 相符 → 照常删、写
  await db.write(changes('L1'));
  assert.deepEqual(metaOf(f), { ledgerId: 'L1', 'card:b': { n: 2 } });
});

test('memory-db：listMeta／removeMeta／clearMetaPrefix 行为同上；calls 记的键名照实（不自己补空键）；未知写入键照旧报错', async () => {
  const db = createMemoryDb();
  const all = async () => Object.fromEntries(await Promise.all(db.metaKeys().map(async (k) => [k, await db.getMeta(k)])));
  const seed = {
    'card:b': { n: 2 }, 'card:a': { n: 1 }, card: 0, 'card;x': 2, cardx: 3,
    'card:\uffffz': 4, // 在 bound('card:', 'card:\uffff') 范围外（IndexedDB 也读不到、清不到）
    'cursor:cards': { ts: 'old' }, 'cursor:transactions': { ts: 'T' }, owner_user_id: 'u', ledgerId: 'L1', x: 1,
  };
  await db.write({ meta: seed });
  // listMeta：依键排序、范围跟 db.js 一样；回的是复本
  assert.deepEqual(await db.listMeta('card:'), [{ key: 'card:a', value: { n: 1 } }, { key: 'card:b', value: { n: 2 } }]);
  assert.deepEqual(await db.listMeta('loan:'), []);
  const [first] = await db.listMeta('card:');
  first.value.n = 99;
  assert.deepEqual(await db.getMeta('card:a'), { n: 1 }, '改回传值不影响库里');
  // expect 不符：什么都不删不写、calls 不记
  const c0 = db.calls.length;
  await assert.rejects(db.write({ expect: { ledgerId: 'L2' }, clearMetaPrefix: ['card:'], removeMeta: ['x'] }), (e) => e.name === 'MetaMismatch');
  assert.equal(db.calls.length, c0);
  assert.deepEqual(await all(), seed);
  // 相符：clearMetaPrefix → removeMeta → put（同一键先删后写 → 留下新值）
  await db.write({ expect: { ledgerId: 'L1' }, clearMetaPrefix: ['card:'], removeMeta: ['cursor:cards', 'x'], meta: { 'card:c': { n: 3 }, 'cursor:cards': { ts: 'new' } } });
  assert.deepEqual(await all(), {
    'card:c': { n: 3 }, card: 0, 'card;x': 2, cardx: 3, 'card:\uffffz': 4,
    'cursor:cards': { ts: 'new' }, 'cursor:transactions': { ts: 'T' }, owner_user_id: 'u', ledgerId: 'L1',
  });
  // clearMeta 最先：clearMeta＋clearMetaPrefix＋removeMeta＋meta → 只剩这次写的
  await db.write({ clearMeta: true, clearMetaPrefix: ['card:'], removeMeta: ['k'], meta: { k: 1 } });
  assert.deepEqual(await all(), { k: 1 });
  // 多个前缀、多个键
  await db.write({ meta: { 'card:a': 1, 'loan:a': 2, keep: 3, y: 5 } });
  await db.write({ clearMetaPrefix: ['card:', 'loan:'], removeMeta: ['k', 'y'] });
  assert.deepEqual(await all(), { keep: 3 });
  // calls：照 changes 的键名照实记（expect 不记、没给的键不补）
  assert.deepEqual(db.calls.slice(c0), [
    ['clearMetaPrefix', 'removeMeta', 'meta'],
    ['clearMeta', 'clearMetaPrefix', 'removeMeta', 'meta'],
    ['meta'],
    ['clearMetaPrefix', 'removeMeta'],
  ]);
  const c1 = db.calls.length;
  await db.write({ removeMeta: ['keep'] });
  await db.write({ clearMetaPrefix: ['card:'] });
  assert.deepEqual(db.calls.slice(c1), [['removeMeta'], ['clearMetaPrefix']]);
  // 未知写入键照旧报错
  await assert.rejects(db.write({ cards: [{ id: 'c1' }] }), /未知的资料键：cards/);
  await assert.rejects(db.write({ removeMetas: ['x'] }), /未知的资料键：removeMetas/);
});

// 审核修正（修正回合 1）：两个删除键传错参数会静默多删 → 开 transaction 前就报错，什么都不删不写。
// 字串会被 for…of 拆成一个个字当前缀／键；空字串前缀 bound('', …) 几乎清掉整个 meta；
// 非字串在真浏览器丢 DataError、memory-db 却静默成功（两边不一致）。
const BAD_META_ARGS = [
  ['clearMetaPrefix 给字串（忘了方括号）', { clearMetaPrefix: 'card:' }, 'clearMetaPrefix'],
  ['removeMeta 给字串（忘了方括号）', { removeMeta: 'x' }, 'removeMeta'],
  ['clearMetaPrefix 有空字串', { clearMetaPrefix: ['card:', ''] }, 'clearMetaPrefix'],
  ['removeMeta 有空字串', { removeMeta: [''] }, 'removeMeta'],
  ['clearMetaPrefix 有 null', { clearMetaPrefix: [null] }, 'clearMetaPrefix'],
  ['removeMeta 有 undefined', { removeMeta: [undefined] }, 'removeMeta'],
  ['removeMeta 有数字', { removeMeta: [1] }, 'removeMeta'],
  ['clearMetaPrefix 是 null（不是阵列）', { clearMetaPrefix: null }, 'clearMetaPrefix'],
];
const BAD_SEED = { 'card:a': { n: 1 }, 'cursor:cards': { ts: 'T' }, cardx: 1, ':x': 2, x: 3, '': 4, owner_user_id: 'u', ledgerId: 'L1' };
const NEW_META = { 'card:new': { n: 9 } }; // 一起送的写入：报错时这笔也不能写进去
const badArgError = (err, key) => err !== null && new RegExp(`资料键格式不对：${key}`).test(err.message);

test('审核修正：write 的 removeMeta／clearMetaPrefix 不是「非空字串的阵列」→ 开 transaction 前就报错，资料不动', async () => {
  const missed = [];
  for (const [label, bad, key] of BAD_META_ARGS) {
    const { f, db } = await open(BAD_SEED);
    const n = f.log.length;
    let err = null;
    try { await db.write({ ...bad, meta: NEW_META }); } catch (e) { err = e; }
    const after = since(f, n);
    const ok = badArgError(err, key) && txs(after).length === 0 && storeOps(after).length === 0 && isDeepStrictEqual(metaOf(f), BAD_SEED);
    if (!ok) missed.push(`${label}（${err ? err.message : '没报错'}；资料${isDeepStrictEqual(metaOf(f), BAD_SEED) ? '没动' : '被改了'}）`);
  }
  assert.deepEqual(missed, []);
  // 对照组：参数对就照常删、写（检查不会误挡）
  const { f, db } = await open(BAD_SEED);
  await db.write({ clearMetaPrefix: ['card:'], removeMeta: ['x', 'cursor:cards'], meta: NEW_META });
  assert.deepEqual(metaOf(f), { 'card:new': { n: 9 }, cardx: 1, ':x': 2, '': 4, owner_user_id: 'u', ledgerId: 'L1' });
});

test('审核修正：memory-db 同一条检查——参数不对就报错、资料不动、calls 不记', async () => {
  const all = async (db) => Object.fromEntries(await Promise.all(db.metaKeys().map(async (k) => [k, await db.getMeta(k)])));
  const missed = [];
  for (const [label, bad, key] of BAD_META_ARGS) {
    const db = createMemoryDb();
    await db.write({ meta: BAD_SEED });
    const c0 = db.calls.length;
    let err = null;
    try { await db.write({ ...bad, meta: NEW_META }); } catch (e) { err = e; }
    const same = isDeepStrictEqual(await all(db), BAD_SEED);
    const ok = badArgError(err, key) && db.calls.length === c0 && same;
    if (!ok) missed.push(`${label}（${err ? err.message : '没报错'}；资料${same ? '没动' : '被改了'}；calls +${db.calls.length - c0}）`);
  }
  assert.deepEqual(missed, []);
  // 对照组：参数对就照常删、写
  const db = createMemoryDb();
  await db.write({ meta: BAD_SEED });
  await db.write({ clearMetaPrefix: ['card:'], removeMeta: ['x', 'cursor:cards'], meta: NEW_META });
  assert.deepEqual(await all(db), { 'card:new': { n: 9 }, cardx: 1, ':x': 2, '': 4, owner_user_id: 'u', ledgerId: 'L1' });
});
