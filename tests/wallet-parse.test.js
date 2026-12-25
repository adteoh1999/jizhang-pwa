// 第一批 Task 2：Apple Pay（钱包 App）通知怎么拆（纯函数，设计 §5.4）。测试资料全部是假卡名、假店名。
// 特殊字元一律用 String.fromCodePoint 组（原始码里不写跳脱字元，也不放看不见的字元）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  wpNormalize, wpLines, wpParse, wpDedupeText, wpSampleText,
} from '../supabase/functions/_shared/wallet-parse.ts';
import * as WP from '../supabase/functions/_shared/wallet-parse.ts';
import { tngNormalize } from '../supabase/functions/_shared/tng-parse.ts';
import { SHARED_IMPORT_FORBIDDEN } from '../scripts/build-functions.mjs';

const cp = (...xs) => String.fromCodePoint(...xs);
// ASCII 变全形（空格变全形空格）
const fw = (s) => [...s].map((c) => (c === ' ' ? cp(0x3000) : cp(c.codePointAt(0) + 0xfee0))).join('');
const NUL = cp(0x0000);
const NBSP = cp(0x00a0);
const NEL = cp(0x0085);
const SHY = cp(0x00ad);      // 软连字号
const ZWSP = cp(0x200b);     // 零宽空格
const ZWJ = cp(0x200d);      // 零宽连接（表情符号组合要用，要保留）
const LRM = cp(0x200e);
const RLO = cp(0x202e);
const WJ = cp(0x2060);
const BOM = cp(0xfeff);
const LS = cp(0x2028);       // 行分隔符
const PS = cp(0x2029);       // 段分隔符
const IDSP = cp(0x3000);     // 全形空格
const FW_HYPHEN = cp(0xff0d); // 全形「－」
const MINUS = cp(0x2212);    // 减号（不是连字号）
const ELLIPSIS = cp(0x2026);
const ACUTE = cp(0x0301);    // 组合尖音符
const LONE_HI = cp(0xd800);  // 落单的高代理
const LONE_LO = cp(0xdc00);  // 落单的低代理
const SMILE = cp(0x1f600);
const FAMILY = cp(0x1f468) + ZWJ + cp(0x1f469) + ZWJ + cp(0x1f467);

const pay = (amountMinor, merchant, card) => ({ type: 'pay', amountMinor, merchant, card });
const unsure = (amountMinor, merchant) => ({ type: 'unsure', amountMinor, merchant });
const refund = (amountMinor) => ({ type: 'refund', amountMinor });
const foreign = (amountText) => ({ type: 'foreign', amountText });
const UNCLEAR = { type: 'unclear' };
const NONE = { type: 'none' };

const SRC_URL = new URL('../supabase/functions/_shared/wallet-parse.ts', import.meta.url);

// ---------- 打包规则 ----------
test('_shared/wallet-parse.ts 不 import 别的档（打包规则）', () => {
  const src = readFileSync(SRC_URL, 'utf8');
  assert.equal(SHARED_IMPORT_FORBIDDEN.test(src), false);
});

test('_shared/wallet-parse.ts 顶层名字一律 wp／Wp／WP_ 开头（打包后跟别的 _shared 档同一个档）', () => {
  const src = readFileSync(SRC_URL, 'utf8');
  const names = [...src.matchAll(/^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm)]
    .map((m) => m[1]);
  for (const n of ['WpFields', 'WpResult', 'wpNormalize', 'wpLines', 'wpParse', 'wpDedupeText', 'wpSampleText']) {
    assert.ok(names.includes(n), '应该抓到 ' + n + '：' + names.join(','));
  }
  assert.deepEqual(names.filter((n) => !/^(?:wp|Wp|WP_)/.test(n)), []);
});

// ---------- pay：卡名、店名、金额三行 ----------
test('pay：标题＝卡名、副标题＝店名、正文＝金额', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: 'MYR 43.15' }), pay(4315, 'FAKE SHELL', 'FAKEBANK'));
});

test('pay：没有副标题、正文两行（店名、金额）也一样（换行不能被正规化吃掉）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'FAKE SHELL\nMYR 43.15' }), pay(4315, 'FAKE SHELL', 'FAKEBANK'));
});

test('pay：标题没送、正文自己三行也一样', () => {
  assert.deepEqual(wpParse({ t: 'FAKEBANK\nFAKE SHELL\nMYR 43.15' }), pay(4315, 'FAKE SHELL', 'FAKEBANK'));
});

test('pay：店名带地点整行照留', () => {
  assert.deepEqual(
    wpParse({ ti: 'FAKEBANK', st: 'FAKE PADINI, 假地名怡保', t: 'MYR 43.15' }),
    pay(4315, 'FAKE PADINI, 假地名怡保', 'FAKEBANK'),
  );
});

test('pay：卡名、店名里的连字号不算负号', () => {
  assert.deepEqual(
    wpParse({ ti: 'FAKE-BANK', st: 'FAKE-SHELL - KL', t: 'MYR 43.15' }),
    pay(4315, 'FAKE-SHELL - KL', 'FAKE-BANK'),
  );
});

test('金额写法：MYR43.15、RM 43.15、RM43.15、myr 43.15、Rm 43.15、MYR 1,234.50、MYR 1234.5、MYR 43、全形都认', () => {
  const cases = [
    ['MYR43.15', 4315], ['RM 43.15', 4315], ['RM43.15', 4315], ['myr 43.15', 4315], ['Rm 43.15', 4315],
    ['MYR 1,234.50', 123450], ['MYR 1234.5', 123450], ['MYR 43', 4300], [fw('MYR 43.15'), 4315],
    ['MYR' + NBSP + '43.15', 4315], [' MYR 43.15 ', 4315],
  ];
  for (const [t, minor] of cases) {
    assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t }), pay(minor, 'FAKE SHELL', 'FAKEBANK'), JSON.stringify(t));
  }
});

