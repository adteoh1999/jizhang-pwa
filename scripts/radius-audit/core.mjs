// 量一个画面状态：等动画 → 捲到顶快照 →（有能捲的容器就）捲到底快照 → 配对 → 查 B → 每个角的结论。
import { SNAP_STYLES, CORNERS, measurePairs, classify, parseSnapshot, sigOf } from './measure.mjs';
import { lookupB } from './bvalue.mjs';
import { WAIT_ANIMS, SCROLL_BOTTOM, SCROLL_RESTORE, SCROLL_TOP } from './page.mjs';

const capture = (b) => b.send('DOMSnapshot.captureSnapshot', { computedStyles: SNAP_STYLES, includeDOMRects: true });

/** 追踪样式表网址（B 的来源档名要用）。launch 之后马上叫。 */
export function trackSheets(b) {
  const sheets = new Map();
  b.on((m) => { if (m.method === 'CSS.styleSheetAdded') sheets.set(m.params.header.styleSheetId, m.params.header.sourceURL); });
  return sheets;
}

/**
 * ctx：{ b, vw, vh, sheets, repoUrl, bCache（Map：元件名@宽 → B）, frozenB（baseline 里冻结的 B，可无）}。
 * opts：{ state, focus, keepScroll }。回传 rows（每个配对每个角一列）。
 */
export async function measureState(ctx, { state = 'base', focus = false, keepScroll = false } = {}) {
  const { b, vw, vh } = ctx;
  const left = await b.run(WAIT_ANIMS());
  if (!keepScroll) { await b.run(SCROLL_TOP); await b.sleep(120); }
  const top = await capture(b);
  const n = keepScroll ? 0 : await b.run(SCROLL_BOTTOM);
  let low = null;
  if (n) { await b.sleep(160); low = await capture(b); await b.run(SCROLL_RESTORE); await b.sleep(80); }
  const { pairs } = measurePairs(top, { vw, vh, state, focus, bottom: low });
  // DOM.getDocument 由呼叫的人在载入页面后叫一次（再叫会重设节点编号，按住、焦点的强制状态可能跟着不见）
  const rows = [];
  for (const p of pairs) {
    let B = null;
    if (!focus) {
      const key = `${p.child.sig}@${vw}`;
      if (ctx.frozenB && ctx.frozenB[key]) B = ctx.frozenB[key];
      else if (ctx.bCache.has(key)) B = ctx.bCache.get(key);
      else {
        try {
          B = await lookupB(b, { backendId: p.child.backendId, pseudo: p.child.pseudo, sheets: ctx.sheets, inherited: p.child.inherit, repoUrl: ctx.repoUrl });
        } catch (e) { B = null; p.bError = String(e.message || e); }
        ctx.bCache.set(key, B);
      }
    }
    for (const k of CORNERS) {
      if (!p.corners[k]) continue;
      const v = classify(p, k, B);
      rows.push({
        state, focus, part: p.part, child: p.child.sig, parent: p.corners[k].parentSig, viaCornerParent: p.corners[k].viaCornerParent, visualParent: !!p.parent.visual && !p.corners[k].viaCornerParent,
        corner: k, ...v, Rdecl: p.corners[k].Rdecl, rdecl: p.corners[k].rdecl, Rclip: p.corners[k].Rclip,
        stroke: p.corners[k].stroke, childStroke: p.child.stroke, B: v.B ?? null, Bsrc: B && B[k] ? B[k].src : null, Bdecl: B && B[k] ? B[k].decl : null,
        w: +p.child.rect.w.toFixed(2), h: +p.child.rect.h.toFixed(2), scaled: p.scaled, ring: p.child.ring, expect: p.child.expect, pseudo: p.child.pseudo,
        rect: p.child.rect, prect: p.parent.rect,
      });
    }
  }
  return { rows, animsLeft: left, layout: ctx.wantLayout ? layoutDigest(top) : undefined };
}

/** 布局摘要（裁定 13：改完逐画面比对每个元素 border-box 位置大小差 0）：元件名#第几个 → "x,y,w,h"（文件座标，浏览器原值 1/64px）。捲到顶的快照。 */
export function layoutDigest(snap) {
  const { nodes } = parseSnapshot(snap);
  const out = {}; const seen = new Map();
  for (const n of nodes) {
    if (!n || n.type !== 1 || !n.bounds) continue;
    const sig = sigOf(nodes, n);
    const k = seen.get(sig) || 0; seen.set(sig, k + 1);
    const { x, y, w, h } = n.bounds;
    out[`${sig}#${k}`] = `${x},${y},${w},${h}`;
  }
  return out;
}
