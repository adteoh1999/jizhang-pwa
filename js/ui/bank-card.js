// 钱包里的一张银行卡（v5.9，设计 .superpowers/sdd/2026-12-30-wallet）：只画卡面，位置和动作在 wallet.js。样式在 css 15c 的 .bkc。
// 一张卡两个样子叠着：插在后面的一条（.bkc-strip）、摊开的（.bkc-face），看 li 的 class 淡入哪一个；印章平常就在，还了才看得到。
import { h } from './dom.js';
import { icon } from './icons.js';
import { svg } from './bot.js';
import { bankLogo } from './bank-pick.js';
import { cardGlyph } from './cards-view.js';
import { wide } from './stack.js';
import { BLACK_CARD, bankOfCard } from '../banks.js';

const DARK_INK = /^#[0-4]/; // 字是深色的卡（Maybank 黄这种）：小牌、印章、光的颜色反过来
let made = 0; // 光的渐层编号：同一页有好几张，不能重复

/** 卡面那几道像绸缎的光（设计档「卡面的光.svg」）。 */
function light() {
  const id = `bkc-light-${made += 1}`;
  const stop = (offset, o) => svg('stop', { offset, 'stop-color': '#fff', 'stop-opacity': o });
  const thread = (d, o) => svg('path', { d, stroke: '#fff', 'stroke-opacity': o, 'stroke-width': 1.1 });
  return svg('svg', { viewBox: '0 0 408 218', preserveAspectRatio: 'xMidYMin slice', fill: 'none' },
    svg('defs', {}, svg('linearGradient', { id, x1: 0, y1: 0, x2: 0.5, y2: 1 }, stop(0, 0.03), stop(0.6, 0.18), stop(1, 0))),
    svg('path', { d: 'M-10 132C70 60 150 176 252 92S372 -36 430 -22V80C360 60 330 150 236 178S60 150 -10 214Z', fill: `url(#${id})` }),
    svg('path', { class: 'bkc-wave', d: 'M-10 214C60 150 142 206 236 178S360 60 430 80V230H-10Z' }),
    thread('M-10 74C60 14 128 120 216 40S316 -58 372 -40', 0.2),
    thread('M-10 96C66 30 138 142 232 60S342 -52 404 -36', 0.14));
}

/** 印章的图：两个圈、一对笑眼、「已还」、哪个月（样稿 play 的 .ink）。 */
function ink(month) {
  const line = (tag, o) => svg(tag, { fill: 'none', stroke: 'currentColor', ...o });
  const word = svg('text', { x: 60, y: 73.5, 'font-size': 33, 'font-weight': 800 });
  word.textContent = '已还';
  return svg('svg', { class: 'bkc-ink', viewBox: '0 0 120 120' },
    line('circle', { cx: 60, cy: 60, r: 56, 'stroke-width': 4.5 }), line('circle', { cx: 60, cy: 60, r: 49, 'stroke-width': 1.6 }),
    line('path', { d: 'M39.5 32.5C41.4 26.7 44.4 24.5 47.5 24.5S53.6 26.7 55.5 32.5M64.5 32.5C66.4 26.7 69.4 24.5 72.5 24.5S78.6 26.7 80.5 32.5', 'stroke-width': 4.6, 'stroke-linecap': 'round' }),
    word, month);
}

