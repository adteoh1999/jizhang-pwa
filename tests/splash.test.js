// 第 6 件 Task 11：js/splash.js 开场怎么退、什么时候退（简报 .superpowers/sdd/2026-12-11-nav-theme/task-11-brief.md Step 1）。
// 全部用假的：假时间（fakeClock）、假开场元素（fakeSplash）、假 exitFx（照 vtExit 的样子）、假 waitLetters、假 onDepthChange、假 win、假 onEnd。
// 每条测试开头 setup() 会先 _resetSplash()（模组单例）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, blockAfter } from './helpers/css-tokens.js';
import { stripComments } from './helpers/strip-comments.js';
import {
  SPLASH_LETTERS_MS, SPLASH_HOLD_MS, SPLASH_GRACE_MS, SPLASH_REDUCED_MS, SPLASH_MAX_MS,
  lettersDone, startSplash, splashActive, splashStatus, splashLeave, splashLeaveWhenReady, splashExitHome, _resetSplash,
} from '../js/splash.js';

// setImmediate 在所有 promise 回呼跑完之后才轮到：等它一次＝把排着的 promise 都跑完
const flush = () => new Promise((r) => { setImmediate(r); });

// 假时间：advance(ms) 把到时间的计时器照时间顺序一个一个跑，每跑一个先把 promise 都跑完
function fakeClock() {
  let now = 0;
  let seq = 0;
  const timers = [];
  return {
    get now() { return now; },
    setTimer(fn, ms = 0) {
      seq += 1;
      timers.push({ at: now + Math.max(0, Number(ms) || 0), fn, id: seq });
      return seq;
    },
    async advance(ms) {
      const end = now + ms;
      await flush();
      for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        if (!timers.length || timers[0].at > end) break;
        const t = timers.shift();
        now = t.at;
        t.fn();
        await flush();
      }
      now = end;
      await flush();
    },
  };
}

// 假开场元素：.splash-status、.splash-word；animate() 记下每一次淡出，finished 照假时间在 duration 到时 resolve
function fakeSplash(clock, { htmlClasses = [] } = {}) {
  const status = { textContent: '' };
  const word = { getAnimations: () => [] };
  return {
    hidden: false,
    removed: false,
    fades: [],
    status,
    word,
    ownerDocument: { documentElement: { classList: { contains: (c) => htmlClasses.includes(c) } } },
    querySelector(sel) {
      if (sel === '.splash-status') return status;
      if (sel === '.splash-word') return word;
      return null;
    },
    animate(keyframes, options) {
      let done;
      const finished = new Promise((r) => { done = r; });
      const anim = { keyframes, options, finished, cancel() {} };
      this.fades.push(anim);
      clock.setTimer(() => done(anim), options.duration);
      return anim;
    },
    remove() { this.removed = true; },
  };
}

function fakeWin() {
  const ls = {};
  return {
    addEventListener(type, fn) { (ls[type] ||= []).push(fn); },
    removeEventListener(type, fn) { ls[type] = (ls[type] || []).filter((f) => f !== fn); },
    fire(type) { for (const fn of [...(ls[type] || [])]) fn({ type }); },
    count: (type) => (ls[type] || []).length,
  };
}

// 照 vtExit 的样子：下一帧（16ms）才叫 update；update 丢错 → reject 那个错；没丢错 → 再 500ms resolve
function fakeExitFx(clock, log) {
  return ({ update } = {}) => {
    log.exitCalls += 1;
    return new Promise((resolve, reject) => {
      clock.setTimer(() => {
        try { update(); } catch (e) { reject(e); return; }
        clock.setTimer(resolve, 500);
      }, 16);
    });
  };
}

/**
 * 启动一个假开场。elapsed／lettersAt：假 waitLetters 在 lettersAt 毫秒时 resolve elapsed（字出完已经过了几毫秒）。
 * letters：整个换掉 waitLetters；exitFx：(clock, log) => exitFx；htmlClasses：<html> 上的 class。
 */
function setup({ elapsed = 0, lettersAt = 800, letters, reduced = false, vt = true, exitFx = fakeExitFx, htmlClasses } = {}) {
  _resetSplash();
  const clock = fakeClock();
  const el = fakeSplash(clock, { htmlClasses });
  const win = fakeWin();
  const log = { ends: 0, exitCalls: 0, updates: 0, errors: [], order: [], waitArgs: [] };
  const depthFns = new Set();
  startSplash({
    el,
    win,
    reduced: () => reduced,
    vt: () => vt,
    exitFx: exitFx(clock, log),
    setTimer: clock.setTimer,
    waitLetters: letters ?? ((e, opts) => {
      log.waitArgs.push([e, opts]);
      return new Promise((r) => { clock.setTimer(() => r(elapsed), lettersAt); });
    }),
    onDepthChange: (fn) => { depthFns.add(fn); return () => depthFns.delete(fn); },
    onEnd: () => { log.ends += 1; log.order.push('end'); },
  });
  return {
    clock, el, win, log, depthFns,
    depthTo: (d) => { for (const fn of [...depthFns]) fn(d); },
    update: (extra) => () => { log.updates += 1; log.order.push('update'); if (extra) extra(); },
    onError: (err) => { log.errors.push(err); log.order.push('error'); },
  };
}

// promise 现在的状态（先把排着的 promise 跑完）
async function stateOf(p) {
  let st = 'pending';
  p.then(() => { st = 'resolved'; }, () => { st = 'rejected'; });
  await flush();
  return st;
}

