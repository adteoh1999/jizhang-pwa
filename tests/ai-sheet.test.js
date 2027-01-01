// 「AI 记账」整页（v6.0）：写一句就记好（好几笔也行）、卡上改分类、撤销、放回去。问 AI 的在 ai-ask.test.js，样子在 ai-look.test.js。
// 整页真的开在假 DOM 上、用真的 store。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { flush, said } from './helpers/pocket-ui.js';
import { fire } from './helpers/fake-dom.js';
import { page, old, fakeAi, memory, NOTED, TODAY } from './helpers/ai-page.js';
import { takeFloats, takeSavedForList } from '../js/ui/motion.js';
import { carryBot } from '../js/ui/note-card.js';
import { depth } from '../js/ui/nav.js';

const ONE = '刚刚打油 RM80，过 Toll RM6.50，去 Mamak 吃了 RM18';
const EACH = '按一笔就能改分类';
const SOLO = '分类不对，按一下就能改';
const has = (el, c) => el.classList.contains(c);
/** 画面上的位置：讯息区在 100–500，其他照 class 给。回捲了几次、各捲到哪。 */
const rects = (s, places) => {
  const went = [];
  const [log] = s.q('.aip-log');
  log.scrollTo = (o) => { went.push(o); };
  log.getBoundingClientRect = () => ({ top: 100, bottom: 500 });
  const make = document.createElement;
  document.createElement = (tag) => { const el = make(tag); el.getBoundingClientRect = () => places[Object.keys(places).find((c) => has(el, c))] ?? { left: 0, top: 0, width: 0, height: 0 }; return el; };
  return went;
};

// ---------------- 开、关 ----------------
test('整页：没有把手、没有「完成」；左上是返回钮，读屏念「返回」；按下去首页那颗先压扁 110 毫秒，整页才滑上来', (t) => page(t, (s) => {
  const [overlay] = s.q('.overlay');
  assert.deepEqual([has(overlay, 'is-full'), has(overlay, 'is-visible'), has(s.q('.modal-sheet')[0], 'is-ai')], [true, false, true]);
  assert.deepEqual([s.q('.modal-sheet-grabber').length, s.q('.modal-sheet-action').length, s.dom.textOf(s.q('.modal-sheet-title')[0])], [0, 1, 'AI 记账']);
  const back = s.one('.modal-sheet-left');
  assert.deepEqual([back.tagName, back.getAttribute('aria-label'), s.dom.textOf(back), back.querySelectorAll('svg').length], ['BUTTON', '返回', '', 1]);
  s.tick(109);
  assert.equal(has(overlay, 'is-visible'), false);
  s.tick(1);
  assert.equal(has(overlay, 'is-visible'), true);
  s.back();
  assert.equal(depth(), 0);
  s.tick(500);
  assert.equal(s.q('.overlay').length, 1, '还在往下滑（0.5 秒）');
  s.tick(60);
  assert.equal(s.q('.overlay').length, 0);
}));

test('滑到底就收掉，不用等满时间；减少动态不滑：不等那 110 毫秒，淡完就收', async (t) => {
  await page(t, (s) => {
    const [overlay] = s.q('.overlay');
    const [panel] = s.q('.modal-sheet');
    assert.equal(has(panel, 'is-entering'), false, '不用一般面板的进场曲线');
    s.back();
    fire(overlay, 'transitionend');
    assert.equal(s.q('.overlay').length, 1, '整页还没滑完');
    fire(panel, 'transitionend');
    assert.equal(s.q('.overlay').length, 0);
  });
  await page(t, (s) => {
    s.view.close();
    s.tick(1000);
    globalThis.requestAnimationFrame = (f) => { f(); return 0; };
    s.open();
    const [overlay] = s.q('.overlay');
    assert.equal(has(overlay, 'is-visible'), true);
    s.back();
    fire(s.q('.modal-sheet')[0], 'transitionend');
    assert.equal(s.q('.overlay').length, 1);
    fire(overlay, 'transitionend');
    assert.equal(s.q('.overlay').length, 0);
  }, { calm: true });
});

test('很快开关十次：不会多出整页、圆扣；首页那颗最后回来', (t) => page(t, (s) => {
  s.view.close();
  for (let i = 0; i < 10; i += 1) { s.tick(i * 30); s.open().close(); }
  s.tick(5000);
  assert.deepEqual([s.q('.overlay').length, s.q('.bot').length, s.calls.at(-1)[0], s.calls.filter(([c]) => c === 'hide').length, s.calls.filter(([c]) => c === 'show').length, s.logs, depth()], [0, 0, 'show', 11, 11, [], 0]);
}));

test('刚打开就按返回：圆扣还没冒出来，就不再冒', (t) => page(t, (s) => {
  s.tick(100);
  s.back();
  s.tick(300); // 本来 380 毫秒那一下会冒出来
  assert.deepEqual([s.q('.overlay').length, s.q('.aip-seat').filter((e) => has(e, 'is-up')).length], [1, 0]);
}));

test('刚送出就按返回：圆扣不会在整页往下滑的时候又冒出来', (t) => page(t, (s) => {
  const up = () => s.q('.aip-seat').filter((e) => has(e, 'is-up')).length;
  s.tick(1000);
  assert.equal(up(), 1);
  s.type(s.input(), 'zus 6.9');
  s.enter();
  s.back();
  s.tick(300);
  assert.deepEqual([s.q('.overlay').length, up()], [1, 0]);
}));

test('圆扣正从别的面板飞回首页：打开整页就先收掉，画面上不会有两颗', (t) => page(t, (s) => {
  s.view.close();
  s.tick(1000);
  carryBot(document.createElement('div'), { ...s.homeBot, hide: () => true }, () => s.view).leave();
  s.tick(0);
  assert.equal(s.q('.bot-fly').length, 1);
  s.open();
  assert.equal(s.q('.bot-fly').length, 0);
}));

test('一打开键盘不弹：焦点在那一页上、不在输入条；读屏念得到记在哪天', (t) => page(t, (s) => {
  const [panel] = s.q('.modal-sheet');
  assert.equal(document.activeElement, panel);
  assert.equal(panel.getAttribute('tabindex'), '-1');
  assert.deepEqual(s.text('.aip-day'), ['记在今天12 月 24 日']);
  assert.equal(s.q('.aip-day')[0].getAttribute('id'), panel.getAttribute('aria-describedby'));
}));

test('首页亮着 12 月 8 日：写那天、卡上问「这天」、小标题下面多一行；写的那句记在那天，句子有日期就照句子', (t) => page(t, async (s) => {
  assert.deepEqual([s.text('.aip-day'), s.text('.aip-hero-title')], [['记在 12 月 8 日 周二'], ['这天花了什么？']]);
  const [small] = s.q('.modal-sheet-title')[0].querySelectorAll('small');
  assert.deepEqual([s.dom.textOf(small), small.getAttribute('aria-hidden')], ['记在 12 月 8 日', 'true']);
  await s.send('zus 6.9');
  assert.deepEqual(s.rows()[0], ['餐饮', 'Zus · 12 月 8 日', '−RM 6.90'], '卡上不写周几');
  await s.send('昨天 zus 7');
  assert.deepEqual(s.mine().map((r) => [r.amount_minor, r.occurred_on]).sort((a, b) => a[0] - b[0]), [[690, '2026-12-08'], [700, '2026-12-23']]);
}, { day: '2026-12-08' }));

test('今天：问「今天花了什么？」，小标题只有一行', (t) => page(t, (s) => {
  assert.deepEqual([s.text('.aip-hero-title'), s.text('.aip-hero-text'), s.q('.modal-sheet-title')[0].querySelectorAll('small').length], [['今天花了什么？'], ['中文、英文都行，几笔一起写也可以。单据、截图直接丢给我。'], 0]);
}));

