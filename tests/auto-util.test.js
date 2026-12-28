// TNG 自动记账 Task 4：_shared/auto-util.ts（密钥、通知时间、去重 hash、来源）纯函数。
// 测试资料全是假的（假店名、假密钥）；不连网。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  AUTO_KEY_PREFIX, autoKeyNew, autoKeyOk, autoKeyHash, autoAtSec, autoDedupeHash, autoSrc,
} from '../supabase/functions/_shared/auto-util.ts';
import { SHARED_IMPORT_FORBIDDEN } from '../scripts/build-functions.mjs';

const HEX64 = /^[0-9a-f]{64}$/;
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

test('_shared/auto-util.ts 不 import 别的档（打包规则）', () => {
  const src = readFileSync(new URL('../supabase/functions/_shared/auto-util.ts', import.meta.url), 'utf8');
  assert.equal(SHARED_IMPORT_FORBIDDEN.test(src), false);
});

// ---------- 密钥 ----------
test('密钥前缀一字不差', () => assert.equal(AUTO_KEY_PREFIX, 'jza_'));

test('autoKeyNew：固定 rand → 固定字串（base64url、24 bytes、共 36 字），rand 被要 24 bytes', () => {
  const asked = [];
  const bytes = Uint8Array.from({ length: 24 }, (_, i) => (i * 11) % 256);
  const k = autoKeyNew((n) => { asked.push(n); return bytes; });
  assert.deepEqual(asked, [24]);
  assert.equal(k, 'jza_AAsWISw3Qk1YY255hI-apbC7xtHc5_L9');
  assert.equal(k, 'jza_' + Buffer.from(bytes).toString('base64url')); // 和 node 自己的 base64url 对照
  assert.equal(k.length, 36);
  assert.equal(autoKeyOk(k), true);
});

test('autoKeyNew：是 base64url 不是 base64（+ 变 -、/ 变 _、没有 =）', () => {
  assert.equal(autoKeyNew(() => new Uint8Array(24).fill(0xff)), 'jza_' + '_'.repeat(32));
  const minus = new Uint8Array(24);
  for (let i = 0; i < 24; i += 3) minus.set([0xfb, 0xef, 0xbe], i);
  assert.equal(autoKeyNew(() => minus), 'jza_' + '-'.repeat(32));
});

test('autoKeyNew：没给 rand 就用 crypto.getRandomValues（24 bytes）', () => {
  const orig = globalThis.crypto.getRandomValues;
  const lens = [];
  globalThis.crypto.getRandomValues = (a) => { lens.push(a.length); a.fill(0xff); return a; };
  let k;
  try { k = autoKeyNew(); } finally { delete globalThis.crypto.getRandomValues; }
  assert.equal(globalThis.crypto.getRandomValues, orig); // 已还原
  assert.deepEqual(lens, [24]);
  assert.equal(k, 'jza_' + '_'.repeat(32));
});

test('autoKeyNew：真的乱数，每次不同而且合格', () => {
  const a = autoKeyNew();
  const b = autoKeyNew();
  assert.equal(autoKeyOk(a), true);
  assert.equal(autoKeyOk(b), true);
  assert.notEqual(a, b);
});

test('autoKeyNew：rand 给的不是 24 个 byte 的 Uint8Array → 丢错', () => {
  assert.throws(() => autoKeyNew(() => new Uint8Array(23)));
  assert.throws(() => autoKeyNew(() => new Uint8Array(25)));
  assert.throws(() => autoKeyNew(() => Array(24).fill(1)));
  assert.throws(() => autoKeyNew(() => undefined));
});

test('autoKeyOk：jza_ ＋ 32 个 base64url 字才算', () => {
  for (const k of ['jza_' + 'A'.repeat(32), 'jza_' + 'z9-_'.repeat(8), 'jza_AAsWISw3Qk1YY255hI-apbC7xtHc5_L9']) {
    assert.equal(autoKeyOk(k), true, k);
  }
});

