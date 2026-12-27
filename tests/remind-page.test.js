// 第二批 Task 7：设置页「提醒」区与「卡包到期提醒」子页面（js/ui/remind-page.js）。
// - remindView 是纯函数：各种组合直接比对（顺序照简报：环境 → 权限 → 读取中／读不到 → 已开 → 注册还没好 → 开启）。
// - 子页面：假 DOM（照 tests/tg-no-back.test.js）、假 win（主屏幕模式、serviceWorker、PushManager、Notification，照 tests/push-client.test.js）、
//   假 fetch（只认 push-sub 与换新登录；没准备的网址、动作记下来，结束时断言是空的）；全域 fetch 换成会丢错的假函数，绝不连网。
//   计时器用 node:test 的假计时器（只有测时限的几条会往前拨）。
// - 结果提示：子页面盖住 toast（css/app.css 的 .toast z-index 80 < .nav-page 100；toast.js 有浮层就 inert），所以页开着时写在那一区下面的
//   状态字（p.remind-msg）＋读屏朗读（announce），不叫 showToast（主控 12-14 裁定）。第二批 Task 14（用户 12-15 下午答 P1）：页已经关了才做完 →
//   等浮层都关了（nav.js whenIdle）才用底部提示条说结果（成功 4 秒、失败 8 秒）；showToast 只在关页专用的 toastClosed 里叫。
// - 返回键与焦点照 tests/tg-no-back.test.js 的检查（那档的 PAGES 是写死的，新页在这档自己测，审核 M10）。
// - 测试资料全是假的：订阅网址 https://web.push.apple.com/QFAKE…、假金钥字串、假 token、假 user id；VAPID 公钥测试当场产生。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { depth, popLayer, canPop, onDepthChange } from '../js/ui/nav.js';
import { pushLayer } from '../js/ui/nav.js'; // 第二批 Task 14：「关页 → 开了别的浮层 → 做完」那条用
import { showToast, whenToastIdle } from '../js/ui/toast.js'; // 第二批 Task 14 修正 1：先放一条带「撤销」的提示条（别处删了一笔）；确认没有残留提示条
import { installTgChrome, _resetTgChrome } from '../js/tg-chrome.js';
import { initAnnouncer } from '../js/ui/announce.js';
import { TNG_COPY } from '../js/ui/tng-page.js';
import { mountSettings } from '../js/ui/settings.js';
import { OWNER_FLAG_KEY } from '../js/owner-check.js';
import { SUPABASE_URL } from '../js/config.js';
import { loadBoth } from './helpers/edge-fn.js';

// 读屏朗读区（announce.js 的模组单例；照 tests/applepay-page.test.js）：先用一个只够 createAnnouncer 用的假 document、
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

// 还没写 remind-page.js 之前：整档照样载得进来，各条红在「功能缺失」（不是 import 失败）
const mod = await import('../js/ui/remind-page.js').catch(() => ({}));
const need = (name) => {
  assert.ok(mod[name] !== undefined, `js/ui/remind-page.js 要 export ${name}`);
  return mod[name];
};
const remindView = (...a) => need('remindView')(...a);
const openRemindPage = (...a) => need('openRemindPage')(...a);
const T = mod.REMIND_TEXT ?? {};

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const URL_PS = `${SUPABASE_URL}/functions/v1/push-sub`;
const URL_REFRESH = `${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`;
const EP = 'https://web.push.apple.com/QFAKE000000000000000000000007';
const P256 = `B${'F'.repeat(86)}`;          // 87 字假金钥（只原样传给服务器）
const AUTH = 'FAKEauthFAKEauthFAKEau';       // 22 字假 auth

// 测试当场产生的 VAPID 公钥（raw 65 bytes → base64url 87 字；config 的 VAPID_PUBLIC_KEY 现在是空字串，要注入）
const KP = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const PUB = Buffer.from(new Uint8Array(await crypto.subtle.exportKey('raw', KP.publicKey))).toString('base64url');

// ---------------- 文字 ----------------
// 简报 REMIND_TEXT 逐字（草稿用户 12-14 答「全部照用」）；relogin、switched 照抄 tng-page.js:69-70（主控裁定）
const TX = {
  section: '提醒',
  row: '卡包到期提醒',
  title: '卡包到期提醒',
  back: '设置',
  groupTitle: '发到哪里',
  telegram: 'Telegram',
  app: '这个 App',
  both: '两个都要',
  needTg: '先连 Telegram',
  deviceTitle: '这台手机',
  enable: '开启这台手机的通知',
  enabling: '正在开启…',
  disabling: '正在关闭…',
  on: '这台手机：通知已开',
  test: '发一则测试通知',
  off: '关掉这台手机的通知',
  note: '只有从主屏幕打开的记账 App 收得到。换手机、删掉图标重加，要再开一次。',
  onNote: '手机关机、或在 iPhone 设置里关掉通知，就收不到。',
  offBoth: '关掉的话，付款通知在这台手机也会一起停。', // v5.1：用户 12-25 逐字定，只给有付款通知的人看
  needHome: '要从主屏幕的记账 App 打开才能开通知',
  denied: '通知被关掉了，到 iPhone 设置 › 记账 打开',
  unsupported: '这台手机收不到 App 通知（要 iOS 16.4 以上）。',
  loadFail: '暂时连不上，稍后再试。',
  saveFail: '没存到，稍后再试。',
  noKey: '暂时开不了，稍后再试。', // Task 10：用户 12-14 22:51 逐字定稿（金钥还没设好）
  testSent: '测试通知发出去了。几秒内没收到，看看 iPhone 设置里通知有没有开。',
  // v4.9：选哪边测哪边（用户 12-23 逐字定）
  testTg: '测试通知发出去了，去 Telegram 看。',
  testBoth: '两边都发出去了，看看这台手机和 Telegram。',
  testNoDevice: 'Telegram 发出去了。这台手机还没开通知，所以没有发。',
  testHomeOff: 'Telegram 发出去了。主屏幕的记账 App 还没开通知，所以没有发。',
  testHomeOn: 'Telegram 发出去了。手机通知要打开主屏幕的记账 App 来测。',
  testNoApp: 'Telegram 发出去了，这台手机没发出去，稍后再试。',
  testNoTg: '这台手机发出去了，Telegram 没发出去，稍后再试。',
  limited: '测试太多次了，一小时后再试。',
  testFail: '测试通知没发出去，稍后再试。',
  testGone: '这台手机的通知失效了，再开一次就好。', // Task 10：用户 12-14 22:51 逐字定稿（测试回 404＋none／410＋gone）
  appInTg: '主屏幕的记账 App',
  noDevice: '还没有手机开通知，App 收不到提醒。',
  pick: '还没选发到哪里，选一个才会提醒你。', // v5.1：只在「付款通知」那页开了这台手机、又没连 Telegram 的人才会看到
  loading: '正在读取…',
  relogin: '登录已过期，请先在「个人」页「同步」那一列重新登录。',
  switched: '账号已更换，请重新整理。',
  // 第二批 Task 14：关页后才做完的提示条（草稿，做完一起问用户）
  picked: '卡包到期提醒改好了。',
  enabled: '这台手机的通知开好了。',
  disabled: '这台手机的通知关掉了。',
};

test('REMIND_TEXT：简报的字逐字（含草稿）、冻结；relogin、switched 跟 TNG 页那两句一字不差', () => {
  const RT = need('REMIND_TEXT');
  assert.deepEqual({ ...RT }, TX);
  assert.equal(Object.isFrozen(RT), true);
  assert.equal(RT.relogin, TNG_COPY.relogin);
  assert.equal(RT.switched, TNG_COPY.switched);
});

for (const [label, ps] of await loadBoth('push-sub')) {
  test(`REMIND_TEXT.limited 跟 push-sub（${label}）的 PS_TEXT.limited 逐字相等（服务器 429 的句子与 App 显示的是同一句）`, () => {
    assert.equal(need('REMIND_TEXT').limited, ps.PS_TEXT.limited);
  });
}

// ---------------- remindView（纯函数） ----------------
const ALL = ['telegram', 'app', 'both'];
const ST = (o = {}) => ({ channel: null, tg: true, device: 'none', subs: 0, ...o });
const BASE = { env: 'ok', permission: 'default', status: ST(), local: false, regReady: true };
const view = (o) => remindView({ ...BASE, ...o });

test("remindView：status 'loading' → 三个都停用、都不勾、没有小字、device loading（审核 I10：状态未知不能按）", () => {
  assert.deepEqual(view({ status: 'loading' }), { checked: null, disabled: ALL, note: null, device: 'loading', test: null });
  assert.deepEqual(view({ status: 'loading', permission: 'granted', local: true, regReady: false }),
    { checked: null, disabled: ALL, note: null, device: 'loading', test: null });
  // 环境、权限排在读取中前面（复审 S5 的顺序）
  assert.equal(view({ status: 'loading', env: 'telegram' }).device, 'needHome');
  assert.equal(view({ status: 'loading', permission: 'denied' }).device, 'denied');
});

test("remindView：status 'fail' → 三个都停用、都不勾、device fail；env 不是 ok 照样 needHome／unsupported，权限 denied 照样 denied", () => {
  assert.deepEqual(view({ status: 'fail' }), { checked: null, disabled: ALL, note: null, device: 'fail', test: null });
  assert.deepEqual(view({ status: 'fail', env: 'telegram' }), { checked: null, disabled: ALL, note: null, device: 'needHome', test: null });
  assert.deepEqual(view({ status: 'fail', env: 'browser' }), { checked: null, disabled: ALL, note: null, device: 'needHome', test: null });
  assert.deepEqual(view({ status: 'fail', env: 'unsupported' }), { checked: null, disabled: ALL, note: null, device: 'unsupported', test: null });
  assert.equal(view({ status: 'fail', permission: 'denied' }).device, 'denied');
});

test('remindView：checked——channel 有值就勾它（Telegram 解除连接后存的 telegram／both 照勾）；channel null → 有 Telegram 勾 telegram、没有都不勾', () => {
  const cases = [
    [{ channel: 'telegram', tg: true }, 'telegram'],
    [{ channel: 'app', tg: true }, 'app'],
    [{ channel: 'both', tg: true }, 'both'],
    [{ channel: 'app', tg: false }, 'app'],
    [{ channel: 'telegram', tg: false }, 'telegram'],
    [{ channel: 'both', tg: false }, 'both'],
    [{ channel: null, tg: true }, 'telegram'],
    [{ channel: null, tg: false }, null],
  ];
  for (const [s, want] of cases) assert.equal(view({ status: ST(s) }).checked, want, JSON.stringify(s));
});

test('remindView：disabled——没 Telegram → telegram、both 停用（存的是它们也一样）；有 Telegram → 都能选', () => {
  for (const channel of [null, 'telegram', 'app', 'both']) {
    assert.deepEqual(view({ status: ST({ channel, tg: false }) }).disabled, ['telegram', 'both'], `没 Telegram、channel ${channel}`);
    assert.deepEqual(view({ status: ST({ channel, tg: true }) }).disabled, [], `有 Telegram、channel ${channel}`);
  }
});

test('remindView：note——勾的是 app／both 而且 subs 是 0 → noDevice；subs 不是 0、或勾 telegram、或都不勾 → null', () => {
  const cases = [
    [{ channel: 'app', subs: 0 }, 'noDevice'],
    [{ channel: 'both', subs: 0 }, 'noDevice'],
    [{ channel: 'both', subs: 0, tg: false }, 'noDevice'],
    [{ channel: 'app', subs: 1 }, null],
    [{ channel: 'both', subs: 2 }, null],
    [{ channel: 'telegram', subs: 0 }, null],
    [{ channel: null, subs: 0, tg: true }, null],
    [{ channel: null, subs: 0, tg: false }, null],
  ];
  for (const [s, want] of cases) assert.equal(view({ status: ST(s) }).note, want, JSON.stringify(s));
});

test('remindView：device 照顺序第一个成立的（复审 S5）：环境 → 权限 denied → 读取中／读不到 → mine＋本机有订阅＋granted → 注册还没好 → 开启', () => {
  const MINE = ST({ device: 'mine', subs: 1 });
  const cases = [
    // ① 环境
    [{ env: 'telegram', permission: 'denied', status: MINE, local: true }, 'needHome'],
    [{ env: 'browser', permission: 'granted', status: MINE, local: true }, 'needHome'],
    [{ env: 'unsupported', permission: 'denied' }, 'unsupported'],
    // ② 权限 denied
    [{ permission: 'denied', status: MINE, local: true }, 'denied'],
    [{ permission: 'denied', regReady: false }, 'denied'],
    // ④ 已开：三个条件都要
    [{ permission: 'granted', status: MINE, local: true }, 'on'],
    [{ permission: 'granted', status: MINE, local: true, regReady: false }, 'on'],
    [{ permission: 'default', status: MINE, local: true }, 'enable'],
    [{ permission: 'granted', status: MINE, local: false }, 'enable'],
    [{ permission: 'granted', status: ST({ device: 'other', subs: 1 }), local: true }, 'enable'],
    [{ permission: 'granted', status: ST({ device: 'none' }), local: true }, 'enable'],
    // ⑤ 注册还没好
    [{ permission: 'default', regReady: false }, 'loading'],
    [{ permission: 'granted', status: MINE, local: false, regReady: false }, 'loading'],
    // ⑥ 其他
    [{ permission: 'default' }, 'enable'],
    [{ permission: 'granted' }, 'enable'],
  ];
  for (const [o, want] of cases) assert.equal(view(o).device, want, JSON.stringify(o));
});

test('remindView：test——按「发一则测试通知」会发到哪几边：照勾的那项，App 要这台已开、Telegram 要有连；两边都不行 → null（不放按钮）', () => {
  const on = { permission: 'granted', local: true };
  const cases = [ // [channel, 有连 Telegram, 这台, 要的]
    ['telegram', true, 'on', { app: false, tg: true }], ['telegram', true, 'off', { app: false, tg: true }], ['telegram', false, 'on', null],
    [null, true, 'off', { app: false, tg: true }], [null, false, 'on', null],
    ['app', true, 'on', { app: true, tg: false }], ['app', true, 'off', null], ['app', false, 'on', { app: true, tg: false }],
    ['both', true, 'on', { app: true, tg: true }], ['both', true, 'off', { app: false, tg: true }],
    ['both', false, 'on', { app: true, tg: false }], ['both', false, 'off', null],
  ];
  for (const [channel, tg, dev, want] of cases) {
    const o = { status: ST({ channel, tg, device: dev === 'on' ? 'mine' : 'none', subs: 1 }), ...(dev === 'on' ? on : {}) };
    assert.deepEqual(view(o).test, want, JSON.stringify([channel, tg, dev]));
  }
  for (const env of ['telegram', 'browser', 'unsupported']) assert.deepEqual(view({ env, status: ST({ channel: 'both', device: 'mine', subs: 1 }), ...on }).test, { app: false, tg: true }, env);
  assert.deepEqual(view({ status: ST({ channel: 'both', subs: 1 }), regReady: false }).test, { app: false, tg: true }, '注册还没好：Telegram 照样测得到');
});

// ---------------- 假 DOM（照 tests/tg-no-back.test.js） ----------------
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
  const out = { tag: null, id: null, classes: [], attrs: [], nots: [] };
  let i = 0;
  const t = /^(\*|[a-zA-Z][\w-]*)/.exec(str);
  if (t) { out.tag = t[1] === '*' ? null : t[1].toUpperCase(); i = t[0].length; }
  while (i < str.length) {
    const rest = str.slice(i);
    let m;
    if ((m = /^\.([\w-]+)/.exec(rest))) out.classes.push(m[1]);
    else if ((m = /^#([\w-]+)/.exec(rest))) out.id = m[1];
    else if ((m = /^\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([\w-]+)))?\]/.exec(rest))) out.attrs.push({ name: m[1], value: m[2] ?? m[3] ?? m[4] });
    else if ((m = /^:not\(\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([\w-]+)))?\]\)/.exec(rest))) out.nots.push({ name: m[1], value: m[2] ?? m[3] ?? m[4] });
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
  for (const a of c.nots) {
    if (el.hasAttribute(a.name) && (a.value === undefined || el.getAttribute(a.name) === a.value)) return false;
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
const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

function fakeDom() {
  const doc = {};
  let active = null;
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
  const rootOf = (n) => { let r = n; while (r.parent) r = r.parent; return r; };
  const mk = (tag) => {
    const el = new FakeNode();
    let cls = [];
    const dataset = new Proxy({}, {
      get: (t, k) => (typeof k === 'string' && el.hasAttribute(`data-${kebab(k)}`) ? el.getAttribute(`data-${kebab(k)}`) : undefined),
      set: (t, k, v) => { el.setAttribute(`data-${kebab(String(k))}`, String(v)); return true; },
      deleteProperty: (t, k) => { el.removeAttribute(`data-${kebab(String(k))}`); return true; },
      has: (t, k) => typeof k === 'string' && el.hasAttribute(`data-${kebab(k)}`),
    });
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [], parent: null, listeners: [], inert: false, disabled: false,
      dataset, focusCalls: [],
      style: { setProperty(k, v) { this[k] = String(v); }, removeProperty(k) { delete this[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); },
      getAttribute(k) { return has(el.attrs, k) ? el.attrs[k] : null; },
      hasAttribute(k) { return has(el.attrs, k); },
      removeAttribute(k) { delete el.attrs[k]; },
      append(...cs) { for (const c of cs) adopt(el, c, el.children.length); },
      appendChild(c) { el.append(c); return c; },
      prepend(...cs) { cs.forEach((c, i) => adopt(el, c, i)); },
      before(...cs) {
        const p = el.parent;
        if (!p) return;
        for (const c of cs) adopt(p, c, p.children.indexOf(el));
      },
      after(...cs) {
        const p = el.parent;
        if (!p) return;
        cs.forEach((c, i) => adopt(p, c, p.children.indexOf(el) + 1 + i));
      },
      replaceChildren(...cs) {
        for (const c of el.children) if (c instanceof FakeNode) c.parent = null;
        el.children = [];
        el.append(...cs);
      },
      replaceWith(n) {
        const p = el.parent;
        assert.ok(p, 'replaceWith：元素不在任何父元素里');
        adopt(p, n, p.children.indexOf(el));
        el.remove();
      },
      remove() {
        if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el);
        el.parent = null;
      },
      contains(n) {
        for (let p = n; p; p = p.parent) if (p === el) return true;
        return false;
      },
      compareDocumentPosition(other) {
        if (other === el) return 0;
        const r = rootOf(el);
        if (rootOf(other) !== r) return 1;
        if (el.contains(other)) return 16 | 4;
        if (other.contains(el)) return 8 | 2;
        const order = [r, ...all(r)];
        return order.indexOf(other) > order.indexOf(el) ? 4 : 2;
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
      // 同浏览器：藏起来（hidden）、inert、disabled、不在文件里的元素 focus() 不会成功
      focus(opts) { el.focusCalls.push(opts); if (reachable(el)) active = el; },
      blur() { if (active === el) active = null; },
    });
    Object.defineProperty(el, 'className', { get: () => cls.join(' '), set: (v) => { cls = String(v).split(/\s+/).filter(Boolean); } });
    Object.defineProperty(el, 'hidden', {
      get: () => el.hasAttribute('hidden'),
      set: (v) => { if (v) el.attrs.hidden = ''; else delete el.attrs.hidden; },
    });
    Object.defineProperty(el, 'tabIndex', {
      get: () => (el.hasAttribute('tabindex') ? Number(el.getAttribute('tabindex')) : -1),
      set: (v) => { el.setAttribute('tabindex', String(v)); },
    });
    Object.defineProperty(el, 'textContent', { get: () => textOf(el), set: (v) => { el.replaceChildren(String(v)); } });
    Object.defineProperty(el, 'isConnected', { get: () => rootOf(el) === doc.body });
    return el;
  };
  const reachable = (el) => {
    if (!el.isConnected || el.disabled) return false;
    for (let n = el; n instanceof FakeNode; n = n.parent) if (n.hidden || n.inert) return false;
    return true;
  };
  const body = mk('body');
  const html = mk('html');
  Object.assign(doc, {
    body, documentElement: html, hidden: false,
    createElement: (t) => mk(t),
    createElementNS: (ns, t) => mk(t),
    addEventListener() {}, removeEventListener() {},
    contains: (n) => body.contains(n),
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
  });
  // 同浏览器：有焦点的元素被拿掉（不在文件里了）→ activeElement 回到 body
  Object.defineProperty(doc, 'activeElement', {
    get: () => (active && active.isConnected ? active : body),
    set: (v) => { active = v; },
  });
  return { doc, mk };
}

