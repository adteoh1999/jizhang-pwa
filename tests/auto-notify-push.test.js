// 付款通知（v5.1）：auto-notify 在 Telegram 之外多送一份到 App（字照设计 §5，选哪边照 §2）。
// 四样一定要成立：①回应快捷指令之后才推送 ②推送慢、失败、没装资料库，记账和 Telegram 都一样 ③没有推送金钥就跟以前一字不差
// ④没连 Telegram 的人也记得到、也问得到。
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
const YDAY = '2026-11-30';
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
const HOLDING = 'FAKE TELCO: RM100.00已从您的TNG eWallet中扣除。您支付给FAKE TELCO 账户号码 0000000000 的款项正待商家接收。';
const TX = { id: TXID, kind: 'expense', amount_minor: 1640, category_id: 'food', occurred_on: TODAY, note: 'FAKE KOPI', deleted: false };
const PEND = { id: PID, kind: 'expense', amount_minor: 120000, category_id: 'other', occurred_on: TODAY, note: 'FAKE MART' };
const PUSHY = ['svc_auto_push', 'svc_auto_ask_save', 'push', 'svc_push_results'];
const BEGIN = { user: UID, tg: TG, paused: null, limited: false, warn: false, keep_samples: false, ai_ok: false };
const begin = (o) => () => jsonRes(200, { ...BEGIN, ...o });
const route = (channel, subs = SUBS) => () => jsonRes(200, { channel, subs });
const SAID = { ok: ['ok', 'ok'], one: ['gone', 'ok'], none: ['fail', 'fail'] };