test('pay：店名里有 RM 字样，有整行金额时只认那一行（审核 I-2）', () => {
  assert.deepEqual(
    wpParse({ ti: 'FAKEBANK', st: 'FAKE ECO SHOP RM2.60', t: 'MYR 15.60' }),
    pay(1560, 'FAKE ECO SHOP RM2.60', 'FAKEBANK'),
  );
});

// ---------- unsure：有马币金额、但排法对不上 → 先问 ----------
test('unsure：有金额但找不到店名（只有卡名、金额两行）→ 店名空的', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'MYR 43.15' }), unsure(4315, ''));
});

test('unsure：金额不是自己一行 → 用行内金额，那一行不当店名', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'FAKE SHELL MYR 43.15' }), unsure(4315, ''));
});

test('unsure：顺序不同（金额行不在最后）→ 先问，店名猜剩下那一行（审核 I-6）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'MYR 43.15\nFAKE SHELL' }), unsure(4315, 'FAKE SHELL'));
});

test('unsure：多出一行（4 行）→ 先问；剩下不只一行就不猜店名', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: '假地名怡保\nMYR 43.15' }), unsure(4315, ''));
});

test('unsure：两行整行金额 → 先问，金额用第一行整行金额', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: 'MYR 43.15\nMYR 5.00' }), unsure(4315, 'FAKE SHELL'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: 'MYR 5.00\nMYR 43.15' }), unsure(500, 'FAKE SHELL'));
});

test('unsure：有马币金额就照马币，外币行不管（三行以上照样先问）', () => {
  // 审核修正 2：猜店名跳过不像名字的行（外币金额行），剩下刚好一行「FAKE SHOP SG」
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP SG', t: 'SGD 10.00\nMYR 33.00' }), unsure(3300, 'FAKE SHOP SG'));
});

test('行内金额：RM 前面接英文字母的不算（FIRM 5）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'FAKE FIRM 5 SHOP' }), NONE);
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'FAKE FIRM 5.00 SHOP' }), UNCLEAR);
});

// ---------- refund：不记、发提醒 ----------
test('refund：负号在 MYR／RM 前或金额前（-、全形－、减号）→ 退款', () => {
  const cases = ['-MYR 43.15', 'MYR -43.15', 'MYR-43.15', '- RM 43.15', 'RM - 43.15', FW_HYPHEN + 'MYR 43.15',
    MINUS + 'MYR 43.15', 'MYR ' + MINUS + '43.15'];
  for (const t of cases) {
    assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t }), refund(4315), JSON.stringify(t));
  }
});

test('refund：有 Refund／退款／Bayaran balik／reversal 字样（不分大小写）→ 退款', () => {
  for (const w of ['Refund', 'REFUND', 'refunded', '退款', 'Bayaran balik', 'BAYARAN BALIK', 'bayaran  balik', 'reversal', 'Reversal']) {
    assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: `FAKE SHELL ${w}`, t: 'MYR 43.15' }), refund(4315), w);
  }
  assert.deepEqual(wpParse({ ti: 'FAKEBANK 退款', st: 'FAKE SHELL', t: 'MYR 43.15' }), refund(4315));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: 'Refund\nMYR 43.15' }), refund(4315));
});

test('refund：行内金额也认（退款字样、负号）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'Refund MYR 43.15 from FAKE SHELL' }), refund(4315));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'FAKE SHELL -MYR 43.15' }), refund(4315));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'FAKE SHELL MYR -43.15' }), refund(4315));
});

test('行内：店名和金额之间用「 - 」隔开不算负号 → 先问（不是退款）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'FAKE SHELL - MYR 43.15' }), unsure(4315, ''));
});

// ---------- foreign：只有外币 → 不记、发提醒 ----------
test('foreign：只有外币整行（三个大写字母＋两位小数）→ 外币', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP SG', t: 'SGD 10.00' }), foreign('SGD 10.00'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP US', t: 'USD5.00' }), foreign('USD5.00'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP SG', t: 'SGD 1,234.50' }), foreign('SGD 1,234.50'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP SG', t: fw('SGD 10.00') }), foreign('SGD 10.00'));
});

test('foreign：没有两位小数的不算（UOB 1234、SGD 10 → none）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'UOB 1234' }), NONE);
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP SG', t: 'SGD 10' }), NONE);
});

// ---------- unclear：有像钱的数字、但认不出马币 → 发「看不懂」提醒 ----------
test('unclear：没认出马币金额、但有两位小数的数字（43.15 MYR、行内 USD 5.00、小写 sgd）（审核 I-3）', () => {
  for (const t of ['43.15 MYR', 'paid USD 5.00 today', 'sgd 10.00']) {
    assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t }), UNCLEAR, t);
  }
});

// ---------- none：完全没有像钱的数字 → 默默略过 ----------
test('none：完全没有像钱的数字（卡片加好了、票券）→ none', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: '卡片已可以使用' }), NONE);
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE PASS', t: 'Your pass was updated' }), NONE);
  assert.deepEqual(wpParse({ t: '' }), NONE);
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: '   ' }), NONE);
});

