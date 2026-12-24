// 嵌套圆角：从 DOMSnapshot 找出「父容器 → 子元件」每个角的 R、d、r（第 6 件 Task 5b；主控裁定 r2 第 1–7、9、10、16 点）。
// 纯函数：输入 CDP DOMSnapshot.captureSnapshot 的结果，输出配对；B（子元件单独用的圆角）由 run.mjs 另外查，再交给 classify。
import { targetRadius, isPillOrCircle } from './rule.mjs';

export const SNAP_STYLES = [
  'display', 'visibility', 'opacity', 'position', 'overflow-x', 'overflow-y',
  'background-color', 'background-image',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'box-shadow', 'outline-style', 'outline-width', 'outline-offset', 'outline-color',
  'transform', 'transform-origin', 'scale', 'rotate', 'z-index',
];
export const CORNERS = ['tl', 'tr', 'br', 'bl'];
const RADIUS_PROP = { tl: 'border-top-left-radius', tr: 'border-top-right-radius', br: 'border-bottom-right-radius', bl: 'border-bottom-left-radius' };
export const CORNER_NAME = { tl: '左上', tr: '右上', br: '右下', bl: '左下' };
const SIDES = ['top', 'right', 'bottom', 'left'];
// 不算进元件名字的暂时 class（进场、按下等状态另外记）
const TRANSIENT = new Set(['is-entering', 'is-visible', 'is-leaving', 'is-exiting', 'is-closing', 'is-pressed', 'is-closing-gesture', 'is-blink', 'is-press', 'is-happy']);
const TOL = 0.5;

