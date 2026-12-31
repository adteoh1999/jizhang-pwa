// 「AI 记账」整页：认不出分类的问 AI（v6.0：好几笔就一笔问一次、同时问）。规则照 v5.0：先存好再问、2 秒没回先出卡、他自己改过的不换、问过一次同意就不再问。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { flush, said } from './helpers/pocket-ui.js';
import { fire } from './helpers/fake-dom.js';
import { page, old, fakeAi, said1, slowAi, TODAY } from './helpers/ai-page.js';
import { createAiNote } from '../js/ai-note.js';

const NO = '不用，放「其他」';
const SOLO = '分类不对，按一下就能改';
const EACH = '按一笔就能改分类';
const BTN = '.aip-ask-two button';
const cats = (s) => s.rows().map((r) => r[0]);
const happy = (s) => s.bot().classList.contains('is-happy');

test('自己认得出的、只写了金额的：不问 AI，也不出现说明', async (t) => {
  for (const v of ['zus 6.9', '12', 'zus 6.9, toll 3']) {
    await page(t, async (s) => {
      await s.send(v);
      assert.deepEqual([s.ai.asked, s.q('.aip-ask').length, s.q('.aip-item').length > 0], [[], 0, true], v);
    }, { ai: fakeAi(null) });
  }
});

test('第一次认不出：账先存在「其他」、一个字都没送出；说明在答案卡里、读屏念；按［可以］才记住同意、才问，下次直接问', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  assert.deepEqual([s.mine().map((r) => r.category_id), s.ai.asked, s.q('.aip-item').length], [['other'], [], 0]);
  assert.deepEqual(['.aip-ask-title .aip-bit', '.aip-ask-text .aip-bit'].map(s.text), [['这句我认不出，', '想问 AI。'], ['你写的字和分类名称会交给 AI 服务商，', '一般最多留 30 天。']], '放不下时一小句一小句换行');
  assert.deepEqual([s.text('.aip-ask-title'), s.text('.aip-ask-text'), s.text(BTN)], [['这句我认不出，想问 AI。'], ['你写的字和分类名称会交给 AI 服务商，一般最多留 30 天。'], ['可以', NO]]);
  assert.ok(s.dom.textOf(s.q('.aip-ask-text')[0]).includes(`30${String.fromCharCode(0xa0)}天。`), '「30 天」不拆成两行');
  assert.ok(s.q('.aip-card')[0].contains(s.q('.aip-ask')[0]));
  assert.equal(said(), '这句我认不出，想问 AI。你写的字和分类名称会交给 AI 服务商，一般最多留 30 天。');
  assert.equal(s.mood(), null, '在等他，不是在想');
  s.click(BTN, '可以');
  await flush();
  assert.deepEqual([s.text('.aip-wait'), s.mood(), s.ai.saved], [['在记'], 'think', [true]]);
  assert.deepEqual(s.ai.asked.map((q) => q.text), ['Wira 6.90']);
  await s.wait();
  assert.deepEqual([cats(s), s.tips(), s.mine()[0].category_id], [['餐饮'], [SOLO], 'food']);
  await s.send('batu 3');
  assert.deepEqual([s.ai.asked.length, s.q('.aip-ask').length, cats(s)], [2, 0, ['餐饮', '购物']]);
}, { ai: fakeAi(null, [said1('food'), said1('shopping')]) }));

test('好几笔有两笔认不出：先一起存好，一笔问一次、同时问；认得出的不问', (t) => page(t, async (s) => {
  await s.send('wira 6.9, zus 5, batu 3');
  assert.deepEqual([s.text('.aip-ask-title'), s.mine().length], [['有的我认不出，想问 AI。'], 3]);
  s.click(BTN, '可以');
  await flush();
  assert.deepEqual(s.ai.asked.map((q) => q.text), ['Wira 6.90', 'Batu 3.00']);
  s.ai.answer(said1('fun'));
  s.ai.answer(said1('shopping'));
  await s.wait();
  assert.deepEqual([cats(s), s.tips()], [['娱乐', '餐饮', '购物'], [EACH]]);
}, { ai: slowAi(null) }));

