// AI 记账（v5.0）：App 自己认一句话里的金额、日期、名字，再找分类。全部是纯函数，不送出任何东西。
// 例子表在 tests/note-parse.test.js。
// 正则不能往回看（lookbehind）：旧 iPhone 当成语法错，整个 App 开不了。
import { MAX_MINOR } from './money.js';
import { isValidDateString, shiftDay } from './dates.js';
import { compareTx } from './stats.js';
import { WORDS, LAST_CHAR } from './note-words.js';

export const NOTE_TEXT_MAX = 200;
export const NOTES_MAX = 10; // 一句最多记几笔

const AMOUNT = /^([1-9]\d{0,2}([,，]\d{3})+|\d+)(\.\d{1,2})?$/; // 千分位开头要 1–9（同 money.js）
// 后面跟着这些、又没有小数点 → 是数量，不是钱。「2 块 12」的 2 是两块蛋糕
const UNIT = /^ ?(?:杯|个|個|份|人|件|盒|包|瓶|碗|张|張|次|天|点|點|分|岁|歲|周|月|年|号|號|日|楼|樓|层|層|位|条|條|只|支|片|粒|罐|桶|袋|本|台|双|雙|串|颗|顆|小时|小時|晚|夜|趟|箱|套|顿|頓|回|场|場|间|間|票|打|把|朵|头|頭|倍|折|盘|盤|块(?= ?\d)|塊(?= ?\d)|期(?![末中间間货貨刊权權待]))/;
// 用量词的字开头、其实是别的词
const NOT_UNIT = /^ ?(?:打[油车車包]|回[家程]|晚[上餐饭飯安]|日[用本]|天[猫貓]|周末|头[发髮盔期款]|頭[髮盔期款]|串[烧燒]|分(?: ?\d+ ?)?期(?![末中]))/;
// 旁边还有别的金额才当数量、月份（电话 6 月费 50、3 包子 6），单独写就是钱（25 月票、8 包子）
const MAYBE_UNIT = /^ ?(?:月[费費票饼餅底尾]|年[费費糕货貨]|包[子饭飯]|点心|點心)/;
const LATIN_UNIT = /^ ?(?:pcs?|pieces?|packs?|packets?|cups?|pax|ppl|x|am|pm|nights?|days?|weeks?|mths?|months?|yrs?|years?|tix|tickets?|persons?|people|bottles?|cans?|slices?|box|boxes|sets?|pairs?|plates?|bungkus|paket|keping|cawan|gelas|mangkuk|pinggan|biji|ketul|batang|helai|tin|botol|kotak|orang|kali|(?:hari|malam|minggu|bulan|tahun)(?! ?(?:ini|tadi|lepas|lalu)(?![a-z]))|ekor)(?![a-z])/i;
const MEASURE = /^ ?(?:kg|km|gb|ml|g|l|litres?|liters?|h|hrs?|hours?|mins?|minutes?|jam)(?![a-z])/i; // 重量、容量、小时：有小数点也不是钱
const NOT_MONEY = /^ ?(?:公斤|斤|公里|[个個]?小[时時]|%|％|[千万萬]|百(?![盛货貨]))|^k(?![a-z])/i; // 重量、小时、百分比；5 千、1.2 万、5k 不猜
const MONEY_AFTER = /^ ?(?:rm|myr|ringgit|令吉|块钱|块|塊|元)(?![a-z])/i;
const FOREIGN = /(?:^|[^a-z])(?:usd|sgd|rmb|cny|eur|gbp|jpy|thb|idr|twd|hkd|aud)(?![a-z])|[$€£¥￥฿₩]|美金|美元|新币|新元|人民币|日币|日元|日圆|泰铢|台币|港币|欧元|英镑|澳币|印尼盾|韩元|韩币/i;
const INCOME = /工资|薪水|薪资|花红|奖金|佣金|退款|退钱|收入|股息|分红|(?:^|[^a-z])(?:salary|gaji|bonus|refund|commission|cashback|dividend)(?![a-z])/i;
const SEPARATORS = /^(?:[\s、，,;；。.+＋&/]|和(?![牛平谐諧服]))+/;
const TIME_OF_DAY = /^(?:早上|上午|中午|下午|晚上|傍晚|半夜)/;
const LUMP = /^\d+(?: ?(?:块钱|块|塊|元))? ?(?:(?:分(?: ?\d+ ?)?| \d+ ?分?)期|首付|[头頭][期款]|定金|[订訂]金)/; // 逗号右边是这些：一定是一笔大的
// 分期的说明（v6.1）：总数、分 12 期、每月 200。次序可以换，中间只能有空格、标点
const TERM = '(?:分期|(?:分 ?)?\\d{1,3} ?分?期)(?![末中])';
const EACH = '(?:每[个個]?月|[每一]期|一[个個]月) ?[还還付供]? ?$';
const TERM_EACH = new RegExp(`^([^、;；。,，]*?)(?:[ ,，、;；。]*${TERM})+[ ,，、;；。]*${EACH}`); // 2400【手机】分 12 期 每月 200：中间的名字另外看
const ONLY_EACH = new RegExp(`^[ ,，、;；。]*${EACH}`);
const TERM_NEXT = new RegExp(`^[ ,，、;；。]*${TERM}`);
const TERM_FIRST = new RegExp(`${TERM}[^、;；。,，]*$`);
const AND = /(?:^| )(?:and|then)(?= )|还有|還有|然后|然後/gi;
// 名字前后的虚字（v6.0）。拿不准就留着：「去、过、在」后面要是空格或英文（过路费、在家吃饭不动），「我」后面还要接虚字
const LEAD = [
  /^(?:刚刚|刚才|剛剛|剛才|然后|然後|还有|還有)(?!好)/,
  /^我(?:$| ?(?=刚|剛|[去过過在][ a-z]|[买買吃喝花付]了))/i,
  /^[去过過在](?=[ a-z])/i,
  /^[花付]了/,
  /^[买買吃喝]了(?: ?一[杯个個份包碗瓶张張盒条條件支只本块塊])?(?=[ a-z\d]|$)/i,
  /^(?:paid|spent|bought|ate(?: at)?|then|and)(?= |$)/i,
  /^i(?= (?:paid|spent|bought|ate)(?: |$))/i,
];
const LEAD_AFTER = /^(?:for|on)(?= \S)/i; // 金额写在前面、或前面还有别的虚字才拿掉：for mum、on cloud 是名字
const TAIL = / ?(?:[花付吃喝买買]了|还有|還有|然后|然後)$| (?:paid|spent|for|and|then)$/i;
// 英文后面黏着的整数是型号，不是钱
const MODEL = /^(?:ron|usb|iphone|ipad|airpods|galaxy)$/i;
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

