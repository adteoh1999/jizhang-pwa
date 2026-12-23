// 首页结余卡圆环（改版 C §5.4、§6.3）：纯函数 ringView、ringAnimMode、ringAngles、ringFrames；元件 mountRing（Task 6）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ringView, ringAnimMode, ringAngles, ringFrames, meterText } from '../js/ui/ring.js';
import { meterText as homeMeterText, cardView } from '../js/ui/home.js';
import { DUR } from '../js/ui/motion.js';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';

test('ringView 一般：formatPercent、已花、读屏跟画面同字串', () => {
  assert.deepEqual(ringView(300000, 100000, false), { mode: 'ratio', fill: 1 / 3, big: '33%', small: '已花', label: '已花掉收入的 33%' });
  assert.equal(ringView(100000, 99999, false).big, '99%');   // 沿用 formatPercent，不显示 100%
  assert.equal(ringView(100000, 100000, false).big, '100%');
  assert.equal(ringView(100000, 0, false).big, '0%');
});

test('ringView 一般：读屏跟画面同一个字串（99.999% 念 99%、<1% 念「不到 1%」，用户 2026-12-02 同意）', () => {
  assert.equal(ringView(100000, 99999, false).label, '已花掉收入的 99%');
  const tiny = ringView(10000000, 1, false);
  assert.equal(tiny.big, '<1%');
  assert.equal(tiny.label, '已花掉收入的不到 1%');
  assert.equal(ringView(100000, 100000, false).label, '已花掉收入的 100%');
  assert.equal(ringView(100000, 0, false).label, '已花掉收入的 0%');
});

test('ringView 一般：fill 是实际比例（不四舍五入），满 100% 时是 1', () => {
  assert.equal(ringView(100000, 99999, false).fill, 0.99999);
  assert.equal(ringView(100000, 100000, false).fill, 1);
  assert.equal(ringView(100000, 0, false).fill, 0);
  assert.equal(ringView(100000, 100000, false).mode, 'ratio', '刚好花完不算超支');
});

test('ringView 超支：实际百分比、最少 101%、超过 999% 写 999%+', () => {
  assert.deepEqual(ringView(100000, 107000, false), { mode: 'over', fill: 1, big: '107%', small: '超支', label: '支出已超过收入' });
  assert.equal(ringView(100000, 100001, false).big, '101%');
  assert.equal(ringView(100, 500000, false).big, '999%+');
});

test('ringView 超支：999% 的边界（整数先乘再除再四舍五入）', () => {
  assert.equal(ringView(100000, 999000, false).big, '999%');
  assert.equal(ringView(100000, 999499, false).big, '999%');   // 999.499 → 999
  assert.equal(ringView(100000, 999500, false).big, '999%+');  // 999.5 → 1000
});

test('ringView 收入 0（含整个月没记账）：空圈、—、还没收入', () => {
  for (const exp of [0, 180897]) assert.deepEqual(ringView(0, exp, false, '11 月'), { mode: 'zero', fill: 0, big: '—', small: '还没收入', label: '11 月还没有收入' });
  assert.equal(ringView(0, 0, false).label, '本月还没有收入', 'word 默认「本月」');
});

test('ringView 隐藏：一般／超支／收入 0 完全一样、不带任何数字', () => {
  const a = ringView(300000, 100000, true), b = ringView(100000, 107000, true), c = ringView(0, 5000, true);
  assert.deepEqual(a, b); assert.deepEqual(a, c);
  assert.deepEqual(a, { mode: 'hidden', fill: 0, big: '••%', small: '已花', label: '花费比例已隐藏' });
  assert.deepEqual(ringView(0, 5000, true, '11 月'), a, '别的月份也一样');
});

test('ringAnimMode', () => {
  const r = (fill, mode = 'ratio') => ({ mode, fill });
  const base = { first: false, moved: false, hidden: false };
  assert.equal(ringAnimMode({ ...base, first: true, reason: 'data', prev: null, next: r(.3) }), 'from0');
  assert.equal(ringAnimMode({ ...base, reason: 'enter', prev: r(.3), next: r(.3) }), 'from0');
  // 换月份：月份变了（moved）才从 0 转（Task 18 C2：只看 moved，不看 reason month）
  assert.equal(ringAnimMode({ ...base, moved: true, reason: 'month', prev: r(.3), next: r(.5) }), 'from0');
  // 存好后跳月、被上限拉回、撤销后跳月：reason 是 'data' 但月份变了 → 从 0（审核 P2）
  assert.equal(ringAnimMode({ ...base, moved: true, reason: 'data', prev: r(.3), next: r(.5) }), 'from0');
  assert.equal(ringAnimMode({ ...base, reason: 'data', prev: r(.3), next: r(.5) }), 'fromOld');
  assert.equal(ringAnimMode({ ...base, reason: 'data', prev: r(.3), next: r(.3) }), 'none');
  assert.equal(ringAnimMode({ ...base, reason: 'data', prev: r(.3), next: r(1, 'over') }), 'fromOld');
  assert.equal(ringAnimMode({ ...base, hidden: true, reason: 'data', prev: r(.3), next: r(0, 'hidden') }), 'none');
  assert.equal(ringAnimMode({ ...base, reason: 'wake', prev: r(.3), next: r(.5) }), 'none');
  assert.equal(ringAnimMode({ ...base, reason: 'more', prev: r(.3), next: r(.3) }), 'none');
});

test('ringAnimMode 规则顺序：隐藏最优先，连第一次画、换月份、进页面都不动', () => {
  const r = (fill, mode = 'ratio') => ({ mode, fill });
  const hid = { first: false, moved: false, hidden: true, prev: r(0, 'hidden'), next: r(0, 'hidden') };
  assert.equal(ringAnimMode({ ...hid, first: true, reason: 'data', prev: null }), 'none');
  assert.equal(ringAnimMode({ ...hid, moved: true, reason: 'data' }), 'none');
  assert.equal(ringAnimMode({ ...hid, reason: 'enter' }), 'none');
  assert.equal(ringAnimMode({ ...hid, reason: 'month' }), 'none');
});

test('ringAnimMode 规则顺序：月份变了就从 0 转，比例没变、背景回来、载入更多也一样', () => {
  const r = (fill, mode = 'ratio') => ({ mode, fill });
  const base = { first: false, moved: false, hidden: false };
  assert.equal(ringAnimMode({ ...base, moved: true, reason: 'data', prev: r(.3), next: r(.3) }), 'from0');
  assert.equal(ringAnimMode({ ...base, moved: true, reason: 'month', prev: r(.3), next: r(.3) }), 'from0');
  assert.equal(ringAnimMode({ ...base, moved: true, reason: 'wake', prev: r(.3), next: r(.5) }), 'from0');
  assert.equal(ringAnimMode({ ...base, first: true, reason: 'more', prev: null, next: r(.5) }), 'from0');
});

