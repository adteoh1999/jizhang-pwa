// Task 6：auto-notify 同步部分（快捷指令送 TNG 通知／手动测试 → 认人、限流、比对、记账或先问 → 背景工作交给 background）
// 背景（AI、Telegram）是 Task 7；这里注入假的 background 收 job，只看交出去的 job 与 ctx。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadBoth, fakeFetch, jsonRes, envOf } from './helpers/edge-fn.js';
import { tngNormalize, tngParse } from '../supabase/functions/_shared/tng-parse.ts';
import { wpParse, wpDedupeText, wpSampleText } from '../supabase/functions/_shared/wallet-parse.ts';
import { autoDedupeHash } from '../supabase/functions/_shared/auto-util.ts';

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

// 快捷指令测试回应（用户 2026-12-02 定稿、12-28 换掉三句，逐字）；Task 13 起回纯文字（body 就是这句话）
const MSG_KEY = '密钥不对。到 App「自动记账」按「重新设定」，再做一次。';
const MSG_LIMIT = '测试太多次了，一小时后再试。';
const MSG_NO_TG = '连上了，不过你还没连 Telegram。先到 App 连好，才会开始自动记。';
const MSG_PAUSED = '连上了，不过自动记账现在关着，到 App 打开就好。';
const MSG_OK = '✅ 连上了。回记账就好。';
const MSG_DOWN = '暂时连不上，等一下再试。';
const MSG_METHOD = '只接受 POST';
const MSG_BAD = '看不懂这个请求';
const OK = { ok: true };

const PAY2 = '您已支付了RM16.40给 FAKE KOPI SDN BHD。';
const PAY3 = '您已经支付了 RM52.35 至 FAKE MART CITY。';
const PAY1 = '您已支付了FAKESHOP RM60.42';
const XFER = 'AH FAKE已转账 RM 300.00 给您。';
const XFER2 = 'AH FAKE已转账RM300.00 给您。点击此处查看交易详情。';   // 2026-12-25 起后面多一句
const OTP = '您的验证码是 123456，请勿告诉他人';
const DROP = 'Top Up RM50.00 berjaya';
const UNK_NONE = 'CHECKPOINT FAKE 欢迎光临';                 // 没 RM、没付款字眼
const UNK_MONEY = 'You paid RM16.40 to FAKE KOPI';          // 有 RM＋付款字眼
const UNK_RM_ONLY = 'FAKE 商店 欢迎光临 RM5';                 // 有 RM、没付款字眼
const AD_PAYLIKE = '用 TNG 支付满 RM50 送 FAKE 礼物';            // 像付款的广告（Task 3 交接）→ unknown、moneyish
const REMIT = 'RM 26.00已成功汇款到 FAKE PERSON。';                // 汇款（2026-12-02）→ 付款
// TNG「付款」页扫码（2026-12-13 第一批 Task 1）→ 付款；句型照截图，店名、编号是假的
const QR = 'FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001';
// TNG RFID 扣款（第一批 Task 1d）→ 付款；写法照只读查到的原文，日期时间换假的（账的日期照旧用通知的马来西亚当天）
const RFID = '于01-Jan-2026 09:05 通过RFID扣除了RM 0.90通行费';
// TNG 充话费（第二批 Task 11）：句型跟真样本同形（主控核对过码位：全形「。」「，」、空格的位置），电话是假的、金额是假的。
// 整句对上 → 照付款直接记（备注「话费充值」）；对不上的充值（有扣钱字眼＋RM 金额）→ 一律先问（备注「充值」）
// （Task 13 起：分不出的充值备注改「话费充值」、reason 'topup'、问句换新句；充值失败另走 topup_failed，见本档最后）
const TOPUP_PHONE = '+603-0000 0000';
const topupText = (amt, phone = TOPUP_PHONE) => `已从您的TNG eWallet中扣除 RM${amt}` + String.fromCodePoint(0x3002)
  + '如果您在 30 分钟内未收到充值款' + String.fromCodePoint(0xff0c) + '请致电服务热线' + phone;
const TOPUP = topupText('50.00');
const TOPUP_BIG = topupText('1,200.00');
const TOPUP_ODD = topupText('50.00', '+603-0000 000X');   // 电话里有英文字母 → 对不上整句 → 分不出的充值（先问）
// 电话的数字、句子里的字都不能出现在备注、日志、bot 讯息里
const TOPUP_NEVER = [TOPUP_PHONE, '+603', '603', '0000', '000X', '热线', '致电', '30 分钟'];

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
  pendingTx = () => jsonRes(200, null),
  near = () => jsonRes(200, { near: false }),
} = {}) {
  return fakeFetch([
    ['/rpc/svc_auto_begin', begin],
    ['/rpc/svc_bot_categories', cats],
    ['/rpc/svc_bot_keywords', kws],   // 留着：测「付款根本不读关键词」要用
    ['/rpc/svc_auto_category', cat],
    ['/rpc/svc_auto_record', record],
    ['/rpc/svc_auto_claim', claim],
    ['/rpc/svc_auto_event', event],
    ['/rpc/svc_auto_sample_opt', sample],
    ['/rpc/svc_auto_pending_tx', pendingTx],
    ['/rpc/svc_auto_near', near],
  ]);
}
const beginWith = (o) => () => jsonRes(200, { ...BEGIN, ...o });
// 交给背景的工作只带这几项（r3 方案 9：「已记」不再带通知原文 text、关键词 keyword、AI 猜分类的 aiFrom）
const keysOf = (job) => Object.keys(job).sort();
const REC_KEYS = ['eventId', 'kind', 'merchant', 'tg', 'tx', 'user'];
const ASK_KEYS = ['eventId', 'kind', 'pending', 'reason', 'similar', 'tg', 'user', 'who'];

const note = (t, extra = {}) => ({ v: 1, k: AKEY, src: SRC, t, at: AT, ...extra });
const TEST_BODY = { v: 1, k: AKEY, test: true };

