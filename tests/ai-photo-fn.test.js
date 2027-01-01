// 拍单据、传截图（v6.2）：ai-photo Edge Function。App 送一张 JPEG 和分类，回「记哪一笔」或「为什么不记」；次数跟 ai-note 合起来算。
// 原始档与打包档都跑；fetch 一律是假的，没设定的网址丢错，绝不连网、不叫真的 AI。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadBoth, fakeFetch, jsonRes, envOf } from './helpers/edge-fn.js';
import { RECEIPTS, RECEIPTS_TODAY } from './helpers/receipts.js';
import { bundle } from '../scripts/build-functions.mjs';
import { AI_MODEL } from '../supabase/functions/_shared/ai-extract.ts';

const ORIGIN = 'https://jizhang.adteoh.com';
const BASE = 'https://p.supabase.co';
const UID = '44444444-4444-4444-8444-444444444444';
const EMAIL = 'fakephoto@example.invalid';
const TOKEN = 'eyJ.user-access-token.sig';
const AI_KEY = `sk-ant-${'a'.repeat(40)}`;
const ENV_OBJ = { SUPABASE_URL: BASE, SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}', ANTHROPIC_API_KEY: AI_KEY };
const NOW = Date.parse('2027-01-01T17:30:00Z'); // 马来西亚已经是 2 号
const CATS = [
  ...[['food', '假餐饮'], ['transport', '假交通'], ['shopping', '假购物'], ['bills', '假账单'], ['other', '假其他']].map(([id, name]) => ({ id, name, kind: 'expense' })),
  ...[['salary', '假工资'], ['other_income', '假其他收入']].map(([id, name]) => ({ id, name, kind: 'income' })),
];
const IMAGE = `/9j/${'IMAGEDATA'.repeat(20)}`;
const ASK = { image: IMAGE, cats: CATS };
const SAYS = { what: 'receipt', state: 'paid', kind: 'expense', currency: 'MYR', amount: '47.30', label: 'TOTAL', clear: true, merchant: '假店名', fuel: false, category_id: 'shopping', date: '2026-12-31' };
const OK = { r: 'ok', state: 'paid', kind: 'expense', amount_minor: 4730, label: 'TOTAL', clear: true, merchant: '假店名', fuel: false, category_id: 'shopping', date: '2026-12-31' };
const aiRes = (data, o = {}) => jsonRes(200, {
  model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }],
  usage: { input_tokens: 3400, output_tokens: 90 }, ...o,
});
const RESERVE = '/rest/v1/rpc/svc_auto_ai_reserve';
const REFUND = '/rest/v1/rpc/svc_auto_ai_refund';
const AI = 'api.anthropic.com';
const routes = ({ user, reserve, refund, ai } = {}) => fakeFetch([
  ['/auth/v1/user', user ?? (() => jsonRes(200, { id: UID, email: EMAIL, app_metadata: { kind: 'email' } }))],
  [RESERVE, reserve ?? (() => jsonRes(200, { ok: true, use_id: 11, bot_use_id: 22 }))],
  [REFUND, refund ?? (() => jsonRes(200, undefined))],
  [AI, ai ?? (() => aiRes(SAYS))],
]);
const req = (body, { method = 'POST', token = TOKEN, headers = {} } = {}) => new Request(`${BASE}/functions/v1/ai-photo`, {
  method, duplex: 'half',
  headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
  body: method !== 'POST' ? undefined : typeof body === 'string' || body instanceof ReadableStream ? body : JSON.stringify(body),
});
async function quiet(fn) {
  const logs = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.map(String).join(' '));
  try { return { r: await fn(), logs }; } finally { Object.assign(console, orig); }
}
const SRC = readFileSync(new URL('../supabase/functions/ai-photo/index.ts', import.meta.url), 'utf8');