// 事件从 target 冒泡到它「当下」的祖先
function fire(target, type, extra = {}) {
  const ev = {
    type, target, defaultPrevented: false, stopped: false, isComposing: false, keyCode: 0, ...extra,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
  };
  for (let n = target; n instanceof FakeNode && !ev.stopped; n = n.parent) {
    for (const l of [...n.listeners]) if (l.type === type) { ev.currentTarget = n; l.fn(ev); }
  }
  return ev;
}

function fakeWindow() {
  const on = [];
  return {
    innerHeight: 844,
    addEventListener(type, fn) { on.push({ type, fn }); },
    removeEventListener(type, fn) { const i = on.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) on.splice(i, 1); },
    dispatchEvent(e) { for (const l of [...on]) if (l.type === e.type) l.fn(e); return true; },
    matchMedia: (q) => ({ media: q, matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ colorScheme: 'light' }),
  };
}

// 假的 Telegram（照 tests/tg-no-back.test.js）：记下 BackButton 的显示／隐藏，接住按返回的处理函数
function cmp(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}
function fakeTelegram(version) {
  const state = { shown: null, onClick: null };
  const wa = {
    version, colorScheme: 'light',
    isVersionAtLeast: (v) => cmp(version, v) >= 0,
    setHeaderColor() {}, setBackgroundColor() {}, disableVerticalSwipes() {},
    onEvent() {},
    BackButton: {
      show() { state.shown = true; },
      hide() { state.shown = false; },
      onClick(fn) { state.onClick = fn; },
    },
  };
  return {
    wa,
    shown: () => state.shown,
    back() { assert.equal(typeof state.onClick, 'function', 'tg-chrome 有接 BackButton.onClick'); state.onClick(); },
  };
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
async function settle() {
  for (let i = 0; i < 30; i += 1) await flush();
}
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};

// ---------------- 假 push 环境（照 tests/push-client.test.js 的 fakeWin） ----------------
// log 记下 requestPermission、ready、getRegistration、getSubscription、subscribe、unsubscribe（fakeNet 给同一个 log 就记「fetch:动作」，比先后）。
// 预设：主屏幕模式、三样都在、权限 granted、本机已有订阅。requestPermission 的答案照真的浏览器：granted／denied 会改掉
// Notification.permission，default（没回答就关掉）不改。ready、unsubscribe 可以换成自订的（永远不回、丢错）。
function pushWin({
  standalone = true, sw = true, pm = true, notif = true, permission = 'granted', ask = 'granted', hasSub = true,
  ready, unsubscribe, onLine,
} = {}) {
  const log = [];
  const state = { sub: null };
  const sub = {
    endpoint: EP,
    toJSON: () => ({ endpoint: EP, expirationTime: null, keys: { p256dh: P256, auth: AUTH } }),
    unsubscribe() {
      log.push('unsubscribe');
      if (unsubscribe) return unsubscribe(state);
      state.sub = null;
      return Promise.resolve(true);
    },
  };
  if (hasSub) state.sub = sub;
  const pushManager = {
    getSubscription() { log.push('getSubscription'); return Promise.resolve(state.sub); },
    subscribe() { log.push('subscribe'); state.sub = sub; return Promise.resolve(sub); },
  };
  const reg = { active: {}, pushManager };
  const navigator = {};
  if (onLine !== undefined) navigator.onLine = onLine;
  if (sw) {
    navigator.serviceWorker = {
      getRegistration() { log.push('getRegistration'); return Promise.resolve(reg); },
      get ready() { log.push('ready'); return ready ? ready(reg) : Promise.resolve(reg); },
    };
  }
  const win = { navigator, matchMedia: (q) => ({ media: q, matches: q === '(display-mode: standalone)' && standalone }) };
  if (pm) win.PushManager = function PushManager() {};
  if (notif) {
    win.Notification = {
      permission,
      requestPermission() {
        log.push('requestPermission');
        return Promise.resolve(typeof ask === 'function' ? ask() : ask).then((v) => {
          if (v === 'granted' || v === 'denied') win.Notification.permission = v;
          return v;
        });
      },
    };
  }
  return { win, log, sub, state };
}
const count = (log, x) => log.filter((v) => v === x).length;

// ---------------- 假后端 ----------------
// routes 的键是 push-sub 的动作（另有 refresh＝换新登录）；每个是回应的阵列，依序用、用到最后一个就一直回它。
// 回应：{ status, body }｜'net'（丢错＝连不上）｜'abort'（一直不回，只有 signal 中断才 reject；测时限那条用假计时器拨到）｜
// 函数（收到 init，回 promise）。没准备的网址、动作记进 unexpected（结束时断言是空的）。log 有给就记「fetch:动作」。
const ok = (body) => ({ status: 200, body });
function fakeNet(routes = {}, log = null) {
  const calls = [];
  const unexpected = [];
  const queues = Object.fromEntries(Object.entries(routes).map(([k, v]) => [k, [...v]]));
  const fetchFn = async (url, init = {}) => {
    const u = String(url);
    let key;
    let body = null;
    if (u === URL_REFRESH) key = 'refresh';
    else if (u === URL_PS) {
      body = JSON.parse(init.body);
      key = body.action;
    } else {
      unexpected.push(u);
      throw new Error('测试：没设定的网址');
    }
    calls.push({ key, body, token: init.headers && init.headers.Authorization, init });
    if (log) log.push(`fetch:${key}`);
    const q = queues[key];
    if (!q || q.length === 0) {
      unexpected.push(key);
      throw new Error(`测试：没准备 ${key} 的回应`);
    }
    const r = q.length > 1 ? q.shift() : q[0];
    if (r === 'net') throw new TypeError('测试：连不上');
    if (r === 'abort') {
      return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    if (typeof r === 'function') return r(init);
    return { status: r.status, json: async () => r.body };
  };
  return { fetchFn, calls, unexpected, of: (key) => calls.filter((c) => c.key === key), keys: () => calls.map((c) => c.key) };
}

// ---------------- 假资料 ----------------
const S = { user_id: 'u-A', email: 'me@x.com' };
// session 一小时后才到期（不会去换新）；invalid：登录已失效；userId：现在存的是谁（不是 u-A＝换了账号）
function fakeStore({ invalid = false, userId = 'u-A', owner = false, txs = [] } = {}) {
  const meta = new Map();
  meta.set('session', {
    access_token: 'tok-A', refresh_token: 'ref-A', expires_at: Date.now() + 3600_000, user_id: userId, email: 'me@x.com',
    ...(invalid ? { invalid: true } : {}),
  });
  meta.set(OWNER_FLAG_KEY, { userId: 'u-A', value: owner, checkedAt: Date.now() });
  return {
    meta,
    getMeta: async (k) => meta.get(k) ?? null,
    setMeta: async (k, v) => { meta.set(k, v); return v; },
    keywords: () => [],
    myPhoto: () => null,
    transactions: () => txs,
    subscribe: () => () => {},
  };
}
const ON = ST({ channel: 'both', device: 'mine', subs: 1 });
const ON_APP = ST({ channel: 'app', device: 'mine', subs: 1 }); // 只要 App：测试通知走 v4.8 就有的那种（只带网址）
const NAV = { depth, canPop, popLayer, onDepthChange };

/**
 * 换上假 DOM、假 window、假 localStorage，装上（或不装）假 Telegram，跑 fn；结束关掉所有层、拆掉 tg-chrome、还原全域。
 * tg：null＝不在 Telegram；'6.1'／'6.0'＝Telegram 的版本（只影响返回键）。
 */
async function withEnv(t, { tg = null } = {}, fn) {
  const keys = ['document', 'Node', 'window', 'requestAnimationFrame', 'cancelAnimationFrame', 'localStorage'];
  const keep = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const dom = fakeDom();
  const win = fakeWindow();
  const storage = new Map();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.window = win;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, get: () => ({ getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => { storage.set(k, String(v)); } }),
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const stray = [];
  const fetchSpy = t.mock.method(globalThis, 'fetch', (url) => { stray.push(String(url)); throw new Error(`测试不准连网：${url}`); });
  _resetTgChrome();
  announced(); // 清掉前一条测试留下的朗读
  try {
    assert.equal(depth(), 0, '前提：没有浮层');
    let tele = null;
    if (tg) {
      tele = fakeTelegram(tg);
      assert.equal(installTgChrome(tele.wa, { root: dom.doc.documentElement, win, nav: NAV, defer: (f) => f() }), true, '装上假 Telegram');
    }
    const top = () => {
      const pages = dom.doc.body.querySelectorAll('.nav-page');
      assert.ok(pages.length > 0, '有子页面');
      return pages.at(-1);
    };
    await fn({ dom, doc: dom.doc, win, tg: tele, top, fetchSpy, stray });
    assert.deepEqual(stray, [], '没有用全域 fetch 连网');
  } finally {
    for (let i = 0; i < 5 && depth() > 0; i += 1) popLayer();
    _resetTgChrome();
    fetchSpy.mock.restore();
    t.mock.timers.reset();
    for (const k of keys) {
      if (keep[k]) Object.defineProperty(globalThis, k, keep[k]);
      else delete globalThis[k];
    }
  }
}

// 开页：openRemindPage(store, S, …)，等它读完（settle）；回最上面那一页
async function open(env, { pw, net, store = fakeStore(), telegram = false, publicKey = PUB, wait = true, topic, hasPay }) {
  openRemindPage(store, S, { ...(topic && { topic }), ...(hasPay && { hasPay }), telegram, fetchFn: net.fetchFn, win: pw.win, publicKey });
  if (wait) await settle();
  return env.top();
}

// 页面的两区：第 1 区「发到哪里」（选项）、第 2 区「这台手机」
const sectionsOf = (pg) => one(pg, '.nav-page-body').children.filter((c) => c instanceof FakeNode && c.tagName === 'SECTION');
const groupSec = (pg) => sectionsOf(pg)[0];
const deviceSec = (pg) => sectionsOf(pg)[1];
const headerOf = (sec) => one(sec, '.settings-header').textContent;
const radios = (pg) => pg.querySelectorAll('[role="radio"]');
const labelOf = (row) => one(row, '.inset-row-label').textContent;
const detailOf = (row) => { const d = row.querySelectorAll('.inset-row-detail'); return d.length ? d.map((x) => x.textContent).join('|') : null; };
const checkedOf = (pg) => radios(pg).filter((r) => r.getAttribute('aria-checked') === 'true').map(labelOf);
const disabledOf = (pg) => radios(pg).filter((r) => r.getAttribute('aria-disabled') === 'true').map(labelOf);
const deviceLines = (pg) => one(deviceSec(pg), '.inset-group').querySelectorAll('.inset-row-label').map((l) => l.textContent);
const acts = (pg) => deviceSec(pg).querySelectorAll('[data-act]').map((b) => b.getAttribute('data-act'));
const act = (pg, name) => one(pg, `[data-act="${name}"]`);
const notesOf = (sec) => sec.querySelectorAll('.settings-footer').filter((p) => !p.classList.contains('remind-msg')).map((p) => p.textContent);
const msgOf = (sec) => {
  const m = sec.querySelectorAll('.remind-msg');
  assert.ok(m.length <= 1, '状态字最多一行');
  return m.length ? m[0].textContent : null;
};
const msgs = (pg) => [msgOf(groupSec(pg)), msgOf(deviceSec(pg))];
const LABELS = () => [T.telegram, T.app, T.both];
const OPTS = { telegram: 0, app: 1, both: 2 };

// ---------------- 开页 ----------------
test('开页（主屏幕 App、已开）：标题、返回「设置」、焦点在返回键；「发到哪里」一组三个 radio（打勾、tabindex）；测试按钮在三个选项下面；「这台手机」两列＋两句小字；status 带本机订阅网址', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const net = fakeNet({ status: [ok(ON)] }, pw.log);
    openRemindPage(fakeStore(), S, { fetchFn: net.fetchFn, win: pw.win, publicKey: PUB });
    // 开页马上开始等注册（regPromise，不等它），再取本机订阅
    assert.deepEqual(pw.log.slice(0, 2), ['ready', 'getRegistration'], '开页同步就叫了 serviceWorker.ready，再取注册');
    await settle();
    assert.equal(depth(), 1, '推入一层');
    const pg = env.top();
    assert.equal(pg.getAttribute('role'), 'dialog');
    const title = one(pg, '.nav-page-title');
    assert.equal(title.textContent, T.title);
    assert.equal(pg.getAttribute('aria-labelledby'), title.getAttribute('id'));
    const back = one(pg, '.nav-back');
    assert.equal(back.textContent, T.back);
    assert.equal(env.doc.activeElement, back, '焦点在返回键');
    assert.ok(one(pg, '.nav-page-body').classList.contains('remind-body'));
    // 第 1 区：发到哪里
    const secs = sectionsOf(pg);
    assert.equal(secs.length, 2);
    assert.deepEqual(secs.map(headerOf), [T.groupTitle, T.deviceTitle]);
    const group = one(groupSec(pg), '[role="radiogroup"]');
    assert.ok(group.classList.contains('inset-group'));
    assert.equal(group.getAttribute('aria-labelledby'), one(groupSec(pg), '.settings-header').getAttribute('id'), '这一组的名字＝区标题');
    const rows = radios(pg);
    assert.deepEqual(rows.map(labelOf), LABELS());
    for (const r of rows) {
      assert.equal(r.tagName, 'BUTTON');
      assert.equal(r.getAttribute('type'), 'button');
      assert.ok(r.classList.contains('inset-row'));
      assert.equal(r.getAttribute('aria-disabled'), null, '有 Telegram：三个都能选');
      assert.equal(detailOf(r), null, '没有「先连 Telegram」');
    }
    assert.deepEqual(rows.map((r) => r.getAttribute('aria-checked')), ['false', 'false', 'true']);
    assert.deepEqual(rows.map((r) => r.getAttribute('tabindex')), ['-1', '-1', '0'], '勾的那个 tabindex 0');
    assert.equal(rows[2].querySelectorAll('.appearance-check svg').length, 1, '勾的那列有打勾');
    assert.equal(rows[0].querySelectorAll('.appearance-check svg').length, 0);
    assert.deepEqual(notesOf(groupSec(pg)), [], 'subs 1：没有 noDevice');
    // 第 2 区：这台手机（已开）
    assert.deepEqual(deviceLines(pg), [T.on, T.off]);
    assert.deepEqual(acts(pg), ['off']);
    for (const a of ['test', 'off']) {
      const b = act(pg, a);
      assert.equal(b.tagName, 'BUTTON');
      assert.ok(b.classList.contains('inset-row'));
      assert.equal(b.getAttribute('aria-disabled'), null);
    }
    assert.deepEqual(notesOf(deviceSec(pg)), [T.onNote, T.note], '已开：先 onNote 再 note');
    assert.ok(groupSec(pg).contains(act(pg, 'test')) && deviceSec(pg).contains(act(pg, 'off')), '测试在「发到哪里」、关掉在「这台手机」');
    assert.equal(act(pg, 'test').textContent, T.test);
    assert.deepEqual(groupSec(pg).querySelectorAll('.inset-group').map((g) => g.contains(act(pg, 'test'))), [false, true], '自己一张卡，排在三个选项下面');
    assert.deepEqual(msgs(pg), [null, null], '还没有状态字');
    // status：带这台的订阅网址、用 session 的 token；只叫一次
    assert.deepEqual(net.keys(), ['status']);
    assert.deepEqual(net.of('status')[0].body, { endpoint: EP, action: 'status' });
    assert.equal(net.of('status')[0].token, 'Bearer tok-A');
    assert.deepEqual(net.unexpected, []);
    assert.deepEqual(announced(), [], '开页不念');
  });
});

test("读取中：status 还没回 → 三个选项都停用、都不勾、不显示开启按钮，这台手机那区写「正在读取…」", async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [() => new Promise(() => {})] });
    const pg = await open(env, { pw, net });
    assert.deepEqual(disabledOf(pg), LABELS());
    assert.deepEqual(checkedOf(pg), []);
    assert.deepEqual(radios(pg).map((r) => r.getAttribute('tabindex')), ['0', '-1', '-1'], '都停用时第一个 tabindex 0（读屏摸得到这一组）');
    assert.deepEqual(deviceLines(pg), [T.loading]);
    assert.deepEqual(acts(pg), []);
    // 停用的选项按了不叫 set-channel
    fire(radios(pg)[1], 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status']);
  });
});

