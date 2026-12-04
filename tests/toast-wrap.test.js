// 改版 C Task 20-3 ㉒：提示条里的长邮箱能断行（用户 2026-12-04 同意，HANDOFF ㉒；主控裁定 task-20-rulings.md R3-2）。
// .toast-message 是提示条（flex 列）的子项：flex 子项的最小宽预设是「内容的最小宽」，一整串没有空格的邮箱不能断，
// 字开到 23px 时 Telegram 登录后的提示会撑出提示条与画面。min-width: 0 让它可以比内容窄，overflow-wrap: anywhere 让长串在任何地方断。
// 只有放不下时才断：一般字级像素不变（改前改后同轮截图，证据在 docs/redesign-c/stage9/t20-3/）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter } from './helpers/css-tokens.js';

test('.toast-message：min-width 0＋overflow-wrap anywhere（长邮箱断行，不撑出提示条与画面）', () => {
  const b = blockAfter(css, '\n.toast-message {');
  assert.match(b, /(?:^|;)\s*min-width:\s*0;/, '要有 min-width: 0');
  assert.match(b, /(?:^|;)\s*overflow-wrap:\s*anywhere;/, '要有 overflow-wrap: anywhere');
});

test('.toast-message 其他照旧：flex 1、上下内距 6、字重 400；全档只有这一条规则', () => {
  const b = blockAfter(css, '\n.toast-message {');
  assert.match(b, /(?:^|;)\s*flex:\s*1;/);
  assert.match(b, /(?:^|;)\s*padding:\s*6px 0;/);
  assert.match(b, /(?:^|;)\s*font-weight:\s*400;/);
  const n = (css.match(/\.toast-message\b/g) || []).length;
  assert.equal(n, 1, `.toast-message 只该出现在一条规则（现在 ${n} 处）`);
});