// ---------- 金额上下限 ----------
test('金额 0 或超过 9999999999 仙 → 当没有这个金额', () => {
  const f = (t) => wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t });
  assert.deepEqual(f('MYR 0.00'), NONE);                // 0 元静静略过（用户 12-14 第 12 题；以前 UNCLEAR）
  assert.deepEqual(f('MYR 0'), NONE);
  assert.deepEqual(f('MYR 100,000,000.00'), UNCLEAR);   // 10000000000 仙，超过上限
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'FAKE SHELL MYR 0.00' }), NONE);   // 行内的 0 元也一样（以前 UNCLEAR）
  assert.deepEqual(f('MYR 99,999,999.99'), pay(9999999999, 'FAKE SHELL', 'FAKEBANK'));   // 上限本身还算
  // 不合格的整行金额那一行还是「金额行」：不会被当成店名直接记
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'MYR 0.00', t: 'MYR 43.15' }), unsure(4315, ''));
});

// ---------- 0 元金额静静略过（用户 12-14 答第 12 题；第一批 Task 4b ①） ----------
// 所有马币金额（整行、行内都算；有整行金额时，别行的行内金额也一起算）每一个都正好是 0，
// 而且把这些 0 元金额本身拿掉之后，其他地方没有像钱的数字 → none（不发提醒、不存样本）；只要有一个不是 0 → 照旧（审核 4b M-2、M-3，主控定）。
// 外币判断照旧排第一；拿掉后还有像钱的数字、或有超过上限的金额 → 照旧 unclear；有合格金额 → 照旧用合格金额
test('0 元：整行、行内、带负号、各种写法的 MYR／RM 0 元，找到的金额全是 0、拿掉后没有别的像钱的数字 → none（用户 12-14 第 12 题）', () => {
  const g = (t) => wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP', t });
  // 整行
  // 00.00、0,000.00 也是 0（审核 4b M-1：不能只认「0.00」「0」这两种字）
  for (const t of ['MYR 0.00', 'RM 0.00', 'RM0.00', 'myr 0.00', 'RM0', 'MYR 0', '-MYR 0.00', 'MYR -0.00', fw('MYR 0.00'), 'MYR 0.00\nMYR 0.00',
    'MYR 00.00', 'MYR 0,000.00']) {
    assert.deepEqual(g(t), NONE, t);
  }
  // 行内（没有整行金额）：只拿掉金额本身，剩下的字没有像钱的数字
  for (const t of ['FAKE VERIFY MYR 0.00', 'FAKE VERIFY RM0.00 OK', 'FAKE VERIFY -MYR 0.00', 'MYR 0.00 FAKE VERIFY MYR 0.00']) {
    assert.deepEqual(g(t), NONE, t);
  }
  // 0 元在副标题、正文没有金额
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'MYR 0.00', t: 'FAKE CARD ADDED' }), NONE);
});

test('0 元（护栏，照旧）：外币整行＋MYR 0.00 → foreign；拿掉 0 元后还有像钱的数字 → unclear；0＋超上限、只有超上限 → unclear；0＋合格金额 → 照旧用合格金额', () => {
  const g = (t) => wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP', t });
  // 外币判断照旧排第一
  assert.deepEqual(g('SGD 10.00\nMYR 0.00'), foreign('SGD 10.00'));
  assert.deepEqual(g('MYR 0.00\nSGD 10.00'), foreign('SGD 10.00'));
  // 拿掉 0 元金额本身之后，别的地方还有像钱的数字 → 照旧看不懂
  assert.deepEqual(g('43.15 MYR\nCashback MYR 0.00'), UNCLEAR);   // 在另一行
  assert.deepEqual(g('Cashback MYR 0.00 of 43.15'), UNCLEAR);      // 同一行：只拿掉金额本身，不是整行拿掉
  assert.deepEqual(g('MYR 0.00\nFAKE FEE 1,50'), UNCLEAR);         // 逗号当小数点也算像钱
  // 0 跟超过上限的金额同时有、只有超过上限 → 照旧看不懂
  assert.deepEqual(g('MYR 0.00\nMYR 100,000,000.00'), UNCLEAR);
  assert.deepEqual(g('FAKE MYR 0.00 MYR 100,000,000.00'), UNCLEAR);
  assert.deepEqual(g('MYR 100,000,000.00'), UNCLEAR);
  // 0 跟合格金额同时有 → 照旧用合格金额（0 元那行还是金额行、不当店名；带负号的 0 不算退款）
  assert.deepEqual(g('MYR 0.00\nMYR 43.15'), unsure(4315, 'FAKE SHOP'));
  assert.deepEqual(g('-MYR 0.00\nMYR 43.15'), unsure(4315, 'FAKE SHOP'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'FAKE SHOP MYR 0.00 MYR 43.15' }), unsure(4315, ''));
});

test('0 元：有整行 0 元时，别行的行内马币金额也全是 0 → 一样静静略过（审核 4b M-2）', () => {
  const g = (t) => wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP', t });
  assert.deepEqual(g('MYR 0.00\nCashback MYR 0.00'), NONE);
  assert.deepEqual(g('RM0\nFAKE VERIFY -RM 0.00 OK'), NONE);
});

test('0 元：有整行 0 元，但别行有不是 0 的行内马币金额（没有小数也算）→ 不静静略过，照旧看不懂（审核 4b M-3）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP RM43', t: 'MYR 0.00' }), UNCLEAR);
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP', t: 'MYR 0.00\nFAKE TOPUP RM 5' }), UNCLEAR);
});

