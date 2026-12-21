// js/splash.js：开场怎么退、什么时候退。画面本身是 js/splash-c.js（tests/splash-c.test.js）。
// 2026-12-21 换 C 款时照新的改（用户同意）：等「字母动画」改成等 C 款播完（done）；退场一律 0.18 秒淡掉、不再缩成首页卡；
// 等资料有上限（SPLASH_MAX_MS），到了也进首页；播完还没好才写「正在读取…」；点一下跳过时不会顺便按到首页。
// 全部用假的：假时间（fakeClock）、假开场元素（fakeSplash）、假 opening（window.__splashC）、假 onDepthChange、假 win。
// 每条测试开头 setup() 会先 _resetSplash()（模组单例）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, blockAfter } from './helpers/css-tokens.js';
import { stripComments } from './helpers/strip-comments.js';
import { REMIND_TEXT } from '../js/ui/remind-page.js';
import {
  SPLASH_MAX_MS, SPLASH_WAIT_TEXT, SPLASH_FADE_MS,
  startSplash, splashActive, splashGone, splashLeave, splashLeaveWhenReady, splashExitHome, _resetSplash,
} from '../js/splash.js';

const END = 1650;   // C 款播完（js/splash-c.js）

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
    async to(ms) { await this.advance(ms - now); },
  };
}

