// 卡包编辑面板（第 4 件 A1 Task 15；设计 §6.1 资料、§6.4 画面、§8、附录 A「编辑面板」与「A1 开工前补的字」；
// 简报 .superpowers/sdd/2026-12-05-cards-loans/task-15-brief.md）：
// js/ui/card-sheet.js 的 openCardSheet(store, { card, onUnpay })——新增一张／编辑：栏位与字、预设、跟着变的规则（类型 → 卡号与开关、
// 到期 → 几月几号与小字）、储存与错误、放弃修改、删除这张、改回还没还；app.js 的 onOpenCard 接上面板。
// 面板跑在最小的假 DOM 上，用真的 sheet.js、dialogs.js、nav.js、components.js 与真的 store（记忆体资料库）。
// 假 DOM 的按、打字、选下拉都要「看得到、按得到」（没被 hidden、inert、disabled 挡住）才做得了，focus 也一样（同浏览器）。
// 计时器用 node:test 的假 setTimeout（面板退场、抖动）；Promise 用 setImmediate 冲掉。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openCardSheet, cardErrorText, dueHintShown, daysInMonth, deleteTitle } from '../js/ui/card-sheet.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { depth, popLayer } from '../js/ui/nav.js';
import { initAnnouncer } from '../js/ui/announce.js';
import { ValidationError } from '../js/model.js';
import { css, blockAfter } from './helpers/css-tokens.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// 去掉 /* */ 与整行、行尾的 // 注释（网址里的 // 前面是冒号，不算）
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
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
const OWNER = 'u-A';
const NOW = Date.parse('2026-12-18T04:00:00.000Z'); // 马来西亚 12-18 12:00（纽约还是 12-17 晚上）
const TODAY = '2026-12-18';
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// 资料库里的一张卡（同步拉回来的形状＋dirty）
const rawCard = (id, o = {}) => ({
  id, kind: 'credit', type: '信用卡', name: 'Maybank', first4: '5412', last4: '3456', due_kind: 'monthly', due_month: null, due_day: 15,
  amount_minor: 125000, record_expense: false, category_id: 'bills', note: '', paid_through: '', start_on: '2026-12-01',
  sort: 0, updated_at: '2026-12-01T00:00:00.000Z', deleted: false, dirty: 0, ...o,
});
const MAY = rawCard(U(1));
const PB = rawCard(U(2), { kind: 'other', type: '车贷', name: 'Public Bank 车贷', first4: '', last4: '', due_day: 1, amount_minor: 98000, record_expense: true, paid_through: '2026-12' });
const GE = rawCard(U(3), { kind: 'other', type: '保险', name: 'Great Eastern', first4: '', last4: '', due_kind: 'yearly', due_month: 3, due_day: 8, amount_minor: 240000, record_expense: true, category_id: 'gone-cat', note: '保单 123' });
const FEE = rawCard(U(4), { kind: 'other', type: '学费', name: '小明', first4: '', last4: '', due_kind: 'none', due_day: null, amount_minor: null, record_expense: true });

async function makeStore(cards = []) {
  const db = createMemoryDb();
  const meta = { ledgerId: L1, owner_user_id: OWNER };
  for (const c of cards) meta[`card:${c.id}`] = { ...c, ledgerId: L1 };
  await db.write({ meta });
  let n = 100;
  const store = createStore({ db, now: () => new Date(NOW), uuid: () => U(++n) });
  await store.init();
  // 记下面板送进 saveCard 的每一次输入（深拷贝），再照常交给真的 saveCard
  const saves = [];
  const save = store.saveCard.bind(store);
  store.saveCard = (input) => { saves.push(structuredClone(input)); return save(input); };
  return { db, store, saves };
}

/**
 * 换上假 DOM、开面板跑 fn；结束关掉所有层、把假计时器跑完、还原全域。
 * open：要编辑的卡 id（不给＝新增）。before(store)：开面板前改资料（例如删分类）。
 * 新增一张要先选类型（用户 2026-12-24）：预设先按 Credit、在「选银行」按「自己写」，名称框空着；fresh: true＝停在刚打开的样子。
 */
