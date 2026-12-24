// AI 记账（v5.0）：App 自己认一句话里的金额、日期、名字，再找分类（设计 §6、§7）。全部是纯函数。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  NOTE_TEXT_MAX, parseNote, keywordHits, localCategory, fallbackCategory, sameDayTwin,
} from '../js/note-parse.js';
import { botKeywordHits } from '../supabase/functions/_shared/bot-keywords.ts';

const T = { today: '2026-12-24' };

// [句子, 金额（分）, 备注, 日期, 留在输入条的, 收支（预设支出）]；认不到金额的写 [句子, 原因]
const rows = [
  ['zus 6.9', 690, 'Zus', '2026-12-24', ''],
  ['zus 6.9 grab 12', 690, 'Zus', '2026-12-24', 'grab 12'],
  ['6.9 zus 12 grab', 690, 'Zus', '2026-12-24', '12 grab'],
  ['zus 6.9，grab 12，kfc 8', 690, 'Zus', '2026-12-24', 'grab 12,kfc 8'],
  ['昨天 打油 50', 5000, '打油', '2026-12-23', ''],
  ['昨天 zus 6.9 grab 12', 690, 'Zus', '2026-12-23', '昨天 grab 12'],
  ['昨天 zus 6.9 今天 grab 12', 690, 'Zus', '2026-12-23', '今天 grab 12'],
  ['22 号 grab 12', 1200, 'Grab', '2026-12-22', ''],
  ['28号 grab 12', 1200, 'Grab', '2026-11-28', ''],
  ['31 号 房租 800', 80000, '房租', '2026-10-31', ''],
  ['12 月 8 日 grab 12', 1200, 'Grab', '2026-12-08', ''],
  ['12月30日 grab 12', 1200, 'Grab', '2025-12-30', ''],
  ['7 号店 午餐 12', 1200, '7 号店 午餐', '2026-12-24', ''],
  ['2 杯 zus 13.8', 1380, '2 杯 zus', '2026-12-24', ''],
  ['zus 2 杯 13.8', 1380, 'Zus 2 杯', '2026-12-24', ''],
  ['zus 2 杯', 'amount'],
  ['ron95 50', 5000, 'Ron95', '2026-12-24', ''],
  ['ron 95 50', 5000, 'Ron 95', '2026-12-24', ''],
  ['7-11 5.5', 550, '7-11', '2026-12-24', ''],
  ['7 eleven 5.5', 550, '7 eleven', '2026-12-24', ''],
  ['7eleven 5.5', 550, '7eleven', '2026-12-24', ''],
  ['rm6.9 zus', 690, 'Zus', '2026-12-24', ''],
  ['zus RM 6.90', 690, 'Zus', '2026-12-24', ''],
  ['farm 5', 500, 'Farm', '2026-12-24', ''],
  ['午餐 12 块', 1200, '午餐', '2026-12-24', ''],
  ['咖啡 6 块 9', 690, '咖啡', '2026-12-24', ''],
  ['6.9 点心', 690, '点心', '2026-12-24', ''],
  ['zus 6.9 2', 690, 'Zus 2', '2026-12-24', ''],
  ['iphone 16 4500', 450000, 'Iphone 16', '2026-12-24', ''],
  ['iPhone 壳 20', 2000, 'iPhone 壳', '2026-12-24', ''],
  ['zus ６．９', 690, 'Zus', '2026-12-24', ''],
  ['房租 1,200', 120000, '房租', '2026-12-24', ''],
  ['zus 6.9 12/8', 690, 'Zus 12/8', '2026-12-24', ''],
  ['12:30 午餐 9', 900, '12:30 午餐', '2026-12-24', ''],
  ['6.9', 690, '', '2026-12-24', ''],
  ['=1+1 zus 6.9', 690, '1+1 zus', '2026-12-24', ''],
  ['工资 3000', 300000, '工资', '2026-12-24', '', 'income'],
  ['shopee refund 25.5', 2550, 'Shopee refund', '2026-12-24', '', 'income'],
  ['新币 12 午餐', 'foreign'], ['lunch usd 5', 'foreign'], ['S$12 午餐', 'foreign'],
  ['今天很累', 'amount'], ['zus 0', 'amount'], ['zus', 'amount'], ['', 'amount'], ['zus 99999999999', 'big'],
  ['蛋糕 2 块 12', 1200, '蛋糕 2 块', '2026-12-24', ''],
  ['炸鸡 2 塊 12', 1200, '炸鸡 2 塊', '2026-12-24', ''],
  ['麦当劳 5 号餐 18', 1800, '麦当劳 5 号餐', '2026-12-24', ''],
  ['22号打油 50', 5000, '打油', '2026-12-22', ''],
  ['信用卡利息 50', 5000, '信用卡利息', '2026-12-24', ''],
  ['收到 包裹 运费 8', 800, '收到 包裹 运费', '2026-12-24', ''],
  ['bonus rm5k', 'amount'], ['工资 5 千', 'amount'], ['花红 1.2 万', 'amount'],
  ['停车 2 小时 6', 600, '停车 2 小时', '2026-12-24', ''],
  ['酒店 2 晚 300', 30000, '酒店 2 晚', '2026-12-24', ''],
  ['nasi lemak 2 bungkus 9', 900, 'Nasi lemak 2 bungkus', '2026-12-24', ''],
  ['movie 2 tickets 36', 3600, 'Movie 2 tickets', '2026-12-24', ''],
  ['spotify 3 months 45', 4500, 'Spotify 3 months', '2026-12-24', ''],
  ['99 speedmart 20 grab 12', 2000, '99 speedmart', '2026-12-24', 'grab 12'],
  ['speedmart 99 牛奶 8', 800, 'Speedmart 99 牛奶', '2026-12-24', ''],
  ['信用卡 1234 还款 500', 50000, '信用卡 1234 还款', '2026-12-24', ''],
  ['礼品卡 1000', 100000, '礼品卡', '2026-12-24', ''],
  ['shopee 20% off 80', 8000, 'Shopee 20% off', '2026-12-24', ''],
  ['红包 100 2026 新年', 10000, '红包 2026 新年', '2026-12-24', ''],
  ['电脑 2026', 202600, '电脑', '2026-12-24', ''],
  ['100 plus 2.5', 250, '100 plus', '2026-12-24', ''],
  ['停车费 3 zus 6.9', 300, '停车费', '2026-12-24', 'zus 6.9'],
  ['zus 6.9 zus 6.9', 690, 'Zus', '2026-12-24', 'zus 6.9'],
  // 有小数点的是钱，不是数量（重量、容量除外）
  ['zus 6.9 x 2', 690, 'Zus x 2', '2026-12-24', ''],
  ['roti 2 x 12', 1200, 'Roti 2 x', '2026-12-24', ''],
  ['roti 2 x 1.5', 150, 'Roti 2 x', '2026-12-24', ''],
  ['zus 6.9 hari ini', 690, 'Zus hari ini', '2026-12-24', ''],
  ['netflix 54.9 bulan ini', 5490, 'Netflix bulan ini', '2026-12-24', ''],
  ['1.5 kg ayam 12', 1200, '1.5 kg ayam', '2026-12-24', ''],
  ['parking 1.5 hours 3', 300, 'Parking 1.5 hours', '2026-12-24', ''],
  ['停车 1.5 小时 6', 600, '停车 1.5 小时', '2026-12-24', ''],
  ['停车 2.5 个小时 6', 600, '停车 2.5 个小时', '2026-12-24', ''],
  ['minyak 1.5 litre 9', 900, 'Minyak 1.5 litre', '2026-12-24', ''],
  // 量词的字开头、其实是别的词
  ['50 打油 10 停车', 5000, '打油', '2026-12-24', '10 停车'],
  ['grab 15 回家', 1500, 'Grab 回家', '2026-12-24', ''],
  ['12 晚餐', 1200, '晚餐', '2026-12-24', ''],
  ['30 日用品', 3000, '日用品', '2026-12-24', ''],
  ['200 百盛', 20000, '百盛', '2026-12-24', ''],
  ['grab 12 hari ini', 1200, 'Grab hari ini', '2026-12-24', ''],
  ['hotel 2 hari 300', 30000, 'Hotel 2 hari', '2026-12-24', ''],
  // 单独写是钱，旁边有别的金额就是数量、月份
  ['100 年费', 10000, '年费', '2026-12-24', ''],
  ['25 月票', 2500, '月票', '2026-12-24', ''],
  ['电话 6 月费 50', 5000, '电话 6 月费', '2026-12-24', ''],
  ['8 包子', 800, '包子', '2026-12-24', ''],
  ['3 包子 6', 600, '3 包子', '2026-12-24', ''],
  ['50 点心', 5000, '点心', '2026-12-24', ''],
  // 更多量词
  ['ayam 2 ketul 12', 1200, 'Ayam 2 ketul', '2026-12-24', ''],
  ['petrol 30 litre 62', 6200, 'Petrol 30 litre', '2026-12-24', ''],
  ['dinner 8 pm 30', 3000, 'Dinner 8 pm', '2026-12-24', ''],
  // 几号后面接别的字，不是日期
  ['5 号电池 12', 1200, '5 号电池', '2026-12-24', ''],
  ['鞋 9 号码 30', 3000, '鞋 9 号码', '2026-12-24', ''],
  ['5ringgit 停车', 500, '停车', '2026-12-24', ''],
  // 昨晚＝昨天、前晚＝前天、今早今晚＝今天（用户 12-24 定）
  ['昨晚 宵夜 20', 2000, '宵夜', '2026-12-23', ''],
  ['宵夜20昨晚', 2000, '宵夜', '2026-12-23', ''],
  ['我前晚宵夜 20', 2000, '我 宵夜', '2026-12-22', ''],
  ['今早 kopi 3', 300, 'Kopi', '2026-12-24', ''],
  ['今晚 dinner 30', 3000, 'Dinner', '2026-12-24', ''],
  ['昨晚上 打车 15', 1500, '打车', '2026-12-23', ''],
  ['昨晚上网 5', 500, '上网', '2026-12-23', ''],
  ['今早上班 grab 12', 1200, '上班 grab', '2026-12-24', ''],
  ['昨晚 zus 6.9 grab 12', 690, 'Zus', '2026-12-23', '昨晚 grab 12'],
  ['昨晚餐 20', 2000, '晚餐', '2026-12-23', ''],
  ['今早餐 5.5', 550, '早餐', '2026-12-24', ''],
  ['昨晚餐 20 grab 12', 2000, '晚餐', '2026-12-23', '昨天 grab 12'],
  ['午餐前天 12', 1200, '午餐', '2026-12-22', ''],
  ['晚餐前晚 20', 2000, '晚餐', '2026-12-22', ''],
  // 「上」是后面那个词的，不拿走
  ['今早上学 bus 2', 200, '上学 bus', '2026-12-24', ''],
  ['昨晚上山 20', 2000, '上山', '2026-12-23', ''],
  ['昨晚上吃饭 30', 3000, '吃饭', '2026-12-23', ''],
  // 「前」是前面那个词的，不是前晚
  ['提前晚餐 20', 2000, '提前晚餐', '2026-12-24', ''],
  ['先前晚饭 20', 2000, '先前晚饭', '2026-12-24', ''],
  ['三天前晚餐 50', 5000, '三天前晚餐', '2026-12-24', ''],
  ['之前晚餐 20', 2000, '之前晚餐', '2026-12-24', ''],
  ['睡前晚霜 50', 5000, '睡前晚霜', '2026-12-24', ''],
  ['之前天猫 50', 5000, '之前天猫', '2026-12-24', ''],
  ['前晚饭 20', 2000, '晚饭', '2026-12-22', ''],
  // 昨日、昨夜、yesterday、semalam＝昨天，前日＝前天，今日、today＝今天（用户 12-24 定）
  ['昨日 kopi 3', 300, 'Kopi', '2026-12-23', ''],
  ['昨夜 宵夜 20', 2000, '宵夜', '2026-12-23', ''],
  ['yesterday zus 6.9', 690, 'Zus', '2026-12-23', ''],
  ['Zus 6.9 Semalam', 690, 'Zus', '2026-12-23', ''],
  ["yesterday's dinner 20", 2000, 'Dinner', '2026-12-23', ''],
  ['前日 grab 12', 1200, 'Grab', '2026-12-22', ''],
  ['今日 grab 12', 1200, 'Grab', '2026-12-24', ''],
  ['today lunch 12', 1200, 'Lunch', '2026-12-24', ''],
  ['昨夜宵 20', 2000, '夜宵', '2026-12-23', ''],
  ['usatoday 12', 1200, 'Usatoday', '2026-12-24', ''],
  ['todays 12', 1200, 'Todays', '2026-12-24', ''],
  ['之前日用品 20', 2000, '之前日用品', '2026-12-24', ''],
  // 「日本」「日用品」是一个词，不是「前日」；「昨日用 grab」「昨日本地菜」还是昨天
  ['出发前日本签证 200', 20000, '出发前日本签证', '2026-12-24', ''],
  ['开学前日用品 30', 3000, '开学前日用品', '2026-12-24', ''],
  ['昨日用 grab 12', 1200, '用 grab', '2026-12-23', ''],
  ['昨日本地菜 20', 2000, '本地菜', '2026-12-23', ''],
  ['昨夜店 200', 20000, '夜店', '2026-12-23', ''],
  ['昨夜班 grab 15', 1500, '夜班 grab', '2026-12-23', ''],
  // 后面跟着的早上、中午、下午、晚上、半夜都不放进备注；下午茶、中午饭、早餐、晚餐是一个词
  ['昨天晚上 宵夜 20', 2000, '宵夜', '2026-12-23', ''],
  ['昨天 晚上 宵夜 20', 2000, '宵夜', '2026-12-23', ''],
  ['前天早上 kopi 3', 300, 'Kopi', '2026-12-22', ''],
  ['今天中午 鸡饭 8', 800, '鸡饭', '2026-12-24', ''],
  ['昨天下午 grab 12', 1200, 'Grab', '2026-12-23', ''],
  ['昨天半夜 grab 12', 1200, 'Grab', '2026-12-23', ''],
  ['昨天上午 停车 5', 500, '停车', '2026-12-23', ''],
  ['昨日晚上 grab 12', 1200, 'Grab', '2026-12-23', ''],
  ['昨天下午茶 15', 1500, '下午茶', '2026-12-23', ''],
  ['昨天中午饭 12', 1200, '中午饭', '2026-12-23', ''],
  ['昨天早餐 5', 500, '早餐', '2026-12-23', ''],
  ['昨天晚餐 20', 2000, '晚餐', '2026-12-23', ''],
  ['昨天晚上上网 5', 500, '上网', '2026-12-23', ''],
  ['昨天晚上班 grab 12', 1200, '晚上班 grab', '2026-12-23', ''],
  ['晚上 宵夜 20', 2000, '晚上 宵夜', '2026-12-24', ''],
  ['昨天晚上 宵夜 20 grab 12', 2000, '宵夜', '2026-12-23', '昨天晚上 grab 12'],
  // 工资的说法都算收入（用户 12-24 定）
  ['gaji 3000', 300000, 'Gaji', '2026-12-24', '', 'income'],
  ['salary 3000', 300000, 'Salary', '2026-12-24', '', 'income'],
  ['花红 500', 50000, '花红', '2026-12-24', '', 'income'],
];

