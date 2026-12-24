// Task 10：设置 ›「TNG 自动记账」子页（站主试用）。纯函数（tngWhen、tngView）、auto-key 客户端（callAutoKey）、
// 跟服务器说话的流程（autoCall、keyAction、setAi…）用假 fetch 测；画面本身留给 Task 11 headless。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callAutoKey } from '../js/auto-api.js';
import {
  TNG_COPY, TNG_BUTTONS, tngView, tngWhen, autoCall, keyAction, setAi, simpleAction, loadStatus,
  tngShouldPoll, TNG_POLL_MS, TNG_POLL_MAX_MS, createLatestGate, tngButtonGroups,
} from '../js/ui/tng-page.js';
import { SUPABASE_URL, SUPABASE_KEY } from '../js/config.js';

const T = TNG_COPY;
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
// 去掉注释（/* */ 与行首或空白后的 //）：注释里提到 localStorage 不算
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const URL_AK = `${SUPABASE_URL}/functions/v1/auto-key`;
const KEY = 'jza_AbCdEfGhIjKlMnOpQrStUvWxYz0123-_';
const res = (status, obj) => new Response(obj === undefined ? null : JSON.stringify(obj), { status });
const hangUntilAbort = (url, init) => new Promise((_, reject) => {
  init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
});
// 记下 setTimeout 的毫秒数（锁住默认超时）
async function delaysOf(fn) {
  const orig = globalThis.setTimeout;
  const seen = [];
  globalThis.setTimeout = (cb, ms, ...a) => { seen.push(ms); return orig(cb, ms, ...a); };
  try { await fn(); } finally { globalThis.setTimeout = orig; }
  return seen;
}
// 把 console 各种输出都收起来（确认密钥没被印出来）
async function captureConsole(fn) {
  const names = ['log', 'info', 'warn', 'error', 'debug'];
  const orig = Object.fromEntries(names.map((n) => [n, console[n]]));
  const out = [];
  for (const n of names) console[n] = (...a) => { out.push(a.map(String).join(' ')); };
  try { await fn(); } finally { for (const n of names) console[n] = orig[n]; }
  return out;
}

// 假 auto-key：replies 依序回（每个是 Response 或 (body) => Response）；记下每次的 action、body、token
function fakeAk(replies) {
  const calls = [];
  const queue = [...replies];
  const f = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, init, body, auth: init.headers && init.headers.Authorization });
    const next = queue.shift();
    if (next === undefined) throw new Error('测试：没有预设的回应');
    return typeof next === 'function' ? next(body, init, url) : next;
  };
  f.calls = calls;
  return f;
}
const sess = (id = 'u-A', tok = `tok-${id}`) => ({ access_token: tok, user_id: id });
function depsOf(fetchFn, { online = true, sessions = [sess()], userId = 'u-A' } = {}) {
  const asked = [];
  let i = 0;
  const getSession = async (failedToken) => {
    asked.push(failedToken);
    const s = sessions[Math.min(i, sessions.length - 1)];
    i += 1;
    return typeof s === 'function' ? s() : { session: s };
  };
  return { deps: { fetchFn, userId, isOnline: () => online, getSession }, asked };
}

const ST_ON = {
  state: 'on', paused: null, tg: true, tested_at: '2026-12-01T10:00:00.000Z', seen_at: null, recorded_at: null,
  ai_ok: {}, today: { received: 3, recorded: 2, asked: 0, dropped: 1, unsupported: 0, unnotified: 0 },
};

// ---------------- 定稿文字（Global Constraints，逐字） ----------------

test('TNG_COPY：未开启页、试用期、AI 同意三段定稿逐字', () => {
  assert.equal(T.offIntro, '用 TNG 付完钱，账会自己记好，bot 也会跟你说一声记了什么；RM 1,000 以上、同一天你已经自己记过一样金额的、或别人转钱给你，会先问你。iPhone 的快捷指令只会把 TNG 通知里有 RM 的那句、通知时间和来自哪个 App 传给记账服务器，服务器不会留着原文。要 iOS 27 以上，也要先连好 Telegram。');
  assert.equal(T.trial, '试用这段时间，你的通知原文会先留 14 天，拿来改进辨认，之后就删掉。');
  // 用户 2026-12-03：AI 不再选分类、也不再收到分类名称 → 拿掉「或认得出但猜不到分类」「和你的分类名称」（并进 v4.0，不另发 v3.9.1）
  // 用户 2026-12-24：App 里的 AI 记账也算在同一个 30 次里 → 最后半句改写
  assert.equal(T.aiConsent, '有的 TNG 通知认不出来，就会把那整句通知交给 AI 服务商帮忙看，服务商一般最多存 30 天。24 小时内最多 10 次，也算进你 24 小时 30 次的 AI 次数里（bot、AI 记账合起来算）。');
  assert.ok(Object.isFrozen(T));
});

