// 第二批 Task 8：登出、删账号时关掉这台手机的通知；开 App 核对这台手机的订阅是不是现在这个人的。
// - signOut 的 beforeServerLogout：锁里、核对账号之后、通知服务器登出之前叫；离线也叫；丢错吞掉；封顶 beforeServerLogoutMs。
// - 登出流程（sign-out.js）把 detachPush 接给 signOut；删账号流程（delete-account.js）在服务器已删之后、清本机之前叫 detachPush。
// - pushCheckLoop：开 App 核对，retry 就等回前景／连上网络再跑，拿到结果就不再跑。
// - app.js 不能在 Node 跑（一 import 就跑 boot）：读原文（去注释）检查接线。
// 测试资料全是假的（假 token、假订阅网址 https://web.push.apple.com/QFAKE…）；fetch 一律假的，没设定的网址丢错，不连网。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { stripComments } from './helpers/strip-comments.js';
import { signOut, saveSession } from '../js/auth.js';
import { runSignOut } from '../js/ui/sign-out.js';
import { runDeleteAccount, DELETE_TEXT } from '../js/ui/delete-account.js';
import * as push from '../js/push.js';
import { SUPABASE_URL } from '../js/config.js';

const fakeUuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FAR = Date.parse('2099-01-01T00:00:00Z');
const SESSION = { access_token: 'tok-A', refresh_token: 'ref-A', expires_at: FAR, user_id: 'u-A', email: 'a@example.invalid', platform: 'pwa' };
const EP = 'https://web.push.apple.com/QFAKE000000000000000000000008';
const res = (status, obj) => new Response(obj === undefined ? null : JSON.stringify(obj), { status });
const never = () => new Promise(() => {});
const flush = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
// 记下 setTimeout 的毫秒数（锁住预设时限）；finally 还原
async function delaysOf(fn) {
  const orig = globalThis.setTimeout;
  const seen = [];
  globalThis.setTimeout = (cb, ms, ...a) => { seen.push(ms); return orig(cb, ms, ...a); };
  try { await fn(); } finally { globalThis.setTimeout = orig; }
  return seen;
}
// fn 回来、再等 waitMs 之后，还有几个 setTimeout 没到期也没被清掉；finally 还原
async function pendingTimersAfter(fn, waitMs = 30) {
  const origSet = globalThis.setTimeout;
  const origClear = globalThis.clearTimeout;
  const live = new Set();
  globalThis.setTimeout = (cb, ms, ...a) => {
    const h = origSet((...x) => { live.delete(h); cb(...x); }, ms, ...a);
    live.add(h);
    return h;
  };
  globalThis.clearTimeout = (h) => { live.delete(h); return origClear(h); };
  try {
    await fn();
    await new Promise((r) => origSet(r, waitMs));
    return live.size;
  } finally {
    globalThis.setTimeout = origSet;
    globalThis.clearTimeout = origClear;
  }
}
// 等 p 最多 ms：还没回就回「测试：一直没回」（RED 时看得清楚，不会卡到整档逾时）；计时器一定清掉
async function orHang(p, ms = 1500) {
  let t = null;
  const hang = new Promise((r) => { t = setTimeout(() => r('测试：一直没回'), ms); });
  try {
    return await Promise.race([p, hang]);
  } finally {
    clearTimeout(t);
  }
}
// 假 Web Locks：马上给锁，记下进出（证明 beforeServerLogout 在锁里跑）
function enterLocks(log) {
  return {
    request: async (name, opts, fn) => {
      log.push(`lock:${name}:enter`);
      try { return await fn(); } finally { log.push(`lock:${name}:exit`); }
    },
  };
}
// 假 Web Locks：永远不给锁（别的分页卡住）→ signOut 等 waitMs 后不用锁直接做
const stuckLocks = { request: () => new Promise(() => {}) };
// 清本机（store.wipeLocal）那一次写入带 clearMeta：在 log 记 'wipe'
function markWipe(db, log) {
  const write = db.write.bind(db);
  db.write = async (c) => { if (c.clearMeta) log.push('wipe'); return write(c); };
}

// ---------------- signOut 的 beforeServerLogout ----------------

