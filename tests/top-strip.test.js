// 主屏幕 App 最上面那条（index.html 的 .top-strip）。iOS 26 起，系统会在主屏幕网页 App 的最上面盖一层糊（scroll edge effect），
// 标题和按钮的上半截都糊掉（用户 2026-12-22 真机，iOS 27）；最上面有一条「固定、宽 ≥ 90%、高过 10px、有底色」的元素时，系统改用那个底色填满状态栏，不盖糊。
// 参考 https://github.com/rexdotsh/ios-pwa-top-blur ；规则照 WebKit LocalFrameView::fixedContainerEdges。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, light, mediaDark, attrDark } from './helpers/css-tokens.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const norm = (s) => s.replace(/\s+/g, ' ').trim();
const decls = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], norm(m[2])]));
// 提到 .top-strip 的规则：[外层的 @ 区块, 选择器, 内容]，照写的先后
const MIX = /\n@supports \(color: color-mix\(in srgb, red calc\(0\.5 \* 100%\), blue\)\) \{\n([\s\S]*?)\n\}/; // 混色那几条包在这里面，比对时当成拆开的
const RULES = [...css.replace(MIX, (all, inner) => `\n${inner}`).matchAll(/(?:^|\n)(@media [^{]+)\{\s*([^{}]*\.top-strip[^{}]*)\{([^{}]*)\}\s*\}|(?:^|\n)([^{}@]*\.top-strip[^{}]*)\{([^{}]*)\}/g)]
  .map((m) => (m[1] ? [norm(m[1]), norm(m[2]), decls(m[3])] : ['', norm(m[4]), decls(m[5])]));
const BASE = RULES.find(([at, sel]) => !at && sel === '.top-strip')?.[2] ?? {};

test('index.html：#app 后面紧接一条空的 .top-strip（一开始就在，不靠 JS），给读屏的藏起来；状态栏照旧是 default', () => {
  assert.match(html, /<div id="app"><\/div>\s*<div class="top-strip" aria-hidden="true"><\/div>/);
  assert.equal(html.split('top-strip').length - 1, 1, '只有一条');
  assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="default">/, 'black-translucent 会让糊一直在');
});

test('每一条提到 .top-strip 的规则都找得到（漏掉的话下面的检查不算数）', () => {
  assert.equal(RULES.length, css.split('.top-strip').length - 1);
  assert.ok(RULES.length >= 3);
});

test('用到混色（color-mix）的几条都包在 @supports 里：旧手机不认得时整条变透明、那层糊会回来，所以要退回平常那几条不透明的', () => {
  const inside = MIX.exec(css)?.[1] ?? '';
  assert.equal(inside.split('.top-strip').length - 1, 3);
  assert.equal(RULES.filter(([, , d]) => /color-mix/.test(d['background-color'] ?? '')).length, 3);
  assert.doesNotMatch(inside.replace(/[^{}]*\.top-strip \{[^{}]*\}/g, ''), /\S/, '里面只有这三条');
  assert.doesNotMatch(css.replace(MIX, ''), /\.top-strip \{[^}]*color-mix/);
});

test('长条：贴最上面、满宽、12px 高（系统要高过 10）、底色＝页面最上面的颜色，只宣告不画出来（不会切到标题和按钮）、不挡点按', () => {
  for (const [k, v] of [['position', 'fixed'], ['top', '0'], ['left', '0'], ['right', '0'], ['height', '12px'], ['background-color', 'var(--sky-top)'],
    ['-webkit-background-clip', 'text'], ['background-clip', 'text'], ['pointer-events', 'none']]) assert.equal(BASE[k], v, k);
  // 这些会让系统不认它、或改用别的颜色；transition 会让状态栏慢半拍
  for (const [, , d] of RULES) for (const k of ['opacity', 'visibility', 'backdrop-filter', '-webkit-backdrop-filter', 'filter', 'background', 'background-image', 'transition', 'animation', 'transform', 'width', 'max-width', 'clip-path', 'contain', 'content-visibility']) assert.ok(!(k in d), `不准有 ${k}`);
});

test('长条高过所有画面（子页面和面板 100、阻挡画面 300），低过开场（开场的状态栏照旧看开场自己的底色）', () => {
  const z = Number(BASE['z-index']);
  const splash = Number(/\n\.splash \{[^}]*z-index: (\d+)/.exec(css)[1]);
  const others = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter((m) => !/\.(?:top-strip|splash)\b/.test(m[1])).flatMap((m) => [...m[2].matchAll(/z-index:\s*(-?\d+)/g)].map((x) => Number(x[1])));
  assert.ok(others.includes(300) && others.length > 10);
  assert.ok(z > Math.max(...others), `长条 ${z}、其他最高 ${Math.max(...others)}`);
  assert.ok(z < splash, `长条 ${z}、开场 ${splash}`);
});

test('只在主屏幕 App 出现：平常藏着，只有 display-mode: standalone 才放出来（Telegram、Safari 照旧）', () => {
  assert.equal(BASE.display, 'none');
  assert.deepEqual(RULES.filter(([, , d]) => 'display' in d && d.display !== 'none').map(([at, sel, d]) => [at, sel, d]), [['@media (display-mode: standalone)', '.top-strip', { display: 'block' }]]);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(manifest.display, 'standalone');
});

// ---------- 面板、选单、对话框开着时：画面变暗，长条也要是变暗后的颜色 ----------
const rgba = (v) => {
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) return [...[0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)), 1];
  const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(v);
  assert.ok(m, `看不懂的颜色 ${v}`);
  return m.slice(1).map(Number);
};
const mixOf = (v) => /^(#[0-9A-F]{6}) (\d+)%$/.exec(v);
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));

