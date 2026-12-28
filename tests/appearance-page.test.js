// 第 6 件 Task 3：外观子页面（js/ui/appearance-page.js 的 openAppearancePage）与设置页最上面「外观」那列
// （设计 §4.3、§4.4、附录 A；简报 .superpowers/sdd/2026-12-11-nav-theme/task-3-brief.md）。
// 跑在最小的假 DOM 上（选择器、事件冒泡照 tests/card-sheet.test.js），用真的 dom.js、icons.js、nav.js、dialogs.js、appearance.js。
// localStorage 一律换成假的（照 tests/appearance.test.js 换 globalThis.localStorage 的 getter，finally 还原）：
// 不去碰 Node 自己的 localStorage（会印 ExperimentalWarning）。外观页的测试都注入 onPick、不真的写入；
// 设置页那条走预设的 onPick（setAppearance）到底，写的是假 storage。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openAppearancePage } from '../js/ui/appearance-page.js';
import { mountSettings } from '../js/ui/settings.js';
import { depth, popLayer } from '../js/ui/nav.js';
import { appearanceLabel } from '../js/appearance.js';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { plain } from './helpers/plain.js';

const PWA_FOOTER = '「跟随手机」：手机换深浅色，记账也跟着换。选浅色或深色，就一直用这个。';
const TG_FOOTER = '「跟随 Telegram」：Telegram 换深浅色，记账也跟着换。选浅色或深色，就一直用这个。';

// ---------------- 假 DOM ----------------
class FakeNode {}
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// 选择器：逗号分开的清单；每一段是几个复合选择器，中间是空白（后代）或 >（子）；复合＝标签、.class、#id、[属性]、[属性="值"]，
// 加上 :not([属性])、:not([属性="值"])（dialogs.js 的 FOCUSABLE 用到，trapFocus 要跑得起来）。
// 其他（:not(.x)、:focus…）一律报错，免得测试悄悄对不到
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
  const textOf = (n) => (n instanceof FakeNode ? n.children.map(textOf).join('') : plain(n)); // 照人看到的字：不算换行用的看不见字元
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
    body, documentElement: html, activeElement: body,
    createElement: (t) => mk(t),
    createElementNS: (ns, t) => mk(t),
    addEventListener() {}, removeEventListener() {},
    contains: (n) => body.contains(n),
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
  });
  return { doc, mk, html };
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

// 假 window：jizhang:theme-changed 的监听、手机深浅色（matchMedia 的 change）、画面现在的 color-scheme（shownTheme 读的）
function fakeWindow({ dark, scheme }) {
  const state = { dark, scheme };
  const on = [];
  const mqlOn = [];
  const DARK_Q = '(prefers-color-scheme: dark)';
  const mql = {
    media: DARK_Q,
    get matches() { return state.dark; },
    addEventListener(type, fn) { mqlOn.push({ type, fn }); },
    removeEventListener(type, fn) { const i = mqlOn.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) mqlOn.splice(i, 1); },
  };
  const other = (q) => ({ media: q, matches: false, addEventListener() {}, removeEventListener() {} });
  return {
    state, on, mqlOn, innerHeight: 844,
    addEventListener(type, fn) { on.push({ type, fn }); },
    removeEventListener(type, fn) { const i = on.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) on.splice(i, 1); },
    dispatchEvent(e) { for (const l of [...on]) if (l.type === e.type) l.fn(e); return true; },
    matchMedia: (q) => (q === DARK_Q ? mql : other(q)),
    getComputedStyle: () => ({ colorScheme: state.scheme }),
    // 手机换深浅色：CSS 媒体查询让画面跟着换，再发 change
    setSystemDark(v) {
      state.dark = v;
      state.scheme = v ? 'dark' : 'light';
      for (const l of [...mqlOn]) if (l.type === 'change') l.fn({ type: 'change', matches: v });
    },
    count: (type) => on.filter((l) => l.type === type).length,
  };
}

function fakeStorage(init = {}) {
  const map = new Map(Object.entries(init));
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); } };
}

