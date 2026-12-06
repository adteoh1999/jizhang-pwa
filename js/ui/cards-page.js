// 卡包页（第 4 件 A1；设计 §6.4、§8，字照附录 A「分页与页面」「大卡与清单」「卡片上」）。
// Task 12：页首（大标题＋右边眼睛、「＋」两个圆形按钮）、空白提示、大卡与清单的容器、导航岛小红点的张数。
// Task 13：大卡（最急的一张做成首页那种柠檬卡；没有急的写「这期都还了 ✓／这几天不用还／没有要还的」）。
// Task 14：大卡拆成同档的 mountHero（mountCards 只管页首、资料、什么时候重画）；清单是 Task 14。
// app.js 在 mountShell 时就挂（跟首页同时，不等第一次切进卡包），整个页面寿命只挂一次：
// 眼睛一开始读 storage，之后只靠 onHiddenChange 的通知（storage 存不了时，首页与卡包照样由同一串通知带着走）。
// 「今天」一律 todayMY(new Date())（马来西亚日期），每次重算都重新取。
import { h } from './dom.js';
import { icon } from './icons.js';
import { readHidden, eyeButtonState } from './home.js';
import { onHiddenChange, setHiddenAll } from './hidden-sync.js';
import { attachSpotlight } from './spotlight.js';
import { reducedMotion } from './motion.js';
import { heroText, statusText, dueRuleText, numberText, amountText, payLabel, srHiddenText } from './cards-view.js';
import { cardState, heroPick, todayMY } from '../card-periods.js';

// 按住看亮光之后放开不算点（设计 §6.4）：跟 spotlight.js 同一组数值（按住多久才跟随、跟随之前移动多少当成捲动；
// tests/cards-hero.test.js 读原始码核对两边一样）；吞 click 的时间窗同 home.js
const HOLD = 200;
const SLOP = 8;
const CLICK_WINDOW = 500;

/** 深链（bot 按钮的网址）：?tab=cards → 一开始就在卡包；没带或别的值 → 首页。只读，不改网址。 */
export function initialTab(search) {
  return new URLSearchParams(search).get('tab') === 'cards' ? 'cards' : 'home';
}

/** 快到期（已过、今天、3 天内还没还）的张数＝导航岛小红点；today 是马来西亚日期 'YYYY-MM-DD'。 */
export function urgentCount(cards, today) {
  return cards.filter((c) => cardState(c, today).urgent).length;
}

// console 只记错误种类（TypeError 等），不记讯息：讯息里可能有名称、卡号、金额
const errName = (err) => (err && typeof err.name === 'string' && err.name !== '' ? err.name : '未知');

/**
 * 算得出到期状态的卡（审核：资料坏掉的一张，例如缺 start_on，cardState 会丢错）：先试算一次，丢错的那张跳过、
 * console 只记错误种类。小红点、大卡、清单（Task 14）都只用这里回的；card-periods.js 不改。
 */
function usableCards(cards, today) {
  return cards.filter((card) => {
    try {
      cardState(card, today);
      return true;
    } catch (err) {
      console.error(`[cards] 有一张卡算不出到期状态，先跳过：${errName(err)}`);
      return false;
    }
  });
}

/** 拿到 localStorage；取用本身就可能 throw（Safari 停用网站资料时）。同 home.js。 */
function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/**
 * 大卡（Task 13；Task 14 从 mountCards 拆出来）：最急的一张做成首页结余卡那种柠檬卡，后叠两张、按住有亮光，
 * 全部吃首页结余卡的类名与样式。放进 heroSlot；回传 { paint(cards, today, hidden), clear() }。
 * onOpenCard(card)：点大卡；onPay(card)：大卡的「我还了」；canPay(card, st)：「我还了」有没有（mountCards 给，大卡与清单共用）。
 */