test('开着过了半夜：回到 App 那行日期跟着换；写的记在新的今天', (t) => page(t, async (s) => {
  s.tick(86_400_000);
  document.fire('visibilitychange');
  assert.deepEqual(s.text('.aip-day'), ['记在今天12 月 25 日']);
  await s.send('zus 6.9');
  assert.equal(s.mine()[0].occurred_on, '2026-12-25');
}));

test('首页那颗留在原地给整页盖住；关了、退场播完才还，有新记的它会笑；别的面板借走的不还', async (t) => {
  await page(t, async (s) => {
    assert.deepEqual(s.calls, [['hide', { stay: true }]]);
    s.view.close();
    assert.equal(s.calls.length, 1);
    s.tick(560);
    assert.deepEqual(s.calls[1], ['show', { smile: true }]);
    s.homeBot.hide = () => false;
    s.open().close();
    s.tick(1000);
    assert.equal(s.calls.length, 2);
  });
});

test('打开：圆扣一开始就在大的那格里、只有一颗；按下去以后 380 毫秒才冒出来（两只手一起）；减少动态直接在', async (t) => {
  await page(t, (s) => {
    assert.deepEqual([s.q('.aip .bot').length, s.q('.aip-seat.is-big .bot').length, s.q('.is-up').length], [1, 1, 0]);
    s.tick(379);
    assert.equal(s.q('.is-up').length, 0);
    s.tick(1);
    assert.deepEqual(s.q('.is-up').map((e) => e.className), ['aip-seat is-big is-up', 'aip-hand is-l is-big is-up', 'aip-hand is-r is-big is-up']);
  });
  await page(t, (s) => assert.equal(s.q('.is-up').length, 3), { calm: true });
});

test('按圆扣眨两下；按别的地方它看过去；正在想的时候按它不打断', (t) => page(t, async (s) => {
  const [seat] = s.q('.aip-seat');
  assert.equal(seat.getAttribute('aria-hidden'), 'true');
  fire(seat, 'click');
  assert.equal(has(s.bot(), 'is-blink'), true);
  s.tick(300);
  assert.equal(has(s.bot(), 'is-blink'), true, '第二下');
  s.tick(200);
  fire(s.q('.aip-stage')[0], 'pointerdown', { clientX: 0, clientY: 50 });
  assert.equal(s.q('.aip .bot-eyes')[0].style.transform, 'translate(0%, 18%)');
  s.type(s.input(), 'zus 6.9');
  s.enter();
  fire(s.q('.aip-seat')[0], 'click');
  assert.equal(s.mood(), 'think');
}));

test('关掉时没送出的字下次还在（送出钮也亮）；送出过的不会再出现', (t) => page(t, async (s) => {
  s.type(s.input(), 'grab 1');
  s.view.close();
  s.tick(1000);
  s.open();
  assert.deepEqual([s.input().value, s.go().disabled], ['grab 1', false]);
  s.enter();
  await s.wait();
  s.view.close();
  s.tick(1000);
  s.open();
  assert.deepEqual([s.input().value, s.go().disabled], ['', true]);
}));

test('离开这一页：圆扣不再眨眼，监听都收掉', (t) => page(t, (s) => {
  const before = s.dom.docListeners('visibilitychange');
  const bot = s.bot();
  let blinks = 0;
  const { add } = bot.classList;
  bot.classList.add = (...c) => { if (c.includes('is-blink')) blinks += 1; add(...c); };
  t.mock.method(Math, 'random', () => 0.5); // 眨眼，不是看旁边
  s.tick(30_000);
  assert.ok(blinks > 0, '开着会眨');
  s.view.close();
  assert.equal(before - s.dom.docListeners('visibilitychange'), 2, '圆扣一个、日期一个');
  blinks = 0;
  s.tick(60_000);
  assert.equal(blinks, 0);
}));

// ---------------- 输入条 ----------------
test('Enter 送出、不换行；没字、只有空白不送；选字时的 Enter 不送；送出钮按下去不抢走光标', (t) => page(t, async (s) => {
  assert.equal(s.go().disabled, true);
  s.type(s.input(), '  ');
  assert.equal(s.go().disabled, true);
  assert.equal(s.enter().defaultPrevented, true);
  s.type(s.input(), 'zus 6.9');
  s.enter({ isComposing: true });
  s.enter({ keyCode: 229 });
  assert.equal(s.q('.aip-turn').length, 0);
  assert.deepEqual([s.go().getAttribute('aria-label'), fire(s.go(), 'mousedown').defaultPrevented], ['记下来', true]);
  fire(s.go(), 'click');
  await s.wait();
  assert.deepEqual([s.input().value, s.go().disabled, s.text('.aip-bubble'), s.mine().length], ['', true, ['zus 6.9'], 1]);
}));

test('贴上好几行：换行变成逗号，一次记好；本来就有逗号的不会变两个', (t) => page(t, async (s) => {
  s.type(s.input(), 'zus 6.9\nToll 3，\n\n lunch 12\n');
  assert.equal(s.input().value, 'zus 6.9，Toll 3，lunch 12');
  s.enter();
  await s.wait();
  assert.deepEqual(s.rows().map((r) => r[1]), ['Zus · 今天', 'Toll · 今天', 'Lunch · 今天']);
  s.type(s.input(), 'kopi 2\n150 阿明'); // 他分成两行写的：数字接数字也不能并成 2,150
  assert.equal(s.input().value, 'kopi 2， 150 阿明');
  s.enter();
  await s.wait();
  assert.deepEqual(s.rows().slice(3).map((r) => r[2]), ['−RM 2.00', '−RM 150.00']);
}));

const JOINED = '当成一笔了。要分两笔，逗号后面空一格';
test('全形逗号当成一笔的：底下那行说怎样分成两笔、读屏也念；英文逗号、分成两笔的不说', async (t) => {
  for (const [text, tip] of [['打油 80，120', JOINED], ['工资 12，345 到手', JOINED], ['打油 80,120', SOLO], ['打油 80，100 阿明', EACH], ['打油 80， 120 停车', EACH], ['打油 80， 120', EACH]]) {
    await page(t, async (s) => {
      await s.send(text);
      assert.deepEqual([s.tips(), said().endsWith(JOINED)], [[tip], tip === JOINED], text);
    });
  }
});

test('全形逗号当成一笔：好几笔里有一笔也说；不要那一笔以后就不说；今天已经有一样金额的写在那列下面，两样都看得到', (t) => page(t, async (s) => {
  await s.send('房租 1，200，午餐 12, toll 3');
  assert.deepEqual([s.tips(), s.text('.aip-twin')], [[JOINED], ['今天已经有一笔 RM 1,200.00']]);
  assert.deepEqual(s.text('.aip-tip .aip-bit').slice(0, 3), ['当成一笔了。', '要分两笔，', '逗号后面空一格'], '放不下时一小句一小句换行');
  s.row('房租');
  s.click('.aip-drop');
  await flush();
  assert.deepEqual(s.tips(), [EACH]);
  said();
  await s.send('房租 1，200');
  assert.deepEqual([s.tips()[1], s.text('.aip-twin')], [JOINED, ['今天已经有一笔 RM 1,200.00']]);
  assert.equal(said(), `记好了，账单，房租，RM 1,200.00，今天，房租，今天已经有一笔 RM 1,200.00，${JOINED}`);
}, { txs: [old(1, { occurred_on: TODAY, amount_minor: 120000 })] }));

test('打长了输入条自己长高（最多几行交给样式），送出就变回一行', (t) => page(t, async (s) => {
  s.geo.text = (v) => (v.length > 20 ? 44 : 22);
  s.type(s.input(), ONE);
  assert.equal(s.input().style.height, '44px');
  s.enter();
  assert.equal(s.input().style.height, '22px');
}));