async function withSheet(t, { cards = [], open = null, before = null, fresh = false } = {}, fn) {
  const { db, store, saves } = await makeStore(cards);
  if (before) await before(store, db);
  const keys = ['document', 'Node', 'window', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.window = { innerHeight: 844 };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ui = null;
  try {
    // 开面板的那颗按钮（卡包页的「＋」或那一列）：焦点在它上面
    const opener = dom.mk('button');
    dom.doc.body.append(opener);
    opener.focus();
    const unpaid = [];
    const card = open ? store.cardById(open) : null;
    if (open) assert.ok(card, `前提：卡 ${open} 要在`);
    ui = openCardSheet(store, { card, onUnpay: (c) => unpaid.push(c) });
    const focusedOnOpen = dom.doc.activeElement;
    const sheetEl = () => {
      const s = dom.doc.querySelectorAll('.modal-sheet');
      assert.equal(s.length, 1, `.modal-sheet 要刚好一个（现在 ${s.length} 个）`);
      return s[0];
    };
    const panel = sheetEl();
    const one = (sel, root = panel) => {
      const found = root.querySelectorAll(sel);
      assert.equal(found.length, 1, `${sel} 要刚好一个（现在 ${found.length} 个）`);
      return found[0];
    };
    const isOpen = () => dom.doc.querySelectorAll('.modal-sheet').length === 1 && depth() >= 1 && !panel.parent?.inert;
    const assertReach = (el, what) => assert.ok(dom.reachable(el), `${what} 要看得到、按得到`);
    const click = (el, what = '按钮') => { assertReach(el, what); fire(el, 'click'); };
    // 打字：照 maxlength 截断（同浏览器），送 input 事件
    const type = (input, text) => {
      assertReach(input, '输入框');
      const max = input.getAttribute('maxlength');
      input.value = max === null ? text : text.slice(0, Number(max));
      fire(input, 'input');
    };
    const choose = (sel, value) => {
      assertReach(sel, '下拉选单');
      assert.ok(sel.options.some((o) => o.value === String(value)), `下拉选单要有 ${value} 这个选项`);
      sel.value = String(value);
      fire(sel, 'input');
      fire(sel, 'change');
    };
    const byText = (sel, text, root = panel) => {
      const found = root.querySelectorAll(sel).filter((b) => dom.textOf(b) === text);
      assert.equal(found.length, 1, `「${text}」（${sel}）要刚好一个（现在 ${found.length} 个）`);
      return found[0];
    };
    const header = (side) => one(`.modal-sheet-${side}`);
    const save = () => click(header('right'), '储存');
    const cancel = () => click(header('left'), '取消');
    const typeBtn = (label) => byText('.card-type-option', label);
    const dueBtn = (label) => byText('.card-due .segment', label);
    // 选银行（第二层面板）：现在开着的那个；按某一家、按「自己写」。关掉后等退场播完才拿掉
    const picker = () => dom.doc.querySelector('.modal-sheet.is-bank');
    const inPicker = (sel, text) => {
      const p = picker();
      assert.ok(p, '「选银行」要开着');
      click(text ? p.querySelectorAll(sel).find((b) => dom.textOf(b.querySelector('.bank-cell-name')) === text) : one(sel, p), text ?? sel);
      t.mock.timers.tick(400);
    };
    const pickBank = (name) => inPicker('.bank-cell', name);
    const ownName = () => inPicker('.bank-own');
    // 编辑一张名单里有的卡，把名称改成自己写的字：换一家 → 自己写 → 打字
    const rename = (text) => { click(one('.card-bank'), '银行那一行'); ownName(); type(one('.card-name-input'), text); };
    // 最上层的对话框（action sheet 或 alert）：按某颗
    const topDialog = () => {
      const d = dom.doc.querySelectorAll('.action-sheet, .alert');
      return d.length ? d[d.length - 1] : null;
    };
    const press = (label) => {
      const d = topDialog();
      assert.ok(d, `要有对话框可以按「${label}」`);
      click(byText('button', label, d), `对话框的「${label}」`);
    };
    if (!open && !fresh) { click(typeBtn('Credit')); t.mock.timers.tick(180); ownName(); }
    return await fn({
      picker, pickBank, ownName, rename,
      dom, db, store, saves, ui, panel, one, isOpen, click, type, choose, byText, save, cancel, typeBtn, dueBtn,
      topDialog, press, unpaid, opener, focusedOnOpen, header, card,
      tick: (ms) => t.mock.timers.tick(ms),
    });
  } finally {
    // 关掉还开着的层：面板用回传的 close()，上面的对话框（没有 onDismiss）用 popLayer
    try { if (ui) ui.close(); } catch { /* 已经关了 */ }
    for (let i = 0; i < 10 && depth() > 0; i += 1) popLayer();
    t.mock.timers.tick(5000); // 退场计时器（trackExit）跑完，下一条测试的 whenIdle 不被卡住
    t.mock.timers.reset();
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}

// =====================================================================
// 纯函数
// =====================================================================
test('cardErrorText：store 的错误栏位 → 面板上的字；画面上到不了的栏位回 null（照其他错误：「储存失败」对话框）', () => {
  assert.equal(cardErrorText('name'), '名称还没填');
  assert.equal(cardErrorText('name-cardno'), '这串数字像完整卡号，不能存');
  assert.equal(cardErrorText('note-cardno'), '这串数字像完整卡号，不能存');
  assert.equal(cardErrorText('first4'), '卡号要填 4 个数字');
  assert.equal(cardErrorText('last4'), '卡号要填 4 个数字');
  assert.equal(cardErrorText('amount'), '金额格式不对');
  for (const f of ['type', 'due', 'note', 'category', 'period', 'keyword-dup', '', undefined, null]) {
    assert.equal(cardErrorText(f), null, String(f));
  }
});

test('daysInMonth：各月最多几号（2 月到 29：平年由期的计算算月底）', () => {
  assert.deepEqual(Array.from({ length: 12 }, (_, i) => daysInMonth(i + 1)), [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
});

test('dueHintShown（用户 23:3x 选 b）：每月 29–31 号出现、28 号以前不出现；每年只有 2 月 29 号出现；不用 → 不出现', () => {
  for (let d = 1; d <= 31; d += 1) assert.equal(dueHintShown('monthly', null, d), d >= 29, `每月 ${d} 号`);
  for (let m = 1; m <= 12; m += 1) {
    for (let d = 1; d <= daysInMonth(m); d += 1) assert.equal(dueHintShown('yearly', m, d), m === 2 && d === 29, `每年 ${m} 月 ${d} 号`);
  }
  assert.equal(dueHintShown('none', null, null), false);
  assert.equal(dueHintShown('none', 2, 29), false);
});

test('deleteTitle：「要删掉 <cardLabel>吗？」，名称前后接中文不空格、接英文数字空一格（同 nameWith 的规则）', () => {
  assert.equal(deleteTitle({ name: 'Maybank', type: '信用卡' }), '要删掉 Maybank Credit 吗？');            // 附录 A 原文是「Maybank 信用卡」，用户 2026-12-11 改显示 Credit
  assert.equal(deleteTitle({ name: 'Public Bank 车贷', type: '车贷' }), '要删掉 Public Bank 车贷吗？');   // 名称已经以类型结尾
  assert.equal(deleteTitle({ name: '房贷', type: '房贷' }), '要删掉房贷吗？');
  assert.equal(deleteTitle({ name: '小明', type: '学费' }), '要删掉小明 学费吗？');
  assert.equal(deleteTitle({ name: 'Prudential', type: 'AIA' }), '要删掉 Prudential AIA 吗？');
});

// =====================================================================
// 新增一张：栏位、字、预设
// =====================================================================
test('新增：标题「新增一张」，左「取消」右「储存」；刚打开只有 6 个类型，没有预先选好、没有名称、不弹键盘；储存是灰的、面板是矮的', async (t) => {
  await withSheet(t, { fresh: true }, ({ one, header, focusedOnOpen, dom, panel, opener }) => {
    assert.equal(one('.modal-sheet-title').textContent, '新增一张');
    assert.equal(header('left').textContent, '取消');
    assert.equal(header('right').textContent, '储存');
    assert.equal(header('right').disabled, true);
    assert.equal(focusedOnOpen, opener);
    assert.ok(panel.classList.contains('is-short'));
    assert.ok(one('.card-sheet').classList.contains('entry'), '内容照记一笔面板的 .entry 排');
    assert.deepEqual(panel.querySelectorAll('.card-type-option').map((b) => b.getAttribute('aria-pressed')), Array(6).fill('false'));
    assert.deepEqual(one('.card-sheet').children.filter(dom.visible).map((c) => c.className), ['entry-section card-type-field']);
    for (const sel of ['.card-name', '.card-numbers', '.card-due', '.card-amount-field', '.card-record', '.card-category', '.card-note']) assert.equal(dom.visible(one(sel)), false, sel);
  });
});

test('新增：名称（placeholder、maxlength 30、读屏名称「名称」）与备注（「可以不填」、maxlength 200、小字「不要写完整卡号」）', async (t) => {
  await withSheet(t, {}, ({ one, panel, dom }) => {
    const name = one('.card-name-input');
    assert.equal(name.getAttribute('placeholder'), '银行名称');
    assert.equal(name.getAttribute('maxlength'), '30');
    assert.equal(name.getAttribute('type'), 'text');
    assert.equal(name.value, '');
    const nameLabel = panel.querySelector(`#${name.getAttribute('aria-labelledby')}`);
    assert.ok(nameLabel, '名称框用 aria-labelledby 指到标题');
    assert.equal(nameLabel.textContent, '名称');
    const note = one('.card-note-input');
    assert.equal(note.getAttribute('placeholder'), '可以不填');
    assert.equal(note.getAttribute('maxlength'), '200');
    assert.equal(panel.querySelector(`#${note.getAttribute('aria-labelledby')}`).textContent, '备注');
    const hint = one('.card-note-hint');
    assert.equal(hint.textContent, '不要写完整卡号');
    assert.ok(dom.visible(hint));
    assert.ok(note.getAttribute('aria-describedby').split(' ').includes(hint.id), '备注框的说明是那句小字');
  });
});

test('新增：类型六个按钮（aria-pressed），按了 Credit 只有它选中、面板长高；「其他…」的打字框先藏着', async (t) => {
  await withSheet(t, {}, ({ panel, one, dom }) => {
    assert.equal(panel.classList.contains('is-short'), false);
    const btns = panel.querySelectorAll('.card-type-option');
    assert.deepEqual(btns.map((b) => b.textContent), ['Credit', 'Debit', '车贷', '房贷', '保险', '其他…']);
    // 看得到的字是显示字（用户 2026-12-11），data-type 照存的字
    assert.deepEqual(btns.map((b) => b.getAttribute('data-type')), ['信用卡', '借记卡', '车贷', '房贷', '保险', 'custom']);
    assert.deepEqual(btns.map((b) => b.getAttribute('aria-pressed')), ['true', 'false', 'false', 'false', 'false', 'false']);
    for (const b of btns) assert.equal(b.getAttribute('type'), 'button');
    const group = one('.card-types');
    assert.equal(group.getAttribute('role'), 'group');
    assert.equal(panel.querySelector(`#${group.getAttribute('aria-labelledby')}`).textContent, '类型');
    assert.equal(dom.visible(one('.card-type-custom')), false);
  });
});

test('新增：卡号（信用卡才有）前 4 位／后 4 位，数字键盘、maxlength 4，小字照附录 A', async (t) => {
  await withSheet(t, {}, ({ one, panel, dom }) => {
    const sec = one('.card-numbers');
    assert.ok(dom.visible(sec));
    assert.equal(panel.querySelector(`#${sec.querySelector('.card-numbers-group').getAttribute('aria-labelledby')}`).textContent, '卡号');
    const rows = sec.querySelectorAll('.entry-row');
    assert.deepEqual(rows.map((r) => r.querySelector('.entry-row-label').textContent), ['前 4 位', '后 4 位']);
    for (const [sel, row] of [['.card-first4', rows[0]], ['.card-last4', rows[1]]]) {
      const input = one(sel);
      assert.ok(row.contains(input));
      assert.equal(row.tagName, 'LABEL');
      assert.equal(row.getAttribute('for'), input.id);
      assert.equal(input.getAttribute('inputmode'), 'numeric');
      assert.equal(input.getAttribute('maxlength'), '4');
      assert.equal(input.value, '');
    }
    const hint = one('.card-numbers-hint');
    assert.equal(hint.textContent, '只要前后各 4 位，中间会显示 ****。完整卡号、CVV 都不用填');
    assert.ok(one('.card-first4').getAttribute('aria-describedby').split(' ').includes(hint.id));
  });
});

test('新增：到期（每月｜每年｜不用，预设每月）；几号 1–31「1 号」…「31 号」，预设 1 号；几月那列只在每年出现；小字先藏着', async (t) => {
  await withSheet(t, {}, ({ one, panel, dom }) => {
    const segs = panel.querySelectorAll('.card-due .segment');
    assert.deepEqual(segs.map((b) => b.textContent), ['每月', '每年', '不用']);
    assert.deepEqual(segs.map((b) => b.getAttribute('aria-checked')), ['true', 'false', 'false']);
    assert.equal(one('.card-due .segmented').getAttribute('aria-label'), '到期');
    const day = one('.card-day');
    assert.equal(day.tagName, 'SELECT');
    assert.deepEqual(day.options.map((o) => [o.value, o.textContent]), Array.from({ length: 31 }, (_, i) => [String(i + 1), `${i + 1} 号`]));
    assert.equal(day.value, '1');
    assert.equal(one('.card-day-row .entry-row-label').textContent, '几号');
    assert.equal(dom.visible(one('.card-month-row')), false);
    assert.equal(one('.card-month-row .entry-row-label').textContent, '几月');
    assert.deepEqual(one('.card-month').options.map((o) => [o.value, o.textContent]), Array.from({ length: 12 }, (_, i) => [String(i + 1), `${i + 1} 月`]));
    const hint = one('.card-due-hint');
    assert.equal(hint.textContent, '小月没有这天的话，算月底那天');
    assert.equal(dom.visible(hint), false);
  });
});

test('新增：每期金额（数字小数键盘、「可以不填」）；还款时记成支出（role=switch，信用卡预设关＋小字）；分类（支出分类，预设账单）', async (t) => {
  await withSheet(t, {}, ({ one, store, dom }) => {
    const amt = one('.card-amount');
    assert.equal(amt.getAttribute('inputmode'), 'decimal');
    assert.equal(amt.getAttribute('placeholder'), '可以不填');
    assert.equal(amt.closest('.entry-row').querySelector('.entry-row-label').textContent, '每期金额');
    const sw = one('.card-record-switch');
    assert.equal(sw.tagName, 'BUTTON');
    assert.equal(sw.getAttribute('type'), 'button');
    assert.equal(sw.getAttribute('role'), 'switch');
    assert.equal(sw.getAttribute('aria-checked'), 'false', '信用卡预设关');
    assert.equal(one('.card-record-switch .inset-row-label').textContent, '还款时记成支出');
    assert.equal(one('.card-record-switch .tng-switch').getAttribute('aria-hidden'), 'true');
    const hint = one('.card-record-hint');
    assert.equal(hint.textContent, '刷卡时没有每笔都记的才打开，不然会重复算钱');
    assert.ok(dom.visible(hint));
    assert.equal(sw.getAttribute('aria-describedby'), hint.id);
    const cat = one('.card-category-select');
    assert.deepEqual(cat.options.map((o) => [o.value, o.textContent]), store.categories('expense').map((c) => [c.id, c.name]));
    assert.equal(cat.value, 'bills');
    assert.equal(cat.closest('.entry-row').querySelector('.entry-row-label').textContent, '分类');
  });
});

test('新增：底部没有「删除这张」「改回还没还」', async (t) => {
  await withSheet(t, {}, ({ panel }) => {
    assert.equal(panel.querySelectorAll('.card-delete').length, 0);
    assert.equal(panel.querySelectorAll('.card-unpay').length, 0);
    assert.equal(panel.querySelectorAll('.card-sheet-actions').length, 0);
  });
});

// =====================================================================
// 类型 → 卡号、开关跟着变
// =====================================================================
test('新增：改类型——卡号只有信用卡、借记卡有；开关跟着类型（信用卡关、其他开），信用卡的小字只有信用卡有', async (t) => {
  await withSheet(t, {}, ({ one, typeBtn, click, dom }) => {
    const state = () => ({
      pressed: one('.card-type-option[aria-pressed="true"]').textContent,
      numbers: dom.visible(one('.card-numbers')),
      on: one('.card-record-switch').getAttribute('aria-checked'),
      hint: dom.visible(one('.card-record-hint')),
    });
    assert.deepEqual(state(), { pressed: 'Credit', numbers: true, on: 'false', hint: true });
    click(typeBtn('车贷'));
    assert.deepEqual(state(), { pressed: '车贷', numbers: false, on: 'true', hint: false });
    assert.equal(one('.card-record-switch').hasAttribute('aria-describedby'), false, '小字藏起来就不当说明');
    click(typeBtn('Debit'));
    assert.deepEqual(state(), { pressed: 'Debit', numbers: true, on: 'true', hint: false });
    click(typeBtn('房贷'));
    assert.deepEqual(state(), { pressed: '房贷', numbers: false, on: 'true', hint: false });
    click(typeBtn('保险'));
    assert.deepEqual(state(), { pressed: '保险', numbers: false, on: 'true', hint: false });
    click(typeBtn('其他…'));
    assert.deepEqual(state(), { pressed: '其他…', numbers: false, on: 'true', hint: false });
    click(typeBtn('Credit'));
    assert.deepEqual(state(), { pressed: 'Credit', numbers: true, on: 'false', hint: true });
  });
});

test('新增：用户自己碰过开关，之后改类型开关就不再跟着变', async (t) => {
  await withSheet(t, {}, ({ one, typeBtn, click }) => {
    const sw = one('.card-record-switch');
    click(sw);
    assert.equal(sw.getAttribute('aria-checked'), 'true', '按一下打开');
    click(typeBtn('车贷'));
    assert.equal(sw.getAttribute('aria-checked'), 'true');
    click(sw);
    assert.equal(sw.getAttribute('aria-checked'), 'false', '再按一下关掉');
    click(typeBtn('Debit'));
    assert.equal(sw.getAttribute('aria-checked'), 'false', '碰过就不跟着类型变（借记卡本来预设开）');
    click(typeBtn('Credit'));
    click(typeBtn('保险'));
    assert.equal(sw.getAttribute('aria-checked'), 'false');
  });
});

// ---------- 选银行（用户 2026-12-24 选定的设计） ----------
const nameState = ({ one, dom }) => ({
  label: one('.card-name .entry-section-label').textContent,
  bank: dom.visible(one('.card-bank')) ? dom.textOf(one('.card-bank')) : null,
  box: dom.visible(one('.card-name-input')) ? [one('.card-name-input').value, one('.card-name-input').getAttribute('placeholder')] : null,
  fromList: dom.visible(one('.card-from-list')),
});

test('新增：按 Credit／Debit，0.18 秒后跳出「选银行」；选好回来是「银行」那一行（logo＋全名＋换一家），焦点在它上面，储存可以按', async (t) => {
  for (const [label, title] of [['Credit', '有 Credit 卡的'], ['Debit', '有 Debit 卡的']]) {
    await withSheet(t, { fresh: true }, async (u) => {
      const { click, typeBtn, tick, picker, pickBank, one, header, dom, save, saves, panel } = u;
      click(typeBtn(label));
      assert.equal(panel.classList.contains('is-short'), false);
      assert.deepEqual(nameState(u), { label: '银行', bank: '选一家银行', box: null, fromList: false });
      assert.equal(header('right').disabled, true, '还没选银行');
      tick(179);
      assert.equal(picker(), null);
      tick(1);
      assert.equal(picker().querySelector('.bank-title').textContent, title);
      pickBank('Hong Leong Bank');
      assert.equal(picker(), null);
      assert.deepEqual(nameState(u), { label: '银行', bank: 'Hong Leong Bank换一家', box: null, fromList: false });
      assert.equal(dom.doc.activeElement, one('.card-bank'));
      assert.equal(header('right').disabled, false);
      save();
      await settle();
      assert.deepEqual([saves[0].name, saves[0].type], ['Hong Leong Bank', label === 'Credit' ? '信用卡' : '借记卡'], '存银行全名，不存缩写');
    });
  }
});

test('新增：选银行按取消 → 留在「选一家银行」，按它（或再按 Credit）又跳出来；选过以后按 Debit 不再跳、银行留着', async (t) => {
  await withSheet(t, { fresh: true }, (u) => {
    const { click, typeBtn, tick, picker, pickBank, one } = u;
    click(typeBtn('Credit'));
    tick(180);
    click(one('.modal-sheet-left', picker()));
    tick(400);
    assert.equal(nameState(u).bank, '选一家银行');
    click(typeBtn('Credit'));
    tick(180);
    click(one('.modal-sheet-left', picker()));
    tick(400);
    click(one('.card-bank'));
    pickBank('RHB Bank');
    click(typeBtn('Debit'));
    tick(1000);
    assert.equal(picker(), null);
    assert.equal(nameState(u).bank, 'RHB Bank换一家');
  });
});

test('新增：0.18 秒内连按两下只跳一个；马上改车贷、马上取消，都不会再跳出来', async (t) => {
  await withSheet(t, { fresh: true }, ({ click, typeBtn, tick, dom, picker }) => {
    click(typeBtn('Credit'));
    tick(100);
    click(typeBtn('Debit'));
    tick(100);
    assert.equal(picker(), null, '从最后一次按重新算');
    tick(500);
    assert.equal(dom.doc.querySelectorAll('.modal-sheet.is-bank').length, 1);
    assert.equal(picker().querySelector('.bank-title').textContent, '有 Debit 卡的');
  });
  await withSheet(t, { fresh: true }, ({ click, typeBtn, tick, picker }) => {
    click(typeBtn('Credit'));
    click(typeBtn('车贷'));
    tick(1000);
    assert.equal(picker(), null);
  });
  await withSheet(t, { fresh: true }, ({ click, typeBtn, tick, picker, cancel, topDialog, isOpen }) => {
    click(typeBtn('Credit'));
    cancel();
    assert.equal(topDialog(), null, '只选了类型就取消：不问');
    assert.equal(isOpen(), false);
    tick(1000);
    assert.equal(picker(), null);
  });
  await withSheet(t, { cards: [PB], open: PB.id }, ({ click, typeBtn, tick, picker, cancel, topDialog }) => {
    click(typeBtn('Credit'));
    cancel();
    assert.ok(topDialog(), '编辑改了类型：照旧要问');
    tick(1000);
    assert.equal(picker(), null, '正在问要不要放弃：不叠上来');
  });
});

test('新增：没有我的银行，自己写 → 「名称」框（灰字「银行名称」）马上可以打字＋「从名单里选」；找不到时打的字直接填进去、不弹键盘', async (t) => {
  await withSheet(t, { fresh: true }, async (u) => {
    const { click, typeBtn, tick, ownName, picker, one, dom, type, save, saves, pickBank } = u;
    click(typeBtn('Credit'));
    tick(180);
    ownName();
    assert.deepEqual(nameState(u), { label: '名称', bank: null, box: ['', '银行名称'], fromList: true });
    assert.equal(dom.doc.activeElement, one('.card-name-input'));
    type(one('.card-name-input'), '我的银行');
    click(one('.card-from-list'));
    ownName();
    assert.equal(one('.card-name-input').value, '我的银行', '看一看名单又回来：打的字还在');
    assert.equal(dom.doc.activeElement, one('.card-name-input'), '按「自己写」就是要打字');
    click(one('.card-from-list'));
    pickBank('UOB');
    assert.equal(nameState(u).bank, 'UOB换一家');
    click(one('.card-bank'));
    type(one('.entry-input', picker()), 'Bank XYZ');
    ownName();
    assert.deepEqual(nameState(u), { label: '名称', bank: null, box: ['Bank XYZ', '银行名称'], fromList: true });
    assert.notEqual(dom.doc.activeElement, one('.card-name-input'), '名字填好了，不用弹键盘');
    save();
    await settle();
    assert.equal(saves[0].name, 'Bank XYZ');
  });
});

test('新增：写了名称以后再换类型 → 打的字算改动，按取消照旧先问；自己写过了，换走再按 Credit 不再跳选银行', async (t) => {
  await withSheet(t, { fresh: true }, ({ click, typeBtn, tick, ownName, picker, one, type, cancel, topDialog, isOpen }) => {
    click(typeBtn('Credit'));
    tick(180);
    ownName();
    type(one('.card-name-input'), '我的银行');
    click(typeBtn('车贷'));
    click(typeBtn('Credit'));
    tick(1000);
    assert.equal(picker(), null);
    cancel();
    assert.ok(topDialog());
    assert.equal(isOpen(), false, '下面那层停用中，等他答');
  });
});

test('新增：车贷、房贷、保险、其他 → 不跳选银行，「名称」自己写（各自的灰字），同一次点击里就聚焦（iOS 才会弹键盘）', async (t) => {
  for (const [label, eg] of [['车贷', '例如 Myvi 车贷'], ['房贷', '例如 新家房贷'], ['保险', '例如 车险、医药卡'], ['其他…', '例如 手机分期']]) {
    await withSheet(t, { fresh: true }, async (u) => {
      const { click, typeBtn, tick, picker, one, dom, type, header } = u;
      click(typeBtn(label));
      assert.equal(dom.doc.activeElement, one('.card-name-input'));
      assert.deepEqual(nameState(u), { label: '名称', bank: null, box: ['', eg], fromList: false });
      assert.equal(header('right').disabled, true);
      type(one('.card-name-input'), 'Myvi');
      assert.equal(header('right').disabled, false);
      tick(1000);
      assert.equal(picker(), null);
    });
  }
});

test('新增：选了类型，面板从矮的长到平常的高（460 毫秒）；只长一次；长到一半往下拉、关掉，动画先停', async (t) => {
  await withSheet(t, { fresh: true }, ({ click, typeBtn, panel, dom, cancel }) => {
    const anims = [];
    panel.parent.clientHeight = 900;
    Object.defineProperty(panel, 'offsetHeight', { get: () => (panel.classList.contains('is-short') && panel.querySelector('.card-rest').hidden ? 290 : 840) }); // 同浏览器：矮面板的高度跟着内容，栏位一出来就顶到上限
    panel.getBoundingClientRect = () => ({ top: 900 - panel.offsetHeight });
    panel.animate = (kf, opt) => { const a = { kf, opt, cancel() { a.dead = true; } }; anims.push(a); return a; };
    panel.getAnimations = () => anims.filter((a) => !a.dead);
    click(typeBtn('车贷'));
    assert.deepEqual(anims[0].kf, [{ transform: 'translateY(550px)' }, { transform: 'none' }]);
    assert.equal(anims[0].opt.duration, 460);
    click(typeBtn('房贷'));
    assert.equal(anims.length, 1);
    fire(typeBtn('房贷'), 'pointerdown', { button: 0, pointerId: 1, clientY: 0, timeStamp: 0 });
    assert.equal(anims[0].dead, undefined, '按内容不用停');
    fire(panel.querySelector('.modal-sheet-title'), 'pointerdown', { button: 0, pointerId: 1, clientY: 0, timeStamp: 0 });
    assert.equal(anims[0].dead, true, '标题列一按下就停：面板要跟着手指');
    anims[0].dead = false;
    cancel();
    assert.equal(anims[0].dead, true, '关掉也先停，不然滑不下去');
  });
});

test('新增：按了 Credit 马上往下拉面板 → 拉的时候不跳选银行（跳了下面那层会卡住）', async (t) => {
  await withSheet(t, { fresh: true }, ({ click, typeBtn, tick, picker, panel }) => {
    click(typeBtn('Credit'));
    panel.classList.add('is-dragging');
    tick(1000);
    assert.equal(picker(), null);
  });
});

test('其他类型取名叫名单里的银行，改成 Credit → 直接就是那家，不再跳选银行', async (t) => {
  await withSheet(t, { cards: [{ ...FEE, name: 'Public Bank' }], open: FEE.id }, (u) => {
    u.click(u.typeBtn('Credit'));
    u.tick(1000);
    assert.equal(u.picker(), null);
    assert.equal(nameState(u).bank, 'Public Bank换一家');
  });
  // 大小写不一样也认得；存进去的是名单上的全名
  await withSheet(t, { fresh: true }, async (u) => {
    u.click(u.typeBtn('车贷'));
    u.type(u.one('.card-name-input'), 'maybank ');
    u.click(u.typeBtn('Credit'));
    u.save();
    await settle();
    assert.equal(u.saves[0].name, 'Maybank');
  });
});

test('不小心按到 Credit、又按了「自己写」：本来写好的名称还在，改回车贷照旧（不会悄悄清掉）', async (t) => {
  await withSheet(t, { cards: [{ ...FEE, name: 'Myvi 车贷', type: '车贷' }], open: FEE.id }, (u) => {
    u.click(u.typeBtn('Credit'));
    u.tick(180);
    u.ownName();
    assert.deepEqual(nameState(u).box, ['Myvi 车贷', '银行名称']);
    assert.equal(u.dom.doc.activeElement, u.one('.card-name-input'));
    u.click(u.typeBtn('车贷'));
    assert.equal(u.one('.card-name-input').value, 'Myvi 车贷');
    u.cancel();
    assert.equal(u.topDialog(), null, '改回原样就不算有改动');
  });
});

test('储存中按「银行」那一行：不跳选银行（存好后下面那层会关掉，只剩它留在画面上）', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, async (u) => {
    u.save();
    u.click(u.one('.card-bank'));
    assert.equal(u.picker(), null);
    await settle();
    assert.equal(u.saves.length, 1);
  });
});

test('Credit 改成车贷：银行拿掉、名称自己写；改回来银行还在', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, async (u) => {
    const { click, typeBtn, one, dom, header, type, save, saves, tick, picker } = u;
    click(typeBtn('车贷'));
    assert.deepEqual(nameState(u), { label: '名称', bank: null, box: ['', '例如 Myvi 车贷'], fromList: false });
    assert.equal(dom.doc.activeElement, one('.card-name-input'));
    assert.equal(header('right').disabled, true);
    click(typeBtn('Credit'));
    tick(1000);
    assert.equal(picker(), null);
    assert.equal(nameState(u).bank, 'Maybank换一家');
    assert.equal(header('right').disabled, false);
    click(typeBtn('车贷'));
    type(one('.card-name-input'), 'Myvi 车贷');
    save();
    await settle();
    assert.deepEqual([saves[0].name, saves[0].type, saves[0].first4], ['Myvi 车贷', '车贷', '']);
  });
});

