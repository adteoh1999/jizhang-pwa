// 第三批 Pocket Task 3：pocket Edge Function（App 叫 Pocket 的唯一入口：查身份、查参数、转叫 svc_pocket_*）。
// 原始档与打包档都跑；fetch 一律是共用的假 fetch，没设定的网址丢错，绝不连网。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBoth, fakeFetch, jsonRes, envOf } from './helpers/edge-fn.js';

const ORIGIN = 'https://jizhang.adteoh.com';
const BASE = 'https://p.supabase.co';
const KEY = 'sb_secret_test';
const UID = '44444444-4444-4444-8444-444444444444';
const EMAIL = 'fakepocket@example.invalid';
const TOKEN = 'eyJ.user-access-token.sig';
const PID = '00000000-0000-4000-8000-000000000b77';
const CODE = 'ABCDEFGHJK';
const FAIL = { error: '暂时无法连接，请稍后再试' };
const BAD = { error: '看不懂这个请求' };
const LOGIN = { error: '请重新登录后再试' };
const GONE = { code: 'gone' };
const ENV_OBJ = { SUPABASE_URL: BASE, SUPABASE_SECRET_KEYS: `{"default":"${KEY}"}` };
const ch = (...n) => String.fromCodePoint(...n);

const POCKET = {
  id: PID, name: '出去玩', limit_minor: 100000, owner: true, invite: null,
  members: [{ no: 1, slot: 0, name: '甲', me: true, owner: true, left: false, spent: null }],
};
const ROWS = {
  pocket: POCKET, more: false,
  rows: [{ id: UID, no: 2, amount_minor: 5000, note: '假备注', occurred_on: '2026-12-21', created_at: '2026-12-21T04:00:00+00:00', cat_name: '餐饮', cat_icon: 'food', mark: null }],
};
const INVITE = { code: CODE, expires_at: '2026-12-29T04:00:00+00:00' };

// 每个动作：[App 送的, rpc 名, rpc 的参数（不含 p_user）, rpc 回的, 回给 App 的状态, 内容]
const OK = [
  [{ action: 'list' }, 'svc_pocket_list', {}, [POCKET], 200, { pockets: [POCKET] }],
  [{ action: 'rows', pocket: PID, n: 30 }, 'svc_pocket_rows', { p_pocket: PID, p_n: 30 }, ROWS, 200, ROWS],
  [{ action: 'create', id: PID, name: '出去玩', limit: 100000, me: '甲' }, 'svc_pocket_create', { p_id: PID, p_name: '出去玩', p_limit: 100000, p_me: '甲' }, PID, 200, { id: PID }],
  [{ action: 'edit', pocket: PID, name: '新名字', limit: 1 }, 'svc_pocket_edit', { p_pocket: PID, p_name: '新名字', p_limit: 1 }, true, 200, { ok: true }],
  [{ action: 'delete', pocket: PID }, 'svc_pocket_delete', { p_pocket: PID }, true, 200, { ok: true }],
  [{ action: 'invite', pocket: PID }, 'svc_pocket_invite_new', { p_pocket: PID }, INVITE, 200, INVITE],
  [{ action: 'revoke', pocket: PID }, 'svc_pocket_invite_revoke', { p_pocket: PID }, true, 200, { ok: true }],
  [{ action: 'join', code: CODE, me: '乙' }, 'svc_pocket_join', { p_code: CODE, p_me: '乙' }, { r: 'ok', id: PID }, 200, { id: PID }],
  [{ action: 'leave', pocket: PID }, 'svc_pocket_leave', { p_pocket: PID }, true, 200, { ok: true }],
  [{ action: 'remove', pocket: PID, no: 2 }, 'svc_pocket_remove', { p_pocket: PID, p_no: 2 }, true, 200, { ok: true }],
  [{ action: 'rename', pocket: PID, me: '新乙' }, 'svc_pocket_rename_me', { p_pocket: PID, p_me: '新乙' }, true, 200, { ok: true }],
];
const byAction = (a) => OK.find(([b]) => b.action === a);