/**
 * 换上假 DOM、假 window、假 localStorage 跑 fn；结束关掉所有层、还原全域。
 * storage：localStorage 初值；dark：手机是不是深色；scheme：画面现在的 color-scheme（不给＝跟手机）。
 */
async function withEnv(t, { storage = {}, dark = false, scheme = null } = {}, fn) {
  const keys = ['document', 'Node', 'window', 'requestAnimationFrame', 'cancelAnimationFrame', 'localStorage'];
  const keep = Object.fromEntries(keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const dom = fakeDom();
  const win = fakeWindow({ dark, scheme: scheme ?? (dark ? 'dark' : 'light') });
  const store = fakeStorage(storage);
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.window = win;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => store });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    assert.equal(depth(), 0, '前提：没有浮层');
    await fn({ dom, win, store });
  } finally {
    for (let i = 0; i < 5 && depth() > 0; i += 1) popLayer();
    t.mock.timers.reset(); // 同一条测试会进来两次（设置页 PWA、Telegram）
    for (const k of keys) {
      if (keep[k]) Object.defineProperty(globalThis, k, keep[k]);
      else delete globalThis[k];
    }
  }
}

const one = (root, sel) => {
  const found = root.querySelectorAll(sel);
  assert.equal(found.length, 1, `${sel} 要刚好一个（现在 ${found.length} 个）`);
  return found[0];
};
const onePage = (dom) => one(dom.doc.body, '.nav-page');
const radios = (pg) => pg.querySelectorAll('[role="radio"]');
const thumbs = (pg) => pg.querySelectorAll('.appearance-thumb');
const shownThumbs = (pg) => thumbs(pg).filter((b) => b.classList.contains('is-shown')).map((b) => b.textContent);
const checked = (pg) => radios(pg).map((r) => [r.getAttribute('aria-checked'), r.getAttribute('tabindex')]);
const ticks = (pg) => radios(pg).map((r) => r.querySelectorAll('.appearance-check svg').length);
// 只记 onPick 收到的参数（整组），不做事
const recorder = () => {
  const calls = [];
  return { calls, onPick: (...args) => { calls.push(args); } };
};

// ---------------- 外观页 ----------------
test('外观页：PWA 三列「跟随手机」「浅色」「深色」，设定 dark 时「深色」那列 aria-checked true、tabindex 0', async (t) => {
  await withEnv(t, { storage: { jz_appearance: 'dark', jz_appearance_tg: 'light' } }, ({ dom }) => {
    const ui = openAppearancePage({ platform: 'pwa', onPick: () => {} });
    const pg = onePage(dom);
    assert.equal(one(pg, '.nav-page-title').textContent, '外观');
    assert.equal(one(pg, '.nav-back').textContent, '设置');
    const rs = radios(pg);
    assert.deepEqual(rs.map((r) => r.textContent), ['跟随手机', '浅色', '深色']);
    assert.ok(rs.every((r) => r.tagName === 'BUTTON' && r.getAttribute('type') === 'button'), '三列都是 button');
    assert.deepEqual(checked(pg), [['false', '-1'], ['false', '-1'], ['true', '0']]);
    assert.deepEqual(ticks(pg), [0, 0, 1], '只有选中的那列打勾');
    assert.deepEqual(thumbs(pg).map((b) => b.textContent), ['浅色', '深色'], '缩图字');
    assert.equal(one(pg, '.settings-footer').textContent, PWA_FOOTER);
    ui.close();
  });
});

test('外观页：radiogroup 的 aria-label 是「外观」；Telegram 第一列「跟随 Telegram」、小字是附录 A 的 Telegram 版', async (t) => {
  await withEnv(t, { storage: { jz_appearance: 'dark', jz_appearance_tg: 'light' } }, ({ dom }) => {
    const ui = openAppearancePage({ platform: 'telegram', onPick: () => {} });
    const pg = onePage(dom);
    const group = one(pg, '[role="radiogroup"]');
    assert.equal(group.getAttribute('aria-label'), '外观');
    assert.equal(group.querySelectorAll('[role="radio"]').length, 3, '三列都在这一组里');
    assert.deepEqual(radios(pg).map((r) => r.textContent), ['跟随 Telegram', '浅色', '深色']);
    assert.deepEqual(checked(pg), [['false', '-1'], ['true', '0'], ['false', '-1']], 'Telegram 读 jz_appearance_tg');
    assert.equal(one(pg, '.settings-footer').textContent, TG_FOOTER);
    ui.close();
  });
});

