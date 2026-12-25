// 统计页的图（花钱日历＋每月）的算法：js/spend-chart.js。数字抄自设计的 chart.json（2026-12-25 用户选定）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { summarizeMonth } from '../js/stats.js';
import { monthBars, monthDays, dayLevel, pickDay, wholeRM, fitAmount, chartGeo, barHeights, rollSpot, dayLine, monthLine, dayLabel, barLabel } from '../js/spend-chart.js';

const T = '2026-12-25';
const tx = (occurred_on, rm, kind = 'expense') => ({ kind, amount_minor: Math.round(rm * 100), occurred_on });
// 设计样稿的假账：11 月 20 日开始记、12 月 25 日是今天
const OUT11 = [88.4, 52.6, 134.9, 36.2, 47.5, 61.8, 28.7, 95.3, 118.6, 24.9, 53.4];
const OUT12 = [42.5, 18.9, 0, 126, 64.2, 88.1, 23.4, 12.5, 56, 41.1, 0, 210.3, 96.8, 35, 27.6, 61.4, 18, 74.9, 152, 118.5, 33.2, 47.8, 29.9, 64.85, 86.8];
const d = (m, n) => `2026-${m}-${String(n).padStart(2, '0')}`;
const SAMPLE = [...OUT11.map((v, i) => tx(d(11, 20 + i), v)), ...OUT12.flatMap((v, i) => (v ? [tx(d(12, i + 1), v)] : [])), tx(d(11, 25), 2800, 'income'), tx(d(12, 1), 3000, 'income')];

test('monthDays：每一天的合计、几笔；加起来就是柠檬卡上的数字；还没到的、有没有账分得出来', () => {
  const m = monthDays([...SAMPLE, tx(d(12, 1), 0.5)], '2026-12', 'expense', T);
  assert.equal(m.days.length, 31);
  assert.deepEqual(m.days[0], { date: '2026-12-01', total: 4300, count: 2, any: true, future: false });
  assert.deepEqual(m.days[2], { date: '2026-12-03', total: 0, count: 0, any: false, future: false });
  assert.deepEqual([m.days[24].future, m.days[25].future], [false, true], '今天还不算「还没到」');
  assert.deepEqual([m.total, m.count, m.any], [153025, 24, true]);
  const inc = monthDays(SAMPLE, '2026-12', 'income', T);
  assert.deepEqual([inc.days[0].total, inc.days[1].total, inc.days[1].any, inc.total, inc.count], [300000, 0, true, 300000, 1], '那天只有支出：any 是 true，收入是 0 笔');
  assert.equal(monthDays([], '2027-02', 'expense', T).days.length, 28);
  assert.equal(monthDays([], '2028-02', 'expense', T).days.length, 29);
});

test('平均一天：这个月算到今天、以前的月份算整个月、最早有账那个月从第一笔那天算（不分收支）；没有就 0', () => {
  const avg = (txs, month, kind = 'expense') => monthDays(txs, month, kind, T).avg;
  assert.equal(Math.round(avg(SAMPLE, '2026-12')), 6119, '样稿写 RM 61.19');
  assert.equal(Math.round(avg(SAMPLE, '2026-11')), Math.round(74230 / 11), '11 月 20 日到 30 日');
  assert.equal(avg([tx('2026-09-30', 10), tx('2026-10-04', 310)], '2026-10'), 1000, '整个 10 月 31 天');
  assert.equal(avg([tx('2026-10-11', 5, 'income'), tx('2026-10-22', 210)], '2026-10'), 1000, '第一笔是收入也从那天算：11 日到 31 日');
  assert.equal(avg(SAMPLE, '2026-10'), 0);
  assert.equal(avg([tx(T, 40)], '2026-12'), 4000, '今天才开始记：除以 1 天');
  // 先记好的未来的账：不算进平均（它还没花）
  assert.equal(avg([tx('2026-12-01', 250), tx('2026-12-31', 999)], '2026-12'), 1000);
  assert.equal(avg([tx('2026-12-31', 999)], '2026-12'), 0, '只有先记好的账：还没花，没有平均');
  assert.equal(avg([tx('2026-12-01', 0, 'income'), tx('2026-12-31', 999)], '2026-12'), 0);
  assert.equal(avg([tx('2026-11-01', 1), tx('2027-01-10', 310)], '2027-01'), 1000, '还没到的月份算整个月');
});

