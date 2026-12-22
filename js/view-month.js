// 首页与统计页共用的「正在看的月份」（用户 2026-12-01 选 A：两页连动），和首页列表「正在看的那一天」（用户 2026-12-22）。
// 只存在记忆体：打开 App 一律从本月开始。纯 JS（不碰 DOM），Node 测试可直接导入。
import { todayLocal, monthOf } from './dates.js';

/** floor 与所有记录的月份取最大（'YYYY-MM' 字串可直接比较）。 */
export function latestMonth(txs, floor) {
  let max = floor;
  for (const t of txs) {
    const m = monthOf(t.occurred_on);
    if (m > max) max = m;
  }
  return max;
}

/** 那个月最后有记账的那天；整个月没账 → null。 */
function lastDayIn(txs, month) {
  let day = null;
  for (const t of txs) if (monthOf(t.occurred_on) === month && (day === null || t.occurred_on > day)) day = t.occurred_on;
  return day;
}

/**
 * resolve(txs)：依今天与资料校正后回 { month, cur, max }——
 *   日期变了（隔天回来、App 开着过午夜）→ 一律回今天、这个月（用户 2026-12-22）；
 *   month 超过 max（＝本月与最晚记录月份取大）→ 拉回 max；
 *   还没有「那一天」或它不在这个月份 → 这个月是今天，别的月份是最后有记账的那天。
 *   会改内部状态，不通知（两页各自 render 都会 resolve）。
 * getDay()：首页列表正在看的那一天（先 resolve 才准）；null＝那个月整个没账。那天的账删光也不动。
 * set(month, source)：改月份并通知所有订阅者 fn(month, source)；同一个月份不做事。各页忽略自己发出的通知。
 * setDay(day, source, byUser)：改那一天；换到别的月份才通知（同一个月也通知的话，app.js 会清掉统计页的捲动位置）。
 *   byUser＝用户自己点的；跳去刚存的那天、回今天都不是。
 * getPicked()：用户自己点过、而且还在看的那天（今天不算）；没有 → null。「记一笔」的日期用它（用户 2026-12-22：
 *   没有另外选日子就用按下那一刻的今天）。不先核对日期：开着过了午夜、画面还停在 8 日，记的就是 8 日。
 */
export function createViewMonth({ today = todayLocal } = {}) {
  let now = today();
  let cur = monthOf(now);
  let month = cur;
  let day = now;
  let picked = false;
  const subs = new Set();
  // 日期变了 → 回今天、这个月。改月份、改日子之前也要先做：不然 App 开着过午夜后第一次按的，会被下一次 resolve 盖掉
  function rollover() {
    const t = today();
    if (t === now) return;
    now = day = t;
    month = cur = monthOf(t);
    picked = false;
  }
  function change(nextMonth, nextDay, source) {
    month = nextMonth;
    day = nextDay;
    for (const fn of [...subs]) fn(month, source);
  }
  return {
    resolve(txs) {
      rollover();
      const max = latestMonth(txs, cur);
      if (month > max) month = max;
      if (day === null || monthOf(day) !== month) {
        day = month === cur ? now : lastDayIn(txs, month);
        picked = false;
      }
      return { month, cur, max };
    },
    get: () => month,
    getDay: () => day,
    getPicked: () => (picked ? day : null),
    set(next, source) {
      rollover();
      if (next !== month) change(next, null, source);
    },
    setDay(next, source, byUser = false) {
      rollover();
      picked = next !== now && (byUser || (picked && next === day));
      if (monthOf(next) === month) day = next;
      else change(monthOf(next), next, source);
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}
