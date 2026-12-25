// 统计页的图：花钱日历（每天）＋每个月一根柱子（每月）。用户 2026-12-25 选定；算法在 js/spend-chart.js，长相在 css/app.css 的 .sc-*。
// - 格子、柱子一开始就建好，之后只换内容：同步进来焦点不会掉，过渡才接得上。
// - 圆扣只有一颗，一直在会左右滑的那层里；看每天时那层不收手指，圆扣的位置加上它滑到哪。
// - 看不到（这一页藏着）时宽度是 0：先写字，等看得到了再排位置。
import { h } from './dom.js';
import { icon } from './icons.js';
import { optionSegmented } from './components.js';
import { createBot } from './bot.js';
import { showToast } from './toast.js';
import { animate, cancelAnims, fade, reducedMotion, EASE_STAGGER } from './motion.js';
import { haptic } from '../tg-chrome.js';
import { formatRM, rmParts } from '../money.js';
import { dayNumber, shiftMonth } from '../dates.js';
import {
  monthBars, monthDays, dayLevel, pickDay, fitAmount, chartGeo, barHeights, rollSpot, dayLine, monthLine, dayLabel, barLabel,
} from '../spend-chart.js';

const BOT = 48;                 // 圆扣画多大（日历里缩成 22）
const DAY_BOT = 22 / BOT;
const BUSY = 1000;              // 一次动效最久多少毫秒：第 7 根柱子晚 360 才开始长、长 580
const SLIDE = 'sc-slide';
const POP = 'sc-pop';
const px = (n) => `${Math.round(n * 1000) / 1000}px`;
const move = (x, y) => `translate(${px(x)}, ${px(y)})`;
const rootSize = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 17;

// 圆扣的三种跳：每一格都写齐上下、角度、大小，浏览器才会真的转一圈
const at = (y, deg, sx, sy, rest) => ({ transform: `translateY(${y}px) rotate(${deg}deg) scale(${sx}, ${sy})`, ...rest });
const UP = 'cubic-bezier(0.2, 0.65, 0.4, 1)';
const DOWN = 'cubic-bezier(0.6, 0, 0.8, 0.35)';
const HOPS = {
  day: (side) => [520, [at(0, 0, 1, 1), at(-12, 10 * side, 1, 1, { offset: 0.4 }), at(0, 0, 1.15, 0.8, { offset: 0.78 }), at(0, 0, 1, 1)]],
  month: () => [600, [at(0, 0, 1, 1, { easing: UP }), at(-22, 0, 0.95, 1.06, { offset: 0.36, easing: DOWN }), at(0, 0, 1.09, 0.88, { offset: 0.72 }), at(0, 0, 0.98, 1.03, { offset: 0.87 }), at(0, 0, 1, 1)]],
  flip: () => [660, [at(0, 0, 1, 1, { easing: 'cubic-bezier(0.2, 0.6, 0.4, 1)' }), at(-34, 170, 0.96, 1.05, { offset: 0.38, easing: 'cubic-bezier(0.5, 0, 0.8, 0.45)' }), at(0, 360, 1.1, 0.86, { offset: 0.72 }), at(0, 360, 0.98, 1.03, { offset: 0.87 }), at(0, 360, 1, 1)]],
};

/**
 * mountSpendChart({ onMonth, onSeeDay, below }) → { switcher（每天｜每月）, card, update(data, how), enter(), toDay() }
 * data：{ txs, month 正在看的月份, max 最晚能看的月份, kind, today }；how：'pop'＝他换了月份或收支（播动效），没给＝直接换成新的数字。
 * onMonth(month)：点了别的月份；onSeeDay(日期)：「看这天」；below：图下面那块，高度变了一起滑过去。
 */
