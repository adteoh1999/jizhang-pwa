// Task 21：服务器复本 supabase/functions/_shared/card-periods.ts（card-remind 用）跟 App 逐一比对，结果要完全相同。
// App 那边：js/card-periods.js（todayMY、dueDateOf、firstPeriod、nextPeriod、prevPeriod、cardState）、
// js/cards.js 的 typeText、cardLabel、js/ui/cards-view.js 的 nameWith、dayText。复本「逻辑逐行相同，只加型别标注与 cp 前缀」。
// 矩阵：规则 × 开始日 × 已还到 × 今天（含月底、闰年、跨年、到期日当天已还、两条 paid 同时成立、提早还多期、
// cur 是 null 且已提早还第一期），涵盖情况另外数给你看（不是只看总数）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as A from '../js/card-periods.js';
import { cardLabel, typeText } from '../js/cards.js';
import { nameWith, dayText } from '../js/ui/cards-view.js';
import * as S from '../supabase/functions/_shared/card-periods.ts';
import { SHARED_IMPORT_FORBIDDEN } from '../scripts/build-functions.mjs';

const SRC = readFileSync(new URL('../supabase/functions/_shared/card-periods.ts', import.meta.url), 'utf8');
const TOP = /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm;

const pad = (n, w = 2) => String(n).padStart(w, '0');
const MONTHLY = (d) => ({ due_kind: 'monthly', due_month: null, due_day: d });
const YEARLY = (m, d) => ({ due_kind: 'yearly', due_month: m, due_day: d });
const NONE = { due_kind: 'none', due_month: null, due_day: null };
const RULES = [
  ...[1, 5, 15, 28, 29, 30, 31].map(MONTHLY),
  ...[[1, 1], [2, 28], [2, 29], [3, 8], [4, 30], [12, 5], [12, 31]].map(([m, d]) => YEARLY(m, d)),
];
const ruleText = (r) => (r.due_kind === 'monthly' ? `每月 ${r.due_day}` : r.due_kind === 'yearly' ? `每年 ${r.due_month}/${r.due_day}` : '没设');
// 今天：月底、闰年 2/29 前后、跨年、平常日子
const TODAYS = ['2026-11-30', '2026-12-02', '2026-12-05', '2026-12-31', '2027-01-01', '2027-01-02', '2027-02-28',
  '2027-03-01', '2027-12-29', '2028-02-28', '2028-02-29', '2028-03-01'];
// 开始日：很早、跟今天同一天前后、未来（第一期还没到）、月底、闰日
const STARTS = ['2025-06-15', '2026-12-05', '2026-12-31', '2027-01-01', '2027-02-28', '2027-12-15', '2028-02-29'];

// 包含 today 的那一期（App 的 periodOfDate 没 export，这里照规则自己取）
const periodOf = (rule, date) => (rule.due_kind === 'monthly' ? date.slice(0, 7) : date.slice(0, 4));
const shift = (rule, p, k) => {
  let q = p;
  for (let i = 0; i < Math.abs(k); i++) q = k > 0 ? A.nextPeriod(rule, q) : A.prevPeriod(rule, q);
  return q;
};
// 已还到：今天那期前后各 3 期、空字串、格式对不上（每月用 'YYYY'、每年用 'YYYY-MM'）、13 月、null
const paidList = (rule, today) => {
  const p0 = periodOf(rule, today);
  const near = [-3, -2, -1, 0, 1, 2, 3].map((k) => shift(rule, p0, k));
  const wrong = rule.due_kind === 'monthly' ? today.slice(0, 4) : today.slice(0, 7);
  return [...near, '', wrong, `${today.slice(0, 4)}-13`, null];
};
const validPaid = (rule, p) => (typeof p === 'string' && (rule.due_kind === 'monthly' ? A.PERIOD_MONTH : A.PERIOD_YEAR).test(p) ? p : '');

