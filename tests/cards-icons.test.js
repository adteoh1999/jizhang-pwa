// 卡包的图示（A1 Task 11；设计 §8「图示＝两张叠着的卡」）：导航岛的 tab-cards（线条／实心两组）、清单列的 card、shield。
// 路径一律照预览 docs/cards-loans/preview-tools/tp_cp_inject.js:17-24（TAB_SVG、CARD_GLYPH、SHIELD；<rect> 换成等价的 path）。
// tabIcon／icon 用手写的假 document（不依赖 DOM）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { ICON_NAMES, ICON_DATA, CATEGORY_ICON_CHOICES, ICON_LABELS, TAB_ICON_DATA, tabIcon, icon } from '../js/ui/icons.js';
import { rowIcon } from '../js/ui/cards-view.js';
import { TYPE_PRESETS } from '../js/cards.js';

const PATH_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9\s.,-]+$/;

// 预览 tp_cp_inject.js:17-19、21 的原字
const BACK = 'M7.5 4.8h11.2a2.3 2.3 0 0 1 2.3 2.3v7.4';
const FRONT = 'M5.3 8.3h11.4a2.3 2.3 0 0 1 2.3 2.3v6.6a2.3 2.3 0 0 1-2.3 2.3H5.3A2.3 2.3 0 0 1 3 17.2v-6.6a2.3 2.3 0 0 1 2.3-2.3Z';
const FRONT_SOLID = 'M5.3 7.4h11.4a3.2 3.2 0 0 1 3.2 3.2v6.6a3.2 3.2 0 0 1-3.2 3.2H5.3a3.2 3.2 0 0 1-3.2-3.2v-6.6a3.2 3.2 0 0 1 3.2-3.2Z M6.6 14.7h3.6a.9.9 0 0 1 0 1.8H6.6a.9.9 0 0 1 0-1.8Z';
const SHORT = 'M6.6 15.6h3.6';

function fakeDocument() {
  return {
    createElementNS: (ns, tag) => ({
      tag, ns, attrs: {}, children: [],
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(c) { this.children.push(c); },
    }),
  };
}
function withFakeDoc(fn) {
  const saved = globalThis.document;
  globalThis.document = fakeDocument();
  try { return fn(); } finally {
    if (saved === undefined) delete globalThis.document; else globalThis.document = saved;
  }
}
const ser = (n) => ({ tag: n.tag, ns: n.ns, attrs: n.attrs, children: n.children.map(ser) });

// ---------------- tab-cards ----------------
test('TAB_ICON_DATA[tab-cards]：线条版＝后面那张、前面那张、短线；实心版＝后面那张只描边（solidLine）＋前面那张只填色（短线挖空）；照预览原字、被冻结', () => {
  const d = TAB_ICON_DATA['tab-cards'];
  assert.ok(d, 'tab-cards');
  assert.deepEqual([...d.line], [BACK, FRONT, SHORT]);
  assert.deepEqual([...d.solidLine], [BACK]);
  assert.deepEqual([...d.solid], []);
  assert.deepEqual([...d.solidFlat], [FRONT_SOLID]);
  for (const v of [d, d.line, d.solidLine, d.solid, d.solidFlat]) assert.ok(Object.isFrozen(v));
  for (const p of [...d.line, ...d.solidLine, ...d.solid, ...d.solidFlat]) {
    assert.match(p, PATH_RE);
    assert.match(p.trim(), /^[Mm]/);
  }
  assert.ok(!ICON_NAMES.includes('tab-cards'), '导航图示不放在单版图示里');
});

test('TAB_ICON_DATA：导航图示顺序照 TABS（首页、统计、卡包、设置、个人）', () => {
  assert.deepEqual(Object.keys(TAB_ICON_DATA), ['tab-home', 'tab-stats', 'tab-cards', 'tab-settings', 'tab-me']);
});