test('0 元：整行 0 元没写小数（RM0、MYR 0），别行的行内马币金额有一个不是 0（也没写小数、超上限也算）→ 一样看不懂、要提醒（审核 5b M-1，主控定）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP RM43', t: 'RM0' }), UNCLEAR);
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP', t: 'MYR 0\nFAKE TOPUP RM 5' }), UNCLEAR);
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP', t: 'RM0\nFAKE RM 100000000' }), UNCLEAR);
});

test('0 元（护栏，照旧）：没有「整行金额以外的别行行内金额」时，只有超上限、没写小数 → 照旧略过', () => {
  const g = (t) => wpParse({ ti: 'FAKEBANK', st: 'FAKE SHOP', t });
  assert.deepEqual(g('MYR 100000000'), NONE);         // 只有整行、超上限、没小数
  assert.deepEqual(g('RM0\nMYR 100000000'), NONE);    // 两行都是整行金额
  assert.deepEqual(g('FAKE MYR 100000000'), NONE);    // 只有行内、超上限、没小数
});

// ---------- wpLines ----------
test('wpLines：标题、副标题、正文依序；各自按 \\r\\n、\\n、单独 \\r、U+2028、U+2029 拆，每行正规化、丢空行', () => {
  assert.deepEqual(
    wpLines({
      ti: ' ' + fw('FAKEBANK') + ' ',
      st: 'FAKE' + NBSP + NBSP + 'SHELL\r\n假地名',
      t: 'A\rB' + LS + 'C' + PS + 'D\n\n' + IDSP + '\nE\r\n',
    }),
    ['FAKEBANK', 'FAKE SHELL', '假地名', 'A', 'B', 'C', 'D', 'E'],
  );
});

test('拆行：正文用单独 \\r、U+2028、U+2029、\\r\\n 分隔也拆得开 → pay', () => {
  for (const sep of ['\r', LS, PS, '\r\n', '\n']) {
    assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'FAKE SHELL' + sep + 'MYR 43.15' }), pay(4315, 'FAKE SHELL', 'FAKEBANK'), JSON.stringify(sep));
  }
});

test('拆行：只有 \\n、\\r、U+2028、U+2029 会拆（逐个码位检查；\\v、\\f、U+0085 不拆）', () => {
  const splitters = [];
  for (let c = 0; c <= 0x10ffff && splitters.length <= 10; c++) {   // 收集超过 10 个就停（坏掉时不产生巨大的差异讯息）
    if (wpLines({ t: 'A' + cp(c) + 'B' }).length !== 1) splitters.push(c.toString(16));
  }
  assert.deepEqual(splitters, ['a', 'd', '2028', '2029']);
  assert.deepEqual(wpLines({ t: 'A\vB\fC' + NEL + 'D' }), ['A B CD']);
});

test('wpLines／wpParse：不是字串的栏位当没有；整个不是物件也不 throw', () => {
  assert.deepEqual(wpLines({ ti: 42, st: null, t: 'MYR 43.15' }), ['MYR 43.15']);
  assert.deepEqual(wpLines({ ti: ['FAKEBANK'], st: { a: 1 }, t: 'X' }), ['X']);
  assert.deepEqual(wpLines({ t: 5 }), []);
  assert.deepEqual(wpParse({ ti: 42, st: 'FAKE SHELL', t: 'MYR 43.15' }), unsure(4315, ''));
  assert.deepEqual(wpLines(undefined), []);
  assert.deepEqual(wpParse(null), NONE);
});

// ---------- wpDedupeText ----------
test('wpDedupeText：wpLines 用换行接起来（去重 hash 用）', () => {
  const f = { ti: ' FAKEBANK ', st: 'FAKE SHELL', t: 'MYR 43.15\r\n' };
  assert.equal(wpDedupeText(f), 'FAKEBANK\nFAKE SHELL\nMYR 43.15');
  assert.equal(wpDedupeText(f), wpLines(f).join('\n'));
  assert.equal(wpDedupeText({ ti: 'FAKEBANK', t: 'FAKE SHELL\nMYR 43.15' }), 'FAKEBANK\nFAKE SHELL\nMYR 43.15');
  assert.notEqual(wpDedupeText({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: 'MYR 43.16' }), wpDedupeText(f));
  assert.equal(wpDedupeText({ t: '' }), '');
});

// ---------- wpSampleText ----------
test('wpSampleText：三段「标题：／副标题：／正文：」，原文不正规化', () => {
  assert.equal(wpSampleText({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: 'MYR 43.15' }), '标题：FAKEBANK\n副标题：FAKE SHELL\n正文：MYR 43.15');
  const raw = { ti: ' ' + fw('FAKEBANK') + ZWSP, st: 'FAKE' + NBSP + 'SHELL\r\n假地名', t: 'MYR' + IDSP + '43.15' + LS + SMILE };
  assert.equal(wpSampleText(raw), '标题：' + raw.ti + '\n副标题：' + raw.st + '\n正文：' + raw.t);
});

test('wpSampleText：没带、不是字串的栏位写空的', () => {
  assert.equal(wpSampleText({ t: 'MYR 43.15' }), '标题：\n副标题：\n正文：MYR 43.15');
  assert.equal(wpSampleText({ ti: 42, st: null, t: 'X' }), '标题：\n副标题：\n正文：X');
  assert.equal(wpSampleText(undefined), '标题：\n副标题：\n正文：');
});

