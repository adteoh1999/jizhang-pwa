// 卡包页（第 4 件 A1；设计 §6.4、§8，字照附录 A「分页与页面」「大卡与清单」「卡片上」）。
// Task 12：页首（大标题＋右边眼睛、「＋」两个圆形按钮）、空白提示、大卡与清单的容器、导航岛小红点的张数。
// Task 13：大卡（最急的一张做成首页那种柠檬卡；没有急的写「这期都还了 ✓／这几天不用还／没有要还的」）。
// Task 14：大卡拆成同档的 mountHero（mountCards 只管页首、资料、什么时候重画）；清单在 cards-list.js；
// 「我还了」的连按闸与「过期才按的那张，这次进卡包先不显示」在这里（大卡与清单共用）。
// app.js 在 mountShell 时就挂（跟首页同时，不等第一次切进卡包），整个页面寿命只挂一次：
// 眼睛一开始读 storage，之后只靠 onHiddenChange 的通知（storage 存不了时，首页与卡包照样由同一串通知带着走）。
// 「今天」一律 todayMY(new Date())（马来西亚日期），每次重算都重新取。
import { h } from './dom.js';
import { icon } from './icons.js';
import { readHidden, eyeButtonState } from './home.js';
import { onHiddenChange, setHiddenAll } from './hidden-sync.js';
import { attachSpotlight } from './spotlight.js';
import { reducedMotion } from './motion.js';
import { depth } from './nav.js';
import { heroText, statusText, dueRuleText, numberText, numberParts, amountText, payLabel, srHiddenText, rowSubText, rowIcon } from './cards-view.js';
import { mountCardsList } from './cards-list.js';
import { cardState, heroPick, todayMY } from '../card-periods.js';
import { ruleOf, sameRule, typeText } from '../cards.js';

// 按住看亮光之后放开不算点（设计 §6.4）：跟 spotlight.js 同一组数值（按住多久才跟随、跟随之前移动多少当成捲动；
// tests/cards-hero.test.js 读原始码核对两边一样）；吞 click 的时间窗同 home.js
const HOLD = 200;
const SLOP = 8;
const CLICK_WINDOW = 500;
// 连按闸（审核 M4）：任何一次「我还了」开始后，卡包页所有「我还了」停用，到这次动作结束（onPay 的 Promise：写入完成、或面板关闭）再过这么久（ms）
const PAY_GATE = 800;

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
 * 算得出到期状态、画得出字的卡（审核：资料坏掉的一张，例如缺 start_on，cardState 会丢错；金额坏掉，清单副行的 formatRM 会丢错；
 * 缺名称，排序的 byName 会丢错、整页大卡与清单一起空掉）：
 * 每张先试算 cardState 与清单、大卡会用到的字，丢错的那张跳过、console 只记错误种类；同一张卡（logged：mountCards 的集合）
 * 在这个页面只印一次（Task 13 复审）。小红点、大卡、清单都只用这里回的 usable；states＝卡 id → 那张的 cardState（清单直接用，不必再算）。
 * card-periods.js 不改。
 */
