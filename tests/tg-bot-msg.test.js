// 第二批 Task 10（用户 12-14 22:51 答复第 5 条＋主控裁定）：Telegram bot 子页面上「设定」「暂停」成功的结果。
// 提示条（showToast）被子页面盖住（css/app.css .toast z-index 80 < .nav-page 100；toast.js 有浮层就 inert；无头 Chrome 量过），
// 所以子页面开着时另外在三列那组下面写一行状态字（p.settings-footer.tg-bot-msg，同提醒页的做法）＋读屏念（announce）；
// 第二批 Task 12（用户答复）：子页面开着只有这行字、不叫提示条。第二批 Task 14（用户 12-15 下午答 P1）：关着时做完的，
// 等浮层都关了（nav.js whenIdle）才用底部提示条说结果（同提醒页）；失败照旧只跳对话框。
// - 下一个动作一按就清掉（挂在三列的 click，不挂 onBusy：「暂停」先开确认框才叫 onBusy）；一次只一句。
// - 「子页面开着」看 tgAdminRows 有没有登记那三列（关页会清登记），不看浮层深度。
// - 子页面关了就不写、不念。「检查」、失败照旧走对话框，不写状态字。
// 假 DOM、挂设置页的辅助程式照抄 tests/tg-bot-page.test.js（:23-278、:356-454；withPages 多把 warns 交给 fn），那档一行都不改。
// fetch 一律换成假的（只认 tg-admin，其他网址直接丢错），绝不连网。资料全是假的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountSettings } from '../js/ui/settings.js';
import { depth, popLayer, pushLayer } from '../js/ui/nav.js';
import { OWNER_FLAG_KEY } from '../js/owner-check.js';
import { TG_STATUS_KEY } from '../js/tg-status.js';
import { initAnnouncer } from '../js/ui/announce.js';
import { TG_ADMIN_TEXT } from '../js/ui/tg-admin-actions.js';
import { openTgBotPage } from '../js/ui/tg-bot-page.js';
import { showToast, whenToastIdle } from '../js/ui/toast.js'; // 第二批 Task 14 修正 1：先放一条带「撤销」的提示条（别处删了一笔）；确认没有残留提示条

// 读屏朗读区（announce.js 的模组单例；照 tests/remind-page.test.js:22-47）：先用一个只够 createAnnouncer 用的假 document、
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

const TG_LABELS = ['设定', '检查', '暂停'];
const SETUP_OK = '已设定 Telegram bot';
const PAUSE_OK = '已暂停 Telegram bot';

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
    // Task 10：warns 也交给 fn（失败那条测试先核对、拿掉预期的那一句，其他照旧要是空的）
    await fn({ dom, meRoot: me.content, meTitle: me.title, warns });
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

// ---------------- Task 10 的辅助 ----------------
const OK = { status: 200, json: async () => ({ ok: true }) };
const toastTexts = (dom) => dom.doc.body.querySelectorAll('.toast-message').map((m) => m.textContent);
const alertTitles = (dom) => dom.doc.body.querySelectorAll('.alert .alert-title').map((m) => m.textContent);
function clickAlert(dom, label) {
  const b = dom.doc.body.querySelectorAll('.alert .alert-button').filter((x) => x.textContent === label);
  assert.equal(b.length, 1, `对话框「${label}」钮刚好一颗`);
  fire(b[0], 'click');
}
// 子页面上的状态字：跟三列那组（inset-group）同一个 section、排在那组下面的 p.settings-footer.tg-bot-msg；最多一行。没有回 null
function msgOf(dom) {
  const pg = onePage(dom);
  const found = pg.querySelectorAll('.tg-bot-msg');
  assert.ok(found.length <= 1, `状态字最多一行（现在 ${found.length} 行）`);
  if (!found.length) return null;
  const p = found[0];
  assert.equal(p.tagName, 'P');
  assert.ok(p.classList.contains('settings-footer'), '用现有的 settings-footer 样式');
  const group = one(pg, '.nav-page-body .inset-group');
  assert.equal(p.parent, group.parent, '跟三列那组在同一个 section');
  assert.ok(p.parent.children.indexOf(p) > p.parent.children.indexOf(group), '排在那组下面');
  return p.textContent;
}

