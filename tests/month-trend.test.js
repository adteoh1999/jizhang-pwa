// 统计页「每月面积图」的纯函数（改版 C 阶段 6）：monthlySeries、trendMode、monthPoints、curveYAt（Task 11）；
// 泡泡字与位置、说明句、读屏句子、进场取样（Task 12：trendTipText、trendTipPlace、trendNote、trendSummary、
// trendMonthLabel、drawSteps），分类区的月份空状态字（stats.js 的 monthEmptyText）。
// 另外锁住 monotonePath 把切线抽成共用 helper 前后的输出（金标准，逐字相同）。
// 跟座标有关的期望值一律用 CHART 写（Task 12 可能微调边距）；金标准与曲线测试用的点是字面值，不跟 CHART 走。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CHART, monotonePath, monthlySeries, trendMode, monthPoints, curveYAt,
  trendTipText, trendTipPlace, trendNote, trendSummary, trendMonthLabel, drawSteps,
} from '../js/chart.js';
import { monthEmptyText } from '../js/stats.js';
import { shiftMonth } from '../js/dates.js';

const BASE = CHART.H - CHART.PB;               // 底线：0 的位置
const SPAN = CHART.W - CHART.PL - CHART.PR;    // 可画的宽度
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

const tx = (occurred_on, kind, amount_minor) => ({
  id: `${occurred_on}-${kind}-${amount_minor}`, kind, amount_minor, occurred_on,
  category_id: 'food', created_at: '2026-11-01T00:00:00.000Z',
});

// ── monthlySeries ──

test('monthlySeries：跨年（2025-11 到 2026-02）月份连续、同月加总成整数 sen、输入顺序乱也照月份排', () => {
  const txs = [
    tx('2026-02-14', 'expense', 2575),
    tx('2025-11-03', 'expense', 1050),
    tx('2026-01-31', 'expense', 999),
    tx('2025-12-25', 'expense', 30000),
    tx('2026-01-01', 'expense', 1),
    tx('2025-11-30', 'expense', 450),
  ];
  assert.deepEqual(monthlySeries(txs, 'expense', '2026-02'), [
    { month: '2025-11', total: 1500 },
    { month: '2025-12', total: 30000 },
    { month: '2026-01', total: 1000 },
    { month: '2026-02', total: 2575 },
  ]);
});

test('monthlySeries：中间没记账的月份 total 0（不跳过）；最后几个月没记账也排到 endMonth', () => {
  const txs = [tx('2025-10-05', 'expense', 800), tx('2026-01-09', 'expense', 1200)];
  assert.deepEqual(monthlySeries(txs, 'expense', '2026-03'), [
    { month: '2025-10', total: 800 },
    { month: '2025-11', total: 0 },
    { month: '2025-12', total: 0 },
    { month: '2026-01', total: 1200 },
    { month: '2026-02', total: 0 },
    { month: '2026-03', total: 0 },
  ]);
});

test('monthlySeries：只取这一类——别类不算进金额，也不会把「第一笔」的月份往前拉', () => {
  const txs = [
    tx('2025-08-10', 'income', 500000),   // 收入比第一笔支出早 3 个月
    tx('2025-11-02', 'expense', 2000),
    tx('2025-11-20', 'income', 300000),
    tx('2025-12-05', 'expense', 700),
    tx('2026-01-15', 'income', 10000),
  ];
  assert.deepEqual(monthlySeries(txs, 'expense', '2026-01'), [
    { month: '2025-11', total: 2000 },
    { month: '2025-12', total: 700 },
    { month: '2026-01', total: 0 },
  ]);
  assert.deepEqual(monthlySeries(txs, 'income', '2026-01'), [
    { month: '2025-08', total: 500000 },
    { month: '2025-09', total: 0 },
    { month: '2025-10', total: 0 },
    { month: '2025-11', total: 300000 },
    { month: '2025-12', total: 0 },
    { month: '2026-01', total: 10000 },
  ]);
});

