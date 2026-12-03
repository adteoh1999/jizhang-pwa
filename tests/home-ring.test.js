// 改版 C Task 8：首页结余卡圆环的动画时机接线（设计 §6.3、§5.4）。照首页测试惯例：源码检查＋纯函数。
// 圆环怎么动的规则本身在 tests/ring.test.js（ringAnimMode）；这里锁 home.js 把对的时机、对的 prev／next 交给它。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardView, listAnim } from '../js/ui/home.js';
import { ringAnimMode } from '../js/ui/ring.js';
import { shouldAnimateCard } from '../js/ui/motion.js';

// 拿掉 // 注释（home.js 的字串里没有 //）：只在注释里提到不能过
const js = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8')
  .split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, `找不到 ${to}`);
  return s.slice(a, b);
};
const updateCardSrc = () => slice(js, 'function updateCard(reason) {', 'function paintCard(anim = false) {');
const paintCardSrc = () => slice(js, 'function paintCard(anim = false) {', 'function setHidden(next) {');
const setHiddenSrc = () => slice(js, 'function setHidden(next) {', 'function floatUp(tx) {');
const enterSrc = () => slice(js, 'function enter() {', '\n  }\n');

// paintCard 画圆环时的决定（跟 home.js 那一行同一个式子；下面的源码检查逐字锁住那一行）：
// 有时机 → ringAnimMode（hidden 与 next 都取自同一个 cardView 的 ring）；没有时机（眼睛切换）→ 直接 none
const decide = (timing, prev, v) => (timing ? ringAnimMode({ ...timing, hidden: v.ring.mode === 'hidden', prev, next: v.ring }) : 'none');

const S = {
  ratio: { balance: 360000, income: 545000, expense: 185000 },   // 约 34%
  ratio2: { balance: 350000, income: 545000, expense: 195000 },  // 记了一笔支出
  over: { balance: -50000, income: 10000, expense: 60000 },
  zero: { balance: -50000, income: 0, expense: 50000 },
};

test('paintCard 用 ringAnimMode 决定圆环怎么动，不用 shouldAnimateCard', () => {
  assert.match(js, /import \{ ringView, mountRing, ringAnimMode \} from '\.\/ring\.js';/);
  // updateCard：数字滚轮照旧（shouldAnimateCard、月份变了不滚）；圆环的时机交给 paintCard，moved 传 cardMoved
  const uc = updateCardSrc();
  assert.match(uc, /ringTiming = \{ first, reason, moved: cardMoved \};\s*paintCard\(anim && !cardMoved\);/);
  // paintCard：一进来就取走时机（提前 return 也不会留给下一次）
  const pc = paintCardSrc();
  const iTake = pc.search(/const timing = ringTiming;\s*\n\s*ringTiming = null;/);   // 行尾注释拿掉后会留空格
  const iRet = pc.indexOf('if (!lastSummary) return;');
  assert.ok(iTake >= 0 && iRet > iTake, '先取走时机，才可能提前 return');
  // 圆环用 ringAnimMode；hidden 与 next 都取自同一个 v（cardView），prev 是上一次画给圆环的 view
  assert.match(pc, /if \(timing\) ring\.set\(v\.ring, \{ anim: ringAnimMode\(\{ \.\.\.timing, hidden: v\.ring\.mode === 'hidden', prev: ringShown, next: v\.ring \}\) \}\);/);
  assert.ok(!/shouldAnimateCard/.test(pc), 'paintCard 不看 shouldAnimateCard');
  const ringLines = pc.split('\n').filter((l) => l.includes('ring.set('));
  assert.equal(ringLines.length, 2, '有时机一行、眼睛切换一行');
  for (const l of ringLines) assert.ok(!/\banim\b(?!:)/.test(l), `圆环不能用数字滚轮的 anim：${l.trim()}`);
  // 时机只有 updateCard 交、paintCard 取走（宣告一次）
  assert.equal((js.match(/\bringTiming = /g) || []).length, 3, '宣告、updateCard 交、paintCard 取走');
  assert.match(js, /let ringTiming = null;/);
  assert.match(js, /let ringShown = null;/);

  // hidden 与 next 来自同一个 cardView：ring.mode 是 hidden ⇔ 隐藏金额（不会一边隐藏、一边不是）
  for (const s of Object.values(S)) for (const h of [false, true]) assert.equal(cardView(s, h).ring.mode === 'hidden', h);
  // 跟数字滚轮分开的几种情况（数字看 shouldAnimateCard，圆环看 ringAnimMode）
  const t = (o) => ({ first: false, moved: false, reason: 'data', ...o });
  const v = cardView(S.ratio, false);
  assert.equal(decide(t({ first: true }), null, v), 'from0', '打开 App 第一次画：圆环从 0 转');
  assert.equal(shouldAnimateCard({ first: true, hidden: false, reason: 'data' }), false, '……数字照旧不滚');
  assert.equal(decide(t({ first: true }), null, cardView(S.ratio, true)), 'none', '隐藏时第一次画也不动');
  assert.equal(decide(t({}), v.ring, cardView(S.ratio2, false)), 'fromOld', '记一笔：从旧值转');
  assert.equal(decide(t({ moved: true }), v.ring, cardView(S.ratio2, false)), 'from0', '存好后跳月、被上限拉回（reason data、月份变了）：从 0');
  assert.equal(decide(t({ reason: 'month', moved: true }), v.ring, cardView(S.over, false)), 'from0', '换月份：从 0');
  assert.equal(decide(t({ reason: 'wake' }), v.ring, cardView(S.ratio2, false)), 'none', '背景回来：不动');
  assert.equal(decide(t({ reason: 'more' }), v.ring, v), 'none', '显示更多：不动');
  assert.equal(decide(t({}), v.ring, cardView(S.ratio2, true)), 'none', '隐藏时资料变动：不动');
});

