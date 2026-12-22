// 首页账单只显示一天（用户 2026-12-22，样子 2）。日子怎么定在 tests/view-month.test.js，那排日子在 tests/day-strip.test.js；这里是首页接线
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyDayText, jumpDay } from '../js/ui/home.js';
import { stripComments } from './helpers/strip-comments.js';

const js = stripComments(readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8'));
const slice = (from, to) => {
  const a = js.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  const b = js.indexOf(to, a + from.length);
  assert.ok(b > a, `找不到 ${to}`);
  return js.slice(a, b);
};
// 每一段都要有，而且照这个先后
const inOrder = (s, ...parts) => {
  let at = -1;
  for (const p of parts) {
    const i = s.indexOf(p, at + 1);
    assert.ok(i > at, `缺这句、或先后不对：${p}`);
    at = i;
  }
};

test('emptyDayText：今天／别的日子没记账各一句', () => {
  assert.deepEqual(emptyDayText('2026-12-22', '2026-12-22'), { title: '今天还没记账', sub: '点上面的「记一笔」开始记账' });
  assert.deepEqual(emptyDayText('2026-12-08', '2026-12-22'), { title: '这天还没记账', sub: '点上面的「记一笔」，就记在这天' });
});

test('空白提示：整个月没账（正在看今天、或没有那一天）写月份那句，其他写那一天那句', () => {
  const e = slice('function emptyState() {', '\n  }');
  assert.match(e, /const monthEmpty = !store\.transactions\(\)\.some\(\(t\) => monthOf\(t\.occurred_on\) === view\.month\);/);
  assert.match(e, /const t = monthEmpty && \(day === null \|\| day === today\) \? emptyText\(view\.month, view\.cur\) : emptyDayText\(day, today\);/);
});

test('jumpDay：最后一个找得到的那笔是哪一天；都找不到 → null', () => {
  const txs = [{ id: 'x', occurred_on: '2026-12-01' }, { id: 'y', occurred_on: '2026-10-05' }];
  assert.equal(jumpDay(['y', 'x'], txs), '2026-12-01');
  assert.equal(jumpDay(['x', null], txs), '2026-12-01', '没有按撤销（null）就看刚存的');
  assert.equal(jumpDay(['x', 'zzz'], txs), '2026-12-01');
  assert.equal(jumpDay([], txs), null);
});

test('存好一笔、撤销删除 → 列表跳到那一天：先换月份（set 会清掉日子）再换日子；撤销那笔优先；标记清掉之前就要读', () => {
  inOrder(slice('function jumpToSaved(reason) {', '\n  }'),
    'const day = jumpDay([...peekSaved(), peekUndo()], all);', 'clearUndo(plan.undoHit)',
    "if (plan.target) viewMonth.set(plan.target, 'home');", "if (day) viewMonth.setDay(day, 'home');", 'return plan.undoHit;');
});

test('点一天：同一天不做事（开着过了午夜、还没重画过：看起来是今天的那格其实是昨天，要换）；换日子 → 那排马上换 → 走 goMonth(0)（关滑开的列、淡出、错开进场都照旧）', () => {
  inOrder(slice('function pickDay(day) {', '\n  }'),
    'if (day === viewMonth.getDay() && todayLocal() === today) return;', "viewMonth.setDay(day, 'home');", 'view = viewMonth.resolve(all);', 'paintDays(all);', 'goMonth(0);');
  assert.match(js, /const dayStrip = mountDayStrip\(\{ onPick: pickDay \}\);/);
});

test('那排日子：插在标题跟列表中间；每次画列表时更新（空的也要）；最晚能选的那天＝今天和最晚一笔账里比较晚的', () => {
  assert.match(js, /list\.before\(dayStrip\.element\);/);
  const p = slice('function paintDays(all) {', '\n  }');
  assert.match(p, /const have = new Set\(all\.map\(\(t\) => t\.occurred_on\)\);/);
  assert.match(p, /const last = \[\.\.\.have\]\.reduce\(\(a, b\) => \(b > a \? b : a\), today\);/);
  assert.match(p, /dayStrip\.set\(\{ month: view\.month, today, day: viewMonth\.getDay\(\), last, have \}\);/);
  inOrder(slice('function render(', 'function setOffset('), 'const all = updateCard(reason);', 'paintDays(all);', 'if (monthTx.length === 0) {');
  assert.doesNotMatch(slice('function updateCard(', 'function paintCard('), /paintDays/, '卡片先画时那排不动，跟列表一起换');
});

test('记一笔的日期＝正在看的那天：按下时先核对日期（开着过了午夜、还没重画过，要用今天），照旧同步打开（iPhone 才弹键盘）', () => {
  inOrder(slice('function entryDate() {', '\n  }'),
    "if (todayLocal() !== today) requestRender('wake');", 'viewMonth.resolve(store.transactions());', 'return viewMonth.getDay();');
  assert.match(js, /on: \{ click: \(\) => \{ closeOpenRow\(\); openEntrySheet\(store, \{ onAddCategory, date: entryDate\(\) \}\); haptic\('light'\); \} \}/);
});