test('monthlySeries：超过 12 个月只留最后 12 个（刚好 12、13 个月的边界；max 可以改）', () => {
  // 第一笔 2024-06，到 2026-02 共 21 个月 → 只留 2025-03..2026-02，窗口外的钱不会挤进第一格
  const long = [
    tx('2024-06-01', 'expense', 100), tx('2025-02-28', 'expense', 200),
    tx('2025-03-01', 'expense', 300), tx('2026-02-10', 'expense', 400),
  ];
  const s = monthlySeries(long, 'expense', '2026-02');
  assert.equal(s.length, 12);
  assert.deepEqual(s[0], { month: '2025-03', total: 300 });
  assert.deepEqual(s[11], { month: '2026-02', total: 400 });
  assert.equal(s.reduce((a, m) => a + m.total, 0), 700);
  // 刚好 12 个月（第一笔 2025-03）→ 全留，从第一笔开始
  const exact = monthlySeries([tx('2025-03-15', 'expense', 5), tx('2026-02-01', 'expense', 6)], 'expense', '2026-02');
  assert.equal(exact.length, 12);
  assert.deepEqual(exact[0], { month: '2025-03', total: 5 });
  // 13 个月（第一笔 2025-02）→ 丢掉最早那个月
  const thirteen = monthlySeries([tx('2025-02-15', 'expense', 5), tx('2026-02-01', 'expense', 6)], 'expense', '2026-02');
  assert.equal(thirteen.length, 12);
  assert.deepEqual(thirteen[0], { month: '2025-03', total: 0 });
  // max 参数
  assert.deepEqual(monthlySeries(long, 'expense', '2026-02', 3).map((m) => m.month), ['2025-12', '2026-01', '2026-02']);
});

test('monthlySeries：endMonth 早于第一笔、这一类没有记录、空输入 → []；endMonth 就是第一笔那个月 → 1 个月', () => {
  const txs = [tx('2026-03-01', 'expense', 100), tx('2026-01-05', 'income', 900)];
  assert.deepEqual(monthlySeries(txs, 'expense', '2026-02'), []);   // 第一笔支出在 2026-03
  assert.deepEqual(monthlySeries(txs, 'expense', '2025-12'), []);
  assert.deepEqual(monthlySeries([tx('2026-01-05', 'income', 900)], 'expense', '2026-02'), []);
  assert.deepEqual(monthlySeries([], 'income', '2026-02'), []);
  assert.deepEqual(monthlySeries(txs, 'expense', '2026-03'), [{ month: '2026-03', total: 100 }]);
});

test('monthlySeries：endMonth 之后的记录不算（看以前的月份时，后来记的账不会混进来）', () => {
  const txs = [
    tx('2025-12-10', 'expense', 100), tx('2026-01-10', 'expense', 200),
    tx('2026-02-10', 'expense', 400), tx('2026-05-01', 'expense', 800),
  ];
  assert.deepEqual(monthlySeries(txs, 'expense', '2026-01'), [
    { month: '2025-12', total: 100 },
    { month: '2026-01', total: 200 },
  ]);
});

