// 改版 C Task 10：账单卡按下反馈（设计 §5.3、§6.1、§6 通则；样品 v3 CSS 第 183–188、346 行，JS 第 789–830 行）。
// 按下 90ms 后 li 缩 0.98（单独的 scale 属性，不碰 FLIP／滑出／stagger 用的 transform）＋一层淡墨色遮罩；
// 移动超过 8px、进入左滑、pointercancel（直向捲动）、捲动都收起；快点时闪一下 120ms；离最后一次捲动不到 150ms 的按下不启动。
// 减少动态效果：不缩放，只有遮罩淡入淡出。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as home from '../js/ui/home.js';
import { css, blockAfter } from './helpers/css-tokens.js';

const { pressAllowed } = home;
const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');

// 从 marker 取配对大括号的内容；marker 要刚好出现一次（写完整、含括号）
function bodyOf(src, marker) {
  const i = src.indexOf(marker);
  assert.ok(i >= 0, `找不到 ${marker}`);
  assert.equal(src.indexOf(marker, i + 1), -1, `${marker} 不只一处`);
  const b = blockAfter(src, marker, i);
  assert.ok(b.length > 0, `${marker} 的内容是空的`);
  return b;
}
// 比语句时先拿掉行尾 // 注释（home.js 的引号字串里没有 //：tests/home-ring.test.js 的守卫锁着）
const noComments = (s) => s.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
// CSS：选择器单独一条、写在行首，而且只有一条
function rule(sel) {
  const marker = `\n${sel} {`;
  assert.equal(css.split(marker).length - 1, 1, `${sel} 应该刚好有一条规则`);
  return blockAfter(css, marker);
}
// 所有最内层规则（含 @media 里的）
const allRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2], at: m.index }));
const parts = (sel) => sel.split(',').map((s) => s.trim());
// 选择器最后一段是账单卡本身（li.home-row，可带 class／::after），不是里面的 .home-row-xxx
const ON_CARD = /(^|\s)\.home-row(\.[\w-]+)*(::?[\w-]+)?$/;
// 「减少动态效果」区块里的最内层规则
function reducedMotionRules() {
  const marker = '@media (prefers-reduced-motion: reduce) {';
  const out = [];
  for (let i = css.indexOf(marker); i >= 0; i = css.indexOf(marker, i + 1)) {
    for (const m of blockAfter(css, marker, i).matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push({ sel: m[1].trim(), body: m[2], at: i });
  }
  assert.ok(out.length > 0, '找不到减少动态效果区块');
  return out;
}

// ---------- pressAllowed（纯函数） ----------
test('pressAllowed：这一下是为了关别列、这列删除中、这列自己滑开着 → 不缩；三个都不是才缩', () => {
  assert.equal(pressAllowed({ closingGesture: false, deleting: false, selfOpen: false }), true);
  assert.equal(pressAllowed({ closingGesture: true, deleting: false, selfOpen: false }), false);
  assert.equal(pressAllowed({ closingGesture: false, deleting: true, selfOpen: false }), false);
  assert.equal(pressAllowed({ closingGesture: false, deleting: false, selfOpen: true }), false);
  // 8 种组合：只有三个都 false 才是 true
  for (const closingGesture of [false, true]) {
    for (const deleting of [false, true]) {
      for (const selfOpen of [false, true]) {
        assert.equal(pressAllowed({ closingGesture, deleting, selfOpen }), !closingGesture && !deleting && !selfOpen,
          JSON.stringify({ closingGesture, deleting, selfOpen }));
      }
    }
  }
});

// ---------- 时机（读原始码） ----------
test('数值照用户真机定的：按下 90ms 才显示、快点闪 120ms、离捲动 150ms 内不按、移动超过 8px 收起', () => {
  assert.match(js, /\nconst PRESS_DELAY = 90;/);
  assert.match(js, /\nconst PRESS_FLASH = 120;/);
  assert.match(js, /\nconst SCROLL_QUIET = 150;/);
  assert.match(js, /\nconst PRESS_SLOP = 8;/);
});

test('按下：先收掉上一个按压与闪光；不允许（pressAllowed）或刚捲动过就不启动；否则 PRESS_DELAY 后才加 is-pressed', () => {
  const b = bodyOf(js, 'function startPress(rec, e) {');
  const iCancel = b.indexOf('cancelPress();');
  const iClear = b.indexOf('clearFlash();');
  const iAllow = b.indexOf('if (!pressAllowed({ closingGesture, deleting: rec.deleting, selfOpen: openRow === rec })) return;');
  const iQuiet = b.indexOf('if (performance.now() - lastScrollAt < SCROLL_QUIET) return;');
  const iTimer = b.search(/setTimeout\(\(\) => \{[^}]*classList\.add\('is-pressed'\);[^}]*\}, PRESS_DELAY\)/);
  for (const [name, i] of Object.entries({ iCancel, iClear, iAllow, iQuiet, iTimer })) assert.ok(i >= 0, `少了 ${name}`);
  assert.ok(iCancel < iAllow && iClear < iAllow, '先收掉上一个，再判断这一下');
  assert.ok(iAllow < iTimer && iQuiet < iTimer, '不允许、刚捲动过：不计时（也就不会闪）');
  assert.equal((b.match(/classList\.add\('is-pressed'\)/g) || []).length, 1, '按下当下不加，只在计时器里加');
  assert.match(b, /press = p;/, '记下这一下（放开、移动、取消才找得到）');
});