const shape = (r) => (r.fail ? { fail: r.fail }
  : { amountMinor: r.amountMinor, note: r.note, occurredOn: r.occurredOn, rest: r.rest, kind: r.kind });

test('parseNote：例子表', () => {
  assert.equal(rows.length, 160);
  const shapes = rows.map(([text]) => [text, shape(parseNote(text, T))]);
  assert.deepEqual(shapes, rows.map(([text, a, note, occurredOn, rest, kind = 'expense']) => [text,
    typeof a === 'string' ? { fail: a } : { amountMinor: a, note, occurredOn, rest, kind }]));
  assert.equal(NOTE_TEXT_MAX, 200);
});

test('parseNote：首页亮着哪天就记哪天；句子写了日期照句子，昨天＝今天的前一天', () => {
  assert.equal(parseNote('grab 12', { ...T, day: '2026-12-08' }).occurredOn, '2026-12-08');
  assert.equal(parseNote('昨天 grab 12', { ...T, day: '2026-12-08' }).occurredOn, '2026-12-23');
  assert.equal(parseNote('今早 grab 12', { ...T, day: '2026-12-08' }).occurredOn, '2026-12-24');
  assert.equal(parseNote('前晚 grab 12', { ...T, day: '2026-12-08' }).occurredOn, '2026-12-22');
  for (const w of ['今日', 'today', '今天下午']) assert.equal(parseNote(`${w} grab 12`, { ...T, day: '2026-12-08' }).occurredOn, '2026-12-24', w);
  assert.equal(parseNote('grab 12', { ...T, day: null }).occurredOn, '2026-12-24');
});

