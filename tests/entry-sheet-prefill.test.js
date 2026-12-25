// 记一笔面板的新选项（第 4 件 A1 Task 16；设计 §6.3「记一笔面板要加：预填与存好回呼」；
// 简报 .superpowers/sdd/2026-12-05-cards-loans/task-16-brief.md）：
// openEntrySheet(store, { prefill, id, saveTx, onSaved, onClosed })——prefill 当新增的初始值（金额空、isDirty 跟它比）、
// id 当新增那笔的 id、saveTx 取代 store.saveTransaction、onSaved 在存好且面板关掉之后呼叫、onClosed 面板任何途径关掉时呼叫一次；
// saveTx 丢 name 是 SaveAborted 的错 → 面板自己关、不弹窗。没给这些选项时行为跟以前完全一样（旧测试照过）。
// 面板跑在最小的假 DOM 上（照 tests/card-sheet.test.js，另加 dataset：kindSegmented 要用），用真的 sheet.js、dialogs.js、
// nav.js、components.js 与真的 store（记忆体资料库）。计时器用 node:test 的假 setTimeout；Promise 用 setImmediate 冲掉。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openEntrySheet } from '../js/ui/entry-sheet.js';
import { formatDay, shiftDay, todayLocal } from '../js/dates.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { depth, popLayer } from '../js/ui/nav.js';
import { initAnnouncer } from '../js/ui/announce.js';
import { ValidationError } from '../js/model.js';

const flush = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 5; i += 1) await flush(); };

// ---------------- 读屏朗读区（announce.js 的模组单例）----------------
// 先用一个只够 createAnnouncer 用的假 document、不排计时器的 schedule 建好：之后每条测试换的假 DOM 都不影响它，
// 也不会留下真的 5 秒计时器。say() 排的 fn 收在 spoken，测试自己跑一次就知道念了什么。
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
// 把排着的朗读跑一轮（只跑第一层：放字；不跑「5 秒后清空」），回念出来的字
function announced() {
  const out = [];
  for (const fn of spoken.splice(0)) {
    fn();
    if (region.textContent) out.push(region.textContent);
  }
  spoken.length = 0; // 第二层（清空）丢掉
  return out;
}

