// 头像圆圈里的照片：圆圈照旧先写字，照片盖在上面，载好才看得到；没有、坏掉就是字。
// 照片在手机里是 base64（store.photo）；每个版本只做一个 blob 网址，大家共用。
import { h } from './dom.js';

const urls = new Map(); // 版本号 → blob 网址
let read = () => null;

/** 照片从哪里拿（App 一开始给一次）：版本号 → base64 或 null。 */
export function photosFrom(fn) { read = fn; }

function urlOf(v) {
  const data = read(v);
  if (!data) return null; // 手机里已经没有（换了账号、他退出了）：以前做的网址也不给
  if (!urls.has(v)) {
    try {
      urls.set(v, URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/jpeg' })));
    } catch { return null; }
  }
  return urls.get(v);
}

/** 圆圈 el 换成版本 v 的照片（null＝拿掉，剩下字）。手机里还没有就先记着，到了 photoArrived 会放上去。 */
export function putPhoto(el, v) {
  if (v && el.getAttribute('data-av') === v && el.querySelector('img')) return; // 一样的不重放
  el.querySelector('img')?.remove();
  el.classList.remove('has-photo', 'is-still');
  if (!v) { el.removeAttribute('data-av'); return; }
  el.setAttribute('data-av', v);
  const src = urlOf(v);
  if (!src) return;
  const img = h('img', { alt: '', draggable: 'false', decoding: 'sync' });
  img.addEventListener('load', () => el.classList.add('has-photo'));
  img.addEventListener('error', () => img.remove());
  img.src = src;
  el.append(img);
  if (img.complete && img.naturalWidth) el.classList.add('has-photo', 'is-still'); // 重画：浏览器手上还有，不再淡一次
}

/** 版本 v 的照片刚存进手机：画面上在等它的圆圈都放上去。 */
export function photoArrived(v) {
  for (const el of document.querySelectorAll(`[data-av="${v}"]`)) putPhoto(el, v);
}