// ---------------- 常数与 CSS 对照 ----------------
test('SPLASH_LETTERS_MS 等于 css .splash 的 --splash-letters（.8s ↔ 800）；SPLASH_REDUCED_MS 等于 splash-word-in 的 .3s；css splash-give-up 的 15s 大于 SPLASH_MAX_MS', () => {
  assert.equal(css.split('\n.splash {').length - 1, 1, '.splash 的规则刚好一条');
  const body = blockAfter(css, '\n.splash {');
  const ms = (re, src, what) => {
    const m = src.match(re);
    assert.ok(m, `找得到 ${what}`);
    return Math.round(Number(m[1]) * 1000);
  };
  assert.equal(ms(/--splash-letters:\s*([\d.]+)s;/, body, '--splash-letters'), SPLASH_LETTERS_MS);
  assert.equal(SPLASH_LETTERS_MS, 800);
  assert.equal(ms(/\.splash-word\s*\{\s*animation:\s*splash-word-in\s+([\d.]+)s\b/, css, 'splash-word-in 的秒数'), SPLASH_REDUCED_MS);
  assert.equal(SPLASH_REDUCED_MS, 300);
  const giveUp = ms(/animation:\s*splash-give-up\s+\S+\s+linear\s+([\d.]+)s\b/, body, 'splash-give-up 的延迟');
  assert.equal(giveUp, 15000);
  assert.ok(giveUp > SPLASH_MAX_MS, `CSS 保底 ${giveUp}ms 要比 JS 的 10 秒保险 ${SPLASH_MAX_MS}ms 晚`);
  assert.equal(SPLASH_MAX_MS, 10000);
  assert.equal(SPLASH_HOLD_MS, 300);
  assert.equal(SPLASH_GRACE_MS, 800);
});

// ---------------- 什么时候退 ----------------
test('splashExitHome：资料 100ms 就好、waitLetters 在 800ms resolve 0 → 1100ms 才 update，1099ms 还没', async () => {
  const s = setup({ elapsed: 0, lettersAt: 800 });
  assert.equal(s.log.waitArgs.length, 1, 'startSplash 一开始就叫 waitLetters');
  assert.equal(s.log.waitArgs[0][0], s.el, '等的是开场元素');
  assert.equal(s.log.waitArgs[0][1].setTimer, s.clock.setTimer, '保底计时用注入的 setTimer');
  assert.equal(s.log.waitArgs[0][1].reduced(), false, '减少动态的判断照传');
  await s.clock.advance(100);
  const p = splashExitHome(s.update(), { morph: false, onError: s.onError });
  await s.clock.advance(999);
  assert.equal(s.clock.now, 1099);
  assert.equal(s.log.updates, 0, '1099ms 还没');
  await s.clock.advance(1);
  assert.equal(s.log.updates, 1, '1100ms（800＋300）才 update');
  assert.equal(await stateOf(p), 'pending', '淡出还没完');
});

test('splashExitHome：waitLetters resolve 250（字出完已经 250ms）→ 再等 50ms；resolve 900 → 不再等', async () => {
  const a = setup({ elapsed: 250, lettersAt: 800 });
  splashExitHome(a.update(), { morph: false, onError: a.onError });
  await a.clock.advance(849);
  assert.equal(a.log.updates, 0, '849ms 还没');
  await a.clock.advance(1);
  assert.equal(a.log.updates, 1, '800＋(300−250)＝850ms');

  const b = setup({ elapsed: 900, lettersAt: 800 });
  splashExitHome(b.update(), { morph: false, onError: b.onError });
  await b.clock.advance(799);
  assert.equal(b.log.updates, 0, '799ms 还没');
  await b.clock.advance(1);
  assert.equal(b.log.updates, 1, '字早就出完超过 300ms：waitLetters 一回来（800ms）就退');
});

test('splashExitHome：waitLetters 早就好、资料 2000ms 才好 → 呼叫的当下就开始退（不再多等 300ms）', async () => {
  const s = setup({ elapsed: 0, lettersAt: 800 });
  await s.clock.advance(2000);
  splashExitHome(s.update(), { morph: false, onError: s.onError });
  await s.clock.advance(0);
  assert.equal(s.clock.now, 2000);
  assert.equal(s.log.updates, 1, '时间没往前走就 update 了');
  assert.equal(s.el.fades.length, 1, '同时开始淡出');
});

// ---------------- lettersDone ----------------
const anim = (startTime, endTime, extra = {}) => ({
  finished: Promise.resolve(), startTime, effect: { getComputedTiming: () => ({ endTime }) }, ...extra,
});
const wordWith = (getAnimations) => ({ querySelector: (sel) => (sel === '.splash-word' ? { getAnimations } : null) });
const elWith = (anims) => wordWith((opts) => {
  assert.deepEqual(opts, { subtree: true }, '要连字母（子元素）的动画一起拿');
  return anims;
});
// 跑 lettersDone，推进 ms 毫秒后看结果（'pending'＝还没 resolve）
async function letters(el, { ms = 0, reduced = false, timeline } = {}) {
  const clock = fakeClock();
  let got = 'pending';
  lettersDone(el, { reduced: () => reduced, setTimer: clock.setTimer, timeline }).then((v) => { got = v; }, () => { got = 'rejected'; });
  await clock.advance(ms);
  return { got, clock, more: async (n) => { await clock.advance(n); return got; } };
}

test('lettersDone：两个假动画都 finished → resolve，不等保底；结束时间用 startTime＋getComputedTiming().endTime 的最大值，timeline.currentTime 比它多 120 → resolve 120；读不到 → 0', async () => {
  // 100＋700＝800、50＋800＝850 → 结束 850；现在 970 → 120（时间没往前走：没等保底）
  assert.equal((await letters(elWith([anim(100, 700), anim(50, 800)]), { timeline: { currentTime: 970 } })).got, 120);
  assert.equal((await letters(elWith([anim(50, 800), anim(100, 700)]), { timeline: { currentTime: 970 } })).got, 120, '顺序反过来也取最大');
  assert.equal((await letters(elWith([anim(100, 700)]), { timeline: { currentTime: 500 } })).got, 0, '现在比结束早：0，不是负数');
  const unreadable = [
    ['startTime 是 null', [anim(null, 800)], { currentTime: 970 }],
    ['endTime 不是数字', [anim(100, 'auto')], { currentTime: 970 }],
    ['endTime 是 Infinity', [anim(100, Infinity)], { currentTime: 970 }],
    ['getComputedTiming 丢错', [{ finished: Promise.resolve(), startTime: 100, effect: { getComputedTiming() { throw new Error('x'); } } }], { currentTime: 970 }],
    ['没有 effect', [{ finished: Promise.resolve(), startTime: 100 }], { currentTime: 970 }],
    ['一个读得到、一个读不到', [anim(100, 700), anim(null, 800)], { currentTime: 970 }],
    ['没有 timeline', [anim(100, 700)], undefined],
    ['currentTime 是 null', [anim(100, 700)], { currentTime: null }],
  ];
  for (const [name, anims, timeline] of unreadable) {
    assert.equal((await letters(elWith(anims), { timeline })).got, 0, name);
  }
});

test('lettersDone：getAnimations 回空阵列 → 马上 resolve 0；一个永远不 finish → 1600ms（800＋800）resolve 0；减少动态 → 1100ms（300＋800）；finished reject 当完成；没有 getAnimations 或它丢错 → 只等保底', async () => {
  assert.equal((await letters(elWith([]), { timeline: { currentTime: 5 } })).got, 0, '空阵列：马上 0（CSS 没载到＝当作刚出完）');

  const never = () => elWith([anim(0, 800, { finished: new Promise(() => {}) })]);
  const n = await letters(never(), { ms: 1599, timeline: { currentTime: 2000 } });
  assert.equal(n.got, 'pending', '1599ms 还在等');
  assert.equal(await n.more(1), 0, '1600ms 保底到：0');

  const r = await letters(never(), { ms: 1099, reduced: true, timeline: { currentTime: 2000 } });
  assert.equal(r.got, 'pending', '减少动态 1099ms 还在等');
  assert.equal(await r.more(1), 0, '减少动态 1100ms 保底到：0');

  // 一个 reject、一个正常：都当完成，照样算（0＋800＝800、0＋700＝700 → 结束 800；现在 830 → 30）
  const rejected = Promise.reject(new Error('取消了'));
  assert.equal((await letters(elWith([anim(0, 800, { finished: rejected }), anim(0, 700)]), { timeline: { currentTime: 830 } })).got, 30);

  const graceOnly = [
    ['没有 getAnimations', { querySelector: () => ({}) }],
    ['getAnimations 丢错', wordWith(() => { throw new Error('坏'); })],
    ['getAnimations 回的不是阵列', wordWith(() => null)],
    ['找不到 .splash-word', { querySelector: () => null }],
    ['el 没有 querySelector', {}],
    ['el 是 null', null],
  ];
  for (const [name, el] of graceOnly) {
    const g = await letters(el, { ms: 1599, timeline: { currentTime: 2000 } });
    assert.equal(g.got, 'pending', `${name}：1599ms 还在等`);
    assert.equal(await g.more(1), 0, `${name}：1600ms 保底到：0（不 reject）`);
  }
});

// ---------------- 出错只有一条路 ----------------
test('splashExitHome：开场不在 → 同步 update；update 丢错 → 同步交给 onError、splashExitHome 不丢、promise resolve', async () => {
  _resetSplash();
  assert.equal(splashActive(), false);
  let n = 0;
  const errors = [];
  const p = splashExitHome(() => { n += 1; }, { morph: true, onError: (e) => errors.push(e) });
  assert.equal(n, 1, '同步执行');
  assert.equal(await stateOf(p), 'resolved');

  const boom = new Error('mountShell 坏了');
  let p2;
  assert.doesNotThrow(() => { p2 = splashExitHome(() => { throw boom; }, { morph: true, onError: (e) => errors.push(e) }); });
  assert.deepEqual(errors, [boom], '同步交给 onError');
  assert.equal(await stateOf(p2), 'resolved', '不 reject');
});

test('splashExitHome：update 丢错 → 开场移除、onEnd 一次、onError 收到那个错、promise resolve', async () => {
  // 顺序：淡出那条是 update 之后才开始退（onEnd）；exitFx 那条是包好的 update 先藏开场、叫 onEnd 再跑 update。两条都是 onEnd 在 onError 之前
  for (const [name, morph, order] of [['不缩卡（淡出）', false, ['update', 'end', 'error']], ['缩卡（exitFx）', true, ['end', 'update', 'error']]]) {
    const s = setup();
    const boom = new Error(`坏：${name}`);
    const p = splashExitHome(s.update(() => { throw boom; }), { morph, onError: s.onError });
    await s.clock.advance(2000);
    assert.deepEqual(s.log.errors, [boom], `${name}：onError 收到那个错`);
    assert.equal(s.log.ends, 1, `${name}：onEnd 一次`);
    assert.deepEqual(s.log.order, order, `${name}：开场先退（onEnd），再交给 onError`);
    assert.equal(s.el.removed, true, `${name}：开场移除`);
    assert.equal(s.el.hidden, true, name);
    assert.equal(splashActive(), false, name);
    assert.equal(await stateOf(p), 'resolved', `${name}：promise resolve`);
  }
});

test('splashExitHome：update 回传 promise（不是同步函数）→ 当成错误交给 onError（async 的错会被 View Transitions 吞掉）', async () => {
  for (const [name, morph] of [['不缩卡', false], ['缩卡', true]]) {
    const s = setup();
    const p = splashExitHome(() => Promise.resolve(), { morph, onError: s.onError });
    await s.clock.advance(2000);
    assert.equal(s.log.errors.length, 1, name);
    assert.ok(s.log.errors[0] instanceof TypeError, `${name}：${s.log.errors[0]}`);
    assert.equal(s.el.removed, true, name);
    assert.equal(await stateOf(p), 'resolved', name);
  }
});

// ---------------- 怎么退 ----------------
test('splashExitHome：morph false、减少动态、或 vt() false → 不走 exitFx，update 之后开场淡出（减少动态 200ms、其他 300ms）', async () => {
  for (const [name, opts, morph, ms] of [
    ['morph false（深链进卡包）', {}, false, 300],
    ['减少动态', { reduced: true }, true, 200],
    ['vt() false（不支援）', { vt: false }, true, 300],
  ]) {
    const s = setup(opts);
    let fadesAtUpdate = null;
    const p = splashExitHome(s.update(() => { fadesAtUpdate = s.el.fades.length; }), { morph, onError: s.onError });
    await s.clock.advance(1100);
    assert.equal(s.log.updates, 1, name);
    assert.equal(s.log.exitCalls, 0, `${name}：不走 exitFx`);
    assert.equal(fadesAtUpdate, 0, `${name}：update 的时候还没开始淡出`);
    assert.equal(s.el.fades.length, 1, `${name}：update 之后淡出一次`);
    assert.deepEqual(s.el.fades[0].keyframes, [{ opacity: 1 }, { opacity: 0 }], name);
    assert.equal(s.el.fades[0].options.duration, ms, name);
    assert.equal(s.log.ends, 1, name);
    assert.equal(s.el.removed, false, `${name}：淡出中还在`);
    await s.clock.advance(ms - 1);
    assert.equal(s.el.removed, false, `${name}：${ms - 1}ms 还在`);
    assert.equal(await stateOf(p), 'pending', name);
    await s.clock.advance(1);
    assert.equal(s.el.removed, true, `${name}：淡完移除`);
    assert.equal(s.el.hidden, true, name);
    assert.equal(await stateOf(p), 'resolved', name);
  }
});

test('splashExitHome：走 exitFx 时，update 被呼叫的那一刻开场已经 hidden、onEnd 已经呼叫；exitFx 结束后开场元素才移除；exitFx reject → onError 收到、开场照样移除', async () => {
  const s = setup();
  const seen = [];
  const p = splashExitHome(s.update(() => seen.push({ hidden: s.el.hidden, ends: s.log.ends, removed: s.el.removed })), { morph: true, onError: s.onError });
  await s.clock.advance(1100);
  assert.equal(s.log.exitCalls, 1, '走 exitFx');
  assert.equal(s.log.updates, 0, 'update 等 exitFx 的回呼（下一帧）');
  await s.clock.advance(16);
  assert.deepEqual(seen, [{ hidden: true, ends: 1, removed: false }], 'update 那一刻：开场已经 hidden、onEnd 已经呼叫、元素还没移除');
  assert.equal(s.el.fades.length, 0, '走 exitFx 不另外淡出');
  await s.clock.advance(499);
  assert.equal(s.el.removed, false, 'exitFx 还没结束：元素还在');
  assert.equal(await stateOf(p), 'pending');
  await s.clock.advance(1);
  assert.equal(s.el.removed, true, 'exitFx 结束才移除');
  assert.equal(s.log.ends, 1);
  assert.deepEqual(s.log.errors, []);
  assert.equal(await stateOf(p), 'resolved');

  const r = setup();
  const boom = new Error('坏');
  const p2 = splashExitHome(r.update(() => { throw boom; }), { morph: true, onError: r.onError });
  await r.clock.advance(1116);
  assert.deepEqual(r.log.errors, [boom], 'exitFx reject → onError 收到');
  assert.equal(r.el.removed, true, '开场照样移除');
  assert.equal(r.log.ends, 1);
  assert.equal(await stateOf(p2), 'resolved');
});

test('splashExitHome 等 ready 的时候收到 jizhang:blocked（或 onDepthChange 给 1、或 10 秒保险）→ update 当下被呼叫一次、开场淡出、onEnd 一次；之后 ready 到了 update 不会再被呼叫', async () => {
  for (const [name, trigger, opts] of [
    ['jizhang:blocked', (s) => s.win.fire('jizhang:blocked'), {}],
    ['onDepthChange 给 1', (s) => s.depthTo(1), {}],
    ['10 秒保险', (s) => s.clock.advance(SPLASH_MAX_MS - s.clock.now), { letters: () => new Promise(() => {}) }],
  ]) {
    const s = setup(opts);
    await s.clock.advance(500);
    const p = splashExitHome(s.update(), { morph: true, onError: s.onError });
    await s.clock.advance(100);
    assert.equal(s.log.updates, 0, `${name}：还在等字出完`);
    const t = trigger(s);
    if (!t) assert.equal(s.log.updates, 1, `${name}：update 当下（同步）被呼叫`);
    await t;
    assert.equal(s.log.updates, 1, `${name}：update 一次`);
    assert.equal(s.log.exitCalls, 0, `${name}：不走 exitFx`);
    assert.equal(s.el.fades.length, 1, `${name}：开场淡出`);
    assert.equal(s.el.fades[0].options.duration, 200, `${name}：照 splashLeave 的 0.2 秒`);
    assert.equal(s.log.ends, 1, name);
    assert.equal(splashActive(), false, name);
    await s.clock.advance(3000);
    assert.equal(s.log.updates, 1, `${name}：ready 到了也不再 update`);
    assert.equal(s.log.exitCalls, 0, name);
    assert.equal(s.el.removed, true, name);
    assert.equal(s.log.ends, 1, name);
    assert.equal(await stateOf(p), 'resolved', name);
  }
});

test('exitFx 已经开始、回呼还没跑时来了 splashLeave → update 只被呼叫一次（由回呼呼叫）', async () => {
  let callback = null;
  const holdFx = (clock, log) => ({ update }) => {
    log.exitCalls += 1;
    return new Promise((resolve, reject) => {
      callback = () => { try { update(); resolve(); } catch (e) { reject(e); } };
    });
  };
  const s = setup({ exitFx: holdFx });
  const p = splashExitHome(s.update(), { morph: true, onError: s.onError });
  await s.clock.advance(1100);
  assert.equal(s.log.exitCalls, 1);
  assert.ok(callback, 'exitFx 已经开始');
  splashLeave();
  s.win.fire('jizhang:blocked');
  s.depthTo(1);
  await s.clock.advance(SPLASH_MAX_MS);
  assert.equal(s.log.updates, 0, 'splashLeave 什么都不做（不抢着跑 update）');
  assert.equal(s.el.fades.length, 0, '也不淡出');
  assert.equal(s.el.hidden, false);
  callback();
  assert.equal(s.log.updates, 1, '回呼照常执行 update');
  assert.equal(s.el.hidden, true, '回呼照常藏开场');
  await s.clock.advance(100);
  assert.equal(s.log.updates, 1);
  assert.equal(s.el.removed, true);
  assert.equal(s.log.ends, 1);
  assert.equal(await stateOf(p), 'resolved');
});

// Task 12d（裁定 12d-1）：update 拿到 { morph }——首页靠它决定后叠两张要不要滑上来（只在真的缩卡那次播）
test('splashExitHome：update 一律拿到 { morph }；只有走 exitFx（开场缩成首页卡）的回呼是 true，其他路（开场不在、不缩卡、减少动态、不支援、被叫走、10 秒保险、exitFx 丢错或没呼叫 update、开场被换掉）都是 false', async () => {
  const record = () => { const got = []; return { got, update: (...a) => { got.push(a); } }; };
  const holdFx = (box) => (clock, log) => ({ update }) => {
    log.exitCalls += 1;
    return new Promise((resolve) => { box.callback = () => { update(); resolve(); }; });
  };
  const cases = [
    ['缩卡（exitFx 的回呼）', true, async () => {
      const s = setup();
      const r = record();
      splashExitHome(r.update, { morph: true, onError: s.onError });
      await s.clock.advance(2000);
      assert.equal(s.log.exitCalls, 1, '有走 exitFx');
      return r.got;
    }],
    ['缩卡：exitFx 开始后才来 splashLeave（回呼照常执行）', true, async () => {
      const box = {};
      const s = setup({ exitFx: holdFx(box) });
      const r = record();
      splashExitHome(r.update, { morph: true, onError: s.onError });
      await s.clock.advance(1100);
      splashLeave();
      box.callback();
      await s.clock.advance(100);
      return r.got;
    }],
    ['开场不在', false, async () => {
      _resetSplash();
      const r = record();
      splashExitHome(r.update, { morph: true });
      return r.got;
    }],
    ['morph false（深链进卡包）', false, async () => {
      const s = setup();
      const r = record();
      splashExitHome(r.update, { morph: false, onError: s.onError });
      await s.clock.advance(2000);
      return r.got;
    }],
    ['减少动态', false, async () => {
      const s = setup({ reduced: true });
      const r = record();
      splashExitHome(r.update, { morph: true, onError: s.onError });
      await s.clock.advance(2000);
      return r.got;
    }],
    ['vt() false（不支援）', false, async () => {
      const s = setup({ vt: false });
      const r = record();
      splashExitHome(r.update, { morph: true, onError: s.onError });
      await s.clock.advance(2000);
      return r.got;
    }],
    ['等字出完时被 splashLeave 叫走', false, async () => {
      const s = setup();
      const r = record();
      splashExitHome(r.update, { morph: true, onError: s.onError });
      await s.clock.advance(100);
      splashLeave();
      await s.clock.advance(2000);
      return r.got;
    }],
    ['10 秒保险', false, async () => {
      const s = setup({ letters: () => new Promise(() => {}) });
      const r = record();
      splashExitHome(r.update, { morph: true, onError: s.onError });
      await s.clock.advance(SPLASH_MAX_MS + 1000);
      return r.got;
    }],
    ['exitFx 同步丢错', false, async () => {
      const s = setup({ exitFx: (clock, log) => () => { log.exitCalls += 1; throw new Error('exitFx 坏了'); } });
      const r = record();
      splashExitHome(r.update, { morph: true, onError: s.onError });
      await s.clock.advance(2000);
      assert.equal(s.log.exitCalls, 1, '有试 exitFx');
      return r.got;
    }],
    ['exitFx resolve 却没呼叫 update', false, async () => {
      const s = setup({ exitFx: (clock, log) => () => { log.exitCalls += 1; return Promise.resolve(); } });
      const r = record();
      splashExitHome(r.update, { morph: true, onError: s.onError });
      await s.clock.advance(2000);
      assert.equal(s.log.exitCalls, 1, '有试 exitFx');
      return r.got;
    }],
    ['等的时候开场被换掉（_resetSplash）', false, async () => {
      const s = setup();
      const r = record();
      splashExitHome(r.update, { morph: true, onError: s.onError });
      _resetSplash();
      await s.clock.advance(2000);
      assert.equal(s.log.exitCalls, 0, '不走 exitFx');
      return r.got;
    }],
  ];
  for (const [name, want, go] of cases) {
    const got = await go();
    assert.equal(got.length, 1, `${name}：update 一次`);
    assert.deepEqual(got[0], [{ morph: want }], `${name}：update 的参数`);
  }
});

// ---------------- 保险分支（修正回合 1，裁定 11-2） ----------------
const FADE_SPARE_MS = 100; // js/splash.js 里同名常数（没 export）：淡出的 finished 不来时多等这么久
// 淡出动画的 finished 永远不来（在背景、浏览器卡住）
const stuckAnimate = (el) => {
  el.animate = function animate(keyframes, options) {
    const anim = { keyframes, options, finished: new Promise(() => {}), cancel() {} };
    this.fades.push(anim);
    return anim;
  };
};

test('保险：淡出动画的 finished 永远不来 → 多 FADE_SPARE_MS（100ms）后开场移除、splashExitHome 的 promise resolve', async () => {
  // splashLeave：0.2 秒＋100ms
  const a = setup();
  stuckAnimate(a.el);
  splashLeave();
  assert.equal(a.el.fades.length, 1);
  await a.clock.advance(200 + FADE_SPARE_MS - 1);
  assert.equal(a.el.removed, false, `${200 + FADE_SPARE_MS - 1}ms 还在`);
  await a.clock.advance(1);
  assert.equal(a.el.removed, true, `${200 + FADE_SPARE_MS}ms 移除`);
  assert.equal(a.el.hidden, true);

  // splashExitHome 不缩卡：ready 1100ms＋淡出 300ms＋100ms
  const b = setup();
  stuckAnimate(b.el);
  const p = splashExitHome(b.update(), { morph: false, onError: b.onError });
  await b.clock.advance(1100);
  assert.equal(b.log.updates, 1);
  await b.clock.advance(300 + FADE_SPARE_MS - 1);
  assert.equal(b.el.removed, false);
  assert.equal(await stateOf(p), 'pending', '开场还没移除：promise 还在等');
  await b.clock.advance(1);
  assert.equal(b.el.removed, true, '1100＋300＋100ms 移除');
  assert.equal(await stateOf(p), 'resolved', 'boot 的 await 不会卡住');
  assert.deepEqual(b.log.errors, []);
});

test('保险：exitFx 同步丢错 → update 照跑一次、onEnd 一次、开场马上移除、promise resolve；exitFx 自己的错不交给 onError（首页照样画好），update 丢的错照样交给 onError', async () => {
  const throwing = (clock, log) => () => { log.exitCalls += 1; throw new Error('exitFx 坏了'); };
  const s = setup({ exitFx: throwing });
  const p = splashExitHome(s.update(), { morph: true, onError: s.onError });
  await s.clock.advance(1100);
  assert.equal(s.log.exitCalls, 1, '有试 exitFx');
  assert.equal(s.log.updates, 1, 'update 照跑一次');
  assert.equal(s.log.ends, 1, 'onEnd 一次');
  assert.deepEqual(s.log.order, ['end', 'update'], '先开始退（onEnd），再画首页');
  assert.deepEqual(s.log.errors, [], 'exitFx 的错不交给 onError');
  assert.equal(s.el.removed, true, '开场马上移除（不淡出）');
  assert.equal(s.el.fades.length, 0);
  assert.equal(await stateOf(p), 'resolved');
  await s.clock.advance(SPLASH_MAX_MS);
  assert.equal(s.log.updates, 1, '之后也不会再跑');

  const r = setup({ exitFx: throwing });
  const boom = new Error('mountShell 坏了');
  const p2 = splashExitHome(r.update(() => { throw boom; }), { morph: true, onError: r.onError });
  await r.clock.advance(1100);
  assert.deepEqual(r.log.errors, [boom], 'update 丢的错照样交给 onError');
  assert.equal(r.el.removed, true);
  assert.equal(await stateOf(p2), 'resolved');
});

test('保险：exitFx resolve 却没呼叫 update → update 照跑一次、onEnd 一次、开场移除、promise resolve', async () => {
  const lazy = (clock, log) => () => { log.exitCalls += 1; return Promise.resolve(); };
  const s = setup({ exitFx: lazy });
  const p = splashExitHome(s.update(), { morph: true, onError: s.onError });
  await s.clock.advance(1100);
  assert.equal(s.log.exitCalls, 1);
  assert.equal(s.log.updates, 1, 'update 照跑一次');
  assert.equal(s.log.ends, 1);
  assert.deepEqual(s.log.errors, []);
  assert.equal(s.el.removed, true);
  assert.equal(await stateOf(p), 'resolved');
  await s.clock.advance(SPLASH_MAX_MS);
  assert.equal(s.log.updates, 1, '之后也不会再跑');
});

test('onEnd：splashLeave、splashExitHome、10 秒保险，不管走哪条、走几次，都只呼叫一次', async () => {
  const runs = [
    ['splashLeave 两次 → splashExitHome → 10 秒', async (s) => {
      splashLeave(); splashLeave();
      await splashExitHome(s.update(), { morph: true, onError: s.onError });
    }],
    ['splashExitHome（淡出）→ splashLeave → blocked → 10 秒', async (s) => {
      splashExitHome(s.update(), { morph: false, onError: s.onError });
      await s.clock.advance(1100);
      splashLeave(); s.win.fire('jizhang:blocked');
    }],
    ['splashExitHome（exitFx）→ splashLeave → 10 秒', async (s) => {
      splashExitHome(s.update(), { morph: true, onError: s.onError });
      await s.clock.advance(1120);
      splashLeave();
    }],
    ['10 秒 → splashLeave → splashExitHome 两次', async (s) => {
      await s.clock.advance(SPLASH_MAX_MS);
      splashLeave();
      await splashExitHome(s.update(), { morph: true, onError: s.onError });
      await splashExitHome(s.update(), { morph: false, onError: s.onError });
    }],
  ];
  for (const [name, run] of runs) {
    const s = setup({ letters: name.startsWith('10 秒') ? () => new Promise(() => {}) : undefined });
    await run(s);
    await s.clock.advance(SPLASH_MAX_MS + 1000);
    assert.equal(s.log.ends, 1, name);
    assert.equal(s.el.removed, true, name);
  }
});

test('splashLeave：只有第一次淡出；之后 splashActive() false、splashExitHome 直接 update', async () => {
  const s = setup();
  assert.equal(splashActive(), true);
  splashLeave();
  splashLeave();
  assert.equal(s.el.fades.length, 1, '只淡出一次');
  assert.deepEqual(s.el.fades[0].keyframes, [{ opacity: 1 }, { opacity: 0 }]);
  assert.equal(s.el.fades[0].options.duration, 200);
  assert.equal(splashActive(), false);
  let n = 0;
  splashExitHome(() => { n += 1; }, { morph: true, onError: s.onError });
  assert.equal(n, 1, '同步 update');
  await s.clock.advance(199);
  assert.equal(s.el.removed, false);
  await s.clock.advance(1);
  assert.equal(s.el.removed, true, '0.2 秒后移除');
  assert.equal(s.el.hidden, true);
  splashLeave();
  assert.equal(s.el.fades.length, 1);
});

test('开场还在时浮层打开（onDepthChange 给 1）→ 开场马上淡出，不等字母', async () => {
  const s = setup();
  assert.equal(s.depthFns.size, 1, 'startSplash 有订 onDepthChange');
  s.depthTo(0);
  assert.equal(s.el.fades.length, 0, '深度 0 不算');
  s.depthTo(1);
  assert.equal(s.clock.now, 0, '字母还没出完');
  assert.equal(s.el.fades.length, 1, '马上淡出');
  assert.equal(splashActive(), false);
  assert.equal(s.log.ends, 1);
  assert.equal(s.depthFns.size, 0, '退了就不再订');
  await s.clock.advance(200);
  assert.equal(s.el.removed, true);
});

test('开场还在时收到 jizhang:blocked → 开场马上淡出', async () => {
  const s = setup();
  assert.equal(s.win.count('jizhang:blocked'), 1, 'startSplash 有听 jizhang:blocked');
  s.win.fire('jizhang:blocked');
  assert.equal(s.el.fades.length, 1, '马上淡出');
  assert.equal(splashActive(), false);
  assert.equal(s.log.ends, 1);
  assert.equal(s.win.count('jizhang:blocked'), 0, '退了就不再听');
  await s.clock.advance(200);
  assert.equal(s.el.removed, true);
});

test('splashStatus：开场还在 → 字出现在 .splash-status；退场后什么都不做', async () => {
  const s = setup();
  splashStatus('正在准备资料…');
  assert.equal(s.el.status.textContent, '正在准备资料…');
  splashStatus('正在载入…');
  assert.equal(s.el.status.textContent, '正在载入…');
  splashLeave();
  splashStatus('之后的字');
  assert.equal(s.el.status.textContent, '正在载入…', '退场后不再写');
  _resetSplash();
  assert.doesNotThrow(() => splashStatus('没有开场'));
});

test('10 秒保险：一直没退 → 10000ms 后开场淡出移除', async () => {
  const s = setup();
  await s.clock.advance(SPLASH_MAX_MS - 1);
  assert.equal(splashActive(), true, '9999ms 还在');
  assert.equal(s.el.fades.length, 0);
  await s.clock.advance(1);
  assert.equal(splashActive(), false, '10000ms 开始退');
  assert.equal(s.el.fades.length, 1);
  assert.equal(s.el.fades[0].options.duration, 200);
  assert.equal(s.log.ends, 1);
  await s.clock.advance(200);
  assert.equal(s.el.removed, true);
});

test('没有 #splash（旧 HTML）或 <html> 有 no-splash → splashActive() false、splashExitHome 直接 update、onEnd 不呼叫', async () => {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const asked = [];
  const cases = [
    ['el 是 null', () => ({ el: null })],
    ['默认参数：document.getElementById 找不到 #splash', () => {
      Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: { getElementById: (id) => { asked.push(id); return null; } } });
      return {};
    }],
    ['<html> 有 no-splash（重新整理）', (clock) => ({ el: fakeSplash(clock, { htmlClasses: ['no-splash'] }) })],
  ];
  try {
    for (const [name, mk] of cases) {
      _resetSplash();
      const clock = fakeClock();
      const win = fakeWin();
      const depthFns = new Set();
      let ends = 0;
      let waits = 0;
      const extra = mk(clock);
      startSplash({
        ...extra,
        win,
        setTimer: clock.setTimer,
        reduced: () => false,
        vt: () => true,
        exitFx: () => { throw new Error('不该走 exitFx'); },
        waitLetters: () => { waits += 1; return Promise.resolve(0); },
        onDepthChange: (fn) => { depthFns.add(fn); return () => depthFns.delete(fn); },
        onEnd: () => { ends += 1; },
      });
      assert.equal(splashActive(), false, name);
      assert.equal(waits, 0, `${name}：不等字母`);
      assert.equal(depthFns.size, 0, `${name}：不订 onDepthChange`);
      assert.equal(win.count('jizhang:blocked'), 0, `${name}：不听 jizhang:blocked`);
      let n = 0;
      splashExitHome(() => { n += 1; }, { morph: true, onError: () => {} });
      assert.equal(n, 1, `${name}：直接 update`);
      splashLeave();
      splashStatus('x');
      await clock.advance(SPLASH_MAX_MS + 1000);
      assert.equal(ends, 0, `${name}：onEnd 不呼叫`);
      if (extra.el) assert.equal(extra.el.fades.length, 0, `${name}：不淡出`);
    }
    assert.deepEqual(asked, ['splash'], '默认参数找的是 #splash');
  } finally {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
    _resetSplash();
  }
});

