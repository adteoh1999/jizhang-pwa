// 付款通知（v5.1）：auto-ask Edge Function（App 里看还没按的问句、按「要记」「不用」）。
// 原始档与打包档都跑；fetch 一律是假的，没设定的网址丢错，绝不连网。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBoth, fakeFetch, jsonRes, envOf } from './helpers/edge-fn.js';
import { handleTelegramBot } from '../supabase/functions/telegram-bot/index.ts';

const ORIGIN = 'https://jizhang.adteoh.com';
const BASE = 'https://p.supabase.co';
const KEY = 'sb_secret_test';
const BOT = '1234567:FAKE-bot-token-for-tests-only_xx';
const HOOK = 'T'.repeat(40);
const UID = '44444444-4444-4444-8444-444444444444';
const OTHER = '99999999-9999-4999-8999-999999999999';
const TG = 7000000123;
const MID = 77;
const TOKEN = 'eyJ.user-access-token.sig';
const PID = '66666666-6666-4666-8666-666666666666';
const NOW = Date.UTC(2026, 11, 1, 4, 0, 0) / 1000;
const ENV_OBJ = { SUPABASE_URL: BASE, SUPABASE_SECRET_KEYS: `{"default":"${KEY}"}`, TELEGRAM_BOT_TOKEN: BOT };
const FAIL = { error: '暂时无法连接，请稍后再试' };
const BAD = { error: '看不懂这个请求' };
const LOGIN = { error: '请重新登录后再试' };
const TX = { id: PID, kind: 'expense', amount_minor: 1640, category_id: 'mine', occurred_on: '2026-12-01', note: 'FAKE KOPI', deleted: false };
const ASK = { id: PID, ask: 'add', src: 'tng', reason: 'big', kind: 'expense', amount_minor: 120000, category_id: 'auto_tng', occurred_on: '2026-12-01', note: 'FAKE MART', created_at: '2026-12-01T03:59:00+00:00', similar: null };
const CATS = [{ id: 'mine', kind: 'expense', name: '假分类', sort: 1, deleted: false }];
const yes = { action: 'answer', id: PID, ask: 'add', yes: true };
const no = { action: 'answer', id: PID, ask: 'add', yes: false };
const undo = { action: 'answer', id: PID, ask: 'undo', yes: true };
const keep = { action: 'answer', id: PID, ask: 'undo', yes: false };
const GONE_TX = { ...TX, deleted: true };
const ans = (state, tx = null, o = {}) => () => jsonRes(200, { state, tx, telegram_id: TG, message_id: MID, ...o });

const routes = (o = {}) => fakeFetch([
  ['/auth/v1/user', o.user ?? (() => jsonRes(200, { id: UID, email: 'fake@example.invalid', app_metadata: { kind: 'email' } }))],
  ['/rpc/svc_auto_asks', o.asks ?? (() => jsonRes(200, [ASK]))],
  ['/rpc/svc_auto_ask_answer', o.answer ?? ans('yes', TX)],
  ['/rpc/svc_bot_categories', o.cats ?? (() => jsonRes(200, CATS))],
  ['/editMessageText', o.edit ?? (() => jsonRes(200, { ok: true, result: {} }))],
]);
const req = (body, { method = 'POST', token = TOKEN } = {}) => new Request(`${BASE}/functions/v1/auto-ask`, {
  method, headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
});
async function quiet(fn) {
  const logs = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.map(String).join(' '));
  try { return { r: await fn(), logs }; } finally { Object.assign(console, orig); }
}
function cleanLogs(logs, what) {
  for (const s of ['FAKE', 'KOPI', '1640', '16.40', '假分类', KEY, BOT, TOKEN, UID, PID, String(TG), 'example.invalid']) {
    assert.ok(!logs.join('\n').includes(s), `${what}：日志不能含 ${s.slice(0, 10)}…`);
  }
}

const SRC = readFileSync(new URL('../supabase/functions/auto-ask/index.ts', import.meta.url), 'utf8');

