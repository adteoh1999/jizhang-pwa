// Pocket 分摊（v6.1）在里面那一页的样子：那颗、该付、谁补给谁的卡、给了、改回、别人之间的。资料一律假名字。算法在 pocket-split*.test.js，面板在 pocket-split-sheet.test.js。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { depth, popLayer } from '../js/ui/nav.js';
import { setHiddenAll } from '../js/ui/hidden-sync.js';
import { fire } from './helpers/fake-dom.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { P1, member, own, flush } from './helpers/pocket-ui.js';
import { OK, got, guest, page, two } from './helpers/pocket-page.js';

const E = (...nos) => Object.fromEntries(nos.map((no) => [no, 1]));
const row = (w, o = {}) => ({ from: null, mode: Object.values(w).every((n) => n === 1) ? 'even' : 'own', w, ...o });
const G = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const given = (n, from, to, v, day = '2026-12-22', at = `${day}T04:00:00+00:00`) => ({ id: G(n), from, to, v, day, at });
/** 我（甲）花了 22.50、小明 45.00：平分的话我要补 11.25。 */
const split = (o = {}) => two({ splits: [row(E(1, 2))], given: [], ...o });
const show = (first, o = {}) => ({ first, rows: [got({ pocket: first, rows: [] })], ...o });
const month = { from: null, mode: 'month', starts: null, ends: null, limit_minor: 100000 };
const custom = (starts, ends) => ({ from: starts, mode: 'custom', starts, ends, limit_minor: 100000 });
/** 按月：小明 11 月 RM 40、12 月 RM 45；我 12 月 RM 22.50。 */
const monthly = (o = {}) => split({ rules: [month], members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 8500, by: { '2026-11': 4000, '2026-12': 4500 } })], ...o });
const three = (o = {}) => split({
  splits: [row(E(1, 2, 3))],
  members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 5250 }), member(3, { name: 'May', spent: 6000 })], ...o,
});

/** 卡：每张的字＋金额，给过的后面加「✓」。 */
const cards = (p) => p.el().querySelectorAll('.pk-owe > li').filter((li) => li.querySelector('.pk-give')).map((li) => `${li.querySelectorAll('.pk-give p > *').map((e) => p.dom.textOf(e)).join('|')}${li.querySelector('.pk-stamp') ? '✓' : ''}`);
const between = (p) => p.el().querySelectorAll('.pk-between li').map((li) => p.dom.textOf(li.querySelector('p')) + p.dom.textOf(li.querySelector('b')));
const dues = (p) => p.el().querySelectorAll('.pkw-due').map((e) => p.dom.textOf(e));
const ticks = (p) => p.el().querySelectorAll('.pkw-tick').map((e) => (e.hidden ? null : e.style.transform));
const pill = (p) => p.el().querySelectorAll('.pk-split').filter((e) => p.dom.visible(e)).map((e) => [p.dom.textOf(e), e.getAttribute('aria-label')]);
const off = (e) => e.getAttribute('aria-disabled') === 'true';
/** 记下谁动了什么：[class 或标签, 第一格]。 */
function watchMoves(dom, log) {
  const mk = dom.doc.createElement;
  dom.doc.createElement = (tag) => {
    const e = mk(tag);
    e.animate = (k, o) => { log.push([e, k, o]); return { cancel() {}, finished: Promise.resolve() }; };
    return e;
  };
}
const moved = (log, cls) => log.filter(([e]) => e.classList.contains(cls));

// ---------- 那一颗 ----------
test('⇄ 那颗：建的人一直有（没设写「分摊」），设好写比例、我的在前面；别人设好了才有；里面只剩我一个就没有', async (t) => {
  const see = (first, want) => page(t, show(first), async (p) => { await flush(); assert.deepEqual(pill(p), want); });
  await see(two(), [['分摊', '设怎么分']]);
  await see(split(), [['50 / 50', '怎么分，现在是 50 / 50']]);
  await see(split({ splits: [row({ 1: 70, 2: 30 })] }), [['70 / 30', '怎么分，现在是 70 / 30']]);
  await see(split({ splits: [row({ 1: 70, 2: 30 }), row({}, { from: '2026-01-01', mode: 'off' })] }), [['分摊', '设怎么分']]);
  await see(guest(), []);
  await see(guest({ splits: [row({ 1: 70, 2: 30 })], given: [] }), [['30 / 70', '怎么分，现在是 30 / 70']]);
  await see(three(), [['平分', '怎么分，现在是平分']]);
  await see(three({ splits: [row({ 1: 40, 2: 30, 3: 30 })] }), [['按比例', '怎么分，现在是按比例']]);
  await see(split({ members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { spent: 4500, name: '小明', left: true })], splits: [row(E(1))] }), []);
});

