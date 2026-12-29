// 导出 CSV（设置页与第一次同步提醒共用）。
// 注意：navigator.share 要在点击事件里同步呼叫（之前不能 await），否则 iOS 会失去使用者手势。
import { h } from './dom.js';
import { messageDialog } from './dialogs.js';
import { todayLocal } from '../dates.js';

// 卡包（第 4 件）不在 CSV 里：会清掉本机账本、又有「导出 CSV」按钮的对话框（登出、换账号），
// 这台设备有卡片时说明最后另起一行加这句（设计附录 A「A1 开工前补的字」，用户 2026-12-06）。删除账号不加（卡片会跟着删）、第一次同步提醒不加（不会清资料）。
export const CARDS_EXPORT_NOTE = '卡包不会导出；已经同步的，换手机登录还在。';

/** message 后面另起一行加卡包那句：只在 store 有没删除的卡片时加（store 没有 cards() 当作没卡片）。只给有「导出 CSV」按钮的对话框用。 */
export function withCardsNote(store, message) {
  const has = !!store && typeof store.cards === 'function' && store.cards().length > 0;
  return has ? `${message}\n${CARDS_EXPORT_NOTE}` : message;
}
const SHARE_STUCK_MS = 30_000; // 分享面板一直没回应：超过这么久再按，就当上一轮已结束

/** 导出档名：jizhang-YYYYMMDD.csv（当地日期）。 */
export function exportFileName(now = new Date()) {
  return `jizhang-${todayLocal(now).replaceAll('-', '')}.csv`;
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: file.name, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // 给浏览器（尤其 iOS）时间开始下载再释放
}

/**
 * 回一个「导出」函数（在点击事件里直接呼叫）。分享选单开着时再按一次不重复呼叫 navigator.share。
 * 测试可注入 nav、doc、save（下载）、notify（提示对话框）。
 */
export function createExporter(store, {
  nav = globalThis.navigator, doc = globalThis.document, save = download, notify = messageDialog, now = Date.now,
} = {}) {
  let shareSeq = 0; // 每次分享一个编号，旧分享迟到的 finally 不会清掉新的
  let sharing = false;
  let sharingSince = 0;
  return function exportCsv() {
    // 某些内建视窗的分享 promise 可能永远不回来：超过 30 秒就不再挡（审核建议 4）
    if (sharing && now() - sharingSince < SHARE_STUCK_MS) return;
    if (store.transactions().length === 0) {
      notify({ title: '没有可导出的记录' });
      return;
    }
    const file = new File([store.exportCSV()], exportFileName(), { type: 'text/csv' }); // exportCSV 已含 BOM
    const data = { files: [file] }; // canShare 与 share 用同一个物件
    let canShare = false;
    try {
      canShare = !!(nav && nav.canShare && nav.canShare(data));
    } catch { /* 部分浏览器对 files 会 throw → 当作不支援 */ }
    if (!canShare) { save(file); return; }
    sharing = true;
    sharingSince = now();
    const myId = ++shareSeq;
    const clear = () => {
      doc.removeEventListener('visibilitychange', onVisible);
      if (myId === shareSeq) sharing = false;
    };
    // 只有 app 从背景回到前景才会触发（iOS 分享选单本身不改变 visibility）
    const onVisible = () => { if (doc.visibilityState === 'visible' && now() - sharingSince > 1000) clear(); };
    doc.addEventListener('visibilitychange', onVisible);
    try {
      nav.share(data).catch((e) => {
        if (e && e.name === 'AbortError') return; // 使用者在分享选单按取消，不算错误
        save(file);
      }).finally(clear);
    } catch {
      clear(); // 同步 throw → 改用下载
      save(file);
    }
  };
}
