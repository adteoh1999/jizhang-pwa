// 第 6 件 Task 12d：开场缩卡退场后，首页柠檬卡后面两张（青 ::before、米 ::after）依序滑上来
// （简报 .superpowers/sdd/2026-12-11-nav-theme/task-12d-brief.md；主控裁定 12d-1、12d-2、减少动态那条）。
// 数值照手机样品（抄成下面的 SAMPLE 常数，执行时不读 docs/：docs/ 在 .gitignore 里，新 clone、worktree、git archive 都没有）：
// renderHome(true) 的 go(p1, 'up', 420, 260)、go(p2, 'up', 420, 330)，go 的 cubic-bezier(.2,.8,.2,1)，
// @keyframes up 的 from（opacity 0、translateY(26px)）。样品 p1＝青（--aqua）、p2＝米（--peek2）。
// - CSS：两条规则在顶层、fill 用 backwards（播完不留填充，按压下沉照常）；keyframes 只写 from、只动 opacity／transform；
//   减少动态写进现有那块（有 .home-card-wrap.is-pressed::before 的那块），不新增 @media 区块。
// - js/ui/home.js 的 playStackIn：加 is-stack-in；米色那张（::after）的 stack-in 播完或被取消、或保险计时先到，就拿掉（两者都清干净）。
// - app.js：只在 splashExitHome 给的 { morph: true }（真的缩卡那次）才呼叫，在 update 里 mountShell 之后；不自己判断减少动态、VT。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { css } from './helpers/css-tokens.js';
import { stripComments } from './helpers/strip-comments.js';
import * as home from '../js/ui/home.js';

// 用名字空间取（还没有这个 export 时每条测试各自红，不会整档 import 失败）
const playStackIn = (...a) => home.playStackIn(...a);

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

const BEFORE = '.home-card-wrap.is-stack-in::before';
const AFTER = '.home-card-wrap.is-stack-in::after';
const RM = '@media (prefers-reduced-motion: reduce)';

// 手机样品的数值（Task 12d 修正 2：照抄成常数，执行时不读 docs/ 底下任何档）。出处 docs/nav-theme/sample/index.html：
//   :52  .peek.p1{bottom:-12px;background:var(--aqua)}.peek.p2{…;background:var(--peek2)}（p1 青、p2 米）
//   :165 @keyframes up{from{opacity:0;transform:translateY(26px)}to{opacity:1;transform:none}}
//   :325 const go = (el, name, dur, delay) => { el.style.animation = `${name} ${dur}ms cubic-bezier(.2,.8,.2,1) ${delay}ms both`; };
//   :326 go(body.querySelector('.p1'), 'up', 420, 260); go(body.querySelector('.p2'), 'up', 420, 330);
// App 对应：青＝.home-card-wrap::before（var(--aqua)）、米＝.home-card-wrap::after（var(--peek-2)，样品叫 --peek2）
const SAMPLE = Object.freeze({
  ease: 'cubic-bezier(.2,.8,.2,1)',
  peeks: Object.freeze([
    Object.freeze({ sel: BEFORE, cls: 'p1', color: '--aqua', dur: 420, delay: 260 }),
    Object.freeze({ sel: AFTER, cls: 'p2', color: '--peek2', dur: 420, delay: 330 }),
  ]),
  from: Object.freeze({ opacity: '0', transform: 'translateY(26px)' }),
  to: Object.freeze({ opacity: '1', transform: 'none' }),
});

// 顶层区块：{ prelude, body, at }（at＝左大括号在 css 里的位置）
function topBlocks(src) {
  const out = [];
  for (let k = 0, depth = 0, from = 0, open = -1; k < src.length; k++) {
    const c = src[k];
    if (c === '{') { if (depth++ === 0) open = k; }
    else if (c === '}') { if (--depth === 0) { out.push({ prelude: src.slice(from, open).trim(), body: src.slice(open + 1, k), at: open }); from = k + 1; } }
    else if (c === ';' && depth === 0) from = k + 1;
  }
  return out;
}
// 区块里最内层的规则；at＝在 css 里的位置
const rulesIn = (body, base = 0) => [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2], at: base + m.index }));
const selList = (sel) => sel.split(',').map((s) => s.trim());
const decls = (body) => Object.fromEntries(body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
  const i = d.indexOf(':');
  return [d.slice(0, i).trim(), d.slice(i + 1).trim()];
}));
const noSpace = (s) => s.replace(/\s+/g, '');
// animation 简写拆成记号（cubic-bezier(…) 里的逗号、空白不拆）
const tokens = (v) => v.match(/[\w-]+\([^)]*\)|[^\s]+/g);

