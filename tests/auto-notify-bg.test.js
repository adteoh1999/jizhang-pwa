// Task 7：auto-notify 背景（anBackground）：AI 猜分类／认出、bot 讯息、重试、403 暂停、notified、notice 上限。
// 直接叫 anBackground(job, ctx)（原始档与打包档都跑）；所有网络都是假的（fakeFetch，没设定的网址会 throw）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBoth, fakeFetch, jsonRes } from './helpers/edge-fn.js';
import { BOT_DEFAULT_CATEGORIES } from '../supabase/functions/_shared/bot-categories.ts';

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

const PAY = '您已支付了RM16.40给 FAKE KOPI SDN BHD。';           // 已正规化（同步段交来的 text）
const UNK = 'You paid RM16.40 to FAKE KOPI';                    // 认不出、像付款
const TAIL = ' · TNG 自动';
// 用户 2026-12-02 定稿（逐字）：第 3 则提醒直接接这句；超限提醒
const MORE = '接下来再有看不懂的，我先不一则一则说了。';
const LIMIT_WARN = 'TNG 自动记账突然收到很多通知，有点不对劲。如果不是你弄的，到 App 把密钥作废。';

const TX = { id: TXID, kind: 'expense', amount_minor: 1640, category_id: 'other', occurred_on: TODAY, note: 'FAKE KOPI SDN BHD', deleted: false };
const PEND = { id: PID, kind: 'expense', amount_minor: 120000, category_id: 'other', occurred_on: TODAY, note: 'FAKE MART CITY' };
const OLD_TX = { id: OLDID, kind: 'expense', amount_minor: 1640, category_id: 'food', occurred_on: TODAY, note: '手动', deleted: false };

