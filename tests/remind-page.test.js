// 设置页「提醒」区、「卡包到期提醒」和「付款通知」子页面（js/ui/remind-page.js；两页同一份，v5.8 起只有「这台手机」一区）。
// - remindView 是纯函数：各种组合直接比对（顺序：环境 → 权限 → 读取中／读不到 → 已开 → 注册还没好 → 开启）。
// - 子页面：假 DOM、假 win（主屏幕模式、serviceWorker、PushManager、Notification，照 tests/push-client.test.js）、
//   假 fetch（只认 push-sub 与换新登录；没准备的网址、动作记下来，结束时断言是空的）；全域 fetch 换成会丢错的假函数，绝不连网。
//   计时器用 node:test 的假计时器（只有测时限的几条会往前拨）。
// - 结果提示：子页面盖住 toast（css/app.css 的 .toast z-index 80 < .nav-page 100；toast.js 有浮层就 inert），所以页开着时写在那一区下面的
//   状态字（p.remind-msg）＋读屏朗读（announce），不叫 showToast；页已经关了才做完 → 等浮层都关了（nav.js whenIdle）才用底部提示条说结果。
// - 测试资料全是假的：订阅网址 https://web.push.apple.com/QFAKE…、假金钥字串、假 token、假 user id；VAPID 公钥测试当场产生。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { depth, popLayer, pushLayer } from '../js/ui/nav.js';
import { showToast, whenToastIdle } from '../js/ui/toast.js';
import { initAnnouncer } from '../js/ui/announce.js';
import { AUTO_NET } from '../js/auto-control.js';
import { mountSettings } from '../js/ui/settings.js';
import { OWNER_FLAG_KEY } from '../js/owner-check.js';
import { SUPABASE_URL } from '../js/config.js';
import { loadBoth } from './helpers/edge-fn.js';
import { plain } from './helpers/plain.js';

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
// 用户逐字定过的句子；relogin、switched 照抄 AUTO_NET
const TX = {
  section: '提醒',
  row: '卡包到期提醒',
  title: '卡包到期提醒',
  back: '设置',
  deviceTitle: '这台手机',
  enable: '开启这台手机的通知',
  enabling: '正在开启…',
  disabling: '正在关闭…',
  onLabel: '通知',
  on: '已开',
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
  noKey: '暂时开不了，稍后再试。',
  testSent: '测试通知发出去了。几秒内没收到，看看 iPhone 设置里通知有没有开。',
  limited: '测试太多次了，一小时后再试。',
  testFail: '测试通知没发出去，稍后再试。',
  testGone: '这台手机的通知失效了，再开一次就好。',
  loading: '正在读取…',
  relogin: '登录已过期，请先在「个人」页「同步」那一列重新登录。',
  switched: '账号已更换，请重新整理。',
  enabled: '这台手机的通知开好了。',
  disabled: '这台手机的通知关掉了。',
};
const PAY = { ...TX, row: '付款通知', title: '付款通知', offBoth: '关掉的话，卡包到期提醒在这台手机也会一起停。' };

test('两页的字逐字、冻结；付款通知那页只换三句；relogin、switched 跟 TNG 页那两句一字不差', () => {
  for (const [name, want] of [['REMIND_TEXT', TX], ['PAY_TEXT', PAY]]) {
    assert.deepEqual({ ...need(name) }, want);
    assert.equal(Object.isFrozen(need(name)), true);
  }
  assert.deepEqual([TX.relogin, TX.switched], [AUTO_NET.relogin, AUTO_NET.switched]);
});

for (const [label, ps] of await loadBoth('push-sub')) {
  test(`REMIND_TEXT.limited 跟 push-sub（${label}）的 PS_TEXT.limited 逐字相等（服务器 429 的句子与 App 显示的是同一句）`, () => {
    assert.equal(need('REMIND_TEXT').limited, ps.PS_TEXT.limited);
  });
}

// ---------------- remindView（纯函数） ----------------
test('remindView：照顺序第一个成立的：环境 → 权限 denied → 读取中／读不到 → 这台是我的而且两种都存着「这个 App」＋本机有订阅＋granted → 注册还没好 → 开启', () => {
  const MINE = { device: 'mine', subs: 1, app: true };
  const NOT = { device: 'none', subs: 0, app: false };
  const on = { permission: 'granted', status: MINE, local: true };
  const cases = [
    // ① 环境
    [{ ...on, env: 'browser' }, 'needHome'],
    [{ ...on, env: 'unsupported' }, 'unsupported'],
    [{ env: 'browser', permission: 'denied', status: 'loading' }, 'needHome'],
    // ② 权限 denied
    [{ ...on, permission: 'denied' }, 'denied'],
    [{ permission: 'denied', status: 'fail' }, 'denied'],
    // ③ 读取中、读不到
    [{ status: 'loading' }, 'loading'],
    [{ ...on, status: 'loading' }, 'loading'],
    [{ status: 'fail' }, 'fail'],
    [{ status: 'fail', regReady: false }, 'fail'],
    // ④ 已开：条件都要
    [on, 'on'],
    [{ ...on, regReady: false }, 'on'],
    [{ ...on, permission: 'default' }, 'enable'],
    [{ ...on, local: false }, 'enable'],
    [{ ...on, status: { ...MINE, app: false } }, 'enable'],
    [{ ...on, status: NOT }, 'enable'],
    // ⑤ 注册还没好 ⑥ 其他
    [{ regReady: false }, 'loading'],
    [{ ...on, local: false, regReady: false }, 'loading'],
    [{}, 'enable'],
  ];
  for (const [o, want] of cases) assert.equal(remindView({ env: 'ok', permission: 'default', status: NOT, local: false, regReady: true, ...o }), want, JSON.stringify(o));
});

// ---------------- 假 DOM ----------------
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
  const textOf = (n) => (n instanceof FakeNode ? n.children.map(textOf).join('') : plain(n)); // 照人看到的字：不算换行用的看不见字元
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
// status 一次问两个（卡包提醒、付款通知）：各用自己的一份 status，付款通知的自动写明 topic；要不同就另给 statusAuto。
// keys()、of('status') 只算卡包那个（＝读了几次）。oldServer：付款通知那份不写 topic（＝还不认得这一栏的旧服务器）；要写成阵列，上面会逐个展开。
function fakeNet(routes = {}, log = null) {
  const calls = [];
  const unexpected = [];
  const queues = Object.fromEntries(Object.entries({ statusAuto: routes.status || [], ...routes }).map(([k, v]) => [k, [...v]]));
  const isAuto = (c) => c.key === 'status' && c.body.topic === 'auto';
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
    const auto = isAuto({ key, body });
    const q = queues[auto ? 'statusAuto' : key];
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
    const mark = (v) => (auto && v && !routes.oldServer ? { ...v, topic: 'auto' } : v);
    if (typeof r === 'function') { const got = await r(init); return { status: got.status, json: async () => mark(await got.json()) }; }
    return { status: r.status, json: async () => mark(r.body) };
  };
  return { fetchFn, calls, unexpected, of: (key) => calls.filter((c) => c.key === key && !isAuto(c)), keys: () => calls.filter((c) => !isAuto(c)).map((c) => c.key) };
}

// ---------------- 假资料 ----------------
const S = { user_id: 'u-A', email: 'me@x.com' };
// push-sub 的 status（这一份两种提醒都用；channel 是「发到哪里」存的什么）
const ST = (o = {}) => ({ channel: 'app', tg: false, device: 'none', subs: 0, ...o });
const ON = ST({ device: 'mine', subs: 1 });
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
const otherUser = (store) => store.meta.set('session', { ...store.meta.get('session'), user_id: 'u-B', access_token: 'tok-B' });
const setInvalid = (store) => store.meta.set('session', { ...store.meta.get('session'), invalid: true });
const fresh = ok({ access_token: 'tok-A2', refresh_token: 'ref-A2', expires_in: 3600, user: { id: 'u-A', email: 'me@x.com' } });
const down = { status: 503, body: { error: 'x' } };