test('注册还没好（serviceWorker.ready 还没回）→ 不显示开启按钮（loading）；3 秒逾时回 null 也算有结果 → 开启按钮出现（审核建议 7）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ready: () => new Promise(() => {}) });
    const net = fakeNet({ status: [ok(ST())] });
    const pg = await open(env, { pw, net });
    assert.deepEqual(deviceLines(pg), [T.loading]);
    assert.deepEqual(acts(pg), []);
    assert.deepEqual(disabledOf(pg), [], 'status 读到了：选项照常能选');
    t.mock.timers.tick(3000);
    await settle();
    assert.deepEqual(deviceLines(pg), [T.enable]);
    assert.deepEqual(acts(pg), ['enable']);
    assert.deepEqual(notesOf(deviceSec(pg)), [T.note], '开启：下面放 note');
  });
});

test('没连 Telegram：Telegram、两个都要停用＋右边小字「先连 Telegram」；这个 App 照常；停用的按了不叫 set-channel；存的是 telegram 照勾', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [ok(ST({ tg: false }))] });
    const pg = await open(env, { pw, net });
    const rows = radios(pg);
    assert.deepEqual(disabledOf(pg), [T.telegram, T.both]);
    assert.deepEqual(rows.map(detailOf), [T.needTg, null, T.needTg]);
    // 有右边小字的列带 has-long-detail（app.css：标签不缩不换行、小字可缩可换行）：320 宽大字级时「Telegram」跟「先连 Telegram」不叠字（Step 7 截图发现）
    assert.deepEqual(rows.map((r) => r.classList.contains('has-long-detail')), [true, false, true], '有小字的列才带 has-long-detail');
    assert.deepEqual(checkedOf(pg), [], 'channel null、没 Telegram：都不勾');
    assert.deepEqual(rows.map((r) => r.getAttribute('tabindex')), ['-1', '0', '-1'], '都不勾：第一个能选的 tabindex 0');
    fire(rows[0], 'click');
    fire(rows[2], 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status'], '停用的不叫 set-channel');
  });
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [ok(ST({ tg: false, channel: 'telegram' }))] });
    const pg = await open(env, { pw, net });
    assert.deepEqual(checkedOf(pg), [T.telegram], '解除连接后存的 telegram 照勾');
    assert.deepEqual(disabledOf(pg), [T.telegram, T.both]);
    assert.equal(detailOf(radios(pg)[0]), T.needTg);
    assert.deepEqual(radios(pg).map((r) => r.getAttribute('tabindex')), ['0', '-1', '-1'], '勾的那个 tabindex 0（停用也是）');
  });
});

test('noDevice：选了这个 App／两个都要、subs 0 → 「发到哪里」下面小字 noDevice；选 Telegram 没有', async (t) => {
  for (const [channel, want] of [['app', [TX.noDevice]], ['both', [TX.noDevice]], ['telegram', []]]) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin({ permission: 'default', hasSub: false });
      const net = fakeNet({ status: [ok(ST({ channel, subs: 0 }))] });
      const pg = await open(env, { pw, net });
      assert.deepEqual(notesOf(groupSec(pg)), want, channel);
    });
  }
});

// ---------------- 选项 → set-channel ----------------
test('选一项 → set-channel { topic: card_remind, channel }；送出时马上打勾、三个都停用（同时只做一件），再按别的不叫；成功后照新的勾、noDevice 跟着变', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const gate = deferred();
    const net = fakeNet({ status: [ok(ST({ channel: 'telegram' }))], 'set-channel': [() => gate.promise] });
    const pg = await open(env, { pw, net });
    const rows = radios(pg);
    fire(rows[OPTS.app], 'click');
    assert.deepEqual(checkedOf(pg), [T.app], '马上打勾');
    assert.deepEqual(disabledOf(pg), LABELS(), '存的时候三个都停用');
    await settle();
    fire(rows[OPTS.both], 'click');
    await settle();
    assert.equal(net.of('set-channel').length, 1, '在存的时候再按不叫');
    assert.deepEqual(net.of('set-channel')[0].body, { topic: 'card_remind', channel: 'app', action: 'set-channel' });
    assert.equal(net.of('set-channel')[0].token, 'Bearer tok-A');
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.deepEqual(checkedOf(pg), [T.app]);
    assert.deepEqual(disabledOf(pg), []);
    assert.deepEqual(notesOf(groupSec(pg)), [TX.noDevice], 'subs 0 选了 App：出现 noDevice');
    assert.deepEqual(msgs(pg), [null, null]);
    // 按已经勾的那个：不叫
    fire(rows[OPTS.app], 'click');
    await settle();
    assert.equal(net.of('set-channel').length, 1);
    assert.deepEqual(net.keys(), ['status', 'set-channel'], '选完不重新读 status');
    assert.deepEqual(net.unexpected, []);
  });
});

test('选项存失败（503、连不上、400）→ 打勾回原样；「发到哪里」下面状态字 saveFail＋读屏念；下一个动作开始时清掉', async (t) => {
  for (const bad of [{ status: 503, body: { error: 'x' } }, 'net', { status: 400, body: { error: 'x' } }]) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin({ permission: 'default', hasSub: false });
      const net = fakeNet({ status: [ok(ST({ channel: null, tg: true }))], 'set-channel': [bad, ok({ ok: true })] });
      const pg = await open(env, { pw, net });
      assert.deepEqual(checkedOf(pg), [T.telegram], 'channel null、有 Telegram：勾 Telegram');
      fire(radios(pg)[OPTS.both], 'click');
      await settle();
      assert.deepEqual(checkedOf(pg), [T.telegram], `${JSON.stringify(bad)}：回原样`);
      assert.deepEqual(disabledOf(pg), []);
      assert.deepEqual(msgs(pg), [T.saveFail, null]);
      assert.deepEqual(announced(), [T.saveFail]);
      fire(radios(pg)[OPTS.app], 'click');
      assert.deepEqual(msgs(pg), [null, null], '下一个动作开始就清掉');
      await settle();
      assert.deepEqual(checkedOf(pg), [T.app]);
      assert.deepEqual(msgs(pg), [null, null]);
    });
  }
});

test('选项：401 → 换新登录一次再叫（新 token）→ 成功；换了还是 401 → 状态字 relogin；换了账号 → switched（都不叫 push-sub 第三次）', async (t) => {
  const fresh = ok({ access_token: 'tok-A2', refresh_token: 'ref-A2', expires_in: 3600, user: { id: 'u-A', email: 'me@x.com' } });
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [ok(ST())], 'set-channel': [{ status: 401, body: { error: 'x' } }, ok({ ok: true })], refresh: [fresh] });
    const pg = await open(env, { pw, net });
    fire(radios(pg)[OPTS.app], 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'set-channel', 'refresh', 'set-channel']);
    assert.deepEqual(net.of('set-channel').map((c) => c.token), ['Bearer tok-A', 'Bearer tok-A2']);
    assert.deepEqual(checkedOf(pg), [T.app]);
    assert.deepEqual(msgs(pg), [null, null]);
  });
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [ok(ST())], 'set-channel': [{ status: 401, body: { error: 'x' } }], refresh: [fresh] });
    const pg = await open(env, { pw, net });
    fire(radios(pg)[OPTS.app], 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'set-channel', 'refresh', 'set-channel']);
    assert.deepEqual(checkedOf(pg), [T.telegram], '回原样');
    assert.deepEqual(msgs(pg), [T.relogin, null]);
    assert.deepEqual(announced(), [T.relogin]);
  });
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const store = fakeStore();
    const net = fakeNet({ status: [ok(ST())] });
    const pg = await open(env, { pw, net, store });
    store.meta.set('session', { ...store.meta.get('session'), user_id: 'u-B' }); // 别的分页换了账号
    fire(radios(pg)[OPTS.app], 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status'], '换了账号：不送');
    assert.deepEqual(checkedOf(pg), [T.telegram]);
    assert.deepEqual(msgs(pg), [T.switched, null]);
  });
});

test('方向键（radio 惯例）：上下左右在能选的项目间移动并选取、跳过停用的、头尾相接；都不能动就不叫', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [ok(ST({ channel: 'telegram' }))], 'set-channel': [ok({ ok: true })] });
    const pg = await open(env, { pw, net });
    const rows = radios(pg);
    const ev = fire(rows[0], 'keydown', { key: 'ArrowUp' });
    assert.equal(ev.defaultPrevented, true);
    assert.equal(env.doc.activeElement, rows[2], '头尾相接：Telegram 往上到两个都要');
    await settle();
    assert.deepEqual(net.of('set-channel').map((c) => c.body.channel), ['both']);
    fire(rows[2], 'keydown', { key: 'ArrowRight' });
    assert.equal(env.doc.activeElement, rows[0]);
    await settle();
    assert.deepEqual(net.of('set-channel').map((c) => c.body.channel), ['both', 'telegram']);
  });
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [ok(ST({ channel: 'app', tg: false }))] });
    const pg = await open(env, { pw, net });
    const rows = radios(pg);
    rows[1].focus();
    for (const key of ['ArrowDown', 'ArrowUp']) {
      const ev = fire(rows[1], 'keydown', { key });
      assert.equal(ev.defaultPrevented, true);
      assert.equal(env.doc.activeElement, rows[1], `${key}：另外两个都停用，留在原地`);
    }
    await settle();
    assert.deepEqual(net.keys(), ['status']);
  });
});

// ---------------- 开启 ----------------
test('开启：派发点按后不等，马上检查 requestPermission 已叫 1 次（手势规则）；按钮停用写「正在开启…」、选项都停用；成功 → 重新读 status → 已开（服务器改的 both 照勾）；ready 只叫过开页那一次', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ask: 'granted' });
    const net = fakeNet({
      status: [ok(ST({ channel: null, tg: true })), ok(ST({ channel: 'both', device: 'mine', subs: 1 }))],
      subscribe: [ok({ ok: true, channel: 'both' })],
    }, pw.log);
    const pg = await open(env, { pw, net });
    assert.deepEqual(deviceLines(pg), [T.enable]);
    const btn = act(pg, 'enable');
    fire(btn, 'click');
    assert.equal(count(pw.log, 'requestPermission'), 1, '点按里同步就问了权限');
    assert.equal(labelOf(act(pg, 'enable')), T.enabling);
    assert.equal(act(pg, 'enable').getAttribute('aria-disabled'), 'true');
    assert.deepEqual(disabledOf(pg), LABELS(), '开启中：选项也停用');
    fire(radios(pg)[OPTS.app], 'click');
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.equal(count(pw.log, 'requestPermission'), 1, '开启中再按不再问');
    assert.equal(net.of('set-channel').length, 0, '开启中按选项不叫');
    assert.deepEqual(net.keys(), ['status', 'subscribe', 'status']);
    assert.deepEqual(net.of('subscribe')[0].body, { endpoint: EP, keys: { p256dh: P256, auth: AUTH }, action: 'subscribe' });
    assert.deepEqual(net.of('status')[1].body, { endpoint: EP, action: 'status' }, '重新读 status 带新的订阅网址');
    assert.equal(count(pw.log, 'ready'), 1, 'regPromise 只用开页那一个');
    assert.deepEqual(deviceLines(pg), [T.on, T.off]);
    assert.deepEqual(checkedOf(pg), [T.both]);
    assert.deepEqual(disabledOf(pg), []);
    assert.deepEqual(msgs(pg), [null, null]);
    assert.deepEqual(net.unexpected, []);
  });
});

test('开启被拒：系统对话框选「不允许」（权限变 denied）→ 显示 denied 那句、没有按钮；没回答就关掉（还是 default）→ 回到开启按钮、不显示 denied', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ask: 'denied' });
    const net = fakeNet({ status: [ok(ST())] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.deepEqual(deviceLines(pg), [T.denied]);
    assert.deepEqual(acts(pg), []);
    assert.deepEqual(msgs(pg), [null, null]);
    assert.deepEqual(net.keys(), ['status'], '没订阅、不叫服务器');
  });
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ask: 'default' });
    const net = fakeNet({ status: [ok(ST())] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.deepEqual(deviceLines(pg), [T.enable]);
    assert.equal(act(pg, 'enable').getAttribute('aria-disabled'), null, '按钮恢复');
    assert.deepEqual(msgs(pg), [null, null]);
  });
});

test("开启失败：服务器存不进（503）→ 「这台手机」下面状态字 saveFail＋读屏念、回到开启按钮；金钥是空的（pushEnable 回 unsupported）→ 不问权限、状态字 noKey（用户 12-14 22:51，取代主控裁定 1）", async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ask: 'granted' });
    const net = fakeNet({ status: [ok(ST())], subscribe: [{ status: 503, body: { error: 'x' } }] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.deepEqual(deviceLines(pg), [T.enable]);
    assert.equal(labelOf(act(pg, 'enable')), T.enable);
    assert.equal(act(pg, 'enable').getAttribute('aria-disabled'), null);
    assert.deepEqual(msgs(pg), [null, T.saveFail]);
    assert.deepEqual(announced(), [T.saveFail]);
    assert.deepEqual(net.keys(), ['status', 'subscribe']);
  });
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [ok(ST())] });
    const pg = await open(env, { pw, net, publicKey: '' });
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.equal(count(pw.log, 'requestPermission'), 0);
    assert.deepEqual(deviceLines(pg), [T.enable]);
    assert.deepEqual(msgs(pg), [null, TX.noKey]);
    assert.ok(!deviceLines(pg).includes(T.unsupported), '不说「要 iOS 16.4」');
  });
});

// ---------------- 测试通知 ----------------
const TEST_CASES = [
  // [说明, test 的回应, 状态字, 有没有重新读 status]
  ['200', ok({ ok: true }), 'testSent', false],
  ['429＋error', { status: 429, body: { error: '测试太多次了，一小时后再试。' } }, 'limited', false],
  ['429 没有 error（网关）', { status: 429, body: { message: 'x' } }, 'testFail', false],
  ['429 不是 JSON', { status: 429, body: null }, 'testFail', false],
  ['404＋none', { status: 404, body: { code: 'none' } }, 'testGone', true], // Task 10：重读成功后 testGone（用户 12-14 22:51）
  ['404 没有 code（网关）', { status: 404, body: { message: 'x' } }, 'testFail', false],
  ['410 没有 code', { status: 410, body: {} }, 'testFail', false],
  ['502＋push', { status: 502, body: { code: 'push' } }, 'testFail', false],
  ['503', { status: 503, body: { error: 'x' } }, 'testFail', false],
  ['连不上（0）', 'net', 'testFail', false],
];
for (const [what, reply, msgKey, reload] of TEST_CASES) {
  test(`测试通知：${what} → ${reload ? '重新读 status（成功）后' : ''}${msgKey ? `${reload ? '「这台手机」' : '按钮'}下面状态字 ${msgKey}` : ''}${reload ? '' : '，不重新读 status'}`, async (t) => {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin();
      const net = fakeNet({ status: [ok(ON_APP), ok(ST({ channel: 'both', device: 'none', subs: 0 }))], test: [reply] });
      const pg = await open(env, { pw, net });
      fire(act(pg, 'test'), 'click');
      await settle();
      assert.deepEqual(net.of('test')[0].body, { endpoint: EP, action: 'test' });
      assert.deepEqual(net.keys(), reload ? ['status', 'test', 'status'] : ['status', 'test']);
      assert.deepEqual(msgs(pg), reload ? [null, TX[msgKey]] : [TX[msgKey], null]);
      assert.deepEqual(announced(), msgKey ? [TX[msgKey]] : []);
      if (reload) assert.deepEqual(deviceLines(pg), [T.enable], '服务器说这台不是你的：回到开启');
      else assert.deepEqual(deviceLines(pg), [T.on, T.off]);
      assert.equal(count(pw.log, 'unsubscribe'), 0, '只有 410＋gone 才取消本机订阅');
    });
  });
}

test('测试通知：送出时测试、关掉、选项都停用（同时只做一件），再按不叫；回来恢复；下一个动作开始时清掉状态字（一次一句）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON_APP)], test: [() => gate.promise, ok({ ok: true })], 'set-channel': [{ status: 503, body: {} }] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'test'), 'click');
    assert.equal(act(pg, 'test').getAttribute('aria-disabled'), 'true');
    assert.equal(act(pg, 'off').getAttribute('aria-disabled'), 'true');
    assert.deepEqual(disabledOf(pg), LABELS());
    fire(act(pg, 'test'), 'click');
    fire(act(pg, 'off'), 'click');
    fire(radios(pg)[OPTS.telegram], 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'test']);
    assert.equal(count(pw.log, 'unsubscribe'), 0);
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.equal(act(pg, 'test').getAttribute('aria-disabled'), null);
    assert.deepEqual(disabledOf(pg), []);
    assert.deepEqual(msgs(pg), [T.testSent, null]);
    // 下一个动作（选项存失败）：测试那句清掉，换成选项那句
    fire(radios(pg)[OPTS.telegram], 'click');
    assert.deepEqual(msgs(pg), [null, null]);
    await settle();
    assert.deepEqual(msgs(pg), [T.saveFail, null], '新的盖旧的：一次只一句');
  });
});

test('测试通知：时限 25 秒（假计时器拨到 24.999 秒还在等，到 25 秒中断 → testFail；fetch 收到的 signal 已中断）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const net = fakeNet({ status: [ok(ON_APP)], test: ['abort'] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'test'), 'click');
    await settle();
    assert.equal(net.of('test').length, 1);
    t.mock.timers.tick(24_999);
    await settle();
    assert.deepEqual(msgs(pg), [null, null], '24.999 秒还在等');
    assert.equal(act(pg, 'test').getAttribute('aria-disabled'), 'true');
    t.mock.timers.tick(1);
    await settle();
    assert.equal(net.of('test')[0].init.signal.aborted, true);
    assert.deepEqual(msgs(pg), [T.testFail, null]);
  });
});