test('tabIcon(tab-cards)：跟预览 TAB_SVG 同一棵树——线条组 3 条都不加属性；实心组先后面那张（只描边、不加任何属性）、再前面那张（填色 evenodd、不描边）', () => {
  withFakeDoc(() => {
    const svg = tabIcon('tab-cards');
    assert.deepEqual(svg.attrs, {
      viewBox: '0 0 24 24', width: '24', height: '24', fill: 'none', stroke: 'currentColor',
      'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
    });
    assert.equal(svg.children.length, 2);
    const [line, solid] = svg.children;
    assert.deepEqual(line.attrs, { class: 'tab-ic-line' });
    assert.deepEqual(line.children.map((p) => [p.tag, p.attrs]), [
      ['path', { d: BACK }], ['path', { d: FRONT }], ['path', { d: SHORT }],
    ]);
    assert.deepEqual(solid.attrs, { class: 'tab-ic-solid' });
    assert.deepEqual(solid.children.map((p) => [p.tag, p.attrs]), [
      ['path', { d: BACK }],
      ['path', { d: FRONT_SOLID, fill: 'currentColor', 'fill-rule': 'evenodd', stroke: 'none' }],
    ]);
  });
});

// 护栏：改动前（BASE 23351cd）用同一个假 document 与同一个序列化，记下三个旧图示的 sha256（暂存脚本 tmp/tp_t11_snap.mjs）。
// 加了 solidLine 之后，首页、统计、设置画出来的树（标签、属性、属性顺序、路径、子元素顺序）要一模一样。
const BASE_SHA = {
  'tab-home': '48023d28abb4dae6f336a0f852121b83f24bec381757c82e882bf9c29cba8a0e',
  'tab-stats': '23afd8f3e743c3f65d249d2a24fe37a058a4248ca7e99f0b0120df6d7ea79bcf',
  'tab-settings': '7ff8bf4efc37ba6ea8e5da25eee3514dd4f31537eeaaf0e6f1554fc0d40e71d4',
};
test('护栏 tabIcon：首页、统计、设置三个旧图示画出来的结果跟改动前完全一样', () => {
  withFakeDoc(() => {
    for (const [name, sha] of Object.entries(BASE_SHA)) {
      const json = JSON.stringify(ser(tabIcon(name)));
      assert.equal(createHash('sha256').update(json).digest('hex'), sha, name);
    }
  });
});

// ---------------- 单版图示 card、shield ----------------
// 预览 CARD_GLYPH 的 <rect x="3" y="6" width="18" height="12.5" rx="2.4"/> 换成 path；第 2、3 条照原字
const CARD_OUTLINE = 'M5.4 6h13.2a2.4 2.4 0 0 1 2.4 2.4v7.7a2.4 2.4 0 0 1-2.4 2.4H5.4a2.4 2.4 0 0 1-2.4-2.4V8.4a2.4 2.4 0 0 1 2.4-2.4Z';

test('icon card：外框是预览 rect 换算的 path、横线 M3 10h18、短线 M6.5 15h3.5；icon shield 照预览 SHIELD 两条', () => {
  assert.ok(ICON_DATA.card && ICON_DATA.shield, '有 card、shield 图示');
  assert.deepEqual([...ICON_DATA.card], [CARD_OUTLINE, 'M3 10h18', 'M6.5 15h3.5']);
  assert.deepEqual([...ICON_DATA.shield], ['M12 3.5l7 2.8v5.2c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6.3Z', 'M9 12l2.1 2.1L15.2 10']);
  for (const n of ['card', 'shield']) {
    assert.ok(ICON_NAMES.includes(n), n);
    assert.ok(Object.isFrozen(ICON_DATA[n]), n);
    for (const p of ICON_DATA[n]) assert.match(p, PATH_RE, n);
  }
});

