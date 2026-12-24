// AI 记账（v5.0）的面板：写一句就记好、卡上改分类和撤销、一次两笔、认不出时说什么（设计 §4–§6、§13）。
// 面板真的开在假 DOM 上、用真的 store；样式读 app.css。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withDom, makeStore, flush, said } from './helpers/pocket-ui.js';
import { fire } from './helpers/fake-dom.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { openAiSheet } from '../js/ui/ai-sheet.js';
import { createAiNote } from '../js/ai-note.js';
import { takeFloats, takeSavedForList } from '../js/ui/motion.js';
import { depth } from '../js/ui/nav.js';

const NOW = Date.parse('2026-12-24T12:00:00.000Z'); // 两个时区都是 24 号
const TODAY = '2026-12-24';
const old = (n, o = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, kind: 'expense', amount_minor: 1000, category_id: 'food', occurred_on: '2026-12-20', note: '',
  created_at: '2026-12-20T01:00:00.000Z', updated_at: '2026-12-20T01:00:00.000Z', deleted: false, dirty: 0, ...o,
});

/** 假的 js/ai-note.js。on：同意了没（null＝还没问过）；answers：依序回什么（函数＝自己决定什么时候回）。 */
const fakeAi = (on, answers = []) => {
  const ai = {
    on, asked: [], saved: [],
    consent: async () => ai.on,
    setConsent: async (v) => { ai.saved.push(v); ai.on = v; },
    ask: async (q) => { ai.asked.push(q); const a = answers.shift() ?? { ok: true, categoryId: null, kind: null }; return typeof a === 'function' ? a() : a; },
  };
  return ai;
};
const said1 = (categoryId, kind = 'expense') => ({ ok: true, categoryId, kind });

/** 开面板。x.send(字)＝打字、按 Enter、等到有结果。 */
const sheet = (t, fn, { day = null, txs = [], ai = fakeAi(false), before } = {}) => withDom(t, async (x) => {
  takeSavedForList();
  said();
  const make = document.createElement;
  // 画面上的位置（照 440×956 的样稿）：面板从最下面滑上来，圆扣空的 104、有东西或键盘出来 66
  const geo = { panelTop: 956, home: { left: 370, top: 467, width: 54, height: 54 } };
  const box = (left, top, width) => ({ left, top, width, height: width, right: left + width, bottom: top + width });
  document.createElement = (tag) => {
    const el = make(tag);
    const is = (c) => el.classList.contains(c);
    el.scrollTop = 0;
    el.getBoundingClientRect = () => {
      if (is('modal-sheet')) return box(0, geo.panelTop, 440);
      if (!is('ai-bot')) return box(0, 0, 0);
      return el.closest('.is-small, .is-keys') ? box(187, geo.panelTop + 63, 66) : box(168, geo.panelTop + 92, 104);
    };
    Object.defineProperty(el, 'offsetHeight', { get: () => (is('modal-sheet') ? 884 : 0) });
    Object.defineProperty(el, 'clientHeight', { get: () => (is('overlay') ? 956 : 0) });
    Object.defineProperty(el, 'offsetWidth', { get: () => { el.drawn = el.style.transform; return 0; } }); // 量一下＝先画在这里
    return el;
  };
  const { store } = await makeStore({ clock: { t: NOW }, txs });
  if (before) await before(store);
  const calls = [];
  const homeBot = { rect: () => geo.home, hide: () => calls.push('hide'), show: () => calls.push('show') };
  const open = (o = {}) => openAiSheet(store, { ai, day, homeBot, ...o });
  const q = (sel) => document.querySelectorAll(sel);
  const s = {
    ...x, store, calls, open, q, ai, geo,
    away: () => q('.ai-bot').map((e) => e.classList.contains('is-away')),
    input: () => x.one('.ai-input'),
    mine: () => store.transactions().filter((r) => r.source === 'bot'),
    text: (sel) => q(sel).map(x.dom.textOf),
    subs: () => q('.ai-card-sub').map((e) => e.querySelectorAll('.nb').map(x.dom.textOf).join(' · ')), // 中间的点是 CSS 画的
    enter: (extra) => fire(s.input(), 'keydown', { key: 'Enter', ...extra }),
    async wait(ms = 600) { await flush(); x.tick(ms); await flush(); },
    async send(v) { x.type(s.input(), v); s.enter(); await s.wait(); },
  };
  s.view = open();
  try { await fn(s); } finally { // 没送出的字、飞到一半的圆扣不留给下一条
    for (const i of q('.ai-input')) i.value = '';
    s.view?.close();
    x.tick(5000);
  }
}, NOW);

// ---------------- 打开 ----------------
test('打开：标题「AI 记账」、右边「完成」、没有左钮；光标马上在输入框（同一下，iPhone 才弹键盘）；首页那颗让出来，关了放回去', (t) => sheet(t, async (s) => {
  assert.equal(document.activeElement, s.input(), '没有等任何东西');
  assert.deepEqual(s.text('.modal-sheet-title'), ['AI 记账']);
  assert.deepEqual(s.text('.modal-sheet-action'), ['完成']);
  const i = s.input();
  assert.deepEqual(['type', 'maxlength', 'enterkeyhint', 'placeholder', 'aria-label', 'autocomplete', 'autocorrect'].map((k) => i.getAttribute(k)),
    ['text', '200', 'send', '例如 zus 6.9', '写一句记账', 'off', 'off']);
  assert.equal(s.q('.modal-sheet')[0].classList.contains('is-ai'), true);
  assert.equal(s.q('.entry-day').length, 0, '亮着今天就不写');
  assert.deepEqual(s.calls, ['hide']);
  s.click('.modal-sheet-action', '完成');
  assert.equal(depth(), 0);
  await s.wait(1000);
  assert.deepEqual(s.calls, ['hide', 'show']);
}));

test('首页亮着 12 月 8 日：最上面写「记在 12 月 8 日 周二」，读屏一打开就念得到；写的那句就记在那天，句子有日期就照句子', (t) => sheet(t, async (s) => {
  assert.deepEqual(s.text('.entry-day'), ['记在 12 月 8 日 周二']);
  assert.equal(s.q('.modal-sheet')[0].getAttribute('aria-describedby'), s.q('.entry-day')[0].id);
  await s.send('zus 6.9');
  await s.send('昨天 kopi 3');
  assert.deepEqual(s.mine().map((r) => [r.note, r.occurred_on]).sort(), [['Kopi', '2026-12-23'], ['Zus', '2026-12-08']]);
  assert.deepEqual(s.subs(), ['Zus · 12 月 8 日 周二', 'Kopi · 昨天']);
}, { day: '2026-12-08' }));

test('空的时候：两句话、三颗例子；点「昨天 打油 50」直接记好，输入条还是空的，那段话不见、也碰不到', (t) => sheet(t, async (s) => {
  assert.deepEqual([s.text('.ai-hello-title'), s.text('.ai-hello-sub'), s.text('.ai-eg')],
    [['写一句，我帮你记'], ['店名和金额就够了'], ['zus 6.9', 'grab 12', '昨天 打油 50']]);
  assert.equal(s.q('.ai')[0].classList.contains('is-small'), false);
  s.click('.ai-eg', '昨天 打油 50');
  assert.equal(document.activeElement, s.input(), '键盘不收');
  await s.wait();
  const [tx] = s.mine();
  assert.deepEqual([tx.kind, tx.amount_minor, tx.occurred_on, tx.note, tx.source, s.mine().length], ['expense', 5000, '2026-12-23', '打油', 'bot', 1]);
  assert.equal(s.input().value, '');
  assert.equal(s.has('.ai-eg'), false);
  assert.equal(s.q('.ai-hello')[0].classList.contains('is-off'), true, '看不见');
  assert.equal(s.q('.ai')[0].classList.contains('is-small'), true, '圆扣换小的');
}));

