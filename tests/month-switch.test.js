// 月份切换器与换月份（v3.8 从统计页抽出来，首页与统计页共用；改版 C Task 18：只淡出、等呼叫端 reveal，进场改成错开进场）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMonthSlide } from '../js/ui/month-switch.js';
import { DUR } from '../js/ui/motion.js';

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

// 清单 month-switch.test.js:36-37「改」（Task 18）：旧签名、方向 16px、clip 判断、monthIn 拿掉；序号、done 的守门、退场保险照旧
test('换月份（设计 §6.4）：createMonthSlide(target, swap) 回 { slide, reveal }；退场只淡出（固定 id）、没有方向；序号防连点、退场保险照旧、reveal 保险是具名常数 400', () => {
  assert.match(src, /export function createMonthSlide\(target, swap\)/);
  assert.match(src, /return \{ slide, reveal \};/);
  assert.match(src, /const seq = \+\+switchSeq;/);
  assert.match(src, /setTimeout\(done, DUR\.monthOut \+ 150\)/);
  assert.match(src, /const OUT_ID = 'month-out';/);
  assert.match(src, /fade\(target, 'out', \{ duration: DUR\.monthOut, easing: 'linear', id: OUT_ID \}\)/);
  assert.match(src, /const REVEAL_SAFETY = 400;/);
  assert.match(src, /setTimeout\(reveal, REVEAL_SAFETY\)/);
  // 横向滑动、方向、旧的进场时长、clip 判断都拿掉；没人用的 import 也拿掉（clipSupported 函数本身还在 motion.js，app.js 在用）
  for (const gone of ['translateX', 'clipSupported', 'monthIn', 'switchDir', 'delta', 'EASE_OUT', 'reducedMotion', 'animate(']) {
    assert.ok(!src.includes(gone), `month-switch.js 不该再有 ${gone}`);
  }
  assert.match(src, /^import \{ fade, cancelAnims, DUR \} from '\.\/motion\.js';$/m);
  const iDone = src.indexOf('const done = () => {');
  assert.ok(iDone >= 0, '找不到 done');
  const done = src.slice(iDone, src.indexOf('};', iDone));
  assert.ok(done.length > 20, 'done 的内容');
  assert.match(done, /if \(!switching \|\| seq !== switchSeq\) return;/);
  assert.match(done, /swap\(\);/);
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

// 行为：假元素（假 animate／finished／cancel、getAnimations）＋假计时器。
// 跟 WAAPI 一样：cancel() 让 finished 失败（AbortError）；getAnimations 只回还没取消的。
// Task 18 起 cancel() 要记录（原本是空函数）：不然「停在透明」「回到不透明」测不到
function fakeTarget() {
  const anims = [];
  return {
    anims,
    animate(keyframes, options) {
      let resolve;
      let reject;
      const finished = new Promise((r, j) => { resolve = r; reject = j; });
      finished.catch(() => {});
      const a = {
        keyframes, options, id: '', cancelled: false, finished,
        cancel() { if (!this.cancelled) { this.cancelled = true; reject(new Error('AbortError')); } },
        finish() { resolve(); },
      };
      anims.push(a);
      return a;
    },
    getAnimations() { return anims.filter((a) => !a.cancelled); },
  };
}
const tick = () => new Promise((r) => setImmediate(r));
// 停在透明＝退场（id month-out、终点 opacity 0、fill forwards）还没被取消
const held = (el) => el.getAnimations().some((a) => a.id === 'month-out' && a.options.fill === 'forwards'
  && a.keyframes[a.keyframes.length - 1].opacity === 0);

// 清单 month-switch.test.js:85-106「改」（Task 18）：连点只换一次、旧计时器不截断新的退场照旧；「换完播进场」改成「换完停在透明、reveal 才回来」
test('换月份（行为）：退场中连点只换一次资料；换完没有新动画、target 停在透明，reveal 才回到不透明；旧的保险计时器不会截断新的退场', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = fakeTarget();
  let swaps = 0;
  const monthSlide = createMonthSlide(el, () => { swaps += 1; });
  monthSlide.slide();
  monthSlide.slide();   // 退场中又按：不再开新的退场
  assert.equal(el.anims.length, 1);
  el.anims[0].finish();
  await tick();
  assert.equal(swaps, 1, '连点两次只换一次资料');
  assert.equal(el.anims.length, 1, '换完不播进场（进场由呼叫端错开跑）');
  assert.ok(held(el), '换完停在透明，等呼叫端画好新列表');
  monthSlide.reveal();
  assert.ok(!held(el), 'reveal 回到不透明');
  t.mock.timers.tick(200);   // 时间往前走（第一次的退场保险排在 250）
  monthSlide.slide();        // 第二次切换开始退场（它自己的退场保险排在 450）
  assert.equal(el.anims.length, 2);
  t.mock.timers.tick(60);    // 到 260：只有第一次的退场保险到期
  await tick();
  assert.equal(swaps, 1, '旧计时器不能截断新的退场');
  assert.ok(held(el), '新的退场照播');
  el.anims[1].finish();
  await tick();
  assert.equal(swaps, 2);
});

// 清单 :108-119「改」（Task 18）：退场保险照旧（249 不换、251 换）；再加 reveal 保险（motion.js 档头「停在透明」那条例外靠它）
test('换月份（行为）：动画没播完（App 进背景）→ 退场保险到期也会换资料；换完没人 reveal → 再过 400ms 自己 reveal（一定会回到不透明）', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = fakeTarget();
  let swaps = 0;
  createMonthSlide(el, () => { swaps += 1; }).slide();
  t.mock.timers.tick(249);
  await tick();
  assert.equal(swaps, 0);
  t.mock.timers.tick(2);     // 251：退场保险（250）到期 → swap；reveal 保险排在 swap 之后 400（假计时器在 251 执行 → 651）
  await tick();
  assert.equal(swaps, 1);
  assert.ok(held(el), 'swap 之后还停在透明');
  t.mock.timers.tick(398);   // 649
  assert.ok(held(el), 'reveal 保险还没到');
  t.mock.timers.tick(2);     // 651
  assert.ok(!held(el), '没人 reveal：保险自己 reveal');
  await tick();
  assert.equal(swaps, 1, '保险 reveal 不会再 swap');
});