test('放开：计时器还没到（手指也没移动）→ 立刻加 is-pressed、PRESS_FLASH 后拿掉；计时器已到 → 直接拿掉（CSS 回弹）', () => {
  const b = bodyOf(js, 'function releasePress(e) {');
  assert.match(b, /^\s*if \(!press \|\| e\.pointerId !== press\.pid\) return;/, '只认这一下的指标');
  const branch = bodyOf(b, 'if (p.timer) {');
  assert.match(branch, /clearTimeout\(p\.timer\);/);
  assert.match(branch, /p\.rec\.el\.classList\.add\('is-pressed'\);/);
  assert.match(branch, /flash = \{ rec: p\.rec, timer: setTimeout\(clearFlash, PRESS_FLASH\) \};/);
  assert.match(branch, /return;/);
  const after = b.slice(b.indexOf('if (p.timer) {') + branch.length);
  assert.match(after, /p\.rec\.el\.classList\.remove\('is-pressed'\);/, '计时器已到：直接拿掉');
  assert.ok(b.indexOf('press = null;') >= 0 && b.indexOf('press = null;') < b.indexOf('if (p.timer) {'), '放开就结束这一下');
});

test('收起：cancelPress 清计时器、拿掉 is-pressed；clearFlash 清闪光计时器、拿掉 is-pressed', () => {
  const c = bodyOf(js, 'function cancelPress() {');
  assert.match(c, /clearTimeout\(press\.timer\);/);
  assert.match(c, /press\.rec\.el\.classList\.remove\('is-pressed'\);/);
  assert.match(c, /press = null;/);
  const f = bodyOf(js, 'function clearFlash() {');
  assert.match(f, /clearTimeout\(flash\.timer\);/);
  assert.match(f, /flash\.rec\.el\.classList\.remove\('is-pressed'\);/);
  assert.match(f, /flash = null;/);
});

test('按住时手指移动超过 PRESS_SLOP（8px）→ 收起（只看这一下的指标）', () => {
  const b = bodyOf(js, 'function movePress(e) {');
  assert.match(b, /press && e\.pointerId === press\.pid/);
  assert.match(b, /Math\.hypot\(e\.clientX - press\.x0, e\.clientY - press\.y0\) > PRESS_SLOP\) cancelPress\(\);/);
});

