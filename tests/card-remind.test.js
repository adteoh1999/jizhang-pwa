// Task 21：card-remind Edge Function（排程每天马来西亚 09:00、12:00 POST 进来，用 Telegram bot 提醒卡片到期）。
// 原始档与打包档都跑；fetch 一律假的（没设定的网址丢错，绝不连网）；背景工作用注入的 waitUntil 收下、跑完再看。
// 讯息原句照简报（附录 A＋用户 2026-12-11 定的合并样子、日期用「号」），逐字比对。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createECDH, createDecipheriv, hkdfSync } from 'node:crypto';
import { loadBoth, fakeFetch, jsonRes, envOf } from './helpers/edge-fn.js';
import { pushDeclarative } from '../supabase/functions/_shared/push.ts';

// 全是假的测试资料（假 uuid、假 telegram id、假密钥）
const BASE = 'https://p.supabase.co';
const KEY = 'sb_secret_test';
const BOT = '1234567:FAKE-bot-token-for-tests-only_xx';
const SECRET = 'cr-fake-secret-for-tests-only-0123456789';
const ENV_OBJ = { SUPABASE_URL: BASE, SUPABASE_SECRET_KEYS: `{"default":"${KEY}"}`, TELEGRAM_BOT_TOKEN: BOT, CARD_REMIND_SECRET: SECRET };
const ENV = envOf(ENV_OBJ);
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';
const TG1 = 7000000101;
const TG2 = 7000000202;
const TG3 = 7000000303;
// 2026-12-12 09:00 马来西亚＝UTC 01:00（排程 0 1 * * *）
const NOW = Date.UTC(2026, 11, 12, 1, 0, 0);
const TODAY = '2026-12-12';
const at = (iso) => Date.parse(iso);   // 'YYYY-MM-DDTHH:MM:SS+08:00' → 毫秒

const KB = { inline_keyboard: [[{ text: '打开卡包', web_app: { url: 'https://jizhang.adteoh.com/?tab=cards' } }]] };
const HINT = '还了的话，去卡包按一下「我还了」';
const HEAD = '⏰ 这几张要还了：';

const cid = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// 卡片只有 targets 给的 8 栏；预设每月 15 号到期、还没还过、很早就开始算
const card = (n, o = {}) => ({
  id: cid(n), name: 'Maybank', type: '信用卡', due_kind: 'monthly', due_month: null, due_day: 15, paid_through: '', start_on: '2026-01-01', ...o,
});
// extra 放第二批 targets2 多的栏位（channel、subs）；不给就跟以前一样
const row = (user, tg, cards, extra = {}) => ({ user_id: user, telegram_id: tg, cards, ...extra });

// reserve 预设：照收到的项目全部登记成功（回实际插进的项目，栏位同 07 档）
const echoReserve = (u, i, b) => jsonRes(200, b.p_items.map(({ card_id, period, kind, due_on }) => ({ card_id, period, kind, due_on })));
const tgOk = () => jsonRes(200, { ok: true, result: { message_id: 1 } });
// 假推送主机（订阅网址都用这个主机）
const PUSH_FAKE_HOST = 'web.push.apple.com';
// 第二批：推送的 body 是 Uint8Array，共用的 fakeFetch 会 JSON.parse 收不了 → 包一层：
// 主机是假推送主机的由包装层自己接（原样记下 body、交给 push），其他网址交给原本的 fakeFetch；
// 包装层自己维护一份合并的 calls（照实际呼叫顺序）与 callsTo，形状同 fakeFetch。没有推送时结果跟以前一模一样。
function routes({
  targets = [], reserve = echoReserve, release = () => new Response(null, { status: 204 }), send = tgOk,
  results = () => new Response(null, { status: 204 }), push = () => new Response(null, { status: 201 }),
} = {}) {
  const inner = fakeFetch([
    ['/rpc/svc_card_remind_targets', typeof targets === 'function' ? targets : () => jsonRes(200, targets)],
    ['/rpc/svc_card_remind_reserve', reserve],
    ['/rpc/svc_card_remind_release', release],
    ['/rpc/svc_push_results', results],
    ['https://api.telegram.org/bot', send],
  ]);
  const calls = [];
  const f = async (url, init = {}) => {
    let host = '';
    try { host = new URL(String(url)).hostname; } catch { host = ''; }
    if (host === PUSH_FAKE_HOST) {
      calls.push({ url: String(url), init, body: init.body });
      return push(String(url), init);
    }
    const n = inner.calls.length;
    const p = inner(url, init);   // fakeFetch 在第一个 await 之前就记下这次呼叫
    if (inner.calls.length > n) calls.push(inner.calls[n]);
    return p;
  };
  f.calls = calls;
  f.callsTo = (part) => calls.filter((c) => c.url.includes(part));
  return f;
}

async function quiet(fn) {
  const logs = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.map(String).join(' '));
  try { return { r: await fn(), logs }; } finally { Object.assign(console, orig); }
}

// 记下每次 AbortSignal.timeout 的毫秒数（每个 fetch 前刚好建一个，跟 f.calls 一一对应）
async function withTimeouts(fn) {
  const orig = AbortSignal.timeout;
  const seen = [];
  AbortSignal.timeout = (ms) => { seen.push(ms); return orig.call(AbortSignal, ms); };
  try { await fn(); } finally { AbortSignal.timeout = orig; }
  return seen;
}

// 每次呼叫的简称（看顺序用）
const shortOf = (c) => {
  if (c.url.includes('/rpc/')) return c.url.split('/rpc/')[1].replace('svc_card_remind_', '').replace(/^targets2$/, 'targets') + (c.body?.p_user ? `:${c.body.p_user.slice(0, 2)}` : '');
  if (c.url.includes('api.telegram.org')) return `send:${String(c.body?.chat_id).slice(-3)}`;
  return c.url;
};

// 日志不能有：名称、类型、卡片 id、user id、telegram id、密钥、secret key、bot token
const NAMES = ['Maybank', 'CIMB', 'Public Bank', 'Apple', 'iPhone', '安信', '中信', '信用卡', '车贷'];
function assertCleanLogs(logs, what) {
  const all = logs.join('\n');
  assert.ok(logs.length > 0, `${what}：应该有日志`);
  for (const s of [...NAMES, U1, U2, U3, String(TG1), String(TG2), String(TG3), SECRET, KEY, BOT, 'c0000000', '7000000']) {
    assert.ok(!all.includes(s), `${what}：日志不能含 ${s.slice(0, 12)}…`);
  }
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(all), `${what}：日志不能含 uuid`);
}

// ---- 第二批 Task 4：App 推送用的测试工具 ----
// 手机端测试金钥与 auth：RFC 8291 第 5 节的公开例子（不是我们的金钥），抄自 tests/push-shared.test.js:18-20
//（出处 WebKit Tools/TestWebKitAPI/Tests/WebCore/PushMessageCrypto.cpp:53-55）
const UA_PUB = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const UA_PRIV = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
const UA_AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const APP_GONE = '主屏幕的记账 App 收不到通知了，打开它，到「设置 › 卡包到期提醒」再开一次就好。';
const PUSH_URL = 'https://jizhang.adteoh.com/?tab=cards';
const sid = (n) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ep = (n) => `https://${PUSH_FAKE_HOST}/QFAKE-sub-${n}`;
// 一个订阅（targets2 的 subs 一项）；全部用同一组手机端金钥，测试才解得开
const sub = (n, o = {}) => ({ id: sid(n), endpoint: ep(n), p256dh: UA_PUB, auth: UA_AUTH, ...o });

// 解推送 body（aes128gcm，只用 node:crypto）：抄自 tests/push-shared.test.js:71-97 的 wpDecrypt
function wpDecrypt(body, uaPrivB64u = UA_PRIV, authB64u = UA_AUTH) {
  const unb64 = (s) => Buffer.from(s, 'base64url');
  const buf = Buffer.from(body);
  if (buf.length < 86 + 17) throw new Error('太短');
  const salt = buf.subarray(0, 16);
  const rs = buf.readUInt32BE(16);
  const idlen = buf[20];
  if (rs !== 4096) throw new Error('rs 不是 4096');
  if (idlen !== 65) throw new Error('idlen 不是 65');
  const asPub = buf.subarray(21, 86);
  const ct = buf.subarray(86);
  if (ct.length > rs) throw new Error('不是单一记录');
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(unb64(uaPrivB64u));
  const uaPub = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(asPub);
  const zero = Buffer.from([0]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, unb64(authB64u), Buffer.concat([Buffer.from('WebPush: info'), zero, uaPub, asPub]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm'), zero]), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: nonce'), zero]), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const padded = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let end = padded.length;
  while (end > 0 && padded[end - 1] === 0) end--;
  if (end === 0 || padded[end - 1] !== 2) throw new Error('padding 不对');
  return padded.subarray(0, end - 1).toString('utf8');
}

// 测试用 VAPID 金钥（临时产生；抄自 tests/push-shared.test.js:100 的 newVapid）。V2 只拿来做「私钥跟公钥配不上」
async function newVapid() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = Buffer.from(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))).toString('base64url');
  return { d: jwk.d, pub };
}
const V = await newVapid();
const V2 = await newVapid();
const ENV_PUSH_OBJ = { ...ENV_OBJ, VAPID_PRIVATE_KEY: V.d };
const ENV_PUSH = envOf(ENV_PUSH_OBJ);
// 整个推送 JSON 的 UTF-8 bytes（用 push.ts 的 pushDeclarative 实际算）
const pushBytesOf = (body) => Buffer.byteLength(pushDeclarative('卡包提醒', body, PUSH_URL, 'card-remind'));
const st = (s) => () => new Response(null, { status: s });
const timedOut = () => Promise.reject(new DOMException('signal timed out', 'TimeoutError'));
// 订阅 1 用 a、其他用 b
const by1 = (a, b) => (u, i) => (u.endsWith('QFAKE-sub-1') ? a : b)(u, i);

// ---- 原始码的形状（打包规则） ----
const SRC_CODE = readFileSync(new URL('../supabase/functions/card-remind/index.ts', import.meta.url), 'utf8');

test('原始码：顶层名字一律 cr／Cr／CR_ 开头（打包后跟共用档在同一个档，不能撞名）', () => {
  const re = /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm;
  const names = [...SRC_CODE.matchAll(re)].map((m) => m[1]);
  assert.ok(names.length >= 8, '应该抓到几个顶层名字：' + names.join(','));
  for (const n of ['crHandle', 'CrDeps']) assert.ok(names.includes(n), n);
  assert.deepEqual(names.filter((n) => !/^(cr|Cr|CR_)/.test(n)), []);
});

test('原始码：含 _shared 的每一行都是单行 import（打包规则），用到 http、telegram、card-periods、push', () => {
  const lines = SRC_CODE.split('\n').filter((l) => l.includes('_shared'));
  for (const l of lines) assert.match(l, /^import\s+\{[^}]*\}\s+from\s+'\.\.\/_shared\/[\w.-]+\.ts';$/, l);
  const files = lines.map((l) => l.match(/_shared\/([\w.-]+\.ts)/)[1]).sort();
  assert.deepEqual(files, ['card-periods.ts', 'http.ts', 'push.ts', 'telegram.ts']);
});

test('原始码：不碰 svc_auto_tg_blocked、bot 的锁，不带 parse_mode（对照：有叫 reserve）', () => {
  assert.doesNotMatch(SRC_CODE, /svc_auto_tg_blocked|bot_lock_user|parse_mode/);
  assert.match(SRC_CODE, /'svc_card_remind_reserve'/);
  assert.match(SRC_CODE, /'svc_card_remind_release'/);
});

