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

// ---------- 自己点过的那天（「记一笔」的日期用它；没有就用按下那一刻的今天。用户 2026-12-22：不能记错天） ----------
test('getPicked：打开、翻月份、跳去刚存的那天都不算自己点的 → null；点了别的日子才是那天；点回今天 → null', () => {
  const txs = [tx('2026-11-28'), tx('2026-12-08')];
  const { vm } = vmAt('2026-12-22', txs);
  assert.equal(vm.getPicked(), null);
  vm.set('2026-11', 'home');
  vm.resolve(txs);
  assert.deepEqual([vm.getDay(), vm.getPicked()], ['2026-11-28', null], '翻到 11 月：在看 28 日，但不是自己点的');
  vm.setDay('2026-11-28', 'home', true);
  assert.equal(vm.getPicked(), '2026-11-28', '再点一下那格就算');
  vm.setDay('2026-12-08', 'home', true);
  vm.resolve(txs);
  assert.equal(vm.getPicked(), '2026-12-08', '点别的月份的日子');
  vm.setDay('2026-12-08', 'home');
  assert.equal(vm.getPicked(), '2026-12-08', '存在同一天：接着补记还是这天');
  vm.setDay('2026-12-13', 'home');
  assert.equal(vm.getPicked(), null, '跳去刚存的那天');
  vm.setDay('2026-12-08', 'home', true);
  vm.setDay('2026-12-22', 'home', true);
  assert.equal(vm.getPicked(), null, '点回今天');
});

test('点了 8 日再翻月份、翻回来 → 今天，也不再算点过', () => {
  const txs = [tx('2026-11-28'), tx('2026-12-08')];
  const { vm } = vmAt('2026-12-22', txs);
  vm.setDay('2026-12-08', 'home', true);
  vm.set('2026-11', 'home');
  vm.resolve(txs);
  vm.set('2026-12', 'home');
  vm.resolve(txs);
  assert.deepEqual([vm.getDay(), vm.getPicked()], ['2026-12-22', null]);
});

test('点了 8 日，App 开着过了午夜：还没重画就按「记一笔」→ 还是 8 日（画面上看到的就是它）；重画之后回今天、不再算点过', () => {
  const { vm, now } = vmAt('2026-12-22');
  vm.setDay('2026-12-08', 'home', true);
  now.day = '2026-12-23';
  assert.equal(vm.getPicked(), '2026-12-08');
  vm.resolve([]);
  assert.deepEqual([vm.getDay(), vm.getPicked()], ['2026-12-23', null]);
});
