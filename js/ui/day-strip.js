// 首页账单上面的「选哪一天」：一排日子（有小点＝那天有记账）＋右边日历钮（用手机自己的日历挑别的日期）。用户 2026-12-22 选样子 2。
import { h } from './dom.js';
import { icon } from './icons.js';
import { reducedMotion } from './motion.js';
import { formatDay, formatDayHeader, isValidDateString, monthOf, shiftDay, shiftMonth } from '../dates.js';

const MIN_DATE = '2000-01-01';   // 桌面用键盘打年份时，打到一半的「0202 年」不算

/**
 * 那排日子有哪几天（纯函数）：1 号到月底，但不超过最晚能选的那天 last（今天和最晚一笔账里比较晚的，跟 › 的上限一样）；
 * 正在看的 day 更晚（刚删掉未来的那笔）就画到它。这个月的月初往前补满 7 天，1 号那天才点得到「昨天」。
 */
export function stripDays({ month, today, day, last }) {
  const week = shiftDay(today, -6);
  let d = `${month}-01`;
  if (month === monthOf(today) && week < d) d = week;
  const end = shiftDay(`${shiftMonth(month, 1)}-01`, -1);
  const most = day > last ? day : last;
  const to = most < end ? most : end;
  const out = [];
  for (; d <= to; d = shiftDay(d, 1)) out.push(d);
  return out;
}

/**
 * mountDayStrip({ onPick }) → { element, set({ month, today, day, last, have }) }
 * day：正在看的那天（null＝没有选中的）；have：有记账的日期 Set。onPick(日期)：点一格、或在日历里选了一天。
 */
export function mountDayStrip({ onPick }) {
  let tiles = [];     // [{ date, el, top }]
  let shown = null;   // 选中的那天
  let last = '';
  const strip = h('div', { class: 'day-strip', role: 'group', 'aria-label': '选哪一天' });
  const input = h('input', { type: 'date', min: MIN_DATE, 'aria-label': '选别的日期' });
  const element = h('div', { class: 'day-bar' }, strip, h('div', { class: 'day-cal pressable' }, icon('calendar', 22), input));

  input.addEventListener('change', () => {
    const v = input.value;
    if (isValidDateString(v) && v >= MIN_DATE) onPick(v > last ? last : v);   // 有些手机的日历不挡 max
    else if (!v) input.value = shown ?? '';   // 日历里按了清除：写回正在看的那天（太早的不写回：键盘打年份会被打断）
  });

  // 只淡真的被切掉的那一格（用户 2026-12-22）：字切掉越多淡得越宽，最多淡到那一格的边，不碰旁边完整的。
  // 只切到格子的空白不算；选中的那格有底色，切到底色就算
  function edges() {
    const from = strip.scrollLeft;
    const to = from + strip.clientWidth;
    let l = 0;
    let r = 0;
    for (const { date, el, top } of tiles) {
      const a = el.offsetLeft;
      const b = a + el.offsetWidth;
      const pad = date === shown ? 1 : (el.offsetWidth - top.offsetWidth) / 2;   // 1：位置四舍五入的误差（Safari）
      const fade = (seen, gone) => Math.round(Math.max(0, Math.min(seen, (gone - pad) * 4)));
      if (a < from && b > from) l = fade(b - from, from - a);
      if (a < to && b > to) r = fade(to - a, b - to);
    }
    strip.style.setProperty('--cut-l', `${l}px`);
    strip.style.setProperty('--cut-r', `${r}px`);
  }
  strip.addEventListener('scroll', edges, { passive: true });

  // 选中的那天捲到中间（只捲这一排，不动整页）；首页藏着时宽度是 0，等 ResizeObserver 说有宽度了再捲
  function center(behavior) {
    if (!strip.clientWidth) return;
    const t = tiles.find((x) => x.date === shown);
    strip.scrollTo({ left: t ? t.el.offsetLeft - (strip.clientWidth - t.el.offsetWidth) / 2 : strip.scrollWidth, behavior: reducedMotion() ? 'auto' : behavior });
    edges();
  }
  if (globalThis.ResizeObserver) new ResizeObserver(() => center('auto')).observe(strip);

  function tile(date) {
    const top = h('span', { class: 'day-tile-top' });
    const el = h('button', { type: 'button', class: 'day-tile pressable', on: { click: () => onPick(date) } },
      top, h('span', { class: 'day-tile-num' }, String(Number(date.slice(8)))));
    strip.append(el);
    return { date, el, top };
  }

  function set(s) {
    const days = stripDays(s);
    const hadFocus = strip.contains(document.activeElement);
    // 第一天变了才整排重建；其他只在尾巴加减：手指按着的格子被换掉，Safari 不会给 click
    const rebuilt = !tiles.length || tiles[0].date !== days[0];
    if (rebuilt) { tiles = []; strip.replaceChildren(); }
    while (tiles.length > days.length) tiles.pop().el.remove();
    while (tiles.length < days.length) tiles.push(tile(days[tiles.length]));
    for (const t of tiles) {
      const name = formatDayHeader(t.date, s.today);
      const top = name.split(' ').pop();   // 「今天」「昨天」，其他是最后的「周二」
      const has = s.have.has(t.date);
      if (t.top.textContent !== top) t.top.textContent = top;
      const full = name === top ? `${name}，${formatDay(t.date, s.today)}` : name;   // 今天、昨天也念几号
      t.el.setAttribute('aria-label', has ? `${full}，有记账` : full);
      t.el.setAttribute('aria-pressed', t.date === s.day ? 'true' : 'false');
      t.el.classList.toggle('has-tx', has);
    }
    const moved = s.day !== shown;
    shown = s.day;
    last = s.last;
    // 真的变了才写：重写会打断还在打的数字，开着的日历也不该被动到
    if (input.getAttribute('max') !== last) input.setAttribute('max', last);
    if (input.value !== (shown ?? '')) input.value = shown ?? '';
    if (rebuilt && hadFocus) (tiles.find((t) => t.date === shown) ?? tiles[tiles.length - 1]).el.focus({ preventScroll: true });
    if (rebuilt || moved) center(rebuilt ? 'auto' : 'smooth');
    else edges();
  }
  return { element, set };
}
