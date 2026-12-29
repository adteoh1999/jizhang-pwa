// 第 6 件 Task 5：个人页（身份卡、账号、Telegram、管理、登出、删号）＋设置页拆分
// （设计 §4.2、§4.3、附录 A；简报 .superpowers/sdd/2026-12-11-nav-theme/task-5-brief.md）。
// 画面的测试跑在最小的假 DOM 上（选择器、事件冒泡照 tests/appearance-page.test.js，多一个 before()），用真的 dom.js、icons.js、settings.js。
// localStorage 一律换成假的（换 globalThis.localStorage 的 getter，finally 还原）：不去碰 Node 自己的 localStorage（会印 ExperimentalWarning）。
// 设置页挂上时会开 setInterval（同步诊断每 5 秒）：一律用假计时器，测试结束不留计时器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as settingsMod from '../js/ui/settings.js';
import { OWNER_FLAG_KEY } from '../js/owner-check.js';
import { TG_STATUS_KEY } from '../js/tg-status.js';
import { depth, popLayer } from '../js/ui/nav.js';
import { glue } from '../js/ui/dom.js';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { color, parse, over, contrast } from './helpers/contrast.js';
import { plain } from './helpers/plain.js';

const { identityParts, meGroups, accountRows, adminRows, mountSettings, syncLabel, createSyncLabeler } = settingsMod;
// Task 5c 新增的纯函数：还没写之前是 undefined（测试照样载得进来，红在「功能缺失」，不是 import 失败）
const syncStatus = (...a) => {
  assert.equal(typeof settingsMod.syncStatus, 'function', 'settings.js 要 export syncStatus');
  return settingsMod.syncStatus(...a);
};
const autoRowState = (...a) => {
  assert.equal(typeof settingsMod.autoRowState, 'function', 'settings.js 要 export autoRowState');
  return settingsMod.autoRowState(...a);
};

const S = { user_id: 'u-A', email: 'me@x.com' };
const kinds = (rows) => rows.map((r) => r.kind);

// ---------------- 纯函数 ----------------
test("identityParts：'me@x.com' → { initial: 'M', email: 'me@x.com' }；没有邮箱 → initial ''", () => {
  assert.deepEqual(identityParts({ user_id: 'u-A', email: 'me@x.com' }), { initial: 'M', email: 'me@x.com' });
  assert.deepEqual(identityParts({ user_id: 'u-A', email: 'Zed@x.com' }), { initial: 'Z', email: 'Zed@x.com' });
  assert.deepEqual(identityParts({ user_id: 'u-A', email: '' }), { initial: '', email: '' });
  assert.deepEqual(identityParts({ user_id: 'u-A' }), { initial: '', email: '' });
  assert.deepEqual(identityParts(null), { initial: '', email: '' });
});

test("meGroups：PWA 已连接 → account ['sync']、telegram ['tg','tg-help','tg-unlink']、signout 有；Telegram → telegram ['tg','tg-unlink']、signout null", () => {
  const pwa = meGroups(accountRows(S, { platform: 'pwa', tg: { linked: true, label: '@zed' } }));
  assert.deepEqual(kinds(pwa.account), ['sync']);
  assert.deepEqual(kinds(pwa.telegram), ['tg', 'tg-help', 'tg-unlink']);
  assert.deepEqual(pwa.signout, { kind: 'signout', label: '登出' });
  assert.equal(pwa.telegram[0].detail, '@zed', '列物件原样交出（label、detail 不改）');
  const tg = meGroups(accountRows(S, { platform: 'telegram', tg: null }));
  assert.deepEqual(kinds(tg.account), ['sync']);
  assert.deepEqual(kinds(tg.telegram), ['tg', 'tg-unlink']);
  assert.equal(tg.signout, null);
  // 邮箱不进任何组（给身份卡用）
  for (const g of [pwa, tg]) assert.ok(![...g.account, ...g.telegram, g.signout].some((r) => r && r.kind === 'email'));
  // Telegram 那组照输入的顺序（不自己排）
  assert.deepEqual(kinds(meGroups([{ kind: 'tg-unlink' }, { kind: 'email' }, { kind: 'tg' }]).telegram), ['tg-unlink', 'tg']);
  assert.deepEqual(meGroups(accountRows(null)), { account: [], telegram: [], signout: null });
});

test('adminRows(true)：4 列，kind 顺序不变', () => {
  const rows = adminRows(true);
  assert.deepEqual(kinds(rows), ['invites', 'tg-setup', 'tg-status', 'tg-pause']);
  assert.deepEqual(rows.map((r) => r.label), ['邀请朋友', '设定', '检查', '暂停']);
  assert.deepEqual(adminRows(false), []);
});

test('「自动记账」那一列：站主一直有；朋友要开放了（或有钥匙）、而且有母版链接；右边写开着／关着／还没开，还没问到先空着', () => {
  const f = (can, state) => ({ can, state });
  for (const [name, o, want] of [
    ['站主、还没问到', { owner: true, flag: null, link: '' }, { show: true, detail: '' }],
    ['站主、开着、没有链接', { owner: true, flag: f(true, 'on'), link: '' }, { show: true, detail: '开着' }],
    ['名单里、还没设', { owner: false, flag: f(true, 'none'), link: 'x' }, { show: true, detail: '还没开' }],
    ['名单里、还没连上', { owner: false, flag: f(true, 'setup'), link: 'x' }, { show: true, detail: '还没开' }],
    ['拿出名单、钥匙还在', { owner: false, flag: f(false, 'off'), link: 'x' }, { show: true, detail: '关着' }],
    ['没开放', { owner: false, flag: f(false, 'none'), link: 'x' }, { show: false, detail: '还没开' }],
    ['名单里、没有链接', { owner: false, flag: f(true, 'none'), link: '' }, { show: false, detail: '还没开' }],
    ['没有快取', { owner: false, flag: null, link: 'x' }, { show: false, detail: '' }],
  ]) assert.deepEqual(autoRowState(o), want, name);
});

// ---- Task 5c：身份卡同步胶囊的字（syncStatus，只写状态、不写动作；用户 12-12 停点 1 答复） ----
const ST = (o = {}) => ({ state: 'idle', txPending: 0, pending: 0, errors: 0, txErrors: 0, ...o });
const STATUS_CASES = [
  [ST({ state: 'signed-out' }), '登录过期了', 'alert'],
  [ST({ state: 'stale' }), '账号已更换', 'alert'],
  [ST({ state: 'other-owner' }), '账本属于另一个账号', 'alert'],
  [ST({ state: 'unclaimed' }), '还没开始同步', 'wait'],
  [ST({ state: 'stopped' }), '同步已停止', 'wait'],
  [ST({ errors: 3, txErrors: 2 }), '有 2 笔没同步成功', 'alert'],
  [ST({ errors: 1, txErrors: 0 }), '有资料没同步成功', 'alert'],
  [ST({ state: 'offline' }), '离线', 'wait'],
  [ST({ state: 'offline', txPending: 3, pending: 3 }), '离线 · 待上传 3 笔', 'wait'],
  [ST({ state: 'error' }), '暂时连不上', 'wait'],
  [ST({ state: 'error', txPending: 2, pending: 5 }), '暂时连不上 · 待上传 2 笔', 'wait'],
  [ST({ state: 'syncing', txPending: 1, pending: 1 }), '待上传 1 笔', 'wait'],   // 未满 1 秒：照目前笔数
  [ST({ txPending: 4, pending: 4 }), '待上传 4 笔', 'wait'],
  [ST({ pending: 2 }), '待上传', 'wait'],
  [ST(), '已同步', 'ok'],
];

test('syncStatus：每种状态的字与 tone（已同步＝ok；登录过期、账号已更换、属于另一个账号、没同步成功＝alert；其余＝wait）', () => {
  for (const [st, text, tone] of STATUS_CASES) assert.deepEqual(syncStatus(st), { text, tone }, JSON.stringify(st));
  assert.deepEqual(syncStatus(ST({ state: 'syncing', txPending: 1, pending: 1 }), { showSyncing: true }), { text: '同步中…', tone: 'wait' }, '满 1 秒的同步中');
  assert.deepEqual(syncStatus(ST(), { showSyncing: true }), { text: '已同步', tone: 'ok' }, '不是同步中：showSyncing 不影响');
});

