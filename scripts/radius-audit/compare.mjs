// 改前改后对照图（Task 5b Step 8）：一处一张，左改前、右改后，同画面同裁切；上面是整个父容器，下面是角落放大 6 倍；
// 外弧（父 R）、内弧（子 r）和两个圆心在合成步骤画（不往 App 页面塞元素）；下面中文图例。
// 用法：node scripts/radius-audit/compare.mjs <清单.json> [--out=<资料夹>] [--base=<git 版本，预设 HEAD>]
// 清单每项：{ name, scenario, combo, state?（预设 base；可写情境的状态 id 或 pressed）, child, parent, corners, scroll?（JS：把元件捲进画面）,
//            preview?（CSS：「改后」用注入的 CSS 预览、不改档；锁定测试的项目用）, note?（图上加一行说明）}
// 改前＝<base> 版本的 css/app.css（本机拦截送进浏览器，真档不动）；改后＝工作区的 css/app.css（＋preview）。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { launch, serve, REPO, TMP } from './cdp.mjs';
import { trackSheets, measureState } from './core.mjs';
import { COMBOS, IPHONE_UA, JS_PRESSED, J, helper, forceAll, unforce, activeTargets } from './app.mjs';
import { SCENARIOS, PAGE_HELPERS } from './screens.mjs';
import { FAKE_NOW, ENV_INIT, TG_INIT, FAKE_TG_SDK, backendMocks, seed } from './env.mjs';
import { CORNER_NAME } from './measure.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const a = args.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const items = JSON.parse(readFileSync(args.find((a) => !a.startsWith('--')), 'utf8'));
const OUT = (opt('out') || `${TMP}对照图/`).replace(/\/?$/, '/');
const BASE = opt('base') || 'HEAD';
mkdirSync(OUT, { recursive: true });
const git = spawnSync('git', ['-C', REPO, 'show', `${BASE}:css/app.css`], { encoding: 'utf8', maxBuffer: 64 << 20 });
if (git.status !== 0) throw new Error(`读不到 ${BASE}:css/app.css`);
const CSS_BEFORE = git.stdout;
const CSS_NOW = readFileSync(join(REPO, 'css/app.css'), 'utf8');
const PORTS = { data: 8261, empty: 8262, login: 8263 };
const ZOOM = 2; // 截图 scale；视窗 DPR 3 → 截到的像素是 CSS px 的 6 倍
const SHOW = 4; // 角落显示成 CSS px 的 4 倍（裁定：放大 ≥4 倍）

const servers = [];
for (const [name, port] of Object.entries(PORTS)) servers.push(await serve(REPO, port, `cmp-${name}`));
const b = await launch({ port: 9461, allowPorts: Object.values(PORTS), label: 'cmp' });
const sheets = trackSheets(b);
const origins = Object.fromEntries(Object.entries(PORTS).map(([k, p]) => [k, `http://127.0.0.1:${p}/`]));
const ctx = { b, repo: REPO, vw: 390, vh: 844, sheets, repoUrl: origins.data, bCache: new Map(), origins };
const S = helper(b);
const actives = activeTargets(CSS_NOW);
b.tgSdk = FAKE_TG_SDK;
b.mocks.push(...backendMocks());
await b.addInit(FAKE_NOW); await b.addInit(ENV_INIT(true)); await b.addInit(PAGE_HELPERS);
const ua = (await b.send('Browser.getVersion')).userAgent;

async function prepareCombo(combo) {
  await b.viewport(combo.w, combo.h); await b.media({ dark: combo.dark });
  ctx.vw = combo.w; ctx.vh = combo.h;
  for (const [name, base] of Object.entries(origins)) {
    await b.goto(`${base}css/app.css`, 200);
    await b.run(`(async () => { localStorage.clear(); sessionStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('jizhang'); q.onsuccess = q.onerror = q.onblocked = () => r(); }); return 1; })()`);
    if (name !== 'login') await seed(b, base, { withData: name === 'data' });
  }
}

