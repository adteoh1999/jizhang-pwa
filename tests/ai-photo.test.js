// 「AI 记账」整页：拍单据、传截图（v6.2）。整页真的开在假 DOM 上、用真的 store；AI、打开照片是假的。今天＝2026-12-24。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flush, said } from './helpers/pocket-ui.js';
import { plain } from './helpers/plain.js';
import { glue } from '../js/ui/dom.js';
import { fire } from './helpers/fake-dom.js';
import { page, old, fakeAi, slowAi, fakeRead, shot, nope, memory, NOTED, NOW, TODAY, JPG, PNG } from './helpers/ai-page.js';
import { createFuel } from '../js/fuel.js';
import { depth, popLayer, pushLayer } from '../js/ui/nav.js';
import { peekSaved } from '../js/ui/motion.js';
import { showToast } from '../js/ui/toast.js';
import { dayShort } from '../js/ui/ai-answer.js';

const has = (el, c) => el.classList.contains(c);
const TIP = '哪里不对，按一下就能改';
const AGAIN = '再试一次';
const AUTO = { via: 'tng', source: 'auto' };
const photo = (...answers) => fakeAi(true, answers);
const slow = (on) => slowAi(on); // 慢慢回：x.answer(答案, 第几个)
const body = (s) => s.text('.aip-card').at(-1);
const coins = (s) => has(s.bot(), 'is-happy');
const toast = (s) => s.text('.toast-message').at(-1);

// ---------------- 从哪里传 ----------------
test('输入条左边的照片钮、试试看第 2、3 列：按下去马上开选照片，「拍一张单据」直接开相机；写到一半的字不动', (t) => page(t, (s) => {
  const went = [];
  for (const i of s.q('.aip input')) i.click = () => went.push(i.hasAttribute('capture') ? '相机' : '照片');
  const [shots, cam] = [false, true].map((c) => s.q('.aip input').find((i) => i.hasAttribute('capture') === c));
  for (const i of [shots, cam]) assert.deepEqual(['type', 'accept', 'tabindex', 'aria-hidden'].map((k) => i.getAttribute(k)), ['file', 'image/*', '-1', 'true']);
  assert.equal(cam.getAttribute('capture'), 'environment');
  assert.deepEqual(s.text('.aip-try-t'), ['打油 80，Toll 6.5，Mamak 18', '拍一张单据', '选一张付款截图']);
  assert.deepEqual(s.text('.aip-hero-text'), ['中文、英文都行，几笔一起写也可以。单据、截图直接丢给我。']);
  assert.deepEqual(s.q('.aip-hero-text > span').map((l) => l.querySelectorAll('.aip-bit').length), [2, 1], '放不下时整句换行');
  s.type(s.input(), '写到一半');
  const pic = s.one('.aip-pic');
  assert.deepEqual([pic.getAttribute('aria-label'), pic.parent.children[0]], ['传单据或截图', pic], '在输入条最左边');
  fire(pic, 'click');
  s.q('.aip-try').slice(1).forEach((b) => fire(b, 'click'));
  assert.deepEqual([went, s.input().value], [['照片', '相机', '照片'], '写到一半']);
}));

test('按照片钮不会把光标抢进输入条、不会先弹键盘；选了又取消什么都不变', (t) => page(t, async (s) => {
  const [box] = s.q('.aip-in');
  let stopped = 0;
  fire(box, 'mousedown', { target: s.one('.aip-pic'), preventDefault: () => { stopped += 1; } });
  assert.notEqual(document.activeElement, s.input());
  assert.deepEqual([s.q('.modal-sheet')[0].style.getPropertyValue('--keyboard-guess'), stopped], ['', 0]);
  const el = s.q('.aip input')[0];
  el.files = [];
  fire(el, 'change');
  await s.wait();
  assert.deepEqual([s.q('.aip-turn').length, s.read.pics.length, has(s.q('.aip-hello')[0], 'is-out')], [0, 0, false]);
}, { touch: true }));

test('用熟了的「你常记的」不变；传图也算进那 3 次', async (t) => {
  const txs = [1, 2, 3].map((n) => old(n, { note: 'Kopi O', amount_minor: 220, occurred_on: '2026-12-2' + n, source: 'bot' }));
  await page(t, (s) => assert.deepEqual([s.text('.aip-try-t'), !!s.one('.aip-pic')], [['Kopi O'], true]), { txs, storage: memory({ [NOTED]: 3 }) });
  const storage = memory({ [NOTED]: 1 });
  await page(t, async (s) => { await s.shoot(); assert.equal(storage.getItem(NOTED), '2'); }, { storage, aiPhoto: photo(shot()) });
});

// ---------------- 看、记好了 ----------------
test('选好马上开始：小图先出来、动作做完才处理图；送出图和分类（没有自动记的那两类），记成一笔，写着 TOTAL', (t) => page(t, async (s) => {
  s.type(s.input(), 'zus');
  said();
  await s.pick();
  const th = s.thumb();
  assert.deepEqual([th.tagName, th.getAttribute('aria-label'), th.style.width, th.style.height, th.querySelector('img').getAttribute('src')], ['BUTTON', '你传的图，按一下看大图', '156px', '208px', 'blob:原1']);
  assert.deepEqual([s.text('.aip-wait'), has(th, 'is-looking'), s.mood(), s.read.pics[0].made, s.aiPhoto.asked.length], [['在看单据'], true, null, 0, 0]);
  s.tick(659); await flush();
  assert.equal(s.read.pics[0].made, 0, '小图还在长出来：不能卡');
  s.tick(1); await flush();
  assert.equal(s.read.pics[0].made, 1);
  const [q] = s.aiPhoto.asked;
  assert.equal(q.image, '图1');
  assert.deepEqual([q.cats.some((c) => c.id.startsWith('auto_')), q.cats.some((c) => c.id === 'food'), q.cats.some((c) => c.kind === 'income')], [false, true, true]);
  assert.deepEqual([s.q('.aip-head').length, s.text('.aip-wait')], [0, ['在看单据']], '最早 0.9 秒才出答案');
  await s.wait(240);
  assert.deepEqual(s.mine().map((r) => [r.kind, r.amount_minor, r.category_id, r.note, r.occurred_on]), [['expense', 4730, 'shopping', 'Pasar Mini Contoh', TODAY]]);
  assert.deepEqual([s.text('.aip-head'), s.rows(), s.text('.aip-seen'), s.tips(), s.text('.aip-src button')], [['记好了'], [['购物', 'Pasar Mini Contoh · 今天', '−RM 47.30']], ['写着 TOTAL 47.30'], [TIP], ['看原图']]);
  assert.deepEqual([coins(s), has(th, 'is-looking'), s.input().value], [true, false, 'zus']);
  assert.equal(said(), '记好了，购物，Pasar Mini Contoh，RM 47.30，今天');
}, { aiPhoto: photo(shot()) }));

test('同一张可以再选一次：选完就把那一格清空', (t) => page(t, async (s) => {
  const el = s.q('.aip input')[0];
  el.value = '/假的/IMG_1.jpg';
  await s.pick();
  assert.equal(el.value, '');
}, { aiPhoto: slow() }));

test('看大图：按小图、按「看原图」都开同一张；还没处理好就等它，连按不会开两个；压不出来的不开', async (t) => {
  await page(t, async (s) => {
    await s.pick();
    fire(s.thumb(), 'click'); fire(s.thumb(), 'click');
    await flush();
    assert.equal(depth(), 1, '还在长出来：等一下才开');
    s.tick(660); await flush();
    assert.deepEqual([depth(), s.q('.pview').length, s.q('.pview-pic')[0].getAttribute('src')], [2, 1, 'blob:大1']);
    s.click('.pview-close');
    await s.wait(900);
    assert.equal(depth(), 1);
    await s.press('.aip-src button');
    assert.equal(depth(), 2);
    s.click('.pview');
    await s.wait(900);
    assert.deepEqual([depth(), s.mine().length, has(s.thumb(), 'is-gone')], [1, 1, false]);
  }, { aiPhoto: photo(shot()) });
  await page(t, async (s) => { await s.shoot(); fire(s.thumb(), 'click'); await flush(); assert.equal(depth(), 1); }, { read: fakeRead({ unmade: true }) });
  await page(t, async (s) => { await s.pick(); fire(s.thumb(), 'click'); s.back(); await s.wait(900); assert.equal(s.q('.pview').length, 0, '还没开就关页'); }, { aiPhoto: slow() });
  const other = () => pushLayer({ element: document.createElement('div'), onClose: () => {} });
  await page(t, async (s) => { await s.pick(); fire(s.thumb(), 'click'); other(); await s.wait(900); assert.equal(s.q('.pview').length, 0, '等的时候开了别的'); }, { aiPhoto: slow() });
  await page(t, async (s) => { await s.pick(); fire(s.thumb(), 'click'); s.back(); other(); await s.wait(900); assert.equal(s.q('.pview').length, 0, '关了页、又开了别的'); }, { aiPhoto: slow() });
});