function usableCards(cards, today, logged) {
  const usable = [];
  const states = new Map();
  for (const card of cards) {
    try {
      // 名称要是非空字串（修正轮 1）：排序比名称（card-periods.js 的 byName）、「我还了」的读屏字（payLabel 的 name.normalize）都靠它
      if (typeof card.name !== 'string' || card.name === '') throw new TypeError('name');
      const st = cardState(card, today);
      rowSubText(card, false);   // 金额、卡号（hidden 的版本不经过 formatRM）
      rowIcon(card);
      dueRuleText(card);
      statusText(st);
      usable.push(card);
      states.set(card.id, st);   // 照卡 id 存（修正轮 1：不靠 heroPick 原样回传同一批物件）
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
 * 大卡（Task 13；Task 14 从 mountCards 拆出来）：最急的一张做成首页结余卡那种柠檬卡，后叠两张、按住有亮光，
 * 全部吃首页结余卡的类名与样式。放进 heroSlot；回传 { paint(pick, today, hidden), clear(), setGate(busy) }。
 * onOpenCard(card)：点大卡（mountCards 给的那层再加改回用的两个回呼，Task 17c-2 M5）；onPay(card)：大卡的「我还了」；canPay(card, st)：「我还了」有没有（mountCards 给，大卡与清单共用）。
 */
function mountHero(heroSlot, { onOpenCard, onPay, canPay }) {
  let hidden = false;          // 这次画的眼睛状态（paint 带进来）

  // 元素只建一次、亮光只挂一次（照 home.js）；重画只换 .cards-hero-body 的内容、而且内容变了才换（见 paintHero）——
  // 亮光层 .spot-clip 是大卡第一个子元素，对大卡本身 replaceChildren 会把它清掉（审核 M6）。按在「我还了」上不按压、不亮（exclude）。
  // 包装层先藏着：第一次画成功才由内容决定打开（挂上那次读不到资料时，不露出空的柠檬卡壳）
  const heroBody = h('div', { class: 'cards-hero-body' });
  const hero = h('article', { class: 'home-card cards-hero' }, heroBody);
  const heroWrap = h('div', { class: 'home-card-wrap cards-hero-wrap', hidden: true }, hero);
  heroSlot.append(heroWrap);
  attachSpotlight(hero, { exclude: '.cards-pay', wrap: heroWrap });

  // 按住看亮光（spotlight 跟随）之后放开不算点（设计 §6.4、审核 M5）：大卡上按下时记时间与位置，放开时
  // 按住 ≥ HOLD 或移动 > SLOP → CLICK_WINDOW 内吞掉接着的 click（同 home.js 的 swallowClickUntil）。
  // 减少动态效果时亮光不跟随 → 不吞（按下当下问，同 spotlight.js）；按在「我还了」上亮光也不亮 → 不记、照常算点；
  // 两指（e.touches.length !== 1）不记。这些监听只挂在大卡与按下的那个元素上（app.js 只准有一处 touchstart，tests/spotlight.test.js 锁）。
  let touch = null;            // 大卡上按着的那一下：{ t0, x0, y0, moved, reduced }
  let swallowClickUntil = 0;
  const onPayBtn = (target) => target instanceof Element && target.closest('.cards-pay') !== null;
  function onStart(e) {
    swallowClickUntil = 0;
    const p = e.touches[0];
    touch = e.touches.length === 1 && !onPayBtn(e.target)
      ? { t0: performance.now(), x0: p.clientX, y0: p.clientY, moved: false, reduced: reducedMotion() }
      : null;
    if (touch) watch(e.target); else unwatch();
  }
  function onMove(e) {
    if (!touch) return;
    const p = e.touches[0];
    if (Math.hypot(p.clientX - touch.x0, p.clientY - touch.y0) > SLOP) touch.moved = true;
  }
  function release() {
    if (touch && !touch.reduced && (touch.moved || performance.now() - touch.t0 >= HOLD)) {
      swallowClickUntil = performance.now() + CLICK_WINDOW;
    }
    touch = null;
    unwatch();
  }
  function onCancel() {
    touch = null;
    unwatch();
  }

  // 按着的元素被移出大卡（审核，照 spotlight.js watch／unwatch）：touch 事件一律送到按下那一下的元素，再冒泡到它「当下」的祖先。
  // 按着时资料变了、大卡内容整组换掉（见下面 paintHero），那个元素一离开大卡，之后的移动／放开／取消就到不了大卡。
  // 所以按下时也在那个元素上挂这三个监听，手势结束才拿掉；它已经不在大卡里才处理，还在就交给冒泡到大卡的那一份（每次只处理一次）。
  let watched = null;
  const gone = () => !hero.contains(watched);
  const onWatchedMove = (e) => { if (gone()) onMove(e); };
  const onWatchedEnd = () => { if (gone()) release(); };
  const onWatchedCancel = () => { if (gone()) onCancel(); };
  function watch(el) {
    unwatch();
    // 按在大卡本身：大卡自己收得到，不另外挂；目标不能挂监听（防呆）也不挂
    if (!el || el === hero || typeof el.addEventListener !== 'function') return;
    watched = el;
    el.addEventListener('touchmove', onWatchedMove, { passive: true });
    el.addEventListener('touchend', onWatchedEnd, { passive: true });
    el.addEventListener('touchcancel', onWatchedCancel, { passive: true });
  }
  function unwatch() {
    if (!watched) return;
    watched.removeEventListener('touchmove', onWatchedMove);
    watched.removeEventListener('touchend', onWatchedEnd);
    watched.removeEventListener('touchcancel', onWatchedCancel);
    watched = null;
  }

  hero.addEventListener('touchstart', onStart, { passive: true });
  hero.addEventListener('touchmove', onMove, { passive: true });
  hero.addEventListener('touchend', () => release(), { passive: true });
  hero.addEventListener('touchcancel', onCancel, { passive: true });

  // 第二道退路：放开连按下的那个元素也没收到（系统没送 touchend 等），点下去这一刻当成放开
  function clickAllowed() {
    if (touch) release();
    return performance.now() >= swallowClickUntil;
  }

  // 大卡的内容分两步（审核：内容没变就不换节点，按着的元素不会被换掉、读屏焦点不跳）：
  // heroModel 把要显示的全部算成 view（只有字串与布林：mode、用到的卡片栏位与状态、hidden、canPay 的结果、要显示的字），
  // 另外回传按钮要用的卡；heroContent 只吃 view 建节点。签名＝JSON.stringify(view)，跟上次一样就不换。
  // 字只用附录 A 与 cards-view.js（设计 §8）。
  function heroModel(pick, today) {
    const t = heroText(pick);
    if (pick.mode === 'urgent') {
      const card = pick.card;
      const st = cardState(card, today);
      const pay = canPay(card, st);
      return {
        open: card, payCard: pay ? card : null,
        view: {
          mode: pick.mode, id: card.id, kicker: t.kicker, name: card.name, type: typeText(card.type),
          status: st.status, statusText: statusText(st), num: numberText(card, hidden), numParts: numberParts(card, hidden), amt: amountText(card, hidden),
          rule: dueRuleText(card), hidden, pay, payLabel: pay ? payLabel(card) : '',
        },
      };
    }
    if (pick.mode === 'allPaid' || pick.mode === 'quiet') {
      return { open: pick.next.card, payCard: null, view: { mode: pick.mode, id: pick.next.card.id, title: t.title, sub: t.sub } };
    }
    if (pick.mode === 'noDue') return { open: null, payCard: null, view: { mode: pick.mode, title: t.title } };
    return { open: null, payCard: null, view: { mode: 'empty' } };
  }

  // 按钮读最新的卡（paintHero 每次都更新）：内容没换时，备注等不显示的栏位变了也拿得到新的
  let heroOpen = null;
  let heroPayCard = null;
  let heroSig = null;          // 上次画上去的 view 签名；画失败设回 null，下次一定重画

  // 卡号、金额：画面字 aria-hidden，读屏念旁边的 .sr-only（隐藏时念「已隐藏」，不念圆点；同首页）。没填 → 没有这一行
  function maskedLine(cls, text, masked) {
    if (text === '') return null;
    return h('p', { class: cls },
      h('span', { 'aria-hidden': 'true' }, text),
      h('span', { class: 'sr-only' }, masked ? srHiddenText : text));
  }
  // 卡号那一行：同 maskedLine，只是中间「****」另外包 .card-num-mid（照样品 tp_cp.css:47 变淡，修正轮 1）；
  // parts＝numberParts 的三段，接起来跟 text 一字不差
  function numberLine(text, masked, parts) {
    if (text === '' || parts === null) return null;
    return h('p', { class: 'cards-hero-num' },
      h('span', { 'aria-hidden': 'true' }, `${parts[0]} `, h('span', { class: 'card-num-mid' }, parts[1]), ` ${parts[2]}`),
      h('span', { class: 'sr-only' }, masked ? srHiddenText : text));
  }
  // 开编辑的按钮：点按层（CSS ::before）盖满整张大卡，「我还了」在它旁边、叠在上面（按钮不放进按钮里，审核 M5）
  const mainButton = (...kids) => h('button', {
    type: 'button', class: 'cards-hero-main',
    on: { click: () => { if (clickAllowed() && heroOpen) onOpenCard(heroOpen); } },
  }, ...kids);

  // 只吃 view 建节点。empty → 空阵列（包装层另外藏起来）
  function heroContent(view) {
    if (view.mode === 'urgent') {
      const main = mainButton(
        h('span', { class: 'cards-hero-kicker' }, view.kicker),
        h('span', { class: 'cards-hero-top' },
          h('span', { class: 'cards-hero-name' }, view.name),
          h('span', { class: 'cards-hero-type' }, view.type)),
        h('span', { class: `cards-hero-status is-${view.status}` }, view.statusText));
      const info = h('div', { class: 'cards-hero-info' },
        numberLine(view.num, view.hidden, view.numParts),
        maskedLine('cards-hero-amt', view.amt, view.hidden),
        h('p', { class: 'cards-hero-rule' }, view.rule));
      const pay = view.pay
        ? h('button', {
          type: 'button', class: 'cards-pay pressable', 'aria-label': view.payLabel,
          on: { click: () => { if (clickAllowed() && heroPayCard) onPay(heroPayCard); } },
        }, '我还了')
        : null;
      return [main, h('div', { class: 'cards-hero-foot' }, info, pay)];
    }
    if (view.mode === 'allPaid' || view.mode === 'quiet') {
      return [mainButton(
        h('span', { class: 'cards-hero-title' }, view.title),
        h('span', { class: 'cards-hero-sub' }, view.sub))];
    }
    if (view.mode === 'noDue') return [h('p', { class: 'cards-hero-title' }, view.title)];
    return [];
  }

  // 画大卡：签名变了才换内容；内容先全部建好才换上（建到一半丢错，画面不会只换一半）。pick 由 mountCards 算一次、大卡与清单共用
  function paintHero(pick, today) {
    const m = heroModel(pick, today);
    const sig = JSON.stringify(m.view);
    if (sig !== heroSig) {
      const kids = heroContent(m.view);
      // 焦点（键盘、读屏）在被换掉的内容里（例如刚按完的「我还了」）→ 换完移到新的 main，不让焦点掉回页面开头
      const focused = document.activeElement;
      const hadFocus = !!focused && heroBody.contains(focused);
      heroBody.replaceChildren(...kids);
      heroSig = sig;
      const main = hadFocus ? heroBody.querySelector('.cards-hero-main') : null;
      if (main) main.focus({ preventScroll: true });
    }
    heroOpen = m.open;
    heroPayCard = m.payCard;
    heroWrap.hidden = pick.mode === 'empty';
  }

  return {
    paint(pick, today, nextHidden) {
      hidden = nextHidden;
      paintHero(pick, today);
    },
    // 画失败：大卡那块留空、签名作废（资料回到原样也一定重画）
    clear() {
      heroBody.replaceChildren();
      heroWrap.hidden = true;
      heroSig = null;
      heroOpen = null;
      heroPayCard = null;
    },
    // 连按闸：停用期间「我还了」aria-disabled="true"（只改属性、不换节点，读屏焦点留着；点了不做事由 startPay 挡）
    setGate(busy) {
      for (const b of heroBody.querySelectorAll('.cards-pay')) {
        if (busy) b.setAttribute('aria-disabled', 'true');
        else b.removeAttribute('aria-disabled');
      }
    },
  };
}

/**
 * 挂卡包页。screenEl＝app.js 建的 section[data-screen="cards"]（里面有 h1.large-title 与 div.screen-content）。
 * onBadge(n)：快到期张数（挂上就回报一次；之后 store 通知、回前景、enter()、rerender() 都重算回报）。
 * onOpenCard(card, { onUnpaid, onUndone })：「＋」→ onOpenCard(null)＝新增一张（Task 15 接编辑面板，只传 null）；
 *   点大卡、清单那一列 → onOpenCard(那张, { onUnpaid, onUndone })：第二个参数交给编辑面板的「改回还没还」（app.js 转给 unpayFlow；
 *   Task 17c-2 M5）——onUnpaid()＝改回存好了、onUndone()＝那次改回的「撤销」成功；过期才按的那张，改回后按钮马上回来、
 *   撤销改回就回到改回之前（见下面的 unpayHooks）。
 * onPay(card, { onUndone })：大卡、清单的「我还了」（Task 16 接 payFlow）；要回一个 Promise，写入完成或面板关闭才结束（连按闸从那时算 800ms）。
 * onUndone()：交给 payFlow，提示条「撤销」成功时呼叫（过期才按的那张按钮马上回来；Task 17c-1 第 6 题）。
 * 回传 { enter, rerender, amountsHidden }：amountsHidden() 是卡包画面当下的眼睛（提示条遮不遮照它；Task 17c-1 补做）。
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
    on: { click: () => onOpenCard(null) },
  }, icon('plus', 20));
  const head = h('div', { class: 'cards-head' });
  screenEl.insertBefore(head, title);
  head.append(title, h('div', { class: 'cards-actions' }, eyeBtn, addBtn));

  // ---------- 内容：空白提示（附录 A 两行）、大卡与清单的容器 ----------
  // 第二行在逗号处分两组、各自不拆开（整句平衡换行会断在「放／进来」中间）。
  // 三块都先藏着（Task 13 复审）：第一次 render 读到资料才由内容决定打开——挂上那次 store.cards() 就丢错时不露出空白提示或空的柠檬卡壳
  const emptyEl = h('div', { class: 'cards-empty', hidden: true },
    h('p', { class: 'cards-empty-title' }, '这里还空空的'),
    h('p', { class: 'cards-empty-sub' },
      h('span', { class: 'nowrap' }, '把信用卡、贷款、保险放进来，'),
      h('span', { class: 'nowrap' }, '快到期一眼就看到')));
  const heroSlot = h('div', { class: 'cards-hero-slot', hidden: true });
  const listSlot = h('div', { class: 'cards-list-slot', hidden: true });
  content.append(emptyEl, heroSlot, listSlot);

  // ---------- 「我还了」：过期才按的先不显示、连按闸（大卡与清单共用） ----------
  // 过期才按「我还了」、而且真的标了的卡（用户 2026-12-06 选 a）：这次进卡包期间先不显示按钮，免得以为没按到又按一次、
  // 把下一期也标掉。只改画面、资料层规则不变；enter()（切进卡包）清空——离开再进来才回来；
  // 按了提示条的「撤销」而且成功 → 那张马上拿掉、按钮马上回来（用户 2026-12-10，见 startPay 的 onUndone）；
  // 编辑面板「改回还没还」存好 → 也马上拿掉，撤销那次改回 → 放回（Task 17c-2 M5，见 unpayHooks）；
  // 这张卡的到期规则改了（这台的编辑面板、或别台同步进来）→ 下一次重画前拿掉（Task 18b，见 dropRuleChanged）。
  // 卡 id → { period：按的那一期（拿掉、放回都看资料还到不到这一期）, rule：那时的到期规则（ruleOf） }
  const overPaid = new Map();
  let visit = 0;               // 第几次进卡包（enter 加一）：动作跨过 enter 才结束的，不算进新的这次
  let payBusy = false;         // 连按闸：true＝所有「我还了」停用

  // 「我还了」有没有：大卡与清单一律经过这里（payTarget 只准在这里读，tests/cards-hero.test.js 锁）
  function canPay(card, st) {
    if (overPaid.has(card.id)) return false;
    return st.payTarget !== null;
  }

  function setGate() {
    heroView.setGate(payBusy);
    listView.setGate(payBusy);
  }

  // 按「我还了」时焦点（键盘、读屏）在哪一块：大卡，或清单的哪一列。不在卡包页内容里（触控按下按钮不拿焦点）→ null
  function focusSpot() {
    const a = document.activeElement;
    if (!a || !content.contains(a)) return null;
    if (heroSlot.contains(a)) return { el: a, box: heroSlot, main: '.cards-hero-main' };
    const li = a.closest('.card-row');
    return li ? { el: a, box: li, main: '.card-row-main' } : null;
  }
  // 动作结束后：原本那颗按钮已经被换掉、焦点也不在卡包页里、上面没有浮层 → 移到那一块新的 main。
  // 面板路径要靠这里：存好时那块内容整组换掉（焦点那时在面板里，大卡与清单换内容时不会移），面板关掉要还焦点给原本的按钮，
  // 它已经不在了，焦点就掉到页面外。一键路径在换内容当下就移好了（见 mountHero 的 paintHero、cards-list.js 的 paint），这里不再动。
  function refocus(spot) {
    if (!spot || spot.el.isConnected || !spot.box.isConnected || depth() > 0) return;
    if (content.contains(document.activeElement)) return;
    const main = spot.box.querySelector(spot.main);
    if (main) main.focus({ preventScroll: true });
  }

  // 按「我还了」（大卡、清单都走这里）：停用期间点了不做事。onPay(card) 回 Promise（Task 16 的 payFlow：写入完成或面板关闭才结束），
  // await 它之后才开始算 PAY_GATE。过期才按的：按下时记下卡 id 与那一期，结束后看资料（store.cardById 的 paid_through）
  // 真的到那一期才算标了——取消、失败、卡被删都不算；不靠 onPay 的回传值。onPay 丢错只记错误种类，闸照样恢复。
  async function startPay(card) {
    if (payBusy) return;
    payBusy = true;
    setGate();
    const spot = focusSpot();
    try {
      const st = cardState(card, todayMY(new Date()));
      // 已过期时 cardState 的 payTarget 就是 cur（最近没还的那一期，见 card-periods.js；tests/cards-list.test.js「护栏：已过期的卡…」锁着）。
      // 规则跟那一期一起记（同一张画面上的卡算的）：之后规则变了，这一期就对不上新规则（Task 18b）
      const over = st.status === 'over' ? { id: card.id, period: st.cur, rule: ruleOf(card), visit } : null;
      // 按了提示条的「撤销」、而且撤销成功（card-pay.js 呼叫）：过期才按的那张马上拿掉、重画，按钮马上回来——
      // 撤销完又回到过期那期，这时按就是补那期，不会多记（用户 2026-12-10）。只认这一次按的、而且还在同一次进卡包。
      // 撤销「成功」不代表卡退回了（规则被改过、别台改过 paid_through，store 不动卡片也算成功）：资料已经不到那期才拿掉
      // （跟加进集合时的 reachedPeriod 对称；Task 17c-2 M1）
      const onUndone = () => {
        if (!over || over.visit !== visit || reachedPeriod(store.cardById(over.id), over.period)) return;
        if (overPaid.delete(over.id)) render();
      };
      try {
        await onPay(card, { onUndone });
      } catch (err) {
        console.error(`[cards] 「我还了」没做完：${errName(err)}`);
      }
      if (over && over.visit === visit && reachedPeriod(store.cardById(over.id), over.period)) {
        overPaid.set(over.id, { period: over.period, rule: over.rule });
        render();
      }
      refocus(spot);
    } catch (err) {
      console.error(`[cards] 「我还了」之后更新失败：${errName(err)}`);
    } finally {
      setTimeout(() => {
        payBusy = false;
        setGate();
      }, PAY_GATE);
    }
  }

  // 编辑面板「改回还没还」的两个回呼（Task 17c-2 M5，用户 20:1x）：
  // onUnpaid()：改回存好了（unpayFlow 呼叫；失败、取消、画面过时都不叫）——这张在「过期才按」的集合里、资料已经不到记下的那期
  //   → 拿掉、重画，按钮马上回来（判断同 startPay 的 onUndone，M1）；不在集合的什么都不变。
  // onUndone()：那次改回的「撤销」成功（撤销失败不叫）——改回时有拿掉、还在同一次进卡包、资料又到那期 → 放回、重画（回到改回之前）。
  // 按钮出现、消失只靠 canPay（这里只改集合再重画），不移焦点。跟 startPay 给付钱流程的 onUndone 是两个不同的函数（主控 20:20 条件 3）
  // 放回的是改回时拿掉的那份记录（那一期与当时的规则）；规则已经变了的，放回后的重画马上又拿掉（dropRuleChanged）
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
  // 大卡、清单那一列、「＋」都经过这层（三处呼叫点照旧写 onOpenCard(…)）：点某一张才多给改回用的两个回呼；
  // 「＋」新增（null）照旧只传 null——新增的卡在面板里没有「改回还没还」（card-sheet.js：paid_through 不是空才有；主控 20:51 裁定）。
  // 判断「是不是卡」在 openCardArgs（undefined 等不是卡的值也只传原值，修正第 1 轮 Minor 6）
  function onOpenCard(card) {
    openCardOuter(...openCardArgs(card, unpayHooks));
  }

  const heroView = mountHero(heroSlot, { onOpenCard, onPay: startPay, canPay });
  const listView = mountCardsList(listSlot, { canPay, onOpenCard, onPay: startPay });
  const logged = new Set();    // 印过「资料算不出来」的卡（同一张在这个页面只印一次；不放模组层，每个页面各自一份）

  function paintEye() {
    const eye = eyeButtonState(hidden);
    if (eyeBtn.getAttribute('aria-label') === eye.label) return; // 状态没变不重建图示
    eyeBtn.setAttribute('aria-label', eye.label);
    eyeBtn.replaceChildren(icon(eye.icon, 20));
  }

  // 「过期才按」的集合里，到期规则（四栏）已经跟记下时不一样的拿掉（Task 18b，主控 23:0x 裁定）：改规则从今天重新算期，
  // 记下的那期对不上新规则了，按钮照 cardState 马上回来——不管在这台的编辑面板改、还是别台改了同步进来。拿掉了就不会因为
  // 规则又改回原样而再藏起来。规则没变的照旧（别台改回还没还、paid_through 退回，照样不显示：主控 20:20）；卡不在了不动。
  // render 每次重画前呼叫；canPay 照旧只看集合
  function dropRuleChanged() {
    for (const [id, entry] of overPaid) {
      const card = store.cardById(id);
      if (card && !sameRule(card, entry.rule)) overPaid.delete(id);
    }
  }

  // 重算小红点、重画（页面藏着时也照画）
  function render() {
    // 读不到资料（审核）：这次不画、不报小红点，等下一次通知；不往外丢（App 照样打得开）
    let cards;
    try {
      cards = store.cards();
      dropRuleChanged();
    } catch (err) {
      console.error(`[cards] 读不到卡片资料，这次不画：${errName(err)}`);
      return;
    }
    const today = todayMY(new Date());
    const { usable, states } = usableCards(cards, today, logged);
    onBadge(urgentCount(usable, today));
    // 空白提示看「有没有卡」：有卡但全部算不出来时不说「这里还空空的」
    const none = cards.length === 0;
    emptyEl.hidden = !none;
    heroSlot.hidden = none;
    listSlot.hidden = none;
    // 画内容出错不能让 App 打不开（Task 12 审核 Minor 1）：挂上那一次与之后每次都包起来，丢错 → 那一块留空、
    // 只记错误种类（不记名称、卡号、金额）；小红点上面已经算好。大卡、清单各包各的（一块坏了另一块照画）
    let pick;
    try {
      pick = heroPick(usable, today);
    } catch (err) {
      heroView.clear();
      listView.clear();
      console.error(`[cards] 排不出大卡与清单：${errName(err)}`);
      return;
    }
    try {
      heroView.paint(pick, today, hidden);
    } catch (err) {
      heroView.clear();
      console.error(`[cards] 画大卡失败：${errName(err)}`);
    }
    try {
      listView.paint(pick, states, hidden);
    } catch (err) {
      listView.clear();
      console.error(`[cards] 画清单失败：${errName(err)}`);
    }
    setGate();   // 停用期间重画、新建的「我还了」也要停用
  }

  // 切进卡包（app.js 呼叫；深链一开始就在卡包也叫一次）：「过期才按的」这次重新算；清单错开进场只在这里播（照统计页）
  function enter() {
    visit += 1;
    overPaid.clear();
    render();
    listView.stagger();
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
  // 提示条遮不遮金额照这个（app.js 交给 payFlow／unpayFlow；Task 17c-1 补做，主控 20:0x 裁定）
  return { enter, rerender: render, amountsHidden: () => hidden };
}