test('按［不用］：没问、没记住、出卡、底下是平常那句；下一句认不出再问一次', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  s.click(BTN, NO);
  await s.wait();
  assert.deepEqual([s.ai.asked, s.ai.saved, cats(s), s.tips()], [[], [], ['其他'], [SOLO]]);
  await s.send('batu 3');
  assert.deepEqual([s.q('.aip-ask').length, s.q('.aip-item').length], [1, 1]);
}, { ai: fakeAi(null) }));

test('说明还没按就又写一句认不出的：说明只有一个、搬到最新那张卡（字也照那张）、旧的写「在记」；按一次两句都照办', async (t) => {
  for (const [label, n] of [['可以', 3], [NO, 0]]) {
    await page(t, async (s) => {
      await s.send('wira 6.9');
      said();
      await s.send('batu 3, cap 4');
      assert.equal(said(), '', '同一段说明不念第二次');
      const cards = s.q('.aip-card');
      assert.deepEqual([s.q('.aip-ask').length, cards[1].contains(s.q('.aip-ask')[0]), s.text('.aip-ask-title'), cards[0].querySelectorAll('.aip-wait').length], [1, true, ['有的我认不出，想问 AI。'], 1]);
      s.click(BTN, label);
      await s.wait();
      assert.deepEqual([s.ai.asked.length, s.ai.saved, s.q('.aip-item').length, s.q('.aip-ask').length], [n, n ? [true] : [], 3, 0]);
    }, { ai: fakeAi(null) });
  }
});

test('后面那句先想好：说明在它那张卡上，前面那句晚到也不搬回去、不再念', (t) => page(t, async (s) => {
  s.type(s.input(), 'wira 6.9');
  s.enter();
  await flush();
  s.tick(100);
  s.type(s.input(), 'batu 3');
  s.enter();
  const where = () => s.q('.aip-card').map((c) => [c.querySelectorAll('.aip-ask').length, c.querySelectorAll('.aip-wait').length]);
  await s.wait(620);
  assert.deepEqual([where(), said().length > 0], [[[0, 1], [1, 0]], true]);
  await s.wait(100);
  assert.deepEqual([where(), said()], [[[0, 1], [1, 0]], '']);
}, { ai: fakeAi(null) }));

test('按了［可以］、还没记住又按［不用］：照［不用］，出了卡不会又变回「在记」', (t) => page(t, async (s) => {
  let go;
  s.ai.setConsent = () => new Promise((r) => { go = r; });
  await s.send('wira 6.9');
  const [yes, no] = s.q(BTN);
  fire(yes, 'click');
  fire(no, 'click');
  await s.wait();
  go();
  await s.wait();
  assert.deepEqual([s.q('.aip-item').length, s.q('.aip-wait').length, s.ai.asked], [1, 0, []]);
}, { ai: fakeAi(null) }));

test('没认出来的那笔在别的手机改好了：底下不再说「先放」', (t) => page(t, async (s) => {
  await s.send('wira 6.9, zus 5');
  assert.deepEqual(s.tips(), ['有 1 笔这次没认出来，先放「其他」']);
  const wira = s.mine().find((r) => r.note === 'Wira');
  await s.store.saveTransaction({ id: wira.id, kind: 'expense', amountMinor: 690, categoryId: 'shopping', occurredOn: TODAY, note: 'Wira' });
  s.row('Zus');
  await s.press('.ai-cat', '购物');
  assert.deepEqual([cats(s), s.tips()], [['购物', '购物'], [EACH]]);
}, { ai: fakeAi(true, [{ ok: false, reason: 'net' }]) }));

test('撤销又放回去：还是放在「其他」，底下照样说为什么', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  await s.press('.aip-undo');
  await s.press('.aip-back');
  assert.deepEqual([cats(s), s.tips()], [['其他'], ['这次没认出来，先放「其他」']]);
}, { ai: fakeAi(true, [{ ok: false, reason: 'net' }]) }));