test('接线：列按下就启动；锁定水平方向（进入左滑）那一刻收起；移动、放开、取消、别的手指、捲动都接上', () => {
  const swipe = bodyOf(js, 'function attachSwipe(rec) {');
  const down = bodyOf(swipe, "c.addEventListener('pointerdown', (e) => {");
  const iReturn = down.indexOf('rec.deleting) return;');
  const iStart = down.indexOf('startPress(rec, e);');
  assert.ok(iReturn >= 0 && iStart > iReturn, '非主要指标、滑鼠非左键、删除中先早退，之后才启动按压');
  const move = bodyOf(swipe, "c.addEventListener('pointermove', (e) => {");
  const lock = bodyOf(move, "if (g.state === 'pending') {");
  const iDrag = lock.indexOf("g.state = 'drag';");
  assert.ok(iDrag >= 0 && lock.indexOf('cancelPress();') > iDrag, '锁定水平方向那一刻收起按压');
  // 文件层 capture：手指离开列（滑鼠）也收得到
  assert.match(js, /\n {2}document\.addEventListener\('pointermove', movePress, true\);/);
  assert.match(js, /\n {2}document\.addEventListener\('pointerup', releasePress, true\);/);
  assert.match(js, /\n {2}document\.addEventListener\('pointercancel', cancelPress, true\);/);
  assert.match(js, /\n {2}document\.addEventListener\('pointerdown', \(e\) => \{ if \(press && e\.pointerId !== press\.pid\) cancelPress\(\); \}, true\);/,
    '第二根手指按下 → 收起');
  // Task 18 C5（裁定 21）改：捲动监听改成具名的 noteScroll（另一个 scroll 监听是关滑开的列，开头字一样，没法唯一定位）。
  // 照旧 passive、照旧每次都收起按压；真的捲动才更新 lastScrollAt（首页重画自己还原捲动位置那次不算，见 isOwnScroll）
  assert.match(js, /\n {2}window\.addEventListener\('scroll', noteScroll, \{ passive: true \}\);/);
  assert.match(noComments(bodyOf(js, 'function noteScroll() {')),
    /^\s*const own = isOwnScroll\(scrollMark, window\.scrollY, performance\.now\(\)\);\s*scrollMark = null;\s*if \(!own\) lastScrollAt = performance\.now\(\);\s*cancelPress\(\);\s*$/,
    '先判断是不是自己捲的 → 记号只给这一个事件用 → 不是自己捲的才算刚捲动过 → 一律收起按压');
});

// ---------- Task 18 C5（裁定 21）：首页重画自己还原捲动位置（render 的 window.scrollTo）不算「刚捲动过」 ----------
// 做法是「预期位置」：scrollTo 前记下目标 y 与时间；scroll 事件当下 scrollY 刚好等于它（约 100ms 内）就只清掉记号。
// 不用「下一个 scroll 事件一律略过」的旗标：位置没变时不会有事件，旗标会留着吃掉下一次真的捲动。
test('isOwnScroll（纯函数）：有记号、scrollY 刚好等于目标、离记下不超过 SCROLL_MARK_TTL（100ms）才算首页自己捲的', () => {
  const { isOwnScroll } = home;
  assert.equal(typeof isOwnScroll, 'function');
  assert.match(js, /\nconst SCROLL_MARK_TTL = 100;/);
  const m = { y: 500, at: 1000 };
  assert.equal(isOwnScroll(m, 500, 1000), true, '同一刻');
  assert.equal(isOwnScroll(m, 500, 1016), true, '下一帧');
  assert.equal(isOwnScroll(m, 500, 1100), true, '刚好 100ms 还算');
  assert.equal(isOwnScroll(m, 500, 1101), false, '超过 100ms 作废（事件没来时，记号不会吃掉之后真的捲动）');
  assert.equal(isOwnScroll(m, 499, 1016), false, '位置对不上（使用者同一帧也在捲、或目标超出可捲范围被夹住）→ 当成真的捲动');
  assert.equal(isOwnScroll(m, 501, 1016), false);
  assert.equal(isOwnScroll({ y: 0, at: 1000 }, 0, 1016), true, '换月份回顶端');
  assert.equal(isOwnScroll(null, 500, 1016), false, '没有记号');
});

test('markScroll：只在位置真的会变时记（不变就不会有 scroll 事件）；记号跟 lastScrollAt 放一起', () => {
  assert.match(js, /\n {2}let lastScrollAt = -Infinity;\n(?: {2}\/\/[^\n]*\n)* {2}let scrollMark = null;/);
  assert.match(noComments(bodyOf(js, 'function markScroll(y) {')),
    /^\s*if \(window\.scrollY !== y\) scrollMark = \{ y, at: performance\.now\(\) \};\s*$/);
});

