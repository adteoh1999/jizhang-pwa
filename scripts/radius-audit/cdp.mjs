// 嵌套圆角量测（Task 5b）用的无头 Chrome 小工具（从停点 1 的截图工具改写）。
// - 只放行 127.0.0.1:<允许的埠>；后端请求（任何网域，只看路径 /rest/v1/、/functions/v1/、/auth/v1/）在本机用假回应；
//   Telegram SDK（路径 /js/telegram-web-app.js）用本机假 SDK；其他一律拦下并记录。
// - 网域名称一律解析失败（--host-resolver-rules），多一道保险。
// - 关快取（Network.setCacheDisabled）。Chrome 设定档放暂存资料夹，关掉时删掉。
// - serve(dir, port)：python3 http.server 只绑 127.0.0.1；开之前确认埠没人在听、开之后确认回 200。
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, openSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// 暂存（截图、Chrome 设定档、伺服器纪录）：预设放第 6 件的暂存资料夹；--tmp=<资料夹> 可换
const tmpArg = process.argv.find((a) => a.startsWith('--tmp='));
export const TMP = tmpArg ? tmpArg.slice(6).replace(/\/?$/, '/') : join(REPO, '.superpowers/sdd/2026-12-11-nav-theme/tmp/nested-radius/');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BACKEND = /^https:\/\/[^/]+\/(rest|functions|auth)\/v1\//;
const TG_SDK = /^https:\/\/[^/]+\/js\/telegram-web-app\.js/;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CORS = [
  { name: 'Access-Control-Allow-Origin', value: '*' },
  { name: 'Access-Control-Allow-Headers', value: '*' },
  { name: 'Access-Control-Allow-Methods', value: 'GET, POST, PATCH, DELETE, OPTIONS' },
];

export const listening = (port) => spawnSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.trim();

export async function serve(dir, port, label) {
  if (listening(port)) throw new Error(`埠 ${port} 已经有人在听：${listening(port)}`);
  mkdirSync(`${TMP}logs`, { recursive: true });
  const log = openSync(`${TMP}logs/server-${label}.log`, 'a');
  const proc = spawn('/usr/bin/python3', ['-I', '-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', dir], { stdio: ['ignore', log, log] });
  let ok = false;
  for (let i = 0; i < 50 && !ok; i++) {
    await sleep(200);
    try { ok = (await fetch(`http://127.0.0.1:${port}/`, { cache: 'no-store' })).status === 200; } catch { /* 还没起来 */ }
  }
  if (!ok) { proc.kill('SIGTERM'); throw new Error('伺服器没起来'); }
  return {
    proc,
    async stop() {
      proc.kill('SIGTERM');
      for (let i = 0; i < 50 && listening(port); i++) await sleep(100);
      if (listening(port)) throw new Error(`埠 ${port} 还在听`);
    },
  };
}