// Task 18 C2（账本 :176）：按 ‹ › 后 100ms 空档内进了资料，首页先用 data 画好新月份（moved → 从 0 转），
// 换完又用 month 画一次（月份没变）：不能再从 0 转第二次 → 照资料变动的规则
test("ringAnimMode：reason 'month' 但月份没变（换月空档先进了资料、换完又画一次）→ 比例没变不动、变了从旧值转", () => {
  const r = (fill, mode = 'ratio') => ({ mode, fill });
  const base = { first: false, moved: false, hidden: false };
  assert.equal(ringAnimMode({ ...base, reason: 'month', prev: r(.3), next: r(.3) }), 'none');
  assert.equal(ringAnimMode({ ...base, reason: 'month', prev: r(.3), next: r(.5) }), 'fromOld');
});

test('ringAnimMode 资料变动：mode 与 fill 都没变才不动', () => {
  const r = (fill, mode = 'ratio') => ({ mode, fill });
  const base = { first: false, moved: false, hidden: false, reason: 'data' };
  assert.equal(ringAnimMode({ ...base, prev: r(1), next: r(1, 'over') }), 'fromOld', '刚好花完 → 超支：fill 都是 1，但 mode 变了');
  assert.equal(ringAnimMode({ ...base, prev: r(0, 'zero'), next: r(0) }), 'fromOld', '收入 0 → 有收入但 0%');
  assert.equal(ringAnimMode({ ...base, prev: r(1, 'over'), next: r(1, 'over') }), 'none');
  assert.equal(ringAnimMode({ ...base, prev: r(0, 'zero'), next: r(0, 'zero') }), 'none');
});

test('ringAngles：一半以内只转右窗；超过一半右窗 180、左窗转剩下的', () => {
  assert.deepEqual(ringAngles(0), { right: 0, left: 0 });
  assert.deepEqual(ringAngles(0.25), { right: 90, left: 0 });
  assert.deepEqual(ringAngles(0.75), { right: 180, left: 90 });
  assert.deepEqual(ringAngles(1), { right: 180, left: 180 });
  assert.deepEqual(ringAngles(0.5), { right: 180, left: 0 });
});

test('ringFrames：41 格、头尾精确、单调、easeOutQuart 前段快', () => {
  for (const [from, to] of [[0, 1], [0.2, 0.9], [0.7, 0.1], [0.3, 0.3]]) {
    const f = ringFrames(from, to);
    assert.equal(f.length, 41, `${from}→${to} 长度`);
    assert.equal(f[0], from, `${from}→${to} 头`);
    assert.equal(f[40], to, `${from}→${to} 尾`);   // 0.2→0.9、0.7→0.1 用 from+(to−from) 算会差一点点
    const dir = Math.sign(to - from);
    for (let i = 1; i < f.length; i++) assert.ok((f[i] - f[i - 1]) * dir >= 0, `${from}→${to} 第 ${i} 格不单调`);
    if (dir > 0) assert.ok(f[10] > from + (to - from) * 0.6, `${from}→${to} 前四分之一时间要走超过六成`);
    if (dir < 0) assert.ok(f[10] < from + (to - from) * 0.6, `${from}→${to} 前四分之一时间要走超过六成`);
  }
  assert.equal(ringFrames(0, 1)[20], 0.9375, 'easeOutQuart(0.5) = 1 − 0.5⁴');
});

test('ringFrames：可以指定格数 n（长度 n+1）', () => {
  const f = ringFrames(0, 1, 4);
  assert.equal(f.length, 5);
  assert.equal(f[0], 0);
  assert.equal(f[4], 1);
  assert.equal(f[2], 0.9375);
});

test('meterText 搬进 ring.js，home.js 照样转出同一个函数', () => {
  assert.equal(homeMeterText, meterText);
  assert.equal(meterText({ state: 'ratio', pct: 68 }), '已花掉收入的 68%');
});

// ---------------- mountRing（Task 6）----------------
// 测试没有 DOM：用最小的假 DOM（只够 h() 与 mountRing 用，照 tests/tg-gone.test.js 的做法），
// 把每次 el.animate 的 keyframes、选项记下来检查；cancel 过的不算。
class FakeNode {}
function fakeDom() {
  const anims = [];   // 依呼叫顺序
  const props = [];   // style.setProperty 的纪录 [元素, 名, 值]
  const mk = (tag) => {
    const el = new FakeNode();
    const cls = new Set();
    const own = [];
    let text = '';
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [],
      style: { transform: '', setProperty(k, v) { props.push([el, k, v]); this[k] = v; } },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      removeAttribute(k) { delete this.attrs[k]; },
      append(...cs) { this.children.push(...cs); },
      classList: {
        toggle: (n, on = !cls.has(n)) => { if (on) cls.add(n); else cls.delete(n); return on; },
        add: (...ns) => ns.forEach((n) => cls.add(n)),
        remove: (...ns) => ns.forEach((n) => cls.delete(n)),
        contains: (n) => cls.has(n),
      },
      animate(keyframes, options) {
        const a = { el, keyframes, options, id: '', cancelled: false, cancel() { this.cancelled = true; } };
        own.push(a); anims.push(a);
        return a;
      },
      getAnimations({ subtree = false } = {}) {
        const mine = own.filter((a) => !a.cancelled);
        return subtree ? [...mine, ...this.children.filter((c) => c instanceof FakeNode).flatMap((c) => c.getAnimations({ subtree: true }))] : mine;
      },
    });
    Object.defineProperty(el, 'className', { get: () => [...cls].join(' '), set: (v) => { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((n) => cls.add(n)); } });
    Object.defineProperty(el, 'textContent', { get: () => text, set: (v) => { text = String(v); } });
    return el;
  };
  return { document: { createElement: mk }, anims, props };
}

