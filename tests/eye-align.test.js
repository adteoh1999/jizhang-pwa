// 改版 C Task 20-3 R3-4：大字级时柠檬卡的眼睛跟「本月结余」那一行一起放大（主控裁定 task-20-rulings.md R3-4）。
// 几何：卡片上内距 22（px，不跟字级）；标签行高 calc(1rem * 20 / 17)；眼睛 44×44、absolute，top 从卡片内距外缘（卡顶）算。
// 眼睛中心＝top＋22；标签第一行中线＝22＋行高÷2 → top 要＝行高÷2＝calc(1rem * 10 / 17)，17px 时刚好 10（同样品 v3，画面不变）。
// 原本 top 写死 10px：23px 时眼睛比标签中线高 3.5、33px 时高 9.4（tmp/t20-3/out/t203-bigtype-measure0-summary.txt）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css } from './helpers/css-tokens.js';

// 所有规则（含 @media 里面的）：{ sel, body, depth }
const rules = () => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => {
  const at = m.index + m[0].indexOf(m[1].trim());
  const before = css.slice(0, at);
  const depth = (before.match(/\{/g) || []).length - (before.match(/\}/g) || []).length;
  return { sel: m[1].trim(), body: m[2], depth };
});
const parts = (sel) => sel.split(',').map((s) => s.trim());
const where = (r) => `${r.sel} @${r.depth}`;
// 某个属性的所有值（top 不会对到 padding-top、border-top）
const decls = (body, prop) => [...body.matchAll(new RegExp(`(?<![\\w-])${prop}\\s*:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim());
const only = (sel) => {
  const r = rules().filter((x) => x.sel === sel && x.depth === 0);
  assert.equal(r.length, 1, `${sel} 最外层要刚好一条（现在 ${r.length} 条）`);
  return r[0];
};
// 长度 → 根字级 fs 时的 px。只认这三种写法，其他写法直接让测试红（免得算错还以为对）
function px(v, fs) {
  let m;
  if ((m = v.match(/^(-?\d+(?:\.\d+)?)px$/))) return Number(m[1]);
  if ((m = v.match(/^(-?\d+(?:\.\d+)?)rem$/))) return Number(m[1]) * fs;
  if ((m = v.match(/^calc\(1rem \* (\d+(?:\.\d+)?) \/ (\d+(?:\.\d+)?)\)$/))) return (fs * Number(m[1])) / Number(m[2]);
  throw new Error(`看不懂的长度：${v}`);
}

test('眼睛 top 用跟标签行高同一条 rem 算式（1rem × 10 ÷ 17＝行高的一半），17px 时算出来刚好 10（同样品 v3）', () => {
  const eye = only('.home-card > .home-eye');
  assert.deepEqual(decls(eye.body, 'top'), ['calc(1rem * 10 / 17)']);
  assert.equal(px(decls(eye.body, 'top')[0], 17), 10);
  assert.deepEqual(decls(only('.home-card-label').body, 'line-height'), ['calc(1rem * 20 / 17)']);
});

test('眼睛中心＝「本月结余」第一行中线：根字级 17／19／23／28／33px 都对', () => {
  const card = only('.home-card');
  const eye = only('.home-card > .home-eye');
  const label = only('.home-card-label');
  const pad = decls(card.body, 'padding');
  assert.equal(pad.length, 1, '.home-card 的 padding 写一次');
  const padTop = pad[0].split(/\s+/)[0];   // padding: 22px 24px → 上 22
  assert.deepEqual(decls(eye.body, 'position'), ['absolute']);
  // 标签自己没有外距／上内距（第一行从卡片内距下缘开始）
  assert.deepEqual(['margin', 'margin-top', 'padding', 'padding-top'].flatMap((p) => decls(label.body, p)), []);
  for (const fs of [17, 19, 23, 28, 33]) {
    const eyeMid = px(decls(eye.body, 'top')[0], fs) + px(decls(eye.body, 'height')[0], fs) / 2;
    const lineMid = px(padTop, fs) + px(decls(label.body, 'line-height')[0], fs) / 2;
    assert.ok(Math.abs(eyeMid - lineMid) < 1e-9, `${fs}px：眼睛中心 ${eyeMid}、标签第一行中线 ${lineMid}`);
  }
});

test('别的规则（含 @media：窄屏、深色、增加对比度、减少动态效果）不另外改眼睛位置与高度、卡片上内距、标签行高与字级', () => {
  const touch = (part, props) => rules().filter((r) => parts(r.sel).includes(part) && props.some((p) => decls(r.body, p).length)).map(where);
  assert.deepEqual(touch('.home-card > .home-eye', ['top', 'inset', 'height', 'position', 'margin', 'margin-top']), ['.home-card > .home-eye @0']);
  assert.deepEqual(touch('.home-card', ['padding', 'padding-top', 'padding-block', 'padding-block-start']), ['.home-card @0']);
  assert.deepEqual(touch('.home-card-label', ['line-height', 'font', 'font-size', 'margin', 'margin-top', 'padding', 'padding-top']), ['.home-card-label @0']);
});
