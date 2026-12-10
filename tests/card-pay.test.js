// 「我还了」流程（第 4 件 A1 Task 16；设计 §6.3、§8、附录 A「提示条」；简报 .superpowers/sdd/2026-12-05-cards-loans/task-16-brief.md）：
// js/ui/card-pay.js 的 payFlow(store, card, { today, openEntry, toast, onStale, onAddCategory })——只标已还／记成支出（有金额一键、
// 没金额开记一笔面板）、提示条与「撤销」、画面过时（期对不上、卡被删）、错误；unpayFlow(store, card, { toast, onStale })——改回还没还。
// 还有卡包页的焦点：按完「我还了」那列（或大卡）内容整组换掉时，焦点移到新的 main（cards-list.js、cards-page.js）。
// 用真的 store（记忆体资料库）、真的 dialogs.js／nav.js／entry-sheet.js（面板路径的整段测试），提示条换成假的（记下字与按钮）。
// DOM 是最小的假 DOM（照 tests/entry-sheet-prefill.test.js）；计时器用 node:test 的假 setTimeout（卡包页的测试连 Date 一起）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { payFlow, unpayFlow } from '../js/ui/card-pay.js';
import { mountCards } from '../js/ui/cards-page.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { depth, popLayer, onDepthChange } from '../js/ui/nav.js';
import { initAnnouncer } from '../js/ui/announce.js';
import { ValidationError } from '../js/model.js';
import { paymentTxId } from '../js/cards.js';
import { todayMY, cardState } from '../js/card-periods.js';
import { MASK, readHidden } from '../js/ui/home.js';
import { openCardSheet } from '../js/ui/card-sheet.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// 去掉 /* */ 与整行、行尾的 // 注释（网址里的 // 前面是冒号，不算）
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const flush = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 8; i += 1) await flush(); };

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
const NOW = Date.parse('2026-12-18T04:00:00.000Z'); // 马来西亚 12-18 12:00（纽约还是 12-17 晚上）
const TODAY = '2026-12-18';
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// 资料库里的一张卡（同步拉回来的形状＋dirty）：预设每月 20 号到期、11 月已还、从 2026-01-01 开始
const rawCard = (id, o = {}) => ({
  id, kind: 'credit', type: '信用卡', name: 'Maybank', first4: '5412', last4: '3456', due_kind: 'monthly', due_month: null, due_day: 20,
  amount_minor: 125000, record_expense: false, category_id: 'bills', note: '', paid_through: '2026-11', start_on: '2026-01-01',
  sort: 0, updated_at: '2026-12-01T00:00:00.000Z', deleted: false, dirty: 0, ...o,
});
const LOAN = { kind: 'other', type: '车贷', name: 'Public Bank 车贷', first4: '', last4: '', amount_minor: 98000, record_expense: true };
const MAY = rawCard(U(1));                                                   // 还有 2 天（soon）；只标已还
const MAY_OVER = rawCard(U(2), { due_day: 15 });                             // 12 月 15 号到期 → 已过 3 天
const MAY_OVER3 = rawCard(U(7), { due_day: 15, paid_through: '2026-09' });   // 10、11、12 月都没还（只标最近那期）
const PB = rawCard(U(3), LOAN);                                              // 记成支出、有金额（还有 2 天）
const PB_OVER = rawCard(U(8), { ...LOAN, due_day: 1 });                      // 记成支出、有金额、已过 17 天
const FEE = rawCard(U(4), { kind: 'other', type: '学费', name: 'ABC 学校', first4: '', last4: '', amount_minor: null, record_expense: true });
const DONE = rawCard(U(5), { paid_through: '2026-12' });                     // 这期还了 → 没有期可以标
const NODUE = rawCard(U(6), { kind: 'other', type: '保险', name: 'Great Eastern', first4: '', last4: '', due_kind: 'none', due_day: null, paid_through: '' });

async function makeStore(cards = []) {
  const db = createMemoryDb();
  const meta = { ledgerId: L1, owner_user_id: 'u-A' };
  for (const c of cards) meta[`card:${c.id}`] = { ...c, ledgerId: L1 };
  await db.write({ meta });
  let n = 100;
  const store = createStore({ db, now: () => new Date(NOW), uuid: () => U(++n) });
  await store.init();
  // 记下 payCard／unpayCard／revertCardChange 每一次呼叫（参数原样、ret＝回传的 Promise），再照常交给真的
  const calls = [];
  for (const m of ['payCard', 'unpayCard', 'revertCardChange']) {
    const orig = store[m].bind(store);
    store[m] = (...args) => { const ret = orig(...args); calls.push({ m, args, ret }); return ret; };
  }
  return { db, store, calls };
}
const callList = (calls) => calls.map((c) => [c.m, ...c.args]);

// 假提示条：记下字、按钮字、按钮动作
function toastSpy() {
  const shown = [];
  const toast = (text, opts = {}) => {
    shown.push({ text, action: opts.actionLabel ?? null, onAction: opts.onAction ?? null });
    return { close() {} };
  };
  return { toast, shown };
}
const texts = (shown) => shown.map((x) => [x.text, x.action]);

// Promise 有没有结束（成功或失败都算结束）
function track(p) {
  const s = { done: false, error: null };
  p.then(() => { s.done = true; }, (e) => { s.done = true; s.error = e; });
  return s;
}
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

/**
 * 换上假 DOM 跑 fn；结束关掉所有层、把假计时器跑完、还原全域。console.error 换成假的（errors() 拿到每次印的字）。
 * mockDate：Date 也换成假的（卡包页的「今天」用 new Date()）。
 */
async function withDom(t, fn, { mockDate = false } = {}) {
  const keys = ['document', 'Node', 'Element', 'window', 'requestAnimationFrame', 'cancelAnimationFrame', 'CSS'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.Element = FakeNode;
  globalThis.window = { innerHeight: 844 };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.CSS = { escape: (s) => String(s) };
  t.mock.timers.enable(mockDate ? { apis: ['Date', 'setTimeout'], now: NOW } : { apis: ['setTimeout'] });
  const err = t.mock.method(console, 'error', () => {});
  try {
    // 开着的对话框：[标题, 内文]
    const alerts = () => dom.doc.querySelectorAll('.alert').map((a) => [
      dom.textOf(a.querySelector('.alert-title')), a.querySelector('.alert-message') ? dom.textOf(a.querySelector('.alert-message')) : null,
    ]);
    const errors = () => err.mock.calls.map((c) => c.arguments.map(String).join(' '));
    return await fn({ dom, alerts, errors });
  } finally {
    // 关掉还开着的层（测试中途失败时）：改过的记一笔面板 popLayer 会先问「放弃这次修改？」→ 按「放弃修改」再等它关
    for (let i = 0; i < 20 && depth() > 0; i += 1) {
      const discard = dom.doc.querySelectorAll('.action-sheet button').filter((b) => dom.textOf(b) === '放弃修改');
      if (discard.length) fire(discard[discard.length - 1], 'click');
      else popLayer();
      await flush();
    }
    t.mock.timers.tick(5000); // 退场计时器（trackExit）、连按闸跑完，下一条测试的 whenIdle 不被卡住
    t.mock.timers.reset();
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}

// =====================================================================
// payFlow：只标已还（开关关）
// =====================================================================
test('只标已还、还没过期：payCard(id, { period }) 一次、不带 tx；提示条「Maybank 这期还了 ✓」＋「撤销」；资料标到那一期', async (t) => {
  const { store, calls } = await makeStore([MAY]);
  await withDom(t, async ({ alerts }) => {
    const { toast, shown } = toastSpy();
    let stale = 0;
    const s = track(payFlow(store, store.cardById(MAY.id), { today: TODAY, toast, onStale: () => { stale += 1; } }));
    await settle();
    assert.deepEqual(callList(calls), [['payCard', MAY.id, { period: '2026-12' }]]);
    assert.deepEqual(texts(shown), [['Maybank 这期还了 ✓', '撤销']]);
    assert.equal(store.cardById(MAY.id).paid_through, '2026-12');
    assert.equal(store.transactions().length, 0);
    assert.equal(stale, 0);
    assert.deepEqual(alerts(), []);
    assert.deepEqual([s.done, s.error], [true, null]);
  });
});

test('只标已还、过期才按：提示条写刚还那期的到期日「Maybank 12 月 15 号那期还了 ✓」（不是今天）；过期好几期也写最近那期', async (t) => {
  for (const card of [MAY_OVER, MAY_OVER3]) {
    const { store } = await makeStore([card]);
    await withDom(t, async () => {
      const { toast, shown } = toastSpy();
      await payFlow(store, store.cardById(card.id), { today: TODAY, toast });
      assert.deepEqual(texts(shown), [['Maybank 12 月 15 号那期还了 ✓', '撤销']], card.paid_through);
      assert.equal(store.cardById(card.id).paid_through, '2026-12');
    });
  }
});

test('一键路径的 Promise 在写入完成、提示条出来之后才结束（连按闸从那时才算）', async (t) => {
  const { store } = await makeStore([MAY]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    const gate = deferred();
    const orig = store.payCard;
    store.payCard = (...a) => gate.promise.then(() => orig(...a));
    const s = track(payFlow(store, store.cardById(MAY.id), { today: TODAY, toast }));
    await settle();
    assert.equal(s.done, false, '还没写完：没结束');
    assert.equal(shown.length, 0);
    gate.resolve();
    await settle();
    assert.equal(s.done, true);
    assert.equal(shown.length, 1);
  });
});

// =====================================================================
// payFlow：记成支出、有金额（一键）
// =====================================================================
test('记成支出、有金额：payCard(id, { period, tx: { amountMinor, categoryId, note: payNote } })（不传日期）；账目日期＝马来西亚今天；提示条「记好了：账单 RM 980.00（Public Bank 车贷）」', async (t) => {
  const { store, calls } = await makeStore([PB]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    const s = track(payFlow(store, store.cardById(PB.id), { today: TODAY, toast }));
    await settle();
    assert.deepEqual(callList(calls), [['payCard', PB.id, {
      period: '2026-12', tx: { amountMinor: 98000, categoryId: 'bills', note: 'Public Bank 车贷还款' },
    }]]);
    const txs = store.transactions();
    assert.equal(txs.length, 1);
    assert.deepEqual(
      [txs[0].id, txs[0].kind, txs[0].amount_minor, txs[0].category_id, txs[0].occurred_on, txs[0].note],
      [paymentTxId(PB.id, '2026-12'), 'expense', 98000, 'bills', '2026-12-18', 'Public Bank 车贷还款'],
    );
    assert.deepEqual(texts(shown), [['记好了：账单 RM 980.00（Public Bank 车贷）', '撤销']]);
    assert.equal(s.done, true);
  });
});

test('记成支出、有金额、卡的分类已删：store 退回「其他」，提示条用回传那笔的分类「记好了：其他 RM 980.00（…）」', async (t) => {
  const { store } = await makeStore([PB]);
  await store.deleteCategory('bills');
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    await payFlow(store, store.cardById(PB.id), { today: TODAY, toast });
    assert.equal(store.transactions()[0].category_id, 'other', '前提：store 退回其他');
    assert.deepEqual(texts(shown), [['记好了：其他 RM 980.00（Public Bank 车贷）', '撤销']]);
  });
});

test('记成支出、有金额、过期才按：照旧「记好了：…」（不改成「那期还了」）', async (t) => {
  const { store } = await makeStore([PB_OVER]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    await payFlow(store, store.cardById(PB_OVER.id), { today: TODAY, toast });
    assert.deepEqual(texts(shown), [['记好了：账单 RM 980.00（Public Bank 车贷）', '撤销']]);
  });
});

test('没有期可以标（这期还了、没设到期日）：什么都不做、Promise 马上结束', async (t) => {
  const { store, calls } = await makeStore([DONE, NODUE]);
  await withDom(t, async ({ alerts }) => {
    const { toast, shown } = toastSpy();
    const opened = [];
    for (const card of [DONE, NODUE]) {
      const s = track(payFlow(store, store.cardById(card.id), { today: TODAY, toast, openEntry: (...a) => opened.push(a) }));
      await flush();
      assert.equal(s.done, true, card.name);
    }
    assert.deepEqual([calls.length, shown.length, opened.length, alerts().length], [0, 0, 0, 0]);
  });
});

// =====================================================================
// payFlow：一键路径的错误
// =====================================================================
test('一键：画面过时（别台已经标了，期对不上）→ onStale 一次、不弹窗、不出提示条；Promise 结束', async (t) => {
  const { store, calls } = await makeStore([MAY]);
  const copy = store.cardById(MAY.id);               // 画面上那张（11 月已还）
  await store.payCard(MAY.id, { period: '2026-12' }); // 别台先按了（同步拉回来）
  calls.length = 0;
  await withDom(t, async ({ alerts }) => {
    const { toast, shown } = toastSpy();
    let stale = 0;
    const s = track(payFlow(store, copy, { today: TODAY, toast, onStale: () => { stale += 1; } }));
    await settle();
    assert.equal(calls.length, 1, '前提：真的去写了');
    assert.deepEqual([stale, shown.length, alerts().length, s.done], [1, 0, 0, true]);
  });
});

test('一键：卡已经被同步删掉（store 丢一般错）→ 跟画面过时一样：onStale 一次、不弹窗、不出提示条', async (t) => {
  const { store } = await makeStore([PB]);
  const copy = store.cardById(PB.id);
  await store.deleteCard(PB.id);
  await withDom(t, async ({ alerts }) => {
    const { toast, shown } = toastSpy();
    let stale = 0;
    const s = track(payFlow(store, copy, { today: TODAY, toast, onStale: () => { stale += 1; } }));
    await settle();
    assert.deepEqual([stale, shown.length, alerts().length, s.done], [1, 0, 0, true]);
  });
});

