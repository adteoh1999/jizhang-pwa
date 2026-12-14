// 第一批 Task 5：设置 ›「Apple Pay 自动记账」子页（设计 §5.7、§5.2、附录 B；只有管理的人看得到）。
// 纯函数（applePayView、applePayIntro、APPLEPAY_COPY）直接测；画面（openApplePayPage）跑在最小的假 DOM 上
//（照 tests/me-page.test.js、tests/tg-no-back.test.js），用真的 dom.js、nav.js、page-bar.js、tng-page.js。
// 绝不连网：页面的 fetchFn 用假的；全域 fetch 换成会丢错的假函数，最后检查一次都没被叫。
// 画面文字用户 12-14 答第一批问题第 3 题定稿（附录 B 第 1、3、4 句逐字、改两处；其他是主控裁定的句子）。
// 问题清单 r4 新段第 1、2 项用户 12-14 也答了：bot 封锁那句（pausedBlocked）、主控补的句号、入口改成一般的列都「可以」；
// 这页叫那一页只用「TNG 自动记账」（原本写「TNG 页」的 3 处改掉）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { depth, popLayer } from '../js/ui/nav.js';
import { TNG_COPY, TNG_BUTTONS, tngView } from '../js/ui/tng-page.js';
import { OWNER_FLAG_KEY } from '../js/owner-check.js';
import { SUPABASE_URL } from '../js/config.js';
import { initAnnouncer } from '../js/ui/announce.js';
import { icon } from '../js/ui/icons.js';

// 读屏朗读区（announce.js 的模组单例；照 tests/card-pay.test.js）：先用一个只够 createAnnouncer 用的假 document、
// 不排计时器的 schedule 建好，之后每条测试换的假 DOM 都不影响它。say() 排的 fn 收在 spoken，跑一次就知道念了什么。
const spoken = [];
const region = { className: '', textContent: '', isConnected: true, setAttribute() {} };
{
  const keep = [globalThis.setTimeout, globalThis.clearTimeout];
  globalThis.document = { createElement: () => region, body: { append() {} } };
  globalThis.setTimeout = (fn) => { spoken.push(fn); return spoken.length; };
  globalThis.clearTimeout = () => {};
  try {
    initAnnouncer();
  } finally {
    [globalThis.setTimeout, globalThis.clearTimeout] = keep;
    delete globalThis.document;
  }
}
// 把排着的朗读跑一轮（只跑放字那层，不跑「5 秒后清空」），回念出来的字
function announced() {
  const out = [];
  for (const fn of spoken.splice(0)) {
    fn();
    if (region.textContent) out.push(region.textContent);
  }
  spoken.length = 0;
  return out;
}

// 还没写 applepay-page.js 之前：整档照样载得进来，各条红在「功能缺失」（不是 import 失败）
const mod = await import('../js/ui/applepay-page.js').catch(() => ({}));
const need = (name) => {
  assert.ok(mod[name] !== undefined, `js/ui/applepay-page.js 要 export ${name}`);
  return mod[name];
};
const applePayView = (...a) => need('applePayView')(...a);
const applePayIntro = (...a) => need('applePayIntro')(...a);
const openApplePayPage = (...a) => need('openApplePayPage')(...a);

const T = TNG_COPY;
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
// 去掉注释（/* */ 与行首或空白后的 //）：注释里提到的字不算
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

// 设计附录 B（用户 12-14 定稿、改两处）：第 1、3、4 句放说明段（逐字）；第 2 句不放（这页没有暂停、作废按钮，主控裁定）
// 用户 12-14 答 3a：第 1 句「RM1,000」→「RM 1,000」；第 4 句（Apple Watch）改写（用户原文没有句号，照这页其他句子补「。」）
const B1 = '用 Apple Pay 付完钱，钱包会跳一则通知，快捷指令把它传给记账服务器，账就自己记好，bot 也会跟你说一声。RM 1,000 以上、同一天已经有一样金额的、或看不太懂的，会先问你。';
const B2 = '跟 TNG 自动记账用同一把密钥：在这里或 TNG 页暂停、作废，两边会一起停。';
const B3 = '试用这段时间，你的付款通知原文会先留 14 天，拿来改进辨认，之后就删掉。';
const B4 = '用 Apple Watch 付款的话，手机可能不会跳通知，没记到的话自己记一下。';
// 状态段（主控裁定的句子）
const NOKEY = '先到「TNG 自动记账」开启，两边用同一把密钥。';
// 用户 12-14 答（r4 新段第 1 项）：这页叫那一页只用「TNG 自动记账」——原本写「TNG 页」的 3 处（RESUME、ON、UNTESTED 句尾）改掉；
// 「TNG 那边」「跟 TNG 共用」说的是 TNG 那个功能，照旧（用户追问答：只改「TNG 页」3 处）
const RESUME = '到「TNG 自动记账」按［继续］。';
const ON = '密钥跟 TNG 共用：在「TNG 自动记账」暂停、作废，这边会一起停。';
// 审核 M-2：有密钥、但 TNG 快捷指令还没测通。复审 m-2（主控 12-14 写，用户 12-14 答第 3 题定稿）：不提「贴密钥」（那时 TNG 页已经看不到密钥）
const SETUP = 'TNG 那边还没接通：先到「TNG 自动记账」照步骤接通（按 ▶ 测试，看到「✅ 连上了」），再照下面的步骤复制。';
// 复审 B-I1（主控 12-14 写，用户 12-14 答第 3e 题加半句、定稿）：服务器说 on、但没按过 ▶ 测试（tested_at 是空的）——分不出是刚重新产生密钥还是一直在正常用
// 用户 12-14 答 3e：句尾加「到 TNG 页按一次 ▶ 测试，这句就不会再出现。」（用户原文在括号里、没有句号，补「。」）；
// 之后用户答 r4 新段第 1 项：句尾的「TNG 页」改成加了引号的 TNG 自动记账
const UNTESTED = 'TNG 那边还没按 ▶ 测试过。如果刚重新产生过密钥，先到「TNG 自动记账」把新密钥接通；没换过就直接照下面的步骤复制。到「TNG 自动记账」按一次 ▶ 测试，这句就不会再出现。';
// 用户 12-14 答 3c（叫人到 TNG 页按［继续］）：bot 被封锁时这页自己的一句（主控照答复写，用户答 r4 新段第 1 项「可以」），
// 不接 TNG 页那句、也不接 RESUME
const PAUSED_BLOCKED = '你把 bot 封锁了，到 Telegram 解除封锁，再到「TNG 自动记账」按［继续］。';
// 用户 12-14 答 3b：暂停句两页都写（TNG 页的 TNG_COPY.paused；这页直接用它）
const PAUSED = '暂停中，TNG、Apple Pay 付款都不会自动记。';
// 用户 12-14 答 3d：每种状态都放一个「TNG 自动记账 ›」入口（列＋右箭头；原本的深色大按钮拿掉是主控定的）
const TO_TNG = 'TNG 自动记账';
const STEPS = [
  '① 在「快捷指令」App 长按「TNG 记账」→「复制」，把复制出来的那个改名「Apple Pay 记账」。',
  '② 打开「Apple Pay 记账」→ 右上「编辑」，把第一格「的通知时」里的 App 从「TNG eWallet」改成「钱包」，再拿掉「信息 包含 RM」那个条件。',
  // 用户 12-14 真机做过后补：值那一格要先放「通知」，再点它选「标题」／「副标题」
  '③ 在「如果」里的「获取 URL 内容」加两个字段：ti＝通知的「标题」、st＝通知的「副标题」（找不到「副标题」就只加 ti）。值那一格先放「通知」，再点它选「标题」／「副标题」。',
  '④ 最上面「文本」那格的密钥不用改，两边用同一把。',
  '⑤ 第一格「的通知时」旁边的 > 里看「自动化」有没有打开（复制出来的可能是关的）；再到 ⓘ ›「隐私」打开「锁定时允许运行」。',
];

