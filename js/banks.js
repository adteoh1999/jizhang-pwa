// 卡包「选银行」的 45 家：名称、缩写、搜寻字、有没有发 Credit／Debit、卡的颜色。
// 名单来自国家银行（BNM）官网目录，2026-12-24 核对；AEON Credit、Paydee 不是银行但有发 Credit，Co-opbank Pertama 是合作社银行。
// logo 是各银行官方的图（用户 2026-12-29）：icons/banks/缩写.webp，来源逐家写在 licenses/bank-logos.txt。
// 卡片只存名称（银行全名），不存缩写：画面看名称配 logo 和颜色，所以旧的卡、旧版手机都照常。
import { kindOfType } from './cards.js';

/** 关掉（false）就全部换成 App 自己的卡图示，颜色照旧。 */
export const BANK_LOGOS = true;
/** 没有银行的卡（保险、其他、名字里没写银行的、名单里没有的银行）。 */
export const BLACK_CARD = Object.freeze(['#55564F', '#33342E', '#1E1F1A', '#F4F6EA', '#CBCDC1']);
// card：[亮, 主色, 深, 字, 小字]，主色取自官方 logo 占最多的颜色；白字不够清楚的才压深一点（最多一成），差很多的用深色字
// wave：卡面那层深的光，没写就用「深」。只有 Maybank 有：官方黄压深会偏暗黄，深和光改用样稿的暖橘色（用户 2026-12-29）
export const BANKS = Object.freeze([
  { code: 'MBB', name: 'Maybank', search: 'mbb maybank maybank islamic malayan banking 马来亚', credit: true, debit: true, card: ['#FEDB67', '#FDC301', '#F3AF10', '#281F00', '#685000'], wave: '#EE9A00' },
  { code: 'CIMB', name: 'CIMB Bank', search: 'cimb cimb bank cimb islamic 联昌', credit: true, debit: true, card: ['#E03A35', '#DC241F', '#A51B17', '#FFFFFF', '#FDF4F4'] },
  { code: 'PBB', name: 'Public Bank', search: 'pbb public bank public islamic 大众', credit: true, debit: true, card: ['#EF1A1A', '#ED0000', '#B20000', '#FFFFFF', '#FFFFFF'] },
  { code: 'RHB', name: 'RHB Bank', search: 'rhb rhb bank rhb islamic 兴业', credit: true, debit: true, card: ['#1A76BA', '#0167B2', '#014D86', '#FFFFFF', '#D6E7F3'] },
  { code: 'HLB', name: 'Hong Leong Bank', search: 'hlb hong leong bank hong leong islamic 丰隆', credit: true, debit: true, card: ['#1A3759', '#002147', '#001935', '#FFFFFF', '#D6DBE2'] },
  { code: 'AMB', name: 'AmBank', search: 'amb ambank ambank islamic 大马', credit: true, debit: true, card: ['#E3233E', '#E00B28', '#A8081E', '#FFFFFF', '#FDF3F4'] },
  { code: 'UOB', name: 'UOB', search: 'uob uob united overseas bank 大华', credit: true, debit: true, card: ['#1A6CC0', '#005CB9', '#00458B', '#FFFFFF', '#D6E5F4'] },
  { code: 'SC', name: 'Standard Chartered', search: 'sc standard chartered saadiq 渣打', credit: true, debit: true, card: ['#137AE9', '#0472E8', '#0355AE', '#FFFFFF', '#FCFEFF'] },
  { code: 'HSBC', name: 'HSBC', search: 'hsbc hsbc hsbc amanah 汇丰', credit: true, debit: true, card: ['#E01A21', '#DC0008', '#A50006', '#FFFFFF', '#FDEDEE'] },
  { code: 'OCBC', name: 'OCBC', search: 'ocbc ocbc al-amin 华侨', credit: true, debit: true, card: ['#E83139', '#E61A23', '#AC141A', '#FFFFFF', '#FFFDFD'] },
  { code: 'ALB', name: 'Alliance Bank', search: 'alb alliance bank alliance islamic 安联', credit: true, debit: true, card: ['#1B3E66', '#022855', '#021E40', '#FFFFFF', '#D7DDE4'] },
  { code: 'AFB', name: 'Affin Bank', search: 'afb affin bank affin islamic 艾芬', credit: true, debit: true, card: ['#1A76BB', '#0067B3', '#004D86', '#FFFFFF', '#D6E7F3'] },
  { code: 'BI', name: 'Bank Islam', search: 'bi bank islam bimb 回教 伊斯兰', credit: true, debit: true, card: ['#EB1A62', '#E80050', '#AE003C', '#FFFFFF', '#FFFCFD'] },
  { code: 'BSN', name: 'BSN', search: 'bsn bsn bank simpanan nasional 国民储蓄', credit: true, debit: true, card: ['#66C6CE', '#00A0AE', '#00909D', '#001A1C', '#002F33'] },
  { code: 'BR', name: 'Bank Rakyat', search: 'br bank rakyat kerjasama rakyat 人民', credit: true, debit: true, card: ['#2D5C87', '#164A7A', '#11385C', '#FFFFFF', '#DAE2EA'] },
  { code: 'BM', name: 'Bank Muamalat', search: 'bm bank muamalat muamalat malaysia', credit: true, debit: true, card: ['#FF9767', '#FF5101', '#E64901', '#290D00', '#491700'] },
  { code: 'AC', name: 'AEON Credit', search: 'ac aeon credit aeon credit service', credit: true, debit: false, card: ['#5C6DB3', '#4A5DAB', '#384680', '#FFFFFF', '#E2E5F2'] },
  { code: 'ICBC', name: 'ICBC', search: 'icbc icbc industrial and commercial bank of china 工商', credit: true, debit: true, card: ['#CE1A24', '#C9000C', '#970009', '#FFFFFF', '#F7D9DB'] },
  { code: 'BOC', name: 'Bank of China', search: 'boc bank of china 中国银行', credit: true, debit: true, card: ['#D93A48', '#D52434', '#A01B27', '#FFFFFF', '#FCF0F1'] },
  { code: 'PD', name: 'Paydee', search: 'pd paydee synergy cards', credit: true, debit: false, card: ['#55564F', '#33342E', '#1E1F1A', '#F4F6EA', '#CBCDC1'] },
  { code: 'GX', name: 'GXBank', search: 'gx gxbank gx bank', credit: false, debit: true, card: ['#8635FE', '#781FFE', '#5A17BF', '#FFFFFF', '#E9DBFF'] },
  { code: 'BST', name: 'Boost Bank', search: 'bst boost bank boost', credit: false, debit: true, card: ['#E93440', '#E71D2B', '#AD1620', '#FFFFFF', '#FFFFFF'] },
  { code: 'AEON', name: 'AEON Bank', search: 'aeon aeon bank aeon islamic digital', credit: false, debit: true, card: ['#DA32AE', '#D61CA5', '#A0157B', '#FFFFFF', '#FFFDFE'] },
  { code: 'RYT', name: 'Ryt Bank', search: 'ryt ryt bank ytl digital', credit: false, debit: true, card: ['#1A1AF2', '#0000F1', '#0000B5', '#FFFFFF', '#D6D6FD'] },
  { code: 'KAF', name: 'KAF Digital Bank', search: 'kaf kaf digital bank kaf', credit: false, debit: true, card: ['#8A2B2C', '#7D1315', '#5E0E10', '#FFFFFF', '#EAD9DA'] },
  { code: 'MBSB', name: 'MBSB Bank', search: 'mbsb mbsb bank mbsb islamic', credit: false, debit: true, card: ['#1A6AA7', '#00599D', '#004376', '#FFFFFF', '#D6E4EF'] },
  { code: 'AGRO', name: 'Agrobank', search: 'agro agrobank pertanian 农业', credit: false, debit: true, card: ['#E63339', '#E31C23', '#AA151A', '#FFFFFF', '#FEFAFB'] },
  { code: 'ARB', name: 'Al Rajhi Bank', search: 'arb al rajhi bank alrajhi', credit: false, debit: true, card: ['#3831FB', '#221AFB', '#1A14BC', '#FFFFFF', '#DCDAFE'] },
  { code: 'KFH', name: 'KFH', search: 'kfh kfh kuwait finance house 科威特', credit: false, debit: true, card: ['#8ED07F', '#42B029', '#3B9E25', '#0B1C07', '#163A0D'] },
  { code: 'CITI', name: 'Citibank', search: 'citi citibank citi 花旗', credit: false, debit: false, card: ['#1E7CB6', '#056DAE', '#045283', '#FFFFFF', '#DCEBF4'] },
  { code: 'CBP', name: 'Co-opbank Pertama', search: 'cbp co-opbank pertama bank persatuan koperasi', credit: false, debit: false, card: ['#FE77E1', '#FD1CCD', '#E619BB', '#280421', '#460839'] },
  { code: 'BPMB', name: 'Bank Pembangunan', search: 'bpmb bank pembangunan pembangunan development', credit: false, debit: false, card: ['#1A76BA', '#0167B2', '#014D86', '#FFFFFF', '#D6E7F3'] },
  { code: 'SME', name: 'SME Bank', search: 'sme sme bank small medium enterprise', credit: false, debit: false, card: ['#FF8F66', '#FF4400', '#EB3F00', '#290B00', '#431200'] },
  { code: 'EXIM', name: 'EXIM Bank', search: 'exim exim bank export import', credit: false, debit: false, card: ['#E83239', '#E61B23', '#AC141A', '#FFFFFF', '#FFFDFD'] },
  { code: 'KNG', name: 'Kenanga', search: 'kng kenanga kenanga investment', credit: false, debit: false, card: ['#B03641', '#A7202C', '#7D1821', '#FFFFFF', '#F1DBDD'] },
  { code: 'BMI', name: 'Bank Muamalat Indonesia', search: 'bmi bank muamalat indonesia pt muamalat', credit: false, debit: false, card: ['#634084', '#522B76', '#3E2059', '#FFFFFF', '#E3DDE9'] },
  { code: 'BBL', name: 'Bangkok Bank', search: 'bbl bangkok bank 盘谷', credit: false, debit: false, card: ['#1A74FF', '#0065FF', '#004CBF', '#FFFFFF', '#F2F7FF'] },
  { code: 'BOA', name: 'Bank of America', search: 'boa bank of america 美国银行', credit: false, debit: false, card: ['#E62F4A', '#E31836', '#AA1229', '#FFFFFF', '#FEFAFB'] },
  { code: 'BNP', name: 'BNP Paribas', search: 'bnp bnp paribas 法国巴黎', credit: false, debit: false, card: ['#148C5E', '#008250', '#00623C', '#FFFFFF', '#F2F9F6'] },
  { code: 'CCB', name: 'CCB', search: 'ccb ccb china construction bank 建设 建行', credit: false, debit: false, card: ['#1A6BB4', '#005BAC', '#004481', '#FFFFFF', '#D6E5F2'] },
  { code: 'DB', name: 'Deutsche Bank', search: 'db deutsche bank 德意志', credit: false, debit: false, card: ['#1A29B3', '#0011AA', '#000D80', '#FFFFFF', '#D6D9F1'] },
  { code: 'JPM', name: 'J.P. Morgan', search: 'jpm j.p. morgan jpmorgan chase 摩根', credit: false, debit: false, card: ['#624032', '#502B1B', '#3C2014', '#FFFFFF', '#E3DDDB'] },
  { code: 'MIZ', name: 'Mizuho', search: 'miz mizuho 瑞穗', credit: false, debit: false, card: ['#1A1A75', '#010066', '#01004D', '#FFFFFF', '#D6D6E7'] },
  { code: 'MUFG', name: 'MUFG', search: 'mufg mufg mitsubishi 三菱', credit: false, debit: false, card: ['#E91A1A', '#E60000', '#AD0000', '#FFFFFF', '#FEF7F7'] },
  { code: 'SMBC', name: 'SMBC', search: 'smbc smbc sumitomo mitsui 三井住友', credit: false, debit: false, card: ['#1A5A47', '#004832', '#003626', '#FFFFFF', '#D6E2DE'] },
].map((b) => Object.freeze({ ...b, card: Object.freeze(b.card) })));

