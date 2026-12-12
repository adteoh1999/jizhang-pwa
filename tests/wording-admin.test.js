// 第 6 件 Task 8：「站主」改「管理的人」、服务器两句旧句子在 App 显示时换字、邀请码页标题改「邀请朋友」
// （设计附录 A；简报 .superpowers/sdd/2026-12-11-nav-theme/task-8-brief.md）。
// - 服务器不改：假服务器照旧回原句（「不能移除站主」、「…请先在 PWA 设置里解除连接」），画面拿到的是附录 A 的新句。
// - 邀请码页、明细页跑在最小的假 DOM 上（照抄 tests/tg-no-back.test.js 的假 DOM，不在 Telegram 里：有 App 的返回键）。
// - 绝不连网：邀请码的 fetchFn 用假的；全域 fetch 换成会丢错的假函数，最后检查一次都没被叫。
// - 护栏：js/ 底下（去掉 // 与 /* */ 注释之后）给用户看的字串不再有「站主」；允许清单写死在 ALLOWED。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { depth, popLayer } from '../js/ui/nav.js';
import { _resetTgChrome } from '../js/tg-chrome.js';
import { openInvitesPage, INVITE_TEXT } from '../js/ui/invites-page.js';
import { callInvites } from '../js/admin-api.js';
import { tgLink } from '../js/tg-api.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { OWNER_FLAG_KEY } from '../js/owner-check.js';
import { SUPABASE_URL } from '../js/config.js';

const ROOT = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');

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

// ---------------- 附录 A 的句子（逐字） ----------------
const ADMIN_OLD = '不能移除站主'; // 服务器原句（invites remove_user 的 403）
const ADMIN_NEW = '不能移除管理的人';
const TG_OLD = '这个邮箱已连接另一个 Telegram，请先在 PWA 设置里解除连接'; // 服务器原句（tg-link user_taken）
const TG_NEW = '这个邮箱已连接另一个 Telegram，请先在 PWA 的「个人」页解除连接';
const APP_NEW = '如果不想让这个 Telegram 使用这本账，请到手机 PWA 的「个人」页按「解除 Telegram 连接」。';
const GENERIC = '暂时无法完成，请稍后再试';

// ---------------- 假资料、环境 ----------------
const FAR = Date.parse('2099-01-01T00:00:00Z');
const SESSION = { access_token: 'tok-A', refresh_token: 'ref-A', expires_at: FAR, user_id: 'u-A', email: 'a@example.invalid', platform: 'pwa' };
const INV = { code: 'K7MPQ4XZ', max_uses: 1, used_count: 1, active: true, expires_at: null, note: '', created_at: '2026-11-25T01:00:00+00:00', status: 'active' };
// 「用这个码注册的人」：第一个是管理的人（owner），第二个是一般用户
const USES = [
  { id: 1, email: 'a@example.invalid', used_at: '2026-11-25T02:00:00+00:00', deleted: false, owner: true, pending: false },
  { id: 2, email: 'b@example.invalid', used_at: '2026-12-01T16:30:00+00:00', deleted: false, owner: false, pending: false },
];
const res = (status, obj) => new Response(obj === undefined ? null : JSON.stringify(obj), { status });

// 假后端：只认 invites 的 list／uses
function fakeNet() {
  const calls = [];
  const fetchFn = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url).replace(SUPABASE_URL, ''), action: body && body.action });
    if (String(url) === `${SUPABASE_URL}/functions/v1/invites` && body) {
      if (body.action === 'list') return res(200, { invites: [INV] });
      if (body.action === 'uses') return res(200, { uses: USES });
    }
    throw new Error(`测试没准备这个请求：${body && body.action}`);
  };
  return { calls, fetchFn };
}