test('截图（PNG）写「在看截图」；没抄到字就写「写着 RM 1,234.50」；没店名就空着', (t) => page(t, async (s) => {
  await s.pick(PNG);
  assert.deepEqual(s.text('.aip-wait'), ['在看截图']);
  await s.wait(900);
  assert.deepEqual([s.text('.aip-seen'), s.rows()[0], s.mine()[0].note], [['写着 RM 1,234.50'], ['其他', '今天', '−RM 1,234.50'], '']);
}, { aiPhoto: photo(shot({ label: '', merchant: '', amount_minor: 123450, category_id: null })) }));

test('圆扣看图：右上、右边，每 520 毫秒换一下；有答案就看回前面。减少动态：一直看着图、没有光', async (t) => {
  const gaze = (s) => s.q('.aip .bot-eyes')[0].style.transform;
  t.mock.method(Math, 'random', () => 0.5); // 自己只眨眼、不看旁边
  await page(t, async (s) => {
    await s.pick();
    const went = [];
    for (let i = 0; i < 4; i += 1) { s.tick(i ? 520 : 260); went.push(gaze(s)); }
    assert.deepEqual(went, ['translate(13%, -19%)', 'translate(13%, 1%)', 'translate(13%, -19%)', 'translate(13%, 1%)']);
    await flush();
    s.aiPhoto.answer(nope('many')); await flush();
    s.tick(520);
    assert.equal(s.mood(), 'huh');
    s.tick(3000);
    assert.equal(gaze(s), 'translate(0%, 0%)');
  }, { aiPhoto: slow() });
  await page(t, async (s) => {
    await s.pick();
    s.tick(260);
    s.input().focus(); s.type(s.input(), 'zus');
    s.tick(1040);
    assert.equal(gaze(s), 'translate(0%, 18%)', '他在打字：看输入条');
    s.type(s.input(), ''); s.tick(520);
    assert.notEqual(gaze(s), 'translate(0%, 0%)', '没字了：看回图');
    await s.send('zus 6.9');
    s.tick(5200);
    assert.equal(gaze(s), 'translate(0%, 0%)', '下面有新的一段了');
  }, { aiPhoto: slow() });
  await page(t, async (s) => { await s.pick(); assert.equal(gaze(s), 'translate(13%, -19%)'); s.tick(5000); assert.equal(gaze(s), 'translate(13%, -19%)'); }, { aiPhoto: slow(), calm: true });
});

test('分类：他的关键词 → 以前的账 → 内建的字 → AI 选的 → 其他；AI 选的不在清单、收支不对、是「其他」都不用', async (t) => {
  const was = old(1, { note: 'Wira', category_id: 'fun' });
  const key = async (store) => { await store.saveKeyword({ keyword: 'wira', categoryId: 'shopping' }); };
  for (const [o, want, opts] of [
    [{ merchant: 'Wira' }, 'shopping', { txs: [was], before: key }], [{ merchant: 'Wira' }, 'fun', { txs: [was] }], [{ merchant: 'Zus Coffee' }, 'food', {}],
    [{ merchant: 'Wira', category_id: 'transport' }, 'transport', {}], [{ merchant: 'Wira', category_id: null }, 'other', {}], [{ merchant: 'Wira', category_id: '没有的' }, 'other', {}],
    [{ merchant: 'Wira', category_id: 'salary' }, 'other', {}], [{ merchant: 'Xiao Mei', kind: 'income', category_id: 'salary' }, 'salary', {}], [{ merchant: 'Xiao Mei', kind: 'income', category_id: null }, 'other_income', {}],
    [{ merchant: 'Petronas', kind: 'income', category_id: null }, 'other_income', {}], // 退钱：店名的字是支出那边的，不跟
  ]) {
    await page(t, async (s) => { await s.shoot(); assert.equal(s.mine()[0].category_id, want, JSON.stringify(o)); }, { ...opts, aiPhoto: photo(shot({ amount_minor: 1234, ...o })) });
  }
  await page(t, async (s) => { await s.pick(); await s.wait(700); await s.store.deleteCategory('fun'); s.aiPhoto.answer(shot({ merchant: 'Wira', category_id: 'fun' })); await s.wait(900); assert.equal(s.mine()[0].category_id, 'other', '看的时候那个分类被删了'); }, { aiPhoto: slow() });
});

test('店名很长：只留备注放得下的 200 个字；自动记的那两类不给 AI 选', (t) => page(t, async (s) => {
  await s.shoot();
  assert.equal(s.mine()[0].note, '店'.repeat(200));
  assert.deepEqual(s.aiPhoto.asked[0].cats.filter((c) => c.id.startsWith('auto_')), []);
}, { aiPhoto: photo(shot({ merchant: '店'.repeat(201) })), before: async (store) => { await store.saveCategory({ id: 'auto_tng', kind: 'expense', name: 'TNG 自动', icon: 'other' }); } }));

test('日期照图上的；看不到就记在首页亮着的那天；太久的记在今天、底下说一声；金额有点糊先说那句', async (t) => {
  for (const [o, day, on, tip] of [
    [{ date: '2026-12-21' }, null, '2026-12-21', TIP], [{ date: '' }, '2026-12-08', '2026-12-08', TIP], [{ date: '2026-12-21' }, '2026-12-08', '2026-12-21', TIP],
    [{ date: '2026-08-03' }, null, TODAY, '图上写 8 月 3 日，太久了，先记在今天'], [{ date: '2026-08-03', clear: false }, null, TODAY, '金额有点糊，看一下对不对'],
  ]) {
    await page(t, async (s) => { said(); await s.shoot(); assert.deepEqual([s.mine()[0].occurred_on, s.tips()], [on, [tip]]); assert.equal(said().includes(tip), tip !== TIP, '要他看一眼的才念'); }, { day, aiPhoto: photo(shot(o)) });
  }
});

// ---------------- 第一次先问 ----------------
test('第一次先问：图先出来、什么都没送；按［可以］记住、才送；下一张直接看', (t) => page(t, async (s) => {
  said();
  await s.pick();
  assert.deepEqual([s.text('.aip-ask-title'), s.text('.aip-ask-text'), s.text('.aip-ask-two button')], [['看图要问 AI。'], ['你传的图会交给 AI 服务商，认金额、店名和日期。一般最多留 30 天，我们不存。'], ['可以', '不用']]);
  assert.deepEqual([s.q('.aip-photo').length, has(s.thumb(), 'is-looking'), s.mood(), has(s.q('.aip-ask-two')[0], 'is-even')], [1, false, null, true]);
  assert.equal(said(), '看图要问 AI。你传的图会交给 AI 服务商，认金额、店名和日期。一般最多留 30 天，我们不存。');
  await s.wait(5000);
  assert.deepEqual([s.aiPhoto.asked.length, s.aiPhoto.saved], [0, []]);
  await s.press('.aip-ask-two button', '可以');
  assert.deepEqual([s.text('.aip-wait'), has(s.thumb(), 'is-looking'), s.aiPhoto.saved, s.ai.saved], [['在看单据'], true, [true], []], '跟文字的同意分开');
  await s.wait(900);
  assert.equal(s.mine().length, 1);
  await s.shoot();
  assert.deepEqual([s.q('.aip-ask').length, s.aiPhoto.asked.length], [0, 2]);
}, { aiPhoto: fakeAi(null, [shot(), shot({ amount_minor: 5 })]) }));

test('按［不用］：图没有传出去、不记住；下一张再问。关掉过开关（false）的也要问', async (t) => {
  for (const on of [null, false]) {
    await page(t, async (s) => {
      await s.pick();
      await s.press('.aip-ask-two button', '不用');
      assert.deepEqual([body(s), s.aiPhoto.asked, s.aiPhoto.saved, s.q('.aip-again').length], ['好，图没有传出去。写一句也能记，例如 zus 6.9。', [], [], 0]);
      await s.pick();
      assert.equal(s.q('.aip-ask').length, 1);
    }, { aiPhoto: fakeAi(on) });
  }
});

test('先问的时候又传一张：说明搬到最新那张，按一次两张都看', (t) => page(t, async (s) => {
  await s.pick();
  await s.pick(PNG);
  assert.deepEqual([s.q('.aip-ask').length, s.q('.aip-card')[1].contains(s.q('.aip-ask')[0]), s.q('.aip-photo').map((e) => has(e, 'is-looking'))], [1, true, [false, false]]);
  await s.press('.aip-ask-two button', '可以');
  await s.wait(900);
  assert.deepEqual([s.aiPhoto.asked.length, s.mine().length], [2, 2]);
}, { aiPhoto: fakeAi(null, [shot(), shot({ amount_minor: 1800 })]) }));

