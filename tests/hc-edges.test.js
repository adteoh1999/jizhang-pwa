// 改版 C Task 20-2：增加对比度时的实线边、亮边与白光拿掉、柠檬卡亮光关掉（设计 §4.3；主控裁定 task-20-rulings.md R2-1、R2-2、R2-7、R2-8、R2-10）。
// 实线一律用 box-shadow 外圈（不用 border：版面不位移），颜色 --ink-2／柠檬卡 --card-ink-2（.72；设计写的 .35 压页面底不到 3:1，裁定 R2-1）。
// 规则都在顶层 @media (prefers-contrast: more) 里、排在基础规则之后（同优先度靠顺序）；降低透明度只换不透明底色（Task 4），不加边。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css } from './helpers/css-tokens.js';

const HC = '@media (prefers-contrast: more)';
// 顶层区块（一般规则或 @media）：start＝区块开头、open＝左大括号、end＝右大括号的位置；prelude＝大括号前面的字
function topLevelBlocks(src) {
  const out = [];
  let depth = 0;
  let from = 0;
  let open = -1;
  for (let k = 0; k < src.length; k++) {
    const ch = src[k];
    if (ch === '{') {
      if (depth++ === 0) open = k;
    } else if (ch === '}') {
      if (--depth === 0) { out.push({ start: from, open, end: k, prelude: src.slice(from, open).trim(), body: src.slice(open + 1, k) }); from = k + 1; }
    } else if (ch === ';' && depth === 0) from = k + 1;
  }
  return out;
}
const TOP = topLevelBlocks(css);
const decls = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim().replace(/\s+/g, ' ')]));
const selList = (s) => s.split(',').map((x) => x.trim());
const rulesIn = (b) => [...b.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: selList(m[1]), d: decls(m[2]), at: b.open + 1 + m.index }));
// 顶层增加对比度区块里的规则；最外层（不在 @ 区块里）的基础规则
const hcRules = () => TOP.filter((b) => b.prelude === HC).flatMap(rulesIn);
const baseRules = () => TOP.filter((b) => !b.prelude.startsWith('@')).map((b) => ({ sels: selList(b.prelude), d: decls(b.body), at: b.start }));
function baseAt(sel) {
  const hits = baseRules().filter((r) => r.sels.includes(sel));
  assert.ok(hits.length, `找不到基础规则 ${sel}`);
  return Math.max(...hits.map((r) => r.at));
}
// 增加对比度里刚好一条「选择器清单含 sel、有 prop」的规则，而且排在基础规则（baseSel）之后；回传值
function hcOne(sel, prop, baseSel = sel) {
  const hits = hcRules().filter((r) => r.sels.includes(sel) && prop in r.d);
  assert.equal(hits.length, 1, `${sel} 的增加对比度 ${prop} 规则要刚好一条（现在 ${hits.length} 条）`);
  assert.ok(hits[0].at > baseAt(baseSel), `${sel} 的增加对比度规则要排在基础规则 ${baseSel} 之后`);
  return hits[0].d[prop];
}

// ---------- R2-1 实线边 ----------
const EDGED = ['.tabbar-cap', '.tabbar-side', '.alert', '.sheet-group', '.sheet-cancel', '.home-row'];
test('R2-1 增加对比度：导航胶囊与个人圆钮、对话框、底部选单（选项组、取消钮）、账单卡加一圈 --ink-2 实线（box-shadow 外圈，不加 border），排在基础规则之后', () => {
  for (const sel of EDGED) {
    assert.equal(hcOne(sel, 'box-shadow'), '0 0 0 1px var(--ink-2)', sel);
    assert.ok(!hcRules().some((r) => r.sels.includes(sel) && Object.keys(r.d).some((k) => /^border/.test(k))), `${sel} 不加 border（版面会位移 1px）`);
  }
});

test('R2-1 增加对比度：子页导航条下缘 1px --ink-2 实线（画在条子里面，inset）', () => {
  assert.equal(hcOne('.nav-page-bar', 'box-shadow'), 'inset 0 -1px 0 var(--ink-2)');
});

test('R2-1 降低透明度不加边：只要区块条件含降低透明度（含跟增加对比度合写的），里面不碰这几个元件的 box-shadow、border', () => {
  const RT = TOP.filter((b) => /prefers-reduced-transparency/.test(b.prelude));
  assert.ok(RT.length >= 1, '找不到降低透明度的区块');
  for (const b of RT) {
    for (const r of rulesIn(b)) {
      for (const sel of [...EDGED, '.nav-page-bar']) {
        if (r.sels.includes(sel)) assert.ok(!Object.keys(r.d).some((k) => /^(box-shadow|border)/.test(k)), `${b.prelude}：${sel}`);
      }
    }
  }
});

// ---------- R2-2 亮边、白光拿掉 ----------
test('R2-2 亮边拿掉：每个用 --row-shadow（上缘亮边＋细框＋投影）的元件，增加对比度时都有一条不含 --row-shadow 的 box-shadow，排在基础规则之后', () => {
  const users = [...new Set(baseRules().filter((r) => /var\(--row-shadow\)/.test(r.d['box-shadow'] || '')).flatMap((r) => r.sels))].sort();
  assert.ok(users.length >= 10, `--row-shadow 的用处只找到 ${users.length} 个：${users.join(' | ')}`);
  const missing = users.filter((sel) => {
    const hits = hcRules().filter((r) => r.sels.includes(sel) && 'box-shadow' in r.d && !/--row-shadow/.test(r.d['box-shadow']));
    return !hits.length || !hits.every((r) => r.at > baseAt(sel));
  });
  assert.deepEqual(missing, []);
});