// ---------------- openTgBotPage 本身 ----------------
test('Task 10：openTgBotPage 回 { close, say, clear }：say 在三列那组下面放一行状态字（不进 inset-group）＋读屏念、新的盖旧的；clear 拿掉；关页后 say 不写、不念', async (t) => {
  await withEnv(t, ({ dom }) => {
    announced();
    const rows = fakeRows(dom, TG_LABELS);
    const ui = openTgBotPage({ rows });
    assert.equal(typeof ui.say, 'function', '回 say');
    assert.equal(typeof ui.clear, 'function', '回 clear');
    assert.equal(msgOf(dom), null, '开页时没有');
    ui.say('假句子甲');
    assert.equal(msgOf(dom), '假句子甲');
    assert.deepEqual(announced(), ['假句子甲']);
    ui.say('假句子乙');
    assert.equal(msgOf(dom), '假句子乙', '新的盖旧的（一次一句）');
    assert.deepEqual(announced(), ['假句子乙']);
    assert.deepEqual(one(onePage(dom), '.nav-page-body .inset-group').children, rows, '三列那组照旧只有三列');
    ui.clear();
    assert.equal(msgOf(dom), null, 'clear 拿掉');
    ui.clear(); // 没有也不出错
    assert.deepEqual(announced(), [], 'clear 不念');
    ui.say('假句子丙');
    announced();
    ui.close();
    ui.say('假句子丁');
    assert.ok(!dom.doc.body.querySelectorAll('.tg-bot-msg').some((p) => p.textContent === '假句子丁'), '关页后不写');
    assert.deepEqual(announced(), [], '关页后不念');
  });
});

// ---------------- 设置页接线（个人页「Telegram bot ›」→ 子页面） ----------------
test('Task 10／12：子页面开着，「设定」成功 → 三列那组下面一行状态字「已设定 Telegram bot」＋读屏念同一句；不出提示条（Task 12）；三列那组照旧只有三列', async (t) => {
  announced();
  assert.equal(TG_ADMIN_TEXT.ok['tg-setup'], SETUP_OK, '字只用 TG_ADMIN_TEXT.ok 现有的句子');
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    press(tgBotRow(meRoot));
    const rows = pageRows(dom);
    assert.deepEqual(rows.map(labelOf), TG_LABELS);
    assert.equal(msgOf(dom), null, '开页时没有状态字');
    fire(rows[0], 'click');
    await until(() => net.calls.length === 1, '叫 tg-admin setup');
    assert.deepEqual(net.calls, [{ action: 'setup' }]);
    assert.equal(msgOf(dom), null, '还在等：没有状态字');
    net.gates[0](OK);
    await until(() => msgOf(dom) === SETUP_OK, '「设定」的状态字');
    assert.deepEqual(toastTexts(dom), [], 'Task 12：不出提示条，只有那行字');
    assert.equal(msgOf(dom), SETUP_OK);
    assert.deepEqual(announced(), [SETUP_OK]);
    assert.deepEqual(pageRows(dom), rows, '三列那组照旧只有三列');
  });
});

test('Task 10：「暂停」确认后成功 → 状态字换成「已暂停 Telegram bot」＋念；一次只一句（先「设定」成功、再「暂停」成功，只剩暂停那句）', async (t) => {
  announced();
  assert.equal(TG_ADMIN_TEXT.ok['tg-pause'], PAUSE_OK, '字只用 TG_ADMIN_TEXT.ok 现有的句子');
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    press(tgBotRow(meRoot));
    const rows = pageRows(dom);
    fire(rows[0], 'click');
    await until(() => net.calls.length === 1, '叫 tg-admin setup');
    net.gates[0](OK);
    await until(() => msgOf(dom) === SETUP_OK, '「设定」的状态字');
    assert.deepEqual(announced(), [SETUP_OK]);
    fire(rows[2], 'click');
    await until(() => alertTitles(dom).length === 1, '「暂停」的确认框');
    clickAlert(dom, '暂停');
    await until(() => net.calls.length === 2, '叫 tg-admin pause');
    assert.deepEqual(net.calls[1], { action: 'pause' });
    net.gates[1](OK);
    await until(() => msgOf(dom) === PAUSE_OK, '「暂停」的状态字');
    assert.deepEqual(announced(), [PAUSE_OK]);
    assert.deepEqual(toastTexts(dom), [], 'Task 12：不出提示条（「设定」「暂停」都没有）');
  });
});