test('测试通知：410＋gone → 先取消本机订阅（只叫 1 次，在重新读 status 之前），再读 status（成功后状态字 testGone）；取消丢错、1 秒不回也照样往下', async (t) => {
  const variants = [
    ['取消成功', undefined, false],
    ['取消丢错', () => Promise.reject(new Error('测试：取消失败')), false],
    ['取消一直不回', () => new Promise(() => {}), true],
  ];
  for (const [what, unsubscribe, needTick] of variants) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin({ unsubscribe });
      const net = fakeNet({ status: [ok(ON_APP), ok(ST({ channel: 'both', device: 'none', subs: 0 }))], test: [{ status: 410, body: { code: 'gone' } }] }, pw.log);
      const pg = await open(env, { pw, net });
      fire(act(pg, 'test'), 'click');
      await settle();
      if (needTick) {
        assert.deepEqual(net.keys(), ['status', 'test'], `${what}：1 秒到之前还没重新读`);
        t.mock.timers.tick(1000);
        await settle();
      }
      assert.equal(count(pw.log, 'unsubscribe'), 1, what);
      assert.deepEqual(net.keys(), ['status', 'test', 'status'], what);
      const at = pw.log.indexOf('unsubscribe');
      assert.ok(at > pw.log.indexOf('fetch:test') && at < pw.log.lastIndexOf('fetch:status'), `${what}：取消在 test 之后、重新读 status 之前`);
      assert.deepEqual(msgs(pg), [null, TX.testGone], what);
      assert.deepEqual(deviceLines(pg), [T.enable], what);
    });
  }
});

test('测试通知：登录过期（401、换新还是 401）→ 状态字 relogin', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const fresh = ok({ access_token: 'tok-A2', refresh_token: 'ref-A2', expires_in: 3600, user: { id: 'u-A', email: 'me@x.com' } });
    const net = fakeNet({ status: [ok(ON_APP)], test: [{ status: 401, body: { error: 'x' } }], refresh: [fresh] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'test'), 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'test', 'refresh', 'test']);
    assert.deepEqual(msgs(pg), [T.relogin, null]);
  });
});

// ---------------- 关掉 ----------------
test('关掉：按钮停用写「正在关闭…」、测试与选项也停用（按了不叫）；pushDisable（服务器、本机都取消）→ 重新读 status → 回到开启；偏好不动（不叫 set-channel）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON), ok(ST({ channel: 'both', device: 'none', subs: 0 }))], unsubscribe: [() => gate.promise] }, pw.log);
    const pg = await open(env, { pw, net });
    fire(act(pg, 'off'), 'click');
    await settle();
    assert.equal(labelOf(act(pg, 'off')), T.disabling);
    assert.equal(act(pg, 'off').getAttribute('aria-disabled'), 'true');
    assert.equal(act(pg, 'test').getAttribute('aria-disabled'), 'true');
    assert.deepEqual(disabledOf(pg), LABELS());
    fire(act(pg, 'test'), 'click');
    fire(act(pg, 'off'), 'click');
    fire(radios(pg)[OPTS.app], 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'unsubscribe'], '关掉中再按都不叫');
    assert.deepEqual(net.of('unsubscribe')[0].body, { endpoint: EP, action: 'unsubscribe' });
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.equal(count(pw.log, 'unsubscribe'), 1, '本机也取消');
    assert.deepEqual(net.keys(), ['status', 'unsubscribe', 'status']);
    assert.deepEqual(deviceLines(pg), [T.enable]);
    assert.deepEqual(checkedOf(pg), [T.both], '偏好不动（Q8）');
    assert.deepEqual(msgs(pg), [null, null]);
  });
});

test('关掉失败（本机取消丢错，pushDisable 回 error）→ 状态字 saveFail，照样重新读 status（主控裁定 2）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ unsubscribe: () => Promise.reject(new Error('测试：取消失败')) });
    const net = fakeNet({ status: [ok(ON)], unsubscribe: [ok({ ok: true })] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'off'), 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'unsubscribe', 'status']);
    assert.deepEqual(msgs(pg), [null, T.saveFail]);
    assert.deepEqual(announced(), [T.saveFail]);
    assert.equal(labelOf(act(pg, 'off')), T.off, '按钮恢复');
    assert.equal(act(pg, 'off').getAttribute('aria-disabled'), null);
  });
});

// ---------------- 环境：Telegram、Safari 分页、旧手机 ----------------
test('Telegram 小程序里：「这个 App」那项叫「主屏幕的记账 App」；这台手机那区只有 needHome 那句、没有按钮；不碰 serviceWorker、status 不带网址；三个选项照常能选', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const net = fakeNet({ status: [ok(ST({ channel: 'app' }))], 'set-channel': [ok({ ok: true })] });
    const pg = await open(env, { pw, net, telegram: true });
    assert.deepEqual(radios(pg).map(labelOf), [T.telegram, T.appInTg, T.both]);
    assert.deepEqual(deviceLines(pg), [T.needHome]);
    assert.deepEqual(acts(pg), []);
    assert.deepEqual(notesOf(deviceSec(pg)), []);
    assert.deepEqual(pw.log, [], '没有叫 ready、getRegistration');
    assert.deepEqual(net.of('status')[0].body, { action: 'status' });
    assert.deepEqual(disabledOf(pg), []);
    fire(radios(pg)[OPTS.both], 'click');
    await settle();
    assert.deepEqual(net.of('set-channel').map((c) => c.body.channel), ['both']);
  });
});

test('Safari 分页（不是主屏幕模式）→ 只有 needHome 那句；缺 PushManager（旧手机）→ 只有 unsupported 那句；权限被关掉 → 只有 denied 那句；都没有按钮', async (t) => {
  const cases = [
    ['Safari 分页', { standalone: false }, TX.needHome],
    ['缺 PushManager', { pm: false }, TX.unsupported],
    ['缺 Notification', { notif: false }, TX.unsupported],
    ['权限 denied', { permission: 'denied' }, TX.denied],
  ];
  for (const [what, o, line] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin(o);
      const net = fakeNet({ status: [ok(ON)] });
      const pg = await open(env, { pw, net });
      assert.deepEqual(deviceLines(pg), [line], what);
      assert.deepEqual(acts(pg), [], what);
      assert.deepEqual(notesOf(deviceSec(pg)), [], what);
    });
  }
});

test('读不到 status：503、连不上、离线（不送）→ 「暂时连不上」；登录失效 → relogin；换了账号 → switched；三个选项都停用、没有按钮（主控裁定 3）', async (t) => {
  const cases = [
    ['503', { net: { status: [{ status: 503, body: { error: 'x' } }] } }, TX.loadFail, ['status']],
    ['连不上', { net: { status: ['net'] } }, TX.loadFail, ['status']],
    ['格式不对', { net: { status: [ok({ channel: 'x', tg: true, device: 'none', subs: 0 })] } }, TX.loadFail, ['status']],
    ['离线', { net: { status: [ok(ON)] }, pw: { onLine: false } }, TX.loadFail, []],
    ['登录失效', { net: { status: [ok(ON)] }, store: { invalid: true } }, TX.relogin, []],
    ['换了账号', { net: { status: [ok(ON)] }, store: { userId: 'u-B' } }, TX.switched, []],
  ];
  for (const [what, o, line, keys] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin(o.pw);
      const net = fakeNet(o.net);
      const pg = await open(env, { pw, net, store: fakeStore(o.store) });
      assert.deepEqual(deviceLines(pg), [line], what);
      assert.deepEqual(disabledOf(pg), LABELS(), what);
      assert.deepEqual(checkedOf(pg), [], what);
      assert.deepEqual(acts(pg), [], what);
      assert.deepEqual(net.keys(), keys, what);
    });
  }
});

test('登录锁被别的分页占住：拿 session 最多等 3 秒（不带 waitMs 会一直等）——2.999 秒还在「正在读取…」，3 秒放弃 → 「暂时连不上」；没拿到锁就不叫服务器', async (t) => {
  await withEnv(t, {}, async (env) => {
    const warns = [];
    t.mock.method(console, 'warn', (m) => { warns.push(String(m)); });
    let release;
    const held = new Promise((r) => { release = r; });
    let granted;
    const got = new Promise((r) => { granted = r; });
    const holder = navigator.locks.request('jizhang-auth', () => { granted(); return held; });
    await got;
    try {
      const pw = pushWin();
      const net = fakeNet({ status: [ok(ON)] });
      const pg = await open(env, { pw, net });
      assert.deepEqual(deviceLines(pg), [T.loading], '锁被占住：在等');
      t.mock.timers.tick(2999);
      await settle();
      assert.deepEqual(deviceLines(pg), [T.loading], '2.999 秒还在等锁');
      t.mock.timers.tick(1);
      await settle();
      assert.deepEqual(deviceLines(pg), [TX.loadFail], '等满 3 秒放弃');
      assert.deepEqual(disabledOf(pg), LABELS());
      assert.deepEqual(net.keys(), [], '没拿到锁就不叫 push-sub');
      assert.ok(warns.some((w) => w.includes('拿锁失败')), warns.join('／'));
    } finally {
      release();
      await holder;
    }
  });
});

// ---------------- 返回键与焦点（照 tests/tg-no-back.test.js） ----------------
for (const tg of [null, '6.0']) {
  test(`${tg ? 'Telegram 6.0（返回键不能用）' : '主屏幕 App'}：有 .nav-back「设置」、在第一格、焦点在返回键、标题不加 tabindex；按返回键关掉这一层`, async (t) => {
    await withEnv(t, { tg }, async (env) => {
      const pw = pushWin();
      const net = fakeNet({ status: [ok(ON)] });
      const pg = await open(env, { pw, net, telegram: !!tg });
      const bar = one(pg, '.nav-page-bar');
      assert.equal(bar.children.length, 3);
      const back = one(pg, '.nav-back');
      assert.equal(bar.children[0], back, '返回键在第一格');
      assert.equal(back.tagName, 'BUTTON');
      assert.equal(back.textContent, T.back);
      assert.equal(env.doc.activeElement, back, '焦点在返回键');
      assert.equal(bar.children[1].hasAttribute('tabindex'), false, '标题不加 tabindex');
      if (tg) assert.equal(env.tg.shown(), null, '6.0：tg-chrome 不碰 Telegram 的返回键');
      fire(back, 'click');
      assert.equal(depth(), 0, '按返回键关掉');
    });
  });
}

test('Telegram 6.1（返回键能用）：没有 .nav-back、顶栏还是三格、标题在中间；焦点在标题（tabindex -1）；按 Telegram「返回」关掉这一层', async (t) => {
  await withEnv(t, { tg: '6.1' }, async (env) => {
    const pw = pushWin();
    const net = fakeNet({ status: [ok(ON)] });
    const pg = await open(env, { pw, net, telegram: true });
    assert.equal(depth(), 1);
    assert.equal(pg.querySelectorAll('.nav-back').length, 0, '页里没有 App 的返回键');
    const bar = one(pg, '.nav-page-bar');
    assert.equal(bar.children.length, 3, '还是三格');
    const [lead, title, tail] = bar.children;
    assert.equal(lead.tagName, 'SPAN');
    assert.equal(lead.getAttribute('aria-hidden'), 'true');
    assert.equal(lead.children.length, 0, '左上那格留空');
    assert.equal(title.tagName, 'H2');
    assert.equal(title.textContent, T.title);
    assert.equal(pg.getAttribute('aria-labelledby'), title.getAttribute('id'));
    assert.equal(tail.getAttribute('aria-hidden'), 'true');
    assert.equal(env.doc.activeElement, title, '焦点在标题');
    assert.equal(title.getAttribute('tabindex'), '-1');
    assert.equal(env.tg.shown(), true, 'Telegram 的返回键显示');
    env.tg.back();
    assert.equal(depth(), 0, '按 Telegram「返回」关掉');
  });
});

test('关页之后才回来的 status 不再画、不念（页面已经拿掉）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [() => gate.promise] });
    const pg = await open(env, { pw, net });
    popLayer();
    assert.equal(depth(), 0);
    gate.resolve({ status: 200, json: async () => ON });
    await settle();
    assert.deepEqual(deviceLines(pg), [T.loading], '关页后不再重画');
    assert.deepEqual(announced(), []);
  });
});

// ---------------- 原始码 ----------------
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
test('remind-page.js（Task 14 改，修正 1 再改）：晚到的结果只在关页专用的小函数 toastClosed 里叫 toast.js 的 showToastLater（一次；等浮层、等撤销那种提示条收起都交给它）；不直接叫 showToast、不自己叫 whenIdle（页开着不叫，另由行为测试锁）；结果照旧用 announce', () => {
  const src = stripJs(read('../js/ui/remind-page.js'));
  assert.ok(src.length > 0);
  assert.equal(src.split('showToastLater(').length - 1, 1, 'showToastLater( 只出现一次');
  assert.ok(!/\bshowToast\(/.test(src), '不直接叫 showToast（会马上取代别处的「撤销」提示条）');
  assert.ok(!src.includes('whenIdle('), '不自己叫 whenIdle（排队交给 showToastLater）');
  const at = src.indexOf('function toastClosed(');
  assert.ok(at >= 0, '有关页专用的 toastClosed');
  const end = src.indexOf('\n}\n', at);
  assert.ok(end > at, '找得到 toastClosed 的结尾（最外层函数）');
  const body = src.slice(at, end);
  assert.ok(body.includes('showToastLater('), 'showToastLater 在 toastClosed 里');
  assert.ok(/import \{[^}]*\bshowToastLater\b[^}]*\} from '\.\/toast\.js';/.test(src), 'import showToastLater（toast.js）');
  assert.ok(/import \{[^}]*\bannounce\b[^}]*\} from '\.\/announce\.js';/.test(src), 'import announce');
});

// ---------------- 设置页「提醒」区 ----------------
const sections = (root) => root.children.filter((c) => c instanceof FakeNode && c.tagName === 'SECTION');
const secHeader = (sec) => { const hd = sec.querySelector('.settings-header'); return hd ? hd.textContent : ''; };
const TG_ENV = { platform: 'ios', version: '9.1', webApp: {} };
async function mountWith(env, { session = S, owner = false, telegram = null, txs = [] } = {}) {
  const root = env.dom.mk('div');
  const meRoot = env.dom.mk('div');
  env.doc.body.append(root, meRoot);
  const view = mountSettings(root, fakeStore({ owner, txs }), { session, sync: null, telegram, meRoot, pockets: { mine: async () => ({ ok: true }) } });
  await settle();
  return Object.assign(root, { view });
}

test('设置页：一般人（没有自动记账区）、Telegram 里也一样——「提醒」区排在自动记账后、分类前，看得到；只有一列「卡包到期提醒 ›」（按钮、有箭头、没有小字）', async (t) => {
  for (const telegram of [null, TG_ENV]) {
    await withEnv(t, {}, async (env) => {
      const root = await mountWith(env, { owner: false, telegram });
      const secs = sections(root);
      assert.deepEqual(secs.map(secHeader), ['', '自动记账', TX.section, '分类', '数据', '关于']);
      assert.equal(secs[1].hidden, true, '一般人：自动记账区藏起来');
      const remind = secs[2];
      assert.equal(remind.hidden, false, '提醒区看得到');
      const rows = remind.querySelectorAll('.inset-row');
      assert.equal(rows.length, 1);
      assert.equal(rows[0].tagName, 'BUTTON');
      assert.equal(one(rows[0], '.inset-row-label').textContent, TX.row);
      assert.equal(rows[0].querySelectorAll('.inset-row-chevron').length, 1, '推入子页面的列有 ›');
      assert.equal(rows[0].querySelectorAll('.inset-row-detail').length, 0);
      assert.equal(remind.querySelectorAll('.settings-footer').length, 0);
    });
  }
});

test('设置页：没登录（没 session）→ 没有「提醒」区', async (t) => {
  await withEnv(t, {}, async (env) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const root = await mountWith(env, { session: null });
    assert.equal(warn.mock.callCount(), 0);
    const heads = sections(root).map(secHeader);
    assert.ok(!heads.includes(TX.section), heads.join('、'));
    assert.ok(!root.querySelectorAll('.inset-row-label').map((l) => l.textContent).includes(TX.row));
  });
});

test('设置页：按「卡包到期提醒」→ 推入卡包到期提醒页（标题、返回「设置」），用设置页的 fetch 问 status（这里不是主屏幕模式：不带网址、显示 needHome）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const calls = [];
    env.fetchSpy.mock.mockImplementation(async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      if (String(url) === URL_PS) return { status: 200, json: async () => ST() };
      throw new Error(`测试没准备这个网址：${url}`);
    });
    const root = await mountWith(env, { owner: false });
    const remind = sections(root).find((s) => secHeader(s) === TX.section);
    assert.ok(remind, '设置页有「提醒」区');
    fire(one(remind, '.inset-row'), 'click');
    assert.equal(depth(), 1, '推入一层');
    await settle();
    const pg = env.top();
    assert.equal(one(pg, '.nav-page-title').textContent, TX.title);
    assert.equal(one(pg, '.nav-back').textContent, TX.back);
    assert.deepEqual(calls, [{ url: URL_PS, body: { action: 'status' } }]);
    assert.deepEqual(deviceLines(pg), [TX.needHome]);
  });
});

// ================ 付款通知（v5.1 设计 §9）：同一页两用 ================
const AUTO = (o) => ({ ...ST(o), topic: 'auto' }); // 新的 push-sub 才会写明这是付款通知的
const PAY = { ...TX, row: '付款通知', title: '付款通知', noDevice: '还没有手机开通知，App 收不到付款通知。', picked: '付款通知改好了。', offBoth: '关掉的话，卡包到期提醒在这台手机也会一起停。' };

test('付款通知的字：照卡包那页，只换掉五句「卡包」的说法', () => {
  assert.deepEqual({ ...need('PAY_TEXT') }, PAY);
  assert.equal(Object.isFrozen(mod.PAY_TEXT), true);
});

test('remindView：没选过、没连 Telegram、有手机开了通知 → pick（别让他以为已经会推了）；没开手机、有 Telegram → 照旧没有', () => {
  assert.equal(view({ status: ST({ tg: false, subs: 1 }) }).note, 'pick');
  assert.equal(view({ status: ST({ tg: false, subs: 0 }) }).note, null);
  assert.equal(view({ status: ST({ tg: true, subs: 1 }) }).note, null);
  assert.equal(view({ status: ST({ tg: false, subs: 1, channel: 'app' }) }).note, null);
});