// 假网络：照名字记下每一个请求（rpc 用函数名、推送叫 push、Telegram 用方法名）；o 里可以换掉某一个的回应
function net(o = {}) {
  const calls = [];
  const record = (b) => {
    const row = { kind: b.p_kind, amount_minor: b.p_amount_minor, category_id: b.p_category_id, occurred_on: b.p_occurred_on, note: b.p_note };
    return jsonRes(200, b.p_mode === 'ask' ? { status: 'asked', reason: 'big', pending: { id: PID, ...row }, similar: null, event_id: 42 }
      : { status: 'recorded', tx: { id: TXID, ...row, deleted: false }, event_id: 41 });
  };
  const def = {
    svc_auto_begin: begin({}),
    svc_bot_categories: () => jsonRes(200, []),
    svc_auto_cats: () => jsonRes(200, []),
    svc_auto_category: (b) => jsonRes(200, { id: b.p_id, name: b.p_name, kind: 'expense', sort: 6, deleted: false, created: false }),
    svc_auto_record: record,
    svc_auto_record_app: record,
    svc_auto_claim: () => jsonRes(200, { status: 'new' }),
    svc_auto_claim_app: () => jsonRes(200, { status: 'new' }),
    svc_auto_event: () => jsonRes(200, 1),
    svc_auto_sample_opt: () => jsonRes(200, true),
    svc_auto_near: () => jsonRes(200, { near: false }),
    svc_auto_pending_tx: () => jsonRes(200, null),
    svc_auto_cancel_tx: () => jsonRes(200, TX),
    svc_auto_notified: () => jsonRes(204),
    svc_auto_tg_blocked: () => jsonRes(204),
    svc_auto_ai_reserve: () => jsonRes(200, { ok: true, use_id: 11, bot_use_id: 22 }),
    messages: () => jsonRes(200, { model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text',
      text: JSON.stringify({ is_payment: true, kind: 'expense', currency: 'MYR', amount: '16.40', merchant: 'FAKE KOPI', category_id: 'food', date: '' }) }] }),
    svc_auto_push: route('both'),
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
  f.telegram = () => calls.filter((c) => c.url.includes('api.telegram.org')).length;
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
  const start = (f, body, { env = ENV_PUSH, extra = {} } = {}) => {
    const waits = [];
    const deps = { env: envOf(env), fetch: f, nowSec: () => NOW, pushPublic: V.pub, sleep: async () => {}, waitUntil: (p) => waits.push(p), ...extra };
    const res = mod.handleAutoNotify(new Request(`${BASE}/functions/v1/auto-notify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ v: 1, k: 'jza_' + 'FAKEfake'.repeat(4), src: 'TNG eWallet', at: '2026-12-01T11:59:30+08:00', ...(typeof body === 'string' ? { t: body } : body) }),
    }), deps);
    return { res, waits };
  };
  const run = async (f, body, opts) => quiet(async () => {
    const { res, waits } = start(f, body, opts);
    const r = await res;
    const seen = f.names();
    await Promise.all(waits);
    return { status: r.status, body: await r.clone().json().catch(() => r.text()), seen };
  });
  // 直接叫背景：测每一种讯息。r＝选哪边的结果（null＝查不到）；push: false＝没有推送金钥
  const bg = (f, job, { r = { channel: 'both', subs: SUBS }, push = true, ...o } = {}) => quiet(() => mod.anBackground({ user: UID, tg: o.tg === undefined ? TG : o.tg, eventId: 42, ...job }, {
    fetch: f, base: BASE, key: KEY, bot: BOT, aiKey: ENV_OBJ.ANTHROPIC_API_KEY, cats: BOT_DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    today: TODAY, nowSec: () => NOW, user: UID, tg: TG, src: 'tng', sleep: async () => {},
    ...(push ? { push: { key: V.d, pub: V.pub, after: Promise.resolve(), route: Promise.resolve(r), going: [] } } : {}), ...o,
  }));
  const recJob = (o = {}) => ({ kind: 'recorded', tx: { ...TX, ...o }, merchant: '' });
  const askJob = (o = {}) => ({ kind: 'asked', reason: 'big', pending: PEND, similar: null, who: 'FAKE MART', ...o });
  const aiJob = { kind: 'ai_unknown', text: UNK, rmMinor: 1640, hash: 'a'.repeat(64), window: 172800, occurredOn: TODAY };
  const cancelJob = { kind: 'pay_cancel', amountMinor: 1640 };

  test(`${label}：没有推送金钥 → 推送、选边、存问句、改讯息的请求一个都没有，ctx 里没有 push（跟以前逐个比对的是旧测试 auto-notify*.test.js）`, async () => {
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

  test(`${label}：有金钥 → 每台推一则、结果交回资料库；其他请求跟没有金钥时一样；选哪边只问一次`, async () => {
    for (const t of [PAY, XFER, UNK]) {
      const f0 = net();
      await run(f0, t, { env: ENV_OBJ });
      const f = net();
      const { r, logs } = await run(f, t);
      assert.equal(r.status, 200);
      assert.deepEqual(f.not(PUSHY), f0.not([]));
      assert.deepEqual(f.bodies('svc_auto_push'), [{ p_user: UID }]);
      assert.equal(f.bodies('push').length, 2);
      assert.deepEqual(f.bodies('svc_push_results'), [{ p_results: SUBS.map((s) => ({ id: s.id, r: 'ok' })) }]);
      cleanLogs(logs, t.slice(0, 4));
    }
    const f = net();
    await run(f, PAY);
    const c = f.calls.find((x) => x.name === 'push');
    assert.equal(c.init.headers.TTL, '86400');
    assert.equal(c.init.headers.Urgency, 'high');
  });

  test(`${label}：隔一会儿又来一则 → 用同一张签章（Apple：一小时内不要重签）`, async () => {
    const auth = [];
    for (const t of [PAY, XFER]) {
      const f = net({ svc_auto_push: route('both', [SUBS[0]]) });
      await run(f, t);
      auth.push(...f.calls.filter((c) => c.name === 'push').map((c) => c.init.headers.Authorization));
    }
    assert.equal(auth.length, 2);
    assert.match(auth[0], /^vapid t=/);
    assert.equal(auth[1], auth[0]);
  });

  test(`${label}：回应快捷指令那一刻，账已经写好、推送和存问句的请求是 0 个；选哪边在写账之前就先问了`, async () => {
    for (const t of [PAY, XFER]) {
      const f = net();
      const { r } = await run(f, t);
      assert.ok(r.seen.includes('svc_auto_record'));
      assert.ok(r.seen.indexOf('svc_auto_push') > 0 && r.seen.indexOf('svc_auto_push') < r.seen.indexOf('svc_auto_record'));
      assert.deepEqual(r.seen.filter((n) => ['push', 'svc_auto_ask_save', 'svc_push_results'].includes(n)), []);
      assert.ok(f.names().includes('push'));   // 对照：之后真的有推
    }
  });

  test(`${label}：不会发讯息的（超过次数、暂停、来源不认得）不问选哪边`, async () => {
    for (const [o, body] of [[{ limited: true }, PAY], [{ paused: 'user' }, PAY], [{}, { t: PAY, src: 'FakeBank' }]]) {
      const f = net({ svc_auto_begin: begin(o) });
      await run(f, body);
      assert.equal(f.bodies('svc_auto_push').length, 0, JSON.stringify(o));
    }
  });

  test(`${label}：交出背景以后才出错 → 推送照样放行、背景会结束`, async () => {
    const R = globalThis.Response;
    let arm = false;
    globalThis.Response = class extends R { constructor(...a) { if (arm && a[0] === '{"ok":true}') { arm = false; throw new Error('测试：回应做不出来'); } super(...a); } };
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

  test(`${label}：推送卡住（存问句卡住、推送服务卡住）→ 回应、Telegram、标记送到都不等它；选哪边卡住 → 回应、记账不等它`, async () => {
    for (const name of ['push', 'svc_auto_ask_save', 'svc_auto_push']) {
      let open;
      const gate = new Promise((r) => { open = r; });
      const back = { svc_auto_push: route('both'), push: () => new Response(null, { status: 201 }), svc_auto_ask_save: () => jsonRes(200, { state: 'open', tx: null }) }[name];
      const f = net({ [name]: async () => { await gate; return back(); } });
      await quiet(async () => {
        const { res, waits } = start(f, XFER);
        assert.equal((await res).status, 200);
        assert.equal(f.bodies('svc_auto_record').length, 1);
        if (name !== 'svc_auto_push') {
          await until(() => f.names().includes('svc_auto_notified'), `${name} 卡住时的 svc_auto_notified`);
          assert.equal(f.bodies('sendMessage').length, 1);
        }
        assert.equal(f.bodies('svc_push_results').length, 0);
        open();
        await Promise.all(waits);
      });
      assert.equal(f.bodies('sendMessage').length, 1, name);
      assert.equal(f.bodies('svc_push_results').length, 1, name);
    }
  });

  test(`${label}：推送失败、订阅失效、资料库还没装、金钥配不上 → 记账、Telegram、标记都一样，日志没有秘密`, async () => {
    const boom = () => { throw new Error('测试：连不上 FAKE'); };
    const gone404 = () => jsonRes(404, { code: 'PGRST202', message: 'FAKE' });
    const f0 = net();
    await run(f0, XFER, { env: ENV_OBJ });
    const cases = [
      ['推送 500', { push: () => new Response('FAKE', { status: 500 }) }, {}, SAID.none],
      ['一台失效', { push: (b, n, u) => new Response(null, { status: u.endsWith('1') ? 410 : 201 }) }, {}, SAID.one],
      ['推送连不上', { push: boom }, {}, SAID.none],
      ['选哪边 404', { svc_auto_push: gone404 }, {}, null],
      ['选哪边连不上', { svc_auto_push: boom }, {}, null],
      ['选哪边是乱写的', { svc_auto_push: route('FAKE') }, {}, null],
      ['订阅格式不对', { svc_auto_push: route('both', { a: 1 }) }, {}, null],
      ['有一台的资料是坏的', { svc_auto_push: route('both', [null]) }, {}, null],
      ['是 null', { svc_auto_push: () => jsonRes(200, null) }, {}, null],
      ['存问句 404', { svc_auto_ask_save: gone404 }, {}, SAID.ok],
      ['交结果 500', { svc_push_results: () => jsonRes(500, { message: 'FAKE' }) }, {}, SAID.ok],
      ['全部没装', { svc_auto_push: gone404, svc_auto_ask_save: gone404 }, {}, null],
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

  // ======================= 选哪边 =======================

  test(`${label}：选哪边——两个都要：两边都发；Telegram：不推；这个 App：有一台收到就不发 Telegram，都没收到马上改发；查不到：只发 Telegram`, async () => {
    const st = (a, b) => ({ push: (x, n, u) => new Response(null, { status: u.endsWith('1') ? a : b }) });
    const cases = [
      // [说明, 选哪边, 换掉的回应, 推几则, Telegram 几则]
      ['两个都要', { channel: 'both', subs: SUBS }, {}, 2, 1],
      ['两个都要、没开手机', { channel: 'both', subs: [] }, {}, 0, 1],
      ['Telegram', { channel: 'telegram', subs: SUBS }, {}, 0, 1],
      ['这个 App', { channel: 'app', subs: SUBS }, {}, 2, 0],
      ['这个 App、一台收到', { channel: 'app', subs: SUBS }, st(500, 201), 2, 0],
      ['这个 App、收到但结果交不回去', { channel: 'app', subs: SUBS }, { svc_push_results: () => jsonRes(500, {}) }, 2, 0],
      ['这个 App、都没收到', { channel: 'app', subs: SUBS }, st(410, 500), 2, 1],
      ['这个 App、没开手机', { channel: 'app', subs: [] }, {}, 0, 1],
      ['查不到', null, {}, 0, 1],
    ];
    for (const [what, r, o, pushes, tgs] of cases) {
      for (const [kind, job, asks] of [['记好', recJob(), 0], ['先问', askJob(), 1], ['说一声', { kind: 'notice', rmMinor: 1640 }, 0], ['太多', { kind: 'limit_warn' }, 0]]) {
        const f = net(o);
        await bg(f, job, { r });
        const w = `${what}／${kind}`;
        assert.equal(f.bodies('push').length, pushes, w);
        assert.equal(f.bodies('sendMessage').length, tgs, w);
        assert.deepEqual(f.bodies('svc_auto_notified').map((b) => b.p_ok), ['记好', '先问'].includes(kind) ? [true] : [], w);
        // 问句不管选哪边都要存：不然在 App 按了，Telegram 那则不会变
        assert.deepEqual(f.bodies('svc_auto_ask_save').map((b) => b.p_message_id).sort(), asks ? (tgs ? [77, null] : [null]) : [], w);
        if (pushes && tgs && r.channel === 'app') assert.ok(f.names().indexOf('sendMessage') > f.names().lastIndexOf('push'), `${w}：先推，没收到才改发`);
      }
    }
  });

  test(`${label}：Telegram 卡住 → 推送照样先到；只选 App、都没收到 → 马上改发 Telegram，不等「哪台失效」交回资料库`, async () => {
    for (const [stuck, channel, o, seen] of [
      ['sendMessage', 'both', {}, 'svc_push_results'],
      ['svc_push_results', 'app', { push: () => new Response(null, { status: 410 }) }, 'sendMessage'],
      ['svc_push_results', 'app', {}, 'svc_auto_notified'],
      ['svc_push_results', 'both', { push: () => new Promise((r) => setTimeout(() => r(new Response(null, { status: 201 })), 30)) }, 'svc_push_results'],   // Telegram 那条早就走完
    ]) {
      let open;
      const gate = new Promise((r) => { open = r; });
      const back = stuck === 'sendMessage' ? () => jsonRes(200, { ok: true, result: { message_id: 77 } }) : () => jsonRes(204);
      let done = false;
      const f = net({ ...o, [stuck]: async () => { await gate; return back(); } });
      const p = bg(f, recJob(), { r: { channel, subs: SUBS } }).then(() => { done = true; });
      await until(() => f.names().includes(seen), `${stuck} 卡住时的 ${seen}`);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(done, false, `${stuck}：背景要等它送完才结束，不然平台会提早收掉`);
      open();
      await p;
    }
  });

  test(`${label}：备注是空的、只有分隔、坏掉的字 → 推送的字做得出来，Telegram 照发一则`, async () => {
    for (const note of ['', ' · ', '·', '\ud800', '\n', '长'.repeat(500), '1234567890']) {
      for (const job of [recJob({ note }), askJob({ pending: { ...PEND, note }, who: note })]) {
        const f = net();
        const { logs } = await bg(f, job);
        assert.deepEqual([f.bodies('sendMessage').length, f.bodies('push').length], [1, 2], JSON.stringify(note.slice(0, 5)));
        assert.match(f.bodies('push')[0].body, /TNG$/);
        assert.deepEqual(logs, []);
      }
    }
  });

  test(`${label}：「他有没有收到」——Telegram 送到就马上记；没发或没送到才看推送的结果`, async () => {
    const fail = { sendMessage: () => jsonRes(400, { ok: false }) };
    const cases = [
      ['两边都送到', 'both', {}, true],
      ['Telegram 没送到、推送有', 'both', fail, true],
      ['两边都没有', 'both', { ...fail, push: () => new Response(null, { status: 500 }) }, false],
      ['只选 Telegram、没送到', 'telegram', fail, false],
      ['只选 App、有收到', 'app', {}, true],
      ['只选 App、都没有', 'app', { ...fail, push: () => new Response(null, { status: 500 }) }, false],
    ];
    for (const [what, channel, o, ok] of cases) {
      const f = net(o);
      await bg(f, recJob(), { r: { channel, subs: SUBS } });
      assert.deepEqual(f.bodies('svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: ok }], what);
    }
    // Telegram 送到以后不等推送：推送还卡着就已经记了
    let open;
    const gate = new Promise((r) => { open = r; });
    const f = net({ push: async () => { await gate; return new Response(null, { status: 201 }); } });
    const p = bg(f, recJob());
    await until(() => f.names().includes('svc_auto_notified'), '推送卡住时的 svc_auto_notified');
    open();
    await p;
  });

  // ======================= 没连 Telegram 的人 =======================

  test(`${label}：没连 Telegram → 照样记、照样问、照样说一声，只走 App：一个 Telegram 请求都没有，资料库走不用 Telegram 的那几个函数`, async () => {
    const noTg = ['sendMessage', 'editMessageText', 'svc_bot_categories', 'svc_auto_record', 'svc_auto_claim', 'svc_auto_tg_blocked'];
    const cases = [
      [PAY, {}, ['svc_auto_cats', 'svc_auto_record_app'], '已记 RM 16.40'],
      [XFER, {}, ['svc_auto_cats', 'svc_auto_record_app'], '收到 RM 300.00 要记吗？'],
      [HOLDING, {}, ['svc_auto_record_app', 'svc_auto_claim_app'], '已记 RM 100.00'],
      [UNK, {}, ['svc_auto_claim_app'], 'TNG 有一则通知看不懂'],
      [UNK, { ai_ok: true }, ['svc_auto_claim_app', 'svc_auto_cats', 'messages', 'svc_auto_record_app'], 'RM 16.40 要记吗？'],
      [{ src: 'Wallet', ti: 'FAKEBANK', st: 'FAKE MART', t: 'MYR 43.15' }, {}, ['svc_auto_record_app'], '已记 RM 43.15'],
      [{ src: 'Wallet', ti: 'FAKEBANK', st: 'FAKE MART', t: 'Refund MYR 43.15' }, {}, ['svc_auto_claim_app'], '有一笔没自动记'],
      [PAY, { limited: true, warn: true }, [], '突然收到很多 TNG 通知'],
    ];
    for (const channel of ['app', 'telegram']) {   // 选过 Telegram、后来解除 → 也走 App
      for (const [body, o, used, title] of cases) {
        const f = net({ svc_auto_begin: begin({ tg: null, ...o }), svc_auto_push: route(channel) });
        const { r, logs } = await run(f, body);
        assert.deepEqual(r.body, { ok: true }, title);
        assert.equal(f.telegram(), 0, title);
        assert.deepEqual(f.names().filter((n) => noTg.includes(n)), [], title);
        for (const n of used) assert.ok(f.names().includes(n), `${title}：要用 ${n}`);
        assert.equal(f.bodies('push').length, 2, title);
        assert.equal(f.bodies('push')[0].title, title);
        assert.ok(!f.calls.some((c) => c.body && 'p_telegram_id' in c.body), title);
        assert.ok(!f.bodies('svc_auto_event').some((b) => b.p_kind === 'no_tg'), title);
        assert.deepEqual(f.bodies('svc_auto_notified').map((b) => b.p_ok), /^(已记|收到|RM )/.test(title) ? [true] : [], title);
        cleanLogs(logs, title);
      }
    }
    // 跟连着 Telegram 的人送同样的东西，只少了 p_telegram_id
    const [a, b] = [net({ svc_auto_begin: begin({ tg: null }) }), net()];
    await run(a, PAY);
    await run(b, PAY);
    const { p_telegram_id, ...rest } = b.bodies('svc_auto_record')[0];
    assert.equal(p_telegram_id, TG);
    assert.deepEqual(a.bodies('svc_auto_record_app'), [rest]);
    assert.deepEqual(Object.keys(b.bodies('svc_auto_record')[0]), ['p_user', 'p_telegram_id', 'p_src', 'p_hash', 'p_window_sec', 'p_mode', 'p_kind', 'p_amount_minor', 'p_category_id', 'p_occurred_on', 'p_note', 'p_big_minor'], '连顺序都跟 v5.0 一样');
    for (const job of [cancelJob, { kind: 'topup_fail', tx: TX }]) {
      const f = net();
      await bg(f, job, { tg: null });
      assert.deepEqual(f.bodies('svc_auto_ask_save').map((x) => [x.p_id, x.p_ask, x.p_message_id]), [[TXID, 'undo', null]], job.kind);
      assert.deepEqual([f.bodies('push').length, f.telegram()], [2, 0], job.kind);
    }
  });

  test(`${label}：没连 Telegram、推送也没成功 → 记账照记，记成「没收到」，不去碰 Telegram`, async () => {
    for (const o of [{ push: () => new Response(null, { status: 500 }) }, { svc_auto_push: route('app', []) }, { svc_auto_push: () => jsonRes(404, {}) }]) {
      const f = net({ svc_auto_begin: begin({ tg: null }), ...o });
      await run(f, XFER);
      assert.equal(f.bodies('svc_auto_record_app').length, 1);
      assert.deepEqual(f.bodies('svc_auto_notified').map((b) => b.p_ok), [false]);
      assert.deepEqual(f.bodies('svc_auto_ask_save').map((b) => b.p_message_id), [null], '问句照存，App 首页看得到');
      assert.equal(f.telegram(), 0);
    }
  });

  test(`${label}：快捷指令按测试——没连 Telegram：有推送金钥就说可以用、暂停照旧说暂停；没有金钥照旧说要先连`, async () => {
    const say = async (o, env) => (await run(net({ svc_auto_begin: begin({ tg: null, ...o }) }), { test: true }, { env })).r;
    assert.equal((await say({}, ENV_PUSH)).body, '✅ 连上了。回记账就好。');
    assert.equal((await say({ paused: 'user' }, ENV_PUSH)).body, '连上了，不过自动记账现在关着，到 App 打开就好。');
    assert.equal((await say({}, ENV_OBJ)).body, '连上了，不过你还没连 Telegram。先到 App 连好，才会开始自动记。');
    const f = net({ svc_auto_begin: begin({ tg: null }) });
    await run(f, PAY, { env: ENV_OBJ });
    assert.deepEqual(f.names(), ['svc_auto_begin', 'svc_auto_event']);
    assert.equal(f.bodies('svc_auto_event')[0].p_kind, 'no_tg');
  });

  // ======================= 问句 =======================

  test(`${label}：要他决定的 → 先存「为什么问」再推；Telegram 送到、标记完才存讯息编号`, async () => {
    const old = { ...TX, id: OLDID };
    const jobs = [
      ['big', askJob()], ['similar', askJob({ reason: 'similar', similar: old }), OLDID], ['similar', askJob({ reason: 'similar' })],
      ['income', askJob({ reason: 'income' })], ['topup', askJob({ reason: 'topup' })],
      ['unsure', askJob({ reason: 'unsure' })], ['declined', askJob({ reason: 'unsure', why: 'declined' })], ['card', askJob({ reason: 'unsure', why: 'card' })],
      ['pending_dup', askJob({ reason: 'pending_dup', similar: old }), OLDID], ['ai', aiJob],
      ['cancelled', cancelJob, null, 'undo'], ['topup_failed', { kind: 'topup_fail', tx: TX }, null, 'undo'],
    ];
    for (const [reason, job, similar = null, ask = 'add'] of jobs) {
      const f = net();
      await bg(f, job);
      const id = ask === 'undo' ? TXID : PID;
      const row = { p_user: UID, p_id: id, p_ask: ask, p_reason: reason, p_similar: similar };
      assert.deepEqual(f.bodies('svc_auto_ask_save'), [{ ...row, p_message_id: null }, { ...row, p_message_id: 77 }], reason);
      const names = f.names();
      assert.ok(names.indexOf('svc_auto_ask_save') < names.indexOf('push'), `${reason}：先存再推`);
      if (ask === 'add') assert.ok(names.lastIndexOf('svc_auto_ask_save') > names.indexOf('svc_auto_notified'), `${reason}：标记完才存编号`);
      else assert.equal(f.bodies('svc_auto_notified').length, 0, `${reason}：没有 event 可以标记`);
      assert.equal(f.bodies('push')[0].navigate, `${APP}#ask=${id}`, reason);
      assert.equal(f.bodies('editMessageText').length, 0, reason);
    }
  });

  test(`${label}：推送前那次存得慢 → 讯息编号等它存完才存（反过来的话，同一笔又取消会被当成按过了）`, async () => {
    let open;
    const gate = new Promise((r) => { open = r; });
    const f = net({ svc_auto_ask_save: async (b) => { if (b.p_message_id === null) await gate; return jsonRes(200, { state: 'open', tx: null }); } });
    const done = bg(f, askJob());
    await until(() => f.names().includes('svc_auto_notified'), 'Telegram 不等它');
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(f.bodies('svc_auto_ask_save').map((b) => b.p_message_id), [null]);
    open();
    await done;
    assert.deepEqual(f.bodies('svc_auto_ask_save').map((b) => b.p_message_id), [null, 77]);
  });

  test(`${label}：讯息编号存进去才发现 App 已经按了 → 把那则改成按过的样子；其他情况一律不碰那则`, async () => {
    const kb = { inline_keyboard: [[{ text: '改分类', callback_data: `c:${TXID}` }, { text: '撤销', callback_data: `u:${TXID}` }]] };
    const base = { chat_id: TG, message_id: 77, link_preview_options: { is_disabled: true } };
    const second = (r) => (b, n) => (b.p_message_id === null ? jsonRes(200, { state: 'open', tx: null }) : typeof r === 'function' ? r(n) : jsonRes(200, r));
    const gone = { ...TX, deleted: true };
    // 要撤销的，同步段没读分类（cats 是空的）：要写名字时才读他自己的；读不到用内建的
    const mine = { svc_auto_cats: () => jsonRes(200, [{ id: 'food', kind: 'expense', name: '吃的', sort: 1, deleted: false }]) };
    const noCats = { svc_auto_cats: () => jsonRes(500, {}) };
    const cases = [
      ['要记', askJob(), { state: 'yes', tx: TX }, [{ ...base, text: '✅ 已记：餐饮 RM 16.40（FAKE KOPI）', reply_markup: kb }], 2],
      ['不用', askJob(), { state: 'no', tx: null }, [{ ...base, text: '好，这笔不记。' }], 2],
      ['记了又删', askJob(), { state: 'yes', tx: gone }, [{ ...base, text: '这笔已经删除了。' }], 2],
      ['撤销', cancelJob, { state: 'yes', tx: gone }, [{ ...base, text: '↩️ 已撤销：吃的 RM 16.40（FAKE KOPI）' }], 2, mine],
      ['不撤销', cancelJob, { state: 'no', tx: TX }, [{ ...base, text: '好，不撤销。' }], 2],
      ['充值失败、撤销', { kind: 'topup_fail', tx: TX }, { state: 'yes', tx: gone }, [{ ...base, text: '↩️ 已撤销：餐饮 RM 16.40（FAKE KOPI）' }], 2, noCats],
      ['还没按', askJob(), { state: 'open', tx: null }, [], 2],
      ['查不到', askJob(), { state: 'gone', tx: null }, [], 2],
      ['yes 但没有账', askJob(), { state: 'yes', tx: null }, [], 2],
      ['yes 但账的样子不对', askJob(), { state: 'yes', tx: { id: TXID } }, [], 2],
      ['格式不对', askJob(), 'FAKE', [], 3],
      ['是 null', askJob(), null, [], 3],
      ['404', askJob(), () => jsonRes(404, { message: 'FAKE' }), [], 3],
      ['第一次失败、第二次说不用', askJob(), (n) => (n === 2 ? jsonRes(503, {}) : jsonRes(200, { state: 'no', tx: null })), [{ ...base, text: '好，这笔不记。' }], 3],
    ];
    for (const [what, job, r, edits, saves, o] of cases) {
      const f = net({ svc_auto_ask_save: second(r), ...o });
      const { logs } = await bg(f, job, o ? { cats: [] } : {});
      assert.equal(f.bodies('svc_auto_cats').length, o ? 1 : 0, what);
      assert.deepEqual(f.bodies('editMessageText'), edits, what);
      assert.equal(f.bodies('svc_auto_ask_save').length, saves, what);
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
    for (const [what, send] of [['400', () => jsonRes(400, { ok: false })], ['403', () => jsonRes(403, { ok: false })], ['没编号', () => jsonRes(200, { ok: true, result: {} })]]) {
      const f = net({ sendMessage: send });
      await bg(f, askJob());
      assert.deepEqual(f.bodies('svc_auto_ask_save').map((b) => b.p_message_id), [null], what);
      assert.equal(f.bodies('push').length, 2, what);
    }
  });

  // ======================= 推送的字（设计 §5 的表）=======================

  test(`${label}：每一种讯息的字、点了去哪、标签；Telegram 那边跟没有推送时一字不差`, async () => {
    const card = { ...PEND, note: 'FAKE MART · FAKE Card · 槟州' };
    const ap = { src: 'applepay' };
    const yes = 'RM 1,200.00 要记吗？';
    const miss = '有一笔没自动记';
    const what = 'TNG 有一则通知看不懂';
    const own = '有付款的话，点这里记一下';
    const rows = [
      // [说明, 工作, ctx, 第一行, 第二行, 点了去哪, 标签（null＝每次不同）]
      ['A1 记好', recJob(), {}, '已记 RM 16.40', 'FAKE KOPI · TNG', `#tx=${TXID}`, TXID],
      ['A1b 不是今天', recJob({ occurred_on: YDAY }), {}, '已记 RM 16.40', 'FAKE KOPI · TNG · 11 月 30 日', `#tx=${TXID}`, TXID],
      ['A1c 个位数的月、日不补零', recJob({ occurred_on: '2026-08-05' }), {}, '已记 RM 16.40', 'FAKE KOPI · TNG · 8 月 5 日', `#tx=${TXID}`, TXID],
      ['没有店名', recJob({ note: '' }), {}, '已记 RM 16.40', 'TNG', `#tx=${TXID}`, TXID],
      ['A2 Apple Pay（卡名、地点不写）', recJob({ note: card.note }), ap, '已记 RM 16.40', 'FAKE MART · Apple Pay', `#tx=${TXID}`, TXID],
      ['A2b 油站', { ...recJob({ amount_minor: 20000, note: 'Shell · FAKE Card' }), hold: true }, ap, '已记 RM 200.00', 'Shell · Apple Pay', `#tx=${TXID}&hold`, TXID],
      ['记好的是收入', recJob({ kind: 'income' }), {}, '已记收入 RM 16.40', 'FAKE KOPI · TNG', `#tx=${TXID}`, TXID],
      ['B1 大额', askJob(), {}, yes, 'FAKE MART · TNG', `#ask=${PID}`, PID],
      ['B1b Apple Pay 大额', askJob({ pending: card, who: card.note }), ap, yes, 'FAKE MART · Apple Pay', `#ask=${PID}`, PID],
      ['B2 差不多的账、昨天的', askJob({ reason: 'similar', similar: { ...TX, id: OLDID }, pending: { ...PEND, occurred_on: YDAY } }), {}, yes, 'FAKE MART · TNG · 11 月 30 日', `#ask=${PID}`, PID],
      ['B3 收到转账', askJob({ reason: 'income', pending: { ...PEND, kind: 'income', amount_minor: 30000, note: 'AH FAKE' } }), {}, '收到 RM 300.00 要记吗？', 'AH FAKE · TNG', `#ask=${PID}`, PID],
      ['B4 看起来是付款', askJob({ reason: 'unsure', pending: { ...PEND, note: '' } }), ap, yes, 'Apple Pay', `#ask=${PID}`, PID],
      ['B5 充值', askJob({ reason: 'topup', pending: { ...PEND, amount_minor: 1000, note: '话费充值' } }), {}, 'RM 10.00 要记吗？', 'TNG', `#ask=${PID}`, PID],
      ['B6 像是同一笔', askJob({ reason: 'pending_dup', similar: { ...TX, id: OLDID } }), {}, yes, 'FAKE MART · TNG', `#ask=${PID}`, PID],
      ['B7 AI 认出付款', aiJob, {}, 'RM 16.40 要记吗？', 'FAKE KOPI · TNG', `#ask=${PID}`, PID],
      ['C1 充值失败', { kind: 'topup_fail', tx: { ...TX, note: '话费充值' } }, {}, 'RM 16.40 好像没充成功', 'TNG', `#ask=${TXID}`, `undo-${TXID}`],
      ['C2 商家取消', cancelJob, {}, 'RM 16.40 好像取消了', 'FAKE KOPI · TNG', `#ask=${TXID}`, `undo-${TXID}`],
      ['D1 看不懂', { kind: 'notice', rmMinor: 1640 }, {}, what, own, '#add', null],
      ['D2 取消没对上', { kind: 'notice', rmMinor: 1640, msg: 'tng_cancel' }, {}, 'RM 16.40 好像取消了', '没对上是哪一笔，记过的话记得删掉', '', null],
      ['D3 带号码', { kind: 'notice', rmMinor: 1640, msg: 'tng_number' }, {}, miss, 'TNG RM 16.40，带账户或电话号码', '#add=1640', null],
      ['D4 带账户号码', { kind: 'notice', rmMinor: 1640, msg: 'tng_acct' }, {}, miss, 'TNG RM 16.40，带账户号码。是付款的话，点这里记一下', '#add=1640', null],
      ['D5 退款', { kind: 'notice', rmMinor: 1640, msg: 'applepay_refund' }, ap, miss, 'Apple Pay 退款 RM 16.40，要的话点这里记一下', '#add=1640&in', null],
      ['D6 外币', { kind: 'notice', rmMinor: null, msg: 'applepay_foreign', amountText: 'SGD 10.00' }, ap, miss, 'Apple Pay SGD 10.00，不是马币', '#add', null],
      ['D7 Apple Pay 看不懂', { kind: 'notice', rmMinor: null, msg: 'applepay_unclear' }, ap, 'Apple Pay 有一则通知看不懂', own, '#add', null],
      ['退款没有金额（防御）', { kind: 'notice', rmMinor: null, msg: 'applepay_refund' }, ap, 'Apple Pay 有一则通知看不懂', own, '#add', null],
      ['E1 太多通知', { kind: 'limit_warn' }, {}, '突然收到很多 TNG 通知', '不是你弄的，就到「设置 › 自动记账」按「停用」', '', null],
      ['E2 Apple Pay 太多通知', { kind: 'limit_warn' }, ap, '突然收到很多 Apple Pay 通知', '不是你弄的，就到「设置 › 自动记账」按「停用」', '', null],
    ];
    const tags = [];
    for (const [name, job, ctx, title, body, to, tag] of rows) {
      const f = net();
      await bg(f, job, ctx);
      const [n, n2] = f.bodies('push');
      assert.deepEqual([n.title, n.body, n.navigate], [title, body, APP + to], name);
      assert.deepEqual(n2, n, `${name}：每台都一样`);
      if (tag === null) tags.push(n.tag); else assert.equal(n.tag, tag, name);
      const f0 = net();
      await bg(f0, job, { ...ctx, push: false });
      assert.equal(f0.bodies('sendMessage').length, 1, name);
      assert.deepEqual(f.bodies('sendMessage'), f0.bodies('sendMessage'), name);
    }
    assert.equal(new Set(tags).size, tags.length, '只说一声的，每则标签都不同，不会盖掉前面的');
    // AI 认出是收到钱
    const f = net({ messages: () => jsonRes(200, { model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text',
      text: JSON.stringify({ is_payment: true, kind: 'income', currency: 'MYR', amount: '16.40', merchant: 'FAKE KOPI', category_id: 'other_income', date: '' }) }] }) });
    await bg(f, aiJob);
    assert.deepEqual([f.bodies('push')[0].title, f.bodies('push')[0].body], ['收到 RM 16.40 要记吗？', 'FAKE KOPI · TNG']);
  });

  test(`${label}：店名太长、像网址 → 跟 Telegram 问句一样清过、最多 30 个字`, async () => {
    const f = net();
    await bg(f, recJob({ note: `FAKE evil.co ${'长'.repeat(40)}` }));
    assert.equal(f.bodies('push')[0].body, `FAKE evil co ${'长'.repeat(17)} · TNG`);
  });

  test(`${label}：说一声的第 3 则多一句「先不说了」，第 4 则 Telegram、App 都不发；一定要说的那两种不算次数`, async () => {
    const at = (n) => ({ svc_auto_event: () => jsonRes(200, n) });
    const cases = [
      [{ kind: 'notice', rmMinor: 1640 }, '有付款的话，点这里记一下。再有看不懂的，我先不说了'],
      [{ kind: 'notice', rmMinor: null, msg: 'applepay_unclear' }, '有付款的话，点这里记一下。再有看不懂的，我先不说了'],
      [{ kind: 'notice', rmMinor: 1640, msg: 'applepay_refund' }, 'Apple Pay 退款 RM 16.40，要的话点这里记一下。再有这类的，我先不说了'],
      [{ kind: 'notice', rmMinor: 1640, msg: 'tng_acct' }, 'TNG RM 16.40，带账户号码。是付款的话，点这里记一下。再有这类的，我先不说了'],
    ];
    for (const [job, body] of cases) {
      const f3 = net(at(3));
      await bg(f3, job);
      assert.equal(f3.bodies('push')[0].body, body);
      const f4 = net(at(4));
      await bg(f4, job);
      assert.deepEqual(f4.names(), ['svc_auto_event']);
    }
    const f = net(at(9));
    await bg(f, { kind: 'notice', rmMinor: 1640, msg: 'tng_number' });
    assert.equal(f.bodies('push')[0].body, 'TNG RM 16.40，带账户或电话号码');
  });

  test(`${label}：Apple Pay 为什么问，从真的通知走到底：有拒绝的字、卡名那行怪、其他；Telegram 的字不变`, async () => {
    const cases = [
      [{ ti: 'FAKEBANK', st: 'FAKE MART', t: 'Declined MYR 43.15' }, 'declined'],
      [{ ti: 'SGD 10.00', st: 'FAKE MART', t: 'MYR 43.15' }, 'card'],
      [{ ti: '1234', st: 'FAKE MART', t: 'MYR 43.15' }, 'card'],
      [{ ti: 'FAKEBANK', t: 'MYR 43.15 FAKE MART' }, 'unsure'],
    ];
    for (const [body, reason] of cases) {
      const f = net();
      await run(f, { src: 'Wallet', ...body });
      assert.deepEqual(f.bodies('svc_auto_ask_save').map((b) => b.p_reason), [reason, reason]);
      const f0 = net();
      await run(f0, { src: 'Wallet', ...body }, { env: ENV_OBJ });
      assert.deepEqual(f.bodies('sendMessage'), f0.bodies('sendMessage'), reason);
      assert.ok(f0.bodies('sendMessage')[0].text.includes('有一则 Apple Pay 通知，看起来是付款'), reason);
    }
  });

  test(`${label}：汇款的对方像自己的户口 → 照旧先问，App 的原因写 self；Telegram 的字不变`, async () => {
    for (const [t, reason] of [['RM 16.40已成功汇款到 TNG eWallet。', 'self'], ['RM 16.40已成功汇款到您的账户。', 'self'], ['RM 16.40已成功汇款到 FAKE（来自 FAKE2）', 'ai'], [UNK, 'ai']]) {
      const ai = { svc_auto_begin: begin({ ai_ok: true }) };
      const f = net(ai);
      await run(f, t);
      assert.deepEqual(f.bodies('svc_auto_ask_save').map((b) => b.p_reason), [reason, reason], t);
      const f0 = net(ai);
      await run(f0, t, { env: ENV_OBJ });
      assert.deepEqual(f.bodies('sendMessage'), f0.bodies('sendMessage'), t);
      assert.equal(f0.bodies('sendMessage')[0].text, `今天有一则 TNG 通知，看起来是付款 RM 16.40${t === UNK ? '（FAKE KOPI）' : ''}，要记吗？`, t);
    }
  });

  test(`${label}：AI 说那笔汇款是收到钱 → 第一行写「收到」，原因照样写 self（用户 12-25：像自己的户口就写「看起来是转给你自己」）`, async () => {
    const f = net({ svc_auto_begin: begin({ ai_ok: true }), messages: () => jsonRes(200, { model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text',
      text: JSON.stringify({ is_payment: true, kind: 'income', currency: 'MYR', amount: '16.40', merchant: 'TNG eWallet', category_id: 'other_income', date: '' }) }] }) });
    await run(f, 'RM 16.40已成功汇款到 TNG eWallet。');
    assert.deepEqual([f.bodies('push')[0].title, f.bodies('push')[0].body, f.bodies('svc_auto_ask_save')[0].p_reason], ['收到 RM 16.40 要记吗？', 'TNG eWallet · TNG', 'self']);
  });

  test(`${label}：同一则通知送两次（重复）→ 不推、不问`, async () => {
    const f = net({ svc_auto_record: () => jsonRes(200, { status: 'dup' }) });
    await run(f, PAY);
    assert.deepEqual(f.names().filter((n) => ['push', 'svc_auto_ask_save', 'sendMessage'].includes(n)), []);
  });

  test(`${label}：逾时都有上限——资料库 2 秒、推送 5 秒`, async () => {
    const orig = AbortSignal.timeout;
    const ms = new Map();
    let last;
    AbortSignal.timeout = (n) => { last = n; return orig.call(AbortSignal, n); };
    try {
      const f = net();
      const g = (url, init) => { ms.set(String(url).includes('web.push') ? 'push' : String(url).split('/').pop(), last); return f(url, init); };
      await run(Object.assign(g, { names: f.names }), XFER);
    } finally { AbortSignal.timeout = orig; }
    assert.deepEqual(PUSHY.map((n) => ms.get(n)), [2000, 2000, 5000, 2000]);
  });

  // ======================= Telegram 封锁了 bot（403） =======================

  test(`${label}：Telegram 回 403：App 那边有一台收到 → 不停用自动记账、算有收到；都没收到、只选 Telegram、没有推送金钥、查不到选哪边 → 照旧停`, async () => {
    const no = () => jsonRes(403, { ok: false });
    const push = (codes) => (b, n) => new Response(null, { status: codes[n - 1] });
    const cases = [
      ['两个都要、一台收到', { r: { channel: 'both', subs: SUBS } }, [410, 201], 0, true], ['两个都要、都没收到', { r: { channel: 'both', subs: SUBS } }, [410, 500], 1, false],
      ['两个都要、没有手机', { r: { channel: 'both', subs: [] } }, [], 1, false], ['只选 App、都没收到 → 改发 Telegram', { r: { channel: 'app', subs: SUBS } }, [410, 410], 1, false],
      ['只选 Telegram', { r: { channel: 'telegram', subs: SUBS } }, [201, 201], 1, false], ['没有推送金钥', { push: false }, [], 1, false], ['查不到选哪边', { r: null }, [], 1, false],
    ];
    for (const [what, o, codes, stopped, ok] of cases) {
      for (const job of [recJob(), askJob()]) {
        const f = net({ sendMessage: no, push: push(codes) });
        const { logs } = await bg(f, job, o);
        assert.equal(f.bodies('sendMessage').length, 1, what);
        assert.deepEqual(f.bodies('svc_auto_tg_blocked'), stopped ? [{ p_user: UID }] : [], what);
        assert.deepEqual(f.bodies('svc_auto_notified').map((b) => b.p_ok), [ok], what);
        cleanLogs(logs, what);
      }
    }
  });

  test(`${label}：两个都要、推送很慢、Telegram 403 → 等推送的结果才决定停不停`, async () => {
    let done;
    const f = net({ sendMessage: () => jsonRes(403, { ok: false }), push: () => new Promise((r) => { done = () => r(new Response(null, { status: 201 })); }) });
    const p = bg(f, recJob(), { r: { channel: 'both', subs: [sub(1)] } });
    await until(() => done && f.bodies('sendMessage').length === 1, '两边都送出');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(f.bodies('svc_auto_tg_blocked').length, 0);
    done();
    await p;
    assert.equal(f.bodies('svc_auto_tg_blocked').length, 0);
    assert.deepEqual(f.bodies('svc_auto_notified').map((b) => b.p_ok), [true]);
  });

  test(`${label}：两分钟内同样的字来两次 → Telegram 和 App 都写「已经有一笔」，按钮是［是，记下来］那组；存好「为什么问」和那笔`, async () => {
    for (const [tx, line] of [[TX, '今天已经有一笔差不多的账：餐饮 RM 16.40（FAKE KOPI）。还要记这一笔吗？'], [null, '已经有一笔差不多的账。还要记这一笔吗？']]) {
      const f = net({ svc_auto_near: () => jsonRes(200, { near: true, tx }) });
      await run(f, PAY);
      const [m] = f.bodies('sendMessage');
      assert.equal(m.text, '今天 TNG 付款 RM 16.40（FAKE KOPI SDN BHD）。' + line);
      assert.equal(f.bodies('sendMessage').length, 1);
      assert.ok(JSON.stringify(m.reply_markup).includes(PID));
      assert.equal(f.bodies('push')[0].title, 'RM 16.40 要记吗？');
      assert.deepEqual([...new Set(f.bodies('svc_auto_ask_save').map((b) => `${b.p_ask} ${b.p_reason} ${b.p_similar}`))], [`add similar ${tx?.id ?? null}`]);
    }
  });
}