test('有人还没算进来：建的人那颗变柠檬色「重新设」，别人照旧写比例；他那一列写「还没算进来」、没有那一格', async (t) => {
  const first = three({ splits: [row({ 1: 70, 2: 30 })] });
  await page(t, show(first), async (p) => {
    await flush();
    assert.deepEqual(pill(p), [['重新设', '怎么分，有人还没算进来，重新设']]);
    assert.ok(p.one('.pk-split').classList.contains('is-new'));
    assert.deepEqual(dues(p), ['该付 52.50', '还没算进来', '该付 22.50']);
    assert.deepEqual(ticks(p).map((x) => x === null), [false, true, false]);
  });
  const seen = three({ owner: false, splits: [row({ 1: 70, 2: 30 })], members: [member(1, { name: '小明', spent: 100 }), member(2, { me: true, owner: false, spent: null, name: '甲' }), member(3, { name: 'May', spent: 6000 })] });
  await page(t, show(seen), async (p) => { await flush(); assert.deepEqual(pill(p), [['30 / 70', '怎么分，现在是 30 / 70']]); assert.equal(p.one('.pk-split').classList.contains('is-new'), false); });
});

// ---------- 该付、那一格、卡 ----------
test('没设分摊：没有该付、没有那一格、没有卡，跟以前一样', async (t) => {
  await page(t, show(two()), async (p) => {
    await flush();
    assert.deepEqual([p.who(), dues(p), ticks(p), cards(p)], [['我RM 22.50', '小明RM 45.00'], [], [null, null], []]);
    assert.equal(p.el().querySelector('.pk-owe').hidden, true);
    assert.equal(p.el().querySelectorAll('.pkw-a')[0].hasAttribute('data-w'), false);
  });
});

test('设好了：每个人多一行该付、横条上一格标在「该付 ÷ 一共」；下面一张卡写谁要补给谁；金额栏一样宽，横条才一样长', async (t) => {
  const first = split({ limit_minor: 200000, members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { spent: 350000, name: '小明' })] });
  await page(t, show(first, { txs: [own(1, { amount_minor: 85000 })] }), async (p) => {
    await flush();
    assert.deepEqual(p.who(), ['我RM 850.00该付 2,175.00', '小明RM 3,500.00该付 2,175.00']);
    assert.deepEqual(ticks(p), ['translateX(50%)', 'translateX(50%)']);
    assert.deepEqual(cards(p), ['你要补给小明|RM 1,325.00']);
    assert.deepEqual(p.el().querySelectorAll('.pkw-a').map((e) => e.getAttribute('data-w')), ['RM 3,500.00', 'RM 3,500.00']);
    const li = p.one('.pk-owe > li');
    assert.equal(p.one('.pk-owe').getAttribute('aria-label'), '谁补给谁');
    assert.deepEqual(li.querySelectorAll('.pk-av').map((e) => p.dom.textOf(e)), ['我', '明'], '付的人在左、收的人在右');
    assert.equal(p.one('.pk-give-btn').getAttribute('aria-label'), '给了，你要补给小明 RM 1,325.00');
  });
});

test('给过、不差了：写「付清了」；卡变成印章（按一下改回）', async (t) => {
  await page(t, show(split({ given: [given(1, 1, 2, 1125)] })), async (p) => {
    await flush();
    assert.deepEqual([dues(p), cards(p)], [['付清了', '付清了'], ['你补给小明了 · 12 月 22 日|RM 11.25✓']]);
    assert.ok(p.el().querySelectorAll('.pkw-due').every((e) => e.classList.contains('is-clear')));
    assert.equal(p.one('.pk-stamp').getAttribute('aria-label'), '结清了，按一下改回还没给');
    assert.equal(p.dom.textOf(p.one('.pk-stamp')), '结清');
  });
});

