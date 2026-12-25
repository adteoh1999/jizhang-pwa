// 第二批 Task 3：push-sub Edge Function（App 用来查推送状态、存／取消这台手机的订阅、选提醒管道、发测试通知）。
// 原始档与打包档都跑；fetch 一律是这档自己写的假 fetch（推送那条的 body 是 Uint8Array，共用 helper 的 fakeFetch 会 JSON.parse 收不了），
// 没设定的网址丢错，绝不连网。VAPID 金钥在测试里用 crypto.subtle.generateKey 临时产生；每条测试自己传新的 jwts Map（不共用模组状态）。
// RFC 8291 的手机端金钥是公开的标准例子（不是我们的金钥），抄成常数；测试执行时不读任何 docs／.superpowers 的档。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createECDH, createDecipheriv, hkdfSync, createPublicKey, verify as nodeVerify } from 'node:crypto';
import { loadBoth, jsonRes, envOf } from './helpers/edge-fn.js';
import { pushHostOk, pushKeysOk } from '../supabase/functions/_shared/push.ts';

// ---- RFC 8291 例子（公开标准例子）：手机端金钥与 auth ----
// 出处 WebKit Tools/TestWebKitAPI/Tests/WebCore/PushMessageCrypto.cpp:53-55（RFC 8291 第 5 节的值）
const P256 = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const P256_PRIV = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';

// ---- 假资料 ----
const ORIGIN = 'https://jizhang.adteoh.com';
const BASE = 'https://p.supabase.co';
const KEY = 'sb_secret_test';
const UID = '44444444-4444-4444-8444-444444444444';
const EMAIL = 'fakepush@example.invalid';
const TOKEN = 'eyJ.user-access-token.sig';
const EP = 'https://web.push.apple.com/QFAKE-sub-1';
const SUB_ID = 'a0000000-0000-4000-8000-000000000001';
const BOT = `7000000001:${'F'.repeat(35)}`;   // 假的 bot token
const CHAT = 7000000123;                       // 假的 Telegram 编号
const NOW_SEC = 1_800_000_000;
const NOW_MS = NOW_SEC * 1000 + 999;   // 带毫秒：nowSec 要取整
const FAIL = { error: '暂时无法连接，请稍后再试' };
const BAD = { error: '看不懂这个请求' };
const LOGIN = { error: '请重新登录后再试' };
// 点不在曲线上：65 bytes、0x04 开头，但 x、y 是 64 个 0x01（格式检查过得了，只有试加密挡得下）
const OFF_CURVE = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url');

const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const unb64 = (s) => Buffer.from(s, 'base64url');

// ---- 测试用 VAPID 金钥（临时产生） ----
async function newVapid() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = b64(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
  return { d: jwk.d, pub, x: jwk.x, y: jwk.y };
}
const V = await newVapid();
const V2 = await newVapid();
const ENV_OBJ = { SUPABASE_URL: BASE, SUPABASE_SECRET_KEYS: `{"default":"${KEY}"}`, VAPID_PRIVATE_KEY: V.d, TELEGRAM_BOT_TOKEN: BOT };
const ENV = envOf(ENV_OBJ);

// ---- 解密小工具（只用 node:crypto，照 tests/push-shared.test.js 的写法；不 import push.ts 的加密） ----
function wpDecrypt(body, uaPrivB64u = P256_PRIV, authB64u = AUTH) {
  const buf = Buffer.from(body);
  if (buf.length < 86 + 17) throw new Error('太短');
  const salt = buf.subarray(0, 16);
  if (buf.readUInt32BE(16) !== 4096) throw new Error('rs 不是 4096');
  if (buf[20] !== 65) throw new Error('idlen 不是 65');
  const asPub = buf.subarray(21, 86);
  const ct = buf.subarray(86);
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

// 用 node:crypto 验 ES256 签章（签章是 64 bytes 的 r‖s）
function es256Ok(vapid, data, sig) {
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: vapid.x, y: vapid.y }, format: 'jwk' });
  return nodeVerify('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig));
}

// 拆 Authorization：vapid t=<jwt>, k=<公钥>
function authOf(call) {
  const a = new Headers(call.init.headers).get('authorization') ?? '';
  const m = a.match(/^vapid t=([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+), k=([A-Za-z0-9_-]+)$/);
  assert.ok(m, 'Authorization 格式不对（开头）：' + a.slice(0, 12));
  return {
    raw: a, jwt: `${m[1]}.${m[2]}.${m[3]}`, k: m[4], data: `${m[1]}.${m[2]}`, sig: unb64(m[3]),
    head: unb64(m[1]).toString('utf8'), claims: JSON.parse(unb64(m[2]).toString('utf8')),
  };
}

// ---- 假 fetch（这档自己的：推送网址的 body 原样记下，其他 JSON.parse） ----
const RPC = (name) => `${BASE}/rest/v1/rpc/${name}`;
const ST = { channel: 'both', tg: true, device: 'mine', subs: 2 };
const SUB_ROW = { id: SUB_ID, endpoint: EP, p256dh: P256, auth: AUTH };
const empty = (status = 204) => () => new Response(null, { status });

function routes({
  user = () => jsonRes(200, { id: UID, email: 'FakePush@Example.invalid', app_metadata: { kind: 'email' } }),
  status = () => jsonRes(200, ST),
  subscribe = () => jsonRes(200, 'both'),
  unsubscribe = () => jsonRes(200, true),
  pref = empty(),
  take = () => jsonRes(200, true),
  get = () => jsonRes(200, SUB_ROW),
  results = empty(),
  chat = () => jsonRes(200, CHAT),
  autoPush = () => jsonRes(200, { channel: 'app', subs: [SUB_ROW] }),   // 付款通知（v5.1）的三个
  autoSet = empty(),
  autoSubscribe = () => jsonRes(200, 'app'),
  tg = () => jsonRes(200, { ok: true, result: { message_id: 1 } }),
  push = empty(201),   // 假推送一律回真的 Response（pushSend 会叫 body.cancel()）
} = {}) {
  const table = new Map([
    [`${BASE}/auth/v1/user`, user],
    [RPC('svc_push_status'), status],
    [RPC('svc_push_subscribe'), subscribe],
    [RPC('svc_push_unsubscribe'), unsubscribe],
    [RPC('svc_notify_pref_set'), pref],
    [RPC('svc_push_test_take'), take],
    [RPC('svc_push_sub_get'), get],
    [RPC('svc_push_results'), results],
    [RPC('svc_tg_chat'), chat],
    [RPC('svc_auto_push'), autoPush],
    [RPC('svc_auto_push_set'), autoSet],
    [RPC('svc_auto_push_subscribe'), autoSubscribe],
    [`https://api.telegram.org/bot${BOT}/sendMessage`, tg],
    [EP, push],
  ]);
  const calls = [];
  const f = async (url, init = {}) => {
    const u = String(url);
    const raw = init.body;
    const body = raw instanceof Uint8Array ? raw : (typeof raw === 'string' ? JSON.parse(raw) : undefined);
    calls.push({ url: u, init, body });
    if (table.has(u)) return table.get(u)(u, init, body);
    throw new Error('没有设定的网址：' + u.slice(0, 40));
  };
  f.calls = calls;
  f.callsTo = (part) => calls.filter((c) => c.url.includes(part));
  // 每次呼叫的简称（看顺序用）：user、rpc 名（去掉 svc_）、push
  f.names = () => calls.map((c) => (c.url.includes('/auth/v1/user') ? 'user'
    : c.url.includes('/rpc/') ? c.url.split('/rpc/')[1].replace(/^svc_/, '') : c.url === EP ? 'push' : c.url.endsWith(`${BOT}/sendMessage`) ? 'telegram' : c.url));
  return f;
}
const rpcCalls = (f) => f.callsTo('/rest/v1/');
const bodyOf = (f, name) => {
  const cs = f.callsTo(`/rpc/${name}`);
  assert.equal(cs.length, 1, `${name} 应该刚好叫 1 次`);
  return cs[0].body;
};

const req = (body, { origin = ORIGIN, method = 'POST', token = TOKEN } = {}) => new Request(`${BASE}/functions/v1/push-sub`, {
  method,
  headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
});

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

// 日志不能有：token、secret key、邮箱（含大小写原样）、user id、订阅网址、金钥、订阅 id、JWT
function assertCleanLogs(logs, what, extra = []) {
  const all = logs.join('\n');
  for (const s of [BOT, String(CHAT), 'api.telegram', TOKEN, 'eyJ', KEY, EMAIL, 'FakePush@', 'fakepush', UID, EP, 'QFAKE', 'web.push.apple.com', P256, AUTH, V.d, SUB_ID, 'vapid t=', 'vapid', ...extra]) {
    assert.ok(!all.includes(s), `${what}：日志不能含 ${String(s).slice(0, 12)}…`);
  }
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(all), `${what}：日志不能含 uuid`);
}

