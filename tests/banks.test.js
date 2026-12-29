// 45 家银行的名单、找法、卡的颜色（js/banks.js）和官方 logo 的档（icons/banks，用户 2026-12-29）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { BANKS, BLACK_CARD, bankIn, bankOf, bankOfCard, findBanks, logoSrc } from '../js/banks.js';
import { CARD_NAME_MAX, buildCard } from '../js/cards.js';

const names = (list) => list.map((b) => b.name);

test('45 家一家都不能少：代号、名称都不重复，名称放得进卡片名称', () => {
  assert.equal(BANKS.length, 45);
  assert.equal(new Set(BANKS.map((b) => b.code)).size, 45);
  assert.equal(new Set(names(BANKS).map((n) => n.toLowerCase())).size, 45);
  for (const b of BANKS) {
    assert.ok(b.name === b.name.trim() && [...b.name].length <= CARD_NAME_MAX, b.name);
    assert.equal(buildCard({ name: b.name, type: '信用卡', dueKind: 'none' }, null, { now: new Date(0), uuid: () => 'x', today: '2026-12-25' }).name, b.name, '存得进去、一字不差');
  }
  assert.ok(Object.isFrozen(BANKS) && BANKS.every((b) => Object.isFrozen(b)));
});

test('名单的指纹：名称、代号、搜寻字、有没有发 Credit／Debit，不小心改到一个字就会红', () => {
  const plain = BANKS.map(({ code, name, search, credit, debit }) => ({ code, name, search, credit, debit }));
  assert.equal(createHash('sha256').update(JSON.stringify(plain)).digest('hex'), 'a362aeb82cde6220d6ae2331c090aac7021ba6ee56203fbe161c1ce17d1d6826');
});