test('TNG_COPY：状态句逐字（用户 2026-12-02 定稿）', () => {
  assert.equal(T.title, 'TNG 自动记账');
  assert.equal(T.waiting, '连上了，等第一则 TNG 通知进来。');
  assert.equal(T.revokeTitle, '作废密钥？');
  assert.equal(T.revokeConfirm, '作废后快捷指令就不能用了，要重新开启才能再用。');
  assert.equal(T.regenTitle, '重新产生密钥？');
  assert.equal(T.regenConfirm, '重新产生后，快捷指令里的旧密钥马上就不能用了，要把新的贴进去。');
  assert.equal(T.reminder, '不用了的话，记得也到快捷指令把自动化关掉。iPhone 偶尔会漏掉通知，发现漏了就截图传给 bot。');
  // 用户自己按的暂停、不认得原因的暂停：同一句（用户 12-14 答 3b：钥匙共用，两页都写 TNG、Apple Pay；句号是照这页其他句子补的）
  assert.equal(T.paused, '暂停中，TNG、Apple Pay 付款都不会自动记。');
  assert.equal(T.noTg, '还没连接 Telegram，连好后会自动恢复。');
  assert.equal(T.pausedBlocked, '你把 bot 封锁了，到 Telegram 解除封锁，再回来按［继续］。');
  assert.equal(T.keyGone, '密钥只会显示一次。如果还没贴进快捷指令，按［重新产生密钥］。');
  assert.equal(T.lost, '新密钥可能已经产生了，但没传到这里。按［重新产生密钥］，再把新的贴进快捷指令。');
  assert.equal(T.copyFail, '拷贝不了，长按密钥自己拷贝。');
  assert.equal(T.net, '暂时连不上，请稍后再试');
  assert.equal(T.never, '还没有');
  assert.equal(T.today(3, 2, 0, 1), '今天收到 3 则（含 Apple Pay）、记了 2 笔、先问 0 则、略过 1 则');
  assert.equal(T.today(9, 4, 3, 2), '今天收到 9 则（含 Apple Pay）、记了 4 笔、先问 3 则、略过 2 则');
  assert.equal(T.unsupported(2), '有 2 则通知认不出是不是 TNG 的，没处理。');
  assert.equal(T.unnotified(4), '有 4 笔记好了，但 bot 没通知到你，可以到账单看。');
  assert.deepEqual([...T.steps], [
    '① 把密钥贴进快捷指令「TNG 记账」最上面的「文本」那格。',
    '② 打开「TNG 记账」→ 右上「编辑」→ 按下面的 ▶。出现「允许」时选「允许」，看到「✅ 连上了」就好。',
    '③ 第一格「的通知时」旁边的 > 里打开「自动化」；再到 ⓘ ›「隐私」打开「锁定时允许运行」。',
  ]);
});

test('TNG_BUTTONS：按钮文字（没连 Telegram 的未开启页是「先连接 Telegram」）', () => {
  assert.equal(TNG_BUTTONS.enable, '开启');
  assert.equal(TNG_BUTTONS['tg-connect'], '先连接 Telegram');
  assert.equal(TNG_BUTTONS['tg-help'], '打开说明');
  assert.equal(TNG_BUTTONS.copy, '拷贝密钥');
  assert.equal(TNG_BUTTONS.regen, '重新产生密钥');
  assert.equal(TNG_BUTTONS.pause, '暂停');
  assert.equal(TNG_BUTTONS.resume, '继续');
  assert.equal(TNG_BUTTONS.revoke, '作废密钥');
  assert.equal(TNG_BUTTONS.ai, '认不出的交给 AI');
  assert.equal(TNG_BUTTONS.retry, '重试');
});

// ---------------- tngWhen ----------------

test('tngWhen：null／空／坏字串 →「还没有」', () => {
  const now = new Date(2026, 11, 2, 21, 0);
  assert.equal(tngWhen(null, now), '还没有');
  assert.equal(tngWhen('', now), '还没有');
  assert.equal(tngWhen('不是时间', now), '还没有');
  assert.equal(tngWhen(undefined, now), '还没有');
});

test('tngWhen：同一天（装置本地时间）→「今天 HH:MM」；半夜 00:05 也是今天', () => {
  const now = new Date(2026, 11, 2, 21, 0);
  assert.equal(tngWhen(new Date(2026, 11, 2, 20, 15).toISOString(), now), '今天 20:15');
  assert.equal(tngWhen(new Date(2026, 11, 2, 0, 5).toISOString(), now), '今天 00:05');
  const early = new Date(2026, 11, 2, 0, 6);
  assert.equal(tngWhen(new Date(2026, 11, 2, 0, 5).toISOString(), early), '今天 00:05');
  // 前一天 23:59 不是今天
  assert.equal(tngWhen(new Date(2026, 11, 1, 23, 59).toISOString(), early), '昨天 23:59');
});

test('tngWhen：前一天 →「昨天 HH:MM」，跨月、跨年都算', () => {
  assert.equal(tngWhen(new Date(2026, 11, 1, 20, 15).toISOString(), new Date(2026, 11, 2, 9, 0)), '昨天 20:15');
  // 跨月：12 月 1 日 00:05 看 11 月 30 日 23:50
  assert.equal(tngWhen(new Date(2026, 10, 30, 23, 50).toISOString(), new Date(2026, 11, 1, 0, 5)), '昨天 23:50');
  // 跨年
  assert.equal(tngWhen(new Date(2026, 11, 31, 8, 3).toISOString(), new Date(2027, 0, 1, 10, 0)), '昨天 08:03');
});

test('tngWhen：其他 →「12 月 1 日 20:15」（月日不补零）；不同年份前面加年', () => {
  const now = new Date(2026, 11, 3, 9, 0);
  assert.equal(tngWhen(new Date(2026, 11, 1, 20, 15).toISOString(), now), '12 月 1 日 20:15');
  assert.equal(tngWhen(new Date(2026, 10, 28, 7, 5).toISOString(), now), '11 月 28 日 07:05');
  assert.equal(tngWhen(new Date(2025, 11, 1, 20, 15).toISOString(), now), '2025 年 12 月 1 日 20:15');
  // 手机时钟慢、时间在「明天」：照日期显示，不说今天
  assert.equal(tngWhen(new Date(2026, 11, 4, 1, 0).toISOString(), now), '12 月 4 日 01:00');
});

// ---------------- tngView ----------------

test('tngView：还没载入 → loading；错误 → 那句话＋重试；不认得的 state 当错误', () => {
  assert.deepEqual(tngView(null), { state: 'loading', lines: [T.loading], buttons: [] });
  assert.deepEqual(tngView({ state: 'error', message: '登录已过期' }), { state: 'error', lines: ['登录已过期'], buttons: ['retry'] });
  assert.deepEqual(tngView({ state: 'error' }), { state: 'error', lines: [T.net], buttons: ['retry'] });
  assert.deepEqual(tngView({ state: 'weird' }), { state: 'error', lines: [T.net], buttons: ['retry'] });
});