/** 换上假 DOM、假 window、假 localStorage，跑 fn；结束关掉所有层、还原全域。 */
async function withEnv(t, fn) {
  const keys = ['document', 'Node', 'window', 'requestAnimationFrame', 'cancelAnimationFrame', 'localStorage'];
  const keep = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const dom = fakeDom();
  const storage = new Map();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.window = fakeWindow();
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, get: () => ({ getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => { storage.set(k, String(v)); } }),
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const stray = [];
  const fetchSpy = t.mock.method(globalThis, 'fetch', (url) => { stray.push(String(url)); throw new Error(`测试不准连网：${url}`); });
  announced(); // 清掉前一条测试留下的朗读
  try {
    assert.equal(depth(), 0, '前提：没有浮层');
    const top = () => {
      const pages = dom.doc.body.querySelectorAll('.nav-page');
      assert.ok(pages.length > 0, '有子页面');
      return pages.at(-1);
    };
    await fn({ dom, doc: dom.doc, top, fetchSpy, stray });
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

// 开页：openRemindPage(store, S, …)，等它读完（settle）；回最上面那一页
async function open(env, { pw, net, store = fakeStore(), publicKey = PUB, wait = true, topic, hasPay }) {
  openRemindPage(store, S, { ...(topic && { topic }), ...(hasPay && { hasPay }), fetchFn: net.fetchFn, win: pw.win, publicKey });
  if (wait) await settle();
  return env.top();
}

// 页面只有一区「这台手机」
const sec = (pg) => one(pg, '.nav-page-body > section');
const labelOf = (row) => one(row, '.inset-row-label').textContent;
const lines = (pg) => one(sec(pg), '.inset-group').querySelectorAll('.inset-row-label').map((l) => l.textContent);
const acts = (pg) => sec(pg).querySelectorAll('[data-act]').map((b) => b.getAttribute('data-act'));
const act = (pg, name) => one(pg, `[data-act="${name}"]`);
const off = (pg, name) => act(pg, name).getAttribute('aria-disabled');
const notes = (pg) => sec(pg).querySelectorAll('.settings-footer').filter((p) => !p.classList.contains('remind-msg')).map((p) => p.textContent);
const msg = (pg) => {
  const m = sec(pg).querySelectorAll('.remind-msg');
  assert.ok(m.length <= 1, '状态字最多一行');
  return m.length ? m[0].textContent : null;
};
const ON_LINES = [TX.onLabel, TX.test, TX.off];

// ---------------- 开页 ----------------
test('开页（主屏幕 App、已开）：标题、返回「设置」、焦点在返回键；只有「这台手机」一区：通知已开、测试、关掉，下面两句小字；两个 status 都带本机订阅网址', async (t) => {
  await withEnv(t, async (env) => {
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
    assert.equal(title.textContent, TX.title);
    assert.equal(pg.getAttribute('aria-labelledby'), title.getAttribute('id'));
    const bar = one(pg, '.nav-page-bar');
    const back = one(pg, '.nav-back');
    assert.deepEqual([bar.children.length, bar.children[0], back.tagName, back.textContent], [3, back, 'BUTTON', TX.back]);
    assert.equal(env.doc.activeElement, back, '焦点在返回键');
    assert.equal(title.hasAttribute('tabindex'), false, '标题不加 tabindex');
    assert.ok(one(pg, '.nav-page-body').classList.contains('remind-body'));
    const head = one(sec(pg), '.settings-header');
    assert.equal(head.textContent, TX.deviceTitle);
    assert.equal(sec(pg).getAttribute('aria-labelledby'), head.getAttribute('id'));
    assert.equal(pg.querySelectorAll('[role="radio"]').length, 0, '没有「发到哪里」');
    assert.deepEqual([lines(pg), acts(pg)], [ON_LINES, ['test', 'off']]);
    // 第一列：左「通知」、右「已开」，不是按钮（跟「个人」的「同步　已同步」同一个写法）；别的列右边没有字
    const row = one(sec(pg), '.inset-group').children[0];
    assert.deepEqual([row.tagName, row.children.map((c) => [c.className, c.textContent])], ['DIV', [['inset-row-label', TX.onLabel], ['inset-row-detail', TX.on]]]);
    assert.equal(sec(pg).querySelectorAll('.inset-row-detail').length, 1);
    for (const a of ['test', 'off']) {
      const b = act(pg, a);
      assert.deepEqual([b.tagName, b.getAttribute('type'), b.classList.contains('inset-row'), b.getAttribute('aria-disabled')], ['BUTTON', 'button', true, null]);
    }
    assert.deepEqual(notes(pg), [TX.onNote, TX.note], '已开：先 onNote 再 note');
    assert.equal(msg(pg), null, '还没有状态字');
    assert.deepEqual(net.calls.map((c) => [c.body, c.token]), ['card_remind', 'auto'].map((topic) => [{ topic, endpoint: EP, action: 'status' }, 'Bearer tok-A']), '只问这两个，不用再存');
    assert.deepEqual(net.unexpected, []);
    assert.deepEqual(announced(), [], '开页不念');
    fire(back, 'click');
    assert.equal(depth(), 0, '按返回键关掉');
  });
});

test('v5.8：这台开着通知，存的却是 Telegram、两个都要、还没选 → 打开页就补存成「这个 App」，存到了才写「通知已开」；存不到 → 给开启钮，按了再存一次', async (t) => {
  for (const [card, auto, want] of [[null, 'app', ['card_remind']], ['telegram', 'both', ['card_remind', 'auto']], ['app', 'telegram', ['auto']]]) {
    await withEnv(t, async (env) => {
      const net = fakeNet({ status: [ok({ ...ON, channel: card })], statusAuto: [ok({ ...ON, channel: auto })], 'set-channel': [ok({ ok: true })] });
      const pg = await open(env, { pw: pushWin(), net });
      assert.deepEqual(net.of('set-channel').map((c) => c.body), want.map((topic) => ({ topic, channel: 'app', action: 'set-channel' })), `${card}／${auto}`);
      assert.deepEqual([lines(pg), msg(pg)], [ON_LINES, null]);
    });
  }
  await withEnv(t, async (env) => {
    const gate = deferred();
    const net = fakeNet({ status: [ok({ ...ON, channel: null }), ok(ON)], subscribe: [ok({ ok: true })], 'set-channel': [() => gate.promise, ok({ ok: true })] });
    const pg = await open(env, { pw: pushWin(), net });
    assert.deepEqual(lines(pg), [TX.loading], '还在存：先不写已开');
    gate.resolve({ status: 503, json: async () => ({}) });
    await settle();
    assert.deepEqual([lines(pg), acts(pg)], [[TX.enable], ['enable']], '没存到：不准写已开');
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.deepEqual([lines(pg), msg(pg)], [ON_LINES, null]);
    assert.deepEqual(net.unexpected, []);
  });
});

test("读取中：status 还没回 → 只写「正在读取…」，没有按钮", async (t) => {
  await withEnv(t, async (env) => {
    const net = fakeNet({ status: [() => new Promise(() => {})] });
    const pg = await open(env, { pw: pushWin({ permission: 'default', hasSub: false }), net });
    assert.deepEqual([lines(pg), acts(pg), notes(pg), msg(pg), announced()], [[TX.loading], [], [], null, []]);
  });
});

test('注册还没好（serviceWorker.ready 还没回）→ 不显示开启按钮（loading）；3 秒逾时回 null 也算有结果 → 开启按钮出现（审核建议 7）', async (t) => {
  await withEnv(t, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ready: () => new Promise(() => {}) });
    const net = fakeNet({ status: [ok(ST())] });
    const pg = await open(env, { pw, net });
    assert.deepEqual([lines(pg), acts(pg)], [[TX.loading], []]);
    t.mock.timers.tick(3000);
    await settle();
    assert.deepEqual([lines(pg), acts(pg)], [[TX.enable], ['enable']]);
    assert.deepEqual(notes(pg), [TX.note], '开启：下面放 note');
    assert.deepEqual(net.of('status')[0].body, { topic: 'card_remind', action: 'status' }, '没订阅：不带网址');
  });
});

// ---------------- 开启 ----------------
test('开启：派发点按后不等，马上检查 requestPermission 已叫 1 次（手势规则）；按钮停用写「正在开启…」；成功 → 两个选择都存、重新读 status → 已开；ready 只叫过开页那一次', async (t) => {
  await withEnv(t, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ask: 'granted' });
    const net = fakeNet({ status: [ok(ST({ channel: null })), ok(ON)], subscribe: [ok({ ok: true, channel: null })], 'set-channel': [ok({ ok: true })] }, pw.log);
    const pg = await open(env, { pw, net });
    assert.deepEqual(lines(pg), [TX.enable]);
    fire(act(pg, 'enable'), 'click');
    assert.equal(count(pw.log, 'requestPermission'), 1, '点按里同步就问了权限');
    assert.equal(labelOf(act(pg, 'enable')), TX.enabling);
    assert.equal(off(pg, 'enable'), 'true');
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.equal(count(pw.log, 'requestPermission'), 1, '开启中再按不再问');
    assert.deepEqual(net.keys(), ['status', 'subscribe', 'set-channel', 'set-channel', 'status']);
    assert.deepEqual(net.of('subscribe')[0].body, { endpoint: EP, keys: { p256dh: P256, auth: AUTH }, action: 'subscribe' });
    assert.deepEqual(net.of('set-channel').map((c) => c.body), ['card_remind', 'auto'].map((topic) => ({ topic, channel: 'app', action: 'set-channel' })));
    assert.deepEqual(net.of('status')[1].body, { topic: 'card_remind', endpoint: EP, action: 'status' }, '重新读 status 带新的订阅网址');
    assert.equal(count(pw.log, 'ready'), 1, 'regPromise 只用开页那一个');
    assert.deepEqual([lines(pg), msg(pg)], [ON_LINES, null]);
    assert.deepEqual(net.unexpected, []);
  });
});

