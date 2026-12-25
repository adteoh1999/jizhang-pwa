// 卡包页的「Pocket」分段：几个人一起记的预算袋，清单（第 4a 段）。卡片那边的程式（cards-page.js）完全不知道有这个分段。
// 没点「Pocket」、账里也没有放进 Pocket 的人：一个请求都不送。日志只记错误种类，不记名字、金额。
import { h } from './dom.js';
import { icon } from './icons.js';
import { optionSegmented } from './components.js';
import { actionSheet } from './dialogs.js';
import { announce } from './announce.js';
import { onHiddenChange } from './hidden-sync.js';
import { DUR, animate, reducedMotion } from './motion.js';
import { ringAnimMode, ringFrames } from './ring.js';
import { playStagger, measureVisible } from './stagger.js';
import { HIDDEN_AMOUNT } from './toast.js';
import { openPocketDetail } from './pocket-detail.js';
import { avatar, failText, openPocketCreate, openPocketJoin, REASON, staleLine } from './pocket-sheets.js';
import { formatRM } from '../money.js';
import { myPocketTxs, pocketMembers, pocketPeople, pocketTotals, ringEnds, toneOf } from '../pocket.js';
import { currentKey, periodLine, periodShort, periodState, rulesOf } from '../pocket-period.js';
import { todayMY } from '../card-periods.js';

const AGAIN_MS = 30_000; // 回到 App、换新手机自己去拿：两次至少隔这么久
const CREATE = '建一个';
const JOIN = '我有邀请码';

