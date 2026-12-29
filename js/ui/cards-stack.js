// 卡包「卡片」那一叠（v5.7，设计档 2026-12-29）：每张卡一个 li，跟 Pocket 的卡同一套两个样子（.pkc：摊开、叠在后面的一条），叠法和动作在 stack.js。
// 这里只管画和排；什么时候画、「我还了」的规则在 cards-page.js。样式在 css 15b 的 .bkc。
import { h } from './dom.js';
import { icon } from './icons.js';
import { svg } from './bot.js';
import { bankLogo } from './bank-pick.js';
import { cardGlyph } from './cards-view.js';
import { MOVE_MS, placeStack, restack, wide } from './stack.js';
import { BLACK_CARD, bankOfCard } from '../banks.js';

const DARK_INK = /^#[0-4]/; // 字是深色的卡（Maybank 黄这种）：小牌、「我还了」、光的颜色反过来
let made = 0; // 光的渐层编号：同一页有好几张，不能重复

/** 卡面那几道像绸缎的光（设计档「卡面的光.svg」）。 */
function light() {
  const id = `bkc-light-${++made}`;
  const stop = (offset, o) => svg('stop', { offset, 'stop-color': '#fff', 'stop-opacity': o });
  const thread = (d, o) => svg('path', { d, stroke: '#fff', 'stroke-opacity': o, 'stroke-width': 1.1 });
  return svg('svg', { viewBox: '0 0 408 218', preserveAspectRatio: 'xMidYMin slice', fill: 'none' },
    svg('defs', {}, svg('linearGradient', { id, x1: 0, y1: 0, x2: 0.5, y2: 1 }, stop(0, 0.03), stop(0.6, 0.18), stop(1, 0))),
    svg('path', { d: 'M-10 132C70 60 150 176 252 92S372 -36 430 -22V80C360 60 330 150 236 178S60 150 -10 214Z', fill: `url(#${id})` }),
    svg('path', { class: 'bkc-wave', d: 'M-10 214C60 150 142 206 236 178S360 60 430 80V230H-10Z' }),
    thread('M-10 74C60 14 128 120 216 40S316 -58 372 -40', 0.2),
    thread('M-10 96C66 30 138 142 232 60S342 -52 404 -36', 0.14));
}

/** 一张卡：节点只建一次，内容一样就不换（焦点、读屏、logo 才不会跳）。 */
function makeBankCard({ onTap, onPay }) {
  const text = (cls, ...kids) => h('span', { class: cls }, kids);
  const tiles = [text('bkc-tile'), text('bkc-tile')];
  const row = text('bkc-row');
  const tail = h('em');
  const id = text('bkc-id');
  const tag = text('bkc-tag');
  const when = text('bkc-line');
  const big = text('bkc-big');
  const amount = text('bkc-amt');
  const gap = text('bkc-gap'); // 「我还了」叠在这上面：按钮不能放进按钮里
  const hit = h('button', { type: 'button', class: 'pkc-hit', on: { click: onTap } });
  const pay = h('button', { type: 'button', class: 'bkc-pay pressable', on: { click: onPay } }, '我还了');
  const el = h('li', null, h('span', { class: 'bkc-bg', 'aria-hidden': 'true' }, light()),
    h('span', { class: 'pkc-strip', 'aria-hidden': 'true' }, tiles[0], row, tail),
    h('span', { class: 'pkc-face', 'aria-hidden': 'true' }, text('bkc-top', tiles[1], id, tag), when, big, text('bkc-foot', amount, gap)), hit, pay);
  let drawn = '';
  let look = '';

  /** v＝stackView 的字＋{ pay：有没有「我还了」, payLabel }；front：最前面那张。 */
  function paint(card, v, { front, busy }) {
    const bank = bankOfCard(card);
    const colors = bank ? bank.card : BLACK_CARD;
    el.className = `pkc bkc ${DARK_INK.test(colors[3]) ? 'is-light ' : ''}${front ? 'is-front' : 'is-strip'}`;
    hit.setAttribute('aria-label', front ? v.tapFront : v.tapBack);
    const can = front && v.pay;
    if (!can && document.activeElement === pay) hit.focus({ preventScroll: true });
    pay.hidden = !can;
    gap.hidden = !v.pay;
    pay.setAttribute('aria-label', v.payLabel);
    if (busy) pay.setAttribute('aria-disabled', 'true'); else pay.removeAttribute('aria-disabled');

    const glyph = bank ? null : cardGlyph(card);
    const face = bank ? bank.code : glyph;
    if (face !== look) {
      look = face;
      const [lit, main, deep, ink, sub] = colors;
      el.style.setProperty('--lit', lit);
      el.style.setProperty('--main', main);
      el.style.setProperty('--deep', deep);
      el.style.setProperty('--cink', ink);
      el.style.setProperty('--csub', sub);
      el.style.setProperty('--wave', bank?.wave ?? deep);
      for (const t of tiles) {
        t.classList.toggle('is-dark', !bank);
        t.replaceChildren(bank ? bankLogo(bank) : icon(glyph, 24));
      }
    }
    const sig = JSON.stringify(v);
    if (sig === drawn) return;
    drawn = sig;
    const tick = () => icon('check', 24);
    const type = (tagName) => v.type && h(tagName, { class: 'bkc-type' }, v.type);
    row.replaceChildren(...[h('b', { class: 'bkc-name' }, v.name), type('small')].filter(Boolean));
    tail.className = `bkc-tail${v.tail.kind && ` is-${v.tail.kind}`}`;
    tail.replaceChildren(...(v.tail.kind === 'paid' ? [tick()] : []), v.tail.text);
    id.replaceChildren(...[h('b', null, v.name), type('span')].filter(Boolean));
    tag.hidden = !v.tag;
    tag.className = `bkc-tag${v.tag?.over ? ' is-over' : ''}`;
    tag.textContent = v.tag ? v.tag.text : '';
    when.replaceChildren(...v.line.map((x) => h('span', null, x)));
    big.className = `bkc-big is-${v.big.kind}`;
    big.replaceChildren(...(v.big.kind === 'days' ? [h('small', null, v.big.pre), h('b', null, v.big.main), h('i', null, v.big.post)]
      : [...(v.big.kind === 'paid' ? [tick()] : []), h('b', null, v.big.main)]));
    amount.replaceChildren(h('b', null, v.amount[0]), h('small', null, v.amount[1]));
    // 几个字宽，css 用它决定要缩多小才放得下：大字那行（前后的「还有」「天」、勾算 1.5）；一条＝右边那句＋名字至少 4 个字
    el.style.setProperty('--k', wide(v.big.main) + (v.big.kind === 'word' ? 0 : 1.5));
    el.style.setProperty('--sk', wide(v.tail.text) + Math.min(4, wide(v.name)) + (v.tail.kind === 'paid' ? 1.2 : 0));
  }
  return { el, hit, pay, paint };
}

