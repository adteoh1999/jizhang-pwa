import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  springLinear, SPRING, digitPlan, shouldAnimateCard,
  markSaved, unmarkSaved, takeFloats, takeSavedForList, reducedMotion, DUR, pickEasing, SPRING_FALLBACK, EASE_OUT, rollRuns, animate, flipPlan, playEnter,
} from '../js/ui/motion.js';

test('springLinear：41 个点、首 0 尾 1、最大值 ≈ 1+p', () => {
  for (const p of [0.08, 0.04, 0.01]) {
    const s = springLinear(p);
    assert.ok(s.startsWith('linear(') && s.endsWith(')'));
    const pts = s.slice(7, -1).split(', ').map(Number);
    assert.equal(pts.length, 41);
    assert.equal(pts[0], 0);
    assert.equal(pts[40], 1);
    assert.ok(Math.abs(Math.max(...pts) - (1 + p)) < 0.003, `max ${Math.max(...pts)}`);
  }
  assert.equal(SPRING, springLinear(0.04));
});

test('digitPlan：由右对齐，新多出的位数从 0 滚上来', () => {
  const p = digitPlan('999', '1,000');
  assert.equal(p.map((x) => x.ch).join(''), '1,000');
  assert.deepEqual(p.filter((x) => x.digit).map((x) => [x.from, x.to, x.rank]),
    [[0, 1, 3], [9, 0, 2], [9, 0, 1], [9, 0, 0]]);
  assert.equal(p[1].digit, false);
});

test('digitPlan：旧字串没有数字（首次、••••）→ 不滚；位数变少 → 由右对齐', () => {
  for (const old of ['', '••••']) {
    assert.ok(digitPlan(old, '12').every((x) => x.from === x.to), old);
  }
  assert.ok(digitPlan('12', '••••').every((x) => !x.digit));
  assert.deepEqual(digitPlan('1,234', '234').filter((x) => x.digit).map((x) => x.from), [2, 3, 4]);
});

test('shouldAnimateCard：只有资料变动、非首次、非隐藏才动画', () => {
  assert.equal(shouldAnimateCard({ first: false, hidden: false, reason: 'data' }), true);
  for (const c of [
    { first: true, hidden: false, reason: 'data' },
    { first: false, hidden: true, reason: 'data' },
    { first: false, hidden: false, reason: 'wake' },
    { first: false, hidden: false, reason: 'hide' },
    { first: false, hidden: false, reason: 'more' },
  ]) assert.equal(shouldAnimateCard(c), false, JSON.stringify(c));
});

test('markSaved / takeFloats / takeSavedForList：新增才飘、取一次就清', () => {
  takeSavedForList(); takeFloats();   // 清掉其他测试留下的
  markSaved('a', true);
  markSaved('b', false);
  assert.deepEqual(takeFloats(), ['a']);
  assert.deepEqual(takeFloats(), []);
  assert.deepEqual([...takeSavedForList()].sort(), ['a', 'b']);
  assert.equal(takeSavedForList().size, 0);
});

test('连记两笔各飘一次（第一笔的列表还没画）', () => {
  takeSavedForList(); takeFloats();
  markSaved('a', true);
  assert.deepEqual(takeFloats(), ['a']);
  markSaved('b', true);
  assert.deepEqual(takeFloats(), ['b']);
  assert.deepEqual([...takeSavedForList()].sort(), ['a', 'b']);
});

test('unmarkSaved：没存成就清掉标记', () => {
  takeSavedForList(); takeFloats();
  markSaved('a', true);
  unmarkSaved('a');
  assert.deepEqual(takeFloats(), []);
  assert.equal(takeSavedForList().has('a'), false);
});

test('reducedMotion：Node 没有 matchMedia 时为 false', () => {
  assert.equal(reducedMotion(), false);
});

// 改版 C Task 18（清单 motion.test.js:92「改」）：加 stagger 340（设计 §6.4）；换月份不再滑进（monthIn）、
// 比例条拿掉后没人用的 bar／barStagger／barDelay 一起拿掉
test('DUR：spec 的时长', () => {
  assert.deepEqual(DUR, {
    roll: 250, rowMove: 220, rowIn: 200, rowOut: 180, pop: 180,
    tab: 200, monthOut: 100,
    fade: 200, float: 800, digitStagger: 12,
    ring: 950, stagger: 340,
  });
});