test('输入条长高、下面放不下了：离它不到 16 的那列收起来', (t) => page(t, (s) => {
  s.geo.text = (v) => (v.length > 20 ? 44 : 22);
  assert.equal(s.live('.aip-try').length, 3);
  s.geo.room = 546;
  s.type(s.input(), ONE);
  assert.equal(s.live('.aip-try').length, 2);
}));

test('输入条的灰字：放得下写完整的，放不下一级一级变短', (t) => page(t, async (s) => {
  s.geo.ruler = (text) => text.length * 10;
  const ph = (w) => { s.geo.input = w; s.view.close(); s.tick(1000); s.open(); return s.input().getAttribute('placeholder'); };
  const [LONG, MID, SHORT] = ['写一句，例如 zus 6.9', '例如 zus 6.9', 'zus 6.9'];
  assert.deepEqual([ph(LONG.length * 10), ph(LONG.length * 10 - 1), ph(MID.length * 10), ph(MID.length * 10 - 1), ph(1)], [LONG, MID, MID, SHORT, SHORT]);
  assert.equal(s.q('.aip-ruler')[0].getAttribute('aria-hidden'), 'true');
}));

test('打字时圆扣往下看，清空了看回正面', (t) => page(t, (s) => {
  const [eyes] = s.q('.aip .bot-eyes');
  s.type(s.input(), 'z');
  assert.equal(eyes.style.transform, 'translate(0%, 18%)');
  s.type(s.input(), '');
  assert.equal(eyes.style.transform, 'translate(0%, 0%)');
}));

// ---------------- 记 ----------------
test('他举的那一句：三笔一次记好、照写的先后；卡上写几笔、合计、每列分类和金额', (t) => page(t, async (s) => {
  await s.send(ONE);
  assert.deepEqual(s.rows(), [['交通', '打油 · 今天', '−RM 80.00'], ['交通', 'Toll · 今天', '−RM 6.50'], ['餐饮', 'Mamak · 今天', '−RM 18.00']]);
  assert.deepEqual([s.text('.aip-head'), s.text('.aip-total'), s.tips(), s.text('.aip-undo')], [['记好了 3 笔'], ['RM 104.50'], [EACH], ['全部撤销']]);
  assert.deepEqual(s.mine().map((r) => [r.note, r.amount_minor, r.category_id, r.occurred_on]).sort((a, b) => a[1] - b[1]), [['Toll', 650, 'transport', TODAY], ['Mamak', 1800, 'food', TODAY], ['打油', 8000, 'transport', TODAY]]);
  assert.equal(said(), '记好了 3 笔，合计 RM 104.50');
  assert.deepEqual(s.ai.asked, []);
}));

test('只有一笔：写「记好了」，没有合计；读屏念分类、名字、金额、哪天；没写名字就跳过', (t) => page(t, async (s) => {
  await s.send('zus 6.9');
  assert.deepEqual([s.text('.aip-head'), s.q('.aip-total').length, s.rows(), s.tips(), s.text('.aip-undo')], [['记好了'], 0, [['餐饮', 'Zus · 今天', '−RM 6.90']], [SOLO], ['撤销']]);
  assert.equal(said(), '记好了，餐饮，Zus，RM 6.90，今天');
  await s.send('昨天 12');
  assert.deepEqual(s.rows()[1], ['其他', '昨天', '−RM 12.00']);
  assert.equal(said(), '记好了，其他，RM 12.00，昨天');
}));

test('账马上存，卡要想一下才出：第一句 820 毫秒、之后 620；圆扣在想，然后笑，一笔掉一枚硬币、最多 3 枚', (t) => page(t, async (s) => {
  s.type(s.input(), 'zus 6.9');
  s.enter();
  assert.deepEqual([s.text('.aip-wait'), s.mood()], [['在记'], 'think']);
  await s.wait(819);
  assert.deepEqual([s.mine().length, s.q('.aip-item').length], [1, 0]);
  await s.wait(1);
  assert.deepEqual([s.q('.aip-item').length, s.q('.aip-wait').length, has(s.bot(), 'is-happy')], [1, 0, true]);
  assert.equal(s.bot().querySelectorAll('.bot-coin').filter((c) => !c.hidden).length, 1);
  s.tick(5000);
  s.type(s.input(), 'zus 1, zus 2, zus 3, zus 4');
  s.enter();
  await s.wait(619);
  assert.equal(s.q('.aip-item').length, 1);
  await s.wait(1);
  assert.deepEqual([s.q('.aip-item').length, s.bot().querySelectorAll('.bot-coin').filter((c) => !c.hidden).length], [5, 3]);
}));

test('写第一句：旧画面收起、换成小标题；圆扣先躲 200 毫秒才搬到答案卡上，从头到尾只有一颗', (t) => page(t, async (s) => {
  s.tick(1000);
  s.type(s.input(), 'zus 6.9');
  s.enter();
  const [hello] = s.q('.aip-hello');
  assert.deepEqual([has(hello, 'is-out'), hello.inert, has(s.q('.modal-sheet')[0], 'has-title')], [true, true, true]);
  assert.deepEqual([s.q('.is-up').length, s.q('.aip-seat.is-big .bot').length], [0, 1], '先躲');
  s.tick(199);
  assert.equal(s.q('.aip-seat.is-big .bot').length, 1);
  s.tick(1);
  assert.deepEqual([s.q('.aip .bot').length, s.q('.aip-answer .aip-seat .bot').length, s.q('.aip-seat').length, s.q('.aip-hand').length, s.q('.is-up').length], [1, 1, 1, 2, 3]);
}));

test('减少动态：一送出圆扣就在答案卡上，不躲', (t) => page(t, (s) => {
  s.type(s.input(), 'zus 6.9');
  s.enter();
  assert.deepEqual([s.q('.aip-answer .aip-seat .bot').length, s.q('.is-up').length], [1, 3]);
}, { calm: true }));

test('别句还在想：前面那张改分类、撤销、放回去、记不成，圆扣都照样在想', async (t) => {
  await page(t, async (s) => {
    await s.send('zus 6.9');
    s.tick(5000);
    s.type(s.input(), 'grab 12');
    s.enter();
    s.row('Zus');
    for (const [sel, text] of [['.ai-cat', '购物'], ['.aip-undo'], ['.aip-back']]) {
      await s.press(sel, text);
      assert.deepEqual([s.mood(), has(s.bot(), 'is-happy')], ['think', false], sel);
    }
  });
  await page(t, async (s) => {
    s.type(s.input(), 'hello');
    s.enter();
    await flush();
    s.tick(500);
    s.type(s.input(), 'zus 6.9');
    s.enter();
    await s.wait(320);
    assert.deepEqual([s.text('.aip-fail').length, s.mood()], [1, 'think']);
  });
});

test('连写三句：圆扣只在最后那张卡上，前面的卡不动、没有剩下的手；每句各记各的', (t) => page(t, async (s) => {
  await s.send('zus 6.9');
  const [card] = s.q('.aip-card');
  s.type(s.input(), 'grab 12');
  s.enter();
  s.tick(100);
  s.type(s.input(), 'lunch 5');
  s.enter();
  s.tick(200);
  const turns = s.q('.aip-turn');
  assert.deepEqual([turns.length, s.q('.aip .bot').length, turns[2].querySelectorAll('.bot').length, s.q('.aip-seat').length, s.q('.aip-hand').length], [3, 1, 1, 1, 2]);
  await s.wait();
  assert.equal(s.q('.aip-card')[0], card);
  assert.deepEqual([s.rows().map((r) => r[1]), s.mine().length], [['Zus · 今天', 'Grab · 今天', 'Lunch · 今天'], 3]);
}));