test('Task 10（主控裁定）：下一个动作一按就清掉状态字（挂在三列的 click，不挂 onBusy）——有一句 → 按「暂停」→ 确认框开着时已清掉 → 按「取消」也不回来；再有一句 → 按「检查」一按就清、对话框出来后也没有', async (t) => {
  announced();
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    press(tgBotRow(meRoot));
    const rows = pageRows(dom);
    fire(rows[0], 'click');
    await until(() => net.calls.length === 1, '叫 tg-admin setup');
    net.gates[0](OK);
    await until(() => msgOf(dom) === SETUP_OK, '前提：有一句状态字');
    fire(rows[2], 'click');
    assert.equal(msgOf(dom), null, '一按「暂停」就清（确认框还没开、onBusy 还没叫）');
    await until(() => alertTitles(dom).length === 1, '「暂停」的确认框');
    assert.equal(msgOf(dom), null, '确认框开着：没有状态字');
    clickAlert(dom, '取消');
    await flush();
    assert.equal(msgOf(dom), null, '按「取消」：旧句子不回来');
    assert.equal(net.calls.length, 1, '取消：不叫 tg-admin');

    fire(rows[0], 'click');
    await until(() => net.calls.length === 2, '再叫 tg-admin setup');
    net.gates[1](OK);
    await until(() => msgOf(dom) === SETUP_OK, '前提：又有一句状态字');
    fire(rows[1], 'click');
    assert.equal(msgOf(dom), null, '一按「检查」就清');
    await until(() => net.calls.length === 3, '叫 tg-admin status');
    net.gates[2](STATUS_OK);
    await until(() => alertTitles(dom).includes('正常'), '「检查」的对话框');
    assert.equal(msgOf(dom), null, '「检查」走对话框，不写状态字');
    assert.deepEqual(announced(), [SETUP_OK, SETUP_OK], '只念了两次「设定」');
    clickAlert(dom, '好');
    await flush();
  });
});

test('Task 10：「设定」失败 → 照旧跳「没能设定 Telegram bot」对话框，不写状态字（原本那句一按就清掉）', async (t) => {
  announced();
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot, warns }) => {
    press(tgBotRow(meRoot));
    const rows = pageRows(dom);
    fire(rows[0], 'click');
    await until(() => net.calls.length === 1, '叫 tg-admin setup');
    net.gates[0](OK);
    await until(() => msgOf(dom) === SETUP_OK, '前提：有一句状态字');
    announced();
    fire(rows[0], 'click');
    assert.equal(msgOf(dom), null, '一按就清');
    await until(() => net.calls.length === 2, '再叫 tg-admin setup');
    net.gates[1]({ status: 500, json: async () => ({ error: 'x' }) });
    await until(() => alertTitles(dom).includes('没能设定 Telegram bot'), '失败的对话框');
    assert.equal(msgOf(dom), null, '失败：不写状态字');
    assert.deepEqual(announced(), [], '失败：不念状态字');
    assert.deepEqual(warns, ['[tg] tg-admin setup 失败：HTTP 500'], '预期的那一句警告（tg-api.js）');
    warns.length = 0;
    clickAlert(dom, '好');
    await flush();
  });
});