// ---------------- 文字 ----------------
test('APPLEPAY_COPY：标题、返回、说明三句（附录 B 第 1、3、4 句逐字，用户 12-14 改两处）、状态句、入口（用户 12-14 定稿）；快捷指令步骤（草稿，等用户照真机做一次再定）', () => {
  const A = need('APPLEPAY_COPY');
  assert.ok(Object.isFrozen(A) && Object.isFrozen(A.steps), '冻结');
  assert.equal(A.title, 'Apple Pay 自动记账');
  assert.equal(A.back, '设置');
  assert.equal(A.intro, B1);
  assert.equal(A.trial, B3);
  assert.equal(A.watch, B4);
  assert.equal(A.nokey, NOKEY);
  assert.equal(A.resumeAtTng, RESUME);
  assert.equal(A.pausedBlocked, PAUSED_BLOCKED, 'bot 被封锁：这页自己的一句（用户 12-14 答 3c）');
  assert.equal(A.on, ON);
  assert.equal(A.toTng, TO_TNG, '入口列的字（用户 12-14 答 3d）');
  assert.equal(A.tngBack, '返回', '从这页跳去的 TNG 页，返回键写「返回」（「Apple Pay 自动记账」在 320 宽＋最大字级放不下）');
  assert.equal(A.stepsTitle, '快捷指令怎么设');
  assert.deepEqual([...A.steps], STEPS);
});

test('APPLEPAY_COPY：附录 B 第 2 句（「在这里或 TNG 页暂停」）不在任何字串里；步骤不写密钥本身、不写真卡号', () => {
  const A = need('APPLEPAY_COPY');
  const all = Object.values(A).flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => typeof v === 'string');
  assert.ok(all.length >= 10, `前提：有扫到字串（${all.length}）`);
  for (const s of all) {
    assert.notEqual(s, B2);
    assert.ok(!s.includes('在这里或 TNG 页暂停'), s);
    assert.doesNotMatch(s, /jza_/, '不写密钥');
    assert.doesNotMatch(s, /\d{4}/, '没有 4 位以上的数字（卡号、编号）');
  }
});

// 用户 12-14 答 r4 新段第 1 项：整页叫那一页只用「TNG 自动记账」这一种叫法；以后新加的字也不准写「TNG 页」
test('APPLEPAY_COPY：叫那一页只用「TNG 自动记账」——任何字串都不写「TNG 页」；恢复、共用、没测过三句都写「TNG 自动记账」', () => {
  const A = need('APPLEPAY_COPY');
  const all = Object.values(A).flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => typeof v === 'string');
  assert.ok(all.length >= 10, `前提：有扫到字串（${all.length}）`);
  for (const s of all) assert.ok(!s.includes('TNG 页'), s);
  for (const k of ['resumeAtTng', 'on', 'untested']) {
    assert.equal(typeof A[k], 'string', `前提：有 ${k}`);
    assert.ok(A[k].includes('「TNG 自动记账」'), `${k}：${A[k]}`);
  }
});

test('applePayIntro：管理的人 → 附录 B 第 1、3、4 句（试用期那句在中间）；不是 → 第 1、4 句（没有试用期那句）', () => {
  assert.deepEqual(applePayIntro(true), [B1, B3, B4]);
  assert.deepEqual(applePayIntro(false), [B1, B4]);
  assert.deepEqual(applePayIntro(), [B1, B4], '预设不是管理的人');
});

// ---------------- 状态（applePayView） ----------------
test('applePayView：没有密钥（off）→ nokey、「先到「TNG 自动记账」开启」那句', () => {
  assert.deepEqual(applePayView({ state: 'off' }), { state: 'nokey', lines: [NOKEY] });
});

// 用户 12-14 答 3b、3c：用户自己按的（和不认得原因的）暂停 → TNG 页那句（两页都写「TNG、Apple Pay」）＋ RESUME；
// bot 被封锁 → 这页自己的一句（叫人到「TNG 自动记账」按［继续］），不用 TNG 页那句（「再回来按［继续］」这页没有）、不接 RESUME
test('applePayView：暂停中 → paused；用户自己按的、不认得的原因 → TNG 页那句＋「到「TNG 自动记账」按［继续］。」；bot 被封锁 → 这页自己的一句', () => {
  for (const paused of ['user', 'something_new', null]) {
    const st = { state: 'paused', paused, tg: true, tested_at: '2026-12-01T00:00:00Z', seen_at: '2026-12-02T00:00:00Z' };
    const v = applePayView(st);
    assert.deepEqual(v, { state: 'paused', lines: [tngView(st).lines[0], RESUME] }, String(paused));
  }
  assert.equal(applePayView({ state: 'paused', paused: 'user' }).lines[0], T.paused);
  assert.equal(T.paused, PAUSED, '两页都写「暂停中，TNG、Apple Pay 付款都不会自动记。」');
  const blocked = { state: 'paused', paused: 'tg_blocked', tg: true, tested_at: '2026-12-01T00:00:00Z', seen_at: '2026-12-02T00:00:00Z' };
  assert.deepEqual(applePayView(blocked), { state: 'paused', lines: [PAUSED_BLOCKED] }, 'bot 被封锁：只有这页自己的一句');
  assert.ok(!applePayView(blocked).lines.includes(T.pausedBlocked), '不用 TNG 页那句（「再回来按［继续］」）');
});

test('applePayView：没连 Telegram（tg）→ 当成暂停（paused），原因照 TNG 页那句；连好会自己恢复，所以不加 RESUME（「到「TNG 自动记账」按［继续］。」）', () => {
  assert.deepEqual(applePayView({ state: 'tg', tg: false }), { state: 'paused', lines: [T.noTg] });
});

// 审核 M-2：setup（有密钥、TNG 快捷指令还没测通）另外一种状态，要先到 TNG 页接通；waiting、on 照旧当 on
test('applePayView：有密钥但 TNG 那边还没接通（setup）→ setup、「TNG 那边还没接通…」那句；不显示 TNG 的步骤、今天数字', () => {
  assert.equal(need('APPLEPAY_COPY').setup, SETUP);
  for (const st of [{ state: 'setup', tg: true }, { state: 'setup', tg: true, today: { received: 0, unsupported: 2 } }]) {
    assert.deepEqual(applePayView(st), { state: 'setup', lines: [SETUP] });
  }
});

