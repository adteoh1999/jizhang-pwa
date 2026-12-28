// TNG eWallet 通知文字规则（自动记账）：纯函数、没有 I/O、不 throw。
// 顺序（计划 r2 I-2＋审核修正）：转账整句 → 付款整句（支付三种，再来「付款」页扫码扣款，再来「款项正待商家接收」的付款
// （第二批 Task 16：句型对上但不合格 → 不往下比，Task 16c 起拿得到金额回 has_number、拿不到才认不出），再来「交易已被商家取消」（Task 16），再来 RFID 通行费／停车费扣款，
// 再来 TNG 充话费，再来汇款、转账给别人）→ 像验证码的 → 充值失败（至少有一句「有失败字眼、没有条件字」，分句照句号、逗号、惊叹号、问号、分号和换行；第二批 Task 13、Task 15、Task 15c）→ 分不出的充值（先问；像付款的、有失败字眼的不算）→ 要丢的字眼（像付款的跳过）→ 广告（tngAd，第四批）→ 认不出
// （名字里的「账户号码＋号码」、像电话的号码：拿掉后照样记，拿前面的名字（第四批「认字补齐」，用户 2026-12-28，见 tngNamed）；
// 前面的名字像他自己的、或号码后面还有别的字 → 不记，has_number。其他文字有「账户号码」的一律不记、不送 AI：
// 付款⑧对上句型但不合格、拿得到金额 → has_number；最后认不出时有 RM 金额、又有钱字眼或扣钱字眼（扣钱字眼是 Task 16e 修正第 1 轮加的）
// → has_number，两者都没有 → acct_only，没有金额 → 认不出、moneyish false（修正 I-1，见 tngUnknown）。has_number 是第二批 Task 16c（用户 12-20）加的：发「带账户或电话号码」提醒，
// 不再发「看不懂」；acct_only 是第二批 Task 16e（用户 12-20 答 U9）加的：发「…带账户号码，我没处理…」提醒）。
// 另有 tngSampleMask（试用期样本存之前打码，第二批 Task 16d，在档尾）。
// 打包规则：这个档不能 import 别档；顶层名字一律 tng／Tng／TNG_ 开头（打包后跟别的 _shared 档同一个档）。

// topup_unsure（第二批 Task 11）：有充值、扣钱字眼和 RM 金额，但对不上充话费整句 → 分不出是充话费还是充进钱包，bot 先问
// pay 的 pending（第二批 Task 16）：只有「款项正待商家接收」那种付款才带 true；其他付款不带这个键
export type TngResult =
  | { type: 'pay'; amountMinor: number; merchant: string; pending?: true }
  | { type: 'transfer_in'; amountMinor: number; name: string }
  | { type: 'otp' } | { type: 'drop' }
  | { type: 'topup_unsure'; amountMinor: number }
  // topup_failed（第二批 Task 13）：充值失败的通知 → auto-notify 找 48 小时内自动记的同金额话费，找得到才问要不要撤销
  | { type: 'topup_failed'; amountMinor: number }
  // pay_cancelled（第二批 Task 16）：「交易已被商家取消」→ auto-notify 背景找刚自动记的同金额 TNG 付款，找得到才问要不要撤销
  | { type: 'pay_cancelled'; amountMinor: number }
  // has_number（第二批 Task 16c，用户 12-20）：因为「账户号码」才不记、不送 AI，而且拿得到合格金额
  // → auto-notify 只发「带账户或电话号码，我没自动记」提醒（不发「看不懂…截图传给我」：截图里的号码会经截图那条路送 AI）
  | { type: 'has_number'; amountMinor: number }
  // acct_only（第二批 Task 16e，用户 12-20 答 U9）：最后认不出、有「账户号码」、有合格的 RM 金额（amountMinor＝第一个 RM 金额，可能是余额），
  // 但没有钱字眼（原本 moneyish false）、也没有扣钱字眼（TNG_DEDUCT_WORDS，Task 16e 修正第 1 轮）
  // → auto-notify 只发「有一则 TNG 通知 RM … 带账户号码，我没处理…」提醒（不送 AI、不叫截图）
  | { type: 'acct_only'; amountMinor: number }
  | { type: 'unknown'; rmMinor: number | null; moneyish: boolean };

// 要丢的字眼（小写比对）：英文／马来文要整个词（前后不能接英文字母），中文照包含比对
export const TNG_DROP_WORDS: readonly string[] = Object.freeze([
  'points', 'point', '积分', '优惠券', 'coupon', 'coupons', 'kupon', 'voucher', 'vouchers', 'baucar', '广告',
  'promo', 'promos', 'promosi', '充值', '储值',
  'reload', 'top up', 'top-up', 'topup', 'tambah nilai', '失败', 'failed', 'unsuccessful', 'gagal',
]);

// 付款／转账／退款类字眼（小写、包含就算：马来文常加前缀，例如 dibayar、diterima）。
// 退款、回扣、回赠不在丢掉清单：拿不准的走 unknown，之后由 AI 先问。
// 「汇款」（2026-12-02）：认不出的汇款句才会交给 AI 先问，不会只发提醒。
export const TNG_MONEY_WORDS: readonly string[] = Object.freeze([
  '支付', '付款', '转账', '汇款', '退款', '回扣', '回赠', 'paid', 'payment', 'transfer', 'refund', 'cashback', 'rebate',
  'bayar', 'pembayaran', 'pindahan', 'terima', 'bayaran balik',
]);

// 分不出的充值（第二批 Task 11，用户定）用的三个词表；比对照 tngHasWord（英文整个词、中文照包含）。
// 充值字眼：从 TNG_DROP_WORDS 里挑出来的（TNG_DROP_WORDS 本身不改，测试锁着）；
// 扣钱字眼：钱「从钱包扣出去」才会写；退款字眼：有它的照旧丢掉（例「充值未成功，已扣除的 RM50 已退回」）。
// 英文整个词比对，所以变化形要另外列（Task 9 修正 8：refunded、refunds；马来文、reversed 不加）
export const TNG_RELOAD_WORDS: readonly string[] = Object.freeze(['充值', '储值', 'reload', 'top up', 'top-up', 'topup', 'tambah nilai']);
export const TNG_DEDUCT_WORDS: readonly string[] = Object.freeze(['扣除', '扣款', 'deduct', 'deducted', 'deduction']);
export const TNG_REFUND_WORDS: readonly string[] = Object.freeze(['退款', '退回', '退还', 'refund', 'refunded', 'refunds']);
// 充话费记进去的账名（＝备注，用户定）；原文的电话号码不进账名、备注
export const TNG_TOPUP_NAME = '话费充值';
// 条件字（第二批 Task 13 主控裁定的六个字；Task 15 用户答 P7 改成只看同一句）：同一句里有条件字又有失败字眼＝说明文字
// （例「如充值失败请联系客服」），那句不算真的失败；在别句的不挡（例「充值失败 RM50.00。如有疑问请联系客服」照样算失败）。
// 分句见 tngSentences（句号、逗号；Task 15c 起也切惊叹号、问号、分号和换行；数字里的点、逗号不切）。比对照 tngHasWord：中文照包含（同一句的「例如」也挡）、
// 英文马来文要整个词（GIF、JIKAN 不算）
export const TNG_COND_WORDS: readonly string[] = Object.freeze(['如果', '假如', '若', '如', 'if', 'jika']);

const TNG_MAX_MINOR = 9999999999;   // 同资料库的金额上限（仙）
const TNG_NOTE_MAX = 500;