test('编辑旧的 Credit：名称在名单里（不管大小写）→「银行」那一行，存回去还是原来的字；不在名单里 → 原名在框里；都不算改动', async (t) => {
  const low = { ...MAY, name: 'maybank' };
  const own = { ...MAY, name: '我的 CIMB' };
  await withSheet(t, { cards: [low], open: MAY.id }, async (u) => {
    assert.equal(nameState(u).bank, 'maybank换一家');
    u.type(u.one('.card-amount'), '88');
    u.save();
    await settle();
    assert.equal(u.saves[0].name, 'maybank');
  });
  await withSheet(t, { cards: [own], open: MAY.id }, (u) => {
    assert.deepEqual(nameState(u), { label: '名称', bank: null, box: ['我的 CIMB', '银行名称'], fromList: true });
    assert.notEqual(u.dom.doc.activeElement, u.one('.card-name-input'));
    u.cancel();
    assert.equal(u.topDialog(), null);
    assert.equal(u.isOpen(), false);
  });
});

test('编辑：改类型开关照卡上的设定，不跟着类型变', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, ({ one, typeBtn, click }) => {
    const sw = one('.card-record-switch');
    assert.equal(sw.getAttribute('aria-checked'), 'false');
    click(typeBtn('车贷'));
    assert.equal(sw.getAttribute('aria-checked'), 'false', '编辑时不跟着类型变');
  });
  await withSheet(t, { cards: [PB], open: PB.id }, ({ one, typeBtn, click }) => {
    const sw = one('.card-record-switch');
    assert.equal(sw.getAttribute('aria-checked'), 'true');
    click(typeBtn('Credit'));
    assert.equal(sw.getAttribute('aria-checked'), 'true');
  });
});