test('眼睛关着：写「该付 ••••」、没有那一格、卡全部收起来（付清了也不写）；打开又都在', async (t) => {
  await page(t, show(split({ given: [given(1, 1, 2, 1125)] }), { hidden: true }), async (p) => {
    await flush();
    assert.deepEqual([dues(p), ticks(p), cards(p), p.el().querySelector('.pk-owe').hidden], [['该付 ••••已隐藏', '该付 ••••已隐藏'], [null, null], [], true]);
    assert.deepEqual(pill(p).map((x) => x[0]), ['50 / 50']);
    setHiddenAll(null, false);
    assert.deepEqual([dues(p), ticks(p), cards(p).length], [['付清了', '付清了'], ['translateX(50%)', 'translateX(50%)'], 1]);
    setHiddenAll(null, true);
    assert.deepEqual([ticks(p), cards(p)], [[null, null], []]);
    setHiddenAll(null, false);
  });
});

test('这一期还没有账：没有该付、没有卡', async (t) => {
  await page(t, show(split({ members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { spent: 0, name: '小明' })] }), { txs: [] }), async (p) => {
    await flush();
    assert.deepEqual([dues(p), ticks(p), cards(p), pill(p)[0][0]], [[], [null, null], [], '50 / 50']);
  });
});

test('三个人以上：跟我有关的才是大卡，别人之间的合成一张小的、没有按钮', async (t) => {
  // 一共 135：各 45；我 22.50 差 22.50，小明 52.50 多 7.50，May 60 多 15
  const first = three({ given: [given(1, 3, 2, 500)] });
  await page(t, show(first), async (p) => {
    await flush();
    assert.deepEqual(cards(p), ['你要补给 May|RM 20.00', '你要补给小明|RM 2.50']);
    assert.deepEqual(between(p), ['May 补给小明了RM 5.00']);
    assert.deepEqual([p.el().querySelectorAll('.pk-between button').length, p.el().querySelectorAll('.pk-give-btn').length], [0, 2]);
    assert.ok(p.one('.pk-between li').classList.contains('is-done'));
  });
});

// ---------- 给了 ----------
test('给了：按钮马上变浅、送出我看到的样子；硬币到了才盖章，付清了也一起换；念一声、焦点到印章', async (t) => {
  const first = split();
  const after = split({ given: [given(1, 1, 2, 1125)] });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: after, rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    const b = p.one('.pk-give-btn');
    b.focus();
    p.click('.pk-give-btn');
    assert.ok(off(b), '一按就变浅');
    assert.ok(p.one('.pk-coin').classList.contains('is-go'));
    p.click('.pk-give-btn'); // 连按：只算一次
    await flush();
    const [action, args] = p.sent.find((x) => x[0] === 'give');
    assert.deepEqual([action, args.pocket, args.items.length], ['give', P1, 1]);
    const { id, ...item } = args.items[0];
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(item, { key: 'all', from: 1, to: 2, v: 1125, seen: [], split: row(E(1, 2)) });
    assert.deepEqual([cards(p), dues(p)], [['你要补给小明|RM 11.25'], ['该付 33.75', '该付 33.75']], '服务器说好了，硬币还在飞：先不换');
    p.tick(429); await flush();
    assert.equal(cards(p)[0].includes('✓'), false);
    p.tick(1); await flush();
    assert.deepEqual([cards(p), dues(p)], [['你补给小明了 · 12 月 22 日|RM 11.25✓'], ['付清了', '付清了']]);
    assert.equal(p.dom.doc.activeElement, p.one('.pk-stamp'));
    assert.equal(p.say(), '你补给小明了');
    assert.equal(p.sent.filter((x) => x[0] === 'give').length, 1);
    assert.equal(p.alert(), '');
  });
});

test('给了：服务器慢，硬币到了还没好 → 卡不变、其他「给了」和印章也先不能按；好了才盖章', async (t) => {
  let done;
  const first = three();
  const after = three({ given: [given(1, 1, 3, 1500)] });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: after, rows: [] })], acts: [() => new Promise((r) => { done = () => r(OK); })] }), async (p) => {
    await flush();
    assert.deepEqual(cards(p), ['你要补给 May|RM 15.00', '你要补给小明|RM 7.50']);
    const [a, b] = p.el().querySelectorAll('.pk-give-btn');
    fire(a, 'click');
    assert.deepEqual([off(a), off(b)], [true, false]);
    p.tick(430); await flush();
    assert.deepEqual([cards(p).length, off(a), off(b)], [2, true, true]);
    fire(b, 'click'); await flush();
    assert.equal(p.sent.filter((x) => x[0] === 'give').length, 1);
    done(); await flush();
    assert.deepEqual(cards(p), ['你要补给小明|RM 7.50', '你补给 May 了 · 12 月 22 日|RM 15.00✓']);
    assert.equal(off(p.one('.pk-give-btn')), false, '又可以按了');
  });
});