/** 换上假 DOM（reduced：减少动态效果）跑 fn(ring, dom)，结束还原全域。opts 也可以是 (dom) => opts（要用假 DOM 建 center 时）。 */
async function withRing(fn, { reduced = false, opts = { size: 108, stroke: 11, variant: 'home' } } = {}) {
  const keep = { document: globalThis.document, Node: globalThis.Node, matchMedia: globalThis.matchMedia };
  const dom = fakeDom();
  globalThis.document = dom.document;
  globalThis.Node = FakeNode;
  if (reduced) globalThis.matchMedia = (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' });
  try {
    const { mountRing } = await import('../js/ui/ring.js');
    await fn(mountRing(typeof opts === 'function' ? opts(dom) : opts), dom);
  } finally {
    for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  }
}

const tree = (el) => [el, ...el.children.filter((c) => c instanceof FakeNode).flatMap(tree)];
const hasAll = (el, ...names) => names.every((n) => el.classList.contains(n));
function find(root, ...names) {
  const hit = tree(root).filter((e) => hasAll(e, ...names));
  assert.equal(hit.length, 1, `.${names.join('.')} 应该刚好一个`);
  return hit[0];
}
// 五个旋转层：右窗、右窗里的圆环、左窗、左窗里的圆环、圆头
function spinParts(el) {
  const r = find(el, 'rg-half', 'r'), l = find(el, 'rg-half', 'l');
  return { rotR: find(r, 'rg-rot'), conR: find(r, 'rg-con'), rotL: find(l, 'rg-rot'), conL: find(l, 'rg-con'), head: find(el, 'rg-head') };
}
// 某个 fill 时五层的角度：窗口转 ringAngles；窗口里的圆环反向补正（窗口＋圆环＝总角度）；圆头转总角度
const angles = (f) => { const t = f * 360, { right, left } = ringAngles(f); return { rotR: right, conR: t - right, rotL: left, conL: t - left, head: t }; };
const animsOf = (dom, el) => dom.anims.filter((a) => a.el === el && !a.cancelled);
const live = (dom) => dom.anims.filter((a) => !a.cancelled);
const RING_SRC = readFileSync(new URL('../js/ui/ring.js', import.meta.url), 'utf8');
const V = {
  r30: ringView(100000, 30000, false), r33: ringView(300000, 100000, false), r50: ringView(100000, 50000, false),
  r75: ringView(100000, 75000, false), r80: ringView(100000, 80000, false), r100: ringView(100000, 100000, false),
  r0: ringView(100000, 0, false), tiny: ringView(10000000, 1, false),
  over: ringView(100000, 107000, false), zero: ringView(0, 5000, false), hidden: ringView(100000, 107000, true),
};

test('mountRing：role=img、aria-label＝读屏句子、中间字 aria-hidden；大小线宽走 --rg-s／--rg-w，variant 只加 class', async () => {
  await withRing((ring) => {
    const { el } = ring;
    assert.equal(el.attrs.role, 'img');
    assert.ok(hasAll(el, 'rg', 'rg-home'));
    assert.equal(el.style['--rg-s'], '108px');
    assert.equal(el.style['--rg-w'], '11px');
    ring.set(V.r33, { anim: 'none' });
    assert.equal(el.attrs['aria-label'], '已花掉收入的 33%');
    const mid = find(el, 'rg-mid');
    assert.equal(mid.attrs['aria-hidden'], 'true');
    assert.deepEqual(mid.children.map((c) => c.textContent), ['33%', '已花']);
    ring.set(V.hidden, { anim: 'none' });
    assert.equal(el.attrs['aria-label'], '花费比例已隐藏');
    assert.deepEqual(mid.children.map((c) => c.textContent), ['••%', '已花']);
  });
  await withRing(({ el }) => {
    assert.ok(hasAll(el, 'rg', 'rg-stats'));
    assert.ok(!el.classList.contains('rg-home'));
    assert.equal(el.style['--rg-s'], '50px');
    assert.equal(el.style['--rg-w'], '4.5px');
  }, { opts: { size: 50, stroke: 4.5, variant: 'stats' } });
});

// 「keyframes 只有 transform」照主控裁定解读：旋转那几层（两个窗口、窗口里的圆环、圆头）只动 transform；
// 超支红层交叉淡入淡出、起点圆点淡入、中间字淡入用 opacity（全局限制允许 transform／opacity）。
test('mountRing：只用 rotate 转窗口、不重画渐变', async () => {
  assert.ok(!/conic-gradient/.test(RING_SRC), '渐变只写在 CSS，ring.js 不拼渐变字串');
  assert.ok(!/\.background\b/.test(RING_SRC), 'ring.js 不写 background（起点圆头只移动 backgroundPosition）');
  await withRing((ring, dom) => {
    const spin = new Set(Object.values(spinParts(ring.el)));
    const fadeOK = new Set(['rg-over', 'rg-fill', 'rg-cap', 'rg-mid'].map((c) => find(ring.el, c)));
    const dot = find(ring.el, 'rg-cap').children[0]; // 起点那颗圆头：只移动渐变露出的那一格（很小一颗，重画没关系）
    const before = dom.props.length;
    const seq = [[V.r33, 'from0'], [V.over, 'fromOld'], [V.r50, 'fromOld'], [V.zero, 'fromOld'], [V.hidden, 'none'], [V.r75, 'from0'], [V.r30, 'fromOld']];
    for (const [v, anim] of seq) ring.set(v, { anim });
    // set 只设 --rg-a、--rg-k（每次各一个，固定渐变范围和起点颜色），不碰别的自订属性
    assert.deepEqual(dom.props.slice(before).map(([el, k]) => [el === ring.el, k]), seq.flatMap(() => [[true, '--rg-a'], [true, '--rg-k']]));
    assert.ok(dom.anims.some((a) => spin.has(a.el)), '有转动画');
    for (const a of dom.anims) {
      for (const kf of a.keyframes) {
        const keys = Object.keys(kf).filter((k) => k !== 'offset');
        if (spin.has(a.el)) {
          assert.deepEqual(keys, ['transform'], '旋转层只动 transform');
          assert.match(kf.transform, /^rotate\(-?[\d.e+-]+deg\)$/);
        } else if (a.el === dot) {
          assert.deepEqual(keys, ['backgroundPosition']);
        } else {
          assert.ok(keys.every((k) => k === 'opacity' || k === 'transform'), `只动 transform／opacity：${keys}`);
          if (keys.includes('opacity')) assert.ok(fadeOK.has(a.el), `opacity 只给红层、一般层、起点圆点、中间字：${a.el.className}`);
        }
      }
    }
  });
  // 渐变只写在 CSS：一般层吃 --rg-a 固定范围；红层是整圈
  const rule = (sel) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').map((s) => s.trim()).includes(sel)).map((m) => m[2]).join('\n');
  // 至少铺开 100 度（v4.9）：花得少时颜色才不会挤在一小截里、两头像两颗圆点
  assert.match(rule('.rg-con'), /background:\s*conic-gradient\(var\(--ring-from\) calc\(360deg - max\(var\(--rg-a\), 100deg\)\), var\(--ring-to\)\)/);
  // 起点那颗圆头只画一层（100 倍高的渐变，只露出 --rg-k 那一格）：两颗圆叠着的话，边缘半透明的那一圈会漏出底下的浅色，看起来像一圈细线
  assert.match(rule('.rg-cap > i'), /position:\s*absolute;\s*inset:\s*0;\s*border-radius:\s*50%;\s*background:\s*linear-gradient\(var\(--ring-from\) 1%, var\(--ring-to\) 99%\) 0 calc\(var\(--rg-k, 0\) \* 100%\) \/ 100% 10000% no-repeat;/, '起点那颗圆头跟着变色');
  assert.equal(rule('.rg-cap'), '', '底下不能再有另一颗');
  assert.match(rule('.rg-over'), /background:\s*conic-gradient\(var\(--over-from\), var\(--over-to\)\)/);
});

test('mountRing：class 只看 fill 与 over（隐藏、收入 0 的 class 完全一样）', async () => {
  const names = [...RING_SRC.matchAll(/classList\.(?:toggle|add|remove)\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(names)].sort(), ['is-empty', 'is-over']);
  assert.ok(!/is-\$\{/.test(RING_SRC), '不能依 mode 拼 class');
  await withRing((ring) => {
    const snap = () => tree(ring.el).slice(1).map((e) => e.className);
    const inner = snap();
    const seen = {};
    for (const [key, v] of Object.entries(V)) {
      for (const anim of ['none', 'from0', 'fromOld']) {
        ring.set(v, { anim });
        const want = ['rg', 'rg-home', ...(v.fill === 0 ? ['is-empty'] : []), ...(v.mode === 'over' ? ['is-over'] : [])];
        assert.deepEqual(ring.el.className.split(' ').sort(), want.sort(), `${key} ${anim}`);
        assert.deepEqual(snap(), inner, `${key} ${anim}：里面的元素不加减 class`);
        seen[key] = tree(ring.el).map((e) => e.className);
      }
    }
    assert.deepEqual(seen.hidden, seen.zero, '隐藏与收入 0：整棵的 class 一样');
    assert.deepEqual(seen.hidden, seen.r0, '隐藏与一般 0%：整棵的 class 一样');
  });
});

test('mountRing set none：直接画最终角度（ringAngles）、--rg-a 固定渐变范围、不播动画、取消旧动画', async () => {
  await withRing((ring, dom) => {
    ring.set(V.r33, { anim: 'from0' });
    assert.ok(live(dom).length > 0);
    ring.set(V.r75, { anim: 'none' });
    assert.deepEqual(live(dom), [], '旧动画取消、不播新的');
    const p = spinParts(ring.el), want = angles(0.75);
    for (const k of Object.keys(p)) assert.equal(p[k].style.transform, `rotate(${want[k]}deg)`, k);
    assert.deepEqual(want, { rotR: 180, conR: 90, rotL: 90, conL: 180, head: 270 });
    assert.equal(ring.el.style['--rg-a'], '270deg');
    ring.set(V.r30, { anim: 'none' });
    assert.equal(p.rotR.style.transform, 'rotate(108deg)');
    assert.equal(p.rotL.style.transform, 'rotate(0deg)');
    assert.equal(p.conL.style.transform, 'rotate(108deg)');
    assert.equal(ring.el.style['--rg-a'], '108deg');
  });
});

// v4.9：不到 100 度的，渐变固定铺 100 度，尾巴那端已经走到一半的颜色；起点那颗圆头要跟那里同色（--rg-k＝往 --ring-to 走了多少）
test('mountRing set：--rg-k＝1 − 角度／100；100 度以上、满了、超支都是 0，不会是负数', async () => {
  await withRing((ring) => {
    for (const [fill, a, k] of [[0.05, '18deg', 0.82], [0.2, '72deg', 0.28], [100 / 360, '100deg', 0], [0.5, '180deg', 0], [1, '360deg', 0]]) {
      for (const anim of ['none', 'from0']) {
        ring.set({ ...V.r33, fill, big: String(fill) + anim }, { anim });
        assert.equal(ring.el.style['--rg-a'], a);
        assert.ok(Math.abs(Number(ring.el.style['--rg-k']) - k) < 1e-9, `fill ${fill}：${ring.el.style['--rg-k']}`);
        assert.ok(Number(ring.el.style['--rg-k']) >= 0);
      }
    }
    ring.set(V.over, { anim: 'none' });
    assert.equal(Number(ring.el.style['--rg-k']), 0);
  });
});

test('mountRing：转的每一格，起点圆头的颜色都照当下的角度算（50% → 5% 时不会一开始就变深）', async () => {
  const at = (f) => ({ ...V.r33, fill: f, big: String(f) });
  // [从, 到, 渐变铺几度, 第一格, 最后一格]
  for (const [a, b, span, k0, k40] of [[0.5, 0.05, 100, 0, 0.82], [0.05, 0.5, 180, 0.9, 0], [0, 0.05, 100, 1, 0.82]]) {
    await withRing((ring, dom) => {
      ring.set(at(a), { anim: 'none' });
      ring.set(at(b), { anim: 'fromOld', dur: 500, delay: 40 });
      const [shade, ...more] = animsOf(dom, find(ring.el, 'rg-cap').children[0]);
      assert.ok(shade && more.length === 0, `${a} → ${b}：刚好一个`);
      const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, `${a} → ${b}：${x}，应该是 ${y}`);
      const k = (i) => { const m = /^0 ([\d.e-]+)%$/.exec(shade.keyframes[i].backgroundPosition); assert.ok(m, shade.keyframes[i].backgroundPosition); return Number(m[1]) / 100; };
      near(k(0), k0);
      near(k(40), k40);
      animsOf(dom, spinParts(ring.el).head)[0].keyframes.forEach((f, i) => near(k(i), Math.max(0, 1 - Number(f.transform.slice(7, -4)) / span)));
      assert.deepEqual([shade.options.duration, shade.options.delay, shade.options.easing, shade.id], [500, 40, 'linear', 'ring']);
      ring.set(at(b + 0.1), { anim: 'none' });
      assert.equal(shade.cancelled, true, '换画面时一起取消');
    });
  }
});

// 审核 Important 1：卡片会连画两次（先卡片、再列表，设计 §5.4），第二次 ringAnimMode 回 'none'；
// 同一个画面（mode、fill、big、small、label 都一样）再 set none 不能把正在播的动画取消。
test('mountRing：from0 之后同一个 view 再 set none，动画还在；换了 view（眼睛切换）才取消并定格', async () => {
  await withRing((ring, dom) => {
    ring.set(V.r33, { anim: 'from0' });
    const playing = live(dom);
    assert.ok(playing.length > 0);
    ring.set(ringView(300000, 100000, false), { anim: 'none' });   // 内容相同、另一个物件
    assert.deepEqual(live(dom), playing, '动画还在');
    ring.set(V.r80, { anim: 'none' });
    ring.set(V.over, { anim: 'fromOld' });
    const overAnims = live(dom);
    assert.ok(overAnims.length > 0);
    ring.set(ringView(100000, 107000, false), { anim: 'none' });
    assert.deepEqual(live(dom), overAnims, '超支切换的动画也还在');
    ring.set(V.hidden, { anim: 'none' });
    assert.deepEqual(live(dom), [], '眼睛切换：view 不同，取消并定格');
    assert.ok(ring.el.classList.contains('is-empty'));
    // 超支动画播到一半切隐藏：红层的 class 也拿掉、读屏改念「已隐藏」（隐藏不露超支）
    assert.ok(!ring.el.classList.contains('is-over'), 'is-over 已拿掉');
    assert.equal(ring.el.attrs['aria-label'], '花费比例已隐藏');
  });
});

// 隐藏不露超支（计划审核重点 1，Task 7）：首页实际用的 cardView(…, true).ring 交给 mountRing 画，
// 不管隐藏前是一般、超支还是收入 0（也不管隐藏前在不在播动画），画出来的每一样都一样。
test('隐藏不露超支（mountRing 实际画）：一般／超支／收入 0 隐藏后，五层角度、--rg-a、--rg-k、读屏、中间字、class 完全一样', async () => {
  const sums = {
    ratio: { balance: 3200, income: 10000, expense: 6800 },
    over: { balance: -500, income: 100, expense: 600 },
    zero: { balance: -500, income: 0, expense: 500 },
  };
  const snap = (ring) => ({
    cls: tree(ring.el).map((e) => e.className),
    spin: Object.fromEntries(Object.entries(spinParts(ring.el)).map(([k, e]) => [k, e.style.transform])),
    a: ring.el.style['--rg-a'],
    k: ring.el.style['--rg-k'],
    label: ring.el.attrs['aria-label'],
    mid: find(ring.el, 'rg-mid').children.map((c) => c.textContent),
  });
  const seen = {};
  for (const [key, s] of Object.entries(sums)) {
    for (const anim of ['none', 'from0']) {
      await withRing((ring) => {
        ring.set(cardView(s, false).ring, { anim });        // 先照实画（超支时 is-over、红层都上了）
        ring.set(cardView(s, true).ring, { anim: 'none' }); // 再按眼睛（眼睛切换不动画）
        seen[`${key} ${anim}`] = snap(ring);
      });
    }
  }
  await withRing((ring) => {   // 一开始就是隐藏（从没显示过）
    ring.set(cardView(sums.over, true).ring, { anim: 'none' });
    seen.fresh = snap(ring);
  });
  const [first, ...rest] = Object.values(seen);
  for (const [i, s] of rest.entries()) assert.deepEqual(s, first, Object.keys(seen)[i + 1]);
  assert.deepEqual(first.cls[0].split(' ').sort(), ['is-empty', 'rg', 'rg-home']);
  assert.equal(first.label, '花费比例已隐藏');
  assert.deepEqual(first.mid, ['••%', '已花']);
  assert.equal(first.a, '0deg');
  assert.ok(Object.values(first.spin).every((t) => t === 'rotate(0deg)'));
});

test('mountRing from0：从 0 转，ringFrames 40 格、linear、DUR.ring；起点圆点后段淡入；中间字淡入上移', async () => {
  await withRing((ring, dom) => {
    ring.set(V.r75, { anim: 'from0' });
    const p = spinParts(ring.el), frames = ringFrames(0, 0.75, 40);
    for (const k of Object.keys(p)) {
      const [a, ...more] = animsOf(dom, p[k]);
      assert.equal(more.length, 0, k);
      assert.equal(a.keyframes.length, 41, k);
      assert.deepEqual(a.keyframes.map((kf) => kf.transform), frames.map((f) => `rotate(${angles(f)[k]}deg)`), k);
      assert.equal(a.options.duration, DUR.ring);
      assert.equal(a.options.easing, 'linear');
      assert.equal(a.options.delay, 0);
      assert.equal(p[k].style.transform, `rotate(${angles(0.75)[k]}deg)`, `${k} 最终值`);
    }
    assert.equal(animsOf(dom, p.head)[0].keyframes[0].transform, 'rotate(0deg)');
    const [cap] = animsOf(dom, find(ring.el, 'rg-cap'));
    assert.deepEqual(cap.keyframes, [{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }]);
    assert.equal(cap.options.duration, DUR.ring);
    const [mid] = animsOf(dom, find(ring.el, 'rg-mid'));
    assert.deepEqual(mid.keyframes, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }]);
    assert.ok(mid.options.delay > 0 && mid.options.delay + mid.options.duration < DUR.ring);
    assert.ok(!ring.el.classList.contains('is-empty'));
    // fill 0：没有东西可转，直接空圈；中间字照样淡入
    ring.set(V.zero, { anim: 'from0' });
    assert.deepEqual(Object.values(p).flatMap((e) => animsOf(dom, e)), []);
    assert.equal(animsOf(dom, find(ring.el, 'rg-mid')).length, 1);
  });
});

