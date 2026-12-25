// Apple Pay（钱包 App）通知怎么拆（第一批 Task 2，设计 §5.4）：纯函数、没有 I/O、不 throw。
// 还没看过真的钱包通知（设计 §10）：只有「卡名、店名、金额」三行这一种排法直接记（审核 I-6），其他有马币金额的一律先问。
// 判断顺序：找整行金额（没有才看行内金额）→ 退款 → 三行直接记（前两行要像名字、不能有被拒／失败字眼）
// → 有马币金额就先问 → 只有外币 → 找到的马币金额全是 0、拿掉后没有别的像钱的数字（没有，Task 4b）→ 有像钱的数字（看不懂）→ 没有。
// 打包规则：这个档不能 import 别档；顶层名字一律 wp／Wp／WP_ 开头（打包后跟别的 _shared 档同一个档）。
// 原始码里不写跳脱字元、也不放看不见的字元：特殊字元用 String.fromCodePoint 组，或用 \p{…} 类别。

// 快捷指令送来的原文：标题（卡名）、副标题（店名）、正文（金额）；ti、st 可有可无、不一定是字串
export type WpFields = { ti?: unknown; st?: unknown; t: string };
export type WpResult =
  | { type: 'pay'; amountMinor: number; merchant: string; card: string }
  | { type: 'unsure'; amountMinor: number; merchant: string }
  | { type: 'refund'; amountMinor: number }
  | { type: 'foreign'; amountText: string }
  | { type: 'unclear' }   // 没认出马币金额、但有带两位小数的数字
  | { type: 'none' };

// 找到的马币金额：第几行、仙数（0 或超过上限是 null＝当没有这个金额）、有没有负号、是不是整行金额、
// 原值是不是正好 0（wpMinor 对 0 与超上限都回 null，分不出来；Task 4b）、在那一行的哪一段（start–end，拿掉 0 元金额用）
type WpAmt = { line: number; minor: number | null; neg: boolean; whole: boolean; zero: boolean; start: number; end: number };

const WP_MAX_MINOR = 9999999999;   // 同资料库的金额上限（仙），同 tng-parse.ts 的 TNG_MAX_MINOR
const WP_SAMPLE_MAX = 1000;        // 试用期样本：UTF-16 单位（资料库 auto_samples.text 是 char_length ≤ 1000，这样一定不超过）

// 看不见的字元，跟 tng-parse.ts 的 TNG_INVISIBLE 同一组：U+00AD 软连字号、U+200B–U+200C、U+200E–U+200F、
// U+202A–U+202E、U+2060–U+2069、U+FEFF（保留 U+200D：表情符号组合要用）。
// 用码位表组出来；测试拿全部码位跟 tngNormalize 比，两份要一直同步。
const WP_INVISIBLE = new RegExp('[' + [
  [0x00ad, 0x00ad], [0x200b, 0x200c], [0x200e, 0x200f], [0x202a, 0x202e], [0x2060, 0x2069], [0xfeff, 0xfeff],
].map(([a, b]) => String.fromCodePoint(a) + '-' + String.fromCodePoint(b)).join('') + ']', 'g');

// 换行：\r\n、\n、单独的 \r、U+2028（\p{Zl} 只有这一个字）、U+2029（\p{Zp} 只有这一个字）
const WP_LINE_BREAK = /\r\n|[\n\r\p{Zl}\p{Zp}]/u;

