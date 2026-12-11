// Task 21：card-remind Edge Function（排程每天马来西亚 09:00、12:00 POST 进来，用 Telegram bot 提醒卡片到期）。
// 原始档与打包档都跑；fetch 一律假的（没设定的网址丢错，绝不连网）；背景工作用注入的 waitUntil 收下、跑完再看。
// 讯息原句照简报（附录 A＋用户 2026-12-11 定的合并样子、日期用「号」），逐字比对。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBoth, fakeFetch, jsonRes, envOf } from './helpers/edge-fn.js';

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
const row = (user, tg, cards) => ({ user_id: user, telegram_id: tg, cards });

// reserve 预设：照收到的项目全部登记成功（回实际插进的项目，栏位同 07 档）
const echoReserve = (u, i, b) => jsonRes(200, b.p_items.map(({ card_id, period, kind, due_on }) => ({ card_id, period, kind, due_on })));
const tgOk = () => jsonRes(200, { ok: true, result: { message_id: 1 } });
function routes({ targets = [], reserve = echoReserve, release = () => new Response(null, { status: 204 }), send = tgOk } = {}) {
  return fakeFetch([
    ['/rpc/svc_card_remind_targets', typeof targets === 'function' ? targets : () => jsonRes(200, targets)],
    ['/rpc/svc_card_remind_reserve', reserve],
    ['/rpc/svc_card_remind_release', release],
    ['https://api.telegram.org/bot', send],
  ]);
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
  if (c.url.includes('/rpc/')) return c.url.split('/rpc/')[1].replace('svc_card_remind_', '') + (c.body?.p_user ? `:${c.body.p_user.slice(0, 2)}` : '');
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

// ---- 原始码的形状（打包规则） ----
const SRC_CODE = readFileSync(new URL('../supabase/functions/card-remind/index.ts', import.meta.url), 'utf8');

test('原始码：顶层名字一律 cr／Cr／CR_ 开头（打包后跟共用档在同一个档，不能撞名）', () => {
  const re = /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm;
  const names = [...SRC_CODE.matchAll(re)].map((m) => m[1]);
  assert.ok(names.length >= 8, '应该抓到几个顶层名字：' + names.join(','));
  for (const n of ['crHandle', 'CrDeps']) assert.ok(names.includes(n), n);
  assert.deepEqual(names.filter((n) => !/^(cr|Cr|CR_)/.test(n)), []);
});

test('原始码：含 _shared 的每一行都是单行 import（打包规则），用到 http、telegram、card-periods', () => {
  const lines = SRC_CODE.split('\n').filter((l) => l.includes('_shared'));
  for (const l of lines) assert.match(l, /^import\s+\{[^}]*\}\s+from\s+'\.\.\/_shared\/[\w.-]+\.ts';$/, l);
  const files = lines.map((l) => l.match(/_shared\/([\w.-]+\.ts)/)[1]).sort();
  assert.deepEqual(files, ['card-periods.ts', 'http.ts', 'telegram.ts']);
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
    assert.equal(t[0].url, `${BASE}/rest/v1/rpc/svc_card_remind_targets`);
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

  test(`${label}：不是这三天的不发（还有 2 天、4 天、过了 2 天、很远）→ 不叫 reserve、不发`, async () => {
    for (const day of [14, 16, 10, 1, 28]) {
      const { f, res, texts } = await one([card(1, { due_day: day })]);
      assert.equal(res.status, 202);
      assert.equal(f.callsTo('svc_card_remind_targets').length, 1, '背景真的跑过（不是空过）');
      assert.deepEqual(texts, [], `每月 ${day} 号`);
      assert.equal(f.callsTo('svc_card_remind_reserve').length, 0, `每月 ${day} 号不叫 reserve`);
    }
    // 对照：同一个人另有一张今天到期的 → 只发那张
    const { texts } = await one([card(1, { due_day: 14 }), card(2, { name: 'CIMB', due_day: 12 }), card(3, { due_day: 10 })]);
    assert.deepEqual(texts, ['⏰ CIMB Credit 今天到期']);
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
      'HTTP 500': [() => jsonRes(500, {}), 'targets: rpc svc_card_remind_targets 失败：HTTP 500'],
      '连不上': [() => { throw new TypeError('fetch failed'); }, 'targets: rpc svc_card_remind_targets 失败：TypeError'],
      '物件': [() => jsonRes(200, { user_id: U1 }), 'targets: 回传格式不对'],
      '空内容': [() => new Response('', { status: 200 }), 'targets: rpc svc_card_remind_targets 失败：回传内容是空的'],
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
}
