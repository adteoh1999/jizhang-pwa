// 第 6 件 Task 6：Telegram bot 子页面（js/ui/tg-bot-page.js 的 openTgBotPage）与个人页管理区「Telegram bot ›」那列
// （设计 §4.5、附录 A；简报 .superpowers/sdd/2026-12-11-nav-theme/task-6-brief.md）。
// 跑在最小的假 DOM 上（选择器、事件冒泡、focus 规则照 tests/appearance-page.test.js；挂设置页照 tests/me-page.test.js 的 withPages），
// 用真的 dom.js、icons.js、nav.js、dialogs.js、settings.js、tg-admin-actions.js、tg-api.js。
// fetch 一律换成假的（只认 tg-admin，其他网址直接丢错），绝不连网。localStorage 换成假的（finally 还原）。
// 设置页挂上时会开 setInterval（同步诊断）、关页有 450ms 后备计时：一律用假计时器，测试结束不留计时器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountSettings } from '../js/ui/settings.js';
import { depth, popLayer } from '../js/ui/nav.js';
import { OWNER_FLAG_KEY } from '../js/owner-check.js';
import { TG_STATUS_KEY } from '../js/tg-status.js';

// 还没写 tg-bot-page.js 之前：整档照样载得进来，各条红在「功能缺失」（不是 import 失败；同 me-page.test.js 的 syncStatus）
const pageMod = await import('../js/ui/tg-bot-page.js').catch(() => ({}));
const openTgBotPage = (...a) => {
  assert.equal(typeof pageMod.openTgBotPage, 'function', 'js/ui/tg-bot-page.js 要 export openTgBotPage');
  return pageMod.openTgBotPage(...a);
};

const TG_LABELS = ['设定', '检查', '暂停'];

// ---------------- 假 DOM（照 tests/appearance-page.test.js） ----------------
class FakeNode {}
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// 选择器：逗号分开的清单；每一段是几个复合选择器，中间是空白（后代）或 >（子）；复合＝标签、.class、#id、[属性]、[属性="值"]，
// 加上 :not([属性])、:not([属性="值"])（dialogs.js 的 FOCUSABLE 用到）。其他一律报错，免得测试悄悄对不到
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
    } else c = String(c); // 同真的 DOM：不是节点的一律转成字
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
      // 同浏览器：藏起来（hidden）、inert、disabled、不在文件里的元素 focus() 不会成功
      focus() { if (reachable(el)) doc.activeElement = el; },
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
  const reachable = (el) => {
    if (!el.isConnected || el.disabled) return false;
    for (let n = el; n instanceof FakeNode; n = n.parent) if (n.hidden || n.inert) return false;
    return true;
  };
  const body = mk('body');
  const html = mk('html');
  Object.assign(doc, {
    body, documentElement: html, activeElement: body, hidden: false,
    createElement: (t) => mk(t),
    createElementNS: (ns, t) => mk(t),
    addEventListener() {}, removeEventListener() {},
    contains: (n) => body.contains(n),
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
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
    addEventListener(type, fn) { on.push({ type, fn }); },
    removeEventListener(type, fn) { const i = on.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) on.splice(i, 1); },
    dispatchEvent(e) { for (const l of [...on]) if (l.type === e.type) l.fn(e); return true; },
  };
}

const one = (root, sel) => {
  const found = root.querySelectorAll(sel);
  assert.equal(found.length, 1, `${sel} 要刚好一个（现在 ${found.length} 个）`);
  return found[0];
};
const onePage = (dom) => one(dom.doc.body, '.nav-page');
const labelOf = (row) => one(row, '.inset-row-label').textContent;
const ariaOf = (rows) => rows.map((r) => r.getAttribute('aria-disabled'));
const flush = () => new Promise((r) => setImmediate(r));
// 等非同步流程（取 session 的锁、fetch、对话框）走到某一步；最多等 50 轮
async function until(cond, what) {
  for (let i = 0; i < 50 && !cond(); i += 1) await flush();
  assert.ok(cond(), `等不到：${what}`);
}