test('「其他…」：出现打字框（读屏名称「类型名称」、placeholder、maxlength 12）；名称还空着就聚焦名称，有名称了才聚焦它；点回预设类型又藏起来', async (t) => {
  await withSheet(t, { fresh: true }, ({ one, typeBtn, click, type, dom }) => {
    click(typeBtn('其他…'));
    assert.equal(dom.doc.activeElement, one('.card-name-input'));
    type(one('.card-name-input'), '手机');
    click(typeBtn('保险'));
    click(typeBtn('其他…'));
    const box = one('.card-type-custom');
    const input = one('.card-type-input');
    assert.ok(dom.visible(box));
    assert.equal(input.getAttribute('aria-label'), '类型名称');
    assert.equal(input.getAttribute('placeholder'), '类型，可以不填，例如学费');
    assert.equal(input.getAttribute('maxlength'), '12');
    assert.equal(dom.doc.activeElement, input, '按「其他…」之后直接可以打字');
    click(typeBtn('保险'));
    assert.equal(dom.visible(box), false);
  });
});

test('改类型到非卡：卡号那块消失，存的卡号是空字串（填过、甚至填错的也一样）', async (t) => {
  await withSheet(t, {}, async ({ one, typeBtn, click, type, save, saves, store, dom }) => {
    type(one('.card-name-input'), 'Public Bank 车贷');
    type(one('.card-first4'), '5412');
    type(one('.card-last4'), '12');      // 填错（不是 4 位），但车贷没有卡号，不该挡
    click(typeBtn('车贷'));
    assert.equal(dom.visible(one('.card-numbers')), false);
    save();
    await settle();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].type, '车贷');
    assert.equal(saves[0].first4, '');
    assert.equal(saves[0].last4, '');
    const [c] = store.cards();
    assert.equal(c.first4, '');
    assert.equal(c.last4, '');
    assert.equal(c.kind, 'other');
  });
});

test('卡号填好又换走再换回信用卡：填过的数字还在（只是藏起来）', async (t) => {
  await withSheet(t, {}, ({ one, typeBtn, click, type }) => {
    type(one('.card-first4'), '5412');
    click(typeBtn('车贷'));
    click(typeBtn('Credit'));
    assert.equal(one('.card-first4').value, '5412');
  });
});

test('「其他…」没打字（或只有空白）→ 类型存成「其他」；有打字存打的字', async (t) => {
  await withSheet(t, {}, async ({ one, typeBtn, click, type, save, saves, store }) => {
    type(one('.card-name-input'), '妈妈');
    click(typeBtn('其他…'));
    type(one('.card-type-input'), '   ');
    save();
    await settle();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].type, '其他', '面板自己就送「其他」（不靠 store 再补一次）');
    const [c] = store.cards();
    assert.equal(c.type, '其他');
    assert.equal(c.kind, 'other');
  });
  await withSheet(t, {}, async ({ one, typeBtn, click, type, save, store }) => {
    type(one('.card-name-input'), '小明');
    click(typeBtn('其他…'));
    type(one('.card-type-input'), '学费');
    save();
    await settle();
    const [c] = store.cards();
    assert.equal(c.type, '学费');
  });
});

// =====================================================================
// 到期 → 几月几号、小字、开关
// =====================================================================
test('到期「不用」：几号、几月、小字、还款时记成支出整行都不显示；换回每月又出现', async (t) => {
  await withSheet(t, {}, ({ one, dueBtn, click, dom }) => {
    click(dueBtn('不用'));
    assert.equal(dom.visible(one('.card-due-rows')), false);
    assert.equal(dom.visible(one('.card-due-hint')), false);
    assert.equal(dom.visible(one('.card-record')), false, '开关整行（连小字）不显示');
    assert.equal(dom.visible(one('.card-record-switch')), false);
    assert.equal(dom.visible(one('.card-record-hint')), false);
    click(dueBtn('每月'));
    assert.ok(dom.visible(one('.card-due-rows')));
    assert.ok(dom.visible(one('.card-record-switch')));
  });
});

test('每年：几月那列出现；日的选项跟着月份最多天数（2 月 29、4 月 30、1 月 31），超过的日改成那个月最后一天', async (t) => {
  await withSheet(t, {}, ({ one, dueBtn, click, choose, dom }) => {
    const day = one('.card-day');
    const month = one('.card-month');
    choose(day, 31);
    click(dueBtn('每年'));
    assert.ok(dom.visible(one('.card-month-row')));
    assert.equal(month.value, '1');
    assert.equal(day.options.length, 31);
    assert.equal(day.value, '31');
    choose(month, 4);
    assert.equal(day.options.length, 30);
    assert.equal(day.options.at(-1).textContent, '30 号');
    assert.equal(day.value, '30', '4 月没有 31 号：改成 30 号');
    choose(month, 2);
    assert.equal(day.options.length, 29);
    assert.equal(day.value, '29');
    choose(day, 10);
    choose(month, 1);
    assert.equal(day.options.length, 31);
    assert.equal(day.value, '10', '日没超过就不动');
    click(dueBtn('每月'));
    assert.equal(dom.visible(one('.card-month-row')), false);
    assert.equal(day.options.length, 31);
  });
});

test('每年 2 月 29 号 → 换回每月：日的选项回到 31 个、日留着 29', async (t) => {
  await withSheet(t, {}, ({ one, dueBtn, click, choose }) => {
    click(dueBtn('每年'));
    choose(one('.card-month'), 2);
    choose(one('.card-day'), 29);
    click(dueBtn('每月'));
    assert.equal(one('.card-day').options.length, 31);
    assert.equal(one('.card-day').value, '29');
  });
});

test('「小月没有这天」小字：每月 28 不出、29／31 出；每年 2 月 29 出、2 月 28 与 3 月 31 不出；切换每月／每年、改月份、改日、不用都跟着变', async (t) => {
  await withSheet(t, {}, ({ one, dueBtn, click, choose, dom }) => {
    const shown = () => dom.visible(one('.card-due-hint'));
    const day = one('.card-day');
    const month = one('.card-month');
    choose(day, 28);
    assert.equal(shown(), false, '每月 28 号');
    choose(day, 29);
    assert.equal(shown(), true, '每月 29 号');
    choose(day, 31);
    assert.equal(shown(), true, '每月 31 号');
    click(dueBtn('每年'));                       // 1 月 31 号
    assert.equal(shown(), false, '每年 1 月 31 号');
    choose(month, 3);
    assert.equal(shown(), false, '每年 3 月 31 号');
    choose(month, 2);                            // 日变 29
    assert.equal(day.value, '29');
    assert.equal(shown(), true, '每年 2 月 29 号');
    choose(day, 28);
    assert.equal(shown(), false, '每年 2 月 28 号');
    choose(day, 29);
    assert.equal(shown(), true);
    click(dueBtn('不用'));
    assert.equal(shown(), false, '不用');
    click(dueBtn('每月'));                       // 每月 29 号
    assert.equal(shown(), true, '换回每月 29 号');
  });
});

test('「小月没有这天」小字出现时是几号下拉的说明，藏起来就不是', async (t) => {
  await withSheet(t, {}, ({ one, choose }) => {
    const day = one('.card-day');
    const hint = one('.card-due-hint');
    assert.equal(day.hasAttribute('aria-describedby'), false);
    choose(day, 30);
    assert.equal(day.getAttribute('aria-describedby'), hint.id);
    choose(day, 2);
    assert.equal(day.hasAttribute('aria-describedby'), false);
  });
});