// 金额：千分位（1,234.50）或一般数字（1234.50），最多两位小数
const TNG_AMT = String.raw`(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`;
// 付款①（商家在前）：您已支付了〈商家〉 RM〈金额〉
const TNG_PAY_MERCHANT_FIRST = new RegExp(String.raw`^您(?:已经|已)支付了\s?(.+?)\s?RM\s?` + TNG_AMT + String.raw`[。.]?$`);
// 付款②③（金额在前）：您已支付了RM〈金额〉给 〈商家〉。／您已经支付了 RM〈金额〉 至 〈商家〉。
const TNG_PAY_AMOUNT_FIRST = new RegExp(String.raw`^您(?:已经|已)支付了\s?RM\s?` + TNG_AMT + String.raw`\s?(?:给|至)\s?(.+)$`);
// 付款⑤（「付款」页让商家扫码，2026-12-13 第一批）：〈商家〉: RM〈金额〉 已从您的 TNG eWallet 中扣除。商家参考编号 〈英数编号〉
// 正规化后全形冒号已是半形「:」；截图看不准空格，冒号后、RM 后、金额后、「您的」后、TNG 后、eWallet 后、句号后、
// 「商家参考编号」后的空格都可有可无；句号（扣除后、编号后）可有可无。句尾「商家参考编号＋编号」是必要的（审核 I-8）。
// 商家＝RM 金额前那个冒号之前的整段；名字检查整个套用汇款的 tngRemitNameOk（含「商家里有 RM 金额就不算」）。
// 商家结尾的半形「.」照原样留（tngCleanDeductName，用户 2026-12-14），跟付款①②③、汇款不同。
// 「e-wallet」「商家参考号」是 12-19 看到的另一种写法（第四批）；⑦⑧没看过这种写法，不猜。
const TNG_PAY_DEDUCT = new RegExp(String.raw`^(.+?):\s?RM\s?` + TNG_AMT
  + String.raw`\s?已从您的\s?TNG\s?e(?:W|-w)allet\s?中扣除[。.]?\s?商家参考编?号\s?[A-Za-z0-9]+[。.]?$`);
// 付款⑧（款项正待商家接收，第二批 Task 16，用户 12-15 答 P3）：
// 〈商家〉: RM〈金额〉已从您的TNG eWallet中扣除。您支付给〈名字〉 账户号码 〈账号〉 的款项正待商家接收。
// 商家＝冒号前那段（照付款⑤：tngCleanDeductName＋tngRemitNameOk）；「您支付给」后面的名字不取、不比对。
// 账号（可能就是手机号码）只用来认句型、不取值、不进账名备注：+ 可有可无，头尾是英文字母或数字，中间可以有空格、连字号，最多 40 字。
// 空格（冒号后、RM 后、金额后、「您的」后、TNG 后、eWallet 后、句号后、「您支付给」后、名字后、「账户号码」后、账号后）可有可无；
// 句号（扣除后、句尾）可有可无，全形半形都认。前后多一段字 → 对不上（照旧的规则）
const TNG_PAY_ACCT = String.raw`\+?[A-Za-z0-9](?:[A-Za-z0-9 -]{0,38}[A-Za-z0-9])?`;
const TNG_PAY_PENDING = new RegExp(String.raw`^(.+?):\s?RM\s?` + TNG_AMT
  + String.raw`\s?已从您的\s?TNG\s?eWallet\s?中扣除[。.]?\s?您支付给\s?(.+?)\s?账户号码\s?(` + TNG_PAY_ACCT
  + String.raw`)\s?的款项正待商家接收[。.]?$`);
// 防号码进账名（方案审核疑问 6）：账号去掉非数字后有 5 位以上、而商家去掉非数字后包含它 → 商家不合格；
// 商家里像电话的号码：以前也算不合格（修正 M-1），第四批起拿掉、照样记。量法跟 bot-extract.ts 的 botCleanMerchant 一样——数字之间只隔空格、标点
// （不是文字），累计 7 个以上数字就算；打包规则不能 import，这里自己写一份。例：账号「+60 12-345 6789」、商家「012-345 6789」
const TNG_PAY_ACCT_MIN = 5;
const TNG_PHONE = String.raw`\p{Nd}(?:[^\p{L}\p{M}\p{Nd}]*\p{Nd}){6,}`;
// 从名字里拿掉的那一段（第四批，用户 2026-12-28）：号码连同前后的空格、括号、「+」、公司注册号的「-X」
const TNG_PHONE_CUT = new RegExp(String.raw`[+( ]*` + TNG_PHONE + String.raw`(?:-\p{L}(?![\p{L}\p{M}\p{Nd}]))?[ )]*`, 'gu');
// 名字拿掉号码后没有字了，付款就记这个
const TNG_PAY_NAME = 'TNG 付款';
// 修正 I-1（主控裁定）：最后要回认不出时，正规化后的文字有这四个字 → 不送 AI（AI 回的商家只过 tngSafeNote、不拿数字，
// 号码可能进备注）：有金额、又有钱字眼或扣钱字眼 → has_number（Task 16c；扣钱字眼是 Task 16e 修正第 1 轮加的）；
// 有金额、两者都没有 → acct_only（Task 16e）；没有金额 → moneyish false。
// 不另要求「待商家接收」（宁可多挡）
const TNG_ACCT_WORD = '账户号码';
// 名字里「账户号码」后面只剩一段号码（可以带右括号）→ 才拿前面的名字；还有别的字（余额、待接收、失败…）→ 不记
const TNG_ACCT_ONLY = /^账户号码 ?\+?(?=[A-Za-z]*\d)[A-Za-z0-9]+(?:[ -]+\d+)*[ )]*$/;
// 商家取消（第二批 Task 16）：您的RM〈金额〉 交易已被商家取消。交易参考(〈编号〉)。更多详情，请前往交易记录页面。
// 开头一定要对上；「取消」后面要嘛结束、要嘛接句号（「交易参考…」那些不管）。取消那则没写商家
const TNG_PAY_CANCELLED = new RegExp(String.raw`^您的\s?RM\s?` + TNG_AMT + String.raw`\s?交易已被商家取消(?:[。.].*)?$`);
// 付款⑥（RFID 扣款：过收费站、停车，2026-12-14 第一批 Task 1d）：于〈日-月-年〉 〈时:分〉 通过RFID扣除了RM〈金额〉〈费用名〉
// 原文（只读查到）一行、只有正文、没有收费站名、句尾没有句号。日期时间只用来认句型、不取值（账的日期照旧＝通知的马来西亚当天）。
// 费用名＝1–8 个汉字再接「费」（通行费、停车费）；名字＝「RFID 」＋费用名（用户 2026-12-14：原文没有收费站名，用原文最后的费用名）。
// 空格（于后、时间后、RFID 前后、扣除了后、RM 后、金额后）可有可无；日期和时间之间照原文要一个空格；句尾「。」「.」可有可无。
// 只认样本的写法（用户：没有样本的不先猜）：分两位数，月份是 Jan…Dec（首字大写），年四位；RFID、RM 只认大写
// （正规化后全形已是半形）。日、时一位或两位都认：样本的日、时都是两位数，看不出 TNG 在 1–9 号、早上 10 点前补不补 0
// （用户 2026-12-14 答 A 放宽；日期时间不取值，放宽不会记错）。
// 英文版、日期别的写法、没有「于…」、费用名带英文／数字／标点／RM → 对不上 → 认不出、照旧提醒。
// 汉字用 Unicode 文字属性 Script=Han，所以这条要 u 旗标（TNG_AMT、\s、\d 在 u 旗标下行为一样）。
const TNG_PAY_RFID = new RegExp(String.raw`^于\s?\d{1,2}-(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{4}\s\d{1,2}:\d{2}`
  + String.raw`\s?通过\s?RFID\s?扣除了\s?RM\s?` + TNG_AMT + String.raw`\s?(\p{Script=Han}{1,8}费)[。.]?$`, 'u');