// ---------------- 慢、没看成、再试一次 ----------------
test('6 秒换一句；送出去以后 24 秒放弃、可以再试；放弃以后才到的答案不算，再试一次只记一笔，图不用重做', (t) => page(t, async (s) => {
  await s.pick();
  await s.wait(660);
  await s.wait(5339);
  assert.deepEqual(s.text('.aip-wait'), ['在看单据']);
  await s.wait(1);
  assert.deepEqual(s.text('.aip-wait'), ['还在看，再等一下']);
  await s.wait(18000 + 659); // 图长好（660）才送出去，从那时候开始算
  assert.equal(s.q('.aip-again').length, 0);
  await s.wait(1);
  assert.deepEqual([body(s), s.mood(), has(s.thumb(), 'is-looking')], [`这次没看成。${AGAIN}`, 'huh', false]);
  s.aiPhoto.answer(shot()); // 晚到的
  await s.wait(3000);
  assert.deepEqual([s.mine().length, body(s)], [0, `这次没看成。${AGAIN}`]);
  await s.press('.aip-again');
  assert.deepEqual([s.text('.aip-wait'), s.aiPhoto.asked.length, s.read.pics[0].made, has(s.thumb(), 'is-looking')], [['在看单据'], 2, 1, true]);
  s.aiPhoto.answer(shot({ amount_minor: 4731 }));
  await s.wait(900);
  assert.deepEqual(s.mine().map((r) => r.amount_minor), [4731]);
}, { aiPhoto: slow() }));

test('处理图很慢也不会先放弃：从送出去开始等 24 秒，函数最久 23 秒，答案到了照记', (t) => {
  const read = fakeRead();
  const slowRead = async (f) => { const p = await read(f); const { make } = p; p.make = async () => { await new Promise((r) => { setTimeout(r, 3000); }); return make(); }; return p; };
  return page(t, async (s) => {
    await s.pick();
    await s.wait(660);
    await s.wait(3000);
    assert.equal(s.aiPhoto.asked.length, 1, '3.66 秒才送出去');
    await s.wait(22800);
    s.aiPhoto.answer(shot());
    await s.wait(900);
    assert.deepEqual([s.mine().length, s.text('.aip-head')], [1, ['记好了']]);
  }, { aiPhoto: slow(), read: slowRead });
});

test('问的时候出了没想到的错：说没看成、可以再试，光停下来', (t) => page(t, async (s) => {
  await s.shoot();
  assert.deepEqual([body(s), has(s.thumb(), 'is-looking'), s.mine().length], [`这次没看成。${AGAIN}`, false, 0]);
  await s.press('.aip-again');
  await s.wait(900);
  assert.equal(s.mine().length, 1);
}, { aiPhoto: photo(() => { throw new TypeError('没想到的'); }, shot()) }));

test('小图一开始放的是原档：慢慢解开，不挡动作；换成小的那张才马上画', (t) => page(t, async (s) => {
  const make = document.createElement; // 给了网址就载好；有 hold 就等它
  let hold = null;
  document.createElement = (tag) => { const el = make(tag); if (el.tagName === 'IMG') { let src = ''; Object.assign(el, { naturalWidth: 9, naturalHeight: 9 }); Object.defineProperty(el, 'src', { get: () => src, set: (v) => { src = v; const go = () => fire(el, 'load'); if (hold) hold(go); else queueMicrotask(go); } }); } return el; };
  try {
    await s.pick();
    const img = s.thumb().querySelector('img');
    assert.deepEqual([img.getAttribute('src'), img.getAttribute('decoding')], ['blob:原1', 'async']);
    let load;
    hold = (go) => { load = go; };
    await s.wait(900);
    assert.notEqual(img.src, 'blob:小1', '小的还没载好：先不换，才不会空一下');
    load(); await flush();
    assert.deepEqual([img.src, img.decoding], ['blob:小1', 'sync']);
  } finally { document.createElement = make; }
}, { aiPhoto: photo(shot()) }));

test('切去别的 App 很久才回来：超过 24 秒就当没看成，不用再等计时器', (t) => page(t, async (s) => {
  await s.pick();
  await s.wait(900);
  document.fire('visibilitychange'); await flush();
  assert.deepEqual(s.text('.aip-wait'), ['在看单据'], '很快就回来：接着等');
  const now = Date.now;
  Date.now = () => now() + 24000; // 手机在背景时计时器会停，时钟照走
  try { document.fire('visibilitychange'); await flush(); } finally { Date.now = now; }
  assert.equal(body(s), `这次没看成。${AGAIN}`);
}, { aiPhoto: slow() }));

test('没网络、服务器没回 → 再试一次；次数用完 → 没有再试；都没记', async (t) => {
  for (const [reason, line] of [['offline', `现在没网络，连上再试一次。${AGAIN}`], ['net', `这次没看成。${AGAIN}`], ['off', `这次没看成。${AGAIN}`], ['limit', '今天的 AI 次数用完了。写一句也能记，例如 zus 6.9。']]) {
    await page(t, async (s) => { said(); await s.shoot(); assert.deepEqual([body(s), s.mine().length, s.mood(), coins(s)], [line, 0, 'huh', false]); assert.equal(said(), line.endsWith(AGAIN) ? line.slice(0, -AGAIN.length) : line); }, { aiPhoto: photo({ ok: false, reason }) });
  }
});

test('打不开的：不出小图，提示条说一声；压不出来的：卡上说，没送出去', async (t) => {
  await page(t, async (s) => { await s.shoot(); assert.deepEqual([toast(s), s.q('.aip-turn').length, s.aiPhoto.asked.length], ['这张打不开，换一张试试', 0, 0]); }, { read: fakeRead({ bad: true }) });
  await page(t, async (s) => { await s.shoot(); assert.deepEqual([body(s), s.aiPhoto.asked.length], ['这张打不开，换一张试试。', 0]); }, { read: fakeRead({ unmade: true }) });
  // 还在打开就关页：不说、不送，图丢掉
  for (const bad of [true, false]) {
    let go;
    const read = fakeRead({ bad });
    await page(t, async (s) => {
      await s.pick(); s.back(); await s.wait(900);
      showToast('首页的'); // 不能把首页正在说的换掉
      go(); await s.wait(1000);
      assert.deepEqual([toast(s), s.aiPhoto.asked.length, read.pics.map((p) => [p.gone, p.made])], ['首页的', 0, bad ? [] : [[1, 0]]]);
    }, { read: async (f) => { await new Promise((r) => { go = r; }); return read(f); } });
  }
});

test('认好了、存不进去：再试一次不再问 AI，也只记一笔', (t) => page(t, async (s) => {
  const real = s.store.saveTransactions;
  let marked;
  s.store.saveTransactions = async () => { marked = peekSaved().length; throw new Error('QuotaExceededError'); };
  await s.shoot();
  assert.deepEqual([body(s), s.mine().length], [`没存成功，再试一次${AGAIN}`, 0]);
  assert.deepEqual([marked, peekSaved()], [1, []], '存以前先标「刚记的」，没存成就拿掉');
  s.store.saveTransactions = real;
  await s.press('.aip-again');
  await s.wait(900);
  assert.deepEqual([s.mine().length, s.aiPhoto.asked.length, s.text('.aip-head')], [1, 1, ['记好了']]);
}, { aiPhoto: photo(shot()) }));

// ---------------- 没有记的 ----------------
test('不记的都说为什么：没有硬币、歪头、没有再试一次', async (t) => {
  for (const [why, line] of [
    ['failed', '这笔付款没成功，没有记。'], ['self', '这笔是自己转给自己，不算花钱，没有记。'], ['many', '这张有好几笔，一次只能认一笔。点开其中一笔再截图。'],
    ['foreign', '这张不是 RM，没有记。换成 RM 写一句就好。'], ['amount', '金额看不清楚。拍近一点、亮一点，再传一次。'], ['other', '这张看不出花了什么钱。传单据、付款截图，或者写一句。'],
  ]) {
    await page(t, async (s) => { said(); await s.shoot(); assert.deepEqual([body(s), s.mine().length, s.mood(), coins(s)], [line, 0, 'huh', false]); assert.equal(said(), line); }, { aiPhoto: photo(nope(why)) });
  }
});