test('原始码（护栏）：密钥用固定时间比较 tgSecretEqual（行为测不出差别，所以锁原始码）', () => {
  assert.match(SRC_CODE, /await tgSecretEqual\(req\.headers\.get\('x-card-remind-secret'\), want\)/);
  assert.doesNotMatch(SRC_CODE, /x-card-remind-secret'\)\s*(===|!==|==|!=)/);
});

// 去掉注释（先 /* */、再 //；网址里的 :// 不算注释）：注释里写 .catch( 不能让下面那条护栏照过
const SRC_NC = SRC_CODE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

test('原始码（护栏）：交给 waitUntil 的 promise 一定先接 .catch(（背景出错也不会交出会 reject 的 promise；行为测不出来，所以锁原始码）', () => {
  const start = SRC_NC.indexOf('function crHandOff(deps: CrDeps, today: string): void {');
  assert.ok(start >= 0, '找不到 crHandOff');
  const end = SRC_NC.indexOf('function crWaitUntil(p: Promise<unknown>): void {', start);
  assert.ok(end > start, '找不到 crHandOff 的结尾（下一个函数 crWaitUntil）');
  const body = SRC_NC.slice(start, end);
  // 整份只有这一处把 promise 交给注入的 waitUntil
  assert.equal(SRC_NC.split('deps.waitUntil').length - 1, 1, '交给 waitUntil 的地方应该只有 crHandOff 一处');
  const m = body.match(/\(deps\.waitUntil \?\? crWaitUntil\)\((\w+)\);/);
  assert.ok(m, '找不到交给 waitUntil 的那一句');
  assert.match(body, new RegExp(`const ${m[1]} = \\w+\\.catch\\(`), `交给 waitUntil 的 ${m[1]} 要先接 .catch(`);
});

for (const [label, mod] of await loadBoth('card-remind')) {
  // 送一个请求；waitUntil 收背景的 promise，跑完再看。回传 { res, body, logs, waits, sends }
  const run = async (f, { env = ENV, method = 'POST', secret = SECRET, now = () => new Date(NOW) } = {}) => {
    const waits = [];
    const deps = { env, fetch: f, now, waitUntil: (p) => waits.push(p) };
    const headers = { 'Content-Type': 'application/json' };
    if (secret !== null) headers['x-card-remind-secret'] = secret;
    const hasBody = method !== 'GET' && method !== 'HEAD';
    const request = new Request(`${BASE}/functions/v1/card-remind`, { method, headers, body: hasBody ? '{}' : undefined });
    const { r: res, logs } = await quiet(async () => {
      const x = await mod.crHandle(request, deps);
      await Promise.all(waits);
      return x;
    });
    const body = method === 'HEAD' ? null : await res.json();
    return { res, body, logs, waits, sends: f.callsTo('api.telegram.org').map((c) => c.body) };
  };
  const textsOf = (f) => f.callsTo('api.telegram.org').map((c) => c.body.text);
  const reservesOf = (f) => f.callsTo('svc_card_remind_reserve').map((c) => c.body);
  const releasesOf = (f) => f.callsTo('svc_card_remind_release').map((c) => c.body);
  // 一个人、几张卡；回传送出去的讯息
  const one = async (cards, opts = {}) => {
    const f = routes({ targets: [row(U1, TG1, cards)], ...(opts.routes ?? {}) });
    const out = await run(f, opts);
    return { f, ...out, texts: textsOf(f), reserves: reservesOf(f), releases: releasesOf(f) };
  };

  // ======================= 入口：方法、认人、回应 =======================

  test(`${label}：不是 POST → 405，不碰资料库、不交背景`, async () => {
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const f = routes();
      const { res, body, waits } = await run(f, { method });
      assert.equal(res.status, 405, method);
      assert.deepEqual(body, { ok: false });
      assert.equal(f.calls.length, 0, method);
      assert.equal(waits.length, 0, method);
    }
  });

  // （header 值头尾的空白 Fetch 会自己去掉，送不出「多空白」的密钥，所以不测那种）
  test(`${label}：密钥不对、没带、大小写不同、多一个字、少一个字 → 401，不碰资料库、不交背景`, async () => {
    for (const secret of ['wrong-secret-xxxxxxxxxxxxxxxxxxxxxxx', null, '', SECRET.toUpperCase(), SECRET + 'x', SECRET.slice(0, -1)]) {
      const f = routes();
      const { res, body, waits, logs } = await run(f, { secret });
      assert.equal(res.status, 401, String(secret));
      assert.deepEqual(body, { ok: false });
      assert.equal(f.calls.length, 0);
      assert.equal(waits.length, 0);
      assert.ok(logs.some((l) => l.includes('密钥不对')), '日志记「密钥不对」：' + logs.join('｜'));
      assert.ok(!logs.join('\n').includes(SECRET), '日志不能有密钥');
    }
  });

  test(`${label}：env 没设 CARD_REMIND_SECRET（没有、空字串）→ 一律 401，日志记「没设密钥」`, async () => {
    for (const [envVal, secret] of [[undefined, 'undefined'], [undefined, ''], ['', ''], ['', SECRET], [undefined, null]]) {
      const f = routes();
      const { res, waits, logs } = await run(f, { env: envOf({ ...ENV_OBJ, CARD_REMIND_SECRET: envVal }), secret });
      assert.equal(res.status, 401, `${envVal}｜${secret}`);
      assert.equal(f.calls.length, 0);
      assert.equal(waits.length, 0);
      assert.ok(logs.some((l) => l.includes('没设密钥')), logs.join('｜'));
    }
  });

  // 审核 M1：用 --no-verify-jwt 部署后密钥是唯一的门 → env 的值要过 tgSecretOk（至少 32 字、只收英数与 _-）才算设好；
  // 不合格跟没设一样（header 带一模一样的值也不行）
  test(`${label}：env 的密钥不合格（31 字、含空白、含 #、含 =）→ header 一模一样也 401，不叫 rpc、不交背景，日志记「密钥设定不合格」；刚好 32 字照常 202（对照组）`, async () => {
    const weak = {
      '31 字': SECRET.slice(0, 31),
      '含空白': `${SECRET.slice(0, 20)} ${SECRET.slice(20)}`,
      '含 #': `${SECRET.slice(0, 20)}#${SECRET.slice(20)}`,
      '含 =': `${SECRET.slice(0, 20)}=${SECRET.slice(20)}`,
    };
    for (const [what, val] of Object.entries(weak)) {
      const f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })])] });
      const { res, body, waits, logs } = await run(f, { env: envOf({ ...ENV_OBJ, CARD_REMIND_SECRET: val }), secret: val });
      assert.equal(res.status, 401, what);
      assert.deepEqual(body, { ok: false }, what);
      assert.equal(f.calls.length, 0, `${what}：不叫 rpc`);
      assert.equal(waits.length, 0, `${what}：不交背景`);
      assert.ok(logs.some((l) => l.includes('[card-remind] 认人: 密钥设定不合格')), `${what}：${logs.join('｜')}`);
      assert.ok(!logs.some((l) => l.includes('密钥不对') || l.includes('没设密钥')), `${what}：${logs.join('｜')}`);
      assert.ok(!logs.join('\n').includes(val), `${what}：日志不能有密钥`);
    }
    // 对照组：刚好 32 字（英数与 -）→ 合格，照常 202、交背景
    const ok32 = SECRET.slice(0, 32);
    assert.equal(ok32.length, 32);
    const f = routes({ targets: [] });
    const { res, body, waits } = await run(f, { env: envOf({ ...ENV_OBJ, CARD_REMIND_SECRET: ok32 }), secret: ok32 });
    assert.equal(res.status, 202);
    assert.deepEqual(body, { ok: true });
    assert.equal(waits.length, 1);
    assert.equal(f.callsTo('svc_card_remind_targets').length, 1);
  });

  test(`${label}：密钥对 → 马上回 202 { ok: true }（no-store），背景照做；targets 只叫一次、body {}、带 secret key`, async () => {
    const f = routes({ targets: [] });
    const { res, body, waits } = await run(f);
    assert.equal(res.status, 202);
    assert.deepEqual(body, { ok: true });
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.equal(waits.length, 1);
    const t = f.callsTo('svc_card_remind_targets');
    assert.equal(t.length, 1);
    assert.deepEqual(t[0].body, {});
    assert.equal(t[0].init.headers.apikey, KEY);
    assert.equal(t[0].init.headers['Content-Profile'], 'svc');
    assert.equal(t[0].url, `${BASE}/rest/v1/rpc/svc_card_remind_targets2`);
  });

  test(`${label}：先回 202、不等背景做完（targets 还没回，回应已经出去）`, async () => {
    let open;
    const gate = new Promise((r) => { open = r; });
    const f = routes({ targets: async () => { await gate; return jsonRes(200, [row(U1, TG1, [card(1, { due_day: 12 })])]); } });
    const waits = [];
    const deps = { env: ENV, fetch: f, now: () => new Date(NOW), waitUntil: (p) => waits.push(p) };
    const req = new Request(`${BASE}/functions/v1/card-remind`, { method: 'POST', headers: { 'x-card-remind-secret': SECRET }, body: '{}' });
    const { r: res } = await quiet(() => mod.crHandle(req, deps));
    assert.equal(res.status, 202);
    assert.equal(waits.length, 1);
    assert.equal(f.callsTo('svc_card_remind_reserve').length, 0, '背景还卡在 targets');
    assert.equal(f.callsTo('api.telegram.org').length, 0);
    open();
    await quiet(() => Promise.all(waits));
    assert.deepEqual(textsOf(f), ['⏰ Maybank Credit 今天到期']);
  });

  test(`${label}：没注入 waitUntil → 交给 EdgeRuntime.waitUntil`, async () => {
    const got = [];
    globalThis.EdgeRuntime = { waitUntil: (p) => got.push(p) };
    try {
      const f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })])] });
      const deps = { env: ENV, fetch: f, now: () => new Date(NOW) };   // 没有 waitUntil
      const req = new Request(`${BASE}/functions/v1/card-remind`, { method: 'POST', headers: { 'x-card-remind-secret': SECRET }, body: '{}' });
      const { r: res } = await quiet(async () => {
        const x = await mod.crHandle(req, deps);
        assert.equal(got.length, 1);
        await Promise.all(got);
        return x;
      });
      assert.equal(res.status, 202);
      assert.deepEqual(textsOf(f), ['⏰ Maybank Credit 今天到期']);
    } finally {
      delete globalThis.EdgeRuntime;
    }
  });

  // 这条证明的是 crRun 自己的 try 接住 env 丢错；拿掉 crHandOff 交给 waitUntil 前的 .catch( 这条照过，
  // 那个 .catch( 由上面「原始码（护栏）：交给 waitUntil 的 promise 一定先接 .catch(」锁住
  test(`${label}：读其他设定时 env 丢错 → crRun 自己接住（日志记「设定」、一个请求都不送），交给背景的 promise 照样完成`, async () => {
    const env = (k) => { if (k === 'CARD_REMIND_SECRET') return SECRET; throw new Error('env 坏了'); };
    const f = routes();
    const waits = [];
    const deps = { env, fetch: f, now: () => new Date(NOW), waitUntil: (p) => waits.push(p) };
    const req = new Request(`${BASE}/functions/v1/card-remind`, { method: 'POST', headers: { 'x-card-remind-secret': SECRET }, body: '{}' });
    const { r: res, logs } = await quiet(async () => {
      const x = await mod.crHandle(req, deps);
      const settled = await Promise.allSettled(waits);
      assert.deepEqual(settled.map((s) => s.status), ['fulfilled']);
      return x;
    });
    assert.equal(res.status, 202);
    assert.equal(f.calls.length, 0);
    assert.ok(logs.some((l) => l.includes('设定')), logs.join('｜'));
  });

  test(`${label}：设定缺（SUPABASE_URL、secret key、bot token 没有或不合格）→ 一个请求都不送，日志记「设定」`, async () => {
    const cases = [
      { ...ENV_OBJ, SUPABASE_URL: undefined },
      { ...ENV_OBJ, SUPABASE_SECRET_KEYS: undefined },
      { ...ENV_OBJ, TELEGRAM_BOT_TOKEN: undefined },
      { ...ENV_OBJ, TELEGRAM_BOT_TOKEN: 'not-a-token' },
    ];
    for (const e of cases) {
      const f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })])] });
      const { res, logs } = await run(f, { env: envOf(e) });
      assert.equal(res.status, 202);
      assert.equal(f.calls.length, 0, JSON.stringify(Object.keys(e).filter((k) => e[k] === undefined)));
      assert.ok(logs.some((l) => l.includes('设定')), logs.join('｜'));
    }
  });

  // ======================= 三种时机、讯息原句 =======================

  test(`${label}：三种时机各一张（各是一个人）→ 各一则，讯息原句、按钮、chat_id；body 只有 chat_id／text／reply_markup（没有 parse_mode）`, async () => {
    const f = routes({
      targets: [
        row(U1, TG1, [card(1, { due_day: 15 })]),   // 12 月 15 号到期＝3 天后
        row(U2, TG2, [card(2, { due_day: 12 })]),   // 今天
        row(U3, TG3, [card(3, { due_day: 11 })]),   // 昨天
      ],
    });
    const { sends } = await run(f);
    assert.deepEqual(sends.map((b) => b.text), [
      '⏰ Maybank Credit 3 天后到期（12 月 15 号）',
      '⏰ Maybank Credit 今天到期',
      '⏰ Maybank Credit 昨天到期了。还了的话，去卡包按一下「我还了」',
    ]);
    assert.deepEqual(sends.map((b) => b.chat_id), [TG1, TG2, TG3]);
    for (const b of sends) {
      assert.deepEqual(Object.keys(b).sort(), ['chat_id', 'reply_markup', 'text']);
      assert.ok(!('parse_mode' in b));
      assert.deepEqual(b.reply_markup, KB);
    }
    assert.deepEqual(reservesOf(f), [
      { p_user: U1, p_day: TODAY, p_items: [{ card_id: cid(1), period: '2026-12', kind: 'pre3', due_on: '2026-12-15' }] },
      { p_user: U2, p_day: TODAY, p_items: [{ card_id: cid(2), period: '2026-12', kind: 'today', due_on: '2026-12-12' }] },
      { p_user: U3, p_day: TODAY, p_items: [{ card_id: cid(3), period: '2026-12', kind: 'over1', due_on: '2026-12-11' }] },
    ]);
    assert.equal(releasesOf(f).length, 0);
    assert.equal(f.callsTo('sendMessage').length, 3);
    assert.ok(f.calls.every((c) => !c.url.includes('svc_auto_tg_blocked')));
  });

  test(`${label}：不在提醒时间的不发（还有 4 天、过了 2 天、很远）→ 不叫 reserve、不发`, async () => {
    for (const day of [16, 10, 1, 28]) {
      const { f, res, texts } = await one([card(1, { due_day: day })]);
      assert.equal(res.status, 202);
      assert.equal(f.callsTo('svc_card_remind_targets').length, 1, '背景真的跑过（不是空过）');
      assert.deepEqual(texts, [], `每月 ${day} 号`);
      assert.equal(f.callsTo('svc_card_remind_reserve').length, 0, `每月 ${day} 号不叫 reserve`);
    }
    // 对照：同一个人另有一张今天到期的 → 只发那张
    const { texts } = await one([card(1, { due_day: 16 }), card(2, { name: 'CIMB', due_day: 12 }), card(3, { due_day: 10 })]);
    assert.deepEqual(texts, ['⏰ CIMB Credit 今天到期']);
  });

  test(`${label}：补发（用户 2026-12-23）：剩 2 天、1 天也发，字写实际剩几天、剩 1 天写「明天到期」；登记一样用 pre3 和真的到期日；这一期还了的不发`, async () => {
    const cases = [
      // [卡, 马来西亚时间, 讯息, period, due_on]
      [{ due_day: 15 }, '2026-12-12T09:00:00+08:00', '⏰ Maybank Credit 3 天后到期（12 月 15 号）', '2026-12', '2026-12-15'],
      [{ due_day: 14 }, '2026-12-12T09:00:00+08:00', '⏰ Maybank Credit 2 天后到期（12 月 14 号）', '2026-12', '2026-12-14'],
      [{ due_day: 13 }, '2026-12-12T12:00:00+08:00', '⏰ Maybank Credit 明天到期', '2026-12', '2026-12-13'],
      [{ name: 'Public Bank 车贷', type: '车贷', due_day: 13 }, '2026-12-12T09:00:00+08:00', '⏰ Public Bank 车贷明天到期', '2026-12', '2026-12-13'],
      [{ due_day: 1 }, '2026-12-31T09:00:00+08:00', '⏰ Maybank Credit 明天到期', '2027-01', '2027-01-01'],
      [{ due_day: 31 }, '2027-02-26T09:00:00+08:00', '⏰ Maybank Credit 2 天后到期（2 月 28 号）', '2027-02', '2027-02-28'],
      [{ due_kind: 'yearly', due_month: 1, due_day: 1 }, '2026-12-31T09:00:00+08:00', '⏰ Maybank Credit 明天到期', '2027', '2027-01-01'],
      // 今天才建的卡，这个月的到期日还没到
      [{ due_day: 14, start_on: TODAY }, '2026-12-12T12:00:00+08:00', '⏰ Maybank Credit 2 天后到期（12 月 14 号）', '2026-12', '2026-12-14'],
    ];
    for (const [o, when, text, period, due] of cases) {
      const what = `${JSON.stringify(o)} ${when}`;
      const opts = { now: () => new Date(at(when)) };
      const { texts, reserves } = await one([card(1, o)], opts);
      assert.deepEqual(texts, [text], what);
      assert.deepEqual(reserves[0].p_items, [{ card_id: cid(1), period, kind: 'pre3', due_on: due }], what);
      const paid = await one([card(1, { ...o, paid_through: period })], opts);
      assert.deepEqual(paid.texts, [], `${what} 这一期还了`);
      assert.deepEqual(paid.reserves, [], `${what} 这一期还了`);
    }
  });

  test(`${label}：补发：剩 1、2、3 天和今天、昨天到期的合并成一则，到期日早的先`, async () => {
    const { texts } = await one([15, 13, 11, 14, 12].map((day, i) => card(i + 1, { name: `卡${day}`, due_day: day })));
    assert.deepEqual(texts, [[
      HEAD, '卡11 Credit 昨天到期了', '卡12 Credit 今天到期', '卡13 Credit 明天到期',
      '卡14 Credit 2 天后到期（12 月 14 号）', '卡15 Credit 3 天后到期（12 月 15 号）', HINT,
    ].join('\n')]);
  });

  // 一天一天跑过去（每天 09:00、12:00 两轮）。登记照 supabase/sql/07-card-remind.sql：这天发过就回 []；
  // 同一张卡、同一期、同一种、同一个到期日只登记一次；release 撤回这一天的。
  test(`${label}：补发：提前提醒过的不重发，没提醒到的隔天补一次；到期当天、过期 1 天照旧；一天最多一则`, async () => {
    const week = async (cardsAt, send = tgOk) => {
      let sent = [];
      const key = (x) => [x.card_id, x.period, x.kind, x.due_on].join('|');
      const reserve = (u, i, b) => {
        if (sent.some((x) => x.day === b.p_day)) return jsonRes(200, []);
        const fresh = b.p_items.filter((x) => !sent.some((y) => y.key === key(x)));
        sent.push(...fresh.map((x) => ({ key: key(x), day: b.p_day })));
        return jsonRes(200, fresh);
      };
      const release = (u, i, b) => { sent = sent.filter((x) => x.day !== b.p_day); return new Response(null, { status: 204 }); };
      const out = [];
      for (let day = 11; day <= 17; day++) {
        for (const hour of ['09', '12']) {
          const when = `${day} ${hour}`;
          const { texts, logs } = await one(cardsAt(when), { now: () => new Date(at(`2026-12-${day}T${hour}:00:00+08:00`)), routes: { reserve, release, send: () => send(when) } });
          out.push(...texts.map((t) => `${when} ${t}`));
          // 有要提醒的、但都发过了：日志不能写成「今天发过」（可能是前几天发的）
          if (day === 14) assert.match(logs.find((l) => l.includes('完成')) ?? '', /发出 0 则、失败 0 则；发过了 1 人/, when);
        }
      }
      return out;
    };
    const due = ['15 09 ⏰ Maybank Credit 今天到期', `16 09 ⏰ Maybank Credit 昨天到期了。${HINT}`];
    const A = card(1);                          // 每月 15 号
    const B = card(2, { name: 'CIMB' });        // 也是 15 号

    assert.deepEqual(await week(() => [A]), ['12 09 ⏰ Maybank Credit 3 天后到期（12 月 15 号）', ...due], '一直都在：前 3 天发过，剩 2 天、1 天不再发');
    assert.deepEqual(await week((when) => (when < '13' ? [] : [A])), ['13 09 ⏰ Maybank Credit 2 天后到期（12 月 15 号）', ...due], '12 号两轮之后才有这张卡：隔天补一次');
    assert.deepEqual(await week(() => [A], (when) => (when < '13' ? jsonRes(500, { ok: false }) : tgOk())), [
      '12 09 ⏰ Maybank Credit 3 天后到期（12 月 15 号）', '12 12 ⏰ Maybank Credit 3 天后到期（12 月 15 号）',
      '13 09 ⏰ Maybank Credit 2 天后到期（12 月 15 号）', ...due,
    ], '12 号两轮都没送成功：隔天补一次');
    assert.deepEqual(await week((when) => (when < '13' ? [A] : [A, B])), [
      '12 09 ⏰ Maybank Credit 3 天后到期（12 月 15 号）', '13 09 ⏰ CIMB Credit 2 天后到期（12 月 15 号）',
      ['15 09 ⏰ 这几张要还了：', 'CIMB Credit 今天到期', 'Maybank Credit 今天到期'].join('\n'),
      ['16 09 ⏰ 这几张要还了：', 'CIMB Credit 昨天到期了', 'Maybank Credit 昨天到期了', HINT].join('\n'),
    ], '一张提醒过、一张没有：补发那则只写没提醒过的');
  });

  test(`${label}：这期已经还了的不发（到期日当天已还、昨天到期已还、提早还了 3 天后那期、提早还多期）`, async () => {
    const cases = [
      [12, '2026-12'],   // 今天到期、已还
      [11, '2026-12'],   // 昨天到期、已还
      [15, '2026-12'],   // 3 天后那期提早还了
      [15, '2027-02'],   // 提早还多期
      [12, '2027-01'],   // 今天到期、连下一期都还了（两条 paid 同时成立）
    ];
    for (const [day, paid] of cases) {
      const { f, res, texts } = await one([card(1, { due_day: day, paid_through: paid })]);
      assert.equal(res.status, 202);
      assert.equal(f.callsTo('svc_card_remind_targets').length, 1, '背景真的跑过（不是空过）');
      assert.deepEqual(texts, [], `每月 ${day} 号、已还到 ${paid}`);
      assert.equal(f.callsTo('svc_card_remind_reserve').length, 0);
    }
    // 对照：同样的卡、还没还（已还到上一期）→ 照发
    for (const [day, text] of [[12, '⏰ Maybank Credit 今天到期'], [11, `⏰ Maybank Credit 昨天到期了。${HINT}`], [15, '⏰ Maybank Credit 3 天后到期（12 月 15 号）']]) {
      const { texts } = await one([card(1, { due_day: day, paid_through: '2026-11' })]);
      assert.deepEqual(texts, [text], `每月 ${day} 号、已还到 2026-11`);
    }
  });

  test(`${label}：已还到的格式对不上（每月卡写 'YYYY'、13 月、null）当没还 → 照发`, async () => {
    for (const paid of ['2026', '2026-13', null]) {
      const { texts } = await one([card(1, { due_day: 12, paid_through: paid })]);
      assert.deepEqual(texts, ['⏰ Maybank Credit 今天到期'], JSON.stringify(paid));
    }
  });

  test(`${label}：上一期没按「我还了」，下一期 3 天后照样发 pre3（period＝下一期）`, async () => {
    const { texts, reserves } = await one([card(1, { due_day: 15, paid_through: '2026-10' })]);
    assert.deepEqual(texts, ['⏰ Maybank Credit 3 天后到期（12 月 15 号）']);
    assert.deepEqual(reserves[0].p_items, [{ card_id: cid(1), period: '2026-12', kind: 'pre3', due_on: '2026-12-15' }]);
  });

  test(`${label}：（用户 2026-12-10）新卡这个月到期日已经过了 → 这个月不发 today／over1，下个月那期才发 pre3`, async () => {
    // 10 号建、每月 5 号到期：12 月那期在开始日之前 → 不是「已过期」
    let r = await one([card(1, { due_day: 5, start_on: '2026-12-10' })], { now: () => new Date(at('2026-12-10T09:00:00+08:00')) });
    assert.deepEqual(r.texts, []);
    assert.equal(r.f.callsTo('svc_card_remind_reserve').length, 0);
    // 今天建、昨天是到期日 → 不发 over1（没看开始日的话会发）
    r = await one([card(1, { due_day: 11, start_on: TODAY })]);
    assert.deepEqual(r.texts, []);
    // 对照：今天建、今天到期 → 到期日等于开始日算这一期，照发 today
    r = await one([card(1, { due_day: 12, start_on: TODAY })]);
    assert.deepEqual(r.texts, ['⏰ Maybank Credit 今天到期']);
    // 下个月那期（1 月 5 号）3 天前：发 pre3
    r = await one([card(1, { due_day: 5, start_on: '2026-12-10' })], { now: () => new Date(at('2027-01-02T09:00:00+08:00')) });
    assert.deepEqual(r.texts, ['⏰ Maybank Credit 3 天后到期（1 月 5 号）']);
    assert.deepEqual(r.reserves[0], { p_user: U1, p_day: '2027-01-02', p_items: [{ card_id: cid(1), period: '2027-01', kind: 'pre3', due_on: '2027-01-05' }] });
  });

  test(`${label}：每年的卡、月底、闰年、跨年`, async () => {
    const cases = [
      // [卡, 马来西亚时间, 讯息, period, due_on, kind]
      [{ due_kind: 'yearly', due_month: 12, due_day: 15 }, '2026-12-12T09:00:00+08:00', '⏰ Maybank Credit 3 天后到期（12 月 15 号）', '2026', '2026-12-15', 'pre3'],
      [{ due_day: 31 }, '2027-02-25T09:00:00+08:00', '⏰ Maybank Credit 3 天后到期（2 月 28 号）', '2027-02', '2027-02-28', 'pre3'],
      [{ due_kind: 'yearly', due_month: 2, due_day: 29 }, '2028-02-26T09:00:00+08:00', '⏰ Maybank Credit 3 天后到期（2 月 29 号）', '2028', '2028-02-29', 'pre3'],
      [{ due_kind: 'yearly', due_month: 2, due_day: 29 }, '2027-03-01T09:00:00+08:00', `⏰ Maybank Credit 昨天到期了。${HINT}`, '2027', '2027-02-28', 'over1'],
      [{ due_day: 1 }, '2026-12-29T09:00:00+08:00', '⏰ Maybank Credit 3 天后到期（1 月 1 号）', '2027-01', '2027-01-01', 'pre3'],
      [{ due_day: 31 }, '2027-01-01T12:00:00+08:00', `⏰ Maybank Credit 昨天到期了。${HINT}`, '2026-12', '2026-12-31', 'over1'],
      [{ due_day: 30 }, '2027-02-28T09:00:00+08:00', '⏰ Maybank Credit 今天到期', '2027-02', '2027-02-28', 'today'],
    ];
    for (const [o, when, text, period, due, kind] of cases) {
      const { texts, reserves } = await one([card(1, o)], { now: () => new Date(at(when)) });
      assert.deepEqual(texts, [text], `${JSON.stringify(o)} ${when}`);
      assert.deepEqual(reserves[0].p_items, [{ card_id: cid(1), period, kind, due_on: due }], `${JSON.stringify(o)} ${when}`);
      assert.equal(reserves[0].p_day, when.slice(0, 10));
    }
  });

  test(`${label}：名称接字——英文结尾的自订类型加空格、名称本来就以类型结尾不重复类型`, async () => {
    let r = await one([card(1, { name: 'Apple', type: 'iPhone', due_day: 12 })]);
    assert.deepEqual(r.texts, ['⏰ Apple iPhone 今天到期']);
    r = await one([card(1, { name: 'Public Bank 车贷', type: '车贷', due_day: 12 })]);
    assert.deepEqual(r.texts, ['⏰ Public Bank 车贷今天到期']);
    r = await one([card(1, { name: 'Apple', type: 'iPhone', due_day: 11 })]);
    assert.deepEqual(r.texts, [`⏰ Apple iPhone 昨天到期了。${HINT}`]);
    r = await one([card(1, { name: 'Public Bank 车贷', type: '车贷', due_day: 15 })]);
    assert.deepEqual(r.texts, ['⏰ Public Bank 车贷 3 天后到期（12 月 15 号）']);
  });

  test(`${label}：Credit／Debit（用户 2026-12-11）：信用卡、借记卡接英文字；名称里有整个字 Credit／Debit 不再接；贷款照旧接中文`, async () => {
    const cases = [
      [{ name: '测试卡' }, '⏰ 测试卡 Credit 今天到期'],
      [{ name: 'RHB', type: '借记卡' }, '⏰ RHB Debit 今天到期'],
      [{ name: 'Public Bank Credit Card' }, '⏰ Public Bank Credit Card 今天到期'],
      [{ name: 'Maybank', type: '房贷' }, '⏰ Maybank 房贷今天到期'],
      [{ name: 'Credit Union', type: '车贷' }, '⏰ Credit Union 车贷今天到期'],
    ];
    for (const [o, want] of cases) assert.deepEqual((await one([card(1, { ...o, due_day: 12 })])).texts, [want], o.name);
    const r = await one([card(1, { name: '测试卡', due_day: 11 }), card(2, { name: '安信', due_day: 15 }), card(3, { name: '中信', due_day: 15 })]);
    assert.deepEqual(r.texts, [[HEAD, '测试卡 Credit 昨天到期了', '安信 Credit 3 天后到期（12 月 15 号）', '中信 Credit 3 天后到期（12 月 15 号）', HINT].join('\n')]);
  });

  // ======================= 两张一样的卡：后 4 位（用户 2026-12-25） =======================
  // 要不要加由 16 的清单决定（同一个人、名称和类型都一样才给 last4）；函数只看有没有给

  test(`${label}：清单有给后 4 位 → 接在名称类型后面；每种时机、一张和好几张都一样`, async () => {
    const day = { 11: `昨天到期了。${HINT}`, 12: '今天到期', 13: '明天到期', 15: '3 天后到期（12 月 15 号）' };
    for (const [d, want] of Object.entries(day)) {
      const r = await one([card(1, { due_day: Number(d), last4: '1234' })]);
      assert.deepEqual(r.texts, [`⏰ Maybank Credit（1234）${want}`], d);
    }
    const r = await one([card(1, { due_day: 12, last4: '1234' }), card(2, { due_day: 12, last4: '0078', type: '借记卡' }), card(3, { due_day: 12, name: 'CIMB' })]);
    assert.deepEqual(r.texts, [[HEAD, 'CIMB Credit 今天到期', 'Maybank Credit（1234）今天到期', 'Maybank Debit（0078）今天到期'].join('\n')]);
    // 后 4 位只用来写那句话，登记的项目跟以前一样
    assert.deepEqual(r.reserves[0].p_items[0], { card_id: cid(1), period: '2026-12', kind: 'today', due_on: '2026-12-12' });
  });

  test(`${label}：没有后 4 位（旧的清单没有这一栏、空的）或值很怪 → 跟以前一字不差，照样提醒`, async () => {
    for (const last4 of [undefined, '', null, 1234, '123', '12345', '12a4', '１２３４', '1234\n', ['1234'], {}]) {
      const r = await one([card(1, { due_day: 12, last4 })]);
      assert.deepEqual(r.texts, ['⏰ Maybank Credit 今天到期'], JSON.stringify(last4));
    }
  });

  // ======================= 合并、排序 =======================

  test(`${label}：同一人多张合并一则：第 1 行标题、每张一行（行首不加 ⏰、不加句号）、到期日早的先；有昨天到期 → 最后一行提示（只一次）`, async () => {
    const { f, texts, reserves } = await one([
      card(1, { name: 'Public Bank 车贷', type: '车贷', due_day: 15 }),   // 3 天后
      card(2, { name: 'CIMB', due_day: 12 }),                             // 今天
      card(3, { due_day: 11 }),                                           // 昨天
      card(4, { name: 'Apple', type: 'iPhone', due_day: 11 }),            // 昨天（第二张：提示还是只一次）
    ]);
    assert.equal(f.callsTo('sendMessage').length, 1);
    assert.deepEqual(texts, [[
      HEAD,
      'Apple iPhone 昨天到期了',
      'Maybank Credit 昨天到期了',
      'CIMB Credit 今天到期',
      'Public Bank 车贷 3 天后到期（12 月 15 号）',
      HINT,
    ].join('\n')]);
    assert.equal(reserves.length, 1);
    assert.equal(reserves[0].p_items.length, 4);
  });

  test(`${label}：多张、没有昨天到期 → 没有提示那行`, async () => {
    const { texts } = await one([card(1, { due_day: 15 }), card(2, { name: 'CIMB', due_day: 12 })]);
    assert.deepEqual(texts, [[HEAD, 'CIMB Credit 今天到期', 'Maybank Credit 3 天后到期（12 月 15 号）'].join('\n')]);
  });

  test(`${label}：同一天到期 → 按名称（中文按拼音 zh-Hans-CN）再按 id`, async () => {
    const { texts } = await one([
      card(3, { name: '中信', due_day: 12 }),
      card(2, { name: '安信', type: '信用卡', due_day: 12 }),
      card(1, { name: '安信', type: '车贷', due_day: 12 }),
    ]);
    // 安（an）在中（zhong）前面；两张「安信」名称一样 → id 小的先（id 1 是车贷那张）
    assert.deepEqual(texts, [[HEAD, '安信 车贷今天到期', '安信 Credit 今天到期', '中信 Credit 今天到期'].join('\n')]);
  });

  // ======================= reserve 的结果 =======================

  test(`${label}：reserve 回 [] → 不发、不 release`, async () => {
    const { f, texts, releases } = await one([card(1, { due_day: 12 })], { routes: { reserve: () => jsonRes(200, []) } });
    assert.equal(f.callsTo('svc_card_remind_reserve').length, 1);
    assert.deepEqual(texts, []);
    assert.deepEqual(releases, []);
  });

  test(`${label}：reserve 只回一部分 → 讯息只有回来的那几张（只剩一张就用一张的样子；回来的没有昨天到期就不加提示）`, async () => {
    const cards = [card(1, { due_day: 11 }), card(2, { name: 'CIMB', due_day: 12 }), card(3, { name: 'Apple', type: 'iPhone', due_day: 15 })];
    const only = (ids) => (u, i, b) => jsonRes(200, b.p_items.filter((x) => ids.includes(x.card_id)));
    let r = await one(cards, { routes: { reserve: only([cid(2)]) } });
    assert.deepEqual(r.texts, ['⏰ CIMB Credit 今天到期']);
    r = await one(cards, { routes: { reserve: only([cid(2), cid(3)]) } });
    assert.deepEqual(r.texts, [[HEAD, 'CIMB Credit 今天到期', 'Apple iPhone 3 天后到期（12 月 15 号）'].join('\n')]);
    r = await one(cards, { routes: { reserve: only([cid(1)]) } });
    assert.deepEqual(r.texts, [`⏰ Maybank Credit 昨天到期了。${HINT}`]);
    assert.deepEqual(r.releases, []);
  });

  test(`${label}：reserve 回的 card_id 是大写 → 转小写照样对得上`, async () => {
    const upper = (u, i, b) => jsonRes(200, b.p_items.map((x) => ({ ...x, card_id: x.card_id.toUpperCase() })));
    const { texts, releases } = await one([card(1, { due_day: 12 }), card(2, { name: 'CIMB', due_day: 15 })], { routes: { reserve: upper } });
    assert.deepEqual(texts, [[HEAD, 'Maybank Credit 今天到期', 'CIMB Credit 3 天后到期（12 月 15 号）'].join('\n')]);
    assert.deepEqual(releases, []);
  });

  test(`${label}：reserve 回的项目一个都对不上（别的卡、种类不同、期不同、到期日不同、不是物件）→ 不发、release`, async () => {
    const bads = [
      [{ card_id: cid(9), period: '2026-12', kind: 'today', due_on: '2026-12-12' }],
      [{ card_id: cid(1), period: '2026-12', kind: 'over1', due_on: '2026-12-12' }],
      [{ card_id: cid(1), period: '2026-11', kind: 'today', due_on: '2026-12-12' }],
      [{ card_id: cid(1), period: '2026-12', kind: 'today', due_on: '2026-12-13' }],
      [null, 'x', 3],
    ];
    for (const got of bads) {
      const { texts, releases } = await one([card(1, { due_day: 12 })], { routes: { reserve: () => jsonRes(200, got) } });
      assert.deepEqual(texts, [], JSON.stringify(got));
      assert.deepEqual(releases, [{ p_user: U1, p_day: TODAY }], JSON.stringify(got));
    }
  });

  test(`${label}：reserve 不是「明确成功」（500、400、22008、连不上、逾时、回的不是阵列、null、空内容）→ 不发、release`, async () => {
    const fails = {
      'HTTP 500': () => jsonRes(500, { code: 'XX000', message: 'boom' }),
      'HTTP 400': () => jsonRes(400, { code: 'P0001', message: '参数不合格' }),
      '22008': () => jsonRes(400, { code: '22008', message: 'date/time field value out of range' }),
      '连不上': () => { throw new TypeError('fetch failed'); },
      '逾时': () => Promise.reject(new DOMException('signal timed out', 'TimeoutError')),
      '物件': () => jsonRes(200, { card_id: cid(1) }),
      'null': () => jsonRes(200, null),
      '空内容': () => new Response('', { status: 200 }),
    };
    for (const [what, reserve] of Object.entries(fails)) {
      const { texts, releases, logs } = await one([card(1, { due_day: 12 })], { routes: { reserve } });
      assert.deepEqual(texts, [], what);
      assert.deepEqual(releases, [{ p_user: U1, p_day: TODAY }], what);
      assert.ok(logs.some((l) => l.includes('reserve')), `${what}：日志记 reserve：${logs.join('｜')}`);
    }
  });

  // ======================= Telegram 送不出去 =======================

  test(`${label}：Telegram 没送成功（0、400、403、429、500、200 但 ok:false）→ release、不叫 svc_auto_tg_blocked，日志记状态码`, async () => {
    const fails = [
      [0, () => { throw new TypeError('fetch failed'); }],
      [400, () => jsonRes(400, { ok: false, description: 'Bad Request' })],
      [403, () => jsonRes(403, { ok: false, description: 'Forbidden: bot was blocked by the user' })],
      [429, () => jsonRes(429, { ok: false, parameters: { retry_after: 5 } })],
      [500, () => jsonRes(500, { ok: false })],
      [200, () => jsonRes(200, { ok: false })],
    ];
    for (const [status, send] of fails) {
      const { f, releases, logs } = await one([card(1, { due_day: 12 })], { routes: { send } });
      assert.equal(f.callsTo('sendMessage').length, 1, `${status}：只送一次、不重试`);
      assert.deepEqual(releases, [{ p_user: U1, p_day: TODAY }], String(status));
      assert.equal(f.callsTo('svc_auto_tg_blocked').length, 0);
      assert.deepEqual(f.calls.map(shortOf), ['targets', 'reserve:11', 'send:101', 'release:11'], String(status));
      assert.ok(logs.some((l) => l.includes(`HTTP ${status}`)), `${status}：${logs.join('｜')}`);
    }
  });

  test(`${label}：release 也失败 → 只记日志，下一个人照做`, async () => {
    const f = routes({
      targets: [row(U1, TG1, [card(1, { due_day: 12 })]), row(U2, TG2, [card(2, { name: 'CIMB', due_day: 12 })])],
      send: (u, i, b) => (b.chat_id === TG1 ? jsonRes(500, { ok: false }) : tgOk()),
      release: () => jsonRes(500, { message: 'boom' }),
    });
    const { logs } = await run(f);
    assert.deepEqual(f.calls.map(shortOf), ['targets', 'reserve:11', 'send:101', 'release:11', 'reserve:22', 'send:202']);
    assert.deepEqual(textsOf(f), ['⏰ Maybank Credit 今天到期', '⏰ CIMB Credit 今天到期']);
    assert.ok(logs.some((l) => l.includes('release')), logs.join('｜'));
  });

  // ======================= 一个一个人做 =======================

  test(`${label}：每个人依序做（一个做完才下一个）；一个人出错不影响下一个；没有项目的人不叫 reserve`, async () => {
    const f = routes({
      targets: [
        row(U1, TG1, [card(1, { due_day: 12 })]),                 // reserve 出错
        row(U2, TG2, [card(2, { due_day: 20 })]),                 // 没有要提醒的
        row(U3, TG3, [card(3, { name: 'CIMB', due_day: 15 })]),   // 正常
      ],
      reserve: (u, i, b) => (b.p_user === U1 ? jsonRes(500, {}) : echoReserve(u, i, b)),
    });
    await run(f);
    assert.deepEqual(f.calls.map(shortOf), ['targets', 'reserve:11', 'release:11', 'reserve:33', 'send:303']);
    assert.deepEqual(textsOf(f), ['⏰ CIMB Credit 3 天后到期（12 月 15 号）']);
  });

  test(`${label}：整个请求只算一次今天（跨午夜也一样，每个人 p_day 相同）`, async () => {
    const times = [at('2026-12-12T23:59:59.999+08:00'), at('2026-12-13T00:00:00.000+08:00')];
    let calls = 0;
    const now = () => new Date(times[Math.min(calls++, 1)]);
    const f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })]), row(U2, TG2, [card(2, { due_day: 12 })])] });
    await run(f, { now });
    assert.equal(calls, 1, 'now 只叫一次');
    assert.deepEqual(reservesOf(f).map((b) => b.p_day), ['2026-12-12', '2026-12-12']);
    assert.deepEqual(releasesOf(f), []);
  });

  // ======================= targets 失败、资料格式 =======================

  test(`${label}：targets 失败（500、连不上、回的不是阵列、空内容）→ 记日志、结束，不叫 reserve、不发`, async () => {
    // 每种情况日志该有的那句（rpc 抛的固定文字或「回传格式不对」）；而且没走到「完成」（提早结束）
    const fails = {
      'HTTP 500': [() => jsonRes(500, {}), 'targets: rpc svc_card_remind_targets2 失败：HTTP 500'],
      '连不上': [() => { throw new TypeError('fetch failed'); }, 'targets: rpc svc_card_remind_targets2 失败：TypeError'],
      '物件': [() => jsonRes(200, { user_id: U1 }), 'targets: 回传格式不对'],
      '空内容': [() => new Response('', { status: 200 }), 'targets: rpc svc_card_remind_targets2 失败：回传内容是空的'],
    };
    for (const [what, [targets, line]] of Object.entries(fails)) {
      const f = routes({ targets });
      const { res, logs } = await run(f);
      assert.equal(res.status, 202, what);
      assert.deepEqual(f.calls.map(shortOf), ['targets'], what);
      assert.ok(logs.some((l) => l.includes(line)), `${what}：${logs.join('｜')}`);
      assert.ok(!logs.some((l) => l.includes('完成')), `${what}：不该走到「完成」：${logs.join('｜')}`);
    }
    // 对照：targets 正常（空阵列）→ 有「完成」那行
    const { logs } = await run(routes({ targets: [] }));
    assert.ok(logs.some((l) => l.includes('完成')), logs.join('｜'));
  });

  test(`${label}：资料格式不对的人、卡略过，其他照做（同一个人的其他卡照发）`, async () => {
    const f = routes({
      targets: [
        { user_id: U1, cards: [card(1, { due_day: 12 })] },                     // 没有 telegram_id
        { user_id: U1, telegram_id: String(TG1), cards: [card(1, { due_day: 12 })] },   // telegram_id 不是数字
        { user_id: 'not-a-uuid', telegram_id: TG1, cards: [card(1, { due_day: 12 })] },
        { user_id: U2, telegram_id: TG2, cards: null },
        null,
        row(U3, TG3, [
          card(5, { due_day: null }),
          card(6, { start_on: '2026/01/01', due_day: 12 }),
          card(7, { id: 'abc', due_day: 12 }),
          card(8, { name: 42, due_day: 12 }),
          card(9, { due_kind: 'yearly', due_month: null, due_day: 12 }),
          card(10, { due_kind: 'none', due_day: null }),
          card(11, { name: 'CIMB', due_day: 12 }),                             // 只有这张是好的
        ]),
      ],
    });
    const { logs } = await run(f);
    assert.deepEqual(f.calls.map(shortOf), ['targets', 'reserve:33', 'send:303']);
    assert.deepEqual(reservesOf(f)[0].p_items, [{ card_id: cid(11), period: '2026-12', kind: 'today', due_on: '2026-12-12' }]);
    assert.deepEqual(textsOf(f), ['⏰ CIMB Credit 今天到期']);
    assertCleanLogs(logs, '资料格式不对');
  });

  // ======================= 逾时、日志、时区 =======================

  test(`${label}：逾时：targets／reserve／release 4 秒，sendMessage 5 秒`, async () => {
    const f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })])], send: () => jsonRes(500, { ok: false }) });
    const seen = await withTimeouts(() => run(f));
    assert.deepEqual(f.calls.map(shortOf), ['targets', 'reserve:11', 'send:101', 'release:11']);
    assert.deepEqual(seen, [4000, 4000, 5000, 4000]);
  });

  test(`${label}：日志只有步骤、人数、次数与状态码——没有名称、类型、卡片 id、user id、telegram id、密钥`, async () => {
    const f = routes({
      targets: [
        row(U1, TG1, [card(1, { due_day: 12 }), card(2, { name: 'Public Bank 车贷', type: '车贷', due_day: 11 })]),
        row(U2, TG2, [card(3, { name: 'Apple', type: 'iPhone', due_day: 15 })]),
        row(U3, TG3, [card(4, { name: '安信', due_day: 12 })]),
        { user_id: U3, telegram_id: TG3, cards: 'x' },
      ],
      send: (u, i, b) => (b.chat_id === TG2 ? jsonRes(403, { ok: false }) : tgOk()),
      reserve: (u, i, b) => (b.p_user === U3 ? jsonRes(500, {}) : echoReserve(u, i, b)),
      release: (u, i, b) => (b.p_user === U3 ? jsonRes(500, {}) : new Response(null, { status: 204 })),
    });
    const { logs } = await run(f);
    assert.equal(textsOf(f).length, 2);
    assertCleanLogs(logs, '混合情况');
    // 有记到数字与状态码（对照：日志不是空的、看得到 403）
    const all = logs.join('\n');
    assert.match(all, /HTTP 403/);
    assert.match(all, /\[card-remind\]/);
  });

  test(`${label}：纽约时区跑也用马来西亚日期（马来西亚已经过午夜、纽约还是前一天）`, async () => {
    const orig = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const t = Date.UTC(2026, 11, 11, 16, 30, 0);   // 马来西亚 2026-12-12 00:30、纽约 2026-12-11 11:30
      assert.equal(new Date(t).getDate(), 11, '确认真的换成纽约时区（本地日期是 11 号）');
      const { texts, reserves } = await one([card(1, { due_day: 12 })], { now: () => new Date(t) });
      assert.deepEqual(texts, ['⏰ Maybank Credit 今天到期']);
      assert.equal(reserves[0].p_day, '2026-12-12');
    } finally {
      if (orig === undefined) delete process.env.TZ;
      else process.env.TZ = orig;
    }
  });

  // ======================= 第二批 Task 4：照每个人的选择发 Telegram／App 推送 =======================

  // 跟 run 一样，但 env 预设有 VAPID_PRIVATE_KEY、多注入测试的 VAPID 公钥（push.ts 的 PUSH_VAPID_PUBLIC 现在是空字串）
  const runP = async (f, { env = ENV_PUSH, pushPublic = V.pub, now = () => new Date(NOW) } = {}) => {
    const waits = [];
    const deps = { env, fetch: f, now, pushPublic, waitUntil: (p) => waits.push(p) };
    const request = new Request(`${BASE}/functions/v1/card-remind`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-card-remind-secret': SECRET }, body: '{}',
    });
    const { r: res, logs } = await quiet(async () => {
      const x = await mod.crHandle(request, deps);
      await Promise.all(waits);
      return x;
    });
    assert.equal(res.status, 202);
    return { logs };
  };
  const pushesOf = (f) => f.callsTo(PUSH_FAKE_HOST);
  const resultsOf = (f) => f.callsTo('svc_push_results').map((c) => c.body);
  // 呼叫顺序：推送写成 push:<订阅编号>、svc_push_results 写成 results，其他同 shortOf
  const seqOf = (f) => f.calls.map((c) => (c.url.includes(PUSH_FAKE_HOST) ? `push:${c.url.split('QFAKE-sub-')[1]}`
    : c.url.includes('svc_push_results') ? 'results' : shortOf(c)));
  const doneOf = (logs) => logs.find((l) => l.includes('[card-remind] 完成')) ?? '';

  test(`${label}：App 推送的那句也有后 4 位；日志不写出来`, async () => {
    const f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12, last4: '9087' }), card(2, { due_day: 12, last4: '6543' })], { channel: 'both', subs: [sub(1)] })] });
    const { logs } = await runP(f);
    const text = [HEAD, 'Maybank Credit（9087）今天到期', 'Maybank Credit（6543）今天到期'].join('\n');
    assert.deepEqual(textsOf(f), [text]);
    const [push] = pushesOf(f);
    assert.ok(wpDecrypt(push.body).includes(JSON.stringify(text).slice(1, -1)));
    assertCleanLogs(logs, '后 4 位');
    assert.doesNotMatch(logs.join('\n'), /9087|6543/);
  });

  test(`${label}：管道表（channel null／telegram／app／both × 有没有 Telegram × 有没有订阅，12 种；bot 与金钥都能用、都送成功）→ 送了哪些、有没有登记、有推送才叫 svc_push_results`, async () => {
    const cases = [
      // [channel, 有 Telegram, 有订阅, Telegram 次数, 推送次数, 有没有登记]
      [null, true, true, 1, 0, true],
      [null, true, false, 1, 0, true],
      [null, false, true, 0, 0, false],
      ['telegram', true, true, 1, 0, true],
      ['telegram', true, false, 1, 0, true],
      ['telegram', false, true, 0, 0, false],
      ['app', true, true, 0, 1, true],
      ['app', true, false, 1, 0, true],
      ['app', false, true, 0, 1, true],
      ['both', true, true, 1, 1, true],
      ['both', true, false, 1, 0, true],
      ['both', false, true, 0, 1, true],
    ];
    for (const [channel, hasTg, hasSubs, nTg, nPush, reserved] of cases) {
      const what = `${channel}｜${hasTg ? '有' : '没'} Telegram｜${hasSubs ? '有' : '没'}订阅`;
      const f = routes({ targets: [row(U1, hasTg ? TG1 : null, [card(1, { due_day: 12 })], { channel, subs: hasSubs ? [sub(1)] : [] })] });
      const { logs } = await runP(f);
      assert.equal(f.callsTo('sendMessage').length, nTg, `${what}：Telegram 次数`);
      assert.equal(pushesOf(f).length, nPush, `${what}：推送次数`);
      assert.equal(f.callsTo('svc_card_remind_reserve').length, reserved ? 1 : 0, `${what}：登记`);
      assert.equal(f.callsTo('svc_push_results').length, nPush > 0 ? 1 : 0, `${what}：有推送才叫 svc_push_results`);
      assert.deepEqual(releasesOf(f), [], `${what}：都送成功，不 release`);
      assert.match(doneOf(logs), new RegExp(`没有管道 ${reserved ? 0 : 1} 人`), `${what}：${doneOf(logs)}`);
    }
  });

  test(`${label}：（P4）只要 App、没有订阅、有 Telegram → 一开始就发 Telegram，最后一行逐字「主屏幕的记账 App 收不到通知了，打开它，到「设置 › 卡包到期提醒」再开一次就好。」；有订阅但推送金钥不能用（没设、跟公钥配不上）→ 发 Telegram、没有那行`, async () => {
    let f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'app', subs: [] })] });
    await runP(f);
    assert.deepEqual(textsOf(f), ['⏰ Maybank Credit 今天到期\n主屏幕的记账 App 收不到通知了，打开它，到「设置 › 卡包到期提醒」再开一次就好。']);
    assert.equal(textsOf(f)[0].split('\n').at(-1), APP_GONE);
    // 多张：那句在最后（「还了的话…」之后）；按钮照旧
    f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 11 }), card(2, { name: 'CIMB', due_day: 12 })], { channel: 'app', subs: [] })] });
    await runP(f);
    assert.deepEqual(textsOf(f), [[HEAD, 'Maybank Credit 昨天到期了', 'CIMB Credit 今天到期', HINT, APP_GONE].join('\n')]);
    assert.deepEqual(f.callsTo('sendMessage')[0].body.reply_markup, KB);
    // 有订阅、推送金钥不能用 → 一开始就发 Telegram、没有那行；不推、不叫 svc_push_results
    for (const [what, env] of [['没设私钥', ENV], ['私钥跟公钥配不上', envOf({ ...ENV_OBJ, VAPID_PRIVATE_KEY: V2.d })]]) {
      f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1)] })] });
      const { logs } = await runP(f, { env });
      assert.deepEqual(textsOf(f), ['⏰ Maybank Credit 今天到期'], what);
      assert.equal(pushesOf(f).length, 0, what);
      assert.equal(f.callsTo('svc_push_results').length, 0, what);
      assert.ok(logs.some((l) => l.includes('[card-remind] 设定: 没有推送金钥')), `${what}：${logs.join('｜')}`);
    }
  });

  test(`${label}：推送请求：每个订阅一个 POST、header 逐字（TTL 21600、Urgency normal、aes128gcm、vapid t=…, k=<公钥>）；body 用手机端私钥解得开＝声明式 JSON，内文跟 Telegram 那则一字不差`, async () => {
    const f = routes({ targets: [row(U1, null, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1), sub(2)] })] });
    await runP(f);
    const ps = pushesOf(f);
    assert.deepEqual(ps.map((c) => c.url).sort(), [ep(1), ep(2)]);
    for (const c of ps) {
      assert.equal(c.init.method, 'POST');
      const h = new Headers(c.init.headers);
      assert.equal(h.get('TTL'), '21600');
      assert.equal(h.get('Urgency'), 'normal');
      assert.equal(h.get('Content-Encoding'), 'aes128gcm');
      const a = h.get('Authorization') ?? '';
      assert.ok(a.startsWith('vapid t='), 'Authorization 以 vapid t= 开头');
      assert.ok(a.endsWith(`, k=${V.pub}`), 'Authorization 的 k＝测试公钥');
      assert.ok(c.body instanceof Uint8Array, 'body 是 bytes');
      assert.equal(wpDecrypt(c.body),
        '{"web_push":8030,"notification":{"title":"卡包提醒","body":"⏰ Maybank Credit 今天到期","navigate":"https://jizhang.adteoh.com/?tab=cards","lang":"zh-CN","tag":"card-remind"}}');
    }
    // 两个都要、多张、有昨天到期（有「还了的话…」那行）：推送内文＝Telegram 那则
    const g = routes({
      targets: [row(U1, TG1, [card(1, { due_day: 11 }), card(2, { name: 'CIMB', due_day: 12 }), card(3, { name: '安信', due_day: 15 })], { channel: 'both', subs: [sub(1)] })],
    });
    await runP(g);
    const [text] = textsOf(g);
    assert.ok(text.endsWith(HINT), text);
    assert.deepEqual(JSON.parse(wpDecrypt(pushesOf(g)[0].body)),
      { web_push: 8030, notification: { title: '卡包提醒', body: text, navigate: PUSH_URL, lang: 'zh-CN', tag: 'card-remind' } });
  });

  test(`${label}：推送结果：201→ok、410→gone、404→gone、500→fail、逾时（丢 TimeoutError）→fail；svc_push_results 只叫一次、照订阅顺序（不照回来的先后）`, async () => {
    const plan = { 1: 201, 2: 410, 3: 404, 4: 500, 5: 'timeout' };
    const push = async (u) => {
      const n = Number(u.split('QFAKE-sub-')[1]);
      await new Promise((r) => setTimeout(r, (6 - n) * 5));   // 后面的订阅先回来
      if (plan[n] === 'timeout') throw new DOMException('signal timed out', 'TimeoutError');
      return new Response(null, { status: plan[n] });
    };
    const f = routes({ targets: [row(U1, null, [card(1, { due_day: 12 })], { channel: 'app', subs: [1, 2, 3, 4, 5].map((n) => sub(n)) })], push });
    const { logs } = await runP(f);
    assert.deepEqual(resultsOf(f), [{ p_results: [
      { id: sid(1), r: 'ok' }, { id: sid(2), r: 'gone' }, { id: sid(3), r: 'gone' }, { id: sid(4), r: 'fail' }, { id: sid(5), r: 'fail' },
    ] }]);
    assert.deepEqual(releasesOf(f), [], '有一个成功 → 不 release');
    // svc_push_results 回 204（空内容）算成功，不记失败
    assert.ok(!logs.some((l) => l.includes('svc_push_results')), logs.join('｜'));
  });

  test(`${label}：release 表：只有全部管道都没成功才 release（改发的 Telegram 也算一个管道）`, async () => {
    const tg403 = () => jsonRes(403, { ok: false });
    const tg500 = () => jsonRes(500, { ok: false });
    const cases = [
      // [说明, telegram_id, channel, 订阅数, send, push, Telegram 次数, 要不要 release]
      ['两个都要：Telegram 403＋推送 201', TG1, 'both', 1, tg403, undefined, 1, false],
      ['两个都要：Telegram 成功＋推送全 500（Telegram 只送 1 次）', TG1, 'both', 2, undefined, st(500), 1, false],
      ['两个都要：Telegram 500＋推送 500', TG1, 'both', 1, tg500, st(500), 1, true],
      ['只要 App：推送全 500、有 Telegram 改发成功', TG1, 'app', 2, undefined, st(500), 1, false],
      ['只要 App：推送全 500、改发也失败', TG1, 'app', 2, tg500, st(500), 1, true],
      ['只要 App：推送全 500、没连 Telegram → 不改发', null, 'app', 2, undefined, st(500), 0, true],
      ['只要 App：一个 410 一个 201 → 不改发', TG1, 'app', 2, undefined, by1(st(410), st(201)), 0, false],
    ];
    for (const [what, tg, channel, nSubs, send, push, nTg, released] of cases) {
      const subs = Array.from({ length: nSubs }, (_, i) => sub(i + 1));
      const f = routes({ targets: [row(U1, tg, [card(1, { due_day: 12 })], { channel, subs })], send, push });
      await runP(f);
      assert.equal(f.callsTo('sendMessage').length, nTg, `${what}：Telegram 次数`);
      assert.equal(pushesOf(f).length, nSubs, `${what}：推送次数`);
      assert.deepEqual(releasesOf(f), released ? [{ p_user: U1, p_day: TODAY }] : [], `${what}：release`);
    }
    // bot token 不合格（推送金钥能用）：只要 App、推送全 500、有 Telegram → 不改发、release
    const f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1)] })], push: st(500) });
    await runP(f, { env: envOf({ ...ENV_PUSH_OBJ, TELEGRAM_BOT_TOKEN: 'not-a-token' }) });
    assert.equal(f.callsTo('api.telegram.org').length, 0, 'bot 不合格：不改发');
    assert.equal(pushesOf(f).length, 1);
    assert.deepEqual(releasesOf(f), [{ p_user: U1, p_day: TODAY }]);
  });

  test(`${label}：（Q6）只要 App、两个订阅都 500 → 两个推送都在 sendMessage 之前、svc_push_results 在之后；改发内文＝平常那则（没有 P4 那句）、chat_id、按钮逐字相同`, async () => {
    const f = routes({
      targets: [row(U1, TG1, [card(1, { due_day: 11 }), card(2, { name: 'CIMB', due_day: 12 })], { channel: 'app', subs: [sub(1), sub(2)] })],
      push: st(500),
    });
    await runP(f);
    const seq = seqOf(f);
    assert.deepEqual(seq.slice(0, 2), ['targets', 'reserve:11']);
    assert.deepEqual(seq.slice(2, 4).sort(), ['push:1', 'push:2'], '两个推送都在 sendMessage 之前（不锁两个之间的先后）');
    assert.deepEqual(seq.slice(4), ['send:101', 'results']);
    const sends = f.callsTo('sendMessage').map((c) => c.body);
    assert.equal(sends.length, 1);
    assert.deepEqual(Object.keys(sends[0]).sort(), ['chat_id', 'reply_markup', 'text']);
    assert.equal(sends[0].chat_id, TG1);
    assert.deepEqual(sends[0].reply_markup, KB);
    assert.equal(sends[0].text, [HEAD, 'Maybank Credit 昨天到期了', 'CIMB Credit 今天到期', HINT].join('\n'));
    assert.deepEqual(resultsOf(f), [{ p_results: [{ id: sid(1), r: 'fail' }, { id: sid(2), r: 'fail' }] }]);
    assert.deepEqual(releasesOf(f), []);
  });

  test(`${label}：（Q6）改发那则什么时候加 P4 那句：全 410／全 404／410＋404 → 加；410＋500、两个都逾时、主机不合格＋500 → 不加；有一个 201 → 不改发`, async () => {
    const BAD = sub(1, { endpoint: `http://${PUSH_FAKE_HOST}/QFAKE-sub-1` });   // 不是 https：主机不合格
    const base = '⏰ Maybank Credit 今天到期';
    const cases = [
      ['全 410', [sub(1), sub(2)], st(410), base + '\n' + APP_GONE],
      ['全 404', [sub(1), sub(2)], st(404), base + '\n' + APP_GONE],
      ['410＋404', [sub(1), sub(2)], by1(st(410), st(404)), base + '\n' + APP_GONE],
      ['410＋500', [sub(1), sub(2)], by1(st(410), st(500)), base],
      ['两个都逾时', [sub(1), sub(2)], timedOut, base],
      ['主机不合格＋500', [BAD, sub(2)], st(500), base],
      ['一个 201＋一个 500', [sub(1), sub(2)], by1(st(201), st(500)), null],
    ];
    for (const [what, subs, push, want] of cases) {
      const f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'app', subs })], push });
      await runP(f);
      assert.deepEqual(textsOf(f), want === null ? [] : [want], what);
      assert.deepEqual(releasesOf(f), [], what);
    }
  });

  test(`${label}：已存的订阅主机不合格（http、别的 port、带帐密）→ 不 fetch、svc_push_results 记 fail；没有成功的、没连 Telegram → release`, async () => {
    const subs = [
      sub(1, { endpoint: `http://${PUSH_FAKE_HOST}/QFAKE-sub-1` }),
      sub(2, { endpoint: `https://${PUSH_FAKE_HOST}:8443/QFAKE-sub-2` }),
      sub(3, { endpoint: `https://u:p@${PUSH_FAKE_HOST}/QFAKE-sub-3` }),
      sub(4),
    ];
    const f = routes({ targets: [row(U1, null, [card(1, { due_day: 12 })], { channel: 'app', subs })], push: st(500) });
    await runP(f);
    assert.deepEqual(pushesOf(f).map((c) => c.url), [ep(4)], '只有合格的那个有 fetch');
    assert.deepEqual(resultsOf(f), [{ p_results: [1, 2, 3, 4].map((n) => ({ id: sid(n), r: 'fail' })) }]);
    assert.deepEqual(releasesOf(f), [{ p_user: U1, p_day: TODAY }]);
  });

  test(`${label}：（Q6）改发的 results 与 release：全 410＋没连 Telegram → 不发、svc_push_results 照叫（订阅要删）再 release；全 500＋改发也失败 → sendMessage → svc_push_results → release`, async () => {
    let f = routes({ targets: [row(U1, null, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1), sub(2)] })], push: st(410) });
    await runP(f);
    let seq = seqOf(f);
    assert.deepEqual(seq.slice(2, 4).sort(), ['push:1', 'push:2']);
    assert.deepEqual([...seq.slice(0, 2), ...seq.slice(4)], ['targets', 'reserve:11', 'results', 'release:11']);
    assert.deepEqual(resultsOf(f), [{ p_results: [{ id: sid(1), r: 'gone' }, { id: sid(2), r: 'gone' }] }]);
    assert.equal(f.callsTo('api.telegram.org').length, 0);

    f = routes({
      targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1), sub(2)] })],
      push: st(500), send: () => jsonRes(500, { ok: false }),
    });
    await runP(f);
    seq = seqOf(f);
    assert.deepEqual(seq.slice(2, 4).sort(), ['push:1', 'push:2']);
    assert.deepEqual([...seq.slice(0, 2), ...seq.slice(4)], ['targets', 'reserve:11', 'send:101', 'results', 'release:11']);
  });

  test(`${label}：（Q7）两个都要不加 P4 那句：订阅全 410＋有 Telegram → Telegram 只 1 则、最后一行不是那句；没订阅＋有 Telegram → 没有那句`, async () => {
    let f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'both', subs: [sub(1), sub(2)] })], push: st(410) });
    await runP(f);
    assert.deepEqual(textsOf(f), ['⏰ Maybank Credit 今天到期']);
    assert.notEqual(textsOf(f)[0].split('\n').at(-1), APP_GONE);
    assert.deepEqual(resultsOf(f), [{ p_results: [{ id: sid(1), r: 'gone' }, { id: sid(2), r: 'gone' }] }]);
    assert.deepEqual(releasesOf(f), []);
    f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'both', subs: [] })] });
    await runP(f);
    assert.deepEqual(textsOf(f), ['⏰ Maybank Credit 今天到期']);
    assert.ok(!textsOf(f)[0].includes(APP_GONE));
  });

  test(`${label}：「完成」日志：改发 Telegram 只算推了但全失败、同一轮改发的人（一开始就推不了的不算）；推送成功／失败／删掉、没有管道、坏订阅都有数字`, async () => {
    const f = routes({
      targets: [
        row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1), sub(2)] }),          // 500＋410 → 改发
        row(U2, TG2, [card(2, { due_day: 12 })], { channel: 'app', subs: [] }),                        // 一开始就发 Telegram
        row(U3, null, [card(3, { due_day: 12 })], { channel: 'telegram', subs: [sub(3), { id: 'x' }] }), // 没有管道；坏订阅 1 个
      ],
      push: by1(st(500), st(410)),
    });
    const { logs } = await runP(f);
    const done = doneOf(logs);
    assert.match(done, /发出 2 则、失败 0 则/, done);
    assert.match(done, /推送成功 0 个、失败 1 个、删掉 1 个订阅/, done);
    assert.match(done, /改发 Telegram 1 人/, done);
    assert.match(done, /没有管道 1 人/, done);
    assert.match(done, /坏订阅 1 个/, done);
    assert.equal(f.callsTo('sendMessage').length, 2);
  });

  test(`${label}：bot token 不合格、推送金钥能用 → 只有推送的人照推、只有 Telegram 的人不登记；日志记「bot token 不合格」`, async () => {
    const f = routes({
      targets: [
        row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1)] }),
        row(U2, TG2, [card(2, { due_day: 12 })]),                                       // 旧样子（没有 channel、subs）：只有 Telegram
        row(U3, TG3, [card(3, { due_day: 12 })], { channel: 'both', subs: [sub(3)] }),
      ],
    });
    const { logs } = await runP(f, { env: envOf({ ...ENV_PUSH_OBJ, TELEGRAM_BOT_TOKEN: 'not-a-token' }) });
    assert.deepEqual(seqOf(f), ['targets', 'reserve:11', 'push:1', 'results', 'reserve:33', 'push:3', 'results']);
    assert.equal(f.callsTo('api.telegram.org').length, 0);
    assert.ok(logs.some((l) => l.includes('[card-remind] 设定: bot token 不合格')), logs.join('｜'));
    assert.match(doneOf(logs), /没有管道 1 人/);
  });

  test(`${label}：截短：60 张 30 个中文字名的卡 → 推送 JSON ≤ 3000 bytes、第一行标题、最后一行「…还有 N 张，打开卡包看」、没有「还了的话…」、N＋显示的张数＝60、再多放一张就超过；Telegram 那则 60 张全在`, async () => {
    const NAME30 = '测试长卡名字'.repeat(5);
    assert.equal([...NAME30].length, 30);
    const cards = Array.from({ length: 60 }, (_, i) => card(i + 1, { name: NAME30, due_day: i < 10 ? 11 : 12 }));
    const f = routes({ targets: [row(U1, TG1, cards, { channel: 'both', subs: [sub(1)] })] });
    await runP(f);
    const tgLines = textsOf(f)[0].split('\n');
    assert.equal(tgLines.length, 62, 'Telegram：标题＋60 张＋提示');
    assert.equal(tgLines.at(-1), HINT);
    assert.equal(pushesOf(f).length, 1, '有推送');
    const plain = wpDecrypt(pushesOf(f)[0].body);
    assert.ok(Buffer.byteLength(plain) <= 3000, `${Buffer.byteLength(plain)} bytes`);
    const body = JSON.parse(plain).notification.body;
    assert.equal(plain, pushDeclarative('卡包提醒', body, PUSH_URL, 'card-remind'));
    const lines = body.split('\n');
    assert.equal(lines[0], HEAD);
    const m = lines.at(-1).match(/^…还有 (\d+) 张，打开卡包看$/);
    assert.ok(m, lines.at(-1));
    assert.ok(!lines.includes(HINT), '截短版不放「还了的话…」');
    const shown = lines.slice(1, -1);
    assert.ok(shown.length >= 1);
    assert.equal(shown.length + Number(m[1]), 60);
    assert.deepEqual(shown, tgLines.slice(1, 1 + shown.length), '显示的是排序后的前几张（跟 Telegram 那则同顺序）');
    const more = [HEAD, ...tgLines.slice(1, 2 + shown.length), `…还有 ${60 - shown.length - 1} 张，打开卡包看`].join('\n');
    assert.ok(pushBytesOf(more) > 3000, '再多放一张就超过（k 取最大）');
  });

  test(`${label}：截短的边界：整个推送 JSON 刚好 3000 bytes → 不截（内文＝Telegram 那则）；3001 → 截`, async () => {
    const NAME10 = '测试长卡名字测试长卡';
    // 先用 60 张拿到每张那一行，算出最多放得下几张（m）、离 3000 差几个 byte
    const probe = routes({ targets: [row(U1, TG1, Array.from({ length: 60 }, (_, i) => card(i + 1, { name: NAME10, due_day: 12 })))] });
    await runP(probe);
    const lines = textsOf(probe)[0].split('\n').slice(1);
    assert.equal(lines.length, 60);
    let m = 0;
    while (m < lines.length && pushBytesOf([HEAD, ...lines.slice(0, m + 1)].join('\n')) <= 3000) m++;
    assert.ok(m >= 2 && m < 60, `放得下 ${m} 张`);
    const delta = 3000 - pushBytesOf([HEAD, ...lines.slice(0, m)].join('\n'));
    const pad = '长'.repeat(Math.floor(delta / 3)) + 'x'.repeat(delta % 3);
    assert.ok([...(NAME10 + pad)].length <= 29, '最后一张加长后还在 30 字内、还能再加 1 个 x');
    const runWith = async (lastName) => {
      const cards = Array.from({ length: m }, (_, i) => card(i + 1, { name: i === m - 1 ? lastName : NAME10, due_day: 12 }));
      const f = routes({ targets: [row(U1, TG1, cards, { channel: 'both', subs: [sub(1)] })] });
      await runP(f);
      assert.equal(pushesOf(f).length, 1, '有推送');
      return { text: textsOf(f)[0], plain: wpDecrypt(pushesOf(f)[0].body) };
    };
    let r = await runWith(NAME10 + pad);
    assert.equal(pushBytesOf(r.text), 3000, '刚好 3000');
    assert.equal(Buffer.byteLength(r.plain), 3000);
    assert.equal(JSON.parse(r.plain).notification.body, r.text, '3000：不截');
    r = await runWith(NAME10 + pad + 'x');
    assert.equal(pushBytesOf(r.text), 3001, '3001');
    const body = JSON.parse(r.plain).notification.body;
    assert.notEqual(body, r.text, '3001：截');
    assert.match(body.split('\n').at(-1), /^…还有 1 张，打开卡包看$/);
    assert.ok(Buffer.byteLength(r.plain) <= 3000);
  });

  test(`${label}：svc_push_results 失败（500、连不上）→ 只记日志、不影响 release 判断、下一个人照做；没有推送的人不叫 svc_push_results`, async () => {
    const fails = { 'HTTP 500': () => jsonRes(500, {}), '连不上': () => { throw new TypeError('fetch failed'); } };
    for (const [what, results] of Object.entries(fails)) {
      const f = routes({
        targets: [
          row(U1, null, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1)] }),   // 201 → 不 release
          row(U2, null, [card(2, { due_day: 12 })], { channel: 'app', subs: [sub(2)] }),   // 500 → release
          row(U3, TG3, [card(3, { due_day: 12 })]),                                        // 只有 Telegram
        ],
        push: by1(st(201), st(500)),
        results,
      });
      const { logs } = await runP(f);
      assert.deepEqual(seqOf(f), ['targets', 'reserve:11', 'push:1', 'results', 'reserve:22', 'push:2', 'results', 'release:22', 'reserve:33', 'send:303'], what);
      assert.ok(logs.some((l) => l.includes('rpc svc_push_results 失败')), `${what}：${logs.join('｜')}`);
    }
  });

  test(`${label}：日志（走到「推送失败」的路）：看得到状态码；没有订阅网址、p256dh、auth、vapid t=、推送内文、卡名、私钥、各种 id`, async () => {
    const f = routes({
      targets: [
        row(U1, TG1, [card(1, { due_day: 12 }), card(2, { name: 'Public Bank 车贷', type: '车贷', due_day: 11 })], { channel: 'app', subs: [sub(1), sub(2)] }),
        row(U2, null, [card(3, { name: 'Apple', type: 'iPhone', due_day: 15 })], { channel: 'app', subs: [sub(3)] }),
        row(U3, TG3, [card(4, { name: '安信', due_day: 12 })], { channel: 'both', subs: [sub(4), { id: 'x', endpoint: ep(9) }] }),
      ],
      push: (u) => new Response(null, { status: /QFAKE-sub-[12]$/.test(u) ? 500 : u.endsWith('QFAKE-sub-3') ? 410 : 201 }),
    });
    const { logs } = await runP(f);
    assert.equal(pushesOf(f).length, 4, '真的走到推送');
    assert.equal(f.callsTo('sendMessage').length, 2, 'U1 改发、U3 照发');
    assertCleanLogs(logs, '推送混合');
    const all = logs.join('\n');
    for (const s of ['QFAKE', PUSH_FAKE_HOST, UA_PUB, UA_AUTH, 'vapid t=', V.d, V.pub, '到期', '卡包提醒', 'Credit']) {
      assert.ok(!all.includes(s), `日志不能含 ${s.slice(0, 12)}…`);
    }
    // （审核 M3）JWT 本体：表头固定以 eyJ 开头。对照：推送请求的 Authorization 里真的有，日志里不能有
    for (const c of pushesOf(f)) assert.ok((new Headers(c.init.headers).get('Authorization') ?? '').startsWith('vapid t=eyJ'), '请求里有 JWT');
    assert.ok(!all.includes('eyJ'), '日志不能含 JWT');
    assert.match(all, /HTTP 500/);
    assert.match(all, /HTTP 410/);
  });

  test(`${label}：逾时：每个推送 5 秒、svc_push_results 4 秒；改发的 sendMessage 5 秒`, async () => {
    let f = routes({ targets: [row(U1, null, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1), sub(2)] })] });
    let seen = await withTimeouts(() => runP(f));
    assert.deepEqual(seqOf(f).map((s) => (s.startsWith('push:') ? 'push' : s)), ['targets', 'reserve:11', 'push', 'push', 'results']);
    assert.deepEqual(seen, [4000, 4000, 5000, 5000, 4000]);
    f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1)] })], push: st(500) });
    seen = await withTimeouts(() => runP(f));
    assert.deepEqual(seqOf(f), ['targets', 'reserve:11', 'push:1', 'send:101', 'results']);
    assert.deepEqual(seen, [4000, 4000, 5000, 5000, 4000]);
  });

  test(`${label}：reserve 回 [] → 推送也不送、不叫 svc_push_results、不 release`, async () => {
    const f = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'both', subs: [sub(1)] })], reserve: () => jsonRes(200, []) });
    await runP(f);
    assert.deepEqual(seqOf(f), ['targets', 'reserve:11']);
    // 对照：同一个人、reserve 正常 → Telegram 与推送都送、叫 svc_push_results
    const g = routes({ targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'both', subs: [sub(1)] })] });
    await runP(g);
    assert.deepEqual(seqOf(g).slice(0, 2), ['targets', 'reserve:11']);
    assert.deepEqual(seqOf(g).slice(2, 4).sort(), ['push:1', 'send:101']);
    assert.deepEqual(seqOf(g).slice(4), ['results']);
  });

  test(`${label}：同时送：两个都要的 Telegram 与推送、同一个人的几个订阅（几个请求互等：一个送完才送下一个就会卡到逾时、送不成功）`, async () => {
    // n 个请求都到了才一起放行；1 秒内没到齐就丢错（这次请求算失败）
    const meet = (n) => {
      let hit = 0;
      let open;
      const all = new Promise((r) => { open = r; });
      return async () => {
        if (++hit === n) open();
        let t;
        const guard = new Promise((_, rej) => { t = setTimeout(() => rej(new Error('测试：没有同时送')), 1000); });
        try { await Promise.race([all, guard]); } finally { clearTimeout(t); }
      };
    };
    let wait = meet(3);
    let tgPassed = false;   // Telegram 那个请求真的等到放行（先送 Telegram、等它逾时才推送的话是 false）
    let f = routes({
      targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'both', subs: [sub(1), sub(2)] })],
      send: async () => { await wait(); tgPassed = true; return tgOk(); },
      push: async () => { await wait(); return new Response(null, { status: 201 }); },
    });
    const { logs } = await runP(f);
    assert.ok(tgPassed, 'Telegram 跟推送同时送');
    assert.deepEqual(resultsOf(f), [{ p_results: [{ id: sid(1), r: 'ok' }, { id: sid(2), r: 'ok' }] }]);
    assert.equal(f.callsTo('sendMessage').length, 1);
    assert.deepEqual(releasesOf(f), []);
    assert.ok(!logs.some((l) => l.includes('HTTP')), logs.join('｜'));
    wait = meet(3);
    f = routes({
      targets: [row(U1, null, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1), sub(2), sub(3)] })],
      push: async () => { await wait(); return new Response(null, { status: 201 }); },
    });
    await runP(f);
    assert.deepEqual(resultsOf(f), [{ p_results: [1, 2, 3].map((n) => ({ id: sid(n), r: 'ok' })) }]);
  });

  test(`${label}：targets2 的资料：telegram_id null／没有这个键＝没连；channel、subs 没有这个键＝null、[]；格式不对的人略过（记「资料不对」）；坏订阅丢掉（记数、不记内容）`, async () => {
    const good = (n) => card(n, { due_day: 12 });
    const f = routes({
      targets: [
        { user_id: U1, telegram_id: 0, cards: [good(1)], channel: 'app', subs: [sub(1)] },
        { user_id: U1, telegram_id: -5, cards: [good(1)], channel: 'app', subs: [sub(1)] },
        { user_id: U1, telegram_id: 1.5, cards: [good(1)], channel: 'app', subs: [sub(1)] },
        { user_id: U1, telegram_id: null, cards: [good(1)], channel: 'sms', subs: [sub(1)] },
        { user_id: U1, telegram_id: null, cards: [good(1)], channel: 1, subs: [sub(1)] },
        { user_id: U1, telegram_id: null, cards: [good(1)], channel: 'app', subs: 'x' },
        { user_id: U1, telegram_id: null, cards: [good(1)], channel: 'app', subs: {} },
        { user_id: U1, telegram_id: null, cards: [good(1)], channel: 'app', subs: null },
        // 没有 telegram_id 这个键＝没连；5 个坏订阅丢掉，只推好的那个
        { user_id: U2, cards: [good(2)], channel: 'app', subs: [
          { ...sub(5), id: 'not-a-uuid' }, { ...sub(6), endpoint: 1 }, null, 'x', { ...sub(8), auth: undefined }, sub(2),
        ] },
        // 没有 channel、subs 这两个键（旧样子）＝只有 Telegram
        { user_id: U3, telegram_id: TG3, cards: [good(3)] },
      ],
    });
    const { logs } = await runP(f);
    assert.deepEqual(seqOf(f), ['targets', 'reserve:22', 'push:2', 'results', 'reserve:33', 'send:303']);
    assert.deepEqual(resultsOf(f), [{ p_results: [{ id: sid(2), r: 'ok' }] }]);
    const done = doneOf(logs);
    assert.match(done, /资料不对 8 人/, done);
    assert.match(done, /坏订阅 5 个/, done);
    assertCleanLogs(logs, 'targets2 资料');
  });

  // 审核 M2：push.ts 的 pushSend 回 res.status（不检查型别）；回应不是 Response 时：
  //   undefined → 读 res.body 丢错 → pushSend 自己接住回 0；{ status: '201' } → 原样回字串 '201'
  //   （pushResult 会把它当成 2xx）→ 要靠 card-remind 这边只收整数挡下来
  test(`${label}：（审核 M2）看不懂的推送回应（假 fetch 回 undefined、回 { status: '201' }）→ 那个订阅记 fail、只要 App 有 Telegram 照样改发、不 release、不走到「处理一个人: 失败」`, async () => {
    const f = routes({
      targets: [row(U1, TG1, [card(1, { due_day: 12 })], { channel: 'app', subs: [sub(1), sub(2)] })],
      push: (u) => (u.endsWith('QFAKE-sub-1') ? { status: '201' } : undefined),
    });
    const { logs } = await runP(f);
    assert.equal(pushesOf(f).length, 2, '两个订阅都真的 fetch 了');
    assert.deepEqual(resultsOf(f), [{ p_results: [{ id: sid(1), r: 'fail' }, { id: sid(2), r: 'fail' }] }]);
    assert.deepEqual(textsOf(f), ['⏰ Maybank Credit 今天到期'], '改发、没有 P4 那句（是 fail 不是 gone）');
    assert.deepEqual(releasesOf(f), []);
    assert.ok(!logs.some((l) => l.includes('处理一个人')), logs.join('｜'));
    assert.match(doneOf(logs), /改发 Telegram 1 人/);
    assertCleanLogs(logs, '看不懂的推送回应');
  });

  // 审核 M4：channel 是 telegram 或 null（只用 Telegram）的人就算有推送订阅，Telegram 那则也跟以前一字不差
  test(`${label}：（审核 M4）只用 Telegram 的人（channel 明写 telegram、channel null）有推送订阅 → 只发 Telegram、不推、不叫 svc_push_results；内文、按钮、chat_id 逐字跟以前一样`, async () => {
    const f = routes({
      targets: [
        row(U1, TG1, [card(1, { due_day: 11 }), card(2, { name: 'CIMB', due_day: 12 })], { channel: 'telegram', subs: [sub(1)] }),
        row(U2, TG2, [card(3, { due_day: 15 })], { channel: null, subs: [sub(2), sub(3)] }),
      ],
    });
    await runP(f);
    assert.deepEqual(seqOf(f), ['targets', 'reserve:11', 'send:101', 'reserve:22', 'send:202']);
    assert.equal(pushesOf(f).length, 0);
    assert.equal(f.callsTo('svc_push_results').length, 0);
    assert.deepEqual(textsOf(f), [
      [HEAD, 'Maybank Credit 昨天到期了', 'CIMB Credit 今天到期', HINT].join('\n'),
      '⏰ Maybank Credit 3 天后到期（12 月 15 号）',
    ]);
    const sends = f.callsTo('sendMessage').map((c) => c.body);
    assert.deepEqual(sends.map((b) => b.chat_id), [TG1, TG2]);
    for (const b of sends) {
      assert.deepEqual(Object.keys(b).sort(), ['chat_id', 'reply_markup', 'text']);
      assert.deepEqual(b.reply_markup, KB);
    }
    assert.deepEqual(releasesOf(f), []);
  });
}
