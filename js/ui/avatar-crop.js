// 裁头像那一页（全黑）：圆圈里的就是头像。一指拖、两指放大（电脑用滚轮），拖过头有阻力、放手弹回，弹的时候还抓得住。
// 长度都用「圆圈直径＝1」：x、y＝照片中心离圆圈中心多远，s＝放大几倍（1＝短边刚好等于圆圈）；box＝s 是 1 时照片的宽、高。
import { h } from './dom.js';
import { pushLayer } from './nav.js';
import { trapFocus } from './dialogs.js';
import { announce } from './announce.js';
import { reducedMotion } from './motion.js';
import { failText } from './pocket-sheets.js';
import { setCropBar } from '../appearance.js';

const SIZE = 256;             // 服务器只收 256×256、60 KB 以内（supabase/functions/pocket 的 pkJpeg）
const MAX_BYTES = 60 * 1024;
const MAX_ZOOM = 4;           // 再大就糊了：1024 ÷ 4 ＝ 256
const CENTER = { x: 0, y: 0 };
const NOTE = '只有跟你同一个 Pocket 的人看得到';

/** 换照片没成功的原因 → 画面上的字；没特别写的用 other 那句。 */
export const photoFailText = (reason, other) => ({
  limited: '今天换太多次了，明天再试', unclaimed: '先开始同步，才能换头像', relogin: failText('relogin'), switched: failText('switched'),
}[reason] ?? other);

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// 过了界线 e 只走 1 − 1／(0.55e＋1)：刚过几乎 1:1，越拖越慢，最多 1（同 iOS 捲到底的手感）；unsoft 反过来
const past = (v, lo, hi, f) => { const edge = clamp(v, lo, hi); return edge + Math.sign(v - edge) * f(Math.abs(v - edge)); };
const soft = (v, lo, hi) => past(v, lo, hi, (e) => 1 - 1 / (0.55 * e + 1));
const unsoft = (v, lo, hi) => past(v, lo, hi, (e) => (1 / (1 - Math.min(e, 0.999)) - 1) / 0.55);
const room = (size, s) => Math.max(0, (size * s - 1) / 2);

function fit(view, box, f, at) {
  const s = f(view.s, 1, MAX_ZOOM);
  const one = (v, c, size) => f(c + (v - c) * (s / view.s), -room(size, s), room(size, s));
  return { x: one(view.x, at.x, box.w), y: one(view.y, at.y, box.h), s };
}
/** 收回界线里：1–4 倍，圆圈里不露空白。at＝缩的时候不动的那一点（手指中间）。 */
export const limitView = (view, box, at = CENTER) => fit(view, box, clamp, at);
/** 手指还按着时画在哪里：界线外有阻力。 */
export const rubber = (view, box, at = CENTER) => fit(view, box, soft, at);
/** rubber 反过来：从画面上现在的样子接着拖。 */
export function unrubber(view, box, at = CENTER) {
  const s = unsoft(view.s, 1, MAX_ZOOM);
  const one = (v, c, size) => c + (unsoft(v, -room(size, view.s), room(size, view.s)) - c) * (s / view.s);
  return { x: one(view.x, at.x, box.w), y: one(view.y, at.y, box.h), s };
}
/** 手指中间从 from 到 to、距离变 ratio 倍：原来按着的那一点跟着走。 */
export const pinch = (view, from, to, ratio) => ({ x: to.x + (view.x - from.x) * ratio, y: to.y + (view.y - from.y) * ratio, s: view.s * ratio });
/** 一打开：正中间，放大到跟画面一样宽（wide＝画面多宽），最多 1.5 倍。 */
export const startView = (box, wide) => ({ ...CENTER, s: clamp(wide / box.w, 1, 1.5) });
/** 圆圈框到照片的哪一块（short＝照片短边几点）。 */
export function cropRect(view, box, short) {
  const side = short / view.s;
  const one = (v, size) => clamp((size / 2 - v / view.s) * short - side / 2, 0, size * short - side);
  return { x: one(view.x, box.w), y: one(view.y, box.h), side };
}
/** 先把照片缩到多大再裁：短边最多 1024、长边最多 4096（手机的画布不能太大）。 */
export function workSize(w, hgt) {
  const k = Math.min(1, 1024 / Math.min(w, hgt), 4096 / Math.max(w, hgt));
  return [w, hgt].map((n) => Math.max(1, Math.round(n * k)));
}