// ---------------- 送出、卡 ----------------
test('没写字时送出钮按不动；写了、Enter：右边泡泡是那句，卡上有分类、店名和日子、金额、AI；先想 0.6 秒才出卡，账早就存了', (t) => sheet(t, async (s) => {
  const btn = s.q('.ai-send')[0];
  assert.deepEqual([btn.disabled, btn.getAttribute('aria-label')], [true, '记下来']);
  s.type(s.input(), '   ');
  assert.equal(btn.disabled, true, '只有空白');
  s.enter();
  assert.equal(s.q('.ai-turn').length, 0);
  s.type(s.input(), ' zus 6.9 ');
  assert.equal(btn.disabled, false);
  s.enter();
  assert.equal(btn.disabled, true, '清空了');
  assert.deepEqual(s.text('.ai-me'), ['zus 6.9']);
  await flush();
  assert.equal(s.mine().length, 1, '马上存，不等动作');
  assert.equal(s.q('.ai-bot')[0].getAttribute('data-mood'), 'think');
  s.tick(590);
  await flush();
  assert.equal(s.q('.ai-card').length, 0);
  s.tick(10);
  await flush();
  assert.deepEqual([s.text('.home-row-name'), s.subs(), s.text('.home-row-amount'), s.text('.home-row-tag')], [['其他'], ['Zus · 今天'], ['−RM 6.90'], ['AI']]);
  assert.equal(s.q('.ai-bot')[0].classList.contains('is-happy'), true);
  assert.equal(document.activeElement, s.input());
}));

test('按送出钮一样能记；按钮、例子按下去不抢走光标', (t) => sheet(t, async (s) => {
  for (const b of [...s.q('.ai-eg'), s.q('.ai-send')[0]]) assert.equal(fire(b, 'mousedown').defaultPrevented, true);
  s.type(s.input(), 'grab 12');
  s.click('.ai-send');
  await s.wait();
  assert.deepEqual(s.mine().map((r) => r.amount_minor), [1200]);
  assert.equal(document.activeElement, s.input());
}));

test('中文输入法选字时的 Enter 不送出', (t) => sheet(t, async (s) => {
  s.type(s.input(), '打油 50');
  s.enter({ isComposing: true });
  s.enter({ keyCode: 229 });
  await s.wait();
  assert.equal(s.mine().length, 0);
  assert.equal(s.input().value, '打油 50');
}));

test('分类自己找：以前「zus」记餐饮 → 餐饮；设了关键词 → 用关键词的', (t) => sheet(t, async (s) => {
  await s.send('ZUS 6.9');
  await s.send('grab 12');
  assert.deepEqual(s.mine().map((r) => [r.note, r.category_id]).sort(), [['Grab', 'transport'], ['ZUS', 'food']]);
}, { txs: [old(1, { note: 'Zus' }), old(2, { note: 'grab' })], before: (store) => store.saveKeyword({ keyword: 'grab', categoryId: 'transport' }) }));

test('收入：卡上是收入的颜色和「其他收入」', (t) => sheet(t, async (s) => {
  await s.send('salary 3000');
  assert.deepEqual([s.text('.home-row-name'), s.text('.home-row-amount'), s.q('.home-row-amount.is-income').length], [['其他收入'], ['+RM 3,000.00'], 1]);
}));

test('收入也照以前的分类：以前写「工资」的那笔在哪个分类，就用哪个', (t) => sheet(t, async (s) => {
  await s.send('工资 3000');
  assert.deepEqual(s.mine().map((r) => [r.kind, r.category_id]), [['income', 'salary']]);
}, { txs: [old(1, { kind: 'income', category_id: 'salary', note: '工资' })] }));

test('只有金额：备注空，卡上只写日子', (t) => sheet(t, async (s) => {
  await s.send('6.9');
  assert.deepEqual([s.mine()[0].note, s.subs()], ['', ['今天']]);
}));

test('一句两笔：只记第一笔，剩下的留在输入条、卡上说一声；再按一次记第二笔；第一句有日期就一起带着', (t) => sheet(t, async (s) => {
  await s.send('昨天 zus 6.9 grab 12');
  assert.equal(s.mine().length, 1);
  assert.equal(s.input().value, '昨天 grab 12');
  assert.equal(s.q('.ai-send')[0].disabled, false);
  assert.deepEqual(s.text('.ai-hint'), ['一次写一笔，剩下的按一下就记']);
  s.click('.ai-send');
  await s.wait();
  assert.deepEqual(s.mine().map((r) => [r.note, r.occurred_on]).sort(), [['Grab', '2026-12-23'], ['Zus', '2026-12-23']]);
  assert.equal(s.input().value, '');
}));

test('没看到金额、不是 RM、太大：不记，左边泡泡照设计写、读屏念，圆扣歪头，输入条清空', (t) => sheet(t, async (s) => {
  const says = ['没看到金额。写成「zus 6.9」就能记。', '现在只能记 RM。换成 RM 再写一次。', '金额太大了，看一下有没有写错。'];
  for (const [i, v] of ['你好', 'kopi 5 sgd', '车 999999999'].entries()) {
    said();
    await s.send(v);
    assert.equal(s.text('.ai-say')[i], says[i]);
    assert.equal(said(), says[i]);
    assert.equal(s.q('.ai-bot')[0].getAttribute('data-mood'), 'huh');
    assert.equal(s.input().value, '');
  }
  assert.equal(s.store.transactions().length, 0);
}));

test('记好了读屏念「记好了，其他，Zus，RM 6.90，今天」；没写店名就跳过', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  assert.equal(said(), '记好了，其他，Zus，RM 6.90，今天');
  await s.send('7');
  assert.equal(said(), '记好了，其他，RM 7.00，今天');
}));

// ---------------- 改分类 ----------------
test('改分类：展开那种收支还在用的分类，现在的按着；选了就存、收起来、卡换字；选同一个不存', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  const edit = s.click('.ai-btn', '改分类');
  assert.equal(edit.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(s.text('.ai-cat'), s.store.categories('expense').map((c) => c.name));
  assert.deepEqual(s.q('.ai-cat').filter((b) => b.getAttribute('aria-pressed') === 'true').map(s.dom.textOf), ['其他']);
  const before = s.mine()[0];
  s.click('.ai-cat', '其他');
  await flush();
  assert.deepEqual(s.mine()[0], before, '同一个：没有存');
  assert.equal(s.q('.ai-cat').length, 0);
  assert.equal(edit.getAttribute('aria-expanded'), 'false');

  s.click('.ai-btn', '改分类');
  s.tick(5000);
  said();
  s.click('.ai-cat', '餐饮');
  await flush();
  const after = s.mine()[0];
  assert.deepEqual([after.category_id, after.source, after.amount_minor, after.note, s.mine().length], ['food', 'bot', 690, 'Zus', 1]);
  assert.deepEqual([s.text('.home-row-name'), s.q('.ai-cat').length], [['餐饮'], 0]);
  assert.equal(document.activeElement, s.input(), '光标还在输入条：不搬，键盘才不会收');
  assert.equal(s.q('.ai-bot')[0].classList.contains('is-happy'), true);
  assert.equal(said(), '记好了，餐饮，Zus，RM 6.90，今天');

  s.click('.ai-btn', '改分类');
  s.click('.ai-btn', '改分类');
  assert.equal(s.q('.ai-cat').length, 0, '再按一次只收起来');
  s.click('.ai-btn', '改分类');
  await s.send('kopi 3');
  assert.equal(s.q('.ai-cat').length, 0, '又写了一句：上一张收起来');
}));