test('记过了：自动记的那笔照原本的图示给他看，没有再记、没有硬币；［还是要记］才记，连按两下也只有一笔', (t) => page(t, async (s) => {
  said();
  await s.shoot();
  assert.deepEqual([s.text('.aip-head'), s.rows(), s.tips(), s.text('.aip-foot button')], [['这笔记过了，没有再记'], [['购物', 'PASAR MINI · 今天', '−RM 47.30']], ['今天已经有一笔 RM 47.30'], ['还是要记']]);
  assert.deepEqual([s.q('.aip-item .is-tng').length, s.q('.aip-item button').length, has(s.q('.aip-items')[0], 'is-ghost'), s.mine().length, coins(s)], [1, 0, false, 0, false]);
  assert.match(said(), /^这笔记过了，没有再记，.*今天已经有一笔 RM 47\.30$/);
  const shut = () => has(s.bot(), 'is-blink');
  s.tick(260);
  const nods = [shut()]; s.tick(130); nods.push(shut()); s.tick(130); nods.push(shut()); s.tick(130); nods.push(shut());
  assert.deepEqual(nods, [true, false, true, false], '眨两下');
  const b = s.one('.aip-foot button');
  fire(b, 'click'); fire(b, 'click');
  await s.wait(300); // 「没有记」的眨两下不能把硬币打断
  assert.deepEqual([s.mine().length, s.text('.aip-head'), s.rows()[0][1], coins(s)], [1, ['记好了'], 'Pasar Mini Contoh · 今天', true]);
}, { aiPhoto: photo(shot()), txs: [old(1, { ...AUTO, amount_minor: 4730, category_id: 'shopping', note: 'PASAR MINI', occurred_on: TODAY })] }));

test('刚说记过了、他马上写下一句：圆扣在想那句，不眨眼打断', (t) => page(t, async (s) => {
  await s.shoot();
  assert.deepEqual(s.text('.aip-head'), ['这笔记过了，没有再记']);
  s.type(s.input(), '某某 5'); s.enter(); await flush();
  const mood = s.mood();
  s.tick(260);
  assert.deepEqual([mood, s.mood(), has(s.bot(), 'is-blink')], ['think', 'think', false]);
}, { ai: slow(), aiPhoto: photo(shot()), txs: [old(1, { amount_minor: 4730, occurred_on: TODAY })] }));

test('记过了的那一笔在别天：写真的日子；前后一天只看自动记的；图上没日期往回看 3 天；收入不当成支出；不同金额照记', async (t) => {
  const at = (day, o = {}) => old(1, { amount_minor: 4730, occurred_on: day, ...o });
  for (const [txs, o, want] of [
    [[at('2026-12-21')], { date: '' }, '12 月 21 日已经有一笔 RM 47.30'], [[at('2026-12-20')], { date: '' }, null], [[at('2026-12-23')], { date: '2026-12-23' }, '12 月 23 日已经有一笔 RM 47.30'],
    [[at('2026-12-23')], { date: TODAY }, null], [[at('2026-12-23', AUTO)], { date: TODAY }, '12 月 23 日已经有一笔 RM 47.30'], [[at(TODAY, AUTO)], { date: '2026-12-23' }, '今天已经有一笔 RM 47.30'],
    [[at('2026-12-22', AUTO)], { date: TODAY }, null], [[at(TODAY, { kind: 'income', category_id: 'salary' })], {}, null], [[at(TODAY, { amount_minor: 4731 })], {}, null], [[at(TODAY, { deleted: true })], {}, null],
  ]) {
    await page(t, async (s) => { await s.shoot(); assert.deepEqual([s.mine().length, want ? s.tips() : []], want ? [0, [want]] : [1, []]); }, { txs, aiPhoto: photo(shot(o)) });
  }
});

test('已经有的那一笔：自动记的只写店名，不写卡名和地点；自己写的整句照放', async (t) => {
  const at = (o) => ({ aiPhoto: photo(shot()), txs: [old(1, { amount_minor: 4730, category_id: 'shopping', occurred_on: TODAY, ...o })] });
  for (const [o, want] of [
    [{ via: 'applepay', source: 'auto', note: 'PASAR MINI · 假卡 · 假地点' }, 'PASAR MINI'], [{ ...AUTO, note: 'PASAR MINI' }, 'PASAR MINI'], [{ ...AUTO, note: '' }, ''],
    [{ note: '晚餐 · 跟朋友' }, '晚餐 · 跟朋友'],
  ]) {
    await page(t, async (s) => {
      said();
      await s.shoot();
      assert.deepEqual([s.rows()[0][1], said().split('，').slice(3, -2)], [want ? `${want} · 今天` : '今天', [want, 'RM 47.30'].filter(Boolean)], o.note);
      assert.equal(s.store.transactions()[0].note, o.note, '账上的备注不动');
    }, at(o));
  }
});

test('还在处理、还没付：先不记，淡淡的给他看；按［先记下来］才记，还没付的记在亮着的那天', async (t) => {
  for (const [state, head, foot, on] of [['pending', '这笔还在处理，没有记', '付好了再传，或者先记', '2026-12-22'], ['unpaid', '这张还没付，没有记', '付了再传，或者先记', TODAY]]) {
    await page(t, async (s) => {
      said();
      await s.shoot();
      assert.deepEqual([s.text('.aip-head'), s.rows()[0].slice(0, 1), s.tips(), s.text('.aip-foot button'), s.mine().length, coins(s), has(s.q('.aip-items')[0], 'is-ghost')], [[head], ['购物'], [foot], ['先记下来'], 0, false, true]);
      assert.ok(said().startsWith(`${head}，`));
      const b = s.one('.aip-foot button');
      fire(b, 'click'); fire(b, 'click');
      await s.wait(300);
      assert.deepEqual([s.mine().map((r) => r.occurred_on), s.text('.aip-head'), s.q('.is-ghost').length, coins(s)], [[on], ['记好了'], 0, true]);
    }, { aiPhoto: photo(shot({ state, date: '2026-12-22' })) });
  }
});

test('账单：先看记过了没，再看付了没；放着没按、后来自动记了，再按［先记下来］也挡得住', (t) => page(t, async (s) => {
  await s.shoot();
  assert.deepEqual([s.text('.aip-head'), s.tips()], [['这笔记过了，没有再记'], ['12 月 23 日已经有一笔 RM 132.45']]);
  await s.shoot();
  assert.deepEqual(s.text('.aip-head').at(-1), '这张还没付，没有记');
  await s.store.saveTransaction({ id: old(9).id, kind: 'expense', amountMinor: 8800, categoryId: 'shopping', occurredOn: TODAY, note: '' });
  await s.press('.aip-foot button', '先记下来');
  await s.wait(900);
  assert.deepEqual([s.text('.aip-head').at(-1), s.tips().at(-1), s.mine().length], ['这笔记过了，没有再记', '今天已经有一笔 RM 88.00', 0]);
}, { aiPhoto: photo(shot({ state: 'unpaid', amount_minor: 13245, date: '2026-12-10' }), shot({ state: 'unpaid', amount_minor: 8800, date: '2026-12-20' })), txs: [old(1, { amount_minor: 13245, occurred_on: '2026-12-23' })] }));

// ---------------- 油站先扣了 RM 200 ----------------
const HELD = old(1, { via: 'applepay', amount_minor: 20000, category_id: 'transport', note: 'PETRONAS CONTOH · 假卡 · 假地点', occurred_on: '2026-12-23', pocket_id: 'aaaaaaaa-0000-4000-8000-000000000001' });
const pump = (o = {}) => shot({ merchant: 'Petronas Fake', fuel: true, amount_minor: 8000, category_id: 'transport', ...o });
const FIX = '改成 RM 80.00';
const GONE = '先扣的那笔刚刚改过了，这里没有改';
/** 用真的 js/fuel.js 开整页。s.left()＝首页那条「1 笔等你决定」还剩哪几笔。 */
const station = (t, fn, { answers = [pump()], txs = [HELD], ...o } = {}) => {
  let fuel;
  return page(t, (s) => fn(Object.assign(s, {
    /** 他看一下才按：半秒里连按两下只算一下。 */
    press: async (sel, text) => { s.tick(500); s.click(sel, text); await flush(); },
    left: () => fuel.list().map((x) => x.id), held: () => s.store.transactions().find((x) => x.id === HELD.id), all: () => s.store.transactions().map((x) => x.amount_minor).sort((a, b) => a - b), buttons: () => s.q('.aip-card').at(-1).querySelectorAll('button').map(s.dom.textOf).map(plain),
    /** 别的手机先动了那一笔，同步拉回来。 */
    other: async (change) => { const at = new Date(Date.parse(s.held().updated_at) + 60_000).toISOString(); await s.store.applyRemote('transactions', [{ ...s.held(), ...change, updated_at: at, server_updated_at: at }], { owner: await s.store.getMeta('owner_user_id') }); },
  })), {
    txs, aiPhoto: photo(...answers), fuel: { has: (id) => fuel.has(id) },
    before: async (store) => { fuel = createFuel({ store, asks: { list: () => [], subscribe() {} }, now: () => NOW }); await flush(); }, ...o,
  });
};

