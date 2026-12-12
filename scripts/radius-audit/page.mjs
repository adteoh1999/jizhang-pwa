// 量测用的页面内小脚本（字串，交给 CDP Runtime.evaluate 跑；没有外部输入）。

// 等所有有限次数的动画、过渡跑完（裁定 6）；无限循环的（例如转圈）不等。最多等 ms 毫秒。回传还没结束的数目。
export const WAIT_ANIMS = (ms = 4000) => `(async () => {
  const fin = () => document.getAnimations().filter((a) => { const t = a.effect && a.effect.getTiming ? a.effect.getTiming() : null; return a.playState !== 'finished' && a.playState !== 'idle' && !(t && t.iterations === Infinity); });
  const end = Date.now() + ${ms};
  while (fin().length && Date.now() < end) { await Promise.race([Promise.all(fin().map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 200))]); }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return fin().length;
})()`;

// 所有能直向捲动的容器（含整页）捲到底；记下原位置，SCROLL_RESTORE 还原。回传捲动了几个。
export const SCROLL_BOTTOM = `(() => {
  const list = [];
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (!['auto', 'scroll'].includes(cs.overflowY)) continue;
    if (el.scrollHeight <= el.clientHeight + 1) continue;
    list.push([el, el.scrollTop]); el.scrollTop = el.scrollHeight;
  }
  const docMax = document.documentElement.scrollHeight - innerHeight;
  window.__raScroll = { list, y: scrollY };
  if (docMax > 1) window.scrollTo(0, docMax);
  return list.length + (docMax > 1 ? 1 : 0);
})()`;
export const SCROLL_RESTORE = `(() => { const s = window.__raScroll; if (!s) return 0; for (const [el, t] of s.list) el.scrollTop = t; window.scrollTo(0, s.y); window.__raScroll = null; return 1; })()`;
// 捲到顶（量之前；裁定 17：捲到顶量上面的角）
export const SCROLL_TOP = `(() => { for (const el of document.querySelectorAll('*')) { const cs = getComputedStyle(el); if (['auto', 'scroll'].includes(cs.overflowY) && el.scrollTop) el.scrollTop = 0; } window.scrollTo(0, 0); return 1; })()`;
