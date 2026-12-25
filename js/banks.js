// 卡包「选银行」的 45 家：名称、缩写、搜寻字、有没有发 Credit／Debit、小牌子怎么画（用户 2026-12-24 选定的设计，逐栏抄 banks.json）。
// 名单来自国家银行（BNM）官网目录，2026-12-24 核对；AEON Credit、Paydee 不是银行但有发 Credit，Co-opbank Pertama 是合作社银行。
// 小牌子是自己设计的（App 的颜色＋缩写＋一个形状），不要换成银行真的 logo。
// 卡片只存名称（银行全名），不存缩写：画面看名称配牌子，所以旧的卡、旧版手机都照常。
// 小牌子 viewBox 0 0 48 48：先铺满 bg，再用 shape 色画 path，最后 text 色写 code（js/ui/bank-pick.js 的 bankLogo）。
export const BANKS = Object.freeze([
  { code: 'MBB', name: 'Maybank', search: 'mbb maybank maybank islamic malayan banking 马来亚', credit: true, debit: true, bg: '#282828', text: '#E7FE54', shape: '#4A4A43', path: 'M48 0V25A25 25 0 0 1 23 0Z', fontSize: 16.5 },
  { code: 'CIMB', name: 'CIMB Bank', search: 'cimb cimb bank cimb islamic 联昌', credit: true, debit: true, bg: '#5D47C6', text: '#F3EFFF', shape: '#8E7BEA', path: 'M15 0C18 9 26 5 31 11.500C35 17 42 14 48 23V0Z', fontSize: 13 },
  { code: 'PBB', name: 'Public Bank', search: 'pbb public bank public islamic 大众', credit: true, debit: true, bg: '#BFE8EC', text: '#123F44', shape: '#84CBD3', path: 'M23.3 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM30.8 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM30.8 16a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 16a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 23.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0z', fontSize: 16.5 },
  { code: 'RHB', name: 'RHB Bank', search: 'rhb rhb bank rhb islamic 兴业', credit: true, debit: true, bg: '#FFAB4A', text: '#282828', shape: '#FFD08F', path: 'M25 5.500h11a8.750 8.750 0 0 1 0 17.500H25Z', fontSize: 16.5 },
  { code: 'HLB', name: 'Hong Leong Bank', search: 'hlb hong leong bank hong leong islamic 丰隆', credit: true, debit: true, bg: '#E7FE54', text: '#282828', shape: '#C6DE2E', path: 'M26 23.500V13.500a9.500 9.500 0 0 1 19 0v10h-6V13.500a3.500 3.500 0 0 0-7 0v10z', fontSize: 16.5 },
  { code: 'AMB', name: 'AmBank', search: 'amb ambank ambank islamic 大马', credit: true, debit: true, bg: '#2C57CF', text: '#EDF3FF', shape: '#6D92F2', path: 'M48 0v25h-8.500V15.500a7 7 0 0 0-7-7H23V0z', fontSize: 16.5 },
  { code: 'UOB', name: 'UOB', search: 'uob uob united overseas bank 大华', credit: true, debit: true, bg: '#C6F0B7', text: '#1C452B', shape: '#8FD67A', path: 'M27.200 18.800 39.300 6.700a5.300 5.300 0 0 1 7.500 7.500L34.700 26.300a5.300 5.300 0 0 1-7.500-7.500Z', fontSize: 16.5 },
  { code: 'SC', name: 'Standard Chartered', search: 'sc standard chartered saadiq 渣打', credit: true, debit: true, bg: '#D9CEFF', text: '#33256F', shape: '#B4A1F8', path: 'M20 0H48V28H41V21H34V14H27V7H20Z', fontSize: 20 },
  { code: 'HSBC', name: 'HSBC', search: 'hsbc hsbc hsbc amanah 汇丰', credit: true, debit: true, bg: '#1A2A55', text: '#DCE7FF', shape: '#41589F', path: 'M15 0C18 9 26 5 31 11.500C35 17 42 14 48 23V0Z', fontSize: 13 },
  { code: 'OCBC', name: 'OCBC', search: 'ocbc ocbc al-amin 华侨', credit: true, debit: true, bg: '#FFDDB0', text: '#282828', shape: '#FFBE6E', path: 'M21 16a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v7.500h-6zM29 11.500a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v12h-6zM37 7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v16.500h-6z', fontSize: 13 },
  { code: 'ALB', name: 'Alliance Bank', search: 'alb alliance bank alliance islamic 安联', credit: true, debit: true, bg: '#0E666C', text: '#E9FBFB', shape: '#33A0A4', path: 'M25 5.500h11a8.750 8.750 0 0 1 0 17.500H25Z', fontSize: 16.5 },
  { code: 'AFB', name: 'Affin Bank', search: 'afb affin bank affin islamic 艾芬', credit: true, debit: true, bg: '#C5DBFF', text: '#18347A', shape: '#8DB5FA', path: 'M23.3 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM30.8 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM30.8 16a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 16a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 23.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0z', fontSize: 16.5 },
  { code: 'BI', name: 'Bank Islam', search: 'bi bank islam bimb 回教 伊斯兰', credit: true, debit: true, bg: '#1F5A3B', text: '#E3F8DC', shape: '#48956A', path: 'M48 0v25h-8.500V15.500a7 7 0 0 0-7-7H23V0z', fontSize: 20 },
  { code: 'BSN', name: 'BSN', search: 'bsn bsn bank simpanan nasional 国民储蓄', credit: true, debit: true, bg: '#E7FE54', text: '#282828', shape: '#C6DE2E', path: 'M32 4.500h7v6h6v7h-6v6h-7v-6h-6v-7h6z', fontSize: 16.5 },
  { code: 'BR', name: 'Bank Rakyat', search: 'br bank rakyat kerjasama rakyat 人民', credit: true, debit: true, bg: '#5D47C6', text: '#F3EFFF', shape: '#8E7BEA', path: 'M48 0V25A25 25 0 0 1 23 0Z', fontSize: 20 },
  { code: 'BM', name: 'Bank Muamalat', search: 'bm bank muamalat muamalat malaysia', credit: true, debit: true, bg: '#FFAB4A', text: '#282828', shape: '#FFD08F', path: 'M36 3l10.500 10.500L36 24 25.500 13.500z', fontSize: 20 },
  { code: 'AC', name: 'AEON Credit', search: 'ac aeon credit aeon credit service', credit: true, debit: false, bg: '#BFE8EC', text: '#123F44', shape: '#84CBD3', path: 'M26 23.500V13.500a9.500 9.500 0 0 1 19 0v10h-6V13.500a3.500 3.500 0 0 0-7 0v10z', fontSize: 20 },
  { code: 'ICBC', name: 'ICBC', search: 'icbc icbc industrial and commercial bank of china 工商', credit: true, debit: true, bg: '#1F5A3B', text: '#E3F8DC', shape: '#48956A', path: 'M27.200 18.800 39.300 6.700a5.300 5.300 0 0 1 7.500 7.500L34.700 26.300a5.300 5.300 0 0 1-7.500-7.500Z', fontSize: 13 },
  { code: 'BOC', name: 'Bank of China', search: 'boc bank of china 中国银行', credit: true, debit: true, bg: '#FFDDB0', text: '#282828', shape: '#FFBE6E', path: 'M20 0H48V28H41V21H34V14H27V7H20Z', fontSize: 16.5 },
  { code: 'PD', name: 'Paydee', search: 'pd paydee synergy cards', credit: true, debit: false, bg: '#2C57CF', text: '#EDF3FF', shape: '#6D92F2', path: 'M21 16a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v7.500h-6zM29 11.500a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v12h-6zM37 7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v16.500h-6z', fontSize: 20 },
  { code: 'GX', name: 'GXBank', search: 'gx gxbank gx bank', credit: false, debit: true, bg: '#282828', text: '#E7FE54', shape: '#4A4A43', path: 'M36 3l10.500 10.500L36 24 25.500 13.500z', fontSize: 20 },
  { code: 'BST', name: 'Boost Bank', search: 'bst boost bank boost', credit: false, debit: true, bg: '#0E666C', text: '#E9FBFB', shape: '#33A0A4', path: 'M23.3 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM30.8 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM30.8 16a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 16a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 23.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0z', fontSize: 16.5 },
  { code: 'AEON', name: 'AEON Bank', search: 'aeon aeon bank aeon islamic digital', credit: false, debit: true, bg: '#D9CEFF', text: '#33256F', shape: '#B4A1F8', path: 'M25 5.500h11a8.750 8.750 0 0 1 0 17.500H25Z', fontSize: 13 },
  { code: 'RYT', name: 'Ryt Bank', search: 'ryt ryt bank ytl digital', credit: false, debit: true, bg: '#C6F0B7', text: '#1C452B', shape: '#8FD67A', path: 'M48 0V25A25 25 0 0 1 23 0Z', fontSize: 16.5 },
  { code: 'KAF', name: 'KAF Digital Bank', search: 'kaf kaf digital bank kaf', credit: false, debit: true, bg: '#1A2A55', text: '#DCE7FF', shape: '#41589F', path: 'M32 4.500h7v6h6v7h-6v6h-7v-6h-6v-7h6z', fontSize: 16.5 },
  { code: 'MBSB', name: 'MBSB Bank', search: 'mbsb mbsb bank mbsb islamic', credit: false, debit: true, bg: '#C5DBFF', text: '#18347A', shape: '#8DB5FA', path: 'M15 0C18 9 26 5 31 11.500C35 17 42 14 48 23V0Z', fontSize: 13 },
  { code: 'AGRO', name: 'Agrobank', search: 'agro agrobank pertanian 农业', credit: false, debit: true, bg: '#E7FE54', text: '#282828', shape: '#C6DE2E', path: 'M48 0v25h-8.500V15.500a7 7 0 0 0-7-7H23V0z', fontSize: 13 },
  { code: 'ARB', name: 'Al Rajhi Bank', search: 'arb al rajhi bank alrajhi', credit: false, debit: true, bg: '#5D47C6', text: '#F3EFFF', shape: '#8E7BEA', path: 'M26 23.500V13.500a9.500 9.500 0 0 1 19 0v10h-6V13.500a3.500 3.500 0 0 0-7 0v10z', fontSize: 16.5 },
  { code: 'KFH', name: 'KFH', search: 'kfh kfh kuwait finance house 科威特', credit: false, debit: true, bg: '#FFAB4A', text: '#282828', shape: '#FFD08F', path: 'M20 0H48V28H41V21H34V14H27V7H20Z', fontSize: 16.5 },
  { code: 'CITI', name: 'Citibank', search: 'citi citibank citi 花旗', credit: false, debit: false, bg: '#BFE8EC', text: '#123F44', shape: '#84CBD3', path: 'M21 16a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v7.500h-6zM29 11.500a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v12h-6zM37 7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v16.500h-6z', fontSize: 13 },
  { code: 'CBP', name: 'Co-opbank Pertama', search: 'cbp co-opbank pertama bank persatuan koperasi', credit: false, debit: false, bg: '#1F5A3B', text: '#E3F8DC', shape: '#48956A', path: 'M25 5.500h11a8.750 8.750 0 0 1 0 17.500H25Z', fontSize: 16.5 },
  { code: 'BPMB', name: 'Bank Pembangunan', search: 'bpmb bank pembangunan pembangunan development', credit: false, debit: false, bg: '#FFDDB0', text: '#282828', shape: '#FFBE6E', path: 'M15 0C18 9 26 5 31 11.500C35 17 42 14 48 23V0Z', fontSize: 13 },
  { code: 'SME', name: 'SME Bank', search: 'sme sme bank small medium enterprise', credit: false, debit: false, bg: '#2C57CF', text: '#EDF3FF', shape: '#6D92F2', path: 'M48 0V25A25 25 0 0 1 23 0Z', fontSize: 16.5 },
  { code: 'EXIM', name: 'EXIM Bank', search: 'exim exim bank export import', credit: false, debit: false, bg: '#C6F0B7', text: '#1C452B', shape: '#8FD67A', path: 'M20 0H48V28H41V21H34V14H27V7H20Z', fontSize: 13 },
  { code: 'KNG', name: 'Kenanga', search: 'kng kenanga kenanga investment', credit: false, debit: false, bg: '#D9CEFF', text: '#33256F', shape: '#B4A1F8', path: 'M36 3l10.500 10.500L36 24 25.500 13.500z', fontSize: 16.5 },
  { code: 'BMI', name: 'Bank Muamalat Indonesia', search: 'bmi bank muamalat indonesia pt muamalat', credit: false, debit: false, bg: '#0E666C', text: '#E9FBFB', shape: '#33A0A4', path: 'M27.200 18.800 39.300 6.700a5.300 5.300 0 0 1 7.500 7.500L34.700 26.300a5.300 5.300 0 0 1-7.500-7.500Z', fontSize: 16.5 },
  { code: 'BBL', name: 'Bangkok Bank', search: 'bbl bangkok bank 盘谷', credit: false, debit: false, bg: '#1A2A55', text: '#DCE7FF', shape: '#41589F', path: 'M23.3 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM30.8 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 8.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM30.8 16a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 16a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0zM38.3 23.5a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0z', fontSize: 16.5 },
  { code: 'BOA', name: 'Bank of America', search: 'boa bank of america 美国银行', credit: false, debit: false, bg: '#C5DBFF', text: '#18347A', shape: '#8DB5FA', path: 'M48 0v25h-8.500V15.500a7 7 0 0 0-7-7H23V0z', fontSize: 16.5 },
  { code: 'BNP', name: 'BNP Paribas', search: 'bnp bnp paribas 法国巴黎', credit: false, debit: false, bg: '#E7FE54', text: '#282828', shape: '#C6DE2E', path: 'M25 5.500h11a8.750 8.750 0 0 1 0 17.500H25Z', fontSize: 16.5 },
  { code: 'CCB', name: 'CCB', search: 'ccb ccb china construction bank 建设 建行', credit: false, debit: false, bg: '#5D47C6', text: '#F3EFFF', shape: '#8E7BEA', path: 'M32 4.500h7v6h6v7h-6v6h-7v-6h-6v-7h6z', fontSize: 16.5 },
  { code: 'DB', name: 'Deutsche Bank', search: 'db deutsche bank 德意志', credit: false, debit: false, bg: '#FFAB4A', text: '#282828', shape: '#FFD08F', path: 'M27.200 18.800 39.300 6.700a5.300 5.300 0 0 1 7.500 7.500L34.700 26.300a5.300 5.300 0 0 1-7.500-7.500Z', fontSize: 20 },
  { code: 'JPM', name: 'J.P. Morgan', search: 'jpm j.p. morgan jpmorgan chase 摩根', credit: false, debit: false, bg: '#282828', text: '#E7FE54', shape: '#4A4A43', path: 'M15 0C18 9 26 5 31 11.500C35 17 42 14 48 23V0Z', fontSize: 16.5 },
  { code: 'MIZ', name: 'Mizuho', search: 'miz mizuho 瑞穗', credit: false, debit: false, bg: '#BFE8EC', text: '#123F44', shape: '#84CBD3', path: 'M48 0v25h-8.500V15.500a7 7 0 0 0-7-7H23V0z', fontSize: 16.5 },
  { code: 'MUFG', name: 'MUFG', search: 'mufg mufg mitsubishi 三菱', credit: false, debit: false, bg: '#FFDDB0', text: '#282828', shape: '#FFBE6E', path: 'M26 23.500V13.500a9.500 9.500 0 0 1 19 0v10h-6V13.500a3.500 3.500 0 0 0-7 0v10z', fontSize: 13 },
  { code: 'SMBC', name: 'SMBC', search: 'smbc smbc sumitomo mitsui 三井住友', credit: false, debit: false, bg: '#1F5A3B', text: '#E3F8DC', shape: '#48956A', path: 'M21 16a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v7.500h-6zM29 11.500a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v12h-6zM37 7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v16.500h-6z', fontSize: 13 },
].map(Object.freeze));

const plain = (s) => (typeof s === 'string' ? s.normalize('NFKC').trim().toLowerCase() : '');
const BY_NAME = new Map(BANKS.map((b) => [plain(b.name), b]));

/** 名称 → 名单里的那一家；整个名称一样才算（不管大小写、前后空白、全形半形），不在名单里回 null。 */
export function bankOf(name) {
  return BY_NAME.get(plain(name)) ?? null;
}

/** 找银行：英文、中文、缩写都可以。kind：'credit'｜'debit'。回 { main：有这种卡的, other：其他 }，顺序照名单。 */
export function findBanks(q, kind) {
  const want = plain(q);
  const words = want.split(/\s+/);
  const hit = BANKS.filter((b) => words.every((w) => b.search.includes(w)) || plain(b.name).replace(/\s/g, '').startsWith(want));
  return { main: hit.filter((b) => b[kind]), other: hit.filter((b) => !b[kind]) };
}
