// 拍单据、传截图（v6.2）：手机上先把图处理好（js/ui/photo-file.js）。假的图和画布，没有真的照片；真的 JPEG 用无头浏览器另外试。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photoSize, readPhoto, thumbSize } from '../js/ui/photo-file.js';
import { FakeNode, fakeDom, fire } from './helpers/fake-dom.js';

test('送出去的图：短边最多 1176、长边最多 2400，小的不放大', () => {
  for (const [w, h, want] of [[6048, 8064, [1176, 1568]], [8064, 6048, [1568, 1176]], [1170, 2532, [1109, 2400]], [1000, 12000, [200, 2400]], [300, 200, [300, 200]], [20000, 1, [2400, 1]]]) {
    assert.deepEqual(photoSize(w, h), want, `${w}×${h}`);
  }
});

test('讯息里的小图多大：直的高 208、宽 104–156；横的、方的宽 208、高 116–208', () => {
  for (const [w, h, want] of [[3000, 4000, [156, 208]], [1170, 2532, [104, 208]], [300, 500, [125, 208]], [999, 1000, [156, 208]], [4000, 3000, [208, 156]], [1000, 1000, [208, 208]], [5000, 1000, [208, 116]]]) {
    assert.deepEqual(thumbSize(w, h), want, `${w}×${h}`);
  }
});

/** 假的图、画布、网址。size(品质)＝压出来几个 byte。 */
async function stage(fn, { pic = { w: 3000, h: 4000 }, size = () => 300, tainted = false } = {}) {
  const keep = ['document', 'Node', 'FileReader'].map((k) => [k, globalThis[k]]);
  const d = fakeDom();
  const make = d.doc.createElement;
  const st = { live: new Map(), drew: [], asked: [], canvases: [], imgs: [], n: 0 };
  const url = [URL.createObjectURL, URL.revokeObjectURL];
  URL.createObjectURL = (b) => { const u = `blob:${++st.n}`; st.live.set(u, b); return u; };
  URL.revokeObjectURL = (u) => { assert.ok(st.live.delete(u), `还了两次：${u}`); };
  d.doc.createElement = (t) => {
    const e = make(t);
    if (t === 'img') {
      st.imgs.push(e);
      let src;
      Object.defineProperty(e, 'src', { get: () => src, set: (v) => { src = v; Object.assign(e, { naturalWidth: pic?.w ?? 0, naturalHeight: pic?.h ?? 0 }); queueMicrotask(() => fire(e, pic ? 'load' : 'error')); } });
    }
    if (t === 'canvas') {
      st.canvases.push(e);
      const ctx = { fillRect: (...a) => st.drew.push(['底', ctx.fillStyle, ...a]), drawImage: (from, ...a) => st.drew.push([from.tagName, ...a, ctx.imageSmoothingQuality]) };
      e.getContext = () => ctx;
      e.toBlob = (cb, type, q) => {
        if (tainted) throw new Error('SecurityError');
        st.asked.push([type, q, e.width, e.height]);
        const n = size(q, e);
        setImmediate(() => cb(n === null ? null : { size: n, type, tag: `${e.width}@${q}` }));
      };
    }
    return e;
  };
  Object.assign(globalThis, {
    document: d.doc, Node: FakeNode,
    FileReader: class { readAsDataURL(b) { setImmediate(() => { this.result = `data:image/jpeg;base64,${b.tag}`; this.onload(); }); } },
  });
  try { await fn(st); } finally {
    [URL.createObjectURL, URL.revokeObjectURL] = url;
    for (const [k, v] of keep) if (v === undefined) delete globalThis[k]; else globalThis[k] = v;
  }
}
const JPG = { name: '假的.jpg', type: 'image/jpeg' };

test('选好的那一下只读多大，什么都还没画；是截图（PNG）还是照片也知道', () => stage(async (st) => {
  const p = await readPhoto(JPG);
  assert.deepEqual([p.w, p.h, p.png, p.src], [3000, 4000, false, 'blob:1']);
  assert.deepEqual([st.canvases.length, st.drew.length], [0, 0]);
  assert.equal((await readPhoto({ type: 'image/png' })).png, true);
}));