// ---------------- openTgBotPage 本身 ----------------
// 换上假 DOM、假 window 跑 fn；结束关掉所有层、还原全域
async function withEnv(t, fn) {
  const keys = ['document', 'Node', 'window', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const keep = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const dom = fakeDom();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.window = fakeWindow();
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    assert.equal(depth(), 0, '前提：没有浮层');
    await fn({ dom });
  } finally {
    for (let i = 0; i < 5 && depth() > 0; i += 1) popLayer();
    t.mock.timers.reset();
    for (const k of keys) {
      if (keep[k]) Object.defineProperty(globalThis, k, keep[k]);
      else delete globalThis[k];
    }
  }
}

// 假的三列（照 settings.js adminRowEl 的样子：button.inset-row.is-action > span.inset-row-label）
const fakeRows = (dom, labels) => labels.map((text) => {
  const b = dom.mk('button');
  b.className = 'inset-row is-action';
  const l = dom.mk('span');
  l.className = 'inset-row-label';
  l.textContent = text;
  b.append(l);
  return b;
});

test('Telegram bot 页：标题「Telegram bot」、返回「个人」、三列照传进来的顺序', async (t) => {
  // 顺序故意打乱：页面不自己排，传什么顺序就放什么顺序
  for (const order of [TG_LABELS, [TG_LABELS[2], TG_LABELS[0], TG_LABELS[1]]]) {
    await withEnv(t, ({ dom }) => {
      const rows = fakeRows(dom, order);
      const ui = openTgBotPage({ rows });
      assert.equal(typeof ui.close, 'function', '回 { close }');
      assert.equal(depth(), 1, '推入一层');
      const pg = onePage(dom);
      assert.equal(pg.parent, dom.doc.body, '页面加在 body 上');
      assert.equal(pg.getAttribute('role'), 'dialog');
      assert.equal(pg.getAttribute('aria-modal'), 'true');
      const title = one(pg, '.nav-page-bar .nav-page-title');
      assert.equal(title.tagName, 'H2');
      assert.equal(title.textContent, 'Telegram bot');
      assert.ok(title.getAttribute('id'), '标题有 id');
      assert.equal(pg.getAttribute('aria-labelledby'), title.getAttribute('id'), '页面名字＝标题');
      const back = one(pg, '.nav-page-bar .nav-back');
      assert.equal(back.tagName, 'BUTTON');
      assert.equal(back.textContent, '个人');
      // 三列原样（同一批元素、同一个顺序）放进一组 inset-group；这一组在 .nav-page-body 里
      const group = one(pg, '.nav-page-body .inset-group');
      assert.deepEqual(group.children, rows, '原样放进去：同一批元素、照传进来的顺序、没有别的东西');
      assert.deepEqual(group.children.map(labelOf), order);
      ui.close();
      assert.equal(depth(), 0);
    });
  }
});

test('Telegram bot 页：打开时焦点在返回键；返回键关掉这一层；关页时焦点回到打开它的那一列，那一列不在了或藏起来就叫 restoreFocus；任何途径关页都叫一次 onClosed', async (t) => {
  await withEnv(t, ({ dom }) => {
    const box = dom.mk('section');
    const opener = dom.mk('button');
    box.append(opener);
    dom.doc.body.append(box);
    let restored = 0;
    let closedN = 0;
    const opts = () => ({ rows: fakeRows(dom, TG_LABELS), restoreFocus: () => { restored += 1; }, onClosed: () => { closedN += 1; } });

    // ① 返回键关：焦点回到那一列
    opener.focus();
    const ui = openTgBotPage(opts());
    assert.equal(dom.doc.activeElement, one(onePage(dom), '.nav-back'), '打开时焦点在返回键');
    fire(one(onePage(dom), '.nav-back'), 'click');
    assert.equal(depth(), 0, '返回键关掉这一层');
    assert.equal(dom.doc.activeElement, opener);
    assert.equal(restored, 0);
    assert.equal(closedN, 1, '返回键关：onClosed 一次');
    ui.close(); // 已关再关：不做事
    assert.equal(closedN, 1, '已关再关：不再叫');
    t.mock.timers.tick(450); // 退场后备：页面拿掉

    // ② popLayer（Esc、Telegram 返回）关；那一列已经不在文件里 → restoreFocus
    opener.focus();
    openTgBotPage(opts());
    opener.remove();
    popLayer();
    assert.equal(depth(), 0);
    assert.equal(restored, 1, '那一列不在了：叫 restoreFocus');
    assert.equal(closedN, 2, 'popLayer 关：onClosed 一次');
    t.mock.timers.tick(450);

    // ③ close() 关；那一列还在、但所在的区被藏起来（管理区藏起来）→ restoreFocus
    box.append(opener);
    opener.focus();
    const ui3 = openTgBotPage(opts());
    box.hidden = true;
    ui3.close();
    assert.equal(restored, 2, '那一列被藏起来：叫 restoreFocus');
    assert.equal(closedN, 3, 'close() 关：onClosed 一次');
    t.mock.timers.tick(450);
    assert.equal(dom.doc.body.querySelectorAll('.nav-page').length, 0, '三次的页面都拿掉了');
  });
});