test('mountRing fromOld：从上一次的值转；还没有旧值（第一次 set）时从 0 起转；字没变不重淡入', async () => {
  await withRing((ring, dom) => {
    ring.set(V.r30, { anim: 'none' });
    ring.set(V.r50, { anim: 'fromOld' });
    const p = spinParts(ring.el);
    const head = animsOf(dom, p.head)[0].keyframes;
    assert.equal(head[0].transform, 'rotate(108deg)');
    assert.equal(head[40].transform, 'rotate(180deg)');
    assert.deepEqual(animsOf(dom, find(ring.el, 'rg-cap')), [], '起点圆点本来就在，不重淡入');
    assert.equal(animsOf(dom, find(ring.el, 'rg-mid')).length, 1, '30% → 50% 字变了');
    // 往回转（花的比例变小）：同一套，从旧值转回来
    ring.set(V.r30, { anim: 'fromOld' });
    assert.equal(animsOf(dom, p.head)[0].keyframes[0].transform, 'rotate(180deg)');
    assert.equal(animsOf(dom, p.head)[0].keyframes[40].transform, 'rotate(108deg)');
    // 比例变了但字一样（33.1% → 33.4%）：只转、字不重淡入
    ring.set(ringView(1000000, 331000, false), { anim: 'none' });
    ring.set(ringView(1000000, 334000, false), { anim: 'fromOld' });
    assert.equal(animsOf(dom, p.head).length, 1);
    assert.deepEqual(animsOf(dom, find(ring.el, 'rg-mid')), []);
  });
  await withRing((ring, dom) => {
    ring.set(V.r50, { anim: 'fromOld' });
    assert.equal(animsOf(dom, spinParts(ring.el).head)[0].keyframes[0].transform, 'rotate(0deg)');
    assert.equal(animsOf(dom, find(ring.el, 'rg-cap')).length, 1, '从 0 起转：起点圆点后段淡入');
  });
});

