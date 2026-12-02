// 首页结余卡圆环的纯函数（改版 C §5.4、§6.3）：ringView、ringAnimMode、ringAngles、ringFrames
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ringView, ringAnimMode, ringAngles, ringFrames, meterText } from '../js/ui/ring.js';
import { meterText as homeMeterText } from '../js/ui/home.js';

test('ringView 一般：formatPercent、已花、读屏沿用 meterText', () => {
  assert.deepEqual(ringView(300000, 100000, false), { mode: 'ratio', fill: 1 / 3, big: '33%', small: '已花', label: '已花掉收入的 33%' });
  assert.equal(ringView(100000, 99999, false).big, '99%');   // 沿用 formatPercent，不显示 100%
  assert.equal(ringView(100000, 100000, false).big, '100%');
  assert.equal(ringView(100000, 0, false).big, '0%');
});

test('ringView 一般：读屏跟画面同一个字串（99.999% 念 99%、<1% 念「不到 1%」，用户 2026-12-02 同意）', () => {
  assert.equal(ringView(100000, 99999, false).label, '已花掉收入的 99%');
  const tiny = ringView(10000000, 1, false);
  assert.equal(tiny.big, '<1%');
  assert.equal(tiny.label, '已花掉收入的不到 1%');
  assert.equal(ringView(100000, 100000, false).label, '已花掉收入的 100%');
  assert.equal(ringView(100000, 0, false).label, '已花掉收入的 0%');
});

test('ringView 一般：fill 是实际比例（不四舍五入），满 100% 时是 1', () => {
  assert.equal(ringView(100000, 99999, false).fill, 0.99999);
  assert.equal(ringView(100000, 100000, false).fill, 1);
  assert.equal(ringView(100000, 0, false).fill, 0);
  assert.equal(ringView(100000, 100000, false).mode, 'ratio', '刚好花完不算超支');
});

test('ringView 超支：实际百分比、最少 101%、超过 999% 写 999%+', () => {
  assert.deepEqual(ringView(100000, 107000, false), { mode: 'over', fill: 1, big: '107%', small: '超支', label: '支出已超过收入' });
  assert.equal(ringView(100000, 100001, false).big, '101%');
  assert.equal(ringView(100, 500000, false).big, '999%+');
});

test('ringView 超支：999% 的边界（整数先乘再除再四舍五入）', () => {
  assert.equal(ringView(100000, 999000, false).big, '999%');
  assert.equal(ringView(100000, 999499, false).big, '999%');   // 999.499 → 999
  assert.equal(ringView(100000, 999500, false).big, '999%+');  // 999.5 → 1000
});

test('ringView 收入 0（含整个月没记账）：空圈、—、还没收入', () => {
  for (const exp of [0, 180897]) assert.deepEqual(ringView(0, exp, false, '11 月'), { mode: 'zero', fill: 0, big: '—', small: '还没收入', label: '11 月还没有收入' });
  assert.equal(ringView(0, 0, false).label, '本月还没有收入', 'word 默认「本月」');
});

test('ringView 隐藏：一般／超支／收入 0 完全一样、不带任何数字', () => {
  const a = ringView(300000, 100000, true), b = ringView(100000, 107000, true), c = ringView(0, 5000, true);
  assert.deepEqual(a, b); assert.deepEqual(a, c);
  assert.deepEqual(a, { mode: 'hidden', fill: 0, big: '••%', small: '已花', label: '花费比例已隐藏' });
  assert.deepEqual(ringView(0, 5000, true, '11 月'), a, '别的月份也一样');
});

test('ringAnimMode', () => {
  const r = (fill, mode = 'ratio') => ({ mode, fill });
  const base = { first: false, moved: false, hidden: false };
  assert.equal(ringAnimMode({ ...base, first: true, reason: 'data', prev: null, next: r(.3) }), 'from0');
  assert.equal(ringAnimMode({ ...base, reason: 'enter', prev: r(.3), next: r(.3) }), 'from0');
  assert.equal(ringAnimMode({ ...base, reason: 'month', prev: r(.3), next: r(.5) }), 'from0');
  // 存好后跳月、被上限拉回、撤销后跳月：reason 是 'data' 但月份变了 → 从 0（审核 P2）
  assert.equal(ringAnimMode({ ...base, moved: true, reason: 'data', prev: r(.3), next: r(.5) }), 'from0');
  assert.equal(ringAnimMode({ ...base, reason: 'data', prev: r(.3), next: r(.5) }), 'fromOld');
  assert.equal(ringAnimMode({ ...base, reason: 'data', prev: r(.3), next: r(.3) }), 'none');
  assert.equal(ringAnimMode({ ...base, reason: 'data', prev: r(.3), next: r(1, 'over') }), 'fromOld');
  assert.equal(ringAnimMode({ ...base, hidden: true, reason: 'data', prev: r(.3), next: r(0, 'hidden') }), 'none');
  assert.equal(ringAnimMode({ ...base, reason: 'wake', prev: r(.3), next: r(.5) }), 'none');
  assert.equal(ringAnimMode({ ...base, reason: 'more', prev: r(.3), next: r(.3) }), 'none');
});