test('wpSampleText：只拿掉 NUL 与落单的代理字元（Postgres 存不了），完整表情符号保留', () => {
  const out = wpSampleText({
    ti: 'FAKE' + NUL + 'BANK',
    st: 'A' + LONE_HI + 'B' + LONE_LO + 'C',
    t: SMILE + LONE_LO + LONE_HI + 'X' + LONE_HI,
  });
  assert.equal(out, '标题：FAKEBANK\n副标题：ABC\n正文：' + SMILE + 'X');
  assert.equal(out.isWellFormed(), true);
  assert.equal(out.includes(NUL), false);
  // 夹着 NUL 的高、低代理：照原文判断都是落单的，一起拿掉（不会在拿掉 NUL 后拼成一个字）
  assert.equal(wpSampleText({ t: 'A' + LONE_HI + NUL + LONE_LO + 'B' }), '标题：\n副标题：\n正文：AB');
});

test('wpSampleText：截 1000 个 UTF-16 单位（资料库上限），不切开表情符号', () => {
  const head = '标题：\n副标题：\n正文：';
  assert.equal(head.length, 12);
  assert.equal(wpSampleText({ t: 'a'.repeat(988) }), head + 'a'.repeat(988));
  assert.equal(wpSampleText({ t: 'a'.repeat(1200) }), head + 'a'.repeat(988));
  const cut = wpSampleText({ t: 'a'.repeat(987) + SMILE + 'b' });
  assert.equal(cut, head + 'a'.repeat(987));
  assert.equal(cut.isWellFormed(), true);
  assert.equal(wpSampleText({ t: 'a'.repeat(986) + SMILE + 'b' }), head + 'a'.repeat(986) + SMILE);
  assert.equal(wpSampleText({ t: NUL.repeat(50) + 'a'.repeat(1000) }), head + 'a'.repeat(988));   // 先拿掉再截
});

// ---------- wpNormalize（跟 tngNormalize 同样步骤；两份要一直同步） ----------
test('wpNormalize：跟 tngNormalize 对同一组字串结果一样（全形、零宽、换行、表情符号）', () => {
  const samples = [
    '  ' + fw('RM16.40') + NBSP + '给' + IDSP + IDSP + fw('FAKE') + '\n\t店  ',
    fw('MYR 43.15'),
    'FAKE' + ZWSP + SHY + LRM + RLO + WJ + BOM + 'SHELL',
    'FAKE KOPI SD' + ELLIPSIS,
    'FAKE' + NUL + ' ' + LONE_HI + 'SHOP ' + SMILE,
    FAMILY,
    'A\r\nB\rC' + LS + 'D' + PS + 'E',
    'e' + NUL + ACUTE,
    LONE_LO + 'x' + LONE_HI,
    '',
  ];
  for (const s of samples) assert.equal(wpNormalize(s), tngNormalize(s), JSON.stringify(s));
  assert.equal(wpNormalize(samples[0]), 'RM16.40 给 FAKE 店');
  assert.equal(wpNormalize(samples[2]), 'FAKESHELL');
  assert.equal(wpNormalize(FAMILY), FAMILY);
  assert.equal(wpNormalize(42), '');
  const once = wpNormalize(' ' + fw('RM5') + ' ' + ELLIPSIS + NBSP + 'x ');
  assert.equal(wpNormalize(once), once);
});

test('wpNormalize：跟 tngNormalize 逐个码位比都一样', () => {
  const diff = [];
  for (let c = 0; c <= 0x10ffff && diff.length < 5; c++) {
    const s = 'A' + cp(c) + 'B';
    if (wpNormalize(s) !== tngNormalize(s)) diff.push(c.toString(16));
  }
  assert.deepEqual(diff, []);
});

// ---------- 审核修正（Task 2 审核：fable-reviewer 有条件通过，主控 12-13 晚定的 6 项） ----------
test('修正1 pay 条件：卡名、店名、金额后面再多一行 → 先问（不是 3 行）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: 'MYR 43.15\nFAKE EXTRA' }), unsure(4315, ''));
});

test('修正1 pay 条件：3 行但第 3 行是行内金额（不是整行金额）→ 先问', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: 'Paid MYR 43.15 at FAKE' }), unsure(4315, 'FAKE SHELL'));
});

test('修正2 第 1、2 行不像名字（整行是外币金额、整行没有字母）→ 先问；猜店名也跳过这种行', () => {
  assert.deepEqual(wpParse({ ti: 'FAKE SHOP SG', t: 'SGD 10.00\nMYR 33.00' }), unsure(3300, ''));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: '12345', t: 'MYR 43.15' }), unsure(4315, ''));
  assert.deepEqual(wpParse({ ti: '1234', st: 'FAKE SHELL', t: 'MYR 43.15' }), unsure(4315, 'FAKE SHELL'));
});

test('修正2 对照：店名有数字也有字母、店名有 RM 字样，照样直接记', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE 7 ELEVEN 123', t: 'MYR 43.15' }), pay(4315, 'FAKE 7 ELEVEN 123', 'FAKEBANK'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE ECO SHOP RM2.60', t: 'MYR 15.60' }), pay(1560, 'FAKE ECO SHOP RM2.60', 'FAKEBANK'));
});

// 被拒／失败字眼（主控定的字表，逐字一条）
const DECLINE_WORDS = [
  'decline', 'declined', 'rejected', 'denied', 'failed', 'unsuccessful', 'ditolak', 'gagal', 'tidak berjaya',
  '拒绝', '拒絕', '被拒', '失败', '失敗', '未成功', '不成功',
];

