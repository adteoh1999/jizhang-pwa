// 改版 C 错开进场的共用纯函数（设计 §6.4）：延迟表、视窗里看得到的前 N 个（照当下捲动位置算，不是 DOM 前 N 个）。
// Task 13 先放这两个（统计小圆环用 visibleTargets）；Task 18 加 measureVisible（照顺序量位置）与 playStagger（列表错开进场）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staggerDelay, visibleTargets } from '../js/ui/stagger.js';
import * as S from '../js/ui/stagger.js';
import { DUR } from '../js/ui/motion.js';

test('staggerDelay：前 10 个照设计 §6.4（0、35、65 … 182ms），之后都是 190', () => {
  assert.deepEqual(Array.from({ length: 10 }, (_, i) => staggerDelay(i)), [0, 35, 65, 90, 112, 130, 146, 160, 172, 182]);
  for (const i of [10, 11, 25, 500]) assert.equal(staggerDelay(i), 190, `第 ${i} 个`);
});

// 照画面顺序往下排的假项目：第 i 个 top＝start＋i×h、bottom＝top＋h；el 原样回传（什么都可以）
const rows = (n, h, start = 0) => Array.from({ length: n }, (_, i) => ({ el: `r${i}`, top: start + i * h, bottom: start + (i + 1) * h }));

test('visibleTargets：视窗外的不回（上面捲出去的、下面还没到的）；跨过边缘的算；刚好碰到边不算', () => {
  // 视窗 100..400、每列 70：r0 0–70 在上面外；r1 跨上缘、r5 跨下缘；r6 420– 在下面外
  assert.deepEqual(visibleTargets(rows(8, 70), 100, 400), ['r1', 'r2', 'r3', 'r4', 'r5']);
  // 刚好碰到边：bottom＝视窗上缘、top＝视窗下缘，都不算看得到
  const edge = [{ el: 'a', top: 0, bottom: 100 }, { el: 'b', top: 100, bottom: 200 }, { el: 'c', top: 400, bottom: 470 }];
  assert.deepEqual(visibleTargets(edge, 100, 400), ['b']);
  assert.deepEqual(visibleTargets([], 0, 800), []);
});

test('visibleTargets：最多 max 个，从视窗里第一个开始算（不是 DOM 前 max 个）；max 预设 10', () => {
  // 捲到中间：每列 50、从 −250 开始 → r0–r4 在视窗（0..1000）上面，看得到的是 r5–r24
  const list = rows(40, 50, -250);
  assert.deepEqual(visibleTargets(list, 0, 1000, 8), ['r5', 'r6', 'r7', 'r8', 'r9', 'r10', 'r11', 'r12']);
  const ten = visibleTargets(list, 0, 1000);
  assert.equal(ten.length, 10);
  assert.deepEqual([ten[0], ten[9]], ['r5', 'r14']);
  // 看得到的比 max 少：全部回传
  assert.deepEqual(visibleTargets(rows(3, 50), 0, 1000, 8), ['r0', 'r1', 'r2']);
});

// ---------------- Task 18 ----------------
test('staggerDelay：负数、NaN 当 0，小数往下取整（Task 18，账本 :381）', () => {
  assert.equal(staggerDelay(-1), 0);
  assert.equal(staggerDelay(2.7), 65);
  assert.equal(staggerDelay(NaN), 0);
  assert.equal(staggerDelay(9.99), 182);
  assert.equal(staggerDelay(Infinity), 190);
});

// 照画面顺序往下排的假元素：第 i 个 top＝start＋i×h；量一次记一笔（看有没有每列都量）
function measured(n, h, start, log) {
  return Array.from({ length: n }, (_, i) => ({
    id: i,
    getBoundingClientRect() { log.push(i); const top = start + i * h; return { top, bottom: top + h }; },
  }));
}