test('parseNote：有一个大到不合理的数字 → 说太大，不改记旁边那个小的', () => {
  assert.deepEqual(parseNote('zus rm5 99999999999', T), { fail: 'big' });
  assert.deepEqual(parseNote('第 3 99999999999 zus 5', T), { fail: 'big' });
});

test('parseNote：「第 3」中间有没有空格都不是钱', () => {
  for (const text of ['第3餐厅 20', '第 3 餐厅 20']) assert.equal(parseNote(text, T).amountMinor, 2000, text);
});

test('parseNote：跨年、闰年、没有的日子', () => {
  const on = (text, today) => parseNote(text, { today }).occurredOn;
  assert.equal(on('22 号 grab 12', '2026-01-05'), '2025-12-22');
  assert.equal(on('12 月 30 日 grab 12', '2026-01-05'), '2025-12-30');
  assert.equal(on('29 号 a 1', '2028-03-01'), '2028-02-29');
  const r = parseNote('2 月 30 日 grab 12', T);
  assert.deepEqual(shape(r), { amountMinor: 1200, note: '2 月 30 日 grab', occurredOn: '2026-12-24', rest: '', kind: 'expense' });
});

test('parseNote：剩下那句再丢进去也认得', () => {
  const a = parseNote('zus 6.9 grab 12 kfc 8', T);
  assert.equal(a.rest, 'grab 12 kfc 8');
  const b = parseNote(a.rest, T);
  assert.deepEqual([b.amountMinor, b.note, b.rest], [1200, 'Grab', 'kfc 8']);
  const c = parseNote(b.rest, T);
  assert.deepEqual([c.amountMinor, c.note, c.rest], [800, 'Kfc', '']);
});