// 走一遍外框路径（只认这条用到的 M h a v H V A Z），记下每一段的终点：要刚好是 x=3 y=6 宽 18 高 12.5 圆角 2.4 的圆角矩形
// 依 SVG 规格画 rect 的顺序（从左上圆角右边开始、顺时针）经过的 8 个点，圆角弧都是半径 2.4、顺时针（sweep 1），最后闭合。
function walk(d) {
  const tok = d.match(/[A-Za-z]|-?\d*\.?\d+/g);
  const pts = [];
  const arcs = [];
  let x = 0, y = 0, i = 0, closed = false;
  const num = () => Number(tok[i++]);
  while (i < tok.length) {
    const c = tok[i++];
    if (c === 'M') { x = num(); y = num(); }
    else if (c === 'h') x += num();
    else if (c === 'H') x = num();
    else if (c === 'v') y += num();
    else if (c === 'V') y = num();
    else if (c === 'a' || c === 'A') {
      const [rx, ry, rot, large, sweep] = [num(), num(), num(), num(), num()];
      const nx = num(), ny = num();
      arcs.push([rx, ry, rot, large, sweep]);
      if (c === 'a') { x += nx; y += ny; } else { x = nx; y = ny; }
    } else if (c === 'Z') { closed = true; continue; }
    else throw new Error(`没预期的指令 ${c}`);
    pts.push([x, y]);
  }
  return { pts, arcs, closed };
}

test('icon card 外框＝rect(3, 6, 18, 12.5, rx 2.4)：8 个点、4 个半径 2.4 的顺时针圆角、闭合', () => {
  assert.ok(ICON_DATA.card, '有 card 图示');
  const { pts, arcs, closed } = walk(ICON_DATA.card[0]);
  const want = [[5.4, 6], [18.6, 6], [21, 8.4], [21, 16.1], [18.6, 18.5], [5.4, 18.5], [3, 16.1], [3, 8.4], [5.4, 6]];
  assert.equal(pts.length, want.length);
  pts.forEach(([px, py], k) => {
    assert.ok(Math.abs(px - want[k][0]) < 1e-9 && Math.abs(py - want[k][1]) < 1e-9, `第 ${k} 点 ${px},${py} ≠ ${want[k]}`);
  });
  assert.deepEqual(arcs, [[2.4, 2.4, 0, 0, 1], [2.4, 2.4, 0, 0, 1], [2.4, 2.4, 0, 0, 1], [2.4, 2.4, 0, 0, 1]]);
  assert.ok(closed);
});

test('icon card、shield 画出来的 path 数照资料；card、shield 不进分类图示选单（CATEGORY_ICON_CHOICES、ICON_LABELS）', () => {
  withFakeDoc(() => {
    for (const n of ['card', 'shield']) {
      assert.ok(ICON_NAMES.includes(n), `有 ${n} 图示`);
      const svg = icon(n, 22);
      assert.deepEqual(svg.children.map((p) => p.attrs.d), [...ICON_DATA[n]], n);
    }
  });
  for (const n of ['card', 'shield']) {
    assert.ok(!CATEGORY_ICON_CHOICES.includes(n), n);
    assert.ok(!(n in ICON_LABELS), n);
  }
});

// Task 10 审核：rowIcon 可能回的每个 glyph 都要有图示，免得漏图示、画面悄悄空白（icon() 未知名称会退回 other 的三个点）。
test('rowIcon 的每个 glyph 都在 ICON_NAMES：照类型实际跑一遍（预设类型＋自己打的＋空），也扫原始码里写死的 glyph，两边要一样', () => {
  const types = [...TYPE_PRESETS, '学费', '其他', ''];
  const fromCalls = new Set(types.map((type) => rowIcon({ type }).glyph));   // rowIcon 只看 type
  const src = readFileSync(new URL('../js/ui/cards-view.js', import.meta.url), 'utf8');
  const fromSrc = new Set([...src.matchAll(/glyph:\s*'([^']+)'/g)].map((m) => m[1]));
  assert.ok(fromSrc.size > 0, '原始码里找得到 glyph');
  assert.deepEqual([...fromCalls].sort(), [...fromSrc].sort(), '实际跑到的 glyph 要涵盖原始码里写的全部');
  assert.deepEqual([...fromCalls].sort(), ['card', 'house', 'other', 'shield', 'transport']);
  for (const g of fromCalls) assert.ok(ICON_NAMES.includes(g), `缺图示 ${g}`);
});