test('油站先扣了 RM 200：不记，给他看那一笔，两颗一样宽的钮；改成单据上的只动金额，首页那条收起来；改回去是改回 200', (t) => station(t, async (s) => {
  const was = s.held();
  said();
  await s.shoot();
  assert.deepEqual([s.text('.aip-head'), s.rows(), s.buttons(), s.tips(), s.left()], [['油站先扣了 RM 200.00'], [['交通', 'PETRONAS CONTOH · 12 月 23 日', '−RM 200.00']], [FIX, '另外记一笔'], [], [HELD.id]]);
  const two = s.one('.aip-ask-two');
  assert.deepEqual([has(two, 'is-even'), two.querySelectorAll('button').map((b) => has(b, 'is-main')), has(s.q('.aip-items')[0], 'is-ghost'), coins(s), s.all()], [true, [true, false], false, false, [20000]]);
  assert.equal(said(), '油站先扣了 RM 200.00，交通，PETRONAS CONTOH，RM 200.00，12 月 23 日');
  assert.deepEqual(two.querySelectorAll('button').map(s.dom.textOf), [FIX, '另外记一笔'].map(glue), '换两行时不从 RM 后面断');

  const fix = s.one('.aip-ask-two .is-main');
  fix.focus();
  await s.press('.aip-ask-two button', FIX);
  assert.deepEqual(s.held(), { ...was, amount_minor: 8000, updated_at: s.held().updated_at, dirty: 1 }, '日期、分类、备注、Pocket 都不动');
  assert.deepEqual([s.all(), s.left(), s.text('.aip-head'), s.rows()[0][2], s.tips(), s.buttons(), coins(s)], [[8000], [], ['改好了'], '−RM 80.00', ['原本是 RM 200.00'], ['改回去'], true]);
  assert.equal(said(), '改好了，交通，PETRONAS CONTOH，RM 80.00，12 月 23 日，原本是 RM 200.00');
  assert.equal(document.activeElement === s.one('.aip-foot button'), true, '键盘：焦点跟着走');
  assert.deepEqual(peekSaved(), [HELD.id], '回首页看得到是刚改的');

  await s.press('.aip-foot button', '改回去');
  assert.deepEqual(s.held(), { ...was, updated_at: s.held().updated_at, dirty: 1 }, '改回 200，不是删掉');
  assert.deepEqual([s.left(), s.text('.aip-head'), s.rows()[0][2], s.buttons(), coins(s), peekSaved()], [[HELD.id], ['改回去了'], '−RM 200.00', [FIX, '另外记一笔'], false, []]);

  await s.press('.aip-ask-two button', '另外记一笔');
  await s.wait(300);
  assert.deepEqual([s.all(), s.left(), s.text('.aip-head'), s.rows()[0][1]], [[8000, 20000], [HELD.id], ['记好了'], 'Petronas Fake · 今天']);
}));

test('油站：两颗钮只算第一下；改回去以后可以再改', async (t) => {
  for (const [first, then, all] of [[FIX, '另外记一笔', [8000]], ['另外记一笔', FIX, [8000, 20000]], [FIX, FIX, [8000]], ['另外记一笔', '另外记一笔', [8000, 20000]]]) {
    await station(t, async (s) => {
      await s.shoot();
      const at = (text) => s.q('.aip-ask-two button').find((b) => plain(s.dom.textOf(b)) === text);
      const [a, b] = [at(first), at(then)];
      fire(a, 'click'); fire(b, 'click');
      await s.wait(300);
      assert.deepEqual(s.all(), all, `${first} → ${then}`);
    });
  }
  await station(t, async (s) => {
    await s.shoot();
    for (const label of [FIX, '改回去', FIX]) await s.press('.aip-card button', label);
    assert.deepEqual([s.all(), s.text('.aip-head')], [[8000], ['改好了']]);
  });
  await station(t, async (s) => { // 存得很慢、钮还在：过了半秒再按旁边那颗也不算
    await s.shoot();
    const real = s.store.setAmount; let go;
    s.store.setAmount = async (...a) => { await new Promise((r) => { go = r; }); return real(...a); };
    await s.press('.aip-ask-two button', FIX);
    await s.press('.aip-ask-two button', '另外记一笔');
    go(); await s.wait(900);
    assert.deepEqual([s.all(), s.text('.aip-head')], [[8000], ['改好了']]);
  });
});

test('油站：在同一个地方连按两下「改回去」只算一下（下面刚好换成「另外记一笔」）；看清楚再按才记', (t) => station(t, async (s) => {
  await s.shoot(); await s.press('.aip-ask-two button', FIX);
  const more = () => s.q('.aip-ask-two button').at(-1);
  await s.press('.aip-foot button', '改回去');
  for (const ms of [0, 300]) { s.tick(ms); fire(more(), 'click'); await flush(); assert.deepEqual([s.all(), s.text('.aip-head')], [[20000], ['改回去了']], `隔 ${ms}`); }
  s.tick(200); fire(more(), 'click'); await s.wait(300);
  assert.deepEqual([s.all(), s.text('.aip-head')], [[8000, 20000], ['记好了']]);
}));

test('在同一个地方连按两下「还是要记」只算一下（同一个位置刚好换成「撤销」）；看清楚再按才撤销', (t) => station(t, async (s) => {
  await s.shoot();
  await s.press('.aip-foot button', '还是要记');
  for (const ms of [0, 300]) { s.tick(ms); fire(s.q('.aip-undo')[0], 'click'); await flush(); assert.deepEqual([s.all(), s.text('.aip-head')], [[8000, 8000], ['记好了']], `隔 ${ms}`); }
  s.tick(200); fire(s.q('.aip-undo')[0], 'click'); await flush();
  assert.deepEqual([s.all(), s.text('.aip-undone-text')], [[8000], ['撤销了，RM 80.00 没有记']]);
}, { txs: [old(2, { amount_minor: 8000, occurred_on: TODAY })] }));

test('油站：同一张连传两次，两张卡都指着那一笔；改好一张，另一张不会多记、也改不到', async (t) => {
  const two = (fn, second = pump()) => station(t, async (s) => {
    await s.shoot(); await s.shoot();
    assert.deepEqual(s.text('.aip-head'), ['油站先扣了 RM 200.00', '油站先扣了 RM 200.00']);
    s.tick(500); fire(s.q('.aip-ask-two .is-main')[0], 'click'); await flush(); // 第一张卡
    await fn(s);
  }, { answers: [pump(), second] });
  await two(async (s) => {
    await s.press('.aip-ask-two button', '另外记一笔'); await s.wait(300);
    assert.deepEqual([s.all(), s.text('.aip-head').at(-1), s.tips().at(-1)], [[8000], '这笔记过了，没有再记', '12 月 23 日已经有一笔 RM 80.00']);
    await s.press('.aip-foot button', '还是要记'); await s.wait(300);
    assert.deepEqual([s.all(), s.text('.aip-head').at(-1)], [[8000, 8000], '记好了']);
  });
  await two(async (s) => {
    await s.press('.aip-ask-two button', FIX);
    assert.deepEqual([s.all(), body(s)], [[8000], `${GONE}，这张也没有记。${AGAIN}`]);
    await s.press('.aip-again');
    assert.deepEqual([s.all(), s.text('.aip-head').at(-1)], [[8000], '这笔记过了，没有再记']);
  });
  await two(async (s) => { // 两次加油、只有一笔先扣的：再试一次就照平常记
    await s.press('.aip-ask-two button', '改成 RM 60.00'); await s.press('.aip-again'); await s.wait(300);
    assert.deepEqual([s.all(), s.text('.aip-head').at(-1)], [[6000, 8000], '记好了']);
  }, pump({ amount_minor: 6000 }));
});

test('油站：那天刚好也有一笔一样金额的：先说记过了；按「还是要记」再给他看先扣的那笔，「另外记一笔」就记、不绕回去', (t) => station(t, async (s) => {
  await s.shoot();
  assert.deepEqual(s.text('.aip-head'), ['这笔记过了，没有再记']);
  await s.press('.aip-foot button', '还是要记');
  assert.deepEqual([s.all(), s.text('.aip-head')], [[8000, 20000], ['油站先扣了 RM 200.00']]);
  await s.press('.aip-ask-two button', '另外记一笔'); await s.wait(300);
  assert.deepEqual([s.all(), s.text('.aip-head')], [[8000, 8000, 20000], ['记好了']]);
}, { txs: [HELD, old(2, { amount_minor: 8000, occurred_on: TODAY })] }));

