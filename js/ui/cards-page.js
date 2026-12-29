// 卡包页的「卡片」：页首（大标题＋右边眼睛、「＋」）、空白提示、叠起来的那一叠（v5.7，画在 cards-stack.js）、导航岛小红点的张数。
// 「我还了」的连按闸、还完停一下再重排、「过期才按的那张先写这期还了」在这里。
// app.js 在 mountShell 时就挂（跟首页同时，不等第一次切进卡包），整个页面寿命只挂一次：
// 眼睛一开始读 storage，之后只靠 onHiddenChange 的通知（storage 存不了时，首页与卡包照样由同一串通知带着走）。
// 「今天」一律 todayMY(new Date())（马来西亚日期），每次重算都重新取。
import { h } from './dom.js';
import { icon } from './icons.js';
import { readHidden, eyeButtonState } from './home.js';
import { onHiddenChange, setHiddenAll } from './hidden-sync.js';
import { announce } from './announce.js';
import { depth, whenIdle } from './nav.js';
import { measureVisible, playStagger } from './stagger.js';
import { mountCardsStack } from './cards-stack.js';
import { nameWith, payLabel, stackView, twinIds } from './cards-view.js';
import { cardState, sortCards, todayMY } from '../card-periods.js';
import { ruleOf, sameRule } from '../cards.js';

// 连按闸：一次「我还了」做完（写入完成、或面板关闭）以后，画面不再换位置了，再过这么久才按得下一颗（ms）
const PAY_GATE = 800;
// 还完先让他看到「这期还了」，再重新排（ms，设计档 sizes.json）
const SETTLE = 1000;

/** 深链（bot 按钮的网址）：?tab=cards → 一开始就在卡包；没带或别的值 → 首页。只读，不改网址。 */
export function initialTab(search) {
  return new URLSearchParams(search).get('tab') === 'cards' ? 'cards' : 'home';
}

