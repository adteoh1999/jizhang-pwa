// 改版 C Task 20-2（主控裁定 R2-9；Task 12 审核 Minor 5）：走势图每个月的按钮按下时的底色改用 token（不写色号）。
// .trend-focus 的投影这次不动（留整条分支审核）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter } from './helpers/css-tokens.js';

test('走势图每月按钮按下：底色 var(--ink-tint)（浅深跟着 token），规则只有一条、只写底色', () => {
  const marker = '\n.trend-hit button:active {';
  assert.equal(css.split(marker).length - 1, 1, '.trend-hit button:active 要刚好一条');
  assert.match(blockAfter(css, marker), /^\s*background:\s*var\(--ink-tint\);\s*$/);
});