function mountHero(heroSlot, { onOpenCard, onPay, canPay }) {
  let hidden = false;          // 这次画的眼睛状态（paint 带进来）

  // 元素只建一次、亮光只挂一次（照 home.js）；重画只换 .cards-hero-body 的内容、而且内容变了才换（见 paintHero）——
  // 亮光层 .spot-clip 是大卡第一个子元素，对大卡本身 replaceChildren 会把它清掉（审核 M6）。按在「我还了」上不按压、不亮（exclude）。
  const heroBody = h('div', { class: 'cards-hero-body' });
  const hero = h('article', { class: 'home-card cards-hero' }, heroBody);
  const heroWrap = h('div', { class: 'home-card-wrap cards-hero-wrap' }, hero);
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
          mode: pick.mode, id: card.id, kicker: t.kicker, name: card.name, type: card.type,
          status: st.status, statusText: statusText(st), num: numberText(card, hidden), amt: amountText(card, hidden),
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
        maskedLine('cards-hero-num', view.num, view.hidden),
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

  // 画大卡：签名变了才换内容；内容先全部建好才换上（建到一半丢错，画面不会只换一半）
  function paintHero(cards, today) {
    const pick = heroPick(cards, today);
    const m = heroModel(pick, today);
    const sig = JSON.stringify(m.view);
    if (sig !== heroSig) {
      const kids = heroContent(m.view);
      heroBody.replaceChildren(...kids);
      heroSig = sig;
    }
    heroOpen = m.open;
    heroPayCard = m.payCard;
    heroWrap.hidden = pick.mode === 'empty';
  }

  return {
    paint(cards, today, nextHidden) {
      hidden = nextHidden;
      paintHero(cards, today);
    },
    // 画失败：大卡那块留空、签名作废（资料回到原样也一定重画）
    clear() {
      heroBody.replaceChildren();
      heroWrap.hidden = true;
      heroSig = null;
      heroOpen = null;
      heroPayCard = null;
    },
  };
}

/**
 * 挂卡包页。screenEl＝app.js 建的 section[data-screen="cards"]（里面有 h1.large-title 与 div.screen-content）。
 * onBadge(n)：快到期张数（挂上就回报一次；之后 store 通知、回前景、enter()、rerender() 都重算回报）。
 * onOpenCard(card)：「＋」→ onOpenCard(null)＝新增一张（Task 15 接编辑面板）；onPay：Task 13、14 的「我还了」用。
 */
export function mountCards(screenEl, store, {
  storage = defaultStorage(), onBadge = () => {}, onOpenCard = () => {}, onPay = () => {},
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
  // 第二行在逗号处分两组、各自不拆开（整句平衡换行会断在「放／进来」中间）
  const emptyEl = h('div', { class: 'cards-empty' },
    h('p', { class: 'cards-empty-title' }, '这里还空空的'),
    h('p', { class: 'cards-empty-sub' },
      h('span', { class: 'nowrap' }, '把信用卡、贷款、保险放进来，'),
      h('span', { class: 'nowrap' }, '快到期一眼就看到')));
  const heroSlot = h('div', { class: 'cards-hero-slot' });
  const listSlot = h('div', { class: 'cards-list-slot' });
  content.append(emptyEl, heroSlot, listSlot);

  // 「我还了」有没有：大卡与清单（Task 14）一律经过这里。现在只看资料层（「这期还了」、没设到期日没有期可以标）；
  // Task 14、16 要再加「过期才按的那张，这次打开卡包期间先不显示」与连按闸
  function canPay(card, st) {
    return st.payTarget !== null;
  }

  const heroView = mountHero(heroSlot, { onOpenCard, onPay, canPay });

  function paintEye() {
    const eye = eyeButtonState(hidden);
    if (eyeBtn.getAttribute('aria-label') === eye.label) return; // 状态没变不重建图示
    eyeBtn.setAttribute('aria-label', eye.label);
    eyeBtn.replaceChildren(icon(eye.icon, 20));
  }

  // 重算小红点、重画（页面藏着时也照画）
  function render() {
    // 读不到资料（审核）：这次不画、不报小红点，等下一次通知；不往外丢（App 照样打得开）
    let cards;
    try {
      cards = store.cards();
    } catch (err) {
      console.error(`[cards] 读不到卡片资料，这次不画：${errName(err)}`);
      return;
    }
    const today = todayMY(new Date());
    const usable = usableCards(cards, today);
    onBadge(urgentCount(usable, today));
    // 空白提示看「有没有卡」：有卡但全部算不出来时不说「这里还空空的」
    const none = cards.length === 0;
    emptyEl.hidden = !none;
    heroSlot.hidden = none;
    listSlot.hidden = none;
    // 画内容出错不能让 App 打不开（Task 12 审核 Minor 1）：挂上那一次与之后每次都包起来，丢错 → 大卡那块留空、
    // 只记错误种类（不记名称、卡号、金额）；小红点上面已经算好
    try {
      heroView.paint(usable, today, hidden);
    } catch (err) {
      heroView.clear();
      console.error(`[cards] 画大卡失败：${errName(err)}`);
    }
  }

  // 切进卡包（app.js 呼叫；深链一开始就在卡包也叫一次）
  function enter() {
    render();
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
  return { enter, rerender: render };
}