test('开启被拒：系统对话框选「不允许」（权限变 denied）→ 显示 denied 那句、没有按钮；没回答就关掉（还是 default）→ 回到开启按钮、不显示 denied', async (t) => {
  for (const [ask, want, buttons] of [['denied', TX.denied, []], ['default', TX.enable, ['enable']]]) {
    await withEnv(t, async (env) => {
      const net = fakeNet({ status: [ok(ST())] });
      const pg = await open(env, { pw: pushWin({ permission: 'default', hasSub: false, ask }), net });
      fire(act(pg, 'enable'), 'click');
      await settle();
      assert.deepEqual([lines(pg), acts(pg), msg(pg)], [[want], buttons, null], ask);
      if (buttons.length) assert.equal(off(pg, 'enable'), null, '按钮恢复');
      assert.deepEqual(net.keys(), ['status'], '没订阅、不叫服务器');
    });
  }
});

test('开启失败：订阅存不进、有一个选择存不进 → 状态字 saveFail；金钥还没设好 → 不问权限、不叫服务器、状态字 noKey。都念一次、回到开启按钮', async (t) => {
  const cases = [
    ['订阅 503', { subscribe: [down] }, PUB, TX.saveFail, ['status', 'subscribe'], 1],
    ['选择 503', { subscribe: [ok({ ok: true })], 'set-channel': [ok({ ok: true }), down] }, PUB, TX.saveFail, ['status', 'subscribe', 'set-channel', 'set-channel'], 1],
    ['没有金钥', {}, '', TX.noKey, ['status'], 0],
  ];
  for (const [what, routes, publicKey, want, keys, asked] of cases) {
    await withEnv(t, async (env) => {
      const pw = pushWin({ permission: 'default', hasSub: false, ask: 'granted' });
      const net = fakeNet({ status: [ok(ST())], ...routes });
      const pg = await open(env, { pw, net, publicKey });
      fire(act(pg, 'enable'), 'click');
      await settle();
      assert.equal(count(pw.log, 'requestPermission'), asked, what);
      assert.deepEqual([lines(pg), off(pg, 'enable'), msg(pg), announced()], [[TX.enable], null, want, [want]], what);
      assert.deepEqual(net.keys(), keys, what);
    });
  }
});

test('开启时别的分页换了账号（session 不是开页的人）→ 不把订阅送给服务器（不会订给别人）、状态字 saveFail', async (t) => {
  await withEnv(t, async (env) => {
    const net = fakeNet({ status: [ok(ST())], subscribe: [ok({ ok: true })] });
    const store = fakeStore();
    const pg = await open(env, { pw: pushWin({ permission: 'default', hasSub: false, ask: 'granted' }), net, store });
    otherUser(store);
    fire(act(pg, 'enable'), 'click');
    await settle();
    assert.equal(net.of('subscribe').length, 0, '不送给服务器');
    assert.deepEqual([msg(pg), lines(pg)], [TX.saveFail, [TX.enable]]);
  });
});

// ---------------- 测试通知 ----------------
const NONE = ST({ device: 'none', subs: 0 });
const TEST_CASES = [
  // [说明, test 的回应, 状态字, 有没有重新读 status]
  ['200', ok({ ok: true }), 'testSent', false],
  ['429＋error', { status: 429, body: { error: '测试太多次了，一小时后再试。' } }, 'limited', false],
  ['429 没有 error（网关）', { status: 429, body: { message: 'x' } }, 'testFail', false],
  ['429 不是 JSON', { status: 429, body: null }, 'testFail', false],
  ['404＋none', { status: 404, body: { code: 'none' } }, 'testGone', true],
  ['404 没有 code（网关）', { status: 404, body: { message: 'x' } }, 'testFail', false],
  ['410 没有 code', { status: 410, body: {} }, 'testFail', false],
  ['502＋push', { status: 502, body: { code: 'push' } }, 'testFail', false],
  ['503', down, 'testFail', false],
  ['200 但看不懂', ok({ x: 1 }), 'testFail', false],
  ['连不上（0）', 'net', 'testFail', false],
];
for (const [what, reply, key, reload] of TEST_CASES) {
  test(`测试通知：${what} → ${reload ? '重新读 status（成功）后' : ''}状态字 ${key}${reload ? '' : '，不重新读 status'}`, async (t) => {
    await withEnv(t, async (env) => {
      const pw = pushWin();
      const net = fakeNet({ status: [ok(ON), ok(NONE)], test: [reply] });
      const pg = await open(env, { pw, net });
      fire(act(pg, 'test'), 'click');
      await settle();
      assert.deepEqual(net.of('test')[0].body, { endpoint: EP, action: 'test' });
      assert.deepEqual(net.keys(), reload ? ['status', 'test', 'status'] : ['status', 'test']);
      assert.deepEqual([msg(pg), announced()], [TX[key], [TX[key]]]);
      assert.deepEqual(lines(pg), reload ? [TX.enable] : ON_LINES, reload ? '服务器说这台不是你的：回到开启' : '');
      assert.equal(count(pw.log, 'unsubscribe'), 0, '只有 410＋gone 才取消本机订阅');
    });
  });
}

test('测试通知：送出时测试、关掉都停用（同时只做一件），再按不叫；回来恢复；下一个动作开始时清掉状态字（一次一句）', async (t) => {
  await withEnv(t, async (env) => {
    const pw = pushWin({ unsubscribe: () => Promise.reject(new Error('测试：取消失败')) });
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON)], test: [() => gate.promise], unsubscribe: [ok({ ok: true })] });
    const pg = await open(env, { pw, net });
    fire(act(pg, 'test'), 'click');
    assert.deepEqual([off(pg, 'test'), off(pg, 'off')], ['true', 'true']);
    fire(act(pg, 'test'), 'click');
    fire(act(pg, 'off'), 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'test']);
    assert.equal(count(pw.log, 'unsubscribe'), 0);
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.deepEqual([off(pg, 'test'), off(pg, 'off'), msg(pg)], [null, null, TX.testSent]);
    fire(act(pg, 'off'), 'click');
    assert.equal(msg(pg), null);
    await settle();
    assert.equal(msg(pg), TX.saveFail, '新的盖旧的：一次只一句');
  });
});

test('测试通知：时限 25 秒（假计时器拨到 24.999 秒还在等，到 25 秒中断 → testFail；fetch 收到的 signal 已中断）', async (t) => {
  await withEnv(t, async (env) => {
    const net = fakeNet({ status: [ok(ON)], test: ['abort'] });
    const pg = await open(env, { pw: pushWin(), net });
    fire(act(pg, 'test'), 'click');
    await settle();
    assert.equal(net.of('test').length, 1);
    t.mock.timers.tick(24_999);
    await settle();
    assert.deepEqual([msg(pg), off(pg, 'test')], [null, 'true'], '24.999 秒还在等');
    t.mock.timers.tick(1);
    await settle();
    assert.equal(net.of('test')[0].init.signal.aborted, true);
    assert.equal(msg(pg), TX.testFail);
  });
});

test('测试通知：410＋gone → 先取消本机订阅（只叫 1 次，在重新读 status 之前），再读 status（成功后状态字 testGone）；取消丢错、1 秒不回也照样往下', async (t) => {
  const variants = [
    ['取消成功', undefined, false],
    ['取消丢错', () => Promise.reject(new Error('测试：取消失败')), false],
    ['取消一直不回', () => new Promise(() => {}), true],
  ];
  for (const [what, unsubscribe, needTick] of variants) {
    await withEnv(t, async (env) => {
      const pw = pushWin({ unsubscribe });
      const net = fakeNet({ status: [ok(ON), ok(NONE)], test: [{ status: 410, body: { code: 'gone' } }] }, pw.log);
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
      assert.deepEqual([msg(pg), lines(pg)], [TX.testGone, [TX.enable]], what);
    });
  }
});

test('401：换新登录一次再叫（新 token）→ 成功；换了还是 401 → 状态字 relogin；换了账号 → switched、不送', async (t) => {
  const cases = [
    ['换新以后成功', [{ status: 401, body: {} }, ok({ ok: true })], null, ['status', 'test', 'refresh', 'test'], TX.testSent],
    ['还是 401', [{ status: 401, body: {} }], null, ['status', 'test', 'refresh', 'test'], TX.relogin],
    ['换了账号', [ok({ ok: true })], otherUser, ['status'], TX.switched],
  ];
  for (const [what, replies, change, keys, want] of cases) {
    await withEnv(t, async (env) => {
      const store = fakeStore();
      const net = fakeNet({ status: [ok(ON)], test: replies, refresh: [fresh] });
      const pg = await open(env, { pw: pushWin(), net, store });
      if (change) change(store);
      fire(act(pg, 'test'), 'click');
      await settle();
      assert.deepEqual(net.keys(), keys, what);
      if (!change) assert.deepEqual(net.of('test').map((c) => c.token), ['Bearer tok-A', 'Bearer tok-A2']);
      assert.deepEqual([msg(pg), lines(pg)], [want, ON_LINES], what);
    });
  }
});

