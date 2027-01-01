// 3f：说明页（隐私说明）与设置页接线（用户 2026-11-28 定稿文案）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { INFO_PAGES } from '../js/ui/info-page.js';
import { FOCUSABLE } from '../js/ui/dialogs.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('隐私说明：标题与 10 段逐字（第 1、3 段：用户 2026-12-29 定的字；第 4 段付款通知：用户 2026-12-25 定的字；第 5、6 段自动记账：方案第 11 节；第 7 段 Pocket：用户 2026-12-22 定的字，v6.1 照设计档加了分摊；第 8 段头像：设计档 README 那句）', () => {
  assert.equal(INFO_PAGES.privacy.title, '隐私说明');
  assert.deepEqual([...INFO_PAGES.privacy.paras], [
    '账先存在手机里，登录后会同步，换手机也是同一本账。',
    '管理的人在后台看得到你的账和邮箱。',
    '「AI 记账」认不出的时候，你写的字和分类名称会交给 AI 服务商认分类，一般最多留 30 天。用「记一笔」记的不会。你传的单据、截图也会交给 AI 服务商，认金额、店名和日期，一般最多留 30 天，我们不存。',
    '开了付款通知，要先问你的那几笔（金额、店名、日期）会在服务器最多留 14 天。通知上的字会经过 Apple 或 Google 送到你的手机。',
    '开了自动记账，TNG 和钱包里有小数点的通知，会连标题和时间传到服务器记账，记完不留原文。',
    '你打开「留原文帮忙认字」的话，号码先遮掉，留 14 天，管理的人会看，用来改进认字。随时可以关，关了马上删。',
    '放进 Pocket 的账，一起记的人看得到金额、备注、日期、分类、是不是自动记的、你填的名字、分摊的比例，和谁补给谁多少，其他账他们看不到。你退出之后，之前放进去的还会留在里面；删除账号的话会一起删掉。',
    '头像只有跟你同一个 Pocket 的人看得到。你退出或删除账号后，他们就看不到了。',
    '不想用了，在「个人」页最下面删账号，服务器上的账会全部删掉。删之前可以先导出 CSV。',
    '有问题直接问邀请你的人。',
  ]);
});

test('文案规则：不提 Claude／Anthropic、不用「站主」', () => {
  const all = JSON.stringify(INFO_PAGES);
  for (const bad of ['Claude', 'Anthropic', '站主']) assert.ok(!all.includes(bad), bad);
});

test('info-page.js：文字一律 textContent（不用 innerHTML）', () => {
  const src = read('../js/ui/info-page.js');
  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML/);
  assert.match(src, /trapFocus\(/);
  assert.match(src, /pushLayer\(/);
});

test('浮层的 Tab 循环包含链接（a[href]）和多行输入框（AI 记账），说明页的按钮用键盘也按得到', () => {
  for (const one of ['a[href]', 'textarea:not([disabled])']) assert.ok(FOCUSABLE.split(',').map((s) => s.trim()).includes(one), FOCUSABLE);
});

test('设置页接线：关于区有「隐私说明」', () => {
  assert.match(read('../js/ui/settings.js'), /buttonRow\('隐私说明', \(\) => openInfoPage\('privacy'\), \{ chevron: true \}\)/);
});

test('说明页样式：段落在白卡片里；.info-action 是主按钮（自动记账那几页用；≥44px、--btn-bg 底、--btn-fg 字：浅色墨底米白字、深色柠檬底深字）', async () => {
  const { css } = await import('./helpers/css-tokens.js');
  assert.match(css, /\.info-card \{[^}]*background: var\(--bg-grouped-secondary\);/);
  const rule = css.match(/\.info-action \{([^}]*)\}/);
  assert.ok(rule, '有 .info-action');
  assert.match(rule[1], /background: var\(--btn-bg\);/);
  assert.match(rule[1], /color: var\(--btn-fg\);/);
  const mh = rule[1].match(/min-height: (\d+)px;/);
  assert.ok(mh && Number(mh[1]) >= 44, '按钮至少 44px 高');
  assert.match(rule[1], /text-decoration: none;/);
});

test('3f 最终审核：按钮的长字在超大字级可断行', async () => {
  const { css } = await import('./helpers/css-tokens.js');
  assert.match(css.match(/\.info-action \{([^}]*)\}/)[1], /overflow-wrap: anywhere;/);
});
