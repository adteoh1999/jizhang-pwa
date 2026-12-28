// AI 记账（v5.0）的面板：写一句就记好、卡上改分类和撤销、一次两笔、认不出时说什么（设计 §4–§6、§13）。
// 面板真的开在假 DOM 上、用真的 store；样式读 app.css。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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
  // 画面上的位置（照 440×956）：面板从最下面滑上来；中间那块＝面板 884 扣掉标题 63、输入条 70、下面留的（34，键盘出来就是键盘＋10）
  const geo = { panelTop: 956, panel: 884, title: 30, hint: 0, input: 0, home: { left: 370, top: 467, width: 54, height: 54 } };
  const px = (el, k) => parseFloat(el.style.getPropertyValue(k)) || 0;
  const stage = (el) => { const p = el.closest('.modal-sheet'); return geo.panel - 63 - 70 - Math.max(px(p, '--keyboard') + 10, px(p, '--keyboard-guess') + 10, 34); };
  const box = (left, top, width) => ({ left, top, width, height: width, right: left + width, bottom: top + width });
  document.createElement = (tag) => {
    const el = make(tag);
    const is = (c) => el.classList.contains(c);
    el.scrollTop = 0;
    el.getBoundingClientRect = () => {
      if (is('modal-sheet')) return box(0, geo.panelTop, 440);
      if (!is('ai-bot')) return box(0, 0, 0);
      const top = geo.panelTop + 63 + px(el.closest('.ai'), '--bot-y');
      return el.closest('.is-small') ? box(187, top, 66) : box(168, top, 104);
    };
    Object.defineProperty(el, 'offsetHeight', { get: () => (is('modal-sheet') ? geo.panel : is('ai-hello-title') ? geo.title : 0) });
    Object.defineProperty(el, 'clientHeight', { get: () => (is('overlay') ? 956 : is('ai-stage') ? stage(el) : 0) });
    Object.defineProperty(el, 'clientWidth', { get: () => (is('ai-input') ? geo.input : 0) });
    Object.defineProperty(el, 'scrollWidth', { get: () => (is('ai-hint-width') ? geo.hint : 0) });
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

test('空的时候：只有圆扣和「写一句，我帮你记」，没有例子、没有别的字；写了一句那段话就不见，读屏也念不到', (t) => sheet(t, async (s) => {
  assert.deepEqual(s.text('.ai-stage'), ['写一句，我帮你记']);
  assert.deepEqual(s.q('.ai')[0].querySelectorAll('button').map((b) => b.getAttribute('aria-label')), ['记下来'], '没有可以按的例子');
  assert.equal(s.q('.ai')[0].classList.contains('is-small'), false);
  await s.send('昨天 打油 50');
  const [tx] = s.mine();
  assert.deepEqual([tx.kind, tx.amount_minor, tx.occurred_on, tx.note, tx.source, s.mine().length], ['expense', 5000, '2026-12-23', '打油', 'bot', 1]);
  assert.equal(s.input().value, '');
  assert.deepEqual([s.q('.ai-hello')[0].classList.contains('is-off'), s.q('.ai-hello')[0].inert], [true, true]);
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

test('按送出钮一样能记；按下去不抢走光标', (t) => sheet(t, async (s) => {
  assert.equal(fire(s.q('.ai-send')[0], 'mousedown').defaultPrevented, true);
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
  assert.deepEqual(s.text('.ai-undone-text .nb'), ['没有记'], '字很大也不拆开');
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
  assert.equal(said(), '记好了，其他，Kopi，RM 10.00，今天，一次写一笔，剩下的按一下就记，今天已经有一笔 RM 10.00，同一笔就按撤销');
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
  fire(s.q('.ai-log')[0], 'pointerdown', { clientX: 500, clientY: 956 + 63 + 222 + 52 });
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
  assert.equal(log.scrollTop, 44, '最多捲到那一格的上面，还留 16 给淡掉那截');
  s.click('.ai-btn', '改分类');
  log.scrollTop = 0;
  rect(turn, 260, 545);
  s.click('.ai-btn', '改分类');
  assert.equal(log.scrollTop, 45 + 18, '刚好放得下、两头的空不够：先让下面那张卡整张清楚');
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
  assert.deepEqual([s.ai.saved, s.q('.ai-ask').length, s.text('.home-row-name'), s.q('.ai-hint').length], [[true], 0, ['餐饮'], 0], '1.5 秒后 AI 才回');
  const cats = [...s.store.categories('expense'), ...s.store.categories('income')];
  assert.equal(s.ai.asked[0].text, 'Kopi 6.90', '备注＋认出的金额：日期不用送');
  assert.deepEqual(s.ai.asked[0].cats, cats);
  await s.send('roti 3');
  assert.deepEqual([s.ai.asked.length, s.q('.ai-ask').length], [2, 0]);
}, { ai: fakeAi(null, [() => new Promise((r) => { setTimeout(() => r(said1('food')), 1500); })]) }));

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

test('次数用完、没网络、AI 没回、问的时候出错：各自的小字；收入写「其他收入」；「其他」删掉了就写真的放在哪', async (t) => {
  const boom = async () => { throw new Error('x'); };
  for (const [a, v, line] of [
    [{ ok: false, reason: 'limit' }, 'kopi 6.9', 'AI 次数用完了，先放「餐饮」'],
    [{ ok: false, reason: 'offline' }, 'kopi 6.9', '现在没网络，先放「餐饮」'],
    [{ ok: false, reason: 'net' }, 'salary 3000', '这次没认出来，先放「其他收入」'],
    [boom, 'kopi 6.9', '这次没认出来，先放「餐饮」'],
  ]) {
    await sheet(t, async (s) => {
      await s.send(v);
      assert.deepEqual(s.text('.ai-hint'), [line]);
    }, { ai: fakeAi(true, [a]), before: (store) => store.deleteCategory('other') });
  }
});

/** 慢慢回的 AI。x.answer(答案)＝现在才回。 */
const slowAi = (on = true) => {
  const wait = [];
  const ai = fakeAi(on, Array.from({ length: 3 }, () => () => new Promise((r) => { wait.push(r); })));
  ai.answer = (a) => wait.shift()(a);
  return ai;
};
const pressed = (s) => s.q('.ai-cat').filter((b) => b.getAttribute('aria-pressed') === 'true').map(s.dom.textOf);

test('等 AI 满 2 秒还没回：先出卡放「其他」、说还在问；回来了就换分类、那行字收起来、念一次、圆扣再笑', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9');
  s.tick(1399);
  await flush();
  assert.equal(s.q('.ai-card').length, 0, '还没到 2 秒');
  s.tick(1);
  await flush();
  assert.deepEqual([s.text('.home-row-name'), s.text('.ai-hint')], [['其他'], ['还在问 AI，先放「其他」']]);
  assert.equal(said(), '记好了，其他，Kopi，RM 6.90，今天，还在问 AI，先放「其他」');
  s.tick(5000);
  assert.equal(s.q('.ai-bot')[0].classList.contains('is-happy'), false, '笑完了');
  said();
  s.ai.answer(said1('food'));
  await flush();
  assert.deepEqual([s.q('.ai-card').length, s.text('.home-row-name'), s.q('.ai-hint').length, s.mine()[0].category_id], [1, ['餐饮'], 0, 'food']);
  assert.equal(said(), '记好了，餐饮，Kopi，RM 6.90，今天');
  assert.equal(s.q('.ai-bot')[0].classList.contains('is-happy'), true);
}, { ai: slowAi() }));

test('2 秒从真的开始问 AI 算起：他还没按［可以］，等多久都不出卡', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9');
  await s.wait(60_000);
  assert.deepEqual([s.q('.ai-ask').length, s.q('.ai-card').length], [1, 0]);
  s.click('.ai-btn', '可以');
  await s.wait(1999);
  assert.equal(s.q('.ai-card').length, 0);
  await s.wait(1);
  assert.deepEqual(s.text('.ai-hint'), ['还在问 AI，先放「其他」']);
}, { ai: slowAi(null) }));