test('给了没成功：回到原样，说「没记上」和原因；别人刚改过 → 请他看新的数字', async (t) => {
  const first = split();
  const see = (acts, rows, want, o = {}) => page(t, show(first, { rows: [got({ pocket: first, rows: [] }), ...rows], acts, ...o }), async (p) => {
    await flush();
    p.click('.pk-give-btn'); await flush();
    p.tick(430); await flush();
    assert.equal(p.alert(), want.alert);
    assert.deepEqual(cards(p), want.cards);
    assert.equal(off(p.el().querySelector('.pk-give-btn')), false);
    assert.equal(p.el().querySelector('.pk-coin').classList.contains('is-go'), false);
  });
  await see(['net'], ['net'], { alert: '没记上连不上，等一下再试好', cards: ['你要补给小明|RM 11.25'] });
  await see(['error'], [], { alert: '没记上没成功，等一下再试好', cards: ['你要补给小明|RM 11.25'] });
  const now = split({ splits: [row({ 1: 70, 2: 30 })] });
  await see(['changed'], [got({ pocket: now, rows: [] })], { alert: '没记上刚有人改过，看一下新的数字再按。好', cards: ['你要补给小明|RM 24.75'] });
});

test('给了：没收到回应、或对方同时按了，看到的已经给了 → 照样盖章，不说没成功', async (t) => {
  const first = split();
  for (const reason of ['net', 'changed']) {
    await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: split({ given: [given(7, 1, 2, 1125)] }), rows: [] })], acts: [reason] }), async (p) => {
      await flush();
      p.click('.pk-give-btn'); await flush(); p.tick(430); await flush();
      assert.deepEqual([p.alert(), cards(p)], ['', ['你补给小明了 · 12 月 22 日|RM 11.25✓']], reason);
    });
  }
  // 看到的是另一个数、另一个方向：不是同一件事，照样说没记上
  for (const g of [given(7, 1, 2, 1000), given(7, 2, 1, 1125)]) {
    await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: split({ given: [g] }), rows: [] })], acts: ['changed'] }), async (p) => {
      await flush();
      p.click('.pk-give-btn'); await flush(); p.tick(430); await flush();
      assert.match(p.alert(), /^没记上/);
    });
  }
});

test('给了：服务器记下了、却拿不到新的样子 → 说一声连上网络就看得到，不会像没按过', async (t) => {
  const first = split();
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), 'net'], acts: [OK] }), async (p) => {
    await flush();
    p.click('.pk-give-btn'); await flush(); p.tick(430); await flush();
    assert.deepEqual([p.alert(), p.text('.toast-message')], ['', '记下了，连上网络就看得到']);
  });
});

test('给了：有还没传的账先传；传不上去也照样送', async (t) => {
  for (const ok of [true, false]) {
    const first = split();
    const syncNow = async (store) => { if (ok) for (const x of store.transactions()) await store.applyPushAck?.(x.id); };
    await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: first, rows: [] })], acts: [OK], txs: [own(1, { amount_minor: 2250, dirty: 1 })], syncNow }), async (p) => {
      await flush();
      p.click('.pk-give-btn'); await flush(); p.tick(430); await flush();
      const order = p.sent.map((x) => x[0]).filter((x) => x === 'sync' || x === 'give');
      assert.deepEqual(order, ['sync', 'give']);
    });
  }
});

