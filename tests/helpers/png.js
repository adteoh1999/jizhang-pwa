// 测试用的小 PNG 解码：只认 8 位元、RGB（色彩类型 2）或 RGBA（6）、不交错；其他格式一律 assert 失败（不默默算错）。
// 只还原最上面 rows 列（PNG 每列只依赖上一列，上面的列不用等下面的）。给 tests/startup-images 量开头图最上面有没有缝。
// scripts/build-startup-images.mjs 的 describeDiff 也在用（浅深两张不一样时说差在哪）：改介面要两边一起看。
import { inflateSync } from 'node:zlib';
import assert from 'node:assert/strict';

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

/** 解 PNG 最上面 rows 列 → { w, h, px(x, y) → [r, g, b] }（y 只能 < rows）。 */
export function decodeTopRows(buf, rows, label = 'PNG') {
  assert.deepEqual([...buf.subarray(0, 8)], SIG, `${label} 不是 PNG`);
  let off = 8;
  let ihdr = null;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], color: data[9], interlace: data[12] };
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  assert.ok(ihdr, `${label} 没有 IHDR`);
  assert.equal(ihdr.depth, 8, `${label} 位元深度要是 8`);
  assert.ok(ihdr.color === 2 || ihdr.color === 6, `${label} 色彩类型要是 2（RGB）或 6（RGBA）：${ihdr.color}`);
  assert.equal(ihdr.interlace, 0, `${label} 不能交错`);
  assert.ok(idat.length > 0, `${label} 没有 IDAT`);
  const { w, h } = ihdr;
  const n = Math.min(rows, h);
  const bpp = ihdr.color === 6 ? 4 : 3;
  const stride = w * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  assert.ok(raw.length >= n * (stride + 1), `${label} 资料不够 ${n} 列`);
  const out = Buffer.alloc(n * stride);
  for (let y = 0; y < n; y += 1) {
    const filter = raw[y * (stride + 1)];
    assert.ok(filter <= 4, `${label} 第 ${y} 列的滤镜 ${filter} 看不懂`);
    const src = y * (stride + 1) + 1;
    const cur = y * stride;
    const prev = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? out[cur + x - bpp] : 0;
      const b = y > 0 ? out[prev + x] : 0;
      const c = x >= bpp && y > 0 ? out[prev + x - bpp] : 0;
      let v = raw[src + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[cur + x] = v & 255;
    }
  }
  return {
    w,
    h,
    px(x, y) {
      assert.ok(y >= 0 && y < n && x >= 0 && x < w, `${label} 超出解开的范围：(${x}, ${y})`);
      const i = y * stride + x * bpp;
      return [out[i], out[i + 1], out[i + 2]];
    },
  };
}
