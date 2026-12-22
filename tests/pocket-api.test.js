// Pocket 第 3 段：叫 Edge Function pocket 的小工具（js/pocket-api.js）。假 fetch，绝不连网。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callPocket, POCKET_TIMEOUT_MS } from '../js/pocket-api.js';
import { SUPABASE_URL, SUPABASE_KEY } from '../js/config.js';

const res = (status, text) => new Response(text, { status });
async function quiet(fn) {
  const lines = [];
  const o = console.warn;
  console.warn = (...a) => { lines.push(a.join(' ')); };
  try { return { r: await fn(), lines }; } finally { console.warn = o; }
}

test('callPocket：POST 到 pocket，带 apikey、token；内容是 args＋action（args 盖不掉 action）', async () => {
  const calls = [];
  const f = async (url, init) => { calls.push({ url, init }); return res(200, '{"pockets":[]}'); };
  const { r, lines } = await quiet(() => callPocket(f, 'tok-1', 'rows', { pocket: 'p', n: 30, action: 'delete' }));
  assert.deepEqual(r, { status: 200, body: { pockets: [] } });
  assert.deepEqual(lines, []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${SUPABASE_URL}/functions/v1/pocket`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.apikey, SUPABASE_KEY);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok-1');
  assert.deepEqual(JSON.parse(calls[0].init.body), { pocket: 'p', n: 30, action: 'rows' });
  await callPocket(f, 'tok-1', 'list');
  assert.deepEqual(JSON.parse(calls[1].init.body), { action: 'list' });
});

test('callPocket：失败的状态码和 code 照样交出去；日志只有动作和状态码（没有名字、邀请码、token）', async () => {
  const { r, lines } = await quiet(() => callPocket(async () => res(409, '{"code":"full","name":"假旅行"}'), 'tok-1', 'join', { code: 'ABCDEFGHJK', me: '小明' }));
  assert.deepEqual(r, { status: 409, body: { code: 'full', name: '假旅行' } });
  assert.deepEqual(lines, ['[pocket] join 失败：HTTP 409']);
});

test('callPocket：不是 JSON、是阵列 → body null；断网、逾时 → status 0', async () => {
  assert.deepEqual((await quiet(() => callPocket(async () => res(200, '<html>'), 't', 'list'))).r, { status: 200, body: null });
  assert.deepEqual((await quiet(() => callPocket(async () => res(200, '[1]'), 't', 'list'))).r, { status: 200, body: null });
  const off = await quiet(() => callPocket(async () => { throw new TypeError('offline'); }, 't', 'list'));
  assert.deepEqual(off.r, { status: 0, body: null });
  assert.deepEqual(off.lines, ['[pocket] list 失败：HTTP 0']);
});

test('callPocket：等太久自己放弃，比服务器最坏的时间长', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hang = (url, { signal }) => new Promise((_, no) => { signal.addEventListener('abort', () => no(new Error('aborted'))); });
  const p = quiet(() => callPocket(hang, 't', 'create', { name: '假旅行' }));
  t.mock.timers.tick(POCKET_TIMEOUT_MS - 1);
  let done = false;
  p.then(() => { done = true; });
  await new Promise((r) => setImmediate(r));
  assert.equal(done, false);
  t.mock.timers.tick(1);
  assert.deepEqual((await p).r, { status: 0, body: null });
  assert.ok(POCKET_TIMEOUT_MS >= 10_000 && POCKET_TIMEOUT_MS <= 20_000);
});

test('sw.js 的离线清单有 pocket.js、pocket-api.js', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const start = sw.indexOf('const ASSETS = [');
  const end = sw.indexOf('];', start);
  assert.ok(start >= 0 && end > start);
  for (const f of ["'./js/pocket.js'", "'./js/pocket-api.js'"]) assert.ok(sw.slice(start, end).includes(f), f);
});