test('ringAnimMode 规则顺序：隐藏最优先，连第一次画、换月份、进页面都不动', () => {
  const r = (fill, mode = 'ratio') => ({ mode, fill });
  const hid = { first: false, moved: false, hidden: true, prev: r(0, 'hidden'), next: r(0, 'hidden') };
  assert.equal(ringAnimMode({ ...hid, first: true, reason: 'data', prev: null }), 'none');
  assert.equal(ringAnimMode({ ...hid, moved: true, reason: 'data' }), 'none');
  assert.equal(ringAnimMode({ ...hid, reason: 'enter' }), 'none');
  assert.equal(ringAnimMode({ ...hid, reason: 'month' }), 'none');
});

test('ringAnimMode 规则顺序：月份变了就从 0 转，比例没变、背景回来、载入更多也一样', () => {
  const r = (fill, mode = 'ratio') => ({ mode, fill });
  const base = { first: false, moved: false, hidden: false };
  assert.equal(ringAnimMode({ ...base, moved: true, reason: 'data', prev: r(.3), next: r(.3) }), 'from0');
  assert.equal(ringAnimMode({ ...base, reason: 'month', prev: r(.3), next: r(.3) }), 'from0');
  assert.equal(ringAnimMode({ ...base, moved: true, reason: 'wake', prev: r(.3), next: r(.5) }), 'from0');
  assert.equal(ringAnimMode({ ...base, first: true, reason: 'more', prev: null, next: r(.5) }), 'from0');
});

test('ringAnimMode 资料变动：mode 与 fill 都没变才不动', () => {
  const r = (fill, mode = 'ratio') => ({ mode, fill });
  const base = { first: false, moved: false, hidden: false, reason: 'data' };
  assert.equal(ringAnimMode({ ...base, prev: r(1), next: r(1, 'over') }), 'fromOld', '刚好花完 → 超支：fill 都是 1，但 mode 变了');
  assert.equal(ringAnimMode({ ...base, prev: r(0, 'zero'), next: r(0) }), 'fromOld', '收入 0 → 有收入但 0%');
  assert.equal(ringAnimMode({ ...base, prev: r(1, 'over'), next: r(1, 'over') }), 'none');
  assert.equal(ringAnimMode({ ...base, prev: r(0, 'zero'), next: r(0, 'zero') }), 'none');
});

test('ringAngles：一半以内只转右窗；超过一半右窗 180、左窗转剩下的', () => {
  assert.deepEqual(ringAngles(0), { right: 0, left: 0 });
  assert.deepEqual(ringAngles(0.25), { right: 90, left: 0 });
  assert.deepEqual(ringAngles(0.75), { right: 180, left: 90 });
  assert.deepEqual(ringAngles(1), { right: 180, left: 180 });
  assert.deepEqual(ringAngles(0.5), { right: 180, left: 0 });
});

test('ringFrames：41 格、头尾精确、单调、easeOutQuart 前段快', () => {
  for (const [from, to] of [[0, 1], [0.2, 0.9], [0.7, 0.1], [0.3, 0.3]]) {
    const f = ringFrames(from, to);
    assert.equal(f.length, 41, `${from}→${to} 长度`);
    assert.equal(f[0], from, `${from}→${to} 头`);
    assert.equal(f[40], to, `${from}→${to} 尾`);   // 0.2→0.9、0.7→0.1 用 from+(to−from) 算会差一点点
    const dir = Math.sign(to - from);
    for (let i = 1; i < f.length; i++) assert.ok((f[i] - f[i - 1]) * dir >= 0, `${from}→${to} 第 ${i} 格不单调`);
    if (dir > 0) assert.ok(f[10] > from + (to - from) * 0.6, `${from}→${to} 前四分之一时间要走超过六成`);
    if (dir < 0) assert.ok(f[10] < from + (to - from) * 0.6, `${from}→${to} 前四分之一时间要走超过六成`);
  }
  assert.equal(ringFrames(0, 1)[20], 0.9375, 'easeOutQuart(0.5) = 1 − 0.5⁴');
});

test('ringFrames：可以指定格数 n（长度 n+1）', () => {
  const f = ringFrames(0, 1, 4);
  assert.equal(f.length, 5);
  assert.equal(f[0], 0);
  assert.equal(f[4], 1);
  assert.equal(f[2], 0.9375);
});

test('meterText 搬进 ring.js，home.js 照样转出同一个函数', () => {
  assert.equal(homeMeterText, meterText);
  assert.equal(meterText({ state: 'ratio', pct: 68 }), '已花掉收入的 68%');
});
