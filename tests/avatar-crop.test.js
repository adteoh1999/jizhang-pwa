// 裁头像那一页（js/ui/avatar-crop.js）：算法（拖、两指放大、弹回、裁出来的方块）、打开照片、压小、整页的行为。没有真的照片。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cropRect, limitView, loadPhoto, openAvatarCrop, pinch, rubber, startView, toJpeg, unrubber, workSize } from '../js/ui/avatar-crop.js';
import { depth, popLayer } from '../js/ui/nav.js';
import { FakeNode, fakeDom, fire } from './helpers/fake-dom.js';
import { flush, said } from './helpers/pocket-ui.js';

const near = (a, b, msg, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} ≠ ${b}`);
const same = (a, b, msg) => { for (const k of ['x', 'y', 's']) near(a[k], b[k], `${msg ?? ''} ${k}`, 1e-6); };
const C = { x: 0, y: 0 };
const PORTRAIT = { w: 1, h: 4 / 3 }, WIDE = { w: 3, h: 1 }, SQUARE = { w: 1, h: 1 };
// 可以重来的乱数
const rng = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) / 32768; };

// ---------- 算法 ----------
test('先缩小再裁：短边最多 1024、长边最多 4096，小的不放大，再扁也有 1 点', () => {
  assert.deepEqual(workSize(6048, 8064), [1024, 1365]); assert.deepEqual(workSize(8064, 6048), [1365, 1024]);
  assert.deepEqual(workSize(12000, 1000), [4096, 341]); assert.deepEqual(workSize(300, 200), [300, 200]);
  assert.deepEqual(workSize(1, 1), [1, 1]); assert.deepEqual(workSize(20000, 1), [4096, 1]);
});

test('一打开：在正中间；直的、方的放大到跟画面一样宽（最多 1.5 倍），横的不用放大', () => {
  assert.deepEqual(startView(SQUARE, 440 / 328), { x: 0, y: 0, s: 440 / 328 }); assert.equal(startView(PORTRAIT, 5).s, 1.5); assert.equal(startView(WIDE, 440 / 328).s, 1);
});

test('不能露出空白：放大 1–4 倍，圆圈一定在照片里面；本来就在里面的不动', () => {
  same(limitView({ x: 9, y: -9, s: 1 }, PORTRAIT), { x: 0, y: -1 / 6, s: 1 });
  same(limitView({ x: 9, y: 9, s: 2 }, PORTRAIT), { x: 0.5, y: 5 / 6, s: 2 });
  same(limitView({ x: 0.3, y: -0.2, s: 2 }, PORTRAIT), { x: 0.3, y: -0.2, s: 2 });
  assert.equal(limitView({ x: 0, y: 0, s: 0.2 }, SQUARE).s, 1); assert.equal(limitView({ x: 0, y: 0, s: 40 }, SQUARE).s, 4);
  same(limitView({ x: 1, y: 0, s: 8 }, SQUARE, { x: 0.2, y: 0 }), { x: 0.6, y: 0, s: 4 }, '太大：缩回来时手指按着的那一点不动');
});

test('两指：手指下面的那一点跟着手指走；只移动不放大也对', () => {
  const v = { x: 0.1, y: -0.2, s: 1.5 }, from = { x: 0.3, y: 0.1 }, to = { x: -0.1, y: 0.25 };
  const spot = (view, p) => ({ x: (p.x - view.x) / view.s, y: (p.y - view.y) / view.s }); // 画面上的一点 → 照片上的哪里
  const w = pinch(v, from, to, 1.4); near(w.s, 2.1); near(spot(v, from).x, spot(w, to).x); near(spot(v, from).y, spot(w, to).y);
  same(pinch(v, from, to, 1), { x: -0.3, y: -0.05, s: 1.5 });
});

test('拖过头有阻力：界线里面 1:1；外面越拖越慢、不会断；再抓住时刚好接得上', () => {
  same(rubber({ x: 0.2, y: 0.1, s: 2 }, SQUARE), { x: 0.2, y: 0.1, s: 2 });
  const over = (x) => rubber({ x, y: 0, s: 1 }, SQUARE).x; let last = 0;
  for (let x = 0.1; x < 5; x += 0.1) { const v = over(x); assert.ok(v > last && v < x && v < 1, `${x} → ${v}`); last = v; }
  near(over(0.001), 0.001, '刚过界线几乎不变', 0.0006); near(over(-0.4), -over(0.4));
  const big = rubber({ x: 0, y: 0, s: 6 }, SQUARE).s; assert.ok(big > 4 && big < 5); const small = rubber({ x: 0, y: 0, s: 0.4 }, SQUARE).s; assert.ok(small < 1 && small > 0.4);
  const r = rng(7);
  for (let i = 0; i < 3000; i += 1) {
    const box = [SQUARE, PORTRAIT, WIDE][i % 3], at = { x: r() - 0.5, y: r() - 0.5 }, raw = { x: (r() - 0.5) * 6, y: (r() - 0.5) * 6, s: 0.3 + r() * 7 };
    same(unrubber(rubber(raw, box, at), box, at), raw, `第 ${i} 次`);
  }
});

test('裁出来的方块永远在照片里、不会变形；正中间、边上、放大都算得对', () => {
  assert.deepEqual(cropRect({ x: 0, y: 0, s: 1 }, PORTRAIT, 900), { x: 0, y: 150, side: 900 });
  const z = cropRect({ x: 0.5, y: 0, s: 2 }, PORTRAIT, 900); near(z.x, 0); near(z.y, 375); near(z.side, 450);
  const right = cropRect({ x: -0.5, y: 0, s: 2 }, PORTRAIT, 900); near(right.x, 450, '照片往左拖＝看右边'); near(cropRect({ x: 0.25, y: 0, s: 2 }, PORTRAIT, 900).x, 112.5, '拖到一半');
  const r = rng(3);
  for (let i = 0; i < 3000; i += 1) {
    const box = [SQUARE, PORTRAIT, WIDE][i % 3], v = limitView({ x: (r() - 0.5) * 9, y: (r() - 0.5) * 9, s: r() * 6 }, box), c = cropRect(v, box, 700);
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.side <= box.w * 700 + 1e-6 && c.y + c.side <= box.h * 700 + 1e-6 && c.side >= 174, JSON.stringify([v, c]));
  }
});

// ---------- 打开照片、压小 ----------
/** 假的图和画布：img 设了 src 就照 pic 说的载好或失败；画布记下画了什么。 */
function stage(fn, { pic = { w: 3000, h: 4000 }, urls = (q) => `data:image/jpeg;base64,${'A'.repeat(Math.round(40000 * q))}`, tainted = false } = {}) {
  const keep = ['document', 'Node', 'matchMedia', 'window', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver', 'getComputedStyle'].map((k) => [k, globalThis[k]]);
  const d = fakeDom(); const make = d.doc.createElement; const st = { made: [], gone: [], drew: [], asked: [], frames: [], still: false, seen: [], win: new Map() };
  const url = [URL.createObjectURL, URL.revokeObjectURL]; URL.createObjectURL = (f) => { st.made.push(f); return 'blob:x'; }; URL.revokeObjectURL = (u) => st.gone.push(u);
  d.doc.documentElement = make('html'); d.doc.documentElement.style = {};
  d.doc.createElement = (t) => {
    const e = make(t);
    if (t === 'img') { let src; Object.defineProperty(e, 'src', { get: () => src, set: (v) => { src = v; Object.assign(e, { naturalWidth: pic?.w ?? 0, naturalHeight: pic?.h ?? 0 }); if (pic !== 'wait') queueMicrotask(() => fire(e, pic ? 'load' : 'error')); } }); }
    if (t === 'canvas') {
      Object.assign(e, { width: 300, height: 150 });
      const ctx = { fillRect: (...a) => st.drew.push(['底', ctx.fillStyle, ...a]), drawImage: (from, ...a) => st.drew.push(['图', from, ...a, ctx.imageSmoothingQuality]), getImageData: () => { if (tainted) throw new Error('SecurityError'); return { data: [0, 0, 0, 0] }; } };
      e.getContext = () => ctx; e.toDataURL = (type, q) => { st.asked.push([type, q, e.width, e.height]); return urls(q); };
    }
    e.setPointerCapture = () => {};
    return e;
  };
  Object.assign(globalThis, {
    document: d.doc, Node: FakeNode, matchMedia: () => ({ matches: st.still }),
    window: { addEventListener: (k, f) => st.win.set(k, f), removeEventListener: (k, f) => { if (st.win.get(k) === f) st.win.delete(k); }, dispatchEvent: () => true },
    requestAnimationFrame: (f) => st.frames.push(f), cancelAnimationFrame: (id) => { st.frames[id - 1] = null; },
    ResizeObserver: class { constructor(f) { st.resize = f; } observe(e) { st.seen.push(e); } disconnect() { st.resize = null; } },
  });
  const done = () => { [URL.createObjectURL, URL.revokeObjectURL] = url; while (depth()) { const n = depth(); popLayer(); if (depth() === n) throw new Error('关不掉'); } for (const [k, v] of keep) if (v === undefined) delete globalThis[k]; else globalThis[k] = v; };
  return Promise.resolve().then(() => fn(d, st)).finally(done);
}
const FILE = { name: '假的.jpg' };

test('打开照片：先涂白（透明的不会变黑）再画、缩到该有的大小、网址用完就还', () => stage(async (d, st) => {
  const c = await loadPhoto(FILE); assert.deepEqual([c.width, c.height], [1024, 1365]); assert.deepEqual(st.made, [FILE]); assert.deepEqual(st.gone, ['blob:x']);
  assert.deepEqual(st.drew[0], ['底', '#fff', 0, 0, 1024, 1365]); assert.equal(st.drew[1][0], '图'); assert.deepEqual(st.drew[1].slice(2), [0, 0, 1024, 1365, 'high']);
}));

test('不是照片、坏掉的、没有大小的、不准读的 → 丢错；网址一样要还', async () => {
  for (const o of [{ pic: null }, { pic: { w: 0, h: 0 } }, { pic: { w: 10, h: 0 } }, { tainted: true }]) await stage(async (d, st) => { let end = ''; loadPhoto(FILE).catch(() => { end = '丢错'; }); await new Promise((r) => setImmediate(r)); assert.equal(end, '丢错', '马上说，不用等 20 秒'); assert.deepEqual(st.gone, ['blob:x']); }, o);
});

test('压成 256×256 的 JPEG：一半一半缩；第一次就够小就停', () => stage(async (d, st) => {
  const src = d.doc.createElement('canvas'); const s = toJpeg(src, { x: 10, y: 20, side: 1000 });
  assert.deepEqual(st.drew.map((x) => x.slice(2)), [[10, 20, 1000, 1000, 0, 0, 500, 500, 'high'], [0, 0, 500, 500, 0, 0, 256, 256, 'high']]); assert.equal(st.drew[0][1], src); assert.notEqual(st.drew[1][1], src);
  assert.deepEqual(st.asked, [['image/jpeg', 0.82, 256, 256]]); assert.match(s, /^A+$/, '只有 base64，没有前面那一段');
}));

test('照片很小：放大到 256，不会卡住；刚好 256 也画一次', () => stage(async (d, st) => {
  toJpeg(d.doc.createElement('canvas'), { x: 0, y: 0, side: 40 }); toJpeg(d.doc.createElement('canvas'), { x: 0, y: 0, side: 256 });
  assert.deepEqual(st.drew.map((x) => x.slice(2, 10)), [[0, 0, 40, 40, 0, 0, 256, 256], [0, 0, 256, 256, 0, 0, 256, 256]]);
}));

test('太大就降一点品质再试，60 KB 以内才停；到最低还是太大也不会一直试；浏览器给空的 → 丢错', async () => {
  const kb = (n) => 'A'.repeat(Math.ceil((n * 1024 * 4) / 3)); const big = (n) => (q) => `data:image/jpeg;base64,${kb(q > n ? 61 : 60)}`;
  await stage(async (d, st) => { toJpeg(d.doc.createElement('canvas'), { x: 0, y: 0, side: 300 }); assert.deepEqual(st.asked.map((a) => a[1]), [0.82, 0.7, 0.55]); }, { urls: big(0.55) });
  await stage(async (d, st) => { toJpeg(d.doc.createElement('canvas'), { x: 0, y: 0, side: 300 }); assert.deepEqual(st.asked.map((a) => a[1]), [0.82, 0.7, 0.55, 0.4]); }, { urls: big(0) });
  for (const bad of ['data:,', 'data:image/png;base64,AAAA']) await stage(async (d) => assert.throws(() => toJpeg(d.doc.createElement('canvas'), { x: 0, y: 0, side: 300 })), { urls: () => bad });
});

test('照片一直载不出来、也不说坏了：20 秒就放弃，不会一直挡着整个 App', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await stage(async (d, st) => {
      let end = ''; loadPhoto(FILE).then(() => { end = '好'; }, () => { end = '放弃'; }); await new Promise((r) => setImmediate(r)); t.mock.timers.tick(19999); await new Promise((r) => setImmediate(r)); assert.equal(end, '');
      t.mock.timers.tick(1); await new Promise((r) => setImmediate(r)); assert.equal(end, '放弃'); assert.deepEqual(st.gone, ['blob:x']);
    }, { pic: 'wait' });
  } finally { t.mock.timers.reset(); }
});

// ---------- 整页 ----------
const D = 328;
/** 开那一页。手指的位置写「离圆圈正中间几点」。 */
const crop = (fn, { size = [1000, 1000], answer = async () => ({ ok: true }), w = 440, hgt = 560, still = false, ...o } = {}) => stage(async (d, st) => {
  st.still = still; const canvas = d.doc.createElement('canvas'); [canvas.width, canvas.height] = size; const sent = []; let done = 0;
  const btn = d.mk('button'); d.doc.body.append(btn); btn.focus();
  const mk = d.doc.createElement; d.doc.createElement = (t) => { const e = mk(t); Object.defineProperty(e, 'clientWidth', { get: () => (e.classList.contains('crop-band') ? w : 0) }); Object.defineProperty(e, 'clientHeight', { get: () => (e.classList.contains('crop-band') ? hgt : 0) }); return e; };
  openAvatarCrop(canvas, { send: (j) => { sent.push(j); return answer(j); }, onDone: () => { done += 1; } });
  const el = d.doc.querySelector('.crop-page'); const q = (s) => el.querySelector(s); const band = q('.crop-band'); const size1 = () => parseFloat(band.style.getPropertyValue('--d'));
  band.getBoundingClientRect = () => ({ left: 0, top: 88, width: w, height: hgt });
  const at = (x, y) => ({ clientX: w / 2 + x, clientY: 88 + hgt / 2 + y }); let clock = 0;
  const p = {
    d, st, canvas, el, q, btn, sent, band, size1, done: () => done, ok: q('.crop-ok'), no: q('.crop-no'), note: q('.crop-note'),
    down: (id, x, y, extra) => fire(canvas, 'pointerdown', { pointerId: id, pointerType: 'touch', button: 0, ...at(x, y), ...extra }), move: (id, x, y) => fire(canvas, 'pointermove', { pointerId: id, ...at(x, y) }), up: (id, type = 'pointerup') => fire(canvas, type, { pointerId: id }),
    wheel: (deltaY, x = 0, y = 0, extra) => fire(canvas, 'wheel', { deltaY, deltaMode: 0, ctrlKey: false, ...at(x, y), ...extra }),
    view() { const m = /^translate\((-?[\d.e-]+)%, (-?[\d.e-]+)%\) scale\(([\d.]+)\)$/.exec(canvas.style.transform); assert.ok(m, canvas.style.transform); const short = Math.min(...size); return { x: (m[1] / 100) * (size[0] / short), y: (m[2] / 100) * (size[1] / short), s: +m[3] }; },
    /** 播 n 格（每格 16 毫秒）；回真的有跑几格。 */
    play(n = 200) { let ran = 0; for (let i = 0; i < n; i += 1) { const fs = st.frames.splice(0); clock += 16; for (const f of fs) if (f) { ran += 1; f(clock); } } return ran; },
  };
  p.play(4); await fn(p);
}, o);

test('一打开：全黑一页「头像」，照片放好、三句字和两颗钮；底下的不能按；进场两格后才开始', () => crop(async (p) => {
  assert.equal(p.el.getAttribute('role'), 'dialog'); assert.equal(p.d.textOf(p.el), '头像拖一下、两指放大，把脸放中间只有跟你同一个 Pocket 的人看得到取消用这张');
  assert.ok(p.el.classList.contains('is-visible')); assert.equal(depth(), 1); assert.equal(p.d.doc.activeElement, p.q('h2'));
  assert.equal(p.size1(), D); same(p.view(), { x: 0, y: 0, s: 440 / 328 }); assert.equal(p.canvas.getAttribute('aria-hidden'), 'true');
  assert.ok(p.el.listeners.some((l) => l.type === 'keydown'), 'Tab 只在这一页里转（trapFocus）');
}));

test('圆圈多大：平常 328；窄的手机两边各留 28；矮的手机留位子给那句话；再小也有 120；换方向跟着变、照片的位置不动', async () => {
  for (const [w, hgt, want] of [[440, 560, 328], [320, 560, 264], [440, 300, 252], [100, 100, 120]]) await crop(async (p) => assert.equal(p.size1(), want), { w, hgt });
  await crop(async (p) => { p.down(1, 0, 0); p.move(1, 30, 0); p.up(1); p.play(); const v = p.view(); assert.deepEqual(p.st.seen, [p.band]); p.st.resize(); same(p.view(), v); });
});

test('一指拖：跟着手指 1:1；拖过头变慢，放手回到边上；第二根手指以后的不理', () => crop(async (p) => {
  const s = 440 / 328, edge = (s - 1) / 2;
  p.down(1, 10, 10); p.move(1, 42.8, 10); near(p.view().x, 0.1, '', 1e-6); near(p.view().y, 0, '', 1e-6);
  p.move(1, 10 + 328, 10); const far = p.view().x; assert.ok(far > edge && far < 1, `${far}`); p.up(1); assert.equal(p.play(1), 1); p.play(); near(p.view().x, edge, '', 1e-6);
  p.down(1, 0, 0); p.down(2, 50, 0); p.down(3, 90, 90); const v = p.view(); p.move(3, -200, -200); same(p.view(), v); p.up(1); p.up(2); p.move(3, 40, 0); same(p.view(), v, '前两根放开以后也不理'); p.up(3); p.play(); same(p.view(), v); assert.equal(p.play(5), 0, '弹完就停');
  p.down(1, 0, 0); p.move(1, 300, 0); p.up(1, 'pointercancel'); p.play(); near(p.view().x, edge, '系统收走手指（来电、通知）也弹回来', 1e-6);
}));

test('两指放大：中间那一点不动；多一根、少一根手指都不会跳；太大、太小放手弹回 4 倍、1 倍', () => crop(async (p) => {
  p.down(1, -50, 0); const a = p.view(); p.down(2, 50, 0); same(p.view(), a, '放上第二根'); p.move(1, -100, 0); p.move(2, 100, 0); near(p.view().s, a.s * 2, '', 1e-6); near(p.view().x, 0, '', 1e-6);
  const b = p.view(); p.up(2); same(p.view(), b, '拿开一根'); p.move(1, -67.2, 0); near(p.view().x, b.x + 0.1, '剩下那根接着拖', 1e-6); p.up(1);
  p.down(1, -20, 0); p.down(2, 20, 0); p.move(1, -200, 0); p.move(2, 200, 0); assert.ok(p.view().s > 4 && p.view().s < 5); const top = p.view(); p.up(1); same(p.view(), top, '太大时拿开一根也不跳'); p.up(2); p.play(); near(p.view().s, 4, '', 1e-6);
  p.down(1, -150, 0); p.down(2, 150, 0); p.move(1, -5, 0); p.move(2, 5, 0); assert.ok(p.view().s < 1); p.up(1); p.up(2); p.play(); same(p.view(), { x: 0, y: 0, s: 1 });
  p.down(1, 0, 0); p.down(2, 0, 0); p.move(2, 0, 1); assert.ok(Number.isFinite(p.view().s), '两根手指叠在一起'); p.up(1, 'pointercancel'); p.up(2, 'pointercancel'); p.play(); assert.ok(p.view().s <= 4);
}));

test('弹回来的途中再抓住：从那个位置接着拖，不会跳；减少动态效果时直接到', async () => {
  await crop(async (p) => { p.down(1, 0, 0); p.move(1, 300, 0); p.up(1); p.play(3); const v = p.view(); assert.ok(v.x > (440 / 328 - 1) / 2 + 0.01, '还在弹'); p.down(1, 0, 0); same(p.view(), v); assert.equal(p.play(5), 0, '停住了'); same(p.view(), v); p.move(1, -1, 0); assert.ok(Math.abs(p.view().x - v.x) < 0.01); });
  await crop(async (p) => { p.down(1, 0, 0); p.move(1, 300, 0); p.up(1); near(p.view().x, (440 / 328 - 1) / 2, '', 1e-6); assert.equal(p.play(5), 0); }, { still: true });
});

test('电脑：滚轮放大缩小、不会捲页面、指着的地方不动、不超过界线；右键不拖', () => crop(async (p) => {
  const e = p.wheel(-100, 0, 0); assert.ok(e.defaultPrevented); assert.ok(p.view().s > 1.6); for (let i = 0; i < 40; i += 1) p.wheel(-100, 60, 0); near(p.view().s, 4, '', 1e-6);
  const spot = (v) => (60 / D - v.x) / v.s; const v = p.view(); p.wheel(50, 60, 0); near(spot(v), spot(p.view()), '', 1e-6); for (let i = 0; i < 40; i += 1) p.wheel(300); same(p.view(), { x: 0, y: 0, s: 1 });
  p.wheel(-3, 0, 0, { deltaMode: 1 }); assert.ok(p.view().s > 1.05, '一行一行捲的滑鼠'); const b = p.view().s; p.wheel(-10, 0, 0, { ctrlKey: true }); assert.ok(p.view().s / b > 1.09, '触控板两指开合'); const n = p.view(); p.down(1, 0, 0, { pointerType: 'mouse', button: 2 }); p.move(1, 90, 90); same(p.view(), n);
}));

test('用这张：送裁好的那一块，传好才关、只叫一次；关掉时画布的记忆体还掉', () => crop(async (p) => {
  let ok; p.answer = 1; fire(p.ok, 'click'); assert.equal(p.sent.length, 1); assert.match(p.sent[0], /^A+$/); const [, from, x, y, side] = p.st.drew[0]; assert.equal(from, p.canvas); near(side, 1000 / (440 / 328), '', 1e-6); near(x, (1000 - side) / 2, '', 1e-6); near(y, x, '', 1e-6);
  assert.equal(depth(), 1); await flush(); assert.equal(depth(), 0); assert.equal(p.done(), 1); assert.ok(!p.el.classList.contains('is-visible')); assert.equal(p.d.doc.activeElement, p.btn, '焦点回到原来那颗');
  assert.equal(p.canvas.width, 1000, '退场时还看得到'); fire(p.el, 'transitionend'); assert.equal(p.canvas.width + p.canvas.height, 0); assert.equal(p.el.isConnected, false); assert.equal(ok, undefined);
}));

test('放大过头、还在弹回来就按「用这张」：送的是弹完以后的（4 倍），不是画面上那一格', () => crop(async (p) => {
  p.down(1, -20, 0); p.down(2, 20, 0); p.move(1, -300, 0); p.move(2, 300, 0); p.up(1); p.up(2); p.play(2); assert.ok(p.view().s > 4.05, '还在弹'); fire(p.ok, 'click'); near(p.st.drew[0][4], 250, '', 1e-6); await flush();
}));

test('传的时候：两颗钮不能按、返回也不关、不能拖；连按只送一次；超过 1 秒写「正在换…」', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); let go;
  return crop(async (p) => {
    p.down(1, 0, 0); p.move(1, 300, 0); fire(p.ok, 'click'); fire(p.ok, 'click'); assert.equal(p.sent.length, 1); assert.ok(p.ok.disabled && p.no.disabled); near(p.st.drew[0][2], 0, '还按着也是送弹回去以后的', 1e-6);
    fire(p.no, 'click'); popLayer(); assert.equal(depth(), 1); const v = p.view(); p.move(1, 0, 0); p.down(4, 0, 0); p.move(4, 90, 0); p.wheel(-100); same(p.view(), v);
    t.mock.timers.tick(999); assert.equal(p.d.textOf(p.ok), '用这张'); t.mock.timers.tick(1); assert.equal(p.d.textOf(p.ok), '正在换…');
    go({ ok: false }); await flush(); assert.equal(p.d.textOf(p.ok), '用这张'); fire(p.ok, 'click'); go({ ok: false }); await flush(); t.mock.timers.tick(2000); assert.equal(p.d.textOf(p.ok), '用这张', '马上就失败的，之后不会冒出「正在换…」');
    fire(p.ok, 'click'); go({ ok: true }); await flush(); assert.equal(p.done(), 1); assert.equal(depth(), 0);
  }, { answer: () => new Promise((r) => { go = r; }), still: true });
});

test('没成功：留在这页、拖好的位置不变、写原因、念一次，再按可以再送', async () => {
  for (const [reason, text] of [['offline', '没传上去，再试一次'], ['net', '没传上去，再试一次'], ['error', '没传上去，再试一次'], ['limited', '今天换太多次了，明天再试'], ['relogin', '登录已过期，请先在「个人」页「同步」那一列重新登录。'], ['switched', '账号已更换，请重新整理。'], ['unclaimed', '先开始同步，才能换头像']]) {
    let n = 0;
    await crop(async (p) => {
      p.down(1, 0, 0); p.move(1, 30, 0); p.up(1); p.play(); const v = p.view(); said(); fire(p.ok, 'click'); await flush();
      assert.equal(p.d.textOf(p.note), text); assert.ok(p.note.classList.contains('is-error')); assert.equal(said(), text); assert.equal(depth(), 1); assert.equal(p.done(), 0); same(p.view(), v); assert.ok(!p.ok.disabled && !p.no.disabled); assert.equal(p.d.textOf(p.ok), '用这张'); assert.equal(p.d.doc.activeElement, p.ok);
      fire(p.ok, 'click'); assert.equal(p.d.textOf(p.note), '只有跟你同一个 Pocket 的人看得到', '再送时先收掉'); assert.ok(!p.note.classList.contains('is-error')); await flush(); assert.equal(p.done(), 1); assert.equal(p.sent.length, 2);
    }, { answer: async () => (n++ ? { ok: true } : { ok: false, reason }) });
  }
  await crop(async (p) => { fire(p.ok, 'click'); await flush(); assert.equal(p.d.textOf(p.note), '没传上去，再试一次'); assert.equal(p.sent.length, 0); }, { urls: () => 'data:,' });
});

test('取消、Esc：直接关，什么都没送；关掉以后不再动、不再听', async () => {
  for (const how of ['no', 'esc']) await crop(async (p) => {
    p.down(1, 0, 0); p.move(1, 300, 0); p.up(1); if (how === 'no') fire(p.no, 'click'); else popLayer(); assert.equal(depth(), 0); assert.equal(p.done() + p.sent.length, 0); assert.equal(p.play(5), 0); assert.equal(p.st.resize, null); assert.equal(p.st.win.size, 0); assert.equal(p.d.doc.activeElement, p.btn);
  });
});

test('状态栏跟着变黑，关掉就回来；阻挡画面出现也关、那时传到一半的结果不会当掉；已经有阻挡画面就不开', async () => {
  let go;
  await crop(async (p) => {
    const root = p.d.doc.documentElement; assert.ok(root.classList.contains('crop-bar')); fire(p.ok, 'click'); p.st.win.get('jizhang:blocked')(); assert.equal(depth(), 0); assert.ok(!root.classList.contains('crop-bar'));
    go({ ok: true }); await flush(); assert.equal(p.done(), 0);
  }, { answer: () => new Promise((r) => { go = r; }) });
  await stage(async (d) => { const b = d.mk('div'); b.setAttribute('data-db-closed', ''); d.doc.body.append(b); openAvatarCrop(d.doc.createElement('canvas'), { send() {}, onDone() {} }); assert.equal(d.doc.querySelector('.crop-page'), null); assert.equal(depth(), 0); assert.ok(!d.doc.documentElement.classList.contains('crop-bar')); });
});