test('parseNote：text 只有被记的那一段（问 AI、比关键词用），剩下那句不会一起送出去', () => {
  assert.equal(parseNote('zus 6.9 grab 12', T).text, 'zus 6.9');
  assert.equal(parseNote('  昨天  打油 50 ', T).text, '昨天 打油 50');
});

test('keywordHits 跟 bot 的 botKeywordHits 一样', () => {
  const cases = [
    ['business lunch 12', 'bus', false], ['bus 2', 'bus', true], ['lunch 12.50', '12', false], ['lunch 12', '12', true],
    ['房租 1,200', '1', false], ['ＧＲＡＢ 12', 'grab', true], ['Grab 12', 'grab', true], ['Grab 12', 'ＧＲＡＢ', true],
    ['坐交通车 2', '交通', true], ['', 'grab', false], ['Grab 12', '', false], ['Grab 12', '  grab ', true],
    ['7-11 5.5', '7-11', true], ['nasi  lemak 5', 'nasi lemak', true], ['grabfood 5', 'grab', false], ['12.50 lunch', '50', false],
  ];
  for (const [src, k, want] of cases) {
    assert.equal(botKeywordHits(src, k), want, `bot：${src}｜${k}`);
    assert.equal(keywordHits(src, k), want, `App：${src}｜${k}`);
  }
});