test("外观页：按「深色」缩图 → onPick 收到的参数只有 ['dark']；缩图 aria-hidden、tabindex -1", async (t) => {
  await withEnv(t, { storage: {} }, ({ dom }) => {
    const r = recorder();
    const ui = openAppearancePage({ platform: 'pwa', onPick: r.onPick });
    const pg = onePage(dom);
    const ts = thumbs(pg);
    assert.equal(ts.length, 2);
    for (const b of ts) {
      assert.equal(b.tagName, 'BUTTON');
      assert.equal(b.getAttribute('type'), 'button');
      assert.equal(b.getAttribute('aria-hidden'), 'true');
      assert.equal(b.getAttribute('tabindex'), '-1');
      assert.equal(b.closest('[role="radiogroup"]'), null, '缩图不在读屏那一组里');
    }
    fire(ts.find((b) => b.textContent === '深色'), 'click');
    assert.deepEqual(r.calls, [['dark']]);
    ui.close();
  });
});

test("外观页：下键从「跟随手机」到「浅色」→ onPick 收到的参数只有 ['light']", async (t) => {
  await withEnv(t, { storage: { jz_appearance: 'system' } }, ({ dom }) => {
    const r = recorder();
    const ui = openAppearancePage({ platform: 'pwa', onPick: r.onPick });
    const pg = onePage(dom);
    const [follow, lightRow] = radios(pg);
    follow.focus();
    assert.equal(dom.doc.activeElement, follow);
    const ev = fire(follow, 'keydown', { key: 'ArrowDown' });
    assert.deepEqual(r.calls, [['light']]);
    assert.equal(ev.defaultPrevented, true, '下键不捲动页面');
    assert.equal(dom.doc.activeElement, lightRow, '焦点跟着到「浅色」');
    ui.close();
  });
});

test("外观页：上键从「跟随手机」绕到「深色」；右键／左键同下键／上键（护栏）；其他键不选；按「跟随手机」那列 → onPick 收到的参数只有 ['system']", async (t) => {
  await withEnv(t, { storage: {} }, ({ dom }) => {
    const r = recorder();
    const ui = openAppearancePage({ platform: 'pwa', onPick: r.onPick });
    const pg = onePage(dom);
    const [follow, , darkRow] = radios(pg);
    follow.focus();
    // 其他键（字母 a：组里的方向键处理器、trapFocus 都不接）
    const other = fire(follow, 'keydown', { key: 'a' });
    assert.deepEqual(r.calls, [], '其他键不选');
    assert.equal(other.defaultPrevented, false);
    fire(follow, 'keydown', { key: 'ArrowUp' });
    assert.deepEqual(r.calls, [['dark']], '上键头尾相接');
    assert.equal(dom.doc.activeElement, darkRow);
    // 右键＝下键、左键＝上键（radio 惯例；审核 Minor 4，护栏：变异拿掉 STEP 里的 ArrowRight／ArrowLeft 要红）
    r.calls.length = 0;
    const right = fire(darkRow, 'keydown', { key: 'ArrowRight' });
    assert.deepEqual(r.calls, [['system']], '右键从「深色」绕回「跟随手机」');
    assert.equal(right.defaultPrevented, true);
    assert.equal(dom.doc.activeElement, follow);
    const left = fire(follow, 'keydown', { key: 'ArrowLeft' });
    assert.deepEqual(r.calls, [['system'], ['dark']], '左键从「跟随手机」绕到「深色」');
    assert.equal(left.defaultPrevented, true);
    assert.equal(dom.doc.activeElement, darkRow);
    r.calls.length = 0;
    fire(follow, 'click');
    assert.deepEqual(r.calls, [['system']]);
    ui.close();
  });
});