test('syncStatus：优先顺序同 syncLabel（登录过期 → 账号已更换 → 另一个账号 → 还没开始 → 已停止 → 没同步成功 → 离线 → 连不上 → 同步中 → 笔数）；「N 笔」只数账目', () => {
  assert.equal(syncStatus(ST({ state: 'signed-out', errors: 2, txErrors: 2 })).text, '登录过期了');
  assert.equal(syncStatus(ST({ state: 'stale', errors: 2, txErrors: 2 })).text, '账号已更换');
  assert.equal(syncStatus(ST({ state: 'unclaimed', errors: 1, txErrors: 1 })).text, '还没开始同步');
  assert.equal(syncStatus(ST({ state: 'stopped', errors: 1, txErrors: 1 })).text, '同步已停止');
  assert.equal(syncStatus(ST({ state: 'offline', errors: 1, txErrors: 1, txPending: 3 })).text, '有 1 笔没同步成功');
  assert.equal(syncStatus(ST({ state: 'syncing', errors: 1, txErrors: 0 }), { showSyncing: true }).text, '有资料没同步成功');
  assert.equal(syncStatus(ST({ state: 'offline', txPending: 0, pending: 7 })).text, '离线', '分类等待上传不算笔数（同 syncLabel）');
});

test('syncStatus：只写状态、不写动作的字（同步列的「· 重新登录」「· 重新整理」「· 开始」「稍后重试」都不出现）', () => {
  for (const [st] of [...STATUS_CASES, [ST({ state: 'syncing' })]]) {
    for (const opt of [{}, { showSyncing: true }]) {
      const { text } = syncStatus(st, opt);
      for (const verb of ['重新登录', '重新整理', '· 开始', '稍后重试', '无法同步']) assert.ok(!text.includes(verb), `「${text}」含「${verb}」`);
    }
  }
});

test('createSyncLabeler.status：跟 label 同一个计时——同步中未满 1 秒保留上一个胶囊字，满 1 秒两边一起「同步中…」；只叫 status 也会计时，离开同步中就清掉', () => {
  const timers = new Map();
  let seq = 0;
  let slow = 0;
  const lab = createSyncLabeler({
    setTimer: (fn, ms) => { timers.set(++seq, { fn, ms }); return seq; },
    clearTimer: (id) => timers.delete(id),
    onSlow: () => slow++,
  });
  assert.equal(typeof lab.status, 'function', 'createSyncLabeler 要多一个 status()');
  const err = ST({ state: 'error', txPending: 1, pending: 1 });
  const syncing = ST({ state: 'syncing', txPending: 1, pending: 1 });
  assert.equal(lab.label(err).text, '稍后重试 · 待上传 1 笔', 'label 照旧');
  assert.deepEqual(lab.status(err), { text: '暂时连不上 · 待上传 1 笔', tone: 'wait' });
  // 同一轮重画：先 label 再 status
  assert.equal(lab.label(syncing).text, '稍后重试 · 待上传 1 笔');
  assert.deepEqual(lab.status(syncing), { text: '暂时连不上 · 待上传 1 笔', tone: 'wait' }, '未满 1 秒：保留上一个胶囊字');
  assert.equal(timers.size, 1, '两边共用一个计时');
  const [[, tm]] = [...timers];
  assert.equal(tm.ms, 1000);
  tm.fn();
  assert.equal(slow, 1);
  assert.equal(lab.label(syncing).text, '同步中…');
  assert.deepEqual(lab.status(syncing), { text: '同步中…', tone: 'wait' });
  assert.deepEqual(lab.status(ST()), { text: '已同步', tone: 'ok' });
  timers.clear();
  lab.status(syncing);
  assert.equal(timers.size, 1, '只叫 status 也开计时');
  lab.status(ST());
  assert.equal(timers.size, 0, '离开同步中就清掉');
  lab.status(syncing);
  lab.dispose();
  assert.equal(timers.size, 0, 'dispose 清掉');
  // 第一次就在同步中（还没有上一个字）：未满 1 秒照目前笔数
  const fresh = createSyncLabeler({ setTimer: () => 1, clearTimer: () => {} });
  assert.deepEqual(fresh.status(syncing), { text: '待上传 1 笔', tone: 'wait' });
});

// ---------------- 假 DOM（照 tests/appearance-page.test.js） ----------------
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
  let made = 0; // 建了几个元素（「动任何 DOM 之前就丢错」用）
  const mk = (tag) => {
    made += 1;
    const el = new FakeNode();
    let cls = [];
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [], parent: null, listeners: [], inert: false, disabled: false,
      dataset: {},
      style: { setProperty(k, v) { this[k] = String(v); }, removeProperty(k) { delete this[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); },
      getAttribute(k) { return has(el.attrs, k) ? el.attrs[k] : null; },
      hasAttribute(k) { return has(el.attrs, k); },
      removeAttribute(k) { delete el.attrs[k]; },
      append(...cs) { for (const c of cs) adopt(el, c, el.children.length); },
      appendChild(c) { el.append(c); return c; },
      prepend(...cs) { cs.forEach((c, i) => adopt(el, c, i)); },
      // 同真的 DOM：没有父元素时什么都不做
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
      focus() { if (el.isConnected) doc.activeElement = el; },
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
  return { doc, mk, created: () => made };
}

function fakeWindow() {
  const on = [];
  return {
    addEventListener(type, fn) { on.push({ type, fn }); },
    removeEventListener(type, fn) { const i = on.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) on.splice(i, 1); },
    dispatchEvent(e) { for (const l of [...on]) if (l.type === e.type) l.fn(e); return true; },
    count: (type) => on.filter((l) => l.type === type).length,
  };
}

// owner：站主快取（24 小时内问过 → enter() 不问服务器）；tg：Telegram 状态快取（没有 checkedAt → enter() 会问服务器）。
// session 也放进 meta（getValidSession、loadSession 读的），token 一小时后才到期（不会去换新）
function fakeStore({ owner, tg, session }) {
  const meta = new Map();
  if (owner !== null) meta.set(OWNER_FLAG_KEY, { userId: 'u-A', value: owner, checkedAt: Date.now() });
  if (tg) meta.set(TG_STATUS_KEY, { userId: 'u-A', ...tg });
  if (session) meta.set('session', { access_token: 'tok-A', refresh_token: 'ref-A', expires_at: Date.now() + 3600_000, ...session });
  return {
    meta,
    getMeta: async (k) => meta.get(k) ?? null,
    setMeta: async (k, v) => { meta.set(k, v); return v; },
    keywords: () => [],
    myPhoto: () => null,
    transactions: () => [],
    categoryById: () => undefined,
    subscribe: () => () => {},
  };
}

const DIAG = { lastRunAt: null, lastResult: null, lastAdopted: 0, failures: 0, runningSince: null };
function fakeSync(st) {
  const subs = [];
  let cur = st;
  return {
    status: () => cur,
    diagnostics: () => DIAG,
    subscribe: (fn) => { subs.push(fn); return () => {}; },
    stop() {},
    set(next) { cur = next; for (const fn of [...subs]) fn(); },
  };
}

const flush = () => new Promise((r) => setImmediate(r));
const IDLE = { state: 'idle', txPending: 2, pending: 2, errors: 0, txErrors: 0 };

/**
 * 照 app.js 搭两页（各自一个 .screen：大标题＋.screen-content），挂设置页，等快取读完再跑 fn。
 * owner：站主快取（null＝没有快取）；tg：Telegram 状态快取；telegram：Telegram 环境（null＝PWA）。
 */
async function withPages(t, { owner = true, tg = { linked: true, label: '@zed' }, telegram = null, st = IDLE, session = S, mount: autoMount = true } = {}, fn) {
  const keys = ['document', 'Node', 'window', 'localStorage'];
  const keep = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const dom = fakeDom();
  const win = fakeWindow();
  const storage = new Map();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.window = win;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, get: () => ({ getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => { storage.set(k, String(v)); } }),
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  // 设置页把快取读取、重建的错误 catch 成 console.warn：有印就是画坏了（不然测试会悄悄过）
  const warns = [];
  const warnSpy = t.mock.method(console, 'warn', (...a) => { warns.push(a.join(' ')); });
  try {
    const page = (title) => {
      const s = dom.mk('section');
      s.className = 'screen';
      const h1 = dom.mk('h1');
      h1.className = 'large-title';
      h1.textContent = title;
      const content = dom.mk('div');
      content.className = 'screen-content';
      s.append(h1, content);
      dom.doc.body.append(s);
      return { screen: s, title: h1, content };
    };
    const set = page('设置');
    const me = page('个人');
    const sync = fakeSync(st);
    const store = fakeStore({ owner, tg, session });
    // mount(extra)：照 app.js 挂（extra 盖掉个别选项）；mount: false 时交给测试自己挂
    const asked = { n: 0 }; // 问了几次自己的照片
    const mount = (extra = {}) => mountSettings(set.content, store, { session, sync, telegram, meRoot: me.content, pockets: { mine: async () => { asked.n += 1; return { ok: true }; } }, ...extra });
    let api = null;
    if (autoMount) {
      api = mount();
      await flush();
    }
    await fn({ dom, win, store, root: set.content, meRoot: me.content, sync, api, mount, asked });
    assert.deepEqual(warns, [], '挂载、重建都没有出错');
  } finally {
    warnSpy.mock.restore();
    t.mock.timers.reset();
    for (const k of keys) {
      if (keep[k]) Object.defineProperty(globalThis, k, keep[k]);
      else delete globalThis[k];
    }
  }
}

