import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toLocalDateString, todayLocal, monthOf, shiftMonth, shiftDay, formatMonthTitle, formatDay, formatDayHeader, isValidDateString, recordedTime } from '../js/dates.js';

test('晚上 11 点记账仍是当地当天', () => {
  const d = new Date(2026, 10, 20, 23, 30);
  assert.equal(toLocalDateString(d), '2026-11-20');
  assert.equal(todayLocal(new Date(2026, 10, 21, 0, 5)), '2026-11-21');
});
test('monthOf', () => {
  assert.equal(monthOf('2026-11-20'), '2026-11');
});
test('shiftMonth 跨年', () => {
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
});
test('shiftDay：跨月、跨年、闰年二月都对；0 天＝原来那天', () => {
  assert.equal(shiftDay('2026-12-08', 1), '2026-12-09');
  assert.equal(shiftDay('2026-12-01', -1), '2026-11-30');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('2028-03-01', -1), '2028-02-29');
  assert.equal(shiftDay('2026-12-22', -6), '2026-12-16');
  assert.equal(shiftDay('2026-12-22', 0), '2026-12-22');
});
test('isValidDateString', () => {
  assert.ok(isValidDateString('2028-02-29'));
  assert.ok(!isValidDateString('2026-02-29'));
  assert.ok(!isValidDateString('2026-02-30'));
  assert.ok(!isValidDateString('2026-2-3'));
});
test('formatDayHeader', () => {
  assert.equal(formatDayHeader('2026-11-20', '2026-11-20'), '今天');
  assert.equal(formatDayHeader('2026-11-19', '2026-11-20'), '昨天');
  assert.equal(formatDayHeader('2026-11-18', '2026-11-20'), '11 月 18 日 周三');   // 改版 C：加空格（用户 2026-12-02，设计 §5.3）
  assert.equal(formatDayHeader('2025-12-31', '2026-11-20'), '2025 年 12 月 31 日 周三');
  assert.equal(formatMonthTitle('2026-11'), '2026 年 11 月');
});
test('formatDay：一律写日期，今天、昨天也一样（首页列表、记一笔面板；用户 2026-12-22）；不同年才写年份', () => {
  assert.equal(formatDay('2026-12-18', '2026-12-18'), '12 月 18 日 周五');
  assert.equal(formatDay('2026-12-17', '2026-12-18'), '12 月 17 日 周四');
  assert.equal(formatDay('2025-12-31', '2026-01-01'), '2025 年 12 月 31 日 周三');
});

test('formatDayHeader 昨天跨月/跨年', () => {
  assert.equal(formatDayHeader('2026-02-28', '2026-03-01'), '昨天');
  assert.equal(formatDayHeader('2025-12-31', '2026-01-01'), '昨天');
});

test('recordedTime：记的那天＝账的日期（当地时区，跟「今天」同一个）才写时间；一律上午／下午、数字前空一格、分钟两位', () => {
  const at = (...a) => new Date(2026, 11, 25, ...a).toISOString();
  for (const [t, want] of [[at(15, 56), '下午 3:56'], [at(9, 7), '上午 9:07'], [at(0, 5), '上午 12:05'], [at(12, 0), '下午 12:00'], [at(11, 59), '上午 11:59'], [at(23, 59, 59), '下午 11:59']]) {
    assert.equal(recordedTime(t, '2026-12-25'), want);
    assert.equal(recordedTime(t, '2026-12-24'), null, '补记的');
    assert.equal(recordedTime(t, '2026-12-26'), null, '日期写成以后的');
  }
  for (const bad of [undefined, null, '', '乱写']) assert.equal(recordedTime(bad, '2026-12-25'), null);
});