test('monthlySeries：两个时区结果一样（月底／月初只看 occurred_on 字串；函数里不用 Date）', () => {
  const txs = [
    tx('2025-12-31', 'expense', 11),
    tx('2026-01-01', 'expense', 22),
    tx('2026-01-31', 'expense', 33),
    tx('2026-02-01', 'expense', 44),
    tx('2026-02-28', 'expense', 55),
    tx('2026-03-01', 'expense', 66),   // endMonth 之后，不算
  ];
  const want = [
    { month: '2025-12', total: 11 },
    { month: '2026-01', total: 55 },
    { month: '2026-02', total: 99 },
  ];
  const saved = process.env.TZ;
  const probe = [];
  try {
    for (const tz of ['Asia/Kuala_Lumpur', 'America/New_York']) {
      process.env.TZ = tz;
      assert.deepEqual(monthlySeries(txs, 'expense', '2026-02'), want, tz);
      probe.push(new Date(Date.UTC(2026, 1, 1)).getMonth());   // 确认时区真的切换了
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
  assert.deepEqual(probe, [1, 0], '时区没有切换成功，上面的比对会空过');
  const src = readFileSync(new URL('../js/chart.js', import.meta.url), 'utf8');
  const start = src.indexOf('export function monthlySeries(');
  assert.ok(start >= 0, '找不到 export function monthlySeries(');
  const end = src.indexOf('\n}\n', start);
  assert.ok(end > start, '找不到 monthlySeries 的结尾');
  assert.doesNotMatch(src.slice(start, end), /\bDate\b/, 'monthlySeries 不能用 Date（两个时区要一样）');
});

// ── trendMode ──

test('trendMode：empty／dot／zeros／line，判断顺序固定（只有 1 个月就算是 0 也是 dot）', () => {
  const s = (...totals) => totals.map((total, i) => ({ month: `2026-0${i + 1}`, total }));
  assert.equal(trendMode([]), 'empty');
  assert.equal(trendMode(s(52800)), 'dot');
  assert.equal(trendMode(s(0)), 'dot');
  assert.equal(trendMode(s(0, 0)), 'zeros');
  assert.equal(trendMode(s(0, 0, 0, 0, 0, 0, 0, 0, 0)), 'zeros');
  assert.equal(trendMode(s(0, 1)), 'line');
  assert.equal(trendMode(s(300, 0, 0)), 'line');
});

// ── monthPoints ──

const series = (...totals) => totals.map((total, i) => ({ month: `m${i}`, total }));

test('monthPoints：12 个点 x 均分整个宽度（PL 到 W−PR）；点少时也均分整个宽度，不固定 12 格', () => {
  const p = monthPoints(series(100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200));
  assert.equal(p.length, 12);
  for (let i = 0; i < 12; i++) assert.ok(near(p[i][0], CHART.PL + i * (SPAN / 11)), `x[${i}]=${p[i][0]}`);
  assert.ok(near(p[0][0], CHART.PL) && near(p[11][0], CHART.W - CHART.PR));
  const xs = (n) => monthPoints(series(...Array.from({ length: n }, (_, i) => i + 1))).map(([x]) => x);
  const two = xs(2);
  assert.ok(near(two[0], CHART.PL) && near(two[1], CHART.W - CHART.PR), `2 点：${two}`);
  const three = xs(3);
  assert.ok(near(three[0], CHART.PL) && near(three[1], CHART.PL + SPAN / 2) && near(three[2], CHART.W - CHART.PR),
    `3 点：${three}`);
  const five = xs(5);
  for (let i = 0; i < 5; i++) assert.ok(near(five[i], CHART.PL + i * (SPAN / 4)), `5 点 x[${i}]=${five[i]}`);
});

test('monthPoints：最高的月份 y＝PT、0 在底线（H−PB）、中间照比例，不四舍五入', () => {
  const p = monthPoints(series(0, 7000, 3000, 3500));
  assert.ok(near(p[0][1], BASE), `0：${p[0][1]}`);
  assert.ok(near(p[1][1], CHART.PT), `最高：${p[1][1]}`);
  assert.ok(near(p[2][1], BASE - (3 / 7) * (BASE - CHART.PT)), `3/7：${p[2][1]}`);
  assert.ok(near(p[3][1], (BASE + CHART.PT) / 2), `一半：${p[3][1]}`);
  const tiny = monthPoints(series(9973, 1));   // 很小的月份：离底线不到 0.05，四舍五入就会贴回底线
  assert.ok(near(tiny[1][1], BASE - (BASE - CHART.PT) / 9973), `很小：${tiny[1][1]}`);
});

test('monthPoints：全部 0 → 全贴底线（不除以 0）；只有 1 个月 → 放正中；没有月份 → []', () => {
  const z = monthPoints(series(0, 0, 0));
  assert.equal(z.length, 3);
  for (const [x, y] of z) {
    assert.ok(Number.isFinite(x));
    assert.equal(y, BASE);
  }
  const one = monthPoints(series(52800));
  assert.equal(one.length, 1);
  assert.ok(near(one[0][0], CHART.PL + SPAN / 2) && near(one[0][1], CHART.PT), `1 个月有金额：${one}`);
  const oneZero = monthPoints(series(0));
  assert.ok(near(oneZero[0][0], CHART.PL + SPAN / 2) && near(oneZero[0][1], BASE), `1 个月是 0：${oneZero}`);
  assert.deepEqual(monthPoints([]), []);
});

// ── curveYAt（与 monotonePath 同一套切线）──

// 一年真实形状（字面值）：有 0 的月份（贴底 160）、相邻同值、高峰；x 大致等距
const REAL12 = [[6, 89.4], [35.8, 160], [65.6, 123.2], [95.5, 123.2], [125.3, 67.1], [155.1, 109.2],
  [184.9, 160], [214.7, 160], [244.5, 129.5], [274.4, 40], [304.2, 142.3], [334, 113.5]];
// 不等距：平、陡升、方向改变都有（每段要用自己的 dx）
const UNEVEN = [[6, 160], [20, 150], [61, 100], [66, 60], [140, 40], [171, 40], [172, 160], [300, 95.5], [334, 160]];
const RISE = [[0, 160], [10, 150], [40, 100], [45, 60], [100, 40]];   // 一路往上、不等距（切线权重）
const FALL = [[0, 40], [5, 60], [25, 61], [26, 160]];                 // 一路往下、不等距
const FLAT = [[6, 160], [170, 160], [334, 160]];
const FRAC = [[0.05, 10.25], [3.35, 1.15], [7.45, 9.95], [7.55, 0.35]]; // 小数进位的边界

// 解析 monotonePath 的 `M x y C c1x c1y c2x c2y x y …` → 每段控制点（1 位小数）
function pathSegments(d) {
  const nums = (str) => str.trim().split(/\s+/).map(Number);
  let p0 = nums(/^M([^C]+)/.exec(d)[1]);
  const out = [];
  for (const m of d.matchAll(/C([^C]+)/g)) {
    const [c1x, c1y, c2x, c2y, x1, y1] = nums(m[1]);
    out.push({ p0, c1: [c1x, c1y], c2: [c2x, c2y], p3: [x1, y1] });
    p0 = [x1, y1];
  }
  return out;
}
const bezier = (a, b, c, d, t) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

test('curveYAt：在每个资料点上等于那个点的 y（±0.05）', () => {
  for (const pts of [REAL12, UNEVEN, RISE, FALL]) {
    for (const [x, y] of pts) {
      const got = curveYAt(pts, x);
      assert.ok(Math.abs(got - y) <= 0.05, `x=${x}：${got} ≠ ${y}`);
    }
  }
});

test('curveYAt：曲线任一处都不超出相邻两点的 y 范围（±0.05）', () => {
  for (const pts of [REAL12, UNEVEN, RISE, FALL]) {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      for (let k = 0; k <= 50; k++) {
        const x = x0 + ((x1 - x0) * k) / 50;
        const y = curveYAt(pts, x);
        assert.ok(y >= Math.min(y0, y1) - 0.05 && y <= Math.max(y0, y1) + 0.05, `段 ${i} x=${x}：y=${y}`);
      }
    }
  }
});

test('curveYAt：跟 monotonePath 画出来的线重合（同一套切线；不等距时每段用自己的 dx）', () => {
  for (const pts of [REAL12, UNEVEN, RISE, FALL]) {
    const segs = pathSegments(monotonePath(pts));
    assert.equal(segs.length, pts.length - 1);
    segs.forEach(({ p0, c1, c2, p3 }, i) => {
      const xa = pts[i][0];
      const xb = pts[i + 1][0];
      // 前提：控制点 x 在三等分点 → x(t) 是直线，x＝xa＋t·dx
      assert.ok(Math.abs(c1[0] - (xa + (xb - xa) / 3)) <= 0.05 + 1e-9, `段 ${i} c1x`);
      assert.ok(Math.abs(c2[0] - (xb - (xb - xa) / 3)) <= 0.05 + 1e-9, `段 ${i} c2x`);
      for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
        const want = bezier(p0[1], c1[1], c2[1], p3[1], t);
        const got = curveYAt(pts, xa + (xb - xa) * t);
        assert.ok(Math.abs(got - want) <= 0.05 + 1e-9, `段 ${i} t=${t}：${got}，画出来是 ${want}`);
      }
    });
  }
});