const TOPS = topBlocks(css);
const TOP_RULES = TOPS.filter((b) => !b.prelude.startsWith('@')).map((b) => ({ sel: b.prelude, body: b.body, at: b.at }));
// 所有最内层规则（含 @media 里的），带外层 prelude
const ALL_RULES = TOPS.flatMap((b) => (b.prelude.startsWith('@media')
  ? rulesIn(b.body, b.at + 1).map((r) => ({ ...r, media: b.prelude }))
  : b.prelude.startsWith('@') ? [] : [{ sel: b.prelude, body: b.body, at: b.at, media: null }]));

// 顶层那条只有这个选择器的规则的 animation，拆成 { name, dur, ease, delay, fill, rest }
function stackRule(sel) {
  const hit = TOP_RULES.filter((r) => selList(r.sel).includes(sel));
  assert.equal(hit.length, 1, `顶层要刚好一条 ${sel}（现在 ${hit.length} 条）`);
  assert.deepEqual(selList(hit[0].sel), [sel], `${sel} 自己一条（不跟别的选择器合写）`);
  const d = decls(hit[0].body);
  assert.deepEqual(Object.keys(d), ['animation'], `${sel} 只写 animation`);
  const t = tokens(d.animation);
  assert.equal(t.length, 5, `${sel} animation 五段：名字 时长 曲线 延迟 fill（现在 ${d.animation}）`);
  return { at: hit[0].at, name: t[0], dur: t[1], ease: t[2], delay: t[3], fill: t[4], raw: d.animation };
}

// ---------------- CSS ----------------
test('CSS：后叠两张滑上来——青 ::before 420ms 延迟 260ms、米 ::after 420ms 延迟 330ms、cubic-bezier(.2, .8, .2, 1)，都等于手机样品 go(p1／p2, \'up\', …)；顶层、fill 是 backwards（不是 both／forwards）', () => {
  for (const p of SAMPLE.peeks) {
    const r = stackRule(p.sel);
    assert.equal(r.name, 'stack-in', p.sel);
    assert.equal(r.dur, `${p.dur}ms`, `${p.sel} 时长＝样品 ${p.cls}（sample :326）`);
    assert.equal(r.delay, `${p.delay}ms`, `${p.sel} 延迟＝样品 ${p.cls}（sample :326）`);
    assert.equal(noSpace(r.ease), SAMPLE.ease, `${p.sel} 曲线＝样品 go 的 ${SAMPLE.ease}（sample :325）`);
    assert.equal(r.ease, 'cubic-bezier(.2, .8, .2, 1)', `${p.sel} 曲线写法`);
    assert.equal(r.fill, 'backwards', `${p.sel}：fill 用 backwards（播完不留填充，按压下沉的 transform 照常有效）`);
    assert.doesNotMatch(r.raw, /\b(both|forwards|infinite|alternate|reverse)\b/, p.sel);
  }
  // 数值本身（样品改了也要回来对）：420／260、420／330
  assert.deepEqual([stackRule(BEFORE).dur, stackRule(BEFORE).delay, stackRule(AFTER).dur, stackRule(AFTER).delay], ['420ms', '260ms', '420ms', '330ms']);
  // 样品 p1 是青（--aqua）、p2 是米（--peek2）（sample :52）；App 的 ::before 是青、::after 是米
  assert.deepEqual(SAMPLE.peeks.map((p) => [p.sel, p.cls, p.color]), [[BEFORE, 'p1', '--aqua'], [AFTER, 'p2', '--peek2']], '青对 ::before、米对 ::after');
  assert.match(decls(TOP_RULES.find((r) => r.sel === '.home-card-wrap::before').body).background, /^var\(--aqua\)$/);
  assert.match(decls(TOP_RULES.find((r) => r.sel === '.home-card-wrap::after').body).background, /^var\(--peek-2\)$/);
});