test('applePayView：有密钥、没暂停、接通过（waiting／on）→ on、「密钥跟 TNG 共用」那句；不显示 TNG 的今天数字', () => {
  // 接通过＝tested_at 有值（复审 m-1：服务器的 waiting 一定有 tested_at，见 supabase/functions/auto-key/index.ts 的 akState）
  for (const state of ['waiting', 'on']) {
    const st = { state, tg: true, tested_at: '2026-12-13T01:00:00Z', today: { received: 3, recorded: 2, asked: 0, dropped: 1, unsupported: 2, unnotified: 1 } };
    assert.deepEqual(applePayView(st), { state: 'on', lines: [ON] }, state);
  }
});

// 复审 B-I1（改掉 m-1 的「on 而 tested_at 空 → setup」）：tested_at 只有按 ▶ 测试才写（supabase/sql/04-auto.sql 的 last_test_at），
// 真的通知只写 seen_at；服务器把「没测过、但收过认得的通知」算 on。所以「on 而 tested_at 空」有两种人，画面分不出来：
// 甲＝刚重新产生密钥、还没贴新密钥（真的还没接通）；乙＝贴好没测过就直接用、一直在正常记账（样本带 recorded_at、today.received）。
// 不下结论：另一种状态 untested，先说密钥共用，再说没测过、两种情况各怎么办（用户 12-14 答 3e：句尾加「到 TNG 页按一次 ▶ 测试…」，之后改成「到「TNG 自动记账」按一次 ▶ 测试…」）
test('applePayView（复审 B-I1）：服务器说 on、但没按过测试（tested_at 空）→ untested：密钥共用＋「还没按 ▶ 测试过…」；服务器 setup 照旧 setup；接通过 → on', () => {
  assert.equal(need('APPLEPAY_COPY').untested, UNTESTED);
  for (const tested_at of [null, undefined, '']) {
    const st = { state: 'on', tg: true, tested_at, seen_at: '2026-12-01T00:00:00Z', recorded_at: '2026-12-01T00:00:00Z', today: { received: 1, recorded: 1, asked: 0, dropped: 0 } };
    assert.deepEqual(applePayView(st), { state: 'untested', lines: [ON, UNTESTED] }, `tested_at=${JSON.stringify(tested_at)}`);
  }
  assert.deepEqual(applePayView({ state: 'setup', tg: true, tested_at: null, seen_at: null }), { state: 'setup', lines: [SETUP] }, '服务器的 setup 照旧');
  const tested = { state: 'on', tg: true, tested_at: '2026-12-13T01:00:00Z', seen_at: '2026-12-13T01:00:00Z' };
  assert.deepEqual(applePayView(tested), { state: 'on', lines: [ON] });
  assert.deepEqual(applePayView({ state: 'waiting', tg: true, tested_at: '2026-12-13T01:00:00Z' }), { state: 'on', lines: [ON] }, 'waiting 照旧 on');
  // 服务器的 waiting 一定有 tested_at（auto-key 的 akState）；万一没有，照主控裁定 2 也当 on，不归 untested、setup
  assert.deepEqual(applePayView({ state: 'waiting', tg: true, tested_at: null }), { state: 'on', lines: [ON] }, 'waiting 没 tested_at 也照旧 on');
});

test('applePayView：读不到 → 照 TNG 页（error、服务器给的句子或「暂时连不上」）；载入中 → loading「正在载入…」', () => {
  assert.deepEqual(applePayView({ state: 'error', message: T.relogin }), { state: 'error', lines: [T.relogin] });
  assert.deepEqual(applePayView({ state: 'error' }), { state: 'error', lines: [T.net] });
  assert.deepEqual(applePayView({ state: 'weird' }), { state: 'error', lines: [T.net] }, '不认得的 state 当读不到');
  assert.deepEqual(applePayView(null), { state: 'loading', lines: [T.loading] });
  for (const st of [{ state: 'error', message: '某句' }, { state: 'weird' }, null]) {
    assert.deepEqual(applePayView(st).lines, tngView(st).lines, '跟 TNG 页同一个结果');
  }
});

// 用户 12-14 答 3d：每种状态都有「TNG 自动记账 ›」入口，回传不再带 toTng（没用了）
const ALL_STATES = [
  [null, 'loading'],
  [{ state: 'error' }, 'error'],
  [{ state: 'off' }, 'nokey'],
  [{ state: 'setup', tg: true }, 'setup'],
  [{ state: 'on', tg: true, tested_at: null, seen_at: '2026-12-01T00:00:00Z' }, 'untested'],
  [{ state: 'paused', paused: 'user', tg: true, tested_at: '2026-12-01T00:00:00Z' }, 'paused'],
  [{ state: 'paused', paused: 'tg_blocked', tg: true, tested_at: '2026-12-01T00:00:00Z' }, 'paused'],
  [{ state: 'tg', tg: false }, 'paused'],
  [{ state: 'on', tg: true, tested_at: '2026-12-13T01:00:00Z' }, 'on'],
  [{ state: 'waiting', tg: true, tested_at: '2026-12-13T01:00:00Z' }, 'on'],
];
test('applePayView（用户 12-14 答 3d）：七种状态的回传都只有 state、lines，没有 toTng 栏位', () => {
  const seen = new Set();
  for (const [st, state] of ALL_STATES) {
    const v = applePayView(st);
    assert.equal(v.state, state, JSON.stringify(st));
    assert.deepEqual(Object.keys(v).sort(), ['lines', 'state'], `${state}：只有 state、lines`);
    seen.add(v.state);
  }
  assert.deepEqual([...seen].sort(), ['error', 'loading', 'nokey', 'on', 'paused', 'setup', 'untested'], '七种状态都测到');
});

test('applepay-page.js：TNG 页的原因句、读不到的句子不另抄一份（从 TNG_COPY／tngView 取）', () => {
  const src = code(read('../js/ui/applepay-page.js'));
  for (const s of [T.paused, T.pausedBlocked, T.noTg, T.net, T.loading, T.relogin, TNG_BUTTONS.retry]) {
    assert.ok(!src.includes(s), `不准抄「${s}」`);
  }
  assert.match(src, /from '\.\/tng-page\.js'/, '从 tng-page.js 拿');
});

