// 拍单据、传截图（v6.2）：App 怎么叫 ai-photo 函数、同意存哪（js/ai-note.js 的 createAiPhoto）。假 fetch，绝不连网；资料一律假的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAiNote, createAiPhoto, AI_PHOTO_TIMEOUT_MS } from '../js/ai-note.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';

const A = 'u-A';
const CATS = [{ id: 'food', name: '假餐饮', kind: 'expense', icon: 'food', dirty: 1 }];
const ASK = { image: '/9j/4AAQ', cats: CATS };
const ANSWER = { r: 'ok', state: 'paid', kind: 'expense', amount_minor: 4730, label: 'TOTAL', clear: true, merchant: '假店', fuel: true, category_id: 'food', date: '2026-12-31' };
const res = (status, obj) => new Response(JSON.stringify(obj), { status });

async function setup(answers = [], { online = true, agreed = true } = {}) {
  const store = createStore({ db: createMemoryDb() });
  await store.init();
  const calls = [];
  const deps = (userId = A) => ({
    store, userId, isOnline: () => online,
    fetchFn: async (url, init) => { calls.push({ url: String(url), auth: init.headers.Authorization, body: JSON.parse(init.body) }); return answers.shift()(); },
    getSession: async (failed) => ({ session: { user_id: userId, access_token: failed ? 'tok-2' : 'tok-1' } }),
  });
  const ai = createAiPhoto(deps());
  if (agreed) await ai.setConsent(true);
  return { store, calls, ai, deps };
}
async function quiet(fn) {
  const lines = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  for (const k of Object.keys(orig)) console[k] = (...a) => { lines.push(a.join(' ')); };
  try { return { r: await fn(), lines }; } finally { Object.assign(console, orig); }
}

test('看图的同意跟文字的分开记；换账号、登出都清掉', async () => {
  const { store, ai, deps } = await setup([], { agreed: false });
  const note = createAiNote(deps());
  assert.equal(await ai.consent(), null);
  await note.setConsent(true);
  assert.equal(await ai.consent(), null, '答应过文字的，看图还是要问');
  await ai.setConsent(true);
  await note.setConsent(false);
  assert.deepEqual([await ai.consent(), await note.consent()], [true, false]);
  assert.equal(await createAiPhoto(deps('u-B')).consent(), null, '别人的同意不沿用');
  await store.resetForAccount('u-B');
  assert.equal(await ai.consent(), null, '换成别人再换回来，要重新问');
  await ai.setConsent(true);
  await store.wipeLocal();
  assert.equal(await ai.consent(), null);
});

test('没同意过、关掉了 → off，图一个字都没送出', async () => {
  const { ai, calls } = await setup([], { agreed: false });
  assert.deepEqual(await ai.ask(ASK), { ok: false, reason: 'off' });
  await ai.setConsent(false);
  assert.deepEqual(await ai.ask(ASK), { ok: false, reason: 'off' });
  assert.equal(calls.length, 0);
});

test('送出图和分类（只有编号、名字、收支，最多 100 个），回函数说的那包', async () => {
  const { ai, calls } = await setup([() => res(200, { ...ANSWER, 多的: 1 }), () => res(200, { r: 'no', why: 'many' }), () => res(200, ANSWER)]);
  assert.deepEqual(await ai.ask(ASK), { ok: true, answer: ANSWER });
  assert.ok(calls[0].url.endsWith('/functions/v1/ai-photo'), calls[0].url);
  assert.equal(calls[0].auth, 'Bearer tok-1');
  assert.deepEqual(calls[0].body, { image: '/9j/4AAQ', cats: [{ id: 'food', name: '假餐饮', kind: 'expense' }] });
  assert.deepEqual(await ai.ask(ASK), { ok: true, answer: { r: 'no', why: 'many' } });
  await ai.ask({ image: 'x', cats: Array.from({ length: 130 }, (_, i) => ({ id: `c${i}`, name: 'n', kind: 'expense' })) });
  assert.equal(calls[2].body.cats.length, 100);
});

test('回的东西样子不对 → net，不拿去记账', async () => {
  const bad = [
    null, [], {}, { r: 'x' }, { ...ANSWER, r: 'x' }, { r: 'no' }, { r: 'no', why: '别的' },
    ...[['state', 'failed'], ['state', undefined], ['kind', 'x'], ['amount_minor', 0], ['amount_minor', -5], ['amount_minor', 1.5], ['amount_minor', '47.30'], ['amount_minor', 10000000000],
      ['label', 5], ['clear', 'true'], ['fuel', 'true'], ['fuel', undefined], ['merchant', null], ['category_id', 5], ['category_id', undefined], ['date', null], ['date', '2026-02-30'], ['date', '31/12/2026']].map(([k, v]) => ({ ...ANSWER, [k]: v })),
  ];
  for (const body of bad) {
    const { ai } = await setup([() => res(200, body)]);
    assert.deepEqual((await quiet(() => ai.ask(ASK))).r, { ok: false, reason: 'net' }, JSON.stringify(body));
  }
  for (const good of [{ ...ANSWER, state: 'pending', category_id: null, date: '' }, { ...ANSWER, state: 'unpaid', kind: 'income', label: '', merchant: '', clear: false, fuel: false, amount_minor: 1 }]) {
    const { ai } = await setup([() => res(200, good)]);
    assert.deepEqual(await ai.ask(ASK), { ok: true, answer: good });
  }
});

test('没网 → offline；429 → limit；401 换新登录再送一次；其他 → net；日志没有店名、图、token', async () => {
  const off = await setup([], { online: false });
  assert.deepEqual(await off.ai.ask(ASK), { ok: false, reason: 'offline' });
  assert.equal(off.calls.length, 0);
  const again = await setup([() => res(401, {}), () => res(200, ANSWER)]);
  assert.equal((await quiet(() => again.ai.ask(ASK))).r.ok, true);
  assert.deepEqual(again.calls.map((c) => c.auth), ['Bearer tok-1', 'Bearer tok-2']);
  for (const [answer, reason] of [[() => res(429, {}), 'limit'], [() => res(400, ANSWER), 'net'], [() => res(503, {}), 'net'], [() => { throw new TypeError('断线'); }, 'net']]) {
    const { ai } = await setup([answer]);
    const { r, lines } = await quiet(() => ai.ask(ASK));
    assert.deepEqual(r, { ok: false, reason });
    assert.ok(lines.length > 0 && lines.every((l) => l.startsWith('[ai-photo] ')), lines.join('|'));
    for (const x of ['假店', '47', '/9j/', 'tok-']) assert.ok(!lines.join('|').includes(x), lines.join('|'));
  }
});

test('App 等 24 秒，比函数自己的 23 秒久（先放弃的话，次数会白扣）', () => {
  const fn = readFileSync(new URL('../supabase/functions/ai-photo/index.ts', import.meta.url), 'utf8');
  const all = Number(fn.match(/PHOTO_ALL_MS = ([\d_]+)/)[1].replace(/_/g, ''));
  assert.deepEqual([all, AI_PHOTO_TIMEOUT_MS], [23000, 24000]);
});
