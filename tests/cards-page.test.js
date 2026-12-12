// 卡包页的壳（第 4 件 A1 Task 12；设计 §6.4、§8、附录 A「分页与页面」）：
// js/ui/cards-page.js 的 initialTab（深链 ?tab=cards）、mountCards（页首眼睛与「＋」、空白提示、大卡与清单的空容器、导航岛小红点）；
// app.js 的接线（TABS 5 格、onBadge 一定带读屏字、切进卡包叫 enter、enterApp 焦点抓目前分页的标题）读原始码锁；CSS 读 css/app.css 原文。
// DOM 用最小的假 DOM（照 tabbar-badge.test.js：只假 cards-page.js、dom.js、icons.js 用得到的）。
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css } from './helpers/css-tokens.js';
import { initialTab, mountCards, urgentCount } from '../js/ui/cards-page.js';
import * as cardsPage from '../js/ui/cards-page.js';   // openCardArgs 用命名空间取：还没有时测试照样载入、在断言红（修正第 1 轮）
import { onHiddenChange, setHiddenAll } from '../js/ui/hidden-sync.js';
import { HIDE_KEY } from '../js/ui/home.js';
import { ICON_DATA } from '../js/ui/icons.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// 去掉 /* */ 与整行、行尾的 // 注释（网址里的 // 前面是冒号，不算）
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
// 取 a 到 b 之间（b 从 a 之后找）；锚点找不到直接红，不会空过
function between(src, a, b) {
  const i = src.indexOf(a);
  assert.ok(i >= 0, `找不到起点：${a}`);
  const j = src.indexOf(b, i + a.length);
  assert.ok(j > i, `找不到终点：${b}`);
  return src.slice(i, j);
}

// ---------------- 假 DOM ----------------
class FakeNode {}
function fakeDom() {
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
    let cls = '';
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [], parent: null, listeners: [], tabIndex: 0,
      setAttribute(k, v) { el.attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null; },
      hasAttribute(k) { return Object.prototype.hasOwnProperty.call(el.attrs, k); },
      removeAttribute(k) { delete el.attrs[k]; },
      append(...cs) { for (const c of cs) adopt(el, c, el.children.length); },
      appendChild(c) { el.append(c); return c; },
      // Task 13：大卡挂亮光（attachSpotlight）要用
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
      addEventListener(type, fn) { el.listeners.push({ type, fn }); },
      fire(type) { for (const l of el.listeners.filter((x) => x.type === type)) l.fn({ type, target: el, preventDefault() {} }); },
      querySelectorAll(sel) {
        assert.match(sel, /^\.[\w-]+$/, `假 DOM 只认单一 class 选择器：${sel}`);
        const want = sel.slice(1);
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (!(c instanceof FakeNode)) continue;
            if (c.className.split(/\s+/).includes(want)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] ?? null; },
      // Task 14：enter() 的清单错开进场量位置
      getBoundingClientRect: () => ({ left: 16, top: 300, right: 374, bottom: 366, width: 358, height: 66 }),
      focus() {},
    });
    Object.defineProperty(el, 'className', { get: () => cls, set: (v) => { cls = String(v); } });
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
    fire(type) { for (const l of docListeners.filter((x) => x.type === type)) l.fn({ type }); },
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
  return { screen: s, title: t, content: c };
}

function fakeStore(list) {
  const subs = new Set();
  return {
    list,
    cards() { return this.list.map((c) => ({ ...c })); },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    notify() { for (const fn of [...subs]) fn(); },
  };
}

// 会记下写入的假 storage；throwing＝写入就丢错（Safari 停用网站资料），读一律 null
function memStorage(init = {}) {
  const map = new Map(Object.entries(init));
  const writes = [];
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { writes.push(['set', k, String(v)]); map.set(k, String(v)); },
    removeItem: (k) => { writes.push(['remove', k]); map.delete(k); },
    writes,
  };
}
const throwingStorage = () => ({
  getItem: () => null,
  setItem: () => { throw new Error('QuotaExceededError'); },
  removeItem: () => { throw new Error('QuotaExceededError'); },
});

