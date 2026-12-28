// 字很大、手机很窄的时候怎么换行（js/ui/dom.js 的 glue）：不剩一个字掉到下一行、不从词中间断、数字和单位不拆（用户 2026-12-28 第 5 样）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as dom from '../js/ui/dom.js';
import { plain } from './helpers/plain.js';

const WJ = String.fromCharCode(0x200d); // 零宽连接。不用 U+2060：有些中文语音会把它念成停顿，一个字一个字念（12-28 用 Mac 的语音量过，时间变两倍）
const NB = String.fromCharCode(0xa0);
const show = (s) => dom.glue(s).split(WJ).join('~').split(NB).join('_'); // ~＝这里不能断；_＝不能断的空格

test('他点名的几句：断在词跟词中间', () => {
  for (const [s, want] of [
    ['复制，去添加', '复~制，去~添~加'],
    ['打开快捷指令', '打~开快~捷~指~令'],
    ['添加快捷指令', '添~加快~捷~指~令'],
    ['用机器人写一句', '用~机~器~人写~一~句'],
    ['付完钱，账自己记好', '付~完~钱，账~自~己记~好'],
    ['用 TNG、Apple Pay 付完钱，账自己记好。', '用 TNG、Apple_Pay 付~完~钱，账~自~己~记~好。'],
  ]) assert.equal(show(s), want);
});

test('数字和单位、日期、时间不拆', () => {
  assert.match(show('RM 1,000 以上、同一天'), /^RM_1,000 以~上、/);
  assert.match(show('只有 iPhone 能用，要 iOS 27 以上。'), /要 iOS_27 以~上。$/);
  assert.match(show('一天最多 10 次。'), /最~多 10_次。$/);
  assert.match(show('原文留 14 天，号码先遮掉'), /留 14_天，/);
  assert.match(show('24 小时内最多'), /^24_小~时/);
  assert.match(show('再照图按 1、打开 2。'), /照~图按_1、打~开 2。$/);
  assert.equal(show('最近收到：今天下午 7:00'), '最~近收~到：今~天下~午_7:00');
  assert.match(show('最近收到：12 月 9 日下午 7:00'), /：12_月_9_日下~午_7:00$/);
});

test('一个字的词跟旁边的一起：后面没有字就跟前面；夹在引号旁边就跟着引号', () => {
  for (const [s, want] of [
    ['弄不好？', '弄~不~好？'], ['记完不留原文。', '记~完不~留原~文。'], ['多一笔，就是漏了。', '多~一~笔，就~是漏~了。'],
    ['按「再加一次」，重新贴。', '按~「再~加一~次」，重~新~贴。'], ['「自动记账」的「自动化」有没有关掉。', '「自~动记~账」~的「自~动~化」有~没~有关~掉。'],
    ['写着测试太多次', '写~着测~试太~多~次'], ['停用了', '停~用~了'], ['用 TNG 或 Apple Pay', '用 TNG_或 Apple_Pay'],
    ['认不出的交给 AI', '认~不~出~的交~给 AI'], ['按首页的机器人', '按~首~页~的机~器~人'], ['要换新的吗？', '要~换新~的~吗？'], ['有网络了再按', '有~网~络~了再~按'],
  ]) assert.equal(show(s), want);
});

test('分词不认得的词也不拆', () => {
  for (const w of ['密钥', '服务器', '服务商', '光标', '安卓', '机器人', '自动化', '付过钱', '这一页', '一分钟', '一小时', '第一则', '那一格', '那一笔', '有没有', '认不出']) {
    assert.ok(show(`看${w}里面`).includes([...w].join('~')), show(`看${w}里面`));
  }
});

test('只多了看不见的字元，字一个不变；空的、只有一个字照旧', () => {
  for (const s of ['会传给记账服务器的：TNG 和钱包里有小数点的通知，连标题、时间和 App 名字一起。记完不留原文。', '', '好', 'TNG、Apple Pay 都行', '暂停中']) assert.equal(plain(dom.glue(s)), s);
});

test('放的是零宽连接，不是 U+2060（读屏会念得很慢）', () => {
  const s = dom.glue('付完钱，账自己记好，RM 1,000 以上先问你');
  assert.ok(s.includes(WJ));
  assert.ok(!s.includes(String.fromCharCode(0x2060)) && !s.includes(String.fromCharCode(0x200b)));
});

test('旧手机没有分词：点名的词和数字还是不拆，其他照旧', async () => {
  const keep = Intl.Segmenter;
  delete Intl.Segmenter;
  try {
    const old = await import('../js/ui/dom.js?old');
    const s = old.glue('打开快捷指令，留 14 天。你好世界');
    assert.equal(s.split(WJ).join('~').split(NB).join('_'), '打开快~捷~指~令，留 14_天。你好世界');
  } finally { Intl.Segmenter = keep; }
});