async function soSetup(session = SESSION) {
  let n = 0;
  const db = createMemoryDb();
  const store = createStore({ db, uuid: () => fakeUuid(++n) });
  await store.init();
  await store.setMetas({ owner_user_id: 'u-A', lastUserId: 'u-A' });
  if (session) await saveSession(store, session);
  await store.saveTransaction({ kind: 'expense', amountMinor: 690, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  const log = [];
  const fetchFn = async (url) => {
    log.push(`fetch:${url.replace(SUPABASE_URL, '')}`);
    if (url.includes('/auth/v1/logout')) return new Response(null, { status: 204 });
    throw new Error('测试：没设定的网址');
  };
  markWipe(db, log);
  return { db, store, log, fetchFn };
}
const LOGOUT = 'fetch:/auth/v1/logout?scope=local';

test('signOut：beforeServerLogout 收到 access token；在锁里、通知服务器登出之前、清本机之前叫', async () => {
  const { store, log, fetchFn } = await soSetup();
  const got = [];
  const ok = await signOut(store, () => log.push('reload'), {
    fetchFn, isOnline: () => true, userId: 'u-A', locks: enterLocks(log),
    beforeServerLogout: async (...a) => { got.push(a); log.push('detach'); },
  });
  assert.equal(ok, true);
  assert.deepEqual(got, [['tok-A']], '只叫一次、只给 token');
  assert.deepEqual(log, ['lock:jizhang-auth:enter', 'detach', LOGOUT, 'wipe', 'lock:jizhang-auth:exit', 'reload']);
});

test('signOut：离线也叫（token 照给）、不发登出请求；没给 userId 也照样叫', async () => {
  const { store, log, fetchFn } = await soSetup();
  const got = [];
  const ok = await signOut(store, () => log.push('reload'), {
    fetchFn, isOnline: () => false, beforeServerLogout: async (t) => { got.push(t); log.push('detach'); },
  });
  assert.equal(ok, true);
  assert.deepEqual(got, ['tok-A']);
  assert.deepEqual(log, ['detach', 'wipe', 'reload']);
});

test('signOut：session 已失效 → 收到 null（不发登出请求）；资料库没有 session、没给 userId → 也叫、收到 null', async () => {
  const a = await soSetup({ ...SESSION, invalid: true });
  const gotA = [];
  assert.equal(await signOut(a.store, () => a.log.push('reload'), {
    fetchFn: a.fetchFn, isOnline: () => true, userId: 'u-A', beforeServerLogout: async (t) => { gotA.push(t); a.log.push('detach'); },
  }), true);
  assert.deepEqual(gotA, [null]);
  assert.deepEqual(a.log, ['detach', 'wipe', 'reload']);
  const b = await soSetup(null);
  const gotB = [];
  assert.equal(await signOut(b.store, () => b.log.push('reload'), {
    fetchFn: b.fetchFn, isOnline: () => true, beforeServerLogout: async (t) => { gotB.push(t); b.log.push('detach'); },
  }), true);
  assert.deepEqual(gotB, [null]);
  assert.deepEqual(b.log, ['detach', 'wipe', 'reload']);
});

test('signOut：beforeServerLogout 同步丢错、reject → 照样通知服务器、清本机、reload', async () => {
  for (const bad of [() => { throw new Error('boom'); }, async () => { throw new TypeError('boom'); }]) {
    const { store, log, fetchFn } = await soSetup();
    let called = 0;
    const ok = await signOut(store, () => log.push('reload'), {
      fetchFn, isOnline: () => true, userId: 'u-A', beforeServerLogout: (t) => { called += 1; return bad(t); },
    });
    assert.equal(ok, true);
    assert.equal(called, 1);
    assert.deepEqual(log, [LOGOUT, 'wipe', 'reload']);
    assert.equal(store.transactions().length, 0);
  }
});

test('signOut：beforeServerLogout 永远不回 → beforeServerLogoutMs 到了照样登出（很快回来、reload），没有挂着的计时器', async () => {
  const { store, log, fetchFn } = await soSetup();
  let called = 0;
  let r;
  const t0 = performance.now();
  const live = await pendingTimersAfter(async () => {
    r = await orHang(signOut(store, () => log.push('reload'), {
      fetchFn, isOnline: () => true, userId: 'u-A', locks: enterLocks([]),
      beforeServerLogout: () => { called += 1; return never(); }, beforeServerLogoutMs: 50,
    }));
  });
  assert.equal(r, true);
  assert.ok(performance.now() - t0 < 1000, '1 秒内回来');
  assert.equal(called, 1);
  assert.deepEqual(log, [LOGOUT, 'wipe', 'reload']);
  assert.equal(live, 0);
});

test('signOut：beforeServerLogout 很快回来 → 封顶的计时器清掉（不留挂着的）；预设封顶 4 秒', async () => {
  const { store, log, fetchFn } = await soSetup();
  let called = 0;
  const live = await pendingTimersAfter(async () => {
    await signOut(store, () => log.push('reload'), {
      fetchFn, isOnline: () => false, userId: 'u-A', locks: enterLocks([]),
      beforeServerLogout: async () => { called += 1; },
    });
  });
  assert.equal(called, 1);
  assert.equal(live, 0);
  const b = await soSetup();
  let calledB = 0;
  const seen = await delaysOf(async () => {
    await signOut(b.store, () => {}, {
      fetchFn: b.fetchFn, isOnline: () => false, userId: 'u-A', locks: enterLocks([]),
      beforeServerLogout: async () => { calledB += 1; },
    });
  });
  assert.equal(calledB, 1);
  assert.ok(seen.includes(4000), String(seen));
});

test('signOut：拿不到锁（别的分页卡住）→ 不用锁直接做的那条路也叫 beforeServerLogout（在登出请求之前）', async () => {
  const { store, log, fetchFn } = await soSetup();
  const got = [];
  const orig = console.warn;
  console.warn = () => {};
  let ok;
  try {
    ok = await signOut(store, () => log.push('reload'), {
      fetchFn, isOnline: () => true, userId: 'u-A', locks: stuckLocks, waitMs: 20,
      beforeServerLogout: async (t) => { got.push(t); log.push('detach'); },
    });
  } finally {
    console.warn = orig;
  }
  assert.equal(ok, true);
  assert.deepEqual(got, ['tok-A']);
  assert.deepEqual(log, ['detach', LOGOUT, 'wipe', 'reload']);
});

test('signOut：资料库是别的账号（switched）、session 已经没有（gone）→ 不叫 beforeServerLogout', async () => {
  const a = await soSetup({ ...SESSION, user_id: 'u-B', access_token: 'tok-B' });
  let calledA = 0;
  assert.equal(await signOut(a.store, () => a.log.push('reload'), {
    fetchFn: a.fetchFn, isOnline: () => true, userId: 'u-A', beforeServerLogout: async () => { calledA += 1; },
  }), 'switched');
  assert.equal(calledA, 0);
  const b = await soSetup(null);
  let calledB = 0;
  assert.equal(await signOut(b.store, () => b.log.push('reload'), {
    fetchFn: b.fetchFn, isOnline: () => true, userId: 'u-A', beforeServerLogout: async () => { calledB += 1; },
  }), 'gone');
  assert.equal(calledB, 0);
  assert.deepEqual([...a.log, ...b.log], [], '都没发请求、没清、没 reload');
});

// ---------------- 登出流程（sign-out.js）接上 detachPush ----------------

// 照 tests/settings-signout.test.js 的 setup（都传上去了 → 一个确认框）
async function flowSetup() {
  let n = 0;
  const db = createMemoryDb();
  const store = createStore({ db, uuid: () => fakeUuid(++n) });
  await store.init();
  await store.setMetas({ session: SESSION, lastUserId: 'u-A', owner_user_id: 'u-A' });
  await store.saveTransaction({ kind: 'expense', amountMinor: 690, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  await store.markUploaded('transactions', await store.pendingRows('transactions'), []);
  await store.markUploaded('categories', await store.pendingRows('categories'), []);
  const log = [];
  const pushBodies = [];
  const fetchFn = async (url, init) => {
    if (url === `${SUPABASE_URL}/functions/v1/push-sub`) {
      const body = JSON.parse(init.body);
      pushBodies.push({ body, auth: init.headers.Authorization });
      log.push(`fetch:push-sub:${body.action}`);
      return res(200, { ok: true });
    }
    log.push(`fetch:${url.replace(SUPABASE_URL, '')}`);
    if (url.includes('/auth/v1/logout')) return new Response(null, { status: 204 });
    throw new Error('测试：没设定的网址');
  };
  markWipe(db, log);
  const dialogs = {
    choiceDialog: async (o) => { log.push(`choice:${o.title}`); return 'cancel'; },
    confirmDialog: async (o) => { log.push(`confirm:${o.title}`); return true; },
    messageDialog: async (o) => { log.push(`message:${o.title}`); },
  };
  const deps = {
    store, userId: 'u-A', fetchFn, dialogs,
    sync: { stop: () => log.push('sync.stop'), status: () => ({ state: 'idle' }), syncNow: async () => 'ok' },
    realtime: { stop: () => log.push('realtime.stop') },
    onStartSync: async () => 'mine',
    storage: { removeItem: () => {} },
    isOnline: () => true,
    reload: () => log.push('reload'),
    announce: () => {},
    onBusy: () => {},
    block: (text) => { log.push(`block:${text}`); return () => log.push('unblock'); },
    exportCsv: () => {},
  };
  return { store, log, deps, pushBodies };
}
// 假 win（只有 pushDetach 用到的）：取注册、取订阅、本机 unsubscribe（可换成永远不回）
function detachWin({ unsubscribe = () => Promise.resolve(true) } = {}) {
  const log = [];
  const sub = { endpoint: EP, unsubscribe() { log.push('unsubscribe'); return unsubscribe(); } };
  const reg = { pushManager: { getSubscription() { log.push('getSubscription'); return Promise.resolve(sub); } } };
  const win = {
    navigator: { serviceWorker: { getRegistration() { log.push('getRegistration'); return Promise.resolve(reg); } } },
    PushManager: function PushManager() {},
  };
  return { win, log };
}

test('登出流程：注入的 detachPush 收到 token，在挡住画面之后、登出请求之前、清本机之前', async () => {
  const { store, log, deps } = await flowSetup();
  const got = [];
  assert.equal(await runSignOut({ ...deps, detachPush: async (...a) => { got.push(a); log.push('detach'); } }), 'done');
  assert.deepEqual(got, [['tok-A']]);
  const d = log.indexOf('detach');
  assert.ok(d > log.indexOf('block:正在登出…'), log.join(' | '));
  assert.ok(log.indexOf('block:正在登出…') >= 0, '有挡住画面');
  assert.ok(d < log.indexOf(LOGOUT) && log.indexOf(LOGOUT) < log.indexOf('wipe'), log.join(' | '));
  assert.equal(log.at(-1), 'reload');
  assert.equal(store.transactions().length, 0);
});

test('登出流程：detachPush 用真的 pushDetach＋假 win，本机 unsubscribe() 永远不回（totalMs 100）→ 登出照样完成、reload；服务器 unsubscribe 带 endpoint 与 Bearer', async () => {
  const { store, log, deps, pushBodies } = await flowSetup();
  const w = detachWin({ unsubscribe: never });
  const t0 = performance.now();
  const r = await orHang(runSignOut({ ...deps, detachPush: (token) => push.pushDetach({ win: w.win, fetchFn: deps.fetchFn, token, totalMs: 100 }) }));
  assert.equal(r, 'done');
  assert.ok(performance.now() - t0 < 1500, '很快回来');
  assert.deepEqual(w.log, ['getRegistration', 'getSubscription', 'unsubscribe'], '本机取消有被叫到');
  assert.deepEqual(pushBodies, [{ body: { endpoint: EP, action: 'unsubscribe' }, auth: 'Bearer tok-A' }]);
  assert.ok(log.indexOf('fetch:push-sub:unsubscribe') < log.indexOf(LOGOUT), log.join(' | '));
  assert.equal(log.at(-1), 'reload');
  assert.equal(store.transactions().length, 0);
});

test('原始码：sign-out.js 预设 detachPush = (token) => pushDetach({ fetchFn, token })（import 自 ../push.js），传给 signOut 的 beforeServerLogout', () => {
  const src = stripComments(readFileSync(new URL('../js/ui/sign-out.js', import.meta.url), 'utf8'));
  assert.match(src, /^import \{ pushDetach \} from '\.\.\/push\.js';$/m);
  assert.match(src, /\bdetachPush = \(token\) => pushDetach\(\{ fetchFn, token \}\),/);
  assert.match(src, /\bbeforeServerLogout: detachPush\b/);
});

// ---------------- 删账号流程（delete-account.js）接上 detachPush ----------------

// 照 tests/delete-account-ui.test.js 的 setup
async function delSetup({ deleteRes = () => res(200, { ok: true }), refreshRes } = {}) {
  let n = 0;
  const db = createMemoryDb();
  const store = createStore({ db, uuid: () => fakeUuid(++n) });
  await store.init();
  await store.setMetas({ session: SESSION, owner_user_id: 'u-A', lastUserId: 'u-A' });
  await store.saveTransaction({ kind: 'expense', amountMinor: 690, categoryId: 'food', occurredOn: '2026-11-20', note: '' });
  const log = [];
  const fetchFn = async (url, init) => {
    log.push(`fetch:${url.replace(SUPABASE_URL, '')}`);
    if (url.includes('/functions/v1/delete-account')) return deleteRes(url, init);
    if (url.includes('/auth/v1/token')) return refreshRes ? refreshRes() : res(500, {});
    throw new Error('测试：没设定的网址');
  };
  markWipe(db, log);
  const dialogs = {
    choiceDialog: async () => 'continue',
    confirmDialog: async () => true,
    messageDialog: async (o) => { log.push(`message:${o.title}`); dialogs.lastMessage = o; },
  };
  const deps = {
    store, fetchFn, dialogs, userId: 'u-A',
    storage: { removeItem: () => {} },
    sync: { stop: () => log.push('sync.stop') },
    realtime: { stop: () => log.push('realtime.stop') },
    isOnline: () => true,
    reload: () => log.push('reload'),
    announce: () => log.push('announce'),
    onBusy: () => {},
    block: () => () => {},
    exportCsv: () => {},
    deleteTimeoutMs: 30,
  };
  return { store, log, deps };
}
const DEL = 'fetch:/functions/v1/delete-account';

test('删账号成功：detachPush 叫 1 次、不带参数，在服务器已删之后、清本机之前', async () => {
  const { store, log, deps } = await delSetup();
  const got = [];
  assert.equal(await runDeleteAccount({ ...deps, detachPush: async (...a) => { got.push(a); log.push('detach'); } }), 'done');
  assert.deepEqual(got, [[]]);
  assert.deepEqual(log, ['sync.stop', 'realtime.stop', DEL, 'detach', 'wipe', 'announce', `message:${DELETE_TEXT.doneTitle}`, 'reload']);
  assert.equal(store.transactions().length, 0);
});

test('删账号失败（500、401 后刷新失效、两次逾时）→ 不叫 detachPush', async () => {
  const hangUntilAbort = (url, init) => new Promise((_, reject) => {
    const guard = setTimeout(() => reject(new Error('测试：逾时没触发')), 1000);
    init.signal.addEventListener('abort', () => { clearTimeout(guard); reject(new DOMException('aborted', 'AbortError')); });
  });
  const cases = [
    { deleteRes: () => res(500, { error: '暂时无法删除，请稍后再试' }) },
    { deleteRes: () => res(401, { error: '请重新登录后再试' }), refreshRes: () => res(400, { error_code: 'refresh_token_not_found' }) },
    { deleteRes: hangUntilAbort },
  ];
  for (const c of cases) {
    const { store, log, deps } = await delSetup(c);
    let called = 0;
    const orig = console.warn;
    console.warn = () => {};
    try {
      assert.equal(await runDeleteAccount({ ...deps, detachPush: async () => { called += 1; } }), 'fail');
    } finally {
      console.warn = orig;
    }
    assert.equal(called, 0, log.join(' | '));
    assert.ok(!log.includes('wipe'));
    assert.equal(store.transactions().length, 1);
  }
});

test('删账号：detachPush 同步丢错、reject → 照样清本机、告知已删除', async () => {
  for (const bad of [() => { throw new Error('boom'); }, async () => { throw new TypeError('boom'); }]) {
    const { store, log, deps } = await delSetup();
    let called = 0;
    assert.equal(await runDeleteAccount({ ...deps, detachPush: () => { called += 1; return bad(); } }), 'done');
    assert.equal(called, 1);
    assert.ok(log.includes('wipe'));
    assert.equal(log.at(-1), 'reload');
    assert.equal(store.transactions().length, 0);
  }
});

test('删账号：detachPush 永远不回 → detachMs 到了照样清本机、完成（很快回来），没有挂着的计时器；预设封顶 4 秒', async () => {
  const { store, log, deps } = await delSetup();
  let called = 0;
  let r;
  const t0 = performance.now();
  const live = await pendingTimersAfter(async () => {
    r = await orHang(runDeleteAccount({ ...deps, detachPush: () => { called += 1; return never(); }, detachMs: 50 }));
  });
  assert.equal(r, 'done');
  assert.ok(performance.now() - t0 < 1000, '1 秒内回来');
  assert.equal(called, 1);
  assert.ok(log.includes('wipe'));
  assert.equal(log.at(-1), 'reload');
  assert.equal(store.transactions().length, 0);
  assert.equal(live, 0);
  const b = await delSetup();
  let calledB = 0;
  const seen = await delaysOf(async () => {
    assert.equal(await runDeleteAccount({ ...b.deps, detachPush: async () => { calledB += 1; } }), 'done');
  });
  assert.equal(calledB, 1);
  assert.ok(seen.includes(4000), String(seen));
});

test('删账号：detachPush 很快回来、detachMs 用预设 4 秒 → 流程结束后没有留下的计时器（封顶的计时器有清掉）', async () => {
  const { log, deps } = await delSetup();
  let called = 0;
  let r;
  const live = await pendingTimersAfter(async () => {
    r = await runDeleteAccount({ ...deps, detachPush: async () => { called += 1; } });
  });
  assert.equal(r, 'done');
  assert.equal(called, 1);
  assert.ok(log.includes('wipe'));
  assert.equal(live, 0);
});

test('原始码：delete-account.js 预设 detachPush = () => pushDetach({ token: null })（import 自 ../push.js：服务器删账号会连带删订阅，不叫服务器）', () => {
  const src = stripComments(readFileSync(new URL('../js/ui/delete-account.js', import.meta.url), 'utf8'));
  assert.match(src, /^import \{ pushDetach \} from '\.\.\/push\.js';$/m);
  assert.match(src, /\bdetachPush = \(\) => pushDetach\(\{ token: null \}\),/);
  assert.match(src, /\bdetachMs = 4000,/);
});

// ---------------- pushCheckLoop ----------------

// 假 doc／win：记下 addEventListener／removeEventListener，fire(type) 手动派事件
function fakeTarget(extra = {}) {
  const map = new Map();
  const log = [];
  return Object.assign({
    log,
    addEventListener(type, fn) {
      log.push(`add:${type}`);
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      log.push(`remove:${type}`);
      if (map.has(type)) map.get(type).delete(fn);
    },
    fire(type) { for (const fn of [...(map.get(type) || [])]) fn({ type }); },
    count(type) { return map.has(type) ? map.get(type).size : 0; },
  }, extra);
}
// check 依序回 results（值、或 () => 值／promise／丢错）；calls() 是叫了几次
function checker(results) {
  const q = [...results];
  let calls = 0;
  const check = () => {
    calls += 1;
    const r = q.shift();
    return typeof r === 'function' ? r() : Promise.resolve(r);
  };
  return { check, calls: () => calls };
}
function loop(results, { stopped } = {}) {
  const doc = fakeTarget({ hidden: false });
  const win = fakeTarget();
  const c = checker(results);
  const ret = push.pushCheckLoop({ check: c.check, doc, win, ...(stopped ? { stopped } : {}) });
  return { doc, win, c, ret };
}
const listening = (t) => t.doc.count('visibilitychange') + t.win.count('online');

test('pushCheckLoop：马上跑一次（同步就叫 check）；retry → 等回前景（看得到时）再跑；看不见的 visibilitychange 不跑；kept → 移除监听、不再跑', async () => {
  const t = loop(['retry', 'kept']);
  assert.equal(t.ret, undefined);
  assert.equal(t.c.calls(), 1, '马上跑一次');
  await flush();
  assert.equal(t.c.calls(), 1, '没事件就不再跑');
  assert.equal(t.doc.count('visibilitychange'), 1);
  assert.equal(t.win.count('online'), 1);
  t.doc.hidden = true;
  t.doc.fire('visibilitychange');
  await flush();
  assert.equal(t.c.calls(), 1, '变成看不见不跑');
  t.doc.hidden = false;
  t.doc.fire('visibilitychange');
  await flush();
  assert.equal(t.c.calls(), 2, '回前景再跑');
  assert.equal(listening(t), 0, 'kept 之后监听都移除');
  t.doc.fire('visibilitychange');
  t.win.fire('online');
  await flush();
  assert.equal(t.c.calls(), 2);
});

test('pushCheckLoop：retry → 连上网络（online）再跑；dropped → 移除监听', async () => {
  const t = loop(['retry', 'dropped']);
  await flush();
  t.win.fire('online');
  await flush();
  assert.equal(t.c.calls(), 2);
  assert.equal(listening(t), 0);
  assert.ok(t.doc.log.includes('remove:visibilitychange') && t.win.log.includes('remove:online'));
});

test('pushCheckLoop：kept、dropped、skip 各自停（第一次就拿到 → 先挂好的两个监听马上移除；retry 之后拿到 → 两个都移除）', async () => {
  for (const end of ['kept', 'dropped', 'skip']) {
    const a = loop([end]);
    await flush();
    assert.equal(a.c.calls(), 1, end);
    assert.equal(listening(a), 0, `${end}：监听都移除`);
    assert.deepEqual([...a.doc.log, ...a.win.log], ['add:visibilitychange', 'remove:visibilitychange', 'add:online', 'remove:online'], `${end}：先挂好、拿到结果就移除`);
    const b = loop(['retry', end]);
    await flush();
    b.win.fire('online');
    await flush();
    assert.equal(b.c.calls(), 2, end);
    assert.equal(listening(b), 0, `${end}：监听都移除`);
    b.win.fire('online');
    b.doc.fire('visibilitychange');
    await flush();
    assert.equal(b.c.calls(), 2, `${end}：之后不再跑`);
  }
});

test('pushCheckLoop：check 同步丢错、reject、回看不懂的值 → 当 retry（继续等事件）；监听只挂一次', async () => {
  const t = loop([() => { throw new Error('boom'); }, () => Promise.reject(new TypeError('x')), undefined, 'kept']);
  await flush();
  assert.equal(t.c.calls(), 1);
  assert.equal(listening(t), 2, '丢错当 retry：监听还在');
  t.win.fire('online');
  await flush();
  t.doc.fire('visibilitychange');
  await flush();
  assert.equal(t.c.calls(), 3);
  assert.equal(listening(t), 2, '还在等');
  assert.equal(t.doc.log.filter((x) => x === 'add:visibilitychange').length, 1, '只挂一次');
  assert.equal(t.win.log.filter((x) => x === 'add:online').length, 1, '只挂一次');
  t.win.fire('online');
  await flush();
  assert.equal(t.c.calls(), 4);
  assert.equal(listening(t), 0);
});

test('pushCheckLoop：同时只跑一个（跑着时来的事件不另开一轮；那一轮回 retry 才补跑一次）', async () => {
  const d = deferred();
  const t = loop(['retry', () => d.promise, 'kept']);
  await flush();
  t.win.fire('online');
  assert.equal(t.c.calls(), 2);
  t.win.fire('online');
  t.doc.fire('visibilitychange');
  await flush();
  assert.equal(t.c.calls(), 2, '跑着时来的事件不另开一轮');
  d.resolve('retry');
  await flush();
  assert.equal(t.c.calls(), 3, '跑着时来过事件 → 回 retry 后补跑一次');
  assert.equal(listening(t), 0, '补跑那轮回 kept → 移除监听');
  t.doc.fire('visibilitychange');
  await flush();
  assert.equal(t.c.calls(), 3);
});

test('pushCheckLoop：第一次跑之前就挂好监听；跑着时来 online → 那一轮回 retry 后自动补跑一次（中间不再派事件）', async () => {
  const d = deferred();
  const t = loop([() => d.promise, 'kept']);
  assert.equal(listening(t), 2, '第一次跑之前就挂好两个监听');
  t.win.fire('online');
  await flush();
  assert.equal(t.c.calls(), 1, '跑着时不另开一轮');
  d.resolve('retry');
  await flush();
  assert.equal(t.c.calls(), 2, '跑完马上补跑一次');
  assert.equal(listening(t), 0);
});

test('pushCheckLoop：跑着时来的 visibilitychange 是看不见的（hidden）→ 不补跑，继续等事件', async () => {
  const d = deferred();
  const t = loop([() => d.promise, 'kept']);
  assert.equal(listening(t), 2, '第一次跑之前就挂好两个监听');
  t.doc.hidden = true;
  t.doc.fire('visibilitychange');
  d.resolve('retry');
  await flush();
  assert.equal(t.c.calls(), 1);
  assert.equal(listening(t), 2, '还在等下一次事件');
});

test('pushCheckLoop：跑着时来 online，但那一轮回 kept → 不补跑、监听已移除', async () => {
  const d = deferred();
  const t = loop([() => d.promise, 'retry']);
  t.win.fire('online');
  d.resolve('kept');
  await flush();
  assert.equal(t.c.calls(), 1);
  assert.equal(listening(t), 0);
  assert.deepEqual(t.win.log, ['add:online', 'remove:online']);
  assert.deepEqual(t.doc.log, ['add:visibilitychange', 'remove:visibilitychange']);
});

test('pushCheckLoop：跑着时来了好几个事件 → 只补跑一次（补跑那轮期间没事件就不再跑）', async () => {
  const d1 = deferred();
  const d2 = deferred();
  const t = loop([() => d1.promise, () => d2.promise, 'kept']);
  t.win.fire('online');
  t.win.fire('online');
  t.doc.fire('visibilitychange');
  t.win.fire('online');
  await flush();
  assert.equal(t.c.calls(), 1);
  d1.resolve('retry');
  await flush();
  assert.equal(t.c.calls(), 2, '只补跑一次');
  d2.resolve('retry');
  await flush();
  assert.equal(t.c.calls(), 2, '补跑那轮期间没事件 → 不再跑');
  assert.equal(listening(t), 2, '还在等下一次事件');
});

test('pushCheckLoop：跑着时来了事件、跑完前 stopped() 变 true → 补跑前看 stopped：不补跑、两个监听都移除', async () => {
  let stop = false;
  const d = deferred();
  const t = loop([() => d.promise, 'kept'], { stopped: () => stop });
  t.win.fire('online');
  stop = true;
  d.resolve('retry');
  await flush();
  assert.equal(t.c.calls(), 1, '补跑前看 stopped');
  assert.equal(listening(t), 0);
});

test('pushCheckLoop：stopped() 变 true 之后（例如出现阻挡画面）→ 事件来也不跑、两个监听都移除', async () => {
  let stop = false;
  const t = loop(['retry', 'kept'], { stopped: () => stop });
  await flush();
  assert.equal(listening(t), 2);
  stop = true;
  t.win.fire('online');
  await flush();
  assert.equal(t.c.calls(), 1);
  assert.equal(listening(t), 0);
  t.doc.fire('visibilitychange');
  await flush();
  assert.equal(t.c.calls(), 1);
});

test('pushCheckLoop：一开始 stopped() 就是 true → 一次都不跑、不挂监听', async () => {
  const t = loop(['kept'], { stopped: () => true });
  await flush();
  assert.equal(t.c.calls(), 0);
  assert.deepEqual([...t.doc.log, ...t.win.log], []);
});

test('pushCheckLoop：stopped() 一开始就丢错 → 当成 true：一次都不跑、不挂监听', async () => {
  const t = loop(['kept'], { stopped: () => { throw new Error('boom'); } });
  await flush();
  assert.equal(t.c.calls(), 0);
  assert.deepEqual([...t.doc.log, ...t.win.log], []);
});

// ---------------- app.js 接线（读原文） ----------------

test('app.js：mountShell 在「回前景叫 settings.enter」之后、Telegram 那段之前接上 pushCheckLoop；只在不是 Telegram 而且没有阻挡画面时；stopped 看 blockingShown；getToken 等锁 3 秒', () => {
  const app = stripComments(readFileSync(new URL('../js/app.js', import.meta.url), 'utf8'));
  const a = app.indexOf('function mountShell(');
  assert.ok(a >= 0, '找得到 function mountShell(');
  const b = app.indexOf('\n}\n', a);
  assert.ok(b > a, '找得到 mountShell 的结尾');
  const shell = app.slice(a, b);
  assert.equal(shell.split('pushCheckLoop(').length - 1, 1, 'mountShell 里只有一处 pushCheckLoop(');
  assert.equal(app.split('pushCheckLoop(').length - 1, 1, '整个 app.js 只有一处');
  const at = shell.indexOf('pushCheckLoop(');
  const vis = "document.addEventListener('visibilitychange', () => { if (!document.hidden) settings.enter(); });";
  const v = shell.indexOf(vis);
  assert.ok(v >= 0, '找得到回前景叫 settings.enter 那行');
  assert.ok(at > v + vis.length, '在那行之后');
  assert.ok(shell.indexOf('realtime.start();') < v, 'realtime.start() 在更前面');
  const tg = shell.indexOf('if (telegram) {');
  assert.ok(tg > at, '在 if (telegram) { 之前');
  // 所在的 if：条件含 !telegram 与 !blockingShown，而且 pushCheckLoop 在它的大括号里
  const ifAt = shell.lastIndexOf('if (', at);
  assert.ok(ifAt > v + vis.length, '有自己的 if');
  const open = shell.indexOf('{', ifAt);
  const cond = shell.slice(ifAt, open);
  assert.match(cond, /!telegram\b/);
  assert.match(cond, /!blockingShown\b/);
  const inner = shell.slice(open, at);
  assert.equal(inner.split('{').length - inner.split('}').length, 1, 'pushCheckLoop 在那个 if 的大括号里');
  assert.match(inner, /const getToken = async \(\) => \{ try \{ const r = await getValidSession\(store, fetchFn, \{ waitMs: 3000 \}\); return r && r\.session \? r\.session\.access_token : null; \} catch \{ return null; \} \};/);
  const call = shell.slice(at, shell.indexOf(';', at) + 1);
  assert.equal(call, 'pushCheckLoop({ check: () => pushCheckOnOpen({ fetchFn, getToken, telegram }), stopped: () => blockingShown });');
  assert.match(app, /^import \{ pushCheckLoop, pushCheckOnOpen \} from '\.\/push\.js';$/m);
});
