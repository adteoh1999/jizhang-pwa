// 改版 C Task 20-3 ㉑：删掉一笔后的提示条写出删了哪一笔（用户 2026-12-04 同意，HANDOFF ㉑；主控裁定 task-20-rulings.md R3-1）。
// 原句照 C 预览 docs/redesign-c/full/tp_pages.mjs:95「删掉了 午餐 RM 18.50」（样品 v3 没有这句，扫描 X10）。
// 格式「删掉了 <名> <金额>」，半角空格：
//   名＝备注去头尾空白后非空用备注，否则分类名，分类查不到用「未分类」（同首页账单列 js/ui/home.js fillRow）；
//   名字超过 12 个字（Array.from 数，emoji 算 1 个）截成前 12 个字＋「…」；
//   金额＝formatRM(amount_minor, { sign: 'none' })：收入也不加「+」，金额永远完整。
// 两处删除都用同一个纯函数：首页左滑（home.js deleteRow）、编辑面板（entry-sheet.js confirmDelete）。「撤销」照旧。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as toast from '../js/ui/toast.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, `找不到 ${to}`);
  return s.slice(a, b);
};
// 去掉行尾注释（前面要有空白，不会切到字串里的 https://）
const code = (s) => s.replace(/(^|\s)\/\/.*$/gm, '$1');

const text = (...a) => {
  assert.equal(typeof toast.deletedToastText, 'function', 'js/ui/toast.js 要汇出 deletedToastText(tx, cat)');
  return toast.deletedToastText(...a);
};
const tx = (o = {}) => ({ id: 't1', kind: 'expense', amount_minor: 1850, category_id: 'c1', note: '', ...o });
const meal = { id: 'c1', name: '餐饮', kind: 'expense' };

test('有备注用备注：「删掉了 午餐 RM 18.50」（C 预览原句，半角空格）', () => {
  assert.equal(text(tx({ note: '午餐' }), meal), '删掉了 午餐 RM 18.50');
});

test('备注去头尾空白；空的、只有空白、没有（null／undefined）都改用分类名', () => {
  assert.equal(text(tx({ note: '  午餐 \t' }), meal), '删掉了 午餐 RM 18.50');
  assert.equal(text(tx({ note: '' }), meal), '删掉了 餐饮 RM 18.50');
  assert.equal(text(tx({ note: ' \t ' }), meal), '删掉了 餐饮 RM 18.50');
  assert.equal(text(tx({ note: null }), meal), '删掉了 餐饮 RM 18.50');
  assert.equal(text(tx({ note: undefined }), meal), '删掉了 餐饮 RM 18.50');
});

test('分类查不到用「未分类」；已删除的分类照样用它的名字（同首页账单列）', () => {
  assert.equal(text(tx(), undefined), '删掉了 未分类 RM 18.50');
  assert.equal(text(tx(), null), '删掉了 未分类 RM 18.50');
  assert.equal(text(tx(), { id: 'c1', name: '咖啡', kind: 'expense', deleted: true }), '删掉了 咖啡 RM 18.50');
});

test('收入不加「+」：跟支出一样只写 RM 金额（formatRM sign none，千分位照旧）', () => {
  assert.equal(text(tx({ kind: 'income', amount_minor: 500000 }), { id: 'c9', name: '薪水', kind: 'income' }), '删掉了 薪水 RM 5,000.00');
  assert.equal(text(tx({ kind: 'income', amount_minor: 1 }), { id: 'c9', name: '薪水', kind: 'income' }), '删掉了 薪水 RM 0.01');
});

test('名字超过 12 个字截成前 12 个字＋「…」；刚好 12 个字不截；分类名太长也一样截', () => {
  assert.equal(text(tx({ note: '一二三四五六七八九十甲乙' }), meal), '删掉了 一二三四五六七八九十甲乙 RM 18.50');
  assert.equal(text(tx({ note: '一二三四五六七八九十甲乙丙' }), meal), '删掉了 一二三四五六七八九十甲乙… RM 18.50');
  assert.equal(text(tx({ note: 'Grab to KLCC for lunch' }), meal), '删掉了 Grab to KLCC… RM 18.50');
  assert.equal(text(tx(), { id: 'c2', name: '很长很长很长很长的分类名字啊', kind: 'expense' }), '删掉了 很长很长很长很长的分类名… RM 18.50');
});