const routes = ({ user, reply } = {}) => fakeFetch([
  ['/auth/v1/user', user ?? (() => jsonRes(200, { id: UID, email: EMAIL, app_metadata: { kind: 'email' } }))],
  ['/rest/v1/rpc/', reply ?? (() => jsonRes(200, true))],
]);
const req = (body, { origin = ORIGIN, method = 'POST', token = TOKEN } = {}) => new Request(`${BASE}/functions/v1/pocket`, {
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

// ---- 原始码的形状（打包规则） ----
const SRC = readFileSync(new URL('../supabase/functions/pocket/index.ts', import.meta.url), 'utf8');

test('原始码：顶层名字一律 pk／Pk／PK_ 开头；含 _shared 的行都是单行 import，只用 http、user', () => {
  const names = [...SRC.matchAll(/^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  assert.ok(names.includes('pkHandle') && names.length >= 6, names.join(','));
  assert.deepEqual(names.filter((n) => !/^(pk|Pk|PK_)/.test(n)), []);
  const lines = SRC.split('\n').filter((l) => l.includes('_shared'));
  for (const l of lines) assert.match(l, /^import\s+\{[^}]*\}\s+from\s+'\.\.\/_shared\/[\w.-]+\.ts';$/, l);
  assert.deepEqual(lines.map((l) => l.match(/_shared\/([\w.-]+\.ts)/)[1]).sort(), ['http.ts', 'user.ts']);
});

test('叫的 rpc 名与参数，跟 11-pocket.sql 的函数签名对得上（PostgREST 照参数名找函数，差一个就找不到）', () => {
  const sql = readFileSync(new URL('../supabase/sql/11-pocket.sql', import.meta.url), 'utf8');
  const sigs = [...sql.matchAll(/create or replace function svc\.(\w+)\(([^)]*)\)/g)].map((m) => [m[1], m[2].split(',').map((x) => x.trim().split(' ')[0]).sort()]);
  assert.equal(sigs.length, 11);
  assert.deepEqual(OK.map(([, name, args]) => [name, ['p_user', ...Object.keys(args)].sort()]).sort(), sigs.sort());
});

for (const [label, mod] of await loadBoth('pocket')) {
  const run = async (body, f, { env = envOf(ENV_OBJ), ...opts } = {}) => {
    const { r: res, logs } = await quiet(() => mod.pkHandle(req(body, opts), { env, fetch: f }));
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 没有内容 */ }
    return { res, status: res.status, body: json, logs };
  };
  const rpcOf = (f) => f.callsTo('/rest/v1/rpc/');

  // ---------- 共通 ----------
  test(`${label}：OPTIONS → 204＋CORS＋no-store；GET → 405；都没叫服务器`, async () => {
    const f = routes();
    const o = await run(null, f, { method: 'OPTIONS' });
    assert.equal(o.status, 204);
    assert.equal(o.res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
    assert.equal(o.res.headers.get('Cache-Control'), 'no-store');
    assert.equal((await run(null, f, { method: 'GET' })).status, 405);
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：没有 token → 401；看不懂的动作 → 400；缺设定 → 500；都没叫服务器`, async () => {
    const f = routes();
    for (const [b] of OK) {
      const r = await run(b, f, { token: null });
      assert.deepEqual([r.status, r.body], [401, LOGIN], b.action);
    }
    for (const b of ['not json', {}, { action: 'nuke' }, { action: 'List' }, { action: 'constructor' }, { action: '__proto__' }, { action: 1 }, ['list'], 'null']) {
      const r = await run(b, f);
      assert.deepEqual([r.status, r.body], [400, BAD], JSON.stringify(b));
    }
    for (const miss of ['SUPABASE_URL', 'SUPABASE_SECRET_KEYS']) {
      const r = await run({ action: 'list' }, f, { env: envOf({ ...ENV_OBJ, [miss]: undefined }) });
      assert.deepEqual([r.status, r.body], [500, FAIL], miss);
    }
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：登录失效、账号没了 → 401；查身份失败 → 503；不是邮箱账号 → 403；每个动作都一样，都没叫 rpc`, async () => {
    const cases = [
      [() => jsonRes(401, {}), 401, LOGIN],
      [() => jsonRes(403, { error_code: 'user_not_found' }), 401, LOGIN],
      [() => jsonRes(500, {}), 503, FAIL],
      [() => { throw new TypeError('net'); }, 503, FAIL],
      [() => jsonRes(200, { id: UID, email: EMAIL, app_metadata: { kind: 'telegram' } }), 403, { error: '没有权限' }],
      [() => jsonRes(200, { id: UID, email: EMAIL }), 403, { error: '没有权限' }],
    ];
    for (const [b] of OK) {
      for (const [user, want, body] of cases) {
        const f = routes({ user });
        const r = await run(b, f);
        assert.deepEqual([r.status, r.body], [want, body], `${b.action} → ${want}`);
        assert.equal(rpcOf(f).length, 0);
      }
    }
  });

  // ---------- 每个动作 ----------
  for (const [b, name, args, back, status, body] of OK) {
    test(`${label}：${b.action} → 刚好叫一次 ${name}（p_user 是查到的人，不是 App 说的）→ ${status}`, async () => {
      const f = routes({ reply: () => jsonRes(200, back) });
      const r = await run({ ...b, user: 'someone', p_user: 'someone' }, f);
      assert.deepEqual([r.status, r.body], [status, body]);
      assert.equal(f.calls.length, 2, '查身份 1 次、rpc 1 次');
      const [c] = rpcOf(f);
      assert.equal(c.url, `${BASE}/rest/v1/rpc/${name}`);
      assert.deepEqual(c.body, { p_user: UID, ...args });
      assert.equal(c.init.headers.apikey, KEY);
      assert.ok(!JSON.stringify(c.init.headers).includes(TOKEN), 'rpc 不带用户 token');
      assert.equal(f.callsTo('/auth/v1/user')[0].init.headers.Authorization, `Bearer ${TOKEN}`);
      assert.equal(r.res.headers.get('Cache-Control'), 'no-store');
      assert.equal(r.res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
      assert.deepEqual(r.logs, [], '成功不写日志');
    });
  }

  test(`${label}：没有这个 Pocket／不是成员／不是建的人 → 404 { code: 'gone' }（不分是哪一种）；建满 20 个 → 409 many`, async () => {
    for (const a of ['rows', 'invite']) {
      const r = await run(byAction(a)[0], routes({ reply: () => jsonRes(200, null) }));
      assert.deepEqual([r.status, r.body], [404, GONE], a);
    }
    for (const a of ['edit', 'delete', 'revoke', 'leave', 'remove', 'rename']) {
      const r = await run(byAction(a)[0], routes({ reply: () => jsonRes(200, false) }));
      assert.deepEqual([r.status, r.body], [404, GONE], a);
    }
    const r = await run(byAction('create')[0], routes({ reply: () => jsonRes(200, null) }));
    assert.deepEqual([r.status, r.body], [409, { code: 'many' }]);
  });

  test(`${label}：join 的其他结果——bad 400、already 409（带 id）、full 409、limited 429`, async () => {
    for (const [back, status, body] of [
      [{ r: 'bad' }, 400, { code: 'bad' }],
      [{ r: 'already', id: PID }, 409, { code: 'already', id: PID }],
      [{ r: 'full' }, 409, { code: 'full' }],
      [{ r: 'limited' }, 429, { code: 'limited' }],
    ]) {
      const r = await run(byAction('join')[0], routes({ reply: () => jsonRes(200, back) }));
      assert.deepEqual([r.status, r.body], [status, body], back.r);
    }
  });

  test(`${label}：rpc 失败、逾时、空内容、回的样子不对 → 503，日志有步骤与函数名`, async () => {
    for (const [b, name, , good] of OK) {
      const wrong = typeof good === 'boolean' ? 'yes' : typeof good === 'string' ? 7 : true;
      for (const [what, reply] of [
        ['500', () => jsonRes(500, { code: '55P03', message: '假备注' })],
        ['400', () => jsonRes(400, { code: '23514' })],
        ['连不上', () => { throw new TypeError('假备注'); }],
        ['空内容', () => new Response(null, { status: 204 })],
        ['样子不对', () => jsonRes(200, wrong)],
      ]) {
        const r = await run(b, routes({ reply }));
        assert.deepEqual([r.status, r.body], [503, FAIL], `${b.action} ${what}`);
        assert.equal(r.logs.length, 1, `${b.action} ${what}`);
        assert.ok(r.logs[0].startsWith(`[pocket] ${b.action}: rpc ${name} 失败：`), r.logs[0]);
      }
    }
    for (const back of [{ r: 'ok' }, { r: 'ok', id: 5 }, { r: 'maybe', id: PID }, { r: 'constructor' }, null]) {
      assert.equal((await run(byAction('join')[0], routes({ reply: () => jsonRes(200, back) }))).status, 503, JSON.stringify(back));
    }
  });

  // ---------- 参数 ----------
  test(`${label}：参数不对 → 400，一个服务器都不叫`, async () => {
    const f = routes();
    const with_ = (a, o) => ({ ...byAction(a)[0], ...o });
    const cases = [
      ...['rows', 'edit', 'delete', 'invite', 'revoke', 'leave', 'remove', 'rename'].flatMap((a) =>
        [undefined, null, '', 'abc', 5, `${PID}x`, [PID]].map((pocket) => with_(a, { pocket }))),
      ...[undefined, null, 0, 3001, 1.5, '30'].map((n) => with_('rows', { n })),
      ...[undefined, null, 0, -1, 1.5, '2', 2147483648].map((no) => with_('remove', { no })),
      ...['create', 'edit'].flatMap((a) => [undefined, null, 0, -1, 0.5, '100', 10000000000].map((limit) => with_(a, { limit }))),
      ...['create', 'edit'].flatMap((a) => [undefined, null, 5, '', '   ', '长'.repeat(21), `换${ch(10)}行`, ch(0x200b, 0x202e), `a${ch(0x2028)}b`, `a${ch(0xd800)}b`].map((name) => with_(a, { name }))),
      ...['create', 'join', 'rename'].flatMap((a) => [undefined, null, 5, '', ' ', '长'.repeat(13), 'a@b', `a${ch(9)}b`].map((me) => with_(a, { me }))),
      ...[undefined, null, 5].map((code) => with_('join', { code })),
      ...[undefined, null, '', 'abc', 5, `${PID}x`, [PID]].map((id) => with_('create', { id })),
    ];
    assert.ok(cases.length > 100);
    for (const b of cases) {
      const r = await run(b, f);
      assert.deepEqual([r.status, r.body], [400, BAD], JSON.stringify(b));
    }
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：名字先整理——拿掉看不见的字、各种空白压成一个、去头尾；照码点数字数；Pocket 名字可以有 @`, async () => {
    const send = async (b) => { const f = routes({ reply: () => jsonRes(200, b.action === 'create' ? PID : true) }); const r = await run(b, f); assert.equal(r.status, 200, JSON.stringify(b)); return rpcOf(f)[0].body; };
    const messy = `  ${ch(0x200b)}小${ch(0x3000, 0xa0)} 明${ch(0x202e, 0xfeff)} `;
    assert.equal((await send({ action: 'rename', pocket: PID, me: messy })).p_me, '小 明');
    assert.equal((await send({ action: 'edit', pocket: PID, name: messy, limit: 9999999999 })).p_name, '小 明');
    assert.equal((await send({ action: 'create', id: PID, name: 'Trip @ JB', limit: 1, me: '甲' })).p_name, 'Trip @ JB');
    const emoji = ch(0x1f600).repeat(12);
    assert.equal((await send({ action: 'rename', pocket: PID, me: emoji })).p_me, emoji, '12 个表情算 12 个字');
  });

  test(`${label}：邀请码——小写、空格、连字号都收；样子不对直接回 bad，不叫服务器（不算一次）`, async () => {
    for (const code of [CODE, 'abcde fghjk', 'ABCDE-FGHJK', ` abcde${ch(0x2013)}fghjk `]) {
      const f = routes({ reply: () => jsonRes(200, { r: 'ok', id: PID }) });
      assert.equal((await run({ action: 'join', code, me: '乙' }, f)).status, 200, code);
      assert.equal(rpcOf(f)[0].body.p_code, CODE);
    }
    for (const code of ['', 'ABC', 'ABCDEFGHJ0', 'ABCDEFGHJI', `${CODE}A`, '一二三四五六七八九十']) {
      const f = routes();
      const r = await run({ action: 'join', code, me: '乙' }, f);
      assert.deepEqual([r.status, r.body], [400, { code: 'bad' }], code);
      assert.equal(f.calls.length, 0);
    }
  });

  // ---------- 日志 ----------
  test(`${label}：走过各种失败，日志不是空的，而且没有名字、金额、备注、邀请码、id、邮箱、token`, async () => {
    const all = [];
    for (const [b] of OK) {
      for (const reply of [() => jsonRes(500, { message: JSON.stringify(b) }), () => { throw new Error(JSON.stringify(b)); }, () => jsonRes(200, 5)]) {
        all.push(...(await run(b, routes({ reply }))).logs);
      }
      all.push(...(await run(b, routes({ user: () => jsonRes(500, { email: EMAIL }) }))).logs);
    }
    all.push(...(await run({ action: 'list' }, routes(), { env: () => { throw new Error(KEY); } })).logs);
    assert.ok(all.length >= OK.length * 4, `日志太少：${all.length}`);
    for (const l of all) assert.match(l, /^\[pocket\] /);
    const text = all.join('\n');
    for (const s of ['出去玩', '新名字', '甲', '乙', '100000', '假备注', CODE, PID, UID, EMAIL, TOKEN, KEY]) assert.ok(!text.includes(s), `日志不能含 ${s.slice(0, 6)}`);
    assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-/i);
  });
}