test('撤销以后再写一样的，不会说「今天已经有一笔」', (t) => page(t, async (s) => {
  await s.send('kopi 10');
  await s.press('.aip-undo');
  await s.send('kopi 10');
  assert.deepEqual([s.tips().at(-1), s.mine().length], [SOLO, 1]);
}));

test('收入：认得的字、以前的账都照分类放；都没有就是「其他收入」', async (t) => {
  for (const [text, txs, want] of [['工资 3000', [], '工资'], ['退款 shopee 30', [old(1, { kind: 'income', category_id: 'bonus', note: '退款 shopee' })], '奖金'], ['退款 shopee 30', [], '其他收入']]) {
    await page(t, async (s) => {
      await s.send(text);
      assert.deepEqual([s.rows()[0][0], s.mine()[0].kind], [want, 'income'], text);
    }, { txs });
  }
});

test('里面有收入：不写合计；收入是绿的、带加号', (t) => page(t, async (s) => {
  await s.send('工资 3000, lunch 12');
  assert.deepEqual([s.text('.aip-head'), s.q('.aip-total').length, s.rows().map((r) => r[2])], [['记好了 2 笔'], 0, ['+RM 3,000.00', '−RM 12.00']]);
  assert.deepEqual(s.q('.aip-amt').map((e) => has(e, 'is-income')), [true, false]);
  assert.equal(said(), '记好了 2 笔');
}));

test('一次最多 10 笔：剩下的留在输入条、底下写一句、读屏也念；再按一下就记', (t) => page(t, async (s) => {
  await s.send(Array.from({ length: 11 }, (_, i) => `zus ${i + 1}`).join(', '));
  assert.deepEqual([s.mine().length, s.input().value, s.tips()], [10, 'zus 11', ['一次最多 10 笔，剩下的按一下就记']]);
  assert.equal(said(), '记好了 10 笔，合计 RM 55.00，一次最多 10 笔，剩下的按一下就记');
  s.enter();
  await s.wait();
  assert.equal(s.mine().length, 11);
}));

test('没看到金额、不是 RM、太大：不记，卡上照设计写、读屏念、圆扣歪头；那句放回输入条', async (t) => {
  for (const [v, line] of [['hello', '没看到金额。写成「zus 6.9」就能记。'], ['usd 12', '现在只能记 RM。换成 RM 再写一次。'], ['a 99999999999', '金额太大了，看一下有没有写错。']]) {
    await page(t, async (s) => {
      s.type(s.input(), v);
      s.enter();
      assert.equal(s.input().value, '');
      await s.wait();
      assert.deepEqual([s.text('.aip-fail'), said(), s.mood(), s.mine().length, s.input().value, s.go().disabled], [[line], line, 'huh', 0, v, false]);
    });
  }
});

test('记不成的时候已经在写下一句：不盖掉新写的', (t) => page(t, async (s) => {
  s.type(s.input(), 'hello');
  s.enter();
  s.type(s.input(), 'grab 1');
  await s.wait();
  assert.equal(s.input().value, 'grab 1');
}));

test('没存成功：一笔都没进去、说一声、整句放回输入条，不留下「刚存好」的标记；再送一次就好了', (t) => page(t, async (s) => {
  const { saveTransactions } = s.store;
  s.store.saveTransactions = async () => { throw new Error('QuotaExceededError'); };
  await s.send(ONE);
  assert.deepEqual([s.text('.aip-fail'), s.input().value, s.mine().length, takeFloats(), [...takeSavedForList()]], [['没存成功，再试一次'], ONE, 0, [], []]);
  assert.deepEqual(s.logs, ['[ai-sheet] 没存成：Error']);
  s.logs.length = 0;
  s.store.saveTransactions = saveTransactions;
  s.enter();
  await s.wait();
  assert.equal(s.mine().length, 3);
}));

test('没存成功而剩下的已经放在输入条：换回整句；关了才知道没存成：下次打开还在、说一声', async (t) => {
  await page(t, async (s) => {
    s.store.saveTransactions = async () => { throw new Error('x'); };
    const text = Array.from({ length: 11 }, (_, i) => `zus ${i + 1}`).join(', ');
    await s.send(text);
    assert.equal(s.input().value, text);
  });
  await page(t, async (s) => {
    s.store.saveTransactions = async () => { throw new Error('x'); };
    s.type(s.input(), 'zus 6.9');
    s.enter();
    s.view.close();
    await s.wait(2000);
    assert.deepEqual(s.text('.toast-message'), ['刚才那句没存成功，打开 AI 记账再送一次']);
    s.open();
    assert.equal(s.input().value, 'zus 6.9');
  });
  await page(t, async (s) => {
    s.type(s.input(), 'hello');
    s.enter();
    s.view.close();
    await s.wait(2000);
    assert.equal(s.q('.toast').length, 0, '看不懂的不是没存成功：不说，那句留着');
    s.open();
    assert.equal(s.input().value, 'hello');
  });
});

test('关了才知道没存成、输入条里又有新写的：两句都留着；剩下的那段不会变两份', async (t) => {
  const many = Array.from({ length: 11 }, (_, i) => `zus ${i + 1}`).join(', ');
  for (const [text, more, want] of [['zus 6.9', 'grab 1', 'zus 6.9，grab 1'], [many, null, many], [many, 'zus 11, grab 1', `${many}, grab 1`], ['kopi 2', '150 阿明', 'kopi 2， 150 阿明'], ['kopi 2', '１５０ 阿明', 'kopi 2， １５０ 阿明']]) {
    await page(t, async (s) => {
      s.store.saveTransactions = async () => { throw new Error('x'); };
      s.type(s.input(), text);
      s.enter();
      if (more) s.type(s.input(), more);
      s.view.close();
      await s.wait(2000);
      s.open();
      assert.equal(s.input().value, want);
    });
  }
});

test('整理的时候出错：在存以前就停下，不会「其实存好了却说没存成功」、再送一次变两份', (t) => page(t, async (s) => {
  const { transactions } = s.store;
  s.store.transactions = () => [...transactions(), { id: 'x', note: '', kind: 'expense', get occurred_on() { throw new Error('x'); } }];
  await s.send('zus 6.9');
  s.store.transactions = transactions;
  assert.deepEqual([s.text('.aip-fail'), s.input().value, s.mine().length], [['没存成功，再试一次'], 'zus 6.9', 0]);
}));

test('找分类的时候出错：一样说没存成功、那句放回去，不会一直在想', (t) => page(t, async (s) => {
  s.store.keywords = () => { throw new Error('x'); };
  await s.send('zus 6.9');
  assert.deepEqual([s.text('.aip-fail'), s.input().value, s.mood()], [['没存成功，再试一次'], 'zus 6.9', 'huh']);
}));

test('分类：他的关键词 → 以前的账 → 内建的字；都没有才放「其他」', async (t) => {
  const zus = old(1, { note: 'zus', category_id: 'shopping' });
  for (const [txs, word, want] of [[[zus], 'fun', 'fun'], [[zus], null, 'shopping'], [[], null, 'food']]) {
    await page(t, async (s) => {
      await s.send('zus 6.9');
      assert.equal(s.mine()[0].category_id, want);
    }, { txs, before: async (store) => { if (word) await store.saveKeyword({ keyword: 'zus', categoryId: word }); } });
  }
});

test('很长的名字：账上留前 200 个字，存得进去', (t) => page(t, async (s) => {
  await s.send(`${'好'.repeat(400)} 6.9`);
  assert.deepEqual([[...s.mine()[0].note].length, s.mine()[0].amount_minor], [200, 690]);
}));