export const px = (s) => { const v = parseFloat(s); return Number.isFinite(v) ? v : 0; };
export function alphaOf(color) {
  if (!color || color === 'transparent') return 0;
  const slash = color.match(/\/\s*([\d.]+%?)\s*\)$/);
  if (slash) return slash[1].endsWith('%') ? parseFloat(slash[1]) / 100 : parseFloat(slash[1]);
  const m = color.match(/^rgba\(([^)]*)\)$/);
  if (m) { const p = m[1].split(',').map((x) => x.trim()); return p.length === 4 ? parseFloat(p[3]) : 1; }
  return 1;
}
// 「rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgb(…) 0px 0px 0px 1px inset」→ [{ color, x, y, blur, spread, inset }]
export function parseShadows(s) {
  if (!s || s === 'none') return [];
  const parts = []; let depth = 0; let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts.map((p) => {
    const cm = p.match(/^([a-z-]+\([^)]*\)|#[0-9a-f]+|[a-z]+)\s*/i);
    let color = 'rgb(0, 0, 0)'; let rest = p;
    if (cm && !/^inset$/i.test(cm[1])) { color = cm[1]; rest = p.slice(cm[0].length); }
    const inset = /\binset\b/.test(rest);
    const nums = (rest.replace(/\binset\b/, '').match(/-?[\d.]+px|-?[\d.]+(?=\s|$)/g) || []).map(px);
    const [x = 0, y = 0, blur = 0, spread = 0] = nums;
    return { color, x, y, blur, spread, inset };
  });
}
// 描边（算）：border、inset 0 0 0 Npx；外圈线（另记）：0 0 0 Npx；高光（inset 0 1px 0）不算
export function strokeOf(st) {
  const sh = parseShadows(st['box-shadow']).filter((x) => alphaOf(x.color) > 0);
  const ring = (inset) => Math.max(0, ...sh.filter((x) => x.inset === inset && x.x === 0 && x.y === 0 && x.blur === 0 && x.spread > 0).map((x) => x.spread));
  const border = {};
  for (const side of SIDES) {
    const w = px(st[`border-${side}-width`]);
    border[side] = (w > 0 && !['none', 'hidden'].includes(st[`border-${side}-style`]) && alphaOf(st[`border-${side}-color`]) > 0) ? w : 0;
  }
  return { border, inset: ring(true), outer: ring(false) };
}
export function hasEdge(n) {
  const st = n.style;
  if (n.isMedia) return true;
  if (alphaOf(st['background-color']) > 0) return true;
  if (st['background-image'] && st['background-image'] !== 'none') return true;
  const s = strokeOf(st);
  if (SIDES.some((side) => s.border[side] > 0)) return true;
  if (parseShadows(st['box-shadow']).some((x) => alphaOf(x.color) > 0)) return true;
  return false;
}
export const clips = (n) => n.style['overflow-x'] !== 'visible' || n.style['overflow-y'] !== 'visible';

// 圆角：浏览器画出来的值（各角加起来超过边长时等比缩小）；百分比、椭圆另外标
export function radiiOf(st, w, h) {
  const raw = {}; const decl = {}; let ellipse = false;
  for (const k of CORNERS) {
    const s = String(st[RADIUS_PROP[k]] || '0px').trim();
    decl[k] = s;
    const parts = s.split(/\s+/);
    const conv = (p, len) => (p.endsWith('%') ? (parseFloat(p) / 100) * len : px(p));
    const hh = conv(parts[0], w); const vv = conv(parts[1] ?? parts[0], h);
    if (s.includes('%') || (parts.length > 1 && parts[0] !== parts[1])) ellipse = true;
    raw[k] = { h: hh, v: vv };
  }
  const f = Math.min(1,
    raw.tl.h + raw.tr.h > 0 ? w / (raw.tl.h + raw.tr.h) : 1,
    raw.bl.h + raw.br.h > 0 ? w / (raw.bl.h + raw.br.h) : 1,
    raw.tl.v + raw.bl.v > 0 ? h / (raw.tl.v + raw.bl.v) : 1,
    raw.tr.v + raw.br.v > 0 ? h / (raw.tr.v + raw.br.v) : 1);
  const out = {};
  for (const k of CORNERS) out[k] = { h: raw[k].h * f, v: raw[k].v * f, decl: decl[k], ellipse: decl[k].includes('%') || Math.abs(raw[k].h - raw[k].v) > 0.01 };
  return { corners: out, ellipse, scaledDown: f < 1 };
}

function parseMatrix(t) {
  if (!t || t === 'none') return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, ok: true };
  let m = t.match(/^matrix\(([^)]*)\)$/);
  if (m) { const [a, b, c, d, e, f] = m[1].split(',').map(Number); return { a, b, c, d, e, f, ok: true }; }
  m = t.match(/^matrix3d\(([^)]*)\)$/);
  if (m) {
    const v = m[1].split(',').map(Number);
    const flat = [v[2], v[3], v[6], v[7], v[8], v[9], v[11]].every((x) => Math.abs(x) < 1e-6) && Math.abs(v[10] - 1) < 1e-6 && Math.abs(v[15] - 1) < 1e-6;
    return { a: v[0], b: v[1], c: v[4], d: v[5], e: v[12], f: v[13], ok: flat };
  }
  return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, ok: false };
}
// 自己这层的缩放（位移照留：选中滑块靠 translateX 移到别格，要量移过去的位置）；有旋转、斜切、3D → rot
function ownScale(st) {
  const m = parseMatrix(st.transform);
  let sx = m.a; let sy = m.d; let rot = !m.ok || Math.abs(m.b) > 1e-6 || Math.abs(m.c) > 1e-6;
  const sc = st.scale;
  if (sc && sc !== 'none') { const p = sc.split(/\s+/).map(Number); sx *= p[0]; sy *= (p[1] ?? p[0]); if (p[2] !== undefined && p[2] !== 1) rot = true; }
  const ro = st.rotate;
  if (ro && ro !== 'none' && !/^0(deg)?$/.test(ro)) rot = true;
  if (sx <= 0 || sy <= 0) rot = true; // 镜像翻转、缩到 0：也当有变形
  const o = String(st['transform-origin'] || '0px 0px').split(/\s+/).map(px);
  return { sx, sy, rot, ox: o[0], oy: o[1] };
}