// 整条分支最后审核 I-2a：按住方向键不放，浏览器会连发 repeat 的 keydown；每发一次都切一次外观，动效一个接一个跳过、
// 存的设定跟着乱跳。照 js/ui/tabbar.js 的写法：先认方向键，再挡 repeat（不移焦点、不呼叫 onPick）。
test('外观页：方向键按住不放（keydown 的 repeat 为 true）→ 不移焦点、不呼叫 onPick；不是 repeat 的那一下照常移动并选取', async (t) => {
  await withEnv(t, { storage: { jz_appearance: 'system' } }, ({ dom }) => {
    const r = recorder();
    const ui = openAppearancePage({ platform: 'pwa', onPick: r.onPick });
    const pg = onePage(dom);
    const [follow, lightRow] = radios(pg);
    follow.focus();
    for (const key of ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft']) {
      fire(follow, 'keydown', { key, repeat: true });
      assert.deepEqual(r.calls, [], `${key} 按住不放：不选`);
      assert.equal(dom.doc.activeElement, follow, `${key} 按住不放：焦点不动`);
    }
    fire(follow, 'keydown', { key: 'ArrowDown', repeat: false });
    assert.deepEqual(r.calls, [['light']], '不是 repeat：照常选取');
    assert.equal(dom.doc.activeElement, lightRow, '不是 repeat：焦点跟着到「浅色」');
    ui.close();
  });
});

test('外观页：圈框照 shownTheme，不照设定（设定 system、画面深色 → 深色缩图有 is-shown）', async (t) => {
  await withEnv(t, { storage: { jz_appearance: 'system' }, dark: true }, ({ dom }) => {
    const ui = openAppearancePage({ platform: 'pwa', onPick: () => {} });
    const pg = onePage(dom);
    assert.deepEqual(shownThumbs(pg), ['深色']);
    assert.deepEqual(checked(pg)[0], ['true', '0'], '打勾照设定：跟随手机');
    ui.close();
  });
  // 设定是浅色、画面却是深色（例如还没套上）：圈框照画面
  await withEnv(t, { storage: { jz_appearance: 'light' }, dark: false, scheme: 'dark' }, ({ dom }) => {
    const ui = openAppearancePage({ platform: 'pwa', onPick: () => {} });
    const pg = onePage(dom);
    assert.deepEqual(shownThumbs(pg), ['深色']);
    assert.deepEqual(checked(pg)[1], ['true', '0']);
    ui.close();
  });
});

test('外观页：收到 jizhang:theme-changed → 圈框跟着换；关页后不再监听', async (t) => {
  await withEnv(t, { storage: { jz_appearance: 'system' } }, ({ dom, win, store }) => {
    const ui = openAppearancePage({ platform: 'pwa', onPick: () => {} });
    const pg = onePage(dom);
    assert.deepEqual(shownThumbs(pg), ['浅色']);
    assert.equal(win.count('jizhang:theme-changed'), 1, '打开时挂一个');
    // 选了深色：存进去、画面变深，再发事件（Telegram 里会连发两次：只重读重画，结果一样）
    store.map.set('jz_appearance', 'dark');
    win.state.scheme = 'dark';
    win.dispatchEvent(new Event('jizhang:theme-changed'));
    assert.deepEqual(shownThumbs(pg), ['深色']);
    assert.deepEqual(checked(pg), [['false', '-1'], ['false', '-1'], ['true', '0']]);
    assert.deepEqual(ticks(pg), [0, 0, 1]);
    win.dispatchEvent(new Event('jizhang:theme-changed'));
    assert.deepEqual(shownThumbs(pg), ['深色']);
    assert.deepEqual(ticks(pg), [0, 0, 1], '收到两次也只有一个勾');
    ui.close();
    assert.equal(win.count('jizhang:theme-changed'), 0, '关页时解除');
    store.map.set('jz_appearance', 'light');
    win.state.scheme = 'light';
    win.dispatchEvent(new Event('jizhang:theme-changed'));
    assert.deepEqual(shownThumbs(pg), ['深色'], '关页后不再重画');
  });
});

