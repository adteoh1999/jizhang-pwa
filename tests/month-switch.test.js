// 月份切换器与换月份滑动（v3.8 从统计页抽出来，首页与统计页共用）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../js/ui/month-switch.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (sel) => {
  const i = css.indexOf(`\n${sel} {`);
  assert.ok(i >= 0, `找不到 ${sel}`);
  return css.slice(i, css.indexOf('}', i));
};

test('切换器：两个按钮（上个月／下个月）＋ aria-live 标题，class month-switch', () => {
  assert.match(src, /export function mountMonthSwitch\(\{ onPrev, onNext \}\)/);
  assert.match(src, /class: 'month-switch'/);
  assert.match(src, /class: 'month-switch-title', 'aria-live': 'polite'/);
  assert.match(src, /'aria-label': '上个月'/);
  assert.match(src, /'aria-label': '下个月'/);
  assert.match(src, /icon\('chevron-left', 22\)/);
  assert.match(src, /icon\('chevron-right', 22\)/);
  // live region 只在文字变时更新（不重复念）
  assert.match(src, /if \(title\.textContent !== t\) title\.textContent = t;/);
  assert.match(src, /setAttribute\('aria-disabled', nextDisabled \? 'true' : 'false'\)/);
});

test('换月份滑动：序号防连点、保险计时、不支援 clip 只淡入淡出、方向 16px', () => {
  assert.match(src, /export function createMonthSlide\(body, swap\)/);
  assert.match(src, /const seq = \+\+switchSeq;/);
  assert.match(src, /clipSupported\(\)/);
  assert.match(src, /translateX\(\$\{-delta \* 16\}px\)/);
  assert.match(src, /translateX\(\$\{switchDir \* 16\}px\)/);
  assert.match(src, /setTimeout\(done, DUR\.monthOut \+ 150\)/);
  assert.match(src, /duration: DUR\.monthIn/);
  const done = src.slice(src.indexOf('const done = () => {'));
  assert.ok(src.indexOf('const done = () => {') >= 0);
  assert.match(done.slice(0, done.indexOf('};')), /if \(!switching \|\| seq !== switchSeq\) return;/);
  assert.match(done.slice(0, done.indexOf('};')), /swap\(\);/);
});

test('CSS：切换器改名 month-switch（按钮 44px、到头变灰），旧的 stats-month 不在了', () => {
  assert.ok(!css.includes('.stats-month'), '旧名 .stats-month 应已改掉');
  assert.match(rule('.month-switch'), /display:\s*flex/);
  assert.match(rule('.month-switch-btn'), /width:\s*var\(--hit\)/);
  assert.match(rule('.month-switch-btn'), /height:\s*var\(--hit\)/);
  assert.match(css, /\n\.month-switch-btn\[aria-disabled="true"\] \{ color: var\(--ink-3\); \}/);
  assert.match(rule('.month-switch-title'), /font:\s*var\(--font-headline\)/);
});
