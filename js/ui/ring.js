// 首页结余卡右下角的圆环（改版 C §5.4、§6.3）：这里只放纯函数（显示什么、怎么动、转几度、动画取样），不碰 DOM。
// meterText 也放这里：home.js 会 import ring.js，为了不互相 import，由 home.js 转出（旧的 import 照样能用）。
import { spendMeter, formatPercent } from '../stats.js';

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
 */
export function ringView(income, expense, hidden, word = '本月') {
  if (hidden) return { mode: 'hidden', fill: 0, big: '••%', small: '已花', label: '花费比例已隐藏' };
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
 * 规则照顺序：隐藏 → none；第一次画、月份变了（moved，含存好后跳月、被上限拉回、撤销后跳月）、
 * 进页面（enter）、换月份（month）→ from0；背景回来（wake）、载入更多（more）→ none；
 * 资料变动（data）且 mode 与 fill 都没变 → none（卡片会连画两次）；其他 → fromOld。
 * 眼睛切换不经过这里，直接不动。prev／next：{ mode, fill }（ringView 的结果），第一次画时 prev 是 null。
 */
export function ringAnimMode({ first, reason, moved, hidden, prev, next }) {
  if (hidden) return 'none';
  if (first || moved || reason === 'enter' || reason === 'month') return 'from0';
  if (reason === 'wake' || reason === 'more') return 'none';
  if (prev && prev.mode === next.mode && prev.fill === next.fill) return 'none';
  return 'fromOld';
}

/** 两个半圆窗口要转的角度（deg）：一半以内只转右窗；超过一半右窗转满 180、左窗转剩下的。fill 0–1。 */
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
