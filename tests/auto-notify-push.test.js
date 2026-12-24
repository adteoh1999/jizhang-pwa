// 付款通知（v5.1）：auto-notify 在 Telegram 之外多送一份到 App。
// 三样一定要成立：①回应快捷指令之后才碰推送 ②推送慢、失败、没装资料库，记账和 Telegram 都一样 ③没有推送金钥就跟以前一字不差。
// 从 handleAutoNotify 走到底（背景是真的）；网络全是假的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadBoth, jsonRes, envOf } from './helpers/edge-fn.js';
import { UA_PUB, UA_AUTH, wpDecrypt, newVapid } from './helpers/web-push.js';
import { BOT_DEFAULT_CATEGORIES } from '../supabase/functions/_shared/bot-categories.ts';

const BASE = 'https://p.supabase.co';
const KEY = 'sb_secret_test';
const BOT = '1234567:FAKE-bot-token-for-tests-only_xx';
const UID = '44444444-4444-4444-8444-444444444444';
const TG = 7000000123;
const TXID = '55555555-5555-4555-8555-555555555555';
const PID = '66666666-6666-4666-8666-666666666666';
const OLDID = '77777777-7777-4777-8777-777777777777';
const NOW = Date.UTC(2026, 11, 1, 4, 0, 0) / 1000;
const TODAY = '2026-12-01';
const APP = 'https://jizhang.adteoh.com/';
const V = await newVapid();
const V2 = await newVapid();
const ENV_OBJ = { SUPABASE_URL: BASE, SUPABASE_SECRET_KEYS: `{"default":"${KEY}"}`, TELEGRAM_BOT_TOKEN: BOT, ANTHROPIC_API_KEY: 'sk-ant-' + 'fake'.repeat(10) };
const ENV_PUSH = { ...ENV_OBJ, VAPID_PRIVATE_KEY: V.d };
const sub = (n) => ({ id: `d0000000-0000-4000-8000-00000000000${n}`, endpoint: `https://web.push.apple.com/QFAKE-sub-${n}`, p256dh: UA_PUB, auth: UA_AUTH });
const SUBS = [sub(1), sub(2)];
const PAY = '您已支付了RM16.40给 FAKE KOPI SDN BHD。';
const XFER = 'AH FAKE已转账 RM 300.00 给您。';
const UNK = 'You paid RM16.40 to FAKE KOPI';
const TX = { id: TXID, kind: 'expense', amount_minor: 1640, category_id: 'food', occurred_on: TODAY, note: 'FAKE KOPI', deleted: false };
const PEND = { id: PID, kind: 'expense', amount_minor: 120000, category_id: 'other', occurred_on: TODAY, note: 'FAKE MART' };
const PUSHY = ['svc_push_subs', 'svc_auto_ask_save', 'push', 'svc_push_results'];