test('CSS：@keyframes stack-in 只有一份、只写 from（opacity 0、translateY(26px)＝样品 @keyframes up 的 from），只动 opacity／transform；结束回到基础样式（基础规则不设 opacity／transform＝样品 to 的 1／none）', () => {
  const blocks = TOPS.filter((b) => b.prelude === '@keyframes stack-in');
  assert.equal(blocks.length, 1, '@keyframes stack-in 刚好一份');
  assert.equal(TOPS.filter((b) => /^@keyframes\s+stack-in\b/.test(b.prelude)).length, 1);
  const frames = rulesIn(blocks[0].body);
  assert.deepEqual(frames.map((f) => f.sel), ['from'], '只写 from');
  const from = decls(frames[0].body);
  assert.deepEqual(from, { opacity: '0', transform: 'translateY(26px)' });
  assert.deepEqual(from, { ...SAMPLE.from }, '＝样品 @keyframes up 的 from（sample :165）');
  // 样品 to 是 opacity 1／transform none（SAMPLE.to）：App 不写 to，靠基础规则不设 opacity／transform（＝1／none）
  for (const sel of ['.home-card-wrap::before', '.home-card-wrap::after']) {
    for (const r of TOP_RULES.filter((x) => selList(x.sel).includes(sel))) {
      const d = decls(r.body);
      assert.equal(d.opacity, undefined, `${r.sel} 基础规则不设 opacity（样品 to ${SAMPLE.to.opacity}）`);
      assert.equal(d.transform, undefined, `${r.sel} 基础规则不设 transform（样品 to ${SAMPLE.to.transform}）`);
    }
  }
});

test('CSS：整份只有这两条＋减少动态那条提到 is-stack-in，都不含 .cards-hero-wrap（卡包大卡不播）；后叠两张的 animation 只在这三条', () => {
  const hits = ALL_RULES.filter((r) => /is-stack-in/.test(r.sel));
  assert.equal(hits.length, 3, `现在 ${hits.length} 条：${hits.map((r) => r.sel).join(' | ')}`);
  for (const r of hits) assert.doesNotMatch(r.sel, /cards-hero/, r.sel);
  assert.equal(css.split('is-stack-in').length - 1, 4, '选择器里共 4 次（两条各 1、减少动态那条 2）');
  const anim = ALL_RULES.filter((r) => /home-card-wrap/.test(r.sel) && /(?:^|;)\s*animation(?:-[\w-]+)?\s*:/.test(r.body));
  assert.deepEqual(anim.map((r) => r.sel).sort(), [AFTER, BEFORE, `${BEFORE}, ${AFTER}`].sort());
});

test('减少动态：写在现有那块（有 .home-card-wrap.is-pressed::before 的那块）里，同一条把两张的 animation 关掉（none），写在两条基础规则之后；@media 里提到 is-stack-in 的只有这一条', () => {
  const rmBlocks = TOPS.filter((b) => b.prelude === RM);
  assert.ok(rmBlocks.length > 0, '找不到减少动态区块');
  const home = rmBlocks.filter((b) => b.body.includes('.home-card-wrap.is-pressed::before'));
  assert.equal(home.length, 1, '有 .home-card-wrap.is-pressed::before 的减少动态区块刚好一块');
  const rules = rulesIn(home[0].body, home[0].at + 1).filter((r) => selList(r.sel).some((s) => /is-stack-in/.test(s)));
  assert.equal(rules.length, 1, '那块里刚好一条');
  assert.deepEqual(selList(rules[0].sel), [BEFORE, AFTER], '两张一起（同一条）');
  assert.deepEqual(decls(rules[0].body), { animation: 'none' });
  assert.ok(rules[0].at > stackRule(BEFORE).at && rules[0].at > stackRule(AFTER).at, '写在两条基础规则之后（同优先度靠顺序才盖得过）');
  const inMedia = ALL_RULES.filter((r) => r.media && /is-stack-in/.test(r.sel));
  assert.equal(inMedia.length, 1, '@media 里只有这一条');
  assert.equal(inMedia[0].media, RM);
});

// ---------------- playStackIn（js/ui/home.js） ----------------
function fakeWrap() {
  const ls = {};
  const classes = new Set();
  const el = {
    classes,
    classList: { add: (c) => { classes.add(c); }, remove: (c) => { classes.delete(c); }, contains: (c) => classes.has(c) },
    addEventListener(type, fn) { (ls[type] ||= []).push(fn); },
    removeEventListener(type, fn) { ls[type] = (ls[type] || []).filter((f) => f !== fn); },
    fire(type, o = {}) { for (const fn of [...(ls[type] || [])]) fn({ type, target: el, ...o }); },
    count: (type) => (ls[type] || []).length,
  };
  return el;
}
function fakeTimers() {
  const timers = new Map();
  let id = 0;
  return {
    timers,
    setTimer: (fn, ms) => { id += 1; timers.set(id, { fn, ms }); return id; },
    clearTimer: (i) => { timers.delete(i); },
    fireAll() { for (const [i, t] of [...timers]) { timers.delete(i); t.fn(); } },
  };
}
const END = { pseudoElement: '::after', animationName: 'stack-in' };