test('先出卡以后 AI 才说没有：那行字换成原因、念一次；不会再多一行', async (t) => {
  for (const [a, line] of [[{ ok: false, reason: 'net' }, '这次没认出来，先放「其他」'], [{ ok: false, reason: 'offline' }, '现在没网络，先放「其他」'], [{ ok: false, reason: 'limit' }, 'AI 次数用完了，先放「其他」'], [said1('other'), 'AI 也认不出，先放「其他」']]) {
    await sheet(t, async (s) => {
      await s.send('kopi 6.9');
      await s.wait(2000);
      said();
      s.ai.answer(a);
      await flush();
      assert.deepEqual([s.text('.ai-hint'), said(), s.text('.home-row-name')], [[line], line, ['其他']]);
    }, { ai: slowAi() });
  }
});

test('先出卡以后他自己改了分类：AI 回来不换、不念、圆扣不再笑，也不会又冒出小字', async (t) => {
  for (const a of [said1('food'), said1('bonus', 'income'), { ok: false, reason: 'net' }]) {
    await sheet(t, async (s) => {
      await s.send('kopi 6.9');
      await s.wait(2000);
      s.click('.ai-btn', '改分类');
      s.click('.ai-cat', '购物');
      await flush();
      s.tick(5000);
      said();
      s.ai.answer(a);
      await flush();
      assert.deepEqual([s.mine().map((r) => [r.kind, r.category_id]), s.text('.home-row-name'), s.q('.ai-hint').length, said()], [[['expense', 'shopping']], ['购物'], 0, '']);
      assert.equal(s.q('.ai-bot')[0].classList.contains('is-happy'), false);
    }, { ai: slowAi() });
  }
});