test('mountRing 超支切换：红层 opacity 交叉淡入淡出（DUR.ring 前 300ms），一般层同时转', async () => {
  await withRing((ring, dom) => {
    const over = find(ring.el, 'rg-over'), fill = find(ring.el, 'rg-fill'), { head } = spinParts(ring.el);
    ring.set(V.r80, { anim: 'none' });
    ring.set(V.over, { anim: 'fromOld' });
    let [o] = animsOf(dom, over);
    assert.deepEqual(o.keyframes, [{ opacity: 0 }, { opacity: 1 }]);
    assert.equal(o.options.duration, 300);
    assert.equal(o.options.delay, 0);
    assert.ok(300 < DUR.ring);
    assert.deepEqual(animsOf(dom, fill).map((a) => [a.keyframes, a.options.duration]), [[[{ opacity: 1 }, { opacity: 1 }], 300]],
      '红层淡入期间一般层先留着，淡完才藏（CSS .is-over 藏）');
    assert.equal(animsOf(dom, head)[0].keyframes[40].transform, 'rotate(360deg)', '一般层同时转到满格');
    ring.set(V.r80, { anim: 'fromOld' });
    [o] = animsOf(dom, over);
    assert.deepEqual(o.keyframes, [{ opacity: 1 }, { opacity: 0 }]);
    assert.equal(o.options.duration, 300);
    assert.deepEqual(animsOf(dom, fill), []);
    assert.equal(animsOf(dom, head)[0].keyframes[0].transform, 'rotate(360deg)');
    // 刚好花完 → 超支：fill 都是 1，只淡红层、不转
    ring.set(V.r100, { anim: 'none' });
    ring.set(V.over, { anim: 'fromOld' });
    assert.deepEqual(animsOf(dom, head), []);
    assert.equal(animsOf(dom, over).length, 1);
    // 超支 → 收入 0：红层淡出、直接空圈
    ring.set(V.zero, { anim: 'fromOld' });
    assert.deepEqual(animsOf(dom, over)[0].keyframes, [{ opacity: 1 }, { opacity: 0 }]);
    assert.deepEqual(animsOf(dom, head), []);
    assert.ok(ring.el.classList.contains('is-empty'));
    // 从 0 转进超支：红层也从空淡入；用不动（none）从别的画面进超支：直接显示、不淡
    ring.set(V.over, { anim: 'from0' });
    assert.deepEqual(animsOf(dom, over)[0].keyframes, [{ opacity: 0 }, { opacity: 1 }]);
    ring.set(V.r80, { anim: 'none' });
    ring.set(V.over, { anim: 'none' });
    assert.deepEqual(live(dom), []);
    // 超支 → 超支（fromOld）：红层不重淡
    ring.set(V.over, { anim: 'fromOld' });
    assert.deepEqual(animsOf(dom, over), []);
  });
});