// 付款⑦（TNG 充话费，第二批 Task 11）：
// 已从您的TNG eWallet中扣除 RM〈金额〉。如果您在 30 分钟内未收到充值款，请致电服务热线〈TNG 客服电话〉
// 钱是从钱包扣出去、又说「未收到充值款」＝充手机话费（充进自己钱包不会写「从您的 TNG eWallet 中扣除」）。
// 写法照真样本（主控核对过码位）；空格都可有可无，金额后、句尾的句号可有可无，逗号全形半形都认（正规化后已是半形）、也可以没有；
// 分钟 1–3 位数。电话只准 +、数字、空格、连字号（6–26 个字，头尾是数字，+ 可有可无），电话不取值（不进账名、备注）。
// 整句一定要从头对到尾：前后多一段字就不算（交给后面的「分不出的充值」先问）。名字一律 TNG_TOPUP_NAME。
const TNG_TOPUP_PHONE = String.raw`\+?\d[\d -]{4,24}\d`;
const TNG_PAY_TOPUP = new RegExp(String.raw`^已从您的\s?TNG\s?eWallet\s?中扣除\s?RM\s?` + TNG_AMT
  + String.raw`[。.]?\s?如果您在\s?\d{1,3}\s?分钟内未收到充值款[,，]?\s?请致电服务热线\s?` + TNG_TOPUP_PHONE + String.raw`[。.]?$`);