test('EASE_STAGGER：列表错开进场的曲线（设计 §6.4、样品 v3）', async () => {
  const m = await import('../js/ui/motion.js');
  assert.equal(m.EASE_STAGGER, 'cubic-bezier(0.23, 1, 0.32, 1)');
});

// 用户 12-03 ⑨ 同意删 slideX／barWidth（比例条、分类条都拿掉了）；EASE_DRAW 没人用（Task 18 一起删）
test('motion.js 不再汇出 slideX、barWidth、EASE_DRAW（没人用）', async () => {
  const m = await import('../js/ui/motion.js');
  for (const name of ['slideX', 'barWidth', 'EASE_DRAW']) assert.equal(m[name], undefined, name);
});

test('pickEasing：支援 linear() 就用原曲线；不支援时弹簧 → 后备', () => {
  assert.equal(pickEasing(SPRING, true), SPRING);
  assert.equal(pickEasing(SPRING, false), SPRING_FALLBACK);
  assert.equal(pickEasing('ease', false), 'ease');
});

test('digitPlan：小数位逐位对齐（.05 → .50）', () => {
  assert.deepEqual(digitPlan('.05', '.50').filter((x) => x.digit).map((x) => [x.from, x.to]), [[0, 5], [5, 0]]);
});

test('rollRuns：连续的非数字字元合成一段，数字各自一段', () => {
  assert.deepEqual(rollRuns(digitPlan('', 'RM 1,2')).map((r) => (r.digit ? r.to : r.text)), ['RM ', 1, ',', 2]);
  assert.deepEqual(rollRuns(digitPlan('', '••••')).map((r) => r.text), ['••••']);
});

test('animate：浏览器的 animate 抛错时回传 null（动画是装饰，不能弄坏功能）', () => {
  const el = { animate() { throw new TypeError('bad easing'); } };
  assert.equal(animate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 100 }), null);
  assert.equal(animate(null, [], { duration: 1 }), null);
});

test('flipPlan：留下的元素位移、新元素进场、巢状只算相对位移、父进场子不动、画面外与 skip 不动', () => {
  // items：依文件顺序；parent = 最近的 [data-flip] 祖先在 items 里的索引（没有 = -1）
  const items = [
    { key: 'd1', top: 100, parent: -1 },   // 日期区块往下移 50
    { key: 't1', top: 130, parent: 0 },    // 列：画面上移 60 → 相对父 10
    { key: 'd2', top: 300, parent: -1 },   // 新日期区块
    { key: 't2', top: 330, parent: 2 },    // 新区块里的新列：不另外动
    { key: 't3', top: 2000, parent: -1 },  // 画面外
    { key: 't4', top: 400, parent: -1, skip: true }, // 正在滑出
  ];
  const before = new Map([['d1', 50], ['t1', 70], ['t3', 1900], ['t4', 380]]);
  const plan = flipPlan(items, before, { vh: 800, isEnter: () => true });
  assert.deepEqual([...plan.entries()], [[0, { dy: -50 }], [1, { dy: -10 }], [2, { enter: true, dy: 0 }]]);
});

test('数字滚轮用 EASE_OUT（弹簧会让 0→9 冲过头露出下一格）', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/motion.js', import.meta.url), 'utf8');
  const roll = js.slice(js.indexOf('export function rollTo('), js.indexOf('// ---------- FLIP'));
  assert.match(roll, /duration = DUR\.roll, easing = EASE_OUT/);
  assert.match(roll, /\{ duration, delay: r\.rank \* DUR\.digitStagger, easing \}/);
  assert.ok(!/SPRING_SHEET/.test(js), 'SPRING_SHEET 已删除');
});

