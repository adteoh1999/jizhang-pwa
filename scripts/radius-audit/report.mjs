// 人看的表（表.md、表.json）、冻结 baseline、--check 比对。
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { STATUS_TEXT, CORNER_NAME } from './measure.mjs';
import { roundHalf } from './rule.mjs';

export const sha256File = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const f2 = (x) => (x === null || x === undefined || Number.isNaN(x) ? '—' : String(+(+x).toFixed(2)));
const SIDE = { tl: ['top', 'left'], tr: ['top', 'right'], br: ['bottom', 'right'], bl: ['bottom', 'left'] };
function strokeText(s, k) {
  if (!s) return '—';
  const bw = Math.max(...SIDE[k].map((x) => s.border[x] || 0));
  const parts = [];
  if (bw) parts.push(`border ${f2(bw)}`);
  if (s.inset) parts.push(`inset ${f2(s.inset)}`);
  return parts.join('＋') || '0';
}
const outerText = (s) => (s && s.outer ? f2(s.outer) : '—');
const padOf = (r) => { if (r.d === undefined || r.d === null) return null; const bw = Math.max(...SIDE[r.corner].map((x) => (r.stroke ? r.stroke.border[x] || 0 : 0))); return r.d - bw; };

/** 一列精简成表要的栏位。 */
export function slim(run, r) {
  return {
    combo: run.combo, scenario: run.scenario, state: run.state, child: r.child, parent: r.parent, corner: r.corner, status: r.status,
    R: +f2(r.R), Rdecl: r.Rdecl, stroke: strokeText(r.stroke, r.corner), outer: outerText(r.stroke), pad: padOf(r) === null ? null : +f2(padOf(r)),
    d: r.d === undefined ? null : +f2(r.d), dx: +f2(r.dx), dy: +f2(r.dy), r: +f2(r.r), rdecl: r.rdecl, target: r.target === undefined || r.target === null ? null : +f2(r.target),
    write: r.target === undefined || r.target === null ? null : roundHalf(r.target), B: r.B, Bsrc: r.Bsrc, Bdecl: r.Bdecl,
    visualParent: !!r.visualParent, viaCornerParent: !!r.viaCornerParent, w: r.w, h: r.h, scaled: !!r.scaled, ring: r.ring ? `${r.ring.style} ${r.ring.width}px 间距 ${r.ring.offset}px` : null,
  };
}

const NEED = new Set(['fix', 'fix-near', 'variant', 'transform']);
const isProblem = (s) => NEED.has(s.status) || (s.status === 'focus' && s.target !== null && Math.abs(s.target - s.r) >= 0.5);

export function pairKey(s) { return `${s.child} ← ${s.parent} ${s.corner}`; }

/** 一组列 → 按「元件 ← 父」分组，每组列出不同的数值组合与出现在哪里。 */
function groupRows(rows) {
  const g = new Map();
  for (const s of rows) {
    const k = `${s.child} ← ${s.parent}`;
    if (!g.has(k)) g.set(k, { child: s.child, parent: s.parent, variants: new Map() });
    const v = `${s.status}|${s.R}|${s.stroke}|${s.outer}|${s.pad}|${s.d}|${s.r}|${s.target}|${s.B}`;
    const grp = g.get(k);
    if (!grp.variants.has(v)) grp.variants.set(v, { ...s, corners: new Set(), where: new Set(), combos: new Set() });
    const x = grp.variants.get(v);
    x.corners.add(s.corner); x.where.add(`${s.scenario}${s.state === 'base' ? '' : `（${s.state}）`}`); x.combos.add(s.combo);
  }
  return [...g.values()];
}
const cornersText = (set) => ['tl', 'tr', 'br', 'bl'].filter((k) => set.has(k)).map((k) => CORNER_NAME[k]).join('、');
const combosText = (set) => (set.size === 4 ? '四种组合一样' : [...set].join('、'));
const whereText = (set) => { const a = [...set]; return a.length > 6 ? `${a.slice(0, 6).join('、')} 等 ${a.length} 处` : a.join('、'); };