test('用 Array.from 数字数：emoji 算 1 个（不会切成半个 emoji）', () => {
  assert.equal(text(tx({ note: '🍜🍜🍜🍜🍜🍜🍜🍜🍜🍜🍜🍜' }), meal), '删掉了 🍜🍜🍜🍜🍜🍜🍜🍜🍜🍜🍜🍜 RM 18.50');
  assert.equal(text(tx({ note: '早餐🍜🍜🍜🍜🍜🍜🍜🍜🍜🍜🍜' }), meal), '删掉了 早餐🍜🍜🍜🍜🍜🍜🍜🍜🍜🍜… RM 18.50');
  const out = text(tx({ note: '🍜'.repeat(20) }), meal);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(out), `不能留下半个 emoji：${out}`);
});

test('金额永远完整：最大金额也不截，长名字只截名字', () => {
  assert.equal(text(tx({ amount_minor: 9999999999, note: '一二三四五六七八九十甲乙丙丁' }), meal),
    '删掉了 一二三四五六七八九十甲乙… RM 99,999,999.99');
  assert.equal(text(tx({ amount_minor: 9999999, note: '午餐' }), meal), '删掉了 午餐 RM 99,999.99');
});

// ---------- 两处删除都换成新句子（只改 showToast 第一个参数；撤销照旧，home-month.test.js 的切片锚点不动） ----------
// 失败时只印短讯息（不把整份原始码印出来）
const has = (s, re, msg) => assert.ok(re.test(s), msg);
const hasNot = (s, re, msg) => assert.ok(!re.test(s), msg);