test('底色 4 级：照平均一天的 0.5、1、1.6 倍（刚好等于算低的那级）；没有平均就第 2 级', () => {
  assert.deepEqual([1, 5000, 5001, 10000, 10001, 16000, 16001, 999999].map((v) => dayLevel(v, 10000)), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.equal(dayLevel(500, 0), 2);
});

test('monthBars：从第一笔账（不分收支）那个月排到最后；中间没账的是 0；最多 12 个月；一笔都没有只有这个月', () => {
  assert.deepEqual(monthBars(SAMPLE, 'expense', '2026-12'), [{ month: '2026-11', total: 74230, count: 11 }, { month: '2026-12', total: 152975, count: 23 }]);
  assert.deepEqual(monthBars([tx('2026-09-30', 5, 'income'), tx('2026-12-01', 7)], 'expense', '2026-12').map((b) => [b.month, b.total, b.count]), [['2026-09', 0, 0], ['2026-10', 0, 0], ['2026-11', 0, 0], ['2026-12', 700, 1]], '切收支，柱子的位置不动');
  assert.deepEqual(monthBars([], 'expense', '2026-12'), [{ month: '2026-12', total: 0, count: 0 }]);
  const long = monthBars([tx('2024-01-05', 9), tx('2026-12-31', 1)], 'expense', '2026-12');
  assert.deepEqual([long.length, long[0].month, long[11].month], [12, '2026-01', '2026-12']);
  assert.deepEqual(monthBars([tx('2027-02-01', 3)], 'expense', '2027-02'), [{ month: '2027-02', total: 300, count: 1 }]);
});

// 照种子出假账：月底月初、还没到的日子都有
function many(seed, n) {
  let s = seed;
  const r = (k) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor(s / 65536) % k; };
  return Array.from({ length: n }, () => {
    const mo = 1 + r(14);
    const day = [1, 28, 1 + r(28), 1 + r(28)][r(4)];
    const month = mo > 12 ? `2027-${String(mo - 12).padStart(2, '0')}` : `2026-${String(mo).padStart(2, '0')}`;
    return { kind: ['expense', 'expense', 'expense', 'income'][r(4)], amount_minor: 1 + r(32768) * 300, occurred_on: `${month}-${String(day).padStart(2, '0')}` };
  });
}
test('数字对得上：日历每天加起来＝柠檬卡＝「每月」那根（200 份乱排的账，14 个月、收支都比）', () => {
  const months = Array.from({ length: 14 }, (_, i) => (i < 12 ? `2026-${String(i + 1).padStart(2, '0')}` : `2027-0${i - 11}`));
  let compared = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const txs = many(seed, 60);
    for (const kind of ['expense', 'income']) {
      const bars = new Map(monthBars(txs, kind, '2027-02').map((b) => [b.month, b]));
      assert.equal(bars.size, 12);
      for (const month of months) {
        const card = summarizeMonth(txs, month)[kind];
        const m = monthDays(txs, month, kind, T);
        assert.equal(m.days.reduce((a, x) => a + x.total, 0), card, `${seed} ${month} ${kind} 日历`);
        assert.equal(m.total, card);
        assert.equal(m.days.reduce((a, x) => a + x.count, 0), txs.filter((x) => x.kind === kind && x.occurred_on.startsWith(month)).length);
        const bar = bars.get(month);   // 柱子只画最近 12 个月
        if (bar) assert.deepEqual([bar.total, bar.count], [card, m.count], `${seed} ${month} ${kind} 每月`);
        compared += card > 0 ? 1 : 0;
      }
    }
  }
  assert.ok(compared > 3000, `真的比到有账的月份：${compared}`);
});

test('两个时区算出来一样（照账的日期算，不看几点记的）', () => {
  const src = `import { monthBars, monthDays } from ${JSON.stringify(new URL('../js/spend-chart.js', import.meta.url).href)};
    const txs = ${JSON.stringify(many(7, 80))};
    console.log(JSON.stringify([monthBars(txs, 'expense', '2027-02'), ...['2026-01', '2026-03', '2026-11', '2026-12', '2027-02'].map((m) => monthDays(txs, m, 'expense', '${T}'))]));`;
  const run = (TZ) => execFileSync(process.execPath, ['--input-type=module', '-e', src], { env: { ...process.env, TZ }, encoding: 'utf8' });
  const kl = run('Asia/Kuala_Lumpur');
  assert.ok(kl.length > 500);
  for (const z of ['America/New_York', 'Pacific/Kiritimati', 'UTC']) assert.equal(run(z), kl, z);
});