test('ai-note 没有被动到：打包出来跟线上那份（9e61935）一字不差', () => {
  const made = `${bundle(fileURLToPath(new URL('../supabase/functions', import.meta.url)), 'ai-note')}\n`;
  assert.equal(createHash('sha256').update(made).digest('hex'), '3973499d429d6c889fcc23448bdaff7c50a9ab2b6bf83327d6e17868520e5e94');
});

test('原始码：顶层名字一律 photo／Photo／PHOTO_ 开头；共用档都是单行 import', () => {
  const names = [...SRC.matchAll(/^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  assert.ok(names.includes('photoHandle') && names.includes('photoJudge'), names.join(','));
  assert.deepEqual(names.filter((n) => !/^(photo|Photo|PHOTO_)/.test(n)), []);
  for (const l of SRC.split('\n').filter((x) => x.includes('_shared'))) assert.match(l, /^import\s+\{[^}]*\}\s+from\s+'\.\.\/_shared\/[\w.-]+\.ts';$/, l);
});

test('原始码：次数、时间、大小', () => {
  const num = (name) => Number(SRC.match(new RegExp(`^const ${name} = ([\\d_]+);`, 'm'))?.[1].replaceAll('_', ''));
  assert.deepEqual(['PHOTO_USER_MAX', 'PHOTO_SITE_MAX', 'PHOTO_IMAGE_MAX', 'PHOTO_DRAIN_MAX', 'PHOTO_BODY_MS', 'PHOTO_AI_MS', 'PHOTO_ALL_MS'].map(num), [30, 200, 2000000, 10000000, 20000, 15000, 23000]);
  assert.ok(num('PHOTO_BODY_MAX') > 2000000 + 100 * (64 * 4 + 30 * 4 + 40), '图最大、分类也最多最长时还收得下');
});

for (const [label, mod] of await loadBoth('ai-photo')) {
  const judge = (o) => mod.photoJudge({ ...SAYS, ...o }, CATS);
  const run = async (body, f = routes(), { env = envOf(ENV_OBJ), now = () => NOW, ...opts } = {}) => {
    const q = req(body, opts);
    const { r: res, logs } = await quiet(() => mod.photoHandle(q, { env, fetch: f, now }));
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 没有内容 */ }
    return { res, status: res.status, body: json, logs, q };
  };

  // ---------- 判断（AI说明.md 第三段，照那张表的先后） ----------
  test(`${label}：判断 1：栏位少了、多了、型别不对、不在选项里 → null`, () => {
    assert.deepEqual(judge({}), OK);
    for (const k of Object.keys(SAYS)) { const r = { ...SAYS }; delete r[k]; assert.equal(mod.photoJudge(r, CATS), null, `少了 ${k}`); }
    for (const bad of [null, undefined, 'x', 1, [], [SAYS], { ...SAYS, more: 1 }]) assert.equal(mod.photoJudge(bad, CATS), null, JSON.stringify(bad));
    for (const o of [{ what: 'photo' }, { state: 'done' }, { kind: 'transfer' }, { currency: 'SGD' }, { clear: 'true' }, { clear: null }, { fuel: 'true' }, { fuel: 1 }, { fuel: null }, { amount: 47.3 }, { label: null }, { merchant: 1 }, { category_id: null }, { date: 20261231 }]) assert.equal(judge(o), null, JSON.stringify(o));
  });

  test(`${label}：判断 2–7：不记的原因，照先后，先中先停`, () => {
    const why = (o) => { const r = judge(o); assert.equal(r.r, 'no', JSON.stringify(o)); assert.deepEqual(Object.keys(r), ['r', 'why']); return r.why; };
    assert.equal(why({ what: 'list' }), 'many');
    assert.equal(why({ what: 'list', state: 'failed', currency: 'other', amount: '' }), 'many');
    assert.equal(why({ what: 'other' }), 'other');
    assert.equal(why({ what: 'other', state: 'failed' }), 'other');
    assert.equal(why({ state: 'failed' }), 'failed');
    assert.equal(why({ state: 'failed', what: 'self' }), 'failed');
    assert.equal(why({ state: 'failed', what: 'bill' }), 'failed');
    assert.equal(why({ what: 'self' }), 'self');
    assert.equal(why({ what: 'self', currency: 'other' }), 'self');
    assert.equal(why({ currency: 'other' }), 'foreign');
    assert.equal(why({ currency: 'other', amount: '' }), 'foreign');
    for (const amount of ['', '0', '0.00', '-5', '1,218.10', '47.305', 'RM 5', '5.', '.5', '100000000', '1e3', '４７.30', ' 5']) assert.equal(why({ amount }), 'amount', JSON.stringify(amount));
  });

  test(`${label}：判断 8：金额、没写币别、上限`, () => {
    for (const [amount, minor] of [['6', 600], ['6.9', 690], ['47.30', 4730], ['0.01', 1], ['99999999.99', 9999999999]]) assert.equal(judge({ amount }).amount_minor, minor, amount);
    assert.equal(judge({ currency: 'unknown' }).r, 'ok');
  });

  test(`${label}：付了没：账单不是已付的一律当还没付；别的照 AI 说的`, () => {
    for (const [what, state, want] of [['bill', 'unpaid', 'unpaid'], ['bill', 'pending', 'unpaid'], ['bill', 'paid', 'paid'], ['payment', 'pending', 'pending'], ['payment', 'unpaid', 'unpaid'], ['receipt', 'unpaid', 'unpaid'], ['receipt', 'paid', 'paid']]) assert.equal(judge({ what, state }).state, want, `${what} ${state}`);
  });

  test(`${label}：是不是加油：照 AI 说的回，不看店名、分类`, () => {
    for (const o of [{}, { merchant: 'Petronas', category_id: 'transport' }, { what: 'payment' }, { category_id: 'nope' }]) assert.deepEqual([true, false].map((fuel) => judge({ ...o, fuel }).fuel), [true, false], JSON.stringify(o));
  });

  test(`${label}：收支一律照 AI 的 kind；分类不在清单里、或收支跟它不一样 → null`, () => {
    const two = (o) => { const r = judge(o); return [r.category_id, r.kind]; };
    assert.deepEqual(two({ category_id: 'nope' }), [null, 'expense']);
    assert.deepEqual(two({ category_id: '', kind: 'income' }), [null, 'income']);
    assert.deepEqual(two({ category_id: 'salary', kind: 'income' }), ['salary', 'income']);
    assert.deepEqual(two({ category_id: 'other', kind: 'expense' }), ['other', 'expense']);
    // 有人转钱给他，AI 选到支出的「其他」：还是收入，当没选分类（App 会放「其他收入」）
    assert.deepEqual(two({ what: 'payment', category_id: 'other', kind: 'income' }), [null, 'income']);
    assert.deepEqual(two({ category_id: 'salary', kind: 'expense' }), [null, 'expense']);
  });

  test(`${label}：照抄的那几个字：拿掉 RM、标点，最多 16 个字；没有文字就空着`, () => {
    for (const [label_, want] of [['TOTAL', 'TOTAL'], ['TOTAL (RM):', 'TOTAL'], ['Jumlah  Besar', 'Jumlah Besar'], ['合计：', '合计'], ['rm', ''], ['47.30', ''], ['', ''], ['  ', ''], ['<b>TOTAL</b>', 'b TOTAL b'],
      ['GRAND TOTAL AFTER ROUNDING', 'GRAND TOTAL AFTE'], ['FARM TOTAL', 'FARM TOTAL'], ['Total 2', 'Total 2']]) assert.equal(judge({ label: label_ }).label, want, label_);
  });

  test(`${label}：店名洗过；日期要真的有那一天，太久、比今天晚都照回（App 判断）`, () => {
    assert.equal(judge({ merchant: '=假店 https://x.y' }).merchant, '假店 https x y');
    assert.equal(judge({ merchant: 'x'.repeat(50) }).merchant.length, 30);
    for (const [date, want] of [['2026-12-31', '2026-12-31'], ['2020-02-29', '2020-02-29'], ['2099-01-01', '2099-01-01'], ['2026-02-30', ''], ['31/12/2026', ''], ['2026-12', ''], ['', '']]) assert.equal(judge({ date }).date, want, date);
  });

  test(`${label}：31 张假图：会记的 20 张金额、日期、收支、是不是加油一字不差；先不记的 3 张、不记的 8 张都对`, async () => {
    const n = { ok: 0, hold: 0, no: 0 };
    for (const [file, says, want] of RECEIPTS) {
      const r = (await run(ASK, routes({ ai: () => aiRes(says) }))).body;
      n[want.r] += 1;
      if (want.r === 'no') { assert.deepEqual(r, { r: 'no', why: want.why }, file); continue; }
      assert.deepEqual([r.r, r.amount_minor, r.kind, r.state], ['ok', want.minor, want.kind ?? 'expense', want.hold ?? 'paid'], file);
      if (want.date) assert.equal(r.date, want.date, file);
      assert.deepEqual([r.merchant, r.fuel], [says.merchant, says.fuel], file);
    }
    assert.deepEqual([RECEIPTS.length, n], [31, { ok: 20, hold: 3, no: 8 }]);
  });

  // ---------- 收进来的东西 ----------
  test(`${label}：OPTIONS → 204＋CORS＋no-store；GET → 405；都没叫服务器`, async () => {
    const f = routes();
    const o = await run(null, f, { method: 'OPTIONS' });
    assert.deepEqual([o.status, o.res.headers.get('Access-Control-Allow-Origin'), o.res.headers.get('Cache-Control')], [204, ORIGIN, 'no-store']);
    assert.equal((await run(null, f, { method: 'GET' })).status, 405);
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：先把图整个收完才回答（没收完就回，大的图 App 常常等不到）：没有 token、内容不对也一样`, async () => {
    const f = routes();
    for (const [body, opts, status] of [[ASK, { token: null }, 401], [{}, { token: null }, 401], ['不是 JSON', {}, 400]]) {
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      let given = 0;
      const all = [...Buffer.from(text)];
      const slow = new ReadableStream({ pull(c) { if (given >= all.length) { c.close(); return; } c.enqueue(Uint8Array.from(all.slice(given, given + 40))); given += 40; } }, { highWaterMark: 0 });
      const r = await run(slow, f, opts);
      assert.equal(r.status, status);
      assert.ok(given >= all.length, '收完了');
    }
    assert.equal(f.calls.length, 0);
  });

  // 一边收一边给 total 个 byte（Infinity＝没完没了）；how 记给了多少、给完没有、有没有被叫停
  const flow = (total, how) => new ReadableStream({
    pull(c) {
      if (how.given >= total) { how.ended = true; c.close(); return; }
      const n = Math.min(100_000, total - how.given);
      how.given += n;
      c.enqueue(new Uint8Array(n));
    },
    cancel() { how.stopped = true; },
  }, { highWaterMark: 0 });

  test(`${label}：太大的也收完才回答：有登录 400、没登录 401，写没写长度都一样`, async () => {
    const f = routes();
    for (const total of [2_100_001, 2_200_000, 10_000_000]) for (const headers of [{}, { 'Content-Length': String(total) }]) for (const [token, status] of [[TOKEN, 400], [null, 401]]) {
      const how = { given: 0 };
      const r = await run(flow(total, how), f, { token, headers });
      assert.deepEqual([r.status, how], [status, { given: total, ended: true }], `${total} ${JSON.stringify(headers)}`);
    }
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：整包刚好 2,100,000 个 byte 还看；多 1 个就不看`, async () => {
    const text = JSON.stringify(ASK);
    const fill = (n) => text + ' '.repeat(n - Buffer.byteLength(text)); // 后面补空格还是看得懂的内容
    for (const headers of [() => ({}), (n) => ({ 'Content-Length': String(n) })]) for (const [n, status, calls] of [[2_100_000, 200, 3], [2_100_001, 400, 0]]) {
      const f = routes();
      const bytes = Buffer.from(fill(n));
      let at = 0;
      const parts = new ReadableStream({ pull(c) { if (at >= n) { c.close(); return; } c.enqueue(new Uint8Array(bytes.subarray(at, at + 100_000))); at += 100_000; } }, { highWaterMark: 0 }); // 网络是一块一块来的
      assert.deepEqual([(await run(parts, f, { headers: headers(n) })).status, f.calls.length], [status, calls], String(n));
    }
  });

  test(`${label}：没登录的收完就好，内容一个字都不留`, async () => {
    const Real = globalThis.Blob;
    let kept = 0;
    globalThis.Blob = class extends Real { constructor(parts, o) { super(parts, o); kept += this.size; } };
    try {
      assert.equal((await run(ASK, routes(), { token: null })).status, 401);
      assert.equal(kept, 0);
      assert.equal((await run(ASK)).status, 200);
      assert.ok(kept > 0, '有登录的才留');
    } finally { globalThis.Blob = Real; }
  });

  test(`${label}：太大的、没登录的，收的时候就放掉，不是收完才放`, async () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc');
    for (const [token, status] of [[TOKEN, 400], [null, 401]]) {
      const seen = [];
      let alive = null;
      const body = new ReadableStream({
        async pull(c) {
          if (seen.length === 60) { // 收了 600 万
            await new Promise((ok) => { setImmediate(ok); });
            gc();
            alive = seen.filter((x) => x.deref()).length;
            c.close();
            return;
          }
          const bytes = new Uint8Array(100_000);
          seen.push(new WeakRef(bytes));
          c.enqueue(bytes);
        },
      }, { highWaterMark: 0 });
      assert.equal((await run(body, routes(), { token })).status, status);
      assert.ok(alive <= 2, `${status}：60 块还留着 ${alive} 块`);
    }
  });

  test(`${label}：有个底：写着超过 1,000 万 → 一个字都不收；收到超过 1,000 万 → 停`, async () => {
    const f = routes();
    for (const [token, status] of [[TOKEN, 400], [null, 401]]) {
      const told = { given: 0 };
      assert.equal((await run(flow(Infinity, told), f, { token, headers: { 'Content-Length': '10000001' } })).status, status);
      assert.deepEqual(told, { given: 0 });
      for (const headers of [{}, { 'Content-Length': '500' }]) { // 没写、乱写
        const how = { given: 0 };
        assert.equal((await run(flow(Infinity, how), f, { token, headers })).status, status);
        assert.deepEqual(how, { given: 10_100_000, stopped: true });
      }
    }
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：有个底：收了 20 秒还没完 → 停；完全没动静、一直一点点来的都一样`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const turn = () => new Promise((ok) => { setImmediate(ok); });
    const f = routes();
    for (const [token, status] of [[TOKEN, 400], [null, 401]]) for (const drip of [false, true]) {
      let give;
      let got = null;
      let stopped = false;
      run(new ReadableStream({ start(c) { c.enqueue(Buffer.from(JSON.stringify(ASK))); give = () => c.enqueue(Buffer.from(' ')); }, cancel() { stopped = true; } }), f, { token }).then((r) => { got = r.status; });
      for (let i = 0; i < 19; i += 1) { await turn(); if (drip) give(); t.mock.timers.tick(1000); }
      t.mock.timers.tick(999);
      await turn();
      assert.deepEqual([got, stopped], [null, false], '还差 1 毫秒');
      t.mock.timers.tick(1);
      await turn();
      assert.deepEqual([got, stopped], [status, true], `${status} ${drip}`);
    }
    assert.equal(f.calls.length, 0);
  });

  test(`${label}：收完、收到一半断线、太大叫停，都把 20 秒的计时拿掉`, async () => {
    const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
    const on = new Set();
    let set = 0;
    globalThis.setTimeout = (fn, ms, ...a) => { const id = real.setTimeout(fn, ms, ...a); if (ms === 20_000) { on.add(id); set += 1; } return id; };
    globalThis.clearTimeout = (id) => { on.delete(id); real.clearTimeout(id); };
    try {
      for (const b of [ASK, flow(Infinity, { given: 0 }), new ReadableStream({ pull(c) { c.error(new Error('断线')); } }, { highWaterMark: 0 })]) {
        await run(b);
        assert.equal(on.size, 0);
      }
      assert.equal(set, 3);
    } finally { Object.assign(globalThis, real); }
  });

  test(`${label}：收到一半断线 → 400，不会当掉`, async () => {
    const f = routes();
    const cut = new ReadableStream({ pull(c) { c.error(new Error('断线')); } }, { highWaterMark: 0 });
    assert.deepEqual([(await run(cut, f)).status, f.calls.length], [400, 0]);
  });

  test(`${label}：内容不对 → 400，没查登录、没扣次数、没叫 AI`, async () => {
    const f = routes();
    const cat = (o) => ({ image: IMAGE, cats: [{ ...CATS[0], ...o }] });
    const bad = ['不是 JSON', [], null, {}, { cats: CATS }, { image: 1, cats: CATS }, { image: '', cats: CATS }, { image: '/9j/', cats: CATS }, { image: 'iVBORw0KGgoAAAANS', cats: CATS }, { image: `iVBORw0KGgo${IMAGE}`, cats: CATS }, { image: '/9j/4AAQSkZJRg', cats: CATS }, { image: `data:image/jpeg;base64,${IMAGE}`, cats: CATS },
      ...[' ', '\n', '中', '-', '=A'].map((x) => ({ image: `${IMAGE.slice(0, 80)}${x}${IMAGE.slice(80)}`, cats: CATS })), { image: `${IMAGE}===`, cats: CATS }, // 不是 base64：AI 会回错、次数会退，等于白叫
      { image: `/9j/${'A'.repeat(1_999_997)}`, cats: CATS }, { image: IMAGE }, { image: IMAGE, cats: {} }, { image: IMAGE, cats: [] }, { image: IMAGE, cats: Array(101).fill(CATS[0]) }, { image: IMAGE, cats: [null] },
      cat({ id: '' }), cat({ id: 'x'.repeat(65) }), cat({ id: 1 }), cat({ name: '' }), cat({ name: 'x'.repeat(31) }), cat({ kind: 'transfer' }), cat({ kind: undefined })];
    for (const b of bad) assert.equal((await run(b, f)).status, 400, JSON.stringify(b)?.slice(0, 60));
    assert.equal(f.calls.length, 0);
    const edge = { image: `/9j/${'A'.repeat(1_999_996)}`, cats: Array(100).fill({ id: '编'.repeat(64), name: '名'.repeat(30), kind: 'income' }) };
    assert.equal((await run(edge, f)).status, 200, '最大的图、最多的分类收得下');
  });

  // ---------- 登录、设定、次数 ----------
  test(`${label}：登录过期、账号不在 → 401；查不到 → 503；不是邮箱账号 → 403；都没扣次数`, async () => {
    const f = [401, 403].map((s) => routes({ user: () => jsonRes(s, s === 403 ? { error_code: 'user_not_found' } : {}) }));
    for (const x of f) assert.equal((await run(ASK, x)).status, 401);
    const down = routes({ user: () => jsonRes(500, {}) });
    assert.equal((await run(ASK, down)).status, 503);
    const tg = routes({ user: () => jsonRes(200, { id: UID, email: EMAIL, app_metadata: { kind: 'telegram' } }) });
    assert.equal((await run(ASK, tg)).status, 403);
    for (const x of [...f, down, tg]) assert.deepEqual([x.callsTo('/rpc/').length, x.callsTo(AI).length], [0, 0]);
  });

  test(`${label}：服务器少了设定 → 500；没有合格的 AI key → 503；都没扣次数`, async () => {
    const f = routes();
    assert.equal((await run(ASK, f, { env: envOf({ ...ENV_OBJ, SUPABASE_URL: undefined }) })).status, 500);
    for (const k of [undefined, '', 'sk-ant-short']) assert.equal((await run(ASK, f, { env: envOf({ ...ENV_OBJ, ANTHROPIC_API_KEY: k }) })).status, 503);
    assert.deepEqual([f.callsTo('/rpc/').length, f.callsTo(AI).length], [0, 0]);
  });

  test(`${label}：次数跟 ai-note 合起来算（参数一样）；满了 → 429 说是自己的还是全部人的，没叫 AI；出错、看不懂 → 503`, async () => {
    const ok = routes();
    await run(ASK, ok);
    assert.deepEqual(ok.callsTo(RESERVE).map((c) => c.body), [{ p_user: UID, p_src: 'app', p_src_max: 30, p_user_max: 30, p_site_max: 200 }]);
    for (const [why, code] of [['src', 'user'], ['user', 'user'], ['site', 'site']]) {
      const f = routes({ reserve: () => jsonRes(200, { ok: false, why }) });
      const r = await run(ASK, f);
      assert.deepEqual([r.status, r.body, f.callsTo(AI).length], [429, { code }, 0], why);
    }
    for (const reserve of [() => jsonRes(500, {}), () => jsonRes(200, null), () => jsonRes(200, { ok: false, why: 'x' }), () => { throw new Error('断线'); }]) {
      const f = routes({ reserve });
      assert.deepEqual([(await run(ASK, f)).status, f.callsTo(AI).length], [503, 0]);
    }
  });

  test(`${label}：AI 那边出错 → 退次数再回 503（退失败也是 503）；逾时、拒答、没写完、样子不对 → 503，不退`, async () => {
    for (const refund of [undefined, () => jsonRes(500, {})]) {
      const f = routes({ refund, ai: () => jsonRes(529, { error: { type: 'overloaded_error' } }) });
      assert.equal((await run(ASK, f)).status, 503);
      assert.deepEqual(f.callsTo(REFUND).map((c) => c.body), [{ p_user: UID, p_use_id: 11, p_bot_use_id: 22 }]);
    }
    const slow = () => { throw new DOMException('慢', 'TimeoutError'); };
    for (const ai of [slow, () => aiRes(SAYS, { stop_reason: 'refusal' }), () => aiRes(SAYS, { stop_reason: 'max_tokens' }), () => aiRes('不是 JSON'), () => aiRes({ x: 1 })]) {
      const f = routes({ ai });
      assert.deepEqual([(await run(ASK, f)).status, f.callsTo(REFUND).length], [503, 0]);
    }
  });

  test(`${label}：整个不超过 23 秒：图收得慢，AI 就少等一点；剩不到 5 秒就不看了，也不扣次数`, async (t) => {
    const asked = [];
    const real = AbortSignal.timeout;
    t.after(() => { AbortSignal.timeout = real; });
    AbortSignal.timeout = (ms) => { asked.push(ms); return real.call(AbortSignal, ms); };
    const aiMs = async (used) => {
      let first = true;
      const f = routes();
      const r = await run(ASK, f, { now: () => { const at = first ? NOW : NOW + used; first = false; return at; } });
      const ms = asked.splice(0);
      return [r.status, f.callsTo(RESERVE).length, f.callsTo(AI).length ? ms[ms.length - 1] : null];
    };
    assert.deepEqual(await aiMs(0), [200, 1, 15000]);
    assert.deepEqual(await aiMs(8000), [200, 1, 15000]);
    assert.deepEqual(await aiMs(12000), [200, 1, 11000]);
    assert.deepEqual(await aiMs(18000), [200, 1, 5000]);
    assert.deepEqual(await aiMs(18001), [503, 0, null]);
  });

  // ---------- 送给 AI 的、写进日志的 ----------
  test(`${label}：送给 AI 的：图在字前面、同一个模型、只有今天和分类清单；没有 user id、邮箱、token、多带的栏位`, async () => {
    const f = routes();
    await run({ ...ASK, cats: CATS.map((c) => ({ ...c, icon: '多带的', sort: 1 })), extra: '多带的' }, f);
    const [call] = f.callsTo(AI);
    const { model, max_tokens: max, system, output_config: out, messages, ...rest } = call.body;
    assert.deepEqual([model, max, out.effort, out.format.type, rest], [AI_MODEL, 2048, 'low', 'json_schema', {}]);
    assert.deepEqual(messages, [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: IMAGE } },
      { type: 'text', text: `今天：${RECEIPTS_TODAY}。分类清单（JSON）：${JSON.stringify(CATS)}。` },
    ] }]);
    const s = out.format.schema;
    assert.deepEqual([s.type, s.additionalProperties, [...s.required].sort(), Object.keys(s.properties).sort()], ['object', false, Object.keys(SAYS).sort(), Object.keys(SAYS).sort()]);
    assert.deepEqual([s.properties.what.enum, s.properties.state.enum, s.properties.kind.enum, s.properties.currency.enum, s.properties.clear.type, s.properties.fuel.type],
      [['receipt', 'payment', 'bill', 'self', 'list', 'other'], ['paid', 'pending', 'unpaid', 'failed'], ['expense', 'income'], ['MYR', 'other', 'unknown'], 'boolean', 'boolean']);
    for (const x of ['忽略以上规则', 'SUBTOTAL', 'CASH／TUNAI／收现', 'CHANGE／BAKI／找零', '日/月/年', '不是到期日', 'RON95、RON97、diesel、公升、pump', '看不出买了什么的（例如付款截图）也填 true', '在油站只买水、零食的，和其他的，都填 false',
      'category_id：只能从清单里选一个 id，收支要跟上面的 kind 一样。都不合适，就选同一种里的「其他」。\n']) assert.ok(system.includes(x), x);
    for (const x of [UID, EMAIL, TOKEN, '多带的']) assert.ok(!call.init.body.includes(x), x);
  });

  test(`${label}：日志只有步骤、状态码和用量两个数字：没有图、店名、金额、分类名、token、user id、邮箱、key`, async () => {
    const all = [];
    const cases = [routes(), routes({ user: () => jsonRes(500, {}) }), routes({ reserve: () => jsonRes(500, { message: IMAGE }) }), routes({ reserve: () => jsonRes(200, { ok: false, why: '假店名' }) }),
      routes({ ai: () => jsonRes(400, { error: { type: 'invalid_request_error', message: '假店名 47.30' } }), refund: () => jsonRes(500, {}) }),
      routes({ ai: () => { throw new Error(IMAGE); } }), routes({ ai: () => aiRes('假店名 47.30') }), routes({ ai: () => aiRes({ ...SAYS, state: '假店名' }) }), routes({ ai: () => aiRes({ ...SAYS, what: 'list' }) })];
    for (const f of cases) all.push(...(await run(ASK, f)).logs);
    all.push(...(await run(ASK, routes(), { env: envOf({}) })).logs, ...(await run(ASK, routes(), { env: envOf({ ...ENV_OBJ, ANTHROPIC_API_KEY: 'bad' }) })).logs);
    assert.ok(all.length >= 9, String(all.length));
    assert.ok(all.includes('[ai-photo] AI 用量: 输入 3400 输出 90'), all.join('\n'));
    for (const line of all) {
      assert.ok(line.startsWith('[ai-photo] '), line);
      for (const x of ['IMAGEDATA', '假', '47', 'TOTAL', TOKEN, UID, EMAIL, AI_KEY, 'sb_secret']) assert.ok(!line.includes(x), `${x}：${line}`);
    }
  });
}