test('import splash.js 不碰 document（Node 里 import 不丢错）', async () => {
  const saved = ['document', 'window'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const touched = [];
  for (const k of ['document', 'window']) {
    Object.defineProperty(globalThis, k, { configurable: true, get() { touched.push(k); throw new Error(`碰到 ${k}`); } });
  }
  try {
    // 加查询字串：重新执行一次 splash.js 的模组本体（它 import 的 view-fx.js、motion.js 已经载过）
    const m = await import(`../js/splash.js?fresh=${Date.now()}`);
    assert.equal(typeof m.startSplash, 'function');
    // 开场没启动：splashLeave／splashStatus／splashActive／splashExitHome 都不碰 document（tg-gone 的假 document 只有 createElement）
    m.splashLeave();
    m.splashStatus('正在载入…');
    assert.equal(m.splashActive(), false);
    let n = 0;
    await m.splashExitHome(() => { n += 1; }, { morph: true, onError: () => {} });
    assert.equal(n, 1);
    assert.deepEqual(touched, []);
  } finally {
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  }
});

test('splash.js 只 import view-fx.js（vtExit、vtSupported）与 ui/motion.js（reducedMotion）', () => {
  const src = stripComments(readFileSync(new URL('../js/splash.js', import.meta.url), 'utf8'));
  const imports = [...src.matchAll(/^import\s.*$/gm)].map((m) => m[0]);
  assert.deepEqual(imports, [
    "import { vtExit, vtSupported } from './view-fx.js';",
    "import { reducedMotion } from './ui/motion.js';",
  ]);
  assert.doesNotMatch(src, /\bimport\(/, '没有动态 import');
});

// ---------------- 登录页：等字出完才退（Task 12e，用户 12-13 停点 3 选「等字出完」） ----------------
// 没登录冷启动：mountLogin 第一句 splashLeaveWhenReady()。登录页照样马上画在开场底下，开场等 ready（跟进首页同一个：字出完＋停 0.3 秒）
// 才照一般退场淡出（不缩卡：减少动态 200ms、其他 300ms），开始退时呼叫 onEnd（状态栏换回来）。
const EXIT_MS = 300;          // js/splash.js 里同名常数（没 export）：一般退场淡出＝样品 exitSplash 的 300ms
const EXIT_REDUCED_MS = 200;  // 同上，减少动态效果＝样品 FX.fade

test('splashLeaveWhenReady：ready（800＋300＝1100ms）之前开场一直盖着（不淡、onEnd 不叫、监听还在）；1100ms 才淡出 300ms、不走 exitFx，淡完移除', async () => {
  const s = setup({ elapsed: 0, lettersAt: 800 }); // vt true、没有减少动态：进首页的话会缩卡；登录页一律不缩
  await s.clock.advance(60); // 登录页约 0.06 秒就画出来（停点 3 实测 0.063–0.067 秒）
  splashLeaveWhenReady();
  await s.clock.advance(1039);
  assert.equal(s.clock.now, 1099);
  assert.equal(s.el.fades.length, 0, '1099ms 还没淡');
  assert.equal(s.log.ends, 0, '还没开始退：onEnd 还没叫（状态栏还是开场的）');
  assert.equal(splashActive(), true, '等的期间开场还算盖着');
  assert.equal(s.win.count('jizhang:blocked'), 1, '等的期间还在听 jizhang:blocked');
  assert.equal(s.depthFns.size, 1, '等的期间还订着 onDepthChange');
  await s.clock.advance(1);
  assert.equal(s.el.fades.length, 1, '1100ms 开始淡出');
  assert.deepEqual(s.el.fades[0].keyframes, [{ opacity: 1 }, { opacity: 0 }]);
  assert.equal(s.el.fades[0].options.duration, EXIT_MS, '照一般退场 300ms（不是 splashLeave 的 200ms）');
  assert.equal(s.log.exitCalls, 0, '不走 exitFx（登录页没有首页卡可以缩）');
  assert.equal(s.log.ends, 1, '开始退：onEnd 一次');
  assert.equal(splashActive(), false);
  assert.equal(s.win.count('jizhang:blocked'), 0, '退了就不再听');
  assert.equal(s.depthFns.size, 0, '退了就不再订');
  await s.clock.advance(EXIT_MS - 1);
  assert.equal(s.el.removed, false, '淡出中还在');
  await s.clock.advance(1);
  assert.equal(s.el.removed, true, '淡完移除');
  assert.equal(s.el.hidden, true);
  await s.clock.advance(SPLASH_MAX_MS);
  assert.equal(s.el.fades.length, 1, '之后（含 10 秒保险）不会再淡');
  assert.equal(s.log.ends, 1);
});

test('splashLeaveWhenReady：跟进首页等同一个 ready——字出完已经 250ms → 850ms 就淡；登录页很晚才挂（资料慢，2000ms）→ 叫的当下就淡、不再多等 300ms', async () => {
  const a = setup({ elapsed: 250, lettersAt: 800 });
  splashLeaveWhenReady();
  await a.clock.advance(849);
  assert.equal(a.el.fades.length, 0, '849ms 还没');
  await a.clock.advance(1);
  assert.equal(a.el.fades.length, 1, '800＋(300−250)＝850ms');
  assert.equal(a.el.fades[0].options.duration, EXIT_MS);

  const b = setup({ elapsed: 0, lettersAt: 800 });
  await b.clock.advance(2000);
  splashLeaveWhenReady();
  await b.clock.advance(0);
  assert.equal(b.clock.now, 2000);
  assert.equal(b.el.fades.length, 1, '时间没往前走就开始淡');
  assert.equal(b.el.fades[0].options.duration, EXIT_MS);
  assert.equal(b.log.ends, 1);
});

test('splashLeaveWhenReady：减少动态效果 → 一样等 ready，淡出 200ms（样品 FX.fade），不走 exitFx', async () => {
  const s = setup({ reduced: true });
  splashLeaveWhenReady();
  await s.clock.advance(1099);
  assert.equal(s.el.fades.length, 0, '1099ms 还没淡');
  await s.clock.advance(1);
  assert.equal(s.el.fades.length, 1, '1100ms 开始淡出');
  assert.equal(s.el.fades[0].options.duration, EXIT_REDUCED_MS, '减少动态：200ms');
  assert.equal(s.log.exitCalls, 0);
  assert.equal(s.log.ends, 1);
  await s.clock.advance(EXIT_REDUCED_MS - 1);
  assert.equal(s.el.removed, false);
  await s.clock.advance(1);
  assert.equal(s.el.removed, true, '200ms 淡完移除');
});

test('splashLeaveWhenReady 等字的时候来了 splashLeave（错误页、jizhang:blocked、对话框、10 秒保险）→ 照旧马上 0.2 秒淡掉、onEnd 一次；之后 ready 到了不再淡', async () => {
  for (const [name, trigger, opts] of [
    ['直接叫 splashLeave（renderFatal）', () => splashLeave(), {}],
    ['jizhang:blocked（阻挡画面）', (s) => s.win.fire('jizhang:blocked'), {}],
    ['onDepthChange 给 1（对话框）', (s) => s.depthTo(1), {}],
    ['10 秒保险（字母一直没出完）', (s) => s.clock.advance(SPLASH_MAX_MS - s.clock.now), { letters: () => new Promise(() => {}) }],
  ]) {
    const s = setup(opts);
    splashLeaveWhenReady();
    await s.clock.advance(500);
    assert.equal(s.el.fades.length, 0, `${name}：还在等字`);
    await trigger(s);
    assert.equal(s.el.fades.length, 1, `${name}：马上淡出`);
    assert.equal(s.el.fades[0].options.duration, 200, `${name}：照 splashLeave 的 0.2 秒`);
    assert.equal(s.log.ends, 1, name);
    assert.equal(splashActive(), false, name);
    await s.clock.advance(3000);
    assert.equal(s.el.fades.length, 1, `${name}：ready 到了也不再淡（等的那个不再做事）`);
    assert.equal(s.log.ends, 1, name);
    assert.equal(s.el.removed, true, name);
  }
});

test('splashLeaveWhenReady 等字的时候登录就成功了（splashExitHome）→ 进首页那条接手、照它的规矩退（缩卡／淡出）；等的那个不再做事、不会淡两次', async () => {
  // 缩卡：morph、支援 VT、没有减少动态 → 1100ms 走 exitFx，整段没有淡出
  const a = setup();
  splashLeaveWhenReady();
  await a.clock.advance(300);
  const got = [];
  const pa = splashExitHome((arg) => { got.push(arg); }, { morph: true, onError: a.onError });
  await a.clock.advance(799);
  assert.equal(got.length, 0, '1099ms 还没进首页');
  assert.equal(a.el.fades.length, 0, '1099ms 还没淡');
  await a.clock.advance(1);
  assert.equal(a.log.exitCalls, 1, '1100ms 走 exitFx（进首页那条接手）');
  assert.equal(a.el.fades.length, 0, '等的那个没有淡');
  await a.clock.advance(SPLASH_MAX_MS);
  assert.deepEqual(got, [{ morph: true }], 'update 一次、真的缩卡');
  assert.equal(a.el.fades.length, 0, '整段都没有淡出（缩卡不淡）');
  assert.equal(a.log.ends, 1);
  assert.equal(a.el.removed, true);
  assert.equal(await stateOf(pa), 'resolved');

  // 不缩卡（深链进卡包）：1100ms 先画首页、再淡出一次 300ms
  const b = setup();
  splashLeaveWhenReady();
  await b.clock.advance(300);
  const pb = splashExitHome(b.update(), { morph: false, onError: b.onError });
  await b.clock.advance(800);
  assert.equal(b.log.updates, 1, '1100ms 进首页');
  assert.equal(b.el.fades.length, 1, '只淡一次');
  assert.equal(b.el.fades[0].options.duration, EXIT_MS);
  assert.deepEqual(b.log.order, ['update', 'end'], '照进首页那条的顺序：先画首页、再开始退');
  await b.clock.advance(SPLASH_MAX_MS);
  assert.equal(b.el.fades.length, 1, '之后也不会再淡');
  assert.equal(b.log.ends, 1);
  assert.equal(await stateOf(pb), 'resolved');
});

test('splashLeaveWhenReady 连叫两次 → 只算一次：ready 时淡一次、onEnd 一次', async () => {
  const s = setup();
  splashLeaveWhenReady();
  await s.clock.advance(200);
  splashLeaveWhenReady();
  await s.clock.advance(899);
  assert.equal(s.el.fades.length, 0, '1099ms 还没淡');
  await s.clock.advance(1);
  assert.equal(s.el.fades.length, 1, '1100ms 淡一次');
  assert.equal(s.el.fades[0].options.duration, EXIT_MS);
  await s.clock.advance(SPLASH_MAX_MS);
  assert.equal(s.el.fades.length, 1, '之后不会再淡');
  assert.equal(s.log.ends, 1);
  assert.equal(s.el.removed, true);
});

test('进首页那条已经在等（splashExitHome 挂着）才叫 splashLeaveWhenReady → 不影响进首页：1100ms 照样缩卡、update 一次、没有淡出', async () => {
  const s = setup();
  const got = [];
  splashExitHome((arg) => { got.push(arg); }, { morph: true, onError: s.onError });
  await s.clock.advance(200);
  splashLeaveWhenReady();
  await s.clock.advance(899);
  assert.equal(got.length, 0, '1099ms 还没进首页（没有被抢着跑）');
  await s.clock.advance(SPLASH_MAX_MS);
  assert.equal(s.log.exitCalls, 1);
  assert.deepEqual(got, [{ morph: true }]);
  assert.equal(s.el.fades.length, 0);
  assert.equal(s.log.ends, 1);
});

test('splashLeaveWhenReady：开场不在（没启动、重新整理、已经退完）、已经在退、exitFx 已经开始、等的时候开场被换掉 → 什么都不做（不淡、不叫 onEnd、不碰 document）', async () => {
  // 开场没启动：不碰 document／window（fatal.js、login.js 在 Node 测试里也会走到）
  _resetSplash();
  const saved = ['document', 'window'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const touched = [];
  for (const k of ['document', 'window']) {
    Object.defineProperty(globalThis, k, { configurable: true, get() { touched.push(k); throw new Error(`碰到 ${k}`); } });
  }
  try {
    assert.doesNotThrow(() => splashLeaveWhenReady());
  } finally {
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  }
  assert.deepEqual(touched, [], '开场不在：不碰 document／window');

  // <html> 有 no-splash（重新整理）：startSplash 不启动
  const r = setup({ htmlClasses: ['no-splash'] });
  splashLeaveWhenReady();
  await r.clock.advance(SPLASH_MAX_MS + 1000);
  assert.equal(r.el.fades.length, 0, 'no-splash：不淡');
  assert.equal(r.log.ends, 0, 'no-splash：onEnd 不叫');

  // splashLeave 之后（已经在退）、退完之后：不多淡一次
  const l = setup();
  splashLeave();
  splashLeaveWhenReady();
  await l.clock.advance(3000);
  assert.equal(l.el.fades.length, 1, '已经在退：只有 splashLeave 那一次');
  assert.equal(l.el.fades[0].options.duration, 200);
  assert.equal(l.log.ends, 1);
  splashLeaveWhenReady();
  await l.clock.advance(3000);
  assert.equal(l.el.fades.length, 1, '已经退完：什么都不做');

  // exitFx 已经开始（回呼还没跑）：不淡、不藏，回呼照常
  let callback = null;
  const holdFx = (clock, log) => ({ update }) => {
    log.exitCalls += 1;
    return new Promise((resolve) => { callback = () => { update(); resolve(); }; });
  };
  const m = setup({ exitFx: holdFx });
  splashExitHome(m.update(), { morph: true, onError: m.onError });
  await m.clock.advance(1100);
  assert.ok(callback, 'exitFx 已经开始');
  splashLeaveWhenReady();
  await m.clock.advance(3000);
  assert.equal(m.el.fades.length, 0, 'exitFx 中：不淡');
  assert.equal(m.el.hidden, false, 'exitFx 中：也不藏（回呼才藏）');
  callback();
  await m.clock.advance(100);
  assert.equal(m.log.updates, 1);
  assert.equal(m.el.removed, true);
  assert.equal(m.log.ends, 1);

  // 等的时候开场被换掉（_resetSplash）：ready 到了也不淡
  const x = setup();
  splashLeaveWhenReady();
  _resetSplash();
  await x.clock.advance(SPLASH_MAX_MS);
  assert.equal(x.el.fades.length, 0, '开场被换掉：不淡');
  assert.equal(x.log.ends, 0, '开场被换掉：onEnd 不叫');
});

// ---------------- splashGone（每天一次、新版第一次的完整对账要等开场退完；用户 2026-12-21） ----------------
test('splashGone：没有开场（重新整理、已经退完）→ null（不用等）；开场盖着、正在退 → 一个 promise，开场真的移除才 resolve', async () => {
  const { splashGone } = await import('../js/splash.js');
  _resetSplash();
  assert.equal(splashGone(), null, '没有开场');
  for (const [name, opts, morph] of [['缩卡', {}, true], ['淡出', { vt: false }, true], ['深链进卡包', {}, false]]) {
    const s = setup(opts);
    let atUpdate;
    splashExitHome(() => { atUpdate = splashGone(); }, { morph, onError: s.onError });
    await s.clock.advance(1100 + 16);
    assert.ok(atUpdate && typeof atUpdate.then === 'function', `${name}：画首页的当下还在退`);
    assert.equal(s.el.removed, false, `${name}：还没移除`);
    assert.equal(await stateOf(atUpdate), 'pending', `${name}：还没退完`);
    await s.clock.advance(1000);
    assert.equal(s.el.removed, true, name);
    assert.equal(await stateOf(atUpdate), 'resolved', `${name}：移除了才 resolve`);
    assert.equal(splashGone(), null, `${name}：退完以后不用等`);
  }
  // 还盖着就被叫走（错误页、对话框、10 秒保险走的都是 splashLeave）：一样等到移除
  const s = setup();
  const shown = splashGone();
  assert.equal(await stateOf(shown), 'pending', '还盖着');
  splashLeave();
  assert.equal(await stateOf(shown), 'pending', '正在淡出');
  await s.clock.advance(1000);
  assert.equal(s.el.removed, true);
  assert.equal(await stateOf(shown), 'resolved', '叫走的也会 resolve');
});