// ---- 原始码的形状（打包规则） ----
const SRC = readFileSync(new URL('../supabase/functions/push-sub/index.ts', import.meta.url), 'utf8');
// 去掉注释（先 /* */、再 //；网址里的 :// 不算注释）
const SRC_NC = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

test('原始码：顶层名字一律 ps／Ps／PS_ 开头（打包后跟共用档在同一个档，不能撞名）', () => {
  const re = /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm;
  const names = [...SRC.matchAll(re)].map((m) => m[1]);
  assert.ok(names.length >= 6, '应该抓到几个顶层名字：' + names.join(','));
  for (const n of ['psHandle', 'PsDeps', 'PS_TEXT', 'PS_JWTS']) assert.ok(names.includes(n), n);
  assert.deepEqual(names.filter((n) => !/^(ps|Ps|PS_)/.test(n)), []);
});

test('原始码：含 _shared 的每一行都是单行 import（打包规则），用到 http、user、push、telegram', () => {
  const lines = SRC.split('\n').filter((l) => l.includes('_shared'));
  for (const l of lines) assert.match(l, /^import\s+\{[^}]*\}\s+from\s+'\.\.\/_shared\/[\w.-]+\.ts';$/, l);
  const files = lines.map((l) => l.match(/_shared\/([\w.-]+\.ts)/)[1]).sort();
  assert.deepEqual(files, ['http.ts', 'push.ts', 'telegram.ts', 'user.ts']);
});

test('原始码：JWT 快取预设是模组层的一个 Map（暖的执行环境里重用）；nowSec 用 Math.floor(….getTime() / 1000)', () => {
  // 行为测试每条都自己传新的 Map（不共用模组状态），所以预设值锁原始码
  assert.match(SRC_NC, /^const PS_JWTS: Map<string, \{ jwt: string; exp: number \}> = new Map\(\);$/m);
  assert.match(SRC_NC, /jwts: deps\.jwts \?\? PS_JWTS/);
  assert.equal(SRC_NC.split('new Map(').length - 1, 1, '整份只准一个 new Map（模组层那个），不能每次执行另开');
  assert.match(SRC_NC, /Math\.floor\(\w+\(\)\.getTime\(\) \/ 1000\)/);
  assert.doesNotMatch(SRC_NC, /Date\.now\(\)/, '时间一律从 deps.now 取');
});

