// Task 9：账单列表里 TNG 自动记的账（tx.via === 'tng'）不显示分类图示，改显示真实的 TNG eWallet App 图标。
// 用户 2026-12-02 定案：圆角跟分类方块一样（沿用 .home-row-icon 的 12px，不另外设）、没有底色／阴影框／滤镜、浅深色一样；
// 列标题看 rowTitle（tests/home-tag.test.js），读屏在名称前多念「TNG 自动记账，」（rowTagView 给）；其他 via 值（例如以后的 applepay）照分类图示。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as home from '../js/ui/home.js';
import { rowIconAttr } from '../js/ui/icons.js';
import { css, blockAfter } from './helpers/css-tokens.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root));
const homeSrc = read('js/ui/home.js').toString('utf8');
const swSrc = read('sw.js').toString('utf8');

const THUMB = 'icons/tng-ewallet.jpg';
const ORIG = 'icons/tng-ewallet-512.jpg';
const README = 'icons/README-tng.txt';
const ORIG_SHA = 'ab210c41fcc03b9239fdbde0d931ae7b6036af9cfc32d466e8c3d75d0fb6abc1';
const THUMB_SHA = '62521674980a4a8a146a77e3fb54a19f953ac533b3ebe5376bbeb5c848028e9c';
const ORIG_URL = 'https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/4a/10/2d/4a102dcd-e2b3-b453-533c-df7136fb35ea/AppIcon-0-0-1x_U007ephone-0-6-0-85-220.png/512x512bb.jpg';

const CAT = { id: 'c-1', name: '餐饮', icon: 'food', deleted: false };
const GONE = { id: 'c-2', name: '旧分类', icon: 'food', deleted: true };

// ---------- rowIconKind ----------
test('rowIconKind 有导出', () => {
  assert.equal(typeof home.rowIconKind, 'function');
});

test('rowIconKind：via 是 tng → tng（不管分类在不在、删了没）', () => {
  assert.equal(home.rowIconKind({ via: 'tng' }, CAT), 'tng');
  assert.equal(home.rowIconKind({ via: 'tng' }, null), 'tng');
  assert.equal(home.rowIconKind({ via: 'tng' }, GONE), 'tng');
});

test('rowIconKind：其他 via（applepay、空、没有这栏、大写 TNG）照分类 → cat／muted', () => {
  for (const tx of [{ via: 'applepay' }, { via: null }, {}, { via: 'TNG' }, { via: '' }]) {
    assert.equal(home.rowIconKind(tx, CAT), 'cat', JSON.stringify(tx));
    assert.equal(home.rowIconKind(tx, null), 'muted', JSON.stringify(tx));
    assert.equal(home.rowIconKind(tx, GONE), 'muted', JSON.stringify(tx));
  }
});

test('rowIconKind 的 cat／muted 跟 rowIconAttr 一致（muted ⇔ data-icon 为 null）', () => {
  for (const cat of [CAT, GONE, null, { id: 'c-3', name: '怪图示', icon: 'nope', deleted: false }]) {
    assert.equal(home.rowIconKind({}, cat), rowIconAttr(cat) === null ? 'muted' : 'cat', JSON.stringify(cat));
  }
});

// ---------- home.js 原始码形状（fillRow 在 mountHome 闭包里，Node 没有 DOM，只能读原始码） ----------
function slice(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  assert.ok(s >= 0, `找不到 ${startMarker}`);
  assert.equal(src.indexOf(startMarker, s + 1), -1, `${startMarker} 不只一处`);
  const e = src.indexOf(endMarker, s + startMarker.length);
  assert.ok(e > s, `${startMarker} 之后找不到 ${JSON.stringify(endMarker)}`);
  return src.slice(s, e);
}
const rowSigSrc = () => slice(homeSrc, '  function rowSig(tx, cat) {', '\n  }\n');
// 图标那几行 2026-12-22 搬成 rowParts（Pocket 明细也用），跟 fillRow 接起来看
const fillRowSrc = () => slice(homeSrc, 'export function rowParts(tx, cat) {', '\n}\n') + slice(homeSrc, '  function fillRow(rec, tx) {', '\n  }\n');

test('rowSig 含 tx.via（via 变了列会重画；sig 一样才跳过）', () => {
  assert.match(rowSigSrc(), /\btx\.via\b/);
});