// ---------------- 假 DOM ----------------
class FakeNode {}
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// 选择器：逗号分开的清单；每一段是几个复合选择器，中间是空白（后代）或 >（子）；复合＝标签、.class、#id、[属性]、[属性="值"]。
// 其他（:not、:focus…）一律报错，免得测试悄悄对不到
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
  // 先把 > 两边补空白，再按空白切（属性值里的空白不切）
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
    } else c = String(c); // 同真的 DOM：不是节点的一律转成字（null → 「null」）
    parent.children.splice(at, 0, c);
    if (parent.resetSelection) parent.resetSelection();
  };
  const all = (root) => {
    const out = [];
    const walk = (n) => { for (const c of n.children) if (c instanceof FakeNode) { out.push(c); walk(c); } };
    walk(root);
    return out;
  };
  const mk = (tag) => {
    const el = new FakeNode();
    const T = tag.toUpperCase();
    let cls = [];
    Object.assign(el, {
      tagName: T, attrs: {}, children: [], parent: null, listeners: [], inert: false, disabled: false,
      style: { setProperty(k, v) { this[k] = String(v); }, removeProperty(k) { delete this[k]; } },
      offsetWidth: 0, offsetHeight: 0, clientWidth: 0,
      setAttribute(k, v) { el.attrs[k] = String(v); },
      getAttribute(k) { return has(el.attrs, k) ? el.attrs[k] : null; },
      hasAttribute(k) { return has(el.attrs, k); },
      removeAttribute(k) { delete el.attrs[k]; },
      append(...cs) { for (const c of cs) adopt(el, c, el.children.length); },
      appendChild(c) { el.append(c); return c; },
      prepend(...cs) { cs.forEach((c, i) => adopt(el, c, i)); },
      insertBefore(c, ref) {
        const at = ref ? el.children.indexOf(ref) : el.children.length;
        assert.ok(at >= 0, 'insertBefore 的参考元素不在这个父元素里');
        adopt(el, c, at);
        return c;
      },
      replaceChildren(...cs) {
        for (const c of el.children) if (c instanceof FakeNode) c.parent = null;
        el.children = [];
        if (el.resetSelection) el.resetSelection();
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
      closest(sel) {
        for (let n = el; n instanceof FakeNode; n = n.parent) if (matches(n, sel)) return n;
        return null;
      },
      // 同浏览器：藏起来（hidden）、inert、disabled、不在文件里的元素 focus() 不会成功
      focus() { if (reachable(el)) doc.activeElement = el; },
      blur() { if (doc.activeElement === el) doc.activeElement = doc.body; },
      select() {},
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    });
    Object.defineProperty(el, 'className', { get: () => cls.join(' '), set: (v) => { cls = String(v).split(/\s+/).filter(Boolean); } });
    Object.defineProperty(el, 'hidden', {
      get: () => el.hasAttribute('hidden'),
      set: (v) => { if (v) el.attrs.hidden = ''; else delete el.attrs.hidden; },
    });
    Object.defineProperty(el, 'textContent', { get: () => textOf(el), set: (v) => { el.replaceChildren(String(v)); } });
    Object.defineProperty(el, 'id', { get: () => el.getAttribute('id') ?? '', set: (v) => el.setAttribute('id', v) });
    Object.defineProperty(el, 'firstChild', { get: () => el.children[0] ?? null });
    // dataset（kindSegmented、分类格要用）：dataset.fooBar ↔ data-foo-bar 属性（同浏览器）
    const dataAttr = (k) => `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    el.dataset = new Proxy({}, {
      get: (_, k) => (typeof k === 'string' ? el.getAttribute(dataAttr(k)) ?? undefined : undefined),
      set: (_, k, v) => { el.setAttribute(dataAttr(String(k)), v); return true; },
    });
    Object.defineProperty(el, 'isConnected', {
      get: () => { let n = el; while (n.parent) n = n.parent; return n === doc.body; },
    });
    if (T === 'INPUT') el.value = '';
    if (T === 'OPTION') {
      Object.defineProperty(el, 'value', { get: () => (el.hasAttribute('value') ? el.attrs.value : textOf(el)), set: (v) => el.setAttribute('value', v) });
    }
    if (T === 'SELECT') {
      // 同浏览器：值＝选中的那个选项；设成没有的值 → ''；选项整组换掉（或新加）→ 回到有 selected 属性的、没有就第一个
      let picked = null;
      let none = false;
      el.resetSelection = () => { picked = null; none = false; };
      Object.defineProperty(el, 'options', { get: () => el.children.filter((c) => c instanceof FakeNode && c.tagName === 'OPTION') });
      Object.defineProperty(el, 'value', {
        get: () => {
          if (none) return '';
          const opts = el.options;
          if (picked && opts.includes(picked)) return picked.value;
          return (opts.find((o) => o.hasAttribute('selected')) || opts[0] || { value: '' }).value;
        },
        set: (v) => {
          const hit = el.options.find((o) => o.value === String(v));
          picked = hit || null;
          none = !hit;
        },
      });
    }
    return el;
  };
  const visible = (el) => {
    for (let n = el; n instanceof FakeNode; n = n.parent) if (n.hidden) return false;
    return true;
  };
  const reachable = (el) => {
    if (!el.isConnected || !visible(el) || el.disabled) return false;
    for (let n = el; n instanceof FakeNode; n = n.parent) if (n.inert) return false;
    return true;
  };
  const body = mk('body');
  Object.assign(doc, {
    body, activeElement: body,
    createElement: (t) => mk(t),
    createElementNS: (ns, t) => mk(t),
    addEventListener() {}, removeEventListener() {},
    contains: (n) => body.contains(n),
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
  });
  return { doc, mk, visible, reachable, textOf };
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

// ---------------- 资料 ----------------
const L1 = 'ledger-1';
const NOW = Date.parse('2026-12-18T04:00:00.000Z'); // 马来西亚 12-18 12:00
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PAY_ID = 'abcdef01-2345-8678-89ab-000000202612'; // 「我还了」那笔的固定 id 长这样（paymentTxId）
const PREFILL = Object.freeze({ kind: 'expense', categoryId: 'bills', date: '2026-12-18', note: 'Maybank 还款' });

async function makeStore() {
  const db = createMemoryDb();
  await db.write({ meta: { ledgerId: L1, owner_user_id: 'u-A' } });
  let n = 100;
  const store = createStore({ db, now: () => new Date(NOW), uuid: () => U(++n) });
  await store.init();
  // 记下面板送进 store.saveTransaction 的每一次输入，再照常交给真的
  const txSaves = [];
  const orig = store.saveTransaction.bind(store);
  store.saveTransaction = (input) => { txSaves.push(structuredClone(input)); return orig(input); };
  return { db, store, txSaves };
}

/** 换上假 DOM、开记一笔面板跑 fn；结束关掉所有层、把假计时器跑完、还原全域。opts(store, log)：openEntrySheet 的第二个参数。 */
async function withEntry(t, opts, fn) {
  const { db, store, txSaves } = await makeStore();
  const keys = ['document', 'Node', 'window', 'requestAnimationFrame', 'cancelAnimationFrame', 'CSS'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.window = { innerHeight: 844 };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.CSS = { escape: (s) => String(s) };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ui = null;
  try {
    const opener = dom.mk('button');
    dom.doc.body.append(opener);
    opener.focus();
    const log = [];
    ui = openEntrySheet(store, opts(store, log));
    const panels = dom.doc.querySelectorAll('.modal-sheet');
    assert.equal(panels.length, 1, '.modal-sheet 要刚好一个');
    const panel = panels[0];
    const one = (sel, root = panel) => {
      const found = root.querySelectorAll(sel);
      assert.equal(found.length, 1, `${sel} 要刚好一个（现在 ${found.length} 个）`);
      return found[0];
    };
    const isOpen = () => dom.doc.querySelectorAll('.modal-sheet').length === 1 && depth() >= 1 && !panel.parent?.inert;
    const click = (el, what = '按钮') => { assert.ok(dom.reachable(el), `${what} 要看得到、按得到`); fire(el, 'click'); };
    const type = (input, text) => {
      assert.ok(dom.reachable(input), '输入框要看得到、按得到');
      input.value = text;
      fire(input, 'input');
    };
    const save = () => click(one('.modal-sheet-right'), '储存');
    const cancel = () => click(one('.modal-sheet-left'), '取消');
    const alerts = () => dom.doc.querySelectorAll('.alert');
    const sheets = () => dom.doc.querySelectorAll('.action-sheet');
    const pressed = () => panel.querySelectorAll('.cat-tile').filter((b) => b.getAttribute('aria-pressed') === 'true');
    return await fn({
      dom, db, store, txSaves, ui, panel, one, isOpen, click, type, save, cancel, alerts, sheets, pressed, log,
      amount: () => one('.entry-amount-input'), date: () => one('input[type="date"]'), note: () => one('.entry-note'),
    });
  } finally {
    try { if (ui) ui.close(); } catch { /* 已经关了 */ }
    for (let i = 0; i < 10 && depth() > 0; i += 1) popLayer();
    t.mock.timers.tick(5000); // 退场计时器（trackExit）跑完，下一条测试的 whenIdle 不被卡住
    t.mock.timers.reset();
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}

// =====================================================================
// prefill：新增时的初始值
// =====================================================================
test('prefill：新增时当初始值——支出、分类、日期、备注照 prefill，金额空；标题「记一笔」、没有「删除这笔」', async (t) => {
  await withEntry(t, () => ({ prefill: PREFILL }), async ({ panel, one, pressed, amount, date, note, dom }) => {
    assert.equal(dom.textOf(one('.modal-sheet-title')), '记一笔');
    assert.equal(amount().value, '');
    assert.equal(one('.segment[data-kind="expense"]').getAttribute('aria-checked'), 'true');
    assert.deepEqual(pressed().map((b) => b.getAttribute('data-cat')), ['bills'], '选中的是 prefill 的分类');
    assert.equal(date().value, '2026-12-18');
    assert.equal(note().value, 'Maybank 还款');
    assert.equal(panel.querySelectorAll('.entry-delete').length, 0);
  });
});

test('prefill 带金额（点通知进来的，v5.1）：先填好、可以直接存；没改就关掉不问；改过才问', async (t) => {
  const pre = { ...PREFILL, amountMinor: 120050 };
  await withEntry(t, () => ({ prefill: pre }), async ({ amount, cancel, isOpen, sheets }) => {
    assert.equal(amount().value, '1200.50');
    cancel();
    await settle();
    assert.deepEqual([sheets().length, isOpen()], [0, false]);
  });
  await withEntry(t, () => ({ prefill: pre }), async ({ amount, type, cancel, sheets }) => {
    type(amount(), '1200.5');
    cancel();
    await settle();
    assert.equal(sheets().length, 1);
  });
  await withEntry(t, () => ({ prefill: { ...pre, amountMinor: null } }), async ({ amount }) => { assert.equal(amount().value, ''); });
  await withEntry(t, () => ({ prefill: pre, saveTx: undefined }), async ({ save, store }) => {
    save();
    await settle();
    assert.deepEqual(store.transactions().map((x) => x.amount_minor), [120050]);
  });
});

test('date：新增时的日期初始值（首页正在看的那天，用户 2026-12-22）；没给、null（整个月没账）→ 今天；prefill、编辑既有记录照旧用自己的日期', async (t) => {
  const TODAY = todayLocal();
  for (const [opts, want] of [[{ date: '2026-12-08' }, '2026-12-08'], [{}, TODAY], [{ date: null }, TODAY], [{ date: '2026-12-08', prefill: PREFILL }, PREFILL.date]]) {
    await withEntry(t, () => opts, async ({ date }) => { assert.equal(date().value, want, JSON.stringify(opts)); });
  }
  const tx = { id: U(7), kind: 'expense', amount_minor: 1200, category_id: 'food', note: '', occurred_on: '2026-12-03' };
  await withEntry(t, () => ({ transaction: tx, date: '2026-12-08' }), async ({ date }) => { assert.equal(date().value, '2026-12-03'); });
});

test('记在别的日子：面板最上面写「记在 12 月 8 日 周二」（键盘盖住下面的日期栏也看得到），读屏跟着标题一起念；在面板里改日期就跟着换；日期清空时那条也不见（不留旧的日子），再选又出来', async (t) => {
  const day = shiftDay(todayLocal(), -10);
  await withEntry(t, () => ({ date: day }), async ({ panel, one, date, dom }) => {
    const line = one('.entry-day');
    assert.equal(dom.textOf(line), `记在 ${formatDay(day, todayLocal())}`);
    assert.equal(one('.entry').children[0], line, '在最上面');
    assert.equal(panel.getAttribute('aria-describedby'), line.getAttribute('id'));
    const next = shiftDay(day, 1);
    date().value = next;
    fire(date(), 'change');
    assert.equal(dom.textOf(line), `记在 ${formatDay(next, todayLocal())}`);
    date().value = '';
    fire(date(), 'change');
    assert.deepEqual([line.hidden, dom.textOf(line)], [true, '']);
    date().value = day;
    fire(date(), 'change');
    assert.deepEqual([line.hidden, dom.textOf(line)], [false, `记在 ${formatDay(day, todayLocal())}`]);
  });
});

test('记在今天、我还了（prefill）、编辑既有记录：没有那一条，面板跟以前一样', async (t) => {
  const tx = { id: U(7), kind: 'expense', amount_minor: 1200, category_id: 'food', note: '', occurred_on: '2026-12-03' };
  for (const opts of [{}, { date: null }, { date: todayLocal() }, { prefill: PREFILL, date: '2026-12-08' }, { transaction: tx, date: '2026-12-08' }]) {
    await withEntry(t, () => opts, async ({ panel }) => {
      assert.equal(panel.querySelectorAll('.entry-day').length, 0, JSON.stringify(opts));
      assert.equal(panel.getAttribute('aria-describedby'), null);
    });
  }
});

test('prefill 的分类已删除：照样选中它（同旧面板「目前选中的分类」的显示），不悄悄换掉', async (t) => {
  await withEntry(t, () => ({ prefill: { ...PREFILL, categoryId: 'fun' } }), async ({ store, pressed }) => {
    assert.deepEqual(pressed().map((b) => b.getAttribute('data-cat')), ['fun']);
    await store.deleteCategory('fun');
    await settle();
    assert.deepEqual(pressed().map((b) => b.getAttribute('data-cat')), ['fun'], '开着时分类被删也不换掉');
  });
});

test('isDirty 跟 prefill 比：没改东西按取消直接关、不问；改了备注再取消 → 先问「放弃这次修改？」', async (t) => {
  await withEntry(t, () => ({ prefill: PREFILL }), async ({ cancel, isOpen, sheets }) => {
    cancel();
    await settle();
    assert.equal(sheets().length, 0, '没改东西不问');
    assert.equal(isOpen(), false, '直接关');
  });
  await withEntry(t, () => ({ prefill: PREFILL }), async ({ cancel, isOpen, sheets, type, note, dom }) => {
    type(note(), 'Maybank 还款（12 月）');
    cancel();
    await settle();
    assert.equal(sheets().length, 1, '改了备注 → 先问');
    assert.match(dom.textOf(sheets()[0]), /放弃这次修改？/);
    assert.equal(isOpen(), false, '对话框盖着，面板还在底下（不能操作）');
  });
});

// =====================================================================
// id、saveTx、onSaved、onClosed
// =====================================================================
test('id＋saveTx：存的时候呼叫 saveTx(input) 一次、不呼叫 store.saveTransaction；input＝{ id: 给的 id, kind, amountMinor, categoryId, occurredOn, note }', async (t) => {
  await withEntry(t, (store, log) => ({
    prefill: PREFILL, id: PAY_ID,
    saveTx: (input) => { log.push(['saveTx', structuredClone(input)]); return Promise.resolve({ token: {}, tx: null }); },
  }), async ({ txSaves, type, amount, save, isOpen, log }) => {
    type(amount(), '12.30');
    save();
    await settle();
    assert.deepEqual(log, [['saveTx', {
      id: PAY_ID, kind: 'expense', amountMinor: 1230, categoryId: 'bills', occurredOn: '2026-12-18', note: 'Maybank 还款',
    }]]);
    assert.equal(txSaves.length, 0, '有 saveTx 就不呼叫 store.saveTransaction');
    assert.equal(isOpen(), false, '存好就关');
  });
});

test('只给 id、没给 saveTx：照旧 store.saveTransaction，用给的 id', async (t) => {
  await withEntry(t, () => ({ prefill: PREFILL, id: PAY_ID }), async ({ txSaves, type, amount, save, store }) => {
    type(amount(), '5');
    save();
    await settle();
    assert.equal(txSaves.length, 1);
    assert.equal(txSaves[0].id, PAY_ID);
    assert.equal(store.transactions().length, 1);
    assert.equal(store.transactions()[0].id, PAY_ID);
  });
});

test('onSaved：存好、面板关掉之后才呼叫一次（收到同一份 input）；onClosed 在面板关掉时呼叫一次', async (t) => {
  await withEntry(t, (store, log) => ({
    prefill: PREFILL, id: PAY_ID,
    saveTx: () => Promise.resolve({ token: {}, tx: null }),
    onSaved: (input) => log.push(['saved', depth(), input.id, input.amountMinor]),
    onClosed: () => log.push(['closed', depth()]),
  }), async ({ type, amount, save, log }) => {
    type(amount(), '7');
    save();
    await settle();
    assert.deepEqual(log.filter((e) => e[0] === 'saved'), [['saved', 0, PAY_ID, 700]], 'onSaved 一次、那时面板这一层已经关掉（depth 0）');
    assert.deepEqual(log.filter((e) => e[0] === 'closed'), [['closed', 0]], 'onClosed 一次');
  });
});

test('onSaved 只在存好时呼叫：栏位检查不过、saveTx 失败、取消都不呼叫；取消照样呼叫 onClosed 一次', async (t) => {
  await withEntry(t, (store, log) => ({
    prefill: PREFILL,
    saveTx: () => Promise.reject(new Error('boom')),
    onSaved: () => log.push('saved'),
    onClosed: () => log.push('closed'),
  }), async ({ save, type, amount, alerts, log, cancel, dom }) => {
    save(); // 金额空：栏位检查不过
    await settle();
    assert.deepEqual(log, []);
    type(amount(), '3');
    save(); // saveTx 失败
    await settle();
    assert.deepEqual(log, []);
    assert.equal(alerts().length, 1, '一般错误照旧弹「储存失败」');
    assert.match(dom.textOf(alerts()[0]), /储存失败/);
    for (let i = 0; i < 3 && depth() > 1; i += 1) popLayer(); // 关掉对话框
    cancel();
    await settle();
    const discard = dom.doc.querySelectorAll('.action-sheet');
    if (discard.length) { // 金额改过 → 问放弃
      const btn = discard[0].querySelectorAll('button').filter((b) => dom.textOf(b) === '放弃修改')[0];
      fire(btn, 'click');
      await settle();
    }
    assert.deepEqual(log, ['closed'], '取消：不呼叫 onSaved，onClosed 一次');
  });
});

test('saveTx 丢 SaveAborted（画面过时）：面板关掉、不弹窗、不显示栏位错误、不呼叫 onSaved；onClosed 一次', async (t) => {
  await withEntry(t, (store, log) => ({
    prefill: PREFILL, id: PAY_ID,
    saveTx: () => { const e = new Error('stale'); e.name = 'SaveAborted'; return Promise.reject(e); },
    onSaved: () => log.push('saved'),
    onClosed: () => log.push('closed'),
  }), async ({ type, amount, save, isOpen, alerts, panel, log, txSaves }) => {
    type(amount(), '9.90');
    save();
    await settle();
    assert.equal(alerts().length, 0, '不弹窗');
    assert.equal(panel.querySelectorAll('.has-error').length, 0, '不显示栏位错误');
    assert.equal(isOpen(), false, '面板关掉');
    assert.deepEqual(log, ['closed']);
    assert.equal(txSaves.length, 0);
  });
});

test('saveTx 丢 ValidationError（例如分类）：照旧显示栏位的字、面板留着、不呼叫 onSaved', async (t) => {
  await withEntry(t, (store, log) => ({
    prefill: PREFILL,
    saveTx: () => Promise.reject(new ValidationError('category')),
    onSaved: () => log.push('saved'),
  }), async ({ type, amount, save, isOpen, alerts, panel, log, dom }) => {
    type(amount(), '1');
    save();
    await settle();
    assert.equal(alerts().length, 0);
    assert.equal(isOpen(), true);
    const err = panel.querySelectorAll('.field-error').filter((p) => !p.hidden);
    assert.equal(err.length, 1);
    assert.match(dom.textOf(err[0]), /^请选择(其他)?分类$/);
    assert.deepEqual(log, []);
  });
});

test('没给新选项：初始值照旧（第一个支出分类、空备注），储存照旧呼叫 store.saveTransaction（新的 id）', async (t) => {
  await withEntry(t, () => ({}), async ({ txSaves, type, amount, save, pressed, note, isOpen, store }) => {
    assert.deepEqual(pressed().map((b) => b.getAttribute('data-cat')), ['food']);
    assert.equal(note().value, '');
    type(amount(), '4.50');
    save();
    await settle();
    assert.equal(txSaves.length, 1, '呼叫 store.saveTransaction 一次');
    assert.equal(txSaves[0].categoryId, 'food');
    assert.equal(txSaves[0].amountMinor, 450);
    assert.notEqual(txSaves[0].id, PAY_ID);
    assert.equal(store.transactions().length, 1);
    assert.equal(isOpen(), false);
  });
});

test('编辑既有记录：prefill、id 都不管（照那笔的内容与 id）', async (t) => {
  const { store } = await makeStore();
  const tx = await store.saveTransaction({ kind: 'expense', amountMinor: 1500, categoryId: 'food', occurredOn: '2026-12-10', note: '午餐' });
  await withEntry(t, (s) => ({ transaction: tx, prefill: PREFILL, id: PAY_ID, saveTx: undefined }), async ({ amount, note, date, pressed }) => {
    assert.equal(amount().value, '15.00');
    assert.equal(note().value, '午餐');
    assert.equal(date().value, '2026-12-10');
    assert.deepEqual(pressed().map((b) => b.getAttribute('data-cat')), ['food']);
  });
});

// =====================================================================
// 第一批 Task 6f（用户 12-14 答第 9 题；圆环眼睛设计二）：编辑面板按「删除」的提示条跟着眼睛藏金额
// openEntrySheet 多收 amountsHidden()（首页传 () => hidden）：面板关掉、组提示条那一刻才读（不是开面板时）；
// 照 card-pay.js 的 hiddenNow——回真值 → 金额「RM ••••」；回假值或没给 → 照旧完整金额；读的时候丢错 → 当成藏着，
// console 只记一次错误种类（不记内容）。提示条照旧有「撤销」。
// =====================================================================
const EDIT_ID = U(9);
// 面板打开的那笔（照 store 存进去的样子）；withEntry 的 store 在里面才建，按删除之前才把同一笔存进去
const EDIT_TX = Object.freeze({ id: EDIT_ID, kind: 'expense', amount_minor: 1500, category_id: 'food', occurred_on: '2026-12-10', note: '午餐' });
const SHOWN = '删掉了 午餐 RM 15.00';
const MASKED = '删掉了 午餐 RM ••••';

/** 开编辑面板（EDIT_TX）→ 按「删除这笔」→ 跳出确认时先跑 whileAsking()（例如换眼睛）→ 按「删除」；回画面上的提示条 [{ text, action }]。
 * amountsHidden：openEntrySheet 的选项（undefined＝不给这个选项）。 */
async function deleteInEdit(t, { amountsHidden, whileAsking } = {}) {
  const opts = amountsHidden === undefined ? { transaction: EDIT_TX } : { transaction: EDIT_TX, amountsHidden };
  return withEntry(t, () => opts, async ({ dom, store, one, click, sheets, isOpen }) => {
    const saved = await store.saveTransaction({ id: EDIT_ID, kind: 'expense', amountMinor: 1500, categoryId: 'food', occurredOn: '2026-12-10', note: '午餐' });
    for (const k of Object.keys(EDIT_TX)) assert.equal(saved[k], EDIT_TX[k], `存进去的跟面板打开的是同一笔：${k}`);
    await settle();
    click(one('.entry-delete'), '删除这笔');
    await settle();
    assert.equal(sheets().length, 1, '跳出「删除这笔记录？」');
    if (whileAsking) whileAsking();
    const del = sheets()[0].querySelectorAll('.sheet-button.is-destructive');
    assert.equal(del.length, 1, '确认里有一颗「删除」');
    click(del[0], '删除');
    await settle();
    assert.equal(store.transactions().length, 0, '那笔删掉了');
    assert.equal(isOpen(), false, '面板关了');
    return dom.doc.querySelectorAll('.toast').map((el) => ({
      text: el.querySelector('.toast-message')?.textContent ?? null,
      action: el.querySelector('.toast-action')?.textContent ?? null,
    }));
  });
}

test('Task 6f：眼睛藏着（amountsHidden 回 true）→ 提示条「删掉了 午餐 RM ••••」、整句没有数字、「撤销」照旧；面板关掉之后才读一次眼睛', async (t) => {
  const reads = [];
  const toasts = await deleteInEdit(t, { amountsHidden: () => { reads.push(depth()); return true; } });
  assert.equal(toasts.length, 1, '出一个提示条');
  assert.doesNotMatch(toasts[0].text, /\d/, '藏着时整句没有数字');
  assert.deepEqual(toasts, [{ text: MASKED, action: '撤销' }]);
  assert.deepEqual(reads, [0], '只读一次、而且是在面板关掉之后（没有任何浮层）');
});

test('Task 6f：眼睛显示（amountsHidden 回 false）、或没给 amountsHidden → 照旧完整金额「删掉了 午餐 RM 15.00」', async (t) => {
  assert.deepEqual(await deleteInEdit(t, { amountsHidden: () => false }), [{ text: SHOWN, action: '撤销' }], '回 false');
  assert.deepEqual(await deleteInEdit(t), [{ text: SHOWN, action: '撤销' }], '没给');
});

test('Task 6f：amountsHidden 回的不是布尔——看真假值（同卡包提示条）：1 → 遮；0、null → 不遮', async (t) => {
  assert.deepEqual(await deleteInEdit(t, { amountsHidden: () => 1 }), [{ text: MASKED, action: '撤销' }], '回 1');
  assert.deepEqual(await deleteInEdit(t, { amountsHidden: () => 0 }), [{ text: SHOWN, action: '撤销' }], '回 0');
  assert.deepEqual(await deleteInEdit(t, { amountsHidden: () => null }), [{ text: SHOWN, action: '撤销' }], '回 null');
});

test('Task 6f：读眼睛丢错 → 当成藏着（金额遮起来）、提示条与「撤销」照出；console 只记一次错误种类（不记内容）', async (t) => {
  const errs = t.mock.method(console, 'error', () => {});
  const toasts = await deleteInEdit(t, { amountsHidden: () => { throw new TypeError('午餐 RM 15.00'); } });
  assert.deepEqual(toasts, [{ text: MASKED, action: '撤销' }]);
  assert.equal(errs.mock.callCount(), 1, 'console.error 只记一次');
  const logged = errs.mock.calls[0].arguments.map(String).join(' ');
  assert.match(logged, /TypeError/, '记错误种类');
  assert.doesNotMatch(logged, /午餐|15\.00/, '不记错误讯息的内容');
});

test('Task 6f：看删完那一刻的眼睛、不是开面板时的——跳出确认时眼睛换了，提示条照新的', async (t) => {
  let eye = false;
  assert.deepEqual(await deleteInEdit(t, { amountsHidden: () => eye, whileAsking: () => { eye = true; } }),
    [{ text: MASKED, action: '撤销' }], '开的时候显示、删之前变藏 → 遮');
  eye = true;
  assert.deepEqual(await deleteInEdit(t, { amountsHidden: () => eye, whileAsking: () => { eye = false; } }),
    [{ text: SHOWN, action: '撤销' }], '开的时候藏、删之前变显示 → 不遮');
});