/** 换上假 DOM、假 window（不在 Telegram 里），跑 fn；结束关掉所有层、还原全域。 */
async function withDom(t, fn) {
  const keys = ['document', 'Node', 'window', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const keep = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const store = createStore({ db: createMemoryDb() });
  await store.init();
  await store.setMetas({ session: SESSION, [OWNER_FLAG_KEY]: { userId: 'u-A', value: true, checkedAt: Date.now() } });
  const dom = fakeDom();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.window = fakeWindow();
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const stray = [];
  const fetchSpy = t.mock.method(globalThis, 'fetch', (url) => { stray.push(String(url)); throw new Error(`测试不准连网：${url}`); });
  _resetTgChrome();
  try {
    assert.equal(depth(), 0, '前提：没有浮层');
    const net = fakeNet();
    const top = () => {
      const pages = dom.doc.body.querySelectorAll('.nav-page');
      assert.ok(pages.length > 0, '有子页面');
      return pages.at(-1);
    };
    await fn({ doc: dom.doc, store, net, top });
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

async function openList({ store, net, top }) {
  openInvitesPage(store, { userId: 'u-A', fetchFn: net.fetchFn });
  await until(() => top().querySelectorAll('.invite-row').length === 1, '邀请码清单载入');
}

// ---------------- 邀请码页 ----------------
test('邀请码明细：管理的人那列标签是「管理的人」', async (t) => {
  await withDom(t, async (env) => {
    await openList(env);
    fire(one(env.top(), '.invite-row'), 'click');
    await until(() => depth() === 2 && env.top().querySelectorAll('.use-row').length === 2, '明细的「用这个码注册的人」载入');
    const page = env.top();
    const rows = page.querySelectorAll('.use-row');
    const tag = one(page, '.use-tag');
    assert.ok(rows[0].contains(tag), '标签在管理的人那列（第一列）');
    assert.equal(tag.textContent, '管理的人');
    assert.equal(rows[1].querySelectorAll('.use-tag').length, 0, '一般用户那列没有标签');
    assert.ok(!page.textContent.includes('站主'), '明细页整页没有「站主」');
  });
  assert.equal(INVITE_TEXT.ownerTag, '管理的人');
});

test('邀请朋友页：INVITE_TEXT.title 与 detailBack 都是「邀请朋友」；打开页面，大标题字是「邀请朋友」', async (t) => {
  await withDom(t, async (env) => {
    await openList(env);
    const page = env.top();
    assert.equal(one(page, '.nav-page-title').textContent, '邀请朋友', '邀请码页的大标题');
    assert.equal(one(page, '.nav-back').textContent, '个人', '返回字照旧（Task 7 已改「个人」）');
    fire(one(page, '.invite-row'), 'click');
    await until(() => depth() === 2, '明细推入');
    assert.equal(one(env.top(), '.nav-back').textContent, '邀请朋友', '明细页的返回字');
  });
  assert.equal(INVITE_TEXT.title, '邀请朋友');
  assert.equal(INVITE_TEXT.detailBack, '邀请朋友');
  // 页面里其他字不变
  assert.equal(INVITE_TEXT.add, '新增邀请码');
  assert.equal(INVITE_TEXT.empty, '还没有邀请码');
  assert.equal(INVITE_TEXT.disable, '停用这个邀请码');
  assert.equal(INVITE_TEXT.offline, '需要网络才能管理邀请码');
});

// ---------------- 服务器句子：App 显示时换 ----------------
test('callInvites 403「不能移除站主」→ 画面拿到「不能移除管理的人」；其他服务器句子照原样', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const r = await callInvites(async () => res(403, { error: ADMIN_OLD }), 'tok', 'remove_user', { code: 'K7MPQ4XZ', use_id: 1 });
  assert.deepEqual(r, { ok: false, status: 403, error: ADMIN_NEW });
  for (const [status, s] of [[404, '找不到这个用户'], [404, '找不到这个邀请码'], [403, '没有权限'], [400, '看不懂这个请求']]) {
    assert.equal((await callInvites(async () => res(status, { error: s }), 'tok', 'list')).error, s, `${s} 照原样`);
  }
  assert.equal((await callInvites(async () => res(403, { error: '点这里 evil.com' }), 'tok', 'list')).error, GENERIC, '白名单外照旧换成通用句');
});

test('tg 409 user_taken → 画面拿到附录 A 的新句（code、retry 照旧）；其他句子照原样', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const r = await tgLink(async () => res(409, { code: 'user_taken', error: TG_OLD }), 'tok', 'bind', { initData: 'x' });
  assert.deepEqual(r, { ok: false, status: 409, code: 'user_taken', error: TG_NEW, retry: false });
  const g = await tgLink(async () => res(409, { code: 'telegram_taken', error: '这个 Telegram 已连接另一个邮箱' }), 'tok', 'bind', { initData: 'x' });
  assert.equal(g.error, '这个 Telegram 已连接另一个邮箱');
});

// ---------------- 读原始码：去掉 // 与 /* */ 注释 ----------------
// 换成空白、换行留着（长度、行号不变）。字串 '…' "…"、模板 `…`（含 ${…} 巢状）、正则字面量原样留着（网址里的 // 不会被当注释）。
function stripComments(src) {
  const out = [];
  const stack = []; // 遇到 { 推 '{'；模板里遇到 ${ 推 '${'；} 弹出 '${' 就回到模板
  const n = src.length;
  let i = 0;
  let prev = ''; // 上一个记号的最后一个字元（判断 / 是除号还是正则）
  let word = ''; // 上一个记号是识别字时的字（return /x/ 之类）
  const blank = (a, b) => out.push(src.slice(a, b).replace(/[^\n]/g, ' '));
  const keep = (a, b) => out.push(src.slice(a, b));
  const KW = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof']);
  const template = () => { // i 在模板内容的开头（` 或 } 之后）
    const a = i;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '`') { i += 1; keep(a, i); prev = ')'; word = ''; return; }
      if (c === '$' && src[i + 1] === '{') { i += 2; keep(a, i); stack.push('${'); prev = '('; word = ''; return; }
      i += 1;
    }
    keep(a, n);
  };
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      const a = i;
      while (i < n && src[i] !== '\n') i += 1;
      blank(a, i);
    } else if (c === '/' && d === '*') {
      const a = i;
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
      blank(a, i);
    } else if (c === "'" || c === '"') {
      const a = i;
      i += 1;
      while (i < n && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1;
      i += 1;
      keep(a, i); prev = ')'; word = '';
    } else if (c === '`') {
      i += 1; out.push('`'); template();
    } else if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev) || KW.has(word))) {
      // 正则字面量：到同一行没被跳脱、不在 [...] 里的 /，再加旗标
      const a = i;
      i += 1;
      let cls = false;
      while (i < n && src[i] !== '\n') {
        const x = src[i];
        if (x === '\\') { i += 2; continue; }
        if (x === '[') cls = true;
        else if (x === ']') cls = false;
        else if (x === '/' && !cls) break;
        i += 1;
      }
      i += 1;
      while (i < n && /[a-z]/i.test(src[i])) i += 1;
      keep(a, i); prev = ')'; word = '';
    } else if (/[\w$]/.test(c)) {
      const a = i;
      while (i < n && /[\w$]/.test(src[i])) i += 1;
      keep(a, i); prev = 'a'; word = src.slice(a, i);
    } else if (/\s/.test(c)) {
      keep(i, i + 1); i += 1;
    } else if (c === '{') {
      stack.push('{'); keep(i, i + 1); i += 1; prev = '{'; word = '';
    } else if (c === '}') {
      i += 1;
      out.push('}');
      if (stack.pop() === '${') template();
      else { prev = '}'; word = ''; }
    } else {
      keep(i, i + 1); i += 1; prev = c; word = '';
    }
  }
  return out.join('');
}

