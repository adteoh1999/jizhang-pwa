// 嵌套圆角的规则（第 6 件 Task 5b；用户 12-12 原文第 2–4 点＋主控裁定 r2 第 9、10 点）。纯函数，没有副作用。
// R＝父容器外圆角；d＝沿直边量的父子外缘距离（有内描边时已含描边）；B＝子元件单独用时的圆角；shortSide＝子元件短边。

/**
 * 内圆角 r 应该是多少（原数，不四舍五入；写进 CSS 前用 roundHalf）。
 * d ≤ 0.5R → R－d；0.5R＜d ≤ 1.25R → 0.5R；1.25R＜d＜2R → 从 0.5R 线性变到 B；d ≥ 2R → B。
 * R＝0 → B；d < 0（子凸出父）→ null（不动）。最大是子元件短边的一半。
 */
export function targetRadius({ R, d, B, shortSide }) {
  if (!(d >= 0)) return null;
  let r;
  if (R <= 0) r = B;
  else if (d <= 0.5 * R) r = R - d;
  else if (d <= 1.25 * R) r = 0.5 * R;
  else if (d < 2 * R) r = 0.5 * R + (B - 0.5 * R) * ((d - 1.25 * R) / (0.75 * R));
  else r = B;
  const cap = shortSide / 2;
  return Math.min(r, cap);
}

/** 四舍五入到 0.5px（写进 CSS 的值）。 */
export function roundHalf(x) {
  return Math.round(x * 2) / 2;
}

/**
 * 本来就是胶囊、圆形 → 维持（裁定 9）：CSS 写 50% 或 999px，或现在的 r ≥ 短边一半－0.5px。
 * declared：CSS 写的原字串（例如 '999px'、'50%'、'12px'）。
 */
export function isPillOrCircle({ r, width, height, declared = '' }) {
  if (/(^|\s)(50%|999px)(\s|$)/.test(String(declared).trim())) return true;
  const half = Math.min(width, height) / 2;
  return r >= half - 0.5;
}