test('一键：判断「卡被删」看 store.cardById、不看错误讯息——卡还在却丢「找不到这张卡」→ 照「储存失败」；卡已删、错误是别的字 → 照样当过时', async (t) => {
  {
    const { store } = await makeStore([MAY]);
    await withDom(t, async ({ alerts }) => {
      store.payCard = () => Promise.reject(new Error('找不到这张卡'));
      let stale = 0;
      const s = track(payFlow(store, store.cardById(MAY.id), { today: TODAY, toast: toastSpy().toast, onStale: () => { stale += 1; } }));
      await settle();
      assert.deepEqual([stale, s.done], [0, true]);
      assert.deepEqual(alerts(), [['储存失败', '请稍后再试一次。']]);
    });
  }
  {
    const { store } = await makeStore([MAY]);
    const copy = store.cardById(MAY.id);
    await withDom(t, async ({ alerts }) => {
      store.payCard = async () => { await store.deleteCard(MAY.id); throw new Error('别的字'); };
      let stale = 0;
      const s = track(payFlow(store, copy, { today: TODAY, toast: toastSpy().toast, onStale: () => { stale += 1; } }));
      await settle();
      assert.deepEqual([stale, alerts().length, s.done], [1, 0, true]);
    });
  }
});

test('一键：其他错误（Promise 失败）→「储存失败／请稍后再试一次。」、不叫 onStale、不出提示条；console 只记错误种类（不记名称、卡号、金额、讯息）', async (t) => {
  const { store } = await makeStore([PB]);
  await withDom(t, async ({ alerts, errors }) => {
    store.payCard = () => Promise.reject(new TypeError('db 坏了 Public Bank 5412 RM 980.00'));
    const { toast, shown } = toastSpy();
    let stale = 0;
    const s = track(payFlow(store, store.cardById(PB.id), { today: TODAY, toast, onStale: () => { stale += 1; } }));
    await settle();
    assert.deepEqual(alerts(), [['储存失败', '请稍后再试一次。']]);
    assert.deepEqual([stale, shown.length, s.done], [0, 0, true]);
    const logged = errors().join('\n');
    assert.match(logged, /TypeError/);
    assert.doesNotMatch(logged, /db 坏了|Public Bank|5412|980/);
  });
});

test('一键：payCard 同步丢错 →「储存失败」，Promise 照样结束（不会让连按闸一直锁着）', async (t) => {
  const { store } = await makeStore([MAY]);
  await withDom(t, async ({ alerts }) => {
    store.payCard = () => { throw new TypeError('sync'); };
    const s = track(payFlow(store, store.cardById(MAY.id), { today: TODAY, toast: toastSpy().toast }));
    await settle();
    assert.equal(s.done, true);
    assert.deepEqual(alerts(), [['储存失败', '请稍后再试一次。']]);
  });
});

test('一键：画面过时、onStale 自己丢错 → Promise 照样结束、不弹窗', async (t) => {
  const { store } = await makeStore([MAY]);
  const copy = store.cardById(MAY.id);
  await store.payCard(MAY.id, { period: '2026-12' });
  await withDom(t, async ({ alerts }) => {
    let stale = 0;
    const s = track(payFlow(store, copy, { today: TODAY, toast: toastSpy().toast, onStale: () => { stale += 1; throw new Error('rerender'); } }));
    await settle();
    assert.equal(stale, 1, '前提：真的叫了 onStale');
    assert.equal(s.done, true);
    assert.deepEqual(alerts(), []);
  });
});

// =====================================================================
// 撤销
// =====================================================================
test('撤销（只标已还）：按提示条的「撤销」→ revertCardChange(那次回的 token) → 出「撤销了」（没有按钮）；卡片退回原本那期', async (t) => {
  const { store, calls } = await makeStore([MAY]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    await payFlow(store, store.cardById(MAY.id), { today: TODAY, toast });
    const ret = await calls.find((c) => c.m === 'payCard').ret;
    await shown[0].onAction();
    await settle();
    const rev = calls.filter((c) => c.m === 'revertCardChange');
    assert.equal(rev.length, 1);
    assert.equal(rev[0].args[0], ret.token, '交回的就是那次 payCard 回的 token');
    assert.deepEqual(texts(shown), [['Maybank 这期还了 ✓', '撤销'], ['撤销了', null]]);
    assert.equal(store.cardById(MAY.id).paid_through, '2026-11');
  });
});

test('撤销（记成支出）：卡片与那笔账目一起还原', async (t) => {
  const { store } = await makeStore([PB]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    await payFlow(store, store.cardById(PB.id), { today: TODAY, toast });
    assert.equal(store.transactions().length, 1);
    await shown[0].onAction();
    await settle();
    assert.equal(store.transactions().length, 0);
    assert.equal(store.cardById(PB.id).paid_through, '2026-11');
    assert.equal(shown[1].text, '撤销了');
  });
});

test('撤销失败 →「撤销失败／请稍后再试一次。」对话框（不用首页那句），不出「撤销了」', async (t) => {
  const { store } = await makeStore([MAY]);
  await withDom(t, async ({ alerts, errors }) => {
    const { toast, shown } = toastSpy();
    await payFlow(store, store.cardById(MAY.id), { today: TODAY, toast });
    store.revertCardChange = () => Promise.reject(new Error('Maybank 坏了'));
    await shown[0].onAction();
    await settle();
    assert.deepEqual(alerts(), [['撤销失败', '请稍后再试一次。']]);
    assert.deepEqual(shown.map((x) => x.text), ['Maybank 这期还了 ✓']);
    assert.doesNotMatch(errors().join('\n'), /Maybank 坏了/);
  });
});

// 修正轮 1（审核 Important 1）：真的提示条（toast.js）——按下去提示条开始收起，收起动画期间按钮还点得到
test('撤销连按两下（真的提示条）：revertCardChange 只叫 1 次、不弹「撤销失败」、「撤销了」只出 1 次', async (t) => {
  const { store, calls } = await makeStore([MAY]);
  await withDom(t, async ({ dom, alerts, errors }) => {
    await payFlow(store, store.cardById(MAY.id), { today: TODAY }); // 不给 toast → 用真的 showToast
    const btns = dom.doc.querySelectorAll('.toast-action');
    assert.equal(btns.length, 1, '前提：真的提示条出来了、有「撤销」');
    fire(btns[0], 'click');
    fire(btns[0], 'click');
    await settle();
    assert.equal(btns[0].isConnected, true, '前提：第二下时提示条还在画面上（收起动画还没跑完）');
    assert.equal(calls.filter((c) => c.m === 'revertCardChange').length, 1);
    assert.deepEqual(alerts(), []);
    const undone = dom.doc.querySelectorAll('.toast-message').filter((m) => dom.textOf(m) === '撤销了');
    assert.equal(undone.length, 1);
    assert.equal(store.cardById(MAY.id).paid_through, '2026-11');
    assert.deepEqual(errors(), []);
  });
});

// 修正轮 2：toast.js 呼叫 onAction 不 await——撤销之后出「撤销了」、或失败时开对话框丢错，都会变成没人处理的 rejection
test('撤销：之后出「撤销了」丢错、或失败时开对话框丢错 → onAction 不 reject、console 只记错误种类（不记内容）', async (t) => {
  {
    const { store } = await makeStore([MAY]);
    await withDom(t, async ({ errors }) => {
      const { toast: spy, shown } = toastSpy();
      const toast = (text, opts) => {
        if (shown.length >= 1) throw new TypeError('Maybank 5412 3456 撤销了');
        return spy(text, opts);
      };
      await payFlow(store, store.cardById(MAY.id), { today: TODAY, toast });
      const s = track(shown[0].onAction());
      await settle();
      assert.equal(store.cardById(MAY.id).paid_through, '2026-11', '前提：撤销做完了');
      assert.deepEqual([s.done, s.error], [true, null]);
      assert.equal(errors().length, 1);
      assert.match(errors()[0], /^\[cards\] [^：]*：TypeError$/);
    });
  }
  {
    const { store } = await makeStore([MAY]);
    await withDom(t, async ({ dom, errors }) => {
      const { toast, shown } = toastSpy();
      await payFlow(store, store.cardById(MAY.id), { today: TODAY, toast });
      store.revertCardChange = () => Promise.reject(new Error('Maybank 5412 3456'));
      dom.doc.createElement = () => { throw new TypeError('Maybank 5412 3456 对话框'); }; // 开对话框时丢错
      const s = track(shown[0].onAction());
      await settle();
      assert.deepEqual([s.done, s.error], [true, null]);
      assert.ok(errors().length >= 1, '前提：有记错误');
      for (const e of errors()) assert.match(e, /^\[cards\] [^：]*：(Error|TypeError)$/);
    });
  }
});

// Task 17c-1 第 6 题（用户 2026-12-10「撤销后按钮马上回来」）：payFlow 多选项 onUndone()——按「撤销」而且撤销成功才呼叫（卡包页给）
test('第 6 题：撤销成功 → onUndone() 呼叫一次（只标已还、一键记两条路），呼叫时资料已经退回；没按撤销不呼叫', async (t) => {
  for (const card of [MAY_OVER, PB]) {
    const { store } = await makeStore([card]);
    await withDom(t, async () => {
      const { toast, shown } = toastSpy();
      const seen = [];
      await payFlow(store, store.cardById(card.id), { today: TODAY, toast, onUndone: () => seen.push(store.cardById(card.id).paid_through) });
      await settle();
      assert.deepEqual(seen, [], `${card.name}：还没按撤销`);
      await shown[0].onAction();
      await settle();
      assert.deepEqual(seen, ['2026-11'], `${card.name}：撤销成功、呼叫一次，那时已经退回`);
      assert.equal(shown[1].text, '撤销了');
    });
  }
});

test('第 6 题：面板路径存好 → 撤销成功 → onUndone() 呼叫一次', async (t) => {
  const { store } = await makeStore([FEE]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    const { opened, openEntry } = entrySpy();
    let undone = 0;
    payFlow(store, store.cardById(FEE.id), { today: TODAY, toast, openEntry, onUndone: () => { undone += 1; } });
    const { o } = opened[0];
    const input = INPUT({ id: o.id });
    await o.saveTx(input);
    o.onClosed();
    o.onSaved(input);
    await settle();
    assert.equal(undone, 0);
    await shown[0].onAction();
    await settle();
    assert.equal(undone, 1);
    assert.equal(store.cardById(FEE.id).paid_through, '2026-11');
  });
});

test('第 6 题：撤销失败（出「撤销失败」对话框）→ 不呼叫 onUndone', async (t) => {
  for (const card of [MAY_OVER, PB]) {
    const { store } = await makeStore([card]);
    await withDom(t, async ({ alerts }) => {
      const { toast, shown } = toastSpy();
      let undone = 0;
      await payFlow(store, store.cardById(card.id), { today: TODAY, toast, onUndone: () => { undone += 1; } });
      store.revertCardChange = () => Promise.reject(new Error('Maybank 坏了'));
      await shown[0].onAction();
      await settle();
      assert.deepEqual(alerts(), [['撤销失败', '请稍后再试一次。']]);
      assert.equal(undone, 0, card.name);
    });
  }
});

test('第 6 题：onUndone 丢错 →「撤销了」照出、onAction 不 reject；console 只记一次错误种类（不记内容）', async (t) => {
  const { store } = await makeStore([MAY_OVER]);
  await withDom(t, async ({ errors }) => {
    const { toast, shown } = toastSpy();
    await payFlow(store, store.cardById(MAY_OVER.id), { today: TODAY, toast, onUndone: () => { throw new TypeError('Maybank 5412 3456'); } });
    const s = track(shown[0].onAction());
    await settle();
    assert.deepEqual([s.done, s.error], [true, null]);
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-11', '前提：撤销做完了');
    assert.deepEqual(shown.map((x) => x.text), ['Maybank 12 月 15 号那期还了 ✓', '撤销了']);
    assert.equal(errors().length, 1);
    assert.match(errors()[0], /^\[cards\] [^：]*：TypeError$/);
  });
});

// =====================================================================
// payFlow：记成支出、没金额 → 记一笔面板
// =====================================================================
// 假的 openEntry：记下参数，测试自己呼叫 saveTx／onSaved／onClosed
function entrySpy() {
  const opened = [];
  const openEntry = (s, o) => { opened.push({ s, o }); return { close() {} }; };
  return { opened, openEntry };
}
const INPUT = (o) => ({ kind: 'expense', amountMinor: 4500, categoryId: 'food', occurredOn: '2026-12-17', note: 'ABC 学校还款（12 月）', ...o });

test('没金额：在点击里同步打开记一笔（payFlow 回来之前）；prefill＝支出、卡的分类、今天、payNote；id＝paymentTxId；onAddCategory 照传；还没写、Promise 等面板关掉', async (t) => {
  const { store, calls } = await makeStore([FEE]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    const { opened, openEntry } = entrySpy();
    const ADD = () => {};
    let stale = 0;
    const s = track(payFlow(store, store.cardById(FEE.id), { today: TODAY, toast, openEntry, onStale: () => { stale += 1; }, onAddCategory: ADD }));
    assert.equal(opened.length, 1, '同步打开');
    const { s: st, o } = opened[0];
    assert.equal(st, store);
    assert.deepEqual(o.prefill, { kind: 'expense', categoryId: 'bills', date: TODAY, note: 'ABC 学校还款' });
    assert.equal(o.id, paymentTxId(FEE.id, '2026-12'));
    assert.equal(o.onAddCategory, ADD);
    for (const k of ['saveTx', 'onSaved', 'onClosed']) assert.equal(typeof o[k], 'function', k);
    await settle();
    assert.equal(calls.length, 0, '还没存');
    assert.equal(s.done, false, '面板开着：Promise 没结束');
    o.onClosed(); // 按取消
    await settle();
    assert.deepEqual([s.done, calls.length, shown.length, stale], [true, 0, 0, 0], '取消：什么都不变、Promise 结束');
    assert.equal(store.cardById(FEE.id).paid_through, '2026-11');
  });
});

test('没金额、卡的分类不存在／已删除／是收入分类 → prefill 的分类用「其他」', async (t) => {
  for (const [label, cat, before] of [['不存在', 'gone-cat', null], ['已删除', 'bills', (s) => s.deleteCategory('bills')], ['收入分类', 'salary', null]]) {
    const card = { ...FEE, category_id: cat };
    const { store } = await makeStore([card]);
    if (before) await before(store);
    await withDom(t, async () => {
      const { opened, openEntry } = entrySpy();
      payFlow(store, store.cardById(card.id), { today: TODAY, toast: toastSpy().toast, openEntry });
      assert.equal(opened[0].o.prefill.categoryId, 'other', label);
      opened[0].o.onClosed();
    });
  }
});

