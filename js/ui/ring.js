// 首页结余卡右下角的圆环（改版 C §5.4、§6.3）：纯函数（显示什么、怎么动、转几度、动画取样）＋ mountRing 元件。
// meterText 也放这里：home.js 会 import ring.js，为了不互相 import，由 home.js 转出（旧的 import 照样能用）。
import { spendMeter, formatPercent } from '../stats.js';
import { h } from './dom.js';
import { animate, cancelAnims, fade, reducedMotion, DUR } from './motion.js';

/**
 * 按上个月收入算时的字（第一批 Task 6d、6g；用户 12-14 定稿：第一批问题第 4 题、r4 新段第 5 项。改字只改这里与测试）。
 * small：圆环中间小字（超支时照旧「超支」）；lead：读屏开头（本月 0「还没有收入」；本月有收入但不到上个月一半
 * 「收入不到上个月一半」，Task 6g）；label：读屏一般那句（<1% 念「不到 1%」）；overLabel：读屏超支那句。
 * 卡上超支那行「支出已超过上月收入」在 home.js 的 overNoteText（两种开头都用同一行）。
 */
const PREV_TEXT = {
  small: '按上月',
  lead: (word, some) => (some ? `${word}收入不到上个月一半` : `${word}还没有收入`),
  label: (lead, big) => `${lead}，按上个月收入算，已花掉${big === '<1%' ? '不到 1%' : ` ${big}`}`,
  overLabel: (lead) => `${lead}，支出已超过上个月收入`,
};

/** 按上月的门槛（第一批 Task 6g，用户 12-14 答第 20 题）：上个月收入不到 RM 100（10000 仙）就不按上月，照以前算。 */
const RING_PREV_MIN = 10000;

/** 比例线文案（输入 spendMeter 的结果）。word：「本月」或「11 月」（v3.8：读屏在别的月份不再念「本月」）。 */
export function meterText(m, word = '本月') {
  if (m.state === 'none') return `${word}还没有收入`;
  if (m.state === 'over') return '支出已超过收入';
  return `已花掉收入的 ${m.pct}%`;
}

/**
 * 圆环要显示的内容。单位 sen；word 同 meterText。
 * mode：ratio 一般、over 超支、zero 收入 0（含整个月没记账）、hidden 隐藏金额。
 * fill：圆环填满比例 0–1（一般是实际比例，不四舍五入；超支 1；收入 0 与隐藏 0）。
 * big／small：圆环中间的大字与小字。label：圆环的读屏句子。
 * 一般：大字用 formatPercent（<1%、99% 规则），读屏跟画面同一个字串，<1% 念「不到 1%」（用户 2026-12-02 同意）。
 * 超支：大字是实际百分比，整数先乘再除再四舍五入，最少 101%，超过 999% 写「999%+」。
 * 隐藏：一般／超支／收入 0 三种完全一样，不带任何数字，也看不出是哪一种。
 * prevIncome（第一批 Task 6d、6g，圆环眼睛设计一）：上个月收入，只有首页看本月时才传。
 * 上个月收入 ≥ RING_PREV_MIN（RM 100）而且本月收入 × 2 < 上个月收入（本月 0 也算；用户 12-14 答第 6、20 题）→
 * 改用上个月收入当分母（百分比、超支、999%+ 规则照旧），多一个 base: 'prev'，小字、读屏换成「按上月」那几句；
 * 刚好一半不算，上个月刚好 RM 100 算。本月收入不是数字（undefined、NaN）照旧当 0：条件写成「不是（本月 × 2 ≥ 上月）」，
 * NaN 比大小一律 false，所以会按上月、念「还没有收入」。
 * 其他情况（本月收入有上个月一半以上、上个月不到 RM 100、隐藏）回传跟原本一模一样，不加任何栏位（旧测试 deepEqual 整个物件）。
 */
export function ringView(income, expense, hidden, word = '本月', prevIncome = 0) {
  if (hidden) return { mode: 'hidden', fill: 0, big: '••%', small: '已花', label: '花费比例已隐藏' };
  if (prevIncome >= RING_PREV_MIN && !(income * 2 >= prevIncome)) {
    const v = ringView(prevIncome, expense, false, word);   // 用上个月收入照一般规则算（不会是 zero）
    const lead = PREV_TEXT.lead(word, income > 0);
    return v.mode === 'over'
      ? { ...v, base: 'prev', label: PREV_TEXT.overLabel(lead) }
      : { ...v, small: PREV_TEXT.small, base: 'prev', label: PREV_TEXT.label(lead, v.big) };
  }
  const m = spendMeter(income, expense);
  if (m.state === 'none') return { mode: 'zero', fill: 0, big: '—', small: '还没收入', label: meterText(m, word) };
  if (m.state === 'over') {
    const p = Math.max(101, Math.round(expense * 100 / income));
    return { mode: 'over', fill: 1, big: p > 999 ? '999%+' : `${p}%`, small: '超支', label: meterText(m, word) };
  }
  const fill = expense / income;
  const big = formatPercent(fill);
  return { mode: 'ratio', fill, big, small: '已花', label: big === '<1%' ? '已花掉收入的不到 1%' : `已花掉收入的 ${big}` };
}