// 卡片（跟今天几号无关也成立）：每月 1 号到期、从没还过 → 这个月那期已到期没还（today／over）＝快到期
const OVERDUE = Object.freeze({ id: 'c-over', name: 'Maybank', type: '信用卡', due_kind: 'monthly', due_month: null, due_day: 1, start_on: '2020-01-01', paid_through: null });
const OVERDUE_Y = Object.freeze({ id: 'c-over-y', name: '保险', type: '保险', due_kind: 'yearly', due_month: 1, due_day: 1, start_on: '2020-01-01', paid_through: null });
// 已经还到很久以后 → 这期还了（不急）；没设到期日 → none（不急）
const PAID = Object.freeze({ id: 'c-paid', name: 'Public Bank 车贷', type: '车贷', due_kind: 'monthly', due_month: null, due_day: 15, start_on: '2020-01-01', paid_through: '2999-12' });
const NODUE = Object.freeze({ id: 'c-none', name: '学费', type: '学费', due_kind: 'none', due_month: null, due_day: null, start_on: '2020-01-01', paid_through: null });

/**
 * 换上假 DOM、挂好卡包页跑 fn；结束还原全域。
 * 注意：hidden-sync 的订阅是模组层级、mountCards 一辈子只挂一次（没有取消），前面测试的页面也会收到后面的 setHiddenAll——
 * 每条测试只检查自己这一页，不数全部订阅者。
 */