const CATS = [{ id: 'food', kind: 'expense' }, { id: 'transport', kind: 'expense' }, { id: 'other', kind: 'expense' }, { id: 'auto_tng', kind: 'expense' }];
const kw = (keyword, category_id) => ({ keyword, category_id });
let seq = 0;
const tx = (over) => ({
  id: `t${seq += 1}`, kind: 'expense', amount_minor: 690, category_id: 'food', occurred_on: '2026-12-20', note: 'Zus',
  created_at: '2026-12-20T01:00:00.000Z', deleted: false, ...over,
});
const find = (over = {}, ctx = {}) => localCategory(
  { kind: 'expense', text: 'zus 6.9', note: 'Zus', ...over },
  { keywords: [], cats: CATS, txs: [], ...ctx },
);

test('localCategory：关键词赢过以前记过；长的赢，一样长照字串顺序；别种收支、不在用的跳过', () => {
  assert.equal(find({}, { keywords: [kw('zus', 'transport')], txs: [tx({})] }), 'transport');
  const text = 'zus coffee 6.9';
  assert.equal(find({ text }, { keywords: [kw('zus', 'food'), kw('zus coffee', 'transport')] }), 'transport');
  assert.equal(find({ text: 'bbb aaa 5' }, { keywords: [kw('bbb', 'food'), kw('aaa', 'transport')] }), 'transport');
  assert.equal(find({}, { keywords: [kw('zus', 'salary'), kw('zu', 'food')] }), null);
  assert.equal(find({ text }, { keywords: [kw('zus coffee', 'gone'), kw('zus', 'food')] }), 'food');
});