const GONE_CASES = [['404＋none', { status: 404, body: { code: 'none' } }], ['410＋gone', { status: 410, body: { code: 'gone' } }]];

test('测试回 404＋none／410＋gone → 重新读 status 读到之后才出 testGone（读的时候还没有、还没念）；只念一次；410 才取消本机订阅', async (t) => {
  for (const [what, reply] of GONE_CASES) {
    await withEnv(t, async (env) => {
      const pw = pushWin();
      const gate = deferred();
      const net = fakeNet({ status: [ok(ON), () => gate.promise], test: [reply] }, pw.log);
      const pg = await open(env, { pw, net });
      fire(act(pg, 'test'), 'click');
      await settle();
      assert.deepEqual(net.keys(), ['status', 'test', 'status'], `${what}：在重读`);
      assert.deepEqual([msg(pg), announced()], [null, []], `${what}：重读还没回来，还没有状态字、还没念`);
      gate.resolve({ status: 200, json: async () => NONE });
      await settle();
      assert.deepEqual([msg(pg), announced(), lines(pg)], [TX.testGone, [TX.testGone], [TX.enable]], what);
      assert.equal(count(pw.log, 'unsubscribe'), reply.status === 410 ? 1 : 0, what);
    });
  }
});

test('测试回 404＋none／410＋gone，重新读 status 没读到（503 → loadFail、登录过期 → relogin、换了账号 → switched）→ 照页面的失败字，不显示也不念 testGone', async (t) => {
  for (const [what, reply] of GONE_CASES) {
    for (const fail of ['loadFail', 'relogin', 'switched']) {
      await withEnv(t, async (env) => {
        const k = `${what}｜${fail}`;
        const pw = pushWin();
        const store = fakeStore();
        const routes = { status: [ok(ON), down], test: [reply] };
        if (fail === 'relogin') Object.assign(routes, { status: [ok(ON), { status: 401, body: { error: 'x' } }], refresh: [fresh] });
        // 换了账号：测试的回应回来之前，别的分页换成另一个人（重读时 remindCall 核对账号 → switched）
        if (fail === 'switched') routes.test = [async () => { otherUser(store); return { status: reply.status, json: async () => reply.body }; }];
        const net = fakeNet(routes);
        const pg = await open(env, { pw, net, store });
        fire(act(pg, 'test'), 'click');
        await settle();
        assert.equal(net.of('test').length, 1, k);
        assert.deepEqual([lines(pg), msg(pg), announced()], [[TX[fail]], null, []], k);
        assert.equal(count(pw.log, 'unsubscribe'), reply.status === 410 ? 1 : 0, k);
        assert.deepEqual(net.unexpected, [], k);
      });
    }
  }
});

test('测试回 404＋none／410＋gone，重读却说这台还是你的（服务器前后矛盾）、本机订阅也还在 → 回到「通知已开」，不显示、不念 testGone；对照：本机订阅取消了 → 显示 testGone', async (t) => {
  const cases = [
    ['404＋none（不取消本机订阅）', { status: 404, body: { code: 'none' } }, undefined, false],
    ['410＋gone、取消本机订阅失败（订阅还在）', { status: 410, body: { code: 'gone' } }, () => Promise.reject(new Error('测试：取消失败')), false],
    ['410＋gone、本机订阅取消了（对照）', { status: 410, body: { code: 'gone' } }, undefined, true],
  ];
  for (const [what, reply, unsubscribe, gone] of cases) {
    await withEnv(t, async (env) => {
      const net = fakeNet({ status: [ok(ON)], test: [reply] });
      const pg = await open(env, { pw: pushWin({ unsubscribe }), net });
      fire(act(pg, 'test'), 'click');
      await settle();
      assert.deepEqual(net.keys(), ['status', 'test', 'status'], what);
      assert.deepEqual([lines(pg), msg(pg), announced()], gone ? [[TX.enable], TX.testGone, [TX.testGone]] : [ON_LINES, null, []], what);
    });
  }
});

// ---------------- 关掉 ----------------
test('关掉：按钮停用写「正在关闭…」、测试也停用（按了不叫）；服务器、本机都取消 → 重新读 status → 回到开启；存的选择不动', async (t) => {
  await withEnv(t, async (env) => {
    const pw = pushWin();
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON), ok(NONE)], unsubscribe: [() => gate.promise] }, pw.log);
    const pg = await open(env, { pw, net });
    fire(act(pg, 'off'), 'click');
    await settle();
    assert.equal(labelOf(act(pg, 'off')), TX.disabling);
    assert.deepEqual([off(pg, 'off'), off(pg, 'test')], ['true', 'true']);
    fire(act(pg, 'test'), 'click');
    fire(act(pg, 'off'), 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'unsubscribe'], '关掉中再按都不叫');
    assert.deepEqual(net.of('unsubscribe')[0].body, { endpoint: EP, action: 'unsubscribe' });
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.equal(count(pw.log, 'unsubscribe'), 1, '本机也取消');
    assert.deepEqual(net.keys(), ['status', 'unsubscribe', 'status']);
    assert.deepEqual([lines(pg), msg(pg)], [[TX.enable], null]);
    assert.deepEqual(net.unexpected, []);
  });
});

test('关掉失败（本机取消丢错）→ 状态字 saveFail，照样重新读 status', async (t) => {
  await withEnv(t, async (env) => {
    const net = fakeNet({ status: [ok(ON)], unsubscribe: [ok({ ok: true })] });
    const pg = await open(env, { pw: pushWin({ unsubscribe: () => Promise.reject(new Error('测试：取消失败')) }), net });
    fire(act(pg, 'off'), 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'unsubscribe', 'status']);
    assert.deepEqual([msg(pg), announced()], [TX.saveFail, [TX.saveFail]]);
    assert.deepEqual([labelOf(act(pg, 'off')), off(pg, 'off')], [TX.off, null], '按钮恢复');
  });
});

test('关掉时换了账号 → 不叫服务器 unsubscribe、只取消本机；照样重新读 status（→「账号已更换」那句）', async (t) => {
  await withEnv(t, async (env) => {
    const pw = pushWin();
    const net = fakeNet({ status: [ok(ON)], unsubscribe: [ok({ ok: true })] });
    const store = fakeStore();
    const pg = await open(env, { pw, net, store });
    otherUser(store);
    fire(act(pg, 'off'), 'click');
    await settle();
    assert.equal(net.of('unsubscribe').length, 0, '不叫服务器');
    assert.equal(count(pw.log, 'unsubscribe'), 1, '本机取消了');
    assert.deepEqual([msg(pg), lines(pg)], [null, [TX.switched]], '关掉本身成功，不显示 saveFail');
  });
});

// ---------------- 环境、读不到 ----------------
test('Safari 分页 → 只有 needHome 那句；旧手机（缺 PushManager、Notification）→ 只有 unsupported 那句：都没有按钮、不用问服务器；权限被关掉 → 只有 denied 那句', async (t) => {
  const cases = [
    ['Safari 分页', { standalone: false }, TX.needHome, []],
    ['缺 PushManager', { pm: false }, TX.unsupported, []],
    ['缺 Notification', { notif: false }, TX.unsupported, []],
    ['权限 denied', { permission: 'denied' }, TX.denied, ['status']],
  ];
  for (const [what, o, line, keys] of cases) {
    await withEnv(t, async (env) => {
      const pw = pushWin(o);
      const net = fakeNet({ status: [ok(ON)] });
      const pg = await open(env, { pw, net });
      assert.deepEqual([lines(pg), acts(pg), notes(pg), msg(pg), announced()], [[line], [], [], null, []], what);
      assert.deepEqual(net.keys(), keys, what);
      if (keys.length === 0) assert.deepEqual(pw.log, [], `${what}：不碰 serviceWorker`);
    });
  }
});

test('读不到 status：503、连不上、格式不对、离线（不送）→ 「暂时连不上」；登录失效 → relogin；换了账号 → switched；没有按钮', async (t) => {
  const cases = [
    ['503', { net: { status: [down] } }, TX.loadFail, ['status']],
    ['只有付款通知那边 503', { net: { status: [ok(ON)], statusAuto: [down] } }, TX.loadFail, ['status']],
    ['连不上', { net: { status: ['net'] } }, TX.loadFail, ['status']],
    ['格式不对', { net: { status: [ok({ ...ON, device: 'x' })] } }, TX.loadFail, ['status']],
    ['旧服务器：付款通知那份没写 topic（回的是卡包的，还存着 Telegram）', { net: { status: [ok({ ...ON, channel: 'telegram' })], oldServer: ['y'] } }, TX.loadFail, ['status']],
    ['离线', { net: { status: [ok(ON)] }, pw: { onLine: false } }, TX.loadFail, []],
    ['登录失效', { net: { status: [ok(ON)] }, store: { invalid: true } }, TX.relogin, []],
    ['换了账号', { net: { status: [ok(ON)] }, store: { userId: 'u-B' } }, TX.switched, []],
  ];
  for (const [what, o, line, keys] of cases) {
    await withEnv(t, async (env) => {
      const net = fakeNet(o.net);
      const pg = await open(env, { pw: pushWin(o.pw), net, store: fakeStore(o.store) });
      assert.deepEqual([lines(pg), acts(pg)], [[line], []], what);
      assert.deepEqual(net.keys(), keys, what);
    });
  }
});

