// 主屏幕 App 的开头图（第 6 件 Task 12，设计 §7.3）：用无头 Chrome 拍 scripts/startup-render.html，
// 每个大小存一张 startup/<w>x<h>@<dpr>.png（只有底色、没有字）。
// 开场不分深浅（用户 12-13 上线后修改）：每个大小在浅、深两种模拟下各拍一张，两张 PNG 要一个位元组都不差（不一样就丢错，
// 印出差几个像素、范围、最大通道差＝开场还有跟深浅变的地方），只存一张；index.html 的 media 不写深浅。
// 比对之前先确认：深色真的套上了（<html> 的 color-scheme、--sky-top 是深色值）；同一张连拍两次也一样（噪声底是 0）。
// 拍开头图之前，先用网页第一个画面的大小（390×797：扣掉状态栏、高是单数）浅深各拍一张，量最上面有没有缝；有就停下、一张都不写。
//
// 用法：node scripts/build-startup-images.mjs [--profile-dir 资料夹] [--out 资料夹] [--format png|jpeg] [--quality 1-100]
//   - 改了开场样式（css/app.css 的 .splash*、index.html 的 #splash）就重跑。
//     改了尺寸表要同步改 index.html 的 <link> 与 tests/startup-images.test.js 的表。
//   - --format jpeg：浅深比对照样用 PNG 拍，比对过了再拍一张 jpeg 存档。
//   - Chrome 预设用 macOS 标准位置，环境变数 CHROME_BIN 可以换。
//   - Chrome 的设定档：在 --profile-dir（没给就用系统暂存）底下开一个新资料夹，跑完删掉。
//   - 只开 file://（这页与 css/app.css）；其他请求一律拦下，网域名称一律解析失败。跑完关掉 Chrome。
// import 这个档不会开 Chrome、不会写档（tests/startup-images 会 import 它拿 STARTUP_SIZES）。
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 设计 §7.3 的表（点 × 倍率；iPhone 直向），顺序照表
export const STARTUP_SIZES = [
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
export const startupFile = (s, ext = 'png') => `${s.w}x${s.h}@${s.dpr}.${ext}`;
// 浅、深各拍一次比对用；页面上 --sky-top 应该是这个值（＝js/tg-chrome.js 的 TG_SKY_TOP），用来证明深浅真的切过去了
const SCHEMES = ['light', 'dark'];
const SKY_TOP = { light: '#F1F3E6', dark: '#121310' };

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const PAGE = pathToFileURL(join(ROOT, 'scripts', 'startup-render.html')).href;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withTimeout(promise, ms, what) {
  let t;
  return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what}：${ms}ms 没回应`)), ms); })])
    .finally(() => clearTimeout(t));
}

async function launchChrome(bin, profileParent) {
  mkdirSync(profileParent, { recursive: true });
  const profile = mkdtempSync(join(profileParent, 'startup-chrome-'));
  const proc = spawn(bin, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--disable-default-apps', '--disable-extensions', '--use-mock-keychain', '--password-store=basic',
    '--disable-features=Translate,OptimizationHints,MediaRouter', '--hide-scrollbars', '--mute-audio',
    '--force-color-profile=srgb',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    'about:blank',
  ], { stdio: 'ignore' });
  let spawnError = null;
  proc.once('error', (e) => { spawnError = e; });
  const exited = new Promise((r) => proc.once('exit', r));
  const stop = async () => {
    if (proc.exitCode === null && !spawnError) {
      proc.kill('SIGTERM');
      const done = await Promise.race([exited.then(() => true), sleep(5000).then(() => false)]);
      if (!done) { proc.kill('SIGKILL'); await exited; }
    }
    rmSync(profile, { recursive: true, force: true });
  };
  try {
    // --remote-debugging-port=0：Chrome 自己挑埠，写在设定档的 DevToolsActivePort 第一行
    let port = 0;
    for (let i = 0; i < 150 && !port; i += 1) {
      if (spawnError) throw new Error(`开不了 Chrome（${bin}）：${spawnError.message}；可用环境变数 CHROME_BIN 指定`);
      if (proc.exitCode !== null) throw new Error(`Chrome 一开就结束了（结束码 ${proc.exitCode}）`);
      await sleep(100);
      try { port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || 0; } catch { /* 还没写 */ }
    }
    if (!port) throw new Error('Chrome 15 秒内没开好除错埠');
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const target = targets.find((t) => t.type === 'page');
    if (!target) throw new Error('Chrome 没有分页可以接');
    return { url: target.webSocketDebuggerUrl, stop };
  } catch (e) {
    await stop();
    throw e;
  }
}

async function connect(url) {
  const ws = new WebSocket(url);
  await withTimeout(new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('连不上 Chrome 除错埠')); }), 10000, '连 Chrome');
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(`${p.method}：${JSON.stringify(m.error)}`));
      else p.res(m.result);
    } else if (m.method) {
      for (const l of [...listeners]) l(m);
    }
  };
  ws.onclose = () => {
    for (const p of pending.values()) p.rej(new Error('Chrome 连线断了'));
    pending.clear();
  };
  const send = (method, params = {}) => withTimeout(new Promise((res, rej) => {
    id += 1;
    pending.set(id, { res, rej, method });
    ws.send(JSON.stringify({ id, method, params }));
  }), 30000, method);
  const on = (l) => { listeners.add(l); return () => listeners.delete(l); };
  return { send, on, close: () => ws.close() };
}

// 在开头图那页量：视窗、深浅（媒体查询、<html> 的 color-scheme、--sky-top）、开场有没有显示、字有没有藏、柠檬卡的位置
// （不是 JS 的 eval：CDP 在本机页面执行这段写死的程式）
const CHECK = `(async () => {
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const cs = (s) => getComputedStyle(document.querySelector(s));
  const root = getComputedStyle(document.documentElement);
  const card = document.querySelector('.splash-card').getBoundingClientRect();
  return {
    w: innerWidth, h: innerHeight, dpr: devicePixelRatio,
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
    colorScheme: root.colorScheme,
    skyTop: root.getPropertyValue('--sky-top').trim().toUpperCase(),
    t: document.timeline.currentTime,
    splash: { visibility: cs('.splash').visibility, display: cs('.splash').display, image: cs('.splash').backgroundImage },
    word: cs('.splash-word').visibility,
    status: cs('.splash-status').visibility,
    card: { x: card.x, y: card.y, w: card.width, h: card.height },
  };
})()`;

function checkPage(r, s, scheme) {
  const bad = [];
  if (r.w !== s.w || r.h !== s.h || r.dpr !== s.dpr) bad.push(`视窗 ${r.w}×${r.h}@${r.dpr}`);
  // 三样都要对上，才算「真的在这个深浅下拍」（不然浅深比对两次都在浅色下拍，也会一样）
  if (r.dark !== (scheme === 'dark')) bad.push(`媒体查询深浅不对（dark=${r.dark}）`);
  if ((r.colorScheme === 'dark') !== (scheme === 'dark')) bad.push(`<html> 的 color-scheme 不对（${r.colorScheme}）`);
  if (r.skyTop !== SKY_TOP[scheme]) bad.push(`--sky-top 不对（${r.skyTop}，应该是 ${SKY_TOP[scheme]}）`);
  if (!(r.t < 12000)) bad.push(`页面开太久（${r.t}ms），开场 15 秒保底会把它藏起来`);
  if (r.splash.visibility !== 'visible' || r.splash.display === 'none') bad.push(`开场没显示（${r.splash.visibility}／${r.splash.display}）`);
  if (r.word !== 'hidden' || r.status !== 'hidden') bad.push(`字没藏起来（${r.word}／${r.status}）`);
  const near = (a, b) => Math.abs(a - b) < 0.5;
  // 开场不分深浅：浅深都是整片柠檬（底有渐层、柠檬卡盖满）
  if (!r.splash.image.includes('gradient')) bad.push('开场的底没有柠檬渐层');
  if (!(near(r.card.x, 0) && near(r.card.y, 0) && near(r.card.w, s.w) && near(r.card.h, s.h))) bad.push(`柠檬卡没盖满：${JSON.stringify(r.card)}`);
  if (bad.length) throw new Error(`${startupFile(s)}（${scheme}）：${bad.join('；')}`);
}

// 两张 PNG 不一样时，说清楚差在哪（差几个像素、范围、最大通道差）：分得出是「开场还跟深浅变」还是别的。
// labels＝两张的名字（印在讯息里）。解不开（png.js 只认 8 位元 RGB／RGBA、不交错）就回一句话，不丢错，免得盖掉原本要报的错。
export async function describeDiff(a, b, s, labels = ['第一张', '第二张']) {
  const { decodeTopRows } = await import('../tests/helpers/png.js');
  const h = s.h * s.dpr;
  let A;
  let B;
  // 只取讯息第一行：这版 Node 的 assert 讯息后面会接好几行 actual／expected 对照
  const why = (e) => String(e && e.message).split('\n')[0];
  try { A = decodeTopRows(a, h, labels[0]); } catch (e) { return `${labels[0]}解不开（${why(e)}），只知道位元组不同`; }
  try { B = decodeTopRows(b, h, labels[1]); } catch (e) { return `${labels[1]}解不开（${why(e)}），只知道位元组不同`; }
  let n = 0;
  let max = 0;
  const box = { x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < A.w; x += 1) {
      const p = A.px(x, y);
      const q = B.px(x, y);
      const d = Math.max(...p.map((v, k) => Math.abs(v - q[k])));
      if (d > 0) {
        n += 1;
        max = Math.max(max, d);
        box.x0 = Math.min(box.x0, x); box.y0 = Math.min(box.y0, y); box.x1 = Math.max(box.x1, x); box.y1 = Math.max(box.y1, y);
      }
    }
  }
  return n === 0 ? '像素都一样（只差在 PNG 编码）' : `${n} 个像素不同，范围 (${box.x0}, ${box.y0})–(${box.x1}, ${box.y1})，最大通道差 ${max}`;
}

// 网页第一个画面：状态栏样式 default 时网页从状态栏下面开始，高常常是单数（390×844 扣 47pt 状态栏＝797）。
// 12-13 截图量到：.splash-card 用 top: 50%＋translate(-50%) 时，797 高会落在半个点上、最上面第 2 列漏出白光（差 16）；
// 开头图都是双数高，量不到，所以拍开头图之前先用这个大小拍一张，量最上面（同 tests/startup-images 的无缝条件）。
const WEB_TOP = { w: 390, h: 797, dpr: 3 };
// 回 null＝没有缝；否则回一句话说哪里有缝（tests/startup-images 用小 PNG 测它）
export async function webTopProblem(buf, s) {
  const { decodeTopRows } = await import('../tests/helpers/png.js');
  const rows = 200 * s.dpr;
  const img = decodeTopRows(buf, rows + 1, '网页第一个画面');
  const near = (p, q, tol) => p.every((v, k) => Math.abs(v - q[k]) <= tol);
  for (let x = 0; x < img.w; x += 1) {
    const p = img.px(x, 0);
    if (!near(p, [0xEC, 0xFF, 0x6E], 2)) return `最上面一列 x=${x} 是 rgb(${p.join(', ')})，不是平柠檬 #ECFF6E`;
  }
  for (let x = 0; x < img.w; x += 3) {
    for (let y = 0; y < rows; y += 1) {
      const a = img.px(x, y);
      const b = img.px(x, y + 1);
      if (!near(a, b, 4)) return `x=${x}、y=${y}→${y + 1} 突然从 rgb(${a.join(', ')}) 跳到 rgb(${b.join(', ')})`;
    }
  }
  return null;
}