test('先出卡以后撤销了：AI 回来不会变回来、不念；放回去的卡不再写「还在问 AI」', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9');
  await s.wait(2000);
  s.click('.ai-btn', '撤销');
  await flush();
  said();
  s.ai.answer(said1('food'));
  await flush();
  assert.deepEqual([s.mine().length, s.q('.ai-undone').length, said()], [0, 1, '']);
  s.click('.ai-back', '放回去');
  await flush();
  assert.deepEqual([s.text('.home-row-name'), s.q('.ai-hint').length], [['其他'], 0]);
}, { ai: slowAi() }));

test('先出卡以后撤销又放回去、或传上去时服务器改了时间：他没改过分类，AI 回来照样换', async (t) => {
  for (const touch of [
    async (s) => { s.click('.ai-btn', '撤销'); await flush(); s.tick(1000); s.click('.ai-back', '放回去'); },
    async (s) => { const rows = await s.store.pendingRows('transactions'); await s.store.markUploaded('transactions', rows, [{ id: s.mine()[0].id, updated_at: '2026-12-24T11:50:00.000Z' }]); },
  ]) {
    await sheet(t, async (s) => {
      await s.send('kopi 6.9');
      await s.wait(2000);
      const was = s.mine()[0].updated_at;
      await touch(s);
      await flush();
      assert.notEqual(s.mine()[0].updated_at, was, '时间真的变了');
      s.ai.answer(said1('food'));
      await flush();
      assert.deepEqual([s.mine()[0].category_id, s.text('.home-row-name'), s.q('.ai-hint').length], ['food', ['餐饮'], 0]);
    }, { ai: slowAi() });
  }
});

test('先出卡以后他自己选了「其他」（直接按、或改去别的又改回来）：也是他选的，AI 回来不换', async (t) => {
  for (const names of [['其他'], ['购物', '其他']]) {
    await sheet(t, async (s) => {
      await s.send('kopi 6.9');
      await s.wait(2000);
      for (const name of names) {
        s.click('.ai-btn', '改分类');
        s.click('.ai-cat', name);
        await flush();
      }
      s.ai.answer(said1('food'));
      await flush();
      assert.deepEqual([s.mine()[0].category_id, s.text('.home-row-name'), s.q('.ai-hint').length], ['other', ['其他'], 0]);
    }, { ai: slowAi() });
  }
});

test('两句都先出卡、后面那句的答案先回：各自换各自的卡', (t) => sheet(t, async (s) => {
  const answers = [];
  s.ai.ask = () => new Promise((r) => { answers.push(r); });
  await s.send('kopi 6.9');
  await s.send('kasut 80');
  await s.wait(2000);
  answers[1](said1('shopping'));
  await flush();
  assert.deepEqual([s.text('.home-row-name'), s.q('.ai-card').map((c) => c.querySelectorAll('.ai-hint').length)], [['其他', '购物'], [1, 0]]);
  answers[0](said1('food'));
  await flush();
  assert.deepEqual([s.text('.home-row-name'), s.q('.ai-hint').length], [['餐饮', '购物'], 0]);
}, { ai: fakeAi(true) }));

