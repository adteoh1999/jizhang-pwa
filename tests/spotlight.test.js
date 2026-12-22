// 改版 C Task 19：spotlight 与柠檬卡按压、按钮回弹（设计 §6.1、§6.2；主控裁定 task-19-rulings.md 第 1–17 条；数值照样品 v3）。
// spotStep 是纯状态机（直接测）；attachSpotlight 用最小的假 DOM＋假计时器测行为（照 tests/ring.test.js 的假 DOM 做法）；
// 接线（home.js、stats-view.js、app.js、sw.js）与 CSS 读原始码。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, blockAfter } from './helpers/css-tokens.js';
import { spotStep, attachSpotlight } from '../js/ui/spotlight.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// 比原始码前先拿掉注释：/* */ 与「行首或空白后面」的 //（字串里的 //，例如网址，前面不是空白，不会被切掉）
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

// ---------------- spotStep（纯状态机） ----------------
const IDLE = { phase: 'idle' };
const start = (o = {}) => spotStep(IDLE, { type: 'start', x: 100, y: 100, t: 1000, touches: 1, onExcluded: false, reduced: false, ...o });
const move = (s, dx, dy = 0, o = {}) => spotStep(s, { type: 'move', x: 100 + dx, y: 100 + dy, touches: 1, outside: false, ...o });
const tick = (s, t) => spotStep(s, { type: 'tick', t });
const following = () => tick(start(), 1200);

test('spotStep：按下 → pending（记下起点与时间）；按在排除的元素上、多指 → idle', () => {
  const s = start();
  assert.equal(s.phase, 'pending');
  assert.deepEqual([s.x0, s.y0, s.t0], [100, 100, 1000]);
  assert.equal(start({ onExcluded: true }).phase, 'idle');
  assert.equal(start({ touches: 2 }).phase, 'idle');
  assert.equal(spotStep(following(), { type: 'start', x: 5, y: 5, t: 3000, touches: 2 }).phase, 'idle', '第二根手指按下');
});

test('spotStep：pending 中离起点超过 8px 才当成捲动（7px、刚好 8px 不算，9px 算；斜着走看直线距离）', () => {
  const s = start();
  assert.equal(move(s, 7).phase, 'pending');
  assert.equal(move(s, 8).phase, 'pending', '刚好 8px 不算（样品是 > 8）');
  assert.equal(move(s, 0, -8).phase, 'pending');
  assert.equal(move(s, 9).phase, 'scroll');
  assert.equal(move(s, 0, -9).phase, 'scroll');
  assert.equal(move(s, 6, 6).phase, 'scroll', '√72 ≈ 8.49 > 8');
  assert.equal(move(s, 5, 6).phase, 'pending', '√61 ≈ 7.81');
  assert.equal(move(s, 5).phase === 'pending' && move(s, 5), s, '没超过：回原本那个 state');
  assert.equal(move(s, 3, 0, { outside: true }).phase, 'pending', 'pending 只看 8px，不看 outside');
});

test('spotStep：pending 满 200ms（tick）才进 follow，199ms 还在 pending；减少动态效果收到 tick 不进 follow', () => {
  const s = start();
  assert.equal(tick(s, 1199).phase, 'pending');
  assert.equal(tick(s, 1200).phase, 'follow');
  assert.equal(tick(s, 1500).phase, 'follow');
  const r = start({ reduced: true });
  assert.equal(r.phase, 'pending');
  assert.equal(tick(r, 1200).phase, 'pending');
  assert.equal(tick(r, 9000).phase, 'pending');
});

test('spotStep：计时器在「按下＋200」那一刻叫，减回去有小数误差（1000.1 → 199.999…）也要进 follow', () => {
  const t0 = 1000.1;
  assert.ok(t0 + 200 - t0 < 200, '这个数字真的有误差');
  assert.equal(tick(start({ t: t0 }), t0 + 200).phase, 'follow');
  assert.equal(tick(start({ t: t0 }), t0 + 199).phase, 'pending');
});

test('spotStep：follow 中移动更新位置；离开卡片（outside）→ swallow；swallow 收到移动、tick 都不变，只等放开／取消', () => {
  const f = following();
  const m = move(f, 30, -20);
  assert.equal(m.phase, 'follow');
  assert.deepEqual([m.x, m.y], [130, 80]);
  assert.deepEqual([m.x0, m.y0, m.t0], [100, 100, 1000], '起点不变');
  const sw = move(m, 300, 0, { outside: true });
  assert.equal(sw.phase, 'swallow');
  assert.equal(move(sw, 10, 0), sw, '回到卡片上也不再跟随');
  assert.equal(move(sw, 400, 0, { outside: true }), sw);
  assert.equal(tick(sw, 99999), sw);
});

test('spotStep：scroll 之后不再进 follow；idle 收到 move／tick 不变', () => {
  const sc = move(start(), 20);
  assert.equal(sc.phase, 'scroll');
  assert.equal(tick(sc, 5000), sc);
  assert.equal(move(sc, 0), sc);
  assert.equal(move(IDLE, 50).phase, 'idle');
  assert.equal(tick(IDLE, 5000).phase, 'idle');
});

test('spotStep：任何状态放开、取消 → idle；任何状态多指 → idle', () => {
  const all = [IDLE, start(), start({ reduced: true }), following(), move(start(), 20), move(following(), 300, 0, { outside: true })];
  assert.deepEqual(all.map((s) => s.phase), ['idle', 'pending', 'pending', 'follow', 'scroll', 'swallow']);
  for (const s of all) {
    assert.equal(spotStep(s, { type: 'end' }).phase, 'idle', `${s.phase} 放开`);
    assert.equal(spotStep(s, { type: 'cancel' }).phase, 'idle', `${s.phase} 取消`);
    assert.equal(spotStep(s, { type: 'move', x: 100, y: 100, touches: 2, outside: false }).phase, 'idle', `${s.phase} 多指`);
  }
});

// ---------------- attachSpotlight（假 DOM＋假计时器） ----------------
// 测试没有 DOM：最小的假 DOM（只够 dom.js 的 h() 与 attachSpotlight 用）。log 依序记：量卡片位置、加／拿 class、写亮光位置。
class FakeNode {}
function fakeDom() {
  const log = [];
  const mk = (tag, label = '') => {
    const el = new FakeNode();
    const cls = new Set();
    let transform = '';
    const name = () => label || [...cls][0] || tag;
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [], parent: null, listeners: [], selectors: [], style: {},
      setAttribute(k, v) { el.attrs[k] = String(v); },
      append(...cs) { for (const c of cs) { c.parent = el; el.children.push(c); } },
      prepend(...cs) { for (const c of cs) c.parent = el; el.children.unshift(...cs); },
      remove() { if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el); el.parent = null; },
      classList: {
        add: (...ns) => ns.forEach((n) => { if (!cls.has(n)) { cls.add(n); log.push(`${name()}+${n}`); } }),
        remove: (...ns) => ns.forEach((n) => { if (cls.delete(n)) log.push(`${name()}-${n}`); }),
        toggle: (n, on = !cls.has(n)) => { if (on) el.classList.add(n); else el.classList.remove(n); return on; },
        contains: (n) => cls.has(n),
      },
      addEventListener(type, fn, opts) { el.listeners.push({ type, fn, opts }); },
      removeEventListener(type, fn) { el.listeners = el.listeners.filter((l) => !(l.type === type && l.fn === fn)); },
      // 跟浏览器一样：closest('') 会丢错（实作要先挡空值）
      closest(sel) {
        if (sel === '') throw new SyntaxError("closest('') 不是合法的选择器");
        for (let n = el; n; n = n.parent) if (n.selectors.includes(sel)) return n;
        return null;
      },
    });
    Object.defineProperty(el.style, 'transform', { get: () => transform, set: (v) => { transform = v; log.push(`${name()}.transform=${v}`); } });
    Object.defineProperty(el, 'className', {
      get: () => [...cls].join(' '),
      set: (v) => { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((n) => cls.add(n)); },
    });
    return el;
  };
  return { document: { createElement: (tag) => mk(tag) }, mk, log };
}

