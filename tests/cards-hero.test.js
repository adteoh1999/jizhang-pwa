// 卡包大卡（第 4 件 A1 Task 13；设计 §6.4、§8「大卡显示什么」、附录 A「大卡与清单」「卡片上」）：
// js/ui/cards-page.js 画的柠檬大卡——五种 mode 画什么、点哪里开哪张、「我还了」；亮光层只挂一次、重画不清掉亮光层；
// 按住看亮光之后放开不算点（同 spotlight.js 的 HOLD、SLOP；按着时被重画也一样）；眼睛隐藏时卡号、金额变圆点、读屏念「已隐藏」；
// 内容没变不换节点；坏卡先滤掉、画内容出错不往外丢。
// DOM 用最小的假 DOM（照 tests/cards-page.test.js、tests/spotlight.test.js）；事件从 target 冒泡到它「当下」的祖先（同浏览器）。
// 时间：Date 与 setTimeout 用 node:test 的假计时器、performance.now 换成假时钟，advance 一起推。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountCards } from '../js/ui/cards-page.js';
import { cardState } from '../js/card-periods.js';
import { setHiddenAll } from '../js/ui/hidden-sync.js';
import { MASK } from '../js/ui/home.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// 去掉 /* */ 与整行、行尾的 // 注释（网址里的 // 前面是冒号，不算）
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const count = (s, sub) => s.split(sub).length - 1;

// 马来西亚 2026-12-06 12:00（纽约还是 12-05 晚上；「今天」一律 todayMY）
const NOW = Date.UTC(2026, 11, 6, 4, 0);

// ---------------- 卡片（今天＝2026-12-06） ----------------
// 每月 1 号、11 月那期还了 → 12-01 那期没还 → 已过 5 天（urgent，最急）
const OVER = Object.freeze({
  id: 'c-over', name: 'CIMB', type: '信用卡', due_kind: 'monthly', due_month: null, due_day: 1,
  start_on: '2026-01-01', paid_through: '2026-11', first4: '4364', last4: '0921', amount_minor: 125000,
});
// 同上、卡号金额都没填
const OVER_BARE = Object.freeze({ ...OVER, id: 'c-over-bare', name: '房贷', type: '房贷', first4: '', last4: '', amount_minor: null });
// 每月 20 号、11 月那期还了 → 还有 14 天（不急）；下一笔 12-20
const FAR = Object.freeze({
  id: 'c-far', name: 'Hong Leong', type: '房贷', due_kind: 'monthly', due_month: null, due_day: 20,
  start_on: '2026-01-01', paid_through: '2026-11', first4: '', last4: '', amount_minor: 238000,
});
// 每月 15 号、已经提早还了 12 月那期 → 这期还了；下一笔 2027-01-15
const PAID = Object.freeze({
  id: 'c-paid', name: 'Maybank', type: '信用卡', due_kind: 'monthly', due_month: null, due_day: 15,
  start_on: '2026-01-01', paid_through: '2026-12', first4: '5412', last4: '3456', amount_minor: null,
});
// 没设到期日
const NODUE = Object.freeze({
  id: 'c-none', name: '学费', type: '学费', due_kind: 'none', due_month: null, due_day: null,
  start_on: '2026-01-01', paid_through: '', first4: '', last4: '', amount_minor: null,
});
const MODES = {
  urgent: [FAR, OVER],
  allPaid: [PAID, NODUE],
  quiet: [PAID, FAR],
  noDue: [NODUE],
  empty: [],
};

// ---------------- 假 DOM ----------------
class FakeNode {}
// onReplace(el, kids)：每次 replaceChildren 先叫它（Task 14 修正轮 1：「画大卡丢错」那条用来在换内容时丢错）
function fakeDom({ onReplace = null } = {}) {
  const docListeners = [];
  const adopt = (parent, c, at) => {
    if (c === null || c === undefined) return;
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
  const textOf = (n) => (n instanceof FakeNode ? n.children.map(textOf).join('') : String(n));
  const mk = (tag) => {
    const el = new FakeNode();
    let cls = [];
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [], parent: null, listeners: [], style: {}, tabIndex: 0,
      setAttribute(k, v) { el.attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null; },
      hasAttribute(k) { return Object.prototype.hasOwnProperty.call(el.attrs, k); },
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
        if (onReplace) onReplace(el, cs);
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
      addEventListener(type, fn, opts) { el.listeners.push({ type, fn, opts }); },
      removeEventListener(type, fn) { el.listeners = el.listeners.filter((l) => !(l.type === type && l.fn === fn)); },
      // 只认单一 class 选择器（实作要用就够了）
      closest(sel) {
        assert.match(sel, /^\.[\w-]+$/, `假 DOM 的 closest 只认单一 class：${sel}`);
        for (let n = el; n; n = n.parent) if (n.classList.contains(sel.slice(1))) return n;
        return null;
      },
      querySelectorAll(sel) {
        assert.match(sel, /^\.[\w-]+$/, `假 DOM 只认单一 class 选择器：${sel}`);
        const want = sel.slice(1);
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (!(c instanceof FakeNode)) continue;
            if (c.classList.contains(want)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] ?? null; },
      getBoundingClientRect: () => ({ left: 20, top: 100, right: 370, bottom: 400, width: 350, height: 300 }),
      focus() {},
    });
    Object.defineProperty(el, 'className', { get: () => cls.join(' '), set: (v) => { cls = String(v).split(/\s+/).filter(Boolean); } });
    Object.defineProperty(el, 'hidden', {
      get: () => el.hasAttribute('hidden'),
      set: (v) => { if (v) el.attrs.hidden = ''; else delete el.attrs.hidden; },
    });
    Object.defineProperty(el, 'textContent', { get: () => textOf(el), set: (v) => { el.replaceChildren(String(v)); } });
    return el;
  };
  const document = {
    createElement: (tag) => mk(tag),
    createElementNS: (ns, tag) => mk(tag),
    activeElement: null,
    visibilityState: 'visible',
    hidden: false,
    addEventListener(type, fn) { docListeners.push({ type, fn }); },
  };
  return { document, mk };
}

// 照 app.js mountShell 建的分页：section > h1.large-title「卡包」＋ div.screen-content
function cardsScreen(mk) {
  const s = mk('section');
  s.setAttribute('data-screen', 'cards');
  s.className = 'screen';
  const t = mk('h1');
  t.className = 'large-title';
  t.append('卡包');
  const c = mk('div');
  c.className = 'screen-content';
  s.append(t, c);
  return s;
}