function withPage({ cards = [], storage = memStorage(), onOpenCard = () => {}, onPay = () => {} } = {}, fn) {
  const keys = ['document', 'Node', 'window'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  globalThis.document = dom.document;
  globalThis.Node = FakeNode;
  globalThis.window = { innerHeight: 844 };   // Task 14：enter() 的清单错开进场量视窗高
  try {
    const { screen, title, content } = cardsScreen(dom.mk);
    const store = fakeStore([...cards]);
    const badges = [];
    const page = mountCards(screen, store, { storage, onBadge: (n) => badges.push(n), onOpenCard, onPay });
    const q = (sel) => {
      const el = screen.querySelector(sel);
      assert.ok(el, `找不到 ${sel}`);
      return el;
    };
    return fn({ dom, screen, title, content, store, badges, page, q, storage });
  } finally {
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}
const pathsOf = (btn) => {
  const svg = btn.children.find((c) => c instanceof FakeNode);
  assert.ok(svg, '按钮里要有图示');
  return svg.children.filter((c) => c instanceof FakeNode).map((p) => p.getAttribute('d'));
};

// ---------------- initialTab（深链） ----------------
test('initialTab：?tab=cards → cards；没带、别的值、只有 tab 这个名字 → home（不改网址，只看 search）', () => {
  assert.equal(initialTab('?tab=cards'), 'cards');
  assert.equal(initialTab('?sw=1&tab=cards'), 'cards');
  assert.equal(initialTab(''), 'home');
  assert.equal(initialTab('?tab=x'), 'home');
  assert.equal(initialTab('?tab='), 'home');
  assert.equal(initialTab('?tab'), 'home');
  assert.equal(initialTab('?cards'), 'home');
  assert.equal(initialTab('?tab=cardsx'), 'home');
});

// ---------------- 快到期张数 ----------------
test('urgentCount：已过、今天、3 天内还没还的才算；4 天后、这期还了、没设到期日不算（today 照传进来的，马来西亚日期）', () => {
  const m = (id, day, paid = '2026-11') => ({ id, name: id, type: '信用卡', due_kind: 'monthly', due_month: null, due_day: day, start_on: '2026-01-01', paid_through: paid });
  const today = '2026-12-06';
  assert.equal(urgentCount([], today), 0);
  assert.equal(urgentCount([m('over', 1)], today), 1);       // 12-01 没还
  assert.equal(urgentCount([m('today', 6)], today), 1);      // 今天到期
  assert.equal(urgentCount([m('soon', 9)], today), 1);       // 3 天后
  assert.equal(urgentCount([m('far', 10)], today), 0);       // 4 天后
  assert.equal(urgentCount([m('paid', 20, '2026-12')], today), 0);
  assert.equal(urgentCount([NODUE], today), 0);
  assert.equal(urgentCount([m('over', 1), m('soon', 9), m('far', 10), NODUE], today), 2);
});

// ---------------- 小红点 ----------------
test('mountCards：挂上就算一次快到期张数、呼叫 onBadge 一次（一张过期卡＋不急的 → 1）', () => {
  withPage({ cards: [OVERDUE, PAID, NODUE] }, ({ badges }) => {
    assert.deepEqual(badges, [1]);
  });
  withPage({ cards: [] }, ({ badges }) => {
    assert.deepEqual(badges, [0], '没有卡也要回报 0（拿掉红点）');
  });
});

test('mountCards：store 通知后重算（张数变多、变少、变 0 都回报）', () => {
  withPage({ cards: [OVERDUE] }, ({ store, badges }) => {
    store.list = [OVERDUE, OVERDUE_Y, PAID];
    store.notify();
    assert.deepEqual(badges, [1, 2]);
    store.list = [PAID];
    store.notify();
    assert.deepEqual(badges, [1, 2, 0]);
  });
});

test('mountCards：回前景（visibilitychange、visible）与 enter()、rerender() 都重算；切到背景不算', () => {
  withPage({ cards: [PAID] }, ({ dom, store, badges, page }) => {
    assert.equal(typeof page.enter, 'function');
    assert.equal(typeof page.rerender, 'function');
    store.list = [OVERDUE];   // 资料变了但没通知（例如跨过到期日）
    dom.document.visibilityState = 'hidden';
    dom.document.hidden = true;
    dom.document.fire('visibilitychange');
    assert.deepEqual(badges, [0], '切到背景不重算');
    dom.document.visibilityState = 'visible';
    dom.document.hidden = false;
    dom.document.fire('visibilitychange');
    assert.deepEqual(badges, [0, 1]);
    store.list = [OVERDUE, OVERDUE_Y];
    page.enter();
    assert.deepEqual(badges, [0, 1, 2]);
    store.list = [];
    page.rerender();
    assert.deepEqual(badges, [0, 1, 2, 0]);
  });
});

test('mountCards：「今天」每次重算都重新取（马来西亚日期）——App 开着跨过日子，回前景时张数跟着变', () => {
  // 每月 10 号到期、11 月那期还了：马来西亚 12-05 还有 5 天（不急）→ 12-07 还有 3 天（快到期）
  const card = { id: 'c-10', name: 'CIMB', type: '信用卡', due_kind: 'monthly', due_month: null, due_day: 10, start_on: '2026-01-01', paid_through: '2026-11' };
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 4, 17, 0) });   // 马来西亚 12-05 01:00（纽约还是 12-04）
  try {
    withPage({ cards: [card] }, ({ dom, badges }) => {
      assert.deepEqual(badges, [0]);
      mock.timers.tick(2 * 86400000);   // 马来西亚 12-07 01:00
      dom.document.fire('visibilitychange');
      assert.deepEqual(badges, [0, 1]);
    });
  } finally {
    mock.timers.reset();
  }
});

