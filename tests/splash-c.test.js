// 开场 C 款（用户 2026-12-20 选、12-21 定）：js/splash-c.js 自己会播的那支普通 script（不是模组）。
// 画的部分（字形、surface()、frame()）逐字照素材原档，这里用指纹锁住；自己写的只有：找到 #splash 的 canvas、量大小、
// 什么时候算播完、状态栏换色、点一下跳过、减少动态效果。用 vm＋假 canvas 跑，时间由测试控制。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { SPLASH_BAR_LIT } from '../js/appearance.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const flush = () => new Promise((r) => { setImmediate(r); });
const END = 1650;        // C 款原档：1.65 秒播完
const STILL_END = 900;   // 减少动态效果：0.3 秒淡入定稿、停 0.6 秒

// 假的画布：一格从「画底（drawImage 或 fillRect 整片）」开始；记下每格填了哪些字形、最后一次盖上去的透明度
function fakeCanvas(log, id) {
  const ctx = {
    globalAlpha: 1, stack: [],
    save() { this.stack.push(this.globalAlpha); },
    restore() { this.globalAlpha = this.stack.pop() ?? 1; },
    fill(p) { if (p && p.n !== undefined) log.push({ on: id, glyph: p.n, alpha: this.globalAlpha }); },
    drawImage(src) { if (log.boom) throw new Error('画不出来'); log.push({ on: id, image: src.id, alpha: this.globalAlpha }); },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  for (const k of ['fillRect', 'translate', 'scale', 'rotate', 'beginPath', 'rect', 'clip', 'moveTo', 'arc']) ctx[k] = () => {};
  return { id, width: 300, height: 150, clientWidth: 390, clientHeight: 797, getContext: () => ctx };
}

function load({ classes = ['splash-bar'], reduced = false, dpr = 3, path2d = true, hasEl = true, boom = false } = {}) {
  let now = 100;
  let seq = 0;
  const timers = new Map();
  let raf = null;
  const log = [];
  log.boom = boom;
  const canvas = fakeCanvas(log, 'main');
  const made = [];
  const ls = { el: {}, win: {} };
  const el = {
    style: {},
    querySelector: (s) => (s === 'canvas' ? canvas : null),
    addEventListener: (t, fn) => { (ls.el[t] ||= []).push(fn); },
  };
  const cls = new Set(classes);
  const metas = [{ c: '#1C1C1B', setAttribute(k, v) { this.c = v; } }, { c: '#1C1C1B', setAttribute(k, v) { this.c = v; } }];
  const warns = [];
  const win = {
    devicePixelRatio: dpr,
    matchMedia: (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' && reduced }),
    addEventListener: (t, fn) => { (ls.win[t] ||= []).push(fn); },
    removeEventListener: (t, fn) => { ls.win[t] = (ls.win[t] || []).filter((f) => f !== fn); },
  };
  const Path2D = path2d ? class { constructor() { this.n = Path2D.count; Path2D.count += 1; } } : undefined;
  if (Path2D) { Path2D.count = 0; win.Path2D = Path2D; }
  const ctx = vm.createContext({
    window: win, Path2D, Promise, Math, console: { warn: (...a) => warns.push(a) },
    document: {
      documentElement: { classList: { contains: (c) => cls.has(c), add: (c) => cls.add(c) } },
      getElementById: (id) => (id === 'splash' && hasEl ? el : null),
      createElement: () => { const c = fakeCanvas(log, `extra${made.length}`); made.push(c); return c; },
      querySelectorAll: (s) => (s === 'meta[name="theme-color"]' ? metas : []),
    },
    performance: { now: () => now },
    requestAnimationFrame: (fn) => { raf = fn; seq += 1; return seq; },
    cancelAnimationFrame: () => { raf = null; },
    setTimeout: (fn, ms) => { seq += 1; timers.set(seq, { at: now + ms, fn }); return seq; },
    clearTimeout: (id) => { timers.delete(id); },
  });
  vm.runInContext(read('js/splash-c.js'), ctx);
  const api = win.__splashC;
  const s = {
    api, canvas, made, el, cls, metas, log, warns, ls, timers,
    get raf() { return raf; },
    done: false,
    // 走到开场的第 ms 毫秒：先跑到期的计时器，再给一格 rAF（frames: false＝在背景，rAF 不来）
    async to(ms, { frames = true } = {}) {
      now = 100 + ms;
      for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); }
      if (frames && raf) { const f = raf; raf = null; f(now); }
      await flush();
    },
    // 主画布最后一格：从最后一次画底开始
    last() {
      const main = log.filter((x) => x.on === 'main');
      const i = main.findLastIndex((x) => x.image === 'extra0');
      const seg = main.slice(i);
      return { glyphs: seg.filter((x) => x.glyph !== undefined).map((x) => x.glyph), seg };
    },
    frames: () => log.filter((x) => x.on === 'main' && x.image === 'extra0').length,
    click() { for (const f of ls.el.click || []) f({}); },
  };
  if (api) api.done.then(() => { s.done = true; });
  return s;
}
const LETTERS = [2, 3, 4, 5, 6, 7, 8, 9]; // 字形 0＝钱包、1＝$、2–9＝my ledger 八个字母