test('Task 10／14：子页面关了就不写、不念；关着时做完 → 出提示条「已设定 Telegram bot」（Task 14，用户答 P1）；再开的新页也没有旧句子', async (t) => {
  announced();
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    const row = tgBotRow(meRoot);
    press(row);
    fire(pageRows(dom)[0], 'click');
    await until(() => net.calls.length === 1, '叫 tg-admin setup');
    fire(one(onePage(dom), '.nav-back'), 'click'); // 返回键关页（退场中，页面还在 body 里）
    assert.equal(depth(), 0);
    // 「做完了」的讯号（同 tests/tg-bot-page.test.js 关着时结束那段）：回应的 json() 被读就立旗标，之后只剩微任务，再 flush 一轮就走完
    let read = false;
    net.gates[0]({ status: 200, json: async () => { read = true; return { ok: true }; } });
    await until(() => read, '「设定」的回应被读');
    await flush();
    assert.deepEqual(toastTexts(dom), [SETUP_OK], 'Task 14：关着时做完，出提示条');
    // 修正 2：前提——旧页还在 body（关页退场的 450ms 后备还没跑），下一行「关着的页不写」才量得到它
    assert.equal(dom.doc.body.querySelectorAll('.nav-page').length, 1, '前提：旧页还在 body 里（退场的 450ms 后备还没跑），下一行才量得到它');
    assert.equal(dom.doc.body.querySelectorAll('.tg-bot-msg').length, 0, '关着的页不写');
    assert.deepEqual(announced(), [], '不念');
    // 再开：没等退场的 450ms（假计时器没 tick），旧页还在 body 里，所以直接数整个 body 里的状态字（旧页、新页都算）
    press(row);
    assert.equal(depth(), 1, '再开了一页');
    assert.equal(dom.doc.body.querySelectorAll('.tg-bot-msg').length, 0, '再开的新页没有旧句子');
    // 修正 1（M-3）：拨 4 秒收掉提示条（toast.js 的 current 是模组单例：留着的话，后面测试晚到的结果会一直排在它后面）。
    // 修正 2：放在最后——拨 4 秒会连旧页退场的 450ms 后备一起跑掉，放前面的话上面量不到旧页
    t.mock.timers.tick(4000);
    assert.equal(dom.doc.body.classList.contains('has-toast'), false, '提示条收掉了');
  });
});

test('Task 12（用户答复）：子页面开着时做完 → 只有那行字＋读屏念、body 没有提示条；「开着」看三列有没有登记、不看浮层深度（主控裁定）——成功回来时上面还多一层也照写、照念，那一层关掉后照样在', async (t) => {
  announced();
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    press(tgBotRow(meRoot));
    fire(pageRows(dom)[0], 'click');
    await until(() => net.calls.length === 1, '叫 tg-admin setup');
    const extra = dom.mk('div');
    dom.doc.body.append(extra);
    const layer = pushLayer({ element: extra });
    assert.equal(depth(), 2, '前提：子页面上面还有一层');
    assert.equal(onePage(dom).inert, true, '前提：子页面不在最上层（nav.js 设 inert）');
    net.gates[0](OK);
    await until(() => msgOf(dom) === SETUP_OK, '状态字照写');
    assert.deepEqual(announced(), [SETUP_OK], '照念');
    assert.equal(dom.doc.body.querySelectorAll('.toast').length, 0, 'body 没有提示条（只有那行字）');
    layer.close();
    extra.remove();
    assert.equal(depth(), 1);
    assert.equal(msgOf(dom), SETUP_OK, '那一层关掉后照样在');
    assert.equal(dom.doc.body.querySelectorAll('.toast').length, 0, '还是没有提示条');
  });
});