test('用键盘按的：按的那颗不见了，焦点跟着走（选完分类回「改分类」、撤销后到「放回去」、放回去后到「撤销」）', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  const press = async (sel, text) => { s.one(sel, text).focus(); s.click(sel, text); await flush(); };
  await press('.ai-btn', '改分类');
  await press('.ai-cat', '餐饮');
  assert.equal(s.dom.textOf(document.activeElement), '改分类');
  await press('.ai-btn', '撤销');
  assert.equal(s.dom.textOf(document.activeElement), '放回去');
  await press('.ai-back', '放回去');
  assert.equal(s.dom.textOf(document.activeElement), '撤销');
}));

test('改分类没改成（同一下被同步改过）：说没存成功、不笑；再选一次就成', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  s.tick(5000);
  const real = s.store.recategorize;
  s.store.recategorize = async () => null;
  said();
  s.click('.ai-btn', '改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.deepEqual([s.text('.ai-say'), s.text('.home-row-name'), said()], [['没存成功，再试一次'], ['其他'], '没存成功，再试一次']);
  assert.equal(s.q('.ai-bot')[0].classList.contains('is-happy'), false);
  s.store.recategorize = real;
  s.click('.ai-btn', '改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.deepEqual([s.q('.ai-say').length, s.text('.home-row-name')], [0, ['餐饮']]);
}));

test('改分类的时候那笔在别的手机删了：不会变回来，卡写「撤销了」', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  await s.store.deleteTransaction(s.mine()[0].id);
  s.click('.ai-btn', '改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.equal(s.mine().length, 0);
  assert.deepEqual([s.text('.ai-undone-text'), s.q('.ai-say').length], [['撤销了，RM 6.90 没有记'], 0]);
}));

// ---------------- 撤销 ----------------
test('撤销：账删掉、换成「撤销了，RM 6.90 没有记」＋「放回去」；放回去又是原来那张卡，照旧能改能撤销；光标一直在输入条', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  const [{ id }] = s.mine();
  said();
  s.click('.ai-btn', '撤销');
  await flush();
  assert.equal(s.mine().length, 0);
  assert.deepEqual([s.text('.ai-undone-text'), s.q('.ai-card').length, said()], [['撤销了，RM 6.90 没有记'], 0, '撤销了，RM 6.90 没有记']);
  assert.equal(document.activeElement, s.input());
  assert.deepEqual(takeFloats(), [], '撤销掉的不飘字、圆扣不笑');
  s.click('.ai-back', '放回去');
  await flush();
  assert.deepEqual(s.mine().map((r) => r.id), [id]);
  assert.deepEqual([s.text('.home-row-name'), s.q('.ai-undone').length], [['其他'], 0]);
  assert.equal(document.activeElement, s.input());
  s.click('.ai-btn', '改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.equal(s.mine()[0].category_id, 'food');
  s.click('.ai-btn', '撤销');
  await flush();
  s.click('.ai-back', '放回去');
  await flush();
  assert.deepEqual(s.text('.home-row-name'), ['餐饮']);
  assert.deepEqual(takeFloats(), [id], '放回去的算新记的');
}));

// ---------------- 小字 ----------------
test('同一天、同收支、同金额已经有一笔：照记，多一行小字；不是今天写那天；撤销掉的、别天的、收入不算', (t) => sheet(t, async (s) => {
  await s.send('kopi 10');
  assert.deepEqual(s.text('.ai-hint'), ['今天已经有一笔 RM 10.00，同一笔就按撤销']);
  assert.equal(s.mine().length, 1);
  await s.send('8 号 kopi 7');
  assert.equal(s.text('.ai-hint')[1], '12 月 8 日 周二已经有一笔 RM 7.00，同一笔就按撤销');
  await s.send('昨天 kopi 7');
  await s.send('refund 10');
  await s.send('kopi 33');
  assert.equal(s.text('.ai-hint').length, 2);
}, { txs: [old(1, { occurred_on: TODAY }), old(2, { occurred_on: '2026-12-08', amount_minor: 700 }), old(3, { occurred_on: TODAY, amount_minor: 3300, deleted: true })] }));

test('小字跟「记好了…」一起念一次；之后改分类只念「记好了…」', (t) => sheet(t, async (s) => {
  said();
  await s.send('kopi 10 grab 12');
  assert.equal(said(), '记好了，其他，Kopi，RM 10.00，今天，今天已经有一笔 RM 10.00，同一笔就按撤销，一次写一笔，剩下的按一下就记');
  s.click('.ai-btn', '改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.equal(said(), '记好了，餐饮，Kopi，RM 10.00，今天');
  s.click('.ai-btn', '撤销');
  await flush();
  assert.equal(said(), '撤销了，RM 10.00 没有记');
}, { txs: [old(1, { occurred_on: TODAY })] }));

test('撤销以后再写一样的，不会说「已经有一笔」', (t) => sheet(t, async (s) => {
  await s.send('kopi 10');
  s.click('.ai-btn', '撤销');
  await flush();
  await s.send('kopi 10');
  assert.deepEqual(s.text('.ai-hint'), []);
}));

// ---------------- 存不进、关掉 ----------------
test('没存成功：左边泡泡说一声、那句放回输入条，不留下「刚存好」的标记；再送一次就好了', (t) => sheet(t, async (s) => {
  const real = s.store.saveTransaction;
  s.store.saveTransaction = async () => { throw new Error('QuotaExceededError'); };
  await s.send('zus 6.9 grab 12');
  assert.deepEqual([s.text('.ai-say'), s.input().value], [['没存成功，再试一次'], 'zus 6.9 grab 12']);
  await s.send('zus 6.9 grab 12');
  await s.send('zus 6.9');
  assert.equal(s.input().value, 'zus 6.9', '只有一笔也放回');
  assert.deepEqual(takeFloats(), []);
  assert.equal(s.q('.ai-send')[0].disabled, false);
  s.store.saveTransaction = real;
  s.click('.ai-send');
  await s.wait();
  assert.equal(s.mine().length, 1);
}));

test('没存成功，但已经在写下一句：新写的不会被盖掉（那句还在泡泡里）；已经关了面板：下次打开还在', (t) => sheet(t, async (s) => {
  s.store.saveTransaction = async () => { throw new Error('QuotaExceededError'); };
  s.type(s.input(), 'zus 6.9');
  s.enter();
  s.type(s.input(), 'kopi 3');
  await s.wait();
  assert.deepEqual([s.text('.ai-me-text'), s.text('.ai-say'), s.input().value], [['zus 6.9'], ['没存成功，再试一次'], 'kopi 3']);
  s.type(s.input(), 'grab 12');
  s.enter();
  s.view.close();
  await s.wait(1000);
  assert.deepEqual(s.text('.toast-message'), ['刚才那句没存成功，打开 AI 记账再送一次']);
  s.open();
  assert.equal(s.input().value, 'grab 12');
}));

test('认字、找分类的时候出错：一样说没存成功、那句放回输入条，不会一直在想', (t) => sheet(t, async (s) => {
  s.store.keywords = () => { throw new TypeError('x'); };
  await s.send('zus 6.9 grab 12');
  assert.deepEqual([s.text('.ai-say'), s.input().value, s.q('.ai-bot')[0].getAttribute('data-mood')], [['没存成功，再试一次'], 'zus 6.9 grab 12', 'huh']);
  assert.deepEqual(s.logs, ['[ai-sheet] 没存成：TypeError']);
}));

test('连着写两句，第一句还在想：两句都记、各自出卡', (t) => sheet(t, async (s) => {
  for (const v of ['zus 6.9', 'grab 12']) { s.type(s.input(), v); s.enter(); }
  await s.wait();
  assert.deepEqual([s.mine().map((r) => r.note).sort(), s.subs()], [['Grab', 'Zus'], ['Zus · 今天', 'Grab · 今天']]);
}));

test('开着面板过了半夜才写：记在新的今天', (t) => sheet(t, async (s) => {
  s.tick(18 * 3600_000);
  await s.send('zus 6.9');
  assert.deepEqual([s.mine()[0].occurred_on, s.subs()], ['2026-12-25', ['Zus · 今天']]);
}));

test('按了撤销、放回去就马上关：不留下没人取走的「刚存好」', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  s.click('.ai-btn', '撤销');
  await flush();
  takeFloats();
  const real = s.store.restoreTransaction;
  let go;
  s.store.restoreTransaction = async (id) => { await new Promise((r) => { go = r; }); return real(id); };
  s.click('.ai-back', '放回去');
  s.view.close();
  go();
  await s.wait(1000);
  assert.deepEqual([s.mine().length, takeFloats()], [1, []]);
}));