test('登录锁被别的分页占住：拿 session 最多等 3 秒（不带 waitMs 会一直等）——2.999 秒还在「正在读取…」，3 秒放弃 → 「暂时连不上」；没拿到锁就不叫服务器', async (t) => {
  await withEnv(t, async (env) => {
    const warns = [];
    t.mock.method(console, 'warn', (m) => { warns.push(String(m)); });
    let release;
    const held = new Promise((r) => { release = r; });
    let granted;
    const got = new Promise((r) => { granted = r; });
    const holder = navigator.locks.request('jizhang-auth', () => { granted(); return held; });
    await got;
    try {
      const net = fakeNet({ status: [ok(ON)] });
      const pg = await open(env, { pw: pushWin(), net });
      assert.deepEqual(lines(pg), [TX.loading], '锁被占住：在等');
      t.mock.timers.tick(2999);
      await settle();
      assert.deepEqual(lines(pg), [TX.loading], '2.999 秒还在等锁');
      t.mock.timers.tick(1);
      await settle();
      assert.deepEqual(lines(pg), [TX.loadFail], '等满 3 秒放弃');
      assert.deepEqual(net.keys(), [], '没拿到锁就不叫 push-sub');
      assert.ok(warns.some((w) => w.includes('拿锁失败')), warns.join('／'));
    } finally {
      release();
      await holder;
    }
  });
});

test('关页之后才回来的 status 不再画、不念（页面已经拿掉）', async (t) => {
  await withEnv(t, async (env) => {
    const gate = deferred();
    const net = fakeNet({ status: [() => gate.promise] });
    const pg = await open(env, { pw: pushWin(), net });
    popLayer();
    assert.equal(depth(), 0);
    gate.resolve({ status: 200, json: async () => ON });
    await settle();
    assert.deepEqual([lines(pg), announced()], [[TX.loading], []], '关页后不再重画');
  });
});

// ---------------- 状态字、焦点 ----------------
const stripCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
// 最外层的区块（规则、@media…）：{ head, body }；@media 里面的规则不会出现在这里
function topRules(css) {
  const src = stripCss(css);
  const out = [];
  let level = 0;
  let headStart = 0;
  let bodyStart = 0;
  let head = '';
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (c === '{') {
      if (level === 0) { head = src.slice(headStart, i).trim(); bodyStart = i + 1; }
      level += 1;
    } else if (c === '}') {
      level -= 1;
      if (level === 0) { out.push({ head, body: src.slice(bodyStart, i) }); headStart = i + 1; }
    } else if (c === ';' && level === 0) headStart = i + 1;
  }
  return out;
}

test('状态字排在说明小字的前面、紧贴那组列；出来时捲到看得到（block nearest，只捲一次、捲的是画面上那一句）；开页不捲', async (t) => {
  await withEnv(t, async (env) => {
    const calls = [];
    // 假 DOM 本来没有 scrollIntoView（其他测试＝没有这个方法的环境，程式要先判断有没有）；这条测试临时装上，finally 拿掉
    FakeNode.prototype.scrollIntoView = function scrollIntoView(o) { calls.push({ el: this, o }); };
    try {
      const net = fakeNet({ status: [ok(ON)], test: [ok({ ok: true })] });
      const pg = await open(env, { pw: pushWin(), net });
      assert.equal(calls.length, 0, '开页不捲');
      fire(act(pg, 'test'), 'click');
      await settle();
      assert.deepEqual(one(sec(pg), '.remind-foot').children.map((p) => p.textContent), [TX.testSent, TX.onNote, TX.note]);
      assert.equal(calls.length, 1, '状态字出来捲一次');
      assert.deepEqual([calls[0].o, calls[0].el], [{ block: 'nearest' }, one(sec(pg), '.remind-msg')]);
    } finally {
      delete FakeNode.prototype.scrollIntoView;
    }
  });
});

test('CSS：状态字用主要文字色、折行时每行差不多长（最外层、不在 @media 里）', () => {
  const css = read('../css/app.css');
  const rule = topRules(css).filter((x) => x.head === '.remind-body .remind-msg');
  assert.equal(rule.length, 1);
  assert.match(rule[0].body, /(^|[;\s])color:\s*var\(--label\)/);
  assert.match(rule[0].body, /text-wrap:\s*balance/);
  for (const r of topRules(css).filter((x) => x.head.startsWith('@'))) assert.doesNotMatch(r.body, /\.remind-body/, `${r.head} 里不准有 .remind-body`);
});

test('焦点：测试按下、做完都还在测试钮；关掉做完在开启钮；选「不允许」后在 denied 那列（tabindex -1：读屏从这句念起）', async (t) => {
  const cases = [
    ['test', {}, { status: [ok(ON)], test: [ok({ ok: true })] }, (pg) => act(pg, 'test')],
    ['off', {}, { status: [ok(ON), ok(NONE)], unsubscribe: [ok({ ok: true })] }, (pg) => act(pg, 'enable')],
    ['enable', { permission: 'default', hasSub: false, ask: 'denied' }, { status: [ok(ST())] }, (pg) => one(sec(pg), '.inset-group').children[0]],
  ];
  for (const [name, pwOpts, routes, where] of cases) {
    await withEnv(t, async (env) => {
      const pg = await open(env, { pw: pushWin(pwOpts), net: fakeNet(routes) });
      act(pg, name).focus();
      fire(act(pg, name), 'click');
      assert.equal(env.doc.activeElement, act(pg, name), `${name}：按下`);
      await settle();
      assert.equal(env.doc.activeElement, where(pg), `${name}：做完`);
      if (name === 'enable') assert.deepEqual([labelOf(where(pg)), where(pg).getAttribute('tabindex')], [TX.denied, '-1']);
    });
  }
});

// ---------------- 回前景重读 ----------------
// 假 DOM 的 document 监听本来是空函数，换成会记下来的；要在开页之前叫
function visHook(env) {
  const docOn = [];
  env.doc.addEventListener = (type, fn) => { docOn.push({ type, fn }); };
  env.doc.removeEventListener = (type, fn) => {
    const i = docOn.findIndex((l) => l.type === type && l.fn === fn);
    if (i >= 0) docOn.splice(i, 1);
  };
  env.doc.visibilityState = 'visible';
  const vis = (state) => {
    env.doc.visibilityState = state;
    for (const l of docOn.filter((x) => x.type === 'visibilitychange')) l.fn({ type: 'visibilitychange' });
  };
  vis.count = () => docOn.filter((x) => x.type === 'visibilitychange').length;
  return vis;
}

test('页面开着时从 iPhone 设置回来（visibilitychange → visible）就重读 status；变成看不到、忙的时候不读；关页后拿掉监听', async (t) => {
  await withEnv(t, async (env) => {
    const vis = visHook(env);
    const pw = pushWin({ permission: 'default', hasSub: false });
    const gate = deferred();
    const net = fakeNet({ status: [ok(NONE), ok(ON)], test: [() => gate.promise] });
    const pg = await open(env, { pw, net });
    assert.equal(vis.count(), 1, '开页时挂上');
    vis('hidden');
    await settle();
    assert.deepEqual(net.keys(), ['status'], '变成看不到：不读');
    pw.state.sub = pw.sub; // 在 iPhone 设置里打开了通知
    pw.win.Notification.permission = 'granted';
    vis('visible');
    await settle();
    assert.deepEqual([net.keys(), lines(pg)], [['status', 'status'], ON_LINES], '回来：重读、画新的结果');
    fire(act(pg, 'test'), 'click');
    vis('visible');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status', 'test'], '忙的时候不读');
    gate.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    popLayer();
    assert.equal(vis.count(), 0, '关页拿掉监听');
    vis('visible');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status', 'test'], '关页后不再读');
  });
});

test('回前景安静重读——重读进行中画面不动（不显示「正在读取…」、按钮不停用、不重建、不念）；读成功才换成新状态', async (t) => {
  await withEnv(t, async (env) => {
    const vis = visHook(env);
    const gate = deferred();
    const net = fakeNet({ status: [ok(ON), () => gate.promise] });
    const pg = await open(env, { pw: pushWin(), net });
    const btn = act(pg, 'test');
    vis('visible');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status'], '回前景：重读');
    assert.deepEqual([lines(pg), off(pg, 'test'), off(pg, 'off'), msg(pg), announced()], [ON_LINES, null, null, null, []]);
    assert.equal(act(pg, 'test'), btn, '没重建');
    gate.resolve({ status: 200, json: async () => NONE });
    await settle();
    assert.deepEqual(lines(pg), [TX.enable], '读成功：服务器说这台不是你的 → 回到开启');
  });
});