test('原始码：顶层名字一律 aa／Aa／AA_ 开头；提到共用档的行都是单行 import', () => {
  const names = [...SRC.matchAll(/^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  assert.ok(names.includes('aaHandle'));
  assert.deepEqual(names.filter((n) => !/^(aa|Aa|AA_)/.test(n)), []);
  for (const l of SRC.split('\n').filter((x) => x.includes('_shared'))) assert.match(l, /^import\s+\{[^}]*\}\s+from\s+'\.\.\/_shared\/[\w.-]+\.ts';$/, l);
});

for (const [label, mod] of await loadBoth('auto-ask')) {
  const run = async (f, body, opts = {}) => {
    const waits = [];
    const sleeps = [];
    const { r, logs } = await quiet(async () => {
      const res = await mod.aaHandle(req(body, opts), {
        env: envOf(opts.env ?? ENV_OBJ), fetch: f, nowSec: () => NOW, sleep: async (ms) => { sleeps.push(ms); }, waitUntil: (p) => waits.push(p), ...opts.deps,
      });
      const before = f.callsTo('api.telegram.org').length;
      await Promise.all(waits);
      return { res, before };
    });
    const text = await r.res.text();
    return { status: r.res.status, headers: r.res.headers, body: text ? JSON.parse(text) : null, text, before: r.before, waits, sleeps, logs };
  };
  const edits = (f) => f.callsTo('/editMessageText').map((c) => c.body);

  test(`${label}：入口——OPTIONS 204、不是 POST 405、没 token 401、看不懂 400，都不叫服务器`, async () => {
    for (const [body, o, status, want] of [
      [null, { method: 'OPTIONS' }, 204, null], [null, { method: 'GET' }, 405, { error: '只接受 POST' }], [yes, { token: null }, 401, LOGIN],
      ['不是 JSON', {}, 400, BAD], ['null', {}, 400, BAD], ['[]', {}, 400, BAD], [{}, {}, 400, BAD], [{ action: 'constructor' }, {}, 400, BAD],
      ...[{ yes: undefined }, { yes: 'true' }, { yes: 1 }, { id: 'x' }, { id: PID + 'g' }, { id: 'g' + PID }, { id: 'ABCDEF66' + PID.slice(8) }, { id: undefined }, { id: [PID] },
        { ask: undefined }, { ask: 'Add' }, { ask: ['add'] }, { ask: 'constructor' }, { again: 'true' }, { again: 1 }, { again: null }, { again: true, yes: false }, { again: true, ask: 'undo' }].map((o) => [{ ...yes, ...o }, {}, 400, BAD]),
    ]) {
      const f = routes();
      const r = await run(f, body, o);
      assert.equal(r.status, status, JSON.stringify(body));
      assert.deepEqual(r.body, want, JSON.stringify(body));
      assert.equal(f.calls.length, 0);
      assert.equal(r.headers.get('Access-Control-Allow-Origin'), ORIGIN);
      assert.equal(r.headers.get('Cache-Control'), 'no-store');
    }
  });

  test(`${label}：认人——登录过期 401、查不到 503、不是邮箱账号 403、服务器少设定 500，都不碰问句`, async () => {
    for (const [user, status] of [
      [() => jsonRes(401, {}), 401], [() => jsonRes(403, { error_code: 'user_not_found' }), 401], [() => jsonRes(500, {}), 503],
      [() => jsonRes(200, { id: UID, email: 'x@example.invalid', app_metadata: { kind: 'telegram' } }), 403],
    ]) {
      const f = routes({ user });
      assert.equal((await run(f, yes)).status, status);
      assert.equal(f.callsTo('/rpc/').length, 0);
    }
    const f = routes();
    assert.equal((await run(f, yes, { env: { TELEGRAM_BOT_TOKEN: BOT } })).status, 500);
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：看清单——只问自己的（App 送别人的编号没用），原样给 App；一个 Telegram 请求都没有`, async () => {
    const f = routes();
    const r = await run(f, { action: 'list', p_user: OTHER, user: OTHER });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { asks: [ASK] });
    assert.deepEqual(f.callsTo('/rpc/').map((c) => [c.url.split('/rpc/')[1], c.body]), [['svc_auto_asks', { p_user: UID }]]);
    assert.equal(r.waits.length, 0);
  });

  test(`${label}：按下去——身份用查到的；哪一种问句、要不要、是不是「还是要记」原样交给资料库；回给 App 的没有 Telegram 编号、讯息编号`, async () => {
    for (const [body, state, tx] of [
      [yes, 'yes', TX], [no, 'no', null], [yes, 'gone', null], [yes, 'open', null], [no, 'yes', TX], [{ ...yes, again: true }, 'yes', TX], [{ ...yes, again: false }, 'no', null],
      [undo, 'yes', GONE_TX], [keep, 'no', TX], [keep, 'open', TX], [undo, 'gone', null], [undo, 'gone', TX],
    ]) {
      const f = routes({ answer: ans(state, tx) });
      const r = await run(f, { ...body, p_user: OTHER });
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { state, tx });
      assert.deepEqual(f.callsTo('svc_auto_ask_answer').map((c) => c.body), [{ p_user: UID, p_id: PID, p_ask: body.ask, p_yes: body.yes, p_again: body.again === true }]);
    }
  });

  test(`${label}：回应 App 之后才改 Telegram；字和按钮跟在 Telegram 按的一模一样`, async () => {
    for (const [body, state, tx, op] of [[yes, 'yes', TX, 'y'], [no, 'no', null, 'n'], [undo, 'yes', GONE_TX, 'u'], [keep, 'no', TX, 'k']]) {
      const f = routes({ answer: ans(state, tx) });
      const r = await run(f, body);
      assert.equal(r.before, 0, '回应那一刻还没碰 Telegram');
      const g = fakeFetch([
        ['/rpc/svc_bot_claim', () => jsonRes(200, { do: 'go', ai_ok: false })],
        ['/rpc/svc_bot_confirm', () => jsonRes(200, { status: 'recorded', tx: TX })],
        ['/rpc/svc_bot_discard', () => jsonRes(200, true)],
        ['/rpc/svc_bot_undo', () => jsonRes(200, { status: 'done', tx: GONE_TX })],
        ['/rpc/svc_bot_categories', () => jsonRes(200, CATS)],
        ['api.telegram.org', () => jsonRes(200, { ok: true, result: {} })],
      ]);
      await quiet(() => handleTelegramBot(new Request(`${BASE}/functions/v1/telegram-bot`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': HOOK },
        body: JSON.stringify({ update_id: 9, callback_query: { id: 'c', from: { id: TG, is_bot: false }, data: `${op}:${PID}`,
          message: { message_id: MID, date: 1, chat: { id: TG, type: 'private' } } } }),
      }), { env: envOf({ ...ENV_OBJ, TELEGRAM_WEBHOOK_SECRET: HOOK }), fetch: g, nowMs: () => NOW * 1000 }));
      assert.equal(edits(g).length, 1);
      assert.deepEqual(edits(f), edits(g), op);
      assert.deepEqual(r.logs, []);
    }
  });

  test(`${label}：什么时候不改 Telegram 那则——没按成、太久、没有讯息编号、没连 Telegram`, async () => {
    for (const [what, body, answer] of [
      ['太久', yes, ans('gone')], ['太久不用', no, ans('gone')],
      ['没按成', yes, ans('open')], ['没按成（撤销）', undo, ans('open', TX)], ['那笔不见了', undo, ans('gone')], ['没编号', yes, ans('yes', TX, { message_id: null })], ['没连接', no, ans('no', null, { telegram_id: null })],
      ['讯息编号不是数字', yes, ans('yes', TX, { message_id: '77' })], ['Telegram 编号怪', yes, ans('yes', TX, { telegram_id: 1.5 })],
    ]) {
      const f = routes({ answer });
      const r = await run(f, body);
      assert.equal(r.status, 200, what);
      assert.equal(f.callsTo('api.telegram.org').length, 0, what);
      assert.equal(r.waits.length, 0, what);
    }
  });

  test(`${label}：另一边先按过了（结果跟我按的不一样）→ 照实回给 App，Telegram 那则改成真正的结果（可能它上次没改成）`, async () => {
    for (const [body, answer, text] of [[no, ans('yes', TX), '✅ 已记：假分类 RM 16.40（FAKE KOPI）'], [yes, ans('no'), '好，这笔不记。'],
      [keep, ans('yes', GONE_TX), '↩️ 已撤销：假分类 RM 16.40（FAKE KOPI）'], [undo, ans('no', TX), '好，不撤销。']]) {
      const f = routes({ answer });
      const r = await run(f, body);
      assert.equal(r.body.state, body.yes ? 'no' : 'yes');
      assert.deepEqual(edits(f).map((e) => [e.text, 'reply_markup' in e]), [[text, text.startsWith('✅')]]);
    }
  });

  test(`${label}：交给背景的那句丢错 → App 照样收到结果，日志没有内容`, async () => {
    const r = await run(routes(), yes, { deps: { waitUntil: () => { throw new Error('FAKE 坏了'); } } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { state: 'yes', tx: TX });
    assert.ok(r.logs.length > 0);
    cleanLogs(r.logs, 'waitUntil');
  });

  test(`${label}：没给 waitUntil → 用平台的 EdgeRuntime.waitUntil；没有 EdgeRuntime 也不丢错`, async () => {
    const got = [];
    globalThis.EdgeRuntime = { waitUntil: (p) => got.push(p) };
    try {
      const f = routes();
      assert.equal((await run(f, no, { deps: { waitUntil: undefined } })).status, 200);
      assert.equal(got.length, 1);
      await got[0];
      assert.equal(edits(f).length, 1);
    } finally { delete globalThis.EdgeRuntime; }
    const f = routes();
    assert.equal((await run(f, no, { deps: { waitUntil: undefined } })).status, 200);
    for (let i = 0; i < 100 && edits(f).length === 0; i += 1) await new Promise((r) => setTimeout(r, 2));
    assert.equal(edits(f).length, 1);
  });

  test(`${label}：同一个再按一次（上次没收到回应）→ 结果一样、Telegram 那则补改一次`, async () => {
    const f = routes();
    const a = await run(f, yes);
    const b = await run(f, yes);
    assert.deepEqual(a.body, b.body);
    assert.equal(edits(f).length, 2);
    assert.deepEqual(edits(f)[0], edits(f)[1]);
  });

  test(`${label}：记了又删掉的 →「这笔已经删除了。」、没有按钮、不用读分类`, async () => {
    const f = routes({ answer: ans('yes', GONE_TX) });
    const r = await run(f, yes);
    assert.equal(r.body.tx.deleted, true);
    assert.deepEqual(edits(f), [{ chat_id: TG, message_id: MID, text: '这笔已经删除了。', link_preview_options: { is_disabled: true } }]);
    assert.equal(f.callsTo('svc_bot_categories').length, 0);
  });

  test(`${label}：Telegram 改不了、分类读不到 → App 照样收到结果；暂时失败最多 3 次（等 1、2 秒），400 不重试`, async () => {
    for (const [edit, times, sleeps] of [
      [() => jsonRes(500, { ok: false }), 3, [1000, 2000]], [() => jsonRes(429, { ok: false }), 3, [1000, 2000]],
      [() => { throw new Error('连不上 FAKE'); }, 3, [1000, 2000]], [() => jsonRes(400, { ok: false }), 1, []], [() => jsonRes(403, { ok: false }), 1, []],
    ]) {
      const f = routes({ edit });
      const r = await run(f, yes);
      assert.equal(r.status, 200);
      assert.equal(edits(f).length, times);
      assert.deepEqual(r.sleeps, sleeps);
      assert.ok(r.logs.length > 0);
      cleanLogs(r.logs, '改讯息失败');
    }
    const f = routes({ cats: () => jsonRes(500, { message: 'FAKE' }) });
    const r = await run(f, yes);
    assert.equal(edits(f)[0].text, '✅ 已记：未分类 RM 16.40（FAKE KOPI）');
    cleanLogs(r.logs, '分类读不到');
    const g = routes();
    const q = await run(g, yes, { env: { ...ENV_OBJ, TELEGRAM_BOT_TOKEN: undefined } });
    assert.deepEqual(q.body, { state: 'yes', tx: TX });
    assert.equal(edits(g).length, 0);
  });

  test(`${label}：资料库失败、等锁太久、还没装、回的样子不对 → 503，不改 Telegram，日志没有秘密`, async () => {
    const bads = [() => jsonRes(500, { message: 'FAKE' }), () => jsonRes(503, { code: '55P03', message: 'FAKE' }), () => jsonRes(404, { code: 'PGRST202' }),
      () => { throw new Error('连不上 FAKE'); }, () => jsonRes(200, null), () => jsonRes(200, 'yes'), () => new Response('', { status: 200 })];
    for (const [i, bad] of bads.entries()) {
      for (const [body, o] of [[{ action: 'list' }, { asks: bad }], [yes, { answer: bad }]]) {
        const f = routes(o);
        const r = await run(f, body);
        assert.equal(r.status, 503, `${body.action} ${i}`);
        assert.deepEqual(r.body, FAIL);
        assert.equal(f.callsTo('api.telegram.org').length, 0);
        assert.ok(r.logs.length > 0);
        cleanLogs(r.logs, `${body.action} ${i}`);
      }
    }
    for (const answer of [ans('maybe'), ans('yes', null), ans('yes', { id: PID }), ans('yes', 'x'), ans('no', 'x'), ans('no', { id: PID }), ans('open', null, { tx: undefined }),
      ...[{ id: 1 }, { kind: 'x' }, { amount_minor: 1.5 }, { category_id: null }, { occurred_on: null }, { note: null }, { deleted: 'no' }].map((o) => ans('yes', { ...TX, ...o }))]) {
      assert.equal((await run(routes({ answer }), yes)).status, 503);
    }
  });
}
