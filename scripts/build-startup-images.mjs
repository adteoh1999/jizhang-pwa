// 主屏幕 App 的开头图（第 6 件 Task 12，设计 §7.3）：用无头 Chrome 拍 scripts/startup-render.html，
// 每个大小 × 浅深存一张 startup/<w>x<h>@<dpr>-<light|dark>.png（只有底色、没有字）。
//
// 用法：node scripts/build-startup-images.mjs [--profile-dir 资料夹] [--out 资料夹] [--format png|jpeg] [--quality 1-100]
//   - 改了开场样式（css/app.css 的 .splash*、--splash-* token、index.html 的 #splash）就重跑。
//     改了尺寸表要同步改 index.html 的 <link> 与 tests/startup-images.test.js 的表。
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
export const STARTUP_SCHEMES = ['light', 'dark'];
export const startupFile = (s, scheme, ext = 'png') => `${s.w}x${s.h}@${s.dpr}-${scheme}.${ext}`;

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

// 在开头图那页量：视窗、深浅、开场有没有显示、字有没有藏、柠檬卡的位置（不是 JS 的 eval：CDP 在本机页面执行这段写死的程式）
const CHECK = `(async () => {
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const cs = (s) => getComputedStyle(document.querySelector(s));
  const card = document.querySelector('.splash-card').getBoundingClientRect();
  return {
    w: innerWidth, h: innerHeight, dpr: devicePixelRatio,
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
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
  if (r.dark !== (scheme === 'dark')) bad.push(`深浅不对（dark=${r.dark}）`);
  if (!(r.t < 12000)) bad.push(`页面开太久（${r.t}ms），开场 15 秒保底会把它藏起来`);
  if (r.splash.visibility !== 'visible' || r.splash.display === 'none') bad.push(`开场没显示（${r.splash.visibility}／${r.splash.display}）`);
  if (r.word !== 'hidden' || r.status !== 'hidden') bad.push(`字没藏起来（${r.word}／${r.status}）`);
  const near = (a, b) => Math.abs(a - b) < 0.5;
  if (scheme === 'light') {
    if (!r.splash.image.includes('gradient')) bad.push('浅色开场没有柠檬渐层');
    if (!(near(r.card.x, 0) && near(r.card.y, 0) && near(r.card.w, s.w) && near(r.card.h, s.h))) bad.push(`浅色柠檬卡没盖满：${JSON.stringify(r.card)}`);
  } else {
    if (r.splash.image !== 'none') bad.push('深色开场的底不该有渐层');
    const cx = r.card.x + r.card.w / 2;
    const cy = r.card.y + r.card.h / 2;
    if (!(r.card.w < s.w && r.card.h < s.h && near(cx, s.w / 2) && near(cy, s.h / 2))) bad.push(`深色柠檬卡没在中间：${JSON.stringify(r.card)}`);
  }
  if (bad.length) throw new Error(`${startupFile(s, scheme)}：${bad.join('；')}`);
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
    for (const s of STARTUP_SIZES) {
      for (const scheme of STARTUP_SCHEMES) {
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
        const shot = await send('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality } : {}), fromSurface: true, captureBeyondViewport: false });
        const buf = Buffer.from(shot.data, 'base64');
        if (format === 'png') {
          const w = buf.readUInt32BE(16);
          const h = buf.readUInt32BE(20);
          if (w !== s.w * s.dpr || h !== s.h * s.dpr) throw new Error(`${startupFile(s, scheme)}：拍出来是 ${w}×${h}，应该是 ${s.w * s.dpr}×${s.h * s.dpr}`);
        }
        if (blocked.length) throw new Error(`有不是 file:// 的请求（已拦下）：${blocked.join('、')}`);
        if (errors.length) throw new Error(`页面有错误：${errors.join('；')}`);
        const name = startupFile(s, scheme, ext);
        writeFileSync(join(outDir, name), buf);
        out.push({ name, bytes: buf.length });
        log(`${name}  ${(buf.length / 1024).toFixed(1)} KB`);
      }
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