function fakeStore(list) {
  const subs = new Set();
  return {
    list,
    cards() { return this.list.map((c) => ({ ...c })); },
    // Task 14：「我还了」结束后看那张卡的 paid_through（同真的 store：删了回 undefined）
    cardById(id) { const c = this.list.find((x) => x.id === id); return c ? { ...c } : undefined; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    notify() { for (const fn of [...subs]) fn(); },
  };
}

function memStorage(init = {}) {
  const map = new Map(Object.entries(init));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

// 事件从 target 冒泡到它「当下」的祖先（target 被移出大卡就到不了大卡，同浏览器）
function dispatch(target, ev) {
  for (let n = target; n; n = n.parent) for (const l of n.listeners.filter((x) => x.type === ev.type)) l.fn(ev);
  return ev;
}
const touchEv = (type, target, points) => ({
  type, target, cancelable: true, defaultPrevented: false,
  touches: points.map(([x, y]) => ({ clientX: x, clientY: y })),
  preventDefault() { this.defaultPrevented = true; },
});
const click = (el) => dispatch(el, { type: 'click', target: el, preventDefault() {} });
const firstEl = (n) => n.children.find((c) => c instanceof FakeNode);
// 某个节点底下的所有元素（含自己）
function allEls(n) {
  const out = [n];
  for (const c of n.children) if (c instanceof FakeNode) out.push(...allEls(c));
  return out;
}
// 画面上看得到的字：跳过 .sr-only
const visibleText = (n) => (n instanceof FakeNode ? (n.classList.contains('sr-only') ? '' : n.children.map(visibleText).join('')) : String(n));
// 读屏念得到的字：跳过 aria-hidden="true" 的整棵（按钮有 aria-label 就念 aria-label）
function readable(n) {
  if (!(n instanceof FakeNode)) return String(n);
  if (n.getAttribute('aria-hidden') === 'true') return '';
  if (n.getAttribute('aria-label') !== null) return ` ${n.getAttribute('aria-label')} `;
  return n.children.map(readable).join('');
}

/**
 * 换上假 DOM、挂好卡包页跑 fn；结束还原全域与假计时器（同一条测试可以再呼叫一次）。
 * 注意：hidden-sync 的订阅是模组层级、前面测试挂的页也会收到后面的 setHiddenAll，每条测试只检查自己这一页。
 */
function withPage(t, { cards = [], reduced = false, storage = memStorage(), store = null, onReplace = null } = {}, fn) {
  const keys = ['document', 'Node', 'Element', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'window'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom({ onReplace });
  let clock = 50000;
  let rm = reduced;
  const raf = new Map();
  let rid = 0;
  globalThis.window = { innerHeight: 844 };   // Task 14：enter() 的清单错开进场量视窗高
  globalThis.document = dom.document;
  globalThis.Node = FakeNode;
  globalThis.Element = FakeNode;
  globalThis.matchMedia = (q) => ({ matches: rm && q === '(prefers-reduced-motion: reduce)' });
  globalThis.requestAnimationFrame = (cb) => { raf.set(++rid, cb); return rid; };
  globalThis.cancelAnimationFrame = (id) => { raf.delete(id); };
  globalThis.performance = { now: () => clock };
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: NOW });
  try {
    const screen = cardsScreen(dom.mk);
    const st = store ?? fakeStore([...cards]);
    const badges = [];
    const opened = [];
    const paid = [];
    const page = mountCards(screen, st, {
      storage, onBadge: (n) => badges.push(n), onOpenCard: (c) => opened.push(c), onPay: (c) => paid.push(c),
    });
    const all = (sel) => screen.querySelectorAll(sel);
    const one = (sel) => {
      const found = all(sel);
      assert.equal(found.length, 1, `${sel} 要刚好一个（现在 ${found.length} 个）`);
      return found[0];
    };
    const advance = (ms) => { clock += ms; t.mock.timers.tick(ms); };
    // 一次手势：在 target 上按下 → （move 有给就在 50ms 时移动那么多 px）→ 按住 hold ms → 放开
    const gesture = (target, { hold, move = 0 }) => {
      dispatch(target, touchEv('touchstart', target, [[100, 150]]));
      if (move) {
        advance(Math.min(50, hold));
        dispatch(target, touchEv('touchmove', target, [[100 + move, 150]]));
        advance(hold - Math.min(50, hold));
      } else advance(hold);
      dispatch(target, touchEv('touchend', target, []));
    };
    return fn({ dom, screen, store: st, storage, badges, opened, paid, page, all, one, advance, gesture, setReduced: (v) => { rm = v; } });
  } finally {
    t.mock.timers.reset();
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}

// ---------------- 结构 ----------------
test('大卡结构：div.home-card-wrap.cards-hero-wrap > article.home-card.cards-hero > [span.spot-clip（亮光层，第一个）、div.cards-hero-body]，放在 .cards-hero-slot', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one }) => {
    const wrap = one('.cards-hero-wrap');
    const hero = one('.cards-hero');
    const body = one('.cards-hero-body');
    assert.equal(wrap.parent, one('.cards-hero-slot'));
    assert.equal(wrap.tagName, 'DIV');
    assert.ok(wrap.classList.contains('home-card-wrap'), '吃首页后叠两张的样式');
    assert.equal(hero.parent, wrap);
    assert.equal(hero.tagName, 'ARTICLE');
    assert.ok(hero.classList.contains('home-card'), '吃首页柠檬卡、按压、亮光的样式');
    assert.equal(hero.children.length, 2);
    assert.equal(hero.children[0].className, 'spot-clip');
    assert.equal(hero.children[1], body);
  });
});

// ---------------- 五种 mode 画什么、点哪里开哪张 ----------------
test('urgent：上方「最先要还」、名称＋类型、大字状态（已过 5 天）、卡号一行、金额一行、到期规则；main 开那张、「我还了」呼叫 onPay(那张)', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one, all, opened, paid }) => {
    assert.equal(one('.cards-hero-kicker').textContent, '最先要还');
    assert.equal(one('.cards-hero-name').textContent, 'CIMB');
    assert.equal(one('.cards-hero-type').textContent, 'Credit');
    const status = one('.cards-hero-status');
    assert.equal(status.textContent, '已过 5 天');
    assert.ok(status.classList.contains('is-over'), '已过期有 is-over（CSS 只把小圆点改成 --over-text）');
    assert.equal(visibleText(one('.cards-hero-num')), '4364 **** 0921');
    assert.equal(visibleText(one('.cards-hero-amt')), 'RM 1,250.00 / 月');
    assert.equal(one('.cards-hero-rule').textContent, '每月 1 号');
    assert.equal(all('.cards-hero-title').length, 0, 'urgent 没有 title／sub');
    const main = one('.cards-hero-main');
    const pay = one('.cards-pay');
    assert.equal(main.tagName, 'BUTTON');
    assert.equal(main.getAttribute('type'), 'button');
    assert.equal(pay.tagName, 'BUTTON');
    assert.equal(pay.getAttribute('type'), 'button');
    assert.equal(pay.textContent, '我还了');
    assert.equal(pay.getAttribute('aria-label'), 'CIMB 我还了', '读屏＝payLabel(card)');
    click(main);
    assert.deepEqual(opened.map((c) => c.id), ['c-over']);
    assert.deepEqual(paid, []);
    click(pay);
    assert.deepEqual(paid.map((c) => c.id), ['c-over']);
    assert.deepEqual(opened.map((c) => c.id), ['c-over'], '按「我还了」不会顺便开编辑');
  });
});

