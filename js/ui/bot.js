// AI 记账的圆扣（v5.0）。长相、动作、毫秒数照设计档 bot.html（样式在 css/app.css 的 .bot）；大小只改 --s。
import { h } from './dom.js';
import { reducedMotion } from './motion.js';

export function svg(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}

let made = 0; // 渐变的编号：一颗四个、同一页有好几颗，不能重复

/** 那枚硬币的线条（Pocket 分摊「给了」也用）；大小、颜色各自的 css 管。 */
export const coinSvg = () => svg('svg', { viewBox: '0 0 20 20' }, svg('circle', { cx: 10, cy: 10, r: 8.8 }),
  svg('path', { d: 'M12.6 7.6c-.4-1-1.3-1.6-2.6-1.6-1.5 0-2.6.7-2.6 1.9 0 2.7 5.3 1.2 5.3 4.1 0 1.3-1.1 2.1-2.7 2.1-1.5 0-2.5-.7-2.8-1.9M10 4.6v10.8' }));
const drawCoin = () => h('span', { class: 'bot-coin', 'aria-hidden': 'true' }, coinSvg());

/** 只画，不会自己动（首页「2 笔等你决定」的小圆扣也用这个）。coins：身上备几枚硬币。回两只眼睛那一层。 */
export function drawBot(el, coins = 1) {
  const defs = svg('defs', {});
  /** 加一个渐变，回 url(#…)。stops：[位置, 颜色, 透明度]。 */
  const paint = (tag, at, stops) => {
    const id = `bot-g${made += 1}`;
    defs.append(svg(tag, { id, ...at }, ...stops.map(([offset, color, alpha]) => svg('stop', { offset, 'stop-color': color, ...(alpha === undefined ? {} : { 'stop-opacity': alpha }) }))));
    return `url(#${id})`;
  };
  const down = { x1: 0, y1: 0, x2: 0, y2: 1 };
  const ball = paint('radialGradient', { cx: 0.36, cy: 0.2, r: 0.95 }, [[0, '#5A5A52'], [0.3, '#36362F'], [0.7, '#1F1F1D'], [1, '#121211']]);
  const rim = paint('linearGradient', { x1: 0, y1: 0, x2: 1, y2: 1 }, [[0, '#DFF6F8', 0.75], [0.34, '#fff', 0.06], [0.7, '#fff', 0.04], [1, '#E7FE54', 0.6]]);
  const face = paint('linearGradient', down, [[0, '#2B2B28'], [1, '#151514']]);
  const shine = paint('linearGradient', down, [[0, '#fff', 0.34], [1, '#fff', 0]]);
  const eye = () => h('span', { class: 'bot-eye' }, h('span', { class: 'bot-open' }),
    svg('svg', { class: 'bot-smile', viewBox: '0 0 20 13' }, svg('path', { d: 'M2.6 10.2C4.4 5 7 2.8 10 2.8s5.6 2.2 7.4 7.4' })));
  const eyes = h('span', { class: 'bot-eyes' }, h('span', { class: 'bot-scan' }, eye(), eye()));
  el.append(
    h('span', { class: 'bot-shadow', 'aria-hidden': 'true' }),
    h('span', { class: 'bot-body', 'aria-hidden': 'true' },
      svg('svg', { class: 'bot-skin', viewBox: '0 0 100 100' },
        defs,
        svg('circle', { class: 'bot-edge', cx: 50, cy: 50, r: 49, fill: ball }),
        svg('circle', { cx: 50, cy: 50, r: 48, fill: 'none', stroke: rim, 'stroke-width': 1.6 }),
        svg('circle', { cx: 50, cy: 50, r: 41.5, fill: face }),
        svg('circle', { cx: 50, cy: 50, r: 41.5, fill: 'none', stroke: '#fff', 'stroke-opacity': 0.09, 'stroke-width': 1.2 }),
        svg('path', { d: 'M17.5 38a35.5 35.5 0 0 1 60-13.5c-8 5.5-15 8-27 8.5-12 .4-22 1-33 5z', fill: shine, opacity: 0.5 })),
      eyes),
    ...Array.from({ length: coins }, drawCoin));
  return eyes;
}

/**
 * el：空的元素，class 要有 bot。start() 才会自己眨眼；不用了要 stop()，不然计时器、监听留着。
 * think() 不会自己停，要叫 idle()、huh()、happy()、smile() 或 wink()。look(x, y)：眼睛平常看哪（占眼睛那一格的百分比），看旁边、做完表情都回到这里。
 * happy(几笔)：一笔掉一枚硬币（要先说 coins 备几枚）；没给就是平常的一枚。
 * ask(true)：歪着头、往下看着要问他的那张卡（v5.1），照样会眨眼；ask(false) 回正。
 */
