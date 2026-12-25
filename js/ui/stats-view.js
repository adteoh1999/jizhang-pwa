// 统计页（改版 C）：月份切换器、柠檬摘要卡（收入｜支出｜结余，一行三格）、支出／收入切换、图（每天｜每月，spend-chart.js）、
// 青色分类卡（每列：小圆环包分类图示 → 名称＋百分比 → 金额；圆环只是装饰，读屏念列上的字）。
// 选中的类型只存在记忆体（切换分页时保留）；月份用与首页共用的 viewMonth（v3.8，用户 2026-12-01 选 A：两页连动）。
import { h } from './dom.js';
import { icon, rowIconAttr } from './icons.js';
import { kindSegmented } from './components.js';
import { mountSpendChart } from './spend-chart.js';
import { summarizeMonth, byCategory, formatPercent, summaryIsLong, monthEmptyText } from '../stats.js';
import { formatRM, rmParts } from '../money.js';
import { shiftMonth, todayLocal } from '../dates.js';
import { fade } from './motion.js';
import { mountMonthSwitch, createMonthSlide } from './month-switch.js';
import { mountRing } from './ring.js';
import { visibleTargets, playStagger } from './stagger.js';
import { attachSpotlight } from './spotlight.js';

// 小圆环进场照样品 v3（用户在 iPhone 试过）：视窗里看得到的前 8 个从 0 转，每个 760ms，
// 一个接一个延后 80＋min(i, 6)×55ms（分类很多时不要等太久）；看不到的直接画好
const RING_PLAY_MAX = 8, RING_DUR = 760, RING_DELAY = 80, RING_STEP = 55, RING_STEP_CAP = 6;

/** 分类列的小圆环要不要转：rows 照画面顺序 [{ el（整列）, ring, view }]，量当下的位置（视窗 0..innerHeight）。 */
export function playRings(rows) {
  const items = rows.map((r) => { const b = r.el.getBoundingClientRect(); return { el: r, top: b.top, bottom: b.bottom }; });
  const show = visibleTargets(items, 0, window.innerHeight, RING_PLAY_MAX);
  for (const r of rows) {
    const i = show.indexOf(r);
    if (i < 0) r.ring.set(r.view, { anim: 'none' });
    else r.ring.set(r.view, { anim: 'from0', dur: RING_DUR, delay: RING_DELAY + Math.min(i, RING_STEP_CAP) * RING_STEP });
  }
}

/**
 * 分类卡错开进场的对象（设计 §6.4）：这个月这一类没记录（rows 空）→ 只排那句空白提示 emptyEl；
 * 否则照当下位置量每一列（分类最多二三十列），回视窗（0..innerHeight）里看得到的前 10 列的元素。
 * 要在 playRings 之后、playStagger 之前叫：错开进场一开始就把列往下移 12px，先量才准。
 */
export function staggerTargets(rows, emptyEl) {
  if (rows.length === 0) return [emptyEl];
  const items = rows.map((r) => { const b = r.el.getBoundingClientRect(); return { el: r.el, top: b.top, bottom: b.bottom }; });
  return visibleTargets(items, 0, window.innerHeight);
}