test('外观页：手机换深浅色（prefers-color-scheme 的 change）→ 圈框跟着换；关页后解除', async (t) => {
  await withEnv(t, { storage: { jz_appearance: 'system' }, dark: false }, ({ dom, win }) => {
    const ui = openAppearancePage({ platform: 'pwa', onPick: () => {} });
    const pg = onePage(dom);
    assert.deepEqual(shownThumbs(pg), ['浅色']);
    assert.equal(win.mqlOn.length, 1, '打开时挂一个');
    win.setSystemDark(true);
    assert.deepEqual(shownThumbs(pg), ['深色']);
    assert.deepEqual(checked(pg)[0], ['true', '0'], '打勾仍是跟随手机');
    ui.close();
    assert.equal(win.mqlOn.length, 0, '关页时解除');
    win.setSystemDark(false);
    assert.deepEqual(shownThumbs(pg), ['深色'], '关页后不再重画');
  });
});

test('外观页：打开时焦点在返回键；关页时焦点回到打开它的那一列，那一列不在了就叫 restoreFocus', async (t) => {
  await withEnv(t, {}, ({ dom }) => {
    const opener = dom.mk('button');
    dom.doc.body.append(opener);
    opener.focus();
    let restored = 0;
    const ui = openAppearancePage({ platform: 'pwa', onPick: () => {}, restoreFocus: () => { restored += 1; } });
    assert.equal(dom.doc.activeElement, one(onePage(dom), '.nav-back'));
    ui.close();
    assert.equal(dom.doc.activeElement, opener);
    assert.equal(restored, 0);

    opener.focus();
    const ui2 = openAppearancePage({ platform: 'pwa', onPick: () => {}, restoreFocus: () => { restored += 1; } });
    opener.remove();
    ui2.close();
    assert.equal(restored, 1);
  });
});

test('外观页：返回键关掉这一层', async (t) => {
  await withEnv(t, {}, ({ dom }) => {
    openAppearancePage({ platform: 'pwa', onPick: () => {} });
    assert.equal(depth(), 1);
    fire(one(onePage(dom), '.nav-back'), 'click');
    assert.equal(depth(), 0);
  });
});

test('假 DOM 自我检查：认得 :not([属性])、:not([属性="值"])；其他伪类照旧丢错', () => {
  const dom = fakeDom();
  const b = dom.mk('button');
  assert.equal(matches(b, 'button:not([disabled])'), true);
  b.setAttribute('disabled', '');
  assert.equal(matches(b, 'button:not([disabled])'), false);
  const s = dom.mk('span');
  s.setAttribute('tabindex', '0');
  assert.equal(matches(s, '[tabindex]:not([tabindex="-1"])'), true);
  s.setAttribute('tabindex', '-1');
  assert.equal(matches(s, '[tabindex]:not([tabindex="-1"])'), false);
  assert.throws(() => matches(b, 'button:focus'), /假 DOM 不认得的选择器/);
  assert.throws(() => matches(b, 'button:not(.x)'), /假 DOM 不认得的选择器/);
});

// 审核 Important 1：trapFocus 只算 Tab 按得到的（tabindex -1 的按钮不算）；没选深色时，Tab 不会跑出这一页
test('外观页：选中的列按 Tab 回到返回键；返回键按 Shift+Tab 到选中的列', async (t) => {
  for (const [pref, at] of [['system', 0], ['light', 1], ['dark', 2]]) {
    await withEnv(t, { storage: { jz_appearance: pref } }, ({ dom }) => {
      const ui = openAppearancePage({ platform: 'pwa', onPick: () => {} });
      const pg = onePage(dom);
      const back = one(pg, '.nav-back');
      const row = radios(pg)[at];
      assert.equal(row.getAttribute('aria-checked'), 'true', `前提：${pref} 那列是选中的`);
      row.focus();
      const tab = fire(row, 'keydown', { key: 'Tab', shiftKey: false });
      assert.equal(tab.defaultPrevented, true, `${pref}：Tab 被拦下`);
      assert.equal(dom.doc.activeElement, back, `${pref}：Tab 回到返回键`);
      const shiftTab = fire(back, 'keydown', { key: 'Tab', shiftKey: true });
      assert.equal(shiftTab.defaultPrevented, true, `${pref}：Shift+Tab 被拦下`);
      assert.equal(dom.doc.activeElement, row, `${pref}：Shift+Tab 到选中的列`);
      ui.close();
    });
  }
});

