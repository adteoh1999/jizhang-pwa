// 2f Task 7：站主判断（每天最多问一次服务器；快取绑账号，审核 M4）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import * as oc from '../js/owner-check.js';
import { adminRows } from '../js/ui/settings.js';
import { SUPABASE_URL } from '../js/config.js';

const { refreshOwnerFlag, readOwnerFlag, usesAuto, OWNER_CHECK_MS, OWNER_FLAG_KEY } = oc;
const need = (name) => { assert.equal(typeof oc[name], 'function', `owner-check.js 要 export ${name}`); return oc[name]; };
const FAR = Date.parse('2099-01-01T00:00:00Z');
const NOW = Date.parse('2026-11-25T10:00:00Z');
const sessionOf = (id) => ({ access_token: `tok-${id}`, refresh_token: `ref-${id}`, expires_at: FAR, user_id: id, email: `${id}@example.invalid`, platform: 'pwa' });
const res = (status, obj) => new Response(obj === undefined ? null : JSON.stringify(obj), { status });

async function setup({ session = sessionOf('u-A'), flag, reply = () => res(200, { owner: true }), online = true } = {}) {
  const db = createMemoryDb();
  const store = createStore({ db });
  await store.init();
  await store.setMetas({ session, ...(flag === undefined ? {} : { [OWNER_FLAG_KEY]: flag }) });
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url: url.replace(SUPABASE_URL, ''), body: JSON.parse(init.body), auth: init.headers.Authorization });
    return reply(url, init);
  };
  const opts = { fetchFn, userId: 'u-A', now: () => NOW, isOnline: () => online };
  return { store, calls, opts };
}