/** DOMSnapshot → 节点表（只留有版面盒的元素与伪元素）。 */
export function parseSnapshot(snap) {
  const d = snap.documents[0]; const S = snap.strings; const N = d.nodes;
  const str = (i) => (i >= 0 ? S[i] : null);
  const pseudo = new Map();
  if (N.pseudoType) N.pseudoType.index.forEach((ni, k) => pseudo.set(ni, str(N.pseudoType.value[k])));
  const layoutOf = new Map();
  d.layout.nodeIndex.forEach((ni, li) => { if (!layoutOf.has(ni)) layoutOf.set(ni, li); });
  const nodes = new Array(N.parentIndex.length);
  for (let i = 0; i < N.parentIndex.length; i++) {
    const type = N.nodeType[i];
    if (type !== 1) { nodes[i] = { i, parent: N.parentIndex[i], type }; continue; }
    const name = str(N.nodeName[i]);
    const attrs = {}; const a = N.attributes[i] || [];
    for (let k = 0; k < a.length; k += 2) attrs[str(a[k])] = str(a[k + 1]);
    const li = layoutOf.get(i);
    const node = { i, parent: N.parentIndex[i], type, name, tag: name.toLowerCase(), attrs, pseudo: pseudo.get(i) || null, backendId: N.backendNodeId[i] };
    if (li !== undefined) {
      const [x, y, w, h] = d.layout.bounds[li];
      node.bounds = { x, y, w, h };
      node.style = {};
      SNAP_STYLES.forEach((p, k) => { node.style[p] = str(d.layout.styles[li][k]); });
      if (d.layout.scrollRects && d.layout.clientRects) {
        const sr = d.layout.scrollRects[li]; const cr = d.layout.clientRects[li];
        node.scroll = sr && sr.length ? { top: sr[1], height: sr[3], width: sr[2] } : null;
        node.client = cr && cr.length ? { height: cr[3], width: cr[2] } : null;
      }
    }
    nodes[i] = node;
  }
  // svg 里面的图形不算；svg、img、canvas、video 元素本身算「看得到边」
  const inSvg = (n) => { let p = nodes[n.parent]; while (p) { if (p.tag === 'svg') return true; p = nodes[p.parent]; } return false; };
  for (const n of nodes) {
    if (!n || n.type !== 1) continue;
    n.svgInner = n.tag !== 'svg' && inSvg(n);
    n.isMedia = ['img', 'svg', 'canvas', 'video'].includes(n.tag) && !n.pseudo;
  }
  return { nodes, scrollX: d.scrollOffsetX || 0, scrollY: d.scrollOffsetY || 0 };
}

const stableId = (id) => (id && /^[a-z][a-z-]*[a-z]$/.test(id) ? `#${id}` : '');
/** 元件名字：tag#id.class.class(::before)。 */
export function sigOf(nodes, n) {
  if (n.pseudo) return `${sigOf(nodes, nodes[n.parent])}::${n.pseudo}`;
  const cls = String(n.attrs.class || '').split(/\s+/).filter((c) => c && !TRANSIENT.has(c));
  return `${n.tag}${stableId(n.attrs.id)}${cls.map((c) => `.${c}`).join('')}`;
}

/**
 * 量配对。snap：捲到顶的快照；opts.bottom：捲到底的快照（可无）；opts.vw、vh：视窗大小；opts.state：状态名；
 * opts.focus：true 时改量焦点框（outline）。回传 { pairs, flagged }。
 */
export function measurePairs(snap, { vw, vh, state = 'base', focus = false, bottom = null } = {}) {
  const top = collect(snap, { vw, vh, state, focus, part: 'top' });
  if (!bottom) return top;
  const low = collect(bottom, { vw, vh, state, focus, part: 'bottom' });
  return { pairs: [...top.pairs, ...low.pairs], scrollParents: top.scrollParents };
}