test('tngView off：站主多试用期那句；连了 Telegram（或还不知道）→［开启］；没连 →［先连接 Telegram］', () => {
  const off = { state: 'off' };
  assert.deepEqual(tngView(off, { owner: true, tgLinked: true }), { state: 'off', lines: [T.offIntro, T.trial], buttons: ['enable'] });
  assert.deepEqual(tngView(off, { owner: false, tgLinked: true }), { state: 'off', lines: [T.offIntro], buttons: ['enable'] });
  assert.deepEqual(tngView(off, { owner: true, tgLinked: false }).buttons, ['tg-connect']);
  assert.deepEqual(tngView(off, { owner: true, tgLinked: null }).buttons, ['enable']);
  // 没钥匙：手上的密钥、lost 都不算
  assert.deepEqual(tngView(off, { owner: true, tgLinked: true, key: KEY, lost: true }), { state: 'off', lines: [T.offIntro, T.trial], buttons: ['enable'] });
});

test('tngView setup：拿到密钥 → 密钥只这一次＋三步＋［拷贝密钥］［作废密钥］', () => {
  const v = tngView({ ...ST_ON, state: 'setup', tested_at: null }, { key: KEY });
  assert.deepEqual(v, { state: 'setup', lines: [T.keyOnce, ...T.steps], buttons: ['copy', 'revoke'] });
  assert.ok(!v.lines.some((l) => l.includes(KEY)), '密钥不放在 lines 里（画面另外显示）');
});

test('tngView setup：离开再回来没有密钥 →「密钥只会显示一次…」＋三步＋［重新产生密钥］', () => {
  assert.deepEqual(tngView({ ...ST_ON, state: 'setup', tested_at: null }, { key: null }),
    { state: 'setup', lines: [T.keyGone, ...T.steps], buttons: ['regen', 'revoke'] });
});

test('tngView tg：有钥匙但没连 Telegram → 那句＋［打开说明］；手上有密钥时照样显示密钥与步骤', () => {
  assert.deepEqual(tngView({ ...ST_ON, state: 'tg', tg: false }), { state: 'tg', lines: [T.noTg], buttons: ['tg-help', 'regen', 'revoke'] });
  assert.deepEqual(tngView({ ...ST_ON, state: 'tg', tg: false, tested_at: null }, { key: KEY }),
    { state: 'setup', lines: [T.keyOnce, ...T.steps, T.noTg], buttons: ['copy', 'tg-help', 'revoke'] });
});

test('tngView paused：bot 被封锁有自己的句子；用户自己按的、不认得的原因用同一句「暂停中…」＋［继续］', () => {
  assert.deepEqual(tngView({ ...ST_ON, state: 'paused', paused: 'user' }), { state: 'paused', lines: [T.paused], buttons: ['resume', 'regen', 'revoke'] });
  assert.deepEqual(tngView({ ...ST_ON, state: 'paused', paused: 'tg_blocked' }), { state: 'paused', lines: [T.pausedBlocked], buttons: ['resume', 'regen', 'revoke'] });
  assert.deepEqual(tngView({ ...ST_ON, state: 'paused', paused: 'x' }).lines, [T.paused]);
  assert.deepEqual(tngView({ ...ST_ON, state: 'paused', paused: null }).lines, ['暂停中，TNG、Apple Pay 付款都不会自动记。']);
  assert.deepEqual(tngView({ ...ST_ON, state: 'paused', paused: 'tg_blocked' }).lines, ['你把 bot 封锁了，到 Telegram 解除封锁，再回来按［继续］。']);
  // 暂停中按了重新产生（reset 不动 paused）：密钥＋步骤＋原因＋［继续］
  assert.deepEqual(tngView({ ...ST_ON, state: 'paused', paused: 'user', tested_at: null }, { key: KEY }),
    { state: 'setup', lines: [T.keyOnce, ...T.steps, T.paused], buttons: ['copy', 'resume', 'revoke'] });
});

test('tngView waiting：已连上等第一则＋提醒；手上的密钥不再显示', () => {
  const v = { state: 'waiting', lines: [T.waiting, T.reminder], buttons: ['regen', 'revoke'] };
  assert.deepEqual(tngView({ ...ST_ON, state: 'waiting' }), v);
  assert.deepEqual(tngView({ ...ST_ON, state: 'waiting' }, { key: KEY }), v);
});

test('tngView on：最近收到／最近一次自动记、今天数字、AI 开关、暂停、作废、提醒', () => {
  const now = new Date(2026, 11, 2, 21, 0);
  const st = { ...ST_ON, seen_at: new Date(2026, 11, 2, 20, 15).toISOString(), recorded_at: new Date(2026, 11, 1, 8, 0).toISOString() };
  assert.deepEqual(tngView(st, { now, key: KEY }), {
    state: 'on',
    lines: ['最近收到通知：今天 20:15', '最近一次自动记：昨天 08:00', '今天收到 3 则（含 Apple Pay）、记了 2 笔、先问 0 则、略过 1 则', T.reminder],
    buttons: ['ai', 'pause', 'regen', 'revoke'],
    ai: false,
  });
  assert.equal(tngView({ ...st, ai_ok: { tng: true } }, { now }).ai, true);
  assert.equal(tngView({ ...st, ai_ok: { applepay: true } }, { now }).ai, false);
  assert.equal(tngView({ ...st, ai_ok: null }, { now }).ai, false);
  assert.deepEqual(tngView({ ...ST_ON }, { now }).lines.slice(0, 2), ['最近收到通知：还没有', '最近一次自动记：还没有']);
});

test('tngView on：今天那行四个数字各自对上 SQL 的 received／recorded／asked／dropped（整体审核 I-1）', () => {
  const now = new Date(2026, 11, 2, 21, 0);
  const st = { ...ST_ON, today: { received: 9, recorded: 4, asked: 3, dropped: 2, unsupported: 0, unnotified: 0 } };
  assert.equal(tngView(st, { now }).lines[2], '今天收到 9 则（含 Apple Pay）、记了 4 笔、先问 3 则、略过 2 则');
});