/** 一张：节点只建一次，之后只换字、换颜色（焦点、横条的动画才接得上）。 */
function makeRow(onOpen) {
  let id = null;
  let last = null; // 上次横条画到哪里（{ fill }）
  const name = h('span', { class: 'pk-gname' });
  const stack = h('span', { class: 'pk-stack' });
  const left = h('span', { class: 'pk-gleft' });
  const when = h('span', { class: 'pk-gwhen' }); // 哪一期；不重新算的是空的
  const parts = h('span', { class: 'pk-gbar-in' });
  const bar = h('span', { class: 'pk-gbar' }, parts);
  const btn = h('button', { type: 'button', class: 'pk-gmain', on: { click: () => onOpen(id) } },
    h('span', { class: 'pk-gtop' }, name, stack), h('span', { class: 'pk-gline' }, left, when), bar);
  const el = h('li', null, btn);

  function paint(p, txs, hidden, reason, today) {
    id = p.id;
    const rules = rulesOf(p);
    const key = currentKey(rules, today);
    const state = periodState(rules, key, today);
    const period = key === 'all' ? [] : [periodShort(rules, key, today), state.text].filter(Boolean);
    const mine = myPocketTxs(txs, p.id);
    const t = pocketTotals(p, mine, key);
    const over = !hidden && t.over; // 关着眼睛就不说有没有超出
    const rm = (n) => (hidden ? HIDDEN_AMOUNT : formatRM(n));
    const people = pocketMembers(p);
    const word = over ? '超出' : state.over ? '剩下' : '还有';
    const amount = rm(Math.abs(t.left));
    el.className = `pk-gcard pk-tone tone-${toneOf(p)}`;
    name.textContent = p.name;
    const shown = people.length > 4 ? people.slice(0, 3) : people;
    const me = p.members.find((m) => m.me);
    stack.replaceChildren(...shown.map((m) => avatar(m, me, 'is-md')));
    if (people.length > 4) stack.append(h('span', { class: 'pk-av is-more is-md' }, `+${people.length - 3}`));
    left.replaceChildren(word, ' ', h('b', null, amount));
    left.classList.toggle('is-over', over);
    when.textContent = periodLine(rules, key, today);
    const money = hidden ? '金额已隐藏' : `${word} ${amount}，额度 ${rm(t.limit)}，已花 ${rm(t.spent)}`;
    btn.setAttribute('aria-label', `${[p.name, ...period, money].join('，')}，一起记的有：${people.map((m) => (m.me ? '我' : m.name)).join('、')}`);
    // 横条：每个人一段，用那个人的颜色；超支整条红；关着眼睛是空的
    const shares = hidden ? [] : pocketPeople(p, mine, key);
    const ends = ringEnds(shares.map((m) => m.spent), t.limit);
    parts.replaceChildren(...shares.map((m, i) => ({ ...m, part: (ends[i] ?? 0) - (ends[i - 1] ?? 0) })).filter((m) => m.part > 0).map((m) => {
      const seg = h('span', { class: `pk-c is-${m.color}${m.left ? ' is-left' : ''}` });
      seg.style.width = `${m.part * 100}%`;
      return seg;
    }));
    bar.classList.toggle('is-over', over);
    // 动画跟里面的圆环同一套：切进来从左揭开，资料变了从原本的地方接着长（只有 8 高，动 clip-path 也不卡）
    const now = { fill: over ? 1 : ends[ends.length - 1] ?? 0 };
    const anim = reason === 'eye' ? 'none' : ringAnimMode({ first: !last, reason, moved: false, hidden, prev: last, next: now });
    if (anim !== 'none' && !reducedMotion()) {
      const frames = ringFrames(anim === 'fromOld' ? last.fill : 0, now.fill);
      animate(parts, frames.map((x) => ({ clipPath: `inset(0 ${(1 - x) * 100}% 0 0)` })), { duration: DUR.ring, easing: 'linear', id: 'ring' });
    }
    last = now;
  }
  return { el, paint };
}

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
  const rows = new Map();

  const seg = optionSegmented({
    options: [{ id: 'cards', label: '卡片' }, { id: 'pocket', label: 'Pocket' }], value: 'cards', label: '卡包显示', onChange: select,
  });
  seg.element.classList.add('pk-seg');
  const add = h('button', { type: 'button', class: 'cards-ibtn cards-add pk-add pressable', 'aria-label': '建一个或加入 Pocket', hidden: true, on: { click: () => { pickAdd(); } } }, icon('plus', 20));
  const stale = staleLine(() => { refresh(true); }, () => seg.element.querySelector('[aria-checked="true"]').focus({ preventScroll: true }));
  const box = h('div', { class: 'pk-box' });
  const list = h('ul', { class: 'pk-glist' });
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
    if (r.ok) { got = true; for (const id of missing()) asked.add(id); }
    render('data');
    if (loud && watching()) announce(r.ok ? (store.pockets().length ? `有 ${store.pockets().length} 个 Pocket` : '还没有 Pocket') : failText(fail));
    return r;
  }
  const rested = () => now().getTime() - lastTry >= AGAIN_MS;
  /** 我的账放在哪些 Pocket，而清单里没有、也还没问过。 */
  function missing() {
    const known = new Set(store.pockets().map((p) => p.id));
    return new Set(store.transactions().map((t) => t.pocket_id).filter((id) => id && !known.has(id) && !asked.has(id)));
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
    list: () => list,
  };

  function paint(reason) {
    const at = store.pocketsAt();
    const pockets = store.pockets();
    const name = fail === 'unclaimed' ? fail : at === null ? (fail ? 'fail' : 'loading') : pockets.length ? 'list' : 'empty';
    if (name === 'list') paintList(pockets, reason);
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
    if (name === 'list' && (fresh || reason === 'enter')) playStagger(measureVisible([...list.children], window.innerHeight));
  }

  function paintList(pockets, reason) {
    const txs = store.transactions();
    const today = todayMY(now());
    const els = [];
    for (const p of pockets) {
      if (!rows.has(p.id)) rows.set(p.id, makeRow(open));
      try {
        rows.get(p.id).paint(p, txs, hidden, reason, today);
        els.push(rows.get(p.id).el);
      } catch (e) { // 一个的资料坏掉，其他照样看得到
        console.error(`[pocket] 画不出一列：${e?.name || 'Error'}`);
      }
    }
    // 一样就不动：重放节点会丢焦点
    if (els.length !== list.children.length || els.some((el, i) => el !== list.children[i])) list.replaceChildren(...els);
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
  const open = onOpen || openDetail;
  function openDetail(id) {
    openPocketDetail(store, id, { api, refresh, sync, retry, hidden, onAddCategory, onClosed: () => render('data'), now });
  }

  function select(v) {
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
  window.addEventListener('online', () => { if (watching() && fail) refresh(); });
  sync.subscribe(({ state }) => {
    // 刚开始同步 → 第一轮还在跑、没成功也要换（还没开始的人这里只查本机，不送请求）
    if (fail === 'unclaimed') { if (state !== 'unclaimed') refresh(); return; }
    // 换新手机：账同步下来了、清单还没有 → 拿一次，别处才写得出 Pocket 的名字
    // 有 Pocket 的人每次开 App 也拿一次：被移出、被删的，首页才不会还写着它。没有 Pocket 的人不送
    if (state === 'idle' && rested() && (missing().size || (!got && store.pockets().length))) refresh();
  });

  return { enter };
}
