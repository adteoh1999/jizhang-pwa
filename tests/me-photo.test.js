// 个人页身份卡的圆圈（js/ui/me-photo.js）：放照片、换一张、拿掉。选档、裁照片、服务器都是假的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mePhoto } from '../js/ui/me-photo.js';
import { photosFrom } from '../js/ui/face-photo.js';
import { depth, popLayer } from '../js/ui/nav.js';
import { FakeNode, fakeDom, fire } from './helpers/fake-dom.js';
import { flush } from './helpers/pocket-ui.js';
import { css } from './helpers/css-tokens.js';

const V = (n) => `dddddddd-0000-4000-8000-${String(n).padStart(12, '0')}`;
const B64 = '/9j/AAAA';
const FILE = { name: '假的.jpg' };

/** pic：false＝打不开、'wait'＝一直没载好。answer：服务器怎么回（换、拿掉都是它）。 */
async function me(t, fn, { mine = null, state = 'idle', pic = true, answer = async () => ({ ok: true }), still = false, later } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const keep = ['document', 'Node', 'matchMedia', 'window', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver'].map((k) => [k, globalThis[k]]);
  const d = fakeDom(); const make = d.doc.createElement; const log = []; const pops = []; let load = null; let tries = 0; const url = [URL.createObjectURL, URL.revokeObjectURL]; URL.createObjectURL = (f) => { if (f === FILE) tries += 1; return 'blob:x'; }; URL.revokeObjectURL = () => {};
  d.doc.documentElement = make('html');
  d.doc.createElement = (tag) => {
    const e = make(tag);
    if (tag === 'img') { let src; Object.assign(e, { complete: false, naturalWidth: 800, naturalHeight: 900 }); Object.defineProperty(e, 'src', { get: () => src, set: (v) => { src = v; load = () => fire(e, pic ? 'load' : 'error'); if (pic !== 'wait') queueMicrotask(load); } }); }
    if (tag === 'canvas') { e.getContext = () => ({ fillRect() {}, drawImage() {}, getImageData() {} }); e.toDataURL = () => `data:image/jpeg;base64,${B64}`; }
    if (tag === 'div') Object.assign(e, { clientWidth: 440, clientHeight: 560 });
    if (tag === 'input') e.click = () => { log.push('开选单'); };
    if (tag === 'button') e.animate = (kf, o) => { pops.push([kf[0].transform, o.duration, o.easing]); return { cancel() {} }; };
    return e;
  };
  Object.assign(globalThis, { document: d.doc, Node: FakeNode, matchMedia: () => ({ matches: still }), window: { addEventListener() {}, removeEventListener() {} }, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, ResizeObserver: class { observe() {} disconnect() {} } });
  const st = { mine, photos: { [V(1)]: B64, [V(2)]: '/9j/BBBB' } }; photosFrom((v) => st.photos[v] ?? null); let asks = 0; const sent = [];
  const pockets = { mine: async () => { asks += 1; if (later !== undefined) st.mine = later; return { ok: true }; }, setPhoto: async (j) => { sent.push(j); const r = await answer(j); if (r.ok) st.mine = j ? V(2) : null; return r; } };
  const box = mePhoto({ store: { myPhoto: () => st.mine }, pockets, sync: { status: () => ({ state }) }, initial: 'M' }); d.doc.body.append(box.el);
  const btn = box.el.querySelector('button'), input = box.el.querySelector('input'), circle = box.el.querySelector('.me-avatar');
  const p = {
    d, st, box, btn, input, circle, log, pops, sent, asks: () => asks, tries: () => tries, load: () => load(), img: () => circle.querySelector('img'), say: () => btn.getAttribute('aria-label'), toast: () => d.textOf(d.doc.querySelector('.toast-message') ?? ''),
    page: () => d.doc.querySelector('.crop-page'), sheet: () => d.doc.querySelector('.action-sheet'), wait: () => d.textOf(d.doc.querySelector('.alert-busy') ?? ''),
    choose: (text) => fire(d.doc.querySelectorAll('.action-sheet button').find((b) => d.textOf(b) === text), 'click'), pick: async (f = FILE) => { input.files = f ? [f] : []; input.value = 'C:\\fake'; fire(input, 'change'); await flush(); },
  };
  try { await fn(p); } finally { while (depth()) { const n = depth(); popLayer(); if (depth() === n) break; } photosFrom(() => null); [URL.createObjectURL, URL.revokeObjectURL] = url; t.mock.timers.reset(); for (const [k, v] of keep) if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
}

test('还没有照片：圆圈是字、按钮念「放张照片」；一点就直接开系统的选单（同一下点击里），只收图', (t) => me(t, async (p) => {
  assert.equal(p.say(), '放张照片'); assert.equal(p.d.textOf(p.circle), 'M'); assert.equal(p.circle.getAttribute('aria-hidden'), 'true'); assert.ok(p.btn.querySelector('.me-cam svg')); assert.equal(p.img(), null);
  assert.deepEqual(['type', 'accept', 'tabindex', 'aria-hidden'].map((k) => p.input.getAttribute(k)), ['file', 'image/*', '-1', 'true']); assert.ok(p.input.hidden && p.input.isConnected);
  fire(p.btn, 'click'); assert.deepEqual(p.log, ['开选单']); assert.equal(depth(), 0);
}));

test('已经有照片：圆圈是照片、念「换头像」；点了出 App 自己的选单', (t) => me(t, async (p) => {
  assert.equal(p.say(), '换头像'); assert.ok(p.img()); assert.equal(p.circle.getAttribute('data-av'), V(1));
  fire(p.btn, 'click'); assert.deepEqual(p.log, []); assert.deepEqual(p.sheet().querySelectorAll('button').map((b) => [p.d.textOf(b), b.classList.contains('is-destructive')]), [['换一张', false], ['拿掉照片，用回字', true], ['取消', false]]);
  p.choose('取消'); await flush(); assert.deepEqual([p.log, p.sent], [[], []]);
}, { mine: V(1) }));

test('「换一张」：按下去以后马上开系统的选单，中间不等别的（iPhone 隔久了就不给开）', (t) => me(t, async (p) => {
  fire(p.btn, 'click'); p.choose('换一张'); await Promise.resolve(); await Promise.resolve(); assert.deepEqual(p.log, ['开选单']);
}, { mine: V(1) }));

test('还没开始同步：不开选单，说要先开始同步；登录过期、离线照样能选（送的时候才说）', async (t) => {
  for (const mine of [null, V(1)]) await me(t, async (p) => { fire(p.btn, 'click'); assert.equal(p.toast(), '先开始同步，才能换头像'); assert.deepEqual(p.log, []); assert.equal(depth(), 0); }, { state: 'unclaimed', mine });
  for (const state of ['signed-out', 'offline', 'error']) await me(t, async (p) => { fire(p.btn, 'click'); assert.deepEqual(p.log, ['开选单']); }, { state });
});

test('选好 → 开裁照片那页；同一张可以再选一次；没选就什么都不做', (t) => me(t, async (p) => {
  await p.pick(null); assert.equal(p.page(), null); await p.pick(); assert.ok(p.page()); assert.equal(p.input.value, ''); t.mock.timers.tick(5000); assert.equal(p.wait(), '', '很快打开的，之后不会冒出「正在打开照片…」');
}));

test('换好了：关掉那页、圆圈换成照片、弹一下、说「换好了」', async (t) => {
  await me(t, async (p) => {
    await p.pick(); fire(p.page().querySelector('.crop-ok'), 'click'); await flush(); assert.deepEqual(p.sent, [B64]); assert.equal(depth(), 0); assert.equal(p.circle.getAttribute('data-av'), V(2)); assert.ok(p.img()); assert.equal(p.say(), '换头像'); assert.equal(p.toast(), '换好了');
    assert.deepEqual(p.pops, [['scale(.72)', 500, 'cubic-bezier(.2, 1.5, .4, 1)']]);
  });
  await me(t, async (p) => { await p.pick(); fire(p.page().querySelector('.crop-ok'), 'click'); await flush(); assert.deepEqual(p.pops, []); assert.equal(p.toast(), '换好了'); }, { still: true });
});

test('打不开：说「这张打不开，换一张试试」，不开那页；之后还能再选', (t) => me(t, async (p) => {
  await p.pick(); assert.equal(p.toast(), '这张打不开，换一张试试'); assert.equal(p.page(), null); assert.equal(depth(), 0); assert.equal(p.wait(), ''); await p.pick(); assert.equal(p.tries(), 2); assert.equal(p.toast(), '这张打不开，换一张试试');
}, { pic: false }));

test('打开很久：0.4 秒才出现「正在打开照片…」，这时不能再选；好了就收掉、开那页', (t) => me(t, async (p) => {
  await p.pick(); t.mock.timers.tick(399); assert.equal(p.wait(), ''); t.mock.timers.tick(1); assert.equal(p.wait(), '正在打开照片…'); const first = p.load; p.input.files = [FILE]; fire(p.input, 'change'); await flush();
  first(); await flush(); assert.equal(p.wait(), ''); assert.ok(p.page()); assert.equal(p.d.doc.querySelectorAll('.crop-page').length, 1); assert.equal(depth(), 1);
}, { pic: 'wait' }));

test('拿掉：挡住画面「正在拿掉…」；成功 → 字、弹一下、「用回字了」', async (t) => {
  let go;
  await me(t, async (p) => {
    fire(p.btn, 'click'); p.choose('拿掉照片，用回字'); await flush(); assert.equal(p.wait(), '正在拿掉…'); assert.deepEqual(p.sent, [null]); go({ ok: true }); await flush();
    assert.equal(p.wait(), ''); assert.equal(p.img(), null); assert.equal(p.d.textOf(p.circle), 'M'); assert.equal(p.say(), '放张照片'); assert.equal(p.toast(), '用回字了'); assert.equal(p.pops.length, 1); assert.deepEqual(p.log, []);
  }, { mine: V(1), answer: () => new Promise((r) => { go = r; }) });
});

test('拿不掉：照片还在，写原因', async (t) => {
  for (const [reason, text] of [['offline', '没拿掉，再试一次'], ['net', '没拿掉，再试一次'], ['error', '没拿掉，再试一次'], ['relogin', '登录已过期，请先在「个人」页「同步」那一列重新登录。']]) await me(t, async (p) => {
    fire(p.btn, 'click'); p.choose('拿掉照片，用回字'); await flush(); assert.equal(p.toast(), text); assert.equal(p.wait(), ''); assert.ok(p.img()); assert.equal(p.say(), '换头像'); assert.equal(p.pops.length, 0);
  }, { mine: V(1), answer: async () => ({ ok: false, reason }) });
});

test('进这一页：照手机里现在的画，再问一次服务器；别的手机换过就跟着换；一样的不重画（不会闪）', (t) => me(t, async (p) => {
  const img = p.img(); await p.box.enter(); assert.equal(p.asks(), 1); assert.equal(p.img(), img); p.st.mine = V(2); await p.box.enter(); assert.equal(p.circle.getAttribute('data-av'), V(2)); p.st.mine = null; const again = p.box.enter(); assert.equal(p.img(), null, '不用等服务器'); await again; assert.equal(p.say(), '放张照片');
}, { mine: V(1) }));

test('进这一页：别的手机刚换过，服务器说了才知道 → 问完就换上', (t) => me(t, async (p) => {
  await p.box.enter(); assert.equal(p.circle.getAttribute('data-av'), V(2)); assert.equal(p.say(), '换头像');
}, { later: V(2) }));

test('Safari 点按钮不会让它拿到焦点：自己给，裁照片、选单、拿掉以后焦点才回得到圆圈', async (t) => {
  const at = (p) => p.d.doc.activeElement === p.btn;
  await me(t, async (p) => { assert.equal(at(p), false); fire(p.btn, 'click'); await p.pick(); assert.equal(at(p), false); fire(p.page().querySelector('.crop-no'), 'click'); assert.ok(at(p), '取消'); });
  await me(t, async (p) => { fire(p.btn, 'click'); await p.pick(); fire(p.page().querySelector('.crop-ok'), 'click'); await flush(); assert.ok(at(p), '换好了'); });
  await me(t, async (p) => { fire(p.btn, 'click'); p.choose('拿掉照片，用回字'); await flush(); assert.ok(at(p), '拿掉'); }, { mine: V(1) });
});

// ---------- 样式 ----------
const rule = (sel) => { const at = css.indexOf(`\n${sel} {`); assert.ok(at >= 0, sel); return css.slice(at, css.indexOf('}', at)); };
test('样式照设计档：相机 26、突出右 6 下 5、外面一圈柠檬；焦点框在柠檬卡上看得见', () => {
  assert.match(rule('.me-photo'), /position: relative;/); assert.match(rule('.me-photo > button'), /border-radius: 50%;/);
  const cam = rule('.me-cam'); for (const x of ['right: -6px', 'bottom: -5px', 'width: 26px', 'height: 26px', '0 0 0 2.5px #E9FD5E', '0 3px 8px -2px rgba(60, 72, 0, 0.4)', 'color: var(--card-ink)']) assert.ok(cam.includes(x), x);
  assert.match(rule('.me-photo > button:focus-visible'), /outline-color: var\(--card-ink\);/); assert.match(rule('.me-avatar'), /position: relative;/);
  assert.match(css.slice(css.indexOf('@media (prefers-contrast: more)')), /\n  \.me-avatar\.has-photo \{ box-shadow: 0 0 0 1px var\(--card-ink-2\); \}/, '增加对比度：照片也有一圈边');
});
test('裁照片页：整页一个颜色（跟状态栏那条一样）、照片那块自己管手势、圆圈外面暗 62%、字有上限不会挤掉照片', () => {
  const page = rule('.crop-page'); for (const x of ['position: fixed', 'inset: 0', 'background: #10100E', 'opacity 260ms', 'transform 420ms cubic-bezier(.32, .72, 0, 1)', 'translateY(40px)']) assert.ok(page.includes(x), x);
  const band = rule('.crop-band'); for (const x of ['overflow: hidden', 'touch-action: none']) assert.ok(band.includes(x), x);
  assert.ok(rule('.crop-hole').includes('0 0 0 100vmax rgba(14, 14, 12, 0.62)')); assert.ok(rule('.crop-ok').includes('background: #E7FE54')); assert.match(rule('.crop-note'), /min\([\d.]+rem, \d+px\)/); assert.match(rule('.crop-tip'), /min\([\d.]+rem, \d+px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^@]*\.crop-page \{ transform: none; transition: opacity/);
});
