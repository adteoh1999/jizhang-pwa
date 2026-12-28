// TNG 自动记账 Task 3：TNG 通知文字规则（纯函数）。测试资料全部是假店名、假人名。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TNG_DROP_WORDS, TNG_MONEY_WORDS, tngNormalize, tngParse, tngRmAmounts, tngSafeNote,
} from '../supabase/functions/_shared/tng-parse.ts';
import { SHARED_IMPORT_FORBIDDEN } from '../scripts/build-functions.mjs';
// Task 11（TNG 充话费）新加的 export（用命名空间取：还没有的名字是 undefined，各条测试自己红，不会整档载入失败）
import * as tngTopupMod from '../supabase/functions/_shared/tng-parse.ts';
const { TNG_TOPUP_NAME, TNG_RELOAD_WORDS, TNG_DEDUCT_WORDS, TNG_REFUND_WORDS } = tngTopupMod;

const pay = (amountMinor, merchant) => ({ type: 'pay', amountMinor, merchant });
const unknown = (rmMinor, moneyish) => ({ type: 'unknown', rmMinor, moneyish });

test('_shared/tng-parse.ts 不 import 别的档（打包规则）', () => {
  const src = readFileSync(new URL('../supabase/functions/_shared/tng-parse.ts', import.meta.url), 'utf8');
  assert.equal(SHARED_IMPORT_FORBIDDEN.test(src), false);
});

// ---------- 词表（用测试锁住，不留给正则自由发挥） ----------
test('词表：要丢的字眼一字不差', () => {
  assert.deepEqual([...TNG_DROP_WORDS], [
    'points', 'point', '积分', '优惠券', 'coupon', 'coupons', 'kupon', 'voucher', 'vouchers', 'baucar', '广告',
    'promo', 'promos', 'promosi', '充值', '储值',
    'reload', 'top up', 'top-up', 'topup', 'tambah nilai', '失败', 'failed', 'unsuccessful', 'gagal',
  ]);
});

test('词表：付款／转账／汇款／退款类字眼一字不差（退款、回扣、回赠不在丢掉清单）', () => {
  assert.deepEqual([...TNG_MONEY_WORDS], [
    '支付', '付款', '转账', '汇款', '退款', '回扣', '回赠', 'paid', 'payment', 'transfer', 'refund', 'cashback', 'rebate',
    'bayar', 'pembayaran', 'pindahan', 'terima', 'bayaran balik',
  ]);
  for (const w of ['退款', '回扣', '回赠']) assert.equal(TNG_DROP_WORDS.includes(w), false, w);
});

test('词表：都是小写', () => {
  for (const w of [...TNG_DROP_WORDS, ...TNG_MONEY_WORDS]) assert.equal(w, w.toLowerCase(), w);
});

// ---------- tngNormalize ----------
test('正规化：NFKC（全形变半形）、各种空白变一个空格、去头尾空白', () => {
  assert.equal(tngNormalize('  ＲＭ１６.４０\u00a0给\u3000\u3000ＦＡＫＥ\n\t店  '), 'RM16.40 给 FAKE 店');
});

test('正规化：「…」一律变成「...」', () => {
  assert.equal(tngNormalize('FAKE KOPI SD…'), 'FAKE KOPI SD...');
  assert.equal(tngNormalize('FAKE KOPI SD...'), 'FAKE KOPI SD...');
});

test('正规化：拿掉其他控制字元与半个表情符号（Postgres 会拒），完整表情符号保留', () => {
  assert.equal(tngNormalize('FAKE\u0000 \ud800SHOP 😀'), 'FAKE SHOP 😀');
});

test('正规化：再正规化一次结果不变', () => {
  const once = tngNormalize(' ＲＭ５ …\u00a0x ');
  assert.equal(tngNormalize(once), once);
});

// ---------- 付款：用户贴来的三种句子（店名换成假的） ----------
test('付款③：您已经支付了 RM52.35 至 FAKE MART CITY。', () => {
  assert.deepEqual(tngParse('您已经支付了 RM52.35 至 FAKE MART CITY。'), pay(5235, 'FAKE MART CITY'));
});

test('付款①：您已支付了FAKESHOP RM60.42（商家在前）', () => {
  assert.deepEqual(tngParse('您已支付了FAKESHOP RM60.42'), pay(6042, 'FAKESHOP'));
});

test('付款②：您已支付了RM16.40给 FAKE KOPI SDN BHD。', () => {
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE KOPI SDN BHD。'), pay(1640, 'FAKE KOPI SDN BHD'));
});

// ---------- 付款：变化 ----------
test('付款：已经＋给、千分位金额 RM1,234.50 → 123450', () => {
  assert.deepEqual(tngParse('您已经支付了RM1,234.50给 甲乙店'), pay(123450, '甲乙店'));
});

test('付款：已＋至也可以（「已／已经」「给／至」互换）', () => {
  assert.deepEqual(tngParse('您已支付了 RM52.35 至 FAKE MART CITY。'), pay(5235, 'FAKE MART CITY'));
  assert.deepEqual(tngParse('您已经支付了RM16.40给 FAKE KOPI。'), pay(1640, 'FAKE KOPI'));
  assert.deepEqual(tngParse('您已经支付了FAKESHOP RM60.42'), pay(6042, 'FAKESHOP'));
});

test('付款：RM16 → 1600、RM16.4 → 1640', () => {
  assert.deepEqual(tngParse('您已支付了RM16给 FAKE KOPI。'), pay(1600, 'FAKE KOPI'));
  assert.deepEqual(tngParse('您已支付了RM16.4给 FAKE KOPI。'), pay(1640, 'FAKE KOPI'));
});

test('付款：结尾是「.」、没有句号都可以', () => {
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE KOPI.'), pay(1640, 'FAKE KOPI'));
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE KOPI'), pay(1640, 'FAKE KOPI'));
  assert.deepEqual(tngParse('您已支付了FAKESHOP RM60.42。'), pay(6042, 'FAKESHOP'));
  assert.deepEqual(tngParse('您已支付了FAKESHOP RM60.42.'), pay(6042, 'FAKESHOP'));
});

test('付款：商家被截断带「…」或「...」→ 一律是「...」，而且保留不当句号去掉', () => {
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE KOPI SD…'), pay(1640, 'FAKE KOPI SD...'));
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE KOPI SD...'), pay(1640, 'FAKE KOPI SD...'));
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE KOPI SD…。'), pay(1640, 'FAKE KOPI SD...'));
  assert.deepEqual(tngParse('您已支付了FAKE KOPI SD… RM16.40'), pay(1640, 'FAKE KOPI SD...'));
});

test('付款：商家里的「.」只去结尾那一个', () => {
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE SDN. BHD.'), pay(1640, 'FAKE SDN. BHD'));
});

test('付款：商家头尾空白与结尾「。」去掉', () => {
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE KOPI 。'), pay(1640, 'FAKE KOPI'));
});

test('付款：全形 ＲＭ１６.４０给 ＦＡＫＥ → 1640', () => {
  assert.deepEqual(tngParse('您已支付了ＲＭ１６.４０给 ＦＡＫＥ'), pay(1640, 'FAKE'));
});

test('付款：不换行空格 RM\\u00a016.40 → 1640', () => {
  assert.deepEqual(tngParse('您已支付了RM\u00a016.40给 FAKE KOPI。'), pay(1640, 'FAKE KOPI'));
  assert.deepEqual(tngParse('您已支付了\u202fRM16.40\u2009给\u3000FAKE KOPI。'), pay(1640, 'FAKE KOPI'));
});

test('付款：没逗号的四位数 RM1234.50（商家在前）', () => {
  assert.deepEqual(tngParse('您已支付了FAKESTACK RM1234.50'), pay(123450, 'FAKESTACK'));
});

test('付款：商家名含 kod／tac／reload／point 也照样是付款', () => {
  assert.deepEqual(tngParse('您已支付了RM20.00至 FAKE KODAK 2025。'), pay(2000, 'FAKE KODAK 2025'));
  assert.deepEqual(tngParse('您已支付了RM1000.00至 TACO FAKE。'), pay(100000, 'TACO FAKE'));
  assert.deepEqual(tngParse('您已支付了RM10.00给 FAKE RELOAD SHOP。'), pay(1000, 'FAKE RELOAD SHOP'));
  assert.deepEqual(tngParse('您已支付了RM8.00给 CHECKPOINT FAKE。'), pay(800, 'CHECKPOINT FAKE'));
});

test('顺序：整句付款先比，商家像验证码（TAC＋4 位数字）也还是付款', () => {
  assert.deepEqual(tngParse('您已支付了RM20.00至 TAC 1988 FAKE。'), pay(2000, 'TAC 1988 FAKE'));
});

// ---------- 付款：金额不合格 → 不是付款 ----------
test('金额 0 → unknown（0 不收进 rmMinor）', () => {
  assert.deepEqual(tngParse('您已支付了RM0.00给 X'), unknown(null, true));
});

test('金额超过 9999999999 仙 → unknown；刚好上限还是付款', () => {
  assert.deepEqual(tngParse('您已支付了RM100,000,000.00给 FAKE'), unknown(null, true));
  assert.deepEqual(tngParse('您已支付了RM99,999,999.99给 FAKE'), pay(9999999999, 'FAKE'));
});

test('金额格式不对（三位小数、千分位不对）→ 不是付款', () => {
  assert.equal(tngParse('您已支付了RM12.345给 FAKE').type, 'unknown');
  assert.equal(tngParse('您已支付了RM1,23给 FAKE').type, 'unknown');
});

test('商家是空的 → 不是付款', () => {
  assert.deepEqual(tngParse('您已支付了RM16.40给 。'), unknown(1640, true));
});

test('前后多了别的字 → 不是整句、不是付款', () => {
  assert.equal(tngParse('提醒：您已支付了RM16.40给 FAKE KOPI。').type, 'unknown');
  assert.equal(tngParse('您支付了RM16.40给 FAKE KOPI。').type, 'unknown');
});

// ---------- 收到转账 ----------
test('转账：张三已转账 RM 300.00 给您。', () => {
  assert.deepEqual(tngParse('张三已转账 RM 300.00 给您。'), { type: 'transfer_in', amountMinor: 30000, name: '张三' });
});

test('转账：已经＋至、没空格、没句号', () => {
  assert.deepEqual(tngParse('李四已经转账RM1,000至您'), { type: 'transfer_in', amountMinor: 100000, name: '李四' });
});

test('转账：名字被截断带「…」保留成「...」', () => {
  assert.deepEqual(tngParse('FAKE PERSON NAM… 已转账 RM 5 给您。'),
    { type: 'transfer_in', amountMinor: 500, name: 'FAKE PERSON NAM...' });
});

test('转账：金额 0 → unknown', () => {
  assert.equal(tngParse('张三已转账 RM 0 给您。').type, 'unknown');
});

// 用户 2026-12-25：TNG 在后面多了一句「点击此处查看交易详情。」，前半句照旧
test('转账：后面多一句「点击此处查看交易详情。」→ 照样认得（句号、空格、换行可有可无，全形、看不见的字也一样）', () => {
  const want = { type: 'transfer_in', amountMinor: 30000, name: '张三' };
  for (const s of ['张三已转账RM300.00 给您。点击此处查看交易详情。', '张三已转账 RM 300.00 给您。点击此处查看交易详情', '张三已转账 RM 300.00 给您 点击此处查看交易详情。',
    '张三已经转账RM300至您。 点击此处查看交易详情.', '张三已转账 RM 300.00 给您。\n点击此处查看交易详情。', '张三已转账 ＲＭ３００．００ 给您。点击此处查看交易详情。',
    `张三已转账 RM 300.00 给您。点击此处${String.fromCharCode(0x200b)}查看交易详情。`]) {
    assert.deepEqual(tngParse(s), want, JSON.stringify(s));
  }
  assert.deepEqual(tngParse('FAKE PERSON 账户号码 0000000000 已转账 RM100.00 给您。点击此处查看交易详情。'), { type: 'transfer_in', amountMinor: 10000, name: 'FAKE PERSON' });
});

test('转账：只放行那一句，别的尾巴照旧看不懂', () => {
  for (const tail of ['点击此处查看。', '点击此处查看交易详情。优惠多多', '点击此处查看交易详情。。', '请点击此处查看交易详情。', '点击此处查看交易详情。点击此处查看交易详情。', '，点击此处查看交易详情。', '更多详情，请前往交易记录页面。']) {
    assert.equal(tngParse(`张三已转账 RM 300.00 给您。${tail}`).type, 'unknown', tail);
  }
  assert.equal(tngParse('您已转账 RM 300.00 给张三。点击此处查看交易详情。').type, 'unknown');
  assert.equal(tngParse('张三已转账 RM 300.00 给您点击此处查看交易详情。').type, 'unknown', '黏着的不拿');
  assert.equal(tngParse('张三已转账 RM 0 给您。点击此处查看交易详情。').type, 'unknown');
});

// 用户 2026-12-25：别的通知最后面刚好是这一句，也先拿掉再认（不然店名会带着它）；不是刚好这一句的一个字都不动
test('最后面刚好是「点击此处查看交易详情。」→ 店名、对方的名字不带着它；每一种写法的结果都跟没有这句一样', () => {
  const tail = '点击此处查看交易详情';
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE KOPI。点击此处查看交易详情。'), pay(1640, 'FAKE KOPI'));
  assert.deepEqual(tngParse('RM 26.00已成功汇款到 FAKE PERSON。点击此处查看交易详情。'), pay(2600, 'FAKE PERSON'));
  for (const s of ['您已支付了FAKESHOP RM60.42。', '您已支付了RM16.40给 FAKE KOPI SDN BHD。', '您已经支付了 RM52.35 至 FAKE SDN. BHD.', '您已支付了RM5.00给 FAKE KOP…',
    'RM 26.00已成功汇款到 FAKE PERSON。', `${QR}。`, `${RFID}。`, TOPUP, pendText('FAKE TELCO', { name: 'X' }), CANCEL_TEXT, '张三已转账 RM 300.00 给您。', '您已支付了RM100.00给 FAKE 账户号码 00000。']) {
    const want = tngParse(s);
    assert.notEqual(want.type, 'unknown', s);
    for (const end of [` ${tail}。`, `\n${tail}。`, ` ${tail}`, ` ${tail}.`]) assert.deepEqual(tngParse(s + end), want, JSON.stringify(s + end));
    if (/[。.]$/.test(s)) assert.deepEqual(tngParse(`${s}${tail}。`), want, `${s} 紧接着`);
  }
});

test('不是刚好这一句 → 一个字都不动：多一个字、少几个字、在中间、写了两次、黏在店名后面、整则只有这句', () => {
  for (const name of ['FAKE KOPI。请点击此处查看交易详情', 'FAKE KOPI。点击此处查看', 'FAKE KOPI。点击此处查看交易详情。谢谢', '点击此处查看交易详情。FAKE KOPI', 'FAKE KOPI点击此处查看交易详情', 'FAKE KOPI。点击此处查看详情']) {
    assert.deepEqual(tngParse(`您已支付了RM16.40给 ${name}。`), pay(1640, name), name);
  }
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE KOPI。点击此处查看交易详情。点击此处查看交易详情。'), pay(1640, 'FAKE KOPI。点击此处查看交易详情'), '只拿掉最后那一次');
  assert.deepEqual(tngParse('点击此处查看交易详情。'), unknown(null, false));
  assert.equal(tngNormalize('您已支付了RM16.40给 FAKE KOPI。点击此处查看交易详情。'), '您已支付了RM16.40给 FAKE KOPI。点击此处查看交易详情。', '去重、送 AI 用的整句照旧');
});

// ---------- 要丢的 ----------
test('丢掉：积分通知', () => {
  assert.deepEqual(tngParse("You've received 16 points from your transaction of RM16.40"), { type: 'drop' });
});

test('丢掉：优惠券', () => {
  assert.deepEqual(tngParse('这张优惠券即将售罄，快去兑换 >⚡'), { type: 'drop' });
  assert.deepEqual(tngParse('优惠券 RM5 立减'), { type: 'drop' });
});

test('丢掉：英文字眼不分大小写、多字词', () => {
  assert.deepEqual(tngParse('Top Up RM50.00 berjaya'), { type: 'drop' });
  assert.deepEqual(tngParse('TOPUP RM50'), { type: 'drop' });
  assert.deepEqual(tngParse('Tambah nilai RM50 berjaya'), { type: 'drop' });
  assert.deepEqual(tngParse('Payment FAILED RM5'), { type: 'drop' });
  assert.deepEqual(tngParse('Anda dapat 100points'), { type: 'drop' });   // 前面是数字不算接续
});

test('丢掉：英文字眼要整个词（CHECKPOINT 不算 point、PROMOTION 不算 promo、RELOADED 不算 reload）', () => {
  assert.deepEqual(tngParse('CHECKPOINT FAKE 欢迎光临'), unknown(null, false));
  assert.deepEqual(tngParse('FAKE PROMOTION 今天开始'), unknown(null, false));
  assert.deepEqual(tngParse('FAKE RELOADED 开张'), unknown(null, false));
  assert.deepEqual(tngParse('FAKE RELOAD SHOP 开张'), { type: 'drop' });
});

test('丢掉：中文字眼照包含比对', () => {
  assert.deepEqual(tngParse('FAKE充值成功'), { type: 'drop' });
});

// ---------- 验证码 ----------
test('验证码：中文、TAC', () => {
  assert.deepEqual(tngParse('您的验证码是 123456，请勿告诉他人'), { type: 'otp' });
  assert.deepEqual(tngParse('Your TAC is 654321'), { type: 'otp' });
});

test('验证码：OTP 紧接数字、数字在前、kod（马来文）', () => {
  assert.deepEqual(tngParse('Your OTP123456'), { type: 'otp' });
  assert.deepEqual(tngParse('123456 is your OTP'), { type: 'otp' });
  assert.deepEqual(tngParse('Kod anda: 4321'), { type: 'otp' });
});

test('验证码：otp／tac／kod 前后接英文字母不算（HOTPOT、TACO、KODAK、FAKETAC）', () => {
  assert.deepEqual(tngParse('FAKE HOTPOT 8888 开张'), unknown(null, false));
  assert.deepEqual(tngParse('Selamat datang ke TACO FAKE 1234'), unknown(null, false));   // 后面接字母
  assert.deepEqual(tngParse('FAKE KODAK 2025 新品'), unknown(null, false));
  assert.deepEqual(tngParse('FAKETAC 1234 开张'), unknown(null, false));   // 前面接字母
  // 数字在前的写法也一样
  assert.deepEqual(tngParse('FAKE 2025 TACO 开张'), unknown(null, false));
  assert.deepEqual(tngParse('2025 FAKETAC 开张'), unknown(null, false));
});

test('顺序：验证码比丢掉字眼先（验证码绝不能当 drop 存样本）', () => {
  assert.deepEqual(tngParse('TAC 123456 untuk top up anda'), { type: 'otp' });
});

// ---------- 认不出 ----------
test('认不出：英文付款句（不在整句规则里）→ rmMinor 1000、moneyish', () => {
  assert.deepEqual(tngParse('You have paid RM10.00 to FAKE SHOP'), unknown(1000, true));
});

test('认不出：退款 → 走 unknown（不丢）', () => {
  assert.deepEqual(tngParse('退款 RM12.00 已入账'), unknown(1200, true));
});

test('认不出：没 RM、没钱的字眼', () => {
  assert.deepEqual(tngParse('Selamat pagi'), unknown(null, false));
});

test('认不出：rmMinor 是第一个合格的 RM 金额', () => {
  assert.deepEqual(tngParse('FAKE RM0.00 然后 RM5 再 RM7'), unknown(500, false));
});

test('认不出：钱的字眼照包含比对（马来文 diterima、dibayar 也算）', () => {
  assert.deepEqual(tngParse('RM5.00 telah diterima'), unknown(500, true));
  assert.deepEqual(tngParse('RM5.00 sudah dibayar'), unknown(500, true));
  assert.deepEqual(tngParse('Cashback RM1.00'), unknown(100, true));
});

test('认不出：不是字串也不 throw', () => {
  assert.deepEqual(tngParse(undefined), unknown(null, false));
  assert.deepEqual(tngParse(123), unknown(null, false));
});

// ---------- tngRmAmounts ----------
test('RM 金额：全部、依出现顺序', () => {
  assert.deepEqual(tngRmAmounts('RM1,234.50 与 RM 5'), [123450, 500]);
});

test('RM 金额：没有 RM → []；RMX 12 → []', () => {
  assert.deepEqual(tngRmAmounts('FAKE 12.50'), []);
  assert.deepEqual(tngRmAmounts('RMX 12'), []);
});

test('RM 金额：0 与超过上限的不收', () => {
  assert.deepEqual(tngRmAmounts('RM0.00 RM100,000,000.00 RM3'), [300]);
});

test('RM 金额：没逗号的大数整段算（RM1234.50 不能只拿 123）', () => {
  assert.deepEqual(tngRmAmounts('paid RM1234.50.'), [123450]);
});

test('RM 金额：格式不对整段不算（三位小数、千分位不对）', () => {
  assert.deepEqual(tngRmAmounts('RM12.345 RM1,23 RM7'), [700]);
});

test('RM 金额：RM 前面是英文字母不算（FIRM 5、PLATFORM 12）', () => {
  assert.deepEqual(tngRmAmounts('FAKE FIRM 5 PLATFORM 12 了RM9'), [900]);
});

test('RM 金额：全形也认得（会先正规化）', () => {
  assert.deepEqual(tngRmAmounts('ＲＭ１６.４０'), [1640]);
});

// ---------- tngSafeNote ----------
test('备注：拿掉 ://、www.、t.me/（不分大小写）', () => {
  const r = tngSafeNote('FAKE www.evil.example t.me/x https://a');
  for (const bad of ['://', 'www.', 't.me/']) assert.equal(r.toLowerCase().includes(bad), false, bad + ' → ' + r);
  assert.equal(r, 'FAKE evil.example x httpsa');
  const u = tngSafeNote('WWW.FAKE T.ME/Y HTTPS://B');
  for (const bad of ['://', 'www.', 't.me/']) assert.equal(u.toLowerCase().includes(bad), false, bad + ' → ' + u);
});

test('备注：拿掉之后又拼出来的也要拿掉', () => {
  for (const s of ['wwwww.w.', ':://///', 't.t.me/me/', 'wt.me/ww.']) {
    const r = tngSafeNote(s).toLowerCase();
    for (const bad of ['://', 'www.', 't.me/']) assert.equal(r.includes(bad), false, s + ' → ' + r);
  }
});

test('备注：去头尾空白、截到 500 字（不切开表情符号）', () => {
  assert.equal(tngSafeNote('  FAKE KOPI  '), 'FAKE KOPI');
  assert.equal(tngSafeNote('a'.repeat(600)).length, 500);
  const r = tngSafeNote('a'.repeat(499) + '😀b');
  assert.equal(r, 'a'.repeat(499));
});

// ================= 审核修正第 1 轮（controller 裁定） =================

// ---------- 1. 像付款的绝不默默丢掉（走 unknown → 之后先问） ----------
test('像付款：句子不在开头但有 RM＋支付，含丢掉字眼也不丢', () => {
  assert.deepEqual(tngParse('提醒：您已支付了RM10.00给 FAKE POINT。'), unknown(1000, true));
});

test('像付款：英文 paid＋RM，含丢掉字眼也不丢', () => {
  assert.deepEqual(tngParse('You have paid RM10.00 to FAKE POINT'), unknown(1000, true));
});

test('像付款：马来文 bayar／pembayaran＋RM，含丢掉字眼也不丢', () => {
  assert.deepEqual(tngParse('Anda telah bayar RM5.00 kepada FAKE PROMO'), unknown(500, true));
  assert.deepEqual(tngParse('Pembayaran RM5.00 kepada FAKE POINT berjaya'), unknown(500, true));
});

test('像付款：开头是「您已支付了／您已经支付了」就不丢（即使没有合格的 RM 金额）', () => {
  assert.deepEqual(tngParse('您已支付了RM0.00给 FAKE POINT'), unknown(null, true));
  assert.deepEqual(tngParse('您已经支付了 FAKE POINT'), unknown(null, true));
});

test('像付款：只有付款字眼、没有 RM 金额 → 照丢', () => {
  assert.deepEqual(tngParse('支付 积分 FAKE'), { type: 'drop' });
});

test('像付款：积分通知没有 支付／paid／bayar → 照丢', () => {
  assert.deepEqual(tngParse("You've received 16 points from your transaction of RM16.40"), { type: 'drop' });
  assert.deepEqual(tngParse('优惠券 RM5 立减'), { type: 'drop' });
});