test('撤销、放回去、改分类存不进：说一声，卡照旧', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  const boom = async () => { throw new Error('x'); };
  const { deleteTransaction, recategorize } = s.store;
  Object.assign(s.store, { deleteTransaction: boom, recategorize: boom });
  said();
  s.click('.ai-btn', '撤销');
  await flush();
  assert.equal(said(), '没存成功，再试一次', '没有接着念「记好了」');
  s.click('.ai-btn', '改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.deepEqual([s.text('.ai-say'), s.text('.home-row-name')], [['没存成功，再试一次'], ['其他']]);
  Object.assign(s.store, { deleteTransaction, recategorize, restoreTransaction: boom });
  s.click('.ai-btn', '撤销');
  await flush();
  assert.equal(s.q('.ai-say').length, 0, '成功了就收起来');
  s.click('.ai-back', '放回去');
  await flush();
  assert.deepEqual([s.text('.ai-say'), s.q('.ai-undone').length], [['没存成功，再试一次'], 1]);
}));

test('还在想就关面板：账已经在；出卡的那一下没有丢错', (t) => sheet(t, async (s) => {
  s.type(s.input(), 'zus 6.9');
  s.enter();
  s.click('.modal-sheet-action', '完成');
  await s.wait(3000);
  assert.equal(s.mine().length, 1);
  assert.deepEqual(s.logs, []);
  assert.equal(said(), '', '关了就不念');
  s.open();
  s.type(s.input(), '你好');
  s.enter();
  s.click('.modal-sheet-action', '完成');
  await s.wait(3000);
  assert.equal(said(), '', '没看懂也一样');
}));

test('关掉时输入条有字 → 下次打开还在（送出钮也亮）；送出过的不会再出现', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9 grab 12');
  s.view.close();
  await s.wait(1000);
  s.open();
  assert.equal(s.input().value, 'grab 12');
  assert.equal(s.q('.ai-send')[0].disabled, false);
  assert.equal(s.q('.ai-turn').length, 0, '讯息不留');
  s.click('.ai-send');
  await s.wait();
  s.view = null;
  s.click('.modal-sheet-action', '完成');
  await s.wait(1000);
  s.open();
  assert.equal(s.input().value, '');
}));

// ---------------- 圆扣、捲动 ----------------
test('打字时圆扣往下看，清空了看回正面；点画面别的地方看过去', (t) => sheet(t, async (s) => {
  const eyes = s.q('.ai-bot .bot-eyes')[0];
  s.type(s.input(), 'z');
  assert.equal(eyes.style.transform, 'translate(0%, 18%)');
  s.type(s.input(), '');
  assert.equal(eyes.style.transform, 'translate(0%, 0%)');
  fire(s.q('.ai-log')[0], 'pointerdown', { clientX: 500, clientY: 1100 });
  assert.equal(eyes.style.transform, 'translate(14%, 0%)');
}));

test('关面板：圆扣的计时器都停了', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  const set = globalThis.setTimeout;
  s.view.close();
  await s.wait(3000);
  let n = 0;
  globalThis.setTimeout = (...a) => { n += 1; return set(...a); };
  try { s.tick(60_000); } finally { globalThis.setTimeout = set; }
  assert.deepEqual([n, s.dom.docListeners('visibilitychange')], [0, 0], '一分钟内没有再排（眨眼）');
}));

test('讯息区加了东西就捲到看得到；比整个讯息区还高时，先看到上面', (t) => sheet(t, async (s) => {
  const log = s.q('.ai-log')[0];
  log.getBoundingClientRect = () => ({ top: 200, bottom: 500 });
  const rect = (el, top, bottom) => { el.getBoundingClientRect = () => ({ top, bottom }); };
  const make = document.createElement;
  document.createElement = (tag) => { const el = make(tag); rect(el, 520, 580); return el; };
  s.type(s.input(), 'zus 6.9');
  s.enter();
  assert.equal(log.scrollTop, 80 + 18);
  await s.wait();
  const turn = s.q('.ai-turn')[0];
  log.scrollTop = 0;
  rect(turn, 260, 900);
  s.click('.ai-btn', '改分类');
  assert.equal(log.scrollTop, 60, '最多捲到那一格的上面');
  log.scrollTop = 0;
  rect(turn, 210, 400);
  s.click('.ai-btn', '改分类');
  s.click('.ai-btn', '改分类');
  assert.equal(log.scrollTop, 0, '本来就看得到就不动');
}));

// ---------------- 问 AI ----------------
const ASK = '这句我认不出，想问 AI。你写的字和分类名称会交给 AI 服务商，一般最多留 30 天。';
const NO = '不用，放「其他」';

test('自己认得出（以前记过、关键词）、只写了金额：不问 AI，也不出现说明', async (t) => {
  for (const on of [null, true]) {
    await sheet(t, async (s) => {
      for (const v of ['zus 6.9', 'grab 12', '7']) await s.send(v);
      assert.deepEqual([s.ai.asked, s.q('.ai-ask').length, s.q('.ai-hint').length], [[], 0, 0]);
      assert.equal(s.mine().length, 3);
    }, { ai: fakeAi(on), txs: [old(1, { note: 'Zus' })], before: (store) => store.saveKeyword({ keyword: 'grab', categoryId: 'transport' }) });
  }
});