// ---- Apple Pay（第一批 Task 3，设计 §5.3、§5.4）：钱包通知；全是假卡名、假店名 ----
const AP_CARD = 'FAKEBANK';
const AP_SHOP = 'FAKE SHELL';
const AP_FIELDS = { ti: AP_CARD, st: AP_SHOP, t: 'MYR 43.15' };   // 卡名、店名、金额三行 → 直接记
const AP_NOTE = 'FAKE SHELL · FAKEBANK';                          // 备注＝「店名 · 卡名」（用户答 A4）
const AP_UNSURE = { ti: AP_CARD, t: 'MYR 43.15\nFAKE SHELL' };    // 金额行不在最后 → 排法对不上（先问），猜得到店名
const AP_NONE = { ti: AP_CARD, t: '卡片已可以使用' };              // 没有像钱的数字（卡片加好了）
const AP_OTPISH = 'MYR 43.15 OTP 123456';                         // 有金额、又像验证码
// 退款／外币／看不懂 → 提醒（job 多带的项目）
const AP_NOTICES = [
  ['refund', { ti: AP_CARD, st: AP_SHOP, t: '-MYR 43.15' }, { rmMinor: 4315, msg: 'applepay_refund' }],
  ['foreign', { ti: AP_CARD, st: AP_SHOP, t: 'SGD 10.00' }, { rmMinor: null, msg: 'applepay_foreign', amountText: 'SGD 10.00' }],
  ['unclear', { ti: AP_CARD, st: AP_SHOP, t: '43.15 MYR' }, { rmMinor: null, msg: 'applepay_unclear' }],
];
const AP_CAT_ID = 'auto_applepay';
const AP_CAT_NAME = 'Apple Pay 自动';
const AP_CAT_ICON = 'shopping';
// 日志不能有：假卡名、假店名、马币字样、金额
const AP_NEVER = [AP_CARD, AP_SHOP, 'SHELL', 'MYR', '43.15'];
const noteW = (fields, extra = {}) => ({ v: 1, k: AKEY, src: 'Wallet', at: AT, ...fields, ...extra });
const apHash = (fields, atSec) => sha256(`${atSec ?? ''}\n${wpDedupeText(fields)}`);
// svc_auto_category：照问的代号、名字回传（已经建好、没删）
const echoCat = (u, i, b) => jsonRes(200, { id: b.p_id, name: b.p_name, kind: 'expense', sort: 7, deleted: false, created: false });
const apRoutes = (o = {}) => routes({ cat: echoCat, ...o });
const apRpcNames = (f) => f.callsTo('/rest/v1/').map((c) => c.url.split('/rpc/')[1]);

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
  // 刚好叫了一次 svc_auto_record，回它的参数（没叫到就是断言失败，不是读 undefined）
  const rec1 = (f) => {
    const bs = bodiesOf(f, 'svc_auto_record');
    assert.equal(bs.length, 1, '要刚好叫一次 svc_auto_record');
    return bs[0];
  };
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
      for (const n of ['svc_auto_record', 'svc_auto_claim', 'svc_bot_categories', 'svc_bot_keywords', 'svc_auto_sample_opt', 'svc_auto_category']) {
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

  test(`${label}：来源 'FakeBank' → begin p_src null、event 'unsupported'（src_raw＝原字串）、不记不比对不交背景`, async () => {
    const f = routes();
    const r = await run(note(PAY2, { src: 'FakeBank' }), f);
    assertOk(r, 'FakeBank');
    assert.equal(bodiesOf(f, 'svc_auto_begin')[0].p_src, null);
    assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: null, p_kind: 'unsupported', p_src_raw: 'FakeBank' }]);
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
    await run(note(PAY2, { src: 'FakeBank' }), f);
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt'), [{
      p_user: UID, p_src: null, p_text: PAY2, p_at: new Date(AT_SEC * 1000).toISOString(), p_result: 'unsupported', p_src_raw: 'FakeBank',
    }]);
    const f2 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note(OTP, { src: 'FakeBank' }), f2);
    assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0);
    assert.deepEqual(eventKinds(f2), ['unsupported']);
  });

  test(`${label}：来源空的／没带／只有空白／不是字串 → 照 TNG 走（begin p_src 'tng'、record p_src 'tng'），Edge 写的 event 带 src_raw ''`, async () => {
    for (const src of ['', undefined, '   ', 5]) {
      const f = routes({ begin: beginWith({ keep_samples: true }) });
      const r = await run(note(PAY2, { src }), f);
      assertOk(r, String(src));
      assert.equal(bodiesOf(f, 'svc_auto_begin')[0].p_src, 'tng');
      assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_src, 'tng');
      assert.equal(bodiesOf(f, 'svc_auto_sample_opt')[0].p_src_raw, '');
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

  test(`${label}：TNG RFID 扣款（于〈日期〉 〈时间〉 通过RFID扣除了RM〈金额〉通行费）→ 照付款直接记（auto、支出、备注「RFID 通行费」、auto_tng、tng、日期＝通知的马来西亚当天），不 claim、交背景「已记」`, async () => {
    const f = routes();
    const r = await run(note(RFID), f);
    assertOk(r, 'RFID 扣款');
    assert.deepEqual(bodiesOf(f, 'svc_auto_record'), [{
      p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: hashOf(RFID, AT_SEC), p_window_sec: 172800,
      p_mode: 'auto', p_kind: 'expense', p_amount_minor: 90, p_category_id: CAT_ID, p_occurred_on: '2026-12-01',
      p_note: 'RFID 通行费', p_big_minor: 100000,
    }]);
    assert.equal(f.callsTo('svc_auto_claim').length, 0);
    assert.equal(f.callsTo('svc_auto_event').length, 0, '已记的 event 由 record 写');
    assert.equal(r.jobs.length, 1);
    const { job } = r.jobs[0];
    assert.deepEqual(keysOf(job), REC_KEYS);
    assert.equal(job.kind, 'recorded');
    assert.equal(job.merchant, 'RFID 通行费');
    assert.equal(job.tx.note, 'RFID 通行费');
    assertCleanLogs(r.logs, 'RFID 扣款', [RFID, '扣除', '通行费', 'RFID']);
  });

  // 整条分支审核（服务器）Minor 8：没带 src 当 TNG；TNG 不看 ti／st（只有 Apple Pay 与不认得的来源会用）
  test(`${label}：没带 src、又带了 ti／st（标题、副标题）→ 照 TNG 走：begin 的 p_src 'tng'，记账、样本跟只带正文的完全一样（样本只存正文）`, async () => {
    const f0 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note(PAY2, { src: undefined }), f0);
    const f = routes({ begin: beginWith({ keep_samples: true }) });
    const r = await run(note(PAY2, { src: undefined, ti: 'FAKE TITLE', st: 'FAKE SUBTITLE' }), f);
    assertOk(r, '没带 src、带 ti／st');
    assert.deepEqual(bodiesOf(f, 'svc_auto_begin'), [{ p_key_hash: sha256(AKEY), p_test: false, p_src: 'tng' }]);
    const rec = bodiesOf(f, 'svc_auto_record');
    assert.equal(rec.length, 1, '直接记一笔');
    assert.equal(rec[0].p_src, 'tng');
    assert.deepEqual(rec, bodiesOf(f0, 'svc_auto_record'), '跟没带 ti／st 的同一笔一模一样');
    const samples = bodiesOf(f, 'svc_auto_sample_opt');
    assert.equal(samples.length, 1, '试用期照存一份样本');
    assert.equal(samples[0].p_text, PAY2, '样本只存正文（不接标题、副标题）');
    assert.deepEqual(samples, bodiesOf(f0, 'svc_auto_sample_opt'));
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
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 1, '只有第一次存样本');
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
      assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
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
      assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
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
    assert.ok(names.indexOf('svc_auto_record') >= 0 && names.indexOf('svc_auto_sample_opt') > names.indexOf('svc_auto_record'), names.join());
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt'), [{
      p_user: UID, p_src: 'tng', p_text: PAY2, p_at: new Date(AT_SEC * 1000).toISOString(), p_result: 'pay', p_src_raw: SRC,
    }]);
    assert.equal(r.jobs.length, 1);
    const f2 = routes();
    await run(note(PAY2), f2);
    assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0);
    const f3 = routes({ begin: beginWith({ keep_samples: true }), sample: () => jsonRes(500, { code: '55P03' }) });
    const r3 = await run(note(PAY2, { at: undefined }), f3);
    assertOk(r3, '样本失败');
    assert.equal(bodiesOf(f3, 'svc_auto_sample_opt')[0].p_at, null);
    assert.equal(r3.jobs.length, 1);
  });

  test(`${label}：样本存原文（不正规化：不换行空格、全形字照留），只拿掉 NUL（Postgres 存不了）`, async () => {
    const t = '您已支付了ＲＭ16.40 给 FAKE\u0000 KOPI。';
    const f = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note(t), f);
    assert.equal(bodiesOf(f, 'svc_auto_record')[0].p_note, 'FAKE KOPI');
    assert.equal(bodiesOf(f, 'svc_auto_sample_opt')[0].p_text, '您已支付了ＲＭ16.40 给 FAKE KOPI。');
  });

  test(`${label}：样本拿掉落单的代理字元（\\ud800、\\udc00，Postgres 存不了）；成对的表情符号照留`, async () => {
    const t = '您已支付了RM16.40给 FAKE\ud800 KO\udc00PI 😀。';
    const f = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note(t), f);
    assert.equal(bodiesOf(f, 'svc_auto_sample_opt')[0].p_text, '您已支付了RM16.40给 FAKE KOPI 😀。');
    // 反过来的一对（低在前、高在后）两个都是落单
    const f2 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note('FAKE \udc00\ud800 RM5'), f2);
    assert.equal(bodiesOf(f2, 'svc_auto_sample_opt')[0].p_text, 'FAKE  RM5');
  });

  // ======================= 收到转账 =======================

  test(`${label}：转账 → record mode 'ask'、收入、其他收入、备注＝名字；job asked reason 'income'、who＝名字（后面多一句的也一样）`, async () => {
    for (const text of [XFER, XFER2]) {
      const f = routes({
        begin: beginWith({ ai_ok: true, keep_samples: true }),
        record: asked('big'),
        kws: () => jsonRes(200, [{ keyword: 'fake', category_id: 'bonus' }]),
      });
      const r = await run(note(text), f);
      assertOk(r, '转账');
      assert.deepEqual(bodiesOf(f, 'svc_auto_record'), [{
        p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: hashOf(text, AT_SEC), p_window_sec: 172800,
        p_mode: 'ask', p_kind: 'income', p_amount_minor: 30000, p_category_id: 'other_income', p_occurred_on: '2026-12-01',
        p_note: 'AH FAKE', p_big_minor: 100000,
      }]);
      assert.deepEqual(r.jobs.map((j) => j.job), [{
        kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'income',
        pending: { id: PID, kind: 'income', amount_minor: 30000, category_id: 'other_income', occurred_on: '2026-12-01', note: 'AH FAKE' },
        similar: null, who: 'AH FAKE',
      }]);
      assert.equal(bodiesOf(f, 'svc_auto_sample_opt')[0].p_result, 'transfer_in');
      assert.equal(f.callsTo('svc_auto_category').length, 0, '收到转账不建 TNG 付款分类');
      assertCleanLogs(r.logs, '转账');
    }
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
    assert.equal(bodiesOf(f, 'svc_auto_sample_opt')[0].p_result, 'drop');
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
    assert.equal(bodiesOf(f, 'svc_auto_sample_opt')[0].p_result, 'unknown');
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
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 1);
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
      assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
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
      [note(PAY2, { src: 'FakeBank' }), {}],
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
    assertCleanLogs(allLogs, '全部通知路径', [PAY2, XFER, REMIT, 'KOPI', 'AH ', 'PERSON', '汇款', '123456', 'FakeBank', AT, CAT_NAME]);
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
      svc_auto_record: 4000, svc_auto_claim: 4000, svc_auto_event: 4000, svc_auto_sample_opt: 2000,
      svc_auto_pending_tx: 2000, svc_auto_near: 2000,
    };
    const fail = () => jsonRes(500, { code: '55P03' });
    const cases = [
      [note(PAY2), { begin: beginWith({ keep_samples: true }) }, []],
      [note(UNK_NONE), { begin: beginWith({ keep_samples: true }) }, []],
      [note(UNK_MONEY), { begin: beginWith({ ai_ok: true }) }, []],
      [note(DROP), { begin: beginWith({ keep_samples: true }) }, []],
      [note(PAY2, { src: 'FakeBank' }), { begin: beginWith({ keep_samples: true }) }, []],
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

  // ======================= Apple Pay（第一批 Task 3：同步段；背景讯息是 Task 4） =======================

  test(`${label}：Apple Pay：来源「钱包」「Wallet」「錢包」「Apple Wallet」各跑一次完整付款 → begin applepay、建 auto_applepay（Apple Pay 自动、shopping）、record（auto、支出、4315、备注「店名 · 卡名」、hash、48 小时、大额 100000、applepay）、不 claim、交背景「已记」；四个来源结果一样`, async () => {
    assert.equal(wpDedupeText(AP_FIELDS), 'FAKEBANK\nFAKE SHELL\nMYR 43.15');   // hash 用的就是这三行
    const outs = [];
    for (const src of ['钱包', 'Wallet', '錢包', 'Apple Wallet']) {
      const f = apRoutes();
      const r = await run(noteW(AP_FIELDS, { src }), f);
      assertOk(r, src);
      assert.deepEqual(bodiesOf(f, 'svc_auto_begin'), [{ p_key_hash: sha256(AKEY), p_test: false, p_src: 'applepay' }], src);
      assert.deepEqual(bodiesOf(f, 'svc_auto_category'), [{ p_user: UID, p_id: AP_CAT_ID, p_name: AP_CAT_NAME, p_icon: AP_CAT_ICON }], src);
      assert.deepEqual(bodiesOf(f, 'svc_auto_record'), [{
        p_user: UID, p_telegram_id: TG, p_src: 'applepay', p_hash: sha256(`${AT_SEC}\n${wpDedupeText(AP_FIELDS)}`), p_window_sec: 172800,
        p_mode: 'auto', p_kind: 'expense', p_amount_minor: 4315, p_category_id: AP_CAT_ID, p_occurred_on: '2026-12-01',
        p_note: AP_NOTE, p_big_minor: 100000,
      }], src);
      assert.deepEqual(bodiesOf(f, 'svc_bot_categories'), [{ p_telegram_id: TG }], src);
      for (const n of ['svc_auto_claim', 'svc_auto_event', 'svc_auto_sample_opt', 'svc_bot_keywords']) assert.equal(f.callsTo(n).length, 0, `${src} ${n}`);
      assert.deepEqual(r.jobs.map((j) => j.job), [{
        kind: 'recorded', user: UID, tg: TG, eventId: 41,
        tx: { id: TXID, kind: 'expense', amount_minor: 4315, category_id: AP_CAT_ID, occurred_on: '2026-12-01', note: AP_NOTE, deleted: false },
        merchant: AP_NOTE,
      }], src);
      const { ctx } = r.jobs[0];
      assert.equal(ctx.src, 'applepay', src);
      assert.deepEqual(ctx.cats.filter((c) => c.id === AP_CAT_ID), [{ id: AP_CAT_ID, kind: 'expense', name: AP_CAT_NAME, sort: 7 }], src);
      assertCleanLogs(r.logs, src, AP_NEVER);
      outs.push({ record: bodiesOf(f, 'svc_auto_record'), jobs: r.jobs.map((j) => j.job) });
    }
    assert.equal(outs.length, 4);
    for (const o of outs.slice(1)) assert.deepEqual(o, outs[0], '四个来源结果要一样');
  });

  test(`${label}：Apple Pay：付款 record 先问（大额／相似）→ job asked 照 rpc 的 reason、pending、similar，who＝备注「店名 · 卡名」`, async () => {
    const f = apRoutes({ record: asked('big') });
    const r = await run(noteW(AP_FIELDS), f);
    assertOk(r, 'big');
    assert.deepEqual(r.jobs.map((j) => j.job), [{
      kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'big',
      pending: { id: PID, kind: 'expense', amount_minor: 4315, category_id: AP_CAT_ID, occurred_on: '2026-12-01', note: AP_NOTE },
      similar: null, who: AP_NOTE,
    }]);
    const f2 = apRoutes({ record: asked('similar', OLD_TX) });
    const r2 = await run(noteW(AP_FIELDS), f2);
    const j2 = r2.jobs[0].job;
    assert.equal(j2.reason, 'similar');
    assert.deepEqual(j2.similar, OLD_TX);
    assert.deepEqual(keysOf(j2), ASK_KEYS);
    assert.equal(r2.jobs[0].ctx.src, 'applepay');
  });

  test(`${label}：Apple Pay：排法对不上（unsure）→ record mode 'ask'（支出、4315、备注只放猜的店名、不放卡名、auto_applepay、applepay）、不 claim；job asked reason 'unsure'`, async () => {
    for (const [fields, shop] of [[AP_UNSURE, AP_SHOP], [{ ti: AP_CARD, t: 'FAKE SHELL MYR 43.15' }, '']]) {
      assert.deepEqual(wpParse(fields), { type: 'unsure', amountMinor: 4315, merchant: shop });   // 对照：拆法确实是 unsure
      const f = apRoutes({ record: asked('big') });
      const r = await run(noteW(fields), f);
      assertOk(r, 'unsure');
      assert.deepEqual(bodiesOf(f, 'svc_auto_record'), [{
        p_user: UID, p_telegram_id: TG, p_src: 'applepay', p_hash: apHash(fields, AT_SEC), p_window_sec: 172800,
        p_mode: 'ask', p_kind: 'expense', p_amount_minor: 4315, p_category_id: AP_CAT_ID, p_occurred_on: '2026-12-01',
        p_note: shop, p_big_minor: 100000,
      }], shop);
      assert.equal(f.callsTo('svc_auto_claim').length, 0);
      assert.deepEqual(r.jobs.map((j) => j.job), [{
        kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'unsure',
        pending: { id: PID, kind: 'expense', amount_minor: 4315, category_id: AP_CAT_ID, occurred_on: '2026-12-01', note: shop },
        similar: null, who: shop,
      }], shop);
      assertCleanLogs(r.logs, 'unsure', AP_NEVER);
    }
    // 防御：'ask' 模式 SQL 一律先问；万一回 recorded → 照「已记」交背景（不无声消失）
    const r2 = await run(noteW(AP_UNSURE), apRoutes());
    assert.deepEqual(r2.jobs.map((j) => [j.job.kind, j.job.merchant]), [['recorded', AP_SHOP]]);
  });

  // 「店名 · 卡名」的边界（审核 r3 I9）：店名、卡名各自先过 tngSafeNote；卡名空的不加「 · 」；店名空的当 unsure；
  // 接起来再过一次 tngSafeNote（≤ 500、不切开表情符号）
  test(`${label}：Apple Pay：备注边界——卡名、店名各 499 字（第 498、499 个是表情符号）→ 备注 ≤ 500、没有落单的代理字元`, async () => {
    const emo = String.fromCodePoint(0x1f600);
    const cases = [
      ['K'.repeat(497) + emo + emo, 'S'.repeat(497) + emo + emo],
      ['K'.repeat(497) + emo + 'K', 'S'.repeat(497) + emo + 'S'],
      ['K'.repeat(498) + emo, 'S'.repeat(498) + emo],
    ];
    for (const [ti, st] of cases) {
      assert.equal([...ti].length, 499);
      assert.equal([...st].length, 499);
      const fields = { ti, st, t: 'MYR 43.15' };
      assert.equal(wpParse(fields).type, 'pay');   // 对照：走的是直接记那条
      const f = apRoutes();
      const r = await run(noteW(fields), f);
      assertOk(r, '长名字');
      const b = rec1(f);
      assert.equal(b.p_mode, 'auto');
      assert.ok(b.p_note.length > 0 && b.p_note.length <= 500, String(b.p_note.length));
      assert.equal(b.p_note.isWellFormed(), true);
      assert.ok(b.p_note.startsWith('SSS'), '店名在前');
    }
  });

  test(`${label}：Apple Pay：卡名去完网址变空的（ti 'www.'）→ 备注就是店名、没有「 · 」；店名去完变空的（st 'www.'）→ 当 unsure（mode 'ask'、备注空的、reason 'unsure'、样本 'unsure'）`, async () => {
    const noCard = { ti: 'www.', st: AP_SHOP, t: 'MYR 43.15' };
    assert.equal(wpParse(noCard).type, 'pay');
    const f = apRoutes();
    await run(noteW(noCard), f);
    const b = rec1(f);
    assert.equal(b.p_mode, 'auto');
    assert.equal(b.p_note, AP_SHOP);
    assert.ok(!b.p_note.includes('·'), b.p_note);
    const noShop = { ti: AP_CARD, st: 'www.', t: 'MYR 43.15' };
    assert.equal(wpParse(noShop).type, 'pay');   // 拆法本身说直接记：是 Edge 过完 tngSafeNote 才改成先问
    const f2 = apRoutes({ record: asked('big'), begin: beginWith({ keep_samples: true }) });
    const r2 = await run(noteW(noShop), f2);
    const b2 = rec1(f2);
    assert.deepEqual([b2.p_mode, b2.p_note, b2.p_amount_minor, b2.p_category_id], ['ask', '', 4315, AP_CAT_ID]);
    assert.deepEqual(r2.jobs.map((j) => [j.job.kind, j.job.reason, j.job.who]), [['asked', 'unsure', '']]);
    assert.equal(bodiesOf(f2, 'svc_auto_sample_opt')[0].p_result, 'unsure');
  });

  // 店名带地点（小轮 A2，用户 12-21 答题 2）：备注排成「店名 · 卡名 · 地点」；各段各自先过 tngSafeNote，空的不接
  test(`${label}：Apple Pay：店名带地点 → 备注「店名 · 卡名 · 地点」；没卡名「店名 · 地点」；先问的不放卡名；没地点跟以前逐字一样；hash、样本照原文`, async () => {
    const st = 'FAKE SHELL, 彭亨州 FAKETOWN';
    const cases = [
      [{ ti: AP_CARD, st, t: 'MYR 43.15' }, 'auto', 'FAKE SHELL · FAKEBANK · 彭亨州 FAKETOWN'],
      [{ ti: AP_CARD, st: 'FAKE SHELL, 彭亨州假城市', t: 'MYR 43.15' }, 'auto', 'FAKE SHELL · FAKEBANK · 彭亨州假城市'],   // 州后面没空格
      [{ ti: AP_CARD, st: 'FAKE, SDN BHD, 吉隆坡', t: 'MYR 43.15' }, 'auto', 'FAKE, SDN BHD · FAKEBANK · 吉隆坡'],
      [{ ti: 'www.', st, t: 'MYR 43.15' }, 'auto', 'FAKE SHELL · 彭亨州 FAKETOWN'],                                         // 卡名过完是空的
      [{ ti: AP_CARD, t: `MYR 43.15\n${st}` }, 'ask', 'FAKE SHELL · 彭亨州 FAKETOWN'],                                      // 排法对不上：先问
      [{ ti: AP_CARD, st: 'FAKE SHELL, 彭亨州 www.', t: 'MYR 43.15' }, 'auto', 'FAKE SHELL · FAKEBANK · 彭亨州'],           // 地点也要去网址
      [{ ti: AP_CARD, st: 'FAKE SDN. BHD.,, 彭亨州 FAKETOWN', t: 'MYR 43.15' }, 'auto', 'FAKE SDN. BHD. · FAKEBANK · 彭亨州 FAKETOWN'],   // 店名最后多的逗号拿掉、「.」留着
      [{ ti: AP_CARD, st: 'FAKE SHOP,', t: 'MYR 43.15' }, 'auto', 'FAKE SHOP · FAKEBANK'],                                  // 没地点也一样
      [{ ti: AP_CARD, st: 'FAKE SHOP, Singapore', t: 'MYR 43.15' }, 'auto', 'FAKE SHOP, Singapore · FAKEBANK'],             // 认不出地点：照旧整行
      [AP_FIELDS, 'auto', AP_NOTE],                                                                                         // 没地点：照旧
    ];
    for (const [fields, mode, want] of cases) {
      const f = apRoutes({ begin: beginWith({ keep_samples: true }), ...(mode === 'ask' ? { record: asked('big') } : {}) });
      const r = await run(noteW(fields), f);
      assertOk(r, want);
      const b = rec1(f);
      assert.deepEqual([b.p_mode, b.p_note, b.p_hash], [mode, want, apHash(fields, AT_SEC)], want);
      assert.deepEqual(r.jobs.map((j) => j.job.merchant ?? j.job.who), [want], want);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => x.p_text), [wpSampleText(fields)], want);
    }
  });

  test(`${label}：Apple Pay：店名过完是空的（「www.t.me/」）→ 不接地点、照旧先问；很长的店名＋地点 ≤ 500`, async () => {
    // 逗号前面是「www.t.me/」：有字母（拆得出地点），过完 tngSafeNote 是空的
    const noName = { ti: AP_CARD, st: 'www.t.me/, 彭亨州 FAKETOWN', t: 'MYR 43.15' };
    const f = apRoutes({ record: asked('big') });
    const r = await run(noteW(noName), f);
    const b = rec1(f);
    assert.deepEqual([b.p_mode, b.p_note], ['ask', '']);
    assert.deepEqual(r.jobs.map((j) => [j.job.reason, j.job.who]), [['unsure', '']]);
    const long = { ti: 'K'.repeat(490), st: `${'S'.repeat(480)}, 彭亨州 FAKETOWN`, t: 'MYR 43.15' };
    const f2 = apRoutes();
    await run(noteW(long), f2);
    const b2 = rec1(f2);
    assert.equal(b2.p_mode, 'auto');
    assert.equal(b2.p_note.length, 500);
    assert.ok(b2.p_note.startsWith(`${'S'.repeat(480)} · KKK`), '店名在前、接着卡名');
  });

  // 油站加油前先扣的 RM 200.00（小轮 A3，用户 12-21 答题 5）：直接记的才在 job 放 hold: true；不是就不放这个键（形状照旧）
  test(`${label}：Apple Pay：油站、刚好 RM 200.00、直接记 → job 多 hold: true（记的账不变）；别的金额、别的店、只有卡名或地点像油站、先问的、TNG 同店同额都没有这个键`, async () => {
    const shop = (st, o = {}) => ({ ti: AP_CARD, st, t: 'MYR 200.00', ...o });
    const f = apRoutes();
    const r = await run(noteW(shop('FAKE CALTEX, 彭亨州 FAKETOWN')), f);
    const b = rec1(f);
    assert.deepEqual([b.p_mode, b.p_note, b.p_amount_minor], ['auto', 'FAKE CALTEX · FAKEBANK · 彭亨州 FAKETOWN', 20000]);
    assert.deepEqual(r.jobs.map((j) => keysOf(j.job)), [[...REC_KEYS, 'hold'].sort()]);
    assert.equal(r.jobs[0].job.hold, true);
    const rb = await run(noteW(shop('BH PETROL, 彭亨州 FAKETOWN')), apRoutes());   // 名字中间有空格也算
    assert.deepEqual(rb.jobs.map((j) => j.job.hold), [true]);
    for (const [fields, what] of [
      [shop('FAKE CALTEX', { t: 'MYR 120.00' }), '120.00'],
      [shop('FAKE CALTEX', { t: 'MYR 250.00' }), '250.00'],
      [shop('FAKE SEASHELL CAFE'), '不是整个词'],
      [shop('FAKE CAFE', { ti: 'FAKE SHELL CARD' }), '只有卡名像'],
      [shop('FAKE CAFE, 彭亨州 SHELL TOWN'), '只有地点像'],
    ]) {
      const r2 = await run(noteW(fields), apRoutes());
      assert.deepEqual(r2.jobs.map((j) => keysOf(j.job)), [REC_KEYS], what);
    }
    // 先问的（大额、相似、排法对不上）：问句没有这句，job 也不带
    for (const reason of ['big', 'similar']) {
      const r3 = await run(noteW(shop('FAKE CALTEX')), apRoutes({ record: asked(reason) }));
      assert.deepEqual(r3.jobs.map((j) => keysOf(j.job)), [ASK_KEYS], reason);
    }
    const r4 = await run(noteW({ ti: AP_CARD, t: 'MYR 200.00\nFAKE CALTEX' }), apRoutes({ record: asked('big') }));
    assert.deepEqual(r4.jobs.map((j) => [j.job.reason, keysOf(j.job)]), [['unsure', ASK_KEYS]]);
    // 防御：排法对不上（'ask'）万一回 recorded → 照「已记」，但不加油站那句（审核 Minor 2）
    const r4b = await run(noteW({ ti: AP_CARD, t: 'MYR 200.00\nFAKE CALTEX' }), apRoutes());
    assert.deepEqual(r4b.jobs.map((j) => [j.job.kind, keysOf(j.job)]), [['recorded', REC_KEYS]]);
    // TNG 同店名、同金额：照旧（TNG 付的是真的加了多少油，不是先扣）
    const f5 = routes();
    const r5 = await run(note('您已支付了RM200.00给 FAKE CALTEX。'), f5);
    assert.deepEqual([rec1(f5).p_note, rec1(f5).p_amount_minor], ['FAKE CALTEX', 20000]);
    assert.deepEqual(r5.jobs.map((j) => keysOf(j.job)), [REC_KEYS]);
  });

  test(`${label}：Apple Pay：退款／外币／看不懂 → 先 claim（hash、48 小时）、new 才交背景 notice（带 msg；外币带 amountText）；不记、不建分类、不读分类、不叫 AI（同意 AI 也一样）`, async () => {
    for (const [type, fields, extra] of AP_NOTICES) {
      assert.equal(wpParse(fields).type, type);
      const f = apRoutes({ begin: beginWith({ ai_ok: true }) });
      const r = await run(noteW(fields), f);
      assertOk(r, type);
      assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: apHash(fields, AT_SEC), p_window_sec: 172800 }], type);
      assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'notice', user: UID, tg: TG, ...extra }], type);
      assert.equal(r.jobs[0].ctx.src, 'applepay', type);
      assert.deepEqual(r.jobs[0].ctx.cats, [], type);
      for (const n of ['svc_auto_record', 'svc_auto_category', 'svc_bot_categories', 'svc_auto_event', 'svc_auto_sample_opt']) {
        assert.equal(f.callsTo(n).length, 0, `${type} ${n}`);
      }
      assertCleanLogs(r.logs, type, [...AP_NEVER, 'SGD', '10.00']);
    }
  });

  test(`${label}：Apple Pay：退款／外币／看不懂 claim 回 dup → 不交背景、不存样本（同一则重送不会提醒两次）；gone → 照 why 写 event（applepay）；claim 出错 → 'error'`, async () => {
    for (const [type, fields] of AP_NOTICES) {
      const f = apRoutes({ begin: beginWith({ keep_samples: true }), claim: () => jsonRes(200, { status: 'dup' }) });
      const r = await run(noteW(fields), f);
      assertOk(r, type);
      assert.equal(f.callsTo('svc_auto_claim').length, 1, type);
      assert.equal(r.jobs.length, 0, type);
      assert.equal(f.callsTo('svc_auto_sample_opt').length, 0, type);
      assert.equal(f.callsTo('svc_auto_event').length, 0, type);
    }
    for (const [claim, kinds] of [
      [() => jsonRes(200, { status: 'gone', why: 'no_tg' }), ['no_tg']],
      [() => jsonRes(200, { status: 'gone', why: 'paused' }), ['paused']],
      [() => jsonRes(200, { status: 'gone', why: 'no_key' }), []],
      [() => jsonRes(500, { code: '55P03' }), ['error']],
    ]) {
      const f = apRoutes({ claim, begin: beginWith({ keep_samples: true }) });
      const r = await run(noteW(AP_NOTICES[0][1]), f);
      assert.deepEqual(bodiesOf(f, 'svc_auto_event'), kinds.map((k) => ({ p_user: UID, p_src: 'applepay', p_kind: k, p_src_raw: null })));
      assert.equal(r.jobs.length, 0);
      assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    }
  });

  test(`${label}：Apple Pay：没有像钱的数字（卡片加好了）→ 只写 event 'unknown'（applepay）、不 claim、不记、不交背景、不存样本`, async () => {
    assert.equal(wpParse(AP_NONE).type, 'none');
    const f = apRoutes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
    const r = await run(noteW(AP_NONE), f);
    assertOk(r, 'none');
    assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'applepay', p_kind: 'unknown', p_src_raw: null }]);
    assert.deepEqual(apRpcNames(f), ['svc_auto_begin', 'svc_auto_event']);
    assert.equal(r.jobs.length, 0);
  });

  // 第一批 Task 4b ①（用户 12-14 答第 12 题）：金额 0.00 的钱包通知（加卡验证）静静略过＝照 none；
  // 来源不认得那条路（带 ti／st 的 unsupported 样本）也一样不存样本
  test(`${label}：Apple Pay：金额 0.00（加卡验证）→ 照 none 只写 event 'unknown'（applepay）、不 claim、不记、不交背景、不存样本；来源不认得带 ti／st 的 0 元也不存样本（用户 12-14 第 12 题）`, async () => {
    const zero = { ti: AP_CARD, st: 'FAKE SHOP', t: 'MYR 0.00' };
    assert.equal(wpParse(zero).type, 'none');
    const f = apRoutes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
    const r = await run(noteW(zero), f);
    assertOk(r, '0 元');
    assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'applepay', p_kind: 'unknown', p_src_raw: null }]);
    assert.equal(f.callsTo('svc_auto_claim').length, 0);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    assert.deepEqual(apRpcNames(f), ['svc_auto_begin', 'svc_auto_event']);
    assert.equal(r.jobs.length, 0);
    assert.deepEqual(r.logs, []);
    const f2 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW(zero, { src: 'FakeBank' }), f2);
    assert.deepEqual(eventKinds(f2), ['unsupported']);
    assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0);
  });

  test(`${label}：来源不认得但带了 ti／st（FakeBank）→ 照旧 'unsupported'；样本存「标题／副标题／正文」三段（result 'unsupported'）；拆出来没有像钱的数字、像验证码的不存；ti／st 不是字串当没带（照旧只存 t）`, async () => {
    const f = routes({ begin: beginWith({ keep_samples: true }) });
    const r = await run(noteW(AP_FIELDS, { src: 'FakeBank' }), f);
    assertOk(r, 'FakeBank＋ti／st');
    assert.equal(bodiesOf(f, 'svc_auto_begin')[0].p_src, null);
    assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: null, p_kind: 'unsupported', p_src_raw: 'FakeBank' }]);
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt'), [{
      p_user: UID, p_src: null, p_text: wpSampleText(AP_FIELDS), p_at: new Date(AT_SEC * 1000).toISOString(), p_result: 'unsupported', p_src_raw: 'FakeBank',
    }]);
    assert.equal(bodiesOf(f, 'svc_auto_sample_opt')[0].p_text, '标题：FAKEBANK\n副标题：FAKE SHELL\n正文：MYR 43.15');
    assert.deepEqual(apRpcNames(f), ['svc_auto_begin', 'svc_auto_event', 'svc_auto_sample_opt']);
    assert.equal(r.jobs.length, 0);
    assertCleanLogs(r.logs, 'FakeBank＋ti／st', AP_NEVER);
    // 只带 ti（没有副标题）也算带了
    const f2 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW({ ti: AP_CARD, t: 'FAKE SHELL\nMYR 43.15' }, { src: 'FakeBank' }), f2);
    assert.equal(bodiesOf(f2, 'svc_auto_sample_opt')[0].p_text, '标题：FAKEBANK\n副标题：\n正文：FAKE SHELL\nMYR 43.15');
    // 拆出来是 none（没有像钱的数字）→ 不存（用户答 A9：只留有金额的）
    const f3 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW(AP_NONE, { src: 'FakeBank' }), f3);
    assert.deepEqual(eventKinds(f3), ['unsupported']);
    assert.equal(f3.callsTo('svc_auto_sample_opt').length, 0);
    // 正文像验证码 → 不存（拆出来有金额也一样）
    assert.equal(wpParse({ ti: AP_CARD, st: AP_SHOP, t: AP_OTPISH }).type, 'unsure');
    const f4 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW({ ti: AP_CARD, st: AP_SHOP, t: AP_OTPISH }, { src: 'FakeBank' }), f4);
    assert.deepEqual(eventKinds(f4), ['unsupported']);
    assert.equal(f4.callsTo('svc_auto_sample_opt').length, 0);
    // ti／st 不是字串 → 当没带：样本照旧只存 t
    const f5 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note(PAY2, { src: 'FakeBank', ti: 5, st: null }), f5);
    assert.equal(bodiesOf(f5, 'svc_auto_sample_opt')[0].p_text, PAY2);
  });

  test(`${label}：Apple Pay：正文像验证码、拆得出马币金额（unsure）→ 不记、先 claim、交背景「看不懂」提醒（applepay_unclear）、不写 'otp'、不存样本`, async () => {
    const fields = { ti: AP_CARD, st: AP_SHOP, t: AP_OTPISH };
    assert.equal(tngParse(AP_OTPISH).type, 'otp');   // 对照：同一套验证码规则认得出
    assert.equal(wpParse(fields).type, 'unsure');
    const f = apRoutes({ begin: beginWith({ keep_samples: true }), record: asked('big') });
    const r = await run(noteW(fields), f);
    assertOk(r, 'otp');
    // 主控 12-13 审核修正（I-1 做法 A）：像验证码但拆得出马币金额 → 不记、先 claim、交背景「看不懂」提醒（不写 'otp'）
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: apHash(fields, AT_SEC), p_window_sec: 172800 }]);
    assert.equal(f.callsTo('svc_auto_record').length, 0);
    assert.equal(f.callsTo('svc_auto_event').length, 0);
    assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'notice', user: UID, tg: TG, rmMinor: null, msg: 'applepay_unclear' }]);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    assertCleanLogs(r.logs, 'otp', [...AP_NEVER, '123456']);
  });

  test(`${label}：Apple Pay：ti／st 不是字串 → 当没带（照正文拆）；ti、st、t 任何一个超过 500 字 → event 'unknown'、不记；刚好 500 字照常`, async () => {
    const f = apRoutes();
    const r = await run(noteW({ ti: 5, st: { a: 1 }, t: 'FAKEBANK\nFAKE SHELL\nMYR 43.15' }), f);
    assertOk(r, 'ti／st 不是字串');
    const b = rec1(f);
    assert.deepEqual([b.p_mode, b.p_note, b.p_amount_minor], ['auto', AP_NOTE, 4315]);
    for (const fields of [
      { ti: 'K'.repeat(501), st: AP_SHOP, t: 'MYR 43.15' },
      { ti: AP_CARD, st: '甲'.repeat(501), t: 'MYR 43.15' },
      { ti: AP_CARD, st: AP_SHOP, t: '甲'.repeat(501) },
    ]) {
      const f2 = apRoutes({ begin: beginWith({ keep_samples: true }) });
      const r2 = await run(noteW(fields), f2);
      assertOk(r2, '太长');
      assert.deepEqual(bodiesOf(f2, 'svc_auto_event'), [{ p_user: UID, p_src: 'applepay', p_kind: 'unknown', p_src_raw: null }]);
      assert.deepEqual(apRpcNames(f2), ['svc_auto_begin', 'svc_auto_event']);
      assert.equal(r2.jobs.length, 0);
    }
    const f3 = apRoutes();
    await run(noteW({ ti: 'K'.repeat(500), st: 'S'.repeat(500), t: 'MYR 43.15' }), f3);
    const b3 = rec1(f3);
    assert.equal(b3.p_mode, 'auto');
    assert.equal(b3.p_note, 'S'.repeat(500));
  });

  test(`${label}：Apple Pay：试用期样本（applepay、三段原文、src 原字串）——pay／unsure／refund／foreign／unclear 照结果存、在 record／claim 之后；none、dup 不存；没 keep_samples 不存`, async () => {
    assert.equal(wpSampleText(AP_FIELDS), '标题：FAKEBANK\n副标题：FAKE SHELL\n正文：MYR 43.15');
    const cases = [[AP_FIELDS, 'pay'], [AP_UNSURE, 'unsure'], ...AP_NOTICES.map(([type, fields]) => [fields, type])];
    for (const [fields, result] of cases) {
      const f = apRoutes({ begin: beginWith({ keep_samples: true }) });
      await run(noteW(fields, { src: '钱包' }), f);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt'), [{
        p_user: UID, p_src: 'applepay', p_text: wpSampleText(fields), p_at: new Date(AT_SEC * 1000).toISOString(), p_result: result, p_src_raw: '钱包',
      }], result);
      const names = apRpcNames(f);
      const before = result === 'pay' || result === 'unsure' ? 'svc_auto_record' : 'svc_auto_claim';
      assert.ok(names.indexOf(before) >= 0 && names.indexOf('svc_auto_sample_opt') > names.indexOf(before), names.join());
      const f2 = apRoutes();
      await run(noteW(fields), f2);
      assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0, `${result} 没 keep_samples`);
    }
    const f3 = apRoutes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW(AP_NONE), f3);
    assert.equal(f3.callsTo('svc_auto_sample_opt').length, 0, 'none 不存');
    const f4 = apRoutes({ begin: beginWith({ keep_samples: true }), record: () => jsonRes(200, { status: 'dup' }) });
    await run(noteW(AP_FIELDS), f4);
    assert.equal(f4.callsTo('svc_auto_sample_opt').length, 0, 'dup 不存');
  });

  // ---- Task 3 审核修正 ----

  // 审核 I-1：Apple Pay 的正文可以是空字串（卡名、店名、金额可能全在标题、副标题）：t ≤ 500 字（可以是 0）、
  // ti／st 照旧各 ≤ 500 字、三格合起来至少一行，才往下拆；TNG 与「不认得的来源」照旧要正文 1–500 字
  test(`${label}：Apple Pay：正文 t 是空字串也照拆（金额在副标题第二行 → 照样直接记）；三格合起来一行都没有 → 只写 event 'unknown'、不记、不存样本；t 501 字照旧 'unknown'；TNG、不认得的来源照旧要正文`, async () => {
    const fields = { ti: AP_CARD, st: 'FAKE SHELL\nMYR 43.15', t: '' };
    assert.deepEqual(wpParse(fields), { type: 'pay', amountMinor: 4315, merchant: AP_SHOP, card: AP_CARD });   // 对照：拆法是直接记
    const f = apRoutes({ begin: beginWith({ keep_samples: true }) });
    const r = await run(noteW(fields, { src: '钱包' }), f);
    assertOk(r, 't 空');
    const b = rec1(f);
    assert.deepEqual(
      [b.p_mode, b.p_note, b.p_amount_minor, b.p_src, b.p_category_id, b.p_hash],
      ['auto', AP_NOTE, 4315, 'applepay', AP_CAT_ID, apHash(fields, AT_SEC)]);
    assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded']);
    assert.equal(bodiesOf(f, 'svc_auto_sample_opt')[0].p_text, '标题：FAKEBANK\n副标题：FAKE SHELL\nMYR 43.15\n正文：');
    assertCleanLogs(r.logs, 't 空', AP_NEVER);
    // 三格都空、只有空白、只送空的正文 → 一行都没有 → 'unknown'（不记、不 claim、不存样本）
    for (const empty of [{ ti: '', st: '', t: '' }, { t: '' }, { ti: ' ', st: '\n', t: ' ' }]) {
      const k = JSON.stringify(empty);
      const f2 = apRoutes({ begin: beginWith({ keep_samples: true }) });
      const r2 = await run(noteW(empty, { src: '钱包' }), f2);
      assertOk(r2, k);
      assert.deepEqual(bodiesOf(f2, 'svc_auto_event'), [{ p_user: UID, p_src: 'applepay', p_kind: 'unknown', p_src_raw: null }], k);
      assert.deepEqual(apRpcNames(f2), ['svc_auto_begin', 'svc_auto_event'], k);
      assert.equal(r2.jobs.length, 0, k);
    }
    // 正文 501 字：标题、副标题自己拆得出来也一样 'unknown'（长度先挡）
    const f3 = apRoutes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW({ ...fields, t: '甲'.repeat(501) }, { src: '钱包' }), f3);
    assert.deepEqual(eventKinds(f3), ['unknown']);
    assert.deepEqual(apRpcNames(f3), ['svc_auto_begin', 'svc_auto_event']);
    // TNG 来源：正文空的照旧 'unknown'（ti／st 不看）
    const f4 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(note('', { ti: AP_CARD, st: 'FAKE SHELL\nMYR 43.15' }), f4);
    assert.deepEqual(eventKinds(f4), ['unknown']);
    assert.equal(f4.callsTo('svc_auto_record').length, 0);
    assert.equal(f4.callsTo('svc_auto_sample_opt').length, 0);
    // 不认得的来源：正文空的照旧不存样本（只写 'unsupported'）
    const f5 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW(fields, { src: 'FakeBank' }), f5);
    assert.deepEqual(eventKinds(f5), ['unsupported']);
    assert.equal(f5.callsTo('svc_auto_sample_opt').length, 0);
  });

  // 审核 M-3：存样本前的验证码检查看三段接起来（wpDedupeText），不只看正文：验证码字样、数字可能分在标题、副标题
  test(`${label}：Apple Pay：验证码字样或数字在标题／副标题（三段接起来才像验证码）、有马币金额 → 不记、改发「看不懂」提醒、不存样本；不认得的来源带 ti／st 也一样不存`, async () => {
    const cases = [
      { ti: AP_CARD, st: 'OTP 123456', t: 'MYR 43.15' },       // 字样＋数字在副标题、金额在正文
      { ti: 'FAKEBANK OTP', st: '123456', t: 'MYR 43.15' },    // 字样在标题、数字在副标题
      { ti: AP_CARD, st: '验证码', t: '123456\nMYR 43.15' },    // 字样在副标题、数字在正文
    ];
    for (const fields of cases) {
      const k = JSON.stringify(fields);
      assert.notEqual(tngParse(fields.t).type, 'otp', k);             // 对照：只看正文认不出
      assert.equal(tngParse(wpDedupeText(fields)).type, 'otp', k);    // 三段接起来认得出
      assert.notEqual(wpParse(fields).type, 'none', k);               // 有金额：不是因为 none 才不存
      const f = apRoutes({ begin: beginWith({ keep_samples: true }) });
      const r = await run(noteW(fields, { src: '钱包' }), f);
      assertOk(r, k);
      assert.equal(f.callsTo('svc_auto_record').length, 0, k);        // 像验证码不记（Step 0）
      // 主控 12-13 审核修正（I-1 做法 A）：有马币金额 → 不写 'otp'，改先 claim、交背景「看不懂」提醒
      assert.deepEqual(eventKinds(f), [], k);
      assert.equal(f.callsTo('svc_auto_claim').length, 1, k);
      assert.deepEqual(r.jobs.map((j) => j.job.msg), ['applepay_unclear'], k);
      assert.equal(f.callsTo('svc_auto_sample_opt').length, 0, k);
      assertCleanLogs(r.logs, k, [...AP_NEVER, '123456']);
      const f2 = routes({ begin: beginWith({ keep_samples: true }) });
      await run(noteW(fields, { src: 'FakeBank' }), f2);
      assert.deepEqual(eventKinds(f2), ['unsupported'], k);
      assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0, k);
    }
    // 对照：同样排法、有数字但没有验证码字样 → 照存
    const ok = { ti: AP_CARD, st: 'FAKE SHELL 123456', t: 'MYR 43.15' };
    assert.notEqual(tngParse(wpDedupeText(ok)).type, 'otp');
    const f3 = apRoutes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW(ok, { src: '钱包' }), f3);
    assert.equal(f3.callsTo('svc_auto_sample_opt').length, 1);
    const f4 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW(ok, { src: 'FakeBank' }), f4);
    assert.equal(f4.callsTo('svc_auto_sample_opt').length, 1);
  });

  // ---- 第一批 Task 4 Step 0（主控 12-13 裁定）＋审核修正（I-1，主控选做法 A）：Apple Pay 三段（标题 ti、副标题 st、正文 t）
  // 里有像验证码的（anOtpish：三段接起来看、正文单独也看，同 TNG 的规则）一律不记、不存样本：
  //   拆得出马币金额（pay／unsure／refund）、外币或看不懂（foreign／unclear）→ 先 claim（new 才往下），交背景「看不懂」提醒（notice、msg 'applepay_unclear'、
  //     rmMinor null：不带店名、卡名、数字）。验证码规则会误中真付款（店名里有 KOD／TAC／OTP 又有 4–8 位数字），不能默默丢掉
  //     只有外币或看不懂（foreign／unclear）也一样发「看不懂」（主控 12-13 裁定，不让误中的外币付款默默消失）
  //   拆不出任何像钱的东西（none）→ 照 TNG 只写 event 'otp'（applepay），不 claim、不交背景 ----
  const AP_OTP_NEVER = [...AP_NEVER, '123456', '654321', '1500', '1234', '2020', 'KOD', 'TAC', 'OTP', 'CAFE', 'SHOP', 'SGD', '10.00'];
  const apOtpUnclear = async (fields, k) => {
    assert.ok(tngParse(wpDedupeText(fields)).type === 'otp' || tngParse(fields.t).type === 'otp', `${k}：对照：同一套验证码规则认得出`);
    const p = wpParse(fields);
    assert.notEqual(p.type, 'none', `${k}：对照：拆得出像钱的东西（${p.type}）`);
    const f = apRoutes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
    const r = await run(noteW(fields, { src: '钱包' }), f);
    assertOk(r, k);
    assert.equal(f.callsTo('svc_auto_record').length, 0, `${k}：不记`);
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: apHash(fields, AT_SEC), p_window_sec: 172800 }], `${k}：先 claim`);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0, `${k}：不存样本`);
    assert.deepEqual(apRpcNames(f), ['svc_auto_begin', 'svc_auto_claim'], `${k}：不建分类、不读分类、不写 event`);
    assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'notice', user: UID, tg: TG, rmMinor: null, msg: 'applepay_unclear' }], k);
    assert.equal(r.jobs[0].ctx.src, 'applepay', k);
    const handed = JSON.stringify(r.jobs[0].job);
    for (const s of AP_OTP_NEVER) assert.ok(!handed.includes(s), `${k}：交给背景的不能含 ${s}`);
    assertCleanLogs(r.logs, k, AP_OTP_NEVER);
  };
  const apOtpOnly = async (fields, k) => {
    assert.ok(tngParse(wpDedupeText(fields)).type === 'otp' || tngParse(fields.t).type === 'otp', `${k}：对照：同一套验证码规则认得出`);
    const f = apRoutes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
    const r = await run(noteW(fields, { src: '钱包' }), f);
    assertOk(r, k);
    assert.equal(f.callsTo('svc_auto_record').length, 0, `${k}：不记`);
    assert.equal(f.callsTo('svc_auto_claim').length, 0, `${k}：不 claim`);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0, `${k}：不存样本`);
    assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'applepay', p_kind: 'otp', p_src_raw: null }], k);
    assert.deepEqual(apRpcNames(f), ['svc_auto_begin', 'svc_auto_event'], k);
    assert.equal(r.jobs.length, 0, k);
    assertCleanLogs(r.logs, k, [...AP_NEVER, '123456', '654321']);
  };
  // 对照：同样排法、拿掉验证码字样（数字留着）→ 照样处理（叫一次 record），确认上面是验证码规则挡的
  const apStillRecords = async (fields, k) => {
    assert.notEqual(tngParse(wpDedupeText(fields)).type, 'otp', k);
    assert.notEqual(tngParse(fields.t).type, 'otp', k);
    const f = apRoutes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW(fields, { src: '钱包' }), f);
    assert.equal(rec1(f).p_src, 'applepay', k);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 1, k);
  };

  test(`${label}：Apple Pay（Step 0）：标题 ti 像验证码、拆得出金额（直接记那种）→ 不记、改发「看不懂」提醒、不存样本`, async () => {
    for (const ti of ['FAKEBANK OTP 123456', 'FAKEBANK 验证码 123456']) {
      const fields = { ti, st: AP_SHOP, t: 'MYR 43.15' };
      assert.equal(wpParse(fields).type, 'pay', ti);   // 对照：以前会直接记
      await apOtpUnclear(fields, ti);
    }
    await apStillRecords({ ti: 'FAKEBANK 123456', st: AP_SHOP, t: 'MYR 43.15' }, '对照 ti');
  });

  test(`${label}：Apple Pay（Step 0）：副标题 st 是真验证码、带金额（{ ti: 'FAKEBANK', st: 'OTP 123456', t: 'MYR 43.15' } 等；退款也算）→ 不记、改发「看不懂」提醒、不存样本`, async () => {
    for (const st of ['OTP 123456', '验证码 123456']) {
      const fields = { ti: AP_CARD, st, t: 'MYR 43.15' };
      assert.equal(wpParse(fields).type, 'pay', st);   // 对照：以前会直接记，备注「OTP 123456 · FAKEBANK」
      await apOtpUnclear(fields, st);
    }
    // 拆出来是退款（有马币金额）也一样发「看不懂」，不发退款那句
    const refundOtp = { ti: AP_CARD, st: 'OTP 123456', t: '-MYR 43.15' };
    assert.equal(wpParse(refundOtp).type, 'refund');
    await apOtpUnclear(refundOtp, '退款＋验证码');
    await apStillRecords({ ti: AP_CARD, st: 'FAKE SHELL 123456', t: 'MYR 43.15' }, '对照 st');
  });

  test(`${label}：Apple Pay（Step 0）：正文 t 像验证码、拆得出金额（先问那种）→ 不记、改发「看不懂」提醒、不存样本`, async () => {
    for (const t of [AP_OTPISH, '验证码 123456\nMYR 43.15', 'TAC 654321\nMYR 43.15']) {
      const fields = { ti: AP_CARD, st: AP_SHOP, t };
      assert.equal(wpParse(fields).type, 'unsure', t);   // 对照：以前会先问
      await apOtpUnclear(fields, t);
    }
    await apStillRecords({ ti: AP_CARD, st: AP_SHOP, t: 'MYR 43.15 123456' }, '对照 t');
  });

  test(`${label}：Apple Pay（审核修正 I-1）：像验证码、拆不出任何像钱的东西（none）→ 照 TNG 只写 event 'otp'、不 claim、不记、不存样本、不交背景`, async () => {
    // 没有金额的验证码通知：以前是 'unknown'，Step 0 起照 TNG 写 'otp'
    const otpOnly = { ti: AP_CARD, t: OTP };
    assert.equal(wpParse(otpOnly).type, 'none');
    await apOtpOnly(otpOnly, 'OTP 没有金额');
    // 审核 M-6(a)：验证码在副标题、正文是空的；正文是没有小数的外币（不算像钱）→ 也是 none
    for (const t of ['', 'JPY 1,000']) {
      const fields = { ti: AP_CARD, st: 'OTP 123456', t };
      assert.equal(wpParse(fields).type, 'none', `正文「${t}」`);
      await apOtpOnly(fields, `st 验证码、正文「${t}」`);
    }
  });

  // 主控 12-13 裁定（Task 4 审核修正后实作者疑虑①）：像验证码、只有外币或看不懂（foreign／unclear）也不能默默丢掉
  // （店名误中验证码规则的外币付款，例「FAKE KOD CAFE」＋SGD 1500.00）→ 同样先 claim、发「看不懂」提醒
  test(`${label}：Apple Pay（主控裁定）：像验证码、只有外币或看不懂（foreign／unclear）→ 不记、先 claim、改发「看不懂」提醒、不存样本`, async () => {
    for (const [t, type] of [['SGD 10.00', 'foreign'], ['43.15 MYR', 'unclear']]) {
      const fields = { ti: AP_CARD, st: 'OTP 123456', t };
      assert.equal(wpParse(fields).type, type, t);
      await apOtpUnclear(fields, t);
    }
    const kodSgd = { ti: AP_CARD, st: 'FAKE KOD CAFE', t: 'SGD 1500.00' };
    assert.equal(wpParse(kodSgd).type, 'foreign');
    await apOtpUnclear(kodSgd, 'KOD CAFE＋SGD');
  });

  // 审核 I-1 点名的误中例子（店名里有 KOD／TAC／OTP，三段接起来又有 4–8 位数字）：以前 Step 0 会默默丢掉，现在发「看不懂」
  test(`${label}：Apple Pay（审核修正 I-1）：店名「FAKE KOD CAFE」、金额 MYR 1500.00（KOD 接 1500）→ 不记、改发「看不懂」提醒、不存样本`, async () => {
    await apOtpUnclear({ ti: AP_CARD, st: 'FAKE KOD CAFE', t: 'MYR 1500.00' }, 'KOD CAFE');
    await apStillRecords({ ti: AP_CARD, st: 'FAKE CAFE', t: 'MYR 1500.00' }, '对照 CAFE');
  });

  test(`${label}：Apple Pay（审核修正 I-1）：卡名「FAKEBANK 1234」、店名「TAC FAKE SHOP」（1234 接 TAC）→ 不记、改发「看不懂」提醒、不存样本`, async () => {
    await apOtpUnclear({ ti: 'FAKEBANK 1234', st: 'TAC FAKE SHOP', t: 'MYR 43.15' }, 'TAC SHOP');
    await apStillRecords({ ti: 'FAKEBANK 1234', st: 'FAKE SHOP', t: 'MYR 43.15' }, '对照 SHOP');
  });

  test(`${label}：Apple Pay（审核修正 I-1）：店名「FAKE OTP SHOP 2020」（OTP 接 2020）→ 不记、改发「看不懂」提醒、不存样本`, async () => {
    await apOtpUnclear({ ti: AP_CARD, st: 'FAKE OTP SHOP 2020', t: 'MYR 43.15' }, 'OTP SHOP');
    await apStillRecords({ ti: AP_CARD, st: 'FAKE SHOP 2020', t: 'MYR 43.15' }, '对照 SHOP 2020');
  });

  test(`${label}：Apple Pay（审核修正 I-1）：像验证码、有金额，claim 回 dup → 不交背景、不存样本、不写 event；gone → 照 why 写 event（applepay）；claim 出错 → 'error'`, async () => {
    const fields = { ti: AP_CARD, st: 'OTP 123456', t: 'MYR 43.15' };
    const f = apRoutes({ begin: beginWith({ keep_samples: true }), claim: () => jsonRes(200, { status: 'dup' }) });
    const r = await run(noteW(fields), f);
    assertOk(r, 'dup');
    assert.equal(f.callsTo('svc_auto_claim').length, 1);
    assert.equal(r.jobs.length, 0);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    assert.equal(f.callsTo('svc_auto_record').length, 0);
    assert.equal(f.callsTo('svc_auto_event').length, 0);
    for (const [claim, kinds] of [
      [() => jsonRes(200, { status: 'gone', why: 'no_tg' }), ['no_tg']],
      [() => jsonRes(200, { status: 'gone', why: 'paused' }), ['paused']],
      [() => jsonRes(200, { status: 'gone', why: 'no_key' }), []],
      [() => jsonRes(500, { code: '55P03' }), ['error']],
    ]) {
      const f2 = apRoutes({ claim, begin: beginWith({ keep_samples: true }) });
      const r2 = await run(noteW(fields), f2);
      assert.deepEqual(bodiesOf(f2, 'svc_auto_event'), kinds.map((k) => ({ p_user: UID, p_src: 'applepay', p_kind: k, p_src_raw: null })));
      assert.equal(r2.jobs.length, 0);
      assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0);
      assert.equal(f2.callsTo('svc_auto_record').length, 0);
      assertCleanLogs(r2.logs, 'claim', AP_OTP_NEVER);
    }
  });

  // 第一批 Task 4b ③（用户 12-14 答第 16 题「要」）：像验证码、又拆得出像钱的东西（第 15 题那种）→ claim 回 new 之后
  // 日志写一行固定字（不带任何内容；一则通知只写一行，快捷指令重送、dup 不写）；用 console.log（不是错误）。
  // 日志绝不出现「验证码」「OTP」「TAC」「KOD」：assertCleanLogs（禁「验证码」）与 AP_OTP_NEVER（禁 OTP／KOD／TAC）照旧
  const AP_OTP_LOG = '[auto-notify] applepay: 像一次性密码，不记';
  test(`${label}：Apple Pay：像验证码、拆得出像钱的东西 → claim 回 new 之后日志刚好一行「[auto-notify] applepay: 像一次性密码，不记」；dup、gone、claim 出错、像验证码但拆不出像钱的、一般付款与提醒、TNG 验证码、来源不认得都没有这行（用户 12-14 第 16 题）`, async () => {
    const yes = [
      { ti: AP_CARD, st: 'OTP 123456', t: 'MYR 43.15' },            // 拆出来是 pay
      { ti: AP_CARD, st: AP_SHOP, t: AP_OTPISH },                   // unsure
      { ti: AP_CARD, st: 'OTP 123456', t: '-MYR 43.15' },           // refund
      { ti: AP_CARD, st: 'OTP 123456', t: 'SGD 10.00' },            // foreign
      { ti: AP_CARD, st: 'OTP 123456', t: '43.15 MYR' },            // unclear
      { ti: AP_CARD, st: 'FAKE KOD CAFE', t: 'MYR 1500.00' },       // 店名误中验证码规则
      { ti: 'FAKEBANK 1234', st: 'TAC FAKE SHOP', t: 'MYR 43.15' },
    ];
    for (const fields of yes) {
      const k = JSON.stringify(fields);
      assert.notEqual(wpParse(fields).type, 'none', k);
      const f = apRoutes({ begin: beginWith({ keep_samples: true }) });
      const r = await run(noteW(fields), f);
      assertOk(r, k);
      assert.equal(f.callsTo('svc_auto_claim').length, 1, k);
      assert.deepEqual(r.logs, [AP_OTP_LOG], k);
      assertCleanLogs(r.logs, k, AP_OTP_NEVER);
    }
    // 同一则重送（claim 回 dup）、gone、claim 出错 → 没有这行
    for (const [claim, what, want] of [
      [() => jsonRes(200, { status: 'dup' }), 'dup', []],
      [() => jsonRes(200, { status: 'gone', why: 'paused' }), 'gone', []],
      [() => jsonRes(500, { code: '55P03' }), '出错', null],
    ]) {
      const f = apRoutes({ claim });
      const r = await run(noteW(yes[0]), f);
      assert.equal(f.callsTo('svc_auto_claim').length, 1, what);
      assert.ok(!r.logs.includes(AP_OTP_LOG), what);
      if (want !== null) assert.deepEqual(r.logs, want, what);
    }
    // 像验证码但拆不出像钱的东西（只写 event 'otp'）→ 没有这行
    for (const fields of [{ ti: AP_CARD, t: OTP }, { ti: AP_CARD, st: 'OTP 123456', t: '' }]) {
      assert.equal(wpParse(fields).type, 'none');
      const f = apRoutes();
      const r = await run(noteW(fields), f);
      assert.deepEqual(eventKinds(f), ['otp']);
      assert.deepEqual(r.logs, []);
    }
    // 一般付款、先问、退款／外币／看不懂（不像验证码）→ 没有这行
    for (const fields of [AP_FIELDS, AP_UNSURE, ...AP_NOTICES.map(([, x]) => x)]) {
      const r = await run(noteW(fields), apRoutes());
      assert.deepEqual(r.logs, [], JSON.stringify(fields));
    }
    // TNG 验证码（照旧只写 event 'otp'）、来源不认得带 ti／st 又像验证码 → 没有这行
    const fT = routes();
    const rT = await run(note(OTP), fT);
    assert.deepEqual(eventKinds(fT), ['otp']);
    assert.deepEqual(rT.logs, []);
    const fU = routes({ begin: beginWith({ keep_samples: true }) });
    const rU = await run(noteW(yes[0], { src: 'FakeBank' }), fU);
    assert.deepEqual(eventKinds(fU), ['unsupported']);
    assert.deepEqual(rU.logs, []);
  });

  // 审核 I-3：没带 at（或不带秒、看不懂、太旧）→ 跟 TNG 一样：30 秒、hash 不含时间、日期用现在的马来西亚当天
  test(`${label}：Apple Pay：没带 at、at 不带秒、看不懂、太旧 → p_window_sec 30、hash 不含时间（autoDedupeHash(…, null)）、日期用现在的马来西亚当天；先问、提醒的 claim 也一样`, async () => {
    const noAtHash = await autoDedupeHash(wpDedupeText(AP_FIELDS), null);
    assert.equal(apHash(AP_FIELDS, null), noAtHash);   // 测试辅助跟真正的算法对得上
    assert.notEqual(noAtHash, apHash(AP_FIELDS, AT_SEC));
    for (const at of [undefined, '2026-12-01T11:59+08:00', 'yesterday', '2026-11-27T11:59:30+08:00']) {
      const k = String(at);
      const f = apRoutes();
      await run(noteW(AP_FIELDS, { at }), f);
      const b = rec1(f);
      assert.deepEqual([b.p_window_sec, b.p_hash, b.p_occurred_on], [30, noAtHash, '2026-12-01'], k);
      const f2 = apRoutes({ record: asked('big') });
      await run(noteW(AP_UNSURE, { at }), f2);
      const b2 = rec1(f2);
      assert.deepEqual([b2.p_mode, b2.p_window_sec, b2.p_hash], ['ask', 30, apHash(AP_UNSURE, null)], k);
      const f3 = apRoutes();
      await run(noteW(AP_NOTICES[0][1], { at }), f3);
      assert.deepEqual(bodiesOf(f3, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: apHash(AP_NOTICES[0][1], null), p_window_sec: 30 }], k);
    }
    // 跨日：现在 2026-12-01 00:00:20（马来西亚；UTC 还是 11-30）、没带 at → 账的日期、ctx.today 都是马来西亚的 12-01
    const f4 = apRoutes();
    const r4 = await run(noteW(AP_FIELDS, { at: undefined }), f4, { nowSec: () => XDAY_NOW });
    assert.equal(rec1(f4).p_occurred_on, '2026-12-01');
    assert.equal(r4.jobs[0].ctx.today, '2026-12-01');
  });

  // 审核 M-4：ti／st 是空字串也算「带了」（不认得的来源存三段样本那条路）
  test(`${label}：来源不认得（FakeBank）：ti 是空字串、st 是空字串也各算带了 → 样本存「标题／副标题／正文」三段；都没带 → 照旧只存正文`, async () => {
    const t = 'FAKE SHELL\nMYR 43.15';
    for (const [fields, name] of [[{ ti: '', t }, 'ti 空字串'], [{ st: '', t }, 'st 空字串']]) {
      const f = routes({ begin: beginWith({ keep_samples: true }) });
      const r = await run(noteW(fields, { src: 'FakeBank' }), f);
      assertOk(r, name);
      assert.deepEqual(eventKinds(f), ['unsupported'], name);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => [x.p_text, x.p_result]),
        [['标题：\n副标题：\n正文：FAKE SHELL\nMYR 43.15', 'unsupported']], name);
    }
    const f2 = routes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW({ t }, { src: 'FakeBank' }), f2);
    assert.deepEqual(bodiesOf(f2, 'svc_auto_sample_opt').map((x) => x.p_text), [t]);
  });

  test(`${label}：Apple Pay：暂停中、没连 Telegram → 跟 TNG 一样的 event（applepay）；超过次数 → begin applepay、warn 时交 limit_warn（ctx.src applepay）；读分类回 null → 'no_tg'；record 出错 → 'error'`, async () => {
    for (const [o, kind] of [[{ paused: 'user' }, 'paused'], [{ paused: 'tg_blocked' }, 'paused'], [{ tg: null }, 'no_tg']]) {
      const f = apRoutes({ begin: beginWith({ ...o, keep_samples: true }) });
      const r = await run(noteW(AP_FIELDS), f);
      assertOk(r, kind);
      assert.equal(bodiesOf(f, 'svc_auto_begin')[0].p_src, 'applepay');
      assert.deepEqual(bodiesOf(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'applepay', p_kind: kind, p_src_raw: null }]);
      assert.deepEqual(apRpcNames(f), ['svc_auto_begin', 'svc_auto_event']);
      assert.equal(r.jobs.length, 0);
    }
    const f2 = apRoutes({ begin: beginWith({ limited: true, warn: true }) });
    const r2 = await run(noteW(AP_FIELDS), f2);
    assertOk(r2, 'limited');
    assert.deepEqual(bodiesOf(f2, 'svc_auto_begin'), [{ p_key_hash: sha256(AKEY), p_test: false, p_src: 'applepay' }]);
    assert.equal(apRpcNames(f2).length, 1);
    assert.deepEqual(r2.jobs.map((j) => j.job), [{ kind: 'limit_warn', tg: TG }]);
    assert.equal(r2.jobs[0].ctx.src, 'applepay');
    const f3 = apRoutes({ cats: () => jsonRes(200, null) });
    const r3 = await run(noteW(AP_FIELDS), f3);
    assert.deepEqual(bodiesOf(f3, 'svc_auto_event'), [{ p_user: UID, p_src: 'applepay', p_kind: 'no_tg', p_src_raw: null }]);
    assert.equal(f3.callsTo('svc_auto_record').length, 0);
    assert.equal(r3.jobs.length, 0);
    const f4 = apRoutes({ record: () => jsonRes(500, { code: '55P03' }) });
    const r4 = await run(noteW(AP_FIELDS), f4);
    assert.deepEqual(bodiesOf(f4, 'svc_auto_event'), [{ p_user: UID, p_src: 'applepay', p_kind: 'error', p_src_raw: null }]);
    assert.equal(r4.jobs.length, 0);
  });

  test(`${label}：Apple Pay：所有路径一律 200 {ok:true}；日志不含原文、假卡名、假店名、MYR、金额`, async () => {
    const scenarios = [
      [noteW(AP_FIELDS), {}],
      [noteW(AP_FIELDS, { src: '钱包' }), { begin: beginWith({ keep_samples: true }) }],
      [noteW(AP_FIELDS), { record: asked('big') }],
      [noteW(AP_FIELDS), { record: asked('similar', OLD_TX) }],
      [noteW(AP_FIELDS), { record: () => jsonRes(500, { code: '55P03' }) }],
      [noteW(AP_FIELDS), { record: () => jsonRes(200, { status: 'gone', why: 'weird' }) }],
      [noteW(AP_FIELDS), { cats: () => jsonRes(500, {}) }],
      [noteW(AP_FIELDS), { cat: () => jsonRes(500, {}) }],
      [noteW(AP_FIELDS), { cat: () => jsonRes(200, { id: AP_CAT_ID, name: '', kind: 'expense', sort: 1, deleted: false }) }],
      [noteW(AP_FIELDS), { begin: beginWith({ keep_samples: true }), sample: () => jsonRes(500, {}) }],
      [noteW(AP_UNSURE), {}],
      ...AP_NOTICES.map(([, fields]) => [noteW(fields), {}]),
      [noteW(AP_NOTICES[0][1]), { claim: () => jsonRes(500, {}) }],
      [noteW(AP_NONE), {}],
      [noteW({ ...AP_FIELDS, t: AP_OTPISH }), { begin: beginWith({ keep_samples: true }) }],
      [noteW(AP_FIELDS, { src: 'FakeBank' }), { begin: beginWith({ keep_samples: true }), sample: () => jsonRes(500, {}) }],
      [noteW(AP_FIELDS), { begin: beginWith({ paused: 'user' }) }],
      [noteW(AP_FIELDS), { begin: beginWith({ limited: true, warn: true }) }],
      [noteW(AP_FIELDS), { begin: () => jsonRes(500, { code: '55P03' }) }],
    ];
    const allLogs = [];
    for (const [body, o] of scenarios) {
      const r = await run(body, apRoutes(o));
      assertOk(r, JSON.stringify(body.t) + ' ' + Object.keys(o).join());
      allLogs.push(...r.logs);
    }
    assert.ok(allLogs.length >= 6, '出错的路径要真的写了日志才算查过：' + allLogs.length);
    assertCleanLogs(allLogs, 'Apple Pay 全部路径', [...AP_NEVER, AP_NOTE, 'SGD', '10.00', '123456', '钱包', 'Wallet', '卡片', AT]);
  });

  test(`${label}：TNG 来源带了 ti／st → 照 TNG 走、ti／st 不看（record 跟不带时一模一样）`, async () => {
    const f = routes();
    await run(note(PAY2), f);
    const f2 = routes();
    const r2 = await run(note(PAY2, { ti: AP_CARD, st: AP_SHOP }), f2);
    assert.equal(bodiesOf(f2, 'svc_auto_begin')[0].p_src, 'tng');
    assert.deepEqual(bodiesOf(f2, 'svc_auto_record'), bodiesOf(f, 'svc_auto_record'));
    assert.equal(bodiesOf(f2, 'svc_auto_record')[0].p_note, 'FAKE KOPI SDN BHD');
    assert.deepEqual(bodiesOf(f2, 'svc_auto_category'), [{ p_user: UID, p_id: CAT_ID, p_name: CAT_NAME, p_icon: CAT_ICON }]);
    assert.equal(r2.jobs[0].ctx.src, 'tng');
  });

  // ======================= TNG 充话费（第二批 Task 11）=======================
  // 同步段交出去的 job 接着交给真的背景（mod.anBackground）跑，看 bot 讯息逐字：ctx 照同步段给的，只换 fetch（sendMessage、notified 假的）与 sleep
  const topupBg = async ({ job, ctx }, send = () => jsonRes(200, { ok: true, result: { message_id: 77 } })) => {
    const bf = fakeFetch([
      ['/sendMessage', send],
      ['/rpc/svc_auto_notified', () => jsonRes(204)],
      ['/rpc/svc_auto_tg_blocked', () => jsonRes(204)],
    ]);
    const { r, logs } = await quiet(() => mod.anBackground(job, { ...ctx, fetch: bf, sleep: async () => {} }));
    assert.equal(r, undefined);
    return { sent: bf.callsTo('/sendMessage').map((c) => c.body), logs, bf };
  };
  const kbRec = { inline_keyboard: [[{ text: '改分类', callback_data: `c:${TXID}` }, { text: '撤销', callback_data: `u:${TXID}` }]] };
  const kbYes = { inline_keyboard: [[{ text: '要记', callback_data: `y:${PID}` }, { text: '不用', callback_data: `n:${PID}` }]] };
  const assertNoPhone = (s, what) => {
    for (const x of TOPUP_NEVER) assert.ok(!String(s).includes(x), `${what}：不能含 ${x}`);
  };

  test(`${label}：TNG 充话费（整句对上）→ 照付款直接记（auto、支出、5000、auto_tng、tng、备注「话费充值」、马来西亚当天），不 claim；背景「已记」讯息逐字「✅ 已记：TNG 自动 RM 50.00（话费充值）」＋［改分类］［撤销］`, async () => {
    assert.deepEqual(tngParse(TOPUP), { type: 'pay', amountMinor: 5000, merchant: '话费充值' });   // 对照：拆法是付款
    const f = routes();
    const r = await run(note(TOPUP), f);
    assertOk(r, '充话费');
    assert.deepEqual(bodiesOf(f, 'svc_auto_record'), [{
      p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: hashOf(TOPUP, AT_SEC), p_window_sec: 172800,
      p_mode: 'auto', p_kind: 'expense', p_amount_minor: 5000, p_category_id: CAT_ID, p_occurred_on: '2026-12-01',
      p_note: '话费充值', p_big_minor: 100000,
    }]);
    assert.deepEqual(bodiesOf(f, 'svc_auto_category'), [{ p_user: UID, p_id: CAT_ID, p_name: CAT_NAME, p_icon: CAT_ICON }]);
    assert.equal(f.callsTo('svc_auto_claim').length, 0);
    assert.equal(f.callsTo('svc_auto_event').length, 0, '已记的 event 由 record 写');
    assert.equal(r.jobs.length, 1);
    const { job, ctx } = r.jobs[0];
    assert.deepEqual(keysOf(job), REC_KEYS);
    assert.equal(job.kind, 'recorded');
    assert.equal(job.merchant, '话费充值');
    assert.equal(job.tx.note, '话费充值');
    assert.equal(ctx.src, 'tng');
    assertCleanLogs(r.logs, '充话费', [TOPUP, ...TOPUP_NEVER, '扣除', '充值', '话费']);
    const bg = await topupBg(r.jobs[0]);
    assert.deepEqual(bg.sent, [{
      chat_id: TG, text: '✅ 已记：TNG 自动 RM 50.00（话费充值）',
      link_preview_options: { is_disabled: true }, reply_markup: kbRec,
    }]);
    assert.deepEqual(bodiesOf(bg.bf, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: true }]);
    assertCleanLogs(bg.logs, '充话费（背景）', [TOPUP, ...TOPUP_NEVER]);
  });

  test(`${label}：TNG 充话费大额（RM 1,200.00）→ 照 TNG 付款：record 照 auto 送、SQL 回先问（big）→ job asked reason 'big'、备注「话费充值」；问句逐字「今天 TNG 付款 RM 1,200.00（话费充值），金额比较大，要记吗？」＋［要记］［不用］`, async () => {
    const f = routes({ record: asked('big') });
    const r = await run(note(TOPUP_BIG), f);
    assertOk(r, '充话费大额');
    const b = rec1(f);
    assert.deepEqual([b.p_mode, b.p_kind, b.p_amount_minor, b.p_category_id, b.p_note, b.p_big_minor], ['auto', 'expense', 120000, CAT_ID, '话费充值', 100000]);
    assert.equal(f.callsTo('svc_auto_claim').length, 0);
    assert.deepEqual(r.jobs.map((j) => j.job), [{
      kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'big',
      pending: { id: PID, kind: 'expense', amount_minor: 120000, category_id: CAT_ID, occurred_on: '2026-12-01', note: '话费充值' },
      similar: null, who: '话费充值',
    }]);
    const bg = await topupBg(r.jobs[0]);
    assert.deepEqual(bg.sent, [{
      chat_id: TG, text: '今天 TNG 付款 RM 1,200.00（话费充值），金额比较大，要记吗？',
      link_preview_options: { is_disabled: true }, reply_markup: kbYes,
    }]);
  });

  test(`${label}：分不出的充值（topup_unsure）→ record mode 'ask'（支出、5000、auto_tng、tng、备注「话费充值」）、不 claim、不叫 AI（同意 AI 也一样）；job asked reason 'topup'；问句逐字「今天 TNG 有一笔充值 RM 50.00，看不出是充话费还是充进你自己的 TNG，要记吗？」＋［要记］［不用］（Task 13 用户定）`, async () => {
    assert.deepEqual(tngParse(TOPUP_ODD), { type: 'topup_unsure', amountMinor: 5000 });   // 对照：拆法是分不出的充值
    for (const ai_ok of [false, true]) {
      const f = routes({ begin: beginWith({ ai_ok }), record: asked('big') });
      const r = await run(note(TOPUP_ODD), f);
      assertOk(r, '分不出的充值');
      assert.deepEqual(bodiesOf(f, 'svc_auto_record'), [{
        p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: hashOf(TOPUP_ODD, AT_SEC), p_window_sec: 172800,
        p_mode: 'ask', p_kind: 'expense', p_amount_minor: 5000, p_category_id: CAT_ID, p_occurred_on: '2026-12-01',
        p_note: '话费充值', p_big_minor: 100000,
      }], `ai_ok ${ai_ok}`);
      assert.equal(f.callsTo('svc_auto_claim').length, 0, '不 claim（record 自己去重）');
      assert.equal(f.callsTo('svc_auto_event').length, 0, '先问的 event 由 record 写');
      assert.deepEqual(r.jobs.map((j) => j.job), [{
        kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'topup',
        pending: { id: PID, kind: 'expense', amount_minor: 5000, category_id: CAT_ID, occurred_on: '2026-12-01', note: '话费充值' },
        similar: null, who: '话费充值',
      }], `ai_ok ${ai_ok}`);
      assert.equal(r.jobs[0].ctx.src, 'tng');
      assertCleanLogs(r.logs, '分不出的充值', [TOPUP_ODD, ...TOPUP_NEVER, '扣除', '充值']);
      const bg = await topupBg(r.jobs[0]);
      assert.deepEqual(bg.sent, [{
        chat_id: TG, text: '今天 TNG 有一笔充值 RM 50.00，看不出是充话费还是充进你自己的 TNG，要记吗？',
        link_preview_options: { is_disabled: true }, reply_markup: kbYes,
      }], `ai_ok ${ai_ok}`);
      assert.deepEqual(bodiesOf(bg.bf, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: true }]);
    }
  });

  test(`${label}：试用期样本——充话费存 result 'pay'、分不出的充值存 'unsure'（都在 record 之后）；record 回 dup 不存；存的是打码后的字（Task 16d：客服热线变 xxx）`, async () => {
    // Task 16d：TOPUP_ODD 的电话尾巴是英文字母（000X），只打数字那段 → xxxX
    for (const [t, result, record, saved] of [[TOPUP, 'pay', recorded, topupText('50.00', 'xxx')], [TOPUP_ODD, 'unsure', asked('big'), topupText('50.00', 'xxxX')]]) {
      const f = routes({ begin: beginWith({ keep_samples: true }), record });
      await run(note(t), f);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt'), [{
        p_user: UID, p_src: 'tng', p_text: saved, p_at: new Date(AT_SEC * 1000).toISOString(), p_result: result, p_src_raw: SRC,
      }], result);
      const names = rpcCalls(f).map((c) => c.url.split('/rpc/')[1]);
      assert.ok(names.indexOf('svc_auto_record') >= 0 && names.indexOf('svc_auto_record') < names.indexOf('svc_auto_sample_opt'), names.join());
      const f2 = routes({ begin: beginWith({ keep_samples: true }), record: () => jsonRes(200, { status: 'dup' }) });
      await run(note(t), f2);
      assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0, `${result}：dup 不存`);
    }
  });

  test(`${label}：分不出的充值同一则重送（同 hash）→ 只问一次：不 claim（claim 跟 record 共用去重表，先 claim 的话 record 会当成重复、一次都不问）；record 两次同 hash、第二次 dup、只存一次样本`, async () => {
    // 假服务器照 SQL：svc_auto_claim 与 svc_auto_record（p_hash 不是 null 时）共用同一张去重表（04-auto.sql 的 private.auto_recent）
    const seen = new Set();
    const dupOf = (h) => { if (seen.has(h)) return true; seen.add(h); return false; };
    const f = routes({
      begin: beginWith({ keep_samples: true }),
      claim: (u, i, b) => jsonRes(200, { status: dupOf(b.p_hash) ? 'dup' : 'new' }),
      record: (u, i, b) => (b.p_hash !== null && dupOf(b.p_hash) ? jsonRes(200, { status: 'dup' }) : asked('big')(u, i, b)),
    });
    const r1 = await run(note(TOPUP_ODD), f);
    const r2 = await run(note(TOPUP_ODD), f);
    assertOk(r1, '第一次');
    assertOk(r2, '第二次');
    assert.deepEqual(r1.jobs.map((j) => [j.job.kind, j.job.reason, j.job.who]), [['asked', 'topup', '话费充值']], '第一次要问');
    assert.equal(r2.jobs.length, 0, '第二次不再问');
    const hs = bodiesOf(f, 'svc_auto_record').map((b) => b.p_hash);
    assert.deepEqual(hs, [hashOf(TOPUP_ODD, AT_SEC), hashOf(TOPUP_ODD, AT_SEC)]);
    assert.equal(f.callsTo('svc_auto_claim').length, 0);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 1, '只有第一次存样本');
  });

  test(`${label}：充话费、分不出的充值：备注、job、bot 讯息、日志都没有电话的数字（出错路径的日志一起收）`, async () => {
    const allLogs = [];
    const scenarios = [
      [TOPUP, {}], [TOPUP_BIG, { record: asked('big') }], [TOPUP_ODD, { record: asked('big') }],
      [TOPUP, { record: () => jsonRes(500, {}) }], [TOPUP_ODD, { record: () => jsonRes(500, {}) }],
      [TOPUP_ODD, { cat: () => jsonRes(500, {}), record: asked('big') }], [TOPUP, { sample: () => jsonRes(500, {}), begin: beginWith({ keep_samples: true }) }],
    ];
    for (const [t, o] of scenarios) {
      const f = routes(o);
      const r = await run(note(t), f);
      assertOk(r, t);
      allLogs.push(...r.logs);
      for (const b of bodiesOf(f, 'svc_auto_record')) assertNoPhone(b.p_note, '备注');
      for (const j of r.jobs) {
        // 只查文字栏位（金额 120000 本身就含「0000」，不能整个 job 转字串查）
        for (const s of [j.job.merchant, j.job.who, j.job.tx?.note, j.job.pending?.note]) if (s !== undefined) assertNoPhone(s, 'job');
        const bg = await topupBg(j);
        assert.equal(bg.sent.length, 1);
        for (const m of bg.sent) assertNoPhone(m.text, 'bot 讯息');
        allLogs.push(...bg.logs);
        const bad = await topupBg(j, () => jsonRes(502, { ok: false, error_code: 502, description: 'FAKE' }));
        allLogs.push(...bad.logs);
      }
    }
    assert.ok(allLogs.length >= 4, '出错的路径要真的写了日志才算查过：' + allLogs.length);
    assertCleanLogs(allLogs, '充话费全部路径', [TOPUP, TOPUP_ODD, ...TOPUP_NEVER, '扣除', '充值', '话费']);
  });

  // ======================= 充值失败（第二批 Task 13，用户答第 7 题）=======================
  // claim 去重 → 样本 'topup_fail' → svc_auto_topup_tx 找 48 小时内自动记的同金额「话费充值」→ event 'drop'（找到、找不到都是）；
  // 找得到（没删）才交背景问要不要撤销；rpc 出错、格式不对 → 只记固定日志＋event 'error'。失败通知原文是假的（假电话）。
  const TF_TEXT = '充值失败，已扣除 RM50.00，请致电服务热线+603-0000 0000';
  const TF_TX = { id: TXID, kind: 'expense', amount_minor: 5000, category_id: CAT_ID, occurred_on: '2026-11-30', note: '话费充值', deleted: false };
  // routes() 外面再包一层：svc_auto_topup_tx 自己回，其他照 routes() 的设定（每个呼叫都记在外层 f）
  const tfRoutes = (topup, o = {}) => {
    const inner = routes(o);
    return fakeFetch([['/rpc/svc_auto_topup_tx', topup], ['/', (u, i) => inner(u, i)]]);
  };
  const tfNames = (f) => rpcCalls(f).map((c) => c.url.split('/rpc/')[1]);

  test(`${label}：充值失败＋找得到自动记的话费 → claim、样本 'topup_fail'、svc_auto_topup_tx（这个人、5000、备注「话费充值」、逾时 4 秒）、event 'drop'、交背景 topup_fail 带那笔；不 record、不叫 AI`, async () => {
    assert.deepEqual(tngParse(TF_TEXT), { type: 'topup_failed', amountMinor: 5000 });   // 对照：拆法
    const f = tfRoutes(() => jsonRes(200, TF_TX), { begin: beginWith({ keep_samples: true, ai_ok: true }) });
    let r;
    const ms = await withTimeouts(async () => { r = await run(note(TF_TEXT), f); });
    assertOk(r, '充值失败');
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: hashOf(TF_TEXT, AT_SEC), p_window_sec: 172800 }]);
    // Task 16d：样本存打码后的字（客服热线变 xxx）
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt'), [{
      p_user: UID, p_src: 'tng', p_text: '充值失败，已扣除 RM50.00，请致电服务热线xxx', p_at: new Date(AT_SEC * 1000).toISOString(), p_result: 'topup_fail', p_src_raw: SRC,
    }]);
    assert.deepEqual(bodiesOf(f, 'svc_auto_topup_tx'), [{ p_user: UID, p_amount_minor: 5000, p_note: '话费充值' }]);
    assert.deepEqual(eventKinds(f), ['drop']);
    const names = tfNames(f);
    assert.deepEqual(names, ['svc_auto_begin', 'svc_auto_claim', 'svc_auto_sample_opt', 'svc_auto_topup_tx', 'svc_auto_event']);
    assert.equal(ms.length, f.calls.length);
    assert.equal(ms[names.indexOf('svc_auto_topup_tx')], 4000);
    assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'topup_fail', user: UID, tg: TG, tx: TF_TX }]);
    assert.equal(r.jobs[0].ctx.src, 'tng');
    assertCleanLogs(r.logs, '充值失败', [TF_TEXT, ...TOPUP_NEVER, '50.00', '5000', '充值', '失败']);
  });

  test(`${label}：充值失败＋找不到（rpc 回 null）→ event 'drop'、不交背景（＝照旧略过）；没开样本就不存`, async () => {
    const f = tfRoutes(() => jsonRes(200, null));
    const r = await run(note(TF_TEXT), f);
    assertOk(r, '找不到');
    assert.deepEqual(bodiesOf(f, 'svc_auto_topup_tx'), [{ p_user: UID, p_amount_minor: 5000, p_note: '话费充值' }]);
    assert.deepEqual(eventKinds(f), ['drop']);
    assert.equal(r.jobs.length, 0);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    assert.equal(f.callsTo('svc_auto_record').length, 0);
    assertCleanLogs(r.logs, '找不到', [TF_TEXT, ...TOPUP_NEVER, '50.00']);
  });

  test(`${label}：充值失败＋回了已删掉的那笔（deleted true，防御）→ event 'drop'、不交背景`, async () => {
    const f = tfRoutes(() => jsonRes(200, { ...TF_TX, deleted: true }));
    const r = await run(note(TF_TEXT), f);
    assertOk(r, '删掉的');
    assert.equal(f.callsTo('svc_auto_topup_tx').length, 1, '要真的叫了 rpc、拿到删掉的那笔，才算测到这条路');
    assert.deepEqual(eventKinds(f), ['drop']);
    assert.equal(r.jobs.length, 0);
  });

  test(`${label}：充值失败＋svc_auto_topup_tx 出错（500、连不上、格式不对、空内容）→ 只记固定日志＋event 'error'（逾时 1.5 秒）、不交背景、不发问句`, async () => {
    const bad = [
      ['HTTP 500', () => jsonRes(500, { code: '55P03', message: 'FAKE 充值失败 RM50.00' })],
      ['连不上', () => { throw new TypeError('FAKE 50.00'); }],
      ['不是物件', () => jsonRes(200, 'FAKE')],
      ['少栏位', () => jsonRes(200, { id: TXID, amount_minor: 5000 })],
      ['金额不是整数', () => jsonRes(200, { ...TF_TX, amount_minor: '5000' })],
      ['空内容', () => new Response('', { status: 200 })],
    ];
    for (const [what, topup] of bad) {
      const f = tfRoutes(topup);
      let r;
      const ms = await withTimeouts(async () => { r = await run(note(TF_TEXT), f); });
      assertOk(r, what);
      assert.deepEqual(eventKinds(f), ['error'], what);
      assert.equal(r.jobs.length, 0, what);
      const names = tfNames(f);
      assert.equal(ms[names.lastIndexOf('svc_auto_event')], 1500, what);
      assert.ok(r.logs.length >= 1 && r.logs.every((l) => l.startsWith('[auto-notify] topup_tx: ')), `${what}：${r.logs.join(' | ')}`);
      assertCleanLogs(r.logs, what, [TF_TEXT, ...TOPUP_NEVER, '50.00', '5000', '55P03', '充值']);
    }
  });

  test(`${label}：充值失败：claim 回 dup → 不叫 svc_auto_topup_tx、不存样本、不交背景；gone → 照原因写 event；claim 出错 → 'error'、不叫 rpc`, async () => {
    let f = tfRoutes(() => jsonRes(200, TF_TX), { begin: beginWith({ keep_samples: true }), claim: () => jsonRes(200, { status: 'dup' }) });
    let r = await run(note(TF_TEXT), f);
    assert.equal(f.callsTo('svc_auto_claim').length, 1);
    assert.equal(f.callsTo('svc_auto_topup_tx').length, 0);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    assert.deepEqual(eventKinds(f), []);
    assert.equal(r.jobs.length, 0);
    for (const [why, kinds] of [['paused', ['paused']], ['no_tg', ['no_tg']], ['no_key', []]]) {
      f = tfRoutes(() => jsonRes(200, TF_TX), { claim: () => jsonRes(200, { status: 'gone', why }) });
      r = await run(note(TF_TEXT), f);
      assert.equal(f.callsTo('svc_auto_topup_tx').length, 0, why);
      assert.deepEqual(eventKinds(f), kinds, why);
      assert.equal(r.jobs.length, 0, why);
    }
    f = tfRoutes(() => jsonRes(200, TF_TX), { claim: () => jsonRes(500, {}) });
    r = await run(note(TF_TEXT), f);
    assert.equal(f.callsTo('svc_auto_topup_tx').length, 0);
    assert.deepEqual(eventKinds(f), ['error']);
    assert.equal(r.jobs.length, 0);
  });

  test(`${label}：充值失败同一则重送（同 hash）→ 只问一次（第二次 claim 回 dup、不再叫 svc_auto_topup_tx）`, async () => {
    const seen = new Set();
    const f = tfRoutes(() => jsonRes(200, TF_TX), {
      claim: (u, i, b) => { const dup = seen.has(b.p_hash); seen.add(b.p_hash); return jsonRes(200, { status: dup ? 'dup' : 'new' }); },
    });
    const r1 = await run(note(TF_TEXT), f);
    const r2 = await run(note(TF_TEXT), f);
    assert.deepEqual(r1.jobs.map((j) => j.job.kind), ['topup_fail']);
    assert.equal(r2.jobs.length, 0);
    assert.equal(f.callsTo('svc_auto_topup_tx').length, 1);
  });

  test(`${label}：充值失败的条件句、没有 RM、有优惠券 → 照旧丢掉（event 'drop'、不 claim、不叫 svc_auto_topup_tx）（对照）`, async () => {
    for (const t of ['如充值失败，请联系客服。已扣除 RM50.00', '充值失败', '充值失败 RM50.00 送优惠券']) {
      const f = tfRoutes(() => jsonRes(200, TF_TX));
      const r = await run(note(t), f);
      assert.deepEqual(eventKinds(f), ['drop'], t);
      assert.equal(f.callsTo('svc_auto_claim').length, 0, t);
      assert.equal(f.callsTo('svc_auto_topup_tx').length, 0, t);
      assert.equal(r.jobs.length, 0, t);
    }
  });

  test(`${label}：充值失败＋客服尾巴在别句（Task 15，用户答 P7：条件字只看同一句）→ 照样走充值失败（claim、叫 svc_auto_topup_tx、交背景 topup_fail）`, async () => {
    const t = '充值失败，已扣除 RM50.00。如有疑问请联系客服';
    const f = tfRoutes(() => jsonRes(200, TF_TX));
    const r = await run(note(t), f);
    assertOk(r, '客服尾巴');
    assert.equal(f.callsTo('svc_auto_claim').length, 1);
    assert.deepEqual(bodiesOf(f, 'svc_auto_topup_tx'), [{ p_user: UID, p_amount_minor: 5000, p_note: '话费充值' }]);
    assert.deepEqual(eventKinds(f), ['drop']);
    assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'topup_fail', user: UID, tg: TG, tx: TF_TX }]);
    assert.deepEqual(tngParse(t), { type: 'topup_failed', amountMinor: 5000 });   // 对照：拆法
  });

  test(`${label}：充值失败＋客服尾巴在下一行（Task 15c，用户 12-20 答 R4：换行也切句）→ 照样走充值失败（claim 用原文 hash、叫 svc_auto_topup_tx、交背景 topup_fail）`, async () => {
    const t = '充值失败 RM50.00\n如有疑问请联系客服';
    const f = tfRoutes(() => jsonRes(200, TF_TX));
    const r = await run(note(t), f);
    assertOk(r, '换行');
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: hashOf(t, AT_SEC), p_window_sec: 172800 }]);
    assert.deepEqual(bodiesOf(f, 'svc_auto_topup_tx'), [{ p_user: UID, p_amount_minor: 5000, p_note: '话费充值' }]);
    assert.deepEqual(eventKinds(f), ['drop']);
    assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'topup_fail', user: UID, tg: TG, tx: TF_TX }]);
    assert.deepEqual(tngParse(t), { type: 'topup_failed', amountMinor: 5000 });   // 对照：拆法
  });

  // ======================= 待商家接收的付款、商家取消（第二批 Task 16，用户 12-15 答 P3）=======================
  // 付款⑧（pending）照付款记（anPay，不叫 svc_auto_pending_tx）；record 回 recorded／asked 之后登记记号 K（svc_auto_claim、30 秒）。
  // K＝autoDedupeHash(NUL＋'tng-pending\n'＋金额（仙）＋'\n'＋备注的比对名, null)（测试自己算）：给 Task 16b 找「同家同金额」用（主控裁定先进来）。
  // 比对名（Task 16f，用户 12-20 答 U8）＝备注过 anNoteKey：英文大写 A–Z 变小写、拿掉半形空格／tab／LF／CR、拿掉结尾的点；
  // pdKey 的第二个参数直接给比对名（测试照规则手写，例「FAKE TELCO」→「faketelco」），不经过 anNoteKey。比对名是空的 → 不登记、不查。
  // record 回 dup／gone／出错的那则不登记；登记出错只记固定日志、不写 'error'（账已经记了）；登记回 dup、gone 不写 event、不记日志。
  // 商家取消 → claim（原文 hash）→ 样本 'pay_cancel' → 交背景 pay_cancel（同步段不找账、不写 event）。
  // 全是假商家、假号码（10 个 0）、假编号。
  const PD_TEXT = 'FAKE TELCO: RM100.00已从您的TNG eWallet中扣除。您支付给FAKE TELCO 账户号码 0000000000 的款项正待商家接收。';
  const PD_ACCT = '0000000000';
  const pdKey = (minor, matchName) => autoDedupeHash(String.fromCharCode(0) + 'tng-pending\n' + minor + '\n' + matchName, null);
  const PD_K = await pdKey(10000, 'faketelco');
  const PD_CLAIM = { p_user: UID, p_telegram_id: TG, p_hash: PD_K, p_window_sec: 30 };
  const PC_TEXT = '您的RM100.00 交易已被商家取消。交易参考(FAKE0000000000)。更多详情，请前往交易记录页面。';
  const pdNames = (f) => rpcCalls(f).map((c) => c.url.split('/rpc/')[1]);

  test(`${label}：待商家接收（Task 16）→ 照付款直接记（auto、支出、10000、auto_tng、备注「FAKE TELCO」、原文 hash、48 小时）→ 记好后登记记号 K（svc_auto_claim、30 秒、逾时 2 秒（AN_READ_MS））→ 样本 'pay'；不叫 svc_auto_pending_tx；账号不进备注、job、日志`, async () => {
    assert.deepEqual(tngParse(PD_TEXT), { type: 'pay', amountMinor: 10000, merchant: 'FAKE TELCO', pending: true });   // 对照：拆法
    const f = routes({ begin: beginWith({ keep_samples: true }) });
    let r;
    const ms = await withTimeouts(async () => { r = await run(note(PD_TEXT), f); });
    assertOk(r, '待接收');
    const b = rec1(f);
    assert.deepEqual([b.p_mode, b.p_kind, b.p_amount_minor, b.p_category_id, b.p_note, b.p_hash, b.p_window_sec, b.p_src],
      ['auto', 'expense', 10000, CAT_ID, 'FAKE TELCO', hashOf(PD_TEXT, AT_SEC), 172800, 'tng']);
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [PD_CLAIM]);
    assert.notEqual(PD_K, hashOf(PD_TEXT, AT_SEC));
    const names = pdNames(f);
    assert.deepEqual(names.slice(names.indexOf('svc_auto_record')), ['svc_auto_record', 'svc_auto_claim', 'svc_auto_sample_opt']);
    assert.equal(ms.length, f.calls.length);
    assert.equal(ms[names.indexOf('svc_auto_claim')], 2000);
    assert.equal(f.callsTo('svc_auto_pending_tx').length, 0);
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => x.p_result), ['pay']);
    assert.deepEqual(r.jobs.map((j) => [j.job.kind, j.job.merchant, j.job.tx.note]), [['recorded', 'FAKE TELCO', 'FAKE TELCO']]);
    assert.ok(!JSON.stringify([b, r.jobs.map((j) => j.job)]).includes(PD_ACCT));
    assert.deepEqual(eventKinds(f), []);
    assert.deepEqual(r.logs, []);
  });

  test(`${label}：待商家接收（Task 16）：record 先问（大额、相似）→ 也登记 K；job asked 照旧（who＝备注）；不叫 svc_auto_pending_tx`, async () => {
    for (const reason of ['big', 'similar']) {
      const f = routes({ record: asked(reason) });
      const r = await run(note(PD_TEXT), f);
      assertOk(r, reason);
      assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [PD_CLAIM], reason);
      assert.deepEqual(r.jobs.map((j) => [j.job.kind, j.job.reason, j.job.who]), [['asked', reason, 'FAKE TELCO']], reason);
      assert.equal(f.callsTo('svc_auto_pending_tx').length, 0, reason);
    }
  });

  test(`${label}：待商家接收（Task 16）：record 回 dup、gone、出错（500、格式不对、连不上）→ 不登记 K（一次 svc_auto_claim 都没有）`, async () => {
    const cases = [
      ['dup', () => jsonRes(200, { status: 'dup' }), []],
      ['gone paused', () => jsonRes(200, { status: 'gone', why: 'paused' }), ['paused']],
      ['gone no_tg', () => jsonRes(200, { status: 'gone', why: 'no_tg' }), ['no_tg']],
      ['gone no_key', () => jsonRes(200, { status: 'gone', why: 'no_key' }), []],
      ['500', () => jsonRes(500, { code: '55P03' }), ['error']],
      ['格式不对', () => jsonRes(200, { status: 'recorded' }), ['error']],
      ['连不上', () => { throw new TypeError('FAKE net'); }, ['error']],
    ];
    for (const [what, record, kinds] of cases) {
      const f = routes({ record, begin: beginWith({ keep_samples: true }) });
      const r = await run(note(PD_TEXT), f);
      assertOk(r, what);
      assert.equal(f.callsTo('svc_auto_record').length, 1, what);
      assert.equal(f.callsTo('svc_auto_claim').length, 0, what);
      assert.deepEqual(eventKinds(f), kinds, what);
      assert.equal(r.jobs.length, 0, what);
      assert.equal(f.callsTo('svc_auto_sample_opt').length, 0, what);
    }
  });

  test(`${label}：待商家接收（Task 16）：登记 K 出错（500、连不上、逾时、格式不对、不是物件、空内容）→ 账照记、照交背景；日志只有一行固定字、没有 'error' event；回 dup、gone → 不写 event、不记日志`, async () => {
    const timeout = () => { const e = new Error('FAKE 逾时'); e.name = 'TimeoutError'; throw e; };
    const bad = [
      ['500', () => jsonRes(500, { code: '55P03', message: 'FAKE TELCO 0000000000' })],
      ['连不上', () => { throw new TypeError('FAKE 0000000000'); }],
      ['逾时', timeout],
      ['格式不对', () => jsonRes(200, { status: 'maybe' })],
      ['不是物件', () => jsonRes(200, 'new')],
      ['空内容', () => new Response('', { status: 200 })],
    ];
    for (const [what, claim] of bad) {
      const f = routes({ claim });
      const r = await run(note(PD_TEXT), f);
      assertOk(r, what);
      assert.equal(f.callsTo('svc_auto_claim').length, 1, what);
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded'], what);
      assert.deepEqual(eventKinds(f), [], what);
      assert.equal(r.logs.length, 1, `${what}：${r.logs.join(' | ')}`);
      assert.match(r.logs[0], /^\[auto-notify\] pending_claim: (?:rpc svc_auto_claim 失败|失败)/, what);
      assertCleanLogs(r.logs, what, [PD_ACCT, 'TELCO', '100.00', '10000', '55P03']);
    }
    for (const [what, claim] of [['dup', () => jsonRes(200, { status: 'dup' })],
      ['gone paused', () => jsonRes(200, { status: 'gone', why: 'paused' })], ['gone no_tg', () => jsonRes(200, { status: 'gone', why: 'no_tg' })]]) {
      const f = routes({ claim });
      const r = await run(note(PD_TEXT), f);
      assert.equal(f.callsTo('svc_auto_claim').length, 1, what);
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded'], what);
      assert.deepEqual(eventKinds(f), [], what);
      assert.deepEqual(r.logs, [], what);
    }
  });

  test(`${label}：待商家接收（Task 16）：K 用记进账的备注（过 tngSafeNote，Task 16f 起再过比对名）——商家「FAKE www.TELCO」→ 备注「FAKE TELCO」、K 跟「FAKE TELCO」一样；金额不同 → K 不同`, async () => {
    const f = routes();
    await run(note(PD_TEXT.replace('FAKE TELCO:', 'FAKE www.TELCO:')), f);
    assert.equal(rec1(f).p_note, 'FAKE TELCO');
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim').map((b) => b.p_hash), [PD_K]);
    const f2 = routes();
    await run(note(PD_TEXT.replace('RM100.00', 'RM100.01')), f2);
    const k2 = await pdKey(10001, 'faketelco');
    assert.notEqual(k2, PD_K);
    assert.deepEqual(bodiesOf(f2, 'svc_auto_claim').map((b) => b.p_hash), [k2]);
  });

  // ---- Task 16f（用户 12-20 答 U8）：对账名不看结尾的「.」、空格、大小写 ----
  // anNoteKey（比对名）只做三步：英文大写 A–Z 变小写（不用 toLowerCase：它还会改带点大写 I、开尔文符号等）、
  // 拿掉半形空格／tab／LF／CR（不用 \s：它还会拿掉不换行空格、全形空格、VT、FF）、拿掉结尾的点（一个或几个；先拿空白再拿点）。
  // 跟 SQL svc_auto_pending_tx 的比对式同一套（tests/sql-auto-topup.test.js 照 SQL 字表逐例对照）。特殊字元一律 String.fromCodePoint 组。
  const nkc = (...codes) => String.fromCodePoint(...codes);
  const NK_TAB = nkc(9);
  const NK_LF = nkc(10);
  const NK_VT = nkc(11);
  const NK_FF = nkc(12);
  const NK_CR = nkc(13);
  const NK_NBSP = nkc(0xa0);      // 不换行空格
  const NK_IDSP = nkc(0x3000);    // 全形空格
  const NK_IDOT = nkc(0x130);     // 带点大写 I
  const NK_KELVIN = nkc(0x212a);  // 开尔文符号（toLowerCase 会变成 ASCII 的 k）
  const NK_EMOJI = nkc(0x1f600);
  const pdTextOf = (m) => PD_TEXT.replaceAll('FAKE TELCO', m);   // 待接收那则，商家换掉（两处）

  test(`${label}：Task 16f：anNoteKey 逐例——「FAKE SDN. BHD.」「FAKE SDN. BHD」「fake sdn. bhd」「FAKE  SDN.BHD.」都是 fakesdn.bhd；中间的点照留；结尾几个点都拿、先拿空白再拿点；只有点和空白 → 空字串；中文、表情符号、非 ASCII 大写、带点大写 I、开尔文符号、不换行空格、全形空格、VT、FF 都不动`, () => {
    assert.equal(typeof mod.anNoteKey, 'function', 'auto-notify 要 export anNoteKey');
    const cases = [
      // 四种写法对得上
      ['FAKE SDN. BHD.', 'fakesdn.bhd'], ['FAKE SDN. BHD', 'fakesdn.bhd'], ['fake sdn. bhd', 'fakesdn.bhd'], ['FAKE  SDN.BHD.', 'fakesdn.bhd'],
      // 中间、开头的点不拿：「SDN. BHD」跟「SDN BHD」对不上
      ['FAKE SDN BHD', 'fakesdnbhd'], ['SDN. BHD', 'sdn.bhd'], ['SDN BHD', 'sdnbhd'], ['.FAKE', '.fake'], ['FAKE.SDN', 'fake.sdn'],
      // 结尾的点一个或几个都拿；先拿空白再拿点
      ['SDN. BHD..', 'sdn.bhd'], ['FAKE...', 'fake'], ['FAKE. .', 'fake'], [`FAKE.${NK_TAB}.${NK_LF}`, 'fake'],
      // tab、CR、LF 也拿
      [`FAKE${NK_TAB}SDN${NK_CR}${NK_LF}BHD.`, 'fakesdnbhd'],
      // 只有点和空白 → 空字串
      ['.', ''], ['..', ''], [' . ', ''], [`${NK_TAB}.${NK_LF}.${NK_CR}`, ''], ['', ''],
      // 中文、表情符号不变
      ['假商家', '假商家'], [`FAKE 假商家${NK_EMOJI}.`, `fake假商家${NK_EMOJI}`],
      // 只动 ASCII 的 A–Z：非 ASCII 大写（É、Σ、全形 A）、带点大写 I、开尔文符号不变
      [`FAK${nkc(0xc9)}`, `fak${nkc(0xc9)}`], [`${nkc(0x3a3)}FAKE`, `${nkc(0x3a3)}fake`], [`${nkc(0xff21)}FAKE`, `${nkc(0xff21)}fake`],
      [`FAKE${NK_IDOT}`, `fake${NK_IDOT}`], [`FA${NK_KELVIN}E`, `fa${NK_KELVIN}e`],
      // 只拿四种空白：不换行空格、全形空格、VT、FF 照留（它们后面的点也就不是结尾）
      [`FAKE${NK_NBSP}SDN`, `fake${NK_NBSP}sdn`], [`FAKE${NK_IDSP}SDN`, `fake${NK_IDSP}sdn`],
      [`FAKE${NK_VT}SDN`, `fake${NK_VT}sdn`], [`FAKE${NK_FF}SDN`, `fake${NK_FF}sdn`], [`FAKE.${NK_NBSP}`, `fake.${NK_NBSP}`],
    ];
    for (const [x, want] of cases) assert.equal(mod.anNoteKey(x), want, JSON.stringify(x));
  });

  test(`${label}：Task 16f：待接收「FAKE SDN. BHD.」登记的 K ＝ 付款①「FAKE SDN. BHD」查的 K（svc_auto_claim 的 p_hash ＝ svc_auto_pending_tx 的 p_hash）；大小写不同、空格不同也相同；中间没点 → K 不同；记账备注、p_note 照旧用原备注`, async () => {
    const K = await pdKey(10000, 'fakesdn.bhd');
    const claimOf = async (m) => {
      const f = routes();
      const r = await run(note(pdTextOf(m)), f);
      assertOk(r, m);
      return { f, hashes: bodiesOf(f, 'svc_auto_claim').map((b) => b.p_hash) };
    };
    const queryOf = async (t) => {
      const f = routes();
      const r = await run(note(t), f);
      assertOk(r, t);
      return { f, bodies: bodiesOf(f, 'svc_auto_pending_tx') };
    };
    const p = await claimOf('FAKE SDN. BHD.');
    assert.equal(rec1(p.f).p_note, 'FAKE SDN. BHD.');   // 记进账的备注照原样（结尾的点照留）
    assert.deepEqual(p.hashes, [K]);
    const q = await queryOf('您已支付了FAKE SDN. BHD RM100.00');
    assert.deepEqual(q.bodies, [{ p_user: UID, p_hash: K, p_amount_minor: 10000, p_note: 'FAKE SDN. BHD' }]);
    assert.equal(rec1(q.f).p_note, 'FAKE SDN. BHD');
    // 大小写不同（待接收那则小写）、空格不同（付款①「FAKE  SDN.BHD.」→ 备注「FAKE SDN.BHD」）也相同
    assert.deepEqual((await claimOf('fake sdn. bhd')).hashes, [K]);
    const q2 = await queryOf('您已支付了FAKE  SDN.BHD. RM100.00');
    assert.deepEqual(q2.bodies.map((b) => [b.p_hash, b.p_note]), [[K, 'FAKE SDN.BHD']]);
    // 中间没点 → K 不同（两边都是）
    const K3 = await pdKey(10000, 'fakesdnbhd');
    assert.notEqual(K3, K);
    assert.deepEqual((await queryOf('您已支付了FAKE SDN BHD RM100.00')).bodies.map((b) => b.p_hash), [K3]);
    assert.deepEqual((await claimOf('FAKE SDN BHD')).hashes, [K3]);
  });

  test(`${label}：Task 16f：待接收、备注的比对名是空的（商家「www.」「www...」「www. .」→ 备注「」「..」「.」）→ 照记（auto）、交背景 recorded，但不登记 K（一次 svc_auto_claim 都没有）、不叫 svc_auto_pending_tx、日志空`, async () => {
    for (const [m, noteText] of [['www.', ''], ['www...', '..'], ['www. .', '.']]) {
      assert.deepEqual(tngParse(pdTextOf(m)), { type: 'pay', amountMinor: 10000, merchant: m, pending: true }, m);   // 对照：拆法
      const f = routes({ begin: beginWith({ keep_samples: true }) });
      const r = await run(note(pdTextOf(m)), f);
      assertOk(r, m);
      const b = rec1(f);
      assert.deepEqual([b.p_mode, b.p_note], ['auto', noteText], m);
      assert.equal(f.callsTo('svc_auto_claim').length, 0, m);
      assert.equal(f.callsTo('svc_auto_pending_tx').length, 0, m);
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded'], m);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => x.p_result), ['pay'], m);
      assert.deepEqual(eventKinds(f), [], m);
      assert.deepEqual(r.logs, [], m);
    }
    // 对照：同一个路由，比对名不是空的照样登记
    const f0 = routes();
    await run(note(PD_TEXT), f0);
    assert.deepEqual(bodiesOf(f0, 'svc_auto_claim'), [PD_CLAIM]);
  });

  test(`${label}：一般付款（付款①–⑦）照旧：不登记 K；记账前叫一次 svc_auto_pending_tx（Task 16b，细节见下面那一段）`, async () => {
    for (const t of [PAY2, PAY1, REMIT, QR, RFID, TOPUP]) {
      const f = routes();
      const r = await run(note(t), f);
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded'], t);
      assert.equal(f.callsTo('svc_auto_claim').length, 0, t);
      assert.equal(f.callsTo('svc_auto_pending_tx').length, 1, t);
    }
  });

  // Task 16c（用户 12-20）：因为号码才不记的（拆出 has_number）→ claim 原文 hash → 样本 'has_number' → 交背景 notice
  // { rmMinor＝金额, msg: 'tng_number' }（发「带账户或电话号码」提醒，不再是「看不懂」）；不叫 AI（就算 ai_ok）、不 record、不读分类
  const NUM_JOB = (rmMinor) => ({ kind: 'notice', user: UID, tg: TG, rmMinor, msg: 'tng_number' });

  test(`${label}：付款⑧句型对上、商家不合格（商家有「您」）→ has_number：claim 原文 hash、同意 AI 也不交 ai_unknown、只交 notice tng_number（RM 100.00）；样本 'has_number'；不 record、不登记 K`, async () => {
    const t = PD_TEXT.replace('FAKE TELCO:', '您的 FAKE:');
    assert.deepEqual(tngParse(t), { type: 'has_number', amountMinor: 10000 });   // 对照：拆法
    const f = routes({ begin: beginWith({ ai_ok: true, keep_samples: true }) });
    const r = await run(note(t), f);
    assertOk(r, '不合格');
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: hashOf(t, AT_SEC), p_window_sec: 172800 }]);
    assert.deepEqual(r.jobs.map((j) => j.job), [NUM_JOB(10000)]);
    assert.equal(f.callsTo('svc_auto_record').length, 0);
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => x.p_result), ['has_number']);
  });

  test(`${label}：有「账户号码」但对不上付款⑧句型（尾巴多一段字、账号 41 字、账号带 *）→ has_number：同意 AI 也不交 ai_unknown、只交 notice tng_number（RM 100.00）；不 record（修正 I-1、Task 16c）；对照：拿掉「账户号码」→ 交 ai_unknown`, async () => {
    for (const t of [PD_TEXT + '谢谢', PD_TEXT.replace(PD_ACCT, '0'.repeat(41)), PD_TEXT.replace(PD_ACCT, '000*0000')]) {
      assert.deepEqual(tngParse(t), { type: 'has_number', amountMinor: 10000 }, t);   // 对照：拆法
      const f = routes({ begin: beginWith({ ai_ok: true }) });
      const r = await run(note(t), f);
      assertOk(r, t);
      assert.deepEqual(r.jobs.map((j) => j.job), [NUM_JOB(10000)], t);
      assert.equal(f.callsTo('svc_auto_record').length, 0, t);
    }
    const t0 = (PD_TEXT + '谢谢').replace('账户号码 ', '');
    const f0 = routes({ begin: beginWith({ ai_ok: true }) });
    const r0 = await run(note(t0), f0);
    assert.deepEqual(r0.jobs.map((j) => j.job.kind), ['ai_unknown']);
  });

  test(`${label}：认字补齐：名字带「账户号码＋号码」或像电话的号码 → 直接记，备注只有前面的名字（没字了写「TNG 付款」）；号码不进记账、job、日志，样本是打码的字；去重照原文`, async () => {
    for (const [t, want] of [
      ['您已支付了RM100.00给 FAKE TELCO 账户号码 0000000000。', 'FAKE TELCO'],
      ['您已支付了RM100.00给 FAKE TELCO 0000000000。', 'FAKE TELCO'],
      ['您已支付了RM100.00给 0000000000。', 'TNG 付款'],
      [PD_TEXT.replace('FAKE TELCO:', 'FAKE 0000000000:'), 'FAKE'],
    ]) {
      const f = routes({ begin: beginWith({ ai_ok: true, keep_samples: true }) });
      const r = await run(note(t), f);
      assertOk(r, t);
      assert.deepEqual([rec1(f).p_mode, rec1(f).p_note, rec1(f).p_hash], ['auto', want, hashOf(t, AT_SEC)], t);
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded'], t);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => x.p_result), ['pay'], t);
      assert.ok(!JSON.stringify([r.jobs.map((j) => j.job), f.calls.map((c) => c.body)]).includes(PD_ACCT), `${t}：号码没有送到任何地方`);
      assertCleanLogs(r.logs, t, [PD_ACCT]);
    }
  });

  test(`${label}：付款⑧商家不合格（商家里有 RM5）、实付 RM100.00 → notice tng_number 的金额是 100（句型的金额，不是商家里的 RM5；修正 M-4、Task 16c）`, async () => {
    const t = PD_TEXT.replace('FAKE TELCO:', 'FAKE RM5 SHOP:');
    const f = routes({ begin: beginWith({ ai_ok: true }) });
    const r = await run(note(t), f);
    assertOk(r, 'RM5');
    assert.deepEqual(r.jobs.map((j) => j.job), [NUM_JOB(10000)]);
  });

  test(`${label}：has_number（Task 16c）：claim（原文 hash、48 小时）→ 样本 'has_number' → 交背景 notice tng_number；rpc 只有 begin、claim、sample（不读分类、不建分类、不 record、不叫 svc_auto_pending_tx、不写 event）；ctx.src 'tng'；同意 AI 也不交 ai_unknown；没开样本不存；日志不含号码`, async () => {
    const t = 'FAKE TELCO 账户号码 0000000000 RM100.00 已扣除';
    const f = routes({ begin: beginWith({ ai_ok: true, keep_samples: true }) });
    const r = await run(note(t), f);
    assertOk(r, 'has_number');
    assert.deepEqual(pdNames(f), ['svc_auto_begin', 'svc_auto_claim', 'svc_auto_sample_opt']);
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: hashOf(t, AT_SEC), p_window_sec: 172800 }]);
    // Task 16d：样本存打码后的字（账户号码后面的号码变 xxx）
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt'), [{
      p_user: UID, p_src: 'tng', p_text: 'FAKE TELCO 账户号码 xxx RM100.00 已扣除', p_at: new Date(AT_SEC * 1000).toISOString(), p_result: 'has_number', p_src_raw: SRC,
    }]);
    assert.deepEqual(r.jobs.map((j) => j.job), [NUM_JOB(10000)]);
    assert.equal(r.jobs[0].ctx.src, 'tng');
    assert.deepEqual(eventKinds(f), []);
    assertCleanLogs(r.logs, 'has_number', [PD_ACCT, '100.00', '10000']);
    // 没开样本 → 不存；照样交 notice
    const f2 = routes({ begin: beginWith({ ai_ok: true }) });
    const r2 = await run(note(t), f2);
    assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0);
    assert.deepEqual(r2.jobs.map((j) => j.job), [NUM_JOB(10000)]);
    // 金额照拆出来的金额（千分位）
    const t3 = 'FAKE TELCO 账户号码 0000000000 RM1,234.50 已扣除';
    const r3 = await run(note(t3), routes());
    assert.deepEqual(r3.jobs.map((j) => j.job), [NUM_JOB(123450)]);
  });

  test(`${label}：has_number（Task 16c）：claim 回 dup → 没有 job、不存样本；gone → 照原因写 event、没有 job；claim 出错 → 'error'、没有 job`, async () => {
    const t = 'FAKE TELCO 账户号码 0000000000 RM100.00 已扣除';
    let f = routes({ begin: beginWith({ keep_samples: true }), claim: () => jsonRes(200, { status: 'dup' }) });
    let r = await run(note(t), f);
    assert.equal(f.callsTo('svc_auto_claim').length, 1);
    assert.equal(r.jobs.length, 0);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    assert.deepEqual(eventKinds(f), []);
    for (const [why, kinds] of [['paused', ['paused']], ['no_tg', ['no_tg']], ['no_key', []]]) {
      f = routes({ begin: beginWith({ keep_samples: true }), claim: () => jsonRes(200, { status: 'gone', why }) });
      r = await run(note(t), f);
      assert.deepEqual(eventKinds(f), kinds, why);
      assert.equal(r.jobs.length, 0, why);
      assert.equal(f.callsTo('svc_auto_sample_opt').length, 0, why);
    }
    f = routes({ claim: () => jsonRes(500, {}) });
    r = await run(note(t), f);
    assert.deepEqual(eventKinds(f), ['error']);
    assert.equal(r.jobs.length, 0);
  });

  // Task 16e（用户 12-20 答 U9）：只有账户号码的通知（拆出 acct_only：有「账户号码」、有 RM 金额、没有钱字眼）→ claim 原文 hash →
  // 样本 'acct_only'（打码后的字）→ 交背景 notice { rmMinor＝金额, msg: 'tng_acct' }（背景发新句、占每天 3 则）；
  // 不叫 AI（就算 ai_ok）、不 record、不读分类、同步段不写 event。全是假商家、假号码
  const ACCT_TEXT = 'FAKE 账户号码 0000000000 余额 RM10.00';
  const ACCT_JOB = (rmMinor) => ({ kind: 'notice', user: UID, tg: TG, rmMinor, msg: 'tng_acct' });

  test(`${label}：只有账户号码（acct_only，Task 16e）：claim（原文 hash、48 小时）→ 样本 'acct_only'（打码后的字）→ 交背景 notice tng_acct（RM 10.00）；rpc 只有 begin、claim、sample（不读分类、不 record、不写 event）；同意 AI 也不交 ai_unknown；ctx.src 'tng'；没开样本不存；日志不含号码`, async () => {
    assert.deepEqual(tngParse(ACCT_TEXT), { type: 'acct_only', amountMinor: 1000 });   // 对照：拆法
    const f = routes({ begin: beginWith({ ai_ok: true, keep_samples: true }) });
    const r = await run(note(ACCT_TEXT), f);
    assertOk(r, 'acct_only');
    assert.deepEqual(pdNames(f), ['svc_auto_begin', 'svc_auto_claim', 'svc_auto_sample_opt']);
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: hashOf(ACCT_TEXT, AT_SEC), p_window_sec: 172800 }]);
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt'), [{
      p_user: UID, p_src: 'tng', p_text: 'FAKE 账户号码 xxx 余额 RM10.00', p_at: new Date(AT_SEC * 1000).toISOString(), p_result: 'acct_only', p_src_raw: SRC,
    }]);
    assert.deepEqual(r.jobs.map((j) => j.job), [ACCT_JOB(1000)]);
    assert.equal(r.jobs[0].ctx.src, 'tng');
    assert.deepEqual(eventKinds(f), []);
    assertCleanLogs(r.logs, 'acct_only', [PD_ACCT, '10.00', '1000']);
    // 没开样本 → 不存；照样交 notice
    const f2 = routes({ begin: beginWith({ ai_ok: true }) });
    const r2 = await run(note(ACCT_TEXT), f2);
    assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0);
    assert.deepEqual(r2.jobs.map((j) => j.job), [ACCT_JOB(1000)]);
    // 金额照拆出来的金额（千分位）
    const r3 = await run(note('FAKE 账户号码 0000000000 余额 RM1,234.50'), routes());
    assert.deepEqual(r3.jobs.map((j) => j.job), [ACCT_JOB(123450)]);
    // 对照：同一句加上钱字眼 → 照旧 has_number（notice tng_number）；拿掉「账户号码」→ 照旧认不出（notice 不带 msg）
    const r4 = await run(note(ACCT_TEXT + ' 支付'), routes({ begin: beginWith({ ai_ok: true }) }));
    assert.deepEqual(r4.jobs.map((j) => j.job), [{ kind: 'notice', user: UID, tg: TG, rmMinor: 1000, msg: 'tng_number' }]);
    const r5 = await run(note(ACCT_TEXT.replace('账户号码 ', '')), routes());
    assert.deepEqual(r5.jobs.map((j) => j.job), [{ kind: 'notice', user: UID, tg: TG, rmMinor: 1000 }]);
  });

  test(`${label}：Task 16e 修正第 1 轮（主控裁定 B）：带「账户号码」、有 RM 金额、写着扣除 → has_number：样本 'has_number'、交 notice tng_number（不是 tng_acct）；对照：拿掉「账户号码」→ 照旧认不出，同意 AI 也不交 ai_unknown（扣除不算钱字眼）`, async () => {
    const t = 'FAKE 账户号码 00000 RM50.00 已扣除';
    const f = routes({ begin: beginWith({ ai_ok: true, keep_samples: true }) });
    const r = await run(note(t), f);
    assertOk(r, '扣除');
    assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'notice', user: UID, tg: TG, rmMinor: 5000, msg: 'tng_number' }]);
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => [x.p_text, x.p_result]), [['FAKE 账户号码 xxx RM50.00 已扣除', 'has_number']]);
    assert.equal(f.callsTo('svc_auto_record').length, 0);
    const t0 = t.replace('账户号码 ', '');
    const f0 = routes({ begin: beginWith({ ai_ok: true }) });
    const r0 = await run(note(t0), f0);
    assert.deepEqual(r0.jobs.map((j) => j.job), [{ kind: 'notice', user: UID, tg: TG, rmMinor: 5000 }]);
  });

  test(`${label}：只有账户号码（acct_only，Task 16e）：claim 回 dup → 没有 job、不存样本、不写 event；gone → 照原因写 event、没有 job、不存样本；claim 出错 → 'error'、没有 job`, async () => {
    let f = routes({ begin: beginWith({ keep_samples: true }), claim: () => jsonRes(200, { status: 'dup' }) });
    let r = await run(note(ACCT_TEXT), f);
    assert.equal(f.callsTo('svc_auto_claim').length, 1);
    assert.equal(r.jobs.length, 0);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    assert.deepEqual(eventKinds(f), []);
    for (const [why, kinds] of [['paused', ['paused']], ['no_tg', ['no_tg']], ['no_key', []]]) {
      f = routes({ begin: beginWith({ keep_samples: true }), claim: () => jsonRes(200, { status: 'gone', why }) });
      r = await run(note(ACCT_TEXT), f);
      assert.deepEqual(eventKinds(f), kinds, why);
      assert.equal(r.jobs.length, 0, why);
      assert.equal(f.callsTo('svc_auto_sample_opt').length, 0, why);
    }
    for (const [what, claim] of [['500', () => jsonRes(500, {})], ['连不上', () => { throw new TypeError('FAKE 0000000000'); }]]) {
      f = routes({ begin: beginWith({ keep_samples: true }), claim });
      r = await run(note(ACCT_TEXT), f);
      assert.deepEqual(eventKinds(f), ['error'], what);
      assert.equal(r.jobs.length, 0, what);
      assert.equal(f.callsTo('svc_auto_sample_opt').length, 0, what);
      assertCleanLogs(r.logs, what, [PD_ACCT, '10.00', '1000']);
    }
  });

  test(`${label}：商家取消（Task 16）→ claim（原文 hash、48 小时）→ 样本 'pay_cancel' → 交背景 pay_cancel（只带金额）；同步段不找账（不叫 svc_auto_cancel_tx）、不写 event、不 record、不叫 AI；没开样本不存`, async () => {
    assert.deepEqual(tngParse(PC_TEXT), { type: 'pay_cancelled', amountMinor: 10000 });   // 对照：拆法
    const f = routes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
    const r = await run(note(PC_TEXT), f);
    assertOk(r, '商家取消');
    assert.deepEqual(bodiesOf(f, 'svc_auto_claim'), [{ p_user: UID, p_telegram_id: TG, p_hash: hashOf(PC_TEXT, AT_SEC), p_window_sec: 172800 }]);
    // Task 16d：样本存打码后的字（交易参考的长编号变 xxx）
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt'), [{
      p_user: UID, p_src: 'tng', p_text: '您的RM100.00 交易已被商家取消。交易参考(FAKExxx)。更多详情，请前往交易记录页面。', p_at: new Date(AT_SEC * 1000).toISOString(), p_result: 'pay_cancel', p_src_raw: SRC,
    }]);
    assert.deepEqual(pdNames(f), ['svc_auto_begin', 'svc_auto_claim', 'svc_auto_sample_opt']);
    assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'pay_cancel', user: UID, tg: TG, amountMinor: 10000 }]);
    assert.equal(r.jobs[0].ctx.src, 'tng');
    assert.deepEqual(eventKinds(f), []);
    assertCleanLogs(r.logs, '商家取消', [PC_TEXT, '100.00', '10000']);
    const f2 = routes();
    const r2 = await run(note(PC_TEXT), f2);
    assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0);
    assert.deepEqual(r2.jobs.map((j) => j.job.kind), ['pay_cancel']);
  });

  test(`${label}：商家取消（Task 16）：claim 回 dup → 没有 job、不存样本；gone → 照原因写 event；claim 出错 → 'error'、没有 job`, async () => {
    let f = routes({ begin: beginWith({ keep_samples: true }), claim: () => jsonRes(200, { status: 'dup' }) });
    let r = await run(note(PC_TEXT), f);
    assert.equal(f.callsTo('svc_auto_claim').length, 1);
    assert.equal(r.jobs.length, 0);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    assert.deepEqual(eventKinds(f), []);
    for (const [why, kinds] of [['paused', ['paused']], ['no_tg', ['no_tg']], ['no_key', []]]) {
      f = routes({ claim: () => jsonRes(200, { status: 'gone', why }) });
      r = await run(note(PC_TEXT), f);
      assert.deepEqual(eventKinds(f), kinds, why);
      assert.equal(r.jobs.length, 0, why);
    }
    f = routes({ claim: () => jsonRes(500, {}) });
    r = await run(note(PC_TEXT), f);
    assert.deepEqual(eventKinds(f), ['error']);
    assert.equal(r.jobs.length, 0);
  });

  // ======================= 待接收那笔记了之后，同家同金额的付款先问（第二批 Task 16b，用户 12-15 答 P3、12-20 答 R3、R8）=======================
  // 一般 TNG 付款（付款①–⑦）记账前叫 svc_auto_pending_tx（p_hash＝K：同金额＋记进账的备注的比对名（Task 16f），测试自己用 pdKey 算；
  // p_note 照旧传原备注；逾时 2 秒），
  // 跟专用分类、读分类三个一起并行：回一笔没删的账 → record 用 'ask'、job reason 'pending_dup'、similar＝回来的那笔、样本 'pay_dup'；
  // 回 null、已删 → 照记；回的不是账、出错、逾时 → 日志一行固定字、照记（宁可多记一笔让用户按撤销，也不要漏记）。
  // 待接收那则自己（付款⑧）、Apple Pay、分不出的充值、收到转账都不叫。读分类回 null → 照旧先回 'no_tg'。
  // 备注清完是空的（例「给 www.」）→ 不叫（SQL 收不了空备注，叫了一定出错）、照记；Task 16f 起备注的比对名是空的（例「给 ...」）也不叫。
  // K 登记逾时 2 秒、服务器可能其实已登记（d887063）：读 K 的结果只会是「多问一次」，这里不另外处理。全是假商家。
  const PD_TX = { id: OLDID, kind: 'expense', amount_minor: 10000, category_id: CAT_ID, occurred_on: '2026-11-30', note: 'FAKE TELCO', deleted: false };
  const PAY_TELCO = '您已支付了RM100.00给 FAKE TELCO。';   // 付款②：跟 PD_TEXT 同家（备注 FAKE TELCO）、同金额（RM100.00）
  // [原文, 金额（仙）, 记进账的备注, 备注的比对名（Task 16f，测试照规则手写）]：付款①–⑦各一句
  const PAY_NOTES = [
    [PAY2, 1640, 'FAKE KOPI SDN BHD', 'fakekopisdnbhd'], [PAY1, 6042, 'FAKESHOP', 'fakeshop'], [REMIT, 2600, 'FAKE PERSON', 'fakeperson'],
    [QR, 2430, 'FAKECHA', 'fakecha'], [RFID, 90, 'RFID 通行费', 'rfid通行费'], [TOPUP, 5000, '话费充值', '话费充值'],
    [PAY_TELCO, 10000, 'FAKE TELCO', 'faketelco'], [`${PAY_TELCO}点击此处查看交易详情。`, 10000, 'FAKE TELCO', 'faketelco'],
  ];
  const pdTxRes = () => jsonRes(200, PD_TX);

  test(`${label}：Task 16b：一般付款（付款①–⑦）记账前叫 svc_auto_pending_tx——参数逐个对（这个人、K＝同金额＋记进账的备注、金额、备注）、逾时 2 秒（AN_READ_MS）、在 record 之前；回 null → 照记（auto）、不登记 K、日志空`, async () => {
    for (const [t, minor, noteText, matchName] of PAY_NOTES) {
      const f = routes();
      let r;
      const ms = await withTimeouts(async () => { r = await run(note(t), f); });
      assertOk(r, t);
      const b = rec1(f);
      assert.deepEqual([b.p_mode, b.p_amount_minor, b.p_note], ['auto', minor, noteText], t);
      assert.deepEqual(bodiesOf(f, 'svc_auto_pending_tx'),
        [{ p_user: UID, p_hash: await pdKey(minor, matchName), p_amount_minor: minor, p_note: noteText }], t);
      const names = pdNames(f);
      assert.ok(names.indexOf('svc_auto_pending_tx') >= 0 && names.indexOf('svc_auto_pending_tx') < names.indexOf('svc_auto_record'), t);
      assert.equal(ms.length, f.calls.length, t);
      assert.equal(ms[names.indexOf('svc_auto_pending_tx')], 2000, t);
      assert.equal(f.callsTo('svc_auto_claim').length, 0, t);
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded'], t);
      assert.deepEqual(eventKinds(f), [], t);
      assert.deepEqual(r.logs, [], t);
    }
    // 对照：同家同金额的付款（PAY_TELCO）查的 K，就是待接收那则（PD_TEXT）登记的 K
    assert.equal(await pdKey(10000, 'faketelco'), PD_K);
  });

  test(`${label}：Task 16b：svc_auto_pending_tx、svc_auto_near 跟专用分类、读分类四个一起并行（同步段最坏不多等）`, async () => {
    let inFlight = 0;
    let most = 0;
    const slow = (res) => async () => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((ok) => setTimeout(ok, 5));
      inFlight--;
      return res();
    };
    const f = routes({ cat: slow(() => jsonRes(200, AUTO_CAT)), cats: slow(() => jsonRes(200, [])), pendingTx: slow(() => jsonRes(200, null)), near: slow(() => jsonRes(200, { near: false })) });
    const r = await run(note(PAY_TELCO), f);
    assertOk(r, '并行');
    assert.equal(most, 4);
    assert.equal(f.callsTo('svc_auto_record').length, 1);
  });

  test(`${label}：Task 16b：svc_auto_pending_tx 回一笔没删的账 → 不直接记：record 用 'ask'（其他参数照旧）→ job asked、reason 'pending_dup'、similar＝回来的那笔、who＝备注；样本 'pay_dup'（没开样本不存）；不登记 K、不写 event、日志空`, async () => {
    const f = routes({ begin: beginWith({ keep_samples: true }), pendingTx: pdTxRes, record: asked('big') });
    const r = await run(note(PAY_TELCO), f);
    assertOk(r, '对上');
    const b = rec1(f);
    assert.deepEqual(b, {
      p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: hashOf(PAY_TELCO, AT_SEC), p_window_sec: 172800,
      p_mode: 'ask', p_kind: 'expense', p_amount_minor: 10000, p_category_id: CAT_ID, p_occurred_on: '2026-12-01',
      p_note: 'FAKE TELCO', p_big_minor: 100000,
    });
    assert.equal(r.jobs.length, 1);
    const { job, ctx } = r.jobs[0];
    assert.deepEqual(keysOf(job), ASK_KEYS);
    assert.deepEqual(job, { kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'pending_dup', pending: pendOf(b), similar: PD_TX, who: 'FAKE TELCO' });
    assert.equal(ctx.src, 'tng');
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => x.p_result), ['pay_dup']);
    assert.equal(f.callsTo('svc_auto_claim').length, 0);
    assert.deepEqual(eventKinds(f), []);
    assert.deepEqual(r.logs, []);
    // 没开样本 → 不存
    const f2 = routes({ pendingTx: pdTxRes, record: asked('big') });
    const r2 = await run(note(PAY_TELCO), f2);
    assert.equal(f2.callsTo('svc_auto_sample_opt').length, 0);
    assert.deepEqual(r2.jobs.map((j) => [j.job.reason, j.job.similar]), [['pending_dup', PD_TX]]);
    // record 回的是相似（还带另一笔旧账）→ job 照样是 pending_dup、similar 用待接收那笔（p.similar 优先）
    const f3 = routes({ pendingTx: pdTxRes, record: asked('similar', OLD_TX) });
    const r3 = await run(note(PAY_TELCO), f3);
    assert.deepEqual(r3.jobs.map((j) => [j.job.reason, j.job.similar]), [['pending_dup', PD_TX]]);
    // 付款①–⑦都一样：对上就先问
    for (const [t] of PAY_NOTES) {
      const fx = routes({ pendingTx: pdTxRes, record: asked('big') });
      const rx = await run(note(t), fx);
      assert.equal(rec1(fx).p_mode, 'ask', t);
      assert.deepEqual(rx.jobs.map((j) => j.job.reason), ['pending_dup'], t);
    }
  });

  test(`${label}：Task 16b：svc_auto_pending_tx 回 null、已删（防御）→ 照记（auto）、样本 'pay'、日志空；回的不是账（字串、数字、阵列、缺栏位、金额不是整数）、出错（500、连不上、逾时、空内容）→ 照记、日志只有一行固定字「pending_tx: …」、不写 'error' event`, async () => {
    const timeout = () => { const e = new Error('FAKE 逾时'); e.name = 'TimeoutError'; throw e; };
    const cases = [
      ['null', () => jsonRes(200, null), false],
      ['已删', () => jsonRes(200, { ...PD_TX, deleted: true }), false],
      ['字串', () => jsonRes(200, 'FAKE TELCO'), true],
      ['数字', () => jsonRes(200, 10000), true],
      ['阵列', () => jsonRes(200, [PD_TX]), true],
      ['缺栏位', () => jsonRes(200, { id: OLDID, amount_minor: 10000 }), true],
      ['金额不是整数', () => jsonRes(200, { ...PD_TX, amount_minor: '10000' }), true],
      ['HTTP 500', () => jsonRes(500, { code: '55P03', message: 'FAKE TELCO 100.00' }), true],
      ['连不上', () => { throw new TypeError('FAKE TELCO 100.00'); }, true],
      ['逾时', timeout, true],
      ['空内容', () => new Response('', { status: 200 }), true],
    ];
    for (const [what, pendingTx, logged] of cases) {
      const f = routes({ begin: beginWith({ keep_samples: true }), pendingTx });
      const r = await run(note(PAY_TELCO), f);
      assertOk(r, what);
      assert.equal(f.callsTo('svc_auto_pending_tx').length, 1, what);
      assert.equal(rec1(f).p_mode, 'auto', what);
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded'], what);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => x.p_result), ['pay'], what);
      assert.deepEqual(eventKinds(f), [], what);
      if (logged) {
        assert.equal(r.logs.length, 1, `${what}：${r.logs.join(' | ')}`);
        assert.match(r.logs[0], /^\[auto-notify\] pending_tx: (?:rpc svc_auto_pending_tx 失败|失败)/, what);
        assertCleanLogs(r.logs, what, ['TELCO', '100.00', '10000', '55P03', OLDID]);
      } else {
        assert.deepEqual(r.logs, [], what);
      }
    }
  });

  test(`${label}：Task 16b：读分类回 null（没连接）→ 照旧先回 'no_tg'：不记、不问、不存样本、不交背景（svc_auto_pending_tx 回一笔也一样）`, async () => {
    const f = routes({ begin: beginWith({ keep_samples: true }), cats: () => jsonRes(200, null), pendingTx: pdTxRes });
    const r = await run(note(PAY_TELCO), f);
    assertOk(r, 'no_tg');
    assert.deepEqual(eventKinds(f), ['no_tg']);
    assert.equal(f.callsTo('svc_auto_record').length, 0);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    assert.equal(r.jobs.length, 0);
  });

  test(`${label}：Task 16b：待接收那则自己（付款⑧）、Apple Pay（直接记、排法对不上）、分不出的充值、收到转账都不叫 svc_auto_pending_tx（路由回一笔也照旧）`, async () => {
    const fP = routes({ pendingTx: pdTxRes });
    const rP = await run(note(PD_TEXT), fP);
    assert.equal(fP.callsTo('svc_auto_pending_tx').length, 0, '付款⑧');
    assert.equal(rec1(fP).p_mode, 'auto', '付款⑧');
    assert.deepEqual(bodiesOf(fP, 'svc_auto_claim'), [PD_CLAIM], '付款⑧ 照旧登记 K');
    assert.deepEqual(rP.jobs.map((j) => j.job.kind), ['recorded'], '付款⑧');
    const fA = apRoutes({ pendingTx: pdTxRes });
    const rA = await run(noteW(AP_FIELDS), fA);
    assert.equal(fA.callsTo('svc_auto_pending_tx').length, 0, 'Apple Pay');
    assert.equal(rec1(fA).p_mode, 'auto', 'Apple Pay');
    assert.deepEqual(rA.jobs.map((j) => j.job.kind), ['recorded'], 'Apple Pay');
    const fU = apRoutes({ pendingTx: pdTxRes, record: asked('big') });
    const rU = await run(noteW(AP_UNSURE), fU);
    assert.equal(fU.callsTo('svc_auto_pending_tx').length, 0, 'Apple Pay unsure');
    assert.deepEqual(rU.jobs.map((j) => j.job.reason), ['unsure'], 'Apple Pay unsure');
    const fT = routes({ pendingTx: pdTxRes, record: asked('big') });
    const rT = await run(note(TOPUP_ODD), fT);
    assert.equal(fT.callsTo('svc_auto_pending_tx').length, 0, 'topup_unsure');
    assert.deepEqual(rT.jobs.map((j) => j.job.reason), ['topup'], 'topup_unsure');
    const fX = routes({ pendingTx: pdTxRes, record: asked('big') });
    const rX = await run(note(XFER), fX);
    assert.equal(fX.callsTo('svc_auto_pending_tx').length, 0, '收到转账');
    assert.deepEqual(rX.jobs.map((j) => j.job.reason), ['income'], '收到转账');
    // 对照：同一个路由，一般 TNG 付款有叫到、改成先问
    const f0 = routes({ pendingTx: pdTxRes, record: asked('big') });
    const r0 = await run(note(PAY_TELCO), f0);
    assert.equal(f0.callsTo('svc_auto_pending_tx').length, 1);
    assert.deepEqual(r0.jobs.map((j) => j.job.reason), ['pending_dup']);
  });

  test(`${label}：Task 16b：备注清完是空的（商家「www.」）→ 不叫 svc_auto_pending_tx（SQL 收不了空备注）、照记（auto）、日志空`, async () => {
    const t = '您已支付了RM16.40给 www.。';
    assert.deepEqual(tngParse(t), { type: 'pay', amountMinor: 1640, merchant: 'www.' });   // 对照：拆法
    const f = routes({ pendingTx: pdTxRes });
    const r = await run(note(t), f);
    assertOk(r, '空备注');
    assert.equal(f.callsTo('svc_auto_pending_tx').length, 0);
    const b = rec1(f);
    assert.deepEqual([b.p_mode, b.p_note], ['auto', '']);
    assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded']);
    assert.deepEqual(r.logs, []);
  });

  test(`${label}：Task 16f：备注不是空的、但比对名是空的（商家「...」「www....」→ 备注「...」，tngCleanName 留着）→ 不叫 svc_auto_pending_tx（路由回一笔也照旧）、照记（auto、备注照原样）、日志空`, async () => {
    for (const [t, merchant] of [['您已支付了RM16.40给 ...', '...'], ['您已支付了RM16.40给 www....', 'www....'], ['您已支付了... RM16.40', '...']]) {
      assert.deepEqual(tngParse(t), { type: 'pay', amountMinor: 1640, merchant }, t);   // 对照：拆法
      const f = routes({ pendingTx: pdTxRes });
      const r = await run(note(t), f);
      assertOk(r, t);
      assert.equal(f.callsTo('svc_auto_pending_tx').length, 0, t);
      const b = rec1(f);
      assert.deepEqual([b.p_mode, b.p_note], ['auto', '...'], t);
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded'], t);
      assert.deepEqual(r.logs, [], t);
    }
  });

  // ======================= 试用期样本打码（第二批 Task 16d，用户 12-20 答 R6）=======================
  // anSample 先照旧拿掉 NUL、落单代理字元（Postgres 存不了），再过 tngSampleMask（「账户号码」后面的号码、像电话的数字 → xxx）。
  // 所有来源的样本都过（TNG 各种结果、Apple Pay 三段、来源不认得的）；去重 hash、记账、AI 照原文。全是假商家、假号码。
  // NUL、落单代理字元一律用 String.fromCharCode 造（原始码里不放原字元、也不放跳脱写法）
  const SM_NUL = String.fromCharCode(0);
  const SM_HI = String.fromCharCode(0xd800);   // 落单的高代理
  const SM_LO = String.fromCharCode(0xdc00);   // 落单的低代理
  const SM_PD_SAVED = 'FAKE TELCO: RM100.00已从您的TNG eWallet中扣除。您支付给FAKE TELCO 账户号码 xxx 的款项正待商家接收。';
  const SM_HN = 'FAKE TELCO 账户号码 00000 RM100.00 已扣除';   // 短账号（5 位，只有「账户号码」那条打得到）→ has_number
  const SM_HN_SAVED = 'FAKE TELCO 账户号码 xxx RM100.00 已扣除';
  const smHashes = (f) => [...bodiesOf(f, 'svc_auto_record'), ...bodiesOf(f, 'svc_auto_claim')].map((b) => b.p_hash);

  test(`${label}：Task 16d：TNG 各种结果的样本 p_text 都是打码后的字（付款、待接收、has_number、认不出、商家取消、要丢、收到转账）；去重 hash 照原文算；记账、AI 照原文`, async () => {
    // [原文, 样本 result, 存进去的字, 有没有去重 hash（要丢的没有）]
    const cases = [
      ['您已支付了RM16.40给 FAKE 012-345 6789。', 'pay', '您已支付了RM16.40给 FAKE xxx。', true],
      [PD_TEXT, 'pay', SM_PD_SAVED, true],
      [SM_HN, 'has_number', SM_HN_SAVED, true],
      ['FAKE 商店 欢迎光临 RM5 热线 012-345 6789', 'unknown', 'FAKE 商店 欢迎光临 RM5 热线 xxx', true],
      [PC_TEXT, 'pay_cancel', '您的RM100.00 交易已被商家取消。交易参考(FAKExxx)。更多详情，请前往交易记录页面。', true],
      ['Top Up RM50.00 berjaya 012-345 6789', 'drop', 'Top Up RM50.00 berjaya xxx', false],
      ['AH FAKE 012-345 6789已转账 RM 300.00 给您。', 'transfer_in', 'xxx已转账 RM 300.00 给您。', true],
      [XFER2, 'transfer_in', 'xxx已转账RM300.00 给您。点击此处查看交易详情。', true],
      ['AH FAKE已转账RM300.00 给您。以后多的话', 'unknown', 'xxx已转账RM300.00 给您。以后多的话', true],
      [REMIT, 'pay', 'RM 26.00已成功汇款到 xxx。', true],
      [`提醒：${REMIT}`, 'unknown', '提醒：RM 26.00已成功汇款到 xxx。', true],
    ];
    for (const [t, result, saved, hashed] of cases) {
      const f = routes({ begin: beginWith({ keep_samples: true }) });
      const r = await run(note(t), f);
      assertOk(r, t);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt'), [{
        p_user: UID, p_src: 'tng', p_text: saved, p_at: new Date(AT_SEC * 1000).toISOString(), p_result: result, p_src_raw: SRC,
      }], t);
      if (hashed) {
        assert.ok(smHashes(f).includes(hashOf(t, AT_SEC)), `${t}：去重 hash 照原文`);
        assert.ok(!smHashes(f).includes(hashOf(saved, AT_SEC)), `${t}：不是打码后的 hash`);
      }
    }
    // 记账的备注：像电话的号码拿掉（认字补齐，2026-12-28；以前照留）
    const f = routes();
    await run(note('您已支付了RM16.40给 FAKE 012-345 6789。'), f);
    assert.equal(rec1(f).p_note, 'FAKE');
    // 汇款：存的字遮了名字，记账写的名字照旧；最后面多那一句，店名不带着它、去重照整则原文（用户 2026-12-25）
    for (const [t, name] of [[REMIT, 'FAKE PERSON'], [`${REMIT}点击此处查看交易详情。`, 'FAKE PERSON'], [`${PAY2}点击此处查看交易详情。`, 'FAKE KOPI SDN BHD']]) {
      const fr = routes({ begin: beginWith({ keep_samples: true }) });
      await run(note(t), fr);
      assert.deepEqual([rec1(fr).p_note, rec1(fr).p_hash, rec1(fr).p_mode], [name, hashOf(t, AT_SEC), 'auto'], t);
    }
    // 对照：AI 照原文——认不出、有钱字眼与金额、同意 AI → ai_unknown 的 text 是正规化后的原文；样本是打码后的字
    const ta = 'You paid RM16.40 to FAKE 012-345 6789';
    const fa = routes({ begin: beginWith({ keep_samples: true, ai_ok: true }) });
    const ra = await run(note(ta), fa);
    assert.deepEqual(ra.jobs.map((j) => [j.job.kind, j.job.text]), [['ai_unknown', tngNormalize(ta)]]);
    assert.deepEqual(bodiesOf(fa, 'svc_auto_sample_opt').map((x) => [x.p_text, x.p_result]), [['You paid RM16.40 to FAKE xxx', 'unknown']]);
  });

  test(`${label}：Task 16d：Apple Pay 三段（直接记）、来源不认得（三段、只有正文、TNG 句子）的样本也打码；Apple Pay 去重 hash 照原文`, async () => {
    const fields = { ti: AP_CARD, st: 'FAKE 012-345 6789', t: 'MYR 43.15' };
    const savedW = '标题：FAKEBANK\n副标题：FAKE xxx\n正文：MYR 43.15';
    const f = apRoutes({ begin: beginWith({ keep_samples: true }) });
    const r = await run(noteW(fields, { src: '钱包' }), f);
    assertOk(r, 'Apple Pay');
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => [x.p_src, x.p_text, x.p_result]), [['applepay', savedW, 'pay']]);
    assert.equal(rec1(f).p_hash, apHash(fields, AT_SEC));
    for (const [body, saved] of [
      [noteW(fields, { src: 'FakeBank' }), savedW],
      [noteW({ t: 'FAKE 012-345 6789\nMYR 43.15' }, { src: 'FakeBank' }), 'FAKE xxx\nMYR 43.15'],
      [note('您已支付了RM16.40给 FAKE 012-345 6789。', { src: 'FakeBank' }), '您已支付了RM16.40给 FAKE xxx。'],
    ]) {
      const f2 = routes({ begin: beginWith({ keep_samples: true }) });
      const r2 = await run(body, f2);
      assertOk(r2, saved);
      assert.deepEqual(bodiesOf(f2, 'svc_auto_sample_opt').map((x) => [x.p_src, x.p_text, x.p_result, x.p_src_raw]),
        [[null, saved, 'unsupported', 'FakeBank']], saved);
    }
  });

  test(`${label}：Task 16d：号码中间、「账户号码」旁边夹 NUL 或落单代理字元 → 存的是 xxx（先拿掉 NUL、落单代理字元，再打码）`, async () => {
    const cases = [
      [`FAKE 热线 0123${SM_NUL}456789`, 'unknown', 'FAKE 热线 xxx'],
      [`FAKE 热线 0123${SM_HI}456789`, 'unknown', 'FAKE 热线 xxx'],
      [`FAKE 热线 0123${SM_LO}456789`, 'unknown', 'FAKE 热线 xxx'],
      [`FAKE TELCO 账户${SM_NUL}号码 00000 RM100.00 已扣除`, 'has_number', SM_HN_SAVED],
      [`FAKE TELCO 账户号码${SM_HI} 00000 RM100.00 已扣除`, 'has_number', SM_HN_SAVED],
      [`FAKE TELCO 账户号码 000${SM_LO}00 RM100.00 已扣除`, 'has_number', SM_HN_SAVED],
    ];
    for (const [t, result, saved] of cases) {
      assert.equal(tngParse(t).type, result, `${JSON.stringify(t)}：对照：拆法`);
      const f = routes({ begin: beginWith({ keep_samples: true }) });
      const r = await run(note(t), f);
      assertOk(r, JSON.stringify(t));
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => [x.p_text, x.p_result]), [[saved, result]], JSON.stringify(t));
    }
  });

  test(`${label}：Task 16d：同一则带号码的通知重送 → 第二次 dup、只存一次样本（打码后的字）；两次去重 hash 都是原文的 hash（打码不影响去重）`, async () => {
    for (const [t, rpc, saved] of [[PD_TEXT, 'svc_auto_record', SM_PD_SAVED], [SM_HN, 'svc_auto_claim', SM_HN_SAVED]]) {
      // 假服务器照 SQL：svc_auto_claim 与 svc_auto_record 共用同一张去重表
      const seen = new Set();
      const dupOf = (h) => { if (seen.has(h)) return true; seen.add(h); return false; };
      const f = routes({
        begin: beginWith({ keep_samples: true }),
        claim: (u, i, b) => jsonRes(200, { status: dupOf(b.p_hash) ? 'dup' : 'new' }),
        record: (u, i, b) => (dupOf(b.p_hash) ? jsonRes(200, { status: 'dup' }) : recorded(u, i, b)),
      });
      const r1 = await run(note(t), f);
      const r2 = await run(note(t), f);
      assert.equal(r1.jobs.length, 1, `${rpc}：第一次照常`);
      assert.equal(r2.jobs.length, 0, `${rpc}：第二次 dup`);
      assert.deepEqual(bodiesOf(f, rpc).map((b) => b.p_hash).filter((h) => h !== PD_K), [hashOf(t, AT_SEC), hashOf(t, AT_SEC)], rpc);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => x.p_text), [saved], rpc);
    }
  });

  // 修正第 1 轮（Task 16d 审核 I-2、M-1，主控裁定）：样本里的金额不被打码（经 anSample 存进去的字）
  test(`${label}：Task 16d 修正：样本打码不吃金额——账户号码后面接 RM／MYR 金额、RM 整数金额后面接电话、Apple Pay 正文「账户号码…换行 MYR 金额」，金额都完整`, async () => {
    for (const [t, saved] of [
      ['FAKE 账户号码 00000 RM50.00 已扣除', 'FAKE 账户号码 xxx RM50.00 已扣除'],
      ['FAKE 商店 RM50 热线 0123456789', 'FAKE 商店 RM50 热线 xxx'],
    ]) {
      const f = routes({ begin: beginWith({ keep_samples: true }) });
      const r = await run(note(t), f);
      assertOk(r, t);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => x.p_text), [saved], t);
    }
    const fields = { ti: AP_CARD, st: AP_SHOP, t: '账户号码 00000\nMYR 43.15' };
    const fw = apRoutes({ begin: beginWith({ keep_samples: true }) });
    const rw = await run(noteW(fields, { src: '钱包' }), fw);
    assertOk(rw, 'Apple Pay');
    assert.deepEqual(bodiesOf(fw, 'svc_auto_sample_opt').map((x) => x.p_text), [`标题：FAKEBANK\n副标题：${AP_SHOP}\n正文：账户号码 xxx\nMYR 43.15`]);
    const fu = routes({ begin: beginWith({ keep_samples: true }) });
    await run(noteW({ t: '账户号码\nFAKE SHOP\nMYR 43.15' }, { src: 'FakeBank' }), fu);
    assert.deepEqual(bodiesOf(fu, 'svc_auto_sample_opt').map((x) => x.p_text), ['账户号码\nxxx\nMYR 43.15']);
  });

  // ======================= 认字补齐（第四批第 2 段，用户 2026-12-28）=======================
  test(`${label}：认字补齐：转账给别人、扫码付款「e-wallet／商家参考号」→ 直接记（auto，名字当备注，照样查待接收）；样本遮收款人的名字`, async () => {
    for (const [t, minor, want, saved] of [
      ['您已成功转账RM 50.00 给FAKE BIN PERSON。', 5000, 'FAKE BIN PERSON', '您已成功转账RM 50.00 给xxx。'],
      ['FAKE CAFE：RM118.50已从您的TNG e-wallet中扣除。商家参考号123a4bcd', 11850, 'FAKE CAFE', 'FAKE CAFE：RM118.50已从您的TNG e-wallet中扣除。商家参考号123a4bcd'],
    ]) {
      const f = routes({ begin: beginWith({ ai_ok: true, keep_samples: true }) });
      const r = await run(note(t), f);
      assertOk(r, t);
      const x = rec1(f);
      assert.deepEqual([x.p_mode, x.p_kind, x.p_amount_minor, x.p_note, x.p_hash], ['auto', 'expense', minor, want, hashOf(t, AT_SEC)], t);
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded'], t);
      assert.equal(f.callsTo('svc_auto_pending_tx').length, 1, t);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((y) => [y.p_text, y.p_result]), [[saved, 'pay']], t);
    }
  });

  test(`${label}：认字补齐：转给自己的 → 不直接记，走先问那条（ai_unknown）`, async () => {
    const t = '您已成功转账RM 50.00 给您的钱包。';
    const f = routes({ begin: beginWith({ ai_ok: true }) });
    const r = await run(note(t), f);
    assertOk(r, t);
    assert.equal(f.callsTo('svc_auto_record').length, 0);
    assert.deepEqual(r.jobs.map((j) => [j.job.kind, j.job.rmMinor]), [['ai_unknown', 5000]]);
  });

  test(`${label}：认字补齐：「您已收到 RM… 来自 … 用于 资金转账」→ 一律先问（ask、收入），样本遮名字`, async () => {
    const t = '您已收到 RM1,000.00 来自 FAKE PERSON 用于 资金转账';
    const f = routes({ begin: beginWith({ ai_ok: true, keep_samples: true }) });
    const r = await run(note(t), f);
    assertOk(r, t);
    const x = rec1(f);
    assert.deepEqual([x.p_mode, x.p_kind, x.p_amount_minor, x.p_note], ['ask', 'income', 100000, 'FAKE PERSON']);
    assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((y) => [y.p_text, y.p_result]), [['您已收到 RM1,000.00 来自 xxx用于 资金转账', 'transfer_in']]);
  });

  test(`${label}：认字补齐：「…用于」后面写别的也先问（写的字不进备注、问句）；写着失败、待接收的 → 只发看不懂的提醒，不记、不问 AI`, async () => {
    const f = routes({ begin: beginWith({ ai_ok: true }) });
    const r = await run(note('您已收到 RM20.00 来自 FAKE PERSON 用于 FAKE LUNCH'), f);
    assertOk(r, '用于别的');
    assert.deepEqual([rec1(f).p_mode, rec1(f).p_kind, rec1(f).p_amount_minor, rec1(f).p_note], ['ask', 'income', 2000, 'FAKE PERSON']);
    assert.ok(!JSON.stringify([r.jobs.map((j) => j.job), f.calls.map((c) => c.body)]).includes('FAKE LUNCH'));
    for (const t of ['您已收到 RM20.00 来自 FAKE PERSON 用于 资金转账 失败', '您已收到 RM20.00 来自 FAKE PERSON 用于 资金转账 待接收']) {
      const g = routes({ begin: beginWith({ ai_ok: true }) });
      const q = await run(note(t), g);
      assertOk(q, t);
      assert.equal(g.callsTo('svc_auto_record').length, 0, t);
      assert.deepEqual(q.jobs.map((j) => [j.job.kind, j.job.rmMinor]), [['notice', 2000]], t);
    }
  });

  test(`${label}：认字补齐：收到转账、对方只有号码 → 照样先问，备注和问句的名字都是空的（号码不进记账、job、日志）`, async () => {
    for (const t of ['0123456789已转账 RM100.00 给您。', '您已收到 RM100.00 来自 0123456789 用于 资金转账']) {
      const f = routes({ record: asked('big') });
      const r = await run(note(t), f);
      assertOk(r, t);
      assert.deepEqual([rec1(f).p_mode, rec1(f).p_kind, rec1(f).p_note], ['ask', 'income', ''], t);
      assert.deepEqual(r.jobs.map((j) => [j.job.kind, j.job.reason, j.job.who]), [['asked', 'income', '']], t);
      assert.ok(!JSON.stringify([r.jobs.map((j) => j.job), f.calls.map((c) => c.body)]).includes('0123456789'), t);
      assertCleanLogs(r.logs, t, ['0123456789']);
    }
  });

  test(`${label}：认字补齐：店名带号码的，待接收登记的 K ＝ 之后扫码、付款①查的 K（同一笔不会记两次）`, async () => {
    for (const [m, key] of [['FAKE 0123456789', 'fake'], ['0123456789', 'tng付款']]) {
      const K = await pdKey(10000, key);
      const fp = routes();
      assertOk(await run(note(pdTextOf(m)), fp), m);
      assert.deepEqual(bodiesOf(fp, 'svc_auto_claim').map((b) => b.p_hash), [K], `${m}：登记`);
      for (const t of [`${m}: RM100.00 已从您的 TNG eWallet 中扣除。商家参考编号 FAKE0001`, `您已支付了${m} RM100.00`]) {
        const f = routes();
        assertOk(await run(note(t), f), t);
        assert.deepEqual(bodiesOf(f, 'svc_auto_pending_tx').map((b) => b.p_hash), [K], t);
      }
    }
  });

  test(`${label}：认字补齐：广告 → 只写 event 'drop'，不提醒、不叫 AI；验证码 → 只写 event 'otp'、不存样本`, async () => {
    for (const [t, kind, samples] of [
      ['今天用 TNG 付款，赢取 RM500 现金', 'drop', ['drop']],
      ['首次用 TNG 付款，获取 RM5 回扣', 'drop', ['drop']],
      ['Your PIN is 123456', 'otp', []],
      ['您的動態驗證碼是 123456', 'otp', []],
    ]) {
      const f = routes({ begin: beginWith({ ai_ok: true, keep_samples: true }) });
      const r = await run(note(t), f);
      assertOk(r, t);
      assert.deepEqual(eventKinds(f), [kind], t);
      assert.equal(r.jobs.length, 0, t);
      assert.equal(f.callsTo('svc_auto_claim').length + f.callsTo('svc_auto_record').length, 0, t);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((y) => y.p_result), samples, t);
    }
  });

  test(`${label}：认字补齐：香港繁体的「銀包」当 Apple Pay 记；店名叫 TEN PIN 的不会当成验证码`, async () => {
    const fields = { ti: AP_CARD, st: 'FAKE TEN PIN 2099', t: 'MYR 43.15' };
    const f = apRoutes({ begin: beginWith({}) });
    const r = await run(noteW(fields, { src: '銀包' }), f);
    assertOk(r, '銀包');
    assert.deepEqual([rec1(f).p_src, rec1(f).p_amount_minor], ['applepay', 4315]);
    assert.deepEqual(eventKinds(f), []);
  });

  // ======================= 两分钟内同样的字来两次 → 先问（svc_auto_near，v5.6 第 2 段） =======================
  // 去重看「字＋通知时间」；这个只看字：时间差一两秒的同一则通知，以前会记成两笔

  const nearHash = (text) => sha256('\n' + text);
  const NEAR_TX = { ...OLD_TX, category_id: CAT_ID, note: 'FAKE KOPI SDN BHD' };
  const nearIs = (tx) => () => jsonRes(200, { near: true, tx });

  test(`${label}：付款 → 记账以前问 svc_auto_near（人、来源、只算字的 hash、金额；逾时 2 秒）；没有 → 照记`, async () => {
    const cases = [
      [note(PAY2), {}, 'tng', nearHash(tngNormalize(PAY2)), 1640], [note(QR), {}, 'tng', nearHash(tngNormalize(QR)), 2430],
      [note(TOPUP), {}, 'tng', nearHash(tngNormalize(TOPUP)), 5000], [note(PAY2, { at: undefined }), {}, 'tng', nearHash(tngNormalize(PAY2)), 1640],
      [noteW(AP_FIELDS), { cat: echoCat }, 'applepay', nearHash(wpDedupeText(AP_FIELDS)), 4315],
    ];
    for (const [body, o, src, hash, amt] of cases) {
      const f = routes(o);
      let r;
      const ms = await withTimeouts(async () => { r = await run(body, f); });
      assertOk(r);
      assert.deepEqual(bodiesOf(f, 'svc_auto_near'), [{ p_user: UID, p_src: src, p_hash: hash, p_amount_minor: amt }]);
      assert.equal(ms[f.calls.findIndex((c) => c.url.endsWith('/svc_auto_near'))], 2000);
      assert.equal(rec1(f).p_mode, 'auto');
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded']);
      assert.deepEqual(r.logs, []);
    }
  });

  test(`${label}：通知时间差 1 秒：去重的 hash 不同、near 的 hash 一样；两家店同金额（钱包）、一样的店不同金额 → near 的 hash 不同`, async () => {
    const both = async (body) => { const f = routes({ cat: echoCat }); await run(body, f); return [rec1(f).p_hash, bodiesOf(f, 'svc_auto_near')[0].p_hash]; };
    const [d1, n1] = await both(note(PAY2)); const [d2, n2] = await both(note(PAY2, { at: '2026-12-01T11:59:31+08:00' }));
    assert.notEqual(d1, d2);
    assert.equal(n1, n2);
    const near = async (fields) => (await both(noteW(fields)))[1];
    const a = await near(AP_FIELDS);
    assert.notEqual(a, await near({ ...AP_FIELDS, st: 'FAKE MART' }));
    assert.notEqual(a, await near({ ...AP_FIELDS, t: 'MYR 43.16' }));
    assert.equal(a, await near({ ...AP_FIELDS }));
  });

  test(`${label}：near 回 true → 不直接记：record 用 'ask'（其他参数照旧）→ job asked、reason 'similar'、similar＝那笔；还没建好（tx null）、已删 → similar null；样本照旧 'pay'`, async () => {
    for (const [tx, similar] of [[NEAR_TX, NEAR_TX], [null, null], [{ ...NEAR_TX, deleted: true }, null]]) {
      const f = routes({ begin: beginWith({ keep_samples: true }), near: nearIs(tx), record: asked('big') });
      const r = await run(note(PAY2), f);
      assertOk(r);
      const b = rec1(f);
      assert.deepEqual(b, {
        p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: hashOf(PAY2, AT_SEC), p_window_sec: 172800,
        p_mode: 'ask', p_kind: 'expense', p_amount_minor: 1640, p_category_id: CAT_ID, p_occurred_on: '2026-12-01',
        p_note: 'FAKE KOPI SDN BHD', p_big_minor: 100000,
      });
      assert.deepEqual(r.jobs.map((j) => j.job), [{ kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'similar', pending: pendOf(b), similar, who: 'FAKE KOPI SDN BHD' }]);
      assert.deepEqual(bodiesOf(f, 'svc_auto_sample_opt').map((x) => x.p_result), ['pay']);
      assert.deepEqual(eventKinds(f), []);
      assert.deepEqual(r.logs, []);
    }
    // 钱包、没连 Telegram 的人也一样；油站那句不带
    const w = routes({ cat: echoCat, near: nearIs(null), record: asked('big') });
    const rw = await run(noteW({ ...AP_FIELDS, t: 'MYR 200.00' }), w);
    assert.equal(rec1(w).p_mode, 'ask');
    assert.deepEqual(rw.jobs.map((j) => [j.job.reason, 'hold' in j.job, 'why' in j.job]), [['similar', false, false]]);
  });

  test(`${label}：near 回 true、第一则还没记好（tx null）→ 先等 1 秒才记账，让第一则先记；已经记好、没来过 → 不等`, async () => {
    for (const [near, want] of [[nearIs(null), [1000]], [nearIs({ ...NEAR_TX, deleted: true }), [1000]], [nearIs(NEAR_TX), []], [() => jsonRes(200, { near: false }), []], [() => jsonRes(500, {}), []]]) {
      const waits = [];
      const f = routes({ near, record: near ? asked('big') : undefined });
      await run(note(PAY2), f, { extra: { sleep: async (ms) => { await new Promise((ok) => setTimeout(ok, 5)); waits.push([ms, f.callsTo('svc_auto_record').length]); } } });
      assert.deepEqual(waits, want.map((ms) => [ms, 0]), '等的时候还没记账');
      assert.equal(f.callsTo('svc_auto_record').length, 1);
    }
  });

  test(`${label}：near 出错（资料库还没有这个函数、500、连不上、逾时、空内容）、回的不对 → 照记、日志一行固定字、不写 'error' event`, async () => {
    const cases = [
      () => jsonRes(404, { code: 'PGRST202' }), () => jsonRes(500, { code: '55P03', message: 'FAKE KOPI 16.40' }), () => { throw new TypeError('FAKE KOPI 16.40'); },
      () => { const e = new Error('FAKE'); e.name = 'TimeoutError'; throw e; }, () => new Response('', { status: 200 }),
      () => jsonRes(200, null), () => jsonRes(200, true), () => jsonRes(200, []), () => jsonRes(200, {}), () => jsonRes(200, { near: 'true', tx: null }), () => jsonRes(200, { near: 1, tx: null }),
      () => jsonRes(200, { near: true }), () => jsonRes(200, { near: true, tx: 'FAKE KOPI' }), () => jsonRes(200, { near: true, tx: { ...NEAR_TX, amount_minor: '1640' } }),
    ];
    for (const [i, near] of cases.entries()) {
      const f = routes({ near });
      const r = await run(note(PAY2), f);
      assertOk(r, String(i));
      assert.equal(rec1(f).p_mode, 'auto', String(i));
      assert.deepEqual(r.jobs.map((j) => j.job.kind), ['recorded'], String(i));
      assert.deepEqual(eventKinds(f), [], String(i));
      assert.equal(r.logs.length, 1, String(i));
      assert.match(r.logs[0], /^\[auto-notify\] near: rpc svc_auto_near 失败/, String(i));
      assertCleanLogs(r.logs, `near ${i}`, ['KOPI', '16.40', '1640', '55P03', OLDID]);
    }
  });

  test(`${label}：本来就先问的不问 near：分不出的充值、收到转账、钱包排法对不上、退款、认不出；待商家接收那笔对上了 → 照旧 'pending_dup'`, async () => {
    for (const body of [note(TOPUP_ODD), note(XFER), note(UNK_MONEY), noteW(AP_UNSURE), noteW(AP_NOTICES[0][1])]) {
      const f = routes({ cat: echoCat, near: nearIs(NEAR_TX), record: asked('big') });
      await run(body, f);
      assert.equal(f.callsTo('svc_auto_near').length, 0, JSON.stringify(body));
    }
    const f = routes({ pendingTx: pdTxRes, near: nearIs(NEAR_TX), record: asked('big') });
    const r = await run(note(PAY_TELCO), f);
    assert.deepEqual(r.jobs.map((j) => [j.job.reason, j.job.similar]), [['pending_dup', PD_TX]]);
    // 待接收那则自己来两次：第二次先问，记号 K 照样登记
    const g = routes({ near: nearIs(null), record: asked('big') });
    const rg = await run(note(PD_TEXT), g);
    assert.deepEqual(rg.jobs.map((j) => j.job.reason), ['similar']);
    assert.deepEqual(bodiesOf(g, 'svc_auto_claim').map((b) => b.p_hash), [PD_K]);
  });

  test(`${label}：near 回 true、record 回 dup（一模一样的重送）→ 什么都不送、不存样本；没连接（读分类 null）→ 照旧 'no_tg'、不记`, async () => {
    const f = routes({ begin: beginWith({ keep_samples: true }), near: nearIs(NEAR_TX), record: () => jsonRes(200, { status: 'dup' }) });
    const r = await run(note(PAY2), f);
    assertOk(r);
    assert.equal(r.jobs.length, 0);
    assert.equal(f.callsTo('svc_auto_sample_opt').length, 0);
    const g = routes({ near: nearIs(NEAR_TX), cats: () => jsonRes(200, null) });
    await run(note(PAY2), g);
    assert.deepEqual(eventKinds(g), ['no_tg']);
    assert.equal(g.callsTo('svc_auto_record').length, 0);
  });
}