// 保险计时（裁定 12d-3）：1500ms＝米色那张 750ms 播完＋真机（iPhone 的 View Transition 里）动画晚开始的余裕；
// Chrome 量到加 class 到米色播完约 784ms，1000ms 只剩约 216ms，太短会让米色那张中途跳回原位
test('playStackIn：加 is-stack-in、挂 animationend／animationcancel、排一个保险计时＝1500ms（米色那张 330＋420＝750ms 播完＋真机晚开始的余裕）', () => {
  const w = fakeWrap();
  const t = fakeTimers();
  playStackIn(w, { setTimer: t.setTimer, clearTimer: t.clearTimer });
  assert.ok(w.classes.has('is-stack-in'));
  assert.equal(w.count('animationend'), 1);
  assert.equal(w.count('animationcancel'), 1);
  assert.equal(t.timers.size, 1, '一个保险计时');
  const ms = [...t.timers.values()][0].ms;
  const a = stackRule(AFTER);
  const end = parseFloat(a.delay) + parseFloat(a.dur);
  assert.equal(end, 750);
  assert.equal(ms, 1500, `保险 ${ms}ms 要＝1500（裁定 12d-3）`);
  assert.ok(ms - end >= 700, `保险比米色播完（${end}ms）至少多 700ms 余裕（现在 ${ms - end}）`);
});

test('playStackIn：米色那张（::after）的 stack-in 播完 → 拿掉 class、两个监听、保险计时都清掉；青色那张、别的动画名、子孙冒泡上来的都不算', () => {
  const w = fakeWrap();
  const t = fakeTimers();
  playStackIn(w, { setTimer: t.setTimer, clearTimer: t.clearTimer });
  const child = {};
  for (const [name, ev] of [
    ['青色那张（::before）播完', { pseudoElement: '::before', animationName: 'stack-in' }],
    ['别的动画名', { pseudoElement: '::after', animationName: 'ring-spin' }],
    ['卡片本身（没有 pseudoElement）', { pseudoElement: '', animationName: 'stack-in' }],
    ['子孙的 ::after 冒泡上来', { ...END, target: child }],
  ]) {
    w.fire('animationend', ev);
    w.fire('animationcancel', ev);
    assert.ok(w.classes.has('is-stack-in'), `${name}：还在`);
    assert.equal(t.timers.size, 1, `${name}：保险计时还在`);
  }
  w.fire('animationend', END);
  assert.equal(w.classes.has('is-stack-in'), false, '拿掉 class');
  assert.equal(w.count('animationend'), 0, '拿掉 animationend 监听');
  assert.equal(w.count('animationcancel'), 0, '拿掉 animationcancel 监听');
  assert.equal(t.timers.size, 0, '清掉保险计时');
});

test('playStackIn：米色那张被取消（animationcancel，例如首页藏起来）→ 一样拿掉、清干净；保险计时先到 → 拿掉 class、两个监听也拿掉', () => {
  const a = fakeWrap();
  const ta = fakeTimers();
  playStackIn(a, { setTimer: ta.setTimer, clearTimer: ta.clearTimer });
  a.fire('animationcancel', END);
  assert.equal(a.classes.has('is-stack-in'), false);
  assert.equal(a.count('animationend') + a.count('animationcancel'), 0);
  assert.equal(ta.timers.size, 0);

  const b = fakeWrap();
  const tb = fakeTimers();
  playStackIn(b, { setTimer: tb.setTimer, clearTimer: tb.clearTimer });
  tb.fireAll();
  assert.equal(b.classes.has('is-stack-in'), false, '保险计时到：拿掉 class');
  assert.equal(b.count('animationend') + b.count('animationcancel'), 0, '保险计时到：监听也拿掉');
  b.fire('animationend', END); // 之后才来的事件：什么都不做、不丢错
  assert.equal(b.classes.has('is-stack-in'), false);
});

test('playStackIn：没有元素（null／undefined）不丢错；class 已经在（还在播）再叫一次 → 不重复挂监听、不多排计时', () => {
  assert.doesNotThrow(() => playStackIn(null));
  assert.doesNotThrow(() => playStackIn(undefined));
  const w = fakeWrap();
  const t = fakeTimers();
  playStackIn(w, { setTimer: t.setTimer, clearTimer: t.clearTimer });
  playStackIn(w, { setTimer: t.setTimer, clearTimer: t.clearTimer });
  assert.equal(w.count('animationend'), 1);
  assert.equal(w.count('animationcancel'), 1);
  assert.equal(t.timers.size, 1);
});