test('measureVisible：照画面顺序量位置，回视窗（0..viewBottom）里看得到的前 max 个；量到 top 已经到视窗底就停（一个月 200 笔不会每列都量）', () => {
  const log = [];
  // 捲到中间：每列 50、从 −250 开始 → r0–r4 在视窗上面；第 25 个（top 1000）到视窗底 → 量到它就停
  const els = measured(200, 50, -250, log);
  assert.deepEqual(S.measureVisible(els, 1000).map((e) => e.id), [5, 6, 7, 8, 9, 10, 11, 12, 13, 14], '预设最多 10 个，从视窗里第一个开始');
  assert.deepEqual(log, Array.from({ length: 26 }, (_, i) => i), '照顺序量，量到第一个 top ≥ 视窗底就停');
  log.length = 0;
  assert.deepEqual(S.measureVisible(els, 1000, 3).map((e) => e.id), [5, 6, 7]);
  // 在顶端：只量十几个
  log.length = 0;
  assert.deepEqual(S.measureVisible(measured(200, 70, 0, log), 844).map((e) => e.id), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(log, Array.from({ length: 14 }, (_, i) => i), '0–12 在视窗里（12×70＝840 < 844），量到第 13 个（top 910）就停：共量 14 次');
  assert.deepEqual(S.measureVisible([], 844), []);
  // 刚好碰到边不算（跟 visibleTargets 同一个规则）
  const edge = [{ getBoundingClientRect: () => ({ top: -50, bottom: 0 }) }, { getBoundingClientRect: () => ({ top: 0, bottom: 50 }) }];
  assert.deepEqual(S.measureVisible(edge, 844), [edge[1]]);
});

// 假元素：animate 记下 keyframes／options（motion.js 的 animate 会补上 id），getAnimations 回还没取消的
function fakeEl(name) {
  const anims = [];
  return {
    name, anims,
    animate(keyframes, options) {
      const a = { keyframes, options, id: '', cancelled: false, cancel() { this.cancelled = true; } };
      anims.push(a);
      return a;
    },
    getAnimations() { return anims.filter((a) => !a.cancelled); },
  };
}

test('playStagger：第 i 个延迟 staggerDelay(i)、340ms、从下 12px 淡入上移（只动 opacity／transform）、EASE_STAGGER、fill backwards（延迟期间就透明）、id stagger', () => {
  assert.equal(typeof S.playStagger, 'function');
  const els = Array.from({ length: 12 }, (_, i) => fakeEl(i));
  S.playStagger(els);
  els.forEach((el, i) => {
    assert.equal(el.anims.length, 1, `第 ${i} 个一个动画`);
    const a = el.anims[0];
    assert.deepEqual(a.keyframes, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }]);
    assert.deepEqual(a.options, { duration: 340, delay: staggerDelay(i), easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' });
    assert.equal(a.id, 'stagger');
    for (const kf of a.keyframes) assert.ok(Object.keys(kf).every((k) => k === 'opacity' || k === 'transform'), `只动 opacity／transform：${Object.keys(kf)}`);
  });
  assert.deepEqual(els.map((e) => e.anims[0].options.delay), [0, 35, 65, 90, 112, 130, 146, 160, 172, 182, 190, 190]);
  assert.equal(DUR.stagger, 340);
});

test('playStagger：先取消同一个元素上自己的旧 stagger（不碰补位 flip 等别人的动画）；空阵列不做事；不支援 animate 不出错', () => {
  assert.equal(typeof S.playStagger, 'function');
  const el = fakeEl('a');
  const flip = el.animate([{ transform: 'translateY(5px)' }, { transform: 'none' }], {});
  flip.id = 'flip';
  S.playStagger([el]);
  const first = el.anims[1];
  assert.equal(first.id, 'stagger');
  S.playStagger([el]);   // 连续切回首页两次：节点是同一批
  assert.equal(first.cancelled, true, '旧的 stagger 先取消');
  assert.equal(flip.cancelled, false, '补位（id flip）不动');
  assert.equal(el.getAnimations().filter((a) => a.id === 'stagger').length, 1, '只剩一份');
  S.playStagger([]);
  assert.doesNotThrow(() => S.playStagger([{}]), '没有 animate／getAnimations');
});

test('playStagger（减少动态效果）：每个只淡入、不延迟，时长用 fade 的预设（DUR.fade，不另设新数字）', () => {
  assert.equal(typeof S.playStagger, 'function');
  const keep = globalThis.matchMedia;
  globalThis.matchMedia = (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' });
  try {
    const els = [fakeEl(0), fakeEl(1), fakeEl(2), fakeEl(3)];
    S.playStagger(els);
    for (const el of els) {
      assert.equal(el.anims.length, 1);
      const a = el.anims[0];
      assert.deepEqual(a.keyframes, [{ opacity: 0 }, { opacity: 1 }], '只淡入');
      assert.equal(a.options.delay, 0, '不延迟');
      assert.equal(a.options.duration, DUR.fade);
      assert.equal(a.options.fill, 'backwards');
      assert.equal(a.id, 'stagger');
    }
  } finally {
    if (keep === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = keep;
  }
});
