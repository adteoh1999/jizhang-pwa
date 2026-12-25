// 首页「2 笔等你决定」（v5.1 设计 §8，小圆扣排队）：付款通知要他按的那几笔。按掉一笔就滚走一颗，跳进首页的大圆扣。样子、动作在 css/app.css 的 .pay-bar。
import { h } from './dom.js';
import { icon } from './icons.js';
import { formatRM } from '../money.js';
import { drawBot } from './bot.js';
import { isIdle, onDepthChange, whenIdle } from './nav.js';
import { animate, cancelAnims, reducedMotion, EASE_OUT } from './motion.js';

const MOST = 3;       // 最多排几颗
const SETTLE = 460;   // 那一条放大完、新的弹出来以后才开始跳
const LIVELY = 15000; // 3 轮 × 4.8 秒，最后一颗晚 0.48 秒。改 LIVELY、REST、wait 时，scripts/radius-audit/screens.mjs 的 PAY_STUB 一起改
const HOP = 700;
const REST = 12000 - HOP;
const ROLL = 680;
const LAND = 600;     // 滚走的那颗碰到大圆扣
const NEXT = 180;     // 好几颗接着滚，隔多久

/** 滚到尖角下面、跳进大圆扣。dx、dy：离大圆扣中心多远。每一格的写法一样（位置、大小、角度），浏览器才会真的一路转过去。 */
function rollFrames(dx, dy) {
  const at = (x, y, sx, sy, deg) => `translate(${x}px, ${y}px) scale(${sx}, ${sy}) rotate(${deg}deg)`;
  const run = dx - 21;
  const deg = Math.round((run / 330) * 600); // 440 宽滚 330、转 600 度
  return [
    { offset: 0, transform: at(0, 0, 1, 1, 0), opacity: 1, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' },
    { offset: 0.14, transform: at(-5, 0, 1.08, 0.9, -14), easing: 'cubic-bezier(0.45, 0, 0.75, 0.6)' },
    { offset: 0.68, transform: at(run, 0, 1, 1, deg), opacity: 1, easing: 'cubic-bezier(0.2, 0.6, 0.4, 1)' },
    { offset: 0.9, opacity: 1 },
    { offset: 1, transform: at(dx, dy, 0.52, 0.52, deg + 100), opacity: 0 },
  ];
}
const middle = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
// dx：整排正在滑，它要在自己的位置弹出来，不跟着滑
const pop = (el, dx = 0) => animate(el, [{ transform: `translateX(${dx}px) scale(0.2)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 400, easing: 'cubic-bezier(0.3, 1.6, 0.5, 1)' });
function slide(el, dx) {
  if (dx) animate(el, [{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 300, easing: EASE_OUT, id: 'pay-shift' });
}

/**
 * below：它下面那块（账单），跟着上移、下移。big：首页的大圆扣。onToggle(on)：出现、收起时叫。onLand()：滚走的那颗跳进大圆扣时叫。
 * 回 { el, mask(yes), sync(), busy() }。mask：眼睛关着，不写金额。sync：大圆扣放回来了，照清单更新。
 * busy：有小圆扣正在滚、或马上要滚（大圆扣等它跳进来才笑）。
 * 面板开着、大圆扣不在的时候画面先不变，回来才照差了几笔滚走几颗。
 */
export function mountPayBar({ asks, below, big, onOpen, onToggle, onLand }) {
  const text = h('span', { class: 'pay-bar-text' });
  const amt = h('span', { class: 'pay-bar-amt' });
  const line = h('span', { class: 'pay-bar-line' }, text, amt);
  const minis = h('span', { class: 'pay-minis', 'aria-hidden': 'true' });
  const bar = h('button', { type: 'button', class: 'pay-bar', on: { click: () => { if (asks.list().length) onOpen(); } } }, // 最后一颗还在滚：没有要决定的了
    h('i', { class: 'pay-bar-tail', 'aria-hidden': 'true' }), minis, line, icon('chevron-right', 20));
  const el = h('div', { class: 'pay-slot is-off' }, bar);
  let ids = [];       // 画面上是哪几笔
  let n = 0;          // 画面上写几笔
  let only = null;    // 刚好一笔时是哪一笔
  let hidden = false;
  let seen = typeof IntersectionObserver !== 'function';
  let fresh = true;   // 下次可以动的时候连着动 3 轮
  let beat = 0;       // 动作的计时器（等着动、正在动）
  let turn = 0;
  const rolls = new Set(); // 滚走要用的计时器；空的＝没有在滚

  const shown = () => !el.classList.contains('is-off');
  const away = () => !isIdle() || big.classList.contains('is-away');
  const onScreen = () => seen && !document.hidden && !el.closest('[hidden]') && !reducedMotion();
  const gone = () => { const now = asks.list().map((a) => a.id); return ids.filter((id) => !now.includes(id)); };

  function write() {
    if (n) { // 全部按完了：字留着，收进去时才不会先空一块
      text.textContent = `${n} 笔等你决定`;
      amt.textContent = n === 1 && only && !hidden ? formatRM(only.amount_minor, { sign: only.kind === 'income' ? 'always' : 'none' }) : '';
    } else if (hidden) amt.textContent = '';
  }
  // 放不下：金额自己先换行看不到（样式），再来小圆扣缩小、只留 1 颗
  function fit() {
    for (const size of [[false, false], [true, false], [true, true]]) {
      el.classList.toggle('is-small', size[0]);
      el.classList.toggle('is-one', size[1]);
      el.setAttribute('data-n', size[1] ? 1 : minis.children.length);
      if (text.offsetWidth <= line.clientWidth) return;
    }
  }
  /** 照 n 写字、把小圆扣补齐、还在滑的停掉（看到的位置要先量好）；回新补的那几颗。 */
  function fill() {
    const want = Math.min(n, MOST);
    const made = [];
    for (const x of [minis, line, text, amt]) cancelAnims(x, { id: 'pay-shift' });
    write();
    while (minis.children.length > want) minis.children[want].remove();
    while (minis.children.length < want) {
      const m = h('span', { class: 'bot pay-mini' });
      drawBot(m);
      minis.append(m);
      made.push(m);
    }
    fit();
    return made;
  }

  function toggle(on) {
    if (on === shown()) return;
    const from = below.getBoundingClientRect().top; // 还在滑的话是看到的位置
    cancelAnims(below, { id: 'pay-bar' });
    el.classList.toggle('is-off', !on);
    const dy = from - below.getBoundingClientRect().top;
    if (dy && !reducedMotion()) animate(below, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 460, easing: EASE_OUT, id: 'pay-bar' });
    onToggle(on);
  }

  /** 直接变成清单现在的样子；多了的弹出来。 */
  function draw() {
    const list = asks.list();
    if (list.some((a) => !ids.includes(a.id))) fresh = true;
    const from = text.getBoundingClientRect().left;
    ids = list.map((a) => a.id);
    n = list.length;
    if (n) {
      only = list[0];
      const made = fill();
      if (shown() && onScreen()) {
        made.forEach((x) => pop(x));
        slide(line, from - text.getBoundingClientRect().left); // 整格滑：只滑字的话，左边会被这一格裁掉
      }
    }
    toggle(n > 0);
    go();
  }

  const later = (fn, ms) => { const t = setTimeout(() => { rolls.delete(t); fn(); }, ms); rolls.add(t); };
  function rollOne() {
    const [m, next] = minis.children;
    const at = middle(m);
    const to = middle(big);
    const box = bar.getBoundingClientRect();
    const from = [next && middle(next).x, text.getBoundingClientRect().left];
    m.classList.add('is-roll');
    m.style.left = `${at.x - box.left - m.offsetWidth / 2}px`;
    m.style.top = `${at.y - box.top - m.offsetWidth / 2}px`;
    bar.append(m);
    n -= 1;
    if (n) {
      const made = fill();
      const dx = from[0] ? from[0] - middle(next).x : 0;
      if (!from[0]) made.push(next); // 只留 1 颗的时候它本来藏着
      slide(minis, dx);
      const dt = from[1] - text.getBoundingClientRect().left;
      slide(text, dt);
      slide(amt, dt); // 金额一起：字才不会压到它
      made.forEach((x) => pop(x, -dx));
    }
    animate(m, rollFrames(to.x - at.x, to.y - at.y), { duration: ROLL, easing: 'linear', fill: 'forwards' }); // 播完马上拿掉
    later(onLand, LAND);
    later(() => { m.remove(); if (!rolls.size) sync(); }, ROLL); // 最后一颗进去了：照最新的清单接着做
  }
  function sync() {
    if (rolls.size || away()) return; // 滚完了、面板关了会再来
    const out = gone();
    if (!out.length || !onScreen()) { draw(); return; }
    still();
    const list = asks.list();
    only = list.length === 1 ? list[0] : null;
    ids = ids.filter((id) => !out.includes(id));
    rollOne();
    for (let i = 1; i < out.length; i += 1) later(rollOne, i * NEXT);
  }

  const wait = (fn, ms) => { beat = setTimeout(() => { beat = 0; fn(); }, ms); };
  function still() {
    clearTimeout(beat);
    beat = 0;
    const lively = el.classList.contains('is-lively');
    if (!lively && !el.classList.contains('is-beat')) return;
    const inner = '.bot-body, .bot-eyes';
    const parts = [el, ...minis.children, ...minis.querySelectorAll(inner), ...(lively ? big.querySelectorAll(inner) : [])];
    const now = parts.map((x) => getComputedStyle(x).transform);
    el.classList.remove('is-lively', 'is-beat');
    big.classList.remove('is-watch');
    for (const m of minis.children) m.classList.remove('is-hop');
    parts.forEach((x, i) => { // 动到一半：从看到的样子回正
      if (now[i] !== 'none') animate(x, [{ transform: now[i] }, { transform: x.style.transform || 'none' }], { duration: 180, easing: EASE_OUT });
    });
  }
  function rest() {
    wait(() => {
      turn = (turn + 1) % Number(el.getAttribute('data-n'));
      minis.children[turn].classList.add('is-hop');
      el.classList.add('is-beat');
      wait(() => { still(); rest(); }, HOP);
    }, REST);
  }
  function go() {
    if (!n || rolls.size || away() || !onScreen()) { still(); return; }
    if (!fresh) { if (!beat) rest(); return; }
    still();
    wait(() => {
      fresh = false; // 真的动了才算：还没动就被盖住，关掉以后再来
      el.classList.add('is-lively');
      big.classList.add('is-watch');
      wait(() => { still(); rest(); }, LIVELY);
    }, SETTLE);
  }
  /** 打开面板、滑出画面、App 去背景：停下来；滚到一半的直接变成最后的样子。 */
  function halt() {
    if (rolls.size) {
      rolls.forEach(clearTimeout);
      rolls.clear();
      for (const m of bar.querySelectorAll('.is-roll')) m.remove();
      draw();
    }
    still();
  }

  asks.subscribe(sync);
  onDepthChange((d) => {
    if (d) halt();
    else queueMicrotask(() => whenIdle(sync)); // 晚一步：面板的退场这时才登记好
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) halt(); else { fresh = true; sync(); } });
  if (!seen) {
    const eye = new IntersectionObserver((list) => {
      for (const { target, isIntersecting } of list) {
        if (target === bar) seen = isIntersecting;
        else if (!isIntersecting) fresh = true; // 整个首页都看不到＝切去别的分页：回来再动 3 轮
      }
      if (seen) sync(); else halt();
    });
    eye.observe(bar);
    eye.observe(below.closest('.home-body'));
  }
  if (typeof ResizeObserver === 'function') { // 转向、改字的大小
    const size = new ResizeObserver(fit);
    size.observe(bar);
    size.observe(text);
  }
  return { el, mask(yes) { hidden = yes; write(); if (!shown()) sync(); }, sync, busy: () => rolls.size > 0 || (onScreen() && gone().length > 0) };
}
