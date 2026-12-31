// 卡包页的壳（第 4 件 A1 Task 12；设计 §6.4、§8、附录 A「分页与页面」）：
// js/ui/cards-page.js 的 initialTab（深链 ?tab=cards）、mountCards（页首眼睛与「＋」、空白提示、导航岛小红点）；
// app.js 的接线（TABS 5 格、onBadge 一定带读屏字、切进卡包叫 enter、enterApp 焦点抓目前分页的标题）读原始码锁；CSS 读 css/app.css 原文。
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css } from './helpers/css-tokens.js';
import { FakeNode, fakeDom, fire } from './helpers/fake-dom.js';
import { initialTab, mountCards, urgentCount } from '../js/ui/cards-page.js';
import * as cardsPage from '../js/ui/cards-page.js';   // openCardArgs 用命名空间取：还没有时测试照样载入、在断言红（修正第 1 轮）
import { onHiddenChange, setHiddenAll } from '../js/ui/hidden-sync.js';
import { HIDE_KEY } from '../js/ui/home.js';
import { ICON_DATA } from '../js/ui/icons.js';
import { cardState, sortCards } from '../js/card-periods.js';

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
    cardById(id) { return this.list.find((c) => c.id === id); },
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
  const keys = ['document', 'Node', 'window', 'setTimeout'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  globalThis.document = dom.doc;
  globalThis.Node = FakeNode;
  globalThis.window = { innerHeight: 844 };
  globalThis.setTimeout = () => 0;   // 这里的测试都是同步的：画面收掉以后不能还有计时器在跑（钱包打开、盖章在 wallet.test.js 测）
  const logs = [];
  const keepError = console.error;
  console.error = (...a) => { logs.push(a.join(' ')); };
  try {
    const { screen, title, content } = cardsScreen(dom.mk);
    dom.doc.body.append(screen);
    const store = fakeStore([...cards]);
    const badges = [];
    const page = mountCards(screen, store, { storage, onBadge: (n) => badges.push(n), onOpenCard, onPay });
    const q = (sel) => {
      const el = screen.querySelector(sel);
      assert.ok(el, `找不到 ${sel}`);
      return el;
    };
    fn({ dom, screen, title, content, store, badges, page, q, storage });
    assert.deepEqual(logs, [], '不准走到「画不出来」的退路（那样画的是空的一叠，后面的断言等于没测）');
  } finally {
    console.error = keepError;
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

// ---------------- takeRemind（按到期提醒进来，只算一次） ----------------
test('takeRemind：?tab=cards 第一次看到才算，马上在网址记一笔；同一个网址再载入（不管系统说是不是重新载入）都不算，一样开在卡包', () => {
  const open = (url) => {
    const u = new URL(url, 'https://a.test');
    const win = { location: { pathname: u.pathname, search: u.search, hash: u.hash }, history: { state: { keep: 1 }, calls: [], replaceState(...a) { this.calls.push(a); } } };
    return { took: cardsPage.takeRemind(win), calls: win.history.calls };
  };
  for (const [url, left] of [['/?tab=cards', '/?tab=cards&seen=1'], ['/app.html?sw=1&tab=cards#tx=1', '/app.html?sw=1&tab=cards&seen=1#tx=1']]) {
    assert.deepEqual(open(url), { took: true, calls: [[{ keep: 1 }, '', left]] }, url);
    assert.deepEqual(open(left), { took: false, calls: [] }, `${left}（再载入）`);
    assert.equal(initialTab(new URL(left, 'https://a.test').search), 'cards');
  }
  for (const url of ['/', '/?tab=x', '/?sw=1#tx=1']) assert.deepEqual(open(url), { took: false, calls: [] }, url);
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
test('remindCard（按到期提醒进来抽哪一张）：昨天、今天、3 天内到期又还没还的里面，排最前面的那张；都没有才是过期更久的；再没有就 null', () => {
  const T = '2026-12-18';
  const c = (id, day, paid = '2026-11') => ({ id, name: id, type: '信用卡', due_kind: day ? 'monthly' : 'none', due_month: null, due_day: day, start_on: '2026-01-01', paid_through: paid });
  const pick = (...cards) => {
    const got = cardsPage.remindCard(sortCards(cards, T), (x) => cardState(x, T));
    return got && got.id;
  };
  const [over5, over2, over1, today, in1, in3, in4] = [[13], [16], [17], [18], [19], [21], [22]].map(([d]) => c(`到期 ${d} 号`, d));
  assert.equal(pick(over5, today), today.id, '过期 5 天的排在最前面，也不抽它');
  assert.equal(pick(over5, over2, in3), in3.id);
  assert.equal(pick(over5, over1, today, in1), over1.id, '昨天到期的算在里面，而且排在今天前面');
  assert.equal(pick(in3, in1, today), today.id);
  assert.equal(pick(in3, over2, in4), in3.id, '过期 2 天就算「更久」');
  assert.equal(pick(over2, over5, in4), over5.id, '只剩过期更久的：排最前面的那张');
  assert.equal(pick(over5, c('今天那张还了', 18, '2026-12')), over5.id, '还了的不算');
  assert.equal(pick(in4, c('还了', 18, '2026-12'), c('没设到期日', null)), null);
  assert.equal(pick(), null);
});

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
    dom.doc.visibilityState = 'hidden';
    dom.doc.hidden = true;
    dom.doc.fire('visibilitychange');
    assert.deepEqual(badges, [0], '切到背景不重算');
    dom.doc.visibilityState = 'visible';
    dom.doc.hidden = false;
    dom.doc.fire('visibilitychange');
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
      dom.doc.fire('visibilitychange');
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
    fire(add, 'click');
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
      fire(q('.cards-eye'), 'click');
      assert.deepEqual(seen, [true]);
      assert.deepEqual(st.writes, [['set', HIDE_KEY, '1']]);
      assert.equal(q('.cards-eye').getAttribute('aria-label'), '显示金额');
      assert.deepEqual(pathsOf(q('.cards-eye')), [...ICON_DATA['eye-off']]);
      fire(q('.cards-eye'), 'click');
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
      fire(q('.cards-eye'), 'click');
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
  const render = between(src, 'function render({', '\n  }\n');
  const enter = between(src, 'function enter() {', '\n  }\n');
  for (const body of [render, enter]) {
    assert.doesNotMatch(body, /onHiddenChange\(|store\.subscribe\(|addEventListener\(/);
  }
});

// ---------------- 空白提示与容器 ----------------
test('没有卡：空白提示两行原句（附录 A），钱包是空的；有卡就反过来；卡全删了又出现', () => {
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
    assert.ok(!q('.wallet').hidden && q('.wallet').classList.contains('is-empty'), '空的钱包也在（按它就是新增）');

    store.list = [PAID];
    store.notify();
    assert.equal(empty.hidden, true);
    assert.ok(!q('.wallet').hidden && !q('.wallet').classList.contains('is-empty'));

    store.list = [];
    store.notify();
    assert.equal(empty.hidden, false);
    assert.ok(!q('.wallet').hidden && q('.wallet').classList.contains('is-empty'), '空的钱包也在（按它就是新增）');
  });
  withPage({ cards: [NODUE] }, ({ q, content }) => {
    assert.equal(q('.cards-empty').hidden, true);
    // 两个都放在 .screen-content 里：钱包、下面的空白提示
    assert.deepEqual(content.children.map((c) => c.className.split(' ')[0]), ['wallet', 'cards-empty']);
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
  assert.match(app, /import \{ mountCards, initialTab, takeRemind \} from '\.\/ui\/cards-page\.js';/);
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

test('app.js：切进卡包叫 cards.enter()；一开始就在卡包（深链）等开场退完才叫（不然看不到钱包打开），减少动态效果不用等', () => {
  const onSelect = between(app, 'onSelect(id) {', 'onDepthChange((d) =>');
  assert.match(onSelect, /if \(id === 'cards'\) cards\.enter\(\);/);
  const shell = between(app, 'function mountShell(', '\n}\n');
  const afterMount = shell.slice(shell.indexOf('mountCards('));
  assert.match(afterMount, /const openCards = \(\) => \(active !== 'cards' \? null : byRemind \? cards\.remind\(\) : cards\.enter\(\)\);\s*drawn = gone && !reducedMotion\(\) \? gone\.then\(openCards\) : openCards\(\);/);
  assert.equal(shell.split('cards.remind(').length, 2, '自己抽卡只有一开始这一处：切走再回来不会再抽');
});

test('app.js：按到期提醒进来＝takeRemind（先叫，才一定记得到）、而且不是重新载入（index.html 重新载入时加 no-splash）', () => {
  const shell = between(app, 'function mountShell(', '\n}\n');
  assert.match(shell, /const byRemind = takeRemind\(window\) && !document\.documentElement\.classList\.contains\('no-splash'\);/);
  assert.ok(shell.indexOf('const byRemind') < shell.indexOf('onSelect(id)'), '要在分页会变以前就看好');
  assert.equal(app.split('takeRemind(').length, 2, '只叫一次：第二次叫的一定拿到 false');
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

test('CSS：卡包分页自成层叠上下文（照首页）', () => {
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