test('复本的样子：不 import 别档、顶层名字一律 cp／Cp／CP_ 开头、不用本地时间的 getter（护栏）', () => {
  assert.doesNotMatch(SRC, SHARED_IMPORT_FORBIDDEN);
  const names = [...SRC.matchAll(TOP)].map((m) => m[1]);
  assert.ok(names.length >= 15, '应该抓到很多顶层名字：' + names.join(','));
  for (const n of ['cpTodayMY', 'cpDueDateOf', 'cpFirstPeriod', 'cpNextPeriod', 'cpPrevPeriod', 'cpCardState', 'cpCardLabel',
    'cpNameWith', 'cpDayText', 'cpPaidOf', 'cpDayNumber', 'cpTypeText']) assert.ok(names.includes(n), `要有 ${n}`);
  assert.deepEqual(names.filter((n) => !/^(cp|Cp|CP_)/.test(n)), []);
  // 本地时间的 getter（getDate 等）一个都不准；getUTCDate 可以（量法先试：抓得到 .getDate(、不抓 .getUTCDate(）
  const LOCAL = /\.(getFullYear|getMonth|getDate|getDay|getHours|getMinutes|getTimezoneOffset|toLocale\w*|toDateString)\(/;
  assert.match('x.getDate()', LOCAL);
  assert.doesNotMatch('x.getUTCDate()', LOCAL);
  assert.doesNotMatch(SRC, LOCAL);
  // heroPick／sortCards 不搬（合并讯息自己排，不用 sortCards）：顶层名字里没有 hero、sort、byName 之类
  assert.deepEqual(names.filter((n) => /hero|sort|byName|byId|byDate|URGENT/i.test(n)), []);
});

test('期代号的两个正则跟 App 一样', () => {
  assert.equal(S.CP_PERIOD_MONTH.source, A.PERIOD_MONTH.source);
  assert.equal(S.CP_PERIOD_YEAR.source, A.PERIOD_YEAR.source);
});

test('cpTodayMY：UTC 16:00 换日、跨年、闰日，每个时间点都跟 App 一样；不用本地时间的 getter', () => {
  const days = ['2026-12-04', '2026-12-31', '2027-02-28', '2028-02-28', '2028-02-29', '2028-12-31', '2026-06-30'];
  let n = 0;
  for (const d of days) {
    for (const t of ['T00:00:00.000Z', 'T07:59:59.999Z', 'T08:00:00.000Z', 'T15:59:59.999Z', 'T16:00:00.000Z', 'T23:59:59.999Z']) {
      const at = new Date(d + t);
      assert.equal(S.cpTodayMY(at), A.todayMY(at), d + t);
      n++;
    }
  }
  assert.equal(n, 42);
  assert.equal(S.cpTodayMY(new Date('2026-12-31T16:00:00.000Z')), '2027-01-01');
  class LocalTrap extends Date {}
  for (const k of ['getFullYear', 'getMonth', 'getDate', 'getDay', 'getHours', 'getMinutes', 'getTimezoneOffset', 'toLocaleDateString', 'toLocaleString', 'toDateString', 'toString']) {
    LocalTrap.prototype[k] = () => { throw new Error(`cpTodayMY 用了本地时间 ${k}`); };
  }
  assert.equal(S.cpTodayMY(new LocalTrap('2026-12-04T16:00:00.000Z')), '2026-12-05');
});

test('cpDueDateOf／cpNextPeriod／cpPrevPeriod：每种规则 × 一串期代号（含月底、闰年、整百年、跨年）跟 App 一样', () => {
  const months = [];
  for (let y = 2026; y <= 2028; y++) for (let m = 1; m <= 12; m++) months.push(`${y}-${pad(m)}`);
  months.push('2099-12', '2100-02', '2000-02');
  const years = ['2000', '2024', '2025', '2026', '2027', '2028', '2029', '2030', '2100'];
  let n = 0;
  for (const rule of [...RULES, NONE]) {
    for (const p of rule.due_kind === 'yearly' ? years : months) {
      assert.equal(S.cpDueDateOf(rule, p), A.dueDateOf(rule, p), `${ruleText(rule)} ${p}`);
      assert.equal(S.cpNextPeriod(rule, p), A.nextPeriod(rule, p), `${ruleText(rule)} 下一期 ${p}`);
      assert.equal(S.cpPrevPeriod(rule, p), A.prevPeriod(rule, p), `${ruleText(rule)} 上一期 ${p}`);
      n++;
    }
  }
  assert.equal(n, 7 * 39 + 7 * 9 + 39, '组数 ' + n);   // 每月 7 种 × 39 期、每年 7 种 × 9 年、没设到期日 × 39 期
  // 对照：确实量到月底、闰年
  assert.equal(S.cpDueDateOf(MONTHLY(31), '2027-02'), '2027-02-28');
  assert.equal(S.cpDueDateOf(MONTHLY(31), '2028-02'), '2028-02-29');
  assert.equal(S.cpDueDateOf(YEARLY(2, 29), '2100'), '2100-02-28');
});

test('cpFirstPeriod：每种规则 × 跨年与闰年前后每一天，跟 App 一样', () => {
  const dates = [];
  const span = (from, to) => {
    for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 86400000) dates.push(new Date(t).toISOString().slice(0, 10));
  };
  span('2026-12-20', '2027-03-10');
  span('2028-02-20', '2028-03-05');
  let n = 0;
  for (const rule of [...RULES, NONE]) {
    for (const d of dates) {
      assert.equal(S.cpFirstPeriod(rule, d), A.firstPeriod(rule, d), `${ruleText(rule)} 开始 ${d}`);
      n++;
    }
  }
  assert.ok(n >= 1000, '组数 ' + n);
});