test('改回：按印章不用先问，提示条写「改回还没给」，卡回来；没成功说原因', async (t) => {
  const first = split({ given: [given(1, 1, 2, 1125)] });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: split(), rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    p.click('.pk-stamp'); await flush();
    assert.deepEqual(p.sent.filter((x) => x[0] === 'ungive'), [['ungive', { pocket: P1, ids: [G(1)] }]]);
    assert.deepEqual([cards(p), p.text('.toast-message'), p.alert()], [['你要补给小明|RM 11.25'], '改回还没给', '']);
    assert.ok(p.el().contains(p.dom.doc.querySelector('.toast')), '提示条在这一页里面');
  });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), 'net'], acts: ['net'] }), async (p) => {
    await flush();
    p.click('.pk-stamp'); await flush();
    assert.deepEqual([cards(p).length, p.alert(), off(p.el().querySelector('.pk-stamp'))], [1, '没改回连不上，等一下再试好', false]);
  });
});

test('以前没给的：现在这一期最上面一张；按了每一期各记一笔；盖了章留着，翻到那一期也看得到', async (t) => {
  // 11 月小明 40、我 0 → 我补 20；12 月各 33.75 → 我补 11.25
  const first = monthly();
  const done = monthly({ given: [given(1, 1, 2, 2000, '2026-11-30', '2026-12-22T09:00:00+00:00')] });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: done, rows: [] }), got({ pocket: done, rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    assert.deepEqual(cards(p), ['11 月，你要补给小明|RM 20.00', '你要补给小明|RM 11.25']);
    fire(p.el().querySelectorAll('.pk-give-btn')[0], 'click'); await flush(); p.tick(430); await flush();
    const { items } = p.sent.find((x) => x[0] === 'give')[1];
    assert.deepEqual(items.map(({ id, ...x }) => x), [{ key: '2026-11', from: 1, to: 2, v: 2000, seen: [], split: row(E(1, 2)) }]);
    assert.deepEqual(cards(p), ['11 月，你补给小明了 · 12 月 22 日|RM 20.00✓', '你要补给小明|RM 11.25']);
    p.click('[aria-label="上一期"]'); await flush();
    assert.deepEqual([cards(p), dues(p)], [['你补给小明了 · 12 月 22 日|RM 20.00✓'], ['付清了', '付清了']]);
  });
  await page(t, show(done), async (p) => { await flush(); assert.deepEqual(cards(p), ['你要补给小明|RM 11.25'], '下次进来就没有'); });
});

test('账删光了，债还在：那一期翻得到', async (t) => {
  const first = monthly({ members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 4500, by: { '2026-12': 4500 } })], given: [given(1, 1, 2, 2000, '2026-11-30')] });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: first, rows: [] })] }), async (p) => {
    await flush();
    assert.deepEqual(cards(p), ['11 月，小明要补给你|RM 20.00', '你要补给小明|RM 11.25']);
    p.click('[aria-label="上一期"]'); await flush();
    assert.equal(p.text('.month-switch-title'), '2026 年 11 月');
  });
});

test('卡不会自己不见：这次打开看过的印章都留着，离开再进来才收成最近那张', async (t) => {
  const g1 = given(1, 1, 2, 500);
  const first = split({ given: [g1] });
  const after = split({ given: [g1, given(2, 1, 2, 625, '2026-12-22', '2026-12-22T05:00:00+00:00')] });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: after, rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    assert.deepEqual(cards(p), ['你要补给小明|RM 6.25', '你补给小明了 · 12 月 22 日|RM 5.00✓']);
    p.click('.pk-give-btn'); await flush(); p.tick(430); await flush();
    assert.deepEqual(cards(p), ['你补给小明了 · 12 月 22 日 · 第 2 次|RM 6.25✓', '你补给小明了 · 12 月 22 日|RM 5.00✓']);
  });
  await page(t, show(after), async (p) => { await flush(); assert.deepEqual(cards(p).length, 1); });
});