test('说明等他按的时候写了认得出的一句：那句照样记好、圆扣照样笑', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  await s.send('zus 5');
  assert.deepEqual([s.q('.aip-ask').length, cats(s), happy(s)], [1, ['餐饮'], true]);
}, { ai: fakeAi(null) }));

test('说明的钮不抢走光标；用键盘按的，钮不见了焦点留在这一页', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  s.input().focus();
  for (const b of s.q(BTN)) assert.equal(fire(b, 'mousedown').defaultPrevented, true);
  s.one(BTN, NO).focus();
  s.click(BTN, NO);
  assert.equal(document.activeElement, s.q('.modal-sheet')[0]);
}, { ai: fakeAi(null) }));

test('设置里关掉了、问的那一下才发现关了：不出现说明、底下是平常那句', async (t) => {
  for (const ai of [fakeAi(false), fakeAi(true, [{ ok: false, reason: 'off' }])]) {
    await page(t, async (s) => {
      await s.send('wira 6.9');
      assert.deepEqual([s.q('.aip-ask').length, cats(s), s.tips()], [0, ['其他'], [SOLO]]);
    }, { ai });
  }
});

test('AI 说是收入：收支一起换，那列变 +RM；好几笔时合计收起来；金额、日子没变', (t) => page(t, async (s) => {
  await s.send('昨天 ang pow 50, zus 5');
  assert.deepEqual([s.rows()[0], s.q('.aip-total').length], [['奖金', 'Ang pow · 昨天', '+RM 50.00'], 0]);
  const r = s.mine().find((x) => x.note === 'Ang pow');
  assert.deepEqual([r.kind, r.category_id, r.amount_minor, r.occurred_on, r.source], ['income', 'bonus', 5000, '2026-12-23', 'bot']);
}, { ai: fakeAi(true, [said1('bonus', 'income')]) }));

test('AI 也认不出（没有答案、说「其他」、这台没有那个分类、已删掉、收支对不上、自动记账的分类）→ 留在「其他」，底下说一声', async (t) => {
  const none = { ok: true, categoryId: null, kind: null };
  for (const a of [none, said1('other'), said1('other_income', 'income'), said1('nope'), said1('fun'), said1('food', 'income'), said1('auto_tng')]) {
    await page(t, async (s) => {
      await s.send('wira 6.9');
      assert.deepEqual([s.mine()[0].category_id, s.mine()[0].kind, s.tips()], ['other', 'expense', ['AI 也认不出，先放「其他」']], JSON.stringify(a));
      assert.equal(said(), '记好了，其他，Wira，RM 6.90，今天，AI 也认不出，先放「其他」');
      assert.deepEqual(s.ai.asked[0].cats.filter((c) => /^auto_/.test(c.id)), [], '自动记账的分类不送');
    }, { ai: fakeAi(true, [a]), before: async (store) => { await store.deleteCategory('fun'); await store.saveCategory({ id: 'auto_tng', kind: 'expense', name: 'TNG 自动', icon: 'other' }); } });
  }
});

test('次数用完、没网络、AI 没回、问的时候出错：各自的说法；好几笔前面加「有几笔」；「其他」删掉了就写真的放在哪', async (t) => {
  const boom = async () => { throw new Error('x'); };
  const bad = (reason) => ({ ok: false, reason });
  for (const [text, answers, line] of [
    ['wira 6.9', [bad('limit')], 'AI 次数用完了，先放「餐饮」'],
    ['wira 6.9', [bad('offline')], '现在没网络，先放「餐饮」'],
    ['wira 6.9', [boom], '这次没认出来，先放「餐饮」'],
    ['wira 6.9, zus 5', [{ ok: true, categoryId: null, kind: null }], '有 1 笔 AI 也认不出，先放「餐饮」'],
    ['wira 6.9, batu 5', [bad('offline'), bad('offline')], '有 2 笔现在没网络，先放「餐饮」'],
    ['wira 6.9, batu 5', [bad('limit'), said1('fun')], '有 1 笔 AI 次数用完了，先放「餐饮」'],
    ['wira 6.9, batu 5', [bad('limit'), bad('net')], '有 2 笔这次没认出来，先放「餐饮」'],
  ]) {
    await page(t, async (s) => {
      await s.send(text);
      assert.deepEqual(s.tips(), [line]);
    }, { ai: fakeAi(true, answers), before: (store) => store.deleteCategory('other') });
  }
});