// =====================================================================
// 储存
// =====================================================================
test('储存新增的信用卡：送进 saveCard 的栏位、存好的卡、面板关掉、念「已储存」', async (t) => {
  await withSheet(t, {}, async ({ one, type, choose, save, saves, store, isOpen, tick }) => {
    type(one('.card-name-input'), ' Maybank ');
    type(one('.card-first4'), '5412');
    type(one('.card-last4'), '3456');
    choose(one('.card-day'), 15);
    type(one('.card-amount'), '1,250');
    type(one('.card-note-input'), '月底前还');
    announced();
    save();
    await settle();
    assert.equal(saves.length, 1);
    const s = saves[0];
    assert.match(s.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, '新增：打开时就定好小写 uuid');
    assert.deepEqual({ ...s, id: 'x' }, {
      id: 'x', name: ' Maybank ', type: '信用卡', first4: '5412', last4: '3456', dueKind: 'monthly', dueMonth: null, dueDay: 15,
      amountMinor: 125000, recordExpense: false, categoryId: 'bills', note: '月底前还',
    });
    const c = store.cardById(s.id);
    assert.ok(c);
    assert.deepEqual(
      [c.name, c.type, c.kind, c.first4, c.last4, c.due_kind, c.due_month, c.due_day, c.amount_minor, c.record_expense, c.category_id, c.note, c.paid_through, c.start_on],
      ['Maybank', '信用卡', 'credit', '5412', '3456', 'monthly', null, 15, 125000, false, 'bills', '月底前还', '', TODAY],
    );
    assert.equal(isOpen(), false, '存好马上关');
    tick(1000);
    assert.deepEqual(announced(), ['已储存']);
  });
});

test('储存：每年 2 月 29 号、没填金额（null）、换分类、借记卡打开开关', async (t) => {
  await withSheet(t, {}, async ({ one, type, typeBtn, click, dueBtn, choose, save, store, saves }) => {
    type(one('.card-name-input'), 'RHB');
    click(typeBtn('Debit'));
    click(dueBtn('每年'));
    choose(one('.card-month'), 2);
    choose(one('.card-day'), 29);
    choose(one('.card-category-select'), 'shopping');
    save();
    await settle();
    assert.deepEqual([saves[0].dueKind, saves[0].dueMonth, saves[0].dueDay, saves[0].amountMinor, saves[0].recordExpense], ['yearly', 2, 29, null, true]);
    const [c] = store.cards();
    assert.deepEqual([c.type, c.kind, c.due_kind, c.due_month, c.due_day, c.amount_minor, c.record_expense, c.category_id], ['借记卡', 'debit', 'yearly', 2, 29, null, true, 'shopping']);
  });
});

test('储存：到期「不用」→ 几月几号送 null、存成没设到期日', async (t) => {
  await withSheet(t, {}, async ({ one, type, dueBtn, click, save, store, saves }) => {
    type(one('.card-name-input'), 'RHB');
    click(dueBtn('不用'));
    save();
    await settle();
    assert.deepEqual([saves[0].dueKind, saves[0].dueMonth, saves[0].dueDay], ['none', null, null]);
    const [c] = store.cards();
    assert.deepEqual([c.due_kind, c.due_month, c.due_day], ['none', null, null]);
  });
});

// ---------- 错误 ----------
const errorOf = (one, section) => one(`${section} .field-error`);

test('名称没填（或只有空白）→ 储存是灰的；万一还是送进去、store 报 name → 名称下面「名称还没填」（读屏会念、框标红、聚焦），没存、面板留着；打字就清掉', async (t) => {
  const err = t.mock.method(console, 'error', () => {});
  await withSheet(t, {}, async ({ one, save, store, isOpen, dom, type, header }) => {
    assert.equal(header('right').disabled, true);
    type(one('.card-name-input'), '   ');
    assert.equal(header('right').disabled, true);
    type(one('.card-name-input'), 'Maybank');
    assert.equal(header('right').disabled, false);
    store.saveCard = async () => { throw new ValidationError('name'); };
    save();
    await settle();
    assert.equal(store.cards().length, 0);
    assert.ok(isOpen());
    const e = errorOf(one, '.card-name');
    assert.equal(e.textContent, '名称还没填');
    assert.ok(dom.visible(e));
    assert.equal(e.getAttribute('role'), 'alert');
    const name = one('.card-name-input');
    assert.equal(name.getAttribute('aria-invalid'), 'true');
    assert.ok(name.getAttribute('aria-describedby').split(' ').includes(e.id));
    assert.equal(dom.doc.activeElement, name);
    assert.ok(one('.card-name').classList.contains('has-error'));
    assert.equal(header('right').disabled, false, '储存钮恢复');
    type(name, 'M');
    assert.equal(dom.visible(e), false);
    assert.equal(name.hasAttribute('aria-invalid'), false);
    assert.equal(one('.card-name').classList.contains('has-error'), false);
  });
  assert.equal(err.mock.callCount(), 0, '栏位错误不进 console');
});

test('名称、备注像完整卡号 → 各自下面「这串数字像完整卡号，不能存」', async (t) => {
  await withSheet(t, {}, async ({ one, save, type, store }) => {
    type(one('.card-name-input'), '4111 1111 1111 1111');
    save();
    await settle();
    assert.equal(errorOf(one, '.card-name').textContent, '这串数字像完整卡号，不能存');
    assert.equal(store.cards().length, 0);
  });
  await withSheet(t, {}, async ({ one, save, type, store, dom }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-note-input'), '卡号 4111-1111-1111-1111');
    save();
    await settle();
    const e = errorOf(one, '.card-note');
    assert.equal(e.textContent, '这串数字像完整卡号，不能存');
    assert.equal(dom.visible(errorOf(one, '.card-name')), false);
    assert.equal(one('.card-note-input').getAttribute('aria-invalid'), 'true');
    assert.deepEqual(one('.card-note-input').getAttribute('aria-describedby').split(' ').sort(), [one('.card-note-hint').id, e.id].sort(), '小字照样是说明');
    assert.equal(dom.doc.activeElement, one('.card-note-input'));
    assert.equal(store.cards().length, 0);
  });
});

test('卡号不是 4 个数字 → 卡号下面「卡号要填 4 个数字」，错的那一格标红聚焦；打字就清掉、说明还原成小字', async (t) => {
  await withSheet(t, {}, async ({ one, save, type, store, dom }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-first4'), '54a2');
    save();
    await settle();
    const e = errorOf(one, '.card-numbers');
    assert.equal(e.textContent, '卡号要填 4 个数字');
    assert.equal(one('.card-first4').getAttribute('aria-invalid'), 'true');
    assert.equal(dom.doc.activeElement, one('.card-first4'));
    assert.equal(store.cards().length, 0);
    type(one('.card-first4'), '5412');
    assert.equal(dom.visible(e), false);
    assert.equal(one('.card-first4').getAttribute('aria-describedby'), one('.card-numbers-hint').id);
  });
  await withSheet(t, {}, async ({ one, save, type, store, dom }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-last4'), '345');
    save();
    await settle();
    assert.equal(errorOf(one, '.card-numbers').textContent, '卡号要填 4 个数字');
    assert.equal(one('.card-last4').getAttribute('aria-invalid'), 'true');
    assert.equal(one('.card-first4').hasAttribute('aria-invalid'), false);
    assert.equal(dom.doc.activeElement, one('.card-last4'));
    assert.equal(store.cards().length, 0);
  });
});

test('卡号前后空白去掉再存（「 5412 」→ 5412）', async (t) => {
  await withSheet(t, {}, async ({ one, save, saves, type, store }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-last4'), '3456');
    // maxlength 4 挡得住打字与贴上；这里直接设值（例如自动填入），确认存之前会去掉前后空白（纵深防御）
    one('.card-first4').value = ' 5412 ';
    save();
    await settle();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].first4, '5412', '送进 saveCard 前就去掉空白');
    assert.equal(store.cards().length, 1, '存进去了（没报卡号错）');
    assert.equal(store.cards()[0].first4, '5412');
  });
});

// 全形数字（中文输入法有时打出来）：用 String.fromCodePoint 组出来，不写跳脱
const wide = (digits) => [...digits].map((c) => String.fromCodePoint(0xFF10 + Number(c))).join('');
const IDEO_SPACE = String.fromCodePoint(0x3000);   // 全形空白
const WIDE_A = String.fromCodePoint(0xFF21);       // 全形 A

test('卡号打成全形数字 → 先转半形（NFKC）再存：送进 saveCard 的是半形 4 位、存得进去；全形加前后空白（含全形空白）也一样', async (t) => {
  await withSheet(t, {}, async ({ one, save, saves, type, store, dom }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-first4'), wide('5412'));
    assert.equal(one('.card-first4').value, wide('5412'), '全形 4 位打得进 maxlength 4（前提）');
    type(one('.card-last4'), wide('3456'));
    save();
    await settle();
    assert.equal(saves.length, 1);
    assert.deepEqual([saves[0].first4, saves[0].last4], ['5412', '3456'], '送进 saveCard 前就转成半形');
    assert.equal(store.cards().length, 1, '存进去了（没报卡号错）');
    assert.deepEqual([store.cards()[0].first4, store.cards()[0].last4], ['5412', '3456']);
    assert.equal(dom.visible(errorOf(one, '.card-numbers')), false);
  });
  await withSheet(t, {}, async ({ one, save, saves, type, store }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-last4'), '3456');
    // 直接设值（例如自动填入）：前面半形空白、后面全形空白
    one('.card-first4').value = ` ${wide('5412')}${IDEO_SPACE}`;
    save();
    await settle();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].first4, '5412');
    assert.equal(store.cards().length, 1);
  });
});

test('卡号打成全形但不是 4 个数字 → 照样「卡号要填 4 个数字」、没存（转半形只换写法，不删字）', async (t) => {
  await withSheet(t, {}, async ({ one, save, saves, type, store }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-first4'), `${wide('54')}${WIDE_A}${wide('2')}`);
    save();
    await settle();
    assert.equal(errorOf(one, '.card-numbers').textContent, '卡号要填 4 个数字');
    assert.equal(one('.card-first4').getAttribute('aria-invalid'), 'true');
    assert.equal(store.cards().length, 0);
    assert.equal(saves.length, 1);
    assert.equal(saves[0].first4, '54A2', '送出去的是转半形后的原字（A 没被删掉）');
  });
  await withSheet(t, {}, async ({ one, save, type, store }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-last4'), wide('345'));
    save();
    await settle();
    assert.equal(errorOf(one, '.card-numbers').textContent, '卡号要填 4 个数字');
    assert.equal(one('.card-last4').getAttribute('aria-invalid'), 'true');
    assert.equal(store.cards().length, 0);
  });
});

test('编辑：卡号改打成同样数字的全形 → 不算有改动（按取消直接关、不问），储存的照样是半形；打成不同数字才问', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, ({ one, type, cancel, topDialog, isOpen, saves }) => {
    type(one('.card-first4'), wide('5412'));
    type(one('.card-last4'), wide('3456'));
    cancel();
    assert.equal(topDialog(), null, '同样的数字：不问');
    assert.equal(isOpen(), false);
    assert.equal(saves.length, 0);
  });
  await withSheet(t, { cards: [MAY], open: MAY.id }, async ({ one, type, cancel, topDialog, press, isOpen }) => {
    type(one('.card-first4'), wide('5413'));
    cancel();
    const d = topDialog();
    assert.ok(d && d.classList.contains('action-sheet'), '不同的数字：要先问（对照组）');
    press('取消');
    await settle();
    assert.ok(isOpen(), '按取消留在面板');
  });
  await withSheet(t, { cards: [MAY], open: MAY.id }, async ({ one, type, save, saves, store }) => {
    type(one('.card-first4'), wide('5412'));
    save();
    await settle();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].first4, '5412');
    assert.equal(store.cardById(MAY.id).first4, '5412');
  });
});