test('面板存好：saveTx(input) → payCard(id, { period, tx: input, strictCategory: true })；onSaved → 提示条用回传那笔（面板改的分类、金额、日期照用）；撤销两边还原；面板关掉 Promise 才结束', async (t) => {
  const { store, calls } = await makeStore([FEE]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    const { opened, openEntry } = entrySpy();
    const s = track(payFlow(store, store.cardById(FEE.id), { today: TODAY, toast, openEntry }));
    const { o } = opened[0];
    const input = INPUT({ id: o.id });
    const ret = await o.saveTx(input);
    assert.deepEqual(callList(calls), [['payCard', FEE.id, { period: '2026-12', tx: input, strictCategory: true }]]);
    const tx = store.transactions()[0];
    assert.deepEqual([tx.id, tx.category_id, tx.amount_minor, tx.occurred_on], [paymentTxId(FEE.id, '2026-12'), 'food', 4500, '2026-12-17']);
    assert.equal(ret.tx.id, tx.id, 'saveTx 回 payCard 的结果');
    await settle();
    assert.equal(s.done, false, '面板还没关');
    o.onClosed();
    o.onSaved(input);
    await settle();
    assert.equal(s.done, true);
    assert.deepEqual(texts(shown), [['记好了：餐饮 RM 45.00（ABC 学校 学费）', '撤销']]);
    await shown[0].onAction();
    await settle();
    assert.equal(calls.filter((c) => c.m === 'revertCardChange')[0].args[0], (await calls[0].ret).token);
    assert.equal(store.transactions().length, 0);
    assert.equal(store.cardById(FEE.id).paid_through, '2026-11');
    assert.equal(shown[1].text, '撤销了');
  });
});

test('面板：画面过时（别台已经标了）→ saveTx 丢 name 是 SaveAborted 的错、onStale 一次、不出提示条；卡被删也一样', async (t) => {
  for (const [label, before] of [
    ['别台已经标了', (s) => s.payCard(FEE.id, { period: '2026-12' })],
    ['卡被删', (s) => s.deleteCard(FEE.id)],
  ]) {
    const { store } = await makeStore([FEE]);
    await withDom(t, async ({ alerts }) => {
      const { toast, shown } = toastSpy();
      const { opened, openEntry } = entrySpy();
      let stale = 0;
      const s = track(payFlow(store, store.cardById(FEE.id), { today: TODAY, toast, openEntry, onStale: () => { stale += 1; } }));
      await before(store); // 面板开着时
      const { o } = opened[0];
      await assert.rejects(o.saveTx(INPUT({ id: o.id })), (e) => e.name === 'SaveAborted', label);
      assert.deepEqual([stale, shown.length, alerts().length], [1, 0, 0], label);
      o.onClosed();
      await settle();
      assert.equal(s.done, true, label);
    });
  }
});

test('面板：画面过时、onStale 自己丢错 → saveTx 照样丢 SaveAborted（面板照样自己关、不弹「储存失败」）', async (t) => {
  const { store } = await makeStore([FEE]);
  await withDom(t, async () => {
    const { opened, openEntry } = entrySpy();
    let stale = 0;
    payFlow(store, store.cardById(FEE.id), {
      today: TODAY, toast: toastSpy().toast, openEntry, onStale: () => { stale += 1; throw new Error('rerender'); },
    });
    await store.deleteCard(FEE.id);
    const { o } = opened[0];
    await assert.rejects(o.saveTx(INPUT({ id: o.id })), (e) => e.name === 'SaveAborted');
    assert.equal(stale, 1);
    o.onClosed();
  });
});

// 修正轮 1（审核 Minor 2）改了这条：栏位错误照原样丢；其他错误改丢不带讯息的一般 Error（entry-sheet 的 console.error(e) 才不会印出内容）
test('面板：其他错误丢回面板（面板照旧显示）、不叫 onStale——分类不对（ValidationError category）原样丢；卡还在却丢「找不到这张卡」→ 换成不带讯息的一般 Error', async (t) => {
  for (const err of [new ValidationError('category'), new Error('找不到这张卡')]) {
    const { store } = await makeStore([FEE]);
    await withDom(t, async () => {
      const { opened, openEntry } = entrySpy();
      let stale = 0;
      payFlow(store, store.cardById(FEE.id), { today: TODAY, toast: toastSpy().toast, openEntry, onStale: () => { stale += 1; } });
      store.payCard = () => Promise.reject(err);
      const { o } = opened[0];
      if (err instanceof ValidationError) await assert.rejects(o.saveTx(INPUT({ id: o.id })), (e) => e === err);
      else {
        await assert.rejects(o.saveTx(INPUT({ id: o.id })),
          (e) => e !== err && !(e instanceof ValidationError) && e.name === 'Error' && e.message === '');
      }
      assert.equal(stale, 0, err.message);
      o.onClosed();
    });
  }
});

test('面板：一般错误的讯息里有名称、卡号 → console 只记一次错误种类，丢回面板的错不带讯息', async (t) => {
  const { store } = await makeStore([FEE]);
  await withDom(t, async ({ errors }) => {
    const { opened, openEntry } = entrySpy();
    payFlow(store, store.cardById(FEE.id), { today: TODAY, toast: toastSpy().toast, openEntry });
    store.payCard = () => Promise.reject(new TypeError('ABC 学校 5412 3456 RM 45.00'));
    const { o } = opened[0];
    let thrown = null;
    try { await o.saveTx(INPUT({ id: o.id })); } catch (e) { thrown = e; }
    assert.ok(thrown, '要丢回面板');
    assert.deepEqual([thrown.name, thrown.message], ['Error', '']);
    assert.equal(errors().length, 1);
    assert.match(errors()[0], /^\[cards\] [^：]*：TypeError$/);
    o.onClosed();
  });
});

test('整段（真的面板）：payCard 丢一般错（讯息有名称、卡号）→ 弹「储存失败／请稍后再试一次。」、面板照旧开着、console 里没有名称与卡号', async (t) => {
  const { store } = await makeStore([FEE]);
  await withDom(t, async ({ dom, alerts, errors }) => {
    const s = track(payFlow(store, store.cardById(FEE.id), { today: TODAY, toast: toastSpy().toast }));
    store.payCard = () => Promise.reject(new Error('ABC 学校 5412 3456 RM 45.00'));
    const sheet = dom.doc.querySelector('.modal-sheet');
    const amount = sheet.querySelector('.entry-amount-input');
    amount.value = '45';
    fire(amount, 'input');
    fire(sheet.querySelector('.modal-sheet-right'), 'click');
    await settle();
    assert.deepEqual(alerts(), [['储存失败', '请稍后再试一次。']]);
    assert.ok(errors().length >= 1, '前提：有记错误');
    assert.doesNotMatch(errors().join('\n'), /ABC|5412|3456|45\.00/);
    assert.equal(s.done, false, '面板还开着');
  });
});

test('openEntry 同步丢错 → Promise 照样结束（不会让连按闸一直锁着）', async (t) => {
  const { store } = await makeStore([FEE]);
  await withDom(t, async () => {
    let opened = 0;
    const s = track(payFlow(store, store.cardById(FEE.id), {
      today: TODAY, toast: toastSpy().toast, openEntry: () => { opened += 1; throw new TypeError('sheet'); },
    }));
    await settle();
    assert.equal(opened, 1, '前提：真的去开了');
    assert.equal(s.done, true);
  });
});

// ---- 面板路径整段（真的记一笔面板） ----
test('整段（真的面板）：没金额 → 记一笔照 prefill 打开（备注、日期、分类）；打金额按储存 → 标已还＋记一笔、面板关、提示条、Promise 结束', async (t) => {
  const { store } = await makeStore([FEE]);
  await withDom(t, async ({ dom }) => {
    const { toast, shown } = toastSpy();
    const s = track(payFlow(store, store.cardById(FEE.id), { today: TODAY, toast }));
    const sheet = dom.doc.querySelector('.modal-sheet');
    assert.ok(sheet, '面板打开了');
    assert.equal(sheet.querySelector('.entry-note').value, 'ABC 学校还款');
    assert.equal(sheet.querySelector('input[type="date"]').value, TODAY);
    assert.equal(sheet.querySelector('.cat-tile[aria-pressed="true"]').getAttribute('data-cat'), 'bills');
    const amount = sheet.querySelector('.entry-amount-input');
    amount.value = '45';
    fire(amount, 'input');
    fire(sheet.querySelector('.modal-sheet-right'), 'click');
    await settle();
    assert.equal(store.cardById(FEE.id).paid_through, '2026-12');
    assert.equal(store.transactions()[0].id, paymentTxId(FEE.id, '2026-12'));
    assert.equal(depth(), 0, '面板关了');
    assert.deepEqual(texts(shown), [['记好了：账单 RM 45.00（ABC 学校 学费）', '撤销']]);
    assert.equal(s.done, true);
  });
});

test('整段（真的面板）：面板被系统关掉（Esc／返回键，没改东西）→ 不写、Promise 结束', async (t) => {
  const { store, calls } = await makeStore([FEE]);
  await withDom(t, async () => {
    const s = track(payFlow(store, store.cardById(FEE.id), { today: TODAY, toast: toastSpy().toast }));
    assert.equal(depth(), 1);
    popLayer();
    await settle();
    assert.deepEqual([depth(), calls.length, s.done], [0, 0, true]);
  });
});

test('整段（真的面板）：开着时别台已经标了 → 按储存：面板自己关、不弹窗、onStale 一次、Promise 结束', async (t) => {
  const { store } = await makeStore([FEE]);
  await withDom(t, async ({ dom, alerts }) => {
    const { toast, shown } = toastSpy();
    let stale = 0;
    const s = track(payFlow(store, store.cardById(FEE.id), { today: TODAY, toast, onStale: () => { stale += 1; } }));
    await store.payCard(FEE.id, { period: '2026-12' });
    const sheet = dom.doc.querySelector('.modal-sheet');
    const amount = sheet.querySelector('.entry-amount-input');
    amount.value = '45';
    fire(amount, 'input');
    fire(sheet.querySelector('.modal-sheet-right'), 'click');
    await settle();
    assert.deepEqual([depth(), alerts().length, stale, shown.length, s.done], [0, 0, 1, 0, true]);
    assert.equal(store.transactions().length, 0);
  });
});

// 修正轮 1（审核 Minor 4）：onSaved 在 entry-sheet 的 save() 里、没人 catch——丢错会变成没人处理的 rejection
test('整段（真的面板）：存好后出提示条时丢错 → 面板照常关、Promise 照样结束、console 只记一次错误种类（不记内容）', async (t) => {
  const { store } = await makeStore([FEE]);
  await withDom(t, async ({ dom, errors }) => {
    const toast = () => { throw new TypeError('ABC 学校 RM 45.00'); };
    const s = track(payFlow(store, store.cardById(FEE.id), { today: TODAY, toast }));
    const sheet = dom.doc.querySelector('.modal-sheet');
    const amount = sheet.querySelector('.entry-amount-input');
    amount.value = '45';
    fire(amount, 'input');
    fire(sheet.querySelector('.modal-sheet-right'), 'click');
    await settle();
    assert.equal(store.cardById(FEE.id).paid_through, '2026-12', '前提：存好了');
    assert.equal(depth(), 0, '面板关了');
    assert.deepEqual([s.done, s.error], [true, null]);
    assert.equal(errors().length, 1);
    assert.match(errors()[0], /^\[cards\] [^：]*：TypeError$/);
  });
});

// =====================================================================
// unpayFlow：改回还没还
// =====================================================================
test('改回还没还、有删账目：unpayCard(id) 一次 → 提示条「改回还没还，也删掉了 账单 RM 1,250.00」＋「撤销」；撤销 → 两边还原、「撤销了」', async (t) => {
  const { store, calls } = await makeStore([{ ...PB, amount_minor: 125000 }]);
  await store.payCard(PB.id, { period: '2026-12', tx: { amountMinor: 125000, categoryId: 'bills', note: 'x' } });
  calls.length = 0;
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    const s = track(unpayFlow(store, store.cardById(PB.id), { toast }));
    await settle();
    assert.deepEqual(callList(calls), [['unpayCard', PB.id]]);
    assert.deepEqual(texts(shown), [['改回还没还，也删掉了 账单 RM 1,250.00', '撤销']]);
    assert.equal(store.cardById(PB.id).paid_through, '2026-11');
    assert.equal(store.transactions().length, 0);
    assert.equal(s.done, true);
    const ret = await calls[0].ret;
    await shown[0].onAction();
    await settle();
    assert.equal(calls.filter((c) => c.m === 'revertCardChange')[0].args[0], ret.token);
    assert.equal(store.cardById(PB.id).paid_through, '2026-12');
    assert.equal(store.transactions().length, 1);
    assert.equal(shown[1].text, '撤销了');
  });
});

test('改回还没还、没有账目：「Maybank 改回还没还」＋「撤销」', async (t) => {
  const { store } = await makeStore([MAY]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    await unpayFlow(store, store.cardById(MAY.id), { toast });
    assert.deepEqual(texts(shown), [['Maybank 改回还没还', '撤销']]);
    assert.equal(store.cardById(MAY.id).paid_through, '2026-10');
  });
});

test('改回还没还不信面板传来的复制品：复制品的 paid_through 是空、store 里有 → 照样改（用 store 的）', async (t) => {
  const { store, calls } = await makeStore([MAY]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    let stale = 0;
    await unpayFlow(store, { ...store.cardById(MAY.id), paid_through: '' }, { toast, onStale: () => { stale += 1; } });
    assert.deepEqual(callList(calls), [['unpayCard', MAY.id]]);
    assert.equal(stale, 0);
    assert.equal(shown[0].text, 'Maybank 改回还没还');
  });
});