test('curveYAt：x 超出两端就夹到两端；0 个点回底线（H−PB）；1 个点回那个点的 y', () => {
  assert.equal(curveYAt(REAL12, REAL12[0][0] - 50), REAL12[0][1]);
  assert.equal(curveYAt(REAL12, REAL12[11][0] + 50), REAL12[11][1]);
  assert.equal(curveYAt(UNEVEN, -1e6), UNEVEN[0][1]);
  assert.equal(curveYAt(UNEVEN, 1e6), UNEVEN[UNEVEN.length - 1][1]);
  assert.equal(curveYAt([], 123), BASE);
  assert.equal(curveYAt([[123, 77.5]], 5), 77.5);
  assert.equal(curveYAt([[123, 77.5]], 400), 77.5);
});

// ── monotonePath 金标准（抽 helper 前用当时的 monotonePath 跑出来的字串）──

test('monotonePath 金标准：切线抽成共用 helper 前后，输出逐字相同', () => {
  assert.equal(monotonePath(REAL12), 'M6.0 89.4 C15.9 112.9 25.9 160.0 35.8 160.0 C45.7 160.0 55.7 123.2 65.6 123.2 C75.6 123.2 85.5 123.2 95.5 123.2 C105.4 123.2 115.4 67.1 125.3 67.1 C135.2 67.1 145.2 93.9 155.1 109.2 C165.0 124.5 175.0 160.0 184.9 160.0 C194.8 160.0 204.8 160.0 214.7 160.0 C224.6 160.0 234.6 144.6 244.5 129.5 C254.5 114.3 264.4 40.0 274.4 40.0 C284.3 40.0 294.3 142.3 304.2 142.3 C314.1 142.3 324.1 123.1 334.0 113.5');
  assert.equal(monotonePath(UNEVEN), 'M6.0 160.0 C10.7 156.7 15.3 154.0 20.0 150.0 C33.7 138.2 47.3 135.8 61.0 100.0 C62.7 95.6 64.3 61.2 66.0 60.0 C90.7 42.3 115.3 40.0 140.0 40.0 C150.3 40.0 160.7 40.0 171.0 40.0 C171.3 40.0 171.7 160.0 172.0 160.0 C214.7 160.0 257.3 95.5 300.0 95.5 C311.3 95.5 322.7 138.5 334.0 160.0');
  assert.equal(monotonePath(RISE), 'M0.0 160.0 C3.3 156.7 6.7 154.0 10.0 150.0 C20.0 138.0 30.0 132.7 40.0 100.0 C41.7 94.6 43.3 61.6 45.0 60.0 C63.3 42.9 81.7 46.7 100.0 40.0');
  assert.equal(monotonePath(FALL), 'M0.0 40.0 C1.7 46.7 3.3 59.8 5.0 60.0 C11.7 60.8 18.3 60.0 25.0 61.0 C25.3 61.0 25.7 127.0 26.0 160.0');
  assert.equal(monotonePath(FLAT), 'M6.0 160.0 C60.7 160.0 115.3 160.0 170.0 160.0 C224.7 160.0 279.3 160.0 334.0 160.0');
  assert.equal(monotonePath(FRAC), 'M0.1 10.3 C1.2 7.2 2.3 1.1 3.4 1.1 C4.7 1.1 6.1 9.9 7.5 9.9 C7.5 9.9 7.5 3.6 7.5 0.3');
});

