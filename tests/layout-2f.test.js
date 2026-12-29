// 2f Task 11 headless 截图发现的版面问题（320 宽大字级等）：用源码锁住修法，实际效果再用 headless 截图确认
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../css/app.css');
// 取某个选择器（整行开头完全相同）的规则内容
const rule = (sel) => {
  const at = css.indexOf(`\n${sel} {`);
  assert.ok(at >= 0, `找不到 ${sel}`);
  return css.slice(at, css.indexOf('}', at));
};

test('① ② 右边内容很长的列：左边标签不缩、不换行（不会被挤成直排）', () => {
  const r = rule('.inset-row.has-long-detail > .inset-row-label');
  assert.match(r, /flex: 1 0 auto;/);
  assert.match(r, /white-space: nowrap;/);
  assert.match(read('../js/ui/settings.js'), /class: 'inset-row has-long-detail is-drop'/);
  assert.match(read('../js/ui/invites-page.js'), /for \(const r of \[rUses, rExpiry, rNote\]\) r\.el\.classList\.add\('has-long-detail'\);/);
});

test('字最大：版本、使用次数、有效期一行放不下就整句换到下一行靠右，不拆数字；黑色的「有新版本 · 更新」字在中间（v5.4）', () => {
  assert.match(read('../js/ui/settings.js'), /const versionRow = h\('div', \{ class: 'inset-row has-long-detail is-drop' \}/);
  assert.match(read('../js/ui/invites-page.js'), /for \(const r of \[rUses, rExpiry\]\) r\.el\.classList\.add\('is-drop'\);/);
  assert.match(rule('.inset-row.is-drop'), /flex-wrap: wrap;/);
  const d = rule('.inset-row.is-drop > .inset-row-detail');
  assert.match(d, /margin-inline-start: auto;/);
  assert.match(d, /word-break: keep-all;/);
  const mid = css.indexOf('\n.inset-row.has-long-detail > .update-action { text-align: center; }');
  assert.ok(mid > css.indexOf('\n.inset-row.has-long-detail > .inset-row-detail {'), '一样强，写在后面才盖得过靠右');
});

test('要换到下一行的那种列（自动记账、付款通知）：右边的字和 › 一起换，› 不会自己掉下去', () => {
  const r = rule('.inset-row-detail.is-end');
  assert.match(r, /display: flex;/);
  assert.match(r, /gap: 12px;/);
  assert.match(rule('.inset-row'), /gap: 12px;/, '跟列里的间距一样');
});

test('③ 导航列返回字不换行；左栏至少放得下返回字（不和标题黏在一起）', () => {
  assert.match(rule('.nav-back'), /white-space: nowrap;/);
  assert.match(rule('.nav-page-bar'), /grid-template-columns: minmax\(max-content, 1fr\) auto 1fr;/);
});

test('字最大的写法（真的切不切看截图）：邀请码详情的返回和码到 25 就不再放大；登录的输入框跟着字长高（v5.4）', () => {
  assert.match(read('../js/ui/invites-page.js'), /\n  top\.bar\.classList\.add\('is-code'\);/);
  assert.match(rule('.nav-page-bar.is-code > *'), /font-size: min\(1rem, 25px\);/);
  assert.match(rule('.login-input'), /height: max\(52px, calc\(1\.2em \+ 18px\)\);/);
});

test('⑤ 大字邀请码保持一行，窄屏自动缩小', () => {
  const r = rule('.invite-big-code');
  assert.match(r, /white-space: nowrap;/);
  assert.match(r, /font: 700 min\(2\.2rem, 13vw\)\/1\.2 /);
});

test('has-long-detail 自足：右边内容可缩、可换行、靠右（复核 A，不靠另外的 class）', () => {
  const r = rule('.inset-row.has-long-detail > .inset-row-detail');
  for (const d of ['flex: 0 1 auto;', 'min-width: 0;', 'overflow-wrap: anywhere;', 'text-align: right;']) assert.ok(r.includes(d), d);
  assert.ok(!css.includes('.inset-row-detail.account-email {'), '旧的重复规则要并掉');
  assert.ok(!css.includes('\n.invite-detail-note {'), '旧的重复规则要并掉');
});

test('安全区四边直接看手机给的；「正在…」遮罩按 Esc 关不掉', () => {
  for (const side of ['top', 'right', 'bottom', 'left']) assert.ok(css.includes(`\n  --safe-${side}: env(safe-area-inset-${side}, 0px);`), side);
  assert.match(read('../js/ui/dialogs.js'), /pushLayer\(\{ element: overlay, onDismiss: \(\) => \{\}, locked: true \}\)/);
});