test('同一天已经有一样金额：好几笔写在那列下面，只有一笔写在底下；照样记、读屏念；同一句里两笔一样的不算', async (t) => {
  const txs = [old(1, { occurred_on: TODAY, amount_minor: 1800 }), old(2, { occurred_on: '2026-12-23', amount_minor: 690 }), old(3, { occurred_on: '2026-12-08', amount_minor: 690 })];
  await page(t, async (s) => {
    await s.send('toll 6.9, mamak 18, zus 5, lunch 5');
    assert.deepEqual([s.q('.aip-item').map((e) => e.querySelectorAll('.aip-twin').map(s.dom.textOf)), s.tips()], [[[], ['今天已经有一笔 RM 18.00'], [], []], [EACH]]);
    assert.doesNotMatch(s.text('.aip-items')[0], /AI/, '自己刚写的，图示上不标「AI」');
    assert.equal(said(), '记好了 4 笔，合计 RM 34.90，Mamak，今天已经有一笔 RM 18.00');
    await s.send('昨天 zus 6.9');
    assert.deepEqual([s.tips()[1], s.mine().length, s.q('.aip-twin').length], ['昨天已经有一笔 RM 6.90，同一笔就按撤销', 5, 1], '只有一笔：不写两次');
    assert.equal(said(), '记好了，餐饮，Zus，RM 6.90，昨天，昨天已经有一笔 RM 6.90，同一笔就按撤销');
    await s.send('12月8日 zus 6.9');
    assert.equal(s.tips()[2], '12 月 8 日已经有一笔 RM 6.90，同一笔就按撤销');
  }, { txs });
});

test('讯息区跟着捲：新的那句整个看得到；比整个讯息区还高时先看到上面，但答案卡至少要看到一半高的地方；减少动态直接到', async (t) => {
  for (const [calm, h, top, card] of [[false, 100, 368, 450], [false, 900, 286, 450], [false, 900, 462, 760], [true, 100, 368, 450]]) {
    await page(t, async (s) => {
      const went = rects(s, { 'aip-turn': { top: 400, bottom: 400 + h }, 'aip-answer': { top: card } });
      s.q('.aip-log')[0].scrollTop = h === 100 ? 348 : 2;
      s.type(s.input(), 'zus 6.9');
      s.enter();
      assert.deepEqual(went, [{ top, behavior: calm ? 'auto' : 'smooth' }]);
      await s.wait();
      assert.equal(went.length, 2, '答案出来再捲一次');
    }, { calm });
  }
});

test('已经整个看得到：不捲（不会往回跳）；打开格子、写「没存成功」会捲到看得到', (t) => page(t, async (s) => {
  const went = rects(s, { 'aip-turn': { top: 120, bottom: 220 }, 'aip-item': { top: 460, bottom: 560 }, 'aip-oops': { top: 500, bottom: 530 } });
  await s.send('zus 6.9');
  assert.deepEqual(went, []);
  s.row('Zus');
  assert.deepEqual(went.map((o) => o.top), [80]);
  s.store.recategorize = async () => null;
  await s.press('.ai-cat', '购物');
  assert.deepEqual(went.map((o) => o.top), [80, 50]);
}));

// ---------------- 试试看、你常记的 ----------------
const TRIES = ['打油 80，Toll 6.5，Mamak 18', '拍一张单据', '选一张付款截图']; // 后两列开选照片（ai-photo.test.js）
const LIST = '.aip-try';

test('试试看：按了只把字放进输入条、送出钮亮，不会记、键盘不弹；自己按送出才记', (t) => page(t, async (s) => {
  assert.deepEqual([s.text('.aip-tries-head'), s.text(LIST)], [['试试看'], TRIES]);
  s.click(LIST, TRIES[0]);
  s.tick(12 * TRIES[0].length);
  assert.deepEqual([s.input().value, s.go().disabled, s.mine().length, document.activeElement === s.input()], [TRIES[0], false, 0, false]);
  fire(s.go(), 'click');
  await s.wait();
  assert.equal(s.mine().length, 3);
}));

test('试试看的字还没打完就按送出：记整句，不会记到一半', (t) => page(t, async (s) => {
  s.click(LIST, TRIES[0]);
  s.tick(60);
  assert.ok(s.input().value.length < TRIES[0].length, s.input().value);
  s.enter();
  await s.wait();
  assert.deepEqual([s.text('.aip-bubble'), s.mine().length, s.input().value], [[TRIES[0]], 3, '']);
}));

test('试试看的字正在打：他自己打字就停下来、不盖掉；再按一次从头放；减少动态一次放好', async (t) => {
  await page(t, (s) => {
    s.click(LIST, TRIES[0]);
    s.tick(24);
    s.type(s.input(), 'zus');
    s.tick(1000);
    assert.equal(s.input().value, 'zus');
    s.enter();
    assert.deepEqual(s.text('.aip-bubble'), ['zus'], '送出的是他写的');
  });
  await page(t, (s) => {
    s.click(LIST, TRIES[0]);
    s.tick(24);
    s.click(LIST, TRIES[0]);
    assert.equal(s.input().value, '打');
    s.tick(1000);
    assert.equal(s.input().value, TRIES[0]);
    assert.equal(said(), '写好了，按「记下来」就记', '写完念一次');
  });
  await page(t, (s) => { s.click(LIST, TRIES[0]); assert.equal(s.input().value, TRIES[0]); }, { calm: true });
});

const OFTEN = [1, 2, 3].map((n) => old(n, { note: 'Kopi O', amount_minor: 220, category_id: n === 3 ? 'fun' : 'food', occurred_on: `2026-12-2${n}` }));

test('用新的这一页记成功 3 次，试试看就不再出现；没有「你常记的」就空着；没记成的不算', async (t) => {
  const storage = memory();
  await page(t, async (s) => {
    await s.send('hello');
    assert.equal(storage.getItem(NOTED), null);
    s.type(s.input(), '');
    await s.send('zus 1');
    await s.send('zus 2, zus 3');
    assert.equal(storage.getItem(NOTED), '2');
    s.view.close();
    s.tick(1000);
    s.open();
    assert.deepEqual(s.text(LIST), TRIES);
    await s.send('zus 4');
    await s.send('zus 5');
    assert.equal(storage.getItem(NOTED), '3', '够了就不再写');
    s.view.close();
    s.tick(1000);
    s.open();
    assert.deepEqual([s.q(LIST).length, s.q('.aip-tries-head').length], [0, 0]);
  }, { storage });
});

test('你常记的：按一下就记，分类照最近那次，不弹键盘；没送出的字还在', (t) => page(t, async (s) => {
  assert.deepEqual([s.text('.aip-tries-head'), s.text(LIST)], [['你常记的按一下就记'], ['Kopi ORM 2.20']]);
  s.type(s.input(), 'grab');
  const b = s.one(LIST);
  b.focus();
  fire(b, 'click');
  await s.wait();
  assert.deepEqual([s.rows(), s.text('.aip-bubble'), s.input().value], [[['娱乐', 'Kopi O · 今天', '−RM 2.20']], ['Kopi O 2.20'], 'grab']);
  assert.equal(document.activeElement, s.q('.modal-sheet')[0], '那一列收起来了，焦点不会掉到外面');
}, { storage: memory({ [NOTED]: '3' }), txs: OFTEN }));

test('你常记的：首页亮着别天就记在那天；他后来设的关键词不盖过那一列的分类', (t) => page(t, async (s) => {
  fire(s.one(LIST), 'click');
  await s.wait();
  assert.deepEqual(s.rows(), [['娱乐', 'Kopi O · 12 月 8 日', '−RM 2.20']]);
}, { day: '2026-12-08', storage: memory({ [NOTED]: '3' }), txs: OFTEN, before: (store) => store.saveKeyword({ keyword: 'kopi', categoryId: 'shopping' }) }));

