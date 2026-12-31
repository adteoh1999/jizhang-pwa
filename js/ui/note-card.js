// 「AI 记账」和「自动记账」两个面板共用的：圆扣从首页搬进来、搬回去；卡上面那行；改分类的格子。样式在 css/app.css 的 .ai-、.bot-fly。
import { h } from './dom.js';
import { icon } from './icons.js';
import { createBot } from './bot.js';
import { rowParts, rowAmountView } from './home.js';
import { whenIdle } from './nav.js';
import { reducedMotion } from './motion.js';
import { formatRM } from '../money.js';
import { formatDayHeader, todayLocal } from '../dates.js';

// ---------- 飞来飞去的那颗：首页和面板里的圆扣看起来是同一颗，飞的时候两边都藏起来 ----------
let fly = null; // 同一时间最多一颗：{ el, goal, land, timer, home（正飞回首页）}

/** 从 from 飞到 to（画面上的位置），到了叫 land。已经在飞 → 同一颗从现在的位置掉头，上一个 land 不叫了。 */
function flyTo(from, to, land, home = false) {
  const at = (r) => `translate(${r.left.toFixed(1)}px, ${r.top.toFixed(1)}px) scale(${(r.width / 104).toFixed(4)})`; // 取整：差一点点小数会当成换了地方、重新飞
  if (!fly) {
    const el = h('div', { class: 'bot bot-fly', 'aria-hidden': 'true' });
    fly = { el };
    el.style.transform = at(from);
    el.addEventListener('transitionend', (e) => { if (e.target === el) landFly(); });
    document.body.append(el);
    createBot(el).tap();
    void el.offsetWidth; // 先画在起点，才飞得起来
  }
  const goal = at(to);
  if (fly.goal === goal && fly.land === land) return; // 去的地方没变
  clearTimeout(fly.timer);
  fly.goal = goal;
  fly.land = land;
  fly.home = home;
  fly.timer = setTimeout(landFly, 900); // 后备：没收到「飞完了」（分页在背景）
  fly.el.style.transform = goal;
}
/** 正飞回首页的那颗先收掉（整页要打开了）：首页那颗马上回来。 */
export function endFly() { if (fly?.home) landFly(); }
function landFly() {
  const { el, land, timer } = fly;
  fly = null;
  clearTimeout(timer);
  el.remove();
  land();
}

/**
 * 一叫，首页那颗（homeBot，home.js）就让出来。face：面板里那颗；getSheet()：openSheet 回的（要到 enter 才用）；onSeat：坐好了叫一次。
 * enter() 面板开好了、飞过来；resettle() 停的位置变了；leave() 面板关了、飞回去。首页不在画面上（开在别的分页）就不飞。
 */
export function carryBot(face, homeBot, getSheet, onSeat = () => {}) {
  const from = homeBot.rect();
  const mine = homeBot.hide() !== false || !!fly?.home; // 另一个面板借走了、叠在它上面：不飞、也不还。正在飞回首页的那颗接过来
  // 面板里那颗停好以后在画面上哪里。面板还在往上滑，所以只量它在面板里的位置
  const seat = () => {
    const { panel, overlay } = getSheet();
    const p = panel.getBoundingClientRect();
    const b = face.getBoundingClientRect();
    return { left: b.left, top: overlay.clientHeight - panel.offsetHeight + b.top - p.top, width: b.width };
  };
  const arrive = () => { face.classList.remove('is-away'); onSeat(); };
  return {
    enter() {
      if (!mine || reducedMotion() || !from.width) { onSeat(); return; }
      face.classList.add('is-away');
      flyTo(from, seat(), arrive);
    },
    resettle() { if (fly) flyTo(null, seat(), arrive); },
    leave() {
      if (!mine) return;
      const back = () => homeBot.show();
      if (reducedMotion() || !homeBot.rect().width) { whenIdle(back); return; }
      const here = face.getBoundingClientRect();
      face.classList.add('is-away');
      flyTo(here, homeBot.rect(), back, true);
      whenIdle(() => { // 首页退场播完才重画，位置可能变了
        if (fly?.land !== back) return;
        const to = homeBot.rect();
        if (to.width) flyTo(null, to, back, true); else landFly(); // 已经切到别的分页：量不到，直接收掉
      });
    },
  };
}

/** 卡上面那行：图示、标签、分类、备注和日子、金额（自己刚写的、刚收到通知的：不管眼睛有没有关）。line：读屏念的。 */
export function cardHead(store, tx) {
  const row = rowParts(tx, store.categoryById(tx.category_id));
  const amount = rowAmountView(tx, false);
  const when = formatDayHeader(tx.occurred_on, todayLocal());
  return {
    line: [row.name, tx.note, formatRM(tx.amount_minor, { sign: 'none' }), when].filter(Boolean).join('，'),
    els: [row.mark,
      h('span', { class: 'home-row-text' }, h('span', { class: 'home-row-name' }, row.title),
        h('span', { class: 'pk-gmeta ai-card-sub' }, h('span', { class: 'pk-gmeta-in' }, // 一行放得下中间一个点，放不下日子换行
          tx.note ? h('span', { class: 'nb' }, tx.note) : null, h('span', { class: 'nb' }, when)))),
      h('span', { class: amount.cls }, amount.text)],
  };
}

/** 改分类的格子：他自己的分类，现在这个亮着。 */
export const catCells = (store, tx, pick) => store.categories(tx.kind).map((c) => h('button', {
  type: 'button', class: 'ai-cat', 'data-cat': c.id, 'aria-pressed': String(c.id === tx.category_id), on: { click: () => pick(c.id) },
}, c.id === 'auto_tng' ? h('img', { src: './icons/tng-ewallet.jpg', alt: '', width: 28, height: 28, decoding: 'async' }) : icon(c.icon, 22), h('span', { class: 'ai-cat-name' }, c.name)));