test("enter() 用新的 'enter'；月份过期照旧 requestRender('month')；背景回来照旧 'wake'", () => {
  const en = enterSrc();
  // 月份过期那行照旧（home-month.test.js 连动那条也锁它）；没过期就重画一次，reason 'enter'（圆环从 0 转）
  assert.match(en, /if \(viewMonth\.resolve\(store\.transactions\(\)\)\.month !== lastMonth\) requestRender\('month'\);\s*else if \(isIdle\(\)\) requestRender\('enter'\);/);
  assert.match(js, /document\.addEventListener\('visibilitychange', \(\) => \{\s*if \(document\.visibilityState === 'visible' && todayLocal\(\) !== today\) requestRender\('wake'\);\s*\}\);/);
  // reason 'enter' 一路交到圆环：updateCard 收到的 reason 原样放进时机（上一条锁），render 把自己的 reason 交给 updateCard
  assert.match(slice(js, 'function render(reason = \'data\') {', 'function setOffset('), /const all = updateCard\(reason\);/);
  // 进页面：圆环从 0 转（比例没变也转）；数字不滚；列表不补位、不进场
  const v = cardView(S.ratio, false);
  assert.equal(decide({ first: false, moved: false, reason: 'enter' }, v.ring, v), 'from0');
  assert.equal(decide({ first: false, moved: false, reason: 'enter' }, cardView(S.ratio, true).ring, cardView(S.ratio, true)), 'none', '隐藏时进页面也不动');
  assert.equal(shouldAnimateCard({ first: false, hidden: false, reason: 'enter' }), false);
  assert.equal(listAnim({ reason: 'enter', first: false, localSize: 0, monthChanged: false }), 'none');
});

test("眼睛切换（setHidden）直接 ring.set(view, { anim: 'none' })，不经过 ringAnimMode", () => {
  const sh = setHiddenSrc();
  assert.ok(!/ringTiming|ringAnimMode/.test(sh), '眼睛切换不交时机、不经过 ringAnimMode');
  assert.match(sh, /paintCard\(false\);/);
  // paintCard 没有时机的那一支：直接 none（画面变了 ring.set 会取消动画、直接定格）
  const pc = paintCardSrc();
  assert.match(pc, /\)\s*\}\);\s*else ring\.set\(v\.ring, \{ anim: 'none' \}\);/);
  // 为什么不能经过 ringAnimMode：隐藏 → 显示若当成资料变动，会从旧值转（露出转动）
  const hid = cardView(S.ratio, true), shown = cardView(S.ratio, false);
  assert.equal(ringAnimMode({ first: false, moved: false, reason: 'data', hidden: false, prev: hid.ring, next: shown.ring }), 'fromOld');
  assert.equal(decide(null, hid.ring, shown), 'none');
  assert.equal(decide(null, shown.ring, hid), 'none');
});

