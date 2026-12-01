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

test('resolve：正在看别的月份时跨月 → 留在原月份', () => {
  let day = '2026-11-30';
  const vm = createViewMonth({ today: () => day });
  vm.resolve([]);
  vm.set('2026-10', 'home');
  day = '2026-12-01';
  const r = vm.resolve([]);
  assert.equal(r.month, '2026-10');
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