test('眼睛关着：你常记的金额写「RM ••••」；刚写的那笔照样看得到', (t) => page(t, async (s) => {
  assert.deepEqual(s.text(LIST), ['Kopi ORM ••••已隐藏']);
  assert.deepEqual(s.q('.aip-try-a')[0].children.map((e) => e.getAttribute('aria-hidden')), ['true', null], '圆点不念，念「已隐藏」');
  await s.send('zus 6.9');
  assert.equal(s.rows()[0][2], '−RM 6.90');
}, { storage: memory({ [NOTED]: '3', 'jizhang.hideAmounts': '1' }), txs: OFTEN }));

test('手机储存用不了：照样开得了、记得了', (t) => page(t, async (s) => {
  assert.deepEqual(s.text(LIST), TRIES);
  await s.send('zus 6.9');
  assert.equal(s.mine().length, 1);
}, { storage: { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } } }));

test('矮的手机：离输入条不到 16 的那列不出现；都放不下，小标题也不出现', (t) => page(t, async (s) => {
  const shown = (room) => { s.geo.room = room; s.view.close(); s.tick(1000); s.open(); return [s.live(LIST).length, s.live('.aip-tries-head').length]; };
  // 第三列底边在 341 + 140 + 60 = 541；输入条在中间那块下面 10
  assert.deepEqual([shown(547), shown(546), shown(477), shown(476), shown(406)], [[3, 1], [2, 1], [2, 1], [1, 1], [0, 0]]);
}));

// ---------------- 答案卡 ----------------
const open = async (t, text, fn, o) => page(t, async (s) => { await s.send(text); said(); await fn(s); }, o);

test('按一列打开分类格子：他自己的全部分类、现在的按着；再按收起来；全页一次只开一列', (t) => open(t, 'zus 6.9, toll 3', async (s) => {
  const rows = s.q('.aip-row');
  const aria = () => s.q('.aip-row').map((b) => b.getAttribute('aria-expanded'));
  assert.deepEqual(aria(), ['false', 'false']);
  s.row('Zus');
  assert.deepEqual([aria(), s.text('.ai-cat'), s.pressed()], [['true', 'false'], s.store.categories('expense').map((c) => c.name), ['餐饮']]);
  s.row('Toll');
  assert.deepEqual([aria(), s.q('.aip-pick').length, s.pressed()], [['false', 'true'], 1, ['交通']]);
  await s.send('lunch 5');
  assert.equal(s.q('.aip-pick').length, 0, '又写一句就收起来');
  s.row('Toll');
  s.row('Lunch');
  assert.deepEqual([aria(), s.q('.aip-pick').length], [['false', 'false', 'true'], 1]);
  s.row('Lunch');
  assert.equal(s.q('.aip-pick').length, 0);
  assert.deepEqual(s.q('.aip-row').slice(0, 2), rows, '列没有重画');
}));

test('列的读屏名字：分类、名字、金额、哪天、（同样金额那句）、改分类', (t) => open(t, 'zus 18, toll 3', (s) => {
  assert.deepEqual(s.q('.aip-row').map((b) => b.getAttribute('aria-label')), ['餐饮，Zus，RM 18.00，今天，今天已经有一笔 RM 18.00，改分类', '交通，Toll，RM 3.00，今天，改分类']);
}, { txs: [old(1, { occurred_on: TODAY, amount_minor: 1800 })] }));

test('改分类：选了就存、格子收起来、那列换字、念那列、圆扣笑；选同一个不存', (t) => open(t, 'zus 6.9, toll 3', async (s) => {
  s.tick(5000);
  s.row('Zus');
  await s.press('.ai-cat', '餐饮');
  assert.deepEqual([s.q('.aip-pick').length, said(), has(s.bot(), 'is-happy')], [0, '', false]);
  const [card] = s.q('.aip-card');
  const { replaceChildren } = card;
  let again = 0;
  card.replaceChildren = (...a) => { again += 1; replaceChildren.apply(card, a); };
  s.row('Zus');
  await s.press('.ai-cat', '购物');
  assert.deepEqual([s.rows().map((r) => r[0]), s.mine().map((r) => r.category_id).sort(), s.q('.aip-pick').length], [['购物', '交通'], ['shopping', 'transport'], 0]);
  assert.equal(again, 0, '卡没有重放：里面的动画不会重播');
  assert.deepEqual([said(), has(s.bot(), 'is-happy'), s.text('.aip-total')], ['购物，Zus，RM 6.90，今天', true, ['RM 9.90']]);
}));

test('连着改两次、第一次还没存好：照后面那次，不会说没存成功', (t) => open(t, 'zus 6.9', async (s) => {
  for (const name of ['购物', '娱乐']) { s.row('Zus'); s.click('.ai-cat', name); }
  await flush();
  assert.deepEqual([s.rows()[0][0], s.q('.aip-oops').length, s.logs], ['娱乐', 0, []]);
}));

test('画的时候丢了一次错：下一个钮照样有反应', (t) => open(t, 'zus 6.9', async (s) => {
  const { categoryById } = s.store;
  s.row('Zus');
  s.click('.ai-cat', '购物');
  s.store.categoryById = () => { throw new Error('x'); };
  await flush();
  s.store.categoryById = categoryById;
  assert.deepEqual(s.logs, ['[ai-sheet] 没存成：Error']);
  s.logs.length = 0;
  await s.press('.aip-undo');
  assert.deepEqual([s.text('.aip-undone-text'), s.mine().length], [['撤销了，RM 6.90 没有记'], 0]);
}));

test('改分类没改成：说没存成功、不笑、分类照旧；再选一次就成、那句收起来', (t) => open(t, 'zus 6.9', async (s) => {
  s.tick(5000);
  const { recategorize } = s.store;
  for (const bad of [async () => null, async () => { throw new Error('x'); }]) {
    s.store.recategorize = bad;
    s.row('Zus');
    await s.press('.ai-cat', '购物');
    assert.deepEqual([s.text('.aip-oops'), said(), s.rows()[0][0], has(s.bot(), 'is-happy')], [['没存成功，再试一次'], '没存成功，再试一次', '餐饮', false]);
  }
  s.store.recategorize = recategorize;
  s.row('Zus');
  await s.press('.ai-cat', '购物');
  assert.deepEqual([s.q('.aip-oops').length, s.rows()[0][0]], [0, '购物']);
}));

test('不要这一笔：拿掉那笔，标题、合计马上变，提示条能放回去；放回原本那一列', (t) => open(t, ONE, async (s) => {
  s.row('Toll');
  await s.press('.aip-drop');
  assert.deepEqual([s.rows().map((r) => r[1]), s.text('.aip-head'), s.text('.aip-total'), s.mine().length], [['打油 · 今天', 'Mamak · 今天'], ['记好了 2 笔'], ['RM 98.00'], 2]);
  assert.ok(s.q('.aip-bar')[0].contains(s.q('.toast')[0]), '在输入条上面、盖不住');
  assert.deepEqual(s.text('.toast-message'), ['Toll RM 6.50 没有记']);
  await s.press('.toast-action', '放回去');
  assert.deepEqual([s.rows().map((r) => r[1]), s.text('.aip-head'), s.mine().length], [['打油 · 今天', 'Toll · 今天', 'Mamak · 今天'], ['记好了 3 笔'], 3]);
  assert.deepEqual([...takeFloats()].sort(), s.mine().map((r) => r.id).sort(), '首页认得这三笔是刚记的');
}));

test('列一个接一个出来（差 0.09 秒）；放回来的马上出来', (t) => open(t, ONE, async (s) => {
  const delays = () => s.q('.aip-item').map((e) => e.style.animationDelay);
  assert.deepEqual(delays(), ['0.08s', '0.17s', '0.26s']);
  s.row('Toll');
  await s.press('.aip-drop');
  await s.press('.toast-action');
  assert.deepEqual(delays(), ['0.08s', '0s', '0.26s']);
  await s.press('.aip-undo');
  await s.press('.aip-back');
  assert.deepEqual(delays(), ['0s', '0s', '0s']);
}));

