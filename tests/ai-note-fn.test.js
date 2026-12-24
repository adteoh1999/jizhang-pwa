// AI 记账（v5.0）Task 3：ai-note Edge Function。App 送一句话和分类，只回「哪个分类、收还是支」；次数跟 Telegram bot 合起来算。
// 原始档与打包档都跑；fetch 一律是假的，没设定的网址丢错，绝不连网。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBoth, fakeFetch, jsonRes, envOf } from './helpers/edge-fn.js';
import { aiBuildRequest } from '../supabase/functions/_shared/ai-extract.ts';

const ORIGIN = 'https://jizhang.adteoh.com';
const BASE = 'https://p.supabase.co';
const UID = '44444444-4444-4444-8444-444444444444';
const EMAIL = 'fakenote@example.invalid';
const TOKEN = 'eyJ.user-access-token.sig';
const AI_KEY = `sk-ant-${'a'.repeat(40)}`;
const ENV_OBJ = { SUPABASE_URL: BASE, SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}', ANTHROPIC_API_KEY: AI_KEY };
const NOW = Date.parse('2026-12-24T17:30:00Z'); // 马来西亚已经是 25 号
const CATS = [{ id: 'food', name: '假餐饮', kind: 'expense' }, { id: 'other', name: '假其他', kind: 'expense' }, { id: 'salary', name: '假工资', kind: 'income' }];
const TEXT = '假店名 6.90';
const ASK = { text: TEXT, cats: CATS };
const AI_SAYS = { is_payment: true, kind: 'expense', currency: 'MYR', amount: '6.90', merchant: '假店名', category_id: 'food', date: '' };
const aiRes = (data, o = {}) => jsonRes(200, {
  model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }],
  usage: { input_tokens: 900, output_tokens: 60 }, ...o,
});
const RESERVE = '/rest/v1/rpc/svc_auto_ai_reserve';
const REFUND = '/rest/v1/rpc/svc_auto_ai_refund';
const AI = 'api.anthropic.com';

const routes = ({ user, reserve, refund, ai } = {}) => fakeFetch([
  ['/auth/v1/user', user ?? (() => jsonRes(200, { id: UID, email: EMAIL, app_metadata: { kind: 'email' } }))],
  [RESERVE, reserve ?? (() => jsonRes(200, { ok: true, use_id: 11, bot_use_id: 22 }))],
  [REFUND, refund ?? (() => jsonRes(200, undefined))],
  [AI, ai ?? (() => aiRes(AI_SAYS))],
]);
const req = (body, { method = 'POST', token = TOKEN } = {}) => new Request(`${BASE}/functions/v1/ai-note`, {
  method,
  headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
});
async function quiet(fn) {
  const logs = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.map(String).join(' '));
  try { return { r: await fn(), logs }; } finally { Object.assign(console, orig); }
}
const SRC = readFileSync(new URL('../supabase/functions/ai-note/index.ts', import.meta.url), 'utf8');