test('卡包那页：在「付款通知」开了手机、卡包还没选 → 写一句；选了就不见', async (t) => {
  await withEnv(t, {}, async (env) => {
    const net = fakeNet({ status: [ok(ST({ tg: false, device: 'mine', subs: 1 }))], 'set-channel': [ok({ ok: true })] });
    const pg = await open(env, { pw: pushWin(), net });
    assert.deepEqual([checkedOf(pg), notesOf(groupSec(pg))], [[], [TX.pick]]);
    fire(radios(pg)[OPTS.app], 'click');
    await settle();
    assert.deepEqual([checkedOf(pg), notesOf(groupSec(pg))], [[TX.app], []]);
  });
});

test('付款通知那页：标题、小字换说法；读、选、开启、测试都写明 topic auto', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ask: 'granted' });
    const net = fakeNet({
      status: [ok(AUTO({ channel: 'both', subs: 0 })), ok(AUTO({ channel: 'both', device: 'mine', subs: 1 }))],
      'set-channel': [ok({ ok: true })],
      subscribe: [ok({ ok: true, channel: 'both' })],
      test: [ok({ app: 'ok', tg: 'ok' })],
    });
    const pg = await open(env, { pw, net, topic: 'auto' });
    assert.deepEqual([one(pg, '.nav-page-title').textContent, one(pg, '.nav-back').textContent, checkedOf(pg), notesOf(groupSec(pg))], [PAY.title, PAY.back, [PAY.both], [PAY.noDevice]]);
    fire(radios(pg)[OPTS.app], 'click');
    await settle();
    fire(act(pg, 'enable'), 'click');
    await settle();
    fire(act(pg, 'test'), 'click');
    await settle();
    assert.deepEqual(net.calls.map((c) => c.body), [
      { action: 'status', topic: 'auto' },
      { action: 'set-channel', topic: 'auto', channel: 'app' },
      { action: 'subscribe', topic: 'auto', endpoint: EP, keys: { p256dh: P256, auth: AUTH } },
      { action: 'status', topic: 'auto', endpoint: EP },
      { action: 'test', topic: 'auto', endpoint: EP, telegram: true },
    ]);
    assert.equal(msgOf(groupSec(pg)), PAY.testBoth);
    assert.deepEqual(net.unexpected, []);
  });
});

test('关掉这台手机＝两种通知一起停（同一个订阅）：付款通知那页说一声；卡包那页只有收得到付款通知的人才说；没开的时候都不说', async (t) => {
  const mine = { channel: 'app', device: 'mine', subs: 1 };
  for (const [o, st, want] of [
    [{ topic: 'auto' }, AUTO(mine), [PAY.offBoth, TX.onNote, TX.note]], [{ hasPay: true }, ST(mine), [TX.offBoth, TX.onNote, TX.note]], [{}, ST(mine), [TX.onNote, TX.note]],
    [{ topic: 'auto' }, AUTO({ channel: 'app' }), [TX.note]], [{ hasPay: true }, ST({ channel: 'app' }), [TX.note]],
  ]) {
    await withEnv(t, {}, async (env) => {
      const pg = await open(env, { pw: pushWin(), net: fakeNet({ status: [ok(st)] }), ...o });
      assert.deepEqual(notesOf(deviceSec(pg)), want, JSON.stringify(o));
    });
  }
});

test('从设置打开卡包到期提醒：有「付款通知」那一列的人才看得到「付款通知也会一起停」', async (t) => {
  for (const [o, want] of [[{ owner: true }, true], [{ txs: [{ id: 't1', kind: 'expense', via: 'tng' }] }, true], [{}, false]]) {
    await withEnv(t, {}, async (env) => {
      env.fetchSpy.mock.mockImplementation(async (url) => (String(url) === URL_PS ? { status: 200, json: async () => ST({ channel: 'app', device: 'mine', subs: 1 }) } : { status: 503, json: async () => ({}) }));
      const phone = pushWin().win;
      const keep = Object.keys(phone).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
      for (const k of Object.keys(phone)) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: phone[k] });
      try {
        const root = await mountWith(env, o);
        fire(sections(root).find((s) => secHeader(s) === TX.section).querySelectorAll('.inset-row')[0], 'click');
        await settle();
        const notes = notesOf(deviceSec(env.top()));
        assert.deepEqual([notes.includes(TX.onNote), notes.includes(TX.offBoth)], [true, want], JSON.stringify(o));
      } finally {
        for (const [k, d] of keep) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
      }
    });
  }
});

test('付款通知那页：关了页才存好 → 提示条写「付款通知改好了。」', async (t) => {
  await withEnv(t, {}, async (env) => {
    const net = fakeNet({ status: [ok(AUTO({ channel: 'telegram' }))], 'set-channel': [ok({ ok: true })] });
    const pg = await open(env, { pw: pushWin({ permission: 'default', hasSub: false }), net, topic: 'auto' });
    fire(radios(pg)[OPTS.app], 'click');
    popLayer();
    await settle();
    expectToast(t, env, PAY.picked, OK_MS, '付款通知');
  });
});

test('付款通知那页：服务器还是旧的（回的是卡包的选择、没写 topic）→ 当连不上：不勾、都停用、不能开启；卡包那页照旧', async (t) => {
  for (const [topic, want] of [['auto', { checked: [], off: 3, enable: false }], [undefined, { checked: [TX.both], off: 0, enable: true }]]) {
    await withEnv(t, {}, async (env) => {
      const net = fakeNet({ status: [ok(ST({ channel: 'both', subs: 1 }))] });
      const pg = await open(env, { pw: pushWin({ permission: 'default', hasSub: false }), net, ...(topic ? { topic } : {}) });
      assert.deepEqual(checkedOf(pg), want.checked);
      assert.equal(radios(pg).filter((r) => r.getAttribute('aria-disabled') === 'true').length, want.off);
      assert.equal(pg.querySelectorAll('.inset-row').some((r) => r.textContent.includes(TX.enable)), want.enable);
      assert.equal(pg.textContent.includes(TX.loadFail), topic === 'auto');
    });
  }
});

test('在一页选了、还没存好就关、马上开另一页 → 存好了照样说一声（新开的那页不会画出这个）；重开同一页才不说', async (t) => {
  for (const [first, second, want] of [[undefined, 'auto', TX.picked], ['auto', undefined, PAY.picked], ['auto', 'auto', null]]) {
    await withEnv(t, {}, async (env) => {
      let go;
      const saved = new Promise((resolve) => { go = resolve; });
      const st = (topic) => ok(topic ? AUTO({ channel: 'telegram' }) : ST({ channel: 'telegram' }));
      const net = fakeNet({ status: [st(first), st(second)], 'set-channel': [() => saved] });
      const pw = pushWin({ permission: 'default', hasSub: false });
      const pg = await open(env, { pw, net, topic: first ?? 'card_remind' });
      fire(radios(pg)[OPTS.app], 'click');
      await settle();
      popLayer();
      await open(env, { pw, net, topic: second ?? 'card_remind' });
      go({ status: 200, json: async () => ({ ok: true }) });
      await settle();
      popLayer();
      await settle();
      if (want) expectToast(t, env, want, OK_MS, `${first} → ${second}`);
      else assert.deepEqual(toastTexts(env), []);
    });
  }
});

test('设置页「付款通知 ›」：站主、或已经有自动记的账才有，排在卡包到期提醒下面；按了开付款通知那页', async (t) => {
  const VIA = [{ id: 't1', kind: 'expense', via: 'tng' }];
  const names = (root) => sections(root).find((s) => secHeader(s) === TX.section).querySelectorAll('.inset-row-label').map((l) => l.textContent);
  for (const [o, want] of [[{ owner: true }, [TX.row, PAY.row]], [{ txs: VIA }, [TX.row, PAY.row]], [{ txs: [{ id: 't2', kind: 'expense' }] }, [TX.row]], [{}, [TX.row]]]) {
    await withEnv(t, {}, async (env) => assert.deepEqual(names(await mountWith(env, o)), want, JSON.stringify(o)));
  }
  await withEnv(t, {}, async (env) => {
    const calls = [];
    env.fetchSpy.mock.mockImplementation(async (url, init) => {
      if (String(url) !== URL_PS) return { status: 503, json: async () => ({}) };
      calls.push(JSON.parse(init.body));
      return { status: 200, json: async () => AUTO({ channel: 'both' }) };
    });
    const txs = [];
    const root = await mountWith(env, { txs });
    txs.push(...VIA); // 第一笔自动记的账刚同步到：下次进设置就有
    await root.view.enter();
    assert.deepEqual(names(root), [TX.row, PAY.row]);
    const group = sections(root).find((s) => secHeader(s) === TX.section).querySelector('.inset-group');
    const append = group.append;
    let moved = 0;
    group.append = (...a) => { moved += 1; append.apply(group, a); };
    await root.view.enter();
    assert.equal(moved, 0, '已经在了就别重放：焦点会掉');
    assert.deepEqual(names(root), [TX.row, PAY.row], '再进一次不会多一列');
    fire(sections(root).find((s) => secHeader(s) === TX.section).querySelectorAll('.inset-row')[1], 'click');
    await settle();
    assert.equal(one(env.top(), '.nav-page-title').textContent, PAY.title);
    assert.deepEqual(calls, [{ action: 'status', topic: 'auto' }]);
    popLayer();
    txs.length = 0; // 自动记的账都删了
    await root.view.enter();
    assert.deepEqual(names(root), [TX.row]);
  });
});

// ================ 审核修正（Task 7 审核，主控 12-14 裁定 1–5） ================
const footOf = (sec) => one(sec, '.remind-foot');
const footTexts = (sec) => footOf(sec).children.map((p) => `${p.classList.contains('remind-msg') ? '［状态］' : ''}${p.textContent}`);
const stripCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
// 最外层的区块（规则、@media…）：{ head, body }；@media 里面的规则不会出现在这里
function topRules(css) {
  const src = stripCss(css);
  const out = [];
  let depth = 0;
  let headStart = 0;
  let bodyStart = 0;
  let head = '';
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (c === '{') {
      if (depth === 0) { head = src.slice(headStart, i).trim(); bodyStart = i + 1; }
      depth += 1;
    } else if (c === '}') {
      depth -= 1;
      if (depth === 0) { out.push({ head, body: src.slice(bodyStart, i) }); headStart = i + 1; }
    } else if (c === ';' && depth === 0) headStart = i + 1;
  }
  return out;
}
const declsOf = (body) => Object.fromEntries(body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
  const k = d.indexOf(':');
  return [d.slice(0, k).trim(), d.slice(k + 1).trim()];
}));
const topRule = (css, sel) => {
  const r = topRules(css).filter((x) => x.head === sel);
  assert.equal(r.length, 1, `${sel}：最外层要刚好一条（现在 ${r.length} 条）`);
  return declsOf(r[0].body);
};
const otherUser = (store) => store.meta.set('session', { ...store.meta.get('session'), user_id: 'u-B', access_token: 'tok-B' });

test('审核修正 1：状态字排在那一区说明小字的前面、紧贴那组列（foot 的第一个子元素）——「发到哪里」配 noDevice、测试按钮下面、「这台手机」配两句说明都一样', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [ok(ST({ channel: 'app' }))], 'set-channel': [{ status: 503, body: {} }] });
    const pg = await open(env, { pw, net });
    fire(radios(pg)[OPTS.telegram], 'click');
    await settle();
    assert.deepEqual(footTexts(groupSec(pg)), [`［状态］${T.saveFail}`, T.noDevice]);
  });
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const net = fakeNet({ status: [ok(ON_APP)], test: [ok({ ok: true })] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'test'), 'click');
    await settle();
    assert.deepEqual([msgs(pg), footTexts(deviceSec(pg))], [[T.testSent, null], [T.onNote, T.note]]);
    assert.deepEqual(groupSec(pg).children.map((e) => e.querySelectorAll('.remind-msg').length), [0, 0, 0, 0, 1], '结果排在测试按钮下面');
  });
});

test('审核修正 1：状态字出来时捲到看得到（scrollIntoView，block nearest；只在 say 之后那次、捲的是画面上那一句）；开页不捲', async (t) => {
  await withEnv(t, {}, async (env) => {
    const calls = [];
    // 假 DOM 本来没有 scrollIntoView（其他测试＝没有这个方法的环境，程式要先判断有没有）；这条测试临时装上，finally 拿掉
    FakeNode.prototype.scrollIntoView = function scrollIntoView(o) { calls.push({ el: this, o }); };
    try {
      const pw = pushWin();
      const net = fakeNet({ status: [ok(ON_APP)], test: [ok({ ok: true })] });
      const pg = await open(env, { pw, net });
      assert.equal(calls.length, 0, '开页不捲');
      fire(act(pg, 'test'), 'click');
      await settle();
      assert.equal(calls.length, 1, '状态字出来捲一次');
      assert.deepEqual(calls[0].o, { block: 'nearest' });
      assert.equal(calls[0].el, one(groupSec(pg), '.remind-msg'), '捲的是画面上那一句');
      assert.equal(calls[0].el.textContent, T.testSent);
    } finally {
      delete FakeNode.prototype.scrollIntoView;
    }
  });
});

test('审核修正 1：CSS——状态字用主要文字色（.remind-body .remind-msg，最外层、不在 @media 里）', () => {
  const css = read('../css/app.css');
  assert.equal(topRule(css, '.remind-body .remind-msg').color, 'var(--label)');
  for (const r of topRules(css).filter((x) => x.head.startsWith('@'))) assert.doesNotMatch(r.body, /\.remind-body/, `${r.head} 里不准有 .remind-body`);
});

test('审核修正 2：焦点在「发一则测试通知」→ 按下、做完都还在（同一颗，没重建）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON_APP)], test: [() => gate.promise] });
    const pg = await open(env, { pw, net });
    const old = act(pg, 'test');
    old.focus();
    fire(old, 'click');
    const now = act(pg, 'test');
    assert.equal(now, old);
    assert.equal(env.doc.activeElement, now);
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.equal(env.doc.activeElement, act(pg, 'test'), '做完还在测试按钮');
  });
});

test('审核修正 2：焦点在「关掉这台手机的通知」→ 做完（回到开启）焦点在「开启这台手机的通知」', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const net = fakeNet({ status: [ok(ON), ok(ST({ channel: 'both', device: 'none', subs: 0 }))], unsubscribe: [ok({ ok: true })] });
    const pg = await open(env, { pw, net });
    act(pg, 'off').focus();
    fire(act(pg, 'off'), 'click');
    await settle();
    assert.deepEqual(deviceLines(pg), [T.enable]);
    assert.equal(env.doc.activeElement, act(pg, 'enable'));
  });
});

test('审核修正 2：焦点在「开启」、系统对话框选「不允许」→ 焦点在 denied 那列（tabindex -1：读屏从这句念起）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ask: 'denied' });
    const net = fakeNet({ status: [ok(ST())] });
    const pg = await open(env, { pw, net });
    act(pg, 'enable').focus();
    fire(act(pg, 'enable'), 'click');
    await settle();
    const row = one(deviceSec(pg), '.inset-group').children[0];
    assert.equal(labelOf(row), T.denied);
    assert.equal(env.doc.activeElement, row);
    assert.equal(row.getAttribute('tabindex'), '-1');
  });
});

test('审核修正 2：焦点在选项上时，「这台手机」那区重建不抢焦点', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON)], 'set-channel': [() => gate.promise] });
    const pg = await open(env, { pw, net });
    const row = radios(pg)[OPTS.app];
    const before = act(pg, 'off');
    row.focus();
    fire(row, 'click');
    assert.notEqual(act(pg, 'off'), before, '忙碌：这台手机那区重建了');
    assert.equal(env.doc.activeElement, row, '焦点留在选项');
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.equal(env.doc.activeElement, row);
  });
});

test('审核修正 3：开启时别的分页换了账号（session 不是开页的人）→ 不把订阅送给服务器（不会订给别人）、状态字 saveFail', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ask: 'granted' });
    const net = fakeNet({ status: [ok(ST())], subscribe: [ok({ ok: true, channel: 'app' })] });
    const store = fakeStore();
    const pg = await open(env, { pw, net, store });
    otherUser(store);
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.equal(net.of('subscribe').length, 0, '不送给服务器');
    assert.deepEqual(msgs(pg), [null, T.saveFail]);
    assert.deepEqual(deviceLines(pg), [T.enable]);
  });
});

test('审核修正 3：关掉时换了账号 → 不叫服务器 unsubscribe、只取消本机；照样重新读 status（→「账号已更换」那句）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const net = fakeNet({ status: [ok(ON)], unsubscribe: [ok({ ok: true })] });
    const store = fakeStore();
    const pg = await open(env, { pw, net, store });
    otherUser(store);
    fire(act(pg, 'off'), 'click');
    await settle();
    assert.equal(net.of('unsubscribe').length, 0, '不叫服务器');
    assert.equal(count(pw.log, 'unsubscribe'), 1, '本机取消了');
    assert.deepEqual(msgs(pg), [null, null], '关掉本身成功，不显示 saveFail');
    assert.deepEqual(deviceLines(pg), [T.switched]);
  });
});

test('审核修正 4：CSS——有「先连 Telegram」的列（.remind-body 底下的 has-long-detail）可换行；小字不在字中间断开、「先连」也不拆、落到第二行时靠右；不动共用规则、不在 @media 里', () => {
  const css = read('../css/app.css');
  assert.equal(topRule(css, '.remind-body .inset-row.has-long-detail')['flex-wrap'], 'wrap');
  const d = topRule(css, '.remind-body .inset-row.has-long-detail > .inset-row-detail');
  assert.equal(d['overflow-wrap'], 'normal', '盖掉共用的 anywhere：Telegram 不在字中间断开');
  assert.equal(d['word-break'], 'keep-all', '「先连」两个字也不拆开');
  assert.equal(d['margin-inline-start'], 'auto', '落到第二行时靠右');
  const shared = topRule(css, '.inset-row.has-long-detail > .inset-row-detail');
  assert.equal(shared['overflow-wrap'], 'anywhere', '共用规则不动');
  for (const r of topRules(css).filter((x) => x.head.startsWith('@'))) assert.doesNotMatch(r.body, /\.remind-body/, `${r.head} 里不准有 .remind-body`);
});

