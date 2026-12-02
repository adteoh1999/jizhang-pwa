// 对比度计算（共用）：从 tests/contrast.test.js 搬出来（改版 C Task 4），
// contrast.test.js、welcome-contrast.test.js 都从这里 import；之后的柠檬卡、导航岛最坏情况也用这里的 stackBg。
import assert from 'node:assert/strict';
import { light, attrDark } from './css-tokens.js';

export const tokens = { light, dark: { ...light, ...attrDark } };

/** token 名 → 最终的颜色字串（跟着 var(--x) 往下找，最多 10 层）。 */
export function resolve(theme, name, depth = 0) {
  const v = tokens[theme][name];
  assert.ok(v !== undefined && depth < 10, `token ${name} (${theme})`);
  const m = v.match(/^var\((--[\w-]+)\)$/);
  return m ? resolve(theme, m[1], depth + 1) : v;
}
/** '#RRGGBB'／'rgb(…)'／'rgba(…)' → { rgb: [r, g, b], a }。 */
export function parse(v) {
  let m = v.match(/^#([0-9a-f]{6})$/i);
  if (m) return { rgb: [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)), a: 1 };
  m = v.match(/^rgba?\(([^)]+)\)$/);
  assert.ok(m, `unparseable colour ${v}`);
  const p = m[1].split(',').map((x) => parseFloat(x));
  const a = p.length > 3 ? p[3] : 1;
  assert.ok(a >= 0 && a <= 1 && !/%/.test(m[1]), `alpha out of range in ${v}`);
  return { rgb: p.slice(0, 3), a };
}
export const color = (theme, name) => parse(resolve(theme, name));
export const over = (bg, rgb, a) => bg.map((c, i) => rgb[i] * a + c * (1 - a)); // 半透明叠到底上
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
/** 两个不透明 rgb 的对比度（WCAG）。 */
export function ratio(x, y) {
  const [a, b] = [lum(x), lum(y)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
/** 前景（可半透明，parse 的结果）叠在不透明底 rgb 上的对比度。 */
export function contrast(fg, bg) {
  return ratio(over(bg, fg.rgb, fg.a), bg);
}
/** [最底的不透明 token, 往上叠的半透明 token…] → 叠完的 rgb。 */
export function stackBg(theme, [base, ...layers]) {
  const b = color(theme, base);
  assert.equal(b.a, 1, `${base} must be opaque`);
  return layers.reduce((bg, n) => { const c = color(theme, n); return over(bg, c.rgb, c.a); }, b.rgb);
}