test('答案看不懂、写不进这台：不丢错，照样说「这次没认出来」，不会一直写「还在问 AI」', async (t) => {
  for (const [slow, bad] of [[false, undefined], [true, undefined], [true, said1('food')]]) {
    await sheet(t, async (s) => {
      let answer;
      s.ai.ask = () => (slow ? new Promise((r) => { answer = r; }) : Promise.resolve(bad));
      s.store.recategorize = async () => { throw new Error('x'); };
      await s.send('kopi 6.9');
      if (slow) { await s.wait(2000); answer(bad); await flush(); }
      assert.deepEqual([s.text('.home-row-name'), s.text('.ai-hint')], [['其他'], ['这次没认出来，先放「其他」']]);
    }, { ai: fakeAi(true) });
  }
});

test('正开着「改分类」时 AI 才回：格子不收、不重画，只有亮的那格换过去；AI 说是收入才整排换成收入的', async (t) => {
  await sheet(t, async (s) => {
    await s.send('kopi 6.9');
    await s.wait(2000);
    s.click('.ai-btn', '改分类');
    const cells = s.q('.ai-cat');
    assert.deepEqual(pressed(s), ['其他']);
    s.ai.answer(said1('food'));
    await flush();
    assert.deepEqual([s.q('.ai-cat'), pressed(s)], [cells, ['餐饮']]);
    s.click('.ai-cat', '购物');
    await flush();
    assert.equal(s.mine()[0].category_id, 'shopping');
  }, { ai: slowAi() });
  await sheet(t, async (s) => {
    await s.send('ang pow 50');
    await s.wait(2000);
    s.click('.ai-btn', '改分类');
    s.ai.answer(said1('bonus', 'income'));
    await flush();
    assert.deepEqual([s.text('.ai-cat'), pressed(s)], [s.store.categories('income').map((c) => c.name), ['奖金']]);
  }, { ai: slowAi() });
});

test('正开着「改分类」时 AI 才回：「还在问」那行不见但位置留着，格子才不会往上跳、按错；格子收起来就拿掉', async (t) => {
  for (const close of ['购物', null]) {
    await sheet(t, async (s) => {
      await s.send('kopi 6.9');
      await s.wait(2000);
      s.click('.ai-btn', '改分类');
      s.ai.answer(said1('food'));
      await flush();
      assert.deepEqual(s.q('.ai-hint').map((e) => e.style.visibility), ['hidden']);
      if (close) s.click('.ai-cat', close); else s.click('.ai-btn', '改分类');
      await flush();
      assert.deepEqual([s.q('.ai-hint').length, s.text('.home-row-name')], [0, [close ?? '餐饮']]);
    }, { ai: slowAi() });
  }
});

test('先出卡以后关了面板：AI 回来照样写进那笔，不念、不丢错；收支不同就不动', async (t) => {
  for (const [a, want] of [[said1('food'), ['expense', 'food']], [said1('bonus', 'income'), ['expense', 'other']]]) {
    await sheet(t, async (s) => {
      await s.send('kopi 6.9');
      await s.wait(2000);
      s.view.close();
      await s.wait(1000);
      said();
      s.ai.answer(a);
      await s.wait(1000);
      assert.deepEqual([s.mine().map((r) => [r.kind, r.category_id]), said(), s.logs], [[want], '', []]);
    }, { ai: slowAi() });
  }
});

test('画面上不写「没连上」：看起来像没连 Telegram（用户 12-24 定）；只有「一键设定」那句照他 12-28 的设计档', () => {
  const dir = new URL('../js/', import.meta.url);
  const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 50);
  const ok = '还没连上。再按一次试试，还是不行就看「弄不好？」。';
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8').replace(ok, ''), /没连上/, f);
});

test('没同意（问的那一下才发现设置里关了）：没有小字', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9');
  assert.deepEqual([s.text('.home-row-name'), s.q('.ai-hint').length], [['其他'], 0]);
}, { ai: fakeAi(true, [{ ok: false, reason: 'off' }]) }));