// ---------------- 个人页「Telegram bot ›」→ 子页面（照 tests/me-page.test.js 的 withPages 挂设置页） ----------------
const S = { user_id: 'u-A', email: 'me@x.com' };
const IDLE = { state: 'idle', txPending: 0, pending: 0, errors: 0, txErrors: 0 };
const DIAG = { lastRunAt: null, lastResult: null, lastAdopted: 0, failures: 0, runningSince: null };

// owner：站主快取（24 小时内问过）；session 放进 meta（getValidSession 读的），token 一小时后才到期（不会去换新）
function fakeStore() {
  const meta = new Map();
  meta.set(OWNER_FLAG_KEY, { userId: 'u-A', value: true, checkedAt: Date.now() });
  meta.set(TG_STATUS_KEY, { userId: 'u-A', linked: true, label: '@zed' });
  meta.set('session', { access_token: 'tok-A', refresh_token: 'ref-A', expires_at: Date.now() + 3600_000, ...S });
  return {
    meta,
    getMeta: async (k) => meta.get(k) ?? null,
    setMeta: async (k, v) => { meta.set(k, v); return v; },
    keywords: () => [],
    myPhoto: () => null,
    subscribe: () => () => {},
  };
}
const fakeSync = () => ({ status: () => IDLE, diagnostics: () => DIAG, subscribe: () => () => {}, stop() {} });

// 假 fetch：只认 tg-admin；每一次回一个由测试决定什么时候结束的回应（gates）。其他网址直接丢错（绝不连网）
function fakeAdminFetch(t) {
  const calls = [];
  const gates = [];
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (!String(url).includes('tg-admin')) throw new Error(`测试没准备这个网址：${url}`);
    calls.push(JSON.parse(init.body));
    let resolve;
    const p = new Promise((r) => { resolve = r; });
    gates.push(resolve);
    return p;
  });
  return { calls, gates };
}
// 「检查」成功的回应（tg-api.js tgAdminStatus 认得的栏位）
const STATUS_OK = { status: 200, json: async () => ({ ok: true, webhook: 'ok', pending: 0, lastErrorAt: null, aiUsed24h: 3 }) };

/** 照 app.js 搭设置、个人两页（各自一个 .screen：大标题＋.screen-content），挂设置页（站主），等快取读完再跑 fn。 */
async function withPages(t, fn) {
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
  // 设置页把出错 catch 成 console.warn：有印就是画坏了（不然测试会悄悄过）
  const warns = [];
  const warnSpy = t.mock.method(console, 'warn', (...a) => { warns.push(a.join(' ')); });
  try {
    assert.equal(depth(), 0, '前提：没有浮层');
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
    mountSettings(set.content, fakeStore(), { session: S, sync: fakeSync(), telegram: null, meRoot: me.content });
    await flush();
    await fn({ dom, meRoot: me.content, meTitle: me.title });
    assert.deepEqual(warns, [], '挂载、开页、按钮流程都没有出错');
  } finally {
    for (let i = 0; i < 5 && depth() > 0; i += 1) popLayer();
    warnSpy.mock.restore();
    t.mock.timers.reset();
    for (const k of keys) {
      if (keep[k]) Object.defineProperty(globalThis, k, keep[k]);
      else delete globalThis[k];
    }
  }
}

