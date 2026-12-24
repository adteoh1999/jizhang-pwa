// AI 记账（v5.0）：App 怎么叫 ai-note 函数、同意存哪（js/ai-note.js）。假 fetch，绝不连网；资料一律假的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAiNote, AI_NOTE_TIMEOUT_MS } from '../js/ai-note.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';

const A = 'u-A';
const CATS = [{ id: 'food', name: '假餐饮', kind: 'expense', icon: 'food', sort: 0, dirty: 1 }, { id: 'salary', name: '假工资', kind: 'income', icon: 'salary', sort: 0, dirty: 0 }];
const res = (status, obj) => new Response(typeof obj === 'string' ? obj : JSON.stringify(obj), { status });
const FOOD = () => res(200, { category_id: 'food', kind: 'expense' });

async function setup(answers = [], { sessions = null, online = true, userId = A, agreed = true } = {}) {
  const store = createStore({ db: createMemoryDb() });
  await store.init();
  const calls = [];
  const asked = [];
  const make = (user) => createAiNote({
    store, userId: user, isOnline: () => online,
    fetchFn: async (url, init) => {
      calls.push({ url: String(url), auth: init.headers.Authorization, body: JSON.parse(init.body) });
      assert.ok(answers.length > 0, '多送了请求');
      return answers.shift()();
    },
    getSession: async (failed) => { asked.push(failed); return sessions ? sessions.shift() : { session: { user_id: userId, access_token: failed ? 'tok-2' : 'tok-1' } }; },
  });
  if (agreed) await make(userId).setConsent(true);
  return { store, calls, asked, make, ai: make(userId) };
}
async function quiet(fn) {
  const lines = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  for (const k of Object.keys(orig)) console[k] = (...a) => { lines.push(a.join(' ')); };
  try { return { r: await fn(), lines }; } finally { Object.assign(console, orig); }
}
const ASK = { text: '假店 6.90', cats: CATS };

test('同意：没存过是 null；存什么读回什么；换了账号、登出清掉以后又是 null', async () => {
  const { store, make, ai } = await setup([], { agreed: false });
  assert.equal(await ai.consent(), null);
  for (const on of [true, false, true]) { await ai.setConsent(on); assert.equal(await ai.consent(), on); }
  assert.equal(await make('u-B').consent(), null, '别人的同意不沿用');
  await store.wipeLocal();
  assert.equal(await ai.consent(), null);
  await ai.setConsent(true);
  await store.resetForAccount('u-B');
  assert.equal(await ai.consent(), null, '换成别人再换回来，要重新问');
});

test('ask：没同意过、关掉了、换了人 → off，一个字都没送出（画面漏了把关也送不出去）', async () => {
  const none = await setup([], { agreed: false });
  assert.deepEqual(await none.ai.ask(ASK), { ok: false, reason: 'off' });
  await none.ai.setConsent(false);
  assert.deepEqual(await none.ai.ask(ASK), { ok: false, reason: 'off' });
  await none.ai.setConsent(true);
  assert.deepEqual(await none.make('u-B').ask(ASK), { ok: false, reason: 'off' });
  assert.deepEqual([none.calls.length, none.asked.length], [0, 0]);
});

test('ask：等 16 秒没回 → 放弃，回 net；还没到不放弃', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { store } = await setup();
  let sent = null;
  const ai = createAiNote({
    store, userId: A, isOnline: () => true, getSession: async () => ({ session: { user_id: A, access_token: 'tok-1' } }),
    fetchFn: (url, init) => new Promise((_, no) => { sent = init.signal; init.signal.addEventListener('abort', () => no(new Error('中止'))); }),
  });
  await quiet(async () => {
    const p = ai.ask(ASK);
    while (!sent) await new Promise((r) => setImmediate(r));
    t.mock.timers.tick(AI_NOTE_TIMEOUT_MS - 1);
    assert.equal(sent.aborted, false);
    t.mock.timers.tick(1);
    assert.deepEqual(await p, { ok: false, reason: 'net' });
  });
});

test('同意：本机资料读不到 → 当成没存过，不丢错；存不进 → 丢错（画面要弹回去）', async () => {
  const { store, ai } = await setup([], { agreed: false });
  store.getMeta = async () => { throw new Error('读不到'); };
  assert.equal(await ai.consent(), null);
  store.setMeta = async () => { throw new Error('存不进'); };
  await assert.rejects(ai.setConsent(true));
});

test('ask：送出句子和分类（只有编号、名字、收支），回分类和收支', async () => {
  const { ai, calls } = await setup([FOOD]);
  assert.deepEqual(await ai.ask(ASK), { ok: true, categoryId: 'food', kind: 'expense' });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/functions/v1/ai-note'), calls[0].url);
  assert.equal(calls[0].auth, 'Bearer tok-1');
  assert.deepEqual(calls[0].body, { text: '假店 6.90', cats: [{ id: 'food', name: '假餐饮', kind: 'expense' }, { id: 'salary', name: '假工资', kind: 'income' }] });
});

