// 主屏幕 App 的开头图：网页出来之前 iOS 先显示这张。图由 scripts/build-startup-images.mjs 用无头 Chrome 拍 scripts/startup-render.html，
// 存在顶层 startup/（不放 icons/：tests/sw-assets.test.js 会要求 icons/ 底下的 png 都进离线清单；开头图照设计不进）。
// 2026-12-21 换 C 款时照新的改（用户同意）：开头图＝开场第一格（黑底＋$ 圆扣）。网页从状态栏下面开始，所以圆扣要往下移半个状态栏高，
// 接到网页时才不会跳；每个大小的状态栏高（bar）写在工具的 STARTUP_SIZES。开场不分深浅，每个大小只有一张。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeTopRows } from './helpers/png.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const TOOL = join(root, 'scripts', 'build-startup-images.mjs');
const RENDER = join(root, 'scripts', 'startup-render.html');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

// 设计 §7.3 的尺寸表（点 × 倍率），顺序照表；下面另抄一份「像素」那栏互相核对
const TABLE = [
  { w: 440, h: 956, dpr: 3, bar: 62 },
  { w: 402, h: 874, dpr: 3, bar: 62 },
  { w: 420, h: 912, dpr: 3, bar: 68 },
  { w: 430, h: 932, dpr: 3, bar: 59 },
  { w: 393, h: 852, dpr: 3, bar: 59 },
  { w: 390, h: 844, dpr: 3, bar: 47 },
  { w: 428, h: 926, dpr: 3, bar: 47 },
  { w: 360, h: 780, dpr: 3, bar: 50 },
  { w: 414, h: 896, dpr: 3, bar: 44 },
  { w: 375, h: 812, dpr: 3, bar: 47 },
  { w: 414, h: 896, dpr: 2, bar: 48 },
  { w: 414, h: 736, dpr: 3, bar: 20 },
  { w: 375, h: 667, dpr: 2, bar: 20 },
  { w: 320, h: 568, dpr: 2, bar: 20 },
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

// 圆扣的位置、大小照 js/splash-c.js 的 frame()：t＝0 时是半径 100 单位的圆，圆心在画布正中；单位＝min(.365 宽, .29 高) ÷ 400
test('开头图＝开场第一格：最上面整列是 #1C1C1B；黄绿圆扣的圆心在「状态栏下面那块」的正中（差 ≤ 1 点）、直径照 C 款（差 ≤ 2 点）；圆扣里有黑色的 $', async () => {
  const DARK = [0x1C, 0x1C, 0x1B];
  for (const s of await sizes()) {
    const f = fileOf(s);
    assert.ok(existsSync(join(root, f)), `${f} 不存在`);
    const H = s.h * s.dpr;
    const img = decodeTopRows(readFileSync(join(root, f)), H, f);
    assert.equal(img.w, s.w * s.dpr, `${f} 的宽`);
    const box = { x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
    for (let x = 0; x < img.w; x += 1) assert.deepEqual([...img.px(x, 0)].slice(0, 3), DARK, `${f} 最上面一列 x=${x}`);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < img.w; x += 1) {
        const p = img.px(x, y);
        if (p[0] > 200 && p[1] > 200) { box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y); }
      }
    }
    const web = s.h - s.bar;
    const unit = Math.min(0.365 * s.w, 0.29 * web) / 400;
    const cx = (box.x0 + box.x1 + 1) / 2 / s.dpr;
    const cy = (box.y0 + box.y1 + 1) / 2 / s.dpr;
    assert.ok(Math.abs(cx - s.w / 2) <= 1, `${f} 圆心 x ${cx}`);
    assert.ok(Math.abs(cy - (s.bar + web / 2)) <= 1, `${f} 圆心 y ${cy}，应该 ${s.bar + web / 2}`);
    for (const d of [box.x1 - box.x0 + 1, box.y1 - box.y0 + 1]) assert.ok(Math.abs(d / s.dpr - 200 * unit) <= 2, `${f} 直径 ${d / s.dpr}，应该 ${200 * unit}`);
    let ink = 0;
    const my = Math.round(cy * s.dpr);
    for (let x = Math.round((cx - 60 * unit) * s.dpr); x < (cx + 60 * unit) * s.dpr; x += 1) if (img.px(x, my)[0] < 60) ink += 1;
    assert.ok(ink > 0, `${f}：圆扣中间那列要碰到 $`);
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

test('STARTUP_SIZES 跟表一样（逐项；bar＝状态栏高，Apple 官方页没有这些数字，照一般资料填、要真机看）', async () => {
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
  assert.ok(want.includes('splash-canvas') && want.includes('splash-status'), 'index.html 的 #splash 切得不完整');
  assert.equal(splashMarkup(page, 'startup-render.html'), want);
  // <body> 里只放开场＋画它的那支（跟 index.html 同一支 js/splash-c.js）
  const a = page.indexOf('<body>');
  const b = page.indexOf('</body>');
  assert.ok(a >= 0 && b > a, 'startup-render.html 找不到 <body>…</body>');
  assert.equal(noHtmlComments(page.slice(a + '<body>'.length, b)).replace(/>\s+</g, '><').trim(), `${want}<script src="../js/splash-c.js"></script>`);
});

test('startup-render.html 用 index.html 同一份 css/app.css；自己的 <style> 只把开场往下移一个状态栏高、最上面补同一个黑', () => {
  const page = noHtmlComments(readFileSync(RENDER, 'utf8'));
  assert.ok(page.includes('<link rel="stylesheet" href="../css/app.css">'));
  const styles = [...page.matchAll(/<style>([\s\S]*?)<\/style>/g)];
  assert.equal(styles.length, 1, '这页刚好一段 <style>');
  assert.deepEqual(cssRules(styles[0][1]), [
    { sels: ['body'], body: 'background: #1C1C1B' },
    { sels: ['.splash'], body: 'top: var(--bar)' },
  ]);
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