test('tngView on：unsupported／unnotified > 0 才多一行；数字不对当 0', () => {
  const now = new Date(2026, 11, 2, 21, 0);
  const st = { ...ST_ON, today: { received: 5, recorded: 2, asked: 1, dropped: 1, unsupported: 2, unnotified: 1 } };
  assert.deepEqual(tngView(st, { now }).lines.slice(2), [
    '今天收到 5 则（含 Apple Pay）、记了 2 笔、先问 1 则、略过 1 则',
    '有 2 则通知认不出是不是 TNG 的，没处理。',
    '有 1 笔记好了，但 bot 没通知到你，可以到账单看。',
    T.reminder,
  ]);
  const bad = { ...ST_ON, today: { received: -1, recorded: '2', asked: 'x', dropped: null, unsupported: 'x', unnotified: 1.5 } };
  assert.deepEqual(tngView(bad, { now }).lines.slice(2), ['今天收到 0 则（含 Apple Pay）、记了 0 笔、先问 0 则、略过 0 则', T.reminder]);
  assert.deepEqual(tngView({ ...ST_ON, today: null }, { now }).lines.slice(2), ['今天收到 0 则（含 Apple Pay）、记了 0 笔、先问 0 则、略过 0 则', T.reminder]);
});

test('tngView：「来源不认识」那句在 setup（有或没有密钥）、waiting 也显示（整体审核 I-2：第一次接通失败也看得到原因）', () => {
  const today = { received: 2, recorded: 0, asked: 0, dropped: 0, unsupported: 2, unnotified: 0 };
  const U = '有 2 则通知认不出是不是 TNG 的，没处理。';
  // setup、手上有密钥：密钥＋三步＋那句
  assert.deepEqual(tngView({ ...ST_ON, state: 'setup', tested_at: null, seen_at: null, today }, { key: KEY }),
    { state: 'setup', lines: [T.keyOnce, ...T.steps, U], buttons: ['copy', 'revoke'] });
  // setup、回来没密钥
  assert.deepEqual(tngView({ ...ST_ON, state: 'setup', tested_at: null, seen_at: null, today }),
    { state: 'setup', lines: [T.keyGone, ...T.steps, U], buttons: ['regen', 'revoke'] });
  // waiting：在提醒之前
  assert.deepEqual(tngView({ ...ST_ON, state: 'waiting', seen_at: null, today }),
    { state: 'waiting', lines: [T.waiting, U, T.reminder], buttons: ['regen', 'revoke'] });
  assert.deepEqual(tngView({ ...ST_ON, state: 'waiting', seen_at: null, today }, { key: KEY }).lines, [T.waiting, U, T.reminder]);
  // 0、数字不对、没有 today → 不显示
  assert.deepEqual(tngView({ ...ST_ON, state: 'waiting', today: { ...today, unsupported: 0 } }).lines, [T.waiting, T.reminder]);
  assert.deepEqual(tngView({ ...ST_ON, state: 'setup', tested_at: null, today: { unsupported: 'x' } }).lines, [T.keyGone, ...T.steps]);
  assert.deepEqual(tngView({ ...ST_ON, state: 'setup', tested_at: null, today: null }).lines, [T.keyGone, ...T.steps]);
  // lost 画面只说 lost（要用户先重新产生）
  assert.deepEqual(tngView({ ...ST_ON, state: 'setup', today }, { lost: true }).lines, [T.lost]);
});

test('tngView 第 2 轮：手上有新密钥而 tested_at 是 null → 不管服务器 state（on／waiting）都显示密钥＋三步', () => {
  const seenAt = '2026-12-01T11:00:00.000Z';
  const v = { state: 'setup', lines: [T.keyOnce, ...T.steps], buttons: ['copy', 'revoke'] };
  // reset 前收过通知：seen_at 还在，服务器说 on
  assert.deepEqual(tngView({ ...ST_ON, state: 'on', tested_at: null, seen_at: seenAt }, { key: KEY }), v);
  assert.deepEqual(tngView({ ...ST_ON, state: 'waiting', tested_at: null }, { key: KEY }), v);
  // 来源不认识那句照样显示
  const today = { received: 2, recorded: 0, asked: 0, dropped: 0, unsupported: 2, unnotified: 0 };
  assert.deepEqual(tngView({ ...ST_ON, state: 'on', tested_at: null, seen_at: seenAt, today }, { key: KEY }).lines,
    [T.keyOnce, ...T.steps, '有 2 则通知认不出是不是 TNG 的，没处理。']);
  // 没有密钥 → 照服务器的 state（I-2：没测过但收过通知 → 已开启画面）
  assert.equal(tngView({ ...ST_ON, state: 'on', tested_at: null, seen_at: seenAt }).state, 'on');
  // tested_at 有值 → 已开启画面，手上的密钥不显示
  assert.equal(tngView({ ...ST_ON, seen_at: seenAt }, { key: KEY }).state, 'on');
});

test('tngShouldPoll 第 2 轮：手上有新密钥、tested_at 是 null、服务器说 on／waiting → 照样每 5 秒问（等测试成功才收起密钥）', () => {
  const s = { state: 'on', tested_at: null };
  assert.equal(tngShouldPoll(s, { key: true }), true);
  assert.equal(tngShouldPoll({ state: 'waiting', tested_at: null }, { key: true }), true);
  assert.equal(tngShouldPoll(s, { key: false }), false);
  assert.equal(tngShouldPoll(s), false);
  assert.equal(tngShouldPoll({ state: 'on', tested_at: '2026-12-01T12:00:00.000Z' }, { key: true }), false);
  assert.equal(tngShouldPoll(s, { key: true, lost: true }), false);
  assert.equal(tngShouldPoll(s, { key: true, hidden: true }), false);
  assert.equal(tngShouldPoll(s, { key: true, elapsedMs: TNG_POLL_MAX_MS + 1 }), false);
  // tg／paused 照旧不问（有自己的原因句）
  assert.equal(tngShouldPoll({ state: 'paused', tested_at: null }, { key: true }), false);
  assert.equal(tngShouldPoll({ state: 'tg', tested_at: null }, { key: true }), false);
});