const sections = (root) => root.children.filter((c) => c instanceof FakeNode && c.tagName === 'SECTION');
const headerOf = (sec) => { const hd = sec.querySelector('.settings-header'); return hd ? hd.textContent : ''; };
const sectionNamed = (root, title) => {
  const found = sections(root).filter((s) => headerOf(s) === title);
  assert.equal(found.length, 1, `「${title}」区要刚好一个（现在 ${found.length} 个）`);
  return found[0];
};
const autoSec = (root) => sections(root)[1]; // 没有标题（图 01）：外观下面那一区
const labels = (root) => root.querySelectorAll('.inset-row-label').map((l) => l.textContent);
const one = (root, sel) => {
  const found = root.querySelectorAll(sel);
  assert.equal(found.length, 1, `${sel} 要刚好一个（现在 ${found.length} 个）`);
  return found[0];
};
// 同步列有两个（普通列、按钮），一次只显示一个
const shownSyncText = (meRoot) => {
  const rows = meRoot.querySelectorAll('.sync-row').filter((r) => !r.hidden);
  assert.equal(rows.length, 1, '同步列一次只显示一个');
  return one(rows[0], '.inset-row-detail').textContent;
};

// 身份卡的胶囊（Task 5c）：同步胶囊 data-chip="sync"、Telegram 胶囊 data-chip="tg"；字在 .me-chip-text
const TG_ENV = { platform: 'ios', version: '9.1', webApp: {} };
const chipOf = (meRoot, kind) => one(one(meRoot, '.me-card'), `.me-chip[data-chip="${kind}"]`);
const chipText = (chip) => one(chip, '.me-chip-text').textContent;
const shownChips = (meRoot) => one(meRoot, '.me-card').querySelectorAll('.me-chip').filter((c) => !c.hidden).map(chipText);

// ---------------- 个人页 ----------------
// Task 5c（停点 1 用户答复：第二行只写状态、不写动作）：原本「第二行跟同步列的字一样」改成同步胶囊＝syncStatus、同步列照旧＝syncLabel
test('个人页：没有「邮箱」那一列；同步胶囊＝syncStatus 的字（只写状态）、同步列照旧＝syncLabel 的字，状态变了两边一起变', async (t) => {
  for (const telegram of [null, TG_ENV]) {
    await withPages(t, { telegram }, ({ meRoot, sync }) => {
      const tag = telegram ? 'Telegram' : 'PWA';
      assert.ok(!labels(meRoot).includes('邮箱'), `${tag}：没有「邮箱」那一列`);
      const card = one(meRoot, '.me-card');
      assert.equal(meRoot.children[0], card, `${tag}：身份卡在最上面`);
      const avatar = one(card, '.me-avatar');
      assert.equal(avatar.textContent, 'M', `${tag}：头像放邮箱第一个字（大写）`);
      assert.equal(avatar.getAttribute('aria-hidden'), 'true', `${tag}：头像不念`);
      assert.equal(one(card, '.me-card-email').textContent, 'me@x.com');
      assert.equal(card.querySelectorAll('.me-card-sync').length, 0, `${tag}：原本跟同步列同字的第二行拿掉`);
      const chip = chipOf(meRoot, 'sync');
      assert.equal(chip.hidden, false);
      // 一开始（IDLE：待上传 2 笔）
      assert.equal(shownSyncText(meRoot), syncLabel(IDLE).text, `${tag}：同步列是 syncLabel 的字`);
      assert.equal(chipText(chip), syncStatus(IDLE).text, `${tag}：胶囊是 syncStatus 的字`);
      assert.equal(chip.getAttribute('data-tone'), syncStatus(IDLE).tone);
      // 状态变了 → 两边一起变；同步列字与可按行为照旧（登录过期、还没开始同步时同步列是按钮）
      const cases = [
        [{ ...IDLE, state: 'signed-out' }, '登录已过期 · 重新登录', true, '登录过期了', 'alert'],
        [{ ...IDLE, state: 'unclaimed' }, '尚未开始同步 · 开始', true, '还没开始同步', 'wait'],
        [{ ...IDLE, errors: 1, txErrors: 1 }, '有 1 笔无法同步', true, '有 1 笔没同步成功', 'alert'],
        [{ ...IDLE, state: 'error', txPending: 0, pending: 0 }, '稍后重试', false, '暂时连不上', 'wait'],
        [{ ...IDLE, state: 'offline', txPending: 0, pending: 0 }, '离线', false, '离线', 'wait'],
        [{ ...IDLE, txPending: 0, pending: 0 }, '已同步', false, '已同步', 'ok'],
      ];
      for (const [st, rowText, rowIsButton, text, tone] of cases) {
        sync.set(st);
        assert.equal(shownSyncText(meRoot), rowText, `${tag} ${st.state}：同步列照旧`);
        const shownRow = meRoot.querySelectorAll('.sync-row').find((r) => !r.hidden);
        assert.equal(shownRow.tagName === 'BUTTON', rowIsButton, `${tag} ${st.state}：同步列可不可按照旧`);
        assert.equal(chipText(chip), text, `${tag} ${st.state}：胶囊字`);
        assert.equal(chip.getAttribute('data-tone'), tone, `${tag} ${st.state}：胶囊圆点`);
      }
    });
  }
  // 没有邮箱：头像不放字
  await withPages(t, { session: { user_id: 'u-A' } }, ({ meRoot }) => {
    assert.equal(one(meRoot, '.me-avatar').textContent, '');
    assert.ok(!labels(meRoot).includes('邮箱'));
  });
});

// ---------------- 停点 1 修正：身份卡「登录邮箱」小字＋状态胶囊（Task 5c，简报 5c-1～3、7；样图 docs/nav-theme/tools/mock.js:188-191） ----------------
test('身份卡：头像右边上「登录邮箱」小字、下邮箱；卡片下方一排胶囊（排在文字栏后面、卡片最后一个）', async (t) => {
  for (const telegram of [null, TG_ENV]) {
    await withPages(t, { telegram }, ({ meRoot }) => {
      const tag = telegram ? 'Telegram' : 'PWA';
      const card = one(meRoot, '.me-card');
      const text = one(card, '.me-card-text');
      assert.deepEqual(text.children.map((c) => [c.tagName, c.className, c.textContent]),
        [['P', 'me-card-label', '登录邮箱'], ['P', 'me-card-email', 'me@x.com']], `${tag}：小字在上、邮箱在下`);
      const box = one(card, '.me-chips');
      assert.deepEqual(card.children.map((c) => c.className), ['me-photo', 'me-card-text', 'me-chips'], `${tag}：头像、文字栏、胶囊排`);
      assert.equal(one(card, '.me-photo button').getAttribute('aria-label'), '放张照片', `${tag}：圆圈是一颗按钮`);
      assert.equal(box.children.length, 2, `${tag}：两颗胶囊（同步、Telegram）`);
      assert.deepEqual(box.children.map((c) => c.getAttribute('data-chip')), ['sync', 'tg'], `${tag}：同步在前`);
    });
  }
});