test('autoKeyOk：长度、前缀、字元不对都是假', () => {
  for (const k of [
    'jza_short', 'tng_' + 'A'.repeat(32), 'JZA_' + 'A'.repeat(32), 'jza' + 'A'.repeat(33),
    'jza_' + 'A'.repeat(31), 'jza_' + 'A'.repeat(33), '',
    'jza_' + 'A'.repeat(31) + '+', 'jza_' + 'A'.repeat(31) + '/', 'jza_' + 'A'.repeat(31) + '=',
    'jza_' + 'A'.repeat(31) + '中', 'jza_' + 'A'.repeat(15) + ' ' + 'A'.repeat(16),
    ' jza_' + 'A'.repeat(32), 'jza_' + 'A'.repeat(32) + ' ', 'jza_' + 'A'.repeat(32) + '\n',
  ]) {
    assert.equal(autoKeyOk(k), false, JSON.stringify(k));
  }
});

test('autoKeyOk：不是字串一律假（阵列不能被转成字串混过去）', () => {
  for (const k of [undefined, null, 123, {}, ['jza_' + 'A'.repeat(32)], { toString: () => 'jza_' + 'A'.repeat(32) }]) {
    assert.equal(autoKeyOk(k), false, String(k));
  }
});

test('autoKeyHash：sha256 小写 64 位 hex（已知值）', async () => {
  assert.equal(await autoKeyHash('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await autoKeyHash(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const k = 'jza_AAsWISw3Qk1YY255hI-apbC7xtHc5_L9';
  const h = await autoKeyHash(k);
  assert.match(h, HEX64);
  assert.equal(h, sha(k));
  assert.notEqual(h, k);
  assert.equal(await autoKeyHash('假的中文'), sha('假的中文')); // UTF-8
});

test('autoKeyHash：不是字串 → 丢错（不悄悄算空字串的 hash）', async () => {
  for (const k of [undefined, null, 123, ['abc']]) {
    await assert.rejects(() => autoKeyHash(k), TypeError, String(k));
  }
});

// ---------- 通知时间 at ----------
const AT = 1796127303;        // 2026-12-01T20:15:03+08:00 ＝ 2026-12-01T12:15:03Z
const NOW = AT + 60;          // 服务器现在：通知一分钟后
const iso = (sec) => {
  const s = new Date(sec * 1000).toISOString().replace('.000Z', 'Z');
  assert.match(s, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  return s;
};

test('autoAtSec：带秒＋时区 → 正确秒数', () => {
  assert.equal(autoAtSec('2026-12-01T20:15:03+08:00', NOW), AT);
});

test('autoAtSec：同一时刻的其他写法都认得', () => {
  for (const s of [
    '2026-12-01T12:15:03Z', '2026-12-01T12:15:03z', '2026-12-01T20:15:03+0800', '2026-12-01T20:15:03+08',
    '2026-12-01T07:15:03-05:00', '2026-12-01T12:15:03+00:00', '2026-12-01 20:15:03+08:00',
    '2026-12-01T20:15:03.789+08:00', '2026-12-01T20:15:03.999+08:00', // 小数秒无条件舍去
  ]) {
    assert.equal(autoAtSec(s, NOW), AT, s);
  }
});

test('autoAtSec：不带秒、只有日期、没时区 → null', () => {
  for (const s of [
    '2026-12-01T20:15+08:00', '2026-12-01T20:15Z', '2026-12-01', '2026-12-01T20:15:03', '2026-12-01 20:15:03',
    '2026-12-01T20:15:03.5', '2026-12-01T20+08:00',
    // 没时区：不管当成 UTC、马来西亚或纽约当地时间，下面总有一个落在时间窗内，不能靠时间窗挡掉
    '2026-12-01T12:15:03', '2026-12-01T07:15:03', '2026-12-01 12:15:03', '2026-12-01T12:15:03.5',
  ]) {
    assert.equal(autoAtSec(s, NOW), null, s);
  }
});

test('autoAtSec：看不懂 → null', () => {
  for (const s of [
    '', 'garbage', 'Dec 1, 2026 at 8:15:03 PM', '2026-12-01T20:15:03+08:00 ', ' 2026-12-01T20:15:03+08:00',
    '2026-12-01T20:15:03+08:00\n', '２０２６-12-01T20:15:03+08:00', '2026-12-01T20:15:03.+08:00',
    '2026/12/01T20:15:03+08:00', '2026-12-01T20:15:03+8:00', '+2026-12-01T20:15:03+08:00',
  ]) {
    assert.equal(autoAtSec(s, NOW), null, JSON.stringify(s));
  }
});

test('autoAtSec：不存在的日期／时间不能「进位」混过去（都在时间窗内）', () => {
  for (const s of [
    '2026-11-31T20:00:00+08:00', // 11 月没有 31 日（会变 12-01）
    '2026-12-00T20:15:03+08:00', // 0 日
    '2027-00-01T20:15:03+08:00', // 0 月（会变 2026-12-01，刚好等于 AT）
    '2026-11-30T24:00:00+08:00', // 24 时
    '2026-12-01T19:60:00+08:00', // 60 分
    '2026-12-01T20:14:60+08:00', // 60 秒
    '2026-12-01T21:15:03+08:60', // 时区 60 分
    '2026-12-02T12:15:03+24:00', // 时区 24 时
  ]) {
    assert.equal(autoAtSec(s, NOW), null, s);
  }
});

test('autoAtSec：时间窗＝现在 −3 天 ～ 现在 +300 秒（含两端）', () => {
  assert.equal(autoAtSec(iso(NOW - 259200), NOW), NOW - 259200);
  assert.equal(autoAtSec(iso(NOW - 259201), NOW), null);
  assert.equal(autoAtSec(iso(NOW + 300), NOW), NOW + 300);
  assert.equal(autoAtSec(iso(NOW + 301), NOW), null);
  assert.equal(autoAtSec(iso(NOW), NOW), NOW);
});

test('autoAtSec：4 天前、10 分钟后 → null', () => {
  assert.equal(autoAtSec(iso(NOW - 4 * 86400), NOW), null);
  assert.equal(autoAtSec(iso(NOW + 600), NOW), null);
});

test('autoAtSec：at 不是字串 → null', () => {
  for (const v of [AT, AT * 1000, null, undefined, new Date(AT * 1000), {}, ['2026-12-01T20:15:03+08:00']]) {
    assert.equal(autoAtSec(v, NOW), null, String(v));
  }
});

test('autoAtSec：nowSec 不是有限数字 → null', () => {
  for (const n of [NaN, Infinity, undefined, null, String(NOW)]) {
    assert.equal(autoAtSec('2026-12-01T20:15:03+08:00', n), null, String(n));
  }
});

// ---------- 去重 hash ----------
const TXT = '您已支付了RM6.90给 FAKE KOPI 小店';

test('autoDedupeHash：＝ sha256 小写 hex of `${atSec ?? \'\'}\\n${normText}`', async () => {
  const h = await autoDedupeHash(TXT, AT);
  assert.match(h, HEX64);
  assert.equal(h, sha(`${AT}\n${TXT}`));
  const h0 = await autoDedupeHash(TXT, null);
  assert.match(h0, HEX64);
  assert.equal(h0, sha(`\n${TXT}`));
});

test('autoDedupeHash：同输入同输出；atSec null 与有值不同；正文不同就不同', async () => {
  assert.equal(await autoDedupeHash(TXT, AT), await autoDedupeHash(TXT, AT));
  assert.equal(await autoDedupeHash(TXT, null), await autoDedupeHash(TXT, null));
  assert.notEqual(await autoDedupeHash(TXT, null), await autoDedupeHash(TXT, AT));
  assert.notEqual(await autoDedupeHash(TXT, AT), await autoDedupeHash(TXT, AT + 1));
  assert.notEqual(await autoDedupeHash(TXT, AT), await autoDedupeHash(TXT + '。', AT));
});

test('autoDedupeHash：正文不是字串、atSec 不是整数也不是 null → 丢错', async () => {
  for (const t of [undefined, null, 123]) await assert.rejects(() => autoDedupeHash(t, AT), TypeError, String(t));
  for (const a of [NaN, 1.5, Infinity, String(AT)]) await assert.rejects(() => autoDedupeHash(TXT, a), TypeError, String(a));
});

// ---------- 来源 ----------
test('autoSrc：含 tng（不分大小写）或 Touch \'n Go → tng', () => {
  for (const s of ['TNG eWallet', 'tng', 'My TnG', "Touch 'n Go eWallet", 'Touch n Go', 'TOUCHNGO', 'Touch ’n Go eWallet']) {
    assert.equal(autoSrc(s), 'tng', s);
  }
});

test('autoSrc：App Store 官方名称「Touch ‘n Go eWallet」（左单引号 U+2018、没有 tng 字样）→ tng', () => {
  const official = 'Touch ‘n Go eWallet';
  assert.equal(official.codePointAt(6), 0x2018); // 确认真的是左单引号，不是直撇号
  assert.equal(/tng/i.test(official), false);
  assert.equal(autoSrc(official), 'tng');
});

test('autoSrc：Touch n Go 中间的撇号各种写法、前后可有空格 → tng', () => {
  for (const q of ['', "'", '‘', '’', 'ʼ', '`', '´']) {
    for (const s of [`Touch ${q}n Go`, `Touch ${q} n Go`, `Touch${q}n Go eWallet`, `touch  ${q}  n  go`]) {
      assert.equal(autoSrc(s), 'tng', JSON.stringify(s));
    }
  }
  assert.equal(autoSrc('Touch ʼn Go'), 'tng');
  assert.equal(autoSrc('Touch n Go'), 'tng');
});

test('autoSrc：名称里夹零宽字元也认得', () => {
  assert.equal(autoSrc('Touch\u200B ‘n\u2060 Go'), 'tng');
  assert.equal(autoSrc('T\u200DNG eWallet'), 'tng');
  for (const z of ['\u200B', '\u200C', '\u200D', '\u2060', '\uFEFF']) {
    assert.equal(autoSrc(`T${z}NG eWallet`), 'tng', z.codePointAt(0).toString(16)); // 夹在字中间，trim 与 \s 帮不上
  }
});

test('autoSrc：空的、只有空白、不是字串 → missing', () => {
  for (const s of ['', '   ', undefined, null, 123, {}, ['TNG']]) assert.equal(autoSrc(s), 'missing', String(s));
});

test('autoSrc：只有零宽字元（或夹空白）→ missing', () => {
  for (const s of ['\u200B', '\u200C', '\u200D', '\u2060', '\uFEFF', '\u200B\u200C\u200D\u2060\uFEFF', ' \u200B ', '\u200B\n\u2060']) {
    assert.equal(autoSrc(s), 'missing', JSON.stringify(s));
  }
});

test('autoSrc：其他 App → other', () => {
  for (const s of ['FakeBank', 'Touch', 'Go', 'Messages']) assert.equal(autoSrc(s), 'other', s);
});

// 第一批 Task 3（设计 §5.3）：钱包 App（Apple Pay 付款通知）→ applepay。
// 去掉零宽字元、头尾空白后「整个等于」钱包名称（不分大小写）才算；TNG 的名称里有「eWallet」，一定先认成 TNG。
// 零宽字元用码位组（不在原始码放看不见的字元）
const ZW = (cp) => String.fromCodePoint(cp);
test('autoSrc：钱包 App 的名称（整个等于，不分大小写，头尾空白、零宽字元拿掉）→ applepay', () => {
  for (const s of ['Wallet', '钱包', '錢包', '銀包', 'Apple Wallet', ' wallet ', 'WALLET', 'apple wallet', 'APPLE WALLET', '\t钱包\n']) {
    assert.equal(autoSrc(s), 'applepay', JSON.stringify(s));
  }
  // 零宽字元包着、夹在中间（U+200B、U+200C、U+200D、U+2060、U+FEFF）
  for (const z of [0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]) {
    assert.equal(autoSrc(ZW(z) + 'Wallet' + ZW(z)), 'applepay', z.toString(16));
    assert.equal(autoSrc('Wal' + ZW(z) + 'let'), 'applepay', z.toString(16));
    assert.equal(autoSrc(ZW(z) + '钱包'), 'applepay', z.toString(16));
  }
});

test('autoSrc：TNG 的名称里有「eWallet」→ 照旧 tng，绝不是 applepay（Review Focus 1）', () => {
  for (const s of ['TNG eWallet', "Touch 'n Go eWallet", 'Touch ' + ZW(0x2018) + 'n Go eWallet', 'TNG Wallet', 'tng wallet']) {
    assert.equal(autoSrc(s), 'tng', s);
  }
});

test('autoSrc：只是「包含」wallet、或多一个字 → other（不是 applepay）', () => {
  for (const s of ['Fake Wallet App', 'Wallets', 'FakeBank', 'eWallet', 'My Wallet', 'Wallet App', '钱包App', '我的钱包', '銀包App', '我的銀包']) {
    assert.equal(autoSrc(s), 'other', s);
  }
});
