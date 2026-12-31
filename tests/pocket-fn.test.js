// 第三批 Pocket Task 3：pocket Edge Function（App 叫 Pocket 的唯一入口：查身份、查参数、转叫 svc_pocket_*）。
// 原始档与打包档都跑；fetch 一律是共用的假 fetch，没设定的网址丢错，绝不连网。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBoth, fakeFetch, jsonRes, envOf } from './helpers/edge-fn.js';
import * as J from './helpers/jpeg.js';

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

const GIVE = { id: PID, key: '2026-12', from: 2, to: 1, v: 25000, seen: [], split: { from: '2026-12-01', mode: 'even', w: { 1: 1, 2: 1 } } };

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
  // v4.9 多久重新算：带了才多送；没带的（上面那几条）跟 v4.8 一字不差
  [{ action: 'rows', pocket: PID, n: 30, key: '2026-12' }, 'svc_pocket_rows', { p_pocket: PID, p_n: 30, p_key: '2026-12' }, ROWS, 200, ROWS],
  [{ action: 'rows', pocket: PID, n: 30, key: '2026-12-24', after: '2026-12-28' }, 'svc_pocket_rows', { p_pocket: PID, p_n: 30, p_key: '2026-12-24', p_after: '2026-12-28' }, ROWS, 200, ROWS],
  [{ action: 'create', id: PID, name: '出去玩', limit: 1, me: '甲', mode: 'month' }, 'svc_pocket_create', { p_id: PID, p_name: '出去玩', p_limit: 1, p_me: '甲', p_mode: 'month' }, PID, 200, { id: PID }],
  [{ action: 'create', id: PID, name: '出去玩', limit: 1, me: '甲', mode: 'custom', starts: '2026-12-24', ends: '2026-12-28' }, 'svc_pocket_create', { p_id: PID, p_name: '出去玩', p_limit: 1, p_me: '甲', p_mode: 'custom', p_starts: '2026-12-24', p_ends: '2026-12-28' }, PID, 200, { id: PID }],
  [{ action: 'edit', pocket: PID, name: '新名字', limit: 1, mode: 'none', was: 'month' }, 'svc_pocket_edit', { p_pocket: PID, p_name: '新名字', p_limit: 1, p_mode: 'none', p_was: 'month' }, true, 200, { ok: true }],
  [{ action: 'edit', pocket: PID, name: '新名字', limit: 1, mode: 'custom', starts: '2028-02-29', ends: '2028-02-29', was: 'none' }, 'svc_pocket_edit', { p_pocket: PID, p_name: '新名字', p_limit: 1, p_mode: 'custom', p_starts: '2028-02-29', p_ends: '2028-02-29', p_was: 'none' }, true, 200, { ok: true }],
  [{ action: 'edit', pocket: PID, name: '新名字', limit: 1, mode: 'next', starts: '2026-12-24', ends: '2026-12-28', was: '2026-12-01' }, 'svc_pocket_edit', { p_pocket: PID, p_name: '新名字', p_limit: 1, p_mode: 'next', p_starts: '2026-12-24', p_ends: '2026-12-28', p_was: '2026-12-01' }, true, 200, { ok: true }],
  // v5.2 颜色：带了才多送；没带的（上面那几条）一字不差
  [{ action: 'create', id: PID, name: '出去玩', limit: 1, me: '甲', color: 'lilac' }, 'svc_pocket_create', { p_id: PID, p_name: '出去玩', p_limit: 1, p_me: '甲', p_color: 'lilac' }, PID, 200, { id: PID }],
  [{ action: 'create', id: PID, name: '出去玩', limit: 1, me: '甲', mode: 'month', color: 'lemon' }, 'svc_pocket_create', { p_id: PID, p_name: '出去玩', p_limit: 1, p_me: '甲', p_mode: 'month', p_color: 'lemon' }, PID, 200, { id: PID }],
  [{ action: 'edit', pocket: PID, name: '新名字', limit: 1, color: 'sky' }, 'svc_pocket_edit', { p_pocket: PID, p_name: '新名字', p_limit: 1, p_color: 'sky' }, true, 200, { ok: true }],
  [{ action: 'edit', pocket: PID, name: '新名字', limit: 1, mode: 'none', was: 'month', color: 'mint' }, 'svc_pocket_edit', { p_pocket: PID, p_name: '新名字', p_limit: 1, p_mode: 'none', p_was: 'month', p_color: 'mint' }, true, 200, { ok: true }],
  // v5.3 头像：都不带＝自己的；没有、看不到，回的都是同一句
  [{ action: 'avatar' }, 'svc_avatar_get', {}, { v: PID, jpeg: J.CLEAN }, 200, { v: PID, jpeg: J.CLEAN }],
  [{ action: 'avatar', pocket: PID, no: 2 }, 'svc_avatar_get', { p_pocket: PID, p_no: 2 }, { v: null }, 200, { v: null }],
  [{ action: 'avatar_set', jpeg: J.DIRTY }, 'svc_avatar_set', { p_jpeg: J.CLEAN }, { r: 'ok', v: PID }, 200, { v: PID }],
  [{ action: 'avatar_drop' }, 'svc_avatar_set', { p_jpeg: null }, { r: 'ok', v: null }, 200, { ok: true }],
  // v6.1 分摊：App 看到的样子（was、split、seen）原样带过去；多塞的栏位不带
  [{ action: 'split', pocket: PID, key: '2026-12', mode: 'own', w: { 1: 70, 2: 30 }, was: null }, 'svc_pocket_split', { p_pocket: PID, p_key: '2026-12', p_mode: 'own', p_w: { 1: 70, 2: 30 }, p_was: null }, true, 200, { ok: true }],
  [{ action: 'split', pocket: PID, key: 'all', mode: 'off', w: {}, was: { from: null, mode: 'own', w: { 1: 40, 2: 35 }, x: 1 } }, 'svc_pocket_split', { p_pocket: PID, p_key: 'all', p_mode: 'off', p_w: {}, p_was: { from: null, mode: 'own', w: { 1: 40, 2: 35 } } }, true, 200, { ok: true }],
  [{ action: 'split', pocket: PID, key: '2026-12-24', mode: 'even', w: { 1: 1, 12: 1 }, was: { from: '1999-12-01', mode: 'even', w: {} } }, 'svc_pocket_split', { p_pocket: PID, p_key: '2026-12-24', p_mode: 'even', p_w: { 1: 1, 12: 1 }, p_was: { from: '1999-12-01', mode: 'even', w: {} } }, true, 200, { ok: true }],
  [{ action: 'give', pocket: PID, items: [GIVE] }, 'svc_pocket_give', { p_pocket: PID, p_items: [GIVE] }, true, 200, { ok: true }],
  [{ action: 'give', pocket: PID, items: [{ ...GIVE, x: 1 }, { ...GIVE, id: UID, key: '2026-11', from: 1, to: 2, seen: [PID, UID], split: null }] }, 'svc_pocket_give', { p_pocket: PID, p_items: [GIVE, { ...GIVE, id: UID, key: '2026-11', from: 1, to: 2, seen: [PID, UID], split: null }] }, true, 200, { ok: true }],
  [{ action: 'ungive', pocket: PID, ids: [PID, UID] }, 'svc_pocket_ungive', { p_pocket: PID, p_ids: [PID, UID] }, true, 200, { ok: true }],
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