// 个人页管理区「Telegram bot」那一列（区标题「管理」）
function tgBotRow(meRoot) {
  const admin = meRoot.querySelectorAll('section').filter((s) => { const hd = s.querySelector('.settings-header'); return hd && hd.textContent === '管理'; });
  assert.equal(admin.length, 1, '管理区刚好一个');
  assert.equal(admin[0].hidden, false, '前提：站主看得到管理区');
  const rows = admin[0].querySelectorAll('.inset-row').filter((r) => labelOf(r) === 'Telegram bot');
  assert.equal(rows.length, 1, '「Telegram bot」那列刚好一个');
  return rows[0];
}
// 照手指的做法：按下去那列先拿到焦点，再 click
function press(row) { row.focus(); fire(row, 'click'); }
const pageRows = (dom) => one(onePage(dom), '.nav-page-body .inset-group').children;

test("设置：按「Telegram bot」→ 开页，三列 label 是「设定／检查／暂停」；按「检查」→ tgAdmin.click('tg-status')", async (t) => {
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    assert.equal(dom.doc.body.querySelectorAll('.nav-page').length, 0, '前提：还没有子页面');
    const row = tgBotRow(meRoot);
    press(row);
    // 真的开出子页面：推入一层、标题对、返回字对
    assert.equal(depth(), 1, '按了推入一层');
    const pg = onePage(dom);
    assert.equal(one(pg, '.nav-page-title').textContent, 'Telegram bot');
    assert.equal(one(pg, '.nav-back').textContent, '个人');
    assert.equal(dom.doc.activeElement, one(pg, '.nav-back'), '焦点在返回键');
    // 三列：adminRowEl 产生的动作列（照 adminRows 的顺序）
    const rows = pageRows(dom);
    assert.deepEqual(rows.map(labelOf), TG_LABELS);
    for (const r of rows) {
      assert.equal(r.tagName, 'BUTTON');
      assert.equal(r.className, 'inset-row is-action');
      assert.equal(r.getAttribute('aria-disabled'), null, '没在忙：不停用');
    }
    // 个人页本身照旧没有这三列（me-page.test.js:627）
    const meLabels = meRoot.querySelectorAll('.inset-row-label').map((l) => l.textContent);
    for (const gone of TG_LABELS) assert.ok(!meLabels.includes(gone), `个人页没有「${gone}」`);

    // 按「检查」→ tgAdmin.click('tg-status')：问 tg-admin 的 status；忙碌时三颗都停用、只有「检查」改字
    fire(rows[1], 'click');
    assert.deepEqual(ariaOf(rows), ['true', 'true', 'true'], '忙碌：三颗都 aria-disabled');
    assert.deepEqual(rows.map(labelOf), ['设定', '正在检查…', '暂停']);
    await until(() => net.calls.length === 1, '叫 tg-admin');
    assert.deepEqual(net.calls, [{ action: 'status' }]);
    // 回应 → 三颗恢复；跳出「检查」的对话框（tgStatusText 的标题「正常」）
    net.gates[0](STATUS_OK);
    await until(() => dom.doc.body.querySelectorAll('.alert').length === 1, '「检查」的对话框');
    assert.deepEqual(ariaOf(rows), [null, null, null], '结束：三颗都恢复');
    assert.deepEqual(rows.map(labelOf), TG_LABELS);
    assert.equal(one(dom.doc.body, '.alert .alert-title').textContent, '正常');
    assert.equal(net.calls.length, 1, 'tg-admin 只叫一次');
  });
});