const RECT = { left: 20, top: 100, right: 370, bottom: 346, width: 350, height: 246 };
const touchEv = (type, points, { target = null, cancelable = true } = {}) => ({
  type, target, cancelable, prevented: false,
  touches: points.map(([x, y]) => ({ clientX: x, clientY: y })),
  preventDefault() { this.prevented = true; },
});
const fire = (el, ev) => { for (const l of el.listeners.filter((x) => x.type === ev.type)) l.fn(ev); return ev; };

/**
 * 换上假 DOM 跑 fn：卡片（量位置会记一笔）、包装层、卡片里的字与眼睛（眼睛里有图示）；假 rAF（frame() 跑一帧）；
 * setTimeout 用 node:test 的假计时器；reduced：减少动态效果（可在中途用 setReduced 改）。结束还原全域。
 */
async function withSpot(t, fn, { reduced = false, options } = {}) {
  const keys = ['document', 'Node', 'Element', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  const raf = new Map();
  let rid = 0;
  let rm = reduced;
  globalThis.document = dom.document;
  globalThis.Node = FakeNode;
  globalThis.Element = FakeNode;
  globalThis.matchMedia = (q) => ({ matches: rm && q === '(prefers-reduced-motion: reduce)' });
  globalThis.requestAnimationFrame = (cb) => { raf.set(++rid, cb); return rid; };
  globalThis.cancelAnimationFrame = (id) => { raf.delete(id); };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const card = dom.mk('section', 'card');
    const wrap = dom.mk('div', 'wrap');
    wrap.append(card);
    const text = dom.mk('p', 'text');
    const eye = dom.mk('button', 'eye');
    eye.selectors = ['.home-eye'];
    const eyeIcon = dom.mk('svg', 'eyeIcon');
    eye.append(eyeIcon);
    card.append(text, eye);
    card.getBoundingClientRect = () => { dom.log.push('measure'); return { ...RECT }; };
    const detach = attachSpotlight(card, options === undefined ? { exclude: '.home-eye', wrap } : options);
    const clip = card.children[0];
    const spot = clip && clip.children[0];
    dom.log.length = 0;   // 只看挂上之后
    const frame = () => { const due = [...raf.values()]; raf.clear(); for (const cb of due) cb(); };
    const pressed = () => [card.classList.contains('is-pressed'), wrap.classList.contains('is-pressed')];
    const lit = () => [spot.classList.contains('on'), spot.classList.contains('jump')];
    await fn({ dom, card, wrap, text, eye, eyeIcon, clip, spot, detach, frame, pressed, lit, setReduced: (v) => { rm = v; } });
  } finally {
    t.mock.timers.reset();   // 同一条测试可以再呼叫一次 withSpot
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}

test('attachSpotlight 挂上：亮光层 <span class="spot-clip" aria-hidden="true"><span class="spot"> 是卡片第一个子元素；touchmove 明写 passive: false，其他三个 passive', async (t) => {
  await withSpot(t, ({ card, clip, spot, text }) => {
    assert.equal(card.children.length, 3);
    assert.equal(card.children[0], clip, '第一个子元素');
    assert.equal(card.children[1], text, '原本的内容照旧在后面');
    assert.equal(clip.tagName, 'SPAN');
    assert.equal(clip.className, 'spot-clip');
    assert.equal(clip.attrs['aria-hidden'], 'true');
    assert.equal(clip.children.length, 1);
    assert.equal(spot.tagName, 'SPAN');
    assert.equal(spot.className, 'spot');
    const opts = Object.fromEntries(card.listeners.map((l) => [l.type, l.opts]));
    assert.deepEqual(Object.keys(opts).sort(), ['touchcancel', 'touchend', 'touchmove', 'touchstart']);
    assert.deepEqual(opts.touchmove, { passive: false });
    for (const type of ['touchstart', 'touchend', 'touchcancel']) assert.deepEqual(opts[type], { passive: true }, type);
  });
});

test('按下：先量卡片位置（加 is-pressed 之前）→ jump 关掉位置补间 → 放到手指下（2D translate、四舍五入）→ on → 卡片与包装层 is-pressed；两帧后才拿掉 jump', async (t) => {
  await withSpot(t, ({ dom, card, text, spot, frame, lit, pressed }) => {
    const ev = fire(card, touchEv('touchstart', [[120.4, 150.6]], { target: text }));
    assert.deepEqual(dom.log, ['measure', 'spot+jump', 'spot.transform=translate(100px, 51px)', 'spot+on', 'card+is-pressed', 'wrap+is-pressed']);
    assert.equal(ev.prevented, false);
    frame();
    assert.deepEqual(lit(), [true, true], '第一帧还在 jump');
    frame();
    assert.deepEqual(lit(), [true, false], '第二帧才拿掉 jump，之后的移动才补间');
    assert.deepEqual(pressed(), [true, true]);
    fire(card, touchEv('touchend', [], { target: text }));
    assert.deepEqual(lit(), [false, false]);
    assert.deepEqual(pressed(), [false, false]);
    assert.equal(dom.log.filter((x) => x === 'measure').length, 1, '只量一次');
  });
});

test('快按快放（两帧还没到就放开）：on、jump、is-pressed 一起拿掉（照 260ms 淡出）；之后计时器、rAF 都不再动它', async (t) => {
  await withSpot(t, ({ dom, card, text, frame, lit, pressed }) => {
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    fire(card, touchEv('touchend', [], { target: text }));
    assert.deepEqual(lit(), [false, false], 'jump 也拿掉');
    assert.deepEqual(pressed(), [false, false]);
    const n = dom.log.length;
    frame(); frame();
    t.mock.timers.tick(500);
    const ev = fire(card, touchEv('touchmove', [[160, 230]], { target: text }));
    assert.equal(ev.prevented, false, '放开之后不挡捲动');
    assert.equal(dom.log.length, n, '放开之后什么都不改');
  });
});

test('按下 0.2 秒内移动：7px 不收起、9px 收起（当成捲动）；都不 preventDefault，之后满 0.2 秒也不跟随', async (t) => {
  await withSpot(t, ({ dom, card, text, spot, lit, pressed }) => {
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    const a = fire(card, touchEv('touchmove', [[100, 207]], { target: text }));
    assert.equal(a.prevented, false);
    assert.deepEqual(pressed(), [true, true], '7px 还不算捲动');
    const b = fire(card, touchEv('touchmove', [[100, 209]], { target: text }));
    assert.equal(b.prevented, false, '页面照常捲');
    assert.deepEqual(pressed(), [false, false]);
    assert.deepEqual(lit(), [false, false]);
    const where = spot.style.transform;
    t.mock.timers.tick(300);
    const c = fire(card, touchEv('touchmove', [[100, 260]], { target: text }));
    assert.equal(c.prevented, false);
    assert.equal(spot.style.transform, where, '不跟随');
    assert.deepEqual(pressed(), [false, false]);
    assert.equal(dom.log.filter((x) => x === 'measure').length, 1);
  });
});

test('按住满 0.2 秒再移动：preventDefault（这张卡上不捲页面）、亮光跟着手指（用按下时量的位置算，不重量）；199ms 时还不挡', async (t) => {
  await withSpot(t, ({ dom, card, text, spot, lit, pressed }) => {
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    t.mock.timers.tick(199);
    const early = fire(card, touchEv('touchmove', [[103, 200]], { target: text }));
    assert.equal(early.prevented, false, '199ms 还没满');
    t.mock.timers.tick(1);
    const m1 = fire(card, touchEv('touchmove', [[150.5, 160.2]], { target: text }));
    assert.equal(m1.prevented, true);
    assert.equal(spot.style.transform, 'translate(131px, 60px)');
    const m2 = fire(card, touchEv('touchmove', [[300, 300]], { target: text }));
    assert.equal(m2.prevented, true);
    assert.equal(spot.style.transform, 'translate(280px, 200px)');
    assert.deepEqual(lit()[0], true);
    assert.deepEqual(pressed(), [true, true]);
    assert.equal(dom.log.filter((x) => x === 'measure').length, 1, '跟随中不量卡片位置');
    fire(card, touchEv('touchend', [], { target: text }));
    assert.deepEqual(pressed(), [false, false]);
    assert.deepEqual(lit(), [false, false]);
  });
});

test('跟随中挡不住（cancelable false，页面已经在捲）：收起、不 preventDefault（不然浏览器会印警告）', async (t) => {
  await withSpot(t, ({ card, text, lit, pressed }) => {
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    t.mock.timers.tick(200);
    const ev = fire(card, touchEv('touchmove', [[120, 200]], { target: text, cancelable: false }));
    assert.equal(ev.prevented, false);
    assert.deepEqual(pressed(), [false, false]);
    assert.deepEqual(lit(), [false, false]);
    const next = fire(card, touchEv('touchmove', [[140, 200]], { target: text }));
    assert.equal(next.prevented, false, '收起之后这次手势不再挡');
  });
});

test('跟随中滑出卡片外超过 12px：亮光收起、卡片弹回，但这次手势仍不捲页面（swallow）；刚好 12px 还算在卡片上', async (t) => {
  await withSpot(t, ({ card, text, spot, lit, pressed }) => {
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    t.mock.timers.tick(200);
    const edge = fire(card, touchEv('touchmove', [[RECT.right + 12, 200]], { target: text }));
    assert.equal(edge.prevented, true);
    assert.deepEqual(pressed(), [true, true], '刚好 12px 不算离开');
    assert.equal(spot.style.transform, 'translate(362px, 100px)');
    const out = fire(card, touchEv('touchmove', [[RECT.right + 13, 200]], { target: text }));
    assert.equal(out.prevented, true, '这次手势照样不捲');
    assert.deepEqual(pressed(), [false, false]);
    assert.deepEqual(lit(), [false, false]);
    const back = fire(card, touchEv('touchmove', [[200, 200]], { target: text }));
    assert.equal(back.prevented, true);
    assert.equal(spot.style.transform, 'translate(362px, 100px)', '回到卡片上也不再跟随');
    assert.deepEqual(pressed(), [false, false]);
    // 上下左右都一样（各开一次新的手势）
    for (const [x, y] of [[RECT.left - 13, 200], [100, RECT.top - 13], [100, RECT.bottom + 13]]) {
      fire(card, touchEv('touchend', [], { target: text }));
      fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
      t.mock.timers.tick(200);
      const ev = fire(card, touchEv('touchmove', [[x, y]], { target: text }));
      assert.equal(ev.prevented, true);
      assert.deepEqual(pressed(), [false, false], `${x},${y}`);
    }
  });
});

test('按在排除的元素（眼睛，含里面的图示）上：不量位置、不加任何 class、不挡捲动', async (t) => {
  await withSpot(t, ({ dom, card, eyeIcon, eye }) => {
    for (const target of [eyeIcon, eye]) {
      fire(card, touchEv('touchstart', [[340, 120]], { target }));
      t.mock.timers.tick(300);
      const ev = fire(card, touchEv('touchmove', [[340, 160]], { target }));
      fire(card, touchEv('touchend', [], { target }));
      assert.equal(ev.prevented, false);
    }
    assert.deepEqual(dom.log, []);
  });
});

test('没给 exclude（统计摘要卡）：不呼叫 closest(\'\')，照常按下；给了 exclude 但目标不是 Element：照常按下、不丢错', async (t) => {
  await withSpot(t, ({ card, text, pressed }) => {
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    assert.deepEqual(pressed(), [true, false], '没传 wrap：只有卡片');
  }, { options: {} });
  await withSpot(t, ({ card, pressed }) => {
    fire(card, touchEv('touchstart', [[100, 200]], { target: { nodeType: 3 } }));
    assert.deepEqual(pressed(), [true, true]);
  });
});

test('多指：第二根手指按下 → 收起；跟随中两指移动 → 收起、不挡捲动（让给双指缩放）', async (t) => {
  await withSpot(t, ({ card, text, lit, pressed }) => {
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    fire(card, touchEv('touchstart', [[100, 200], [200, 220]], { target: text }));
    assert.deepEqual(pressed(), [false, false]);
    assert.deepEqual(lit(), [false, false]);
    fire(card, touchEv('touchend', [[100, 200]], { target: text }));
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    t.mock.timers.tick(200);
    const ev = fire(card, touchEv('touchmove', [[110, 200], [200, 220]], { target: text }));
    assert.equal(ev.prevented, false);
    assert.deepEqual(pressed(), [false, false]);
  });
});

test('touchcancel：收起', async (t) => {
  await withSpot(t, ({ card, text, lit, pressed }) => {
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    t.mock.timers.tick(200);
    fire(card, touchEv('touchcancel', [], { target: text }));
    assert.deepEqual(pressed(), [false, false]);
    assert.deepEqual(lit(), [false, false]);
  });
});

test('减少动态效果（每次按下当下问）：照挂，按下只加 is-pressed（不量位置、没有亮光）；按住再久也不跟随、不挡捲动；移动超过 8px、放开都收起', async (t) => {
  await withSpot(t, ({ dom, card, text, frame, pressed, setReduced }) => {
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    assert.deepEqual(dom.log, ['card+is-pressed', 'wrap+is-pressed']);
    frame(); frame();
    t.mock.timers.tick(1000);
    const a = fire(card, touchEv('touchmove', [[104, 203]], { target: text }));
    assert.equal(a.prevented, false, '页面照常捲');
    assert.deepEqual(pressed(), [true, true], '淡色按下留着');
    const b = fire(card, touchEv('touchmove', [[100, 220]], { target: text }));
    assert.equal(b.prevented, false);
    assert.deepEqual(pressed(), [false, false], '当成捲动');
    fire(card, touchEv('touchend', [], { target: text }));
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    fire(card, touchEv('touchend', [], { target: text }));
    assert.deepEqual(pressed(), [false, false]);
    assert.ok(!dom.log.includes('measure'));
    assert.ok(!dom.log.some((x) => x.startsWith('spot')), '没有亮光');
    // 系统设定中途关掉：下一次按下就有亮光
    setReduced(false);
    dom.log.length = 0;
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    assert.deepEqual(dom.log, ['measure', 'spot+jump', 'spot.transform=translate(80px, 100px)', 'spot+on', 'card+is-pressed', 'wrap+is-pressed']);
  }, { reduced: true });
});

test('解除函数：拿掉四个监听、亮光层，按着的也收起', async (t) => {
  await withSpot(t, ({ card, text, clip, detach, pressed }) => {
    assert.equal(typeof detach, 'function');
    fire(card, touchEv('touchstart', [[100, 200]], { target: text }));
    detach();
    assert.deepEqual(card.listeners, []);
    assert.ok(!card.children.includes(clip));
    assert.equal(clip.parent, null);
    assert.deepEqual(pressed(), [false, false]);
  });
});

// ---------------- 按着的元素被移出文件（审核 I1） ----------------
// 浏览器的 touch 事件一律送到按下那一下的元素（touchstart 的 e.target），再冒泡到它「当下」的祖先。
// 按着时卡片内容被重画（首页数字 rollTo、统计摘要 setMoney 都会整组换掉子元素），那个元素移出文件，之后的事件就到不了卡片。
// dispatch 照这个规矩送（fire 只呼叫单一节点的监听、不冒泡）。
const dispatch = (ev) => { for (let n = ev.target; n; n = n.parent) fire(n, ev); return ev; };
// 记 preventDefault 被呼叫几次（一般情况不能重复处理）
const counted = (type, points, o) => {
  const ev = touchEv(type, points, o);
  ev.preventCount = 0;
  ev.preventDefault = function preventDefault() { this.prevented = true; this.preventCount += 1; };
  return ev;
};
const listenOpts = (el) => Object.fromEntries(el.listeners.map((l) => [l.type, l.opts]));
const transforms = (log) => log.filter((x) => x.startsWith('spot.transform='));

/**
 * 卡片里放一组像首页结余数字的元素：数字区 digits > 滚轮 reel > 一个数字 digit（rollTo 换数字时整个滚轮被换掉，按着的数字跟着移出文件）。
 * 假 DOM 没有 contains：这里在卡片上补一个（跟浏览器一样，自己也算在里面）；fakeDom 不动。
 */
async function withReel(t, fn, opts) {
  await withSpot(t, (o) => {
    const { dom, card } = o;
    card.contains = (n) => { for (let x = n; x; x = x.parent) if (x === card) return true; return false; };
    const digits = dom.mk('span', 'digits');
    const reel = dom.mk('span', 'reel');
    const digit = dom.mk('span', 'digit');
    reel.append(digit);
    digits.append(reel);
    card.append(digits);
    return fn({ ...o, digits, reel, digit });
  }, opts);
}

test('跟随中按着的数字被换掉（移出文件）：对它放开也收起（卡片、包装层、亮光），之后计时器、rAF 不再动它；下一次按下照常', async (t) => {
  await withReel(t, ({ dom, card, reel, digit, digits, frame, lit, pressed }) => {
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    t.mock.timers.tick(200);
    frame(); frame();
    assert.deepEqual(pressed(), [true, true]);
    reel.remove();   // rollTo 的 replaceChildren
    assert.equal(card.contains(digit), false);
    dispatch(touchEv('touchend', [], { target: digit }));
    assert.deepEqual(pressed(), [false, false], '放开要收起：卡片与包装层的 is-pressed 都拿掉');
    assert.deepEqual(lit(), [false, false], '亮光收起');
    const n = dom.log.length;
    frame(); frame();
    t.mock.timers.tick(500);
    assert.equal(dom.log.length, n, '放开之后什么都不改');
    // 下一次按在还在卡片里的数字区：跟平常一样
    dom.log.length = 0;
    dispatch(touchEv('touchstart', [[100, 200]], { target: digits }));
    assert.deepEqual(dom.log, ['measure', 'spot+jump', 'spot.transform=translate(80px, 100px)', 'spot+on', 'card+is-pressed', 'wrap+is-pressed']);
    dispatch(touchEv('touchend', [], { target: digits }));
    assert.deepEqual(pressed(), [false, false]);
    assert.deepEqual(lit(), [false, false]);
  });
});

test('按下还没满 0.2 秒就被换掉、放开：收起，之后 0.2 秒计时器不跟随、移动不挡；减少动态效果的淡色按下也一样拿掉', async (t) => {
  await withReel(t, ({ dom, reel, digit, frame, lit, pressed, spot }) => {
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    t.mock.timers.tick(100);
    reel.remove();
    dispatch(touchEv('touchend', [], { target: digit }));
    assert.deepEqual(pressed(), [false, false], '放开要收起');
    assert.deepEqual(lit(), [false, false]);
    const n = dom.log.length;
    const where = spot.style.transform;
    t.mock.timers.tick(300);
    frame(); frame();
    const mv = dispatch(touchEv('touchmove', [[150, 260]], { target: digit }));
    assert.equal(mv.prevented, false, '不挡捲动');
    assert.equal(spot.style.transform, where, '不跟随');
    assert.equal(dom.log.length, n, '计时器、rAF 都不再动它');
  });
  await withReel(t, ({ dom, reel, digit, pressed }) => {
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    assert.deepEqual(dom.log, ['card+is-pressed', 'wrap+is-pressed']);
    t.mock.timers.tick(1000);
    reel.remove();
    dispatch(touchEv('touchend', [], { target: digit }));
    assert.deepEqual(pressed(), [false, false], '减少动态效果：淡色按下也要拿掉');
  }, { reduced: true });
});

test('touchcancel 送到被换掉的数字：一样收起', async (t) => {
  await withReel(t, ({ reel, digit, lit, pressed }) => {
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    t.mock.timers.tick(200);
    reel.remove();
    dispatch(touchEv('touchcancel', [], { target: digit }));
    assert.deepEqual(pressed(), [false, false], '取消要收起');
    assert.deepEqual(lit(), [false, false]);
  });
});

test('跟随中被换掉之后移动：照样 preventDefault（这张卡上不捲页面）、亮光照样跟着手指，每次只处理一次、不重量', async (t) => {
  await withReel(t, ({ dom, reel, digit, spot, pressed }) => {
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    t.mock.timers.tick(200);
    reel.remove();
    dom.log.length = 0;
    const m1 = dispatch(counted('touchmove', [[150.5, 160.2]], { target: digit }));
    assert.equal(m1.prevented, true, '被换掉之后照样挡捲动');
    assert.equal(m1.preventCount, 1);
    assert.equal(spot.style.transform, 'translate(131px, 60px)', '亮光跟着手指');
    assert.deepEqual(transforms(dom.log), ['spot.transform=translate(131px, 60px)'], '只写一次位置');
    assert.deepEqual(pressed(), [true, true], '还在跟随');
    assert.ok(!dom.log.includes('measure'), '不重量');
  });
});

test('滑出卡片外（swallow）、当成捲动（scroll）之后被换掉：swallow 照挡到放开；scroll 放开才结束；被换掉之后两指移动：收起、不挡', async (t) => {
  await withReel(t, ({ reel, digit, lit, pressed }) => {
    // swallow：在卡片里滑出去，之后才被换掉
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    t.mock.timers.tick(200);
    const out = dispatch(touchEv('touchmove', [[RECT.right + 13, 200]], { target: digit }));
    assert.equal(out.prevented, true);
    assert.deepEqual(pressed(), [false, false], '滑出去已经弹回');
    reel.remove();
    const m = dispatch(counted('touchmove', [[200, 200]], { target: digit }));
    assert.equal(m.prevented, true, 'swallow：被换掉之后照样不捲，直到放开');
    assert.equal(m.preventCount, 1);
    dispatch(touchEv('touchend', [], { target: digit }));
    const after = dispatch(touchEv('touchmove', [[200, 220]], { target: digit }));
    assert.equal(after.prevented, false, '放开之后不再挡');
    assert.deepEqual(digit.listeners, [], '放开就拿掉监听');
    assert.deepEqual(lit(), [false, false]);
  });
  await withReel(t, ({ reel, digit, pressed }) => {
    // scroll：0.2 秒内移动超过 8px 已经收起；被换掉之后还在等放开，放开才结束
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    dispatch(touchEv('touchmove', [[100, 209]], { target: digit }));
    assert.deepEqual(pressed(), [false, false]);
    reel.remove();
    assert.equal(digit.listeners.length, 3, 'scroll：还没放开，按着的数字上的监听留着');
    const m = dispatch(touchEv('touchmove', [[100, 260]], { target: digit }));
    assert.equal(m.prevented, false, '捲动照常');
    dispatch(touchEv('touchend', [], { target: digit }));
    assert.deepEqual(digit.listeners, [], '放开就结束、拿掉监听');
  });
  await withReel(t, ({ reel, digit, lit, pressed }) => {
    // 两指：跟随中被换掉，第二根手指落在卡片外（卡片收不到它的 touchstart），之后移动时 touches 是 2
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    t.mock.timers.tick(200);
    reel.remove();
    const ev = dispatch(counted('touchmove', [[110, 200], [200, 420]], { target: digit }));
    assert.equal(ev.prevented, false, '让给双指缩放');
    assert.deepEqual(pressed(), [false, false], '两指：收起');
    assert.deepEqual(lit(), [false, false]);
    assert.deepEqual(digit.listeners, [], '回到 idle 就拿掉监听');
  });
});

test('一般情况（按着的元素还在卡片里，事件冒泡到卡片）：每次移动只写一次位置、只 preventDefault 一次；放开只收一次', async (t) => {
  await withReel(t, ({ dom, digit, spot, pressed }) => {
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    t.mock.timers.tick(200);
    dom.log.length = 0;
    const m1 = dispatch(counted('touchmove', [[150.5, 160.2]], { target: digit }));
    const m2 = dispatch(counted('touchmove', [[300, 300]], { target: digit }));
    assert.deepEqual([m1.preventCount, m2.preventCount], [1, 1], '每次只挡一次');
    assert.deepEqual(transforms(dom.log), ['spot.transform=translate(131px, 60px)', 'spot.transform=translate(280px, 200px)'], '每次只写一次位置');
    assert.equal(spot.style.transform, 'translate(280px, 200px)');
    dispatch(touchEv('touchend', [], { target: digit }));
    assert.deepEqual(pressed(), [false, false]);
    assert.equal(dom.log.filter((x) => x === 'card-is-pressed').length, 1, '只收一次');
  });
});

test('按下时也在按着的元素上挂 touchmove（passive: false）、touchend／touchcancel（passive）；手势结束就拿掉，旧元素再收到事件不动作', async (t) => {
  await withReel(t, ({ dom, card, reel, digit, digits, pressed }) => {
    // 按在卡片本身：卡片自己收得到，不另外挂
    dispatch(touchEv('touchstart', [[100, 200]], { target: card }));
    assert.equal(card.listeners.length, 4, '卡片还是只有原本的四个监听');
    dispatch(touchEv('touchend', [], { target: card }));
    // 按在数字上
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    const o = listenOpts(digit);
    assert.deepEqual(Object.keys(o).sort(), ['touchcancel', 'touchend', 'touchmove'], '按着时挂这三个');
    assert.equal(digit.listeners.length, 3, '不重复挂');
    assert.deepEqual(o.touchmove, { passive: false }, 'touchmove 要能 preventDefault');
    assert.deepEqual(o.touchend, { passive: true });
    assert.deepEqual(o.touchcancel, { passive: true });
    assert.deepEqual(reel.listeners, [], '只挂在按着的那个元素上');
    // 一般放开（还在卡片里）：手势结束就拿掉
    dispatch(touchEv('touchend', [], { target: digit }));
    assert.deepEqual(digit.listeners, [], '一般放开也拿掉');
    // 被换掉之后放开：一样拿掉；旧元素再收到事件不动作，也不影响下一次按下
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    t.mock.timers.tick(200);
    reel.remove();
    dispatch(touchEv('touchend', [], { target: digit }));
    assert.deepEqual(digit.listeners, [], '被换掉之后放开也拿掉');
    dispatch(touchEv('touchstart', [[100, 200]], { target: digits }));
    t.mock.timers.tick(200);
    dom.log.length = 0;
    const late = dispatch(counted('touchmove', [[150, 160]], { target: digit }));
    dispatch(touchEv('touchend', [], { target: digit }));
    dispatch(touchEv('touchcancel', [], { target: digit }));
    assert.equal(late.prevented, false, '旧元素的移动不挡');
    assert.deepEqual(dom.log, [], '旧元素的事件不动作');
    assert.deepEqual(pressed(), [true, true], '下一次按下不受影响');
    dispatch(touchEv('touchend', [], { target: digits }));
    assert.deepEqual(pressed(), [false, false]);
  });
});

test('没收到上一次的放开就又按下（保险）：旧元素的监听拿掉，只挂在新按的元素上', async (t) => {
  await withReel(t, ({ digit, digits }) => {
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    dispatch(touchEv('touchstart', [[120, 210]], { target: digits }));
    assert.deepEqual(digit.listeners, [], '旧元素拿掉');
    assert.equal(digits.listeners.length, 3, '新元素挂上');
  });
});

test('解除函数也拿掉按着的元素上的监听', async (t) => {
  await withReel(t, ({ card, digit, detach, pressed }) => {
    dispatch(touchEv('touchstart', [[100, 200]], { target: digit }));
    assert.equal(digit.listeners.length, 3, '按着时有挂');
    detach();
    assert.deepEqual(digit.listeners, [], '解除后拿掉');
    assert.deepEqual(card.listeners, []);
    assert.deepEqual(pressed(), [false, false]);
  });
});

// ---------------- spotlight.js 原始码 ----------------
const spotSrc = read('js/ui/spotlight.js');
const spotCode = strip(spotSrc);
// 从 marker 取配对大括号的内容；marker 要刚好出现一次（写完整、含括号）
function bodyOf(src, marker) {
  const i = src.indexOf(marker);
  assert.ok(i >= 0, `找不到 ${marker}`);
  assert.equal(src.indexOf(marker, i + 1), -1, `${marker} 不只一处`);
  const b = blockAfter(src, marker, i);
  assert.ok(b.length > 0, `${marker} 的内容是空的`);
  return b;
}

test('spotlight.js：不提示浏览器预先建图层（连注释也不写那个词）、不用 translate3d；亮光只写 2D translate（四舍五入）', () => {
  assert.doesNotMatch(spotSrc, /will-?change/i);
  assert.doesNotMatch(spotSrc, /translate3d/i);
  assert.match(spotCode, /spot\.style\.transform = `translate\(\$\{Math\.round\(x - rect\.left\)\}px, \$\{Math\.round\(y - rect\.top\)\}px\)`;/);
  assert.equal((spotCode.match(/\.style\.transform =/g) || []).length, 1, '只有这一处写亮光位置');
  // 数值照样品 v3（设计 §6.2）
  assert.match(spotCode, /\nconst HOLD = 200;/);
  assert.match(spotCode, /\nconst SLOP = 8;/);
  assert.match(spotCode, /\nconst EDGE = 12;/);
});

test('touchmove：监听明写 { passive: false }；处理函数里不量卡片位置（只在按下时量）；先看 cancelable 才 preventDefault', () => {
  assert.match(spotCode, /card\.addEventListener\('touchmove', onMove, \{ passive: false \}\);/);
  for (const [type, fn] of [['touchstart', 'onStart'], ['touchend', 'onEnd'], ['touchcancel', 'onCancel']]) {
    assert.match(spotCode, new RegExp(`card\\.addEventListener\\('${type}', ${fn}, \\{ passive: true \\}\\);`), type);
  }
  const mv = bodyOf(spotCode, 'function onMove(e) {');
  assert.doesNotMatch(mv, /getBoundingClientRect/, 'touchmove 里不能量卡片位置');
  const iCancelable = mv.indexOf('!e.cancelable');
  const iPrevent = mv.indexOf('e.preventDefault()');
  assert.ok(iCancelable >= 0 && iPrevent > iCancelable, '先看 cancelable 再 preventDefault');
  assert.equal((spotCode.match(/preventDefault\(\)/g) || []).length, 1, '只有 touchmove 挡');
  assert.equal((spotCode.match(/getBoundingClientRect\(\)/g) || []).length, 1, '只量一处');
});

test('按下那一下（press）：量位置 → jump（关位置补间）→ 放到手指下 → on → is-pressed → 双 rAF 拿掉 jump；tick 的时间至少算满 HOLD', () => {
  const p = bodyOf(spotCode, 'function press(x, y) {');
  const order = ['rect = card.getBoundingClientRect();', "spot.classList.add('jump');", 'place(x, y);', "spot.classList.add('on');",
    'setPressed(true);', "requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => spot.classList.remove('jump')); });"]
    .map((s) => [s, p.indexOf(s)]);
  for (const [s, i] of order) assert.ok(i >= 0, `少了 ${s}`);
  const idx = order.map(([, i]) => i);
  assert.deepEqual([...idx].sort((a, b) => a - b), idx, '顺序');
  assert.match(p, /Math\.max\(performance\.now\(\), t0 \+ HOLD\)/);
  // 每次按下当下问减少动态效果（系统设定中途改也跟得上）
  assert.match(bodyOf(spotCode, 'function onStart(e) {'), /reduced: reducedMotion\(\)/);
  assert.match(spotSrc, /^import \{ reducedMotion \} from '\.\/motion\.js';$/m);
});

// ---------------- 接线 ----------------
const homeJs = read('js/ui/home.js');
const statsJs = read('js/ui/stats-view.js');

test('首页接线：spotlight 另起一行汇入；建好包装层之后挂一次（排除眼睛、后叠跟着动），不在 render 里', () => {
  assert.match(homeJs, /^import \{ attachSpotlight \} from '\.\/spotlight\.js';$/m);
  const code = strip(homeJs);
  assert.equal((code.match(/attachSpotlight\(/g) || []).length, 1, '只挂一次');
  const iWrap = code.indexOf("const cardWrap = h('div', { class: 'home-card-wrap' }, summary);");
  const iCall = code.indexOf("attachSpotlight(summary, { exclude: '.home-eye', wrap: cardWrap });");
  assert.ok(iWrap >= 0, '包装层那行');
  assert.ok(iCall > iWrap, '包装层建好之后才挂');
  const a = code.indexOf("function render(reason = 'data') {");
  const b = code.indexOf('function setOffset(', a);
  assert.ok(a >= 0 && b > a, 'render 的范围');
  assert.ok(iCall < a || iCall >= b, '不在 render 里');
});

test('统计接线：spotlight 另起一行汇入（motion、stagger 那两行不动）；摘要卡建好之后挂一次、不排除、没有包装层，不在 render 里', () => {
  assert.match(statsJs, /^import \{ attachSpotlight \} from '\.\/spotlight\.js';$/m);
  assert.match(statsJs, /^import \{ fade \} from '\.\/motion\.js';$/m);
  assert.match(statsJs, /^import \{ visibleTargets, playStagger \} from '\.\/stagger\.js';$/m);
  const code = strip(statsJs);
  assert.equal((code.match(/attachSpotlight\(/g) || []).length, 1, '只挂一次');
  const iSum = code.indexOf("const summary = h('section', { class: 'stats-summary' },");
  const iCall = code.indexOf('attachSpotlight(summary);');
  assert.ok(iSum >= 0, '摘要卡那行');
  assert.ok(iCall > iSum, '摘要卡建好之后才挂');
  const a = code.indexOf('  function render() {');
  const b = code.indexOf('\n  }\n', a);
  assert.ok(a >= 0 && b > a, 'render 的范围');
  assert.ok(iCall < a || iCall > b, '不在 render 里');
});

test('app.js：iOS 要有 touchstart 监听按钮的 :active 才出现 → 一个空的 passive 监听，在 boot 里挂一次', () => {
  const app = read('js/app.js');
  const line = "document.addEventListener('touchstart', () => {}, { passive: true });";
  const i = app.indexOf(line);
  assert.ok(i >= 0, '找不到空的 touchstart 监听');
  assert.equal(app.indexOf(line, i + 1), -1, '只挂一次');
  assert.equal((app.match(/addEventListener\('touchstart'/g) || []).length, 1);
  const a = app.indexOf('async function boot() {');
  const b = app.indexOf('\n}\n', a);
  assert.ok(a >= 0 && b > a, 'boot 的范围');
  assert.ok(i > a && i < b, '在 boot 里');
});

test('sw.js 离线清单有 spotlight.js', () => {
  assert.match(read('sw.js'), /\n {2}'\.\/js\/ui\/spotlight\.js',\n/);
});

// ---------------- CSS（数值照样品 v3 :88-132、:344-350） ----------------
// 选择器单独一条、写在行首，而且只有一条（同 tests/stats-glass.test.js）
function rule(sel) {
  const marker = `\n${sel} {`;
  assert.equal(css.split(marker).length - 1, 1, `${sel} 应该刚好有一条规则`);
  return blockAfter(css, marker);
}
const parts = (sel) => sel.split(',').map((s) => s.trim());
// 所有最内层规则（含 @media 里的）
const allRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
// 「减少动态效果」区块里的最内层规则；at＝规则在 css 里的位置（比「写在基础规则之后」：同优先度靠文件顺序才盖得过）
function reducedRules() {
  const marker = '@media (prefers-reduced-motion: reduce) {';
  const out = [];
  for (let i = css.indexOf(marker); i >= 0; i = css.indexOf(marker, i + 1)) {
    const open = css.indexOf('{', i) + 1;
    for (const m of blockAfter(css, marker, i).matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push({ sel: m[1].trim(), body: m[2], at: open + m.index });
  }
  assert.ok(out.length > 0, '找不到减少动态效果区块');
  return out;
}
// 减少动态效果里刚好一条「选择器清单含 sel、内容符合 re」的规则，而且写在 baseMarker（基础规则）之后
function reducedAfter(sel, re, baseMarker) {
  const hit = reducedRules().filter((r) => parts(r.sel).includes(sel) && re.test(r.body));
  assert.equal(hit.length, 1, `减少动态效果要刚好一条 ${sel} ${re}`);
  const base = css.indexOf(baseMarker);
  assert.ok(base >= 0, `找不到基础规则 ${baseMarker}`);
  assert.ok(hit[0].at > base, `${sel} 的减少动态效果要写在基础规则之后`);
  return hit[0];
}
// transition 清单里动到的属性
const transitioned = (body) => [...body.matchAll(/transition\s*:\s*([^;]+);/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/).map((x) => x.trim().split(/\s+/)[0]));

test('柠檬卡按下（首页结余卡、统计摘要卡）：scale(0.985) translateY(1px)、160ms ease-out；放开 520ms --spring 写在同一行的 .home-card, .stats-summary；按住不跳系统选单', () => {
  const base = rule('.home-card, .stats-summary');
  assert.match(base, /transition:\s*transform 520ms var\(--spring\);/);
  assert.match(base, /-webkit-touch-callout:\s*none;/);
  const p = rule('.home-card.is-pressed, .stats-summary.is-pressed');
  assert.match(p, /transform:\s*scale\(0\.985\) translateY\(1px\);/);
  assert.match(p, /transition:\s*transform 160ms ease-out;/);
  // 两张卡的 transition 只有这两条（没有另一条盖掉）
  const own = allRules.filter((r) => parts(r.sel).some((s) => /^\.(home-card|stats-summary)(\.is-pressed)?$/.test(s)) && /transition/.test(r.body));
  assert.deepEqual(own.map((r) => r.sel).sort(), ['.home-card, .stats-summary', '.home-card.is-pressed, .stats-summary.is-pressed']);
});

test('欢迎页示意卡不按压：.wl-card 不在任何按压、亮光、过渡规则里', () => {
  for (const r of allRules) {
    for (const s of parts(r.sel)) {
      if (!/\.wl-card(?![\w-])/.test(s)) continue;
      assert.doesNotMatch(s, /is-pressed|spot/, s);
      assert.doesNotMatch(r.body, /transition|touch-callout/, `${r.sel}`);
    }
  }
});

test('后叠两张：放开 520ms --spring（加在基础 ::before, ::after 规则里）；按下往上 3／5px、160ms ease-out（写在基础规则之后）', () => {
  assert.match(blockAfter(css, '\n.home-card-wrap::before,\n.home-card-wrap::after {'), /transition:\s*transform 520ms var\(--spring\);/);
  const b = rule('.home-card-wrap.is-pressed::before');
  assert.match(b, /transform:\s*translateY\(-3px\);/);
  assert.match(b, /transition:\s*transform 160ms ease-out;/);
  const a = rule('.home-card-wrap.is-pressed::after');
  assert.match(a, /transform:\s*translateY\(-5px\);/);
  assert.match(a, /transition:\s*transform 160ms ease-out;/);
  const lastBase = css.lastIndexOf('\n.home-card-wrap::after {');
  assert.ok(lastBase >= 0);
  assert.ok(css.indexOf('\n.home-card-wrap.is-pressed::before {') > lastBase, '写在基础规则之后');
  assert.ok(css.indexOf('\n.home-card-wrap.is-pressed::after {') > lastBase, '写在基础规则之后');
});

test('亮光层（裁定 1、2；样品 v3 :116-123）：裁切在 .spot-clip（选择器带父层）；.spot 280px 圆、白→淡柠檬、平常透明；跟随 140ms、淡入 120ms、淡出 260ms；jump 只留淡入', () => {
  const clip = rule('.home-card > .spot-clip, .stats-summary > .spot-clip');
  for (const re of [/position:\s*absolute;/, /inset:\s*0;/, /z-index:\s*0;/, /overflow:\s*hidden;/, /border-radius:\s*inherit;/, /pointer-events:\s*none;/]) {
    assert.match(clip, re);
  }
  const s = rule('.spot');
  for (const re of [/position:\s*absolute;/, /left:\s*0;/, /top:\s*0;/, /width:\s*280px;/, /height:\s*280px;/, /margin:\s*-140px 0 0 -140px;/,
    /border-radius:\s*50%;/, /(^|[^-\w])opacity:\s*0;/, /pointer-events:\s*none;/,
    /background:\s*radial-gradient\(closest-side, rgba\(255, 255, 255, 0\.95\), rgba\(250, 255, 200, 0\.5\) 45%, rgba\(255, 255, 255, 0\)\);/,
    /transition:\s*transform 140ms ease-out, opacity 260ms ease;/]) {
    assert.match(s, re);
  }
  assert.doesNotMatch(s, /--spot-ms|transition-duration/, '不搬样品的控制变数');
  const on = rule('.spot.on');
  assert.match(on, /(^|[^-\w])opacity:\s*1;/);
  assert.match(on, /transition:\s*transform 140ms ease-out, opacity 120ms ease;/);
  assert.match(rule('.spot.jump'), /^\s*transition:\s*opacity 120ms ease;\s*$/);
  assert.ok(css.indexOf('\n.spot.jump {') > css.indexOf('\n.spot.on {'), '.jump 写在 .on 之后（同优先度：两个都在时位置不补间）');
});

test('统计摘要三格 position: relative（加进现有那条规则；字才会在亮光上面）', () => {
  assert.match(rule('.stats-sum-item'), /position:\s*relative;/);
});

test('淡色按下遮罩（样品 v3 :115）：.home-card::after, .stats-summary::after 盖满卡片、同圆角、平常透明、不挡点按；颜色 --card-ink；不含欢迎页卡', () => {
  const m = rule('.home-card::after, .stats-summary::after');
  for (const re of [/content:\s*"";/, /position:\s*absolute;/, /inset:\s*0;/, /z-index:\s*-1;/, /border-radius:\s*inherit;/,
    /background:\s*var\(--card-ink\);/, /(^|[^-\w])opacity:\s*0;/, /pointer-events:\s*none;/, /transition:\s*opacity 240ms ease;/]) {
    assert.match(m, re);
  }
});

test('新加的按压、亮光规则只动 transform、opacity', () => {
  for (const sel of ['.home-card, .stats-summary', '.home-card.is-pressed, .stats-summary.is-pressed', '.home-card-wrap.is-pressed::before',
    '.home-card-wrap.is-pressed::after', '.spot', '.spot.on', '.spot.jump', '.home-card::after, .stats-summary::after']) {
    for (const p of transitioned(rule(sel))) assert.ok(['transform', 'opacity'].includes(p), `${sel}：transition 动了 ${p}`);
  }
  assert.deepEqual(transitioned(blockAfter(css, '\n.home-card-wrap::before,\n.home-card-wrap::after {')), ['transform']);
});

test('减少动态效果（裁定 5；样品 v3 :344-350）：两张卡与后叠不下沉、没有亮光、只留淡色按下（.06、100ms）；都写在基础规则之后', () => {
  const NONE = /(^|[^-\w])transform:\s*none;/;
  reducedAfter('.home-card.is-pressed', NONE, '\n.home-card.is-pressed, .stats-summary.is-pressed {');
  reducedAfter('.stats-summary.is-pressed', NONE, '\n.home-card.is-pressed, .stats-summary.is-pressed {');
  reducedAfter('.home-card-wrap.is-pressed::before', NONE, '\n.home-card-wrap.is-pressed::before {');
  reducedAfter('.home-card-wrap.is-pressed::after', NONE, '\n.home-card-wrap.is-pressed::after {');
  reducedAfter('.spot', /display:\s*none;/, '\n.spot {');
  const tint = reducedAfter('.home-card.is-pressed::after', /(^|[^-\w])opacity:\s*0\.06;/, '\n.home-card::after, .stats-summary::after {');
  assert.ok(parts(tint.sel).includes('.stats-summary.is-pressed::after'));
  assert.match(tint.body, /transition-duration:\s*100ms;/);
  assert.ok(!parts(tint.sel).some((s) => s.includes('.wl-card')), '不含欢迎页卡');
});

// ---------------- 按钮按下与回弹（裁定 13：扫描 B9 的甲，放开照样品 160ms --ease-out、不弹过头） ----------------
test('月份 ‹ ›：按下缩 .9、放开 160ms --ease-out（合并进现有那条 .month-switch-btn）；到头那颗（aria-disabled）不缩；到头那行颜色规则逐字照旧', () => {
  assert.match(rule('.month-switch-btn'), /transition:\s*transform 160ms var\(--ease-out\);/);
  assert.match(rule('.month-switch-btn:not([aria-disabled="true"]):active'), /^\s*transform:\s*scale\(0\.9\);\s*$/);
  // 没有别的规则让 ‹ › 按下缩放（例如漏了 :not 的 .month-switch-btn:active）
  const scalers = allRules.filter((r) => parts(r.sel).some((s) => /\.month-switch-btn/.test(s) && /:active/.test(s)) && /scale\(/.test(r.body));
  assert.deepEqual(scalers.map((r) => r.sel), ['.month-switch-btn:not([aria-disabled="true"]):active']);
  assert.match(css, /\n\.month-switch-btn\[aria-disabled="true"\] \{ color: var\(--ink-3\); \}/);
});

test('眼睛：按下缩 .9（设计 §6.1 图示按钮；原本是 .pressable 的 .97）、放开 160ms --ease-out；变淡照 .pressable', () => {
  assert.match(rule('.home-card > .home-eye'), /transition:\s*transform 160ms var\(--ease-out\), opacity 0\.12s ease;/);
  assert.match(rule('.home-card > .home-eye:active'), /^\s*transform:\s*scale\(0\.9\);\s*$/);
  assert.match(homeJs, /class: 'home-eye pressable'/);
});

test('「记一笔」：按下照 .pressable 的 .97、放开 160ms --ease-out（只写 transform／transition）；其他 .pressable 不动；「按下回弹在 Task 19」那句旧注释改掉', () => {
  assert.match(rule('.home-add'), /transition:\s*transform 160ms var\(--ease-out\), opacity 0\.12s ease;/);
  assert.match(homeJs, /class: 'home-add pressable'/);
  assert.match(css, /\n\.pressable \{ transition: transform 0\.12s ease, opacity 0\.12s ease; \}/);
  assert.match(css, /\n\.pressable:active \{ transform: scale\(0\.97\); opacity: 0\.7; \}/);
  assert.ok(!allRules.some((r) => parts(r.sel).some((s) => /^\.home-add:active$/.test(s)) && /scale\(/.test(r.body)), '「记一笔」不另外改按下的大小');
  assert.ok(!read('css/app.css').includes('按下回弹在 Task 19'), '旧注释改掉');
});

test('减少动态效果：‹ ›、眼睛、「记一笔」按下不缩（transform: none）；眼睛、「记一笔」不过渡（同 .pressable）；都写在基础规则之后', () => {
  const NONE = /(^|[^-\w])transform:\s*none;/;
  reducedAfter('.month-switch-btn:not([aria-disabled="true"]):active', NONE, '\n.month-switch-btn:not([aria-disabled="true"]):active {');
  reducedAfter('.home-card > .home-eye:active', NONE, '\n.home-card > .home-eye:active {');
  reducedAfter('.home-add:active', NONE, '\n.pressable:active {');
  reducedAfter('.home-card > .home-eye', /transition:\s*none;/, '\n.home-card > .home-eye {');
  reducedAfter('.home-add', /transition:\s*none;/, '\n.home-add {');
});