test('urgent（用户 2026-12-11）：大卡类型显示字——借记卡「Debit」、车贷照旧「车贷」；名称、类型分开放，名称里有 Credit 也照样显示类型（不经过 cardLabel，同改前「Public Bank 车贷」＋「车贷」）', (t) => {
  for (const [card, name, type] of [
    [{ ...OVER, id: 'c-over-debit', type: '借记卡' }, 'CIMB', 'Debit'],
    [{ ...OVER, id: 'c-over-loan', name: 'Public Bank', type: '车贷' }, 'Public Bank', '车贷'],
    [{ ...OVER, id: 'c-over-word', name: 'Public Bank Credit Card' }, 'Public Bank Credit Card', 'Credit'],
  ]) {
    withPage(t, { cards: [Object.freeze(card)] }, ({ one }) => {
      assert.equal(one('.cards-hero-name').textContent, name);
      assert.equal(one('.cards-hero-type').textContent, type, name);
    });
  }
});

test('urgent：卡号、金额没填就没有那一行；到期规则照有（今天到期的状态是「今天到期」）', (t) => {
  withPage(t, { cards: [OVER_BARE] }, ({ one, all }) => {
    assert.equal(all('.cards-hero-num').length, 0);
    assert.equal(all('.cards-hero-amt').length, 0);
    assert.equal(one('.cards-hero-rule').textContent, '每月 1 号');
    assert.equal(one('.cards-hero-name').textContent, '房贷');
    assert.equal(one('.cards-pay').getAttribute('aria-label'), '房贷我还了', '名称是中文：不空格（nameWith）');
  });
  const TODAY = Object.freeze({ ...OVER_BARE, id: 'c-today', due_day: 6 });
  withPage(t, { cards: [TODAY] }, ({ one }) => {
    const status = one('.cards-hero-status');
    assert.equal(status.textContent, '今天到期');
    assert.ok(!status.classList.contains('is-over'), '今天到期没有已过期的红点');
    assert.equal(one('.cards-hero-rule').textContent, '每月 6 号');
  });
});

test('allPaid：大字「这期都还了 ✓」、下一行「下一笔：Maybank · 1 月 15 号」；main 开下一笔那张；没有「我还了」、没有「最先要还」', (t) => {
  withPage(t, { cards: MODES.allPaid }, ({ one, all, opened }) => {
    assert.equal(one('.cards-hero-title').textContent, '这期都还了 ✓');
    assert.equal(one('.cards-hero-sub').textContent, '下一笔：Maybank · 1 月 15 号');
    assert.equal(all('.cards-pay').length, 0);
    assert.equal(all('.cards-hero-kicker').length, 0);
    const main = one('.cards-hero-main');
    assert.equal(one('.cards-hero-title').parent, main, '字在 main 里');
    click(main);
    assert.deepEqual(opened.map((c) => c.id), ['c-paid']);
  });
});

test('quiet：大字「这几天不用还」、下一行「下一笔：Hong Leong · 12 月 20 号」；main 开下一笔那张；没有「我还了」', (t) => {
  withPage(t, { cards: MODES.quiet }, ({ one, all, opened }) => {
    assert.equal(one('.cards-hero-title').textContent, '这几天不用还');
    assert.equal(one('.cards-hero-sub').textContent, '下一笔：Hong Leong · 12 月 20 号');
    assert.equal(all('.cards-pay').length, 0);
    click(one('.cards-hero-main'));
    assert.deepEqual(opened.map((c) => c.id), ['c-far']);
  });
});

test('noDue：只有字「没有要还的」，没有 main、没有「我还了」；大卡照显示', (t) => {
  withPage(t, { cards: MODES.noDue }, ({ one, all }) => {
    assert.equal(one('.cards-hero-title').textContent, '没有要还的');
    assert.equal(all('.cards-hero-main').length, 0);
    assert.equal(all('.cards-pay').length, 0);
    assert.equal(all('.cards-hero-sub').length, 0);
    assert.equal(one('.cards-hero-wrap').hidden, false);
    assert.equal(one('.cards-hero-body').children.length, 1);
  });
});

test('empty：整个大卡包装层 hidden、内容清空；之后有卡又出现', (t) => {
  withPage(t, { cards: MODES.empty }, ({ one, store }) => {
    assert.equal(one('.cards-hero-wrap').hidden, true);
    assert.equal(one('.cards-hero-body').children.length, 0);
    store.list = MODES.noDue;
    store.notify();
    assert.equal(one('.cards-hero-wrap').hidden, false);
    assert.equal(one('.cards-hero-title').textContent, '没有要还的');
  });
});

test('按钮不放进按钮里：大卡里每个 button 底下都没有别的 button（main 与「我还了」是兄弟层，不是包含）', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one }) => {
    const buttons = allEls(one('.cards-hero')).filter((e) => e.tagName === 'BUTTON');
    assert.equal(buttons.length, 2, 'urgent 有 main 与「我还了」两个按钮');
    for (const b of buttons) {
      assert.equal(allEls(b).filter((e) => e !== b && e.tagName === 'BUTTON').length, 0, `${b.className} 里不能有按钮`);
    }
  });
});