function paper(w, hgt) {
  const canvas = h('canvas');
  canvas.width = w;
  canvas.height = hgt;
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  return [canvas, pen];
}

/** 选好的档 → 画布（转好方向、缩小、透明的地方涂白）。不是照片、打不开 → 丢错。 */
export async function loadPhoto(file) {
  const url = URL.createObjectURL(file);
  let late = 0;
  try {
    const img = h('img');
    await new Promise((ok, no) => { img.addEventListener('load', ok); img.addEventListener('error', no); late = setTimeout(no, 20000); img.src = url; }); // 不用 decode()：大照片会整张解开
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty');
    const [w, hgt] = workSize(img.naturalWidth, img.naturalHeight);
    const [canvas, pen] = paper(w, hgt);
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, w, hgt);
    pen.drawImage(img, 0, 0, w, hgt);
    pen.getImageData(0, 0, 1, 1); // 有些 SVG 画得上去、读不出来：在这里就知道
    return canvas;
  } finally { clearTimeout(late); URL.revokeObjectURL(url); }
}

/** 裁下那一块 → 256×256 的 JPEG（base64）。一半一半缩才不会有锯齿；太大就降品质。画布重画过，拍照的地点、时间都不在里面。 */
export function toJpeg(canvas, { x, y, side }) {
  let from = [canvas, x, y, side];
  let next;
  do {
    next = Math.max(SIZE, Math.round(from[3] / 2));
    const [small, pen] = paper(next, next);
    pen.drawImage(from[0], from[1], from[2], from[3], from[3], 0, 0, next, next);
    from = [small, 0, 0, next];
  } while (next > SIZE);
  let out = '';
  for (const quality of [0.82, 0.7, 0.55, 0.4]) {
    const [head, data] = from[0].toDataURL('image/jpeg', quality).split(',');
    if (head !== 'data:image/jpeg;base64' || !data) throw new Error('no jpeg');
    out = data;
    if ((out.length * 3) / 4 <= MAX_BYTES) break;
  }
  return out;
}

