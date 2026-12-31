// 卡包页的「卡片」：页首（大标题＋右边眼睛、「＋」）、钱包（v5.9，画在 wallet.js）、空白提示、导航岛小红点的张数。
// 「我还了」的连按闸、存好了才盖章（字先不跳）、「过期才按的那张先写这期还了」在这里。
// app.js 在 mountShell 时就挂（跟首页同时，不等第一次切进卡包），整个页面寿命只挂一次：
// 眼睛一开始读 storage，之后只靠 onHiddenChange 的通知（storage 存不了时，首页与卡包照样由同一串通知带着走）。
// 「今天」一律 todayMY(new Date())（马来西亚日期），每次重算都重新取。
import { h } from './dom.js';
import { icon } from './icons.js';
import { readHidden, eyeButtonState } from './home.js';
import { onHiddenChange, setHiddenAll } from './hidden-sync.js';
import { announce } from './announce.js';
import { reducedMotion } from './motion.js';
import { depth, isIdle, whenIdle } from './nav.js';
import { mountWallet, SHINE } from './wallet.js';
import { nameWith, payLabel, stackView, twinIds } from './cards-view.js';
import { cardState, sortCards, todayMY } from '../card-periods.js';
import { ruleOf, sameRule } from '../cards.js';

// 连按闸：一次「我还了」做完（写入完成、或面板关闭）以后，画面不再换位置了，再过这么久才按得下一颗（ms）
const PAY_GATE = 800;

/** 深链（bot 按钮的网址）：?tab=cards → 一开始就在卡包；没带或别的值 → 首页。只读，不改网址。 */
export function initialTab(search) {
  return new URLSearchParams(search).get('tab') === 'cards' ? 'cards' : 'home';
}

/** 这次是按到期提醒进来的吗（?tab=cards）。只算一次：马上在网址记 seen，之后 App 重新载入、手机清掉背景再打开都看得到，不靠系统说是哪一种；
 *  再按一则提醒是没有 seen 的新网址，又算。 */
export function takeRemind({ location, history }) {
  const search = new URLSearchParams(location.search);
  if (initialTab(location.search) !== 'cards' || search.has('seen')) return false;
  search.set('seen', '1');
  history.replaceState(history.state, '', `${location.pathname}?${search}${location.hash}`);
  return true;
}

/** 快到期（已过、今天、3 天内还没还）的张数＝导航岛小红点；today 是马来西亚日期 'YYYY-MM-DD'。 */
export function urgentCount(cards, today) {
  return cards.filter((c) => cardState(c, today).urgent).length;
}

/** 按到期提醒进来抽哪一张（sorted＝钱包里的先后，越急越前面；stateOf(卡)＝cardState）：昨天、今天、3 天内到期又还没还的里面最前面那张；
 *  没有才是过期更久的；再没有 → null。 */
export function remindCard(sorted, stateOf) {
  const due = sorted.filter((c) => stateOf(c).urgent);
  return due.find((c) => stateOf(c).status !== 'over' || stateOf(c).days <= 1) ?? due[0] ?? null;
}

/** 打开卡片面板要传的参数（Task 17c-2 修正第 1 轮，审核 Minor 6）：是卡（物件、有 id）→ [卡, hooks(卡)]（编辑面板「改回还没还」的两个回呼）；
 *  「＋」新增的 null、undefined 和其他不是卡的值 → 只传原值，不叫 hooks。 */
export function openCardArgs(card, hooks) {
  return card !== null && typeof card === 'object' && card.id != null ? [card, hooks(card)] : [card];
}

// console 只记错误种类（TypeError 等），不记讯息：讯息里可能有名称、卡号、金额
const errName = (err) => (err && typeof err.name === 'string' && err.name !== '' ? err.name : '未知');

// 这张卡在 logged 集合里的代号（读 id 本身丢错也不往外丢）
function cardKey(card) {
  try { return String(card.id); } catch { return '?'; }
}

/**
 * 算得出到期状态、写得出字的卡：资料坏掉的一张（缺日期、金额怪、没有名字）跳过，console 只记错误种类，
 * 同一张在这个页面只印一次（logged）。小红点、钱包都只用这里回的 usable；states＝卡 id → cardState。
 */