/** 打开画面、进到要的状态、捲到元件、量 → 回传那一处的列（每角）与截图。 */
async function capture(it, combo, css, reuse = null) {
  b.overrides['/css/app.css'] = { type: 'text/css; charset=utf-8', body: css };
  const sc = SCENARIOS.find((x) => x.id === it.scenario);
  if (!sc) throw new Error(`没有这个情境：${it.scenario}`);
  const inits = [];
  if (sc.tg) inits.push(await b.addInit(TG_INIT(combo.dark ? 'dark' : 'light')));
  if (sc.browserTab) { inits.push(await b.addInit(ENV_INIT(false))); await b.send('Emulation.setUserAgentOverride', { userAgent: IPHONE_UA }); }
  let forced = [];
  try {
    await b.goto(`${origins[sc.origin || 'data']}${sc.url || ''}`, 1800);
    await b.send('DOM.getDocument', { depth: 0 });
    await sc.open(S); await b.sleep(300);
    const state = it.state || 'base';
    if (state === 'pressed') {
      forced = await forceAll(b, actives, ['active']);
      await b.run(`(() => { for (const e of document.querySelectorAll(${J(JS_PRESSED.join(','))})) e.classList.add('is-pressed'); return 1; })()`);
      await b.sleep(250);
    } else if (state !== 'base') {
      for (const st of sc.states || []) { await st.apply(S); await b.sleep(300); if (st.id === state) break; }
    }
    if (it.scroll) { await b.run(`(() => { ${it.scroll}; return 1; })()`); await b.sleep(400); }
    const res = await measureState(ctx, { state, keepScroll: true });
    // 同名元件可能有好几个（例如每一列都叫 li.stats-row）：只取两边距离一样（规则会管）的角
    const rows = res.rows.filter((r) => r.child === it.child && r.parent === it.parent && it.corners.includes(r.corner) && Math.abs(r.dx - r.dy) <= 0.5);
    if (rows.length !== it.corners.length) throw new Error(`${it.name}：量到 ${rows.length} 个角（要 ${it.corners.length}）`);
    const pr = rows[0].prect; const pad = 14;
    // 同画面同裁切：改后沿用改前的裁切框（reuse）
    const whole = reuse ? reuse.whole : { x: pr.x - pad, y: pr.y - pad, width: pr.w + 2 * pad, height: pr.h + 2 * pad };
    const wholeShot = await shotClip(whole, 1);
    const zooms = [];
    for (const r of rows) {
      const span = Math.max(r.R, r.d + Math.max(r.r, r.target ?? 0)) + 10;
      const side = Math.max(36, span * 1.15);
      const cx = r.corner.includes('l') ? pr.x - 4 : pr.x + pr.w + 4 - side;
      const cy = r.corner.startsWith('t') ? pr.y - 4 : pr.y + pr.h + 4 - side;
      const clip = reuse ? reuse.zooms.find((z) => z.corner === r.corner).clip : { x: cx, y: cy, width: side, height: side };
      zooms.push({ corner: r.corner, clip, png: await shotClip(clip, ZOOM) });
    }
    return { rows, whole, wholeShot, zooms };
  } finally {
    if (forced.length) await unforce(b, forced);
    for (const id of inits) await b.removeInit(id);
    if (sc.browserTab) await b.send('Emulation.setUserAgentOverride', { userAgent: ua });
    delete b.overrides['/css/app.css'];
  }
}
async function shotClip(clip, scale) {
  const r = await b.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale }, captureBeyondViewport: false });
  return r.data;
}

const f1 = (x) => String(+(+x).toFixed(2));
function panelSvg(z, row, kind) {
  // 裁切框里的座标（CSS px）→ 放大后的像素（scale ZOOM × DPR 3）
  const k = ZOOM * 3; const { clip } = z; const pr = row.prect; const cr = row.rect;
  const r = kind === 'before' ? row.r : row.rAfter;
  const sx = (x) => (x - clip.x) * k; const sy = (y) => (y - clip.y) * k;
  const corner = row.corner; const left = corner.includes('l'); const top = corner.startsWith('t');
  const px = left ? pr.x : pr.x + pr.w; const py = top ? pr.y : pr.y + pr.h;
  const qx = left ? cr.x : cr.x + cr.w; const qy = top ? cr.y : cr.y + cr.h;
  const dirx = left ? 1 : -1; const diry = top ? 1 : -1;
  // 父的圆心画实心点、子的圆心画空心圈：两个圆心重合（同心）时也看得到两个
  const dot = (x, y, color, hollow) => (hollow ? `<circle cx="${x}" cy="${y}" r="12" fill="none" stroke="${color}" stroke-width="4"/>` : `<circle cx="${x}" cy="${y}" r="6" fill="${color}"/>`);
  const arc = (x0, y0, rad, color, hollow = false) => {
    if (rad <= 0) return dot(sx(x0), sy(y0), color, hollow);
    const c = { x: x0 + dirx * rad, y: y0 + diry * rad };
    const a = { x: x0, y: c.y }; const bpt = { x: c.x, y: y0 };
    const sweep = (dirx * diry > 0) ? 1 : 0;
    return `<path d="M ${sx(a.x)} ${sy(a.y)} A ${rad * k} ${rad * k} 0 0 ${sweep} ${sx(bpt.x)} ${sy(bpt.y)}" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="10 6"/>`
      + dot(sx(c.x), sy(c.y), color, hollow);
  };
  return `<svg class="ov" viewBox="0 0 ${clip.width * k} ${clip.height * k}" style="width:${clip.width * SHOW}px;height:${clip.height * SHOW}px">${arc(px, py, row.R, '#0a84ff')}${arc(qx, qy, r, kind === 'before' ? '#ff3b30' : '#34c759', true)}</svg>`;
}

