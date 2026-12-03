// 改版 C 错开进场（设计 §6.4，照用户在 iPhone 试过的样品 v3）：延迟表、「视窗里看得到的前 N 个」（纯函数，可在 Node 测试），
// 与 playStagger（列表错开进场：首页账单列表、统计分类列共用）。Task 13 先放延迟表与 visibleTargets（统计小圆环用），Task 18 加其余。
import { animate, fade, cancelAnims, reducedMotion, DUR, EASE_STAGGER } from './motion.js';

const DELAYS = [0, 35, 65, 90, 112, 130, 146, 160, 172, 182];   // ms，第 11 个起都是 190（封顶）
const DELAY_CAP = 190;
const STAGGER_ID = 'stagger';   // 动画 id：重播时只取消自己的（不碰补位 flip、删除滑出、换月退场）

/** 第 i 个（从 0 起）错开进场的延迟（ms）：前 10 个照表，之后 190。负数、NaN 当 0，小数往下取整。 */
export function staggerDelay(i) {
  const k = i > 0 ? Math.floor(i) : 0;
  return k < DELAYS.length ? DELAYS[k] : DELAY_CAP;
}

/**
 * 视窗里看得到的前 max 个：items 照画面顺序 [{ el, top, bottom }]（top／bottom 是 getBoundingClientRect 的值），
 * 只回跟视窗（viewTop..viewBottom）有交集的，从视窗里第一个开始算；刚好碰到边不算。回传那些 el（原样）。
 */
export function visibleTargets(items, viewTop, viewBottom, max = 10) {
  const out = [];
  for (const { el, top, bottom } of items) {
    if (out.length >= max) break;
    if (bottom > viewTop && top < viewBottom) out.push(el);
  }
  return out;
}

/**
 * 照画面顺序量 els 现在的位置（getBoundingClientRect），交给 visibleTargets 挑视窗（0..viewBottom）里看得到的前 max 个。
 * 量到 top 已经到视窗底就停：后面的一定也在下面（一个月 200 笔时不会每列都量）。
 */
export function measureVisible(els, viewBottom, max = 10) {
  const items = [];
  for (const el of els) {
    const { top, bottom } = el.getBoundingClientRect();
    if (top >= viewBottom) break;
    items.push({ el, top, bottom });
  }
  return visibleTargets(items, 0, viewBottom, max);
}

/**
 * 列表错开进场（设计 §6.4）：els 照画面顺序（呼叫端先挑好看得到的前 10 个），第 i 个延迟 staggerDelay(i)、
 * DUR.stagger（340ms）、从下 12px 淡入上移、曲线 EASE_STAGGER；fill backwards：延迟期间就停在透明。
 * 先取消同一个元素上自己的旧动画（连续切回首页两次时节点是同一批）。减少动态效果：每个只淡入、不延迟（fade 的预设时长）。
 */
export function playStagger(els) {
  const rm = reducedMotion();
  els.forEach((el, i) => {
    cancelAnims(el, { id: STAGGER_ID });
    if (rm) {
      fade(el, 'in', { id: STAGGER_ID });
      return;
    }
    animate(el, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
      { duration: DUR.stagger, delay: staggerDelay(i), easing: EASE_STAGGER, fill: 'backwards', id: STAGGER_ID });
  });
}