const plain = (s) => (typeof s === 'string' ? s.normalize('NFKC').trim().toLowerCase() : '');
const BY_NAME = new Map(BANKS.map((b) => [plain(b.name), b]));

export const logoSrc = (bank) => `./icons/banks/${bank.code.toLowerCase()}.webp`;

/** 名称 → 名单里的那一家；整个名称一样才算（不管大小写、前后空白、全形半形），不在名单里回 null。 */
export function bankOf(name) {
  return BY_NAME.get(plain(name)) ?? null;
}

// 自己打的名字（Credit、Debit、车贷、房贷）里怎样写才算那一家：全名、这里明写的简称、中文「○○银行」「○○回教银行」。没写的就不认（宁可用黑卡，也不放错银行）：
// 其他代号是 App 自己取的；「大众车贷」「三菱车贷」是车；「AEON 车贷」多半是 AEON Credit；「Rakyat 房贷」多半是政府的房屋计划；Kenanga 连全名也不认，那是很常见的花园名、路名
const SHORT = {
  MBB: ['mbb'], CIMB: ['cimb'], PBB: ['pbb', 'public'], RHB: ['rhb'], HLB: ['hlb', 'hong leong'], ALB: ['alliance'], AFB: ['affin'],
  BI: ['bimb'], BM: ['muamalat'], MBSB: ['mbsb'], ARB: ['al rajhi'],
};
const WRITTEN = BANKS.flatMap((b) => {
  const latin = b.code === 'KNG' ? [] : [plain(b.name), ...(SHORT[b.code] ?? [])];
  const zh = b.search.match(/[\u4e00-\u9fff]+/g) ?? [];
  // 后面接两个以上数字的 3 个字母是车牌（「PBB 8888 车贷」「PBB-8888」）
  return [...latin.map((w) => `(?:^|[^a-z0-9])${w.replace(/[.]/g, '\\.')}(?![a-z0-9]${w.length === 3 ? '|[ -]*[0-9]{2}' : ''})`),
    // 「回教银行」「农业银行」前面还有字的是别家（联昌国际回教银行、中国农业银行），只有「马来西亚」可以
    ...zh.map((w) => (w.endsWith('行') ? w : `${b.code === 'BI' || b.code === 'AGRO' ? '(?:^|[^\u4e00-\u9fff])(?:马来西亚)?' : ''}${w}(?:回教|伊斯兰)?银行`))].map((re) => [new RegExp(re), b]);
});