test('首页左滑删除：提示条用 deletedToastText（滑掉的那笔＋它的分类），在开始滑出之前就算好', () => {
  const home = src('js/ui/home.js');
  has(home, /\nimport \{ showToast, deletedToastText \} from '\.\/toast\.js';/, "home.js 要 import { showToast, deletedToastText } from './toast.js'");
  const del = code(slice(home, 'function deleteRow(rec) {', '\n  // ---------- 左滑手势'));
  const at = del.indexOf('deletedToastText(rec.tx, store.categoryById(rec.tx.category_id))');
  assert.ok(at >= 0, '要用 deletedToastText(rec.tx, store.categoryById(rec.tx.category_id))');
  const slid = del.indexOf('slideOut(rec.el)');
  assert.ok(slid > 0 && at < slid, '在开始滑出之前算好（用滑掉时看到的那笔）');
  has(del, /showToast\(msg, \{\s*actionLabel: '撤销',/, "deleteRow 要 showToast(msg, { actionLabel: '撤销', …");
  hasNot(del, /showToast\('已删除'/, "deleteRow 还有 showToast('已删除'");
});

test('编辑面板删除：提示条用 deletedToastText（打开面板时的那笔＋它的分类）', () => {
  const es = src('js/ui/entry-sheet.js');
  has(es, /\nimport \{ showToast, deletedToastText \} from '\.\/toast\.js';/, "entry-sheet.js 要 import { showToast, deletedToastText } from './toast.js'");
  const del = code(slice(es, 'async function confirmDelete()', '\n  // ---------- 打开'));
  has(del, /showToast\(deletedToastText\(tx, store\.categoryById\(tx\.category_id\)(?:, hiddenNow\(amountsHidden\))?\), \{\s*actionLabel: '撤销',/,
    "confirmDelete 要 showToast(deletedToastText(tx, store.categoryById(tx.category_id), hiddenNow(amountsHidden)), { actionLabel: '撤销', …");
  hasNot(del, /showToast\('已删除'/, "confirmDelete 还有 showToast('已删除'");
});

test('程式里不再有「已删除」提示条；app.js 的注释跟着改成新句子', () => {
  for (const f of ['js/ui/home.js', 'js/ui/entry-sheet.js', 'js/app.js']) {
    hasNot(src(f), /showToast\(\s*'已删除'/, `${f} 还有 showToast('已删除'`);
  }
  const app = src('js/app.js');
  hasNot(app, /「已删除 · 撤销」/, 'app.js 注释还写「已删除 · 撤销」');
  has(app, /「删掉了 午餐 RM 18\.50 · 撤销」/, 'app.js 注释要改成「删掉了 午餐 RM 18.50 · 撤销」');
});

// ---------- 第一批 Task 6a（整理清单二-6，用户 12-13 答 C1）：截出来的前 12 个字尾巴是空白时，「…」前面不留空白 ----------
test('截名字：第 12 个字是空格时「…」前面不留空格', () => {
  assert.equal(text({ note: '一二三四五六七八九十一 abc', amount_minor: 100 }, null), '删掉了 一二三四五六七八九十一… RM 1.00');
});

test('截名字：截出来的尾巴有好几个空白（第 10–12 个字都是空白，含 tab、全角空格）也全部去掉', () => {
  assert.equal(text({ note: '一二三四五六七八九   abc', amount_minor: 100 }, null), '删掉了 一二三四五六七八九… RM 1.00');
  assert.equal(text({ note: '一二三四五六七八九 \t abc', amount_minor: 100 }, null), '删掉了 一二三四五六七八九… RM 1.00');
  const ideo = String.fromCodePoint(0x3000); // 全角空格（不直接写进原始码，免得看不见）
  assert.equal(text({ note: `一二三四五六七八九${ideo}${ideo}${ideo}abc`, amount_minor: 100 }, null), '删掉了 一二三四五六七八九… RM 1.00');
  // 分类名太长、第 12 个字是空格也一样（'Fake Teh Ah ' 刚好 12 个字）
  assert.equal(Array.from('Fake Teh Ah ').length, 12);
  assert.equal(text({ note: '', amount_minor: 100 }, { id: 'c3', name: 'Fake Teh Ah Bcd', kind: 'expense' }), '删掉了 Fake Teh Ah… RM 1.00');
});

// ---------- 第一批 Task 6e（圆环眼睛设计二；用户答 C3＋12-13 补充）：眼睛关着时提示条的金额也藏成「RM ••••」 ----------
// 第 3 个参数 hidden（呼叫端在出提示条那一刻看眼睛）；截名字规则不变。遮住的字跟首页 `RM ${MASK}` 同值，
// toast.js 是底层档，不 import home.js、cards-view.js，自己放一份常数（HIDDEN_AMOUNT），这里比对它。
test('眼睛关着（第 3 个参数 true）：金额换成「RM ••••」，名字照旧', () => {
  assert.equal(text({ note: '午餐', amount_minor: 1850, kind: 'expense' }, null, true), '删掉了 午餐 RM ••••');
  // 收入也一样（不带「+」，看不出收入还是支出）
  assert.equal(text(tx({ kind: 'income', amount_minor: 500000, note: '' }), { id: 'c9', name: '薪水', kind: 'income' }, true), '删掉了 薪水 RM ••••');
  // false 跟不给一样（照旧完整金额）
  assert.equal(text(tx({ note: '午餐' }), meal, false), '删掉了 午餐 RM 18.50');
});

test('眼睛关着：名字超过 12 个字照样截（截完去尾巴空白）＋金额遮住', () => {
  assert.equal(text({ note: '一二三四五六七八九十一 abc', amount_minor: 100 }, null, true), '删掉了 一二三四五六七八九十一… RM ••••');
  assert.equal(text(tx({ amount_minor: 9999999999, note: '一二三四五六七八九十甲乙丙丁' }), meal, true), '删掉了 一二三四五六七八九十甲乙… RM ••••');
});

test('眼睛关着：没有备注用分类名、分类查不到用「未分类」', () => {
  assert.equal(text(tx({ note: '' }), meal, true), '删掉了 餐饮 RM ••••');
  assert.equal(text(tx({ note: ' \t ' }), null, true), '删掉了 未分类 RM ••••');
});

test('toast.js 的遮住常数 HIDDEN_AMOUNT 等于首页的 `RM ${MASK}`；toast.js 不 import home.js、cards-view.js', async () => {
  const home = await import('../js/ui/home.js');
  assert.equal(typeof home.MASK, 'string', 'home.js 要汇出 MASK');
  assert.equal(toast.HIDDEN_AMOUNT, `RM ${home.MASK}`, 'toast.js 要汇出 HIDDEN_AMOUNT，跟首页的 `RM ${MASK}` 同值');
  assert.equal(text(tx({ note: '午餐' }), meal, true), `删掉了 午餐 ${toast.HIDDEN_AMOUNT}`, '遮住时用的就是这个常数');
  // 先去 /* */、再去 // 注释，整档找：折成多行的 import、动态 import() 也抓得到；注释里提到 home.js 不算
  // （前提：toast.js 的字串里没有 // 与 /*）
  const t = code(src('js/ui/toast.js').replace(/\/\*[\s\S]*?\*\//g, ''));
  for (const w of ["import { h } from './dom.js';", 'export function deletedToastText(', 'export function showToast(']) {
    assert.ok(t.includes(w), `去注释后 toast.js 还读得到 ${w}（没被切空）`);
  }
  hasNot(t, /home\.js|cards-view\.js/, 'toast.js 不能引用 home.js、cards-view.js（底层档；含折成多行的 import、动态 import()）');
});

// ---------- 第一批 Task 6f（用户 12-14 答第 9 题）：编辑面板按「删除」的提示条也跟着眼睛藏金额 ----------
// openEntrySheet 多收 amountsHidden()（首页传 () => hidden）；面板关掉之后组句子那一刻才读（hiddenNow，照 card-pay.js 的写法：
// 没给＝不遮、读的时候丢错＝当藏着）。行为在 tests/entry-sheet-prefill.test.js 用假 DOM 真的按删除测，这里锁形状。
test('编辑面板删除：sheet.close() 之后才组句子，第 3 个参数是当下的眼睛 hiddenNow(amountsHidden)；只有一个 showToast', () => {
  const del = code(slice(src('js/ui/entry-sheet.js'), 'async function confirmDelete()', '\n  // ---------- 打开'));
  assert.equal(del.split('sheet.close();').length - 1, 1, 'confirmDelete 只关一次面板');
  assert.equal(del.split('showToast(').length - 1, 1, 'confirmDelete 只有一个 showToast');
  const iClose = del.indexOf('sheet.close();');
  const iToast = del.indexOf('showToast(deletedToastText(tx, store.categoryById(tx.category_id), hiddenNow(amountsHidden)), {');
  assert.ok(iToast >= 0, '提示条要带第 3 个参数 hiddenNow(amountsHidden)（出提示条那一刻的眼睛）');
  assert.ok(iToast > iClose, '句子在 sheet.close() 之后才组（不是开面板时、也不是按删除之前）');
});

test('entry-sheet.js 自己写 hiddenNow（不 import card-pay.js：编辑面板不依赖卡包模组）', () => {
  // 先去 /* */、再去 // 注释：注释里提到 card-pay.js 不算（前提：entry-sheet.js 的字串里没有 // 与 /*）
  const es = code(src('js/ui/entry-sheet.js').replace(/\/\*[\s\S]*?\*\//g, ''));
  for (const w of ["import { showToast, deletedToastText } from './toast.js';", 'export function openEntrySheet(', 'async function confirmDelete()']) {
    assert.ok(es.includes(w), `去注释后 entry-sheet.js 还读得到 ${w}（没被切空）`);
  }
  has(es, /\nfunction hiddenNow\(\w+\) \{/, 'entry-sheet.js 要有自己的 function hiddenNow(…)');
  hasNot(es, /card-pay\.js/, 'entry-sheet.js 不能引用 card-pay.js（card-pay.js 反过来 import entry-sheet.js）');
});
