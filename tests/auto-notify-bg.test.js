// Task 7：auto-notify 背景（anBackground）：AI 认出（认不出的通知）、bot 讯息、重试、403 暂停、notified、notice 上限。
// 直接叫 anBackground(job, ctx)（原始档与打包档都跑）；所有网络都是假的（fakeFetch，没设定的网址会 throw）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBoth, fakeFetch, jsonRes } from './helpers/edge-fn.js';
import { BOT_DEFAULT_CATEGORIES } from '../supabase/functions/_shared/bot-categories.ts';
import { botCleanMerchant } from '../supabase/functions/_shared/bot-extract.ts';

// 全是假的测试资料（假店名、假人名、假 uuid、假 telegram id、假 key）
const BASE = 'https://p.supabase.co';
const KEY = 'sb_secret_test';
const BOT = '1234567:FAKE-bot-token-for-tests-only_xx';
const AIKEY = 'sk-ant-' + 'fake'.repeat(10);
const UID = '44444444-4444-4444-8444-444444444444';
const TG = 7000000123;
const TXID = '55555555-5555-4555-8555-555555555555';
const PID = '66666666-6666-4666-8666-666666666666';
const OLDID = '77777777-7777-4777-8777-777777777777';
const NOW = Date.UTC(2026, 11, 1, 4, 0, 0) / 1000;     // 2026-12-01 12:00 马来西亚
const TODAY = '2026-12-01';
const YDAY = '2026-11-30';
const CATS = BOT_DEFAULT_CATEGORIES.map((c) => ({ ...c }));   // 餐饮 food、交通 transport…其他 other；工资 salary…其他收入 other_income

const UNK = 'You paid RM16.40 to FAKE KOPI';                    // 认不出、像付款
const TAIL = ' · TNG 自动';
// 用户 2026-12-02 定稿（逐字）：第 3 则提醒直接接这句；超限提醒
const MORE = '接下来再有看不懂的，我先不一则一则说了。';
const LIMIT_WARN = 'TNG 自动记账突然收到很多通知，有点不对劲。如果不是你弄的，到 App「自动记账」按「停用」。';

const TX = { id: TXID, kind: 'expense', amount_minor: 1640, category_id: 'other', occurred_on: TODAY, note: 'FAKE KOPI SDN BHD', deleted: false };
const PEND = { id: PID, kind: 'expense', amount_minor: 120000, category_id: 'other', occurred_on: TODAY, note: 'FAKE MART CITY' };
const OLD_TX = { id: OLDID, kind: 'expense', amount_minor: 1640, category_id: 'food', occurred_on: TODAY, note: '手动', deleted: false };

const recJob = (o = {}) => ({ kind: 'recorded', user: UID, tg: TG, eventId: 41, tx: TX, merchant: 'FAKE KOPI SDN BHD', ...o });
const askJob = (o = {}) => ({ kind: 'asked', user: UID, tg: TG, eventId: 42, reason: 'big', pending: PEND, similar: null, who: 'FAKE MART CITY', ...o });
const unkJob = (o = {}) => ({ kind: 'ai_unknown', user: UID, tg: TG, text: UNK, rmMinor: 1640, hash: 'a'.repeat(64), window: 172800, occurredOn: TODAY, ...o });
const noticeJob = (o = {}) => ({ kind: 'notice', user: UID, tg: TG, rmMinor: 1640, ...o });
const warnJob = () => ({ kind: 'limit_warn', tg: TG });

const aiOut = (o = {}) => ({ is_payment: true, kind: 'expense', currency: 'MYR', amount: '16.40', merchant: 'FAKE KOPI', category_id: 'food', date: '', ...o });
const aiReply = (data, extra = {}) => jsonRes(200, {
  model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(data) }], ...extra,
});
const aiTimeout = () => { const e = new Error('测试：逾时'); e.name = 'TimeoutError'; throw e; };
const askedRes = (u, i, b) => jsonRes(200, {
  status: 'asked', reason: 'big', similar: null, event_id: 43,
  pending: { id: PID, kind: b.p_kind, amount_minor: b.p_amount_minor, category_id: b.p_category_id, occurred_on: b.p_occurred_on, note: b.p_note },
});
const sendOk = () => jsonRes(200, { ok: true, result: { message_id: 77 } });
const tgErr = (status) => () => jsonRes(status, { ok: false, error_code: status, description: 'FAKE 描述' });

function routes(o = {}) {
  const rpc = (name, def) => [`/rpc/${name}`, o[name] ?? def];
  return fakeFetch([
    rpc('svc_auto_ai_reserve', () => jsonRes(200, { ok: true, use_id: 11, bot_use_id: 22 })),
    rpc('svc_auto_ai_refund', () => jsonRes(204)),
    rpc('svc_auto_category', () => jsonRes(200, AUTO_CAT())),
    rpc('svc_auto_record', askedRes),
    rpc('svc_auto_notified', () => jsonRes(204)),
    rpc('svc_auto_tg_blocked', () => jsonRes(204)),
    rpc('svc_auto_event', () => jsonRes(200, 1)),
    ['/sendMessage', o.send ?? sendOk],
    ['api.anthropic.com', o.ai ?? (() => aiReply(aiOut()))],
  ]);
}
// 依序回传：fn 列表用完就一直用最后一个
const seq = (...fns) => { let i = 0; return (...a) => fns[Math.min(i++, fns.length - 1)](...a); };

// sleep 是假的（不真的等）：记下要等几毫秒（f.waits），以及等的时候已经送了几次 sendMessage（f.waitAfter）
const ctxOf = (f, o = {}) => ({
  fetch: f, base: BASE, key: KEY, bot: BOT, aiKey: AIKEY, cats: CATS, today: TODAY, nowSec: () => NOW, user: UID, tg: TG, src: 'tng',
  sleep: async (ms) => {
    (f.waits ??= []).push(ms);
    (f.waitAfter ??= []).push(typeof f.callsTo === 'function' ? f.callsTo('/sendMessage').length : -1);
  },
  ...o,
});

async function quiet(fn) {
  const logs = [];
  const levels = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
  for (const k of Object.keys(orig)) console[k] = (...a) => { logs.push(a.map(String).join(' ')); levels.push(k); };
  try { return { r: await fn(), logs, levels }; } finally { Object.assign(console, orig); }
}

// 记下每次 AbortSignal.timeout 的毫秒数（每个 fetch 前刚好建一个，所以和 f.calls 一一对应）
async function withTimeouts(fn) {
  const orig = AbortSignal.timeout;
  const seen = [];
  AbortSignal.timeout = (ms) => { seen.push(ms); return orig.call(AbortSignal, ms); };
  try { await fn(); } finally { AbortSignal.timeout = orig; }
  return seen;
}

const sent = (f) => f.callsTo('/sendMessage').map((c) => c.body);
const texts = (f) => sent(f).map((b) => b.text);
const bodies = (f, name) => f.callsTo(`/rpc/${name}`).map((c) => c.body);
const aiCalls = (f) => f.callsTo('api.anthropic.com');
const eventKinds = (f) => bodies(f, 'svc_auto_event').map((b) => b.p_kind);
const kbRecorded = (id) => ({ inline_keyboard: [[{ text: '改分类', callback_data: `c:${id}` }, { text: '撤销', callback_data: `u:${id}` }]] });
const kbAsk = (id, yes) => ({ inline_keyboard: [[{ text: yes, callback_data: `y:${id}` }, { text: '不用', callback_data: `n:${id}` }]] });

// 日志不能有：原文、商家、名字、key、token、user id、telegram id、账目 id
const NEVER = ['FAKE', 'KOPI', 'MART', '支付', 'paid', '退款', '转账', AIKEY, KEY, BOT, UID, String(TG), TXID, PID, OLDID, 'api.telegram.org', '描述'];
function assertCleanLogs(logs, what) {
  const all = logs.join('\n');
  for (const s of NEVER) assert.ok(!all.includes(s), `${what}：日志不能含 ${String(s).slice(0, 12)}…`);
}

// ======================= 读原始码 =======================
const AN_SRC_CODE = readFileSync(new URL('../supabase/functions/auto-notify/index.ts', import.meta.url), 'utf8');
const TB_SRC_CODE = readFileSync(new URL('../supabase/functions/telegram-bot/index.ts', import.meta.url), 'utf8');
// TNG 付款的新分类名字：跟着 index.ts 的常数 AN_CAT_NAME（§6 Q6 换名字时只改常数）；找不到常数 → 空字串（用到的测试会红）
const AN_CAT_NAME = AN_SRC_CODE.match(/^const AN_CAT_NAME = '([^']+)';/m)?.[1] ?? '';
// svc_auto_category 的回传（已经建好、没删）：背景 AI 判成付款时才叫（r3 应该改 7）
const AUTO_CAT = () => ({ id: 'auto_tng', name: AN_CAT_NAME, kind: 'expense', sort: 6, deleted: false, created: false });
// 送 AI 的分类清单只能是这两个通用分类（r3 必须改 1、2）
const AI_CATS = [{ id: 'other', name: '其他', kind: 'expense' }, { id: 'other_income', name: '其他收入', kind: 'income' }];
// 切出一个顶层函数的原始码（从「async function 名字(」到下一个行首的「}」）；切不到就让测试红
function fnBody(name) {
  const start = AN_SRC_CODE.indexOf(`\nasync function ${name}(`);
  const end = AN_SRC_CODE.indexOf('\n}\n', start);
  assert.ok(start >= 0 && end > start, `切不到 ${name}`);
  return AN_SRC_CODE.slice(start, end);
}

test('原始码：AN_AI_USER_MAX、AN_AI_SITE_MAX 跟 telegram-bot 的 TB_AI_USER_MAX、TB_AI_SITE_MAX 数字相同', () => {
  const num = (code, name) => {
    const m = code.match(new RegExp(`^const ${name} = (\\d+);`, 'm'));
    assert.ok(m, `找不到 ${name}`);
    return Number(m[1]);
  };
  assert.equal(num(AN_SRC_CODE, 'AN_AI_USER_MAX'), num(TB_SRC_CODE, 'TB_AI_USER_MAX'));
  assert.equal(num(AN_SRC_CODE, 'AN_AI_SITE_MAX'), num(TB_SRC_CODE, 'TB_AI_SITE_MAX'));
  assert.equal(num(AN_SRC_CODE, 'AN_AI_USER_MAX'), 30);
  assert.equal(num(AN_SRC_CODE, 'AN_AI_SITE_MAX'), 200);
});

test('原始码：AI 那条路只用两个通用分类 AN_AI_CATS（送 AI、botCheckExtraction 两处），不碰 ctx.cats、不看 AI 回的 category_id（r3 必须改 1；修正第 1 轮 I-1「乙」）', () => {
  const ask = fnBody('anAskAi');
  const rec = fnBody('anRecognize');
  assert.match(ask, /aiBuildRequest\(\{ today: ctx\.today, cats: AN_AI_CATS, text \}\)/);
  assert.match(rec, /botCheckExtraction\(ai\.data, \{[^}]*cats: AN_AI_CATS \}\)/);
  assert.doesNotMatch(ask, /ctx\.cats/);
  assert.doesNotMatch(rec, /ctx\.cats/);
  // kind 一律取 AI 的 o.kind（不能取 check.draft.kind：找到分类时会被分类的收支盖掉）
  assert.match(rec, /o\.kind/);
  assert.doesNotMatch(rec, /draft\.kind/);
  // AI 回的 category_id 完全不看（主控 2026-12-03 裁定「乙」：找得到但收支相反也照收）
  assert.doesNotMatch(rec, /category_id/);
  // 对照：同一份原始码别的函数照样用 ctx.cats、category_id（确认切对了、doesNotMatch 不是空过）
  assert.match(fnBody('anBgUnknown'), /ctx\.cats/);
  assert.match(fnBody('anBgUnknown'), /category_id/);
});

test('原始码：TNG 专用分类同步段与背景共用 anAutoCat（只定义一次、叫两次；svc_auto_category 只出现一次，背景不抄一份检查）', () => {
  assert.equal(AN_SRC_CODE.split('anAutoCat(').length - 1, 3);
  assert.equal(AN_SRC_CODE.split("'svc_auto_category'").length - 1, 1);
});

// 修正第 1 轮 M-4：送 AI 的地方只有 anAskAi 一处（隐私测试守的就是这一处；多一个出口就可能送别的分类清单）
test('原始码：aiBuildRequest(、aiExtract( 在 auto-notify 各只出现 1 次，都在 anAskAi 里（修正第 1 轮 M-4）', () => {
  const ask = fnBody('anAskAi');
  for (const name of ['aiBuildRequest(', 'aiExtract(']) {
    assert.ok(AN_SRC_CODE.includes(name), `找不到 ${name}`);
    assert.equal(AN_SRC_CODE.split(name).length - 1, 1, name);
    assert.ok(ask.includes(name), `${name} 不在 anAskAi 里`);
  }
});

test('原始码：背景常数 AI 8000 毫秒、送讯息 5000 毫秒、最多试 3 次、TNG AI 10 次、提醒 3 则、尾巴', () => {
  assert.match(AN_SRC_CODE, /^const AN_AI_MS = 8000;/m);
  assert.match(AN_SRC_CODE, /^const AN_SEND_MS = 5000;/m);
  assert.match(AN_SRC_CODE, /^const AN_SEND_TRIES = 3;/m);
  assert.match(AN_SRC_CODE, /^const AN_AI_SRC_MAX = 10;/m);
  assert.match(AN_SRC_CODE, /^const AN_NOTICE_MAX = 3;/m);
  assert.match(AN_SRC_CODE, /^const AN_TAIL = ' · TNG 自动';/m);
});