function collect(snap, { vw, vh, state, focus, part }) {
  const { nodes, scrollX, scrollY } = parseSnapshot(snap);
  const view = { x: scrollX, y: scrollY, w: vw, h: vh };
  const memoOp = new Map(); const memoMap = new Map(); const memoU = new Map();
  const parentOf = (n) => nodes[n.parent];
  const laid = (n) => n && n.type === 1 && n.bounds;
  const opacity = (n) => {
    if (!n || n.type !== 1) return 1;
    if (memoOp.has(n.i)) return memoOp.get(n.i);
    const v = (n.style ? parseFloat(n.style.opacity) : 1) * opacity(parentOf(n));
    memoOp.set(n.i, v); return v;
  };
  // 子元素用的对应：观察到的座标 ＝ sx·p ＋ tx（把祖先的缩放算回去，位移留着）
  const childMap = (n) => {
    if (!n || n.type !== 1) return { sx: 1, sy: 1, tx: 0, ty: 0, rot: false };
    if (memoMap.has(n.i)) return memoMap.get(n.i);
    const g = childMap(parentOf(n));
    let out = g;
    if (n.style) {
      const s = ownScale(n.style);
      if (s.rot) out = { ...g, rot: true };
      else if (Math.abs(s.sx - 1) > 1e-6 || Math.abs(s.sy - 1) > 1e-6) {
        const U = unscaled(n);
        const ox = U.x + s.ox; const oy = U.y + s.oy;
        out = { sx: g.sx * s.sx, sy: g.sy * s.sy, tx: g.sx * ox * (1 - s.sx) + g.tx, ty: g.sy * oy * (1 - s.sy) + g.ty, rot: g.rot };
      }
    }
    memoMap.set(n.i, out); return out;
  };
  // 没缩放的版面盒（文件座标）
  const unscaled = (n) => {
    if (memoU.has(n.i)) return memoU.get(n.i);
    const g = childMap(parentOf(n));
    const B = n.bounds;
    let r = { x: (B.x - g.tx) / g.sx, y: (B.y - g.ty) / g.sy, w: B.w / g.sx, h: B.h / g.sy };
    const s = ownScale(n.style);
    if (!s.rot && (Math.abs(s.sx - 1) > 1e-6 || Math.abs(s.sy - 1) > 1e-6)) {
      r = { x: r.x - s.ox * (1 - s.sx), y: r.y - s.oy * (1 - s.sy), w: r.w / s.sx, h: r.h / s.sy };
    }
    r.rot = g.rot || s.rot;
    r.scaled = Math.abs(g.sx - 1) > 1e-6 || Math.abs(s.sx - 1) > 1e-6 || Math.abs(g.sy - 1) > 1e-6 || Math.abs(s.sy - 1) > 1e-6;
    memoU.set(n.i, r); return r;
  };
  const visible = (n) => laid(n) && n.style.visibility === 'visible' && n.bounds.w > 0 && n.bounds.h > 0 && opacity(n) > 0 && n.style.display !== 'none';
  const coversView = (r) => r.x <= view.x + TOL && r.y <= view.y + TOL && r.x + r.w >= view.x + view.w - TOL && r.y + r.h >= view.y + view.h - TOL;
  const isRootish = (n) => n.tag === 'html' || n.tag === 'body';
  const scrollable = (n) => ['auto', 'scroll'].includes(n.style['overflow-y']) && n.scroll && n.client && n.scroll.height > n.client.height + 1;
  const inside = (c, p) => c.x >= p.x - TOL && c.y >= p.y - TOL && c.x + c.w <= p.x + p.w + TOL && c.y + c.h <= p.y + p.h + TOL;
  const dist = (k, c, p) => ({
    tl: [c.x - p.x, c.y - p.y], tr: [p.x + p.w - (c.x + c.w), c.y - p.y],
    br: [p.x + p.w - (c.x + c.w), p.y + p.h - (c.y + c.h)], bl: [c.x - p.x, p.y + p.h - (c.y + c.h)],
  }[k]);
  // 子节点（画的顺序：::before、一般子元素、::after）
  const kids = new Map();
  for (const n of nodes) {
    if (!n || n.type !== 1 || n.parent < 0) continue;
    if (!kids.has(n.parent)) kids.set(n.parent, []);
    kids.get(n.parent).push(n);
  }
  const order = (n) => (n.pseudo === 'before' ? 0 : n.pseudo === 'after' ? 2 : n.pseudo ? 3 : 1);
  for (const list of kids.values()) list.sort((x, y) => order(x) - order(y) || x.i - y.i);
  const zOf = (n) => { const z = parseInt(n && n.style ? n.style['z-index'] : 'auto', 10); return Number.isFinite(z) ? z : null; };
  // 最近一层看得到边或会裁切的祖先（视窗、整个画面大小的不算父）。
  // 同层的底：路径上比它早画、绝对／固定定位、看得到边、整个包住它的兄弟，也算父（视觉上的父，例：导航选中胶囊在胶囊底上面，两个是兄弟）。
  const findParent = (n, rect) => {
    let path = n; let a = parentOf(n);
    while (a && a.type === 1) {
      if (isRootish(a)) return null;
      const sib = kids.get(a.i) || []; const idx = sib.indexOf(path);
      for (let j = idx - 1; j >= 0; j--) {
        const s = sib[j];
        if (!laid(s) || s.svgInner || !visible(s) || !['absolute', 'fixed'].includes(s.style.position) || !hasEdge(s)) continue;
        const zs = zOf(s); const zp = zOf(path);
        if (zs !== null && zs > (zp ?? 0)) continue; // 画在它上面，不是底
        const S = unscaled(s);
        if (coversView(S) || !inside(rect, S)) continue;
        return { node: s, visual: true };
      }
      if (laid(a) && !a.svgInner && visible(a) && (hasEdge(a) || clips(a))) {
        if (coversView(unscaled(a))) return null;
        return { node: a, visual: false };
      }
      path = a; a = parentOf(a);
    }
    return null;
  };
  const describe = (n) => {
    const U = unscaled(n);
    return { node: n, sig: sigOf(nodes, n), rect: U, radii: radiiOf(n.style, U.w, U.h), stroke: strokeOf(n.style), clips: clips(n) };
  };
  // 直角祖先贴在会裁切的圆角祖先的角上 → 再往上找（例：.inset-group 里第一列、最后一列）
  const cornerParent = (P, k) => {
    let cur = P;
    for (let guard = 0; guard < 6; guard++) {
      if (cur.radii.corners[k].h > 0) return cur;
      let a = parentOf(cur.node); let up = null;
      while (a && a.type === 1 && !isRootish(a)) {
        if (laid(a) && visible(a) && clips(a)) { up = a; break; }
        a = parentOf(a);
      }
      if (!up) return cur;
      const Q = describe(up);
      if (coversView(Q.rect) || !inside(cur.rect, Q.rect)) return cur;
      const [dx, dy] = dist(k, cur.rect, Q.rect);
      if (Math.abs(dx) > TOL || Math.abs(dy) > TOL || Q.radii.corners[k].h <= 0) return cur;
      cur = Q;
    }
    return cur;
  };

  const pairs = []; const scrollParents = new Set();
  for (const n of nodes) {
    if (!laid(n) || n.svgInner || isRootish(n) || !visible(n)) continue;
    let childRect; let childRadii; let ring = null;
    if (focus) {
      if (n.pseudo || n.style['outline-style'] === 'none' || px(n.style['outline-width']) <= 0) continue;
      const U = unscaled(n);
      const grow = px(n.style['outline-offset']) + px(n.style['outline-width']);
      const base = radiiOf(n.style, U.w, U.h);
      childRect = { x: U.x - grow, y: U.y - grow, w: U.w + 2 * grow, h: U.h + 2 * grow, rot: U.rot, scaled: U.scaled };
      const corners = {};
      for (const k of CORNERS) { const r0 = base.corners[k].h; corners[k] = { ...base.corners[k], h: r0 > 0 ? Math.max(0, r0 + grow) : 0, v: r0 > 0 ? Math.max(0, r0 + grow) : 0 }; }
      childRadii = { corners, ellipse: base.ellipse };
      ring = { grow, width: px(n.style['outline-width']), offset: px(n.style['outline-offset']), style: n.style['outline-style'] };
    } else {
      if (!hasEdge(n)) continue;
      childRect = unscaled(n); childRadii = radiiOf(n.style, childRect.w, childRect.h);
    }
    // 焦点框整圈都在元件里面（outline-offset 负）→ 父就是元件自己
    const found = (focus && ring.grow <= 0 && (hasEdge(n) || clips(n))) ? { node: n, visual: false } : findParent(n, childRect);
    if (!found) continue;
    const pNode = found.node;
    const P = describe(pNode);
    const isScrollParent = scrollable(pNode);
    if (isScrollParent) scrollParents.add(P.sig);
    if (part === 'bottom' && (!isScrollParent || n.style.position === 'sticky')) continue;
    if (!inside(childRect, P.rect)) continue;
    const host = n.pseudo ? parentOf(n) : n;
    const domParent = parentOf(n);
    const expect = {};
    for (const [key, v] of Object.entries(host.attrs || {})) if (key.startsWith('data-expect')) expect[key] = v;
    const inherit = {};
    if (domParent && domParent.style) for (const k of CORNERS) inherit[k] = domParent.style[RADIUS_PROP[k]];
    const child = { sig: sigOf(nodes, n), tag: n.tag, pseudo: n.pseudo, backendId: host.backendId, hostSig: n.pseudo ? sigOf(nodes, host) : null,
      rect: childRect, radii: childRadii, stroke: strokeOf(n.style), bg: n.style['background-color'], bgImage: n.style['background-image'], isMedia: n.isMedia, shadow: n.style['box-shadow'], ring, expect, inherit };
    const corners = {};
    for (const k of CORNERS) {
      if (isScrollParent && part === 'top' && (k === 'br' || k === 'bl') && n.style.position !== 'sticky') continue;
      if (isScrollParent && part === 'bottom' && (k === 'tl' || k === 'tr')) continue;
      const Pk = cornerParent(P, k);
      const [dx, dy] = dist(k, childRect, Pk.rect);
      corners[k] = {
        parentSig: Pk.sig, viaCornerParent: Pk !== P, dx, dy, R: Pk.radii.corners[k].h, Rdecl: Pk.radii.corners[k].decl, Rellipse: Pk.radii.corners[k].ellipse,
        Rclip: Pk.clips, stroke: Pk.stroke, Rbg: Pk.node.style['background-color'], r: childRadii.corners[k].h, rdecl: childRadii.corners[k].decl, rellipse: childRadii.corners[k].ellipse,
      };
    }
    if (!Object.keys(corners).length) continue;
    pairs.push({ state, part, child, parent: { sig: P.sig, rect: P.rect, bg: pNode.style['background-color'], scroll: isScrollParent, visual: found.visual }, corners, rot: childRect.rot || P.rect.rot, scaled: !!(childRect.scaled || P.rect.scaled) });
  }
  return { pairs, scrollParents: [...scrollParents] };
}