test('cpCardState：规则 × 开始日 × 已还到 × 今天，整个结果（含 cur、next、nextUnpaid）跟 App 完全相同', (t) => {
  const bad = [];
  let n = 0;
  const cover = {
    monthEnd: 0, leap: 0, crossYear: 0, dueTodayPaid: 0, bothPaid: 0, earlyMulti: 0, curNullEarlyFirst: 0, curNull: 0, wrongFormat: 0,
  };
  const statuses = new Set();
  for (const rule of [...RULES, NONE]) {
    for (const start of STARTS) {
      for (const today of TODAYS) {
        for (const paid of rule.due_kind === 'none' ? ['', null] : paidList(rule, today)) {
          const card = { ...rule, paid_through: paid, start_on: start };
          const want = A.cardState(card, today);
          const got = S.cpCardState(card, today);
          n++;
          try { assert.deepEqual(got, want); } catch { bad.push(`${ruleText(rule)} 开始 ${start} 已还到 ${JSON.stringify(paid)} 今天 ${today}`); }
          statuses.add(want.status);
          if (want.status === 'none') continue;
          const p = validPaid(rule, paid);
          const curDueToday = want.cur !== null && A.dueDateOf(rule, want.cur) === today;
          if (rule.due_kind === 'monthly' && rule.due_day >= 29 && Number(want.dueShown.slice(8)) < rule.due_day) cover.monthEnd++;
          if (want.dueShown === '2028-02-29' || today === '2028-02-29') cover.leap++;
          if (want.cur !== null && want.cur.slice(0, 4) !== want.next.slice(0, 4)) cover.crossYear++;
          if (want.status === 'paid' && curDueToday && p !== '' && p < want.next) cover.dueTodayPaid++;   // 到期日当天已还（只还了这期）
          if (curDueToday && p !== '' && p >= want.next) cover.bothPaid++;                                // 两条 paid 同时成立
          if (p !== '' && p > want.next) cover.earlyMulti++;                                              // 提早还多期
          if (want.cur === null) cover.curNull++;
          if (want.cur === null && p !== '' && p >= want.next) cover.curNullEarlyFirst++;                 // cur 是 null 且已提早还第一期
          if (typeof paid === 'string' && paid !== '' && p === '') cover.wrongFormat++;
        }
      }
    }
  }
  assert.deepEqual(bad.slice(0, 5), [], `共 ${bad.length} 组不同`);
  assert.ok(n >= 500, '组数 ' + n);
  for (const [k, v] of Object.entries(cover)) assert.ok(v > 0, `矩阵没量到「${k}」`);
  assert.deepEqual([...statuses].sort(), ['far', 'none', 'over', 'paid', 'soon', 'today']);
  t.diagnostic(`cardState 组数 ${n}；涵盖 ${JSON.stringify(cover)}`);
});

test('cpCardState：点名的几种情况（直接写死，跟 App 一样也跟期待一样）', () => {
  const mk = (rule, paid, start, today) => [{ ...rule, paid_through: paid, start_on: start }, today];
  const cases = [
    // 到期日当天已还：这期还了、显示今天
    [...mk(MONTHLY(5), '2026-12', '2026-10-01', '2026-12-05'), 'paid', '2026-12', '2027-01'],
    // 两条 paid 同时成立：先看 next
    [...mk(MONTHLY(5), '2027-01', '2026-10-01', '2026-12-05'), 'paid', '2026-12', '2027-01'],
    // 提早还多期
    [...mk(MONTHLY(15), '2027-03', '2026-10-01', '2026-12-05'), 'paid', '2026-11', '2026-12'],
    // cur 是 null 且已提早还第一期
    [...mk(MONTHLY(5), '2027-01', '2026-12-10', '2026-12-11'), 'paid', null, '2027-01'],
    // 新卡这个月的到期日已经过了：cur 是 null、不是 over
    [...mk(MONTHLY(5), '', '2026-12-10', '2026-12-11'), 'far', null, '2027-01'],
    // 月底：每月 31 号遇 2 月
    [...mk(MONTHLY(31), '2027-01', '2026-10-01', '2027-02-28'), 'today', '2027-02', '2027-03'],
    // 闰年：每年 2/29
    [...mk(YEARLY(2, 29), '2027', '2026-01-01', '2028-02-29'), 'today', '2028', '2029'],
    // 跨年：每月 1 号、12 月底看下一期
    [...mk(MONTHLY(1), '2026-12', '2026-10-01', '2026-12-29'), 'soon', '2026-12', '2027-01'],
  ];
  for (const [card, today, status, cur, next] of cases) {
    const want = A.cardState(card, today);
    assert.deepEqual(S.cpCardState(card, today), want);
    assert.deepEqual({ status: want.status, cur: want.cur, next: want.next }, { status, cur, next }, JSON.stringify(card) + ' ' + today);
  }
});