// Task 9b（用户 12-12「跟着改」）：三列缩成「设定／检查／暂停」，提示句里叫人去按的字跟着改成这页那列的字；
// 「暂停 Telegram bot？」这类完整句子不改
test('Task 9b：按「暂停」→ 确认框标题照旧「暂停 Telegram bot？」，内文叫人按的是这页第一列的字「设定」', async (t) => {
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    press(tgBotRow(meRoot));
    const rows = pageRows(dom);
    assert.deepEqual(rows.map(labelOf), ['设定', '检查', '暂停'], '前提：三列是新字');
    fire(rows[2], 'click');
    await until(() => dom.doc.body.querySelectorAll('.alert').length === 1, '「暂停」的确认框');
    assert.equal(one(dom.doc.body, '.alert .alert-title').textContent, '暂停 Telegram bot？');
    assert.equal(one(dom.doc.body, '.alert .alert-message').textContent, `暂停期间传给 bot 的讯息不会补记。再按「${labelOf(rows[0])}」就恢复。`);
    assert.equal(one(dom.doc.body, '.alert .alert-message').textContent, '暂停期间传给 bot 的讯息不会补记。再按「设定」就恢复。');
    // 按「取消」：不叫 tg-admin
    const cancel = dom.doc.body.querySelectorAll('.alert .alert-button').filter((b) => b.textContent === '取消');
    assert.equal(cancel.length, 1, '「取消」钮刚好一颗');
    fire(cancel[0], 'click');
    await flush();
    assert.equal(net.calls.length, 0, '取消：不叫 tg-admin');
  });
});

