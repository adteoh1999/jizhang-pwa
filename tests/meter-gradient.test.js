// v3.4.1（用户 2026-11-27 真机看过后选定）：深绿卡上收入改白、比例线／分类条渐变。
// v3.7（2026-11-28）：比例线 薄荷 → 经典金、超支改玫瑰红、分类条每条金头绿尾（规格 docs/superpowers/specs/2026-11-28-gold-accent-design.md）。
// 改版 C Task 7：首页比例线换圆环，比例线的测试都拿掉（「隐藏不露超支」「账单收入 --income」搬到 tests/home-format.test.js）；
// 只剩统计分类条两条，Task 13 分类条换小圆环时整档删。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter } from './helpers/css-tokens.js';

// ---------- 规则形状 ----------
// v3.7（用户 2026-11-28 选 B）：渐变贴着填充条右缘、宽度＝看得到的长度（--bar-w，stats-view.js 设）→ 每条都是金头绿尾。
// 填充条左边藏起来的部分（底色层）与 ::before 都是纯 --bar-from：回弹时不露缝、不闪色。没有 --bar-w 时退回整条渐变。
test('统计分类条：渐变铺在看得到的长度上（金头 → 绿尾），底色层与 ::before 都是纯起点色', () => {
  const fill = blockAfter(css, '\n.stats-bar-fill {');
  assert.match(fill, /background:\s*linear-gradient\(90deg, var\(--bar-from\), var\(--bar-to\) \d+%\) right \/ var\(--bar-w, 100%\) 100% no-repeat, var\(--bar-from\);/);
  assert.match(blockAfter(css, '\n.stats-bar-fill::before {'), /background:\s*var\(--bar-from\)/);
});

test('统计分类条：每条尾端至少 20% 是纯 --bar-to（长度由对比够的尾端决定；停靠点从 CSS 读）', () => {
  const m = blockAfter(css, '\n.stats-bar-fill {').match(/var\(--bar-to\) (\d+)%\)/);
  assert.ok(m, '找不到 --bar-to 停靠点');
  assert.ok(Number(m[1]) <= 80, `停靠点 ${m[1]}% > 80%`);
});