// ---------------- 亮光层：只挂一次、重画不清掉 ----------------
test('重画五种 mode（store 通知、rerender、enter）：大卡、包装层、body 都是同一个元素；第一个子元素一直是 .spot-clip、只有一个；触控监听不变多', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one, all, store, page }) => {
    const wrap = one('.cards-hero-wrap');
    const hero = one('.cards-hero');
    const body = one('.cards-hero-body');
    const clip = hero.children[0];
    const listeners = hero.listeners.length;
    assert.equal(hero.listeners.filter((l) => l.type === 'touchstart').length, 2, '亮光一份、卡包页自己一份');
    const seq = ['allPaid', 'quiet', 'noDue', 'empty', 'urgent', 'quiet'];
    seq.forEach((mode, i) => {
      store.list = MODES[mode];
      if (i % 3 === 0) store.notify(); else if (i % 3 === 1) page.rerender(); else page.enter();
      assert.equal(one('.cards-hero-wrap'), wrap, mode);
      assert.equal(one('.cards-hero'), hero, mode);
      assert.equal(one('.cards-hero-body'), body, mode);
      assert.equal(hero.children[0], clip, `${mode}：亮光层还是第一个`);
      assert.equal(clip.className, 'spot-clip');
      assert.equal(all('.spot-clip').length, 1, `${mode}：亮光层只有一个（attachSpotlight 只挂一次）`);
      assert.equal(hero.children.length, 2, mode);
      assert.equal(hero.listeners.length, listeners, `${mode}：监听没有越挂越多`);
    });
  });
});

test('亮光：按在 main 的字上 → 大卡与包装层一起 is-pressed；按在「我还了」上不按压（exclude .cards-pay）', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one }) => {
    const hero = one('.cards-hero');
    const wrap = one('.cards-hero-wrap');
    const name = one('.cards-hero-name');
    dispatch(name, touchEv('touchstart', name, [[100, 150]]));
    assert.deepEqual([hero.classList.contains('is-pressed'), wrap.classList.contains('is-pressed')], [true, true]);
    dispatch(name, touchEv('touchend', name, []));
    assert.deepEqual([hero.classList.contains('is-pressed'), wrap.classList.contains('is-pressed')], [false, false]);
    const pay = one('.cards-pay');
    dispatch(pay, touchEv('touchstart', pay, [[300, 350]]));
    assert.deepEqual([hero.classList.contains('is-pressed'), wrap.classList.contains('is-pressed')], [false, false]);
    dispatch(pay, touchEv('touchend', pay, []));
  });
});

// ---------------- 按住看亮光之后放开不算点（设计 §6.4、审核 M5） ----------------
test('按住 250ms 放开 → 接着的 click 被吞（不开编辑）；500ms 内都吞，满 500ms 之后的 click 照常', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one, opened, advance, gesture }) => {
    gesture(one('.cards-hero-name'), { hold: 250 });
    click(one('.cards-hero-main'));
    assert.deepEqual(opened, [], '按住看亮光之后放开不算点');
    advance(499);
    click(one('.cards-hero-main'));
    assert.deepEqual(opened, [], '499ms 还在吞');
    advance(1);
    click(one('.cards-hero-main'));
    assert.deepEqual(opened.map((c) => c.id), ['c-over'], '满 500ms 之后照常（键盘、读屏）');
  });
});

test('快点（100ms、没移动）不吞；按住 199ms 不吞、刚好 200ms 吞（同 spotlight.js 的 HOLD）', (t) => {
  withPage(t, { cards: MODES.quiet }, ({ one, opened, gesture }) => {
    const main = one('.cards-hero-main');
    const title = one('.cards-hero-title');
    gesture(title, { hold: 100 });
    click(main);
    assert.deepEqual(opened.map((c) => c.id), ['c-far']);
    gesture(title, { hold: 199 });
    click(main);
    assert.equal(opened.length, 2, '199ms 还不算按住');
    gesture(title, { hold: 200 });
    click(main);
    assert.equal(opened.length, 2, '200ms 算按住，吞掉');
  });
});

test('按下后移动 > 8px 放开 → 吞；刚好 8px 不吞（同 spotlight.js 的 SLOP）', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one, opened, gesture }) => {
    const name = one('.cards-hero-name');
    gesture(name, { hold: 100, move: 9 });
    click(one('.cards-hero-main'));
    assert.deepEqual(opened, [], '移动 9px：亮光收起、这次不算点');
    gesture(name, { hold: 100, move: 8 });
    click(one('.cards-hero-main'));
    assert.deepEqual(opened.map((c) => c.id), ['c-over'], '刚好 8px 不算移动');
  });
});

test('新的一次按下会清掉上一次的吞：按住放开后马上快点一下，那一下照常开', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one, opened, gesture }) => {
    const name = one('.cards-hero-name');
    gesture(name, { hold: 300 });
    gesture(name, { hold: 60 });
    click(one('.cards-hero-main'));
    assert.deepEqual(opened.map((c) => c.id), ['c-over']);
  });
});

test('减少动态效果（亮光不跟随）：按住 250ms、移动 9px 放开都不吞', (t) => {
  withPage(t, { cards: MODES.urgent, reduced: true }, ({ one, opened, gesture }) => {
    const name = one('.cards-hero-name');
    gesture(name, { hold: 250 });
    click(one('.cards-hero-main'));
    assert.equal(opened.length, 1, '按住 250ms');
    gesture(name, { hold: 100, move: 9 });
    click(one('.cards-hero-main'));
    assert.equal(opened.length, 2, '移动 9px');
  });
});

test('减少动态效果中途改：每次按下当下问（同 spotlight.js）', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one, opened, gesture, setReduced }) => {
    const name = one('.cards-hero-name');
    setReduced(true);
    gesture(name, { hold: 250 });
    click(one('.cards-hero-main'));
    assert.equal(opened.length, 1);
    setReduced(false);
    gesture(name, { hold: 250 });
    click(one('.cards-hero-main'));
    assert.equal(opened.length, 1, '关掉减少动态效果之后又会吞');
  });
});

test('按在「我还了」上（亮光不亮）按住 250ms 放开 → 照常呼叫 onPay，不吞', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one, paid, gesture }) => {
    const pay = one('.cards-pay');
    gesture(pay, { hold: 250 });
    click(pay);
    assert.deepEqual(paid.map((c) => c.id), ['c-over']);
  });
});