for (const [label, mod] of await loadBoth('push-sub')) {
  const OMIT = Symbol('omit');
  // over：盖掉预设的 deps 栏位；值是 OMIT 就整个不放（测「没给时的预设」）
  const run = async (body, f, { over = {}, ...opts } = {}) => {
    const deps = { env: ENV, fetch: f, now: () => new Date(NOW_MS), pushPublic: V.pub, jwts: new Map(), ...over };
    for (const k of Object.keys(deps)) if (deps[k] === OMIT) delete deps[k];
    const { r: res, logs } = await quiet(() => mod.psHandle(req(body, opts), deps));
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 没有内容 */ }
    return { res, status: res.status, body: json, text, logs };
  };
  const SUBSCRIBE = (o = {}) => ({ action: 'subscribe', endpoint: EP, keys: { p256dh: P256, auth: AUTH }, ...o });

  // ---------- 文字 ----------

  test(`${label}：文字常数 PS_TEXT 逐字（草稿集中在这里，其他测试从常数取）`, () => {
    assert.deepEqual({ ...mod.PS_TEXT }, {
      limited: '测试太多次了，一小时后再试。',
      testTitle: '通知开好了 ✓',
      testBody: '卡包到期会在这里提醒你。',
    });
    assert.equal(Object.isFrozen(mod.PS_TEXT), true);
  });

  // ---------- 共通 ----------

  test(`${label}：OPTIONS → 204＋CORS＋no-store、没叫任何服务器；GET → 405`, async () => {
    const f = routes();
    const o = await run(null, f, { method: 'OPTIONS' });
    assert.equal(o.status, 204);
    assert.equal(o.res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
    assert.match(o.res.headers.get('Access-Control-Allow-Headers'), /authorization/);
    assert.equal(o.res.headers.get('Cache-Control'), 'no-store');
    const g = await run(null, f, { method: 'GET' });
    assert.equal(g.status, 405);
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：没有 Bearer → 401 请重新登录后再试，没叫任何服务器`, async () => {
    for (const action of ['status', 'subscribe', 'unsubscribe', 'set-channel', 'test']) {
      const f = routes();
      const r = await run({ action, endpoint: EP }, f, { token: null });
      assert.equal(r.status, 401, action);
      assert.deepEqual(r.body, LOGIN);
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：body 坏掉、action 不认识 → 400 看不懂这个请求，没叫任何服务器`, async () => {
    for (const b of ['not json', {}, { action: 'nuke' }, { action: 'Status' }, { action: 'set_channel' }, { action: 1 }, ['status'], null, 'null']) {
      const f = routes();
      const r = await run(b, f);
      assert.equal(r.status, 400, JSON.stringify(b));
      assert.deepEqual(r.body, BAD);
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：缺 SUPABASE_URL／secret key → 500，没叫任何服务器`, async () => {
    for (const env of [envOf({ ...ENV_OBJ, SUPABASE_URL: undefined }), envOf({ ...ENV_OBJ, SUPABASE_SECRET_KEYS: undefined })]) {
      const f = routes();
      const r = await run({ action: 'status' }, f, { over: { env } });
      assert.equal(r.status, 500);
      assert.deepEqual(r.body, FAIL);
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：token 无效、账号已不在 → 401；查身份失败 → 503；不是邮箱账号 → 403；都没叫 rpc、没推送`, async () => {
    const cases = [
      [() => jsonRes(401, {}), 401, LOGIN],
      [() => jsonRes(403, { error_code: 'user_not_found' }), 401, LOGIN],
      [() => jsonRes(403, {}), 401, LOGIN],
      [() => jsonRes(500, {}), 503, FAIL],
      [() => { throw new TypeError('net'); }, 503, FAIL],
      [() => jsonRes(200, { id: UID, email: EMAIL, app_metadata: { kind: 'telegram' } }), 403, { error: '没有权限' }],
      [() => jsonRes(200, { id: UID, email: EMAIL }), 403, { error: '没有权限' }],
    ];
    const bodies = [
      { action: 'status', endpoint: EP }, SUBSCRIBE(), { action: 'unsubscribe', endpoint: EP },
      { action: 'set-channel', topic: 'card_remind', channel: 'app' }, { action: 'test', endpoint: EP },
    ];
    for (const b of bodies) {
      for (const [user, want, body] of cases) {
        const f = routes({ user });
        const r = await run(b, f);
        assert.equal(r.status, want, `${b.action} → ${want}`);
        assert.deepEqual(r.body, body);
        assert.deepEqual(f.names(), ['user'], b.action);
        assertCleanLogs(r.logs, `查身份 ${b.action}`);
      }
    }
  });

  test(`${label}：查身份带用户 token；rpc 只用 secret key、不带用户 token；推送请求也不带用户 token`, async () => {
    for (const b of [{ action: 'status' }, SUBSCRIBE(), { action: 'test', endpoint: EP }]) {
      const f = routes();
      await run(b, f);
      assert.equal(f.callsTo('/auth/v1/user').length, 1, b.action + '：查身份刚好 1 次');
      assert.equal(f.callsTo('/auth/v1/user')[0].init.headers.Authorization, `Bearer ${TOKEN}`);
      assert.ok(rpcCalls(f).length >= 1);
      for (const c of rpcCalls(f)) {
        assert.equal(c.init.headers.apikey, KEY, c.url);
        assert.ok(!JSON.stringify(c.init.headers).includes(TOKEN), c.url);
      }
      for (const c of f.callsTo(EP)) assert.ok(!JSON.stringify(c.init.headers).includes(TOKEN));
    }
  });

  test(`${label}：每种回应都 no-store，允许的来源带 CORS`, async () => {
    const outs = [
      await run({ action: 'status' }, routes()),
      await run(SUBSCRIBE(), routes()),
      await run(SUBSCRIBE({ endpoint: 'https://evil.com/QFAKE' }), routes()),
      await run({ action: 'unsubscribe', endpoint: EP }, routes()),
      await run({ action: 'set-channel', topic: 'card_remind', channel: 'app' }, routes()),
      await run({ action: 'test', endpoint: EP }, routes()),
      await run({ action: 'test', endpoint: EP }, routes({ take: () => jsonRes(200, false) })),
      await run({ action: 'test', endpoint: EP }, routes({ get: () => jsonRes(200, null) })),
      await run({ action: 'test', endpoint: EP }, routes({ push: empty(410) })),
      await run({ action: 'test', endpoint: EP }, routes({ push: empty(500) })),
      await run({ action: 'test', endpoint: EP }, routes(), { over: { pushPublic: '' } }),
      await run({ action: 'status' }, routes(), { token: null }),
      await run({ action: 'nuke' }, routes()),
      await run({ action: 'status' }, routes({ status: () => jsonRes(500, {}) })),
      await run({ action: 'status' }, routes({ user: () => jsonRes(200, { id: UID, email: EMAIL }) })),
      await run(null, routes(), { method: 'GET' }),
    ];
    assert.deepEqual(outs.map((o) => o.status), [200, 200, 400, 200, 200, 200, 429, 404, 410, 502, 503, 401, 400, 503, 403, 405]);
    for (const o of outs) {
      assert.equal(o.res.headers.get('Cache-Control'), 'no-store', String(o.status));
      assert.equal(o.res.headers.get('Access-Control-Allow-Origin'), ORIGIN, String(o.status));
      assert.match(o.res.headers.get('Content-Type') ?? '', /application\/json/, String(o.status));
    }
    // 不在名单的来源：不给 allow-origin（照共用 corsHeaders）
    const x = await run({ action: 'status' }, routes(), { origin: 'https://evil.example' });
    assert.equal(x.res.headers.get('Access-Control-Allow-Origin'), null);
  });

  // ---------- status ----------

  test(`${label}：status 带 endpoint → rpc body 逐字（p_user、p_topic card_remind、p_endpoint）；回 200 只有 channel、tg、device、subs`, async () => {
    const f = routes({ status: () => jsonRes(200, { ...ST, extra: 'x' }) });
    const r = await run({ action: 'status', endpoint: EP }, f);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { channel: 'both', tg: true, device: 'mine', subs: 2 });
    assert.deepEqual(f.names(), ['user', 'push_status']);
    assert.deepEqual(bodyOf(f, 'svc_push_status'), { p_user: UID, p_topic: 'card_remind', p_endpoint: EP });
    // 其他合法组合照原样回
    for (const s of [{ channel: null, tg: false, device: 'none', subs: 0 }, { channel: 'app', tg: false, device: 'other', subs: 10 },
      { channel: 'telegram', tg: true, device: 'none', subs: 1 }]) {
      const r2 = await run({ action: 'status', endpoint: EP }, routes({ status: () => jsonRes(200, s) }));
      assert.equal(r2.status, 200);
      assert.deepEqual(r2.body, s);
    }
  });

  test(`${label}：status 不带 endpoint（没有这个键、null）→ rpc 收到 p_endpoint: null（键一定要在）`, async () => {
    for (const b of [{ action: 'status' }, { action: 'status', endpoint: null }]) {
      const f = routes();
      const r = await run(b, f);
      assert.equal(r.status, 200, JSON.stringify(b));
      const sent = bodyOf(f, 'svc_push_status');
      assert.deepEqual(sent, { p_user: UID, p_topic: 'card_remind', p_endpoint: null });
      assert.deepEqual(Object.keys(sent).sort(), ['p_endpoint', 'p_topic', 'p_user']);
    }
  });

  test(`${label}：status 的 endpoint 不是字串、空字串、超过 1024 字 → 400，没叫任何服务器`, async () => {
    for (const endpoint of [123, true, {}, [EP], '', 'h'.repeat(1025)]) {
      const f = routes();
      const r = await run({ action: 'status', endpoint }, f);
      assert.equal(r.status, 400, String(endpoint).slice(0, 20));
      assert.deepEqual(r.body, BAD);
      assert.equal(f.calls.length, 0);
    }
    // 对照：1024 字照收
    const f = routes();
    assert.equal((await run({ action: 'status', endpoint: 'h'.repeat(1024) }, f)).status, 200);
  });

  test(`${label}：status 的 rpc 失败（500、连不上、逾时、空内容、回的格式不对）→ 503，日志只有步骤与固定文字`, async () => {
    const bad = [
      () => jsonRes(500, {}),
      () => { throw new TypeError('net'); },
      () => Promise.reject(new DOMException('signal timed out', 'TimeoutError')),
      empty(200),
      () => jsonRes(200, null),
      () => jsonRes(200, [ST]),
      () => jsonRes(200, { ...ST, device: 'mystery' }),
      () => jsonRes(200, { ...ST, channel: 'sms' }),
      () => jsonRes(200, { ...ST, tg: 'true' }),
      () => jsonRes(200, { ...ST, subs: 1.5 }),
      () => jsonRes(200, { ...ST, subs: -1 }),
      () => jsonRes(200, { ...ST, subs: '2' }),
    ];
    for (const status of bad) {
      const f = routes({ status });
      const r = await run({ action: 'status', endpoint: EP }, f);
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, FAIL);
      assert.ok(r.logs.length > 0, '要有日志');
      assert.match(r.logs.join('\n'), /svc_push_status|status/);
      assertCleanLogs(r.logs, 'status 失败');
    }
  });

  // ---------- subscribe ----------

  test(`${label}：subscribe → rpc body 逐字（五个键都在、p_topic card_remind）→ 200 { ok: true, channel }`, async () => {
    for (const ch of ['both', 'app', 'telegram']) {
      const f = routes({ subscribe: () => jsonRes(200, ch) });
      const r = await run(SUBSCRIBE(), f);
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { ok: true, channel: ch });
      assert.deepEqual(f.names(), ['user', 'push_subscribe']);
      assert.deepEqual(bodyOf(f, 'svc_push_subscribe'), { p_user: UID, p_endpoint: EP, p_p256dh: P256, p_auth: AUTH, p_topic: 'card_remind' });
    }
    // keys 里多带的栏位（浏览器 toJSON 可能多给 expirationTime 之类）不影响
    const f = routes();
    const r = await run({ action: 'subscribe', endpoint: EP, expirationTime: null, keys: { p256dh: P256, auth: AUTH, extra: 'x' } }, f);
    assert.equal(r.status, 200);
  });

  test(`${label}：subscribe 参数形状不对 → 400，一个服务器都不叫`, async () => {
    const bad = [
      { action: 'subscribe' },
      { action: 'subscribe', keys: { p256dh: P256, auth: AUTH } },
      { action: 'subscribe', endpoint: 5, keys: { p256dh: P256, auth: AUTH } },
      { action: 'subscribe', endpoint: EP },
      { action: 'subscribe', endpoint: EP, keys: null },
      { action: 'subscribe', endpoint: EP, keys: [P256, AUTH] },
      { action: 'subscribe', endpoint: EP, keys: 'x' },
      { action: 'subscribe', endpoint: EP, keys: { auth: AUTH } },
      { action: 'subscribe', endpoint: EP, keys: { p256dh: P256 } },
      { action: 'subscribe', endpoint: EP, keys: { p256dh: P256, auth: 16 } },
      { action: 'subscribe', endpoint: EP, p256dh: P256, auth: AUTH },
    ];
    for (const b of bad) {
      const f = routes();
      const r = await run(b, f);
      assert.equal(r.status, 400, JSON.stringify(b).slice(0, 60));
      assert.deepEqual(r.body, BAD);
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：subscribe 的 endpoint 主机不合格（http、外站、名单网域接在后面、IP、帐密、别的埠、超过 1024 字）→ 400，只查了身份、不叫 rpc，日志刚好一行「主机不合格」`, async () => {
    const hosts = [
      'http://web.push.apple.com/QFAKE-sub-1',
      'https://evil.com/QFAKE',
      'https://push.apple.com.evil.com/QFAKE',
      'https://evilpush.apple.com/QFAKE',
      'https://17.0.0.1/QFAKE',
      'https://u:p@web.push.apple.com/QFAKE',
      'https://web.push.apple.com:8443/QFAKE',
      'https://web.push.apple.com/' + 'Q'.repeat(1000),
    ];
    for (const endpoint of hosts) {
      // 对照：这些都是标准写法（只有主机检查挡得下）
      assert.equal(new URL(endpoint).href, endpoint, '对照：标准写法 ' + endpoint.slice(0, 30));
      const f = routes();
      const r = await run(SUBSCRIBE({ endpoint }), f);
      assert.equal(r.status, 400, endpoint.slice(0, 40));
      assert.deepEqual(r.body, BAD);
      assert.deepEqual(f.names(), ['user'], endpoint.slice(0, 40) + '：只查了身份、没叫 rpc');
      assert.deepEqual(r.logs, ['[push-sub] subscribe 参数: 主机不合格'], endpoint.slice(0, 40));
      assertCleanLogs(r.logs, '主机不合格');
    }
  });

  test(`${label}：subscribe 的 endpoint 不是标准写法（大写主机、带 :443、没有路径、空白）→ 400，只查了身份、不叫 rpc，日志刚好一行「不是标准写法」`, async () => {
    const variants = [
      'https://WEB.push.apple.com/QFAKE-sub-1',
      'https://web.push.apple.com:443/QFAKE-sub-1',
      'https://web.push.apple.com',
      'https://web.push.apple.com/QFAKE sub',
    ];
    for (const endpoint of variants) {
      // 对照：主机检查过得了、而且跟标准写法不一样（只有标准写法检查挡得下）
      assert.equal(pushHostOk(endpoint), true, '对照：主机合格 ' + endpoint);
      assert.notEqual(new URL(endpoint).href, endpoint, '对照：不是标准写法 ' + endpoint);
      const f = routes();
      const r = await run(SUBSCRIBE({ endpoint }), f);
      assert.equal(r.status, 400, endpoint);
      assert.deepEqual(r.body, BAD);
      assert.deepEqual(f.names(), ['user'], endpoint + '：只查了身份、没叫 rpc');
      assert.deepEqual(r.logs, ['[push-sub] subscribe 参数: 不是标准写法'], endpoint);
      assertCleanLogs(r.logs, '不是标准写法');
    }
  });

  test(`${label}：subscribe 的 endpoint 带 # 片段（有内容、空的）→ 400 不是标准写法；对照：带查询字串的照存`, async () => {
    for (const endpoint of ['https://web.push.apple.com/Qx#a', 'https://web.push.apple.com/Qx#']) {
      // 对照：主机合格、new URL 解析后一字不差（只有「不准 # 片段」挡得下；空片段的 hash 也是空字串，要看网址里有没有 #）
      assert.equal(pushHostOk(endpoint), true, '对照：主机合格 ' + endpoint);
      assert.equal(new URL(endpoint).href, endpoint, '对照：解析后一样 ' + endpoint);
      const f = routes();
      const r = await run(SUBSCRIBE({ endpoint }), f);
      assert.equal(r.status, 400, endpoint);
      assert.deepEqual(r.body, BAD);
      assert.deepEqual(f.names(), ['user'], endpoint + '：只查了身份、没叫 rpc');
      assert.deepEqual(r.logs, ['[push-sub] subscribe 参数: 不是标准写法'], endpoint);
    }
    // 对照：查询字串不挡（Windows 的推送网址带 ?token=）
    const wns = 'https://wns2-par02p.notify.windows.com/w/?token=x';
    const f = routes();
    const r = await run(SUBSCRIBE({ endpoint: wns }), f);
    assert.equal(r.status, 200);
    assert.deepEqual(bodyOf(f, 'svc_push_subscribe').p_endpoint, wns);
    assert.deepEqual(r.logs, []);
  });

  test(`${label}：subscribe 的 endpoint 带空的查询字串（结尾只有 ?）→ 400 不是标准写法；对照：?token=x、?token=x?（查询内容以 ? 结尾）照存`, async () => {
    const endpoint = 'https://web.push.apple.com/Qx?';
    // 对照：主机合格、new URL 解析后一字不差、search 是空字串（只有「空的查询字串」那条规则挡得下）
    assert.equal(pushHostOk(endpoint), true, '对照：主机合格');
    assert.equal(new URL(endpoint).href, endpoint, '对照：解析后一样');
    assert.equal(new URL(endpoint).search, '', '对照：search 是空字串');
    const f = routes();
    const r = await run(SUBSCRIBE({ endpoint }), f);
    assert.equal(r.status, 400);
    assert.deepEqual(r.body, BAD);
    assert.deepEqual(f.names(), ['user'], '只查了身份、没叫 rpc');
    assert.deepEqual(r.logs, ['[push-sub] subscribe 参数: 不是标准写法']);
    // 对照：有内容的查询字串照存（Windows 的推送网址带 ?token=；内容本身以 ? 结尾也不能误挡）
    for (const ok of ['https://wns2-par02p.notify.windows.com/w/?token=x', 'https://wns2-par02p.notify.windows.com/w/?token=x?']) {
      assert.equal(new URL(ok).href, ok, '对照：解析后一样 ' + ok);
      const f2 = routes();
      const r2 = await run(SUBSCRIBE({ endpoint: ok }), f2);
      assert.equal(r2.status, 200, ok);
      assert.equal(bodyOf(f2, 'svc_push_subscribe').p_endpoint, ok);
      assert.deepEqual(r2.logs, [], ok);
    }
  });

  test(`${label}：subscribe 的主机等深层检查在查身份之后：token 无效、账号已不在 → 401，查身份失败 → 503，不是邮箱账号 → 403（不是 400；不做试加密、不记参数日志）`, async () => {
    // 数试加密：pushEncrypt 每次都用 crypto.subtle.generateKey 产生 ECDH 临时金钥（替换成计次版，finally 还原）
    const orig = crypto.subtle.generateKey;
    let ecdh = 0;
    crypto.subtle.generateKey = function (alg, ...rest) {
      if (alg?.name === 'ECDH') ecdh++;
      return orig.call(this, alg, ...rest);
    };
    try {
      for (const [user, want, body, logs] of [
        [() => jsonRes(401, {}), 401, LOGIN, []],
        [() => jsonRes(403, { error_code: 'user_not_found' }), 401, LOGIN, []],
        [() => jsonRes(500, {}), 503, FAIL, ['[push-sub] 查身份: 失败']],
        [() => jsonRes(200, { id: UID, email: EMAIL, app_metadata: { kind: 'telegram' } }), 403, { error: '没有权限' }, []],
      ]) {
        for (const sub of [SUBSCRIBE({ endpoint: 'https://evil.com/QFAKE' }), SUBSCRIBE({ endpoint: 'https://WEB.push.apple.com/QFAKE-sub-1' }),
          SUBSCRIBE({ keys: { p256dh: P256.slice(0, 86), auth: AUTH } }), SUBSCRIBE({ keys: { p256dh: OFF_CURVE, auth: AUTH } })]) {
          const f = routes({ user });
          const r = await run(sub, f);
          assert.equal(r.status, want, String(want));
          assert.deepEqual(r.body, body);
          assert.deepEqual(f.names(), ['user']);
          assert.deepEqual(r.logs, logs, `${want}：只有查身份那步的日志，没有「subscribe 参数」`);
        }
      }
      assert.equal(ecdh, 0, '查身份没过就不做试加密');
      // 对照：计次真的数得到试加密（邮箱账号、点不在曲线上 → 试加密那关）
      const r = await run(SUBSCRIBE({ keys: { p256dh: OFF_CURVE, auth: AUTH } }), routes());
      assert.deepEqual(r.logs, ['[push-sub] subscribe 参数: 试加密']);
      assert.ok(ecdh >= 1, '对照：试加密有被数到');
    } finally {
      delete crypto.subtle.generateKey;   // 拿掉自有属性，回到原本的方法
    }
    assert.equal(crypto.subtle.generateKey, orig, '已还原');
  });

  test(`${label}：subscribe 的金钥格式不合格（p256dh 少一字、第一 byte 不是 04、auth 15 bytes、带 =、带 +）→ 400，只查了身份、不叫 rpc，日志刚好一行「金钥格式」`, async () => {
    const not04 = Buffer.concat([Buffer.from([5]), unb64(P256).subarray(1)]).toString('base64url');
    const bad = [
      [P256.slice(0, 86), AUTH],
      [not04, AUTH],
      [P256, b64(Buffer.alloc(15, 7))],
      [P256 + '=', AUTH],
      [P256, AUTH + '=='],
      [P256.replace(/-/g, '+'), AUTH],
    ];
    for (const [p256dh, auth] of bad) {
      const f = routes();
      const r = await run(SUBSCRIBE({ keys: { p256dh, auth } }), f);
      assert.equal(r.status, 400, `${p256dh.slice(0, 6)}…/${auth}`);
      assert.deepEqual(r.body, BAD);
      assert.deepEqual(f.names(), ['user'], '只查了身份、没叫 rpc');
      assert.deepEqual(r.logs, ['[push-sub] subscribe 参数: 金钥格式']);
      assertCleanLogs(r.logs, '金钥格式', [p256dh, auth]);
    }
  });

  test(`${label}：subscribe 的 p256dh 格式对、但点不在曲线上（试加密失败）→ 400，只查了身份、不叫 rpc，日志刚好一行「试加密」`, async () => {
    // 对照：格式检查过得了（只有试加密挡得下）
    assert.equal(pushKeysOk(OFF_CURVE, AUTH), true, '对照：格式是对的');
    assert.equal(unb64(OFF_CURVE).length, 65);
    const f = routes();
    const r = await run(SUBSCRIBE({ keys: { p256dh: OFF_CURVE, auth: AUTH } }), f);
    assert.equal(r.status, 400);
    assert.deepEqual(r.body, BAD);
    assert.deepEqual(f.names(), ['user'], '只查了身份、没叫 rpc');
    assert.deepEqual(r.logs, ['[push-sub] subscribe 参数: 试加密']);
    assertCleanLogs(r.logs, '试加密', [OFF_CURVE]);
    // 对照：曲线上的点（RFC 手机端公钥）照存
    const f2 = routes();
    assert.equal((await run(SUBSCRIBE(), f2)).status, 200);
    assert.equal(f2.callsTo('/rpc/svc_push_subscribe').length, 1);
  });

  test(`${label}：subscribe 的 rpc 回 409（两个账号同时存同一个网址撞 unique）→ 503 暂时无法连接（不是 400）`, async () => {
    const f = routes({ subscribe: () => jsonRes(409, { code: '23505', message: 'duplicate key' }) });
    const r = await run(SUBSCRIBE(), f);
    assert.equal(r.status, 503);
    assert.deepEqual(r.body, FAIL);
    assert.match(r.logs.join('\n'), /HTTP 409/);
    assertCleanLogs(r.logs, 'subscribe 409');
  });

  test(`${label}：subscribe 的 rpc 失败（500、参数不合格 400、连不上、逾时、回的不是三种管道之一、空内容）→ 503`, async () => {
    const bad = [
      () => jsonRes(500, {}),
      () => jsonRes(400, { code: 'P0001', message: '参数不合格' }),
      () => { throw new TypeError('net'); },
      () => Promise.reject(new DOMException('signal timed out', 'TimeoutError')),
      () => jsonRes(200, 'sms'),
      () => jsonRes(200, null),
      () => jsonRes(200, { channel: 'both' }),
      empty(200),
    ];
    for (const subscribe of bad) {
      const f = routes({ subscribe });
      const r = await run(SUBSCRIBE(), f);
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, FAIL);
      assert.ok(r.logs.length > 0, '要有日志');
      assertCleanLogs(r.logs, 'subscribe 失败');
    }
  });

  // ---------- unsubscribe ----------

  test(`${label}：unsubscribe → rpc body 逐字 { p_endpoint }（照网址删，不带 p_user）→ 200 { ok: true }（有没有删到都一样）`, async () => {
    for (const had of [true, false]) {
      const f = routes({ unsubscribe: () => jsonRes(200, had) });
      const r = await run({ action: 'unsubscribe', endpoint: EP }, f);
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { ok: true });
      assert.deepEqual(f.names(), ['user', 'push_unsubscribe']);
      assert.deepEqual(bodyOf(f, 'svc_push_unsubscribe'), { p_endpoint: EP });
    }
  });

  test(`${label}：unsubscribe 没有 endpoint、不是字串、空字串、超过 1024 字 → 400；rpc 失败或回的不是 boolean → 503`, async () => {
    for (const b of [{ action: 'unsubscribe' }, { action: 'unsubscribe', endpoint: null }, { action: 'unsubscribe', endpoint: 1 },
      { action: 'unsubscribe', endpoint: '' }, { action: 'unsubscribe', endpoint: 'h'.repeat(1025) }]) {
      const f = routes();
      const r = await run(b, f);
      assert.equal(r.status, 400, JSON.stringify(b).slice(0, 50));
      assert.equal(f.calls.length, 0);
    }
    for (const unsubscribe of [() => jsonRes(500, {}), () => { throw new TypeError('net'); }, () => jsonRes(200, 'yes'), () => jsonRes(200, null)]) {
      const r = await run({ action: 'unsubscribe', endpoint: EP }, routes({ unsubscribe }));
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, FAIL);
      assertCleanLogs(r.logs, 'unsubscribe 失败');
    }
  });

  // ---------- set-channel ----------

  test(`${label}：set-channel 三种管道 → rpc body 逐字（p_user、p_topic、p_channel）→ 200 { ok: true }`, async () => {
    for (const channel of ['telegram', 'app', 'both']) {
      const f = routes();
      const r = await run({ action: 'set-channel', topic: 'card_remind', channel }, f);
      assert.equal(r.status, 200, channel);
      assert.deepEqual(r.body, { ok: true });
      assert.deepEqual(f.names(), ['user', 'notify_pref_set']);
      assert.deepEqual(bodyOf(f, 'svc_notify_pref_set'), { p_user: UID, p_topic: 'card_remind', p_channel: channel });
    }
    // PostgREST 回 void 的两种样子（204 空内容、200 "null"）都算成功
    assert.equal((await run({ action: 'set-channel', topic: 'card_remind', channel: 'app' }, routes({ pref: () => jsonRes(200, null) }))).status, 200);
  });

  test(`${label}：set-channel 的 topic、channel 不对 → 400，不叫任何服务器；rpc 失败 → 503`, async () => {
    const bad = [
      { channel: 'app' }, { topic: 'other', channel: 'app' }, { topic: 'CARD_REMIND', channel: 'app' }, { topic: null, channel: 'app' },
      { topic: 'card_remind' }, { topic: 'card_remind', channel: 'sms' }, { topic: 'card_remind', channel: 'Telegram' },
      { topic: 'card_remind', channel: null }, { topic: 'card_remind', channel: ['app'] }, { topic: 'card_remind', channel: 'app ' },
    ];
    for (const b of bad) {
      const f = routes();
      const r = await run({ action: 'set-channel', ...b }, f);
      assert.equal(r.status, 400, JSON.stringify(b));
      assert.deepEqual(r.body, BAD);
      assert.equal(f.calls.length, 0);
    }
    for (const pref of [() => jsonRes(500, {}), () => jsonRes(400, { code: 'P0001' }), () => { throw new TypeError('net'); }]) {
      const r = await run({ action: 'set-channel', topic: 'card_remind', channel: 'app' }, routes({ pref }));
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, FAIL);
      assertCleanLogs(r.logs, 'set-channel 失败');
    }
  });

  // ---------- test ----------

  test(`${label}：test 推送 201 → 顺序 查身份→限次→取订阅→推送→写结果；rpc body 逐字；推送 header、JWT、内容逐字；回 200 { ok: true }`, async () => {
    const f = routes();
    const r = await run({ action: 'test', endpoint: EP }, f);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true });
    assert.deepEqual(f.names(), ['user', 'push_test_take', 'push_sub_get', 'push', 'push_results']);
    assert.deepEqual(bodyOf(f, 'svc_push_test_take'), { p_user: UID });
    assert.deepEqual(bodyOf(f, 'svc_push_sub_get'), { p_user: UID, p_endpoint: EP });
    assert.deepEqual(bodyOf(f, 'svc_push_results'), { p_results: [{ id: SUB_ID, r: 'ok' }] });
    // 推送请求
    const [c] = f.callsTo(EP);
    assert.equal(c.init.method, 'POST');
    assert.equal(c.init.redirect, 'manual');
    const h = [...new Headers(c.init.headers).entries()].filter(([k]) => k !== 'authorization');
    assert.deepEqual(h.sort(), [
      ['content-encoding', 'aes128gcm'],
      ['content-type', 'application/octet-stream'],
      ['ttl', '600'],
      ['urgency', 'high'],
    ]);
    const a = authOf(c);
    assert.equal(a.k, V.pub);
    assert.equal(a.head, '{"typ":"JWT","alg":"ES256"}');
    // nowSec 取整：deps.now 带 999 毫秒，exp＝NOW_SEC＋43200
    assert.deepEqual(a.claims, { aud: 'https://web.push.apple.com', exp: NOW_SEC + 43200, sub: 'https://jizhang.adteoh.com' });
    assert.equal(es256Ok(V, a.data, a.sig), true);
    assert.ok(c.body instanceof Uint8Array, 'body 要是 Uint8Array');
    const T = mod.PS_TEXT;
    assert.equal(wpDecrypt(c.body), JSON.stringify({
      web_push: 8030,
      notification: { title: T.testTitle, body: T.testBody, navigate: 'https://jizhang.adteoh.com/?tab=cards', lang: 'zh-CN', tag: 'push-test' },
    }));
    assertCleanLogs(r.logs, 'test 成功', [a.jwt, a.data]);
  });

  test(`${label}：test 推送 410／404 → 结果 gone、回 410 { code: 'gone' }；500／413／429／302 → 结果 fail、回 502 { code: 'push' }；日志有状态码`, async () => {
    for (const [st, want, r0, body] of [
      [410, 410, 'gone', { code: 'gone' }], [404, 410, 'gone', { code: 'gone' }],
      [500, 502, 'fail', { code: 'push' }], [413, 502, 'fail', { code: 'push' }],
      [429, 502, 'fail', { code: 'push' }], [302, 502, 'fail', { code: 'push' }],
      [200, 200, 'ok', { ok: true }],
    ]) {
      const f = routes({ push: empty(st) });
      const r = await run({ action: 'test', endpoint: EP }, f);
      assert.equal(r.status, want, String(st));
      assert.deepEqual(r.body, body, String(st));
      assert.deepEqual(bodyOf(f, 'svc_push_results'), { p_results: [{ id: SUB_ID, r: r0 }] }, String(st));
      if (r0 !== 'ok') {
        assert.ok(r.logs.length > 0, `${st}：要有日志`);
        assert.match(r.logs.join('\n'), new RegExp(`HTTP ${st}`), `${st}：日志看得到状态码`);
      }
      assertCleanLogs(r.logs, `test ${st}`, [authOf(f.callsTo(EP)[0]).jwt]);
    }
  });

  test(`${label}：test 推送连不上、逾时（假 fetch 丢 TimeoutError）→ 结果 fail、回 502`, async () => {
    for (const push of [() => { throw new TypeError('fetch failed'); }, () => Promise.reject(new DOMException('signal timed out', 'TimeoutError'))]) {
      const f = routes({ push });
      const r = await run({ action: 'test', endpoint: EP }, f);
      assert.equal(r.status, 502);
      assert.deepEqual(r.body, { code: 'push' });
      assert.deepEqual(f.names(), ['user', 'push_test_take', 'push_sub_get', 'push', 'push_results']);
      assert.deepEqual(bodyOf(f, 'svc_push_results'), { p_results: [{ id: SUB_ID, r: 'fail' }] });
      assert.ok(r.logs.length > 0);
      assertCleanLogs(r.logs, 'test 逾时');
    }
  });

  test(`${label}：test 被限次（take 回 false）→ 429 { error: PS_TEXT.limited }，不叫 sub_get、不推送、不写结果`, async () => {
    const f = routes({ take: () => jsonRes(200, false) });
    const r = await run({ action: 'test', endpoint: EP }, f);
    assert.equal(r.status, 429);
    assert.deepEqual(r.body, { error: mod.PS_TEXT.limited });
    assert.deepEqual(f.names(), ['user', 'push_test_take']);
  });

  test(`${label}：test 这台不是这个人的订阅（sub_get 回 null）→ 404 { code: 'none' }，不推送、不写结果`, async () => {
    const f = routes({ get: () => jsonRes(200, null) });
    const r = await run({ action: 'test', endpoint: EP }, f);
    assert.equal(r.status, 404);
    assert.deepEqual(r.body, { code: 'none' });
    assert.deepEqual(f.names(), ['user', 'push_test_take', 'push_sub_get']);
  });

  test(`${label}：test 没有推送金钥（没设 VAPID_PRIVATE_KEY、私钥跟公钥不配、公钥空字串、没给 pushPublic 用预设）→ 503，不扣次数、不推送`, async () => {
    const cases = [
      ['没设私钥', { env: envOf({ ...ENV_OBJ, VAPID_PRIVATE_KEY: undefined }) }],
      ['私钥空字串', { env: envOf({ ...ENV_OBJ, VAPID_PRIVATE_KEY: '' }) }],
      ['私钥跟公钥不配', { env: envOf({ ...ENV_OBJ, VAPID_PRIVATE_KEY: V2.d }) }],
      ['公钥空字串', { pushPublic: '' }],
      // 预设 PUSH_VAPID_PUBLIC：金钥那一步之前是空字串；填了之后也跟测试私钥不配 → 一样 503
      ['没给 pushPublic', { pushPublic: OMIT }],
    ];
    for (const [what, over] of cases) {
      const f = routes();
      const r = await run({ action: 'test', endpoint: EP }, f, { over });
      assert.equal(r.status, 503, what);
      assert.deepEqual(r.body, FAIL, what);
      assert.deepEqual(f.names(), ['user'], what + '：不叫限次（不扣次数）、不推送');
      assert.ok(r.logs.length > 0, what + '：要有日志');
      assertCleanLogs(r.logs, what);
    }
    // 对照：同一组金钥配对时照送
    const f = routes();
    assert.equal((await run({ action: 'test', endpoint: EP }, f)).status, 200);
  });

  test(`${label}：test 的限次、取订阅失败（500、连不上、逾时、格式不对）→ 503，后面的步骤都不做`, async () => {
    const boom = [() => jsonRes(500, {}), () => { throw new TypeError('net'); }, () => Promise.reject(new DOMException('signal timed out', 'TimeoutError'))];
    for (const take of [...boom, () => jsonRes(200, 'true'), () => jsonRes(200, null), empty(200)]) {
      const f = routes({ take });
      const r = await run({ action: 'test', endpoint: EP }, f);
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, FAIL);
      assert.deepEqual(f.names(), ['user', 'push_test_take']);
      assertCleanLogs(r.logs, 'test 限次失败');
    }
    const badRows = [{ ...SUB_ROW, id: 'not-a-uuid' }, { ...SUB_ROW, endpoint: 5 }, { ...SUB_ROW, p256dh: null }, { id: SUB_ID }, [SUB_ROW], 'x'];
    for (const get of [...boom, ...badRows.map((row) => () => jsonRes(200, row)), empty(200)]) {
      const f = routes({ get });
      const r = await run({ action: 'test', endpoint: EP }, f);
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, FAIL);
      assert.deepEqual(f.names(), ['user', 'push_test_take', 'push_sub_get']);
      assertCleanLogs(r.logs, 'test 取订阅失败');
    }
  });

  test(`${label}：test 写结果失败（500、连不上）→ 只记日志，回应照推送结果（201 → 200、410 → 410）`, async () => {
    for (const [st, want] of [[201, 200], [410, 410]]) {
      for (const results of [() => jsonRes(500, {}), () => { throw new TypeError('net'); }]) {
        const f = routes({ push: empty(st), results });
        const r = await run({ action: 'test', endpoint: EP }, f);
        assert.equal(r.status, want, String(st));
        assert.match(r.logs.join('\n'), /svc_push_results/);
        assertCleanLogs(r.logs, 'test 写结果失败');
      }
    }
  });

  test(`${label}：test 的 endpoint 没有、不是字串、空字串、超过 1024 字 → 400，不叫任何服务器`, async () => {
    for (const b of [{ action: 'test' }, { action: 'test', endpoint: null }, { action: 'test', endpoint: 9 }, { action: 'test', endpoint: '' },
      { action: 'test', endpoint: 'h'.repeat(1025) }]) {
      const f = routes();
      const r = await run(b, f);
      assert.equal(r.status, 400, JSON.stringify(b).slice(0, 50));
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：test 同一个 jwts Map 连送两次 → 第二次不重签（Authorization 一样）；Map 照来源存`, async () => {
    const jwts = new Map();
    const f = routes();
    assert.equal((await run({ action: 'test', endpoint: EP }, f, { over: { jwts } })).status, 200);
    assert.equal((await run({ action: 'test', endpoint: EP }, f, { over: { jwts } })).status, 200);
    const [a1, a2] = f.callsTo(EP).map(authOf);
    assert.equal(a2.raw, a1.raw);
    assert.deepEqual([...jwts.keys()], ['https://web.push.apple.com']);
    assert.equal(jwts.get('https://web.push.apple.com').exp, NOW_SEC + 43200);
  });

  // ---------- test：选哪边测哪边（v4.9） ----------
  const TG = (endpoint = null, o = {}) => ({ action: 'test', endpoint, telegram: true, ...o });

  test(`${label}：test 只要 Telegram → 查身份→限次→查编号→送；一则跟推送同样的两句；不看推送金钥、不取订阅；回 200 { app: null, tg: 'ok' }`, async () => {
    for (const body of [TG(), { action: 'test', telegram: true }]) {
      const f = routes();
      const asked = [];
      const env = (k) => { asked.push(k); return ENV(k); };
      const r = await run(body, f, { over: { env } });
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { app: null, tg: 'ok' });
      assert.deepEqual(f.names(), ['user', 'push_test_take', 'tg_chat', 'telegram']);
      assert.deepEqual(bodyOf(f, 'svc_push_test_take'), { p_user: UID });
      assert.deepEqual(bodyOf(f, 'svc_tg_chat'), { p_user: UID });
      assert.deepEqual(f.calls.at(-1).body, { chat_id: CHAT, text: '通知开好了 ✓\n卡包到期会在这里提醒你。' });
      assert.equal(asked.includes('VAPID_PRIVATE_KEY'), false);
      assert.ok(!JSON.stringify(f.calls.at(-1).init.headers).includes(TOKEN));
      assert.deepEqual(r.logs, []);
    }
    const f = routes(); // 正式环境还没有推送金钥也测得到 Telegram
    assert.deepEqual((await run(TG(), f, { over: { pushPublic: '' } })).body, { app: null, tg: 'ok' });
  });

  test(`${label}：test 两边都要 → 限次只扣一次；两边同时送（一边等着另一边也已经开始）；回 200 { app: 'ok', tg: 'ok' }`, async () => {
    const began = {};
    const both = ['push', 'tg'].map((k) => new Promise((res) => { began[k] = res; }));
    const wait = (k, reply) => async () => {
      began[k]();
      let timer;
      const late = new Promise((_, no) => { timer = setTimeout(() => no(new TypeError('另一边没有同时开始')), 500); });
      try { await Promise.race([Promise.all(both), late]); } finally { clearTimeout(timer); }
      return reply();
    };
    const f = routes({ push: wait('push', empty(201)), tg: wait('tg', () => jsonRes(200, { ok: true, result: {} })) });
    const r = await run(TG(EP), f);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { app: 'ok', tg: 'ok' });
    assert.deepEqual(f.names().slice(0, 2), ['user', 'push_test_take']);
    assert.deepEqual(f.names().slice(2).sort(), ['push', 'push_results', 'push_sub_get', 'telegram', 'tg_chat']);
    assert.deepEqual(bodyOf(f, 'svc_push_results'), { p_results: [{ id: SUB_ID, r: 'ok' }] });
    assertCleanLogs(r.logs, '两边都送');
  });

  test(`${label}：test 两边都要、一边失败 → 另一边照送，各自说自己的结果；日志没有 Telegram 编号、bot token`, async () => {
    const boom = () => { throw new TypeError('net'); };
    const slow = () => Promise.reject(new DOMException('signal timed out', 'TimeoutError'));
    const noKey = { over: { pushPublic: '' } };
    const app = [ // [说明, 路由, 结果, 选项, 有没有写推送结果]
      ['不是这个人的订阅', { get: () => jsonRes(200, null) }, 'none', {}, 0], ['失效', { push: empty(410) }, 'gone', {}, 1],
      ['推送 500', { push: empty(500) }, 'push', {}, 1], ['推送连不上', { push: boom }, 'push', {}, 1],
      ['取订阅 500', { get: () => jsonRes(500, {}) }, 'push', {}, 0], ['取订阅格式不对', { get: () => jsonRes(200, 'x') }, 'push', {}, 0],
      ['没有推送金钥', {}, 'push', noKey, 0],
    ];
    for (const [what, o, want, opts, wrote] of app) {
      const f = routes(o);
      const r = await run(TG(EP), f, opts);
      assert.equal(r.status, 200, what);
      assert.deepEqual(r.body, { app: want, tg: 'ok' }, what);
      assert.deepEqual([f.callsTo('sendMessage').length, f.callsTo('svc_push_results').length, f.callsTo('svc_push_test_take').length], [1, wrote, 1], what);
      if (want !== 'none') assert.ok(r.logs.length > 0, `${what}：要有日志`);
      assertCleanLogs(r.logs, what);
    }
    const tg = [ // [说明, 路由, 结果, 有没有送, 日志看得到]
      ['没连 Telegram', { chat: () => jsonRes(200, null) }, 'none', 0, null],
      ['查编号 500', { chat: () => jsonRes(500, {}) }, 'fail', 0, /svc_tg_chat.*500/], ['查编号连不上', { chat: boom }, 'fail', 0, /svc_tg_chat/],
      ...['7000000123', -5, 0, 1.5, {}, 2 ** 60].map((v) => [`编号不对 ${typeof v}`, { chat: () => jsonRes(200, v) }, 'fail', 0, /svc_tg_chat.*格式不对/]),
      ['封锁了 bot', { tg: () => jsonRes(403, { ok: false, description: `blocked ${CHAT}` }) }, 'fail', 1, /HTTP 403/],
      ['回 200 可是说不成功', { tg: () => jsonRes(200, { ok: false }) }, 'fail', 1, /HTTP 200/],
      ['Telegram 逾时', { tg: slow }, 'fail', 1, /HTTP 0/],
    ];
    for (const [what, o, want, sent, log] of tg) {
      const f = routes(o);
      const r = await run(TG(EP), f);
      assert.equal(r.status, 200, what);
      assert.deepEqual(r.body, { app: 'ok', tg: want }, what);
      assert.deepEqual([f.callsTo('sendMessage').length, f.callsTo(EP).length], [sent, 1], what);
      if (log) assert.match(r.logs.join('\n'), log, what);
      else assert.deepEqual(r.logs, [], what);
      assertCleanLogs(r.logs, what);
    }
    const noBot = { over: { env: envOf({ ...ENV_OBJ, TELEGRAM_BOT_TOKEN: undefined }) } };
    assert.deepEqual((await run(TG(EP), routes(), noBot)).body, { app: 'ok', tg: 'fail' });
    assert.deepEqual((await run(TG(EP), routes({ get: () => jsonRes(500, {}), chat: boom }))).body, { app: 'push', tg: 'fail' });
  });

  test(`${label}：test 要 Telegram 时限次照旧：满了 → 429 同一句、哪一边都不送；限次出错 → 503`, async () => {
    for (const b of [TG(), TG(EP)]) {
      let f = routes({ take: () => jsonRes(200, false) });
      let r = await run(b, f);
      assert.deepEqual([r.status, r.body, f.names()], [429, { error: mod.PS_TEXT.limited }, ['user', 'push_test_take']]);
      f = routes({ take: () => jsonRes(500, {}) });
      r = await run(b, f);
      assert.deepEqual([r.status, r.body, f.names()], [503, FAIL, ['user', 'push_test_take']]);
    }
  });

  test(`${label}：test 的 telegram 只收 true／false；两边都没要、网址不对 → 400，不叫任何服务器；telegram: false 跟没写一样（v4.8 那种回应）`, async () => {
    for (const b of [TG(null, { telegram: false }), TG(null, { telegram: undefined }), TG(EP, { telegram: 'true' }), TG(EP, { telegram: 1 }), TG(EP, { telegram: null }), TG(''), TG(9), TG('h'.repeat(1025))]) {
      const f = routes();
      const r = await run(b, f);
      assert.deepEqual([r.status, r.body, f.calls.length], [400, BAD, 0], JSON.stringify(b).slice(0, 60));
    }
    for (const [o, status, body] of [[{}, 200, { ok: true }], [{ get: () => jsonRes(200, null) }, 404, { code: 'none' }], [{ push: empty(410) }, 410, { code: 'gone' }],
      [{ push: empty(500) }, 502, { code: 'push' }], [{ get: () => jsonRes(500, {}) }, 503, FAIL]]) {
      const f = routes(o);
      const r = await run(TG(EP, { telegram: false }), f);
      assert.deepEqual([r.status, r.body, f.callsTo('sendMessage').length, f.callsTo('svc_tg_chat').length], [status, body, 0, 0]);
    }
  });

  // ---------- 意外错误 ----------

  // ---------- 付款通知（v5.1）：同一个函数，多认 topic: 'auto'。没带 topic 的上面全部不变 ----------

  test(`${label}：topic auto 的 status → 这台、几台、有没有 Telegram 照旧问；只有选哪里用付款通知的；订阅的金钥不外流`, async () => {
    for (const [endpoint, channel] of [[EP, 'app'], [undefined, 'telegram'], [EP, 'both']]) {
      const f = routes({ status: () => jsonRes(200, { ...ST, channel: null }), autoPush: () => jsonRes(200, { channel, subs: [SUB_ROW] }) });
      const r = await run({ action: 'status', topic: 'auto', endpoint }, f);
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { channel, tg: true, device: 'mine', subs: 2, topic: 'auto' }, '写明是付款通知的：App 才分得出旧函数');
      assert.deepEqual(f.names(), ['user', 'push_status', 'auto_push']);
      assert.deepEqual(bodyOf(f, 'svc_push_status'), { p_user: UID, p_topic: 'card_remind', p_endpoint: endpoint ?? null });
      assert.deepEqual(bodyOf(f, 'svc_auto_push'), { p_user: UID });
    }
  });

  test(`${label}：topic auto 的 status 两个同时问（App 等不会变久）；哪一个失败、回的不对都是 503`, async () => {
    let seen = 0;
    let open;
    const both = new Promise((resolve) => { open = resolve; });
    const meet = (o) => async () => { seen += 1; if (seen === 2) open(); const t = setTimeout(open, 200); await both; clearTimeout(t); return jsonRes(seen === 2 ? 200 : 500, o); };
    const f = routes({ status: meet(ST), autoPush: meet({ channel: 'app', subs: [] }) });
    assert.equal((await run({ action: 'status', topic: 'auto' }, f)).status, 200);
    const bad = [() => jsonRes(500, {}), () => { throw new TypeError('net'); }, empty(200), () => jsonRes(200, null), () => jsonRes(200, 'app'),
      () => jsonRes(200, { subs: [] }), () => jsonRes(200, { channel: null, subs: [] }), () => jsonRes(200, { channel: 'sms', subs: [] })];
    for (const [i, autoPush] of bad.entries()) {
      const r = await run({ action: 'status', topic: 'auto', endpoint: EP }, routes({ autoPush }));
      assert.equal(r.status, 503, String(i));
      assert.deepEqual(r.body, FAIL);
      assert.match(r.logs.join('\n'), /status/);
      assertCleanLogs(r.logs, 'auto status');
    }
    assert.equal((await run({ action: 'status', topic: 'auto' }, routes({ status: () => jsonRes(200, { ...ST, device: 'x' }) }))).status, 503);
  });

  test(`${label}：topic auto 的 subscribe → 只叫付款通知那个函数（四个键）；检查照旧；失败、回的不对 → 503`, async () => {
    for (const ch of ['both', 'app', 'telegram']) {
      const f = routes({ autoSubscribe: () => jsonRes(200, ch) });
      const r = await run(SUBSCRIBE({ topic: 'auto' }), f);
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { ok: true, channel: ch });
      assert.deepEqual(f.names(), ['user', 'auto_push_subscribe']);
      assert.deepEqual(bodyOf(f, 'svc_auto_push_subscribe'), { p_user: UID, p_endpoint: EP, p_p256dh: P256, p_auth: AUTH });
    }
    const f = routes();
    assert.equal((await run(SUBSCRIBE({ topic: 'auto', endpoint: 'https://evil.com/QFAKE' }), f)).status, 400);
    assert.deepEqual(f.names(), ['user']);
    for (const autoSubscribe of [() => jsonRes(500, {}), () => jsonRes(409, {}), () => jsonRes(200, null), () => jsonRes(200, 'sms'), empty(200)]) {
      const r = await run(SUBSCRIBE({ topic: 'auto' }), routes({ autoSubscribe }));
      assert.ok(!r.logs.join('\n').includes('svc_push_subscribe'), '日志写的是真的叫的那个');
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, FAIL);
      assertCleanLogs(r.logs, 'auto subscribe');
    }
  });

  test(`${label}：topic auto 的 set-channel → 只存付款通知的，不碰卡包提醒的；channel 不对 → 400；失败 → 503`, async () => {
    for (const channel of ['telegram', 'app', 'both']) {
      const f = routes();
      const r = await run({ action: 'set-channel', topic: 'auto', channel }, f);
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { ok: true });
      assert.deepEqual(f.names(), ['user', 'auto_push_set']);
      assert.deepEqual(bodyOf(f, 'svc_auto_push_set'), { p_user: UID, p_channel: channel });
    }
    for (const channel of [undefined, null, 'sms', ['app']]) {
      const f = routes();
      assert.equal((await run({ action: 'set-channel', topic: 'auto', channel }, f)).status, 400);
      assert.equal(f.calls.length, 0);
    }
    const r = await run({ action: 'set-channel', topic: 'auto', channel: 'app' }, routes({ autoSet: () => jsonRes(500, {}) }));
    assert.equal(r.status, 503);
    assertCleanLogs(r.logs, 'auto set-channel');
  });

  test(`${label}：topic auto 的 test → 第二句说的是付款、点了开首页；Telegram 收到一样的两句；次数、回应照旧`, async () => {
    const f = routes();
    const r = await run({ action: 'test', topic: 'auto', endpoint: EP, telegram: true }, f);
    assert.deepEqual([r.status, r.body], [200, { app: 'ok', tg: 'ok' }]);
    const n = JSON.parse(wpDecrypt(f.callsTo(EP)[0].body)).notification;
    assert.deepEqual([n.title, n.body, n.navigate], ['通知开好了 ✓', '付了款会在这里告诉你。', 'https://jizhang.adteoh.com/']);
    assert.equal(f.callsTo('/sendMessage')[0].body.text, '通知开好了 ✓\n付了款会在这里告诉你。');
    assert.equal(f.callsTo('svc_push_test_take').length, 1);
    const g = await run({ action: 'test', topic: 'auto', endpoint: EP }, routes());
    assert.deepEqual([g.status, g.body], [200, { ok: true }]);
  });

  test(`${label}：topic 写 card_remind 跟没写逐个请求一样；写别的 → 400、一个服务器都不叫`, async () => {
    for (const b of [{ action: 'status', endpoint: EP }, SUBSCRIBE(), { action: 'unsubscribe', endpoint: EP }, { action: 'test', endpoint: EP }, { action: 'test', endpoint: null, telegram: true }]) {
      const [f, g] = [routes(), routes()];
      const [x, y] = [await run(b, f), await run({ ...b, topic: 'card_remind' }, g)];
      assert.deepEqual([x.status, x.text, f.names()], [y.status, y.text, g.names()], b.action);
      for (const topic of [null, '', 'AUTO', 'other', 1, ['auto'], {}]) {
        const h = routes();
        const r = await run({ ...b, topic }, h);
        assert.equal(r.status, 400, `${b.action} ${JSON.stringify(topic)}`);
        assert.deepEqual(r.body, BAD);
        assert.equal(h.calls.length, 0);
      }
    }
    const f = routes();
    assert.equal((await run({ action: 'unsubscribe', topic: 'auto', endpoint: EP }, f)).status, 200, '关掉这台手机：两页同一件事');
    assert.deepEqual(f.names(), ['user', 'push_unsubscribe']);
  });

  test(`${label}：意外错误（注入的 now 丢错，test 推送前会叫到）→ 500 暂时无法连接、带 CORS 与 no-store，日志只有一行意外错误`, async () => {
    const f = routes();
    const r = await run({ action: 'test', endpoint: EP }, f, { over: { now: () => { throw new Error('x-fake-boom ' + EP); } } });
    assert.equal(r.status, 500);
    assert.deepEqual(r.body, FAIL);
    assert.equal(r.res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
    assert.equal(r.res.headers.get('Cache-Control'), 'no-store');
    // 推送前就丢了：查身份、限次、取订阅之后，没有推送、没有写结果
    assert.deepEqual(f.names(), ['user', 'push_test_take', 'push_sub_get']);
    assert.deepEqual(r.logs, ['[push-sub] 意外错误: 失败']);
    assertCleanLogs(r.logs, '意外错误', ['x-fake-boom']);
  });

  // ---------- 逾时 ----------

  test(`${label}：逾时（毫秒）：查身份 3000、rpc 4000、推送 5000（test＝3＋4＋4＋5＋4＝20 秒 < App 25 秒；其他＝7 秒 < 15 秒）`, async () => {
    const cases = [
      [{ action: 'status', endpoint: EP }, [3000, 4000]],
      [SUBSCRIBE(), [3000, 4000]],
      [{ action: 'unsubscribe', endpoint: EP }, [3000, 4000]],
      [{ action: 'set-channel', topic: 'card_remind', channel: 'both' }, [3000, 4000]],
      [{ action: 'test', endpoint: EP }, [3000, 4000, 4000, 5000, 4000]],
      [TG(), [3000, 4000, 4000, 5000]],   // 查身份 3＋限次 4＋查编号 4＋送 5＝16 秒；两边都要时跟推送那条同时走，最久还是 20 秒
    ];
    for (const [b, want] of cases) {
      const f = routes();
      let r;
      const seen = await withTimeouts(async () => { r = await run(b, f); });
      assert.ok(r.status === 200, b.action);
      assert.deepEqual(seen, want, b.action);
      assert.equal(seen.length, f.calls.length, b.action + '：每个请求都有时限');
      for (const c of f.calls) assert.ok(c.init.signal instanceof AbortSignal, c.url.slice(0, 30));
    }
  });

  // ---------- 日志 ----------

  test(`${label}：日志走过各种失败路径：看得到步骤与状态码，不含订阅网址、金钥、token、邮箱、user id、订阅 id、JWT`, async () => {
    const all = [];
    const jwtsSeen = [];
    const paths = [
      [{ action: 'status', endpoint: EP }, routes({ status: () => jsonRes(500, {}) })],
      [SUBSCRIBE(), routes({ subscribe: () => jsonRes(503, {}) })],
      [{ action: 'unsubscribe', endpoint: EP }, routes({ unsubscribe: () => jsonRes(500, {}) })],
      [{ action: 'set-channel', topic: 'card_remind', channel: 'app' }, routes({ pref: () => jsonRes(500, {}) })],
      [{ action: 'test', endpoint: EP }, routes({ take: () => jsonRes(500, {}) })],
      [{ action: 'test', endpoint: EP }, routes({ get: () => jsonRes(500, {}) })],
      [{ action: 'test', endpoint: EP }, routes({ push: empty(500) })],
      [{ action: 'test', endpoint: EP }, routes({ push: empty(410), results: () => jsonRes(500, {}) })],
      [{ action: 'test', endpoint: EP }, routes({ push: () => { throw new TypeError('fetch failed'); } })],
    ];
    for (const [b, f] of paths) {
      const r = await run(b, f);
      assert.notEqual(r.status, 200, b.action);
      assert.ok(r.logs.length > 0, `${b.action}：要有日志`);
      all.push(...r.logs);
      for (const c of f.callsTo(EP)) jwtsSeen.push(authOf(c).jwt);
    }
    // 没设金钥那条
    const r = await run({ action: 'test', endpoint: EP }, routes(), { over: { pushPublic: '' } });
    all.push(...r.logs);
    assert.ok(jwtsSeen.length >= 3, '有走到推送的路');
    const text = all.join('\n');
    for (const want of ['HTTP 500', 'HTTP 503', 'HTTP 410', 'svc_push_status', 'svc_push_subscribe', 'svc_push_unsubscribe', 'svc_notify_pref_set',
      'svc_push_test_take', 'svc_push_sub_get', 'svc_push_results']) {
      assert.ok(text.includes(want), '日志应该看得到 ' + want);
    }
    for (const l of all) assert.match(l, /^\[push-sub\] /, '日志一律 [push-sub] 开头');
    assertCleanLogs(all, '全部失败路径', jwtsSeen);
  });
}