// ---------- 动 ----------
test('动：打开、翻期、开眼睛都直接画好；新的一张弹进来、下面的一起滑；只是数字变了不重来', async (t) => {
  const log = [];
  const first = monthly({ splits: [] });
  const a = monthly({ splits: [row(E(1, 2), { from: '2026-12-01' })] });
  const b = monthly({ splits: [row({ 1: 70, 2: 30 }, { from: '2026-12-01' })] });
  await page(t, show(first, { stage: (dom) => watchMoves(dom, log), rows: [got({ pocket: first, rows: [] }), got({ pocket: a, rows: [] }), got({ pocket: b, rows: [] }), got({ pocket: b, rows: [] }), got({ pocket: b, rows: [] })] }), async (p) => {
    await flush();
    // 假的位置：明细那一段在卡的下面，一张卡 82
    const low = p.el().querySelectorAll('.pk-sec')[1];
    low.getBoundingClientRect = () => ({ top: 400 + p.el().querySelectorAll('.pk-owe > li').length * 82 });
    log.length = 0;
    await p.wait(30_000); // 有人设好了
    assert.equal(cards(p).length, 1);
    const li = p.one('.pk-owe > li');
    const pop = log.filter(([e]) => e === li);
    assert.deepEqual(pop.map(([, k, o]) => [k[0], o.duration]), [[{ opacity: 0, transform: 'translateY(-10px) scale(0.96)' }, 500]]);
    assert.deepEqual(log.filter(([e]) => e === low).map(([, k, o]) => [k[0].transform, o.duration]), [['translateY(-82px)', 320]]);
    log.length = 0;
    await p.wait(30_000); // 比例改了：同一张卡，数字变
    assert.deepEqual([cards(p), p.one('.pk-owe > li') === li, log.filter(([e]) => e === li || e === low)], [['你要补给小明|RM 24.75'], true, []]);
    assert.deepEqual(moved(log, 'pkw-tick').map(([, k, o]) => [k[0].transform, k[1].transform, o.duration]).slice(0, 1), [['translateX(50%)', 'translateX(70%)', 600]]);
    log.length = 0;
    p.click('[aria-label="上一期"]'); await flush();
    p.click('[aria-label="下一期"]'); await flush();
    setHiddenAll(null, true); setHiddenAll(null, false);
    assert.deepEqual(log.filter(([e]) => e.parent?.classList.contains('pk-owe') || e === low), []);
  });
});

test('盖章：我按的、别人按的都盖一次（别人按的没有硬币）；打开时就给过的不动', async (t) => {
  const log = [];
  const first = split();
  const after = split({ given: [given(1, 1, 2, 1125)] });
  await page(t, show(first, { stage: (dom) => watchMoves(dom, log), rows: [got({ pocket: first, rows: [] }), got({ pocket: after, rows: [] })] }), async (p) => {
    await flush();
    log.length = 0;
    await p.wait(30_000);
    assert.equal(cards(p)[0].includes('✓'), true);
    assert.deepEqual([moved(log, 'pk-stamp').map((x) => x[2].duration), moved(log, 'pk-give').map((x) => [x[2].duration, x[2].delay]), p.el().querySelector('.pk-coin')], [[340], [[420, 120]], null]);
  });
  log.length = 0;
  await page(t, show(after, { stage: (dom) => watchMoves(dom, log) }), async (p) => {
    await flush();
    assert.deepEqual([cards(p).length, moved(log, 'pk-stamp'), moved(log, 'pk-give')], [1, [], []]);
  });
});

test('减少动态效果：硬币不飞、不等，服务器说好就直接换', async (t) => {
  const keep = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: true });
  const log = [];
  try {
    const first = split();
    await page(t, show(first, { stage: (dom) => watchMoves(dom, log), rows: [got({ pocket: first, rows: [] }), got({ pocket: split({ given: [given(1, 1, 2, 1125)] }), rows: [] })], acts: [OK] }), async (p) => {
      await flush();
      log.length = 0;
      p.click('.pk-give-btn'); await flush(); p.tick(0); await flush();
      assert.deepEqual([cards(p)[0].includes('✓'), log], [true, []]);
    });
  } finally {
    if (keep) globalThis.matchMedia = keep; else delete globalThis.matchMedia;
  }
});

