// AI 记账（v5.0）：App 自己认一句话里的金额、日期、名字，再找分类。全部是纯函数，不送出任何东西。
// 规则跟 Telegram bot 同一套精神（_shared/bot-extract.ts），多认日期和「一句两笔」。例子表在 tests/note-parse.test.js。
// 正则不能往回看（lookbehind）：旧 iPhone 当成语法错，整个 App 开不了。
import { MAX_MINOR } from './money.js';
import { isValidDateString, shiftDay } from './dates.js';
import { compareTx } from './stats.js';

export const NOTE_TEXT_MAX = 200;

const AMOUNT = /^([1-9]\d{0,2}(,\d{3})+|\d+)(\.\d{1,2})?$/; // 千分位开头要 1–9（同 money.js）
// 后面跟着这些、又没有小数点 → 是数量，不是钱。「2 块 12」的 2 是两块蛋糕
const UNIT = /^ ?(?:杯|个|個|份|人|件|盒|包|瓶|碗|张|張|次|天|点|點|分|岁|歲|周|月|年|号|號|日|楼|樓|层|層|位|条|條|只|支|片|粒|罐|桶|袋|本|台|双|雙|串|颗|顆|小时|小時|晚|夜|趟|箱|套|顿|頓|回|场|場|间|間|票|打|把|朵|头|頭|倍|折|盘|盤|块(?= ?\d)|塊(?= ?\d))/;
// 用量词的字开头、其实是别的词
const NOT_UNIT = /^ ?(?:打[油车車包]|回[家程]|晚[上餐饭飯安]|日[用本]|天[猫貓]|周末|头[发髮盔]|頭[髮盔]|串[烧燒])/;
// 旁边还有别的金额才当数量、月份（电话 6 月费 50、3 包子 6），单独写就是钱（25 月票、8 包子）
const MAYBE_UNIT = /^ ?(?:月[费費票饼餅底尾]|年[费費糕货貨]|包[子饭飯]|点心|點心)/;
const LATIN_UNIT = /^ ?(?:pcs?|pieces?|packs?|packets?|cups?|pax|ppl|x|am|pm|nights?|days?|weeks?|mths?|months?|yrs?|years?|tix|tickets?|persons?|people|bottles?|cans?|slices?|box|boxes|sets?|pairs?|plates?|bungkus|paket|keping|cawan|gelas|mangkuk|pinggan|biji|ketul|batang|helai|tin|botol|kotak|orang|kali|(?:hari|malam|minggu|bulan|tahun)(?! ?(?:ini|tadi|lepas|lalu)(?![a-z]))|ekor)(?![a-z])/i;
const MEASURE = /^ ?(?:kg|km|gb|ml|g|l|litres?|liters?|h|hrs?|hours?|mins?|minutes?|jam)(?![a-z])/i; // 重量、容量、小时：有小数点也不是钱
const NOT_MONEY = /^ ?(?:公斤|斤|公里|[个個]?小[时時]|%|％|[千万萬]|百(?![盛货貨]))|^k(?![a-z])/i; // 重量、小时、百分比；5 千、1.2 万、5k 不猜
const MONEY_AFTER = /^ ?(?:rm|myr|ringgit|令吉|块钱|块|塊|元)(?![a-z])/i;
const FOREIGN = /(?:^|[^a-z])(?:usd|sgd|rmb|cny|eur|gbp|jpy|thb|idr|twd|hkd|aud)(?![a-z])|[$€£¥￥฿₩]|美金|美元|新币|新元|人民币|日币|日元|日圆|泰铢|台币|港币|欧元|英镑|澳币|印尼盾|韩元|韩币/i;
const INCOME = /工资|薪水|薪资|花红|奖金|佣金|退款|退钱|收入|股息|分红|(?:^|[^a-z])(?:salary|gaji|bonus|refund|commission|cashback|dividend)(?![a-z])/i;
const SEPARATORS = /^[\s、，,;；+＋&和]+/;
// 上网、上班、上学…：前面是「晚」「早」时，「上」是这个词的，不是「晚上」
const UP = '上(?![网網班课課车車街学學香山楼樓货貨油药藥门門厕廁])';
const DAY_WORDS = new RegExp([
  `[今昨前](?:天|日(?!本(?!地)|用品))(?: ?(?:[早晚]${UP}|上午|中午(?![饭飯餐])|下午(?!茶)|半夜))?`, // 「昨天晚上 宵夜」整个拿走；下午茶、中午饭、日本、日用品是一个词
  '[今昨前](?=晚[餐饭飯])|今(?=早[餐饭飯])|昨(?=夜[宵市店班])', // 「昨晚餐」只拿走「昨」
  `(?:[今昨前]晚|今早)(?:${UP})?|昨夜`,
  "(?:today|yesterday|semalam)(?:['’]s)?(?![a-z])",
  '(?:(\\d{1,2}) ?月 ?)?(\\d{1,2}) ?(?:[号號]|日(?![用本]))(?![店线線楼樓馆館桌房仓倉套门門车車柜櫃机機电電码碼位]|餐(?!厅|廳))', // 7 号店、5 号餐不是日期（12 号 餐厅 是）
].join('|'), 'gi');
const BACK = { 今: 0, t: 0, 昨: 1, y: 1, s: 1, 前: 2 }; // 说法的第一个字 → 几天前