test('openTngPage 轮询把手上有没有密钥交给 tngShouldPoll（读原始码）', () => {
  const src = readFileSync(new URL('../js/ui/tng-page.js', import.meta.url), 'utf8');
  const start = src.indexOf('const pollTimer = setInterval(() => {');
  assert.ok(start >= 0, '找不到轮询');
  const end = src.indexOf('}, TNG_POLL_MS);', start);
  assert.ok(end > start, '找不到轮询结尾');
  const body = src.slice(start, end);
  assert.match(body, /const \{ st, lost, key \} = ctl\.snapshot\(\);/);
  assert.match(body, /tngShouldPoll\(st, \{ hidden: document\.hidden, elapsedMs: Date\.now\(\) - pollStart, lost, key: !!key \}\)/);
});

test('tngView lost：create／reset 没拿到密钥而状态不是 off →「新密钥可能已经产生了…」＋［重新产生密钥］', () => {
  for (const state of ['setup', 'waiting', 'on', 'tg', 'paused']) {
    assert.deepEqual(tngView({ ...ST_ON, state, paused: state === 'paused' ? 'user' : null }, { lost: true }),
      { state, lines: [T.lost], buttons: ['regen', 'revoke'] }, state);
  }
});

// ---------------- 有密钥的画面都有［重新产生密钥］（用户 2026-12-02） ----------------

test('tngView：有密钥的四种画面（waiting、on、paused 各种原因、tg）都有［重新产生密钥］，紧接在［作废密钥］前面', () => {
  const now = new Date(2026, 11, 2, 21, 0);
  for (const [st, want] of [
    [{ ...ST_ON, state: 'waiting' }, ['regen', 'revoke']],
    [{ ...ST_ON }, ['ai', 'pause', 'regen', 'revoke']],
    [{ ...ST_ON, state: 'paused', paused: 'user' }, ['resume', 'regen', 'revoke']],
    [{ ...ST_ON, state: 'paused', paused: 'tg_blocked' }, ['resume', 'regen', 'revoke']],
    [{ ...ST_ON, state: 'paused', paused: 'x' }, ['resume', 'regen', 'revoke']],
    [{ ...ST_ON, state: 'tg', tg: false }, ['tg-help', 'regen', 'revoke']],
  ]) {
    const v = tngView(st, { now });
    assert.equal(v.state, st.state);
    assert.deepEqual(v.buttons, want, `${st.state} ${st.paused}`);
  }
  // 没钥匙（off）、载入中、错误：没有［重新产生密钥］
  for (const st of [{ state: 'off' }, null, { state: 'error' }]) {
    assert.ok(!tngView(st, { tgLinked: true }).buttons.includes('regen'), JSON.stringify(st));
  }
  // 手上正显示新密钥的画面不变（还是［拷贝密钥］…［作废密钥］）
  assert.deepEqual(tngView({ ...ST_ON, state: 'tg', tg: false, tested_at: null }, { key: KEY }).buttons, ['copy', 'tg-help', 'revoke']);
});

test('tngButtonGroups：画面由上往下的分组（大按钮 → 一般列 → 密钥那组），［重新产生密钥］是密钥那组第一列、［作废密钥］在它下面', () => {
  assert.deepEqual(tngButtonGroups(['ai', 'pause', 'regen', 'revoke']), { primary: [], rows: ['pause'], key: ['regen', 'revoke'] });
  assert.deepEqual(tngButtonGroups(['resume', 'regen', 'revoke']), { primary: [], rows: ['resume'], key: ['regen', 'revoke'] });
  assert.deepEqual(tngButtonGroups(['tg-help', 'regen', 'revoke']), { primary: [], rows: ['tg-help'], key: ['regen', 'revoke'] });
  assert.deepEqual(tngButtonGroups(['regen', 'revoke']), { primary: [], rows: [], key: ['regen', 'revoke'] });
  assert.deepEqual(tngButtonGroups(['copy', 'tg-help', 'resume', 'revoke']), { primary: [], rows: ['tg-help', 'resume'], key: ['revoke'] });
  assert.deepEqual(tngButtonGroups(['enable']), { primary: ['enable'], rows: [], key: [] });
  assert.deepEqual(tngButtonGroups(['tg-connect']), { primary: ['tg-connect'], rows: [], key: [] });
  assert.deepEqual(tngButtonGroups(['retry']), { primary: ['retry'], rows: [], key: [] });
  // 顺序照固定的排法，不照传进来的顺序
  assert.deepEqual(tngButtonGroups(['revoke', 'regen']).key, ['regen', 'revoke']);
  // 每个按钮（拷贝、AI 开关另外画）都刚好在一组里
  for (const id of Object.keys(TNG_BUTTONS).filter((x) => x !== 'copy' && x !== 'ai')) {
    const g = tngButtonGroups([id]);
    assert.equal(g.primary.length + g.rows.length + g.key.length, 1, id);
  }
});