test('卡号报错后换成非卡类型再换回信用卡 → 卡号那块的红框、错误字都清掉，说明还原成小字（填过的字留着）', async (t) => {
  await withSheet(t, {}, async ({ one, save, type, typeBtn, click, dom }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-first4'), '54a2');
    save();
    await settle();
    const e = errorOf(one, '.card-numbers');
    assert.equal(e.textContent, '卡号要填 4 个数字', '前提：先报错');
    assert.ok(one('.card-numbers').classList.contains('has-error'), '前提：红框');
    click(typeBtn('车贷'));
    click(typeBtn('Credit'));
    assert.equal(dom.visible(e), false, '错误字不见');
    assert.equal(e.textContent, '');
    assert.equal(one('.card-numbers').classList.contains('has-error'), false, '没有红框');
    for (const sel of ['.card-first4', '.card-last4']) {
      assert.equal(one(sel).hasAttribute('aria-invalid'), false, `${sel} 不再标错`);
      assert.equal(one(sel).getAttribute('aria-describedby'), one('.card-numbers-hint').id, `${sel} 说明还原成小字`);
    }
    assert.equal(one('.card-first4').value, '54a2', '填过的字留着（只清错误）');
  });
});

test('金额格式不对 → 金额下面「金额格式不对」、没存；名称像卡号时先报名称（照栏位顺序）', async (t) => {
  await withSheet(t, {}, async ({ one, save, type, store, dom }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-amount'), '12.345');
    save();
    await settle();
    assert.equal(errorOf(one, '.card-amount-field').textContent, '金额格式不对');
    assert.equal(dom.doc.activeElement, one('.card-amount'));
    assert.equal(store.cards().length, 0);
  });
  await withSheet(t, {}, async ({ one, save, type, store, dom }) => {
    type(one('.card-name-input'), '4111 1111 1111 1111');
    type(one('.card-amount'), '0');
    save();
    await settle();
    assert.equal(errorOf(one, '.card-name').textContent, '这串数字像完整卡号，不能存');
    assert.equal(dom.visible(errorOf(one, '.card-amount-field')), false);
    type(one('.card-name-input'), 'Maybank');
    save();
    await settle();
    assert.equal(errorOf(one, '.card-amount-field').textContent, '金额格式不对', '0 不是合格的金额');
    assert.equal(store.cards().length, 0);
  });
});

test('store 报画面上到不了的栏位（type、due、note、category）或别的错 →「储存失败／请稍后再试一次。」对话框，console 只记错误种类', async (t) => {
  const err = t.mock.method(console, 'error', () => {});
  for (const thrown of [new ValidationError('type'), new ValidationError('due'), new ValidationError('note'), new ValidationError('category'), new TypeError('boom 5412')]) {
    await withSheet(t, {}, async ({ one, save, type, store, topDialog, press, isOpen, header }) => {
      store.saveCard = async () => { throw thrown; };
      type(one('.card-name-input'), 'Maybank');
      type(one('.card-first4'), '5412');
      type(one('.card-amount'), '88');
      save();
      await settle();
      const d = topDialog();
      assert.ok(d && d.classList.contains('alert'), `${thrown.name} ${thrown.field ?? ''}：要跳对话框`);
      assert.equal(d.querySelector('.alert-title').textContent, '储存失败');
      assert.equal(d.querySelector('.alert-message').textContent, '请稍后再试一次。');
      press('好');
      assert.ok(isOpen(), '面板留着');
      assert.equal(header('right').disabled, false);
      for (const sec of ['.card-name', '.card-numbers', '.card-amount-field', '.card-note']) {
        assert.equal(one(`${sec} .field-error`).hidden, true, `${sec} 不显示栏位错误`);
      }
    });
  }
  const logged = err.mock.calls.map((c) => c.arguments.map(String).join(' '));
  assert.equal(logged.length, 5);
  for (const line of logged) {
    assert.ok(line.startsWith('[cards] '), line);
    assert.doesNotMatch(line, /Maybank|5412|88|boom/, '不记名称、卡号、金额、错误讯息');
  }
});

test('资料库写不进去 → 「储存失败」对话框、卡没存、可以再按一次储存（这次成功、还是同一张 id）', async (t) => {
  const err = t.mock.method(console, 'error', () => {});
  await withSheet(t, {}, async ({ one, save, type, store, db, press, saves, isOpen }) => {
    type(one('.card-name-input'), 'Maybank');
    db.failNextWrite(new Error('disk 5412'));
    save();
    await settle();
    press('好');
    assert.equal(store.cards().length, 0);
    assert.ok(isOpen());
    save();
    await settle();
    assert.equal(store.cards().length, 1);
    assert.equal(saves.length, 2);
    assert.equal(saves[0].id, saves[1].id);
    assert.equal(store.cards()[0].id, saves[0].id);
    assert.equal(isOpen(), false);
  });
  assert.equal(err.mock.callCount(), 1);
  assert.doesNotMatch(String(err.mock.calls[0].arguments[0]), /Maybank|5412|disk/);
});

test('储存中再按储存：只存一次（储存钮先停用）', async (t) => {
  await withSheet(t, {}, async ({ one, save, type, saves, header }) => {
    type(one('.card-name-input'), 'Maybank');
    save();
    assert.equal(header('right').disabled, true);
    fire(header('right'), 'click'); // 直接送 click（停用的钮在浏览器按不到；这里确认程式本身也挡）
    await settle();
    assert.equal(saves.length, 1);
  });
});

// =====================================================================
// 编辑
// =====================================================================
test('编辑：标题「编辑」，栏位带入卡上的资料（信用卡、每月 15 号、金额、开关、分类、备注），名称框没聚焦（编辑不弹键盘，用户 2026-12-10）', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, ({ one, dom, focusedOnOpen, panel, opener }) => {
    assert.equal(one('.modal-sheet-title').textContent, '编辑');
    assert.equal(panel.classList.contains('is-short'), false);
    assert.equal(one('.card-bank-name').textContent, 'Maybank');
    assert.equal(one('.card-type-option[aria-pressed="true"]').textContent, 'Credit');
    assert.equal(one('.card-first4').value, '5412');
    assert.equal(one('.card-last4').value, '3456');
    assert.equal(one('.card-due .segment[aria-checked="true"]').textContent, '每月');
    assert.equal(one('.card-day').value, '15');
    assert.equal(one('.card-amount').value, '1250.00');
    assert.equal(one('.card-record-switch').getAttribute('aria-checked'), 'false');
    assert.equal(one('.card-category-select').value, 'bills');
    assert.equal(one('.card-note-input').value, '');
    // Task 17c-1 第 8 题（主控 20:0x 裁定 A，照 keywords-page.js 编辑时不 focus 的前例）：编辑时什么都不 focus
    assert.notEqual(focusedOnOpen, one('.card-name-input'), '编辑：名称框没聚焦');
    assert.equal(panel.contains(focusedOnOpen), false, '编辑：面板里什么都不 focus（不弹键盘）');
    assert.equal(focusedOnOpen, opener, '焦点留在原本开面板的那颗按钮');
    assert.equal(dom.visible(one('.card-type-custom')), false);
  });
});

test('编辑：每年 3 月 8 号的保险（几月那列出现）；卡的分类已删除 → 显示「其他」；备注带入', async (t) => {
  await withSheet(t, { cards: [GE], open: GE.id }, ({ one, dom }) => {
    assert.equal(one('.card-type-option[aria-pressed="true"]').textContent, '保险');
    assert.equal(dom.visible(one('.card-numbers')), false);
    assert.equal(one('.card-due .segment[aria-checked="true"]').textContent, '每年');
    assert.ok(dom.visible(one('.card-month-row')));
    assert.equal(one('.card-month').value, '3');
    assert.equal(one('.card-day').value, '8');
    assert.equal(one('.card-day').options.length, 31);
    assert.equal(one('.card-category-select').value, 'other');
    assert.equal(one('.card-note-input').value, '保单 123');
    assert.equal(one('.card-record-switch').getAttribute('aria-checked'), 'true');
  });
});

test('编辑：分类被删掉的（包括预设的「账单」）→ 显示「其他」', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id, before: (s) => s.deleteCategory('bills') }, ({ one }) => {
    assert.equal(one('.card-category-select').value, 'other');
    assert.equal(one('.card-category-select').options.some((o) => o.value === 'bills'), false);
  });
});

test('新增：「账单」被删掉 → 预设分类显示「其他」', async (t) => {
  await withSheet(t, { before: (s) => s.deleteCategory('bills') }, ({ one }) => {
    assert.equal(one('.card-category-select').value, 'other');
  });
});

test('编辑：自订类型的卡 →「其他…」选中、框里是原类型；没设到期日 → 「不用」选中、开关那行不显示', async (t) => {
  await withSheet(t, { cards: [FEE], open: FEE.id }, ({ one, dom }) => {
    assert.equal(one('.card-type-option[aria-pressed="true"]').textContent, '其他…');
    assert.ok(dom.visible(one('.card-type-custom')));
    assert.equal(one('.card-type-input').value, '学费');
    assert.equal(one('.card-due .segment[aria-checked="true"]').textContent, '不用');
    assert.equal(dom.visible(one('.card-record')), false);
    assert.equal(one('.card-amount').value, '');
  });
});

test('编辑：自己打的类型刚好是「Credit」（kind other）→「其他…」选中、框里是「Credit」、「Credit」预设按钮没选中；改名称储存 type、kind 不变（用户 2026-12-11：不特别处理；整段审核建议 2）', async (t) => {
  const OWN = rawCard(U(7), { kind: 'other', type: 'Credit', name: 'Grab PayLater', first4: '', last4: '' });
  await withSheet(t, { cards: [OWN], open: OWN.id }, async ({ one, panel, dom, type, save, store, saves }) => {
    assert.equal(one('.card-type-option[aria-pressed="true"]').textContent, '其他…');
    assert.equal(one('.card-type-option[aria-pressed="true"]').getAttribute('data-type'), 'custom');
    assert.equal(panel.querySelector('.card-type-option[data-type="信用卡"]').getAttribute('aria-pressed'), 'false');
    assert.ok(dom.visible(one('.card-type-custom')));
    assert.equal(one('.card-type-input').value, 'Credit');
    assert.equal(dom.visible(one('.card-numbers')), false, '自订类型没有卡号栏');
    type(one('.card-name-input'), 'Grab');
    save();
    await settle();
    assert.equal(saves[0].type, 'Credit');
    const c = store.cardById(OWN.id);
    assert.deepEqual([c.name, c.type, c.kind], ['Grab', 'Credit', 'other']);
  });
});

test('编辑后储存：同一张卡（id 不变）、改到的栏位更新、到期规则没改 paid_through 照留', async (t) => {
  await withSheet(t, { cards: [PB], open: PB.id }, async ({ one, type, save, store, saves, isOpen }) => {
    type(one('.card-amount'), '1000.50');
    save();
    await settle();
    assert.equal(saves[0].id, PB.id);
    const c = store.cardById(PB.id);
    assert.equal(c.amount_minor, 100050);
    assert.equal(c.paid_through, '2026-12');
    assert.equal(c.name, 'Public Bank 车贷');
    assert.equal(store.cards().length, 1);
    assert.equal(isOpen(), false);
  });
});