// 通知最后面刚好是这一句 → 先拿掉再认（用户 2026-12-25），店名、名字才不会带着它。要自成一句（前面是句号或空白），
// 「请点击…」、黏在店名后面、写在中间的都不动；只拿掉一次。去重、存的原文、送 AI 的字都不经过这里
const TNG_TAIL = /(?<=[。.\s])点击此处查看交易详情[。.]?$/;
// 收到转账：〈名字〉已转账 RM〈金额〉 给您。别的尾巴照旧认不出
const TNG_TRANSFER_IN = new RegExp(String.raw`^(.+?)\s?(?:已经|已)转账\s?RM\s?` + TNG_AMT + String.raw`\s?(?:给|至)\s?您[。.]?$`);
// 收到转账的另一种写法（第四批）：您已收到 RM〈金额〉 来自 〈名字〉 用于 资金转账。「用于」后面不管写什么（至少一个字）都算（用户 2026-12-28；
// 一律先问，写的字不取）；整句写着失败、待接收、取消那些（TNG_FAIL_WORDS、TNG_NOT_DONE）→ 只提醒：不当收到、不送 AI、也不略过
const TNG_RECEIVED = new RegExp(String.raw`^您(?:已经|已)收到\s?RM\s?` + TNG_AMT + String.raw`\s?来自\s?(.+?)\s?用于\s?.+$`);
const TNG_NOT_DONE = /[未不没]成功|待[^。]{0,4}(?:接收|领取|处理|确认)|处理中|取消|已(?:退回|撤回|撤销)|(?<![a-z])(?:pending|cancell?ed)(?![a-z])/i;
// 付款④（汇款，只认往外付，2026-12-02）：RM〈金额〉已成功汇款到〈名字〉。只认「到」，不猜「至／给」（没有样本）。
const TNG_REMIT_OUT = new RegExp(String.raw`^RM\s?` + TNG_AMT + String.raw`\s?已成功汇款到\s?(.+)$`);
// 转账给别人（第四批）：您已成功转账RM 〈金额〉 给〈名字〉。规则全照汇款；只认「给」
const TNG_SEND_OUT = new RegExp(String.raw`^您(?:已经|已)成功转账\s?RM\s?` + TNG_AMT + String.raw`\s?给\s?(.+)$`);
const tngRemitMatch = (t: string) => t.match(TNG_REMIT_OUT) ?? t.match(TNG_SEND_OUT);   // 两种都是 1＝金额、2＝名字
// 汇款的名字（正规化、去掉结尾一个「。」「.」之后）有下面任何一种 → 不算付款、退回认不出（多半是钱进来、或自己口袋之间移动）。
// 代价（用户 2026-12-03 已接受）：名字里刚好有「我」「账户」之类的真付款，会改成 AI 先问／发提醒。
// ① 任何位置有「您／你」；② 开头是 账／帐／帳／賬／户口／钱包／余额；
// ③ 任何位置有 钱包／来自／收到；账户／帐户／户口／余额／账号／帐号／户头；我／本人／自己；
//    繁体 帳戶／帳號／賬戶／賬號／戶口／戶頭／餘額／錢包（NFKC 不会繁转简）（2026-12-03 改严）；
// ④ 英文，一律不分大小写（2026-12-03 改严）：
//    eWallet（包含就算）；GO+ 与 GO +（GO 前面不能接英文字母：MANGO+ 是店名）；
//    GO Plus（中间空格可有可无、也可以是连字号：GOPLUS、GO-PLUS 算；GO 前面、Plus 后面都不能接英文字母：
//    MANGO PLUS、CARGOPLUS、GO PLUSH 不算）；
//    整个词 TNG（前后不能接英文字母或数字：STNG、TNGA、TNG2 不算；截断的「TNG eWal…」算）；
//    Touch 'n Go（撇号 ' ’ ‘ ` ʼ ′ ʻ ‛ ´ 或没有；Touch 后面的空格可有可无、也可以是连字号，n 前面的空格可有可无；
//    只认到「Touch 'n」：n 后面不接英文字母、或接 Go，所以截断的「Touch 'n G…」、「TouchnGo」、「Touch-n-Go」算，
//    「TOUCHNOTE」「TOUCH-NOTE」不算；「Touch & Go」「Touch and Go」可能是真店名，不算）。
//    ´（U+00B4）正规化（NFKC）会拆成「空格＋U+0301 组合尖音符」，空格再被合并，所以规则里认的是 U+0301；
// ⑤ 中间还有句读「。」「，」「；」（正规化会把全形逗号、分号变成半形，所以半形也算）；⑥ 有 RM＋金额（同付款①）
const TNG_REMIT_YOU = /[您你]/;
const TNG_REMIT_SELF_START = /^(?:账|帐|帳|賬|户口|钱包|余额)/;
const TNG_REMIT_SELF_WORDS: readonly string[] = [
  '钱包', '来自', '收到',
  '账户', '帐户', '户口', '余额', '账号', '帐号', '户头', '我', '本人', '自己',
  '帳戶', '帳號', '賬戶', '賬號', '戶口', '戶頭', '餘額', '錢包',
];
const TNG_REMIT_EN_RULES: readonly RegExp[] = [
  /ewallet/i,
  /(?<![a-z])go ?\+/i,
  /(?<![a-z])go[ -]?plus(?![a-z])/i,
  /(?<![a-z0-9])tng(?![a-z0-9])/i,
  /touch[ -]?['’‘`ʼ′ʻ‛\u0301]? ?n(?:go|(?![a-z]))/i,   // \u0301＝´ 正规化后剩下的组合尖音符
];
const TNG_REMIT_PUNCT = /[。，；,;]/;
// 文字里任何一个「RM＋金额」：RM 不分大小写（整句规则仍只认大写）；RM 前面不能是英文字母（FIRM 5 不算）；
// 金额后面不能再接数字或「.／, 加数字」（整段才算）
const TNG_RM_SRC = String.raw`(?<![A-Za-z])RM\s?` + TNG_AMT + String.raw`(?!\d|[.,]\d)`;
const TNG_RM_ANY = new RegExp(TNG_RM_SRC, 'gi');
const TNG_RM_ONE = new RegExp(TNG_RM_SRC, 'i');   // 只问「有没有」（不带 g，test 不会留 lastIndex）

// 像付款的：开头是付款句，或有「RM＋数字」又有这几个付款字眼 → 不看丢掉字眼（不能默默丢掉付款，走 unknown 先问）。
// 但有失败字眼就不算（设计 §5.3 第 8 步：付款失败 → 不记、不回），照样丢掉。英文照丢掉字眼的字边界规则。
// 汇款只加完整片语「已成功汇款」（裸字「汇款」不加：不然「汇款＋RM＋优惠券／promo」的广告就不会被丢掉）。
const TNG_PAYLIKE_START = /^您(?:已经|已)支付了/;
const TNG_PAYLIKE_WORDS: readonly string[] = ['支付', 'paid', 'bayar', 'pembayaran', '已成功汇款'];
const TNG_FAIL_WORDS: readonly string[] = ['失败', 'failed', 'unsuccessful', 'gagal'];
// 「其他丢掉字眼」（分不出的充值用）：丢掉字眼去掉充值字眼与失败字眼（积分、优惠券、广告、promo、voucher…）。
// 用两个表算出来、不另抄一份（丢掉字眼以后加字，这里自动跟着）
const TNG_TOPUP_OTHER_DROP: readonly string[] = TNG_DROP_WORDS.filter((w) => !TNG_RELOAD_WORDS.includes(w) && !TNG_FAIL_WORDS.includes(w));

// 广告（第四批，用户 2026-12-28）：有活动字眼（要丢的字眼里的积分、优惠券那些，加下面这些），而且一点都不像钱动过
// （TNG_MOVED：已、扣（折扣、回扣不算，退回扣款算）、收到、成功…；或金额写到仙，真的通知都写到仙）→ 静静略过。拿不准就照旧提醒，不漏掉真的付款。
// 比对照 tngHasWord：英文、马来文要整个词。
const TNG_AD_WORDS: readonly string[] = [
  ...TNG_TOPUP_OTHER_DROP, '优惠', '抽奖', '大奖', '奖品', '赢取', '赢得', '免费', '限时', '折扣', '立减', '高达',
  '奖励', '新用户', '首次', '获取', 'reward', 'rewards',   // 只读看过他收到的广告补的；「领取」不加：红包也这样写，那是真的钱
  'win', 'free', 'discount', 'discounts', 'deal', 'deals', 'offer', 'offers', 'sale', 'giveaway', 'lucky draw',
  'menang', 'percuma', 'diskaun', 'tawaran', 'cabutan', 'hadiah',
];
const TNG_MOVED = new RegExp('已|(?<!折)(?:扣[款除费]|(?<!回)扣)|收到|成功|交易|到账|入账|存入|余额|账户|退款|退还|了\\s?rm'
  + '|paid|payment|deduct|receiv|transferred|sent|refund|success|transaction|credited|debited|balance|has been'
  + '|earned|发放|telah|sudah|dibayar|bayaran|terima|berjaya|transaksi|baki|rm\\s?[\\d,]+\\.\\d{2}');
function tngAd(lower: string): boolean {
  return TNG_AD_WORDS.some((w) => tngHasWord(lower, w)) && !TNG_MOVED.test(lower);
}

// 看不见的字元：零宽、方向控制、BOM、软连字号（保留 U+200D：表情符号组合要用）
const TNG_INVISIBLE = /[\u00AD\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

// 像验证码的：otp／tac／kod 前后不能接英文字母（HOTPOT、TACO、KODAK 不算）；验证码 不受此限。
// 第四批多认 verification code、security code、驗證碼、动态码，和 PIN。PIN 跟数字之间一定要有「码／是／is…／:」：
// Apple Pay 的店名也会拿来比（anOtpish），店叫「TEN PIN」、后面接数字的不能当成验证码而漏记
const TNG_OTP_WORD_FIRST = /(?:(?<![a-z])(?:otp|tac|kod|verification code|security code)(?![a-z])|验证码|驗證碼|动态码)\D{0,12}\d{4,8}/i;
const TNG_OTP_DIGITS_FIRST = /\d{4,8}\D{0,12}(?:(?<![a-z])(?:otp|tac|verification code|security code)(?![a-z])|验证码|驗證碼|动态码)/i;
const TNG_PIN_FIRST = /(?<![a-z])pin(?: anda)?(?:码| (?:is|ialah|adalah)(?![a-z])| ?[是为:])[是为: ]{0,3}\d{4,8}(?!\d)/i;
const TNG_PIN_LAST = /(?<!\d)\d{4,8} ?(?:(?:is|ialah|adalah)(?![a-z])|[是为])\D{0,12}(?<![a-z])pin(?![a-z])/i;

const TNG_ASCII_LETTER = /[a-z]/;

// 正规化：先拿掉看不见的字元、各种空白变空格、拿掉其他控制字元与半个表情符号（Postgres 会拒），
// 再 NFKC（全形变半形、「…」变「...」），最后空白合并成一个、去头尾空白。
// 先拿掉再 NFKC：拿掉后才相邻的字（例如 e＋NUL＋组合重音）一次就组好，再正规化结果不变。
// 备注、去重 hash 都用这个结果（试用期样本存原文打码后的字（tngSampleMask，Task 16d），不用这个）。
export function tngNormalize(s: string): string {
  if (typeof s !== 'string') return '';
  return s
    .replace(TNG_INVISIBLE, '')
    .replace(/\s/g, ' ')
    .replace(/[\p{Cc}\p{Cs}]/gu, '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();
}

// 金额字串 → 仙；0 或超过上限回 null
function tngMinor(tok: string): number | null {
  const [intPart, frac = ''] = tok.replace(/,/g, '').split('.');
  const minor = Number(intPart) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isFinite(minor) && minor >= 1 && minor <= TNG_MAX_MINOR ? minor : null;
}

// 商家／名字：去头尾空白；结尾不是「...」时才去掉一个结尾「。」或「.」
function tngCleanName(raw: string): string {
  let s = raw.trim();
  if (!s.endsWith('...')) s = s.replace(/[。.]$/, '').trim();
  return s;
}

// 扫码扣款的商家（用户 2026-12-14）：照原样留结尾的半形「.」（「FAKE SDN. BHD.」不变成「FAKE SDN. BHD」）。
// 结尾一个全形「。」照旧去掉（主控补的：不去的话 tngRemitNameOk 会因「。」整则挡掉）；去头尾空白；
// 整串只有「.」和空白 → 空字串（当认不出，主控 2026-12-14 定）
function tngCleanDeductName(raw: string): string {
  const s = raw.trim().replace(/。$/, '').trim();
  return /^[.\s]*$/.test(s) ? '' : s;
}

// 小写文字里有没有这个字眼：含英文字母的要整个词（前后不能接英文字母），中文照包含比对
function tngHasWord(lower: string, word: string): boolean {
  if (!TNG_ASCII_LETTER.test(word)) return lower.includes(word);
  for (let i = lower.indexOf(word); i >= 0; i = lower.indexOf(word, i + 1)) {
    const before = lower[i - 1] ?? '';
    const after = lower[i + word.length] ?? '';
    if (!TNG_ASCII_LETTER.test(before) && !TNG_ASCII_LETTER.test(after)) return true;
  }
  return false;
}

// 分句（第二批 Task 15，用户答 P7：用句号、逗号分句，数字里的点不算；Task 15c，用户 12-20 答 R4：也切「！」「？」「；」
// （全形、半形都算）和换行）。只给「充值失败」的条件字判断用（tngParse 的 failClean）。
// 吃原文：正规化会把换行变空格，所以先照换行切——CRLF、只有 CR、只有 LF，加上行分隔（Zl）、段分隔（Zp）；
// 每行再 tngNormalize、小写，照 TNG_SENTENCE_SPLIT 切。不是字串 → 空阵列（自己挡，不靠呼叫端的 failed 短路）。
// 开头结尾的换行、连续空行只会多出空句子，空句子没有失败字眼，不影响结果。
// 只有上面这几种算换行：VT、FF 正规化时变空格不切，NEL（U+0085）被当控制字元拿掉不切（Task 15c 审核 Minor 3，16c 补注释）。
const TNG_LINE_SPLIT = /\r\n|[\r\n\p{Zl}\p{Zp}]/u;
// 句读：照「。」「，」「!」「?」「;」「.」「,」切；「.」「,」两边都是数字时不切（RM50.00、RM1,000.00）。
// 全形「！」「？」「；」「，」、句点正规化后已是半形，「。」正规化后不变。冒号、顿号不切（用户没说要切）。
// 字元类里留着全形「，」是防呆：正常路径用不到（每行都先正规化），万一有人拿没正规化的字来用也照样切。
// 已知限制：全形逗号正规化后跟半形分不出，原文「…3，5…」这种两边都是数字的全形逗号也不切
// （方向是多挡：前后两句算同一句，只会让条件字跟失败字碰在一起＝照旧丢掉，不会多问）
const TNG_SENTENCE_SPLIT = /[。，!?;]|(?<!\d)[.,]|[.,](?!\d)/;
function tngSentences(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  return text.split(TNG_LINE_SPLIT).flatMap((line) => tngNormalize(line).toLowerCase().split(TNG_SENTENCE_SPLIT));
}

// 分不出的充值的字眼（小写文字）：有充值字眼、有扣钱字眼，而且没有退款字眼、没有其他丢掉字眼（失败字眼由 tngParse 另外看）
function tngTopupAsk(lower: string): boolean {
  return TNG_RELOAD_WORDS.some((w) => tngHasWord(lower, w))
    && TNG_DEDUCT_WORDS.some((w) => tngHasWord(lower, w))
    && !TNG_REFUND_WORDS.some((w) => tngHasWord(lower, w))
    && !TNG_TOPUP_OTHER_DROP.some((w) => tngHasWord(lower, w));
}

// 汇款的名字能不能当付款对象（规则见 TNG_REMIT_OUT 下面的说明）
function tngRemitNameOk(name: string): boolean {
  return !tngSelfName(name) && !TNG_REMIT_PUNCT.test(name) && !TNG_RM_ONE.test(name);
}
function tngSelfName(name: string): boolean {
  return TNG_REMIT_YOU.test(name) || TNG_REMIT_SELF_START.test(name)
    || TNG_REMIT_SELF_WORDS.some((w) => name.includes(w)) || TNG_REMIT_EN_RULES.some((re) => re.test(name));
}

// 汇款、转账给别人的对方像他自己的户口、钱包（吃正规化过的文字）：App 问「要记吗」时写「看起来是转给你自己」。名字只看到句读为止（半形 . 不算，公司名会有）；整句有来自／收到＝别人付的，不算
export function tngRemitSelf(normText: string): boolean {
  const m = tngRemitMatch(normText);
  return m !== null && tngSelfName(m[2].split(TNG_REMIT_PUNCT)[0]) && !/来自|收到/.test(m[2]);
}

// 整句规则：转账先比（转账只会先问，比误当付款自动记安全）；第一个对上句型的就决定；
// 金额不合格（0、超过上限）、商家／名字是空的、商家在前但商家里有 RM 金额、汇款的名字不合格 → null（交给后面的规则）；
// 扫码扣款对不上（同上，名字照汇款检查）→ 不回 null、接着比汇款（结果一样：扣款句里一定有「已从您的」，
// 就算也对上汇款句型，汇款的名字会包到句尾、被「您」挡下）；
// RFID 扣款金额不合格（0、超过上限）→ 也不回 null、接着比汇款（RFID 句以「于」开头、汇款句以 RM 开头，对不上 → 认不出）；
// 充话费金额不合格 → 同 RFID，不回 null、接着比汇款（充话费句以「已从」开头，对不上汇款 → 交给后面的规则）；
// 待商家接收（Task 16）对上句型但不合格 → 直接回 has_number（Task 16c；拿不到金额才认不出、moneyish false），不交给后面的规则；
// 商家取消（Task 16）金额不合格 → 同 RFID，接着比（以「您的」开头，对不上后面的整句 → 交给后面的规则）；
// 「您已收到…用于…」写着失败、待接收那些 → 不回 null，直接回认不出（只提醒），不交给后面的规则；
// 名字取自原文的出口都包 tngNamed（号码不进账名；第四批起拿掉号码照样记，前面的名字像他自己的才 has_number）
function tngWholeSentence(t: string): TngResult | null {
  let m = t.match(TNG_TRANSFER_IN);
  if (m) {
    const amountMinor = tngMinor(m[2]);
    const name = tngCleanName(m[1]);
    return amountMinor !== null && name !== '' ? tngNamed({ type: 'transfer_in', amountMinor, name }) : null;
  }
  m = t.match(TNG_RECEIVED);
  if (m) {
    const amountMinor = tngMinor(m[1]);
    const name = tngCleanName(m[2]);
    if (amountMinor === null || name === '') return null;
    const r = tngNamed({ type: 'transfer_in', amountMinor, name });
    const notDone = TNG_NOT_DONE.test(t) || TNG_FAIL_WORDS.some((w) => tngHasWord(t.toLowerCase(), w));
    return notDone && r.type === 'transfer_in' ? tngUnknown(t, amountMinor, false) : r;
  }
  m = t.match(TNG_PAY_AMOUNT_FIRST);
  if (m) {
    const amountMinor = tngMinor(m[1]);
    const merchant = tngCleanName(m[2]);
    return amountMinor !== null && merchant !== '' ? tngNamed({ type: 'pay', amountMinor, merchant }) : null;
  }
  m = t.match(TNG_PAY_MERCHANT_FIRST);
  if (m) {
    if (TNG_RM_ONE.test(m[1])) return null;   // 例如「您已支付了RM50.00，余额 RM120.50」：商家其实是金额
    const amountMinor = tngMinor(m[2]);
    const merchant = tngCleanName(m[1]);
    return amountMinor !== null && merchant !== '' ? tngNamed({ type: 'pay', amountMinor, merchant }) : null;
  }
  m = t.match(TNG_PAY_DEDUCT);
  if (m) {
    // 金额不合格、商家是空的、商家名字不合格（含商家里有 RM 金额）→ 这条不算、往下比（对不上就退回认不出）。
    // 商家里有「账户号码」（名字检查一定挡：有「账户」）→ 照样交 tngNamed：它只看前面的名字，不合格就回 has_number，金额照句型的金额
    const amountMinor = tngMinor(m[2]);
    const merchant = tngCleanDeductName(m[1]);   // 结尾的「.」照留（用户 2026-12-14），不用 tngCleanName
    if (amountMinor !== null && merchant !== '' && (tngRemitNameOk(merchant) || merchant.includes(TNG_ACCT_WORD))) {
      return tngNamed({ type: 'pay', amountMinor, merchant });
    }
  }
  m = t.match(TNG_PAY_PENDING);
  if (m) {
    // 待商家接收（Task 16）：合格 → 付款＋pending；不合格（不管原因：金额、商家空的、商家名字检查、商家里有账号）
    // → 不往下比（方案审核必须改 1：往下比会因为「支付」算像付款，整则原文含账号被送去 AI）。
    // Task 16c（用户 12-20，方案审核必须改 1）：这句一定有「账户号码」、不合格就是因为号码才不记 → 拿得到金额就回 has_number
    // （只发「带账户或电话号码」提醒、不送 AI）；拿不到任何合格金额 → 照旧认不出、moneyish false。
    // 金额（修正 M-4）：先用句型里的金额；它不合格（0、超过上限）才退回第一个 RM 金额（商家可能写着「RM5」）
    const amountMinor = tngMinor(m[2]);
    const merchant = tngCleanDeductName(m[1]);   // 同付款⑤：结尾的「.」照留
    const name = tngCutPhone(merchant);   // 像电话的拿掉（第四批）；剩下的还有账号（5、6 位的短账号）→ 照旧不合格
    const acctDigits = m[4].replace(/\D/g, '');
    const hasAcct = acctDigits.length >= TNG_PAY_ACCT_MIN && name.replace(/\D/g, '').includes(acctDigits);
    if (amountMinor !== null && merchant !== '' && tngRemitNameOk(merchant) && !hasAcct) {
      return { type: 'pay', amountMinor, merchant: name || TNG_PAY_NAME, pending: true };
    }
    const rm = amountMinor ?? tngRmAmounts(t)[0];
    return rm !== undefined ? { type: 'has_number', amountMinor: rm } : tngUnknown(t, null, false);
  }
  m = t.match(TNG_PAY_CANCELLED);
  if (m) {
    // 商家取消（Task 16）：金额不合格 → 这条不算、往下比
    const amountMinor = tngMinor(m[1]);
    if (amountMinor !== null) return { type: 'pay_cancelled', amountMinor };
  }
  m = t.match(TNG_PAY_RFID);
  if (m) {
    // 金额不合格 → 这条不算、往下比；费用名只会是汉字＋「费」，不用再过名字检查
    const amountMinor = tngMinor(m[1]);
    if (amountMinor !== null) return tngNamed({ type: 'pay', amountMinor, merchant: 'RFID ' + m[2] });
  }
  m = t.match(TNG_PAY_TOPUP);
  if (m) {
    // 金额不合格 → 这条不算、往下比；名字固定（电话不进名字）
    const amountMinor = tngMinor(m[1]);
    if (amountMinor !== null) return { type: 'pay', amountMinor, merchant: TNG_TOPUP_NAME };
  }
  m = tngRemitMatch(t);
  if (m) {
    // 名字中间有「账户号码」→ 交 tngNamed 看前面的名字；一开头就是「账户号码」的看不出是给谁 → 照旧不记（往下会是 has_number）
    const amountMinor = tngMinor(m[1]);
    const merchant = tngCleanName(m[2]);
    return amountMinor !== null && merchant !== '' && (tngRemitNameOk(merchant) || merchant.indexOf(TNG_ACCT_WORD) > 0) ? tngNamed({ type: 'pay', amountMinor, merchant }) : null;
  }
  return null;
}

// 文字里所有「RM＋金额」的仙数（依出现顺序；0 与超过上限的不收）。会先正规化（已正规化的结果不变）。
export function tngRmAmounts(normText: string): number[] {
  const out: number[] = [];
  for (const m of tngNormalize(normText).matchAll(TNG_RM_ANY)) {
    const minor = tngMinor(m[1]);
    if (minor !== null) out.push(minor);
  }
  return out;
}

export function tngParse(text: string): TngResult {
  const t = tngNormalize(text).replace(TNG_TAIL, '').trim();
  const whole = tngWholeSentence(t);
  if (whole) return whole;
  if ([TNG_OTP_WORD_FIRST, TNG_OTP_DIGITS_FIRST, TNG_PIN_FIRST, TNG_PIN_LAST].some((re) => re.test(t))) return { type: 'otp' };
  const lower = t.toLowerCase();
  const failed = TNG_FAIL_WORDS.some((w) => tngHasWord(lower, w));
  // 充值失败（第二批 Task 13，用户答第 7 题；Task 15 用户答 P7 改成条件字只看同一句）：有充值字眼、
  // 至少有一句「有失败字眼、没有条件字」（tngSentences 分句，每句照 tngHasWord；Task 15c 起分句吃原文，换行也切）、
  // 没有其他丢掉字眼、有合格的 RM 金额 →
  // topup_failed（取第一个 RM 金额）。充值字眼、其他丢掉字眼、RM 金额照旧看整则（正规化后）；failed（整则有没有失败字眼）照旧给
  // payLike、分不出的充值、丢掉用。不要求扣钱字眼；有退款字眼也算（失败退款也是失败）。放在算 payLike 之前：
  // 「充值＋支付＋失败」也算。失败字眼只用 TNG_FAIL_WORDS（「未成功、不成功、没成功」这次不加，等样本；只有「您已收到…用于…」那条看，见 TNG_NOT_DONE）
  const failClean = failed && tngSentences(text).some((s) => TNG_FAIL_WORDS.some((w) => tngHasWord(s, w))
    && !TNG_COND_WORDS.some((w) => tngHasWord(s, w)));
  if (failClean && TNG_RELOAD_WORDS.some((w) => tngHasWord(lower, w))
    && !TNG_TOPUP_OTHER_DROP.some((w) => tngHasWord(lower, w))) {
    const amountMinor = tngRmAmounts(t)[0];
    if (amountMinor !== undefined) return { type: 'topup_failed', amountMinor };
  }
  const payLike = !failed && (TNG_PAYLIKE_START.test(t) || (TNG_RM_ONE.test(t) && TNG_PAYLIKE_WORDS.some((w) => lower.includes(w))));
  // 分不出的充值（第二批 Task 11）：不像付款、没有失败字眼，又对上 tngTopupAsk、有合格的 RM 金额 → 先问（取第一个 RM 金额：
  // 两个金额时可能取到余额，但一律先问、不会自动记错）。其他照旧（没有扣钱字眼的充值照丢）
  if (!payLike && !failed && tngTopupAsk(lower)) {
    const amountMinor = tngRmAmounts(t)[0];
    if (amountMinor !== undefined) return { type: 'topup_unsure', amountMinor };
  }
  if (!payLike && TNG_DROP_WORDS.some((w) => tngHasWord(lower, w))) return { type: 'drop' };
  if (tngAd(lower)) return { type: 'drop' };
  return tngUnknown(t, tngRmAmounts(t)[0] ?? null, TNG_MONEY_WORDS.some((w) => lower.includes(w)));
}

// 认不出的结果：tngParse 的三个出口（收到转账写着失败／待接收、付款⑧不合格又拿不到金额、最后）都经过这里（修正 I-1）。t＝正规化后的文字；
// 有「账户号码」→ 不送 AI：rmMinor 不是 null 时，原本 moneyish 是 true（有钱字眼）或有扣钱字眼（TNG_DEDUCT_WORDS，照 tngHasWord：
// 英文整个词、不分大小写，中文照包含；Task 16e 修正第 1 轮，主控裁定 B）→ has_number（Task 16c，用户 12-20：发「带账户或电话号码」提醒）；
// 两者都没有 → acct_only（Task 16e，用户 12-20 答 U9：发「…带账户号码，我没处理…」提醒），amountMinor 都是 rmMinor；
// 没有金额 → 认不出、moneyish false（只记 event、不发）。扣钱字眼只在这一支看：没有「账户号码」的句子 moneyish 照旧只看钱字眼
// （不会因为「扣除」被送 AI）。
// 名字不取自原文的种类（付款⑧合格、话费充值、商家取消、验证码、充值失败、分不出的充值、要丢）不经过这里、不受影响
function tngUnknown(t: string, rmMinor: number | null, moneyish: boolean): TngResult {
  const acct = t.includes(TNG_ACCT_WORD);
  if (acct && rmMinor !== null) {
    const lower = t.toLowerCase();
    const paid = moneyish || TNG_DEDUCT_WORDS.some((w) => tngHasWord(lower, w));
    return paid ? { type: 'has_number', amountMinor: rmMinor } : { type: 'acct_only', amountMinor: rmMinor };
  }
  return { type: 'unknown', rmMinor, moneyish: moneyish && !acct };
}

// 名字里像电话的号码（7 位以上，见 TNG_PHONE）拿掉，再收拾头尾多出来的标点（结尾的点和「)」照留：SDN. BHD.、(M)）；
// 只有号码 → 空字串。没有号码的名字原样回，一个字都不动
const TNG_NAME_TAIL = /[^\p{L}\p{M}\p{Nd}.)]+$/u;
function tngCutPhone(name: string): string {
  const cut = name.replace(TNG_PHONE_CUT, ' ');
  if (cut === name) return name;
  return cut.replace(/^[^\p{L}\p{M}\p{Nd}(]+/u, '').replace(TNG_NAME_TAIL, '');
}

// 名字取自原文的结果都经过这里（收到转账两种、付款①②③⑤⑥、汇款和转账给别人；付款⑧自己处理、话费充值名字固定）。
// 第四批（用户 2026-12-28）：有「账户号码」→ 只拿前面的名字；像电话的号码拿掉；照样记，号码不进账名、备注。
// 拿掉后没字了：付款写「TNG 付款」，收到转账留空的（问句就不带括号）。
// 「账户号码」前面的名字像他自己的（您、我、钱包…）→ 分不出是谁付谁；号码后面还有别的字 → 看不出是不是真的付了
// → 两种都照旧 has_number（不记、不送 AI，只提醒）
function tngNamed(r: Extract<TngResult, { type: 'pay' | 'transfer_in' }>): TngResult {
  const raw = r.type === 'pay' ? r.merchant : r.name;
  const at = raw.indexOf(TNG_ACCT_WORD);
  const front = at < 0 ? raw : raw.slice(0, at).replace(TNG_NAME_TAIL, '');
  if (at >= 0 && !(tngRemitNameOk(front) && TNG_ACCT_ONLY.test(raw.slice(at)))) return { type: 'has_number', amountMinor: r.amountMinor };
  const name = tngCutPhone(front);
  return r.type === 'pay' ? { ...r, merchant: name || TNG_PAY_NAME } : { ...r, name };
}

// 备注：拿掉网址片段（://、www.、t.me/，不分大小写；拿掉后又拼出来的也拿掉），去头尾空白，
// 截到 500 个 UTF-16 单位（App 用 note.length 判断 500），不切开表情符号
export function tngSafeNote(s: string): string {
  let r = typeof s === 'string' ? s : '';
  for (let prev = ''; prev !== r;) {
    prev = r;
    r = r.replace(/:\/\/|www\.|t\.me\//gi, '');
  }
  r = r.trim();
  let out = '';
  for (const ch of r) {
    if (out.length + ch.length > TNG_NOTE_MAX) break;
    out += ch;
  }
  return out.trim();
}

// ---- 试用期样本打码（第二批 Task 16d，用户 12-20 答 R6：「存之前把账户号码后面的号码、像电话的数字都换成 xxx」）----
// 只改存进样本的字（auto-notify 的 anSample 用；所有来源的样本都过：TNG、Apple Pay 三段、来源不认得的）；
// 去重 hash、记账、AI 都照原文，不受影响。正规式一律用 Unicode 属性＋u 旗标写（原始码里不放跳脱写法）。
// 「连接字元」＝同一行的任何空白（不换行空格、全形空格、连续空白都算；CR、LF 不算）、Unicode 连字号（Pd：「-」、全形连字号、
// en dash 等，修正第 1 轮 M-2）、看不见字元（Cf）、CR 与 LF 以外的控制字元（Cc）。
// 「币别」＝RM 或 MYR（不分大小写，全形也算），前面不能接英文字母（FIRM 的 RM 不算）。金额不能被打码（修正第 1 轮 I-2、M-1）。
// ① 「账户号码」（四个字中间可夹 Cf）＋分隔（同一行的空白、半形／全形冒号、Cf；整段分隔最多跨一个换行）＋号码
//    → 号码换成 xxx（「账户号码」与分隔照留）。号码照付款⑧账号的形状（TNG_PAY_ACCT）：开头可有「+」，由数字（Nd）、
//    半形与全形英文字母组成，中间可有连接字元；也可跨一个换行，但换行前后都要是数字（「01234」换行「56789」会被当成同一个账号；
//    换行前或后是英文字母就停，修正第 1 轮 I-2）。号码遇到「币别＋可有空白＋数字」就停（不能从那里开始、也不吃进去，修正第 1 轮 I-2；
//    这里的空白可跨换行：号码本来就不能从字母跨换行，差别只在 RM 两个字留不留，下一行的长号码由 ② 打）。
//    不限长度：5–6 位的短账号也打；号码后面只隔空白就接英文字，会一起当成号码打掉（宁可多打）；接中文、标点就停。
// ② 像电话的数字：数字（Nd）之间只隔连接字元、合计 7 位以上（开头可有「+」）→ 整段换成 xxx。「.」「,」不算连接，换行不算连接。
//    起点保护：起点前面不能是数字；不能是「币别＋同一行的空白（可没有）」（RM 后面的数字是金额，修正第 1 轮 M-1；币别后面换行的话，
//    下一行的数字照常当起点：「RM」换行「0123456789」→「RM」换行「xxx」，修正第 1 轮补）；也不能是「数字＋. , ． ，」
//    ——除非从这里起就有 7 位以上紧挨的数字（千分位 3 位、小数 2 位不会到 7，修正第 1 轮 I-1：「0312345678,0123456789」→「xxx,xxx」）。
//    例：「RM50.00 0123456789」→「RM50.00 xxx」、「RM50 0123456789」→「RM50 xxx」、「MYR 43.15 123456」不变（只有 6 位）。
// 结尾保护（① ② 都用，修正第 1 轮 M-1）：号码最后一个字后面不能还是数字、不能是「冒号＋数字」（时间）、不能是「. , ． ，＋数字」
//    （金额的小数、千分位；例外同起点保护：后面是 7 位以上紧挨的数字就可以），对不上就往回退到前一段：
//    「0123456 50.00」→「xxx 50.00」、「2099-01-01 12:30」→「xxx 12:30」、「账户号码 00000 50.00」→「账户号码 xxx 50.00」。
//    退得回去才退；退不回去（① 号码是一串纯数字、② 每个 7 位以上的结尾都被挡）就整串照打（修正第 2 轮 N-1）：
//    「0312345678，24小时」→「xxx，24小时」、「012-345 6789,24小时」→「xxx,24小时」、「0123456789:5」→「xxx:5」、
//    「账户号码 00000,2笔」→「账户号码 xxx,2笔」。
// 先 ③④⑤（转账人、收款人的名字，在档尾）再 ① 后 ②。不是字串 → 空字串（不 throw）。
// 已知限制（用户 12-20 知道；修正第 1、2 轮补齐）：日期（例「2099-01-01」）连字号连起来 8 位会打码；前面不是 RM／MYR 的 7 位以上
// 没千分位数字（Apple Pay 外币 IDR 1500000、JPY 1500000）整个变 xxx；括号隔开的电话「(03) 1234 5678」只打掉 8 位那段；
// 点、斜线隔开的电话（012.345.6789、012/345/6789）原样存；U+2065（看不见字元表区段里的未分配码位）不算连接；
// 「账户号码」繁体、英文版、四个字中间夹空白或控制字元的 ① 打不到，跟号码之间夹控制字元、号码以全形「＋」开头、
// 或后面先接括号、#、「是」时，短账号也打不到（7 位以上照 ② 打）；NFKC 才变成数字的字（圈号数字、上标数字）打不到；
// 空格当千分位的金额（RM 1 234 567.89）没特别处理；打码后可能比原文长（超过 1000 字由 SQL 的 left 截掉）；
// 紧跟在 RM／MYR 后面（同一行）的那串数字一律当金额（「RM 0123456789」不打）；没有币别的金额，整数部分 7 位以上紧挨时
// 退不回去、整数部分照打（「0123456.012345」→「xxx.012345」、Apple Pay「IDR 1500000.50」→「IDR xxx.50」）；
// ① 的号码有英文字母时往回退到字母为止（「账户号码 FAKE50.00」→「账户号码 xxxE50.00」）；
// 账号以 RM／MYR＋数字开头时整串不打（「账户号码 RM12345678」原样）；账号中间夹「RM／MYR＋数字」时 ① 只打到 RM 前面，
// 后段 7 位以上才由 ② 打（「账户号码 123RM45678」→「账户号码 xxxRM45678」、「账户号码 123RM4567890」→「账户号码 xxxRMxxx」）；
// 号码中间有空白、连字号或换行，后面又紧接「. , ． ， : ：＋数字」时，结尾保护退得到中间（② 前面几段合计已有 7 位；① 不限长度），
// 就只打到那里、尾段原样留着——跟金额「0123456 50.00」→「xxx 50.00」的形状分不开（整段审核，接受不改）：
// 「请致电 +603-1234 5678，24小时服务」→「请致电 xxx 5678，24小时服务」、「账户号码 1234 5678 9012,2笔」→「账户号码 xxx 9012,2笔」、
// 「账户号码 01234」换行「56789,2笔」只打第一段；罕见的还有「RM 1 234 567 890.00」→「RM 1 xxx.00」、「Ref 123456 7.50」→「Ref xxx.50」；
// 连字号用 Pd，波浪号「〜」、破折号等夹在数字中间也会连起来打（宁可多打）；
// 打码后的样本不能原样重放（充话费句的客服热线、日期都变 xxx，以后拿样本用新程式重分，结果会跟当时不同）。
const TNG_SAMPLE_CONN = String.raw`(?:(?![\r\n])[\s\p{Cf}\p{Cc}\p{Pd}])`;
const TNG_SAMPLE_NL = String.raw`(?:\r\n|[\r\n])`;
const TNG_SAMPLE_SEP = String.raw`(?:(?![\r\n])[\s:：\p{Cf}])`;
const TNG_SAMPLE_LETTER = 'A-Za-zＡ-Ｚａ-ｚ';
const TNG_SAMPLE_CUR = '(?<![' + TNG_SAMPLE_LETTER + '])(?:[RrＲｒ][MmＭｍ]|[MmＭｍ][YyＹｙ][RrＲｒ])';
// 号码的一个字：数字或英文字母，但不能是「币别＋可有空白＋数字」的开头
const TNG_SAMPLE_ACC = String.raw`(?!` + TNG_SAMPLE_CUR + String.raw`\s*\p{Nd})[\p{Nd}` + TNG_SAMPLE_LETTER + ']';
const TNG_SAMPLE_ACC_RUN = TNG_SAMPLE_ACC + '(?:' + TNG_SAMPLE_CONN + '*' + TNG_SAMPLE_ACC + ')*';
const TNG_SAMPLE_END = String.raw`(?!\p{Nd}|[:：]\p{Nd}|[.,．，](?!\p{Nd}{7})\p{Nd})`;
const TNG_SAMPLE_ACCT_BODY = String.raw`\+?` + TNG_SAMPLE_ACC_RUN
  + String.raw`(?:(?<=\p{Nd})` + TNG_SAMPLE_CONN + '*' + TNG_SAMPLE_NL + TNG_SAMPLE_CONN + String.raw`*(?=\p{Nd})` + TNG_SAMPLE_ACC_RUN + ')?';
// ① 先照结尾保护往回退；退不回去（号码是一串纯数字，每个结尾都被挡）才走后备：整串照打（修正第 2 轮 N-1）
const TNG_SAMPLE_ACCT = new RegExp(
  String.raw`(账\p{Cf}*户\p{Cf}*号\p{Cf}*码` + TNG_SAMPLE_SEP + '*(?:' + TNG_SAMPLE_NL + TNG_SAMPLE_SEP + '*)?)'
  + '(?:' + TNG_SAMPLE_ACCT_BODY + TNG_SAMPLE_END + String.raw`|\+?\p{Nd}+)`,
  'gu');
const TNG_SAMPLE_START = String.raw`(?<!\p{Nd})(?<!` + TNG_SAMPLE_CUR + String.raw`[^\S\r\n]*)(?:(?<!\p{Nd}[.,．，])|(?=\+?\p{Nd}{7}))`;
const TNG_SAMPLE_PHONE_BODY = String.raw`\+?\p{Nd}(?:` + TNG_SAMPLE_CONN + String.raw`*\p{Nd}){6,}`;
// ② 同上：先照结尾保护往回退；退不回去（每个 7 位以上的结尾都被挡）才走后备：整段照打（修正第 2 轮 N-1）
const TNG_SAMPLE_PHONE = new RegExp(
  TNG_SAMPLE_START + '(?:' + TNG_SAMPLE_PHONE_BODY + TNG_SAMPLE_END + '|' + TNG_SAMPLE_PHONE_BODY + ')',
  'gu');

// ③ 转账人的名字（用户 2026-12-25）：有「已…转账…给您」→ 那句话前面的字全部换成 xxx（宁可多遮）。认得的、看不懂的（后面多了别的话）都遮得到；
// 吃原文，所以字中间可以夹空白、看不见的字（判断时会拿掉，换行等于空格，名字可能在上一行）。
// 没见过的写法遮不到：不是「已…转账…给您」的（例如「收到来自〈名字〉的转账」「〈名字〉向您转账」）、繁体、英文
const TNG_SAMPLE_GAP = String.raw`[\s\p{Cf}\p{Cc}]*`;
const TNG_SAMPLE_FROM = new RegExp(String.raw`[\s\S]+?(已[^。]{0,6}?转` + TNG_SAMPLE_GAP + '账[^。]{0,60}?[给至]' + TNG_SAMPLE_GAP + '[您你])', 'guy');   // y：对不到就停，不从下一个字重来（不然长的坏输入会很慢）
// ④ 收款人的名字（用户 2026-12-25）：「已…汇款／转账…到／给／至」后面的字换成 xxx，到「。」、「点击此处」或整则完为止（逗号、换行不停，名字里可能有）。
// 「给您」「到您的…」不是别人，不动；付款的店名不遮。宁可多遮：「汇款到账」的「账」、「…给您,请到〈别的字〉」、店名开头刚好是「转账给」的付款也会遮掉。
// 没见过的写法遮不到：名字在前面的（「已向〈名字〉汇款」）、用「予」的、繁体、英文
const TNG_SAMPLE_TO = new RegExp('(已[^。]{0,6}?(?:转' + TNG_SAMPLE_GAP + '账|汇' + TNG_SAMPLE_GAP + '款)[^。]{0,60}?[到给至]' + TNG_SAMPLE_GAP + ')'
  + String.raw`(?![\s\p{Cf}\p{Cc}您你])(?:(?!点击此处)[^。｡])+`, 'gu');
// ⑤ 「已收到…来自〈名字〉」的名字换成 xxx（第四批）：到「用于」「。」「点击此处」或整则完为止
const TNG_SAMPLE_BY = new RegExp('(已' + TNG_SAMPLE_GAP + '收' + TNG_SAMPLE_GAP + '到[^。]{0,60}?来' + TNG_SAMPLE_GAP + '自' + TNG_SAMPLE_GAP + ')'
  + String.raw`(?![\s\p{Cf}\p{Cc}])(?:(?!用于|点击此处)[^。｡])+`, 'gu');

export function tngSampleMask(s: string): string {
  if (typeof s !== 'string') return '';
  return s.replace(TNG_SAMPLE_FROM, 'xxx$1').replace(TNG_SAMPLE_TO, '$1xxx').replace(TNG_SAMPLE_BY, '$1xxx').replace(TNG_SAMPLE_ACCT, (_m, head: string) => head + 'xxx').replace(TNG_SAMPLE_PHONE, 'xxx');
}