// ---------- 2. 补广告字眼（同样英文字边界） ----------
test('丢掉：vouchers、coupons、promos、promosi、kupon', () => {
  assert.deepEqual(tngParse('FAKE vouchers 今天'), { type: 'drop' });
  assert.deepEqual(tngParse('FAKE coupons 今天'), { type: 'drop' });
  assert.deepEqual(tngParse('FAKE promos 今天'), { type: 'drop' });
  assert.deepEqual(tngParse('Promosi FAKE hari ini'), { type: 'drop' });
  assert.deepEqual(tngParse('Kupon FAKE hari ini'), { type: 'drop' });
});

test('丢掉：新字眼也要整个词（KUPONS、PROMOSIX 不算）', () => {
  assert.deepEqual(tngParse('FAKE KUPONS 今天'), unknown(null, false));
  assert.deepEqual(tngParse('FAKE PROMOSIX 今天'), unknown(null, false));
});

// ---------- 3. RM 不分大小写（整句规则仍只认大写） ----------
test('RM 金额：rm／Rm 也算', () => {
  assert.deepEqual(tngParse('付款 rm10.00 FAKE'), unknown(1000, true));
  assert.deepEqual(tngRmAmounts('Rm5 rm 7'), [500, 700]);
});

test('RM 金额：小写 rm 前面是英文字母也不算（firm 5、farm 7）', () => {
  assert.deepEqual(tngRmAmounts('FIRM 5 firm 6 farm 7'), []);
});

test('整句规则只认大写 RM：小写 rm 的付款句不自动记', () => {
  assert.equal(tngParse('您已支付了rm16.40给 FAKE KOPI。').type, 'unknown');
});

// ---------- 4. 正规化：先拿掉控制字元再 NFKC（一次就定）、拿掉看不见的字元 ----------
test('正规化：e＋NUL＋组合重音 → 一次就变成 é，再正规化不变', () => {
  const once = tngNormalize('e\u0000\u0301');
  assert.equal(once, 'é');
  assert.equal(tngNormalize(once), once);
});

test('正规化：乱数字串（固定种子）正规化两次结果相同', () => {
  const alphabet = ['a', 'e', 'R', 'M', '1', '.', ',', ' ', '\u00a0', '\u3000', '\t', '\n', '\u0000', '\u0007',
    '\u0085', '\u0301', '\u0308', '¨', '…', 'Ｒ', '１', '\u200b', '\u200d', '\u200e', '\u202e', '\u2066',
    '\ufeff', '\u00ad', '\ud800', '\udc00', '😀', '您', '已', '给', '\u1680', '\u2028', 'ﬁ', 'ｶ', '\uff9e', '。'];
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };   // Park-Miller：乘积 < 2^53，不失精度
  const bad = [];
  for (let i = 0; i < 3000; i++) {
    let s = '';
    const len = rnd(13);
    for (let j = 0; j < len; j++) s += alphabet[rnd(alphabet.length)];
    const once = tngNormalize(s);
    if (tngNormalize(once) !== once) bad.push(JSON.stringify(s));
  }
  assert.deepEqual(bad.slice(0, 5), []);
});

test('正规化：拿掉零宽、方向控制、BOM、软连字号；保留 U+200D（表情符号组合）', () => {
  assert.equal(tngNormalize('FA\u00adKE\ufeffSHOP'), 'FAKESHOP');
  assert.equal(tngNormalize('A\u200bB\u200cC\u200eD\u200fE'), 'ABCDE');
  assert.equal(tngNormalize('A\u202aB\u202bC\u202cD\u202dE\u202eF'), 'ABCDEF');
  assert.equal(tngNormalize('A\u2060B\u2063C\u2066D\u2069E'), 'ABCDE');
  assert.equal(tngNormalize('👨\u200d👩'), '👨\u200d👩');
});

test('付款：RM 后面夹零宽空格、商家前后夹方向记号，照样认得', () => {
  assert.deepEqual(tngParse('您已支付了RM\u200b16.40给 \u200eFAKE KOPI\u200e。'), pay(1640, 'FAKE KOPI'));
});

// ---------- 5. 转账整句先比 ----------
test('顺序：转账整句比付款先（不能把转账句子当成付款 RM1 自动记）', () => {
  assert.deepEqual(tngParse('您已支付了RM1给 X已转账 RM 300.00 给您。'),
    { type: 'transfer_in', amountMinor: 30000, name: '您已支付了RM1给 X' });
});

// ---------- 6. 商家在前：商家里有 RM 金额就不算 ----------
test('付款（商家在前）：商家里有 RM 金额 → 不是付款（余额句）', () => {
  assert.deepEqual(tngParse('您已支付了RM50.00，余额 RM120.50'), unknown(5000, true));
});

test('付款（商家在前）：商家里有小写 rm 金额也不算', () => {
  assert.deepEqual(tngParse('您已支付了FAKE rm2 SHOP RM60.42'), unknown(200, true));
});

test('付款（商家在前）：FARMASI 里的 RM 不是金额 → 照样是付款', () => {
  assert.deepEqual(tngParse('您已支付了FARMASI FAKE RM60.42'), pay(6042, 'FARMASI FAKE'));
});

// ---------- 7. 其他补测 ----------
test('付款（商家在前）：FAKE RM2 SHOP → 商家含 RM2 → unknown', () => {
  assert.deepEqual(tngParse('您已支付了FAKE RM2 SHOP RM60.42'), unknown(200, true));
});

test('金额不合格的付款句往下走，像验证码就是 otp', () => {
  assert.deepEqual(tngParse('您已支付了RM0.00给 TAC 1988'), { type: 'otp' });
});

test('效能：500 字的乱数／刁难输入，每则 < 50 ms', () => {
  let seed = 777;
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };   // Park-Miller：乘积 < 2^53，不失精度
  const parts = ['您', '已', '已经', '支付了', '转账', 'RM', 'rm', ' ', '1', '23', ',', '.', '给', '至', '您', 'FAKE', '。', '…', 'tac', '9'];
  let random = '';
  while (random.length < 500) random += parts[rnd(parts.length)];
  const inputs = [
    random.slice(0, 500),
    ('您已支付了' + 'RM1,'.repeat(200)).slice(0, 500),
    ('您已支付了' + 'RM 1'.repeat(200)).slice(0, 500),
    ('已转账 RM1'.repeat(80)).slice(0, 500),
    '您已支付了' + '1'.repeat(495),
    ('RM' + '9'.repeat(30) + '.').repeat(20).slice(0, 500),
  ];
  for (const s of inputs) {
    assert.equal(s.length, 500);
    const t0 = performance.now();
    tngParse(s);
    tngRmAmounts(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `花了 ${ms.toFixed(1)} ms：${s.slice(0, 40)}`);
  }
});

// ================= 审核修正第 2 轮：付款失败照样丢掉（设计 §5.3 第 8 步「付款失败 → 不记、不回」） =================
test('付款失败：中文「失败」→ 照丢（不走像付款那条）', () => {
  assert.deepEqual(tngParse('您已支付失败 RM5.00'), { type: 'drop' });
  assert.deepEqual(tngParse('支付失败 RM5'), { type: 'drop' });
});

test('付款失败：马来文 gagal、英文 failed／unsuccessful → 照丢', () => {
  assert.deepEqual(tngParse('Pembayaran gagal RM5'), { type: 'drop' });
  assert.deepEqual(tngParse('Payment failed RM5.00'), { type: 'drop' });
  assert.deepEqual(tngParse('You paid RM5.00 but it FAILED'), { type: 'drop' });
  assert.deepEqual(tngParse('Pembayaran RM5.00 unsuccessful'), { type: 'drop' });
});

test('付款失败：开头是「您已经支付了」但有失败字眼 → 照丢', () => {
  assert.deepEqual(tngParse('您已经支付了 FAKE 失败'), { type: 'drop' });
});

test('付款失败：失败字眼也要整个词（GAGALI 不算 gagal）→ 仍是像付款、不丢', () => {
  assert.deepEqual(tngParse('You have paid RM10.00 to FAKE GAGALI POINT'), unknown(1000, true));
});

test('付款失败：没有失败字眼的像付款句照旧不丢', () => {
  assert.deepEqual(tngParse('提醒：您已支付了RM10.00给 FAKE POINT。'), unknown(1000, true));
});

// ================= 汇款（2026-12-02 方案 r2 §3.1）：「RM〈金额〉已成功汇款到〈名字〉」只认往外付 =================
// 名字一律假的（FAKE PERSON 等）。每一种「退回认不出」都断言 unknown＋moneyish（不是 pay、也不是 drop）。

test('汇款 → 付款：有空格／没空格、结尾「。」「.」或没有', () => {
  for (const [t, want] of [
    ['RM 26.00已成功汇款到 FAKE PERSON。', pay(2600, 'FAKE PERSON')],
    ['RM26.00已成功汇款到FAKE PERSON', pay(2600, 'FAKE PERSON')],
    ['RM 26.00 已成功汇款到 FAKE PERSON.', pay(2600, 'FAKE PERSON')],
    ['RM 26已成功汇款到 FAKE PERSON', pay(2600, 'FAKE PERSON')],
    ['RM 5.5已成功汇款到 甲乙丙。', pay(550, '甲乙丙')],
  ]) assert.deepEqual(tngParse(t), want, t);
});

test('汇款 → 付款：全形字（正规化成半形）、不换行空格、千分位 RM 1,200.00', () => {
  assert.deepEqual(tngParse('ＲＭ２６.００已成功汇款到 ＦＡＫＥ ＰＥＲＳＯＮ。'), pay(2600, 'FAKE PERSON'));
  assert.deepEqual(tngParse('RM 26.00已成功汇款到　FAKE PERSON。'), pay(2600, 'FAKE PERSON'));
  assert.deepEqual(tngParse('RM 1,200.00已成功汇款到 FAKE PERSON。'), pay(120000, 'FAKE PERSON'));
});

test('汇款 → 付款：名字被截断带「…」→ 一律「...」而且保留（不当句号去掉）', () => {
  assert.deepEqual(tngParse('RM 26.00已成功汇款到 FAKE PERSON NAM…'), pay(2600, 'FAKE PERSON NAM...'));
  assert.deepEqual(tngParse('RM 26.00已成功汇款到 FAKE PERSON NAM…。'), pay(2600, 'FAKE PERSON NAM...'));
});

test('汇款 → 付款：「GO+」前面接英文字母不算（MANGO+ FAKE 是店名）；名字里的「.」不算句读', () => {
  assert.deepEqual(tngParse('RM 26.00已成功汇款到 MANGO+ FAKE。'), pay(2600, 'MANGO+ FAKE'));
  assert.deepEqual(tngParse('RM 26.00已成功汇款到 FAKE SDN. BHD.'), pay(2600, 'FAKE SDN. BHD'));
});

// 每一条排除规则都至少有一个「只有它挡得住」的例子（变异检查：拿掉任一条，对应的例子就变成 pay → 红）
const REMIT_BACK = [
  // 1. 任何位置有「您／你」
  ['RM 26.00已成功汇款到您的账户。', '您（开头）'],
  ['RM 26.00已成功汇款到 FAKE 你好。', '你（中间）'],
  ['RM 26.00已成功汇款到你的钱包。', '你的钱包'],
  // 2. 开头是 账／帐／户口／钱包／余额
  ['RM 26.00已成功汇款到账。', '到账'],
  ['RM 26.00已成功汇款到账户', '到账户'],
  ['RM 26.00已成功汇款到帐。', '到帐'],
  ['RM 26.00已成功汇款到户口。', '到户口'],
  ['RM 26.00已成功汇款到钱包。', '到钱包'],
  ['RM 26.00已成功汇款到余额。', '到余额'],
  // 3. 任何位置有 钱包／来自／收到／eWallet／GO+（eWallet、GO+ 不分大小写）
  ['RM 26.00已成功汇款到 TNG eWallet。', 'eWallet'],
  ['RM 26.00已成功汇款到 tng ewallet', 'ewallet 小写'],
  ['RM 26.00已成功汇款到 FAKEEWALLET', 'eWallet 包含就算'],
  ['RM 26.00已成功汇款到 GO+。', 'GO+'],
  ['RM 26.00已成功汇款到 go+', 'go+ 小写'],
  ['RM 26.00已成功汇款到 TNG GO+ FAKE', 'GO+ 在中间、前面是空格'],
  ['RM 26.00已成功汇款到 FAKE 钱包。', '钱包（中间）'],
  ['RM 26.00已成功汇款到 FAKE（来自 FAKE2）', '来自'],
  ['RM 26.00已成功汇款到 FAKE 收到', '收到'],
  // 4. 中间还有句读（全形「，」「；」正规化后变半形，半形也算）
  ['RM 26.00已成功汇款到 FAKE。FAKE2', '中间「。」'],
  ['RM 26.00已成功汇款到 FAKE，FAKE2', '全形「，」'],
  ['RM 26.00已成功汇款到 FAKE；FAKE2', '全形「；」'],
  ['RM 26.00已成功汇款到 FAKE,FAKE2', '半形「,」'],
  ['RM 26.00已成功汇款到 FAKE;FAKE2', '半形「;」'],
  // 5. 名字里有 RM＋金额
  ['RM 26.00已成功汇款到 FAKE RM 5.00', '名字里有 RM 金额'],
];

test('汇款退回「认不出」：名字有您／你、开头是账户类字、含钱包／来自／收到／eWallet／GO+、中间有句读、有 RM 金额 → unknown＋moneyish', () => {
  for (const [t, why] of REMIT_BACK) assert.deepEqual(tngParse(t), unknown(2600, true), `${why}：${t}`);
});

test('tngRemitSelf：汇款的对方像自己的户口、钱包才算；来自／收到（别人付的）、句读、名字里有金额、真的付给别人、不是汇款的都不算', () => {
  const other = ['来自', '收到', '中间「。」', '全形「，」', '全形「；」', '半形「,」', '半形「;」', '名字里有 RM 金额'];
  for (const [t, why] of REMIT_BACK) assert.equal(tngTopupMod.tngRemitSelf(tngNormalize(t)), !other.includes(why), `${why}：${t}`);
  assert.equal(tngTopupMod.tngRemitSelf(tngNormalize('RM 26.00已成功汇款到您的账户。余额 RM 5.00')), true, '句读前面那段才是名字');
  for (const t of ['RM 26.00已成功汇款到 FAKE PERSON。', 'RM 26.00已成功汇款到 FAKE。感谢您的使用', 'RM 26.00已成功汇款到 FAKE，余额 RM 5.00', 'You paid RM16.40 to TNG eWallet', '您已支付了RM16.40给 TNG eWallet。', '']) assert.equal(tngTopupMod.tngRemitSelf(tngNormalize(t)), false, t);
});

test('汇款退回「认不出」：「到 FAKE。余额 RM 5.00」（中间句读＋余额＋RM 金额）→ unknown＋moneyish', () => {
  assert.deepEqual(tngParse('RM 26.00已成功汇款到 FAKE。余额 RM 5.00'), unknown(2600, true));
});

test('汇款对不上整句：前面多字、小写 rm、金额 0、名字空白 → unknown＋moneyish', () => {
  assert.deepEqual(tngParse('提醒：RM 26.00已成功汇款到 FAKE PERSON。'), unknown(2600, true));
  assert.deepEqual(tngParse('rm 26.00已成功汇款到 FAKE PERSON。'), unknown(2600, true));
  assert.deepEqual(tngParse('RM 0.00已成功汇款到 FAKE PERSON。'), unknown(null, true));
  assert.deepEqual(tngParse('RM 26.00已成功汇款到 。'), unknown(2600, true));
  assert.deepEqual(tngParse('RM 26.00已成功汇款到'), unknown(2600, true));
});

test('汇款失败 → 照丢（没有「已成功汇款到」，失败字眼照旧丢掉）', () => {
  assert.deepEqual(tngParse('汇款失败 RM 26.00'), { type: 'drop' });
  assert.deepEqual(tngParse('RM 26.00 汇款失败。'), { type: 'drop' });
});

test('广告照旧丢掉：裸字「汇款」不算像付款（汇款＋RM＋优惠券／promo）', () => {
  assert.deepEqual(tngParse('汇款享优惠券 RM 5'), { type: 'drop' });
  assert.deepEqual(tngParse('汇款 promo RM 10'), { type: 'drop' });
});

test('「已成功汇款」＋RM＋丢掉字眼（对不上整句的写法）→ 像付款、不丢，走 unknown', () => {
  assert.deepEqual(tngParse('提醒：RM 5.00已成功汇款到 FAKE 积分'), unknown(500, true));
  assert.deepEqual(tngParse('RM 5.00已成功汇款到 FAKE，获得 FAKE 积分'), unknown(500, true));
});

test('收钱的写法（「已汇款 … 给您」「您已收到 … 汇款」）→ unknown＋moneyish（不当付款）', () => {
  assert.deepEqual(tngParse('FAKE 已汇款 RM 26.00 给您。'), unknown(2600, true));
  assert.deepEqual(tngParse('您已收到 RM 26.00 汇款'), unknown(2600, true));
});

test('顺序：收到转账照旧最先比（汇款整句在付款三种之后）', () => {
  assert.deepEqual(tngParse('RM 5已成功汇款到 X已转账 RM 300.00 给您。'),
    { type: 'transfer_in', amountMinor: 30000, name: 'RM 5已成功汇款到 X' });
  // 付款三种照旧
  assert.deepEqual(tngParse('您已支付了RM16.40给 FAKE KOPI SDN BHD。'), pay(1640, 'FAKE KOPI SDN BHD'));
});

// ================= 汇款排除规则改严（2026-12-03 方案 r3：用户 Q2 甲＋）=================
// 名字（正规化之后）符合任一条 → 不当付款、退回 unknown＋moneyish（之后交 AI 先问或发提醒）。
// 每一个例子都只有一条规则挡得住（变异检查：拿掉那条规则或放宽边界，对应的例子就变成 pay → 红）。
const REMIT_BACK_R3 = [
  // A-1. 任何位置有「账户／帐户／户口／余额」（以前只挡开头）
  ['RM 26.00已成功汇款到 FAKE 账户', '账户（不在开头）'],
  ['RM 26.00已成功汇款到 FAKE 帐户', '帐户（不在开头）'],
  ['RM 26.00已成功汇款到 FAKE 户口', '户口（不在开头）'],
  ['RM 26.00已成功汇款到 FAKE 余额', '余额（不在开头）'],
  // A-2. 任何位置有「我／本人／自己」
  ['RM 26.00已成功汇款到我的 FAKE BANK', '我'],
  ['RM 26.00已成功汇款到本人 FAKE BANK', '本人'],
  ['RM 26.00已成功汇款到 FAKE 自己', '自己'],
  // 6a. 任何位置有「账号／帐号」
  ['RM 26.00已成功汇款到 FAKE 账号', '账号'],
  ['RM 26.00已成功汇款到 FAKE 帐号', '帐号'],
  // 6b. 繁体（NFKC 不会繁转简）：帳戶／帳號／戶口／餘額／錢包，任何位置
  ['RM 26.00已成功汇款到 FAKE 帳戶', '繁体 帳戶'],
  ['RM 26.00已成功汇款到 FAKE 帳號', '繁体 帳號'],
  ['RM 26.00已成功汇款到 FAKE 戶口', '繁体 戶口'],
  ['RM 26.00已成功汇款到 FAKE 餘額', '繁体 餘額'],
  ['RM 26.00已成功汇款到 FAKE 錢包', '繁体 錢包'],
  // A-3. 整个词 TNG（不分大小写；前后不能接英文字母或数字）
  ['RM 26.00已成功汇款到 TNG', 'TNG'],
  ['RM 26.00已成功汇款到 TNG eWal…', 'TNG eWal…（截断）'],
  ['RM 26.00已成功汇款到 Fake tng', 'tng 小写、在结尾'],
  // A-4. 「GO +」（GO 和 + 中间有空格；GO 前面不能接英文字母）
  ['RM 26.00已成功汇款到 GO + WALLET', 'GO + WALLET'],
  ['RM 26.00已成功汇款到 FAKE go + x', 'go + 小写'],
  // A-5. 「GO Plus」（不分大小写；GO 前面、Plus 后面都不能接英文字母）
  ['RM 26.00已成功汇款到 GO PLUS', 'GO PLUS'],
  ['RM 26.00已成功汇款到 FAKE Go Plus。', 'Go Plus 大小写混着'],
  // A-6. Touch 'n Go：不分大小写；撇号 ' ’ ‘ ` ʼ 或没有；空格可有可无；只认到「Touch 'n」（n 后面不接英文字母，或后面接 Go）
  ['RM 26.00已成功汇款到 ＴＯＵＣＨ ’Ｎ ＧＯ', '全形 ＴＯＵＣＨ ’Ｎ ＧＯ'],
  ['RM 26.00已成功汇款到 TOUCH N GO', 'TOUCH N GO（没有撇号）'],
  ['RM 26.00已成功汇款到 TouchnGo', 'TouchnGo（没有空格、没有撇号）'],
  ["RM 26.00已成功汇款到 Touch 'n G…", "Touch 'n G…（截断）"],
  ["RM 26.00已成功汇款到 Touch 'n Go", "撇号 '"],
  ['RM 26.00已成功汇款到 Touch ’n Go', '撇号 ’'],
  ['RM 26.00已成功汇款到 Touch ‘n Go', '撇号 ‘'],
  ['RM 26.00已成功汇款到 Touch `n Go', '撇号 `'],
  ['RM 26.00已成功汇款到 Touch ʼn Go', '撇号 ʼ（U+02BC）'],
  ["RM 26.00已成功汇款到 touch' n", "touch' n（撇号后有空格、n 在结尾）"],
];

for (const [t, why] of REMIT_BACK_R3) {
  test(`汇款退回「认不出」（r3）：${why} → unknown＋moneyish`, () => {
    assert.deepEqual(tngParse(t), unknown(2600, true), t);
  });
}

// 反例：照旧是付款（不能被 TNG／GO／Touch 'n Go 规则误中）
const REMIT_STILL_PAY_R3 = [
  ['ALI BIN ABU', '一般名字'],
  ['MANGO TREE', 'GO 前面接英文字母'],
  ['TANGO CAFE', 'TANGO 不是 TNG、GO 前面接英文字母'],
  ['MANGO + FAKE', '「GO +」的 GO 前面接英文字母'],
  ['MANGO PLUS', '「GO Plus」的 GO 前面接英文字母'],
  ['CARGO PLUS', '「GO Plus」的 GO 前面接英文字母'],
  ['GO PLUSH', '「GO Plus」的 Plus 后面接英文字母'],
  ['STNG FAKE', 'TNG 前面接英文字母'],
  ['FAKE 7TNG', 'TNG 前面接数字'],
  ['TNGA FAKE', 'TNG 后面接英文字母'],
  ['FAKE TNG2', 'TNG 后面接数字'],
  ['TOUCHNOTE', "Touch 'n 的 n 后面接英文字母（不是 Go）"],
  ['FAKE TOUCH SPA', "只有 Touch、没有 'n"],
];

for (const [name, why] of REMIT_STILL_PAY_R3) {
  test(`汇款照旧是付款（r3 反例）：${name}（${why}）`, () => {
    assert.deepEqual(tngParse(`RM 26.00已成功汇款到 ${name}。`), pay(2600, name));
  });
}

// ================= 修正第 1 轮（2026-12-03，fable-reviewer M-1／M-2／M-3）=================
// 每一个例子都只有一条规则挡得住（变异检查：拿掉那一条或放宽边界 → 变成 pay → 红）。
const REMIT_BACK_F1 = [
  // M-1. GO Plus：中间的空格可有可无、也接受连字号
  ['RM 26.00已成功汇款到 GOPLUS', 'GOPLUS（没空格）'],
  ['RM 26.00已成功汇款到 GO-PLUS', 'GO-PLUS（连字号）'],
  // M-2. Touch 'n Go：连字号；撇号 ´（U+00B4，NFKC 拆成空格＋U+0301）、′（U+2032）、ʻ（U+02BB）、‛（U+201B）
  ['RM 26.00已成功汇款到 Touch-n-Go', 'Touch-n-Go（连字号）'],
  ['RM 26.00已成功汇款到 Touch ´n Go', '撇号 ´（U+00B4）'],
  ['RM 26.00已成功汇款到 Touch ′n Go', '撇号 ′（U+2032）'],
  ['RM 26.00已成功汇款到 Touch ʻn Go', '撇号 ʻ（U+02BB）'],
  ['RM 26.00已成功汇款到 Touch ‛n Go', '撇号 ‛（U+201B）'],
  // M-3. 任何位置：賬戶／賬號／户头／戶頭；开头：帳／賬（同「账」）
  ['RM 26.00已成功汇款到 FAKE 賬戶', '賬戶'],
  ['RM 26.00已成功汇款到 FAKE 賬號', '賬號'],
  ['RM 26.00已成功汇款到 FAKE 户头', '户头'],
  ['RM 26.00已成功汇款到 FAKE 戶頭', '戶頭'],
  ['RM 26.00已成功汇款到帳。', '开头是 帳'],
  ['RM 26.00已成功汇款到賬。', '开头是 賬'],
];