test('改回还没还、画面过时：store 里已经是空（别台改回了）、没设到期日、卡已删除 → onStale 一次、不呼叫 unpayCard、不弹窗；Promise 结束', async (t) => {
  for (const [label, card, before] of [
    ['已经是空', { ...MAY, paid_through: '' }, null],
    ['没设到期日', { ...NODUE, paid_through: '2026-12' }, null],
    ['已删除', MAY, (s) => s.deleteCard(MAY.id)],
  ]) {
    const { store, calls } = await makeStore([card]);
    const copy = { ...store.cardById(card.id), paid_through: '2026-12' }; // 面板打开当下的复制品
    if (before) await before(store);
    await withDom(t, async ({ alerts }) => {
      const { toast, shown } = toastSpy();
      let stale = 0;
      const s = track(unpayFlow(store, copy, { toast, onStale: () => { stale += 1; } }));
      await settle();
      assert.deepEqual([stale, calls.length, shown.length, alerts().length, s.done], [1, 0, 0, 0, true], label);
    });
  }
});

test('改回还没还：unpayCard 丢 ValidationError(period)、或丢一般错且卡在这之间被删 → onStale；卡还在却丢「找不到这张卡」→「储存失败」', async (t) => {
  const cases = [
    ['period', (s) => () => Promise.reject(new ValidationError('period')), 1, []],
    ['中间被删', (s) => async () => { await s.deleteCard(MAY.id); throw new Error('别的字'); }, 1, []],
    ['卡还在', () => () => Promise.reject(new Error('找不到这张卡')), 0, [['储存失败', '请稍后再试一次。']]],
  ];
  for (const [label, make, staleWant, alertWant] of cases) {
    const { store } = await makeStore([MAY]);
    await withDom(t, async ({ alerts }) => {
      store.unpayCard = make(store);
      const { toast, shown } = toastSpy();
      let stale = 0;
      const s = track(unpayFlow(store, store.cardById(MAY.id), { toast, onStale: () => { stale += 1; } }));
      await settle();
      assert.deepEqual([stale, shown.length, s.done], [staleWant, 0, true], label);
      assert.deepEqual(alerts(), alertWant, label);
    });
  }
});

test('改回还没还：unpayCard 同步丢错 → Promise 照样结束；撤销失败 →「撤销失败／请稍后再试一次。」', async (t) => {
  {
    const { store } = await makeStore([MAY]);
    await withDom(t, async () => {
      store.unpayCard = () => { throw new TypeError('sync'); };
      const s = track(unpayFlow(store, store.cardById(MAY.id), { toast: toastSpy().toast }));
      await settle();
      assert.equal(s.done, true);
    });
  }
  {
    const { store } = await makeStore([MAY]);
    await withDom(t, async ({ alerts }) => {
      const { toast, shown } = toastSpy();
      await unpayFlow(store, store.cardById(MAY.id), { toast });
      store.revertCardChange = () => Promise.reject(new Error('x'));
      await shown[0].onAction();
      await settle();
      assert.deepEqual(alerts(), [['撤销失败', '请稍后再试一次。']]);
      assert.equal(shown.length, 1);
    });
  }
});

// 修正轮 1（审核 Minor 4）：card-sheet.js 呼叫 onUnpay(card) 不 await、不 catch——unpayFlow 丢错会变成没人处理的 rejection
test('改回还没还：出提示条时丢错 → Promise 不 reject、console 只记一次错误种类（不记名称、卡号、金额）', async (t) => {
  const { store } = await makeStore([MAY]);
  await withDom(t, async ({ errors }) => {
    const toast = () => { throw new TypeError('Maybank 5412 3456 RM 1,250.00'); };
    const s = track(unpayFlow(store, store.cardById(MAY.id), { toast }));
    await settle();
    assert.equal(store.cardById(MAY.id).paid_through, '2026-10', '前提：改回了');
    assert.deepEqual([s.done, s.error], [true, null]);
    assert.equal(errors().length, 1);
    assert.match(errors()[0], /^\[cards\] [^：]*：TypeError$/);
  });
});

// =====================================================================
// Task 17c-1 第 5 题（用户 2026-12-10）：眼睛藏金额时，卡包提示条里的金额也遮成「RM ••••」；看的是出提示条当下的眼睛。
// payFlow／unpayFlow 多一个选项 amountsHidden()（app.js 给卡包页记着的眼睛 cards.amountsHidden，补做）；不给＝不遮（照旧）
// =====================================================================
const HIDDEN_RM = `RM ${MASK}`;
const PB_BIG = { ...PB, amount_minor: 125000 };
// 改回还没还要有账目可删：先用「我还了」记好 12 月那期（同上面「改回还没还、有删账目」）
async function paidPbStore() {
  const made = await makeStore([PB_BIG]);
  await made.store.payCard(PB.id, { period: '2026-12', tx: { amountMinor: 125000, categoryId: 'bills', note: 'x' } });
  made.calls.length = 0;
  return made;
}
// 三条路各跑一次，回提示条（第一条）的字。hide：amountsHidden 选项（undefined＝不给）
async function threePaths(t, hide) {
  const opt = hide === undefined ? {} : { amountsHidden: hide };
  const out = {};
  {
    const { store } = await makeStore([PB]);
    await withDom(t, async () => {
      const { toast, shown } = toastSpy();
      await payFlow(store, store.cardById(PB.id), { today: TODAY, toast, ...opt });
      out.oneTap = shown[0].text;
    });
  }
  {
    const { store } = await makeStore([FEE]);
    await withDom(t, async () => {
      const { toast, shown } = toastSpy();
      const { opened, openEntry } = entrySpy();
      payFlow(store, store.cardById(FEE.id), { today: TODAY, toast, openEntry, ...opt });
      const { o } = opened[0];
      const input = INPUT({ id: o.id });
      await o.saveTx(input);
      o.onClosed();
      o.onSaved(input);
      await settle();
      out.sheet = shown[0].text;
    });
  }
  {
    const { store } = await paidPbStore();
    await withDom(t, async () => {
      const { toast, shown } = toastSpy();
      await unpayFlow(store, store.cardById(PB.id), { toast, ...opt });
      out.unpay = shown[0].text;
    });
  }
  return out;
}

test('第 5 题：眼睛藏着（amountsHidden 回 true）→ 一键记、面板记、改回还没还的提示条金额都是「RM ••••」、整句没有数字', async (t) => {
  const got = await threePaths(t, () => true);
  assert.deepEqual(got, {
    oneTap: `记好了：账单 ${HIDDEN_RM}（Public Bank 车贷）`,
    sheet: `记好了：餐饮 ${HIDDEN_RM}（ABC 学校 学费）`,
    unpay: `改回还没还，也删掉了 账单 ${HIDDEN_RM}`,
  });
  for (const s of Object.values(got)) assert.doesNotMatch(s, /[0-9]/, s);
});

test('第 5 题：眼睛显示（amountsHidden 回 false）、或不给这个选项 → 三条路照旧显示金额', async (t) => {
  const shownText = {
    oneTap: '记好了：账单 RM 980.00（Public Bank 车贷）',
    sheet: '记好了：餐饮 RM 45.00（ABC 学校 学费）',
    unpay: '改回还没还，也删掉了 账单 RM 1,250.00',
  };
  assert.deepEqual(await threePaths(t, () => false), shownText);
  assert.deepEqual(await threePaths(t, undefined), shownText);
});

test('第 5 题：看的是出提示条「当下」的眼睛——按下时显示、写好之前藏起来 → 遮；按下时藏着、写好之前打开 → 不遮（三条路）', async (t) => {
  for (const [from, to] of [[false, true], [true, false]]) {
    const label = `${from} → ${to}`;
    let hide = from;
    const amountsHidden = () => hide;
    {
      const { store } = await makeStore([PB]);
      await withDom(t, async () => {
        const { toast, shown } = toastSpy();
        const gate = deferred();
        const orig = store.payCard;
        store.payCard = (...a) => gate.promise.then(() => orig(...a));
        hide = from;
        const s = track(payFlow(store, store.cardById(PB.id), { today: TODAY, toast, amountsHidden }));
        await settle();
        hide = to;
        gate.resolve();
        await settle();
        assert.equal(s.done, true);
        assert.equal(shown[0].text, to ? `记好了：账单 ${HIDDEN_RM}（Public Bank 车贷）` : '记好了：账单 RM 980.00（Public Bank 车贷）', `一键 ${label}`);
      });
    }
    {
      const { store } = await makeStore([FEE]);
      await withDom(t, async () => {
        const { toast, shown } = toastSpy();
        const { opened, openEntry } = entrySpy();
        hide = from;
        payFlow(store, store.cardById(FEE.id), { today: TODAY, toast, openEntry, amountsHidden });
        const { o } = opened[0];
        const input = INPUT({ id: o.id });
        await o.saveTx(input);
        hide = to;
        o.onClosed();
        o.onSaved(input);
        await settle();
        assert.equal(shown[0].text, to ? `记好了：餐饮 ${HIDDEN_RM}（ABC 学校 学费）` : '记好了：餐饮 RM 45.00（ABC 学校 学费）', `面板 ${label}`);
      });
    }
    {
      const { store } = await paidPbStore();
      await withDom(t, async () => {
        const { toast, shown } = toastSpy();
        const gate = deferred();
        const orig = store.unpayCard;
        store.unpayCard = (...a) => gate.promise.then(() => orig(...a));
        hide = from;
        const s = track(unpayFlow(store, store.cardById(PB.id), { toast, amountsHidden }));
        await settle();
        hide = to;
        gate.resolve();
        await settle();
        assert.equal(s.done, true);
        assert.equal(shown[0].text, to ? `改回还没还，也删掉了 账单 ${HIDDEN_RM}` : '改回还没还，也删掉了 账单 RM 1,250.00', `改回 ${label}`);
      });
    }
  }
});

test('第 5 题：藏着时，本来就没有金额的句子不动——「这期还了 ✓」「12 月 15 号那期还了 ✓」「Maybank 改回还没还」「撤销了」', async (t) => {
  const amountsHidden = () => true;
  for (const [card, text] of [[MAY, 'Maybank 这期还了 ✓'], [MAY_OVER, 'Maybank 12 月 15 号那期还了 ✓']]) {
    const { store } = await makeStore([card]);
    await withDom(t, async () => {
      const { toast, shown } = toastSpy();
      await payFlow(store, store.cardById(card.id), { today: TODAY, toast, amountsHidden });
      await shown[0].onAction();
      await settle();
      assert.deepEqual(texts(shown), [[text, '撤销'], ['撤销了', null]]);
    });
  }
  const { store } = await makeStore([MAY]);
  await withDom(t, async () => {
    const { toast, shown } = toastSpy();
    await unpayFlow(store, store.cardById(MAY.id), { toast, amountsHidden });
    assert.deepEqual(texts(shown), [['Maybank 改回还没还', '撤销']]);
  });
});

test('第 5 题：amountsHidden 丢错 → 当成藏着（金额遮起来）、提示条与「撤销」照出；console 只记一次错误种类（不记内容）', async (t) => {
  const amountsHidden = () => { throw new TypeError('Maybank 5412 RM 980.00'); };
  {
    const { store } = await makeStore([PB]);
    await withDom(t, async ({ errors }) => {
      const { toast, shown } = toastSpy();
      const s = track(payFlow(store, store.cardById(PB.id), { today: TODAY, toast, amountsHidden }));
      await settle();
      assert.deepEqual([s.done, s.error], [true, null]);
      assert.deepEqual(texts(shown), [[`记好了：账单 ${HIDDEN_RM}（Public Bank 车贷）`, '撤销']]);
      assert.equal(errors().length, 1);
      assert.match(errors()[0], /^\[cards\] [^：]*：TypeError$/);
    });
  }
  {
    const { store } = await paidPbStore();
    await withDom(t, async ({ errors }) => {
      const { toast, shown } = toastSpy();
      const s = track(unpayFlow(store, store.cardById(PB.id), { toast, amountsHidden }));
      await settle();
      assert.deepEqual([s.done, s.error], [true, null]);
      assert.deepEqual(texts(shown), [[`改回还没还，也删掉了 账单 ${HIDDEN_RM}`, '撤销']]);
      assert.equal(errors().length, 1);
      assert.match(errors()[0], /^\[cards\] [^：]*：TypeError$/);
    });
  }
});

// Task 17c-2 M2（17c-1 审核）：眼睛判断跟画面一样看真假值（卡包画面 cards-view.js 等写 hidden ? … : …），不是只认布尔 true
test('M2：amountsHidden 回的不是布尔——真值（1、"1"、{}）→ 遮；假值（0、""、null、undefined）→ 不遮（三条路）', async (t) => {
  for (const v of [1, '1', {}]) {
    const got = await threePaths(t, () => v);
    assert.deepEqual(got, {
      oneTap: `记好了：账单 ${HIDDEN_RM}（Public Bank 车贷）`,
      sheet: `记好了：餐饮 ${HIDDEN_RM}（ABC 学校 学费）`,
      unpay: `改回还没还，也删掉了 账单 ${HIDDEN_RM}`,
    }, `真值 ${JSON.stringify(v)}`);
  }
  for (const v of [0, '', null, undefined]) {
    const got = await threePaths(t, () => v);
    assert.deepEqual(got, {
      oneTap: '记好了：账单 RM 980.00（Public Bank 车贷）',
      sheet: '记好了：餐饮 RM 45.00（ABC 学校 学费）',
      unpay: '改回还没还，也删掉了 账单 RM 1,250.00',
    }, `假值 ${String(v)}`);
  }
});

// =====================================================================
// 卡包页的焦点：按完「我还了」那列（或大卡）内容整组换掉 → 焦点移到新的 main
// =====================================================================
function memStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}

/**
 * 挂真的卡包页（真的 store、payFlow、记一笔面板），提示条用假的；有浮层时卡包页 inert（同 app.js 的 onDepthChange）。
 * 提示条的眼睛照 app.js：amountsHidden＝卡包页记着的眼睛 page.amountsHidden()（Task 17c-1 第 5 题、补做）；
 * 卡包页给的 onUndone 照 app.js 转给 payFlow（第 6 题）。storage：卡包页用的（预设记忆体的；补做测试给写不进去的）。
 */