test('回前景重读读不到（503、连不上、登录失效、换了账号）、或状态没变 → 按钮留着、没重建、焦点还在同一颗，不显示读不到那句、不念', async (t) => {
  const cases = [['503', [down], null], ['连不上', ['net'], null], ['登录失效', [], setInvalid], ['换了账号', [], otherUser], ['状态没变', [ok(ON)], null]];
  for (const [what, second, change] of cases) {
    for (const name of ['test', 'off']) {
      await withEnv(t, async (env) => {
        const vis = visHook(env);
        const store = fakeStore();
        const net = fakeNet({ status: [ok(ON), ...second] });
        const pg = await open(env, { pw: pushWin(), net, store });
        if (change) change(store);
        const btn = act(pg, name);
        btn.focus();
        vis('visible');
        await settle();
        assert.deepEqual([lines(pg), msg(pg), announced()], [ON_LINES, null, []], what);
        assert.equal(act(pg, name), btn, `${what}：没重建`);
        assert.equal(env.doc.activeElement, btn, `${what}：焦点还在同一颗`);
        assert.deepEqual(net.unexpected, [], what);
      });
    }
  }
});

test('重读还没回来时按了测试 → 那次重读的结果丢掉（画面不在送的途中变掉）；开页的读取还没回来就回前景 → 以重读的为准，读不到就显示读不到', async (t) => {
  await withEnv(t, async (env) => {
    const vis = visHook(env);
    const gate = deferred();
    const sending = deferred();
    const net = fakeNet({ status: [ok(ON), () => gate.promise], test: [() => sending.promise] });
    const pg = await open(env, { pw: pushWin(), net });
    vis('visible');
    await settle();
    fire(act(pg, 'test'), 'click');
    await settle();
    assert.deepEqual(net.keys(), ['status', 'status', 'test'], '重读中照样能按测试');
    gate.resolve({ status: 200, json: async () => NONE });
    await settle();
    assert.deepEqual(lines(pg), ON_LINES, '测试还在送：重读的结果丢掉');
    sending.resolve({ status: 200, json: async () => ({ ok: true }) });
    await settle();
    assert.deepEqual([msg(pg), lines(pg)], [TX.testSent, ON_LINES]);
  });
  await withEnv(t, async (env) => {
    const vis = visHook(env);
    const gate = deferred();
    const net = fakeNet({ status: [() => gate.promise, down] });
    const pg = await open(env, { pw: pushWin(), net });
    assert.deepEqual(lines(pg), [TX.loading], '前提：开页的读取还没回来');
    vis('visible');
    await settle();
    assert.deepEqual(lines(pg), [TX.loadFail], '重读读不到：照样显示读不到（不停在正在读取）');
    gate.resolve({ status: 200, json: async () => ON });
    await settle();
    assert.deepEqual(lines(pg), [TX.loadFail], '开页那次晚回来：不用（只用最新一次）');
  });
});

// ================ 付款通知：同一页两用 ================
test('付款通知那页：标题照付款通知；测试写明 topic auto（通知上的字、按了去哪里不同）；开启跟卡包那页一模一样（两种一起开）', async (t) => {
  await withEnv(t, async (env) => {
    const pw = pushWin({ permission: 'default', hasSub: false, ask: 'granted' });
    const net = fakeNet({ status: [ok(ST()), ok(ON)], subscribe: [ok({ ok: true })], 'set-channel': [ok({ ok: true })], test: [ok({ ok: true })] });
    const pg = await open(env, { pw, net, topic: 'auto' });
    assert.deepEqual([one(pg, '.nav-page-title').textContent, one(pg, '.nav-back').textContent], [PAY.title, PAY.back]);
    fire(act(pg, 'enable'), 'click');
    await settle();
    fire(act(pg, 'test'), 'click');
    await settle();
    assert.deepEqual(net.calls.filter((c) => c.key !== 'status').map((c) => c.body), [
      { action: 'subscribe', endpoint: EP, keys: { p256dh: P256, auth: AUTH } },
      { action: 'set-channel', topic: 'card_remind', channel: 'app' },
      { action: 'set-channel', topic: 'auto', channel: 'app' },
      { action: 'test', topic: 'auto', endpoint: EP },
    ]);
    assert.equal(msg(pg), PAY.testSent);
    assert.deepEqual(net.unexpected, []);
  });
});

test('关掉这台手机＝两种通知一起停（同一个订阅）：付款通知那页说一声；卡包那页只有收得到付款通知的人才说；没开的时候都不说', async (t) => {
  for (const [o, st, want] of [
    [{ topic: 'auto' }, ON, [PAY.offBoth, TX.onNote, TX.note]], [{ hasPay: true }, ON, [TX.offBoth, TX.onNote, TX.note]], [{}, ON, [TX.onNote, TX.note]],
    [{ topic: 'auto' }, NONE, [TX.note]], [{ hasPay: true }, NONE, [TX.note]],
  ]) {
    await withEnv(t, async (env) => {
      const pg = await open(env, { pw: pushWin(), net: fakeNet({ status: [ok(st)] }), ...o });
      assert.deepEqual(notes(pg), want, JSON.stringify(o));
    });
  }
});

// 「自动记账」那页右边写「开着」「还没开」：看这台手机
test('v5.8 payOn：这台手机开着没（true／false）＋几台手机开着；从浏览器打开、本机订阅查不到 → on 是 null（不知道就不写）；服务器问不到 → null', async (t) => {
  const cases = [
    ['开着', {}, { status: [ok(ON)] }, { on: true, subs: 1 }],
    ['存的不是这个 App、补存到了', {}, { status: [ok({ ...ON, channel: null })], 'set-channel': [ok({ ok: true })] }, { on: true, subs: 1 }],
    ['存的不是这个 App、补存不到', {}, { status: [ok({ ...ON, channel: null })], 'set-channel': [down] }, { on: false, subs: 1 }],
    ['还没开', { permission: 'default', hasSub: false }, { status: [ok(ST({ subs: 2 }))] }, { on: false, subs: 2 }],
    ['服务器说是别人的', {}, { status: [ok(ST({ device: 'other', subs: 1 }))] }, { on: false, subs: 1 }],
    ['服务器说开着、本机的订阅没了', { hasSub: false }, { status: [ok(ON)] }, { on: false, subs: 1 }],
    ['权限在 iPhone 设置里关掉了', { permission: 'denied' }, { status: [ok(ON)] }, { on: false, subs: 1 }],
    ['手机太旧', { pm: false }, { status: [ok(NONE)] }, { on: false, subs: 0 }],
    ['Safari 分页', { standalone: false }, { status: [ok(ST({ subs: 1 }))] }, { on: null, subs: 1 }],
    ['503', {}, { status: [down] }, null],
  ];
  for (const [what, pwOpts, routes, want] of cases) {
    const pw = pushWin(pwOpts);
    const net = fakeNet(routes);
    assert.deepEqual(await need('payOn')({ store: fakeStore(), fetchFn: net.fetchFn, userId: 'u-A', win: pw.win }), want, what);
    assert.deepEqual(net.unexpected, [], what);
  }
  // 冷启动：取注册一直不回 → 1 秒后当查不到
  const pw = pushWin();
  pw.win.navigator.serviceWorker.getRegistration = () => new Promise(() => {});
  assert.deepEqual(await need('payOn')({ store: fakeStore(), fetchFn: fakeNet({ status: [ok(ST({ subs: 1 }))] }).fetchFn, userId: 'u-A', win: pw.win }), { on: null, subs: 1 });
});

test('payOn：服务器一直不回 → 4 秒就当问不到（「自动记账」那页要等它才画）', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let got = 'waiting';
  need('payOn')({ store: fakeStore(), fetchFn: () => new Promise(() => {}), userId: 'u-A', win: pushWin().win }).then((r) => { got = r; });
  await settle();
  t.mock.timers.tick(3999);
  await settle();
  assert.equal(got, 'waiting');
  t.mock.timers.tick(1);
  await settle();
  assert.equal(got, null);
});