test('200 {owner:true} → 回 true，记下 {userId, value:true, checkedAt}', async () => {
  const { store, calls, opts } = await setup();
  assert.equal(await refreshOwnerFlag(store, opts), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/functions/v1/invites');
  assert.deepEqual(calls[0].body, { action: 'check' });
  assert.equal(calls[0].auth, 'Bearer tok-u-A');
  assert.deepEqual(await store.getMeta(OWNER_FLAG_KEY), { userId: 'u-A', value: true, checkedAt: NOW });
  assert.equal(await readOwnerFlag(store, 'u-A'), true);
});

test('200 {owner:false} → 回 false，记下 value:false', async () => {
  const { store, opts } = await setup({ reply: () => res(200, { owner: false }) });
  assert.equal(await refreshOwnerFlag(store, opts), false);
  assert.deepEqual(await store.getMeta(OWNER_FLAG_KEY), { userId: 'u-A', value: false, checkedAt: NOW });
  assert.equal(await readOwnerFlag(store, 'u-A'), false);
});

test('403 → 当成不是站主（旧版服务器）', async () => {
  const { store, opts } = await setup({ reply: () => res(403, { error: '没有权限' }) });
  assert.equal(await refreshOwnerFlag(store, opts), false);
  assert.equal((await store.getMeta(OWNER_FLAG_KEY)).value, false);
});

test('500 → 回 null，旧值不变、不记时间（下次再问）', async () => {
  const old = { userId: 'u-A', value: true, checkedAt: NOW - OWNER_CHECK_MS - 1 };
  const { store, opts } = await setup({ flag: old, reply: () => res(500, {}) });
  assert.equal(await refreshOwnerFlag(store, opts), null);
  assert.deepEqual(await store.getMeta(OWNER_FLAG_KEY), old);
});

test('401、2xx 但内容不对（owner 不是布尔）、断网 → 都回 null、不写', async () => {
  for (const reply of [() => res(401, {}), () => res(200, { owner: 'yes' }), () => res(200, {}), () => { throw new TypeError('net'); }]) {
    const { store, opts } = await setup({ reply });
    assert.equal(await refreshOwnerFlag(store, opts), null);
    assert.equal(await store.getMeta(OWNER_FLAG_KEY), undefined);
  }
});

test('同一个账号 24 小时内不重查；满 24 小时才再问', async () => {
  const { store, calls, opts } = await setup({ flag: { userId: 'u-A', value: true, checkedAt: NOW - OWNER_CHECK_MS + 1 } });
  assert.equal(await refreshOwnerFlag(store, opts), null);
  assert.equal(calls.length, 0);
  await store.setMeta(OWNER_FLAG_KEY, { userId: 'u-A', value: true, checkedAt: NOW - OWNER_CHECK_MS });
  assert.equal(await refreshOwnerFlag(store, opts), true);
  assert.equal(calls.length, 1);
});

test('检查时间比现在还晚（时钟被调过）→ 当作过期、重查', async () => {
  const { calls, store, opts } = await setup({ flag: { userId: 'u-A', value: false, checkedAt: NOW + 60_000 } });
  assert.equal(await refreshOwnerFlag(store, opts), true);
  assert.equal(calls.length, 1);
});

test('快取是别的账号的：不算数（读出 false）、照样去问（M4）', async () => {
  const { store, calls, opts } = await setup({ flag: { userId: 'u-OLD', value: true, checkedAt: NOW } });
  assert.equal(await readOwnerFlag(store, 'u-A'), false);
  assert.equal(await refreshOwnerFlag(store, opts), true);
  assert.equal(calls.length, 1);
  assert.equal((await store.getMeta(OWNER_FLAG_KEY)).userId, 'u-A');
});

test('离线 → 不问、回 null', async () => {
  const { store, calls, opts } = await setup({ online: false });
  assert.equal(await refreshOwnerFlag(store, opts), null);
  assert.equal(calls.length, 0);
});

test('拿不到可用的登录（失效）→ 不问、回 null', async () => {
  const { store, calls, opts } = await setup({ session: { ...sessionOf('u-A'), invalid: true } });
  assert.equal(await refreshOwnerFlag(store, opts), null);
  assert.equal(calls.length, 0);
});

test('资料库里登录的已经不是这个账号 → 不问、回 null', async () => {
  const { store, calls, opts } = await setup({ session: sessionOf('u-B') });
  assert.equal(await refreshOwnerFlag(store, opts), null);
  assert.equal(calls.length, 0);
  assert.equal(await store.getMeta(OWNER_FLAG_KEY), undefined);
});

test('回应晚到、途中账号已换成 B → 不写（M4）', async () => {
  let store;
  const ctx = await setup({
    reply: async () => {
      await store.setMeta('session', sessionOf('u-B')); // 等回应时别的分页换了账号
      return res(200, { owner: true });
    },
  });
  store = ctx.store;
  assert.equal(await refreshOwnerFlag(store, ctx.opts), null);
  assert.equal(await store.getMeta(OWNER_FLAG_KEY), undefined);
});

test('同时叫两次（回前景＋打开设置页）→ 只问服务器一次，两边拿到同一个结果', async () => {
  const { store, calls, opts } = await setup();
  const [a, b] = await Promise.all([refreshOwnerFlag(store, opts), refreshOwnerFlag(store, opts)]);
  assert.equal(calls.length, 1);
  assert.equal(a, true);
  assert.equal(b, true);
});

test('readOwnerFlag：没有快取、value 不是 true → false', async () => {
  const { store } = await setup();
  assert.equal(await readOwnerFlag(store, 'u-A'), false);
  await store.setMeta(OWNER_FLAG_KEY, { userId: 'u-A', value: 'true', checkedAt: NOW });
  assert.equal(await readOwnerFlag(store, 'u-A'), false);
});

test('adminRows：只有站主才有管理用的 4 列（邀请朋友、设定／检查／暂停 Telegram bot；由画的地方分到设置页、个人页、bot 子页面）', () => {
  assert.deepEqual(adminRows(false), []);
  assert.deepEqual(adminRows(true), [{ kind: 'invites', label: '邀请朋友' }, { kind: 'tg-setup', label: '设定' }, { kind: 'tg-status', label: '检查' }, { kind: 'tg-pause', label: '暂停' }]);
});

test('usesAuto（在用自动记账的人）：站主、有钥匙，或本机有自动记的账；自己记的、别的账号的快取都不算', async () => {
  const flag = (value, userId = 'u-A') => ({ userId, value, checkedAt: NOW });
  const auto = (state, userId = 'u-A') => ({ userId, can: true, state, checkedAt: 0 });
  const mine = { id: '1', via: null };
  for (const [f, rows, want] of [
    [flag(true), [], true], [flag(false), [], false], [null, [], false], [flag(true, 'u-B'), [mine], false],
    [flag(false), [mine], false], [flag(false), [mine, { id: '2', via: 'tng' }], true], [null, [{ id: '3', via: 'applepay' }], true],
  ]) assert.equal(await usesAuto({ getMeta: async (k) => (k === OWNER_FLAG_KEY ? f : null), transactions: () => rows }, 'u-A'), want, JSON.stringify([f, rows]));
  // 朋友刚设好、第一笔还没来：昨天写的也算，不然第一则要先问的首页不会问服务器
  for (const [f, want] of [[auto('setup'), true], [auto('on'), true], [auto('off'), true], [auto('none'), false], [auto('on', 'u-B'), false]]) {
    assert.equal(await usesAuto({ getMeta: async (k) => (k === 'autoFlag' ? f : null), transactions: () => [] }, 'u-A'), want, JSON.stringify(f));
  }
});

// ---------------- 自动记账的快取（设置那一列、首页要不要问服务器） ----------------
const ON = { state: 'on', paused: null, tested_at: '2026-11-25T09:00:00Z', seen_at: null, can: true };
const autoOf = (store) => store.getMeta('autoFlag');

test('writeAutoFlag：none 没有钥匙、setup 还没连上、on 开着、off 暂停；没回 can 就沿用旧的；问不到的不写', async () => {
  const write = need('writeAutoFlag');
  const { store } = await setup();
  const flagOf = async (st) => { await write(store, 'u-A', st, NOW); return autoOf(store); };
  assert.deepEqual(await flagOf({ state: 'off', can: false }), { userId: 'u-A', can: false, state: 'none', checkedAt: NOW });
  assert.deepEqual(await flagOf(ON), { userId: 'u-A', can: true, state: 'on', checkedAt: NOW });
  const { can, ...old } = ON;
  assert.equal((await flagOf({ ...old, state: 'paused', paused: 'user' })).state, 'off');
  assert.equal((await autoOf(store)).can, true, '旧的服务器没回 can：沿用');
  assert.equal((await flagOf({ ...ON, state: 'setup', tested_at: null })).state, 'setup');
  assert.equal((await flagOf({ ...ON, tested_at: null, seen_at: '2026-11-25T09:00:00Z' })).state, 'on', '收过就是连上了');
  assert.equal((await flagOf({ state: 'error', message: 'x' })).state, 'on', '问不到：不动');
  await write(store, 'u-A', null);
  assert.equal((await autoOf(store)).state, 'on');
  assert.equal((await flagOf({ ...ON, can: false })).can, false, '只有开放改了也要写');
  await flagOf(ON);
  // 按了「再加一次」还没做完：旧的那把已经不能用，跟那一页一样算还没开
  const half = { step: 1, tapped: false, copied: false, seenAt: '2026-11-25T09:00:00Z', old: true };
  const waiting = { ...ON, tested_at: null, seen_at: '2026-11-25T09:00:00Z' };
  await store.setMeta('autoSetup', { userId: 'u-A', ...half });
  assert.equal((await flagOf(waiting)).state, 'setup');
  await store.setMeta('autoSetup', { userId: 'u-B', ...half });
  assert.equal((await flagOf(waiting)).state, 'on', '别的账号做到一半的不算');
  await write(store, 'u-A', ON, NOW + OWNER_CHECK_MS);
  assert.equal((await autoOf(store)).checkedAt, NOW + OWNER_CHECK_MS, '没变也要记今天问过了，不然以后每次都问');
  await write(store, 'u-B', { state: 'off' }, NOW);
  assert.deepEqual(await autoOf(store), { userId: 'u-B', can: false, state: 'none', checkedAt: NOW }, '别的账号的 can 不沿用');
});

test('refreshAutoFlag：能用、有钥匙的一天问一次；还没开放的，每次打开 App 问一次；没成的下次再问', async () => {
  const refresh = need('refreshAutoFlag');
  let who = 0;
  const run = async (flag, { reply = () => res(200, ON), online = true, times = 1 } = {}) => {
    who += 1; // 「这次打开 App 问过没有」照人记：每段用不同的人
    const id = `u-${who}`;
    const { store, calls, opts } = await setup({ session: sessionOf(id), reply, online });
    if (flag) await store.setMeta('autoFlag', { userId: id, ...flag });
    for (let i = 0; i < times; i += 1) await refresh(store, { ...opts, userId: id });
    return { calls, flag: await autoOf(store) };
  };
  const first = await run(null);
  assert.deepEqual(first.calls.map((c) => [c.url, c.body]), [['/functions/v1/auto-key', { action: 'status' }]]);
  assert.equal(first.flag.state, 'on');
  assert.equal((await run({ can: true, state: 'none', checkedAt: NOW - OWNER_CHECK_MS + 1 })).calls.length, 0);
  assert.equal((await run({ can: true, state: 'none', checkedAt: NOW - OWNER_CHECK_MS })).calls.length, 1);
  assert.equal((await run({ can: false, state: 'on', checkedAt: NOW - 1 })).calls.length, 0, '拿出名单、钥匙还在：也是一天一次');
  assert.equal((await run({ can: true, state: 'on', checkedAt: NOW + 1000 })).calls.length, 1, '手机时间往回调过');
  const closed = await run({ can: false, state: 'none', checkedAt: NOW - 1 }, { reply: () => res(200, { state: 'off', can: false }), times: 3 });
  assert.equal(closed.calls.length, 1, '刚问过也再问：刚开放给他，重开 App 就看得到；同一次打开不重复问');
  assert.equal((await run({ can: false, state: 'none', checkedAt: 0 }, { reply: () => res(500, {}), times: 2 })).calls.length, 2);
  const off = await run({ can: true, state: 'on', checkedAt: 0 }, { online: false });
  assert.deepEqual([off.calls.length, off.flag.state], [0, 'on']);
});
