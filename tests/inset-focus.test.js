// 改版 C Task 20-3：分组列焦点框（账本 :505 Task 15 Minor；主控裁定 task-20-rulings.md R3-5 甲案）。
// .inset-row:focus-visible 内缩 9（首尾列碰到卡片圆角 22，角才不会被切；settings-look.test.js 锁着、不动）套在所有列，
// 中间列不碰圆角、不用缩那么多：中间列另写一条内缩 2（同账单列 .home-row-content:focus-visible）。
// 首尾列照旧 −9（乙案「框跟着圆角」要 Safari 16.4、要改 settings-look，留整条分支审核）。分类页（li 包着）不动。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css } from './helpers/css-tokens.js';

const MID = '.inset-row:not(:first-child):not(:last-child):focus-visible';
// 所有规则（含 @media 里面的）：{ sel, body, at, depth }
const rules = () => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => {
  const at = m.index + m[0].indexOf(m[1].trim());
  const before = css.slice(0, at);
  const depth = (before.match(/\{/g) || []).length - (before.match(/\}/g) || []).length;
  return { sel: m[1].trim(), body: m[2], at, depth };
});

test('分组卡中间列焦点框内缩 2：只有一条、写在最外层、只写 outline-offset: -2px', () => {
  const r = rules().filter((x) => x.sel === MID);
  assert.equal(r.length, 1, `${MID} 要刚好一条（现在 ${r.length} 条）`);
  assert.equal(r[0].depth, 0, '写在最外层（不在 @media 里）');
  assert.equal(r[0].body.trim(), 'outline-offset: -2px;');
});

test('首尾列照旧内缩 9（基础规则一条、−9），中间列那条排在它后面', () => {
  const base = rules().filter((x) => x.sel === '.inset-row:focus-visible');
  assert.equal(base.length, 1);
  assert.match(base[0].body, /outline-offset:\s*-9px/);
  const mid = rules().find((x) => x.sel === MID);
  assert.ok(mid && mid.at > base[0].at, '中间列那条写在基础规则后面（同一处好找；优先度本来就比较高）');
});

test('其他地方的焦点框不受影响：分类页 .cat-row-main、.cat-row-delete 没有中间列例外', () => {
  const others = rules().filter((x) => /\.cat-row-(main|delete)[^,{]*:not\(:first-child\)/.test(x.sel));
  assert.deepEqual(others.map((x) => x.sel), []);
});
