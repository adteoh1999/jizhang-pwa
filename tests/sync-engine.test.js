// 2e 任务 5：上传引擎（js/sync.js createSync、js/rest.js upsertRows）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSync, BACKOFF_BASE_MS, BACKOFF_MAX_MS, ROUND_TIMEOUT_MS, DEBOUNCE_MAX_MS, FOREGROUND_FORCE_MS } from '../js/sync.js';
import { upsertRows, UPLOAD_COLUMNS } from '../js/rest.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { SUPABASE_URL, SUPABASE_KEY } from '../js/config.js';

const ME = 'u-1';
const SESSION = { access_token: 'tok-1', refresh_token: 'r', expires_at: 0, user_id: ME, email: 'me@x.com' };
const fakeUuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const jsonRes = (status, obj) => new Response(obj === undefined ? '' : JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

// 假时钟：setTimer / clearTimer / advance
function fakeClock(start = Date.parse('2026-11-25T10:00:00Z')) {
  let t = start;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + ms, fn }); return id; },
    clearTimer: (id) => { timers.delete(id); },
    pending: () => timers.size,
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = Math.max(t, due[1].at);
        due[1].fn();
        await settle();
      }
      t = end;
      await settle();
    },
  };
}
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); };

// 假服务器：记录请求；handler(table, rows, req) → Response。默认：全部 201 回原 id、updated_at
// 拉取（GET）另外记在 gets、默认回 200 []，不进 calls（这些测试只看上传）
function fakeServer(handler, getHandler = () => jsonRes(200, [])) {
  const calls = [];
  const gets = [];
  const f = async (url, init = {}) => {
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    if ((init.method || 'GET') === 'GET') { gets.push({ url: String(url), table, init }); return getHandler(table, { url: u, init }); }
    const rows = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), table, rows, init });
    if (handler) return handler(table, rows, { url: u, init, n: calls.length });
    return jsonRes(201, rows.map((r) => ({ id: r.id, updated_at: r.updated_at })));
  };
  f.calls = calls;
  f.gets = gets;
  return f;
}

async function setup({ txCount = 0, owner = ME, server, getSession, online = true, appVersion = 'v-test', clock = fakeClock(), locks = null, extra = {} } = {}) {
  let n = 0;
  let t = Date.parse('2026-11-25T09:00:00Z');
  const db = createMemoryDb();
  const store = createStore({ db, now: () => new Date((t += 1000)), uuid: () => fakeUuid(++n) });
  await store.init();
  for (let i = 0; i < txCount; i++) {
    await store.saveTransaction({ kind: 'expense', amountMinor: 100 + i, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  }
  if (owner) await store.setMeta('owner_user_id', owner);
  await store.setMeta('syncErrorVersion', appVersion);
  await store.setMeta('fullSyncAt', clock.now()); // 这档只测上传：当成刚做过完整对账（不做 S9 补传）
  const fetchFn = server || fakeServer();
  const sessions = [];
  const onlineRef = { v: online };
  const win = new EventTarget();
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  const sync = createSync({
    store, fetchFn, userId: ME, appVersion,
    getSession: getSession || (async (failedToken) => { sessions.push(failedToken); return { session: SESSION }; }),
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    isOnline: () => onlineRef.v, win, doc, locks, ...extra,
  });
  return { db, store, sync, fetchFn, clock, sessions, onlineRef, win, doc };
}
const pendingTx = (store) => store.syncCounts().txPending;

// ---------- rest.upsertRows ----------
test('upsertRows：网址、headers、只送上传栏位（没有 user_id / dirty / sync_error），回 rows', async () => {
  const f = fakeServer();
  const row = { id: 'a', kind: 'expense', amount_minor: 1, category_id: 'food', occurred_on: '2026-11-20', note: '', created_at: 'c', updated_at: 'u', deleted: false, dirty: 1, sync_error: { code: 'x' }, user_id: 'evil', source: 'bot' };
  const r = await upsertRows(f, 'transactions', [row], 'tok-9');
  const c = f.calls[0];
  assert.equal(c.url, `${SUPABASE_URL}/rest/v1/transactions?on_conflict=user_id,id&columns=${UPLOAD_COLUMNS.transactions.join(',')}&select=id,updated_at`);
  assert.equal(c.init.method, 'POST');
  assert.equal(c.init.headers.apikey, SUPABASE_KEY);
  assert.equal(c.init.headers.Authorization, 'Bearer tok-9');
  assert.equal(c.init.headers.Prefer, 'resolution=merge-duplicates,return=representation');
  assert.deepEqual(Object.keys(c.rows[0]).sort(), [...UPLOAD_COLUMNS.transactions].sort());
  assert.equal(r.status, 201);
  assert.deepEqual(r.rows, [{ id: 'a', updated_at: 'u' }]);
  assert.deepEqual(UPLOAD_COLUMNS.categories, ['id', 'kind', 'name', 'icon', 'sort', 'updated_at', 'deleted']);
});

test('upsertRows：错误回 status 与 PostgREST 的 code；网络错 / 超时 status 0', async () => {
  let r = await upsertRows(fakeServer(() => jsonRes(400, { code: '23514', message: 'x' })), 'transactions', [], 't');
  assert.deepEqual([r.status, r.errorCode, r.rows], [400, '23514', null]);
  r = await upsertRows(async () => { throw new Error('offline'); }, 'transactions', [], 't');
  assert.equal(r.status, 0);
  const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('abort'))));
  r = await upsertRows(hang, 'transactions', [], 't', { timeoutMs: 30 });
  assert.equal(r.status, 0);
  r = await upsertRows(fakeServer(() => new Response('oops', { status: 500 })), 'transactions', [], 't');
  assert.deepEqual([r.status, r.errorCode], [500, null]);
});

