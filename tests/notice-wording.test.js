// 第 6 件 Task 8b：「已连接 Telegram」通知信改字（设计 §9 第 3 题、附录 A；用户 12-11 15:1x 选「改服务器的信」）。
// 简报：.superpowers/sdd/2026-12-11-nav-theme/task-8b-brief.md。只改档、不部署（部署在 Task 14，先问用户）。
// - 照 tests/tg-link.test.js 的方式直接 import notice.ts（打包后的信由 tg-link、tg-login 的测试比）。
// - 信里提到的地方与按钮字，从 NOTICE_TEXT 的「」里取出来，再到 App 的资料里找：
//   「个人」→ app.js 的 TABS 有这一格（读原始码；app.js 在 Node 里不能直接 import）；
//   「解除 Telegram 连接」→ accountRows（PWA、已连接）有这一列，而且 meGroups 把它分到个人页的 Telegram 组。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NOTICE_TEXT } from '../supabase/functions/_shared/notice.ts';
import { accountRows, meGroups } from '../js/ui/settings.js';

const NEW_TEXT = '一个 Telegram 账号刚刚连接到你的记账账号。如果不是你本人操作，请打开记账 App，到「个人」页按「解除 Telegram 连接」。';

const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');

function between(src, start, end) {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `找不到起点 ${start}`);
  const j = src.indexOf(end, i + start.length);
  assert.ok(j > i, `找不到终点 ${end}`);
  return src.slice(i + start.length, j);
}

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

test('通知信：NOTICE_TEXT 是新句（逐字）', () => {
  assert.equal(NOTICE_TEXT, NEW_TEXT);
});

test('通知信：提到的地方「个人」与按钮字「解除 Telegram 连接」，都真的在 App 里——accountRows 有 label「解除 Telegram 连接」（settings.js 的 accountRows 资料），且 meGroups 把 tg-unlink 分到个人页的 telegram 组', () => {
  const quoted = [...NOTICE_TEXT.matchAll(/「([^」]+)」/g)].map((m) => m[1]);
  assert.deepEqual(quoted, ['个人', '解除 Telegram 连接']);
  const [place, button] = quoted;

  // 「个人」：app.js 的 TABS（去掉注释）有 id 'me'、label 就是这个字的一格
  const tabs = stripComments(between(app, 'const TABS = [', '];'));
  const me = tabs.match(/\{ id: 'me', label: '([^']*)'/);
  assert.ok(me, 'TABS 里找不到 id me');
  assert.equal(me[1], place);

  // 「解除 Telegram 连接」：PWA、已连接时 accountRows 刚好有一列是这个字，kind 是 tg-unlink
  const S = { email: 'ann@example.invalid' };
  const rows = accountRows(S, { platform: 'pwa', tg: { linked: true, label: '@zed' } });
  const unlink = rows.filter((r) => r.label === button);
  assert.equal(unlink.length, 1);
  assert.equal(unlink[0].kind, 'tg-unlink');

  // meGroups 把这一列分到个人页的 Telegram 组（不在账号组、不是登出）
  const g = meGroups(rows);
  assert.ok(g.telegram.includes(unlink[0]), 'tg-unlink 不在 telegram 组');
  assert.ok(!g.account.includes(unlink[0]));
  assert.notEqual(g.signout, unlink[0]);
});