test('不要的那笔名字很长：提示条只写前 12 个字', (t) => open(t, `${'好'.repeat(30)} 6.9, zus 3`, async (s) => {
  s.row('好好');
  await s.press('.aip-drop');
  assert.deepEqual(s.text('.toast-message'), [`${'好'.repeat(12)}… RM 6.90 没有记`]);
}));

test('不要的那笔没有名字（在别的手机清掉了）：提示条写分类', (t) => open(t, 'zus 6.9, toll 3', async (s) => {
  const zus = s.mine().find((r) => r.note === 'Zus');
  await s.store.saveTransaction({ id: zus.id, kind: 'expense', amountMinor: 690, categoryId: 'food', occurredOn: TODAY, note: '' });
  s.row('Toll');
  await s.press('.ai-cat', '购物'); // 动一下，卡才照账现在的样子写
  s.row('餐饮');
  await s.press('.aip-drop');
  assert.deepEqual(s.text('.toast-message'), ['餐饮 RM 6.90 没有记']);
}));

test('剩一笔就是一笔的样子：没有合计、没有「不要这一笔」；连它也撤销就是撤销了的样子，放回去只回那一笔', (t) => open(t, 'zus 6.9, toll 3', async (s) => {
  s.row('Zus');
  await s.press('.aip-drop');
  assert.deepEqual([s.text('.aip-head'), s.q('.aip-total').length, s.tips(), s.text('.aip-undo')], [['记好了'], 0, [SOLO], ['撤销']]);
  s.row('Toll');
  assert.equal(s.q('.aip-drop').length, 0);
  await s.press('.aip-undo');
  assert.deepEqual([s.text('.aip-undone-text'), s.mine().length], [['撤销了，RM 3.00 没有记'], 0]);
  await s.press('.aip-back');
  assert.deepEqual([s.rows().map((r) => r[1]), s.mine().length], [['Toll · 今天'], 1]);
}));

test('全部撤销、放回去：几笔都拿掉、都放回来；念一声；首页的「刚存好」标记跟着', (t) => open(t, ONE, async (s) => {
  await s.press('.aip-undo', '全部撤销');
  assert.deepEqual([s.text('.aip-undone-text'), s.q('.aip-item').length, s.mine().length, said(), takeFloats()], [['撤销了，3 笔没有记'], 0, 0, '撤销了，3 笔没有记', []]);
  assert.deepEqual([s.mood(), has(s.bot(), 'is-happy')], [null, false], '不再笑');
  await s.press('.aip-back', '放回去');
  assert.deepEqual([s.rows().length, s.text('.aip-head'), s.mine().length, said(), takeFloats().length], [3, ['记好了 3 笔'], 3, '记好了 3 笔，合计 RM 104.50', 3]);
}));

test('撤销到一半存不进：说一声、还在的照样写；再按一次，放回去是全部', (t) => open(t, ONE, async (s) => {
  const { deleteTransaction } = s.store;
  let n = 0;
  s.store.deleteTransaction = async (id) => { n += 1; if (n === 2) throw new Error('x'); return deleteTransaction(id); };
  await s.press('.aip-undo');
  assert.deepEqual([s.text('.aip-oops'), said(), s.rows().length, s.text('.aip-head')], [['没存成功，再试一次'], '没存成功，再试一次', 2, ['记好了 2 笔']]);
  await s.press('.aip-undo');
  assert.deepEqual([s.text('.aip-undone-text'), s.q('.aip-oops').length], [['撤销了，3 笔没有记'], 0]);
  await s.press('.aip-back');
  assert.equal(s.mine().length, 3);
}));

test('放回去到一半存不进：还是撤销了的样子、写还有几笔；再按一次就都回来', (t) => open(t, ONE, async (s) => {
  const { restoreTransaction } = s.store;
  let n = 0;
  s.store.restoreTransaction = async (id) => { n += 1; if (n === 2) throw new Error('x'); return restoreTransaction(id); };
  await s.press('.aip-undo');
  await s.press('.aip-back');
  assert.deepEqual([s.text('.aip-undone-text'), s.text('.aip-oops'), s.mine().length], [['撤销了，2 笔没有记'], ['没存成功，再试一次'], 1]);
  await s.press('.aip-back');
  assert.deepEqual([s.text('.aip-head'), s.rows().length, s.mine().length], [['记好了 3 笔'], 3, 3]);
}));

test('放回去存不进：说一声、还是撤销了的样子', (t) => open(t, 'zus 6.9', async (s) => {
  await s.press('.aip-undo');
  s.store.restoreTransaction = async () => { throw new Error('x'); };
  said();
  await s.press('.aip-back');
  assert.deepEqual([s.text('.aip-undone-text'), s.text('.aip-oops'), said()], [['撤销了，RM 6.90 没有记'], ['没存成功，再试一次'], '没存成功，再试一次']);
}));

test('在别的手机删了、改了：下一次动它，卡写账现在的样子，不会变回来', (t) => open(t, 'zus 6.9, toll 3', async (s) => {
  const [zus, toll] = ['Zus', 'Toll'].map((n) => s.mine().find((r) => r.note === n));
  s.row('Zus');
  await s.store.deleteTransaction(zus.id);
  await s.store.saveTransaction({ id: toll.id, kind: 'expense', amountMinor: 400, categoryId: 'transport', occurredOn: TODAY, note: 'Toll' });
  s.tick(5000);
  await s.press('.ai-cat', '购物');
  assert.deepEqual([s.rows(), s.mine().length], [[['交通', 'Toll · 今天', '−RM 4.00']], 1]);
  assert.deepEqual([said(), s.q('.aip-oops').length, has(s.bot(), 'is-happy')], ['', 0, false], '没改到：不念、不笑，也不是没存成功');
}));

test('用键盘按的，按的那颗不见了焦点跟着走：选完回那一列、不要这一笔到下一列、撤销到放回去、放回去到撤销', (t) => open(t, ONE, async (s) => {
  const press = async (sel, text) => { s.one(sel, text).focus(); await s.press(sel, text); return document.activeElement; };
  const row = (name) => s.q('.aip-row').find((b) => s.dom.textOf(b).includes(name));
  s.row('打油');
  assert.equal(await press('.ai-cat', '购物'), row('打油'));
  s.row('Toll');
  assert.equal(await press('.aip-drop'), row('Mamak'));
  assert.equal(await press('.toast-action'), row('Toll'));
  s.row('Mamak');
  assert.equal(await press('.aip-drop'), row('Toll'), '最后一列拿掉就到前一列');
  assert.equal(await press('.aip-undo'), s.one('.aip-back'));
  assert.equal(await press('.aip-back'), s.one('.aip-undo'));
}));

test('用手点的（焦点不在卡上）：焦点不乱跑；光标在输入条就留在输入条', (t) => open(t, ONE, async (s) => {
  s.input().focus();
  s.row('Toll');
  await s.press('.ai-cat', '购物');
  s.row('Toll');
  await s.press('.aip-drop');
  await s.press('.toast-action');
  await s.press('.aip-undo');
  await s.press('.aip-back');
  assert.equal(document.activeElement, s.input());
}));

test('关掉、全部撤销：提示条跟着收', async (t) => {
  for (const how of ['.aip-undo', '.modal-sheet-left']) {
    await open(t, ONE, async (s) => {
      s.row('Toll');
      await s.press('.aip-drop');
      await s.press(how);
      s.tick(400);
      assert.equal(s.q('.toast').length, 0, how);
    });
  }
});