const halfWidth = (s) => s.replace(/[０-９．，]/g, (c) => (c === '．' ? '.' : c === '，' ? ',' : String.fromCharCode(c.charCodeAt(0) - 0xff10 + 48)));
const hasName = (s) => /\p{L}/u.test(s);

/** 真的有那一天才回 'YYYY-MM-DD'，不然 null。 */
function dayOf(y, m, d) {
  const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isValidDateString(s) ? s : null;
}

/** 只写几号＝最近一次的那天；写了月份、还没到＝去年。没有那一天 → null。 */
function pastDay(month, d, today) {
  const [ty, tm] = today.split('-').map(Number);
  if (month !== null) {
    const day = dayOf(ty, month, d);
    return day !== null && day <= today ? day : dayOf(ty - 1, month, d);
  }
  for (let back = 0; back < 3; back += 1) { // 31 号最多隔两个月就有
    const day = dayOf(tm - back < 1 ? ty - 1 : ty, ((tm - back + 11) % 12) + 1, d);
    if (day !== null && day <= today) return day;
  }
  return null;
}

/** 句子里的日期说法：[{ start, end, day, word }]，先到先列。word：单独拿出来也认得的说法。 */
function findDays(s, today) {
  const out = [];
  for (const m of s.matchAll(DAY_WORDS)) {
    const before = s.slice(0, m.index);
    if (/^\d/.test(m[0]) && /[\d.]$/.test(before)) continue; // 数字中间开始的不算
    if (/^[a-z]/i.test(m[0]) && /[a-z]$/i.test(before)) continue; // usatoday
    if (m[0][0] === '前' && /[之以目睡婚年节節提先天]$/.test(before)) continue; // 之前晚餐、睡前晚霜、提前晚餐、三天前晚餐
    const back = BACK[m[0][0].toLowerCase()];
    const day = back !== undefined ? shiftDay(today, -back) : pastDay(m[1] ? Number(m[1]) : null, Number(m[2]), today);
    if (day !== null) out.push({ start: m.index, end: m.index + m[0].length, day, word: m[0].length === 1 ? `${m[0]}天` : m[0] });
  }
  return out;
}