export async function renderStartupImages({
  outDir = join(ROOT, 'startup'),
  profileDir = tmpdir(),
  format = 'png',
  quality = 85,
  chrome = process.env.CHROME_BIN || CHROME,
  log = (line) => console.log(line),
} = {}) {
  if (format !== 'png' && format !== 'jpeg') throw new Error(`--format 只能是 png 或 jpeg：${format}`);
  if (format === 'jpeg' && !(Number.isInteger(quality) && quality >= 1 && quality <= 100)) throw new Error(`--quality 要是 1–100 的整数：${quality}`);
  const ext = format === 'png' ? 'png' : 'jpg';
  mkdirSync(outDir, { recursive: true });
  const chromeProc = await launchChrome(chrome, profileDir);
  let cdp = null;
  const out = [];
  try {
    cdp = await connect(chromeProc.url);
    const { send, on } = cdp;
    const blocked = [];
    const errors = [];
    on((m) => {
      if (m.method === 'Fetch.requestPaused') {
        const { requestId, request } = m.params;
        if (/^(file|data):/.test(request.url)) send('Fetch.continueRequest', { requestId }).catch(() => {});
        else { blocked.push(request.url); send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {}); }
      } else if (m.method === 'Network.requestWillBeSent') {
        const u = m.params.request.url;
        if (!/^(file|data|about):/.test(u)) blocked.push(u);
      } else if (m.method === 'Runtime.exceptionThrown') {
        errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
        errors.push(`${m.params.entry.text} ${m.params.entry.url || ''}`.trim());
      }
    });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Runtime.enable');
    await send('Log.enable');
    await send('Page.enable');
    // 照这个大小、深浅重新载入那页、量过、拍一张（shotFormat：png 或 jpeg）
    const shoot = async (s, scheme, shotFormat) => {
      await send('Emulation.setDeviceMetricsOverride', {
        width: s.w, height: s.h, deviceScaleFactor: s.dpr, mobile: true,
        screenWidth: s.w, screenHeight: s.h, screenOrientation: { type: 'portraitPrimary', angle: 0 },
      });
      await send('Emulation.setEmulatedMedia', { media: 'screen', features: [
        { name: 'prefers-color-scheme', value: scheme },
        { name: 'prefers-reduced-motion', value: 'no-preference' },
        { name: 'prefers-contrast', value: 'no-preference' },
      ] });
      // 每张都重新载入：开场 15 秒保底（splash-give-up）从载入算起
      let off = () => {};
      const loaded = new Promise((r) => { off = on((m) => { if (m.method === 'Page.loadEventFired') r(); }); });
      const nav = await send('Page.navigate', { url: PAGE });
      if (nav.errorText) throw new Error(`打不开 ${PAGE}：${nav.errorText}`);
      await withTimeout(loaded, 15000, '载入开头图页面').finally(off);
      const r = await send('Runtime.evaluate', { expression: CHECK, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`量页面时出错：${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      checkPage(r.result.value, s, scheme);
      const shot = await send('Page.captureScreenshot', { format: shotFormat, ...(shotFormat === 'jpeg' ? { quality } : {}), fromSurface: true, captureBeyondViewport: false });
      const buf = Buffer.from(shot.data, 'base64');
      if (shotFormat === 'png') {
        const w = buf.readUInt32BE(16);
        const h = buf.readUInt32BE(20);
        if (w !== s.w * s.dpr || h !== s.h * s.dpr) throw new Error(`${startupFile(s)}（${scheme}）：拍出来是 ${w}×${h}，应该是 ${s.w * s.dpr}×${s.h * s.dpr}`);
      }
      if (blocked.length) throw new Error(`有不是 file:// 的请求（已拦下）：${blocked.join('、')}`);
      if (errors.length) throw new Error(`页面有错误：${errors.join('；')}`);
      return buf;
    };
    // 先量网页第一个画面（单数高）最上面有没有缝；有就停下，一张都不写
    for (const scheme of SCHEMES) {
      const problem = await webTopProblem(await shoot(WEB_TOP, scheme, 'png'), WEB_TOP);
      if (problem) throw new Error(`网页第一个画面（${WEB_TOP.w}×${WEB_TOP.h}@${WEB_TOP.dpr}，${scheme}）最上面有缝：${problem}`);
    }
    log(`网页第一个画面 ${WEB_TOP.w}×${WEB_TOP.h}@${WEB_TOP.dpr}（浅、深）最上面没有缝`);
    for (const [i, s] of STARTUP_SIZES.entries()) {
      const [lightPng, darkPng] = [await shoot(s, SCHEMES[0], 'png'), await shoot(s, SCHEMES[1], 'png')];
      // 噪声底：第一个大小的浅色再拍一次，要一模一样；不一样的话，下面的浅深比对就没有意义
      if (i === 0) {
        const again = await shoot(s, SCHEMES[0], 'png');
        if (!again.equals(lightPng)) throw new Error(`${startupFile(s)}：同一个浅色连拍两次就不一样（${await describeDiff(lightPng, again, s, ['浅色第一张', '浅色第二张'])}），浅深比对没有意义，先查原因`);
      }
      if (!darkPng.equals(lightPng)) {
        throw new Error(`${startupFile(s)}：浅色、深色拍出来不一样（${await describeDiff(lightPng, darkPng, s, ['浅色', '深色'])}）——开场还有跟深浅变的地方`);
      }
      const buf = format === 'png' ? lightPng : await shoot(s, SCHEMES[0], 'jpeg');
      const name = startupFile(s, ext);
      writeFileSync(join(outDir, name), buf);
      out.push({ name, bytes: buf.length });
      log(`${name}  ${(buf.length / 1024).toFixed(1)} KB（浅深两张一样）`);
    }
  } finally {
    if (cdp) cdp.close();
    await chromeProc.stop();
  }
  const total = out.reduce((a, x) => a + x.bytes, 0);
  log(`共 ${out.length} 张，${(total / 1024 / 1024).toFixed(2)} MB（${total} bytes）→ ${outDir}`);
  return out;
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i];
    const v = argv[i + 1];
    if (v === undefined) throw new Error(`${k} 后面要接值`);
    if (k === '--profile-dir') o.profileDir = resolve(v);
    else if (k === '--out') o.outDir = resolve(v);
    else if (k === '--format') o.format = v;
    else if (k === '--quality') o.quality = Number(v);
    else throw new Error(`看不懂的参数：${k}`);
  }
  return o;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await renderStartupImages(parseArgs(process.argv.slice(2)));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