// ---------------- 第二批 Task 14（用户 12-15 下午答 P1）：关着时做完 → 底部提示条 ----------------
// 提示条刚好一个、字对、读屏念得到（toast.js 是 role="status"；没有浮层时不是 inert）；留 ms 毫秒：拨到 ms−1 还在、再 1 毫秒收起
function expectToast(t, dom, text, ms, what) {
  assert.deepEqual(toastTexts(dom), [text], `${what}：提示条的字`);
  const el = one(dom.doc.body, '.toast');
  assert.equal(el.getAttribute('role'), 'status', `${what}：提示条是 role="status"`);
  assert.equal(el.inert, false, `${what}：没有浮层，提示条不是 inert`);
  t.mock.timers.tick(ms - 1);
  assert.equal(dom.doc.body.classList.contains('has-toast'), true, `${what}：${ms - 1} 毫秒还在`);
  t.mock.timers.tick(1);
  assert.equal(dom.doc.body.classList.contains('has-toast'), false, `${what}：${ms} 毫秒收起`);
}

test('Task 14：「暂停」确认后、还没回来就关页 → 做完出提示条「已暂停 Telegram bot」（4 秒）；不写、不念', async (t) => {
  announced();
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    press(tgBotRow(meRoot));
    fire(pageRows(dom)[2], 'click');
    await until(() => alertTitles(dom).length === 1, '「暂停」的确认框');
    clickAlert(dom, '暂停');
    await until(() => net.calls.length === 1, '叫 tg-admin pause');
    assert.deepEqual(net.calls, [{ action: 'pause' }]);
    assert.equal(depth(), 1, '前提：确认框关了、只剩子页面');
    popLayer();
    assert.equal(depth(), 0);
    assert.deepEqual(toastTexts(dom), [], '还没做完：没有提示条');
    net.gates[0](OK);
    await until(() => toastTexts(dom).length > 0, '提示条');
    assert.equal(dom.doc.body.querySelectorAll('.tg-bot-msg').length, 0, '关着的页不写');
    assert.deepEqual(announced(), [], '不念（提示条自己是 role="status"）');
    expectToast(t, dom, PAUSE_OK, 4000, '关着时暂停成功');
  });
});

test('Task 14（方案审核必须改 4）：关页 → 又开了别的浮层 → 「设定」才做完 → 先不出提示条（排队，不会压在浮层底下）；那一层关掉才出、字对、不是 inert', async (t) => {
  announced();
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    press(tgBotRow(meRoot));
    fire(pageRows(dom)[0], 'click');
    await until(() => net.calls.length === 1, '叫 tg-admin setup');
    fire(one(onePage(dom), '.nav-back'), 'click');
    assert.equal(depth(), 0, '前提：子页面关了');
    const extra = dom.mk('div');
    dom.doc.body.append(extra);
    const layer = pushLayer({ element: extra });
    assert.equal(depth(), 1, '前提：又开了别的一层');
    let read = false;
    net.gates[0]({ status: 200, json: async () => { read = true; return { ok: true }; } });
    await until(() => read, '「设定」的回应被读');
    await flush();
    assert.deepEqual(toastTexts(dom), [], '做完时还有浮层：先不出（排队）');
    layer.close();
    extra.remove();
    assert.equal(depth(), 0);
    expectToast(t, dom, SETUP_OK, 4000, '那一层关掉才出');
    assert.deepEqual(announced(), [], '不念');
  });
});

test('Task 14：子页面开着时做完 → 只有那行字；之后关页也不冒出提示条（开着时没有排队等关页）', async (t) => {
  announced();
  // 修正 1：前提——toast.js 现在没有提示条（它是模组单例；前面的测试留下一条的话，排队的会躲在它后面、这条就看不出来）
  let idle = false;
  whenToastIdle(() => { idle = true; });
  assert.equal(idle, true, '前提：没有前面测试留下的提示条');
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    press(tgBotRow(meRoot));
    fire(pageRows(dom)[0], 'click');
    await until(() => net.calls.length === 1, '叫 tg-admin setup');
    net.gates[0](OK);
    await until(() => msgOf(dom) === SETUP_OK, '「设定」的状态字');
    assert.deepEqual(announced(), [SETUP_OK]);
    assert.deepEqual(toastTexts(dom), [], '开着：没有提示条');
    popLayer();
    assert.equal(depth(), 0);
    await flush();
    assert.deepEqual(toastTexts(dom), [], '关页后也没有');
  });
});

