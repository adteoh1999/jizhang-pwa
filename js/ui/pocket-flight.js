// Pocket 进去、返回：清单最前面那张卡滑到里面的位置，返回反过来（时间照设计档 sizes.json 的 open_and_back）。
// 做法：另画一张放在里面那一页的最上面滑过去，真的两张先藏着（is-away），到了才换回来。
// 随时可以反悔：飞到一半返回、返回到一半又点进去，都从现在的位置和深浅接。没有原位、减少动态效果：整页淡入淡出（.is-fade）。
import { h } from './dom.js';
import { EASE_OUT, animate, reducedMotion } from './motion.js';

const MOVE = { duration: 520, easing: EASE_OUT };
const OLD = { duration: 140, easing: 'ease' };              // 离开的那一页
const NEW = { duration: 300, delay: 100, easing: 'ease' };  // 要看的那一页
const DECK = { duration: 240, easing: 'ease' };             // 清单后面那几条、卡下面两条边、卡上的日期：比整页早（样稿 play/1-list.html）
const FADE = 200; // 同 css 的 .is-fade
const SLACK = 100; // 锁屏时手机不一定说「播完了」：多等一下就自己收

const rect = (el) => el.getBoundingClientRect();
const opacity = (el) => Number(getComputedStyle(el).opacity);
/** 排在 b 的东西，要怎么移才会在 a（css 的 transform-origin 是上缘中间）。 */
const shift = (a, b) => `translate(${a.left + a.width / 2 - b.left - b.width / 2}px, ${a.top - b.top}px) scale(${a.width / b.width})`;

let returning = null; // 正在返回的那一趟 { id, now, end }

/** 正在返回的话马上收掉：清单要重排、换分页之前叫。 */
export function endFlight() {
  if (returning) returning.end();
}

/**
 * cardFlight({ id, page, bg, fades, card, add, ghost, from }) → { enter(), leave(done, home) }
 * bg＝里面那一页的底；fades＝卡以外跟着淡入淡出的几块（里面的 card 在其中一块里）；add＝里面的「记一笔」；ghost()＝画一张清单那样的卡；
 * from＝清单给的 { card(id)：最前面那张，没有原位回 null；add()：「记一笔」；deck()：另画一份后面那几条（摆好位置）；away(on)：整叠和「记一笔」藏起来、放回来 }，没给＝没有原位。
 * leave：done()＝可以拿掉这一页了；home＝false：已经知道它不在了，不飞回去。
 */
export function cardFlight({ id, page, bg, fades, card, add, ghost, from }) {
  let g = null;     // 飞的那张
  let deck = null;  // 清单后面那几条的一份
  let edges = null; // 卡下面露出的两条边：跟着卡走，深浅跟 deck
  let layer = null; // 放它们的那一层
  let stop = null;  // 停掉正在播的这一趟（不收尾）

  const now = () => ({ card: rect(g), add: rect(add), bg: opacity(bg), rest: opacity(fades[0]), deck: opacity(deck) });

  function take() { // 换成飞的那张
    if (!g) {
      g = ghost();
      deck = from.deck();
      edges = h('div', { class: 'home-card-wrap' });
      layer = h('div', { class: 'pk-fly', 'aria-hidden': 'true' }, edges, deck, g);
      layer.inert = true;
      page.append(layer);
      card.classList.add('is-away');
    }
    from.away(true);
  }
  function land() { // 换回真的
    layer.remove();
    g = null;
    card.classList.remove('is-away');
    from.away(false);
  }

  /** 从 a 飞到 b；到了、捲动了（内容会走、它不会）、时间到了就收尾，回一个马上收尾的函数。 */
  function run(a, b, inside, landed) {
    if (stop) stop();
    const still = rect(add);
    for (const el of [g, edges]) Object.assign(el.style, { left: `${b.card.left}px`, top: `${b.card.top}px`, width: `${b.card.width}px` });
    edges.style.height = `${b.card.height}px`;
    const [cover, rest] = inside ? [OLD, NEW] : [NEW, OLD];
    const anims = [
      ...[g, edges].map((el) => [el, 'transform', shift(a.card, b.card), shift(b.card, b.card), MOVE]),
      [add, 'transform', shift(a.add, still), shift(b.add, still), MOVE],
      [bg, 'opacity', a.bg, b.bg, cover],
      ...[edges, deck, g.querySelector('.pkc-word > span')].map((el) => [el, 'opacity', a.deck, b.deck, DECK]), // 日期：里面不写
      ...fades.map((el) => [el, 'opacity', a.rest, b.rest, rest]),
    ].map(([el, key, x, y, opt]) => animate(el, [{ [key]: x }, { [key]: y }], { ...opt, fill: 'both', id: 'fly' }));
    let on = true;
    const end = () => {
      if (!on) return;
      stop();
      landed();
    };
    setTimeout(end, MOVE.duration + SLACK);
    stop = () => {
      on = false;
      stop = null;
      document.removeEventListener('scroll', end, true);
      for (const x of anims) x?.cancel();
    };
    document.addEventListener('scroll', end, true);
    anims[0]?.finished?.then(end, end);
    return end;
  }

  function enter() {
    const at = !reducedMotion() && from ? from.card(id) : null;
    const mid = at && returning?.id === id ? returning.now() : null;
    endFlight();
    if (!at) {
      page.classList.add('is-fade');
      return;
    }
    const a = mid ?? { card: rect(at), add: rect(from.add()), bg: 0, rest: 0, deck: 1 };
    take();
    run(a, { card: rect(card), add: rect(add), bg: 1, rest: 1, deck: 0 }, true, land);
  }

  function leave(done, home = true) {
    page.classList.remove('is-visible');
    const to = home && !reducedMotion() && from ? from.card(id) : null;
    const out = () => {
      returning = null;
      done();
    };
    if (!to) {
      if (stop) stop();
      if (g) land();
      page.classList.add('is-fade');
      const timer = setTimeout(out, FADE + SLACK);
      returning = { end: () => { clearTimeout(timer); out(); } };
      return;
    }
    page.classList.remove('is-fade');
    const c = rect(card);
    const a = g ? now() : { card: { left: c.left, top: Math.max(c.top, -c.height), width: c.width }, add: rect(add), bg: 1, rest: 1, deck: 0 };
    take();
    const end = run(a, { card: rect(to), add: rect(from.add()), bg: 0, rest: 0, deck: 1 }, false, () => { land(); out(); });
    returning = { id, now, end };
  }

  return { enter, leave };
}