test('playEnter：Node 没有 animate 时不出错；playFlip 与首页共用它', async () => {
  assert.equal(playEnter({}), null);
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../js/ui/motion.js', import.meta.url), 'utf8');
  const pe = js.slice(js.indexOf('export function playEnter('), js.indexOf('export function playFlip('));
  assert.match(pe, /cancelAnims\(el, \{ id: 'flip' \}\)/, '先取消旧的进场 / 补位');
  assert.match(pe, /reducedMotion\(\)/);
  const pf = js.slice(js.indexOf('export function playFlip('), js.indexOf('export function flipPlan('));
  assert.match(pf, /playEnter\(el, \{ delay: 40 \}\)/);
});

// ---------- 数字滚轮：格宽＝目标数字自己的宽度（阶段 4 样品对照 cmp4 第 11 项：「2,215」不再变「2,21 5」） ----------
// 最小假 DOM：只够 rollTo 用（createElement、classList、append、replaceChildren、childElementCount）
function fakeRollHost() {
  const mk = (tag) => {
    const cls = new Set();
    const el = {
      tagName: tag.toUpperCase(), children: [], style: {}, textContent: '',
      classList: { add: (...ns) => ns.forEach((n) => cls.add(n)), contains: (n) => cls.has(n) },
      append(...cs) { this.children.push(...cs); },
      replaceChildren(...cs) { this.children = cs; },
      get childElementCount() { return this.children.length; },
    };
    Object.defineProperty(el, 'className', { get: () => [...cls].join(' '), set: (v) => { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((n) => cls.add(n)); } });
    return el;
  };
  const host = mk('span');
  host.ownerDocument = { createElement: mk };
  return host;
}
/** 每一格（.reel）：[直条里有 roll-on 的数字…]，以及直条停在哪个数字（translateY）。 */
function reelsOf(host) {
  return host.children.filter((c) => c.className === 'reel').map((reel) => {
    const col = reel.children[0];
    assert.equal(col.className, 'roll-col');
    assert.equal(col.children.length, 10);
    const on = col.children.filter((s) => s.classList.contains('roll-on')).map((s) => s.textContent);
    const at = Math.round(-parseFloat(col.style.transform.match(/translateY\((-?[\d.]+)%\)/)[1]) / 10) || 0;   // translateY(0%) 算出 −0
    return { on, at };
  });
}

test('rollTo：目标数字那一格加 roll-on（每条直条刚好一格，class 跟着数字走）', async () => {
  const { rollTo } = await import('../js/ui/motion.js');
  const host = fakeRollHost();
  rollTo(host, '2,215');   // 第一次画（不动画）
  assert.deepEqual(reelsOf(host), [{ on: ['2'], at: 2 }, { on: ['2'], at: 2 }, { on: ['1'], at: 1 }, { on: ['5'], at: 5 }]);
  rollTo(host, '1,117', { animate: true });   // 每一位都从别的数字滚过来：class 给目标，不是起点
  assert.deepEqual(reelsOf(host), [{ on: ['1'], at: 1 }, { on: ['1'], at: 1 }, { on: ['1'], at: 1 }, { on: ['7'], at: 7 }]);
  const dec = fakeRollHost();
  rollTo(dec, '.56');
  rollTo(dec, '.07', { animate: true });
  assert.deepEqual(reelsOf(dec), [{ on: ['0'], at: 0 }, { on: ['7'], at: 7 }]);
});

test('rollTo：重复 rollTo（同字串、动画中再 rollTo、隐藏 •••• 再显示、位数变）每条直条只有一格有 class', async () => {
  const { rollTo } = await import('../js/ui/motion.js');
  const host = fakeRollHost();
  const check = (str) => {
    const reels = reelsOf(host);
    const digits = [...str].filter((c) => c >= '0' && c <= '9');
    assert.equal(reels.length, digits.length, str);
    reels.forEach((r, i) => assert.deepEqual(r, { on: [digits[i]], at: Number(digits[i]) }, `${str} 第 ${i} 格`));
  };
  rollTo(host, '7,171'); check('7,171');
  rollTo(host, '7,171'); check('7,171');                       // 同字串：不重建
  rollTo(host, '2,215', { animate: true }); check('2,215');
  rollTo(host, '11', { animate: true }); check('11');           // 动画中途又 rollTo：整批换掉
  rollTo(host, '••••'); check('••••');                          // 隐藏：没有直条
  assert.equal(host.children.length, 1);
  rollTo(host, '2,215'); check('2,215');                        // 再显示
  rollTo(host, '1,117,171', { animate: true }); check('1,117,171');
});