function usableCards(cards, today, logged) {
  const usable = [];
  const states = new Map();
  for (const card of cards) {
    try {
      // 排序、「我还了」的读屏字都靠名称
      if (typeof card.name !== 'string' || card.name === '') throw new TypeError('name');
      const st = cardState(card, today);
      stackView(card, st);
      usable.push(card);
      states.set(card.id, st);
    } catch (err) {
      const key = cardKey(card);
      if (logged.has(key)) continue;
      logged.add(key);
      console.error(`[cards] 有一张卡的资料算不出来，先跳过：${errName(err)}`);
    }
  }
  return { usable, states };
}

// 「过期才按」记下的那一期，资料真的已还到那一期了没有（同一种规则的期代号可以直接比字串；格式不同＝规则改了，不算）
function reachedPeriod(card, period) {
  const paid = card ? card.paid_through : null;
  return typeof paid === 'string' && paid.length === period.length && paid >= period;
}

/** 拿到 localStorage；取用本身就可能 throw（Safari 停用网站资料时）。同 home.js。 */
function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/**
 * 挂卡包页。screenEl＝app.js 建的 section[data-screen="cards"]（里面有 h1.large-title 与 div.screen-content）。
 * onBadge(n)：快到期张数（挂上就回报一次；之后 store 通知、回前景、enter()、rerender() 都重算回报）。
 * onOpenCard(card, { onUnpaid, onUndone })：「＋」→ onOpenCard(null)＝新增一张；点抽出来的那张 → onOpenCard(那张, …)：
 *   第二个参数交给编辑面板的「改回还没还」（app.js 转给 unpayFlow）——onUnpaid()＝改回存好了、onUndone()＝那次改回的「撤销」成功（见 unpayHooks）。
 * onPay(card, { onUndone })：「我还了」（payFlow）；要回一个 Promise，写入完成或面板关闭才结束（连按闸从那时算）。
 * onUndone()：交给 payFlow，提示条「撤销」成功时呼叫（印章淡掉、按钮马上回来）。
 * 回传 { enter, remind, rerender, amountsHidden }：remind()＝按到期提醒进来的那一次，代替 enter()；amountsHidden() 是卡包画面当下的眼睛（提示条遮不遮照它）。
 */