test('上面有面板时先不换卡：关掉才弹进来（不然在面板后面偷偷弹完）；硬币飞的时候关眼睛，卡马上收起来', async (t) => {
  const first = two({ splits: [], given: [] });
  await page(t, show(first), async (p) => {
    await flush();
    await p.menu('成员');
    assert.equal(depth(), 2);
    await p.store.savePockets({ list: [split()] }, { owner: 'u-A' });
    await flush();
    assert.deepEqual(cards(p), []);
    popLayer(); await flush();
    assert.deepEqual(cards(p), ['你要补给小明|RM 11.25']);
  });
  const a = split();
  await page(t, show(a, { rows: [got({ pocket: a, rows: [] }), got({ pocket: split({ given: [given(1, 1, 2, 1125)] }), rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    p.click('.pk-give-btn');
    setHiddenAll(null, true);
    assert.deepEqual([cards(p), dues(p)[0]], [[], '该付 ••••已隐藏']);
    setHiddenAll(null, false);
    assert.equal(cards(p).length, 1);
    await flush(); p.tick(430); await flush();
    assert.equal(cards(p)[0].includes('✓'), true);
  });
});

// ---------- 退出、移出、删掉 ----------
test('还没结清就退出、移出、删掉：确认那句多说一句；结清了、眼睛关着照规矩', async (t) => {
  const ask = async (p, label) => { await p.menu(label); const s = p.live('.action-sheet .sheet-message').map((e) => p.dom.textOf(e)).join(''); await p.choose('取消'); return s; };
  const mine = guest({ splits: [row(E(1, 2))], given: [] });
  await page(t, show(mine), async (p) => { await flush(); assert.equal(await ask(p, '退出这个 Pocket'), '你放进来的账会留在里面，自己的账也都还在。你还要补给小明 RM 11.25，退出以后就不算了。'); });
  await page(t, show(mine, { hidden: true }), async (p) => { await flush(); assert.equal(await ask(p, '退出这个 Pocket'), '你放进来的账会留在里面，自己的账也都还在。你还要补给小明 RM ••••，退出以后就不算了。'); });
  await page(t, show(guest()), async (p) => { await flush(); assert.equal(await ask(p, '退出这个 Pocket'), '你放进来的账会留在里面，自己的账也都还在。'); });
  await page(t, show(split()), async (p) => { await flush(); assert.equal(await ask(p, '删掉这个 Pocket'), '大家都会看不到它，不能复原。每个人自己记的账都还在。'); });
  await page(t, show(split({ given: [given(1, 1, 2, 1125)] })), async (p) => { await flush(); assert.equal(await ask(p, '删掉这个 Pocket'), '大家都会看不到它，不能复原。每个人自己记的账都还在。补过的记录也会不见。'); });
  for (const [first, want] of [[split(), '之前放进来的账会留着，现在的邀请码会作废。小明的分摊还没结清，移出以后由剩下的人分。'], [two(), '之前放进来的账会留着，现在的邀请码会作废。']]) {
    await page(t, show(first), async (p) => {
      await flush();
      await p.menu('成员');
      p.click('.use-remove'); await flush();
      assert.equal(p.live('.action-sheet .sheet-message').map((e) => p.dom.textOf(e)).join(''), want);
      await p.choose('取消');
    });
  }
});

// ---------- 样式 ----------
test('样式：只动 transform、opacity；硬币、印章的数字照设计；增加对比度有线；减少动态不动', () => {
  const at = (sel) => blockAfter(css, `\n${sel} {`);
  assert.match(at('.pk-give'), /min-height: 74px;[\s\S]*border-radius: 26px;/);
  assert.match(at('.pk-stamp'), /width: 66px;[\s\S]*transform: rotate\(-12deg\);/);
  assert.match(at('.pkw-tick > i'), /width: 4px;\s*height: 16px;\s*border-radius: 2px;/);
  assert.match(at('.pkw-a[data-w]::before'), /content: attr\(data-w\);[\s\S]*visibility: hidden;/);
  assert.match(at('.pk-owe'), /margin: 12px 0 39px;/, '有卡时到「明细」要比平常宽（照样稿量过：标题在卡下面 40）');
  assert.match(css, /\.pk-coin\.is-go \{ animation: pk-coin 0\.43s cubic-bezier\(0\.45, 0\.05, 0\.4, 1\) both; \}/);
  for (const name of ['pk-coin', 'pk-coin-s']) {
    const k = blockAfter(css, `@keyframes ${name} {`);
    assert.ok(k.length > 40, name);
    assert.deepEqual([...k.matchAll(/([a-z-]+):/g)].map((m) => m[1]).filter((x) => x !== 'opacity' && x !== 'transform'), [], name);
  }
  assert.match(css, /\n\s*\.pk-split, \.pk-give, \.pk-between, \.pks-sum \{ box-shadow: 0 0 0 1px var\(--ink-2\); \}/);
  for (const sel of ['.pk-give > p > span', '.pk-between p']) assert.match(blockAfter(css, `\n${sel} {`), /text-wrap: balance/, '名字长要换行时，最后不要只剩一个字');
});