test('一个分类都没有了：照样出卡，写「其他」', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  assert.deepEqual([s.tips(), s.logs], [['AI 也认不出，先放「其他」'], []]);
}, { ai: fakeAi(true), before: async (store) => { for (const c of store.categories('expense')) await store.deleteCategory(c.id); } }));

test('底下一次只写一句：逗号当成一笔 → 最多 10 笔 → 同样金额（只有一笔） → 先放「其他」 → 平常那句', async (t) => {
  const txs = [old(1, { occurred_on: TODAY })];
  const many = Array.from({ length: 10 }, (_, i) => `zus ${i + 1}`).join(', ');
  for (const [text, line] of [
    [`wira 40, ${many}`, '一次最多 10 笔，剩下的按一下就记'],
    ['wira 10', '今天已经有一笔 RM 10.00，同一笔就按撤销'],
    ['wira 10, zus 3', '有 1 笔 AI 也认不出，先放「其他」'],
    ['wira 1，100', '当成一笔了。要分两笔，逗号后面空一格'],
    [`打油 80，120, ${many}`, '当成一笔了。要分两笔，逗号后面空一格'],
    ['wira 11', 'AI 也认不出，先放「其他」'],
    ['zus 11', SOLO],
  ]) await page(t, async (s) => { await s.send(text); assert.deepEqual(s.tips(), [line], text); }, { ai: fakeAi(true), txs });
});

test('等 AI 满 2 秒还没回：先出卡放「其他」、说还在问；回来了就换那列、那句收起来、念一次、圆扣再笑', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  await s.wait(1179);
  assert.equal(s.q('.aip-item').length, 0, '还没到 2 秒');
  await s.wait(1);
  assert.deepEqual([cats(s), s.tips(), said()], [['其他'], ['还在问 AI，先放「其他」'], '记好了，其他，Wira，RM 6.90，今天，还在问 AI，先放「其他」']);
  s.tick(5000);
  const [row] = s.q('.aip-row');
  assert.equal(happy(s), false);
  s.ai.answer(said1('food'));
  await flush();
  assert.deepEqual([cats(s), s.tips(), s.mine()[0].category_id, said(), happy(s)], [['餐饮'], [SOLO], 'food', '餐饮，Wira，RM 6.90，今天', true]);
  assert.equal(s.q('.aip-row')[0], row, '那列没有重画');
}, { ai: slowAi() }));

test('好几笔满 2 秒只回来一笔：先出卡，写还有几笔在问；晚到的各自换各自的', (t) => page(t, async (s) => {
  await s.send('wira 6.9, batu 5, cap 3');
  s.ai.answer(said1('food'), 1);
  await s.wait(2000);
  assert.deepEqual([cats(s), s.tips()], [['其他', '餐饮', '其他'], ['有 2 笔还在问 AI，先放「其他」']]);
  said();
  s.ai.answer({ ok: false, reason: 'net' }, 0);
  await flush();
  assert.deepEqual([s.tips(), said()], [['有 2 笔还在问 AI，先放「其他」'], ''], '还有一笔没回，那句不动');
  s.ai.answer(said1('shopping'));
  await flush();
  assert.deepEqual([cats(s), s.tips()], [['其他', '餐饮', '购物'], ['有 1 笔这次没认出来，先放「其他」']]);
}, { ai: slowAi() }));

