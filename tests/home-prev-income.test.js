// 第一批 Task 6d：首页圆环本月还没收入时按上个月收入算（圆环眼睛设计一；用户答 C2）。
// 首页在 mountHome 闭包里、Node 没有 DOM：纯函数（cardView、overNoteText）直接测，接线读原始码（照 home-ring.test.js 的做法）。
// home.js 用命名空间取：overNoteText 还没有时这档照样载入、在断言红（不是 import 错）。
// 字用户 12-14 定稿（小字「按上月」、读屏两句、「支出已超过上月收入」；第一批问题第 4 题）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as home from '../js/ui/home.js';
import { ringView } from '../js/ui/ring.js';
import { shiftMonth } from '../js/dates.js';

// 读原始码：先去 /* */ 与 // 注释（home.js 的字串里没有这两种符号），只在注释里提到不能过
const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, `找不到 ${to}`);
  return s.slice(a, b);
};
const HIDDEN_RING = { mode: 'hidden', fill: 0, big: '••%', small: '已花', label: '花费比例已隐藏' };

// ---------- 前提（第一批 6d 审核 A-m3）：上面去注释的写法（先整档去 /* */、再每行 // 之后全拿掉）只在
// home.js 的引号字串里没有 // 与 /* 时才对；字串里有的话会切掉程式码，下面的形状测试就不可信 ----------
// 逐字扫原始档：/* */ 与行尾注释跳过；'…'、"…"、`…` 里出现 // 或 /* 就算违规；反斜线跳过下一个字（同 tests/home-ring.test.js 的守卫，多查 /*）
test('前提：home.js 的引号字串里没有 // 或 /*（不然去注释写法要换）', () => {
  const raw = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  const bad = [];
  let q = null;        // 正在哪一种引号里（'、"、`）；null＝不在字串里
  let block = false;   // 在 /* */ 注释里
  raw.split('\n').forEach((line, n) => {
    for (let i = 0; i < line.length; i++) {
      const c = line[i], d = line[i + 1];
      if (block) { if (c === '*' && d === '/') { block = false; i++; } continue; }
      if (q) {
        if (c === '\\') { i++; continue; }
        if (c === q) { q = null; continue; }
        if (c === '/' && (d === '/' || d === '*')) { bad.push(`${n + 1}: ${line.trim().slice(0, 80)}`); q = null; break; }
        continue;
      }
      if (c === '/' && d === '/') break;   // 行尾注释：这行后面都不是程式码
      if (c === '/' && d === '*') { block = true; i++; continue; }
      if (c === "'" || c === '"' || c === '`') q = c;
    }
    // ' 与 " 一定在同一行结束；没结束代表扫错了（例如出现正则字面量），宁可红也不要空过
    if (q === "'" || q === '"') { bad.push(`${n + 1}（引号没在这行结束，扫不了）: ${line.trim().slice(0, 80)}`); q = null; }
  });
  assert.deepEqual(bad, [], '去注释写法要换：home.js 的引号字串里有 // 或 /*');
  assert.equal(q, null, '去注释写法要换：档尾还在字串里');
  assert.equal(block, false, '去注释写法要换：档尾还在 /* */ 注释里');
});

// ---------- 纯函数 ----------
test('cardView：从 s.prevIncome 读上个月收入交给圆环（签名不变）', () => {
  const s = { income: 0, expense: 3500, balance: -3500, prevIncome: 10000 };
  assert.equal(home.cardView(s, false).ring.base, 'prev');
  assert.deepEqual(home.cardView(s, false).ring,
    { mode: 'ratio', fill: 0.35, big: '35%', small: '按上月', base: 'prev', label: '本月还没有收入，按上个月收入算，已花掉 35%' });
  assert.deepEqual(home.cardView({ ...s, expense: 12000, balance: -12000 }, false).ring,
    { mode: 'over', fill: 1, big: '120%', small: '超支', base: 'prev', label: '本月还没有收入，支出已超过上个月收入' });
  assert.deepEqual(home.cardView(s, true).ring, HIDDEN_RING, '隐藏金额：照旧是固定的隐藏圆环');
});