test('模式和比例都没变就不重播', () => {
  // 卡片会连画两次（浮层关掉先画卡片、退场完再画列表时又画一次）：第二次的 prev 是第一次画给圆环的 view
  const pc = paintCardSrc();
  const iElse = pc.indexOf("else ring.set(v.ring, { anim: 'none' });");
  const iShown = pc.indexOf('ringShown = v.ring;');
  assert.ok(iElse >= 0 && iShown > iElse, '两种画法之后都记下这次画的 view');
  assert.equal((js.match(/\bringShown = /g) || []).length, 2, '只有宣告与 paintCard 改它');
  // 第二次画月份没变（moved false）：updateCard 先记下卡片月份，才交时机
  const uc = updateCardSrc();
  const iMonth = uc.indexOf('cardMonth = view.month;');
  assert.ok(iMonth >= 0 && uc.indexOf('ringTiming = {') > iMonth);
  // 同样的资料分开算两次（不是同一个物件）→ none；一般／超支／收入 0／隐藏都一样
  for (const s of Object.values(S)) {
    for (const h of [false, true]) {
      const first = cardView(s, h), again = cardView({ ...s }, h);
      assert.notEqual(first.ring, again.ring);
      assert.equal(decide({ first: false, moved: false, reason: 'data' }, first.ring, again), 'none', JSON.stringify([s, h]));
    }
  }
  // 变了才转：比例变了、模式变了（刚好花完 → 超支）
  assert.equal(decide({ first: false, moved: false, reason: 'data' }, cardView(S.ratio, false).ring, cardView(S.ratio2, false)), 'fromOld');
  const full = cardView({ balance: 0, income: 10000, expense: 10000 }, false);
  assert.equal(decide({ first: false, moved: false, reason: 'data' }, full.ring, cardView({ balance: -1, income: 10000, expense: 10001 }, false)), 'fromOld');
});

// Task 18 裁定 17（C1）：这个档（与 tests/home-stagger.test.js）用「每行 // 之后全拿掉」去注释，前提是 home.js 的引号字串里没有 //
// （例如网址）。逐字扫原始档：/* */ 与行尾注释跳过；'…'、"…"、`…` 里出现 // 就算违规；反斜线跳过下一个字。
test('守卫：home.js 的引号字串里没有 //（上面去注释的做法才不会把程式码切掉）', () => {
  const raw = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  const bad = [];
  let q = null;        // 正在哪一种引号里（'、"、`）；null＝不在字串里
  let block = false;   // 在 /* */ 注释里
  raw.split('\n').forEach((line, n) => {
    for (let i = 0; i < line.length; i++) {
      const c = line[i], d = line[i + 1];
      if (block) { if (c === '*' && d === '/') { block = false; i++; } continue; }
      if (q) {
        if (c === '\\') { i++; continue; }
        if (c === q) { q = null; continue; }
        if (c === '/' && d === '/') { bad.push(`${n + 1}: ${line.trim()}`); q = null; break; }
        continue;
      }
      if (c === '/' && d === '/') break;   // 行尾注释：这行后面都不是程式码
      if (c === '/' && d === '*') { block = true; i++; continue; }
      if (c === "'" || c === '"' || c === '`') q = c;
    }
    // ' 与 " 一定在同一行结束；没结束代表扫错了（例如出现正则字面量），宁可红也不要空过
    if (q === "'" || q === '"') { bad.push(`${n + 1}（引号没在这行结束，扫不了）: ${line.trim()}`); q = null; }
  });
  assert.deepEqual(bad, []);
  assert.equal(q, null, '档尾还在字串里');
  assert.equal(block, false, '档尾还在 /* */ 注释里');
});
