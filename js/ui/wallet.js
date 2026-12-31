// 卡包「卡片」：像真的钱包（v5.9，设计 .superpowers/sdd/2026-12-30-wallet；样子和动作照样稿 play）。
// 这里管位置、动作、盖章、圆扣；卡面在 bank-card.js，什么时候画、「我还了」的规则在 cards-page.js。样式在 css 15c。
// 不能卡：会动的只有 transform 和 opacity，位置一次算好写进 style（停着时什么都不跑）；一次过的动作用 WAAPI。
// 位置都跟钱包的左上角比；手机窄就跟着缩（k）。
import { h } from './dom.js';
import { icon } from './icons.js';
import { createBot } from './bot.js';
import { makeBankCard } from './bank-card.js';
import { placeStack } from './stack.js';
import { animate, linearSupported, reducedMotion, rollTo } from './motion.js';

/**
 * 每一样放哪里（纯函数；数字照设计 sizes.json 与 play）。n 张、width 放卡的地方多宽；card、row、strip、pay＝量到的
 * 卡高、天数那行的下缘、后面一条的高、「我还了」的高（字放大时跟着变）。i 由前往后，0＝最前面。
 */
export function walletLayout({ n, width, card = 218, row = 126, strip = 54, pay = 48 }) {
  const k = width / 408;
  const show = Math.round(Math.max(row * 0.93 - 1, card * 0.93 - 232 * k)); // 最前面那张露出多少；后面那半：卡太高时不从钱包底露出来
  const room = Math.round(Math.max(card + 16 + pay + 32, show + (n - 1) * (strip - 14.4)));
  const gap = Math.min(strip, (room - show) / Math.max(1, n - 1));
  const low = Math.min(0.876, (198 * k) / card);
  return {
    k, room, gap,
    up: Math.round(Math.max(0, Math.min(90, (room - show - gap * (n - 1)) / 2))),
    sit: (i) => ({ y: -show - gap * i, s: Math.max(0.72, 0.93 - 0.021 * i) }),
    sunk: (i) => ({ y: Math.max(12, 33 - 4.5 * i) * k, s: Math.max(0.1, low - 0.006 * i) }),
  };
}

// 样稿的三条曲线：升（过头约 2%）、抽（约 1%）、沉（不过头）；旧手机没有 linear() 就用后面那条
const CURVES = {
  rise: ['linear(0,.0626,.2034,.3711,.5344,.6766,.7912,.8777,.9389,.9793,1.0038,1.0168,1.0219,1.0223,1.0199,1.0164,1.0126,1.0091,1.0061,1.0038,1.0021,1.0009,1.0002,.9998,.9996,1)', 'cubic-bezier(.24,1.18,.36,1)'],
  pull: ['linear(0,.0534,.1757,.3248,.4744,.6097,.7238,.8149,.8841,.9343,.969,.9915,1.0049,1.012,1.0148,1.015,1.0136,1.0115,1.0092,1.007,1.0051,1.0035,1.0023,1.0014,1.0007,1)', 'cubic-bezier(.24,1.06,.36,1)'],
  sink: ['linear(0,.0486,.1555,.2822,.4076,.5215,.6198,.7017,.7684,.8217,.8637,.8964,.9217,.9411,.9559,.967,.9755,.9818,.9865,.99,.9927,.9946,.996,.9971,.9979,1)', 'cubic-bezier(.3,.1,.2,1)'],
};
// 怎么动：card(由后往前第几张, 由前往后第几张)＝[多久, 曲线, 晚多久]；me＝抽着的、刚放回的那张；body＝整个钱包
const SINKING = (z, i) => [460, 'sink', 16 * i];
const MOVES = {
  open: { card: (z) => [720, 'rise', 190 + 42 * z], body: [660, 'rise', 110] },
  enter: { card: (z) => [460, 'rise', 24 * z] },
  first: { card: () => null, body: [560, 'pull', 0] }, // 空的钱包有第一张了：卡直接沉在里面，钱包从中间滑下来
  shut: { card: SINKING, body: [560, 'pull', 130] },
  pick: { card: SINKING, me: [600, 'pull', 0], body: [600, 'pull', 0] },
  back: { card: (z) => [680, 'rise', 20 + 40 * z], me: [500, 'sink', 0], body: [660, 'rise', 0] },
};
const settled = (n) => Math.max(1200, 900 + 42 * n); // n 张全部动完了（最后一张最晚出发）；这时才搬元素的先后，动到一半搬会闪
const HOLD = 150;      // 第一次进来合着停多久
export const SHINE = 1010; // 流光一次多久（抽一张里最久的一段）
const NEW_Z = 46;      // 新加的那张走在钱包前面（css：前片 40、圆扣 45）
const PRESS = 365;     // 圆扣盖下去的那一刻
const BLOTS = [[-66, -34, 6], [-30, -70, 5], [16, -76, 7], [60, -48, 5], [78, 4, 6], [56, 54, 5], [6, 74, 6], [-48, 58, 7], [-80, 14, 5]];
const IMAGES = ['back', 'front', 'lit', 'strap'];
const shortPhone = () => globalThis.matchMedia?.('(max-height: 700px)').matches === true; // 空的时候往上放，那两行字才不会被导航盖住（css 照 .is-raised 一起动）