/** 句子里像钱的数字：[{ start, end, minor, marked }]。marked＝有小数点，或旁边写着 RM、块。days 里的数字不算。 */
function findAmounts(s, days) {
  const out = [];
  for (const m of s.matchAll(/[0-9.,]+/g)) {
    let start = m.index;
    let end = start + m[0].length;
    while (start < end && /[.,]/.test(s[start])) start += 1;
    while (end > start && /[.,]/.test(s[end - 1])) end -= 1;
    if (days.some((d) => start < d.end && end > d.start)) continue;
    const num = s.slice(start, end);
    if (!AMOUNT.test(num)) continue;
    const before = s.slice(0, start);
    const after = s.slice(end);
    const rm = before.match(/(?:^|[^a-z])((?:rm|myr) ?)$/i);
    if (!rm && /[a-z]$/i.test(before)) continue; // ron95
    if (/[第#] ?$|[/:]$/.test(before) || /[a-z\d]-$/i.test(before)) continue; // 第 3、12/8、7-11
    if (/^[/:]\d/.test(after) || /^-[a-z\d]/i.test(after)) continue;
    if (NOT_MONEY.test(after)) continue;
    const money = after.match(MONEY_AFTER);
    const whole = !num.includes('.'); // 有小数点的不当数量（6.9 点心、6.9 x 2）
    const maybe = whole && MAYBE_UNIT.test(after);
    if (!rm && !(money && !UNIT.test(after))) {
      if (MEASURE.test(after)) continue;
      if (whole && (LATIN_UNIT.test(after) || /\.\d+ x $/i.test(before))) continue;
      if (whole && !maybe && UNIT.test(after) && !NOT_UNIT.test(after)) continue;
      if (/^[a-z]/i.test(after)) continue; // 7eleven
    }
    if (num === '99' && /99 ?speed ?mart|speed ?mart ?99/i.test(s.slice(Math.max(0, start - 11), end + 11))) continue; // 店名
    const [int, frac = ''] = num.replace(/,/g, '').split('.');
    const minor = int.length > 10 ? Infinity : Number(int) * 100 + Number(frac.padEnd(2, '0'));
    if (minor === 0) continue;
    out.push({
      start: rm ? start - rm[1].length : start,
      end: money ? end + money[0].length : end,
      minor,
      marked: !!rm || !!money || !whole || minor === Infinity, // 大到不合理：说太大，不改记旁边那个
      // 卡号后 4 位、年份：旁边还有别的金额时才不算
      weak: !rm && !money && (maybe || (/^\d{4}$/.test(num) && /(?:卡|尾号|尾號|card) ?$/i.test(before)) || /^20[2-3]\d$/.test(num)),
    });
  }
  const strong = out.filter((x) => !x.weak);
  return strong.length ? strong : out;
}

/** 拿掉这几段，各换成一个空格。 */
const without = (s, spans) => [...spans].sort((a, b) => b.start - a.start)
  .reduce((r, p) => `${r.slice(0, p.start)} ${r.slice(p.end)}`, s);

/** 备注：空白整理好，开头的 = + - @ 去掉（防 CSV 公式），最前面那个字全小写英文就第一个字母变大写。 */
function tidyNote(s) {
  let r = s.replace(/\s+/g, ' ').trim();
  while (/^[=+\-@、，,;；＋&]/.test(r)) r = r.slice(1).trim();
  r = r.replace(/[\s、，,;；+＋&]+$/, '');
  return r.replace(/^[a-z]+(?![A-Za-z])/, (w) => w[0].toUpperCase() + w.slice(1));
}

/**
 * 认一句话。today＝今天；day＝首页亮着的那天（没有就 null）。
 * 回 { kind, amountMinor, occurredOn, note, text, rest }：text＝被记的那一段（问 AI、比关键词用），rest＝第二笔，留在输入条；
 * 或 { fail: 'amount' | 'foreign' | 'big' }。
 */
export function parseNote(text, { today, day = null }) {
  const s = halfWidth(String(text)).replace(/\s/g, ' ').replace(/[\p{Cc}\p{Cs}]/gu, '').replace(/ +/g, ' ').trim()
    .replace(/(\d+) ?[块塊] ?(\d)(?![\d.])/g, '$1.$2'); // 6 块 9
  const days = findDays(s, today);
  const amounts = findAmounts(s, days);
  if (!amounts.length) return { fail: 'amount' };
  if (FOREIGN.test(s)) return { fail: 'foreign' };

  let pick = amounts[0];
  let part = s;
  let rest = '';
  if (amounts.length > 1) {
    // 两边除了金额、日期都还有名字，才是两笔；不然是一笔，取有小数点或 RM 的那个、都没有取最后一个
    const bare = (x) => { const ds = findDays(x, today); return without(x, [...ds, ...findAmounts(x, ds)]); };
    const cut = hasName(bare(s.slice(0, pick.start))) ? pick.end : amounts[1].start;
    const left = s.slice(cut).replace(SEPARATORS, '');
    if (hasName(bare(left)) && hasName(bare(s.slice(0, cut)))) {
      part = s.slice(0, cut);
      rest = left;
    } else {
      const marked = amounts.filter((x) => x.marked);
      const from = marked.length ? marked : amounts;
      pick = from[from.length - 1];
    }
  }
  if (pick.minor > MAX_MINOR) return { fail: 'big' };

  const own = days.filter((d) => d.end <= part.length);
  // 第一句有日期、剩下那句没有 → 日期一起带着
  if (rest && own.length && !findDays(rest, today).length) rest = `${own[0].word} ${rest}`;
  return {
    kind: INCOME.test(part) ? 'income' : 'expense',
    amountMinor: pick.minor,
    occurredOn: own.length ? own[0].day : (day ?? today),
    note: tidyNote(without(part, [pick, ...own.slice(0, 1)])),
    text: part.trim(),
    rest: rest.trim(),
  };
}

// ---------- 找分类 ----------
// 下面三个跟 supabase/functions/_shared/bot-keywords.ts 的 botKeywordHits 一样，要改两边一起改（测试用同一批输入比对）
const WORD = /[a-z0-9]/;
const DIGIT = /[0-9]/;
function sameWordGoesOn(src, at, step, edge) {
  const c = src[at];
  if (c === undefined) return false;
  if (WORD.test(c)) return true;
  if (DIGIT.test(edge) && (c === '.' || c === ',')) {
    const d = src[at + step];
    return d !== undefined && DIGIT.test(d);
  }
  return false;
}
const plain = (x) => x.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();

/** src 里有没有这个关键词：不分大小写；英文、数字那一端要整个词，中文包含就算。 */
export function keywordHits(src, keyword) {
  const s = plain(src);
  const kw = plain(keyword).trim();
  if (kw === '') return false;
  const first = kw[0];
  const last = kw[kw.length - 1];
  for (let i = s.indexOf(kw); i >= 0; i = s.indexOf(kw, i + 1)) {
    if (WORD.test(first) && sameWordGoesOn(s, i - 1, -1, first)) continue;
    if (WORD.test(last) && sameWordGoesOn(s, i + kw.length, 1, last)) continue;
    return true;
  }
  return false;
}

// 以前记在这些底下的不能照抄：自动记的不是他选的，「其他」等于没认出来
export const AUTO_CATS = ['auto_tng', 'auto_applepay'];
export const NOT_A_CHOICE = [...AUTO_CATS, 'other', 'other_income'];

/**
 * 不问 AI 就知道的分类：先看他自己设的关键词（长的赢，一样长照字串顺序），再看备注一样的最近一笔。都没有 → null。
 * keywords＝store.keywords()；cats＝还在用的分类；txs＝账目。
 */
export function localCategory({ kind, text, note }, { keywords, cats, txs }) {
  const usable = (id) => cats.some((c) => c.id === id && c.kind === kind);
  const len = (k) => [...k.keyword].length;
  const hit = keywords.filter((k) => usable(k.category_id) && keywordHits(text, k.keyword))
    .sort((a, b) => len(b) - len(a) || (a.keyword < b.keyword ? -1 : 1))[0];
  if (hit) return hit.category_id;
  const name = plain(note).trim();
  if (name === '') return null;
  const same = txs.filter((t) => !t.deleted && t.kind === kind && usable(t.category_id)
    && !NOT_A_CHOICE.includes(t.category_id) && plain(t.note).trim() === name).sort(compareTx)[0];
  return same ? same.category_id : null;
}

/** 认不出时放哪：「其他」（收入＝「其他收入」）在就用，不在用第一个，都没有照用（跟 bot 一样）。 */
export function fallbackCategory(cats, kind) {
  const other = kind === 'income' ? 'other_income' : 'other';
  const mine = cats.filter((c) => c.kind === kind);
  return mine.length === 0 || mine.some((c) => c.id === other) ? other : mine[0].id;
}

/** 同一天、同收支、同金额已经有别的一笔。 */
export function sameDayTwin(tx, txs) {
  return txs.some((t) => t.id !== tx.id && !t.deleted && t.kind === tx.kind
    && t.occurred_on === tx.occurred_on && t.amount_minor === tx.amount_minor);
}