test('pickDay：进来、换月份——这个月选今天（没账也选），别的月份选最后有账的那天；整个月没账就不选', () => {
  const pick = (txs, month, kind, keep = null) => pickDay(monthDays(txs, month, kind, T), { month, today: T, kind, keep });
  assert.equal(pick(SAMPLE, '2026-12', 'expense'), T);
  assert.equal(pick([], '2026-12', 'expense'), T, '这个月还没记第一笔');
  assert.equal(pick(SAMPLE, '2026-11', 'expense'), '2026-11-30');
  assert.equal(pick([...SAMPLE, tx('2026-10-08', 9), tx('2026-10-20', 9, 'income')], '2026-10', 'expense'), '2026-10-20', '最后有账的那天（不分收支）');
  assert.equal(pick(SAMPLE, '2026-10', 'expense'), null);
  assert.equal(pick(SAMPLE, '2026-11', 'income'), '2026-11-25', '看收入换月份：跳到最后有收入的那天');
  assert.equal(pick(SAMPLE, '2026-12', 'income'), '2026-12-01');
  assert.equal(pick([tx('2026-12-09', 5)], '2026-12', 'income'), T, '这个月没有收入：留在今天');
  assert.equal(pick([tx('2026-10-09', 5)], '2026-10', 'income'), '2026-10-09');
});

test('pickDay：换支出收入——那天有这一种就不动；没有就跳到这个月最后有的；整个月都没有就留在原来那天', () => {
  const txs = [...SAMPLE, tx('2026-12-15', 40, 'income')];
  const pick = (kind, keep, all = txs) => pickDay(monthDays(all, '2026-12', kind, T), { month: '2026-12', today: T, kind, keep });
  assert.equal(pick('income', '2026-12-15'), '2026-12-15');
  assert.equal(pick('income', '2026-12-01'), '2026-12-01', '不是最后一天，但有就不动');
  assert.equal(pick('income', T), '2026-12-15');
  assert.equal(pick('expense', '2026-12-03'), T, '12 月 3 日没有支出 → 最后有支出的 25 日');
  assert.equal(pick('income', '2026-12-09', [tx('2026-12-09', 5)]), '2026-12-09');
  assert.equal(pick('income', '2026-12-04', []), '2026-12-04', '空的月份点过的那天');
});

test('格子里的金额：四舍五入到整数、有逗号；不到 RM 1 写「<1」；放不下先缩小，再写「万」，还不行就不写', () => {
  assert.deepEqual([1, 99, 100, 149, 150, 8680, 123450, 99999950, 9999999999].map(wholeRM), ['<1', '<1', '1', '1', '2', '87', '1,235', '1,000,000', '100,000,000']);
  // 一格 48 宽（440 的手机）
  assert.deepEqual(fitAmount(8680, 48, 13.5), { text: '87', size: 13.5 });
  assert.deepEqual(fitAmount(123400, 48, 13.5), { text: '1,234', size: 13.5 });
  const big = fitAmount(1234500, 48, 13.5);
  assert.equal(big.text, '12,345');
  assert.ok(big.size >= 11 && big.size <= 13.5);
  // 30.9 宽（320 的手机）
  const four = fitAmount(123400, 30.9, 13.5);
  assert.equal(four.text, '1,234');
  assert.ok(four.size >= 11 && four.size < 12);
  assert.equal(fitAmount(1234500, 30.9, 13.5).text, '1.2万');
  assert.equal(fitAmount(2000000, 30.9, 13.5).text, '2万', '没有小数就不写 .0');
  assert.equal(fitAmount(12345600, 30.9, 13.5).text, '12万');
  assert.equal(fitAmount(12345600, 42.6, 13.5).text, '12.3万');
  assert.equal(fitAmount(123456700, 30.9, 13.5).text, '123万');
  assert.equal(fitAmount(9999999999, 30.9, 13.5), null, '只留颜色');
  assert.equal(fitAmount(9999999999, 48, 13.5).text, '10000万');
  assert.equal(fitAmount(123400, 20, 13.5), null, '不到一万的不写「0.1万」');
  for (let w = 25; w <= 90; w += 1) for (const v of [50, 900, 99900, 999900, 9999900, 99999900, 999999900]) { const f = fitAmount(v, w, 17.5); if (f) assert.ok(f.size >= 11 && f.size <= 17.5, `${w} ${v}`); }
});

