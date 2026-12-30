// AI 记账的圆扣（v5.0）。长相、动作、毫秒数照设计档 bot.html（样式在 css/app.css 的 .bot）；大小只改 --s。
import { h } from './dom.js';
import { reducedMotion } from './motion.js';

export function svg(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}

let made = 0; // 渐变的编号：同一页有好几颗，不能重复

/** 只画，不会自己动（首页「2 笔等你决定」的小圆扣也用这个）。回两只眼睛那一层。 */
export function drawBot(el) {
  const id = `bot-g${made += 1}`;
  const stop = (offset, color) => svg('stop', { offset, 'stop-color': color });
  const eye = () => h('span', { class: 'bot-eye' }, h('span', { class: 'bot-open' }),
    svg('svg', { class: 'bot-smile', viewBox: '0 0 20 13' }, svg('path', { d: 'M2.6 10.2C4.4 5 7 2.8 10 2.8s5.6 2.2 7.4 7.4' })));
  const eyes = h('span', { class: 'bot-eyes' }, h('span', { class: 'bot-scan' }, eye(), eye()));
  el.append(
    h('span', { class: 'bot-shadow', 'aria-hidden': 'true' }),
    h('span', { class: 'bot-body', 'aria-hidden': 'true' },
      svg('svg', { class: 'bot-skin', viewBox: '0 0 100 100' },
        svg('defs', {}, svg('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, stop(0, '#43433D'), stop(0.42, '#2A2A28'), stop(1, '#1A1A18'))),
        svg('circle', { class: 'bot-edge', cx: 50, cy: 50, r: 49, fill: `url(#${id})` }),
        svg('circle', { cx: 50, cy: 50, r: 42.5, fill: 'none', stroke: '#fff', 'stroke-opacity': 0.12, 'stroke-width': 1.6 }),
        svg('path', { d: 'M28 13.5a43 43 0 0 1 40-1.6', fill: 'none', stroke: '#fff', 'stroke-opacity': 0.3, 'stroke-width': 2.6, 'stroke-linecap': 'round' })),
      eyes),
    h('span', { class: 'bot-coin', 'aria-hidden': 'true' },
      svg('svg', { viewBox: '0 0 20 20' }, svg('circle', { cx: 10, cy: 10, r: 8.8 }),
        svg('path', { d: 'M12.6 7.6c-.4-1-1.3-1.6-2.6-1.6-1.5 0-2.6.7-2.6 1.9 0 2.7 5.3 1.2 5.3 4.1 0 1.3-1.1 2.1-2.7 2.1-1.5 0-2.5-.7-2.8-1.9M10 4.6v10.8' }))));
  return eyes;
}

/**
 * el：空的元素，class 要有 bot。start() 才会自己眨眼；不用了要 stop()，不然计时器、监听留着。
 * think() 不会自己停，要叫 idle()、huh()、happy()、smile() 或 wink()。look(x, y)：眼睛平常看哪（占眼睛那一格的百分比），看旁边、做完表情都回到这里。
 * ask(true)：歪着头、往下看着要问他的那张卡（v5.1），照样会眨眼；ask(false) 回正。
 */
export function createBot(el) {
  const eyes = drawBot(el);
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
    smile({ stay = false } = {}) { idle(); mood('smile'); if (!stay) later(idle, 1900); }, // stay：一直笑到叫 idle()
    tap() { el.classList.add('is-press'); later(() => el.classList.remove('is-press'), 130); },
    think() { idle(); mood('think'); },
    huh() { idle(); mood('huh'); later(idle, 1900); },
    happy() { // 硬币掉进去 → 跳一下 → 微笑
      const calm = reducedMotion();
      idle();
      aim(0, 0);
      if (!calm) {
        void el.offsetWidth; // 连着两次：动画要从头播
        el.classList.add('is-happy');
        later(() => el.classList.remove('is-happy'), 760);
      }
      later(() => mood('smile'), calm ? 0 : 330);
      later(idle, 2100);
    },
  };
}