export function writeTable(dir, res, { meta, inv, SCENARIOS, NOT_SCREEN, exceptions = [] }) {
  const all = [];
  for (const run of res.runs) for (const r of run.rows) all.push(slim(run, r));
  const errors = res.runs.filter((r) => r.error);
  const count = {};
  for (const s of all) count[s.status] = (count[s.status] || 0) + 1;
  const measured = new Map();
  for (const run of res.runs) {
    if (!measured.has(run.scenario)) measured.set(run.scenario, { combos: new Set(), states: new Set(), rows: 0, error: [] });
    const m = measured.get(run.scenario);
    m.combos.add(run.combo); m.states.add(run.state); m.rows += run.rows.length; if (run.error) m.error.push(`${run.combo}：${run.error}`);
  }
  writeFileSync(`${dir}表.json`, JSON.stringify({ meta, count, errors, rows: all }, null, 0));

  const L = [];
  L.push('# 嵌套圆角量测表（第 6 件 Task 5b）', '');
  L.push(`- 量的时间：${meta.startedAt}；浏览器：${meta.browser}；css/app.css sha256：\`${meta.cssSha256}\``);
  L.push(`- 组合：${meta.combos.join('、')}（只量默认字级、不量增加对比度）；画面：${meta.only ? meta.only.join('、') : '全部'}`);
  L.push(`- 对外请求拦下 ${meta.blocked.length} 个；console 错误（不含 404）${meta.consoleErrors.length} 个${meta.consoleErrors.length ? `：${meta.consoleErrors.slice(0, 5).join('；')}` : ''}`);
  L.push('- 栏位：R＝父外圆角（浏览器缩小后的值）；描边＝border／inset 0 0 0 Npx（算进 d）；外圈＝0 0 0 Npx（不算进 d）；内间距＝d－border；d＝沿直边量的父子外缘距离；r＝子现在的圆角；目标＝照用户规则算的原数（写进 CSS 时四舍五入到 0.5）；B＝子元件单独用的圆角（来源）。', '');
  L.push('## 结论统计（每个角、每个组合、每个状态各算一次）', '');
  for (const [k, v] of Object.entries(count).sort((a, b) => b[1] - a[1])) L.push(`- ${STATUS_TEXT[k] || k}：${v}`);
  L.push('');
  const section = (title, filter, note = '') => {
    const rows = all.filter(filter);
    L.push(`## ${title}（${rows.length} 个角）`, '');
    if (note) L.push(note, '');
    if (!rows.length) { L.push('（没有）', ''); return; }
    L.push('| 元件 ← 父 | 角 | R | 描边 | 外圈 | 内间距 | d | 现在 r | 目标 | 写成 | B（来源） | 组合 | 画面 |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const grp of groupRows(rows)) {
      for (const v of grp.variants.values()) {
        const ex = matchException(v, exceptions);
        const tag = [v.visualParent ? '（父＝同层的底）' : '', v.viaCornerParent ? '（父＝角上的裁切祖先）' : '', v.ring ? `（${v.ring}）` : '', ex && v.status !== 'focus' ? ` **例外：${ex.kind}**` : ''].join('');
        L.push(`| \`${grp.child}\` ← \`${grp.parent}\`${tag} | ${cornersText(v.corners)}${v.corners.size < 4 ? ' ⚠四角不同' : ''} | ${f2(v.R)} | ${v.stroke} | ${v.outer} | ${f2(v.pad)} | ${f2(v.d)} | ${f2(v.r)} | ${f2(v.target)} | ${v.write ?? '—'} | ${v.B ?? '—'}${v.Bsrc ? `（${v.Bsrc}）` : ''} | ${combosText(v.combos)} | ${whereText(v.where)} |`);
      }
    }
    L.push('');
  };
  section('要改', (s) => s.status === 'fix' || s.status === 'fix-near', '「⚠四角不同」＝同一个元件只有部分角要改（停点 1 给用户看）。标「例外」的这次不改，理由见 scripts/radius-audit/exceptions.json。');
  section('疑似设计变体（d ≥ 2R 或 R＝0，而现在 r ≠ B；不自动改，停点 1 问用户）', (s) => s.status === 'variant');
  section('有变形（人工看）', (s) => s.status === 'transform');
  section('焦点框（这次不改，裁定 16）——跟规则差 ≥ 0.5px 的', (s) => s.status === 'focus' && s.target !== null && Math.abs(s.target - s.r) >= 0.5);
  section('svg 线条图示（盒子透明、四角看不到，不算）——四边等距、如果算的话跟规则差 ≥ 0.5px 的', (s) => s.status === 'icon' && s.target !== null && Math.abs(s.target - s.r) >= 0.5,
    '诠释：裁定 1 写「img/svg/canvas 本身」算子元件；这里只把「svg 自己没有底色、背景图、边框、阴影」的线条图示排除（看得到的只有线条，角是空的，圆角改了画面不变）。有底色的 svg、img、canvas 照算。请主控确认。');
  section('父裁切、已同心（不改、不算一处）', (s) => s.status === 'clip-ok');
  section('对（跟规则差 < 0.5px）', (s) => s.status === 'ok');
  section('椭圆／百分比（不算）', (s) => s.status === 'ellipse');
  section('同色（不改）', (s) => s.status === 'same-color');
  L.push('## 胶囊／圆形（维持）、两边距离不一样（不动）、焦点框跟规则一致', '');
  for (const st of ['pill', 'uneven']) {
    const grp = groupRows(all.filter((s) => s.status === st));
    L.push(`- ${STATUS_TEXT[st]}：${grp.length} 组——${grp.map((g) => `\`${g.child}\``).filter((x, i, a) => a.indexOf(x) === i).slice(0, 80).join('、')}`);
  }
  const focusOk = groupRows(all.filter((s) => s.status === 'focus' && !(s.target !== null && Math.abs(s.target - s.r) >= 0.5)));
  L.push(`- 焦点框跟规则一致：${focusOk.length} 组`, '');
  L.push('## 画面清单（从程式产生：js/ 里 open／mount／render／show 开头的函数、role dialog、overlay）', '');
  L.push('| 清单项目 | 量了吗 |', '|---|---|');
  for (const it of inv) {
    const sc = SCENARIOS.find((x) => x.covers.includes(it.key));
    const reason = NOT_SCREEN[it.key];
    L.push(`| \`${it.key}\`（${it.kind}，第 ${it.line} 行） | ${sc ? `量了：${sc.id}` : reason ? `没单独量：${reason}` : '**没量（清单新出现？）**'} |`);
  }
  L.push('', '## 每个画面量了什么', '', '| 画面 | 组合 | 状态 | 列数 | 错误／说明 |', '|---|---|---|---|---|');
  for (const [id, m] of measured) { const sc = SCENARIOS.find((x) => x.id === id); L.push(`| ${id} | ${[...m.combos].join('、')} | ${[...m.states].join('、')} | ${m.rows} | ${m.error.join('；') || (sc && sc.zero ? `0 处的原因：${sc.zero}（打开确认 ${sc.ready}）` : '—')} |`); }
  L.push('');
  writeFileSync(`${dir}表.md`, L.join('\n'));
  return { all, count };
}