test('换月份（行为）：上一次换完还停在透明（重画被延后、还没 reveal）又按 → 先拿掉旧的再淡出；旧的 reveal 保险不会把新的退场拿掉', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = fakeTarget();
  let swaps = 0;
  const monthSlide = createMonthSlide(el, () => { swaps += 1; });   // 呼叫端没有马上 reveal（首页重画被延后）
  monthSlide.slide();
  el.anims[0].finish();
  await tick();                 // t=0：swap #1，reveal 保险排在 400
  assert.equal(swaps, 1);
  t.mock.timers.tick(100);
  monthSlide.slide();           // t=100：第二次（退场保险排在 350）
  assert.equal(el.anims[0].cancelled, true, '旧的、停在透明的退场先拿掉');
  assert.equal(el.anims.length, 2);
  // 假计时器 tick(n) 会先把时钟拨到终点才执行到期的计时器（里面新排的计时器从终点起算），所以分段拨
  t.mock.timers.tick(250);      // t=350：新的退场保险到期 → swap #2，新的 reveal 保险排在 750
  await tick();
  assert.equal(swaps, 2);
  t.mock.timers.tick(50);       // t=400：旧的 reveal 保险（已经清掉）
  assert.equal(el.anims[1].cancelled, false, '新的退场还停在透明（等 reveal），没被旧的保险拿掉');
  t.mock.timers.tick(349);      // t=749
  assert.equal(el.anims[1].cancelled, false);
  t.mock.timers.tick(2);        // t=751：新的 reveal 保险（350＋400）
  assert.equal(el.anims[1].cancelled, true, '新的 reveal 保险照样会到');
});

