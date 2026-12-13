// Task 6：auto-notify 同步部分（快捷指令送 TNG 通知／手动测试 → 认人、限流、比对、记账或先问 → 背景工作交给 background）
// 背景（AI、Telegram）是 Task 7；这里注入假的 background 收 job，只看交出去的 job 与 ctx。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadBoth, fakeFetch, jsonRes, envOf } from './helpers/edge-fn.js';
import { tngNormalize } from '../supabase/functions/_shared/tng-parse.ts';

// 全是假的测试资料（假店名、假人名、假 uuid、假 telegram id、假密钥）
const BASE = 'https://p.supabase.co';
const KEY = 'sb_secret_test';
const BOT = '1234567:FAKE-bot-token-for-tests-only_xx';
const AIKEY = 'sk-ant-fake-test-key';
const ENV_OBJ = {
  SUPABASE_URL: BASE, SUPABASE_SECRET_KEYS: `{"default":"${KEY}"}`, TELEGRAM_BOT_TOKEN: BOT, ANTHROPIC_API_KEY: AIKEY,
};
const ENV = envOf(ENV_OBJ);
const UID = '44444444-4444-4444-8444-444444444444';
const TG = 7000000123;
const AKEY = 'jza_' + 'FAKEfake'.repeat(4);
const TXID = '55555555-5555-4555-8555-555555555555';
const PID = '66666666-6666-4666-8666-666666666666';
const OLDID = '77777777-7777-4777-8777-777777777777';
const NOW = Date.UTC(2026, 11, 1, 4, 0, 0) / 1000;          // 2026-12-01 12:00:00 马来西亚
const AT = '2026-12-01T11:59:30+08:00';                      // = NOW − 30 秒
const AT_SEC = NOW - 30;
const SRC = 'TNG eWallet';

// 快捷指令测试回应（用户 2026-12-02 定稿，逐字）；Task 13 起回纯文字（body 就是这句话）
const MSG_KEY = '密钥不对。到 App 按「重新产生密钥」，再把新的贴进快捷指令。';
const MSG_LIMIT = '测试太多次了，一小时后再试。';
const MSG_NO_TG = '连上了，不过你还没连 Telegram。先到 App 连好，才会开始自动记。';
const MSG_PAUSED = '连上了，不过自动记账现在暂停中，到 App 按「继续」就好。';
const MSG_OK = '✅ 连上了。最后一步：打开自动化开关。';
const MSG_DOWN = '暂时连不上，等一下再试。';
const MSG_METHOD = '只接受 POST';
const MSG_BAD = '看不懂这个请求';
const OK = { ok: true };

const PAY2 = '您已支付了RM16.40给 FAKE KOPI SDN BHD。';
const PAY3 = '您已经支付了 RM52.35 至 FAKE MART CITY。';
const PAY1 = '您已支付了FAKESHOP RM60.42';
const XFER = 'AH FAKE已转账 RM 300.00 给您。';
const OTP = '您的验证码是 123456，请勿告诉他人';
const DROP = 'Top Up RM50.00 berjaya';
const UNK_NONE = 'CHECKPOINT FAKE 欢迎光临';                 // 没 RM、没付款字眼
const UNK_MONEY = 'You paid RM16.40 to FAKE KOPI';          // 有 RM＋付款字眼
const UNK_RM_ONLY = 'FAKE 商店 欢迎光临 RM5';                 // 有 RM、没付款字眼
const AD_PAYLIKE = '用 TNG 支付满 RM50 送 FAKE 礼物';            // 像付款的广告（Task 3 交接）→ unknown、moneyish
const REMIT = 'RM 26.00已成功汇款到 FAKE PERSON。';                // 汇款（2026-12-02）→ 付款
// TNG「付款」页扫码（2026-12-13 第一批 Task 1）→ 付款；句型照截图，店名、编号是假的
const QR = 'FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001';

// TNG 付款一律记进这个分类（2026-12-02 方案 r2）。名字用户 2026-12-03 定「TNG 自动」（Q6）；
// 要换名字 → 只改这里与 index.ts 的 AN_CAT_NAME
const CAT_ID = 'auto_tng';
const CAT_NAME = 'TNG 自动';
const CAT_ICON = 'phone';
// svc_auto_category 的回传（已经建好、没删）
const AUTO_CAT = { id: CAT_ID, name: CAT_NAME, kind: 'expense', sort: 6, deleted: false, created: false };
const AUTO_BOTCAT = { id: CAT_ID, kind: 'expense', name: CAT_NAME, sort: 6 };

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const hashOf = (t, atSec) => sha256(`${atSec ?? ''}\n${tngNormalize(t)}`);

const BEGIN = { user: UID, tg: TG, paused: null, limited: false, warn: false, keep_samples: false, ai_ok: false };
const txOf = (b) => ({
  id: TXID, kind: b.p_kind, amount_minor: b.p_amount_minor, category_id: b.p_category_id,
  occurred_on: b.p_occurred_on, note: b.p_note, deleted: false,
});
const pendOf = (b) => ({
  id: PID, kind: b.p_kind, amount_minor: b.p_amount_minor, category_id: b.p_category_id, occurred_on: b.p_occurred_on, note: b.p_note,
});
const OLD_TX = { id: OLDID, kind: 'expense', amount_minor: 1640, category_id: 'food', occurred_on: '2026-12-01', note: '手动', deleted: false };
const recorded = (u, i, b) => jsonRes(200, { status: 'recorded', tx: txOf(b), event_id: 41 });
const asked = (reason, similar = null) => (u, i, b) =>
  jsonRes(200, { status: 'asked', reason, pending: pendOf(b), similar, event_id: 42 });

function routes({
  begin = () => jsonRes(200, BEGIN),
  cats = () => jsonRes(200, []),
  kws = () => jsonRes(200, []),
  cat = () => jsonRes(200, AUTO_CAT),
  record = recorded,
  claim = () => jsonRes(200, { status: 'new' }),
  event = () => jsonRes(200, 1),
  sample = () => jsonRes(200, true),
} = {}) {
  return fakeFetch([
    ['/rpc/svc_auto_begin', begin],
    ['/rpc/svc_bot_categories', cats],
    ['/rpc/svc_bot_keywords', kws],   // 留着：测「付款根本不读关键词」要用
    ['/rpc/svc_auto_category', cat],
    ['/rpc/svc_auto_record', record],
    ['/rpc/svc_auto_claim', claim],
    ['/rpc/svc_auto_event', event],
    ['/rpc/svc_auto_sample', sample],
  ]);
}
const beginWith = (o) => () => jsonRes(200, { ...BEGIN, ...o });
// 交给背景的工作只带这几项（r3 方案 9：「已记」不再带通知原文 text、关键词 keyword、AI 猜分类的 aiFrom）
const keysOf = (job) => Object.keys(job).sort();
const REC_KEYS = ['eventId', 'kind', 'merchant', 'tg', 'tx', 'user'];
const ASK_KEYS = ['eventId', 'kind', 'pending', 'reason', 'similar', 'tg', 'user', 'who'];

const note = (t, extra = {}) => ({ v: 1, k: AKEY, src: SRC, t, at: AT, ...extra });
const TEST_BODY = { v: 1, k: AKEY, test: true };

async function quiet(fn) {
  const logs = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.map(String).join(' '));
  try { return { r: await fn(), logs }; } finally { Object.assign(console, orig); }
}

// 记下每次 AbortSignal.timeout 的毫秒数（每个 fetch 前刚好建一个，所以和 f.calls 一一对应）
async function withTimeouts(fn) {
  const orig = AbortSignal.timeout;
  const seen = [];
  AbortSignal.timeout = (ms) => { seen.push(ms); return orig.call(AbortSignal, ms); };
  try { await fn(); } finally { AbortSignal.timeout = orig; }
  return seen;
}

// 日志不能有：原文、商家、名字、密钥（明文与 hash）、secret key、bot token、AI key、user id、telegram id
function assertCleanLogs(logs, what, extra = []) {
  const all = logs.join('\n');
  for (const s of [AKEY, KEY, BOT, AIKEY, UID, String(TG), 'FAKE', '支付', '转账', '验证码', ...extra]) {
    assert.ok(!all.includes(s), `${what}：日志不能含 ${String(s).slice(0, 12)}…`);
  }
  assert.ok(!/jza_/.test(all), `${what}：日志不能含密钥`);
  assert.ok(!/[0-9a-f]{64}/.test(all), `${what}：日志不能含 64 位 hex`);
}

// 读原始码的形状测试用
const SRC_CODE = readFileSync(new URL('../supabase/functions/auto-notify/index.ts', import.meta.url), 'utf8');
const count1 = (s, needle) => s.split(needle).length - 1;

test('原始码：顶层名字一律 an／An／AN_ 开头（handleAutoNotify 除外），免得打包后和 _shared 撞名', () => {
  const re = /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm;
  const names = [...SRC_CODE.matchAll(re)].map((m) => m[1]);
  assert.ok(names.length >= 8, '应该抓到几个顶层名字：' + names.join(','));
  for (const n of ['handleAutoNotify', 'anBackground', 'AnDeps', 'AnJob', 'AnCtx']) assert.ok(names.includes(n), n);
  const bad = names.filter((n) => n !== 'handleAutoNotify' && !/^(an|An|AN_)/.test(n));
  assert.deepEqual(bad, []);
});

test('原始码：含 _shared 的每一行都是单行 import（打包规则）', () => {
  const lines = SRC_CODE.split('\n').filter((l) => l.includes('_shared'));
  assert.ok(lines.length >= 6, '至少 import http、auto-util、tng-parse、bot-categories、bot-extract、ai-extract');
  for (const l of lines) assert.match(l, /^import\s+\{[^}]*\}\s+from\s+'\.\.\/_shared\/[\w.-]+\.ts';$/, l);
});

test('原始码：TNG 分类常数逐字（id auto_tng、名字、图示 phone）', () => {
  assert.match(SRC_CODE, /^const AN_CAT_ID = 'auto_tng';/m);
  assert.equal(count1(SRC_CODE, `\nconst AN_CAT_NAME = '${CAT_NAME}';`), 1);   // CAT_NAME 在档头（§6 Q6 换名字只改那一行）
  assert.match(SRC_CODE, /^const AN_CAT_ICON = 'phone';/m);
});

test('原始码：付款不再套关键词——没有 anKeywords、没有 bot-keywords 的 import、没有 botParseKeywords／botApplyKeyword', () => {
  assert.doesNotMatch(SRC_CODE, /\banKeywords\b/);
  assert.doesNotMatch(SRC_CODE, /_shared\/bot-keywords\.ts/);
  assert.doesNotMatch(SRC_CODE, /\bbotParseKeywords\b|\bbotApplyKeyword\b/);
  assert.doesNotMatch(SRC_CODE, /svc_bot_keywords/);
  // 对照：同一份原始码里别的 import 照旧找得到（确认读的档没错、doesNotMatch 不是空过）
  assert.match(SRC_CODE, /^import \{[^}]*botFallbackCategory[^}]*\} from '\.\.\/_shared\/bot-extract\.ts';$/m);
});