// 假网络：照名字记下每一个请求（rpc 用函数名、推送叫 push、Telegram 用方法名）；o 里可以换掉某一个的回应
function net(o = {}) {
  const calls = [];
  const def = {
    svc_auto_begin: () => jsonRes(200, { user: UID, tg: TG, paused: null, limited: false, warn: false, keep_samples: false, ai_ok: false }),
    svc_bot_categories: () => jsonRes(200, []),
    svc_auto_category: (b) => jsonRes(200, { id: b.p_id, name: b.p_name, kind: 'expense', sort: 6, deleted: false, created: false }),
    svc_auto_record: (b) => {
      const row = { kind: b.p_kind, amount_minor: b.p_amount_minor, category_id: b.p_category_id, occurred_on: b.p_occurred_on, note: b.p_note };
      return jsonRes(200, b.p_mode === 'ask' ? { status: 'asked', reason: 'big', pending: { id: PID, ...row }, similar: null, event_id: 42 }
        : { status: 'recorded', tx: { id: TXID, ...row, deleted: false }, event_id: 41 });
    },
    svc_auto_claim: () => jsonRes(200, { status: 'new' }),
    svc_auto_event: () => jsonRes(200, 1),
    svc_auto_sample: () => jsonRes(200, true),
    svc_auto_pending_tx: () => jsonRes(200, null),
    svc_auto_cancel_tx: () => jsonRes(200, TX),
    svc_auto_notified: () => jsonRes(204),
    svc_auto_tg_blocked: () => jsonRes(204),
    svc_auto_ai_reserve: () => jsonRes(200, { ok: true, use_id: 11, bot_use_id: 22 }),
    messages: () => jsonRes(200, { model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text',
      text: JSON.stringify({ is_payment: true, kind: 'expense', currency: 'MYR', amount: '16.40', merchant: 'FAKE KOPI', category_id: 'food', date: '' }) }] }),
    svc_push_subs: () => jsonRes(200, SUBS),
    svc_auto_ask_save: () => jsonRes(200, { state: 'open', tx: null }),
    svc_push_results: () => jsonRes(204),
    push: () => new Response(null, { status: 201 }),
    sendMessage: () => jsonRes(200, { ok: true, result: { message_id: 77 } }),
    editMessageText: () => jsonRes(200, { ok: true, result: { message_id: 77 } }),
  };
  const f = async (url, init = {}) => {
    const u = String(url);
    const name = u.includes('web.push.apple.com') ? 'push' : u.split('?')[0].split('/').pop();
    const body = name === 'push' ? JSON.parse(wpDecrypt(init.body)).notification : init.body ? JSON.parse(init.body) : undefined;
    calls.push({ name, url: u, init, body });
    const h = o[name] ?? def[name];
    if (!h) throw new Error('没有设定的请求：' + name);
    return await h(body, calls.filter((c) => c.name === name).length, u);
  };
  f.calls = calls;
  f.names = () => calls.map((c) => c.name);
  f.bodies = (name) => calls.filter((c) => c.name === name).map((c) => c.body);
  f.not = (skip) => calls.filter((c) => !skip.includes(c.name)).map((c) => [c.name, c.body]);
  return f;
}

async function quiet(fn) {
  const logs = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.map(String).join(' '));
  try { return { r: await fn(), logs }; } finally { Object.assign(console, orig); }
}
function cleanLogs(logs, what) {
  const all = logs.join('\n');
  for (const s of ['FAKE', 'KOPI', '16.40', '300.00', '1,200', 'd0000000', KEY, BOT, V.d, V2.d, UID, String(TG), TXID, PID, OLDID, 'QFAKE', 'web.push', UA_AUTH]) {
    assert.ok(!all.includes(s), `${what}：日志不能含 ${s.slice(0, 10)}…`);
  }
}
const until = async (ok, what) => {
  for (let i = 0; i < 400; i += 1) { if (ok()) return; await new Promise((r) => setTimeout(r, 5)); }
  assert.fail(`等不到：${what}`);
};