// ======================= Task 13（第二批，用户答第 3 题）：分不出的充值改问句、按［要记］记成「话费充值」 =======================
test('原始码（Task 13）：分不出的充值的备注用 tng-parse 的 TNG_TOPUP_NAME（单行 import），拿掉 AN_TOPUP_UNSURE_NOTE', () => {
  assert.doesNotMatch(SRC_CODE, /AN_TOPUP_UNSURE_NOTE/);
  assert.match(SRC_CODE, /^import \{[^}]*\bTNG_TOPUP_NAME\b[^}]*\} from '\.\.\/_shared\/tng-parse\.ts';$/m);
  // 对照：同一行照旧 import tngParse（确认对的是 tng-parse 那一行、doesNotMatch 不是空过）
  assert.match(SRC_CODE, /^import \{[^}]*\btngParse\b[^}]*\} from '\.\.\/_shared\/tng-parse\.ts';$/m);
  assert.match(SRC_CODE, /^const AN_CAT_NAME = /m);
});

// ======================= Task 16（第二批，用户 12-15 答 P3）=======================
test('原始码（Task 16）：记号 K 开头的 NUL 用 String.fromCharCode(0) 写（刚好一处）；原始码里没有真的 NUL 字元', () => {
  assert.equal(count1(SRC_CODE, "String.fromCharCode(0) + 'tng-pending\\n'"), 1);
  assert.equal(SRC_CODE.includes(String.fromCharCode(0)), false);
  // 对照：真的读到了原始码（不是空字串）
  assert.match(SRC_CODE, /^export async function handleAutoNotify\(/m);
});