test('cardView：没有 prevIncome 栏位（以前的月份）→ 跟原本一样；prevIncome 只影响圆环', () => {
  // 照 home-format.test.js:164-169 的写法：整个 ring 物件逐字比（没有 base）
  assert.deepEqual(home.cardView({ balance: -3500, income: 0, expense: 3500 }, false).ring,
    { mode: 'zero', fill: 0, big: '—', small: '还没收入', label: '本月还没有收入' });
  assert.deepEqual(home.cardView({ balance: 3200, income: 10000, expense: 6800 }, false).ring,
    { mode: 'ratio', fill: 0.68, big: '68%', small: '已花', label: '已花掉收入的 68%' });
  assert.deepEqual(home.cardView({ balance: -500, income: 100, expense: 600 }, false).ring,
    { mode: 'over', fill: 1, big: '600%', small: '超支', label: '支出已超过收入' });
  assert.deepEqual(home.cardView({ balance: -500, income: 0, expense: 500 }, false, '11 月').ring,
    { mode: 'zero', fill: 0, big: '—', small: '还没收入', label: '11 月还没有收入' });
  const base = { balance: -3500, income: 0, expense: 3500 };
  assert.deepEqual(home.cardView({ ...base, prevIncome: 0 }, false), home.cardView(base, false), 'prevIncome 0 当没有');
  const { ring: r1, ...rest1 } = home.cardView({ ...base, prevIncome: 10000 }, false);
  const { ring: r0, ...rest0 } = home.cardView(base, false);
  assert.deepEqual(rest1, rest0, '结余、收入、支出那几格不受 prevIncome 影响');
  assert.notDeepEqual(r1, r0);
});

test('overNoteText：按上月 →「支出已超过上月收入」，否则「支出已超过收入」', () => {
  assert.equal(typeof home.overNoteText, 'function', 'home.js 要汇出 overNoteText');
  assert.equal(home.overNoteText({ base: 'prev' }), '支出已超过上月收入');
  assert.equal(home.overNoteText({ mode: 'over' }), '支出已超过收入');
  assert.equal(home.overNoteText(ringView(0, 12000, false, '本月', 10000)), '支出已超过上月收入');
  assert.equal(home.overNoteText(ringView(100000, 107000, false)), '支出已超过收入', '跟骨架上一开始写的字一样');
});

test('6g：本月有收入但不到上个月一半也按上月；小字「按上月」、卡上「支出已超过上月收入」照旧；上个月不到 RM 100 照以前', () => {
  const s = { income: 3000, expense: 3500, balance: -500, prevIncome: 10000 };
  assert.equal(home.cardView(s, false).ring.base, 'prev');
  assert.equal(home.cardView(s, false).ring.small, '按上月');
  const over = home.cardView({ ...s, expense: 12000, balance: -9000 }, false).ring;
  assert.equal(over.mode, 'over');
  assert.equal(over.base, 'prev');
  assert.equal(home.overNoteText(over), '支出已超过上月收入');
  // 上个月不到 RM 100（9999 仙）：本月 0 照旧「还没收入」；本月有收入照本月算、卡上照旧「支出已超过收入」
  assert.deepEqual(home.cardView({ income: 0, expense: 3500, balance: -3500, prevIncome: 9999 }, false).ring,
    { mode: 'zero', fill: 0, big: '—', small: '还没收入', label: '本月还没有收入' });
  const low = home.cardView({ income: 3000, expense: 12000, balance: -9000, prevIncome: 9999 }, false).ring;
  assert.equal(low.base, undefined);
  assert.equal(home.overNoteText(low), '支出已超过收入');
});

test('跨年：本月 2027-01 的上个月是 2026-12（现成的 shiftMonth，护栏）', () => {
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
});

// ---------- home.js 形状 ----------
test('updateCard：lastSummary 那行原样；之后只在看本月时把上个月收入放进 lastSummary.prevIncome，放好才画卡片', () => {
  const uc = slice(js, 'function updateCard(reason) {', 'function paintCard(anim = false) {');
  const iSum = uc.indexOf('lastSummary = summarizeMonth(all, view.month);');
  assert.ok(iSum >= 0, 'lastSummary 那行原样');
  assert.equal(uc.split('shiftMonth(view.month, -1)').length - 1, 1, '上个月只算一次');
  const m = uc.match(/if \(view\.month === view\.cur\)\s*\{?\s*lastSummary\.prevIncome = summarizeMonth\(all, shiftMonth\(view\.month, -1\)\)\.income;/);
  assert.ok(m, '只在看本月（view.month === view.cur）时把上个月收入放进 lastSummary.prevIncome');
  assert.ok(m.index > iSum, '在 lastSummary 算好之后');
  const iPaint = uc.indexOf('paintCard(anim && !cardMoved);');
  assert.ok(iPaint > m.index, '放好才画卡片');
  assert.equal(js.split('prevIncome =').length - 1, 1, 'prevIncome 只在这里写');
});

test('卡上超支那行：字来自 overNoteText(v.ring)（跟圆环同一个 v），只有 paintCard 这一处改字', () => {
  const pc = slice(js, 'function paintCard(anim = false) {', 'function setHidden(next) {');
  const iView = pc.indexOf('const v = cardView(lastSummary, hidden, cardWord);');
  assert.ok(iView >= 0, 'paintCard 有 v');
  const iText = pc.indexOf('overNote.textContent = overNoteText(v.ring);');
  assert.ok(iText > iView, '用同一个 v 的圆环决定字');
  assert.equal(js.split('overNote.textContent').length - 1, 1, '只有这一处改字');
});