/** 自己打的名字里写着哪一家（「Public Bank 车贷」「Maybank Visa」）；写了好几家，先写的那家算，一样前面就长的算。没写回 null。 */
export function bankIn(name) {
  const s = plain(name);
  let best = null;
  for (const [re, bank] of WRITTEN) {
    const m = re.exec(s);
    if (m && (!best || m.index < best.at || (m.index === best.at && m[0].length > best.len))) best = { at: m.index, len: m[0].length, bank };
  }
  return best && best.bank;
}

/** 一张卡配哪一家的 logo 和颜色；没有回 null（黑卡）。 */
export function bankOfCard(card) {
  if (card.type === '车贷' || card.type === '房贷') return bankIn(card.name);
  return kindOfType(card.type) === 'other' ? null : bankOf(card.name) ?? bankIn(card.name);
}

/** 找银行：英文、中文、缩写都可以。kind：'credit'｜'debit'。回 { main：有这种卡的, other：其他 }，顺序照名单。 */
export function findBanks(q, kind) {
  const want = plain(q);
  const words = want.split(/\s+/);
  const hit = BANKS.filter((b) => words.every((w) => b.search.includes(w)) || plain(b.name).replace(/\s/g, '').startsWith(want));
  return { main: hit.filter((b) => b[kind]), other: hit.filter((b) => !b[kind]) };
}