/** baseline：冻结的 B（元件@宽 → 四角）＋每个画面、组合、状态的配对清单。 */
export function buildBaseline(res, { meta, B, SCENARIOS }) {
  const screens = {};
  for (const run of res.runs) {
    if (run.error) throw new Error(`有画面量失败，不能冻结 baseline：${run.scenario} ${run.combo} ${run.error}`);
    const keys = [...new Set(run.rows.map((r) => pairKey(slim(run, r))))].sort();
    const sc0 = SCENARIOS.find((x) => x.id === run.scenario);
    if (!keys.length && run.state === 'base' && !(sc0 && sc0.zero && sc0.ready)) throw new Error(`画面 ${run.scenario} ${run.combo} 一处都没量到`);
    ((screens[run.scenario] ||= {})[run.combo] ||= {})[run.state] = keys;
  }
  const frozen = {};
  for (const [k, v] of [...B.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!v) continue;
    frozen[k] = Object.fromEntries(Object.entries(v).map(([c, x]) => [c, { v: x.v, decl: x.decl, src: x.src }]));
  }
  return { note: '嵌套圆角 Task 5b：改圆角之前冻结的 B 与配对清单；--check 只读这份、不重新推导 B。screens：画面 → 状态 → 组合（逗号分隔）→ 配对清单（子 ← 父 角）。', createdAt: meta.startedAt, cssSha256: meta.cssSha256, B: frozen, screens: compactScreens(screens) };
}

