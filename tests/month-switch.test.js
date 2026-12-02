// 月份切换器与换月份滑动（v3.8 从统计页抽出来，首页与统计页共用）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMonthSlide } from '../js/ui/month-switch.js';

const src = readFileSync(new URL('../js/ui/month-switch.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (sel) => {
  const i = css.indexOf(`\n${sel} {`);
  assert.ok(i >= 0, `找不到 ${sel}`);
  const j = css.indexOf('}', i);
  assert.ok(j > i, `${sel} 没有结尾`);
  return css.slice(i, j);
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

test('CSS：月份列对齐样品 v3（左右各伸 6px、标题行高 22/17rem、‹ › 线宽 2.2、到头的 › 再淡到 .8）', () => {
  const sw = rule('.month-switch');
  assert.match(sw, /margin-left:\s*-6px;/);
  assert.match(sw, /margin-right:\s*-6px;/);
  // 行高写在 font 简写后面（font 会重设行高）；用 rem 写，大字级跟着放大；不动 --font-headline token
  const t = rule('.month-switch-title');
  const iFont = t.search(/font:\s*var\(--font-headline\);/);
  const iLh = t.search(/line-height:\s*calc\(1rem \* 22 \/ 17\);/);
  assert.ok(iFont >= 0 && iLh > iFont, t);
  assert.match(css, /--font-headline:\s*600 1rem\/1\.294 var\(--font-family\);/);
  // 线宽用 CSS 盖（icons.js 的预设 2 不动）
  assert.match(rule('.month-switch-btn svg'), /stroke-width:\s*2\.2;/);
  // 到头：颜色那条不动（--ink-3），图示另外再 .8（ink 40% × .8 ＝ 样品 ink 32%）
  assert.match(rule('.month-switch-btn[aria-disabled="true"] svg'), /opacity:\s*0\.8;/);
});

// 行为：假元素（假 animate／finished）＋假计时器（Node 没有 matchMedia／CSS → 走「只淡出淡入」那条）
function fakeBody() {
  const anims = [];
  return {
    anims,
    animate(keyframes) {
      let resolve;
      const a = { keyframes, finished: new Promise((r) => { resolve = r; }), cancel() {}, finish() { resolve(); } };
      anims.push(a);
      return a;
    },
    getAnimations: () => [],
  };
}
const tick = () => new Promise((r) => setImmediate(r));

test('换月份滑动（行为）：退场中连点只换一次资料；旧的保险计时器不会截断新的退场', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const body = fakeBody();
  let swaps = 0;
  const slide = createMonthSlide(body, () => { swaps += 1; });
  slide(-1);
  slide(-1);   // 退场中又按：不再开新的退场
  assert.equal(body.anims.length, 1);
  body.anims[0].finish();
  await tick();
  assert.equal(swaps, 1, '连点两次只换一次资料');
  assert.equal(body.anims.length, 2, '换完播进场');
  t.mock.timers.tick(200);   // 时间往前走（第一次的保险计时器排在 250）
  slide(1);    // 第二次切换开始退场（它自己的保险计时器排在 450）
  assert.equal(body.anims.length, 3);
  t.mock.timers.tick(60);    // 到 260：只有第一次的保险计时器到期
  await tick();
  assert.equal(swaps, 1, '旧计时器不能截断新的退场');
  body.anims[2].finish();
  await tick();
  assert.equal(swaps, 2);
});

test('换月份滑动（行为）：动画没播完（App 进背景）→ 保险计时器到期也会换资料', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const body = fakeBody();
  let swaps = 0;
  createMonthSlide(body, () => { swaps += 1; })(1);
  t.mock.timers.tick(249);
  await tick();
  assert.equal(swaps, 0);
  t.mock.timers.tick(2);
  await tick();
  assert.equal(swaps, 1);
});