test('2 秒从真的开始问 AI 算起：他还没按［可以］，等多久都不出卡', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  await s.wait(60_000);
  assert.equal(s.q('.aip-item').length, 0);
  s.click(BTN, '可以');
  await s.wait(1999);
  assert.equal(s.q('.aip-item').length, 0);
  await s.wait(1);
  assert.deepEqual(s.tips(), ['还在问 AI，先放「其他」']);
}, { ai: slowAi(null) }));

test('先出卡以后 AI 才说没有：那句换成原因、念一次', async (t) => {
  for (const [a, line] of [[{ ok: false, reason: 'net' }, '这次没认出来，先放「其他」'], [{ ok: false, reason: 'offline' }, '现在没网络，先放「其他」'], [{ ok: false, reason: 'limit' }, 'AI 次数用完了，先放「其他」'], [said1('other'), 'AI 也认不出，先放「其他」'], [undefined, '这次没认出来，先放「其他」']]) {
    await page(t, async (s) => {
      await s.send('wira 6.9');
      await s.wait(2000);
      said();
      s.ai.answer(a);
      await flush();
      assert.deepEqual([s.tips(), said(), cats(s)], [[line], line, ['其他']]);
    }, { ai: slowAi() });
  }
});

test('先出卡以后他自己选过分类（选「其他」、改去别的又改回来也算）：AI 回来不换、不念、不笑，也不会又冒出那句', async (t) => {
  for (const names of [['购物'], ['其他'], ['购物', '其他']]) {
    for (const a of [said1('food'), said1('bonus', 'income'), { ok: false, reason: 'net' }]) {
      await page(t, async (s) => {
        await s.send('wira 6.9');
        await s.wait(2000);
        for (const name of names) { s.row('Wira'); await s.press('.ai-cat', name); }
        assert.deepEqual(s.tips(), [SOLO], '他选过了，不再写「先放」');
        s.tick(5000);
        said();
        s.ai.answer(a);
        await flush();
        assert.deepEqual([cats(s), s.tips(), said(), happy(s)], [[names[names.length - 1]], [SOLO], '', false]);
      }, { ai: slowAi() });
    }
  }
});

test('先出卡以后撤销了：AI 回来不会变回来、不念；放回去的卡不再写「还在问」', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  await s.wait(2000);
  await s.press('.aip-undo');
  said();
  s.ai.answer(said1('food'));
  await flush();
  assert.deepEqual([s.mine().length, s.q('.aip-undone').length, said()], [0, 1, '']);
  await s.press('.aip-back');
  assert.deepEqual([cats(s), s.tips()], [['其他'], [SOLO]]);
}, { ai: slowAi() }));

test('撤销又放回去、或传上去时服务器改了时间：他没改过分类，AI 回来照样换', async (t) => {
  for (const touch of [
    async (s) => { await s.press('.aip-undo'); s.tick(1000); await s.press('.aip-back'); },
    async (s) => { const rows = await s.store.pendingRows('transactions'); await s.store.markUploaded('transactions', rows, [{ id: s.mine()[0].id, updated_at: '2026-12-24T11:50:00.000Z' }]); },
  ]) {
    await page(t, async (s) => {
      await s.send('wira 6.9');
      await s.wait(2000);
      const was = s.mine()[0].updated_at;
      await touch(s);
      await flush();
      assert.notEqual(s.mine()[0].updated_at, was, '时间真的变了');
      s.ai.answer(said1('food'));
      await flush();
      assert.deepEqual([s.mine()[0].category_id, cats(s), s.tips()], ['food', ['餐饮'], [SOLO]]);
    }, { ai: slowAi() });
  }
});

test('两句都先出卡、后面那句的答案先回：各自换各自的卡', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  await s.send('batu 80');
  await s.wait(2000);
  s.ai.answer(said1('shopping'), 1);
  await flush();
  assert.deepEqual([cats(s), s.tips()], [['其他', '购物'], ['还在问 AI，先放「其他」', SOLO]]);
  s.ai.answer(said1('food'));
  await flush();
  assert.deepEqual([cats(s), s.tips()], [['餐饮', '购物'], [SOLO, SOLO]]);
}, { ai: slowAi() }));