test('cpPaidOf：格式对不上当 \'\'；cpDayNumber：日数差（跨年、闰日）', () => {
  assert.equal(S.cpPaidOf(MONTHLY(5), '2026-12'), '2026-12');
  assert.equal(S.cpPaidOf(MONTHLY(5), '2026'), '');
  assert.equal(S.cpPaidOf(MONTHLY(5), '2026-13'), '');
  assert.equal(S.cpPaidOf(MONTHLY(5), null), '');
  assert.equal(S.cpPaidOf(MONTHLY(5), undefined), '');
  assert.equal(S.cpPaidOf(YEARLY(3, 8), '2026'), '2026');
  assert.equal(S.cpPaidOf(YEARLY(3, 8), '2026-12'), '');
  assert.equal(S.cpDayNumber('2026-12-15') - S.cpDayNumber('2026-12-12'), 3);
  assert.equal(S.cpDayNumber('2027-01-01') - S.cpDayNumber('2026-12-29'), 3);
  assert.equal(S.cpDayNumber('2028-03-01') - S.cpDayNumber('2028-02-27'), 3);
  assert.equal(S.cpDayNumber('2027-03-01') - S.cpDayNumber('2027-02-26'), 3);
});

test('cpCardLabel、cpNameWith、cpDayText：名称 × 类型 × 后面的字，跟 App 一样', () => {
  const names = ['Maybank', 'Public Bank 车贷', 'Apple', 'iPhone', '信用卡', 'X 信用卡', 'Card', 'ＡＢＣ', '卡１', '😀卡', '(卡)', 'A',
    'Maybank Credit', 'maybank credit', 'Public Bank Credit Card', 'Accredit', 'Credits', 'Credit2', '大众Credit卡', 'Ｄｅｂｉｔ', 'Credit Union',
    '2Debit', 'A-Credit', 'Public Bank DEBIT Card', 'Credit 大众', 'Ｃｒｅｄｉｔ 卡'];   // 第 1 步审核建议 1：前面紧接数字、符号、大写、全形
  const types = ['信用卡', '车贷', 'iPhone', '卡', 'Card', '贷款', '借记卡', '其他', 'Credit', 'constructor'];
  let n = 0;
  for (const name of names) {
    for (const type of types) {
      assert.equal(S.cpCardLabel({ name, type }), cardLabel({ name, type }), `${name}｜${type}`);
      n++;
    }
  }
  const texts = ['今天到期', '昨天到期了', '3 天后到期（12 月 15 号）', 'abc', '１２', '（', '😀', ''];
  const labels = [...names, 'Maybank 信用卡', 'Apple iPhone', ''];
  for (const label of labels) {
    for (const text of texts) {
      assert.equal(S.cpNameWith(label, text), nameWith(label, text), `${label}｜${text}`);
      n++;
    }
  }
  for (const d of ['2026-12-15', '2027-01-01', '2028-02-29', '2026-10-05', '2027-11-30']) {
    assert.equal(S.cpDayText(d), dayText(d), d);
    n++;
  }
  assert.ok(n >= 150, '组数 ' + n);
  // 对照：几个点名的结果
  assert.equal(S.cpCardLabel({ name: 'Public Bank 车贷', type: '车贷' }), 'Public Bank 车贷');
  assert.equal(S.cpNameWith(S.cpCardLabel({ name: 'Apple', type: 'iPhone' }), '今天到期'), 'Apple iPhone 今天到期');
  assert.equal(S.cpNameWith('Maybank 信用卡', '3 天后到期（12 月 15 号）'), 'Maybank 信用卡 3 天后到期（12 月 15 号）');
  assert.equal(S.cpDayText('2027-01-05'), '1 月 5 号');
});

test('cpTypeText：跟 App 的 typeText 一样（信用卡→Credit、借记卡→Debit，其他照原字；用户 2026-12-11）', () => {
  for (const t of ['信用卡', '借记卡', '车贷', '房贷', '保险', '其他', 'Credit', '', 'constructor', 'toString', '__proto__']) {
    assert.equal(S.cpTypeText(t), typeText(t), t);
  }
  assert.equal(S.cpTypeText('借记卡'), 'Debit');
  assert.equal(S.cpCardLabel({ name: 'Public Bank Credit Card', type: '信用卡' }), 'Public Bank Credit Card');
  assert.equal(S.cpCardLabel({ name: 'Maybank', type: '信用卡' }), 'Maybank Credit');
});