/**
 * 每个角的结论。B：{ tl: { v, decl } … }（子元件单独用的圆角，冻结在 baseline.json）。
 * 回传 { status, target, d, … }；status：
 *   ok｜fix｜fix-near（差 0.5–1.5）｜pill（胶囊、圆形维持）｜uneven（两边不一样）｜outside（子凸出）｜ellipse（椭圆、不算）
 *   ｜clip-ok（父裁切、已同心）｜variant（疑似设计变体）｜same-color（同色）｜transform（有变形、人工看）｜focus（焦点框，这次不改）
 */
export function classify(pair, k, B) {
  const c = pair.corners[k]; const ch = pair.child;
  const shortSide = Math.min(ch.rect.w, ch.rect.h);
  const base = { corner: k, dx: c.dx, dy: c.dy, R: c.R, r: c.r, shortSide };
  // 写 50%／999px 的圆形、胶囊：转了也还是圆，先判
  if (/(^|\s)(50%|999px)(\s|$)/.test(String(c.rdecl).trim())) return { ...base, status: 'pill' };
  // svg 线条图示：盒子本身透明（没有底色、背景图、边框、阴影），看得到的只有线条，四个角是空的，套圆角看不出变化 → 不算（诠释，报告列出）
  const svgIcon = !ch.ring && ch.tag === 'svg' && alphaOf(ch.bg) === 0 && (!ch.bgImage || ch.bgImage === 'none')
    && !Object.values(ch.stroke.border).some((w) => w > 0) && ch.stroke.inset === 0 && ch.stroke.outer === 0 && parseShadows(ch.shadow).length === 0;
  if (svgIcon) {
    const d0 = (c.dx + c.dy) / 2;
    const even = Math.abs(c.dx - c.dy) <= TOL && d0 >= -TOL && !c.Rellipse && !c.rellipse;
    return { ...base, d: even ? Math.max(0, d0) : undefined, target: even ? targetRadius({ R: c.R, d: Math.max(0, d0), B: c.r, shortSide }) : null, status: 'icon' };
  }
  if (pair.rot) return { ...base, status: 'transform' };
  if (isPillOrCircle({ r: c.r, width: ch.rect.w, height: ch.rect.h, declared: c.rdecl })) return { ...base, status: 'pill' };
  const sameColor = !ch.ring && !ch.isMedia && ch.bg === c.Rbg && alphaOf(ch.bg) > 0 && (!ch.bgImage || ch.bgImage === 'none')
    && !Object.values(ch.stroke.border).some((w) => w > 0) && ch.stroke.inset === 0 && ch.stroke.outer === 0 && parseShadows(ch.shadow).length === 0;
  if (sameColor) return { ...base, status: 'same-color' };
  if (Math.abs(c.dx - c.dy) > TOL) return { ...base, status: 'uneven' };
  const d = (c.dx + c.dy) / 2;
  if (d < -TOL) return { ...base, d, status: 'outside' };
  if (c.Rellipse || c.rellipse) return { ...base, d, status: 'ellipse' };
  const b = B && B[k] ? B[k].v : null;
  const dd = Math.max(0, d);
  const target = targetRadius({ R: c.R, d: dd, B: b ?? c.r, shortSide });
  const out = { ...base, d: dd, B: b, target };
  if (ch.ring) return { ...out, status: 'focus', diff: target - c.r };
  if (c.R <= 0 || dd >= 2 * c.R) {
    if (b !== null && Math.abs(c.r - b) >= TOL) return { ...out, status: 'variant', diff: target - c.r };
    return { ...out, status: 'ok', diff: target - c.r };
  }
  // 父裁切（裁定 7）：只有子元件贴着裁切边（d ≤ 父那两边的描边＋0.5）时，看到的才是父的弧（R－d，同一个圆心）。
  // 离边更远的角根本裁不到（例：捲动容器里离边 8px 的直角子，看到的还是直角），照子元件自己的圆角算。
  // 目标被「短边一半」压低、但子圆角 ≤ R－d 时，看到的照样是 R－d（改了也看不出），也算已同心。
  const sideStroke = { tl: ['top', 'left'], tr: ['top', 'right'], br: ['bottom', 'right'], bl: ['bottom', 'left'] }[k].map((s) => c.stroke.border[s]);
  if (c.Rclip && dd <= Math.max(...sideStroke) + TOL) {
    const seen = Math.max(c.r, c.R - dd);
    const capped = c.r <= c.R - dd + TOL && target <= c.R - dd + TOL;
    if (Math.abs(seen - target) < TOL || capped) return { ...out, status: Math.abs(c.r - target) < TOL ? 'ok' : 'clip-ok', seen, diff: target - c.r };
  }
  const diff = target - c.r;
  if (Math.abs(diff) < TOL) return { ...out, status: 'ok', diff };
  if (Math.abs(diff) < 1.5) return { ...out, status: 'fix-near', diff };
  return { ...out, status: 'fix', diff };
}

export const STATUS_TEXT = {
  ok: '对', fix: '要改', 'fix-near': '要改（差一点）', pill: '胶囊／圆形，维持', uneven: '两边距离不一样，不动', outside: '子凸出父，不动',
  ellipse: '椭圆／百分比，不算', icon: 'svg 线条图示（盒子透明、四角看不到），不算', 'clip-ok': '父裁切、已同心', variant: '疑似设计变体（问用户）', 'same-color': '同色，不改', transform: '有变形，人工看', focus: '焦点框（这次不改）',
};
