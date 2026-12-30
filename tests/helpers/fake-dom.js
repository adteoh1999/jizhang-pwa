// 测试用的最小假 DOM（从 tests/card-sheet.test.js 抽出来，多了 document 的事件）：按、打字、focus 都要「看得到、按得到」才做得了。
import assert from 'node:assert/strict';

export class FakeNode {}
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

export function fakeDom() {
  const doc = {};
  const docListeners = [];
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
      style: { setProperty(k, v) { this[k] = String(v); }, getPropertyValue(k) { return this[k] ?? ''; }, removeProperty(k) { delete this[k]; } },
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
      replaceWith(c) { el.parent.insertBefore(c, el); el.remove(); },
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
      cloneNode(deep) { // 同真的 DOM：只抄标签、属性、样式和里面的东西，监听和正在播的动画不会跟着
        const c = doc.createElement(tag);
        c.className = el.className;
        Object.assign(c.attrs, el.attrs);
        for (const [k, v] of Object.entries(el.style)) if (typeof v !== 'function') c.style[k] = v;
        if (deep) c.append(...el.children.map((x) => (x instanceof FakeNode ? x.cloneNode(true) : x)));
        return c;
      },
      closest(sel) {
        for (let n = el; n instanceof FakeNode; n = n.parent) if (matches(n, sel)) return n;
        return null;
      },
      // 同浏览器：藏起来（hidden）、inert、disabled、不在文件里的元素 focus() 不会成功
      focus() { if (reachable(el)) doc.activeElement = el; },
      blur() { if (doc.activeElement === el) doc.activeElement = doc.body; },
      select() {},
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      getAnimations: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    });
    Object.defineProperty(el, 'className', { get: () => cls.join(' '), set: (v) => { cls = String(v).split(/\s+/).filter(Boolean); } });
    Object.defineProperty(el, 'hidden', {
      get: () => el.hasAttribute('hidden'),
      set: (v) => { if (v) el.attrs.hidden = ''; else delete el.attrs.hidden; },
    });
    Object.defineProperty(el, 'textContent', { get: () => textOf(el), set: (v) => { el.replaceChildren(String(v)); } });
    Object.defineProperty(el, 'id', { get: () => el.getAttribute('id') ?? '', set: (v) => el.setAttribute('id', v) });
    Object.defineProperty(el, 'dataset', {
      get: () => {
        const at = (k) => `data-${String(k).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
        return new Proxy({}, { get: (_, k) => el.getAttribute(at(k)) ?? undefined, set: (_, k, v) => { el.setAttribute(at(k), v); return true; } });
      },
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
    createElement: (t) => Object.defineProperty(mk(t), 'ownerDocument', { value: doc, writable: true, configurable: true }),
    createElementNS: (ns, t) => mk(t),
    visibilityState: 'visible', hidden: false,
    addEventListener(type, fn) { docListeners.push({ type, fn }); },
    removeEventListener(type, fn) { const i = docListeners.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) docListeners.splice(i, 1); },
    fire(type) { for (const l of docListeners.filter((x) => x.type === type)) l.fn({ type }); },
    contains: (n) => body.contains(n),
    querySelector: (s) => body.querySelector(s),
    querySelectorAll: (s) => body.querySelectorAll(s),
  });
  return { doc, mk, visible, reachable, textOf, pointerdown: () => docListeners.filter((l) => l.type === 'pointerdown').map((l) => l.fn), docListeners: (type) => docListeners.filter((l) => l.type === type).length };
}

// 事件从 target 冒泡到它「当下」的祖先
export function fire(target, type, extra = {}) {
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