// ---------------- 第二批 Task 14 修正 1（主控裁定 I-1）：晚到的结果不取代别处的「撤销」提示条 ----------------
const UNDO = '删掉了 午餐 RM 18.50';
// 现在显示中的提示条：body 有 has-toast 时是最后加进去的那个（收起后还在退场的不算）
const currentToast = (dom) => (dom.doc.body.classList.contains('has-toast') ? dom.doc.body.querySelectorAll('.toast').at(-1) : null);
const currentText = (dom) => { const el = currentToast(dom); return el ? one(el, '.toast-message').textContent : null; };
// 按「设定」、等送出、按返回键关页
async function setupThenClose(dom, meRoot, net) {
  press(tgBotRow(meRoot));
  fire(pageRows(dom)[0], 'click');
  await until(() => net.calls.length === 1, '叫 tg-admin setup');
  fire(one(onePage(dom), '.nav-back'), 'click');
  assert.equal(depth(), 0, '前提：子页面关了');
}
// 放行「设定」的回应，等它被读完（同上面关着时做完那几条的讯号）
async function finishSetup(net) {
  let read = false;
  net.gates[0]({ status: 200, json: async () => { read = true; return { ok: true }; } });
  await until(() => read, '「设定」的回应被读');
  await flush();
}

test('修正 1（I-1）：关页 → 别处删了一笔（带「撤销」的提示条）→「设定」才做完 → 撤销那条还在、按得到（不是 inert、有按钮）；它收起（4 秒）后才出「已设定 Telegram bot」、也留 4 秒', async (t) => {
  announced();
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    await setupThenClose(dom, meRoot, net);
    let undone = 0;
    showToast(UNDO, { actionLabel: '撤销', onAction: () => { undone += 1; } });
    await finishSetup(net);
    assert.equal(currentText(dom), UNDO, '结果回来了，撤销那条还在（没被换掉）');
    const el = currentToast(dom);
    assert.equal(el.inert, false, '撤销那条不是 inert');
    assert.equal(one(el, '.toast-action').textContent, '撤销', '撤销按钮还在');
    t.mock.timers.tick(3999);
    await flush();
    assert.equal(currentText(dom), UNDO, '3999 毫秒还是撤销那条');
    t.mock.timers.tick(1);
    await flush();
    assert.equal(currentText(dom), SETUP_OK, '撤销那条收起之后才出');
    assert.equal(undone, 0, '没按撤销');
    t.mock.timers.tick(3999);
    assert.equal(currentText(dom), SETUP_OK, '结果留 4 秒');
    t.mock.timers.tick(1);
    assert.equal(currentText(dom), null, '4 秒收起');
    assert.deepEqual(announced(), [], '不念');
  });
});

test('修正 1（I-1）：「设定」结果在排队（撤销那条还在）时又开了浮层 → 撤销那条收起、轮到结果时有浮层 → 不出；浮层关了才出、字对、不是 inert', async (t) => {
  announced();
  const net = fakeAdminFetch(t);
  await withPages(t, async ({ dom, meRoot }) => {
    await setupThenClose(dom, meRoot, net);
    showToast(UNDO, { actionLabel: '撤销', onAction() {} });
    await finishSetup(net);
    assert.equal(currentText(dom), UNDO, '前提：结果在排队、撤销那条还在');
    const extra = dom.mk('div');
    dom.doc.body.append(extra);
    const layer = pushLayer({ element: extra });
    assert.equal(depth(), 1, '前提：又开了一层');
    t.mock.timers.tick(4000); // 撤销那条到期收起 → 轮到结果，但有浮层
    await flush();
    assert.equal(currentText(dom), null, '轮到时有浮层：不出（从头排）');
    layer.close();
    extra.remove();
    assert.equal(depth(), 0);
    assert.equal(currentText(dom), SETUP_OK, '浮层关了才出');
    assert.equal(currentToast(dom).inert, false, '不是 inert');
    t.mock.timers.tick(4000);
    assert.equal(currentText(dom), null, '收掉（不留给下一条测试）');
  });
});