test('Telegram 胶囊：跟「解除 Telegram 连接」那列同一份资料——已连接才显示「Telegram 已连接」（绿点 ok）；没连接、还没读到都不显示', async (t) => {
  await withPages(t, { tg: { linked: true, label: '@zed' } }, ({ meRoot }) => {
    assert.ok(labels(meRoot).includes('解除 Telegram 连接'), '前提：同一份资料让「解除 Telegram 连接」出现');
    const tg = chipOf(meRoot, 'tg');
    assert.equal(tg.hidden, false);
    assert.equal(chipText(tg), 'Telegram 已连接');
    assert.equal(tg.getAttribute('data-tone'), 'ok');
    assert.deepEqual(shownChips(meRoot), [syncStatus(IDLE).text, 'Telegram 已连接'], '同一排、同步在前');
    assert.equal(one(meRoot, '.me-chips').hidden, false);
  });
  await withPages(t, { tg: { linked: false } }, ({ meRoot }) => {
    assert.ok(!labels(meRoot).includes('解除 Telegram 连接'), '前提：资料说没连接');
    assert.equal(chipOf(meRoot, 'tg').hidden, true, '没连接：不显示');
    assert.deepEqual(shownChips(meRoot), [syncStatus(IDLE).text]);
  });
  // 还没读到（没有快取、没叫 enter()）：PWA 与 Telegram 都不显示（Telegram 的「解除连接」那列一直在，但资料还没读到）
  for (const telegram of [null, TG_ENV]) {
    await withPages(t, { tg: null, telegram }, ({ meRoot }) => {
      assert.equal(chipOf(meRoot, 'tg').hidden, true, `${telegram ? 'Telegram' : 'PWA'}：还没读到不显示`);
    });
  }
  // Telegram 里读到已连接 → 显示
  await withPages(t, { tg: { linked: true, label: '@zed' }, telegram: TG_ENV }, ({ meRoot }) => {
    assert.equal(chipOf(meRoot, 'tg').hidden, false);
  });
});

test('Telegram 胶囊：已连接 → 服务器说没连接（enter() 重建账号区）时跟着藏起来；fetch 换成假的，绝不连网', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('tg-link')) return { status: 200, json: async () => ({ linked: false }) };
    if (String(url).includes('auto-key')) return { status: 200, json: async () => ({ state: 'off' }) };
    throw new Error(`测试没准备这个网址：${url}`);
  });
  await withPages(t, {}, async ({ meRoot, api, asked }) => {
    assert.equal(chipOf(meRoot, 'tg').hidden, false, '前提：快取已连接');
    const before = asked.n;
    await api.enter();
    await flush();
    assert.equal(asked.n, before + 1, '自己的照片也问一次（v5.3：别的手机可能换过）');
    assert.ok(!labels(meRoot).includes('解除 Telegram 连接'), '前提：解除连接那列没了');
    assert.equal(chipOf(meRoot, 'tg').hidden, true);
  });
});

test('胶囊不能按：不是 button／a、没有 role、tabindex、aria-live、点按监听、pressable；圆点 aria-hidden；身份卡本身也不能按', async (t) => {
  await withPages(t, {}, ({ meRoot }) => {
    const card = one(meRoot, '.me-card');
    assert.equal(card.querySelectorAll('.me-chip').length, 2, '前提：两颗胶囊都在（不然下面的检查会空过）');
    const face = one(card, '.me-photo');   // v5.3：左边的头像可以按（换照片），卡片其他地方照旧不能按
    for (const el of [card, ...card.querySelectorAll('*')].filter((e) => !face.contains(e))) {
      const name = `${el.tagName}.${el.className}`;
      assert.ok(!['BUTTON', 'A', 'INPUT'].includes(el.tagName), name);
      for (const a of ['role', 'tabindex', 'aria-live', 'aria-atomic']) assert.equal(el.getAttribute(a), null, `${name} 不设 ${a}`);
      assert.deepEqual(el.listeners, [], `${name} 不挂监听`);
      assert.ok(!el.classList.contains('pressable'), `${name} 没有按压样式`);
    }
    for (const c of card.querySelectorAll('.me-chip')) {
      assert.equal(c.tagName, 'SPAN');
      assert.equal(one(c, '.me-chip-dot').getAttribute('aria-hidden'), 'true', '圆点不念，靠字表达状态');
      assert.equal(one(c, '.me-chip-dot').textContent, '', '圆点没有字');
    }
  });
});

// 读屏照文件顺序念：跳过 aria-hidden、hidden 的子树
const spoken = (el) => {
  if (!(el instanceof FakeNode)) return [String(el)].filter((s) => s.trim());
  if (el.getAttribute('aria-hidden') === 'true' || el.hidden) return [];
  return el.children.flatMap(spoken);
};
test('身份卡读屏顺序：「登录邮箱」→ 邮箱 → 同步状态 → Telegram 已连接（头像、圆点不念；没连接就没有最后一句）', async (t) => {
  await withPages(t, {}, ({ meRoot }) => {
    assert.deepEqual(spoken(one(meRoot, '.me-card')), ['登录邮箱', 'me@x.com', syncStatus(IDLE).text, 'Telegram 已连接']);
  });
  await withPages(t, { tg: { linked: false } }, ({ meRoot, sync }) => {
    sync.set({ ...IDLE, txPending: 0, pending: 0 });
    assert.deepEqual(spoken(one(meRoot, '.me-card')), ['登录邮箱', 'me@x.com', '已同步']);
  });
});

test('同步胶囊跟同步列同一个计时：同步中未满 1 秒两边都保留上一个字，满 1 秒一起「同步中…」', async (t) => {
  await withPages(t, { st: { ...IDLE, state: 'error', txPending: 1, pending: 1 } }, ({ meRoot, sync }) => {
    const chip = chipOf(meRoot, 'sync');
    assert.equal(chipText(chip), '暂时连不上 · 待上传 1 笔');
    sync.set({ ...IDLE, state: 'syncing', txPending: 1, pending: 1 });
    assert.equal(shownSyncText(meRoot), '稍后重试 · 待上传 1 笔', '同步列未满 1 秒照旧');
    assert.equal(chipText(chip), '暂时连不上 · 待上传 1 笔', '胶囊未满 1 秒照旧');
    t.mock.timers.tick(1000);
    assert.equal(shownSyncText(meRoot), '同步中…');
    assert.equal(chipText(chip), '同步中…');
    assert.equal(chip.getAttribute('data-tone'), 'wait');
  });
});

test('个人页：由上到下＝身份卡、账号、Telegram、管理、登出、删除账号；Telegram 里没有登出', async (t) => {
  await withPages(t, {}, ({ meRoot }) => {
    assert.equal(meRoot.children[0], one(meRoot, '.me-card'), '身份卡在最上面');
    const secs = sections(meRoot);
    assert.deepEqual(secs.map(headerOf), ['账号', 'Telegram', '管理', '', '']);
    assert.deepEqual(labels(secs[0]), ['同步', '同步']);   // 普通列、按钮（一次只显示一个）
    assert.ok(secs[0].querySelector('.sync-diag'), '同步列下面的诊断小字照旧');
    assert.deepEqual(labels(secs[1]), ['Telegram', '在 Telegram 记账', '解除 Telegram 连接']);
    assert.deepEqual(labels(secs[3]), ['登出']);
    assert.deepEqual(labels(secs[4]), ['删除账号和全部数据']);
    for (const s of [secs[3], secs[4]]) assert.equal(one(s, 'button').className, 'inset-row is-destructive');
  });
  await withPages(t, { telegram: { platform: 'ios', version: '9.1', webApp: {} } }, ({ meRoot }) => {
    const secs = sections(meRoot);
    assert.deepEqual(secs.map(headerOf), ['账号', 'Telegram', '管理', '']);
    assert.deepEqual(labels(secs[1]), ['Telegram', '解除连接']);
    assert.deepEqual(labels(secs[3]), ['删除账号和全部数据']);
    assert.ok(!labels(meRoot).includes('登出'));
  });
});