test('fillRow 用 rowIconKind(tx, cat) 决定图示', () => {
  assert.match(fillRowSrc(), /const kind = rowIconKind\(tx, cat\);/);
});

test('fillRow：tng 才画 TNG 图标格（aria-hidden）与 img（alt 空、40×40、非同步解码）', () => {
  const src = fillRowSrc();
  assert.match(src, /kind === 'tng'\s*\?\s*h\('span', \{ class: 'home-row-icon is-tng', 'aria-hidden': 'true' \},\s*h\('img', \{ src: '\.\/icons\/tng-ewallet\.jpg', alt: '', width: 40, height: 40, decoding: 'async' \}\)\)/);
  assert.equal(src.split("h('img'").length - 1, 1, '只有一个 img');
});

test('fillRow：非 tng 照旧画分类图示（muted 才加 is-muted、data-icon 用 rowIconAttr）', () => {
  const src = fillRowSrc();
  assert.match(src, /h\('span', \{ class: `home-row-icon\$\{kind === 'muted' \? ' is-muted' : ''\}`, 'data-icon': rowIconAttr\(cat\) \}, icon\(cat \? cat\.icon : 'other', 22\)\)/);
});

test('fillRow：「TNG 自动记账，」由 rowTagView 给，这里不再自己加一句（不念两次）', () => {
  assert.doesNotMatch(fillRowSrc().replace(/\/\/.*$/gm, ''), /自动记账/);
});

// ---------- CSS ----------
const TNG_SEL = '\n.home-row-icon.is-tng {';
const TNG_IMG_SEL = '\n.home-row-icon.is-tng img {';
const tngBlock = () => {
  assert.equal(css.split(TNG_SEL).length - 1, 1, '.home-row-icon.is-tng 规则只有一条');
  return blockAfter(css, TNG_SEL);
};

test('.home-row-icon.is-tng：不另设圆角、没有底色、没有阴影框、没有滤镜，overflow hidden 让图片跟着圆角裁', () => {
  const b = tngBlock();
  assert.doesNotMatch(b, /border-radius/, '圆角沿用分类方块');
  assert.doesNotMatch(b, /filter/);
  // 空白要放进预查里：写成 `:\s*(?!none…)` 的话 \s* 会回溯成零个字，「 none」也会被当成违规
  assert.doesNotMatch(b, /box-shadow\s*:(?!\s*none\s*(;|$))/, 'box-shadow 只能是 none');
  assert.doesNotMatch(b, /background(-color|-image)?\s*:(?!\s*none\s*(;|$))/, 'background 只能是 none');
  assert.match(b, /box-shadow:\s*none;/, '要拿掉 .home-row-icon 的淡框');
  assert.match(b, /overflow:\s*hidden;/);
});

// 改版 C（设计 §5.3，用户 2026-12-02 同意改这条）：分类改圆形，TNG 图标不跟着圆，另开一条规则给自己的 12px 圆角
const TNG_RADIUS_SEL = '\n.home-row .home-row-icon.is-tng {';
test('列上分类 40px 圆形；TNG 40px、自己的 12px 圆角（写在 .home-row .home-row-icon.is-tng，靠 overflow 裁）', () => {
  const cat = blockAfter(css, '\n.home-row .home-row-icon {');
  assert.match(cat, /width:\s*40px;\s*height:\s*40px;/);
  assert.match(cat, /border-radius:\s*50%;/);
  assert.equal(css.split(TNG_RADIUS_SEL).length - 1, 1, '.home-row .home-row-icon.is-tng 规则只有一条');
  const tng = blockAfter(css, TNG_RADIUS_SEL);
  assert.match(tng, /border-radius:\s*12px;/);
  // 尺寸沿用 40×40（缩图＝40×3 那条算的就是它），也不能加回底色、阴影、滤镜
  assert.doesNotMatch(tng, /width|height|filter|box-shadow|background/);
  // 要排在分类圆形规则之后（同一个元素两条都中，靠优先级 0,3,0 > 0,2,0；这里再锁顺序当保险）
  assert.ok(css.indexOf(TNG_RADIUS_SEL) > css.indexOf('\n.home-row .home-row-icon {'));
});

