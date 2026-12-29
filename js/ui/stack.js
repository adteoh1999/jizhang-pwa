// 叠起来的一叠（Pocket、卡包的卡片共用）：list 里每个元素是一张卡，最后一个＝最前面、摊开的那张。
// 位置靠 CSS 的 --i、--n（.pk-stack）；这里管搬元素和「从旧位置滑到新位置」。时间、曲线照设计档 sizes.json。
import { EASE_OUT, animate, cancelAnims, fade, reducedMotion } from './motion.js';

const PULL = 'cubic-bezier(0.3, 0.8, 0.25, 1.03)';
const RISE = 'cubic-bezier(0.22, 1.1, 0.3, 1)';
export const MOVE_MS = 620; // 最久的那段动作

/** 一串字大约几个字宽（em，宁可多算一点）：css 用它决定字要缩多小才放得下。 */
export const wide = (s) => [...s].reduce((n, c) => n + (/[\d*]/.test(c) ? 0.65 : /[.,\s]/.test(c) ? 0.3 : /[A-Z]/.test(c) ? 0.85 : 1), 0);

/** 照 els 排好，有搬过就回 true。从后面排起、只搬位置不对的：换到前面时只动到那一张，其他换样子的淡入淡出才不会断。 */
export function placeStack(list, els) {
  let moved = false;
  const had = list.contains(document.activeElement) ? document.activeElement : null;
  for (const el of [...list.children]) if (!els.includes(el)) el.remove();
  for (let i = els.length - 1; i >= 0; i -= 1) {
    if (list.children[list.children.length - els.length + i] === els[i]) continue;
    list.insertBefore(els[i], els[i + 1] ?? null);
    moved = true;
  }
  if (had && document.activeElement !== had) had.focus({ preventScroll: true }); // 搬过的会掉焦点
  return moved;
}

/**
 * 换顺序：每张从当下的位置（飞到一半也算）滑到新位置。change()＝换好顺序，回要抽到最前面的那张（没有就全部用滑的）；
 * 那张本来不在里面＝新加的，从下面上来。减少动态效果：不动，只有那张淡入。
 */
export function restack(list, change) {
  const was = [...list.children].map((el) => [el, el.getBoundingClientRect()]);
  const top = change();
  const calm = reducedMotion();
  for (const [el] of was) cancelAnims(el, { id: 'flip' });
  if (top && typeof top.scrollIntoView === 'function') top.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' }); // 很多张的时候，最前面那张在画面外
  if (calm) {
    if (top) fade(top, 'in', { id: 'flip' });
    return;
  }
  const up = (el, from, seen, duration, easing) => animate(el, [{ opacity: 0, transform: from, easing }, { opacity: 1, offset: seen }, { opacity: 1, transform: 'none' }], { duration, easing: 'linear', id: 'flip' });
  if (top && !was.some(([el]) => el === top)) up(top, 'translateY(150px) scale(0.94)', 0.3, MOVE_MS, RISE);
  for (const [el, a] of was) {
    const b = el.getBoundingClientRect();
    if (!b.width) continue; // 拿掉了，或整页藏着
    const from = `translateY(${a.top - b.top}px) scale(${a.width / b.width})`;
    if (el === top) up(el, from, 0.26, 500, PULL);
    else animate(el, [{ transform: from }, { transform: 'none' }], { duration: 520, easing: EASE_OUT, id: 'flip' });
  }
}
