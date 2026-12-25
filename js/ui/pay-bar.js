// 首页「1 笔等你决定」（v5.1 设计 §8）：付款通知要他按的那几笔。右上的小尖角指着圆扣；样式在 css/app.css 的 .pay-bar。
import { h } from './dom.js';
import { icon } from './icons.js';
import { formatRM } from '../money.js';
import { animate, cancelAnims, reducedMotion, EASE_OUT } from './motion.js';

/** below：它下面那块（账单），跟着上移、下移。onToggle(on)：出现、收起时叫。回 { el, mask(yes) }；mask：眼睛关着，不写金额。 */
export function mountPayBar({ asks, below, onOpen, onToggle }) {
  const text = h('span', { class: 'pay-bar-text' });
  const amt = h('span', { class: 'pay-bar-amt' });
  const el = h('div', { class: 'pay-slot is-off' },
    h('button', { type: 'button', class: 'pay-bar', on: { click: onOpen } },
      h('i', { class: 'pay-bar-tail', 'aria-hidden': 'true' }), h('span', { class: 'pay-bar-line' }, text, amt), icon('chevron-right', 18)));
  let hidden = false;

  function paint() {
    const list = asks.list();
    const on = list.length > 0;
    if (on) { // 收起来时字留着：淡出那 0.2 秒还看得到
      const [{ kind, amount_minor: minor }] = list;
      text.textContent = `${list.length} 笔等你决定`;
      amt.textContent = list.length > 1 || hidden ? '' : formatRM(minor, { sign: kind === 'income' ? 'always' : 'none' });
    }
    if (on !== el.classList.contains('is-off')) return;
    const from = below.getBoundingClientRect().top; // 还在滑的话是看到的位置
    cancelAnims(below, { id: 'pay-bar' });
    el.classList.toggle('is-off', !on);
    const dy = from - below.getBoundingClientRect().top;
    if (dy && !reducedMotion()) animate(below, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 460, easing: EASE_OUT, id: 'pay-bar' });
    onToggle(on);
  }

  asks.subscribe(paint);
  return { el, mask(yes) { hidden = yes; paint(); } };
}