for (const [label, mod] of await loadBoth('auto-notify')) {
  const go = async (job, f, o = {}) => {
    const { r, logs, levels } = await quiet(() => mod.anBackground(job, ctxOf(f, o)));
    assert.equal(r, undefined);
    assertCleanLogs(logs, JSON.stringify(job.kind));
    return { logs, levels };
  };

  // ======================= 已记 =======================

  test(`${label}：已记讯息逐字（含尾巴）＋［改分类］［撤销］、纯文字关预览、不引用讯息；notified true；没叫 AI`, async () => {
    const f = routes();
    await go(recJob(), f);
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL,
      link_preview_options: { is_disabled: true }, reply_markup: kbRecorded(TXID),
    }]);
    assert.ok(f.callsTo('/sendMessage')[0].url.endsWith(`/bot${BOT}/sendMessage`));
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: true }]);
    assert.equal(bodies(f, 'svc_auto_ai_reserve').length, 0);
    assert.equal(aiCalls(f).length, 0);
    assert.equal(eventKinds(f).length, 0);
  });

  // 结尾「 · TNG 自动」（用户 2026-12-03 Q7）：记进 TNG 专用分类（id auto_tng）而且名字没改过（trim 后等于 AN_CAT_NAME）
  // → 不加（分类名已经说了是 TNG）；其他一律加（记到「其他」、后备分类、改了名、别的分类刚好同名）
  const REMIT_TX = { ...TX, amount_minor: 2600, category_id: 'auto_tng', note: 'FAKE PERSON' };
  const autoCat = (name) => ({ id: 'auto_tng', kind: 'expense', name, sort: 6 });

  test(`${label}：TNG 付款记进专用分类（auto_tng、名字没改过）→ 已记讯息逐字「✅ 已记：〈AN_CAT_NAME〉 RM 26.00（FAKE PERSON）」不带结尾＋［改分类］［撤销］；没叫 AI`, async () => {
    assert.ok(AN_CAT_NAME.length > 0, '找不到 index.ts 的 AN_CAT_NAME 常数');   // 名字本身由 auto-notify.test.js 的原始码测试逐字锁住
    const f = routes();
    await go(recJob({ tx: REMIT_TX, merchant: 'FAKE PERSON' }), f,
      { cats: [...CATS, autoCat(AN_CAT_NAME)] });
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: `✅ 已记：${AN_CAT_NAME} RM 26.00（FAKE PERSON）`,
      link_preview_options: { is_disabled: true }, reply_markup: kbRecorded(TXID),
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: true }]);
    assert.equal(bodies(f, 'svc_auto_ai_reserve').length, 0);
    assert.equal(aiCalls(f).length, 0);
  });

  test(`${label}：结尾｜专用分类名字前后多了空白（trim 后等于 AN_CAT_NAME）→ 也不带结尾；不是今天的账照带日期`, async () => {
    let f = routes();
    await go(recJob({ tx: REMIT_TX }), f, { cats: [...CATS, autoCat(` ${AN_CAT_NAME} `)] });
    assert.deepEqual(texts(f), [`✅ 已记： ${AN_CAT_NAME}  RM 26.00（FAKE PERSON）`]);
    f = routes();
    await go(recJob({ tx: { ...REMIT_TX, occurred_on: YDAY } }), f, { cats: [...CATS, autoCat(AN_CAT_NAME)] });
    assert.deepEqual(texts(f), [`✅ 已记：${AN_CAT_NAME} RM 26.00（FAKE PERSON） · 11月30日`]);
  });

  test(`${label}：结尾｜TNG 付款记到「其他」（专用分类被删、新函数失败）或后备分类 → 照加结尾`, async () => {
    let f = routes();
    await go(recJob({ tx: { ...REMIT_TX, category_id: 'other' } }), f, { cats: [...CATS, autoCat(AN_CAT_NAME)] });
    assert.deepEqual(texts(f), ['✅ 已记：其他 RM 26.00（FAKE PERSON）' + TAIL]);
    f = routes();
    await go(recJob({ tx: { ...REMIT_TX, category_id: 'zz' } }), f, { cats: [{ id: 'zz', kind: 'expense', name: '杂项', sort: -1 }] });
    assert.deepEqual(texts(f), ['✅ 已记：杂项 RM 26.00（FAKE PERSON）' + TAIL]);
  });

  test(`${label}：结尾｜专用分类用户改了名 → 照加结尾；ctx.cats 找不到它（「未分类」）→ 也照加`, async () => {
    let f = routes();
    await go(recJob({ tx: REMIT_TX }), f, { cats: [...CATS, autoCat('假改过的名字')] });
    assert.deepEqual(texts(f), ['✅ 已记：假改过的名字 RM 26.00（FAKE PERSON）' + TAIL]);
    f = routes();
    await go(recJob({ tx: REMIT_TX }), f, { cats: CATS });
    assert.deepEqual(texts(f), ['✅ 已记：未分类 RM 26.00（FAKE PERSON）' + TAIL]);
  });

  test(`${label}：结尾｜别的分类（id 不是 auto_tng）刚好也叫 AN_CAT_NAME → 照加结尾（用 id 判断专用分类）`, async () => {
    const f = routes();
    await go(recJob({ tx: { ...REMIT_TX, category_id: 'c_fake1' } }), f,
      { cats: [...CATS, { id: 'c_fake1', kind: 'expense', name: AN_CAT_NAME, sort: 7 }] });
    assert.deepEqual(texts(f), [`✅ 已记：${AN_CAT_NAME} RM 26.00（FAKE PERSON）` + TAIL]);
  });

  test(`${label}：「已记」不写关键词（TNG 付款不套关键词；工作里多带了旧格式的 keyword 也不理）；不叫 AI`, async () => {
    const f = routes();
    await go(recJob({ tx: { ...TX, category_id: 'food' }, keyword: 'kopi' }), f);
    assert.deepEqual(texts(f), ['✅ 已记：餐饮 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    assert.equal(aiCalls(f).length, 0);
  });

  test(`${label}：账的日期照 tx.occurred_on、「今天」照 ctx.today（不是今天就带日期）`, async () => {
    const f = routes();
    await go(recJob({ tx: { ...TX, occurred_on: YDAY } }), f);
    assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD） · 11月30日' + TAIL]);
    const f2 = routes();
    await go(recJob({ tx: { ...TX, occurred_on: YDAY } }), f2, { today: YDAY });
    assert.deepEqual(texts(f2), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
  });

  test(`${label}：整体审核 M-2：分类读不到（ctx.cats 空的，U-2）→ 用内建分类的名字（other →「其他」、other_income →「其他收入」）；内建也没有才「未分类」`, async () => {
    let f = routes();
    await go(recJob(), f, { cats: [] });   // 同步段读不到分类时就是记在 'other'
    assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    f = routes();
    await go(recJob({ tx: { ...TX, kind: 'income', amount_minor: 30000, category_id: 'other_income', note: 'AH FAKE' } }), f, { cats: [] });
    assert.deepEqual(texts(f), ['✅ 已记收入：其他收入 +RM 300.00（AH FAKE）' + TAIL]);
    f = routes();
    await go(recJob({ tx: { ...TX, category_id: 'gone' } }), f, { cats: [] });
    assert.deepEqual(texts(f), ['✅ 已记：未分类 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    // 相似问句的旧账分类也一样
    f = routes();
    const p = { ...PEND, amount_minor: 1640, note: 'FAKE KOPI SDN BHD' };
    await go(askJob({ reason: 'similar', pending: p, similar: { ...OLD_TX, category_id: 'food' }, who: 'FAKE KOPI SDN BHD' }), f, { cats: [] });
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 16.40（FAKE KOPI SDN BHD）。今天已经有一笔差不多的账：餐饮 RM 16.40（手动）。还要记这一笔吗？']);
  });

  test(`${label}：分类读得到但找不到那个 id → 内建有就用内建的名字，内建也没有才「未分类」`, async () => {
    const cats = CATS.filter((c) => c.id !== 'other');
    let f = routes();
    await go(recJob(), f, { cats });
    assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    f = routes();
    await go(recJob({ tx: { ...TX, category_id: 'gone' } }), f, { cats });
    assert.deepEqual(texts(f), ['✅ 已记：未分类 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    // 自己改过名字的分类：用服务器的名字（ctx.cats 优先）
    f = routes();
    await go(recJob(), f, { cats: CATS.map((c) => (c.id === 'other' ? { ...c, name: '杂项' } : c)) });
    assert.deepEqual(texts(f), ['✅ 已记：杂项 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
  });

  // ======================= AI 占次数、退次数、用量 =======================
  // r3 方案 9 删了「已记」后叫 AI 猜分类（用途①）；原本挂在它下面、测 anAskAi 本身的这 4 条改用认不出（ai_unknown）那条路：
  // AI 用不了 → 改发「认不出」提醒（以前是照发原分类）
  const NOTICE_1640 = '有一则 RM 16.40 的 TNG 通知我看不懂，没记到，截图传给我就好。';

  test(`${label}：AI 回 HTTP 500／连不上 → 退次数（两个 id）、不记、改发提醒；refusal 不退`, async () => {
    for (const ai of [() => jsonRes(500, { error: { type: 'api_error' } }), () => { throw new Error('连不上'); }]) {
      const f = routes({ ai });
      await go(unkJob(), f);
      assert.deepEqual(bodies(f, 'svc_auto_ai_refund'), [{ p_user: UID, p_use_id: 11, p_bot_use_id: 22 }]);
      assert.equal(bodies(f, 'svc_auto_record').length, 0);
      assert.deepEqual(texts(f), [NOTICE_1640]);
    }
    const f = routes({ ai: () => jsonRes(200, { model: 'claude-haiku-5-5', stop_reason: 'refusal', content: [] }) });
    await go(unkJob(), f);
    assert.equal(bodies(f, 'svc_auto_ai_refund').length, 0);
    assert.deepEqual(texts(f), [NOTICE_1640]);
  });

  test(`${label}：reserve 回 why 'src'／'user'／'site'、出错、格式不对 → 不叫 AI、不退次数、不记、改发提醒`, async () => {
    for (const reserve of [
      () => jsonRes(200, { ok: false, why: 'src' }), () => jsonRes(200, { ok: false, why: 'user' }), () => jsonRes(200, { ok: false, why: 'site' }),
      () => jsonRes(500, {}), () => jsonRes(200, null), () => jsonRes(200, 'ok'),
    ]) {
      const f = routes({ svc_auto_ai_reserve: reserve });
      await go(unkJob(), f);
      assert.equal(bodies(f, 'svc_auto_ai_reserve').length, 1);
      assert.equal(aiCalls(f).length, 0);
      assert.equal(bodies(f, 'svc_auto_ai_refund').length, 0);
      assert.equal(bodies(f, 'svc_auto_record').length, 0);
      assert.deepEqual(texts(f), [NOTICE_1640]);
    }
  });

  test(`${label}：AI key 没设或不合格 → 不占次数、不叫 AI、不记、改发提醒`, async () => {
    for (const aiKey of [undefined, '', 'sk-ant-short', 'not-a-key-' + 'x'.repeat(40)]) {
      const f = routes();
      await go(unkJob(), f, { aiKey });
      assert.equal(bodies(f, 'svc_auto_ai_reserve').length, 0);
      assert.equal(aiCalls(f).length, 0);
      assert.equal(bodies(f, 'svc_auto_record').length, 0);
      assert.deepEqual(texts(f), [NOTICE_1640]);
    }
  });

  test(`${label}：AI 成功有 usage → console.log 一行「AI 用量」（只有两个数字）`, async () => {
    const f = routes({ ai: () => aiReply(aiOut(), { usage: { input_tokens: 321, output_tokens: 45 } }) });
    const r = await go(unkJob(), f);
    const i = r.logs.findIndex((l) => l.includes('AI 用量'));
    assert.ok(i >= 0, r.logs.join('\n'));
    assert.equal(r.levels[i], 'log');
    assert.equal(r.logs[i], '[auto-notify] AI 用量: 输入 321 输出 45');
  });

  // ======================= 先问 =======================

  test(`${label}：大额问句逐字＋［要记］［不用］；notified true`, async () => {
    const f = routes();
    await go(askJob(), f);
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '今天 TNG 付款 RM 1,200.00（FAKE MART CITY），金额比较大，要记吗？',
      link_preview_options: { is_disabled: true }, reply_markup: kbAsk(PID, '要记'),
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: true }]);
    assert.equal(aiCalls(f).length, 0);
  });

  test(`${label}：相似问句：分类名＝旧账的分类；similar null → 空分类名的句子；按钮［还要记］`, async () => {
    const p = { ...PEND, amount_minor: 1640, note: 'FAKE KOPI SDN BHD' };
    let f = routes();
    await go(askJob({ reason: 'similar', pending: p, similar: OLD_TX, who: 'FAKE KOPI SDN BHD' }), f);
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 16.40（FAKE KOPI SDN BHD）。今天已经有一笔差不多的账：餐饮 RM 16.40（手动）。还要记这一笔吗？']);
    assert.deepEqual(sent(f)[0].reply_markup, kbAsk(PID, '还要记'));
    f = routes();
    await go(askJob({ reason: 'similar', pending: p, similar: null, who: 'FAKE KOPI SDN BHD' }), f);
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 16.40（FAKE KOPI SDN BHD）。已经有一笔差不多的账。还要记这一笔吗？']);
    f = routes();
    await go(askJob({ reason: 'similar', pending: p, similar: { ...OLD_TX, category_id: 'gone', occurred_on: YDAY }, who: 'FAKE KOPI SDN BHD' }), f);
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 16.40（FAKE KOPI SDN BHD）。11月30日已经有一笔差不多的账：未分类 RM 16.40（手动）。还要记这一笔吗？']);
  });

  test(`${label}：转账问句逐字（+RM、名字）＋［要记］`, async () => {
    const f = routes();
    const p = { ...PEND, kind: 'income', amount_minor: 30000, category_id: 'other_income', note: 'AH FAKE' };
    await go(askJob({ reason: 'income', pending: p, who: 'AH FAKE' }), f);
    assert.deepEqual(texts(f), ['今天收到转账 +RM 300.00（AH FAKE），要记成收入吗？']);
    assert.deepEqual(sent(f)[0].reply_markup, kbAsk(PID, '要记'));
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: true }]);
  });

  test(`${label}：商家／名字是空的 → 不带括号；超过 30 字 → 截 30 字（显示前过 anShowName，同「AI 认出」）`, async () => {
    let f = routes();
    await go(askJob({ who: '' }), f);
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 1,200.00，金额比较大，要记吗？']);
    f = routes();
    await go(askJob({ who: 'FAKE' + 'X'.repeat(36) }), f);
    assert.deepEqual(texts(f), [`今天 TNG 付款 RM 1,200.00（FAKE${'X'.repeat(26)}），金额比较大，要记吗？`]);
  });

  test(`${label}：整体审核 M-6：大额、相似、转账问句的商家／名字显示前过 anShowName（@名字、/指令、网址字元拿掉）；不改存的备注`, async () => {
    const who = 'FAKE MART @x /start a.example';
    let f = routes();
    await go(askJob({ who }), f);
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 1,200.00（FAKE MART x start a example），金额比较大，要记吗？']);
    assert.deepEqual(f.calls.filter((c) => c.url.includes('/rpc/')).map((c) => c.url.split('/rpc/')[1]), ['svc_auto_notified'], '背景不改账');
    f = routes();
    const p = { ...PEND, amount_minor: 1640, note: who };
    await go(askJob({ reason: 'similar', pending: p, similar: OLD_TX, who }), f);
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 16.40（FAKE MART x start a example）。今天已经有一笔差不多的账：餐饮 RM 16.40（手动）。还要记这一笔吗？']);
    f = routes();
    const pi = { ...PEND, kind: 'income', amount_minor: 30000, category_id: 'other_income', note: 'AH FAKE @x /start a.example' };
    await go(askJob({ reason: 'income', pending: pi, who: 'AH FAKE @x /start a.example' }), f);
    assert.deepEqual(texts(f), ['今天收到转账 +RM 300.00（AH FAKE x start a example），要记成收入吗？']);
    // 清完是空的 → 不带括号
    f = routes();
    await go(askJob({ who: '@/#' }), f);
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 1,200.00，金额比较大，要记吗？']);
  });

  // ======================= 问句带日期（用户 2026-12-02） =======================
  // 日期放最前面：那笔的日期等于 ctx.today（现在的马来西亚日期）→「今天」，否则「M月D日」（月日不补零）。
  // 跨日：现在是 12-02、那笔是 12-01 →「12月1日」。
  const D2 = '2026-12-02';
  const D1 = '2026-12-01';

  test(`${label}：问句带日期｜大额：今天 →「今天 TNG 付款…」；那笔 12-01、现在 12-02 →「12月1日 TNG 付款…」；月日不补零`, async () => {
    let f = routes();
    await go(askJob({ pending: { ...PEND, occurred_on: D2 } }), f, { today: D2 });
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 1,200.00（FAKE MART CITY），金额比较大，要记吗？']);
    f = routes();
    await go(askJob({ pending: { ...PEND, occurred_on: D1 } }), f, { today: D2 });
    assert.deepEqual(texts(f), ['12月1日 TNG 付款 RM 1,200.00（FAKE MART CITY），金额比较大，要记吗？']);
    f = routes();
    await go(askJob({ pending: { ...PEND, occurred_on: '2026-11-05' } }), f, { today: D2 });
    assert.deepEqual(texts(f), ['11月5日 TNG 付款 RM 1,200.00（FAKE MART CITY），金额比较大，要记吗？']);
  });

  test(`${label}：问句带日期｜相似：开头跟那笔（pending）的日期，后面「今天／M月D日已经有…」跟旧账的日期`, async () => {
    const p = { ...PEND, amount_minor: 1640, note: 'FAKE KOPI SDN BHD' };
    let f = routes();
    await go(askJob({ reason: 'similar', pending: { ...p, occurred_on: D2 }, similar: { ...OLD_TX, occurred_on: D2 }, who: 'FAKE KOPI SDN BHD' }), f, { today: D2 });
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 16.40（FAKE KOPI SDN BHD）。今天已经有一笔差不多的账：餐饮 RM 16.40（手动）。还要记这一笔吗？']);
    f = routes();
    await go(askJob({ reason: 'similar', pending: { ...p, occurred_on: D1 }, similar: { ...OLD_TX, occurred_on: D1 }, who: 'FAKE KOPI SDN BHD' }), f, { today: D2 });
    assert.deepEqual(texts(f), ['12月1日 TNG 付款 RM 16.40（FAKE KOPI SDN BHD）。12月1日已经有一笔差不多的账：餐饮 RM 16.40（手动）。还要记这一笔吗？']);
  });

  test(`${label}：相似问句照定稿加「账」（只改 TNG）：逐字；旧账日期另外算；金额用旧账的；备注空的不带括号、超过 30 字截 30 加「…」；没有旧账 →「已经有一笔差不多的账。」`, async () => {
    const p = { ...PEND, amount_minor: 1640, note: 'FAKE KOPI' };
    const ask = (pendingDay, similar) => askJob({ reason: 'similar', pending: { ...p, occurred_on: pendingDay }, similar, who: 'FAKE KOPI' });
    const once = async (job) => { const f = routes(); await go(job, f, { today: D2 }); return texts(f); };
    // 用户定稿的例句（逐字）
    assert.deepEqual(await once(ask(D2, { ...OLD_TX, occurred_on: D2, note: '午餐' })),
      ['今天 TNG 付款 RM 16.40（FAKE KOPI）。今天已经有一笔差不多的账：餐饮 RM 16.40（午餐）。还要记这一笔吗？']);
    // 那笔是今天、旧账是前一天：各自算；金额是旧账的
    assert.deepEqual(await once(ask(D2, { ...OLD_TX, occurred_on: D1, amount_minor: 1650, note: '午餐' })),
      ['今天 TNG 付款 RM 16.40（FAKE KOPI）。12月1日已经有一笔差不多的账：餐饮 RM 16.50（午餐）。还要记这一笔吗？']);
    // 旧账备注空的 → 不带括号
    assert.deepEqual(await once(ask(D1, { ...OLD_TX, occurred_on: D1, note: '' })),
      ['12月1日 TNG 付款 RM 16.40（FAKE KOPI）。12月1日已经有一笔差不多的账：餐饮 RM 16.40。还要记这一笔吗？']);
    // 旧账备注 40 字 → 截 30 字加「…」；刚好 30 字 → 不截
    assert.deepEqual(await once(ask(D2, { ...OLD_TX, occurred_on: D2, note: 'FAKE' + 'X'.repeat(36) })),
      [`今天 TNG 付款 RM 16.40（FAKE KOPI）。今天已经有一笔差不多的账：餐饮 RM 16.40（FAKE${'X'.repeat(26)}…）。还要记这一笔吗？`]);
    assert.deepEqual(await once(ask(D2, { ...OLD_TX, occurred_on: D2, note: 'FAKE' + 'X'.repeat(26) })),
      [`今天 TNG 付款 RM 16.40（FAKE KOPI）。今天已经有一笔差不多的账：餐饮 RM 16.40（FAKE${'X'.repeat(26)}）。还要记这一笔吗？`]);
    // 没有旧账（只对上还没按的问句）
    assert.deepEqual(await once(ask(D1, null)), ['12月1日 TNG 付款 RM 16.40（FAKE KOPI）。已经有一笔差不多的账。还要记这一笔吗？']);
    assert.deepEqual(await once(ask(D2, null)), ['今天 TNG 付款 RM 16.40（FAKE KOPI）。已经有一笔差不多的账。还要记这一笔吗？']);
  });

  test(`${label}：问句带日期｜转账：「今天收到转账…」／「12月1日收到转账…」（日期和「收到」之间没有空格）`, async () => {
    const p = { ...PEND, kind: 'income', amount_minor: 30000, category_id: 'other_income', note: 'AH FAKE' };
    let f = routes();
    await go(askJob({ reason: 'income', pending: { ...p, occurred_on: D2 }, who: 'AH FAKE' }), f, { today: D2 });
    assert.deepEqual(texts(f), ['今天收到转账 +RM 300.00（AH FAKE），要记成收入吗？']);
    f = routes();
    await go(askJob({ reason: 'income', pending: { ...p, occurred_on: D1 }, who: 'AH FAKE' }), f, { today: D2 });
    assert.deepEqual(texts(f), ['12月1日收到转账 +RM 300.00（AH FAKE），要记成收入吗？']);
  });

  test(`${label}：问句带日期｜AI 认出：「今天有一则 TNG 通知…」／「12月1日有一则 TNG 通知…」（跟记进去的日期）`, async () => {
    let f = routes();
    await go(unkJob({ occurredOn: D2 }), f, { today: D2 });
    assert.equal(bodies(f, 'svc_auto_record')[0].p_occurred_on, D2);
    assert.deepEqual(texts(f), ['今天有一则 TNG 通知，看起来是付款 RM 16.40（FAKE KOPI），要记吗？']);
    f = routes();
    await go(unkJob({ occurredOn: D1 }), f, { today: D2 });
    assert.equal(bodies(f, 'svc_auto_record')[0].p_occurred_on, D1);
    assert.deepEqual(texts(f), ['12月1日有一则 TNG 通知，看起来是付款 RM 16.40（FAKE KOPI），要记吗？']);
  });

  test(`${label}：问句带日期｜「已记」讯息不变：今天不带日期、不是今天才在后面带「 · M月D日」`, async () => {
    let f = routes();
    await go(recJob({ tx: { ...TX, occurred_on: D2 } }), f, { today: D2 });
    assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    f = routes();
    await go(recJob({ tx: { ...TX, occurred_on: D1 } }), f, { today: D2 });
    assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD） · 12月1日' + TAIL]);
  });

  // ======================= AI 认出（ai_unknown） =======================
  // r3（用户 2026-12-03 Q9）：AI 只看得到两个通用分类；判成支出 → 记进 TNG 专用分类（背景这时才叫 svc_auto_category），
  // 判成收入 → 后备收入分类；一律先问。问句逐字照用户定稿。

  test(`${label}：AI 认出支出 → svc_auto_category → svc_auto_record(mode 'ask'、p_hash null、分类 auto_tng、日期 job.occurredOn) → 付款问句；notified true`, async () => {
    const f = routes();
    await go(unkJob({ occurredOn: YDAY }), f);
    assert.deepEqual(bodies(f, 'svc_auto_ai_reserve'), [{ p_user: UID, p_src: 'tng', p_src_max: 10, p_user_max: 30, p_site_max: 200 }]);
    const prompt = aiCalls(f)[0].body.messages[0].content[0].text;
    assert.ok(prompt.includes(JSON.stringify(UNK)) && prompt.includes(`今天：${TODAY}`));
    assert.deepEqual(bodies(f, 'svc_auto_record'), [{
      p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: null, p_window_sec: 172800, p_mode: 'ask', p_kind: 'expense',
      p_amount_minor: 1640, p_category_id: 'auto_tng', p_occurred_on: YDAY, p_note: 'FAKE KOPI', p_big_minor: 100000,
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_category'), [{ p_user: UID, p_id: 'auto_tng', p_name: AN_CAT_NAME, p_icon: 'phone' }]);
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '11月30日有一则 TNG 通知，看起来是付款 RM 16.40（FAKE KOPI），要记吗？',
      link_preview_options: { is_disabled: true }, reply_markup: kbAsk(PID, '要记'),
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 43, p_ok: true }]);
    assert.equal(eventKinds(f).length, 0);
  });

  test(`${label}：AI 认出收入 → 收钱问句「+RM」、后备收入分类、不建 TNG 分类；记账日期不跟文字里的「昨天」走（用 job.occurredOn）`, async () => {
    const text = 'FAKE 退款 RM5.00 已到账 昨天';
    const f = routes({ ai: () => aiReply(aiOut({ kind: 'income', amount: '5.00', merchant: 'FAKE', category_id: 'other_income' })) });
    await go(unkJob({ text, rmMinor: 500 }), f);
    const rec = bodies(f, 'svc_auto_record')[0];
    assert.equal(rec.p_kind, 'income');
    assert.equal(rec.p_category_id, 'other_income');
    assert.equal(rec.p_occurred_on, TODAY);
    assert.equal(rec.p_note, 'FAKE');
    assert.equal(bodies(f, 'svc_auto_category').length, 0);
    assert.deepEqual(texts(f), ['今天有一则 TNG 通知，看起来是收到钱 +RM 5.00（FAKE），要记成收入吗？']);
  });

  test(`${label}：AI 的商家不是原文的一段 → 备注空的、问句不带括号；是原文的一段但有网址 → 过 tngSafeNote`, async () => {
    for (const merchant of ['FAKE KOPI HQ', 'www.evil.example', 'fake kopi']) {
      const f = routes({ ai: () => aiReply(aiOut({ merchant })) });
      await go(unkJob(), f);
      assert.equal(bodies(f, 'svc_auto_record')[0].p_note, '', merchant);
      assert.deepEqual(texts(f), ['今天有一则 TNG 通知，看起来是付款 RM 16.40，要记吗？'], merchant);
    }
    const text = 'You paid RM16.40 to www.FAKE.example';
    const f = routes({ ai: () => aiReply(aiOut({ merchant: 'www.FAKE.example' })) });
    await go(unkJob({ text }), f);
    assert.equal(bodies(f, 'svc_auto_record')[0].p_note, 'FAKE.example');
  });

  test(`${label}：修正 4：「AI 认出」问句显示的商家再过 anShowName（@名字、/指令、网址字元拿掉）；存的备注照旧`, async () => {
    const text = 'You paid RM16.40 to @FAKE_KOPI /start www.FAKE.example';
    const f = routes({ ai: () => aiReply(aiOut({ merchant: '@FAKE_KOPI /start www.FAKE.example' })) });
    await go(unkJob({ text }), f);
    assert.equal(bodies(f, 'svc_auto_record')[0].p_note, '@FAKE_KOPI /start FAKE.example');
    assert.deepEqual(texts(f), ['今天有一则 TNG 通知，看起来是付款 RM 16.40（FAKEKOPI start FAKE example），要记吗？']);
    // 清完是空的 → 不带括号
    const f2 = routes({ ai: () => aiReply(aiOut({ merchant: '@/#' })) });
    await go(unkJob({ text: 'You paid RM16.40 to @/#' }), f2);
    assert.equal(bodies(f2, 'svc_auto_record')[0].p_note, '@/#');
    assert.deepEqual(texts(f2), ['今天有一则 TNG 通知，看起来是付款 RM 16.40，要记吗？']);
  });

  // 修正第 1 轮 I-1：「通用分类收支跟 AI 说的相反」不再算不合格（改成照收，见「收支跟分类相反也照收」）
  test(`${label}：AI 结果不合格 → 不记、不建分类、改发 notice：金额不在原文、数字在原文但不是 RM 金额、不是付款、外币`, async () => {
    const cases = [
      [UNK, aiOut({ amount: '99.00' })],
      ['You paid RM16.40 to FAKE 7 KOPI', aiOut({ amount: '7' })],
      [UNK, aiOut({ is_payment: false })],
      [UNK, aiOut({ currency: 'other' })],
      [UNK, 'food'],
    ];
    for (const [text, data] of cases) {
      const f = routes({ ai: () => aiReply(data) });
      await go(unkJob({ text }), f);
      const what = text + ' ' + JSON.stringify(data);
      assert.equal(bodies(f, 'svc_auto_record').length, 0, what);
      assert.equal(bodies(f, 'svc_auto_category').length, 0, what);
      assert.deepEqual(eventKinds(f), ['notice'], what);
      assert.deepEqual(texts(f), ['有一则 RM 16.40 的 TNG 通知我看不懂，没记到，截图传给我就好。'], what);
    }
  });

  test(`${label}：AI 用不了（没 key、reserve why src、reserve 出错、AI 逾时、AI 500）→ notice、不建分类；逾时不退、500 退`, async () => {
    const cases = [
      [{}, { aiKey: undefined }, 0, 0],
      [{ svc_auto_ai_reserve: () => jsonRes(200, { ok: false, why: 'src' }) }, {}, 0, 0],
      [{ svc_auto_ai_reserve: () => jsonRes(503, {}) }, {}, 0, 0],
      [{ ai: aiTimeout }, {}, 1, 0],
      [{ ai: () => jsonRes(500, {}) }, {}, 1, 1],
    ];
    for (const [o, c, nAi, nRefund] of cases) {
      const f = routes(o);
      await go(unkJob(), f, c);
      const what = Object.keys(o).join() + Object.keys(c).join();
      assert.equal(aiCalls(f).length, nAi, what);
      assert.equal(bodies(f, 'svc_auto_ai_refund').length, nRefund, what);
      assert.equal(bodies(f, 'svc_auto_record').length, 0, what);
      assert.equal(bodies(f, 'svc_auto_category').length, 0, what);
      assert.deepEqual(eventKinds(f), ['notice'], what);
      assert.equal(texts(f).length, 1, what);
    }
  });

  test(`${label}：AI 认出 record 回 gone → 照原因写 event（no_tg／paused／no_key 不写／其他 error）、不发讯息；dup → 什么都不做`, async () => {
    for (const [why, kinds] of [['no_tg', ['no_tg']], ['paused', ['paused']], ['no_key', []], ['weird', ['error']], [undefined, ['error']]]) {
      const f = routes({ svc_auto_record: () => jsonRes(200, why === undefined ? { status: 'gone' } : { status: 'gone', why }) });
      await go(unkJob(), f);
      assert.deepEqual(eventKinds(f), kinds, String(why));
      assert.equal(texts(f).length, 0, String(why));
      assert.equal(bodies(f, 'svc_auto_notified').length, 0);
    }
    const f = routes({ svc_auto_record: () => jsonRes(200, { status: 'dup' }) });
    await go(unkJob(), f);
    assert.equal(eventKinds(f).length, 0);
    assert.equal(texts(f).length, 0);
  });

  test(`${label}：修正 2：AI 认出 record 出错／格式不对 → event 'error'（等 1500 毫秒）再改发提醒（notice，4000 毫秒）`, async () => {
    const notice = '有一则 RM 16.40 的 TNG 通知我看不懂，没记到，截图传给我就好。';
    for (const record of [
      () => jsonRes(500, { code: '55P03' }), () => jsonRes(200, { status: 'asked' }), () => jsonRes(200, null),
      () => jsonRes(200, { status: 'weird' }), () => { throw new Error('连不上'); },
    ]) {
      const f = routes({ svc_auto_record: record });
      const seen = await withTimeouts(() => go(unkJob(), f));
      assert.deepEqual(eventKinds(f), ['error', 'notice']);
      assert.deepEqual(sent(f), [{ chat_id: TG, text: notice, link_preview_options: { is_disabled: true } }]);
      assert.equal(bodies(f, 'svc_auto_notified').length, 0);
      const iEv = f.calls.map((c, i) => [c, i]).filter(([c]) => c.url.includes('svc_auto_event')).map(([, i]) => i);
      assert.deepEqual(iEv.map((i) => seen[i]), [1500, 4000]);
    }
  });

  test(`${label}：修正 2：record 出错后的提醒照 notice 规则（第 3 则加句、第 4 则起不发；error event 写不进去也照发）`, async () => {
    const notice = '有一则 RM 16.40 的 TNG 通知我看不懂，没记到，截图传给我就好。';
    for (const [n, want] of [[3, [notice + MORE]], [4, []]]) {
      const f = routes({ svc_auto_record: () => jsonRes(500, {}), svc_auto_event: (u, i, b) => jsonRes(200, b.p_kind === 'notice' ? n : 1) });
      await go(unkJob(), f);
      assert.deepEqual(eventKinds(f), ['error', 'notice'], String(n));
      assert.deepEqual(texts(f), want, String(n));
    }
    const f = routes({ svc_auto_record: () => jsonRes(500, {}), svc_auto_event: (u, i, b) => (b.p_kind === 'error' ? jsonRes(500, {}) : jsonRes(200, 1)) });
    await go(unkJob(), f);
    assert.deepEqual(eventKinds(f), ['error', 'notice']);
    assert.deepEqual(texts(f), [notice]);
  });

  test(`${label}：AI 认出后 record 回 recorded（防御用）→ 发已记讯息＋结尾（记在餐饮）、notified`, async () => {
    const f = routes({ svc_auto_record: () => jsonRes(200, { status: 'recorded', tx: { ...TX, category_id: 'food', note: 'FAKE KOPI' }, event_id: 44 }) });
    await go(unkJob(), f);
    assert.deepEqual(texts(f), ['✅ 已记：餐饮 RM 16.40（FAKE KOPI）' + TAIL]);
    assert.deepEqual(sent(f)[0].reply_markup, kbRecorded(TXID));
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 44, p_ok: true }]);
  });

  test(`${label}：AI 认出的问句逐字（用户 2026-12-03 定稿）：付款「今天有一则 TNG 通知，看起来是付款 RM 26.00（ALI BIN ABU），要记吗？」；收钱「…看起来是收到钱 +RM 26.00（名字），要记成收入吗？」；按钮［要记］［不用］`, async () => {
    let f = routes({ ai: () => aiReply(aiOut({ amount: '26.00', merchant: 'ALI BIN ABU', category_id: 'other' })) });
    await go(unkJob({ text: 'Payment RM26.00 ALI BIN ABU', rmMinor: 2600 }), f);
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '今天有一则 TNG 通知，看起来是付款 RM 26.00（ALI BIN ABU），要记吗？',
      link_preview_options: { is_disabled: true }, reply_markup: kbAsk(PID, '要记'),
    }]);
    f = routes({ ai: () => aiReply(aiOut({ kind: 'income', amount: '26.00', merchant: '名字', category_id: 'other_income' })) });
    await go(unkJob({ text: '名字 转账 RM26.00 给你', rmMinor: 2600 }), f);
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '今天有一则 TNG 通知，看起来是收到钱 +RM 26.00（名字），要记成收入吗？',
      link_preview_options: { is_disabled: true }, reply_markup: kbAsk(PID, '要记'),
    }]);
  });

  test(`${label}：隐私（r3 必须改 2）：送 AI 的分类清单刚好是两个通用分类；整个请求不含自建分类名、不含 TNG 专用分类（ctx.cats 里有也一样）`, async () => {
    const WEIRD = ['ZQX 私人分类甲', '假秘密分类乙'];
    const cats = [...CATS,
      { id: 'c_weird1', kind: 'expense', name: WEIRD[0], sort: 7 },
      { id: 'c_weird2', kind: 'income', name: WEIRD[1], sort: 30 },
      { id: 'auto_tng', kind: 'expense', name: AN_CAT_NAME, sort: 6 }];
    const f = routes();
    await go(unkJob(), f, { cats });
    assert.equal(aiCalls(f).length, 1);
    const body = aiCalls(f)[0].body;
    const m = body.messages[0].content[0].text.match(/分类清单（JSON）：(\[.*?\])。/);
    assert.ok(m, '找不到分类清单');
    assert.deepEqual(JSON.parse(m[1]), AI_CATS);
    const all = JSON.stringify(body);
    assert.ok(AN_CAT_NAME.length > 0, '找不到 AN_CAT_NAME');
    // 内建分类也是用户的分类（可能改过名）：名字、id 都不送（「工资」不能拿来查：AI 固定说明里本来就有这两个字）
    for (const w of [...WEIRD, 'c_weird1', 'c_weird2', AN_CAT_NAME, 'auto_tng', '餐饮', '交通', 'transport', 'salary']) {
      assert.ok(!all.includes(w), `AI 请求不能含 ${w}`);
    }
    // 对照：同一份请求里有通知原文（确认看的是送出去的那一份）
    assert.ok(all.includes('FAKE KOPI'));
    // ctx.cats 照样拿来挑分类、写讯息（这次记进 TNG 专用分类）
    assert.equal(bodies(f, 'svc_auto_record')[0].p_category_id, 'auto_tng');
  });

  // AI 选的通用分类（r3 应该改 4；修正第 1 轮 I-1 改「乙」）：AI 回的 category_id 完全不看——找到、找不到（空字串、乱填、
  // 用户分类的 id）、找得到但收支相反，都照收、收支用 AI 说的 kind
  const PAY_Q = '今天有一则 TNG 通知，看起来是付款 RM 16.40（FAKE KOPI），要记吗？';
  const INC_Q = '今天有一则 TNG 通知，看起来是收到钱 +RM 16.40（FAKE KOPI），要记成收入吗？';

  test(`${label}：AI 选的通用分类｜找到而且收支一致 → 照收（其他＋支出 → 付款问句、TNG 分类；其他收入＋收入 → 收钱问句、其他收入）`, async () => {
    let f = routes({ ai: () => aiReply(aiOut({ category_id: 'other', kind: 'expense' })) });
    await go(unkJob(), f);
    assert.deepEqual(bodies(f, 'svc_auto_record').map((b) => [b.p_kind, b.p_category_id]), [['expense', 'auto_tng']]);
    assert.deepEqual(texts(f), [PAY_Q]);
    f = routes({ ai: () => aiReply(aiOut({ category_id: 'other_income', kind: 'income' })) });
    await go(unkJob(), f);
    assert.deepEqual(bodies(f, 'svc_auto_record').map((b) => [b.p_kind, b.p_category_id]), [['income', 'other_income']]);
    assert.deepEqual(texts(f), [INC_Q]);
  });

  test(`${label}：AI 选的通用分类｜找不到（空字串、乱填、用户分类的 id）→ 照收，收支用 AI 说的 kind`, async () => {
    for (const [category_id, kind] of [['', 'expense'], ['nope', 'expense'], ['salary', 'expense'], ['', 'income'], ['food', 'income']]) {
      const f = routes({ ai: () => aiReply(aiOut({ category_id, kind })) });
      await go(unkJob(), f);
      const what = `${category_id}／${kind}`;
      assert.deepEqual(bodies(f, 'svc_auto_record').map((b) => [b.p_kind, b.p_category_id]),
        [[kind, kind === 'expense' ? 'auto_tng' : 'other_income']], what);
      assert.deepEqual(texts(f), [kind === 'expense' ? PAY_Q : INC_Q], what);
    }
  });

  // 修正第 1 轮 I-1（主控 2026-12-03 裁定「乙」，取代方案第 4 条「丙」）：AI 回的 category_id 完全不看，收支只用 AI 说的 kind。
  // 理由：AI 固定说明叫它「都不合适就选『其他』」，退款／回赠很可能回 income＋other；这条路一律先问、问句写明方向
  test(`${label}：AI 选的通用分类｜收支跟分类相反也照收（乙）：收入＋其他 → 收钱问句、后备收入分类、不建 TNG 分类；支出＋其他收入 → 付款问句、TNG 分类`, async () => {
    let f = routes({ ai: () => aiReply(aiOut({ category_id: 'other', kind: 'income' })) });
    await go(unkJob(), f);
    assert.deepEqual(bodies(f, 'svc_auto_record').map((b) => [b.p_mode, b.p_kind, b.p_category_id]), [['ask', 'income', 'other_income']]);
    assert.equal(bodies(f, 'svc_auto_category').length, 0);
    assert.deepEqual(texts(f), [INC_Q]);
    assert.deepEqual(sent(f)[0].reply_markup, kbAsk(PID, '要记'));
    f = routes({ ai: () => aiReply(aiOut({ category_id: 'other_income', kind: 'expense' })) });
    await go(unkJob(), f);
    assert.deepEqual(bodies(f, 'svc_auto_record').map((b) => [b.p_mode, b.p_kind, b.p_category_id]), [['ask', 'expense', 'auto_tng']]);
    assert.equal(bodies(f, 'svc_auto_category').length, 1);
    assert.deepEqual(texts(f), [PAY_Q]);
    assert.deepEqual(sent(f)[0].reply_markup, kbAsk(PID, '要记'));
  });

  // 背景建 TNG 专用分类（r3 应该改 7）：AI 判成支出之后、svc_auto_record 之前；同步段的 anAutoCat 共用
  test(`${label}：背景建分类｜顺序 ai_reserve → AI → svc_auto_category → svc_auto_record → sendMessage`, async () => {
    const f = routes();
    await go(unkJob(), f);
    const order = f.calls.map((c) => (c.url.includes('anthropic') ? 'AI' : c.url.includes('/sendMessage') ? 'send' : c.url.split('/rpc/')[1]));
    assert.deepEqual(order, ['svc_auto_ai_reserve', 'AI', 'svc_auto_category', 'svc_auto_record', 'send', 'svc_auto_notified']);
  });

  test(`${label}：背景建分类｜新分类补进 ctx.cats（第一次建）→ 防御分支的「已记」写得出名字、名字没改过不加结尾；读到的已经有（改过名）→ 用读到的、不重复`, async () => {
    const recAuto = () => jsonRes(200, { status: 'recorded', tx: { ...TX, category_id: 'auto_tng', note: 'FAKE KOPI' }, event_id: 44 });
    let f = routes({ svc_auto_record: recAuto });
    await go(unkJob(), f, { cats: CATS });
    assert.deepEqual(texts(f), [`✅ 已记：${AN_CAT_NAME} RM 16.40（FAKE KOPI）`]);
    f = routes({ svc_auto_record: recAuto });
    await go(unkJob(), f, { cats: [...CATS, { id: 'auto_tng', kind: 'expense', name: '假改过的名字', sort: 12 }] });
    assert.deepEqual(texts(f), ['✅ 已记：假改过的名字 RM 16.40（FAKE KOPI）' + TAIL]);
  });

  test(`${label}：背景建分类｜AI 说收入、AI 不合格、AI 用不了、reserve 满了 → svc_auto_category 0 次`, async () => {
    const cases = [
      [{ ai: () => aiReply(aiOut({ kind: 'income', category_id: 'other_income' })) }, {}, 1],
      [{ ai: () => aiReply(aiOut({ amount: '99.00' })) }, {}, 0],
      [{ ai: () => aiReply(aiOut({ is_payment: false })) }, {}, 0],
      [{ ai: aiTimeout }, {}, 0],
      [{}, { aiKey: undefined }, 0],
      [{ svc_auto_ai_reserve: () => jsonRes(200, { ok: false, why: 'user' }) }, {}, 0],
    ];
    for (const [o, c, nRecord] of cases) {
      const f = routes(o);
      await go(unkJob(), f, c);
      const what = Object.keys(o).join() + Object.keys(c).join() + nRecord;
      assert.equal(bodies(f, 'svc_auto_category').length, 0, what);
      assert.equal(bodies(f, 'svc_auto_record').length, nRecord, what);
    }
  });

  test(`${label}：背景建分类｜回 deleted／出错／逾时／格式不对 → 记到后备分类（「其他」；「其他」也删了 → 第一个支出分类）、照样先问；日志只记 rpc 固定文字（deleted 不记）`, async () => {
    const timeout = () => { const e = new Error('FAKE 逾时'); e.name = 'TimeoutError'; throw e; };
    const cases = [
      ['deleted', () => jsonRes(200, { ...AUTO_CAT(), deleted: true }), []],
      ['500', () => jsonRes(500, { code: '55P03' }), ['[auto-notify] auto_category: rpc svc_auto_category 失败：HTTP 500']],
      ['逾时', timeout, ['[auto-notify] auto_category: rpc svc_auto_category 失败：TimeoutError']],
      ['收支不对', () => jsonRes(200, { ...AUTO_CAT(), kind: 'income' }), ['[auto-notify] auto_category: rpc svc_auto_category 失败：回传格式不对']],
      ['空的', () => new Response('', { status: 200 }), ['[auto-notify] auto_category: rpc svc_auto_category 失败：回传内容是空的']],
    ];
    for (const [what, cat, logs] of cases) {
      for (const [cats, want] of [[CATS, 'other'], [CATS.filter((c) => c.id !== 'other'), 'food']]) {
        const f = routes({ svc_auto_category: cat });
        const r = await go(unkJob(), f, { cats });
        assert.equal(bodies(f, 'svc_auto_category').length, 1, what);
        assert.deepEqual(bodies(f, 'svc_auto_record').map((b) => [b.p_mode, b.p_kind, b.p_category_id]), [['ask', 'expense', want]], what);
        assert.deepEqual(texts(f), [PAY_Q], what);
        assert.deepEqual(sent(f)[0].reply_markup, kbAsk(PID, '要记'), what);
        assert.deepEqual(r.logs, logs, what);
      }
    }
  });

  test(`${label}：AI 认出 来源用 ctx.src（reserve、record、event 都是）`, async () => {
    let f = routes();
    await go(unkJob(), f, { src: 'tngx' });
    assert.equal(bodies(f, 'svc_auto_ai_reserve')[0].p_src, 'tngx');
    assert.equal(bodies(f, 'svc_auto_record')[0].p_src, 'tngx');
    f = routes({ svc_auto_ai_reserve: () => jsonRes(200, { ok: false, why: 'src' }) });
    await go(unkJob(), f, { src: 'tngx' });
    assert.equal(bodies(f, 'svc_auto_event')[0].p_src, 'tngx');
  });

  // ======================= 认不出的提醒（notice） =======================

  test(`${label}：notice 第 1、2 则照发；第 3 则加一句；第 4 则起不发（只记 event）`, async () => {
    const base = '有一则 RM 16.40 的 TNG 通知我看不懂，没记到，截图传给我就好。';
    for (const [n, want] of [[1, [base]], [2, [base]], [3, [base + MORE]], [4, []], [9, []]]) {
      const f = routes({ svc_auto_event: () => jsonRes(200, n) });
      await go(noticeJob(), f);
      assert.deepEqual(bodies(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'notice', p_src_raw: null }], String(n));
      assert.deepEqual(texts(f), want, String(n));
      if (want.length) {
        assert.deepEqual(sent(f)[0], { chat_id: TG, text: want[0], link_preview_options: { is_disabled: true } });
      }
      assert.equal(bodies(f, 'svc_auto_notified').length, 0);
    }
  });

  test(`${label}：notice 金额照 job.rmMinor（千分位）；event 写不进去 → 照发（不加句）`, async () => {
    let f = routes();
    await go(noticeJob({ rmMinor: 123456 }), f);
    assert.deepEqual(texts(f), ['有一则 RM 1,234.56 的 TNG 通知我看不懂，没记到，截图传给我就好。']);
    for (const event of [() => jsonRes(500, {}), () => jsonRes(200, 'x'), () => new Response('', { status: 200 })]) {
      f = routes({ svc_auto_event: event });
      await go(noticeJob(), f);
      assert.deepEqual(texts(f), ['有一则 RM 16.40 的 TNG 通知我看不懂，没记到，截图传给我就好。']);
    }
  });

  // ======================= 超过次数提醒 =======================

  test(`${label}：limit_warn → 发提醒句（没有按钮）、不写 event、不叫 notified`, async () => {
    const f = routes();
    await go(warnJob(), f);
    assert.deepEqual(sent(f), [{ chat_id: TG, text: LIMIT_WARN, link_preview_options: { is_disabled: true } }]);
    assert.equal(eventKinds(f).length, 0);
    assert.equal(bodies(f, 'svc_auto_notified').length, 0);
  });

  // ======================= 送讯息：重试、403、notified =======================

  test(`${label}：sendMessage 500、500、200 → 试 3 次、notified true`, async () => {
    const f = routes({ send: seq(tgErr(500), tgErr(500), sendOk) });
    await go(recJob(), f);
    assert.equal(sent(f).length, 3);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: true }]);
    // 修正 1：第 2 次前等 1000、第 3 次前等 2000（等的时候已送 1、2 次）
    assert.deepEqual(f.waits, [1000, 2000]);
    assert.deepEqual(f.waitAfter, [1, 2]);
  });

  test(`${label}：修正 1：第一次就送成 → 不等；只重试一次 → 只等 1000`, async () => {
    let f = routes();
    await go(recJob(), f);
    assert.equal(f.waits, undefined);
    f = routes({ send: seq(tgErr(503), sendOk) });
    await go(recJob(), f);
    assert.deepEqual(f.waits, [1000]);
    assert.deepEqual(f.waitAfter, [1]);
  });

  test(`${label}：暂时失败（429、5xx、连不上）最多试 3 次，都失败 → notified false；成功就停`, async () => {
    for (const [send, n, ok, waits] of [
      [tgErr(502), 3, false, [1000, 2000]], [tgErr(429), 3, false, [1000, 2000]], [() => { throw new Error('连不上'); }, 3, false, [1000, 2000]],
      [seq(tgErr(429), sendOk), 2, true, [1000]], [seq(() => { throw new Error('x'); }, sendOk), 2, true, [1000]],
      [seq(tgErr(503), tgErr(500), tgErr(500), sendOk), 3, false, [1000, 2000]],
    ]) {
      const f = routes({ send });
      await go(askJob(), f);
      assert.equal(sent(f).length, n);
      assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: ok }]);
      assert.equal(bodies(f, 'svc_auto_tg_blocked').length, 0);
      assert.deepEqual(f.waits, waits, '修正 1：重试前要等');
    }
  });

  test(`${label}：403（bot 被封锁）→ 不重试、svc_auto_tg_blocked、notified false`, async () => {
    const f = routes({ send: tgErr(403) });
    await go(recJob(), f);
    assert.equal(sent(f).length, 1);
    assert.equal(f.waits, undefined, '不重试就不等');
    assert.deepEqual(bodies(f, 'svc_auto_tg_blocked'), [{ p_user: UID }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: false }]);
  });

  test(`${label}：403 在问句、notice、limit_warn 也暂停钥匙`, async () => {
    for (const job of [askJob(), noticeJob(), warnJob(), unkJob()]) {
      const f = routes({ send: tgErr(403) });
      await go(job, f);
      assert.equal(sent(f).length, 1, job.kind);
      assert.deepEqual(bodies(f, 'svc_auto_tg_blocked'), [{ p_user: UID }], job.kind);
    }
  });

  test(`${label}：400／401／404 → 不重试、不暂停、notified false`, async () => {
    for (const st of [400, 401, 404]) {
      const f = routes({ send: tgErr(st) });
      await go(recJob(), f);
      assert.equal(sent(f).length, 1, String(st));
      assert.equal(f.waits, undefined, '不重试就不等');
      assert.equal(bodies(f, 'svc_auto_tg_blocked').length, 0);
      assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: false }]);
    }
  });

  test(`${label}：bot token 没设或不合格 → 不送、notified false`, async () => {
    for (const bot of [undefined, 'bad-token']) {
      const f = routes();
      await go(recJob(), f, { bot });
      assert.equal(sent(f).length, 0);
      assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: false }]);
    }
  });

  test(`${label}：逾时：AI 8000、送讯息 5000、rpc 4000 毫秒（认不出那条路：占次数、AI、记账、送讯息、notified）`, async () => {
    const f = routes();
    const seen = await withTimeouts(() => go(unkJob(), f));
    assert.equal(seen.length, f.calls.length);
    f.calls.forEach((c, i) => {
      const want = c.url.includes('anthropic') ? 8000 : c.url.includes('/sendMessage') ? 5000 : 4000;
      assert.equal(seen[i], want, c.url.replace(BOT, 'BOT'));
    });
    assert.ok(f.calls.some((c) => c.url.includes('anthropic')) && f.calls.some((c) => c.url.includes('sendMessage')));
    assert.ok(f.calls.some((c) => c.url.includes('svc_auto_record')) && f.calls.some((c) => c.url.includes('svc_auto_ai_reserve')));
    assert.ok(f.calls.some((c) => c.url.includes('svc_auto_category')), '背景建分类也是 4000');
  });

  // ======================= 永不 throw、日志 =======================

  test(`${label}：任何 rpc throw／回 500 都不往外丢（每一种 job）`, async () => {
    const boom = () => { throw new Error('FAKE KOPI boom'); };
    const all = (h) => routes({
      svc_auto_ai_reserve: h, svc_auto_ai_refund: h, svc_auto_category: h, svc_auto_record: h,
      svc_auto_notified: h, svc_auto_tg_blocked: h, svc_auto_event: h,
    });
    for (const h of [boom, () => jsonRes(500, {})]) {
      for (const job of [recJob(), askJob(), unkJob(), noticeJob(), warnJob()]) {
        const f = all(h);
        await go(job, f);            // go 会确认回 undefined、没 throw
      }
      // 送讯息也失败（403 → tg_blocked 也失败）
      await go(recJob(), routes({ send: tgErr(403), svc_auto_tg_blocked: h, svc_auto_notified: h }));
    }
  });

  test(`${label}：fetch 本身同步 throw、ctx 或 job 坏掉 → 照样不 throw`, async () => {
    const f = () => { throw new Error('FAKE sync'); };
    for (const job of [recJob(), askJob(), unkJob(), noticeJob(), warnJob()]) {
      const { r } = await quiet(() => mod.anBackground(job, ctxOf(f)));
      assert.equal(r, undefined);
    }
    for (const [job, ctx] of [[null, ctxOf(routes())], [recJob(), null], [{ kind: 'recorded' }, ctxOf(routes())], [{ kind: '???' }, ctxOf(routes())]]) {
      const { r, logs } = await quiet(() => mod.anBackground(job, ctx));
      assert.equal(r, undefined);
      assertCleanLogs(logs, '坏掉');
    }
    // 意外错误的讯息带了原文：最外层只记「背景: 失败」，不记错误内容
    const evil = { kind: 'recorded', get tx() { throw new Error('FAKE KOPI 支付 RM16.40'); } };
    const { r, logs } = await quiet(() => mod.anBackground(evil, ctxOf(routes())));
    assert.equal(r, undefined);
    assert.deepEqual(logs, ['[auto-notify] 背景: 失败']);
  });

  test(`${label}：notified 写不进去 → 只记 notified 这一步（讯息已送出）`, async () => {
    const f = routes({ svc_auto_notified: () => jsonRes(500, {}) });
    const r = await go(recJob(), f);
    assert.equal(texts(f).length, 1);
    assert.deepEqual(r.logs, ['[auto-notify] notified: rpc svc_auto_notified 失败：HTTP 500']);
  });

  test(`${label}：日志不含原文、商家、名字、key、id（各种出错路径一起收）`, async () => {
    const allLogs = [];
    const scenarios = [
      [unkJob(), { ai: () => jsonRes(500, { error: { type: 'api_error', message: 'FAKE KOPI' } }) }],
      [unkJob(), { ai: aiTimeout }],
      [unkJob(), { svc_auto_ai_reserve: () => jsonRes(200, { ok: false, why: 'FAKE KOPI' }) }],
      [unkJob(), { svc_auto_record: () => jsonRes(500, {}) }],
      [unkJob(), { svc_auto_category: () => jsonRes(500, { message: 'FAKE KOPI' }) }],
      [unkJob(), { svc_auto_record: () => jsonRes(200, { status: 'gone', why: 'FAKE KOPI' }) }],
      [askJob({ reason: 'income', who: 'AH FAKE' }), { send: tgErr(403) }],
      [noticeJob(), { send: tgErr(502), svc_auto_event: () => jsonRes(500, {}) }],
      [recJob(), { svc_auto_notified: () => { throw new Error('FAKE KOPI'); } }],
    ];
    for (const [job, o] of scenarios) {
      const f = routes(o);
      const r = await go(job, f);       // go 每次都检查
      allLogs.push(...r.logs);
    }
    assert.ok(allLogs.length >= scenarios.length, '每种出错都要有日志');
    assertCleanLogs(allLogs, '全部');
  });

  // ======================= Apple Pay（第一批 Task 4：背景讯息照来源，设计附录 A 逐字） =======================
  // ctx.src 'applepay' → Apple Pay 的句子；TNG 的句子、notice 形状（没有 msg）、超限那句都不变（上面的测试照旧）。
  // 全是假店名、假卡名：备注「FAKE SHELL · FAKEBANK」＝店名 · 卡名（用户答 A4）
  const AP = { src: 'applepay' };
  const AP_NOTE = 'FAKE SHELL · FAKEBANK';
  const AP_CAT_NAME = 'Apple Pay 自动';
  const AP_TAIL = ' · Apple Pay 自动';
  const apCat = (name) => ({ id: 'auto_applepay', kind: 'expense', name, sort: 7 });
  const AP_PEND = { ...PEND, category_id: 'auto_applepay', note: AP_NOTE };          // 1,200.00（大额）
  const AP_PEND_S = { ...AP_PEND, amount_minor: 4315 };                              // 43.15
  const AP_TX = { ...TX, amount_minor: 4315, category_id: 'auto_applepay', note: AP_NOTE };
  // 提醒：照 Task 3 同步段交出来的形状（退款带金额；外币、看不懂 rmMinor 是 null，外币另带 amountText）
  const apRefund = (o = {}) => noticeJob({ rmMinor: 4315, msg: 'applepay_refund', ...o });
  const apForeign = (o = {}) => noticeJob({ rmMinor: null, msg: 'applepay_foreign', amountText: 'SGD 10.00', ...o });
  const apUnclear = (o = {}) => noticeJob({ rmMinor: null, msg: 'applepay_unclear', ...o });
  const AP_REFUND_Q = '有一则 RM 43.15 的 Apple Pay 退款通知，我没记，要的话自己记一下。';
  const AP_FOREIGN_Q = '有一则 SGD 10.00 的 Apple Pay 付款不是马币，我没记，要的话自己记一下。';
  const AP_UNCLEAR_Q = '有一则 Apple Pay 通知我看不懂，没记到，截图传给我就好。';
  const AP_LIMIT_WARN = 'Apple Pay 自动记账突然收到很多通知，有点不对劲。如果不是你弄的，到 App「自动记账」按「停用」。';
  // 第 3 则提醒的结尾（用户 12-14 答第 14 题，12-21 改字：只改 Apple Pay；TNG 照旧 MORE）
  const AP_MORE = '24 小时内再有这类通知，我就先不一则一则说了。';

  test(`${label}：Apple Pay：大额问句逐字「今天 Apple Pay 付款 RM 1,200.00（店名 · 卡名），金额比较大，要记吗？」＋［要记］［不用］；不是今天带「M月D日」；店名空的不带括号；notified true`, async () => {
    let f = routes();
    await go(askJob({ pending: AP_PEND, who: AP_NOTE }), f, AP);
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '今天 Apple Pay 付款 RM 1,200.00（FAKE SHELL · FAKEBANK），金额比较大，要记吗？',
      link_preview_options: { is_disabled: true }, reply_markup: kbAsk(PID, '要记'),
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: true }]);
    assert.equal(aiCalls(f).length, 0);
    assert.equal(eventKinds(f).length, 0);
    f = routes();
    await go(askJob({ pending: { ...AP_PEND, occurred_on: D1 }, who: AP_NOTE }), f, { ...AP, today: D2 });
    assert.deepEqual(texts(f), ['12月1日 Apple Pay 付款 RM 1,200.00（FAKE SHELL · FAKEBANK），金额比较大，要记吗？']);
    f = routes();
    await go(askJob({ pending: AP_PEND, who: '' }), f, AP);
    assert.deepEqual(texts(f), ['今天 Apple Pay 付款 RM 1,200.00，金额比较大，要记吗？']);
  });

  test(`${label}：Apple Pay：相似问句「今天 Apple Pay 付款 RM 43.15（店名 · 卡名）。」＋相似那半句照旧（anSimilarText）＋［还要记］［不用］`, async () => {
    let f = routes();
    await go(askJob({ reason: 'similar', pending: AP_PEND_S, similar: { ...OLD_TX, amount_minor: 4315 }, who: AP_NOTE }), f, AP);
    assert.deepEqual(texts(f), ['今天 Apple Pay 付款 RM 43.15（FAKE SHELL · FAKEBANK）。今天已经有一笔差不多的账：餐饮 RM 43.15（手动）。还要记这一笔吗？']);
    assert.deepEqual(sent(f)[0].reply_markup, kbAsk(PID, '还要记'));
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: true }]);
    f = routes();
    await go(askJob({ reason: 'similar', pending: AP_PEND_S, similar: null, who: AP_NOTE }), f, AP);
    assert.deepEqual(texts(f), ['今天 Apple Pay 付款 RM 43.15（FAKE SHELL · FAKEBANK）。已经有一笔差不多的账。还要记这一笔吗？']);
    f = routes();
    await go(askJob({ reason: 'similar', pending: { ...AP_PEND_S, occurred_on: D1 }, similar: { ...OLD_TX, amount_minor: 4315, occurred_on: D1 }, who: AP_NOTE }), f, { ...AP, today: D2 });
    assert.deepEqual(texts(f), ['12月1日 Apple Pay 付款 RM 43.15（FAKE SHELL · FAKEBANK）。12月1日已经有一笔差不多的账：餐饮 RM 43.15（手动）。还要记这一笔吗？']);
  });

  test(`${label}：Apple Pay：排法对不上（unsure）问句逐字「今天有一则 Apple Pay 通知，看起来是付款 RM 43.15（店名），要记吗？」＋［要记］［不用］；店名空的不带括号；不是今天带「M月D日」`, async () => {
    const pend = { ...AP_PEND_S, note: 'FAKE SHELL' };
    let f = routes();
    await go(askJob({ reason: 'unsure', pending: pend, who: 'FAKE SHELL' }), f, AP);
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '今天有一则 Apple Pay 通知，看起来是付款 RM 43.15（FAKE SHELL），要记吗？',
      link_preview_options: { is_disabled: true }, reply_markup: kbAsk(PID, '要记'),
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: true }]);
    f = routes();
    await go(askJob({ reason: 'unsure', pending: { ...pend, note: '' }, who: '' }), f, AP);
    assert.deepEqual(texts(f), ['今天有一则 Apple Pay 通知，看起来是付款 RM 43.15，要记吗？']);
    f = routes();
    await go(askJob({ reason: 'unsure', pending: { ...pend, occurred_on: D1 }, who: 'FAKE SHELL' }), f, { ...AP, today: D2 });
    assert.deepEqual(texts(f), ['12月1日有一则 Apple Pay 通知，看起来是付款 RM 43.15（FAKE SHELL），要记吗？']);
  });

  test(`${label}：Apple Pay：已记进「Apple Pay 自动」（auto_applepay、名字没改过，前后多空白也算）→「✅ 已记：Apple Pay 自动 RM 43.15（店名 · 卡名）」不加结尾＋［改分类］［撤销］；不是今天照带日期`, async () => {
    let f = routes();
    await go(recJob({ tx: AP_TX, merchant: AP_NOTE }), f, { ...AP, cats: [...CATS, apCat(AP_CAT_NAME)] });
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '✅ 已记：Apple Pay 自动 RM 43.15（FAKE SHELL · FAKEBANK）',
      link_preview_options: { is_disabled: true }, reply_markup: kbRecorded(TXID),
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: true }]);
    f = routes();
    await go(recJob({ tx: AP_TX }), f, { ...AP, cats: [...CATS, apCat(` ${AP_CAT_NAME} `)] });
    assert.deepEqual(texts(f), [`✅ 已记： ${AP_CAT_NAME}  RM 43.15（FAKE SHELL · FAKEBANK）`]);
    f = routes();
    await go(recJob({ tx: { ...AP_TX, occurred_on: YDAY } }), f, { ...AP, cats: [...CATS, apCat(AP_CAT_NAME)] });
    assert.deepEqual(texts(f), ['✅ 已记：Apple Pay 自动 RM 43.15（FAKE SHELL · FAKEBANK） · 11月30日']);
  });

  test(`${label}：Apple Pay：已记的结尾「 · Apple Pay 自动」——改了名、记到「其他」、找不到名字（未分类）、别的分类刚好同名、记进 TNG 专用分类都加；TNG 来源照旧加「 · TNG 自动」`, async () => {
    const once = async (tx, o) => { const f = routes(); await go(recJob({ tx }), f, o); return texts(f); };
    assert.deepEqual(await once(AP_TX, { ...AP, cats: [...CATS, apCat('假改过的名字')] }),
      ['✅ 已记：假改过的名字 RM 43.15（FAKE SHELL · FAKEBANK）' + AP_TAIL]);
    assert.deepEqual(await once({ ...AP_TX, category_id: 'other' }, { ...AP, cats: [...CATS, apCat(AP_CAT_NAME)] }),
      ['✅ 已记：其他 RM 43.15（FAKE SHELL · FAKEBANK）' + AP_TAIL]);
    assert.deepEqual(await once(AP_TX, { ...AP, cats: CATS }),
      ['✅ 已记：未分类 RM 43.15（FAKE SHELL · FAKEBANK）' + AP_TAIL]);
    assert.deepEqual(await once({ ...AP_TX, category_id: 'c_fake1' }, { ...AP, cats: [...CATS, { id: 'c_fake1', kind: 'expense', name: AP_CAT_NAME, sort: 8 }] }),
      [`✅ 已记：${AP_CAT_NAME} RM 43.15（FAKE SHELL · FAKEBANK）` + AP_TAIL]);
    // 来源是 Apple Pay、账却记在 TNG 专用分类（名字没改过）：结尾照 Apple Pay 的规则（不是 auto_applepay → 加）
    assert.deepEqual(await once({ ...AP_TX, category_id: 'auto_tng' }, { ...AP, cats: [...CATS, AUTO_CAT()] }),
      [`✅ 已记：${AN_CAT_NAME} RM 43.15（FAKE SHELL · FAKEBANK）` + AP_TAIL]);
    // 反过来：TNG 来源记在「Apple Pay 自动」→ 照旧加 TNG 的结尾（TNG 规则不变）
    assert.deepEqual(await once(AP_TX, { cats: [...CATS, apCat(AP_CAT_NAME)] }),
      ['✅ 已记：Apple Pay 自动 RM 43.15（FAKE SHELL · FAKEBANK）' + TAIL]);
  });

  // 油站加油前先扣的那笔（小轮 A3）：第二行那句是用户逐字定稿，金额照那笔账；其他（分类、结尾、日期、按钮）都在第一行、照旧
  test(`${label}：Apple Pay：已记、job 带 hold → 换行加「这笔可能是油站加油前先扣的 RM 200.00，加完油记得改成实际金额。」；日期、结尾留在第一行；按钮照旧；没带 hold 就没有这句`, async () => {
    const HOLD = '\n这笔可能是油站加油前先扣的 RM 200.00，加完油记得改成实际金额。';
    const tx = { ...AP_TX, amount_minor: 20000, note: 'FAKE CALTEX · FAKEBANK' };
    const cats = [...CATS, apCat(AP_CAT_NAME)];
    let f = routes();
    await go(recJob({ tx, merchant: tx.note, hold: true }), f, { ...AP, cats });
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '✅ 已记：Apple Pay 自动 RM 200.00（FAKE CALTEX · FAKEBANK）' + HOLD,
      link_preview_options: { is_disabled: true }, reply_markup: kbRecorded(TXID),
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: true }]);
    // 改过名、不是今天：都在第一行
    f = routes();
    await go(recJob({ tx: { ...tx, occurred_on: YDAY }, hold: true }), f, { ...AP, cats: [...CATS, apCat('假改过的名字')] });
    assert.deepEqual(texts(f), ['✅ 已记：假改过的名字 RM 200.00（FAKE CALTEX · FAKEBANK） · 11月30日' + AP_TAIL + HOLD]);
    // 对照：没带 hold（同一笔账）→ 没有这句
    f = routes();
    await go(recJob({ tx, merchant: tx.note }), f, { ...AP, cats });
    assert.deepEqual(texts(f), ['✅ 已记：Apple Pay 自动 RM 200.00（FAKE CALTEX · FAKEBANK）']);
  });

  test(`${label}：Apple Pay：提醒逐字——退款「有一则 RM 43.15 的 Apple Pay 退款通知…」、外币「有一则 SGD 10.00 的 Apple Pay 付款不是马币…」、看不懂「有一则 Apple Pay 通知我看不懂…」；纯文字没有按钮、event 'notice'（applepay）、不叫 notified`, async () => {
    for (const [job, want] of [[apRefund(), AP_REFUND_Q], [apForeign(), AP_FOREIGN_Q], [apUnclear(), AP_UNCLEAR_Q]]) {
      const f = routes();
      await go(job, f, AP);
      assert.deepEqual(sent(f), [{ chat_id: TG, text: want, link_preview_options: { is_disabled: true } }], job.msg);
      assert.deepEqual(bodies(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'applepay', p_kind: 'notice', p_src_raw: null }], job.msg);
      assert.equal(bodies(f, 'svc_auto_notified').length, 0, job.msg);
      assert.equal(aiCalls(f).length, 0, job.msg);
    }
    // 退款金额照 job.rmMinor（千分位）；外币照原本的外币字样（不换算、不写 RM）
    let f = routes();
    await go(apRefund({ rmMinor: 123456 }), f, AP);
    assert.deepEqual(texts(f), ['有一则 RM 1,234.56 的 Apple Pay 退款通知，我没记，要的话自己记一下。']);
    f = routes();
    await go(apForeign({ amountText: 'USD 1,234.50' }), f, AP);
    assert.deepEqual(texts(f), ['有一则 USD 1,234.50 的 Apple Pay 付款不是马币，我没记，要的话自己记一下。']);
  });

  test(`${label}：Apple Pay：提醒跟 TNG 共用每天 3 则（同一种 event 'notice'）——第 1、2 则照发、第 3 则加「24 小时内再有这类通知…」（用户 12-14 第 14 题，12-21 改字）、第 4 则起不发；event 写不进去 → 照发、不加句`, async () => {
    for (const [job, base] of [[apRefund(), AP_REFUND_Q], [apForeign(), AP_FOREIGN_Q], [apUnclear(), AP_UNCLEAR_Q]]) {
      for (const [n, want] of [[1, [base]], [2, [base]], [3, [base + AP_MORE]], [4, []], [9, []]]) {
        const f = routes({ svc_auto_event: () => jsonRes(200, n) });
        await go(job, f, AP);
        const what = `${job.msg} 第 ${n} 则`;
        assert.deepEqual(eventKinds(f), ['notice'], what);
        assert.deepEqual(texts(f), want, what);
      }
      const f = routes({ svc_auto_event: () => jsonRes(500, {}) });
      await go(job, f, AP);
      assert.deepEqual(texts(f), [base], `${job.msg} event 写不进去`);
    }
  });

  // 第一批 Task 4b ②（用户 12-14 答第 14 题，12-21 改字）：第 3 则的结尾照提醒有没有 msg 选——有 msg（Apple Pay）接「24 小时内再有这类通知…」、
  // 没有 msg（TNG）照旧接「接下来再有看不懂的…」；跟 ctx.src 无关（同 anNoticeText）
  test(`${label}：Apple Pay：第 3 则结尾——退款／外币／看不懂接「24 小时内再有这类通知，我就先不一则一则说了。」；TNG（没有 msg）照旧接「接下来再有看不懂的…」；ctx.src 是什么都一样；第 4 则都不发（用户 12-14 第 14 题，12-21 改字）`, async () => {
    const TNG_Q = '有一则 RM 16.40 的 TNG 通知我看不懂，没记到，截图传给我就好。';
    const cases = [[apRefund(), AP_REFUND_Q + AP_MORE], [apForeign(), AP_FOREIGN_Q + AP_MORE], [apUnclear(), AP_UNCLEAR_Q + AP_MORE], [noticeJob(), TNG_Q + MORE]];
    for (const [job, want] of cases) {
      for (const o of [AP, {}]) {
        const what = `${job.msg ?? 'TNG'} ${JSON.stringify(o)}`;
        let f = routes({ svc_auto_event: () => jsonRes(200, 3) });
        await go(job, f, o);
        assert.deepEqual(texts(f), [want], `${what} 第 3 则`);
        f = routes({ svc_auto_event: () => jsonRes(200, 4) });
        await go(job, f, o);
        assert.deepEqual(texts(f), [], `${what} 第 4 则`);
      }
    }
    assert.notEqual(AP_MORE, MORE);   // 两句真的不同（不然上面的对照是空过）
  });

  test(`${label}：Apple Pay：超限提醒（ctx.src 'applepay'）→「Apple Pay 自动记账突然收到很多通知…」、不写 event、不叫 notified；TNG 与其他来源照旧 TNG 那句`, async () => {
    let f = routes();
    await go(warnJob(), f, AP);
    assert.deepEqual(sent(f), [{ chat_id: TG, text: AP_LIMIT_WARN, link_preview_options: { is_disabled: true } }]);
    assert.equal(eventKinds(f).length, 0);
    assert.equal(bodies(f, 'svc_auto_notified').length, 0);
    for (const src of ['tng', 'tngx']) {
      f = routes();
      await go(warnJob(), f, { src });
      assert.deepEqual(texts(f), [LIMIT_WARN], src);
    }
  });

  // Task 3 审核 I-2：Apple Pay 的提醒 rmMinor 可能是 null；经 anBackground 发出的字绝不出现「TNG」、绝不出现「RM 0.00」。
  // 防御（同步段不会交出这种形状）：退款没有金额／金额是 0、外币没有 amountText、msg 认不得 → 改发「看不懂」那句
  test(`${label}：Apple Pay（审核 I-2）：退款／外币／看不懂（rmMinor null 也一样）发出的字不含「TNG」、不含「RM 0.00」；退款没金额、外币没 amountText、msg 认不得 → 发「看不懂」那句`, async () => {
    const jobs = [
      [apRefund(), AP_REFUND_Q], [apForeign(), AP_FOREIGN_Q], [apUnclear(), AP_UNCLEAR_Q],
      [apRefund({ rmMinor: null }), AP_UNCLEAR_Q], [apRefund({ rmMinor: 0 }), AP_UNCLEAR_Q],
      [apForeign({ amountText: undefined }), AP_UNCLEAR_Q], [apForeign({ amountText: '' }), AP_UNCLEAR_Q],
      [apUnclear({ msg: 'applepay_weird' }), AP_UNCLEAR_Q],
    ];
    for (const [job, want] of jobs) {
      for (const o of [AP, {}]) {   // ctx.src 是什么都一样：有 msg 就是 Apple Pay 的提醒
        const f = routes();
        await go(job, f, o);
        const what = JSON.stringify(job) + JSON.stringify(o);
        assert.deepEqual(texts(f), [want], what);
        assert.ok(!texts(f)[0].includes('TNG'), `${what}：不能有 TNG`);
        assert.ok(!texts(f)[0].includes('RM 0.00'), `${what}：不能有 RM 0.00`);
      }
    }
    // 对照：TNG 的提醒（没有 msg）照旧有「TNG」与金额（确认上面的检查不是空过）
    const f = routes();
    await go(noticeJob(), f);
    assert.deepEqual(texts(f), ['有一则 RM 16.40 的 TNG 通知我看不懂，没记到，截图传给我就好。']);
    assert.ok(texts(f)[0].includes('TNG'));
  });

  // Task 4 审核修正（审核 M-7，补测试）：防御退路——退款金额是小数、负数；msg 是认不得的字串 → 一律「看不懂」那句，
  // 不出现「RM」、不出现「TNG」（同步段不会交出这些形状，只是保险）
  test(`${label}：Apple Pay（审核修正 M-7）：退款 rmMinor 是小数（43.5）或负数、msg 是认不得的字串 → 发「看不懂」那句，不含「RM」、不含「TNG」`, async () => {
    const jobs = [
      apRefund({ rmMinor: 43.5 }), apRefund({ rmMinor: -4315 }), apRefund({ rmMinor: -1 }),
      apRefund({ msg: 'applepay_weird' }), apRefund({ msg: 'APPLEPAY_REFUND' }), apRefund({ msg: 'refund' }),
      apRefund({ msg: 'applepay_refund ' }), apRefund({ msg: 'tng' }),
      apForeign({ msg: 'applepay_foreign2' }), apUnclear({ msg: 'applepay_unclear_x' }),
    ];
    for (const job of jobs) {
      for (const o of [AP, {}]) {
        const f = routes();
        await go(job, f, o);
        const what = JSON.stringify(job) + JSON.stringify(o);
        assert.deepEqual(texts(f), [AP_UNCLEAR_Q], what);
        assert.ok(!texts(f)[0].includes('RM'), `${what}：不能有 RM`);
        assert.ok(!texts(f)[0].includes('TNG'), `${what}：不能有 TNG`);
      }
    }
    // 对照：正常的退款金额（正整数）照发退款那句（有 RM），确认上面不是一律发「看不懂」
    const f = routes();
    await go(apRefund({ rmMinor: 4315 }), f, AP);
    assert.deepEqual(texts(f), [AP_REFUND_Q]);
    assert.ok(texts(f)[0].includes('RM'));
  });

  test(`${label}：Apple Pay：出错不往外丢；日志不含店名、卡名、金额、外币字样（各种出错路径一起收）`, async () => {
    const allLogs = [];
    const scenarios = [
      [askJob({ pending: AP_PEND, who: AP_NOTE }), { send: tgErr(403) }],
      [askJob({ reason: 'unsure', pending: AP_PEND_S, who: 'FAKE SHELL' }), { svc_auto_notified: () => { throw new Error('FAKE SHELL'); } }],
      [recJob({ tx: AP_TX, merchant: AP_NOTE }), { send: tgErr(502) }],
      [apRefund(), { send: tgErr(502), svc_auto_event: () => jsonRes(500, {}) }],
      [apForeign(), { svc_auto_event: () => { throw new Error('SGD 10.00'); } }],
      [apUnclear(), { send: tgErr(403), svc_auto_tg_blocked: () => jsonRes(500, {}) }],
      [warnJob(), { send: tgErr(500) }],
    ];
    for (const [job, o] of scenarios) {
      const r = await go(job, routes(o), AP);   // go 会确认回 undefined、没 throw、日志不含 FAKE 等
      allLogs.push(...r.logs);
    }
    assert.ok(allLogs.length >= scenarios.length, '每种出错都要有日志');
    const all = allLogs.join('\n');
    for (const s of ['SHELL', 'FAKEBANK', '43.15', '1,200', 'SGD', '10.00', 'Apple Pay', '·']) assert.ok(!all.includes(s), `日志不能含 ${s}`);
  });

  // ======================= TNG 充话费（第二批 Task 11）=======================
  // 同步段交来的 job：充话费照 TNG 付款（备注「话费充值」、auto_tng）；分不出的充值一律先问（reason 'unsure'、备注「充值」）。
  // 句子沿用现有的（「已记」、TNG 的 unsure 问句），不新写；这里逐字锁住用户定的字。
  // （Task 13 起：分不出的充值改 reason 'topup'、备注「话费充值」、问句换用户定稿的新句；充值失败的问句见本档最后）
  const TOPUP_TX = { id: TXID, kind: 'expense', amount_minor: 5000, category_id: 'auto_tng', occurred_on: TODAY, note: '话费充值', deleted: false };
  const TOPUP_PEND = { id: PID, kind: 'expense', amount_minor: 5000, category_id: 'auto_tng', occurred_on: TODAY, note: '话费充值' };

  test(`${label}：TNG 充话费「已记」逐字「✅ 已记：TNG 自动 RM 50.00（话费充值）」＋［改分类］［撤销］；notified true；没叫 AI`, async () => {
    const f = routes();
    await go(recJob({ tx: TOPUP_TX, merchant: '话费充值' }), f, { cats: [...CATS, autoCat('TNG 自动')] });
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '✅ 已记：TNG 自动 RM 50.00（话费充值）',
      link_preview_options: { is_disabled: true }, reply_markup: kbRecorded(TXID),
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: true }]);
    assert.equal(aiCalls(f).length, 0);
    assert.equal(eventKinds(f).length, 0);
  });

  test(`${label}：TNG 分不出的充值（reason 'topup'，Task 13 用户定）问句逐字「今天 TNG 有一笔充值 RM 50.00，看不出是充话费还是充进你自己的 TNG，要记吗？」＋［要记］［不用］；不是今天带「M月D日」；notified true；没叫 AI`, async () => {
    let f = routes();
    await go(askJob({ reason: 'topup', pending: TOPUP_PEND, who: '话费充值' }), f);
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '今天 TNG 有一笔充值 RM 50.00，看不出是充话费还是充进你自己的 TNG，要记吗？',
      link_preview_options: { is_disabled: true }, reply_markup: kbAsk(PID, '要记'),
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: true }]);
    assert.equal(aiCalls(f).length, 0);
    assert.equal(eventKinds(f).length, 0);
    f = routes();
    await go(askJob({ reason: 'topup', pending: { ...TOPUP_PEND, occurred_on: YDAY }, who: '话费充值' }), f);
    assert.deepEqual(texts(f), ['11月30日 TNG 有一笔充值 RM 50.00，看不出是充话费还是充进你自己的 TNG，要记吗？']);
  });

  // ======================= Task 13（第二批，用户答第 3 题）=======================
  // 分不出的充值的问句（reason 'topup'）不带「（话费充值）」括号、不说「付款」；备注照存「话费充值」（按［要记］才看得到）。
  // Apple Pay 排法对不上（reason 'unsure'）不受影响。
  test(`${label}：TNG 分不出的充值（reason 'topup'）问句里没有「（话费充值）」、没有括号、没有「付款」（今天、不是今天都一样）；对照：Apple Pay 的 unsure 照旧`, async () => {
    for (const day of [TODAY, YDAY]) {
      const f = routes();
      await go(askJob({ reason: 'topup', pending: { ...TOPUP_PEND, occurred_on: day }, who: '话费充值' }), f);
      const [t] = texts(f);
      assert.ok(t.includes('RM 50.00') && t.includes('TNG'), t);
      assert.ok(!t.includes('话费充值'), t);
      assert.ok(!t.includes('（') && !t.includes('）'), t);
      assert.ok(!t.includes('付款'), t);
    }
    const f = routes();
    await go(askJob({ reason: 'unsure', pending: { ...TOPUP_PEND, note: 'FAKE SHELL' }, who: 'FAKE SHELL' }), f, AP);
    assert.deepEqual(texts(f), ['今天有一则 Apple Pay 通知，看起来是付款 RM 50.00（FAKE SHELL），要记吗？']);
  });

  // ======================= Task 13（第二批，用户答第 7 题）：话费记了又来「充值失败」=======================
  // 同步段找到自动记的那笔才交 topup_fail；背景只发问句（用户逐字定稿）＋［撤销 u:］［不用 k:］。
  // 不写 notified（这则是 drop event、不追踪）、不写 event、不叫 AI；送不出去照 anSend 现有做法。
  const TF_TX = { id: TXID, kind: 'expense', amount_minor: 5000, category_id: 'auto_tng', occurred_on: YDAY, note: '话费充值', deleted: false };
  const tfJob = (o = {}) => ({ kind: 'topup_fail', user: UID, tg: TG, tx: TF_TX, ...o });
  const kbTopupFail = (id) => ({ inline_keyboard: [[{ text: '撤销', callback_data: `u:${id}` }, { text: '不用', callback_data: `k:${id}` }]] });

  test(`${label}：充值失败（topup_fail）→ 问句逐字「TNG 那笔话费充值 RM 50.00 没成功，已经自动记了，要撤销吗？」＋［撤销 u:］［不用 k:］；纯文字关预览；不写 notified、不写 event、不叫 AI`, async () => {
    const f = routes();
    await go(tfJob(), f);
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: 'TNG 那笔话费充值 RM 50.00 没成功，已经自动记了，要撤销吗？',
      link_preview_options: { is_disabled: true }, reply_markup: kbTopupFail(TXID),
    }]);
    assert.equal(bodies(f, 'svc_auto_notified').length, 0);
    assert.equal(eventKinds(f).length, 0);
    assert.equal(aiCalls(f).length, 0);
    // 金额照那笔账（千分位）；账是今天、不是今天都不带日期
    const f2 = routes();
    await go(tfJob({ tx: { ...TF_TX, amount_minor: 123450, occurred_on: TODAY } }), f2);
    assert.deepEqual(texts(f2), ['TNG 那笔话费充值 RM 1,234.50 没成功，已经自动记了，要撤销吗？']);
  });

  test(`${label}：充值失败：送不出去照 anSend（403 → 钥匙暂停 tg_blocked、不重试；502 → 最多试 3 次）；都不写 notified；日志不含金额、备注`, async () => {
    let f = routes({ send: tgErr(403) });
    const a = await go(tfJob(), f);
    assert.equal(f.callsTo('/sendMessage').length, 1);
    assert.deepEqual(bodies(f, 'svc_auto_tg_blocked'), [{ p_user: UID }]);
    assert.equal(bodies(f, 'svc_auto_notified').length, 0);
    f = routes({ send: tgErr(502) });
    const b = await go(tfJob(), f);
    assert.equal(f.callsTo('/sendMessage').length, 3);
    assert.equal(bodies(f, 'svc_auto_notified').length, 0);
    const all = [...a.logs, ...b.logs].join('\n');
    assert.ok(all.length > 0, '出错要有日志');
    for (const s of ['50.00', '5000', '话费', '充值', '撤销']) assert.ok(!all.includes(s), `日志不能含 ${s}`);
  });

  // ======================= 商家取消（第二批 Task 16，用户 12-15 答 P3）=======================
  // 背景 pay_cancel：先等 10 秒 → svc_auto_cancel_tx（只找 10 分钟内新增的）→ 找不到再等 20 秒 → 放宽到 48 小时再找一次；
  // 找到（没删）→ event 'drop'＋问句（用户逐字定稿）＋［撤销 u:］［不用 k:］；两次都找不到（或找到的已删，主控裁定当成找不到）
  // → 发提醒（rmMinor＝取消的金额）；rpc 出错、格式不对 → 固定日志＋event 'error'，再发同一句提醒
  // （修正 M-2，照 anBgUnknown 的先例）。Task 16c（用户 12-20 答 R2）起提醒换成「没对上是哪一笔」那句（msg 'tng_cancel'），
  // 不再发「看不懂」。Task 16e（用户 12-20 答 U2）起这句不占每天提醒额度、一定发：两次都找不到写 event 'drop'（不写 'notice'）、
  // 句子后面不接任何字；出错那条路只写 'error'（不再写 'drop'）。假商家、假金额。
  const PC_TX = { id: TXID, kind: 'expense', amount_minor: 10000, category_id: 'auto_tng', occurred_on: TODAY, note: 'FAKE TELCO', deleted: false };
  const pcJob = (o = {}) => ({ kind: 'pay_cancel', user: UID, tg: TG, amountMinor: 10000, ...o });
  const kbCancel = (id) => ({ inline_keyboard: [[{ text: '撤销', callback_data: `u:${id}` }, { text: '不用', callback_data: `k:${id}` }]] });
  const PC_Q = 'TNG 那笔 RM 100.00（FAKE TELCO）被商家取消了，已经自动记了，要撤销吗？';
  // 用户 12-20 答 R2 逐字定稿
  const PC_NOTICE = 'TNG 有一笔 RM 100.00 被商家取消了，我没对上是哪一笔。你记过的话，记得删掉。';
  const OLD_UNCLEAR = '有一则 RM 100.00 的 TNG 通知我看不懂，没记到，截图传给我就好。';
  // svc_auto_cancel_tx 依序回 handlers（用完就一直用最后一个），其他照 routes(o)；order 记下 sleep 与 cancel_tx 的先后
  const pcRun = async (handlers, o = {}, job = pcJob()) => {
    const order = [];
    const next = seq(...handlers);
    const inner = routes(o);
    const f = fakeFetch([
      ['/rpc/svc_auto_cancel_tx', (u, i, b) => { order.push(['cancel_tx', b.p_within_sec]); return next(u, i, b); }],
      ['/', (u, i) => inner(u, i)],
    ]);
    let res;
    const ms = await withTimeouts(async () => {
      res = await go(job, f, { sleep: async (w) => { order.push(['sleep', w]); } });
    });
    return { f, order, ms, logs: res.logs };
  };
  const urlAt = (f, part) => f.calls.findIndex((c) => c.url.includes(part));

  test(`${label}：商家取消（pay_cancel）：先等 10 秒才找（这个人、取消的金额、10 分钟内新增的；逾时 4 秒）→ 找到 → event 'drop'＋问句逐字＋［撤销 u:］［不用 k:］；纯文字关预览；不写 notified、不叫 AI`, async () => {
    const { f, order, ms } = await pcRun([() => jsonRes(200, PC_TX)]);
    assert.deepEqual(order, [['sleep', 10000], ['cancel_tx', 600]]);
    assert.deepEqual(bodies(f, 'svc_auto_cancel_tx'), [{ p_user: UID, p_amount_minor: 10000, p_within_sec: 600 }]);
    assert.equal(ms.length, f.calls.length);
    assert.equal(ms[urlAt(f, 'svc_auto_cancel_tx')], 4000);
    assert.deepEqual(eventKinds(f), ['drop']);
    assert.ok(urlAt(f, 'svc_auto_event') < urlAt(f, '/sendMessage'), '先写 event 再发');
    assert.deepEqual(sent(f), [{ chat_id: TG, text: PC_Q, link_preview_options: { is_disabled: true }, reply_markup: kbCancel(TXID) }]);
    assert.equal(bodies(f, 'svc_auto_notified').length, 0);
    assert.equal(aiCalls(f).length, 0);
  });

  test(`${label}：商家取消：问句的名字——空的不带括号、超过 30 字截 30、@／指令／网址字元拿掉（过 anShowName）；金额照找到的那笔（千分位）`, async () => {
    const cases = [
      ['', 10000, 'TNG 那笔 RM 100.00被商家取消了，已经自动记了，要撤销吗？'],
      ['FAKE' + 'X'.repeat(36), 10000, `TNG 那笔 RM 100.00（FAKE${'X'.repeat(26)}）被商家取消了，已经自动记了，要撤销吗？`],
      ['FAKE MART @x /start a.example', 10000, 'TNG 那笔 RM 100.00（FAKE MART x start a example）被商家取消了，已经自动记了，要撤销吗？'],
      ['@/#', 10000, 'TNG 那笔 RM 100.00被商家取消了，已经自动记了，要撤销吗？'],
      ['FAKE TELCO', 123450, 'TNG 那笔 RM 1,234.50（FAKE TELCO）被商家取消了，已经自动记了，要撤销吗？'],
    ];
    for (const [n, amt, want] of cases) {
      const { f } = await pcRun([() => jsonRes(200, { ...PC_TX, note: n, amount_minor: amt })], {}, pcJob({ amountMinor: amt }));
      assert.deepEqual(texts(f), [want], n);
    }
  });

  test(`${label}：商家取消：第一次找不到（null）→ 再等 20 秒、放宽到 48 小时（172800）找第二次 → 找到就问；两次的参数逐个对`, async () => {
    const { f, order } = await pcRun([() => jsonRes(200, null), () => jsonRes(200, PC_TX)]);
    assert.deepEqual(order, [['sleep', 10000], ['cancel_tx', 600], ['sleep', 20000], ['cancel_tx', 172800]]);
    assert.deepEqual(bodies(f, 'svc_auto_cancel_tx'), [
      { p_user: UID, p_amount_minor: 10000, p_within_sec: 600 }, { p_user: UID, p_amount_minor: 10000, p_within_sec: 172800 }]);
    assert.deepEqual(eventKinds(f), ['drop']);
    assert.deepEqual(texts(f), [PC_Q]);
  });

  test(`${label}：商家取消：两次都找不到 → 发「${PC_NOTICE}」（Task 16c，用户 12-20 答 R2 逐字；RM＝取消的金额）；Task 16e（U2）：不占每天提醒额度——event 'drop'（不写 'notice'），svc_auto_event 回 3、4、99 都照发、句子后面不接任何字；没有按钮；不再是「看不懂」`, async () => {
    const r1 = await pcRun([() => jsonRes(200, null)]);
    assert.deepEqual(r1.order, [['sleep', 10000], ['cancel_tx', 600], ['sleep', 20000], ['cancel_tx', 172800]]);
    assert.deepEqual(eventKinds(r1.f), ['drop']);
    assert.deepEqual(sent(r1.f), [{ chat_id: TG, text: PC_NOTICE, link_preview_options: { is_disabled: true } }]);
    assert.ok(!texts(r1.f).includes(OLD_UNCLEAR));
    for (const n of [3, 4, 99]) {
      const rn = await pcRun([() => jsonRes(200, null)], { svc_auto_event: () => jsonRes(200, n) });
      assert.deepEqual(eventKinds(rn.f), ['drop'], String(n));
      assert.deepEqual(texts(rn.f), [PC_NOTICE], String(n));
    }
    // 金额跟着 job（取消那则的金额）
    const r5 = await pcRun([() => jsonRes(200, null)], {}, pcJob({ amountMinor: 123450 }));
    assert.deepEqual(texts(r5.f), ['TNG 有一笔 RM 1,234.50 被商家取消了，我没对上是哪一笔。你记过的话，记得删掉。']);
  });

  test(`${label}：商家取消：找到的已删（deleted true，防御）＝当成找不到——第一次已删 → 照样等 20 秒找第二次；两次都已删 → 发「没对上是哪一笔」提醒（Task 16c；Task 16e 起写 event 'drop'）；第二次没删 → 问那笔`, async () => {
    const del = () => jsonRes(200, { ...PC_TX, deleted: true });
    const a = await pcRun([del]);
    assert.deepEqual(a.order, [['sleep', 10000], ['cancel_tx', 600], ['sleep', 20000], ['cancel_tx', 172800]]);
    assert.deepEqual(eventKinds(a.f), ['drop']);
    assert.deepEqual(texts(a.f), [PC_NOTICE]);
    const b = await pcRun([del, () => jsonRes(200, PC_TX)]);
    assert.deepEqual(eventKinds(b.f), ['drop']);
    assert.deepEqual(texts(b.f), [PC_Q]);
  });

  test(`${label}：商家取消：svc_auto_cancel_tx 出错、格式不对（第一次或第二次）→ 日志固定字＋event 'error'（逾时 1.5 秒）、不再找，然后发「没对上是哪一笔」提醒（修正 M-2：跟钱有关的通知不能无声消失；Task 16c，用户 12-20 答 R2「查询出错」也用这句）；Task 16e：只写 'error'（不写 'drop'、不写 'notice'）`, async () => {
    const bad = [
      ['HTTP 500', () => jsonRes(500, { code: '55P03', message: 'FAKE TELCO 100.00' })],
      ['连不上', () => { throw new TypeError('FAKE 100.00'); }],
      ['不是物件', () => jsonRes(200, 'FAKE')],
      ['少栏位', () => jsonRes(200, { id: TXID, amount_minor: 10000 })],
      ['金额不是整数', () => jsonRes(200, { ...PC_TX, amount_minor: '10000' })],
      ['空内容', () => new Response('', { status: 200 })],
    ];
    for (const [what, h] of bad) {
      for (const [when, handlers, nCalls] of [['第一次', [h], 1], ['第二次', [() => jsonRes(200, null), h], 2]]) {
        const w = `${when} ${what}`;
        const { f, ms, logs } = await pcRun(handlers);
        assert.equal(f.callsTo('svc_auto_cancel_tx').length, nCalls, w);
        assert.deepEqual(eventKinds(f), ['error'], w);
        assert.deepEqual(sent(f), [{ chat_id: TG, text: PC_NOTICE, link_preview_options: { is_disabled: true } }], w);
        assert.equal(ms[urlAt(f, 'svc_auto_event')], 1500, w);
        assert.ok(urlAt(f, 'svc_auto_event') < urlAt(f, '/sendMessage'), `${w}：先写 error 再发`);
        assert.ok(logs.length >= 1 && logs.every((l) => l.startsWith('[auto-notify] cancel_tx: ')), `${w}：${logs.join(' | ')}`);
        for (const s of ['100.00', '10000', '55P03', 'TELCO']) assert.ok(!logs.join('\n').includes(s), `${w}：日志不能含 ${s}`);
      }
    }
  });

  // ======================= 取消对不上、带号码的提醒（第二批 Task 16c，用户 12-20 逐字定稿）=======================
  // notice 带 msg 'tng_cancel'／'tng_number'（同步段、背景交出来的 rmMinor 一定是合格金额）：句子逐字。
  // Task 16e（用户 12-20 答 U2「两句都不占额度，一定发」）：不占每天 3 则——写 event 'drop'（不写 'notice'，不让别的提醒次数变多；
  // 回传数不看），当天已有几则提醒都发，句子后面不接任何字；event 写不进去照发。
  // 防御：rmMinor 不是正的安全整数 → 只记一行固定日志、不写 event、不发（绝不退回 Apple Pay「看不懂」那句）。不看 ctx.src
  const tngCancel = (o = {}) => noticeJob({ rmMinor: 10000, msg: 'tng_cancel', ...o });
  const tngNumber = (o = {}) => noticeJob({ rmMinor: 5000, msg: 'tng_number', ...o });
  // 用户 12-20 另加的那句，逐字定稿
  const NUM_NOTICE = 'TNG 有一笔 RM 50.00 带账户或电话号码，我没自动记，要记的话自己记一下。';

  test(`${label}：带号码（tng_number，Task 16c）→ 逐字「${NUM_NOTICE}」；取消对不上（tng_cancel）→ 逐字「${PC_NOTICE}」；纯文字没有按钮、event 'drop'（tng，Task 16e）、不叫 notified、不叫 AI；金额千分位；ctx.src 是什么都一样`, async () => {
    for (const [job, want] of [[tngNumber(), NUM_NOTICE], [tngCancel(), PC_NOTICE]]) {
      const f = routes();
      await go(job, f);
      assert.deepEqual(sent(f), [{ chat_id: TG, text: want, link_preview_options: { is_disabled: true } }], job.msg);
      assert.deepEqual(bodies(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'drop', p_src_raw: null }], job.msg);
      assert.ok(urlAt(f, 'svc_auto_event') < urlAt(f, '/sendMessage'), `${job.msg}：先写 event 再发`);
      assert.equal(bodies(f, 'svc_auto_notified').length, 0, job.msg);
      assert.equal(aiCalls(f).length, 0, job.msg);
      const f2 = routes();
      await go(job, f2, AP);
      assert.deepEqual(texts(f2), [want], `${job.msg} ctx.src applepay`);
    }
    let f = routes();
    await go(tngNumber({ rmMinor: 123450 }), f);
    assert.deepEqual(texts(f), ['TNG 有一笔 RM 1,234.50 带账户或电话号码，我没自动记，要记的话自己记一下。']);
    f = routes();
    await go(tngCancel({ rmMinor: 1 }), f);
    assert.deepEqual(texts(f), ['TNG 有一笔 RM 0.01 被商家取消了，我没对上是哪一笔。你记过的话，记得删掉。']);
  });

  test(`${label}：带号码、取消对不上（Task 16e，用户 12-20 答 U2）不占每天 3 则、一定发——svc_auto_event 回 1、2、3、4、5、99 都照发、句子后面不接任何字（不接「这类通知」也不接「看不懂的」）；写的 event 是 'drop' 不是 'notice'；event 写不进去 → 照发、不加句`, async () => {
    for (const [job, base] of [[tngNumber(), NUM_NOTICE], [tngCancel(), PC_NOTICE]]) {
      for (const n of [1, 2, 3, 4, 5, 99]) {
        const f = routes({ svc_auto_event: () => jsonRes(200, n) });
        await go(job, f);
        const what = `${job.msg} 回 ${n}`;
        assert.deepEqual(eventKinds(f), ['drop'], what);
        assert.deepEqual(texts(f), [base], what);
      }
      // 第三栏＝有没有日志（整段审核 16e M2：every 碰到空阵列会空过）：500、连不上丢错 → 至少 1 行；格式不对（200 回 'x'）不丢错 → 0 行
      for (const [what, h, logged] of [['500', () => jsonRes(500, {}), true], ['连不上', () => { throw new TypeError('FAKE 50.00'); }, true],
        ['格式不对', () => jsonRes(200, 'x'), false]]) {
        const f = routes({ svc_auto_event: h });
        const { logs } = await go(job, f);
        assert.deepEqual(eventKinds(f), ['drop'], `${job.msg} event ${what}`);
        assert.deepEqual(texts(f), [base], `${job.msg} event ${what}`);
        if (logged) assert.ok(logs.length >= 1, `${job.msg} ${what}：要有日志`);
        else assert.equal(logs.length, 0, `${job.msg} ${what}：${logs.join(' | ')}`);
        assert.ok(logs.every((l) => l.startsWith('[auto-notify] event drop: ')), `${job.msg} ${what}：${logs.join(' | ')}`);
        for (const s of ['50.00', '100.00', '5000', '10000']) assert.ok(!logs.join('\n').includes(s), `${job.msg} ${what}：日志不能含 ${s}`);
      }
    }
    // 对照：没有 msg 的 TNG 认不出照旧占额度（回 4 → 不发），确认上面的「一定发」不是假的服务器一律回小数字
    const f = routes({ svc_auto_event: () => jsonRes(200, 4) });
    await go(noticeJob(), f);
    assert.deepEqual(eventKinds(f), ['notice']);
    assert.deepEqual(texts(f), []);
  });

  // ======================= 只有账户号码的提醒（第二批 Task 16e，用户 12-20 答 U9 逐字定稿）=======================
  // notice 带 msg 'tng_acct'（同步段拆出 acct_only 才交；rmMinor 一定是合格金额）：句子逐字（金额照 botFormatRM）；
  // 照旧占每天 3 则（event 'notice'，跟 TNG 认不出、Apple Pay 提醒一起算）：第 1、2 则照发、第 3 则接 AP_MORE（「这类通知」那句，
  // 主控裁定：这句不是「看不懂」）、第 4 则起不发；event 写不进去 → 照发、不加句。
  // 防御：rmMinor 不是正的安全整数 → 只记一行固定日志、不写 event、不发（不退回 Apple Pay「看不懂」那句）。不看 ctx.src
  const tngAcct = (o = {}) => noticeJob({ rmMinor: 5000, msg: 'tng_acct', ...o });
  // 用户 12-20 答 U9，逐字定稿（金额照 botFormatRM）
  const ACCT_NOTICE = '有一则 TNG 通知 RM 50.00 带账户号码，我没处理，是付款的话自己记一下。';

  test(`${label}：只有账户号码（tng_acct，Task 16e）→ 逐字「${ACCT_NOTICE}」；纯文字没有按钮、event 'notice'（tng）、不叫 notified、不叫 AI；金额千分位；ctx.src 是什么都一样`, async () => {
    const f = routes();
    await go(tngAcct(), f);
    assert.deepEqual(sent(f), [{ chat_id: TG, text: ACCT_NOTICE, link_preview_options: { is_disabled: true } }]);
    assert.deepEqual(bodies(f, 'svc_auto_event'), [{ p_user: UID, p_src: 'tng', p_kind: 'notice', p_src_raw: null }]);
    assert.equal(bodies(f, 'svc_auto_notified').length, 0);
    assert.equal(aiCalls(f).length, 0);
    const f2 = routes();
    await go(tngAcct(), f2, AP);
    assert.deepEqual(texts(f2), [ACCT_NOTICE], 'ctx.src applepay');
    const f3 = routes();
    await go(tngAcct({ rmMinor: 123450 }), f3);
    assert.deepEqual(texts(f3), ['有一则 TNG 通知 RM 1,234.50 带账户号码，我没处理，是付款的话自己记一下。']);
    const f4 = routes();
    await go(tngAcct({ rmMinor: 1 }), f4);
    assert.deepEqual(texts(f4), ['有一则 TNG 通知 RM 0.01 带账户号码，我没处理，是付款的话自己记一下。']);
  });

  test(`${label}：只有账户号码（tng_acct，Task 16e）照旧占每天 3 则——第 1、2 则照发、第 3 则接「24 小时内再有这类通知，我就先不一则一则说了。」（不是「看不懂的」那句）、第 4 则起不发；event 写不进去 → 照发、不加句`, async () => {
    for (const [n, want] of [[1, [ACCT_NOTICE]], [2, [ACCT_NOTICE]], [3, [ACCT_NOTICE + AP_MORE]], [4, []], [9, []]]) {
      const f = routes({ svc_auto_event: () => jsonRes(200, n) });
      await go(tngAcct(), f);
      assert.deepEqual(eventKinds(f), ['notice'], `第 ${n} 则`);
      assert.deepEqual(texts(f), want, `第 ${n} 则`);
    }
    const f = routes({ svc_auto_event: () => jsonRes(500, {}) });
    await go(tngAcct(), f);
    assert.deepEqual(eventKinds(f), ['notice']);
    assert.deepEqual(texts(f), [ACCT_NOTICE], 'event 写不进去');
    assert.equal(AP_MORE, '24 小时内再有这类通知，我就先不一则一则说了。');
    assert.notEqual(AP_MORE, MORE);   // 第 3 则接的不是 TNG「看不懂的」那句（两句真的不同，上面的对照不是空过）
  });

  test(`${label}：只有账户号码（tng_acct，Task 16e 防御）：rmMinor 不是正的安全整数（null、0、负数、小数、字串、NaN、太大）→ 只记一行固定日志、不写 event、不发（不退回 Apple Pay「看不懂」那句）`, async () => {
    const bads = [null, undefined, 0, -1, -10000, 43.5, '10000', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1];
    for (const rmMinor of bads) {
      const what = String(rmMinor);
      const f = routes();
      const { logs } = await go(tngAcct({ rmMinor }), f);
      assert.deepEqual(texts(f), [], what);
      assert.deepEqual(eventKinds(f), [], what);
      assert.deepEqual(logs, ['[auto-notify] notice: 金额不合格'], what);
    }
    // 对照：合格的金额照发（确认上面不是一律不发）
    const f = routes();
    await go(tngAcct(), f);
    assert.deepEqual(texts(f), [ACCT_NOTICE]);
  });

  test(`${label}：带号码、取消对不上（Task 16c 防御）：rmMinor 不是正的安全整数（null、0、负数、小数、字串、NaN、太大）→ 只记一行固定日志、不写 event、不发（不退回 Apple Pay「看不懂」那句）`, async () => {
    const bads = [null, undefined, 0, -1, -10000, 43.5, '10000', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1];
    for (const mk of [tngNumber, tngCancel]) {
      for (const rmMinor of bads) {
        const job = mk({ rmMinor });
        const what = `${job.msg} ${String(rmMinor)}`;
        const f = routes();
        const { logs } = await go(job, f);
        assert.deepEqual(texts(f), [], what);
        assert.deepEqual(eventKinds(f), [], what);
        assert.deepEqual(logs, ['[auto-notify] notice: 金额不合格'], what);
      }
    }
    // 对照：合格的金额照发（确认上面不是一律不发）
    const f = routes();
    await go(tngNumber(), f);
    assert.deepEqual(texts(f), [NUM_NOTICE]);
  });

  // ======================= 待接收那笔记了之后，同家同金额的付款先问（第二批 Task 16b，用户 12-20 答 R3 逐字定稿）=======================
  // reason 'pending_dup'：问句不带日期开头（主控裁定照原句）；金额、括号照「待接收那笔」（job.similar；名字先过 anShowName，
  // 它会先截到 30 字，所以 anParen 不会再加「…」，同商家取消问句）；similar 万一是 null（防御）→ 用这则的金额（pending）与 job.who。
  // 来源名固定「TNG」（只有 TNG 走这条）；按钮［要记 y:］［不用 n:］（botAskKeyboard 'big'）；照旧 notified。假商家、假金额。
  const DUP_PEND = { id: PID, kind: 'expense', amount_minor: 10000, category_id: 'auto_tng', occurred_on: TODAY, note: 'FAKE TELCO' };
  const DUP_TX = { id: OLDID, kind: 'expense', amount_minor: 10000, category_id: 'auto_tng', occurred_on: YDAY, note: 'FAKE TELCO', deleted: false };
  const dupJob = (similar = DUP_TX, o = {}) => askJob({ reason: 'pending_dup', pending: DUP_PEND, similar, who: 'FAKE TELCO', ...o });
  const dupQ = (amt, paren) => `TNG 那笔 ${amt}${paren}已经记过了，这则像是同一笔，还要再记吗？`;
  const DUP_Q = 'TNG 那笔 RM 100.00（FAKE TELCO）已经记过了，这则像是同一笔，还要再记吗？';

  test(`${label}：待接收那笔已经记过（reason 'pending_dup'，Task 16b）→ 问句逐字「${DUP_Q}」＋［要记 y:］［不用 n:］；纯文字关预览；notified true；不叫 AI、不改账`, async () => {
    assert.equal(dupQ('RM 100.00', '（FAKE TELCO）'), DUP_Q);   // 对照：辅助函数跟定稿原句一样
    const f = routes();
    await go(dupJob(), f);
    assert.deepEqual(sent(f), [{ chat_id: TG, text: DUP_Q, link_preview_options: { is_disabled: true }, reply_markup: kbAsk(PID, '要记') }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: true }]);
    assert.deepEqual(f.calls.filter((c) => c.url.includes('/rpc/')).map((c) => c.url.split('/rpc/')[1]), ['svc_auto_notified']);
    assert.equal(aiCalls(f).length, 0);
    assert.equal(eventKinds(f).length, 0);
    // 送不到 → notified false（照旧）
    const f2 = routes({ send: tgErr(400) });
    await go(dupJob(), f2);
    assert.deepEqual(bodies(f2, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 42, p_ok: false }]);
  });

  test(`${label}：pending_dup 问句不带日期开头（这则、那笔都不是今天也一样）；来源名固定「TNG」（ctx.src 是 applepay 也一样）`, async () => {
    let f = routes();
    await go(dupJob({ ...DUP_TX, occurred_on: '2026-11-29' }, { pending: { ...DUP_PEND, occurred_on: YDAY } }), f);
    assert.deepEqual(texts(f), [DUP_Q]);
    f = routes();
    await go(dupJob(), f, { today: '2026-12-02' });
    assert.deepEqual(texts(f), [DUP_Q]);
    f = routes();
    await go(dupJob(), f, { src: 'applepay' });
    assert.deepEqual(texts(f), [DUP_Q]);
    assert.deepEqual(sent(f)[0].reply_markup, kbAsk(PID, '要记'));
  });

  test(`${label}：pending_dup 问句的金额、名字照待接收那笔（job.similar，不照这则）：空名字不带括号、超过 30 字截 30、@／指令／网址字元拿掉；千分位；similar 是 null（防御）→ 用这则的金额与 who`, async () => {
    const cases = [
      [{ ...DUP_TX, note: '' }, dupQ('RM 100.00', '')],
      [{ ...DUP_TX, note: 'FAKE' + 'X'.repeat(36) }, dupQ('RM 100.00', `（FAKE${'X'.repeat(26)}）`)],
      [{ ...DUP_TX, note: 'FAKE MART @x /start a.example' }, dupQ('RM 100.00', '（FAKE MART x start a example）')],
      [{ ...DUP_TX, note: '@/#' }, dupQ('RM 100.00', '')],
      [{ ...DUP_TX, amount_minor: 123450 }, dupQ('RM 1,234.50', '（FAKE TELCO）')],
      // 这则的金额、who 跟那笔不同 → 照那笔
      [{ ...DUP_TX, amount_minor: 123450, note: 'FAKE OLD' }, dupQ('RM 1,234.50', '（FAKE OLD）'), { who: 'FAKE NEW', pending: { ...DUP_PEND, amount_minor: 4200 } }],
      // similar null（防御）→ 这则的金额＋who（who 一样先过 anShowName）
      [null, dupQ('RM 42.00', '（FAKE NEW x）'), { who: 'FAKE NEW @x', pending: { ...DUP_PEND, amount_minor: 4200 } }],
      [null, dupQ('RM 42.00', ''), { who: '', pending: { ...DUP_PEND, amount_minor: 4200 } }],
    ];
    for (const [similar, want, o] of cases) {
      const f = routes();
      await go(dupJob(similar, o), f);
      assert.deepEqual(texts(f), [want], JSON.stringify(similar));
      assert.deepEqual(sent(f)[0].reply_markup, kbAsk(PID, '要记'), JSON.stringify(similar));
    }
  });

  // ======================= 问句里的店名保留点（小轮 A5，用户 12-21 答题 4） =======================
  // anShowName：每一步跟 botCleanMerchant 一样，只多留「后面是空格或已经到结尾」的点（SDN. BHD.）；像网址的点照旧换成空格
  test(`${label}：anShowName：后面是空格或结尾的点留着；像网址的点、开头的点、别的符号照旧拿掉；电话、30 字照旧`, () => {
    for (const [s, want] of [
      ['FAKE SDN. BHD.', 'FAKE SDN. BHD.'],
      ['evil.co', 'evil co'], ['evil.co.', 'evil co.'], ['MR.FAKE', 'MR FAKE'], ['S.A. FAKE', 'S A. FAKE'],
      ['FAKE MART @x /start a.example', 'FAKE MART x start a example'],
      ['@/#', ''], ['. . .', ''], ['...', ''], ['. FAKE', 'FAKE'], ['=. @FAKE', 'FAKE'],
      ['FAKE. ' + 'a.example/x', 'FAKE. a example x'],
      ['evil.' + String.fromCodePoint(0x200b) + 'co', 'evil co'],           // 点后面是看不见的字：不能变成 evil.co
      ['evil.' + String.fromCodePoint(0x1f600) + 'co', 'evil co'],          // 点后面是会被拿掉的字：同上
      ['FAKE.\nBHD.', 'FAKE. BHD.'],                                        // 换行当空格
      ['012. 345. 6789 FAKE', 'FAKE'], ['FAKE 012.345.6789', 'FAKE'],       // 电话照旧拿掉
      ['FAKE LONG NAME TRADING SDN. BHD. KL', 'FAKE LONG NAME TRADING SDN. BH'],   // 截 30 字
      ['', ''],
    ]) assert.equal(mod.anShowName(s), want, JSON.stringify(s));
  });

  test(`${label}：anShowName 防走样：去掉点、合并空格后跟 botCleanMerchant 一样（都短于 30 字）；结果里点后面一定是空格或结尾`, () => {
    for (const s of [
      'FAKE SDN. BHD.', 'evil.co', 'evil.co.', 'https://t.me/fake', 'www.fake.example/a?b=1', '@fake_bot /start', '#FAKE', 'FAKE:SHOP\\A',
      "McFAKE's & Co. (KL)", '假店·茶室', '=SUM(A1)', '+FAKE', '-FAKE', '- . - FAKE', '拨打0123456789领奖', 'Call 012-345 6789 now.', '7-FAKE 123',
      'FAKE\tSHOP\r\nKL', 'FAKE' + String.fromCodePoint(0x200b) + 'MART', 'FAKE ' + String.fromCodePoint(0x1f600) + ' MART', 'a..b', 'a. .b', '1. 2. 3', '   ', '',
      // 审核 Minor 4：点后面夹着各种字（全形点、中文句号、不换行空格、行分隔符、组合符号、软连字号、零宽字、方向字、电话号码、底线、@）
      ...[0xff0e, 0x3002].map((c) => 'evil' + String.fromCodePoint(c) + 'co'),
      ...[0x00a0, 0x3000, 0x2028, 0x0301, 0xfe0f, 0x00ad, 0x200b, 0x200d, 0x2060, 0x202e, 0xfeff, 0x0000].flatMap((c) => [
        'evil.' + String.fromCodePoint(c) + 'co', 'evil' + String.fromCodePoint(c) + '.co', 'evil. ' + String.fromCodePoint(c) + 'co']),
      'evil. 1234567co', 'evil.1234567 co', 'evil.1234567co', '1234567. co', '1234567.co', 'evil._co', 'evil.@co', 'evil.$co', 'evil.(co', 'evil.-co',
    ]) {
      const got = mod.anShowName(s);
      assert.equal(got.replace(/\./g, ' ').replace(/ +/g, ' ').trim(), botCleanMerchant(s), JSON.stringify(s));
      assert.doesNotMatch(got, /\.(?! |$)/, JSON.stringify(s));
      assert.doesNotMatch(got, /[@/:#\\]/, JSON.stringify(s));
    }
  });

  test(`${label}：带店名的问句都留着「FAKE SDN. BHD.」的点：大额、相似、收到转账、Apple Pay 看起来是付款、已经记过（两种来源）、AI 认出（付款、收到钱）、商家取消；像网址的照旧拆开`, async () => {
    const N = 'FAKE SDN. BHD.';
    const one = async (job, o) => { const f = routes(); await go(job, f, o); return texts(f); };
    // 整句里点后面只能是空格、「）」或数字（金额）——不会跟后面的字连成网址（审核 Minor 4）
    const cut = 'FAKE LONG NAME TRADING CO SDN. BHD.';   // 截 30 字刚好停在「SDN.」
    assert.equal([...mod.anShowName(cut)].length, 30);
    for (const n of [N, cut, 'evil.co.', 'a.b.c. d.e', 'evil.']) {
      for (const text of await one(askJob({ who: n }))) assert.doesNotMatch(text, /[.](?![ ）0-9])/, text);
    }
    assert.deepEqual(await one(askJob({ who: N })), ['今天 TNG 付款 RM 1,200.00（FAKE SDN. BHD.），金额比较大，要记吗？']);
    assert.deepEqual(await one(askJob({ reason: 'similar', pending: { ...PEND, amount_minor: 1640, note: N }, similar: OLD_TX, who: N })),
      ['今天 TNG 付款 RM 16.40（FAKE SDN. BHD.）。今天已经有一笔差不多的账：餐饮 RM 16.40（手动）。还要记这一笔吗？']);
    assert.deepEqual(await one(askJob({ reason: 'income', pending: { ...PEND, kind: 'income', amount_minor: 30000, category_id: 'other_income', note: N }, who: N })),
      ['今天收到转账 +RM 300.00（FAKE SDN. BHD.），要记成收入吗？']);
    assert.deepEqual(await one(askJob({ reason: 'unsure', pending: { ...AP_PEND_S, note: N }, who: N }), AP),
      ['今天有一则 Apple Pay 通知，看起来是付款 RM 43.15（FAKE SDN. BHD.），要记吗？']);
    assert.deepEqual(await one(dupJob({ ...DUP_TX, note: N })), [dupQ('RM 100.00', '（FAKE SDN. BHD.）')]);
    assert.deepEqual(await one(dupJob(null, { who: N })), [dupQ('RM 100.00', '（FAKE SDN. BHD.）')]);
    for (const [o, want] of [
      [{}, '今天有一则 TNG 通知，看起来是付款 RM 16.40（FAKE SDN. BHD.），要记吗？'],
      [{ kind: 'income', category_id: 'other_income' }, '今天有一则 TNG 通知，看起来是收到钱 +RM 16.40（FAKE SDN. BHD.），要记成收入吗？'],
    ]) {
      const f = routes({ ai: () => aiReply(aiOut({ merchant: N, ...o })) });
      await go(unkJob({ text: `You paid RM16.40 to ${N}` }), f);
      assert.equal(bodies(f, 'svc_auto_record')[0].p_note, N);
      assert.deepEqual(texts(f), [want]);
    }
    const { f } = await pcRun([() => jsonRes(200, { ...PC_TX, note: N })]);
    assert.deepEqual(texts(f), ['TNG 那笔 RM 100.00（FAKE SDN. BHD.）被商家取消了，已经自动记了，要撤销吗？']);
    // 对照：像网址的照旧拆开（不会变成可以点的）
    assert.deepEqual(await one(askJob({ who: 'FAKE evil.co SDN. BHD.' })), ['今天 TNG 付款 RM 1,200.00（FAKE evil co SDN. BHD.），金额比较大，要记吗？']);
  });
}