/**
 * 圆环怎么动：none 不动（直接画最终值）、from0 从空转到目前值、fromOld 从上一次的值转过去。
 * 规则照顺序：隐藏 → none；第一次画、月份变了（moved：换月份、存好后跳月、被上限拉回、撤销后跳月）、
 * 进页面（enter）→ from0；背景回来（wake）、载入更多（more）→ none；
 * 其他（资料变动 data；reason 是 month 但月份没变，例如换月 100ms 空档先进了资料、换完又画一次）
 * mode 与 fill 都没变 → none（卡片会连画两次），变了 → fromOld。换月份只看 moved（设计 §6.3「月份只要变了就算」），
 * 不看 reason month：不然空档那种情况圆环会从 0 转两次（Task 18 C2）。
 * 眼睛切换不经过这里，直接不动。prev／next：{ mode, fill }（ringView 的结果），第一次画时 prev 是 null。
 */
export function ringAnimMode({ first, reason, moved, hidden, prev, next }) {
  if (hidden) return 'none';
  if (first || moved || reason === 'enter') return 'from0';
  if (reason === 'wake' || reason === 'more') return 'none';
  if (prev && prev.mode === next.mode && prev.fill === next.fill) return 'none';
  return 'fromOld';
}

/** 两个半圆窗口要转的角度（deg）：一半以内只转右窗；超过一半右窗转满 180、左窗转剩下的。不夹范围：呼叫端保证 fill 在 0–1。 */
export function ringAngles(fill) {
  return { right: Math.min(fill, 0.5) * 360, left: Math.max(fill - 0.5, 0) * 360 };
}

/** 圆环动画的取样：从 from 到 to 的 fill 值，easeOutQuart，共 n+1 格；头尾精确等于 from／to（WAAPI 用 linear 播）。 */
export function ringFrames(from, to, n = 40) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(from + (to - from) * (1 - (1 - i / n) ** 4));
  out[n] = to;
  return out;
}

// ---------- 元件（结构与手感照样品 v3：docs/redesign-c/proto/c-sample-v3.html） ----------
const OVER_FADE = 300;                              // 超支红层交叉淡入淡出：DUR.ring 的前 300ms（设计 §5.4）
const TEXT_DUR = 420, TEXT_DELAY = 160;             // 中间字淡入上移（样品 v3）
const EASE_TEXT = 'cubic-bezier(0.23, 1, 0.32, 1)';

/** 某个 fill 时五个旋转层的角度（deg）：两个窗口转 ringAngles；窗口里的圆环反向补正（窗口＋圆环＝总角度，渐变跟着圆头）；圆头转总角度。 */
function spinAngles(fill) {
  const t = fill * 360;
  const { right, left } = ringAngles(fill);
  return { rotR: right, conR: t - right, rotL: left, conL: t - left, head: t };
}

/** 两个 ringView 结果画出来是否一模一样（mode、fill、中间两段字、读屏句子）。 */
const sameView = (a, b) => !!a && a.mode === b.mode && a.fill === b.fill && a.big === b.big && a.small === b.small && a.label === b.label;

/**
 * 圆环元件。size／stroke：px；variant：'home'（首页结余卡）或 'stats'（统计分类卡的小圆环）。
 * center（可选，统计小圆环）：放在中间的元素（分类图示）。有 center：圆环只是装饰，整个 aria-hidden、不写大小字、
 * 不设 role／aria-label（读屏念列上的名称、百分比、金额）；view 只要 { mode, fill }。没有 center：首页那样 role=img＋读屏句子。
 * 回传 { el, set(view, { anim, dur, delay }) }：view 是 ringView 的结果；anim 是 ringAnimMode 的结果（none／from0／fromOld）；
 * dur／delay（ms，可选）：转圈时长与延后（预设 DUR.ring／0；统计小圆环照样品一个接一个延后），中间字、红层跟着延后。
 * 只用 transform 转：渐变只写在 CSS，set 时设一次 --rg-a（目前角度）固定渐变范围，动画中只转窗口。
 * 状态 class 只有两个：is-empty（fill 为 0：一般 0%、收入 0、隐藏都一样）、is-over（超支）。
 * 超支是另一层整圈红：跟一般层之间用 opacity 交叉淡入淡出；一般层同时转到满格。
 * fromOld 从上一次 set 的值转（还没有旧值就从 0）；动画中又 set：从上一次的目标值接着转。减少动态效果：直接最终值、中间字淡入。
 * none 且画面跟上一次一模一样：什么都不做（正在播的动画照播）；画面不同（例如眼睛切换）就取消动画、直接定格。
 */