test('R2-2 已有实线 border 的米白卡（记一笔的卡片、金额卡，登录输入框、验证码六格）：增加对比度时 box-shadow: none；金额错误只留红框', () => {
  for (const sel of ['.entry-card', '.entry-amount-row', '.login-input', '.login-cell']) assert.equal(hcOne(sel, 'box-shadow'), 'none', sel);
  assert.deepEqual(['box-shadow', 'border-color'].map((p) => hcOne('.entry-amount.has-error .entry-amount-row', p)), ['inset 0 0 0 1px var(--red)', 'var(--red)']);   // Task 20-4 ⑨：外圈 border 也红
  // 登录框聚焦、错误的规则（.login-input:focus 等，优先度 0,2,0）要照旧压得过：增加对比度那条只能是单一 class（0,1,0）
  for (const r of hcRules().filter((x) => x.sels.some((s) => /^\.login-(input|cell)$/.test(s)) && 'box-shadow' in x.d)) {
    for (const s of r.sels) assert.match(s, /^\.[\w-]+$/, `${s} 要是单一 class`);
  }
});

test('空月份的圆图示（米白圆底＋账单卡阴影）：增加对比度时跟账单卡一样换成一圈 --ink-2 实线', () => {
  assert.equal(hcOne('.home-empty-icon', 'box-shadow'), '0 0 0 1px var(--ink-2)');
});

test('R2-2 柠檬卡：增加对比度时 box-shadow 只剩一圈 --card-ink-2（投影与上缘亮边拿掉）；背景只留 170deg 三段柠檬（右上白光拿掉，色号跟柠檬卡共用规则一样）', () => {
  const CARDS = ['.home-card', '.stats-summary', '.wl-card'];
  const base = baseRules().filter((r) => CARDS.every((s) => r.sels.includes(s)) && /linear-gradient\(170deg/.test(r.d.background || ''));
  assert.equal(base.length, 1, '柠檬卡共用规则');
  const lemon = base[0].d.background.match(/linear-gradient\(170deg[^)]*\)/)[0];
  for (const sel of CARDS) {
    assert.equal(hcOne(sel, 'box-shadow'), '0 0 0 1px var(--card-ink-2)', sel);
    const bg = hcOne(sel, 'background');
    assert.doesNotMatch(bg, /radial-gradient|rgba\(255, 255, 255/, `${sel} 白光要拿掉`);
    assert.equal(bg, lemon, `${sel} 只留三段柠檬`);
  }
});

// ---------- R2-7 柠檬卡按压亮光 ----------
test('R2-7 增加对比度：柠檬卡按压亮光 .spot 不显示；按压下沉照旧（增加对比度里不改卡片与后叠的 transform）', () => {
  assert.equal(hcOne('.spot', 'display'), 'none');
  const PRESS = /^\.(home-card|stats-summary)(\.is-pressed)?$|home-card-wrap\.is-pressed/;
  assert.ok(!hcRules().some((r) => r.sels.some((s) => PRESS.test(s)) && 'transform' in r.d), '按压下沉照旧');
});

// ---------- R2-10 青色分类卡、统计小圆环 ----------
test('R2-10 增加对比度：青色分类卡一圈 --ink-2（往上的青色投影与亮边拿掉）；统计小圆环中间的分类圆底一圈 --ink-2（已删除／未分类的灰圆照旧不加）', () => {
  assert.equal(hcOne('.stats-drawer', 'box-shadow'), '0 0 0 1px var(--ink-2)');
  assert.equal(hcOne('.rg-stats:not(.is-muted) .rg-mid', 'box-shadow', '.rg-stats .rg-mid'), '0 0 0 1px var(--ink-2)');
  const bare = hcRules().filter((r) => r.sels.some((s) => /^\.rg-stats(\.is-muted)? \.rg-mid$/.test(s)) && 'box-shadow' in r.d);
  assert.deepEqual(bare.map((r) => r.sels.join(', ')), [], '灰圆不加框');
});

// ---------- R2-8 TNG 开关 ----------
test('R2-8 TNG 开关：增加对比度时圆钮加一圈 --ink-2（写在原本轨道内框那块 @media 里，开关的 @media 照旧只有那一块增加对比度）', () => {
  const blocks = TOP.filter((b) => b.prelude === HC && b.body.includes('.tng-switch'));
  assert.equal(blocks.length, 1, '开关的增加对比度规则只在一块 @media 里');
  const rs = rulesIn(blocks[0]);
  const knob = rs.filter((r) => r.sels.includes('.tng-switch::after'));
  assert.equal(knob.length, 1, '圆钮刚好一条');
  assert.equal(knob[0].d['box-shadow'], '0 0 0 1px var(--ink-2)');
  assert.ok(knob[0].at > baseAt('.tng-switch::after'), '排在基础规则之后');
  const track = rs.filter((r) => r.sels.includes('.tng-switch'));
  assert.equal(track.length, 1);
  assert.equal(track[0].d['box-shadow'], 'inset 0 0 0 1px var(--ink-2)', '轨道内框照旧');
});