test('原始码：背景不再叫 AI 猜分类（r3 方案 9）——没有 aiFrom、anGuessCategory、svc_auto_set_ai_category（服务器函数先留着）', () => {
  assert.doesNotMatch(SRC_CODE, /\baiFrom\b/);
  assert.doesNotMatch(SRC_CODE, /\banGuessCategory\b/);
  assert.doesNotMatch(SRC_CODE, /svc_auto_set_ai_category/);
  // 对照：背景照旧会叫 AI 认句子（确认读的档没错、doesNotMatch 不是空过）
  assert.match(SRC_CODE, /^async function anRecognize\(/m);
  assert.match(SRC_CODE, /'svc_auto_ai_reserve'/);
});

test('原始码：常数 大额 100000 仙、t 上限 500 字、body 上限 2048 bytes、去重 172800／30 秒', () => {
  assert.match(SRC_CODE, /^const AN_BIG_MINOR = 100000;/m);
  assert.match(SRC_CODE, /^const AN_TEXT_MAX = 500;/m);
  assert.match(SRC_CODE, /^const AN_BODY_MAX = 2048;/m);
  assert.match(SRC_CODE, /^const AN_WINDOW_AT = 172800;/m);
  assert.match(SRC_CODE, /^const AN_WINDOW_NO_AT = 30;/m);
});

for (const [label, mod] of await loadBoth('auto-notify')) {
  // 送一个请求；background 收 job（不真的做背景工作），waitUntil 收 promise（跑完再看）
  const run = async (body, f, { env = ENV, method = 'POST', ctype = 'application/json', raw, nowSec = () => NOW, extra = {} } = {}) => {
    const jobs = [];
    const waits = [];
    const deps = {
      env, fetch: f, nowSec,
      waitUntil: (p) => waits.push(p),
      background: async (job, ctx) => { jobs.push({ job, ctx }); },
      ...extra,
    };
    const hasBody = method !== 'GET' && method !== 'HEAD';
    const request = new Request(`${BASE}/functions/v1/auto-notify`, {
      method,
      headers: ctype ? { 'Content-Type': ctype } : {},
      body: hasBody ? (raw ?? JSON.stringify(body)) : undefined,
    });
    const { r: res, logs } = await quiet(async () => {
      const out = await mod.handleAutoNotify(request, deps);
      await Promise.all(waits);
      return out;
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 没有内容 */ }
    return { res, status: res.status, body: json, text, logs, jobs, waits };
  };
  const rpcCalls = (f) => f.callsTo('/rest/v1/');
  const bodiesOf = (f, name) => f.callsTo(`/rpc/${name}`).map((c) => c.body);
  const eventKinds = (f) => bodiesOf(f, 'svc_auto_event').map((b) => b.p_kind);
  const assertOk = (r, what) => {
    assert.equal(r.status, 200, what);
    assert.equal(r.text, '{"ok":true}', what);
    assert.equal(r.res.headers.get('Content-Type'), 'application/json', what);   // 通知回应照旧 JSON
    assert.equal(r.res.headers.get('Cache-Control'), 'no-store', what);
  };
  // 讯息回应（Task 13）：纯文字，body 就是那句话本身（逐字）、不是 JSON；照旧 no-store
  const assertMsg = (r, msg, what = msg) => {
    assert.equal(r.res.headers.get('Content-Type'), 'text/plain; charset=utf-8', what);
    assert.equal(r.text, msg, what);
    assert.ok(!r.text.startsWith('{'), what);
    assert.equal(r.body, null, what);   // 不能被当 JSON 解析
    assert.equal(r.res.headers.get('Cache-Control'), 'no-store', what);
  };

  // ======================= 入口检查（不查资料库） =======================

  test(`${label}：不是 POST → 405，没叫任何服务器`, async () => {
    for (const method of ['GET', 'PUT', 'OPTIONS', 'DELETE']) {
      const f = routes();
      const r = await run(TEST_BODY, f, { method });
      assert.equal(r.status, 405, method);
      assertMsg(r, MSG_METHOD);
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：Content-Type 不是 application/json → 400，没叫任何服务器；带 charset 可以`, async () => {
    for (const ctype of ['text/plain', null, 'application/jsonx', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
      const f = routes();
      const r = await run(TEST_BODY, f, { ctype });
      assert.equal(r.status, 400, String(ctype));
      assertMsg(r, MSG_BAD);
      assert.equal(f.calls.length, 0, String(ctype));
    }
    for (const ctype of ['application/json; charset=utf-8', 'Application/JSON']) {
      const r = await run(TEST_BODY, routes(), { ctype });
      assert.equal(r.status, 200, ctype);
      assertMsg(r, MSG_OK);
    }
  });

  test(`${label}：内容不是 JSON 物件 → 400，没叫任何服务器`, async () => {
    for (const raw of ['not json', '', '[1]', 'null', '"x"', '1', '{"v":1,', '\uDC00']) {
      const f = routes();
      const r = await run(null, f, { raw });
      assert.equal(r.status, 400, JSON.stringify(raw));
      assertMsg(r, MSG_BAD);
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：body 不是合法 UTF-8（字串里一个 0xFF byte）→ 400，没叫任何服务器`, async () => {
    const head = Buffer.from(`{"v":1,"k":"${AKEY}","test":true,"pad":"a`);
    const tail = Buffer.from('b"}');
    // 对照组：没有 0xFF 就是合格的测试请求
    const ok = await run(null, routes(), { raw: new Uint8Array(Buffer.concat([head, tail])) });
    assertMsg(ok, MSG_OK);
    for (const bad of [[0xff], [0xc3], [0xed, 0xa0, 0x80]]) {   // 0xFF、截断的两字节字、编码过的代理字元
      const f = routes();
      const r = await run(null, f, { raw: new Uint8Array(Buffer.concat([head, Buffer.from(bad), tail])) });
      assert.equal(r.status, 400, bad.join());
      assertMsg(r, MSG_BAD);
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：body 2049 bytes → 400、没叫服务器；刚好 2048 bytes 照常处理`, async () => {
    const sized = (n) => {
      const empty = JSON.stringify({ ...TEST_BODY, pad: '' });
      const s = JSON.stringify({ ...TEST_BODY, pad: 'x'.repeat(n - Buffer.byteLength(empty)) });
      assert.equal(Buffer.byteLength(s), n);
      return s;
    };
    const f1 = routes();
    const big = await run(null, f1, { raw: sized(2049) });
    assert.equal(big.status, 400);
    assert.equal(f1.calls.length, 0);
    const f2 = routes();
    const huge = await run(null, f2, { raw: sized(100000) });
    assert.equal(huge.status, 400);
    assert.equal(f2.calls.length, 0);
    const f3 = routes();
    const fit = await run(null, f3, { raw: sized(2048) });
    assert.equal(fit.status, 200);
    assertMsg(fit, MSG_OK);
    assert.equal(f3.callsTo('/rpc/svc_auto_begin').length, 1);
    // 中文字（每字 3 bytes）也照 bytes 算，不照字数
    const zh = JSON.stringify({ ...TEST_BODY, pad: '甲'.repeat(700) });
    assert.ok(Buffer.byteLength(zh) > 2048 && zh.length < 2048);
    const f4 = routes();
    assert.equal((await run(null, f4, { raw: zh })).status, 400);
    assert.equal(f4.calls.length, 0);
  });

  test(`${label}：v 不是 1 → 400，没叫任何服务器`, async () => {
    for (const v of [2, '1', 0, null, undefined, 1.5, true]) {
      for (const base of [TEST_BODY, note(PAY2)]) {
        const f = routes();
        const r = await run({ ...base, v }, f);
        assert.equal(r.status, 400, `v=${JSON.stringify(v)}`);
        assertMsg(r, MSG_BAD);
        assert.equal(f.calls.length, 0);
      }
    }
  });

  test(`${label}：通知的 t 不是字串 → 400，没叫任何服务器（测试不看 t）`, async () => {
    for (const t of [5, null, undefined, { a: 1 }, ['x'], true]) {
      const f = routes();
      const r = await run(note(t), f);
      assert.equal(r.status, 400, String(JSON.stringify(t)));
      assertMsg(r, MSG_BAD);
      assert.equal(f.calls.length, 0);
    }
    const r = await run({ ...TEST_BODY, t: 5 }, routes());
    assertMsg(r, MSG_OK);
  });

  test(`${label}：test 不是 boolean → 400；test false 当通知`, async () => {
    for (const t of ['true', 1, 'yes', null]) {
      for (const base of [TEST_BODY, note(PAY2)]) {   // 带了合格的 t 也一样（不能退回当通知）
        const f = routes();
        const r = await run({ ...base, test: t }, f);
        assert.equal(r.status, 400, String(JSON.stringify(t)));
        assertMsg(r, MSG_BAD);
        assert.equal(f.calls.length, 0);
      }
    }
    const f = routes();
    const r = await run(note(PAY2, { test: false }), f);
    assertOk(r, 'test false');
    assert.equal(bodiesOf(f, 'svc_auto_begin')[0].p_test, false);
  });

  test(`${label}：密钥不是字串、格式不对 → 401 固定句子，没叫任何服务器（测试与通知都一样）`, async () => {
    const bad = [undefined, null, 5, ['x'], { k: 1 }, '', 'jza_short', AKEY + 'x', AKEY.slice(0, -1) + '=', ' ' + AKEY, AKEY + '\n',
      'jzb_' + AKEY.slice(4), AKEY.toUpperCase()];
    for (const k of bad) {
      for (const base of [TEST_BODY, note(PAY2)]) {
        const f = routes();
        const r = await run({ ...base, k }, f);
        assert.equal(r.status, 401, String(JSON.stringify(k)));
        assertMsg(r, MSG_KEY);
        assert.equal(f.calls.length, 0, String(JSON.stringify(k)));
        assertCleanLogs(r.logs, '坏密钥');
      }
    }
  });

  test(`${label}：begin 查不到钥匙（null）→ 401 固定句子；begin 送的是密钥 sha256、不送明文`, async () => {
    for (const base of [TEST_BODY, note(PAY2)]) {
      const f = routes({ begin: () => jsonRes(200, null) });
      const r = await run(base, f);
      assert.equal(r.status, 401);
      assertMsg(r, MSG_KEY);
      assert.equal(rpcCalls(f).length, 1, '只叫 begin');
      const b = bodiesOf(f, 'svc_auto_begin')[0];
      assert.deepEqual(b, { p_key_hash: sha256(AKEY), p_test: base === TEST_BODY, p_src: 'tng' });
      assert.match(b.p_key_hash, /^[0-9a-f]{64}$/);
      assertCleanLogs(r.logs, 'begin null');
    }
  });

  test(`${label}：送出去的每个 rpc 只带 secret key，body 不含明文密钥`, async () => {
    const f = routes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
    await run(note(PAY2), f);
    assert.ok(rpcCalls(f).length >= 5);
    for (const c of f.calls) {
      assert.ok(c.url.startsWith(`${BASE}/rest/v1/rpc/`), c.url);
      assert.equal(c.init.headers.apikey, KEY);
      assert.ok(!JSON.stringify(c.body).includes(AKEY), c.url);
    }
  });

  test(`${label}：缺 SUPABASE_URL／secret key → 测试 503 固定句子、通知 200 {ok:true}；都没叫服务器`, async () => {
    for (const env of [envOf({ ...ENV_OBJ, SUPABASE_URL: undefined }), envOf({ ...ENV_OBJ, SUPABASE_SECRET_KEYS: undefined })]) {
      const f1 = routes();
      const t = await run(TEST_BODY, f1, { env });
      assert.equal(t.status, 503);
      assertMsg(t, MSG_DOWN);
      assert.equal(f1.calls.length, 0);
      const f2 = routes();
      assertOk(await run(note(PAY2), f2, { env }), '缺设定');
      assert.equal(f2.calls.length, 0);
    }
  });

  test(`${label}：没有任何回应带 CORS 头（Access-Control-*）`, async () => {
    const outs = [
      await run(TEST_BODY, routes()),
      await run(note(PAY2), routes()),
      await run(TEST_BODY, routes(), { method: 'OPTIONS' }),
      await run(TEST_BODY, routes(), { ctype: 'text/plain' }),
      await run({ ...TEST_BODY, k: 'bad' }, routes()),
      await run(TEST_BODY, routes({ begin: beginWith({ limited: true }) })),
      await run(TEST_BODY, routes({ begin: () => jsonRes(500, {}) })),
    ];
    for (const [i, o] of outs.entries()) {
      const names = [...o.res.headers.keys()];
      assert.ok(names.length >= 1);
      assert.deepEqual(names.filter((n) => n.toLowerCase().startsWith('access-control-')), [], String(o.status));
      // 只有第 2 个（通知）是 JSON，其他都是讯息回应（纯文字）
      assert.equal(o.res.headers.get('Content-Type'), i === 1 ? 'application/json' : 'text/plain; charset=utf-8', String(o.status));
    }
  });

  test(`${label}：回应格式（Task 13）——讯息回应一律纯文字逐字（各状态码），通知回应照旧 JSON {"ok":true}`, async () => {
    const cases = [
      [await run(TEST_BODY, routes()), 200, MSG_OK],
      [await run(TEST_BODY, routes({ begin: beginWith({ tg: null }) })), 200, MSG_NO_TG],
      [await run(TEST_BODY, routes({ begin: beginWith({ paused: 'user' }) })), 200, MSG_PAUSED],
      [await run(TEST_BODY, routes({ begin: beginWith({ limited: true }) })), 429, MSG_LIMIT],
      [await run(TEST_BODY, routes({ begin: () => jsonRes(500, { code: '55P03' }) })), 503, MSG_DOWN],
      [await run({ ...TEST_BODY, k: 'bad' }, routes()), 401, MSG_KEY],
      [await run(TEST_BODY, routes({ begin: () => jsonRes(200, null) })), 401, MSG_KEY],
      [await run(TEST_BODY, routes(), { ctype: 'text/plain' }), 400, MSG_BAD],
      [await run(TEST_BODY, routes(), { method: 'GET' }), 405, MSG_METHOD],
    ];
    for (const [r, status, msg] of cases) {
      assert.equal(r.status, status, msg);
      assertMsg(r, msg);
    }
    assertOk(await run(note(PAY2), routes()), '通知');
    assertOk(await run(note(PAY2), routes({ begin: () => jsonRes(500, {}) })), '通知 begin 出错');
    // 通知带坏密钥 → 401 讯息（纯文字），不是 {ok:true}
    const bad = await run({ ...note(PAY2), k: 'bad' }, routes());
    assert.equal(bad.status, 401);
    assertMsg(bad, MSG_KEY);
  });

  // ======================= 测试（快捷指令手动按 ▶） =======================

  test(`${label}：测试三种句子逐字，各写一笔 event 'test'；不碰账本`, async () => {
    const cases = [
      [{ tg: null }, MSG_NO_TG],
      [{ tg: null, paused: 'user' }, MSG_NO_TG],
      [{ paused: 'user' }, MSG_PAUSED],
      [{ paused: 'tg_blocked' }, MSG_PAUSED],
      [{}, MSG_OK],
    ];
    for (const [o, msg] of cases) {
      const f = routes({ begin: beginWith(o) });
      const r = await run(TEST_BODY, f);
      assert.equal(r.status, 200, msg);
      assertMsg(r, msg);
      assert.deepEqual(bodiesOf(f, 'svc_auto_begin'), [{ p_key_hash: sha256(AKEY), p_test: true, p_src: 'tng' }]);
      assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'test', p_src_raw: null }]);
      for (const n of ['svc_auto_record', 'svc_auto_claim', 'svc_bot_categories', 'svc_bot_keywords', 'svc_auto_sample', 'svc_auto_category']) {
        assert.equal(f.callsTo(n).length, 0, n);
      }
      assert.equal(r.jobs.length, 0);
    }
  });

  test(`${label}：测试太多次 → 429 固定句子，不写 'test' event（begin 已写 limited）`, async () => {
    const f = routes({ begin: beginWith({ limited: true, paused: 'user' }) });
    const r = await run(TEST_BODY, f);
    assert.equal(r.status, 429);
    assertMsg(r, MSG_LIMIT);
    assert.equal(rpcCalls(f).length, 1);
    assert.equal(r.jobs.length, 0);
  });

  test(`${label}：测试时 begin 出错（55P03 锁超时、HTTP 500、连线错、空内容、格式不对）→ 503，绝不回「密钥不对」`, async () => {
    const cases = [
      () => jsonRes(500, { code: '55P03', message: 'FAKE lock' }),
      () => jsonRes(500, {}),
      () => { throw new TypeError('FAKE net'); },
      () => new Response('', { status: 200 }),
      () => jsonRes(200, 'garbage'),
      () => jsonRes(200, []),
      () => jsonRes(200, { ...BEGIN, user: 5 }),
      () => jsonRes(200, { ...BEGIN, tg: 'x' }),
      () => jsonRes(200, { ...BEGIN, tg: -1 }),
    ];
    for (const begin of cases) {
      const f = routes({ begin });
      const r = await run(TEST_BODY, f);
      assert.equal(r.status, 503);
      assertMsg(r, MSG_DOWN);
      assert.equal(rpcCalls(f).length, 1);
      assertCleanLogs(r.logs, 'begin 出错');
    }
  });

  test(`${label}：测试的 'test' event 写失败 → 照样回句子`, async () => {
    const r = await run(TEST_BODY, routes({ event: () => jsonRes(500, { code: '55P03' }) }));
    assert.equal(r.status, 200);
    assertMsg(r, MSG_OK);
  });

  // ======================= 通知：认人之后的闸门 =======================

  test(`${label}：通知超过次数 → 200 {ok:true}、不写 event、不记；warn 时交 limit_warn`, async () => {
    const f1 = routes({ begin: beginWith({ limited: true }) });
    const r1 = await run(note(PAY2), f1);
    assertOk(r1, 'limited');
    assert.equal(rpcCalls(f1).length, 1);
    assert.equal(f1.callsTo('svc_auto_category').length, 0, '超限不建分类');
    assert.equal(r1.jobs.length, 0);
    const f2 = routes({ begin: beginWith({ limited: true, warn: true }) });
    const r2 = await run(note(PAY2), f2);
    assertOk(r2, 'limited warn');
    assert.equal(rpcCalls(f2).length, 1);
    assert.equal(f2.callsTo('svc_auto_category').length, 0, '超限不建分类');
    assert.deepEqual(r2.jobs.map((j) => j.job), [{ kind: 'limit_warn', tg: TG }]);
    assert.equal(r2.waits.length, 1);
  });

  test(`${label}：通知暂停中 → event 'paused'；没连 Telegram → event 'no_tg'；都不记、不比对`, async () => {
    for (const [o, kind] of [[{ paused: 'user' }, 'paused'], [{ paused: 'tg_blocked' }, 'paused'], [{ tg: null }, 'no_tg']]) {
      const f = routes({ begin: beginWith({ ...o, keep_samples: true }) });
      const r = await run(note(PAY2), f);
      assertOk(r, kind);
      assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: kind, p_src_raw: null }]);
      assert.deepEqual(rpcCalls(f).map((c) => c.url.split('/rpc/')[1]), ['svc_auto_begin', 'svc_auto_event']);
      assert.equal(f.callsTo('svc_auto_category').length, 0, `${kind} 不建分类`);
      assert.equal(r.jobs.length, 0);
    }
  });

  test(`${label}：来源 'Wallet' → begin p_src null、event 'unsupported'（src_raw＝原字串）、不记不比对不交背景`, async () => {
    const f = routes();
    const r = await run(note(PAY2, { src: 'Wallet' }), f);
    assertOk(r, 'Wallet');
    assert.equal(bodiesOf(f, 'svc_auto_begin')[0].p_src, null);
    assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: null, p_kind: 'unsupported', p_src_raw: 'Wallet' }]);
    assert.deepEqual(rpcCalls(f).map((c) => c.url.split('/rpc/')[1]), ['svc_auto_begin', 'svc_auto_event']);
    assert.equal(f.callsTo('svc_auto_category').length, 0, '来源不认得不建分类');
    assert.equal(r.jobs.length, 0);
  });

  test(`${label}：来源原字串截 40 字`, async () => {
    const long = 'Fake Wallet App ' + '乙'.repeat(60);
    const f = routes();
    await run(note(PAY2, { src: long }), f);
    assert.equal(bodiesOf(f, 'svc_auto_event')[0].p_src_raw, [...long].slice(0, 40).join(''));
  });

  test(`${label}：来源不认得、试用期样本 → 存 result 'unsupported'（p_src null、src_raw 原字串）；像验证码的不存`, async () => {
    const f = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note(PAY2, { src: 'Wallet' }), f);
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample'), [{
      p_user: UID, p_src: null, p_text: PAY2, p_at: new Date(AT_SEC * 1000).toISOString(), p_result: 'unsupported', p_src_raw: 'Wallet',
    }]);
    const f2 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note(OTP, { src: 'Wallet' }), f2);
    assert.equal(f2.callsTo('svc_auto_sample').length, 0);
    assert.deepEqual(eventKinds(f2), ['unsupported']);
  });

  test(`${label}：来源空的／没带／只有空白／不是字串 → 照 TNG 走（begin p_src 'tng'、record p_src 'tng'），Edge 写的 event 带 src_raw ''`, async () => {
    for (const src of ['', undefined, '   ', 5]) {
      const f = routes({ begin: beginWith({ keep_samples: true }) });
      const r = await run(note(PAY2, { src }), f);
      assertOk(r, String(src));
      assert.equal(bodiesOf(f, 'svc_auto_begin')[0].p_src, 'tng');
      assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_src, 'tng');
      assert.equal(bodiesOf(f, 'svc_auto_sample')[0].p_src_raw, '');
      assert.equal(r.jobs.length, 1);
      const f2 = routes();
      await run(note(OTP, { src }), f2);
      assert.deepEqual(bodiesOf(f2, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'otp', p_src_raw: '' }]);
    }
    // 带了 TNG 来源 → src_raw null；「Touch 'n Go」也认
    for (const src of [SRC, "Touch 'n Go eWallet"]) {
      const f = routes();
      await run(note(OTP, { src }), f);
      assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'otp', p_src_raw: null }]);
    }
  });

  test(`${label}：t 是空字串或超过 500 字 → event 'unknown'、不 claim、不记、不存样本；刚好 500 字照常比对`, async () => {
    for (const t of ['', '甲'.repeat(501), 'a'.repeat(501)]) {
      const f = routes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
      const r = await run(note(t), f);
      assertOk(r, `t 长 ${t.length}`);
      assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'unknown', p_src_raw: null }]);
      assert.deepEqual(rpcCalls(f).map((c) => c.url.split('/rpc/')[1]), ['svc_auto_begin', 'svc_auto_event']);
      assert.equal(f.callsTo('svc_auto_category').length, 0, 't 不合格不建分类');
      assert.equal(r.jobs.length, 0);
    }
    const f = routes();
    const t500 = '甲'.repeat(500);
    await run(note(t500), f);
    assert.equal(f.callsTo('svc_auto_claim').length, 1);
    assert.equal(bodiesOf(f, 'svc_auto_claim')[0].p_hash, hashOf(t500, AT_SEC));
  });

  // ======================= 付款 =======================

  test(`${label}：付款四种格式（支付三种＋汇款）→ svc_auto_record 参数（auto、大额 100000、去重 172800、tng、支出、新分类 auto_tng、马来西亚当天）`, async () => {
    for (const [t, amount, merchant] of [[PAY2, 1640, 'FAKE KOPI SDN BHD'], [PAY3, 5235, 'FAKE MART CITY'], [PAY1, 6042, 'FAKESHOP'],
      [REMIT, 2600, 'FAKE PERSON']]) {
      const f = routes();
      const r = await run(note(t), f);
      assertOk(r, t);
      assert.deepEqual(bodiesOf(f, 'svc_auto_record'), [{
        p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: hashOf(t, AT_SEC), p_window_sec: 172800,
        p_mode: 'auto', p_kind: 'expense', p_amount_minor: amount, p_category_id: CAT_ID, p_occurred_on: '2026-12-01',
        p_note: merchant, p_big_minor: 100000,
      }]);
      assert.match(bodiesOf(f, 'svc_auto_record')[0].p_hash, /^[0-9a-f]{64}$/);
      assert.deepEqual(bodiesOf(f, 'svc_bot_categories'), [{ p_telegram_id: TG }]);
      assert.equal(f.callsTo('svc_bot_keywords').length, 0, '付款不读关键词');
      // 先拿新分类（参数逐字），才记账
      assert.deepEqual(bodiesOf(f, 'svc_auto_category'), [{ p_user: UID, p_id: CAT_ID, p_name: CAT_NAME, p_icon: CAT_ICON }]);
      const names = rpcCalls(f).map((c) => c.url.split('/rpc/')[1]);
      assert.ok(names.indexOf('svc_auto_category') >= 0 && names.indexOf('svc_auto_category') < names.indexOf('svc_auto_record'), names.join());
      assert.equal(f.callsTo('svc_auto_claim').length, 0);
      assert.equal(f.callsTo('svc_auto_event').length, 0, '已记的 event 由 record 写');
      assert.equal(r.jobs.length, 1);
      const { job } = r.jobs[0];
      assert.deepEqual(job, {
        kind: 'recorded', user: UID, tg: TG, eventId: 41,
        tx: { id: TXID, kind: 'expense', amount_minor: amount, category_id: CAT_ID, occurred_on: '2026-12-01', note: merchant, deleted: false },
        merchant,
      });
      assertCleanLogs(r.logs, t);
    }
  });

  test(`${label}：TNG「付款」页扫码（〈商家〉: RM… 已从您的 TNG eWallet 中扣除。商家参考编号 …）→ 照付款直接记（auto、支出、备注＝商家、auto_tng、tng），不 claim、交背景「已记」`, async () => {
    const f = routes();
    const r = await run(note(QR), f);
    assertOk(r, '扫码扣款');
    assert.deepEqual(bodiesOf(f, 'svc_auto_record'), [{
      p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: hashOf(QR, AT_SEC), p_window_sec: 172800,
      p_mode: 'auto', p_kind: 'expense', p_amount_minor: 2430, p_category_id: CAT_ID, p_occurred_on: '2026-12-01',
      p_note: 'FAKECHA', p_big_minor: 100000,
    }]);
    assert.equal(f.callsTo('svc_auto_claim').length, 0);
    assert.equal(f.callsTo('svc_auto_event').length, 0, '已记的 event 由 record 写');
    assert.equal(r.jobs.length, 1);
    const { job } = r.jobs[0];
    assert.deepEqual(keysOf(job), REC_KEYS);
    assert.equal(job.kind, 'recorded');
    assert.equal(job.merchant, 'FAKECHA');
    assert.equal(job.tx.note, 'FAKECHA');
    assertCleanLogs(r.logs, '扫码扣款', [QR, 'tdw', '扣除', '商家参考编号']);
  });

  test(`${label}：同意 AI 也照记 auto_tng（付款不叫 AI）；新分类回 deleted 而且「其他」也删掉 → 第一个支出分类（zz）；「已记」工作只带固定几项（没有原文、关键词）`, async () => {
    const f = routes({ begin: beginWith({ ai_ok: true }) });
    const r = await run(note(PAY2), f);
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, CAT_ID);
    assert.deepEqual(keysOf(r.jobs[0].job), REC_KEYS);
    // 用户删掉了新分类、也删掉了「其他」→ 第一个支出分类
    const f2 = routes({
      begin: beginWith({ ai_ok: true }),
      cat: () => jsonRes(200, { ...AUTO_CAT, deleted: true }),
      cats: () => jsonRes(200, [{ id: 'other', deleted: true }, { id: 'zz', kind: 'expense', name: '杂项', sort: -1 }]),
    });
    const r2 = await run(note(PAY2), f2);
    assert.deepEqual(keysOf(r2.jobs[0].job), REC_KEYS);
    assert.equal(bodiesOf(f2, 'svc_auto_record')[0].p_category_id, 'zz');
  });

  test(`${label}：有关键词对上商家也不套用（TNG 付款一律新分类）：分类 auto_tng、job 只带固定几项、没读关键词`, async () => {
    const f = routes({
      begin: beginWith({ ai_ok: true }),
      kws: () => jsonRes(200, [{ keyword: 'kopi', category_id: 'food' }, { keyword: 'mart', category_id: 'shopping' }]),
    });
    const r = await run(note(PAY2), f);
    assertOk(r, '关键词');
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, CAT_ID);
    const { job } = r.jobs[0];
    assert.deepEqual(keysOf(job), REC_KEYS);
    assert.equal(job.tx.category_id, CAT_ID);
    assert.equal(f.callsTo('svc_bot_keywords').length, 0);
  });

  test(`${label}：不读关键词（svc_bot_keywords 0 次）、分类 auto_tng（关键词写成通知的固定字句也一样）`, async () => {
    const f = routes({
      kws: () => jsonRes(200, [{ keyword: '支付', category_id: 'food' }, { keyword: '16.40', category_id: 'fun' }, { keyword: '您已', category_id: 'bills' }]),
    });
    const r = await run(note(PAY2), f);
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, CAT_ID);
    assert.equal('keyword' in r.jobs[0].job, false);
    assert.equal(f.callsTo('svc_bot_keywords').length, 0);
  });

  test(`${label}：关键词指到收入分类或已删除的分类也一样 → 一律 auto_tng`, async () => {
    const f = routes({
      cats: () => jsonRes(200, [{ id: 'gone_cat', deleted: true }]),
      kws: () => jsonRes(200, [{ keyword: 'kopi', category_id: 'salary' }, { keyword: 'fake', category_id: 'gone_cat' }]),
    });
    const r = await run(note(PAY2), f);
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, CAT_ID);
    assert.equal('keyword' in r.jobs[0].job, false);
  });

  test(`${label}：新分类回 deleted、分类里也没有「其他」→ 用第一个支出分类（Review Focus 4）`, async () => {
    const gone = () => jsonRes(200, { ...AUTO_CAT, deleted: true });
    const f = routes({
      cat: gone,
      cats: () => jsonRes(200, [{ id: 'other', deleted: true }, { id: 'zz', kind: 'expense', name: '杂项', sort: -1 }]),
    });
    await run(note(PAY2), f);
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, 'zz');
    const f2 = routes({ cat: gone, cats: () => jsonRes(200, [{ id: 'other', deleted: true }]) });
    await run(note(PAY2), f2);
    assert.equal(bodiesOf(f2, 'svc_auto_record')[0].p_category_id, 'food');
  });

  // ---------- 新分类（svc_auto_category）回什么 → 记哪个分类 ----------

  test(`${label}：新分类回 deleted（用户删了）→ 记「其他」、不记日志；ctx.cats 没有 auto_tng`, async () => {
    const f = routes({ cat: () => jsonRes(200, { ...AUTO_CAT, deleted: true }) });
    const r = await run(note(PAY2), f);
    assertOk(r, 'deleted');
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, 'other');
    assert.equal(r.jobs[0].job.tx.category_id, 'other');
    assert.equal(r.jobs[0].ctx.cats.some((c) => c.id === CAT_ID), false);
    assert.deepEqual(r.logs, []);
  });

  test(`${label}：新分类回传不能用（收支不是支出、不是物件、id 不对、名字空的／太长、sort 不是整数、deleted 不是 false）→ 记「其他」、日志只记「auto_category: 回传格式不对」`, async () => {
    const bad = [
      ['收入', { ...AUTO_CAT, kind: 'income' }],
      ['kind 没带', { ...AUTO_CAT, kind: undefined }],
      ['null', null],
      ['字串', 'auto_tng'],
      ['阵列', [AUTO_CAT]],
      ['id 不对', { ...AUTO_CAT, id: 'other' }],
      ['名字空的', { ...AUTO_CAT, name: '' }],
      ['名字只有空白', { ...AUTO_CAT, name: '   ' }],
      ['名字不是字串', { ...AUTO_CAT, name: 5 }],
      ['名字 31 字', { ...AUTO_CAT, name: '甲'.repeat(31) }],
      ['sort 小数', { ...AUTO_CAT, sort: 1.5 }],
      ['sort 字串', { ...AUTO_CAT, sort: '6' }],
      ['deleted 没带', { ...AUTO_CAT, deleted: undefined }],
    ];
    for (const [what, body] of bad) {
      const f = routes({ cat: () => jsonRes(200, body) });
      const r = await run(note(PAY2), f);
      assertOk(r, what);
      assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, 'other', what);
      assert.equal(r.jobs[0].ctx.cats.some((c) => c.id === CAT_ID), false, what);
      assert.deepEqual(r.logs, ['[auto-notify] auto_category: rpc svc_auto_category 失败：回传格式不对'], what);
    }
    // 对照：名字刚好 30 字、sort 很大 → 照样能用
    const f = routes({ cat: () => jsonRes(200, { ...AUTO_CAT, name: '乙'.repeat(30), sort: 1000000 }) });
    const r = await run(note(PAY2), f);
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, CAT_ID);
    assert.deepEqual(r.logs, []);
  });

  test(`${label}：新分类出错（HTTP 500、55P03、连线错、逾时、空内容）→ 记「其他」、照样交背景、不写 'error' event；日志只记步骤与 rpc 固定文字`, async () => {
    const timeout = () => { const e = new Error('FAKE 逾时'); e.name = 'TimeoutError'; throw e; };
    for (const cat of [() => jsonRes(500, {}), () => jsonRes(500, { code: '55P03' }), () => { throw new TypeError('FAKE KOPI net'); },
      timeout, () => new Response('', { status: 200 })]) {
      const f = routes({ cat });
      const r = await run(note(PAY2), f);
      assertOk(r, '新分类出错');
      assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, 'other');
      assert.equal(r.jobs.length, 1);
      assert.equal(r.jobs[0].job.tx.category_id, 'other');
      assert.equal(f.callsTo('svc_auto_event').length, 0);
      assert.equal(r.logs.length, 1, r.logs.join('\n'));
      assert.match(r.logs[0], /^\[auto-notify\] auto_category: rpc svc_auto_category 失败：/);
      assertCleanLogs(r.logs, '新分类出错');
    }
  });

  test(`${label}：读到的分类已经有 auto_tng（用户改过名）→ 记 auto_tng；ctx.cats 只有一个 auto_tng（不重复）`, async () => {
    const f = routes({
      cat: () => jsonRes(200, { ...AUTO_CAT, name: '假改过的名字', sort: 12 }),
      cats: () => jsonRes(200, [{ id: CAT_ID, kind: 'expense', name: '假改过的名字', sort: 12 }]),
    });
    const r = await run(note(PAY2), f);
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, CAT_ID);
    const mine = r.jobs[0].ctx.cats.filter((c) => c.id === CAT_ID);
    assert.deepEqual(mine, [{ id: CAT_ID, kind: 'expense', name: '假改过的名字', sort: 12 }]);
  });

  test(`${label}：新分类与读分类同时叫（不是一个回来了才叫另一个：最坏等 4 秒、不是 6 秒）`, async () => {
    // 两边都慢 20 毫秒；后叫的那一个被叫时，先叫的那一个还没回来 → 同时叫（谁先谁后都可以）
    let autoPending = false;
    let catsPending = false;
    let overlap = false;
    const f = routes({
      cat: async () => {
        if (catsPending) overlap = true;
        autoPending = true;
        await new Promise((resolve) => setTimeout(resolve, 20));
        autoPending = false;
        return jsonRes(200, AUTO_CAT);
      },
      cats: async () => {
        if (autoPending) overlap = true;
        catsPending = true;
        await new Promise((resolve) => setTimeout(resolve, 20));
        catsPending = false;
        return jsonRes(200, []);
      },
    });
    const r = await run(note(PAY2), f);
    assertOk(r, '同时叫');
    assert.equal(overlap, true, '新分类与读分类要同时叫，不能一个回来了才叫另一个');
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, CAT_ID);
  });

  test(`${label}：第一次建（读分类时还没有 auto_tng）→ 新分类补进 ctx.cats（名字、sort 用新函数回传的），讯息才写得出名字`, async () => {
    const f = routes({ cat: () => jsonRes(200, { ...AUTO_CAT, sort: 9, created: true }) });
    const r = await run(note(PAY2), f);
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, CAT_ID);
    assert.deepEqual(r.jobs[0].ctx.cats.filter((c) => c.id === CAT_ID), [{ ...AUTO_BOTCAT, sort: 9 }]);
    assert.ok(r.jobs[0].ctx.cats.some((c) => c.id === 'other'), '内建分类照旧在');
  });

  test(`${label}：at 不带秒、看不懂、太旧、没带 → p_window_sec 30、hash 不含时间、日期用现在`, async () => {
    for (const at of ['2026-12-01T11:59+08:00', '2026-12-01', 'yesterday', '2026-11-27T11:59:30+08:00', undefined, 1796097570]) {
      const f = routes();
      await run(note(PAY2, { at }), f);
      const b = bodiesOf(f, 'svc_auto_record')[0];
      assert.equal(b.p_window_sec, 30, String(at));
      assert.equal(b.p_hash, hashOf(PAY2, null), String(at));
      assert.equal(b.p_occurred_on, '2026-12-01');
    }
  });

  // 跨日：现在 2026-12-01 00:00:20（马来西亚），通知 2026-11-30 23:59:50（马来西亚）
  const XDAY_NOW = Date.UTC(2026, 10, 30, 16, 0, 20) / 1000;
  const XDAY_AT = '2026-11-30T23:59:50+08:00';

  test(`${label}：跨日：账的日期＝通知的马来西亚当天（11-30）；ctx.today＝现在的马来西亚当天（12-01）`, async () => {
    const f = routes();
    const r = await run(note(PAY2, { at: XDAY_AT }), f, { nowSec: () => XDAY_NOW });
    const b = bodiesOf(f, 'svc_auto_record')[0];
    assert.equal(b.p_occurred_on, '2026-11-30');
    assert.equal(b.p_window_sec, 172800);
    assert.equal(b.p_hash, hashOf(PAY2, XDAY_NOW - 30));
    assert.equal(r.jobs[0].ctx.today, '2026-12-01');
    // 转账（先问）也一样
    const f2 = routes({ record: asked('big') });
    const r2 = await run(note(XFER, { at: XDAY_AT }), f2, { nowSec: () => XDAY_NOW });
    assert.equal(bodiesOf(f2, 'svc_auto_record')[0].p_occurred_on, '2026-11-30');
    assert.equal(r2.jobs[0].ctx.today, '2026-12-01');
    // 没带 at → 账也用现在（12-01）
    const f3 = routes();
    const r3 = await run(note(PAY2, { at: undefined }), f3, { nowSec: () => XDAY_NOW });
    assert.equal(bodiesOf(f3, 'svc_auto_record')[0].p_occurred_on, '2026-12-01');
    assert.equal(r3.jobs[0].ctx.today, '2026-12-01');
  });

  test(`${label}：跨日：ai_unknown 的 occurredOn＝通知日期（11-30）；ctx.today＝现在（12-01）`, async () => {
    const r = await run(note(UNK_MONEY, { at: XDAY_AT }), routes({ begin: beginWith({ ai_ok: true }) }), { nowSec: () => XDAY_NOW });
    assert.equal(r.jobs[0].job.kind, 'ai_unknown');
    assert.equal(r.jobs[0].job.occurredOn, '2026-11-30');
    assert.equal(r.jobs[0].ctx.today, '2026-12-01');
    // 没带 at → 两个都是现在
    const r2 = await run(note(UNK_MONEY, { at: undefined }), routes({ begin: beginWith({ ai_ok: true }) }), { nowSec: () => XDAY_NOW });
    assert.equal(r2.jobs[0].job.occurredOn, '2026-12-01');
    assert.equal(r2.jobs[0].ctx.today, '2026-12-01');
    // notice 的 ctx.today 也是现在
    const r3 = await run(note(UNK_RM_ONLY, { at: XDAY_AT }), routes(), { nowSec: () => XDAY_NOW });
    assert.equal(r3.jobs[0].job.kind, 'notice');
    assert.equal(r3.jobs[0].ctx.today, '2026-12-01');
  });

  test(`${label}：同一 body 送两次、第二次 record 回 dup → 第二次没有 job、不写 event、不存样本（Review Focus 1）`, async () => {
    let n = 0;
    const f = routes({
      begin: beginWith({ keep_samples: true }),
      record: (u, i, b) => (++n === 1 ? recorded(u, i, b) : jsonRes(200, { status: 'dup' })),
    });
    const r1 = await run(note(PAY2), f);
    const r2 = await run(note(PAY2), f);
    assertOk(r1, '第一次');
    assertOk(r2, '第二次');
    assert.equal(r1.jobs.length, 1);
    assert.equal(r2.jobs.length, 0);
    const hs = bodiesOf(f, 'svc_auto_record').map((b) => b.p_hash);
    assert.equal(hs.length, 2);
    assert.equal(hs[0], hs[1]);
    assert.equal(f.callsTo('svc_auto_sample').length, 1, '只有第一次存样本');
    assert.equal(f.callsTo('svc_auto_event').length, 0);
  });

  test(`${label}：同店同金额、通知时间不同（各带到秒）→ hash 不同（不会被当重复）；空白写法不同 → hash 相同`, async () => {
    const f = routes();
    await run(note(PAY2), f);
    await run(note(PAY2, { at: '2026-12-01T11:58:00+08:00' }), f);
    await run(note('您已支付了RM16.40给  FAKE KOPI  SDN BHD。', { at: AT }), f);
    const hs = bodiesOf(f, 'svc_auto_record').map((b) => b.p_hash);
    assert.notEqual(hs[0], hs[1]);
    assert.equal(hs[0], hs[2]);
  });

  test(`${label}：record 先问（大额／相同金额）→ job asked 带 reason、pending、similar、who＝商家`, async () => {
    const f = routes({ record: asked('big') });
    const r = await run(note('您已支付了RM1,200.00给 FAKE PHONE SHOP。'), f);
    assertOk(r, 'big');
    assert.deepEqual(r.jobs.map((j) => j.job), [{
      kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'big',
      pending: { id: PID, kind: 'expense', amount_minor: 120000, category_id: CAT_ID, occurred_on: '2026-12-01', note: 'FAKE PHONE SHOP' },
      similar: null, who: 'FAKE PHONE SHOP',
    }]);
    const f2 = routes({ record: asked('similar', OLD_TX), begin: beginWith({ ai_ok: true }) });
    const r2 = await run(note(PAY2), f2);
    const j2 = r2.jobs[0].job;
    assert.equal(j2.reason, 'similar');
    assert.deepEqual(j2.similar, OLD_TX);
    assert.equal(j2.who, 'FAKE KOPI SDN BHD');
    assert.deepEqual(keysOf(j2), ASK_KEYS, '先问的工作只带固定几项（同意 AI 也一样）');
  });

  // r3 G ③（上一轮审核 Minor ③）：汇款跟支付一样会先问——大额、同金额；分类照样是 TNG 专用分类
  test(`${label}：汇款 RM 1,200 → asked big（record 参数与 pending 分类 auto_tng、who＝名字）；汇款同金额 → asked similar（带旧账）`, async () => {
    const t = 'RM 1,200.00已成功汇款到 FAKE PERSON。';
    const f = routes({ record: asked('big') });
    const r = await run(note(t), f);
    assertOk(r, 'big');
    assert.deepEqual(bodiesOf(f, 'svc_auto_record'), [{
      p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: hashOf(t, AT_SEC), p_window_sec: 172800,
      p_mode: 'auto', p_kind: 'expense', p_amount_minor: 120000, p_category_id: CAT_ID, p_occurred_on: '2026-12-01',
      p_note: 'FAKE PERSON', p_big_minor: 100000,
    }]);
    assert.deepEqual(bodiesOf(f, 'svc_auto_category'), [{ p_user: UID, p_id: CAT_ID, p_name: CAT_NAME, p_icon: CAT_ICON }]);
    assert.deepEqual(r.jobs.map((j) => j.job), [{
      kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'big',
      pending: { id: PID, kind: 'expense', amount_minor: 120000, category_id: CAT_ID, occurred_on: '2026-12-01', note: 'FAKE PERSON' },
      similar: null, who: 'FAKE PERSON',
    }]);
    const old = { ...OLD_TX, amount_minor: 2600 };
    const f2 = routes({ record: asked('similar', old), begin: beginWith({ ai_ok: true }) });
    const r2 = await run(note(REMIT), f2);
    assertOk(r2, 'similar');
    assert.deepEqual(bodiesOf(f2, 'svc_auto_record').map((b) => [b.p_mode, b.p_amount_minor, b.p_category_id]), [['auto', 2600, CAT_ID]]);
    assert.deepEqual(r2.jobs.map((j) => j.job), [{
      kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'similar',
      pending: { id: PID, kind: 'expense', amount_minor: 2600, category_id: CAT_ID, occurred_on: '2026-12-01', note: 'FAKE PERSON' },
      similar: old, who: 'FAKE PERSON',
    }]);
    assert.equal(f2.callsTo('svc_auto_claim').length, 0, '汇款是认得出的付款：不走认不出那条（同意 AI 也一样）');
  });

  test(`${label}：商家过 tngSafeNote（备注、job 的 merchant／who 都是）`, async () => {
    const t = '您已支付了RM5.00给 FAKE www.SHOP.example://x。';
    const f = routes();
    const r = await run(note(t), f);
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_note, 'FAKE SHOP.examplex');
    assert.equal(r.jobs[0].job.merchant, 'FAKE SHOP.examplex');
    const f2 = routes({ record: asked('big') });
    const r2 = await run(note(t), f2);
    assert.equal(r2.jobs[0].job.who, 'FAKE SHOP.examplex');
  });

  test(`${label}：record 回 gone → 照 why 写 event（no_tg／paused；no_key 不写），不交背景、不存样本`, async () => {
    // why 认不得（空的、没带、别的字）→ 'error'（不当 no_tg，免得状态页显示成没连 Telegram）
    for (const [why, kinds] of [['no_tg', ['no_tg']], ['paused', ['paused']], ['no_key', []], ['', ['error']], ['weird', ['error']],
      [undefined, ['error']], [5, ['error']]]) {
      const f = routes({ begin: beginWith({ keep_samples: true }), record: () => jsonRes(200, { status: 'gone', why }) });
      const r = await run(note(PAY2), f);
      assertOk(r, String(why));
      assert.deepEqual(eventKinds(f), kinds, String(why));
      if (kinds.length) assert.deepEqual(bodiesOf(f, 'svc_auto_event')[0], { p_user: UID, p_src: 'tng', p_kind: kinds[0], p_src_raw: null });
      assert.equal(r.jobs.length, 0);
      assert.equal(f.callsTo('svc_auto_sample').length, 0);
    }
  });

  test(`${label}：record 出错（55P03、HTTP 500、连线错、空内容、格式不对）→ event 'error'、200 {ok:true}、不交背景`, async () => {
    const cases = [
      () => jsonRes(500, { code: '55P03', message: 'FAKE KOPI lock' }),
      () => jsonRes(500, {}),
      () => { throw new TypeError('FAKE KOPI 支付'); },
      () => new Response('', { status: 200 }),
      () => jsonRes(200, { status: 'recorded', tx: null, event_id: 1 }),
      () => jsonRes(200, { status: 'asked', reason: 'big', pending: null, event_id: 1 }),
      () => jsonRes(200, { status: 'recorded', tx: { id: TXID }, event_id: 'x' }),
      () => jsonRes(200, { status: 'weird' }),
      () => jsonRes(200, null),
    ];
    for (const record of cases) {
      const f = routes({ record, begin: beginWith({ keep_samples: true }) });
      const r = await run(note(PAY2), f);
      assertOk(r, 'record 出错');
      assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'error', p_src_raw: null }]);
      assert.equal(r.jobs.length, 0);
      assert.equal(f.callsTo('svc_auto_sample').length, 0);
      assertCleanLogs(r.logs, 'record 出错');
    }
    // 连 'error' event 都写不进去 → 还是 200
    const f = routes({ record: () => jsonRes(500, { code: '55P03' }), event: () => jsonRes(500, { code: '55P03' }) });
    assertOk(await run(note(PAY2), f), 'event 也失败');
  });

  test(`${label}：分类回 null（没连接）→ event 'no_tg'、不记；关键词回 null 也照记（付款根本不读关键词）`, async () => {
    const f = routes({ cats: () => jsonRes(200, null) });
    const r = await run(note(PAY2), f);
    assertOk(r, 'null');
    assert.deepEqual(eventKinds(f), ['no_tg']);
    assert.equal(f.callsTo('svc_auto_record').length, 0);
    assert.equal(f.callsTo('svc_auto_category').length, 1, '新分类与读分类同时叫（可能留下空分类，无害）');
    assert.equal(r.jobs.length, 0);
    const f2 = routes({ kws: () => jsonRes(200, null) });
    const r2 = await run(note(PAY2), f2);
    assertOk(r2, '关键词 null');
    assert.deepEqual(eventKinds(f2), []);
    assert.equal(bodiesOf(f2, 'svc_auto_record')[0].p_category_id, CAT_ID);
    assert.equal(f2.callsTo('svc_bot_keywords').length, 0);
    assert.equal(r2.jobs.length, 1);
  });

  test(`${label}：读不到分类、新分类拿到了 → 照记 auto_tng、ctx.cats 有它（名字、sort 来自新函数回传）、不叫 AI；日志记 categories`, async () => {
    const f = routes({
      begin: beginWith({ ai_ok: true }),
      cats: () => jsonRes(500, { code: 'XX000' }),
      cat: () => jsonRes(200, { ...AUTO_CAT, name: '假改过的名字', sort: 12 }),
      kws: () => jsonRes(200, [{ keyword: 'kopi', category_id: 'food' }]),
    });
    const r = await run(note(PAY2), f);
    assertOk(r, '读不到分类');
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, CAT_ID);
    const { job, ctx } = r.jobs[0];
    assert.equal(job.kind, 'recorded');
    assert.deepEqual(keysOf(job), REC_KEYS);
    assert.deepEqual(ctx.cats, [{ id: CAT_ID, kind: 'expense', name: '假改过的名字', sort: 12 }]);
    assert.ok(r.logs.some((l) => l.includes('categories')), r.logs.join('\n'));
    assert.ok(!r.logs.some((l) => l.includes('keywords')));
    assertCleanLogs(r.logs, '读不到分类');
  });

  test(`${label}：读不到分类＋新分类也失败（U-2）→ 照记、分类用 'other'、ctx.cats 是空的（背景讯息照内建写「其他」）；日志记 categories 与 auto_category`, async () => {
    const f = routes({
      begin: beginWith({ ai_ok: true }),
      cats: () => jsonRes(500, { code: 'XX000' }),
      cat: () => jsonRes(500, { code: 'XX000' }),
    });
    const r = await run(note(PAY2), f);
    assertOk(r, '两个都失败');
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, 'other');
    const { job, ctx } = r.jobs[0];
    assert.equal(job.kind, 'recorded');
    assert.equal(job.tx.category_id, 'other');
    assert.deepEqual(keysOf(job), REC_KEYS);
    assert.deepEqual(ctx.cats, []);
    assert.ok(r.logs.some((l) => l.includes('categories')), r.logs.join('\n'));
    assert.ok(r.logs.some((l) => l.includes('auto_category')), r.logs.join('\n'));
    assertCleanLogs(r.logs, '两个都失败');
  });

  test(`${label}：关键词坏掉也不影响（付款不读关键词）→ 照记 auto_tng；日志没有 keywords`, async () => {
    const f = routes({
      begin: beginWith({ ai_ok: true }),
      cats: () => jsonRes(200, [{ id: 'other', deleted: true }, { id: 'zz', kind: 'expense', name: '杂项', sort: -1 }]),
      kws: () => { throw new TypeError('FAKE net'); },
    });
    const r = await run(note(PAY2), f);
    assertOk(r, '关键词坏掉');
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, CAT_ID);
    const { job, ctx } = r.jobs[0];
    assert.deepEqual(keysOf(job), REC_KEYS);
    assert.ok(ctx.cats.some((c) => c.id === 'zz'));
    assert.ok(ctx.cats.some((c) => c.id === CAT_ID));
    assert.equal(f.callsTo('svc_bot_keywords').length, 0);
    assert.deepEqual(r.logs, []);
  });

  test(`${label}：试用期样本 → record 之后存（原文、at、'pay'、src 原字串）；没 keep_samples 不存；存失败照样交背景`, async () => {
    const f = routes({ begin: beginWith({ keep_samples: true }) });
    const r = await run(note(PAY2), f);
    const names = rpcCalls(f).map((c) => c.url.split('/rpc/')[1]);
    assert.ok(names.indexOf('svc_auto_record') >= 0 && names.indexOf('svc_auto_sample') > names.indexOf('svc_auto_record'), names.join());
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample'), [{
      p_user: UID, p_src: 'tng', p_text: PAY2, p_at: new Date(AT_SEC * 1000).toISOString(), p_result: 'pay', p_src_raw: SRC,
    }]);
    assert.equal(r.jobs.length, 1);
    const f2 = routes();
    await run(note(PAY2), f2);
    assert.equal(f2.callsTo('svc_auto_sample').length, 0);
    const f3 = routes({ begin: beginWith({ keep_samples: true }), sample: () => jsonRes(500, { code: '55P03' }) });
    const r3 = await run(note(PAY2, { at: undefined }), f3);
    assertOk(r3, '样本失败');
    assert.equal(bodiesOf(f3, 'svc_auto_sample')[0].p_at, null);
    assert.equal(r3.jobs.length, 1);
  });

  test(`${label}：样本存原文（不正规化：不换行空格、全形字照留），只拿掉 NUL（Postgres 存不了）`, async () => {
    const t = '您已支付了ＲＭ16.40 给 FAKE\u0000 KOPI。';
    const f = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note(t), f);
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_note, 'FAKE KOPI');
    assert.equal(bodiesOf(f, 'svc_auto_sample')[0].p_text, '您已支付了ＲＭ16.40 给 FAKE KOPI。');
  });

  test(`${label}：样本拿掉落单的代理字元（\\ud800、\\udc00，Postgres 存不了）；成对的表情符号照留`, async () => {
    const t = '您已支付了RM16.40给 FAKE\ud800 KO\udc00PI 😀。';
    const f = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note(t), f);
    assert.equal(bodiesOf(f, 'svc_auto_sample')[0].p_text, '您已支付了RM16.40给 FAKE KOPI 😀。');
    // 反过来的一对（低在前、高在后）两个都是落单
    const f2 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note('FAKE \udc00\ud800 RM5'), f2);
    assert.equal(bodiesOf(f2, 'svc_auto_sample')[0].p_text, 'FAKE  RM5');
  });

  // ======================= 收到转账 =======================

  test(`${label}：转账 → record mode 'ask'、收入、其他收入、备注＝名字；job asked reason 'income'、who＝名字`, async () => {
    const f = routes({
      begin: beginWith({ ai_ok: true, keep_samples: true }),
      record: asked('big'),
      kws: () => jsonRes(200, [{ keyword: 'fake', category_id: 'bonus' }]),
    });
    const r = await run(note(XFER), f);
    assertOk(r, '转账');
    assert.deepEqual(bodiesOf(f, 'svc_auto_record'), [{
      p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: hashOf(XFER, AT_SEC), p_window_sec: 172800,
      p_mode: 'ask', p_kind: 'income', p_amount_minor: 30000, p_category_id: 'other_income', p_occurred_on: '2026-12-01',
      p_note: 'AH FAKE', p_big_minor: 100000,
    }]);
    assert.deepEqual(r.jobs.map((j) => j.job), [{
      kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'income',
      pending: { id: PID, kind: 'income', amount_minor: 30000, category_id: 'other_income', occurred_on: '2026-12-01', note: 'AH FAKE' },
      similar: null, who: 'AH FAKE',
    }]);
    assert.equal(bodiesOf(f, 'svc_auto_sample')[0].p_result, 'transfer_in');
    assert.equal(f.callsTo('svc_auto_category').length, 0, '收到转账不建 TNG 付款分类');
    assertCleanLogs(r.logs, '转账');
  });

  test(`${label}：转账、分类里没有「其他收入」→ 第一个收入分类；名字过 tngSafeNote`, async () => {
    const f = routes({ record: asked('big'), cats: () => jsonRes(200, [{ id: 'other_income', deleted: true }]) });
    await run(note('FAKE t.me/NAME已转账 RM 5 给您。'), f);
    const b = bodiesOf(f, 'svc_auto_record')[0];
    assert.equal(b.p_category_id, 'salary');
    assert.equal(b.p_note, 'FAKE NAME');
  });

  test(`${label}：转账读不到分类 → 照问、用 'other_income'`, async () => {
    const f = routes({ record: asked('big'), cats: () => jsonRes(503, {}) });
    const r = await run(note(XFER), f);
    assertOk(r, '转账读不到分类');
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_category_id, 'other_income');
    assert.equal(r.jobs[0].job.reason, 'income');
  });

  test(`${label}：转账 record 回 recorded（防御用，'ask' 不该直接记）→ 照「已记」交背景；工作只带固定几项（没有通知原文）`, async () => {
    const f = routes();
    const r = await run(note(XFER), f);
    assertOk(r, '转账防御');
    assert.equal(r.jobs.length, 1);
    const { job } = r.jobs[0];
    assert.equal(job.kind, 'recorded');
    assert.equal(job.merchant, 'AH FAKE');
    assert.equal(job.tx.category_id, 'other_income');
    assert.deepEqual(keysOf(job), REC_KEYS);
  });

  // ======================= 验证码、要丢的、认不出 =======================

  test(`${label}：像验证码的 → event 'otp'、不存样本、不 claim、不记、不交背景`, async () => {
    const f = routes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
    const r = await run(note(OTP), f);
    assertOk(r, 'otp');
    assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'otp', p_src_raw: null }]);
    assert.deepEqual(rpcCalls(f).map((c) => c.url.split('/rpc/')[1]), ['svc_auto_begin', 'svc_auto_event']);
    assert.equal(f.callsTo('svc_auto_category').length, 0, '验证码不建分类');
    assert.equal(r.jobs.length, 0);
    assertCleanLogs(r.logs, 'otp', ['123456']);
  });

  test(`${label}：有要丢的字眼 → event 'drop'、存样本（'drop'）、不 claim、不记、不交背景`, async () => {
    const f = routes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
    const r = await run(note(DROP), f);
    assertOk(r, 'drop');
    assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'drop', p_src_raw: null }]);
    assert.equal(bodiesOf(f, 'svc_auto_sample')[0].p_result, 'drop');
    assert.equal(f.callsTo('svc_auto_claim').length, 0);
    assert.equal(f.callsTo('svc_auto_record').length, 0);
    assert.equal(f.callsTo('svc_auto_category').length, 0, '丢掉的不建分类');
    assert.equal(r.jobs.length, 0);
  });

  test(`${label}：认不出、没 RM → 先 claim（hash、window）→ new → event 'unknown'、存样本（'unknown'）`, async () => {
    const f = routes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
    const r = await run(note(UNK_NONE), f);
    assertOk(r, 'unknown');
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: hashOf(UNK_NONE, AT_SEC), p_window_sec: 172800 }]);
    assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'unknown', p_src_raw: null }]);
    assert.equal(bodiesOf(f, 'svc_auto_sample')[0].p_result, 'unknown');
    assert.equal(f.callsTo('svc_auto_record').length, 0);
    assert.equal(f.callsTo('svc_auto_category').length, 0, '认不出不建分类');
    assert.equal(r.jobs.length, 0);
    // 没 at → window 30
    const f2 = routes();
    await run(note(UNK_NONE, { at: undefined }), f2);
    assert.deepEqual(bodiesOf(f2, 'svc_auto_claim')[0], { p_user: UID, p_telegram_id: TG, p_hash: hashOf(UNK_NONE, null), p_window_sec: 30 });
  });

  test(`${label}：认不出、有 RM＋付款字眼＋同意 AI → claim → 读分类 → job ai_unknown（text、rmMinor、hash、window、occurredOn）`, async () => {
    const f = routes({ begin: beginWith({ ai_ok: true }), cats: () => jsonRes(200, [{ id: 'zz', kind: 'expense', name: '杂项', sort: 9 }]) });
    const r = await run(note(UNK_MONEY), f);
    assertOk(r, 'ai_unknown');
    assert.deepEqual(r.jobs.map((j) => j.job), [{
      kind: 'ai_unknown', user: UID, tg: TG, text: tngNormalize(UNK_MONEY), rmMinor: 1640, hash: hashOf(UNK_MONEY, AT_SEC), window: 172800,
      occurredOn: '2026-12-01',
    }]);
    assert.ok(r.jobs[0].ctx.cats.some((c) => c.id === 'zz'));
    assert.equal(f.callsTo('svc_auto_claim').length, 1);
    assert.equal(f.callsTo('svc_auto_record').length, 0, '背景认出才 record');
    assert.equal(f.callsTo('svc_auto_event').length, 0);
    assert.equal(f.callsTo('svc_auto_category').length, 0, '认不出不建分类');
    const names = rpcCalls(f).map((c) => c.url.split('/rpc/')[1]);
    assert.ok(names.indexOf('svc_auto_claim') < names.indexOf('svc_bot_categories'), names.join());
    assertCleanLogs(r.logs, 'ai_unknown');
  });

  test(`${label}：认不出交 AI → 交给背景的分类清单是完整的（含 auto_tng、自建、内建）：AI 只看得到两个通用分类（背景隐私测试），这份只给背景挑后备分类、写讯息；同步段不建分类`, async () => {
    const f = routes({
      begin: beginWith({ ai_ok: true }),
      cats: () => jsonRes(200, [
        { id: CAT_ID, kind: 'expense', name: CAT_NAME, sort: 6, deleted: false },
        { id: 'zz', kind: 'expense', name: '杂项', sort: 9 },
        { id: 'side2', kind: 'income', name: '假收入', sort: 20 },
      ]),
    });
    const r = await run(note(UNK_MONEY), f);
    assert.equal(r.jobs[0].job.kind, 'ai_unknown');
    const ids = r.jobs[0].ctx.cats.map((c) => c.id);
    for (const id of [CAT_ID, 'zz', 'side2', 'other', 'food', 'other_income']) assert.ok(ids.includes(id), id);
    assert.equal(f.callsTo('svc_auto_category').length, 0, '认不出在同步段不建分类（AI 判成付款后才在背景建）');
  });

  test(`${label}：汇款句退回认不出（到账、到 eWallet…）→ 不直接记、不建分类；同意 AI 交 ai_unknown（一律先问），没同意交 notice`, async () => {
    for (const t of ['RM 26.00已成功汇款到账。', 'RM 26.00已成功汇款到 TNG eWallet。', 'RM 26.00已成功汇款到您的账户。']) {
      const f = routes({ begin: beginWith({ ai_ok: true }) });
      const r = await run(note(t), f);
      assertOk(r, t);
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['ai_unknown'], t);
      assert.equal(r.jobs[0].job.rmMinor, 2600, t);
      assert.equal(f.callsTo('svc_auto_record').length, 0, t);
      assert.equal(f.callsTo('svc_auto_category').length, 0, t);
      const f2 = routes();
      const r2 = await run(note(t), f2);
      assert.deepEqual(r2.jobs.map((j) => j.job), [{ kind: 'notice', user: UID, tg: TG, rmMinor: 2600 }], t);
      assert.equal(f2.callsTo('svc_auto_record').length, 0, t);
    }
  });

  test(`${label}：认不出、有 RM 但没同意 AI 或没付款字眼 → job notice；不写 event（背景写 notice）`, async () => {
    for (const [t, o, rm] of [[UNK_MONEY, {}, 1640], [UNK_RM_ONLY, { ai_ok: true }, 500], [UNK_RM_ONLY, {}, 500]]) {
      const f = routes({ begin: beginWith(o) });
      const r = await run(note(t), f);
      assertOk(r, t);
      assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'notice', user: UID, tg: TG, rmMinor: rm }]);
      assert.equal(f.callsTo('svc_auto_claim').length, 1);
      assert.equal(f.callsTo('svc_auto_event').length, 0);
      assert.equal(f.callsTo('svc_bot_categories').length, 0);
    }
  });

  test(`${label}：像付款的广告（支付＋RM）→ 同意 AI 走 ai_unknown、没同意走 notice（之后靠每人上限挡，Task 3 交接）`, async () => {
    const r1 = await run(note(AD_PAYLIKE), routes({ begin: beginWith({ ai_ok: true }) }));
    assert.equal(r1.jobs[0].job.kind, 'ai_unknown');
    assert.equal(r1.jobs[0].job.rmMinor, 5000);
    // 连送 5 则（时间不同）都交 notice：每天 3 则的上限在背景（Task 7）靠 svc_auto_event 回的数目挡
    const f = routes();
    const kinds = [];
    for (let i = 0; i < 5; i++) {
      const r = await run(note(AD_PAYLIKE, { at: `2026-12-01T11:5${i}:00+08:00` }), f);
      assertOk(r, `广告 ${i}`);
      kinds.push(...r.jobs.map((j) => j.job.kind));
    }
    assert.deepEqual(kinds, ['notice', 'notice', 'notice', 'notice', 'notice']);
  });

  test(`${label}：认不出读不到分类（U-2）→ 不叫 AI，改交 notice；分类 null → event 'no_tg'`, async () => {
    const f = routes({ begin: beginWith({ ai_ok: true }), cats: () => jsonRes(500, {}) });
    const r = await run(note(UNK_MONEY), f);
    assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'notice', user: UID, tg: TG, rmMinor: 1640 }]);
    assert.ok(r.logs.some((l) => l.includes('categories')));
    const f2 = routes({ begin: beginWith({ ai_ok: true }), cats: () => jsonRes(200, null) });
    const r2 = await run(note(UNK_MONEY), f2);
    assert.equal(r2.jobs.length, 0);
    assert.deepEqual(eventKinds(f2), ['no_tg']);
  });

  test(`${label}：认不出 claim 回 dup → 什么都不做（claim 已写 dup event）；同一 body 第二次没有 job`, async () => {
    let n = 0;
    const f = routes({
      begin: beginWith({ keep_samples: true, ai_ok: true }),
      claim: () => jsonRes(200, { status: ++n === 1 ? 'new' : 'dup' }),
    });
    const r1 = await run(note(UNK_MONEY), f);
    const r2 = await run(note(UNK_MONEY), f);
    assertOk(r2, 'dup');
    assert.equal(r1.jobs.length, 1);
    assert.equal(r2.jobs.length, 0);
    assert.equal(f.callsTo('svc_auto_sample').length, 1);
    assert.equal(f.callsTo('svc_auto_event').length, 0);
    assert.equal(f.callsTo('svc_bot_categories').length, 1);
  });

  // r3 G ④（上一轮审核 Minor ④）：认不出、claim 回 dup → 不建 TNG 专用分类（同意 AI、没同意都一样）
  test(`${label}：认不出 claim 回 dup → svc_auto_category 0 次、不记、不读分类、没有 job`, async () => {
    for (const o of [{ ai_ok: true }, {}]) {
      const f = routes({ begin: beginWith(o), claim: () => jsonRes(200, { status: 'dup' }) });
      const r = await run(note(UNK_MONEY), f);
      const what = JSON.stringify(o);
      assertOk(r, what);
      assert.equal(f.callsTo('svc_auto_claim').length, 1, what);
      assert.equal(f.callsTo('svc_auto_category').length, 0, what);
      assert.equal(f.callsTo('svc_auto_record').length, 0, what);
      assert.equal(f.callsTo('svc_bot_categories').length, 0, what);
      assert.equal(r.jobs.length, 0, what);
    }
  });

  test(`${label}：认不出 claim 回 gone → 照 why 写 event；claim 出错 → event 'error'；都不交背景`, async () => {
    for (const [claim, kinds] of [
      [() => jsonRes(200, { status: 'gone', why: 'no_tg' }), ['no_tg']],
      [() => jsonRes(200, { status: 'gone', why: 'paused' }), ['paused']],
      [() => jsonRes(200, { status: 'gone', why: 'no_key' }), []],
      [() => jsonRes(200, { status: 'gone', why: '' }), ['error']],
      [() => jsonRes(200, { status: 'gone' }), ['error']],
      [() => jsonRes(200, { status: 'gone', why: 'NO_TG' }), ['error']],
      [() => jsonRes(500, { code: '55P03' }), ['error']],
      [() => { throw new TypeError('FAKE'); }, ['error']],
      [() => jsonRes(200, { status: 'weird' }), ['error']],
      [() => new Response('', { status: 200 }), ['error']],
    ]) {
      const f = routes({ claim, begin: beginWith({ ai_ok: true, keep_samples: true }) });
      const r = await run(note(UNK_MONEY), f);
      assertOk(r, kinds.join());
      assert.deepEqual(eventKinds(f), kinds);
      assert.equal(r.jobs.length, 0);
      assert.equal(f.callsTo('svc_auto_sample').length, 0);
      assertCleanLogs(r.logs, 'claim');
    }
  });

  // ======================= 回应、日志、背景交接 =======================

  test(`${label}：所有通知路径一律 200 {ok:true}（不透露结果）；日志不含原文、密钥、商家、名字、id`, async () => {
    const scenarios = [
      [note(PAY2), {}],
      [note(PAY2), { begin: beginWith({ ai_ok: true, keep_samples: true }) }],
      [note(PAY2), { record: asked('big') }],
      [note(PAY2), { record: asked('similar', OLD_TX) }],
      [note(PAY2), { record: () => jsonRes(200, { status: 'dup' }) }],
      [note(PAY2), { record: () => jsonRes(200, { status: 'gone', why: 'no_tg' }) }],
      [note(PAY2), { record: () => jsonRes(500, { code: '55P03' }) }],
      [note(PAY2), { cats: () => jsonRes(500, {}) }],
      [note(PAY2), { kws: () => jsonRes(200, null) }],
      [note(PAY2), { cat: () => jsonRes(500, {}) }],
      [note(PAY2), { cat: () => jsonRes(200, { ...AUTO_CAT, kind: 'income' }) }],
      [note(REMIT), {}],
      [note(XFER), { record: asked('big') }],
      [note(OTP), {}],
      [note(DROP), { begin: beginWith({ keep_samples: true }) }],
      [note(UNK_NONE), {}],
      [note(UNK_MONEY), { begin: beginWith({ ai_ok: true }) }],
      [note(UNK_RM_ONLY), {}],
      [note(UNK_MONEY), { claim: () => jsonRes(200, { status: 'dup' }) }],
      [note(''), {}],
      [note(PAY2, { src: 'Wallet' }), {}],
      [note(PAY2), { begin: beginWith({ limited: true, warn: true }) }],
      [note(PAY2), { begin: beginWith({ paused: 'user' }) }],
      [note(PAY2), { begin: beginWith({ tg: null }) }],
      [note(PAY2), { begin: () => jsonRes(500, { code: '55P03' }) }],
      [note(PAY2), { begin: () => jsonRes(200, 'garbage') }],
      [note(PAY2), { event: () => jsonRes(500, {}), record: () => jsonRes(500, {}) }],
    ];
    const allLogs = [];
    for (const [body, o] of scenarios) {
      const r = await run(body, routes(o));
      assertOk(r, JSON.stringify(body.t) + ' ' + Object.keys(o).join());
      assert.deepEqual(r.body, OK);
      allLogs.push(...r.logs);
    }
    assertCleanLogs(allLogs, '全部通知路径', [PAY2, XFER, REMIT, 'KOPI', 'AH ', 'PERSON', '汇款', '123456', 'Wallet', AT, CAT_NAME]);
  });

  test(`${label}：意外错误（最外层）→ 通知 200 {ok:true}、测试 503 固定句子；日志不带原文`, async () => {
    const boom = () => { throw new Error('FAKE KOPI 支付 boom'); };
    const r1 = await run(note(PAY2), routes(), { nowSec: boom });
    assertOk(r1, 'nowSec 出错');
    assertCleanLogs(r1.logs, '意外错误', ['boom']);
    const r2 = await run(TEST_BODY, routes(), { env: boom });
    assert.equal(r2.status, 503);
    assertMsg(r2, MSG_DOWN);
    assertCleanLogs(r2.logs, '意外错误', ['boom']);
    const r3 = await run(note(PAY2), routes(), { env: boom });
    assertOk(r3, 'env 出错');
  });

  test(`${label}：background 直接 throw 或回 rejected → 照样 200，日志不带原文`, async () => {
    for (const background of [() => { throw new Error('FAKE KOPI sync'); }, async () => { throw new Error('FAKE KOPI async'); }]) {
      const r = await run(note(PAY2), routes(), { extra: { background } });
      assertOk(r, 'background 出错');
      assertCleanLogs(r.logs, 'background 出错', ['sync', 'async']);
    }
  });

  test(`${label}：交给 waitUntil、不等背景做完（background 永远不结束，回应照样马上回）`, async () => {
    const f = routes();
    const got = [];
    let timer;
    const res = await Promise.race([
      mod.handleAutoNotify(
        new Request(`${BASE}/functions/v1/auto-notify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(note(PAY2)) }),
        { env: ENV, fetch: f, nowSec: () => NOW, waitUntil: (p) => got.push(p), background: () => new Promise(() => {}) },
      ),
      new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), 2000); }),
    ]);
    clearTimeout(timer);
    assert.notEqual(res, 'timeout', '不能 await 背景');
    assert.equal(res.status, 200);
    assert.equal(got.length, 1);
    assert.ok(got[0] instanceof Promise);
  });

  test(`${label}：没注入 waitUntil → 用 EdgeRuntime.waitUntil；也没有 EdgeRuntime → 背景失败不变成 unhandled rejection`, async () => {
    const got = [];
    globalThis.EdgeRuntime = { waitUntil: (p) => got.push(p) };
    try {
      const r = await run(note(PAY2), routes(), { extra: { waitUntil: undefined } });
      assertOk(r, 'EdgeRuntime');
      assert.equal(got.length, 1);
      assert.equal(r.jobs.length, 1);
    } finally {
      delete globalThis.EdgeRuntime;
    }
    const seen = [];
    const h = (e) => seen.push(e);
    process.on('unhandledRejection', h);
    try {
      const r = await run(note(PAY2), routes(), { extra: { waitUntil: undefined, background: async () => { throw new Error('FAKE bg'); } } });
      assertOk(r, '没有 EdgeRuntime');
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off('unhandledRejection', h);
    }
    assert.equal(seen.length, 0);
  });

  test(`${label}：交给背景的 ctx：fetch、base、secret key、bot、aiKey、cats、today、nowSec、user、tg、src`, async () => {
    const f = routes({ begin: beginWith({ ai_ok: true }) });
    const r = await run(note(PAY2), f);
    const { ctx } = r.jobs[0];
    assert.equal(ctx.fetch, f);
    assert.equal(ctx.base, BASE);
    assert.equal(ctx.key, KEY);
    assert.equal(ctx.bot, BOT);
    assert.equal(ctx.aiKey, AIKEY);
    assert.equal(ctx.today, '2026-12-01');
    assert.equal(ctx.nowSec(), NOW);
    assert.equal(ctx.user, UID);
    assert.equal(ctx.tg, TG);
    assert.equal(ctx.src, 'tng');
    assert.ok(Array.isArray(ctx.cats) && ctx.cats.some((c) => c.id === 'other' && c.kind === 'expense'));
    assert.deepEqual(ctx.cats.filter((c) => c.id === CAT_ID), [AUTO_BOTCAT], '付款的 ctx.cats 有新分类（讯息写得出名字）');
    // limit_warn、notice 也有 ctx（cats 空）
    const r2 = await run(note(PAY2), routes({ begin: beginWith({ limited: true, warn: true }) }));
    assert.equal(r2.jobs[0].ctx.tg, TG);
    assert.equal(r2.jobs[0].ctx.user, UID);
    assert.equal(r2.jobs[0].ctx.src, 'tng');
    assert.deepEqual(r2.jobs[0].ctx.cats, []);
    const r3 = await run(note(UNK_RM_ONLY, { src: undefined }), routes());
    assert.deepEqual(r3.jobs[0].ctx.cats, []);
    assert.equal(r3.jobs[0].ctx.src, 'tng');
    // 没有 bot token／AI key 也照交（背景自己处理）
    const r4 = await run(note(PAY2), routes(), { env: envOf({ ...ENV_OBJ, TELEGRAM_BOT_TOKEN: undefined, ANTHROPIC_API_KEY: undefined }) });
    assert.equal(r4.jobs[0].ctx.bot, undefined);
    assert.equal(r4.jobs[0].ctx.aiKey, undefined);
  });

  test(`${label}：Task 7 修正：ctx.sleep＝注入的 deps.sleep；没注入 → 真的等（setTimeout）`, async () => {
    const sleep = async () => {};
    const r = await run(note(PAY2), routes(), { extra: { sleep } });
    assert.equal(r.jobs[0].ctx.sleep, sleep);
    const r2 = await run(note(PAY2), routes());
    assert.equal(typeof r2.jobs[0].ctx.sleep, 'function');
    assert.notEqual(r2.jobs[0].ctx.sleep, sleep);
    const t = Date.now();
    assert.equal(await r2.jobs[0].ctx.sleep(30), undefined);
    assert.ok(Date.now() - t >= 25, '预设要真的等');
  });

  test(`${label}：没注入 nowSec → 用 Date.now() 的秒数（带秒的 at 在范围内 → window 172800）`, async () => {
    const at = new Date(Date.now() - 5000).toISOString().replace(/\.\d+Z$/, 'Z');
    const f = routes();
    const r = await run(note(PAY2, { at }), f, { extra: { nowSec: undefined } });
    assertOk(r, '预设 nowSec');
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_window_sec, 172800);
    const s = r.jobs[0].ctx.nowSec();
    assert.ok(Number.isInteger(s) && Math.abs(s - Date.now() / 1000) < 5, String(s));
  });

  test(`${label}：rpc 逾时：svc_auto_*（含新分类 svc_auto_category）4000、分类 2000、样本 2000；record／claim 出错后的 'error' event 1500`, async () => {
    const want = {
      svc_auto_begin: 4000, svc_bot_categories: 2000, svc_auto_category: 4000,
      svc_auto_record: 4000, svc_auto_claim: 4000, svc_auto_event: 4000, svc_auto_sample: 2000,
    };
    const fail = () => jsonRes(500, { code: '55P03' });
    const cases = [
      [note(PAY2), { begin: beginWith({ keep_samples: true }) }, []],
      [note(UNK_NONE), { begin: beginWith({ keep_samples: true }) }, []],
      [note(UNK_MONEY), { begin: beginWith({ ai_ok: true }) }, []],
      [note(DROP), { begin: beginWith({ keep_samples: true }) }, []],
      [note(PAY2, { src: 'Wallet' }), { begin: beginWith({ keep_samples: true }) }, []],
      [TEST_BODY, {}, []],
      // record／claim 出错（例如锁超时）→ 接着写的 'error' event 只等 1500 毫秒
      [note(PAY2), { record: fail }, ['error']],
      [note(XFER), { record: fail }, ['error']],
      [note(UNK_MONEY), { claim: fail, begin: beginWith({ ai_ok: true }) }, ['error']],
      [note(PAY2), { record: () => { throw new TypeError('net'); } }, ['error']],
      // 新分类出错（例如锁超时）→ 照记「其他」，不写 'error' event
      [note(PAY2), { cat: fail }, []],
    ];
    let sawAutoCat = 0;
    for (const [body, o, errKinds] of cases) {
      const f = routes(o);
      const seen = await withTimeouts(() => run(body, f));
      assert.ok(f.calls.length >= 2, '至少 begin＋一个');
      assert.equal(seen.length, f.calls.length);
      sawAutoCat += f.callsTo('svc_auto_category').length;
      const kinds = [];
      f.calls.forEach((c, i) => {
        const name = c.url.split('/rpc/')[1];
        const isErr = name === 'svc_auto_event' && c.body.p_kind === 'error';
        if (isErr) kinds.push('error');
        assert.equal(seen[i], isErr ? 1500 : want[name], `${name} ${c.body.p_kind ?? ''}`);
      });
      assert.deepEqual(kinds, errKinds);
    }
    // 付款的 4 个情况（PAY2 ×4，含新分类出错那个）都真的叫到新分类：want 里的 4000 不是空摆着
    assert.equal(sawAutoCat, 4);
  });
}