// 金额（同 tng-parse.ts 的 TNG_AMT）：千分位（1,234.50）或一般数字（1234.50），最多两位小数
const WP_AMT = String.raw`(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`;
// 负号：-（全形「－」正规化后也是它）或 U+2212 减号
const WP_MINUS = '[-' + String.fromCodePoint(0x2212) + ']';
// 整行金额：整行只有「MYR 或 RM＋金额」；MYR／RM 不分大小写、空格可有可无；
// 负号可在最前面或金额前面（＝退款），负号后的空格也可有可无（整行就只有金额，不会是分隔线）
const WP_WHOLE = new RegExp(String.raw`^(?:(${WP_MINUS})\s?)?(?:MYR|RM)\s?(?:(${WP_MINUS})\s?)?${WP_AMT}$`, 'i');
// 行内金额：任何位置的「MYR 或 RM＋金额」；前面不能接英文字母（FIRM 5 不算）；金额后面不能再接数字或「.／, 加数字」。
// MYR／RM 前面的负号要紧贴（「FAKE SHELL - MYR 43.15」的「 - 」是分隔，不算负号）
const WP_INLINE = new RegExp(
  String.raw`(?<![A-Za-z])(${WP_MINUS})?(?:MYR|RM)\s?(?:(${WP_MINUS})\s?)?${WP_AMT}(?!\d|[.,]\d)`, 'gi');
// 外币：整行是「三个大写英文字母＋带两位小数的金额」，不是 MYR（UOB 1234 这种没有小数的不算）
const WP_FOREIGN = /^(?!MYR)[A-Z]{3}\s?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/;
// 像钱的数字：带两位小数的数字（43.15 MYR、行内的 USD 5.00、句尾「43.15.」、千分位 1,234.50）。
// 审核修正 4：前面不能是数字或「数字＋点」、后面不能是数字或「点＋数字」→ 用点分隔的日期（31.12.2026、13.12.26）不算
const WP_MONEYISH = /(?<!\d|\d\.)\d+\.\d{2}(?!\d|\.\d)/;
// 逗号当小数点也算像钱（审核修正 5：MYR 43,15、MYR 1.234,50）；前后不能接数字或逗号 → 千分位整数（1,000、1,234）不算
const WP_MONEYISH_COMMA = /(?<![\d,])\d+,\d{2}(?![\d,])/;
// 退款字眼（小写、包含就算：refunded 也算）
const WP_REFUND_WORDS: readonly string[] = ['refund', '退款', 'bayaran balik', 'reversal'];
// 被拒／失败字眼（审核修正 3，主控定的字表）：小写、包含就算（英文也不要整个词：TXNDECLINED 也算）；
// 有这些字的不直接记、改先问（退款判断照旧排在前面）。decline 已涵盖 declined。
// Task 3 审核修正（主控加）：取消、余额不足也算；不加 void（包含就算，会撞 avoid）
// Task 4 审核修正（审核 M-3，主控定）：取消再加词根 cancel、batal（包含就算：cancellation、pembatalan 也算）；原有的字照留
const WP_DECLINE_WORDS: readonly string[] = [
  'decline', 'rejected', 'denied', 'failed', 'unsuccessful', 'ditolak', 'gagal', 'tidak berjaya',
  '拒绝', '拒絕', '被拒', '失败', '失敗', '未成功', '不成功',
  '取消', 'cancelled', 'canceled', 'dibatalkan', '余额不足', '餘額不足', 'insufficient',
  'cancel', 'batal',
];
// 店名后面的地点（小轮 A2）：真通知的店名常是「店名, 州名 城市」。只认中文州名（英文、马来文没有样本，不拆）：
// 「州名＋州」后面可再接城市，州跟城市中间有没有空格都算；吉隆坡、布城、纳闽不带「州」、可接「联邦直辖区」，
// 后面还有字一定要先隔空格（「吉隆坡茶餐室」是店名）。取舍：「彭亨州立…」这种店名会被当成地点（字不会丢，只是换到备注后面）
const WP_PLACE = new RegExp('^(?:'
  + '(?:柔佛|吉打|吉兰丹|马六甲|森美兰|彭亨|槟城|槟|霹雳|玻璃市|雪兰莪|登嘉楼|沙巴|砂拉越|砂劳越)州(?: ?[^,]{1,40})?'
  + '|(?:吉隆坡|布城|纳闽)(?:联邦直辖区)?(?: [^,]{1,40})?'
  + ')$', 'u');