test('mountRing 减少动态效果：直接最终值，只有中间字 fade', async () => {
  await withRing((ring, dom) => {
    ring.set(V.r80, { anim: 'none' });
    ring.set(V.over, { anim: 'fromOld' });
    ring.set(V.r50, { anim: 'from0' });
    const mid = find(ring.el, 'rg-mid');
    assert.deepEqual(live(dom).map((a) => a.el), [mid], '只有中间字');
    const [a] = live(dom);
    assert.deepEqual(a.keyframes, [{ opacity: 0 }, { opacity: 1 }]);
    assert.equal(a.options.duration, DUR.fade);
    const p = spinParts(ring.el);
    for (const k of Object.keys(p)) assert.equal(p[k].style.transform, `rotate(${angles(0.5)[k]}deg)`, k);
  }, { reduced: true });
});

// Task 13：统计小圆环照样品 v3（每个 760ms、一个接一个延后），所以 set 可以另给 { dur, delay }；不给就是 DUR.ring／0（首页照旧，上面几条锁住）。
test('mountRing set 可选 { dur, delay }：转圈与起点圆点照给的时长、延迟；中间字延后 delay＋160；红层淡入淡出跟着延后、时长照 300', async () => {
  await withRing((ring, dom) => {
    ring.set(V.r75, { anim: 'from0', dur: 760, delay: 135 });
    const p = spinParts(ring.el);
    for (const k of Object.keys(p)) {
      const [a, ...more] = animsOf(dom, p[k]);
      assert.equal(more.length, 0, k);
      assert.equal(a.options.duration, 760, k);
      assert.equal(a.options.delay, 135, k);
      assert.equal(a.options.easing, 'linear', k);
    }
    const [cap] = animsOf(dom, find(ring.el, 'rg-cap'));
    assert.equal(cap.options.duration, 760);
    assert.equal(cap.options.delay, 135);
    const [mid] = animsOf(dom, find(ring.el, 'rg-mid'));
    assert.equal(mid.options.duration, 420);
    assert.equal(mid.options.delay, 135 + 160);
    // 只给 delay：时长照 DUR.ring；红层与一般层保持层都延后，时长照 300
    ring.set(V.r80, { anim: 'none' });
    ring.set(V.over, { anim: 'fromOld', delay: 100 });
    const [head] = animsOf(dom, p.head);
    assert.equal(head.options.duration, DUR.ring);
    assert.equal(head.options.delay, 100);
    for (const c of ['rg-over', 'rg-fill']) {
      const [o] = animsOf(dom, find(ring.el, c));
      assert.equal(o.options.duration, 300, c);
      assert.equal(o.options.delay, 100, c);
    }
    assert.equal(animsOf(dom, find(ring.el, 'rg-mid'))[0].options.delay, 100 + 160);
  });
});

test('mountRing center（统计小圆环）：中间放给的元素、不写字；整个圆环 aria-hidden、没有 role／aria-label；照样转圈，从 0 转时中间淡入上移', async () => {
  let icon;
  await withRing((ring, dom) => {
    const { el } = ring;
    assert.ok(hasAll(el, 'rg', 'rg-stats', 'is-empty'));
    assert.equal(el.attrs['aria-hidden'], 'true');
    assert.ok(!('role' in el.attrs), '不要 role=img（读屏念列上的名称、百分比、金额）');
    const mid = find(el, 'rg-mid');
    assert.deepEqual(mid.children, [icon], '中间只有给的元素（没有大字、小字）');
    ring.set({ mode: 'ratio', fill: 0.45 }, { anim: 'none' });
    assert.ok(!('aria-label' in el.attrs), 'set 之后也没有 aria-label');
    assert.deepEqual(mid.children, [icon]);
    assert.equal(spinParts(el).head.style.transform, `rotate(${angles(0.45).head}deg)`);
    assert.equal(el.style['--rg-a'], `${0.45 * 360}deg`);
    assert.ok(!el.classList.contains('is-empty'));
    ring.set({ mode: 'ratio', fill: 0.2 }, { anim: 'from0', dur: 760, delay: 80 });
    const [a, ...more] = animsOf(dom, mid);
    assert.equal(more.length, 0);
    assert.deepEqual(a.keyframes, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }]);
    assert.equal(a.options.duration, 420);
    assert.equal(a.options.delay, 80 + 160);
    assert.equal(animsOf(dom, spinParts(el).head)[0].options.duration, 760);
    assert.ok(!('aria-label' in el.attrs));
  }, { opts: (dom) => { icon = dom.document.createElement('svg'); return { size: 50, stroke: 4.5, variant: 'stats', center: icon }; } });
  // 没给 center（首页）：照旧 role=img、不能 aria-hidden（不然读屏念不到）
  await withRing(({ el }) => {
    assert.equal(el.attrs.role, 'img');
    assert.ok(!('aria-hidden' in el.attrs));
  });
});