test('画的部分（字形、时间曲线、surface()、frame()）逐字等于素材 my-ledger-c.js；档头留着 Inter 授权那行、授权档在仓库里', () => {
  const src = read('js/splash-c.js');
  const a = src.indexOf('const [mark,stud,...letters]=[');
  const b = src.indexOf('\n// ---- 以下是 App 自己的部分');
  assert.ok(a > 0 && b > a, '找得到照抄的那段');
  // 指纹从素材原档同一段算出来（素材在 docs/，不进 git，所以抄成常数）；改了一个字就会红
  assert.equal(createHash('sha256').update(src.slice(a, b).trimEnd()).digest('hex'), '9e1c7e61b099db46cde9ee3bde8bfe7a243e1318ede57bb457541c50ec94b071');
  assert.match(src, /^\/\* my ledger · C · [^\n]*Inter outlines, see licenses\/Inter-OFL\.txt \*\//);
  assert.match(read('licenses/Inter-OFL.txt'), /SIL OPEN FONT LICENSE Version 1\.1/i);
});

test('一载入就同步画好第一格（深底＋$，没有字母），没有等下一帧；画布大小照原档上限（390×797@3 → 954×1950）', () => {
  const s = load();
  assert.equal(s.frames(), 1, '第一格马上画好（不会先黑一下没有 $）');
  assert.deepEqual(s.last().glyphs, [0, 1], '只有钱包和 $');
  assert.deepEqual([s.canvas.width, s.canvas.height], [954, 1950], 'min(dpr, 2.5, 1950 ÷ 最长边)');
  assert.deepEqual([s.made[0].width, s.made[0].height], [954, 1950]);
  assert.equal(s.api.at, 100, '记下开始的时间');
});

test('1.65 秒播完：之前 done 还没好、之后好了；最后一格是定稿（八个字母、全不透明），之后不再画', async () => {
  const s = load();
  await s.to(1649);
  assert.equal(s.done, false, '1649ms 还没');
  await s.to(END);
  assert.equal(s.done, true, '1650ms 播完');
  const f = s.last();
  assert.deepEqual(f.glyphs.filter((n) => n >= 2), LETTERS);
  assert.ok(f.seg.filter((x) => x.glyph >= 2).every((x) => x.alpha === 1), '字母都全不透明');
  assert.equal(s.raf, null, '不再排下一格');
  assert.equal(s.timers.size, 0, '保底计时也清掉');
});

test('状态栏：0.62 秒前是黑的；到了换成黄绿（两个 theme-color、.splash 底色、<html> 的 splash-lit），跟 appearance.js 的 SPLASH_BAR_LIT 同一个颜色', async () => {
  const s = load();
  await s.to(610);
  assert.deepEqual(s.metas.map((m) => m.c), ['#1C1C1B', '#1C1C1B']);
  assert.equal(s.cls.has('splash-lit'), false);
  assert.equal(s.el.style.backgroundColor, undefined);
  await s.to(620);
  assert.deepEqual(s.metas.map((m) => m.c), [SPLASH_BAR_LIT, SPLASH_BAR_LIT]);
  assert.ok(s.cls.has('splash-lit'), 'boot 再套外观时靠它知道已经转亮');
  assert.equal(s.el.style.backgroundColor, SPLASH_BAR_LIT, 'iOS 26 看的是这个底色');
});

test('状态栏：开场已经开始退（<html> 没有 splash-bar，例如 0.3 秒就出现错误页）→ 到 0.62 秒不再碰颜色', async () => {
  const s = load();
  await s.to(300);
  s.cls.delete('splash-bar');
  await s.to(700);
  assert.deepEqual(s.metas.map((m) => m.c), ['#1C1C1B', '#1C1C1B']);
  assert.equal(s.cls.has('splash-lit'), false);
});

const RGB_TOP = 'rgb(242, 253, 134)'; // 定稿最上面一排的平均颜色（无头浏览器量到）

test('iOS 26 状态栏：转亮的下一格，.splash 底色再换成差 1 的颜色（系统换色会自己淡 0.1 秒，再换一次就直接到位）；theme-color 不动；开场已经在退就不碰', async () => {
  const s = load();
  await s.to(620);
  assert.equal(s.el.style.backgroundColor, SPLASH_BAR_LIT);
  await s.to(637);
  assert.equal(s.el.style.backgroundColor, RGB_TOP);
  assert.deepEqual(s.metas.map((m) => m.c), [SPLASH_BAR_LIT, SPLASH_BAR_LIT]);
  const q = load();
  await q.to(620);
  q.cls.delete('splash-bar'); // endSplashBar：两个记号一起拿掉、底色换成首页的
  q.cls.delete('splash-lit');
  q.el.style.backgroundColor = 'home';
  await q.to(700);
  assert.equal(q.el.style.backgroundColor, 'home');
});

test('iOS 26 状态栏、减少动态效果：.splash 底色跟着画面一格一格淡（黑 → 定稿），不是中途整条换', async () => {
  const s = load({ reduced: true });
  const seen = [];
  for (const ms of [0, 75, 150, 300, 600]) { await s.to(ms); seen.push(s.el.style.backgroundColor); }
  assert.deepEqual(seen, ['rgb(28, 28, 27)', 'rgb(82, 84, 54)', 'rgb(135, 141, 81)', RGB_TOP, RGB_TOP]);
  const q = load({ reduced: true });
  await q.to(75);
  q.cls.delete('splash-bar');
  q.el.style.backgroundColor = 'home';
  await q.to(150);
  assert.equal(q.el.style.backgroundColor, 'home', '开场已经在退：不碰');
});

test('iOS 26 状态栏、点一下跳过：还没转亮 → 底色刚好停在 SPLASH_BAR_LIT（js/appearance.js endSplashBar 靠它知道刚跳过）；减少动态已经转亮、还淡到一半 → 直接到定稿的颜色', async () => {
  const s = load();
  await s.to(300);
  s.click();
  assert.equal(s.el.style.backgroundColor, SPLASH_BAR_LIT);
  const q = load({ reduced: true });
  await q.to(200);
  assert.ok(q.cls.has('splash-lit'));
  assert.notEqual(q.el.style.backgroundColor, RGB_TOP, '还在半路');
  q.click();
  assert.equal(q.el.style.backgroundColor, RGB_TOP);
});

test('点一下＝跳过：马上画定稿、换好状态栏、done 好了、停掉动画；记下最后一次点的时间（跳过之后再点也更新）', async () => {
  const s = load();
  await s.to(300);
  assert.equal(s.api.tapAt, undefined);
  s.click();
  await flush();
  assert.equal(s.done, true);
  assert.deepEqual(s.last().glyphs.filter((n) => n >= 2), LETTERS, '直接是定稿');
  assert.equal(s.raf, null);
  assert.deepEqual(s.metas.map((m) => m.c), [SPLASH_BAR_LIT, SPLASH_BAR_LIT]);
  assert.equal(s.api.tapAt, 400);
  const n = s.frames();
  await s.to(500);
  s.click();
  assert.equal(s.api.tapAt, 600, '再点一下也记（js/splash.js 靠它挡连点）');
  assert.equal(s.frames(), n, '不重画');
});

test('手指按着（还没放开）→ held 是 true、不跳过；按下、放开（或被系统取消）都记下时间，放开后 held 变回 false（放开听 window：滑鼠拖出视窗也收得到）', async () => {
  for (const up of ['pointerup', 'pointercancel']) {
    const s = load();
    await s.to(300);
    assert.equal(s.api.held, false);
    s.ls.el.pointerdown[0]({ pointerId: 1, button: 0 });
    await flush();
    assert.equal(s.api.held, true);
    assert.equal(s.done, false, '按下还不跳过');
    assert.equal(s.api.tapAt, 400, '按下就记：连点时开场等得到这一下放开，不会移除到一半');
    await s.to(500);
    s.ls.win[up][0]({ pointerId: 1 });
    assert.equal(s.api.held, false, up);
    assert.equal(s.api.tapAt, 600, up);
  }
});

test('两根手指：放开一根，另一根还按着 → held 还是 true；没按过开场的那根放开 → 不算', async () => {
  const s = load();
  s.ls.el.pointerdown[0]({ pointerId: 1, button: 0 });
  s.ls.el.pointerdown[0]({ pointerId: 2, button: 0 });
  s.ls.win.pointerup[0]({ pointerId: 2 });
  assert.equal(s.api.held, true, '第一根还按着');
  s.ls.win.pointerup[0]({ pointerId: 1 });
  assert.equal(s.api.held, false);
  await s.to(500);
  s.ls.el.pointerdown[0]({ pointerId: 9, button: 2 });
  s.ls.win.pointerup[0]({ pointerId: 9 });
  assert.equal(s.api.tapAt, 100, '不是按在开场上的，不更新时间');
});

test('滑鼠右键按开场 → 不算按着（右键选单出来后收不到放开）', () => {
  const s = load();
  s.ls.el.pointerdown[0]({ pointerId: 1, button: 2 });
  assert.equal(s.api.held, false);
});

test('在背景（rAF 不来）→ 2.25 秒计时保底：画定稿、done 好了', async () => {
  const s = load();
  await s.to(2249, { frames: false });
  assert.equal(s.done, false);
  await s.to(2250, { frames: false });
  assert.equal(s.done, true);
  assert.deepEqual(s.last().glyphs.filter((n) => n >= 2), LETTERS);
});

test('减少动态效果：不拉镜头，第一格原地淡成定稿（0.3 秒），停到 0.9 秒才算播完', async () => {
  const s = load({ reduced: true });
  const shown = () => s.log.filter((x) => x.on === 'main' && x.image === 'extra1').at(-1).alpha;
  assert.deepEqual(s.last().glyphs, [0, 1], '底下是第一格');
  assert.equal(shown(), 0, '定稿还看不到');
  await s.to(150);
  assert.equal(shown(), 0.5, '一半');
  assert.ok(s.cls.has('splash-lit'), '这时画面最上面已经转亮：状态栏一起换（不等一般那条的 0.62 秒）');
  assert.deepEqual(s.last().glyphs, [0, 1], '底下还是第一格（没有拉镜头）');
  await s.to(300);
  assert.equal(shown(), 1, '0.3 秒：全是定稿');
  assert.deepEqual([...new Set(s.log.filter((x) => x.on === 'extra1' && x.glyph >= 2).map((x) => x.glyph))], LETTERS, '盖上去的那张是定稿');
  await s.to(STILL_END - 1);
  assert.equal(s.done, false);
  await s.to(STILL_END);
  assert.equal(s.done, true);
});

test('转横向（resize）→ 照同一个时间点重画；播完停在定稿时也一样；stop() 之后不再画、画布归零、监听拿掉', async () => {
  const s = load();
  await s.to(END);
  Object.assign(s.canvas, { clientWidth: 844, clientHeight: 343 });
  s.ls.win.resize[0]();
  assert.deepEqual([s.canvas.width, s.canvas.height], [1950, 792], '1950 ÷ 844 ≈ 2.31 倍');
  assert.deepEqual(s.last().glyphs.filter((n) => n >= 2), LETTERS, '还是定稿');
  s.api.stop();
  assert.deepEqual([s.canvas.width, s.canvas.height, s.made[0].width, s.made[0].height], [0, 0, 0, 0], '还回画布用的记忆体');
  assert.deepEqual([s.ls.win.resize, s.ls.win.pointerup, s.ls.win.pointercancel], [[], [], []]);
});

test('播到一半就 stop()（开场被叫走）→ 不再排下一格、保底计时清掉、done 也好了（没人会一直等）', async () => {
  const s = load();
  await s.to(300);
  s.api.stop();
  await flush();
  assert.equal(s.raf, null);
  assert.equal(s.timers.size, 0);
  assert.equal(s.done, true);
});

test('重新整理（no-splash）、没有 #splash、没有 Path2D → 什么都不做、不留 window.__splashC', () => {
  for (const [name, o] of [['no-splash', { classes: ['no-splash'] }], ['没有 #splash', { hasEl: false }], ['没有 Path2D', { path2d: false }]]) {
    const s = load(o);
    assert.equal(s.api, undefined, name);
    assert.equal(s.log.length, 0, `${name}：不画`);
  }
});

test('画的时候丢错 → 不会丢到页面上、done 照样好（App 不会卡在开场）', async () => {
  const s = load({ boom: true });
  await flush();
  assert.equal(s.done, true);
  assert.equal(s.raf, null);
  assert.equal(s.warns.length, 1, '记一行 console.warn');
});