test('个人页：管理区标题「管理」、小字「只有管理的人看得到这一区。」、列「邀请朋友」（小字「邀请码」）、「Telegram bot」；不是管理的人 → 管理区与设置页的自动记账区都藏起来', async (t) => {
  await withPages(t, { owner: true }, ({ root, meRoot }) => {
    const admin = sectionNamed(meRoot, '管理');
    assert.equal(admin.hidden, false);
    assert.equal(one(admin, '.settings-footer').textContent, '只有管理的人看得到这一区。');
    const rows = admin.querySelectorAll('.inset-row');
    assert.deepEqual(rows.map((r) => one(r, '.inset-row-label').textContent), ['邀请朋友', 'Telegram bot']);
    for (const r of rows) {
      assert.equal(r.tagName, 'BUTTON');
      assert.equal(r.querySelectorAll('.inset-row-chevron').length, 1, '推入子页面的列有 ›');
    }
    assert.equal(one(rows[0], '.inset-row-detail').textContent, '邀请码');
    assert.equal(rows[1].querySelectorAll('.inset-row-detail').length, 0);
    // 三列 bot 动作不画在这两页（Task 6 的子页面）；自动记账那列画在设置页
    for (const gone of ['设定', '检查', '暂停', '自动记账']) assert.ok(!labels(meRoot).includes(gone), gone);
    const auto = autoSec(root);
    assert.equal(auto.hidden, false);
    assert.deepEqual(labels(auto), ['自动记账'], '两列合成一列');
    assert.equal(auto.querySelectorAll('.inset-row-chevron').length, 1);
    assert.equal(one(auto, '.settings-footer').textContent, '用 TNG、Apple Pay 付完钱，账自己记好。');
  });
  for (const owner of [false, null]) {
    await withPages(t, { owner }, ({ root, meRoot }) => {
      assert.equal(sectionNamed(meRoot, '管理').hidden, true, `owner ${owner}：管理区藏起来`);
      assert.equal(autoSec(root).hidden, true, `owner ${owner}：自动记账区藏起来`);
    });
  }
});

test('设置页：字很大时照词换行，不剩一个字（用户 12-28 第 5 样）：每一列的名字、底下的小字、关键词个数', async (t) => {
  await withPages(t, { mount: false }, async ({ root, mount, store }) => {
    store.keywords = () => Array(8).fill({});
    mount({ aiNote: { consent: async () => true, setConsent: async () => {} } }); await flush();
    const raw = (el) => el.children.flatMap((c) => (typeof c === 'string' ? [c] : raw(c)));
    const texts = ['.inset-row-label', '.settings-footer', '.inset-row-detail'].flatMap((s) => root.querySelectorAll(s).flatMap(raw));
    for (const want of ['卡包到期提醒', '认不出时问 AI', '外观', '环境', '8 个']) assert.ok(texts.map(plain).includes(want), want);
    assert.ok(texts.some((x) => plain(x).startsWith('账本先存在')) && texts.some((x) => plain(x).startsWith('AI 记账认不出')));
    assert.deepEqual(texts.filter((x) => x !== glue(plain(x))).map(plain), []);
    const drop = root.querySelectorAll('.inset-row').filter((r) => r.className === 'inset-row has-long-detail is-drop' && r.querySelectorAll('.is-end .inset-row-chevron').length === 1);
    assert.deepEqual(drop.map((r) => one(r, '.inset-row-label').textContent), ['外观', '自动记账', '关键词'], '右边有字的列：放不下就整块换到下一行');
  });
});

test('设置页：区的顺序＝外观、自动记账、提醒、分类、数据、关于；没有账号、登出、删除账号', async (t) => {
  await withPages(t, { owner: true }, ({ root }) => {
    const secs = sections(root);
    assert.deepEqual(secs.map(headerOf), ['', '', '提醒', '分类', '数据', '关于']);
    assert.deepEqual(labels(secs[0]), ['外观']);
    const [look, auto] = [secs[0], secs[1]].map((s) => s.querySelectorAll('.inset-row')[0]);
    assert.deepEqual([look.className, auto.className], Array(2).fill('inset-row has-long-detail is-drop'), '外观跟自动记账一样：放不下就把右边换到下一行');
    assert.equal(look.querySelectorAll('.is-end .inset-row-chevron').length, 1, '› 跟右边的字一起换');
    assert.deepEqual(labels(root), ['外观', '自动记账', '卡包到期提醒', '管理分类', '关键词', '导出 CSV', '导入 CSV', '版本', '环境', '隐私说明']);
    for (const gone of ['账号', 'Telegram', '管理']) assert.ok(!secs.map(headerOf).includes(gone), gone);
    assert.equal(root.querySelectorAll('.sync-row').length, 0, '没有同步列');
    assert.equal(root.querySelectorAll('.me-card').length, 0, '没有身份卡');
  });
});

// 子页面开页会问 auto-key、push-sub：全域 fetch 换成假的，绝不连网；推入的层在结束前全部关掉（nav 的堆叠是模组状态）。
test('设置「自动记账」：按了推入那一页，关掉以后右边跟着变；［用机器人写一句］交给 app.js 的 openAi；进设置会问一次状态', async (t) => {
  const calls = [];
  let st = { state: 'off', can: true };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const name = String(url).split('/').pop();
    calls.push(`${name}:${JSON.parse(init.body).action}`);
    if (name === 'auto-key') return { status: 200, json: async () => st };
    if (name === 'push-sub') return { status: 200, json: async () => ({ channel: null, tg: true, device: 'none', subs: 0, topic: 'auto' }) };
    return { status: 200, json: async () => ({ linked: false }) }; // tg-link、invites
  });
  const keepRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  globalThis.requestAnimationFrame = () => 0;
  const click = (el) => { for (const l of [...el.listeners]) if (l.type === 'click') l.fn({ type: 'click', target: el, preventDefault() {} }); };
  const wait = async () => { for (let i = 0; i < 40; i += 1) await flush(); };
  const top = (dom) => dom.doc.body.querySelectorAll('.nav-page').at(-1);
  const press = (dom, text) => click(top(dom).querySelectorAll('button').find((x) => x.textContent.includes(text)));
  try {
    await withPages(t, { owner: true, mount: false }, async ({ dom, root, mount, store }) => {
      try {
        await store.setMeta('autoFlag', { userId: 'u-A', can: true, state: 'off', checkedAt: 0 }); // 昨天以前问的
        let ai = 0;
        const api = mount({ openAi: () => { ai += 1; } });
        await flush();
        const row = () => autoSec(root).querySelector('.inset-row');
        assert.equal(row().textContent, '自动记账关着', '先照快取画');
        assert.ok(one(row(), '.inset-row-detail.is-end .inset-row-chevron'), '› 跟右边的字一起');
        await api.enter(); await wait();
        assert.equal(calls.filter((c) => c === 'auto-key:status').length, 1);
        assert.equal(row().textContent, '自动记账还没开');
        st = { state: 'on', can: true, tested_at: '2026-12-01T00:00:00Z', seen_at: new Date().toISOString(), paused: null, today: {}, ai_ok: {} };
        click(row()); await wait();
        assert.equal(depth(), 1);
        assert.equal(one(top(dom), '.nav-page-title').textContent, '自动记账');
        popLayer(); await wait();
        assert.equal(row().textContent, '自动记账开着', '关掉那页就跟着变，不用离开设置再回来');
        click(row()); await wait();
        press(dom, '没记到？'); await wait();
        press(dom, '用机器人写一句');
        assert.deepEqual([ai, depth()], [1, 0]);
        assert.ok(calls.every((c) => !/create|reset|pause|revoke/.test(c)), calls.join('、'));
      } finally {
        for (let i = 0; i < 5 && depth() > 0; i += 1) popLayer();
      }
    });
  } finally {
    if (keepRaf) Object.defineProperty(globalThis, 'requestAnimationFrame', keepRaf);
    else delete globalThis.requestAnimationFrame;
  }
});

// 链接从外面给（跟自动记账、一键设定两页一样）：母版链接填进 config.js 以后，两种都还测得到
const inviteRow = async (t, { link, reply }) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => { calls.push(String(url).split('/').pop()); return { status: 200, json: async () => (String(url).endsWith('/auto-key') ? reply : { linked: false }) }; });
  let sec = null;
  await withPages(t, { owner: false, mount: false }, async ({ root, mount, store }) => {
    await store.setMeta('autoFlag', { userId: 'u-A', can: true, state: 'on', checkedAt: 0 }); // 有链接的话，这时该问了
    await mount({ link }).enter();
    for (let i = 0; i < 20; i += 1) await flush();
    assert.ok(calls.includes('tg-link'), '前提：真的走完一轮');
    sec = autoSec(root);
  });
  return { asked: calls.filter((c) => c === 'auto-key').length, hidden: sec.hidden, text: sec.textContent };
};
const MASTER = `https://www.icloud.com/shortcuts/${'0'.repeat(32)}`;

test('还没开放（不是站主、没有母版链接）：进设置不问 auto-key', async (t) => {
  const r = await inviteRow(t, { link: '', reply: { state: 'off', can: true } });
  assert.deepEqual([r.asked, r.hidden], [0, true]);
});