export function mountRing({ size, stroke, variant, center = null }) {
  const half = (side) => {
    const con = h('span', { class: 'rg-con' });
    const rot = h('span', { class: 'rg-rot' }, h('span', { class: 'rg-win' }, con));
    return { el: h('span', { class: `rg-half ${side}` }, rot), rot, con };
  };
  const r = half('r'), l = half('l');
  const dot = h('i');   // 起点圆头的颜色（cap 只管淡入）
  const cap = h('span', { class: 'rg-dot rg-cap' }, dot);
  const head = h('span', { class: 'rg-head' }, h('span', { class: 'rg-dot' }));
  const fillLayer = h('span', { class: 'rg-fill' }, r.el, l.el, cap, head);
  const over = h('span', { class: 'rg-over' }, h('span', { class: 'rg-dot' }));
  const big = h('b'), small = h('small');
  const mid = h('span', { class: 'rg-mid', 'aria-hidden': 'true' }, center || [big, small]);
  const a11y = center ? { 'aria-hidden': 'true' } : { role: 'img' };
  const el = h('span', { class: `rg rg-${variant} is-empty`, ...a11y }, h('span', { class: 'rg-track' }), fillLayer, over, mid);
  el.style.setProperty('--rg-s', `${size}px`);
  el.style.setProperty('--rg-w', `${stroke}px`);
  const spin = { rotR: r.rot, conR: r.con, rotL: l.rot, conL: l.con, head };
  let last = null;   // 上一次 set 的 view

  function set(view, { anim = 'none', dur = DUR.ring, delay = 0 } = {}) {
    // 同一个画面再 set none（卡片会连画两次：先卡片、再列表，设计 §5.4）：不动，让正在播的动画播完
    if (anim === 'none' && sameView(last, view)) return;
    cancelAnims(el, { id: 'ring', subtree: true });
    const prev = anim === 'fromOld' ? last : null;   // from0、还没有旧值的 fromOld：都从空圈开始
    last = view;
    const from = prev ? prev.fill : 0;
    const to = view.fill;
    const isOver = view.mode === 'over';
    const wasOver = prev ? prev.mode === 'over' : false;
    const textChanged = !prev || prev.big !== view.big || prev.small !== view.small;

    if (!center) {
      el.setAttribute('aria-label', view.label);
      big.textContent = view.big;
      small.textContent = view.small;
    }
    el.classList.toggle('is-empty', to === 0);
    el.classList.toggle('is-over', isOver);
    el.style.setProperty('--rg-a', `${to * 360}deg`);
    // 渐变至少铺 100 度（app.css .rg-con）：不到的，起点圆头要往 --ring-to 走多少才跟尾巴同色
    const tint = (deg) => Math.max(0, 1 - deg / Math.max(100, to * 360));
    el.style.setProperty('--rg-k', String(tint(to * 360)));
    const end = spinAngles(to);
    for (const k of Object.keys(spin)) spin[k].style.transform = `rotate(${end[k]}deg)`;

    if (anim === 'none') return;
    if (reducedMotion()) {
      if (textChanged) fade(mid, 'in', { id: 'ring' });
      return;
    }
    // fill 0 时一般层整个藏起来（is-empty），没有东西可转
    if (to > 0 && from !== to) {
      const frames = ringFrames(from, to, 40).map(spinAngles);
      const opt = { duration: dur, delay, easing: 'linear', id: 'ring' };
      for (const k of Object.keys(spin)) animate(spin[k], frames.map((a) => ({ transform: `rotate(${a[k]}deg)` })), opt);
      animate(dot, frames.map((a) => ({ backgroundPosition: `0 ${tint(a.head) * 100}%` })), opt);
      // 起点圆点：从空圈转出来时，起点颜色要等转到后段才是 --ring-from，所以后段才淡入
      if (from === 0) animate(cap, [{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], opt);
    }
    if (wasOver !== isOver) {
      const opt = { duration: OVER_FADE, delay, easing: 'ease', id: 'ring' };
      animate(over, isOver ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], opt);
      // 红层在上面：淡入期间一般层先留着（两层都半透明会露出底圈），淡完才由 .is-over 藏起来
      if (isOver) animate(fillLayer, [{ opacity: 1 }, { opacity: 1 }], opt);
    }
    if (textChanged) {
      animate(mid, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
        { duration: TEXT_DUR, delay: delay + TEXT_DELAY, easing: EASE_TEXT, id: 'ring' });
    }
  }

  return { el, set };
}