// ---------------- 不改服务器、不存东西 ----------------
test('applepay-page.js：只问状态（loadStatus），不叫开启、重新产生、暂停、继续、作废、AI；不碰储存、网址', () => {
  const src = code(read('../js/ui/applepay-page.js'));
  assert.match(src, /loadStatus\(/, '用现有 loadStatus 问状态');
  for (const bad of ['keyAction', 'simpleAction', 'setAi', 'createTngController', "'create'", "'reset'", "'pause'", "'resume'", "'revoke'", "'ai-consent'",
    'localStorage', 'sessionStorage', 'indexedDB', 'setMeta', 'location', 'setInterval']) {
    assert.ok(!src.includes(bad), `不准有 ${bad}`);
  }
});

test('sw.js ASSETS 有 applepay-page.js', () => {
  const sw = read('../sw.js');
  const start = sw.indexOf('const ASSETS = [');
  const end = sw.indexOf('];', start);
  assert.ok(start >= 0 && end > start);
  assert.ok(sw.slice(start, end).includes("'./js/ui/applepay-page.js'"));
});

// ---------------- 假 DOM（照 tests/me-page.test.js） ----------------
class FakeNode {}
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function splitTop(s, ch) {
  const out = [];
  let depthB = 0;
  let quote = null;
  let cur = '';
  for (const c of s) {
    if (quote) { if (c === quote) quote = null; cur += c; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === '[') depthB += 1;
    if (c === ']') depthB -= 1;
    if (c === ch && depthB === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
function parseCompound(str) {
  const out = { tag: null, id: null, classes: [], attrs: [] };
  let i = 0;
  const t = /^(\*|[a-zA-Z][\w-]*)/.exec(str);
  if (t) { out.tag = t[1] === '*' ? null : t[1].toUpperCase(); i = t[0].length; }
  while (i < str.length) {
    const rest = str.slice(i);
    let m;
    if ((m = /^\.([\w-]+)/.exec(rest))) out.classes.push(m[1]);
    else if ((m = /^#([\w-]+)/.exec(rest))) out.id = m[1];
    else if ((m = /^\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([\w-]+)))?\]/.exec(rest))) out.attrs.push({ name: m[1], value: m[2] ?? m[3] ?? m[4] });
    else throw new Error(`假 DOM 不认得的选择器：${str}`);
    i += m[0].length;
  }
  return out;
}
function parseComplex(sel) {
  const tokens = splitTop(sel.replace(/\s*>\s*/g, ' > ').trim(), ' ').filter((x) => x !== '');
  const parts = [];
  let comb = null;
  for (const tok of tokens) {
    if (tok === '>') { comb = '>'; continue; }
    parts.push({ comb: parts.length === 0 ? null : (comb || ' '), compound: parseCompound(tok) });
    comb = null;
  }
  if (parts.length === 0) throw new Error(`空的选择器：${sel}`);
  return parts;
}
function matchCompound(el, c) {
  if (c.tag && el.tagName !== c.tag) return false;
  if (c.id && el.getAttribute('id') !== c.id) return false;
  for (const k of c.classes) if (!el.classList.contains(k)) return false;
  for (const a of c.attrs) {
    if (!el.hasAttribute(a.name)) return false;
    if (a.value !== undefined && el.getAttribute(a.name) !== a.value) return false;
  }
  return true;
}
function matchFrom(el, parts, idx) {
  if (!matchCompound(el, parts[idx].compound)) return false;
  if (idx === 0) return true;
  if (parts[idx].comb === '>') return el.parent instanceof FakeNode && matchFrom(el.parent, parts, idx - 1);
  for (let p = el.parent; p instanceof FakeNode; p = p.parent) if (matchFrom(p, parts, idx - 1)) return true;
  return false;
}
const matches = (el, sel) => splitTop(sel, ',').map(parseComplex).some((parts) => matchFrom(el, parts, parts.length - 1));

function fakeDom() {
  const doc = {};
  const textOf = (n) => (n instanceof FakeNode ? n.children.map(textOf).join('') : String(n));
  const adopt = (parent, c, at) => {
    if (c instanceof FakeNode) {
      if (c.parent) {
        const old = c.parent.children.indexOf(c);
        c.parent.children.splice(old, 1);
        if (c.parent === parent && old < at) at -= 1;
      }
      c.parent = parent;
    } else c = String(c);
    parent.children.splice(at, 0, c);
  };
  const all = (root) => {
    const out = [];
    const walk = (n) => { for (const c of n.children) if (c instanceof FakeNode) { out.push(c); walk(c); } };
    walk(root);
    return out;
  };
  const mk = (tag) => {
    const el = new FakeNode();
    let cls = [];
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [], parent: null, listeners: [], inert: false,
      dataset: {}, focusCalls: 0,
      style: { setProperty(k, v) { this[k] = String(v); }, removeProperty(k) { delete this[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); },
      getAttribute(k) { return has(el.attrs, k) ? el.attrs[k] : null; },
      hasAttribute(k) { return has(el.attrs, k); },
      removeAttribute(k) { delete el.attrs[k]; },
      append(...cs) { for (const c of cs) adopt(el, c, el.children.length); },
      appendChild(c) { el.append(c); return c; },
      prepend(...cs) { cs.forEach((c, i) => adopt(el, c, i)); },
      replaceChildren(...cs) {
        for (const c of el.children) if (c instanceof FakeNode) c.parent = null;
        el.children = [];
        el.append(...cs);
      },
      remove() {
        if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el);
        el.parent = null;
      },
      contains(n) {
        for (let p = n; p; p = p.parent) if (p === el) return true;
        return false;
      },
      classList: {
        add: (...ns) => { for (const n of ns) if (!cls.includes(n)) cls.push(n); },
        remove: (...ns) => { cls = cls.filter((c) => !ns.includes(c)); },
        toggle: (n, on = !cls.includes(n)) => { if (on) el.classList.add(n); else el.classList.remove(n); return on; },
        contains: (n) => cls.includes(n),
      },
      addEventListener(type, fn) { el.listeners.push({ type, fn }); },
      removeEventListener(type, fn) { el.listeners = el.listeners.filter((l) => !(l.type === type && l.fn === fn)); },
      querySelectorAll(sel) { return all(el).filter((n) => matches(n, sel)); },
      querySelector(sel) { return el.querySelectorAll(sel)[0] ?? null; },
      closest(sel) {
        for (let n = el; n instanceof FakeNode; n = n.parent) if (matches(n, sel)) return n;
        return null;
      },
      focus() { el.focusCalls += 1; if (el.isConnected) doc.activeElement = el; },
      blur() { if (doc.activeElement === el) doc.activeElement = doc.body; },
    });
    Object.defineProperty(el, 'className', { get: () => cls.join(' '), set: (v) => { cls = String(v).split(/\s+/).filter(Boolean); } });
    Object.defineProperty(el, 'hidden', {
      get: () => el.hasAttribute('hidden'),
      set: (v) => { if (v) el.attrs.hidden = ''; else delete el.attrs.hidden; },
    });
    Object.defineProperty(el, 'textContent', { get: () => textOf(el), set: (v) => { el.replaceChildren(String(v)); } });
    Object.defineProperty(el, 'isConnected', {
      get: () => { let n = el; while (n.parent) n = n.parent; return n === doc.body; },
    });
    return el;
  };
  const body = mk('body');
  Object.assign(doc, {
    body, activeElement: body, hidden: false,
    createElement: (t) => mk(t),
    createElementNS: (ns, t) => mk(t),
    addEventListener() {}, removeEventListener() {},
    contains: (n) => body.contains(n),
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
  });
  return { doc, mk };
}

function fire(target, type) {
  const ev = { type, target, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
  for (let n = target; n instanceof FakeNode && !ev.stopped; n = n.parent) {
    for (const l of [...n.listeners]) if (l.type === type) { ev.currentTarget = n; l.fn(ev); }
  }
  return ev;
}
const one = (root, sel) => {
  const found = root.querySelectorAll(sel);
  assert.equal(found.length, 1, `${sel} 要刚好一个（现在 ${found.length} 个）`);
  return found[0];
};
const flush = () => new Promise((r) => setImmediate(r));
async function until(cond, what) {
  for (let i = 0; i < 80 && !cond(); i += 1) await flush();
  assert.ok(cond(), `等不到：${what}`);
}

// ---------------- 假资料 ----------------
const S = { user_id: 'u-A', email: 'me@x.com' };
function fakeStore({ owner = true } = {}) {
  const meta = new Map();
  meta.set(OWNER_FLAG_KEY, { userId: 'u-A', value: owner, checkedAt: Date.now() });
  meta.set('session', { access_token: 'tok-A', refresh_token: 'ref-A', expires_at: Date.now() + 3600_000, ...S });
  return {
    meta,
    getMeta: async (k) => meta.get(k) ?? null,
    setMeta: async (k, v) => { meta.set(k, v); return v; },
  };
}
const URL_AK = `${SUPABASE_URL}/functions/v1/auto-key`;
// 假后端：auto-key 照 replies 依序回（用完就一直回最后一个）；每个是 {status, body}；记下网址与动作
function fakeNet(replies) {
  const calls = [];
  const queue = [...replies];
  const fetchFn = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), action: body && body.action });
    if (String(url) !== URL_AK) throw new Error(`测试没准备这个网址：${url}`);
    const r = queue.length > 1 ? queue.shift() : queue[0];
    return { status: r.status, json: async () => r.body };
  };
  return { calls, fetchFn, push: (r) => queue.push(r), set: (r) => { queue.length = 0; queue.push(r); } };
}
const ok = (body) => ({ status: 200, body });

