// 眼睛（隐藏金额）跨页同步（第 4 件设计 §6.4）：首页与卡包页共用 home.js 的 HIDE_KEY，任一页切换，所有订阅的页一起变。
// 跟 home.js 互相 import（这里取 writeHidden、home.js 取这里）：两边都只有函数宣告、载入时不呼叫对方，所以循环引用没问题；
// 不为了避开循环去搬 HIDE_KEY——存取方式只留在 home.js 一处。
import { writeHidden } from './home.js';

const listeners = new Set();

/** 订阅眼睛切换；回传取消订阅的函数。 */
export function onHiddenChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * 切换眼睛：先写 storage 一次，再通知所有订阅者（含按眼睛的那一页，它也靠订阅重画）。
 * 一个订阅者丢错不挡后面的：不然另一页会还露出金额（同 nav.js 的 notify）。
 */
export function setHiddenAll(storage, hidden) {
  writeHidden(storage, hidden);
  for (const fn of [...listeners]) {
    try { fn(hidden); } catch (e) { console.error(e); }
  }
}
