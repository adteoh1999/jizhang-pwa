// 首页与统计页共用的「正在看的月份」（用户 2026-12-01 选 A：连动）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latestMonth, createViewMonth } from '../js/view-month.js';

test('latestMonth：floor 与所有记录月份取最大', () => {
  assert.equal(latestMonth([], '2026-12'), '2026-12');
  assert.equal(latestMonth([{ occurred_on: '2027-01-05' }, { occurred_on: '2026-11-30' }], '2026-12'), '2027-01');
  assert.equal(latestMonth([{ occurred_on: '2026-11-30' }], '2026-12'), '2026-12');
});

test('resolve：打开时默认本月', () => {
  const vm = createViewMonth({ today: () => '2026-12-01' });
  assert.deepEqual(vm.resolve([]), { month: '2026-12', cur: '2026-12', max: '2026-12' });
  assert.equal(vm.get(), '2026-12');
});

test('resolve：正在看本月时跨月 → 跟到新的本月', () => {
  let day = '2026-11-30';
  const vm = createViewMonth({ today: () => day });
  assert.equal(vm.resolve([]).month, '2026-11');
  day = '2026-12-01';
  assert.deepEqual(vm.resolve([]), { month: '2026-12', cur: '2026-12', max: '2026-12' });
});

// 用户 2026-12-22 改（首页只显示一天）：原本「正在看别的月份就留在原月份」→ 隔天一律回今天、这个月
test('resolve：正在看别的月份时跨月 → 回到新的本月', () => {
  let day = '2026-11-30';
  const vm = createViewMonth({ today: () => day });
  vm.resolve([]);
  vm.set('2026-10', 'home');
  day = '2026-12-01';
  const r = vm.resolve([]);
  assert.equal(r.month, '2026-12');
  assert.equal(r.cur, '2026-12');
});

test('resolve：超过上限就拉回（未来月份的记录被删掉）', () => {
  const vm = createViewMonth({ today: () => '2026-12-01' });
  vm.set('2027-01', 'home');
  assert.deepEqual(vm.resolve([{ occurred_on: '2027-01-02' }]), { month: '2027-01', cur: '2026-12', max: '2027-01' });
  assert.deepEqual(vm.resolve([]), { month: '2026-12', cur: '2026-12', max: '2026-12' });
  assert.equal(vm.get(), '2026-12');
});

test('set：通知所有订阅者（带来源）；同一个月份不通知；取消订阅后收不到', () => {
  const vm = createViewMonth({ today: () => '2026-12-01' });
  const a = [];
  const b = [];
  const offA = vm.subscribe((m, src) => a.push([m, src]));
  vm.subscribe((m, src) => b.push([m, src]));
  vm.set('2026-11', 'home');
  assert.deepEqual(a, [['2026-11', 'home']]);
  assert.deepEqual(b, [['2026-11', 'home']]);
  vm.set('2026-11', 'stats');
  assert.equal(a.length, 1, '同一个月份不通知');
  offA();
  vm.set('2026-10', 'stats');
  assert.equal(a.length, 1, '取消订阅后收不到');
  assert.deepEqual(b[1], ['2026-10', 'stats']);
  assert.equal(vm.get(), '2026-10');
});

test('resolve：跨月跟随或被上限拉回都不通知订阅者（各页自己 render 时都会 resolve；审核 Minor 6）', () => {
  let day = '2026-11-30';
  const vm = createViewMonth({ today: () => day });
  const got = [];
  vm.subscribe((m, src) => got.push([m, src]));
  vm.resolve([]);
  day = '2026-12-01';
  assert.equal(vm.resolve([]).month, '2026-12');
  vm.set('2027-01', 'home');
  got.length = 0;
  assert.equal(vm.resolve([]).month, '2026-12', '拉回');
  assert.deepEqual(got, []);
});

// ---------- 正在看的那一天（用户 2026-12-22：首页列表只显示一天） ----------
const tx = (occurred_on) => ({ occurred_on });
const vmAt = (day, txs = []) => {
  const now = { day };
  const vm = createViewMonth({ today: () => now.day });
  vm.resolve(txs);
  return { vm, now };
};

test('那一天：打开就是今天（今天没记账、这个月有未来的账也一样）', () => {
  assert.equal(vmAt('2026-12-22').vm.getDay(), '2026-12-22');
  assert.equal(vmAt('2026-12-22', [tx('2026-12-08'), tx('2026-12-28')]).vm.getDay(), '2026-12-22');
});

test('那一天：换到别的月份 → 那个月最后有记账的那天（未来的月份一样）；换回这个月 → 今天', () => {
  const txs = [tx('2026-11-03'), tx('2026-11-28'), tx('2026-11-15'), tx('2026-12-02'), tx('2027-01-05')];
  const { vm } = vmAt('2026-12-22', txs);
  for (const [month, src, want] of [['2026-11', 'home', '2026-11-28'], ['2027-01', 'stats', '2027-01-05'], ['2026-12', 'stats', '2026-12-22']]) {
    vm.set(month, src);
    vm.resolve(txs);
    assert.equal(vm.getDay(), want, month);
  }
});