/** 配对清单压缩：同一画面、状态里，四个组合大多一样 → 每项只写一次，按「适用的组合」分组。 */
export function compactScreens(screens) {
  const out = {};
  for (const [sc, byCombo] of Object.entries(screens)) {
    const per = {}; // state → key → [combo]
    for (const [c, byState] of Object.entries(byCombo)) for (const [st, keys] of Object.entries(byState)) {
      per[st] ||= {};
      if (!keys.length) per[st]['（0 处）'] = [...(per[st]['（0 处）'] || []), c];
      for (const k of keys) (per[st][k] ||= []).push(c);
    }
    out[sc] = {};
    for (const [st, m] of Object.entries(per)) {
      const groups = {};
      for (const [k, cs] of Object.entries(m)) (groups[cs.join(',')] ||= []).push(k);
      out[sc][st] = Object.fromEntries(Object.entries(groups).map(([cs, keys]) => [cs, keys.filter((k) => k !== '（0 处）').sort()]));
    }
  }
  return out;
}
/** 展开回 画面 → 组合 → 状态 → 清单。 */
export function expandScreens(compact) {
  const out = {};
  for (const [sc, bySt] of Object.entries(compact)) for (const [st, groups] of Object.entries(bySt)) for (const [cs, keys] of Object.entries(groups)) {
    for (const c of cs.split(',')) (((out[sc] ||= {})[c] ||= {})[st] ||= []).push(...keys);
  }
  return out;
}

/** 例外比对：exceptions 每项 { status（必填：只放过这一类）, state?, child?, parent?, corners?, states?, scenarios?, combos?, pin?, kind, reason }。
 *  pin＝钉住的数值（R、d、r、target），量到的对不上 → checkAgainst 判失败（pinMismatch）。没写 status 的例外一律不放过。 */
export function matchException(s, exceptions) {
  return exceptions.find((e) => !!e.status && e.status === s.status && (e.state ? e.state === s.state : true)
    && (e.child ? e.child === s.child : true) && (e.parent ? e.parent === s.parent : true)
    && (e.corners ? e.corners.includes(s.corner) : true) && (e.states ? e.states.includes(s.state) : true)
    && (e.scenarios ? e.scenarios.includes(s.scenario) : true) && (e.combos ? e.combos.includes(s.combo) : true)) || null;
}

/** 例外钉的数值（pin）跟量到的对不上 → 回传说明；对得上（或没钉）回 null。 */
const PIN_KEYS = ['R', 'd', 'r', 'target'];
export function pinMismatch(s, e) {
  if (!e.pin) return null;
  const bad = Object.entries(e.pin).filter(([k, v]) => !(typeof s[k] === 'number' && Math.abs(s[k] - v) < 0.01));
  return bad.length ? bad.map(([k, v]) => `钉 ${k} ${v}、量到 ${s[k] ?? '—'}`).join('；') : null;
}
const excName = (e) => `${e.child || e.state || '（没写元件）'}${e.parent ? ` ← ${e.parent}` : ''}［${e.status || '没写类别'}］`;
/** 例外清单本身要写对：每条都要有 status（只放过哪一类）、kind；pin 只能钉 R、d、r、target。 */
export function exceptionErrors(exceptions) {
  const out = [];
  exceptions.forEach((e, i) => {
    const name = `例外第 ${i + 1} 条 ${excName(e)}`;
    if (!e.status) out.push(`${name} 没写 status（要写只放过哪一类，例如 fix-near、transform、focus）`);
    else if (!STATUS_TEXT[e.status]) out.push(`${name} 的 status「${e.status}」不是量法的类别`);
    if (!e.kind) out.push(`${name} 没写 kind`);
    if (e.pin) for (const k of Object.keys(e.pin)) if (!PIN_KEYS.includes(k)) out.push(`${name} 的 pin 只能钉 ${PIN_KEYS.join('、')}（写了 ${k}）`);
  });
  return out;
}

/** --only、--combos 写的名字要存在（打错字时不准变成「量了 0 个、照样通过」）。only／combos 是 null 表示没写。 */
export function checkSelection({ only, combos, scenarioIds, comboIds }) {
  const out = [];
  if (only) {
    if (!only.length) out.push('--only 是空的');
    for (const n of only) if (!scenarioIds.includes(n)) out.push(`--only 写的画面不存在：「${n}」（画面名字看 screens.mjs 的 SCENARIOS id）`);
  }
  if (combos) {
    if (!combos.length) out.push('--combos 是空的');
    for (const n of combos) if (!comboIds.includes(n)) out.push(`--combos 写的组合不存在：「${n}」（有的：${comboIds.join('、')}）`);
  }
  return out;
}