export function mountStats(root, store, { viewMonth, onSeeDay }) {
  let kind = 'expense';
  let lastMonth = null;   // 上次画的月份（进入统计页时判断要不要先重画）

  // ---------- 月份切换器（v3.8 起与首页共用 month-switch.js） ----------
  const switcher = mountMonthSwitch({
    onPrev: () => goMonth(-1),
    // 在点击当下用最新的上限判断（连点不会冲过头，审核 I-4）
    onNext: () => { const { month, max } = viewMonth.resolve(store.transactions()); if (month < max) goMonth(1); },
  });

  // ---------- 摘要：柠檬卡（跟首页结余卡同一套柠檬卡规则），一行三格（金额上万或窄屏改三行） ----------
  // 看得到的金额拆成「符号＋小 RM＋数字」（aria-hidden），读屏读 .sr-only 的完整金额
  // is-income 目前没有样式（柠檬卡上收入跟支出、结余同色，都是卡片墨色字 --card-ink），留着当语意标记
  const incomeEl = h('span', { class: 'stats-sum-v is-income', 'aria-hidden': 'true' });
  const expenseEl = h('span', { class: 'stats-sum-v', 'aria-hidden': 'true' });
  const balanceEl = h('span', { class: 'stats-sum-v', 'aria-hidden': 'true' });
  const incomeSr = h('span', { class: 'sr-only' });
  const expenseSr = h('span', { class: 'sr-only' });
  const balanceSr = h('span', { class: 'sr-only' });
  const cell = (label, el, sr) => h('div', { class: 'stats-sum-item' },
    h('span', { class: 'stats-sum-k' }, label), el, sr);
  const summary = h('section', { class: 'stats-summary' },
    cell('收入', incomeEl, incomeSr), cell('支出', expenseEl, expenseSr), cell('结余', balanceEl, balanceSr));
  // 柠檬卡按压与 spotlight（Task 19）：建骨架时挂一次、不放进 render；摘要卡上没有要排除的按钮、也没有后叠
  attachSpotlight(summary);
  function setMoney(el, sr, minor, sign) {
    const p = rmParts(minor, { sign });
    el.replaceChildren(p.sign, h('small', {}, 'RM'), p.num);
    sr.textContent = formatRM(minor, { sign });
  }

  // ---------- 支出 / 收入 ----------
  const seg = kindSegmented({ value: kind, onChange: (k) => setKind(k) });
  function setKind(k) {
    if (k === kind) return;
    kind = k;
    paintChart('pop');
    render();
    fade(list, 'in');   // 分类列整块淡入（列表或空状态那句）
    fade(drawerEmpty, 'in');
    playRings(catRows);
  }

  const list = h('ul', { class: 'stats-group', role: 'list' });
  const drawerTotal = h('span', { class: 'home-drawer-count' }); // 整个月该类合计（可能含今天之后的记录）
  const drawerEmpty = h('p', { class: 'stats-empty' });           // 这个月这一类没有记录时的一句
  const drawer = h('section', { class: 'stats-drawer', 'aria-labelledby': 'stats-drawer-title' },
    h('div', { class: 'home-drawer-head' },
      h('h2', { class: 'home-drawer-title', id: 'stats-drawer-title' }, '分类'), drawerTotal),
    list, drawerEmpty);
  const chart = mountSpendChart({ onMonth: (m) => goToMonth(m), onSeeDay, below: drawer });
  // 月份列以下的内容；换月份时只有分类列（list）淡出再错开进场，摘要、切换、图、合计、空白提示那句留在原地
  const body = h('div', { class: 'stats-body' }, summary, h('div', { class: 'stats-segs' }, seg.element, chart.switcher), chart.card, drawer);
  root.replaceChildren(switcher.element, body);

  let catRows = [];   // 目前画着的分类列 [{ el, ring, view }]（playRings 用）
  // 一列：小圆环（占比，aria-hidden）包分类图示 → 名称＋百分比 → 金额（看得到的拆小 RM、aria-hidden；读屏读 sr-only 完整金额）
  function catRow(r) {
    const cat = store.categoryById(r.category_id);
    const name = cat ? cat.name : '未分类';
    const iconAttr = rowIconAttr(cat); // null → 灰色（已删除 / 未分类）
    const view = { mode: 'ratio', fill: r.ratio };
    const ring = mountRing({ size: 50, stroke: 4.5, variant: 'stats', center: icon(cat ? cat.icon : 'other', 20) });
    if (!iconAttr) ring.el.classList.add('is-muted');
    ring.set(view, { anim: 'none' });   // 先画好；要不要从 0 转由 playRings 决定
    const amt = rmParts(r.total, { sign: 'none' });
    // data-icon 挂在列上（B 改版后单色、无样式作用；保留给日后恢复分类色）
    const el = h('li', { class: 'stats-row', 'data-icon': iconAttr },
      ring.el,
      h('span', { class: 'stats-row-text' },
        h('span', { class: 'stats-row-name' }, name),
        h('span', { class: 'stats-row-pct' }, formatPercent(r.ratio))),
      h('span', { class: 'stats-row-amount', 'aria-hidden': 'true' }, h('small', {}, 'RM'), amt.num),
      h('span', { class: 'sr-only' }, formatRM(r.total, { sign: 'none' })));
    return { el, ring, view };
  }

  /** how：'pop'＝他换了月份或收支，播动效；没给＝直接换成新的数字。 */
  function paintChart(how) {
    const all = store.transactions();
    const { month, max } = viewMonth.resolve(all);
    chart.update({ txs: all, month, max, kind, today: todayLocal() }, how);
  }

  function render() {
    const all = store.transactions();
    // 跨月：原本看着本月 → 跟到新的本月；超过上限（本月与最晚记录月份取大）→ 拉回
    const { month, max } = viewMonth.resolve(all);
    lastMonth = month;
    const titleText = switcher.set(month, month >= max);
    summary.setAttribute('aria-label', `收支摘要，${titleText}`);

    const s = summarizeMonth(all, month);
    setMoney(incomeEl, incomeSr, s.income, 'none');
    setMoney(expenseEl, expenseSr, s.expense, 'none');
    setMoney(balanceEl, balanceSr, s.balance, 'negative');
    summary.classList.toggle('is-long', summaryIsLong([s.income, s.expense, s.balance]));

    seg.set(kind);

    paintChart();
    // 这一类从来没记录 → 分类区整个藏起来；这个月这一类没记录（byCategory 没有列）→ 分类区照样显示，写一句定稿字
    const rows = byCategory(all, month, kind);
    drawer.hidden = !all.some((t) => t.kind === kind);
    drawerEmpty.hidden = rows.length > 0;
    drawerEmpty.textContent = monthEmptyText(kind);
    drawerTotal.hidden = rows.length === 0;   // 没记录时下面那句已经说了，不再写「共 RM 0.00」
    drawerTotal.textContent = `共 ${formatRM(rows.reduce((sum, r) => sum + r.total, 0), { sign: 'none' })}`;
    catRows = rows.map(catRow);
    list.replaceChildren(...catRows.map((c) => c.el));
  }

  store.subscribe(render);
  viewMonth.subscribe((m, src) => { if (src !== 'stats') render(); });   // 首页改了月份 → 背景照新月份重画（不播动画）
  viewMonth.subscribe((m, src, back) => { if (back) chart.toDay(); });   // 离开超过 10 分钟再回来（home.js）；要排在上面那句后面：用的是刚重画的资料
  const onWake = () => { if (document.visibilityState === 'visible') render(); };
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('pageshow', onWake);

  render();

  // 换月份（设计 §6.4）：标题立刻变；分类列淡出后在这里换资料 → 回到不透明 → 新列画好后小圆环从 0 转 →
  // 看得到的列错开进场（先让圆环量位置：错开进场一开始就把列往下移 12px）。淡出与保险计时在 month-switch.js
  function swapMonth() {
    render();
    monthSlide.reveal();
    playRings(catRows);
    playStagger(staggerTargets(catRows, drawerEmpty));
  }
  const monthSlide = createMonthSlide(list, swapMonth);
  function goMonth(delta) {
    goToMonth(shiftMonth(viewMonth.get(), delta));
  }
  // ‹ › 与点「每月」的柱子都走这里：设月份（来源 stats，首页跟着变；统计页自己的订阅会略过，所以要自己淡出重画）、
  // 标题和图马上更新、分类列淡出换资料。点到正在看的月份不做事；隔几个月也一样（不再分方向）
  function goToMonth(next) {
    const from = viewMonth.get();
    if (next === from) return;
    viewMonth.set(next, 'stats');
    const { month, max } = viewMonth.resolve(store.transactions());
    switcher.set(month, month >= max);
    paintChart('pop');
    monthSlide.slide();
  }

  // 进入统计页（app.js 切分页时呼叫）：图进场、看得到的小圆环从 0 转、看得到的分类列错开进场（§6.4）。
  // 资料更新、别页改月份、背景回来只重画、不播。月份过期（例如 App 开着跨过午夜、首页已跟到新月份）就先重画（审核 Minor 1）；
  // 同一个月里过了一夜也要让图换成新的今天
  function enter() {
    if (viewMonth.resolve(store.transactions()).month !== lastMonth) render();
    paintChart();
    chart.enter();
    playRings(catRows);
    playStagger(staggerTargets(catRows, drawerEmpty));
  }
  return { enter };
}