test('app.js：解除连接提醒是附录 A 的新句', () => {
  const app = stripComments(read('js/app.js'));
  const i = app.indexOf('onCancelUncertain: (linked) => messageDialog({');
  assert.ok(i >= 0, '找得到 onCancelUncertain 的对话框');
  const j = app.indexOf('}),', i);
  assert.ok(j > i, '找得到对话框的结尾');
  assert.ok(app.slice(i, j).includes(`message: '${APP_NEW}',`), '对话框的句子是附录 A 的新句');
  assert.ok(!app.includes('PWA 的设置里'), '旧句不在了');
});

// ---------------- 护栏：js/ 底下给用户看的字串不再有「站主」 ----------------
const JS_FILES = readdirSync(new URL('js/', ROOT), { recursive: true })
  .map((f) => String(f).split('\\').join('/'))
  .filter((f) => f.endsWith('.js'))
  .map((f) => `js/${f}`)
  .sort();

test('护栏：去注释工具只去注释——字串、模板、正则原样留着，长度与换行位置不变；js/ 底下被整行清掉的都是注释行', () => {
  const cases = [
    { src: "const a = '站主 // 不是注释'; // 站主注释一", keep: ["'站主 // 不是注释'"], drop: ['站主注释一'] },
    { src: 'const b = "x /* 不是注释 */ 站主"; /* 站主注释二 */ const z = 1;', keep: ['"x /* 不是注释 */ 站主"', 'const z = 1;'], drop: ['站主注释二'] },
    { src: 'const c = `${"//"} 站主 ${x /* 站主注释三 */} ${`里 // ${y}`} 尾`;', keep: ['`${"//"} 站主 ${x ', '${`里 // ${y}`} 尾`'], drop: ['站主注释三'] },
    { src: 'const r = /\\/\\/ 站主/g; // 站主注释四', keep: ['/\\/\\/ 站主/g'], drop: ['站主注释四'] },
    { src: 'if (ok) return /[/*]站主/.test(s); /** 站主注释五\n * 第二行\n */\nconst u = "https://x.y/站主";', keep: ['/[/*]站主/.test(s)', 'const u = "https://x.y/站主";'], drop: ['站主注释五', '第二行'] },
    { src: 'const q = a / b / c; // 站主注释六', keep: ['const q = a / b / c;'], drop: ['站主注释六'] },
  ];
  for (const { src, keep, drop } of cases) {
    const s = stripComments(src);
    assert.equal(s.length, src.length, `长度不变：${src}`);
    assert.deepEqual([...s].map((ch, k) => (ch === '\n' ? k : -1)).filter((k) => k >= 0), [...src].map((ch, k) => (ch === '\n' ? k : -1)).filter((k) => k >= 0), `换行位置不变：${src}`);
    for (const k of keep) assert.ok(s.includes(k), `要留着：${k}（${src}）`);
    for (const k of drop) assert.ok(!s.includes(k), `要清掉：${k}（${src}）`);
  }
  // 整个 js/：被整行清掉的行，原本要是注释行（// 、/*、* 开头）——去注释工具没有把程式当注释吃掉
  assert.ok(JS_FILES.length > 50, `前提：扫到 js/ 底下的档（现在 ${JS_FILES.length} 个）`);
  const eaten = [];
  for (const f of JS_FILES) {
    const src = read(f);
    const s = stripComments(src);
    assert.equal(s.length, src.length, `${f} 长度不变`);
    const a = src.split('\n');
    const b = s.split('\n');
    a.forEach((line, k) => {
      const t = line.trim();
      if (t !== '' && b[k].trim() === '' && !(t.startsWith('//') || t.startsWith('/*') || t.startsWith('*'))) eaten.push(`${f}:${k + 1}`);
    });
  }
  assert.deepEqual(eaten, [], '被整行清掉、但不像注释的行');
});