// ── Task 11 审核 Minor 1：窗口里没有钱、更早有记录（锁现况，用变异证明它抓得到「窗口里没钱就回 []」）──

test('monthlySeries＋trendMode：第一笔在 13 个月以前、之后都没记录 → 12 个 0、zeros（不是 []）', () => {
  const s = monthlySeries([tx('2025-01-20', 'expense', 9900)], 'expense', '2026-02');
  assert.deepEqual(s.map((m) => m.month), [
    '2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08',
    '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02',
  ]);
  assert.ok(s.every((m) => m.total === 0), '窗口外的钱不算进来');
  assert.equal(trendMode(s), 'zeros');
});

// ── Task 12：泡泡、说明句、读屏句子、进场取样、分类区空状态字 ──

// 从 start 起连续的月份（'YYYY-MM'）
const run = (start, ...totals) => totals.map((total, i) => ({ month: shiftMonth(start, i), total }));

test('trendTipText：「12 月 · RM 5,484.44」（月前有空格、金额不带正负号、千分位）', () => {
  assert.equal(trendTipText('2026-12', 548444), '12 月 · RM 5,484.44');
  assert.equal(trendTipText('2026-01', 0), '1 月 · RM 0.00');
  assert.equal(trendTipText('2025-10', 123456789), '10 月 · RM 1,234,567.89');
});