test('编辑信用卡不改类型、只改名称储存（用户 2026-12-11 显示改 Credit）→ 送进 saveCard 的 type 还是「信用卡」、存好的 kind 还是 credit', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, async ({ one, rename, save, store, saves }) => {
    assert.equal(one('.card-type-option[aria-pressed="true"]').textContent, 'Credit');
    rename('Maybank Visa');
    save();
    await settle();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].type, '信用卡');
    const c = store.cardById(MAY.id);
    assert.deepEqual([c.name, c.type, c.kind], ['Maybank Visa', '信用卡', 'credit']);
  });
  await withSheet(t, { cards: [{ ...MAY, type: '借记卡', kind: 'debit' }], open: MAY.id }, async ({ one, rename, save, store, saves }) => {
    assert.equal(one('.card-type-option[aria-pressed="true"]').textContent, 'Debit');
    rename('Maybank Savings');
    save();
    await settle();
    assert.equal(saves[0].type, '借记卡');
    assert.deepEqual([store.cardById(MAY.id).type, store.cardById(MAY.id).kind], ['借记卡', 'debit']);
  });
});

test('（M-4，用户 10:2x 同意）编辑面板开着时卡被别台删掉，按储存 → 卡带着这次的改动回来，不另外提示', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, async ({ one, type, rename, save, store, topDialog, isOpen }) => {
    rename('Maybank Visa');
    type(one('.card-amount'), '300');
    const { dirty: _d, ...remote } = { ...MAY, deleted: true, updated_at: '2026-12-10T00:00:00.000Z' };
    assert.equal(await store.applyRemote('cards', [remote], { owner: OWNER }), 1);
    assert.equal(store.cardById(MAY.id), undefined, '前提：别台删掉了');
    save();
    await settle();
    const c = store.cardById(MAY.id);
    assert.ok(c, '卡回来了');
    assert.equal(c.deleted, false);
    assert.equal(c.name, 'Maybank Visa');
    assert.equal(c.amount_minor, 30000);
    assert.equal(c.first4, '5412');
    assert.equal(topDialog(), null, '不另外提示');
    assert.equal(isOpen(), false);
  });
});

// =====================================================================
// 放弃修改
// =====================================================================
test('没改东西按取消 → 直接关、不问（新增、编辑、分类已删除显示「其他」的、开关是旧资料非布林的都一样）', async (t) => {
  const odd = rawCard(U(9), { record_expense: 'yes' });
  for (const opts of [{ fresh: true }, {}, { cards: [MAY], open: MAY.id }, { cards: [GE], open: GE.id }, { cards: [FEE], open: FEE.id }, { cards: [odd], open: odd.id }]) {
    await withSheet(t, opts, ({ cancel, topDialog, isOpen, saves }) => {
      cancel();
      assert.equal(topDialog(), null, `${opts.open ?? '新增'}：不问`);
      assert.equal(isOpen(), false);
      assert.equal(saves.length, 0);
    });
  }
});

test('改了又改回原样 → 不算有改动（类型换走再换回、打字再删掉）', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, ({ one, typeBtn, click, type, cancel, topDialog, isOpen }) => {
    click(typeBtn('车贷'));
    click(typeBtn('Credit'));
    type(one('.card-note-input'), 'x');
    type(one('.card-note-input'), '');
    cancel();
    assert.equal(topDialog(), null);
    assert.equal(isOpen(), false);
  });
});

test('有改动按取消 → 先问「放弃这次修改？」：取消就留在面板、资料不变；放弃修改才关、不存', async (t) => {
  const edits = [
    ['名称', ({ rename }) => rename('CIMB')],
    ['银行', ({ one, click, pickBank }) => { click(one('.card-bank')); pickBank('CIMB Bank'); }],
    ['类型', ({ typeBtn, click }) => click(typeBtn('Debit'))],
    ['卡号', ({ one, type }) => type(one('.card-last4'), '0000')],
    ['到期', ({ dueBtn, click }) => click(dueBtn('每年'))],
    ['几号', ({ one, choose }) => choose(one('.card-day'), 20)],
    ['金额', ({ one, type }) => type(one('.card-amount'), '1')],
    ['开关', ({ one, click }) => click(one('.card-record-switch'))],
    ['分类', ({ one, choose }) => choose(one('.card-category-select'), 'food')],
    ['备注', ({ one, type }) => type(one('.card-note-input'), 'a')],
  ];
  for (const [what, edit] of edits) {
    await withSheet(t, { cards: [MAY], open: MAY.id }, async ({ cancel, topDialog, press, isOpen, saves, store, ...rest }) => {
      edit(rest);
      cancel();
      const d = topDialog();
      assert.ok(d && d.classList.contains('action-sheet'), `${what}：要先问`);
      assert.equal(d.querySelector('.sheet-title').textContent, '放弃这次修改？');
      press('取消');
      await settle(); // 两次点按之间（真的手指一定隔着好几轮事件）
      assert.ok(isOpen(), `${what}：取消就留在面板`);
      cancel();
      press('放弃修改');
      await settle();
      assert.equal(isOpen(), false, `${what}：放弃修改才关`);
      assert.equal(saves.length, 0);
      assert.equal(store.cardById(MAY.id).name, 'Maybank');
    });
  }
});

test('新增：只打了名称就按取消也要问；下拉面板（按背景、Esc 同一条路）也问', async (t) => {
  await withSheet(t, {}, async ({ one, type, cancel, topDialog, press, isOpen, dom }) => {
    type(one('.card-name-input'), 'M');
    const overlay = dom.doc.querySelector('.overlay-modal');
    fire(overlay, 'click');   // 点背景
    assert.ok(topDialog(), '点背景也问');
    press('取消');
    await settle();
    assert.ok(isOpen());
    cancel();
    press('放弃修改');
    await settle();
    assert.equal(isOpen(), false);
  });
});

// =====================================================================
// 删除这张
// =====================================================================
test('编辑：底部「删除这张」→ 确认「要删掉 Maybank Credit 吗？」「其他设备上也会一起删掉」［删除］［取消］；取消不删', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, async ({ one, click, topDialog, press, store, isOpen }) => {
    const del = one('.card-delete');
    assert.equal(del.textContent, '删除这张');
    assert.ok(del.classList.contains('entry-delete'));
    click(del);
    const d = topDialog();
    assert.ok(d && d.classList.contains('alert'));
    assert.equal(d.querySelector('.alert-title').textContent, '要删掉 Maybank Credit 吗？');
    assert.equal(d.querySelector('.alert-message').textContent, '其他设备上也会一起删掉');
    assert.deepEqual(d.querySelectorAll('.alert-button').map((b) => b.textContent).sort(), ['删除', '取消'].sort());
    assert.ok(d.querySelectorAll('.alert-button').find((b) => b.textContent === '删除').classList.contains('is-destructive'));
    press('取消');
    await settle();
    assert.ok(store.cardById(MAY.id), '取消不删');
    assert.ok(isOpen());
  });
});

test('删除这张 → 按删除：卡删掉、面板关掉', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, async ({ one, click, press, store, isOpen }) => {
    click(one('.card-delete'));
    press('删除');
    await settle();
    assert.equal(store.cardById(MAY.id), undefined);
    assert.equal(isOpen(), false);
  });
});

test('删除确认的名字用 cardLabel（名称已经以类型结尾就不再接类型）', async (t) => {
  await withSheet(t, { cards: [PB], open: PB.id }, ({ one, click, topDialog }) => {
    click(one('.card-delete'));
    assert.equal(topDialog().querySelector('.alert-title').textContent, '要删掉 Public Bank 车贷吗？');
  });
});

test('删卡失败 →「删除失败／请稍后再试一次。」，面板留着，console 只记错误种类', async (t) => {
  const err = t.mock.method(console, 'error', () => {});
  await withSheet(t, { cards: [MAY], open: MAY.id }, async ({ one, click, press, topDialog, store, db, isOpen }) => {
    click(one('.card-delete'));
    db.failNextWrite(new Error('disk Maybank'));
    press('删除');
    await settle();
    const d = topDialog();
    assert.ok(d && d.classList.contains('alert'));
    assert.equal(d.querySelector('.alert-title').textContent, '删除失败');
    assert.equal(d.querySelector('.alert-message').textContent, '请稍后再试一次。');
    press('好');
    assert.ok(store.cardById(MAY.id));
    assert.ok(isOpen());
  });
  assert.equal(err.mock.callCount(), 1);
  const line = String(err.mock.calls[0].arguments[0]);
  assert.ok(line.startsWith('[cards] '), line);
  assert.doesNotMatch(line, /Maybank|disk/);
});

// Task 18b（整条分支审核 Minor 4）：「储存失败」「删除失败」对话框开不出来（messageDialog 回的 Promise 是 reject）→ 接住：
// 不变成没人接的 rejection（node:test 会把它报成失败）、console 只多一行 [cards] 错误种类、原本的流程（面板留着、可以再按一次）不变。
// 让对话框开不出来：store 丢错之前把 document.createElement 换成会丢错的（面板与删除确认先开好）；再按一次之前换回来
test('18b：储存失败、「储存失败」对话框开不出来 → 接住（没有没人接的 rejection）；console 只多一行错误种类；面板留着、储存钮可以再按（这次存好、面板关）', async (t) => {
  const err = t.mock.method(console, 'error', () => {});
  await withSheet(t, {}, async ({ dom, one, save, type, store, saves, topDialog, isOpen, header }) => {
    type(one('.card-name-input'), 'Maybank');
    type(one('.card-first4'), '5412');
    const realSave = store.saveCard;
    store.saveCard = async () => { throw new TypeError('boom Maybank 5412'); };
    const realCreate = dom.doc.createElement;
    dom.doc.createElement = () => { throw new TypeError('Maybank 5412 对话框'); };
    save();
    await settle();
    dom.doc.createElement = realCreate;
    assert.equal(topDialog(), null, '对话框没开出来');
    assert.ok(isOpen(), '面板留着');
    assert.equal(header('right').disabled, false, '储存钮可以再按');
    const logged = err.mock.calls.map((c) => c.arguments.map(String).join(' '));
    assert.equal(logged.length, 2, `原本那行＋对话框那行（现在：${logged.join(' | ')}）`);
    assert.equal(logged[0], '[cards] 储存卡片失败：TypeError', '原本那行不变');
    assert.match(logged[1], /^\[cards\] [^：]*：TypeError$/, '只记错误种类');
    assert.doesNotMatch(logged.join('\n'), /Maybank|5412|boom/, '不记名称、卡号、讯息');
    store.saveCard = realSave;
    save();
    await settle();
    assert.equal(store.cards().length, 1, '再按一次：存好了');
    assert.equal(saves.length, 1, '前提：失败那次没走到真的 saveCard');
    assert.equal(isOpen(), false, '存好、面板关');
  });
});