export async function launch({ port, allowPorts, label = 'x' }) {
  if (listening(port)) throw new Error(`除错埠 ${port} 已经有人在听`);
  const profiles = `${TMP}profiles`;
  mkdirSync(profiles, { recursive: true });
  const profile = mkdtempSync(join(profiles, `${label}-`));
  const proc = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--disable-default-apps', '--use-mock-keychain', '--password-store=basic',
    '--disable-features=Translate,OptimizationHints,MediaRouter', '--hide-scrollbars',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    'about:blank',
  ], { stdio: 'ignore' });
  let list = null;
  for (let i = 0; i < 50 && !list; i++) {
    await sleep(200);
    try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { /* 还没好 */ }
  }
  if (!list) { proc.kill('SIGKILL'); throw new Error('Chrome 没启动'); }
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const target = list.find((t) => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  const page = { consoleErrors: [], blocked: [], mocked: [], extSeen: [] };
  const all = { consoleErrors: [], blocked: [], mocked: [], extSeen: [], continued: [] };
  const mocks = [];
  const push = (k, v) => { page[k].push(v); all[k].push(v); };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
    } else if (m.method) {
      for (const l of [...listeners]) l(m);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params }));
  });
  const allowRe = new RegExp(`^http://127\\.0\\.0\\.1:(${allowPorts.join('|')})/`);
  listeners.push((m) => {
    if (m.method === 'Fetch.requestPaused') {
      const { request, requestId } = m.params;
      const u = request.url;
      // 变异自检用：本机某个路径改回传指定内容（真档不动）
      if (allowRe.test(u) && api.overrides[new URL(u).pathname]) {
        const o = api.overrides[new URL(u).pathname];
        push('mocked', `GET ${new URL(u).pathname}（变异）`);
        send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: o.type }, { name: 'Cache-Control', value: 'no-store' }], body: Buffer.from(o.body).toString('base64') }).catch(() => {});
        return;
      }
      if (allowRe.test(u)) { all.continued.push(u); send('Fetch.continueRequest', { requestId }).catch(() => {}); return; }
      if (/^(data|blob):/.test(u)) { send('Fetch.continueRequest', { requestId }).catch(() => {}); return; }
      if (TG_SDK.test(u) && api.tgSdk) {
        push('mocked', 'GET telegram-web-app.js（假 SDK）');
        send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }], body: Buffer.from(api.tgSdk).toString('base64') }).catch(() => {});
        return;
      }
      if (BACKEND.test(u)) {
        if (request.method === 'OPTIONS') { send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: CORS }).catch(() => {}); return; }
        let body = null;
        try { body = request.postData ? JSON.parse(request.postData) : null; } catch { body = null; }
        const path = new URL(u).pathname;
        const hit = mocks.find((x) => x.re.test(path) && (!x.method || x.method === request.method) && (!x.match || x.match(body, u)));
        if (hit) {
          push('mocked', `${request.method} ${path}${body && body.action ? ' ' + body.action : ''}`);
          const out = typeof hit.body === 'function' ? hit.body(body, u) : hit.body;
          send('Fetch.fulfillRequest', {
            requestId, responseCode: hit.status || 200,
            responseHeaders: [...CORS, { name: 'Content-Type', value: 'application/json' }],
            body: Buffer.from(JSON.stringify(out)).toString('base64'),
          }).catch(() => {});
          return;
        }
      }
      push('blocked', `${request.method} ${u.replace(/^(https?:\/\/[^/]+).*$/, '$1/…')}`);
      send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
    }
    if (m.method === 'Network.requestWillBeSent') {
      const u = m.params.request.url;
      if (!/^(http:\/\/127\.0\.0\.1:|data:|blob:|about:)/.test(u)) push('extSeen', u.replace(/^(https?:\/\/[^/]+).*$/, '$1/…'));
    }
    if (m.method === 'Runtime.exceptionThrown') push('consoleErrors', 'exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') push('consoleErrors', 'console.error: ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') push('consoleErrors', 'log: ' + m.params.entry.text);
  });
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('DOM.enable');
  await send('CSS.enable');
  await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Kuala_Lumpur' });

  const api = {
    send, page, all, mocks, sleep, browserVersion: version.Browser, tgSdk: null, overrides: {},
    on(l) { listeners.push(l); return () => listeners.splice(listeners.indexOf(l), 1); },
    resetPage() { for (const k of Object.keys(page)) page[k] = []; },
    async viewport(width, height, { dpr = 3, mobile = true } = {}) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
    },
    async media({ dark = false, motion = 'no-preference' } = {}) {
      await send('Emulation.setEmulatedMedia', { features: [
        { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' },
        { name: 'prefers-contrast', value: 'no-preference' },
        { name: 'prefers-reduced-transparency', value: 'no-preference' },
        { name: 'prefers-reduced-motion', value: motion },
      ] });
    },
    async addInit(source) { const r = await send('Page.addScriptToEvaluateOnNewDocument', { source }); return r.identifier; },
    async removeInit(identifier) { await send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); },
    async goto(url, waitMs = 1500) {
      api.resetPage();
      const loaded = new Promise((r) => { const l = (m) => { if (m.method === 'Page.loadEventFired') { listeners.splice(listeners.indexOf(l), 1); r(); } }; listeners.push(l); });
      await send('Page.navigate', { url });
      await loaded; await sleep(waitMs);
    },
    // CDP Runtime.evaluate：在本机预览页执行这支工具写死的脚本（没有外部输入）。
    async run(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error('run: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    async shot(path, clip = null) {
      const p = { format: 'png' };
      if (clip) Object.assign(p, { clip: { ...clip, scale: 1 }, captureBeyondViewport: false });
      const r = await send('Page.captureScreenshot', p);
      writeFileSync(path, Buffer.from(r.data, 'base64'));
    },
    async close() { try { ws.close(); } catch { /* 已关 */ } proc.kill('SIGKILL'); await sleep(500); try { rmSync(profile, { recursive: true, force: true }); } catch { /* 删不掉就算了 */ } },
    proc,
  };
  return api;
}