test('正开着那列的格子时 AI 才回：格子不收、不重画，只有亮的那格换过去；AI 说是收入才整排换成收入的', async (t) => {
  await page(t, async (s) => {
    await s.send('wira 6.9');
    await s.wait(2000);
    s.row('Wira');
    const cells = s.q('.ai-cat');
    assert.deepEqual(s.pressed(), ['其他']);
    s.ai.answer(said1('food'));
    await flush();
    assert.deepEqual([s.q('.ai-cat'), s.pressed()], [cells, ['餐饮']]);
    await s.press('.ai-cat', '购物');
    assert.equal(s.mine()[0].category_id, 'shopping');
  }, { ai: slowAi() });
  await page(t, async (s) => {
    await s.send('ang pow 50');
    await s.wait(2000);
    s.row('Ang pow');
    s.ai.answer(said1('bonus', 'income'));
    await flush();
    assert.deepEqual([s.text('.ai-cat'), s.pressed()], [s.store.categories('income').map((c) => c.name), ['奖金']]);
  }, { ai: slowAi() });
});

test('关了这一页：AI 回来照样写进那笔，不念、不丢错；收支不同就不动（看不到卡，不能偷偷换）', async (t) => {
  for (const waited of [0, 2000]) {
    for (const [a, want] of [[said1('food'), ['expense', 'food']], [said1('bonus', 'income'), ['expense', 'other']]]) {
      await page(t, async (s) => {
        await s.send('wira 6.9');
        await s.wait(waited);
        s.view.close();
        await s.wait(1000);
        said();
        s.ai.answer(a);
        await s.wait(1000);
        assert.deepEqual([s.mine().map((r) => [r.kind, r.category_id]), said(), s.logs], [[want], '', []]);
      }, { ai: slowAi() });
    }
  }
});

test('等 AI 的时候那笔被改了、被删了：答案不盖上去，卡照账现在的样子写', async (t) => {
  await page(t, async (s) => {
    await s.send('wira 6.9');
    const r = s.mine()[0];
    await s.store.saveTransaction({ id: r.id, kind: 'expense', amountMinor: 800, categoryId: 'shopping', occurredOn: TODAY, note: 'Wira 2' });
    s.ai.answer(said1('food'));
    await s.wait();
    assert.deepEqual([s.rows(), s.tips()], [[['购物', 'Wira 2 · 今天', '−RM 8.00']], [SOLO]]);
  }, { ai: slowAi() });
  await page(t, async (s) => {
    await s.send('wira 6.9');
    await s.store.deleteTransaction(s.mine()[0].id);
    s.ai.answer(said1('food'));
    await s.wait();
    assert.deepEqual([s.text('.aip-undone-text'), s.mine().length, s.mood()], [['撤销了，RM 6.90 没有记'], 0, null], '不会一直在想');
    assert.deepEqual(s.logs, []);
  }, { ai: slowAi() });
});

test('等 AI 的时候又写了一样的一句：只有后面那张说「已经有一笔」', (t) => page(t, async (s) => {
  await s.send('wira 6.9');
  await s.send('wira 6.9');
  s.ai.answer(said1('food'));
  s.ai.answer(said1('food'));
  await s.wait();
  assert.deepEqual(s.tips(), [SOLO, '今天已经有一笔 RM 6.90，同一笔就按撤销']);
}, { ai: slowAi() }));

test('说明出现时关掉、一送出就关掉：账在、没问、没记住同意；一送出就关的不念说明', async (t) => {
  await page(t, async (s) => {
    await s.send('wira 6.9');
    s.back();
    await s.wait(1000);
    assert.deepEqual([s.mine().map((r) => r.category_id), s.ai.asked, s.ai.saved], [['other'], [], []]);
    s.open();
    await s.send('batu 3');
    assert.equal(s.live('.aip-ask').length, 1);
  }, { ai: fakeAi(null) });
  await page(t, async (s) => {
    s.type(s.input(), 'wira 6.9');
    s.enter();
    s.back();
    await s.wait(1000);
    assert.deepEqual([said(), s.mine().length, s.ai.asked], ['', 1, []]);
  }, { ai: fakeAi(null) });
});