test('18b：删卡失败、「删除失败」对话框开不出来 → 接住（没有没人接的 rejection）；console 只多一行错误种类；面板留着、可以再删一次（这次删掉、面板关）', async (t) => {
  const err = t.mock.method(console, 'error', () => {});
  await withSheet(t, { cards: [MAY], open: MAY.id }, async ({ dom, one, click, press, topDialog, store, db, isOpen, tick }) => {
    click(one('.card-delete'));
    db.failNextWrite(new TypeError('disk Maybank'));
    const realCreate = dom.doc.createElement;
    dom.doc.createElement = () => { throw new TypeError('Maybank 5412 对话框'); };
    press('删除');   // 删除确认已经开好；按了之后删卡失败 → 开「删除失败」对话框
    await settle();
    dom.doc.createElement = realCreate;
    tick(1000);      // 删除确认关掉的退场（dialogs.js 400ms 后拿掉）
    assert.equal(depth(), 1, '只剩面板那一层');
    assert.equal(topDialog(), null, '对话框没开出来（删除确认已经关了）');
    assert.ok(store.cardById(MAY.id), '卡还在');
    assert.ok(isOpen(), '面板留着');
    const logged = err.mock.calls.map((c) => c.arguments.map(String).join(' '));
    assert.equal(logged.length, 2, `原本那行＋对话框那行（现在：${logged.join(' | ')}）`);
    assert.equal(logged[0], '[cards] 删卡失败：TypeError', '原本那行不变');
    assert.match(logged[1], /^\[cards\] [^：]*：TypeError$/, '只记错误种类');
    assert.doesNotMatch(logged.join('\n'), /Maybank|5412|disk/, '不记名称、卡号、讯息');
    click(one('.card-delete'));
    press('删除');
    await settle();
    assert.equal(store.cardById(MAY.id), undefined, '再删一次：删掉了');
    assert.equal(isOpen(), false, '面板关');
  });
});

// =====================================================================
// 改回还没还
// =====================================================================
test('「改回还没还」只在 paid_through 不是空的时候出现（没设到期日的卡也不出现）', async (t) => {
  await withSheet(t, { cards: [MAY], open: MAY.id }, ({ panel }) => {
    assert.equal(MAY.paid_through, '');
    assert.equal(panel.querySelectorAll('.card-unpay').length, 0);
  });
  await withSheet(t, { cards: [PB], open: PB.id }, ({ one, panel }) => {
    const b = one('.card-unpay');
    assert.equal(b.textContent, '改回还没还');
    assert.equal(b.getAttribute('type'), 'button');
    const kids = one('.card-sheet-actions').children.filter((c) => c instanceof FakeNode);
    assert.deepEqual(kids.map((c) => c.textContent), ['改回还没还', '删除这张']);
    assert.ok(panel.querySelectorAll('.card-delete').length === 1);
  });
  const odd = rawCard(U(8), { due_kind: 'none', due_day: null, paid_through: '2026-11' });
  await withSheet(t, { cards: [odd], open: odd.id }, ({ panel }) => {
    assert.equal(panel.querySelectorAll('.card-unpay').length, 0, '没设到期日：没有期可以退');
  });
});

test('改回还没还（没改东西）→ 关面板、呼叫 onUnpay(这张卡) 一次', async (t) => {
  await withSheet(t, { cards: [PB], open: PB.id }, async ({ one, click, unpaid, isOpen, topDialog, card }) => {
    click(one('.card-unpay'));
    await settle();
    assert.equal(topDialog(), null, '没改东西不问');
    assert.equal(isOpen(), false);
    assert.equal(unpaid.length, 1);
    assert.equal(unpaid[0], card);
    assert.equal(unpaid[0].id, PB.id);
  });
});

test('改回还没还（有改动）→ 先问放弃修改：取消就留在面板、不呼叫 onUnpay；放弃修改才关面板、呼叫一次、不存', async (t) => {
  await withSheet(t, { cards: [PB], open: PB.id }, async ({ one, click, type, unpaid, isOpen, press, topDialog, saves }) => {
    type(one('.card-amount'), '5');
    click(one('.card-unpay'));
    await settle();
    const ask = topDialog();
    assert.ok(ask, '有改动：要先问');
    assert.equal(ask.querySelector('.sheet-title').textContent, '放弃这次修改？');
    press('取消');
    await settle();
    assert.ok(isOpen());
    assert.equal(unpaid.length, 0);
    click(one('.card-unpay'));
    await settle();
    press('放弃修改');
    await settle();
    assert.equal(isOpen(), false);
    assert.equal(unpaid.length, 1);
    assert.equal(saves.length, 0);
  });
});

// =====================================================================
// 读原始码
// =====================================================================
test('读原始码：卡包页的「＋」、抽出来的那张都在 click 里同步呼叫 onOpenCard（中间没有 await）', () => {
  const page = noComments(read('js/ui/cards-page.js'));
  assert.match(page, /on: \{ click: \(\) => addCard\(\) \},/);
  assert.match(page, /mountWallet\(\{ onTap: tapCard, /);
  assert.match(noComments(read('js/ui/wallet.js')), /onTap: \(\) => \{ finish\(\); const c = cards\.get\(id\); if \(c\) onTap\(c, id === out\); \}/);
  for (const name of ['tapCard', 'addCard']) {
    const a = page.indexOf(`\n  function ${name}(`);
    const b = page.indexOf('\n  }\n', a);
    assert.ok(a >= 0 && b > a, name);
    assert.match(page.slice(a, b), /onOpenCard\((store\.cardById\(card\.id\) \?\? card|null)\)/);
    assert.doesNotMatch(page.slice(a, b), /await|async|\.then\(/, `${name} 是同步的`);
  }
});

test('读原始码：app.js import openCardSheet（最上面那排），卡包的 onOpenCard(card, { onUnpaid, onUndone }) 接到 openCardSheet(store, { card, onUnpay: (c) => unpayFlow(store, c, { onStale: cards.rerender, amountsHidden, onUnpaid, onUndone }) })', () => {
  const src = noComments(read('js/app.js'));
  const imp = "import { openCardSheet } from './ui/card-sheet.js';";
  const at = src.indexOf(imp);
  assert.ok(at >= 0, '要 import openCardSheet');
  const before = src.slice(0, at).split('\n').filter((l) => l.trim() !== '');
  assert.ok(before.every((l) => l.startsWith('import ')), 'import 在最上面那排（前面只有 import）');
  const a = src.indexOf('const cards = mountCards(');
  assert.ok(a >= 0);
  const b = src.indexOf('\n  });\n', a);
  assert.ok(b > a);
  const block = src.slice(a, b);
  // Task 17c-1 第 5 题：unpayFlow 多传 amountsHidden；Task 17c-2 M5：卡包页给的 { onUnpaid, onUndone } 照转给 unpayFlow
  assert.match(block, /\n {4}onOpenCard: \(card, \{ onUnpaid, onUndone \} = \{\}\) => openCardSheet\(store, \{\n {6}card, onUnpay: \(c\) => unpayFlow\(store, c, \{ onStale: cards\.rerender, amountsHidden, onUnpaid, onUndone \}\),\n {4}\}\),\n/);
  assert.doesNotMatch(block, /onOpenCard: \(\) => \{\}/);
  assert.doesNotMatch(block, /onOpenCard: async/);
});

test('读原始码：console 只记错误种类（不记 e.message、名称、卡号、金额、备注）', () => {
  const src = noComments(read('js/ui/card-sheet.js'));
  const lines = src.split('\n').filter((l) => /console\./.test(l));
  assert.ok(lines.length >= 2, `至少储存、删卡两处（现在 ${lines.length}）`);
  for (const l of lines) {
    assert.match(l, /console\.error\(`\[cards\] /, l);
    assert.doesNotMatch(l, /\.message|\.name\b(?!\()|first4|last4|amount|note|\.value|card\b(?!s\])/, l);
  }
});

// =====================================================================
// 样子（读 CSS）
// =====================================================================
// pos 所在的最外层区块的开头字（左大括号前面那段，例如 '@media (prefers-contrast: more)'）；不在任何区块里回 null
function outerPrelude(src, pos) {
  let depth = 0;
  let from = 0;
  let prelude = null;
  for (let k = 0; k < pos; k++) {
    const ch = src[k];
    if (ch === '{') {
      if (depth++ === 0) prelude = src.slice(from, k).trim();
    } else if (ch === '}') {
      if (--depth === 0) { from = k + 1; prelude = null; }
    } else if (ch === ';' && depth === 0) from = k + 1;
  }
  return depth > 0 ? prelude : null;
}

test('CSS：类型按钮一排 3 个（字大放不下自动变少）、至少 44 高、选中用 --sel-bg／--sel-ink；增加对比度加一圈实线', () => {
  const grid = blockAfter(css, '\n.card-types {');
  assert.match(grid, /display: grid;/);
  assert.match(grid, /grid-template-columns: repeat\(auto-fill, minmax\(max\(calc\(\(100% - 17px\) \/ 3\), calc\(3em \+ 20px\)\), 1fr\)\);/);
  const btn = blockAfter(css, '\n.card-type-option {');
  assert.match(btn, /min-height: var\(--hit\);/);
  const on = blockAfter(css, '\n.card-type-option[aria-pressed="true"] {');
  assert.match(on, /background: var\(--sel-bg\);/);
  assert.match(on, /color: var\(--sel-ink\);/);
  const hcAt = css.indexOf('.card-type-option { box-shadow: 0 0 0 1px var(--ink-2); }');
  assert.ok(hcAt >= 0, '增加对比度那条');
  assert.equal(outerPrelude(css, hcAt), '@media (prefers-contrast: more)', '写在 @media (prefers-contrast: more) 里');
  assert.equal(outerPrelude(css, css.indexOf('\n.card-type-option {') + 1), null, '基础规则在最外层（小函数自己的对照）');
});

test('CSS：增加对比度时错误红框同记一笔的金额错误——外圈 border 也换红、只留红色内框（不带 --row-shadow 的亮边与投影），排在基础规则之后', () => {
  const base = css.indexOf('\n.card-sheet .has-error .entry-card { box-shadow: inset 0 0 0 1px var(--red), var(--row-shadow); }');
  assert.ok(base >= 0, '基础规则');
  const hcAt = css.indexOf('.card-sheet .has-error .entry-card { border-color: var(--red); box-shadow: inset 0 0 0 1px var(--red); }');
  assert.ok(hcAt >= 0, '增加对比度那条');
  assert.equal(outerPrelude(css, hcAt), '@media (prefers-contrast: more)', '写在 @media (prefers-contrast: more) 里');
  assert.ok(hcAt > base, '同优先度（0,3,0），要排在基础规则之后才盖得过');
});

test('CSS：下拉选单是灰胶囊（同记一笔的日期），字至少 16px（iOS 聚焦不放大）；几月那列藏起来时几号那列上面不画分隔线', () => {
  const sel = blockAfter(css, '\n.card-select {');
  for (const want of [/appearance: none;/, /background: var\(--seg-track\);/, /border-radius: 10px;/, /min-height: 34px;/]) assert.match(sel, want);
  assert.match(blockAfter(css, '\n.entry-input {'), /font-size: max\(16px, 1rem\);/, '选单、输入框都带 .entry-input');
  assert.match(css, /\n\.card-month-row\[hidden\] \+ \.entry-row::before \{ display: none; \}/);
  assert.match(blockAfter(css, '\n.card-sheet .entry-row {'), /flex-wrap: wrap;/, '大字级放不下就换行');
  assert.match(css, /\n\.card-sheet \.has-error \.entry-card \{ box-shadow: inset 0 0 0 1px var\(--red\), var\(--row-shadow\); \}/);
  assert.match(css, /\n\.entry-delete\.card-unpay \{ color: var\(--ink\); \}/);
});