// 油站名（小轮 A3，用户 12-21 定的五家）：整个词才算（SEASHELL、SHELLOUT 不算）、不分大小写；
// 名字中间的空格不管（用户 12-21：「BH PETROL」「Bhpetrol」也算），前后照旧不能接英文字母、数字
const WP_FUEL = new RegExp('(?<![a-z0-9])(?:'
  + ['shell', 'petronas', 'petron', 'caltex', 'bhpetrol', 'bhp'].map((w) => [...w].join(String.raw`\s*`)).join('|')
  + ')(?![a-z0-9])', 'i');
const WP_FUEL_HOLD_MINOR = 20000;   // 油站加油前先扣的金额（仙）：RM 200.00
const WP_TAIL_COMMA = /[ ,]+$/;   // 结尾的逗号与空格（正规化后全形逗号已变半形、各种空白已变半形空格）
// 任何字母（各种文字都算；名字要有字母才像名字）
const WP_LETTER = /\p{L}/u;
// 样本要拿掉的：NUL 与落单的代理字元（Postgres 存不了）。同一次比对：夹着 NUL 的高、低代理照原文算落单，一起拿掉
const WP_SAMPLE_BAD = /[\x00\p{Cs}]/gu;

// 正规化：跟 tng-parse.ts 的 tngNormalize 同样步骤（这个档不能 import，所以复制一份；改一边要改另一边）
export function wpNormalize(s: string): string {
  if (typeof s !== 'string') return '';
  return s
    .replace(WP_INVISIBLE, '')
    .replace(/\s/g, ' ')
    .replace(/[\p{Cc}\p{Cs}]/gu, '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();
}

// 标题、副标题、正文依序；各自先拆行再正规化（正规化会把换行变空格，所以一定先拆），丢空行；不是字串的栏位当没有
export function wpLines(f: WpFields): string[] {
  const out: string[] = [];
  for (const v of [f?.ti, f?.st, f?.t]) {
    if (typeof v !== 'string') continue;
    for (const part of v.split(WP_LINE_BREAK)) {
      const line = wpNormalize(part);
      if (line !== '') out.push(line);
    }
  }
  return out;
}

// 去重 hash 用：所有行正规化后用换行接起来
export function wpDedupeText(f: WpFields): string {
  return wpLines(f).join('\n');
}

// 试用期样本：「标题：…／副标题：…／正文：…」三段（没带、不是字串的写空的）；原文不正规化，
// 只拿掉 NUL 与落单的代理字元；截到 1000 个 UTF-16 单位，按整个字元截（不切开表情符号）
export function wpSampleText(f: WpFields): string {
  const raw = `标题：${wpText(f?.ti)}\n副标题：${wpText(f?.st)}\n正文：${wpText(f?.t)}`.replace(WP_SAMPLE_BAD, '');
  let out = '';
  for (const ch of raw) {
    if (out.length + ch.length > WP_SAMPLE_MAX) break;
    out += ch;
  }
  return out;
}

function wpText(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

// 金额字串 → 仙；0 或超过上限回 null（同 tng-parse.ts 的 tngMinor）
function wpMinor(tok: string): number | null {
  const [intPart, frac = ''] = tok.replace(/,/g, '').split('.');
  const minor = Number(intPart) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isFinite(minor) && minor >= 1 && minor <= WP_MAX_MINOR ? minor : null;
}

// 金额字串的原值是不是正好 0（0、0.00、0,000.00 都算）
function wpIsZero(tok: string): boolean {
  return Number(tok.replace(/,/g, '')) === 0;
}

// 找马币金额：有整行金额时只认整行金额（别行里的「RM2.60」是店名的字，审核 I-2）；没有整行金额才看行内金额。
// 不合格的金额（0、超过上限）也收进来：那一行还是金额行（不会被当店名、也占「刚好 1 个金额」的名额），只是金额不拿来用。
function wpAmounts(lines: string[]): WpAmt[] {
  const whole: WpAmt[] = [];
  lines.forEach((line, i) => {
    const m = line.match(WP_WHOLE);
    if (m) {
      whole.push({
        line: i, minor: wpMinor(m[3]), neg: m[1] !== undefined || m[2] !== undefined, whole: true,
        zero: wpIsZero(m[3]), start: 0, end: line.length,
      });
    }
  });
  if (whole.length > 0) return whole;
  return wpInlineAmounts(lines);
}

// 找行内马币金额；skip 里的行不看（整行金额那几行，免得同一个金额算两次）
function wpInlineAmounts(lines: string[], skip: ReadonlySet<number> = new Set()): WpAmt[] {
  const inline: WpAmt[] = [];
  lines.forEach((line, i) => {
    if (skip.has(i)) return;
    for (const m of line.matchAll(WP_INLINE)) {
      const start = m.index ?? 0;
      inline.push({
        line: i, minor: wpMinor(m[3]), neg: m[1] !== undefined || m[2] !== undefined, whole: false,
        zero: wpIsZero(m[3]), start, end: start + m[0].length,
      });
    }
  });
  return inline;
}

// 有没有像钱的数字（带两位小数；点或逗号当小数点）
function wpMoneyish(line: string): boolean {
  return WP_MONEYISH.test(line) || WP_MONEYISH_COMMA.test(line);
}

// 把找到的金额本身从各行拿掉（整行金额＝整行拿掉；行内金额只拿掉那一段，换成空格免得前后的字黏在一起）
function wpWithoutAmounts(lines: string[], found: WpAmt[]): string[] {
  return lines.map((line, i) => {
    const mine = found.filter((a) => a.line === i).sort((a, b) => b.start - a.start);   // 从后面拿，前面的位置才不会跑掉
    let out = line;
    for (const a of mine) out = out.slice(0, a.start) + ' ' + out.slice(a.end);
    return out;
  });
}

// 像不像名字（卡名、店名）：整行是外币金额、或整行没有任何字母（12345、1234）→ 不像（审核修正 2）
function wpNameLike(line: string): boolean {
  return !WP_FOREIGN.test(line) && WP_LETTER.test(line);
}

// 先问时猜店名：第 2 行起、不是金额行（整行金额，或行内金额所在的那一行）、而且像名字的行，刚好一行才当店名，不然空的。
// 第 1 行不猜（三行排法里它是卡名；排法对不上时不冒险把卡名当店名）。
function wpGuessMerchant(lines: string[], found: WpAmt[]): string {
  const amountLines = new Set(found.map((a) => a.line));
  const rest = lines.filter((line, i) => i > 0 && !amountLines.has(i) && wpNameLike(line));
  return rest.length === 1 ? rest[0] : '';
}

// 店名拆成「店名」与「地点」（小轮 A2）：最后一个逗号后面整段像地点（WP_PLACE）、前面有字母才拆；
// 认不出 → 整句当店名、地点空的。店名最后多出来的逗号（半形、全形，一个或几个）拿掉，「.」照留（用户 12-21；拆不拆得出地点都一样）。
// wpParse 照旧回整行店名，要不要拆由呼叫端决定
export function wpSplitPlace(merchant: string): { name: string; place: string } {
  const s = wpNormalize(merchant).replace(WP_TAIL_COMMA, '');
  const at = s.lastIndexOf(',');
  const name = s.slice(0, Math.max(at, 0)).replace(WP_TAIL_COMMA, '');
  const place = s.slice(at + 1).trim();
  return WP_LETTER.test(name) && WP_PLACE.test(place) ? { name, place } : { name: s, place: '' };
}

// 像不像油站加油前先扣的那笔（小轮 A3）：店名有油站名、金额刚好 RM 200.00。
// 店名要给拆掉地点的（wpSplitPlace 的 name），免得地点里的字误中。真的刚好加了 RM 200.00 也会是 true（讯息只说「可能」）
export function wpFuelHold(name: string, amountMinor: number): boolean {
  return amountMinor === WP_FUEL_HOLD_MINOR && WP_FUEL.test(name);
}

// 先问的（unsure）为什么问，只给 App 写小字用：'declined'＝有被拒、失败的字；'card'＝三行排法对、但卡名或店名那行是外币或没有字母；
// 其他、或根本不是先问的 → null
export function wpUnsureWhy(f: WpFields): 'declined' | 'card' | null {
  if (wpParse(f).type !== 'unsure') return null;
  const lines = wpLines(f);
  const lower = lines.join('\n').toLowerCase();
  if (WP_DECLINE_WORDS.some((w) => lower.includes(w))) return 'declined';
  const found = wpAmounts(lines);
  return lines.length === 3 && found.length === 1 && found[0].whole && found[0].line === 2 ? 'card' : null;
}

export function wpParse(f: WpFields): WpResult {
  const lines = wpLines(f);
  const found = wpAmounts(lines);
  const ok = found.filter((a) => a.minor !== null);   // 0、超过上限 → 当没有这个金额
  if (ok.length > 0) {
    // 金额：有整行金额就用第一行整行金额，否则第一个行内金额
    const amountMinor = ok[0].minor as number;
    // 退款：用到的金额有负号，或任何一行有退款字眼 → 不记、发提醒。
    // 退款金额取第一个带负号的合格金额；没有带负号的（靠字眼判退款）才取第一个金额（审核修正 6）
    const lower = lines.join('\n').toLowerCase();
    const negAmt = ok.find((a) => a.neg);
    if (negAmt !== undefined) return { type: 'refund', amountMinor: negAmt.minor as number };
    if (WP_REFUND_WORDS.some((w) => lower.includes(w))) return { type: 'refund', amountMinor };
    // 直接记：刚好 3 行、刚好 1 个金额、它是第 3 行的整行金额，而且第 1、2 行都像名字、没有被拒／失败字眼
    // → 第 1 行＝卡名、第 2 行＝店名（整行照留）。标题没送、正文自己有 3 行也一样
    const declined = WP_DECLINE_WORDS.some((w) => lower.includes(w));
    if (!declined && lines.length === 3 && found.length === 1 && found[0].whole && found[0].line === 2
      && wpNameLike(lines[0]) && wpNameLike(lines[1])) {
      return { type: 'pay', amountMinor, merchant: lines[1], card: lines[0] };
    }
    // 有马币金额、但排法对不上（金额不是自己一行、找不到店名、顺序不同、多出几行、两行整行金额、
    // 前两行不像名字、有被拒／失败字眼…）→ 先问
    return { type: 'unsure', amountMinor, merchant: wpGuessMerchant(lines, found) };
  }
  // 没有合格的马币金额：只有外币整行 → 外币（照旧排第一）；
  // 所有马币金额（MYR 0.00、RM0、-MYR 0.00；整行、行内都算：有整行金额时，别行的行内金额也一起算，审核 4b M-2、M-3）
  // 每一个都正好是 0，而且把这些 0 元金额本身拿掉之后别的地方再没有像钱的数字 → 默默略过
  // （加卡验证那种 0 元通知；用户 12-14 答第 12 题「0.00 的直接静静略过，不用提醒」，Task 4b）；只要有一个不是 0 → 不略过：
  // 有整行金额、而别行的行内马币金额有一个不是 0（没写小数、超上限也算）→ 看不懂（审核 5b M-1，主控定：有一个不是 0 就提醒）；
  // 有带两位小数的数字（点或逗号当小数点；含 0＋超上限、只有超上限）→ 看不懂（不能默默漏掉认不出的真付款，审核 I-3）；
  // 完全没有像钱的数字（卡片加好了、票券、只有超上限又没写小数…）→ 默默略过（照旧）
  const foreignLine = lines.find((l) => WP_FOREIGN.test(l));
  if (foreignLine !== undefined) return { type: 'foreign', amountText: foreignLine };
  const extra = found.length > 0 && found[0].whole ? wpInlineAmounts(lines, new Set(found.map((a) => a.line))) : [];
  const allMyr = found.concat(extra);
  if (allMyr.length > 0 && allMyr.every((a) => a.zero) && !wpWithoutAmounts(lines, allMyr).some(wpMoneyish)) return { type: 'none' };
  if (extra.some((a) => !a.zero)) return { type: 'unclear' };
  if (lines.some(wpMoneyish)) return { type: 'unclear' };
  return { type: 'none' };
}