export function mountSpendChart({ onMonth, onSeeDay, below }) {
  let view = 'day';
  let data = null;
  let picked = null;     // 每天：选中的日期
  let month = null;      // 算好的：monthDays、monthBars
  let bars = [];
  let geo = null;
  let width = 0;
  let root = 17;
  let entered = false;
  let busy = 0;          // 动效播到什么时候：之前来的新数字不关过渡，让它自己走到新的位置
  let late = 0;
  let side = 1;

  const switcher = optionSegmented({
    options: [{ id: 'day', label: '每天' }, { id: 'month', label: '每月' }], value: view, onChange: show, label: '看每天或每月',
  });
  const left = h('span');
  const right = h('span');
  const sum = h('span', { class: 'sc-amt', 'aria-hidden': 'true' });
  const sumSr = h('span', { class: 'sr-only' });
  const see = h('button', { type: 'button', class: 'sc-see', on: { click: () => onSeeDay(picked) } }, '看这天', icon('chevron-right', 16));
  const cells = Array.from({ length: 31 }, (_, i) => {
    const amt = h('b');
    return { amt, el: h('button', { type: 'button', class: 'sc-day', on: { click: () => tapDay(i) } }, h('span', {}, String(i + 1)), amt) };
  });
  const tile = h('span', { class: 'sc-tile', 'aria-hidden': 'true' });
  const grid = h('div', { class: 'sc-grid', role: 'group' }, tile, cells.map((c) => c.el));
  const days = h('div', { class: 'sc-days' },
    h('div', { class: 'sc-week', 'aria-hidden': 'true' }, [...'日一二三四五六'].map((d) => h('span', {}, d))), grid);
  const pills = Array.from({ length: 12 }, (_, i) => {
    const fil = h('span', { class: 'sc-fil' }, h('span', { class: 'sc-q' }), h('span', { class: 'sc-k' }));
    const trk = h('span', { class: 'sc-trk' }, fil);
    const name = h('span', { class: 'sc-bar-m' });
    const amt = h('span', { class: 'sc-bar-v' });
    return { fil, trk, name, amt, el: h('button', { type: 'button', class: 'sc-bar', on: { click: () => tapMonth(i) } }, trk, name, amt) };
  });
  const barsEl = h('div', { class: 'sc-bars', role: 'group' }, pills.map((p) => p.el));
  const botEl = h('span', { class: 'bot' });
  const size = h('span', { class: 'sc-size' }, botEl);
  const hop = h('span', { class: 'sc-hop' }, size);
  const y = h('span', { class: 'sc-y' }, hop);
  const x = h('span', { class: 'sc-x', 'aria-hidden': 'true' }, y);
  const strip = h('div', { class: 'sc-strip' }, h('div', { class: 'sc-lane' }, barsEl, x));
  const roll = h('div', { class: 'sc-roll' }, strip);
  const body = h('div', { class: 'sc-body' }, days, roll);
  const card = h('section', { class: 'sc-card', 'aria-label': '统计图' },
    h('div', { class: 'sc-head' }, h('div', { class: 'sc-line' }, left, right), h('div', { class: 'sc-sum' }, sum, sumSr, see)), body);
  const bot = createBot(botEl);

  // ---------- 小工具 ----------
  /** 直接换成结果，不要过渡。 */
  function jump(el, fn) {
    el.classList.add('sc-still');
    fn();
    void el.offsetWidth;
    el.classList.remove('sc-still');
  }
  const quiet = (fn) => (Date.now() < busy ? fn() : jump(card, fn));
  /** 他按的：要播动效；下面那块从原来的位置滑过来。 */
  function lively(fn) {
    busy = Date.now() + BUSY;
    const from = below.getBoundingClientRect().top;
    cancelAnims(below, { id: SLIDE });
    fn();
    const dy = from - below.getBoundingClientRect().top;
    if (Math.abs(dy) >= 1 && !reducedMotion()) {
      animate(below, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 360, easing: EASE_STAGGER, id: SLIDE });
    }
  }
  const fadeEdge = () => roll.style.setProperty('--fade', px(Math.min(34, roll.scrollLeft)));   // 滑到最左边就没有更早的了：不淡
  roll.addEventListener('scroll', () => {
    fadeEdge();
    if (view === 'day') place();   // 滑到一半按「每天」：那层停下来之前还会动一点，圆扣补上
  }, { passive: true });
  const nowBar = () => bars.findIndex((b) => b.month === data.month && !b.next);

  // ---------- 画 ----------
  function compute() {
    const { txs, kind, max, today } = data;
    month = monthDays(txs, data.month, kind, today);
    bars = monthBars(txs, kind, max);
    while (bars.length < 6) bars.push({ month: shiftMonth(bars[bars.length - 1].month, 1), total: 0, next: true });
  }

  function write() {
    const { kind, today } = data;
    const day = view === 'day' ? month.days.find((d) => d.date === picked) : null;
    card.classList.toggle('is-month', view === 'month');
    card.classList.toggle('is-many', bars.length > 6);
    left.textContent = day ? dayLine(day, kind, today) : monthLine(month, data.month, kind);
    right.textContent = kind === 'expense' && month.avg ? `平均一天 ${formatRM(Math.round(month.avg), { sign: 'none' })}` : '';
    const total = day ? day.total : month.total;
    const { num } = rmParts(total, { sign: 'none' });
    sum.replaceChildren(h('small', {}, 'RM'), num.slice(0, -3), h('i', {}, num.slice(-3)));
    sumSr.textContent = formatRM(total, { sign: 'none' });
    see.classList.toggle('is-gone', !day);

    const word = kind === 'expense' ? '支出' : '收入';
    grid.setAttribute('aria-label', `每天的${word}`);
    barsEl.setAttribute('aria-label', `每月的${word}`);
    cells.forEach(({ el }, i) => {
      const d = month.days[i];
      el.hidden = !d;
      if (!d) return;
      el.className = d.count ? `sc-day lv${dayLevel(d.total, month.avg)}` : 'sc-day';
      el.disabled = d.future && !d.any;   // 先记好的未来的账：点得到
      el.setAttribute('aria-pressed', String(d.date === picked));
      el.setAttribute('aria-label', dayLabel(d, kind, today));
    });
    const now = nowBar();
    pills.forEach(({ el, name }, i) => {
      const b = bars[i];
      el.hidden = !b;
      if (!b) return;
      el.className = `sc-bar${b.next ? ' is-next' : b.total ? '' : ' is-zero'}`;
      el.setAttribute('aria-pressed', String(i === now));
      el.setAttribute('aria-disabled', String(!!b.next));   // 还按得到：会说「1 月还没到」
      el.setAttribute('aria-label', barLabel(b, kind, today));
      name.textContent = `${Number(b.month.slice(5))} 月`;
    });
  }

  /** 照宽度排位置。回：圆扣是不是从看得到的地方换到新的地方（要跳一下）。 */
  function place() {
    if (!width) return false;
    const { days: list } = month;
    const lead = (dayNumber(list[0].date) + 4) % 7;   // 1970-01-01 是星期四
    geo = chartGeo(width, root, Math.ceil((lead + list.length) / 7), bars.length);
    const { k, cw, colStep, rowStep, gridY, pill, step } = geo;
    card.style.setProperty('--k', String(k));
    card.style.setProperty('--ch', px(geo.ch));
    card.style.setProperty('--step', px(step));
    card.style.setProperty('--pill', px(pill));
    card.style.setProperty('--label', px(geo.label));
    body.style.height = px(view === 'day' ? geo.dayH : geo.monthH);
    strip.style.width = px(geo.inner + 36);

    sum.style.fontSize = '';
    const base = Math.min(root * 1.8824, 44);
    if (sum.scrollWidth > sum.clientWidth) sum.style.fontSize = px(Math.floor((base * sum.clientWidth) / sum.scrollWidth));

    const write1 = (el, minor, room) => {
      const fit = minor === null ? { text: '', size: 0 } : fitAmount(minor, room, 13.5 * k);
      el.textContent = fit ? fit.text : '';
      el.style.fontSize = fit && fit.size ? px(fit.size) : '';
    };
    cells[0].el.style.gridColumnStart = String(lead + 1);
    list.forEach((d, i) => write1(cells[i].amt, d.count ? d.total : null, cw));
    const spot = picked === null ? -1 : list.findIndex((d) => d.date === picked) + lead;
    const col = spot % 7;
    const row = Math.floor(spot / 7);
    const seat = (el, fn) => { if (el.classList.contains('is-gone')) jump(el, fn); else fn(); };   // 刚出现的：直接放好，不从旧的地方滑过来
    if (spot >= 0) seat(tile, () => { tile.style.transform = move(col * colStep, row * rowStep); });
    tile.classList.toggle('is-gone', spot < 0);

    const hs = barHeights(bars, data.month, geo);
    const first = Math.max(0, Math.ceil((roll.scrollLeft - 27) / step));   // 看得到的第一根先长
    bars.forEach((b, i) => {
      const { el, fil, amt } = pills[i];
      el.style.left = px(geo.center(i) - step / 2);
      el.style.setProperty('--h', px(hs[i]));
      fil.style.transform = `translateY(${px(view === 'day' ? geo.pillH : geo.pillH - hs[i])})`;
      fil.style.transitionDelay = view === 'day' ? '' : `${Math.max(0, i - first) * 60}ms`;
      write1(amt, b.next ? null : b.total, step - 4);
    });

    const bar = nowBar();
    const goal = view === 'day'
      ? spot >= 0 && [col * colStep + geo.botX + roll.scrollLeft, gridY + row * rowStep + 2, DAY_BOT]
      : bar >= 0 && [geo.center(bar), geo.barY + geo.pillH - hs[bar] + pill / 2, pill / BOT];
    const was = !x.classList.contains('is-gone');
    if (goal) seat(x, () => {
      x.style.transform = `translateX(${px(goal[0] - BOT / 2)})`;
      y.style.transform = `translateY(${px(goal[1] - BOT / 2)})`;
      size.style.transform = `scale(${Math.round(goal[2] * 1000) / 1000})`;
    });
    x.classList.toggle('is-gone', !goal);
    return was && !!goal;
  }

  function draw() { write(); return place(); }

  // ---------- 动效 ----------
  function jumpUp(kind) {
    cancelAnims(hop, { id: POP });
    hop.style.transformOrigin = kind === 'flip' ? '50% 50%' : '';
    if (reducedMotion()) return;
    side = -side;
    const [duration, frames] = HOPS[kind](side);
    animate(hop, frames, { duration, easing: 'ease', id: POP });
  }
  /** 选中的那根压一下再弹回来。 */
  function press() {
    const bar = nowBar();
    if (bar < 0 || reducedMotion()) return;
    animate(pills[bar].trk, [{ transform: 'scale(1, 1)' }, { transform: 'scale(1.07, 0.955)', offset: 0.32 }, { transform: 'scale(1, 1)' }],
      { duration: 500, delay: 140, easing: 'cubic-bezier(0.3, 1.6, 0.5, 1)', id: POP });
  }
  /** 黑块（all：刚进来，连圆扣，马上不见）等日子弹得差不多了才出现。 */
  function wait(ms, all) {
    if (reducedMotion()) return;
    clearTimeout(late);
    if (all) jump(card, () => card.setAttribute('data-wait', 'all'));
    else card.setAttribute('data-wait', 'tile');
    late = setTimeout(reveal, ms);
  }
  function reveal() {
    clearTimeout(late);
    if (!card.hasAttribute('data-wait')) return;
    jump(days, () => card.removeAttribute('data-wait'));
    if (!reducedMotion() && !tile.classList.contains('is-gone')) fade(tile, 'in', { duration: 160, id: POP });
  }
  function popDays(gap) {
    if (reducedMotion()) return;
    month.days.forEach((_, i) => {
      cancelAnims(cells[i].el, { id: POP });
      animate(cells[i].el, [{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'none' }],
        { duration: 460, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.1)', delay: i * gap, id: POP });
    });
  }

  // ---------- 他按的 ----------
  function tapDay(i) {
    const { date } = month.days[i];
    reveal();
    if (date === picked) return;
    picked = date;
    haptic('selection');
    lively(() => { if (draw()) jumpUp('day'); });
  }
  function tapMonth(i) {
    const b = bars[i];
    if (b.next) showToast(`${Number(b.month.slice(5))} 月还没到`);
    else if (b.month !== data.month) { haptic('selection'); onMonth(b.month); }
  }
  /** 会滑的那层停在哪：选中的那根要看得到。 */
  const spotFor = (from) => rollSpot(geo, nowBar(), width, from);
  function show(id) {
    if (id === view) return;
    reveal();
    lively(() => {
      // 看每天时把那层换到选中的月份看得到的地方：圆扣跟着换，画面上不动，再从那天飞出去
      if (id === 'month' && width) jump(x, () => { roll.scrollLeft = spotFor(roll.scrollLeft); place(); });
      view = id;
      const flew = draw();
      if (flew) jumpUp('flip');
      if (id === 'month') press();
      else { popDays(10); wait(325); }
    });
  }

  function reset() {
    view = 'day';
    switcher.set(view);
    picked = pickDay(month, { ...data, keep: null });
  }
  function update(next, how) {
    const old = data;
    data = next;
    compute();
    const moved = !old || next.month !== old.month;
    const turned = old && next.kind !== old.kind;
    const newDay = old && next.today !== old.today;
    if (moved || turned || picked === null) picked = pickDay(month, { ...next, keep: moved ? null : picked });
    if (newDay) reset();   // 隔天回来：回每天、今天
    if (how !== 'pop' || !width) { quiet(draw); return; }
    reveal();
    lively(() => {
      const flew = draw();
      if (view === 'day') {
        popDays(10);
        wait(325);
        if (flew) jumpUp('day');
        return;
      }
      if (moved) {
        const to = spotFor(roll.scrollLeft);
        if (to !== roll.scrollLeft) roll.scrollTo({ left: to, behavior: reducedMotion() ? 'auto' : 'smooth' });
      }
      if (flew) jumpUp('month');
      press();
    });
  }

  // ---------- 看得到了 ----------
  /** 量宽度、排好位置（不播）。month 那层从最右边（最新的）开始。 */
  function measure() {
    width = body.clientWidth;
    root = rootSize();
    if (!width) return;
    jump(card, () => {
      place();
      roll.scrollLeft = spotFor(Infinity);
      place();
    });
    fadeEdge();
  }
  function enter() {
    measure();
    bot.start();
    if (!width) return;
    busy = Date.now() + BUSY;
    if (view === 'day') {
      popDays(entered ? 10 : 20);
      wait(entered ? 325 : 900, true);
    } else {
      if (!reducedMotion()) {
        pills.forEach(({ fil }, i) => {
          if (!bars[i]) return;
          cancelAnims(fil, { id: POP });
          animate(fil, [{ transform: `translateY(${geo.pillH}px)` }, { transform: fil.style.transform }],
            { duration: 580, easing: 'cubic-bezier(0.25, 1.35, 0.4, 1)', delay: parseFloat(fil.style.transitionDelay), id: POP });
        });
      }
      wait(420, true);
    }
    entered = true;
  }
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => { if (body.clientWidth !== width || (width && rootSize() !== root)) measure(); }).observe(card);   // 整张卡：只改字级时宽度不变，是上面那块变高
  }

  return {
    switcher: switcher.element,
    card,
    update,
    enter,
    /** 离开超过 10 分钟再回来：回每天、今天（跟首页回今天同一个时机）。 */
    toDay() { reveal(); reset(); quiet(draw); },
  };
}
