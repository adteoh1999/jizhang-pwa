// 圆扣一句好几笔（v6.0）：一句话拆成几笔、虚字拿掉、内建的字找分类、常记的几列。全部是纯函数。
// 前 37 句抄自设计档 句子.json（今天＝2026-12-31）；一句一笔的旧例子在 note-parse.test.js，一条都没改。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTES_MAX, parseNotes, wordCategory, oftenNoted } from '../js/note-parse.js';
import { DEFAULT_CATEGORIES } from '../js/model.js';
import { paymentTxId } from '../js/cards.js';

const TODAY = '2026-12-31';
const CATS = DEFAULT_CATEGORIES.map((c) => ({ ...c }));
const rm = (minor) => `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
/** 「名字 金额 分类 日期 收支」一行一笔，好比也好看。 */
const show = (text, opts = {}) => {
  const r = parseNotes(text, { today: TODAY, ...opts });
  if (r.fail) return r.fail;
  return r.items.map((x) => [x.note, rm(x.amountMinor), wordCategory(x, CATS), x.occurredOn === TODAY ? '' : x.occurredOn.slice(5), x.kind === 'income' ? '收入' : ''].join('|').replace(/\|+$/, ''))
    .concat(r.rest ? [`剩：${r.rest}`] : []);
};

const SENTENCES = [
  ['刚刚打油 RM80，过 Toll RM6.50，去 Mamak 吃了 RM18', '打油|80.00|transport', 'Toll|6.50|transport', 'Mamak|18.00|food'],
  ['打油 80，Toll 6.5，Mamak 18', '打油|80.00|transport', 'Toll|6.50|transport', 'Mamak|18.00|food'],
  ['打油80，toll6.5，mamak18', '打油|80.00|transport', 'Toll|6.50|transport', 'Mamak|18.00|food'],
  ['打油80过toll6.5', '打油|80.00|transport', 'Toll|6.50|transport'],
  ['RM80 打油 RM6.50 toll RM18 mamak', '打油|80.00|transport', 'Toll|6.50|transport', 'Mamak|18.00|food'],
  ['petrol RM80\ntoll RM6.50\nmamak RM18', 'Petrol|80.00|transport', 'Toll|6.50|transport', 'Mamak|18.00|food'],
  ['lunch 12, parking RM3, grab 9.5', 'Lunch|12.00|food', 'Parking|3.00|transport', 'Grab|9.50|transport'],
  ['zus 6.9 grab 12 shopee 45', 'Zus|6.90|food', 'Grab|12.00|transport', 'Shopee|45.00|shopping'],
  ['lunch 12 parking 3 toll 2.4 kopi 2.2 grab 9 zus 6.9', 'Lunch|12.00|food', 'Parking|3.00|transport', 'Toll|2.40|transport', 'Kopi|2.20|food', 'Grab|9.00|transport', 'Zus|6.90|food'],
  ['paid rm50 for petrol and rm6.5 toll', 'Petrol|50.00|transport', 'Toll|6.50|transport'],
  ['spent 25 on lunch then 9 for parking', 'Lunch|25.00|food', 'Parking|9.00|transport'],
  ['then i paid 12.50 for grab', 'Grab|12.50|transport'],
  ['bought shirt 45 and shoes 120', 'Shirt|45.00|shopping', 'Shoes|120.00|shopping'],
  ['ate at mcd 15.9', 'Mcd|15.90|food'],
  ['dinner with family 120, movie tickets 36', 'Dinner with family|120.00|food', 'Movie tickets|36.00|fun'],
  ['grab 12/mcd 18', 'Grab|12.00|transport', 'Mcd|18.00|food'],
  ['今天早餐 8.5 午餐 15 晚餐 22', '早餐|8.50|food', '午餐|15.00|food', '晚餐|22.00|food'],
  ['今天 早上 kopi 2.2 中午 mixed rice 9 晚上 steamboat 58', 'Kopi|2.20|food', 'Mixed rice|9.00|food', 'Steamboat|58.00|food'],
  ['早餐吃了 8 块，打车 15', '早餐|8.00|food', '打车|15.00|transport'],
  ['吃饭 80 块 停车 5 块', '吃饭|80.00|food', '停车|5.00|transport'],
  ['吃了 nasi lemak 5.5，喝了 kopi 2', 'Nasi lemak|5.50|food', 'Kopi|2.00|food'],
  ['买了一杯 kopi 2.20 还有 roti canai 3', 'Kopi|2.20|food', 'Roti canai|3.00|food'],
  ['2 kopi 4.4, 3 roti 6', '2 kopi|4.40|food', '3 roti|6.00|food'],
  ['今天花了 50 打油', '打油|50.00|transport'],
  ['我刚刚在 7-11 买了水 2.5', '7-11 买水|2.50'],
  ['刚才在 Aeon 买了菜 45.60', 'Aeon 买菜|45.60|shopping'],
  ['昨天 aeon 88.6，今天 停车 3', 'Aeon|88.60|shopping|12-30', '停车|3.00|transport'],
  ['昨天 aeon 88.6，停车 3', 'Aeon|88.60|shopping|12-30', '停车|3.00|transport|12-30'],
  ['12 月 28 日 保险 350，昨天 药 26', '保险|350.00|bills|12-28', '药|26.00||12-30'],
  ['工资 3000，午餐 12', '工资|3000.00|salary||收入', '午餐|12.00|food'],
  ['水电 180 网费 99', '水电|180.00|bills', '网费|99.00|bills'],
  ['停车费 3 过路费 6.5 打油 80', '停车费|3.00|transport', '过路费|6.50|transport', '打油|80.00|transport'],
  ['买菜 35', '买菜|35.00|shopping'],
  ['跟朋友吃饭 45.6，我请咖啡 18', '跟朋友吃饭|45.60|food', '我请咖啡|18.00|food'],
  ['grab 去 airport 65，早餐 12', 'Grab 去 airport|65.00|transport', '早餐|12.00|food'],
  ['给妈妈 500', '给妈妈|500.00'],
  ['ron95 50, toll 3', 'Ron95|50.00|transport', 'Toll|3.00|transport'],
];

test('句子.json 的 37 句：几笔、名字、金额、分类、日期、收支都对', () => {
  assert.equal(SENTENCES.length, 37);
  assert.deepEqual(SENTENCES.map(([t]) => [t, ...[show(t)].flat()]), SENTENCES);
});

// 只看名字和金额
const names = (text, opts) => { const r = parseNotes(text, { today: TODAY, ...opts }); return r.fail ?? r.items.map((x) => `${x.note}|${rm(x.amountMinor)}`); };
const same = (rows) => assert.deepEqual(rows.map(([t]) => [t, ...[names(t)].flat()]), rows);

test('虚字：拿不准就留着——词的一部分、中间的、后面没东西的都不动', () => same([
  ['过路费 5', '过路费|5.00'],
  ['过年 红包 50', '过年 红包|50.00'],
  ['在家吃饭 20', '在家吃饭|20.00'],
  ['去年保险 200', '去年保险|200.00'],
  ['刚刚好 cafe 12', '刚刚好 cafe|12.00'],
  ['我的 kopi 3', '我的 kopi|3.00'],
  ['我前晚宵夜 20', '我 宵夜|20.00'],
  ['晚上 宵夜 20', '晚上 宵夜|20.00'],
  ['fish and chips 20', 'Fish and chips|20.00'],
  ['20 fish and chips', 'Fish and chips|20.00'],
  ['on cloud shoes 500', 'On cloud shoes|500.00'],
  ['on 500', 'On|500.00'],
  ['for mum 500', 'For mum|500.00'],
  ['andy 20', 'Andy|20.00'],
  ['i city parking 5', 'I city parking|5.00'],
  ['zus 6.9 和牛 50', 'Zus|6.90', '和牛|50.00'],
  ['zus 6.9 和 grab 12', 'Zus|6.90', 'Grab|12.00'],
]));

test('虚字：该拿的都拿掉；后面直接接中文的「买了、吃了、喝了」只拿掉「了」；全是虚字就没有名字', () => same([
  ['去 Mamak 18', 'Mamak|18.00'],
  ['过toll 6.5', 'Toll|6.50'],
  ['然后 grab 12', 'Grab|12.00'],
  ['吃了鸡饭 8', '吃鸡饭|8.00'],
  ['买了一杯咖啡 5', '买一杯咖啡|5.00'],
  ['买了 2 杯 kopi 8', '2 杯 kopi|8.00'],
  ['付了房租 800', '房租|800.00'],
  ['zus 花了 6.9', 'Zus|6.90'],
  ['petrol paid 50', 'Petrol|50.00'],
  ['dinner for 120', 'Dinner|120.00'],
  ['25 on lunch', 'Lunch|25.00'],
  ['paid for lunch 12', 'Lunch|12.00'],
  ['i bought milk 7', 'Milk|7.00'],
  ['昨天我去 Mamak 吃了 18', 'Mamak|18.00'],
  ['花了 50', '|50.00'],
  ['paid 50', '|50.00'],
]));

test('没空格的英文加数字：有小数、或前后没有别的隔开的金额才算；型号不算', () => same([
  ['toll6.5', 'Toll|6.50'],
  ['mamak18', 'Mamak|18.00'],
  ['ron95', 'amount'],
  ['mamak18 toll6.5', 'Mamak|18.00', 'Toll|6.50'],
  ['打油80 mamak18 toll6.5', '打油|80.00', 'Mamak|18.00', 'Toll|6.50'],
  ['toll 6.5 mamak18', 'Toll|6.50', 'Mamak|18.00'],
  ['iphone16 壳 20', 'Iphone16 壳|20.00'],
  ['iphone16', 'amount'],
  ['ps5', 'amount'], // 一两个字母后面黏着的整数是型号
  ['x6.9', 'amount'], // 一个字母后面的小数也是
  ['v2.5 充电器 30', 'V2.5 充电器|30.00'],
  ['ps5 2000', 'Ps5|2000.00'],
  ['usb3 cable 15', 'Usb3 cable|15.00'],
  ['covid19 test 50', 'Covid19 test|50.00'],
  ['mamak18，grab 12', 'Mamak|18.00', 'Grab|12.00'],
]));

test('前面的数字是几份：开头和最后都是数字才算；「50 打油 10 停车」照旧是两笔', () => same([
  ['2 kopi 4.4 3 roti 6', '2 kopi|4.40', '3 roti|6.00'],
  ['2 kopi 4.4 toll 3', '2 kopi|4.40', 'Toll|3.00'],
  ['2 fish and chips 40', '2 fish and chips|40.00'],
  ['100 plus 2.5 grab 12', '100 plus|2.50', 'Grab|12.00'],
  ['25 lunch and toll 3', 'Lunch|25.00', 'Toll|3.00'], // 超过 20 就是钱
  ['rm5 lunch and toll 6.5', 'Lunch|5.00', 'Toll|6.50'], // 写了 RM 就是钱
  ['50 打油 10 停车', '打油|50.00', '停车|10.00'],
  ['5 parking 12 lunch', 'Parking|5.00', 'Lunch|12.00'],
  ['6.9 zus 12 grab', 'Zus|6.90', 'Grab|12.00'],
]));

test('逗号、顿号、分号、句号都是一笔的结束，那笔后面的字还是它的；油号、型号不会变成金额', () => same([
  ['lunch 12 with ali, parking 3', 'Lunch with ali|12.00', 'Parking|3.00'],
  ['打油 80；停车 3。zus 6.9、grab 12', '打油|80.00', '停车|3.00', 'Zus|6.90', 'Grab|12.00'],
  ['toll 6.5. mamak 18', 'Toll|6.50', 'Mamak|18.00'],
  ['ron 95 50, toll 3', 'Ron 95|50.00', 'Toll|3.00'],
  ['ron 95 50 toll 3', 'Ron 95|50.00', 'Toll|3.00'],
  ['iphone 16 4500, grab 12', 'Iphone 16|4500.00', 'Grab|12.00'],
  ['2 杯 zus 13.8，停车 2 小时 6', '2 杯 zus|13.80', '停车 2 小时|6.00'],
  ['paid 50 for petrol and toll 6.5', 'Petrol|50.00', 'Toll|6.50'],
  ['rm80 打油 还有 toll 6.5', '打油|80.00', 'Toll|6.50'],
  ['80 打油和 6.5 toll', '打油|80.00', 'Toll|6.50'],
  ['paid 50 for petrol and toll then 6.5', 'Petrol|50.00', 'Toll|6.50'], // 从后面数，两边都有名字的那个「and」才拆
  ['12 午餐、停车 3', '午餐|12.00', '停车|3.00'],
  ['12，午餐，停车 3', '午餐|12.00', '停车|3.00'], // 逗号前面还没有名字，不拆
  ['5 coffee w/o sugar 3 toll', 'Coffee w/o sugar|5.00', 'Toll|3.00'],
  ['zus 6.9 12/8 grab 5', 'Zus|6.90', '12/8 grab|5.00'], // 12/8 不是两笔
  ['12 午餐 1,200 房租', '午餐|12.00', '房租|1200.00'],
]));

test('7-11 没有字母也是名字；名字后面的冒号、等号、横线、句点不留', () => same([
  ['7-11 5.5, 99 speedmart 20', '7-11|5.50', '99 speedmart|20.00'],
  ['grab 12 7-11 5.5', 'Grab|12.00', '7-11|5.50'],
  ['kopi: 2.2, roti - 3, teh = 2', 'Kopi|2.20', 'Roti|3.00', 'Teh|2.00'],
  ['zus 6.9.', 'Zus|6.90'],
  ['mr. diy 20', 'Mr. diy|20.00'],
]));

test('全形逗号夹在两个数字中间：像千分位才是千分位', () => same([
  ['打油 80，120 grab', '打油|80.00', 'Grab|120.00'],
  ['mamak 18，6.5 toll', 'Mamak|18.00', 'Toll|6.50'],
  ['房租 1，200', '房租|1200.00'],
  ['工资 12，000', '工资|12000.00'],
  ['房租 1，250', '房租|1250.00'],
  ['咖啡 6.5，300 房租', '咖啡|6.50', '房租|300.00'],
  // 两边都有名字、右边那个金额有自己的名字，才是两笔
  ['奖金 12，345', '奖金|12345.00'],
  ['12，345 奖金', '奖金|12345.00'],
  ['昨天 RM12，345 奖金', '奖金|12345.00'],
  ['奖金 25，680 块，午餐 12', '奖金|25680.00', '午餐|12.00'],
  ['工资 12，345 午餐 8', '工资|12345.00', '午餐|8.00'],
  ['打油 80，100 grab', '打油|80.00', 'Grab|100.00'],
  ['kopi 2，150 买菜', 'Kopi|2.00', '买菜|150.00'],
  ['工资 12，345 到手', '工资 到手|12345.00'],
  ['房租 1200，300 停车', '房租|1200.00', '停车|300.00'],
  ['奖金 1，234，567', '奖金|1234567.00'],
  ['zus 6，2 kopi 4.4', 'Zus|6.00', '2 kopi|4.40'], // 右边不是三位
  ['咖啡 6.5，120 房租 5 分期', '咖啡|6.50', '房租 5 分期|120.00'], // 左边有小数
  ['午餐 8，12，345 奖金', '午餐|8.00', '奖金|12345.00'], // 只看同一段的名字
  ['奖金 12，345，很开心', '奖金 ,很开心|12345.00'],
  // 左边只有一位数：多半是几千块；右边是认得的字（买菜、停车）才拆
  ['工资 3，500 到手', '工资 到手|3500.00'],
  ['房租 1，200 一月', '房租 一月|1200.00'],
  ['车贷 1，250 maybank', '车贷 maybank|1250.00'],
  ['toll 6，150 买菜，grab 12', 'Toll|6.00', '买菜|150.00', 'Grab|12.00'],
]));

test('全形逗号、右边的名字不认得（他 12-31 定的）：当一笔会到一万、又不是收入才拆；0 开头一定是一笔。当成一笔的都有记号', () => {
  const rows = [
    // 他给的例子
    ['打油 80，100 阿明', '打油|80.00', '阿明|100.00'],
    ['打油 80，100 给妈妈', '打油|80.00', '给妈妈|100.00'],
    ['工资 12，345 到手', '工资 到手|12345.00|并'],
    ['房租 1，200 给房东', '房租 给房东|1200.00|并'],
    ['买车 85，000 头期', '买车 头期|85000.00|并'],
    ['打油 80，120', '打油|80120.00|并'],
    // 英文逗号照旧，没有记号
    ['工资 12,345 到手', '工资 到手|12345.00'],
    ['打油 80,100 阿明', '打油 阿明|80100.00'],
    // 刚好一万上下
    ['打油 10，100 阿明', '打油|10.00', '阿明|100.00'],
    ['打油 9，999 阿明', '打油 阿明|9999.00|并'],
    ['装修 25，800 第一期', '装修|25.00', '第一期|800.00'],
    ['打油 80，100.50 阿明', '打油|80.00', '阿明|100.50'],
    // 0 开头：右边认得也是一笔
    ['买车 85，000 grab', '买车 grab|85000.00|并'],
    ['买车 85，050 阿明', '买车 阿明|85050.00|并'],
    // 收入写在右边也算；同一段里别笔的收入不算
    ['阿明 12，345 退钱', '阿明 退钱|12345.00|并'],
    ['工资 3000 打油 80，100 阿明', '工资|3000.00', '打油|80.00', '阿明|100.00'],
    ['打油 80 工资 12，345 到手', '打油|80.00', '工资 到手|12345.00|并'],
    // 有一边没有自己的名字：拆不开
    ['80，100 阿明', '阿明|80100.00|并'],
    ['6.9 zus 80，100 阿明', 'Zus|6.90', '阿明|80100.00|并'],
    ['打油 80，100 阿明 停车 5', '打油|80100.00|并', '阿明 停车|5.00'], // 拆了 100 会不见
    // 后面还有别笔、份数写在前面：照拆
    ['打油 80，100 阿明 5 停车', '打油|80.00', '阿明|100.00', '停车|5.00'],
    ['2 kopi 4，150 买菜', '2 kopi|4.00', '买菜|150.00'],
    ['奖金 1，234，567 到手', '奖金 到手|1234567.00|并'],
    ['买车 1，234，567 头期', '买车 头期|1234567.00|并'],
    // 百万：中间那组 0 开头也是同一个数字
    ['奖金 1，000，000', '奖金|1000000.00|并'],
    ['买房 1，050，000 头期，午餐 12', '买房 头期|1050000.00|并', '午餐|12.00'],
    ['买房 2，034，500 阿明', '买房 阿明|2034500.00|并'],
    ['买房 1，000，000，5 停车', '买房|1000000.00|并', '停车|5.00'],
    ['咖啡 1.5，200，300 买房', '咖啡|1.50', '买房|200300.00|并'],
    // 全形的数字、「6 块 9」
    ['打油 ８０，１００ 阿明', '打油|80.00', '阿明|100.00'],
    ['打油 ８０，１２０', '打油|80120.00|并'],
    ['zus 6 块 9，100 阿明', 'Zus|6.90', '阿明|100.00'],
    // 逗号前面的数字不是钱（店名、油号、日期）：不是千分位
    ['7-11，150 零食', '7-11, 零食|150.00'],
    ['打 ron95，100', '打 ron95|100.00'],
    ['zus 5 ron95，100 打油', 'Zus ron95|5.00', '打油|100.00'],
    ['12/8，200 grab', '12/8, grab|200.00'],
    ['早餐，12', '早餐|12.00'],
    // 记不成的照样说清楚，不会坏掉
    ['跑步 80，100 公里', 'amount'],
    ['usd 打油 80，100 阿明', 'foreign'],
    // 小字叫他「逗号后面空一格」：两边都是金额就一定分两笔，没写名字也一样
    ['打油 80， 120', '打油|80.00', '|120.00'],
    ['80， 120', '|80.00', '|120.00'],
    ['工资 12， 345 到手', '工资|12.00', '到手|345.00'],
    ['zus 6 grab 5， 1， 2 停车', 'Zus|6.00', 'Grab|5.00', '|1.00', '停车|2.00'],
    ['mamak18， 120', 'Mamak|18.00', '|120.00'],
    ['zus 5 ron95， 120', 'Zus ron95|5.00', '|120.00'],
    // 有一边不是金额：照旧
    ['zus 5， 3 杯', 'Zus , 3 杯|5.00'],
    ['zus 5 grab 6， 3 杯', 'Zus|5.00', 'Grab , 3 杯|6.00'],
    ['7-11， 5', '7-11|5.00'],
    ['手机 500， 2024', '手机 , 2024|500.00'],
    ['打油 80, 120', '打油 80|120.00'], // 英文逗号照旧
  ];
  const got = rows.map(([text]) => {
    const r = parseNotes(text, { today: TODAY });
    return [text, ...(r.fail ? [r.fail] : r.items.map((x) => `${x.note}|${rm(x.amountMinor)}${x.joined ? '|并' : ''}`))];
  });
  assert.deepEqual(got, rows);
});

test('头期、头款是付钱的说法，不是「几头」', () => same([
  ['买车 5000 头期', '买车 头期|5000.00'],
  ['房子 30000 头款', '房子 头款|30000.00'],
  ['牛 2 头 800', '牛 2 头|800.00'],
]));

test('分期是付钱的说法，不是「几分」；右边是分期、首付、头期、头款、定金、订金的，全形逗号都是一笔（v6.1）', () => {
  const rows = [
    ['手机 2000 分期', '手机 分期|2000.00'],
    ['手机 2000分期', '手机 分期|2000.00'],
    ['手机 24 分期', '手机 分期|24.00'],
    ['手机 2400 12 分期', '手机 12 分期|2400.00'], // 旁边还有别的金额：12 是期数
    ['手机 2000 分期，打油 80', '手机 分期|2000.00', '打油|80.00'],
    ['手机 2400 分 12 期', '手机 分 12 期|2400.00'], // 分几期、几期：是期数，不是钱
    ['手机2400分12期', '手机 分12期|2400.00'],
    ['手机 2400 12 期', '手机 12 期|2400.00'],
    ['手机分 24 期 200', '手机分 24 期|200.00'],
    ['手机 2，400 分 12 期', '手机 分 12 期|2400.00|并'],
    ['手机 2，400 分 12 期，打油 80', '手机 分 12 期|2400.00|并', '打油|80.00'],
    ['手机 12，400 分 12 期', '手机 分 12 期|12400.00|并'],
    ['手机 12，400 12 期', '手机 12 期|12400.00|并'],
    ['手机 12，400 12 分期', '手机 12 分期|12400.00|并'],
    ['手机 分 12 期', 'amount'],
    ['考试 90 分期末', 'amount'],
    ['考试 100 分期末聚餐 50', '考试 100 分期末聚餐|50.00'], // 期末、期中：前面那个是几分
    ['书 30 期中考', '书 期中考|30.00'],
    ['手机 12，999 分期', '手机 分期|12999.00|并'],
    ['手机 12，999块分期', '手机 分期|12999.00|并'],
    ['手机 12,999 分期', '手机 分期|12999.00'],
    ['手机 12，999 首付', '手机 首付|12999.00|并'],
    ['手机 12，999 首付，打油 80', '手机 首付|12999.00|并', '打油|80.00'],
    ['买车 12，500 头期', '买车 头期|12500.00|并'],
    ['买车 12，500 头款', '买车 头款|12500.00|并'],
    ['冷气 12，800 定金', '冷气 定金|12800.00|并'],
    ['冷气 12，800 订金', '冷气 订金|12800.00|并'],
    ['打油 80，120 停车', '打油|80.00', '停车|120.00'], // 别的字照旧
  ];
  const got = rows.map(([text]) => { const r = parseNotes(text, { today: TODAY }); return [text, ...(r.fail ? [r.fail] : r.items.map((x) => `${x.note}|${rm(x.amountMinor)}${x.joined ? '|并' : ''}`))]; });
  assert.deepEqual(got, rows);
});

test('前面有总数、又写了分期的：后面的「每月、每个月、每期、一期」加数字只是说明，不记（v6.1）', () => {
  const rows = [
    ['手机 2400 分 12 期 每月 200', '手机 分 12 期 每月 200|2400.00'],
    ['手机 2400 12 期 每月 200', '手机 12 期 每月 200|2400.00'],
    ['手机 2400 分期 每月 200', '手机 分期 每月 200|2400.00'],
    ['手机 2400 12 分期 每月 200', '手机 12 分期 每月 200|2400.00'],
    ['手机 2400 分期 12 期 每月 200', '手机 分期 12 期 每月 200|2400.00'],
    ['手机2400分12期每月200', '手机 分12期每月200|2400.00'],
    ['手机 2400 分 12 期 每个月 200', '手机 分 12 期 每个月 200|2400.00'],
    ['手机 2400 分 12 期 每期 200', '手机 分 12 期 每期 200|2400.00'],
    ['手机 2400 分 12 期 一期 200', '手机 分 12 期 一期 200|2400.00'],
    ['手机 2400 分 12 期 一个月 200', '手机 分 12 期 一个月 200|2400.00'],
    ['手机 2400 分 12 期 每月还 200', '手机 分 12 期 每月还 200|2400.00'],
    ['手机 2400 分 12 期 每月 200 每期 200', '手机 分 12 期 每月 200 每期 200|2400.00'],
    ['手机 2400 分 12 期 每月 RM200.00', '手机 分 12 期 每月 RM200.00|2400.00'], // 说明写得再像钱也一样
    ['手机 2400 分 12 期 每月 200 块', '手机 分 12 期 每月 200 块|2400.00'],
    ['手机 2400 分 12 期，每月 200', '手机 分 12 期,每月 200|2400.00'],
    ['手机 2，400 分 12 期，每月 200', '手机 分 12 期,每月 200|2400.00|并'],
    ['手机 14，400 分 12 期 每月 1，200', '手机 分 12 期 每月 1，200|14400.00|并'],
    ['昨天 手机 2400 分 12 期 每月 200', '手机 分 12 期 每月 200|2400.00'],
    // 分几期写在别的地方
    ['手机 2400 每月 200 分 12 期', '手机 每月 200 分 12 期|2400.00'],
    ['手机 2400 每月 200，12 期', '手机 每月 200, 12 期|2400.00'],
    ['手机 分 12 期 2400 每月 200', '手机 分 12 期 每月 200|2400.00'],
    ['分期 手机 2400，每月 200', '分期 手机 ,每月 200|2400.00'],
    ['2400 手机 分 12 期 每月 200', '手机 分 12 期 每月 200|2400.00'],
    ['昨天 2400 手机 分 12 期 每月 200', '手机 分 12 期 每月 200|2400.00'],
    ['手机 2030 分 12 期 每月 170，午餐 12', '手机 分 12 期 每月 170|2030.00', '午餐|12.00'], // 2030 在这里是钱，不是年份
    // 前后还有别的账
    ['手机 2400 分 12 期，每月 200，午餐 12', '手机 分 12 期,每月 200|2400.00', '午餐|12.00'],
    ['手机 2400 分 12 期 每月 200 打油 80', '手机 分 12 期 每月 200|2400.00', '打油|80.00'],
    ['手机 2400 分 12 期 每月 200，120 停车', '手机 分 12 期 每月 200|2400.00', '停车|120.00'],
    ['手机 2400 分 12 期 每月 200， 120 停车', '手机 分 12 期 每月 200|2400.00', '停车|120.00'],
    ['打油 80，手机 2400 分 12 期 每月 200', '打油|80.00', '手机 分 12 期 每月 200|2400.00'],
    ['打油 80 手机 2400 分 12 期，每月 200', '打油|80.00', '手机 分 12 期,每月 200|2400.00'],
    ['2 手机 2400 分 12 期 每月 200', '2 手机 分 12 期 每月 200|2400.00'],
    ['2 手机 2400 分 12 期，每月 200', '2 手机 分 12 期,每月 200|2400.00'],
    ['2 手机 2400 分 12 期 每月 200 打油 80', '2 手机 分 12 期 每月 200|2400.00', '打油|80.00'],
    ['2400 手机 分 12 期 每月 200 12 午餐', '手机 分 12 期 每月 200|2400.00', '午餐|12.00'],
    ['paid 2400 for phone 分 12 期 每月 200 and toll 6.5', 'Phone 分 12 期 每月 200|2400.00', 'Toll|6.50'],
    ['手机 2400 分 12 期 每月 200，首付 500', '手机 分 12 期 每月 200|2400.00', '首付|500.00'],
    ['手机 2400 每月 200 分 12 期 打油 80', '手机 每月 200 分 12 期|2400.00', '打油|80.00'],
    // 后面那个「每月」是别的事：照记
    ['手机 2400 分 12 期 每月 200 房租 每月 800', '手机 分 12 期 每月 200|2400.00', '房租 每月|800.00'],
    ['手机 2400 分 12 期 每月 200 冷气 1200 每月 100', '手机 分 12 期 每月 200|2400.00', '冷气|1200.00', '每月|100.00'],
    ['手机 2400 每月 200 冷气 1200 分 12 期', '手机|2400.00', '每月|200.00', '冷气 分 12 期|1200.00'],
    ['手机 分 12 期 300 冷气 1200 每月 100', '手机 分 12 期|300.00', '冷气|1200.00', '每月|100.00'],
    ['分 12 期，冷气 1200 每月 100', '分 12 期,冷气|1200.00', '每月|100.00'],
    ['第 12 期末 补习 500 每月 200', '第 12 期末 补习|500.00', '每月|200.00'], // 期末不是分期
    // 没有总数：照记
    ['手机 分 12 期 每月 200', '手机 分 12 期 每月|200.00'],
    ['手机 12 分期 每月 200', '手机 12 分期 每月|200.00'],
    ['手机 分期 每月 200', '手机 分期 每月|200.00'],
    ['手机 每月 200 分 12 期', '手机 每月 分 12 期|200.00'],
    ['打油 80 手机 分 12 期 每月 200', '打油|80.00', '手机 分 12 期 每月|200.00'],
    ['打油 80，手机 分 12 期 每月 200', '打油|80.00', '手机 分 12 期 每月|200.00'],
    ['打油 280 手机 分 12 期 每月 200', '打油|280.00', '手机 分 12 期 每月|200.00'],
    ['280 打油，手机 分 12 期 每月 200', '打油|280.00', '手机 分 12 期 每月|200.00'],
    ['打油 180 分期 每月 200', '打油|180.00', '分期 每月|200.00'], // 比每月还少、一样多，不会是总数
    ['手机 200 分 12 期 每月 200', '手机|200.00', '分 12 期 每月|200.00'],
    // 跟分期没关系：照旧
    ['房租 每月 800', '房租 每月|800.00'],
    ['冷气 1200 每月 100', '冷气|1200.00', '每月|100.00'],
    ['手机 2400 分 12 期 房租 每月 800', '手机|2400.00', '分 12 期 房租 每月|800.00'],
    ['手机 2400 分 12 期，房租 每月 800', '手机 分 12 期|2400.00', '房租 每月|800.00'],
    ['手机 2400 分 12 期 打油 80', '手机|2400.00', '分 12 期 打油|80.00'],
  ];
  const got = rows.map(([text]) => { const r = parseNotes(text, { today: TODAY }); return [text, ...(r.fail ? [r.fail] : r.items.map((x) => `${x.note}|${rm(x.amountMinor)}${x.joined ? '|并' : ''}`))]; });
  assert.deepEqual(got, rows);
});

test('中间都没空格：两位数后面黏着认得的字、字后面又黏着数字，才是两笔；型号、店名、几杯照旧（v6.1）', () => same([
  ['打油80toll6.5', '打油|80.00', 'Toll|6.50'],
  ['打油80Toll6.5', '打油|80.00', 'Toll|6.50'],
  ['mamak18toll6.5', 'Mamak|18.00', 'Toll|6.50'],
  ['午餐12.5toll6.5grab9', '午餐|12.50', 'Toll|6.50', 'Grab|9.00'],
  ['kopi2.5toll6', 'Kopi|2.50', 'Toll|6.00'],
  ['在7eleven 买水 2.5', '在7eleven 买水|2.50'],
  ['在7eleven买水2.5', '在7eleven买水|2.50'],
  ['7eleven5.5', '7eleven|5.50'],
  ['小米14ultra3999', '小米14ultra|3999.00'],
  ['华为mate60pro6999', '华为mate60pro|6999.00'],
  ['买2kopi4.4', '买2kopi|4.40'],
  ['99speedmart35', '99speedmart|35.00'],
  ['ron95toll6.5', 'Ron95toll|6.50'],
  ['双11shopee200', '双11shopee|200.00'], // 数字前面那个字也要认得，才知道是钱：双 11、usj10、level10 都不是
  ['双12lazada99', '双12lazada|99.00'],
  ['airbus320shopee50', 'Airbus320shopee|50.00'], // 要整个字一样，不是最后几个字母一样
  ['Mamak18toll6.5', 'Mamak|18.00', 'Toll|6.50'],
  ['午餐2kopi4.4', '午餐2kopi|4.40'], // 一位数的多半是几杯
  ['usj10grab8', 'Usj10grab|8.00'],
  ['level10parking6', 'Level10parking|6.00'],
  ['samsung24lazada3999', 'Samsung24lazada|3999.00'],
  ['昨天打油80toll6.5', '打油|80.00', 'Toll|6.50'],
  ['老街12.5toll6.5', '老街|12.50', 'Toll|6.50'], // 写到仙的，一看就是钱
  ['打油80toll', 'amount'],
  // 只空一格的也一样
  ['打油 80toll6.5', '打油|80.00', 'Toll|6.50'],
  ['打油80toll 6.5', '打油|80.00', 'Toll|6.50'],
  ['grab 12toll 6.5', 'Grab|12.00', 'Toll|6.50'],
  ['午餐12grab 8', '午餐|12.00', 'Grab|8.00'],
  ['小米14ultra 3999', '小米14ultra|3999.00'],
  ['双11shopee 200', '双11shopee|200.00'],
  ['usj 10grab 8', 'Usj 10grab|8.00'],
  ['shell 95petrol 50', 'Shell 95petrol|50.00'], // 95、97 是几号油
  ['打油97shell50', '打油97shell|50.00'],
]));

test('写到 1000 字、故意凑很难认的，也不会卡住', () => {
  const nums = (head) => { let s = head; for (let i = 1; s.length < 990; i += 1) s += `, ${i}`; return s; };
  for (const t of [nums('a'.repeat(500)), nums('abc'), '12，'.repeat(330), 'abcd12 '.repeat(140), 'a 1，345 b、'.repeat(100), 'a 12，345 b 1 '.repeat(70), 'a 12， '.repeat(160), `a 1${'，000'.repeat(240)}`]) {
    const at = process.cpuUsage(); // 看用掉的 CPU，不看钟：全套同时跑、电脑忙的时候，钟会多算排队的时间
    parseNotes(t, { today: TODAY });
    const ms = process.cpuUsage(at).user / 1000;
    assert.ok(ms < 400, `${t.slice(0, 8)}… ${Math.round(ms)} ms`);
  }
});

test('日期带到后面没写日期的那几笔，碰到新的日期才换；时段只跟着写了日期的句子拿掉', () => {
  assert.deepEqual(show('昨天 aeon 88.6，停车 3，今天 zus 5'), ['Aeon|88.60|shopping|12-30', '停车|3.00|transport|12-30', 'Zus|5.00|food']);
  assert.deepEqual(show('昨天晚上 宵夜 20 早上 kopi 3'), ['宵夜|20.00|food|12-30', 'Kopi|3.00|food|12-30']);
  assert.deepEqual(show('zus 5，昨天 grab 12', { day: '2026-12-08' }), ['Zus|5.00|food|12-08', 'Grab|12.00|transport|12-30']);
  assert.deepEqual(names('昨天中午饭 12 早餐 5'), ['中午饭|12.00', '早餐|5.00']);
});

test('一次最多 10 笔，再多的整段留着（日期也带着）；刚好 10 笔不留', () => {
  assert.equal(NOTES_MAX, 10);
  const ten = Array.from({ length: 10 }, (_, i) => `zus ${i + 1}`).join('，');
  assert.deepEqual([parseNotes(ten, { today: TODAY }).items.length, parseNotes(ten, { today: TODAY }).rest], [10, '']);
  const r = parseNotes(`昨天 ${ten}，grab 12，kfc 8`, { today: TODAY });
  assert.deepEqual([r.items.length, r.items[9].amountMinor, r.rest], [10, 1000, '昨天 grab 12,kfc 8']);
  assert.deepEqual(show(r.rest), ['Grab|12.00|transport|12-30', 'Kfc|8.00|food|12-30']);
  // 留着的那段里当成一笔的全形逗号不换成英文的：再送一次还是有记号
  const { rest } = parseNotes(`${ten}，房租 1，200`, { today: TODAY });
  assert.deepEqual([rest, parseNotes(rest, { today: TODAY }).items[0].joined], ['房租 1，200', true]);
});

test('有一段记不成，整句都不记：外币、太大、没有金额', () => {
  for (const [t, why] of [['打油 80，lunch usd 5', 'foreign'], ['zus 6.9，grab 99999999999', 'big'], ['打油，停车', 'amount'], ['', 'amount']]) assert.deepEqual(parseNotes(t, { today: TODAY }), { fail: why }, t);
});

test('text：每一笔只有自己那一段（问 AI 用），不会把整句送出去', () => {
  assert.deepEqual(parseNotes('刚刚打油 RM80，过 Toll RM6.50', { today: TODAY }).items.map((x) => x.text), ['刚刚打油 RM80', '过 Toll RM6.50']);
});

// ---------- 内建的字 ----------
const word = (note, kind = 'expense', cats = CATS) => wordCategory({ note, kind }, cats);

test('wordCategory：英文要整个词、长的赢、不分大小写；都没中才看名字最后一个字', () => {
  const rows = [
    ['KFC', 'food'], ['business class', null], ['bus 750', 'transport'], ['ShopeeFood', 'food'], ['shopee', 'shopping'],
    ['Mr DIY', 'shopping'], ['Air Selangor', 'bills'], ['H&M', 'shopping'], ['Yes 5G', 'bills'], ['停车费', 'transport'],
    ['鸡饭', 'food'], ['拉面', 'food'], ['肉骨茶', 'food'], ['蒸鱼', 'food'], ['mcd parking', 'transport'], ['parking mcd', 'transport'], ['所得税', 'bills'], ['面试', null], ['茶几', null], ['理发', null], ['', null],
  ];
  assert.deepEqual(rows.map(([n]) => [n, word(n)]), rows);
});

test('wordCategory：收入、支出各看各的；那个分类不在了就跳过，换下一个中的', () => {
  assert.deepEqual([word('工资', 'income'), word('花红', 'income'), word('Bonus', 'income'), word('refund', 'income')], ['salary', 'bonus', 'bonus', null]);
  assert.equal(word('午餐', 'income'), null);
  assert.equal(word('salary', 'expense'), null);
  const without = (id) => CATS.filter((c) => c.id !== id);
  assert.equal(word('zus', 'expense', without('food')), null);
  assert.equal(word('鸡饭', 'expense', without('food')), null);
  assert.equal(word('shopeefood grab', 'expense'), 'food');
  assert.equal(word('shopeefood grab', 'expense', without('food')), 'transport');
});

// ---------- 常记的 ----------
let seq = 0;
const tx = (note, amount, on, o = {}) => ({ id: `t${seq += 1}`, kind: 'expense', amount_minor: amount, category_id: 'food', occurred_on: on, note, created_at: `${on}T01:00:00.000Z`, deleted: false, ...o });
const often = (txs, cats = CATS) => oftenNoted(txs, { today: TODAY, cats }).map((r) => [r.note, r.amountMinor, r.categoryId, r.kind]);
const times = (n, note, amount, o) => Array.from({ length: n }, (_, i) => tx(note, amount, `2026-12-${String(10 + i)}`, o));

test('oftenNoted：名字、金额都一样 3 次以上才算，次数多的在前，最多 3 列；写法、分类照最近那次', () => {
  assert.deepEqual(often([...times(2, 'Kopi', 220)]), []);
  assert.deepEqual(often([...times(3, 'Kopi', 220)]), [['Kopi', 220, 'food', 'expense']]);
  assert.deepEqual(often([...times(2, 'Kopi', 220), tx('Kopi', 230, '2026-12-20')]), [], '金额不一样');
  assert.deepEqual(often([...times(3, 'a', 100), ...times(5, 'b', 100), ...times(4, 'c', 100), ...times(3, 'd', 100, { created_at: '2026-12-29T01:00:00.000Z' })]).map((r) => r[0]), ['b', 'c', 'd'], '次数一样，最近的在前');
  assert.deepEqual(often([...times(4, 'a', 100), ...times(3, 'b', 100).map((r) => ({ ...r, occurred_on: '2026-12-30' }))]).map((r) => r[0]), ['a', 'b'], '先比次数，不是比日子');
  assert.deepEqual(often([...times(2, 'x', 100), ...times(2, 'x', 100, { kind: 'income', category_id: 'side' })]), [], '收入、支出分开数');
  assert.deepEqual(often([tx('KOPI  o', 220, '2026-12-20', { category_id: 'other' }), tx('kopi O', 220, '2026-12-22', { category_id: 'fun' }), tx('kopi o', 220, '2026-12-01')]), [['kopi O', 220, 'fun', 'expense']]);
});

test('oftenNoted：自动记的、删掉的、90 天以前的、没写名字的、还没到的不算；分类不在了就放「其他」', () => {
  assert.deepEqual(often(times(3, 'TNG 停车', 300, { via: 'tng' })), []);
  assert.deepEqual(often(times(3, 'x', 300, { category_id: 'auto_tng' })), []);
  assert.deepEqual(often(times(3, 'x', 300, { deleted: true })), []);
  assert.deepEqual(often(times(3, '车贷', 80000).map((r, i) => ({ ...r, id: paymentTxId('0f8fad5b-d9cb-469f-a165-70867728950e', `2026-${10 + i}`) }))), [], '卡包「我还了」记的：再记一次不会算还了');
  assert.deepEqual(often(times(3, '', 300)), []);
  assert.deepEqual(often([...times(2, 'x', 300), tx('x', 300, '2026-10-01')]), [], '91 天前');
  assert.equal(often([...times(2, 'x', 300), tx('x', 300, '2026-10-02')]).length, 1, '90 天前算');
  assert.deepEqual(often([...times(2, 'x', 300), tx('x', 300, '2027-01-05')]), []);
  assert.deepEqual(often(times(3, 'x', 300, { category_id: 'gone' })), [['x', 300, 'other', 'expense']]);
  assert.deepEqual(often(times(3, '家教', 20000, { kind: 'income', category_id: 'side' })), [['家教', 20000, 'side', 'income']]);
});