test('trendTipPlace：x 在前 1/3 → 泡泡左缘贴图左缘；后 1/3 → 右缘贴图右缘；中间 → 置中在 x（全用百分比）', () => {
  const { W } = CHART;
  const at = (x) => { const p = trendTipPlace(x); return [+p.outer.toFixed(3), p.inner]; };
  assert.deepEqual(at(CHART.PL), [0, 0]);
  assert.deepEqual(at(W / 3 - 0.01), [0, 0]);
  assert.deepEqual(at(W / 3), [+(100 / 3).toFixed(3), -50]);
  assert.deepEqual(at(W / 2), [50, -50]);
  assert.deepEqual(at((2 * W) / 3), [+(200 / 3).toFixed(3), -50]);
  assert.deepEqual(at((2 * W) / 3 + 0.01), [100, -100]);
  assert.deepEqual(at(W - CHART.PR), [100, -100]);
  // 12 个月：前 4 个靠左、中间 4 个置中、后 4 个靠右
  const xs = monthPoints(run('2026-01', ...Array(12).fill(1))).map(([x]) => x);
  assert.deepEqual(xs.map((x) => trendTipPlace(x).inner), [0, 0, 0, 0, -50, -50, -50, -50, -100, -100, -100, -100]);
});

test('trendNote：从来没记录、最近 12 个月全是 0、看更早的月份、早于这一类第一笔；一般不写字', () => {
  // 这一类从来没记录 → 图卡只写一句（不画图）
  assert.equal(trendNote([], '2026-12', 'expense'), '还没有支出记录');
  assert.equal(trendNote([], '2026-12', 'income'), '还没有收入记录');
  // 一般：看的月份在窗口里 → 不写字
  const line = run('2026-08', 500, 0, 1200, 300, 800);   // 2026-08..2026-12
  assert.equal(trendNote(line, '2026-12', 'expense'), '');
  assert.equal(trendNote(line, '2026-08', 'expense'), '');
  // 早于这一类第一笔、但还在 endMonth 往前 12 个月内（2026-01..2026-07）→ 不能说「不在最近 12 个月里」；
  // 写第一笔的年月（用户 2026-12-03 定稿 ③B），不是看的月份、也不是窗口最后一个月
  assert.equal(trendNote(line, '2026-07', 'expense'), '2026 年 8 月才开始记支出');
  assert.equal(trendNote(line, '2026-01', 'income'), '2026 年 8 月才开始记收入');
  // 真的在 12 个月之前 → 设计原字
  assert.equal(trendNote(line, '2025-12', 'expense'), '这个月不在最近 12 个月里');
  // 最近 12 个月全是 0（更早有记录）
  const zeros = run('2025-03', ...Array(12).fill(0));   // 2025-03..2026-02
  assert.equal(trendNote(zeros, '2026-02', 'expense'), '最近 12 个月都没有支出');
  assert.equal(trendNote(zeros, '2025-03', 'income'), '最近 12 个月都没有收入');
  assert.equal(trendNote(zeros, '2025-02', 'expense'), '这个月不在最近 12 个月里');
  // 只有 1 个月（新用户）
  const dot = run('2026-12', 52800);
  assert.equal(trendNote(dot, '2026-12', 'expense'), '');
  assert.equal(trendNote(dot, '2026-11', 'expense'), '2026 年 12 月才开始记支出');
  assert.equal(trendNote(dot, '2025-12', 'expense'), '这个月不在最近 12 个月里');
});