test('CSS .rg.is-empty 藏起填色、圆头、起点圆点（底圈、中间字照常）', () => {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: m[1].split(',').map((s) => s.trim()), body: m[2] }));
  for (const sel of ['.rg.is-empty .rg-half', '.rg.is-empty .rg-head', '.rg.is-empty .rg-cap']) {
    assert.ok(rules.some((r) => r.sels.includes(sel) && /display:\s*none/.test(r.body)), sel);
  }
  const hides = rules.filter((r) => /display:\s*none|opacity:\s*0\b|visibility:\s*hidden/.test(r.body)).flatMap((r) => r.sels);
  assert.ok(!hides.some((s) => /is-empty/.test(s) && /rg-track|rg-mid/.test(s)), '空圈仍要看得到底圈和中间字');
});

// 隐藏不露超支（CSS 那一半）：隐藏时 class 没有 is-over（上面的测试），所以红色只能靠 .is-over 出现
test('CSS 隐藏不露超支：红层默认 opacity 0；让红层显形、或用 --over-text 的圆环规则都带 .is-over', () => {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: m[1].split(',').map((s) => s.trim()), body: m[2] }));
  assert.ok(rules.some((r) => r.sels.includes('.rg-over') && /opacity:\s*0\s*;/.test(r.body)), '.rg-over 默认 opacity: 0');
  let checked = 0;
  for (const r of rules) {
    for (const s of r.sels) {
      if (!/\.rg\b|\.rg-/.test(s)) continue;   // 只看圆环的规则
      const opacity = r.body.match(/opacity:\s*([\d.]+)/);
      const showsOver = /\.rg-over\b/.test(s) && /\.rg-over\s*$/.test(s) && opacity && Number(opacity[1]) > 0;
      const usesText = /var\(--over-text\)/.test(r.body);
      // 红渐变、红圆头只能画在红层里（红层默认藏着）
      const usesRed = /var\(--over-(from|to)\)/.test(r.body) && !/\.rg-over\b/.test(s);
      if (showsOver || usesText || usesRed) { checked++; assert.match(s, /\.is-over\b/, `「${s}」没有 .is-over 也会露出超支`); }
    }
  }
  assert.ok(checked >= 3, '至少：红层显形、超支大字、超支小字');
});

test('圆环 token：--ring-*、--over-* 在三块都有（卡片浅深都是柠檬，三块同值）', () => {
  const want = {
    '--ring-from': '#BFE8EC', '--ring-to': '#282828', '--ring-track': 'rgba(40, 40, 40, 0.12)',
    '--over-from': '#F6C3C9', '--over-to': '#C42B41', '--over-text': '#A11F33',
  };
  for (const [name, t] of [['浅色', light], ['系统深色', mediaDark], ['data-theme 深色', attrDark]]) {
    assert.deepEqual(Object.fromEntries(Object.keys(want).map((n) => [n, t[n]])), want, name);
  }
});

// ---------- 本月还没收入时按上个月收入算（第一批 Task 6d；圆环眼睛设计一。小字、读屏两句用户 12-14 定稿：第一批问题第 4 题） ----------
test('ringView 按上月：本月收入 0、上个月有收入 → 用上个月收入当分母，多 base: prev、小字「按上月」', () => {
  assert.deepEqual(ringView(0, 3500, false, '本月', 10000),
    { mode: 'ratio', fill: 0.35, big: '35%', small: '按上月', base: 'prev', label: '本月还没有收入，按上个月收入算，已花掉 35%' });
});

test('ringView 按上月：超过上个月收入 → 超支，大字照旧、小字照旧「超支」', () => {
  assert.deepEqual(ringView(0, 12000, false, '本月', 10000),
    { mode: 'over', fill: 1, big: '120%', small: '超支', base: 'prev', label: '本月还没有收入，支出已超过上个月收入' });
});

test('ringView 按上月：边界（刚好等于上个月收入、不到 1%、超过 999%）', () => {
  const eq = ringView(0, 10000, false, '本月', 10000);
  assert.equal(eq.mode, 'ratio', '刚好花完上个月收入不算超支');
  assert.equal(eq.fill, 1);
  assert.equal(eq.big, '100%');
  assert.equal(eq.small, '按上月');
  assert.equal(eq.base, 'prev');
  assert.equal(eq.label, '本月还没有收入，按上个月收入算，已花掉 100%');
  const tiny = ringView(0, 1, false, '本月', 10000000);
  assert.equal(tiny.big, '<1%');
  assert.equal(tiny.base, 'prev');
  assert.equal(tiny.label, '本月还没有收入，按上个月收入算，已花掉不到 1%');
  const huge = ringView(0, 100000, false, '本月', 10000);
  assert.equal(huge.mode, 'over');
  assert.equal(huge.big, '999%+');
  assert.equal(huge.base, 'prev');
  assert.equal(huge.label, '本月还没有收入，支出已超过上个月收入');
});

test('ringView 按上月：word 换成「11 月」时读屏两句都跟着换', () => {
  assert.equal(ringView(0, 3500, false, '11 月', 10000).label, '11 月还没有收入，按上个月收入算，已花掉 35%');
  assert.equal(ringView(0, 12000, false, '11 月', 10000).label, '11 月还没有收入，支出已超过上个月收入');
});

test('ringView 按上月：其他情况回传跟原本一模一样（没有 base 栏位）', () => {
  // 上个月没收入（0 或不大于 0）：照旧「还没收入」
  assert.deepEqual(ringView(0, 3500, false, '本月', 0), ringView(0, 3500, false, '本月'));
  assert.deepEqual(ringView(0, 3500, false, '本月', 0), { mode: 'zero', fill: 0, big: '—', small: '还没收入', label: '本月还没有收入' });
  assert.deepEqual(ringView(0, 3500, false, '本月', -100), ringView(0, 3500, false, '本月'));
  // 本月有收入：照本月算（一般、超支都一样）。Task 6g 起：5000 刚好是上个月 10000 的一半，所以照本月；低于一半会改按上月
  assert.deepEqual(ringView(5000, 3500, false, '本月', 10000), ringView(5000, 3500, false, '本月'));
  assert.deepEqual(ringView(5000, 3500, false, '本月', 10000), { mode: 'ratio', fill: 0.7, big: '70%', small: '已花', label: '已花掉收入的 70%' });
  assert.deepEqual(ringView(5000, 12000, false, '本月', 10000), { mode: 'over', fill: 1, big: '240%', small: '超支', label: '支出已超过收入' });
  // 隐藏：固定的隐藏圆环
  assert.deepEqual(ringView(0, 3500, true, '本月', 10000), { mode: 'hidden', fill: 0, big: '••%', small: '已花', label: '花费比例已隐藏' });
  for (const v of [ringView(0, 3500, false, '本月', 0), ringView(5000, 3500, false, '本月', 10000), ringView(5000, 12000, false, '本月', 10000), ringView(0, 3500, true, '本月', 10000)]) {
    assert.ok(!('base' in v), `不能多 base 栏位：${JSON.stringify(v)}`);
  }
});