const halfWidth = (s) => s.replace(/[０-９．]/g, (c) => (c === '．' ? '.' : String.fromCharCode(c.charCodeAt(0) - 0xff10 + 48)));
const PAUSE = /[，,、;；。]/;
const hasName = (s) => /\p{L}|7-11/u.test(s);
/**
 * 全形逗号换成英文的，只留下两种：当千分位用的（12，345），和后面空一格又接着金额的（80， 120）——一定分两笔，答案卡的小字这样教他。
 * 像千分位、又能拆成两笔的（两边都有自己的名字）：右边是 0 开头、或写着分期首付定金 → 一笔（买车 85，000 头期）；右边有内建认得的字 → 两笔；不认得 → 当一笔会到一万、又不是收入才拆（他 2026-12-31 定的）。
 */
const splitComma = (s, today) => s.replace(/，/g, (m, at) => {
  if (!/\d/.test(s[at - 1]) || !/[\d ]/.test(s[at + 1])) return ',';
  let before = s.slice(0, at).split(PAUSE).pop();
  const after = s.slice(at + 1).split(PAUSE)[0];
  if (after[0] === ' ') return look(`${before}，${after}`, today).amounts.some((x) => x.start === before.length + 2) ? m : ',';
  const num = s.slice(0, at).match(/(?:[1-9]\d{0,2}(?:，\d{3})+|[\d.]+)$/)[0];
  if (!AMOUNT.test(`${num},${after.match(/^\d+/)[0]}`)) return ', ';
  if (num.includes('，')) return m; // 1，000，000 的第二个
  const total = look(before, today).amounts.pop();
  if (total && total.end < total.reach) before = before.slice(total.end); // 分 12 期 每月 200，120 停车：这里 200 也当金额看
  const near = look(before, today).amounts.pop();
  if (!near || near.end < before.length) return ', '; // 7-11、ron95、12/8：前面的数字不是钱
  if (after[0] === '0' || LUMP.test(after)) return m;
  const left = parseAll(before, { today }).items?.pop();
  const right = parseFirst(after, { today });
  if (!left || right.fail || left.amountMinor !== Number(num) * 100) return m;
  const r = look(right.text, today);
  if (!look(left.text, today).name || !r.name || r.amounts.length > 1) return m;
  const big = num.length > 1 && left.kind !== 'income' && right.kind !== 'income'; // 左边两位数起，并起来就到一万
  return big || BUILT_IN.some((w) => keywordHits(right.text, w.word)) ? ', ' : m;
});
/** 第 i 个字是不是一笔的结束。数字中间的（1,200、12/8）、w/o、mr. 不算。 */
function isStop(s, i) {
  if ('、;；。'.includes(s[i])) return true;
  const num = (c) => c !== undefined && /\d/.test(c);
  if (s[i] === ',' || s[i] === '，') return !(num(s[i - 1]) && num(s[i + 1]));
  if (s[i] === '.') return num(s[i - 1]) && s[i + 1] === ' ';
  return s[i] === '/' && (num(s[i - 1]) || s[i - 1] === ' ') && !num(s[i + 1]);
}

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