// ---------------- 按着时大卡内容被重画（审核：按下的那个元素本身也挂 move／end／cancel，同 spotlight.js watch） ----------------
// 同步拉回资料等让画面字变了 → .cards-hero-body 整组换掉；手指下的旧元素离开大卡，之后的移动／放开／取消只送到旧元素（同浏览器）。
// 资料没变不会重画（见下面「签名」），所以这里一律换金额
const bumpOver = (list) => list.map((c) => (c.id === 'c-over' ? { ...c, amount_minor: c.amount_minor + 100 } : c));
// 在名称上按下 → 过 before ms → 资料变了、重画 → 回传旧的名称元素（已经不在大卡里）
function pressThenRedraw({ one, store, advance }, before, at = [100, 150]) {
  const name = one('.cards-hero-name');
  dispatch(name, touchEv('touchstart', name, [at]));
  advance(before);
  store.list = bumpOver(store.list);
  store.notify();
  assert.ok(!one('.cards-hero').contains(name), '前提：旧的字已经被换掉、离开大卡');
  return name;
}
// 旧元素上卡包页与亮光挂的触控监听（手势结束要拿掉）
const touchListeners = (el) => el.listeners.filter((l) => l.type.startsWith('touch')).length;

test('按着时被重画：按住 250ms → 旧元素收到 touchend → 500ms 内的 click 吞（从放开算）；放开后才过 600ms 的键盘 click 照常', (t) => {
  withPage(t, { cards: MODES.urgent }, (p) => {
    const name = pressThenRedraw(p, 250);
    dispatch(name, touchEv('touchend', name, []));   // 只到得了旧元素
    assert.equal(touchListeners(name), 0, '手势结束：旧元素上的监听拿掉');
    click(p.one('.cards-hero-main'));
    assert.deepEqual(p.opened, [], '按住之后的 click 不算点');
    p.advance(499);
    click(p.one('.cards-hero-main'));
    assert.deepEqual(p.opened, [], '放开后 499ms 还在吞');
    p.advance(1);
    click(p.one('.cards-hero-main'));
    assert.equal(p.opened.length, 1, '放开后满 500ms 照常');
  });
  withPage(t, { cards: MODES.urgent }, (p) => {
    const name = pressThenRedraw(p, 250);
    dispatch(name, touchEv('touchend', name, []));
    p.advance(600);
    click(p.one('.cards-hero-main'));
    assert.equal(p.opened.length, 1, '放开那一刻就算好了：600ms 后的键盘 click 不能再被当成放开吞掉');
  });
});

test('按着时被重画、快点（100ms、没移动）→ 旧元素收到 touchend：之后（150ms 后）的键盘式 click 照常', (t) => {
  withPage(t, { cards: MODES.urgent }, (p) => {
    const name = pressThenRedraw(p, 100);
    dispatch(name, touchEv('touchend', name, []));
    p.advance(150);
    click(p.one('.cards-hero-main'));
    assert.deepEqual(p.opened.map((c) => c.id), ['c-over'], '快点不算按住；放开时就结束，不会拖到 250ms 才算');
  });
});

test('按着时被重画 → 旧元素收到 touchcancel：之后的键盘式 click 照常（手势取消，不算按住放开）', (t) => {
  withPage(t, { cards: MODES.urgent }, (p) => {
    const name = pressThenRedraw(p, 250);
    dispatch(name, touchEv('touchcancel', name, []));
    assert.equal(touchListeners(name), 0, '手势结束：旧元素上的监听拿掉');
    click(p.one('.cards-hero-main'));
    assert.equal(p.opened.length, 1);
  });
});

test('按着时被重画 → 旧元素收到超过 8px 的 touchmove：也算移动，放开（100ms，没到按住）后 click 吞', (t) => {
  withPage(t, { cards: MODES.urgent }, (p) => {
    const name = pressThenRedraw(p, 50);
    dispatch(name, touchEv('touchmove', name, [[109, 150]]));
    p.advance(50);
    dispatch(name, touchEv('touchend', name, []));
    click(p.one('.cards-hero-main'));
    assert.deepEqual(p.opened, [], '移动 9px：这次不算点');
    p.advance(500);
    click(p.one('.cards-hero-main'));
    assert.equal(p.opened.length, 1);
  });
  // 刚好 8px 不算（同一条规则）
  withPage(t, { cards: MODES.urgent }, (p) => {
    const name = pressThenRedraw(p, 50);
    dispatch(name, touchEv('touchmove', name, [[108, 150]]));
    p.advance(50);
    dispatch(name, touchEv('touchend', name, []));
    click(p.one('.cards-hero-main'));
    assert.equal(p.opened.length, 1);
  });
});

test('第二道退路：按着时被重画、放开完全没传到（连旧元素也没收到）→ 点下去那一刻当成放开，按住 250ms 照样吞', (t) => {
  withPage(t, { cards: MODES.urgent }, (p) => {
    pressThenRedraw(p, 250);
    click(p.one('.cards-hero-main'));
    assert.deepEqual(p.opened, []);
    p.advance(500);
    click(p.one('.cards-hero-main'));
    assert.equal(p.opened.length, 1);
  });
});

test('两指按下（e.touches.length !== 1）不记录、不吞：两指一起按住 250ms；先一指、再加第二指按住到 250ms 也一样', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one, opened, advance }) => {
    const name = one('.cards-hero-name');
    dispatch(name, touchEv('touchstart', name, [[100, 150], [200, 150]]));
    advance(250);
    dispatch(name, touchEv('touchend', name, []));
    click(one('.cards-hero-main'));
    assert.equal(opened.length, 1, '两指一起');
    dispatch(name, touchEv('touchstart', name, [[100, 150]]));
    advance(50);
    dispatch(name, touchEv('touchstart', name, [[100, 150], [200, 150]]));
    advance(200);
    dispatch(name, touchEv('touchend', name, [[100, 150]]));
    dispatch(name, touchEv('touchend', name, []));
    click(one('.cards-hero-main'));
    assert.equal(opened.length, 2, '先一指再加一指');
  });
});

test('touchcancel（没被重画）之后的 click 照常：按住 250ms 被系统取消（来电、捲动接手），不算按住放开', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one, opened, advance }) => {
    const name = one('.cards-hero-name');
    dispatch(name, touchEv('touchstart', name, [[100, 150]]));
    advance(250);
    dispatch(name, touchEv('touchcancel', name, []));
    click(one('.cards-hero-main'));
    assert.equal(opened.length, 1);
  });
});

test('减少动态效果：按着时被重画也不吞（放开传到旧元素、完全没传到都一样）', (t) => {
  withPage(t, { cards: MODES.urgent, reduced: true }, (p) => {
    const name = pressThenRedraw(p, 250);
    dispatch(name, touchEv('touchend', name, []));
    click(p.one('.cards-hero-main'));
    assert.equal(p.opened.length, 1, '放开传到旧元素');
    pressThenRedraw(p, 250);
    click(p.one('.cards-hero-main'));
    assert.equal(p.opened.length, 2, '放开完全没传到');
  });
});