async function withPage(t, cards, fn, { storage = memStorage() } = {}) {
  const { store, calls } = await makeStore(cards);
  await withDom(t, async (env) => {
    const { dom } = env;
    const screen = dom.mk('section');
    const title = dom.mk('h1');
    title.className = 'large-title';
    title.append('卡包');
    const content = dom.mk('div');
    content.className = 'screen-content';
    screen.append(title, content);
    dom.doc.body.append(screen);
    const off = onDepthChange((d) => { screen.inert = d > 0; });
    const { toast, shown } = toastSpy();
    const amountsHidden = () => page.amountsHidden();
    let page = null;
    try {
      page = mountCards(screen, store, {
        storage,
        onPay: (card, { onUndone } = {}) => payFlow(store, card, {
          today: todayMY(new Date()), toast, onStale: () => page.rerender(), amountsHidden, onUndone,
        }),
      });
      const row = (name) => {
        const found = screen.querySelectorAll('.card-row').filter((li) => dom.textOf(li.querySelector('.card-row-name')) === name);
        assert.equal(found.length, 1, `清单里「${name}」要刚好一列`);
        return found[0];
      };
      const hero = () => screen.querySelector('.cards-hero-body');
      return await fn({ ...env, store, calls, screen, shown, row, hero, active: () => dom.doc.activeElement });
    } finally {
      off();
    }
  }, { mockDate: true });
}

test('焦点：在清单那列的「我还了」上按（一键）→ 那列内容换掉、焦点移到同一列新的 main', async (t) => {
  await withPage(t, [MAY_OVER, PB], async ({ row, active, store }) => {
    const pay = row('Public Bank 车贷').querySelector('.card-row-pay');
    pay.focus();
    assert.equal(active(), pay, '前提：焦点在那列的「我还了」');
    fire(pay, 'click');
    await settle();
    assert.equal(store.cardById(PB.id).paid_through, '2026-12', '前提：标了');
    assert.equal(pay.isConnected, false, '前提：原本的按钮被换掉了');
    assert.equal(active(), row('Public Bank 车贷').querySelector('.card-row-main'));
  });
});

test('焦点：在大卡的「我还了」上按 → 大卡内容换掉（换成下一张），焦点移到新的大卡 main', async (t) => {
  await withPage(t, [MAY_OVER, PB], async ({ hero, active, store, dom }) => {
    const pay = hero().querySelector('.cards-pay');
    pay.focus();
    assert.equal(active(), pay);
    fire(pay, 'click');
    await settle();
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-12', '前提：标了');
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-name')), 'Public Bank 车贷', '前提：大卡换成下一张');
    assert.equal(active(), hero().querySelector('.cards-hero-main'));
  });
});

test('焦点：资料从别处变了（同步拉回来、别台按了），焦点所在那列整组换掉 → 换的当下就移到同一列新的 main', async (t) => {
  await withPage(t, [MAY_OVER, PB], async ({ row, active, store }) => {
    const pay = row('Public Bank 车贷').querySelector('.card-row-pay');
    pay.focus();
    await store.payCard(PB.id, { period: '2026-12' }); // 不经过卡包页的按钮
    assert.equal(pay.isConnected, false, '前提：原本的按钮被换掉了');
    assert.equal(active(), row('Public Bank 车贷').querySelector('.card-row-main'));
  });
});

test('焦点：资料从别处变了，焦点所在的大卡内容整组换掉 → 换的当下就移到新的大卡 main', async (t) => {
  await withPage(t, [MAY_OVER, PB], async ({ hero, active, store, dom }) => {
    const pay = hero().querySelector('.cards-pay');
    pay.focus();
    await store.payCard(MAY_OVER.id, { period: '2026-12' });
    assert.equal(pay.isConnected, false, '前提：原本的按钮被换掉了');
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-name')), 'Public Bank 车贷');
    assert.equal(active(), hero().querySelector('.cards-hero-main'));
  });
});

// 修正轮 1（审核 Minor 3）：cards-list.js 换列后找 main 要先判空（同大卡），不然丢 TypeError、后面的列就不更新
test('焦点：换列时那列找不到 main（防呆）→ 不丢错、后面的列照常更新', async (t) => {
  const CIMB = rawCard(U(9), { name: 'CIMB', due_day: 25, first4: '4111', last4: '2222', amount_minor: 54000 });
  await withPage(t, [MAY_OVER, PB, CIMB], async ({ row, screen, dom, errors }) => {
    const li = row('Public Bank 车贷');
    const rows = screen.querySelectorAll('.card-row');
    assert.ok(rows.indexOf(li) < rows.indexOf(row('CIMB')), '前提：焦点那列排在 CIMB 前面');
    li.querySelector('.card-row-pay').focus();
    const qs = li.querySelector;
    li.querySelector = (sel) => (sel === '.card-row-main' ? null : qs(sel)); // 换完内容找不到 main
    assert.match(dom.textOf(row('CIMB').querySelector('.card-row-sub')), /540\.00/, '前提：CIMB 显示金额');
    fire(screen.querySelector('.cards-eye'), 'click'); // 眼睛隐藏：每一列的内容都要换
    await settle();
    assert.doesNotMatch(dom.textOf(row('CIMB').querySelector('.card-row-sub')), /540\.00/, '后面的列照常更新');
    assert.deepEqual(errors().filter((e) => e.includes('[cards]')), []);
  });
});

test('焦点：面板路径——在那列的「我还了」上按 → 记一笔 → 存好、面板关掉之后焦点在那列新的 main（原本的按钮已经不在，面板还不回去）', async (t) => {
  await withPage(t, [MAY_OVER, FEE], async ({ row, active, store, dom, shown }) => {
    const pay = row('ABC 学校').querySelector('.card-row-pay');
    pay.focus();
    fire(pay, 'click');
    const sheet = dom.doc.querySelector('.modal-sheet');
    const amount = sheet.querySelector('.entry-amount-input');
    assert.equal(active(), amount, '前提：面板打开、焦点在金额');
    amount.value = '45';
    fire(amount, 'input');
    fire(sheet.querySelector('.modal-sheet-right'), 'click');
    await settle();
    assert.equal(store.cardById(FEE.id).paid_through, '2026-12', '前提：标了');
    assert.equal(depth(), 0, '前提：面板关了');
    assert.equal(shown[0].text, '记好了：账单 RM 45.00（ABC 学校 学费）');
    assert.equal(active(), row('ABC 学校').querySelector('.card-row-main'));
  });
});

test('焦点：面板路径按取消 → 焦点回到原本的「我还了」（那列没换）', async (t) => {
  await withPage(t, [MAY_OVER, FEE], async ({ row, active, dom }) => {
    const pay = row('ABC 学校').querySelector('.card-row-pay');
    pay.focus();
    fire(pay, 'click');
    assert.equal(depth(), 1, '前提：面板打开');
    assert.notEqual(active(), pay, '前提：焦点进了面板');
    fire(dom.doc.querySelector('.modal-sheet-left'), 'click');
    await settle();
    assert.equal(depth(), 0);
    assert.equal(active(), pay);
    assert.equal(pay.isConnected, true);
  });
});

test('焦点：焦点不在被换掉的那块（没有焦点、或在大卡 main）→ 按清单的「我还了」不移动焦点', async (t) => {
  await withPage(t, [MAY_OVER, PB], async ({ row, active, dom, store }) => {
    fire(row('Public Bank 车贷').querySelector('.card-row-pay'), 'click'); // 触控：按钮不拿焦点
    await settle();
    assert.equal(store.cardById(PB.id).paid_through, '2026-12');
    assert.equal(active(), dom.doc.body);
  });
  await withPage(t, [MAY_OVER, PB], async ({ row, active, hero, store }) => {
    const main = hero().querySelector('.cards-hero-main');
    main.focus();
    fire(row('Public Bank 车贷').querySelector('.card-row-pay'), 'click');
    await settle();
    assert.equal(store.cardById(PB.id).paid_through, '2026-12');
    assert.equal(active(), main, '大卡没换，焦点留着');
  });
});

// 修正轮 1（审核 Minor 9）护栏：现在就该过；靠变异证明它抓得到（store 不复活那笔、账目 id 不固定）
test('护栏：我还了（记成支出）→ 撤销 → 闸过了再按同一期 → 同一笔账目复活（同 id、没删除）、提示条照常', async (t) => {
  await withPage(t, [MAY_OVER, PB], async ({ row, store, shown, alerts }) => {
    const id = paymentTxId(PB.id, '2026-12');
    fire(row('Public Bank 车贷').querySelector('.card-row-pay'), 'click');
    await settle();
    assert.deepEqual(store.transactions().map((x) => x.id), [id], '前提：第一次记了那笔');
    await shown[0].onAction();
    await settle();
    assert.deepEqual(store.transactions(), [], '前提：撤销把那笔标删除');
    assert.equal(store.cardById(PB.id).paid_through, '2026-11', '前提：卡退回上一期');
    t.mock.timers.tick(1000); // 连按闸 800ms
    await settle();
    const pay = row('Public Bank 车贷').querySelector('.card-row-pay');
    assert.ok(pay, '前提：「我还了」回来了');
    fire(pay, 'click');
    await settle();
    const txs = store.transactions();
    assert.deepEqual(txs.map((x) => [x.id, x.deleted, x.amount_minor]), [[id, false, 98000]]);
    assert.equal(store.cardById(PB.id).paid_through, '2026-12');
    assert.deepEqual(shown.map((x) => [x.text, x.action]), [
      ['记好了：账单 RM 980.00（Public Bank 车贷）', '撤销'],
      ['撤销了', null],
      ['记好了：账单 RM 980.00（Public Bank 车贷）', '撤销'],
    ]);
    assert.deepEqual(alerts(), []);
  });
});

// Task 17c-1 第 5 题：真的卡包页按眼睛（setHiddenAll 写进同一个 storage）→ 之后的提示条金额遮起来；再按一次 → 照旧显示
test('第 5 题（真的卡包页）：按眼睛藏起来再按「我还了」→「记好了：账单 RM ••••（…）」；眼睛打开再按 → 显示金额', async (t) => {
  await withPage(t, [MAY_OVER, PB], async ({ row, screen, store, shown }) => {
    fire(screen.querySelector('.cards-eye'), 'click');
    await settle();
    fire(row('Public Bank 车贷').querySelector('.card-row-pay'), 'click');
    await settle();
    assert.equal(store.cardById(PB.id).paid_through, '2026-12', '前提：标了');
    assert.deepEqual(texts(shown), [[`记好了：账单 ${HIDDEN_RM}（Public Bank 车贷）`, '撤销']]);
    assert.doesNotMatch(shown[0].text, /[0-9]/);
    await shown[0].onAction();
    await settle();
    assert.equal(shown[1].text, '撤销了');
    t.mock.timers.tick(1000); // 连按闸 800ms
    fire(screen.querySelector('.cards-eye'), 'click');
    await settle();
    fire(row('Public Bank 车贷').querySelector('.card-row-pay'), 'click');
    await settle();
    assert.equal(shown[2].text, '记好了：账单 RM 980.00（Public Bank 车贷）');
  });
});

// Task 17c-1 补做（主控 20:0x 裁定，顾虑 3）：提示条遮不遮要跟卡包画面当下一样，不能只读 storage。
// storage 写不进去时（setItem／removeItem 丢错），画面靠 onHiddenChange 的通知照样变，readHidden(storage) 却读到旧值
const brokenStorage = (stuck) => ({
  getItem: () => stuck,
  setItem: () => { throw new Error('QuotaExceededError'); },
  removeItem: () => { throw new Error('QuotaExceededError'); },
});
const subText = (dom, li) => dom.textOf(li.querySelector('.card-row-sub'));

test('补做（真的卡包页）：storage 写不进去时按眼睛藏起来 → 画面藏着、提示条也遮', async (t) => {
  const storage = brokenStorage(null);
  await withPage(t, [MAY_OVER, PB], async ({ row, screen, shown, dom, errors }) => {
    assert.ok(subText(dom, row('Public Bank 车贷')).includes('RM 980.00'), '前提：一开始显示');
    fire(screen.querySelector('.cards-eye'), 'click');
    await settle();
    assert.ok(subText(dom, row('Public Bank 车贷')).includes(MASK), '前提：画面藏着');
    assert.equal(readHidden(storage), false, '前提：storage 写不进去，读到的还是「显示」');
    fire(row('Public Bank 车贷').querySelector('.card-row-pay'), 'click');
    await settle();
    assert.deepEqual(texts(shown), [[`记好了：账单 ${HIDDEN_RM}（Public Bank 车贷）`, '撤销']]);
    assert.deepEqual(errors().filter((e) => e.includes('[cards]')), []);
  }, { storage });
});

test('补做（真的卡包页）：storage 删不掉（一直读到「藏着」）时按眼睛打开 → 画面显示、提示条不遮', async (t) => {
  const storage = brokenStorage('1');
  await withPage(t, [MAY_OVER, PB], async ({ row, screen, shown, dom, errors }) => {
    assert.ok(subText(dom, row('Public Bank 车贷')).includes(MASK), '前提：一开始藏着');
    fire(screen.querySelector('.cards-eye'), 'click');
    await settle();
    assert.ok(subText(dom, row('Public Bank 车贷')).includes('RM 980.00'), '前提：画面显示');
    assert.equal(readHidden(storage), true, '前提：storage 删不掉，读到的还是「藏着」');
    fire(row('Public Bank 车贷').querySelector('.card-row-pay'), 'click');
    await settle();
    assert.deepEqual(texts(shown), [['记好了：账单 RM 980.00（Public Bank 车贷）', '撤销']]);
    assert.deepEqual(errors().filter((e) => e.includes('[cards]')), []);
  }, { storage });
});