test('金额放得下时左右各留 1px，不顶到格子的边；四位数在最窄的手机照样写得出来（缩到 11）', () => {
  for (const [v, digits] of [[12600, 1.95], [99900, 1.95], [8700, 1.3]]) {
    const f = fitAmount(v, 30.86, 17.55);
    assert.ok(f.size * digits <= 28.87, `${f.text} ${f.size}`);
    assert.ok(f.size > 13.5, '够大');
  }
  assert.deepEqual(fitAmount(123400, 30.86, 17.55), { text: '1,234', size: 11 });
  assert.equal(fitAmount(8700, 30.86, 13.5).size, 13.5, '放得下就不缩');
});

test('小圆扣：平常照设计（右边界左 4）；手机窄、字大时往右让开，不压到几号，最多坐在两格中间', () => {
  assert.equal(chartGeo(372, 17, 5, 6).botX, 44);
  for (const [w, root] of [[334, 17], [307, 17], [252, 17], [372, 22], [334, 53]]) {
    const g = chartGeo(w, root, 5, 6);
    assert.ok(g.botX - 11 >= g.cw / 2 + 6.5 * g.k || g.botX === g.cw + 3, `${w} ${root} ${g.botX}`);   // 几号两位数 13 宽
    assert.ok(g.botX >= g.cw - 4 && g.botX <= g.cw + 3);
  }
  assert.ok(chartGeo(252, 17, 5, 6).botX < 216 / 7 + 3, '最窄、平常的字：让得开，不用坐到中间');
  assert.equal(chartGeo(252, 53, 5, 6).botX, 216 / 7 + 3);
});

test('大小：440 宽、平常的字，跟设计的数字一样；窄的手机照宽度缩；字大最多放大 1.3 倍', () => {
  const g = chartGeo(372, 17, 5, 6);
  assert.deepEqual([g.cw, g.ch, g.colStep, g.rowStep, g.dayH, g.monthH, g.pill, g.pillH, g.inner, g.many], [48, 43, 54, 48, 26 + 5 * 48, 266, 48, 206, 372, false]);
  assert.ok(Math.abs(g.step - 63.6) < 1e-9);
  assert.equal(g.gridY, 31);
  assert.deepEqual([4, 6].map((r) => chartGeo(372, 17, r, 6).dayH), [218, 314]);
  const year = chartGeo(372, 17, 5, 12);
  assert.deepEqual([year.many, year.step, year.pill, year.inner], [true, 58, 48, 54 + 58 * 11]);
  const slim = chartGeo(252, 17, 5, 6);
  assert.ok(Math.abs(slim.cw - 216 / 7) < 1e-9);
  assert.equal(slim.pill, 35);
  assert.ok(Math.abs(slim.center(5) + slim.pill / 2 + 3 - 252) < 1e-9, '第 6 根刚好到右边');
  assert.ok(slim.step >= slim.pill + 6, '柱子之间有缝');
  assert.deepEqual([14, 17, 20, 53].map((r) => Math.round(chartGeo(372, r, 5, 6).k * 1000) / 1000), [1, 1, 1.176, 1.3]);
  const big = chartGeo(372, 53, 5, 6);
  assert.ok(big.ch > 55 && big.ch < 56.5 && big.dayH > g.dayH && big.monthH > g.monthH);
});

test('月份的字：平常 13；字大跟着放大，但手机窄、柱子挤的时候要放得进自己那格', () => {
  assert.equal(chartGeo(372, 17, 5, 6).label, 13);
  assert.ok(Math.abs(chartGeo(372, 53, 5, 6).label - 16.9) < 1e-9);
  const slim = chartGeo(252, 53, 5, 6);
  assert.ok(slim.label * 2.6 <= slim.step - 4 + 1e-9 && slim.label > 13);
});