for (const [t, why] of REMIT_BACK_F1) {
  test(`汇款退回「认不出」（修正第 1 轮）：${why} → unknown＋moneyish`, () => {
    assert.deepEqual(tngParse(t), unknown(2600, true), t);
  });
}

// 反例：照旧是付款（GO Plus 前后的英文字母边界照留；「Touch & Go」「Touch and Go」可能是真店名，不加）
const REMIT_STILL_PAY_F1 = [
  ['CARGOPLUS', 'GOPLUS 的 GO 前面接英文字母'],
  ['MANGOPLUS', 'GOPLUS 的 GO 前面接英文字母'],
  ['GO-PLUSH', 'GO-PLUS 的 Plus 后面接英文字母'],
  ['TOUCH-NOTE', "Touch-n 的 n 后面接英文字母（不是 Go）"],
  ['Touch & Go', '可能是真店名，不加'],
  ['Touch and Go', '可能是真店名，不加'],
];

for (const [name, why] of REMIT_STILL_PAY_F1) {
  test(`汇款照旧是付款（修正第 1 轮反例）：${name}（${why}）`, () => {
    assert.deepEqual(tngParse(`RM 26.00已成功汇款到 ${name}。`), pay(2600, name));
  });
}

// ================= TNG「付款」页扫码（2026-12-13 第一批 Task 1）=================
// 句型照用户截图：「〈商家〉: RM〈金额〉 已从您的 TNG eWallet 中扣除。商家参考编号 〈英数编号〉」→ 付款，商家＝冒号前那段。
// 店名、编号一律假的（FAKECHA、tdw00000000001）。截图看不准空格，所以每个空格都有「没空格也认」的一条。
// 商家名字整个套用汇款的名字检查 tngRemitNameOk（主控裁定）；句尾「商家参考编号＋编号」是必要条件（审核 I-8）。
const QR = 'FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001';