/**
 * list＝空的 ul.pk-stack。onTap(卡, 是不是最前面那张)；onPay(卡)。
 * 顺序：照到期日排好的（越急越前面），他抽过、还过、刚加的（picks）叠在更前面，一直到 reset()。
 */
export function mountCardsStack(list, { onTap, onPay }) {
  const recs = new Map();   // 卡 id → makeBankCard 的结果
  let cards = new Map();    // 卡 id → 最新的卡（没画出来的备注变了，点下去也拿得到）
  let base = [];            // 照到期日，越急越前面
  let picks = [];
  let order = [];           // 画面上的，最后一个＝最前面
  let look = null;          // (卡, 是不是最急的) → 要写什么
  let busy = false;
  let until = 0;            // 上一次换位置播到什么时候
  let timer = 0;

  const keep = (id) => { picks = [...picks.filter((x) => x !== id), id]; };
  const draw = (id, i) => {
    const card = cards.get(id);
    recs.get(id).paint(card, look(card, id === base[0]), { front: i === order.length - 1, busy });
  };

  function place(next) {
    order = next;
    const moved = placeStack(list, order.map((id, i) => {
      if (!recs.has(id)) {
        recs.set(id, makeBankCard({ onTap: () => onTap(cards.get(id), id === order[order.length - 1]), onPay: () => onPay(cards.get(id)) }));
        draw(id, i);
      }
      const { el } = recs.get(id);
      el.style.setProperty('--i', i);
      return el;
    }));
    if (moved) void list.offsetWidth; // 搬过的先认得旧样子，字才会慢慢换（同 pocket-page.js）
    order.forEach(draw);
    list.style.setProperty('--n', Math.max(0, order.length - 1));
  }

  function arrange({ still = false, top = null } = {}) {
    clearTimeout(timer);
    const next = [...base.filter((id) => !picks.includes(id)).reverse(), ...picks];
    if (next.join() === order.join()) { order.forEach(draw); return; }
    if (still || (!order.length && !top)) { until = 0; place(next); return; }
    // 只是换位置、上一次还没播完：先只换字，播完再换位置
    const wait = until - Date.now();
    if (!top && wait > 0 && next.length === order.length && next.every((id) => order.includes(id))) {
      order.forEach(draw);
      timer = setTimeout(arrange, wait);
      return;
    }
    until = Date.now() + MOVE_MS;
    restack(list, () => { place(next); return top && recs.get(top).el; });
  }

  return {
    /** sorted＝照到期日排好的卡；top＝要抽到最前面的（新加的就从下面上来）；still＝直接换好、不动。 */
    paint(sorted, nextLook, { still, top = null } = {}) {
      cards = new Map(sorted.map((c) => [c.id, c]));
      base = [...cards.keys()];
      look = nextLook;
      picks = picks.filter((id) => cards.has(id));
      const pull = cards.has(top) ? top : null;
      if (pull) keep(pull);
      arrange({ still, top: pull });
    },
    /** 这张先留在最前面。 */
    keep,
    /** 抽过的都不算了；下一次 paint 照到期日排，不用等上一次播完。 */
    reset() { picks = []; until = 0; },
    clear() {
      clearTimeout(timer);
      list.replaceChildren();
      recs.clear();
      order = [];
    },
    setGate(on) { busy = on; if (order.length) order.forEach(draw); },
    focusFront() { recs.get(order[order.length - 1])?.hit.focus({ preventScroll: true }); },
  };
}