/** 黏在英文后面的数字是不是钱：toll6.5 是；mamak18 是，但同一段后面不能还有隔开写的数字（iphone16 壳 20）。 */
function gluedMoney(word, num, after) {
  if (num.includes('.')) return word.length > 1;
  let end = 0;
  while (end < after.length && !isStop(after, end)) end += 1;
  return word.length > 2 && !MODEL.test(word) && !/ (?:rm ?)?\d/i.test(after.slice(0, end));
}

/** 黏着写的（打油80toll6.5，字和数字中间只空一格也算）：两位数以上、前后都是内建认得的字、后面那个字又接着数字 → 是钱。小米14ultra3999、双11shopee200、买2kopi4.4 不算。写到仙的，前面是什么字都算。 */
function runsOn(before, num, after) {
  const next = num.length > 1 && !/^9[57]$/.test(num) && after.match(/^([a-z]+) ?\d/i);
  if (!next || !BUILT_IN.some((x) => x.word === next[1].toLowerCase())) return false;
  const front = before.trimEnd();
  const own = front.match(/[a-z]*$/i)[0].toLowerCase();
  return num.includes('.') || BUILT_IN.some((x) => (own ? x.word === own : front.endsWith(x.word)));
}

/** 句子里像钱的数字：[{ start, end, reach, minor, marked, joined }]。reach＝连后面「每月 200」的说明写到哪里（没有就是 end）；marked＝有小数点，或旁边写着 RM、块；joined＝全形逗号当成千分位。days 里的数字不算。 */
function findAmounts(s, days) {
  const out = [];
  for (const m of s.matchAll(/[0-9.,，]+/g)) {
    let start = m.index;
    let end = start + m[0].length;
    while (start < end && /[.,]/.test(s[start])) start += 1;
    while (end > start && /[.,，]/.test(s[end - 1])) end -= 1;
    if (days.some((d) => start < d.end && end > d.start)) continue;
    const num = s.slice(start, end);
    if (!AMOUNT.test(num)) continue;
    const before = s.slice(Math.max(0, start - 20), start); // 只看前面一点点：很长的一串英文，每个数字都从头找会很慢
    const after = s.slice(end);
    const rm = before.match(/(?:^|[^a-z])((?:rm|myr) ?)$/i);
    const word = rm ? null : before.match(/[a-z]+$/i);
    if (word && !gluedMoney(word[0], num, after)) continue; // ron95
    if (/[第#] ?$|[/:]$/.test(before) || /[a-z\d]-$/i.test(before)) continue; // 第 3、12/8、7-11
    if (/^[/:]\d/.test(after) || /^-[a-z\d]/i.test(after)) continue;
    if (NOT_MONEY.test(after)) continue;
    const money = after.match(MONEY_AFTER);
    const whole = !num.includes('.'); // 有小数点的不当数量（6.9 点心、6.9 x 2）
    const maybe = whole && (MAYBE_UNIT.test(after) || (num.length < 3 && /^ ?分期(?![末中])/.test(after))); // 2400 12 分期：12 是期数
    if (!rm && !(money && !UNIT.test(after))) {
      if (MEASURE.test(after)) continue;
      if (whole && (LATIN_UNIT.test(after) || /\.\d+ x $/i.test(before))) continue;
      if (whole && !maybe && UNIT.test(after) && !NOT_UNIT.test(after)) continue;
      if (/^[a-z]/i.test(after) && !runsOn(before, num, after)) continue; // 7eleven
    }
    if (num === '99' && /99 ?speed ?mart|speed ?mart ?99/i.test(s.slice(Math.max(0, start - 11), end + 11))) continue; // 店名
    const [int, frac = ''] = num.replace(/[,，]/g, '').split('.');
    const minor = int.length > 10 ? Infinity : Number(int) * 100 + Number(frac.padEnd(2, '0'));
    if (minor === 0) continue;
    out.push({
      start: rm ? start - rm[1].length : start,
      end: money ? end + money[0].length : end,
      minor,
      joined: num.includes('，'),
      marked: !!rm || !!money || !whole || minor === Infinity, // 大到不合理：说太大，不改记旁边那个
      // 卡号后 4 位、年份、ron 95、100 plus：旁边还有别的金额时才不算
      weak: !rm && !money && (maybe || (/^\d{4}$/.test(num) && /(?:卡|尾号|尾號|card) ?$/i.test(before)) || /^20[2-3]\d$/.test(num)
        || (/^9[57]$/.test(num) && /(?:^|[^a-z])ron $/i.test(before)) || (num === '100' && /^ ?plus(?![a-z])/i.test(after))),
    });
  }
  const own = dropEach(s, out, days);
  const strong = own.filter((x) => !x.weak);
  return strong.length ? strong : own;
}

/** 前面有总数、又写了分期的：后面的「每月 200」只是说明，拿掉。比总数大的不会是说明。总数像年份（2026 车险 分 12 期 每月 150）：几期乘起来差不多就是它才算。 */
function dropEach(s, all, days) {
  let total = null;
  return all.filter((x) => {
    x.reach = x.end;
    const gap = total && x.minor < total.minor ? s.slice(total.reach, x.start) : '';
    const mid = gap.match(TERM_EACH);
    const next = s.slice(x.end).match(TERM_NEXT);
    const first = total && s.slice(0, total.start).match(TERM_FIRST);
    const times = total?.weak ? `${gap}${next?.[0] ?? ''} ${first?.[0] ?? ''}`.match(/\d+(?= ?分?期)/)?.[0] : null;
    if (total?.weak && !(Math.abs(times * x.minor - total.minor) < total.minor * 0.05)) total = null;
    else if (mid ? !mid[1].trim() || !hasName(dropFillers(without(s.slice(0, total.start), days.filter((d) => d.end <= total.start)), true))
      : ONLY_EACH.test(gap) && (total.reach > total.end || next || first)) {
      total.reach = x.end + (next ? next[0].length : 0);
      total.weak = false; // 2030 分 12 期：是钱，不是年份
      return false;
    }
    if (!x.weak || /^20[23]\d$/.test(s.slice(x.start, x.end))) total = x;
    return true;
  });
}

/** 拿掉这几段，各换成一个空格。 */
const without = (s, spans) => [...spans].sort((a, b) => b.start - a.start)
  .reduce((r, p) => `${r.slice(0, p.start)} ${r.slice(p.end)}`, s);

/** 拿掉名字前后的虚字。after＝金额写在名字前面（25 on lunch）。 */
function dropFillers(s, after) {
  let r = s.trim();
  for (let seen = after, hit = true; hit;) {
    hit = false;
    for (const re of seen ? [...LEAD, LEAD_AFTER] : LEAD) {
      const cut = r.replace(re, '').trim();
      if (cut !== r) { r = cut; hit = true; seen = true; }
    }
  }
  while (TAIL.test(r)) r = r.replace(TAIL, '').trim();
  return r.replace(/([买買吃喝])了(?=\p{Script=Han})/gu, '$1');
}

/** 备注：空白整理好，开头的 = + - @ 去掉（防 CSV 公式），前后的虚字拿掉，最前面那个字全小写英文就第一个字母变大写。 */
function tidyNote(s, after) {
  const trim = (x) => x.replace(/^[\s=+\-@、，,;；＋&/。.]+/, '').replace(/(?:[\s、，,;；+＋&:：=\-]| \.)+$/, '');
  return trim(dropFillers(trim(s.replace(/\s+/g, ' ')), after)).replace(/^[a-z]+(?![A-Za-z])/, (w) => w[0].toUpperCase() + w.slice(1));
}

/** 这一段里有几个日期、几个金额、除了这些和虚字还有没有名字。 */
function look(s, today) {
  const days = findDays(s, today);
  const amounts = findAmounts(s, days);
  return { days, amounts, name: hasName(dropFillers(without(s, [...days, ...amounts]).replace(/\s+/g, ' '), true)) };
}
const strip = (s) => s.replace(SEPARATORS, '');

/** 第一笔写到第几个字为止；整句是一笔 → 句子的长度。两边都要有名字、有金额才算两笔（留着的「， 」不用名字）。 */
function firstEnd(s, today) {
  const all = look(s, today).amounts;
  if (all.length < 2) return s.length;
  const whole = (x) => { const l = look(x, today); return l.name && l.amounts.length > 0; };
  const both = (at, to = s.length) => whole(s.slice(0, at)) && whole(strip(s.slice(at, to)));
  // 先看逗号那些
  let end = all[0].end;
  const told = (at) => all.some((x) => at >= x.end && at < x.reach); // 在分期的说明里，不拆
  while (end < s.length && !(isStop(s, end) && !told(end) && (s[end] === '，' || both(end)))) end += 1;
  // 这一段里还能不能再拆
  const { amounts } = look(s.slice(0, end), today);
  if (amounts.length < 2) return end;
  const [x, y] = amounts;
  const named = (a, b) => look(s.slice(a, b), today).name;
  let cut = y.start; // 金额写在名字前面：6.9 zus 12 grab
  if (named(0, x.start)) cut = x.reach; // 名字在前：zus 6.9 grab 12
  else if (!named(amounts[amounts.length - 1].reach, end)) { // 开头没有名字、最后也没有
    if (!x.marked && x.minor <= 2000 && !hasName(s.slice(0, x.start))) cut = y.reach; // 第一个是几份：2 kopi 4.4 toll 3
    else { // paid 50 for petrol and toll 6.5
      const and = [...s.slice(x.end, y.start).matchAll(AND)].map((m) => x.end + m.index).filter((at) => named(at, y.start));
      if (and.length) cut = and[and.length - 1];
    }
  }
  return cut < end && both(cut, end) ? cut : end;
}

/** 整理好再认：全形换半形、空白、「6 块 9」、全形逗号。 */
const clean = (text, today) => splitComma(halfWidth(String(text)).replace(/\s/g, ' ').replace(/[\p{Cc}\p{Cs}]/gu, '').replace(/ +/g, ' ').trim()
  .replace(/(\d+) ?[块塊] ?(\d)(?![\d.])/g, '$1.$2'), today);

/**
 * 认一句话里的第一笔。today＝今天；day＝首页亮着的那天（没有就 null）。
 * 回 { kind, amountMinor, joined, occurredOn, note, text, rest }：joined＝金额里的全形逗号当成千分位；text＝被记的那一段（问 AI、比关键词用），rest＝剩下的；
 * 或 { fail: 'amount' | 'foreign' | 'big' }。
 */
export const parseNote = (text, opts) => parseFirst(clean(text, opts.today), opts);

function parseFirst(s, { today, day = null }) {
  if (!look(s, today).amounts.length) return { fail: 'amount' };
  if (FOREIGN.test(s)) return { fail: 'foreign' };

  const cut = firstEnd(s, today);
  let rest = strip(s.slice(cut)).trim();
  const part = (rest ? s.slice(0, cut).replace(/和 ?$/, '') : s).trim();
  const { days, amounts } = look(part, today);
  // 一笔里有好几个数字：取有小数点或 RM 的那个，都没有取最后一个
  const marked = amounts.filter((x) => x.marked);
  const from = marked.length ? marked : amounts;
  const pick = from[from.length - 1];
  if (pick.minor > MAX_MINOR) return { fail: 'big' };

  // 这一笔有日期、下一笔没有 → 日期一起带着；下一笔写了早上、晚上，就只带「今天」
  if (rest && days.length && !findDays(rest.slice(0, firstEnd(rest, today)), today).length) {
    const { word } = days[0];
    rest = `${TIME_OF_DAY.test(rest) && /^[今昨前][天日]/.test(word) ? word.slice(0, 2) : word} ${rest}`;
  }
  return {
    kind: INCOME.test(part) ? 'income' : 'expense',
    amountMinor: pick.minor,
    joined: pick.joined,
    occurredOn: days.length ? days[0].day : (day ?? today),
    note: tidyNote(without(part, [pick, ...days.slice(0, 1)]), !look(part.slice(0, pick.start), today).name),
    text: part,
    rest,
  };
}

/**
 * 一句好几笔（v6.0）：连着认，最多 NOTES_MAX 笔。
 * 回 { items, rest }：items 每一笔同 parseNote，rest＝超过的那一段（留在输入条）；有一段记不成 → { fail }，整句都不记。
 */
export const parseNotes = (text, opts) => parseAll(clean(text, opts.today), opts);

function parseAll(s, opts) {
  const items = [];
  let rest = s;
  do {
    const one = parseFirst(rest, opts);
    if (one.fail) return one;
    items.push(one);
    rest = one.rest;
  } while (rest && items.length < NOTES_MAX);
  return { items, rest };
}

// ---------- 找分类 ----------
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

const BUILT_IN = Object.entries(WORDS).flatMap(([id, words]) => words.split('|').map((word) => ({ id, word })));

/** 内建的字找分类（v6.0）：长的赢，一样长照档案的顺序；都没中看名字最后一个字。那个分类不在了就跳过。没有 → null。 */
export function wordCategory({ kind, note }, cats) {
  const usable = (id) => cats.some((c) => c.id === id && c.kind === kind);
  let best = null;
  for (const w of BUILT_IN) {
    if ((!best || w.word.length > best.word.length) && usable(w.id) && keywordHits(note, w.word)) best = w;
  }
  if (best) return best.id;
  const last = note.trim().slice(-1);
  return Object.keys(LAST_CHAR).find((id) => last !== '' && LAST_CHAR[id].includes(last) && usable(id)) ?? null;
}

/**
 * 「你常记的」（v6.0）：他自己记的、最近 90 天、名字和金额都一样 3 次以上。次数多的在前，最多 3 列；写法、分类照最近那次。
 * 不算：自动记的（via）、卡包「我还了」记的（编号第 15 个字是 8，见 cards.js paymentTxId；再记一次不会算那张卡还了）。
 */
export function oftenNoted(txs, { today, cats }) {
  const from = shiftDay(today, -90);
  const groups = new Map();
  for (const t of txs) {
    const name = plain(t.note).trim();
    if (t.deleted || t.via || AUTO_CATS.includes(t.category_id) || t.id[14] === '8' || name === '' || t.occurred_on < from || t.occurred_on > today) continue;
    const key = `${t.kind}|${t.amount_minor}|${name}`;
    const g = groups.get(key);
    if (!g) groups.set(key, { n: 1, last: t });
    else { g.n += 1; if (compareTx(t, g.last) < 0) g.last = t; }
  }
  return [...groups.values()].filter((g) => g.n >= 3).sort((a, b) => b.n - a.n || compareTx(a.last, b.last)).slice(0, 3).map(({ last }) => ({
    note: last.note.trim(), amountMinor: last.amount_minor, kind: last.kind,
    categoryId: cats.some((c) => c.id === last.category_id && c.kind === last.kind) ? last.category_id : fallbackCategory(cats, last.kind),
  }));
}

/** 认不出时放哪：「其他」（收入＝「其他收入」）在就用，不在用第一个，都没有照用（跟 bot 一样）。 */
export function fallbackCategory(cats, kind) {
  const other = kind === 'income' ? 'other_income' : 'other';
  const mine = cats.filter((c) => c.kind === kind);
  return mine.length === 0 || mine.some((c) => c.id === other) ? other : mine[0].id;
}

/** 从 from 到那天，同收支、同金额已经有的别的一笔：日期最近的，同一天拿最后记的。没有回 null。 */
export function findTwin(tx, txs, from = tx.occurred_on) {
  return txs.filter((t) => t.id !== tx.id && !t.deleted && t.kind === tx.kind
    && t.occurred_on >= from && t.occurred_on <= tx.occurred_on && t.amount_minor === tx.amount_minor).sort(compareTx)[0] ?? null;
}

/** 同一天、同收支、同金额已经有别的一笔。 */
export const sameDayTwin = (tx, txs) => findTwin(tx, txs) !== null;