// ---------------- 原始码 ----------------
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
test('remind-page.js：晚到的结果只在关页专用的小函数 toastClosed 里叫 toast.js 的 showToastLater（一次）；不直接叫 showToast、不自己叫 whenIdle；写「设置」不写「设定」', () => {
  const src = stripJs(read('../js/ui/remind-page.js'));
  assert.ok(src.length > 0);
  assert.equal(src.split('showToastLater(').length - 1, 1, 'showToastLater( 只出现一次');
  assert.ok(!/\bshowToast\(/.test(src), '不直接叫 showToast（会马上取代别处的「撤销」提示条）');
  assert.ok(!src.includes('whenIdle('), '不自己叫 whenIdle（排队交给 showToastLater）');
  const at = src.indexOf('function toastClosed(');
  assert.ok(at >= 0, '有关页专用的 toastClosed');
  const end = src.indexOf('\n}\n', at);
  assert.ok(end > at && src.slice(at, end).includes('showToastLater('), 'showToastLater 在 toastClosed 里');
  assert.ok(!read('../js/ui/remind-page.js').includes('设定'), 'remind-page.js（含注释）不写「设定」');
});

// ---------------- 设置页「提醒」区 ----------------
const sections = (root) => root.children.filter((c) => c instanceof FakeNode && c.tagName === 'SECTION');
const secHeader = (s) => { const hd = s.querySelector('.settings-header'); return hd ? hd.textContent : ''; };
const remindSec = (root) => sections(root).find((s) => secHeader(s) === TX.section);
async function mountWith(env, { session = S, owner = false, txs = [] } = {}) {
  const root = env.dom.mk('div');
  const meRoot = env.dom.mk('div');
  env.doc.body.append(root, meRoot);
  const view = mountSettings(root, fakeStore({ owner, txs }), { session, sync: null, meRoot, pockets: { mine: async () => ({ ok: true }) } });
  await settle();
  return Object.assign(root, { view });
}

test('设置页：「提醒」区排在自动记账后、分类前；一般人、站主、有自动记的账的人都只有一列「卡包到期提醒 ›」（按钮、有箭头、没有小字）', async (t) => {
  for (const o of [{}, { owner: true }, { txs: [{ id: 't1', kind: 'expense', via: 'tng' }] }]) {
    await withEnv(t, async (env) => {
      const root = await mountWith(env, o);
      assert.deepEqual(sections(root).map(secHeader), ['', '', TX.section, '分类', '数据', '关于']);
      const rows = remindSec(root).querySelectorAll('.inset-row');
      assert.equal(rows.length, 1);
      assert.deepEqual([rows[0].tagName, labelOf(rows[0]), rows[0].querySelectorAll('.inset-row-chevron').length, rows[0].querySelectorAll('.inset-row-detail').length], ['BUTTON', TX.row, 1, 0]);
      assert.equal(remindSec(root).querySelectorAll('.settings-footer').length, 0);
    });
  }
});

test('设置页：没登录（没 session）→ 没有「提醒」区', async (t) => {
  await withEnv(t, async (env) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const root = await mountWith(env, { session: null });
    assert.equal(warn.mock.callCount(), 0);
    assert.equal(remindSec(root), undefined);
  });
});

test('从设置打开卡包到期提醒（标题、返回「设置」、用设置页的 fetch）：在用自动记账的人才看得到「付款通知也会一起停」', async (t) => {
  for (const [o, want] of [[{ owner: true }, true], [{ txs: [{ id: 't1', kind: 'expense', via: 'tng' }] }, true], [{}, false]]) {
    await withEnv(t, async (env) => {
      env.fetchSpy.mock.mockImplementation(async (url, init) => (String(url) === URL_PS
        ? { status: 200, json: async () => ({ ...ON, ...(JSON.parse(init.body).topic === 'auto' && { topic: 'auto' }) }) }
        : { status: 503, json: async () => ({}) }));
      const phone = pushWin().win;
      const keep = Object.keys(phone).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
      for (const k of Object.keys(phone)) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: phone[k] });
      try {
        const root = await mountWith(env, o);
        fire(one(remindSec(root), '.inset-row'), 'click');
        assert.equal(depth(), 1, '推入一层');
        await settle();
        const pg = env.top();
        assert.deepEqual([one(pg, '.nav-page-title').textContent, one(pg, '.nav-back').textContent], [TX.title, TX.back]);
        assert.deepEqual([notes(pg).includes(TX.onNote), notes(pg).includes(TX.offBoth)], [true, want], JSON.stringify(o));
      } finally {
        for (const [k, d] of keep) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
      }
    });
  }
});

// ================ 关页后才做完 → 底部提示条 ================
// 页还开着 → 只有状态字（或重画）＋读屏，不出提示条；页已经关了才做完 → 等浮层都关了（nav.js whenIdle）才出提示条，
// 成功 4 秒（toast.js 预设）、失败 8 秒；关着时不念（提示条自己是 role="status"）、不重读 status。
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

const CAN_ASK = { permission: 'default', hasSub: false, ask: 'granted' };
const SAVED = { 'set-channel': [ok({ ok: true })] };
const REJECT = { unsubscribe: () => Promise.reject(new Error('测试：取消失败')) };
const CLOSED_CASES = [
  // [说明, 按什么, pushWin 选项, 开页的 status, push-sub 路由, 金钥, 按完马上换掉登录, 提示条, 几毫秒, 叫过什么（status 以外）]
  ['开好了', 'enable', CAN_ASK, ST(), { subscribe: [ok({ ok: true })], ...SAVED }, PUB, null, 'enabled', OK_MS, ['subscribe', 'set-channel', 'set-channel']],
  ['金钥没设好', 'enable', CAN_ASK, ST(), {}, '', null, 'noKey', FAIL_MS, []],
  ['订阅存不进', 'enable', CAN_ASK, ST(), { subscribe: [down] }, PUB, null, 'saveFail', FAIL_MS, ['subscribe']],
  ['选了不允许（denied）', 'enable', { ...CAN_ASK, ask: 'denied' }, ST(), {}, PUB, null, 'denied', FAIL_MS, []],
  ['没回答系统对话框（还是 default）→ 不说', 'enable', { ...CAN_ASK, ask: 'default' }, ST(), {}, PUB, null, null, 0, []],
  ['测试送出了', 'test', {}, ON, { test: [ok({ ok: true })] }, PUB, null, 'testSent', OK_MS, ['test']],
  ['测试太多次', 'test', {}, ON, { test: [{ status: 429, body: { error: 'x' } }] }, PUB, null, 'limited', FAIL_MS, ['test']],
  ['测试 404＋none', 'test', {}, ON, { test: [GONE_CASES[0][1]] }, PUB, null, 'testGone', FAIL_MS, ['test']],
  ['测试 410＋gone', 'test', {}, ON, { test: [GONE_CASES[1][1]] }, PUB, null, 'testGone', FAIL_MS, ['test']],
  ['测试 503', 'test', {}, ON, { test: [down] }, PUB, null, 'testFail', FAIL_MS, ['test']],
  ['测试时登录过期', 'test', {}, ON, {}, PUB, setInvalid, 'relogin', FAIL_MS, []],
  ['关好了', 'off', {}, ON, { unsubscribe: [ok({ ok: true })] }, PUB, null, 'disabled', OK_MS, ['unsubscribe']],
  ['关不掉（本机取消丢错）', 'off', REJECT, ON, { unsubscribe: [ok({ ok: true })] }, PUB, null, 'saveFail', FAIL_MS, ['unsubscribe']],
];
for (const [what, name, pwOpts, first, routes, publicKey, before, key, ms, later] of CLOSED_CASES) {
  test(`按了就关页：${what} → ${key ? `提示条 ${key}（${ms / 1000} 秒）` : '不出提示条'}；不重读、不念`, async (t) => {
    await withEnv(t, async (env) => {
      const pw = pushWin(pwOpts);
      const store = fakeStore();
      const net = fakeNet({ status: [ok(first)], ...routes }, pw.log);
      const pg = await open(env, { pw, net, store, publicKey });
      fire(act(pg, name), 'click');
      if (before) before(store); // 还在同一个点按里（送出前）
      popLayer();
      assert.equal(depth(), 0, '前提：页关了');
      assert.deepEqual(toastTexts(env), [], '还没做完，没有提示条');
      await settle();
      assert.deepEqual(net.keys(), ['status', ...later], '关着时不重读 status');
      assert.deepEqual(announced(), [], '不念');
      const cancels = name === 'off' || what === '测试 410＋gone' ? 1 : 0;
      assert.equal(count(pw.log, 'unsubscribe'), cancels, '关着时本机照样取消');
      if (key) expectToast(t, env, TX[key], ms, what);
      else assert.deepEqual(toastTexts(env), []);
      assert.deepEqual(net.unexpected, []);
    });
  });
}

test('关着时测试回 410＋gone → 先取消本机订阅、再出提示条：取消一直不回，拨到 999 毫秒还没有，1 秒到才出 testGone', async (t) => {
  await withEnv(t, async (env) => {
    const pw = pushWin({ unsubscribe: () => new Promise(() => {}) });
    const net = fakeNet({ status: [ok(ON)], test: [GONE_CASES[1][1]] }, pw.log);
    const pg = await open(env, { pw, net });
    fire(act(pg, 'test'), 'click');
    popLayer();
    await settle();
    assert.equal(count(pw.log, 'unsubscribe'), 1, '取消了本机订阅');
    t.mock.timers.tick(999);
    await settle();
    assert.deepEqual(toastTexts(env), [], '999 毫秒还没有');
    t.mock.timers.tick(1);
    await settle();
    expectToast(t, env, TX.testGone, FAIL_MS, '1 秒到才出');
  });
});

