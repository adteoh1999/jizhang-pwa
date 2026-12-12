// 嵌套圆角量测（第 6 件 Task 5b）。用法：
//   node scripts/radius-audit/run.mjs --control      只跑对照组（control.html）
//   node scripts/radius-audit/run.mjs                量 App，写人看的表（docs/nav-theme/nested-radius/表.md、表.json）
//   node scripts/radius-audit/run.mjs --baseline     量 App，把 B 与每个画面的配对清单冻结进 baseline.json（只在改圆角之前跑）
//                                                    已有旧 baseline 时，写档前先印出「新增几项、少了几项、B 变了几个」摘要。
//                                                    重冻 baseline 要主控在账本记理由（为什么要重冻、摘要里的新增／少了是哪来的）。
//   node scripts/radius-audit/run.mjs --check        验收：对照组＋量 App＋跟 baseline.json、exceptions.json 比；
//                                                    baseline 有的配对少了 → 失败；新增的配对只印出来、照样走规则检查；
//                                                    结尾自动跑一小轮变异（appearance、390-浅，css 尾端改坏一个圆角），没抓到就整个不通过；
//                                                    全部画面、全部组合时写 last-run.json
// 选项：--only=画面,画面  --combos=390-浅,320-深（名字打错直接失败）  --tmp=<暂存资料夹>  --shots=<名字>（每个画面、状态拍一张）
//       --layout=<名字>（存每个元素的 border-box，给 layout-diff.mjs 比）  --css-rev=<git 版本>（css/app.css 固定用那个版本）
//       --port-offset=<N>（同时跑两份时错开埠）  --mutate（配 --check：整轮都用改坏的 css 跑，变异自检的完整版）
// exceptions.json 每条要写 status（只放过那一类）；可以写 pin 钉住现在的 R、d、r、target，量到的对不上就失败。
// 只连 127.0.0.1；后端、Telegram SDK 用本机假回应；其他对外请求一律拦下。
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { launch, serve, REPO, TMP } from './cdp.mjs';
import { trackSheets } from './core.mjs';
import { runControl } from './control.mjs';
import { runApp, COMBOS } from './app.mjs';
import { inventory, SCENARIOS, NOT_SCREEN } from './screens.mjs';
import { writeTable, buildBaseline, checkAgainst, sha256File, checkSelection, diffBaselines, formatBaselineDiff, mutationCaught } from './report.mjs';

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const opt = (name) => { const a = args.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const only = opt('only') !== null ? opt('only').split(',') : null;
const combos = opt('combos') ? COMBOS.filter((c) => opt('combos').split(',').includes(c.id)) : COMBOS;
// 防空过：--only／--combos 名字打错（会变成量 0 个、照样通过）→ 开浏览器前就失败
const selErr = checkSelection({ only, combos: opt('combos') !== null ? opt('combos').split(',') : null, scenarioIds: SCENARIOS.map((x) => x.id), comboIds: COMBOS.map((c) => c.id) });
if (selErr.length) { for (const m of selErr) console.error(`✗ ${m}`); process.exit(1); }
const HERE = join(REPO, 'scripts/radius-audit/');
const DOCS = join(REPO, 'docs/nav-theme/nested-radius/');
const OFF = Number(opt('port-offset') || 0); // 同时跑两份时错开埠
const PORTS = { data: 8241 + OFF, empty: 8242 + OFF, login: 8243 + OFF };
const DEBUG_PORT = 9441 + OFF;
// --css-rev=<git 版本>：送进浏览器的 css/app.css 固定用那个版本（本机拦截；工作区的档怎么改都不影响这次量测）
const CSS_REV = opt('css-rev');
const CSS_REV_TEXT = CSS_REV ? (() => { const g = spawnSync('git', ['-C', REPO, 'show', `${CSS_REV}:css/app.css`], { encoding: 'utf8', maxBuffer: 64 << 20 }); if (g.status !== 0) throw new Error(`读不到 ${CSS_REV}:css/app.css`); return g.stdout; })() : null;
const log = (s) => console.log(s);

mkdirSync(`${TMP}control-shots/`, { recursive: true });
const servers = [];
for (const [name, port] of Object.entries(PORTS)) servers.push(await serve(REPO, port, `run-${name}`));
const b = await launch({ port: DEBUG_PORT, allowPorts: Object.values(PORTS), label: 'run' });
const sheets = trackSheets(b);
const origins = Object.fromEntries(Object.entries(PORTS).map(([k, p]) => [k, `http://127.0.0.1:${p}/`]));
const ctx = { b, repo: REPO, vw: 390, vh: 844, sheets, repoUrl: origins.data, bCache: new Map(), shotDir: `${TMP}control-shots/`, origins };
let code = 0;
const started = new Date();
try {
  // 对照组：--control、--check 都先跑；不照预期就不量 App
  if (has('--control') || has('--check')) {
    const r = await runControl(ctx, `${origins.data}scripts/radius-audit/control.html`);
    for (const l of r.lines) if (!l.startsWith('✓ 一般') && !l.startsWith('✓ 伪元素') && !l.startsWith('✓ 焦点框')) log(l);
    if (!r.ok) { code = 1; throw new Error('对照组没照预期，停止'); }
    ctx.bCache = new Map(); // 对照组查的 B 不带到 App
  }
  if (!has('--control')) {
    const inv = inventory(REPO);
    const baselinePath = join(HERE, 'baseline.json');
    const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : null;
    if (has('--check')) {
      if (!baseline) throw new Error('没有 baseline.json');
      ctx.frozenB = baseline.B;
    }
    log(`量 App：${combos.map((c) => c.id).join('、')}；画面 ${only ? only.join('、') : `全部 ${SCENARIOS.length} 个`}`);
    // --shots=名字：每个画面、状态拍一张（暂存资料夹 shots-名字/组合/），亲眼确认情境打开的是对的画面
    const shotLabel = opt('shots');
    const shot = shotLabel ? async (sc, state, combo) => {
      const dir = `${TMP}shots-${shotLabel}/${combo.id}/`;
      mkdirSync(dir, { recursive: true });
      await b.shot(`${dir}${sc.id}-${state}.png`);
    } : null;
    // --mutate（配 --check）：变异自检。送进浏览器的 css/app.css 尾端多一条改坏的圆角（真档不动），--check 一定要抓到
    // 要选「改了画面会变」的：外观页缩略图在框里离边 5（不贴边、不靠父裁切），规则算 16；改成 9 一定看得出来。
    // （贴边又被父裁切的元件，例如 .home-row::after，改了也看不出来，量法会判「父裁切、已同心」，不能拿来当变异）
    const MUTATION = '.appearance-mini { border-radius: 9px; }';
    const MUTATED = 'span.appearance-mini';
    const SELF_MUT = { screen: 'appearance', combo: '390-浅' }; // --check 结尾自带的那一小轮变异
    const mutate = has('--mutate');
    if (CSS_REV_TEXT) { b.overrides['/css/app.css'] = { type: 'text/css; charset=utf-8', body: CSS_REV_TEXT }; log(`css/app.css 用 ${CSS_REV} 的版本（本机拦截）`); }
    if (mutate) {
      if (!has('--check')) throw new Error('--mutate 要配 --check');
      b.overrides['/css/app.css'] = { type: 'text/css; charset=utf-8', body: `${CSS_REV_TEXT ?? readFileSync(join(REPO, 'css/app.css'), 'utf8')}\n${MUTATION}\n` };
      log(`变异自检：css/app.css 尾端加「${MUTATION}」（只在浏览器里，真档不动）`);
    }
    // --layout=名字：每个画面状态所有元素的 border-box 存成 暂存/layout-名字.json（裁定 13，用 layout-diff.mjs 比）
    const layoutLabel = opt('layout');
    ctx.wantLayout = !!layoutLabel;
    const res = await runApp(ctx, { combos, only, log, shot });
    if (layoutLabel) {
      const L = {};
      for (const r of res.runs) if (r.layout) L[`${r.combo}|${r.scenario}|${r.state}`] = r.layout;
      writeFileSync(`${TMP}layout-${layoutLabel}.json`, JSON.stringify(L));
      log(`布局摘要：${TMP}layout-${layoutLabel}.json（${Object.keys(L).length} 个画面状态）`);
    }
    const meta = { startedAt: started.toISOString(), browser: b.browserVersion, combos: combos.map((c) => c.id), only, cssSha256: CSS_REV_TEXT ? createHash('sha256').update(CSS_REV_TEXT).digest('hex') : sha256File(join(REPO, 'css/app.css')), cssRev: CSS_REV,
      blocked: b.all.blocked, consoleErrors: b.all.consoleErrors.filter((e) => !/404/.test(e)), mocked: b.all.mocked.length };
    const full = !only && combos.length === COMBOS.length && !CSS_REV;
    // 人看的表只在「全部画面、全部组合、没变异」时写进 docs/；部分或变异的写暂存资料夹
    const tableDir = full && !mutate ? DOCS : `${TMP}table-${mutate ? 'mutate' : 'partial'}/`;
    mkdirSync(tableDir, { recursive: true });
    const excPath = join(HERE, 'exceptions.json');
    writeTable(tableDir, res, { meta, inv, SCENARIOS, NOT_SCREEN, exceptions: existsSync(excPath) ? JSON.parse(readFileSync(excPath, 'utf8')) : [] });
    log(`表：${tableDir}表.md`);
    if (has('--baseline')) {
      if (only || combos.length !== COMBOS.length) throw new Error('--baseline 要量全部画面、全部组合');
      const next = buildBaseline(res, { meta, B: ctx.bCache, SCENARIOS });
      if (baseline) for (const l of formatBaselineDiff(diffBaselines(baseline, next))) log(l);
      writeFileSync(baselinePath, `${JSON.stringify(next, null, 1)}\n`);
      log(`baseline：${baselinePath}`);
    }
    if (has('--check')) {
      const exceptions = JSON.parse(readFileSync(join(HERE, 'exceptions.json'), 'utf8'));
      const out = checkAgainst(res, { baseline, exceptions, inv, NOT_SCREEN, SCENARIOS, only, combos });
      for (const l of out.lines) log(l);
      if (mutate) {
        // 变异要被抓到：不通过，而且不通过的原因里有改坏的那个元件
        const caught = mutationCaught(out, MUTATED);
        log(caught ? `✓ 变异自检：--check 抓到改坏的圆角（${MUTATED}）` : '✗ 变异自检：--check 没抓到改坏的圆角');
        code = caught ? 0 : 1;
      } else {
        // 裁定 22：--check 自带一小轮变异（一个画面、一个组合）；同一套 checkAgainst 抓不到改坏的圆角 → 整个 --check 不通过
        const selfCombo = COMBOS.filter((c) => c.id === SELF_MUT.combo);
        if (selfCombo.length !== 1 || !SCENARIOS.some((x) => x.id === SELF_MUT.screen)) throw new Error(`变异自检的画面或组合不存在：${SELF_MUT.screen} ${SELF_MUT.combo}`);
        const prevCss = b.overrides['/css/app.css'];
        b.overrides['/css/app.css'] = { type: 'text/css; charset=utf-8', body: `${CSS_REV_TEXT ?? readFileSync(join(REPO, 'css/app.css'), 'utf8')}\n${MUTATION}\n` };
        ctx.wantLayout = false;
        let caught = false;
        try {
          const mres = await runApp(ctx, { combos: selfCombo, only: [SELF_MUT.screen], log: () => {}, shot: null });
          const mout = checkAgainst(mres, { baseline, exceptions, inv, NOT_SCREEN, SCENARIOS, only: [SELF_MUT.screen], combos: selfCombo });
          caught = mutationCaught(mout, MUTATED);
        } finally {
          if (prevCss) b.overrides['/css/app.css'] = prevCss; else delete b.overrides['/css/app.css'];
        }
        log(caught ? `✓ 变异自检（--check 自带：${SELF_MUT.screen}、${SELF_MUT.combo}，css 尾端加「${MUTATION}」，只在浏览器里）：抓到 ${MUTATED}`
          : `✗ 变异自检（--check 自带：${SELF_MUT.screen}、${SELF_MUT.combo}，css 尾端加「${MUTATION}」）：没抓到 ${MUTATED}——检查可能空过，整个验收不通过`);
        const ok = out.ok && caught;
        if (!ok) code = 1;
        if (full) writeFileSync(join(HERE, 'last-run.json'), `${JSON.stringify({ cssSha256: meta.cssSha256, at: new Date().toISOString(), ok, summary: { ...out.summary, selfMutation: { screen: SELF_MUT.screen, combo: SELF_MUT.combo, element: MUTATED, caught } } }, null, 1)}\n`);
        else log('（只量了部分画面或组合：不写 last-run.json；验收要跑全部）');
      }
    }
  }
} catch (e) {
  console.error(`✗ ${e.message}`);
  code = code || 1;
} finally {
  await b.close();
  for (const s of servers) await s.stop();
}
process.exit(code);