// ---------------- 页首 ----------------
test('页首：原本的 h1.large-title 包进 div.cards-head（同一个元素、在 .screen-content 前面），右边眼睛、「＋」两个按钮', () => {
  withPage({}, ({ screen, title, content, q }) => {
    const head = q('.cards-head');
    assert.equal(screen.children[0], head, 'cards-head 是分页第一个子元素');
    assert.equal(screen.children[1], content, '.screen-content 照旧在后面');
    assert.equal(head.children[0], title, '大标题是原本那个 h1（enterApp 要抓得到它）');
    assert.equal(title.textContent, '卡包');
    const actions = q('.cards-actions');
    assert.equal(actions.parent, head);
    const [eye, add] = actions.children;
    assert.equal(actions.children.length, 2);
    assert.equal(eye, q('.cards-eye'));
    assert.equal(add, q('.cards-add'));
    for (const b of [eye, add]) {
      assert.equal(b.tagName, 'BUTTON');
      assert.equal(b.getAttribute('type'), 'button');
      assert.ok(b.className.split(' ').includes('cards-ibtn'), '两个按钮共用 44×44 的圆形按钮样式');
    }
  });
});

test('「＋」：读屏「新增」、加号图示；按了呼叫 onOpenCard(null)（新增一张）', () => {
  const calls = [];
  withPage({ onOpenCard: (...a) => calls.push(a) }, ({ q }) => {
    const add = q('.cards-add');
    assert.equal(add.getAttribute('aria-label'), '新增');
    assert.deepEqual(pathsOf(add), [...ICON_DATA.plus]);
    add.fire('click');
    assert.deepEqual(calls, [[null]]);
  });
});

// Task 17c-2 修正第 1 轮（审核 Minor 6）：包装 onOpenCard 原本用 card === null 判断，传 undefined 会走到 unpayHooks(undefined)。
// 改成「是卡（物件、有 id）才多给改回用的两个回呼，其他一律只传原值」；判断抽成纯函数 openCardArgs，包装只经过它
test('openCardArgs（Task 17c-2 修正第 1 轮，审核 Minor 6）：是卡（物件、有 id）→ [卡, 两个回呼]；null、undefined、没有 id 的物件、字串 → 只传原值一个参数、不丢错、不叫 hooks', () => {
  assert.equal(typeof cardsPage.openCardArgs, 'function', 'cards-page.js 要 export openCardArgs');
  const { openCardArgs } = cardsPage;
  const calls = [];
  const hooks = (c) => { calls.push(c); return { onUnpaid() {}, onUndone() {} }; };
  for (const v of [null, undefined, {}, { name: 'Maybank' }, 'c-1', 0]) {
    const args = openCardArgs(v, hooks);
    assert.equal(args.length, 1, `${JSON.stringify(v) ?? 'undefined'}：只传一个参数`);
    assert.equal(args[0], v);
  }
  assert.deepEqual(calls, [], '不是卡不叫 hooks');
  const card = { id: 'c-1', name: 'Maybank' };
  const args = openCardArgs(card, hooks);
  assert.equal(args.length, 2, '是卡：两个参数');
  assert.equal(args[0], card);
  assert.deepEqual(Object.keys(args[1]).sort(), ['onUndone', 'onUnpaid']);
  assert.deepEqual(calls, [card], 'hooks 只叫一次、传那张卡');
});