test('render：每个 window.scrollTo 的上一行先记号（同样的条件、同样的目标）；scrollTo 那几行逐字照旧', () => {
  const code = noComments(js);
  const a = code.indexOf("function render(reason = 'data') {");
  const b = code.indexOf('function setOffset(', a);
  assert.ok(a >= 0 && b > a, 'render 的范围');
  const r = code.slice(a, b);
  // 空月份：回顶端那行之前
  assert.match(r, /\n {6}if \(monthChanged && !list\.closest\('\[hidden\]'\)\) markScroll\(0\);\s*\n {6}if \(monthChanged && !list\.closest\('\[hidden\]'\)\) window\.scrollTo\(0, 0\);/);
  // 一般：回顶端或还原原本位置，目标跟下面两行一样
  assert.match(r, /\n {4}markScroll\(monthChanged && !list\.closest\('\[hidden\]'\) \? 0 : scrollY\);\s*\n {4}if \(monthChanged && !list\.closest\('\[hidden\]'\)\) window\.scrollTo\(0, 0\);\s*\n {4}else if \(window\.scrollY !== scrollY\) window\.scrollTo\(0, scrollY\);/);
  assert.equal((code.match(/window\.scrollTo\(/g) || []).length, 3, 'home.js 只有这三处 scrollTo（都在 render）');
  assert.equal((r.match(/markScroll\(/g) || []).length, 2, '两处记号');
});

// ---------- CSS ----------
test('.home-row：放开用 --spring 回弹（单独的 scale 属性、420ms）', () => {
  assert.match(rule('.home-row'), /transition:\s*scale 420ms var\(--spring\);/);
});

test('.home-row.is-pressed：scale 0.98、140ms ease-out；只用 scale，不出现 transform', () => {
  const b = rule('.home-row.is-pressed');
  assert.match(b, /(^|[^-\w])scale:\s*0\.98;/);
  assert.match(b, /transition:\s*scale 140ms ease-out;/);
  assert.doesNotMatch(b, /transform/);
});

test('墨色遮罩：::after 盖满卡片、同圆角、盖在列内容上、不挡点按，平常透明；按下 opacity .05（100ms）', () => {
  const a = rule('.home-row::after');
  for (const re of [/content:\s*"";/, /position:\s*absolute;/, /inset:\s*0;/, /border-radius:\s*inherit;/,
    /background:\s*var\(--ink\);/, /(^|[^-\w])opacity:\s*0;/, /pointer-events:\s*none;/, /transition:\s*opacity 240ms ease;/]) {
    assert.match(a, re);
  }
  const z = Number((a.match(/z-index:\s*(\d+);/) || [])[1]);
  const zc = Number((rule('.home-row-content').match(/z-index:\s*(\d+);/) || [])[1]);
  assert.ok(z > zc, `遮罩 z-index（${z}）要高过列内容（${zc}）`);
  const p = rule('.home-row.is-pressed::after');
  assert.match(p, /(^|[^-\w])opacity:\s*0\.05;/);
  assert.match(p, /transition-duration:\s*100ms;/);
});

test('账单卡本身的规则：transition 只动 scale／opacity；也不对 li 用 transform（FLIP／滑出／stagger 由 JS 动 transform）', () => {
  let seen = 0;
  for (const r of allRules) {
    if (!parts(r.sel).some((p) => ON_CARD.test(p))) continue;
    seen += 1;
    assert.doesNotMatch(r.body, /(^|[^-\w])transform\s*:/, r.sel);
    for (const m of r.body.matchAll(/transition(-property)?\s*:\s*([^;]+);/g)) {
      for (const item of m[2].split(',')) {
        const prop = item.trim().split(/\s+/)[0];
        assert.ok(['scale', 'opacity', 'none'].includes(prop), `${r.sel}：transition 动了 ${prop}`);
      }
    }
  }
  assert.ok(seen >= 4, `账单卡规则太少（${seen}），选择器可能没抓到`);
});

test('减少动态效果：按下不缩放（scale: none，写在基础规则之后才盖得过），遮罩照旧淡入淡出', () => {
  const rm = reducedMotionRules();
  const hit = rm.filter((r) => parts(r.sel).includes('.home-row.is-pressed') && /(^|[^-\w])scale:\s*none;/.test(r.body));
  assert.equal(hit.length, 1, '减少动态效果要有一条 .home-row.is-pressed { scale: none }');
  assert.ok(hit[0].at > css.indexOf('\n.home-row.is-pressed {'), '同优先度：要写在基础规则之后');
  for (const r of rm) {
    if (!parts(r.sel).some((p) => ON_CARD.test(p))) continue;
    const s = r.body.match(/(^|[^-\w])scale:\s*([^;]+);/);
    assert.ok(!s || s[2].trim() === 'none', `${r.sel}：减少动态效果不能缩放`);
    assert.doesNotMatch(r.body, /opacity:\s*0\s*!important|display:\s*none/, `${r.sel}：遮罩要留着`);
  }
});

test('旧的灰底方块拿掉了：列内容没有 :active 规则，账单列规则不用 --press-bg', () => {
  for (const r of allRules) {
    for (const p of parts(r.sel)) {
      if (!/\.home-row/.test(p)) continue;
      assert.ok(!/:active/.test(p), `还有 ${p}`);
      assert.doesNotMatch(r.body, /--press-bg/, p);
    }
  }
});
