// 看大图（js/ui/photo-view.js，v6.2）：放哪里、多大；从小图长大、缩回去；按哪里都能关。假 DOM 上跑，没有真的图。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withDom, flush } from './helpers/pocket-ui.js';
import { fire } from './helpers/fake-dom.js';
import { depth, popLayer } from '../js/ui/nav.js';
import { openPhotoView, placePhoto } from '../js/ui/photo-view.js';

const BIG = { W: 440, H: 956, top: 119 }; // 让开 59 ＋ 60
const r = (o) => [o.w, o.h, o.y, o.tall].map((v) => (typeof v === 'number' ? Math.round(v) : v));

test('多大、放哪：照宽度放在正中间；会碰到关掉那颗就往下移；离底至少 34；太长的照宽度、上下捲', () => {
  assert.deepEqual(r(placePhoto(3000, 4000, BIG)), [408, 544, 206, false], '直的照片：正中间');
  assert.deepEqual(r(placePhoto(4000, 3000, BIG)), [408, 306, 325, false], '横的');
  assert.deepEqual(r(placePhoto(1290, 2796, BIG)), [370, 803, 119, false], '手机截图：整张放得下，底下留 34');
  assert.deepEqual(r(placePhoto(1000, 4000, BIG)), [408, 1632, 119, true], '很长的单据');
  assert.deepEqual(r(placePhoto(1170, 2532, { W: 320, H: 568, top: 80 })), [288, 623, 80, true], '最小的手机：同一张截图要捲');
  // 刚好 1.25 倍：还是整张；多一点就捲
  const room = BIG.H - BIG.top - 34;
  assert.deepEqual([placePhoto(408, room * 1.25, BIG).tall, placePhoto(408, room * 1.25 + 1, BIG).tall], [false, true]);
});

const SRC = { src: 'blob:大', w: 3000, h: 4000 };
/** 一颗小图、假的尺寸。runs 记每一段动画。 */
const view = (t, fn, { calm = false, decode, photo = SRC } = {}) => withDom(t, async (x) => {
  const media = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: calm });
  const off = [];
  const { removeEventListener } = window;
  Object.assign(window, { innerWidth: 440, innerHeight: 956, removeEventListener: (k, f) => { off.push(k); removeEventListener(k, f); } });
  const root = document.documentElement ?? (document.documentElement = document.createElement('html'));
  const runs = [];
  const make = document.createElement;
  document.createElement = (tag) => {
    const el = make(tag);
    if (tag === 'img') {
      el.animate = (frames, o) => { const a = { frames, ...o, cancel: () => { a.gone = true; } }; runs.push(a); return a; };
      el.getBoundingClientRect = () => ({ left: 16, top: 206, width: 408, height: 544 });
      if (decode) el.decode = decode;
    }
    for (const [k, v] of [['clientWidth', 440], ['clientHeight', 956], ['offsetTop', 63]]) Object.defineProperty(el, k, { configurable: true, get: () => v });
    return el;
  };
  const thumb = document.createElement('button');
  thumb.getBoundingClientRect = () => ({ left: 264, top: 300, width: 156, height: 208 });
  document.body.append(thumb);
  thumb.focus();
  const s = {
    ...x, runs, root, thumb, off,
    page: () => document.querySelector('.pview'),
    open: async () => { openPhotoView({ ...photo, thumb }); await flush(); },
    gone: () => thumb.classList.contains('is-gone'),
  };
  try { await fn(s); } finally { while (depth()) popLayer(); x.tick(1000); thumb.remove(); document.createElement = make; if (media === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = media; }
});

test('打开：从小图长大 360，小图先藏起来；状态栏变黑、焦点在关掉那颗', (t) => view(t, async (s) => {
  await s.open();
  const p = s.page();
  assert.equal(p.querySelector('.pview-scroll').classList.contains('is-tall'), false);
  assert.deepEqual([depth(), p.getAttribute('role'), p.getAttribute('aria-modal'), p.classList.contains('is-on'), s.gone()], [1, 'dialog', 'true', true, true]);
  const img = p.querySelector('img');
  assert.deepEqual([img.getAttribute('src'), img.getAttribute('alt'), img.style.width, img.style.height], ['blob:大', '你传的图', '408px', '544px']);
  const close = p.querySelector('button');
  assert.deepEqual([close.getAttribute('aria-label'), document.activeElement === close, s.root.classList.contains('crop-bar')], ['关掉大图', true, true]);
  assert.ok(p.listeners.some((l) => l.type === 'keydown'), 'Tab 不跑到后面那页（trapFocus；假 DOM 跑不动，真浏览器另外按）');
  assert.deepEqual(s.runs.map((a) => [a.frames.map((f) => f.transform), a.duration, a.easing]), [[['translate(248px, 94px) scale(0.38235294117647056)', 'none'], 360, 'cubic-bezier(.32, .72, 0, 1)']]);
}));