test('有母版链接、在名单上的朋友：进设置问一次，看得到「自动记账　还没开」', async (t) => {
  const r = await inviteRow(t, { link: MASTER, reply: { state: 'off', can: true } });
  assert.deepEqual([r.asked, r.hidden], [1, false]);
  assert.match(r.text, /^自动记账还没开/);
});

test('有母版链接、被拿出名单：问到以后那一列就收起来', async (t) => {
  const r = await inviteRow(t, { link: MASTER, reply: { state: 'off', can: false } });
  assert.deepEqual([r.asked, r.hidden], [1, true]);
});

test('从设置点进「自动记账」，那一页用的是同一条链接：有才有［一键设定］', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => ({ status: 200, json: async () => (String(url).endsWith('/auto-key') ? { state: 'off', can: true } : { linked: false }) }));
  const keepRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  globalThis.requestAnimationFrame = () => 0;
  try {
    for (const link of [MASTER, '']) {
      await withPages(t, { owner: true, mount: false }, async ({ dom, root, mount }) => {
        try {
          mount({ link });
          await flush();
          const row = autoSec(root).querySelector('.inset-row');
          for (const l of [...row.listeners]) if (l.type === 'click') l.fn({ type: 'click', target: row, preventDefault() {} });
          for (let i = 0; i < 40; i += 1) await flush();
          const page = dom.doc.body.querySelectorAll('.nav-page').at(-1);
          assert.match(plain(page.textContent), /付完钱，账自己记好/, '前提：那一页打开了，也问过服务器了');
          assert.equal(page.querySelectorAll('button').some((b) => !b.hidden && b.textContent === '一键设定'), link !== '', link || '没有链接');
        } finally {
          for (let i = 0; i < 5 && depth() > 0; i += 1) popLayer();
        }
      });
    }
  } finally {
    if (keepRaf) Object.defineProperty(globalThis, 'requestAnimationFrame', keepRaf);
    else delete globalThis.requestAnimationFrame;
  }
});

// 审核 Minor 5：Telegram 状态变了会重建账号、Telegram、登出三区——连续两次（快取读到一次、enter() 问服务器一次）
// 都要排对位置、不重复、不留旧区；fetch 换成假的（只认 tg-link，回「未连接」），绝不连网
test('护栏：Telegram 状态连续重建两次（快取 → 服务器）：个人页区标题不变、不重复、不留旧区；已连接 → 未连接时 Telegram 区的列跟着变少', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(String(url));
    if (String(url).includes('tg-link')) return { status: 200, json: async () => ({ linked: false }) };
    if (String(url).includes('auto-key')) return { status: 200, json: async () => ({ state: 'off' }) };
    throw new Error(`测试没准备这个网址：${url}`);
  });
  await withPages(t, {}, async ({ meRoot, api, store }) => {
    // 第一次重建（挂上后读到快取：已连接 @zed）
    const first = sections(meRoot);
    assert.deepEqual(first.map(headerOf), ['账号', 'Telegram', '管理', '', '']);
    assert.deepEqual(labels(first[1]), ['Telegram', '在 Telegram 记账', '解除 Telegram 连接']);
    const helpBtn = first[1].querySelectorAll('.inset-row')[1];
    const syncRows = first[0].querySelectorAll('.sync-row');
    const signOutBtn = one(first[3], 'button');
    // 第二次重建：enter() 问服务器 → 未连接
    await api.enter();
    await flush();
    assert.deepEqual(calls.filter((u) => u.includes('tg-link')).length, 1, '前提：真的问了一次 tg-link（假的）');
    assert.equal(store.meta.get(TG_STATUS_KEY).linked, false, '前提：快取已更新成未连接');
    const second = sections(meRoot);
    assert.deepEqual(second.map(headerOf), ['账号', 'Telegram', '管理', '', ''], '区标题清单不变、不重复');
    assert.equal(meRoot.children.length, 6, '身份卡＋5 区，不多不少');
    assert.deepEqual(labels(second[1]), ['Telegram', '在 Telegram 记账'], '没有解除连接那列');
    assert.equal(one(second[1], '.inset-row-detail').textContent, '未连接');
    // 旧的账号、Telegram、登出区都拿掉了；管理区、删除账号区不重建（同一个元素）
    for (const i of [0, 1, 3]) assert.equal(first[i].isConnected, false, `旧的第 ${i} 区不留`);
    assert.equal(second[2], first[2], '管理区是同一个');
    assert.equal(second[4], first[4], '删除账号区是同一个');
    // 列元素重复用（焦点、忙碌状态才留得住）
    assert.equal(second[1].querySelectorAll('.inset-row')[1], helpBtn, '「在 Telegram 记账」是同一颗');
    assert.deepEqual(second[0].querySelectorAll('.sync-row'), syncRows, '同步列是同两个');
    assert.equal(one(second[3], 'button'), signOutBtn, '登出钮是同一颗');
  });
});

// 审核 Important 1：登出、删除账号入口只在个人页；内容区找不到时要大声出错，不能静静画出空的个人页
test('没给 meRoot → 丢错，设置页也不画', async (t) => {
  await withPages(t, { mount: false }, ({ dom, win, root, mount }) => {
    for (const meRoot of [undefined, null]) {
      const made = dom.created();
      assert.throws(() => mount({ meRoot }), /meRoot/, `meRoot ${meRoot}：丢错`);
      assert.equal(dom.created(), made, `meRoot ${meRoot}：动任何 DOM 之前就丢错（一个元素都没建）`);
      assert.equal(root.children.length, 0, `meRoot ${meRoot}：设置页也不画`);
      assert.equal(win.count('jizhang:theme-changed'), 0, `meRoot ${meRoot}：没挂任何监听`);
    }
  });
});

// ---------------- 接线（读原始码） ----------------
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
// 去掉注释（块注释、行注释；行注释前面是冒号的不算，免得吃掉网址）
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

test('app.js：mountSettings 传 meRoot＝个人页的 .screen-content', () => {
  const app = stripJs(read('../js/app.js'));
  const at = app.indexOf('const settings = mountSettings(');
  assert.ok(at >= 0, '找得到 mountSettings 呼叫');
  const end = app.indexOf('});', at);
  assert.ok(end > at);
  assert.match(app.slice(at, end), /meRoot: screens\.get\('me'\)\.querySelector\('\.screen-content'\)/);
});

test('邀请码页关页的 restoreFocus 找个人页的大标题（不是设置页）', () => {
  const src = stripJs(read('../js/ui/settings.js'));
  const at = src.indexOf("case 'invites':");
  const end = src.indexOf('default:', at);
  assert.ok(at >= 0 && end > at, '找得到 invites 那一段');
  const body = src.slice(at, end);
  assert.match(body, /restoreFocus: \(\) => \{/);
  assert.match(body, /meRoot\.closest\('\.screen'\)/);
  assert.doesNotMatch(body, /\broot\.closest\(/);
});

// ---------------- 样式 ----------------
// css 是 helpers/css-tokens.js 读进来、已去掉 /* */ 注释的整份 app.css
const rules = () => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: m[1].split(',').map((s) => s.trim()), body: m[2] }));
const ruleOf = (sel) => {
  const found = rules().filter((r) => r.sels.length === 1 && r.sels[0] === sel);
  assert.equal(found.length, 1, `${sel} 的单独规则要刚好一条（现在 ${found.length} 条）`);
  return found[0].body;
};
// Task 9b：增加对比度区块（@media）里另有一条 .me-chip（加细线）；量「胶囊基础规则」的地方只看 @media 外面
const outsideMedia = (src) => {
  let out = '';
  let from = 0;
  for (let at = src.indexOf('@media', from); at >= 0; at = src.indexOf('@media', from)) {
    const open = src.indexOf('{', at);
    const body = blockAfter(src, '@media', at);
    out += src.slice(from, at);
    from = open + 1 + body.length + 1;
  }
  return out + src.slice(from);
};
const baseRuleOf = (sel) => {
  const found = [...outsideMedia(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: m[1].split(',').map((s) => s.trim()), body: m[2] }))
    .filter((r) => r.sels.length === 1 && r.sels[0] === sel);
  assert.equal(found.length, 1, `${sel} 在 @media 外面的单独规则要刚好一条（现在 ${found.length} 条）`);
  return found[0].body;
};