export function createBot(el, { coins = 1 } = {}) {
  const eyes = drawBot(el, coins);
  const coinEls = el.querySelectorAll('.bot-coin');
  if (coins > 1) coinEls.forEach((c, i) => { c.style.animationDelay = `${i * 15 / 100}s`; });
  const timers = new Set(); // 正在做的动作；换动作一起清掉，不然上一个的「回平常」会打断下一个
  let life = 0;             // 下一次眨眼
  let on = false;
  let seen = true;
  let gaze = [0, 0];
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };
  const aim = (x, y) => { eyes.style.transform = `translate(${x}%, ${y}%)`; };
  const busy = () => el.hasAttribute('data-mood');

  function idle() {
    timers.forEach(clearTimeout);
    timers.clear();
    el.classList.remove('is-blink', 'is-press', 'is-happy');
    el.removeAttribute('data-mood');
    aim(...gaze);
  }
  function mood(m) { aim(0, 0); el.setAttribute('data-mood', m); }
  function look(x, y) { gaze = [x, y]; if (!busy()) aim(x, y); }
  function glance(x, y, ms) { aim(x, y); later(() => { if (!busy()) aim(...gaze); }, ms); }
  function blink() { el.classList.add('is-blink'); later(() => el.classList.remove('is-blink'), 125); }

  function next() {
    clearTimeout(life);
    if (!on || !seen || document.hidden || reducedMotion()) return;
    life = setTimeout(() => {
      if (!busy()) {
        const r = Math.random();
        if (r < 0.26) glance(r < 0.13 ? -11 : 11, 0, 900);
        else { blink(); if (r > 0.8) later(blink, 300); }
      }
      next();
    }, 2600 + Math.random() * 3200);
  }
  const io = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((list) => { seen = list[list.length - 1].isIntersecting; next(); }) : null;

  function stop({ still = false } = {}) { // still：页面正在滑走，只停下来、样子不变
    on = false;
    if (io) io.disconnect();
    document.removeEventListener('visibilitychange', next);
    clearTimeout(life);
    gaze = [0, 0];
    if (still) { timers.forEach(clearTimeout); timers.clear(); } else idle();
  }
  return {
    start() {
      stop();
      on = true;
      if (io) io.observe(el);
      document.addEventListener('visibilitychange', next);
      next();
    },
    stop, idle, look,
    lookAt(clientX, clientY) {
      if (!on || !seen || busy() || reducedMotion()) return;
      const b = el.getBoundingClientRect();
      const dx = clientX - (b.left + b.width / 2);
      const dy = clientY - (b.top + b.height / 2);
      const r = Math.hypot(dx, dy) || 1;
      glance((dx / r) * 14, (dy / r) * 18, 760);
    },
    ask(yes) { el.classList.toggle('is-ask', yes); look(0, yes ? 11 : 0); },
    wink(times) { idle(); if (reducedMotion()) return; blink(); if (times > 1) later(blink, 260); },
    smile({ stay = false, ms = 1900 } = {}) { idle(); mood('smile'); if (!stay) later(idle, ms); }, // stay：一直笑到叫 idle()
    tap() { el.classList.add('is-press'); later(() => el.classList.remove('is-press'), 130); },
    think() { idle(); mood('think'); },
    huh() { idle(); mood('huh'); later(idle, 1900); },
    happy(count) { // 硬币掉进去 → 跳一下 → 微笑
      const calm = reducedMotion();
      const n = Math.min(count ?? 1, coins);
      const more = count ? 150 * n : 0; // 照 sizes.json：每多一枚晚 0.15 秒
      idle();
      aim(0, 0);
      coinEls.forEach((c, i) => { c.hidden = i >= n; });
      if (count) el.style.setProperty('--hop', `${100 + 140 * n}ms`); else el.style.removeProperty('--hop');
      if (!calm) {
        void el.offsetWidth; // 连着两次：动画要从头播
        el.classList.add('is-happy');
        later(() => el.classList.remove('is-happy'), count ? 720 + 140 * n : 760);
      }
      later(() => mood('smile'), calm ? 0 : count ? 300 + more : 330);
      later(idle, count ? 2300 + more : 2100);
    },
  };
}
