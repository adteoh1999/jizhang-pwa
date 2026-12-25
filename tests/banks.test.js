// 45 家银行的名单与找法（js/banks.js）。资料照设计的 banks.json（2026-12-24 选定）逐栏抄进来，用指纹锁住；小牌子不是银行真的 logo。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BANKS, bankOf, findBanks } from '../js/banks.js';
import { CARD_NAME_MAX, buildCard } from '../js/cards.js';

const names = (list) => list.map((b) => b.name);

test('45 家一家都不能少：代号、名称都不重复，名称放得进卡片名称，画牌子要的栏位齐全', () => {
  assert.equal(BANKS.length, 45);
  assert.equal(new Set(BANKS.map((b) => b.code)).size, 45);
  assert.equal(new Set(names(BANKS).map((n) => n.toLowerCase())).size, 45);
  for (const b of BANKS) {
    assert.ok(b.name === b.name.trim() && [...b.name].length <= CARD_NAME_MAX, b.name);
    for (const k of ['bg', 'text', 'shape']) assert.match(b[k], /^#[0-9A-F]{6}$/, `${b.code} ${k}`);
    assert.match(b.path, /^M[0-9A-Za-z .,-]+z$/i, `${b.code} path`);
    assert.equal(buildCard({ name: b.name, type: '信用卡', dueKind: 'none' }, null, { now: new Date(0), uuid: () => 'x', today: '2026-12-25' }).name, b.name, '存得进去、一字不差');
    assert.ok([13, 16.5, 20].includes(b.fontSize), `${b.code} fontSize`);
  }
  assert.ok(Object.isFrozen(BANKS) && BANKS.every((b) => Object.isFrozen(b)));
});

test('整份名单的指纹：跟设计的 banks.json 逐栏比过；不小心改到一个字就会红', () => {
  assert.equal(createHash('sha256').update(JSON.stringify(BANKS)).digest('hex'), 'cb1ea5899a992400b518b9ea75c25d7a1e256a5f14981fff77881c3762c893ef');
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
