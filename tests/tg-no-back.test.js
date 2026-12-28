// 第 6 件 Task 7：子页面顶栏共用（js/ui/page-bar.js 的 pageBar／focusPageStart），Telegram 里不放 App 自己的返回键（设计 §4.6、附录 A；
// 简报 .superpowers/sdd/2026-12-11-nav-theme/task-7-brief.md）。
// - 「Telegram 的返回键能不能用」用真的 tg-chrome.js：装上假的 Telegram（版本 6.1 → 能用；6.0 → 不能用），不碰真的 Telegram 环境；
//   每条测试结束 _resetTgChrome()。页面一律照各自的预设（pageBar 的 hideBack 预设＝tgBackAvailable()）。
// - 跑在最小的假 DOM 上（照 tests/tg-bot-page.test.js，多了：dataset 对应 data-* 属性、tabIndex 对应 tabindex 属性、
//   compareDocumentPosition、焦点所在的元素被拿掉后 activeElement 回到 body——同浏览器）。
// - 绝不连网：邀请码、TNG 的 fetchFn 用假的；全域 fetch 换成会丢错的假函数，最后检查一次都没被叫。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { depth, popLayer, canPop, onDepthChange } from '../js/ui/nav.js';
import { installTgChrome, _resetTgChrome, tgBackAvailable } from '../js/tg-chrome.js';
import { FOCUSABLE, trapFocus } from '../js/ui/dialogs.js';
import { openCategoriesPage } from '../js/ui/categories-page.js';
import { openKeywordsPage } from '../js/ui/keywords-page.js';
import { openInvitesPage, INVITE_TEXT } from '../js/ui/invites-page.js';
import { openAutoPage } from '../js/ui/auto-page.js';
import { AUTO_NET } from '../js/auto-control.js';
import { plain } from './helpers/plain.js';
import { openInfoPage, INFO_PAGES } from '../js/ui/info-page.js';
import { openAppearancePage } from '../js/ui/appearance-page.js';
import { openTgBotPage } from '../js/ui/tg-bot-page.js';
import { mountSettings } from '../js/ui/settings.js';
import { OWNER_FLAG_KEY } from '../js/owner-check.js';

// 还没写 page-bar.js 之前：整档照样载得进来，各条红在「功能缺失」（不是 import 失败）
const barMod = await import('../js/ui/page-bar.js').catch(() => ({}));
const pageBar = (...a) => {
  assert.equal(typeof barMod.pageBar, 'function', 'js/ui/page-bar.js 要 export pageBar');
  return barMod.pageBar(...a);
};
const focusPageStart = (...a) => {
  assert.equal(typeof barMod.focusPageStart, 'function', 'js/ui/page-bar.js 要 export focusPageStart');
  return barMod.focusPageStart(...a);
};

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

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
// 解析结果按选择器字串快取（关键词页满 200 列时，同一个选择器要比对上千个元素）
const parsedSel = new Map();
const parseSel = (sel) => {
  if (!parsedSel.has(sel)) parsedSel.set(sel, splitTop(sel, ',').map(parseComplex));
  return parsedSel.get(sel);
};
const matches = (el, sel) => parseSel(sel).some((parts) => matchFrom(el, parts, parts.length - 1));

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
    // dataset 对应 data-* 属性（同浏览器：h() 用 setAttribute('data-code') 写，程式用 dataset.code 读）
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
      // 只做 trapFocus 用得到的：PRECEDING 2、FOLLOWING 4、CONTAINS 8、CONTAINED_BY 16（不同树：DISCONNECTED 1）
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

// 假的 Telegram（照 tests/tg-chrome-appearance.test.js 的 fakeWa）：记下 BackButton 的显示／隐藏，接住按返回的处理函数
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
    // 按 Telegram 的「返回」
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
  for (let i = 0; i < 50 && !cond(); i += 1) await flush();
  assert.ok(cond(), `等不到：${what}`);
}

// ---------------- 假资料 ----------------
const S = { user_id: 'u-A', email: 'me@x.com' };
const INV = { code: 'K7MPQ4XZ', max_uses: 1, used_count: 0, active: true, expires_at: null, note: '', created_at: '2026-11-25T01:00:00+00:00', status: 'active' };
const CATS = [{ id: 'c1', name: '餐饮', icon: 'food', kind: 'expense' }];

function fakeStore() {
  const meta = new Map();
  meta.set(OWNER_FLAG_KEY, { userId: 'u-A', value: true, checkedAt: Date.now() });
  meta.set('session', { access_token: 'tok-A', refresh_token: 'ref-A', expires_at: Date.now() + 3600_000, ...S });
  const subs = new Set();
  const st = {
    meta,
    kws: [],
    getMeta: async (k) => meta.get(k) ?? null,
    setMeta: async (k, v) => { meta.set(k, v); return v; },
    categories: (kind) => CATS.filter((c) => c.kind === kind),
    categoryById: (id) => CATS.find((c) => c.id === id) ?? null,
    keywords: () => st.kws,
    myPhoto: () => null,
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    emit: () => { for (const fn of [...subs]) fn(); },
  };
  return st;
}