// ---------- 卡的颜色：[亮, 主色, 深, 字, 小字] ----------
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (c) => { const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const white = (c, k) => c.map((v) => v + (255 - v) * k);

test('每家的五个颜色：字、小字压在主色上看得清（4.5）；字压在右上最亮的地方也有 3.3；深字的卡，压在深的那头也有 4.5', () => {
  for (const [who, card] of [...BANKS.map((b) => [b.code, b.card]), ['黑卡', BLACK_CARD]]) {
    assert.equal(card.length, 5, who);
    for (const c of card) assert.match(c, /^#[0-9A-F]{6}$/, who);
    const [lit, main, deep, ink, sub] = card.map(rgb);
    const dark = lum(ink) < 0.2;
    assert.ok(contrast(ink, main) >= 4.5, `${who} 字 ${contrast(ink, main).toFixed(2)}`);
    assert.ok(contrast(sub, main) >= 4.5, `${who} 小字 ${contrast(sub, main).toFixed(2)}`);
    assert.ok(contrast(ink, white(lit, dark ? 0.55 : 0.15)) >= 3.3, `${who} 右上 ${contrast(ink, white(lit, dark ? 0.55 : 0.15)).toFixed(2)}`);
    if (dark) assert.ok(contrast(ink, deep) >= 4.5, `${who} 深的那头 ${contrast(ink, deep).toFixed(2)}`);
    assert.ok(lum(lit) > lum(main) && lum(main) > lum(deep), `${who} 亮＞主色＞深`);
  }
  assert.ok(Object.isFrozen(BLACK_CARD) && BANKS.every((b) => Object.isFrozen(b.card)));
});

test('卡的颜色跟着银行走：CIMB 是红的、Maybank 是黄的、RHB 是蓝的', () => {
  const main = (code) => rgb(BANKS.find((b) => b.code === code).card[1]);
  const [cimb, may, rhb] = ['CIMB', 'MBB', 'RHB'].map(main);
  assert.ok(cimb[0] > 200 && cimb[1] < 60 && cimb[2] < 60, 'CIMB');
  assert.ok(may[0] > 240 && may[1] > 170 && may[2] < 60, 'Maybank');
  assert.ok(rhb[2] > 150 && rhb[0] < 60, 'RHB');
});

test('Maybank 深的那头、卡面的光照样稿的暖橘色（压深官方黄会偏暗黄），主色照官方的；别家的光就用自己的深色，不另外写', () => {
  const may = BANKS.find((b) => b.code === 'MBB');
  assert.deepEqual([may.card[1], may.card[2], may.wave], ['#FDC301', '#F3AF10', '#EE9A00']);
  assert.ok(contrast(rgb(may.card[3]), rgb(may.wave)) >= 4.5, '字压在光上');
  assert.deepEqual(BANKS.filter((b) => 'wave' in b), [may]);
});

// ---------- 官方 logo ----------
const file = (p) => new URL(`../${p}`, import.meta.url);

test('每家都有一张官方 logo：144×144 的 WebP、10 KB 以内；来源写在 licenses/bank-logos.txt，一家都不漏', () => {
  const note = readFileSync(file('licenses/bank-logos.txt'), 'utf8');
  assert.match(note, /各银行的商标[\s\S]*没有合作关系/);
  for (const b of BANKS) {
    const src = logoSrc(b);
    assert.equal(src, `./icons/banks/${b.code.toLowerCase()}.webp`);
    assert.ok(existsSync(file(src.slice(2))), src);
    const buf = readFileSync(file(src.slice(2)));
    assert.equal(buf.toString('latin1', 0, 4) + buf.toString('latin1', 8, 12), 'RIFFWEBP', src);
    const kind = buf.toString('latin1', 12, 16);
    const size = kind === 'VP8L' ? [(buf.readUInt32LE(21) & 0x3FFF) + 1, ((buf.readUInt32LE(21) >> 14) & 0x3FFF) + 1]
      : kind === 'VP8X' ? [buf.readUIntLE(24, 3) + 1, buf.readUIntLE(27, 3) + 1] : [buf.readUInt16LE(26) & 0x3FFF, buf.readUInt16LE(28) & 0x3FFF];
    assert.deepEqual(size, [144, 144], src);
    assert.ok(buf.length <= 10240, `${src} ${buf.length}`);
    const at = note.indexOf(`\n${b.code}  ${b.name}\n`);
    assert.ok(at > 0 && /^\n[^\n]+\n[^\n]*\.webp[^\n]*\n  来源：https?:\/\/\S+/.test(note.slice(at)), `${b.code} 没写来源`);
  }
});

test('bankOf：名称一样就认得（不管大小写、前后空白、全形半形）；不猜', () => {
  for (const b of BANKS) assert.equal(bankOf(b.name), b);
  assert.equal(bankOf(' maybank ').code, 'MBB');
  assert.equal(bankOf('ＨＳＢＣ').code, 'HSBC');
  for (const n of ['CIMB', 'Maybank 车贷', '我的 Maybank', 'MBB', '', '  ', 'constructor', null, undefined, 5]) assert.equal(bankOf(n), null, String(n));
});

test('findBanks：没打字＝全部，先列有这种卡的、再列其他；两边加起来都是 45，顺序照名单', () => {
  for (const kind of ['credit', 'debit']) {
    for (const q of ['', '   ']) {
      const { main, other } = findBanks(q, kind);
      assert.deepEqual(main, BANKS.filter((b) => b[kind]));
      assert.deepEqual(other, BANKS.filter((b) => !b[kind]));
    }
  }
  assert.deepEqual(names(findBanks('gxbank', 'credit').other), ['GXBank']);
  assert.deepEqual(names(findBanks('gxbank', 'debit').main), ['GXBank']);
  assert.deepEqual(names(findBanks('aeon credit', 'credit').main), ['AEON Credit']);
  assert.deepEqual(names(findBanks('aeon credit', 'debit').other), ['AEON Credit']);
});

test('findBanks：英文、中文、缩写都找得到；大小写、全形、前后空白、名称中间没打空格也行；找不到两边都空', () => {
  const all = (q) => { const { main, other } = findBanks(q, 'credit'); return names([...main, ...other]); };
  assert.deepEqual(all('mbb'), ['Maybank']);
  assert.deepEqual(all(' 大众 '), ['Public Bank']);
  assert.deepEqual(all('ＣＩＭＢ'), ['CIMB Bank']);
  assert.deepEqual(all('PublicBank'), ['Public Bank']);
  assert.deepEqual(all('hongleong'), ['Hong Leong Bank']);
  assert.deepEqual(all('hlb bank'), ['Hong Leong Bank']);
  assert.deepEqual(all('渣打'), ['Standard Chartered']);
  assert.deepEqual(all('j.p.'), ['J.P. Morgan']);
  assert.deepEqual(all('xyz'), []);
});

// ---------- 自己打的名字（Credit、Debit、车贷、房贷）：看里面写了哪一家 ----------
test('bankIn：名字里写着银行全名、大家真的会写的简称都认得；中文要写「○○银行」「○○回教银行」；写了两家，先写的那家算', () => {
  const at = (name) => bankIn(name)?.code ?? null;
  for (const [name, code] of [
    ['Public Bank 车贷', 'PBB'], ['RHB 房贷', 'RHB'], ['房贷RHB', 'RHB'], ['public bank myvi', 'PBB'], ['Public 车贷', 'PBB'], ['PBB 车贷', 'PBB'],
    ['Maybank Islamic 房贷', 'MBB'], ['MBB 房贷', 'MBB'], ['CIMB 车贷', 'CIMB'], ['Hong Leong 车贷', 'HLB'], ['HLB 车贷', 'HLB'], ['ＡmＢank 车贷', 'AMB'],
    ['Affin 车贷', 'AFB'], ['Bank Rakyat 房贷', 'BR'], ['AEON Credit 车贷', 'AC'], ['AEON Bank 车贷', 'AEON'], ['Bank Muamalat Indonesia 房贷', 'BMI'], ['Muamalat 房贷', 'BM'],
    ['Standard Chartered 房贷', 'SC'], ['房贷（OCBC）', 'OCBC'], ['J.P. Morgan 房贷', 'JPM'],
    ['大众银行车贷', 'PBB'], ['丰隆银行 房贷', 'HLB'], ['中国银行房贷', 'BOC'], ['中国建设银行房贷', 'CCB'], ['回教银行房贷', 'BI'],
    ['大众回教银行房贷', 'PBB'], ['丰隆回教银行车贷', 'HLB'], ['联昌伊斯兰银行房贷', 'CIMB'], ['CIMB Bank Islam 车贷', 'CIMB'], ['RHB Bank Islam 房贷', 'RHB'],
    ['RHB 2', 'RHB'], ['RHB 转 Maybank 房贷', 'RHB'],
    ['马来西亚回教银行房贷', 'BI'], ['房贷（伊斯兰银行）', 'BI'], ['农业银行房贷', 'AGRO'], ['马来西亚农业银行 房贷', 'AGRO'],
  ]) assert.equal(at(name), code, name);
  for (const b of BANKS) if (b.code !== 'KNG') assert.equal(bankIn(`${b.name} 车贷`), b, b.name);
});

test('bankIn：不猜。车的牌子、地名、车牌、只是字里面有几个一样的字母、App 自己取的代号都不算', () => {
  for (const name of ['Myvi 车贷', '新家房贷', '大众车贷', '三菱车贷', 'BM 房贷', 'PD 房贷', 'Bangkok 房贷', 'Boosted 车贷', 'Honda City 车贷', 'SCOOTER', 'Republic 房贷', 'Islam 房贷', 'Affinity 房贷', 'Publicity 车贷',
    'Rakyat 房贷', 'Perumahan Rakyat 房贷', 'Amanah Rakyat 车贷', 'PBB-8888 车贷', 'PBB  8888 车贷', 'PBB - 8888 车贷',
    'BNP 1234 车贷', 'KAF 88 车贷', 'BBL 520 车贷', 'PBB 8888 车贷', 'BSN1234', 'BST 车贷', 'Kenanga 房贷', 'Taman Kenanga', 'AEON 车贷',
    '联昌国际回教银行房贷', '国贸伊斯兰银行房贷', '中国农业银行房贷', // 前面还有字的是别家
    '', '  ', 'constructor', null, undefined, 5]) assert.equal(bankIn(name), null, String(name));
});

test('bankOfCard：Credit、Debit、车贷、房贷都看名字里有没有写；保险、自己打的类型一律没有', () => {
  const at = (name, type) => bankOfCard({ name, type })?.code ?? null;
  assert.deepEqual([at('Maybank', '信用卡'), at('GXBank', '借记卡')], ['MBB', 'GX']);
  for (const type of ['信用卡', '借记卡']) {
    for (const b of BANKS) assert.equal(bankOfCard({ name: b.name, type }), b, `从名单选的照旧：${b.name}`);
    for (const [name, code] of [['Maybank Visa', 'MBB'], ['我的 Maybank', 'MBB'], ['CIMB', 'CIMB'], ['PBB Visa', 'PBB'], ['大众银行', 'PBB'], ['RHB 转 Maybank', 'RHB']]) assert.equal(at(name, type), code, name);
    for (const name of ['TNG Visa', 'AEON 卡', 'SC 卡', '大众', 'Kenanga Visa', 'PBB 8888', '备用卡']) assert.equal(at(name, type), null, `认不出的照旧黑卡：${name}`);
  }
  assert.deepEqual([at('Public Bank 车贷', '车贷'), at('RHB 房贷', '房贷'), at('Myvi 车贷', '车贷')], ['PBB', 'RHB', null]);
  assert.deepEqual([at('Maybank', '保险'), at('Maybank', '手机分期'), at('Maybank 车贷', '其他')], [null, null, null]);
});