test('openTngPage render：照 tngButtonGroups 由上往下画；密钥那组整组在最后，［重新产生密钥］一般列、［作废密钥］红字（读原始码）', () => {
  const src = read('../js/ui/tng-page.js');
  const start = src.indexOf('  function render() {');
  assert.ok(start >= 0, '找不到 render');
  const end = src.indexOf('  function markBusy(on) {', start);
  assert.ok(end > start, '找不到 render 结尾');
  const body = src.slice(start, end);
  assert.match(body, /const groups = tngButtonGroups\(view\.buttons\);/);
  assert.match(body, /const primary = groups\.primary\.map\(/);
  assert.match(body, /const rows = groups\.rows\.map\(/);
  assert.match(body, /const keyRows = groups\.key\.map\(\(id\) => actButton\(id, id === 'revoke' \? 'inset-row is-destructive' : 'inset-row is-action'\)\);/);
  const rcStart = body.indexOf('body.replaceChildren(...[');
  assert.ok(rcStart >= 0, '找不到 replaceChildren');
  const rcEnd = body.indexOf('].filter(Boolean));', rcStart);
  assert.ok(rcEnd > rcStart, '找不到 replaceChildren 结尾');
  const rc = body.slice(rcStart, rcEnd);
  const order = ['      card,', '      ...primary,', '      aiGroup,', '      rows.length ?', '      keyRows.length ?'].map((s) => rc.indexOf(s));
  assert.ok(order.every((i) => i >= 0), String(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order, '顺序：说明卡 → 大按钮 → AI → 一般列 → 密钥那组');
  assert.ok(!rc.includes("has('revoke')"), '［作废密钥］不再单独一组');
});

test('openTngPage：［重新产生密钥］→ reset；先用 tngRegenConfirm 弹确认，按了［重新产生］才挡画面、叫服务器（读原始码）', () => {
  const src = read('../js/ui/tng-page.js');
  assert.match(src, /if \(id === 'regen'\) \{ doKey\('reset'\); return; \}/);
  const start = src.indexOf('  function doKey(action) {');
  assert.ok(start >= 0, '找不到 doKey');
  const end = src.indexOf('  function onAct(id) {', start);
  assert.ok(end > start, '找不到 doKey 结尾');
  const body = src.slice(start, end);
  const a = body.indexOf("const confirm = action === 'reset' ? tngRegenConfirm(ctl.snapshot().lost) : null;");
  const b = body.indexOf('if (confirm && !(await confirmDialog(confirm))) return;');
  const c = body.indexOf('busyOverlay(T.creating)');
  const d = body.indexOf('await ctl.keyAction(action)');
  assert.ok(a >= 0 && b > a && c > b && d > c, [a, b, c, d].join(','));
});

test('tngShouldPoll：设定中、页面看得到、3 分钟内、没有 lost 才每 5 秒问一次', () => {
  assert.equal(TNG_POLL_MS, 5000);
  assert.equal(TNG_POLL_MAX_MS, 3 * 60 * 1000);
  const s = { state: 'setup' };
  assert.equal(tngShouldPoll(s, { hidden: false, elapsedMs: 0 }), true);
  assert.equal(tngShouldPoll(s, { hidden: false, elapsedMs: TNG_POLL_MAX_MS }), true);
  assert.equal(tngShouldPoll(s, { hidden: false, elapsedMs: TNG_POLL_MAX_MS + 1 }), false);
  assert.equal(tngShouldPoll(s, { hidden: true, elapsedMs: 0 }), false);
  assert.equal(tngShouldPoll(s, { hidden: false, elapsedMs: 0, lost: true }), false);
  for (const state of ['off', 'tg', 'paused', 'waiting', 'on', 'error']) {
    assert.equal(tngShouldPoll({ state }, { hidden: false, elapsedMs: 0 }), false, state);
  }
  assert.equal(tngShouldPoll(null, { hidden: false, elapsedMs: 0 }), false);
});

test('createLatestGate：只用最新一次的结果；按了动作（invalidate）之前在路上的状态都作废', () => {
  const g = createLatestGate();
  const a = g.begin();
  const b = g.begin();
  assert.equal(g.isLatest(a), false);
  assert.equal(g.isLatest(b), true);
  g.invalidate(); // 例如回到前景的背景查询还在路上，用户按了「开启」：晚到的旧状态不能盖掉密钥
  assert.equal(g.isLatest(b), false);
  const c = g.begin();
  assert.equal(g.isLatest(c), true);
});

// ---------------- callAutoKey ----------------

test('callAutoKey：POST functions/v1/auto-key，带 apikey、Bearer token、JSON；body 是 {action, ...args}', async () => {
  const f = fakeAk([res(200, { state: 'off' }), res(200, { ok: true }), res(200, {})]);
  const r = await callAutoKey(f, 'tok-1', 'status');
  assert.deepEqual(r, { status: 200, body: { state: 'off' } });
  const c = f.calls[0];
  assert.equal(c.url, URL_AK);
  assert.equal(c.init.method, 'POST');
  assert.equal(c.init.headers.apikey, SUPABASE_KEY);
  assert.equal(c.init.headers.Authorization, 'Bearer tok-1');
  assert.equal(c.init.headers['Content-Type'], 'application/json');
  assert.deepEqual(c.body, { action: 'status' });
  await callAutoKey(f, 'tok-1', 'ai-consent', { src: 'tng', on: true });
  assert.deepEqual(f.calls[1].body, { action: 'ai-consent', src: 'tng', on: true });
  await callAutoKey(f, 'tok-1', 'pause', { action: 'revoke' });
  assert.equal(f.calls[2].body.action, 'pause', 'args 里的 action 不能盖掉第三个参数');
});

test('callAutoKey：逾时 → {status:0, body:null}；网络错误也是 0', async () => {
  assert.deepEqual(await callAutoKey(fakeAk([hangUntilAbort]), 't', 'create', {}, { timeoutMs: 20 }), { status: 0, body: null });
  const boom = async () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(await callAutoKey(boom, 't', 'status'), { status: 0, body: null });
});

test('callAutoKey：预设逾时 15 秒', async () => {
  const seen = await delaysOf(() => callAutoKey(fakeAk([res(200, {})]), 't', 'status'));
  assert.ok(seen.includes(15000), String(seen));
});

test('callAutoKey：不是 JSON、是阵列 → body null；状态码照传', async () => {
  const f = fakeAk([new Response('<html>', { status: 502 }), res(200, [1]), res(409, { code: 'none' })]);
  assert.deepEqual(await callAutoKey(f, 't', 'status'), { status: 502, body: null });
  assert.deepEqual(await callAutoKey(f, 't', 'status'), { status: 200, body: null });
  assert.deepEqual(await callAutoKey(f, 't', 'reset'), { status: 409, body: { code: 'none' } });
});

test('callAutoKey：日志不印回应内容（密钥）', async () => {
  const out = await captureConsole(async () => {
    await callAutoKey(fakeAk([res(200, { key: KEY })]), 't', 'create');
    await callAutoKey(fakeAk([res(503, { key: KEY, error: 'x' })]), 't', 'create');
  });
  assert.ok(!out.some((l) => l.includes(KEY) || l.includes('tok-')), out.join('\n'));
});

// ---------------- autoCall（拿登录、401 换新一次、错误对应） ----------------

test('autoCall：成功 → {ok:true, data}，用这个账号的 token', async () => {
  const f = fakeAk([res(200, { state: 'off' })]);
  const { deps } = depsOf(f);
  assert.deepEqual(await autoCall(deps, 'status'), { ok: true, data: { state: 'off' } });
  assert.equal(f.calls[0].auth, 'Bearer tok-u-A');
});

test('autoCall：离线不叫服务器 → offline「暂时连不上」', async () => {
  const f = fakeAk([]);
  const { deps } = depsOf(f, { online: false });
  assert.deepEqual(await autoCall(deps, 'create'), { ok: false, reason: 'offline', message: T.net });
  assert.equal(f.calls.length, 0);
});

test('autoCall：401 → 用失败的 token 换新一次再叫；再 401 → 重新登录', async () => {
  const f = fakeAk([res(401, { error: '请重新登录后再试' }), res(200, { ok: true })]);
  const { deps, asked } = depsOf(f, { sessions: [sess('u-A', 'old'), sess('u-A', 'new')] });
  assert.deepEqual(await autoCall(deps, 'pause'), { ok: true, data: { ok: true } });
  assert.deepEqual(asked, [null, 'old']);
  assert.deepEqual(f.calls.map((c) => c.auth), ['Bearer old', 'Bearer new']);
  const g = fakeAk([res(401, {}), res(401, {})]);
  assert.deepEqual(await autoCall(depsOf(g).deps, 'pause'), { ok: false, reason: 'relogin', message: T.relogin });
  assert.equal(g.calls.length, 2);
});

test('autoCall：登录失效 → relogin；拿不到登录 → offline（没送出）；登录的已不是这个账号 → switched（都不叫服务器）', async () => {
  const f = fakeAk([]);
  assert.deepEqual(await autoCall(depsOf(f, { sessions: [() => ({ invalid: true })] }).deps, 'status'), { ok: false, reason: 'relogin', message: T.relogin });
  assert.deepEqual(await autoCall(depsOf(f, { sessions: [() => ({ retry: true })] }).deps, 'status'), { ok: false, reason: 'offline', message: T.net });
  assert.deepEqual(await autoCall(depsOf(f, { sessions: [sess('u-B')] }).deps, 'status'), { ok: false, reason: 'switched', message: T.switched });
  assert.equal(f.calls.length, 0);
});

test('autoCall：409 → conflict＋code；429 → 服务器那句（只认白名单）；0／5xx／2xx 内容不对 → net；403／400 → error（暂时连不上）', async () => {
  const one = async (reply) => autoCall(depsOf(fakeAk([reply])).deps, 'create');
  assert.deepEqual(await one(res(409, { code: 'exists' })), { ok: false, reason: 'conflict', code: 'exists', message: T.net });
  assert.deepEqual(await one(res(409, {})), { ok: false, reason: 'conflict', code: null, message: T.net });
  assert.deepEqual(await one(res(429, { error: '密钥产生太多次了，明天这个时候再试。' })), { ok: false, reason: 'limited', message: '密钥产生太多次了，明天这个时候再试。' });
  assert.deepEqual(await one(res(429, { error: '<b>乱句</b>' })), { ok: false, reason: 'limited', message: T.net });
  assert.deepEqual(await one(res(503, { error: '暂时无法连接，请稍后再试' })), { ok: false, reason: 'net', message: T.net });
  assert.deepEqual(await one(res(500)), { ok: false, reason: 'net', message: T.net });
  assert.deepEqual(await one(new Response('x', { status: 200 })), { ok: false, reason: 'net', message: T.net });
  assert.deepEqual(await one(res(403, { error: '没有权限' })), { ok: false, reason: 'error', message: T.net });
  assert.deepEqual(await one(res(400, { error: '看不懂这个请求' })), { ok: false, reason: 'error', message: T.net });
  const r = await autoCall(depsOf(fakeAk([hangUntilAbort])).deps, 'create', {}, { timeoutMs: 20 });
  assert.deepEqual(r, { ok: false, reason: 'net', message: T.net });
});

test('loadStatus：state 不认得、不是物件 → 当失败', async () => {
  assert.deepEqual(await loadStatus(depsOf(fakeAk([res(200, { state: 'on', tg: true })])).deps), { ok: true, st: { state: 'on', tg: true } });
  assert.deepEqual(await loadStatus(depsOf(fakeAk([res(200, { state: 'nope' })])).deps), { ok: false, reason: 'net', message: T.net });
  assert.deepEqual(await loadStatus(depsOf(fakeAk([res(401), res(401)])).deps), { ok: false, reason: 'relogin', message: T.relogin });
});

// ---------------- keyAction（开启／重新产生，之后马上再问状态） ----------------

const SETUP = { state: 'setup', paused: null, tg: true, tested_at: null, seen_at: null, recorded_at: null, ai_ok: {}, today: {} };

test('keyAction create 成功：拿到密钥，马上问状态', async () => {
  const f = fakeAk([res(200, { key: KEY }), res(200, SETUP)]);
  const r = await keyAction(depsOf(f).deps, 'create');
  assert.deepEqual(r, { key: KEY, lost: false, st: SETUP, message: null });
  assert.deepEqual(f.calls.map((c) => c.body.action), ['create', 'status']);
});

test('keyAction：create 拿到密钥但状态问不到 → 先当 setup，密钥不丢', async () => {
  const f = fakeAk([res(200, { key: KEY }), res(503, {})]);
  assert.deepEqual(await keyAction(depsOf(f).deps, 'create'), { key: KEY, lost: false, st: { state: 'setup' }, message: null });
});

test('keyAction：create／reset 503／500／逾时 → 马上问状态；不是 off → lost（可能已经换了）', async () => {
  for (const [action, fail, st] of [
    ['create', res(503, { error: '暂时无法连接，请稍后再试' }), SETUP],
    ['create', res(500), { ...SETUP, state: 'tg', tg: false }],
    ['reset', hangUntilAbort, { ...ST_ON }],
    ['reset', res(200, { key: 'bad' }), SETUP], // 200 但密钥格式不对：资料库可能已经换了
  ]) {
    const f = fakeAk([fail, res(200, st)]);
    const deps = depsOf(f).deps;
    const r = await keyAction(deps, action, { timeoutMs: 20 });
    assert.deepEqual(r, { key: null, lost: true, st, message: null }, `${action} ${st.state}`);
    assert.deepEqual(f.calls.map((c) => c.body.action), [action, 'status']);
  }
});

test('keyAction：没拿到回应、状态是 off → 不是 lost，说「暂时连不上」', async () => {
  const f = fakeAk([res(503, {}), res(200, { state: 'off' })]);
  assert.deepEqual(await keyAction(depsOf(f).deps, 'create'), { key: null, lost: false, st: { state: 'off' }, message: T.net });
});

test('keyAction：没拿到回应、状态也问不到 → 错误画面，lost 先记着（重试问到不是 off 再说）', async () => {
  const f = fakeAk([res(503, {}), res(503, {})]);
  assert.deepEqual(await keyAction(depsOf(f).deps, 'reset'), { key: null, lost: true, st: { state: 'error', message: T.net }, message: null });
});

test('keyAction：409（exists／none）→ 只重新整理，不弹说明；429 → 服务器那句', async () => {
  const f = fakeAk([res(409, { code: 'exists' }), res(200, SETUP)]);
  assert.deepEqual(await keyAction(depsOf(f).deps, 'create'), { key: null, lost: false, st: SETUP, message: null });
  const g = fakeAk([res(409, { code: 'none' }), res(200, { state: 'off' })]);
  assert.deepEqual(await keyAction(depsOf(g).deps, 'reset'), { key: null, lost: false, st: { state: 'off' }, message: null });
  const h = fakeAk([res(429, { error: '密钥产生太多次了，明天这个时候再试。' }), res(200, { state: 'off' })]);
  assert.deepEqual(await keyAction(depsOf(h).deps, 'create'), { key: null, lost: false, st: { state: 'off' }, message: '密钥产生太多次了，明天这个时候再试。' });
});

test('keyAction：离线 → 根本没送出，不是 lost', async () => {
  const f = fakeAk([]);
  const r = await keyAction(depsOf(f, { online: false }).deps, 'create');
  assert.deepEqual(r, { key: null, lost: false, st: { state: 'error', message: T.net }, message: T.net });
  assert.equal(f.calls.length, 0);
});

test('keyAction：密钥不进 console', async () => {
  const out = await captureConsole(async () => {
    await keyAction(depsOf(fakeAk([res(200, { key: KEY }), res(200, SETUP)])).deps, 'create');
    await keyAction(depsOf(fakeAk([res(200, { key: KEY }), res(500)])).deps, 'reset');
  });
  assert.ok(!out.some((l) => l.includes(KEY)), out.join('\n'));
});

// ---------------- AI 开关、暂停／继续／作废 ----------------

test('setAi：打开 → ai-consent {src:tng, on:true}；关掉 → on:false', async () => {
  const f = fakeAk([res(200, { ok: true }), res(200, { ok: true })]);
  const { deps } = depsOf(f);
  assert.deepEqual(await setAi(deps, true), { ok: true, data: { ok: true } });
  assert.deepEqual(await setAi(deps, false), { ok: true, data: { ok: true } });
  assert.deepEqual(f.calls.map((c) => c.body), [{ action: 'ai-consent', src: 'tng', on: true }, { action: 'ai-consent', src: 'tng', on: false }]);
});

test('simpleAction：只接受 pause／resume／revoke', async () => {
  const f = fakeAk([res(200, { ok: true }), res(200, { ok: true }), res(200, { ok: true })]);
  const { deps } = depsOf(f);
  for (const a of ['pause', 'resume', 'revoke']) assert.equal((await simpleAction(deps, a)).ok, true);
  assert.deepEqual(f.calls.map((c) => c.body), [{ action: 'pause' }, { action: 'resume' }, { action: 'revoke' }]);
  await assert.rejects(() => simpleAction(deps, 'create'));
});

// ---------------- 原始码：密钥不落地、新档进 sw.js ----------------

test('tng-page.js／auto-api.js：不碰 localStorage、sessionStorage、IndexedDB、store.setMeta、网址', () => {
  for (const p of ['../js/ui/tng-page.js', '../js/auto-api.js']) {
    const src = code(read(p));
    assert.ok(src.length > 500, p);
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|IDBDatabase|setMeta|setMetas|history\.(push|replace)State|location\.(hash|search|href)\s*=/, p);
  }
});

test('tng-page.js：console 那几行都不提到 key', () => {
  const src = code(read('../js/ui/tng-page.js'));
  const lines = src.split('\n').filter((l) => /console\.\w+\(/.test(l));
  assert.ok(lines.length >= 1, '至少有一行日志（不然这条测试没意义）');
  for (const l of lines) assert.doesNotMatch(l, /\bkey\b|密钥/i, l);
});

test('sw.js ASSETS 有 auto-api.js 与 tng-page.js', () => {
  const sw = read('../sw.js');
  const start = sw.indexOf('const ASSETS = [');
  const end = sw.indexOf('];', start);
  assert.ok(start >= 0 && end > start);
  const assets = sw.slice(start, end);
  assert.ok(assets.includes("'./js/auto-api.js'"));
  assert.ok(assets.includes("'./js/ui/tng-page.js'"));
});