test('trendNote：这一类唯一一笔记在下个月、看本月 → 写那一笔的年月（跨年、月份不补 0），不说「那时候」', () => {
  const next = run('2027-01', 5000);   // 只有 2027-01 一笔；窗口最后一个月＝2027-01
  assert.equal(trendNote(next, '2026-12', 'expense'), '2027 年 1 月才开始记支出');
  assert.equal(trendNote(next, '2026-12', 'income'), '2027 年 1 月才开始记收入');
  // 下个月、下下个月各一笔：第一笔（2027-01）≠ 窗口最后一个月（2027-02）≠ 看的月份（2026-12），三种月份分得开
  const twoAhead = run('2027-01', 5000, 3000);
  assert.equal(trendNote(twoAhead, '2026-12', 'expense'), '2027 年 1 月才开始记支出');
});

test('trendSummary：图的读屏摘要用实际数字、月份写全（不用「大幅」「略」这类字）；同额取最近的月份', () => {
  const s = run('2025-12', 120000, 0, 548444, 548444, 0, 30000);   // 2025-12..2026-05
  assert.equal(trendSummary(s, 'expense'),
    '每月支出，2025 年 12 月到 2026 年 5 月，最高 2026 年 3 月 RM 5,484.44，最低 2026 年 4 月 RM 0.00');
  assert.equal(trendSummary(run('2026-12', 52800), 'income'), '每月收入，只有 2026 年 12 月，RM 528.00');
  assert.equal(trendSummary(run('2025-03', ...Array(12).fill(0)), 'expense'), '每月支出，2025 年 3 月到 2026 年 2 月都是 RM 0.00');
  assert.equal(trendSummary([], 'income'), '还没有收入记录');
});

test('trendMonthLabel：每个月按钮的读屏句子「2026 年 11 月，支出 RM 1,234.00」（月份写全）', () => {
  assert.equal(trendMonthLabel('2026-11', 'expense', 123400), '2026 年 11 月，支出 RM 1,234.00');
  assert.equal(trendMonthLabel('2026-04', 'income', 0), '2026 年 4 月，收入 RM 0.00');
});

test('drawSteps：进场取样 40 格（41 个点）、easeOutCubic、头尾精确是 0 和 1、递增', () => {
  const st = drawSteps();
  assert.equal(st.length, 41);
  assert.deepEqual(st[0], { t: 0, e: 0 });
  assert.deepEqual(st[40], { t: 1, e: 1 });
  for (let i = 0; i <= 40; i++) {
    assert.ok(near(st[i].t, i / 40), `t[${i}]=${st[i].t}`);
    assert.ok(near(st[i].e, 1 - (1 - i / 40) ** 3), `e[${i}]=${st[i].e}`);
    if (i) assert.ok(st[i].t > st[i - 1].t && st[i].e >= st[i - 1].e, `递增 ${i}`);
  }
  assert.ok(near(st[20].e, 0.875));
  assert.equal(drawSteps(4).length, 5);
});

test('monthEmptyText：分类区的月份空状态字（定稿字「这个月还没有支出记录」，不改）', () => {
  assert.equal(monthEmptyText('expense'), '这个月还没有支出记录');
  assert.equal(monthEmptyText('income'), '这个月还没有收入记录');
});