/** 变异自检：--check 不通过，而且失败行里点名了改坏的元件，才算抓到。 */
export function mutationCaught(out, element) {
  return !out.ok && out.lines.some((l) => l.startsWith('✗') && l.includes(element));
}

/** 重冻 baseline 前跟旧的比：配对（画面 组合 状态｜子 ← 父 角）新增、少了；B 只比数值（来源行号变了不算）。 */
export function diffBaselines(oldBl, newBl) {
  const flat = (bl) => {
    const s = new Set();
    for (const [sc, byC] of Object.entries(expandScreens(bl.screens || {}))) for (const [c, bySt] of Object.entries(byC)) for (const [st, keys] of Object.entries(bySt)) {
      s.add(`${sc} ${c} ${st}｜（这个画面状态）`);
      for (const k of keys) s.add(`${sc} ${c} ${st}｜${k}`);
    }
    return s;
  };
  const a = flat(oldBl); const b = flat(newBl);
  const oB = oldBl.B || {}; const nB = newBl.B || {};
  const vals = (x) => JSON.stringify(Object.keys(x).sort().map((k) => [k, x[k] && x[k].v]));
  return {
    added: [...b].filter((k) => !a.has(k)).sort(), removed: [...a].filter((k) => !b.has(k)).sort(),
    bAdded: Object.keys(nB).filter((k) => !(k in oB)).sort(), bRemoved: Object.keys(oB).filter((k) => !(k in nB)).sort(),
    bChanged: Object.keys(nB).filter((k) => k in oB && vals(oB[k]) !== vals(nB[k])).sort(),
  };
}
export function formatBaselineDiff(d, n = 8) {
  const eg = (list) => (list.length ? `（例：${list.slice(0, n).join('；')}${list.length > n ? ` …共 ${list.length} 项` : ''}）` : '');
  return [
    `重冻 baseline，跟旧的比：配对新增 ${d.added.length} 项、少了 ${d.removed.length} 项；B 新增 ${d.bAdded.length}、少了 ${d.bRemoved.length}、数值变了 ${d.bChanged.length} 个元件`,
    ...(d.added.length ? [`  新增${eg(d.added)}`] : []),
    ...(d.removed.length ? [`  少了${eg(d.removed)}`] : []),
    ...(d.bAdded.length ? [`  B 新增${eg(d.bAdded)}`] : []),
    ...(d.bRemoved.length ? [`  B 少了${eg(d.bRemoved)}`] : []),
    ...(d.bChanged.length ? [`  B 数值变了${eg(d.bChanged)}`] : []),
    '  （重冻要主控在账本记理由）',
  ];
}

/** --check：⓪防空过（名字打错、一个都没量到、例外清单写错）①每个画面量到 > 0、baseline 有的配对一项都不能少（新增的只印出来、不算失败，照样走③）
 *  ②画面清单每项都有量或有原因 ③差 ≥ 0.5 而不在例外（类别、钉的数值都要对上）→ 失败。没用到的例外印出来、不算失败。 */
