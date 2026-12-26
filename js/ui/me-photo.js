// 个人页身份卡的圆圈：点了放照片；已经有照片就问要换一张还是拿掉。裁照片那页在 avatar-crop.js。
import { h } from './dom.js';
import { icon } from './icons.js';
import { putPhoto } from './face-photo.js';
import { actionSheet, busyOverlay } from './dialogs.js';
import { showToast } from './toast.js';
import { animate, reducedMotion } from './motion.js';
import { loadPhoto, openAvatarCrop, photoFailText } from './avatar-crop.js';

const AGAIN = '换一张';
const DROP = '拿掉照片，用回字';

/** pockets＝createPockets 的 { mine, setPhoto }；initial＝没照片时的字。回 { el, enter() }：每次进个人页叫 enter()。 */
export function mePhoto({ store, pockets, sync, initial }) {
  const circle = h('span', { class: 'me-avatar', 'aria-hidden': 'true' }, initial);
  const btn = h('button', { type: 'button', on: { click: () => tap() } }, circle, h('span', { class: 'me-cam', 'aria-hidden': 'true' }, icon('camera', 15)));
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = ''; // 同一张可以再选一次
    if (file) open(file);
  });
  let opening = false;

  function paint() {
    putPhoto(circle, store.myPhoto());
    btn.setAttribute('aria-label', store.myPhoto() ? '换头像' : '放张照片');
  }
  function changed(text) {
    paint();
    if (!reducedMotion()) animate(btn, [{ transform: 'scale(.72)' }, { transform: 'none' }], { duration: 500, easing: 'cubic-bezier(.2, 1.5, .4, 1)' });
    showToast(text);
  }

  // 从点下去到 input.click() 中间不能等别的（读资料、播动画）：iPhone 只在刚点完的时候给开选单
  async function tap() {
    btn.focus({ preventScroll: true }); // Safari 点按钮不给焦点；关掉选单、裁照片页要回得来
    if (sync.status().state === 'unclaimed') { showToast(photoFailText('unclaimed')); return; }
    const want = store.myPhoto() ? await actionSheet({ actions: [{ label: AGAIN }, { label: DROP, style: 'destructive' }] }) : AGAIN;
    if (want === AGAIN) input.click();
    else if (want === DROP) drop();
  }

  async function drop() {
    const done = busyOverlay('正在拿掉…');
    const r = await pockets.setPhoto(null);
    done();
    if (r.ok) changed('用回字了');
    else showToast(photoFailText(r.reason, '没拿掉，再试一次'));
  }

  async function open(file) {
    if (opening) return;
    opening = true;
    let done = () => {};
    const slow = setTimeout(() => { done = busyOverlay('正在打开照片…'); }, 400);
    let canvas = null;
    try { canvas = await loadPhoto(file); } catch { /* 不是照片、坏掉的 */ }
    clearTimeout(slow);
    done();
    opening = false;
    if (canvas) openAvatarCrop(canvas, { send: pockets.setPhoto, onDone: () => changed('换好了') });
    else showToast('这张打不开，换一张试试');
  }

  paint();
  return { el: h('div', { class: 'me-photo' }, btn, input), enter: () => { paint(); return pockets.mine().then(paint); } };
}