// Task 17c-1 第 6 题（用户 2026-12-10「撤销后按钮马上回来：撤销完又回到过期那期，这时按就是补那期，不会多记」）：
// 真的卡包页＋真的 payFlow＋真的 store。过期才按 → 那张这次先不显示；按提示条「撤销」而且成功 → 同一次进卡包马上回来
const ETIQA = rawCard(U(10), {   // 每年 12 月 20 号、一期都没还：已过 363 天；按完（标 2025）→ 2026 那期还有 2 天，还是最急、留在大卡
  kind: 'other', type: '保险', name: 'Etiqa', first4: '', last4: '', due_kind: 'yearly', due_month: 12, due_day: 20,
  paid_through: '', start_on: '2025-06-01', amount_minor: 240000,
});
const CIMB_SOON = rawCard(U(11), { name: 'CIMB', first4: '4364', last4: '0921' });   // 每月 20 号：还有 2 天（soon）；只标已还

test('第 6 题（真的卡包页）：清单里过期才按 → 那列没有「我还了」→ 按撤销（成功）→ 同一次进卡包马上回来、不抢焦点；再按标的是原本过期那期', async (t) => {
  await withPage(t, [PB_OVER, MAY_OVER], async ({ row, hero, screen, store, shown, calls, active, dom }) => {
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-name')), 'Public Bank 车贷', '前提：大卡是更急的 PB，Maybank 在清单');
    fire(row('Maybank').querySelector('.card-row-pay'), 'click');
    await settle();
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-12', '前提：标了');
    assert.equal(shown[0].text, 'Maybank 12 月 15 号那期还了 ✓');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '过期才按：这次先不显示');
    t.mock.timers.tick(1000); // 连按闸 800ms
    await settle();
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '闸过了也一样');
    const eye = screen.querySelector('.cards-eye');
    eye.focus();
    await shown[0].onAction();
    await settle();
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-11', '前提：撤销做完了');
    assert.equal(shown[1].text, '撤销了');
    const pay = row('Maybank').querySelector('.card-row-pay');
    assert.ok(pay, '撤销成功：同一次进卡包马上回来');
    assert.equal(pay.getAttribute('aria-disabled'), null);
    assert.equal(active(), eye, '回来的按钮不抢焦点');
    calls.length = 0;
    fire(pay, 'click');
    await settle();
    assert.deepEqual(callList(calls), [['payCard', MAY_OVER.id, { period: '2026-12' }]], '标的是原本过期那期');
    assert.equal(shown[2].text, 'Maybank 12 月 15 号那期还了 ✓');
  });
});

test('第 6 题（真的卡包页）：大卡上过期才按、按完还是最急（还有 2 天）→ 大卡没有「我还了」→ 按撤销（成功）→ 马上回来；再按标的是原本过期那期', async (t) => {
  await withPage(t, [ETIQA], async ({ hero, screen, store, shown, calls, dom }) => {
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-status')), '已过 363 天', '前提');
    fire(hero().querySelector('.cards-pay'), 'click');
    await settle();
    assert.equal(store.cardById(ETIQA.id).paid_through, '2025', '前提：标了');
    assert.equal(shown[0].text, 'Etiqa 12 月 20 号那期还了 ✓');
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-status')), '还有 2 天', '前提：按完还是最急、留在大卡');
    assert.equal(hero().querySelector('.cards-pay'), null, '这次先不显示');
    assert.equal(screen.querySelectorAll('.card-row').length, 0, '前提：清单没有别的卡');
    t.mock.timers.tick(1000);
    await shown[0].onAction();
    await settle();
    assert.equal(store.cardById(ETIQA.id).paid_through, '', '前提：撤销做完了');
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-status')), '已过 363 天');
    const pay = hero().querySelector('.cards-pay');
    assert.ok(pay, '撤销成功：马上回来');
    calls.length = 0;
    fire(pay, 'click');
    await settle();
    assert.deepEqual(callList(calls), [['payCard', ETIQA.id, { period: '2025' }]], '标的是原本过期那期');
  });
});

test('第 6 题（真的卡包页）：撤销失败（出「撤销失败」对话框）→ 过期才按的那张维持不显示', async (t) => {
  await withPage(t, [PB_OVER, MAY_OVER], async ({ row, store, shown, alerts }) => {
    fire(row('Maybank').querySelector('.card-row-pay'), 'click');
    await settle();
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '前提：先不显示');
    t.mock.timers.tick(1000);
    store.revertCardChange = () => Promise.reject(new Error('Maybank 坏了'));
    await shown[0].onAction();
    await settle();
    assert.deepEqual(alerts(), [['撤销失败', '请稍后再试一次。']]);
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-12', '前提：资料没退回');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '维持不显示');
  });
});

test('第 6 题（真的卡包页）：不是过期按的（还有 2 天）按完再撤销 → 照旧按钮回来；不会让别张过期才按的提早回来', async (t) => {
  await withPage(t, [PB_OVER, MAY_OVER, CIMB_SOON], async ({ row, store, shown }) => {
    fire(row('Maybank').querySelector('.card-row-pay'), 'click');   // 过期才按
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    fire(row('CIMB').querySelector('.card-row-pay'), 'click');      // 还有 2 天
    await settle();
    assert.equal(store.cardById(CIMB_SOON.id).paid_through, '2026-12', '前提：CIMB 标了');
    assert.equal(row('CIMB').querySelector('.card-row-pay'), null, '前提：这期还了，没有按钮');
    t.mock.timers.tick(1000);
    await shown[1].onAction();   // 撤销 CIMB 那次
    await settle();
    assert.equal(store.cardById(CIMB_SOON.id).paid_through, '2026-11', '前提：撤销做完了');
    assert.ok(row('CIMB').querySelector('.card-row-pay'), 'CIMB：照旧回来');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, 'Maybank（过期才按、没撤销）：照样不显示');
  });
});

// Task 17c-2 M5（用户 20:1x 答复）：编辑面板按「改回还没还」成功 → 过期才按的那张，按钮马上回来（同一次进卡包）；
// 那次改回的「撤销」成功、卡又标回那期 → 回到改回之前（改回之前在集合里的放回去，按钮再不显示）。
// 真的卡包页＋真的编辑面板（card-sheet.js）＋真的 unpayFlow／payFlow＋真的 store；接法照 app.js：
// 卡包页呼叫 onOpenCard(card, { onUnpaid, onUndone })，两个回呼照转给 unpayFlow。
// 跑完检查 console：没有预期以外的 [cards] 错误（okErrors：这条测试故意造成的错误种类说明，例如「改回还没还没存成」）
async function withSheetPage(t, cards, fn, { okErrors = [] } = {}) {
  const { store, calls } = await makeStore(cards);
  await withDom(t, async (env) => {
    const { dom } = env;
    const screen = dom.mk('section');
    const title = dom.mk('h1');
    title.className = 'large-title';
    title.append('卡包');
    const content = dom.mk('div');
    content.className = 'screen-content';
    screen.append(title, content);
    dom.doc.body.append(screen);
    const off = onDepthChange((d) => { screen.inert = d > 0; });
    const { toast, shown } = toastSpy();
    const amountsHidden = () => page.amountsHidden();
    const opened = [];
    let page = null;
    try {
      page = mountCards(screen, store, {
        storage: memStorage(),
        onOpenCard: (card, { onUnpaid, onUndone } = {}) => {
          opened.push(card);
          openCardSheet(store, { card, onUnpay: (c) => unpayFlow(store, c, { toast, onStale: () => page.rerender(), amountsHidden, onUnpaid, onUndone }) });
        },
        onPay: (card, { onUndone } = {}) => payFlow(store, card, {
          today: todayMY(new Date()), toast, onStale: () => page.rerender(), amountsHidden, onUndone,
        }),
      });
      const row = (name) => {
        const found = screen.querySelectorAll('.card-row').filter((li) => dom.textOf(li.querySelector('.card-row-name')) === name);
        assert.equal(found.length, 1, `清单里「${name}」要刚好一列`);
        return found[0];
      };
      const hero = () => screen.querySelector('.cards-hero-body');
      // 开那张的编辑面板 → 按「改回还没还」（关面板、交给 unpayFlow）→ 等做完
      const unpayVia = async (mainEl) => {
        fire(mainEl, 'click');
        await settle();
        const btn = dom.doc.querySelector('.modal-sheet .card-unpay');
        assert.ok(btn, '前提：编辑面板有「改回还没还」');
        fire(btn, 'click');
        await settle();
        t.mock.timers.tick(1000);   // 面板关掉的动画
        await settle();
      };
      const out = await fn({ ...env, store, calls, screen, shown, row, hero, page, opened, unpayVia, active: () => dom.doc.activeElement });
      assert.deepEqual(env.errors().filter((e) => e.includes('[cards]') && !okErrors.some((k) => e.includes(k))), [], '没有预期以外的 [cards] 错误');
      return out;
    } finally {
      off();
    }
  }, { mockDate: true });
}
// 12 月 5 号那期还了：1 月 5 号还有 18 天（far）；改回 → 已过 13 天（PB_OVER 已过 17 天、到期较早，大卡照旧是 PB）
const HL_FAR = rawCard(U(12), { name: 'Hong Leong', first4: '4570', last4: '1188', due_day: 5, paid_through: '2026-12' });

test('M5（清单）：过期才按 → 那列没有「我还了」→ 编辑面板「改回还没还」成功 → 同一次进卡包马上回来、不抢焦点；再按标的是原本过期那期', async (t) => {
  await withSheetPage(t, [PB_OVER, MAY_OVER], async ({ row, hero, screen, store, shown, calls, active, unpayVia, dom }) => {
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-name')), 'Public Bank 车贷', '前提：Maybank 在清单');
    fire(row('Maybank').querySelector('.card-row-pay'), 'click');
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-12', '前提：标了');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '前提：过期才按，这次先不显示');
    const eyeFocus = screen.querySelector('.cards-eye');
    eyeFocus.focus();
    await unpayVia(row('Maybank').querySelector('.card-row-main'));
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-11', '前提：改回做完了');
    assert.equal(shown[1].text, 'Maybank 改回还没还');
    const pay = row('Maybank').querySelector('.card-row-pay');
    assert.ok(pay, '改回成功：同一次进卡包马上回来');
    // 面板关掉当下把焦点还给打开前的元素（sheet.js），改回存好、重画在那之后：回来的按钮不能把焦点抢走
    assert.equal(active(), eyeFocus, '回来的按钮不抢焦点（焦点留在打开面板前的眼睛）');
    calls.length = 0;
    fire(pay, 'click');
    await settle();
    assert.deepEqual(callList(calls), [['payCard', MAY_OVER.id, { period: '2026-12' }]], '标的是原本过期那期');
    assert.equal(shown[2].text, 'Maybank 12 月 15 号那期还了 ✓');
  });
});

test('M5（大卡）：过期才按、按完还是最急 → 大卡没有「我还了」→ 编辑面板「改回还没还」成功 → 马上回来；再按标的是原本过期那期', async (t) => {
  await withSheetPage(t, [ETIQA], async ({ hero, store, shown, calls, unpayVia, dom }) => {
    fire(hero().querySelector('.cards-pay'), 'click');
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(store.cardById(ETIQA.id).paid_through, '2025', '前提：标了');
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-status')), '还有 2 天', '前提：还是最急、留在大卡');
    assert.equal(hero().querySelector('.cards-pay'), null, '前提：这次先不显示');
    await unpayVia(hero().querySelector('.cards-hero-main'));
    assert.equal(store.cardById(ETIQA.id).paid_through, '', '前提：改回做完了');
    assert.equal(shown[1].text, 'Etiqa 改回还没还');
    const pay = hero().querySelector('.cards-pay');
    assert.ok(pay, '改回成功：马上回来');
    calls.length = 0;
    fire(pay, 'click');
    await settle();
    assert.deepEqual(callList(calls), [['payCard', ETIQA.id, { period: '2025' }]], '标的是原本过期那期');
  });
});

test('M5：改回失败（出「储存失败」）、开了面板没改回就取消、改回「成功」但卡没退回到那期之前 → 过期才按的那张维持不显示', async (t) => {
  await withSheetPage(t, [PB_OVER, MAY_OVER], async ({ row, store, shown, alerts, unpayVia, dom }) => {
    fire(row('Maybank').querySelector('.card-row-pay'), 'click');
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '前提：先不显示');
    // 开了面板、按「取消」关掉（没改回）
    fire(row('Maybank').querySelector('.card-row-main'), 'click');
    await settle();
    const cancel = dom.doc.querySelectorAll('.modal-sheet .modal-sheet-action').filter((b) => dom.textOf(b) === '取消');
    assert.equal(cancel.length, 1, '前提：面板有「取消」');
    fire(cancel[0], 'click');
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(depth(), 0, '前提：面板关了');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '没改回：维持不显示');
    // 改回失败
    const realUnpay = store.unpayCard;
    store.unpayCard = () => Promise.reject(new Error('Maybank 坏了'));
    await unpayVia(row('Maybank').querySelector('.card-row-main'));
    assert.deepEqual(alerts(), [['储存失败', '请稍后再试一次。']]);
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-12', '前提：资料没退回');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '改回失败：维持不显示');
    fire(dom.doc.querySelector('.alert button'), 'click');
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    // 改回「成功」但卡没退回（例如别台刚好又标了）：资料还到那期 → 维持不显示（同 M1 的判断）
    store.unpayCard = async () => ({ token: 'x', deletedTx: null });
    await unpayVia(row('Maybank').querySelector('.card-row-main'));
    assert.equal(shown[shown.length - 1].text, 'Maybank 改回还没还', '前提：改回「成功」、出了提示条');
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-12', '前提：卡没退回');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '卡还在那期：维持不显示');
    store.unpayCard = realUnpay;
  }, { okErrors: ['改回还没还没存成'] });
});