const res = (status, body) => ({ status, json: async () => body });
// 假后端（邀请码、自动记账共用）：只认 invites 的 list／uses；其他（auto-key）一直不回（页面停在载入中）
function fakeNet() {
  const calls = [];
  const fetchFn = (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), action: body && body.action });
    if (String(url).includes('/functions/v1/invites')) {
      if (body.action === 'list') return Promise.resolve(res(200, { invites: [INV] }));
      if (body.action === 'uses') return Promise.resolve(res(200, { uses: [] }));
      return Promise.reject(new Error(`测试没准备这个动作：${body.action}`));
    }
    return new Promise(() => {}); // 不回
  };
  return { calls, fetchFn };
}

const NAV = { depth, canPop, popLayer, onDepthChange };

/**
 * 换上假 DOM、假 window、假 localStorage，装上（或不装）假 Telegram，跑 fn；结束关掉所有层、拆掉 tg-chrome、还原全域。
 * tg：null＝不在 Telegram（主屏幕 App）；'6.1'／'6.0'＝Telegram 的版本。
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
  let tele = null;
  try {
    assert.equal(depth(), 0, '前提：没有浮层');
    if (tg) {
      tele = fakeTelegram(tg);
      assert.equal(installTgChrome(tele.wa, { root: dom.doc.documentElement, win, nav: NAV, defer: (f) => f() }), true, '装上假 Telegram');
    }
    const store = fakeStore();
    const net = fakeNet();
    const top = () => {
      const pages = dom.doc.body.querySelectorAll('.nav-page');
      assert.ok(pages.length > 0, '有子页面');
      return pages.at(-1);
    };
    await fn({ dom, doc: dom.doc, win, store, net, tg: tele, top });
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

// 假的三列（照 settings.js adminRowEl 的样子）
const fakeRows = (dom, labels) => labels.map((text) => {
  const b = dom.mk('button');
  b.className = 'inset-row is-action';
  b.textContent = text;
  return b;
});

// ---------------- pageBar／focusPageStart 本身 ----------------
test('pageBar hideBack=false：第一格是 .nav-back、字＝backLabel；三格依序是返回键、h2.nav-page-title、占位 span；按返回键叫 onBack', async (t) => {
  await withEnv(t, {}, ({ doc }) => {
    let backs = 0;
    const r = pageBar({ backLabel: '设置', onBack: () => { backs += 1; }, title: '外观', titleId: 'x-title', hideBack: false });
    assert.equal(r.bar.tagName, 'HEADER');
    assert.equal(r.bar.className, 'nav-page-bar');
    assert.equal(r.bar.children.length, 3, '三格');
    const [lead, title, tail] = r.bar.children;
    assert.equal(lead, r.backBtn, '第一格是返回键');
    assert.equal(lead.tagName, 'BUTTON');
    assert.equal(lead.getAttribute('type'), 'button');
    assert.ok(lead.classList.contains('nav-back'));
    assert.equal(lead.textContent, '设置', '字＝backLabel');
    assert.equal(one(lead, '.nav-back-chevron').getAttribute('aria-hidden'), 'true', '箭头对读屏隐藏');
    assert.equal(one(lead, '.nav-back-chevron svg').tagName, 'SVG', '箭头是图示');
    assert.equal(title, r.titleEl, '第二格是标题');
    assert.equal(title.tagName, 'H2');
    assert.equal(title.className, 'nav-page-title');
    assert.equal(title.getAttribute('id'), 'x-title');
    assert.equal(title.textContent, '外观');
    assert.equal(title.hasAttribute('tabindex'), false, '一般情况标题不能聚焦');
    assert.equal(tail.tagName, 'SPAN');
    assert.equal(tail.getAttribute('aria-hidden'), 'true', '第三格是占位');
    doc.body.append(r.bar);
    fire(r.backBtn, 'click');
    assert.equal(backs, 1, '按返回键叫 onBack 一次');
  });
});

test('pageBar hideBack=true：没有 .nav-back、backBtn null、bar 仍有 3 个子元素（第一格是 aria-hidden 的空 span，标题照样在中间那格）', async (t) => {
  await withEnv(t, {}, () => {
    const r = pageBar({ backLabel: '设置', onBack: () => assert.fail('不该有返回键'), title: '外观', titleId: 'x-title', hideBack: true });
    assert.equal(r.backBtn, null);
    assert.equal(r.bar.querySelectorAll('.nav-back').length, 0, '没有 .nav-back');
    assert.equal(r.bar.querySelectorAll('button').length, 0, '顶栏没有任何按钮');
    assert.equal(r.bar.children.length, 3, '还是三格');
    const [lead, title, tail] = r.bar.children;
    assert.equal(lead.tagName, 'SPAN');
    assert.equal(lead.getAttribute('aria-hidden'), 'true');
    assert.equal(lead.children.length, 0, '第一格是空的');
    assert.equal(title, r.titleEl);
    assert.equal(title.textContent, '外观');
    assert.equal(tail.tagName, 'SPAN');
    assert.equal(tail.getAttribute('aria-hidden'), 'true');
  });
});

test('pageBar 不给 hideBack：照 tgBackAvailable()——不在 Telegram、Telegram 6.0 → 有返回键；Telegram 6.1 → 没有', async (t) => {
  for (const [tg, want] of [[null, true], ['6.0', true], ['6.1', false]]) {
    await withEnv(t, { tg }, () => {
      const r = pageBar({ backLabel: '设置', onBack: () => {}, title: '外观', titleId: 'x-title' });
      assert.equal(r.backBtn !== null, want, `${tg ?? '主屏幕 App'}：${want ? '有' : '没有'}返回键`);
      assert.equal(r.bar.querySelectorAll('.nav-back').length, want ? 1 : 0);
      assert.equal(r.bar.children.length, 3);
    });
  }
});

// 整条分支最后审核 M-2：版本够（6.1），但 BackButton.onClick 注册丢错 → 以前 caps.back 还是 true：子页面、登录页不画 App 的「‹」，
// Telegram 的返回键又没接上，困在子页面。现在当作返回键不能用：tgBackAvailable() false、照样画 App 的返回键，
// 后面那些返回键的接线（浮层深度、jizhang:blocked）也不接，之后不再碰 Telegram 的返回键。
test('Telegram 6.1 但 BackButton.onClick 注册丢错 → tgBackAvailable() false；pageBar 预设照样画返回键；子页面有 App 的返回键、按了关掉；不接浮层、阻挡画面的监听，之后不碰 Telegram 的返回键', async (t) => {
  await withEnv(t, {}, async (env) => {
    const tele = fakeTelegram('6.1');
    const calls = [];
    tele.wa.BackButton = {
      show() { calls.push('show'); },
      hide() { calls.push('hide'); },
      onClick() { calls.push('onClick'); throw new Error('onClick 坏了'); },
    };
    const subs = [];
    const nav = { ...NAV, onDepthChange: (fn) => { subs.push(fn); return onDepthChange(fn); } };
    const added = [];
    const addEventListener = env.win.addEventListener.bind(env.win);
    env.win.addEventListener = (type, fn) => { added.push(type); addEventListener(type, fn); };
    assert.equal(installTgChrome(tele.wa, { root: env.doc.documentElement, win: env.win, nav, defer: (f) => f() }), true, '照样装得上');
    assert.ok(calls.includes('onClick'), '前提：有试着注册 onClick（丢错了）');
    assert.equal(tgBackAvailable(), false, '接不上：当作 Telegram 的返回键不能用');
    assert.deepEqual(subs, [], '不接浮层深度的监听');
    assert.equal(added.includes('jizhang:blocked'), false, '不接 jizhang:blocked');
    const r = pageBar({ backLabel: '设置', onBack: () => {}, title: '外观', titleId: 'x-title' });
    assert.notEqual(r.backBtn, null, 'pageBar 预设画 App 的返回键');
    const before = calls.length;
    openInfoPage('privacy');
    assert.equal(depth(), 1, '推入子页面');
    const back = one(env.top(), '.nav-back');
    assert.equal(back.textContent, '设置', '子页面有 App 的返回键');
    assert.equal(env.doc.activeElement, back, '焦点在返回键');
    fire(back, 'click');
    assert.equal(depth(), 0, '按 App 的返回键关掉（不会困在子页面）');
    env.win.dispatchEvent(new Event('jizhang:blocked'));
    assert.deepEqual(calls.slice(before), [], '之后不再碰 Telegram 的返回键');
  });
});

test('focusPageStart：有 backBtn → 焦点在返回键（标题不加 tabindex）；没有 backBtn → 焦点在标题、标题 tabIndex -1；都用 preventScroll', async (t) => {
  await withEnv(t, {}, ({ doc }) => {
    const a = pageBar({ backLabel: '设置', onBack: () => {}, title: '外观', titleId: 'a-title', hideBack: false });
    doc.body.append(a.bar);
    focusPageStart(a);
    assert.equal(doc.activeElement, a.backBtn, '焦点在返回键');
    assert.deepEqual(a.backBtn.focusCalls, [{ preventScroll: true }]);
    assert.equal(a.titleEl.hasAttribute('tabindex'), false, '有返回键时标题不加 tabindex');

    const b = pageBar({ backLabel: '设置', onBack: () => {}, title: '外观', titleId: 'b-title', hideBack: true });
    doc.body.append(b.bar);
    focusPageStart(b);
    assert.equal(doc.activeElement, b.titleEl, '焦点在标题');
    assert.equal(b.titleEl.getAttribute('tabindex'), '-1', '标题 tabindex -1（程式放得进去、Tab 不停）');
    assert.equal(b.titleEl.tabIndex, -1);
    assert.deepEqual(b.titleEl.focusCalls, [{ preventScroll: true }]);
  });
});

// ---------------- 每一个子页面 ----------------
const openInvites = async (env) => {
  openInvitesPage(env.store, { userId: 'u-A', fetchFn: env.net.fetchFn });
  await until(() => env.top().querySelectorAll('.invite-row').length === 1, '邀请码清单载入');
};
const PAGES = [
  { id: '分类（从设置）', back: '设置', title: '分类', open: ({ store }) => { openCategoriesPage(store, { from: 'settings' }); } },
  { id: '分类（从记一笔叠上来）', back: '返回', title: '分类', open: ({ store }) => { openCategoriesPage(store, { from: 'entry' }); } },
  { id: '关键词', back: '设置', title: '关键词', open: ({ store }) => { openKeywordsPage(store); } },
  { id: '邀请码', back: '个人', title: INVITE_TEXT.title, open: openInvites },
  {
    id: '邀请码明细（第二层）', back: INVITE_TEXT.detailBack, layers: 2, titleClass: 'invite-code',
    open: async (env) => {
      await openInvites(env);
      fire(one(env.top(), '.invite-row'), 'click');
      await until(() => env.net.calls.some((c) => c.action === 'uses'), '明细问「用这个码注册的人」');
      await flush();
    },
  },
  {
    id: '自动记账', back: '设置', title: '自动记账',
    open: async (env) => {
      openAutoPage(env.store, S, { telegram: true, fetchFn: env.net.fetchFn });
      await until(() => env.net.calls.length >= 1, '自动记账问服务器');
    },
  },
  { id: '隐私说明', back: '设置', title: INFO_PAGES.privacy.title, open: () => { openInfoPage('privacy'); } },
  { id: '在 Telegram 记账', back: '个人', title: INFO_PAGES.telegram.title, open: () => { openInfoPage('telegram', { from: '个人' }); } },
  { id: '外观', back: '设置', title: '外观', open: () => { openAppearancePage({ platform: 'telegram', onPick: () => {} }); } },
  { id: 'Telegram bot', back: '个人', title: 'Telegram bot', open: ({ dom }) => { openTgBotPage({ rows: fakeRows(dom, ['设定', '检查', '暂停']) }); } },
];

for (const c of PAGES) {
  test(`Telegram 6.1（返回键能用）：${c.id} 没有 .nav-back、顶栏还是三格、标题在中间；打开后焦点在标题（tabindex -1）；按 Telegram「返回」关掉这一层`, async (t) => {
    await withEnv(t, { tg: '6.1' }, async (env) => {
      await c.open(env);
      const layers = c.layers || 1;
      assert.equal(depth(), layers, '推入');
      const pg = env.top();
      assert.equal(pg.querySelectorAll('.nav-back').length, 0, '页里没有 App 的返回键');
      const bar = one(pg, '.nav-page-bar');
      assert.equal(bar.children.length, 3, '还是三格');
      const [lead, title, tail] = bar.children;
      assert.equal(lead.tagName, 'SPAN');
      assert.equal(lead.getAttribute('aria-hidden'), 'true');
      assert.equal(lead.children.length, 0, '左上那格留空');
      assert.equal(title.tagName, 'H2');
      assert.ok(title.classList.contains('nav-page-title'), '中间是标题');
      if (c.titleClass) assert.ok(title.classList.contains(c.titleClass), `标题还有 ${c.titleClass}（码用等宽字）`);
      if (c.title) assert.equal(title.textContent, c.title);
      assert.equal(pg.getAttribute('aria-labelledby'), title.getAttribute('id'), '页面名字＝标题');
      assert.equal(tail.getAttribute('aria-hidden'), 'true');
      assert.equal(env.doc.activeElement, title, '焦点在标题（读屏从标题开始念）');
      assert.equal(title.getAttribute('tabindex'), '-1');
      // 返回靠 Telegram：BackButton 显示中，按了关掉最上面这一层
      assert.equal(env.tg.shown(), true, 'Telegram 的返回键显示');
      env.tg.back();
      assert.equal(depth(), layers - 1, '按 Telegram「返回」关掉一层');
    });
  });
}

for (const c of PAGES) {
  for (const tg of [null, '6.0']) {
    test(`${tg ? 'Telegram 6.0（返回键不能用）' : '主屏幕 App'}：${c.id} 照样有 .nav-back「${c.back}」、焦点在返回键、标题不加 tabindex；按返回键关掉这一层`, async (t) => {
      await withEnv(t, { tg }, async (env) => {
        await c.open(env);
        const layers = c.layers || 1;
        const pg = env.top();
        const bar = one(pg, '.nav-page-bar');
        assert.equal(bar.children.length, 3);
        const back = one(pg, '.nav-back');
        assert.equal(bar.children[0], back, '返回键在第一格');
        assert.equal(back.tagName, 'BUTTON');
        assert.equal(back.textContent, c.back);
        assert.equal(env.doc.activeElement, back, '焦点在返回键');
        assert.equal(bar.children[1].hasAttribute('tabindex'), false, '标题不加 tabindex');
        if (c.titleClass) assert.ok(bar.children[1].classList.contains(c.titleClass), `标题还有 ${c.titleClass}`);
        if (tg) assert.equal(env.tg.shown(), null, '6.0：tg-chrome 不碰 Telegram 的返回键');
        fire(back, 'click');
        assert.equal(depth(), layers - 1, '按返回键关掉一层');
      });
    });
  }
}

// ---------------- 焦点留在这一页 ----------------
test('隐私说明页 hideBack=true：页里没有可聚焦元素，焦点在标题；按 Tab、Shift+Tab 焦点都不会跑出这一页（留在标题）', async (t) => {
  await withEnv(t, { tg: '6.1' }, ({ doc, top }) => {
    openInfoPage('privacy');
    const pg = top();
    const tabbable = pg.querySelectorAll(FOCUSABLE).filter((el) => el.getAttribute('tabindex') !== '-1');
    assert.deepEqual(tabbable, [], '页里没有 Tab 按得到的东西');
    const title = one(pg, '.nav-page-title');
    assert.equal(doc.activeElement, title, '焦点在标题');
    for (const shiftKey of [false, true]) {
      const ev = fire(title, 'keydown', { key: 'Tab', shiftKey });
      assert.equal(ev.defaultPrevented, true, `${shiftKey ? 'Shift+Tab' : 'Tab'} 被拦下（浏览器不会把焦点移出这一页）`);
      assert.equal(doc.activeElement, title, '焦点还在标题');
    }
  });
});

test('Telegram 里焦点在标题（在第一个按得到的东西前面）：Shift+Tab 绕到最后一个、不跑出这一页；Tab 交给浏览器往下走到第一个', async (t) => {
  await withEnv(t, { tg: '6.1' }, ({ dom, doc, top }) => {
    const rows = fakeRows(dom, ['设定', '检查', '暂停']);
    openTgBotPage({ rows });
    const title = one(top(), '.nav-page-title');
    assert.equal(doc.activeElement, title, '前提：焦点在标题');
    const back = fire(title, 'keydown', { key: 'Tab', shiftKey: true });
    assert.equal(back.defaultPrevented, true, 'Shift+Tab 被拦下');
    assert.equal(doc.activeElement, rows[2], 'Shift+Tab 绕到最后一列');
    title.focus();
    const fwd = fire(title, 'keydown', { key: 'Tab', shiftKey: false });
    assert.equal(fwd.defaultPrevented, false, 'Tab：浏览器自己往下走（下一个就是第一列，还在页里）');
    // 最后一列按 Tab：照旧绕回第一个
    rows[2].focus();
    const wrap = fire(rows[2], 'keydown', { key: 'Tab', shiftKey: false });
    assert.equal(wrap.defaultPrevented, true);
    assert.equal(doc.activeElement, rows[0], '最后一列按 Tab 回到第一列');
  });
});

test('trapFocus：焦点在最后一个之后（tabindex -1 的字）按 Tab → 绕回第一个；中间的照旧交给浏览器；不支援 compareDocumentPosition 的环境照旧不拦', async (t) => {
  await withEnv(t, {}, ({ dom, doc }) => {
    const panel = dom.mk('div');
    const a = dom.mk('button');
    const b = dom.mk('button');
    const note = dom.mk('p');
    note.setAttribute('tabindex', '-1');
    panel.append(a, b, note);
    doc.body.append(panel);
    trapFocus(panel, panel);
    note.focus();
    const after = fire(note, 'keydown', { key: 'Tab', shiftKey: false });
    assert.equal(after.defaultPrevented, true, '最后一个之后按 Tab：拦下');
    assert.ok(doc.activeElement === a, '绕回第一个');
    const mid = fire(a, 'keydown', { key: 'Tab', shiftKey: false });
    assert.equal(mid.defaultPrevented, false, '中间的：交给浏览器');
    assert.ok(doc.activeElement === a);
    // 不支援 compareDocumentPosition（呼叫就丢错）：照旧，只认第一个、最后一个本身
    for (const el of [a, b, note]) el.compareDocumentPosition = () => { throw new TypeError('不支援'); };
    note.focus();
    const old = fire(note, 'keydown', { key: 'Tab', shiftKey: false });
    assert.equal(old.defaultPrevented, false, '不支援：不拦（同改之前）');
    assert.ok(doc.activeElement === note);
  });
});

// ---------------- Tab 循环跳过藏起来的元素（Task 7 审核 I-1） ----------------
// 邀请码页的「重试」一开始就藏着、排在清单前面；明细页「用这个码注册的人」的「重试」藏着、排在最后。
// 藏着的元素 focus() 不会成功：算进首尾的话，Shift+Tab 会跑出这一页、Tab 会卡住。
const invitesNet = (listReplies) => {
  const calls = [];
  let n = 0;
  const fetchFn = (url, init) => {
    if (!String(url).includes('/functions/v1/invites')) return new Promise(() => {}); // 不回
    const body = JSON.parse(init.body);
    calls.push(body.action);
    if (body.action === 'list') {
      const reply = listReplies[Math.min(n, listReplies.length - 1)];
      n += 1;
      return Promise.resolve(reply());
    }
    if (body.action === 'uses') return Promise.resolve(res(200, { uses: [] }));
    if (body.action === 'set_active') return Promise.resolve(res(200, { ok: true }));
    return Promise.reject(new Error(`测试没准备这个动作：${body.action}`));
  };
  return { calls, fetchFn };
};
const tabFrom = (doc, el, shiftKey) => {
  el.focus();
  assert.ok(doc.activeElement === el, '前提：焦点放得上去');
  return fire(el, 'keydown', { key: 'Tab', shiftKey });
};
const keyName = (shiftKey) => (shiftKey ? 'Shift+Tab' : 'Tab');

test('Telegram 6.1 邀请码页（有码）：最后一列按 Tab 回到「新增邀请码」；「新增邀请码」按 Shift+Tab 到最后一列（藏着的「重试」不算）', async (t) => {
  await withEnv(t, { tg: '6.1' }, async (env) => {
    await openInvites(env);
    const pg = env.top();
    assert.ok(one(pg, '.invites-status-button').hidden, '前提：「重试」藏着');
    const addMain = one(pg, '.cat-row-add > .cat-row-main');
    const row = one(pg, '.invite-row');
    const fwd = tabFrom(env.doc, row, false);
    assert.equal(fwd.defaultPrevented, true, '最后一列按 Tab：拦下');
    assert.ok(env.doc.activeElement === addMain, '最后一列按 Tab 回到「新增邀请码」（没有卡住）');
    const back = tabFrom(env.doc, addMain, true);
    assert.equal(back.defaultPrevented, true, '「新增邀请码」按 Shift+Tab：拦下（不跑出这一页）');
    assert.ok(env.doc.activeElement === row, '「新增邀请码」按 Shift+Tab 到最后一列');
  });
});

test('Telegram 6.1 邀请码页（一个码都没有）：只剩「新增邀请码」，Tab、Shift+Tab 都拦下、焦点留在它上面', async (t) => {
  await withEnv(t, { tg: '6.1' }, async (env) => {
    const net = invitesNet([() => res(200, { invites: [] })]);
    openInvitesPage(env.store, { userId: 'u-A', fetchFn: net.fetchFn });
    await until(() => { const l = env.top().querySelectorAll('.invite-list')[0]; return !!l && !l.hidden; }, '空清单画好');
    const pg = env.top();
    assert.equal(one(pg, '.invites-status-text').textContent, INVITE_TEXT.empty, '前提：空状态');
    assert.ok(one(pg, '.invites-status-button').hidden, '前提：「重试」藏着');
    const addMain = one(pg, '.cat-row-add > .cat-row-main');
    for (const shiftKey of [false, true]) {
      const ev = tabFrom(env.doc, addMain, shiftKey);
      assert.equal(ev.defaultPrevented, true, `${keyName(shiftKey)}：拦下（不跑出这一页）`);
      assert.ok(env.doc.activeElement === addMain, `${keyName(shiftKey)}：焦点留在「新增邀请码」`);
    }
  });
});

test('Telegram 6.1 邀请码页：载入过、再载入失败（清单连「新增邀请码」一起藏起来、只剩「重试」）：Tab、Shift+Tab 都留在「重试」', async (t) => {
  await withEnv(t, { tg: '6.1' }, async (env) => {
    const net = invitesNet([() => res(200, { invites: [INV] }), () => res(500, { error: 'boom' })]);
    openInvitesPage(env.store, { userId: 'u-A', fetchFn: net.fetchFn });
    await until(() => env.top().querySelectorAll('.invite-row').length === 1, '清单载入');
    const listPage = env.top();
    // 明细页停用这个码 → 清单页重新载入，这次失败
    fire(one(listPage, '.invite-row'), 'click');
    await until(() => depth() === 2 && net.calls.includes('uses'), '明细页打开');
    await flush();
    fire(one(env.top(), '.inset-row.is-action'), 'click');
    await until(() => !one(listPage, '.invites-status-button').hidden, '清单页重新载入失败、露出「重试」');
    popLayer(); // 关掉明细页，回到清单页
    assert.equal(depth(), 1, '回到清单页');
    assert.ok(one(listPage, '.invite-list').hidden, '前提：清单（含「新增邀请码」）藏起来了');
    const retry = one(listPage, '.invites-status-button');
    for (const shiftKey of [false, true]) {
      const ev = tabFrom(env.doc, retry, shiftKey);
      assert.equal(ev.defaultPrevented, true, `${keyName(shiftKey)}：拦下（不跑出这一页）`);
      assert.ok(env.doc.activeElement === retry, `${keyName(shiftKey)}：焦点留在「重试」`);
    }
  });
});

test('邀请码明细（没有可移除的人，藏着的「重试」排在最后）：Telegram 6.1 只剩「停用」、Tab 和 Shift+Tab 都留在它上面；主屏幕 App 在返回键和「停用」之间绕', async (t) => {
  for (const tg of ['6.1', null]) {
    await withEnv(t, { tg }, async (env) => {
      await openInvites(env);
      fire(one(env.top(), '.invite-row'), 'click');
      await until(() => env.net.calls.some((c) => c.action === 'uses'), '明细问「用这个码注册的人」');
      const pg = env.top();
      await until(() => one(pg, '.invite-users-status').textContent === INVITE_TEXT.usersEmpty, '「还没有人用」画好');
      assert.ok(one(pg, '.invite-users-box > .invites-status-button').hidden, '前提：「重试」藏着');
      assert.equal(pg.querySelectorAll('.use-remove').length, 0, '前提：没有可移除的人');
      const toggle = one(pg, '.inset-row.is-action');
      const where = tg ? 'Telegram 6.1' : '主屏幕 App';
      if (tg) {
        for (const shiftKey of [false, true]) {
          const ev = tabFrom(env.doc, toggle, shiftKey);
          assert.equal(ev.defaultPrevented, true, `${where}「停用」按 ${keyName(shiftKey)}：拦下（不跑出这一页）`);
          assert.ok(env.doc.activeElement === toggle, `${where}「停用」按 ${keyName(shiftKey)}：焦点留在它上面`);
        }
      } else {
        const back = one(pg, '.nav-back');
        const fwd = tabFrom(env.doc, toggle, false);
        assert.equal(fwd.defaultPrevented, true, `${where}「停用」按 Tab：拦下`);
        assert.ok(env.doc.activeElement === back, `${where}「停用」按 Tab 回到返回键`);
        const bwd = tabFrom(env.doc, back, true);
        assert.equal(bwd.defaultPrevented, true, `${where}返回键按 Shift+Tab：拦下`);
        assert.ok(env.doc.activeElement === toggle, `${where}返回键按 Shift+Tab 到「停用」`);
      }
    });
  }
});

// ---------------- 原本放返回键的焦点后备 ----------------
test('关键词页：满 200 个时编辑中的那列被删掉、关掉编辑面板 → Telegram 6.1 焦点到标题；主屏幕 App 照旧放返回键', async (t) => {
  for (const tg of ['6.1', null]) {
    await withEnv(t, { tg }, async ({ doc, store, top }) => {
      store.kws = fullKeywords(200);
      openKeywordsPage(store);
      const pg = top();
      const row = pg.querySelectorAll('.kw-row-main')[5];
      row.focus();
      fire(row, 'click'); // 开编辑面板
      assert.equal(depth(), 2, '编辑面板叠上来');
      // 编辑中的那列在别处被删掉、又多了一个别的：还是 200 个（「新增关键词」停用）
      store.kws = [...fullKeywords(200, 5), { keyword: 'zzz', category_id: 'c1', kind: 'expense' }];
      store.emit();
      popLayer(); // 关掉编辑面板（没改东西：直接关）
      await until(() => depth() === 1, '编辑面板关掉');
      t.mock.timers.tick(400); // 面板退场后备
      const want = tg ? one(pg, '.nav-page-title') : one(pg, '.nav-back');
      const at = doc.activeElement;
      assert.ok(at === want, `${tg ? 'Telegram：焦点到标题' : '主屏幕 App：焦点到返回键'}（现在在 ${at.tagName}.${at.className}）`);
    });
  }
});

const fullKeywords = (n, skip = -1) => Array.from({ length: n }, (_, i) => i).filter((i) => i !== skip)
  .map((i) => ({ keyword: `kw${String(i).padStart(3, '0')}`, category_id: 'c1', kind: 'expense' }));

test('关键词页：满 200 个时有焦点的那列被删掉 → Telegram 6.1 焦点到标题；主屏幕 App 照旧放返回键', async (t) => {
  for (const tg of ['6.1', null]) {
    await withEnv(t, { tg }, ({ doc, store, top }) => {
      store.kws = fullKeywords(200);
      openKeywordsPage(store);
      const pg = top();
      const row = pg.querySelectorAll('.kw-row-main')[5];
      row.focus();
      // 元素用 === 比（页里有上千个假元素，assert.equal 失败时印差异要好几秒）
      assert.ok(doc.activeElement === row, '前提：焦点在第 6 列');
      // 那列被删掉、又多了一个别的：还是 200 个（「新增关键词」停用）
      store.kws = [...fullKeywords(200, 5), { keyword: 'zzz', category_id: 'c1', kind: 'expense' }];
      store.emit();
      assert.equal(pg.querySelectorAll('.kw-row-main').length, 200, '前提：还是满的');
      const want = tg ? one(pg, '.nav-page-title') : one(pg, '.nav-back');
      const at = doc.activeElement;
      assert.ok(at === want, `${tg ? 'Telegram：焦点到标题' : '主屏幕 App：焦点到返回键'}（现在在 ${at.tagName}.${at.className}）`);
    });
  }
});

// ---------------- 改字（附录 A） ----------------
test('改字（附录 A）：邀请码页返回「个人」；自动记账、邀请码的 relogin 句子写「个人」页', () => {
  assert.equal(INVITE_TEXT.back, '个人');
  const NEW = '登录已过期，请先在「个人」页「同步」那一列重新登录。';
  assert.equal(INVITE_TEXT.relogin, NEW);
  assert.equal(AUTO_NET.relogin, NEW);
});

// 照 tests/tg-bot-page.test.js 的 withPages：搭设置、个人两页，挂设置页（PWA、站主）
test('个人页「在 Telegram 记账」→ 说明页返回「个人」', async (t) => {
  await withEnv(t, {}, async ({ dom, doc, top }) => {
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
        doc.body.append(s);
        return content;
      };
      const set = page('设置');
      const me = page('个人');
      const sync = { status: () => ({ state: 'idle', txPending: 0, pending: 0, errors: 0, txErrors: 0 }), diagnostics: () => ({ lastRunAt: null, lastResult: null, lastAdopted: 0, failures: 0, runningSince: null }), subscribe: () => () => {}, stop() {} };
      mountSettings(set, fakeStore(), { session: S, sync, telegram: null, meRoot: me });
      await flush();
      const rows = me.querySelectorAll('.inset-row').filter((r) => r.textContent === '在 Telegram 记账');
      assert.equal(rows.length, 1, '个人页有「在 Telegram 记账」那列');
      rows[0].focus();
      fire(rows[0], 'click');
      assert.equal(depth(), 1, '推入说明页');
      const pg = top();
      assert.equal(one(pg, '.nav-page-title').textContent, '在 Telegram 记账');
      assert.equal(one(pg, '.nav-back').textContent, '个人');
      assert.deepEqual(warns, [], '没有出错');
    } finally {
      warnSpy.mock.restore();
    }
  });
});

// ---------------- 接线 ----------------
test('page-bar.js 在 sw.js 的 ASSETS（一行一个、两格缩排）；各子页面都用 pageBar、不再自己建 .nav-back', () => {
  assert.match(read('../sw.js'), /\n {2}'\.\/js\/ui\/page-bar\.js',\n/);
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
  for (const f of ['categories-page', 'info-page', 'keywords-page', 'invites-page', 'setup-page', 'appearance-page', 'tg-bot-page']) {
    const src = strip(read(`../js/ui/${f}.js`));
    assert.match(src, /from '\.\/page-bar\.js'/, `${f}.js import page-bar.js`);
    assert.match(src, /pageBar\(\{/, `${f}.js 用 pageBar`);
    assert.doesNotMatch(src, /class: 'nav-back'/, `${f}.js 不再自己建返回键`);
    assert.doesNotMatch(src, /backBtn\.focus\(/, `${f}.js 不直接 focus 返回键（经过 focusPageStart）`);
  }
  const inv = strip(read('../js/ui/invites-page.js'));
  assert.equal(inv.split('pageBar({').length - 1, 2, '邀请码两层都用 pageBar');
});