test('身份卡样式：跟柠檬卡同一套（共用规则与增加对比度那两条都含 .me-card）；头像深底柠檬字；长邮箱可在任何地方换行', () => {
  const LEMON = ['.home-card', '.stats-summary', '.wl-card'];
  const shared = rules().filter((r) => LEMON.every((s) => r.sels.includes(s)));
  assert.equal(shared.length, 3, `三张柠檬卡一起写的规则：共用一条＋增加对比度两条（现在 ${shared.length} 条）`);
  for (const r of shared) assert.ok(r.sels.includes('.me-card'), `.me-card 也在：${r.sels.join(', ')}`);
  const avatar = ruleOf('.me-avatar');
  assert.match(avatar, /background: var\(--card-ink\);/);
  assert.match(avatar, /color: var\(--card-btn-fg\);/);
  assert.match(avatar, /border-radius: 50%;/);
  assert.match(ruleOf('.me-card-text'), /min-width: 0;/);
  assert.match(ruleOf('.me-card-email'), /overflow-wrap: anywhere;/);
  // Task 5c：第二行（.me-card-sync）拿掉，规则也不留
  assert.deepEqual(rules().filter((r) => r.sels.some((s) => s.includes('.me-card-sync'))).map((r) => r.sels.join(', ')), []);
});

// 审核 Minor 4：柠檬卡浅深都是柠檬，卡上的规则用页面的字色、细线、轨道色，深色模式会变成浅色字／浅色线。
// 禁用清单逐字同 green-card.test.js:112（那条的 family 不含身份卡）
test('护栏：身份卡反向扫描——卡上的规则不准用页面的字色、细线、轨道色（禁用清单同 green-card.test.js:112，含 --track）', () => {
  const bad = /var\(--(ink|ink-2|ink-3|income|hairline|track|label|secondary-label)\)/;
  // Task 5c：胶囊（.me-chips／.me-chip…）也在卡上，一起扫
  const mine = rules().filter((r) => r.sels.some((s) => /\.me-(card|avatar|chips?)\b/.test(s)));
  assert.ok(mine.length >= 14, `身份卡的规则只找到 ${mine.length} 条（共用柠檬 1＋增加对比度 2＋版面 5＋窄屏 1＋胶囊 6）`);
  assert.ok(mine.some((r) => r.sels.some((s) => /\.me-chip\b/.test(s))), '胶囊的规则有扫到');
  const offenders = mine.filter((r) => bad.test(r.body)).map((r) => `${r.sels.join(', ')} → ${r.body.match(bad)[0]}`);
  assert.deepEqual(offenders, []);
});

// 审核 Minor 4：green-card.test.js:103 的「没有反光边」只认三张旧卡；身份卡也不准有（样品 v3 没有，用户 2026-12-02 决定 a 拿掉）
test('护栏：身份卡没有 ::before 反光边（同 green-card.test.js:103：卡名后面接任何修饰再接 ::before 都算）', () => {
  const EDGE_RE = /\.me-card(?![\w-])[^\s,>+~]*::before/;
  // 量法自测：会抓的、不该抓的各一个
  assert.ok(EDGE_RE.test('.me-card:not(.x)::before') && EDGE_RE.test('.me-card::before'), '要抓得到');
  assert.ok(!EDGE_RE.test('.me-card-text::before') && !EDGE_RE.test('.me-card .me-avatar::before'), '别的元素的 ::before 不算');
  const hits = rules().filter((r) => r.sels.some((s) => EDGE_RE.test(s)));
  assert.deepEqual(hits.map((r) => r.sels.join(', ')), []);
});