export function checkAgainst(res, { baseline: bl, exceptions, inv, NOT_SCREEN, SCENARIOS, only, combos }) {
  const baseline = { ...bl, screens: expandScreens(bl.screens) };
  const fails = []; const infos = [];
  const fail = (m) => fails.push(`✗ ${m}`);
  // ⓪
  for (const m of checkSelection({ only, combos: null, scenarioIds: SCENARIOS.map((x) => x.id), comboIds: [] })) fail(m);
  if (!res.runs.length) fail('一个画面状态都没量到（--only／--combos 打错名字？）');
  for (const m of exceptionErrors(exceptions)) fail(m);
  // ②
  for (const it of inv) {
    const sc = SCENARIOS.find((x) => x.covers.includes(it.key));
    if (!sc && !NOT_SCREEN[it.key]) fail(`画面清单新出现、没量也没写原因：${it.key}（第 ${it.line} 行）`);
  }
  for (const sc of SCENARIOS) for (const k of sc.covers) if (!inv.find((it) => it.key === k)) fail(`情境 ${sc.id} 写的清单项目已经不在程式里：${k}`);
  for (const k of Object.keys(NOT_SCREEN)) if (!inv.find((it) => it.key === k)) fail(`「不是画面」清单写的项目已经不在程式里：${k}`);
  // ①
  const added = new Map(); // 配对 → { n, eg }
  for (const run of res.runs) {
    if (run.error) { fail(`${run.scenario} ${run.combo} 量失败：${run.error}`); continue; }
    const sc0 = SCENARIOS.find((x) => x.id === run.scenario);
    for (const w of run.wide || []) fail(`${run.scenario} ${run.combo} ${run.state} 左右推得动：${w}`);
    if (run.state === 'base' && !run.rows.length) {
      if (sc0 && sc0.zero && sc0.ready) infos.push(`· ${run.scenario} ${run.combo} 0 处（已确认打开：看得到 ${sc0.ready}；原因：${sc0.zero}）`);
      else fail(`${run.scenario} ${run.combo} 一处都没量到`);
    }
    const want = baseline.screens[run.scenario] && baseline.screens[run.scenario][run.combo] && baseline.screens[run.scenario][run.combo][run.state];
    if (!want) { fail(`baseline 没有 ${run.scenario} ${run.combo} ${run.state}（新画面或新状态？）`); continue; }
    const got = new Set(run.rows.map((r) => pairKey(slim(run, r))));
    const missing = want.filter((k) => !got.has(k));
    if (missing.length) fail(`${run.scenario} ${run.combo} ${run.state} 少了 ${missing.length} 项：${missing.slice(0, 5).join('；')}`);
    for (const k of got) {
      if (want.includes(k)) continue;
      const a = added.get(k) || { n: 0, eg: `${run.scenario} ${run.combo} ${run.state}` };
      a.n++; added.set(k, a);
    }
  }
  if (added.size) {
    infos.push(`· 新增配对（baseline 没有；不算失败，照样走规则检查）${added.size} 种：`);
    for (const [k, a] of [...added].slice(0, 20)) infos.push(`  ${k} ×${a.n} 个画面状态（例：${a.eg}）`);
    if (added.size > 20) infos.push(`  …还有 ${added.size - 20} 种`);
  }
  for (const [sc, byCombo] of Object.entries(baseline.screens)) {
    if (only && !only.includes(sc)) continue;
    for (const c of combos) {
      if (!byCombo[c.id]) continue;
      for (const st of Object.keys(byCombo[c.id])) if (!res.runs.find((r) => r.scenario === sc && r.combo === c.id && r.state === st)) fail(`baseline 有、这次没量到：${sc} ${c.id} ${st}`);
    }
  }
  // ③
  const excUsed = new Map(); let problems = 0;
  for (const run of res.runs) {
    for (const r of run.rows) {
      const s = slim(run, r);
      if (!isProblem(s)) continue;
      problems++;
      const where = `${s.scenario} ${s.combo} ${s.state}：${s.child} ← ${s.parent} ${CORNER_NAME[s.corner]}`;
      const e = matchException(s, exceptions);
      if (e) {
        const bad = pinMismatch(s, e);
        if (bad) { fail(`${where} 例外「${e.kind}」钉的数值对不上：${bad}`); continue; }
        excUsed.set(e, (excUsed.get(e) || 0) + 1);
        continue;
      }
      fail(`${where} ${STATUS_TEXT[s.status]}（R ${s.R} d ${s.d} r ${s.r} → ${s.target}）`);
    }
  }
  for (const [e, n] of excUsed) infos.push(`· 例外（不算失败）×${n}：${e.child || e.state || ''}${e.parent ? ` ← ${e.parent}` : ''}［${e.status}］——${e.kind}：${e.reason}`);
  for (const e of exceptions) if (!excUsed.has(e)) infos.push(`· 例外没用到（不算失败；可能已经修好、或这次没量到那个画面）：${excName(e)}——${e.kind}`);
  const ok = !fails.length;
  const summary = { problems, exceptions: [...excUsed.values()].reduce((a, b) => a + b, 0), runs: res.runs.length, added: added.size, fails: fails.length };
  const verdict = `${ok ? '✓ 通过' : '✗ 不通过'}：量 ${res.runs.length} 个画面状态；差 ≥ 0.5px 的角 ${problems} 个，都在例外里的 ${summary.exceptions} 个${fails.length ? `；失败 ${fails.length} 条` : ''}`;
  // 失败太多时只印前 60 条（失败放最前面，不会被说明行挤掉）
  const shown = fails.length > 60 ? [...fails.slice(0, 60), `…（还有 ${fails.length - 60} 条失败，略）`] : fails;
  return { ok, lines: [...shown, ...infos, verdict], summary };
}