test('换月份（行为）：退场途中就被 reveal（换月 100ms 空档进了资料、首页先画了一次）→ 回到不透明；swap 照样只叫一次、不卡住，之后还能再换', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = fakeTarget();
  let swaps = 0;
  const monthSlide = createMonthSlide(el, () => { swaps += 1; });
  monthSlide.slide();
  monthSlide.reveal();          // 退场还在播
  assert.equal(el.anims[0].cancelled, true, '取消退场 → 回到不透明');
  await tick();                 // finished 失败 → done → swap
  assert.equal(swaps, 1);
  t.mock.timers.tick(1000);
  await tick();
  assert.equal(swaps, 1, '退场保险不会再 swap 一次');
  assert.equal(el.anims.length, 1);
  monthSlide.slide();           // 不卡住：还能再换
  assert.equal(el.anims.length, 2);
  el.anims[1].finish();
  await tick();
  assert.equal(swaps, 2);
});

test('换月份（行为）：退场只动 opacity（DUR.monthOut、fill forwards、id month-out）；开始与 reveal 都只取消 month-out（统计页切换支出／收入对同一个列表跑的淡入不受影响）；reveal 可重复叫，没有退场时不做事', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = fakeTarget();
  let swaps = 0;
  const monthSlide = createMonthSlide(el, () => { swaps += 1; });
  monthSlide.reveal();   // 还没换过月：不做事
  monthSlide.reveal();
  assert.equal(el.anims.length, 0);
  const fadeIn = el.animate([{ opacity: 0 }, { opacity: 1 }], { fill: 'backwards' });   // fade(list, 'in')：没有 id
  monthSlide.slide();
  assert.equal(el.anims.length, 2);
  const out = el.anims[1];
  assert.equal(out.id, 'month-out');
  assert.deepEqual(out.keyframes, [{ opacity: 1 }, { opacity: 0 }], '只动 opacity');
  assert.equal(out.options.duration, DUR.monthOut);
  assert.equal(out.options.fill, 'forwards');
  out.finish();
  await tick();
  monthSlide.reveal();
  monthSlide.reveal();
  assert.equal(out.cancelled, true);
  assert.equal(fadeIn.cancelled, false, '别的动画不受影响');
  assert.equal(swaps, 1);
});

test('换月份（行为）：不支援 animate（回 null）→ 马上 swap，reveal 不做事、不卡住', () => {
  let swaps = 0;
  const monthSlide = createMonthSlide({}, () => { swaps += 1; });
  monthSlide.slide();
  assert.equal(swaps, 1);
  assert.doesNotThrow(() => monthSlide.reveal());
  monthSlide.slide();
  assert.equal(swaps, 2, '没有退场也不会卡在「换月中」');
});

// cmp9 第 301 项（主控裁定照样品）：退场曲线照样品 v3 :779（首页 list）、:848（统计 catRows）用 linear；
// 原本沿用 fade() 写死的 ease（退场 50ms 时列表透明度 0.198，样品 0.5）。减少动态效果走同一个 slide()，没有另外的分支
test('换月份（行为）：退场曲线照样品用 linear（cmp9 第 301 项）；只动 opacity、DUR.monthOut、fill forwards、id month-out 照旧', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const el = fakeTarget();
  createMonthSlide(el, () => {}).slide();
  assert.equal(el.anims.length, 1);
  const out = el.anims[0];
  assert.equal(out.options.easing, 'linear', '退场曲线照样品 linear（不是 fade() 预设的 ease）');
  assert.deepEqual(out.keyframes, [{ opacity: 1 }, { opacity: 0 }], '只动 opacity');
  assert.equal(out.options.duration, DUR.monthOut);
  assert.equal(out.options.fill, 'forwards');
  assert.equal(out.id, 'month-out');
});