/** 同一条曲线用在每一段（CSS 的 animation 就是这样；WAAPI 要逐格写）。 */
const each = (easing, frames) => frames.map((f) => ({ easing, ...f }));
const LEAN = each('cubic-bezier(.3,0,.3,1)', [0, -6, 1.4, 0].map((deg, i) => ({ offset: [0, 0.36, 0.72, 1][i], transform: `perspective(900px) rotateX(${deg}deg)` })));
const tilt = (d) => each('cubic-bezier(.3,0,.3,1)', [[0, 0, 0, 0], [0.34, 13, -7 * d, -4 * d], [0.72, -2.4, 1.2 * d, 0.6 * d], [1, 0, 0, 0]]
  .map(([offset, x, y, r]) => ({ offset, transform: `perspective(1000px) rotateX(${x}deg) rotateY(${y}deg) rotate(${r}deg)` })));
const DIP = each('cubic-bezier(.3,0,.3,1)', [[0, 0, 0, 0, 1], [0.17, 7, -6, 6, 0.978], [0.52, -3, 1.8, -1.6, 1.005], [1, 0, 0, 0, 1]]
  .map(([offset, y, rx, ry, s]) => ({ offset, transform: `perspective(1000px) translateY(${y}px) rotateX(${rx}deg) rotateY(${ry}deg) scale(${s})` })));
const gleam = (easing, top) => each(easing, [{ transform: 'translateX(-190px) rotate(18deg)', opacity: 0 }, { offset: 0.15, opacity: top }, { offset: 0.85, opacity: top }, { transform: 'translateX(480px) rotate(18deg)', opacity: 0 }]);

/**
 * onTap(卡, 是不是抽着的那张)；onPay(卡)；onAdd()＝钱包是空的，按它就是新增。
 * paint() 交资料和要写什么；其他都是「现在做什么」。盖章、第一次打开、新卡停一下都是一段 stage，被打断一律 finish() 收尾。
 */
