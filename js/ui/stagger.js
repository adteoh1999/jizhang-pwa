// 改版 C 错开进场（设计 §6.4，照用户在 iPhone 试过的样品 v3）：共用的纯函数，可在 Node 测试。
// Task 13 先放延迟表与「视窗里看得到的前 N 个」（统计小圆环用）；Task 18 再加 playStagger（列表错开进场）。

const DELAYS = [0, 35, 65, 90, 112, 130, 146, 160, 172, 182];   // ms，第 11 个起都是 190（封顶）
const DELAY_CAP = 190;

/** 第 i 个（从 0 起）错开进场的延迟（ms）：前 10 个照表，之后 190。 */
export function staggerDelay(i) {
  return i < DELAYS.length ? DELAYS[i] : DELAY_CAP;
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