test('油站：按了「还是要记」只放过那时候已经有的；后来才一样的（另一张卡改好的、刚自动记的）还会说一次', async (t) => {
  const had = [HELD, old(2, { amount_minor: 8000, occurred_on: TODAY }), old(3, { amount_minor: 8000, occurred_on: TODAY })]; // 本来就有两笔 80：按一次就好，不用一笔一笔问
  await station(t, async (s) => {
    for (const n of [0, 1]) {
      await s.shoot(); await s.press('.aip-foot button', '还是要记');
      assert.equal(s.text('.aip-head')[n], '油站先扣了 RM 200.00');
    }
    s.tick(500); fire(s.q('.aip-ask-two .is-main')[0], 'click'); await flush(); // 第一张改好了，那笔变成 80
    await s.press('.aip-ask-two button', FIX); await s.press('.aip-again'); await s.wait(300);
    assert.deepEqual([s.all(), s.text('.aip-head').at(-1)], [[8000, 8000, 8000], '这笔记过了，没有再记']);
  }, { answers: [pump(), pump()], txs: had });
  await station(t, async (s) => {
    await s.shoot(); await s.press('.aip-foot button', '还是要记');
    await s.store.saveTransactions([{ kind: 'expense', amountMinor: 8000, categoryId: 'transport', occurredOn: TODAY, note: 'PETRONAS CONTOH' }]); // 卡还开着，又来了一笔
    await s.press('.aip-ask-two button', '另外记一笔'); await s.wait(300);
    assert.deepEqual([s.all().length, s.text('.aip-head')], [4, ['这笔记过了，没有再记']]);
    await s.press('.aip-foot button', '还是要记'); await s.wait(300);
    assert.deepEqual([s.all().length, s.text('.aip-head')], [5, ['记好了']]);
  }, { txs: had });
});

test('油站：改好以后同一张再传，说记过了；另外记一笔照平常（金额糊的那句、看原图都在）', async (t) => {
  await station(t, async (s) => {
    await s.shoot(); await s.press('.aip-ask-two button', FIX); await s.shoot();
    assert.deepEqual([s.all(), s.text('.aip-head').at(-1), s.tips().at(-1)], [[8000], '这笔记过了，没有再记', '12 月 23 日已经有一笔 RM 80.00']);
  }, { answers: [pump(), pump()] });
  await station(t, async (s) => {
    await s.shoot(); await s.press('.aip-ask-two button', '另外记一笔'); await s.wait(300);
    assert.deepEqual([s.text('.aip-head'), s.tips(), s.text('.aip-src button'), s.q('.aip-undo').length], [['记好了'], ['金额有点糊，看一下对不对'], ['看原图'], 1]);
  }, { answers: [pump({ clear: false })] });
});

test('油站：AI 说是加油就给他选，认不出牌子、分类不是交通的也一样；在油站买水、牌子不同、比 200 多、差两天、填过了的照平常记', async (t) => {
  for (const o of [{ merchant: 'Stesen Minyak Contoh' }, { merchant: '' }, { category_id: 'food' }, { date: '2026-12-22' }, { date: '' }, { amount_minor: 19999 }]) await station(t, async (s) => { await s.shoot(); assert.deepEqual([s.all(), s.text('.aip-head')], [[20000], ['油站先扣了 RM 200.00']], JSON.stringify(o)); }, { answers: [pump(o)] });
  for (const o of [{ fuel: false }, { fuel: false, merchant: 'Toll Fake' }, { merchant: 'Shell Fake' }, { amount_minor: 20001 }, { date: '2026-12-21' }, { kind: 'income', category_id: 'salary' }]) await station(t, async (s) => { await s.shoot(); assert.deepEqual([s.all().length, s.text('.aip-head')], [2, ['记好了']], JSON.stringify(o)); }, { answers: [pump(o)] });
  // 单据看不到日期、首页停在 15 号：那几天先扣的也找得到
  await station(t, async (s) => { await s.shoot(); assert.deepEqual(s.text('.aip-head'), ['油站先扣了 RM 200.00']); }, { day: '2026-12-15', txs: [{ ...HELD, occurred_on: '2026-12-14' }], answers: [pump({ date: '' })] });
  for (const over of [{ fuel: null }, { txs: [{ ...HELD, amount_minor: 15000 }] }]) await station(t, async (s) => { await s.shoot(); assert.equal(s.all().length, 2); }, over);
});

test('油站：单据还在处理的也先给他看那一笔；另外记一笔就记', (t) => station(t, async (s) => {
  await s.shoot();
  assert.deepEqual(s.text('.aip-head'), ['油站先扣了 RM 200.00']);
  await s.press('.aip-ask-two button', '另外记一笔'); await s.wait(300);
  assert.deepEqual([s.all(), s.text('.aip-head')], [[8000, 20000], ['记好了']]);
}, { answers: [pump({ state: 'pending' })] }));

test('油站：按下去以前、改好以后，别的手机先动了那一笔（改金额、删掉）：不盖掉、不多记，说一声', async (t) => {
  for (const [change, all] of [[{ amount_minor: 7500 }, [7500]], [{ deleted: true }, []]]) {
    for (const steps of [[FIX], [FIX, '改回去']]) {
      await station(t, async (s) => {
        await s.shoot();
        for (const label of steps.slice(0, -1)) await s.press('.aip-card button', label);
        await s.other(change);
        said();
        const last = s.q('.aip-card button').find((b) => plain(s.dom.textOf(b)) === steps.at(-1));
        last.focus(); // 键盘、读屏：焦点在那颗上，那颗不见了也不能丢错
        await s.press('.aip-card button', steps.at(-1));
        const line = steps.length === 1 ? `${GONE}，这张也没有记。` : `${GONE}。`;
        assert.deepEqual([s.all(), body(s), said(), s.text('.aip-again')], [all, line + (steps.length === 1 ? AGAIN : ''), line, steps.length === 1 ? [AGAIN] : []], JSON.stringify([change, steps]));
        assert.equal(document.activeElement === (s.q('.aip-again')[0] ?? s.one('.modal-sheet')), true, '没有钮就留在整页上');
      });
    }
  }
  // 只换了分类：金额照改，新的分类留着
  await station(t, async (s) => {
    await s.shoot(); await s.other({ category_id: 'food' }); await s.press('.aip-ask-two button', FIX);
    assert.deepEqual([s.all(), s.held().category_id, s.rows()[0][0]], [[8000], 'food', '餐饮']);
  });
});

test('油站：没存进去就说一声，再试一次只改一次；同一下被同步改过也一样', async (t) => {
  for (const bad of [async () => { throw new Error('QuotaExceededError'); }, async () => null]) {
    await station(t, async (s) => {
      const real = s.store.setAmount;
      s.store.setAmount = bad;
      await s.shoot();
      await s.press('.aip-ask-two button', FIX);
      assert.deepEqual([s.all(), body(s), peekSaved()], [[20000], `没存成功，再试一次${AGAIN}`, []]);
      s.store.setAmount = real;
      await s.press('.aip-again');
      await s.wait(300);
      assert.deepEqual([s.all(), s.text('.aip-head'), s.aiPhoto.asked.length], [[8000], ['改好了'], 1]);
    });
  }
});

test('油站：按了「改回去」、或那笔刚刚被别的手机改过，马上走开：照真的说', async (t) => {
  const late = async (s, label, ready) => { // 按了以后卡在存，先关页
    const real = s.store.setAmount; let go;
    s.store.setAmount = async (...a) => { await new Promise((r) => { go = r; }); return real(...a); };
    await s.press('.aip-card button', label); s.back(); await s.wait(1000); await ready?.(); go(); await s.wait(900);
    return [toast(s), s.all(), s.q('.toast-action').length];
  };
  await station(t, async (s) => {
    await s.shoot(); await s.press('.aip-ask-two button', FIX);
    assert.deepEqual(await late(s, '改回去'), ['PETRONAS CON… 改回去了 RM 200.00', [20000], 0]);
  });
  for (const [steps, want] of [[[FIX], '刚才那张没记成，打开 AI 记账再传一次'], [[FIX, '改回去'], '刚才那张油站那笔又改过了，没有记']]) {
    await station(t, async (s) => {
      await s.shoot();
      for (const label of steps.slice(0, -1)) await s.press('.aip-card button', label);
      await s.other({ amount_minor: 7500 });
      const b = s.q('.aip-card button').find((x) => plain(s.dom.textOf(x)) === steps.at(-1));
      s.tick(500); fire(b, 'click'); s.back(); await s.wait(1900);
      assert.deepEqual([toast(s), s.all()], [want, [7500]]);
    });
  }
});