test('修正3 被拒／失败字眼 → 本来会直接记的降成先问（逐字一条）', () => {
  for (const w of DECLINE_WORDS) {
    assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: `FAKE SHELL ${w}`, t: 'MYR 43.15' }), unsure(4315, `FAKE SHELL ${w}`), w);
  }
});

test('修正3 被拒字眼：大写在卡名行、黏在别的字里也算；同时有退款字眼 → 退款；没有 → 直接记', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK DECLINED', st: 'FAKE SHELL', t: 'MYR 43.15' }), unsure(4315, 'FAKE SHELL'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL TXNDECLINED', t: 'MYR 43.15' }), unsure(4315, 'FAKE SHELL TXNDECLINED'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL Refund declined', t: 'MYR 43.15' }), refund(4315));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: 'MYR 43.15' }), pay(4315, 'FAKE SHELL', 'FAKEBANK'));
});

// Task 3 审核修正（主控加）：取消、余额不足字眼也降成先问（逐字一条）；不加 void（会撞 avoid）
const CANCEL_WORDS = ['取消', 'cancelled', 'canceled', 'dibatalkan', '余额不足', '餘額不足', 'insufficient'];

test('Task 3 审核修正：取消／余额不足字眼 → 本来会直接记的降成先问（逐字一条）', () => {
  for (const w of CANCEL_WORDS) {
    assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: `FAKE SHELL ${w}`, t: 'MYR 43.15' }), unsure(4315, `FAKE SHELL ${w}`), w);
  }
});

test('Task 3 审核修正：取消字眼大写、在卡名行、黏在别的字里也算；同时有退款字眼 → 退款；avoid 不算（没加 void）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK CANCELLED', st: 'FAKE SHELL', t: 'MYR 43.15' }), unsure(4315, 'FAKE SHELL'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL TXNCANCELED', t: 'MYR 43.15' }), unsure(4315, 'FAKE SHELL TXNCANCELED'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK 余额不足', st: 'FAKE SHELL', t: 'MYR 43.15' }), unsure(4315, 'FAKE SHELL'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL Refund cancelled', t: 'MYR 43.15' }), refund(4315));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE AVOID SHOP', t: 'MYR 43.15' }), pay(4315, 'FAKE AVOID SHOP', 'FAKEBANK'));
});

// Task 4 审核修正（审核 M-3，主控定）：取消字眼改成词根 cancel、batal（包含就算），涵盖 cancellation、pembatalan
test('Task 4 审核修正：cancellation（词根 cancel）→ 本来会直接记的降成先问；大写、在卡名行也算', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL cancellation', t: 'MYR 43.15' }), unsure(4315, 'FAKE SHELL cancellation'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK CANCELLATION', st: 'FAKE SHELL', t: 'MYR 43.15' }), unsure(4315, 'FAKE SHELL'));
});

test('Task 4 审核修正：pembatalan（词根 batal）→ 本来会直接记的降成先问；大写、在卡名行也算', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL pembatalan', t: 'MYR 43.15' }), unsure(4315, 'FAKE SHELL pembatalan'));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK PEMBATALAN', st: 'FAKE SHELL', t: 'MYR 43.15' }), unsure(4315, 'FAKE SHELL'));
});

test('修正4 像钱的数字：用点分隔的日期不算（31.12.2026、13.12.26 → none）', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE PASS', t: 'Valid until 31.12.2026' }), NONE);
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE PASS', t: '13.12.26' }), NONE);
});

test('修正4 对照：句尾句号、千分位、黏着币别的照样算像钱（→ unclear）', () => {
  for (const t of ['paid 43.15.', '1,234.50', 'charged USD5.00 today']) {
    assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t }), UNCLEAR, t);
  }
});

test('修正5 逗号当小数点也算像钱（MYR 43,15、MYR 1.234,50 → unclear）', () => {
  for (const t of ['MYR 43,15', 'MYR 1.234,50']) {
    assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t }), UNCLEAR, t);
  }
});

test('修正5 对照：千分位整数不算（Points 1,000、UOB 1,234 → none）；1,234.50 照样 unclear', () => {
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE PASS', t: 'Points 1,000' }), NONE);
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', t: 'UOB 1,234' }), NONE);
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL', t: '1,234.50' }), UNCLEAR);
});