test('第一次认不出：账先存在「其他」、一个字都没送出；说明逐字、读屏念；按［可以］才记住同意、才问，下次直接问', (t) => sheet(t, async (s) => {
  said();
  await s.send('昨天 kopi 6 块 9');
  assert.deepEqual(s.mine().map((r) => [r.category_id, r.amount_minor]), [['other', 690]]);
  assert.deepEqual([s.ai.asked, s.ai.saved, s.q('.ai-card').length], [[], [], 0]);
  assert.deepEqual([s.text('.ai-ask-text'), s.q('.ai-ask')[0].querySelectorAll('.ai-btn').map(s.dom.textOf)], [[ASK], ['可以', NO]]);
  assert.equal(said(), ASK);
  assert.equal(s.q('.ai-bot')[0].hasAttribute('data-mood'), false, '等他选，不是在想');
  s.click('.ai-btn', '可以');
  await flush();
  assert.equal(s.q('.ai-bot')[0].getAttribute('data-mood'), 'think');
  assert.equal(s.q('.ai-card').length, 0, '还在等 AI');
  await s.wait(2000);
  assert.deepEqual([s.ai.saved, s.q('.ai-ask').length, s.text('.home-row-name')], [[true], 0, ['餐饮']], '2 秒后 AI 才回');
  const cats = [...s.store.categories('expense'), ...s.store.categories('income')];
  assert.equal(s.ai.asked[0].text, 'Kopi 6.90', '备注＋认出的金额：日期不用送');
  assert.deepEqual(s.ai.asked[0].cats, cats);
  await s.send('roti 3');
  assert.deepEqual([s.ai.asked.length, s.q('.ai-ask').length], [2, 0]);
}, { ai: fakeAi(null, [() => new Promise((r) => { setTimeout(() => r(said1('food')), 2000); })]) }));

test('按［不用］：没问、没记住、出卡、没有小字；下一句认不出再问一次要不要', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9');
  s.click('.ai-btn', NO);
  await s.wait();
  assert.deepEqual([s.ai.asked, s.ai.saved, s.text('.home-row-name'), s.q('.ai-hint').length], [[], [], ['其他'], 0]);
  await s.send('roti 3');
  assert.deepEqual([s.q('.ai-ask').length, s.q('.ai-card').length], [1, 1], '真的在等他选，还没出第二张卡');
}, { ai: fakeAi(null) }));

test('说明还没按就又写一句认不出的：说明只有一个、跟着最新那句；按一次两句都照办', async (t) => {
  for (const [label, n] of [['可以', 2], [NO, 0]]) {
    await sheet(t, async (s) => {
      await s.send('kopi 6.9');
      await s.send('roti 3');
      assert.equal(s.q('.ai-ask').length, 1);
      assert.ok(s.q('.ai-turn')[1].contains(s.q('.ai-ask')[0]));
      s.click('.ai-btn', label);
      await s.wait();
      assert.deepEqual([s.ai.asked.length, s.ai.saved, s.q('.ai-card').length, s.q('.ai-ask').length], [n, n ? [true] : [], 2, 0]);
    }, { ai: fakeAi(null) });
  }
});

test('按说明的钮不抢走光标；用键盘按的，钮不见了焦点回输入条', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9');
  for (const b of s.q('.ai-ask')[0].querySelectorAll('.ai-btn')) assert.equal(fire(b, 'mousedown').defaultPrevented, true);
  s.one('.ai-btn', NO).focus();
  s.click('.ai-btn', NO);
  assert.equal(document.activeElement, s.input());
}, { ai: fakeAi(null) }));

test('设置里关掉了：不问、不出现说明、没有小字', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9');
  assert.deepEqual([s.ai.asked, s.q('.ai-ask').length, s.q('.ai-hint').length, s.text('.home-row-name')], [[], 0, 0, ['其他']]);
}, { ai: fakeAi(false) }));

test('AI 说是收入：面板开着就收支一起换，卡变 +RM；金额、日子、AI 标都没变', (t) => sheet(t, async (s) => {
  await s.send('昨天 ang pow 50');
  assert.deepEqual(s.mine().map((r) => [r.kind, r.category_id, r.amount_minor, r.occurred_on, r.note, r.source]),
    [['income', 'bonus', 5000, '2026-12-23', 'Ang pow', 'bot']]);
  assert.deepEqual([s.text('.home-row-name'), s.text('.home-row-amount')], [['奖金'], ['+RM 50.00']]);
}, { ai: fakeAi(true, [said1('bonus', 'income')]) }));

test('AI 也认不出（没有答案、说「其他」、这台没有那个分类、已删掉、收支对不上）→ 留在原来的，小字说一声', async (t) => {
  const none = { ok: true, categoryId: null, kind: null };
  for (const a of [none, said1('other'), said1('other_income', 'income'), said1('nope'), said1('fun'), said1('food', 'income')]) {
    await sheet(t, async (s) => {
      await s.send('kopi 6.9');
      assert.deepEqual([s.mine()[0].category_id, s.mine()[0].kind, s.text('.ai-hint')], ['other', 'expense', ['AI 也认不出，先放「其他」']], JSON.stringify(a));
    }, { ai: fakeAi(true, [a]), before: (store) => store.deleteCategory('fun') });
  }
});

test('次数用完、没连上、问的时候出错：各自的小字；收入写「其他收入」；「其他」删掉了就写真的放在哪', async (t) => {
  const boom = async () => { throw new Error('x'); };
  for (const [a, v, line] of [
    [{ ok: false, reason: 'limit' }, 'kopi 6.9', 'AI 次数用完了，先放「餐饮」'],
    [{ ok: false, reason: 'net' }, 'salary 3000', '没连上 AI，先放「其他收入」'],
    [boom, 'kopi 6.9', '没连上 AI，先放「餐饮」'],
  ]) {
    await sheet(t, async (s) => {
      await s.send(v);
      assert.deepEqual(s.text('.ai-hint'), [line]);
    }, { ai: fakeAi(true, [a]), before: (store) => store.deleteCategory('other') });
  }
});

test('没同意（问的那一下才发现设置里关了）：没有小字', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9');
  assert.deepEqual([s.text('.home-row-name'), s.q('.ai-hint').length], [['其他'], 0]);
}, { ai: fakeAi(true, [{ ok: false, reason: 'off' }]) }));

test('改了分类以后，「先放「其他」」那句就收起来；其他小字留着', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9 grab 12');
  assert.deepEqual(s.text('.ai-hint'), ['AI 也认不出，先放「其他」', '一次写一笔，剩下的按一下就记']);
  s.click('.ai-btn', '改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.deepEqual(s.text('.ai-hint'), ['一次写一笔，剩下的按一下就记']);
}, { ai: fakeAi(true) }));

test('小字最多两行：AI 那句、已经有一笔的先说', (t) => sheet(t, async (s) => {
  await s.send('kopi 10 grab 12');
  assert.deepEqual(s.text('.ai-hint'), ['AI 也认不出，先放「其他」', '今天已经有一笔 RM 10.00，同一笔就按撤销']);
}, { ai: fakeAi(true), txs: [old(1, { occurred_on: TODAY })] }));

test('等 AI 的时候又写了一样的一句：只有后面那张说「已经有一笔」', async (t) => {
  const answers = [];
  const slow = () => new Promise((r) => { answers.push(r); });
  await sheet(t, async (s) => {
    await s.send('kopi 6.9');
    await s.send('kopi 6.9');
    for (const r of answers) r(said1('food'));
    await s.wait();
    assert.deepEqual(s.q('.ai-card').map((c) => c.querySelectorAll('.ai-hint').length), [0, 1]);
  }, { ai: fakeAi(true, [slow, slow]) });
});

