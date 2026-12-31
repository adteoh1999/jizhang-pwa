// Task 17c-2 第 2 题（用户 2026-12-10 选 A；主控 19:42 裁定）＋修正第 1 轮（主控 21:28：所有共用标题列的面板都要过）：
// 共用面板标题列（.modal-sheet-title、两边按钮 .modal-sheet-action）的字放大到上限就不再放大。
// 上限 25px＝无头 Chrome 量 320 宽、所有用 openSheet 的面板（6 处呼叫、10 种标题：记一笔／编辑、新增一张／编辑、新增分类／编辑分类、
// 新增关键词／编辑关键词、新增邀请码、邀请码已生成）打开时的标题与按钮都一行、按钮框不叠到标题的字、字不超出按钮框、在画面内、点按 ≥ 44 的最大整数
// （卡在「邀请码已生成」：26 时「完成」变两行；量测 t17c-smoke/out/t17cv2-sheetall-search.json）。所有宽度同一个值。
// 例外（修正第 2 轮实量，t17c-smoke/out/t17cv3-sheetall-gen25.json）：新增邀请码按「生成」后、等服务器回应那一小段，右钮暂时换成
//   「正在生成…」（invites-page.js:640 设、:645 换回）：320 宽字级 17 起两行（列高照旧 50）、28 起三行（列高 97），375 宽 28 起两行
//   （列高 64.7），430 宽都一行。任何 ≥ 24 的封顶都救不了它，不为它调小；邀请码的行为与字照旧（origin/main 就有）。
// ★ 改任何面板标题、按钮文字都要重量（新增用 openSheet 的面板也是，打开后才换的字也是）：倒数第 2 条测试锁「呼叫处清单、标题最长 6.5 字、
//   打开时按钮最长 2 字」，超过量测时的字数会红；字数没变但换了字（例如换成更宽的字）测试不会红，一样要重量。
//   12-22 加 Pocket（7 处、12 种标题；英文字母、空格算半个字）：最长变成「建一个 Pocket」6.5 字，320 宽、25px 实量宽 158，标题左右不留空才放得下、剩 2px
//   （.superpowers/sdd/2026-12-22-pocket/tools/tp_4a_shots.mjs「标题列一行、不叠」；「加入 Pocket」宽 134）。
//   12-24 加「AI 记账」（10 处、18 种标题）：3.5 字，320 宽、25px 实量标题 120–200、「完成」钮从 240 开始，都一行、不叠。
//   12-25 加「选银行」（12 处、20 种标题）：3 字，只有左边「取消」；320 宽、25px 实量一行、不叠。
//   12-31「AI 记账」变成整页：左边是 44 的返回图示、右边没有钮，标题一样 3.5 字；320 宽、25px 实量一行、不叠。
//   01-01 加「怎么分」（13 处、22 种标题）：3 字，右边「储存」或「完成」；320 宽、25px 实量一行、不叠。
//   最后一条测试锁「打开后改标题列字的地方」只有上面那两处例外，多出别的地方就红。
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

// 读原始码取各面板的标题、按钮文字：只认四种写法——'字'、条件 ? '字' : '字'、T.键（同档 T 表里 `  键: '字',`）、表[变数]（同档那张表的每个字都量）；
// 别的写法（变数、样板字串）直接红，不会悄悄漏掉
function texts(src, expr, where) {
  if (/^'[^'\\]*'$/.test(expr) || /^\w+ \? '[^'\\]*' : '[^'\\]*'$/.test(expr)) return [...expr.matchAll(/'([^'\\]*)'/g)].map((m) => m[1]);
  const table = /^([A-Z]+)\[\w+\]$/.exec(expr); // 整张表都量：const 名字 = { 键: '字', … };
  if (table) {
    const body = new RegExp(`\\nconst ${table[1]} = \\{([^{}]*)\\};\\n`).exec(src);
    assert.ok(body, `${where}：同档找不到 ${table[1]}`);
    return [...body[1].matchAll(/: '([^'\\]*)'/g)].map((m) => m[1]);
  }
  const k = /^T\.(\w+)$/.exec(expr);
  assert.ok(k, `${where}：「${expr}」不是写死的字，没法自动核对 → 重量后再改这条测试`);
  const v = new RegExp(`\\n {2}${k[1]}: '([^'\\\\]*)',\\n`).exec(src);
  assert.ok(v, `${where}：同档找不到 T.${k[1]} 的字`);
  return [v[1]];
}