for (const [label, mod] of await loadBoth('auto-notify')) {
  const start = (f, t, { env = ENV_PUSH, extra = {} } = {}) => {
    const waits = [];
    const deps = { env: envOf(env), fetch: f, nowSec: () => NOW, pushPublic: V.pub, sleep: async () => {}, waitUntil: (p) => waits.push(p), ...extra };
    const res = mod.handleAutoNotify(new Request(`${BASE}/functions/v1/auto-notify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ v: 1, k: 'jza_' + 'FAKEfake'.repeat(4), src: 'TNG eWallet', t, at: '2026-12-01T11:59:30+08:00' }),
    }), deps);
    return { res, waits };
  };
  const run = async (f, t, opts) => quiet(async () => {
    const { res, waits } = start(f, t, opts);
    const r = await res;
    const seen = f.names();
    await Promise.all(waits);
    return { status: r.status, body: await r.json(), seen };
  });
  // 直接叫背景：测每一种问句的原因
  const bg = (f, job, o = {}) => quiet(() => mod.anBackground({ user: UID, tg: TG, eventId: 42, ...job }, {
    fetch: f, base: BASE, key: KEY, bot: BOT, aiKey: ENV_OBJ.ANTHROPIC_API_KEY, cats: BOT_DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    today: TODAY, nowSec: () => NOW, user: UID, tg: TG, src: 'tng', sleep: async () => {},
    push: { key: V.d, pub: V.pub, after: Promise.resolve(), going: [] }, ...o,
  }));
  const askJob = (o = {}) => ({ kind: 'asked', reason: 'big', pending: PEND, similar: null, who: 'FAKE MART', ...o });

  test(`${label}：没有推送金钥 → 推送、存问句、改讯息的请求一个都没有，ctx 里没有 push（跟以前逐个比对的是旧测试 auto-notify*.test.js）`, async () => {
    for (const t of [PAY, XFER, UNK]) {
      const f = net();
      const { r, logs } = await run(f, t, { env: ENV_OBJ });
      assert.deepEqual(r.body, { ok: true });
      assert.deepEqual(f.names().filter((n) => PUSHY.includes(n) || n === 'editMessageText'), []);
      assert.equal(f.bodies('sendMessage').length, 1);
      assert.ok(!logs.join('').includes('推送'));
    }
    let ctx;
    await run(net(), PAY, { env: ENV_OBJ, extra: { background: async (j, c) => { ctx = c; } } });
    assert.ok(!('push' in ctx));
  });

  test(`${label}：有金钥 → 记好的每台推一则、结果交回资料库；其他请求跟没有金钥时一样`, async () => {
    for (const t of [PAY, XFER, UNK]) {
      const f0 = net();
      await run(f0, t, { env: ENV_OBJ });
      const f = net();
      const { r, logs } = await run(f, t);
      assert.equal(r.status, 200);
      assert.deepEqual(f.not(PUSHY), f0.not([]));
      assert.deepEqual(f.bodies('svc_push_subs'), [{ p_user: UID }]);
      assert.equal(f.bodies('push').length, 2);
      assert.deepEqual(f.bodies('svc_push_results'), [{ p_results: SUBS.map((s) => ({ id: s.id, r: 'ok' })) }]);
      cleanLogs(logs, t.slice(0, 4));
    }
    const f = net();
    await run(f, PAY);
    const c = f.calls.find((x) => x.name === 'push');
    assert.equal(c.init.headers.TTL, '86400');
    assert.equal(c.init.headers.Urgency, 'high');
    assert.equal(c.body.navigate, `${APP}?tx=${TXID}`);
    assert.ok(c.body.title.length > 0 && c.body.body.includes('RM 16.40'));
  });

  test(`${label}：回应快捷指令那一刻，账已经写好、推送的请求是 0 个`, async () => {
    for (const t of [PAY, XFER]) {
      const f = net();
      const { r } = await run(f, t);
      assert.ok(r.seen.includes('svc_auto_record'));
      assert.deepEqual(r.seen.filter((n) => PUSHY.includes(n)), []);
      assert.ok(f.names().includes('push'));   // 对照：之后真的有推
    }
  });

  test(`${label}：交出背景以后才出错 → 推送照样放行、背景会结束`, async () => {
    const R = globalThis.Response;
    let arm = false;
    globalThis.Response = class extends R { constructor(...a) { if (arm) { arm = false; throw new Error('测试：回应做不出来'); } super(...a); } };
    try {
      const f = net();
      const { r, logs } = await quiet(async () => {
        const waits = [];
        const { res } = start(f, PAY, { extra: { waitUntil: (p) => { waits.push(p); arm = true; } } });
        const out = await res;
        await Promise.all(waits);
        return out;
      });
      assert.equal(r.status, 200);
      assert.ok(logs.some((l) => l.includes('意外错误')), '出错的真的是同步那段');
      assert.equal(f.bodies('push').length, 2);
    } finally { globalThis.Response = R; }
  });

  test(`${label}：推送卡住（查订阅卡住、推送服务卡住）→ 回应、Telegram、标记送到都不等它`, async () => {
    for (const name of ['svc_push_subs', 'push', 'svc_auto_ask_save']) {
      let open;
      const gate = new Promise((r) => { open = r; });
      const back = { svc_push_subs: () => jsonRes(200, SUBS), push: () => new Response(null, { status: 201 }), svc_auto_ask_save: () => jsonRes(200, { state: 'open', tx: null }) }[name];
      const f = net({ [name]: async () => { await gate; return back(); } });
      await quiet(async () => {
        const { res, waits } = start(f, XFER);
        assert.equal((await res).status, 200);
        await until(() => f.names().includes('svc_auto_notified'), `${name} 卡住时的 svc_auto_notified`);
        assert.equal(f.bodies('sendMessage').length, 1);
        assert.equal(f.bodies('svc_push_results').length, 0);
        open();
        await Promise.all(waits);
      });
      assert.equal(f.bodies('svc_push_results').length, 1, name);
    }
  });

  test(`${label}：推送失败、订阅失效、资料库还没装、金钥配不上 → 记账、Telegram、标记都一样，日志没有秘密`, async () => {
    const boom = () => { throw new Error('测试：连不上 FAKE'); };
    const gone404 = () => jsonRes(404, { code: 'PGRST202', message: 'FAKE' });
    const f0 = net();
    await run(f0, XFER, { env: ENV_OBJ });
    const cases = [
      ['推送 500', { push: () => new Response('FAKE', { status: 500 }) }, {}, ['fail', 'fail']],
      ['一台失效', { push: (b, n, u) => new Response(null, { status: u.endsWith('1') ? 410 : 201 }) }, {}, ['gone', 'ok']],
      ['推送连不上', { push: boom }, {}, ['fail', 'fail']],
      ['查订阅 404', { svc_push_subs: gone404 }, {}, null],
      ['订阅格式不对', { svc_push_subs: () => jsonRes(200, { a: 1 }) }, {}, null],
      ['存问句 404', { svc_auto_ask_save: gone404 }, {}, ['ok', 'ok']],
      ['交结果 500', { svc_push_results: () => jsonRes(500, { message: 'FAKE' }) }, {}, ['ok', 'ok']],
      ['全部没装', { svc_push_subs: gone404, svc_auto_ask_save: gone404 }, {}, null],
      ['金钥配不上', {}, { env: { ...ENV_OBJ, VAPID_PRIVATE_KEY: V2.d } }, null],
      ['金钥是乱的', {}, { env: { ...ENV_OBJ, VAPID_PRIVATE_KEY: 'x' } }, null],
    ];
    for (const [what, o, opts, rs] of cases) {
      const f = net(o);
      const { r, logs } = await run(f, XFER, opts);
      assert.deepEqual(r.body, { ok: true }, what);
      assert.deepEqual(f.not(PUSHY), f0.not([]), what);
      assert.deepEqual(f.bodies('svc_push_results').map((b) => b.p_results.map((x) => x.r)), rs ? [rs] : [], what);
      assert.ok(logs.length > 0, `${what}：要有日志`);
      assert.ok(!logs.some((l) => l.includes('背景')), `${what}：推送的错要自己接住，不能变成整个背景失败`);
      cleanLogs(logs, what);
    }
  });

  test(`${label}：一台都没开推送 → 不推、不交结果；先问的照样存问句资料`, async () => {
    const f = net({ svc_push_subs: () => jsonRes(200, []) });
    await run(f, XFER);
    assert.equal(f.bodies('push').length + f.bodies('svc_push_results').length, 0);
    // 两条路各走各的，先后不一定（资料库两种先后都接得住）
    assert.deepEqual(f.bodies('svc_auto_ask_save').map((b) => b.p_message_id).sort(), [77, null]);
  });

  test(`${label}：先问的 → 先存「为什么问」再推；Telegram 送到、标记完才存讯息编号；七种原因都对`, async () => {
    const jobs = ['big', 'similar', 'income', 'unsure', 'topup', 'pending_dup'].map((reason) => [reason,
      askJob({ reason, similar: ['similar', 'pending_dup'].includes(reason) ? { ...TX, id: OLDID } : null })]);
    jobs.push(['ai', { kind: 'ai_unknown', text: UNK, rmMinor: 1640, hash: 'a'.repeat(64), window: 172800, occurredOn: TODAY }]);
    for (const [reason, job] of jobs) {
      const f = net();
      await bg(f, job);
      const similar = ['similar', 'pending_dup'].includes(reason) ? OLDID : null;
      const row = { p_user: UID, p_pending: PID, p_reason: reason, p_similar: similar };
      assert.deepEqual(f.bodies('svc_auto_ask_save'), [{ ...row, p_message_id: null }, { ...row, p_message_id: 77 }], reason);
      const names = f.names();
      assert.ok(names.indexOf('svc_auto_ask_save') < names.indexOf('push'), `${reason}：先存再推`);
      assert.ok(names.lastIndexOf('svc_auto_ask_save') > names.indexOf('svc_auto_notified'), `${reason}：标记完才存编号`);
      assert.equal(f.bodies('push')[0].navigate, `${APP}?ask=${PID}`, reason);
      assert.equal(f.bodies('editMessageText').length, 0, reason);
    }
  });

  test(`${label}：讯息编号存进去才发现 App 已经按了 → 把那则改成按过的样子；其他情况一律不碰那则`, async () => {
    const kb = { inline_keyboard: [[{ text: '改分类', callback_data: `c:${TXID}` }, { text: '撤销', callback_data: `u:${TXID}` }]] };
    const base = { chat_id: TG, message_id: 77, link_preview_options: { is_disabled: true } };
    const second = (r) => (b, n) => (b.p_message_id === null ? jsonRes(200, { state: 'open', tx: null }) : typeof r === 'function' ? r(n) : jsonRes(200, r));
    const cases = [
      ['要记', { state: 'yes', tx: TX }, [{ ...base, text: '✅ 已记：餐饮 RM 16.40（FAKE KOPI）', reply_markup: kb }], 2],
      ['不用', { state: 'no', tx: null }, [{ ...base, text: '好，这笔不记。' }], 2],
      ['记了又删', { state: 'yes', tx: { ...TX, deleted: true } }, [{ ...base, text: '这笔已经删除了。' }], 2],
      ['还没按', { state: 'open', tx: null }, [], 2],
      ['查不到', { state: 'gone', tx: null }, [], 2],
      ['yes 但没有账', { state: 'yes', tx: null }, [], 2],
      ['yes 但账的样子不对', { state: 'yes', tx: { id: TXID } }, [], 2],
      ['格式不对', 'FAKE', [], 3],
      ['是 null', null, [], 3],
      ['404', () => jsonRes(404, { message: 'FAKE' }), [], 3],
      ['第一次失败、第二次说不用', (n) => (n === 2 ? jsonRes(503, {}) : jsonRes(200, { state: 'no', tx: null })), [{ ...base, text: '好，这笔不记。' }], 3],
    ];
    for (const [what, r, edits, saves] of cases) {
      const f = net({ svc_auto_ask_save: second(r) });
      const { logs } = await bg(f, askJob());
      assert.deepEqual(f.bodies('editMessageText'), edits, what);
      assert.equal(f.bodies('svc_auto_ask_save').length, saves, what);
      assert.deepEqual(f.bodies('svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: true }], what);
      assert.ok(!logs.some((l) => l.includes('背景')), what);
      cleanLogs(logs, what);
    }
  });

  test(`${label}：改讯息暂时失败 → 最多 3 次；400、403 不重试；403 也不暂停自动记账（只有送讯息被挡才暂停）`, async () => {
    for (const [status, times] of [[500, 3], [429, 3], [400, 1], [403, 1]]) {
      const f = net({
        svc_auto_ask_save: (b) => jsonRes(200, { state: b.p_message_id === null ? 'open' : 'no', tx: null }),
        editMessageText: () => jsonRes(status, { ok: false }),
      });
      await bg(f, askJob());
      assert.equal(f.bodies('editMessageText').length, times, String(status));
      assert.equal(f.bodies('svc_auto_tg_blocked').length, 0, String(status));
    }
  });

  test(`${label}：Telegram 没送到、或没给讯息编号 → 不存编号；App 照推`, async () => {
    for (const [what, send, ok] of [['400', () => jsonRes(400, { ok: false }), false], ['403', () => jsonRes(403, { ok: false }), false],
      ['没编号', () => jsonRes(200, { ok: true, result: {} }), true]]) {
      const f = net({ sendMessage: send });
      await bg(f, askJob());
      assert.deepEqual(f.bodies('svc_auto_ask_save').map((b) => b.p_message_id), [null], what);
      assert.deepEqual(f.bodies('svc_auto_notified').map((b) => b.p_ok), [ok], what);
      assert.equal(f.bodies('push').length, 2, what);
    }
  });

  test(`${label}：每一种讯息都推；点了去哪、同一笔的取消问句不会盖掉「记好了」；同类第 4 则 Telegram 不发、App 也不推`, async () => {
    const jobs = [
      ['记好', { kind: 'recorded', tx: TX, merchant: '' }, `?tx=${TXID}`],
      ['充值失败', { kind: 'topup_fail', tx: TX }, `?tx=${TXID}`],
      ['商家取消', { kind: 'pay_cancel', amountMinor: 1640 }, `?tx=${TXID}`],
      ['看不懂', { kind: 'notice', rmMinor: 1640 }, ''],
      ['取消没对上', { kind: 'notice', rmMinor: 1640, msg: 'tng_cancel' }, ''],
      ['太多通知', { kind: 'limit_warn' }, ''],
    ];
    const tags = [];
    for (const [what, job, to] of jobs) {
      const f = net();
      await bg(f, job);
      assert.equal(f.bodies('sendMessage').length, 1, what);
      assert.equal(f.bodies('push').length, 2, what);
      assert.equal(f.bodies('push')[0].navigate, APP + to, what);
      assert.equal(f.bodies('svc_auto_ask_save').length, 0, what);
      tags.push(f.bodies('push')[0].tag);
    }
    assert.notEqual(tags[0], tags[2], '取消的问句不能盖掉「记好了」');
    assert.equal(new Set(tags.slice(2)).size, 4, `不同的事标签不能一样：${tags}`);
    const f4 = net({ svc_auto_event: () => jsonRes(200, 4) });
    await bg(f4, { kind: 'notice', rmMinor: 1640 });
    assert.deepEqual(f4.names(), ['svc_auto_event']);
  });

  test(`${label}：同一则通知送两次（重复）→ 不推`, async () => {
    const f = net({ svc_auto_record: () => jsonRes(200, { status: 'dup' }) });
    await run(f, PAY);
    assert.deepEqual(f.names().filter((n) => [...PUSHY, 'sendMessage'].includes(n)), []);
  });

  test(`${label}：逾时都有上限——资料库 2 秒、推送 5 秒`, async () => {
    const orig = AbortSignal.timeout;
    const ms = new Map();
    let last;
    AbortSignal.timeout = (n) => { last = n; return orig.call(AbortSignal, n); };
    try {
      const f = net();
      const g = (url, init) => { ms.set(String(url).includes('web.push') ? 'push' : String(url).split('/').pop(), last); return f(url, init); };
      await bg(g, askJob());
    } finally { AbortSignal.timeout = orig; }
    assert.deepEqual(PUSHY.map((n) => ms.get(n)), [2000, 2000, 5000, 2000]);
  });
}
