// 月份切换器「‹ 2026 年 12 月 ›」与换月份（列表淡出 → 换资料 → 等呼叫端 reveal）：v3.8 从统计页抽出来，首页与统计页共用。
import { h } from './dom.js';
import { icon } from './icons.js';
import { formatMonthTitle } from '../dates.js';
import { fade, cancelAnims, DUR } from './motion.js';

const OUT_ID = 'month-out';   // 退场动画的 id：开始与 reveal 都只取消它（统计页切换支出／收入对同一个列表跑的淡入不受影响）
const REVEAL_SAFETY = 400;    // swap 之后这么久还没人 reveal（例如首页重画被延后），就自己 reveal（ms；不放进 DUR）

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
 * 换月份（设计 §6.4）：标题由呼叫端立刻改；target（首页账单列表、统计分类列）只淡出 DUR.monthOut（只动 opacity；linear，照样品 :779、:848），
 * 结束时呼叫 swap() 换资料，target 停在透明，等呼叫端画好新列表后 reveal()（同一个同步工作里接着跑错开进场）。
 * reveal：取消退场、回到不透明；随时可叫、可重复叫，没有退场时不做事。退场途中被 reveal：swap 照样只叫一次。
 * 退场中又按：不再开新的退场，退场结束时 swap 一次（画最新的那个月）。上一次还停在透明又按：先拿掉再淡出。
 * 两个保险计时：退场 DUR.monthOut + 150 到期就 swap（App 进背景时动画会停）；swap 之后 REVEAL_SAFETY 没人 reveal 就自己 reveal。
 * 每次切换一个序号：退场保险、finished 只认自己那一次（连点时旧计时器不会截断新的退场）。
 */
export function createMonthSlide(target, swap) {
  let switching = false;
  let switchSeq = 0;
  let holding = false;   // 退场还在（播着或停在透明），还没 reveal
  let revealTimer = 0;
  function reveal() {
    clearTimeout(revealTimer);
    revealTimer = 0;
    if (!holding) return;
    holding = false;
    cancelAnims(target, { id: OUT_ID });
  }
  function slide() {
    if (switching) return;
    switching = true;
    const seq = ++switchSeq;
    reveal();   // 上一次换完还停在透明（重画被延后）：先拿掉，旧的 reveal 保险也一起清掉
    const out = fade(target, 'out', { duration: DUR.monthOut, easing: 'linear', id: OUT_ID });
    holding = !!out;
    const done = () => {
      if (!switching || seq !== switchSeq) return;
      switching = false;
      if (holding) revealTimer = setTimeout(reveal, REVEAL_SAFETY);   // 先排保险：swap 里同步 reveal 会清掉它
      swap();
    };
    if (!out) { done(); return; }
    out.finished.then(done, done);
    setTimeout(done, DUR.monthOut + 150);   // 保险：App 进背景时动画会停
  }
  return { slide, reveal };
}
