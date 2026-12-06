// 卡包页（第 4 件 A1；设计 §6.4、§8，字照附录 A「分页与页面」）。Task 12 只做壳：
// 页首（大标题＋右边眼睛、「＋」两个圆形按钮）、空白提示、大卡与清单的空容器（内容 Task 13、14 填）、导航岛小红点的张数。
// app.js 在 mountShell 时就挂（跟首页同时，不等第一次切进卡包），整个页面寿命只挂一次：
// 眼睛一开始读 storage，之后只靠 onHiddenChange 的通知（storage 存不了时，首页与卡包照样由同一串通知带着走）。
// 「今天」一律 todayMY(new Date())（马来西亚日期），每次重算都重新取。
import { h } from './dom.js';
import { icon } from './icons.js';
import { readHidden, eyeButtonState } from './home.js';
import { onHiddenChange, setHiddenAll } from './hidden-sync.js';
import { cardState, todayMY } from '../card-periods.js';

/** 深链（bot 按钮的网址）：?tab=cards → 一开始就在卡包；没带或别的值 → 首页。只读，不改网址。 */
export function initialTab(search) {
  return new URLSearchParams(search).get('tab') === 'cards' ? 'cards' : 'home';
}

/** 快到期（已过、今天、3 天内还没还）的张数＝导航岛小红点；today 是马来西亚日期 'YYYY-MM-DD'。 */
export function urgentCount(cards, today) {
  return cards.filter((c) => cardState(c, today).urgent).length;
}

/** 拿到 localStorage；取用本身就可能 throw（Safari 停用网站资料时）。同 home.js。 */
function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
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

  // ---------- 内容：空白提示（附录 A 两行）、大卡与清单的容器（Task 13、14 填） ----------
  // 第二行在逗号处分两组、各自不拆开（整句平衡换行会断在「放／进来」中间）
  const emptyEl = h('div', { class: 'cards-empty' },
    h('p', { class: 'cards-empty-title' }, '这里还空空的'),
    h('p', { class: 'cards-empty-sub' },
      h('span', { class: 'nowrap' }, '把信用卡、贷款、保险放进来，'),
      h('span', { class: 'nowrap' }, '快到期一眼就看到')));
  const heroSlot = h('div', { class: 'cards-hero-slot' });
  const listSlot = h('div', { class: 'cards-list-slot' });
  content.append(emptyEl, heroSlot, listSlot);

  function paintEye() {
    const eye = eyeButtonState(hidden);
    if (eyeBtn.getAttribute('aria-label') === eye.label) return; // 状态没变不重建图示
    eyeBtn.setAttribute('aria-label', eye.label);
    eyeBtn.replaceChildren(icon(eye.icon, 20));
  }

  // 重算小红点、重画（页面藏着时也照画：壳很便宜；之后大卡、清单的内容也在这里画）
  function render() {
    const cards = store.cards();
    onBadge(urgentCount(cards, todayMY(new Date())));
    const none = cards.length === 0;
    emptyEl.hidden = !none;
    heroSlot.hidden = none;
    listSlot.hidden = none;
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
