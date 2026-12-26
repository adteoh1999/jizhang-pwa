// 卡包页的「Pocket」分段：几个人一起记的预算袋，叠成一叠（v5.3）：最前面那张摊开，其他各露一条。卡片那边的程式（cards-page.js）完全不知道有这个分段。
// 没点「Pocket」、账里也没有放进 Pocket 的人：一个请求都不送。日志只记错误种类，不记名字、金额。
import { h } from './dom.js';
import { icon } from './icons.js';
import { optionSegmented } from './components.js';
import { actionSheet } from './dialogs.js';
import { announce } from './announce.js';
import { onHiddenChange } from './hidden-sync.js';
import { EASE_OUT, EASE_STAGGER, animate, cancelAnims, fade, reducedMotion } from './motion.js';
import { depth } from './nav.js';
import { playStagger, measureVisible } from './stagger.js';
import { openEntrySheet } from './entry-sheet.js';
import { cardView, line, makeCard, money, txLook } from './pocket-card.js';
import { openPocketDetail } from './pocket-detail.js';
import { endFlight } from './pocket-flight.js';
import { addEntry, avatar, failText, openPocketCreate, openPocketJoin, REASON, staleLine } from './pocket-sheets.js';
import { myPocketTxs, periodTxs, pocketDays } from '../pocket.js';
import { currentKey, rowsAsk, rulesOf } from '../pocket-period.js';
import { todayMY } from '../card-periods.js';

const AGAIN_MS = 30_000; // 回到 App、换新手机自己去拿、更新最前面那张的账：两次至少隔这么久
const ROWS = 30; // 跟里面一样多：点进去马上看得到
const RECENT = 2;
const PULL = 'cubic-bezier(0.3, 0.8, 0.25, 1.03)';
const CREATE = '建一个';
const JOIN = '我有邀请码';

/**
 * 挂在卡包页里（mountCards 之后）。api＝createPockets 的 { load, rows, act }；sync＝同步引擎（status、subscribe、syncNow）；
 * retry()＝传不上去的清掉记号、再同步一轮；cards＝mountCards 回的（问眼睛）；onStartSync()＝开始同步；onAddCategory＝记一笔里的「＋ 新增」；onOpen(id)＝点其中一个（预设开明细页）。
 * 回 { enter }：每次切进卡包叫一次，回到「卡片」（小红点说的是卡片）。
 */