test('审核修正 4（截图追加）：有小字的列里，打勾格不参与换行——贴右、上下置中；列右边留出「间距＋打勾宽」，小字右缘照样离打勾 12（375 宽 28px：空的打勾格被单独挤到第二行，列底多一块空白）', () => {
  const css = read('../css/app.css');
  const px = (v) => {
    const m = /^(\d+(?:\.\d+)?)px$/.exec(v || '');
    assert.ok(m, `${v} 要是 px`);
    return Number(m[1]);
  };
  // 数值从共用规则算，不写死：.inset-row 的右 padding、gap，.appearance-check 的宽和右边距（−3：图示右边空 3，看得见的边才离卡边 16；绝对定位要自己扣）
  const row = topRule(css, '.inset-row');
  assert.equal(row.position, 'relative', '共用列本来就是定位容器，打勾格才能贴着列定位');
  const padR = row.padding.split(/\s+/)[1];
  assert.equal(topRule(css, '.appearance-check')['margin-right'], '-3px');
  const right = px(padR) - 3;
  const room = right + px(row.gap) + px(topRule(css, '.appearance-check').width);
  assert.equal(topRule(css, '.remind-body .inset-row.has-long-detail')['padding-right'], `${room}px`, '列右边留出 原 padding＋间距＋打勾宽');
  const ck = topRule(css, '.remind-body .inset-row.has-long-detail > .appearance-check');
  assert.equal(ck.position, 'absolute', '打勾格不在 flex 列里，不会被单独挤到第二行');
  assert.equal(ck.right, `${right}px`, '跟没有小字的列同一个位置');
  assert.equal(ck.top, '0');
  assert.equal(ck.bottom, '0');
  assert.equal(ck.margin, 'auto 0', '上下置中（两行时在两行中间）');
});

test('审核修正 5：页面开着时从 iPhone 设定回来（visibilitychange → visible）就重读 status；变成看不到、忙的时候不读；关页后拿掉监听', async (t) => {
  await withEnv(t, {}, async (env) => {
    // 假 DOM 的 document 监听本来是空函数：这条测试临时换成会记下来的（只在这个 env 里）
    const docOn = [];
    env.doc.addEventListener = (type, fn) => { docOn.push({ type, fn }); };
    env.doc.removeEventListener = (type, fn) => {
      const i = docOn.findIndex((l) => l.type === type && l.fn === fn);
      if (i >= 0) docOn.splice(i, 1);
    };
    env.doc.visibilityState = 'visible';
    const visOn = () => docOn.filter((x) => x.type === 'visibilitychange');
    const vis = (state) => {
      env.doc.visibilityState = state;
      for (const l of visOn()) l.fn({ type: 'visibilitychange' });
    };
    const pw = pushWin({ permission: 'default', hasSub: false });
    const gate = deferred();
    const net = fakeNet({ status: [ok(ST()), ok(ST({ channel: 'app' }))], 'set-channel': [() => gate.promise] });
    const pg = await open(env, { pw, net });
    assert.equal(visOn().length, 1, '开页时挂上');
    vis('hidden');
    await settle();
    assert.deepEqual(net.keys(), ['status'], '变成看不到：不读');
    vis('visible');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status'], '回来：重读');
    assert.deepEqual(checkedOf(pg), [T.app], '画新的结果');
    fire(radios(pg)[OPTS.both], 'click');
    vis('visible');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status', 'set-channel'], '忙的时候不读');
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    popLayer();
    assert.equal(visOn().length, 0, '关页拿掉监听');
    vis('visible');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status', 'set-channel'], '关页后不再读');
  });
});

// ---------------- Task 10：用户 12-14 22:51 答复（改字、noKey、testGone） ----------------
test('Task 10：讲 iPhone 设置页的三句写「设置」（onNote、denied、testSent 逐字）；REMIND_TEXT 每一句、remind-page.js（含注释）都不再写「设定」', () => {
  const RT = need('REMIND_TEXT');
  assert.equal(RT.onNote, '手机关机、或在 iPhone 设置里关掉通知，就收不到。');
  assert.equal(RT.denied, '通知被关掉了，到 iPhone 设置 › 记账 打开');
  assert.equal(RT.testSent, '测试通知发出去了。几秒内没收到，看看 iPhone 设置里通知有没有开。');
  for (const [k, v] of Object.entries(RT)) assert.ok(!v.includes('设定'), `REMIND_TEXT.${k} 不写「设定」：${v}`);
  assert.ok(!read('../js/ui/remind-page.js').includes('设定'), 'remind-page.js（含注释）不再写「设定」；指设定值请换个说法');
});

test('Task 10：开启时金钥还没设好（pushEnable 回 unsupported）→ 「这台手机」下面状态字 noKey＋读屏念 noKey（不是 saveFail）、不叫服务器、回到开启按钮；服务器存不进（error）照旧 saveFail＋读屏念', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [ok(ST())] });
    const pg = await open(env, { pw, net, publicKey: '' });
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.deepEqual(msgs(pg), [null, TX.noKey]);
    assert.deepEqual(announced(), [TX.noKey]);
    assert.deepEqual(deviceLines(pg), [T.enable]);
    assert.deepEqual(net.keys(), ['status'], '金钥没设好：不叫服务器');
  });
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ask: 'granted' });
    const net = fakeNet({ status: [ok(ST())], subscribe: [{ status: 503, body: { error: 'x' } }] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.deepEqual(msgs(pg), [null, TX.saveFail]);
    assert.deepEqual(announced(), [TX.saveFail]);
  });
});

const GONE_CASES = [['404＋none', { status: 404, body: { code: 'none' } }], ['410＋gone', { status: 410, body: { code: 'gone' } }]];

test('Task 10：测试回 404＋none／410＋gone → 重新读 status 读到之后才出 testGone（读的时候还没有、还没念）；只念一次；410 照旧先取消本机订阅', async (t) => {
  for (const [what, reply] of GONE_CASES) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin();
      const gate = deferred();
      const net = fakeNet({ status: [ok(ON_APP), () => gate.promise], test: [reply] }, pw.log);
      const pg = await open(env, { pw, net });
      fire(act(pg, 'test'), 'click');
      await settle();
      assert.deepEqual(net.keys(), ['status', 'test', 'status'], `${what}：在重读`);
      assert.deepEqual(msgs(pg), [null, null], `${what}：重读还没回来，还没有状态字`);
      assert.deepEqual(announced(), [], `${what}：还没念`);
      gate.resolve({ status: 200, json: async () => ST({ channel: 'both', device: 'none', subs: 0 }) });
      await settle();
      assert.deepEqual(msgs(pg), [null, TX.testGone], what);
      assert.deepEqual(announced(), [TX.testGone], `${what}：念一次`);
      assert.deepEqual(deviceLines(pg), [T.enable], `${what}：回到开启`);
      assert.equal(count(pw.log, 'unsubscribe'), reply.status === 410 ? 1 : 0, `${what}：只有 410 取消本机订阅`);
    });
  }
});

test('Task 10（主控裁定）：测试回 404＋none／410＋gone，重新读 status 没读到（503 → loadFail、登录过期 → relogin、换了账号 → switched）→ 「这台手机」那区照页面的失败字，不显示也不念 testGone', async (t) => {
  const fresh = ok({ access_token: 'tok-A2', refresh_token: 'ref-A2', expires_in: 3600, user: { id: 'u-A', email: 'me@x.com' } });
  for (const [what, reply] of GONE_CASES) {
    for (const fail of ['loadFail', 'relogin', 'switched']) {
      await withEnv(t, {}, async (env) => {
        const k = `${what}｜${fail}`;
        const pw = pushWin();
        const store = fakeStore();
        const routes = { status: [ok(ON_APP), { status: 503, body: {} }], test: [reply] };
        if (fail === 'relogin') Object.assign(routes, { status: [ok(ON_APP), { status: 401, body: { error: 'x' } }], refresh: [fresh] });
        // 换了账号：测试的回应回来之前，别的分页换成另一个人（重读时 remindCall 核对账号 → switched）
        if (fail === 'switched') routes.test = [async () => { otherUser(store); return { status: reply.status, json: async () => reply.body }; }];
        const net = fakeNet(routes);
        const pg = await open(env, { pw, net, store });
        fire(act(pg, 'test'), 'click');
        await settle();
        assert.equal(net.of('test').length, 1, k);
        assert.deepEqual(deviceLines(pg), [TX[fail]], `${k}：这台手机那区写失败字`);
        assert.deepEqual(msgs(pg), [null, null], `${k}：没有 testGone 状态字`);
        assert.deepEqual(announced(), [], `${k}：不念 testGone`);
        assert.equal(count(pw.log, 'unsubscribe'), reply.status === 410 ? 1 : 0, k);
        assert.deepEqual(net.unexpected, [], k);
      });
    }
  }
});

// ================ Task 9 整条审核修正（主控 12-15 裁定第 1、2、3 项） ================
// 页面的 visibilitychange：假 DOM 的 document 监听本来是空函数，换成会记下来的（照「审核修正 5」那条）；要在开页之前叫
function visHook(env) {
  const docOn = [];
  env.doc.addEventListener = (type, fn) => { docOn.push({ type, fn }); };
  env.doc.removeEventListener = (type, fn) => {
    const i = docOn.findIndex((l) => l.type === type && l.fn === fn);
    if (i >= 0) docOn.splice(i, 1);
  };
  env.doc.visibilityState = 'visible';
  return (state) => {
    env.doc.visibilityState = state;
    for (const l of docOn.filter((x) => x.type === 'visibilitychange')) l.fn({ type: 'visibilitychange' });
  };
}
const setInvalid = (store) => store.meta.set('session', { ...store.meta.get('session'), invalid: true });

test('Task 9 修正 1：Telegram 小程序里读不到 status（503／连不上 → loadFail、登录失效 → relogin、换了账号 → switched）→「发到哪里」下面一行状态字（remind-msg：主要文字色那种）＋读屏先念「正在读取…」再念那句；「这台手机」那区照旧只有 needHome', async (t) => {
  const cases = [
    ['503', { status: [{ status: 503, body: { error: 'x' } }] }, {}, 'loadFail'],
    ['连不上', { status: ['net'] }, {}, 'loadFail'],
    ['登录失效', { status: [ok(ON)] }, { invalid: true }, 'relogin'],
    ['换了账号', { status: [ok(ON)] }, { userId: 'u-B' }, 'switched'],
  ];
  for (const [what, routes, store, key] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin();
      const net = fakeNet(routes);
      const pg = await open(env, { pw, net, store: fakeStore(store), telegram: true });
      assert.deepEqual(deviceLines(pg), [TX.needHome], what);
      assert.deepEqual(notesOf(deviceSec(pg)), [], what);
      assert.deepEqual(msgs(pg), [TX[key], null], `${what}：「发到哪里」下面那句`);
      assert.deepEqual(footTexts(groupSec(pg)), [`［状态］${TX[key]}`], `${what}：只有这一句、是状态字那种`);
      assert.deepEqual(announced(), [TX.loading, TX[key]], `${what}：读取中念一次、读不到念一次`);
      assert.deepEqual(disabledOf(pg), [T.telegram, T.appInTg, T.both], `${what}：三个都停用`);
      assert.deepEqual(net.unexpected, [], what);
    });
  }
});

test('Task 9 修正 1：读取中（status 还没回）——Telegram 小程序、Safari 分页、缺 PushManager、权限被关掉 →「发到哪里」下面「正在读取…」＋念一次（之后重画不再念）；读到了那句拿掉、不再念', async (t) => {
  const cases = [
    ['Telegram 小程序', {}, true, TX.needHome],
    ['Safari 分页', { standalone: false }, false, TX.needHome],
    ['缺 PushManager', { pm: false }, false, TX.unsupported],
    ['权限 denied（主屏幕 App：注册好了会再重画一次）', { permission: 'denied' }, false, TX.denied],
  ];
  for (const [what, o, telegram, line] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin(o);
      const gate = deferred();
      const net = fakeNet({ status: [() => gate.promise] });
      const pg = await open(env, { pw, net, telegram });
      assert.deepEqual(deviceLines(pg), [line], what);
      assert.deepEqual(msgs(pg), [TX.loading, null], `${what}：「发到哪里」下面「正在读取…」`);
      assert.deepEqual(announced(), [TX.loading], `${what}：念一次`);
      gate.resolve({ status: 200, json: async () => ST({ channel: 'telegram' }) });
      await settle();
      assert.deepEqual(msgs(pg), [null, null], `${what}：读到了，那句拿掉`);
      assert.deepEqual(checkedOf(pg), [T.telegram], what);
      assert.deepEqual(announced(), [], `${what}：不再念`);
    });
  }
});

test('Task 9 修正 1：Safari 分页读不到（503）→「发到哪里」下面「暂时连不上」＋念；回前景重读成功 → 那句拿掉、换成读到的勾', async (t) => {
  await withEnv(t, {}, async (env) => {
    const vis = visHook(env);
    const pw = pushWin({ standalone: false });
    const net = fakeNet({ status: [{ status: 503, body: {} }, ok(ST({ channel: 'app' }))] });
    const pg = await open(env, { pw, net });
    assert.deepEqual(deviceLines(pg), [TX.needHome]);
    assert.deepEqual(msgs(pg), [TX.loadFail, null]);
    assert.deepEqual(announced(), [TX.loading, TX.loadFail]);
    vis('visible');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status']);
    assert.deepEqual(msgs(pg), [null, null], '读到了：那句拿掉');
    assert.deepEqual(checkedOf(pg), [T.app]);
    assert.deepEqual(announced(), []);
  });
});

test('Task 9 修正 1（对照组）：主屏幕 App 读取中、读不到 → 照旧只在「这台手机」那区写那句；「发到哪里」下面没有、也不念（不要两处都写）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false });
    const net = fakeNet({ status: [() => new Promise(() => {})] });
    const pg = await open(env, { pw, net });
    assert.deepEqual(deviceLines(pg), [TX.loading], '读取中');
    assert.deepEqual(msgs(pg), [null, null], '读取中');
    assert.deepEqual(footTexts(groupSec(pg)), [], '读取中');
    assert.deepEqual(announced(), [], '读取中');
  });
  const cases = [
    ['503', { status: [{ status: 503, body: {} }] }, {}, 'loadFail'],
    ['登录失效', { status: [ok(ON)] }, { invalid: true }, 'relogin'],
    ['换了账号', { status: [ok(ON)] }, { userId: 'u-B' }, 'switched'],
  ];
  for (const [what, routes, store, key] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin();
      const net = fakeNet(routes);
      const pg = await open(env, { pw, net, store: fakeStore(store) });
      assert.deepEqual(deviceLines(pg), [TX[key]], what);
      assert.deepEqual(msgs(pg), [null, null], what);
      assert.deepEqual(footTexts(groupSec(pg)), [], what);
      assert.deepEqual(announced(), [], what);
    });
  }
});

test('Task 9 修正 2：回前景安静重读——重读进行中画面不动（不显示「正在读取…」、勾照旧、选项与按钮不停用、这台手机那区不重建、不念）；读成功才换成新状态', async (t) => {
  await withEnv(t, {}, async (env) => {
    const vis = visHook(env);
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON), () => gate.promise] });
    const pg = await open(env, { pw, net });
    const btn = act(pg, 'test');
    vis('visible');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status'], '回前景：重读');
    assert.deepEqual(deviceLines(pg), [T.on, T.off], '不显示「正在读取…」');
    assert.equal(act(pg, 'test'), btn, '这台手机那区没重建');
    assert.deepEqual(checkedOf(pg), [T.both], '勾照旧（不会三个都不勾）');
    assert.deepEqual(disabledOf(pg), [], '选项不停用');
    assert.equal(act(pg, 'test').getAttribute('aria-disabled'), null, '按钮不停用');
    assert.equal(act(pg, 'off').getAttribute('aria-disabled'), null, '按钮不停用');
    assert.deepEqual(msgs(pg), [null, null]);
    assert.deepEqual(announced(), []);
    gate.resolve({ status: 200, json: async () => ST({ channel: 'app', device: 'none', subs: 0 }) });
    await settle();
    assert.deepEqual(checkedOf(pg), [T.app], '读成功：换成新的勾');
    assert.deepEqual(deviceLines(pg), [T.enable], '读成功：服务器说这台不是你的 → 回到开启');
    assert.deepEqual(notesOf(groupSec(pg)), [TX.noDevice]);
  });
});

test('Task 9 修正 2：回前景重读读不到（503、连不上、登录失效、换了账号）→ 原来的勾和按钮都留着，不显示读不到那句、不念；焦点在「关掉」上的照样在', async (t) => {
  const cases = [
    ['503', [{ status: 503, body: {} }], null],
    ['连不上', ['net'], null],
    ['登录失效', [], setInvalid],
    ['换了账号', [], otherUser],
  ];
  for (const [what, second, change] of cases) {
    await withEnv(t, {}, async (env) => {
      const vis = visHook(env);
      const pw = pushWin();
      const store = fakeStore();
      const net = fakeNet({ status: [ok(ON), ...second] });
      const pg = await open(env, { pw, net, store });
      if (change) change(store);
      const btn = act(pg, 'off');
      btn.focus();
      vis('visible');
      await settle();
      assert.deepEqual(deviceLines(pg), [T.on, T.off], `${what}：按钮留着`);
      assert.equal(act(pg, 'off'), btn, `${what}：这台手机那区没重建`);
      assert.deepEqual(checkedOf(pg), [T.both], `${what}：勾留着`);
      assert.deepEqual(disabledOf(pg), [], what);
      assert.deepEqual(msgs(pg), [null, null], what);
      assert.deepEqual(announced(), [], what);
      assert.equal(env.doc.activeElement, btn, `${what}：焦点还在「关掉」`);
      assert.deepEqual(net.unexpected, [], what);
    });
  }
});

test('Task 9 修正 2（Task 7 复审 M-2）：焦点在「发一则测试通知」／「关掉这台手机的通知」时回前景，安静重读后状态没变 → 按钮没重建、焦点还在同一颗（这条只测状态没变的情况；状态变了、按钮不在了不强求）', async (t) => {
  for (const name of ['test', 'off']) {
    await withEnv(t, {}, async (env) => {
      const vis = visHook(env);
      const pw = pushWin();
      const net = fakeNet({ status: [ok(ON), ok(ON)] });
      const pg = await open(env, { pw, net });
      const btn = act(pg, name);
      btn.focus();
      vis('visible');
      await settle();
      assert.deepEqual(net.keys(), ['status', 'status'], name);
      assert.equal(act(pg, name), btn, `${name}：按钮没重建`);
      assert.equal(env.doc.activeElement, btn, `${name}：焦点还在同一颗`);
    });
  }
});

