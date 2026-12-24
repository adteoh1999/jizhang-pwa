// AI 记账（v5.0）的面板：写一句就记好、卡上改分类和撤销、一次两笔、认不出时说什么（设计 §4–§6、§13）。
// 面板真的开在假 DOM 上、用真的 store；样式读 app.css。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withDom, makeStore, flush, said } from './helpers/pocket-ui.js';
import { fire } from './helpers/fake-dom.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { openAiSheet } from '../js/ui/ai-sheet.js';
import { takeFloats, takeSavedForList } from '../js/ui/motion.js';
import { depth } from '../js/ui/nav.js';

const NOW = Date.parse('2026-12-24T12:00:00.000Z'); // 两个时区都是 24 号
const TODAY = '2026-12-24';
const old = (n, o = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, kind: 'expense', amount_minor: 1000, category_id: 'food', occurred_on: '2026-12-20', note: '',
  created_at: '2026-12-20T01:00:00.000Z', updated_at: '2026-12-20T01:00:00.000Z', deleted: false, dirty: 0, ...o,
});

/** 开面板。x.send(字)＝打字、按 Enter、等到有结果。 */
const sheet = (t, fn, { day = null, txs = [], ai = null, before } = {}) => withDom(t, async (x) => {
  takeSavedForList();
  said();
  const make = document.createElement;
  const nodes = [];
  document.createElement = (tag) => { const el = make(tag); el.scrollTop = 0; nodes.push(el); return el; };
  const { store } = await makeStore({ clock: { t: NOW }, txs });
  if (before) await before(store);
  const calls = [];
  const homeBot = { rect: () => ({ left: 370, top: 467, width: 54, height: 54 }), hide: () => calls.push('hide'), show: () => calls.push('show') };
  const open = (o = {}) => openAiSheet(store, { ai, day, homeBot, ...o });
  const q = (sel) => document.querySelectorAll(sel);
  const s = {
    ...x, store, calls, open, q, nodes,
    input: () => x.one('.ai-input'),
    mine: () => store.transactions().filter((r) => r.source === 'bot'),
    text: (sel) => q(sel).map(x.dom.textOf),
    subs: () => q('.ai-card-sub').map((e) => e.querySelectorAll('.nb').map(x.dom.textOf).join(' · ')), // 中间的点是 CSS 画的
    enter: (extra) => fire(s.input(), 'keydown', { key: 'Enter', ...extra }),
    async wait(ms = 600) { await flush(); x.tick(ms); await flush(); },
    async send(v) { x.type(s.input(), v); s.enter(); await s.wait(); },
  };
  s.view = open();
  await fn(s);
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
  assert.equal(document.activeElement, edit, '收起来以后焦点还在');
  assert.equal(s.q('.ai-bot')[0].classList.contains('is-happy'), true);
  assert.equal(said(), '记好了，餐饮，Zus，RM 6.90，今天');

  s.click('.ai-btn', '改分类');
  s.click('.ai-btn', '改分类');
  assert.equal(s.q('.ai-cat').length, 0, '再按一次只收起来');
  s.click('.ai-btn', '改分类');
  await s.send('kopi 3');
  assert.equal(s.q('.ai-cat').length, 0, '又写了一句：上一张收起来');
}));

test('改分类的时候那笔在别的手机删了：不会变回来，卡写「撤销了」', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  await s.store.deleteTransaction(s.mine()[0].id);
  s.click('.ai-btn', '改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.equal(s.mine().length, 0);
  assert.deepEqual(s.text('.ai-undone-text'), ['撤销了，RM 6.90 没有记']);
}));

// ---------------- 撤销 ----------------
test('撤销：账删掉、换成「撤销了，RM 6.90 没有记」＋「放回去」；放回去又是原来那张卡，照旧能改能撤销；焦点跟着走', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  const [{ id }] = s.mine();
  said();
  s.click('.ai-btn', '撤销');
  await flush();
  assert.equal(s.mine().length, 0);
  assert.deepEqual([s.text('.ai-undone-text'), s.q('.ai-card').length, said()], [['撤销了，RM 6.90 没有记'], 0, '撤销了，RM 6.90 没有记']);
  assert.equal(s.dom.textOf(document.activeElement), '放回去');
  assert.deepEqual(takeFloats(), [], '撤销掉的不飘字、圆扣不笑');
  s.click('.ai-back', '放回去');
  await flush();
  assert.deepEqual(s.mine().map((r) => r.id), [id]);
  assert.deepEqual([s.text('.home-row-name'), s.q('.ai-undone').length], [['其他'], 0]);
  assert.equal(s.dom.textOf(document.activeElement), '撤销');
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
  s.open();
  assert.equal(s.input().value, 'grab 12');
  s.type(s.input(), '');
  s.view.close();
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
  fire(s.q('.ai-log')[0], 'pointerdown', { clientX: 100, clientY: 0 });
  assert.equal(eyes.style.transform, 'translate(14%, 0%)');
}));

test('关面板：圆扣的计时器都停了', (t) => sheet(t, async (s) => {
  await s.send('zus 6.9');
  s.view.close();
  assert.equal(s.dom.docListeners('visibilitychange'), 0);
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

// ---------------- 接线、样式 ----------------
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('接线：app.js 把首页的圆扣接到面板；新档在离线清单；离开 10 分钟回来，面板开着就不跳回今天', () => {
  assert.match(src('js/app.js'), /import \{ openAiSheet \} from '\.\/ui\/ai-sheet\.js';/);
  assert.match(src('js/app.js'), /const openAi = \(o\) => openAiSheet\(store, o\);/);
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
  assert.match(rule('.ai.is-small .ai-bot'), /transform:\s*translateY\(-48px\) scale\(0\.6346\);/);
  assert.doesNotMatch(rule('.ai.is-small .ai-bot'), /--s/);
  for (const sel of ['.ai-eg', '.ai-btn', '.ai-back']) assert.match(rule(sel), /min-height:\s*var\(--hit\);/, sel);
  assert.match(rule('.ai-send'), /width:\s*var\(--hit\);\s*height:\s*var\(--hit\);/);
  assert.match(rule('.ai-cats'), /grid-template-columns:\s*repeat\(auto-fill, minmax\(min\(100%, max\(3\.6rem, \(100% - 25px\) \/ 4\)\), 1fr\)\);/);
});

test('样式：动画只动 transform、opacity；减少动态全部不动', () => {
  const pop = blockAfter(css, '@keyframes ai-pop {');
  assert.deepEqual([...new Set([...pop.matchAll(/([\w-]+):/g)].map((m) => m[1]))].sort(), ['opacity', 'transform']);
  const at = css.indexOf('\n.ai-bot {');
  const calm = css.indexOf('@media (prefers-reduced-motion: reduce)', at);
  assert.match(css.slice(calm, calm + 400), /\.ai-me, \.ai-card, \.ai-undone, \.ai-say, \.ai-cat \{ animation: none; \}/);
});

test('样式：空面板的字放不下就自己捲，框底停在输入条上面（不能用 transform 往下推，会连框底一起推过去）；胶囊跟圆扣之间有空', () => {
  assert.match(rule('.ai-hello'), /inset:\s*143px 0 0;/);
  assert.match(rule('.ai-hello'), /overflow-y:\s*auto;/);
  assert.doesNotMatch(rule('.ai-hello'), /transform:/);
  assert.match(css, /\n\.modal-sheet\.is-ai \.entry-day \{ margin-bottom: 8px; \}/);
  assert.match(css, /\n\.ai-bar:focus-within \{ box-shadow: 0 0 0 2px var\(--ink\), var\(--row-shadow\); \}/);
});
