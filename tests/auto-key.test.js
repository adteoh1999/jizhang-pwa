// Task 5：auto-key（要用户 token：status／create／reset／pause／resume／revoke／ai-consent）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadBoth, fakeFetch, jsonRes, hang, envOf } from './helpers/edge-fn.js';
import { autoKeyOk, autoKeyNew } from '../supabase/functions/_shared/auto-util.ts';

// 全是假的测试资料
const ORIGIN = 'https://jizhang.adteoh.com';
const BASE = 'https://p.supabase.co';
const KEY = 'sb_secret_test';
const ENV_OBJ = { SUPABASE_URL: BASE, SUPABASE_SECRET_KEYS: `{"default":"${KEY}"}` };
const ENV = envOf(ENV_OBJ);
const UID = '33333333-3333-4333-8333-333333333333';
const EMAIL = 'fakeowner@example.invalid';
const TOKEN = 'eyJ.user-access-token.sig';
const FAIL = { error: '暂时无法连接，请稍后再试' };
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const req = (body, { origin = ORIGIN, method = 'POST', token = TOKEN } = {}) => new Request(`${BASE}/functions/v1/auto-key`, {
  method,
  headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
});

// 一个「有钥匙、测过、收过通知」的状态（SQL svc_auto_key_status 的形状）
const ST_ON = {
  paused: null, tg: true,
  tested_at: '2026-12-01T10:00:00+00:00', seen_at: '2026-12-01T11:00:00+00:00', recorded_at: '2026-12-01T11:00:01+00:00',
  ai_ok: { tng: true },
  today: { received: 3, recorded: 2, asked: 1, dropped: 0, unsupported: 0, unnotified: 0 },
};

function routes({
  user = () => jsonRes(200, { id: UID, email: 'FakeOwner@Example.invalid', app_metadata: { kind: 'email' } }),
  owner = () => jsonRes(200, true),
  set = () => jsonRes(200, 'created'),
  pause = () => jsonRes(200, true),
  revoke = () => jsonRes(200, true),
  consent = () => jsonRes(200, true),
  status = () => jsonRes(200, ST_ON),
} = {}) {
  return fakeFetch([
    ['/auth/v1/user', user],
    ['/rpc/svc_is_owner', owner],
    ['/rpc/svc_auto_key_set', set],
    ['/rpc/svc_auto_key_pause', pause],
    ['/rpc/svc_auto_key_revoke', revoke],
    ['/rpc/svc_auto_ai_consent', consent],
    ['/rpc/svc_auto_key_status', status],
  ]);
}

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

// 日志不能有：token、secret key、邮箱（含大小写原样）、user id、密钥、密钥 hash
function assertCleanLogs(logs, what, extra = []) {
  const all = logs.join('\n');
  for (const s of [TOKEN, KEY, EMAIL, 'FakeOwner@', 'fakeowner', UID, ...extra]) {
    assert.ok(!all.includes(s), `${what}：日志不能含 ${String(s).slice(0, 12)}…`);
  }
  assert.ok(!/jza_/.test(all), `${what}：日志不能含密钥`);
  assert.ok(!/[0-9a-f]{64}/.test(all), `${what}：日志不能含 64 位 hex`);
}

// 读原始码的形状测试用
const SRC = readFileSync(new URL('../supabase/functions/auto-key/index.ts', import.meta.url), 'utf8');

test('原始码：顶层名字一律 ak／Ak／AK_ 开头（handleAutoKey 除外），免得打包后和 _shared 撞名', () => {
  const re = /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm;
  const names = [...SRC.matchAll(re)].map((m) => m[1]);
  assert.ok(names.length >= 5, '应该抓到几个顶层名字：' + names.join(','));
  assert.ok(names.includes('handleAutoKey'));
  const bad = names.filter((n) => n !== 'handleAutoKey' && !/^(ak|Ak|AK_)/.test(n));
  assert.deepEqual(bad, []);
});

test('原始码：试用期常数 AK_OWNER_ONLY = true', () => {
  assert.match(SRC, /^const AK_OWNER_ONLY = true;/m);
});