/** 换上假 DOM、假 window、假 requestAnimationFrame，跑 fn；结束关掉所有层、还原全域。 */
async function withEnv(t, fn) {
  const keys = ['document', 'Node', 'window', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const keep = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const dom = fakeDom();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const stray = [];
  const fetchSpy = t.mock.method(globalThis, 'fetch', (url) => { stray.push(String(url)); throw new Error(`测试不准连网：${url}`); });
  try {
    assert.equal(depth(), 0, '前提：没有浮层');
    const pages = () => dom.doc.body.querySelectorAll('.nav-page');
    const top = () => { const p = pages(); assert.ok(p.length > 0, '有子页面'); return p.at(-1); };
    await fn({ dom, doc: dom.doc, pages, top });
    assert.deepEqual(stray, [], '没有用全域 fetch 连网');
  } finally {
    for (let i = 0; i < 5 && depth() > 0; i += 1) popLayer();
    fetchSpy.mock.restore();
    t.mock.timers.reset();
    for (const k of keys) {
      if (keep[k]) Object.defineProperty(globalThis, k, keep[k]);
      else delete globalThis[k];
    }
  }
}

// 页面上四区：说明（第 1 区）、状态（第 2 区，.tng-card＋读不到时的［重试］）、「TNG 自动记账 ›」入口（第 3 区）、步骤（第 4 区）
const sectionsOf = (pg) => one(pg, '.nav-page-body').children.filter((c) => c instanceof FakeNode && c.tagName === 'SECTION');
const parasOf = (el) => el.querySelectorAll('.info-para').map((p) => p.textContent);
const statusLines = (pg) => parasOf(one(pg, '.tng-card'));
const kids = (el) => el.children.filter((c) => c instanceof FakeNode);
// 「TNG 自动记账 ›」入口（用户 12-14 答 3d；原本的深色大按钮拿掉是主控定的）：写法照 settings.js 的 buttonRow——
// button.inset-row（type=button）＝span.inset-row-label「TNG 自动记账」＋span.inset-row-chevron（aria-hidden、chevron-right 16）；
// 自己一个 section.settings-section、里面一组 div.inset-group，排在状态区之后、步骤区之前。全页刚好一颗，回传它
function entryRow(pg) {
  const btn = one(pg, '[data-act="to-tng"]');
  assert.equal(btn.tagName, 'BUTTON');
  assert.equal(btn.getAttribute('type'), 'button');
  assert.ok(btn.classList.contains('inset-row'), '是一般的列（.inset-row）');
  assert.ok(!btn.classList.contains('info-action') && !btn.classList.contains('tng-primary'), '不是深色大按钮');
  assert.equal(btn.textContent, TO_TNG);
  assert.equal(kids(btn).length, 2, '列里只有字和箭头');
  const label = one(btn, 'span.inset-row-label');
  assert.equal(label.textContent, TO_TNG);
  const chev = one(btn, 'span.inset-row-chevron');
  assert.equal(chev.getAttribute('aria-hidden'), 'true', '箭头读屏不念');
  assert.equal(kids(btn)[0], label, '字在前');
  assert.equal(kids(btn)[1], chev, '箭头在后');
  const svg = one(chev, 'svg');
  const ref = icon('chevron-right', 16);
  assert.equal(svg.getAttribute('width'), '16', '箭头 16');
  assert.deepEqual(kids(svg).map((p) => p.getAttribute('d')), kids(ref).map((p) => p.getAttribute('d')), '是 chevron-right 图示');
  const group = btn.parent;
  assert.ok(group.tagName === 'DIV' && group.classList.contains('inset-group'), '包在 div.inset-group 里');
  assert.equal(kids(group).length, 1, '这组只有入口一列');
  const sec = group.parent;
  assert.ok(sec.tagName === 'SECTION' && sec.classList.contains('settings-section'), '自己一个 section.settings-section');
  assert.equal(kids(sec).length, 1, '这区只有那组列');
  const secs = sectionsOf(pg);
  assert.equal(secs.length, 4, '四区');
  assert.equal(secs.indexOf(sec), 2, '入口是第 3 区');
  assert.ok(secs[1].contains(one(pg, '.tng-card')), '前一区是状态');
  assert.equal(one(secs[3], '.settings-header').textContent, A_STEPS_TITLE, '后一区是快捷指令步骤');
  return btn;
}
const A_STEPS_TITLE = '快捷指令怎么设';
const akStatusCalls = (net) => net.calls.filter((c) => c.url === URL_AK && c.action === 'status').length;

// ---------------- 画面 ----------------
test('openApplePayPage：顶栏「‹ 设置」＋标题；由上到下＝说明（管理的人三句）、状态、「TNG 自动记账 ›」入口、快捷指令步骤（区标题＋五步）；开页只问一次 status、不轮询', async (t) => {
  await withEnv(t, async ({ top }) => {
    const net = fakeNet([ok({ state: 'off' })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    assert.equal(depth(), 1, '推入一层');
    const pg = top();
    assert.equal(pg.getAttribute('role'), 'dialog');
    assert.equal(one(pg, '.nav-page-title').textContent, 'Apple Pay 自动记账');
    assert.equal(pg.getAttribute('aria-labelledby'), one(pg, '.nav-page-title').getAttribute('id'));
    assert.equal(one(pg, '.nav-back').textContent, '设置');
    await until(() => statusLines(pg)[0] === NOKEY, '状态载入');
    const secs = sectionsOf(pg);
    assert.equal(secs.length, 4, '四区');
    assert.deepEqual(parasOf(secs[0]), [B1, B3, B4], '说明：附录 B 第 1、3、4 句');
    assert.ok(secs[1].contains(one(pg, '.tng-card')), '第 2 区是状态卡');
    assert.ok(secs[2].contains(one(pg, '[data-act="to-tng"]')), '第 3 区是「TNG 自动记账 ›」入口');
    assert.equal(one(secs[3], '.settings-header').textContent, '快捷指令怎么设');
    assert.equal(secs[3].getAttribute('aria-labelledby'), one(secs[3], '.settings-header').getAttribute('id'), '步骤区以区标题命名');
    assert.deepEqual(parasOf(secs[3]), STEPS);
    assert.equal(akStatusCalls(net), 1, '开页问一次 status');
    // 不轮询：过 10 分钟还是只问过一次；也没问过别的动作
    t.mock.timers.tick(10 * 60 * 1000);
    for (let i = 0; i < 10; i += 1) await flush();
    assert.equal(akStatusCalls(net), 1, '不轮询');
    assert.deepEqual(net.calls.map((c) => c.action), ['status'], '只问状态，不改服务器');
  });
});

test('openApplePayPage：不是管理的人（快取说不是）→ 说明只有第 1、4 句（没有试用期那句）', async (t) => {
  await withEnv(t, async ({ top }) => {
    const net = fakeNet([ok({ state: 'off' })]);
    openApplePayPage(fakeStore({ owner: false }), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === NOKEY, '状态载入');
    assert.deepEqual(parasOf(sectionsOf(pg)[0]), [B1, B4]);
  });
});

test('openApplePayPage：没有密钥 → 状态句＋「TNG 自动记账 ›」入口列；按了推入 TNG 页（fetchFn、telegram 照传，返回键写「返回」）；从 TNG 页回来再问一次状态、照新状态重画', async (t) => {
  await withEnv(t, async ({ top, pages }) => {
    const net = fakeNet([ok({ state: 'off' })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === NOKEY, '状态载入');
    assert.deepEqual(statusLines(pg), [NOKEY]);
    const btn = entryRow(pg);
    assert.equal(pg.querySelectorAll('.info-action').length, 0, '没有深色大按钮（主控定的：没密钥时原本的大按钮变成一般的列）');
    assert.equal(pg.querySelectorAll('[data-act="retry"]').length, 0);
    fire(btn, 'click');
    assert.equal(depth(), 2, '推入 TNG 页');
    const tng = top();
    assert.notEqual(tng, pg);
    assert.equal(one(tng, '.nav-page-title').textContent, T.title);
    assert.equal(one(tng, '.nav-back').textContent, '返回', 'TNG 页的返回键写「返回」（回到这一页，不是设置）');
    await until(() => akStatusCalls(net) === 2, 'TNG 页用同一个 fetchFn 问 status');
    assert.ok(!net.calls.some((c) => c.url.includes('tg-link')), 'telegram 照传（Telegram 里 TNG 页不问 tg-link）');
    for (let i = 0; i < 10; i += 1) await flush();
    // 在 TNG 页开了密钥：回到这页要看到新状态
    net.set(ok({ state: 'on', tg: true, tested_at: '2026-12-13T01:00:00Z', seen_at: '2026-12-13T01:00:00Z' }));
    popLayer();
    assert.equal(depth(), 1, '回到 Apple Pay 页');
    assert.equal(pages().length >= 1, true);
    await until(() => statusLines(pg)[0] === ON, '回来后再问一次、照新状态重画');
    assert.equal(akStatusCalls(net), 3, '回来只多问一次');
    entryRow(pg); // 有密钥没暂停（on）也有入口（用户 12-14 答 3d）
    // 之后不再问（不轮询；监听已拿掉）
    t.mock.timers.tick(10 * 60 * 1000);
    for (let i = 0; i < 10; i += 1) await flush();
    assert.equal(akStatusCalls(net), 3);
  });
});

test('openApplePayPage：暂停中（bot 被封锁）→ 这页自己的一句（到「TNG 自动记账」按［继续］）＋入口列', async (t) => {
  await withEnv(t, async ({ top }) => {
    const net = fakeNet([ok({ state: 'paused', paused: 'tg_blocked', tg: true })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] !== T.loading, '状态载入');
    assert.deepEqual(statusLines(pg), [PAUSED_BLOCKED]);
    entryRow(pg);
  });
});

test('openApplePayPage：有密钥、没暂停 → 「密钥跟 TNG 共用」那句＋「TNG 自动记账 ›」入口（没有别的按钮）', async (t) => {
  await withEnv(t, async ({ top }) => {
    const net = fakeNet([ok({ state: 'waiting', tg: true, tested_at: '2026-12-13T01:00:00Z' })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === ON, '状态载入');
    assert.deepEqual(statusLines(pg), [ON]);
    const btn = entryRow(pg);
    assert.deepEqual(pg.querySelectorAll('button[data-act]'), [btn], '只有入口那一颗');
  });
});

test('openApplePayPage：读不到 → 「暂时连不上」＋［重试］（同 TNG 页）；按［重试］再问一次，问到就照新状态画', async (t) => {
  await withEnv(t, async ({ top }) => {
    const net = fakeNet([{ status: 503, body: null }, ok({ state: 'off' })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === T.net, '读不到');
    const retry = one(pg, '[data-act="retry"]');
    assert.equal(retry.textContent, TNG_BUTTONS.retry);
    assert.ok(retry.classList.contains('info-action'));
    assert.ok(sectionsOf(pg)[1].contains(retry), '［重试］照旧在状态区（状态卡下面）');
    entryRow(pg); // 读不到也有入口（用户 12-14 答 3d）
    retry.focus();
    fire(retry, 'click');
    assert.equal(retry.getAttribute('aria-disabled'), 'true', '问的时候先停用');
    await until(() => statusLines(pg)[0] === NOKEY, '重试后问到');
    assert.equal(akStatusCalls(net), 2);
    assert.equal(pg.querySelectorAll('[data-act="retry"]').length, 0);
    assert.equal(globalThis.document.activeElement, one(pg, '.tng-card'), '原本的按钮不在了：焦点放到状态卡（同 TNG 页）');
  });
});

test('openApplePayPage：关页后晚到的回应不重画、不再问', async (t) => {
  await withEnv(t, async ({ top }) => {
    let release;
    const gateP = new Promise((r) => { release = r; });
    const net = fakeNet([ok({ state: 'off' })]);
    const slow = async (url, init) => { await gateP; return net.fetchFn(url, init); };
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: slow });
    const pg = top();
    await flush();
    popLayer();
    assert.equal(depth(), 0);
    release();
    for (let i = 0; i < 20; i += 1) await flush();
    assert.deepEqual(statusLines(pg), [T.loading], '关页后不重画');
    t.mock.timers.tick(10 * 60 * 1000);
    for (let i = 0; i < 10; i += 1) await flush();
    assert.equal(akStatusCalls(net), 1, '关页后不再问');
  });
});

// ---------------- 审核修正（12-13 fable-reviewer；主控裁定） ----------------
// 从这页按「TNG 自动记账 ›」入口推入 TNG 页，等 TNG 页开页的 status 回来（第 2 次）；回传 TNG 页
async function openTngFrom(pg, net, top) {
  fire(one(pg, '[data-act="to-tng"]'), 'click');
  assert.equal(depth(), 2, '推入 TNG 页');
  const tng = top();
  assert.notEqual(tng, pg);
  await until(() => akStatusCalls(net) === 2, 'TNG 页问 status');
  for (let i = 0; i < 10; i += 1) await flush();
  return tng;
}

test('openApplePayPage（审核 I-1）：读到站主快取就先画说明三句，不等 status 回来（status 卡住时状态还是「正在载入…」）', async (t) => {
  await withEnv(t, async ({ top }) => {
    const calls = [];
    const stuck = (url, init) => { calls.push({ url: String(url), action: init && init.body ? JSON.parse(init.body).action : null }); return new Promise(() => {}); };
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: stuck });
    const pg = top();
    await until(() => calls.length === 1, '送出 status（站主快取已经读完）');
    for (let i = 0; i < 10; i += 1) await flush();
    assert.deepEqual(calls.map((c) => c.action), ['status']);
    assert.deepEqual(statusLines(pg), [T.loading], '前提：status 还没回来');
    assert.deepEqual(parasOf(sectionsOf(pg)[0]), [B1, B3, B4], '说明已经是管理的人的三句');
  });
});

test('openApplePayPage（审核 I-2）：从 TNG 页回来、再问状态失败（503）→ 保留原画面（原句＋入口），没有［重试］', async (t) => {
  await withEnv(t, async ({ top }) => {
    const net = fakeNet([ok({ state: 'off' })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === NOKEY, '状态载入');
    await openTngFrom(pg, net, top);
    net.set({ status: 503, body: null });
    popLayer();
    assert.equal(depth(), 1, '回到 Apple Pay 页');
    await until(() => akStatusCalls(net) === 3, '回来再问一次');
    for (let i = 0; i < 20; i += 1) await flush();
    assert.deepEqual(statusLines(pg), [NOKEY], '问不到：保留原本那句');
    entryRow(pg); // 入口还在
    assert.equal(pg.querySelectorAll('[data-act="retry"]').length, 0, '没有［重试］');
  });
});

// 复审 m-3：读站主快取丢错 → 当成不是管理的人（说明两句），照样问 status、状态照常显示。
// 假 store 只让站主快取那个键丢错；loadStatus 读 session 的路照常
test('openApplePayPage（复审 m-3）：读站主快取丢错 → 说明照样两句、照样问一次 status、状态正常显示', async (t) => {
  await withEnv(t, async ({ top }) => {
    const store = fakeStore();
    const getMeta = store.getMeta;
    store.getMeta = async (k) => {
      if (k === OWNER_FLAG_KEY) throw new Error('站主快取读不到（测试）');
      return getMeta(k);
    };
    const net = fakeNet([ok({ state: 'off' })]);
    openApplePayPage(store, S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === NOKEY, '状态照常显示');
    assert.equal(akStatusCalls(net), 1, '照样问一次 status');
    assert.deepEqual(parasOf(sectionsOf(pg)[0]), [B1, B4], '说明照样两句（读不到快取当不是管理的人）');
    entryRow(pg);
  });
});

test('openApplePayPage（复审 B-I1）：服务器说 on、但没按过测试 → 「密钥跟 TNG 共用」＋「还没按 ▶ 测试过…」两句＋「TNG 自动记账 ›」入口', async (t) => {
  await withEnv(t, async ({ top }) => {
    const net = fakeNet([ok({ state: 'on', tg: true, tested_at: null, seen_at: '2026-12-01T00:00:00Z', recorded_at: '2026-12-01T00:00:00Z', today: { received: 1, recorded: 1, asked: 0, dropped: 0 } })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] !== T.loading, '状态载入');
    assert.deepEqual(statusLines(pg), [ON, UNTESTED]);
    entryRow(pg);
  });
});

test('openApplePayPage（审核 M-2）：有密钥但 TNG 那边还没接通（setup）→ 「TNG 那边还没接通…」＋「TNG 自动记账 ›」入口', async (t) => {
  await withEnv(t, async ({ top }) => {
    const net = fakeNet([ok({ state: 'setup', tg: true })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] !== T.loading, '状态载入');
    assert.deepEqual(statusLines(pg), [SETUP]);
    entryRow(pg);
  });
});

test('openApplePayPage（审核 M-6）：没连 Telegram（tg）→ TNG 页那句＋「TNG 自动记账 ›」入口；不加 RESUME（「到「TNG 自动记账」按［继续］。」）', async (t) => {
  await withEnv(t, async ({ top }) => {
    const net = fakeNet([ok({ state: 'tg', tg: false })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === T.noTg, '状态载入');
    assert.deepEqual(statusLines(pg), [T.noTg]);
    entryRow(pg);
  });
});

test('openApplePayPage（审核 M-6）：第一次载入不念；状态变了、焦点不在这页内容里 → 念新状态的第一句', async (t) => {
  await withEnv(t, async ({ top, doc }) => {
    const net = fakeNet([ok({ state: 'off' })]);
    announced();
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === NOKEY, '状态载入');
    assert.deepEqual(announced(), [], '第一次载入不念');
    await openTngFrom(pg, net, top);
    announced();
    net.set(ok({ state: 'paused', paused: 'user', tg: true, tested_at: '2026-12-13T01:00:00Z' }));
    popLayer();
    await until(() => statusLines(pg)[0] === T.paused, '回来照新状态重画');
    assert.ok(!one(pg, '.nav-page-body').contains(doc.activeElement), '前提：焦点不在这页内容里');
    assert.deepEqual(announced(), [T.paused], '念新状态的第一句');
  });
});

// 复审 B-m1：untested 的第一句（密钥共用）跟 on 一字不差，念第一句的话读屏的人听不出「还没按 ▶ 测试过」→ untested 只念第二句
test('openApplePayPage（复审 B-m1）：状态变成 untested（on、没按过测试）、焦点不在这页内容里 → 只念「还没按 ▶ 测试过…」那句', async (t) => {
  await withEnv(t, async ({ top, doc }) => {
    const net = fakeNet([ok({ state: 'paused', paused: 'user', tg: true, tested_at: '2026-12-13T01:00:00Z' })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === T.paused, '状态载入');
    await openTngFrom(pg, net, top);
    announced();
    net.set(ok({ state: 'on', tg: true, tested_at: null, seen_at: '2026-12-01T00:00:00Z', recorded_at: '2026-12-01T00:00:00Z', today: { received: 1, recorded: 1, asked: 0, dropped: 0 } }));
    popLayer();
    await until(() => statusLines(pg)[1] === UNTESTED, '回来照新状态重画');
    assert.deepEqual(statusLines(pg), [ON, UNTESTED], '前提：画面是 untested 的两句');
    assert.ok(!one(pg, '.nav-page-body').contains(doc.activeElement), '前提：焦点不在这页内容里');
    assert.deepEqual(announced(), [need('APPLEPAY_COPY').untested], '只念第二句');
  });
});

test('openApplePayPage（复审 B-m1 对照）：状态变成 on（测过）、焦点不在这页内容里 → 照旧念第一句「密钥跟 TNG 共用…」', async (t) => {
  await withEnv(t, async ({ top, doc }) => {
    const net = fakeNet([ok({ state: 'paused', paused: 'user', tg: true, tested_at: '2026-12-13T01:00:00Z' })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === T.paused, '状态载入');
    await openTngFrom(pg, net, top);
    announced();
    net.set(ok({ state: 'on', tg: true, tested_at: '2026-12-13T01:00:00Z', seen_at: '2026-12-13T01:00:00Z' }));
    popLayer();
    await until(() => statusLines(pg)[0] === ON, '回来照新状态重画');
    assert.deepEqual(statusLines(pg), [ON], '前提：画面是 on 的一句');
    assert.ok(!one(pg, '.nav-page-body').contains(doc.activeElement), '前提：焦点不在这页内容里');
    assert.deepEqual(announced(), [ON], '照旧念第一句');
  });
});

// 读屏新规则（审核 I-3；用户 12-14 答 3d 之后入口一直在）：焦点照旧放回原本那颗（入口、［重试］）；
// 状态变了就照念（第一句；untested 念第二句），只有「焦点落到状态卡」（原本那颗不见了）才不念
test('openApplePayPage（审核 I-3）：焦点在「TNG 自动记账 ›」入口、从 TNG 页回来状态由暂停变 on → 焦点回入口、念 on 那句', async (t) => {
  await withEnv(t, async ({ top, doc }) => {
    const net = fakeNet([ok({ state: 'paused', paused: 'user', tg: true, tested_at: '2026-12-13T01:00:00Z' })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === T.paused, '状态载入');
    const btn = entryRow(pg);
    btn.focus();
    assert.equal(doc.activeElement, btn, '前提：焦点在入口');
    await openTngFrom(pg, net, top);
    announced();
    net.set(ok({ state: 'on', tg: true, tested_at: '2026-12-13T01:00:00Z', seen_at: '2026-12-13T01:00:00Z' }));
    popLayer();
    await until(() => statusLines(pg)[0] === ON, '回来照新状态重画');
    const again = entryRow(pg);
    assert.notEqual(again, btn, '前提：整区重画过（是新的那颗）');
    assert.equal(doc.activeElement, again, '焦点放回入口');
    assert.deepEqual(announced(), [ON], '状态变了：念 on 那句');
  });
});

test('openApplePayPage（审核 I-3）：焦点在入口、从 TNG 页回来状态没变（还是暂停、原因换了）→ 焦点回入口、不念', async (t) => {
  await withEnv(t, async ({ top, doc }) => {
    const net = fakeNet([ok({ state: 'paused', paused: 'user', tg: true, tested_at: '2026-12-13T01:00:00Z' })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === T.paused, '状态载入');
    const btn = entryRow(pg);
    btn.focus();
    await openTngFrom(pg, net, top);
    announced();
    net.set(ok({ state: 'paused', paused: 'tg_blocked', tg: true, tested_at: '2026-12-13T01:00:00Z' }));
    popLayer();
    await until(() => statusLines(pg)[0] === PAUSED_BLOCKED, '回来照新句子重画（状态还是暂停）');
    const again = entryRow(pg);
    assert.notEqual(again, btn, '前提：整区重画过');
    assert.equal(doc.activeElement, again, '焦点放回入口');
    assert.deepEqual(announced(), [], '状态没变：不念');
  });
});

test('openApplePayPage（审核 I-3）：焦点在入口、从 TNG 页回来状态变成 untested → 焦点回入口、只念「还没按 ▶ 测试过…」那句', async (t) => {
  await withEnv(t, async ({ top, doc }) => {
    const net = fakeNet([ok({ state: 'off' })]);
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn: net.fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === NOKEY, '状态载入');
    entryRow(pg).focus();
    await openTngFrom(pg, net, top);
    announced();
    net.set(ok({ state: 'on', tg: true, tested_at: null, seen_at: '2026-12-01T00:00:00Z' }));
    popLayer();
    await until(() => statusLines(pg)[1] === UNTESTED, '回来照新状态重画');
    assert.equal(doc.activeElement, entryRow(pg), '焦点放回入口');
    assert.deepEqual(announced(), [UNTESTED], 'untested 念第二句');
  });
});

test('openApplePayPage（审核 I-3）：焦点在［重试］、按了问到新状态 → ［重试］不在了、焦点落到状态卡、不念（照旧）；问的时候入口也先停用', async (t) => {
  await withEnv(t, async ({ top, doc }) => {
    let release;
    const hold = new Promise((r) => { release = r; });
    const net = fakeNet([{ status: 503, body: null }, ok({ state: 'off' })]);
    let n = 0;
    const fetchFn = async (url, init) => { n += 1; if (n === 2) await hold; return net.fetchFn(url, init); };
    openApplePayPage(fakeStore(), S, { telegram: true, fetchFn });
    const pg = top();
    await until(() => statusLines(pg)[0] === T.net, '读不到');
    const retry = one(pg, '[data-act="retry"]');
    retry.focus();
    announced();
    fire(retry, 'click');
    assert.equal(retry.getAttribute('aria-disabled'), 'true', '［重试］先停用');
    assert.equal(entryRow(pg).getAttribute('aria-disabled'), 'true', '入口也先停用（markBusy 照旧）');
    fire(entryRow(pg), 'click');
    assert.equal(depth(), 1, '问的时候按入口不会推入 TNG 页');
    release();
    await until(() => statusLines(pg)[0] === NOKEY, '问到新状态');
    assert.equal(pg.querySelectorAll('[data-act="retry"]').length, 0, '前提：［重试］不在了');
    assert.equal(doc.activeElement, one(pg, '.tng-card'), '焦点落到状态卡');
    assert.equal(entryRow(pg).getAttribute('aria-disabled'), null, '问完入口恢复');
    assert.deepEqual(announced(), [], '焦点已经带到状态卡，不另外念');
  });
});

// 用户 12-14 答 3d：每种状态（loading、error、nokey、setup、untested、paused、on）都刚好一颗「TNG 自动记账 ›」入口列，
// 在自己的 section、状态区之后、步骤区之前；没有深色大按钮的 to-tng（主控定的）；只有读不到时多一颗［重试］
test('openApplePayPage（用户 12-14 答 3d）：七种状态都刚好一颗「TNG 自动记账 ›」入口列，位置、写法都一样', async (t) => {
  await withEnv(t, async ({ top }) => {
    const seen = new Set();
    for (const [st, state] of ALL_STATES) {
      const fetchFn = st === null
        ? () => new Promise(() => {}) // 载入中：status 一直不回
        : fakeNet([st.state === 'error' ? { status: 503, body: null } : ok(st)]).fetchFn;
      openApplePayPage(fakeStore(), S, { telegram: true, fetchFn });
      const pg = top();
      if (st === null) for (let i = 0; i < 10; i += 1) await flush();
      else await until(() => statusLines(pg)[0] !== T.loading, `${state} 状态载入`);
      assert.deepEqual(statusLines(pg), applePayView(st).lines, `${state}：画面是这个状态`);
      seen.add(applePayView(st).state);
      const btn = entryRow(pg);
      assert.equal(btn.getAttribute('aria-disabled'), null, `${state}：入口可以按`);
      assert.equal(pg.querySelectorAll('.info-action[data-act="to-tng"]').length, 0, `${state}：没有深色大按钮的 to-tng`);
      const acts = pg.querySelectorAll('button[data-act]').map((b) => b.getAttribute('data-act'));
      assert.deepEqual(acts, state === 'error' ? ['retry', 'to-tng'] : ['to-tng'], `${state}：按钮只有这些（［重试］在入口之前）`);
      popLayer();
      assert.equal(depth(), 0, `${state}：关掉`);
      t.mock.timers.tick(500); // 关页动画的后备计时器：把页面拿掉
    }
    assert.deepEqual([...seen].sort(), ['error', 'loading', 'nokey', 'on', 'paused', 'setup', 'untested'], '七种状态都测到');
  });
});
