// 登录页（js/ui/login.js）的邮箱、验证码两步：App 的「‹」（.login-back）都在、按了照样 flow.back()。
// - 真的挂 mountLogin，跑在最小的假 DOM 上（选择器只认单一复合选择器）。
// - 验证码步骤：meta 的 loginPending 放一组还没过期的码，start() 直接进验证码页。
// - 绝不连网：fetchFn 是会丢错的假函数；全域 fetch 也换成会丢错的假函数，最后检查一次都没被叫。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { depth, popLayer } from '../js/ui/nav.js';
import { mountLogin } from '../js/ui/login.js';

// ---------------- 假 DOM ----------------
class FakeNode {}
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// 单一复合选择器：tag、.class、#id、[attr]、[attr="v"]；逗号分开的清单也可以。其他一律丢错（不会悄悄对不到）
function parseCompound(str) {
  const out = { tag: null, id: null, classes: [], attrs: [] };
  let i = 0;
  const t = /^[a-zA-Z][\w-]*/.exec(str);
  if (t) { out.tag = t[0].toUpperCase(); i = t[0].length; }
  while (i < str.length) {
    const rest = str.slice(i);
    let m;
    if ((m = /^\.([\w-]+)/.exec(rest))) out.classes.push(m[1]);
    else if ((m = /^#([\w-]+)/.exec(rest))) out.id = m[1];
    else if ((m = /^\[([\w-]+)(?:="([^"]*)")?\]/.exec(rest))) out.attrs.push({ name: m[1], value: m[2] });
    else throw new Error(`假 DOM 不认得的选择器：${str}`);
    i += m[0].length;
  }
  return out;
}
function matches(el, sel) {
  return sel.split(',').map((s) => s.trim()).some((s) => {
    const c = parseCompound(s);
    if (c.tag && el.tagName !== c.tag) return false;
    if (c.id && el.getAttribute('id') !== c.id) return false;
    for (const k of c.classes) if (!el.classList.contains(k)) return false;
    for (const a of c.attrs) {
      if (!el.hasAttribute(a.name)) return false;
      if (a.value !== undefined && el.getAttribute(a.name) !== a.value) return false;
    }
    return true;
  });
}

function fakeDom() {
  let active = null;
  const textOf = (n) => (n instanceof FakeNode ? n.children.map(textOf).join('') : String(n));
  const adopt = (parent, c) => {
    if (c instanceof FakeNode) {
      if (c.parent) c.parent.children = c.parent.children.filter((x) => x !== c);
      c.parent = parent;
    } else c = String(c);
    parent.children.push(c);
  };
  const all = (root) => {
    const out = [];
    const walk = (n) => { for (const c of n.children) if (c instanceof FakeNode) { out.push(c); walk(c); } };
    walk(root);
    return out;
  };
  const rootOf = (n) => { let r = n; while (r.parent) r = r.parent; return r; };
  let body = null;
  const mk = (tag) => {
    const el = new FakeNode();
    let cls = [];
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [], parent: null, listeners: [], inert: false, disabled: false,
      value: '', dataset: {}, style: { setProperty(k, v) { this[k] = String(v); }, removeProperty(k) { delete this[k]; } },
      setAttribute(k, v) { el.attrs[k] = String(v); },
      getAttribute(k) { return has(el.attrs, k) ? el.attrs[k] : null; },
      hasAttribute(k) { return has(el.attrs, k); },
      removeAttribute(k) { delete el.attrs[k]; },
      append(...cs) { for (const c of cs) adopt(el, c); },
      appendChild(c) { adopt(el, c); return c; },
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
      // 同浏览器：藏起来（hidden）、inert、disabled、不在文件里的元素 focus() 不会成功
      focus() { if (reachable(el)) active = el; },
      blur() { if (active === el) active = null; },
      setSelectionRange() {},
    });
    Object.defineProperty(el, 'className', { get: () => cls.join(' '), set: (v) => { cls = String(v).split(/\s+/).filter(Boolean); } });
    Object.defineProperty(el, 'hidden', {
      get: () => el.hasAttribute('hidden'),
      set: (v) => { if (v) el.attrs.hidden = ''; else delete el.attrs.hidden; },
    });
    Object.defineProperty(el, 'textContent', { get: () => textOf(el), set: (v) => { el.replaceChildren(String(v)); } });
    Object.defineProperty(el, 'isConnected', { get: () => rootOf(el) === body });
    Object.defineProperty(el, 'firstElementChild', { get: () => el.children.find((c) => c instanceof FakeNode) ?? null });
    return el;
  };
  const reachable = (el) => {
    if (!el.isConnected || el.disabled) return false;
    for (let n = el; n instanceof FakeNode; n = n.parent) if (n.hidden || n.inert) return false;
    return true;
  };
  body = mk('body');
  const doc = {
    body, documentElement: mk('html'), visibilityState: 'visible',
    createElement: (t) => mk(t),
    createElementNS: (ns, t) => mk(t),
    addEventListener() {}, removeEventListener() {},
  };
  // 同浏览器：没有焦点（或有焦点的元素不在文件里了）→ activeElement 是 body
  Object.defineProperty(doc, 'activeElement', { get: () => (active && active.isConnected ? active : body) });
  return { doc };
}

// 事件从 target 冒泡到它「当下」的祖先
function fire(target, type) {
  const ev = { type, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  for (let n = target; n instanceof FakeNode; n = n.parent) {
    for (const l of [...n.listeners]) if (l.type === type) l.fn(ev);
  }
  return ev;
}

// 没有 visualViewport：键盘上移那段不跑（跟这个 Task 无关）
function fakeWindow() {
  const on = [];
  return {
    addEventListener(type, fn) { on.push({ type, fn }); },
    removeEventListener(type, fn) { const i = on.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) on.splice(i, 1); },
    dispatchEvent(e) { for (const l of [...on]) if (l.type === e.type) l.fn(e); return true; },
  };
}

const flush = () => new Promise((r) => setImmediate(r));
async function until(cond, what) {
  for (let i = 0; i < 50 && !cond(); i += 1) await flush();
  assert.ok(cond(), `等不到：${what}`);
}

// ---------------- 假资料 ----------------
const NOW = Date.parse('2026-12-18T12:30:00Z');
const EMAIL = 'me@example.com';

function fakeStore(meta = {}) {
  const m = new Map(Object.entries(meta));
  return {
    meta: m,
    getMeta: async (k) => (m.has(k) ? m.get(k) : null),
    setMeta: async (k, v) => { m.set(k, v); return v; },
    setMetas: async (o) => { for (const [k, v] of Object.entries(o)) m.set(k, v); },
  };
}
// 还没过期的验证码（刚寄出）
const PENDING = { loginPending: { email: EMAIL, sentAt: NOW } };

/**
 * 换上假 DOM、假 window，挂 mountLogin，跑 fn；结束 destroy、还原全域。
 * code：true＝meta 里有还没过期的验证码（一开页就是验证码步骤）。
 */
async function withLogin(t, { code = false } = {}, fn) {
  const keys = ['document', 'Node', 'window', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const keep = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const { doc } = fakeDom();
  const win = fakeWindow();
  globalThis.document = doc;
  globalThis.Node = FakeNode;
  globalThis.window = win;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const stray = [];
  const fetchSpy = t.mock.method(globalThis, 'fetch', (url) => { stray.push(String(url)); throw new Error(`测试不准连网：${url}`); });
  let view = null;
  try {
    assert.equal(depth(), 0, '前提：没有浮层');
    const root = doc.createElement('div');
    doc.body.append(root);
    const store = fakeStore(code ? PENDING : {});
    const fetchFn = (url) => Promise.reject(new Error(`测试不准连网：${url}`));
    view = mountLogin(root, { store, fetchFn, onSignedIn: () => {}, now: () => NOW });
    const step = (name) => {
      const found = root.querySelectorAll(`section[data-step="${name}"]`);
      assert.equal(found.length, 1, `${name} 步骤要刚好一个`);
      return found[0];
    };
    const shownStep = () => ['welcome', 'email', 'code'].filter((n) => !step(n).hidden);
    const first = code ? 'code' : 'welcome';
    await until(() => shownStep().join() === first, `一开页是 ${first} 步骤`);
    await fn({ doc, root, flow: view.flow, step, shownStep });
    assert.deepEqual(stray, [], '没有用全域 fetch 连网');
  } finally {
    if (view) view.destroy();
    for (let i = 0; i < 5 && depth() > 0; i += 1) popLayer();
    fetchSpy.mock.restore();
    t.mock.timers.reset();
    for (const k of keys) {
      if (keep[k]) Object.defineProperty(globalThis, k, keep[k]);
      else delete globalThis[k];
    }
  }
}

// 换步骤是同步的（flow.set → render）；保险起见再等一轮
async function go(ctx, action, want) {
  action();
  await until(() => ctx.shownStep().join() === want, `换到 ${want} 步骤`);
  assert.equal(ctx.flow.state.step, want);
}

const backs = (node) => node.querySelectorAll('.login-back');
const focusedId = (doc) => doc.activeElement.getAttribute('id');

async function appBackStillWorks(ctx) {
  const code = ctx.step('code');
  const b1 = backs(code);
  assert.equal(b1.length, 1, '验证码步骤有 App 的「‹」');
  assert.equal(b1[0].getAttribute('aria-label'), '返回，换一个邮箱');
  await go(ctx, () => fire(b1[0], 'click'), 'email');
  const b2 = backs(ctx.step('email'));
  assert.equal(focusedId(ctx.doc), 'login-title-email', '回到邮箱步骤：焦点在标题');
  assert.equal(b2.length, 1, '邮箱步骤有 App 的「‹」');
  assert.equal(b2[0].getAttribute('aria-label'), '返回');
  await go(ctx, () => fire(b2[0], 'click'), 'welcome');
}

test('邮箱、验证码两步都有 App 的「‹」，按了照样 flow.back()；焦点落在栏位或标题、不落空', async (t) => {
  await withLogin(t, { code: true }, async (ctx) => {
    assert.equal(focusedId(ctx.doc), 'login-code', '一开页在验证码栏');
    await appBackStillWorks(ctx);
    assert.equal(focusedId(ctx.doc), 'login-title-welcome', '回到欢迎页：焦点在标题');
    await go(ctx, () => ctx.flow.goEmail(), 'email');
    assert.equal(focusedId(ctx.doc), 'login-email', '从欢迎页进邮箱步骤：焦点在邮箱栏');
  });
});