test('叫的 rpc 名与参数，跟 SQL 的函数签名对得上（11，再盖上 12、15 改过的，加上 17、20 的；PostgREST 照参数名找函数，差一个就找不到）', () => {
  const sigs = new Map();
  for (const f of ['11-pocket.sql', '12-pocket-period.sql', '15-pocket-color.sql', '17-avatar.sql', '20-pocket-split.sql']) for (const m of readFileSync(new URL(`../supabase/sql/${f}`, import.meta.url), 'utf8').matchAll(/create or replace function svc\.(\w+)\(([^)]*)\)/g)) sigs.set(m[1], m[2].split(',').map((x) => x.trim()));
  assert.equal(sigs.size, 16);
  assert.deepEqual([...new Set(OK.map(([, name]) => name))].sort(), [...sigs.keys()].sort());
  for (const [name, ps] of sigs) {
    const sent = OK.filter(([, n]) => n === name).map(([, , args]) => ['p_user', ...Object.keys(args)]);
    const all = ps.map((p) => p.split(' ')[0]); const must = ps.filter((p) => !p.endsWith(' default null')).map((p) => p.split(' ')[0]);
    for (const s of sent) assert.ok(must.every((p) => s.includes(p)) && s.every((p) => all.includes(p)), `${name}：${s.join(',')}`);
    assert.deepEqual([...new Set(sent.flat())].sort(), all.sort(), `${name}：每个参数都有送到过`);
    assert.deepEqual(sent[0].sort(), must.sort(), `${name}：v4.8 的叫法，新的参数一个都没有`);
  }
});

