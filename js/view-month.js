// 首页与统计页共用的「正在看的月份」（用户 2026-12-01 选 A：两页连动）。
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

/**
 * resolve(txs)：依今天与资料校正后回 { month, cur, max }——
 *   本月变了（App 开着跨月）且原本在看旧的本月 → 跟到新本月；在看别的月份就不动；
 *   month 超过 max（＝本月与最晚记录月份取大）→ 拉回 max。会改内部状态，不通知（两页各自 render 都会 resolve）。
 * set(month, source)：改月份并通知所有订阅者 fn(month, source)；同一个月份不做事。各页忽略自己发出的通知。
 */
export function createViewMonth({ today = todayLocal } = {}) {
  let cur = monthOf(today());
  let month = cur;
  const subs = new Set();
  return {
    resolve(txs) {
      const now = monthOf(today());
      if (now !== cur) {
        if (month === cur) month = now;
        cur = now;
      }
      const max = latestMonth(txs, cur);
      if (month > max) month = max;
      return { month, cur, max };
    },
    get: () => month,
    set(next, source) {
      if (next === month) return;
      month = next;
      for (const fn of [...subs]) fn(month, source);
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}