test('不是图、坏掉的、没有大小的 → 丢错，网址还掉', async () => {
  for (const pic of [null, { w: 0, h: 0 }, { w: 10, h: 0 }]) {
    await stage(async (st) => { await assert.rejects(readPhoto(JPG)); assert.equal(st.live.size, 0); }, { pic });
  }
});

test('处理：先涂白再画一次、只缩一次；小图另外做一张（3 倍），直的看上面那截', () => stage(async (st) => {
  const p = await readPhoto(JPG);
  const got = await p.make();
  assert.deepEqual(st.drew, [
    ['底', '#fff', 0, 0, 1176, 1568], ['IMG', 0, 0, 1176, 1568, 'high'],
    ['CANVAS', 0, 0, 1176, 1568, 0, 0, 468, 624, 'high'],
  ]);
  assert.deepEqual(st.asked.sort((a, b) => b[2] - a[2]), [['image/jpeg', 0.8, 1176, 1568], ['image/jpeg', 0.8, 468, 624]]);
  assert.equal(got.jpeg, '1176@0.8', '只有 base64，没有前面那一段');
  assert.deepEqual([st.live.get(got.big).tag, st.live.get(got.small).tag], ['1176@0.8', '468@0.8']);
  assert.deepEqual(st.canvases.map((c) => c.width), [0, 0], '画布的记忆体还掉');
  assert.equal(p.make(), p.make(), '只做一次');
  p.drop();
  assert.equal(st.live.size, 0);
  p.drop();
}));

test('很长的截图只留上面那截当小图；很宽的留中间', async () => {
  await stage(async (st) => { await (await readPhoto(JPG)).make(); assert.deepEqual(st.drew[2].slice(1, 9), [0, 0, 200, 400, 0, 0, 312, 624]); }, { pic: { w: 1000, h: 12000 } });
  await stage(async (st) => { await (await readPhoto(JPG)).make(); const [x, y, w, h] = st.drew[2].slice(1, 5); assert.deepEqual([x, y, w, h].map(Math.round), [770, 0, 861, 480]); }, { pic: { w: 5000, h: 1000 } });
});

test('太大就降品质：0.8 → 0.65 → 0.5；base64 1,500,000 个字以内就停；0.5 还超过 2,000,000 → 丢错，不送出去', async () => {
  const kb = (chars) => (chars / 4) * 3;
  const big = (f) => (q, e) => (e.width === 1176 ? f(q) : 300);
  const tries = (st) => st.asked.filter((a) => a[2] === 1176).map((a) => a[1]);
  for (const [f, want] of [[() => kb(1_500_000), [0.8]], [(q) => kb(q > 0.7 ? 1_500_004 : 9), [0.8, 0.65]], [() => kb(2_000_000), [0.8, 0.65, 0.5]]]) {
    await stage(async (st) => { const p = await readPhoto(JPG); const { jpeg } = await p.make(); assert.deepEqual(tries(st), want); assert.equal(jpeg, `1176@${want.at(-1)}`); }, { size: big(f) });
  }
  await stage(async (st) => {
    const p = await readPhoto(JPG);
    await assert.rejects(p.make());
    p.drop();
    assert.deepEqual([st.live.size, st.canvases.map((c) => c.width)], [0, [0, 0]]);
  }, { size: big(() => kb(2_000_004)) });
});

test('浏览器压不出来、不准读 → 丢错；做到一半就丢掉的，做好以后网址也还', async () => {
  for (const o of [{ size: () => null }, { tainted: true }]) {
    await stage(async (st) => { const p = await readPhoto(JPG); await assert.rejects(p.make()); p.drop(); assert.equal(st.live.size, 0); assert.ok(st.canvases.every((c) => c.width === 0)); }, o);
  }
  await stage(async (st) => {
    const p = await readPhoto(JPG);
    const doing = p.make();
    p.drop();
    await doing.catch(() => {});
    assert.equal(st.live.size, 0);
  });
});