const recJob = (o = {}) => ({ kind: 'recorded', user: UID, tg: TG, eventId: 41, tx: TX, merchant: 'FAKE KOPI SDN BHD', text: PAY, ...o });
const aiJob = (o = {}) => ({ kind: 'recorded', user: UID, tg: TG, eventId: 41, tx: TX, merchant: 'FAKE KOPI SDN BHD', text: PAY, aiFrom: 'other', ...o });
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
    rpc('svc_auto_set_ai_category', () => jsonRes(200, 'done')),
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
    await go(recJob({ tx: REMIT_TX, merchant: 'FAKE PERSON', text: 'RM 26.00已成功汇款到 FAKE PERSON。' }), f,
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

  test(`${label}：已记＋关键词 → 「 · 关键词 xxx」再接尾巴；不叫 AI`, async () => {
    const f = routes();
    await go(recJob({ tx: { ...TX, category_id: 'food' }, keyword: 'kopi' }), f);
    assert.deepEqual(texts(f), ['✅ 已记：餐饮 RM 16.40（FAKE KOPI SDN BHD） · 关键词 kopi' + TAIL]);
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

  // ======================= 用途①：AI 猜分类 =======================

  test(`${label}：AI 合格 → 先占次数、送整句＋今天＋分类、set_ai_category 在发讯息之前、讯息用新分类`, async () => {
    const f = routes();
    await go(aiJob(), f);
    assert.deepEqual(bodies(f, 'svc_auto_ai_reserve'), [{ p_user: UID, p_src: 'tng', p_src_max: 10, p_user_max: 30, p_site_max: 200 }]);
    assert.equal(aiCalls(f).length, 1);
    const prompt = aiCalls(f)[0].body.messages[0].content[0].text;
    assert.ok(prompt.includes(JSON.stringify(PAY)), '要送整句');
    assert.ok(prompt.includes(`今天：${TODAY}`));
    assert.ok(prompt.includes('"id":"food"') && prompt.includes('"name":"餐饮"'));
    assert.equal(aiCalls(f)[0].init.headers['x-api-key'], AIKEY);
    assert.deepEqual(bodies(f, 'svc_auto_set_ai_category'), [{ p_user: UID, p_tx: TXID, p_from: 'other', p_to: 'food' }]);
    const order = f.calls.map((c) => c.url);
    const iSet = order.findIndex((u) => u.includes('svc_auto_set_ai_category'));
    const iSend = order.findIndex((u) => u.includes('/sendMessage'));
    assert.ok(iSet >= 0 && iSend > iSet, '先改分类再发讯息');
    assert.deepEqual(texts(f), ['✅ 已记：餐饮 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    assert.deepEqual(sent(f)[0].reply_markup, kbRecorded(TXID));
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: true }]);
    assert.equal(bodies(f, 'svc_auto_ai_refund').length, 0);
  });

  test(`${label}：AI 的「今天」用 ctx.today（现在），来源用 ctx.src（不写死）`, async () => {
    const f = routes();
    await go(aiJob({ tx: { ...TX, occurred_on: YDAY } }), f, { src: 'tngx' });
    assert.ok(aiCalls(f)[0].body.messages[0].content[0].text.includes(`今天：${TODAY}`));
    assert.equal(bodies(f, 'svc_auto_ai_reserve')[0].p_src, 'tngx');
  });

  test(`${label}：用途① 金额不比（r2 I-10）：AI 金额跟通知不同，分类合格照改`, async () => {
    const f = routes({ ai: () => aiReply(aiOut({ amount: '99.99' })) });
    await go(aiJob(), f);
    assert.deepEqual(bodies(f, 'svc_auto_set_ai_category').map((b) => b.p_to), ['food']);
    assert.deepEqual(texts(f), ['✅ 已记：餐饮 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
  });

  test(`${label}：用途① AI 结果不合格（分类不在清单、收入分类、kind 不是 expense、跟原分类一样、不是物件）→ 不改分类、照发原分类`, async () => {
    const bad = [
      aiOut({ is_payment: false }),                                         // 修正 3：AI 说不是付款 → 不改
      aiOut({ category_id: 'nope' }), aiOut({ category_id: 'salary', kind: 'income' }), aiOut({ category_id: 'salary' }),
      aiOut({ kind: 'income' }), aiOut({ category_id: 'other' }), 'food', ['food'], null, 5,
    ];
    for (const data of bad) {
      const f = routes({ ai: () => aiReply(data) });
      await go(aiJob(), f);
      assert.equal(bodies(f, 'svc_auto_set_ai_category').length, 0, JSON.stringify(data));
      assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL], JSON.stringify(data));
      assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 41, p_ok: true }]);
    }
  });

  test(`${label}：set_ai_category 回 skip、出错、回空的 → 用原分类照发`, async () => {
    for (const set of [() => jsonRes(200, 'skip'), () => jsonRes(500, {}), () => new Response('', { status: 200 }), () => { throw new Error('x'); }]) {
      const f = routes({ svc_auto_set_ai_category: set });
      await go(aiJob(), f);
      assert.equal(bodies(f, 'svc_auto_set_ai_category').length, 1);
      assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
      assert.deepEqual(bodies(f, 'svc_auto_notified')[0].p_ok, true);
    }
  });

  test(`${label}：AI 逾时 → 不退次数（I-9）、照发原分类`, async () => {
    const f = routes({ ai: aiTimeout });
    await go(aiJob(), f);
    assert.equal(aiCalls(f).length, 1);
    assert.equal(bodies(f, 'svc_auto_ai_refund').length, 0);
    assert.equal(bodies(f, 'svc_auto_set_ai_category').length, 0);
    assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
  });

  test(`${label}：AI 回 HTTP 500／连不上 → 退次数（两个 id）、照发原分类；refusal 不退`, async () => {
    for (const ai of [() => jsonRes(500, { error: { type: 'api_error' } }), () => { throw new Error('连不上'); }]) {
      const f = routes({ ai });
      await go(aiJob(), f);
      assert.deepEqual(bodies(f, 'svc_auto_ai_refund'), [{ p_user: UID, p_use_id: 11, p_bot_use_id: 22 }]);
      assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    }
    const f = routes({ ai: () => jsonRes(200, { model: 'claude-haiku-5-5', stop_reason: 'refusal', content: [] }) });
    await go(aiJob(), f);
    assert.equal(bodies(f, 'svc_auto_ai_refund').length, 0);
    assert.equal(texts(f).length, 1);
  });

  test(`${label}：reserve 回 why 'src'／'user'／'site'、出错、格式不对 → 不叫 AI、不退次数、照发原分类`, async () => {
    for (const reserve of [
      () => jsonRes(200, { ok: false, why: 'src' }), () => jsonRes(200, { ok: false, why: 'user' }), () => jsonRes(200, { ok: false, why: 'site' }),
      () => jsonRes(500, {}), () => jsonRes(200, null), () => jsonRes(200, 'ok'),
    ]) {
      const f = routes({ svc_auto_ai_reserve: reserve });
      await go(aiJob(), f);
      assert.equal(bodies(f, 'svc_auto_ai_reserve').length, 1);
      assert.equal(aiCalls(f).length, 0);
      assert.equal(bodies(f, 'svc_auto_ai_refund').length, 0);
      assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    }
  });

  test(`${label}：AI key 没设或不合格 → 不占次数、不叫 AI、照发`, async () => {
    for (const aiKey of [undefined, '', 'sk-ant-short', 'not-a-key-' + 'x'.repeat(40)]) {
      const f = routes();
      await go(aiJob(), f, { aiKey });
      assert.equal(bodies(f, 'svc_auto_ai_reserve').length, 0);
      assert.equal(aiCalls(f).length, 0);
      assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    }
  });

  test(`${label}：AI 成功有 usage → console.log 一行「AI 用量」（只有两个数字）`, async () => {
    const f = routes({ ai: () => aiReply(aiOut(), { usage: { input_tokens: 321, output_tokens: 45 } }) });
    const r = await go(aiJob(), f);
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

  test(`${label}：商家／名字是空的 → 不带括号；超过 30 字 → 截 30 字（显示前过 botCleanMerchant，同「AI 认出」）`, async () => {
    let f = routes();
    await go(askJob({ who: '' }), f);
    assert.deepEqual(texts(f), ['今天 TNG 付款 RM 1,200.00，金额比较大，要记吗？']);
    f = routes();
    await go(askJob({ who: 'FAKE' + 'X'.repeat(36) }), f);
    assert.deepEqual(texts(f), [`今天 TNG 付款 RM 1,200.00（FAKE${'X'.repeat(26)}），金额比较大，要记吗？`]);
  });

  test(`${label}：整体审核 M-6：大额、相似、转账问句的商家／名字显示前过 botCleanMerchant（@名字、/指令、网址字元拿掉）；不改存的备注`, async () => {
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
    assert.deepEqual(texts(f), ['今天有一则 TNG 通知，看起来是餐饮 RM 16.40（FAKE KOPI），要记吗？']);
    f = routes();
    await go(unkJob({ occurredOn: D1 }), f, { today: D2 });
    assert.equal(bodies(f, 'svc_auto_record')[0].p_occurred_on, D1);
    assert.deepEqual(texts(f), ['12月1日有一则 TNG 通知，看起来是餐饮 RM 16.40（FAKE KOPI），要记吗？']);
  });

  test(`${label}：问句带日期｜「已记」讯息不变：今天不带日期、不是今天才在后面带「 · M月D日」`, async () => {
    let f = routes();
    await go(recJob({ tx: { ...TX, occurred_on: D2 } }), f, { today: D2 });
    assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD）' + TAIL]);
    f = routes();
    await go(recJob({ tx: { ...TX, occurred_on: D1 } }), f, { today: D2 });
    assert.deepEqual(texts(f), ['✅ 已记：其他 RM 16.40（FAKE KOPI SDN BHD） · 12月1日' + TAIL]);
  });

  // ======================= 用途②：AI 认出（ai_unknown） =======================

  test(`${label}：AI 认出 → svc_auto_record(mode 'ask'、p_hash null、日期 job.occurredOn) → 「AI 认出」问句；notified true`, async () => {
    const f = routes();
    await go(unkJob({ occurredOn: YDAY }), f);
    assert.deepEqual(bodies(f, 'svc_auto_ai_reserve'), [{ p_user: UID, p_src: 'tng', p_src_max: 10, p_user_max: 30, p_site_max: 200 }]);
    const prompt = aiCalls(f)[0].body.messages[0].content[0].text;
    assert.ok(prompt.includes(JSON.stringify(UNK)) && prompt.includes(`今天：${TODAY}`));
    assert.deepEqual(bodies(f, 'svc_auto_record'), [{
      p_user: UID, p_telegram_id: TG, p_src: 'tng', p_hash: null, p_window_sec: 172800, p_mode: 'ask', p_kind: 'expense',
      p_amount_minor: 1640, p_category_id: 'food', p_occurred_on: YDAY, p_note: 'FAKE KOPI', p_big_minor: 100000,
    }]);
    assert.deepEqual(sent(f), [{
      chat_id: TG, text: '11月30日有一则 TNG 通知，看起来是餐饮 RM 16.40（FAKE KOPI），要记吗？',
      link_preview_options: { is_disabled: true }, reply_markup: kbAsk(PID, '要记'),
    }]);
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 43, p_ok: true }]);
    assert.equal(eventKinds(f).length, 0);
  });

  test(`${label}：AI 认出收入 → 「+RM」、收入分类；记账日期不跟文字里的「昨天」走（用 job.occurredOn）`, async () => {
    const text = 'FAKE 退款 RM5.00 已到账 昨天';
    const f = routes({ ai: () => aiReply(aiOut({ kind: 'income', amount: '5.00', merchant: 'FAKE', category_id: 'other_income' })) });
    await go(unkJob({ text, rmMinor: 500 }), f);
    const rec = bodies(f, 'svc_auto_record')[0];
    assert.equal(rec.p_kind, 'income');
    assert.equal(rec.p_category_id, 'other_income');
    assert.equal(rec.p_occurred_on, TODAY);
    assert.equal(rec.p_note, 'FAKE');
    assert.deepEqual(texts(f), ['今天有一则 TNG 通知，看起来是其他收入 +RM 5.00（FAKE），要记吗？']);
  });

  test(`${label}：AI 的商家不是原文的一段 → 备注空的、问句不带括号；是原文的一段但有网址 → 过 tngSafeNote`, async () => {
    for (const merchant of ['FAKE KOPI HQ', 'www.evil.example', 'fake kopi']) {
      const f = routes({ ai: () => aiReply(aiOut({ merchant })) });
      await go(unkJob(), f);
      assert.equal(bodies(f, 'svc_auto_record')[0].p_note, '', merchant);
      assert.deepEqual(texts(f), ['今天有一则 TNG 通知，看起来是餐饮 RM 16.40，要记吗？'], merchant);
    }
    const text = 'You paid RM16.40 to www.FAKE.example';
    const f = routes({ ai: () => aiReply(aiOut({ merchant: 'www.FAKE.example' })) });
    await go(unkJob({ text }), f);
    assert.equal(bodies(f, 'svc_auto_record')[0].p_note, 'FAKE.example');
  });

  test(`${label}：修正 4：「AI 认出」问句显示的商家再过 botCleanMerchant（@名字、/指令、网址字元拿掉）；存的备注照旧`, async () => {
    const text = 'You paid RM16.40 to @FAKE_KOPI /start www.FAKE.example';
    const f = routes({ ai: () => aiReply(aiOut({ merchant: '@FAKE_KOPI /start www.FAKE.example' })) });
    await go(unkJob({ text }), f);
    assert.equal(bodies(f, 'svc_auto_record')[0].p_note, '@FAKE_KOPI /start FAKE.example');
    assert.deepEqual(texts(f), ['今天有一则 TNG 通知，看起来是餐饮 RM 16.40（FAKEKOPI start FAKE example），要记吗？']);
    // 清完是空的 → 不带括号
    const f2 = routes({ ai: () => aiReply(aiOut({ merchant: '@/#' })) });
    await go(unkJob({ text: 'You paid RM16.40 to @/#' }), f2);
    assert.equal(bodies(f2, 'svc_auto_record')[0].p_note, '@/#');
    assert.deepEqual(texts(f2), ['今天有一则 TNG 通知，看起来是餐饮 RM 16.40，要记吗？']);
  });

  test(`${label}：用途② 不合格 → 不记、改发 notice：金额不在原文、数字在原文但不是 RM 金额、分类不在清单、收支不符、不是付款、外币`, async () => {
    const cases = [
      [UNK, aiOut({ amount: '99.00' })],
      ['You paid RM16.40 to FAKE 7 KOPI', aiOut({ amount: '7' })],
      [UNK, aiOut({ category_id: 'nope' })],
      [UNK, aiOut({ kind: 'income' })],                                   // 分类 food 是支出
      [UNK, aiOut({ kind: 'expense', category_id: 'salary' })],           // 分类 salary 是收入
      [UNK, aiOut({ is_payment: false })],
      [UNK, aiOut({ currency: 'other' })],
      [UNK, 'food'],
    ];
    for (const [text, data] of cases) {
      const f = routes({ ai: () => aiReply(data) });
      await go(unkJob({ text }), f);
      const what = text + ' ' + JSON.stringify(data);
      assert.equal(bodies(f, 'svc_auto_record').length, 0, what);
      assert.deepEqual(eventKinds(f), ['notice'], what);
      assert.deepEqual(texts(f), ['有一则 RM 16.40 的 TNG 通知我看不懂，没记到，截图传给我就好。'], what);
    }
  });

  test(`${label}：用途② 用不了（没 key、reserve why src、reserve 出错、AI 逾时、AI 500）→ notice；逾时不退、500 退`, async () => {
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
      assert.deepEqual(eventKinds(f), ['notice'], what);
      assert.equal(texts(f).length, 1, what);
    }
  });

  test(`${label}：用途② record 回 gone → 照原因写 event（no_tg／paused／no_key 不写／其他 error）、不发讯息；dup → 什么都不做`, async () => {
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

  test(`${label}：修正 2：用途② record 出错／格式不对 → event 'error'（等 1500 毫秒）再改发提醒（notice，4000 毫秒）`, async () => {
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

  test(`${label}：用途② record 回 recorded（防御用）→ 发已记讯息＋尾巴、notified`, async () => {
    const f = routes({ svc_auto_record: () => jsonRes(200, { status: 'recorded', tx: { ...TX, category_id: 'food', note: 'FAKE KOPI' }, event_id: 44 }) });
    await go(unkJob(), f);
    assert.deepEqual(texts(f), ['✅ 已记：餐饮 RM 16.40（FAKE KOPI）' + TAIL]);
    assert.deepEqual(sent(f)[0].reply_markup, kbRecorded(TXID));
    assert.deepEqual(bodies(f, 'svc_auto_notified'), [{ p_user: UID, p_event_id: 44, p_ok: true }]);
  });

  test(`${label}：用途② 来源用 ctx.src（reserve、record、event 都是）`, async () => {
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

  test(`${label}：逾时：AI 8000、送讯息 5000、rpc 4000 毫秒`, async () => {
    const f = routes();
    const seen = await withTimeouts(() => go(aiJob(), f));
    assert.equal(seen.length, f.calls.length);
    f.calls.forEach((c, i) => {
      const want = c.url.includes('anthropic') ? 8000 : c.url.includes('/sendMessage') ? 5000 : 4000;
      assert.equal(seen[i], want, c.url.replace(BOT, 'BOT'));
    });
    assert.ok(f.calls.some((c) => c.url.includes('anthropic')) && f.calls.some((c) => c.url.includes('sendMessage')));
  });

  // ======================= 永不 throw、日志 =======================

  test(`${label}：任何 rpc throw／回 500 都不往外丢（每一种 job）`, async () => {
    const boom = () => { throw new Error('FAKE KOPI boom'); };
    const all = (h) => routes({
      svc_auto_ai_reserve: h, svc_auto_ai_refund: h, svc_auto_set_ai_category: h, svc_auto_record: h,
      svc_auto_notified: h, svc_auto_tg_blocked: h, svc_auto_event: h,
    });
    for (const h of [boom, () => jsonRes(500, {})]) {
      for (const job of [recJob(), aiJob(), askJob(), unkJob(), noticeJob(), warnJob()]) {
        const f = all(h);
        await go(job, f);            // go 会确认回 undefined、没 throw
      }
      // 送讯息也失败（403 → tg_blocked 也失败）
      await go(recJob(), routes({ send: tgErr(403), svc_auto_tg_blocked: h, svc_auto_notified: h }));
    }
  });

  test(`${label}：fetch 本身同步 throw、ctx 或 job 坏掉 → 照样不 throw`, async () => {
    const f = () => { throw new Error('FAKE sync'); };
    for (const job of [recJob(), aiJob(), askJob(), unkJob(), noticeJob(), warnJob()]) {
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
      [aiJob(), { ai: () => jsonRes(500, { error: { type: 'api_error', message: 'FAKE KOPI' } }) }],
      [aiJob(), { ai: aiTimeout }],
      [aiJob(), { svc_auto_ai_reserve: () => jsonRes(200, { ok: false, why: 'FAKE KOPI' }) }],
      [aiJob(), { svc_auto_set_ai_category: () => jsonRes(500, {}) }],
      [unkJob(), { svc_auto_record: () => jsonRes(500, {}) }],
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
}
