// 新图标（用户 2026-12-20 给的钱包＋$，跟 C 款开场同一套）：大小、不透明、每个地方都有接上
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const at = (p) => new URL(`../${p}`, import.meta.url);
const ICONS = { 'icons/icon-32.png': 32, 'icons/icon-180.png': 180, 'icons/icon-192.png': 192, 'icons/icon-512.png': 512, 'icons/icon-maskable-512.png': 512 };

test('图标：正方形、大小对、没有透明（iPhone 会把透明变黑）；底是黄绿、中间是黑钱包（旧图标没有换掉会红）', async () => {
  const { decodeTopRows } = await import('./helpers/png.js');
  for (const [f, n] of Object.entries(ICONS)) {
    const b = readFileSync(at(f));
    assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [n, n], `${f} 的大小`);
    assert.equal(b[25], 2, `${f}：RGB，没有透明`);
    const img = decodeTopRows(b, n, f);
    const corner = img.px(1, 1);
    assert.ok(corner[0] > 215 && corner[1] > 235 && corner[2] < 170, `${f} 角落是黄绿：${corner}`);
    const body = img.px(Math.round(n * 0.4), Math.round(n * 0.62));
    assert.ok(body.slice(0, 3).every((v) => v < 60), `${f} 钱包是黑的：${body}`);
  }
});

test('index.html 有网页小图标与主屏幕图标；manifest 三张照旧；没人用的旧 svg 已删', () => {
  const html = readFileSync(at('index.html'), 'utf8');
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="32x32" href="icons/icon-32.png">'));
  assert.ok(html.includes('<link rel="apple-touch-icon" href="icons/icon-180.png">'));
  const man = JSON.parse(readFileSync(at('manifest.webmanifest'), 'utf8'));
  assert.deepEqual(man.icons.map((i) => [i.src, i.sizes, i.purpose]), [
    ['icons/icon-192.png', '192x192', 'any'], ['icons/icon-512.png', '512x512', 'any'], ['icons/icon-maskable-512.png', '512x512', 'maskable'],
  ]);
  for (const f of ['icons/icon.svg', 'icons/icon-maskable.svg']) assert.equal(existsSync(at(f)), false, f);
});