test('滑到哪：选中的那根看得到就不动；在左边（或被淡掉的那 34 里）、右边画面外才滑；没有选中的就停着', () => {
  const g = chartGeo(372, 17, 5, 12);   // 整排 692，最多滑 320
  assert.equal(rollSpot(g, 11, 372, Infinity), 320, '一打开：最右边');
  assert.equal(rollSpot(g, 6, 372, 320), 58 * 6 - 34, '被淡掉的也算看不清楚');
  assert.equal(rollSpot(g, 7, 372, 320), 320);
  assert.equal(rollSpot(g, 0, 372, 320), 0);
  assert.equal(rollSpot(g, 11, 372, 0), 320);
  assert.equal(rollSpot(g, 6, 372, 0), 58 * 6 + 54 - 372);
  assert.equal(rollSpot(g, 5, 372, 0), 0);
  assert.equal(rollSpot(g, -1, 372, 100), 100);
  assert.equal(rollSpot(chartGeo(372, 17, 5, 6), 3, 372, Infinity), 0, '不用滑的');
});

test('柱子多高：最多的那个月是满的；最矮一颗圆扣；没账是 0，但选中的那根要放得下圆扣；全部是 0 不会除以 0', () => {
  const bars = (...t) => t.map((total, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, total }));
  assert.deepEqual(barHeights(bars(1000, 500, 1, 0, 0), '2026-05', { pill: 48, pillH: 206 }), [206, 103, 48, 0, 48]);
  assert.deepEqual(barHeights(bars(0, 0), '2026-01', { pill: 35, pillH: 206 }), [35, 0]);
});

test('上面的字：哪天、几笔；没有记账／没有支出／没有收入；每月那种', () => {
  const day = (over) => ({ date: T, total: 0, count: 0, any: false, future: false, ...over });
  assert.equal(dayLine(day({ count: 3, any: true }), 'expense', T), '12 月 25 日 周五 · 3 笔');
  assert.equal(dayLine(day({}), 'expense', T), '12 月 25 日 周五 · 没有记账');
  assert.equal(dayLine(day({ any: true }), 'expense', T), '12 月 25 日 周五 · 没有支出');
  assert.equal(dayLine(day({ any: true }), 'income', T), '12 月 25 日 周五 · 没有收入');
  assert.equal(dayLine(day({ date: '2025-03-01', count: 1, any: true }), 'income', T), '2025 年 3 月 1 日 周六 · 1 笔', '跨年照 App 写年份');
  assert.equal(monthLine({ count: 56, any: true }, '2026-12', 'expense'), '12 月 · 56 笔');
  assert.equal(monthLine({ count: 0, any: false }, '2026-03', 'expense'), '3 月没有记账');
  assert.equal(monthLine({ count: 0, any: true }, '2026-03', 'expense'), '3 月没有支出');
  assert.equal(monthLine({ count: 0, any: true }, '2026-03', 'income'), '3 月没有收入');
});

test('读屏：每格、每根怎么念；金额照 App 念「RM」；跨年写年份', () => {
  assert.equal(dayLabel({ date: T, total: 8680, count: 3, any: true, future: false }, 'expense', T), '12 月 25 日，支出 RM 86.80，3 笔');
  assert.equal(dayLabel({ date: '2026-12-03', total: 0, count: 0, any: false, future: false }, 'expense', T), '12 月 3 日，没有记账');
  assert.equal(dayLabel({ date: '2026-12-03', total: 0, count: 0, any: true, future: false }, 'expense', T), '12 月 3 日，没有支出');
  assert.equal(dayLabel({ date: '2026-12-30', total: 0, count: 0, any: false, future: true }, 'income', T), '12 月 30 日，还没到');
  assert.equal(dayLabel({ date: '2025-12-01', total: 300000, count: 1, any: true, future: false }, 'income', T), '2025 年 12 月 1 日，收入 RM 3,000.00，1 笔');
  assert.equal(barLabel({ month: '2026-12', total: 152975 }, 'expense', T), '12 月，支出 RM 1,529.75');
  assert.equal(barLabel({ month: '2025-12', total: 0 }, 'income', T), '2025 年 12 月，收入 RM 0.00');
  assert.equal(barLabel({ month: '2027-01', next: true }, 'income', T), '2027 年 1 月，还没到');
});
