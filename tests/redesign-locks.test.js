// 改版 C（Task 3）：锁住「看起来是外观、其实是功能」的 CSS（设计 §5.3）。
// 锁的是现况的功能属性（touch-action、pointer-events、user-select、换行、变淡、位移），
// 不锁颜色、尺寸等外观值；之后整套重写 CSS 时，这些规则掉了会红。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter } from './helpers/css-tokens.js';

// 选择器只出现一次才取区块（避免取到同名的别条规则）
function rule(sel) {
  const marker = `\n${sel} {`;
  assert.equal(css.split(marker).length - 1, 1, `${sel} 应该刚好有一条规则`);
  return blockAfter(css, marker);
}

// 所有最内层规则（含 @media 里的）：{ sel, body }
const allRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

const PLAIN_SELECT_ALL = /(^|[^-])user-select:\s*all\s*;/;
const WEBKIT_SELECT_ALL = /-webkit-user-select:\s*all\s*;/;

test('账单列：水平拖动给左滑、垂直给页面（touch-action: pan-y）', () => {
  // js/ui/home.js 的左滑 pointer 事件挂在 .home-row-content 上
  assert.match(rule('.home-row-content'), /touch-action:\s*pan-y\s*;/);
});

test('删除钮：没滑开时不吃点按', () => {
  // 现况：home.js 的 setOffset 在列滑开时加 .is-revealed；没滑开的列，删除钮 pointer-events: none
  assert.match(rule('.home-row:not(.is-revealed) .home-row-delete'), /pointer-events:\s*none\s*;/);
  // 滑开时要点得到：任何对删除钮设 pointer-events: none 的规则，都只能限定在「没滑开」
  for (const r of allRules) {
    if (!/pointer-events:\s*none/.test(r.body)) continue;
    for (const part of r.sel.split(',').map((s) => s.trim())) {
      if (!part.includes('.home-row-delete')) continue;
      assert.ok(part.includes(':not(.is-revealed)'), `「${part}」让删除钮在滑开时也点不到`);
    }
  }
});

test('TNG 密钥框与邀请码大字：user-select all（Telegram 拷贝失败时靠长按）', () => {
  for (const sel of ['.tng-key', '.invite-big-code-text']) {
    const b = rule(sel);
    assert.match(b, WEBKIT_SELECT_ALL, `${sel} 要有 -webkit-user-select: all`);
    assert.match(b, PLAIN_SELECT_ALL, `${sel} 要有 user-select: all`);
  }
});

test('TNG 页忙碌中按钮变淡', () => {
  // 现况：tng-page.js 的 markBusy 在忙碌时给 [data-act] 按钮加 aria-disabled="true"
  const b = rule('.tng-body [data-act][aria-disabled="true"]');
  const m = b.match(/(^|[^-\w])opacity:\s*([\d.]+)\s*;/);
  assert.ok(m, '忙碌中的按钮要设 opacity');
  const v = Number(m[2]);
  assert.ok(v > 0 && v < 1, `opacity 要介于 0 与 1 之间（变淡但看得到），现在是 ${m[2]}`);
});

test('TNG 密钥可换行、不撑出横向捲动', () => {
  const b = rule('.tng-key');
  assert.match(b, /overflow-wrap:\s*anywhere\s*;/);
  assert.match(b, /word-break:\s*break-all\s*;/);
});

test('TNG 开关打开时圆钮有位移', () => {
  // 现况：tng-page.js 的开关列是 role=switch＋aria-checked，圆钮是 .tng-switch::after
  const b = rule('.tng-switch-row[aria-checked="true"] .tng-switch::after');
  const m = b.match(/(^|[^-\w])transform:\s*translateX\(\s*([\d.]+)[a-z%]*\s*\)\s*;/);
  assert.ok(m, '打开时圆钮要用 transform: translateX(…) 往右移');
  assert.ok(Number(m[2]) > 0, `位移要大于 0，现在是 ${m[2]}`);
});