test('--sky-dim-1、--sky-dim-2＝页面最上面的颜色盖上一层、两层变暗的遮罩（浅色、两块深色都要对）', () => {
  for (const [name, t] of [['浅', light], ['手机深色', mediaDark], ['选了深色', attrDark]]) {
    const dim = rgba(t['--dim']);
    const one = over(dim, rgba(t['--sky-top']));
    for (const [key, want] of [['--sky-dim-1', one], ['--sky-dim-2', over(dim, one)]]) {
      assert.ok(t[key], `${name} 要有 ${key}`);
      const got = rgba(t[key]);
      assert.equal(got[3], 1, '要不透明：太透明的话系统会自己再混一次');
      want.forEach((v, i) => assert.ok(Math.abs(v - got[i]) <= 1, `${name} ${key}：是 ${got.slice(0, 3)}，算出来 ${want.map(Math.round)}`));
    }
  }
});

test('--dim-mix 就是 --dim（换成 color-mix 看得懂的写法），三块都要对：Pocket 那一页变暗后的颜色靠它算', () => {
  for (const [name, t] of [['浅', light], ['手机深色', mediaDark], ['选了深色', attrDark]]) {
    const m = mixOf(t['--dim-mix']);
    assert.ok(m, `${name}：${t['--dim-mix']}`);
    assert.deepEqual([...rgba(m[1]).slice(0, 3), Number(m[2]) / 100], rgba(t['--dim']), name);
  }
});

// 小型比对：body 的直接子元素照先后排，选择器只准是「body:has(> .a.b ~ .c.d …)」这个形状；每条都包在 :where() 里（同分，后写的赢）
function colorFor(kids) {
  let color = BASE['background-color'];
  for (const [at, sel, d] of RULES) {
    if (sel === '.top-strip') continue;
    const m = /^:where\(body:has\(> ([^()]+)\)\) \.top-strip$/.exec(sel);
    assert.ok(m && !at, `没想到的写法：${at} ${sel}`);
    assert.deepEqual(Object.keys(d), ['background-color']);
    let i = -1;
    const hit = m[1].split(' ~ ').every((step) => {
      const want = step.split('.').slice(1);
      i = kids.findIndex((k, j) => j > i && want.every((c) => k.split(' ').includes(c)));
      return i >= 0;
    });
    if (hit) color = d['background-color'];
  }
  return color;
}

test('照画面叠的先后选颜色：开一层变暗一次、两层两次；上面再盖一整页的子页面或阻挡画面，就回到页面的颜色', () => {
  const [SKY, D1, D2] = ['var(--sky-top)', 'var(--sky-dim-1)', 'var(--sky-dim-2)'];
  const sheet = 'overlay overlay-modal is-visible', menu = 'overlay overlay-sheet is-visible', alert = 'overlay overlay-alert is-visible';
  const page = 'nav-page is-visible', block = 'overlay overlay-alert overlay-blocking is-visible';
  // Pocket 的明细页：上面淡淡一层它的颜色；没设到颜色时一定要退回平常的（变透明的话，那层糊会回来）
  const pk = 'nav-page pk-page tone-lilac is-visible';
  const P0 = 'color-mix(in srgb, var(--pk-tone, var(--sky-top)) calc(var(--pk-wash) * 100%), var(--sky-top))';
  const P1 = `color-mix(in srgb, var(--dim-mix), ${P0})`;
  const P2 = `color-mix(in srgb, var(--dim-mix), ${P1})`;
  for (const [name, kids, want] of [
    ['什么都没开', ['sky', 'splash'], SKY],
    ['面板', [sheet], D1], ['选单', [menu], D1], ['对话框', [alert], D1],
    ['正在滑进来、正在收掉（没有 is-visible）', ['overlay overlay-modal'], SKY],
    ['面板上再问一次', [sheet, menu], D2], ['面板上的对话框', [sheet, alert], D2],
    ['下面那层先收掉', ['overlay overlay-modal', menu], D1],
    ['子页面', [page], SKY], ['子页面上的面板', [page, sheet], D1], ['子页面上的面板再问一次', [page, sheet, menu], D2],
    ['Pocket', [pk], P0], ['Pocket 正在滑进来、正在收掉', ['nav-page pk-page tone-lilac'], SKY],
    ['Pocket 上的面板', [pk, sheet], P1], ['Pocket 上的选单', [pk, menu], P1], ['Pocket 上的面板再问一次', [pk, sheet, menu], P2],
    ['Pocket → 记一笔 → 分类页', [pk, sheet, page], SKY], ['Pocket → 记一笔 → 分类页 → 面板', [pk, sheet, page, sheet], D1], ['Pocket → 记一笔 → 分类页正在收掉', [pk, sheet, 'nav-page'], P1],
    ['Pocket 开着时跳出阻挡画面', [pk, block], SKY],
    ['记一笔 → 分类页', [sheet, page], SKY], ['记一笔 → 分类页 → 面板', [sheet, page, sheet], D1], ['记一笔 → 分类页 → 面板 → 再问一次', [sheet, page, sheet, menu], D2],
    ['记一笔 → 分类页正在收掉', [sheet, 'nav-page'], D1],
    ['阻挡画面', [block], SKY], ['面板开着时跳出阻挡画面', [sheet, block], SKY], ['两层开着时跳出阻挡画面', [page, sheet, menu, block], SKY],
  ]) assert.equal(colorFor(kids), want, name);
});
