// 改版 C Task 20-4 ⑬：记一笔后柠檬卡右上飘出的「−RM x」跟眼睛一样跟着字级移动（用户 2026-12-05「要，跟眼睛一样跟着字级移动。」）。
// 几何（同 eye-align.test.js）：卡片上内距 22（px，不跟字级）；标签行高 calc(1rem * 20 / 17)；飘字 absolute，top 从卡顶算；
// 飘字一行＝--font-headline 的行高 1.294 倍字级（17px 时 22）。
// 飘字中线＝top＋飘字行高÷2；标签第一行中线＝22＋标签行高÷2 → top＝22px＋标签行高一半（1rem × 10 ÷ 17）−飘字行高一半（1rem × 11 ÷ 17），
// 17px 时算出来照旧 21。原本写死 21px：字越大飘字中线越往下偏（公式：23／28／33px 低 0.35／0.65／0.94px）。
// right 60 照旧（眼睛右距 12＋44 宽再空 4）。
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
const decls = (body, prop) => [...body.matchAll(new RegExp(`(?<![\\w-])${prop}\\s*:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim());
const only = (sel) => {
  const r = rules().filter((x) => x.sel === sel && x.depth === 0);
  assert.equal(r.length, 1, `${sel} 最外层要刚好一条（现在 ${r.length} 条）`);
  return r[0];
};
// 长度 → 根字级 fs 时的 px。只认：Npx、calc(1rem * a / b)、calc( 用 + − 连起来的「Npx」与「1rem * a / b」)；其他写法直接让测试红
function px(v, fs) {
  let m;
  if ((m = v.match(/^(-?\d+(?:\.\d+)?)px$/))) return Number(m[1]);
  if ((m = v.match(/^calc\((.+)\)$/))) {
    const terms = m[1].split(/\s+([+-])\s+/);
    let sum = 0;
    let sign = 1;
    terms.forEach((t, i) => {
      if (i % 2 === 1) { sign = t === '+' ? 1 : -1; return; }
      let k;
      if ((k = t.match(/^(\d+(?:\.\d+)?)px$/))) sum += sign * Number(k[1]);
      else if ((k = t.match(/^1rem \* (\d+(?:\.\d+)?) \/ (\d+(?:\.\d+)?)$/))) sum += (sign * fs * Number(k[1])) / Number(k[2]);
      else throw new Error(`看不懂的算式项：${t}（${v}）`);
    });
    return sum;
  }
  throw new Error(`看不懂的长度：${v}`);
}
const FLOAT = '.home-card > .home-float';

test('飘字 top＝卡片上内距 22px＋标签行高一半（1rem × 10 ÷ 17）−飘字行高一半（1rem × 11 ÷ 17），17px 时算出来照旧 21；right 60 照旧', () => {
  const f = only(FLOAT);
  assert.deepEqual(decls(f.body, 'top'), ['calc(22px + 1rem * 10 / 17 - 1rem * 11 / 17)']);
  assert.equal(px(decls(f.body, 'top')[0], 17), 21);
  assert.deepEqual(decls(f.body, 'right'), ['60px']);
  assert.deepEqual(decls(f.body, 'position'), ['absolute']);
});

test('飘字中线＝「本月结余」第一行中线：根字级 17／19／23／28／33px 都对（差 < 0.01px）', () => {
  const card = only('.home-card');
  const f = only(FLOAT);
  const label = only('.home-card-label');
  const pad = decls(card.body, 'padding');
  assert.equal(pad.length, 1, '.home-card 的 padding 写一次');
  const padTop = pad[0].split(/\s+/)[0];
  // 飘字一行的高：font 用 --font-headline（「600 1rem/1.294 …」），飘字规则不另外写行高、字级
  assert.deepEqual(decls(f.body, 'font'), ['var(--font-headline)']);
  assert.deepEqual(['line-height', 'font-size'].flatMap((p) => decls(f.body, p)), []);
  const head = [...css.matchAll(/--font-headline\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.equal(head.length, 1, `--font-headline 只宣告一次（现在 ${head.length} 次）`);
  const hm = head[0].match(/^\d+ 1rem\/(\d+(?:\.\d+)?) /);
  assert.ok(hm, `--font-headline 要是「字重 1rem/行高倍数 字族」：${head[0]}`);
  const lhMul = Number(hm[1]);
  for (const fs of [17, 19, 23, 28, 33]) {
    const floatMid = px(decls(f.body, 'top')[0], fs) + (lhMul * fs) / 2;
    const lineMid = px(padTop, fs) + px(decls(label.body, 'line-height')[0], fs) / 2;
    assert.ok(Math.abs(floatMid - lineMid) < 0.01, `${fs}px：飘字中线 ${floatMid.toFixed(3)}、标签第一行中线 ${lineMid.toFixed(3)}`);
  }
});

test('别的规则（含 @media：窄屏、增加对比度、减少动态效果）不另外改飘字的位置、字型、行高', () => {
  const touch = (part, props) => rules().filter((r) => parts(r.sel).includes(part) && props.some((p) => decls(r.body, p).length)).map(where);
  assert.deepEqual(touch(FLOAT, ['top', 'inset', 'inset-block', 'inset-block-start', 'right', 'position', 'margin', 'margin-top', 'font', 'font-size', 'line-height', 'translate']), [`${FLOAT} @0`]);
  // 只写一条（规则选择器里别的地方也不另外选到飘字）
  const n = rules().filter((r) => /\.home-float\b/.test(r.sel)).map(where);
  assert.deepEqual(n, [`${FLOAT} @0`]);
});