test('原始码：顶层名字一律 note／Note／NOTE_ 开头；共用档都是单行 import，只用这四个', () => {
  const names = [...SRC.matchAll(/^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  assert.ok(names.includes('noteHandle'), names.join(','));
  assert.deepEqual(names.filter((n) => !/^(note|Note|NOTE_)/.test(n)), []);
  const lines = SRC.split('\n').filter((l) => l.includes('_shared'));
  for (const l of lines) assert.match(l, /^import\s+\{[^}]*\}\s+from\s+'\.\.\/_shared\/[\w.-]+\.ts';$/, l);
  assert.deepEqual(lines.map((l) => l.match(/_shared\/([\w.-]+\.ts)/)[1]).sort(), ['ai-extract.ts', 'bot-extract.ts', 'http.ts', 'user.ts']);
});

test('原始码：每人、全部人的次数跟 telegram-bot 一样；等的时间比 App 的短', () => {
  const tb = readFileSync(new URL('../supabase/functions/telegram-bot/index.ts', import.meta.url), 'utf8');
  const num = (code, name) => Number(code.match(new RegExp(`^const ${name} = ([\\d_]+);`, 'm'))?.[1].replaceAll('_', ''));
  assert.equal(num(SRC, 'NOTE_USER_MAX'), num(tb, 'TB_AI_USER_MAX'));
  assert.equal(num(SRC, 'NOTE_SITE_MAX'), num(tb, 'TB_AI_SITE_MAX'));
  assert.deepEqual([num(SRC, 'NOTE_USER_MAX'), num(SRC, 'NOTE_SITE_MAX'), num(SRC, 'NOTE_RPC_MS'), num(SRC, 'NOTE_AI_MS')], [30, 200, 4000, 8000]);
});

for (const [label, mod] of await loadBoth('ai-note')) {
  const run = async (body, f, { env = envOf(ENV_OBJ), ...opts } = {}) => {
    const { r: res, logs } = await quiet(() => mod.noteHandle(req(body, opts), { env, fetch: f, now: () => NOW }));
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 没有内容 */ }
    return { res, status: res.status, body: json, logs };
  };

  test(`${label}：OPTIONS → 204＋CORS＋no-store；GET → 405；没有 token → 401；都没叫服务器`, async () => {
    const f = routes();
    const o = await run(null, f, { method: 'OPTIONS' });
    assert.equal(o.status, 204);
    assert.equal(o.res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
    assert.equal(o.res.headers.get('Cache-Control'), 'no-store');
    assert.equal((await run(null, f, { method: 'GET' })).status, 405);
    assert.equal((await run(ASK, f, { token: null })).status, 401);
    assert.equal((await run({}, f, { token: null })).status, 401, '先看 token 再看内容');
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：内容不对 → 400，没查登录、没扣次数、没叫 AI`, async () => {
    const f = routes();
    const cat = (o) => ({ text: TEXT, cats: [{ ...CATS[0], ...o }] });
    const bad = ['不是 JSON', [], null, {}, { cats: CATS }, { text: 6.9, cats: CATS }, { text: '', cats: CATS }, { text: '  ', cats: CATS },
      { text: `1${'a'.repeat(200)}`, cats: CATS }, { text: '没有数字', cats: CATS },
      { text: TEXT }, { text: TEXT, cats: {} }, { text: TEXT, cats: [] }, { text: TEXT, cats: Array(101).fill(CATS[0]) }, { text: TEXT, cats: [null] },
      cat({ id: '' }), cat({ id: 'x'.repeat(65) }), cat({ id: 1 }), cat({ name: '' }), cat({ name: 'x'.repeat(31) }), cat({ kind: 'transfer' }), cat({ kind: undefined })];
    for (const b of bad) assert.equal((await run(b, f)).status, 400, JSON.stringify(b)?.slice(0, 60));
    assert.equal(f.calls.length, 0);
    const edge = { text: `1${'a'.repeat(199)}`, cats: Array(100).fill({ id: 'x'.repeat(64), name: 'x'.repeat(30), kind: 'income' }) };
    assert.equal((await run(edge, f)).status, 200);
  });

  test(`${label}：登录过期、账号不在 → 401；查不到 → 503；不是邮箱账号 → 403；都没扣次数`, async () => {
    const f = [401, 403].map((s) => routes({ user: () => jsonRes(s, s === 403 ? { error_code: 'user_not_found' } : {}) }));
    for (const x of f) assert.equal((await run(ASK, x)).status, 401);
    const down = routes({ user: () => jsonRes(500, {}) });
    assert.equal((await run(ASK, down)).status, 503);
    const tg = routes({ user: () => jsonRes(200, { id: UID, email: EMAIL, app_metadata: { kind: 'telegram' } }) });
    assert.equal((await run(ASK, tg)).status, 403);
    for (const x of [...f, down, tg]) assert.deepEqual([x.callsTo('/rpc/').length, x.callsTo(AI).length], [0, 0]);
  });

  test(`${label}：服务器少了设定 → 500；没有合格的 AI key → 503；都没扣次数`, async () => {
    const f = routes();
    assert.equal((await run(ASK, f, { env: envOf({ ...ENV_OBJ, SUPABASE_URL: undefined }) })).status, 500);
    for (const k of [undefined, '', 'sk-ant-short']) assert.equal((await run(ASK, f, { env: envOf({ ...ENV_OBJ, ANTHROPIC_API_KEY: k }) })).status, 503);
    assert.equal(f.callsTo('/rpc/').length, 0);
    assert.equal(f.callsTo(AI).length, 0);
  });

  test(`${label}：扣次数的参数刚好这五个；满了 → 429 说是自己的还是全部人的，没叫 AI；出错、看不懂 → 503`, async () => {
    const ok = routes();
    await run(ASK, ok);
    assert.deepEqual(ok.callsTo(RESERVE).map((c) => c.body), [{ p_user: UID, p_src: 'app', p_src_max: 30, p_user_max: 30, p_site_max: 200 }]);
    for (const [why, code] of [['src', 'user'], ['user', 'user'], ['site', 'site']]) {
      const f = routes({ reserve: () => jsonRes(200, { ok: false, why }) });
      const r = await run(ASK, f);
      assert.deepEqual([r.status, r.body, f.callsTo(AI).length], [429, { code }, 0], why);
    }
    for (const reserve of [() => jsonRes(500, {}), () => jsonRes(200, null), () => jsonRes(200, { ok: false, why: 'x' }), () => { throw new Error('断线'); }]) {
      const f = routes({ reserve });
      const r = await run(ASK, f);
      assert.deepEqual([r.status, f.callsTo(AI).length], [503, 0]);
    }
  });

  test(`${label}：认得出 → 回那个分类和它自己的收支（不看 AI 说的收支）`, async () => {
    assert.deepEqual((await run(ASK, routes())).body, { category_id: 'food', kind: 'expense' });
    const r = await run(ASK, routes({ ai: () => aiRes({ ...AI_SAYS, category_id: 'salary' }) }));
    assert.deepEqual([r.status, r.body], [200, { category_id: 'salary', kind: 'income' }]);
  });

  test(`${label}：不在清单里、说不是记账、不是 RM、金额不在句子里、样子不对 → 200、没有分类；次数照算（AI 有回答）`, async () => {
    const says = [{ ...AI_SAYS, category_id: 'nope' }, { ...AI_SAYS, is_payment: false }, { ...AI_SAYS, currency: 'other' }, { ...AI_SAYS, amount: '7.00' }, { x: 1 }, '不是 JSON'];
    for (const s of says) {
      const f = routes({ ai: () => aiRes(s) });
      const r = await run(ASK, f);
      assert.deepEqual([r.status, r.body, f.callsTo(REFUND).length], [200, { category_id: null }, 0], JSON.stringify(s));
    }
    const cut = routes({ ai: () => aiRes(AI_SAYS, { stop_reason: 'max_tokens' }) });
    assert.deepEqual((await run(ASK, cut)).body, { category_id: null });
  });

  test(`${label}：AI 那边出错 → 退次数再回 503（退失败也是 503）；逾时、拒答不退`, async () => {
    for (const refund of [undefined, () => jsonRes(500, {})]) {
      const f = routes({ refund, ai: () => jsonRes(529, { error: { type: 'overloaded_error' } }) });
      assert.equal((await run(ASK, f)).status, 503);
      assert.deepEqual(f.callsTo(REFUND).map((c) => c.body), [{ p_user: UID, p_use_id: 11, p_bot_use_id: 22 }]);
    }
    const slow = () => { throw new DOMException('慢', 'TimeoutError'); };
    for (const ai of [slow, () => aiRes(AI_SAYS, { stop_reason: 'refusal' })]) {
      const f = routes({ ai });
      assert.equal((await run(ASK, f)).status, 503);
      assert.equal(f.callsTo(REFUND).length, 0);
    }
  });

  test(`${label}：送给 AI 的跟 bot 同一份写法（今天＝马来西亚日期），没有 user id、邮箱、token、多带的栏位`, async () => {
    const f = routes();
    await run({ ...ASK, cats: CATS.map((c) => ({ ...c, icon: '多带的', sort: 1 })), extra: '多带的' }, f);
    const [call] = f.callsTo(AI);
    assert.equal(call.init.body, JSON.stringify(aiBuildRequest({ today: '2026-12-25', cats: CATS, text: TEXT })));
    for (const x of [UID, EMAIL, TOKEN, '多带的']) assert.ok(!call.init.body.includes(x), x);
  });

  test(`${label}：日志只有步骤和状态码：没有句子、分类名、token、user id、邮箱、key`, async () => {
    const all = [];
    const cases = [routes(), routes({ user: () => jsonRes(500, {}) }), routes({ reserve: () => jsonRes(500, { message: TEXT }) }), routes({ reserve: () => jsonRes(200, { ok: false, why: TEXT }) }),
      routes({ ai: () => jsonRes(400, { error: { type: 'invalid_request_error', message: TEXT } }), refund: () => jsonRes(500, {}) }),
      routes({ ai: () => { throw new Error(TEXT); } }), routes({ ai: () => aiRes(TEXT) }), routes({ ai: () => aiRes({ ...AI_SAYS, is_payment: false }) })];
    for (const f of cases) all.push(...(await run(ASK, f)).logs);
    all.push(...(await run(ASK, routes(), { env: envOf({}) })).logs, ...(await run(ASK, routes(), { env: envOf({ ...ENV_OBJ, ANTHROPIC_API_KEY: 'bad' }) })).logs);
    assert.ok(all.length >= 6, String(all.length));
    for (const line of all) {
      assert.ok(line.startsWith('[ai-note] '), line);
      for (const x of [TEXT, '假', '6.9', TOKEN, UID, EMAIL, AI_KEY, 'sb_secret']) assert.ok(!line.includes(x), `${x}：${line}`);
    }
  });
}
