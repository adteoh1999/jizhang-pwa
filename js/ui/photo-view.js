// 看大图（v6.2）：从讯息里那张小图长大，关掉缩回去。按哪里都能关，电脑多一个 Esc。样式在 css/app.css 的 .pview。
import { h } from './dom.js';
import { icon } from './icons.js';
import { pushLayer } from './nav.js';
import { trapFocus } from './dialogs.js';
import { animate, reducedMotion } from './motion.js';
import { setCropBar } from '../appearance.js';

const EASE = 'cubic-bezier(.32, .72, 0, 1)';
const CLOSE_MS = 280;
const SWAP_MS = 190;  // 快缩到底：小图先出来，大图再淡掉，圆角才不会跳
const READY_MS = 150; // 大图还没解开，最多等这么久

/** 大图多大、放哪（画面 W×H，top＝关掉那颗下面）。放不下的（比看得到的高 1.25 倍以上）照宽度、上下捲。 */
export function placePhoto(w, hgt, { W, H, top }) {
  const room = H - top - 34;
  const wide = W - 32;
  const tall = (wide * hgt) / w > room * 1.25;
  const width = tall ? wide : Math.min(wide, (room * w) / hgt);
  const height = (width * hgt) / w;
  return { w: width, h: height, y: tall ? top : Math.max(top, (H - height) / 2), tall };
}

/** src、w、h：那张图。thumb：讯息里的小图（大图开着时它藏起来）。 */
export function openPhotoView({ src, w, h: hgt, thumb }) {
  if (document.querySelector('[data-db-closed]') || thumb.classList.contains('is-gone')) return; // 阻挡画面在、上一次还在缩回去
  const pic = h('img', { class: 'pview-pic', src, alt: '你传的图' });
  const scroll = h('div', { class: 'pview-scroll' }, pic);
  const shut = h('button', { type: 'button', class: 'pview-close pressable', 'aria-label': '关掉大图' }, icon('close', 20));
  const el = h('div', { class: 'pview', role: 'dialog', 'aria-modal': 'true', 'aria-label': '大图', on: { click: () => handle.close() } }, scroll, shut);
  trapFocus(el, el);

  const width = window.innerWidth;
  let closed = false;
  let opening = null;
  const turned = () => { if (window.innerWidth !== width) handle.close(); }; // 手机转向：大小都变了
  const handle = pushLayer({ element: el, onClose });
  window.addEventListener('resize', turned);
  window.addEventListener('jizhang:blocked', handle.close);
  setCropBar(true);
  document.body.append(el);
  const at = placePhoto(w, hgt, { W: el.clientWidth, H: el.clientHeight, top: shut.offsetTop + 56 });
  Object.assign(pic.style, { width: `${at.w}px`, height: `${at.h}px` });
  scroll.style.paddingTop = `${at.y}px`;
  scroll.classList.toggle('is-tall', at.tall);
  shut.focus({ preventScroll: true });

  /** 大图缩到跟小图一样大、放在同一个位置时的 transform。 */
  function small() {
    const a = thumb.getBoundingClientRect();
    const b = pic.getBoundingClientRect();
    return { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})` };
  }
  function show() {
    if (closed) return;
    el.classList.add('is-on');
    thumb.classList.add('is-gone');
    if (!reducedMotion()) opening = animate(pic, [small(), { transform: 'none' }], { duration: 360, easing: EASE });
  }
  if (reducedMotion() || !pic.decode) show();
  else Promise.race([pic.decode().catch(() => {}), new Promise((r) => { setTimeout(r, READY_MS); })]).then(show); // 先解开，长大时才不会卡、不会空白

  function onClose() {
    closed = true;
    window.removeEventListener('resize', turned);
    window.removeEventListener('jizhang:blocked', handle.close);
    setCropBar(false);
    const shown = el.classList.contains('is-on');
    el.classList.remove('is-on');
    if (document.contains(thumb)) thumb.focus({ preventScroll: true });
    if (!shown || reducedMotion()) { thumb.classList.remove('is-gone'); el.remove(); return; }
    setTimeout(() => thumb.classList.remove('is-gone'), SWAP_MS);
    setTimeout(() => el.remove(), CLOSE_MS); // 先排好：下面就算出错，也不会留一层盖着
    const now = opening ? getComputedStyle(pic).transform || 'none' : 'none'; // 还在长大就关：从现在的样子缩回去
    opening?.cancel();
    animate(pic, [{ transform: now }, small()], { duration: CLOSE_MS, easing: EASE, fill: 'both' });
    animate(pic, [{ opacity: 1 }, { opacity: 0 }], { duration: CLOSE_MS - SWAP_MS, delay: SWAP_MS, fill: 'both' });
  }
}