// ---------------- 内容签名：内容没变就不换 .cards-hero-body（审核） ----------------
test('同样资料重画（store 通知、rerender、enter、新物件同内容）：.cards-hero-body 整棵还是同一批节点（===），四种 mode 都一样', (t) => {
  for (const mode of ['urgent', 'allPaid', 'quiet', 'noDue']) {
    withPage(t, { cards: MODES[mode] }, ({ one, store, page }) => {
      const body = one('.cards-hero-body');
      const before = allEls(body);
      assert.ok(before.length > 1, `${mode}：前提，有内容`);
      store.notify();
      page.rerender();
      page.enter();
      store.list = store.list.map((c) => ({ ...c }));
      store.notify();
      const after = allEls(body);
      assert.equal(after.length, before.length, mode);
      after.forEach((el, i) => assert.ok(el === before[i], `${mode}：第 ${i} 个元素被换掉了（${el.className}）`));
    });
  }
});

test('资料变了（金额）、眼睛切换（隐藏、再显示）→ .cards-hero-body 的内容换掉、字跟着变', (t) => {
  const storage = memStorage();
  withPage(t, { cards: MODES.urgent, storage }, ({ one, store }) => {
    const body = one('.cards-hero-body');
    let kids = [...body.children];
    store.list = bumpOver(store.list);
    store.notify();
    assert.ok(body.children[0] !== kids[0], '金额变了要换');
    assert.equal(visibleText(one('.cards-hero-amt')), 'RM 1,251.00 / 月');
    kids = [...body.children];
    try {
      setHiddenAll(storage, true);
      assert.ok(body.children[0] !== kids[0], '眼睛隐藏要换');
      assert.equal(visibleText(one('.cards-hero-amt')), `RM ${MASK} / 月`);
      kids = [...body.children];
    } finally {
      setHiddenAll(storage, false);
    }
    assert.ok(body.children[0] !== kids[0], '眼睛显示要换');
    assert.equal(visibleText(one('.cards-hero-amt')), 'RM 1,251.00 / 月');
  });
});

test('不显示的栏位变了（备注）：大卡节点不换，但点 main、「我还了」拿到的是新的那张（按钮读最新资料）', (t) => {
  withPage(t, { cards: MODES.urgent }, ({ one, store, opened, paid }) => {
    const body = one('.cards-hero-body');
    const before = allEls(body);
    store.list = store.list.map((c) => (c.id === 'c-over' ? { ...c, note: '新的备注' } : c));
    store.notify();
    const after = allEls(body);
    assert.equal(after.length, before.length);
    after.forEach((el, i) => assert.ok(el === before[i], `第 ${i} 个元素被换掉了`));
    click(one('.cards-hero-main'));
    click(one('.cards-pay'));
    assert.deepEqual(opened.map((c) => c.note), ['新的备注']);
    assert.deepEqual(paid.map((c) => c.note), ['新的备注']);
  });
  // 下一笔那张（allPaid／quiet 的 main）也一样
  withPage(t, { cards: MODES.quiet }, ({ one, store, opened }) => {
    const main = one('.cards-hero-main');
    store.list = store.list.map((c) => (c.id === 'c-far' ? { ...c, note: '改了' } : c));
    store.notify();
    assert.ok(one('.cards-hero-main') === main, 'main 没换');
    click(main);
    assert.deepEqual(opened.map((c) => c.note), ['改了']);
  });
});

// ---------------- 眼睛：卡号、金额变圆点，读屏念「已隐藏」 ----------------
test('眼睛（Task 12 审核）：首页按眼睛（setHiddenAll）→ 大卡卡号、金额变圆点、读屏念「已隐藏」、不念圆点、不露后 4 位；再按回来', (t) => {
  const storage = memStorage();
  withPage(t, { cards: MODES.urgent, storage }, ({ one }) => {
    const srOf = (el) => el.children.find((c) => c instanceof FakeNode && c.classList.contains('sr-only'));
    const visOf = (el) => el.children.find((c) => c instanceof FakeNode && !c.classList.contains('sr-only'));
    // 平常：看得到的字 aria-hidden，读屏念旁边的 .sr-only（同一句）
    for (const [sel, text] of [['.cards-hero-num', '4364 **** 0921'], ['.cards-hero-amt', 'RM 1,250.00 / 月']]) {
      const el = one(sel);
      assert.equal(visOf(el).getAttribute('aria-hidden'), 'true', sel);
      assert.equal(visOf(el).textContent, text, sel);
      assert.equal(srOf(el).textContent, text, sel);
    }
    try {
      setHiddenAll(storage, true);
      const num = one('.cards-hero-num');
      const amt = one('.cards-hero-amt');
      assert.equal(visibleText(num), `${MASK} **** ${MASK}`);
      assert.equal(visibleText(amt), `RM ${MASK} / 月`);
      for (const el of [num, amt]) {
        assert.equal(visOf(el).getAttribute('aria-hidden'), 'true');
        assert.equal(srOf(el).textContent, '已隐藏');
      }
      const hero = one('.cards-hero');
      const sr = readable(hero);
      assert.ok(!sr.includes(MASK[0]), `读屏不念圆点：${sr}`);
      assert.ok(sr.includes('已隐藏'));
      for (const digits of ['4364', '0921', '1,250']) {
        assert.ok(!visibleText(hero).includes(digits), `画面不露 ${digits}`);
        assert.ok(!sr.includes(digits), `读屏不念 ${digits}`);
      }
      assert.equal(one('.cards-hero-status').textContent, '已过 5 天', '到期状态照常显示（不是金额）');
    } finally {
      setHiddenAll(storage, false);
    }
    assert.equal(visibleText(one('.cards-hero-num')), '4364 **** 0921');
    assert.equal(srOf(one('.cards-hero-amt')).textContent, 'RM 1,250.00 / 月');
  });
});

test('卡号中间「****」包一层 .card-num-mid（修正轮 1 差异 3：照样品 tp_cp.css:47 变淡、字距宽一点）：显示与隐藏都包、只包中间那段；整串字照旧、读屏照旧', (t) => {
  const storage = memStorage();
  withPage(t, { cards: MODES.urgent, storage }, ({ one }) => {
    const visOf = (el) => el.children.find((c) => c instanceof FakeNode && !c.classList.contains('sr-only'));
    const check = (first, last, label) => {
      const num = one('.cards-hero-num');
      const vis = visOf(num);
      const mids = vis.querySelectorAll('.card-num-mid');
      assert.equal(mids.length, 1, `${label}：中间那段包一层`);
      assert.equal(mids[0].textContent, '****', label);
      assert.equal(mids[0].tagName, 'SPAN', label);
      assert.deepEqual(vis.children.map((c) => (c instanceof FakeNode ? `<${c.className}>${c.textContent}` : c)), [`${first} `, '<card-num-mid>****', ` ${last}`], `${label}：前后两段不包`);
      assert.equal(visibleText(num), `${first} **** ${last}`, label);
    };
    check('4364', '0921', '显示');
    try {
      setHiddenAll(storage, true);
      check(MASK, MASK, '隐藏');
      const srOf = (el) => el.children.find((c) => c instanceof FakeNode && c.classList.contains('sr-only'));
      assert.equal(srOf(one('.cards-hero-num')).textContent, '已隐藏');
    } finally {
      setHiddenAll(storage, false);
    }
    check('4364', '0921', '再显示');
  });
});