export function mountCards(screenEl, store, {
  storage = defaultStorage(), onBadge = () => {}, onOpenCard: openCardOuter = () => {}, onPay = () => {},
} = {}) {
  let hidden = readHidden(storage);

  // ---------- 页首：原本的大标题包进 .cards-head，右边眼睛与「＋」 ----------
  const title = screenEl.querySelector('.large-title');
  const content = screenEl.querySelector('.screen-content');
  // 眼睛：标签说「按了会怎样」（同首页 eyeButtonState），不另加 aria-pressed；按下走 setHiddenAll，自己也靠下面的订阅重画
  const eyeBtn = h('button', {
    type: 'button', class: 'cards-ibtn cards-eye pressable',
    on: { click: () => setHiddenAll(storage, !hidden) },
  });
  const addBtn = h('button', {
    type: 'button', class: 'cards-ibtn cards-add pressable', 'aria-label': '新增',
    on: { click: () => addCard() },
  }, icon('plus', 20));
  const head = h('div', { class: 'cards-head' });
  screenEl.insertBefore(head, title);
  head.append(title, h('div', { class: 'cards-actions' }, eyeBtn, addBtn));

  // ---------- 内容：钱包、空白提示 ----------
  // 第二行在逗号处分两组、各自不拆开（整句平衡换行会断在「放／进来」中间）。
  // 两块都先藏着：第一次 render 读到资料才由内容决定打开
  const emptyEl = h('div', { class: 'cards-empty', hidden: true },
    h('p', { class: 'cards-empty-title' }, '这里还空空的'),
    h('p', { class: 'cards-empty-sub' },
      h('span', { class: 'nowrap' }, '把信用卡、贷款、保险放进来，'),
      h('span', { class: 'nowrap' }, '快到期一眼就看到')));
  const wallet = mountWallet({ onTap: tapCard, onPay: (card) => { startPay(card); }, onAdd: () => addCard() });
  content.append(wallet.el, emptyEl);
  const hasFocus = () => wallet.el.contains(document.activeElement);

  /** 面板关了、原本那颗按钮已经不在，焦点还不回去 → 移到抽着的（没有就最前面的）那张，不掉到页面外。 */
  function rescueFocus() {
    if (!screenEl.contains(document.activeElement)) wallet.focus();
  }

  // ---------- 点卡、新加一张 ----------
  function tapCard(card, isOut) {
    if (!isOut) {
      wallet.pick(card.id);
      announce(nameWith(card.name, '抽出来了'));
      return;
    }
    const hadFocus = hasFocus();
    onOpenCard(store.cardById(card.id) ?? card); // 「我还了」存好、还没盖章时，画面上的是还没还的样子
    whenIdle(() => { if (hadFocus) rescueFocus(); }); // 在面板里删掉了，原本那颗按钮不在了
  }

  let known = [];              // 上一次画的时候有哪些卡（id）
  let reminded = null;         // 画面上的卡里，按到期提醒进来要抽的那张
  let adding = null;           // 「＋」的面板开着：开以前就有的 id。新的那张先不画，等面板关好了再从下面上来
  function addCard() {
    wallet.finish();
    adding = new Set(known);
    try {
      onOpenCard(null);
    } finally { // 面板打不开也要放行，不然之后的新卡都看不到
      whenIdle(() => {
        const was = adding;
        adding = null;
        render({ added: was });
      });
    }
  }

  // ---------- 「我还了」 ----------
  // 过期才按「我还了」、而且真的标了的卡（用户 2026-12-06 选 a）：状态已经是下一期的了，这次进卡包期间先照样写「这期还了」、不给按钮，
  // 免得以为没按到又按一次、把下一期也标掉。只改画面、资料层规则不变；enter()（切进卡包）清空——离开再进来才照新的状态；
  // 按了提示条的「撤销」而且成功 → 按钮马上回来（用户 2026-12-10）；
  // 编辑面板「改回还没还」存好 → 也马上拿掉，撤销那次改回 → 放回（见 unpayHooks）；
  // 这张卡的到期规则改了（这台的编辑面板、或别台同步进来）→ 下一次重画前拿掉（见 dropRuleChanged）。
  // 卡 id → { period：按的那一期（拿掉、放回都看资料还到不到这一期）, rule：那时的到期规则（ruleOf） }
  const overPaid = new Map();
  let visit = 0;               // 第几次进卡包（enter 加一）：动作跨过 enter 才结束的，不算进新的这次
  let busy = false;            // 连按闸：true＝「我还了」停用
  // 正在还的那张：盖下去以前，画面上照按之前的写（资料已经是新的了，字先跳就不像盖章）
  let held = null;             // { id, was：按之前的 paid_through, period, over, rule, visit }

  const reached = ({ id, period }) => reachedPeriod(store.cardById(id), period);
  function ungate() {
    setTimeout(() => {
      busy = false;
      wallet.setGate(false);
    }, PAY_GATE);
  }
  /** 没标成、撤销了、离开过：不盖章，照资料写。 */
  function letGo(mine) {
    try {
      if (mine !== null && held === mine) {
        held = null;
        render();
      }
    } finally {
      ungate();
    }
  }
  /** 存好了、面板也关好了：盖章。盖下去那一刻才换字、数字才滚。 */
  function settle(mine) {
    try {
      if (held !== mine || !reached(mine)) { letGo(mine); return; } // 面板关好以前撤销了、别台改回去了
      wallet.stamp(mine.id, {
        land() {
          if (held !== mine) return;
          held = null;
          if (mine.over && reached(mine)) overPaid.set(mine.id, { period: mine.period, rule: mine.rule });
          render();
        },
        done: ungate,
      });
    } catch (err) {
      console.error(`[cards] 「我还了」之后更新失败：${errName(err)}`);
      letGo(mine);
    }
  }

  // 停用期间点了不做事。过期才按的：按下时记下那一期，结束后看资料（paid_through）真的到那一期才算标了——取消、失败、卡被删都不算；
  // 不靠 onPay 的回传值。onPay 丢错只记错误种类，闸照样恢复。
  async function startPay(card) {
    if (busy) return;
    busy = true;
    let mine = null;
    try {
      wallet.setGate(true);
      const hadFocus = hasFocus();
      const st = cardState(card, todayMY(new Date()));
      mine = { id: card.id, was: card.paid_through, period: st.payTarget, over: st.status === 'over', rule: ruleOf(card), visit };
      held = mine;
      // 撤销「成功」不代表卡退回了（规则被改过、别台改过 paid_through，store 不动卡片也算成功）：资料已经不到那期才算
      const onUndone = () => {
        if (mine.visit !== visit || reached(mine)) return;
        overPaid.delete(mine.id);
        render();
        wallet.putBack({ id: mine.id }); // 盖到一半的在这里收尾；抽着别张的不动
      };
      try {
        await onPay(card, { onUndone });
      } catch (err) {
        console.error(`[cards] 「我还了」没做完：${errName(err)}`);
      }
      const paid = held === mine && reached(mine);
      if (paid) whenIdle(() => settle(mine));
      // 面板路径：存好时那颗按钮已经藏起来，面板关掉要还焦点还不回去（留在正在收的面板里）
      if (hadFocus && depth() === 0) rescueFocus();
      if (paid) return;
    } catch (err) {
      console.error(`[cards] 「我还了」之后更新失败：${errName(err)}`);
    }
    letGo(mine);
  }

  // 编辑面板「改回还没还」的两个回呼：
  // onUnpaid()：改回存好了（unpayFlow 呼叫；失败、取消、画面过时都不叫）——这张在「过期才按」的集合里、资料已经不到记下的那期
  //   → 拿掉、重画，按钮马上回来；不在集合的什么都不变。
  // onUndone()：那次改回的「撤销」成功（撤销失败不叫）——改回时有拿掉、还在同一次进卡包、资料又到那期 → 放回、重画（回到改回之前）。
  // 跟 startPay 给付钱流程的 onUndone 是两个不同的函数。放回的是改回时拿掉的那份记录；规则已经变了的，重画时马上又拿掉（dropRuleChanged）
  function unpayHooks(card) {
    let taken = null;          // 改回时拿掉的那份记录（entry：那期与规则）与第几次进卡包
    const onUnpaid = () => {
      const entry = overPaid.get(card.id);
      if (entry === undefined || reachedPeriod(store.cardById(card.id), entry.period)) return;
      overPaid.delete(card.id);
      taken = { entry, visit };
      render();
    };
    const onUndone = () => {
      if (!taken || taken.visit !== visit || overPaid.has(card.id) || !reachedPeriod(store.cardById(card.id), taken.entry.period)) return;
      overPaid.set(card.id, taken.entry);
      taken = null;
      render();
    };
    return { onUnpaid, onUndone };
  }
  // 点抽出来的那张、「＋」都经过这层：点某一张才多给改回用的两个回呼；「＋」照旧只传 null
  function onOpenCard(card) {
    openCardOuter(...openCardArgs(card, unpayHooks));
  }

  const logged = new Set();    // 印过「资料算不出来」的卡（不放模组层，每个页面各自一份）

  function paintEye() {
    const eye = eyeButtonState(hidden);
    if (eyeBtn.getAttribute('aria-label') === eye.label) return; // 状态没变不重建图示
    eyeBtn.setAttribute('aria-label', eye.label);
    eyeBtn.replaceChildren(icon(eye.icon, 20));
  }

  // 「过期才按」的集合里，到期规则（四栏）已经跟记下时不一样的拿掉：改规则从今天重新算期，
  // 记下的那期对不上新规则了，按钮照 cardState 马上回来——不管在这台的编辑面板改、还是别台改了同步进来。拿掉了就不会因为
  // 规则又改回原样而再藏起来。规则没变的照旧（别台改回还没还、paid_through 退回，照样不显示）；卡不在了不动。
  function dropRuleChanged() {
    for (const [id, entry] of overPaid) {
      const card = store.cardById(id);
      if (card && !sameRule(card, entry.rule)) overPaid.delete(id);
    }
  }

  // 重算小红点、重画（页面藏着时也照画）。added：「＋」以前就有的 id，新的那张从下面上来
  function render({ added = null } = {}) {
    // 读不到资料：这次不画、不报小红点，等下一次通知；不往外丢（App 照样打得开）
    let cards;
    try {
      cards = store.cards();
      dropRuleChanged();
    } catch (err) {
      console.error(`[cards] 读不到卡片资料，这次不画：${errName(err)}`);
      return;
    }
    if (adding) cards = cards.filter((c) => adding.has(c.id));
    const today = todayMY(new Date());
    const { usable, states } = usableCards(cards, today, logged);
    onBadge(urgentCount(usable, today));
    // 空白提示看「有没有卡」：有卡但全部算不出来时不说「这里还空空的」
    emptyEl.hidden = cards.length > 0;
    known = usable.map((c) => c.id);
    const fresh = added ? usable.filter((c) => !added.has(c.id)) : [];
    const newest = fresh.reduce((a, c) => (a && a.updated_at > c.updated_at ? a : c), null);
    // 画内容出错不能让 App 打不开：丢错 → 钱包留空、只记错误种类；小红点上面已经算好
    try {
      const at = held === null ? -1 : usable.findIndex((c) => c.id === held.id);
      if (at >= 0) {
        usable[at] = { ...usable[at], paid_through: held.was };
        states.set(held.id, cardState(usable[at], today));
      }
      const twins = twinIds(usable);
      // 过期才按的那张，下一期可能也快到了：还是排在还没还的急的后面
      const calm = (c) => !states.get(c.id).urgent || overPaid.has(c.id);
      const sorted = sortCards(usable, today).sort((a, b) => calm(a) - calm(b));
      const look = (card, first) => {
        const st = states.get(card.id);
        const done = overPaid.has(card.id);
        return { ...stackView(card, st, { hidden, first, twin: twins.has(card.id), done }), pay: !done && st.payTarget !== null, payLabel: payLabel(card) };
      };
      const due = usable.filter((c) => states.get(c.id).status !== 'none');
      const did = due.filter((c) => states.get(c.id).status === 'paid' || overPaid.has(c.id)).length;
      wallet.paint(sorted, look, { did, total: due.length, add: newest && newest.id });
      reminded = remindCard(sorted, (c) => states.get(c.id));
    } catch (err) {
      wallet.clear();
      reminded = null;
      console.error(`[cards] 画不出来：${errName(err)}`);
    }
  }

  // 切进卡包（app.js 呼叫）：照到期日重新排，「过期才按的」重新算；卡从钱包里升起来。第一次回多久以后卡都停好
  function enter() {
    visit += 1;
    held = null;
    overPaid.clear();
    render();
    return wallet.enter();
  }

  /**
   * 按到期提醒进来（app.js 只在一开始叫一次）：照平常打开，卡都停好了，替他把提醒说的那张抽出来。减少动态效果 → 直接是抽好的样子。
   * 抽以前他碰了画面、按了键、离开了 App，或有东西盖着、已经不在这一页 → 不抽。
   * 回的 promise 不 reject：抽好了、或确定不抽才完成（app.js 的完整对账等它，才不会撞到动作）。
   */
  async function remind() {
    const later = (ms) => new Promise((r) => { setTimeout(r, ms); });
    const still = reducedMotion();
    try {
      const rest = enter();
      let mine = true;
      if (!still) {
        const drop = (e) => { if (e.type !== 'visibilitychange' || document.hidden) mine = false; };
        const watch = ['pointerdown', 'click', 'keydown', 'visibilitychange'];
        for (const k of watch) document.addEventListener(k, drop);
        await later(rest);
        for (const k of watch) document.removeEventListener(k, drop);
      }
      if (!mine || reminded === null || screenEl.hidden || !isIdle() || document.querySelector('[data-db-closed]')) return;
      tapCard(reminded, false);
      if (!still) await later(SHINE);
    } catch (err) {
      console.error(`[cards] 按提醒进来没抽好：${errName(err)}`);
    }
  }

  // ---------- 更新时机（整个页面寿命只订一次） ----------
  store.subscribe(() => render());
  // 眼睛：首页或卡包页按了（setHiddenAll）→ 跟着通知的值走（不重读 storage：存不了时会读到旧值）
  onHiddenChange((next) => {
    hidden = next;
    paintEye();
    render();
  });
  // 回前景：可能跨过日子（到期状态变了），重算小红点
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') render();
  });

  paintEye();
  render();
  // amountsHidden()：卡包画面「当下」的眼睛（一开始读 storage，之后跟通知走；storage 写不进去也跟画面一样）——
  // 提示条遮不遮金额照这个（app.js 交给 payFlow／unpayFlow）
  return { enter, remind, rerender: () => render(), amountsHidden: () => hidden };
}