test('改了分类以后，「先放「其他」」那句就收起来；其他小字留着', (t) => sheet(t, async (s) => {
  await s.send('kopi 6.9 grab 12');
  s.click('.ai-btn', '改分类');
  s.click('.ai-btn', '改分类');
  assert.deepEqual(s.text('.ai-hint'), ['一次写一笔，剩下的按一下就记', 'AI 也认不出，先放「其他」'], '打开又收起、没有选：还在');
  s.click('.ai-btn', '改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.deepEqual(s.text('.ai-hint'), ['一次写一笔，剩下的按一下就记']);
}, { ai: fakeAi(true) }));

const REST = '一次写一笔，剩下的按一下就记';
const TWIN = '今天已经有一笔 RM 10.00，同一笔就按撤销';
test('小字最多两行，先后：剩下的、同样金额、认不出分类（次数用完、没网络也算）', async (t) => {
  for (const [text, a, want] of [
    ['kopi 10 grab 12', { ok: true, categoryId: null, kind: null }, [REST, TWIN]],
    ['kopi 10 grab 12', { ok: false, reason: 'offline' }, [REST, TWIN]],
    ['kopi 11 grab 12', { ok: false, reason: 'limit' }, [REST, 'AI 次数用完了，先放「其他」']],
    ['kopi 10', { ok: false, reason: 'offline' }, [TWIN, '现在没网络，先放「其他」']],
  ]) {
    await sheet(t, async (s) => {
      await s.send(text);
      assert.deepEqual(s.text('.ai-hint'), want, text);
    }, { ai: fakeAi(true, [a]), txs: [old(1, { occurred_on: TODAY })] });
  }
});

test('「还在问 AI」也排最后：只有一句在前面就看得到、AI 回来只动它；前面两句占满就不写，AI 回来照样换，不念没写出来的', async (t) => {
  for (const [text, a, before, after, cat, speaks] of [
    ['kopi 11 grab 12', { ok: false, reason: 'net' }, [REST, '还在问 AI，先放「其他」'], [REST, '这次没认出来，先放「其他」'], '其他', '这次没认出来，先放「其他」'],
    ['kopi 11 grab 12', said1('food'), [REST, '还在问 AI，先放「其他」'], [REST], '餐饮', '记好了，餐饮，Kopi，RM 11.00，今天'],
    ['kopi 10 grab 12', { ok: false, reason: 'net' }, [REST, TWIN], [REST, TWIN], '其他', ''],
    ['kopi 10 grab 12', said1('food'), [REST, TWIN], [REST, TWIN], '餐饮', '记好了，餐饮，Kopi，RM 10.00，今天'],
  ]) {
    await sheet(t, async (s) => {
      await s.send(text);
      await s.wait(2000);
      assert.deepEqual(s.text('.ai-hint'), before);
      said();
      s.ai.answer(a);
      await flush();
      assert.deepEqual([s.text('.ai-hint'), s.text('.home-row-name'), said(), s.logs], [after, [cat], speaks, []]);
    }, { ai: slowAi(), txs: [old(1, { occurred_on: TODAY })] });
  }
});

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
const BIG = [168, 357, 104]; // 空的：上面留空的四成（中间 717 － 字 30 － 圆扣和空隙 132）
const SMALL = [187, 135, 66]; // 有讯息：最上面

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
  s.type(s.input(), 'grab 12');
  s.enter();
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
  assert.deepEqual([spot(fly.drawn), spot(fly.style.transform)], [[168, 585, 104], [370, 480, 54]]);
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
const small = (s) => s.q('.ai')[0].classList.contains('is-small');
const keys = (s) => [small(s), s.q('.modal-sheet')[0].style.getPropertyValue('--keyboard-guess')];

test('触控手机：一打开就先垫一个估计的键盘高（画面的 42%），圆扣照剩下的高度放、放得下就是大的；量到真的键盘就拿掉、收起来就回到中间', async (t) => {
  let vv = null;
  try {
    await sheet(t, async (s) => {
      assert.deepEqual(keys(s), [false, '354px']);
      const [fly] = s.q('.bot-fly');
      assert.deepEqual(spot(fly.style.transform), [168, 225, 104]);
      const goal = fly.style.transform;
      s.geo.panelTop = 901.013; // 滑到一半：量出来会差一点点小数
      vv.keyboard(354);
      assert.equal(fly.style.transform, goal, '去的地方没变就不重新飞');
      vv.keyboard(336);
      assert.deepEqual(spot(fly.style.transform), [168, 232, 104], '真的键盘矮一点：跟着移');
      assert.deepEqual(['resize', 'scroll'].map((type) => vv.on.filter((l) => l[0] === type).length), [2, 2], 'sheet.js 一个、这里一个');
      assert.deepEqual(keys(s), [false, '']);
      s.tick(700);
      assert.deepEqual(keys(s), [false, '']);
      vv.keyboard(0);
      assert.deepEqual(keys(s), [false, '']);
      assert.deepEqual(spot(s.q('.bot-fly')[0].style.transform), BIG, '还在飞就改去新的位置');
      s.view.close();
      assert.deepEqual(vv.on, [], '关了就不听了');
    }, { before: () => { vv = phone(true); } });
  } finally { delete globalThis.matchMedia; }
});

test('等 0.7 秒键盘都没出来（外接键盘）：估计的高度拿掉、换回大的；不是触控的从来不垫', async (t) => {
  try {
    await sheet(t, async (s) => {
      s.tick(699);
      assert.deepEqual(keys(s), [false, '354px']);
      s.tick(1);
      assert.deepEqual(keys(s), [false, '']);
    }, { before: () => phone(true) });
    await sheet(t, async (s) => { assert.deepEqual(keys(s), [false, '']); }, { before: () => phone(false) });
  } finally { delete globalThis.matchMedia; }
});

test('矮的手机键盘出来：大的刚好放得下就不变小；差 1px 才换小的，一样在中间偏上；收起来换回大的；最矮的贴着最上面、不会跑到标题上', async (t) => {
  let vv = null;
  try {
    await sheet(t, async (s) => {
      landed(s);
      const at = () => { const a = s.q('.ai')[0].style; return [small(s), a.getPropertyValue('--bot-y'), a.getPropertyValue('--text-y')]; };
      assert.deepEqual(at(), [false, '222px', '354px'], '圆扣下面隔 28 才是字');
      s.geo.panel = 63 + 70 + 346 + 30 + 132; // 键盘 336 时刚好放得下
      vv.keyboard(336);
      assert.deepEqual(at(), [false, '0px', '132px']);
      s.geo.panel -= 1;
      vv.keyboard(336);
      assert.deepEqual(at(), [true, '19px', '103px']);
      s.geo.panel -= 100;
      vv.keyboard(336);
      assert.deepEqual(at(), [true, '0px', '84px']);
      vv.keyboard(0);
      assert.equal(small(s), false);
      await s.send('zus 6.9');
      vv.keyboard(336);
      vv.keyboard(0);
      assert.deepEqual(at().slice(0, 2), [true, '0px'], '有讯息了：键盘收起来也不会变回大的');
    }, { before: () => { vv = phone(false); } });
  } finally { delete globalThis.matchMedia; }
});

test('输入条的灰字：放不下「例如 zus 6.9」就只写「zus 6.9」；变宽了写回去', async (t) => {
  let vv = null;
  try {
    await sheet(t, async (s) => {
      const ph = () => s.input().getAttribute('placeholder');
      const [ruler] = s.q('.ai-hint-width');
      assert.deepEqual([ph(), s.dom.textOf(ruler), ruler.getAttribute('aria-hidden')], ['例如 zus 6.9', '例如 zus 6.9', 'true']);
      s.view.close();
      await s.wait(1000);
      s.geo.hint = 211;
      s.geo.input = 210;
      s.view = s.open();
      assert.equal(ph(), 'zus 6.9', '一打开就是短的');
      s.geo.input = 211;
      vv.keyboard(300);
      assert.equal(ph(), '例如 zus 6.9', '刚好放得下');
    }, { before: () => { vv = phone(false); } });
  } finally { delete globalThis.matchMedia; }
});

test('送出第一句：圆扣上去，那句话留在原地淡掉（不会跟着飞上去）', (t) => sheet(t, async (s) => {
  const { style } = s.q('.ai')[0];
  await s.send('zus 6.9');
  assert.deepEqual([style.getPropertyValue('--bot-y'), style.getPropertyValue('--text-y')], ['0px', '354px']);
}));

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

test('样式：讯息区上下各 16 慢慢淡掉；没滑动时第一句在 16 下面、最后一张卡停在淡掉那截上面；量灰字的跟输入条同一种字', () => {
  const log = rule('.ai-log');
  for (const p of ['-webkit-mask-image', 'mask-image']) assert.match(log, new RegExp(`\\n\\s*${p}: linear-gradient\\(transparent, #000 16px, #000 calc\\(100% - 16px\\), transparent\\);`));
  assert.match(log, /padding:\s*0 var\(--margin\) 18px;/);
  assert.match(log, /scroll-padding:\s*16px 0;/, '用键盘跳到的钮不停在淡掉那截');
  assert.match(rule('.ai-me'), /margin-top:\s*16px;/);
  assert.match(rule('.ai-hint-width'), /font-size:\s*max\(16px, 1rem\);/);
});

test('样式：圆扣 104，缩成 66 用 scale（不改 --s）；按得到的至少 44；分类最多 4 栏、字大了自己变少', () => {
  assert.match(rule('.ai-bot'), /--s:\s*104px;/);
  for (const sel of ['.ai-btn', '.ai-back']) assert.match(rule(sel), /min-height:\s*var\(--hit\);/, sel);
  assert.match(rule('.ai-send'), /width:\s*var\(--hit\);\s*height:\s*var\(--hit\);/);
  assert.match(rule('.ai-cats'), /grid-template-columns:\s*repeat\(auto-fill, minmax\(min\(100%, max\(3\.6rem, \(100% - 25px\) \/ 4\)\), 1fr\)\);/);
});

test('样式：动画只动 transform、opacity；减少动态全部不动', () => {
  const pop = blockAfter(css, '@keyframes ai-pop {');
  assert.deepEqual([...new Set([...pop.matchAll(/([\w-]+):/g)].map((m) => m[1]))].sort(), ['opacity', 'transform']);
  const at = css.indexOf('\n.ai-bot {');
  const calm = css.indexOf('@media (prefers-reduced-motion: reduce)', at);
  assert.match(css.slice(calm, calm + 400), /\.ai-say, \.ai-cat \{ animation: none; \}/);
  assert.match(css.slice(calm, calm + 400), /\.ai-bot, \.ai-hello, \.overlay\.is-visible \.ai-hello-title, \.ai-send \{ transition: none; \}/);
});

test('样式：飞的那颗以 104 为底缩放、盖在面板上面、按不到；看不见时不做变大变小的动画，量得到停好的位置；键盘的估计高度也垫', () => {
  const fly = rule('.bot-fly');
  for (const re of [/--s:\s*104px;/, /position:\s*fixed;/, /z-index:\s*101;/, /pointer-events:\s*none;/, /transform-origin:\s*0 0;/, /transition:\s*transform 0\.56s cubic-bezier\(0\.3, 1\.2, 0\.4, 1\);/]) assert.match(fly, re);
  assert.match(css, /\n\.bot\.is-away \{ opacity: 0; \}/);
  assert.match(rule('.ai-bot.is-away'), /transition:\s*none;/);
  assert.match(rule('.ai-bot'), /top:\s*0;[^}]*transform-origin:\s*50% 0;\s*transform:\s*translateY\(var\(--bot-y\)\);/);
  assert.match(css, /\n\.ai\.is-small \.ai-bot \{ transform: translateY\(var\(--bot-y\)\) scale\(0\.6346\); \}/);
  assert.match(rule('.modal-sheet.is-ai .modal-sheet-body'), /padding-bottom:\s*max\(calc\(max\(var\(--keyboard, 0px\), var\(--keyboard-guess, 0px\)\) \+ 10px\), var\(--safe-bottom\), 16px\);/);
});

test('样式：空面板的字放不下就自己捲，框底停在输入条上面（不能用 transform 往下推，会连框底一起推过去）；胶囊跟圆扣之间有空', () => {
  assert.match(rule('.ai-hello'), /inset:\s*77px 0 0;/);
  assert.match(rule('.ai-hello-title'), /transform:\s*translateY\(calc\(var\(--text-y\) - 77px\)\);/);
  assert.match(rule('.ai-hello-title'), /font:\s*600 min\(1\.2941rem, 44px\)\/1\.364 /, '字开到最大、键盘出来也看得完');
  assert.doesNotMatch(rule('.ai-hello-title'), /transition/, '一打开就在位置上，不从别的地方滑过来');
  assert.match(css, /\n\.overlay\.is-visible \.ai-hello-title \{ transition: transform /);
  assert.doesNotMatch(css, /\.ai-eg|\.ai-hello-sub|\.is-keys/, '例子拿掉了');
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
  assert.match(css, /\n  \.ai-bar, \.ai-card, \.ai-ask, \.ai-say \{ box-shadow: 0 0 0 1px var\(--ink-2\); \}/);
});