test('ask：分类超过 100 个 → 只送前 100 个', async () => {
  const { ai, calls } = await setup([FOOD]);
  await ai.ask({ text: 'a 1', cats: Array.from({ length: 130 }, (_, i) => ({ id: `c${i}`, name: `n${i}`, kind: 'expense' })) });
  assert.deepEqual([calls[0].body.cats.length, calls[0].body.cats[99].id], [100, 'c99']);
});

test('ask：AI 也认不出 → ok、没有分类', async () => {
  const { ai } = await setup([() => res(200, { category_id: null })]);
  assert.deepEqual(await ai.ask(ASK), { ok: true, categoryId: null, kind: null });
});

test('ask：这台没网 → offline，一个字都没送出；送到一半断网也是 offline', async () => {
  const none = await setup([], { online: false });
  assert.deepEqual(await none.ai.ask(ASK), { ok: false, reason: 'offline' });
  assert.equal(none.calls.length, 0);
  let online = true;
  const ai = createAiNote({
    store: none.store, userId: A, isOnline: () => online, getSession: async () => ({ session: { user_id: A, access_token: 'tok-1' } }),
    fetchFn: async () => { online = false; throw new TypeError('断线'); },
  });
  assert.deepEqual((await quiet(() => ai.ask(ASK))).r, { ok: false, reason: 'offline' });
});

test('ask：拿不到登录、换了人 → net，一个字都没送出', async () => {
  const S = (user_id) => ({ session: { user_id, access_token: 't' } });
  for (const o of [{ sessions: [{ invalid: true }] }, { sessions: [{ session: null }] }, { sessions: [S('u-B')] }]) {
    const { ai, calls } = await setup([], o);
    assert.deepEqual(await ai.ask(ASK), { ok: false, reason: 'net' }, JSON.stringify(o));
    assert.equal(calls.length, 0);
  }
});

test('ask：401 → 换新登录再送一次；还是 401 → net，不再送', async () => {
  const again = await setup([() => res(401, {}), FOOD]);
  assert.equal((await quiet(() => again.ai.ask(ASK))).r.ok, true);
  assert.deepEqual(again.calls.map((c) => c.auth), ['Bearer tok-1', 'Bearer tok-2']);
  assert.deepEqual(again.asked, [null, 'tok-1']);
  const no = await setup([() => res(401, {}), () => res(401, {})]);
  assert.deepEqual((await quiet(() => no.ai.ask(ASK))).r, { ok: false, reason: 'net' });
  assert.equal(no.calls.length, 2);
});

test('ask：429 → limit；其他错、断线、看不懂的回应 → net；都不丢错，日志没有句子和 token', async () => {
  const cases = [
    [() => res(429, { code: 'user' }), 'limit'], [() => res(429, { code: 'site' }), 'limit'], [() => res(503, {}), 'net'], [() => res(400, {}), 'net'],
    [() => { throw new TypeError('断线'); }, 'net'], [() => res(200, '不是 JSON'), 'net'], [() => res(200, []), 'net'], [() => res(200, {}), 'net'],
    [() => res(200, { category_id: 5, kind: 'expense' }), 'net'], [() => res(200, { category_id: 'food', kind: 'x' }), 'net'],
  ];
  for (const [answer, reason] of cases) {
    const { ai } = await setup([answer]);
    const { r, lines } = await quiet(() => ai.ask(ASK));
    assert.deepEqual(r, { ok: false, reason }, String(answer));
    for (const l of lines) for (const x of ['假店', '6.90', 'tok-', '假餐饮']) assert.ok(!l.includes(x), l);
  }
  const broken = createAiNote({ store: { getMeta: async () => ({ user: A, on: true }) }, userId: A, isOnline: () => true, fetchFn: null, getSession: async () => { throw new Error('本机坏了'); } });
  assert.deepEqual((await quiet(() => broken.ask(ASK))).r, { ok: false, reason: 'net' });
});

test('App 等得比服务器最坏的情形久（先放弃的话，次数会白扣）', () => {
  const read = (p) => readFileSync(new URL(`../supabase/functions/${p}`, import.meta.url), 'utf8');
  const fn = read('ai-note/index.ts');
  const worst = [read('_shared/user.ts').match(/function getUser\([^)]*timeoutMs = (\d+)/), fn.match(/NOTE_RPC_MS = (\d+)/), fn.match(/NOTE_AI_MS = (\d+)/)].map((m) => Number(m[1]));
  assert.deepEqual(worst, [3000, 4000, 8000]);
  assert.ok(worst[0] + worst[1] + worst[2] < AI_NOTE_TIMEOUT_MS);
});