// ---------------- 画内容出错不往外丢（Task 12 审核 Minor 1） ----------------
test('画大卡丢错：mountCards 不丢错、小红点照算、console.error 一次（只记错误种类，不记卡片内容）、大卡藏起来；资料好了又画得出来', (t) => {
  const err = t.mock.method(console, 'error', () => {});
  // 画的那一步丢错（Task 14 修正轮 1：资料坏掉的卡在页面层就先滤掉，这里卡本身是好的）：假 DOM 的 .cards-hero-body
  // 要换上内容时丢错（清空不丢），丢的讯息里有名称与卡号（确认不会被写进 console）。broken 开关照资料切换的流程开关
  let broken = true;
  const onReplace = (el, kids) => {
    if (broken && kids.length > 0 && el.className === 'cards-hero-body') throw new TypeError('CIMB 4364 坏掉了');
  };
  // 跟 OVER 只差金额：内容签名不同，画的时候才会真的去换内容
  const bad = { ...OVER, amount_minor: 125100 };
  const store = {
    list: [bad],
    subs: new Set(),
    cards() { return [...this.list]; },
    subscribe(fn) { this.subs.add(fn); return () => this.subs.delete(fn); },
    notify() { for (const fn of [...this.subs]) fn(); },
  };
  try {
    withPage(t, { store, onReplace }, ({ one, badges }) => {
      assert.deepEqual(badges, [1], '小红点照算');
      assert.equal(err.mock.callCount(), 1);
      const logged = err.mock.calls[0].arguments.map(String).join(' ');
      assert.match(logged, /^\[cards\]/);
      for (const leak of ['CIMB', '4364', '坏掉了']) assert.ok(!logged.includes(leak), `console 不能有 ${leak}：${logged}`);
      assert.equal(one('.cards-hero-wrap').hidden, true, '大卡那块留空');
      assert.equal(one('.cards-hero-body').children.length, 0);
      assert.equal(one('.cards-empty').hidden, true, '有卡：空白提示照规则藏起来');
      assert.equal(one('.cards-hero-slot').hidden, false);
      store.notify();
      assert.deepEqual(badges, [1, 1]);
      assert.equal(err.mock.callCount(), 2, '之后每次画也包起来');
      broken = false;
      store.list = [OVER];
      store.notify();
      assert.equal(one('.cards-hero-wrap').hidden, false);
      assert.equal(one('.cards-hero-name').textContent, 'CIMB');
      assert.equal(one('.cards-hero').children[0].className, 'spot-clip');
      assert.equal(err.mock.callCount(), 2);
      // 画好 → 丢错（清空）→ 资料回到跟丢错前一模一样：内容签名一样也要重画（丢错时签名作废）
      broken = true;
      store.list = [bad];
      store.notify();
      assert.equal(one('.cards-hero-body').children.length, 0);
      broken = false;
      store.list = [OVER];
      store.notify();
      assert.equal(one('.cards-hero-wrap').hidden, false);
      assert.equal(one('.cards-hero-name').textContent, 'CIMB', '丢错后回到原资料照样画出来');
      assert.equal(err.mock.callCount(), 3);
    });
  } finally {
    broken = false;
    store.list = [];   // 这一页还订着 hidden-sync：后面的测试按眼睛时不要再丢错
  }
});

// ---------------- 坏卡在页面层先滤掉（审核；不改 card-periods.js） ----------------
test('坏卡（缺 start_on，cardState 会丢错）先滤掉：mountCards 不丢错、小红点只算好的那张、大卡画好的那张；console.error 恰好一次，只记错误种类', (t) => {
  const BAD = Object.freeze({ ...FAR, id: 'c-bad', name: 'Zeta Visa', first4: '9999', last4: '8888', start_on: undefined });
  let msg = null;
  try { cardState(BAD, '2026-12-06'); } catch (e) { msg = e.message; }
  assert.ok(msg, '前提：这张卡 cardState 真的会丢错');
  const err = t.mock.method(console, 'error', () => {});
  const store = fakeStore([BAD, OVER]);
  try {
    withPage(t, { store }, ({ one, badges }) => {
      assert.deepEqual(badges, [1], '小红点只算好的那张（OVER 已过期）');
      assert.equal(one('.cards-hero-wrap').hidden, false);
      assert.equal(one('.cards-hero-name').textContent, 'CIMB', '大卡画好的那张');
      assert.equal(err.mock.callCount(), 1);
      const logged = err.mock.calls[0].arguments.map(String).join(' ');
      assert.match(logged, /^\[cards\]/);
      assert.ok(logged.includes('TypeError'), `要记错误种类：${logged}`);
      for (const leak of ['Zeta', 'Visa', '9999', '8888', '2,380', '238000', 'c-bad', msg]) {
        assert.ok(!logged.includes(leak), `console 不能有 ${leak}：${logged}`);
      }
    });
  } finally {
    store.list = [];   // 这一页还订着 hidden-sync：后面的测试按眼睛时不要再印错
  }
});

test('store.cards() 本身丢错：mountCards 不丢错、不呼叫 onBadge、这次不画；console.error 一次只记种类；资料好了下一次通知照画', (t) => {
  const err = t.mock.method(console, 'error', () => {});
  const store = fakeStore([OVER]);
  let broken = true;
  const cardsOf = store.cards;
  store.cards = function cards() {
    if (broken) throw new RangeError('存储坏了 CIMB 4364');
    return cardsOf.call(this);
  };
  try {
    withPage(t, { store }, ({ one, badges }) => {
      assert.deepEqual(badges, [], '不呼叫 onBadge');
      assert.equal(one('.cards-hero-body').children.length, 0, '这次不画');
      assert.equal(err.mock.callCount(), 1);
      const logged = err.mock.calls[0].arguments.map(String).join(' ');
      assert.match(logged, /^\[cards\]/);
      assert.ok(logged.includes('RangeError'), `要记错误种类：${logged}`);
      for (const leak of ['CIMB', '4364', '存储坏了']) assert.ok(!logged.includes(leak), `console 不能有 ${leak}：${logged}`);
      broken = false;
      store.notify();
      assert.deepEqual(badges, [1]);
      assert.equal(one('.cards-hero-name').textContent, 'CIMB');
      assert.equal(err.mock.callCount(), 1);
    });
  } finally {
    broken = false;
    store.list = [];
  }
});