test('等 AI 的时候那笔被改了、被删了：答案不盖上去，卡照账现在的样子写、没有小字', async (t) => {
  let answer = null;
  const slow = () => new Promise((r) => { answer = r; });
  const opts = () => ({ ai: fakeAi(true, [slow]) });
  await sheet(t, async (s) => {
    await s.send('kopi 6.9');
    assert.equal(s.q('.ai-card').length, 0, '还在等');
    const r = s.mine()[0];
    s.tick(1000);
    await s.store.saveTransaction({ id: r.id, kind: 'expense', amountMinor: 800, categoryId: 'shopping', occurredOn: TODAY, note: 'Kopi O' });
    answer(said1('food'));
    await s.wait();
    assert.deepEqual([s.text('.home-row-name'), s.text('.home-row-amount'), s.subs(), s.q('.ai-hint').length], [['购物'], ['−RM 8.00'], ['Kopi O · 今天'], 0]);
  }, opts());
  await sheet(t, async (s) => {
    await s.send('kopi 6.9');
    await s.store.deleteTransaction(s.mine()[0].id);
    answer(said1('food'));
    await s.wait();
    assert.deepEqual([s.text('.ai-undone-text'), s.mine().length], [['撤销了，RM 6.90 没有记'], 0]);
    assert.equal(s.q('.ai-bot')[0].hasAttribute('data-mood'), false, '不会一直在想');
  }, opts());
});

test('等 AI 的时候关了面板：答案照样写进那笔；收支不同就不动（看不到卡，不能偷偷换）', async (t) => {
  for (const [a, want] of [[said1('food'), ['expense', 'food']], [said1('bonus', 'income'), ['expense', 'other']]]) {
    let answer = null;
    await sheet(t, async (s) => {
      await s.send('kopi 6.9');
      s.view.close();
      await s.wait(1000);
      said();
      answer(a);
      await s.wait(1000);
      assert.deepEqual(s.mine().map((r) => [r.kind, r.category_id]), [want]);
      assert.deepEqual([said(), s.logs], ['', []]);
    }, { ai: fakeAi(true, [() => new Promise((r) => { answer = r; })]) });
  }
});

test('说明出现时关面板：账在、没问、没记住同意；下次认不出再问', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9');
  s.view.close();
  await s.wait(1000);
  assert.deepEqual([s.mine().map((r) => r.category_id), s.ai.asked, s.ai.saved], [['other'], [], []]);
  s.open();
  await s.send('roti 3');
  assert.equal(s.q('.ai-ask').length, 1);
}, { ai: fakeAi(null) }));

test('一送出就关面板：不念说明，也没问', (t) => sheet(t, async (s) => {
  s.type(s.input(), 'kopi 6.9');
  s.enter();
  s.view.close();
  await s.wait(1000);
  assert.deepEqual([said(), s.mine().length, s.ai.asked], ['', 1, []]);
}, { ai: fakeAi(null) }));

test('答案写不进这台：账还在「其他」，出卡、不丢错；同意记不住也一样出卡', async (t) => {
  await sheet(t, async (s) => {
    s.store.recategorize = async () => { throw new Error('QuotaExceededError'); };
    await s.send('kopi 6.9');
    assert.deepEqual([s.text('.home-row-name'), s.logs], [['其他'], ['[ai-sheet] 没存成：Error']]);
  }, { ai: fakeAi(true, [said1('food')]) });
  await sheet(t, async (s) => {
    s.ai.setConsent = async () => { throw new Error('QuotaExceededError'); };
    await s.send('kopi 6.9');
    s.click('.ai-btn', '可以');
    await s.wait();
    assert.equal(s.q('.ai-card').length, 1);
  }, { ai: fakeAi(null, [{ ok: false, reason: 'off' }]) });
});

test('自动记账的分类（TNG 自动、Apple Pay 自动）：不送给 AI，AI 说了也不算', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9');
  assert.deepEqual(s.ai.asked[0].cats.filter((c) => /^auto_/.test(c.id)), []);
  assert.deepEqual([s.text('.home-row-name'), s.text('.ai-hint')], [['其他'], ['AI 也认不出，先放「其他」']]);
}, { ai: fakeAi(true, [said1('auto_tng')]), before: async (store) => { for (const [id, name] of [['auto_tng', 'TNG 自动'], ['auto_applepay', 'Apple Pay 自动']]) await store.saveCategory({ id, kind: 'expense', name, icon: 'other' }); assert.ok(store.categoryById('auto_tng') && store.categoryById('auto_applepay'), '真的有这两个'); } }));

test('［可以］连按两下：只问一次、一张卡；按了马上关面板：照样问、照样写进去', async (t) => {
  await sheet(t, async (s) => {
    await s.send('kopi 6.9');
    const yes = s.one('.ai-btn', '可以');
    fire(yes, 'click');
    fire(yes, 'click');
    await s.wait();
    assert.deepEqual([s.ai.asked.length, s.q('.ai-card').length, s.logs], [1, 1, []]);
  }, { ai: fakeAi(null, [said1('food')]) });
  await sheet(t, async (s) => {
    let go;
    s.ai.setConsent = () => new Promise((r) => { go = r; });
    await s.send('kopi 6.9');
    s.click('.ai-btn', '可以');
    s.view.close();
    await flush();
    assert.equal(s.ai.asked.length, 0, '同意还没记好，不送');
    go();
    await s.wait(1000);
    assert.deepEqual([s.ai.asked.length, s.mine()[0].category_id, s.logs], [1, 'food', []]);
  }, { ai: fakeAi(null, [said1('food')]) });
});

test('接真的 ai-note.js：没回答、按［不用］、同意存不进去，都一个字没送出；按［可以］才送', async (t) => {
  for (const [label, broken, want] of [[null, false, 0], [NO, false, 0], ['可以', true, 0], ['可以', false, 1]]) {
    const sent = [];
    const note = {};
    await sheet(t, async (s) => {
      if (broken) s.store.setMeta = async () => { throw new Error('QuotaExceededError'); };
      await s.send('kopi 6.9');
      assert.equal(sent.length, 0, '说明还没按');
      if (label) s.click('.ai-btn', label);
      await s.wait();
      assert.equal(sent.length, want, `${label} ${broken}`);
      if (want) assert.deepEqual([JSON.parse(sent[0]).text, s.text('.home-row-name')], ['Kopi 6.90', ['餐饮']]);
    }, {
      ai: note,
      before: (store) => { Object.assign(note, createAiNote({ store, userId: 'u-A', isOnline: () => true, getSession: async () => ({ session: { user_id: 'u-A', access_token: 'x' } }), fetchFn: async (_u, o) => { sent.push(o.body); return new Response(JSON.stringify({ category_id: 'food', kind: 'expense' }), { status: 200 }); } })); },
    });
  }
});

test('很长的名字：送出去的字不超过服务器收的 200，金额还在', (t) => sheet(t, async (s) => {
  await s.send(`${'很长'.repeat(98)} 5`);
  const { text } = s.ai.asked[0];
  assert.ok([...text].length <= 200, String([...text].length));
  assert.match(text, / 5\.00$/);
}, { ai: fakeAi(true) }));

// ---------------- 圆扣飞过去、飞回来 ----------------
/** 飞的那颗要去哪：[左, 上, 大小]。 */
const spot = (t) => { const m = /^translate\((.+)px, (.+)px\) scale\((.+)\)$/.exec(t); assert.ok(m, t); return [Number(m[1]), Number(m[2]), Math.round(m[3] * 104)]; };
const landed = (s) => fire(s.q('.bot-fly')[0], 'transitionend');
const HOME = [370, 467, 54];
const BIG = [168, 164, 104];
const SMALL = [187, 135, 66];

