// 统计页：月份切换器（后面挂淡蓝光晕）、摘要玻璃卡（一行三格）、黑色胶囊支出/收入切换、每月面积图（改版 C）、
// 分类占比抽屉（两行：名称＋金额、渐层比例条＋百分比胶囊）。
// 选中的类型只存在记忆体（切换分页时保留）；月份用与首页共用的 viewMonth（v3.8，用户 2026-12-01 选 A：两页连动）。
import { h } from './dom.js';
import { icon, rowIconAttr } from './icons.js';
import { kindSegmented } from './components.js';
import { mountMonthTrend } from './month-trend.js';
import { summarizeMonth, byCategory, formatPercent, summaryIsLong, monthEmptyText } from '../stats.js';
import { monthlySeries } from '../chart.js';
import { formatRM, rmParts } from '../money.js';
import { shiftMonth } from '../dates.js';
import { animate, fade, cancelAnims, reducedMotion, slideX, barWidth, DUR } from './motion.js';
import { mountMonthSwitch, createMonthSlide } from './month-switch.js';

export function mountStats(root, store, { viewMonth }) {
  let kind = 'expense';
  let lastMonth = null;   // 上次画的月份（进入统计页时判断要不要先重画）

  // ---------- 月份切换器（v3.8 起与首页共用 month-switch.js） ----------
  const switcher = mountMonthSwitch({
    onPrev: () => goMonth(-1),
    // 在点击当下用最新的上限判断（连点不会冲过头，审核 I-4）
    onNext: () => { const { month, max } = viewMonth.resolve(store.transactions()); if (month < max) goMonth(1); },
  });

  // ---------- 摘要：晨雾玻璃卡，一行三格（金额上万或窄屏改三行） ----------
  // 看得到的金额拆成「符号＋小 RM＋数字」（aria-hidden），读屏读 .sr-only 的完整金额
  // is-income 目前没有样式（v3.4.1 深绿卡上收入改白），留着当语意标记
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
  function setMoney(el, sr, minor, sign) {
    const p = rmParts(minor, { sign });
    el.replaceChildren(p.sign, h('small', {}, 'RM'), ` ${p.num}`);
    sr.textContent = formatRM(minor, { sign });
  }

  // ---------- 支出 / 收入 ----------
  const seg = kindSegmented({ value: kind, onChange: (k) => setKind(k) });
  function setKind(k) {
    if (k === kind) return;
    kind = k;
    render();
    chart.playDraw();   // 换支出／收入：面积图重画进场（设计 §6.4）
  }

  const chartSlot = h('div', { class: 'stats-chart' });
  const list = h('ul', { class: 'stats-group', role: 'list' });
  const drawerTotal = h('span', { class: 'home-drawer-count' }); // 整个月该类合计（可能含今天之后的记录）
  const drawerEmpty = h('p', { class: 'stats-empty' });           // 这个月这一类没有记录时的一句
  const drawer = h('section', { class: 'stats-drawer', 'aria-labelledby': 'stats-drawer-title' },
    h('div', { class: 'home-drawer-head' },
      h('h2', { class: 'home-drawer-title', id: 'stats-drawer-title' }, '分类'), drawerTotal),
    list, drawerEmpty);
  // 月份列以下整块包起来：换月份时一起滑动
  const body = h('div', { class: 'stats-body' }, summary, seg.element, chartSlot, drawer);
  root.replaceChildren(switcher.element, body);
  const chart = mountMonthTrend(chartSlot, { onPick: (m) => goToMonth(m) });

  function render() {
    const all = store.transactions();
    // 跨月：原本看着本月 → 跟到新的本月；超过上限（本月与最晚记录月份取大）→ 拉回
    const { month, cur, max } = viewMonth.resolve(all);
    lastMonth = month;
    const titleText = switcher.set(month, month >= max);
    summary.setAttribute('aria-label', `收支摘要，${titleText}`);

    const s = summarizeMonth(all, month);
    setMoney(incomeEl, incomeSr, s.income, 'none');
    setMoney(expenseEl, expenseSr, s.expense, 'none');
    setMoney(balanceEl, balanceSr, s.balance, 'negative');
    summary.classList.toggle('is-long', summaryIsLong([s.income, s.expense, s.balance]));

    seg.set(kind);

    // 每月面积图：窗口的最后一个月＝切换器能到的最晚月份 max（设计 §5.6）。
    // 这一类从来没记录 → 图卡只写一句，分类区整个藏起来（不重复）；
    // 这个月这一类没记录（byCategory 没有列）→ 分类区照样显示，写一句定稿字。
    const rows = byCategory(all, month, kind);
    const series = monthlySeries(all, kind, max);
    chart.update({ series, month, kind });
    drawer.hidden = series.length === 0;
    drawerEmpty.hidden = rows.length > 0;
    drawerEmpty.textContent = monthEmptyText(kind);
    drawerTotal.textContent = `共 ${formatRM(rows.reduce((sum, r) => sum + r.total, 0), { sign: 'none' })}`;
    list.replaceChildren(...rows.map((r) => {
      const cat = store.categoryById(r.category_id);
      const name = cat ? cat.name : '未分类';
      const iconAttr = rowIconAttr(cat); // null → 灰色（已删除 / 未分类）
      const bar = h('span', { class: 'stats-bar-fill' });
      bar.style.transform = slideX(r.ratio, 8);   // 滑入做法；有值时最少露出 8px（条 8px 高 → 最短条是正圆）
      bar.dataset.to = bar.style.transform;
      bar.style.setProperty('--bar-w', barWidth(r.ratio, 8));   // v3.7 渐变铺在看得到的长度上：每条金头绿尾
      const amt = rmParts(r.total, { sign: 'none' });
      // data-icon 挂在列上（B 改版后单色、无样式作用；保留给日后恢复分类色）
      return h('li', { class: 'stats-row', 'data-icon': iconAttr },
        h('span', { class: `home-row-icon${iconAttr ? '' : ' is-muted'}`, 'data-icon': iconAttr },
          icon(cat ? cat.icon : 'other', 22)),
        h('span', { class: 'stats-row-text' },
          h('span', { class: 'stats-row-line1' },
            h('span', { class: 'stats-row-name' }, name),
            h('span', { class: 'stats-row-amount', 'aria-hidden': 'true' }, h('small', {}, 'RM'), ` ${amt.num}`),
            h('span', { class: 'sr-only' }, formatRM(r.total, { sign: 'none' }))),
          h('span', { class: 'stats-row-line2' },
            h('span', { class: 'stats-bar', 'aria-hidden': 'true' }, bar),
            h('span', { class: 'stats-row-pct' }, formatPercent(r.ratio)))));
    }));
  }

  store.subscribe(render);
  viewMonth.subscribe((m, src) => { if (src !== 'stats') render(); });   // 首页改了月份 → 背景照新月份重画（不播动画）
  const onWake = () => { if (document.visibilityState === 'visible') render(); };
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('pageshow', onWake);

  render();

  // 换月份：标题立刻变；内容滑走、换资料、再滑进（动画在 month-switch.js）
  const slide = createMonthSlide(body, render);
  function goMonth(delta) {
    goToMonth(shiftMonth(viewMonth.get(), delta));
  }
  // ‹ › 与点面积图上的月份都走这里：设月份（来源 stats，首页跟着变；统计页自己的订阅会略过，所以要自己滑动重画）、
  // 标题马上更新、内容滑走换资料。点到正在看的月份不做事；滑动只当方向（隔几个月都是一格）
  function goToMonth(next) {
    const from = viewMonth.get();
    if (next === from) return;
    const delta = next < from ? -1 : 1;
    viewMonth.set(next, 'stats');
    const { month, max } = viewMonth.resolve(store.transactions());
    switcher.set(month, month >= max);
    slide(delta);
  }

  // 进入统计页（app.js 切分页时呼叫）：面积图从左画到右、分类条依序滑入。资料更新、换月份时不播
  // 月份过期（例如 App 开着跨过午夜、首页已跟到新月份）就先重画（审核 Minor 1）
  function enter() {
    if (viewMonth.resolve(store.transactions()).month !== lastMonth) render();
    chart.playDraw();
    list.querySelectorAll('.stats-bar-fill').forEach((bar, i) => {
      cancelAnims(bar);
      if (reducedMotion()) fade(bar, 'in', { delay: DUR.barDelay });
      else {
        animate(bar, [{ transform: 'translateX(-100%)' }, { transform: bar.dataset.to }],
          { duration: DUR.bar, delay: DUR.barDelay + Math.min(i, 5) * DUR.barStagger });   // 分类很多时不要等太久
      }
    });
  }
  return { enter };
}