// ---------------- 读原始码 ----------------
test('cards-page.js：吞 click 的 HOLD、SLOP 跟 spotlight.js 一样，CLICK_WINDOW 跟 home.js 一样（500）', () => {
  const page = noComments(read('js/ui/cards-page.js'));
  const spot = noComments(read('js/ui/spotlight.js'));
  const home = noComments(read('js/ui/home.js'));
  for (const name of ['HOLD', 'SLOP']) {
    const re = new RegExp(`^const ${name} = (\\d+);`, 'm');
    const a = page.match(re);
    const b = spot.match(re);
    assert.ok(a, `cards-page.js 找不到 const ${name}`);
    assert.ok(b, `spotlight.js 找不到 const ${name}`);
    assert.equal(a[1], b[1], name);
  }
  const win = /const CLICK_WINDOW = (\d+);/;
  assert.equal(page.match(win)?.[1], '500');
  assert.equal(home.match(win)?.[1], '500');
});

test('cards-page.js：attachSpotlight 只呼叫一次（exclude「我还了」、wrap 包装层）；大卡本身不用 replaceChildren／innerHTML', () => {
  const code = noComments(read('js/ui/cards-page.js'));
  assert.equal(count(code, 'attachSpotlight('), 1);
  assert.equal(count(code, "attachSpotlight(hero, { exclude: '.cards-pay', wrap: heroWrap });"), 1);
  assert.equal(count(code, 'hero.replaceChildren('), 0);
  assert.equal(count(code, 'innerHTML'), 0);
});

// mountCards 里（缩排两格）某个函数的内文：从定义那行到下一个「\n  }\n」；先断言起点 ≥ 0、终点 > 起点
function fnBody(code, head) {
  const a = code.indexOf(head);
  assert.ok(a >= 0, `找不到 ${head}`);
  assert.equal(code.indexOf(head, a + 1), -1, `${head} 要刚好一个`);
  const b = code.indexOf('\n  }\n', a);
  assert.ok(b > a, `${head} 找不到结尾`);
  return { a, b, body: code.slice(a, b) };
}

test('cards-page.js：「我还了」有没有，一律经过 canPay(card, st)：payTarget 只准出现在 canPay 里；画大卡决定按钮的地方（heroModel）呼叫 canPay（清单 Task 14 照同样写法）', () => {
  const code = noComments(read('js/ui/cards-page.js'));
  const pay = fnBody(code, 'function canPay(card, st) {');
  assert.match(pay.body, /return st\.payTarget !== null;/);
  const hits = [...code.matchAll(/payTarget/g)].map((m) => m.index);
  assert.ok(hits.length >= 1);
  for (const i of hits) {
    assert.ok(i > pay.a && i < pay.b, `payTarget 出现在 canPay 外面（去注释后第 ${code.slice(0, i).split('\n').length} 行）`);
  }
  assert.match(fnBody(code, 'function heroModel(pick, today) {').body, /canPay\(card, st\)/, '大卡要呼叫 canPay');
});

test('cards-page.js：大卡内容签名＝JSON.stringify(m.view)；urgent 的 view 含 hidden 与 canPay 的结果；heroContent 只吃 view（不读 hidden、cardState、canPay）', () => {
  const code = noComments(read('js/ui/cards-page.js'));
  assert.equal(count(code, 'const sig = JSON.stringify(m.view);'), 1);
  const model = fnBody(code, 'function heroModel(pick, today) {').body;
  assert.match(model, /const pay = canPay\(card, st\);/);
  const views = [...model.matchAll(/view: \{([^{}]*)\}/g)].map((m) => m[1]);
  assert.equal(views.length, 4, `四种 view（urgent、allPaid／quiet、noDue、empty）：${views.length}`);
  for (const key of ['hidden', 'pay']) assert.match(views[0], new RegExp(`(^|[\\s,])${key}(,|\\s|$)`), `urgent 的 view 要有 ${key}`);
  for (const head of ['function heroContent(view) {', 'function maskedLine(cls, text, masked) {']) {
    const body = fnBody(code, head).body;
    // 前面是「.」（view.hidden）、字母或「-」（'aria-hidden'）的不算
    assert.doesNotMatch(body, /(?<![.\w-])hidden\b|cardState\(|canPay\(|heroModel\(/, `${head} 只准吃参数`);
  }
});

test('cards-page.js（修正轮 1）：卡号那行 numberLine 也只吃参数（三段从 view.numParts 来，不在这里重算卡号、不读 hidden）', () => {
  const code = noComments(read('js/ui/cards-page.js'));
  const body = fnBody(code, 'function numberLine(text, masked, parts) {').body;
  assert.doesNotMatch(body, /(?<![.\w-])hidden\b|cardState\(|canPay\(|heroModel\(|numberParts\(|numberText\(/, 'numberLine 只准吃参数');
  assert.equal(count(code, 'numberLine(view.num, view.hidden, view.numParts)'), 1, 'heroContent 用 view 的三段');
  assert.equal(count(code, 'numParts: numberParts(card, hidden)'), 1, '三段在 heroModel 算好放进 view（签名也跟着）');
});

test('home.js 与它 import 的档（一路往下）都不 import cards-view.js、cards-page.js（会循环、整页载入失败）', () => {
  const root = new URL('../', import.meta.url);
  const seen = new Set();
  const walk = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    const src = read(rel);
    for (const m of src.matchAll(/(?:from|import)\s+'(\.{1,2}\/[^']+)'/g)) {
      const abs = new URL(m[1], new URL(rel, root)).href;
      assert.ok(abs.startsWith(root.href), abs);
      walk(abs.slice(root.href.length));
    }
  };
  walk('js/ui/home.js');
  assert.ok(seen.size > 5, `home.js 的 import 要抓得到（${seen.size}）`);
  assert.ok(seen.has('js/ui/hidden-sync.js'), '确认有走到下一层');
  for (const f of ['js/ui/cards-view.js', 'js/ui/cards-page.js']) assert.ok(!seen.has(f), f);
});
