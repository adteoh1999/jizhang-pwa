// 卡包清单与连按闸（第 4 件 A1 Task 14；设计 §6.4、§8「清单」、附录 A「大卡与清单」「卡片上」）：
// js/ui/cards-list.js 画大卡下面的清单（标题 listTitle、每张一列：圆形图示、名称、副行、状态、有期可还才有的小「我还了」）；
// 按下整列缩 0.98（照首页账单列的 PRESS_DELAY／PRESS_FLASH／SCROLL_QUIET／PRESS_SLOP 与收起条件；按着时被重画也收得掉）；
// 内容没变不换节点；只在 enter() 错开进场；
// js/ui/cards-page.js 的连按闸（任何一次「我还了」开始后全部停用，动作结束＋800ms 才恢复）与
// 「过期才按的那张，这次进卡包先不显示按钮」（用户 2026-12-06 选 a）；坏卡过滤（同一张只印一次、挂上就先藏）；页首眼睛按压对齐首页。
// DOM 用最小的假 DOM（照 tests/cards-hero.test.js）；事件从 target 冒泡到它「当下」的祖先（同浏览器）。
// 时间：Date 与 setTimeout 用 node:test 的假计时器、performance.now 换成假时钟，advance 一起推；Promise 用 setImmediate 冲掉。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountCards } from '../js/ui/cards-page.js';
import { cardState } from '../js/card-periods.js';
import { setHiddenAll } from '../js/ui/hidden-sync.js';
import { MASK, readHidden } from '../js/ui/home.js';
import { ICON_DATA } from '../js/ui/icons.js';
import { staggerDelay } from '../js/ui/stagger.js';
import { mountCardsList } from '../js/ui/cards-list.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { color, contrast, stackBg } from './helpers/contrast.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// 去掉 /* */ 与整行、行尾的 // 注释（网址里的 // 前面是冒号，不算）
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const count = (s, sub) => s.split(sub).length - 1;
const flush = () => new Promise((r) => setImmediate(r));

// 马来西亚 2026-12-18 12:00（纽约还是 12-17 晚上；「今天」一律 todayMY）——同预览的假资料日期
const NOW = Date.UTC(2026, 11, 18, 4, 0);
const TODAY = '2026-12-18';

// ---------------- 卡片（今天＝2026-12-18，照预览 tp_cp_inject.js 的 6 张） ----------------
const M = { due_month: null, start_on: '2026-01-01', first4: '', last4: '', amount_minor: null };
// 每月 12 号、11 月那期还了 → 已过 6 天（最急 → 大卡）
const CIMB = Object.freeze({ ...M, id: 'c-cimb', name: 'CIMB', type: '信用卡', due_kind: 'monthly', due_day: 12, paid_through: '2026-11', first4: '4364', last4: '0921' });
// 每月 18 号 → 今天到期
const PB = Object.freeze({ ...M, id: 'c-pb', name: 'Public Bank', type: '车贷', due_kind: 'monthly', due_day: 18, paid_through: '2026-11', amount_minor: 125000 });
// 每月 20 号 → 还有 2 天
const MAY = Object.freeze({ ...M, id: 'c-may', name: 'Maybank', type: '信用卡', due_kind: 'monthly', due_day: 20, paid_through: '2026-11', first4: '5412', last4: '3456' });
// 每月 1 号、12 月那期还了 → 下一期 1 月 1 号，还有 14 天
const HL = Object.freeze({ ...M, id: 'c-hl', name: 'Hong Leong', type: '房贷', due_kind: 'monthly', due_day: 1, paid_through: '2026-12', amount_minor: 238000 });
// 每年 12 月 28 号、2026 那期提早还了 → 这期还了
const GE = Object.freeze({ ...M, id: 'c-ge', name: 'Great Eastern', type: '保险', due_kind: 'yearly', due_month: 12, due_day: 28, paid_through: '2026', amount_minor: 240000 });
// 没设到期日
const RHB = Object.freeze({ ...M, id: 'c-rhb', name: 'RHB', type: '借记卡', due_kind: 'none', due_day: null, paid_through: '', first4: '4026', last4: '7788' });
const SIX = [RHB, GE, HL, MAY, PB, CIMB];
// 清单里的已过期（大卡是更急的 CIMB）：每月 15 号 → 已过 3 天；中文名称、没有金额与卡号
const LOAN = Object.freeze({ ...M, id: 'c-loan', name: '学贷', type: '学贷', due_kind: 'monthly', due_day: 15, paid_through: '2026-11' });

// 资料前提（今天 12-18）：写错假资料直接红，不会让后面的测试空过
test('假资料前提：六张卡与学贷在 2026-12-18 的状态', () => {
  const got = Object.fromEntries([CIMB, PB, MAY, HL, GE, RHB, LOAN].map((c) => [c.id, [cardState(c, TODAY).status, cardState(c, TODAY).days]]));
  assert.deepEqual(got, {
    'c-cimb': ['over', 6], 'c-pb': ['today', 0], 'c-may': ['soon', 2], 'c-hl': ['far', 14],
    'c-ge': ['paid', 10], 'c-rhb': ['none', null], 'c-loan': ['over', 3],
  });
});

// 护栏（修正轮 1）：cards-page.js 的 startPay 记「过期才按的那一期」用 st.cur（payTarget 只准在 canPay 里读），
// 靠的是 card-periods.js「已过期时 payTarget＝cur」。哪天那边改了这个规则，这条马上红，要回头改 startPay
test('护栏：已过期的卡 cardState 的 payTarget 就是 cur（每月、每年、过期好几期都一样）', () => {
  const cases = [
    [CIMB, TODAY],                                   // 每月 12 号，过 6 天
    [LOAN, TODAY],                                   // 每月 15 号，过 3 天
    [{ ...CIMB, paid_through: '2026-09' }, TODAY],   // 10、11、12 月都没还（过期好几期）
    [{ ...GE, paid_through: '2025' }, '2026-12-30'], // 每年 12 月 28 号，过 2 天
  ];
  for (const [card, today] of cases) {
    const st = cardState(card, today);
    assert.equal(st.status, 'over', `前提：${card.id} ${card.paid_through} 在 ${today} 是已过期`);
    assert.notEqual(st.cur, null);
    assert.equal(st.payTarget, st.cur, `${card.id} ${card.paid_through}`);
  }
});