export function mountPocketPage(screenEl, store, { api, sync, retry, cards, onStartSync, onAddCategory, onOpen, now = () => new Date() }) {
  const content = screenEl.querySelector('.screen-content');
  const cardAdd = screenEl.querySelector('.cards-add');
  let hidden = cards.amountsHidden(); // 之后靠 onHiddenChange 的通知
  let fail = null;     // 上次拿清单没成功的 reason
  let lastTry = -Infinity;
  let shownView = null;
  let refocus = false; // 焦点在的那颗按钮被换掉了 → 下一个画面的第一颗接手
  let got = false;     // 这次开 App 拿到过清单了
  const asked = new Set(); // 问过了、清单里还是没有的 id（退出了、被删了）：不再为它去拿
  const deck = new Map(); // 编号 → 那张卡
  const rowsFail = new Map(); // 编号 → 别人的账没拿到的 reason
  const goneIds = new Set(); // 拿账时说不在了、已经为它重拿过清单的
  let shown = [];      // 画面上的 Pocket，最后一个＝最前面那张
  let drawn = '';      // 「最近」上次画了什么
  let pulling = false;
  const front = () => shown[shown.length - 1];

  const seg = optionSegmented({
    options: [{ id: 'cards', label: '卡片' }, { id: 'pocket', label: 'Pocket' }], value: 'cards', label: '卡包显示', onChange: select,
  });
  seg.element.classList.add('pk-seg');
  const add = h('button', { type: 'button', class: 'cards-ibtn cards-add pk-add pressable', 'aria-label': '建一个或加入 Pocket', hidden: true, on: { click: () => { pickAdd(); } } }, icon('plus', 20));
  const stale = staleLine(() => { refresh(true); }, () => seg.element.querySelector('[aria-checked="true"]').focus({ preventScroll: true }));
  const box = h('div', { class: 'pk-box' });
  const list = h('ul', { class: 'pk-stack home-card-wrap', role: 'list' });
  const addBtn = h('button', { type: 'button', class: 'home-add pressable', on: { click: () => addEntry(store, front(), keyOf(front()), { onAddCategory, now }) } }, icon('plus', 20), '记一笔');
  const rows = h('ul', { class: 'pkl-list', role: 'list' });
  const none = h('p', { class: 'pk-none' });
  const swap = h('div', null, rows, none);
  const recent = h('section', { class: 'pk-recent' },
    h('div', { class: 'pk-h' }, h('h3', null, '最近'), h('button', { type: 'button', class: 'pk-all', on: { click: () => open(front().id) } }, '看全部', icon('chevron-right', 16))), swap);
  const root = h('div', { class: 'pk-root', hidden: true }, stale.el, box);
  screenEl.insertBefore(seg.element, content);
  screenEl.append(root);
  screenEl.querySelector('.cards-actions').append(add);

  const watching = () => seg.value() === 'pocket' && !screenEl.hidden;

  // ---------- 拿清单 ----------
  /** loud：自己按的，读屏说一声结果（第一次拿也说）。 */
  async function refresh(loud = false) {
    loud = loud || store.pocketsAt() === null;
    lastTry = now().getTime();
    if (store.pocketsAt() === null && fail !== 'unclaimed') fail = null; // 还没有东西可看：先写「正在读取…」；没开始同步的先不换，才不会每轮闪一下
    render('data');
    const r = await api.load();
    fail = r.ok ? null : r.reason;
    if (r.ok) { got = true; rowsFail.clear(); for (const id of missing()) asked.add(id); }
    render('data');
    if (r.ok) pullRows();
    if (loud && watching()) announce(r.ok ? (store.pockets().length ? `有 ${store.pockets().length} 个 Pocket` : '还没有 Pocket') : failText(fail));
    return r;
  }
  const rested = () => now().getTime() - lastTry >= AGAIN_MS;
  /** 我的账放在哪些 Pocket，而清单里没有、也还没问过。 */
  function missing() {
    const known = new Set(store.pockets().map((p) => p.id));
    return new Set(store.transactions().map((t) => t.pocket_id).filter((id) => id && !known.has(id) && !asked.has(id)));
  }

  // ---------- 拿别人的账（「最近」、点进去马上看得到） ----------
  /** 最前面那张先，再来是没拿过现在这一期的；一个一个拿，一轮每个最多一次。离开这一页、锁屏、上面开了东西就停。只在拿到清单、换到前面、从里面回来时叫（重画绝不叫）。 */
  async function pullRows() {
    if (pulling) return;
    pulling = true;
    let gone = false;
    const tried = new Set();
    const due = (p) => {
      if (tried.has(p.id) || p.members.length === 1) return false; // 只有我、没人退出过：没有别人的账
      const saved = rowsOf(p);
      return !saved || (p.id === front().id && now().getTime() - saved.at >= AGAIN_MS);
    };
    try {
      while (watching() && !document.hidden && depth() === 0) {
        const p = [...shown].reverse().find(due);
        if (!p) break;
        tried.add(p.id);
        const key = keyOf(p);
        const r = await api.rows(p.id, ROWS, rowsAsk({ rules: rulesOf(p), key, cur: key, later: true }));
        if (r.ok) rowsFail.delete(p.id); else rowsFail.set(p.id, r.reason);
        if (r.reason === 'gone' && !goneIds.has(p.id)) { goneIds.add(p.id); gone = true; }
        render('data');
        if (!r.ok && r.reason !== 'gone' && r.reason !== 'error') break; // 没网络、要重新登录：其他的也拿不到
      }
    } catch (e) {
      console.error(`[pocket] 拿账失败：${e?.name || 'Error'}`);
    }
    pulling = false;
    if (gone) refresh();
  }

  // ---------- 画面 ----------
  const block = (title, sub, ...buttons) => h('div', { class: 'cards-empty pk-empty' },
    h('span', { class: 'home-empty-icon', 'aria-hidden': 'true' }, icon('people', 28)),
    h('p', { class: 'cards-empty-title' }, title), sub && h('p', { class: 'cards-empty-sub' }, sub), buttons);
  const main = (label, onClick, ico) => h('button', { type: 'button', class: 'info-action pk-cta pressable', on: { click: onClick } }, ico, label);
  const deps = { store, api, refresh, onReady: (id) => open(id), now };
  const VIEWS = {
    loading: () => h('p', { class: 'pk-loading' }, '正在读取…'),
    unclaimed: () => block(REASON.unclaimed, null, main('开始同步', () => onStartSync())),
    empty: () => block('还没有 Pocket', '跟朋友一起记，看得到还剩多少', main(CREATE, () => openPocketCreate(deps), icon('plus', 20)),
      h('button', { type: 'button', class: 'pk-code', on: { click: () => openPocketJoin(deps) } }, JOIN)),
    fail: () => block(failText(fail), null, main('再试一次', () => { refresh(true); })),
    list: () => h('div', null, list, addBtn, recent),
  };

  function paint(reason) {
    const at = store.pocketsAt();
    const pockets = store.pockets();
    const name = fail === 'unclaimed' ? fail : at === null ? (fail ? 'fail' : 'loading') : pockets.length ? 'list' : 'empty';
    if (name === 'list') paintStack(reason); else shown = [];
    stale.set(at === null ? null : fail, at, now());
    const fresh = name !== shownView;
    if (fresh) {
      refocus = refocus || box.contains(document.activeElement);
      box.replaceChildren(VIEWS[name]());
      shownView = name;
    }
    if (refocus) {
      const next = box.querySelector('button');
      if (next) { next.focus({ preventScroll: true }); refocus = false; }
    }
    if (name === 'list' && (fresh || reason === 'enter')) playStagger(measureVisible([...list.children, addBtn, recent], window.innerHeight));
  }

  function paintStack(reason) {
    const txs = store.transactions();
    const today = todayMY(now());
    const views = [];
    for (const p of store.pocketStack()) {
      try {
        views.push([p, cardView(p, txs, { hidden, today })]);
      } catch (e) { // 一个的资料坏掉，其他照样看得到
        console.error(`[pocket] 画不出一列：${e?.name || 'Error'}`);
      }
    }
    shown = views.map(([p]) => p);
    const draw = ([p, view], i) => deck.get(p.id).paint(view, { front: i === views.length - 1, anim: reason === 'eye' ? 'still' : reason === 'enter' ? 'grow' : undefined });
    const moved = place(views.map(([p, view], i) => {
      if (!deck.has(p.id)) {
        deck.set(p.id, makeCard({ onTap: () => tap(p.id) }));
        draw([p, view], i);
      }
      const { el } = deck.get(p.id);
      el.style.setProperty('--i', i);
      return el;
    }));
    if (moved) void list.offsetWidth; // 搬过的那张先认得旧样子，再换：一条的字才会慢慢换成摊开的（css 的 transition）
    views.forEach(draw);
    list.style.setProperty('--n', Math.max(0, views.length - 1));
    addBtn.hidden = !front();
    recent.hidden = !front();
    if (front()) paintRecent(front(), txs);
  }

  /** 照 els 排好，有搬过就回 true。从后面排起、只搬位置不对的：换到前面时只动到那一张，其他换样子的淡入淡出才不会断。 */
  function place(els) {
    let moved = false;
    const had = list.contains(document.activeElement) ? document.activeElement : null;
    for (const el of [...list.children]) if (!els.includes(el)) el.remove();
    for (let i = els.length - 1; i >= 0; i -= 1) {
      if (list.children[list.children.length - els.length + i] === els[i]) continue;
      list.insertBefore(els[i], els[i + 1] ?? null);
      moved = true;
    }
    if (had && document.activeElement !== had) had.focus({ preventScroll: true }); // 搬过的会掉焦点
    return moved;
  }

  const keyOf = (p) => currentKey(rulesOf(p), todayMY(now()));
  /** 手机里存着的、别人在现在这一期的账；没拿过、存的是上一期的 → null。 */
  function rowsOf(p) {
    const saved = store.pocketRows(p.id);
    return saved?.key === keyOf(p) ? saved : null;
  }

  /** 最近：最前面那张的最后两笔，算法跟里面的明细同一套。一样就不动（焦点、读屏才不会跳）。 */
  function paintRecent(p, txs) {
    const saved = rowsOf(p);
    const [mine, theirs] = [myPocketTxs(txs, p.id), saved ? saved.rows : []].map((x) => periodTxs(x, rulesOf(p), keyOf(p), true));
    const me = p.members.find((m) => m.me);
    const items = pocketDays(mine, theirs, me.no, RECENT).flatMap((d) => d.items);
    const why = rowsFail.get(p.id) ?? fail;
    const note = saved || p.members.length === 1 ? (items.length ? '' : '还没有人记账') : why ? failText(why) : items.length ? '' : '正在读取…';
    const looks = items.map((t) => (t.mine ? store.categoryById(t.category_id) : null));
    const sig = JSON.stringify([p.id, items, looks, note, hidden, p.members]);
    if (sig === drawn) return;
    drawn = sig;
    const at = rows.contains(document.activeElement) ? document.activeElement.closest('[data-key]').getAttribute('data-key') : null;
    rows.replaceChildren(...items.map((t) => {
      const m = p.members.find((x) => x.no === t.no);
      return line({
        key: t.key, lead: avatar(m, me, 'is-lg'), title: m.me ? '我' : m.name, sub: t.note || txLook(store, t).title, amount: money(t.amount_minor, hidden),
        onClick: t.mine && (() => openEntrySheet(store, { transaction: t, onAddCategory, amountsHidden: () => hidden })),
      });
    }));
    none.hidden = !note;
    none.textContent = note;
    if (at) [...rows.children].find((el) => el.getAttribute('data-key') === at)?.querySelector('button')?.focus({ preventScroll: true });
  }

  function render(reason) {
    if (!watching()) return;
    try {
      paint(reason);
    } catch (e) {
      console.error(`[pocket] 画清单失败：${e?.name || 'Error'}`);
    }
  }

  // ---------- 操作 ----------
  /** 给 pocket-flight.js：卡从哪里滑上去、滑回哪里（要是最前面那张、而且在画面里）；飞的时候整叠和「记一笔」先藏着。 */
  const from = {
    card(id) {
      if (!watching() || front()?.id !== id) return null;
      const { el } = deck.get(id);
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight ? el : null;
    },
    add: () => addBtn,
    deck() {
      const copy = list.cloneNode(true);
      for (const el of copy.querySelectorAll('.is-front, button')) el.remove();
      const r = list.getBoundingClientRect();
      Object.assign(copy.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      return copy;
    },
    away(on) {
      for (const el of [...list.children, addBtn]) cancelAnims(el); // 进场、换位置还在播的：停在定位，放回来时才接得上
      for (const el of [list, addBtn]) el.classList.toggle('is-away', on);
    },
  };

  function open(id) {
    store.touchPocket(id); // 看全部、刚建好、刚加入也走这里：返回时它在最前面
    render('data');
    if (onOpen) { onOpen(id); return; }
    openPocketDetail(store, id, { api, refresh, sync, retry, hidden, onAddCategory, from, onClosed: () => { render('data'); pullRows(); }, now });
  }
  const tap = (id) => (id === front().id ? open(id) : toFront(id));

  /** 换到前面：那张从原本的位置抽出来放到最下面，其他的同时补上去（时间、曲线照设计档 sizes.json）。飞到一半再点，从当下的位置接。 */
  function toFront(id) {
    endFlight();
    const was = [...list.children].map((el) => [el, el.getBoundingClientRect()]);
    store.touchPocket(id);
    render('data');
    const top = deck.get(id).el;
    const calm = reducedMotion();
    for (const [el] of was) cancelAnims(el, { id: 'flip' });
    if (typeof top.scrollIntoView === 'function') top.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' }); // 很多个的时候，最前面那张在画面外
    if (calm) {
      for (const el of [top, swap]) fade(el, 'in', { id: 'flip' });
    } else {
      for (const [el, a] of was) {
        const b = el.getBoundingClientRect();
        const from = `translateY(${a.top - b.top}px) scale(${a.width / b.width})`;
        if (el === top) animate(el, [{ opacity: 0, transform: from, easing: PULL }, { opacity: 1, offset: 0.26 }, { opacity: 1, transform: 'none' }], { duration: 500, easing: 'linear', id: 'flip' });
        else animate(el, [{ transform: from }, { transform: 'none' }], { duration: 520, easing: EASE_OUT, id: 'flip' });
      }
      animate(swap, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 340, easing: EASE_STAGGER, id: 'flip' });
    }
    announce(`${front().name}放到最前面了`);
    pullRows();
  }

  function select(v) {
    endFlight();
    const on = v === 'pocket';
    content.hidden = on;
    cardAdd.hidden = on;
    root.hidden = !on;
    add.hidden = !on;
    if (!on) return;
    render('enter');
    refresh();
  }

  async function pickAdd() {
    if (fail === 'unclaimed') { onStartSync(); return; }
    const pick = await actionSheet({ actions: [{ label: CREATE }, { label: JOIN }, { label: '取消', style: 'cancel' }] });
    if (pick === CREATE) openPocketCreate(deps);
    if (pick === JOIN) openPocketJoin(deps);
  }

  function enter() {
    if (seg.value() !== 'pocket') return;
    seg.set('cards');
    select('cards');
    window.scrollTo(0, 0);
  }

  // ---------- 什么时候更新（整个页面寿命只订一次） ----------
  store.subscribe(() => render('data'));
  onHiddenChange((next) => { hidden = next; render('eye'); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && watching() && rested()) refresh(); });
  window.addEventListener('online', () => { if (watching() && (fail || rowsFail.size)) refresh(); });
  sync.subscribe(({ state }) => {
    // 刚开始同步 → 第一轮还在跑、没成功也要换（还没开始的人这里只查本机，不送请求）
    if (fail === 'unclaimed') { if (state !== 'unclaimed') refresh(); return; }
    // 换新手机：账同步下来了、清单还没有 → 拿一次，别处才写得出 Pocket 的名字
    // 有 Pocket 的人每次开 App 也拿一次：被移出、被删的，首页才不会还写着它。没有 Pocket 的人不送
    if (state === 'idle' && rested() && (missing().size || (!got && store.pockets().length))) refresh();
  });

  return { enter };
}
