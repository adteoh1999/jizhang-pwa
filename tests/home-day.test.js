// 首页账单只显示一天（用户 2026-12-22，样子 2）。日子怎么定在 tests/view-month.test.js，那排日子在 tests/day-strip.test.js；这里是首页接线
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyDayText, jumpDay } from '../js/ui/home.js';
import { stripComments } from './helpers/strip-comments.js';

const srcOf = (name) => stripComments(readFileSync(new URL(`../js/ui/${name}`, import.meta.url), 'utf8'));
const js = srcOf('home.js');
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

test('emptyDayText：今天一句，别的日子一律「就记在这天」（用户 2026-12-22：那排亮着哪天就记哪天）', () => {
  assert.deepEqual(emptyDayText('2026-12-22', '2026-12-22'), { title: '今天还没记账', sub: '点上面的「记一笔」就好' });
  assert.deepEqual(emptyDayText('2026-12-08', '2026-12-22'), { title: '这天还没记账', sub: '点上面的「记一笔」，就记在这天' });
});

test('空白提示：没有「那一天」（别的月份整个没账）写月份那句，其他写那一天那句——今天还没记账一律写今天那句', () => {
  const e = slice('function emptyState() {', '\n  }');
  assert.match(e, /const t = day === null \? emptyText\(view\.month, view\.cur\) : emptyDayText\(day, today\);/);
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

test('点一天：开着过了午夜、那格还写着「今天」→ 当成今天；已经在看的那天不做事；换日子 → 那排马上换 → 走 goMonth(0)（关滑开的列、淡出、错开进场都照旧）', () => {
  inOrder(slice('function pickDay(picked) {', '\n  }'),
    'const day = picked === today ? todayLocal() : picked;', 'if (day === viewMonth.getDay()) return;', "viewMonth.setDay(day, 'home');",
    'view = viewMonth.resolve(all);', 'paintDays(all);', 'goMonth(0);');
  assert.match(js, /const dayStrip = mountDayStrip\(\{ onPick: pickDay \}\);/);
});

test('那排日子：插在标题跟列表中间；每次画列表时更新（空的也要）；最晚能选的那天＝今天和最晚一笔账里比较晚的', () => {
  assert.match(js, /list\.before\(dayStrip\.element\);/);
  const p = slice('function paintDays(all) {', '\n  }');
  assert.match(p, /const have = new Set\(all\.map\(\(t\) => t\.occurred_on\)\);/);
  assert.match(p, /const last = \[\.\.\.have\]\.reduce\(\(a, b\) => \(b > a \? b : a\), today\);/);
  inOrder(p, 'const day = viewMonth.getDay();', 'entryDate = day === today ? null : day;', 'dayStrip.set({ month: view.month, today, day, last, have });');
  inOrder(slice('function render(', 'function setOffset('), 'const all = updateCard(reason);', 'paintDays(all);', 'if (monthTx.length === 0) {');
  assert.doesNotMatch(slice('function updateCard(', 'function paintCard('), /paintDays/, '卡片先画时那排不动，跟列表一起换');
});

test('记一笔的日期＝那排亮着的那天，不管是自己点的还是跳过去的（用户 2026-12-22）：跟那排同一次画好时记下；亮着今天、没有亮着 → null，面板用按下那一刻的今天；照旧同步打开（iPhone 才弹键盘）', () => {
  assert.match(js, /let entryDate = null;/);
  assert.equal(js.split(/\bentryDate = /).length - 1, 2, '只有一开始和 paintDays 会写它');
  assert.match(js, /on: \{ click: \(\) => \{ closeOpenRow\(\); openEntrySheet\(store, \{ onAddCategory, date: entryDate \}\); \} \}/);
  assert.doesNotMatch(js, /getPicked/);
});

test('离开超过 10 分钟再回来 → 回今天；记一笔面板开着就不动；没离开过、没超过也不动', () => {
  assert.match(js, /const AWAY_MS = 10 \* 60 \* 1000;/);
  assert.match(js, /let leftAt = Infinity;/);
  inOrder(js.slice(js.indexOf('let leftAt = Infinity;')),
    "document.addEventListener('visibilitychange', () => {", "if (document.visibilityState !== 'visible') { leftAt = Date.now(); return; }",
    'const long = Date.now() - leftAt > AWAY_MS;', 'leftAt = Infinity;', "if (!long || document.querySelector('.modal-sheet .entry, .modal-sheet.is-ai')) return;",
    "viewMonth.toToday('home');", "requestRender('wake');", '});');
  // 上面那个选择器真的对得到「记一笔」面板（改了 class 名，守门会悄悄失效）
  assert.match(srcOf('sheet.js'), /class: `modal-sheet\$\{/);
  assert.match(srcOf('ai-sheet.js'), /panel\.classList\.add\('is-ai'\);/);
  assert.match(srcOf('entry-sheet.js'), /h\('div', \{ class: 'entry' \},/);
});

test('列表上面那行一律写日期（上面那排已经写了今天、昨天）', () => {
  assert.match(js, /const label = formatDay\(g\.date, today\);/);
  assert.doesNotMatch(js, /formatDayHeader/);
});