/** 开那一页。canvas＝loadPhoto 给的；send(jpeg) 回 { ok } 或 { ok: false, reason }，成功才关、叫 onDone()。 */
export function openAvatarCrop(canvas, { send, onDone }) {
  if (document.querySelector('[data-db-closed]')) return; // 阻挡画面已经在了
  const opener = document.activeElement;
  const short = Math.min(canvas.width, canvas.height);
  const box = { w: canvas.width / short, h: canvas.height / short };
  canvas.className = 'crop-pic';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { width: `${box.w * 100}%`, height: `${box.h * 100}%`, left: `${(1 - box.w) * 50}%`, top: `${(1 - box.h) * 50}%` });

  const title = h('h2', { class: 'crop-title', id: 'crop-title', tabindex: '-1' }, '头像');
  const tip = h('span', null, '拖一下、两指放大，把脸放中间');
  const band = h('div', { class: 'crop-band' }, h('div', { class: 'crop-stage' }, canvas, h('i', { class: 'crop-hole' })), h('p', { class: 'crop-tip' }, tip));
  const note = h('p', { class: 'crop-note' }, NOTE);
  const no = h('button', { type: 'button', class: 'crop-no pressable', on: { click: () => dismiss() } }, '取消');
  const ok = h('button', { type: 'button', class: 'crop-ok pressable', on: { click: () => use() } }, '用这张');
  const el = h('div', { class: 'crop-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'crop-title' },
    title, band, h('div', { class: 'crop-foot' }, note, h('div', { class: 'crop-buttons' }, no, ok)));
  trapFocus(el, el);

  // ---------- 照片在哪里 ----------
  let size = 1; // 圆圈直径几点
  let shown = null; // 画面上现在的样子
  let view = null; // 放手以后会停在哪里：送出去的是这个
  let raw = null; // 没算阻力的位置（手指按着时）
  let grip = null; // 上一刻手指的中间、两指的距离
  let frame = 0;
  let sending = false;
  let closed = false;
  const fingers = new Map();

  function show(v) {
    shown = v;
    canvas.style.transform = `translate(${(v.x / box.w) * 100}%, ${(v.y / box.h) * 100}%) scale(${v.s})`;
  }
  function measure() {
    size = clamp(Math.min(band.clientWidth - 56, band.clientHeight - 2 * (tip.offsetHeight + 24)), 120, 328);
    band.style.setProperty('--d', `${size}px`);
  }
  /** 弹到 to：每一格补上剩下的一部分，随时可以停。 */
  function glide(to) {
    view = to;
    if (reducedMotion()) { show(to); return; }
    let last = 0;
    const step = (now) => {
      const left = last ? Math.exp((last - now) / 70) : 1;
      last = now;
      const part = (k) => to[k] + (shown[k] - to[k]) * left;
      const next = { x: part('x'), y: part('y'), s: part('s') };
      const arrived = Math.max(...['x', 'y', 's'].map((k) => Math.abs(next[k] - to[k]))) < 0.0005;
      show(arrived ? to : next);
      frame = arrived ? 0 : requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }
  const place = (e) => {
    const r = band.getBoundingClientRect();
    return { x: (e.clientX - r.left - r.width / 2) / size, y: (e.clientY - r.top - r.height / 2) / size };
  };
  function hold() {
    const [a, b = a] = [...fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: a === b ? 0 : Math.max(0.05, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  /** 手指多一根、少一根：从现在的样子重新算起，不会跳；都放开就弹回界线里。 */
  function regrip() {
    cancelAnimationFrame(frame);
    if (!fingers.size) { glide(limitView(raw, box, grip)); return; }
    grip = hold();
    raw = unrubber(shown, box, grip);
  }
  // 手势挂在照片那一整块，不挂在照片上
  band.addEventListener('pointerdown', (e) => {
    if (sending || closed || fingers.size > 1 || (e.pointerType === 'mouse' && e.button)) return;
    try { band.setPointerCapture(e.pointerId); } catch { /* 手指刚好放开了 */ }
    fingers.set(e.pointerId, place(e));
    regrip();
  });
  band.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, place(e));
    const now = hold();
    raw = pinch(raw, grip, now, now.gap ? now.gap / grip.gap : 1);
    grip = now;
    show(rubber(raw, box, now));
  });
  const letGo = (e) => { if (fingers.delete(e.pointerId)) regrip(); };
  band.addEventListener('pointerup', letGo);
  band.addEventListener('pointercancel', letGo);
  band.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (sending || fingers.size) return;
    cancelAnimationFrame(frame);
    const at = place(e);
    const turn = clamp(e.deltaY * (e.deltaMode ? 16 : 1), -100, 100);
    view = limitView(pinch(shown, at, at, Math.exp(-turn * (e.ctrlKey ? 0.01 : 0.002))), box, at); // ctrlKey＝触控板两指开合
    show(view);
  }, { passive: false });

  // ---------- 用这张 ----------
  function busy(on) {
    sending = on;
    ok.disabled = on;
    no.disabled = on;
    ok.textContent = '用这张';
  }
  async function use() {
    if (sending || closed) return;
    if (fingers.size) { fingers.clear(); regrip(); } // 还按着：当他放手了
    busy(true);
    note.textContent = NOTE;
    note.classList.remove('is-error');
    const slow = setTimeout(() => { ok.textContent = '正在换…'; }, 1000);
    let r;
    try { r = await send(toJpeg(canvas, cropRect(view, box, short))); } catch { r = { ok: false }; }
    clearTimeout(slow);
    if (closed) return;
    busy(false);
    if (r.ok) { handle.close(); onDone(); return; }
    note.textContent = photoFailText(r.reason, '没传上去，再试一次');
    note.classList.add('is-error');
    announce(note.textContent);
    ok.focus({ preventScroll: true });
  }

  const dismiss = () => { if (!sending) handle.close(); };
  const seen = new ResizeObserver(measure);
  const handle = pushLayer({
    element: el,
    onDismiss: dismiss,
    onClose: () => {
      closed = true;
      cancelAnimationFrame(frame);
      seen.disconnect();
      window.removeEventListener('jizhang:blocked', handle.close);
      setCropBar(false);
      el.classList.remove('is-visible');
      const remove = () => { el.remove(); canvas.width = 0; canvas.height = 0; }; // iPhone 的画布记忆体要自己还
      el.addEventListener('transitionend', (e) => { if (e.target === el) remove(); });
      setTimeout(remove, 450); // 后备
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
    },
  });
  window.addEventListener('jizhang:blocked', handle.close);
  setCropBar(true);
  document.body.append(el);
  measure();
  seen.observe(band);
  view = startView(box, band.clientWidth / size);
  show(view);
  title.focus({ preventScroll: true });
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) el.classList.add('is-visible'); }));
}