test('按了撤销、放回去就马上关：不留下没人取走的「刚存好」、不念、不丢错', async (t) => {
  for (const [sel, n] of [['.aip-undo', 0], ['.aip-back', 1]]) {
    await open(t, 'zus 6.9', async (s) => {
      if (n) await s.press('.aip-undo');
      said();
      s.click(sel);
      s.back();
      await s.wait(1000);
      assert.deepEqual([takeFloats(), s.mine().length, said(), s.logs], [[], n, '', []], sel);
    });
  }
});

test('还在想就关：账已经在；出卡的那一下没有丢错、不念', (t) => page(t, async (s) => {
  s.type(s.input(), ONE);
  s.enter();
  s.back();
  await s.wait(2000);
  assert.deepEqual([s.mine().length, said(), s.logs], [3, '', []]);
}));

// ---------------- 键盘 ----------------
/** 假的手机键盘：keyboard(高)。 */
const phone = () => {
  const on = [];
  window.visualViewport = {
    height: 844, offsetTop: 0,
    addEventListener: (type, f) => on.push([type, f]),
    removeEventListener: (type, f) => { const i = on.findIndex((l) => l[0] === type && l[1] === f); if (i >= 0) on.splice(i, 1); },
  };
  return { on, keyboard(h) { window.visualViewport.height = 844 - h; for (const [type, f] of [...on]) if (type === 'resize') f(); } };
};
const withKeys = (t, fn, o) => { let vv; return page(t, (s) => fn(s, vv), { touch: true, ...o, before: () => { vv = phone(); } }); };
const guess = (s) => s.q('.modal-sheet')[0].style.getPropertyValue('--keyboard-guess');
const kb = (s) => has(s.q('.aip')[0], 'is-kb');

test('触控手机按输入条：先垫一个估计的键盘高（画面的 42%）再给光标，整页才不会被往上推；量到真的就拿掉；关了不再听', (t) => withKeys(t, (s, vv) => {
  assert.deepEqual([guess(s), kb(s)], ['', false], '一打开不垫');
  const e = fire(s.input(), 'mousedown');
  assert.deepEqual([e.defaultPrevented, document.activeElement === s.input(), guess(s), kb(s)], [true, true, '354px', true]);
  vv.keyboard(336);
  s.tick(700);
  assert.deepEqual([guess(s), kb(s)], ['', true]);
  assert.equal(fire(s.input(), 'mousedown').defaultPrevented, false, '已经在打字：点哪里光标去哪里');
  vv.keyboard(0);
  assert.equal(kb(s), false);
  s.view.close();
  assert.deepEqual(vv.on, []);
}));

test('按到输入条的边边（字的外面）：一样给光标，手机一样先垫；已经在打字就什么都不变，键盘不收', async (t) => {
  const edge = (s) => fire(s.q('.aip-in')[0], 'mousedown').defaultPrevented;
  await withKeys(t, (s) => {
    assert.deepEqual([edge(s), document.activeElement === s.input(), guess(s)], [true, true, '354px']);
    s.tick(700);
    assert.deepEqual([edge(s), document.activeElement === s.input(), guess(s)], [true, true, '']);
  });
  await withKeys(t, (s) => assert.deepEqual([edge(s), document.activeElement === s.input(), guess(s)], [true, true, '']), { touch: false });
});

test('外接键盘（0.7 秒都没弹）：垫的高度拿掉；不是触控的从来不垫', async (t) => {
  await withKeys(t, (s) => {
    fire(s.input(), 'mousedown');
    s.tick(699);
    assert.equal(guess(s), '354px');
    s.tick(1);
    assert.deepEqual([guess(s), kb(s)], ['', false]);
  });
  await withKeys(t, (s) => { assert.equal(fire(s.input(), 'mousedown').defaultPrevented, false); assert.equal(guess(s), ''); }, { touch: false });
});

test('键盘出来：试试看淡掉、按不到，收起来就回来；放不下就整块往上移、最多 66，换成小标题', (t) => withKeys(t, (s, vv) => {
  const up = () => [s.q('.aip-hello')[0].style.getPropertyValue('--up'), has(s.q('.modal-sheet')[0], 'has-title')];
  vv.keyboard(336);
  assert.deepEqual([s.live(LIST).length, up()], [0, ['0px', false]]);
  vv.keyboard(0);
  assert.deepEqual([s.live(LIST).length, up()], [3, ['0px', false]]);
  s.geo.room = 557; // 键盘出来剩 247：卡的底边 251，移到不超出（离输入条 10）
  vv.keyboard(336);
  assert.deepEqual(up(), ['-4px', true]);
  s.geo.room = 400;
  vv.keyboard(336);
  assert.deepEqual(up(), ['-66px', true]);
  window.innerWidth = 375;
  s.geo.title = 66; // 很窄的手机、字很大：小标题伸到圆扣那边，圆扣停在它下面
  vv.keyboard(336);
  assert.deepEqual(up(), ['-37px', true]);
  s.geo.title = 65;
  vv.keyboard(336);
  assert.deepEqual(up(), ['-66px', true]);
  vv.keyboard(0);
  assert.deepEqual(up(), ['0px', false]);
}));

test('键盘开着按卡上的钮、提示条的钮：键盘不收；点空白才收', (t) => withKeys(t, async (s) => {
  await s.send(ONE);
  s.input().focus();
  assert.equal(fire(s.q('.aip-row')[1], 'mousedown').defaultPrevented, true);
  s.row('Toll');
  await s.press('.aip-drop');
  assert.equal(fire(s.q('.toast-action')[0], 'mousedown').defaultPrevented, true);
  assert.equal(fire(s.q('.aip-log')[0], 'mousedown').defaultPrevented, false);
  s.input().blur();
  assert.equal(fire(s.q('.aip-row')[1], 'mousedown').defaultPrevented, false);
}));

test('写了以后键盘进出：小标题留着，最后那句跟着捲上来；键盘一弹出来马上又收，不会还当成开着', (t) => withKeys(t, async (s, vv) => {
  await s.send('zus 6.9');
  const went = [];
  const [log] = s.q('.aip-log');
  log.scrollTo = (o) => { went.push(o.top); };
  log.scrollTop = 0;
  log.getBoundingClientRect = () => ({ top: 100, bottom: 300 });
  s.q('.aip-turn')[0].getBoundingClientRect = () => ({ top: 200, bottom: 400 });
  fire(s.input(), 'mousedown');
  went.length = 0;
  vv.keyboard(336);
  assert.deepEqual([went, kb(s)], [[120], true]);
  vv.keyboard(0);
  assert.deepEqual([kb(s), has(s.q('.modal-sheet')[0], 'has-title')], [false, true]);
}));

test('用键盘送出：键盘不收，光标还在，可以接着写', (t) => withKeys(t, async (s) => {
  s.input().focus();
  await s.send('zus 6.9');
  assert.equal(document.activeElement, s.input());
}));

// ---------------- 接线 ----------------
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('接线：app.js 接到首页的圆扣；新档在离线清单；离开 10 分钟回来，这页开着就不跳回今天', () => {
  assert.match(src('js/app.js'), /import \{ openAiSheet \} from '\.\/ui\/ai-sheet\.js';/);
  assert.match(src('js/app.js'), /const openAi = \(o\) => openAiSheet\(store, \{ ai: aiNote, aiPhoto, refresh: sync\.syncNow, fuel, onAddCategory, \.\.\.o \}\);/);
  for (const f of ['ai-sheet', 'ai-answer', 'ai-photo']) {
    assert.ok(src('sw.js').includes(`'./js/ui/${f}.js',`), f);
    assert.doesNotMatch(src(`js/ui/${f}.js`), /innerHTML/);
  }
  assert.match(src('js/ui/home.js'), /document\.querySelector\('\.modal-sheet \.entry, \.modal-sheet\.is-ai'\)/);
});