test('修正6 退款金额取第一个带负号的合格金额；没有负号（靠字眼）才取第一个金额', () => {
  assert.deepEqual(wpParse({ t: 'FAKE SHOP\nMYR 10.00\n-MYR 4.00' }), refund(400));
  assert.deepEqual(wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL Refund', t: 'MYR 10.00\nMYR 4.00' }), refund(1000));
});

// ---------- 店名拆出地点（小轮 A2，用户 12-21 答题 2：地点移到备注最后）----------
// 只认中文州名（英文、马来文没有样本，不拆）；wpParse 照旧回整行店名，拆是 wpSplitPlace 的事
const place = (name, p) => ({ name, place: p });

test('wpSplitPlace：最后一个逗号后面整段是「州名＋州」（可再接城市）→ 拆成店名、地点', () => {
  const cases = [
    ['FAKE SHELL, 彭亨州 FAKETOWN', 'FAKE SHELL', '彭亨州 FAKETOWN'],
    [`FAKE SHELL${fw(',')} 彭亨州`, 'FAKE SHELL', '彭亨州'],                          // 全形逗号
    ['FAKE SHELL,彭亨州 FAKETOWN', 'FAKE SHELL', '彭亨州 FAKETOWN'],                  // 逗号后面没空格
    ['FAKE, SDN BHD, 雪兰莪州 FAKETOWN', 'FAKE, SDN BHD', '雪兰莪州 FAKETOWN'],       // 店名自己有逗号：只看最后一个
    ['FAKE SHELL, 彭亨州假城市', 'FAKE SHELL', '彭亨州假城市'],                       // 州跟城市中间没空格
    ['FAKE SHOP, 彭亨州立假馆', 'FAKE SHOP', '彭亨州立假馆'],                         // 取舍：会当地点（字不会丢，只是换到后面）
    ['假店, 彭亨州 FAKETOWN', '假店', '彭亨州 FAKETOWN'],                             // 中文店名
  ];
  for (const [s, name, p] of cases) assert.deepEqual(WP.wpSplitPlace(s), place(name, p), s);
});

test('wpSplitPlace：每个州名两种写法（州后面有空格、没空格）都拆得出', () => {
  const states = ['柔佛', '吉打', '吉兰丹', '马六甲', '森美兰', '彭亨', '槟城', '槟', '霹雳', '玻璃市', '雪兰莪', '登嘉楼', '沙巴', '砂拉越', '砂劳越'];
  assert.equal(states.length, 15);
  for (const st of states) {
    for (const p of [`${st}州`, `${st}州 FAKE TOWN`, `${st}州假城市`]) {
      assert.deepEqual(WP.wpSplitPlace(`FAKE SHOP, ${p}`), place('FAKE SHOP', p), p);
    }
  }
});

test('wpSplitPlace：吉隆坡、布城、纳闽 不用「州」；可接「联邦直辖区」；后面还有字要先隔空格', () => {
  for (const ft of ['吉隆坡', '布城', '纳闽']) {
    for (const p of [ft, `${ft}联邦直辖区`, `${ft} FAKETOWN`, `${ft}联邦直辖区 FAKETOWN`]) {
      assert.deepEqual(WP.wpSplitPlace(`FAKE SHOP, ${p}`), place('FAKE SHOP', p), p);
    }
    assert.deepEqual(WP.wpSplitPlace(`FAKE SHOP, ${ft}茶餐室`), place(`FAKE SHOP, ${ft}茶餐室`, ''), ft);   // 店名的一部分
  }
});

test('wpSplitPlace：认不出 → 整句照留、地点空的', () => {
  for (const s of [
    'FAKE SHOP, Pahang FAKETOWN', 'FAKE SHOP, Singapore',   // 英文地名没有样本，不拆
    '彭亨州 FAKETOWN', '123, 彭亨州 FAKETOWN', ', 彭亨州',    // 逗号前面没有像店名的字
    'FAKE SHOP, 彭亨', 'FAKE SHOP, 假州 FAKETOWN',            // 没有「州」、不认得的州
    'FAKE SHOP 彭亨州 FAKETOWN',                              // 没有逗号
    'FAKE SHOP, 彭亨州 FAKETOWN, LOT 5',                      // 州名不在最后一个逗号后面
    `FAKE SHOP, 彭亨州 ${'长'.repeat(41)}`,                   // 后面太长（超过 40 字）
    'FAKE SHOP', '',
  ]) assert.deepEqual(WP.wpSplitPlace(s), place(s, ''), s);
  assert.deepEqual(WP.wpSplitPlace(`FAKE SHOP, 彭亨州 ${'长'.repeat(40)}`), place('FAKE SHOP', `彭亨州 ${'长'.repeat(40)}`));   // 对照：刚好 40 字
});

test('wpSplitPlace：很长、很多逗号的字不会卡住（500 字内）', () => {
  for (const s of [','.repeat(500), 'A,'.repeat(250), 'A, 彭亨州 '.repeat(62), `A${' '.repeat(498)},`]) {
    const t0 = performance.now();
    WP.wpSplitPlace(s);
    assert.ok(performance.now() - t0 < 200, s.slice(0, 10));
  }
});

test('wpParse 不变：店名带地点照旧整行回传（拆地点是 wpSplitPlace 的事）', () => {
  assert.deepEqual(
    wpParse({ ti: 'FAKEBANK', st: 'FAKE SHELL, 彭亨州 FAKETOWN', t: 'MYR 43.15' }),
    pay(4315, 'FAKE SHELL, 彭亨州 FAKETOWN', 'FAKEBANK'),
  );
});

// ---------- 油站预授权（小轮 A3，用户 12-21 答题 5）：油站名＋金额刚好 RM 200.00 ----------
test('wpFuelHold：店名里有五家油站的名字（整个词、不分大小写）而且刚好 RM 200.00 → true', () => {
  for (const s of [
    'FAKE SHELL', 'Shell Fake', 'FAKE PETRONAS', 'PETRON FAKE', 'fake caltex', 'BHP FAKE', 'FAKE BHPetrol',
    'SHELL-FAKE STATION', 'FAKE (SHELL)', '假油站SHELL',
  ]) assert.equal(WP.wpFuelHold(s, 20000), true, s);
});

test('wpFuelHold：不是整个词、别的店、金额不是刚好 RM 200.00 → false', () => {
  for (const s of ['FAKE SEASHELL CAFE', 'FAKE SHELLOUT', 'SHELL2U FAKE', 'PETRONASFAKE', 'FAKE BHPS', 'FAKE CAFE', '']) {
    assert.equal(WP.wpFuelHold(s, 20000), false, s);
  }
  for (const n of [12000, 19999, 20001, 25000, 200, 0]) assert.equal(WP.wpFuelHold('FAKE SHELL', n), false, String(n));
});

// 用户 12-21 第 2 点：油站名单比对忽略空格、大小写；店名最后多出来的逗号拿掉
test('wpFuelHold：油站名中间夹着空格、大小写混着写也算（BH PETROL、Bhpetrol）；别的店照旧不算', () => {
  for (const s of [
    'BH PETROL', 'Bhpetrol', 'bh petrol fake', 'FAKE BH  PETROL STATION', 'B H P FAKE', 'BHP ETROL', 'PETRO NAS FAKE', 'Pet Ron', 'CAL TEX', 'SH ELL FAKE',
    'BH' + NBSP + 'PETROL',
  ]) assert.equal(WP.wpFuelHold(s, 20000), true, s);
  for (const s of [
    'BH FAKE', 'BH PARK', 'BH PETROLEUM FAKE', 'FAKEBH PETROL', 'BH PETROLFAKE', 'FAKE SEA SHELLS', 'SHELLOUT FAKE', 'BH-PETROL2U',
  ]) assert.equal(WP.wpFuelHold(s, 20000), false, s);
  assert.equal(WP.wpFuelHold('BH PETROL', 20001), false);
});

test('wpSplitPlace：店名最后多出来的逗号（半形、全形，一个或几个、夹着空格）拿掉；最后的「.」、中间的逗号照旧留着', () => {
  const FC = fw(',');
  for (const [s, name, p] of [
    ['FAKE SHOP,', 'FAKE SHOP', ''], [`FAKE SHOP${FC}`, 'FAKE SHOP', ''], [`FAKE SHOP , ${FC},`, 'FAKE SHOP', ''],
    ['FAKE SDN. BHD.,', 'FAKE SDN. BHD.', ''], ['FAKE SDN. BHD.', 'FAKE SDN. BHD.', ''], ['FAKE, SDN BHD', 'FAKE, SDN BHD', ''],
    ['FAKE,, 彭亨州', 'FAKE', '彭亨州'], [`FAKE${FC}${FC} 彭亨州 FAKETOWN`, 'FAKE', '彭亨州 FAKETOWN'],
    ['FAKE SDN. BHD.,, 彭亨州 FAKETOWN', 'FAKE SDN. BHD.', '彭亨州 FAKETOWN'],
    ['FAKE SHELL, 彭亨州 FAKETOWN,', 'FAKE SHELL', '彭亨州 FAKETOWN'],   // 逗号多在整行最后：照样拆得出地点
    ['123,, 彭亨州', '123,, 彭亨州', ''],                                  // 前面没有字母：不拆、中间的逗号照留
    [',,', '', ''],
  ]) assert.deepEqual(WP.wpSplitPlace(s), place(name, p), s);
});

// ---------- wpUnsureWhy：先问的，为什么问（v5.1 付款通知；只给 App 写小字用，记不记照旧看 wpParse）----------
test('wpUnsureWhy：有被拒、失败的字 → declined；三行排法对、卡名或店名那行是外币或没有字母 → card；其他先问的 → null', () => {
  for (const [f, why] of [
    [{ ti: 'FAKEBANK', st: 'FAKE MART', t: 'Declined MYR 43.15' }, 'declined'],
    [{ ti: 'Payment failed', st: 'FAKE MART', t: 'MYR 43.15' }, 'declined'],
    [{ ti: '1234', st: '余额不足', t: 'MYR 43.15' }, 'declined'],            // 两样都有：先说没付成
    [{ ti: 'SGD 10.00', st: 'FAKE MART', t: 'MYR 43.15' }, 'card'],
    [{ ti: 'FAKEBANK', st: '1234', t: 'MYR 43.15' }, 'card'],
    [{ ti: 'FAKEBANK', t: 'MYR 43.15 FAKE MART' }, null],
    [{ ti: '1234', t: 'MYR 43.15' }, null],                                  // 只有两行：是少了一行，不是卡名怪
    [{ ti: '1234', st: 'FAKE MART', t: 'paid MYR 43.15' }, null],            // 金额不是自己一行
    [{ ti: 'MYR 1.00', st: 'FAKE MART', t: 'MYR 43.15' }, null],             // 两个金额
    [{ ti: 'MYR 43.15', st: '1234', t: 'FAKE MART' }, null],                 // 金额不在第三行
    [{ ti: '1234', st: 'FAKE MART', t: 'MYR 43.15\nFAKE EXTRA' }, null],     // 四行：多了一行，不是卡名怪
  ]) {
    assert.equal(wpParse(f).type, 'unsure', JSON.stringify(f));
    assert.equal(WP.wpUnsureWhy(f), why, JSON.stringify(f));
  }
});

test('wpUnsureWhy：不是先问的（直接记、退款、外币、看不懂、没有）→ null', () => {
  for (const [f, type] of [
    [{ ti: 'FAKEBANK', st: 'FAKE MART', t: 'MYR 43.15' }, 'pay'],
    [{ ti: 'FAKEBANK', st: 'Refund failed', t: 'MYR 43.15' }, 'refund'],
    [{ ti: 'FAKEBANK', st: 'Declined', t: 'SGD 10.00' }, 'foreign'],
    [{ ti: 'Declined', t: '43.15' }, 'unclear'],
    [{ t: 'Declined' }, 'none'],
  ]) {
    assert.equal(wpParse(f).type, type, JSON.stringify(f));
    assert.equal(WP.wpUnsureWhy(f), null, JSON.stringify(f));
  }
});
