// Pocket「多久重新算」（v4.9）的画面零件：面板里的一格（标题、说明、错误那行）、三选一＋两个日期。
// 外观照用户看过的图：分段控件＋跟「记一笔」同一种日期格；字照设计 §6 逐字。算法都在 js/pocket-period.js。
import { h } from './dom.js';
import { optionSegmented } from './components.js';
import { icon } from './icons.js';
import { haptic } from '../tg-chrome.js';
import { dayNumber, isValidDateString, shiftDay } from '../dates.js';
import { dayText } from '../pocket-period.js';

const [FIRST_DAY, LAST_DAY] = ['2000-01-01', '2099-12-31']; // 同服务器（pocket_rules 的检查）
const MODES = [{ id: 'none', label: '不重新算' }, { id: 'month', label: '每个月' }, { id: 'custom', label: '自定义' }];

let seq = 0;

/**
 * 面板里的一格：标题、内容（parts）、说明、错误那行。shake＝错了要抖一下的那块；controls＝说明、错误要接给读屏的输入框；live＝说明会变，变了要念。
 * 回 { box, setHint(字), clear(), fail(字, 哪一个输入框) }。
 */
export function formSection({ id, label, hint, parts, shake, controls, live }) {
  const tip = hint && h('p', { class: 'settings-footer', id: `${id}-hint`, 'aria-live': live && 'polite' }, hint);
  const err = h('p', { class: 'field-error', id: `${id}-err`, role: 'alert', hidden: true });
  const box = h('div', { class: 'entry-section' }, h('h3', { class: 'entry-section-label', id: `${id}-label` }, label), parts, tip, err);
  const describe = (el, bad) => {
    const ids = [tip && `${id}-hint`, bad && `${id}-err`].filter(Boolean).join(' ');
    if (ids) el.setAttribute('aria-describedby', ids);
    else el.removeAttribute('aria-describedby');
  };
  for (const el of controls) describe(el);
  return {
    box,
    setHint(text) { if (tip.textContent !== text) tip.textContent = text; },
    clear() {
      err.hidden = true;
      err.textContent = '';
      box.classList.remove('has-error');
      for (const el of controls) { el.removeAttribute('aria-invalid'); describe(el); }
    },
    fail(text, el = controls[0]) {
      err.textContent = text;
      err.hidden = false; // role=alert：读屏会念
      box.classList.add('has-error');
      el.setAttribute('aria-invalid', 'true');
      describe(el, true);
      shake.classList.remove('is-shaking');
      void shake.offsetWidth; // 重新触发动画（减少动态效果时 CSS 不做）
      shake.classList.add('is-shaking');
      setTimeout(() => shake.classList.remove('is-shaking'), 500);
      el.focus({ preventScroll: false });
      haptic('error');
    },
  };
}

const usable = (day) => isValidDateString(day) && day >= FIRST_DAY && day <= LAST_DAY;

/** 开始、结束两个日期。check(after, today) 回 { value: { starts, ends } } 或 { error, at（哪一格）}；after＝开始要晚过这一天，没有就给 ''。 */
function dateRows(id, { starts, ends }, onInput) {
  const make = (key, label, value) => {
    const input = h('input', { class: 'entry-input', id: `${id}-${key}`, type: 'date', min: FIRST_DAY, max: LAST_DAY, on: { input: onInput, change: onInput } });
    input.value = value;
    return { input, row: h('label', { class: 'entry-row', for: `${id}-${key}` }, h('span', { class: 'entry-row-label' }, label), input) };
  };
  const [a, b] = [make('starts', '开始', starts), make('ends', '结束', ends)];
  return {
    card: h('div', { class: 'entry-card entry-list pk-dates' }, a.row, b.row),
    inputs: [a.input, b.input],
    value: () => ({ starts: a.input.value, ends: b.input.value }),
    changed: () => a.input.value !== starts || b.input.value !== ends,
    check(after, today) {
      const value = { starts: a.input.value, ends: b.input.value };
      if (!usable(value.starts)) return { error: '请选择日期', at: a.input };
      if (!usable(value.ends)) return { error: '请选择日期', at: b.input };
      if (value.ends < value.starts) return { error: '结束日期不能早过开始日期', at: b.input };
      return value.starts <= after ? { error: `上一期到 ${dayText(after, today)}，开始日期要在那之后`, at: a.input } : { value };
    },
  };
}