test('M5：改回之后按那次的「撤销」成功、卡又标回那期 → 回到改回之前（不显示）；撤销「成功」但卡没标回 → 照旧显示；撤销失败 → 照旧显示', async (t) => {
  // 撤销成功、标回
  await withSheetPage(t, [PB_OVER, MAY_OVER], async ({ row, store, shown, unpayVia }) => {
    fire(row('Maybank').querySelector('.card-row-pay'), 'click');
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    await unpayVia(row('Maybank').querySelector('.card-row-main'));
    assert.ok(row('Maybank').querySelector('.card-row-pay'), '前提：改回后回来了');
    await shown[1].onAction();
    await settle();
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-12', '前提：撤销做完、标回那期');
    assert.equal(shown[2].text, '撤销了');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '回到改回之前：不显示');
  });
  // 撤销「成功」但卡没标回（store 不动卡片也算成功）→ 不放回
  await withSheetPage(t, [PB_OVER, MAY_OVER], async ({ row, store, shown, unpayVia }) => {
    fire(row('Maybank').querySelector('.card-row-pay'), 'click');
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    await unpayVia(row('Maybank').querySelector('.card-row-main'));
    store.revertCardChange = async () => {};
    await shown[1].onAction();
    await settle();
    assert.equal(shown[2].text, '撤销了', '前提：撤销「成功」');
    assert.equal(store.cardById(MAY_OVER.id).paid_through, '2026-11', '前提：卡没标回');
    assert.ok(row('Maybank').querySelector('.card-row-pay'), '卡不在那期：照旧显示');
  });
  // 撤销失败
  await withSheetPage(t, [PB_OVER, MAY_OVER], async ({ row, store, shown, alerts, unpayVia }) => {
    fire(row('Maybank').querySelector('.card-row-pay'), 'click');
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    await unpayVia(row('Maybank').querySelector('.card-row-main'));
    store.revertCardChange = () => Promise.reject(new Error('Maybank 坏了'));
    await shown[1].onAction();
    await settle();
    assert.deepEqual(alerts(), [['撤销失败', '请稍后再试一次。']]);
    assert.ok(row('Maybank').querySelector('.card-row-pay'), '撤销失败：照旧显示');
  }, { okErrors: ['撤销没做完'] });
});

test('M5：不在集合里的卡不受影响——别张（far）改回、撤销都不动过期才按的那张；改回之后离开再进卡包，撤销那次改回也不放回', async (t) => {
  await withSheetPage(t, [PB_OVER, MAY_OVER, HL_FAR], async ({ row, hero, store, shown, unpayVia, dom }) => {
    assert.ok(row('Hong Leong').querySelector('.card-row-pay'), '前提：Hong Leong（far）有「我还了」');
    fire(row('Maybank').querySelector('.card-row-pay'), 'click');   // 过期才按 → 进集合
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '前提');
    await unpayVia(row('Hong Leong').querySelector('.card-row-main'));   // 别张改回
    assert.equal(store.cardById(HL_FAR.id).paid_through, '2026-11', '前提：Hong Leong 改回了');
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-name')), 'Public Bank 车贷', '前提：大卡照旧是 PB');
    assert.ok(row('Hong Leong').querySelector('.card-row-pay'), 'Hong Leong：照旧有（已过期）');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, 'Maybank：照样不显示');
    await shown[shown.length - 1].onAction();   // 撤销 Hong Leong 那次改回
    await settle();
    assert.equal(store.cardById(HL_FAR.id).paid_through, '2026-12', '前提：Hong Leong 标回');
    assert.ok(row('Hong Leong').querySelector('.card-row-pay'), 'Hong Leong 本来不在集合：撤销后照旧有（far）');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, 'Maybank：照样不显示');
  });
  // 改回（按钮回来）→ 离开再进卡包 → 撤销那次改回（标回那期）：新的这次进卡包不放回，照一般规则显示
  await withSheetPage(t, [ETIQA], async ({ hero, store, shown, page, unpayVia }) => {
    fire(hero().querySelector('.cards-pay'), 'click');
    await settle();
    t.mock.timers.tick(1000);
    await settle();
    await unpayVia(hero().querySelector('.cards-hero-main'));
    assert.ok(hero().querySelector('.cards-pay'), '前提：改回后回来了');
    page.enter();
    await shown[1].onAction();
    await settle();
    assert.equal(store.cardById(ETIQA.id).paid_through, '2025', '前提：撤销做完、标回那期');
    assert.ok(hero().querySelector('.cards-pay'), '跨过进卡包：不放回（2026 那期还有 2 天，照一般规则有按钮）');
  });
});

test('M5：改回没存成（画面过时、存失败）→ 不呼叫 onUnpaid；存好才呼叫，一次', async (t) => {
  const { store } = await makeStore([MAY]);
  await withDom(t, async ({ alerts }) => {
    const { toast } = toastSpy();
    let n = 0;
    const onUnpaid = () => { n += 1; };
    await unpayFlow(store, { ...store.cardById(MAY.id), id: U(99) }, { toast, onUnpaid, onStale: () => {} });
    assert.equal(n, 0, '画面过时（卡不在）');
    const real = store.unpayCard;
    store.unpayCard = () => Promise.reject(new Error('Maybank 坏了'));
    await unpayFlow(store, store.cardById(MAY.id), { toast, onUnpaid });
    assert.deepEqual(alerts(), [['储存失败', '请稍后再试一次。']], '前提：存失败');
    assert.equal(n, 0, '存失败');
    store.unpayCard = real;
    await unpayFlow(store, store.cardById(MAY.id), { toast, onUnpaid });
    assert.equal(store.cardById(MAY.id).paid_through, '2026-10', '前提：存好了');
    assert.equal(n, 1, '存好了');
  });
});

test('M5：onUnpaid 丢错 → 改回照样存好、提示条照出（可以撤销）、unpayFlow 不 reject；console 只记一次错误种类（不记内容）', async (t) => {
  const { store } = await makeStore([MAY]);
  await withDom(t, async ({ errors }) => {
    const { toast, shown } = toastSpy();
    const s = track(unpayFlow(store, store.cardById(MAY.id), { toast, onUnpaid: () => { throw new TypeError('Maybank 5412 3456'); } }));
    await settle();
    assert.deepEqual([s.done, s.error], [true, null]);
    assert.equal(store.cardById(MAY.id).paid_through, '2026-10', '改回存好了');
    assert.deepEqual(texts(shown), [['Maybank 改回还没还', '撤销']]);
    assert.equal(errors().length, 1);
    assert.match(errors()[0], /^\[cards\] [^：]*：TypeError$/);
  });
});

// 主控 20:51 裁定：会出现「改回还没还」的两处（大卡、清单列）一定拿到回呼；「＋」新增照旧只传 null（新增的卡面板里没有改回）
test('M5：点大卡、点清单列 → onOpenCard(那张, { onUnpaid, onUndone })；「＋」→ 只传 null；卡不在集合时直接呼叫两个回呼不丢错、按钮照旧', async (t) => {
  const got = [];
  await withDom(t, async ({ dom, errors }) => {
    const { store } = await makeStore([PB_OVER, MAY_OVER]);
    const screen = dom.mk('section');
    const title = dom.mk('h1');
    title.className = 'large-title';
    title.append('卡包');
    const content = dom.mk('div');
    content.className = 'screen-content';
    screen.append(title, content);
    dom.doc.body.append(screen);
    mountCards(screen, store, { storage: memStorage(), onOpenCard: (...a) => { got.push(a); } });
    fire(screen.querySelector('.cards-add'), 'click');
    assert.deepEqual(got, [[null]], '「＋」只传 null');
    fire(screen.querySelector('.cards-hero-main'), 'click');
    const li = screen.querySelectorAll('.card-row').filter((x) => dom.textOf(x.querySelector('.card-row-name')) === 'Maybank');
    assert.equal(li.length, 1, '前提：Maybank 在清单');
    fire(li[0].querySelector('.card-row-main'), 'click');
    assert.equal(got.length, 3);
    for (const [i, id, where] of [[1, PB_OVER.id, '大卡'], [2, MAY_OVER.id, '清单列']]) {
      assert.equal(got[i].length, 2, `${where}：两个参数`);
      assert.equal(got[i][0].id, id, where);
      assert.deepEqual(Object.keys(got[i][1]).sort(), ['onUndone', 'onUnpaid'], where);
      assert.equal(typeof got[i][1].onUnpaid, 'function', where);
      assert.equal(typeof got[i][1].onUndone, 'function', where);
      got[i][1].onUnpaid();
      got[i][1].onUndone();
    }
    assert.deepEqual(errors(), []);
    assert.ok(screen.querySelector('.cards-hero .cards-pay'), '不在集合：大卡按钮照旧');
    const may = screen.querySelectorAll('.card-row').filter((x) => dom.textOf(x.querySelector('.card-row-name')) === 'Maybank');
    assert.equal(may.length, 1);
    assert.ok(may[0].querySelector('.card-row-pay'), '不在集合：清单按钮照旧');
  }, { mockDate: true });
});

// =====================================================================
// Task 18b（整条分支审核 Minor 3；主控 23:0x 裁定）：过期才按「我还了」的那张，同一次进卡包里到期规则
// （due_kind、due_month、due_day、start_on 四栏）跟按的时候不一样了 → 不再算在「过期才按」的集合里，大卡与清单的「我还了」
// 照 cardState 马上出现（下一次重画）；这台改（store.saveCard，同编辑面板）、别台改了同步进来（store.applyRemote）都一样。
// 规则没变（只改名称、金额）照旧不显示；规则改了又改回原样，按钮照样在（已经拿掉了）。真的卡包页＋真的 payFlow＋真的 store。
// 已有测试锁着、这里不重复写：
// - 护栏「别台改回还没还（规则不变、paid_through 退回）→ 照旧不显示」：tests/cards-list.test.js
//   「第 6 题：onPay 第二个参数是 { onUndone }…」「第 6 题：跨过 enter() 的 onUndone 不算…」「M1：撤销成功但卡没退回…」；
// - 「离开再进卡包照旧清空」：tests/cards-list.test.js「过期按完（paid_through 到那一期）：同一次进卡包…enter() 之后才回来」。
// =====================================================================
// 编辑面板会送进 saveCard 的栏位（照 card-sheet.js 的 save()）：从 store 里那张带入，o 覆盖要改的
const editInput = (c, o = {}) => ({
  id: c.id, name: c.name, type: c.type, first4: c.first4, last4: c.last4,
  dueKind: c.due_kind, dueMonth: c.due_month, dueDay: c.due_day,
  amountMinor: c.amount_minor, recordExpense: c.record_expense, categoryId: c.category_id, note: c.note, ...o,
});
// 别台写好、同步拉回来的那张：在 store 现在那张上改 o，updated_at＝at（要比本机新，applyRemote 才采用）；回采用笔数
const fromRemote = (store, id, o, at) => store.applyRemote('cards', [{ ...store.cardById(id), ...o, updated_at: at }], { owner: 'u-A' });
// 先在清单（大卡是更急的 PB）或大卡上按过期的那张「我还了」，等闸过；回来时那张已经标了、按钮先不显示
async function overPay(t, store, payEl, id, period) {
  fire(payEl, 'click');
  await settle();
  t.mock.timers.tick(1000);   // 连按闸 800ms
  await settle();
  assert.equal(store.cardById(id).paid_through, period, '前提：过期才按，标了');
}

test('18b（清单）：过期才按 → 那列没有「我还了」→ 同一次进卡包里改到期规则（每月 15 号 → 每月 20 号）→ 马上回来、不抢焦点；标的是新规则算出来的那期', async (t) => {
  await withSheetPage(t, [PB_OVER, MAY_OVER], async ({ row, hero, screen, store, calls, active, dom }) => {
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-name')), 'Public Bank 车贷', '前提：Maybank 在清单');
    await overPay(t, store, row('Maybank').querySelector('.card-row-pay'), MAY_OVER.id, '2026-12');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '前提：这次先不显示');
    const eye = screen.querySelector('.cards-eye');
    eye.focus();
    await store.saveCard(editInput(store.cardById(MAY_OVER.id), { dueDay: 20 }));
    await settle();
    const fresh = store.cardById(MAY_OVER.id);
    assert.deepEqual([fresh.due_day, fresh.paid_through, fresh.start_on], [20, '', TODAY], '前提：规则改了，从今天重新算期');
    const st = cardState(fresh, TODAY);
    assert.deepEqual([st.status, st.payTarget], ['soon', '2026-12'], '前提：新规则这期还有 2 天');
    const pay = row('Maybank').querySelector('.card-row-pay');
    assert.ok(pay, '规则改了：同一次进卡包马上回来');
    assert.equal(pay.getAttribute('aria-disabled'), null);
    assert.equal(active(), eye, '回来的按钮不抢焦点');
    calls.length = 0;
    fire(pay, 'click');
    await settle();
    assert.deepEqual(callList(calls), [['payCard', MAY_OVER.id, { period: st.payTarget }]], '标的是新规则算出来的那期（cardState 的 payTarget）');
  });
});

test('18b（大卡）：过期才按、按完还是最急 → 大卡没有「我还了」→ 改到期规则（每年 12 月 20 号 → 每年 12 月 19 号）→ 马上回来、不抢焦点；标的是新规则算出来的那期', async (t) => {
  await withSheetPage(t, [ETIQA], async ({ hero, screen, store, calls, active, dom }) => {
    await overPay(t, store, hero().querySelector('.cards-pay'), ETIQA.id, '2025');
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-status')), '还有 2 天', '前提：按完还是最急、留在大卡');
    assert.equal(hero().querySelector('.cards-pay'), null, '前提：这次先不显示');
    const eye = screen.querySelector('.cards-eye');
    eye.focus();
    await store.saveCard(editInput(store.cardById(ETIQA.id), { dueDay: 19 }));
    await settle();
    const st = cardState(store.cardById(ETIQA.id), TODAY);
    assert.deepEqual([st.status, st.payTarget], ['soon', '2026'], '前提：新规则这期还有 1 天');
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-status')), '明天到期', '前提：大卡已经照新规则画（还有 1 天）');
    const pay = hero().querySelector('.cards-pay');
    assert.ok(pay, '规则改了：马上回来');
    assert.equal(active(), eye, '回来的按钮不抢焦点');
    calls.length = 0;
    fire(pay, 'click');
    await settle();
    assert.deepEqual(callList(calls), [['payCard', ETIQA.id, { period: st.payTarget }]], '标的是新规则算出来的那期（cardState 的 payTarget）');
  });
});

