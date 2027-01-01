// 选好的照片、截图怎么打开、缩小、压成 JPEG（头像和「拍单据」共用）。图只放在内存：不存手机、不同步、不写日志。
import { h } from './dom.js';

const SMALL_X = 3;                   // 小图做画面大小的 3 倍，不拿大图缩着放，滑动才不卡
const QUALITY = [0.8, 0.65, 0.5];
const WANT_CHARS = 1_500_000;        // base64 几个字以内就不用再压
const MAX_CHARS = 2_000_000;         // 再多服务器不收（supabase/functions/ai-photo 的 PHOTO_IMAGE_MAX）
const chars = (blob) => Math.ceil(blob.size / 3) * 4;

/** 网址 → 知道宽高的 <img>（还没解开来画）。不是图、坏了、20 秒没动静 → 丢错。 */
export async function loadImg(url) {
  const img = h('img');
  let late = 0;
  try {
    await new Promise((ok, no) => { img.addEventListener('load', ok); img.addEventListener('error', no); late = setTimeout(no, 20000); img.src = url; }); // 不用 decode()：大照片会整张解开
  } finally { clearTimeout(late); }
  if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty');
  return img;
}

/** 新的画布。用完把宽高设成 0：iPhone 的画布记忆体要自己还。 */
export function paper(w, hgt) {
  const canvas = h('canvas');
  canvas.width = w;
  canvas.height = hgt;
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  return [canvas, pen];
}

/** 画到 w×hgt 的画布上：方向转好、透明的地方涂白。画布重画过，拍照的地点、时间都不在里面。 */
export function drawPhoto(img, [w, hgt]) {
  const [canvas, pen] = paper(w, hgt);
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, w, hgt);
  pen.drawImage(img, 0, 0, w, hgt);
  return [canvas, pen];
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** 送出去的图多大：短边最多 1176、长边最多 2400，小的不放大。 */
export function photoSize(w, hgt) {
  const k = Math.min(1, 1176 / Math.min(w, hgt), 2400 / Math.max(w, hgt));
  return [w, hgt].map((n) => Math.max(1, Math.round(n * k)));
}
/** 讯息里的小图在画面上多大（设计档 sizes.json）。 */
export const thumbSize = (w, hgt) => (w < hgt
  ? [Math.round(clamp((208 * w) / hgt, 104, 156)), 208]
  : [208, Math.round(clamp((208 * hgt) / w, 116, 208))]);

const toJpeg = (canvas, quality) => new Promise((ok, no) => { canvas.toBlob((b) => (b ? ok(b) : no(new Error('no jpeg'))), 'image/jpeg', quality); });
const base64 = (blob) => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = no;
  r.readAsDataURL(blob);
});

/**
 * 选好的档。只先读多大，马上回来；要画、要压的在 make()（会占住画面一下，等动作做完才叫）。打不开 → 丢错。
 * 回 { png, w, h, src（原档的网址）, make(), drop() }。
 * make()：只做一次。{ jpeg（base64）, big（看大图用的网址）, small（小图的网址） }；压不出来、怎么压都太大 → 丢错。
 * drop()：网址都还掉。
 */
export async function readPhoto(file) {
  const urls = new Set();
  let gone = false;
  const link = (blob) => { const u = URL.createObjectURL(blob); urls.add(u); if (gone) drop(); return u; };
  function drop() {
    gone = true;
    for (const u of urls) URL.revokeObjectURL(u);
    urls.clear();
  }
  const src = link(file);
  let img;
  try { img = await loadImg(src); } catch (e) { drop(); throw e; }
  const { naturalWidth: w, naturalHeight: hgt } = img;

  async function work() {
    const [canvas] = drawPhoto(img, photoSize(w, hgt));
    img = null; // 原图解开来很大，画好就放掉
    const [tw, th] = thumbSize(w, hgt);
    const [thumb, pen] = paper(tw * SMALL_X, th * SMALL_X);
    try {
      const k = Math.min(canvas.width / tw, canvas.height / th); // 填满、裁掉多的：直的看上面那截，横的看中间
      pen.drawImage(canvas, (canvas.width - tw * k) / 2, 0, tw * k, th * k, 0, 0, thumb.width, thumb.height);
      const small = await toJpeg(thumb, QUALITY[0]);
      let big;
      for (const q of QUALITY) {
        big = await toJpeg(canvas, q);
        if (chars(big) <= WANT_CHARS) break;
      }
      if (chars(big) > MAX_CHARS) throw new Error('too big');
      return { jpeg: await base64(big), big: link(big), small: link(small) };
    } finally {
      for (const c of [canvas, thumb]) { c.width = 0; c.height = 0; }
    }
  }
  let made = null;
  return { png: file.type === 'image/png', w, h: hgt, src, make: () => { made = made ?? work(); return made; }, drop };
}