test('.home-row-icon.is-tng img：填满方块、block、不吃指标事件（不挡左滑、不被拖走）', () => {
  assert.equal(css.split(TNG_IMG_SEL).length - 1, 1);
  const b = blockAfter(css, TNG_IMG_SEL);
  assert.match(b, /width:\s*100%;/);
  assert.match(b, /height:\s*100%;/);
  assert.match(b, /display:\s*block;/);
  assert.match(b, /pointer-events:\s*none;/);
  assert.doesNotMatch(b, /filter|border-radius|box-shadow|background/);
});

test('is-tng 只出现在最外层规则（不在 @media／深色块里 → 浅深色一样）', () => {
  let n = 0;
  for (let i = css.indexOf('is-tng'); i >= 0; i = css.indexOf('is-tng', i + 1)) {
    const before = css.slice(0, i);
    const depth = (before.match(/\{/g) || []).length - (before.match(/\}/g) || []).length;
    assert.equal(depth, 0, `第 ${n + 1} 个 is-tng 在巢状区块里`);
    const selStart = before.lastIndexOf('}') + 1;
    assert.doesNotMatch(css.slice(selStart, css.indexOf('{', i)), /data-theme/);
    n += 1;
  }
  assert.ok(n >= 2, `is-tng 出现 ${n} 次`);
});

// ---------- 图档 ----------
function jpegSize(buf) {
  assert.equal(buf.readUInt16BE(0), 0xffd8, '不是 JPEG');
  let i = 2;
  while (i + 9 < buf.length) {
    assert.equal(buf[i], 0xff, `JPEG 标记错位 @${i}`);
    const m = buf[i + 1];
    if (m === 0xff) { i += 1; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error('找不到 SOF');
}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

test('原图 tng-ewallet-512.jpg：原封不动（sha256 对得上）、512×512', () => {
  assert.ok(existsSync(new URL(ORIG, root)), `缺 ${ORIG}`);
  const buf = read(ORIG);
  assert.equal(sha256(buf), ORIG_SHA);
  assert.deepEqual(jpegSize(buf), { width: 512, height: 512 });
});

test('缩图 tng-ewallet.jpg：边长＝列图示 CSS 尺寸 ×3（40×3＝120）、sha256 对得上', () => {
  assert.ok(existsSync(new URL(THUMB, root)), `缺 ${THUMB}`);
  const buf = read(THUMB);
  const cssSide = Number(blockAfter(css, '\n.home-row .home-row-icon {').match(/width:\s*(\d+)px;/)[1]);
  assert.deepEqual(jpegSize(buf), { width: cssSide * 3, height: cssSide * 3 });
  assert.equal(sha256(buf), THUMB_SHA);
});

test('README-tng.txt：两个档的来源、sha256、名称、开发者、取得日期、上架前提醒', () => {
  assert.ok(existsSync(new URL(README, root)), `缺 ${README}`);
  const t = read(README).toString('utf8');
  for (const s of [
    ORIG_URL, 'https://itunes.apple.com/lookup?id=1344696702&country=my',
    ORIG_SHA, THUMB_SHA, 'Touch ‘n Go eWallet', 'TNG Digital Sdn Bhd', '2026-12-02', 'sips -Z 120',
    '上架 App Store 前要先取得 TNG 同意或换回原创图示',
  ]) assert.ok(t.includes(s), `README 缺：${s}`);
});

test('README-tng.txt：上架前提醒的下一行是「网站一上线就公开」那句（用户 2026-12-02，逐字）', () => {
  const lines = read(README).toString('utf8').split('\n');
  const i = lines.findIndex((l) => l.includes('上架 App Store 前要先取得 TNG 同意或换回原创图示'));
  assert.ok(i >= 0, '找不到上架前提醒');
  assert.equal(lines[i + 1], '注意：网站一上线就公开（GitHub Pages 的公开仓库与网站），不用等上架；朋友打开 App 也看得到。');
});

// ---------- 离线快取 ----------
test('sw.js ASSETS 有缩图、没有 512 原图', () => {
  const m = swSrc.match(/const ASSETS = \[([\s\S]*?)\];/);
  assert.ok(m, 'sw.js 里找不到 ASSETS');
  const assets = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  assert.ok(assets.includes(`./${THUMB}`));
  assert.ok(!assets.includes(`./${ORIG}`));
});