/** 节点只建一次，内容一样就不换（焦点、读屏、logo 才不会跳）。 */
export function makeBankCard({ onTap }) {
  const text = (cls, ...kids) => h('span', { class: cls }, kids);
  const tiles = [text('bkc-tile'), text('bkc-tile')];
  const row = text('bkc-row');
  const tail = h('em', { class: 'bkc-tail' });
  const id = text('bkc-id');
  const tag = text('bkc-tag');
  const big = text('bkc-big');
  const amount = text('bkc-amt');
  const mid = text('bkc-mid', big, amount);
  const line = text('bkc-line');
  const month = svg('text', { x: 60, y: 93, 'font-size': 15.5, 'font-weight': 700, 'letter-spacing': 0.2 });
  const strip = text('bkc-strip', tiles[0], row, tail);
  const stamp = text('bkc-stamp', ink(month));
  const shine = h('i', { class: 'bkc-gl' });
  const inner = h('span', { class: 'bkc-in', 'aria-hidden': 'true' }, text('bkc-bg', light()), strip,
    text('bkc-face', text('bkc-top', tiles[1], id, tag), mid, line), stamp, text('bkc-clip', shine));
  const hit = h('button', { type: 'button', class: 'bkc-hit', on: { click: onTap } });
  const el = h('li', { class: 'bkc' }, inner, hit);
  let drawn = '';
  let look = '';

  /** v＝stackView 的字。回 true＝字变了（高度可能跟着变，要重量）。 */
  function paint(card, v) {
    const bank = bankOfCard(card);
    const glyph = bank ? null : cardGlyph(card);
    const face = bank ? bank.code : glyph;
    if (face !== look) {
      look = face;
      const [lit, main, deep, cink, sub] = bank ? bank.card : BLACK_CARD;
      el.classList.toggle('is-light', DARK_INK.test(cink));
      el.style.setProperty('--lit', lit);
      el.style.setProperty('--main', main);
      el.style.setProperty('--deep', deep);
      el.style.setProperty('--cink', cink);
      el.style.setProperty('--csub', sub);
      el.style.setProperty('--wave', bank?.wave ?? deep);
      for (const t of tiles) {
        t.classList.toggle('is-dark', !bank);
        t.replaceChildren(bank ? bankLogo(bank) : icon(glyph, 24));
      }
    }
    const sig = JSON.stringify(v);
    if (sig === drawn) return false;
    drawn = sig;
    const tick = (kind) => (kind === 'paid' ? [icon('check', 24)] : []);
    const type = (tagName) => v.type && h(tagName, { class: 'bkc-type' }, v.type);
    el.classList.toggle('is-paid', v.paid);
    row.replaceChildren(...[h('b', { class: 'bkc-name' }, v.name), type('small')].filter(Boolean));
    tail.className = `bkc-tail${v.tail.kind && ` is-${v.tail.kind}`}`;
    tail.replaceChildren(...tick(v.tail.kind), v.tail.text);
    id.replaceChildren(...[h('b', null, v.name), type('span')].filter(Boolean));
    tag.hidden = !v.tag;
    tag.className = `bkc-tag${v.tag?.kind === 'over' ? ' is-over' : ''}`;
    tag.replaceChildren(...(v.tag ? [...tick(v.tag.kind), v.tag.text] : []));
    big.className = `bkc-big is-${v.big.kind}`;
    big.replaceChildren(...(v.big.kind === 'days' ? [h('small', null, v.big.pre), h('b', null, v.big.main), h('i', null, v.big.post)] : [h('b', null, v.big.main)]));
    amount.replaceChildren(h('b', null, v.amount[0]), h('small', null, v.amount[1]));
    // 规则、金额各自不拆开（放不下时整个换行）
    const parts = v.line[0].split(' · ').map((x, i, all) => (i < all.length - 1 ? `${x} · ` : x)); // 换行时点留在上一行
    line.replaceChildren(h('span', null, parts.map((x) => h('span', null, x))), h('b', null, v.line[1]));
    if (v.paid) month.textContent = v.stamp; // 撤销时月份留着，跟印章一起淡掉
    // 几个字宽，css 用它决定要缩多小才放得下：大字那行（前后的「还有」「天」算 1.5）；最长的那段规则；一条＝右边那句＋名字至少 4 个字
    el.style.setProperty('--k', wide(v.big.main) + (v.big.kind === 'days' ? 1.5 : 0));
    el.style.setProperty('--lk', Math.max(...parts.map(wide)));
    el.style.setProperty('--sk', wide(v.tail.text) + Math.min(4, wide(v.name)) + (v.tail.kind === 'paid' ? 1.2 : 0));
    return true;
  }
  return { el, inner, hit, strip, mid, stamp, shine, paint };
}