export function mountWallet({ onTap, onPay, onAdd }) {
  const ease = Object.fromEntries(Object.entries(CURVES).map(([name, two]) => [name, two[linearSupported() ? 0 : 1]]));
  const pic = (name) => h('img', { class: `wallet-${name}-pic`, alt: '', decoding: 'async' });
  const pics = Object.fromEntries(IMAGES.map((k) => [k, pic(k)]));
  const num = h('span', { class: 'wallet-num' });
  const of = h('span', { class: 'wallet-of' });
  const label = h('span', { class: 'wallet-label' });
  const count = h('div', { class: 'wallet-count', role: 'img' }, h('span', { class: 'wallet-big', 'aria-hidden': 'true' }, num, of), label);
  const list = h('ul', { class: 'wallet-cards', role: 'list' });
  const glow = h('div', { class: 'wallet-glow' }, pics.lit);
  const front = h('div', { class: 'wallet-front' }, pics.front, glow);
  const rest = h('button', { type: 'button', class: 'wallet-rest', 'aria-hidden': 'true', tabindex: '-1', hidden: true, on: { click: () => tapWallet() } });
  const tap = h('button', { type: 'button', class: 'wallet-tap', on: { click: () => tapWallet() } });
  const pay = h('button', { type: 'button', class: 'wallet-pay', on: { click: () => { const c = cards.get(out); if (c && canPay()) onPay(c); } } }, icon('check', 24), '我还了');
  const botEl = h('div', { class: 'bot' });
  const coin = h('div', { class: 'wallet-bot', 'aria-hidden': 'true' }, botEl);
  const bot = createBot(botEl);
  const body = h('div', { class: 'wallet-body' }, h('i', { class: 'wallet-shade' }), pics.back, rest, list, front, tap,
    h('i', { class: 'wallet-edge' }), pay, coin, h('i', { class: 'wallet-strap-shade' }), pics.strap);
  const root = h('div', { class: 'wallet is-shut is-bare', hidden: true }, count, body);
  root.style.setProperty('--rise', ease.rise); // 「我还了」滑出来用

  const recs = new Map();  // 卡 id → makeBankCard 的结果
  let cards = new Map();   // 卡 id → 最新的卡
  let base = [];           // 照到期日，越急越前面
  let order = [];          // 画面上由后到前；有一张抽着时不动，放回去才照 base
  const views = new Map(); // 卡 id → 上次写的字
  let allPaid = false;     // 这期全部还完了
  let open = false;
  let seen = false;        // 已经看过第一次打开
  let here = false;        // 进来过
  let away = false;        // 这块现在没有宽度（在别的分页、Pocket）
  let out = null;          // 抽着的那张
  let fresh = null;        // 刚加、还停着的那张（也是抽着的）
  let stage = null;        // 正在播、要走完的一段
  let size = { width: 408 };
  let at = null;           // walletLayout 的结果
  let dirty = true;        // 字变了，要重量
  let spot = null;         // 钱包现在的 y（要去的）
  let tidying = 0;
  let waking = 0;
  let shineUntil = 0;
  let side = 1;            // 歪哪一边，每抽一次反过来
  let awake = false;
  let happy = false;

  // ---------- 一段要走完的 ----------
  /** steps＝[几毫秒以后, 做什么]；close＝收尾（只会叫一次，播完、被打断都一样）。 */
  function play(steps, close, kind) {
    finish();
    stage = { kind, close, timers: [] };
    stage.timers = steps.map(([ms, fn]) => setTimeout(fn, ms));
  }
  function finish() {
    const s = stage;
    if (s === null) return;
    stage = null;
    s.timers.forEach(clearTimeout);
    s.close();
  }

  // ---------- 量、摆 ----------
  /** 一次读完；回 true＝跟上次不一样。 */
  function measure() {
    dirty = false;
    const all = [...recs.values()];
    const most = (get, plain) => Math.max(...all.map(get), 0) || plain;
    const next = {
      width: count.clientWidth || size.width,
      card: most((r) => { r.tall = r.el.offsetHeight; return r.tall; }, 218),
      row: most((r) => r.mid.offsetTop + r.mid.offsetHeight, 126),
      strip: most((r) => r.strip.offsetHeight, 54),
      pay: pay.offsetHeight || 48,
    };
    const same = Object.keys(next).every((k) => next[k] === size[k]);
    size = next;
    return !same;
  }

  const put = (el, y, s, how) => {
    const to = `translate3d(0, ${Math.round(y * 100) / 100}px, 0) scale(${Math.round(s * 1e4) / 1e4})`;
    if (el.style.transform === to) return; // 没变就不重写：动到一半的不会断
    el.style.transition = how ? `transform ${how[0]}ms ${ease[how[1]]} ${how[2]}ms` : 'none';
    el.style.transform = to;
  };
  const canPay = () => out !== null && fresh === null && stage?.kind !== 'stamp' && !!views.get(out)?.pay;

  /** 照现在的状态把每一样放好。move＝MOVES 的一种；没给＝直接摆好、不动。me＝另外算的那张；low＝卡先都沉着。 */
  function place(move, { me = out, low = false } = {}) {
    const last = at;
    if (dirty && stage?.kind !== 'stamp') measure();
    order = out === null || fresh !== null ? [...base].reverse() : [...base.filter((id) => !order.includes(id)), ...order.filter((id) => cards.has(id))];
    const n = order.length;
    at = walletLayout({ n, ...size });
    root.classList.toggle('is-shut', !open);
    root.classList.toggle('is-empty', n === 0);
    root.style.setProperty('--room', `${at.room}px`);
    root.style.setProperty('--zoom', at.k);
    root.style.setProperty('--reach', `${19 + size.card + 16 + size.pay}px`);
    const raised = n === 0 && shortPhone();
    root.classList.toggle('is-raised', raised);
    const y = n === 0 ? (raised ? -322 : -222) : !open ? -152 : out !== null ? 0 : -at.up;
    const s = open ? 1 : 0.94;
    if (move && last && last.room !== at.room && spot !== null) { // 放卡的地方变高：钱包先留在原本的位置，再滑下去
      put(body, spot + last.room - at.room, s, null);
      void body.offsetWidth;
    }
    spot = y;
    put(body, y, s, move && move.body);

    order.forEach((id, z) => {
      const r = recs.get(id);
      const i = n - 1 - z;
      const mine = id === out;
      const sit = open && out === null && !low;
      const to = mine ? { y: -at.room, s: 1 } : sit ? at.sit(i) : at.sunk(i);
      r.el.style.zIndex = id === fresh ? NEW_Z : Math.min(z + 2, 39); // 前片是 40：卡再多也不盖到它（同一层照元素先后）
      put(r.el, to.y, to.s, move && !(id === fresh) && ((id === me && move.me) || move.card(z, i)));
      if (sit && i > 0) r.strip.style.transform = `translateY(${Math.round(Math.min(0, (at.gap / to.s - size.strip - 2) / 2) * 10) / 10}px)`; // 露得比一条少：字往上收，还是在露出来那块的中间
      r.el.classList.toggle('is-strip', sit && i > 0);
      r.el.classList.toggle('is-face', mine || (sit && i === 0));
      r.el.classList.toggle('is-out', mine);
      const off = !mine && !sit;
      if (r.el.inert !== off) r.el.inert = off;
      r.hit.setAttribute('aria-label', mine ? views.get(id).tapFront : views.get(id).tapBack);
    });
    drawTap();
    drawPay();
    feel();
    clearTimeout(tidying);
    if (!move) tidy();
    else if (order.some((id, z) => list.children[z] !== recs.get(id).el)) tidying = setTimeout(tidy, settled(n));
  }
  const tidy = () => { placeStack(list, order.map((id) => recs.get(id).el)); };

  function drawTap() {
    rest.hidden = out === null;
    tap.setAttribute('aria-label', cards.size === 0 ? '新增一张' : out !== null ? '把卡放回去' : open ? '合上钱包' : '打开钱包');
  }
  function drawPay() {
    const on = canPay();
    if (!on && document.activeElement === pay) recs.get(out)?.hit.focus({ preventScroll: true });
    if (on) {
      pay.setAttribute('aria-label', views.get(out).payLabel);
      pay.style.top = `${(recs.get(out).tall || size.card) + 16 - at.room}px`;
    }
    if (pay.inert !== !on) pay.inert = !on;
    pay.classList.toggle('is-on', on);
  }

  // ---------- 圆扣 ----------
  /** 开着、看得到才醒；抽着就往上看；盖好章、全部还完就笑。 */
  function feel() {
    const up = open && here && !away && cards.size > 0;
    if (up !== awake) {
      awake = up;
      happy = false;
      if (up) bot.start(); else bot.stop();
    }
    if (!awake) return;
    const glad = stage?.kind === 'stamp' ? !!stage.landed : allPaid && out === null;
    if (glad !== happy) {
      happy = glad;
      if (glad) bot.smile({ stay: true }); else bot.idle();
    }
    bot.look(0, out === null ? 0 : -32);
  }

  // ---------- 一次过的动作 ----------
  /** 皮上的流光、前片往外倾一下；还在播就让它播完，不重头来。 */
  function shine() {
    if (reducedMotion() || Date.now() < shineUntil) return;
    shineUntil = Date.now() + SHINE;
    const go = { duration: 950, delay: 60, easing: 'linear' };
    const sweep = 'cubic-bezier(.35,0,.35,1)';
    const [a, b] = [-150 * at.k, 540 * at.k];
    animate(front, LEAN, { duration: 700, easing: 'linear' });
    animate(glow, each(sweep, [{ transform: `translateX(${a}px) skewX(-16deg)`, opacity: 0 }, { offset: 0.14, opacity: 1 }, { offset: 0.84, opacity: 1 }, { transform: `translateX(${b}px) skewX(-16deg)`, opacity: 0 }]), go);
    animate(pics.lit, each(sweep, [{ transform: `skewX(16deg) translateX(${-a}px)` }, { transform: `skewX(16deg) translateX(${-b}px)` }]), go);
  }
  /** 圆扣跳到印章的位置盖一下、再跳回来（样稿的 go）；落点照那张卡、那颗印章真的在哪里算。 */
  function jump(r) {
    const d = r.stamp.offsetWidth || 108;
    const f = d / 108;
    const x = size.width - 30 - d / 2 - 300 * at.k;
    const y = r.tall - at.room - 12 - d / 2 - 130 * at.k;
    const s = 0.4 * at.k;
    const step = (offset, dx, dy, scale, deg, easing) => ({ offset, easing, transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(${deg}deg)` });
    animate(coin, [
      step(0, 0, 0, s, 0, 'cubic-bezier(.3,0,.6,1)'),
      step(0.08, 0, 3, `${s * 1.15}, ${s * 0.875}`, 0, 'cubic-bezier(.16,.62,.4,1)'),
      step(0.28, x - 4, y - 34, 1.16 * f, -9, 'cubic-bezier(.6,0,.9,.5)'),
      step(0.37, x, y, 0.9 * f, -13, 'cubic-bezier(.2,0,.4,1)'),
      step(0.42, x, y + 3, `${0.96 * f}, ${0.84 * f}`, -13, 'ease-in-out'),
      step(0.5, x, y, 0.9 * f, -13, 'cubic-bezier(.35,0,.5,1)'),
      step(0.62, x - 4, y - 26, 0.98 * f, -4, 'cubic-bezier(.5,0,.85,.7)'),
      step(0.86, 0, 0, s, 0, 'cubic-bezier(.2,0,.4,1)'),
      step(0.91, 0, 2, `${s * 1.125}, ${s * 0.9}`, 0, 'cubic-bezier(.3,0,.4,1)'),
      step(0.96, 0, -2, `${s * 0.975}, ${s * 1.05}`, 0, 'cubic-bezier(.3,0,.4,1)'),
      step(1, 0, 0, s, 0, 'linear'),
    ], { duration: 980, easing: 'linear' });
  }
  /** 盖下去那一刻：卡往下沉一下、印章压实、一圈、墨点溅出去。 */
  function splat(r) {
    animate(r.inner, DIP, { duration: 460, easing: 'linear' });
    animate(r.shine, gleam('cubic-bezier(.3,0,.5,1)', 0.8), { duration: 700, delay: 100, easing: 'linear' });
    animate(r.stamp, [{ transform: 'rotate(-13deg) scale(1.14)' }, { transform: 'rotate(-13deg) scale(1)' }], { duration: 160, easing: 'cubic-bezier(.3,0,.3,1)' });
    const ring = h('i', { class: 'bkc-ring' });
    const dots = BLOTS.map(([, , w]) => { const el = h('i', { class: 'bkc-dot' }); el.style.width = `${w}px`; el.style.height = `${w}px`; return el; });
    r.stamp.append(ring, ...dots);
    const runs = [animate(ring, [{ transform: 'scale(.98)', opacity: 0.75 }, { transform: 'scale(1.5)', opacity: 0 }], { duration: 460, easing: 'cubic-bezier(.2,.7,.3,1)' }),
      ...dots.map((el, i) => {
        const [x, y] = BLOTS[i];
        return animate(el, each('cubic-bezier(.12,.7,.3,1)', [{ transform: `translate(${x * 0.62}px, ${y * 0.62}px) scale(1)`, opacity: 1 }, { offset: 0.55, opacity: 1 }, { transform: `translate(${x}px, ${y + 10}px) scale(.4)`, opacity: 0 }]), { duration: 620, easing: 'linear' });
      })];
    const wipe = () => { ring.remove(); dots.forEach((el) => el.remove()); };
    Promise.all(runs.map((a) => a?.finished)).then(wipe, wipe);
  }

  // ---------- 打开、抽、放 ----------
  function openUp() {
    if (cards.size === 0) return; // 等着打开的那一下，卡被别台删光了
    seen = true;
    open = true;
    root.classList.add('is-waking'); // 扣带翻开了圆扣才睁眼
    clearTimeout(waking);
    waking = setTimeout(() => root.classList.remove('is-waking'), 700);
    place(MOVES.open);
    shine();
  }
  function tapWallet() {
    if (cards.size === 0) { onAdd(); return; }
    const opening = stage?.kind === 'open';
    finish();
    if (opening) return;
    if (out !== null) putBack();
    else if (!open) openUp();
    else {
      open = false;
      place(MOVES.shut);
      shine();
    }
  }
  /** 抽着的放回去、照到期日排（正在播的先收尾）。给了 id＝抽着的是那张才放。本来在用键盘、读屏的，焦点留在那张。 */
  function putBack({ still = false, id = out } = {}) {
    if (out !== id) return;
    finish();
    if (out === null) return;
    const me = out;
    const had = root.contains(document.activeElement);
    out = null;
    fresh = null;
    place(still ? null : MOVES.back, { me });
    if (!still) shine();
    if (had) recs.get(me)?.hit.focus({ preventScroll: true });
  }
  function pick(id) {
    finish();
    if (!open || !recs.has(id)) return;
    out = id;
    place(MOVES.pick);
    if (typeof count.scrollIntoView === 'function') count.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }); // 很多张：抽出来的在画面外
    if (reducedMotion()) return;
    const r = recs.get(id);
    side = -side;
    animate(r.inner, tilt(side), { duration: 660, easing: 'linear' });
    animate(r.shine, gleam('cubic-bezier(.4,0,.4,1)', 1), { duration: 800, delay: 120, easing: 'linear' });
    shine();
  }
  /** 新加的：从下面上来、停一下，再插进它的位置。 */
  function arrive(id) {
    finish();
    seen = true;
    open = true;
    out = id;
    fresh = id;
    place(MOVES.pick);
    play([[reducedMotion() ? 700 : 1250, () => putBack()]], () => { fresh = null; drawPay(); }, 'fresh');
    if (reducedMotion()) return;
    animate(recs.get(id).inner, each(ease.pull, [{ transform: 'perspective(1000px) translateY(470px) rotateX(16deg) rotate(5deg) scale(.88)', opacity: 0 }, { offset: 0.16, opacity: 1 }, { transform: 'perspective(1000px) translateY(0) rotateX(0) rotate(0) scale(1)', opacity: 1 }]), { duration: 700, easing: 'linear' });
    shine();
  }
  /**
   * 盖章：圆扣跳过去，盖下去那一刻 land()（换字），再自己插回去；done()＝整段完了。被打断、那张没抽着、看不到，都一定各叫一次。
   */
  function stamp(id, { land, done }) {
    finish();
    let landed = false;
    const strike = () => {
      if (landed) return;
      landed = true;
      if (stage) stage.landed = true;
      land();
    };
    const close = () => { try { strike(); } finally { done(); } };
    if (out !== id || away) { close(); return; }
    const quick = reducedMotion();
    const r = recs.get(id);
    play([[quick ? 0 : PRESS, () => { strike(); if (!quick) splat(r); }], [quick ? 900 : 1420, () => putBack()]], close, 'stamp');
    if (!quick) jump(r);
    drawPay();
  }

  /** 切进卡包。第一次：合着停一下再打开；之后：已经开着，卡从里面升起来。第一次回多久以后卡都停好。 */
  function enter() {
    finish();
    here = true;
    away = false;
    out = null;
    fresh = null;
    load();
    dirty = true; // 藏着的时候量不到
    if (cards.size === 0) { place(null); return 0; }
    open = seen;
    place(null, { low: true });
    if (!seen) { greet(); return HOLD + settled(cards.size); }
    void body.offsetWidth;
    place(MOVES.enter);
  }
  const greet = () => { play([[reducedMotion() ? 0 : HOLD, finish]], openUp, 'open'); };

  // ---------- 资料 ----------
  /** sorted＝照到期日排好的卡；add＝刚加的那张（从下面上来）；did／total＝这期还了几张、有到期日的几张。 */
  function paint(sorted, look, { did, total, add = null }) {
    const before = cards.size;
    cards = new Map(sorted.map((c) => [c.id, c]));
    base = [...cards.keys()];
    const first = root.hidden;
    root.hidden = false;
    for (const [id, r] of recs) if (!cards.has(id)) { r.el.remove(); recs.delete(id); views.delete(id); dirty = true; }
    if (out !== null && !cards.has(out)) { out = null; fresh = null; finish(); } // 抽着的被删了
    const born = base.filter((id) => !recs.has(id)); // 新的先插进画面、沉在钱包里
    for (const id of born) recs.set(id, makeBankCard({ onTap: () => { finish(); const c = cards.get(id); if (c) onTap(c, id === out); } }));
    if (add !== null) recs.get(add)?.el.classList.add('is-face'); // 从头就有字，不是上来一半才淡出来
    list.prepend(...born.map((id) => recs.get(id).el));
    for (const id of base) {
      const v = look(cards.get(id), id === base[0]);
      views.set(id, v);
      if (recs.get(id).paint(cards.get(id), v)) dirty = true;
    }
    drawCount(did, total, !first && here && !away);
    if (cards.size === 0) open = false;

    const still = first || !here || away || order.length === 0;
    if (add !== null && cards.has(add) && here && !away) arrive(add);
    else if (cards.size > 0 && before === 0 && here && !open) {
      if (away) { open = true; place(null); } else { place(MOVES.first); greet(); }
    } else {
      if (!still && born.length) {
        for (const id of born) { const to = walletLayout({ n: base.length, ...size }).sunk(base.indexOf(id)); put(recs.get(id).el, to.y, to.s, null); }
        void body.offsetWidth;
      }
      place(still ? null : cards.size === 0 ? MOVES.shut : out !== null ? MOVES.pick : open ? MOVES.back : MOVES.shut, { me: null });
    }
  }
  function drawCount(did, total, move) {
    allPaid = total > 0 && did === total;
    count.classList.toggle('is-none', total === 0);
    if (total === 0) count.setAttribute('aria-hidden', 'true'); else count.removeAttribute('aria-hidden');
    count.setAttribute('aria-label', `这期还了 ${did} 张，一共 ${total} 张`);
    rollTo(num, String(did), { animate: move, duration: 560, easing: ease.rise });
    of.textContent = `/ ${total}`;
    label.textContent = allPaid ? '这期都还完了' : '这期还了';
  }

  // ---------- 图 ----------
  // 空闲时先载；全部解码好才换掉深色的样子（.is-bare）。载不到就用那个，下次进来再试
  const inkPic = h('img', { alt: '' }); // 印章的墨是 css 的遮罩：先载好，第一次盖章才不会空一下
  let loaded = false;
  function load() {
    if (loaded) return;
    loaded = true;
    const all = [...IMAGES.map((k) => [pics[k], `wallet-${k}`]), [inkPic, 'stamp-ink']];
    for (const [el, file] of all) el.setAttribute('src', `./icons/wallet/${file}.webp`);
    Promise.all(all.map(([el]) => (typeof el.decode === 'function' ? el.decode() : null))).then(() => root.classList.remove('is-bare'), () => { loaded = false; });
  }
  if (typeof requestIdleCallback === 'function') requestIdleCallback(load); else setTimeout(load, 1200);

  // ---------- 大小、看不看得到（整个页面寿命只订一次） ----------
  function sized() {
    if (count.clientWidth === 0) {
      if (away || root.hidden) return;
      away = true;
      putBack({ still: true });
      feel();
      return;
    }
    const back = away;
    away = false;
    if ((measure() || back) && !root.hidden) place(null);
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(sized).observe(count);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && stage !== null) putBack({ still: true });
  });

  return {
    el: root, paint, pick, putBack, finish, stamp, enter,
    /** 画到一半丢错：不留半叠，下一次全部重画。 */
    clear() {
      list.replaceChildren();
      recs.clear();
      views.clear();
      cards = new Map();
      base = [];
      order = [];
      out = null;
      fresh = null;
      clearTimeout(tidying);
      finish();
      drawTap();
      drawPay();
    },
    /** 「我还了」的连按闸。 */
    setGate(on) {
      if (on) pay.setAttribute('aria-disabled', 'true'); else pay.removeAttribute('aria-disabled');
    },
    /** 焦点没地方去时：抽着的那张，没有就最前面那张，再没有就钱包。 */
    focus() {
      const r = open && recs.get(out ?? order[order.length - 1]);
      (r ? r.hit : tap).focus({ preventScroll: true });
    },
  };
}