test('答案写不进这台：账还在「其他」，出卡、说一声、不丢错；同意记不住也一样出卡', async (t) => {
  await page(t, async (s) => {
    s.store.recategorize = async () => { throw new Error('QuotaExceededError'); };
    await s.send('wira 6.9');
    assert.deepEqual([cats(s), s.tips(), s.logs], [['其他'], ['这次没认出来，先放「其他」'], ['[ai-sheet] 没存成：Error']]);
  }, { ai: fakeAi(true, [said1('food')]) });
  await page(t, async (s) => {
    s.ai.setConsent = async () => { throw new Error('QuotaExceededError'); };
    await s.send('wira 6.9');
    s.click(BTN, '可以');
    await s.wait();
    assert.equal(s.q('.aip-item').length, 1);
  }, { ai: fakeAi(null, [{ ok: false, reason: 'off' }]) });
});

test('［可以］连按两下：只问一次；按了马上关掉：照样问、照样写进去', async (t) => {
  await page(t, async (s) => {
    await s.send('wira 6.9');
    const yes = s.one(BTN, '可以');
    fire(yes, 'click');
    fire(yes, 'click');
    await s.wait();
    assert.deepEqual([s.ai.asked.length, s.q('.aip-item').length, s.logs], [1, 1, []]);
  }, { ai: fakeAi(null, [said1('food')]) });
  await page(t, async (s) => {
    let go;
    s.ai.setConsent = () => new Promise((r) => { go = r; });
    await s.send('wira 6.9');
    s.click(BTN, '可以');
    s.back();
    await flush();
    assert.equal(s.ai.asked.length, 0, '同意还没记好，不送');
    go();
    await s.wait(1000);
    assert.deepEqual([s.ai.asked.length, s.mine()[0].category_id], [1, 'food']);
  }, { ai: fakeAi(null, [said1('food')]) });
});

test('接真的 ai-note.js：没回答、按［不用］、同意存不进去，都一个字没送出；按［可以］才送', async (t) => {
  for (const [label, broken, want] of [[null, false, 0], [NO, false, 0], ['可以', true, 0], ['可以', false, 1]]) {
    const sent = [];
    const note = {};
    await page(t, async (s) => {
      if (broken) s.store.setMeta = async () => { throw new Error('QuotaExceededError'); };
      await s.send('wira 6.9');
      assert.equal(sent.length, 0, '说明还没按');
      if (label) s.click(BTN, label);
      await s.wait();
      assert.equal(sent.length, want, `${label} ${broken}`);
      if (want) assert.deepEqual([JSON.parse(sent[0]).text, cats(s)], ['Wira 6.90', ['餐饮']]);
    }, {
      ai: note,
      before: (store) => { Object.assign(note, createAiNote({ store, userId: 'u-A', isOnline: () => true, getSession: async () => ({ session: { user_id: 'u-A', access_token: 'x' } }), fetchFn: async (_u, o) => { sent.push(o.body); return new Response(JSON.stringify({ category_id: 'food', kind: 'expense' }), { status: 200 }); } })); },
    });
  }
});

test('很长的名字：送出去的字不超过服务器收的 200，金额还在', (t) => page(t, async (s) => {
  await s.send(`${'很长'.repeat(98)} 5`);
  const { text } = s.ai.asked[0];
  assert.ok([...text].length <= 200, String([...text].length));
  assert.match(text, / 5\.00$/);
}, { ai: fakeAi(true) }));

test('画面上不写「没连上」：看起来像没连 Telegram（用户 12-24 定）；只有「一键设定」那句照他 12-28 的设计档', () => {
  const dir = new URL('../js/', import.meta.url);
  const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 50);
  const ok = '还没连上。再按一次试试，还是不行就看「弄不好？」。';
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8').replace(ok, ''), /没连上/, f);
});