// ---------------- 假 DOM ----------------
class FakeNode {}
function fakeDom() {
  const docListeners = [];
  // 同真的 DOM：append／replaceChildren 收到不是节点的东西（含 null、undefined）一律转成字（null → 「null」）。
  // 不要像旧假 DOM 那样跳过 null：真浏览器会把「null」画出来（Task 14 截图才抓到）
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
  const textOf = (n) => (n instanceof FakeNode ? n.children.map(textOf).join('') : String(n));
  const mk = (tag) => {
    const el = new FakeNode();
    let cls = [];
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [], parent: null, listeners: [], style: {}, tabIndex: 0, anims: [],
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
      getBoundingClientRect: () => ({ left: 16, top: 300, right: 374, bottom: 366, width: 358, height: 66 }),
      // 错开进场（motion.js animate）：记下关键影格与选项
      animate(kf, opts) { const a = { kf, opts, id: '', cancel() {} }; el.anims.push(a); return a; },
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
    addEventListener(type, fn, opts) { docListeners.push({ type, fn, opts }); },
    fire(type) { for (const l of docListeners.filter((x) => x.type === type)) l.fn({ type }); },
    docListeners,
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

// 假 store：cards() 回复制品；cardById 同真的（删了回 undefined）；update 改一张并通知（同真的：写好才通知）
function fakeStore(list) {
  const subs = new Set();
  return {
    list,
    cards() { return this.list.map((c) => ({ ...c })); },
    cardById(id) { const c = this.list.find((x) => x.id === id); return c ? { ...c } : undefined; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    notify() { for (const fn of [...subs]) fn(); },
    update(id, patch) {
      this.list = this.list.map((c) => (c.id === id ? { ...c, ...patch } : c));
      this.notify();
    },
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

// 事件从 target 冒泡到它「当下」的祖先（target 被移出清单就到不了清单，同浏览器）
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
const isEl = (c) => c instanceof FakeNode;
function allEls(n) {
  const out = [n];
  for (const c of n.children) if (c instanceof FakeNode) out.push(...allEls(c));
  return out;
}
// 画面上看得到的字：跳过 .sr-only 与占位用的隐形「我还了」
const visibleText = (n) => (n instanceof FakeNode
  ? (n.classList.contains('sr-only') || n.classList.contains('card-row-ghost') ? '' : n.children.map(visibleText).join(''))
  : String(n));
// 读屏念得到的字：跳过 aria-hidden="true" 的整棵（按钮有 aria-label 就念 aria-label）
function readable(n) {
  if (!(n instanceof FakeNode)) return String(n);
  if (n.getAttribute('aria-hidden') === 'true') return '';
  if (n.getAttribute('aria-label') !== null) return ` ${n.getAttribute('aria-label')} `;
  return n.children.map(readable).join('');
}
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};

/**
 * 换上假 DOM、挂好卡包页跑 fn（可以是 async）；结束还原全域与假计时器。
 * onPay 预设什么都不做、回 undefined；setPay(fn) 换成测试自己的（fn 回的值就是 onPay 回的）。
 * 注意：hidden-sync 的订阅是模组层级、前面测试挂的页也会收到后面的 setHiddenAll，每条测试只检查自己这一页。
 */
async function withPage(t, { cards = [], reduced = false, storage = memStorage(), store = null, now = NOW } = {}, fn) {
  const keys = ['document', 'Node', 'Element', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'window'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  let clock = 50000;
  let rm = reduced;
  globalThis.document = dom.document;
  globalThis.Node = FakeNode;
  globalThis.Element = FakeNode;
  globalThis.matchMedia = (q) => ({ matches: rm && q === '(prefers-reduced-motion: reduce)' });
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.performance = { now: () => clock };
  globalThis.window = { innerHeight: 844 };
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  try {
    const screen = cardsScreen(dom.mk);
    const st = store ?? fakeStore([...cards]);
    const badges = [];
    const opened = [];
    const paid = [];
    let payImpl = () => undefined;
    const page = mountCards(screen, st, {
      storage, onBadge: (n) => badges.push(n), onOpenCard: (c) => opened.push(c), onPay: (c, more) => { paid.push(c); return payImpl(c, more); },
    });
    const all = (sel) => screen.querySelectorAll(sel);
    const one = (sel) => {
      const found = all(sel);
      assert.equal(found.length, 1, `${sel} 要刚好一个（现在 ${found.length} 个）`);
      return found[0];
    };
    const advance = (ms) => { clock += ms; t.mock.timers.tick(ms); };
    const rows = () => one('.cards-list').children.filter(isEl);
    const row = (name) => {
      const found = rows().filter((li) => li.querySelector('.card-row-name').textContent === name);
      assert.equal(found.length, 1, `清单里「${name}」要刚好一列（现在 ${found.length}）`);
      return found[0];
    };
    return await fn({
      dom, screen, store: st, storage, badges, opened, paid, page, all, one, advance, rows, row,
      setPay: (f) => { payImpl = f; }, setReduced: (v) => { rm = v; },
    });
  } finally {
    t.mock.timers.reset();
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}
const names = (rows) => rows.map((li) => li.querySelector('.card-row-name').textContent);
const payOf = (li) => li.querySelector('.card-row-pay');
const logosOf = (li) => allEls(li).filter((x) => x.getAttribute('class') === 'bank-logo');
const pathsOf = (el) => {
  const svg = el.children.find(isEl);
  assert.ok(svg, '要有图示');
  return svg.children.filter(isEl).map((p) => p.getAttribute('d'));
};

// =====================================================================
// 结构与内容
// =====================================================================
test('清单结构：.cards-list-slot 里 h2.cards-list-title「其他 5 张」＋ ul.cards-list；每张一列 li.card-row（照 sortCards：快到期在前、再按到期日、没设到期日最后）', async (t) => {
  await withPage(t, { cards: SIX }, ({ one, rows }) => {
    const slot = one('.cards-list-slot');
    const title = one('.cards-list-title');
    const list = one('.cards-list');
    assert.deepEqual(slot.children.filter(isEl), [title, list]);
    assert.equal(title.tagName, 'H2');
    assert.equal(title.textContent, '其他 5 张');
    assert.equal(title.hidden, false);
    assert.equal(list.tagName, 'UL');
    assert.deepEqual(rows().map((li) => [li.tagName, li.className]), Array(5).fill(['LI', 'card-row']));
    assert.deepEqual(names(rows()), ['Public Bank', 'Maybank', 'Hong Leong', 'Great Eastern', 'RHB']);
    assert.equal(one('.cards-hero-name').textContent, 'CIMB', '最急的在大卡、不在清单');
  });
});

test('每列：button.card-row-main（type=button，整列）在前；有期可还才有 button.card-row-pay（兄弟层，按钮不套按钮）', async (t) => {
  await withPage(t, { cards: SIX }, ({ rows }) => {
    // Task 17c-2 第 5 项：不急的（far）那颗多 is-quiet（灰色胶囊）。SIX 里清单有「我还了」的：Public Bank（today）、Maybank（soon）、
    // Hong Leong（far，还有 14 天）——照上面「假资料前提」那条的状态写死，不现算
    const QUIET = new Set(['Hong Leong']);
    const withPay = [];
    for (const li of rows()) {
      const [main, pay, ...rest] = li.children.filter(isEl);
      assert.deepEqual(rest, []);
      assert.equal(main.tagName, 'BUTTON');
      assert.equal(main.getAttribute('type'), 'button');
      assert.equal(main.className, 'card-row-main');
      if (pay) {
        const name = li.querySelector('.card-row-name').textContent;
        withPay.push(name);
        assert.equal(pay.tagName, 'BUTTON');
        assert.equal(pay.getAttribute('type'), 'button');
        assert.equal(pay.className, QUIET.has(name) ? 'card-row-pay is-quiet' : 'card-row-pay', name);
      }
      for (const b of allEls(li).filter((e) => e.tagName === 'BUTTON')) {
        assert.equal(allEls(b).filter((e) => e !== b && e.tagName === 'BUTTON').length, 0, `${b.className} 里不能有按钮`);
      }
    }
    assert.ok(withPay.some((n) => QUIET.has(n)) && withPay.some((n) => !QUIET.has(n)), `前提：至少一张 far、一张不是 far 有「我还了」（${withPay.join('、')}）`);
  });
});

test('没有「我还了」的列（这期还了、没设到期日）：li 里只有 main，不会多出一段字（真浏览器 replaceChildren(null) 会画出「null」）', async (t) => {
  await withPage(t, { cards: SIX }, ({ rows, row, store }) => {
    const check = () => {
      for (const li of rows()) {
        const stray = li.children.filter((c) => !isEl(c));
        assert.deepEqual(stray, [], `${li.querySelector('.card-row-name').textContent}：li 里不能有字节点`);
        assert.ok(!/null|undefined/.test(li.textContent), li.textContent);
      }
    };
    assert.equal(payOf(row('Great Eastern')), null, '前提：这期还了没有按钮');
    assert.equal(payOf(row('RHB')), null, '前提：没设到期日没有按钮');
    check();
    store.update('c-ge', { amount_minor: 240100 });   // 重画那一列
    check();
  });
});

test('列内容：圆形图示（rowIcon 的图与底色 class）、名称、副行（rowSubText）、右边状态（statusText，is-状态）；没设到期日写「没设到期日」、「这期还了」前面有勾', async (t) => {
  await withPage(t, { cards: SIX }, ({ row }) => {
    const want = {
      'Public Bank': ['loan', 'transport', '车贷 · RM 1,250.00 / 月', 'today', '今天到期'],
      Maybank: ['MBB', null, 'Credit · 5412 **** 3456', 'soon', '还有 2 天'],   // 名单里的银行：小牌子
      'Great Eastern': ['plain', 'shield', '保险 · RM 2,400.00 / 年', 'paid', '这期还了'],
      'Hong Leong': ['loan', 'house', '房贷 · RM 2,380.00 / 月', 'far', '还有 14 天'],
      RHB: ['debit', 'card', 'Debit · 4026 **** 7788', 'none', '没设到期日'],
    };
    for (const [name, [tone, glyph, sub, status, text]] of Object.entries(want)) {
      const li = row(name);
      const ic = glyph ? li.querySelector('.card-row-ic') : logosOf(li)[0];
      assert.ok(ic, `${name}：要有图示`);
      assert.equal(ic.getAttribute('aria-hidden'), 'true', `${name}：图示不念`);
      if (glyph) {
        assert.ok(ic.classList.contains(`is-${tone}`), `${name}：底色 is-${tone}（${ic.className}）`);
        assert.deepEqual(pathsOf(ic), [...ICON_DATA[glyph]], `${name}：图示 ${glyph}`);
      } else {
        assert.deepEqual([ic.textContent, li.querySelector('.card-row-ic')], [tone, null], `${name}：小牌子换掉圆图示`);
      }
      assert.equal(visibleText(li.querySelector('.card-row-sub')), sub, name);
      const st = li.querySelector('.card-row-status');
      assert.equal(st.className, `card-row-status is-${status}`, name);
      assert.equal(visibleText(st), text, name);
      const check = st.children.filter(isEl);
      if (status === 'paid') {
        assert.equal(check.length, 1, '这期还了：前面一个勾');
        assert.equal(check[0].getAttribute('aria-hidden'), 'true');
        assert.deepEqual(pathsOf(st), [...ICON_DATA.check]);
      } else assert.deepEqual(check, [], `${name}：只有字`);
      // 名称、副行、状态都在 main 里（读屏点到整列念得到）
      const main = li.querySelector('.card-row-main');
      assert.ok(main.contains(ic), `${name}：图示在 main 里`);
      for (const part of ['.card-row-name', '.card-row-sub', '.card-row-status']) assert.ok(main.contains(li.querySelector(part)), `${name}：${part} 在 main 里`);
    }
  });
});

test('小牌子：只给 Credit、Debit 而且名称在名单里的；车贷取名叫银行也用车的图示；改名称马上换', async (t) => {
  await withPage(t, { cards: SIX }, ({ row, store }) => {
    const logo = (name) => logosOf(row(name)).map((x) => x.textContent);
    assert.deepEqual(logo('Public Bank'), [], '车贷');
    assert.deepEqual(logo('RHB'), [], '「RHB」不是全名：不猜');
    store.update('c-rhb', { name: 'RHB Bank' });
    assert.deepEqual(logo('RHB Bank'), ['RHB']);
    store.update('c-rhb', { name: 'RHB' });
    assert.deepEqual(logo('RHB'), []);
  });
});

test('「我还了」（r3）：已过、今天到期、快到期、还很久（over、today、soon、far）有；「这期还了」（提早还、到期日当天已还）与没设到期日没有', async (t) => {
  const PB_PAID = Object.freeze({ ...PB, id: 'c-pb-paid', name: 'PB 当天已还', paid_through: '2026-12' });   // 到期日当天已还
  assert.equal(cardState(PB_PAID, TODAY).status, 'paid', '前提：到期日当天已还＝这期还了');
  await withPage(t, { cards: [...SIX, LOAN, PB_PAID] }, ({ row }) => {
    for (const name of ['学贷', 'Public Bank', 'Maybank', 'Hong Leong']) {
      const pay = payOf(row(name));
      assert.ok(pay, `${name} 要有「我还了」`);
      assert.equal(pay.textContent, '我还了');
    }
    for (const name of ['Great Eastern', 'PB 当天已还', 'RHB']) assert.equal(payOf(row(name)), null, `${name} 不能有「我还了」`);
    // 读屏＝payLabel：名称最后是英文接空格，中文不空
    assert.equal(payOf(row('Public Bank')).getAttribute('aria-label'), 'Public Bank 我还了');
    assert.equal(payOf(row('学贷')).getAttribute('aria-label'), '学贷我还了');
  });
});

// Task 17c-2 第 5 项（用户 2026-12-10）：清单里不急的（far，3 天以外）「我还了」改成灰色胶囊（class is-quiet）；
// 已过期、今天到期、快到期照旧实心。只换颜色：同一颗按钮、同字、同读屏名称；判断来源是 cardState 的 status（不比对字）
test('灰色胶囊：far 的「我还了」有 is-quiet，over、today、soon 没有；字与读屏名称照旧；状态变了（soon ⇄ far）跟着换', async (t) => {
  // 清单里四种状态各一张（大卡是 CIMB 已过 6 天）：学贷 over、Public Bank today、Maybank soon、Hong Leong far（「假资料前提」那条）
  await withPage(t, { cards: [CIMB, LOAN, PB, MAY, HL] }, ({ one, row, store }) => {
    assert.equal(one('.cards-hero-name').textContent, 'CIMB', '前提');
    const expect = { 学贷: false, 'Public Bank': false, Maybank: false, 'Hong Leong': true };
    for (const [name, quiet] of Object.entries(expect)) {
      const pay = payOf(row(name));
      assert.ok(pay, `${name} 要有「我还了」`);
      assert.equal(pay.classList.contains('is-quiet'), quiet, `${name} is-quiet`);
      assert.equal(pay.textContent, '我还了');
    }
    assert.equal(payOf(row('Hong Leong')).getAttribute('aria-label'), 'Hong Leong 我还了', '读屏名称照 payLabel、不加字');
    // Maybank 改成每月 28 号到期 → 还有 10 天（far）：变灰；改回 20 号（还有 2 天，soon）：变回实心
    store.update('c-may', { due_day: 28 });
    assert.equal(cardState(store.cardById('c-may'), TODAY).status, 'far', '前提');
    assert.ok(payOf(row('Maybank')).classList.contains('is-quiet'), 'soon → far：变灰');
    store.update('c-may', { due_day: 20 });
    assert.equal(cardState(store.cardById('c-may'), TODAY).status, 'soon', '前提');
    assert.ok(!payOf(row('Maybank')).classList.contains('is-quiet'), 'far → soon：变回实心');
  });
});

test('有「我还了」的列，右边状态下面留一个一样大的隐形占位（aria-hidden，不念）给按钮叠上去；没有按钮的列没有占位', async (t) => {
  await withPage(t, { cards: SIX }, ({ row }) => {
    for (const name of ['Public Bank', 'Maybank', 'Hong Leong']) {
      const side = row(name).querySelector('.card-row-side');
      const kids = side.children.filter(isEl);
      assert.deepEqual(kids.map((k) => k.className), ['card-row-status is-' + (name === 'Hong Leong' ? 'far' : name === 'Maybank' ? 'soon' : 'today'), 'card-row-ghost']);
      assert.equal(kids[1].getAttribute('aria-hidden'), 'true');
      assert.equal(kids[1].textContent, '我还了', '占位跟按钮同字同宽');
      assert.ok(side.classList.contains('has-pay'));
      assert.ok(!readable(row(name).querySelector('.card-row-main')).includes('我还了'), '读屏不念占位');
    }
    for (const name of ['Great Eastern', 'RHB']) {
      const side = row(name).querySelector('.card-row-side');
      assert.equal(side.querySelector('.card-row-ghost'), null);
      assert.ok(!side.classList.contains('has-pay'));
    }
  });
});

test('点 main 开那张（onOpenCard）、点「我还了」呼叫 onPay(那张)、不顺便开编辑', async (t) => {
  await withPage(t, { cards: SIX }, async ({ row, opened, paid }) => {
    click(row('Maybank').querySelector('.card-row-main'));
    assert.deepEqual(opened.map((c) => c.id), ['c-may']);
    click(payOf(row('Hong Leong')));
    await flush();
    assert.deepEqual(paid.map((c) => c.id), ['c-hl']);
    assert.deepEqual(opened.map((c) => c.id), ['c-may'], '按「我还了」不开编辑');
  });
});

test('标题（listTitle）：大卡是某一张 →「其他 N 张」，没有其他卡 → 标题藏起来、没有列；大卡不是某一张 →「共 N 张」列出全部；没有卡 → 整个清单容器藏起来', async (t) => {
  await withPage(t, { cards: [CIMB] }, ({ one, rows }) => {
    assert.equal(one('.cards-list-title').hidden, true);
    assert.deepEqual(rows(), []);
    assert.equal(one('.cards-list-slot').hidden, false);
  });
  for (const [cards, title, list] of [
    [[GE, RHB], '共 2 张', ['Great Eastern', 'RHB']],       // allPaid
    [[HL, GE], '共 2 张', ['Hong Leong', 'Great Eastern']], // quiet
    [[RHB], '共 1 张', ['RHB']],                            // noDue
  ]) {
    await withPage(t, { cards }, ({ one, rows }) => {
      assert.equal(one('.cards-list-title').hidden, false);
      assert.equal(one('.cards-list-title').textContent, title);
      assert.deepEqual(names(rows()), list);
    });
  }
  await withPage(t, { cards: [] }, ({ one, store }) => {
    assert.equal(one('.cards-list-slot').hidden, true);
    store.list = [CIMB, PB];
    store.notify();
    assert.equal(one('.cards-list-slot').hidden, false);
    assert.equal(one('.cards-list-title').textContent, '其他 1 张');
  });
});

test('眼睛隐藏（Task 10 审核）：副行画面带圆点、读屏念「类型 · 已隐藏」（不念圆点、不露数字）；只有类型的列照念类型；状态照常；再显示回来', async (t) => {
  const storage = memStorage();
  await withPage(t, { cards: [...SIX, LOAN], storage }, ({ row }) => {
    const sr = (li) => li.querySelector('.card-row-sub').children.filter(isEl).find((c) => c.classList.contains('sr-only'));
    const vis = (li) => li.querySelector('.card-row-sub').children.filter(isEl).find((c) => !c.classList.contains('sr-only'));
    // 平常：看得到的字 aria-hidden，读屏念旁边的 .sr-only（同一句）
    assert.equal(vis(row('Maybank')).getAttribute('aria-hidden'), 'true');
    assert.equal(sr(row('Maybank')).textContent, 'Credit · 5412 **** 3456');
    try {
      setHiddenAll(storage, true);
      const want = {
        Maybank: [`Credit · ${MASK} **** ${MASK}`, 'Credit · 已隐藏'],
        'Public Bank': [`车贷 · RM ${MASK} / 月`, '车贷 · 已隐藏'],
        RHB: [`Debit · ${MASK} **** ${MASK}`, 'Debit · 已隐藏'],
        学贷: ['学贷', '学贷'],
      };
      for (const [name, [shown, said]] of Object.entries(want)) {
        const li = row(name);
        assert.equal(visibleText(li.querySelector('.card-row-sub')), shown, name);
        assert.equal(sr(li).textContent, said, name);
        const main = readable(li.querySelector('.card-row-main'));
        assert.ok(!main.includes(MASK[0]), `${name} 读屏不念圆点：${main}`);
        for (const digits of ['5412', '3456', '1,250', '4026', '7788']) {
          assert.ok(!visibleText(li).includes(digits), `${name} 画面不露 ${digits}`);
          assert.ok(!main.includes(digits), `${name} 读屏不念 ${digits}`);
        }
      }
      assert.equal(visibleText(row('Maybank').querySelector('.card-row-status')), '还有 2 天', '状态照常（不是金额）');
    } finally {
      setHiddenAll(storage, false);
    }
    assert.equal(visibleText(row('Maybank').querySelector('.card-row-sub')), 'Credit · 5412 **** 3456');
    assert.equal(sr(row('Public Bank')).textContent, '车贷 · RM 1,250.00 / 月');
  });
});

test('副行的卡号（修正轮 1 差异 5：照样品等宽字、中间变淡）：只有卡号的列，卡号那段包 .card-row-num、中间「****」再包 .card-num-mid；显示与隐藏都一样；有金额、只有类型的列不包；看得到的整句与读屏照旧', async (t) => {
  const storage = memStorage();
  await withPage(t, { cards: [...SIX, LOAN], storage }, ({ row }) => {
    const vis = (li) => li.querySelector('.card-row-sub').children.filter(isEl).find((c) => !c.classList.contains('sr-only'));
    const shape = (n) => (isEl(n) ? { [n.className]: n.children.map(shape) } : n);
    const check = (hiddenNow) => {
      const [a, b] = hiddenNow ? [MASK, MASK] : [null, null];
      for (const [name, shown, first, last] of [['Maybank', 'Credit', '5412', '3456'], ['RHB', 'Debit', '4026', '7788']]) {
        const v = vis(row(name));
        assert.deepEqual(v.children.map(shape), [`${shown} · `, { 'card-row-num': [`${a ?? first} `, { 'card-num-mid': ['****'] }, ` ${b ?? last}`] }], `${name} hidden=${hiddenNow}`);
        assert.equal(visibleText(row(name).querySelector('.card-row-sub')), `${shown} · ${a ?? first} **** ${b ?? last}`);
      }
      for (const name of ['Public Bank', 'Great Eastern', 'Hong Leong', '学贷']) {
        const v = vis(row(name));
        assert.equal(v.querySelectorAll('.card-row-num').length, 0, `${name} 不包卡号`);
        assert.equal(v.querySelectorAll('.card-num-mid').length, 0, `${name} 没有变淡那段`);
        assert.ok(v.children.every((c) => !isEl(c)), `${name} 照旧一整句字`);
      }
    };
    check(false);
    try {
      setHiddenAll(storage, true);
      check(true);
    } finally {
      setHiddenAll(storage, false);
    }
    check(false);
  });
});

// =====================================================================
// 按了之后（资料层规则 r3、审核 S2）
// =====================================================================
test('far 的卡按完变「这期还了」→ 重画后那列没有按钮；today 的卡按完（到期日当天已还）→ 那列也没有按钮', async (t) => {
  await withPage(t, { cards: SIX }, async ({ row, store, setPay, advance }) => {
    setPay((c) => { store.update(c.id, { paid_through: cardState(c, TODAY).payTarget }); });
    click(payOf(row('Hong Leong')));
    await flush();
    assert.equal(visibleText(row('Hong Leong').querySelector('.card-row-status')), '这期还了');
    assert.equal(payOf(row('Hong Leong')), null);
    advance(800);
    click(payOf(row('Public Bank')));
    await flush();
    assert.equal(visibleText(row('Public Bank').querySelector('.card-row-status')), '这期还了');
    assert.equal(payOf(row('Public Bank')), null, '到期日当天已还：隔天才轮到下一期');
  });
});

// =====================================================================
// 内容签名：内容没变就不换节点（保住键盘、读屏焦点）
// =====================================================================
test('清单的状态照卡 id 对（修正轮 1）：pick.rest 是复制出来的卡（不是 states 里那批物件）也画得出来，状态、按钮都对', async (t) => {
  await withPage(t, { cards: [] }, ({ dom }) => {
    const slot = dom.mk('div');
    const view = mountCardsList(slot, { canPay: (c, st) => st.payTarget !== null, onOpenCard: () => {}, onPay: () => {} });
    const states = new Map([PB, GE].map((c) => [c.id, cardState(c, TODAY)]));
    // 哪天 heroPick／sortCards 复制卡片清单：rest 里是内容一样、物件不同的卡
    view.paint({ mode: 'urgent', card: CIMB, rest: [{ ...PB }, { ...GE }] }, states, false);
    const lis = slot.querySelectorAll('.card-row');
    assert.deepEqual(lis.map((li) => li.querySelector('.card-row-name').textContent), ['Public Bank', 'Great Eastern']);
    assert.deepEqual(lis.map((li) => visibleText(li.querySelector('.card-row-status'))), ['今天到期', '这期还了']);
    assert.deepEqual(lis.map((li) => li.querySelector('.card-row-pay') !== null), [true, false]);
  });
});

test('同样资料重画（store 通知、rerender、enter、新物件同内容）：标题、每一列与列里所有节点都是同一批（===）', async (t) => {
  await withPage(t, { cards: SIX }, ({ one, store, page }) => {
    const slot = one('.cards-list-slot');
    const before = allEls(slot);
    assert.ok(before.length > 30, '前提：有内容');
    store.notify();
    page.rerender();
    page.enter();
    store.list = store.list.map((c) => ({ ...c }));
    store.notify();
    const after = allEls(slot);
    assert.equal(after.length, before.length);
    after.forEach((el, i) => assert.ok(el === before[i], `第 ${i} 个元素被换掉了（${el.className}）`));
  });
});

test('只有一列的资料变了（金额）：只换那一列的内容（li 还是同一个），别列一个节点都不换', async (t) => {
  await withPage(t, { cards: SIX }, ({ row, store }) => {
    const li = row('Public Bank');
    const inner = li.children[0];
    const others = ['Maybank', 'Great Eastern', 'Hong Leong', 'RHB'].map((n) => [n, allEls(row(n))]);
    store.update('c-pb', { amount_minor: 125100 });
    assert.ok(row('Public Bank') === li, 'li 不换');
    assert.ok(li.children[0] !== inner, '内容换了');
    assert.equal(visibleText(li.querySelector('.card-row-sub')), '车贷 · RM 1,251.00 / 月');
    for (const [n, els] of others) {
      const now = allEls(row(n));
      assert.equal(now.length, els.length, n);
      now.forEach((el, i) => assert.ok(el === els[i], `${n} 第 ${i} 个元素被换掉了`));
    }
  });
});

test('顺序变了（Maybank 改到期日变最后）：li 是同一个元素、搬到新位置，内容照新资料', async (t) => {
  await withPage(t, { cards: SIX }, ({ row, rows, store }) => {
    const may = row('Maybank');
    const pb = row('Public Bank');
    store.update('c-may', { due_kind: 'none', due_day: null });
    assert.deepEqual(names(rows()), ['Public Bank', 'Hong Leong', 'Great Eastern', 'Maybank', 'RHB']);
    assert.ok(row('Maybank') === may);
    assert.ok(row('Public Bank') === pb);
    assert.equal(visibleText(may.querySelector('.card-row-status')), '没设到期日');
    assert.equal(payOf(may), null);
  });
});

test('眼睛切换：有卡号或金额的列内容换掉；资料删掉一张 → 那列拿掉、别列不动', async (t) => {
  const storage = memStorage();
  await withPage(t, { cards: SIX, storage }, ({ row, rows, store }) => {
    const kids = row('Maybank').children[0];
    try {
      setHiddenAll(storage, true);
      assert.ok(row('Maybank').children[0] !== kids, '隐藏要换');
    } finally {
      setHiddenAll(storage, false);
    }
    const ge = allEls(row('Great Eastern'));
    store.list = store.list.filter((c) => c.id !== 'c-hl');
    store.notify();
    assert.deepEqual(names(rows()), ['Public Bank', 'Maybank', 'Great Eastern', 'RHB']);
    allEls(row('Great Eastern')).forEach((el, i) => assert.ok(el === ge[i]));
  });
});

test('不显示的栏位变了（备注）：那列节点不换，但点 main、「我还了」拿到的是新的那张（按钮读最新资料）', async (t) => {
  await withPage(t, { cards: SIX }, async ({ row, store, opened, paid }) => {
    const els = allEls(row('Maybank'));
    store.update('c-may', { note: '新的备注' });
    allEls(row('Maybank')).forEach((el, i) => assert.ok(el === els[i], `第 ${i} 个元素被换掉了`));
    click(row('Maybank').querySelector('.card-row-main'));
    click(payOf(row('Maybank')));
    await flush();
    assert.deepEqual(opened.map((c) => c.note), ['新的备注']);
    assert.deepEqual(paid.map((c) => c.note), ['新的备注']);
  });
});

// =====================================================================
// 坏卡（页面层过滤；不改 card-periods.js）
// =====================================================================
test('坏卡（缺 start_on）：小红点、大卡、清单同一份（清单没有那张）；同一张坏卡这个页面只印一次（通知、rerender、enter 都不再印），印的只有错误种类', async (t) => {
  const BAD = Object.freeze({ ...HL, id: 'c-bad', name: 'Zeta Visa', first4: '9999', last4: '8888', start_on: undefined });
  const err = t.mock.method(console, 'error', () => {});
  const store = fakeStore([BAD, CIMB, PB, GE]);
  try {
    await withPage(t, { store }, ({ rows, badges, page }) => {
      assert.deepEqual(badges, [2], '小红点只算好的（CIMB、PB）');
      assert.deepEqual(names(rows()), ['Public Bank', 'Great Eastern']);
      store.notify();
      page.rerender();
      page.enter();
      assert.equal(err.mock.callCount(), 1, '同一张卡只印一次');
      const logged = err.mock.calls[0].arguments.map(String).join(' ');
      assert.match(logged, /^\[cards\]/);
      assert.ok(logged.includes('TypeError'));
      for (const leak of ['Zeta', '9999', '8888', 'c-bad']) assert.ok(!logged.includes(leak), `console 不能有 ${leak}：${logged}`);
      // 另一张坏卡：照样印一次
      store.list = [...store.list, { ...BAD, id: 'c-bad-2' }];
      store.notify();
      assert.equal(err.mock.callCount(), 2);
    });
    // 「印过」的集合放在 mountCards 里（不放模组层）：另一个页面挂同一张坏卡，自己也印一次
    await withPage(t, { store: fakeStore([BAD, CIMB]) }, () => {
      assert.equal(err.mock.callCount(), 3, '每个页面各印各的');
    });
  } finally {
    store.list = [];   // 这一页还订着 hidden-sync：后面的测试按眼睛时不要再印错
  }
});

test('清单副行的字算不出来的卡（金额是 BigInt，formatRM 会丢错）也先滤掉：清单与大卡照画其他张、只印一次错误种类', async (t) => {
  const ODD = { ...HL, id: 'c-odd', name: 'Odd', amount_minor: 10n };
  assert.throws(() => `${Math.abs(ODD.amount_minor)}`, TypeError, '前提：这张卡的金额会让 formatRM 丢错');
  const err = t.mock.method(console, 'error', () => {});
  const store = fakeStore([ODD, CIMB, PB]);
  try {
    await withPage(t, { store }, ({ rows, one, badges }) => {
      assert.deepEqual(names(rows()), ['Public Bank']);
      assert.equal(one('.cards-hero-name').textContent, 'CIMB');
      assert.deepEqual(badges, [2]);
      assert.equal(err.mock.callCount(), 1);
      assert.ok(err.mock.calls[0].arguments.map(String).join(' ').includes('TypeError'));
    });
  } finally {
    store.list = [];
  }
});

test('名称不是非空字串的卡（缺名称、空字串、数字）也先滤掉（修正轮 1）：mountCards 不丢错、大卡与清单照画好卡、小红点只算好卡；每张只印一次错误种类、不印卡片内容', async (t) => {
  // 三张都照 Public Bank（今天到期、urgent）：没滤掉的话小红点会多算，两张同状态同日期排序时会比名称（byName）丢错
  const NONAME = { ...PB, id: 'c-noname', name: undefined };
  const EMPTY = { ...PB, id: 'c-empty', name: '' };
  const NUM = { ...PB, id: 'c-num', name: 42 };
  const err = t.mock.method(console, 'error', () => {});
  const store = fakeStore([NONAME, CIMB, EMPTY, MAY, NUM]);
  try {
    await withPage(t, { store }, ({ rows, one, badges }) => {
      assert.equal(one('.cards-hero-name').textContent, 'CIMB', '大卡照画好卡');
      assert.deepEqual(names(rows()), ['Maybank'], '清单只有好卡');
      assert.deepEqual(badges, [2], '小红点只算好卡（CIMB、Maybank）');
      assert.equal(err.mock.callCount(), 3, '三张各印一次');
      for (const call of err.mock.calls) {
        const logged = call.arguments.map(String).join(' ');
        assert.match(logged, /^\[cards\]/);
        assert.ok(logged.includes('TypeError'), logged);
        for (const leak of ['车贷', '1,250', 'c-noname', 'c-empty', 'c-num', '42']) assert.ok(!logged.includes(leak), `console 不能有 ${leak}：${logged}`);
      }
      store.notify();
      assert.equal(err.mock.callCount(), 3, '同一张这页只印一次');
      assert.deepEqual(badges, [2, 2]);
    });
  } finally {
    store.list = [];
  }
});

test('挂上那一次 store.cards() 就丢错：空白提示、大卡（容器与包装层）、清单都先藏着，不露出空的柠檬卡壳；资料好了由内容决定打开', async (t) => {
  const err = t.mock.method(console, 'error', () => {});
  const store = fakeStore([CIMB, PB]);
  let broken = true;
  const cardsOf = store.cards;
  store.cards = function cards() {
    if (broken) throw new RangeError('存储坏了');
    return cardsOf.call(this);
  };
  try {
    await withPage(t, { store }, ({ one }) => {
      assert.equal(err.mock.callCount(), 1);
      for (const sel of ['.cards-empty', '.cards-hero-slot', '.cards-hero-wrap', '.cards-list-slot']) assert.equal(one(sel).hidden, true, `${sel} 要先藏着`);
      broken = false;
      store.notify();
      assert.equal(one('.cards-empty').hidden, true);
      for (const sel of ['.cards-hero-slot', '.cards-hero-wrap', '.cards-list-slot']) assert.equal(one(sel).hidden, false, sel);
    });
  } finally {
    broken = false;
    store.list = [];
  }
});

// =====================================================================
// 按下整列（照首页账单列：PRESS_DELAY 90／PRESS_FLASH 120／SCROLL_QUIET 150／PRESS_SLOP 8）
// =====================================================================
const press = (el, at = [100, 150]) => dispatch(el, touchEv('touchstart', el, [at]));
const lift = (el) => dispatch(el, touchEv('touchend', el, []));
const pressed = (li) => li.classList.contains('is-pressed');

test('按住 main：90ms 后整列 li 加 is-pressed（89ms 还没有）；放开拿掉', async (t) => {
  await withPage(t, { cards: SIX }, ({ row, advance }) => {
    const li = row('Maybank');
    const name = li.querySelector('.card-row-name');
    press(name);
    advance(89);
    assert.equal(pressed(li), false);
    advance(1);
    assert.equal(pressed(li), true);
    lift(name);
    assert.equal(pressed(li), false);
  });
});

test('快点（还没到 90ms 就放开、没移动）：放开那一刻闪一下 is-pressed，120ms 后拿掉', async (t) => {
  await withPage(t, { cards: SIX }, ({ row, advance }) => {
    const li = row('Maybank');
    const name = li.querySelector('.card-row-name');
    press(name);
    advance(50);
    assert.equal(pressed(li), false);
    lift(name);
    assert.equal(pressed(li), true);
    advance(119);
    assert.equal(pressed(li), true);
    advance(1);
    assert.equal(pressed(li), false);
  });
});

test('按着移动超过 8px → 收起（刚好 8px 不算）；touchcancel 也收起', async (t) => {
  await withPage(t, { cards: SIX }, ({ row, advance }) => {
    const li = row('Maybank');
    const name = li.querySelector('.card-row-name');
    press(name);
    advance(100);
    dispatch(name, touchEv('touchmove', name, [[108, 150]]));
    assert.equal(pressed(li), true, '刚好 8px');
    dispatch(name, touchEv('touchmove', name, [[100, 159]]));
    assert.equal(pressed(li), false, '9px 收起');
    lift(name);
    assert.equal(pressed(li), false, '收起之后放开不闪');
    // 还没显示就移动 9px：之后也不会显示
    press(name);
    advance(40);
    dispatch(name, touchEv('touchmove', name, [[109, 150]]));
    advance(100);
    assert.equal(pressed(li), false);
    lift(name);
    assert.equal(pressed(li), false);
    // touchcancel
    press(name);
    advance(100);
    dispatch(name, touchEv('touchcancel', name, []));
    assert.equal(pressed(li), false);
  });
});

test('第二根手指：两指一起按不缩；先一指按住、第二指落下（touchstart 或移动时 touches 变 2）就收起', async (t) => {
  await withPage(t, { cards: SIX }, ({ row, advance }) => {
    const li = row('Maybank');
    const name = li.querySelector('.card-row-name');
    dispatch(name, touchEv('touchstart', name, [[100, 150], [200, 150]]));
    advance(100);
    assert.equal(pressed(li), false, '两指一起');
    lift(name);
    press(name);
    advance(100);
    assert.equal(pressed(li), true);
    dispatch(name, touchEv('touchstart', name, [[100, 150], [200, 150]]));
    assert.equal(pressed(li), false, '第二指落在清单里');
    lift(name);
    press(name);
    advance(100);
    dispatch(name, touchEv('touchmove', name, [[100, 150], [300, 150]]));
    assert.equal(pressed(li), false, '第二指落在清单外：移动时 touches 是 2');
    lift(name);
  });
});

test('捲动：按着时捲动 → 收起；刚捲动过（< 150ms）的按下不启动，满 150ms 照常', async (t) => {
  await withPage(t, { cards: SIX }, ({ dom, row, advance }) => {
    const li = row('Maybank');
    const name = li.querySelector('.card-row-name');
    press(name);
    advance(100);
    dom.document.fire('scroll');
    assert.equal(pressed(li), false, '捲动收起');
    lift(name);
    assert.equal(pressed(li), false, '收起之后放开不闪');
    advance(149);   // 离捲动 149ms
    press(name);
    advance(100);
    assert.equal(pressed(li), false, '149ms：轻点停住惯性捲动，这一下不按');
    lift(name);
    dom.document.fire('scroll');
    advance(150);
    press(name);
    advance(90);
    assert.equal(pressed(li), true, '满 150ms 照常');
    lift(name);
  });
});

test('按在「我还了」上：整列不缩（按钮自己 :active 缩）', async (t) => {
  await withPage(t, { cards: SIX }, ({ row, advance }) => {
    const li = row('Maybank');
    const pay = payOf(li);
    press(pay);
    advance(200);
    assert.equal(pressed(li), false);
    lift(pay);
    assert.equal(pressed(li), false, '放开也不闪');
    advance(200);
    assert.equal(pressed(li), false);
  });
});

test('按着时那列被重画（项目错误记录 12-04）：旧元素收到 touchend／touchcancel／超过 8px 的 touchmove → 整列照样收起，旧元素上的监听拿掉', async (t) => {
  const touchListeners = (el) => el.listeners.filter((l) => l.type.startsWith('touch')).length;
  for (const end of ['touchend', 'touchcancel', 'move']) {
    await withPage(t, { cards: SIX }, ({ row, store, advance }) => {
      const li = row('Public Bank');
      const name = li.querySelector('.card-row-name');
      press(name);
      advance(100);
      assert.equal(pressed(li), true);
      store.update('c-pb', { amount_minor: 125100 });   // 字变了 → 那列内容整组换掉
      assert.ok(!li.contains(name), '前提：旧的字已经离开那一列');
      assert.ok(row('Public Bank') === li);
      if (end === 'move') {
        dispatch(name, touchEv('touchmove', name, [[109, 150]]));
        assert.equal(pressed(li), false, '移动 9px（只到得了旧元素）');
        lift(name);
      } else dispatch(name, touchEv(end, name, []));
      assert.equal(pressed(li), false, end);
      assert.equal(touchListeners(name), 0, `${end}：手势结束，旧元素上的监听拿掉`);
    });
  }
});

test('按着时被重画、快点放开（还没到 90ms）：旧元素收到 touchend → 照样闪一下、120ms 后拿掉', async (t) => {
  await withPage(t, { cards: SIX }, ({ row, store, advance }) => {
    const li = row('Public Bank');
    const name = li.querySelector('.card-row-name');
    press(name);
    advance(40);
    store.update('c-pb', { amount_minor: 125100 });
    lift(name);
    assert.equal(pressed(li), true);
    advance(120);
    assert.equal(pressed(li), false);
  });
});

test('按着的那列被拿掉（那张卡变最急、搬上大卡）：马上收起、旧元素上的监听马上拿掉；之后的放开不出错，新的按压照常', async (t) => {
  const touchListeners = (el) => el.listeners.filter((l) => l.type.startsWith('touch')).length;
  await withPage(t, { cards: [CIMB, PB, MAY] }, ({ row, store, advance }) => {
    const li = row('Maybank');
    const name = li.querySelector('.card-row-name');
    press(name);
    advance(100);
    assert.ok(touchListeners(name) > 0, '前提：按着时旧元素上有监听');
    store.update('c-may', { due_day: 10 });   // 12-10 那期没还 → 已过 8 天，比 CIMB 急
    assert.equal(li.parent, null, '前提：那列拿掉了');
    assert.equal(pressed(li), false, '拿掉时就收起');
    assert.equal(touchListeners(name), 0, '旧元素上的监听马上拿掉（不等放开）');
    lift(name);
    const pb = row('Public Bank');
    const pbName = pb.querySelector('.card-row-name');
    press(pbName);
    advance(90);
    assert.equal(pressed(pb), true);
    lift(pbName);
  });
});

// =====================================================================
// 错开进场：只在 enter()（切进卡包）
// =====================================================================
test('错开进场只在 enter()：标题与看得到的列照画面顺序错开（staggerDelay）、从下 12px 淡入；资料通知、rerender、挂上都不播', async (t) => {
  await withPage(t, { cards: SIX }, ({ one, rows, store, page }) => {
    const els = [one('.cards-list-title'), ...rows()];
    assert.ok(els.every((el) => el.anims.length === 0), '挂上不播');
    store.notify();
    page.rerender();
    assert.ok(els.every((el) => el.anims.length === 0), '通知、rerender 不播');
    page.enter();
    els.forEach((el, i) => {
      assert.equal(el.anims.length, 1, `第 ${i} 个`);
      assert.equal(el.anims[0].kf[0].transform, 'translateY(12px)');
      assert.equal(el.anims[0].opts.delay, staggerDelay(i));
    });
    assert.equal(one('.cards-hero').anims.length, 0, '大卡不错开');
  });
  await withPage(t, { cards: SIX, reduced: true }, ({ rows, page }) => {
    page.enter();
    for (const li of rows()) {
      assert.equal(li.anims.length, 1);
      assert.deepEqual(Object.keys(li.anims[0].kf[0]), ['opacity'], '减少动态：只淡入');
    }
  });
  // 没有其他卡（标题藏起来、没有列）：不播
  await withPage(t, { cards: [CIMB] }, ({ one, page }) => {
    page.enter();
    assert.equal(one('.cards-list-title').anims.length, 0);
  });
});

// =====================================================================
// 连按闸（审核 M4）：任何一次「我还了」开始后全部停用，动作结束（onPay 的 Promise）＋800ms 才恢复
// =====================================================================
const payMark = (store) => (c) => { store.update(c.id, { paid_through: cardState(store.cardById(c.id), TODAY).payTarget }); };

test('连按（大卡）：按完资料变、同一个位置换成另一张卡的「我还了」→ 800ms 内再按不呼叫 onPay，满 800ms 照常', async (t) => {
  await withPage(t, { cards: [PB, MAY] }, async ({ one, store, paid, setPay, advance }) => {
    setPay(payMark(store));
    click(one('.cards-pay'));
    assert.equal(one('.cards-hero-name').textContent, 'Maybank', '前提：大卡换成下一张');
    click(one('.cards-pay'));
    await flush();
    click(one('.cards-pay'));
    advance(799);
    click(one('.cards-pay'));
    assert.deepEqual(paid.map((c) => c.id), ['c-pb'], '800ms 内都不算');
    advance(1);
    click(one('.cards-pay'));
    await flush();
    assert.deepEqual(paid.map((c) => c.id), ['c-pb', 'c-may']);
  });
});

test('连按（清单）：按完重画、同一个位置换成别张卡的「我还了」→ 800ms 内无效；闸也挡大卡（任何一个「我还了」开始后全部停用）', async (t) => {
  await withPage(t, { cards: [CIMB, PB, MAY] }, async ({ one, rows, store, paid, setPay, advance }) => {
    setPay(payMark(store));
    assert.deepEqual(names(rows()), ['Public Bank', 'Maybank']);
    click(payOf(rows()[0]));
    assert.deepEqual(names(rows()), ['Maybank', 'Public Bank'], '前提：第一列换成 Maybank');
    await flush();
    click(payOf(rows()[0]));
    click(one('.cards-pay'));
    advance(799);
    click(payOf(rows()[0]));
    assert.deepEqual(paid.map((c) => c.id), ['c-pb']);
    advance(1);
    click(payOf(rows()[0]));
    await flush();
    assert.deepEqual(paid.map((c) => c.id), ['c-pb', 'c-may']);
  });
  // 先按大卡 → 清单的也停用
  await withPage(t, { cards: [CIMB, PB] }, async ({ one, rows, paid, setPay, advance }) => {
    const d = deferred();
    setPay(() => d.promise);
    click(one('.cards-pay'));
    click(payOf(rows()[0]));
    d.resolve();
    await flush();
    advance(799);
    click(payOf(rows()[0]));
    assert.deepEqual(paid.map((c) => c.id), ['c-cimb']);
    advance(1);
    click(payOf(rows()[0]));
    assert.deepEqual(paid.map((c) => c.id), ['c-cimb', 'c-pb']);
  });
});

test('闸从动作结束才开始算：onPay 的 Promise 还没结束（面板还开着）多久都不能再按；结束后再 800ms', async (t) => {
  await withPage(t, { cards: [CIMB, PB] }, async ({ one, rows, paid, setPay, advance }) => {
    const d = deferred();
    setPay(() => d.promise);
    click(payOf(rows()[0]));
    await flush();
    advance(5000);
    click(payOf(rows()[0]));
    click(one('.cards-pay'));
    assert.equal(paid.length, 1, '面板还开着');
    d.resolve();
    await flush();
    advance(799);
    click(one('.cards-pay'));
    assert.equal(paid.length, 1);
    advance(1);
    click(one('.cards-pay'));
    assert.equal(paid.length, 2);
  });
});

test('停用期间所有「我还了」（大卡与清单，含期间重画新建的）aria-disabled="true"；恢复后拿掉', async (t) => {
  await withPage(t, { cards: [CIMB, PB, MAY, HL] }, async ({ all, store, setPay, advance, rows }) => {
    const btns = () => [...all('.cards-pay'), ...all('.card-row-pay')];
    assert.ok(btns().every((b) => b.getAttribute('aria-disabled') === null), '平常没有');
    setPay(payMark(store));
    click(payOf(rows()[0]));   // Public Bank → 这期还了，清单重画
    await flush();
    assert.equal(btns().length, 3, '大卡 CIMB、清单 Maybank、Hong Leong');
    assert.ok(btns().every((b) => b.getAttribute('aria-disabled') === 'true'), '全部停用');
    store.update('c-hl', { amount_minor: 238100 });   // 停用期间那列重画、按钮新建
    assert.equal(payOf(rows().find((li) => li.querySelector('.card-row-name').textContent === 'Hong Leong')).getAttribute('aria-disabled'), 'true', '新建的也停用');
    advance(800);
    assert.ok(btns().every((b) => b.getAttribute('aria-disabled') === null), '恢复后拿掉');
  });
});

test('灰色胶囊（is-quiet）照样吃连按闸：按了别张的「我还了」→ 灰的也 aria-disabled、点了不呼叫 onPay；800ms 后恢复、照常能按', async (t) => {
  await withPage(t, { cards: [CIMB, MAY, HL] }, async ({ row, store, paid, setPay, advance }) => {
    setPay(payMark(store));
    click(payOf(row('Maybank')));
    await flush();
    const quiet = payOf(row('Hong Leong'));
    assert.ok(quiet.classList.contains('is-quiet'), '前提：Hong Leong 是灰的');
    assert.equal(quiet.getAttribute('aria-disabled'), 'true');
    click(quiet);
    assert.deepEqual(paid.map((c) => c.id), ['c-may'], '停用期间点灰的不算');
    advance(800);
    assert.equal(payOf(row('Hong Leong')).getAttribute('aria-disabled'), null);
    click(payOf(row('Hong Leong')));
    await flush();
    assert.deepEqual(paid.map((c) => c.id), ['c-may', 'c-hl'], '恢复后灰的照常能按');
  });
});

test('onPay 丢错（同步丢、或 Promise 失败）：console 只记错误种类；闸照样在 800ms 后恢复', async (t) => {
  const err = t.mock.method(console, 'error', () => {});
  for (const mode of ['sync', 'reject']) {
    await withPage(t, { cards: [CIMB, PB] }, async ({ one, paid, setPay, advance }) => {
      const before = err.mock.callCount();
      setPay(() => {
        if (mode === 'sync') throw new TypeError('CIMB 4364 坏了');
        return Promise.reject(new RangeError('CIMB 4364 坏了'));
      });
      click(one('.cards-pay'));
      await flush();
      assert.equal(err.mock.callCount(), before + 1, mode);
      const logged = err.mock.calls.at(-1).arguments.map(String).join(' ');
      assert.match(logged, /^\[cards\]/);
      assert.ok(logged.includes(mode === 'sync' ? 'TypeError' : 'RangeError'), logged);
      for (const leak of ['CIMB', '4364', '坏了']) assert.ok(!logged.includes(leak), `console 不能有 ${leak}：${logged}`);
      advance(800);
      click(one('.cards-pay'));
      assert.equal(paid.length, 2, `${mode}：800ms 后可以再按`);
    });
  }
});

test('过期按完、资料已经标了才丢错（例如之后的提示条出错）：照资料算——那张这次先不显示；console 只记一次错误种类', async (t) => {
  const err = t.mock.method(console, 'error', () => {});
  for (const mode of ['sync', 'reject']) {
    await withPage(t, { cards: [CIMB, MAY] }, async ({ one, row, store, setPay, page }) => {
      const before = err.mock.callCount();
      setPay((c) => {
        payMark(store)(c);
        if (mode === 'sync') throw new TypeError('CIMB 提示条坏了');
        return Promise.reject(new RangeError('CIMB 提示条坏了'));
      });
      click(one('.cards-pay'));
      await flush();
      assert.equal(visibleText(row('CIMB').querySelector('.card-row-status')), '还有 25 天', `${mode}：前提：资料真的标了`);
      assert.equal(payOf(row('CIMB')), null, `${mode}：已经标了，这次先不显示`);
      assert.equal(err.mock.callCount(), before + 1, mode);
      const logged = err.mock.calls.at(-1).arguments.map(String).join(' ');
      assert.ok(logged.includes(mode === 'sync' ? 'TypeError' : 'RangeError'), logged);
      for (const leak of ['CIMB', '提示条']) assert.ok(!logged.includes(leak), `console 不能有 ${leak}：${logged}`);
      page.enter();
      assert.ok(payOf(row('CIMB')), `${mode}：enter() 之后回来`);
    });
  }
});

// =====================================================================
// 过期才按「我还了」的那张：这次进卡包期间先不显示（用户 2026-12-06 选 a）
// =====================================================================
test('过期按完（paid_through 到那一期）：同一次进卡包，那张卡（变「还有 25 天」、搬到清单）没有「我还了」；enter() 之后才回来', async (t) => {
  await withPage(t, { cards: [CIMB, MAY] }, async ({ one, row, store, setPay, advance, page }) => {
    setPay(payMark(store));
    click(one('.cards-pay'));
    await flush();
    assert.equal(one('.cards-hero-name').textContent, 'Maybank', '大卡换成 Maybank（它自己的按钮照有）');
    assert.ok(one('.cards-pay'));
    const li = row('CIMB');
    assert.equal(visibleText(li.querySelector('.card-row-status')), '还有 25 天');
    assert.equal(payOf(li), null, '过期才按的那张：这次先不显示');
    advance(800);
    store.notify();
    assert.equal(payOf(row('CIMB')), null, '闸过了、再重画也一样');
    page.enter();
    assert.ok(payOf(row('CIMB')), '离开再进来（enter）才回来');
  });
});

test('过期按完、下一期 3 天内（soon）还留在大卡上：大卡没有「我还了」；enter() 之后才有', async (t) => {
  // 今天 12-28：每月 31 号（小月算月底）、10 月那期还了 → 11-30 那期已过 28 天；按完 → 下一期 12-31，还有 3 天
  const C31 = Object.freeze({ ...M, id: 'c-31', name: 'Ambank', type: '信用卡', due_kind: 'monthly', due_day: 31, paid_through: '2026-10' });
  assert.equal(cardState(C31, '2026-12-28').status, 'over');
  await withPage(t, { cards: [C31], now: Date.UTC(2026, 11, 28, 4, 0) }, async ({ one, all, store, setPay, page }) => {
    setPay((c) => { store.update(c.id, { paid_through: '2026-11' }); });
    click(one('.cards-pay'));
    await flush();
    assert.equal(one('.cards-hero-status').textContent, '还有 3 天');
    assert.equal(all('.cards-pay').length, 0);
    page.enter();
    assert.equal(all('.cards-pay').length, 1);
  });
});

test('过期卡按了但取消（paid_through 没变）：按钮照旧；卡在动作中被删掉：不出错', async (t) => {
  await withPage(t, { cards: [CIMB, PB] }, async ({ one, all, advance, setPay, store }) => {
    setPay(() => Promise.resolve());
    click(one('.cards-pay'));
    await flush();
    advance(800);
    assert.equal(one('.cards-hero-name').textContent, 'CIMB');
    assert.equal(all('.cards-pay').length, 1, '取消：照旧');
    assert.equal(one('.cards-pay').getAttribute('aria-disabled'), null);
    setPay(() => { store.list = store.list.filter((c) => c.id !== 'c-cimb'); store.notify(); });
    click(one('.cards-pay'));
    await flush();
    assert.equal(one('.cards-hero-name').textContent, 'Public Bank');
  });
});

test('不靠 onPay 的回传值：回 false 但资料真的标了 → 先不显示；回 true 但资料没变 → 照旧', async (t) => {
  await withPage(t, { cards: [CIMB, MAY] }, async ({ one, row, store, setPay }) => {
    setPay((c) => { payMark(store)(c); return Promise.resolve(false); });
    click(one('.cards-pay'));
    await flush();
    assert.equal(payOf(row('CIMB')), null);
  });
  await withPage(t, { cards: [CIMB, MAY] }, async ({ one, all, setPay, advance }) => {
    setPay(() => Promise.resolve(true));
    click(one('.cards-pay'));
    await flush();
    advance(800);
    assert.equal(one('.cards-hero-name').textContent, 'CIMB');
    assert.equal(all('.cards-pay').length, 1);
  });
});

test('不是过期才按的（today、soon、far）不算：按完、撤销（改回还没还）之后按钮马上回来', async (t) => {
  for (const [card, period] of [[PB, '2026-11'], [MAY, '2026-11'], [HL, '2026-12']]) {
    await withPage(t, { cards: [CIMB, card] }, async ({ row, store, setPay, advance }) => {
      setPay(payMark(store));
      click(payOf(row(card.name)));
      await flush();
      advance(800);
      assert.equal(payOf(row(card.name)), null, `${card.name}：这期还了`);
      store.update(card.id, { paid_through: period });   // 撤销
      assert.ok(payOf(row(card.name)), `${card.name}：撤销后按钮回来（没被记成过期才按）`);
    });
  }
});

test('动作跨过 enter()（离开再进来之后才结束）：不算进新的这次', async (t) => {
  await withPage(t, { cards: [CIMB, MAY] }, async ({ one, row, store, setPay, page }) => {
    const d = deferred();
    setPay((c) => { payMark(store)(c); return d.promise; });
    click(one('.cards-pay'));
    page.enter();
    d.resolve();
    await flush();
    assert.ok(payOf(row('CIMB')), '新的这次照资料显示');
  });
});

// Task 17c-1 第 6 题（用户 2026-12-10「撤销后按钮马上回来」）：卡包页呼叫 onPay(card, { onUndone })；
// 提示条「撤销」成功时 card-pay.js 呼叫 onUndone → 过期才按的那张马上回来（真的 payFlow 整段在 tests/card-pay.test.js）。
// 这里只测 onUndone 本身；card-pay.js 是撤销做完才叫 onUndone，所以先把资料退回（Task 17c-2 M1：资料没退回不算，见下面 M1 那条）。
// CIMB 退回后又过期、回到大卡
test('第 6 题：onPay 第二个参数是 { onUndone }；过期才按那次撤销（资料退回）后的 onUndone() → 同一次进卡包马上回来（不等 enter）', async (t) => {
  await withPage(t, { cards: [CIMB, MAY] }, async ({ one, all, row, store, setPay }) => {
    const more = [];
    setPay((c, m) => { payMark(store)(c); more.push(m); });
    click(one('.cards-pay'));
    await flush();
    assert.equal(more.length, 1);
    assert.deepEqual(Object.keys(more[0]), ['onUndone']);
    assert.equal(typeof more[0].onUndone, 'function');
    assert.equal(payOf(row('CIMB')), null, '前提：过期才按，先不显示');
    store.update('c-cimb', { paid_through: '2026-11' });   // 撤销做完：资料退回 → CIMB 又过期、回到大卡
    assert.equal(one('.cards-hero-name').textContent, 'CIMB', '前提');
    assert.equal(all('.cards-pay').length, 0, '前提：还没叫 onUndone，照样不显示');
    more[0].onUndone();
    assert.equal(all('.cards-pay').length, 1, '马上回来');
  });
});

test('第 6 题：跨过 enter() 的 onUndone 不算——上一次进卡包那次的撤销，不会让这次进卡包又过期才按的那张提早回来', async (t) => {
  await withPage(t, { cards: [CIMB, MAY] }, async ({ one, all, row, store, setPay, page, advance }) => {
    const undos = [];
    setPay((c, m) => { payMark(store)(c); undos.push(m.onUndone); });
    click(one('.cards-pay'));                               // 第 1 次进卡包：CIMB 过期才按
    await flush();
    page.enter();                                           // 离开再进来
    advance(800);
    store.update('c-cimb', { paid_through: '2026-11' });   // 别台改回（不经过这边的撤销）→ CIMB 又过期、回到大卡
    assert.equal(one('.cards-hero-name').textContent, 'CIMB', '前提');
    click(one('.cards-pay'));                               // 这次进卡包：又过期才按
    await flush();
    assert.equal(payOf(row('CIMB')), null, '前提：这次也先不显示');
    store.update('c-cimb', { paid_through: '2026-11' });   // 这次的撤销做完：资料退回（Task 17c-2 M1：退回了 onUndone 才算）→ 又回到大卡
    assert.equal(one('.cards-hero-name').textContent, 'CIMB', '前提');
    assert.equal(all('.cards-pay').length, 0, '前提：还没叫 onUndone，照样不显示');
    undos[0]();
    assert.equal(all('.cards-pay').length, 0, '上一次进卡包那次的撤销：不算');
    undos[1]();
    assert.equal(all('.cards-pay').length, 1, '这次的撤销：马上回来');
  });
});

test('第 6 题：不是过期按的那次（today）呼叫 onUndone → 不动「过期才按」的记录（别张照样不显示）', async (t) => {
  await withPage(t, { cards: [CIMB, PB, MAY] }, async ({ one, row, store, setPay, advance }) => {
    const undos = [];
    setPay((c, m) => { payMark(store)(c); undos.push(m.onUndone); });
    click(one('.cards-pay'));                               // CIMB 过期才按 → 搬到清单
    await flush();
    advance(800);
    assert.equal(one('.cards-hero-name').textContent, 'Public Bank', '前提：大卡换成今天到期的 PB');
    click(one('.cards-pay'));                               // PB 今天到期：不是过期按的
    await flush();
    undos[1]();
    assert.equal(payOf(row('CIMB')), null, 'CIMB 照样不显示');
  });
});

// Task 17c-2 M1（17c-1 审核）：撤销「成功」不代表卡退回了——卡的规则被改过、别台改过 paid_through 时，store.revertCardChange
// 不动卡片也算成功（store.js revertCardChange）。onUndone 拿掉前先看资料（store.cardById 的 paid_through）已经不到那期
// （跟加进集合时的 reachedPeriod 对称）才拿掉、重画
test('M1：撤销成功但卡没退回（资料还在那期）→ onUndone() 不让按钮回来；资料真的退回之后再叫 → 才回来', async (t) => {
  await withPage(t, { cards: [CIMB, MAY] }, async ({ one, all, row, store, setPay }) => {
    const more = [];
    setPay((c, m) => { payMark(store)(c); more.push(m); });
    click(one('.cards-pay'));                               // CIMB 过期才按 → 标 2026-12、搬到清单（还有 25 天）
    await flush();
    assert.equal(store.cardById('c-cimb').paid_through, '2026-12', '前提');
    assert.equal(payOf(row('CIMB')), null, '前提：过期才按，先不显示');
    more[0].onUndone();                                     // 撤销「成功」，但卡没退回（还在 2026-12）
    assert.equal(payOf(row('CIMB')), null, '卡没退回：不回来');
    store.update('c-cimb', { paid_through: '2026-11' });   // 资料真的退回 → 又过期、回到大卡
    assert.equal(one('.cards-hero-name').textContent, 'CIMB', '前提');
    assert.equal(all('.cards-pay').length, 0, '前提：还没再叫 onUndone，照样不显示');
    more[0].onUndone();
    assert.equal(all('.cards-pay').length, 1, '退回之后叫：马上回来');
  });
});

// Task 17c-2 M4（17c-1 审核）：不急的（far，还有 14 天）按了也不是「过期才按」——不加进集合，它的撤销也不动集合
// （同上面 today 那条、tests/card-pay.test.js 的 soon 那条）
test('M4：不急的（还有 14 天）按了不算过期才按——资料退回，按钮照资料马上回来；它的 onUndone 不让别张过期才按的提早回来', async (t) => {
  await withPage(t, { cards: [CIMB, MAY, HL] }, async ({ one, row, store, setPay, advance }) => {
    const undos = [];
    setPay((c, m) => { payMark(store)(c); undos.push(m.onUndone); });
    click(one('.cards-pay'));                               // CIMB 过期才按 → 搬到清单、先不显示；大卡换成 Maybank
    await flush();
    advance(800);
    assert.equal(one('.cards-hero-name').textContent, 'Maybank', '前提');
    assert.equal(payOf(row('CIMB')), null, '前提');
    assert.equal(cardState(store.cardById('c-hl'), TODAY).status, 'far', '前提：Hong Leong 不急');
    click(payOf(row('Hong Leong')));                        // 不急的按了 → 这期还了
    await flush();
    assert.equal(store.cardById('c-hl').paid_through, '2027-01', '前提');
    assert.equal(payOf(row('Hong Leong')), null, '前提：这期还了，没有按钮');
    advance(800);
    store.update('c-hl', { paid_through: '2026-12' });     // 撤销做完：资料退回
    assert.ok(payOf(row('Hong Leong')), '不在集合里：资料退回、按钮照资料马上回来（还没叫 onUndone）');
    undos[1]();
    assert.ok(payOf(row('Hong Leong')), '它的 onUndone：照样在');
    assert.equal(payOf(row('CIMB')), null, 'CIMB（过期才按、没撤销）：照样不显示');
  });
});

// Task 17c-1 补做（主控 20:0x 裁定，顾虑 3）：提示条遮不遮要跟卡包画面当下一样——mountCards 回传 amountsHidden()＝它记着的眼睛
// （一开始读 storage，之后跟 onHiddenChange 的通知走），storage 写不进去也跟着画面
test('补做：mountCards 回传 amountsHidden()＝画面当下的眼睛；storage 写不进去（setItem／removeItem 丢错）也跟着画面走', async (t) => {
  const broken = (stuck) => ({
    getItem: () => stuck,
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => { throw new Error('QuotaExceededError'); },
  });
  const sub = (li) => visibleText(li.querySelector('.card-row-sub'));
  await withPage(t, { cards: [CIMB, PB], storage: broken(null) }, async ({ one, row, page, storage }) => {
    assert.equal(typeof page.amountsHidden, 'function');
    assert.equal(page.amountsHidden(), false, '一开始：storage 没存 → 显示');
    click(one('.cards-eye'));
    assert.ok(sub(row('Public Bank')).includes(MASK), '前提：画面藏着');
    assert.equal(readHidden(storage), false, '前提：storage 写不进去，读到的还是「显示」');
    assert.equal(page.amountsHidden(), true, '跟着画面：藏着');
    click(one('.cards-eye'));
    assert.ok(sub(row('Public Bank')).includes('1,250.00'), '前提：画面显示');
    assert.equal(page.amountsHidden(), false, '跟着画面：显示');
  });
  await withPage(t, { cards: [CIMB, PB], storage: broken('1') }, async ({ one, row, page, storage }) => {
    assert.equal(page.amountsHidden(), true, '一开始：storage 存着「藏」→ 藏着');
    assert.ok(sub(row('Public Bank')).includes(MASK), '前提：画面藏着');
    click(one('.cards-eye'));
    assert.ok(sub(row('Public Bank')).includes('1,250.00'), '前提：画面显示');
    assert.equal(readHidden(storage), true, '前提：storage 删不掉，读到的还是「藏着」');
    assert.equal(page.amountsHidden(), false, '跟着画面：显示');
  });
});

test('内容签名里的 pay 变了（只有 canPay 的结果变、字都一样）：大卡与那一列都要换', async (t) => {
  // 清单：CIMB 按完变 far、搬到清单；资料写好就通知（这时还有按钮），Promise 结束才记「过期才按」→ 只有 pay 变
  await withPage(t, { cards: [CIMB, MAY] }, async ({ one, row, store, setPay }) => {
    const d = deferred();
    setPay((c) => { payMark(store)(c); return d.promise; });
    click(one('.cards-pay'));
    const li = row('CIMB');
    const kids = [...li.children];
    assert.ok(payOf(li), '前提：Promise 结束前按钮还在（停用中）');
    assert.equal(payOf(li).getAttribute('aria-disabled'), 'true');
    click(payOf(li));
    d.resolve();
    await flush();
    assert.ok(li.children[0] !== kids[0], '那一列要换');
    assert.equal(payOf(li), null);
    assert.equal(li.querySelector('.card-row-ghost'), null, '占位也拿掉');
  });
  // 大卡：Ambank 按完还是最急（soon）、留在大卡
  const C31 = Object.freeze({ ...M, id: 'c-31', name: 'Ambank', type: '信用卡', due_kind: 'monthly', due_day: 31, paid_through: '2026-10' });
  await withPage(t, { cards: [C31], now: Date.UTC(2026, 11, 28, 4, 0) }, async ({ one, all, store, setPay, paid }) => {
    const d = deferred();
    setPay((c) => { store.update(c.id, { paid_through: '2026-11' }); return d.promise; });
    click(one('.cards-pay'));
    const body = one('.cards-hero-body');
    const kids = [...body.children];
    assert.equal(all('.cards-pay').length, 1, '前提：Promise 结束前按钮还在');
    click(one('.cards-pay'));
    assert.equal(paid.length, 1, '停用中、按了不算（不然会连下一期一起标掉）');
    d.resolve();
    await flush();
    assert.ok(body.children[0] !== kids[0], '大卡要换');
    assert.equal(all('.cards-pay').length, 0);
  });
});

// =====================================================================
// 读原始码
// =====================================================================
const list = () => noComments(read('js/ui/cards-list.js'));
const page = () => noComments(read('js/ui/cards-page.js'));
// 某个函数的内文（缩排两格、在 mount 函数里）：从定义那行到下一个「\n  }\n」；先断言起点 ≥ 0、终点 > 起点
function fnBody(code, head) {
  const a = code.indexOf(head);
  assert.ok(a >= 0, `找不到 ${head}`);
  assert.equal(code.indexOf(head, a + 1), -1, `${head} 要刚好一个`);
  const b = code.indexOf('\n  }\n', a);
  assert.ok(b > a, `${head} 找不到结尾`);
  return code.slice(a, b);
}

test('cards-list.js：按下的 PRESS_DELAY、PRESS_FLASH、SCROLL_QUIET、PRESS_SLOP 跟 home.js 一样', () => {
  const home = noComments(read('js/ui/home.js'));
  const code = list();
  for (const name of ['PRESS_DELAY', 'PRESS_FLASH', 'SCROLL_QUIET', 'PRESS_SLOP']) {
    const re = new RegExp(`^const ${name} = (\\d+);`, 'm');
    const a = code.match(re);
    const b = home.match(re);
    assert.ok(a, `cards-list.js 找不到 const ${name}`);
    assert.ok(b, `home.js 找不到 const ${name}`);
    assert.equal(a[1], b[1], name);
  }
});

test('cards-list.js：「我还了」有没有只经过传进来的 canPay（payTarget 一个字都不出现）；列的内容签名＝JSON.stringify(m.view)，view 含 hidden 与 pay；rowContent 只吃 view', () => {
  const code = list();
  assert.equal(count(code, 'payTarget'), 0);
  const model = fnBody(code, 'function rowModel(card, st) {');
  assert.match(model, /const pay = canPay\(card, st\);/);
  const view = model.match(/view: \{([^{}]*)\}/);
  assert.ok(view, '要有 view');
  for (const key of ['hidden', 'pay']) assert.match(view[1], new RegExp(`(^|[\\s,])${key}(,|\\s|$)`), `view 要有 ${key}`);
  assert.equal(count(code, 'JSON.stringify(m.view)'), 1);
  const content = fnBody(code, 'function rowContent(view, rec) {');
  assert.doesNotMatch(content, /(?<![.\w-])hidden\b|cardState\(|canPay\(|rowModel\(/, 'rowContent 只准吃参数');
});

test('cards-list.js（修正轮 2）：view 不再放 sub（副行画面只用 subParts 拆段、读屏用 subSr，sub 没人读）；签名照样有 subParts，副行的字变了照样换；没用到的 rowSubText 不 import', () => {
  const code = list();
  const view = fnBody(code, 'function rowModel(card, st) {').match(/view: \{([^{}]*)\}/);
  assert.ok(view, '要有 view');
  assert.doesNotMatch(view[1], /(^|[\s,])sub:/, 'view 不放 sub');
  assert.match(view[1], /(^|[\s,])subParts: rowSubParts\(card, hidden\)/, 'view 有 subParts（签名靠它）');
  assert.match(view[1], /(^|[\s,])subSr: rowSubSrText\(card, hidden\)/, '读屏那段照旧');
  assert.doesNotMatch(code, /view\.sub\b/, '画面不读 view.sub');
  assert.equal(count(code, 'rowSubText'), 0, '没用到就不 import');
});

test('cards-list.js：触控监听挂在清单 ul 与按下的那个元素上（不挂 document 的 touchstart）；捲动听 document 的 scroll（passive）', () => {
  const code = list();
  assert.equal(count(code, "document.addEventListener('touch"), 0);
  assert.match(code, /document\.addEventListener\('scroll', [^;]*\{ passive: true \}\);/);
  assert.match(code, /list\.addEventListener\('touchstart', onStart, \{ passive: true \}\);/);
});

test('原始码：states 的键是卡 id（修正轮 1：cards-page.js 的 usableCards 用 id 存、cards-list.js 用 id 取；不拿卡片物件当键）', () => {
  assert.match(page(), /states\.set\(card\.id, st\)/);
  assert.equal(count(page(), 'states.set('), 1);
  assert.match(list(), /states\.get\(card\.id\)/);
  assert.equal(count(list(), 'states.get('), 1);
});

test('cards-page.js：连按闸 800ms（PAY_GATE）；onPay 一定 await 之后才计时', () => {
  const code = page();
  assert.match(code, /^const PAY_GATE = 800;/m);
  const pay = fnBody(code, 'async function startPay(card) {');
  // Task 17c-1 第 6 题：多传第二个参数 { onUndone }
  const a = pay.indexOf('await onPay(card, { onUndone })');
  const b = pay.indexOf('setTimeout(');
  assert.ok(a >= 0, '要 await onPay(card, { onUndone })');
  assert.ok(b > a, 'setTimeout 要在 await 之后');
  assert.equal(count(pay, 'setTimeout('), 1);
});

test('sw.js：离线清单有 cards-list.js', () => {
  assert.ok(read('sw.js').includes("'./js/ui/cards-list.js'"));
});

// =====================================================================
// CSS（数值照预览 tp_cp.css .d3 .cp-rows／.cp-row*；按压照首页账单列）
// =====================================================================
const allRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2], at: m.index }));
const decls = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
function rule(sel) {
  const marker = `\n${sel} {`;
  const i = css.indexOf(marker);
  assert.ok(i >= 0, `找不到规则 ${sel}`);
  assert.equal(css.indexOf(marker, i + 1), -1, `${sel} 的规则要刚好一条`);
  const a = css.indexOf('{', i);
  return { at: i, d: decls(css.slice(a + 1, css.indexOf('}', a))) };
}
// 「减少动态效果」区块里的最内层规则
function reducedRules() {
  const marker = '@media (prefers-reduced-motion: reduce) {';
  const out = [];
  for (let i = css.indexOf(marker); i >= 0; i = css.indexOf(marker, i + 1)) {
    for (const m of blockAfter(css, marker, i).matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push({ sel: m[1].trim(), d: decls(m[2]), at: i });
  }
  return out;
}
const reducedOf = (sel) => reducedRules().filter((r) => r.sel.split(',').map((s) => s.trim()).includes(sel));

test('CSS 清单：ul 是 grid、grid-template-columns: minmax(0, 1fr)（项目错误记录 12-03）、间距 8、没有项目符号、自成层叠；标题左右 4（页边 20）', () => {
  const ul = rule('.cards-list').d;
  assert.equal(ul.display, 'grid');
  assert.equal(ul['grid-template-columns'], 'minmax(0, 1fr)');
  assert.equal(ul.gap, '8px');
  assert.equal(ul['list-style'], 'none');
  assert.equal(ul.isolation, 'isolate');
  const title = rule('.cards-list-title').d;
  assert.equal(title.font, 'var(--font-footnote)');
  assert.equal(title.color, 'var(--ink-2)');
  assert.equal(title.padding, '8.5px 4px 5.5px');
});

test('CSS 列：米白 20 圆角、--row-shadow；main 最小高 66、内距 10/16/10/12、间距 12、放不下就换行（状态与按钮整块换到下一行靠右）', () => {
  const li = rule('.card-row').d;
  assert.equal(li['border-radius'], '20px');
  assert.equal(li.background, 'var(--drawer)');
  assert.equal(li['box-shadow'], 'var(--row-shadow)');
  assert.equal(li.position, 'relative');
  const main = rule('.card-row-main').d;
  assert.equal(main['min-height'], '66px');
  assert.equal(main.padding, '10px 16px 10px 12px');
  assert.equal(main.gap, '12px');
  assert.equal(main['flex-wrap'], 'wrap');
  assert.equal(main.width, '100%');
  const text = rule('.card-row-text').d;
  assert.equal(text['min-width'], '0');
  const side = rule('.card-row-side').d;
  assert.equal(side['margin-left'], 'auto');
  assert.equal(side['align-self'], 'stretch');
  assert.equal(rule('.card-row-side.has-pay').d['justify-content'], 'flex-end', '有按钮：状态＋占位贴底，按钮才叠得准');
  for (const sel of ['.card-row-name', '.card-row-sub']) {
    const d = rule(sel).d;
    assert.equal(d['white-space'], 'nowrap', sel);
    assert.equal(d['text-overflow'], 'ellipsis', sel);
  }
});

test('CSS 图示：40px 圆形；底色 credit＝--btn-bg（图 --btn-fg）、loan＝--aqua、plain＝--peek-2、debit＝--icon-bg，其他图示色 --ink', () => {
  const ic = rule('.card-row-ic').d;
  assert.equal(ic.width, '40px');
  assert.equal(ic.height, '40px');
  assert.equal(ic['border-radius'], '50%');
  assert.equal(ic.color, 'var(--ink)');
  assert.deepEqual([rule('.card-row-ic.is-credit').d.background, rule('.card-row-ic.is-credit').d.color], ['var(--btn-bg)', 'var(--btn-fg)']);
  assert.equal(rule('.card-row-ic.is-loan').d.background, 'var(--aqua)');
  assert.equal(rule('.card-row-ic.is-plain').d.background, 'var(--peek-2)');
  assert.equal(rule('.card-row-ic.is-debit').d.background, 'var(--icon-bg)');
});

test('CSS 状态：已过期小圆点 --row-over-dot（浅 --over-text、深 --red，用户 2026-12-10）、没有外圈（同大卡，用户 2026-12-10）；还很久、这期还了是次要色、没有圆点；没设到期日用 footnote 次要色', () => {
  const over = rule('.card-row-status.is-over::before').d;
  assert.equal(over.background, 'var(--row-over-dot)', '浅 --over-text、深 --red（token 的值由 cards-over-dot.test.js 锁）');
  assert.equal(over['box-shadow'], undefined, '已过期小圆点没有外圈（用户 2026-12-10）');
  for (const r of allRules.filter((x) => x.sel.split(',').some((s) => s.trim().startsWith('.card-row-status') && s.trim().endsWith('::before')))) {
    assert.ok(!('box-shadow' in decls(r.body)), `${r.sel} 不准给小圆点加外圈`);
  }
  assert.ok(rule('.card-row-status.is-over::before').at > rule('.card-row-status::before').at);
  for (const s of ['far', 'paid']) assert.equal(rule(`.card-row-status.is-${s}`).d.color, 'var(--ink-2)', s);
  const none = rule('.card-row-status.is-none').d;
  assert.equal(none.font, 'var(--font-footnote)');
  assert.equal(none.color, 'var(--ink-2)');
});

test('CSS「我还了」小按钮：看起来 28 高（最少）、点按范围用伪元素放大到 ≥ 44（不改看起来的大小）；叠在 main 上、离列的右边 16、下面 12；占位跟按钮同一组尺寸、看不见', () => {
  const pay = rule('.card-row-pay').d;
  assert.equal(pay.position, 'absolute');
  assert.equal(pay['z-index'], '1');
  const pad = rule('.card-row-main').d.padding.split(/\s+/);
  assert.equal(pay.right, pad[1], '右边对齐 main 的右内距');
  assert.equal(pay.bottom, '12px', '离列的下面 12');
  assert.equal(parseFloat(pad[2]) + parseFloat(rule('.card-row-side.has-pay').d['padding-bottom']), 12, '占位也在下面 12：按钮才叠得准');
  const box = rule('.card-row-pay, .card-row-ghost').d;
  assert.equal(box['min-height'], 'max(28px, 1.6em)');
  assert.equal(box.padding, '0 12px');
  assert.equal(rule('.card-row-ghost').d.visibility, 'hidden');
  const hit = rule('.card-row-pay::after').d;
  assert.equal(hit.content, '""');
  assert.equal(hit.position, 'absolute');
  const [top, side, bottom = top] = hit.inset.split(/\s+/).map(parseFloat);
  assert.ok(28 - top - bottom >= 44, `点按高 ${28 - top - bottom}`);
  assert.ok(side <= 0, '左右不缩');
});

test('CSS 灰色胶囊（Task 17c-2 第 5 项，用户 2026-12-10）：.card-row-pay.is-quiet 只换底色与字色，跟页首眼睛 .cards-ibtn 一样（--fill／--ink）；平常的照旧 --btn-bg／--btn-fg', () => {
  const base = rule('.card-row-pay').d;
  assert.deepEqual([base.background, base.color], ['var(--btn-bg)', 'var(--btn-fg)'], '快到期、今天到期、已过期照旧实心');
  const quiet = rule('.card-row-pay.is-quiet');
  const ibtn = rule('.cards-ibtn').d;
  assert.deepEqual(quiet.d, { background: ibtn.background, color: ibtn.color }, '只准有底色、字色两项，值同 .cards-ibtn');
  assert.deepEqual([ibtn.background, ibtn.color], ['var(--fill)', 'var(--ink)'], '前提：眼睛是 --fill 底、--ink 字');
  assert.ok(quiet.at > rule('.card-row-pay').at, '写在平常那条后面');
  // 形状、大小、按下缩放、连按闸都不另外改：全档（不算注释）提到 is-quiet 的规则只有这一条
  const touching = allRules.filter((r) => /is-quiet/.test(r.sel));
  assert.deepEqual(touching.map((r) => r.sel), ['.card-row-pay.is-quiet']);
});

test('灰色胶囊的字对比 ≥ 4.5（浅色、深色）：--ink 字对「列底 --drawer 上叠 --fill」', () => {
  for (const theme of ['light', 'dark']) {
    const r = contrast(color(theme, '--ink'), stackBg(theme, ['--drawer', '--fill']));
    assert.ok(r >= 4.5, `${theme}：${r.toFixed(2)}`);
  }
});

test('CSS 按压：整列 is-pressed 用单独的 scale 属性缩 0.98（不碰 transform）＋淡遮罩（同首页账单列）；「我还了」只自己 :active 缩 0.96；减少动态效果只留遮罩、按钮不缩', () => {
  const p = rule('.card-row.is-pressed').d;
  assert.equal(p.scale, '0.98');
  assert.equal(p.transform, undefined);
  assert.equal(rule('.card-row.is-pressed::after').d.opacity, rule('.home-row.is-pressed::after').d.opacity, '遮罩深浅同首页');
  const veil = rule('.card-row::after').d;
  assert.equal(veil['pointer-events'], 'none');
  assert.equal(veil.background, rule('.home-row::after').d.background);
  assert.equal(rule('.card-row-pay:active').d.transform, 'scale(0.96)');
  assert.ok(reducedOf('.card-row.is-pressed').some((r) => r.d.scale === 'none'), '减少动态：整列不缩');
  assert.ok(reducedOf('.card-row-pay:active').some((r) => r.d.transform === 'none'), '减少动态：按钮不缩');
  for (const r of allRules.filter((x) => x.sel.split(',').some((s) => /^\.card-row/.test(s.trim())))) {
    assert.ok(!/will-change|backdrop-filter/.test(r.body), `${r.sel} 不能有 will-change、backdrop-filter`);
  }
});

test('CSS 页首眼睛（Task 12 审核 Minor 3）：按下缩 .9、放开 160ms 回来（同首页眼睛）；减少动态效果不缩、不过渡；「＋」不变', () => {
  const homeEye = rule('.home-card > .home-eye').d.transition;
  assert.equal(rule('.cards-ibtn.cards-eye').d.transition, homeEye);
  assert.equal(rule('.cards-ibtn.cards-eye:active').d.transform, rule('.home-card > .home-eye:active').d.transform);
  assert.equal(rule('.cards-ibtn.cards-eye:active').d.transform, 'scale(0.9)');
  const rmActive = reducedOf('.cards-ibtn.cards-eye:active');
  assert.ok(rmActive.some((r) => r.d.transform === 'none'));
  assert.ok(rmActive.every((r) => r.at > rule('.cards-ibtn.cards-eye:active').at), '减少动态的覆盖写在后面才盖得过');
  assert.ok(reducedOf('.cards-ibtn.cards-eye').some((r) => r.d.transition === 'none'));
});

test('CSS 停用中的「我还了」（连按闸 aria-disabled="true"，修正轮 1）按下去不缩：大卡、清单各一条盖掉按下的缩放（优先度较高）；不另外变淡', () => {
  // 清单：平常 :active 缩 0.96（上面那条锁着）；停用时盖回不缩
  assert.equal(rule('.card-row-pay[aria-disabled="true"]:active').d.transform, 'none');
  // 大卡：「我还了」带 .pressable（按下缩 .97、变淡 .7）；停用时两个都盖回来
  assert.match(page(), /class: 'cards-pay pressable'/, '前提：大卡的「我还了」按下吃 .pressable');
  const hero = rule('.cards-hero .cards-pay[aria-disabled="true"]:active').d;
  assert.equal(hero.transform, 'none');
  assert.equal(hero.opacity, '1', '盖掉 .pressable 按下的变淡（不是另外变淡）');
  // 不另外加「停用变淡」：选择器里有停用的「我还了」规则，都不能有 filter，opacity 只准是盖回的 1
  const off = allRules.filter((r) => /(\.card-row-pay|\.cards-pay)\[aria-disabled="true"\]/.test(r.sel));
  assert.ok(off.length >= 2);
  for (const r of off) {
    const d = decls(r.body);
    assert.ok(!('filter' in d), `${r.sel} 不能有 filter`);
    assert.ok(!('opacity' in d) || d.opacity === '1', `${r.sel} 不能变淡`);
  }
});

// 「增加对比度」区块（只认单独的 @media (prefers-contrast: more)）里的最内层规则；at＝区块开头的位置
function contrastRules() {
  const marker = '@media (prefers-contrast: more) {';
  const out = [];
  for (let i = css.indexOf(marker); i >= 0; i = css.indexOf(marker, i + 1)) {
    for (const m of blockAfter(css, marker, i).matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push({ sels: m[1].split(',').map((s) => s.trim()), d: decls(m[2]), at: i });
  }
  return out;
}

test('CSS 增加对比度（照 hc-edges.test.js 的检查方式）：.card-row 的浮起阴影（含上缘亮边）换成一圈 --ink-2 实线，同首页账单卡；用 box-shadow 外圈、不加 border；排在基础规则之后', () => {
  const base = rule('.card-row');
  assert.equal(base.d['box-shadow'], 'var(--row-shadow)', '基础规则用 --row-shadow（才需要这条覆盖）');
  const hits = contrastRules().filter((r) => r.sels.includes('.card-row') && 'box-shadow' in r.d);
  assert.equal(hits.length, 1, `.card-row 的增加对比度 box-shadow 规则要刚好一条（现在 ${hits.length} 条）`);
  const homeRow = contrastRules().filter((r) => r.sels.includes('.home-row') && 'box-shadow' in r.d);
  assert.equal(homeRow.length, 1);
  assert.equal(hits[0].d['box-shadow'], homeRow[0].d['box-shadow'], '跟首页账单卡同一个值');
  assert.equal(hits[0].d['box-shadow'], '0 0 0 1px var(--ink-2)');
  assert.ok(hits[0].at > base.at, '要排在基础规则 .card-row 之后才盖得过');
  assert.ok(!contrastRules().some((r) => r.sels.includes('.card-row') && Object.keys(r.d).some((k) => /^border/.test(k))), '不加 border（版面会位移 1px）');
});