test(`改标题、按钮文字要重量（修正第 1 轮 Minor 4）：用 openSheet 的面板只有量过的 13 处；标题最长 6.5 字（英文字母、空格算半个字）、打开时按钮最长 2 字（量 ${CAP}px 时的最长：「建一个 Pocket」，「取消」「储存」「生成」「完成」）`, () => {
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
    ['js/ui/ai-sheet.js', 'js/ui/bank-pick.js', 'js/ui/card-sheet.js', 'js/ui/categories-page.js', 'js/ui/entry-sheet.js', 'js/ui/invites-page.js', 'js/ui/invites-page.js', 'js/ui/keywords-page.js', 'js/ui/pay-sheet.js', 'js/ui/pocket-sheets.js', 'js/ui/pocket-sheets.js', 'js/ui/pocket-sheets.js', 'js/ui/pocket-split-sheet.js'],
    '用 openSheet 的面板变了（新增或拿掉）→ 重量所有面板、改封顶值与这份清单');
  const len = (s) => [...s].reduce((n, c) => n + (/[ -~]/.test(c) ? 0.5 : 1), 0);
  for (const c of calls) {
    for (const t of c.titles) assert.ok(len(t) <= 6.5, `${c.where}：标题「${t}」${len(t)} 字，超过量测时最长的 6.5 字 → 重量`);
    for (const l of c.labels) assert.ok(len(l) <= 2, `${c.where}：按钮「${l}」${len(l)} 字，超过量测时最长的 2 字 → 重量`);
  }
  assert.equal(Math.max(...calls.flatMap((c) => c.titles.map(len))), 6.5, '最长标题是量测时的 6.5 字（读到的字跟量测对得上）');
  assert.equal(calls.flatMap((c) => c.titles).length, 22, '22 种标题（新增、编辑各算一种；v4.9 多「开始新的一期」、v5.0 多「AI 记账」、v5.1 多「自动记账」、v5.2 多「选银行」、v6.1 多「怎么分」：改的、只能看的各一）');
});

// 修正第 2 轮（复审 Important、Minor）：面板打开之后才改标题列的字（例如邀请码按「生成」后右钮变「正在生成…」），上面那条读不到。
// 扫 js/ 下全部 .js（sheet.js 除外，先去掉注释）：
//  ① 提到 'modal-sheet-' 的（自己去找标题列的元件来改）一律不准；
//  ② 每个 leftButton／rightButton 都要写成 sheet.<左右>Button.<属性>：.disabled =、.setAttribute(、.removeAttribute( 不改字，准；
//     .textContent／.innerText／.innerHTML = <T.键> 是改字，要在下面的例外清单里（字照 T 表取，换字也会红）；
//     其他改字的写法（replaceChildren、append 等）与看不懂的用法（存进别的变数、别的属性）直接红。
// 例外清单＝量过、报告写了的：邀请码「正在生成…」等待中的暂时状态（invites-page.js:640 设、:645 换回；量测 t17c-smoke/out/t17cv3-sheetall-gen25.json）
const TEXT_WRITES_OK = [
  { file: 'js/ui/invites-page.js', side: 'rightButton', expr: 'T.generating', text: '正在生成…' },   // :640 按「生成」后
  { file: 'js/ui/invites-page.js', side: 'rightButton', expr: 'T.generate', text: '生成' },          // :645 结束后换回
];

test('面板打开之后改标题列的字（修正第 2 轮）：只准例外清单里的地方（邀请码「正在生成…」那两处），多出别的地方就红', () => {
  const root = new URL('../js/', import.meta.url);
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"])\/\/.*$/gm, '$1');
  const writes = [];
  const bad = [];
  for (const rel of readdirSync(root, { recursive: true }).filter((p) => p.endsWith('.js')).sort()) {
    if (rel === 'ui/sheet.js') continue;     // 建标题列的本身
    const raw = readFileSync(new URL(rel, root), 'utf8');
    const src = strip(raw);
    const file = `js/${rel}`;
    const lineOf = (i) => src.slice(0, i).split('\n').length;
    const at = src.indexOf('modal-sheet-');
    if (at >= 0) bad.push(`${file}:${lineOf(at)} 直接找标题列的元件（modal-sheet-…）`);
    for (const m of src.matchAll(/\b(leftButton|rightButton)\b/g)) {
      const where = `${file}:${lineOf(m.index)}`;
      const after = src.slice(m.index + m[1].length);
      if (!src.slice(0, m.index).endsWith('sheet.')) { bad.push(`${where} ${m[1]} 不是 sheet.${m[1]}.… 的写法`); continue; }
      if (/^\.disabled\s*=[^=]/.test(after) || /^\.(setAttribute|removeAttribute)\(/.test(after)) continue;
      const w = /^\.(textContent|innerText|innerHTML)\s*=\s*(T\.\w+);/.exec(after);
      if (w) { writes.push({ file, side: m[1], expr: w[2], text: texts(raw, w[2], where)[0], where }); continue; }
      bad.push(`${where} sheet.${m[1]} 的用法要重量或看不懂：${after.slice(0, 40).split('\n')[0]}`);
    }
  }
  assert.deepEqual(bad, [], '改了标题列的字要重量，量完把这里加进例外清单（看不懂的写法先改成上面准的写法）');
  assert.deepEqual(writes.map(({ where, ...x }) => x), TEXT_WRITES_OK,
    `改了标题列的字要重量，量完把这里加进例外清单：${writes.map((x) => `${x.where} ${x.side} = ${x.expr}「${x.text}」`).join('；')}`);
});