for (const [how, act] of [
  ['图', (s) => fire(s.page().querySelector('img'), 'click')], ['空的地方', (s) => fire(s.page(), 'click')],
  ['关掉那颗', (s) => fire(s.page().querySelector('button'), 'click')], ['Esc', () => popLayer()],
]) {
  test(`按${how}就关：缩回小图 280；190 的时候小图先出来、大图 90 淡掉；焦点回小图`, (t) => view(t, async (s) => {
    await s.open();
    const el = s.page();
    act(s); act.length && fire(el, 'click');
    assert.deepEqual([depth(), document.activeElement === s.thumb, s.gone(), el.classList.contains('is-on'), s.root.classList.contains('crop-bar')], [0, true, true, false, false]);
    assert.deepEqual(s.runs.slice(1).map((a) => [a.frames, a.duration, a.delay, a.fill]), [
      [[{ transform: 'none' }, { transform: 'translate(248px, 94px) scale(0.38235294117647056)' }], 280, 0, 'both'],
      [[{ opacity: 1 }, { opacity: 0 }], 90, 190, 'both'],
    ], '只关一次');
    s.tick(189);
    assert.equal(s.gone(), true);
    s.tick(1);
    assert.deepEqual([s.gone(), s.page() === el], [false, true]);
    s.tick(90);
    assert.equal(s.page(), null);
    assert.deepEqual(s.off.sort(), ['jizhang:blocked', 'resize']);
  }));
}

test('很长的单据：可以上下捲', (t) => view(t, async (s) => {
  await s.open();
  assert.equal(s.page().querySelector('.pview-scroll').classList.contains('is-tall'), true);
}, { photo: { ...SRC, h: 20000 } }));

test('还在长大就关：停掉长大那段，从现在的样子缩回去', (t) => view(t, async (s) => {
  await s.open();
  const look = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ transform: 'matrix(0.7, 0, 0, 0.7, 90, 40)' });
  try { popLayer(); } finally { globalThis.getComputedStyle = look; }
  assert.deepEqual([s.runs[0].gone, s.runs[1].frames[0]], [true, { transform: 'matrix(0.7, 0, 0, 0.7, 90, 40)' }]);
}));

test('还在缩回去又按小图：不会叠两个', (t) => view(t, async (s) => {
  await s.open();
  popLayer();
  await s.open();
  assert.equal(depth(), 0);
  s.tick(300);
  await s.open();
  assert.equal(depth(), 1);
}));

test('减少动态：直接出来、直接不见，没有动画', (t) => view(t, async (s) => {
  await s.open();
  assert.deepEqual([s.page().classList.contains('is-on'), s.runs.length], [true, 0]);
  popLayer();
  assert.deepEqual([s.page(), s.gone(), s.runs.length], [null, false, 0]);
}, { calm: true }));

test('大图解得慢：最多等 150 毫秒就开始；还没开始就关，什么都不留下', async (t) => {
  await view(t, async (s) => {
    await s.open();
    assert.deepEqual([s.runs.length, s.gone(), s.page().classList.contains('is-on')], [0, false, false]);
    s.tick(150); await flush();
    assert.deepEqual([s.runs.length, s.gone()], [1, true]);
  }, { decode: () => new Promise(() => {}) });
  await view(t, async (s) => {
    await s.open();
    popLayer();
    s.tick(150); await flush();
    assert.deepEqual([s.page(), s.runs.length, s.gone(), depth()], [null, 0, false, 0]);
  }, { decode: () => new Promise(() => {}) });
  await view(t, async (s) => { await s.open(); assert.equal(s.runs.length, 1, '图坏了也照开'); }, { decode: async () => { throw new Error('EncodingError'); } });
});

test('关掉的时候出了没想到的错：大图照样拿掉，不会留一层盖着', (t) => view(t, async (s) => {
  await s.open();
  s.thumb.getBoundingClientRect = () => { throw new Error('没想到的'); };
  popLayer();
  s.tick(300);
  assert.deepEqual([s.page(), s.gone()], [null, false]);
}));

test('手机转向（宽度变了）、出现阻挡画面就关；只有高度变不关；阻挡画面已经在就不开', (t) => view(t, async (s) => {
  await s.open();
  window.innerHeight = 600; s.win('resize');
  assert.equal(depth(), 1);
  window.innerWidth = 956; s.win('resize');
  assert.equal(depth(), 0);
  s.tick(300);
  window.innerWidth = 440;
  await s.open();
  s.win('jizhang:blocked');
  assert.equal(depth(), 0);
  s.tick(300);
  const b = document.createElement('div');
  b.setAttribute('data-db-closed', '');
  document.body.append(b);
  await s.open();
  assert.deepEqual([depth(), s.page(), s.gone()], [0, null, false]);
}));

test('新档在离线清单', () => assert.ok(readFileSync(new URL('../sw.js', import.meta.url), 'utf8').includes("'./js/ui/photo-view.js',")));