// 允许清单（写死；找的是去注释后的原文，每一项都要刚好找到一次，找不到＝清单过期，要跟着改）
const ALLOWED = [
  // 服务器原句：白名单照旧认得，对照表的键（App 显示时换成「不能移除管理的人」）
  { file: 'js/admin-api.js', within: 'const SERVER_MESSAGES = [', until: '];', text: `'${ADMIN_OLD}'` },
  { file: 'js/admin-api.js', within: 'const SHOW_AS = {', until: '}', text: `'${ADMIN_OLD}':` },
  // 只进 console、不给用户看（测试盘点 C 的四个位置）
  { file: 'js/owner-check.js', text: 'console.warn(`[owner] 站主判断失败：' },
  { file: 'js/ui/invites-page.js', text: 'console.warn(`[invites] 改站主快取失败：' },
  { file: 'js/ui/settings.js', text: 'console.warn(`[settings] 站主判断出错：' },
  { file: 'js/ui/settings.js', text: 'console.warn(`[settings] 读站主快取出错：' },
];

test('护栏：js/ 底下给用户看的字串不再有「站主」（注释不算；只剩允许清单：服务器原句两处、console 四处）', () => {
  assert.ok(JS_FILES.includes('js/admin-api.js') && JS_FILES.includes('js/ui/invites-page.js'), '前提：根目录与子资料夹都扫到');
  const code = new Map(JS_FILES.map((f) => [f, stripComments(read(f))]));
  const ranges = [];
  const missing = [];
  for (const a of ALLOWED) {
    const s = code.get(a.file) ?? '';
    let from = 0;
    let to = s.length;
    if (a.within) {
      from = s.indexOf(a.within);
      to = from >= 0 ? s.indexOf(a.until, from + a.within.length) : -1;
      if (from < 0 || to < 0) { missing.push(`${a.file}：找不到 ${a.within}…${a.until}`); continue; }
    }
    const part = s.slice(from, to);
    const at = part.indexOf(a.text);
    if (at < 0 || part.indexOf(a.text, at + 1) >= 0) { missing.push(`${a.file}：${a.text} 要刚好一次`); continue; }
    ranges.push({ file: a.file, start: from + at, end: from + at + a.text.length });
  }
  const bad = [];
  for (const [f, s] of code) {
    for (let i = s.indexOf('站主'); i >= 0; i = s.indexOf('站主', i + 1)) {
      if (ranges.some((r) => r.file === f && i >= r.start && i + 2 <= r.end)) continue;
      const line = s.slice(0, i).split('\n').length;
      bad.push(`${f}:${line}: ${s.split('\n')[line - 1].trim()}`);
    }
  }
  assert.deepEqual({ bad, missing }, { bad: [], missing: [] });
});