test('打开：圆扣从首页那颗的位置飞到面板里停好的位置（面板还在往上滑也算得对）；飞的时候首页、面板里的都看不见；到了才换', (t) => sheet(t, async (s) => {
  const [fly] = s.q('.bot-fly');
  assert.equal(document.body.children.at(-1), fly, '在面板上面');
  assert.equal(fly.getAttribute('aria-hidden'), 'true');
  assert.deepEqual([spot(fly.drawn), spot(fly.style.transform)], [HOME, BIG]);
  assert.deepEqual([s.away(), s.calls], [[true], ['hide']]);
  assert.equal(fly.classList.contains('is-press'), true, '先弹一下');
  s.tick(130);
  assert.equal(fly.classList.contains('is-press'), false);
  fire(fly.children.at(-1), 'transitionend');
  assert.equal(s.q('.bot-fly').length, 1, '里面的眼睛动完不算到了');
  landed(s);
  assert.deepEqual([s.q('.bot-fly').length, s.away(), s.calls], [0, [false], ['hide']]);
}));

test('没收到「飞完了」（分页在背景）：一下子也会换过来', (t) => sheet(t, async (s) => {
  s.tick(1000);
  assert.deepEqual([s.q('.bot-fly').length, s.away()], [0, [false]]);
}));

test('还在飞就送出：改飞去变小以后的位置，不会先到大的再跳一下', (t) => sheet(t, async (s) => {
  s.click('.ai-eg', 'grab 12');
  assert.deepEqual(spot(s.q('.bot-fly')[0].style.transform), SMALL);
  landed(s);
  await s.wait();
  assert.deepEqual(s.away(), [false]);
}));

test('关面板：从面板里那颗现在的位置（下拉到一半也对）飞回首页；首页重画后再对准一次；到了首页那颗才出来', (t) => sheet(t, async (s) => {
  landed(s);
  s.geo.panelTop = 300;
  s.geo.home = { left: 370, top: 480, width: 54, height: 54 }; // 开着的时候首页动过了
  s.view.close();
  const [fly] = s.q('.bot-fly');
  assert.deepEqual([spot(fly.drawn), spot(fly.style.transform)], [[168, 392, 104], [370, 480, 54]]);
  assert.deepEqual([s.away(), s.calls], [[true], ['hide']]);
  s.geo.home = { left: 370, top: 502, width: 54, height: 54 };
  s.tick(400);
  assert.deepEqual(spot(fly.style.transform), [370, 502, 54], '退场播完首页才重画');
  assert.deepEqual(s.calls, ['hide']);
  landed(s);
  assert.deepEqual([s.q('.bot-fly').length, s.calls], [0, ['hide', 'show']]);
  s.tick(5000);
  assert.deepEqual(s.calls, ['hide', 'show'], '只放回来一次');
}));

test('关了面板马上切到别的分页（首页量不到位置）：直接收掉，不会往左上角缩没；首页那颗在', (t) => sheet(t, async (s) => {
  landed(s);
  s.view.close();
  s.geo.home = { left: 0, top: 0, width: 0, height: 0 };
  s.tick(400);
  assert.deepEqual([s.q('.bot-fly').length, s.calls], [0, ['hide', 'show']]);
}));

test('飞进去的途中就关：同一颗直接掉头飞回去', (t) => sheet(t, async (s) => {
  const [fly] = s.q('.bot-fly');
  s.view.close();
  assert.deepEqual(s.q('.bot-fly'), [fly]);
  assert.deepEqual(spot(fly.style.transform), HOME);
  landed(s);
  s.tick(5000);
  assert.deepEqual([s.q('.bot-fly').length, s.calls, s.logs], [0, ['hide', 'show'], []]);
}));

test('飞回去的途中又点首页：同一颗掉头飞进新的面板；首页那颗等到真的回来才出来', (t) => sheet(t, async (s) => {
  landed(s);
  s.view.close();
  const [fly] = s.q('.bot-fly');
  s.tick(100);
  const again = s.open();
  assert.deepEqual(s.q('.bot-fly'), [fly]);
  assert.deepEqual(spot(fly.style.transform), BIG);
  s.tick(400);
  assert.deepEqual(spot(fly.style.transform), BIG, '上一次的「再对准」不会把它拉回首页');
  landed(s);
  assert.deepEqual([s.away().at(-1), s.calls.includes('show')], [false, false]);
  again.close();
  s.tick(5000);
  assert.deepEqual([s.q('.bot-fly').length, s.calls.filter((c) => c === 'show').length], [0, 1]);
}));

test('很快开关十次：画面上没有多出来的圆扣，首页那颗在', (t) => sheet(t, async (s) => {
  s.view.close();
  for (let i = 0; i < 10; i += 1) { s.tick(i * 30); s.open().close(); }
  assert.ok(s.q('.bot-fly').length <= 1);
  s.tick(5000);
  assert.deepEqual([s.q('.bot-fly').length, s.calls.at(-1), s.logs], [0, 'show', []]);
}));