const QR_PAY = [
  [QR, 2430, 'FAKECHA', '截图句型'],
  ['FAKECHA：RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', 2430, 'FAKECHA', '全形冒号'],
  ['FAKECHA： RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', 2430, 'FAKECHA', '全形冒号后有空格'],
  ['FAKECHA:RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', 2430, 'FAKECHA', '冒号后没空格'],
  ['FAKECHA : RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', 2430, 'FAKECHA', '冒号前有空格（商家去头尾空白）'],
  ['FAKECHA: RM 24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', 2430, 'FAKECHA', 'RM 后有空格'],
  ['FAKECHA: RM24.30已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', 2430, 'FAKECHA', '金额和「已从」之间没空格'],
  ['FAKECHA: RM24.30 已从您的TNG eWallet 中扣除。商家参考编号 tdw00000000001', 2430, 'FAKECHA', '「您的」和「TNG」之间没空格'],
  ['FAKECHA: RM24.30 已从您的 TNGeWallet 中扣除。商家参考编号 tdw00000000001', 2430, 'FAKECHA', '「TNG」和「eWallet」之间没空格'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet中扣除。商家参考编号 tdw00000000001', 2430, 'FAKECHA', '「eWallet」和「中扣除」之间没空格'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。 商家参考编号 tdw00000000001', 2430, 'FAKECHA', '句号后有空格'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号tdw00000000001', 2430, 'FAKECHA', '「商家参考编号」和编号之间没空格'],
  ['FAKECHA:RM24.30已从您的TNGeWallet中扣除。商家参考编号tdw00000000001', 2430, 'FAKECHA', '全部都没空格'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除 商家参考编号 tdw00000000001', 2430, 'FAKECHA', '没有句号（有空格）'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除商家参考编号 tdw00000000001', 2430, 'FAKECHA', '没有句号也没空格'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除.商家参考编号 tdw00000000001', 2430, 'FAKECHA', '句号是半形「.」'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001。', 2430, 'FAKECHA', '编号后面多一个「。」'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001.', 2430, 'FAKECHA', '编号后面多一个「.」'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 TDW00000000001', 2430, 'FAKECHA', '编号是大写英文＋数字'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 00000000001', 2430, 'FAKECHA', '编号只有数字'],
  ['ＦＡＫＥＣＨＡ：ＲＭ２４.３０ 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', 2430, 'FAKECHA', '全形字（正规化成半形）'],
  ['FAKECHA: RM1,024.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', 102430, 'FAKECHA', '千分位 RM1,024.30'],
  ['FAKECHA: RM24 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', 2400, 'FAKECHA', '金额没有小数'],
  ['FAKE CHA TEA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', 2430, 'FAKE CHA TEA', '店名有空格照留'],
  // Task 1b：2026-12-14 只读查到的真原文写法（店名编号换假的）：冒号半形、冒号后与金额后各一个空格，
  // 「您的TNG」「eWallet中」「编号tdw…」都没空格，「扣除」后是全形「。」、编号后没有句号；快捷指令只送正文、没有标题
  ['FAKECHA: RM24.30 已从您的TNG eWallet中扣除。商家参考编号tdw00000000001', 2430, 'FAKECHA', 'S1 查到的原文写法（2026-12-14）'],
];

for (const [t, amount, merchant, why] of QR_PAY) {
  test(`扫码扣款 → 付款：${why}`, () => {
    assert.deepEqual(tngParse(t), pay(amount, merchant), t);
  });
}

// 审核 Task 1 Important-1：全形空格、换行、零宽字元（用户要「空格都要认」；字元用 fromCodePoint 组）
const QR_IDEO_SPACE = String.fromCodePoint(0x3000);
const QR_ZWSP = String.fromCodePoint(0x200b);
const QR_WS = [
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。\n商家参考编号 tdw00000000001', '句号后是换行'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。\r\n商家参考编号 tdw00000000001', '句号后是 CRLF 换行'],
  [QR.replaceAll(' ', QR_IDEO_SPACE), '空格全部换成全形空格'],
  [`FAKE${QR_ZWSP}CHA: RM24.30 已从您的 TNG${QR_ZWSP} eWallet 中扣除。${QR_ZWSP}商家参考编号 tdw00000000001`, '句中夹零宽空格'],
];

for (const [t, why] of QR_WS) {
  test(`扫码扣款 → 付款（空白字元）：${why}`, () => {
    assert.ok(t !== QR, '测试句要跟 QR 不同');
    assert.deepEqual(tngParse(t), pay(2430, 'FAKECHA'), why);
  });
}

test('扫码扣款：商家不含「商家参考编号」也不含编号', () => {
  const r = tngParse(QR);
  assert.equal(r.type, 'pay');
  assert.ok(!r.merchant.includes('商家参考编号'), r.merchant);
  assert.ok(!r.merchant.includes('tdw00000000001'), r.merchant);
});

test('扫码扣款：商家里有冒号（A FAKE: B FAKE: RM24.30 …）→ 商家＝RM 金额前那个冒号之前的整段，名字检查不挡冒号 → 付款', () => {
  assert.deepEqual(tngParse('A FAKE: B FAKE: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001'),
    pay(2430, 'A FAKE: B FAKE'));
});

// 不是付款：退回现在的「认不出」（rmMinor＝第一个 RM 金额；没有付款字眼 → moneyish false）
const QR_BACK = [
  ['RM5 FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(500, false), '商家里有 RM 金额（提醒写第一个金额 RM 5.00，照现有行为）'],
  [': RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(2430, false), '商家是空的'],
  ['。: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(2430, false), '商家只有一个句号（去掉后是空的）'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。', unknown(2430, false), '句尾没有「商家参考编号＋编号」'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号', unknown(2430, false), '有「商家参考编号」、没有编号'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001 FAKE', unknown(2430, false), '编号后面还有别的字'],
  ['FAKECHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw-0000000001', unknown(2430, false), '编号含连字号（只认英数；S1 查到的原文编号没有连字号，照旧）'],
  ['FAKECHA: RM0.00 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(null, false), '金额 0'],
  ['FAKECHA: rm24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(2430, false), '小写 rm（整句规则只认大写 RM）'],
  ['您好 FAKE: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(2430, false), '商家含「您」'],
  ['FAKE eWallet: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(2430, false), '商家含「eWallet」'],
  ['GO+ FAKE: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(2430, false), '商家含「GO+」'],
  ['我的 FAKE: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(2430, false), '商家含「我」'],
  ['FAKE 钱包: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(2430, false), '商家含「钱包」'],
  ['FAKE，CHA: RM24.30 已从您的 TNG eWallet 中扣除。商家参考编号 tdw00000000001', unknown(2430, false), '商家含逗号（全形，正规化成半形）'],
];

for (const [t, want, why] of QR_BACK) {
  test(`扫码扣款退回「认不出」：${why}`, () => {
    assert.deepEqual(tngParse(t), want, t);
  });
}

// Task 1c（用户 2026-12-14 答第 1 题）：扫码的店名照原样留结尾的半形「.」（「FAKE SDN. BHD.」不变成「FAKE SDN. BHD」）。
// 结尾一个全形「。」照旧去掉（主控补的：不去的话名字检查会因「。」整则挡掉）；店名只有「.」和空格 → 认不出（主控 12-14 定）。
// 付款②、汇款的名字照旧去结尾「.」（上面付款②、汇款各一条「FAKE SDN. BHD.」）。句子用 S1 查到的原文写法。
const QR_TAIL = ': RM24.30 已从您的TNG eWallet中扣除。商家参考编号tdw00000000001';
const QR_DOT_PAY = [
  ['FAKE SDN. BHD.', 'FAKE SDN. BHD.', '结尾的「.」照留'],
  ['FAKECHA.', 'FAKECHA.', '一个字后面接「.」照留'],
  ['FAKE SDN. BHD. ', 'FAKE SDN. BHD.', '「.」后面、冒号前有空格（去头尾空白，「.」照留）'],
  ['FAKE CHA...', 'FAKE CHA...', '结尾是「...」照留'],
  ['FAKECHA。', 'FAKECHA', '结尾的全形「。」照旧去掉'],
  ['FAKECHA.。', 'FAKECHA.', '「.」后面再接「。」：只去「。」'],
  ['FAKECHA 。', 'FAKECHA', '「。」前面有空格：去掉「。」后再去空白（审核 1c M-1）'],
];
for (const [name, merchant, why] of QR_DOT_PAY) {
  test(`扫码扣款的店名（Task 1c）：${why}`, () => {
    assert.deepEqual(tngParse(name + QR_TAIL), pay(2430, merchant), name);
  });
}
// 「.。」：去掉「。」后只剩「.」→ 认不出（以前记成付款、店名「.」；审核 1c M-3，取代跟「.」重复的「 . 」）
for (const name of ['.', '..', '...', '. .', '.。']) {
  test(`扫码扣款的店名（Task 1c）：只有「.」和空格（${JSON.stringify(name)}）→ 认不出`, () => {
    assert.deepEqual(tngParse(name + QR_TAIL), unknown(2430, false), name);
  });
}

test('效能：扫码扣款句型的刁难输入（500 字），每则 < 50 ms', () => {
  const inputs = [
    ('FAKE: RM1,'.repeat(60)).slice(0, 500),
    ('A:RM1'.repeat(100)).slice(0, 500),
    ('X: RM 1 已从您的 TNG eWallet 中扣除'.repeat(30)).slice(0, 500),
    ('FAKE: RM' + '1'.repeat(492)).slice(0, 500),
    (':'.repeat(250) + ' RM1 已从您的 TNG eWallet 中扣除。商家参考编号 ' + 'a'.repeat(250)).slice(0, 500),
  ];
  for (const s of inputs) {
    assert.equal(s.length, 500);
    const t0 = performance.now();
    tngParse(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `花了 ${ms.toFixed(1)} ms：${s.slice(0, 40)}`);
  }
});

// ================= TNG RFID 扣款（通行费、停车费；2026-12-14 第一批 Task 1d）=================
// 原文写法（只读查到）：「于〈日-英文月份三字母-四位年〉 〈时:分〉 通过RFID扣除了RM 〈金额〉〈费用名〉」，
// 一行、只有正文、没有收费站名、句尾没有句号。日期时间一律换假的（01-Jan-2026 09:05），其他字、标点、空格照原文。
// 名字＝「RFID 」＋原文最后的费用名（用户 12-14 答：原文没有收费站名）。空格（于后、时间后、RFID 前后、扣除了后、
// RM 后、金额后）都可有可无；句尾「。」「.」可有可无。日、时一位或两位都认（样本的日、时都是两位数，看不出 TNG 补不补 0；
// 用户 12-14 答 A 放宽），分钟、年照样本（两位、四位）。
// 没有样本的写法一律不认、照旧认不出（用户答「不先猜」）：英文版、日期别的写法、没有「于…」、小写 rfid、
// 费用名不是「…费」或带英文／数字／标点／RM。
const RFID = '于01-Jan-2026 09:05 通过RFID扣除了RM 0.90通行费';
const RFID_IDEO_SPACE = String.fromCodePoint(0x3000);

const RFID_PAY = [
  [RFID, 90, 'RFID 通行费', '原文写法（假日期时间）'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 2.00停车费', 200, 'RFID 停车费', '停车费'],
  [RFID + '。', 90, 'RFID 通行费', '句尾多一个全形「。」（名字不变）'],
  [RFID + '.', 90, 'RFID 通行费', '句尾多一个半形「.」（名字不变）'],
  ['于 01-Jan-2026 09:05 通过RFID扣除了RM 0.90通行费', 90, 'RFID 通行费', '「于」后有空格'],
  ['于01-Jan-2026 09:05通过RFID扣除了RM 0.90通行费', 90, 'RFID 通行费', '时间后没空格'],
  ['于01-Jan-2026 09:05 通过 RFID扣除了RM 0.90通行费', 90, 'RFID 通行费', '「RFID」前有空格'],
  ['于01-Jan-2026 09:05 通过RFID 扣除了RM 0.90通行费', 90, 'RFID 通行费', '「RFID」后有空格'],
  ['于01-Jan-2026 09:05 通过RFID扣除了 RM 0.90通行费', 90, 'RFID 通行费', '「扣除了」后有空格'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM0.90通行费', 90, 'RFID 通行费', 'RM 后没空格'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90 通行费', 90, 'RFID 通行费', '金额后有空格'],
  ['于 01-Jan-2026 09:05 通过 RFID 扣除了 RM 0.90 通行费。', 90, 'RFID 通行费', '能有空格的地方全都有（句尾也有「。」）'],
  ['于01-Jan-2026 09:05通过RFID扣除了RM0.90通行费', 90, 'RFID 通行费', '能没空格的地方全都没有（日期和时间之间照原文留一个）'],
  [RFID.replaceAll(' ', RFID_IDEO_SPACE), 90, 'RFID 通行费', '空格换成全形空格'],
  ['于01-Jan-2026 09:05 通过ＲＦＩＤ扣除了ＲＭ ０.９０通行费', 90, 'RFID 通行费', '全形 RFID、RM、数字（正规化成半形）'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM1,234.50通行费', 123450, 'RFID 通行费', '千分位 RM1,234.50'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 5停车费', 500, 'RFID 停车费', '金额没有小数'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 99,999,999.99通行费', 9999999999, 'RFID 通行费', '金额刚好上限'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90路费', 90, 'RFID 路费', '费用名最短：1 个汉字＋「费」'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90高速公路桥梁通行费', 90, 'RFID 高速公路桥梁通行费', '费用名最长：8 个汉字＋「费」'],
  ['于1-Jan-2026 09:05 通过RFID扣除了RM 0.90通行费', 90, 'RFID 通行费', '日是一位数（用户 12-14 答 A：日、时一位两位都认）'],
  ['于01-Jan-2026 9:05 通过RFID扣除了RM 0.90通行费', 90, 'RFID 通行费', '时是一位数'],
  ['于1-Jan-2026 9:05 通过RFID扣除了RM 2.00停车费', 200, 'RFID 停车费', '日、时都是一位数（停车费）'],
  ['于28-Feb-2026 21:30 通过RFID扣除了RM 0.90通行费', 90, 'RFID 通行费', '日、时都是 10 以上的两位数（假日期，像真样本那样）'],
  ['于5-Mar-2026 14:20 通过RFID扣除了RM 0.90通行费', 90, 'RFID 通行费', '日一位数、时 10 以上'],
];

for (const [t, amount, merchant, why] of RFID_PAY) {
  test(`RFID 扣款 → 付款：${why}`, () => {
    assert.deepEqual(tngParse(t), pay(amount, merchant), t);
  });
}

// 认不出：结果照现在的「认不出」写（rmMinor＝第一个合格的 RM 金额；这些句子没有付款字眼 → moneyish false）。
// 有合格金额的（rmMinor 不是 null）照旧发提醒；金额 0、超过上限没有合格金额 → 只写一笔 unknown event、不发提醒（同其他付款金额 0）
const RFID_BACK = [
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90', unknown(90, false), '没有费用名'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90通行', unknown(90, false), '费用名不是「…费」（通行）'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90通行费用', unknown(90, false), '费用名不是「…费」（通行费用）'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90通行費', unknown(90, false), '费用名结尾是繁体「費」'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90费', unknown(90, false), '只有「费」、前面没有汉字'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90高速公路隧桥梁通行费', unknown(90, false), '费用名太长：9 个汉字＋「费」'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90 FAKE通行费', unknown(90, false), '费用名有英文'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90通行2费', unknown(90, false), '费用名有数字'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90通行，费', unknown(90, false), '费用名有标点（全形逗号）'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.90RM通行费', unknown(90, false), '费用名有 RM'],
  ['于2026-01-01 09:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '日期是「年-月-日」'],
  ['于01/01/2026 09:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '日期是「日/月/年」'],
  ['于01-JAN-2026 09:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '月份全大写'],
  ['于01-Abc-2026 09:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '月份不是英文月份缩写'],
  ['于001-Jan-2026 09:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '日是三位数'],
  ['于01-Jan-2026 009:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '时是三位数'],
  ['于-Jan-2026 09:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '日是空的'],
  ['于01-Jan-2026 :05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '时是空的'],
  ['于01-Jan-2026 09:05:30 通过RFID扣除了RM 0.90通行费', unknown(90, false), '时间带秒'],
  ['于01-Jan-202609:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '日期和时间黏在一起（原文中间有一个空格）'],
  ['于01-Jan-2026 09:5 通过RFID扣除了RM 0.90通行费', unknown(90, false), '分是一位数'],
  ['于01-Jan-26 09:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '年是两位数'],
  ['通过RFID扣除了RM 0.90通行费', unknown(90, false), '没有「于…」'],
  ['01-Jan-2026 09:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '有日期时间、没有「于」'],
  ['于01-Jan-2026 09:05 通过rfid扣除了RM 0.90通行费', unknown(90, false), '小写 rfid'],
  ['于01-Jan-2026 09:05 通过RFID扣除了rm 0.90通行费', unknown(90, false), '小写 rm（整句规则只认大写 RM）'],
  ['RM 0.90 toll fee was deducted via RFID on 01-Jan-2026 09:05', unknown(90, false), '英文版（没有样本，假句子）'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 0.00通行费', unknown(null, false), '金额 0'],
  ['于01-Jan-2026 09:05 通过RFID扣除了RM 100,000,000.00通行费', unknown(null, false), '金额超过上限'],
  ['FAKE 于01-Jan-2026 09:05 通过RFID扣除了RM 0.90通行费', unknown(90, false), '前面多了别的字'],
  [RFID + '。余额 RM 12.00', unknown(90, false), '费用名后面还有别的字（余额）'],
  [RFID + ' FAKE', unknown(90, false), '费用名后面还有英文'],
  [RFID + '。。', unknown(90, false), '句尾两个句号'],
];

for (const [t, want, why] of RFID_BACK) {
  test(`RFID 扣款退回「认不出」：${why}`, () => {
    assert.deepEqual(tngParse(t), want, t);
  });
}

test('效能：RFID 句型的刁难输入（500 字），每则 < 50 ms', () => {
  const head = '于01-Jan-2026 09:05 通过RFID扣除了RM ';
  const inputs = [
    (head + '1'.repeat(500)).slice(0, 500),
    (head + '1' + ',111'.repeat(200)).slice(0, 500),
    (head + '0.90' + '通'.repeat(500)).slice(0, 500),
    (head + '0.90' + '通费'.repeat(250)).slice(0, 500),
    (head + '0.90' + ' 通'.repeat(250)).slice(0, 500),
    ('于 '.repeat(250)).slice(0, 500),
    // 日期时间那段（日、时一位两位都认之后，审核 c272ae8 Minor 3）
    ('于' + '1'.repeat(500)).slice(0, 500),
    ('于1-Jan-2026 9:05 '.repeat(40)).slice(0, 500),
    ('于1-Jan-2026 ' + '9'.repeat(500)).slice(0, 500),
  ];
  for (const s of inputs) {
    assert.equal(s.length, 500);
    const t0 = performance.now();
    tngParse(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `花了 ${ms.toFixed(1)} ms：${s.slice(0, 40)}`);
  }
});

// ================= TNG 充话费（第二批 Task 11）=================
// 话费句的写法（主控用打码脚本对过真样本的码位，数字没印）：
// 「已从您的TNG eWallet中扣除 RM〈金额〉。如果您在 30 分钟内未收到充值款，请致电服务热线〈TNG 客服电话〉」
// 「您的TNG」「eWallet中」之间没空格，「TNG eWallet」之间一个空格；「扣除」后一个空格；RM 与金额之间没空格；
// 句号是全形「。」（U+3002）；「30」前后各一个空格；逗号是全形「，」（U+FF0C，正规化后变半形「,」）；
// 电话＝「+」＋3 位＋「-」＋4 位＋空格＋4 位（全是 ASCII），句尾没有句号。测试里的电话一律是假的。
// 整句对上 → 付款，名字「话费充值」（用户定；电话不进名字、备注）；
// 对不上、但有充值字眼＋扣钱字眼＋RM 金额，又没有失败、退款、其他丢掉字眼，也不像付款 → topup_unsure（先问，取第一个 RM 金额）；
// 其他照旧（例如没有扣钱字眼的充值照丢）。
const TOPUP_STOP = String.fromCodePoint(0x3002);    // 全形句号「。」
const TOPUP_COMMA = String.fromCodePoint(0xff0c);   // 全形逗号「，」
const TOPUP_PHONE = '+600-0000 0000';               // 假电话（跟真样本同形）
// 跟真样本逐字元同形的假句（电话是假的，金额换成 50.00）
const TOPUP = '已从您的TNG eWallet中扣除 RM50.00' + TOPUP_STOP + '如果您在 30 分钟内未收到充值款' + TOPUP_COMMA
  + '请致电服务热线' + TOPUP_PHONE;
const TOPUP_IDEO_SPACE = String.fromCodePoint(0x3000);
const topupUnsure = (amountMinor) => ({ type: 'topup_unsure', amountMinor });
const TOPUP_FAIL = ['失败', 'failed', 'unsuccessful', 'gagal'];   // 同 tng-parse.ts 的失败字眼（没 export）

test('充话费：词表一字不差（充值 7 个、扣钱 5 个、退款 6 个），名字「话费充值」；充值字眼都在丢掉字眼里、都是小写', () => {
  assert.equal(TNG_TOPUP_NAME, '话费充值');
  assert.deepEqual([...TNG_RELOAD_WORDS], ['充值', '储值', 'reload', 'top up', 'top-up', 'topup', 'tambah nilai']);
  assert.deepEqual([...TNG_DEDUCT_WORDS], ['扣除', '扣款', 'deduct', 'deducted', 'deduction']);
  assert.deepEqual([...TNG_REFUND_WORDS], ['退款', '退回', '退还', 'refund', 'refunded', 'refunds']);   // Task 9 修正 8 加 refunded、refunds
  for (const w of TNG_RELOAD_WORDS) assert.ok(TNG_DROP_WORDS.includes(w), w);
  for (const w of TOPUP_FAIL) assert.ok(TNG_DROP_WORDS.includes(w), w);
  for (const w of [...TNG_RELOAD_WORDS, ...TNG_DEDUCT_WORDS, ...TNG_REFUND_WORDS]) assert.equal(w, w.toLowerCase(), w);
});

test('充话费：测试的假句跟真样本逐字元同形（空格、全形句号、全形逗号、电话的形状）', () => {
  assert.equal(TOPUP_STOP.codePointAt(0), 0x3002);
  assert.equal(TOPUP_COMMA.codePointAt(0), 0xff0c);
  // 空白只有 5 个、全是 U+0020：TNG␣eWallet、扣除␣RM、在␣30␣分钟、电话中间
  assert.equal([...TOPUP].filter((c) => /\s/.test(c)).length, 5);
  assert.equal([...TOPUP].filter((c) => c === ' ').length, 5);
  assert.ok(TOPUP.startsWith('已从您的TNG eWallet中扣除 RM50.00' + TOPUP_STOP + '如果您在 30 分钟内未收到充值款' + TOPUP_COMMA + '请致电服务热线+'));
  assert.equal(TOPUP.includes(','), false, '原文是全形逗号');
  assert.match(TOPUP, /热线\+\d{3}-\d{4} \d{4}$/);   // 电话：+、3 位、-、4 位、空格、4 位；句尾没有句号
  assert.match(TOPUP_PHONE, /^[+\d -]+$/);
  // 正规化后：全形逗号变半形、全形句号不变
  const n = tngNormalize(TOPUP);
  assert.ok(n.includes('充值款,请致电'), n);
  assert.ok(n.includes('50.00' + TOPUP_STOP + '如果'), n);
});

test('充话费：跟真样本同形的假句 → 付款 RM50.00、名字「话费充值」（名字里没有电话的数字）', () => {
  const r = tngParse(TOPUP);
  assert.deepEqual(r, pay(5000, '话费充值'));
  assert.equal(/\d/.test(r.merchant), false);
});

// 整句的各种写法（空格有／没有、全形／半形逗号、句尾有／没有句号、电话带不带 +／空格／连字号）→ 付款「话费充值」
const TOPUP_PAY = [
  ['已从您的 TNG eWallet 中扣除 RM 50.00。 如果您在 30 分钟内未收到充值款， 请致电服务热线 +600-0000 0000。', 5000, '能有空格的地方全都有（句尾也有「。」）'],
  ['已从您的TNGeWallet中扣除RM50.00。如果您在30分钟内未收到充值款，请致电服务热线+600-0000 0000', 5000, '能没空格的地方全都没有'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款,请致电服务热线+600-0000 0000', 5000, '半形逗号'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款请致电服务热线+600-0000 0000', 5000, '没有逗号'],
  [TOPUP + '。', 5000, '句尾多一个全形「。」'],
  [TOPUP + '.', 5000, '句尾多一个半形「.」'],
  ['已从您的TNG eWallet中扣除 RM50.00如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000 0000', 5000, '金额后没有句号'],
  ['已从您的TNG eWallet中扣除 RM50.00.如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000 0000', 5000, '金额后是半形「.」'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线 +600-0000 0000', 5000, '热线和电话之间有空格'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线600-0000 0000', 5000, '电话没有 +'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线+60000000000', 5000, '电话只有数字'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线+60 0000 0000', 5000, '电话只用空格分段'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000-0000', 5000, '电话只用连字号分段'],
  ['已从您的TNG eWallet中扣除 RM12.30。如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000 0000', 1230, '金额 12.30'],
  ['已从您的TNG eWallet中扣除 RM1,234.50。如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000 0000', 123450, '千分位 RM1,234.50'],
  ['已从您的TNG eWallet中扣除 RM50。如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000 0000', 5000, '金额没有小数'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 5 分钟内未收到充值款，请致电服务热线+600-0000 0000', 5000, '分钟是一位数'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 120 分钟内未收到充值款，请致电服务热线+600-0000 0000', 5000, '分钟是三位数'],
  ['已从您的TNG eWallet中扣除 ＲＭ５０.００。如果您在 ３０ 分钟内未收到充值款，请致电服务热线＋６００－００００ ００００', 5000, '全形 RM、数字、＋、－（正规化成半形）'],
  [TOPUP.replaceAll(' ', TOPUP_IDEO_SPACE), 5000, '空格换成全形空格'],
];

for (const [t, amount, why] of TOPUP_PAY) {
  test(`充话费 → 付款「话费充值」：${why}`, () => {
    assert.deepEqual(tngParse(t), pay(amount, TNG_TOPUP_NAME), t);
  });
}

// 整句对不上 → 绝不是付款（不会自动记）；有充值＋扣钱字眼＋RM 金额的改成先问（topup_unsure），其他照旧
const TOPUP_NOT_PAY = [
  ['已从您的TNG eWallet中扣除 RM0.00。如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000 0000', { type: 'drop' }, '金额 0：不算话费、也没有合格的 RM 金额 → 照旧丢掉（有「充值」）'],
  ['已从您的TNG eWallet中扣除 RM100,000,000.00。如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000 0000', { type: 'drop' }, '金额超过上限 → 照旧丢掉'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000 000X', topupUnsure(5000), '电话里有英文字母 → 先问'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线(600) 0000 0000', topupUnsure(5000), '电话里有括号 → 先问'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线+6000', topupUnsure(5000), '电话太短 → 先问'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线', topupUnsure(5000), '没有电话 → 先问'],
  ['FAKE ' + TOPUP, topupUnsure(5000), '前面多一段字（英文）→ 先问'],
  ['提醒：' + TOPUP, topupUnsure(5000), '前面多一段字（中文）→ 先问'],
  [TOPUP + ' FAKE', topupUnsure(5000), '后面多一段字（英文）→ 先问'],
  [TOPUP + '。余额 RM120.00', topupUnsure(5000), '后面多一段字（余额）→ 先问，取第一个 RM 金额'],
  [TOPUP + '。。', topupUnsure(5000), '句尾两个句号 → 先问'],
  ['已从您的GO+中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000 0000', topupUnsure(5000), '开头不一样（不是 TNG eWallet）→ 先问'],
  ['已从您的TNG eWallet中扣除 RM50.00。充值款 30 分钟内未到账，请致电服务热线+600-0000 0000', topupUnsure(5000), '中间不一样 → 先问'],
  ['已从您的TNG eWallet中扣除 RM50.00。如果您在 1000 分钟内未收到充值款，请致电服务热线+600-0000 0000', topupUnsure(5000), '分钟是四位数 → 先问'],
  ['已从您的TNG eWallet中扣除 rm50.00。如果您在 30 分钟内未收到充值款，请致电服务热线+600-0000 0000', topupUnsure(5000), '小写 rm（整句规则只认大写 RM）→ 先问'],
  ['RM50.00 has been deducted from your TNG eWallet. If you do not receive your reload within 30 minutes, please call +600-0000 0000',
    topupUnsure(5000), '英文版（没有样本，假句子）→ 先问'],
];

for (const [t, want, why] of TOPUP_NOT_PAY) {
  test(`充话费对不上整句、不是付款：${why}`, () => {
    const r = tngParse(t);
    assert.notEqual(r.type, 'pay', t);
    assert.deepEqual(r, want, t);
  });
}

test('充话费：整句前面或后面多一段字 → 绝不是付款（整句规则锁住开头和结尾）', () => {
  // （不放纯数字：接在电话后面只是电话变长，那还是同一种句子）
  for (const extra of ['FAKE', '提醒', 'RM5', '。', '你好']) {
    assert.notEqual(tngParse(extra + TOPUP).type, 'pay', '前面多：' + extra);
    assert.notEqual(tngParse(extra + ' ' + TOPUP).type, 'pay', '前面多（空格）：' + extra);
    assert.notEqual(tngParse(TOPUP + extra + '。').type, 'pay', '后面多：' + extra);
    assert.notEqual(tngParse(TOPUP + ' ' + extra).type, 'pay', '后面多（空格）：' + extra);
  }
  assert.deepEqual(tngParse(TOPUP), pay(5000, TNG_TOPUP_NAME));   // 对照：原句是付款
});

// 分不出的充值 → topup_unsure（bot 先问）：有充值字眼＋扣钱字眼（扣除、扣款、deduct、deducted、deduction；英文要整个词）＋RM 金额
const TOPUP_ASK = [
  ['充值 RM50.00 已扣除', 5000, '中文「扣除」'],
  ['储值扣款 RM12.30', 1230, '中文「扣款」（储值）'],
  ['RM50.00 has been deducted for your reload', 5000, '英文 deducted（reload）'],
  ['TOPUP RM50.00 DEDUCTED', 5000, '全大写 TOPUP、DEDUCTED'],
  ['Top-up deduction RM12.30', 1230, 'top-up、deduction'],
  ['top up: deduct RM50 from wallet', 5000, 'top up、deduct'],
  ['Tambah nilai RM50.00 deducted', 5000, 'tambah nilai、deducted'],
];

for (const [t, amount, why] of TOPUP_ASK) {
  test(`分不出的充值 → 先问（topup_unsure）：${why}`, () => {
    assert.deepEqual(tngParse(t), topupUnsure(amount), t);
  });
}

test('分不出的充值：两个 RM 金额时取第一个（「余额 RM120.00，已扣除 RM50.00 充值」→ 12000）——先问、不会自动记，用户看了金额不对会按［不用］', () => {
  assert.deepEqual(tngParse('余额 RM120.00，已扣除 RM50.00 充值'), topupUnsure(12000));
  assert.deepEqual(tngParse('已扣除 RM50.00 充值，余额 RM120.00'), topupUnsure(5000));
});

test('分不出的充值：英文扣钱字眼要整个词（DEDUCTEDX、DEDUCTS、XDEDUCT 不算 → 照旧丢掉）', () => {
  assert.deepEqual(tngParse('Top up RM50.00 DEDUCTEDX'), { type: 'drop' });
  assert.deepEqual(tngParse('Top up RM50.00 DEDUCTS'), { type: 'drop' });
  assert.deepEqual(tngParse('Top up RM50.00 XDEDUCT'), { type: 'drop' });
  assert.deepEqual(tngParse('Top up RM50.00 DEDUCTED'), topupUnsure(5000));   // 对照：整个词才算
});

test('分不出的充值：有失败字眼 → 不先问，改成充值失败 topup_failed（Task 13 用户答第 7 题；以前是丢掉）（中文、英文、马来文）', () => {
  assert.deepEqual(tngParse('充值失败，已扣除 RM50.00'), { type: 'topup_failed', amountMinor: 5000 });
  assert.deepEqual(tngParse('Reload failed, RM50.00 deducted'), { type: 'topup_failed', amountMinor: 5000 });
  assert.deepEqual(tngParse('Top up unsuccessful, RM50.00 deducted'), { type: 'topup_failed', amountMinor: 5000 });
  assert.deepEqual(tngParse('Tambah nilai gagal, RM50.00 deducted'), { type: 'topup_failed', amountMinor: 5000 });
  assert.deepEqual(tngParse('充值成功，已扣除 RM50.00'), topupUnsure(5000));   // 对照：没有失败字眼就先问
});

test('分不出的充值：没有 RM 金额（或金额 0、超过上限）→ 照旧丢掉', () => {
  assert.deepEqual(tngParse('充值已扣除'), { type: 'drop' });
  assert.deepEqual(tngParse('充值已扣除 50.00'), { type: 'drop' });
  assert.deepEqual(tngParse('充值已扣除 RM0.00'), { type: 'drop' });
  assert.deepEqual(tngParse('充值已扣除 RM100,000,000.00'), { type: 'drop' });
  assert.deepEqual(tngParse('充值已扣除 RM50.00'), topupUnsure(5000));   // 对照
});

test('分不出的充值：没有扣钱字眼 → 照旧丢掉（旧的「充值」「Top Up」「TOPUP」「Tambah nilai」写法不变）', () => {
  assert.deepEqual(tngParse('Top Up RM50.00 berjaya'), { type: 'drop' });
  assert.deepEqual(tngParse('TOPUP RM50'), { type: 'drop' });
  assert.deepEqual(tngParse('Tambah nilai RM50 berjaya'), { type: 'drop' });
  assert.deepEqual(tngParse('FAKE充值成功'), { type: 'drop' });
  assert.deepEqual(tngParse('充值 RM50.00 成功'), { type: 'drop' });
  assert.deepEqual(tngParse('储值 RM50.00'), { type: 'drop' });
  assert.deepEqual(tngParse('FAKE RELOAD SHOP RM5 开张'), { type: 'drop' });
});

test('分不出的充值：有退款字眼（退款、退回、退还、refund）→ 照旧丢掉（例「充值未成功，已扣除的 RM50 已退回」）', () => {
  assert.deepEqual(tngParse('充值未成功，已扣除的 RM50 已退回'), { type: 'drop' });
  assert.deepEqual(tngParse('充值已扣除 RM50.00，退款处理中'), { type: 'drop' });
  assert.deepEqual(tngParse('充值已扣除 RM50.00，将退还'), { type: 'drop' });
  assert.deepEqual(tngParse('Reload RM50.00 deducted, refund in 3 days'), { type: 'drop' });
  for (const w of TNG_REFUND_WORDS) {
    assert.deepEqual(tngParse(`充值已扣除 RM50.00 ${w}`), { type: 'drop' }, w);
  }
  assert.deepEqual(tngParse('充值已扣除 RM50.00'), topupUnsure(5000));   // 对照：拿掉退款字眼就先问
});

test('分不出的充值（Task 9 修正 8）：退款字眼也认英文变化形 refunded、refunds（整个词）→ 照旧丢掉；对照：拿掉退款字眼就先问', () => {
  assert.deepEqual(tngParse('Reload RM50.00 deducted, refunded'), { type: 'drop' });
  assert.deepEqual(tngParse('Reload RM50.00 deducted, refunds in 3 days'), { type: 'drop' });
  assert.deepEqual(tngParse('TOP UP RM50.00 DEDUCTED, REFUNDED'), { type: 'drop' });
  assert.deepEqual(tngParse('Reload RM50.00 deducted'), topupUnsure(5000));   // 对照
});

test('分不出的充值（Task 9 修正 9，对照）：有扣钱字眼、没有充值字眼（例「已从您的TNG eWallet中扣除 RM50.00。」）→ 不是先问（照现在：认不出）', () => {
  for (const s of ['已从您的TNG eWallet中扣除 RM50.00' + TOPUP_STOP, 'RM50.00 has been deducted from your TNG eWallet.']) {
    const r = tngParse(s);
    assert.notEqual(r.type, 'topup_unsure', s);
    assert.deepEqual(r, unknown(5000, false), s);
  }
});

test('分不出的充值：有充值以外的丢掉字眼（积分、优惠券、广告、promo、voucher…）→ 照旧丢掉；「其他丢掉字眼」＝丢掉字眼去掉充值、失败字眼', () => {
  const others = TNG_DROP_WORDS.filter((w) => !TNG_RELOAD_WORDS.includes(w) && !TOPUP_FAIL.includes(w));
  assert.deepEqual(others, [
    'points', 'point', '积分', '优惠券', 'coupon', 'coupons', 'kupon', 'voucher', 'vouchers', 'baucar', '广告', 'promo', 'promos', 'promosi',
  ]);
  for (const w of others) {
    assert.deepEqual(tngParse(`充值已扣除 RM50.00 ${w}`), { type: 'drop' }, w);
  }
  assert.deepEqual(tngParse('充值广告：已扣除 RM5 送 50 积分'), { type: 'drop' });
  assert.deepEqual(tngParse('Reload promo: RM50.00 deducted'), { type: 'drop' });
  assert.deepEqual(tngParse('充值已扣除 RM50.00'), topupUnsure(5000));   // 对照
});

test('分不出的充值：像付款（支付＋RM、开头是「您已支付了」）→ 照旧认不出（像付款那条在前）', () => {
  assert.deepEqual(tngParse('充值已扣除，支付 RM50.00'), unknown(5000, true));
  assert.deepEqual(tngParse('您已支付了 RM50.00 充值 已扣除'), unknown(5000, true));
});

test('分不出的充值：像验证码 → 照旧是验证码（验证码比充值先）', () => {
  assert.deepEqual(tngParse('充值验证码 123456，已扣除 RM50.00'), { type: 'otp' });
});

test('效能：话费句型的刁难输入（500 字），每则 < 50 ms', () => {
  const head = '已从您的TNG eWallet中扣除 RM50.00。如果您在 30 分钟内未收到充值款，请致电服务热线';
  const inputs = [
    (head + '+' + '0 '.repeat(300)).slice(0, 500),
    (head + '0-'.repeat(300)).slice(0, 500),
    (head + '1'.repeat(500)).slice(0, 500),
    (head + '1 -'.repeat(200) + 'X').slice(0, 500),
    ('已从您的 TNG eWallet 中扣除 RM'.repeat(40)).slice(0, 500),
    ('已从您的TNG eWallet中扣除 RM' + '1'.repeat(500)).slice(0, 500),
    ('已从您的TNG eWallet中扣除 RM1,' + '111,'.repeat(200)).slice(0, 500),
    ('充值已扣除 RM1 '.repeat(60)).slice(0, 500),
  ];
  for (const s of inputs) {
    assert.equal(s.length, 500);
    const t0 = performance.now();
    tngParse(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `花了 ${ms.toFixed(1)} ms：${s.slice(0, 40)}`);
  }
});

// ======================= 充值失败（第二批 Task 13，用户答第 7 题）=======================
// 有充值字眼＋RM 金额，至少有一句有失败字眼（只用现有的：失败、failed、unsuccessful、gagal）、那句没有条件字（如果、假如、若、如、if、jika）
// （Task 15 改，见档尾那一段），又没有其他丢掉字眼 → topup_failed（取第一个 RM 金额；有退款字眼也算、不要求扣钱字眼）。auto-notify 再去找 48 小时内自动记的
// 同金额「话费充值」，找得到才问要不要撤销。其他照旧（以前有失败字眼的一律不算像付款、照丢）。全是假句子、假电话。
const topupFailed = (amountMinor) => ({ type: 'topup_failed', amountMinor });
const { TNG_COND_WORDS } = tngTopupMod;

test('充值失败：条件字一字不差（6 个、小写）；「未成功／不成功／没成功」不是丢掉字眼、也没加进失败字眼（这次不加，等样本）', () => {
  assert.deepEqual([...TNG_COND_WORDS], ['如果', '假如', '若', '如', 'if', 'jika']);
  for (const w of TNG_COND_WORDS) assert.equal(w, w.toLowerCase(), w);
  for (const w of ['未成功', '不成功', '没成功']) assert.ok(!TNG_DROP_WORDS.includes(w), w);
  assert.deepEqual(TOPUP_FAIL.filter((w) => TNG_DROP_WORDS.includes(w)), TOPUP_FAIL);
});

const TOPUP_FAILED_OK = [
  ['充值失败 RM50.00', 5000, '中文「充值失败」'],
  ['储值失败，RM12.30', 1230, '储值'],
  ['Reload failed: RM50.00', 5000, 'reload failed'],
  ['TOP UP FAILED RM50', 5000, '全大写 TOP UP FAILED、金额没有小数'],
  ['Top-up unsuccessful. Amount RM1,234.50', 123450, 'top-up unsuccessful、千分位'],
  ['TOPUP FAILED RM50.00', 5000, 'topup'],
  ['Tambah nilai gagal RM50.00', 5000, '马来文 tambah nilai gagal'],
  ['充值失败，已扣除 RM50.00，请致电服务热线+600-0000 0000', 5000, '后面有假电话（电话不取值）'],
  ['您的充值失败了：RM50.00', 5000, '中间夹别的字'],
];

for (const [t, amount, why] of TOPUP_FAILED_OK) {
  test(`充值失败 → topup_failed：${why}`, () => {
    assert.deepEqual(tngParse(t), topupFailed(amount), t);
  });
}

test('充值失败：有退回、退款字眼也是 topup_failed（失败退款也是失败；以前丢掉）；对照：没有失败字眼的退款照旧丢掉', () => {
  assert.deepEqual(tngParse('充值失败，RM50.00 已退回'), topupFailed(5000));
  assert.deepEqual(tngParse('充值失败，RM50.00 将退还到钱包'), topupFailed(5000));
  assert.deepEqual(tngParse('Reload failed. RM50.00 refunded'), topupFailed(5000));
  assert.deepEqual(tngParse('Top up unsuccessful, refund RM50.00 in 3 days'), topupFailed(5000));
  assert.deepEqual(tngParse('充值已扣除 RM50.00，退款处理中'), { type: 'drop' });
});

test('充值失败：有其他丢掉字眼（积分、优惠券、广告、promo、voucher…）→ 照旧丢掉；对照：拿掉就是 topup_failed', () => {
  const others = TNG_DROP_WORDS.filter((w) => !TNG_RELOAD_WORDS.includes(w) && !TOPUP_FAIL.includes(w));
  assert.equal(others.length, 14);
  for (const w of others) assert.deepEqual(tngParse(`充值失败 RM50.00 ${w}`), { type: 'drop' }, w);
  assert.deepEqual(tngParse('充值失败广告：RM5 送 50 积分'), { type: 'drop' });
  assert.deepEqual(tngParse('充值失败 RM50.00'), topupFailed(5000));
});

test('充值失败：没有 RM 金额（或金额 0、超过上限）→ 照旧丢掉；对照：有就 topup_failed', () => {
  for (const s of ['充值失败', '充值失败 50.00', '充值失败 RM0.00', '充值失败 RM100,000,000.00', 'Reload failed']) {
    assert.deepEqual(tngParse(s), { type: 'drop' }, s);
  }
  assert.deepEqual(tngParse('充值失败 RM50.00'), topupFailed(5000));
});

test('充值失败：有失败字眼、没有充值字眼（付款失败、转账失败）→ 照旧丢掉', () => {
  for (const s of ['付款失败 RM50.00', 'Payment failed RM50.00', 'Transaksi gagal RM50.00', '转账失败，RM50.00 已退回', '支付失败 RM50.00']) {
    assert.deepEqual(tngParse(s), { type: 'drop' }, s);
  }
});

// 条件句：成功通知常有「如充值失败，请联系…」这种尾巴 → 不算失败，照现在（这几句现在都是丢掉）
const TOPUP_FAIL_COND = [
  ['如充值失败，请联系客服。已扣除 RM50.00', '如'],
  ['如果充值失败，RM50.00 会退回', '如果'],
  ['假如充值失败，RM50.00 会退回', '假如'],
  ['若充值失败，RM50.00 会在 3 天内退回', '若'],
  ['If top up failed, RM50.00 will be refunded', 'if'],
  ['Jika tambah nilai gagal, RM50.00 akan dikembalikan', 'jika'],
  ['Reload RM50.00 successful. IF FAILED, CALL US', 'IF（大写）'],
];

for (const [s, w] of TOPUP_FAIL_COND) {
  test(`充值失败：有条件字「${w}」→ 不是 topup_failed，照现在（丢掉）`, () => {
    const r = tngParse(s);
    assert.notEqual(r.type, 'topup_failed', s);
    assert.deepEqual(r, { type: 'drop' }, s);
  });
}

test('充值失败：条件字拿掉就是 topup_failed（对照）；英文、马来文条件字要整个词（GIF、DIFF、JIKAN 不算）；「例如」在逗号后面那句不挡（Task 15，用户答 P7）', () => {
  assert.deepEqual(tngParse('充值失败，请联系客服。已扣除 RM50.00'), topupFailed(5000));
  assert.deepEqual(tngParse('Top up failed, RM50.00 will be refunded'), topupFailed(5000));
  assert.deepEqual(tngParse('Tambah nilai gagal, RM50.00 akan dikembalikan'), topupFailed(5000));
  assert.deepEqual(tngParse('Top up failed RM50.00 GIF'), topupFailed(5000));
  assert.deepEqual(tngParse('Top up failed RM50.00 DIFF'), topupFailed(5000));
  assert.deepEqual(tngParse('Tambah nilai gagal RM50.00 JIKAN'), topupFailed(5000));
  assert.deepEqual(tngParse('充值失败 RM50.00，例如网络问题'), topupFailed(5000));
});

test('充值失败：「未成功／不成功／没成功」不是失败字眼（这次没加）——有扣钱字眼照现在先问（topup_unsure）、没有就照旧丢掉', () => {
  for (const w of ['未成功', '不成功', '没成功']) {
    assert.deepEqual(tngParse(`充值${w}，已扣除 RM50.00`), topupUnsure(5000), w);
    assert.deepEqual(tngParse(`充值${w} RM50.00`), { type: 'drop' }, w);
  }
  assert.deepEqual(tngParse('充值未成功，已扣除的 RM50 已退回'), { type: 'drop' });   // 同上面「有退款字眼」那条
});

test('充值失败：「充值＋支付＋RM＋失败」→ topup_failed（以前有失败字眼就不算像付款、丢掉）；对照：没有充值字眼的支付失败照旧丢掉', () => {
  assert.deepEqual(tngParse('充值支付失败 RM50.00'), topupFailed(5000));
  assert.deepEqual(tngParse('您已支付了 RM50.00 充值失败'), topupFailed(5000));
  assert.deepEqual(tngParse('支付失败 RM50.00'), { type: 'drop' });
});

test('充值失败：话费整句、付款整句照旧（整句规则在前）；像验证码照旧是验证码（验证码在前）', () => {
  assert.deepEqual(tngParse(TOPUP), pay(5000, TNG_TOPUP_NAME));
  assert.deepEqual(tngParse('您已支付了RM50.00给 FAKE 充值失败店。'), pay(5000, 'FAKE 充值失败店'));
  assert.deepEqual(tngParse('充值失败，验证码 123456，RM50.00'), { type: 'otp' });
});

test('充值失败：两个 RM 金额取第一个', () => {
  assert.deepEqual(tngParse('充值失败 RM50.00，余额 RM120.00'), topupFailed(5000));
  assert.deepEqual(tngParse('余额 RM120.00，充值失败 RM50.00'), topupFailed(12000));
});

test('效能：充值失败的刁难输入（500 字），每则 < 50 ms', () => {
  const inputs = [
    ('充值失败 RM1 '.repeat(60)).slice(0, 500),
    ('gif 充值失败 '.repeat(60)).slice(0, 500),
    ('充值 failed jikan '.repeat(40)).slice(0, 500),
    ('如充值失败RM1,'.repeat(60)).slice(0, 500),
  ];
  for (const s of inputs) {
    assert.equal(s.length, 500);
    const t0 = performance.now();
    tngParse(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `花了 ${ms.toFixed(1)} ms：${s.slice(0, 40)}`);
  }
});

// ======================= 条件字只看同一句（第二批 Task 15，用户答 P7）=======================
// 不再整则挡：用句号、逗号分句（「。」「.」「,」；全形逗号、句点正规化后已是半形；数字里的点、逗号不切，例 RM50.00、RM1,000.00），
// 至少有一句「有失败字眼、没有条件字」才是 topup_failed。冒号、顿号不切；分号、惊叹号、问号、换行 Task 15c 起也切
// （用户 12-20 答 R4，见下面 Task 15c 那一段；原本在下面「不切」清单的「；」「！」「？」、换行四条搬过去改成 topup_failed）。
// 充值字眼、其他丢掉字眼、RM 金额照旧看整则。全是假句子。
const TOPUP_FAIL_OTHER_SENTENCE = [
  ['充值失败，已扣除 RM50.00。如有疑问请联系客服', '用户例子①：客服尾巴在「。」后面那句'],
  ['充值失败 RM50.00。详情如下：网络问题', '用户例子②：「详情如下」在「。」后面那句'],
  ['Reload failed RM50.00. If you need help, contact us', '英文：If 在「.」后面那句'],
  ['Top up failed RM50.00, if any issue call us', '英文：if 在「,」后面那句'],
  ['如充值失败请重试。充值失败 RM50.00', '至少一句：一句有条件字、另一句没有'],
  ['如有疑问请联系客服,3 天内充值失败 RM50.00', '逗号前面不是数字、后面紧接数字也要切（条件字在前一句）'],
];

for (const [s, why] of TOPUP_FAIL_OTHER_SENTENCE) {
  test(`条件字只看同一句（Task 15）：${why} → topup_failed`, () => {
    assert.deepEqual(tngParse(s), topupFailed(5000), s);
  });
}

const TOPUP_FAIL_SAME_SENTENCE = [
  ['Top up failed RM50.00 if any issue', '数字里的点不切'],
  ['Top up failed RM1,000.00 if any issue', '数字里的逗号不切'],
  ['充值失败 RM50.00：如有疑问请联系客服', '「：」不切'],
  ['充值失败 RM50.00、如有疑问请联系客服', '「、」不切'],
  ['充值失败例如网络问题 RM50.00', '同一句的「例如」照挡（中文照包含）'],
];

for (const [s, why] of TOPUP_FAIL_SAME_SENTENCE) {
  test(`条件字只看同一句（Task 15）：${why} → 条件字跟失败字同一句，不是 topup_failed（丢掉）`, () => {
    const r = tngParse(s);
    assert.notEqual(r.type, 'topup_failed', s);
    assert.deepEqual(r, { type: 'drop' }, s);
  });
}

// ======================= 分句也看惊叹号、问号、分号和换行（第二批 Task 15c，用户 12-20 答 R4）=======================
// 「！」「？」「；」全形、半形都切（正规化后全形已是半形）；换行也切：CRLF、只有 CR、只有 LF，加上行分隔（U+2028）、
// 段分隔（U+2029）。分句改吃原文：先照换行切，每行再正规化、小写、照句读切（正规化会把换行变空格，所以要先切）。
// 冒号、顿号照旧不切；数字里的点、逗号照旧不切（见上面 Task 15 的清单）。只影响「充值失败」的条件字判断。全是假句子。
// 行分隔、段分隔用 fromCharCode 造（原始码不写跳脱）
const LINE_SEP = String.fromCharCode(0x2028);
const PARA_SEP = String.fromCharCode(0x2029);
const TOPUP_FAIL_SPLIT_R4 = [
  ['充值失败 RM50.00！如有疑问请联系客服', '全形「！」'],
  ['充值失败 RM50.00!如有疑问请联系客服', '半形「!」'],
  ['充值失败 RM50.00？如有疑问请联系客服', '全形「？」'],
  ['充值失败 RM50.00?如有疑问请联系客服', '半形「?」'],
  ['充值失败 RM50.00；如有疑问请联系客服', '全形「；」'],
  ['充值失败 RM50.00;如有疑问请联系客服', '半形「;」'],
  ['充值失败 RM50.00\n如有疑问请联系客服', '换行（只有 LF）'],
  ['充值失败 RM50.00\r\n如有疑问请联系客服', '换行（CRLF）'],
  ['充值失败 RM50.00\r如有疑问请联系客服', '换行（只有 CR）'],
  [`充值失败 RM50.00${LINE_SEP}如有疑问请联系客服`, '行分隔 U+2028'],
  [`充值失败 RM50.00${PARA_SEP}如有疑问请联系客服`, '段分隔 U+2029'],
  ['\n\n充值失败 RM50.00\n\n\n如有疑问请联系客服\n', '开头、结尾是换行，中间连续空行（LF）'],
  ['\r\n充值失败 RM50.00\r\n\r\n如有疑问请联系客服\r\n\r\n', '开头、结尾是换行，中间连续空行（CRLF）'],
];

for (const [s, why] of TOPUP_FAIL_SPLIT_R4) {
  test(`分句也看惊叹号、问号、分号和换行（Task 15c）：${why} → 条件字在下一句，topup_failed`, () => {
    assert.deepEqual(tngParse(s), topupFailed(5000), s);
  });
}

// 条件字跟失败字在同一行、同一句（那行没有别的失败句）→ 照旧不是 topup_failed（丢掉）；开头结尾的换行、连续空行不影响
const TOPUP_FAIL_SAME_LINE_R4 = [
  ['如充值失败请重试\n已扣除 RM50.00', '条件字跟失败字同一行（LF）'],
  ['如充值失败请重试\r\n已扣除 RM50.00', '条件字跟失败字同一行（CRLF）'],
  ['\n\n如充值失败请重试 RM50.00\n\n\n', '开头、结尾是换行，连续空行'],
  [`已扣除 RM50.00${LINE_SEP}如充值失败请重试`, '行分隔后面那行有条件字'],
  ['Top up failed RM1,000.00 if any issue\n', '数字里的逗号照旧不切（结尾多一个换行）'],
];

for (const [s, why] of TOPUP_FAIL_SAME_LINE_R4) {
  test(`分句也看惊叹号、问号、分号和换行（Task 15c）：${why} → 不是 topup_failed（丢掉）`, () => {
    const r = tngParse(s);
    assert.notEqual(r.type, 'topup_failed', s);
    assert.deepEqual(r, { type: 'drop' }, s);
  });
}

// Task 15c 审核 Minor 1、2（主控并进 Task 16c，只补测试、不改行为）
test('分句也看换行（Task 15c 审核 Minor 1，用户接受的后果）：换行会把折行的条件句切开——「如果您的」换行「充值失败请联系客服 RM50.00」→ topup_failed', () => {
  assert.deepEqual(tngParse('如果您的\n充值失败请联系客服 RM50.00'), topupFailed(5000));
  // 对照：同一句不折行 → 条件字跟失败字同一句，照旧丢掉
  assert.deepEqual(tngParse('如果您的充值失败请联系客服 RM50.00'), { type: 'drop' });
});

test('分句也看换行（Task 15c 审核 Minor 2）：条件字那行在前、失败那行在后——「如有疑问请联系客服」换行「充值失败 RM50.00」→ topup_failed', () => {
  assert.deepEqual(tngParse('如有疑问请联系客服\n充值失败 RM50.00'), topupFailed(5000));
  // 对照：两行接成同一句（中间只有空格）→ 照旧丢掉
  assert.deepEqual(tngParse('如有疑问请联系客服 充值失败 RM50.00'), { type: 'drop' });
});

test('分句改吃原文（Task 15c）：多行的付款整句（付款①中间有换行）照旧是付款；开头结尾的换行不影响；非字串照旧不 throw、认不出', () => {
  assert.deepEqual(tngParse('您已支付了\nFAKE 店\nRM16.40'), pay(1640, 'FAKE 店'));
  assert.deepEqual(tngParse('您已支付了\r\nFAKE 店\r\nRM16.40'), pay(1640, 'FAKE 店'));
  assert.deepEqual(tngParse(`您已支付了${LINE_SEP}FAKE 店${PARA_SEP}RM16.40`), pay(1640, 'FAKE 店'));
  assert.deepEqual(tngParse('\n\n您已支付了 FAKE 店 RM16.40\n\n'), pay(1640, 'FAKE 店'));
  for (const v of [undefined, null, 123, {}, ['充值失败 RM50.00'], new String('充值失败 RM50.00')]) {
    assert.doesNotThrow(() => tngParse(v));
    assert.deepEqual(tngParse(v), unknown(null, false));
  }
});

// ======================= 待商家接收的付款、商家取消（第二批 Task 16，用户 12-15 答 P3）=======================
// 付款⑧：〈商家〉: RM〈金额〉已从您的TNG eWallet中扣除。您支付给〈名字〉 账户号码 〈账号〉 的款项正待商家接收。
// → 付款＋pending true（商家＝冒号前那段，照付款⑤：tngCleanDeductName＋tngRemitNameOk；「您支付给」后面的名字不取、不比对；
// 账号不取值、不进任何地方）。句型对上、但金额或商家不合格（含「商家里有账号的数字」「商家里像电话号码：数字之间只隔空格、
// 标点，累计 7 个以上」——修正 M-1 起跟 botCleanMerchant 同一个量法）
// → 不往下比（往下比会因为「支付」算像付款，整则原文含账号被送去 AI）：Task 16c（用户 12-20）起拿得到金额 → has_number
// （金额＝句型的金额，它不合格才退回第一个 RM 金额；只发「带账户或电话号码」提醒、不记、不送 AI），拿不到 → 认不出＋moneyish false。
// 商家取消：「您的RM〈金额〉 交易已被商家取消。…」→ pay_cancelled（开头要对上，后面不管；金额不合格不算）。
// 写法照只读查到的样本，商家、号码、编号全换成假的。
const PEND_ACCT = '0000000000';
const pendText = (merchant, { amt = 'RM100.00', name = merchant, acct = PEND_ACCT } = {}) =>
  `${merchant}: ${amt}已从您的TNG eWallet中扣除。您支付给${name} 账户号码 ${acct} 的款项正待商家接收。`;
const PEND_TEXT = pendText('FAKE TELCO');
const pendPay = (amountMinor, merchant) => ({ type: 'pay', amountMinor, merchant, pending: true });
// 带账户或电话号码、所以不自动记（第二批 Task 16c，用户 12-20）：只带金额
const hasNumber = (amountMinor) => ({ type: 'has_number', amountMinor });
const acctOnly = (amountMinor) => ({ type: 'acct_only', amountMinor });   // Task 16e（用户 12-20 答 U9）
const payCancelled = (amountMinor) => ({ type: 'pay_cancelled', amountMinor });
const CANCEL_TEXT = '您的RM100.00 交易已被商家取消。交易参考(FAKE0000000000)。更多详情，请前往交易记录页面。';
const FW_COLON = String.fromCodePoint(0xff1a);

test('待商家接收（Task 16）：样本写法（假商家、假 10 位号码）→ 付款 RM100.00、商家＝冒号前那段、pending true；结果里没有账号的数字', () => {
  const r = tngParse(PEND_TEXT);
  assert.deepEqual(r, pendPay(10000, 'FAKE TELCO'));
  assert.equal(r.pending, true);
  assert.ok(!JSON.stringify(r).includes(PEND_ACCT));
});

const PEND_OK = [
  [PEND_TEXT.replace(': RM', `${FW_COLON} RM`), '全形冒号（正规化成半形）'],
  ['FAKE TELCO:RM100.00已从您的TNG eWallet中扣除。您支付给FAKE TELCO 账户号码 0000000000 的款项正待商家接收。', '冒号后没有空格'],
  ['FAKE TELCO: RM 100.00 已从您的 TNG eWallet 中扣除。 您支付给 FAKE TELCO 账户号码 0000000000 的款项正待商家接收。', '能有空格的地方都有空格'],
  ['FAKE TELCO: RM100.00已从您的TNGeWallet中扣除您支付给FAKE TELCO账户号码0000000000的款项正待商家接收', '能省的空格、句号都省掉'],
  [PEND_TEXT.replace(/。/g, '.'), '句号是半形「.」'],
];

for (const [s, why] of PEND_OK) {
  test(`待商家接收（Task 16）：${why} → 照样是付款＋pending`, () => {
    assert.deepEqual(tngParse(s), pendPay(10000, 'FAKE TELCO'), s);
  });
}

test('待商家接收（Task 16）：别家同样写法也认（FAKE TELCO SDN BHD）；千分位金额；结尾的「.」照付款⑤留着；「您支付给」后面的名字不取、不比对', () => {
  assert.deepEqual(tngParse(pendText('FAKE TELCO SDN BHD')), pendPay(10000, 'FAKE TELCO SDN BHD'));
  assert.deepEqual(tngParse(pendText('FAKE TELCO', { amt: 'RM1,234.50' })), pendPay(123450, 'FAKE TELCO'));
  assert.deepEqual(tngParse(pendText('FAKE SDN. BHD.')), pendPay(10000, 'FAKE SDN. BHD.'));
  assert.deepEqual(tngParse(pendText('FAKE TELCO', { name: 'ANOTHER FAKE NAME' })), pendPay(10000, 'FAKE TELCO'));
});

test('待商家接收（Task 16）：账号带 +、空格、连字号、英文字母也认（账号不取值）；账号 1 字、40 字都认', () => {
  for (const acct of ['+60000000000', '000-000 0000', 'FAKE0000', 'A', '0'.repeat(40), '+0 0-0 A']) {
    assert.deepEqual(tngParse(pendText('FAKE TELCO', { acct })), pendPay(10000, 'FAKE TELCO'), acct);
  }
});

const PEND_BAD = [
  [pendText('FAKE RM5 SHOP', { name: 'X' }), 10000, '商家里有 RM5、实付 RM100.00（金额用句型的金额 100，不是第一个 RM 金额；修正 M-4）'],
  [pendText('您的 FAKE', { name: 'X' }), 10000, '商家有「您」'],
  [pendText('FAKE 钱包', { name: 'X' }), 10000, '商家有钱包字眼'],
  [pendText('FAKE TNG', { name: 'X' }), 10000, '商家有整个词 TNG'],
  [pendText('FAKE 01234', { name: 'X', acct: '01234' }), 10000, '账号刚好 5 位、商家里有'],
  [pendText('FAKE TELCO', { amt: 'RM0.00' }), null, '金额 0（没有合格的 RM 金额 → rmMinor null）'],
  [pendText('FAKE TELCO', { amt: 'RM100,000,000.00' }), null, '金额超过上限'],
  [pendText('...', { name: 'X' }), 10000, '商家只有「.」'],
];

// 认字补齐（用户 2026-12-28）：以前商家里像电话的只提醒（has_number）；现在号码拿掉、照样当付款＋pending，号码不留
for (const [name, acct, left] of [
  ['FAKE 0000000000', undefined, 'FAKE'], ['FAKE 000-000 0000', undefined, 'FAKE'], ['FAKE 0-1-2-3-4-5-6', 'X0123456', 'FAKE'],
  ['FAKE 1234567', 'ABC12', 'FAKE'], ['012-345 6789', '+60 12-345 6789', 'TNG 付款'], ['FAKE 012-345 6789', '+60 12-345 6789', 'FAKE'],
]) {
  test(`待商家接收（认字补齐）：商家「${name}」像电话 → 号码拿掉、照样记成「${left}」`, () => {
    assert.deepEqual(tngParse(pendText(name, { name: 'X', acct })), pendPay(10000, left));
  });
}

// Task 16c（用户 12-20，方案审核必须改 1）：不合格不管原因，拿得到金额（句型的金额，不合格才第一个 RM 金额）→ has_number；
// 拿不到任何合格金额（rm 写 null 的两条）→ 照旧认不出＋moneyish false
for (const [s, rm, why] of PEND_BAD) {
  const want = rm === null ? unknown(null, false) : hasNumber(rm);
  const what = rm === null ? '拿不到金额 → 认不出＋moneyish false' : `has_number（金额 ${rm}）`;
  test(`待商家接收（Task 16、16c）不合格：${why} → ${what}（不往下比、不当像付款，不会送 AI）`, () => {
    assert.deepEqual(tngParse(s), want, s);
  });
}

test('待商家接收（Task 16）：对照——账号数字不到 5 位、商家的数字不包含账号、商家只有 6 位连续数字 → 照样是付款', () => {
  assert.deepEqual(tngParse(pendText('FAKE 0123', { name: 'X', acct: '0123' })), pendPay(10000, 'FAKE 0123'));
  assert.deepEqual(tngParse(pendText('FAKE 12345', { name: 'X', acct: '98765' })), pendPay(10000, 'FAKE 12345'));
  assert.deepEqual(tngParse(pendText('FAKE 123456', { name: 'X', acct: 'ABC12' })), pendPay(10000, 'FAKE 123456'));
});

// 修正 I-1（主控裁定）：tngParse 最后要回 unknown 时，正规化后的文字有「账户号码」→ 不送 AI（AI 回的商家只过 tngSafeNote、
// 不拿数字，号码可能进备注）。不另要求「待商家接收」；只改认不出，其他种类不受影响。
// Task 16c（用户 12-20）：原本 moneyish 是 true（有钱字眼）、又有 RM 金额的 → has_number（金额＝第一个 RM 金额，
// 发「带账户或电话号码」提醒）；没有钱字眼或没有金额 → 照旧认不出＋moneyish false（「看不懂」提醒或只记 event）。
const ACCT_ODD = [
  [PEND_TEXT + '谢谢', '句型后面多一段字'],
  [pendText('FAKE TELCO', { acct: '0'.repeat(41) }), '账号 41 字'],
  [pendText('FAKE TELCO', { acct: '000*0000' }), '账号带 *'],
  [pendText('FAKE TELCO', { acct: '000/0000' }), '账号带 /'],
  [pendText('FAKE TELCO', { acct: '000.000.0000' }), '账号带 .'],
  [pendText('FAKE TELCO', { acct: '(000)0000' }), '账号带括号'],
];
for (const [s, why] of ACCT_ODD) {
  test(`待商家接收（Task 16 修正 I-1、16c）：${why} → 对不上付款⑧句型；有「账户号码」、有「支付」、有 RM 金额 → has_number（金额 100，不送 AI）`, () => {
    assert.deepEqual(tngParse(s), hasNumber(10000), s);
  });
}

test('修正 I-1 对照：同样走样的句子拿掉「账户号码」四个字 → moneyish 照旧（现在是 true：有「支付」）', () => {
  for (const [s, why] of ACCT_ODD) {
    const t = s.replace('账户号码 ', '');
    assert.ok(!t.includes('账户号码'), why);
    assert.deepEqual(tngParse(t), unknown(10000, true), why);
  }
});

test('修正 I-1、Task 16c：不是付款⑧的句子、有「账户号码」也一样（只要最后是认不出）：有钱字眼又有 RM 金额 → has_number；对照：拿掉四个字 → 认不出＋moneyish true', () => {
  assert.deepEqual(tngParse('RM10.00 已转账到账户号码 0000000000。'), hasNumber(1000));
  assert.deepEqual(tngParse('RM10.00 已转账到 0000000000。'), unknown(1000, true));
});

test('Task 16c、16e：没对上句型、有「账户号码」，但没有合格的 RM 金额 → 照旧认不出＋moneyish false（不是 has_number）；有 RM 金额、没钱字眼 → acct_only（Task 16e，用户 12-20 答 U9）', () => {
  assert.deepEqual(tngParse('账户号码 0000000000 已更新'), unknown(null, false), '没钱字眼、没金额');
  assert.deepEqual(tngParse('FAKE 账户号码 0000000000 余额 RM10.00'), acctOnly(1000), '有 RM 金额、没钱字眼');
  assert.deepEqual(tngParse('账户号码 0000000000 支付成功'), unknown(null, false), '有钱字眼、没金额');
  assert.deepEqual(tngParse('账户号码 0000000000 支付 RM0.00'), unknown(null, false), '有钱字眼、金额 0（不合格）');
  // 对照：同样的句子补上钱字眼与合格金额 → has_number（确认上面不是一律认不出）
  assert.deepEqual(tngParse('账户号码 0000000000 支付 RM10.00'), hasNumber(1000));
});

test('修正 I-1／整段审核 I-1：有「账户号码」、名字不取自原文的结果（要丢、充值失败、分不出的充值、商家取消、验证码）→ 照旧，不受影响', () => {
  assert.deepEqual(tngParse('账户号码 0000000000 的积分已到账'), { type: 'drop' });
  assert.deepEqual(tngParse('充值 RM50.00 已从账户号码 0000000000 扣除'), { type: 'topup_unsure', amountMinor: 5000 });
  assert.deepEqual(tngParse('您的RM100.00 交易已被商家取消。交易参考(FAKE0000000000)。账户号码 0000000000'), { type: 'pay_cancelled', amountMinor: 10000 });
  assert.deepEqual(tngParse('充值失败 RM50.00，账户号码 0000000000'), { type: 'topup_failed', amountMinor: 5000 });
  assert.deepEqual(tngParse('123456 是您的验证码，账户号码 0000000000'), { type: 'otp' });
});

// Task 16c 改写（不删）：tngNamed 遇到「账户号码」改回 has_number、不再经过 tngUnknown；付款⑧不合格拿得到金额也直接回 has_number，
// 拿不到才经过 tngUnknown。护栏照留：以后新增的 pay／transfer_in 出口一定要包 tngNamed（下面 tngNamed 那几行与 pay 总数）
test('修正 I-1／整段审核 I-1／Task 16c：tng-parse.ts 组「认不出」结果的地方只有 tngUnknown 一个（「账户号码」保险在里面）、三个出口（收到转账写着失败／待接收、付款⑧拿不到金额、最后）都经过它；组 has_number 的只有三处（tngNamed、付款⑧不合格、tngUnknown）；名字取自原文的 7 个出口都包 tngNamed，没包的 pay 只有付款⑧合格与话费充值', () => {
  const raw = readFileSync(new URL('../supabase/functions/_shared/tng-parse.ts', import.meta.url), 'utf8');
  const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  const n = (s) => code.split(s).length - 1;
  assert.ok(code.length > 1000 && code.includes('export function tngParse('), '去注释后还要读得到程式');
  assert.equal(n("type: 'unknown',"), 1, '只能有一个地方组 unknown 结果');
  assert.equal(n('function tngUnknown('), 1, 'tngUnknown 的定义');
  assert.equal(n('tngUnknown('), 4, '一个定义＋三个出口（收到转账写着失败／待接收（第四批第 3 题）、付款⑧拿不到金额、最后）');
  // Task 16c：has_number 只在这三处组（型别清单那行用分号，不算）
  assert.equal(n("type: 'has_number',"), 3, 'tngNamed、付款⑧不合格、tngUnknown');
  const named = code.slice(code.indexOf('function tngNamed('), code.indexOf('\n}\n', code.indexOf('function tngNamed(')));
  assert.ok(named.length > 0 && named.includes("type: 'has_number',") && named.includes('TNG_ACCT_WORD'), 'tngNamed 里看「账户号码」、回 has_number');
  // 整段审核 I-1：带名字的出口（收到转账、付款②③、付款①、付款⑤扫码扣款、付款⑥ RFID、汇款）
  assert.equal(n('function tngNamed('), 1, 'tngNamed 的定义');
  assert.equal(n("tngNamed({ type: 'transfer_in',"), 2, '收到转账的两种写法');
  assert.equal(n("tngNamed({ type: 'pay',"), 5, '付款②③、①、⑤、⑥、汇款（转账给别人同一段）');
  assert.equal(n("{ type: 'transfer_in',"), 2, '组 transfer_in 的只有两处');
  assert.equal(n("{ type: 'pay',"), 7, '组 pay 的一共 7 处（5 处包 tngNamed＋付款⑧合格＋话费充值）');
  assert.equal(n("{ type: 'pay', amountMinor, merchant: name || TNG_PAY_NAME, pending: true }"), 1, '付款⑧合格（不包，自己拿掉号码）');
  assert.equal(n("{ type: 'pay', amountMinor, merchant: TNG_TOPUP_NAME }"), 1, '话费充值（名字固定，不包）');
});

// ======================= 只有账户号码的通知（第二批 Task 16e，用户 12-20 答 U9）=======================
// 最后认不出（tngUnknown）时：文字有「账户号码」、有合格的 RM 金额（rmMinor 不是 null）、原本 moneyish 是 false、也没有扣钱字眼
// → acct_only（amountMinor＝第一个 RM 金额，可能是余额）。原本 moneyish true 的、或有扣钱字眼（TNG_DEDUCT_WORDS，修正第 1 轮
// 主控裁定 B）的 → has_number；没有金额的照旧认不出＋moneyish false。扣钱字眼只影响有「账户号码」这一支：没有账户号码的句子
// moneyish 照旧只看钱字眼（不会因为「扣除」被送 AI）。全是假商家、假号码（0 开头）
const ACCT_ONLY_BASE = 'FAKE 账户号码 0000000000 余额 RM10.00';

test('Task 16e：有「账户号码」、有 RM 金额、没有钱字眼 → acct_only（金额＝第一个 RM 金额；千分位；有两个 RM 金额取第一个）', () => {
  assert.deepEqual(tngParse(ACCT_ONLY_BASE), acctOnly(1000));
  assert.deepEqual(tngParse('FAKE 账户号码 0000000000 余额 RM1,234.50'), acctOnly(123450));
  assert.deepEqual(tngParse('FAKE 账户号码 0000000000 RM5.00 余额 RM10.00'), acctOnly(500), '两个金额取第一个');
  assert.deepEqual(tngParse('账户号码 0000000000\nRM 10.00'), acctOnly(1000), '换行、RM 后有空格');
});

test('Task 16e 对照（修正第 1 轮加扣钱字眼）：同一句加上任何一个钱字眼（TNG_MONEY_WORDS）或扣钱字眼（TNG_DEDUCT_WORDS）→ has_number（不是 acct_only）', () => {
  assert.ok(TNG_MONEY_WORDS.length >= 10, '钱字眼清单要读得到');
  assert.ok(TNG_DEDUCT_WORDS.length >= 5, '扣钱字眼清单要读得到');
  for (const w of [...TNG_MONEY_WORDS, ...TNG_DEDUCT_WORDS]) {
    assert.deepEqual(tngParse(`${ACCT_ONLY_BASE} ${w}`), hasNumber(1000), w);
  }
});

// 修正第 1 轮（主控裁定 B）：扣钱字眼照 TNG_DEDUCT_WORDS 原本的比法（tngHasWord：英文整个词、不分大小写；中文照包含）
test('Task 16e 修正第 1 轮：有「账户号码」、有 RM 金额、写着扣除／扣款／deducted → has_number；英文大写也算；英文不是整个词（deductible）→ 照旧 acct_only', () => {
  assert.deepEqual(tngParse('FAKE 账户号码 00000 RM50.00 已扣除'), hasNumber(5000));
  assert.deepEqual(tngParse('账户号码 0000000000 扣款 RM10.00'), hasNumber(1000));
  assert.deepEqual(tngParse(`${ACCT_ONLY_BASE} DEDUCTED`), hasNumber(1000), '大写');
  assert.deepEqual(tngParse(`${ACCT_ONLY_BASE} Deduction`), hasNumber(1000), '首字大写');
  assert.deepEqual(tngParse(`${ACCT_ONLY_BASE} deductible`), acctOnly(1000), '不是整个词');
  assert.deepEqual(tngParse(`${ACCT_ONLY_BASE} undeducted`), acctOnly(1000), '前面接英文字母');
});

test('Task 16e 修正第 1 轮对照：扣钱字眼只影响有「账户号码」这一支——同样的句子拿掉「账户号码」→ 照旧认不出、moneyish false（不会因为扣除被送 AI）', () => {
  for (const s of ['FAKE 账户号码 00000 RM50.00 已扣除', '账户号码 0000000000 扣款 RM50.00', `FAKE 账户号码 0000000000 RM50.00 deducted`]) {
    assert.equal(tngParse(s).type, 'has_number', s);
    const t = s.replace('账户号码 ', '');
    assert.ok(!t.includes('账户号码'), t);
    assert.deepEqual(tngParse(t), unknown(5000, false), t);
  }
});

// 审核 M6：付款⑤（扫码扣款）句型落空（编号后面、中间多了字），文字别处有「账户号码」→ 往下比到最后（tngUnknown）；
// 句子本身有「扣除」→ has_number（不是 acct_only）。名字检查不过（商家有「您」）又落空也一样。假商家、0 开头假号码
test('Task 16e 修正第 1 轮（审核 M6）：付款⑤句型落空、别处有「账户号码」→ has_number（句子的「扣除」算扣钱字眼）；对照：拿掉「账户号码」→ 照旧认不出＋moneyish false；句型对上 → 照旧付款', () => {
  const qr = (merchant, tail = '') => `${merchant}: RM100.00 已从您的 TNG eWallet 中扣除。商家参考编号 FAKE0000000001${tail}`;
  const cases = [
    [qr('FAKECHA', '。账户号码 0000000000'), '编号后面多了账户号码'],
    ['FAKECHA: RM100.00 已从您的 TNG eWallet 中扣除。账户号码 0000000000。商家参考编号 FAKE0000000001', '中间多了账户号码'],
    [qr('您的 FAKE', ' 账户号码 0000000000'), '商家名字检查不过、又落空'],
  ];
  for (const [s, why] of cases) {
    assert.deepEqual(tngParse(s), hasNumber(10000), why);
    const t = s.replace('账户号码 ', '');
    assert.ok(!t.includes('账户号码'), why);
    assert.deepEqual(tngParse(t), unknown(10000, false), `${why}：拿掉四个字`);
  }
  assert.deepEqual(tngParse(qr('FAKECHA', '。')), pay(10000, 'FAKECHA'), '对照：句型对上');
});

test('Task 16e 对照：拿掉金额（或金额不合格）→ 照旧认不出＋moneyish false；拿掉「账户号码」→ 照旧认不出（金额照拆、moneyish false）', () => {
  assert.deepEqual(tngParse('FAKE 账户号码 0000000000 余额'), unknown(null, false), '没有金额');
  assert.deepEqual(tngParse('FAKE 账户号码 0000000000 余额 RM0.00'), unknown(null, false), '金额 0');
  assert.deepEqual(tngParse('FAKE 账户号码 0000000000 余额 RM100,000,000.00'), unknown(null, false), '金额超过上限');
  // 整段审核（16e r1-M2）：扣钱字眼的判断在「有金额」里面——有「账户号码」、写着扣除、但没有金额 → 照旧认不出（不是 has_number）
  assert.deepEqual(tngParse('FAKE 账户号码 0000000000 已扣除'), unknown(null, false), '没有金额、有扣除');
  const noAcct = ACCT_ONLY_BASE.replace('账户号码 ', '');
  assert.ok(!noAcct.includes('账户号码'));
  assert.deepEqual(tngParse(noAcct), unknown(1000, false), '拿掉四个字');
});

test('Task 16e 对照：其他种类照旧不受影响——要丢的字眼、名字取自原文的出口（没有钱字眼也是 has_number）、付款⑧不合格又拿不到金额', () => {
  assert.deepEqual(tngParse('账户号码 0000000000 的积分 RM10.00'), { type: 'drop' });
  assert.deepEqual(tngParse('于01-Jan-2026 09:05 通过RFID扣除了RM 0.90账户号码通行费'), hasNumber(90));
  assert.deepEqual(tngParse(pendText('FAKE TELCO', { amt: 'RM0.00' })), unknown(null, false));
});

test('Task 16e：tng-parse.ts 组 acct_only 的地方只有一处、在 tngUnknown 里面（不另开出口）', () => {
  const raw = readFileSync(new URL('../supabase/functions/_shared/tng-parse.ts', import.meta.url), 'utf8');
  const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  const start = code.indexOf('function tngUnknown(');
  const end = code.indexOf('\n}\n', start);
  assert.ok(start >= 0 && end > start, '切得到 tngUnknown');
  assert.equal(code.split("{ type: 'acct_only',").length - 1, 1, '组 acct_only 的只有一处');
  assert.ok(code.slice(start, end).includes("{ type: 'acct_only',"), '在 tngUnknown 里面');
  assert.equal(code.split('tngUnknown(').length - 1, 4, '一个定义＋三个出口');
});

// 认字补齐（用户 2026-12-28）改了下面这两组的预期：以前带「账户号码」一律 has_number，现在拿前面的名字照样记、号码不留。
// 整段审核 I-1（主控裁定 A、放宽）：名字（商家、对方名字）取自原文的结果，正规化后的文字有「账户号码」→ 不记、不送 AI；
// 付款⑧合格的除外。Task 16c（用户 12-20）起回 has_number（金额照该出口的金额；发「带账户或电话号码」提醒，不再发「看不懂」）。
// 付款⑤扫码扣款、汇款的名字检查（tngRemitNameOk 挡「账户」）本来就挡得住（往下比到最后、有「支付」或「汇款」也是 has_number），这道是第二层。
const ACCT_NAMED = [
  ['您已支付了FAKE TELCO 账户号码 0000000000 RM100.00', pay(10000, 'FAKE TELCO'), '付款①（商家在前）'],
  ['您已支付了RM100.00给 FAKE TELCO 账户号码 0000000000。', pay(10000, 'FAKE TELCO'), '付款②（给）'],
  ['您已经支付了 RM100.00 至 FAKE TELCO 账户号码 0000000000。', pay(10000, 'FAKE TELCO'), '付款③（至）'],
  ['FAKE PERSON 账户号码 0000000000 已转账 RM100.00 给您。',
    { type: 'transfer_in', amountMinor: 10000, name: 'FAKE PERSON' }, '收到转账'],
  ['FAKE TELCO 账户号码 0000000000: RM100.00 已从您的 TNG eWallet 中扣除。商家参考编号 FAKE0000000001',
    pay(10000, 'FAKE TELCO'), '付款⑤扫码扣款'],
  ['RM 100.00已成功汇款到 FAKE PERSON 账户号码 0000000000。', pay(10000, 'FAKE PERSON'), '汇款'],
];
for (const [s, want, why] of ACCT_NAMED) {
  test(`认字补齐：${why}的名字带「账户号码＋号码」→ 拿前面的名字照样记，号码不留`, () => {
    assert.deepEqual(tngParse(s), want, s);
  });
}

// Task 16c：付款⑤的商家有「账户号码」时名字检查一定挡（有「账户」），这句又没有钱字眼，往下比到最后会是「看不懂」；
// 所以商家里有「账户号码」就照样交 tngNamed（因为号码才不记 → has_number，金额＝句型金额），不管名字检查还挡了什么
test('Task 16c、认字补齐：付款⑤商家有「账户号码」，前面的名字有「您」、钱包字眼 → 照旧 has_number（句型金额）；名字正常 → 照样记；对照：商家有「您」、没有「账户号码」→ 照旧认不出＋moneyish false（「看不懂」）', () => {
  const qr = (merchant) => `${merchant}: RM100.00 已从您的 TNG eWallet 中扣除。商家参考编号 FAKE0000000001`;
  assert.deepEqual(tngParse(qr('FAKE 账户号码 0000000000')), pay(10000, 'FAKE'));
  assert.deepEqual(tngParse(qr('您的 FAKE 账户号码 0000000000')), hasNumber(10000));
  assert.deepEqual(tngParse(qr('FAKE 钱包 账户号码 0000000000')), hasNumber(10000));
  assert.deepEqual(tngParse(qr('您的 FAKE')), unknown(10000, false));
  assert.deepEqual(tngParse(qr('FAKE 钱包')), unknown(10000, false));
});

test('认字补齐：同样的句子拿掉「账户号码」四个字（只剩像电话的号码）→ 照旧记，名字里的号码也拿掉；付款⑧合格照旧 pay＋pending', () => {
  for (const [s, want, why] of ACCT_NAMED) {
    const t = s.replace('账户号码 ', '').replace('账户号码', '');
    assert.ok(!t.includes('账户号码'), why);
    assert.deepEqual(tngParse(t), want, why);
  }
  assert.deepEqual(tngParse(PEND_TEXT), pendPay(10000, 'FAKE TELCO'));
});

test('修正 M-1 对照：商家里的数字被英文字隔开、或只有 6 个数字（中间隔着标点）→ 照样是付款', () => {
  assert.deepEqual(tngParse(pendText('FAKE 12-34 56', { name: 'X', acct: 'ABC12' })), pendPay(10000, 'FAKE 12-34 56'));
  assert.deepEqual(tngParse(pendText('FAKE 123 SHOP 4567', { name: 'X', acct: 'ABC12' })), pendPay(10000, 'FAKE 123 SHOP 4567'));
});

test('修正 M-4、Task 16c：句型的金额不合格（0）→ 金额才退回第一个 RM 金额（商家里的 RM5）→ has_number', () => {
  assert.deepEqual(tngParse(pendText('FAKE RM5 SHOP', { name: 'X', amt: 'RM0.00' })), hasNumber(500));
  // 超过上限也一样退回商家里的 RM5
  assert.deepEqual(tngParse(pendText('FAKE RM5 SHOP', { name: 'X', amt: 'RM100,000,000.00' })), hasNumber(500));
});

test('待商家接收（Task 16）：其他付款（①–⑦）的结果都没有 pending 这个键；付款⑤照旧', () => {
  const olds = ['您已支付了FAKESHOP RM60.42', '您已支付了RM16.40给 FAKE KOPI SDN BHD。', '您已经支付了 RM52.35 至 FAKE MART CITY。',
    'RM 26.00已成功汇款到 FAKE PERSON。', QR, RFID, TOPUP];
  for (const s of olds) {
    const r = tngParse(s);
    assert.equal(r.type, 'pay', s);
    assert.equal('pending' in r, false, s);
  }
  assert.deepEqual(tngParse(QR), pay(2430, 'FAKECHA'));
});

test('商家取消（Task 16）：样本写法（假编号）→ pay_cancelled RM100.00；只有开头那句（有没有句号都算）；RM 前后空格、千分位', () => {
  assert.deepEqual(tngParse(CANCEL_TEXT), payCancelled(10000));
  for (const s of ['您的RM100.00 交易已被商家取消。', '您的RM100.00 交易已被商家取消', '您的RM100.00交易已被商家取消.', '您的 RM 100.00 交易已被商家取消']) {
    assert.deepEqual(tngParse(s), payCancelled(10000), s);
  }
  assert.deepEqual(tngParse('您的RM1,234.50 交易已被商家取消。'), payCancelled(123450));
});

test('商家取消（Task 16）：金额 0、开头多一段字、「已被商家接受」、取消后面直接接字 → 不是 pay_cancelled（结果照旧：认不出、moneyish false）', () => {
  assert.deepEqual(tngParse('您的RM0.00 交易已被商家取消。'), unknown(null, false));
  assert.deepEqual(tngParse('提醒：您的RM100.00 交易已被商家取消。'), unknown(10000, false));
  assert.deepEqual(tngParse('您的RM100.00 交易已被商家接受。'), unknown(10000, false));
  assert.deepEqual(tngParse('您的RM100.00 交易已被商家取消了吗'), unknown(10000, false));
});

test('效能：待商家接收、商家取消句型的刁难输入（500 字），每则 < 50 ms', () => {
  const pre = 'FAKE: RM100.00已从您的TNG eWallet中扣除。您支付给';
  // 修正 M-1：商家很长、数字之间隔着一串标点再接英文字（号码量法每个起点都要往后找）；句尾照付款⑧句型
  const suf = ': RM100.00已从您的TNG eWallet中扣除。您支付给X 账户号码 0 的款项正待商家接收。';
  const inputs = [
    ('1 1 1 1 1 1 a '.repeat(60)).slice(0, 500 - suf.length) + suf,
    (('1' + ' -'.repeat(15) + 'a').repeat(30)).slice(0, 500 - suf.length) + suf,
    ('FAKE: RM1已从您的TNG eWallet中扣除。您支付给'.repeat(20)).slice(0, 500),
    ('F:'.repeat(300)).slice(0, 500),
    ('F'.repeat(380) + ': RM100.00已从您的TNG eWallet中扣除。您支付给X 账户号码 ' + '0 -'.repeat(60)).slice(0, 500),
    (pre + 'X 账户号码 '.repeat(80)).slice(0, 500),
    (pre + 'X 账户号码 ' + '1 -'.repeat(200)).slice(0, 500),
    (pre + 'X 账户号码 ' + '0'.repeat(500)).slice(0, 500),
    (pre + ' '.repeat(10) + '账户号码 '.repeat(120)).slice(0, 500),
    (': RM1 '.repeat(100)).slice(0, 500),
    ('您的RM1 交易已被商家取消'.repeat(40)).slice(0, 500),
    ('您的RM' + '1,'.repeat(300)).slice(0, 500),
    ('您的RM1 交易已被商家取消。' + '。'.repeat(500)).slice(0, 500),
  ];
  for (const s of inputs) {
    assert.equal(s.length, 500);
    const t0 = performance.now();
    tngParse(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `花了 ${ms.toFixed(1)} ms：${s.slice(0, 40)}`);
  }
});

// ======================= 试用期样本打码（第二批 Task 16d，用户 12-20 答 R6）=======================
// 用户原话：「要打码：存之前把账户号码后面的号码、像电话的数字都换成 xxx。」tngSampleMask 只给 auto-notify 存样本用
// （去重 hash、记账、AI 照原文）。① 「账户号码」后面的号码（照付款⑧账号的形状；5–6 位的短账号、带字母的也打）；
// ② 像电话的数字（数字之间只隔连接字元，合计 7 位以上；起点前面不能是数字、也不能是「数字＋. 或 ,」）。
// 新 export 用命名空间取（还没有时各条自己红，不会整档载入失败）。看不见字元、控制字元、特殊空白一律用 String.fromCharCode 造
// （原始码里不放原字元、也不放跳脱写法）。号码全是假的（0、012-345 6789 这类）。
const sampleMask = (s) => tngTopupMod.tngSampleMask(s);
const SM_ZWSP = String.fromCharCode(0x200b);   // 零宽空格（看不见字元，Cf）
const SM_NBSP = String.fromCharCode(0xa0);     // 不换行空格
const SM_IDSP = String.fromCharCode(0x3000);   // 全形空格
const SM_SOH = String.fromCharCode(1);         // 换行以外的控制字元（Cc）
// 半形英数字 → 全形（0x21–0x7e 加 0xfee0）
const smFull = (s) => [...s].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join('');
const SM_PEND_MASKED = 'FAKE TELCO: RM100.00已从您的TNG eWallet中扣除。您支付给FAKE TELCO 账户号码 xxx 的款项正待商家接收。';

test('样本打码（Task 16d）：待商家接收样本句（假商家、假 10 位号码）→「账户号码 xxx」，金额与其他字照留；商家取消的交易参考长编号 → xxx', () => {
  assert.equal(sampleMask(PEND_TEXT), SM_PEND_MASKED);
  assert.equal(sampleMask(CANCEL_TEXT), '您的RM100.00 交易已被商家取消。交易参考(FAKExxx)。更多详情，请前往交易记录页面。');
});

test('样本打码 ①：「账户号码」后面的短账号（5、6 位）、带字母、全形英数字、带 +、中间夹空格／连字号／看不见字元／控制字元 → xxx（都不到 7 位数字，只有第 1 条打得到）', () => {
  const accts = ['00000', '000000', 'AB000', 'FAKE0', smFull('AB000'), '+00000', '00 000', '00-000', 'A-0 0 0',
    `00${SM_ZWSP}000`, `00${SM_SOH}000`, `00${SM_NBSP}000`, `00${SM_IDSP}000`];
  for (const acct of accts) assert.equal(sampleMask(pendText('FAKE TELCO', { acct })), SM_PEND_MASKED, JSON.stringify(acct));
  // 不在句型里也一样；「账户号码」跟号码之间可以是空格、半形／全形冒号、看不见字元，或什么都没有（分隔照留）
  for (const sep of ['', ' ', ':', ': ', FW_COLON, FW_COLON + ' ', SM_ZWSP, SM_NBSP, SM_IDSP + SM_IDSP]) {
    assert.equal(sampleMask(`FAKE 账户号码${sep}00000。`), `FAKE 账户号码${sep}xxx。`, JSON.stringify(sep));
  }
  // 号码后面只隔空白就接英文字 → 一起当成号码（照付款⑧账号的形状，宁可多打）；接中文、句号就停
  assert.equal(sampleMask('账户号码 00000 FAKE TELCO 的款项'), '账户号码 xxx 的款项');
  assert.equal(sampleMask('账户号码 00000。FAKE'), '账户号码 xxx。FAKE');
});

test('样本打码 ①：「账户号码」跟号码之间是换行（LF、CRLF、CR，前后可有空白）、号码中间跨一个换行、四个字中间夹看不见字元 → 照打（前面的字与空白照留）', () => {
  const cases = [
    ['账户号码\n00000 的款项', '账户号码\nxxx 的款项'],
    ['账户号码\r\n00000 的款项', '账户号码\r\nxxx 的款项'],
    ['账户号码\r00000 的款项', '账户号码\rxxx 的款项'],
    ['账户号码 \n 00000 的款项', '账户号码 \n xxx 的款项'],
    [`账户号码${FW_COLON}\n00000`, `账户号码${FW_COLON}\nxxx`],
    ['账户号码 000\n00 的款项', '账户号码 xxx 的款项'],   // 解析时换行等于空格：「000」换行「00」是同一个账号
    ['账户号码 00 \r\n 000', '账户号码 xxx'],
    ['账户号码\n000\n00', '账户号码\nxxx'],               // 分隔里一个换行、号码里再一个换行
    [`账${SM_ZWSP}户号码 00000`, `账${SM_ZWSP}户号码 xxx`],
    [`账${SM_ZWSP}户${SM_ZWSP}${SM_ZWSP}号${SM_ZWSP}码${SM_ZWSP} 00000`, `账${SM_ZWSP}户${SM_ZWSP}${SM_ZWSP}号${SM_ZWSP}码${SM_ZWSP} xxx`],
  ];
  for (const [s, want] of cases) assert.equal(sampleMask(s), want, JSON.stringify(s));
});

test('样本打码 ① 的边界：分隔跨两个换行不算；号码里第二个换行后面那段不打（不到 7 位）；号码要紧接在分隔后面；没有完整「账户号码」四个字的短号码不打', () => {
  const same = ['账户号码\n\n00000', '账户号码 \n \n 00000', '账户号码\r\n\r\n00000', '账户号码 的款项 00000', 'FAKE 00000', '账户 00000', '号码 00000', '账户号 00000'];
  for (const s of same) assert.equal(sampleMask(s), s, JSON.stringify(s));
  assert.equal(sampleMask('账户号码 000\n00\n00'), '账户号码 xxx\n00');
});

test('样本打码 ②：像电话的数字——商家名「FAKE 012-345 6789」→「FAKE xxx」；「+60 12-345 6789」→ xxx（+ 一起打）；客服热线、商家里的电话也打', () => {
  assert.equal(sampleMask('FAKE 012-345 6789'), 'FAKE xxx');
  assert.equal(sampleMask('+60 12-345 6789'), 'xxx');
  assert.equal(sampleMask('请致电服务热线+603-0000 0000'), '请致电服务热线xxx');
  assert.equal(sampleMask('您已支付了RM16.40给 FAKE 0123456789 SHOP。'), '您已支付了RM16.40给 FAKE xxx SHOP。');
  assert.equal(sampleMask(pendText('FAKE 012-345 6789', { name: 'X', acct: 'ABC00' })),
    'FAKE xxx: RM100.00已从您的TNG eWallet中扣除。您支付给X 账户号码 xxx 的款项正待商家接收。');
});

test('样本打码 ②：不换行空格、全形空格、连续两个空格、Tab、空格夹连字号隔开的电话 → 整段打', () => {
  for (const sp of [SM_NBSP, SM_IDSP, '  ', '\t', ' - ', SM_NBSP + '-' + SM_IDSP]) {
    assert.equal(sampleMask(`FAKE 012${sp}345${sp}6789 SHOP`), 'FAKE xxx SHOP', JSON.stringify(sp));
  }
});

test('样本打码 ②：7 位打、6 位不打（边界；+ 不算一位）', () => {
  for (const [s, want] of [['0123456', 'xxx'], ['012 3456', 'xxx'], ['012-34-56', 'xxx'], ['+0123456', 'xxx'], ['FAKE 0123456 SHOP', 'FAKE xxx SHOP']]) {
    assert.equal(sampleMask(s), want, s);
  }
  for (const s of ['012345', '012 345', '+012345', '01-23-45', 'FAKE 012345 SHOP']) assert.equal(sampleMask(s), s, s);
});

test('样本打码 ②：数字中间夹看不见字元、夹换行以外的控制字元 → 照打；只有 6 位夹了也不打', () => {
  assert.equal(sampleMask(`FAKE 0123${SM_ZWSP}456789`), 'FAKE xxx');
  assert.equal(sampleMask(`FAKE 0123${SM_SOH}456789`), 'FAKE xxx');
  assert.equal(sampleMask(`FAKE 012${SM_ZWSP}${SM_SOH} 3456`), 'FAKE xxx');
  assert.equal(sampleMask(`FAKE 012${SM_ZWSP}345`), `FAKE 012${SM_ZWSP}345`);
});

test('样本打码 ②：换行隔开的两段数字（不在「账户号码」后面）不连起来（LF、CRLF、CR，前后有空白也一样）；两段各 7 位以上就各自打', () => {
  for (const nl of ['\n', '\r\n', '\r', ' \n ']) {
    const s = `FAKE 0123${nl}456789`;
    assert.equal(sampleMask(s), s, JSON.stringify(nl));
  }
  assert.equal(sampleMask('0123456\n7890123'), 'xxx\nxxx');
});

test('样本打码 ②：金额不变（「.」「,」不算连接）：RM100.00、RM1,000.00、RM 10,000.00、RM 1,234,567.89、RM10000.00、RM 123456.78', () => {
  for (const s of ['RM100.00', 'RM1,000.00', 'RM 10,000.00', 'RM 1,234,567.89', 'RM10000.00', 'RM 123456.78', '您已支付了RM1,234,567.89给 FAKE。', 'MYR 43.15', '-MYR 1,234,567.89']) {
    assert.equal(sampleMask(s), s, s);
  }
});

test('样本打码 ② 起点保护：金额后面隔空格接电话 → 金额完整、后面变 xxx；「MYR 43.15 123456」不变（123456 只有 6 位）', () => {
  assert.equal(sampleMask('RM50.00 0123456789'), 'RM50.00 xxx');
  assert.equal(sampleMask('RM 1,234,567.89 0123456'), 'RM 1,234,567.89 xxx');
  assert.equal(sampleMask('RM1,000 0123456'), 'RM1,000 xxx');
  assert.equal(sampleMask('MYR 43.15 123456'), 'MYR 43.15 123456');
  assert.equal(sampleMask('MYR 43.15 12345 6'), 'MYR 43.15 12345 6');
});

test('样本打码：不含号码、不是别人转进来的句子原样不变（TNG 付款、RFID 的日期时间只连成 6 位、Apple Pay 三段格式、验证码 6 位、空字串）；不是字串 → 空字串、不 throw', () => {
  for (const s of ['您已支付了RM16.40给 FAKE KOPI SDN BHD。', RFID, '标题：FAKEBANK\n副标题：FAKE SHOP\n正文：MYR 43.15',
    '标题：\n副标题：\n正文：FAKE SHOP\nMYR 43.15', '您的验证码是 123456，请勿告诉他人', '']) {
    assert.equal(sampleMask(s), s, JSON.stringify(s));
  }
  for (const v of [undefined, null, 123, {}, ['0123456789']]) assert.equal(sampleMask(v), '');
});

// 用户 2026-12-25：存着的原文，转账人的名字也要遮。认得的、看不懂的（后面多了别的话）都要遮到；「宁可多遮」：那句话前面的字全部换掉
test('样本打码 ③：「〈名字〉已转账 RM… 给您」前面的名字 → xxx；后面接什么都一样', () => {
  for (const [s, want] of [
    ['张三已转账 RM 300.00 给您。', 'xxx已转账 RM 300.00 给您。'],
    ['FAKE BIN PERSON 已经转账RM1,000至您', 'xxx已经转账RM1,000至您'],
    ['FAKE PERSON NAM… 已转账 RM 5 给您。', 'xxx已转账 RM 5 给您。'],
    ['张三已转账RM300.00 给您。点击此处查看交易详情。', 'xxx已转账RM300.00 给您。点击此处查看交易详情。'],
    ['张三已转账RM300.00 给您。以后多了别的话', 'xxx已转账RM300.00 给您。以后多了别的话'],
    ['张三已成功转账 RM5 给你', 'xxx已成功转账 RM5 给你'],
    ['张三已转账了 MYR 5.00 给您', 'xxx已转账了 MYR 5.00 给您'],
    ['张三已转账 ＲＭ ５．００ 给您。', 'xxx已转账 ＲＭ ５．００ 给您。'],
    ['收到款项！张三已转账 RM5 给您。', 'xxx已转账 RM5 给您。'],
    ['标题：TNG\n正文：张三已转账 RM5 给您。', 'xxx已转账 RM5 给您。'],
    ['张\n三\n已转账 RM5\n给您。', 'xxx已转账 RM5\n给您。'],                    // 判断时换行等于空格，名字可能在上一行
    ['张三已转账 RM5 给您。李四已转账 RM6 给您。', 'xxx已转账 RM5 给您xxx已转账 RM6 给您。'],
    ['AH FAKE 012-345 6789已转账 RM 300.00 给您。', 'xxx已转账 RM 300.00 给您。'],
    ['FAKE 账户号码 0000000000 已转账 RM100.00 给您。电话 0123456789', 'xxx已转账 RM100.00 给您。电话 xxx'],
    [`张三已${SM_ZWSP}转${SM_SOH}账 R${SM_ZWSP}M5 给${SM_NBSP}您。`, `xxx已${SM_ZWSP}转${SM_SOH}账 R${SM_ZWSP}M5 给${SM_NBSP}您。`],
  ]) assert.equal(sampleMask(s), want, JSON.stringify(s));
});

// 用户 2026-12-25：钱给别人时，收款人的名字也遮（到「。」、那一句、或整则完为止；逗号、换行不停，名字里可能有）
test('样本打码 ④：「已…汇款到〈名字〉」「已…转账…给〈名字〉」→ 名字换成 xxx，前后照留；看不懂的也遮得到', () => {
  for (const [s, want] of [
    ['RM 100.00已成功汇款到 FAKE PERSON。', 'RM 100.00已成功汇款到 xxx。'],
    ['RM26.00已成功汇款到FAKE SDN. BHD.', 'RM26.00已成功汇款到xxx'],
    ['RM 26.00已成功汇款到 FAKE PERSON NAM…', 'RM 26.00已成功汇款到 xxx'],
    ['RM 26.00已成功汇款到 FAKE PERSON。点击此处查看交易详情。', 'RM 26.00已成功汇款到 xxx。点击此处查看交易详情。'],
    ['RM 26.00已成功汇款到 FAKE PERSON 点击此处查看交易详情。', 'RM 26.00已成功汇款到 xxx点击此处查看交易详情。'],
    ['RM 26.00已成功汇款到 LIM, AH FAKE，余额 RM 5.00', 'RM 26.00已成功汇款到 xxx'],
    ['RM 26.00已成功汇款到\nFAKE\nPERSON。余额 RM 5.00', 'RM 26.00已成功汇款到\nxxx。余额 RM 5.00'],
    ['提醒：RM 26.00已成功汇款到 FAKE PERSON 012-345 6789。以后多的话', '提醒：RM 26.00已成功汇款到 xxx。以后多的话'],
    [`RM 26.00已成功汇款到 FAKE PERSON${String.fromCharCode(0xff61)}好`, `RM 26.00已成功汇款到 xxx${String.fromCharCode(0xff61)}好`],   // 半形的「。」
    ['您已转账 RM5 给张三。谢谢您', '您已转账 RM5 给xxx。谢谢您'],
    ['您已汇款 RM5 至 张三', '您已汇款 RM5 至 xxx'],
    [`RM5已成功汇${SM_ZWSP}款到${SM_NBSP}张三。`, `RM5已成功汇${SM_ZWSP}款到${SM_NBSP}xxx。`],
    ['张三已转账 RM5 给您。RM6已成功汇款到 李四。RM7已成功汇款到 王五。', 'xxx已转账 RM5 给您。RM6已成功汇款到 xxx。RM7已成功汇款到 xxx。'],
  ]) assert.equal(sampleMask(s), want, JSON.stringify(s));
});

test('样本打码 ③④：没有别人名字的不动——汇款到您自己、名字是空的、没说给谁、付款、名字里刚好有「转账」', () => {
  for (const s of ['RM 26.00已成功汇款到您的账户。', 'RM 26.00已成功汇款到 您的账户。', 'RM 26.00已成功汇款到你的钱包。', 'RM 26.00已成功汇款到 。', 'RM 26.00已成功汇款到', '您已收到 RM 26.00 汇款', '您已支付了RM16.40给 张三。',
    '您已成功汇款 RM5。请把收据交给柜台', '现在转账给朋友免手续费', '您已支付了RM16.40给 FAKE 转账给力小店。', '张三已转账 RM5。', '转账 RM5 给您', '您已支付了RM16.40给 转账小店。', '已转账 RM 300.00 给您。', '张三已转账 RM5。这笔钱已经给您存好了']) {
    assert.equal(sampleMask(s), s, s);
  }
});

test('效能：样本打码 ③ 对不到时只扫一遍（Apple Pay 几栏接起来可以到 1500 字）', () => {
  const s = '已转账'.repeat(500);
  sampleMask(s);
  const t0 = performance.now();
  assert.equal(sampleMask(s), s);
  const ms = performance.now() - t0;
  assert.ok(ms < 50, `花了 ${ms.toFixed(1)} ms`);
});

test('效能：样本打码的刁难输入（500 字：很长的数字＋空白交错、很多「账户号码」、很多看不见字元），每则 < 50 ms', () => {
  const fit = (unit) => unit.repeat(Math.ceil(500 / unit.length)).slice(0, 500);
  const inputs = [
    fit('1 '),
    fit('1 1 1 1 1 1 a'),                          // 每段 6 位、隔英文字：每个起点都往后找
    fit('1' + ' -'.repeat(20) + 'a'),
    fit(`1${SM_ZWSP}${SM_SOH} `),
    fit('123456.'),
    fit('1 2 3 4 5 6\n'),
    fit('+     '),
    fit('1.   '),
    fit('1,1 '),
    fit('账户号码 '),
    fit('账户号码' + ' '.repeat(10) + '\n' + ' '.repeat(10) + '\n'),
    fit('账户号码 ' + 'A '.repeat(30) + '\n'),
    fit('账户号码 A-'),
    fit('已转账 '),
    fit('已转账RM5给'),
    '已汇款' + '到 '.repeat(248) + '。',
    '已转账' + '给'.repeat(30) + ' '.repeat(467),
    '已汇款到' + 'a'.repeat(496),
    fit(`已${SM_ZWSP}`),
    fit('已转账 RM5 给您'),
    '已' + SM_ZWSP.repeat(499),
    '已转账' + ' '.repeat(497),
    fit('账' + SM_ZWSP.repeat(30) + '户' + SM_ZWSP.repeat(30) + '号'),
    '账' + SM_ZWSP.repeat(498) + '户',
    '账户号码' + SM_ZWSP.repeat(496),
    '账户号码 ' + '0 '.repeat(247) + '\n',
    ('账户号码 ' + ('0' + SM_ZWSP).repeat(300)).slice(0, 497) + '\n\n\n',
  ];
  for (const s of inputs) {
    assert.equal(s.length, 500, JSON.stringify(s.slice(0, 20)));
    const t0 = performance.now();
    sampleMask(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `花了 ${ms.toFixed(1)} ms：${JSON.stringify(s.slice(0, 40))}`);
  }
});

// ---- 样本打码修正第 1 轮（Task 16d 审核 I-1、I-2、M-1、M-2，主控裁定）：金额不被打码、逗号句点后面的长号码照打、Unicode 连字号 ----
// 每个例子各自一条断言（失败讯息带原文），变异另用逐例脚本确认每个例子的鉴别力
const SM_FW_DASH = String.fromCharCode(0xff0d);   // 全形连字号（Pd）
const SM_EN_DASH = String.fromCharCode(0x2013);   // en dash（Pd）
const SM_FW_DOT = String.fromCharCode(0xff0e);    // 全形句点
const SM_FW_COMMA = String.fromCharCode(0xff0c);  // 全形逗号
const smEq = (s, want) => assert.equal(sampleMask(s), want, JSON.stringify(s));

test('样本打码修正 I-1：「数字＋. 或 ,」后面紧接 7 位以上连续数字 → 照样当起点打码（全形句点、逗号也一样）；不到 7 位照旧不打', () => {
  smEq('0312345678,0123456789', 'xxx,xxx');
  smEq('RM50.00,0123456789', 'RM50.00,xxx');
  smEq('1.0123456789', '1.xxx');
  smEq('热线 0312345678.0123456789', '热线 xxx.xxx');
  smEq(`0312345678${SM_FW_COMMA}0123456789`, `xxx${SM_FW_COMMA}xxx`);
  smEq(`1${SM_FW_DOT}0123456789`, `1${SM_FW_DOT}xxx`);
  smEq('1.012345', '1.012345');
  smEq('1,234,567', '1,234,567');
  // 例外要「紧挨」的 7 位：6 位＋空白＋1 位不算，照旧不打
  smEq('1.012345 6', '1.012345 6');
});

test('样本打码修正 I-2：「账户号码」后面的号码遇到「RM／MYR（不分大小写、全形也算）＋可有空白＋数字」就停，金额完整', () => {
  smEq('账户号码 00000 RM50.00 已扣除', '账户号码 xxx RM50.00 已扣除');
  smEq('账户号码 00000\nRM100.00已扣除', '账户号码 xxx\nRM100.00已扣除');
  smEq('正文：账户号码 00000\nMYR 43.15', '正文：账户号码 xxx\nMYR 43.15');
  smEq('账户号码 00000 rm50.00', '账户号码 xxx rm50.00');
  smEq('账户号码 00000 myr 43.15', '账户号码 xxx myr 43.15');
  smEq('账户号码 00000RM50.00', '账户号码 xxxRM50.00');
  smEq(`账户号码 00000 ${smFull('RM')}50.00`, `账户号码 xxx ${smFull('RM')}50.00`);
  // 号码不能从 RM／MYR＋数字开始
  smEq('账户号码 RM50.00', '账户号码 RM50.00');
  smEq('账户号码 MYR 43.15', '账户号码 MYR 43.15');
  // 对照：RM 后面不是数字、或 RM 前面接英文字母（不是币别）→ 照旧当号码的一部分
  smEq('账户号码 RMX00 的款项', '账户号码 xxx 的款项');
  smEq('账户号码 FIRM50 的款项', '账户号码 xxx 的款项');
});

test('样本打码修正 I-2：号码里的换行只准「数字接数字」（换行前后可有连接字元）；换行前或后是英文字母就停；「账户号码」跟号码之间的换行照旧可以', () => {
  smEq('账户号码\nFAKE SHOP\nMYR 43.15', '账户号码\nxxx\nMYR 43.15');   // 号码＝FAKE SHOP（照打），换行后面停
  smEq('账户号码 01234\n56789 的款项', '账户号码 xxx 的款项');
  smEq('账户号码 01234 \n 56789', '账户号码 xxx');
  smEq('账户号码 01234\nFAKE', '账户号码 xxx\nFAKE');
  smEq('账户号码 ABC\n01234', '账户号码 xxx\n01234');
  smEq('账户号码\n01234', '账户号码\nxxx');
});

test('样本打码修正 M-1：金额、时间不被打码——RM／MYR 后面的数字不当起点；结尾不停在后面还是数字、或「. , ． ，＋数字」「冒号＋数字」的地方（往回退到前一段）', () => {
  smEq('RM50 0123456789', 'RM50 xxx');
  smEq('MYR50 0123456789', 'MYR50 xxx');
  smEq('RM1000000', 'RM1000000');
  smEq('0123456 50.00', 'xxx 50.00');
  smEq('0123456 1,234.50', 'xxx 1,234.50');
  smEq('2099-01-01 12:30', 'xxx 12:30');
  smEq(`2099-01-01 12${FW_COLON}30`, `xxx 12${FW_COLON}30`);
  smEq(`RM${smFull('50.00')} 0123456`, `RM${smFull('50.00')} xxx`);
  smEq(`0123456 ${smFull('50.00')}`, `xxx ${smFull('50.00')}`);
  smEq(`0123456 ${smFull('50')}${SM_FW_COMMA}${smFull('000')}`, `xxx ${smFull('50')}${SM_FW_COMMA}${smFull('000')}`);
  // 第 1 条的号码也一样不吃后面的金额（没有 RM 的金额）
  smEq('账户号码 00000 50.00', '账户号码 xxx 50.00');
  // 结尾保护的例外（后面是紧挨的 7 位以上才不退）：「.＋6 位」、「.＋3 位＋空白＋4 位」照样要退；
  // 整串紧挨、退不回去 → 整串照打（修正第 2 轮 N-1，主控接受的代价）；前面多一段的话退得回去，就退到那一段
  smEq('0123456.012345', 'xxx.012345');
  smEq('0123456.012 3456', 'xxx.012 3456');
  smEq('0123456 789.012345', 'xxx 789.012345');
  smEq('0123456 789.012 3456', 'xxx 789.012 3456');
  smEq('0123456 789,0123456789', 'xxx,xxx');
  smEq('IDR 1500000.50', 'IDR xxx.50');
  // 对照：RM 前面接英文字母不是币别（FIRM），后面的电话照打
  smEq('FIRM 0123456', 'FIRM xxx');
});

test('样本打码修正 M-2：Unicode 连字号（全形连字号、en dash）也算连接字元（第 1 条、第 2 条都是）', () => {
  smEq(`012${SM_FW_DASH}345${SM_FW_DASH}6789`, 'xxx');
  smEq(`012${SM_EN_DASH}345${SM_EN_DASH}6789`, 'xxx');
  smEq(`账户号码 00${SM_FW_DASH}000`, '账户号码 xxx');
  smEq(`账户号码 A${SM_EN_DASH}0 0`, '账户号码 xxx');
});

test('效能（修正第 1 轮）：金额、币别、结尾保护的刁难输入（500 字），每则 < 50 ms', () => {
  const fit = (unit) => unit.repeat(Math.ceil(500 / unit.length)).slice(0, 500);
  const inputs = [
    fit('1111111.11 '),
    fit('1 1 1 1 1 1 1111111.11 '),
    fit('1111111111.'),
    fit('1.1111111,'),
    fit('1 1 1 1 1 1 1:1 '),
    fit('RM '),
    'RM' + ' '.repeat(497) + '1',
    fit('RM1 '),
    fit('MYR 1 1 1 1 1 1 1 '),
    fit('账户号码 0 RM'),
    fit('账户号码 0 RM 1'),
    fit('账户号码 R'),
    fit('账户号码 0\n0\nA'),
    fit('账户号码 0 0 0 0 0.0'),
    '账户号码 ' + '0 '.repeat(246) + 'RM1',
    fit(`1${SM_FW_DASH}${SM_FW_DOT}`),
  ];
  for (const s of inputs) {
    assert.equal(s.length, 500, JSON.stringify(s.slice(0, 20)));
    const t0 = performance.now();
    sampleMask(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `花了 ${ms.toFixed(1)} ms：${JSON.stringify(s.slice(0, 40))}`);
  }
});

test('样本打码修正第 1 轮补：币别（RM／MYR，含全形）后面的空白只限同一行——换行后面的长号码照常打码；同一行的照旧当金额', () => {
  smEq('RM\n0123456789', 'RM\nxxx');
  smEq('MYR\n0123456789', 'MYR\nxxx');
  smEq('rm\n0123456789', 'rm\nxxx');
  smEq(`${smFull('RM')}\n0123456789`, `${smFull('RM')}\nxxx`);
  smEq(`${smFull('MYR')}\n0123456789`, `${smFull('MYR')}\nxxx`);
  smEq('RM\r\n0123456789', 'RM\r\nxxx');
  smEq('RM \n 0123456789', 'RM \n xxx');
  smEq('账户号码 00000 RM\n0123456789', '账户号码 xxx RM\nxxx');
  // 对照：同一行（半形空白、全形空格）照旧当金额不打；换行后面的短数字（金额）不变
  smEq('RM 0123456789', 'RM 0123456789');
  smEq(`RM${SM_IDSP}0123456789`, `RM${SM_IDSP}0123456789`);
  smEq('RM\n50.00', 'RM\n50.00');
  smEq('MYR\n43.15', 'MYR\n43.15');
  // 对照：① 的「号码遇到币别＋数字就停」照旧可跨换行（只差 RM 两个字留不留，号码的数字一样）
  smEq('账户号码 00000 RM\n100.00', '账户号码 xxx RM\n100.00');
});

// ---- 样本打码修正第 2 轮（复审 N-1）：结尾保护退不回去时，整串号码照打（同 36e30e6），不再整串漏打 ----
test('样本打码修正第 2 轮 N-1 ①：电话后面紧接全形逗号＋数字（退不回去）→ 整串照打', () => {
  smEq(`请致电 0312345678${SM_FW_COMMA}24小时服务`, `请致电 xxx${SM_FW_COMMA}24小时服务`);
});

test('样本打码修正第 2 轮 N-1 ②：带连接字元的电话后面紧接半形逗号＋数字（退不回去）→ 整串照打', () => {
  smEq('热线 012-345 6789,24小时', '热线 xxx,24小时');
});

test('样本打码修正第 2 轮 N-1 ③：账户号码后面紧接全形逗号＋数字（退不回去）→ 号码照打', () => {
  smEq(`账户号码 0123456789${SM_FW_COMMA}3天内到账`, `账户号码 xxx${SM_FW_COMMA}3天内到账`);
});

test('样本打码修正第 2 轮 N-1 ④：短账号后面紧接半形逗号＋数字（退不回去）→ 号码照打', () => {
  smEq('账户号码 00000,2笔', '账户号码 xxx,2笔');
  smEq('账户号码 +60000,2笔', '账户号码 xxx,2笔');   // 开头有「+」也一样
});

test('样本打码修正第 2 轮 N-1 ⑤：号码后面紧接冒号＋数字（退不回去）→ 整串照打', () => {
  smEq('0123456789:5', 'xxx:5');
});

test('样本打码修正第 2 轮 N-1 对照：逗号后面有空格不受影响；第 1 条的号码不是纯数字（字母开头）时退不回去也不硬打', () => {
  smEq('0312345678, 24 hours', 'xxx, 24 hours');
  smEq('账户号码 A1,2', '账户号码 A1,2');
  // 开头有「+」、中间有空白的号码照旧走结尾保护、整串打（不是后备只打到「+00」）
  smEq('账户号码 +00 000 的款项', '账户号码 xxx 的款项');
});

// ======================= 认字补齐（第四批第 2 段，用户 2026-12-28）=======================
// 句型照 12-19 只读看到的写法（标点、空格都照抄）；店名、人名、金额、编号全是假的。
const SENT = '您已成功转账RM 50.00 给FAKE BIN PERSON。';
const RECV = '您已收到 RM1,000.00 来自 FAKE PERSON 用于 资金转账';
const QR2 = 'FAKE CAFE SDN BHD：RM118.50已从您的TNG e-wallet中扣除。商家参考号123a4bcd';

test('转账给别人：「您已成功转账RM 50.00 给〈名字〉。」→ 直接记，名字当店名（空格、句号可有可无，「已经」、千分位、后面那句「点击此处…」都认）', () => {
  assert.deepEqual(tngParse(SENT), pay(5000, 'FAKE BIN PERSON'));
  assert.deepEqual(tngParse('您已成功转账RM 200.00 给FAKE BIN PERSON。'), pay(20000, 'FAKE BIN PERSON'));
  assert.deepEqual(tngParse('您已经成功转账 RM1,234.50给 张三'), pay(123450, '张三'));
  assert.deepEqual(tngParse(`${SENT}点击此处查看交易详情。`), pay(5000, 'FAKE BIN PERSON'));
});

test('转账给别人：看起来是转给自己的（您、我、钱包、GO+、TNG…）→ 不直接记，退回认不出＋moneyish（先问那条路）；名字规则跟汇款一样', () => {
  for (const name of ['您的钱包', '我自己', '本人', '钱包', 'GO+', 'TNG eWallet', '余额']) {
    assert.deepEqual(tngParse(`您已成功转账RM 50.00 给${name}。`), unknown(5000, true), name);
    assert.deepEqual(tngParse(`RM 50.00已成功汇款到 ${name}。`), unknown(5000, true), `对照汇款：${name}`);
    assert.equal(tngTopupMod.tngRemitSelf(`您已成功转账RM 50.00 给${name}。`), true, name);
  }
  assert.equal(tngTopupMod.tngRemitSelf(SENT), false, '转给别人');
  assert.equal(tngTopupMod.tngRemitSelf('您已成功转账RM 50.00 给FAKE,来自您的钱包'), false, '句读后面的不看');
});

test('转账给别人：前后多了别的话、金额 0、没有名字、「转账失败」→ 不直接记', () => {
  for (const s of [`提醒：${SENT}`, '您已成功转账RM 50.00 给', '您已成功转账RM 0.00 给FAKE。', '您已成功转账RM 50.00 到FAKE。', '您将转账RM 50.00 给FAKE。', '您已成功转账RM 50.00 给FAKE，余额 RM 5.00。']) {
    assert.equal(tngParse(s).type, 'unknown', s);
  }
  assert.deepEqual(tngParse('转账失败 RM 50.00 给FAKE。'), { type: 'drop' });
});

test('收到转账的另一种写法：「您已收到 RM… 来自 〈名字〉 用于 资金转账」→ 收到转账（先问）；空格、句号可有可无', () => {
  assert.deepEqual(tngParse(RECV), { type: 'transfer_in', amountMinor: 100000, name: 'FAKE PERSON' });
  assert.deepEqual(tngParse('您已收到RM 5.00来自张三用于资金转账。'), { type: 'transfer_in', amountMinor: 500, name: '张三' });
  assert.deepEqual(tngParse('您已经收到 RM5.00 来自 张三 用于 资金转账。点击此处查看交易详情。'), { type: 'transfer_in', amountMinor: 500, name: '张三' });
});

test('收到转账的另一种写法：金额 0、没有名字、没有「用于…」、前面多了话 → 照旧认不出', () => {
  for (const s of ['您已收到 RM0.00 来自 张三 用于 资金转账', '您已收到 RM0.00 来自 张三 用于 午餐', '您已收到 RM5.00 来自 用于 资金转账', '您已收到 RM5.00 来自 张三', '您已收到 RM5.00 来自 张三 用于', `提醒：${RECV}`]) {
    assert.equal(tngParse(s).type, 'unknown', s);
  }
});

test('收到转账的另一种写法：「用于」后面不管写什么都算（用户 2026-12-28 第 3 题），金额取第一个，后面写的字不进结果', () => {
  for (const what of ['午餐', '午餐。', 'lunch', '还你 RM 3.00', '资金转账，余额 RM 9.00', '充值', '退款', '优惠券', '用于 房租', 'spending money', '退回多付的钱', '0123456789', '张三 账户号码 0000000000', '订单 1234。谢谢', '🍜']) {
    assert.deepEqual(tngParse(`您已收到 RM5.00 来自 张三 用于 ${what}`), { type: 'transfer_in', amountMinor: 500, name: '张三' }, what);
    assert.deepEqual(tngParse(`您已收到RM5.00来自张三用于${what}`), { type: 'transfer_in', amountMinor: 500, name: '张三' }, `没有空格：${what}`);
  }
});

test('收到转账的另一种写法：写着失败、待接收、处理中、取消的 → 只提醒（不当收到、不送 AI，也不会静静略过）', () => {
  for (const what of ['资金转账 失败', '资金转账，转账未成功', '不成功', '没成功', '资金转账 failed', 'FAILED', 'unsuccessful', 'gagal', '资金转账 待接收', '资金转账，正待您接收', '待领取', '待处理', '待银行确认', '处理中', '已取消', 'pending', '(Pending)', 'cancelled', 'canceled', '资金转账，对方已撤回', '已退回', '已撤销']) {
    assert.deepEqual(tngParse(`您已收到 RM5.00 来自 张三 用于 ${what}`), unknown(500, false), what);
  }
  assert.deepEqual(tngParse('您已收到 RM5.00 来自 张三(待接收) 用于 午餐'), unknown(500, false), '写在前面也算');
  assert.deepEqual(tngParse('您已收到 RM5.00 来自 张三 账户号码 0000000000 用于 午餐 失败'), { type: 'acct_only', amountMinor: 500 }, '带账户号码的也只提醒');
});

test('扫码付款：「TNG e-wallet」有横线、「商家参考号」少一个字 → 两种都认，四种搭配都一样；规则照旧（店名检查、编号必要、句号）', () => {
  assert.deepEqual(tngParse(QR2), pay(11850, 'FAKE CAFE SDN BHD'));
  for (const w of ['eWallet', 'e-wallet']) {
    for (const no of ['商家参考编号', '商家参考号']) {
      assert.deepEqual(tngParse(`FAKECHA: RM24.30 已从您的 TNG ${w} 中扣除。${no} tdw001`), pay(2430, 'FAKECHA'), `${w} ${no}`);
      assert.equal(tngParse(`FAKECHA: RM24.30 已从您的 TNG ${w} 中扣除。${no}`).type, 'unknown', `${w} ${no}：没有编号`);
      assert.equal(tngParse(`您的 FAKE: RM24.30 已从您的 TNG ${w} 中扣除。${no} tdw001`).type, 'unknown', `${w} ${no}：店名有「您」`);
    }
  }
  for (const s of [QR2.replace('e-wallet', 'e wallet'), QR2.replace('e-wallet', 'wallet'), QR2.replace('商家参考号', '参考号'), QR2.replace('商家参考号', '商家参考码')]) {
    assert.equal(tngParse(s).type, 'unknown', s);
  }
});

// ---- 名字里的号码 ----
const NO_NAME = 'TNG 付款';
const NUM_SENTENCES = [
  [(n) => `您已支付了${n} RM100.00`, (m) => pay(10000, m), '付款①'],
  [(n) => `您已支付了RM100.00给 ${n}。`, (m) => pay(10000, m), '付款②'],
  [(n) => `您已经支付了 RM100.00 至 ${n}。`, (m) => pay(10000, m), '付款③'],
  [(n) => `${n}: RM100.00 已从您的 TNG eWallet 中扣除。商家参考编号 FAKE0001`, (m) => pay(10000, m), '扫码付款'],
  [(n) => pendText(n, { name: 'X' }), (m) => pendPay(10000, m), '待商家接收'],
  [(n) => `RM 100.00已成功汇款到 ${n}。`, (m) => pay(10000, m), '汇款'],
  [(n) => `您已成功转账RM 100.00 给${n}。`, (m) => pay(10000, m), '转账给别人'],
  [(n) => `${n}已转账 RM100.00 给您。`, (m) => ({ type: 'transfer_in', amountMinor: 10000, name: m === NO_NAME ? '' : m }), '收到转账'],
  [(n) => `您已收到 RM100.00 来自 ${n} 用于 资金转账`, (m) => ({ type: 'transfer_in', amountMinor: 10000, name: m === NO_NAME ? '' : m }), '收到转账的另一种'],
];

for (const [say, want, why] of NUM_SENTENCES) {
  test(`名字里的号码（${why}）：像电话的整段拿掉、照样记；拿掉后没有字 → 付款写「TNG 付款」、收到转账留空的`, () => {
    for (const [name, left] of [
      ['FAKE TELCO 0123456789', 'FAKE TELCO'],
      ['FAKE TELCO 012-345 6789', 'FAKE TELCO'],
      ['+60 12-345 6789 FAKE TELCO', 'FAKE TELCO'],
      ['FAKE (012) 345-6789 TELCO', 'FAKE TELCO'],
      ['FAKE TELCO (012-3456789)', 'FAKE TELCO'],
      ['FAKE TELCO (1234567-X)', 'FAKE TELCO'],      // 公司注册号
      ['FAKE TELCO - 0123456789', 'FAKE TELCO'],
      ['张三0123456789', '张三'],
      ['0123456789', NO_NAME],
      ['+60 12-345 6789', NO_NAME],
      ['(012) 345-6789', NO_NAME],
    ]) {
      const r = tngParse(say(name));
      assert.deepEqual(r, want(left), name);
      assert.ok(!/\d{4}/.test(JSON.stringify(r).replace('10000', '')), `${name}：结果里没有号码`);
    }
  });

  test(`名字里的号码（${why}）：不到 7 位、中间隔着字母的不动，一个字都不改`, () => {
    for (const name of ['FAKE 123456', '7-FAKE 1234', '99 FAKE MART 24', 'FAKE 123 SHOP 4567', 'FAKE (M) SDN BHD', 'FAKE & CO - PJ', 'A1B2C3D4E5F6G7', '#FAKE!', '7-11']) {
      assert.deepEqual(tngParse(say(name)), want(name), name);
    }
  });

  test(`名字里的号码（${why}）：「账户号码」→ 拿前面的名字照样记，号码不留（短的、带字母的也一样）`, () => {
    for (const acct of ['0000000000', '00000', 'FAKE0001', '000-000 0000']) {
      const r = tngParse(say(`FAKE TELCO 账户号码 ${acct}`));
      assert.deepEqual(r, why === '待商家接收' ? hasNumber(10000) : want('FAKE TELCO'), acct);   // 待接收的店名里再有「账户号码」：没见过，照旧只提醒
    }
    if (why !== '待商家接收') assert.deepEqual(tngParse(say('FAKE 012-345 6789 账户号码 00000')), want('FAKE'), '两种都有');
  });
}

test('「账户号码」前面的名字像自己的（您、我、钱包…）→ 照旧不记、只提醒带号码（不送 AI）；前面没有字：付款写「TNG 付款」、收到转账留空的，汇款、转账给别人、待接收照旧只提醒', () => {
  for (const [say, , why] of NUM_SENTENCES) {
    for (const front of ['您的 FAKE', '我的', 'FAKE 钱包']) {
      assert.deepEqual(tngParse(say(`${front} 账户号码 0000000000`)), hasNumber(10000), `${why}：${front}`);
    }
  }
  for (const [say, want, why] of NUM_SENTENCES) {
    const r = tngParse(say('账户号码 0000000000'));
    assert.deepEqual(r, /^(汇款|转账给别人|待商家接收)$/.test(why) ? hasNumber(10000) : want(NO_NAME), why);
  }
});

test('「账户号码」后面除了号码还有别的字（余额、待接收、失败、RM…），或根本没有号码 → 照旧不记、只提醒带号码；前面有没有名字都一样', () => {
  for (const [say, , why] of NUM_SENTENCES) {
    for (const front of ['FAKE TELCO ', '']) {
      for (const tail of [' 0000000000，余额不多', ' 0000000000 的款项正待接收', ' 0000000000 失败', ' 0000000000 FAILED', ' 0000000000 (pending)', ' 0000000000。谢谢', '通行费', ' ABC', '']) {
        // 汇款、转账给别人一开头就是「账户号码」的照旧往下比，有「失败」就略过（跟以前一样）
        const failed = front === '' && /^(汇款|转账给别人)$/.test(why) && /失败|FAILED/.test(tail);
        assert.deepEqual(tngParse(say(`${front}账户号码${tail}`)), failed ? { type: 'drop' } : hasNumber(10000), `${why}：${front}账户号码${tail}`);
      }
    }
  }
  assert.deepEqual(tngParse('您已支付了RM100.00给 FAKE 账户号码 0000000000，余额 RM 5.00。'), hasNumber(10000));
  assert.deepEqual(tngParse('RM 100.00已成功汇款到 FAKE 账户号码 0000000000 RM5'), hasNumber(10000));
  for (const acct of ['+60 12-345 6789', '0000000000)']) assert.deepEqual(tngParse(`您已支付了RM100.00给 FAKE 账户号码 ${acct}`), pay(10000, 'FAKE'), acct);
});

test('汇款、转账给别人：像转给自己的，名字带不带号码都照旧认不出＋moneyish（先问那条路，这次没改）', () => {
  for (const say of [(n) => `RM 100.00已成功汇款到 ${n}。`, (n) => `您已成功转账RM 100.00 给${n}。`]) {
    for (const name of ['我自己 012-345 6789', '我自己 123456']) assert.deepEqual(tngParse(say(name)), unknown(10000, true), name);
  }
});

test('待商家接收：账号只有 5、6 位、店名里也有同一串 → 照旧只提醒（短号码认不准，不拿）', () => {
  assert.deepEqual(tngParse(pendText('FAKE 01234', { name: 'X', acct: '01234' })), hasNumber(10000));
  assert.deepEqual(tngParse(pendText('FAKE 012345', { name: 'X', acct: '012345' })), hasNumber(10000));
});

test('名字里的号码：拿掉后头尾不留下怪字（左括号、分号、逗号、冒号…）；「SDN. BHD.」的点、「(M)」的括号照留', () => {
  for (const [name, left] of [
    ['FAKE TELCO (账户号码 0000000000)', 'FAKE TELCO'], ['FAKE TELCO, 账户号码 0000000000', 'FAKE TELCO'], ['FAKE TELCO: 账户号码 0000000000', 'FAKE TELCO'],
    ['张三；0123456789', '张三'], ['0123456789、张三', '张三'], ['FAKE SDN. BHD. 0123456789', 'FAKE SDN. BHD.'], ['FAKE (M) 0123456789', 'FAKE (M)'],
    ['0123456789 (FAKE)', '(FAKE)'], ['0123456789-FAKE', 'FAKE'], ['FAKE ( 0123456789 ) SHOP', 'FAKE SHOP'],
    ['FAKE 0123456789 SHOP 0129876543', 'FAKE SHOP'], ['0123456789!', 'TNG 付款'], ['FAKE (M) SDN. BHD. 账户号码 00000', 'FAKE (M) SDN. BHD.'],
  ]) assert.deepEqual(tngParse(`您已支付了RM10.00给 ${name}。`), pay(1000, left), name);
});

// ---- 广告 ----
test('广告：有活动字眼、没有付款句型 → 静静略过（以前有 RM 会发「看不懂」）', () => {
  for (const s of [
    '用 TNG 支付满 RM20，享限时优惠！',
    '今天用 TNG 付款，赢取 RM500 现金',
    '抽奖开始啦！转账就有机会赢得 RM1,000',
    '免费停车，满 RM30 限时三天',
    '支付 RM10 送优惠券',
    '支付 RM10 送 voucher',
    'Pay with TNG and win RM500',
    'Lucky draw! Transfer RM10 now',
    'Bayar RM10 dan menang hadiah',
  ]) {
    assert.deepEqual(tngParse(s), { type: 'drop' }, s);
  }
});

test('广告：有活动字眼、但像真的有钱进出（已…、扣、收到、成功、交易、余额、paid、received、telah…）→ 照旧提醒，不会静静不见', () => {
  for (const [s, moneyish] of [
    ['您已付款 RM20 给 FAKE，获得限时优惠', true],
    ['FAKE 优惠店 扣款 RM20', false],
    ['扫码支付 RM20 成功，下次享优惠', true],
    ['收到 RM5 转账，来自 FAKE 优惠店', true],
    ['交易 RM20 FAKE 优惠店 支付', true],
    ['余额 RM20，支付享优惠', true],
    ['RM5 退款 FAKE 优惠店', true],
    ['You paid RM20 to FAKE WIN SHOP', true],
    ['Payment of RM20 to FREE SHOP', true],
    ['RM20 transferred to FAKE WIN', true],
    ['You received RM20, win more', false],
    ['Anda telah bayar RM20 kepada FAKE MENANG', true],
    ['Pembayaran RM20 kepada FAKE PERCUMA', true],
  ]) {
    assert.deepEqual(tngParse(s), unknown(tngRmAmounts(s)[0], moneyish), s);
  }
});

test('广告：每个活动字眼都算；同一句加上任何一个「钱动过」的字（金额写整数）→ 照旧提醒', () => {
  for (const w of ['优惠', '抽奖', '大奖', '奖品', '赢取', '赢得', '免费', '限时', '折扣', '立减', '高达', 'win', 'free', 'discount', 'discounts',
    'deal', 'deals', 'offer', 'offers', 'sale', 'giveaway', 'lucky draw', 'menang', 'percuma', 'diskaun', 'tawaran', 'cabutan', 'hadiah', 'WIN']) {
    assert.deepEqual(tngParse(`FAKE RM20 ${w} !`), { type: 'drop' }, w);
  }
  for (const w of ['奖励', '新用户', '首次', '获取', 'reward', 'rewards', 'Reward']) assert.deepEqual(tngParse(`FAKE RM20 ${w} !`), { type: 'drop' }, w);   // 用户 2026-12-28 第 2 题补的
  assert.deepEqual(tngParse('FAKE RM20 !'), unknown(2000, false), '对照：没有活动字眼');
  for (const w of ['已', '扣', '收到', '成功', '交易', '到账', '入账', '存入', '余额', '账户', '退款', '退还', '了 RM5', '了RM5', 'paid', 'payment',
    'deducted', 'received', 'transferred', 'sent', 'refund', 'success', 'transaction', 'credited', 'debited', 'balance', 'has been', 'telah', 'sudah',
    'dibayar', 'bayaran', 'diterima', 'berjaya', 'transaksi', 'baki', 'earned', '发放']) {
    assert.equal(tngParse(`FAKE RM20 优惠 ${w} !`).type, 'unknown', w);
  }
});

test('广告：「回扣」跟「折扣」一样不是扣钱 → 略过；同一句真的有扣、或写到仙的照旧提醒；没有活动字眼的「回扣」照旧提醒', () => {
  for (const s of ['下个月付款，获取 RM5 回扣', '首次用 TNG 付款满 RM20，回扣等着你', '优惠回扣 RM5']) assert.deepEqual(tngParse(s), { type: 'drop' }, s);
  for (const s of ['获取 RM5 回扣，扣款 RM20', '获取回扣 RM5.00', '奖励回扣 RM5 已到账', '首次使用奖励：将退回扣款 RM20', '奖励：收回扣除 RM20', '奖励：撤回扣费 RM20']) assert.equal(tngParse(s).type, 'unknown', s);
  assert.deepEqual(tngParse('RM5 回扣'), unknown(500, true));
});

test('广告：没有活动字眼的照旧提醒（用户 2026-12-28 第 1 题）；红包写「领取」是真的钱，不当广告', () => {
  assert.deepEqual(tngParse('满 RM50 送礼物'), unknown(5000, false));
  assert.deepEqual(tngParse('用 TNG 支付满 RM50 送 FAKE 礼物'), unknown(5000, true));
  assert.deepEqual(tngParse('张三送您 RM8 红包，快领取'), unknown(800, false));
  assert.deepEqual(tngParse('新用户首次交易 RM20 有奖励'), unknown(2000, false), '有「交易」：分不出，照旧提醒');
});

test('广告：金额写到仙（RM20.00）的不当广告（真的付款都写到仙）→ 照旧提醒；对照：写整数的略过', () => {
  assert.deepEqual(tngParse('支付 RM20.00 给 FAKE 优惠店'), unknown(2000, true));
  assert.deepEqual(tngParse('支付 RM20 给 FAKE 优惠店'), { type: 'drop' });
  assert.deepEqual(tngParse('FAKE 优惠店 RM 1,020.50 bayar'), unknown(102050, true));
});

test('广告：没有活动字眼的认不出照旧提醒；英文活动字眼要整个词（WINDOW、FREEZE 不算）；有「账户号码」的不当广告', () => {
  assert.deepEqual(tngParse('用 TNG 支付 RM20 真方便'), unknown(2000, true));
  assert.deepEqual(tngParse('FAKE WINDOW RM20 pay'), unknown(2000, false));
  assert.deepEqual(tngParse('FAKE FREEZE RM20 payment'), unknown(2000, true));
  assert.deepEqual(tngParse('FAKE 优惠 账户号码 0000000000 支付 RM10.00'), hasNumber(1000));
});

// ---- 验证码 ----
test('验证码：verification code、security code、PIN、驗證碼、动态码 → 验证码（不记、不留原文、不送 AI）', () => {
  for (const s of [
    'Your verification code is 123456', '123456 is your verification code', 'TNG eWallet Security Code: 654321',
    '您的動態驗證碼是 123456', '123456 是您的驗證碼', '动态码 1234，RM50.00 付款', '123456 为您的动态码',
    'Your PIN is 123456', 'PIN: 1234', 'PIN码 123456', 'PIN anda ialah 123456', '123456 is your PIN',
  ]) {
    assert.deepEqual(tngParse(s), { type: 'otp' }, s);
  }
});

test('验证码：PIN 要整个词、数字要紧跟着、中间要有「是／is／:／码」（店名里刚好有 PIN 的不算）；3 位的 security code 不算', () => {
  for (const s of ['SHOPPING 123456', 'PINE 123456', 'HAIRPIN: 123456', '123456 is SHOPPING', 'TEN PIN BOWLING 2099', '1234 TEN PIN BOWLING', 'TEN PIN 1234', 'PIN: 12345678901', 'security code 123']) {
    assert.notEqual(tngParse(s).type, 'otp', s);
  }
  assert.deepEqual(tngParse('您已支付了RM10.00给 FAKE PIN 1234。'), pay(1000, 'FAKE PIN 1234'), '整句付款在前');
});

test('样本打码 ⑤：「您已收到 RM… 来自〈名字〉用于…」的名字 → xxx（看不懂的也遮）；没有「来自」的不动', () => {
  for (const [s, want] of [
    [RECV, '您已收到 RM1,000.00 来自 xxx用于 资金转账'],
    ['您已收到RM5.00来自张三用于午餐。', '您已收到RM5.00来自xxx用于午餐。'],
    ['您已收到 RM5.00 来自 张三。谢谢', '您已收到 RM5.00 来自 xxx。谢谢'],
    ['您已收到 RM5.00 来自 张三 点击此处查看交易详情。', '您已收到 RM5.00 来自 xxx点击此处查看交易详情。'],
    [SENT, '您已成功转账RM 50.00 给xxx。'],
    ['您已收到 RM 26.00 汇款', '您已收到 RM 26.00 汇款'],
    [QR2, QR2],
  ]) assert.equal(sampleMask(s), want, s);
});

test('效能：认字补齐的几种句型，刁难输入（500 字）每则 < 50 ms', () => {
  for (const s of [
    ('您已收到RM1来自' + 'A 用于 '.repeat(200)), ('您已收到RM1来自A用于' + '待'.repeat(480)), ('您已成功转账RM1给' + '1 -'.repeat(300)), ('1 '.repeat(249) + 'a'),
    ('F: RM1已从您的TNG e-wallet中扣除。'.repeat(30)), ('PIN is '.repeat(100)), ('PIN' + ' '.repeat(490)), ('账户号码'.repeat(125)),
    ('您已支付了RM1给 ' + '(1)-'.repeat(130)), ('您已支付了RM1给 ' + '- '.repeat(240) + 'A 0123456789'), ('已收到来自'.repeat(100)), ('1234 is '.repeat(70)),
  ].map((x) => x.slice(0, 500))) {
    const t0 = performance.now();
    tngParse(s);
    sampleMask(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `花了 ${ms.toFixed(1)} ms：${s.slice(0, 30)}`);
  }
});