// ---------------- Task 9 修正 4（Task 10 Minor 2）：状态字跟提醒页一致（主要文字色、出来时捲到看得到） ----------------
// CSS 照提醒页 css/app.css「.remind-body .remind-msg { color: var(--label); }」的写法；读 CSS 的辅助照 tests/remind-page.test.js
const TG_MSG_SEL = '.nav-page-body .tg-bot-msg';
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
const declsOf = (body) => Object.fromEntries(body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
  const k = d.indexOf(':');
  return [d.slice(0, k).trim(), d.slice(k + 1).trim()];
}));

test('Task 9 修正 4：CSS——状态字用主要文字色（.nav-page-body .tg-bot-msg：最外层、不在 @media 里、排在共用 .settings-footer 后面）；选择器套得到子页面上真的那一行', async (t) => {
  const rules = topRules(readFileSync(new URL('../css/app.css', import.meta.url), 'utf8'));
  const mine = rules.map((r, i) => [r, i]).filter(([r]) => r.head === TG_MSG_SEL);
  assert.equal(mine.length, 1, `${TG_MSG_SEL}：最外层要刚好一条（现在 ${mine.length} 条）`);
  const [rule, at] = mine[0];
  assert.equal(declsOf(rule.body).color, 'var(--label)', '主要文字色（同提醒页 .remind-body .remind-msg）');
  const footers = rules.map((r, i) => [r, i]).filter(([r]) => r.head === '.settings-footer');
  assert.equal(footers.length, 1, '共用 .settings-footer 最外层刚好一条');
  assert.ok(footers[0][1] < at, '排在共用 .settings-footer 后面（颜色盖得过）');
  for (const r of rules.filter((x) => x.head.startsWith('@'))) assert.doesNotMatch(r.body, /\.tg-bot-msg/, `${r.head} 里不准有 .tg-bot-msg`);
  await withEnv(t, ({ dom }) => {
    announced();
    const ui = openTgBotPage({ rows: fakeRows(dom, TG_LABELS) });
    ui.say('假句子甲');
    const p = one(onePage(dom), '.tg-bot-msg');
    assert.ok(matches(p, TG_MSG_SEL), `${TG_MSG_SEL} 套得到子页面上的状态字`);
    assert.ok(matches(p, '.settings-footer'), '前提：它也是 settings-footer（所以要盖过它的次要色）');
    announced();
  });
});

test('Task 9 修正 4：say 之后把那一行捲到看得到（有 scrollIntoView 才叫，block nearest；捲的是画面上那一行、每说一句捲一次）；开页、关页后不捲；没有这个方法的环境照常不出错（上面几条）', async (t) => {
  await withEnv(t, ({ dom }) => {
    announced();
    const calls = [];
    // 假 DOM 本来没有 scrollIntoView（其他测试＝没有这个方法的环境）；这条测试临时装上，finally 拿掉（照 tests/remind-page.test.js 审核修正 1）
    FakeNode.prototype.scrollIntoView = function scrollIntoView(o) { calls.push({ el: this, o }); };
    try {
      const ui = openTgBotPage({ rows: fakeRows(dom, TG_LABELS) });
      assert.equal(calls.length, 0, '开页不捲');
      ui.say('假句子甲');
      assert.equal(calls.length, 1, '说一句捲一次');
      assert.deepEqual(calls[0].o, { block: 'nearest' });
      assert.equal(calls[0].el, one(onePage(dom), '.tg-bot-msg'), '捲的是画面上那一行');
      ui.say('假句子乙');
      assert.equal(calls.length, 2, '再说一句再捲一次');
      assert.equal(calls[1].el, one(onePage(dom), '.tg-bot-msg'));
      assert.equal(calls[1].el.textContent, '假句子乙');
      ui.close();
      ui.say('假句子丙');
      assert.equal(calls.length, 2, '关页后不捲');
    } finally {
      delete FakeNode.prototype.scrollIntoView;
    }
    announced();
  });
});