// ---------- 引擎 ----------
test('3 笔待上传 → 1 个请求；之后 pending 0、状态 idle', async () => {
  const { sync, store, fetchFn } = await setup({ txCount: 3 });
  await sync.syncNow();
  const tx = fetchFn.calls.filter((c) => c.table === 'transactions');
  assert.equal(tx.length, 1);
  assert.equal(tx[0].rows.length, 3);
  assert.ok(tx[0].url.includes('on_conflict=user_id,id'));
  assert.ok(tx[0].rows.every((r) => !('user_id' in r) && !('dirty' in r) && !('sync_error' in r)));
  assert.equal(pendingTx(store), 0);
  assert.equal(sync.status().state, 'idle');
});

test('先传分类、再传账目；1200 笔 → 3 批（500 / 500 / 200）', async () => {
  const { sync, store, fetchFn } = await setup({ txCount: 0 });
  await store.saveCategory({ kind: 'expense', name: '宠物' });
  const rows = Array.from({ length: 1200 }, (_, i) => ({ kind: 'expense', amountMinor: 1 + i, categoryId: 'food', occurredOn: '2026-11-20', note: '' }));
  for (const r of rows) await store.saveTransaction(r);
  await sync.syncNow();
  assert.deepEqual(fetchFn.calls.map((c) => [c.table, c.rows.length]), [['categories', 1], ['transactions', 500], ['transactions', 500], ['transactions', 200]]);
  assert.equal(pendingTx(store), 0);
});

test('时钟快：回传 updated_at 比送出的早 → 本地写回服务器值', async () => {
  const server = fakeServer((table, rows) => jsonRes(201, rows.map((r) => ({ id: r.id, updated_at: '2026-11-25T03:32:54.739959+00:00' }))));
  const { sync, store, db } = await setup({ txCount: 1, server });
  await sync.syncNow();
  const [t] = await db.getAll('transactions');
  assert.equal(t.updated_at, '2026-11-25T03:32:54.739Z');
  assert.equal(t.dirty, 0);
  assert.equal(pendingTx(store), 0);
});

test('整批 400 + 资料错（23514）→ 逐笔；只有坏那笔标 sync_error，其他 dirty 0', async () => {
  let bad;
  const server = fakeServer((table, rows) => {
    if (rows.length > 1 || rows[0].id === bad) return jsonRes(400, { code: '23514' });
    return jsonRes(201, rows.map((r) => ({ id: r.id, updated_at: r.updated_at })));
  });
  const { sync, store, db } = await setup({ txCount: 3, server });
  bad = (await db.getAll('transactions'))[1].id;
  await sync.syncNow();
  const all = await db.getAll('transactions');
  assert.equal(all.find((r) => r.id === bad).sync_error.code, '23514');
  assert.ok(all.filter((r) => r.id !== bad).every((r) => r.dirty === 0 && !r.sync_error));
  assert.equal(server.calls.length, 1 + 3);
  assert.deepEqual([sync.status().txErrors, sync.status().state], [1, 'idle']);
});

