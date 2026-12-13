// 第 6 件 Task 12：主屏幕 App 的开头图（设计 §7.3）。
// 图由 scripts/build-startup-images.mjs 用无头 Chrome 拍 scripts/startup-render.html（只有底色、没有字），
// 存在顶层 startup/（不放 icons/：tests/sw-assets.test.js 会要求 icons/ 底下的 png 都进离线清单；开头图照设计不进）。
// 用户 12-13 上线后修改（用户同意改这个档的旧测试，账本 fix6）：开场不分深浅 → 每个大小只有一张（28 → 14），
// media 不写 prefers-color-scheme、档名不带深浅；开头图最上面不准有缝（量像素）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeTopRows } from './helpers/png.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const TOOL = join(root, 'scripts', 'build-startup-images.mjs');
const RENDER = join(root, 'scripts', 'startup-render.html');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

// 设计 §7.3 的尺寸表（点 × 倍率），顺序照表；下面另抄一份「像素」那栏互相核对
const TABLE = [
  { w: 440, h: 956, dpr: 3 },
  { w: 402, h: 874, dpr: 3 },
  { w: 420, h: 912, dpr: 3 },
  { w: 430, h: 932, dpr: 3 },
  { w: 393, h: 852, dpr: 3 },
  { w: 390, h: 844, dpr: 3 },
  { w: 428, h: 926, dpr: 3 },
  { w: 360, h: 780, dpr: 3 },
  { w: 414, h: 896, dpr: 3 },
  { w: 375, h: 812, dpr: 3 },
  { w: 414, h: 896, dpr: 2 },
  { w: 414, h: 736, dpr: 3 },
  { w: 375, h: 667, dpr: 2 },
  { w: 320, h: 568, dpr: 2 },
];
const TABLE_PX = ['1320×2868', '1206×2622', '1260×2736', '1290×2796', '1179×2556', '1170×2532', '1284×2778',
  '1080×2340', '1242×2688', '1125×2436', '828×1792', '1242×2208', '750×1334', '640×1136'];
const fileOf = (s) => `startup/${s.w}x${s.h}@${s.dpr}.png`;

// 只在测试里 import（import 本身不准有副作用，最后一条另开子程序检查）
async function sizes() {
  assert.ok(existsSync(TOOL), 'scripts/build-startup-images.mjs 还没有');
  const m = await import(pathToFileURL(TOOL).href);
  assert.ok(Array.isArray(m.STARTUP_SIZES), '要导出 STARTUP_SIZES 阵列');
  return m.STARTUP_SIZES;
}

const noHtmlComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
function attrsOf(s) {
  const o = {};
  for (const m of s.matchAll(/([\w-]+)="([^"]*)"/g)) o[m[1]] = m[2];
  return o;
}
function startupLinks(html) {
  return [...noHtmlComments(html).matchAll(/<link\b([^>]*)>/g)]
    .map((m) => attrsOf(m[1]))
    .filter((a) => a.rel === 'apple-touch-startup-image');
}
function headOf(html) {
  const a = html.indexOf('<head>');
  const b = html.indexOf('</head>');
  assert.ok(a >= 0 && b > a, '找不到 <head>…</head>');
  return html.slice(a, b);
}
// 开场不分深浅（用户 12-13）：media 不写 prefers-color-scheme，手机深色、浅色都符合
const MEDIA = /^\(device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\) and \(orientation: portrait\)$/;

function pngSize(buf, label) {
  assert.ok(buf.length >= 24, `${label} 太短`);
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `${label} 不是 PNG`);
  assert.equal(buf.toString('latin1', 12, 16), 'IHDR', `${label} 第一块不是 IHDR`);
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

// <div id="splash" …> 到跟它配对的 </div>（数 div 的开合）
function splashMarkup(html, label) {
  const s = noHtmlComments(html);
  const a = s.indexOf('<div id="splash"');
  assert.ok(a >= 0, `${label} 找不到 <div id="splash"`);
  assert.equal(s.indexOf('<div id="splash"', a + 1), -1, `${label} 的 #splash 只能有一个`);
  const re = /<\/?div\b[^>]*>/g;
  re.lastIndex = a;
  let depth = 0;
  let m;
  while ((m = re.exec(s))) {
    depth += m[0][1] === '/' ? -1 : 1;
    if (depth === 0) return s.slice(a, re.lastIndex);
  }
  return assert.fail(`${label} 的 #splash 没有关起来`);
}

const noCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
// 最内层的「选择器 { 宣告 }」（@media 里面的也抓得到）
function cssRules(css) {
  return [...noCssComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m) => ({ sels: m[1].split(',').map((x) => x.trim()), body: m[2].trim() }));
}
const hidesVisibility = (body) => body.split(';').some((d) => /^\s*visibility\s*:\s*hidden\s*$/.test(d));

// sw.js 离线清单 ASSETS 的每一项（写法同 tests/sw-assets.test.js）
function swAssets() {
  const m = read('sw.js').match(/const ASSETS = \[([\s\S]*?)\];/);
  assert.ok(m, 'sw.js 里找不到 ASSETS 数组');
  const assets = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  assert.ok(assets.length > 0, 'ASSETS 是空的');
  return assets;
}

function walk(rel) {
  const out = [];
  for (const name of readdirSync(join(root, rel))) {
    if (name.startsWith('.')) continue;
    const p = `${rel}/${name}`;
    if (statSync(join(root, p)).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

test('index.html：apple-touch-startup-image 的个数＝STARTUP_SIZES.length（开场不分深浅，每个大小一张）；每个 media 有 device-width、device-height、-webkit-device-pixel-ratio、orientation: portrait，不准有 prefers-color-scheme', async () => {
  const list = await sizes();
  const html = read('index.html');
  const links = startupLinks(html);
  assert.equal(links.length, list.length, '开头图 <link> 的个数');
  assert.equal(startupLinks(headOf(html)).length, links.length, '开头图 <link> 都要在 <head> 里');
  const seen = [];
  for (const l of links) {
    assert.doesNotMatch(l.media || '', /prefers-color-scheme/, `开场不分深浅，media 不写深浅：${l.media}`);
    const m = (l.media || '').match(MEDIA);
    assert.ok(m, `media 写法不对：${l.media}`);
    const [, w, h, dpr] = m;
    assert.equal(l.href, `startup/${w}x${h}@${dpr}.png`, 'href 要跟 media 的大小、倍率对上（不带深浅）');
    seen.push(`${w}x${h}@${dpr}`);
  }
  const want = list.map((s) => `${s.w}x${s.h}@${s.dpr}`);
  assert.deepEqual([...seen].sort(), [...want].sort(), '每个大小刚好一个 <link>');
});

test('每个 href 的档案存在，PNG 宽高（读 IHDR）＝ w×dpr、h×dpr', async () => {
  const list = await sizes();
  const hrefs = new Set(startupLinks(read('index.html')).map((l) => l.href));
  assert.equal(hrefs.size, list.length, '开头图 <link> 的个数');
  for (const s of list) {
    const f = fileOf(s);
    assert.ok(hrefs.has(f), `index.html 没有 ${f}`);
    assert.ok(existsSync(join(root, f)), `${f} 不存在`);
    assert.deepEqual(pngSize(readFileSync(join(root, f)), f), { w: s.w * s.dpr, h: s.h * s.dpr }, `${f} 的宽高`);
  }
});

// 用户 12-13：浅色开场最上面看得到一条缝（右上白光从状态栏下缘突然开始）。开头图是整个萤幕、用同一份 css 拍的，
// 所以量开头图：最上面那一列整列＝状态栏的平柠檬 #ECFF6E（每个通道差 ≤ 2），而且最上面 200 点里一列一列往下没有突然的跳动
// （任一行相邻两列每个通道差 ≤ 4；用户量到的缝是 #ECFF6F → #F6FFA6，差 55）。
const TOP_PT = 200;
const near = (p, q, tol) => p.every((v, k) => Math.abs(v - q[k]) <= tol);
test('开头图最上面没有缝：最上面一列整列是 #ECFF6E（±2）；最上面 200 点（淡出拉长时到淡完再往下 16 点）里相邻两列每个通道差 ≤ 4', async () => {
  const list = await sizes();
  const pt = Math.max(TOP_PT, fadeFromCss().fadeEnd + 16);   // 复审 N-9：淡出以后拉过 200 点，扫描也要盖到整段
  for (const s of list) {
    const f = fileOf(s);
    assert.ok(existsSync(join(root, f)), `${f} 不存在`);
    const img = decodeTopRows(readFileSync(join(root, f)), pt * s.dpr + 1, f);
    assert.equal(img.w, s.w * s.dpr, `${f} 的宽`);
    for (let x = 0; x < img.w; x += 1) {
      const p = img.px(x, 0);
      assert.ok(near(p, [0xEC, 0xFF, 0x6E], 2), `${f} 最上面一列 x=${x} 是 rgb(${p.join(', ')})，不是平柠檬 #ECFF6E`);
    }
    for (let x = 0; x < img.w; x += 3) {
      for (let y = 0; y < pt * s.dpr; y += 1) {
        const a = img.px(x, y);
        const b = img.px(x, y + 1);
        assert.ok(near(a, b, 4), `${f} 在 x=${x}、y=${y}→${y + 1} 突然从 rgb(${a.join(', ')}) 跳到 rgb(${b.join(', ')})`);
      }
    }
  }
});

// 顶端淡出层的数字直接从 css/app.css 读（.splash 的 --splash-lemon 第一层），开头图要跟它对得上：改了 css 没重拍开头图会红（fix6 审核 S1）。
// 回传 { flatEnd：最后一个不透明的位置、mid：透明度 0.5 的位置、fadeEnd：完全透明的位置 }（单位都是点）
function fadeFromCss() {
  const css = noCssComments(read('css/app.css'));
  const rule = cssRules(css).filter((r) => r.sels.length === 1 && r.sels[0] === '.splash');
  assert.equal(rule.length, 1, 'css 里 .splash 规则要刚好一条');
  const m = rule[0].body.match(/--splash-lemon\s*:\s*linear-gradient\(180deg,([^;]*?)\),\s*radial-gradient\(/);
  assert.ok(m, '找不到 --splash-lemon 的第一层（180deg 淡出层）');
  const stops = [...m[1].matchAll(/rgba\(236, 255, 110, ([\d.]+)\) (\d+)(?:px)?/g)].map((x) => [Number(x[1]), Number(x[2])]);
  assert.ok(stops.length >= 3, `淡出层的停点太少：${m[1]}`);
  const flat = stops.filter(([a]) => a === 1);
  const mid = stops.find(([a]) => a === 0.5);
  const end = stops.find(([a]) => a === 0);
  assert.ok(flat.length && mid && end, `淡出层要有不透明、0.5、完全透明三种停点：${JSON.stringify(stops)}（这是测试的假设，换淡出曲线要一起改测试）`);
  return { flatEnd: flat[flat.length - 1][1], mid: mid[1], fadeEnd: end[1] };
}
const blueRminusL = (img, s, pt) => img.px(img.w - 1 - 6 * s.dpr, pt * s.dpr)[2] - img.px(6 * s.dpr, pt * s.dpr)[2];

// 右减左（同一列、右边往内 6 点减左边往内 6 点的蓝色）＝白光透出来多少，上下的底色变化大致抵消。
// 12-13 量到：不透明那段是 0；淡到一半（124 点）约 18–24；淡完（184 点）约 22–40；一半÷淡完 0.59–0.82。
// 挡得到：不透明那段拉长、淡到一半那点往上移（没重拍开头图）。挡不到（复审 S-2）：只改淡完那点、只改 0.84／0.16、
// 改白光强度或 170deg 的颜色——这些不会红，所以改了开场颜色一律重跑 node scripts/build-startup-images.mjs。
test('开头图跟 css 的顶端淡出层对得上：不透明那段结束前 4 点整列是 #ECFF6E（±2）；淡到一半那点的白光至少有淡完那点的 0.4 倍', async () => {
  const F = fadeFromCss();
  const list = await sizes();
  for (const s of list) {
    const f = fileOf(s);
    assert.ok(existsSync(join(root, f)), `${f} 不存在`);
    const img = decodeTopRows(readFileSync(join(root, f)), F.fadeEnd * s.dpr + 1, f);
    const y = (F.flatEnd - 4) * s.dpr;
    for (let x = 0; x < img.w; x += 1) {
      const p = img.px(x, y);
      assert.ok(near(p, [0xEC, 0xFF, 0x6E], 2), `${f} 第 ${F.flatEnd - 4} 点那列 x=${x} 是 rgb(${p.join(', ')})：css 说到 ${F.flatEnd} 点都是平柠檬（开头图要重拍？）`);
    }
    const mid = blueRminusL(img, s, F.mid);
    const end = blueRminusL(img, s, F.fadeEnd);
    assert.ok(end >= 10 && mid >= 0.4 * end, `${f}：第 ${F.mid} 点白光 ${mid}、第 ${F.fadeEnd} 点 ${end}，跟 css 的淡出对不上（开头图要重拍？）`);
  }
});

// 反向检查：淡出层只盖最上面，右上白光要还在（不然把白光整个拿掉也会过上面那条）。淡完再往下 16 点（现在是 200 点），右边（往内 6 点）要比左边（往内 6 点）亮。
// 12-13 量到的余量：320×568@2 是 19（最小，以后调弱白光会最先红），其他 25–38。
test('开头图的右上白光还在：淡完再往下 16 点那一列，右边比左边的蓝色通道至少亮 10', async () => {
  const F = fadeFromCss();
  const list = await sizes();
  for (const s of list) {
    const f = fileOf(s);
    assert.ok(existsSync(join(root, f)), `${f} 不存在`);
    const pt = F.fadeEnd + 16;
    const img = decodeTopRows(readFileSync(join(root, f)), pt * s.dpr + 1, f);
    const y = pt * s.dpr;
    const left = img.px(6 * s.dpr, y);
    const right = img.px(img.w - 1 - 6 * s.dpr, y);
    assert.ok(right[2] - left[2] >= 10, `${f}：第 ${pt} 点右边 rgb(${right.join(', ')}) 没有比左边 rgb(${left.join(', ')}) 亮`);
  }
});

// fix6 审核 S3：工具说明「两张哪里不一样」时，解不开 PNG（例如 Chrome 改出 16 位元）不能把原本要报的错换成看不懂的 assert；标签由呼叫的人给
test('开头图工具 describeDiff：一样的图说「像素都一样」；解不开时回「解不开」＋标签、不丢错', async () => {
  const { describeDiff } = await import(pathToFileURL(TOOL).href);
  assert.equal(typeof describeDiff, 'function', '工具要导出 describeDiff');
  const s = { w: 320, h: 568, dpr: 2 };
  const png = readFileSync(join(root, fileOf(s)));
  assert.match(await describeDiff(png, png, s, ['甲', '乙']), /像素都一样/);
  const bad = Buffer.from('不是 PNG');
  const msg = await describeDiff(png, bad, s, ['浅色第一张', '浅色第二张']);
  assert.match(msg, /解不开/);
  assert.match(msg, /浅色第二张/, `要说是哪一张解不开：${msg}`);
  assert.doesNotMatch(msg, /\n/, `回一句话、不换行（复审 S-4）：${JSON.stringify(msg)}`);
});

// 复审 S-3：工具拍开头图前量「网页第一个画面」顶端的 webTopProblem 要有不开 Chrome 的测试。
// 做一张小 PNG（png.js 不验 CRC，CRC 写 0）：rows(y) 给第 y 列的颜色。
function tinyPng(w, h, rowColor) {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y += 1) {
    const c = rowColor(y);
    for (let x = 0; x < w; x += 1) c.forEach((v, k) => { raw[y * (1 + w * 3) + 1 + x * 3 + k] = v; });
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
test('开头图工具 webTopProblem：平的回 null；最上面一列不是柠檬、或第 2 列突然变亮（单数高漏光那种）要回一句话', async () => {
  const { webTopProblem } = await import(pathToFileURL(TOOL).href);
  assert.equal(typeof webTopProblem, 'function', '工具要导出 webTopProblem');
  const s = { w: 6, h: 210, dpr: 1 };
  const LEMON = [0xEC, 0xFF, 0x6E];
  assert.equal(await webTopProblem(tinyPng(6, 210, () => LEMON), s), null);
  // 真的开头图（最上面是平的）也要回 null
  const real = { w: 390, h: 844, dpr: 3 };
  assert.equal(await webTopProblem(readFileSync(join(root, fileOf(real))), real), null);
  // 12-13 量到的漏光：第 2 列从 #ECFF6E 变 #EEFF7E（差 16）
  const leak = await webTopProblem(tinyPng(6, 210, (y) => (y === 1 ? [0xEE, 0xFF, 0x7E] : LEMON)), s);
  assert.match(leak ?? '', /y=0→1/, `要抓到第 1→2 列：${leak}`);
  const top = await webTopProblem(tinyPng(6, 210, () => [0xF6, 0xFF, 0xA6]), s);
  assert.match(top ?? '', /最上面一列/, `最上面不是柠檬要抓到：${top}`);
  // 门槛跟上面「开头图最上面没有缝」那条一样：差 4 不算、差 5 算
  assert.equal(await webTopProblem(tinyPng(6, 210, (y) => (y >= 100 ? [0xEC, 0xFF, 0x72] : LEMON)), s), null, '差 4 不算缝');
  assert.match(await webTopProblem(tinyPng(6, 210, (y) => (y >= 100 ? [0xEC, 0xFF, 0x73] : LEMON)), s) ?? '', /y=99→100/, '差 5 算缝');
});

test('STARTUP_SIZES 跟设计 §7.3 的表一样（逐项；核对后删掉的要在设计 r3 同步删）', async () => {
  assert.deepEqual(TABLE.map((s) => `${s.w * s.dpr}×${s.h * s.dpr}`), TABLE_PX, '测试里抄的表：点 × 倍率要等于像素那栏');
  const list = await sizes();
  assert.deepEqual(list, TABLE);
});

test('开头图工具：档名不带深浅（startupFile → <w>x<h>@<dpr>.png，跟 index.html 的 href 同一个写法）；不再导出 STARTUP_SCHEMES', async () => {
  const m = await import(pathToFileURL(TOOL).href);
  assert.equal(m.STARTUP_SCHEMES, undefined, '开场不分深浅，不再分浅深两套');
  assert.equal(typeof m.startupFile, 'function');
  assert.equal(m.startupFile({ w: 390, h: 844, dpr: 3 }), '390x844@3.png');
  assert.equal(m.startupFile({ w: 320, h: 568, dpr: 2 }, 'jpg'), '320x568@2.jpg');
});

test('startup-render.html 的开场标记跟 index.html 的 #splash 逐字相同', () => {
  assert.ok(existsSync(RENDER), 'scripts/startup-render.html 还没有');
  const page = readFileSync(RENDER, 'utf8');
  const want = splashMarkup(read('index.html'), 'index.html');
  assert.ok(want.includes('splash-card') && want.includes('splash-status'), 'index.html 的 #splash 切得不完整');
  assert.equal(splashMarkup(page, 'startup-render.html'), want);
  // 只放开场那段标记：<body> 里除了开场什么都没有；不放 script（工具用 prefers-color-scheme 模拟浅、深各拍一次，两张要一模一样）
  const a = page.indexOf('<body>');
  const b = page.indexOf('</body>');
  assert.ok(a >= 0 && b > a, 'startup-render.html 找不到 <body>…</body>');
  assert.equal(noHtmlComments(page.slice(a + '<body>'.length, b)).trim(), want, '<body> 里只放开场');
  assert.doesNotMatch(page, /<script\b/i, '这页不放 script');
});

test('startup-render.html 把 .splash-word、.splash-status 设成 visibility: hidden；app.css 没有这条（开头图没有字，网页上的字照常出来）', () => {
  assert.ok(existsSync(RENDER), 'scripts/startup-render.html 还没有');
  const page = readFileSync(RENDER, 'utf8');
  assert.ok(noHtmlComments(page).includes('<link rel="stylesheet" href="../css/app.css">'), '要用 index.html 同一份 css/app.css');
  const styles = [...noHtmlComments(page).matchAll(/<style>([\s\S]*?)<\/style>/g)];
  assert.equal(styles.length, 1, '这页刚好一段 <style>');
  const rules = cssRules(styles[0][1]);
  for (const sel of ['.splash-word', '.splash-status']) {
    assert.ok(rules.some((r) => r.sels.includes(sel) && hidesVisibility(r.body)), `${sel} 要 visibility: hidden`);
  }
  for (const r of rules) {
    assert.ok(r.sels.every((x) => x === '.splash-word' || x === '.splash-status'), `这页的 <style> 只藏字：${r.sels.join(', ')}`);
  }
  for (const r of cssRules(read('css/app.css'))) {
    if (r.sels.some((x) => x.includes('.splash-word') || x.includes('.splash-status'))) {
      assert.ok(!hidesVisibility(r.body), `app.css 不准把开场的字藏起来：${r.sels.join(', ')}`);
    }
  }
});

test('开头图都在 startup/、icons/ 底下没有开头图；sw.js 的 ASSETS 没有 startup/ 的档', async () => {
  const list = await sizes();
  const hrefs = startupLinks(read('index.html')).map((l) => l.href);
  assert.equal(hrefs.length, list.length, '开头图 <link> 的个数');
  for (const h of hrefs) assert.match(h, /^startup\/[^/]+\.png$/, `开头图要放顶层 startup/：${h}`);
  assert.ok(existsSync(join(root, 'startup')), '没有 startup/ 资料夹');
  assert.deepEqual(walk('startup').sort(), [...hrefs].sort(), 'startup/ 里刚好是 index.html 用到的开头图（没有多的旧图，旧的 -light／-dark 已删）');
  const stray = walk('icons').filter((f) => /startup/i.test(f) || /\d+x\d+@\d(-(light|dark))?\.png$/.test(f));
  assert.deepEqual(stray, [], 'icons/ 底下不放开头图');
  assert.deepEqual(swAssets().filter((u) => u.includes('startup')), [], '开头图不进离线清单');
});

test('护栏：startup/ 底下的开头图一张都不准进 sw.js 的 ASSETS，sw.js 也不准另外快取（用户 12-13：进离线清单的话每个人每次更新都要多下载好几 MB 的开头图，Telegram 里也一样）', async () => {
  const list = await sizes();
  assert.ok(existsSync(join(root, 'startup')), '没有 startup/ 资料夹');
  const files = walk('startup');
  assert.equal(files.length, list.length, 'startup/ 底下的开头图张数（每个大小一张）');
  const assets = swAssets().map((u) => u.replace(/^\.\//, ''));
  for (const f of files) assert.ok(!assets.includes(f), `${f} 不准进离线清单`);
  assert.deepEqual(assets.filter((u) => /(^|\/)startup\//.test(u)), [], 'ASSETS 里不准有 startup/ 的档');
  // ASSETS 以外也不准写到 startup/（例如另外 cache.add）；注释里提到可以
  const code = read('sw.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  assert.doesNotMatch(code, /startup\//, 'sw.js 的程式不准提到 startup/');
});

test('import build-startup-images.mjs 不开 Chrome、不写档（只拿 STARTUP_SIZES）', () => {
  assert.ok(existsSync(TOOL), 'scripts/build-startup-images.mjs 还没有');
  // 另开一个 node：先把开子程序、写档、连网的函数都换成「记下来再丢错」，再 import 工具
  const probe = `
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const calls = [];
const block = (name) => () => { calls.push(name); throw new Error('blocked ' + name); };
for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) cp[k] = block('child_process.' + k);
for (const k of ['writeFileSync', 'writeFile', 'appendFileSync', 'appendFile', 'mkdirSync', 'mkdir', 'mkdtempSync', 'mkdtemp',
  'rmSync', 'rm', 'rmdirSync', 'unlinkSync', 'copyFileSync', 'cpSync', 'renameSync', 'createWriteStream']) fs[k] = block('fs.' + k);
for (const k of ['writeFile', 'appendFile', 'mkdir', 'mkdtemp', 'rm', 'rmdir', 'unlink', 'copyFile', 'cp', 'rename']) fs.promises[k] = block('fs.promises.' + k);
syncBuiltinESMExports();
globalThis.WebSocket = class { constructor() { calls.push('WebSocket'); throw new Error('blocked WebSocket'); } };
globalThis.fetch = block('fetch');
let n = -1;
let err = '';
try { n = (await import(${JSON.stringify(pathToFileURL(TOOL).href)})).STARTUP_SIZES.length; } catch (e) { err = String((e && e.message) || e); }
await new Promise((r) => setTimeout(r, 300));
process.stdout.write(JSON.stringify({ calls, n, err }));
`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 0, `子程序没正常结束：${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.err, '', 'import 时丢错');
  assert.deepEqual(out.calls, [], 'import 时不准开子程序、写档、连网');
  assert.equal(out.n, TABLE.length);
});