const results = [];
try {
  let lastCombo = null;
  for (const it of items) {
    const combo = COMBOS.find((c) => c.id === it.combo);
    if (lastCombo !== combo.id) { await prepareCombo(combo); lastCombo = combo.id; }
    const before = await capture(it, combo, CSS_BEFORE);
    const after = await capture(it, combo, it.preview ? `${CSS_NOW}\n${it.preview}\n` : CSS_NOW, before);
    // 「同画面同裁切」：右边用左边的裁切框再拍一次（改后元件位置不变才对，裁定 13）
    const pick = (r) => after.rows.find((a) => a.corner === r.corner);
    const moved = before.rows.some((r) => ['x', 'y', 'w', 'h'].some((q) => Math.abs(pick(r).rect[q] - r.rect[q]) > 0.02 || Math.abs(pick(r).prect[q] - r.prect[q]) > 0.02));
    const rows = before.rows.map((r) => ({ ...r, rAfter: pick(r).r, statusAfter: pick(r).status }));
    const legendRows = rows.map((r) => {
      const bw = Math.max(...({ tl: ['top', 'left'], tr: ['top', 'right'], br: ['bottom', 'right'], bl: ['bottom', 'left'] }[r.corner]).map((s) => r.stroke.border[s] || 0), r.stroke.inset || 0);
      return `${CORNER_NAME[r.corner]}：外圆角 R ${f1(r.R)}／描边 ${f1(bw)}／内间距 ${f1(r.d - bw)}／内圆角 r ${f1(r.r)} → ${f1(r.rAfter)}（规则算出 ${f1(r.target)}）`;
    });
    const html = `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>
      body{margin:0;padding:16px;background:#fff;font:15px system-ui;color:#111}
      h1{font-size:18px;margin:0 0 4px} .sub{color:#555;margin:0 0 12px;font-size:13px}
      .cols{display:grid;grid-template-columns:1fr 1fr;gap:16px} .col h2{font-size:15px;margin:0 0 6px}
      .whole{max-width:100%;border:1px solid #ccc;display:block;margin-bottom:8px}
      .z{position:relative;display:inline-block;border:1px solid #ccc;margin:0 6px 6px 0;image-rendering:pixelated}
      .z img{display:block}.ov{position:absolute;left:0;top:0}
      ul{margin:10px 0 0;padding-left:18px;font-size:14px} .key span{display:inline-block;margin-right:14px}
      .warn{color:#c00;font-weight:600}</style>
      <h1>${it.name}</h1><p class="sub">${it.scenario}（${it.state || 'base'}）· ${it.combo} · \`${it.child}\` ← \`${it.parent}\`${it.preview ? ' · <b>预览，还没改档</b>（锁定测试，等用户同意）' : ''}${moved ? ' · <span class="warn">改后元件位置变了</span>' : ''}</p>${it.note ? `<p class="sub">${it.note}</p>` : ''}
      <div class="cols">${['before', 'after'].map((kind) => {
        const s = kind === 'before' ? before : after;
        return `<div class="col"><h2>${kind === 'before' ? '改前' : (it.preview ? '改后（预览）' : '改后')}</h2>
          <img class="whole" src="data:image/png;base64,${s.wholeShot}" style="width:${Math.min(520, before.whole.width * 1.4)}px">
          ${s.zooms.map((z) => `<div class="z"><img src="data:image/png;base64,${z.png}" style="width:${z.clip.width * SHOW}px">${panelSvg(z, rows.find((r) => r.corner === z.corner), kind)}<div style="font-size:12px;padding:2px 4px">${CORNER_NAME[z.corner]}（放大 ${SHOW} 倍）</div></div>`).join('')}</div>`;
      }).join('')}</div>
      <p class="key"><span style="color:#0a84ff">● 蓝虚线＝父外圆角 R，实心点＝它的圆心</span><span style="color:#ff3b30">○ 红虚线＝改前内圆角 r，空心圈＝它的圆心</span><span style="color:#34c759">○ 绿虚线＝改后内圆角 r，空心圈＝它的圆心（圈住蓝点＝同心）</span></p>
      <ul>${legendRows.map((l) => `<li>${l}</li>`).join('')}</ul>`;
    const page = `${OUT}${it.name}.html`;
    writeFileSync(page, html);
    await b.viewport(1500, 900); await b.media({ dark: false });
    b.overrides['/compose.html'] = { type: 'text/html; charset=utf-8', body: html };
    await b.goto(`${origins.data}compose.html`, 600);
    const h = await b.run('document.documentElement.scrollHeight');
    await b.viewport(1500, h); await b.sleep(200);
    await b.shot(`${OUT}${it.name}.png`);
    delete b.overrides['/compose.html'];
    await b.viewport(combo.w, combo.h); await b.media({ dark: combo.dark });
    results.push({ name: it.name, moved, rows: rows.map((r) => ({ corner: r.corner, R: r.R, d: r.d, r: r.r, rAfter: r.rAfter, target: r.target, statusAfter: r.statusAfter })) });
    console.log(`${moved ? '✗' : '✓'} ${it.name}：${legendRows.join('；')}${moved ? '（改后位置变了）' : ''}`);
  }
} finally {
  writeFileSync(`${OUT}结果.json`, JSON.stringify(results, null, 1));
  await b.close();
  for (const s of servers) await s.stop();
}