// 护栏（本来就绿：改之前规则没变也是照旧不显示；防以后改成「卡有任何变动就拿掉」，用变异确认）
test('18b 护栏：只改名称、金额（到期规则四栏都没变）→ 照旧不显示（清单、大卡）', async (t) => {
  await withSheetPage(t, [PB_OVER, MAY_OVER], async ({ row, store }) => {
    await overPay(t, store, row('Maybank').querySelector('.card-row-pay'), MAY_OVER.id, '2026-12');
    await store.saveCard(editInput(store.cardById(MAY_OVER.id), { amountMinor: 99900 }));
    await settle();
    assert.equal(store.cardById(MAY_OVER.id).amount_minor, 99900, '前提：金额改了');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '只改金额：照旧不显示');
    await store.saveCard(editInput(store.cardById(MAY_OVER.id), { name: 'Maybank Visa' }));
    await settle();
    const fresh = store.cardById(MAY_OVER.id);
    assert.deepEqual([fresh.name, fresh.paid_through, fresh.start_on], ['Maybank Visa', '2026-12', MAY_OVER.start_on], '前提：名称改了、规则没变（照旧已还到那期）');
    assert.equal(row('Maybank Visa').querySelector('.card-row-pay'), null, '只改名称：照旧不显示');
  });
  await withSheetPage(t, [ETIQA], async ({ hero, store, dom }) => {
    await overPay(t, store, hero().querySelector('.cards-pay'), ETIQA.id, '2025');
    await store.saveCard(editInput(store.cardById(ETIQA.id), { name: 'Etiqa 保单', amountMinor: 250000 }));
    await settle();
    assert.equal(dom.textOf(hero().querySelector('.cards-hero-name')), 'Etiqa 保单', '前提：大卡照新名称画');
    assert.equal(store.cardById(ETIQA.id).paid_through, '2025', '前提：规则没变（照旧已还到那期）');
    assert.equal(hero().querySelector('.cards-pay'), null, '大卡：照旧不显示');
  });
});

test('18b：别台改了到期规则（同步拉回来，store.applyRemote）→ 同一次进卡包也马上回来；标的是新规则算出来的那期', async (t) => {
  await withSheetPage(t, [PB_OVER, MAY_OVER], async ({ row, store, calls }) => {
    await overPay(t, store, row('Maybank').querySelector('.card-row-pay'), MAY_OVER.id, '2026-12');
    assert.equal(row('Maybank').querySelector('.card-row-pay'), null, '前提：这次先不显示');
    // 别台在编辑面板把每月 15 号改成每月 20 号（buildCard：paid_through 变 ''、start_on 变那天）
    assert.equal(await fromRemote(store, MAY_OVER.id, { due_day: 20, paid_through: '', start_on: TODAY }, '2026-12-18T05:00:00.000Z'), 1, '前提：采用了别台那张');
    await settle();
    const st = cardState(store.cardById(MAY_OVER.id), TODAY);
    assert.deepEqual([st.status, st.payTarget], ['soon', '2026-12'], '前提：新规则这期还有 2 天');
    const pay = row('Maybank').querySelector('.card-row-pay');
    assert.ok(pay, '别台改了规则：马上回来');
    calls.length = 0;
    fire(pay, 'click');
    await settle();
    assert.deepEqual(callList(calls), [['payCard', MAY_OVER.id, { period: st.payTarget }]], '标的是新规则算出来的那期');
  });
});

test('18b：规则改了又改回原样（四栏都跟按的时候一样、也还在那期）→ 按钮照样在（已经拿掉，不会再藏起来）', async (t) => {
  await withSheetPage(t, [PB_OVER, MAY_OVER], async ({ row, store }) => {
    await overPay(t, store, row('Maybank').querySelector('.card-row-pay'), MAY_OVER.id, '2026-12');
    await store.saveCard(editInput(store.cardById(MAY_OVER.id), { dueDay: 20 }));
    await settle();
    assert.ok(row('Maybank').querySelector('.card-row-pay'), '前提：规则改了，回来了');
    // 别台把整张改回按的时候那样（每月 15 号、从 2026-01-01 开始、已还到 2026-12；例如别台还原旧资料）
    assert.equal(await fromRemote(store, MAY_OVER.id, { due_day: 15, start_on: MAY_OVER.start_on, paid_through: '2026-12' }, '2026-12-18T05:00:00.000Z'), 1, '前提：采用了别台那张');
    await settle();
    const back = store.cardById(MAY_OVER.id);
    assert.deepEqual([back.due_kind, back.due_month, back.due_day, back.start_on, back.paid_through],
      [MAY_OVER.due_kind, MAY_OVER.due_month, MAY_OVER.due_day, MAY_OVER.start_on, '2026-12'], '前提：四栏跟按的时候一样、还在那期');
    const st = cardState(back, TODAY);
    assert.deepEqual([st.status, st.payTarget], ['far', '2027-01'], '前提：照资料是下一期（还有 28 天）可以按');
    assert.ok(row('Maybank').querySelector('.card-row-pay'), '改回原样：按钮照样在');
  });
});

// =====================================================================
// Task 18b（整条分支审核 Minor 4）：「储存失败」对话框开不出来（messageDialog 回的 Promise 是 reject）→ 接住：
// 不变成没人接的 rejection（node:test 会把它报成失败）、console 只多一行 [cards] 错误种类、原本的流程不变。
// 让对话框开不出来：一按下就把 document.createElement 换成会丢错的（同上面「撤销：…失败时开对话框丢错」那条）。
// card-sheet.js 的两处在 tests/card-sheet.test.js「18b：…」。
// =====================================================================
test('18b：一键「我还了」没存成、「储存失败」对话框开不出来 → 接住（没有没人接的 rejection）；console 只多一行错误种类；Promise 照样结束、不叫 onStale、不出提示条', async (t) => {
  const { store } = await makeStore([MAY]);
  await withDom(t, async ({ dom, alerts, errors }) => {
    store.payCard = () => Promise.reject(new TypeError('db 坏了 Maybank 5412 RM 1,250.00'));
    dom.doc.createElement = () => { throw new TypeError('Maybank 5412 对话框'); };
    const { toast, shown } = toastSpy();
    let stale = 0;
    const s = track(payFlow(store, store.cardById(MAY.id), { today: TODAY, toast, onStale: () => { stale += 1; } }));
    await settle();
    assert.deepEqual([s.done, s.error], [true, null], 'Promise 照样结束（连按闸会放开）');
    assert.deepEqual([stale, shown.length, alerts().length], [0, 0, 0]);
    assert.equal(store.cardById(MAY.id).paid_through, '2026-11', '没写');
    assert.equal(errors().length, 2, `原本那行＋对话框那行（现在：${errors().join(' | ')}）`);
    assert.equal(errors()[0], '[cards] 「我还了」没存成：TypeError', '原本那行不变');
    assert.match(errors()[1], /^\[cards\] [^：]*：TypeError$/, '只记错误种类');
    assert.doesNotMatch(errors().join('\n'), /Maybank|5412|1,250|坏了/, '不记名称、卡号、金额、讯息');
  });
});

test('18b：改回还没还没存成、「储存失败」对话框开不出来 → 接住（没有没人接的 rejection）；console 只多一行错误种类；Promise 照样结束、不叫 onUnpaid、不出提示条', async (t) => {
  const { store } = await makeStore([MAY]);
  await withDom(t, async ({ dom, alerts, errors }) => {
    store.unpayCard = () => Promise.reject(new TypeError('db 坏了 Maybank 5412'));
    dom.doc.createElement = () => { throw new TypeError('Maybank 5412 对话框'); };
    const { toast, shown } = toastSpy();
    let unpaid = 0;
    let stale = 0;
    const s = track(unpayFlow(store, store.cardById(MAY.id), { toast, onUnpaid: () => { unpaid += 1; }, onStale: () => { stale += 1; } }));
    await settle();
    assert.deepEqual([s.done, s.error], [true, null]);
    assert.deepEqual([unpaid, stale, shown.length, alerts().length], [0, 0, 0, 0]);
    assert.equal(store.cardById(MAY.id).paid_through, '2026-11', '没写');
    assert.equal(errors().length, 2, `原本那行＋对话框那行（现在：${errors().join(' | ')}）`);
    assert.equal(errors()[0], '[cards] 改回还没还没存成：TypeError', '原本那行不变');
    assert.match(errors()[1], /^\[cards\] [^：]*：TypeError$/, '只记错误种类');
    assert.doesNotMatch(errors().join('\n'), /Maybank|5412|坏了/, '不记名称、卡号、金额、讯息');
  });
});

// =====================================================================
// 读原始码
// =====================================================================
test('card-pay.js：「今天」由呼叫者给（不自己读时钟、不用本地时间）；不比对错误讯息字串；console 只记错误种类', () => {
  const src = noComments(read('js/ui/card-pay.js'));
  assert.doesNotMatch(src, /new Date|Date\.now|todayLocal|getDate\(|getMonth\(|getFullYear\(/);
  assert.doesNotMatch(src, /\.message\b|找不到这张卡/);
  const lines = src.split('\n').filter((l) => /console\./.test(l));
  assert.ok(lines.length >= 1, '要有 console.error');
  for (const l of lines) assert.match(l, /console\.error\(`\[cards\] [^`$]*\$\{errName\(\w+\)\}`\);/, l.trim());
});

test('app.js：import payFlow、todayMY、openCategoriesPage；卡包的 onPay(card, { onUndone }) 接 payFlow(store, card, { today: todayMY(new Date()), onStale: cards.rerender, onAddCategory, amountsHidden, onUndone })', () => {
  const src = noComments(read('js/app.js'));
  assert.match(src, /\nimport \{ payFlow(, unpayFlow)? \} from '\.\/ui\/card-pay\.js';/);
  assert.match(src, /\nimport \{ todayMY \} from '\.\/card-periods\.js';/);
  assert.match(src, /\nimport \{ openCategoriesPage \} from '\.\/ui\/categories-page\.js';/);
  // 记一笔里的「＋ 新增」：同首页（home.js）
  assert.match(src, /const onAddCategory = \(\{ kind, select, refocus \}\) => openCategoriesPage\(store, \{\s*kind, from: 'entry', onPicked: select, restoreFocus: refocus,?\s*\}\);/);
  const a = src.indexOf('const cards = mountCards(');
  assert.ok(a >= 0);
  const b = src.indexOf('\n  });\n', a);
  assert.ok(b > a);
  const block = src.slice(a, b);
  // block 切到「\n  });」之前，最后一行后面没有换行
  // Task 17c-1 第 5 题：多传 amountsHidden（换行写）；第 6 题：卡包页给的 { onUndone } 照转给 payFlow
  assert.match(block, /\n {4}onPay: \(card, \{ onUndone \} = \{\}\) => payFlow\(store, card, \{\n {6}today: todayMY\(new Date\(\)\), onStale: cards\.rerender, onAddCategory, amountsHidden, onUndone,\n {4}\}\),(\n|$)/);
  assert.doesNotMatch(block, /onPay: \(\) => \{\}/);
  assert.ok(src.indexOf('const onAddCategory = ') < a, 'onAddCategory 在 mountCards 之前定义');
});

test('app.js：import { payFlow, unpayFlow }；编辑面板的 onUnpay 接 unpayFlow(store, c, { onStale: cards.rerender, amountsHidden, onUnpaid, onUndone })（卡包页给的两个回呼照转，Task 17c-2 M5）', () => {
  const src = noComments(read('js/app.js'));
  assert.match(src, /\nimport \{ payFlow, unpayFlow \} from '\.\/ui\/card-pay\.js';/);
  const a = src.indexOf('const cards = mountCards(');
  assert.ok(a >= 0);
  const b = src.indexOf('\n  });\n', a);
  assert.ok(b > a);
  const block = src.slice(a, b);
  // Task 17c-1 第 5 题：多传 amountsHidden；Task 17c-2 M5：卡包页给的 { onUnpaid, onUndone } 照转给 unpayFlow
  assert.match(block, /\n {4}onOpenCard: \(card, \{ onUnpaid, onUndone \} = \{\}\) => openCardSheet\(store, \{\n {6}card, onUnpay: \(c\) => unpayFlow\(store, c, \{ onStale: cards\.rerender, amountsHidden, onUnpaid, onUndone \}\),\n {4}\}\),\n/);
  assert.doesNotMatch(block, /onUnpay: \(\) => \{\}/);
});

// 补做（主控 20:0x 裁定，顾虑 3）：提示条遮不遮跟卡包画面当下一样——用 mountCards 记着的眼睛（cards.amountsHidden()），不只读 storage
test('app.js（第 5 题＋补做）：卡包提示条的眼睛＝卡包页记着的（cards.amountsHidden()）；在 mountCards 之前定义，onPay、onUnpay 各传一次；不再自己读 readHidden', () => {
  const src = noComments(read('js/app.js'));
  assert.match(src, /\nimport \{ HIDE_KEY \} from '\.\/ui\/home\.js';/);
  assert.doesNotMatch(src, /readHidden/, 'app.js 不自己读 storage 的眼睛');
  const a = src.indexOf('const cards = mountCards(');
  const def = src.indexOf('const amountsHidden = ');
  assert.ok(a >= 0 && def >= 0, '找得到 mountCards 与 amountsHidden');
  assert.ok(def < a, 'amountsHidden 在 mountCards 之前定义');
  assert.match(src, /\n {2}const amountsHidden = \(\) => cards\.amountsHidden\(\);\n/);
  assert.equal(src.split('amountsHidden').length - 1, 4, '定义一次（里面呼叫 cards.amountsHidden）、onPay 与 onUnpay 各传一次');
});

test('card-pay.js（第 5 题）：眼睛不自己另找来源——不碰 readHidden、HIDE_KEY、localStorage、hidden-sync、home.js', () => {
  const src = noComments(read('js/ui/card-pay.js'));
  assert.doesNotMatch(src, /readHidden|HIDE_KEY|localStorage|hidden-sync|onHiddenChange|home\.js/);
});

test('sw.js：离线清单有 card-pay.js', () => {
  assert.ok(read('sw.js').includes("'./js/ui/card-pay.js'"));
});
