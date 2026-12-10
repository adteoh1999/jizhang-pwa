// Task 17c-2 第 2 题（用户 2026-12-10 选 A；主控 19:42 裁定）＋修正第 1 轮（主控 21:28：所有共用标题列的面板都要过）：
// 共用面板标题列（.modal-sheet-title、两边按钮 .modal-sheet-action）的字放大到上限就不再放大。
// 上限 25px＝无头 Chrome 量 320 宽、所有用 openSheet 的面板（6 处呼叫、10 种标题：记一笔／编辑、新增一张／编辑、新增分类／编辑分类、
// 新增关键词／编辑关键词、新增邀请码、邀请码已生成）标题与按钮都一行、按钮框不叠到标题的字、字不超出按钮框、在画面内、点按 ≥ 44 的最大整数
// （卡在「邀请码已生成」：26 时「完成」变两行；量测 t17c-smoke/out/t17cv2-sheetall-search.json）。所有宽度同一个值。
// ★ 改任何面板标题、按钮文字都要重量（新增用 openSheet 的面板也是）：最后一条测试锁「呼叫处清单、标题最长 6 字、按钮最长 2 字」，
//   超过量测时的字数会红；字数没变但换了字（例如换成更宽的字）测试不会红，一样要重量。
// 依据写在 CSS 注释：本机 HIG 语料 typography.md「Prioritize important content when responding to text-size changes」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { css, blockAfter } from './helpers/css-tokens.js';

const CAP = 25;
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

// 读原始码取各面板的标题、按钮文字：只认三种写法——'字'、条件 ? '字' : '字'、T.键（同档 T 表里 `  键: '字',`）；
// 别的写法（变数、样板字串）直接红，不会悄悄漏掉
function texts(src, expr, where) {
  if (/^'[^'\\]*'$/.test(expr) || /^\w+ \? '[^'\\]*' : '[^'\\]*'$/.test(expr)) return [...expr.matchAll(/'([^'\\]*)'/g)].map((m) => m[1]);
  const k = /^T\.(\w+)$/.exec(expr);
  assert.ok(k, `${where}：「${expr}」不是写死的字，没法自动核对 → 重量后再改这条测试`);
  const v = new RegExp(`\\n {2}${k[1]}: '([^'\\\\]*)',\\n`).exec(src);
  assert.ok(v, `${where}：同档找不到 T.${k[1]} 的字`);
  return [v[1]];
}

test(`改标题、按钮文字要重量（修正第 1 轮 Minor 4）：用 openSheet 的面板只有量过的 6 处；标题最长 6 字、按钮最长 2 字（量 ${CAP}px 时的最长：「邀请码已生成」，「取消」「储存」「生成」「完成」）`, () => {
  const root = new URL('../js/', import.meta.url);
  const calls = [];
  for (const rel of readdirSync(root, { recursive: true }).filter((p) => p.endsWith('.js')).sort()) {
    if (rel === 'ui/sheet.js') continue;     // openSheet 本身
    const src = readFileSync(new URL(rel, root), 'utf8');
    for (let i = src.indexOf('openSheet('); i >= 0; i = src.indexOf('openSheet(', i + 1)) {
      const where = `js/${rel}:${src.slice(0, i).split('\n').length}`;
      assert.equal(src.slice(i, i + 'openSheet({\n'.length), 'openSheet({\n', `${where}：要写成 openSheet({ 换行（才读得到标题、按钮）`);
      const end = src.indexOf('\n  });', i);
      assert.ok(end > i, `${where}：找不到呼叫结尾`);
      const block = src.slice(i, end);
      const title = /\n {4}title: (.+),\n/.exec(block);
      assert.ok(title, `${where}：找不到 title`);
      const labels = [];
      for (const side of ['leftAction', 'rightAction']) {
        const m = new RegExp(`\\n {4}${side}: \\{ label: ([^,]+),`).exec(block);
        if (m) labels.push(...texts(src, m[1], `${where} ${side}`));
        else assert.doesNotMatch(block, new RegExp(`\\n {4}${side}\\b`), `${where}：${side} 要写成 { label: …, … }`);
      }
      calls.push({ where, titles: texts(src, title[1], `${where} title`), labels });
    }
  }
  assert.deepEqual(calls.map((c) => c.where.replace(/:\d+$/, '')),
    ['js/ui/card-sheet.js', 'js/ui/categories-page.js', 'js/ui/entry-sheet.js', 'js/ui/invites-page.js', 'js/ui/invites-page.js', 'js/ui/keywords-page.js'],
    '用 openSheet 的面板变了（新增或拿掉）→ 重量所有面板、改封顶值与这份清单');
  const len = (s) => [...s].length;
  for (const c of calls) {
    for (const t of c.titles) assert.ok(len(t) <= 6, `${c.where}：标题「${t}」${len(t)} 字，超过量测时最长的 6 字 → 重量`);
    for (const l of c.labels) assert.ok(len(l) <= 2, `${c.where}：按钮「${l}」${len(l)} 字，超过量测时最长的 2 字 → 重量`);
  }
  assert.equal(Math.max(...calls.flatMap((c) => c.titles.map(len))), 6, '最长标题是量测时的 6 字（读到的字跟量测对得上）');
  assert.equal(calls.flatMap((c) => c.titles).length, 10, '10 种标题（新增、编辑各算一种）');
});