test('Task 9 修正 2：重读还没回来时选了一项 → 那次重读的结果丢掉（不把刚选的勾盖回旧的）；按了「发一则测试通知」、测试还在送时重读回来 → 也丢掉（画面不在送的途中变掉）；开页的读取还没回来就回前景 → 以重读的为准，读不到就显示读不到（不会一直停在「正在读取…」）', async (t) => {
  await withEnv(t, {}, async (env) => {
    const vis = visHook(env);
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON), () => gate.promise], 'set-channel': [ok({ ok: true })] });
    const pg = await open(env, { pw, net });
    vis('visible');
    await settle();
    fire(radios(pg)[OPTS.app], 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status', 'set-channel'], '重读中照样能选');
    assert.deepEqual(checkedOf(pg), [T.app]);
    gate.resolve({ status: 200, json: async () => ON }); // 选之前的旧状态（channel both）
    await settle();
    assert.deepEqual(checkedOf(pg), [T.app], '旧的重读结果不盖掉刚选的');
  });
  await withEnv(t, {}, async (env) => {
    const vis = visHook(env);
    const pw = pushWin();
    const gate = deferred();
    const sending = deferred();
    const net = fakeNet({ status: [ok(ON_APP), () => gate.promise], test: [() => sending.promise] });
    const pg = await open(env, { pw, net });
    vis('visible');
    await settle();
    fire(act(pg, 'test'), 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status', 'test'], '重读中照样能按测试');
    gate.resolve({ status: 200, json: async () => ST({ channel: 'both', device: 'none', subs: 0 }) });
    await settle();
    assert.deepEqual(deviceLines(pg), [T.on, T.off], '测试还在送：重读的结果丢掉');
    sending.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.deepEqual(msgs(pg), [T.testSent, null]);
    assert.deepEqual(deviceLines(pg), [T.on, T.off]);
  });
  await withEnv(t, {}, async (env) => {
    const vis = visHook(env);
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [() => gate.promise, { status: 503, body: {} }] });
    const pg = await open(env, { pw, net });
    assert.deepEqual(deviceLines(pg), [T.loading], '前提：开页的读取还没回来');
    vis('visible');
    await settle();
    assert.deepEqual(deviceLines(pg), [TX.loadFail], '重读读不到：照样显示读不到（不停在正在读取）');
    gate.resolve({ status: 200, json: async () => ON });
    await settle();
    assert.deepEqual(deviceLines(pg), [TX.loadFail], '开页那次晚回来：不用（只用最新一次）');
  });
});

test('Task 9 修正 3（Task 10 Minor 1）：测试回 404＋none／410＋gone，重读却说这台还是你的（服务器前后矛盾）、本机订阅也还在 → 回到「通知已开」，不显示、不念 testGone；对照：本机订阅取消了 → 回到开启按钮 → 显示 testGone', async (t) => {
  const cases = [
    ['404＋none（不取消本机订阅）', { status: 404, body: { code: 'none' } }, undefined, false],
    ['410＋gone、取消本机订阅失败（订阅还在）', { status: 410, body: { code: 'gone' } }, () => Promise.reject(new Error('测试：取消失败')), false],
    ['410＋gone、本机订阅取消了（对照）', { status: 410, body: { code: 'gone' } }, undefined, true],
  ];
  for (const [what, reply, unsubscribe, gone] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin({ unsubscribe });
      const net = fakeNet({ status: [ok(ON_APP), ok(ON_APP)], test: [reply] });
      const pg = await open(env, { pw, net });
      fire(act(pg, 'test'), 'click');
      await settle();
      assert.deepEqual(net.keys(), ['status', 'test', 'status'], what);
      if (gone) {
        assert.deepEqual(deviceLines(pg), [T.enable], `${what}：回到开启`);
        assert.deepEqual(msgs(pg), [null, TX.testGone], what);
        assert.deepEqual(announced(), [TX.testGone], what);
      } else {
        assert.deepEqual(deviceLines(pg), [T.on, T.off], `${what}：还是已开`);
        assert.deepEqual(msgs(pg), [null, null], `${what}：没有 testGone`);
        assert.deepEqual(announced(), [], `${what}：不念`);
      }
    });
  }
});

// ================ 第二批 Task 14：关页后才做完 → 底部提示条（用户 12-15 下午答 P1） ================
// 页还开着 → 照旧只有那一区下面的状态字（或重画）＋读屏，不出提示条；页已经关了才做完 → 等浮层都关了（nav.js whenIdle）才出提示条，
// 成功 4 秒（toast.js 预设）、失败 8 秒；关着时不念（提示条自己是 role="status"）、不重读 status。
// 关着时的字：存好 picked、开好 enabled、关好 disabled（三句草稿）；其他照页上那句。
const OK_MS = 4000;
const FAIL_MS = 8000;
const toastTexts = (env) => env.doc.body.querySelectorAll('.toast-message').map((m) => m.textContent);
const hasToast = (env) => env.doc.body.classList.contains('has-toast');
// 刚好一个提示条、字对、读屏念得到（role="status"、没有浮层时不是 inert）；留 ms 毫秒：拨到 ms−1 还在、再 1 毫秒收起
function expectToast(t, env, text, ms, what) {
  assert.deepEqual(toastTexts(env), [text], `${what}：提示条的字`);
  const el = one(env.doc.body, '.toast');
  assert.equal(el.getAttribute('role'), 'status', `${what}：提示条是 role="status"`);
  assert.equal(el.inert, false, `${what}：没有浮层，提示条不是 inert`);
  t.mock.timers.tick(ms - 1);
  assert.equal(hasToast(env), true, `${what}：${ms - 1} 毫秒还在`);
  t.mock.timers.tick(1);
  assert.equal(hasToast(env), false, `${what}：${ms} 毫秒收起`);
}

test('Task 14：选了「发到哪里」、还没存好就关页 → 存好了出提示条 picked（4 秒）；存不进（503 → saveFail、登录过期 → relogin、换了账号 → switched）出那句（8 秒）；不念、关着的页不写', async (t) => {
  const cases = [
    ['存好了', ok({ ok: true }), null, 'picked', OK_MS],
    ['503', { status: 503, body: { error: 'x' } }, null, 'saveFail', FAIL_MS],
    ['登录过期', null, setInvalid, 'relogin', FAIL_MS],
    ['换了账号', null, otherUser, 'switched', FAIL_MS],
  ];
  for (const [what, reply, before, key, ms] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin({ permission: 'default', hasSub: false });
      const store = fakeStore();
      const net = fakeNet({ status: [ok(ST({ channel: 'telegram' }))], ...(reply ? { 'set-channel': [reply] } : {}) });
      const pg = await open(env, { pw, net, store });
      fire(radios(pg)[OPTS.app], 'click');
      if (before) before(store); // 还在同一个点按里（送出前）：登录失效／别的分页换了账号
      popLayer();
      assert.equal(depth(), 0, `${what}：前提：页关了`);
      assert.deepEqual(toastTexts(env), [], `${what}：还没做完，没有提示条`);
      await settle();
      assert.deepEqual(net.keys(), reply ? ['status', 'set-channel'] : ['status'], what);
      assert.deepEqual(msgs(pg), [null, null], `${what}：关着的页不写状态字`);
      assert.deepEqual(announced(), [], `${what}：不念`);
      expectToast(t, env, TX[key], ms, what);
      assert.deepEqual(net.unexpected, [], what);
    });
  }
});

test('Task 14：按「开启这台手机的通知」、还没好就关页 → 开好了出提示条 enabled（4 秒、不重读 status）；金钥没设好 noKey、服务器存不进 saveFail、权限真的被拒 denied（8 秒）；没回答系统对话框（还是 default）→ 不出', async (t) => {
  const cases = [
    ['开好了', 'granted', { subscribe: [ok({ ok: true, channel: 'both' })] }, PUB, 'enabled', OK_MS, ['status', 'subscribe']],
    ['金钥没设好', 'granted', {}, '', 'noKey', FAIL_MS, ['status']],
    ['服务器存不进', 'granted', { subscribe: [{ status: 503, body: { error: 'x' } }] }, PUB, 'saveFail', FAIL_MS, ['status', 'subscribe']],
    ['选了不允许（denied）', 'denied', {}, PUB, 'denied', FAIL_MS, ['status']],
    ['没回答（还是 default）', 'default', {}, PUB, null, 0, ['status']],
  ];
  for (const [what, ask, routes, publicKey, key, ms, keys] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin({ permission: 'default', hasSub: false, ask });
      const net = fakeNet({ status: [ok(ST())], ...routes });
      const pg = await open(env, { pw, net, publicKey });
      fire(act(pg, 'enable'), 'click');
      popLayer();
      assert.equal(depth(), 0, `${what}：前提：页关了`);
      await settle();
      assert.deepEqual(net.keys(), keys, `${what}：关着时不重读 status`);
      assert.deepEqual(announced(), [], `${what}：不念`);
      if (key) expectToast(t, env, TX[key], ms, what);
      else {
        assert.equal(pw.win.Notification.permission, 'default', `${what}：前提：权限还是 default`);
        assert.deepEqual(toastTexts(env), [], `${what}：不出提示条`);
      }
      assert.deepEqual(net.unexpected, [], what);
    });
  }
});

test('Task 14：按「发一则测试通知」、还没回来就关页 → 送出了 testSent（4 秒）；太多次 limited、404＋none／410＋gone → testGone、503 → testFail、登录过期 → relogin（8 秒）；不重读；410 照开着时一样取消本机订阅', async (t) => {
  const cases = [
    ['200', ok({ ok: true }), null, 'testSent', OK_MS],
    ['429＋error', { status: 429, body: { error: '测试太多次了，一小时后再试。' } }, null, 'limited', FAIL_MS],
    ['404＋none', { status: 404, body: { code: 'none' } }, null, 'testGone', FAIL_MS],
    ['410＋gone', { status: 410, body: { code: 'gone' } }, null, 'testGone', FAIL_MS],
    ['503', { status: 503, body: { error: 'x' } }, null, 'testFail', FAIL_MS],
    ['登录过期', null, setInvalid, 'relogin', FAIL_MS],
  ];
  for (const [what, reply, before, key, ms] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin();
      const store = fakeStore();
      const net = fakeNet({ status: [ok(ON_APP)], ...(reply ? { test: [reply] } : {}) }, pw.log);
      const pg = await open(env, { pw, net, store });
      fire(act(pg, 'test'), 'click');
      if (before) before(store);
      popLayer();
      assert.equal(depth(), 0, `${what}：前提：页关了`);
      await settle();
      assert.deepEqual(net.keys(), reply ? ['status', 'test'] : ['status'], `${what}：关着时不重读 status`);
      const gone410 = !!reply && reply.status === 410;
      assert.equal(count(pw.log, 'unsubscribe'), gone410 ? 1 : 0, `${what}：只有 410＋gone 取消本机订阅（关着时也取消）`);
      if (gone410) assert.ok(pw.log.indexOf('unsubscribe') > pw.log.indexOf('fetch:test'), `${what}：取消在 test 回来之后`);
      assert.deepEqual(announced(), [], `${what}：不念`);
      expectToast(t, env, TX[key], ms, what);
      assert.deepEqual(net.unexpected, [], what);
    });
  }
});

test('Task 14：关着时测试回 410＋gone → 先取消本机订阅、再出提示条：取消一直不回，拨到 999 毫秒还没有，1 秒到才出 testGone', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin({ unsubscribe: () => new Promise(() => {}) });
    const net = fakeNet({ status: [ok(ON_APP)], test: [{ status: 410, body: { code: 'gone' } }] }, pw.log);
    const pg = await open(env, { pw, net });
    fire(act(pg, 'test'), 'click');
    popLayer();
    await settle();
    assert.equal(count(pw.log, 'unsubscribe'), 1, '取消了本机订阅');
    assert.deepEqual(toastTexts(env), [], '取消还没回：先不出');
    t.mock.timers.tick(999);
    await settle();
    assert.deepEqual(toastTexts(env), [], '999 毫秒还没有');
    t.mock.timers.tick(1);
    await settle();
    expectToast(t, env, TX.testGone, FAIL_MS, '1 秒到才出');
    assert.deepEqual(net.keys(), ['status', 'test'], '不重读');
  });
});

test('Task 14：按「关掉这台手机的通知」、还没好就关页 → 关好了 disabled（4 秒）；关不掉（本机取消丢错）→ saveFail（8 秒）；不重读、不念', async (t) => {
  const cases = [
    ['关好了', undefined, 'disabled', OK_MS],
    ['本机取消丢错', () => Promise.reject(new Error('测试：取消失败')), 'saveFail', FAIL_MS],
  ];
  for (const [what, unsubscribe, key, ms] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin({ unsubscribe });
      const net = fakeNet({ status: [ok(ON)], unsubscribe: [ok({ ok: true })] }, pw.log);
      const pg = await open(env, { pw, net });
      fire(act(pg, 'off'), 'click');
      popLayer();
      assert.equal(depth(), 0, `${what}：前提：页关了`);
      await settle();
      assert.deepEqual(net.keys(), ['status', 'unsubscribe'], `${what}：关着时不重读 status`);
      assert.equal(count(pw.log, 'unsubscribe'), 1, `${what}：本机照样取消`);
      assert.deepEqual(announced(), [], `${what}：不念`);
      expectToast(t, env, TX[key], ms, what);
      assert.deepEqual(net.unexpected, [], what);
    });
  }
});

test('Task 14：页开着时服务器先回来、重读 status 还没回就关页 → 也出提示条（开好了 enabled、关好了 disabled：4 秒；测试 410＋gone → testGone：8 秒）；关掉失败那句已在页上说过 → 不再出', async (t) => {
  const NONE = ST({ channel: 'both', device: 'none', subs: 0 });
  const cases = [
    ['开好了', { permission: 'default', hasSub: false, ask: 'granted' }, ST(), { subscribe: [ok({ ok: true })] }, 'enable', 'enabled', OK_MS],
    ['关好了', {}, ON, { unsubscribe: [ok({ ok: true })] }, 'off', 'disabled', OK_MS],
    ['测试 410＋gone', {}, ON_APP, { test: [{ status: 410, body: { code: 'gone' } }] }, 'test', 'testGone', FAIL_MS],
    ['关掉失败（页上已说 saveFail）', { unsubscribe: () => Promise.reject(new Error('测试：取消失败')) }, ON, { unsubscribe: [ok({ ok: true })] }, 'off', null, 0],
  ];
  for (const [what, pwOpts, first, routes, btn, key, ms] of cases) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin(pwOpts);
      const gate = deferred();
      const net = fakeNet({ status: [ok(first), () => gate.promise], ...routes });
      const pg = await open(env, { pw, net });
      fire(act(pg, btn), 'click');
      await settle();
      assert.equal(net.of('status').length, 2, `${what}：前提：正在重读`);
      assert.deepEqual(toastTexts(env), [], `${what}：页开着：没有提示条`);
      assert.deepEqual(announced(), key ? [] : [TX.saveFail], `${what}：页开着时念的`);
      popLayer();
      assert.equal(depth(), 0, `${what}：前提：页关了`);
      gate.resolve({ status: 200, json: async () => NONE });
      await settle();
      assert.deepEqual(announced(), [], `${what}：关了不念`);
      if (key) expectToast(t, env, TX[key], ms, what);
      else assert.deepEqual(toastTexts(env), [], `${what}：已在页上说过，不出提示条`);
      assert.deepEqual(net.unexpected, [], what);
    });
  }
});

test('Task 14：页开着时做完 → 照旧只有页上的状态字（或重画），不出提示条；之后关页也不冒出来（开着时没有排队等关页）', async (t) => {
  const NONE = ST({ channel: 'both', device: 'none', subs: 0 });
  const scenes = [
    ['选项存好了', { permission: 'default', hasSub: false }, { status: [ok(ST({ channel: 'telegram' }))], 'set-channel': [ok({ ok: true })] }, (pg) => fire(radios(pg)[OPTS.app], 'click'), [null, null]],
    ['选项存不进', { permission: 'default', hasSub: false }, { status: [ok(ST({ channel: 'telegram' }))], 'set-channel': [{ status: 503, body: {} }] }, (pg) => fire(radios(pg)[OPTS.app], 'click'), [TX.saveFail, null]],
    ['开好了（重读）', { permission: 'default', hasSub: false, ask: 'granted' }, { status: [ok(ST()), ok(ON)], subscribe: [ok({ ok: true })] }, (pg) => fire(act(pg, 'enable'), 'click'), [null, null]],
    ['金钥没设好', { permission: 'default', hasSub: false }, { status: [ok(ST())] }, (pg) => fire(act(pg, 'enable'), 'click'), [null, TX.noKey], ''],
    ['测试送出了', {}, { status: [ok(ON_APP)], test: [ok({ ok: true })] }, (pg) => fire(act(pg, 'test'), 'click'), [TX.testSent, null]],
    ['测试 410＋gone（重读）', {}, { status: [ok(ON_APP), ok(NONE)], test: [{ status: 410, body: { code: 'gone' } }] }, (pg) => fire(act(pg, 'test'), 'click'), [null, TX.testGone]],
    ['关好了（重读）', {}, { status: [ok(ON), ok(NONE)], unsubscribe: [ok({ ok: true })] }, (pg) => fire(act(pg, 'off'), 'click'), [null, null]],
  ];
  for (const [what, pwOpts, routes, go, want, publicKey = PUB] of scenes) {
    await withEnv(t, {}, async (env) => {
      // 修正 1：前提——toast.js 现在没有提示条（它是模组单例；前面的测试留下一条的话，排队的会躲在它后面、这条就看不出来）
      let idle = false;
      whenToastIdle(() => { idle = true; });
      assert.equal(idle, true, `${what}：前提：没有前面测试留下的提示条`);
      const pw = pushWin(pwOpts);
      const net = fakeNet(routes);
      const pg = await open(env, { pw, net, publicKey });
      go(pg);
      await settle();
      assert.deepEqual(msgs(pg), want, `${what}：页上照旧`);
      assert.deepEqual(toastTexts(env), [], `${what}：页开着不出提示条`);
      popLayer();
      assert.equal(depth(), 0);
      await settle();
      assert.deepEqual(toastTexts(env), [], `${what}：关页后也不冒出来`);
      assert.deepEqual(net.unexpected, [], what);
    });
  }
});