test('读原始码：mountCards 里的 onOpenCard 只经过 openCardArgs（不再自己比对 card === null）', () => {
  const src = noComments(read('js/ui/cards-page.js'));
  const body = between(src, 'function onOpenCard(card) {', '\n  }');
  assert.match(body, /^function onOpenCard\(card\) \{\s*openCardOuter\(\.\.\.openCardArgs\(card, unpayHooks\)\);\s*$/);
});

// ---------------- 眼睛 ----------------
test('眼睛：一开始照 storage（没存＝隐藏金额／eye；存了 1＝显示金额／eye-off）', () => {
  withPage({}, ({ q }) => {
    assert.equal(q('.cards-eye').getAttribute('aria-label'), '隐藏金额');
    assert.deepEqual(pathsOf(q('.cards-eye')), [...ICON_DATA.eye]);
  });
  withPage({ storage: memStorage({ [HIDE_KEY]: '1' }) }, ({ q }) => {
    assert.equal(q('.cards-eye').getAttribute('aria-label'), '显示金额');
    assert.deepEqual(pathsOf(q('.cards-eye')), [...ICON_DATA['eye-off']]);
  });
});

test('眼睛：卡包页按眼睛 → setHiddenAll（storage 只写一次、首页也收到），卡包自己靠通知换成「显示金额」', () => {
  const st = memStorage();
  const seen = [];
  const off = onHiddenChange((v) => seen.push(v));   // 假装首页
  try {
    withPage({ storage: st }, ({ q }) => {
      q('.cards-eye').fire('click');
      assert.deepEqual(seen, [true]);
      assert.deepEqual(st.writes, [['set', HIDE_KEY, '1']]);
      assert.equal(q('.cards-eye').getAttribute('aria-label'), '显示金额');
      assert.deepEqual(pathsOf(q('.cards-eye')), [...ICON_DATA['eye-off']]);
      q('.cards-eye').fire('click');
      assert.deepEqual(seen, [true, false]);
      assert.equal(q('.cards-eye').getAttribute('aria-label'), '隐藏金额');
    });
  } finally {
    off();
  }
});

test('眼睛：首页先按眼睛 → 卡包页收到通知就遮住；storage 写入会丢错（Safari 停用网站资料）也一样，再按卡包眼睛是打开', () => {
  const st = throwingStorage();
  const seen = [];
  const off = onHiddenChange((v) => seen.push(v));
  try {
    withPage({ storage: st }, ({ q }) => {
      assert.equal(q('.cards-eye').getAttribute('aria-label'), '隐藏金额');
      setHiddenAll(st, true);   // 首页按眼睛
      assert.equal(q('.cards-eye').getAttribute('aria-label'), '显示金额');
      // 卡包页的状态跟着通知走（不是重读 storage——storage 存不了，重读会以为还没隐藏）
      q('.cards-eye').fire('click');
      assert.deepEqual(seen, [true, false], '卡包眼睛按下去是「打开」');
      assert.equal(q('.cards-eye').getAttribute('aria-label'), '隐藏金额');
    });
  } finally {
    off();
  }
});

test('眼睛：onHiddenChange 在 mountCards 里只订一次（不在 render／enter 里，重画、切进来不会越订越多）', () => {
  const src = noComments(read('js/ui/cards-page.js'));
  assert.equal((src.match(/onHiddenChange\(/g) || []).length, 1);
  assert.equal((src.match(/store\.subscribe\(/g) || []).length, 1);
  assert.equal((src.match(/addEventListener\('visibilitychange'/g) || []).length, 1);
  const render = between(src, 'function render() {', '\n  }\n');
  const enter = between(src, 'function enter() {', '\n  }\n');
  for (const body of [render, enter]) {
    assert.doesNotMatch(body, /onHiddenChange\(|store\.subscribe\(|addEventListener\(/);
  }
});

// ---------------- 空白提示与容器 ----------------
test('没有卡：空白提示两行原句（附录 A），大卡与清单的容器藏起来；有卡就反过来；卡全删了又出现', () => {
  withPage({ cards: [] }, ({ q, store }) => {
    const empty = q('.cards-empty');
    const lines = empty.children.filter((c) => c instanceof FakeNode);
    assert.deepEqual(lines.map((p) => [p.tagName, p.textContent]), [
      ['P', '这里还空空的'],
      ['P', '把信用卡、贷款、保险放进来，快到期一眼就看到'],
    ]);
    // 第二行在逗号处分两组、各自不拆开（无头截图 390 宽：整句平衡换行会断在「放／进来」中间）；字照附录 A 不变
    const groups = lines[1].children.filter((c) => c instanceof FakeNode);
    assert.deepEqual(groups.map((s) => [s.tagName, s.className, s.textContent]), [
      ['SPAN', 'nowrap', '把信用卡、贷款、保险放进来，'],
      ['SPAN', 'nowrap', '快到期一眼就看到'],
    ]);
    assert.equal(empty.hidden, false);
    assert.equal(q('.cards-hero-slot').hidden, true);
    assert.equal(q('.cards-list-slot').hidden, true);

    store.list = [PAID];
    store.notify();
    assert.equal(empty.hidden, true);
    assert.equal(q('.cards-hero-slot').hidden, false);
    assert.equal(q('.cards-list-slot').hidden, false);

    store.list = [];
    store.notify();
    assert.equal(empty.hidden, false);
    assert.equal(q('.cards-hero-slot').hidden, true);
  });
  withPage({ cards: [NODUE] }, ({ q, content }) => {
    assert.equal(q('.cards-empty').hidden, true);
    // 三个都放在 .screen-content 里：空白提示、大卡容器、清单容器
    assert.deepEqual(content.children.map((c) => c.className.split(' ')[0]), ['cards-empty', 'cards-hero-slot', 'cards-list-slot']);
  });
});

test('cards-page.js：「今天」只用 todayMY(new Date())，不用本地时间（全局限制）', () => {
  const src = noComments(read('js/ui/cards-page.js'));
  assert.match(src, /todayMY\(new Date\(\)\)/);
  assert.doesNotMatch(src, /todayLocal|getDate\(|getMonth\(|getFullYear\(/);
});

// ---------------- app.js 接线（读原始码：app.js 一载入就跑 boot()，没办法 import） ----------------
const app = noComments(read('js/app.js'));

test('app.js：TABS 5 格（首页、统计、卡包、设置、个人），第三格是卡包（插在统计与设置之间）', () => {
  const tabs = between(app, 'const TABS = [', '];');
  assert.deepEqual([...tabs.matchAll(/\{ id: '(\w+)'/g)].map((m) => m[1]), ['home', 'stats', 'cards', 'settings', 'me']);
  assert.ok(tabs.includes("{ id: 'cards', label: '卡包', icon: 'tab-cards', title: '卡包' }"));
});

test('app.js：import 卡包模组；一开始的分页用 initialTab(location.search)', () => {
  assert.match(app, /import \{ mountCards, initialTab \} from '\.\/ui\/cards-page\.js';/);
  assert.match(app, /import \{ badgeLabel \} from '\.\/ui\/cards-view\.js';/);
  const shell = between(app, 'function mountShell(', '\n}\n');
  assert.match(shell, /let active = initialTab\(location\.search\);/);
  assert.doesNotMatch(shell, /let active = TABS\[0\]\.id;/);
});

test('app.js：mountCards 挂一次、在 mountTabBar 之后（onBadge 一挂上就会用到 tabbar）、在 sync.start() 之前；onBadge 一定带读屏字', () => {
  const shell = between(app, 'function mountShell(', '\n}\n');
  assert.equal((app.match(/mountCards\(/g) || []).length, 1, '整个 app.js 只呼叫一次');
  const iTab = shell.indexOf('const tabbar = mountTabBar(');
  const iCards = shell.indexOf('mountCards(');
  const iSync = shell.indexOf('sync.start()');
  assert.ok(iTab >= 0 && iCards > iTab, 'mountCards 要在 const tabbar = mountTabBar( 之后（不然 onBadge 碰到还没宣告的 tabbar）');
  assert.ok(iSync > iCards, '画面都挂好了才开始同步');
  assert.match(shell, /mountCards\(screens\.get\('cards'\), store, \{/);
  assert.match(shell, /onBadge: \(n\) => tabbar\.setBadge\('cards', n, badgeLabel\(n\)\)/);
});

test('app.js：切进卡包叫 cards.enter()；一开始就在卡包（深链）也叫一次', () => {
  const onSelect = between(app, 'onSelect(id) {', 'onDepthChange((d) =>');
  assert.match(onSelect, /if \(id === 'cards'\) cards\.enter\(\);/);
  const shell = between(app, 'function mountShell(', '\n}\n');
  const afterMount = shell.slice(shell.indexOf('mountCards('));
  assert.match(afterMount, /if \(active === 'cards'\) cards\.enter\(\);/);
});

test('app.js：enterApp 的焦点移到目前分页的标题（深链进来时首页藏着，审核 S15）', () => {
  const fn = between(app, 'function enterApp(', '\n}\n');
  assert.match(fn, /root\.querySelector\('\.screen:not\(\[hidden\]\) \.large-title'\)/);
  assert.doesNotMatch(fn, /root\.querySelector\('\.large-title'\)/);
});

test('sw.js：离线清单有 cards-page.js', () => {
  assert.ok(read('sw.js').includes("'./js/ui/cards-page.js'"));
});

// ---------------- CSS ----------------
// 取「selector {」那条规则的内容（找不到直接红）
function ruleBody(sel) {
  const i = css.indexOf(`\n${sel} {`);
  assert.ok(i >= 0, `找不到规则 ${sel}`);
  assert.equal(css.indexOf(`\n${sel} {`, i + 1), -1, `${sel} 的规则要刚好一条`);
  const a = css.indexOf('{', i);
  return css.slice(a + 1, css.indexOf('}', a));
}

test('CSS：卡包分页自成层叠上下文（大卡后叠两张要用，照首页）', () => {
  assert.match(ruleBody('.screen[data-screen="cards"]'), /^\s*isolation: isolate;\s*$/);
});

test('CSS：页首标题撑开、按钮靠右；眼睛、「＋」是 44×44 圆形按钮', () => {
  assert.match(ruleBody('.cards-head'), /display: flex;/);
  assert.match(ruleBody('.cards-head .large-title'), /^\s*flex: 1 1 auto;\s*min-width: 0;\s*$/);
  const btn = ruleBody('.cards-ibtn');
  assert.match(btn, /width: (44px|var\(--hit\));/);
  assert.match(btn, /height: (44px|var\(--hit\));/);
  assert.match(btn, /border-radius: 50%;/);
});

// Task 17c-2 第 3 题：大字级＋窄画面时「卡包」不被挤到字中间断（原本 flex: 1 的基础宽是 0，标题被按钮挤窄）
test('CSS 页首放不下同一排（Task 17c-2 第 3 题）：按钮整组换到下一行（.cards-head flex-wrap: wrap），换行后照旧靠右（margin-inline-start: auto）；按钮列本身不拆、不缩', () => {
  assert.match(ruleBody('.cards-head'), /^\s*display: flex;\s*flex-wrap: wrap;\s*align-items: flex-end;\s*justify-content: space-between;\s*gap: 12px;\s*$/);
  const actions = ruleBody('.cards-actions');
  assert.match(actions, /(^|;)\s*flex: none;/);
  assert.match(actions, /(^|;)\s*margin-inline-start: auto;/);
  assert.doesNotMatch(actions, /flex-wrap|margin-left|margin-inline:/, '按钮列不换行；靠右只用 margin-inline-start');
});

test('CSS：空白提示第二行的两组各自不拆开（整组换行；单组比画面宽时才在组内换行）', () => {
  assert.match(ruleBody('.cards-empty-sub .nowrap'), /display: inline-block;[\s\S]*white-space: normal;/);
});

test('CSS：卡包段没有 backdrop-filter、will-change', () => {
  const raw = read('css/app.css');
  const a = raw.indexOf('卡包 Cards');
  assert.ok(a >= 0, '找不到卡包段的标题');
  const b = raw.indexOf('/* =====', a);
  assert.ok(b > a, '卡包段要有结尾（下一段的标题）');
  const seg = raw.slice(a, b).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(seg, /\.cards-ibtn/, '切出来的段落里要有卡包的规则');
  assert.doesNotMatch(seg, /backdrop-filter|will-change/);
});