// 退出 Pocket 前「再试一次」（app.js 的 retry）：先清记号、再 syncNow
test('被拒绝过的账：只叫 syncNow 不会再送；清掉记号再叫就会；同步正在跑的时候叫，跑完会接着再送', async () => {
  let refuse = true;
  let hold = null;
  const server = fakeServer(async (table, rows) => {
    if (hold) await hold.promise;
    return refuse ? jsonRes(400, { code: '22000' }) : jsonRes(201, rows.map((r) => ({ id: r.id, updated_at: r.updated_at })));
  });
  const { sync, store } = await setup({ txCount: 1, server });
  const retry = async () => { await store.clearSyncErrors({ owner: ME }); await sync.syncNow(); };
  await sync.syncNow();
  assert.deepEqual([server.calls.length, store.syncCounts().txErrors], [1, 1]);
  await sync.syncNow();
  assert.equal(server.calls.length, 1, '有记号的不会自己再送');
  await retry();
  assert.deepEqual([server.calls.length, store.syncCounts().txErrors], [2, 1], '再送了一次，还是被拒 → 标回去');
  // 另一笔正在上传时按：这一轮的清单里没有它，靠跑完接着再跑一轮
  const stuck = store.transactions()[0].id;
  refuse = false;
  await store.saveTransaction({ kind: 'expense', amountMinor: 900, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  hold = {};
  hold.promise = new Promise((r) => { hold.go = r; });
  const first = sync.syncNow();
  await settle();
  assert.deepEqual(server.calls.at(-1).rows.map((r) => r.id === stuck), [false], '正在传的是另一笔');
  const again = retry();
  await settle();
  hold.go();
  hold = null;
  await Promise.all([first, again]);
  assert.deepEqual(server.calls.at(-1).rows.map((r) => r.id), [stuck]);
  assert.deepEqual([store.syncCounts().txErrors, pendingTx(store)], [0, 0]);
});

test('非资料类 4xx（403、404、400+PGRST、没有 code）→ 不标任何列、状态 error、进退避', async () => {
  for (const res of [() => jsonRes(403, { code: '42501' }), () => jsonRes(404, { code: 'PGRST205' }), () => jsonRes(400, { code: 'PGRST102' }), () => new Response('x', { status: 413 })]) {
    const server = fakeServer(res);
    const { sync, store } = await setup({ txCount: 2, server });
    await sync.syncNow();
    assert.equal(server.calls.length, 1);
    assert.equal(store.syncCounts().errors, 0);
    assert.equal(pendingTx(store), 2);
    assert.equal(sync.status().state, 'error');
    assert.equal(sync.status().retryInMs, BACKOFF_BASE_MS);
  }
});

test('逐笔途中遇到 500 → 整轮停、不标', async () => {
  const server = fakeServer((table, rows, { n }) => (n === 1 ? jsonRes(400, { code: '23514' }) : jsonRes(500, {})));
  const { sync, store } = await setup({ txCount: 3, server });
  await sync.syncNow();
  assert.equal(server.calls.length, 2);
  assert.equal(store.syncCounts().errors, 0);
  assert.equal(sync.status().state, 'error');
});

test('500 → 退避 5 s、再失败 10 s …… 上限 300 s；成功后归零', async () => {
  let fail = true;
  const server = fakeServer((table, rows) => (fail ? jsonRes(503, {}) : jsonRes(201, rows.map((r) => ({ id: r.id, updated_at: r.updated_at })))));
  const clock = fakeClock();
  const { sync, store } = await setup({ txCount: 1, server, clock });
  await sync.syncNow();
  assert.equal(sync.status().retryInMs, 5000);
  const seen = [];
  for (let i = 0; i < 8; i++) {
    const before = server.calls.length;
    await clock.advance(sync.status().retryInMs - 1);
    assert.equal(server.calls.length, before, `第 ${i} 次提早`);
    await clock.advance(1);
    assert.equal(server.calls.length, before + 1, `第 ${i} 次到时间`);
    seen.push(sync.status().retryInMs);
  }
  assert.deepEqual(seen, [10000, 20000, 40000, 80000, 160000, 300000, 300000, 300000]);
  assert.equal(BACKOFF_MAX_MS, 300000);
  fail = false;
  await clock.advance(300000);
  assert.equal(pendingTx(store), 0);
  assert.equal(sync.status().state, 'idle');
  assert.equal(sync.status().retryInMs, 0);
});

test('0 / 408 / 429 也是暂时错误：退避、不标', async () => {
  for (const res of [async () => { throw new Error('net'); }, () => jsonRes(408, {}), () => jsonRes(429, {})]) {
    const server = fakeServer(res);
    const { sync, store } = await setup({ txCount: 1, server });
    await sync.syncNow();
    assert.equal(sync.status().state, 'error');
    assert.equal(store.syncCounts().errors, 0);
  }
});

test('401 → 带着失败的 token 拿新 session → 重试成功；一轮最多刷新一次（第二次 401 当错误、不无限循环）', async () => {
  let n = 0;
  const server = fakeServer((table, rows, { init }) => {
    n++;
    if (init.headers.Authorization === 'Bearer tok-1') return jsonRes(401, { code: 'PGRST301' });
    return jsonRes(201, rows.map((r) => ({ id: r.id, updated_at: r.updated_at })));
  });
  const sessions = [];
  const getSession = async (failed) => { sessions.push(failed); return { session: failed ? { ...SESSION, access_token: 'tok-2' } : SESSION }; };
  const { sync, store } = await setup({ txCount: 1, server, getSession });
  await sync.syncNow();
  assert.deepEqual(sessions, [null, 'tok-1']);
  assert.equal(n, 2);
  assert.equal(pendingTx(store), 0);

  const always401 = fakeServer(() => jsonRes(401, { code: 'PGRST301' }));
  const s2 = [];
  const r = await setup({ txCount: 1, server: always401, getSession: async (f) => { s2.push(f); return { session: SESSION }; } });
  await r.sync.syncNow();
  assert.equal(always401.calls.length, 2);
  assert.equal(s2.length, 2);
  assert.equal(r.sync.status().state, 'error');
});

test('getSession 回 invalid → 状态 signed-out、不发请求、不退避；回 retry → error、退避', async () => {
  let r = await setup({ txCount: 1, getSession: async () => ({ invalid: true }) });
  await r.sync.syncNow();
  assert.equal(r.fetchFn.calls.length, 0);
  assert.equal(r.sync.status().state, 'signed-out');
  assert.equal(r.clock.pending(), 0);
  r = await setup({ txCount: 1, getSession: async () => ({ retry: true }) });
  await r.sync.syncNow();
  assert.equal(r.fetchFn.calls.length, 0);
  assert.equal(r.sync.status().state, 'error');
  assert.equal(r.sync.status().retryInMs, BACKOFF_BASE_MS);
});

test('401 刷新时回 invalid → signed-out', async () => {
  const server = fakeServer(() => jsonRes(401, {}));
  const r = await setup({ txCount: 1, server, getSession: async (f) => (f ? { invalid: true } : { session: SESSION }) });
  await r.sync.syncNow();
  assert.equal(r.sync.status().state, 'signed-out');
});

test('跑的时候叫 syncNow() 3 次 → 跑完只多跑 1 轮', async () => {
  let release;
  let first = true;
  const server = fakeServer(async (table, rows) => {
    if (first) { first = false; await new Promise((r) => { release = r; }); }
    return jsonRes(201, rows.map((r) => ({ id: r.id, updated_at: r.updated_at })));
  });
  const r = await setup({ txCount: 1, server });
  const p = r.sync.syncNow();
  await settle();
  await r.store.saveTransaction({ kind: 'expense', amountMinor: 5, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  r.sync.syncNow(); r.sync.syncNow(); r.sync.syncNow();
  release();
  await p;
  await settle();
  assert.equal(server.calls.filter((c) => c.table === 'transactions').length, 2);
  assert.equal(pendingTx(r.store), 0);
});

test('离线 → 不发请求、状态 offline；online 事件后上传', async () => {
  const r = await setup({ txCount: 1, online: false });
  r.sync.start();
  await r.clock.advance(5000);
  assert.equal(r.fetchFn.calls.length, 0);
  assert.equal(r.sync.status().state, 'offline');
  assert.equal(r.sync.status().txPending, 1);
  r.onlineRef.v = true;
  r.win.dispatchEvent(new Event('online'));
  await r.clock.advance(1000);
  assert.equal(r.fetchFn.calls.length, 1);
  assert.equal(r.sync.status().state, 'idle');
  r.sync.stop();
});

test('owner 不是这个账号（另一个账号 / 还没认领）→ 不发请求；B 登录而账本属于 A → 0 个上传请求', async () => {
  for (const [owner, state] of [['u-A', 'other-owner'], [null, 'unclaimed']]) {
    const r = await setup({ txCount: 2, owner });
    await r.sync.syncNow();
    assert.equal(r.fetchFn.calls.length, 0);
    assert.equal(r.sync.status().state, state);
  }
});

test('session 的账号和引擎建立时不同（别的分页换了账号）→ 停、不发请求', async () => {
  const r = await setup({ txCount: 1, getSession: async () => ({ session: { ...SESSION, user_id: 'u-9' } }) });
  await r.sync.syncNow();
  assert.equal(r.fetchFn.calls.length, 0);
  assert.equal(r.sync.status().state, 'stale');
});

test('防抖：1 秒内存 5 笔 → 1 轮；start 时跑一次', async () => {
  const r = await setup({ txCount: 0 });
  r.sync.start();
  await r.clock.advance(1000);
  const base = r.fetchFn.calls.length; // 没东西可传：0 个请求
  assert.equal(base, 0);
  for (let i = 0; i < 5; i++) {
    await r.store.saveTransaction({ kind: 'expense', amountMinor: 1 + i, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
    await r.clock.advance(150);
  }
  await r.clock.advance(1000);
  assert.equal(r.fetchFn.calls.length, 1);
  assert.equal(r.fetchFn.calls[0].rows.length, 5);
  r.sync.stop();
});

test('退避期间：60 秒的触发不提早发请求；用户写入可以立刻试', async () => {
  const server = fakeServer(() => jsonRes(503, {}));
  const r = await setup({ txCount: 1, server });
  r.sync.start();
  await r.clock.advance(1000);
  assert.equal(server.calls.length, 1); // start 那轮失败 → 退避 5 s
  r.sync.schedule();
  await r.clock.advance(2000);
  assert.equal(server.calls.length, 1); // 还在退避（5 s）
  await r.store.saveTransaction({ kind: 'expense', amountMinor: 9, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  await r.clock.advance(1000);
  assert.equal(server.calls.length, 2);
  r.sync.stop();
});

test('5xx 期间连续触发，请求次数受退避限制', async () => {
  const server = fakeServer(() => jsonRes(500, {}));
  const r = await setup({ txCount: 1, server });
  r.sync.start();
  for (let i = 0; i < 60; i++) { r.sync.schedule(); await r.clock.advance(1000); }
  // 60 秒内：0、5、15、35 秒各一次（5+10+20 退避）
  assert.equal(server.calls.length, 4);
  r.sync.stop();
});

test('App 版本变了 → 先清掉 sync_error 重试一次；同版本不清', async () => {
  const r = await setup({ txCount: 1, appVersion: 'v-new' });
  const [t] = await r.store.pendingRows('transactions');
  await r.store.markSyncError('transactions', t.id, '23514', t.updated_at);
  await r.sync.syncNow();
  assert.equal(r.fetchFn.calls.length, 0); // 同版本：不清、没东西可传
  await r.store.setMeta('syncErrorVersion', 'v-old');
  await r.sync.syncNow();
  // 换新版第一次也会完整对账一次（tests/sync-new-version），所以不数总请求数：只看第一个请求就是那笔、只有那笔
  assert.equal(r.fetchFn.calls[0].rows.length, 1);
  assert.equal(r.fetchFn.calls[0].rows[0].id, t.id);
  assert.equal(await r.store.getMeta('syncErrorVersion'), 'v-new');
  assert.equal(r.store.syncCounts().errors, 0);
});

test('subscribe：每轮结束通知一次状态；没东西传也会回 idle', async () => {
  const r = await setup({ txCount: 1 });
  const seen = [];
  const off = r.sync.subscribe((s) => seen.push(s.state));
  await r.sync.syncNow();
  assert.equal(seen.at(-1), 'idle');
  assert.ok(seen.includes('syncing'));
  off();
  await r.sync.syncNow();
  assert.equal(seen.filter((x) => x === 'idle').length, 1);
});

test('stop 之后：不再跑、不再排程、不再监听', async () => {
  const r = await setup({ txCount: 0 });
  r.sync.start();
  r.sync.stop();
  await r.store.saveTransaction({ kind: 'expense', amountMinor: 1, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  r.win.dispatchEvent(new Event('online'));
  await r.clock.advance(10000);
  await r.sync.syncNow();
  assert.equal(r.fetchFn.calls.length, 0);
});

test('Web Locks：另一个分页正在同步（ifAvailable 拿不到）→ 这轮跳过、不发请求', async () => {
  const used = [];
  const busy = { request: (name, opts, cb) => { used.push([name, opts]); return cb(null); } };
  const r = await setup({ txCount: 1, locks: busy });
  await r.sync.syncNow();
  assert.deepEqual(used, [['jizhang-sync', { ifAvailable: true }]]);
  assert.equal(r.fetchFn.calls.length, 0);
  const free = { request: (name, opts, cb) => cb({ name }) };
  const r2 = await setup({ txCount: 1, locks: free });
  await r2.sync.syncNow();
  assert.equal(r2.fetchFn.calls.length, 1);
});

test('上传请求与日志不含账目内容或 token', async () => {
  const logs = [];
  const orig = console.warn;
  console.warn = (...a) => logs.push(a.join(' '));
  try {
    const r = await setup({ txCount: 1, server: fakeServer(() => jsonRes(400, { code: '23514', message: 'secret-note tok-1' })) });
    await r.sync.syncNow();
  } finally { console.warn = orig; }
  assert.ok(logs.length > 0);
  for (const l of logs) assert.doesNotMatch(l, /tok-1|secret-note/);
});

// ---------- 任务 5 审核修正 ----------
const okRes = (rows) => jsonRes(201, rows.map((r) => ({ id: r.id, updated_at: r.updated_at })));

test('stop() 在一轮进行中：放行后不再送下一批、不排 retryTimer、状态 stopped', async () => {
  let release;
  const server = fakeServer(async (table, rows, { n }) => {
    if (n === 1) await new Promise((r) => { release = r; });
    return okRes(rows);
  });
  const r = await setup({ txCount: 0, server });
  for (let i = 0; i < 600; i++) await r.store.saveTransaction({ kind: 'expense', amountMinor: 1 + i, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  const p = r.sync.syncNow();
  await settle();
  r.sync.stop();
  release();
  await p;
  await r.clock.advance(400000);
  assert.equal(server.calls.length, 1);
  assert.equal(r.clock.pending(), 0);
  assert.equal(r.sync.status().state, 'stopped');
});

test('拿不到同步锁（别的分页在跑）→ 10 秒后再试一次、不算失败', async () => {
  let busy = true;
  const locks = { request: (name, opts, cb) => cb(busy ? null : { name }) };
  const r = await setup({ txCount: 1, locks });
  await r.sync.syncNow();
  assert.equal(r.fetchFn.calls.length, 0);
  assert.equal(r.sync.status().retryInMs, 0);
  busy = false;
  await r.clock.advance(10000);
  assert.equal(r.fetchFn.calls.length, 1);
});

test('防抖里只要有一次 force，就算后来是一般排程也不管退避', async () => {
  let fail = true;
  const server = fakeServer((t, rows) => (fail ? jsonRes(500, {}) : okRes(rows)));
  const r = await setup({ txCount: 1, server });
  r.sync.start();
  await r.clock.advance(1000); // 失败 → 退避 5 s
  fail = false;
  r.win.dispatchEvent(new Event('online')); // force
  r.doc.dispatchEvent(new Event('visibilitychange')); // 一般
  await r.clock.advance(1000);
  assert.equal(server.calls.length, 2);
  assert.equal(pendingTx(r.store), 0);
  r.sync.stop();
});

test('2xx 但回应不是清单 → 当失败退避、不清 dirty', async () => {
  for (const res of [() => jsonRes(201, { ok: true }), () => new Response('', { status: 201 })]) {
    const r = await setup({ txCount: 1, server: fakeServer(res) });
    await r.sync.syncNow();
    assert.equal(pendingTx(r.store), 1);
    assert.equal(r.sync.status().state, 'error');
  }
});

test('归属不对的分页不碰 sync_error（版本检查在认领核对之后）', async () => {
  const r = await setup({ txCount: 1, owner: 'u-A', appVersion: 'v-new' });
  await r.store.setMeta('syncErrorVersion', 'v-old');
  const [t] = await r.store.pendingRows('transactions');
  await r.store.markSyncError('transactions', t.id, '23514', t.updated_at);
  await r.sync.syncNow();
  assert.equal(r.store.syncCounts().errors, 1);
  assert.equal(await r.store.getMeta('syncErrorVersion'), 'v-old');
});

test('整批（≥10 笔）逐笔全是资料错 → 当系统错误：一笔都不标、退避；连续 20 笔全错就提早停', async () => {
  const server = fakeServer(() => jsonRes(400, { code: '23514' }));
  const r = await setup({ txCount: 30, server });
  await r.sync.syncNow();
  assert.equal(r.store.syncCounts().errors, 0);
  assert.equal(pendingTx(r.store), 30);
  assert.equal(r.sync.status().state, 'error');
  assert.equal(server.calls.length, 1 + 20);
  const small = await setup({ txCount: 3, server: fakeServer(() => jsonRes(400, { code: '23514' })) });
  await small.sync.syncNow();
  assert.equal(small.store.syncCounts().errors, 3); // 少于 10 笔：照标
});

test('只有 1 笔的批次资料错 → 直接标，不重送', async () => {
  const server = fakeServer(() => jsonRes(400, { code: '23514' }));
  const r = await setup({ txCount: 1, server });
  await r.sync.syncNow();
  assert.equal(server.calls.length, 1);
  assert.equal(r.store.syncCounts().errors, 1);
});

test('只把 5 位的 22xxx / 23xxx 当资料错', async () => {
  for (const code of ['23', '2351', '235140', '23514; drop', 'P0001', '42501']) {
    const r = await setup({ txCount: 1, server: fakeServer(() => jsonRes(400, { code })) });
    await r.sync.syncNow();
    assert.equal(r.store.syncCounts().errors, 0, code);
    assert.equal(r.sync.status().state, 'error', code);
  }
});

test('retryInMs 是「还剩多久」：halt（离线）后为 0、没有 timer', async () => {
  const r = await setup({ txCount: 1, server: fakeServer(() => jsonRes(500, {})) });
  await r.sync.syncNow();
  await r.clock.advance(2000);
  assert.equal(r.sync.status().retryInMs, 3000);
  r.onlineRef.v = false;
  await r.sync.syncNow();
  assert.equal(r.sync.status().retryInMs, 0);
  assert.equal(r.clock.pending(), 0);
});

test('syncNow 回传这次的结果', async () => {
  let r = await setup({ txCount: 1 });
  assert.equal(await r.sync.syncNow(), 'ok');
  r = await setup({ txCount: 1, server: fakeServer(() => jsonRes(500, {})) });
  assert.equal(await r.sync.syncNow(), 'fail');
  r = await setup({ txCount: 1, online: false });
  assert.equal(await r.sync.syncNow(), 'halt');
});

test('一轮进行中叫 syncNow，那轮回 500 → 不立刻再发，等退避', async () => {
  let release;
  const server = fakeServer(async (t, rows, { n }) => {
    if (n === 1) await new Promise((x) => { release = x; });
    return jsonRes(500, {});
  });
  const r = await setup({ txCount: 1, server });
  const p = r.sync.syncNow();
  await settle();
  r.sync.syncNow();
  release();
  await p;
  await settle();
  assert.equal(server.calls.length, 1);
  await r.clock.advance(5000);
  assert.equal(server.calls.length, 2);
});

test('引擎层：上传途中改同一笔 → 第一轮后仍待上传，下一轮送新内容', async () => {
  let release;
  let first = true;
  const server = fakeServer(async (t, rows) => {
    if (first) { first = false; await new Promise((x) => { release = x; }); }
    return okRes(rows);
  });
  const r = await setup({ txCount: 1, server });
  const [a] = await r.store.pendingRows('transactions');
  const p = r.sync.syncNow();
  await settle();
  await r.store.saveTransaction({ id: a.id, kind: 'expense', amountMinor: 4242, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  release();
  await p;
  assert.equal(pendingTx(r.store), 1);
  await r.sync.syncNow();
  assert.equal(server.calls.at(-1).rows[0].amount_minor, 4242);
  assert.equal(pendingTx(r.store), 0);
});

test('同一轮：第一批 401 刷新成功、第二批又 401 → fail，getSession 只多叫一次；逐笔路径的 401 也会刷新', async () => {
  const sessions = [];
  const getSession = async (f) => { sessions.push(f); return { session: { ...SESSION, access_token: f ? 'tok-2' : 'tok-1' } }; };
  let n = 0;
  const server = fakeServer((t, rows) => { n++; return n === 1 || n === 3 ? jsonRes(401, {}) : okRes(rows); });
  const r = await setup({ txCount: 0, server, getSession });
  for (let i = 0; i < 600; i++) await r.store.saveTransaction({ kind: 'expense', amountMinor: 1 + i, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  assert.equal(await r.sync.syncNow(), 'fail');
  assert.deepEqual(sessions, [null, 'tok-1']);

  const s2 = [];
  let m = 0;
  const server2 = fakeServer((t, rows) => {
    m++;
    if (m === 1) return jsonRes(400, { code: '23514' }); // 整批 → 逐笔
    if (m === 2) return jsonRes(401, {}); // 逐笔第一笔 401 → 刷新
    return okRes(rows);
  });
  const r2 = await setup({ txCount: 2, server: server2, getSession: async (f) => { s2.push(f); return { session: SESSION }; } });
  assert.equal(await r2.sync.syncNow(), 'ok');
  assert.equal(s2.length, 2);
  assert.equal(pendingTx(r2.store), 0);
});

test('halt 会清掉 retryTimer：先失败退避，再离线跑一轮 → 没有 timer', async () => {
  const r = await setup({ txCount: 1, server: fakeServer(() => jsonRes(500, {})) });
  await r.sync.syncNow();
  assert.equal(r.clock.pending(), 1);
  r.onlineRef.v = false;
  await r.sync.syncNow();
  assert.equal(r.clock.pending(), 0);
});

test('一轮里丢例外（写入失败、读 meta 失败）→ error、退避', async () => {
  let r = await setup({ txCount: 1 });
  r.db.failNextWrite(new Error('disk'));
  const orig = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await r.sync.syncNow(), 'fail');
    assert.equal(r.sync.status().state, 'error');
    r = await setup({ txCount: 1 });
    r.store.getMeta = async () => { throw new Error('idb'); };
    assert.equal(await r.sync.syncNow(), 'fail');
  } finally { console.warn = orig; }
});

test('服务器回 200 []（LWW 略过）→ pending 0', async () => {
  const r = await setup({ txCount: 2, server: fakeServer(() => jsonRes(200, [])) });
  assert.equal(await r.sync.syncNow(), 'ok');
  assert.equal(pendingTx(r.store), 0);
});

test('visibilityState hidden 时不排程', async () => {
  const r = await setup({ txCount: 0 });
  r.sync.start();
  await r.clock.advance(1000);
  await r.store.setMeta('noop', 1);
  r.doc.visibilityState = 'hidden';
  r.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(r.clock.pending(), 1); // 只剩 60 秒检查的计时器，没有排程
  r.sync.stop();
  assert.equal(r.clock.pending(), 0);
});

// ---------- 2e-3 Task 1：可靠性 ----------
const quiet = async (fn) => { const o = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = o; } };

test('一轮超过 ROUND_TIMEOUT_MS 没结束 → 当失败、放掉 running，之后照常重试', async () => {
  let hang = true;
  const r = await setup({ txCount: 1, getSession: async () => (hang ? new Promise(() => {}) : { session: SESSION }) });
  await quiet(async () => {
    const p = r.sync.syncNow();
    await r.clock.advance(ROUND_TIMEOUT_MS);
    assert.equal(await p, 'fail');
    assert.equal(r.sync.status().state, 'error');
    hang = false;
    await r.clock.advance(BACKOFF_BASE_MS);
  });
  assert.equal(r.fetchFn.calls.length, 1); // 退避后的新一轮真的跑了
  assert.equal(pendingTx(r.store), 0);
});

test('超时的旧轮之后才拿到资料 → 不写入（不会用旧资料盖新资料）', async () => {
  let release;
  let first = true;
  const row = { id: 'aaaaaaaa-0000-4000-8000-000000000001', kind: 'expense', amount_minor: 5, category_id: 'food', occurred_on: '2026-11-20', note: '', created_at: '2026-11-25T09:00:00.000Z', updated_at: '2026-11-25T09:00:00.000Z', deleted: false, server_updated_at: '2026-11-25T09:00:00.000001+00:00' };
  const server = fakeServer(null, (table) => {
    if (table === 'transactions' && first) { first = false; return new Promise((res) => { release = () => res(jsonRes(200, [row])); }); }
    return jsonRes(200, []);
  });
  const r = await setup({ txCount: 0, server });
  await quiet(async () => {
    const p = r.sync.syncNow();
    await settle(); // 先跑到卡住的拉取
    assert.equal(typeof release, 'function');
    await r.clock.advance(ROUND_TIMEOUT_MS);
    assert.equal(await p, 'fail');
    release();
    await settle();
  });
  assert.equal(r.store.transactions().length, 0);
});

test('halt 会清掉退避的等待时间：之后一般排程（60 秒检查）照常跑', async () => {
  const server = fakeServer(() => jsonRes(500, {}));
  const r = await setup({ txCount: 1, server });
  await quiet(() => r.sync.syncNow()); // 失败 → 退避 5 s
  r.onlineRef.v = false;
  await r.sync.syncNow(); // halt
  r.onlineRef.v = true;
  r.sync.schedule();
  await quiet(() => r.clock.advance(1000));
  assert.equal(server.calls.length, 2);
});

test('回前景：退避中也马上检查一次，但 30 秒内最多一次', async () => {
  const server = fakeServer(() => jsonRes(503, {}));
  const r = await setup({ txCount: 1, server });
  await quiet(async () => {
    r.sync.start();
    await r.clock.advance(1000);
    assert.equal(server.calls.length, 1); // 失败 → 退避
    r.doc.dispatchEvent(new Event('visibilitychange'));
    await r.clock.advance(1000);
    assert.equal(server.calls.length, 2); // 回前景：不管退避
    r.doc.dispatchEvent(new Event('visibilitychange'));
    await r.clock.advance(1000);
    assert.equal(server.calls.length, 2); // 30 秒内第二次：照退避
    await r.clock.advance(FOREGROUND_FORCE_MS);
    const before = server.calls.length;
    r.doc.dispatchEvent(new Event('visibilitychange'));
    await r.clock.advance(1000);
    assert.equal(server.calls.length, before + 1);
  });
  r.sync.stop();
});

test('防抖有上限：连续一直排程，最晚 DEBOUNCE_MAX_MS 内一定跑', async () => {
  const r = await setup({ txCount: 1 });
  for (let t = 0; t <= DEBOUNCE_MAX_MS; t += 500) {
    r.sync.schedule({ force: true });
    await r.clock.advance(500);
  }
  assert.equal(r.fetchFn.calls.length, 1);
});

test('上传与拉取的请求都不用浏览器快取（cache: no-store）', async () => {
  const r = await setup({ txCount: 1 });
  await r.sync.syncNow();
  assert.equal(r.fetchFn.calls[0].init.cache, 'no-store');
  assert.ok(r.fetchFn.gets.length > 0);
  for (const g of r.fetchFn.gets) assert.equal(g.init.cache, 'no-store');
});

// ---------- 2e-3 复审修正 ----------
test('复审 M1：stop() 时最后通知一次状态 stopped（让 Realtime 跟着关），之后不再通知', async () => {
  const r = await setup({ txCount: 0 });
  const seen = [];
  r.sync.subscribe((s) => seen.push(s.state));
  r.sync.stop();
  assert.deepEqual(seen, ['stopped']);
  r.sync.stop();
  assert.deepEqual(seen, ['stopped']);
});

test('复审 M3：getSession 卡到超时后才回、App 版本变了 → 旧轮不清 sync_error、不写 syncErrorVersion', async () => {
  let release;
  const r = await setup({ txCount: 1, appVersion: 'v-new', getSession: () => new Promise((res) => { release = () => res({ session: SESSION }); }) });
  await r.store.setMeta('syncErrorVersion', 'v-old');
  await quiet(async () => {
    const p = r.sync.syncNow();
    await settle();
    await r.clock.advance(ROUND_TIMEOUT_MS);
    assert.equal(await p, 'fail');
    release();
    await settle();
  });
  assert.equal(await r.store.getMeta('syncErrorVersion'), 'v-old');
});

test('2f-2 小事：App 版本变了要记 syncErrorVersion 时，账本已被别的分页清掉 → 不写回、停下', async () => {
  const r = await setup({ txCount: 1, appVersion: 'v-new' });
  await r.store.setMeta('syncErrorVersion', 'v-old');
  const write = r.db.write.bind(r.db);
  let done = false;
  r.db.write = async (c) => {
    if (!done && c.meta && 'syncErrorVersion' in c.meta) { done = true; await write({ clear: ['transactions', 'categories'], clearMeta: true, meta: { ledgerId: 'other-ledger' } }); }
    return write(c);
  };
  await r.sync.syncNow();
  assert.deepEqual(r.db.metaKeys(), ['ledgerId']);
  assert.equal(r.fetchFn.calls.length, 0);
  assert.equal(r.sync.status().state, 'other-owner');
});