test('playStackIn：不给计时函数时用全域的 setTimeout／clearTimeout（播完就清掉，不留计时）', () => {
  const w = fakeWrap();
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const made = [];
  const cleared = [];
  globalThis.setTimeout = (fn, ms) => { const h = realSet(fn, ms); made.push([h, ms]); return h; };
  globalThis.clearTimeout = (h) => { cleared.push(h); realClear(h); };
  try {
    playStackIn(w);
    w.fire('animationend', END);
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  }
  assert.equal(made.length, 1, '排了一个');
  assert.deepEqual(cleared, [made[0][0]], '播完清掉同一个');
  assert.equal(w.classes.has('is-stack-in'), false);
});

// ---------------- app.js（读原文） ----------------
const app = stripComments(read('js/app.js'));
function between(src, a, b) {
  const i = src.indexOf(a);
  assert.ok(i >= 0, `找不到 ${a}`);
  const j = src.indexOf(b, i + a.length);
  assert.ok(j > i, `找不到 ${a} 之后的 ${JSON.stringify(b)}`);
  return src.slice(i, j);
}
const CALL = "if (exit.morph) playStackIn(root.querySelector('#screen-home .home-card-wrap'));";
const HERO = "if (morph) { const card = root.querySelector('.home-card'); if (card) card.style.viewTransitionName = 'hero'; }";

test('app.js：playStackIn 从 ./ui/home.js 引入；整份只呼叫两次（enterApp、boot 各一次）；app.js 自己不写 is-stack-in', () => {
  assert.match(app, /^import \{ mountHome, playStackIn \} from '\.\/ui\/home\.js';$/m);
  assert.equal(app.split('playStackIn(').length - 1, 2);
  assert.doesNotMatch(app, /is-stack-in/);
});

test('app.js：两处 splashExitHome 的 update 收 (exit = {})；只有 exit.morph（真的缩卡）才 playStackIn 首页那个 .home-card-wrap（#screen-home 里，卡包大卡不算），在 mountShell 与 hero 名之后；不自己判断减少动态、VT；finally 不拿掉', () => {
  const fns = [['enterApp', between(app, 'function enterApp(', '\n}\n')], ['boot', between(app, 'async function boot() {', '\n}\n')]];
  for (const [name, fn] of fns) {
    const m = fn.match(/splashExitHome\(\(exit = \{\}\) => \{([\s\S]*?)\n\s*\}, \{[\s\S]*?\}\)\.finally\(\(\) => \{([^}]*)\}\);/);
    assert.ok(m, `${name}：找不到 splashExitHome((exit = {}) => { … }, { … }).finally(() => { … });`);
    const [, update, after] = m;
    assert.equal(update.split(CALL).length - 1, 1, `${name}：update 里刚好一句 ${CALL}`);
    const at = update.indexOf(CALL);
    assert.ok(at > update.indexOf('mountShell('), `${name}：在 mountShell 之后（卡片那时才在）`);
    assert.ok(update.indexOf(HERO) >= 0 && at > update.indexOf(HERO), `${name}：在 hero 名那句之后`);
    assert.doesNotMatch(update, /reducedMotion|vtSupported|startViewTransition|matchMedia/, `${name}：不自己判断减少动态、VT（交给 splashExitHome）`);
    assert.doesNotMatch(after, /playStackIn|is-stack-in|classList/, `${name}：finally 不拿掉（缩卡 0.5 秒就结束，米色那张要 750ms）`);
  }
});

test('js/：is-stack-in 只出现在 js/ui/home.js；playStackIn( 只在 home.js（定义）与 app.js（两处）', () => {
  const files = [];
  const walk = (dir) => {
    for (const f of readdirSync(new URL(dir, root))) {
      const p = `${dir}${f}`;
      if (statSync(new URL(p, root)).isDirectory()) walk(`${p}/`);
      else if (p.endsWith('.js')) files.push(p);
    }
  };
  walk('js/');
  assert.ok(files.includes('js/ui/cards-page.js') && files.includes('js/ui/home.js'), '有扫到 js/ui/');
  const cls = files.filter((p) => stripComments(read(p)).includes('is-stack-in'));
  assert.deepEqual(cls, ['js/ui/home.js']);
  const calls = files.filter((p) => stripComments(read(p)).includes('playStackIn(')).sort();
  assert.deepEqual(calls, ['js/app.js', 'js/ui/home.js']);
});