test('localCategory：传全部分类也不会跨收支', () => {
  const cats = [{ id: 'salary', kind: 'income' }, ...CATS];
  assert.equal(find({}, { cats, keywords: [kw('zus', 'salary')] }), null);
  assert.equal(find({}, { cats, txs: [tx({ category_id: 'salary' })] }), null);
});

test('localCategory：以前同名的最近一笔（先比日期、再比什么时候记的，不靠传进来的顺序）', () => {
  assert.equal(find({}, { txs: [tx({ note: ' ZUS  ' })] }), 'food');
  assert.equal(find({ note: 'Nasi  lemak' }, { txs: [tx({ note: 'nasi lemak' })] }), 'food');
  const old = tx({ occurred_on: '2026-12-01', created_at: '2026-12-22T01:00:00.000Z' });
  const mid = tx({ occurred_on: '2026-12-20', created_at: '2026-12-20T01:00:00.000Z' });
  const last = tx({ occurred_on: '2026-12-20', created_at: '2026-12-20T05:00:00.000Z', category_id: 'transport' });
  assert.equal(find({}, { txs: [old, mid, last] }), 'transport');
  assert.equal(find({}, { txs: [last, mid, old] }), 'transport');
  assert.equal(find({}, { txs: [tx({ note: 'Zus coffee' })] }), null);
});

test('localCategory：TNG／Apple Pay 自动、其他、不在用的往前再找；收支不同、已删除、没写名字都不算', () => {
  const good = tx({ occurred_on: '2026-12-02', category_id: 'transport' });
  for (const id of ['auto_tng', 'auto_applepay', 'other', 'other_income', 'gone']) {
    const cats = [...CATS, { id: 'auto_applepay', kind: 'expense' }, { id: 'other_income', kind: 'expense' }];
    assert.equal(find({}, { cats, txs: [tx({ category_id: id }), good] }), 'transport', id);
  }
  assert.equal(find({}, { txs: [tx({ kind: 'income' })] }), null);
  assert.equal(find({}, { txs: [tx({ deleted: true })] }), null);
  assert.equal(find({ note: '', text: '6.9' }, { txs: [tx({ note: '' })] }), null);
});

test('fallbackCategory：「其他」在就用，不在用那种收支的第一个，都没有照用「其他」', () => {
  assert.equal(fallbackCategory(CATS, 'expense'), 'other');
  assert.equal(fallbackCategory([{ id: 'salary', kind: 'income' }, { id: 'other_income', kind: 'income' }], 'income'), 'other_income');
  assert.equal(fallbackCategory([{ id: 'food', kind: 'expense' }], 'expense'), 'food');
  assert.equal(fallbackCategory([{ id: 'food', kind: 'expense' }], 'income'), 'other_income');
  assert.equal(fallbackCategory([], 'expense'), 'other');
});

test('sameDayTwin：同一天、同收支、同金额的另一笔才算；自己、已删除的不算', () => {
  const me = tx({});
  assert.equal(sameDayTwin(me, [me]), false);
  assert.equal(sameDayTwin(me, [me, tx({ note: '别的' })]), true);
  assert.equal(sameDayTwin(me, [tx({ deleted: true })]), false);
  assert.equal(sameDayTwin(me, [tx({ occurred_on: '2026-12-19' }), tx({ amount_minor: 691 }), tx({ kind: 'income' })]), false);
});

test('js/ 里的正则没有往回看：旧 iPhone 当成语法错，整个 App 开不了', () => {
  const LOOKBEHIND = /\(\?<[=!]/;
  assert.match('(?<=a)', LOOKBEHIND);
  assert.match('(?<!a)', LOOKBEHIND);
  const dir = new URL('../js/', import.meta.url);
  const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 50);
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), LOOKBEHIND, f);
});