// 审核 Minor 7：读屏到了这一组会念下面那句小字
test('外观页：radiogroup 用 aria-describedby 指向下面那句小字（每次打开的 id 不同）', async (t) => {
  await withEnv(t, {}, ({ dom }) => {
    const ids = [];
    for (let i = 0; i < 2; i += 1) {
      const ui = openAppearancePage({ platform: 'pwa', onPick: () => {} });
      const pg = dom.doc.body.querySelectorAll('.nav-page').at(-1);
      const note = one(pg, '.settings-footer');
      const id = note.getAttribute('id');
      assert.ok(id, '小字有 id');
      assert.equal(one(pg, '[role="radiogroup"]').getAttribute('aria-describedby'), id);
      ids.push(id);
      ui.close();
    }
    assert.notEqual(ids[0], ids[1]);
  });
});

// ---------------- 设置页 ----------------
const fakeAppStore = () => ({ keywords: () => [], subscribe: () => () => {} });

test('设置页：第一区只有「外观」一列，右边小字＝appearanceLabel；选了以后小字跟着换', async (t) => {
  await withEnv(t, { storage: {} }, ({ dom, store }) => {
    const root = dom.mk('div');
    const meRoot = dom.mk('div'); // 第 6 件 Task 5：个人页内容区必填（这条只看设置页）
    dom.doc.body.append(root, meRoot);
    mountSettings(root, fakeAppStore(), { meRoot });
    const first = root.children.find((c) => c instanceof FakeNode);
    assert.equal(first.tagName, 'SECTION');
    assert.equal(first.querySelectorAll('.settings-header').length, 0, '第一区没有标题');
    const rows = first.querySelectorAll('.inset-row');
    assert.equal(rows.length, 1, '只有一列');
    const row = rows[0];
    assert.equal(row.tagName, 'BUTTON');
    assert.equal(one(row, '.inset-row-label').textContent, '外观');
    assert.equal(row.querySelectorAll('.inset-row-chevron').length, 1, '推入子页面的列有 ›');
    const detail = one(row, '.inset-row-detail');
    assert.equal(detail.textContent, appearanceLabel('system', 'pwa'));
    // 按那一列 → 外观页；按「深色」（预设 onPick＝setAppearance）→ 存进 jz_appearance、小字变「深色」
    row.focus();
    fire(row, 'click');
    const pg = onePage(dom);
    fire(radios(pg)[2], 'click');
    assert.equal(store.map.get('jz_appearance'), 'dark');
    assert.equal(detail.textContent, appearanceLabel('dark', 'pwa'));
    fire(radios(pg)[0], 'click');
    assert.equal(store.map.get('jz_appearance'), 'system');
    assert.equal(detail.textContent, '跟随手机');
  });
  // Telegram：读 jz_appearance_tg，「跟随 Telegram」；收到 jizhang:theme-changed 就重读
  await withEnv(t, { storage: { jz_appearance: 'dark' } }, ({ dom, win, store }) => {
    const root = dom.mk('div');
    const meRoot = dom.mk('div');
    dom.doc.body.append(root, meRoot);
    mountSettings(root, fakeAppStore(), { telegram: { platform: 'ios', version: '9.1' }, meRoot });
    const first = root.children.find((c) => c instanceof FakeNode);
    const detail = one(first, '.inset-row-detail');
    assert.equal(detail.textContent, '跟随 Telegram');
    store.map.set('jz_appearance_tg', 'light');
    win.dispatchEvent(new Event('jizhang:theme-changed'));
    assert.equal(detail.textContent, '浅色');
  });
});

