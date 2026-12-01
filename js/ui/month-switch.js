// 月份切换器「‹ 2026 年 12 月 ›」与换月份滑动：v3.8 从统计页抽出来，首页与统计页共用（行为不变）。
import { h } from './dom.js';
import { icon } from './icons.js';
import { formatMonthTitle } from '../dates.js';
import { animate, fade, cancelAnims, reducedMotion, clipSupported, DUR, EASE_OUT } from './motion.js';

/**
 * 切换器。按钮只呼叫 onPrev／onNext；能不能往后由呼叫端在点击当下判断（要用最新的上限）。
 * set(month, nextDisabled)：标题只在文字变时更新（aria-live 不重复念）；「下个月」到头时 aria-disabled（仍可聚焦）。回传标题文字。
 */
export function mountMonthSwitch({ onPrev, onNext }) {
  const title = h('h2', { class: 'month-switch-title', 'aria-live': 'polite' });
  const prevBtn = h('button', {
    type: 'button', class: 'month-switch-btn', 'aria-label': '上个月',
    on: { click: () => onPrev() },
  }, icon('chevron-left', 22));
  const nextBtn = h('button', {
    type: 'button', class: 'month-switch-btn', 'aria-label': '下个月',
    on: { click: () => onNext() },
  }, icon('chevron-right', 22));
  const element = h('div', { class: 'month-switch' }, prevBtn, title, nextBtn);
  function set(month, nextDisabled) {
    const t = formatMonthTitle(month);
    if (title.textContent !== t) title.textContent = t;
    nextBtn.setAttribute('aria-disabled', nextDisabled ? 'true' : 'false');
    return t;
  }
  return { element, set };
}

/**
 * 换月份滑动：标题由呼叫端立刻改；内容往反方向淡出滑走，退场结束呼叫 swap() 换资料，再从另一边滑进（下个月从右边来）。
 * 退场中又按：只记方向，退场结束时 swap 一次（画最新的那个月）。
 * 每次切换一个序号：保险计时器、finished 只认自己那一次（连点时旧计时器不会截断新的退场）。
 */
export function createMonthSlide(body, swap) {
  let switching = false;
  let switchDir = 1;
  let switchSeq = 0;
  return function slide(delta) {
    switchDir = delta;
    if (switching) return;
    switching = true;
    const seq = ++switchSeq;
    const sliding = !reducedMotion() && clipSupported();   // 不支援 overflow clip（iOS < 16）只淡出淡入
    cancelAnims(body);   // 进场途中再点：先跳回原位再退场（100ms 内看不出）
    const out = !sliding
      ? fade(body, 'out', { duration: DUR.monthOut })
      : animate(body, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-delta * 16}px)` }],
        { duration: DUR.monthOut, easing: EASE_OUT, fill: 'forwards' });
    const done = () => {
      if (!switching || seq !== switchSeq) return;
      switching = false;
      swap();
      cancelAnims(body);   // 拿掉停在透明的退场
      if (!sliding) fade(body, 'in');
      else {
        animate(body, [{ opacity: 0, transform: `translateX(${switchDir * 16}px)` }, { opacity: 1, transform: 'none' }],
          { duration: DUR.monthIn });
      }
    };
    if (!out) { done(); return; }
    out.finished.then(done, done);
    setTimeout(done, DUR.monthOut + 150);   // 保险：App 进背景时动画会停
  };
}