// 假开场元素：.splash-status；animate() 记下每一次淡出，finished 照假时间在 duration 到时 resolve
function fakeSplash(clock, { htmlClasses = [] } = {}) {
  const status = { textContent: '' };
  return {
    hidden: false,
    removed: false,
    fades: [],
    status,
    ownerDocument: { documentElement: { classList: { contains: (c) => htmlClasses.includes(c) } } },
    querySelector: (sel) => (sel === '.splash-status' ? status : null),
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
  let ls = [];
  const cap = (o) => (typeof o === 'object' ? !!o.capture : !!o);
  return {
    addEventListener(type, fn, o) { ls.push({ type, fn, capture: cap(o) }); },
    removeEventListener(type, fn, o) { ls = ls.filter((l) => !(l.type === type && l.fn === fn && l.capture === cap(o))); },
    fire(type, e = {}) { for (const l of [...ls]) if (l.type === type) l.fn({ type, ...e }); },
    count: (type, capture) => ls.filter((l) => l.type === type && (capture === undefined || l.capture === capture)).length,
  };
}

/**
 * 启动一个假开场。endAt：C 款几毫秒播完（null＝永远不播完）；at：开场几毫秒前就开始了（JS 晚载到）；opening：整个换掉。
 */
function setup({ endAt = END, at = 0, opening, reduced = false, htmlClasses } = {}) {
  _resetSplash();
  const clock = fakeClock();
  const el = fakeSplash(clock, { htmlClasses });
  const win = fakeWin();
  const log = { ends: 0, updates: 0, slow: 0, stops: 0, errors: [], order: [] };
  const depthFns = new Set();
  const op = opening !== undefined ? opening : {
    at,
    tapAt: undefined,
    done: new Promise((r) => { if (endAt !== null) clock.setTimer(r, endAt); }),
    stop: () => { log.stops += 1; },
  };
  startSplash({
    el, win, opening: op,
    reduced: () => reduced,
    // 照浏览器的 setTimeout：当成别的物件的方法呼叫会丢 Illegal invocation（2026-12-21 真 Chrome 抓到：跳过后开场不会移除）
    setTimer(fn, ms) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return clock.setTimer(fn, ms);
    },
    now: () => clock.now,
    onDepthChange: (fn) => { depthFns.add(fn); return () => depthFns.delete(fn); },
    onEnd: () => { log.ends += 1; log.order.push('end'); },
    onSlow: () => { log.slow += 1; log.order.push('slow'); },
  });
  return {
    clock, el, win, log, depthFns, op,
    depthTo: (d) => { for (const fn of [...depthFns]) fn(d); },
    update: (extra) => (arg) => { log.updates += 1; log.order.push('update'); if (extra) extra(arg); },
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

// ---------------- 常数 ----------------
test('常数：开场最多 4 秒；css 的 15 秒保底在它之后；退场 0.18 秒（C 款原档）；等的那句＝App 已经有的「正在读取…」', () => {
  assert.equal(SPLASH_MAX_MS, 4000);
  const m = blockAfter(css, '\n.splash {').match(/animation:\s*splash-give-up\s+\S+\s+linear\s+([\d.]+)s\b/);
  assert.ok(m, '找得到 splash-give-up 的延迟');
  assert.ok(Number(m[1]) * 1000 > SPLASH_MAX_MS, 'CSS 保底只管 JS 没载到，要比 JS 的上限晚');
  assert.equal(SPLASH_FADE_MS, 180);
  assert.equal(SPLASH_WAIT_TEXT, '正在读取…');
  assert.equal(SPLASH_WAIT_TEXT, REMIND_TEXT.loading, '跟提醒页用的同一句（用户 12-21：不要新加一句）');
});

// ---------------- 什么时候退 ----------------
test('splashExitHome：资料 100ms 就好 → 等 C 款播完（1650ms）才画首页、马上开始淡掉 0.18 秒（ease-out、只动 opacity），淡完移除、停掉画布', async () => {
  const s = setup();
  await s.clock.to(100);
  const p = splashExitHome(s.update(), { onError: s.onError });
  await s.clock.to(END - 1);
  assert.equal(s.log.updates, 0, '1649ms 还没');
  await s.clock.to(END);
  assert.equal(s.log.updates, 1, '1650ms 画首页');
  assert.deepEqual(s.log.order, ['update', 'end'], '先画好首页，状态栏才换回来');
  assert.equal(s.el.fades.length, 1);
  assert.deepEqual(s.el.fades[0].keyframes, [{ opacity: 1 }, { opacity: 0 }]);
  assert.equal(s.el.fades[0].options.duration, 180);
  assert.equal(s.el.fades[0].options.easing, 'ease-out');
  assert.equal(await stateOf(p), 'pending', '还在淡');
  await s.clock.to(END + 179);
  assert.equal(s.el.removed, false);
  assert.equal(s.log.stops, 0);
  await s.clock.to(END + 180);
  assert.equal(s.el.removed, true, '淡完移除');
  assert.equal(s.el.hidden, true);
  assert.equal(s.log.stops, 1, '停掉画布（还记忆体）');
  assert.equal(await stateOf(p), 'resolved');
  assert.equal(s.el.status.textContent, '', '资料早就好了：不会写「正在读取…」');
});

test('splashExitHome：C 款早就播完、资料 2000ms 才好 → 叫的当下就退，不再多等', async () => {
  const s = setup();
  await s.clock.to(2000);
  splashExitHome(s.update(), { onError: s.onError });
  await s.clock.advance(0);
  assert.equal(s.clock.now, 2000);
  assert.equal(s.log.updates, 1);
  assert.equal(s.el.fades.length, 1);
});

test('C 款那支没载到（window.__splashC 没有）→ 不等，资料好了就退；上限照样有', async () => {
  const s = setup({ opening: null });
  splashExitHome(s.update(), { onError: s.onError });
  await s.clock.advance(0);
  assert.equal(s.log.updates, 1);
  const b = setup({ opening: null });
  await b.clock.to(SPLASH_MAX_MS);
  assert.equal(b.el.fades.length, 1, '4 秒到照样退');
});

// ---------------- 上限（用户 12-21：到了还没好也要进首页，不能一直卡在开场） ----------------
test('上限：播完 0.4 秒后还没好 → 写「正在读取…」；4 秒到还没好 → 先画首页的样子（onSlow）再淡掉；之后资料好了 → 直接换成真的首页', async () => {
  const s = setup();
  await s.clock.to(END + 399);
  assert.equal(s.el.status.textContent, '', '晚一点点不写，免得闪一下');
  await s.clock.to(END + 400);
  assert.equal(s.el.status.textContent, SPLASH_WAIT_TEXT);
  await s.clock.to(SPLASH_MAX_MS - 1);
  assert.equal(splashActive(), true, '3999ms 还在');
  assert.equal(s.log.slow, 0);
  await s.clock.to(SPLASH_MAX_MS);
  assert.deepEqual(s.log.order, ['slow', 'end'], '先把首页的样子画好，再开始退（不会白一下）');
  assert.equal(s.el.fades.length, 1);
  await s.clock.to(SPLASH_MAX_MS + 180);
  assert.equal(s.el.removed, true);
  const got = [];
  splashExitHome((a) => got.push(a), { onError: s.onError });
  assert.deepEqual(got, [{ reveal: false }], '资料好了马上换（同步），后叠两张不用再滑');
});

test('上限从开场画第一格算起：JS 晚 1 秒才载到 → 再 3 秒就退；晚 3.8 秒 → 至少再给资料 1 秒', async () => {
  for (const [late, left] of [[1000, 3000], [3800, 1000]]) {
    const s = setup({ at: -late });
    await s.clock.to(left - 1);
    assert.equal(splashActive(), true, `晚 ${late}ms：${left - 1}ms 还在`);
    await s.clock.to(left);
    assert.equal(splashActive(), false, `晚 ${late}ms：${left}ms 退`);
  }
});

test('上限到了、首页或登录页其实已经在等（C 款一直没播完）→ 直接露出它，不画「首页的样子」', async () => {
  const s = setup({ endAt: null });
  splashExitHome(s.update(), { onError: s.onError });
  await s.clock.to(SPLASH_MAX_MS);
  assert.equal(s.log.slow, 0);
  assert.equal(s.log.updates, 1);
  assert.equal(s.el.fades.length, 1);

  const b = setup({ endAt: null });
  splashLeaveWhenReady();
  await b.clock.to(SPLASH_MAX_MS);
  assert.equal(b.log.slow, 0, '登录页已经画好了：不准盖掉');
  assert.equal(b.el.fades.length, 1);
});

test('上限到了、onSlow 丢错 → 开场照样退', async () => {
  const s = setup();
  _resetSplash();
  const clock = s.clock;
  const el = fakeSplash(clock);
  const err = console.error;
  const seen = [];
  console.error = (e) => { seen.push(e); };
  try {
    startSplash({ el, win: fakeWin(), opening: null, reduced: () => false, setTimer: clock.setTimer, now: () => clock.now, onSlow: () => { throw new Error('坏'); } });
    await clock.advance(SPLASH_MAX_MS);
  } finally {
    console.error = err;
  }
  assert.equal(el.fades.length, 1);
  assert.equal(seen.length, 1);
});

// ---------------- 点一下跳过：不能顺便按到首页（用户 12-21） ----------------
test('跳过后连点：最后一次点之后 0.4 秒内，看不见的开场还挡在最上面；0.4 秒到才移除', async () => {
  const s = setup();
  splashExitHome(s.update(), { onError: s.onError });
  await s.clock.to(END);
  s.op.tapAt = END; // 点一下跳过（js/splash-c.js 记的）
  await s.clock.to(END + 180);
  assert.equal(s.el.removed, false, '淡完了还挡着');
  assert.equal(s.el.hidden, false);
  await s.clock.to(END + 399);
  assert.equal(s.el.removed, false);
  await s.clock.to(END + 400);
  assert.equal(s.el.removed, true);
  assert.equal(s.log.stops, 1);
});

// 放开的事件可能永远不来（滑鼠拖出视窗才放），所以不能等它：照常移除，改成吃掉放开时那一下（审核 12-21）
// 首页会不会收到这一下点按
function hit(s) {
  const did = [];
  s.win.fire('click', { preventDefault: () => did.push('prevent'), stopImmediatePropagation: () => did.push('stop') });
  if (did.length) assert.deepEqual(did, ['prevent', 'stop']);
  return did.length === 0;
}
async function removedWhileHeld() {
  const s = setup();
  splashExitHome(s.update(), { onError: s.onError });
  await s.clock.to(END);
  s.op.held = true;
  await s.clock.to(END + 180);
  assert.equal(s.el.removed, true, '按着也照常移除，不会一直等');
  assert.equal(s.win.count('click', true), 1, '在 capture 拦：首页的监听都还没轮到');
  return s;
}

test('手指还按着开场 → 照常移除（不会一直等）；放开时浏览器算在首页上的那一下被吃掉，过 0.4 秒再点照常', async () => {
  const s = await removedWhileHeld();
  await s.clock.advance(5000);
  assert.equal(hit(s), false, '按多久才放开，都到不了首页');
  await s.clock.advance(400);
  s.win.fire('pointerdown');
  assert.deepEqual([s.win.count('click'), s.win.count('pointerdown')], [0, 0], '监听拿掉');
  assert.equal(hit(s), true, '之后照常');
});

test('连点时有一下刚好跨在移除那一刻 → 放开后 0.4 秒内接着点的也到不了首页（复审抓到，真 Chrome 重现过）', async () => {
  const s = await removedWhileHeld();
  assert.equal(hit(s), false, '跨着的那一下');
  await s.clock.advance(150);
  s.win.fire('pointerdown');
  await s.clock.advance(300);
  assert.equal(hit(s), false, '0.15 秒后按下、按久一点才放开：还是连点');
  await s.clock.advance(399);
  s.win.fire('pointerdown');
  assert.equal(hit(s), false, '从最后一下重新算 0.4 秒');
  await s.clock.advance(400);
  s.win.fire('pointerdown');
  assert.equal(hit(s), true);
});

test('吃掉放开那一下之后，没有按下就来的点按（键盘、读屏器）过 0.4 秒照常有用', async () => {
  const s = await removedWhileHeld();
  hit(s);
  await s.clock.advance(400);
  assert.equal(hit(s), true);
  assert.equal(s.win.count('click'), 0);
});

test('手指还按着就移除、放开那一下没有来 → 下一次真的按下照常有用', async () => {
  const s = await removedWhileHeld();
  s.win.fire('pointerdown');
  assert.equal(hit(s), true, '新的一次按下＝不是开场那一下');
});

test('没有按着 → 移除后不会吃掉首页的任何一下', async () => {
  const s = setup();
  splashExitHome(s.update(), { onError: s.onError });
  await s.clock.to(END + 180);
  assert.equal(s.el.removed, true);
  assert.equal(s.win.count('click'), 0);
});

test('旧浏览器的 animate() 没有 finished → 照计时移除，不丢错', async () => {
  const s = setup();
  s.el.animate = function animate(k, o) { this.fades.push({ options: o }); return { cancel() {} }; };
  const p = splashExitHome(s.update(), { onError: s.onError });
  await s.clock.to(END + 280);
  assert.equal(s.el.removed, true);
  assert.equal(await stateOf(p), 'resolved');
});

test('拿掉监听时丢错 → 开场照样退、错误页照样画得出来（splashLeave 不丢错）', async () => {
  _resetSplash();
  const clock = fakeClock();
  const el = fakeSplash(clock);
  const err = console.error;
  const seen = [];
  console.error = (e) => { seen.push(e.message); };
  try {
    startSplash({
      el, win: fakeWin(), opening: null, reduced: () => false, setTimer: clock.setTimer, now: () => clock.now,
      onDepthChange: () => () => { throw new Error('拿不掉'); },
    });
    assert.doesNotThrow(() => splashLeave());
    await clock.advance(SPLASH_FADE_MS);
  } finally {
    console.error = err;
  }
  assert.equal(el.removed, true);
  assert.deepEqual(seen, ['拿不掉']);
});

test('点完很久才退（在定稿等资料）→ 不多挡；没点过 → 淡完就移除', async () => {
  const s = setup();
  s.op.tapAt = 300;
  await s.clock.to(2500);
  splashExitHome(s.update(), { onError: s.onError });
  await s.clock.to(2680);
  assert.equal(s.el.removed, true);
});

// ---------------- 出错只有一条路 ----------------
test('splashExitHome：开场不在 → 同步 update；update 丢错 → 同步交给 onError、splashExitHome 不丢、promise resolve', async () => {
  _resetSplash();
  assert.equal(splashActive(), false);
  let n = 0;
  const errors = [];
  const p = splashExitHome(() => { n += 1; }, { onError: (e) => errors.push(e) });
  assert.equal(n, 1, '同步执行');
  assert.equal(await stateOf(p), 'resolved');

  const boom = new Error('mountShell 坏了');
  let p2;
  assert.doesNotThrow(() => { p2 = splashExitHome(() => { throw boom; }, { onError: (e) => errors.push(e) }); });
  assert.deepEqual(errors, [boom], '同步交给 onError');
  assert.equal(await stateOf(p2), 'resolved', '不 reject');
});

test('splashExitHome：开场在、update 丢错 → onError 收到那个错、onEnd 一次、开场照样移除、promise resolve', async () => {
  const s = setup();
  const boom = new Error('坏');
  const p = splashExitHome(s.update(() => { throw boom; }), { onError: s.onError });
  await s.clock.to(END + 180);
  assert.deepEqual(s.log.errors, [boom]);
  assert.equal(s.log.ends, 1);
  assert.equal(s.el.removed, true);
  assert.equal(await stateOf(p), 'resolved');
});

test('splashExitHome：update 回传 promise（不是同步函数）→ 当成错误交给 onError', async () => {
  const s = setup();
  splashExitHome(() => Promise.resolve(), { onError: s.onError });
  await s.clock.to(END);
  assert.equal(s.log.errors.length, 1);
  assert.ok(s.log.errors[0] instanceof TypeError);
});

// ---------------- 首页后叠两张要不要滑上来 ----------------
test('update 一律拿到 { reveal }：只有「开场盖着、照常播完才进首页、没有减少动态」是 true；其他路都是 false', async () => {
  const cases = [
    ['照常播完进首页', true, async (s, up) => { splashExitHome(up); await s.clock.to(END); }],
    ['资料比较晚才好', true, async (s, up) => { await s.clock.to(3000); splashExitHome(up); await s.clock.advance(0); }],
    ['减少动态', false, async (s, up) => { splashExitHome(up); await s.clock.to(END); }, { reduced: true }],
    ['等的时候被叫走（对话框、阻挡画面）', false, async (s, up) => { splashExitHome(up); s.depthTo(1); }],
    ['开场不在（重新整理、登录之后）', false, async (s, up) => { _resetSplash(); splashExitHome(up); }],
    ['上限到了才好', false, async (s, up) => { await s.clock.to(SPLASH_MAX_MS); splashExitHome(up); }],
  ];
  for (const [name, want, run, opts] of cases) {
    const s = setup(opts);
    const got = [];
    await run(s, (a) => { got.push(a); });
    assert.deepEqual(got, [{ reveal: want }], name);
  }
});

// ---------------- 马上叫走 ----------------
test('splashExitHome 在等的时候：jizhang:blocked、浮层打开、splashLeave → update 当下执行一次、马上淡掉；之后播完不再跑第二次', async () => {
  for (const [name, trigger] of [
    ['jizhang:blocked', (s) => s.win.fire('jizhang:blocked')],
    ['onDepthChange 给 1', (s) => s.depthTo(1)],
    ['splashLeave', () => splashLeave()],
  ]) {
    const s = setup();
    const p = splashExitHome(s.update(), { onError: s.onError });
    await s.clock.to(500);
    trigger(s);
    assert.equal(s.log.updates, 1, `${name}：当下执行（底下不是空的）`);
    assert.equal(s.el.fades.length, 1, name);
    assert.equal(splashActive(), false, name);
    await s.clock.to(5000);
    assert.equal(s.log.updates, 1, name);
    assert.equal(s.el.fades.length, 1, name);
    assert.equal(s.log.ends, 1, name);
    assert.equal(s.log.slow, 0, `${name}：上限到了也不再做事`);
    assert.equal(s.el.removed, true, name);
    assert.equal(await stateOf(p), 'resolved', name);
  }
});

test('浮层深度 0 不算；退了之后监听都拿掉', async () => {
  const s = setup();
  assert.equal(s.win.count('jizhang:blocked'), 1);
  assert.equal(s.depthFns.size, 1);
  s.depthTo(0);
  assert.equal(splashActive(), true);
  splashLeave();
  splashLeave();
  assert.equal(s.el.fades.length, 1, '连叫两次只淡一次');
  assert.equal(s.win.count('jizhang:blocked'), 0);
  assert.equal(s.depthFns.size, 0);
  let n = 0;
  splashExitHome(() => { n += 1; }, { onError: s.onError });
  assert.equal(n, 1, '已经在退：直接 update');
  await s.clock.advance(5000);
  assert.equal(s.log.ends, 1, 'onEnd 只有一次');
});

// ---------------- 登录页 ----------------
test('splashLeaveWhenReady：登录页先画在底下，C 款播完才淡掉；连叫两次只淡一次', async () => {
  const s = setup();
  splashLeaveWhenReady();
  splashLeaveWhenReady();
  await s.clock.to(END - 1);
  assert.equal(s.el.fades.length, 0);
  await s.clock.to(END);
  assert.equal(s.el.fades.length, 1);
  assert.equal(s.el.fades[0].options.duration, 180);
  assert.equal(s.log.ends, 1);
  await s.clock.to(6000);
  assert.equal(s.el.fades.length, 1);
  assert.equal(s.log.slow, 0, '登录页在：不会被「首页的样子」盖掉');
});

test('splashLeaveWhenReady 等的时候：错误页（splashLeave）→ 马上走；登录很快就成功（splashExitHome）→ 进首页那条接手，只淡一次', async () => {
  const a = setup();
  splashLeaveWhenReady();
  await a.clock.to(400);
  splashLeave();
  assert.equal(a.el.fades.length, 1);
  await a.clock.to(5000);
  assert.equal(a.el.fades.length, 1);
  assert.equal(a.log.ends, 1);

  const b = setup();
  splashLeaveWhenReady();
  await b.clock.to(400);
  splashExitHome(b.update(), { onError: b.onError });
  await b.clock.to(5000);
  assert.equal(b.log.updates, 1);
  assert.equal(b.el.fades.length, 1);
  assert.equal(b.log.ends, 1);
});

// ---------------- 保险 ----------------
test('淡出的 finished 一直不来（在背景）→ 多 0.1 秒就自己移除；没有 WAAPI → 直接移除', async () => {
  const s = setup();
  s.el.animate = function animate(keyframes, options) {
    this.fades.push({ keyframes, options });
    return { finished: new Promise(() => {}) };
  };
  const p = splashExitHome(s.update(), { onError: s.onError });
  await s.clock.to(END + 279);
  assert.equal(s.el.removed, false);
  await s.clock.to(END + 280);
  assert.equal(s.el.removed, true);
  assert.equal(await stateOf(p), 'resolved');

  const b = setup();
  b.el.animate = undefined;
  splashLeave();
  assert.equal(b.el.removed, true);
});

test('停画布的 stop() 丢错 → 开场照样移除、promise 照样 resolve', async () => {
  const s = setup();
  s.op.stop = () => { throw new Error('坏'); };
  const p = splashExitHome(s.update(), { onError: s.onError });
  await s.clock.to(END + 180);
  assert.equal(s.el.removed, true);
  assert.equal(await stateOf(p), 'resolved');
});

test('没有 #splash（旧 HTML）或 <html> 有 no-splash（重新整理）→ 开场不算在：splashExitHome 直接 update、onEnd 不呼叫、不排计时', async () => {
  for (const opts of [{ htmlClasses: ['no-splash'] }, null]) {
    const s = opts ? setup(opts) : (() => {
      _resetSplash();
      const clock = fakeClock();
      const win = fakeWin();
      const log = { ends: 0 };
      startSplash({ el: null, win, setTimer: clock.setTimer, onEnd: () => { log.ends += 1; } });
      return { clock, win, log, el: null };
    })();
    assert.equal(splashActive(), false);
    assert.equal(splashGone(), null);
    assert.equal(s.win.count('jizhang:blocked'), 0);
    let n = 0;
    splashExitHome(() => { n += 1; });
    assert.equal(n, 1);
    splashLeave();
    await s.clock.advance(SPLASH_MAX_MS + 1000);
    assert.equal(s.log.ends, 0);
    if (s.el) assert.equal(s.el.fades.length, 0);
  }
  _resetSplash();
});

// ---------------- splashGone（新版第一次完整核对等它） ----------------
test('splashGone：开场盖着、正在淡 → 移除时才 resolve 的 promise；移除之后 → null；重新整理没有开场 → null', async () => {
  const s = setup();
  const shown = splashGone();
  assert.ok(shown && typeof shown.then === 'function', '盖着');
  splashExitHome(s.update(), { onError: s.onError });
  await s.clock.to(END);
  assert.equal(splashGone(), shown, '正在淡：同一个');
  assert.equal(await stateOf(shown), 'pending');
  await s.clock.to(END + 180);
  assert.equal(await stateOf(shown), 'resolved');
  assert.equal(splashGone(), null, '退完了：不用等');
  _resetSplash();
  assert.equal(splashGone(), null);
});

// ---------------- 模组 ----------------
test('import splash.js 不碰 document（Node 里 import 不丢错）；没启动时 splashLeave／splashActive／splashExitHome 也不碰', async () => {
  const saved = ['document', 'window'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const touched = [];
  for (const k of ['document', 'window']) {
    Object.defineProperty(globalThis, k, { configurable: true, get() { touched.push(k); throw new Error(`碰到 ${k}`); } });
  }
  try {
    const m = await import(`../js/splash.js?fresh=${Date.now()}`);
    m.splashLeave();
    m.splashLeaveWhenReady();
    assert.equal(m.splashActive(), false);
    let n = 0;
    await m.splashExitHome(() => { n += 1; }, { onError: () => {} });
    assert.equal(n, 1);
    assert.deepEqual(touched, []);
  } finally {
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  }
});

test('splash.js 只 import ui/motion.js（reducedMotion）', () => {
  const src = stripComments(readFileSync(new URL('../js/splash.js', import.meta.url), 'utf8'));
  const imports = [...src.matchAll(/^import\s.*$/gm)].map((m) => m[0]);
  assert.deepEqual(imports, ["import { reducedMotion } from './ui/motion.js';"]);
  assert.doesNotMatch(src, /\bimport\(/, '没有动态 import');
});