test('Task 14（方案审核必须改 4）：关页 → 又开了别的浮层 → 测试才回来 → 先不出提示条（排队，不会压在浮层底下）；那一层关掉才出、字对、不是 inert', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON_APP)], test: [() => gate.promise] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'test'), 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'test']);
    popLayer();
    const extra = env.dom.mk('div');
    env.doc.body.append(extra);
    const layer = pushLayer({ element: extra });
    assert.equal(depth(), 1, '前提：关页后又开了别的一层');
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.deepEqual(toastTexts(env), [], '做完时还有浮层：先不出（排队）');
    layer.close();
    extra.remove();
    assert.equal(depth(), 0);
    expectToast(t, env, TX.testSent, OK_MS, '那一层关掉才出');
    assert.deepEqual(announced(), [], '不念');
  });
});

// ================ 第二批 Task 14 修正 1（主控裁定 I-1、I-2） ================
// I-1：晚到的结果改走 toast.js 的 showToastLater：等浮层都关 → 等现在没有提示条（不取代别处删一笔的「撤销」）→ 轮到时又有浮层就重排。
// I-2：模组层「开页序号」：排队的那句轮到时，这页之后又开过 → 成功三句（picked、enabled、disabled）丢掉，失败的照出。
const UNDO = '删掉了 午餐 RM 18.50';
// 关页之后用户在首页左滑删了一笔：一条带「撤销」的提示条（同 home.js、entry-sheet.js：预设 4 秒）
function undoToast() {
  const calls = { n: 0 };
  showToast(UNDO, { actionLabel: '撤销', onAction: () => { calls.n += 1; } });
  return calls;
}
// 现在显示中的提示条：body 有 has-toast 时是最后加进去的那个（收起后还在退场的不算）
const currentToast = (env) => (hasToast(env) ? env.doc.body.querySelectorAll('.toast').at(-1) : null);
const currentText = (env) => { const el = currentToast(env); return el ? one(el, '.toast-message').textContent : null; };
// 两向的闸：ok(v) 放行、fail(e) 丢错
const gate2 = () => {
  let okFn;
  let failFn;
  const promise = new Promise((a, b) => { okFn = a; failFn = b; });
  return { promise, ok: okFn, fail: failFn };
};

test('修正 1（I-1）：关页 → 用户在别处删了一笔（带「撤销」的提示条）→ 测试结果才回来 → 撤销那条还在、按得到；它收起（4 秒）或按了撤销之后才出结果、字对、也留 4 秒', async (t) => {
  for (const how of ['等它收起', '按撤销']) {
    await withEnv(t, {}, async (env) => {
      const pw = pushWin();
      const gate = deferred();
      const net = fakeNet({ status: [ok(ON_APP)], test: [() => gate.promise] });
      const pg = await open(env, { pw, net });
      fire(act(pg, 'test'), 'click');
      await settle();
      popLayer();
      assert.equal(depth(), 0, `${how}：前提：页关了`);
      const undo = undoToast();
      gate.resolve({ status: 200, json: async () => ({ ok: true }) });
      await settle();
      assert.equal(net.of('test').length, 1, `${how}：前提：测试送出过`);
      assert.equal(currentText(env), UNDO, `${how}：结果回来了，撤销那条还在（没被换掉）`);
      const el = currentToast(env);
      assert.equal(el.inert, false, `${how}：撤销那条不是 inert`);
      const btn = one(el, '.toast-action');
      assert.equal(btn.textContent, '撤销');
      if (how === '等它收起') {
        t.mock.timers.tick(OK_MS - 1);
        await settle();
        assert.equal(currentText(env), UNDO, `${how}：3999 毫秒还是撤销那条`);
        t.mock.timers.tick(1);
      } else {
        fire(btn, 'click');
        assert.equal(undo.n, 1, `${how}：撤销按得到`);
      }
      await settle();
      assert.equal(currentText(env), TX.testSent, `${how}：撤销那条收起之后才出结果`);
      assert.equal(undo.n, how === '按撤销' ? 1 : 0, `${how}：撤销只在按了才算`);
      t.mock.timers.tick(OK_MS - 1);
      assert.equal(currentText(env), TX.testSent, `${how}：结果留 4 秒`);
      t.mock.timers.tick(1);
      assert.equal(currentText(env), null, `${how}：4 秒收起`);
      assert.deepEqual(announced(), [], `${how}：不念`);
    });
  }
});

test('修正 1（I-1）：结果在排队（撤销那条还在）时又开了浮层 → 撤销那条收起、轮到结果时有浮层 → 不出；浮层关了才出、字对、不是 inert', async (t) => {
  await withEnv(t, {}, async (env) => {
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON_APP)], test: [() => gate.promise] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'test'), 'click');
    await settle();
    popLayer();
    undoToast();
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.equal(currentText(env), UNDO, '前提：结果在排队、撤销那条还在');
    const extra = env.dom.mk('div');
    env.doc.body.append(extra);
    const layer = pushLayer({ element: extra });
    assert.equal(depth(), 1, '前提：又开了一层');
    t.mock.timers.tick(OK_MS); // 撤销那条到期收起 → 轮到结果，但有浮层
    await settle();
    assert.equal(currentText(env), null, '轮到时有浮层：不出（从头排）');
    layer.close();
    extra.remove();
    assert.equal(depth(), 0);
    assert.equal(currentText(env), TX.testSent, '浮层关了才出');
    assert.equal(currentToast(env).inert, false, '不是 inert');
    t.mock.timers.tick(OK_MS - 1);
    assert.equal(currentText(env), TX.testSent, '留 4 秒');
    t.mock.timers.tick(1);
    assert.equal(currentText(env), null);
  });
});

// 三个会改状态的动作：[动作, pushWin 选项(g), 开页的 status, push-sub 路由(g), 按什么, 放行成功(g), 放行失败(g), 成功那句, 失败那句]
const REOPEN_CASES = [
  ['选项', () => ({ permission: 'default', hasSub: false }), ST({ channel: 'telegram' }), (g) => ({ 'set-channel': [() => g.promise] }),
    (pg) => fire(radios(pg)[OPTS.app], 'click'),
    (g) => g.ok({ status: 200, json: async () => ({ ok: true }) }), (g) => g.ok({ status: 503, json: async () => ({ error: 'x' }) }), 'picked', 'saveFail'],
  ['开启', () => ({ permission: 'default', hasSub: false, ask: 'granted' }), ST(), (g) => ({ subscribe: [() => g.promise] }),
    (pg) => fire(act(pg, 'enable'), 'click'),
    (g) => g.ok({ status: 200, json: async () => ({ ok: true }) }), (g) => g.ok({ status: 503, json: async () => ({ error: 'x' }) }), 'enabled', 'saveFail'],
  ['关掉', (g) => ({ unsubscribe: () => g.promise }), ON, () => ({ unsubscribe: [ok({ ok: true })] }),
    (pg) => fire(act(pg, 'off'), 'click'),
    (g) => g.ok(true), (g) => g.fail(new Error('测试：取消失败')), 'disabled', 'saveFail'],
];
// [说明, 关页后开的是不是同一页, 旧动作成功?, 要出的那句：'ok'｜'fail'｜null]
const REOPEN_VARIANTS = [
  ['重开同一页、旧动作成功', true, true, null],
  ['重开同一页、旧动作失败', true, false, 'fail'],
  ['没重开（开的是别的浮层）、旧动作成功（对照）', false, true, 'ok'],
];

test('修正 1（I-2）：关页 → 重开同一页 → 旧动作才做完 → 再关页：成功那句（picked／enabled／disabled）不说（新页可能已经改过）；失败那句照出；对照：开的是别的浮层 → 成功照出', async (t) => {
  for (const [what, pwOpts, first, routes, go, pass, fail, okKey, failKey] of REOPEN_CASES) {
    for (const [how, reopen, success, want] of REOPEN_VARIANTS) {
      await withEnv(t, {}, async (env) => {
        const k = `${what}｜${how}`;
        const g = gate2();
        const pw = pushWin(pwOpts(g));
        const net = fakeNet({ status: [ok(first)], ...routes(g) });
        const pg = await open(env, { pw, net });
        go(pg);
        await settle();
        popLayer();
        assert.equal(depth(), 0, `${k}：前提：页关了`);
        let closeOther;
        if (reopen) {
          await open(env, { pw, net });
          closeOther = () => popLayer();
        } else {
          const extra = env.dom.mk('div');
          env.doc.body.append(extra);
          const layer = pushLayer({ element: extra });
          closeOther = () => { layer.close(); extra.remove(); };
        }
        assert.equal(depth(), 1, `${k}：前提：又开了一层`);
        (success ? pass : fail)(g);
        await settle();
        assert.equal(currentText(env), null, `${k}：新的一层开着：先不出`);
        closeOther();
        await settle();
        assert.equal(depth(), 0, k);
        if (want) expectToast(t, env, TX[want === 'ok' ? okKey : failKey], want === 'ok' ? OK_MS : FAIL_MS, k);
        else assert.deepEqual(toastTexts(env), [], `${k}：不说旧的成功`);
        assert.deepEqual(net.unexpected, [], k);
      });
    }
  }
});

// ================ v4.9：测试通知选哪边测哪边（设计 §7） ================
const both = (app, tg) => ok({ app, tg });
// [说明, 在哪里打开, pushWin 选项, status, 送出去的, 回应, 写什么]
const SIDES = [
  ['只要 Telegram、这台没开', {}, { permission: 'default', hasSub: false }, { channel: 'telegram' }, [null, true], both(null, 'ok'), 'testTg'],
  ['没选过（照 Telegram 算）、这台已开', {}, {}, { channel: null, device: 'mine', subs: 1 }, [null, true], both(null, 'ok'), 'testTg'],
  ['只要 Telegram、没成功', {}, {}, { channel: 'telegram' }, [null, true], both(null, 'fail'), 'testFail'],
  ['两个都要、都成功', {}, {}, { channel: 'both', device: 'mine', subs: 1 }, [EP, true], both('ok', 'ok'), 'testBoth'],
  ['两个都要、手机没成功', {}, {}, { channel: 'both', device: 'mine', subs: 1 }, [EP, true], both('push', 'ok'), 'testNoApp'],
  ['两个都要、Telegram 没成功', {}, {}, { channel: 'both', device: 'mine', subs: 1 }, [EP, true], both('ok', 'fail'), 'testNoTg'],
  ['两个都要、都没成功', {}, {}, { channel: 'both', device: 'mine', subs: 1 }, [EP, true], both('push', 'fail'), 'testFail'],
  ['两个都要、服务器还是旧的（只推了手机）', {}, {}, { channel: 'both', device: 'mine', subs: 1 }, [EP, true], ok({ ok: true }), 'testNoTg'],
  ['两个都要、连不上', {}, {}, { channel: 'both', device: 'mine', subs: 1 }, [EP, true], 'net', 'testFail'],
  ['两个都要、太多次', {}, {}, { channel: 'both', device: 'mine', subs: 1 }, [EP, true], { status: 429, body: { error: 'x' } }, 'limited'],
  ['两个都要、这台没开', {}, { permission: 'default', hasSub: false }, { channel: 'both', subs: 1 }, [null, true], both(null, 'ok'), 'testNoDevice'],
  ['两个都要、这台把通知关掉了', {}, { permission: 'denied' }, { channel: 'both', subs: 1 }, [null, true], both(null, 'ok'), 'testNoDevice'],
  ['两个都要、这台没开、Telegram 没成功', {}, { permission: 'default', hasSub: false }, { channel: 'both', subs: 1 }, [null, true], both(null, 'fail'), 'testFail'],
  ['两个都要、Telegram 解除了、这台已开', {}, {}, { channel: 'both', tg: false, device: 'mine', subs: 1 }, [EP], ok({ ok: true }), 'testSent'],
  ['在 Telegram 里、只要 Telegram', { telegram: true }, {}, { channel: 'telegram', subs: 1 }, [null, true], both(null, 'ok'), 'testTg'],
  ['在 Telegram 里、两个都要、没有手机开通知', { telegram: true }, {}, { channel: 'both' }, [null, true], both(null, 'ok'), 'testHomeOff'],
  ['在 Telegram 里、两个都要、有手机开了', { telegram: true }, {}, { channel: 'both', subs: 2 }, [null, true], both(null, 'ok'), 'testHomeOn'],
  ['在 Telegram 里、两个都要、没成功', { telegram: true }, {}, { channel: 'both', subs: 2 }, [null, true], both(null, 'fail'), 'testFail'],
  ['Safari 分页、两个都要、有手机开了（不知道是不是这台）', {}, { standalone: false }, { channel: 'both', subs: 1 }, [null, true], both(null, 'ok'), 'testHomeOn'],
];
for (const [what, o, pwOpts, st, [endpoint, telegram], reply, key] of SIDES) {
  test(`选哪边测哪边：${what} → ${key}（按钮下面写、读屏念一次；页关了出提示条）`, async (t) => {
    const good = !['testFail', 'testNoApp', 'testNoTg', 'limited'].includes(key);
    for (const closed of [false, true]) {
      await withEnv(t, {}, async (env) => {
        const pw = pushWin(pwOpts);
        const net = fakeNet({ status: [ok(ST(st))], test: [reply] });
        const pg = await open(env, { pw, net, ...o });
        announced(); // 开页时念的「正在读取…」（Telegram、Safari 分页那几种）不算
        fire(act(pg, 'test'), 'click');
        if (closed) popLayer();
        await settle();
        assert.deepEqual(net.of('test').map((c) => c.body), [{ endpoint, ...(telegram ? { telegram } : {}), action: 'test' }]);
        assert.deepEqual(net.keys(), ['status', 'test'], '不重读');
        if (closed) { assert.deepEqual(announced(), []); expectToast(t, env, TX[key], good ? OK_MS : FAIL_MS, what); return; }
        assert.deepEqual([msgs(pg), announced(), toastTexts(env)], [[TX[key], null], [TX[key]], []]);
        assert.equal(act(pg, 'test').getAttribute('aria-disabled'), null);
      });
    }
  });
}

test('选哪边测哪边：没得测就不放按钮——选这个 App 又没开、选 Telegram 又没连、读取中、读不到；改选项马上跟着变', async (t) => {
  const box = (pg) => act(pg, 'test').closest('.inset-group');
  const cases = [
    [{ permission: 'default', hasSub: false }, ok(ST({ channel: 'app' }))], [{}, ok(ST({ channel: 'telegram', tg: false, device: 'mine', subs: 1 }))],
    [{}, ok(ST({ channel: null, tg: false, device: 'mine', subs: 1 }))], [{}, { status: 503, body: {} }], [{}, () => new Promise(() => {})],
  ];
  for (const [pwOpts, status] of cases) {
    await withEnv(t, {}, async (env) => {
      const net = fakeNet({ status: [status] });
      const pg = await open(env, { pw: pushWin(pwOpts), net });
      assert.equal(box(pg).hidden, true);
      fire(act(pg, 'test'), 'click');
      await settle();
      assert.deepEqual(net.keys(), ['status'], '藏着的按了也不送');
    });
  }
  await withEnv(t, {}, async (env) => {
    const gate = deferred();
    const net = fakeNet({ status: [ok(ST({ channel: 'app' }))], 'set-channel': [() => gate.promise, { status: 503, body: {} }] });
    const pg = await open(env, { pw: pushWin({ permission: 'default', hasSub: false }), net });
    assert.equal(box(pg).hidden, true);
    fire(radios(pg)[OPTS.telegram], 'click');
    assert.deepEqual([box(pg).hidden, act(pg, 'test').getAttribute('aria-disabled')], [false, 'true'], '还在存：看得到、先不能按');
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.deepEqual([box(pg).hidden, act(pg, 'test').getAttribute('aria-disabled')], [false, null]);
    fire(radios(pg)[OPTS.app], 'click');
    await settle();
    assert.deepEqual([checkedOf(pg), box(pg).hidden], [[T.telegram], false], '没存进：选项和按钮一起回原样');
  });
});

test('选哪边测哪边：两个都要时这台失效了（gone／none）→ gone 先取消本机订阅、再重读，Telegram 发出去了的那句照说；Telegram 也没成功 → 只说没发出去；Telegram 已经解除 → 重读', async (t) => {
  const NONE = ST({ channel: 'both', device: 'none', subs: 0 });
  const cases = [ // [回应, 重读读到的, 写什么, 本机取消几次, 这台手机那区]
    [both('gone', 'ok'), ok(NONE), 'testNoDevice', 1, [T.enable]], [both('none', 'ok'), ok(NONE), 'testNoDevice', 0, [T.enable]],
    [both('gone', 'fail'), ok(NONE), 'testFail', 1, [T.enable]], [both('none', 'ok'), ok(ON), 'testNoApp', 0, [T.on, T.off]],
    [both('gone', 'ok'), { status: 503, body: {} }, 'testNoApp', 1, [TX.loadFail]],
    [both('ok', 'none'), ok(ST({ channel: 'both', tg: false, device: 'mine', subs: 1 })), 'testNoTg', 0, [T.on, T.off]],
  ];
  for (const [reply, again, key, off, lines] of cases) {
    for (const closed of [false, true]) {
      await withEnv(t, {}, async (env) => {
        const k = JSON.stringify([reply.body, closed]);
        const pw = pushWin();
        const net = fakeNet({ status: [ok(ON), again], test: [reply] }, pw.log);
        const pg = await open(env, { pw, net });
        act(pg, 'test').focus();
        fire(act(pg, 'test'), 'click');
        if (closed) popLayer();
        await settle();
        assert.equal(count(pw.log, 'unsubscribe'), off, k);
        assert.deepEqual(net.keys(), closed ? ['status', 'test'] : ['status', 'test', 'status'], k);
        if (closed) { expectToast(t, env, TX[key === 'testNoApp' && reply.body.app !== 'push' ? 'testNoDevice' : key], FAIL_MS, k); return; }
        if (off) assert.ok(pw.log.indexOf('unsubscribe') < pw.log.lastIndexOf('fetch:status'), k);
        assert.deepEqual([msgs(pg), announced().at(-1), deviceLines(pg)], [[TX[key], null], TX[key], lines], k);
        assert.equal(env.doc.activeElement, radios(pg)[OPTS.both], `${k}：重读时按钮先不见：焦点放到选着的那项，不会掉到画面外`);
      });
    }
  }
});

test('选哪边测哪边：CSS——测试按钮那张卡跟上面隔 16px；结果那句折行时每行差不多长（不会剩一个「发。」自己一行）', () => {
  assert.equal(topRule(read('../css/app.css'), '.remind-test')['margin-top'], '16px');
  assert.equal(topRule(read('../css/app.css'), '.remind-body .remind-msg')['text-wrap'], 'balance');
});