test('页开着时服务器先回来、重读 status 还没回就关页 → 也出提示条（enabled、disabled：4 秒；testGone：8 秒）；关掉失败那句已在页上说过 → 不再出', async (t) => {
  const cases = [
    ['开好了', CAN_ASK, ST(), { subscribe: [ok({ ok: true })], ...SAVED }, 'enable', 'enabled', OK_MS],
    ['关好了', {}, ON, { unsubscribe: [ok({ ok: true })] }, 'off', 'disabled', OK_MS],
    ['测试 410＋gone', {}, ON, { test: [GONE_CASES[1][1]] }, 'test', 'testGone', FAIL_MS],
    ['关掉失败（页上已说 saveFail）', REJECT, ON, { unsubscribe: [ok({ ok: true })] }, 'off', null, 0],
  ];
  for (const [what, pwOpts, first, routes, btn, key, ms] of cases) {
    await withEnv(t, async (env) => {
      const gate = deferred();
      const net = fakeNet({ status: [ok(first), () => gate.promise], ...routes });
      const pg = await open(env, { pw: pushWin(pwOpts), net });
      fire(act(pg, btn), 'click');
      await settle();
      assert.equal(net.of('status').length, 2, `${what}：前提：正在重读`);
      assert.deepEqual([toastTexts(env), announced()], [[], key ? [] : [TX.saveFail]], `${what}：页开着：没有提示条`);
      popLayer();
      gate.resolve({ status: 200, json: async () => NONE });
      await settle();
      assert.deepEqual(announced(), [], `${what}：关了不念`);
      if (key) expectToast(t, env, TX[key], ms, what);
      else assert.deepEqual(toastTexts(env), [], `${what}：已在页上说过，不出提示条`);
      assert.deepEqual(net.unexpected, [], what);
    });
  }
});

test('页开着时做完 → 只有页上的状态字（或重画），不出提示条；之后关页也不冒出来（开着时没有排队等关页）', async (t) => {
  const scenes = [
    ['开好了（重读）', CAN_ASK, { status: [ok(ST()), ok(ON)], subscribe: [ok({ ok: true })], ...SAVED }, 'enable', null],
    ['金钥没设好', CAN_ASK, { status: [ok(ST())] }, 'enable', TX.noKey, ''],
    ['测试送出了', {}, { status: [ok(ON)], test: [ok({ ok: true })] }, 'test', TX.testSent],
    ['测试 410＋gone（重读）', {}, { status: [ok(ON), ok(NONE)], test: [GONE_CASES[1][1]] }, 'test', TX.testGone],
    ['关好了（重读）', {}, { status: [ok(ON), ok(NONE)], unsubscribe: [ok({ ok: true })] }, 'off', null],
  ];
  for (const [what, pwOpts, routes, name, want, publicKey = PUB] of scenes) {
    await withEnv(t, async (env) => {
      // 前提——toast.js 现在没有提示条（它是模组单例；前面的测试留下一条的话，排队的会躲在它后面、这条就看不出来）
      let idle = false;
      whenToastIdle(() => { idle = true; });
      assert.equal(idle, true, `${what}：前提：没有前面测试留下的提示条`);
      const net = fakeNet(routes);
      const pg = await open(env, { pw: pushWin(pwOpts), net, publicKey });
      fire(act(pg, name), 'click');
      await settle();
      assert.deepEqual([msg(pg), toastTexts(env)], [want, []], `${what}：页开着不出提示条`);
      popLayer();
      await settle();
      assert.deepEqual(toastTexts(env), [], `${what}：关页后也不冒出来`);
      assert.deepEqual(net.unexpected, [], what);
    });
  }
});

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
// 开页、按测试（不放行）、关页；回放行的函数
async function testThenClose(env) {
  const gate = deferred();
  const net = fakeNet({ status: [ok(ON)], test: [() => gate.promise] });
  const pg = await open(env, { pw: pushWin(), net });
  fire(act(pg, 'test'), 'click');
  await settle();
  assert.deepEqual(net.keys(), ['status', 'test']);
  popLayer();
  return async () => { gate.resolve({ status: 200, json: async () => ({ ok: true }) }); await settle(); };
}
function extraLayer(env) {
  const el = env.dom.mk('div');
  env.doc.body.append(el);
  const layer = pushLayer({ element: el });
  assert.equal(depth(), 1, '前提：关页后又开了别的一层');
  return () => { layer.close(); el.remove(); assert.equal(depth(), 0); };
}

test('关页 → 又开了别的浮层 → 测试才回来 → 先不出提示条（排队，不会压在浮层底下）；那一层关掉才出、字对、不是 inert', async (t) => {
  await withEnv(t, async (env) => {
    const pass = await testThenClose(env);
    const closeOther = extraLayer(env);
    await pass();
    assert.deepEqual(toastTexts(env), [], '做完时还有浮层：先不出（排队）');
    closeOther();
    expectToast(t, env, TX.testSent, OK_MS, '那一层关掉才出');
    assert.deepEqual(announced(), [], '不念');
  });
});

test('关页 → 用户在别处删了一笔（带「撤销」的提示条）→ 测试结果才回来 → 撤销那条还在、按得到；它收起（4 秒）或按了撤销之后才出结果、也留 4 秒', async (t) => {
  for (const how of ['等它收起', '按撤销']) {
    await withEnv(t, async (env) => {
      const pass = await testThenClose(env);
      const undo = undoToast();
      await pass();
      assert.equal(currentText(env), UNDO, `${how}：结果回来了，撤销那条还在（没被换掉）`);
      const btn = one(currentToast(env), '.toast-action');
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
      t.mock.timers.tick(OK_MS - 1);
      assert.equal(currentText(env), TX.testSent, `${how}：结果留 4 秒`);
      t.mock.timers.tick(1);
      assert.equal(currentText(env), null, `${how}：4 秒收起`);
    });
  }
});

test('结果在排队（撤销那条还在）时又开了浮层 → 撤销那条收起、轮到结果时有浮层 → 不出；浮层关了才出', async (t) => {
  await withEnv(t, async (env) => {
    const pass = await testThenClose(env);
    undoToast();
    await pass();
    assert.equal(currentText(env), UNDO, '前提：结果在排队、撤销那条还在');
    const closeOther = extraLayer(env);
    t.mock.timers.tick(OK_MS); // 撤销那条到期收起 → 轮到结果，但有浮层
    await settle();
    assert.equal(currentText(env), null, '轮到时有浮层：不出（从头排）');
    closeOther();
    assert.equal(currentText(env), TX.testSent, '浮层关了才出');
    assert.equal(currentToast(env).inert, false, '不是 inert');
    t.mock.timers.tick(OK_MS);
    assert.equal(currentText(env), null);
  });
});

test('关页 → 重开这页（卡包、付款通知是同一个开关，开哪一页都算）→ 旧动作才做完 → 再关页：成功那句不说（新页可能已经改过）；失败那句照出；对照：开的是别的浮层 → 成功照出', async (t) => {
  // [动作, pushWin 选项(g), 开页的 status, push-sub 路由(g), 放行成功(g), 放行失败(g), 成功那句]
  const reply = (status) => ({ status, json: async () => (status === 200 ? { ok: true } : { error: 'x' }) });
  const actions = [
    ['enable', () => CAN_ASK, ST(), (g) => ({ subscribe: [() => g.promise], ...SAVED }), (g) => g.resolve(reply(200)), (g) => g.resolve(reply(503)), 'enabled'],
    ['off', (g) => ({ unsubscribe: () => g.promise.then((v) => { if (!v) throw new Error('测试：取消失败'); }) }), ON, () => ({ unsubscribe: [ok({ ok: true })] }),
      (g) => g.resolve(true), (g) => g.resolve(false), 'disabled'],
  ];
  for (const [name, pwOpts, first, routes, pass, fail, okKey] of actions) {
    for (const [how, again, success, want] of [
      ['重开同一页、成功', 'card_remind', true, null], ['开另一页、成功', 'auto', true, null],
      ['重开同一页、失败', 'card_remind', false, 'saveFail'], ['开的是别的浮层、成功', null, true, okKey],
    ]) {
      await withEnv(t, async (env) => {
        const k = `${name}｜${how}`;
        const g = deferred();
        const pw = pushWin(pwOpts(g));
        const net = fakeNet({ status: [ok(first)], ...routes(g) });
        const pg = await open(env, { pw, net });
        fire(act(pg, name), 'click');
        await settle();
        popLayer();
        let closeOther = popLayer;
        if (again) await open(env, { pw, net, topic: again });
        else closeOther = extraLayer(env);
        (success ? pass : fail)(g);
        await settle();
        assert.equal(currentText(env), null, `${k}：新的一层开着：先不出`);
        closeOther();
        await settle();
        assert.equal(depth(), 0, k);
        if (want) expectToast(t, env, TX[want], success ? OK_MS : FAIL_MS, k);
        else assert.deepEqual(toastTexts(env), [], `${k}：不说旧的成功`);
        assert.deepEqual(net.unexpected, [], k);
      });
    }
  }
});