// ---------- 按上月的新门槛（第一批 Task 6g；用户 12-14 答第 6、20 题。「收入不到上个月一半」那两句读屏用户 12-14 答「照草稿」定稿：r4 新段第 5 项） ----------
// 规则（单位仙，整数比较）：上个月收入 ≥ 10000（RM 100）而且 本月收入 × 2 < 上个月收入（本月 0 也算）→ 按上月。
// 刚好一半不算；上个月刚好 RM 100 算；本月收入不是数字（undefined、NaN）照旧当 0。
const HIDDEN_VIEW = { mode: 'hidden', fill: 0, big: '••%', small: '已花', label: '花费比例已隐藏' };

test('ringView 6g：本月有收入但不到上个月一半 → 按上月，读屏换成「收入不到上个月一半」那两句', () => {
  // 用户的例子：上个月 RM 5,000、本月只收 RM 300
  assert.deepEqual(ringView(30000, 175000, false, '本月', 500000),
    { mode: 'ratio', fill: 0.35, big: '35%', small: '按上月', base: 'prev', label: '本月收入不到上个月一半，按上个月收入算，已花掉 35%' });
  assert.deepEqual(ringView(30000, 600000, false, '本月', 500000),
    { mode: 'over', fill: 1, big: '120%', small: '超支', base: 'prev', label: '本月收入不到上个月一半，支出已超过上个月收入' });
  // 不到 1%：跟本月 0 那句一样念「不到 1%」
  const tiny = ringView(1, 1, false, '本月', 10000000);
  assert.equal(tiny.big, '<1%');
  assert.equal(tiny.base, 'prev');
  assert.equal(tiny.label, '本月收入不到上个月一半，按上个月收入算，已花掉不到 1%');
  // word 换成「11 月」时两句都跟着换
  assert.equal(ringView(30000, 175000, false, '11 月', 500000).label, '11 月收入不到上个月一半，按上个月收入算，已花掉 35%');
  assert.equal(ringView(30000, 600000, false, '11 月', 500000).label, '11 月收入不到上个月一半，支出已超过上个月收入');
  // 本月 0 的两句照旧（6d）
  assert.equal(ringView(0, 175000, false, '本月', 500000).label, '本月还没有收入，按上个月收入算，已花掉 35%');
  assert.equal(ringView(0, 600000, false, '本月', 500000).label, '本月还没有收入，支出已超过上个月收入');
});

test('ringView 6g：一半的边界——本月 × 2 < 上个月才按上月，刚好一半照本月算', () => {
  const below = ringView(249999, 175000, false, '本月', 500000);
  assert.equal(below.base, 'prev', '本月 249999、上个月 500000：差 1 仙不到一半 → 按上月');
  assert.equal(below.label, '本月收入不到上个月一半，按上个月收入算，已花掉 35%');
  assert.deepEqual(ringView(250000, 175000, false, '本月', 500000), ringView(250000, 175000, false), '刚好一半 → 照本月算');
  assert.deepEqual(ringView(250000, 175000, false, '本月', 500000),
    { mode: 'ratio', fill: 0.7, big: '70%', small: '已花', label: '已花掉收入的 70%' });
  // 上个月刚好 RM 100：本月 4999 仙不到一半 → 按上月（5000 刚好一半照本月，见上一段「其他情况」那条）
  assert.deepEqual(ringView(4999, 3500, false, '本月', 10000),
    { mode: 'ratio', fill: 0.35, big: '35%', small: '按上月', base: 'prev', label: '本月收入不到上个月一半，按上个月收入算，已花掉 35%' });
});

test('ringView 6g：上个月收入下限 RM 100——刚好 RM 100 算，不到 RM 100 照以前', () => {
  assert.deepEqual(ringView(0, 3500, false, '本月', 10000),
    { mode: 'ratio', fill: 0.35, big: '35%', small: '按上月', base: 'prev', label: '本月还没有收入，按上个月收入算，已花掉 35%' });
  // 不到 RM 100、本月 0 →「—／还没收入」（用户第 20 题）
  const zero = { mode: 'zero', fill: 0, big: '—', small: '还没收入', label: '本月还没有收入' };
  assert.deepEqual(ringView(0, 3500, false, '本月', 9999), zero);
  assert.deepEqual(ringView(0, 500000, false, '本月', 500), zero, '上个月只有 RM 5：不再显示 999%+ 超支');
  assert.deepEqual(ringView(0, 3500, false, '11 月', 9999), { ...zero, label: '11 月还没有收入' });
  // 不到 RM 100、本月有收入 → 照本月算
  assert.deepEqual(ringView(1, 3500, false, '本月', 9999), ringView(1, 3500, false));
  assert.deepEqual(ringView(1, 3500, false, '本月', 9999), { mode: 'over', fill: 1, big: '999%+', small: '超支', label: '支出已超过收入' });
  for (const v of [ringView(0, 3500, false, '本月', 9999), ringView(1, 3500, false, '本月', 9999)]) {
    assert.ok(!('base' in v), `不能多 base 栏位：${JSON.stringify(v)}`);
  }
});

test('ringView 6g：本月收入不是数字（undefined、NaN）照旧当 0', () => {
  for (const inc of [undefined, NaN]) {
    assert.deepEqual(ringView(inc, 3500, false, '本月', 10000), ringView(0, 3500, false, '本月', 10000), `${inc}：按上月、念「还没有收入」`);
    assert.deepEqual(ringView(inc, 12000, false, '本月', 10000), ringView(0, 12000, false, '本月', 10000), `${inc}：超支那句也一样`);
    assert.deepEqual(ringView(inc, 3500, false, '本月', 9999), ringView(0, 3500, false, '本月', 9999), `${inc}：上个月不到 RM 100 照旧还没收入`);
  }
});

test('ringView 6g：隐藏照旧（不管按不按上月）', () => {
  for (const [inc, prev] of [[30000, 500000], [249999, 500000], [0, 9999], [1, 9999], [0, 10000]]) {
    assert.deepEqual(ringView(inc, 175000, true, '本月', prev), HIDDEN_VIEW, `本月 ${inc}、上个月 ${prev}`);
  }
});