/** 快到期（已过、今天、3 天内还没还）的张数＝导航岛小红点；today 是马来西亚日期 'YYYY-MM-DD'。 */
export function urgentCount(cards, today) {
  return cards.filter((c) => cardState(c, today).urgent).length;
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
 * 同一张在这个页面只印一次（logged）。小红点、那一叠都只用这里回的 usable；states＝卡 id → cardState。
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
 * onOpenCard(card, { onUnpaid, onUndone })：「＋」→ onOpenCard(null)＝新增一张；点最前面那张 → onOpenCard(那张, …)：
 *   第二个参数交给编辑面板的「改回还没还」（app.js 转给 unpayFlow）——onUnpaid()＝改回存好了、onUndone()＝那次改回的「撤销」成功（见 unpayHooks）。
 * onPay(card, { onUndone })：「我还了」（payFlow）；要回一个 Promise，写入完成或面板关闭才结束（连按闸从那时算）。
 * onUndone()：交给 payFlow，提示条「撤销」成功时呼叫（那张回到最前面、按钮马上回来）。
 * 回传 { enter, rerender, amountsHidden }：amountsHidden() 是卡包画面当下的眼睛（提示条遮不遮照它）。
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

  // ---------- 内容：空白提示、那一叠 ----------
  // 第二行在逗号处分两组、各自不拆开（整句平衡换行会断在「放／进来」中间）。
  // 两块都先藏着：第一次 render 读到资料才由内容决定打开
  const emptyEl = h('div', { class: 'cards-empty', hidden: true },
    h('p', { class: 'cards-empty-title' }, '这里还空空的'),
    h('p', { class: 'cards-empty-sub' },
      h('span', { class: 'nowrap' }, '把信用卡、贷款、保险放进来，'),
      h('span', { class: 'nowrap' }, '快到期一眼就看到')));
  const list = h('ul', { class: 'pk-stack cards-stack', role: 'list', hidden: true });
  content.append(emptyEl, list);
  const stack = mountCardsStack(list, { onTap: tapCard, onPay: (card) => { startPay(card); } });

  /** 面板关了、原本那颗按钮已经不在，焦点还不回去 → 移到最前面那张，不掉到页面外。 */
  function rescueFocus() {
    if (!screenEl.contains(document.activeElement)) stack.focusFront();
  }

  // ---------- 点卡、新加一张 ----------
  function tapCard(card, isFront) {
    dropSettle();
    if (isFront) {
      const hadFocus = list.contains(document.activeElement);
      stack.keep(card.id); // 改了日期也先留在最前面，离开再进来才重新排
      onOpenCard(card);
      whenIdle(() => { if (hadFocus) rescueFocus(); }); // 在面板里删掉了，原本那颗按钮不在了
      return;
    }
    render({ top: card.id });
    announce(nameWith(card.name, '放到最前面了'));
  }

  let known = [];              // 上一次画的时候有哪些卡（id）
  let adding = null;           // 「＋」的面板开着：开以前就有的 id。新的那张先不画，等面板关好了再从下面上来
  function addCard() {
    dropSettle();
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
  let paying = null;           // 正在还的那张 { id, period, over, visit }
  let settle = null;           // 还完停一下再重排：{ timer }；点了别张、撤销、离开再进来就取消

  const reached = ({ id, period }) => reachedPeriod(store.cardById(id), period);
  /** 要写「这期还了」、不给按钮的：过期才按的那张（正在还的，一存好就算）。 */
  const isDone = (card) => overPaid.has(card.id)
    || (paying !== null && paying.over && paying.id === card.id && paying.visit === visit && reachedPeriod(card, paying.period));

  function ungate() {
    setTimeout(() => {
      busy = false;
      stack.setGate(false);
    }, PAY_GATE);
  }
  function dropSettle() {
    if (settle === null) return;
    clearTimeout(settle.timer);
    settle = null;
    ungate();
  }
  /** 面板都关好了，停一下，再照到期日重新排：还了的退到后面，下一张自己上来。 */
  function settleSoon() {
    const mine = { timer: 0 };
    settle = mine;
    whenIdle(() => {
      if (settle !== mine) return;
      mine.timer = setTimeout(() => {
        settle = null;
        try {
          stack.reset();
          render();
          if (list.contains(document.activeElement)) stack.focusFront();
        } finally {
          ungate();
        }
      }, SETTLE);
    });
  }

  // 停用期间点了不做事。过期才按的：按下时记下那一期，结束后看资料（paid_through）真的到那一期才算标了——取消、失败、卡被删都不算；
  // 不靠 onPay 的回传值。onPay 丢错只记错误种类，闸照样恢复。
  async function startPay(card) {
    if (busy) return;
    busy = true;
    try {
      stack.setGate(true);
      const hadFocus = list.contains(document.activeElement);
      const st = cardState(card, todayMY(new Date()));
      const mine = { id: card.id, period: st.payTarget, over: st.status === 'over', visit };
      paying = mine;
      stack.keep(card.id); // 存好以后先不要跑掉
      // 撤销「成功」不代表卡退回了（规则被改过、别台改过 paid_through，store 不动卡片也算成功）：资料已经不到那期才算
      const onUndone = () => {
        if (mine.visit !== visit || reached(mine)) return;
        overPaid.delete(mine.id);
        dropSettle();
        render({ top: mine.id });
      };
      try {
        await onPay(card, { onUndone });
      } catch (err) {
        console.error(`[cards] 「我还了」没做完：${errName(err)}`);
      }
      paying = null;
      if (mine.visit === visit && reached(mine)) {
        if (mine.over) overPaid.set(mine.id, { period: mine.period, rule: ruleOf(card) });
        render();
        settleSoon();
      }
      // 面板路径：存好时那颗按钮已经藏起来，面板关掉要还焦点还不回去（留在正在收的面板里）
      if (hadFocus && depth() === 0) rescueFocus();
    } catch (err) {
      console.error(`[cards] 「我还了」之后更新失败：${errName(err)}`);
    }
    if (settle === null) ungate();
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
  // 点最前面那张、「＋」都经过这层：点某一张才多给改回用的两个回呼；「＋」照旧只传 null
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

  // 重算小红点、重画（页面藏着时也照画）。top：抽到最前面的那张；still：直接换好、不动；added：「＋」以前就有的 id，新的那张从下面上来
  function render({ top = null, still = false, added = null } = {}) {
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
    list.hidden = cards.length === 0;
    known = usable.map((c) => c.id);
    const fresh = added ? usable.filter((c) => !added.has(c.id)) : [];
    const newest = fresh.reduce((a, c) => (a && a.updated_at > c.updated_at ? a : c), null);
    // 画内容出错不能让 App 打不开：丢错 → 那一叠留空、只记错误种类；小红点上面已经算好
    try {
      const twins = twinIds(usable);
      // 过期才按的那张，下一期可能也快到了：还是排在还没还的急的后面
      const calm = (c) => !states.get(c.id).urgent || isDone(c);
      const sorted = sortCards(usable, today).sort((a, b) => calm(a) - calm(b));
      const look = (card, first) => {
        const st = states.get(card.id);
        const done = isDone(card);
        return { ...stackView(card, st, { hidden, first, twin: twins.has(card.id), done }), pay: !done && st.payTarget !== null, payLabel: payLabel(card) };
      };
      stack.paint(sorted, look, { top: newest ? newest.id : top, still });
    } catch (err) {
      stack.clear();
      console.error(`[cards] 画不出来：${errName(err)}`);
    }
  }

  // 切进卡包（app.js 呼叫；深链一开始就在卡包也叫一次）：照到期日重新排，「过期才按的」重新算；错开进场只在这里播（照统计页）
  function enter() {
    visit += 1;
    dropSettle();
    overPaid.clear();
    stack.reset();
    render({ still: true });
    playStagger(measureVisible([...list.children], window.innerHeight));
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
  return { enter, rerender: () => render(), amountsHidden: () => hidden };
}