test('减少动态：不飞，直接换', async (t) => {
  globalThis.matchMedia = (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' });
  try {
    await sheet(t, async (s) => {
      assert.deepEqual([s.q('.bot-fly').length, s.away(), s.calls], [0, [false], ['hide']]);
      s.view.close();
      assert.equal(s.q('.bot-fly').length, 0);
      s.tick(400);
      assert.deepEqual(s.calls, ['hide', 'show']);
    });
  } finally { delete globalThis.matchMedia; }
});

// ---------------- 键盘 ----------------
const phone = (coarse) => {
  const on = [];
  window.visualViewport = {
    height: 844, offsetTop: 0,
    addEventListener: (type, f) => on.push([type, f]),
    removeEventListener: (type, f) => { const i = on.findIndex((l) => l[0] === type && l[1] === f); if (i >= 0) on.splice(i, 1); },
  };
  globalThis.matchMedia = (q) => ({ matches: coarse && q === '(pointer: coarse)' });
  return { on, keyboard(h) { window.visualViewport.height = 844 - h; for (const [type, f] of [...on]) if (type === 'resize') f(); } };
};
const keys = (s) => [s.q('.ai')[0].classList.contains('is-keys'), s.q('.modal-sheet')[0].style.getPropertyValue('--keyboard-guess')];

test('触控手机：一打开就先垫一个估计的键盘高（画面的 42%），圆扣直接用小的排法；量到真的键盘就拿掉、收起来就换回', async (t) => {
  let vv = null;
  try {
    await sheet(t, async (s) => {
      assert.deepEqual(keys(s), [true, '354px']);
      const [fly] = s.q('.bot-fly');
      assert.deepEqual(spot(fly.style.transform), SMALL);
      const goal = fly.style.transform;
      s.geo.panelTop = 901.013; // 滑到一半：量出来会差一点点小数
      vv.keyboard(336);
      assert.equal(fly.style.transform, goal, '去的地方没变就不重新飞');
      assert.deepEqual(['resize', 'scroll'].map((type) => vv.on.filter((l) => l[0] === type).length), [2, 2], 'sheet.js 一个、这里一个');
      assert.deepEqual(keys(s), [true, '']);
      s.tick(700);
      assert.deepEqual(keys(s), [true, '']);
      vv.keyboard(0);
      assert.deepEqual(keys(s), [false, '']);
      assert.deepEqual(spot(s.q('.bot-fly')[0].style.transform), BIG, '还在飞就改去大的位置');
      s.view.close();
      assert.deepEqual(vv.on, [], '关了就不听了');
    }, { before: () => { vv = phone(true); } });
  } finally { delete globalThis.matchMedia; }
});

test('等 0.7 秒键盘都没出来（外接键盘）：估计的高度拿掉、换回大的；不是触控的从来不垫', async (t) => {
  try {
    await sheet(t, async (s) => {
      s.tick(699);
      assert.deepEqual(keys(s), [true, '354px']);
      s.tick(1);
      assert.deepEqual(keys(s), [false, '']);
    }, { before: () => phone(true) });
    await sheet(t, async (s) => { assert.deepEqual(keys(s), [false, '']); }, { before: () => phone(false) });
  } finally { delete globalThis.matchMedia; }
});

test('键盘出来、收起：最后那句还看得到', async (t) => {
  let vv = null;
  try {
    await sheet(t, async (s) => {
      await s.send('zus 6.9');
      const [log] = s.q('.ai-log');
      log.scrollTop = 0;
      log.getBoundingClientRect = () => ({ top: 200, bottom: 400 });
      s.q('.ai-turn')[0].getBoundingClientRect = () => ({ top: 300, bottom: 450 });
      vv.keyboard(336);
      assert.equal(log.scrollTop, 68);
    }, { before: () => { vv = phone(false); } });
  } finally { delete globalThis.matchMedia; }
});

// ---------------- 接线、样式 ----------------
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('接线：app.js 把首页的圆扣接到面板；新档在离线清单；离开 10 分钟回来，面板开着就不跳回今天', () => {
  assert.match(src('js/app.js'), /import \{ openAiSheet \} from '\.\/ui\/ai-sheet\.js';/);
  assert.match(src('js/app.js'), /const openAi = \(o\) => openAiSheet\(store, \{ ai: aiNote, \.\.\.o \}\);/);
  assert.match(src('sw.js'), /'\.\/js\/ui\/ai-sheet\.js',/);
  assert.match(src('js/ui/home.js'), /document\.querySelector\('\.modal-sheet \.entry, \.modal-sheet\.is-ai'\)/);
  assert.doesNotMatch(src('js/ui/ai-sheet.js'), /innerHTML/);
});

const rule = (sel) => { const b = blockAfter(css, `\n${sel} {`); assert.ok(b, sel); return b; };

test('样式：面板自己不捲、讯息区捲、输入条固定在下面、跟着键盘', () => {
  const body = rule('.modal-sheet.is-ai .modal-sheet-body');
  assert.match(body, /display:\s*flex;/);
  assert.match(body, /flex-direction:\s*column;/);
  assert.match(body, /overflow:\s*visible;/, '圆扣跳起来会高过标题列下缘');
  assert.match(body, /padding-bottom:[^;]*var\(--keyboard, 0px\)[^;]*var\(--safe-bottom\)/);
  const log = rule('.ai-log');
  assert.match(log, /flex:\s*1 1 0;/);
  assert.match(log, /min-height:\s*0;/);
  assert.match(log, /overflow-y:\s*auto;/);
  assert.match(rule('.ai-bar'), /flex:\s*none;/);
  assert.match(rule('.ai-input'), /font-size:\s*max\(16px, 1rem\);/, '小于 16 iPhone 会放大整页');
});

test('样式：圆扣 104，缩成 66 用 scale（不改 --s）；按得到的至少 44；分类最多 4 栏、字大了自己变少', () => {
  assert.match(rule('.ai-bot'), /--s:\s*104px;/);
  for (const sel of ['.ai-eg', '.ai-btn', '.ai-back']) assert.match(rule(sel), /min-height:\s*var\(--hit\);/, sel);
  assert.match(rule('.ai-send'), /width:\s*var\(--hit\);\s*height:\s*var\(--hit\);/);
  assert.match(rule('.ai-cats'), /grid-template-columns:\s*repeat\(auto-fill, minmax\(min\(100%, max\(3\.6rem, \(100% - 25px\) \/ 4\)\), 1fr\)\);/);
});

test('样式：动画只动 transform、opacity；减少动态全部不动', () => {
  const pop = blockAfter(css, '@keyframes ai-pop {');
  assert.deepEqual([...new Set([...pop.matchAll(/([\w-]+):/g)].map((m) => m[1]))].sort(), ['opacity', 'transform']);
  const at = css.indexOf('\n.ai-bot {');
  const calm = css.indexOf('@media (prefers-reduced-motion: reduce)', at);
  assert.match(css.slice(calm, calm + 400), /\.ai-say, \.ai-cat \{ animation: none; \}/);
  assert.match(css.slice(calm, calm + 400), /\.ai-bot, \.ai-hello, \.ai-hello > \*, \.ai-send \{ transition: none; \}/);
});

test('样式：飞的那颗以 104 为底缩放、盖在面板上面、按不到；看不见时不做变大变小的动画，量得到停好的位置；键盘的估计高度也垫', () => {
  const fly = rule('.bot-fly');
  for (const re of [/--s:\s*104px;/, /position:\s*fixed;/, /z-index:\s*101;/, /pointer-events:\s*none;/, /transform-origin:\s*0 0;/, /transition:\s*transform 0\.56s cubic-bezier\(0\.3, 1\.2, 0\.4, 1\);/]) assert.match(fly, re);
  assert.match(css, /\n\.bot\.is-away \{ opacity: 0; \}/);
  assert.match(rule('.ai-bot.is-away'), /transition:\s*none;/);
  assert.match(css, /\n\.ai\.is-small \.ai-bot, \.ai\.is-keys \.ai-bot \{ transform: translateY\(-48px\) scale\(0\.6346\); \}/);
  assert.match(css, /\n\.ai\.is-keys \.ai-hello > \* \{ transform: none; \}/);
  assert.match(rule('.modal-sheet.is-ai .modal-sheet-body'), /padding-bottom:\s*max\(calc\(max\(var\(--keyboard, 0px\), var\(--keyboard-guess, 0px\)\) \+ 10px\), var\(--safe-bottom\), 16px\);/);
});

test('样式：空面板的字放不下就自己捲，框底停在输入条上面（不能用 transform 往下推，会连框底一起推过去）；胶囊跟圆扣之间有空', () => {
  assert.match(rule('.ai-hello'), /inset:\s*77px 0 0;/);
  assert.match(rule('.ai-hello > *'), /transform:\s*translateY\(66px\);/);
  assert.match(rule('.ai-hello'), /overflow-y:\s*auto;/);
  assert.doesNotMatch(rule('.ai-hello'), /transform:/);
  assert.match(css, /\n\.modal-sheet\.is-ai \.entry-day \{ margin-bottom: 8px; \}/);
  assert.match(css, /\n\.ai-bar:focus-within \{ box-shadow: 0 0 0 2px var\(--ink\), var\(--row-shadow\); \}/);
});

test('样式：问要不要给 AI 那张跟账卡同样子；两颗钮放不下就上下排；减少动态、增加对比度都有它', () => {
  assert.match(css, /\n\.ai-card, \.ai-ask \{ margin-top: 8px;/);
  assert.match(rule('.ai-ask .ai-two'), /grid-template-columns:\s*repeat\(auto-fit, minmax\(min\(100%, 7\.6rem\), 1fr\)\);/);
  assert.match(css, /\n\.ai-btn\[aria-expanded="true"\], \.ai-btn\.is-main \{ background: var\(--sel-bg\); color: var\(--sel-ink\); \}/);
  assert.match(css, /\.ai-me, \.ai-card, \.ai-ask, \.ai-undone, \.ai-say, \.ai-cat \{ animation: none; \}/);
  assert.match(css, /\n  \.ai-bar, \.ai-eg, \.ai-card, \.ai-ask, \.ai-say \{ box-shadow: 0 0 0 1px var\(--ink-2\); \}/);
});