/**
 * 「多久重新算」那一格（给 openForm 的栏位）。rules＝这个 Pocket 现在的规则，keys＝有账的期名（pocketKeys），today＝马来西亚今天；
 * onMode(选法)：一开始和每次换都叫（额度的说明跟着变）。check() 回 { value: { mode, starts?, ends? } }：mode 就是送给服务器的那种。
 */
export function periodField({ rules, keys, today, onMode = () => {} }) {
  const id = `pk-period-${++seq}`;
  const now = rules[rules.length - 1];
  const before = rules[rules.length - 2];
  const was = now ? now.mode : 'none';
  const own = was === 'custom';
  // 结束了、里面有账的那一期会留着：开始日期选在它后面，就是新的一期。服务器不自己判断，画面写哪一句就送哪一种
  const kept = own && now.ends < today && keys.includes(now.starts);

  const dates = dateRows(id, own ? now : { starts: today, ends: shiftDay(today, 6) }, () => { part.clear(); paint(); });
  const seg = optionSegmented({
    options: MODES, value: was, label: '多久重新算',
    onChange: (m) => { part.clear(); paint(); onMode(m); },
  });
  const part = formSection({ id, label: '多久重新算', hint: ' ', parts: [seg.element, dates.card], shake: dates.card, controls: dates.inputs, live: true });

  const mode = () => (seg.value() === 'custom' && kept && dates.value().starts > now.ends ? 'next' : seg.value());
  const hints = {
    none: () => (now ? '一直加上去，以前每一期的也合在一起算' : '一直加上去，不会归零'),
    month: () => '每个月 1 号从头算，没花完的不带过去',
    next: () => '上一期留着，这几天算新的一期',
    custom: () => {
      if ((own ? before : now)?.mode === 'month') return '从开始日期算起，之前的照旧留在原本的月份';
      return !now && keys.length > 0 ? '只算这几天，之前放进来的账也算' : '只算这几天，先买好的机票、酒店也算';
    },
  };
  function paint() {
    dates.card.hidden = seg.value() !== 'custom';
    part.setHint(hints[mode()]());
  }
  // 不能跟前面的自定义期重叠（现在这一期是要改掉的，不用比）
  const after = rules.filter((r) => r.mode === 'custom' && r !== now).map((r) => r.ends).sort().pop() ?? '';

  paint();
  onMode(was);
  return {
    key: 'period', ...part,
    dirty: () => seg.value() !== was || (own && dates.changed()),
    check() {
      if (seg.value() !== 'custom') return { value: { mode: seg.value() } };
      const r = dates.check(after, today);
      return r.error ? r : { value: { mode: mode(), ...r.value } };
    },
  };
}

/** 「开始新的一期」的日期那一格：last＝结束了的那一期，today＝马来西亚今天。先填隔天开始、天数一样。 */
export function nextField(last, today) {
  const id = `pk-period-${++seq}`;
  const starts = shiftDay(last.ends, 1);
  const dates = dateRows(id, { starts, ends: shiftDay(starts, dayNumber(last.ends) - dayNumber(last.starts)) }, () => part.clear());
  const part = formSection({ id, label: '日期', hint: '从头算，之前那一期还翻得到', parts: [dates.card], shake: dates.card, controls: dates.inputs });
  return {
    key: 'period', ...part, dirty: dates.changed,
    check() {
      const r = dates.check(last.ends, today);
      return r.error ? r : { value: { mode: 'next', ...r.value } };
    },
  };
}

/** 明细最上面「‹ 哪一期 ›」（样子同首页换月份）。onStep(-1｜1)；set({ title, sub, prev, next, solo })：到头那颗变淡，solo＝只有一期，两颗都不显示。 */
export function periodBar({ onStep }) {
  const btn = (step, label, name) => h('button', { type: 'button', class: 'month-switch-btn', 'aria-label': label, on: { click: () => onStep(step) } }, icon(name, 22));
  const prev = btn(-1, '上一期', 'chevron-left');
  const next = btn(1, '下一期', 'chevron-right');
  const title = h('h3', { class: 'month-switch-title' });
  const sub = h('p', { class: 'pk-period-sub' });
  const el = h('div', { class: 'month-switch' }, prev, h('div', { class: 'pk-period', 'aria-live': 'polite' }, title, sub), next);
  return {
    el,
    set(v) {
      el.classList.toggle('is-solo', v.solo);
      title.textContent = v.title;
      sub.textContent = v.sub;
      sub.hidden = !v.sub;
      prev.setAttribute('aria-disabled', String(!v.prev));
      next.setAttribute('aria-disabled', String(!v.next));
    },
  };
}