test('原始码：含 _shared 的每一行都是单行 import（打包规则）', () => {
  const lines = SRC.split('\n').filter((l) => l.includes('_shared'));
  assert.ok(lines.length >= 3, '至少 import http、user、auto-util');
  for (const l of lines) assert.match(l, /^import\s+\{[^}]*\}\s+from\s+'\.\.\/_shared\/[\w.-]+\.ts';$/, l);
});

for (const [label, mod] of await loadBoth('auto-key')) {
  const run = async (body, f, { env = ENV, rand, ...opts } = {}) => {
    const deps = { env, fetch: f };
    if (rand) deps.rand = rand;
    const { r: res, logs } = await quiet(() => mod.handleAutoKey(req(body, opts), deps));
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 没有内容 */ }
    return { res, status: res.status, body: json, text, logs };
  };
  const rpcCalls = (f) => f.callsTo('/rest/v1/');

  // ---------- 共通 ----------

  test(`${label}：OPTIONS → 204＋CORS＋no-store；GET → 405`, async () => {
    const o = await run(null, routes(), { method: 'OPTIONS' });
    assert.equal(o.status, 204);
    assert.equal(o.res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
    assert.equal(o.res.headers.get('Cache-Control'), 'no-store');
    const g = await run(null, routes(), { method: 'GET' });
    assert.equal(g.status, 405);
  });

  test(`${label}：没有 Bearer → 401，没叫任何服务器`, async () => {
    for (const action of ['status', 'create']) {
      const f = routes();
      const r = await run({ action }, f, { token: null });
      assert.equal(r.status, 401);
      assert.deepEqual(r.body, { error: '请重新登录后再试' });
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：body 坏掉、action 不认识 → 400，没叫任何服务器`, async () => {
    for (const b of ['not json', {}, { action: 'nuke' }, { action: 'Status' }, { action: 1 }, ['status'], null, 'null']) {
      const f = routes();
      const r = await run(b, f);
      assert.equal(r.status, 400, JSON.stringify(b));
      assert.deepEqual(r.body, { error: '看不懂这个请求' });
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：ai-consent 的 src 只接受 'tng'、on 一定要是 boolean，否则 400，没叫任何服务器`, async () => {
    const bad = [
      { src: 'applepay', on: true }, { src: 'TNG', on: true }, { src: ' tng', on: true }, { src: 5, on: true }, { on: true },
      { src: 'tng' }, { src: 'tng', on: 'true' }, { src: 'tng', on: 1 }, { src: 'tng', on: null },
    ];
    for (const b of bad) {
      const f = routes();
      const r = await run({ action: 'ai-consent', ...b }, f);
      assert.equal(r.status, 400, JSON.stringify(b));
      assert.deepEqual(r.body, { error: '看不懂这个请求' });
      assert.equal(f.calls.length, 0, JSON.stringify(b));
    }
  });

  test(`${label}：缺 SUPABASE_URL／secret key → 500，没叫任何服务器`, async () => {
    for (const env of [envOf({ ...ENV_OBJ, SUPABASE_URL: undefined }), envOf({ ...ENV_OBJ, SUPABASE_SECRET_KEYS: undefined })]) {
      const f = routes();
      const r = await run({ action: 'status' }, f, { env });
      assert.equal(r.status, 500);
      assert.deepEqual(r.body, FAIL);
      assert.equal(f.calls.length, 0);
    }
  });

  test(`${label}：token 无效、账号已不在 → 401；查身份失败 → 503；不是邮箱账号 → 403；都没叫 rpc`, async () => {
    const cases = [
      [() => jsonRes(401, {}), 401, { error: '请重新登录后再试' }],
      [() => jsonRes(403, { error_code: 'user_not_found' }), 401, { error: '请重新登录后再试' }],
      [() => jsonRes(500, {}), 503, FAIL],
      [() => { throw new TypeError('net'); }, 503, FAIL],
      [() => jsonRes(200, { id: UID, email: EMAIL, app_metadata: { kind: 'anon' } }), 403, { error: '没有权限' }],
      [() => jsonRes(200, { id: UID, email: EMAIL }), 403, { error: '没有权限' }],
    ];
    for (const action of ['status', 'create', 'reset', 'pause', 'resume', 'revoke']) {
      for (const [user, want, body] of cases) {
        const f = routes({ user });
        const r = await run({ action }, f);
        assert.equal(r.status, want, `${action} → ${want}`);
        assert.deepEqual(r.body, body);
        assert.equal(rpcCalls(f).length, 0);
        assertCleanLogs(r.logs, `查身份 ${action}`);
      }
    }
  });

  test(`${label}：查身份带用户 token；rpc 只用 secret key、不带用户 token`, async () => {
    for (const action of ['create', 'status', 'pause']) {
      const f = routes();
      await run({ action }, f);
      assert.equal(f.callsTo('/auth/v1/user')[0].init.headers.Authorization, `Bearer ${TOKEN}`);
      assert.ok(rpcCalls(f).length >= 1);
      for (const c of rpcCalls(f)) {
        assert.equal(c.init.headers.apikey, KEY, c.url);
        assert.ok(!JSON.stringify(c.init.headers).includes(TOKEN), c.url);
      }
    }
  });

  test(`${label}：每种回应都 no-store，允许的来源带 CORS`, async () => {
    const outs = [
      await run({ action: 'status' }, routes()),
      await run({ action: 'status' }, routes({ status: () => jsonRes(200, null) })),
      await run({ action: 'create' }, routes()),
      await run({ action: 'create' }, routes({ owner: () => jsonRes(200, false) })),
      await run({ action: 'create' }, routes({ set: () => jsonRes(200, 'exists') })),
      await run({ action: 'create' }, routes({ set: () => jsonRes(200, 'limited') })),
      await run({ action: 'pause' }, routes()),
      await run({ action: 'ai-consent', src: 'tng', on: true }, routes({ consent: () => jsonRes(200, false) })),
      await run({ action: 'ai-consent', src: 'applepay', on: true }, routes()),
      await run({ action: 'status' }, routes(), { token: null }),
      await run({ action: 'nuke' }, routes()),
      await run({ action: 'status' }, routes({ status: () => jsonRes(500, {}) })),
      await run(null, routes(), { method: 'GET' }),
    ];
    for (const o of outs) {
      assert.equal(o.res.headers.get('Cache-Control'), 'no-store', String(o.status));
      assert.equal(o.res.headers.get('Access-Control-Allow-Origin'), ORIGIN, String(o.status));
    }
  });

  // ---------- create／reset：试用期只准站主 ----------

  test(`${label}：不是站主 create／reset → 403 没有权限，没叫 svc_auto_key_set；用小写邮箱问 svc_is_owner`, async () => {
    for (const action of ['create', 'reset']) {
      const f = routes({ owner: () => jsonRes(200, false) });
      const r = await run({ action }, f);
      assert.equal(r.status, 403, action);
      assert.deepEqual(r.body, { error: '没有权限' });
      assert.equal(f.callsTo('/rpc/svc_auto_key_set').length, 0);
      assert.deepEqual(f.callsTo('/rpc/svc_is_owner').map((c) => c.body), [{ p_email: EMAIL }]);
      assert.ok(!r.text.includes('jza_'));
    }
  });

  test(`${label}：svc_is_owner 回传不是 true（null、'true'、1）→ 403；出错、超时、空内容 → 503；都没叫 svc_auto_key_set`, async () => {
    const cases = [
      [() => jsonRes(200, null), 403], [() => jsonRes(200, 'true'), 403], [() => jsonRes(200, 1), 403],
      [() => new Response('', { status: 200 }), 503],
      [() => jsonRes(500, { code: 'XX000' }), 503], [() => { throw new TypeError('net'); }, 503], [hang, 503],
    ];
    for (const [owner, want] of cases) {
      const f = routes({ owner });
      const r = await run({ action: 'create' }, f);
      assert.equal(r.status, want);
      assert.deepEqual(r.body, want === 403 ? { error: '没有权限' } : FAIL);
      assert.equal(f.callsTo('/rpc/svc_auto_key_set').length, 0);
      assertCleanLogs(r.logs, '查站主');
    }
  });

  test(`${label}：站主 create → 200 {key}；key 合格；送给 rpc 的是 key 的 sha256（64 位小写 hex、≠ key）、keep_samples true、mode create`, async () => {
    const f = routes();
    const r = await run({ action: 'create' }, f);
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body), ['key']);
    const key = r.body.key;
    assert.ok(autoKeyOk(key), key);
    const calls = f.callsTo('/rpc/svc_auto_key_set');
    assert.equal(calls.length, 1);
    const b = calls[0].body;
    assert.deepEqual(Object.keys(b).sort(), ['p_keep_samples', 'p_key_hash', 'p_mode', 'p_user']);
    assert.match(b.p_key_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(b.p_key_hash, key);
    assert.equal(b.p_key_hash, sha256(key));
    assert.equal(b.p_keep_samples, true);
    assert.equal(b.p_mode, 'create');
    assert.equal(b.p_user, UID);
    // 整个请求（含 rpc）从头到尾没把明文密钥送出去
    for (const c of f.calls) assert.ok(!JSON.stringify(c.body ?? '').includes(key), c.url);
    assert.ok(!r.text.includes(b.p_key_hash), '回应不能带 hash');
    assertCleanLogs(r.logs, 'create 成功', [key]);
  });

  test(`${label}：站主 reset → 200 {key}；mode reset、keep_samples true`, async () => {
    const f = routes({ set: () => jsonRes(200, 'replaced') });
    const r = await run({ action: 'reset' }, f);
    assert.equal(r.status, 200);
    assert.ok(autoKeyOk(r.body.key));
    const b = f.callsTo('/rpc/svc_auto_key_set')[0].body;
    assert.deepEqual(b, { p_user: UID, p_key_hash: sha256(r.body.key), p_keep_samples: true, p_mode: 'reset' });
  });

  test(`${label}：密钥用注入的 rand 产生（24 bytes）；没注入时每次都不一样`, async () => {
    const asked = [];
    const rand = (n) => { asked.push(n); return new Uint8Array(n).fill(7); };
    const r = await run({ action: 'create' }, routes(), { rand });
    assert.deepEqual(asked, [24]);
    assert.equal(r.body.key, autoKeyNew(() => new Uint8Array(24).fill(7)));
    const a = await run({ action: 'create' }, routes());
    const b = await run({ action: 'create' }, routes());
    assert.notEqual(a.body.key, b.body.key);
  });

  test(`${label}：create／reset 不先查再写：只叫 svc_is_owner、svc_auto_key_set 各一次，不叫 status`, async () => {
    for (const [action, out] of [['create', 'created'], ['reset', 'replaced']]) {
      const f = routes({ set: () => jsonRes(200, out) });
      await run({ action }, f);
      assert.deepEqual(rpcCalls(f).map((c) => c.url.replace(/^.*\/rpc\//, '')), ['svc_is_owner', 'svc_auto_key_set'], action);
    }
  });

  test(`${label}：svc_auto_key_set 结果码对应（exists／none → 409、limited → 429、对不上的 → 503），都不回 key`, async () => {
    const cases = [
      ['create', 'exists', 409, { code: 'exists' }],
      ['create', 'none', 409, { code: 'none' }],
      ['create', 'limited', 429, { error: '密钥产生太多次了，明天这个时候再试。' }],
      ['reset', 'none', 409, { code: 'none' }],
      ['reset', 'exists', 409, { code: 'exists' }],
      ['reset', 'limited', 429, { error: '密钥产生太多次了，明天这个时候再试。' }],
      ['create', 'replaced', 503, FAIL],
      ['reset', 'created', 503, FAIL],
      ['create', 'weird', 503, FAIL],
      ['create', 'toString', 503, FAIL],
      ['create', 'constructor', 503, FAIL],
      ['create', null, 503, FAIL],
      ['create', 5, 503, FAIL],
      ['create', { result: 'created' }, 503, FAIL],
    ];
    for (const [action, out, want, body] of cases) {
      const r = await run({ action }, routes({ set: () => jsonRes(200, out) }));
      assert.equal(r.status, want, `${action} ${JSON.stringify(out)}`);
      assert.deepEqual(r.body, body, `${action} ${JSON.stringify(out)}`);
      assert.ok(!r.text.includes('jza_'));
      assertCleanLogs(r.logs, `set ${out}`);
    }
  });

  test(`${label}：svc_auto_key_set 出错（HTTP 500、锁超时 55P03、连线错、超时、空内容）→ 503，不回 key，日志只有步骤＋状态码`, async () => {
    const cases = [
      () => jsonRes(500, { code: 'P0001', message: 'key_hash 不合格' }),
      () => jsonRes(500, { code: '55P03', message: 'lock' }),
      () => { throw new TypeError('net ' + EMAIL); },
      hang,
      () => new Response('', { status: 200 }),
    ];
    for (const [i, set] of cases.entries()) {
      const r = await run({ action: 'create' }, routes({ set }));
      assert.equal(r.status, 503, String(i));
      assert.deepEqual(r.body, FAIL);
      assertCleanLogs(r.logs, `set 出错 ${i}`);
      assert.ok(!r.logs.join('\n').includes('net '), '外来错误讯息不能进日志');
      assert.ok(!r.logs.join('\n').includes('不合格'), '服务器错误内容不能进日志');
    }
    const r = await run({ action: 'create' }, routes({ set: () => jsonRes(500, {}) }));
    assert.match(r.logs.join('\n'), /\[auto-key\].*HTTP 500/);
  });

  test(`${label}：非站主照样能 status／pause／resume／revoke／ai-consent（不问 svc_is_owner）`, async () => {
    const acts = [{ action: 'status' }, { action: 'pause' }, { action: 'resume' }, { action: 'revoke' }, { action: 'ai-consent', src: 'tng', on: false }];
    for (const b of acts) {
      const f = routes({ owner: () => jsonRes(200, false) });
      const r = await run(b, f);
      assert.equal(r.status, 200, b.action);
      assert.equal(f.callsTo('/rpc/svc_is_owner').length, 0, b.action);
    }
  });

  // ---------- pause／resume／revoke／ai-consent ----------

  test(`${label}：pause／resume → svc_auto_key_pause（p_pause true／false）→ 200 {ok:true}`, async () => {
    for (const [action, p] of [['pause', true], ['resume', false]]) {
      for (const out of [true, false]) {
        const f = routes({ pause: () => jsonRes(200, out) });
        const r = await run({ action }, f);
        assert.equal(r.status, 200, `${action} ${out}`);
        assert.deepEqual(r.body, { ok: true });
        assert.deepEqual(f.callsTo('/rpc/svc_auto_key_pause').map((c) => c.body), [{ p_user: UID, p_pause: p }]);
        assert.equal(rpcCalls(f).length, 1);
      }
    }
  });

  test(`${label}：revoke → svc_auto_key_revoke（只带 user）→ 200 {ok:true}`, async () => {
    for (const out of [true, false]) {
      const f = routes({ revoke: () => jsonRes(200, out) });
      const r = await run({ action: 'revoke' }, f);
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { ok: true });
      assert.deepEqual(f.callsTo('/rpc/svc_auto_key_revoke').map((c) => c.body), [{ p_user: UID }]);
      assert.equal(rpcCalls(f).length, 1);
    }
  });

  test(`${label}：ai-consent → svc_auto_ai_consent（user、'tng'、on）；true → 200 {ok:true}；false（没钥匙）→ 409 {code:'none'}`, async () => {
    for (const on of [true, false]) {
      const f = routes();
      const r = await run({ action: 'ai-consent', src: 'tng', on }, f);
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { ok: true });
      assert.deepEqual(f.callsTo('/rpc/svc_auto_ai_consent').map((c) => c.body), [{ p_user: UID, p_src: 'tng', p_on: on }]);
      const g = await run({ action: 'ai-consent', src: 'tng', on }, routes({ consent: () => jsonRes(200, false) }));
      assert.equal(g.status, 409);
      assert.deepEqual(g.body, { code: 'none' });
    }
  });

  // （超时走的是同一个 catch：真的等超时只放在 create 那两条，免得这个档跑太久；超时毫秒数另有测试）
  test(`${label}：pause／resume／revoke／ai-consent 的 rpc 出错、回传不是 boolean → 503`, async () => {
    const bads = [() => jsonRes(500, { code: '55P03' }), () => { throw new TypeError('x'); },
      () => jsonRes(200, null), () => jsonRes(200, 'true'), () => new Response('', { status: 200 })];
    for (const bad of bads) {
      for (const [b, over] of [
        [{ action: 'pause' }, { pause: bad }], [{ action: 'resume' }, { pause: bad }],
        [{ action: 'revoke' }, { revoke: bad }], [{ action: 'ai-consent', src: 'tng', on: true }, { consent: bad }],
      ]) {
        const r = await run(b, routes(over));
        assert.equal(r.status, 503, b.action);
        assert.deepEqual(r.body, FAIL);
        assertCleanLogs(r.logs, `${b.action} 出错`);
      }
    }
  });

  // ---------- status ----------

  test(`${label}：status 没钥匙（rpc 回 null）→ 200 {state:'off'}`, async () => {
    const f = routes({ status: () => jsonRes(200, null) });
    const r = await run({ action: 'status' }, f);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { state: 'off' });
    assert.deepEqual(f.callsTo('/rpc/svc_auto_key_status').map((c) => c.body), [{ p_user: UID }]);
  });

  test(`${label}：status 照顺序决定 state：tg false → tg；paused → paused；没 tested_at 也没 seen_at → setup；没 seen_at → waiting；其他 → on`, async () => {
    const cases = [
      // tg 最先：没连 Telegram 时，就算暂停、没测过，也是 tg
      [{ ...ST_ON, tg: false, paused: 'user', tested_at: null, seen_at: null }, 'tg'],
      [{ ...ST_ON, tg: false }, 'tg'],
      [{ ...ST_ON, tg: false, tested_at: null }, 'tg'],
      // paused 第二：暂停而且没测过 → paused
      [{ ...ST_ON, paused: 'user', tested_at: null, seen_at: null }, 'paused'],
      [{ ...ST_ON, paused: 'tg_blocked' }, 'paused'],
      [{ ...ST_ON, paused: 'user', tested_at: null }, 'paused'],
      // 没测过也没收过认得的通知 → setup
      [{ ...ST_ON, tested_at: null, seen_at: null, recorded_at: null }, 'setup'],
      [{ ...ST_ON, tested_at: null, seen_at: null }, 'setup'],
      // 整体审核 I-2：没测过但已经收过认得的通知（seen_at 有值）→ 直接 on（第一次接通就看得到今天的数字与原因）
      [{ ...ST_ON, tested_at: null }, 'on'],
      [{ ...ST_ON, tested_at: null, recorded_at: null }, 'on'],
      // 测过、还没收过 → waiting
      [{ ...ST_ON, seen_at: null, recorded_at: null }, 'waiting'],
      [ST_ON, 'on'],
    ];
    for (const [s, want] of cases) {
      const r = await run({ action: 'status' }, routes({ status: () => jsonRes(200, s) }));
      assert.equal(r.status, 200, want);
      assert.equal(r.body.state, want, JSON.stringify(s));
      // rpc 的栏位原样带上
      assert.deepEqual(r.body, { ...s, state: want });
    }
  });

  test(`${label}：status 暂停时带原因（paused 'user'／'tg_blocked'），ai_ok、today、各时间原样带上`, async () => {
    const s = { ...ST_ON, paused: 'tg_blocked', ai_ok: {}, today: { received: 0, recorded: 0, asked: 0, dropped: 0, unsupported: 2, unnotified: 0 } };
    const r = await run({ action: 'status' }, routes({ status: () => jsonRes(200, s) }));
    assert.equal(r.body.state, 'paused');
    assert.equal(r.body.paused, 'tg_blocked');
    assert.deepEqual(r.body.ai_ok, {});
    assert.deepEqual(r.body.today, s.today);
    assert.equal(r.body.tested_at, ST_ON.tested_at);
    assert.equal(r.body.recorded_at, ST_ON.recorded_at);
  });

  test(`${label}：status 回传形状不对（不是物件、阵列、tg 不是 boolean、空内容）或出错 → 503`, async () => {
    const bads = [
      () => jsonRes(200, 'on'), () => jsonRes(200, 5), () => jsonRes(200, [ST_ON]), () => jsonRes(200, {}),
      () => jsonRes(200, { ...ST_ON, tg: 'false' }), () => jsonRes(200, { ...ST_ON, tg: undefined }),
      () => new Response('', { status: 200 }),
      () => jsonRes(500, { code: '55P03' }), () => { throw new TypeError('x'); },
    ];
    for (const [i, status] of bads.entries()) {
      const r = await run({ action: 'status' }, routes({ status }));
      assert.equal(r.status, 503, String(i));
      assert.deepEqual(r.body, FAIL);
      assertCleanLogs(r.logs, `status 出错 ${i}`);
    }
  });

  // ---------- 超时、日志、意外错误 ----------

  test(`${label}：超时：svc_auto_* 是 4000 毫秒（比 SQL 锁 3 秒长），svc_is_owner 3000 毫秒`, async () => {
    const acts = [
      [{ action: 'create' }, 'svc_auto_key_set'], [{ action: 'status' }, 'svc_auto_key_status'],
      [{ action: 'pause' }, 'svc_auto_key_pause'], [{ action: 'revoke' }, 'svc_auto_key_revoke'],
      [{ action: 'ai-consent', src: 'tng', on: true }, 'svc_auto_ai_consent'],
    ];
    for (const [b, name] of acts) {
      const f = routes();
      const seen = await withTimeouts(() => run(b, f));
      assert.equal(seen.length, f.calls.length);
      const at = (part) => seen[f.calls.findIndex((c) => c.url.includes(part))];
      assert.equal(at(`/rpc/${name}`), 4000, name);
      if (b.action === 'create') assert.equal(at('/rpc/svc_is_owner'), 3000);
    }
  });

  test(`${label}：各种情况的 console 输出都不含密钥、hash、邮箱、user id、token`, async () => {
    const logs = [];
    const keys = [];
    const scenarios = [
      [{ action: 'create' }, {}],
      [{ action: 'reset' }, { set: () => jsonRes(200, 'replaced') }],
      [{ action: 'create' }, { set: () => jsonRes(200, 'exists') }],
      [{ action: 'create' }, { set: () => jsonRes(200, 'limited') }],
      [{ action: 'create' }, { set: () => jsonRes(500, { code: '55P03' }) }],
      [{ action: 'create' }, { set: () => jsonRes(200, 'weird') }],
      [{ action: 'create' }, { owner: () => jsonRes(200, false) }],
      [{ action: 'create' }, { owner: () => jsonRes(500, {}) }],
      [{ action: 'status' }, {}],
      [{ action: 'status' }, { status: () => jsonRes(200, 'bad') }],
      [{ action: 'pause' }, { pause: () => jsonRes(500, {}) }],
      [{ action: 'ai-consent', src: 'tng', on: true }, { consent: () => jsonRes(200, false) }],
      [{ action: 'status' }, { user: () => jsonRes(500, {}) }],
    ];
    for (const [b, over] of scenarios) {
      const r = await run(b, routes(over));
      logs.push(...r.logs);
      if (r.body?.key) keys.push(r.body.key);
    }
    assert.ok(keys.length >= 2);
    assert.ok(logs.length >= 5, '出错的情况要有日志：' + logs.length);
    assertCleanLogs(logs, '全部情况', keys);
    for (const l of logs) assert.match(l, /^\[auto-key\] /, l);
  });

  test(`${label}：成功时不写日志`, async () => {
    for (const b of [{ action: 'create' }, { action: 'status' }, { action: 'pause' }, { action: 'revoke' }, { action: 'ai-consent', src: 'tng', on: true }]) {
      const r = await run(b, routes());
      assert.equal(r.status, 200, b.action);
      assert.deepEqual(r.logs, [], b.action);
    }
  });

  test(`${label}：意外的错误 → 500 固定句子，带 CORS、no-store，日志不含错误原文`, async () => {
    const rand = () => { throw new Error('LEAK ' + EMAIL); };
    const r = await run({ action: 'create' }, routes(), { rand });
    assert.equal(r.status, 500);
    assert.deepEqual(r.body, FAIL);
    assert.equal(r.res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
    assert.equal(r.res.headers.get('Cache-Control'), 'no-store');
    assert.ok(!r.logs.join('\n').includes('LEAK'));
    assertCleanLogs(r.logs, '意外错误');
  });
}
