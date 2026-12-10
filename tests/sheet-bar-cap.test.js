// Task 17c-2 第 2 题（用户 2026-12-10 选 A；主控 19:42 裁定）：共用面板标题列（.modal-sheet-title、「取消」「储存」.modal-sheet-action）
// 的字放大到上限就不再放大。上限 31px＝无头 Chrome 量 320 宽、根字级 53、三个面板（记一笔、新增一张、编辑）标题与两颗按钮都一行、
// 互不叠到的最大整数（32 时「新增一张」的「取消」「储存」变两行；量测 t17c-smoke/out/t17cv1-capsearch-w320.json）。所有宽度同一个值。
// 依据写在 CSS 注释：本机 HIG 语料 typography.md「Prioritize important content when responding to text-size changes」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, blockAfter } from './helpers/css-tokens.js';

const CAP = 31;
const raw = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
const decls = (body) => [...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]);

test(`标题与「取消」「储存」字级封顶 min(1rem, ${CAP}px)，写在 font 简写后面（才不会被简写盖回去）；预设字级 1rem＝17px 不受影响`, () => {
  for (const [sel, font] of [['.modal-sheet-title', 'var(--font-headline)'], ['.modal-sheet-action', 'var(--font-body)']]) {
    const d = decls(blockAfter(css, `\n${sel} {`));
    const iFont = d.findIndex(([k, v]) => k === 'font' && v === font);
    const iSize = d.findIndex(([k]) => k === 'font-size');
    assert.ok(iFont >= 0, `${sel} 照旧用 ${font}`);
    assert.ok(iSize >= 0, `${sel} 要有 font-size`);
    assert.equal(d[iSize][1], `min(1rem, ${CAP}px)`, sel);
    assert.ok(iSize > iFont, `${sel} 的 font-size 要写在 font 简写后面`);
    assert.equal(d.filter(([k]) => k === 'font-size').length, 1, `${sel} 只一个 font-size`);
  }
  assert.ok(CAP >= 17, '封顶不能小于预设字级 17px');
});

test('别的规则不准改标题列的字级（含 「储存」is-bold、:disabled、@media 里的）：选择器提到 .modal-sheet-title／.modal-sheet-action 的规则，只有那两条有 font／font-size', () => {
  const hits = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    if (!/\.modal-sheet-(title|action)\b/.test(sel)) continue;
    if (decls(m[2]).some(([k]) => k === 'font' || k === 'font-size')) hits.push(sel);
  }
  assert.deepEqual(hits.sort(), ['.modal-sheet-action', '.modal-sheet-title']);
});

test('CSS 注释写依据：.modal-sheet-title 前面那段注释引用 HIG Typography「Prioritize important content when responding to text-size changes」', () => {
  const at = raw.indexOf('\n.modal-sheet-title {');
  assert.ok(at >= 0);
  const end = raw.lastIndexOf('*/', at);
  const start = raw.lastIndexOf('/*', end);
  assert.ok(start >= 0 && end > start, '前面要有注释');
  assert.equal(raw.slice(end + 2, at).trim(), '', '注释要紧接在规则前面');
  const note = raw.slice(start, end);
  assert.match(note, /Prioritize important content when responding to text-size changes/);
  assert.match(note, new RegExp(`${CAP}px`), '注释写出封顶值');
});