// 第 6 件 Task 9：预设 onPick 改走 switchAppearance（非同步）。方向键选完也要存、外观页也要重画：
// 不支援 View Transitions 时同步；有的话回呼跑完（setAppearance 发 jizhang:theme-changed）才存、才重画。
test('外观页：预设 onPick（switchAppearance）——方向键选完马上存、马上重画；有 View Transitions 时回呼跑完才存、才重画', async (t) => {
  await withEnv(t, { storage: { jz_appearance: 'system' } }, ({ dom, store }) => {
    const ui = openAppearancePage({ platform: 'pwa' });
    const pg = onePage(dom);
    const [follow] = radios(pg);
    follow.focus();
    fire(follow, 'keydown', { key: 'ArrowDown' });
    assert.equal(store.map.get('jz_appearance'), 'light', '不支援：马上存');
    assert.deepEqual(checked(pg), [['false', '-1'], ['true', '0'], ['false', '-1']], '不支援：马上重画');
    ui.close();
  });
  await withEnv(t, { storage: { jz_appearance: 'system' } }, async ({ dom, store, win }) => {
    win.innerWidth = 390;
    const vts = [];
    dom.doc.startViewTransition = (cb) => {
      let finish;
      const vt = {
        cb, ready: new Promise(() => {}), updateCallbackDone: Promise.resolve(), skipTransition() {},
        finished: new Promise((r) => { finish = r; }),
      };
      vt.finish = finish;
      vts.push(vt);
      return vt;
    };
    dom.html.animate = () => ({});
    const ui = openAppearancePage({ platform: 'pwa' });
    const pg = onePage(dom);
    const [follow] = radios(pg);
    follow.focus();
    fire(follow, 'keydown', { key: 'ArrowUp' }); // 跟随手机 → 深色（画面浅 → 深：播）
    assert.equal(vts.length, 1, '播动画');
    assert.equal(store.map.get('jz_appearance'), 'system', '回呼还没跑：还没存');
    vts[0].cb();
    assert.equal(store.map.get('jz_appearance'), 'dark', '回呼跑完：存了');
    assert.deepEqual(checked(pg), [['false', '-1'], ['false', '-1'], ['true', '0']], '回呼跑完：重画');
    vts[0].finish();
    await new Promise((r) => setImmediate(r));
    ui.close();
  });
});

// ---------------- 样式 ----------------
test('外观页样式：缩图圈框跟缩图之间留空（框平常透明、is-shown 才是 --ink）；缩图外缘用新 token --thumb-edge（三块都有）；缩图 ≥ 44', () => {
  const frame = blockAfter(css, '\n.appearance-frame {');
  assert.match(frame, /border: 2px solid transparent;/);
  assert.match(frame, /padding: 3px;/, '框与缩图之间留 3px 空');
  assert.match(blockAfter(css, '\n.appearance-thumb.is-shown .appearance-frame {'), /border-color: var\(--ink\);/);
  const mini = blockAfter(css, '\n.appearance-mini {');
  assert.match(mini, /var\(--thumb-edge\)/);
  const w = mini.match(/\bwidth: (\d+)px;/);
  const h = mini.match(/\bheight: (\d+)px;/);
  assert.ok(w && h, '缩图有宽高');
  assert.ok(Number(w[1]) >= 44 && Number(h[1]) >= 44, '点按范围 ≥ 44');
  assert.ok(light['--thumb-edge'] && mediaDark['--thumb-edge'] && attrDark['--thumb-edge'], '--thumb-edge 三块都有');
  assert.match(blockAfter(css, '\n.appearance-check {'), /color: var\(--ink\);/);
});

// 审核 Minor 5：缩图按下要有回馈，比照 .info-action:active（只动 opacity）
test('外观页样式：缩图按下变淡（.appearance-thumb:active 只有 opacity: 0.7）', () => {
  const decls = blockAfter(css, '\n.appearance-thumb:active {').split(';').map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(decls, ['opacity: 0.7']);
});