test('油站：还在看就走开 → 说一句、没有动；按了「改成」马上走开 → 说改好了，没有「撤销」（那会删掉整笔）', async (t) => {
  await station(t, async (s) => {
    await s.pick(); await s.wait(700); s.back(); await s.wait(1000);
    s.aiPhoto.answer(pump()); await s.wait(900);
    assert.deepEqual([toast(s), s.all(), s.q('.toast-action').length], ['刚才那张油站先扣过了，没有记', [20000], 0]);
  }, { aiPhoto: slow() });
  for (const [hide, want, note = HELD.note] of [[null, 'PETRONAS CON… 改好了 RM 80.00'], ['1', 'PETRONAS CON… 改好了 RM ••••'], [null, 'SHELL 改好了 RM 80.00', 'SHELL · 假卡 · 假地点']]) { // 店名短的，也不带出卡名
    await station(t, async (s) => {
      await s.shoot();
      const real = s.store.setAmount;
      let go;
      s.store.setAmount = async (...a) => { await new Promise((r) => { go = r; }); return real(...a); };
      await s.press('.aip-ask-two button', FIX);
      s.back(); await s.wait(1000);
      go(); await s.wait(900);
      assert.deepEqual([toast(s), s.all(), s.q('.toast-action').length], [want, [8000], 0]);
    }, { storage: memory(hide ? { 'jizhang.hideAmounts': hide } : {}), txs: [{ ...HELD, note }], answers: [pump({ merchant: '' })] });
  }
});

test('同一张连传两次：只记一笔；两张同时看也挡得到', async (t) => {
  await page(t, async (s) => { await s.shoot(); await s.shoot(); assert.deepEqual([s.mine().length, s.text('.aip-head')], [1, ['记好了', '这笔记过了，没有再记']]); }, { aiPhoto: photo(shot(), shot()) });
  await page(t, async (s) => {
    await s.pick(); await s.pick(); await s.wait(700);
    s.aiPhoto.answer(shot()); s.aiPhoto.answer(shot());
    await s.wait(900);
    assert.deepEqual([s.mine().length, s.text('.aip-head').sort()], [1, ['记好了', '这笔记过了，没有再记'].sort()]);
  }, { aiPhoto: slow() });
});

test('选好图就先同步一次：刚付完、自动记的那笔晚一点才到，也看得到；同步一直没好，最多多等 2 秒', async (t) => {
  let arrive;
  await page(t, async (s) => {
    await s.shoot();
    assert.deepEqual([s.mine().length, s.text('.aip-wait')], [0, ['在看单据']], '答案到了，等同步');
    await s.store.saveTransaction({ id: old(9).id, kind: 'expense', amountMinor: 4730, categoryId: 'food', occurredOn: TODAY, note: 'TNG' });
    arrive('ok');
    await s.wait(900);
    assert.deepEqual([s.mine().length, s.text('.aip-head')], [0, ['这笔记过了，没有再记']]);
  }, { aiPhoto: photo(shot()), refresh: () => new Promise((r) => { arrive = r; }) });
  for (const refresh of [() => new Promise(() => {}), async () => { throw new Error('断线'); }]) {
    await page(t, async (s) => { await s.shoot(); await s.wait(2000); assert.equal(s.mine().length, 1); }, { aiPhoto: photo(shot()), refresh });
  }
});

// ---------------- 不挡住打字记账 ----------------
test('还在看图就打字：那句马上记好、有硬币，不用等图；图的答案回来照样记、按原本那张卡', (t) => page(t, async (s) => {
  await s.pick();
  await s.wait(700);
  await s.send('zus 6.9');
  assert.deepEqual([s.mine().map((r) => r.amount_minor), coins(s), s.text('.aip-wait')], [[690], true, ['在看单据']]);
  s.aiPhoto.answer(shot());
  await s.wait(900);
  assert.deepEqual([s.mine().length, s.q('.aip-card').map((c) => s.dom.textOf(c).includes('47.30'))], [2, [true, false]]);
}, { aiPhoto: slow() }));

test('打字那笔刚在存、图的答案同时回来：一样金额也挡得到', (t) => page(t, async (s) => {
  const real = s.store.saveTransactions;
  await s.pick();
  await s.wait(700);
  let go;
  s.store.saveTransactions = async (...a) => { await new Promise((r) => { go = r; }); return real.apply(s.store, a); };
  s.type(s.input(), 'zus 47.3'); s.enter(); await flush();
  s.store.saveTransactions = real;
  s.aiPhoto.answer(shot()); await s.wait(900);
  assert.equal(s.mine().length, 0);
  go(); await s.wait(2000);
  assert.deepEqual([s.mine().length, s.text('.aip-head').sort()], [1, ['记好了', '这笔记过了，没有再记'].sort()]);
}, { aiPhoto: slow() }));

test('图的答案在等打字那笔存，又送出第二句：第二句也等它存好才看', (t) => page(t, async (s) => {
  const real = s.store.saveTransactions;
  await s.pick();
  await s.wait(700);
  const go = [];
  s.store.saveTransactions = async (...a) => { await new Promise((r) => { go.push(r); }); return real.apply(s.store, a); };
  s.type(s.input(), 'zus 6.9'); s.enter(); await flush();
  s.aiPhoto.answer(shot()); await s.wait(900);
  s.type(s.input(), 'pasar 47.3'); s.enter(); await flush();
  s.store.saveTransactions = real;
  assert.equal(go.length, 2, '第二句不用等第一句');
  go[0](); await s.wait(900);
  go[1](); await s.wait(2000);
  assert.deepEqual([s.mine().map((r) => r.amount_minor).sort(), s.text('.aip-head').filter((x) => x.startsWith('这笔记过了')).length], [[4730, 690], 1]);
}, { aiPhoto: slow() }));

// ---------------- 改、撤销 ----------------
test('按那一笔：分类格子下面多一颗「改金额、日期」，开「编辑」；存好卡上照新的写、不再说金额糊', (t) => page(t, async (s) => {
  await s.shoot();
  s.row('Pasar Mini');
  assert.deepEqual(s.text('.aip-pick > button'), ['改金额、日期']);
  await s.press('.aip-edit');
  assert.equal(depth(), 2);
  const amount = s.live('input').find((i) => i.value === '47.30');
  s.type(amount, '45');
  said();
  await s.press('.modal-sheet-action', '储存');
  await s.wait(900);
  assert.deepEqual([s.mine()[0].amount_minor, s.rows()[0][2], s.tips(), depth()], [4500, '−RM 45.00', [TIP], 1]);
  assert.match(said(), /RM 45\.00，今天/);
  assert.equal(s.q('.aip-row')[0].getAttribute('aria-expanded'), 'false', '分类格子收起来');
  s.row('Pasar Mini');
  await s.press('.aip-edit');
  said();
  popLayer();
  await s.wait(900);
  assert.deepEqual([depth(), said()], [1, ''], '没改就不念');
}, { aiPhoto: photo(shot({ clear: false })) }));

test('别的手机刚删掉、同步还没拉完（画面还没通知）就按「改金额、日期」：不开空白的「记一笔」，卡变成撤销了', (t) => page(t, async (s) => {
  await s.shoot();
  s.row('Pasar Mini');
  const [r] = s.mine();
  const later = new Date(Date.parse(r.updated_at) + 60_000).toISOString();
  const took = await s.store.applyRemote('transactions', [{ ...r, deleted: true, updated_at: later, server_updated_at: later }], { owner: await s.store.getMeta('owner_user_id'), silent: true });
  assert.deepEqual([took, s.mine().length, s.q('.aip-edit').length], [1, 0, 1], '账不在了，卡还是原本的样子');
  await s.press('.aip-edit');
  assert.deepEqual([depth(), s.q('.aip-row').length, s.text('.aip-undone-text')], [1, 0, ['撤销了，RM 47.30 没有记']]);
}, { aiPhoto: photo(shot()) }));

test('「金额有点糊」那句：改了日期也不再说；关了这一页就不再听账的变动', (t) => page(t, async (s) => {
  let live = 0;
  const { subscribe } = s.store;
  s.store.subscribe = (fn) => { live += 1; const off = subscribe(fn); return () => { live -= 1; off(); }; };
  await s.shoot();
  assert.deepEqual([s.tips(), live], [['金额有点糊，看一下对不对'], 1]);
  const [r] = s.mine();
  await s.store.saveTransaction({ id: r.id, kind: r.kind, amountMinor: r.amount_minor, categoryId: r.category_id, occurredOn: '2026-12-20', note: r.note });
  assert.deepEqual([s.tips(), s.rows()[0][1]], [[TIP], 'Pasar Mini Contoh · 12 月 20 日']);
  s.back();
  assert.equal(live, 0);
}, { aiPhoto: photo(shot({ clear: false })) }));