test('那一天：整个月没账 → null；之后同步进来那个月的账 → 最后有记账的那天', () => {
  const { vm } = vmAt('2026-12-22');
  vm.set('2026-10', 'home');
  vm.resolve([]);
  assert.equal(vm.getDay(), null);
  vm.resolve([tx('2026-10-09'), tx('2026-10-20')]);
  assert.equal(vm.getDay(), '2026-10-20');
});

test('setDay：同一个月只换日子、不通知；别的月份连月份一起换、通知一次（通知时日子已经是新的）', () => {
  const txs = [tx('2026-11-03'), tx('2026-11-28')];
  const { vm } = vmAt('2026-12-01', txs);
  const got = [];
  vm.subscribe((m, src) => got.push([m, src, vm.getDay()]));
  vm.setDay('2026-11-30', 'home');
  assert.deepEqual(got, [['2026-11', 'home', '2026-11-30']]);
  assert.equal(vm.resolve(txs).month, '2026-11');
  assert.equal(vm.getDay(), '2026-11-30', '选的那天没记账也照样是那天，不跳去 28 日');
  vm.setDay('2026-11-03', 'home');
  assert.equal(got.length, 1, '同一个月不通知');
  assert.equal(vm.getDay(), '2026-11-03');
});

test('那一天：看着的时候那天的账删光、别天多了账 → 不动', () => {
  const { vm } = vmAt('2026-12-22', [tx('2026-11-08'), tx('2026-11-20')]);
  vm.setDay('2026-11-08', 'home');
  vm.resolve([tx('2026-11-20')]);
  assert.equal(vm.getDay(), '2026-11-08');
  vm.set('2026-11', 'stats');
  vm.resolve([tx('2026-11-20'), tx('2026-11-25')]);
  assert.equal(vm.getDay(), '2026-11-08', '同一个月份再设一次不算换月');
});

test('那一天：日期变了 → 一律回今天、这个月（同一个月里过夜、跨月、本来停在别的月份）', () => {
  for (const [from, picked, to] of [['2026-12-22', '2026-12-08', '2026-12-23'], ['2026-12-22', '2026-12-22', '2026-12-23'], ['2026-12-31', '2026-12-31', '2027-01-01'], ['2026-12-22', '2026-11-08', '2026-12-23']]) {
    const { vm, now } = vmAt(from);
    vm.setDay(picked, 'home');
    now.day = to;
    assert.equal(vm.resolve([tx('2026-12-08'), tx('2026-11-08')]).month, to.slice(0, 7), `${picked} → ${to}`);
    assert.equal(vm.getDay(), to);
  }
});

test('那一天：月份被上限拉回 → 跟着回今天', () => {
  const { vm } = vmAt('2026-12-22', [tx('2027-01-05')]);
  vm.setDay('2027-01-05', 'home');
  vm.resolve([]);
  assert.equal(vm.getDay(), '2026-12-22');
});

test('App 一直开着过了午夜，还没重画就按 ‹ 或点一天 → 照按的走，不会被「日期变了回今天」吃掉', () => {
  const txs = [tx('2026-11-20')];
  for (const [act, want] of [[(vm) => vm.set('2026-11', 'home'), '2026-11-20'], [(vm) => vm.setDay('2026-12-08', 'home'), '2026-12-08'], [(vm) => vm.setDay('2026-11-03', 'home'), '2026-11-03']]) {
    const { vm, now } = vmAt('2026-12-22', txs);
    now.day = '2026-12-23';
    act(vm);
    assert.equal(vm.resolve(txs).month, want.slice(0, 7));
    assert.equal(vm.getDay(), want);
  }
});

// 用户 2026-12-25：统计页的图离开超过 10 分钟再回来，也回每天、今天（跟首页同一个时机）
test('toToday：回今天、这个月；本来就在这个月、这一天也一定通知，第三个参数是 true（set、setDay 的通知没有）', () => {
  const txs = [tx('2026-11-28'), tx('2026-12-08')];
  const { vm, now } = vmAt('2026-12-22', txs);
  const got = [];
  vm.subscribe((...a) => got.push([...a, vm.getDay()]));
  vm.toToday('home');
  assert.deepEqual(got.pop(), ['2026-12', 'home', true, '2026-12-22']);
  vm.set('2026-11', 'home');
  assert.ok(!got.pop()[2], '翻月份不是回今天');
  vm.toToday('home');
  assert.deepEqual(got.pop(), ['2026-12', 'home', true, '2026-12-22']);
  vm.setDay('2026-12-08', 'home');
  now.day = '2027-01-02';
  vm.toToday('home');
  assert.deepEqual(got.pop(), ['2027-01', 'home', true, '2027-01-02'], '隔天回来：新的今天');
  assert.equal(vm.resolve(txs).month, '2027-01');
});

test('在看 8 日再翻月份、翻回来 → 今天', () => {
  const txs = [tx('2026-11-28'), tx('2026-12-08')];
  const { vm } = vmAt('2026-12-22', txs);
  vm.setDay('2026-12-08', 'home');
  vm.set('2026-11', 'home');
  vm.resolve(txs);
  vm.set('2026-12', 'home');
  vm.resolve(txs);
  assert.equal(vm.getDay(), '2026-12-22');
});