test('6 个颜色跟资料库收的一样（同一个顺序）', () => {
  const m = /check \(color in \(([^)]*)\)\)/.exec(readFileSync(new URL('../supabase/sql/15-pocket-color.sql', import.meta.url), 'utf8'));
  const own = /const PK_TONES = \[([^\]]*)\]/.exec(SRC);
  assert.ok(m && own, '两边都找得到');
  assert.equal(own[1], m[1]);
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

  test(`${label}：不认得的颜色 → 400、一个服务器都不叫；6 个都收；别的动作带颜色当没看到`, async () => {
    const f = routes();
    const mk = (color) => ({ action: 'create', id: PID, name: '出去玩', limit: 1, me: '甲', color });
    const ed = (color) => ({ action: 'edit', pocket: PID, name: '出去玩', limit: 1, color });
    for (const bad of ['red', '', null, 1, 'LEMON', ' lemon', ['lemon'], {}, 'constructor']) for (const b of [mk(bad), ed(bad)]) {
      const r = await run(b, f);
      assert.deepEqual([r.status, r.body], [400, BAD], JSON.stringify(b));
    }
    assert.equal(f.calls.length, 0);
    for (const color of ['lemon', 'aqua', 'orange', 'lilac', 'mint', 'sky']) assert.equal((await run(ed(color), f)).status, 200, color);
    assert.deepEqual(rpcOf(f).map((c) => c.body.p_color), ['lemon', 'aqua', 'orange', 'lilac', 'mint', 'sky']);
    const c = routes({ reply: () => jsonRes(200, PID) });
    for (const color of ['lemon', 'aqua', 'orange', 'lilac', 'mint', 'sky']) assert.equal((await run(mk(color), c)).status, 200, color);
    assert.deepEqual(rpcOf(c).map((x) => x.body.p_color), ['lemon', 'aqua', 'orange', 'lilac', 'mint', 'sky']);
    const g = routes();
    await run({ action: 'rename', pocket: PID, me: '新乙', color: 'red' }, g);
    assert.equal(rpcOf(g).length, 1);
    assert.ok(!('p_color' in rpcOf(g)[0].body));
  });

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
    test(`${label}：${b.action}${b.mode ?? b.after ?? b.key ? ` ${b.mode ?? b.after ?? b.key}` : ''} → 刚好叫一次 ${name}（p_user 是查到的人，不是 App 说的）→ ${status}`, async () => {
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
    for (const a of ['edit', 'delete', 'revoke', 'leave', 'remove', 'rename', 'split', 'give', 'ungive']) {
      const r = await run(byAction(a)[0], routes({ reply: () => jsonRes(200, false) }));
      assert.deepEqual([r.status, r.body], [404, GONE], a);
    }
    const r = await run(byAction('create')[0], routes({ reply: () => jsonRes(200, null) }));
    assert.deepEqual([r.status, r.body], [409, { code: 'many' }]);
  });

  test(`${label}：edit 的其他结果——日期重叠 409 overlap、别的地方刚改过 409 changed；别的动作回这两个字算坏掉`, async () => {
    for (const code of ['overlap', 'changed']) {
      for (const [b] of OK.filter(([x]) => x.action === 'edit')) {
        const r = await run(b, routes({ reply: () => jsonRes(200, code) }));
        assert.deepEqual([r.status, r.body], [409, { code }]);
        assert.deepEqual(r.logs, [], '不是坏掉，不写日志');
      }
      for (const a of ['delete', 'revoke', 'leave', 'remove', 'rename', 'create']) assert.equal((await run(byAction(a)[0], routes({ reply: () => jsonRes(200, code) }))).status, 503, a);
    }
  });

  test(`${label}：分摊三个动作——别人刚改过、刚按过 409 changed，不写日志；回 overlap 算坏掉`, async () => {
    for (const [b] of OK.filter(([x]) => ['split', 'give', 'ungive'].includes(x.action))) {
      const r = await run(b, routes({ reply: () => jsonRes(200, 'changed') }));
      assert.deepEqual([r.status, r.body, r.logs], [409, { code: 'changed' }, []], b.action);
      assert.equal((await run(b, routes({ reply: () => jsonRes(200, 'overlap') }))).status, 503, b.action);
    }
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
    const item = (o) => with_('give', { items: [{ ...GIVE, ...o }] });
    const many = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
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
      // 多久重新算
      ...['create', 'edit'].flatMap((a) => [
        ...[null, '', 'week', 'Month', 5, ['month']].map((mode) => ({ mode })),
        ...['none', 'month'].flatMap((mode) => [{ mode, starts: '2026-12-24', ends: '2026-12-28' }, { mode, ends: '2026-12-28' }, { mode, starts: null }]),
        { mode: 'custom' }, { mode: 'custom', starts: '2026-12-24' }, { mode: 'custom', ends: '2026-12-24' }, { starts: '2026-12-24', ends: '2026-12-28' },
        ...[null, 5, '', '2026-2-3', '2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '1999-12-31', '2100-01-01', '2026-12-24T00:00:00Z', ' 2026-12-24', ['2026-12-24']].flatMap((d) => [{ mode: 'custom', starts: d, ends: '2099-12-31' }, { mode: 'custom', starts: '2000-01-01', ends: d }]),
        { mode: 'custom', starts: '2026-12-24', ends: '2026-12-23' },
      ].map((o) => with_(a, a === 'edit' ? { was: 'none', ...o } : o))),
      with_('create', { mode: 'next', starts: '2026-12-24', ends: '2026-12-28' }), with_('create', { mode: 'month', was: 'none' }), with_('create', { was: 'none' }),
      ...[undefined, null, '', 'custom', 'all', 5, '2026-12', '2026-02-30'].map((was) => with_('edit', { mode: 'month', was })), with_('edit', { was: 'month' }),
      ...[null, '', 'All', 'none', 5, '2026', '2026-1', '2026-12-', '2026-12-24 ', "2026-12'--", ['all']].map((key) => with_('rows', { key })),
      ...[null, '', 5, '2026-12', '2026-02-30', ['2026-12-28']].map((after) => with_('rows', { key: '2026-12', after })), with_('rows', { after: '2026-12-28' }),
      // 分摊
      ...['split', 'give', 'ungive'].flatMap((a) => [undefined, null, '', 'abc', 5, [PID]].map((pocket) => with_(a, { pocket }))),
      ...[undefined, null, '', 'next', 'All', 5, '2026', '0999-12', '2026-13', '2026-00', '2026-1', '2026-02-30', '2026-12-24 ', ['all']].flatMap((key) => [with_('split', { key }), item({ key })]),
      ...[undefined, null, '', 'Even', 'none', 5, ['own']].map((mode) => with_('split', { mode })),
      ...[undefined, null, [], [70, 30], 'x', {}, { 1: 70, 2: 31 }, { 1: 70, 2: 29 }, { 1: 70.5, 2: 29.5 }, { 1: 110, 2: -10 }, { 1: '70', 2: 30 }, { 1: 70, 2: 30, 3: null }, { 0: 70, 2: 30 }, { '01': 70, 2: 30 }, { '-1': 70, 2: 30 }, { a: 70, 2: 30 }, { 1.5: 70, 2: 30 }, { 9999999999: 70, 2: 30 }, { constructor: 100 },
        Object.fromEntries(Array.from({ length: 101 }, (_, i) => [i + 1, i ? 0 : 100]))].map((w) => with_('split', { w })),
      ...[{}, { 1: 70, 2: 30 }, { 1: 1, 2: 0 }, { 1: 2, 2: 1 }].map((w) => with_('split', { mode: 'even', w })), with_('split', { mode: 'off', w: { 1: 100 } }), with_('split', { mode: 'off', w: undefined }),
      ...[undefined, 'x', 5, [], {}, { ...GIVE.split, from: undefined }, { ...GIVE.split, from: '2026-02-30' }, { ...GIVE.split, from: 'all' }, { ...GIVE.split, mode: 'off' }, { ...GIVE.split, w: null }, { ...GIVE.split, w: { 1: 101 } }, { ...GIVE.split, w: { x: 1 } }].flatMap((was) => [with_('split', { was }), item({ split: was })]),
      ...[undefined, null, [], {}, 'x', [null], [5], [GIVE, GIVE], [GIVE, { ...GIVE, id: UID }], [GIVE, { ...GIVE, id: UID, from: 1, to: 2 }], [GIVE, { ...GIVE, key: '2026-11' }], Array.from({ length: 101 }, (_, i) => ({ ...GIVE, id: many(i), key: `${2000 + i}-01` }))].map((items) => with_('give', { items })),
      ...[undefined, null, 'abc', 5].map((id) => item({ id })), ...[undefined, null, 0, -1, 1.5, '2', 1, 2147483648].map((from) => item({ from })), ...[undefined, 0, 2, '1'].map((to) => item({ to })),
      ...[undefined, null, 0, -1, 0.5, '5', 10000000000].map((v) => item({ v })), ...[undefined, null, 'x', {}, [5], ['x'], [UID, 'x'], [UID, UID]].map((seen) => item({ seen })),
      ...[undefined, null, [], 'x', {}, [5], ['x'], [PID, PID], Array.from({ length: 101 }, (_, i) => many(i))].map((ids) => with_('ungive', { ids })),
      // 头像：只带一半、号码不对
      { action: 'avatar', pocket: PID }, { action: 'avatar', no: 1 }, { action: 'avatar', pocket: null, no: 1 }, { action: 'avatar', pocket: 'abc', no: 1 }, ...[null, 0, 1.5, '2', 2147483648].map((no) => ({ action: 'avatar', pocket: PID, no })),
    ];
    assert.ok(cases.length > 200);
    for (const b of cases) {
      const r = await run(b, f);
      assert.deepEqual([r.status, r.body], [400, BAD], JSON.stringify(b));
    }
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：分摊的边——0 和 100、100 个人、100 笔、最大的金额都收`, async () => {
    const ok = async (b) => { const f = routes(); const r = await run(b, f); assert.equal(r.status, 200, JSON.stringify(b).slice(0, 90)); return rpcOf(f)[0].body; };
    const many = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const w = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [i + 1, i ? 0 : 100]));
    assert.deepEqual((await ok({ ...byAction('split')[0], w })).p_w, w);
    assert.equal((await ok({ ...byAction('give')[0], items: Array.from({ length: 100 }, (_, i) => ({ ...GIVE, id: many(i), key: `${2000 + i}-01`, v: 9999999999 })) })).p_items.length, 100);
    assert.equal((await ok({ ...byAction('ungive')[0], ids: Array.from({ length: 100 }, (_, i) => many(i)) })).p_ids.length, 100);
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

  // ---------- 头像 ----------
  const setJpeg = async (jpeg, extra = {}) => {
    const f = routes({ reply: () => jsonRes(200, { r: 'ok', v: PID }) });
    const r = await run({ action: 'avatar_set', jpeg, ...extra }, f);
    return { status: r.status, body: r.body, logs: r.logs, sent: rpcOf(f)[0]?.body, calls: f.calls.length };
  };

  test(`${label}：存头像——拍照地点、备注、后面接着的东西都拿掉，画面资料一个字节都不动`, async () => {
    for (const s of ['GPS-SECRET-PLACE', 'COMMENT-SECRET', 'TAIL-SECRET', 'JFIF']) assert.ok(Buffer.from(J.DIRTY, 'base64').includes(s), s);
    const { sent } = await setJpeg(J.DIRTY);
    const out = Buffer.from(sent.p_jpeg, 'base64');
    for (const s of ['SECRET', 'JFIF', 'Exif']) assert.ok(!out.includes(s), s);
    assert.equal(sent.p_jpeg, J.CLEAN);
    const every = J.b64(J.SOI, ...Array.from({ length: 16 }, (_, i) => J.segment(0xe0 + i, [83, 69, 67])), J.DQT, J.sof(), J.COM, J.DHT, J.sos(), J.EOI);
    assert.equal((await setJpeg(every)).sent.p_jpeg, J.CLEAN, 'APP0–APP15 全部');
    assert.deepEqual(Object.keys((await setJpeg(J.CLEAN, { p_user: 'x', user: 'x', pocket: PID, no: 1 })).sent).sort(), ['p_jpeg', 'p_user'], '塞别人的编号没有用');
  });

  test(`${label}：存头像——分段记号、填充、渐进式好几段都看得懂，不会切掉后面`, async () => {
    const same = async (what, ...parts) => { const x = J.b64(...parts); const r = await setJpeg(x); assert.equal(r.status, 200, what); assert.equal(r.sent.p_jpeg, x, what); };
    await same('DRI＋RST', J.SOI, J.DQT, J.sof(), J.DHT, J.DRI, J.sos([1, 0xff, 0xd0, 2, 0xff, 0xd7, 3, 0xff, 0x00, 4]), J.EOI);
    await same('记号前面有填充', J.SOI, J.DQT, J.sof(), J.DHT, J.DRI, J.sos([1, 0xff, 0xff, 0xd0, 2, 0xff, 0xff, 0xff, 0xd1, 3]), J.EOI);
    await same('渐进式', J.SOI, J.DQT, J.sof({ m: 0xc2 }), J.DHT, J.sos([9, 9]), J.DHT, J.sos([8, 0xff, 0x00]), J.sos([7]), J.EOI);
    await same('SOF1', J.SOI, J.DQT, J.sof({ m: 0xc1 }), J.DHT, J.sos(), J.EOI);
    await same('黑白', J.SOI, J.DQT, J.sof({ n: 1 }), J.DHT, J.sos(), J.EOI);
    assert.equal((await setJpeg(J.b64(J.SOI, [0xff, 0xff, 0xff], J.DQT, J.sof(), J.DHT, J.sos([1]), [0xff, 0xff], J.EOI))).status, 200, '段落前面的填充');
  });

  test(`${label}：存头像——不合格的 400、一个服务器都不叫、日志没有东西`, async () => {
    const ok = [J.DQT, J.sof(), J.DHT, J.sos()];
    const noise = Array.from({ length: 61_500 }, (_, i) => (i * 7) % 251);
    const cases = {
      没给: undefined, 空的: null, 数字: 5, 空字: '', 物件: {}, 阵列: [J.CLEAN], 不是base64: `/9j/${'*'.repeat(8)}`, 网址样子: `data:image/jpeg;base64,${J.CLEAN}`, 少一个字: J.CLEAN.slice(0, -1), 换行: `${J.CLEAN}\n`,
      PNG: Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0]).toString('base64'), 只有开头: J.b64(J.SOI, [0xff, 0xd9, 0]),
      宽不对: J.b64(J.SOI, J.DQT, J.sof({ w: 255 }), J.DHT, J.sos(), J.EOI), 高不对: J.b64(J.SOI, J.DQT, J.sof({ h: 257 }), J.DHT, J.sos(), J.EOI), 高是0: J.b64(J.SOI, J.DQT, J.sof({ h: 0 }), J.DHT, J.sos(), J.EOI), 很大: J.b64(J.SOI, J.DQT, J.sof({ w: 65535, h: 65535 }), J.DHT, J.sos(), J.EOI),
      十二位元: J.b64(J.SOI, J.DQT, J.sof({ bits: 12 }), J.DHT, J.sos(), J.EOI), 印刷四色: J.b64(J.SOI, J.DQT, J.sof({ n: 4 }), J.DHT, J.sos(), J.EOI), 无损: J.b64(J.SOI, J.DQT, J.sof({ m: 0xc3 }), J.DHT, J.sos(), J.EOI), 算术编码: J.b64(J.SOI, J.DQT, J.sof({ m: 0xc9 }), J.DHT, J.sos(), J.EOI),
      两个尺寸: J.b64(J.SOI, J.sof(), ...ok, J.EOI), 没有尺寸: J.b64(J.SOI, J.DQT, J.DHT, J.sos(), J.EOI), 没有画面: J.b64(J.SOI, J.DQT, J.sof(), J.DHT, J.EOI), 断掉: J.b64(J.SOI, ...ok), 断在段落: J.b64(J.SOI, J.DQT.slice(0, 20)), 尺寸在画面后面: J.b64(J.SOI, J.DQT, J.sos(), J.sof(), J.EOI),
      长度0: J.b64(J.SOI, [0xff, 0xdb, 0, 0], ...ok, J.EOI), 长度1: J.b64(J.SOI, [0xff, 0xdb, 0, 1], ...ok, J.EOI), 长度超出: J.b64(J.SOI, [0xff, 0xdb, 0xff, 0xff], ...ok, J.EOI), 怪段落: J.b64(J.SOI, J.segment(0xf5, [83, 69, 67]), ...ok, J.EOI), 段落中间夹东西: J.b64(J.SOI, [1, 2, 3], ...ok, J.EOI), 又一个开头: J.b64(J.SOI, J.SOI, ...ok, J.EOI),
      太长: J.b64(J.SOI, J.DQT, J.sof(), J.DHT, J.sos(noise), J.EOI),
    };
    for (const [what, jpeg] of Object.entries(cases)) {
      const r = await setJpeg(jpeg);
      assert.deepEqual([r.status, r.body, r.calls, r.logs], [400, BAD, 0, []], what);
    }
  });

  test(`${label}：存头像——刚好 60 KB 收；乱码 2,000 次不丢错、不卡住`, async () => {
    const head = J.b64(J.SOI, J.DQT, J.sof(), J.DHT, J.sos([]));
    const full = J.b64(J.SOI, J.DQT, J.sof(), J.DHT, J.sos(Array(61440 - J.bytes(head).length - 2).fill(7)), J.EOI);
    assert.equal(full.length, 81920);
    assert.equal((await setJpeg(full)).sent.p_jpeg, full);
    let seed = 1; const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
    const clean = J.bytes(J.DIRTY); const t0 = performance.now();
    for (let i = 0; i < 2000; i += 1) {
      const x = [...clean]; for (let k = 0; k <= rnd(6); k += 1) x[2 + rnd(x.length - 2)] = rnd(2) ? 0xff : rnd(256);
      const { r } = await quiet(() => mod.pkHandle(req({ action: 'avatar_set', jpeg: J.b64(x.slice(0, 20 + rnd(x.length))) }), { env: envOf(ENV_OBJ), fetch: routes({ reply: () => jsonRes(200, { r: 'ok', v: PID }) }) }));
      assert.ok(r.status === 200 || r.status === 400, String(r.status));
    }
    assert.ok(performance.now() - t0 < 20_000);
  });

  test(`${label}：存头像的其他结果——一天太多次 429 limited、资料库说不合格 400；拿掉也认得；日志没有东西`, async () => {
    for (const [b, back, status, body] of [
      [{ action: 'avatar_set', jpeg: J.CLEAN }, { r: 'limited' }, 429, { code: 'limited' }],
      [{ action: 'avatar_set', jpeg: J.CLEAN }, { r: 'bad' }, 400, BAD],
    ]) {
      const r = await run(b, routes({ reply: () => jsonRes(200, back) }));
      assert.deepEqual([r.status, r.body, r.logs], [status, body, []]);
    }
    for (const [b, back] of [
      ...[{ r: 'ok' }, { r: 'ok', v: null }, { r: 'ok', v: 'x' }, { r: 'constructor' }, null, {}].map((x) => [{ action: 'avatar_set', jpeg: J.CLEAN }, x]),
      ...[{ r: 'bad' }, { r: 'limited' }, null, {}].map((x) => [{ action: 'avatar_drop' }, x]),
      ...[{}, null, { v: PID }, { v: 'x', jpeg: J.CLEAN }, { v: PID, jpeg: 5 }, []].map((x) => [{ action: 'avatar' }, x]),
    ]) assert.equal((await run(b, routes({ reply: () => jsonRes(200, back) }))).status, 503, JSON.stringify([b.action, back]).slice(0, 60));
  });

  test(`${label}：请求太大——说了多大就不读；没说多大，读完也不收；没登录的照样先 401`, async () => {
    const huge = JSON.stringify({ action: 'list', x: 'a'.repeat(100_001) });
    const f = routes({ reply: () => jsonRes(200, []) });
    const send = async (headers, body) => {
      let read = 0; const r = new Request(`${BASE}/functions/v1/pocket`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers }, body });
      const text = r.text.bind(r); r.text = () => { read += 1; return text(); }; r.json = () => { read += 1; return text().then(JSON.parse); };
      const { r: res } = await quiet(() => mod.pkHandle(r, { env: envOf(ENV_OBJ), fetch: f })); return [res.status, read];
    };
    const auth = { Authorization: `Bearer ${TOKEN}` };
    assert.deepEqual(await send({ ...auth, 'Content-Length': String(huge.length) }, huge), [400, 0], '有说多大：不读');
    assert.deepEqual(await send(auth, huge), [400, 1], '没说多大');
    assert.deepEqual(await send({ 'Content-Length': String(huge.length) }, huge), [401, 0]);
    assert.equal(f.calls.length, 0);
    const edge = JSON.stringify({ action: 'list', x: '' }); const okay = JSON.stringify({ action: 'list', x: 'a'.repeat(100_000 - edge.length) }); assert.equal(okay.length, 100_000);
    assert.deepEqual(await send({ ...auth, 'Content-Length': '100000' }, okay), [200, 1]);
    assert.ok(100_000 > 81920 + 100, '最大的照片放得下');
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
    for (const s of ['出去玩', '新名字', '甲', '乙', '100000', '假备注', '/9j/', 'jpeg', CODE, PID, UID, EMAIL, TOKEN, KEY]) assert.ok(!text.includes(s), `日志不能含 ${s.slice(0, 6)}`);
    assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-/i);
  });
}
