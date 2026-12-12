// 第 6 件 Task 5：个人页（身份卡、账号、Telegram、管理、登出、删号）＋设置页拆分
// （设计 §4.2、§4.3、附录 A；简报 .superpowers/sdd/2026-12-11-nav-theme/task-5-brief.md）。
// 画面的测试跑在最小的假 DOM 上（选择器、事件冒泡照 tests/appearance-page.test.js，多一个 before()），用真的 dom.js、icons.js、settings.js。
// localStorage 一律换成假的（换 globalThis.localStorage 的 getter，finally 还原）：不去碰 Node 自己的 localStorage（会印 ExperimentalWarning）。
// 设置页挂上时会开 setInterval（同步诊断每 5 秒）：一律用假计时器，测试结束不留计时器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { identityParts, meGroups, accountRows, adminRows, mountSettings, syncLabel } from '../js/ui/settings.js';
import { OWNER_FLAG_KEY } from '../js/owner-check.js';
import { TG_STATUS_KEY } from '../js/tg-status.js';
import { css, blockAfter } from './helpers/css-tokens.js';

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

test('adminRows(true)：照旧 5 列，kind 顺序不变', () => {
  const rows = adminRows(true);
  assert.deepEqual(kinds(rows), ['tng-auto', 'invites', 'tg-setup', 'tg-status', 'tg-pause']);
  assert.deepEqual(rows.map((r) => r.label), ['TNG 自动记账', '邀请朋友', '设定 Telegram bot', '检查 Telegram bot', '暂停 Telegram bot']);
  assert.deepEqual(adminRows(false), []);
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
    const mount = (extra = {}) => mountSettings(set.content, store, { session, sync, telegram, meRoot: me.content, ...extra });
    let api = null;
    if (autoMount) {
      api = mount();
      await flush();
    }
    await fn({ dom, win, store, root: set.content, meRoot: me.content, sync, api, mount });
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

// ---------------- 个人页 ----------------
test('个人页：没有「邮箱」那一列；身份卡显示邮箱，第二行跟同步列的字一样', async (t) => {
  for (const telegram of [null, { platform: 'ios', version: '9.1', webApp: {} }]) {
    await withPages(t, { telegram }, ({ meRoot, sync }) => {
      const tag = telegram ? 'Telegram' : 'PWA';
      assert.ok(!labels(meRoot).includes('邮箱'), `${tag}：没有「邮箱」那一列`);
      const card = one(meRoot, '.me-card');
      assert.equal(meRoot.children[0], card, `${tag}：身份卡在最上面`);
      const avatar = one(card, '.me-avatar');
      assert.equal(avatar.textContent, 'M', `${tag}：头像放邮箱第一个字（大写）`);
      assert.equal(avatar.getAttribute('aria-hidden'), 'true', `${tag}：头像不念`);
      assert.equal(one(card, '.me-card-email').textContent, 'me@x.com');
      // 第二行＝同步列显示的字（同一个 syncLabel 结果）
      const second = one(card, '.me-card-sync');
      assert.equal(shownSyncText(meRoot), syncLabel(IDLE).text, `${tag}：前提：同步列是 syncLabel 的字`);
      assert.equal(second.textContent, shownSyncText(meRoot), `${tag}：一般状态`);
      // 状态变了（登录过期：同步列变成按钮）→ 两边一起变
      sync.set({ ...IDLE, state: 'signed-out' });
      assert.equal(shownSyncText(meRoot), '登录已过期 · 重新登录');
      assert.equal(second.textContent, shownSyncText(meRoot), `${tag}：登录过期`);
      sync.set({ ...IDLE, state: 'offline', txPending: 0, pending: 0 });
      assert.equal(second.textContent, shownSyncText(meRoot), `${tag}：离线`);
      assert.equal(second.textContent, '离线');
    });
  }
  // 没有邮箱：头像不放字
  await withPages(t, { session: { user_id: 'u-A' } }, ({ meRoot }) => {
    assert.equal(one(meRoot, '.me-avatar').textContent, '');
    assert.ok(!labels(meRoot).includes('邮箱'));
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
    // 三列 bot 动作不画在这两页（Task 6 的子页面）；TNG 那列画在设置页
    for (const gone of ['设定 Telegram bot', '检查 Telegram bot', '暂停 Telegram bot', 'TNG 自动记账']) assert.ok(!labels(meRoot).includes(gone), gone);
    const auto = sectionNamed(root, '自动记账');
    assert.equal(auto.hidden, false);
    assert.deepEqual(labels(auto), ['TNG 自动记账']);
    assert.equal(one(auto, '.settings-footer').textContent, '试用期间只有你看得到。');
  });
  for (const owner of [false, null]) {
    await withPages(t, { owner }, ({ root, meRoot }) => {
      assert.equal(sectionNamed(meRoot, '管理').hidden, true, `owner ${owner}：管理区藏起来`);
      assert.equal(sectionNamed(root, '自动记账').hidden, true, `owner ${owner}：自动记账区藏起来`);
    });
  }
});

test('设置页：区的顺序＝外观、自动记账、分类、数据、关于；没有账号、登出、删除账号', async (t) => {
  await withPages(t, { owner: true }, ({ root }) => {
    const secs = sections(root);
    assert.deepEqual(secs.map(headerOf), ['', '自动记账', '分类', '数据', '关于']);
    assert.deepEqual(labels(secs[0]), ['外观']);
    assert.deepEqual(labels(root), ['外观', 'TNG 自动记账', '管理分类', '关键词', '导出 CSV', '导入 CSV', '版本', '环境', '隐私说明']);
    for (const gone of ['账号', 'Telegram', '管理']) assert.ok(!secs.map(headerOf).includes(gone), gone);
    assert.equal(root.querySelectorAll('.sync-row').length, 0, '没有同步列');
    assert.equal(root.querySelectorAll('.me-card').length, 0, '没有身份卡');
  });
});

// 审核 Minor 5：Telegram 状态变了会重建账号、Telegram、登出三区——连续两次（快取读到一次、enter() 问服务器一次）
// 都要排对位置、不重复、不留旧区；fetch 换成假的（只认 tg-link，回「未连接」），绝不连网
test('护栏：Telegram 状态连续重建两次（快取 → 服务器）：个人页区标题不变、不重复、不留旧区；已连接 → 未连接时 Telegram 区的列跟着变少', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(String(url));
    if (String(url).includes('tg-link')) return { status: 200, json: async () => ({ linked: false }) };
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
  const end = src.indexOf("case 'tng':", at);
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
  assert.match(ruleOf('.me-card-sync'), /color: var\(--card-ink-2\);/);
});

// 审核 Minor 4：柠檬卡浅深都是柠檬，卡上的规则用页面的字色、细线、轨道色，深色模式会变成浅色字／浅色线。
// 禁用清单逐字同 green-card.test.js:112（那条的 family 不含身份卡）
test('护栏：身份卡反向扫描——卡上的规则不准用页面的字色、细线、轨道色（禁用清单同 green-card.test.js:112，含 --track）', () => {
  const bad = /var\(--(ink|ink-2|ink-3|income|hairline|track|label|secondary-label)\)/;
  const mine = rules().filter((r) => r.sels.some((s) => /\.me-(card|avatar)\b/.test(s)));
  assert.ok(mine.length >= 8, `身份卡的规则只找到 ${mine.length} 条（共用柠檬 1＋增加对比度 2＋版面 5）`);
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

test('停点 1 修正：320 宽身份卡左右内距 18、头像与文字间距 12（写进现有 359 区块、多一层 class 压过后面的基础规则、字级不动）；文字栏 182 放得下 demo@example.com（量到 176），23px 字级（8em＝184）照旧整栏换到头像下面；390 宽的基础值不变', () => {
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
  // 只动内距与间距（不缩字、不缩头像）
  const d = declsOf(narrow.body);
  assert.deepEqual(d, { padding: '20px 18px', gap: '12px' });
  // 390 宽（不进 359 区块）照旧：基础规则的内距、间距不变
  const base = rules().filter((r) => r.sels.length === 1 && r.sels[0] === '.me-card');
  assert.equal(base.length, 1, '.me-card 单独的基础规则一条');
  assert.equal(declsOf(base[0].body).padding, '20px 22px');
  assert.equal(declsOf(base[0].body).gap, '12px 14px');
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
