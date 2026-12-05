// 改版 C Task 20-4 ⑨：增加对比度下「金额没填就储存」的错误框整个变红（用户 2026-12-05「要，整个边框变红。」）。
// 增加对比度时金额卡有一圈墨色实线 border（.entry-card, .entry-amount-row, .segmented { border: 1px solid var(--ink-2) }），
// 错误时原本只在里面加一圈红 inset，墨线贴着红线、红色不显眼。改成错误时外圈 border 也是红的（border-color: var(--red)）＋里面那圈红 inset 照旧
// → 看起来是一个 2px 的红框、看不到墨色边。一般模式（app.css 基础规则 inset 红＋浮起阴影）不变（entry-sheet-look.test.js 锁着）。
// 红色是非文字的边框：对记一笔面板底（.modal-sheet 的 --sky-top）与金额卡底（--drawer）浅深都要 ≥ 3。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css } from './helpers/css-tokens.js';
import { color, ratio, stackBg } from './helpers/contrast.js';

const HC = '@media (prefers-contrast: more)';
const ERR = '.entry-amount.has-error .entry-amount-row';
// 顶层区块（一般规则或 @media）
function topLevelBlocks(src) {
  const out = [];
  let depth = 0; let from = 0; let open = -1;
  for (let k = 0; k < src.length; k++) {
    const ch = src[k];
    if (ch === '{') { if (depth++ === 0) open = k; }
    else if (ch === '}') { if (--depth === 0) { out.push({ prelude: src.slice(from, open).trim(), body: src.slice(open + 1, k), open }); from = k + 1; } }
    else if (ch === ';' && depth === 0) from = k + 1;
  }
  return out;
}
const decls = (body) => [...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim().replace(/\s+/g, ' ')]);
const rulesIn = (b) => [...b.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: m[1].split(',').map((s) => s.trim()), d: decls(m[2]) }));
const hcRules = () => topLevelBlocks(css).filter((b) => b.prelude === HC).flatMap(rulesIn);

test('增加对比度＋金额错误：外圈 border 也换成红（border-color: var(--red)），里面那圈红 inset 照旧；只写这两个宣告', () => {
  const hits = hcRules().filter((r) => r.sels.includes(ERR));
  assert.equal(hits.length, 1, `增加对比度里 ${ERR} 要刚好一条（现在 ${hits.length} 条）`);
  assert.deepEqual(hits[0].sels, [ERR], '错误那条单独一条规则，不跟别的选择器合写');
  assert.deepEqual(hits[0].d, [['border-color', 'var(--red)'], ['box-shadow', 'inset 0 0 0 1px var(--red)']]);
});

test('墨色实线 border 那条是单一 class（0,1,0），错误那条（0,3,0）一定压得过（不靠顺序）', () => {
  const ink = hcRules().filter((r) => r.sels.includes('.entry-amount-row') && r.d.some(([k]) => /^border/.test(k)));
  assert.equal(ink.length, 1, `增加对比度里给金额卡画 border 的规则要刚好一条（现在 ${ink.length} 条）`);
  assert.ok(ink[0].d.some(([k, v]) => k === 'border' && v === '1px solid var(--ink-2)'), JSON.stringify(ink[0].d));
  // 别的增加对比度规则不另外改金额卡的 border（例如错误时又写回墨色）
  const others = hcRules().filter((r) => r.sels.some((s) => /\.entry-amount-row\b/.test(s)) && r.d.some(([k]) => /^border/.test(k)));
  assert.deepEqual(others.map((r) => r.sels.join(', ')), ['.entry-card, .entry-amount-row, .segmented', ERR]);
});

test('红框对记一笔面板底（--sky-top）与金额卡底（--drawer）：浅深都 ≥ 3（非文字对比）', () => {
  for (const theme of ['light', 'dark']) {
    const red = color(theme, '--red');
    assert.equal(red.a, 1, `--red（${theme}）要不透明`);
    for (const bg of ['--sky-top', '--drawer']) {
      const r = ratio(red.rgb, stackBg(theme, [bg]));
      assert.ok(r >= 3, `${theme} --red 对 ${bg}：${r.toFixed(2)}`);
    }
  }
});