test('键盘、读屏：按［再试一次］焦点先放在整页，有结果放回这张卡；等的时候他去打字了就不抢；没有焦点的不给', async (t) => {
  const run = (act) => page(t, async (s) => {
    await s.shoot();
    await act(s, s.one('.aip-again'));
  }, { aiPhoto: photo({ ok: false, reason: 'net' }, { ok: false, reason: 'net' }) });
  await run(async (s, again) => {
    again.focus(); fire(again, 'click'); await flush();
    assert.equal(document.activeElement === s.input().closest('.modal-sheet'), true, '那颗不见了：先放在整页');
    await s.wait(900);
    assert.equal(document.activeElement === s.one('.aip-again'), true);
  });
  await run(async (s, again) => { again.focus(); fire(again, 'click'); await flush(); s.input().focus(); await s.wait(900); assert.equal(document.activeElement === s.input(), true); });
  await run(async (s, again) => { document.activeElement?.blur?.(); fire(again, 'click'); await flush(); await s.wait(900); assert.equal(document.activeElement === s.one('.aip-again'), false); });
});

test('在「编辑」里删掉：卡变成撤销了；按提示条的「撤销」，卡也回来', (t) => page(t, async (s) => {
  await s.shoot();
  s.row('Pasar Mini');
  await s.press('.aip-edit');
  await s.press('.entry-delete');
  await s.press('.is-destructive');
  await s.wait(900);
  assert.deepEqual([s.mine().filter((r) => !r.deleted).length, s.text('.aip-undone-text')], [0, ['撤销了，RM 47.30 没有记']]);
  const undo = s.q('.toast-action').at(-1);
  assert.ok(s.q('.aip-bar')[0].contains(undo), '提示条在这一页里面，按得到');
  fire(undo, 'click');
  await flush();
  assert.deepEqual([s.text('.aip-head'), s.q('.aip-undone').length], [['记好了'], 0]);
}, { aiPhoto: photo(shot()) }));

test('撤销、放回去照旧；打字记的那种卡没有看原图、改金额、写着', (t) => page(t, async (s) => {
  await s.shoot();
  await s.press('.aip-undo', '撤销');
  assert.deepEqual([s.text('.aip-undone-text'), s.mine().filter((r) => !r.deleted).length], [['撤销了，RM 47.30 没有记'], 0]);
  await s.press('.aip-back');
  assert.equal(s.mine().filter((r) => !r.deleted).length, 1);
  await s.send('zus 6.9');
  s.row('Zus');
  const card = s.q('.aip-card').at(-1);
  assert.deepEqual([card.querySelectorAll('.aip-src').length, card.querySelectorAll('.aip-edit').length, s.tips().at(-1)], [0, 0, '分类不对，按一下就能改']);
}, { aiPhoto: photo(shot()) }));

// ---------------- 中途走开 ----------------
test('还在看就按返回：认好照样记，提示条说一声、可以撤销；眼睛关着遮金额', async (t) => {
  for (const [hide, want] of [[null, 'Pasar Mini C… 记好了 RM 47.30'], ['1', 'Pasar Mini C… 记好了 RM ••••']]) {
    await page(t, async (s) => {
      await s.pick();
      await s.wait(700);
      s.back();
      await s.wait(1000);
      s.aiPhoto.answer(shot());
      await s.wait(900);
      assert.deepEqual([s.mine().length, toast(s), s.text('.toast-action').at(-1), s.read.pics[0].gone], [1, want, '撤销', 1]);
      fire(s.q('.toast-action').at(-1), 'click');
      await flush();
      assert.equal(s.mine().filter((r) => !r.deleted).length, 0);
    }, { aiPhoto: slow(), storage: memory(hide ? { 'jizhang.hideAmounts': hide } : {}) });
  }
});

test('走开以后没有记的：照原因说；真的没看成才叫他再传一次', async (t) => {
  const twin = [old(1, { amount_minor: 4730, occurred_on: TODAY })];
  for (const [answer, line, txs] of [
    [shot(), '刚才那张记过了，没有再记', twin], [shot({ state: 'pending' }), '刚才那张还在处理，没有记'], [shot({ state: 'unpaid' }), '刚才那张还没付，没有记'],
    [nope('failed'), '刚才那张付款没成功，没有记'], [nope('self'), '刚才那张是自己转给自己，没有记'], [nope('many'), '刚才那张有好几笔，没有记'], [nope('foreign'), '刚才那张不是 RM，没有记'],
    [nope('amount'), '刚才那张金额看不清楚，没有记'], [nope('other'), '刚才那张看不出花了什么钱，没有记'], [{ ok: false, reason: 'limit' }, '刚才那张 AI 次数用完了，没有记'],
    [{ ok: false, reason: 'net' }, '刚才那张没记成，打开 AI 记账再传一次'], [{ ok: false, reason: 'offline' }, '刚才那张没记成，打开 AI 记账再传一次'],
  ]) {
    await page(t, async (s) => { await s.pick(); await s.wait(700); s.back(); await s.wait(1000); s.aiPhoto.answer(answer); await s.wait(900); assert.deepEqual([toast(s), s.mine().length, s.read.pics[0].gone], [line, 0, 1]); }, { aiPhoto: slow(), txs });
  }
});

test('答案很快就到、还没到 0.9 秒就关页：照样说为什么没记', (t) => page(t, async (s) => {
  await s.pick(); await s.wait(700);
  s.aiPhoto.answer(nope('many')); await flush();
  s.back(); await s.wait(900);
  assert.equal(toast(s), '刚才那张有好几笔，没有记');
}, { aiPhoto: slow() }));

test('走开以后存不进：说没记成；还没按［可以］就关：图丢掉，什么都没送、没有提示条', async (t) => {
  await page(t, async (s) => {
    await s.pick(); await s.wait(700); s.back(); await s.wait(1000);
    s.store.saveTransactions = async () => { throw new Error('QuotaExceededError'); };
    s.aiPhoto.answer(shot()); await s.wait(900);
    assert.equal(toast(s), '刚才那张没记成，打开 AI 记账再传一次');
  }, { aiPhoto: slow() });
  await page(t, async (s) => {
    await s.pick(); s.back(); await s.wait(30000);
    assert.deepEqual([s.read.pics[0].gone, s.read.pics[0].made, s.aiPhoto.asked.length, s.q('.toast').length], [1, 0, 0, 0]);
  }, { aiPhoto: fakeAi(null) });
});

test('关掉这一页：看完的图都丢掉（网址还掉）；没看完的等答案回来才丢', (t) => page(t, async (s) => {
  await s.shoot();
  await s.pick();
  await s.wait(700);
  s.back();
  assert.deepEqual(s.read.pics.map((p) => p.gone), [1, 0]);
  s.tick(24000); await flush();
  assert.deepEqual(s.read.pics.map((p) => p.gone), [1, 1]);
}, { aiPhoto: fakeAi(true, [shot(), () => new Promise(() => {})]) }));

// ---------------- 跨年（一月份传十二月的单据） ----------------
test('卡上的日子：前后 60 天内不写年份，店名才不会被挤掉；今天、昨天照旧；更久又不同年才写年份', () => {
  const on = (date) => dayShort(date, '2027-01-02');
  assert.deepEqual(['2027-01-02', '2027-01-01', '2026-12-31', '2026-11-03'].map(on), ['今天', '昨天', '12 月 31 日', '11 月 3 日']);
  assert.deepEqual(['2026-11-02', '2026-01-02'].map(on), ['2026 年 11 月 2 日', '2026 年 1 月 2 日']);
  assert.equal(dayShort('2026-12-31', '2027-01-01'), '昨天', '元旦那天的昨天');
  assert.deepEqual(['2027-02-22', '2027-02-23', '2027-12-24'].map((d) => dayShort(d, TODAY)), ['2 月 22 日', '2027 年 2 月 23 日', '2027 年 12 月 24 日'], '改到以后的日子：远的要写年份');
  assert.equal(dayShort('2026-08-03', '2026-12-31'), '8 月 3 日', '同一年不写');
});

test('记好了那张卡、读屏都不写近的年份：改到下个月（隔年）的日子，写「1 月 5 日」', (t) => page(t, async (s) => {
  await s.shoot();
  const [r] = s.mine();
  said();
  await s.store.saveTransaction({ id: r.id, kind: r.kind, amountMinor: r.amount_minor, categoryId: r.category_id, occurredOn: '2027-01-05', note: r.note });
  await flush();
  assert.deepEqual(s.rows(), [['购物', 'Pasar Mini Contoh · 1 月 5 日', '−RM 47.30']]);
  assert.match(s.one('.aip-row').getAttribute('aria-label'), /，1 月 5 日，改分类$/);
}, { aiPhoto: photo(shot()) }));