test('rollTo：时间、曲线可以给（钱包上面的数字，v5.9）；不给就照旧', async () => {
  const { rollTo, EASE_OUT } = await import('../js/ui/motion.js');
  for (const [more, want] of [[{}, [DUR.roll, EASE_OUT]], [{ duration: 560, easing: 'ease-in' }, [560, 'ease-in']]]) {
    const host = fakeRollHost();
    const seen = [];
    const { createElement } = host.ownerDocument;
    host.ownerDocument.createElement = (tag) => Object.assign(createElement(tag), { animate: (_, o) => { seen.push([o.duration, o.easing]); return {}; } });
    rollTo(host, '1');
    rollTo(host, '2', { animate: true, ...more });
    assert.deepEqual(seen, [want]);
  }
});

test('CSS：滚轮格宽＝目标数字自己的宽度（直条里其他数字宽 0、置中溢出）；rollTo 不量宽度、不做宽度动画', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const i = css.indexOf('\n.roll-col > span:not(.roll-on) {');
  assert.ok(i >= 0, '要有 .roll-col > span:not(.roll-on) 规则');
  const j = css.indexOf('}', i);
  assert.ok(j > i, '.roll-col > span:not(.roll-on) 规则没有结尾 }');
  const r = css.slice(i, j);
  assert.match(r, /width:\s*0;/);
  assert.match(r, /overflow:\s*visible;/);
  // 宽 0 的盒子放在格子中线（margin auto），字从中线往两边溢出（滚动途中经过的数字跟目标数字置中对齐）
  assert.match(r, /margin:\s*0 auto;/);
  assert.match(r, /display:\s*flex;/);
  assert.match(r, /justify-content:\s*center;/);
  assert.ok(!/transition|animation/.test(r), '不做宽度动画');
  const js = readFileSync(new URL('../js/ui/motion.js', import.meta.url), 'utf8');
  // 切片锚点写完整、先确认找得到：终点标记被改名时不会切成几乎整档（误红或空过）
  const from = js.indexOf('export function rollTo(');
  const to = js.indexOf('// ---------- FLIP', from);
  assert.ok(from >= 0, '找不到 export function rollTo(');
  assert.ok(to > from, '找不到 rollTo 之后的「// ---------- FLIP」终点标记');
  const roll = js.slice(from, to);
  assert.match(roll, /if \(d === to\) s\.className = 'roll-on';/);
  assert.ok(!/width|getBoundingClientRect|offsetWidth|getComputedStyle/.test(roll), 'rollTo 不用 JS 量宽度、不设宽度');
});

// cmp9 第 301 项：fade() 多收一个可选的 easing，预设 ease（其他呼叫端都不传，行为不变）；换月份退场传 linear（照样品 v3）。
// 'linear' 不是 'linear(' 开头，pickEasing 原样交出去：支不支援 linear() 期待值都一样，不依赖 linearSupported 的快取
test('fade：曲线预设 ease（淡入、淡出都是）；传 easing 就照样交给 element.animate（cmp9 第 301 项）', async () => {
  const { fade } = await import('../js/ui/motion.js');
  const got = [];   // element.animate 收到的 options，依呼叫顺序
  const el = { animate(keyframes, options) { got.push(options); return {}; } };
  fade(el, 'in');
  fade(el, 'out');
  assert.equal(got.length, 2);
  assert.equal(got[0].easing, 'ease', '淡入不传 easing：预设 ease');
  assert.equal(got[1].easing, 'ease', '淡出不传 easing：预设 ease');
  fade(el, 'out', { easing: 'linear' });
  fade(el, 'in', { easing: 'linear' });
  assert.equal(got.length, 4);
  assert.equal(got[2].easing, 'linear', '淡出传 linear：交给 animate 的是 linear');
  assert.equal(got[3].easing, 'linear', '淡入传 linear：交给 animate 的是 linear');
});