test('关页后再开：忙碌状态（aria-disabled）照 createTgAdminActions 的 onBusy 套到新的列', async (t) => {
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    const row = tgBotRow(meRoot);
    press(row);
    const first = pageRows(dom);
    fire(first[1], 'click'); // 「检查」→ 忙碌
    await until(() => net.calls.length === 1, '叫 tg-admin');
    assert.deepEqual(ariaOf(first), ['true', 'true', 'true'], '前提：忙碌中');

    // 忙碌中按返回键关页（退场后备 450ms 后页面拿掉）
    fire(one(onePage(dom), '.nav-back'), 'click');
    assert.equal(depth(), 0);
    assert.equal(dom.doc.activeElement, row, '焦点回到「Telegram bot」那列');
    t.mock.timers.tick(450);
    assert.equal(dom.doc.body.querySelectorAll('.nav-page').length, 0, '旧页拿掉了');

    // 再开：新的三列（不是同一批元素），照目前的忙碌状态画——三颗停用、「检查」是「正在检查…」
    press(row);
    const second = pageRows(dom);
    second.forEach((r, i) => assert.notEqual(r, first[i], `第 ${i + 1} 列是新的元素`));
    assert.deepEqual(ariaOf(second), ['true', 'true', 'true'], '新的列：忙碌中就停用');
    assert.deepEqual(second.map(labelOf), ['设定', '正在检查…', '暂停']);
    // 忙碌中按别颗：不做事（一次只做一件）
    fire(second[0], 'click');
    await flush();
    assert.equal(net.calls.length, 1, '忙碌中按「设定」不会再叫 tg-admin');

    // 结束 → onBusy(false) 套到新的列；旧的列关页时已清掉登记，不再被改
    net.gates[0](STATUS_OK);
    await until(() => dom.doc.body.querySelectorAll('.alert').length === 1, '「检查」的对话框');
    assert.deepEqual(ariaOf(second), [null, null, null], '新的列：结束就恢复');
    assert.deepEqual(second.map(labelOf), TG_LABELS);
    assert.deepEqual(ariaOf(first), ['true', 'true', 'true'], '旧的列：onBusy 不再碰（只改登记着的新列）');
    assert.equal(labelOf(first[1]), '正在检查…');

    // 关对话框；用 popLayer（Esc、Telegram 返回）关页，再开、按「设定」：忙碌只套到最新那批
    fire(one(dom.doc.body, '.alert .alert-button'), 'click');
    assert.equal(depth(), 1, '对话框关了、页面还在');
    await flush(); // 对话框关了以后 createTgAdminActions 那次流程才走完（一次只做一件的 busy 放掉）
    popLayer();
    assert.equal(depth(), 0);
    t.mock.timers.tick(450);
    press(row);
    const third = pageRows(dom);
    assert.deepEqual(ariaOf(third), [null, null, null], '没在忙：新的列不停用');
    fire(third[0], 'click'); // 「设定」
    assert.deepEqual(ariaOf(third), ['true', 'true', 'true']);
    assert.deepEqual(third.map(labelOf), ['正在设定…', '检查', '暂停']);
    assert.deepEqual(ariaOf(second), [null, null, null], '旧的那批不受影响');
    await until(() => net.calls.length === 2, '叫 tg-admin setup');
    assert.deepEqual(net.calls[1], { action: 'setup' });

    // 忙碌中用 popLayer 关页，关着的时候结束：关页时登记已清掉，onBusy(false) 不再碰这批（还是忙碌的样子）；再开的新列照「没在忙」画。
    // （登记表以 kind 为键，再开会盖掉旧的；只有「关着时结束」看得出关页有没有清掉登记）
    popLayer();
    assert.equal(depth(), 0);
    // 第二批 Task 14（用户 12-15 下午答 P1）：关着时做完 → 出提示条（没有浮层，马上出）。「设定做完了」的讯号不靠登记、不靠再开页
    // （再开会盖掉登记）：回应的 json() 被读就立旗标；之后只剩微任务，再 flush 一轮（setImmediate，没被假计时器接管）就走完
    let read = false;
    net.gates[1]({ status: 200, json: async () => { read = true; return { ok: true }; } });
    await until(() => read, '「设定」的回应被读');
    await flush();
    assert.deepEqual(dom.doc.body.querySelectorAll('.toast-message').map((m) => m.textContent), ['已设定 Telegram bot'], '关着时做完：出提示条「已设定 Telegram bot」');
    // Task 14 修正 1（M-3）：拨 4 秒收掉提示条（toast.js 的 current 是模组单例，留着会让之后晚到的结果一直排在它后面）
    t.mock.timers.tick(4000);
    assert.equal(dom.doc.body.classList.contains('has-toast'), false, '提示条收掉了');
    assert.deepEqual(ariaOf(third), ['true', 'true', 'true'], '关页时已清掉登记：关着时结束，onBusy 不再改这批');
    assert.equal(labelOf(third[0]), '正在设定…');
    t.mock.timers.tick(450);
    press(row);
    const fourth = pageRows(dom);
    assert.deepEqual(ariaOf(fourth), [null, null, null], '结束了：再开的新列不停用');
    assert.deepEqual(fourth.map(labelOf), TG_LABELS);
    // 那行字：关着时做完的，新开的页是空的、也没念（announce.js 第一次念才在当下的 document 建 .live-region；这档前面都没念过）
    assert.equal(onePage(dom).querySelectorAll('.tg-bot-msg').length, 0, '新开的页没有那行字');
    assert.equal(dom.doc.body.querySelectorAll('.live-region').length, 0, '没有读屏念（前提：本档前面的测试都没念过；前面加了会念的测试，这句会变空过）');
    // 忙碌已放掉：按「检查」真的叫了 tg-admin（第 3 次）
    fire(fourth[1], 'click');
    await until(() => net.calls.length === 3, '再开后按「检查」叫 tg-admin');
    assert.deepEqual(net.calls[2], { action: 'status' });
    net.gates[2](STATUS_OK);
    await until(() => dom.doc.body.querySelectorAll('.alert').length === 1, '「检查」的对话框');
    fire(one(dom.doc.body, '.alert .alert-button'), 'click');
    await flush();
  });
});

test('设置：Telegram bot 页关页时焦点回到「Telegram bot」那列；管理区被藏起来（服务器说不是管理的人）就放到个人页大标题', async (t) => {
  fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot, meTitle }) => {
    const row = tgBotRow(meRoot);
    press(row);
    fire(one(onePage(dom), '.nav-back'), 'click');
    assert.equal(dom.doc.activeElement, row, '那列还在：焦点回到那列');
    t.mock.timers.tick(450);

    press(row);
    row.closest('section').hidden = true; // 管理区藏起来（renderAdmin 做的事）
    fire(one(onePage(dom), '.nav-back'), 'click');
    assert.equal(dom.doc.activeElement, meTitle, '那列藏起来了：焦点放到个人页大标题');
    assert.equal(meTitle.tabIndex, -1, '大标题设 tabIndex -1 才拿得到焦点');
  });
});