// ---------------- 停点 1 修正：320 宽邮箱（stop1-shots-report.md 3.3：320 宽 demo@example.com 的「m」单独掉到第二行） ----------------
const declsOf = (body) => Object.fromEntries(body.split(';').map((s) => s.trim()).filter(Boolean).map((s) => [s.slice(0, s.indexOf(':')).trim(), s.slice(s.indexOf(':') + 1).trim()]));
const pxOf = (v) => {
  const m = /^(\d+(?:\.\d+)?)px$/.exec(String(v));
  assert.ok(m, `不是 px 值：${v}`);
  return Number(m[1]);
};
// 优先度 [ID, class／属性／伪类, 标签]（这里只会碰到 class 组成的选择器）
const specOf = (sel) => [(sel.match(/#[\w-]+/g) || []).length, (sel.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) || []).length, (sel.replace(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|::?[\w-]+/g, ' ').match(/[a-z][\w-]*/gi) || []).length];
const specGt = (x, y) => (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0;

test('停点 1 修正：320 宽身份卡左右内距 18、头像与文字间距 12（四边 24 是 v5.4；写进现有 359 区块、多一层 class 压过后面的基础规则、字级不动）；文字栏 182 放得下 demo@example.com（量到 176），23px 字级（8em＝184）照旧整栏换到头像下面；390 宽的基础值不变', () => {
  const MARK = '@media (max-width: 359px) {';
  const blocks = [];
  for (let i = css.indexOf(MARK); i >= 0; i = css.indexOf(MARK, i + 1)) blocks.push(blockAfter(css, MARK, i));
  assert.ok(blocks.length >= 1, '找不到 359 区块');   // 全档几块由 home-format.test.js:65 锁（3 块），这里不数
  const mine = blocks.flatMap((body) => [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] })))
    .filter((r) => /\.me-(card|avatar)\b/.test(r.sel));
  assert.equal(mine.length, 1, `359 区块里身份卡的规则刚好一条（现在 ${mine.length} 条）`);
  const [narrow] = mine;
  assert.ok(!narrow.sel.includes(','), `只写身份卡一个选择器：${narrow.sel}`);
  assert.match(narrow.sel, /^\.[\w-]+ \.me-card$/, `最后一段是 .me-card、前面多一层祖先 class：${narrow.sel}`);
  // 基础规则写在 359 区块后面（设置页那段），不能靠文件顺序：要比每一条单独写 .me-card 的规则优先度高
  const bases = rules().flatMap((r) => r.sels).filter((s) => s === '.me-card');
  assert.ok(bases.length >= 1, '要有 .me-card 基础规则');
  for (const s of bases) assert.ok(specGt(specOf(narrow.sel), specOf(s)), `${narrow.sel} 的优先度要高过 ${s}`);
  // 只动左右内距与间距（不缩字、不缩头像）；上下跟基础规则一样 24（v5.4）
  const d = declsOf(narrow.body);
  assert.deepEqual(d, { padding: '24px 18px', gap: '12px' });
  // 390 宽（不进 359 区块）：四边 24；照片到字 18（相机凸出 6，看起来 12）
  const base = rules().filter((r) => r.sels.length === 1 && r.sels[0] === '.me-card');
  assert.equal(base.length, 1, '.me-card 单独的基础规则一条');
  assert.equal(declsOf(base[0].body).padding, '24px');
  assert.equal(declsOf(base[0].body).gap, '12px 18px');
  // 算 320 宽的文字栏：.screen 左右各 --margin，卡片左右内距，头像，间距
  assert.ok(rules().some((r) => r.sels.length === 1 && r.sels[0] === '.screen' && /padding-left: calc\(var\(--margin\) \+ var\(--safe-left\)\);/.test(r.body)), '.screen 左右内距＝--margin');
  const margins = [...css.matchAll(/--margin:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.deepEqual(margins, ['16px'], '--margin 只定义一次');
  const [padY, padX] = d.padding.split(/\s+/).map(pxOf);
  assert.equal(padY, pxOf(declsOf(base[0].body).padding.split(/\s+/)[0]), '上下内距跟基础规则一样');
  const avatarW = pxOf(declsOf(ruleOf('.me-avatar')).width);
  const col = 320 - 2 * pxOf(margins[0]) - 2 * padX - avatarW - pxOf(d.gap);
  assert.equal(col, 182);
  // demo@example.com（18px 半粗，macOS 系统字）在无头 Chrome 159 量到 176px 宽（报告「停点 1 修正」段）；至少留 4px
  assert.ok(col >= 176 + 4, `文字栏 ${col} 要放得下 176`);
  // 23px（iOS 一般字级最大档）：文字栏的基准宽 8em＝184 放不进 → 跟改前一样整栏换到头像下面（宽 244、一行），不会挤成两行
  const basis = /^1 1 (\d+(?:\.\d+)?)em$/.exec(declsOf(ruleOf('.me-card-text')).flex);
  assert.ok(basis, '文字栏 flex 写法变了');
  assert.ok(col < Number(basis[1]) * 23, `23px 时 ${Number(basis[1]) * 23} 要大于文字栏 ${col}`);
});

test('停点 1 修正：长邮箱任何字之间都能断、各行宽度平均（word-break: break-all＋text-wrap: balance），不会只剩一两个字母单独一行；overflow-wrap: anywhere 照留、字级不变', () => {
  const d = declsOf(ruleOf('.me-card-email'));
  assert.equal(d['word-break'], 'break-all');
  assert.equal(d['text-wrap'], 'balance');
  assert.equal(d['overflow-wrap'], 'anywhere');
  assert.equal(d.font, '600 1.059rem/1.3 var(--font-family)', '字级不变');
});

// ---------------- 停点 1 修正：身份卡「登录邮箱」小字＋状态胶囊的样式（Task 5c；数值照 docs/nav-theme/tools/mock.css .mk-id-k／.mk-chips／.mk-chip） ----------------
test('身份卡小字与胶囊样式：照样图（小字 footnote 次要色；胶囊排 gap 8、离相机 16；胶囊 高 30、内距 12、圆角 15、字 600 13/1、圆点 7）；颜色只用 --card-* 与 --over-text token', () => {
  assert.deepEqual(declsOf(ruleOf('.me-card-label')), { font: 'var(--font-footnote)', color: 'var(--card-ink-2)' });
  // 胶囊排：卡片是 flex 换行，胶囊排占满一行（flex-basis 100%）；离上面一行＝卡片行距 12＋9＝21，相机凸出 5，看起来 16（v5.4）
  const box = declsOf(ruleOf('.me-chips'));
  assert.deepEqual(box, { flex: '1 0 100%', display: 'flex', 'flex-wrap': 'wrap', gap: '8px', 'margin-top': '9px' });
  const cardGap = declsOf(rules().find((r) => r.sels.length === 1 && r.sels[0] === '.me-card').body).gap.split(/\s+/)[0];
  assert.equal(pxOf(cardGap) + pxOf(box['margin-top']) + Number(/bottom: (-\d+)px/.exec(baseRuleOf('.me-cam'))[1]), 16, '卡片行距＋胶囊排上外距−相机凸出的 5＝16');
  // 胶囊：样图 height 30、padding 0 12 → 写成 min-height 30＋上下 4（大字级、换行时撑开，不写死高度）；一般字级算出来一样高 30
  assert.deepEqual(declsOf(baseRuleOf('.me-chip')), {
    display: 'inline-flex', 'align-items': 'center', gap: '6px', 'max-width': '100%', 'min-height': '30px', padding: '4px 12px',
    'border-radius': '15px', background: 'var(--card-chip)', font: '600 0.7647rem/1 var(--font-family)',
  });
  assert.deepEqual(declsOf(ruleOf('.me-chip-dot')), { flex: 'none', width: '7px', height: '7px', 'border-radius': '50%', background: 'var(--card-ink-2)' });
  assert.deepEqual(declsOf(ruleOf('.me-chip[data-tone="ok"] .me-chip-dot')), { background: 'var(--card-ok)' });
  assert.deepEqual(declsOf(ruleOf('.me-chip[data-tone="alert"] .me-chip-dot')), { background: 'var(--over-text)' });
  assert.deepEqual(declsOf(ruleOf('.me-chip-text')), { 'min-width': '0', 'overflow-wrap': 'anywhere' });
  // 胶囊不能按：没有 cursor、:active、transition、transform
  const chipRules = rules().filter((r) => r.sels.some((s) => /\.me-chips?\b/.test(s)));
  assert.ok(chipRules.length >= 6, `胶囊的规则只找到 ${chipRules.length} 条`);
  for (const r of chipRules) {
    assert.ok(!r.sels.some((s) => /:active|:hover/.test(s)), `${r.sels.join(', ')} 不要按压／悬停样式`);
    assert.doesNotMatch(r.body, /cursor|transition|transform/, r.sels.join(', '));
  }
});

test('胶囊颜色 token：--card-chip（胶囊底）、--card-ok（绿点，样图 #2E8B4A）浅 :root、@media 深色、[data-theme="dark"] 三块同值（柠檬卡浅深都是柠檬）；三种圆点压在胶囊底（柠檬最暗一站 #DFF645）上对比都 ≥ 3', () => {
  for (const [name, tk] of [['浅', light], ['@media 深色', mediaDark], ['[data-theme="dark"]', attrDark]]) {
    assert.equal(tk['--card-chip'], 'rgba(40, 40, 40, 0.08)', name);
    assert.equal(tk['--card-ok'], '#2E8B4A', name);
  }
  // 柠檬卡渐变最暗一站（共用规则 linear-gradient 的最后一站；app.css 柠檬卡 token 注释「对比度以 #DFF645 计算」）
  const lemonRule = rules().find((r) => ['.home-card', '.stats-summary', '.wl-card', '.me-card'].every((s) => r.sels.includes(s)) && /linear-gradient/.test(r.body));
  assert.ok(lemonRule, '找不到柠檬卡共用规则');
  assert.match(lemonRule.body, /#DFF645 100%\)/, '柠檬最暗一站还是 #DFF645');
  const lemon = parse('#DFF645').rgb;
  for (const theme of ['light', 'dark']) {
    const chip = color(theme, '--card-chip');
    const bg = over(lemon, chip.rgb, chip.a);
    for (const tok of ['--card-ok', '--over-text', '--card-ink-2']) {
      const r = contrast(color(theme, tok), bg);
      assert.ok(r >= 3, `${theme} ${tok} 压胶囊底 ${r.toFixed(2)} 要 ≥ 3`);
    }
    // 胶囊字（--card-ink）压胶囊底 ≥ 4.5
    assert.ok(contrast(color(theme, '--card-ink'), bg) >= 4.5, `${theme} 胶囊字`);
  }
});

test('320 宽＋最大字级（53px）＋40 字长邮箱不溢出的 CSS 护栏（实量在 Task 5c 报告）：胶囊最宽＝卡片内宽、不写死高度、字任何地方都能断、圆点不缩；胶囊排可换行；邮箱照旧任何地方断', () => {
  const chip = declsOf(baseRuleOf('.me-chip'));
  assert.equal(chip['max-width'], '100%');
  assert.ok(!('height' in chip), '不写死高度');
  const text = declsOf(ruleOf('.me-chip-text'));
  assert.equal(text['min-width'], '0');
  assert.equal(text['overflow-wrap'], 'anywhere');
  assert.equal(declsOf(ruleOf('.me-chip-dot')).flex, 'none');
  assert.equal(declsOf(ruleOf('.me-chips'))['flex-wrap'], 'wrap');
  assert.equal(declsOf(ruleOf('.me-card-text'))['min-width'], '0');
  assert.equal(declsOf(ruleOf('.me-card-email'))['overflow-wrap'], 'anywhere');
});

// ---------------- 停点 2 修正（Task 9b，用户 12-12「加细线（推荐）」）：增加对比度时身份卡的胶囊加一圈细线 ----------------
test('css：增加对比度区块里 .me-chip 有 inset 1px var(--card-ink-2)', () => {
  // 量法自测：outsideMedia 拿掉整块 @media（含里面的规则），外面的照留
  assert.equal(outsideMedia('a{x}@media (m){b{y} c{z}}d{w}'), 'a{x}d{w}');
  const MARK = '@media (prefers-contrast: more) {';
  const at = css.lastIndexOf(MARK); // 档案最后那块「增加对比度」区块
  assert.ok(at >= 0, '找不到增加对比度区块');
  const body = blockAfter(css, MARK, at);
  assert.ok(body.length > 0, '区块是空的');
  const mine = [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: m[1].split(',').map((s) => s.trim()), body: m[2] }))
    .filter((r) => r.sels.includes('.me-chip'));
  assert.equal(mine.length, 1, `区块里写 .me-chip 的规则刚好一条（现在 ${mine.length} 条）`);
  assert.deepEqual(mine[0].sels, ['.me-chip'], '只写胶囊一个选择器');
  // 胶囊在柠檬卡上：用柠檬卡的线色 --card-ink-2；inset 不让版面位移
  assert.deepEqual(declsOf(mine[0].body), { 'box-shadow': 'inset 0 0 0 1px var(--card-ink-2)' });
  // 跟基础规则同优先度（都是 .me-chip），靠写在后面赢；基础规则本身没有 box-shadow（一般模式没有线）
  const base = css.indexOf('.me-chip {');
  assert.ok(base >= 0 && base < at, '基础规则写在增加对比度区块前面');
  assert.ok(!('box-shadow' in declsOf(baseRuleOf('.me-chip'))), '一般模式的胶囊没有线');
});
