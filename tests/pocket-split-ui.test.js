// Pocket 分摊（v6.1）在里面那一页的样子：那颗、该付、谁补给谁的卡、给了、改回、别人之间的。资料一律假名字。算法在 pocket-split*.test.js，面板在 pocket-split-sheet.test.js。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { depth, popLayer } from '../js/ui/nav.js';
import { setHiddenAll } from '../js/ui/hidden-sync.js';
import { fire } from './helpers/fake-dom.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { A, P1, member, own, flush } from './helpers/pocket-ui.js';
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
  for (const make of ['createElement', 'createElementNS']) {
    const mk = dom.doc[make];
    dom.doc[make] = (...a) => {
      const e = mk(...a);
      e.animate = (k, o) => { log.push([e, k, o, e.parent]); return { cancel() {}, finished: Promise.resolve() }; };
      return e;
    };
  }
}
const moved = (log, cls) => log.filter(([e]) => e.classList.contains(cls));
/** 假的位置：第几张卡就在 100 ＋ 82 × 第几；下面那一段接着。 */
function stack(dom) {
  const mk = dom.doc.createElement;
  dom.doc.createElement = (tag) => {
    const e = mk(tag);
    const i = () => (e.parent?.classList?.contains('pk-owe') ? e.parent.children.indexOf(e) : e.parent?.children.find((x) => x.classList?.contains('pk-owe'))?.children.length ?? 0);
    e.getBoundingClientRect = () => ({ top: 100 + i() * 82 });
    return e;
  };
}
/** 滑了哪几张：[那张的字, 从哪里]。 */
const slid = (p, log) => log.filter(([e, k]) => e.parent?.classList?.contains('pk-owe') && /^translateY\(-?\d+px\)$/.test(k[0].transform)).map(([e, k]) => [p.dom.textOf(e.querySelector('.pk-give p > span')), k[0].transform]);
const FACES = '.pk-owe .pk-av';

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
    assert.equal(p.one('.pk-stamp').getAttribute('aria-label'), '结清了，你补给小明了 · 12 月 22 日，按一下改回还没给', '有好几张时，听得出是哪一张');
    assert.equal(p.dom.textOf(p.one('.pk-stamp')), '结清');
  });
});

test('眼睛关着：写「该付 ••••」、没有那一格、卡全部收起来（付清了也不写）；打开又都在', async (t) => {
  await page(t, show(split({ given: [given(1, 1, 2, 1125)] }), { hidden: true }), async (p) => {
    await flush();
    assert.deepEqual([dues(p), ticks(p), cards(p), p.el().querySelector('.pk-owe').hidden], [['该付 ••••已隐藏', '该付 ••••已隐藏'], [null, null], [], true]);
    assert.deepEqual(p.el().querySelectorAll('.pkw-due').map((e) => e.classList.contains('is-clear')), [false, false], '付清了是绿色的：看颜色也看不出来');
    assert.deepEqual(p.el().querySelectorAll('.pkw-a').map((e) => e.getAttribute('data-w')), [null, null], '留位置的那个金额也不能写进去');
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
    assert.equal(p.el().querySelectorAll('.pk-coin').length, 0, '平常没有硬币');
    p.click('.pk-give-btn');
    assert.ok(off(b), '一按就不能再按');
    assert.deepEqual([p.one('.pk-give').classList.contains('is-go'), p.el().querySelectorAll('.pk-coin').length], [true, 1]);
    p.click('.pk-give-btn'); // 连按：只算一次
    await flush();
    const [action, args] = p.sent.find((x) => x[0] === 'give');
    assert.deepEqual([action, args.pocket, args.items.length], ['give', P1, 1]);
    const { id, ...item } = args.items[0];
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(item, { key: 'all', from: 1, to: 2, v: 1125, seen: [], split: row(E(1, 2)) });
    assert.deepEqual([cards(p), dues(p)], [['你要补给小明|RM 11.25'], ['该付 33.75', '该付 33.75']], '服务器说好了，硬币还在飞：先不换');
    p.tick(1179); await flush();
    assert.equal(cards(p)[0].includes('✓'), false);
    p.tick(1); await flush();
    assert.deepEqual([cards(p), dues(p)], [['你补给小明了 · 12 月 22 日|RM 11.25✓'], ['付清了', '付清了']]);
    assert.equal(p.dom.doc.activeElement, p.one('.pk-stamp'));
    assert.equal(p.say(), '你补给小明了');
    assert.equal(p.text('.toast-message'), '', '看得到印章了，不用再说一次');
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
    p.tick(1180); await flush();
    assert.deepEqual([cards(p).length, off(a), off(b)], [2, true, true]);
    assert.deepEqual([p.el().querySelectorAll('.pk-give.is-go').length, p.el().querySelectorAll('.pk-coin').length], [1, 1], '硬币停在右边等');
    fire(b, 'click'); await flush();
    assert.equal(p.sent.filter((x) => x[0] === 'give').length, 1);
    done(); await flush();
    assert.deepEqual(cards(p), ['你要补给小明|RM 7.50', '你补给 May 了 · 12 月 22 日|RM 15.00✓']);
    assert.equal(off(p.one('.pk-give-btn')), false, '又可以按了');
  });
});

test('给了没成功：回到原样，说「没记上」和原因；别人刚改过 → 请他看新的数字', async (t) => {
  const first = split();
  const log = [];
  const see = (acts, rows, want, o = {}) => page(t, show(first, { stage: (dom) => watchMoves(dom, log), rows: [got({ pocket: first, rows: [] }), ...rows], acts, ...o }), async (p) => {
    await flush();
    p.click('.pk-give-btn'); await flush();
    log.length = 0;
    p.tick(1180); await flush();
    assert.equal(p.alert(), want.alert);
    assert.deepEqual(cards(p), want.cards);
    assert.equal(off(p.el().querySelector('.pk-give-btn')), false);
    assert.equal(p.el().querySelectorAll('.pk-give.is-go').length, 0, '头像、箭头、按钮、字都回来');
    if (want.fades) assert.deepEqual([log.filter((x) => x[3]?.classList?.contains('pk-flow')).map((x) => x[1][1].opacity), moved(log, 'pk-coin').map((x) => x[1][1].opacity)], [[1, 1, 1], [0]], '头像、箭头淡回来，硬币淡掉');
    p.tick(200);
    assert.equal(p.el().querySelectorAll('.pk-coin').length, 0, '硬币淡掉就拿走，不留着一直转');
  });
  await see(['net'], ['net'], { alert: '没记上连不上，等一下再试好', cards: ['你要补给小明|RM 11.25'] });
  await see(['error'], [], { fades: true, alert: '没记上没成功，等一下再试好', cards: ['你要补给小明|RM 11.25'] });
  const now = split({ splits: [row({ 1: 70, 2: 30 })] });
  await see(['changed'], [got({ pocket: now, rows: [] })], { alert: '没记上刚有人改过，看一下新的数字再按。好', cards: ['你要补给小明|RM 24.75'] });
});

test('给了：没收到回应、或对方同时按了，看到的已经给了 → 照样盖章，不说没成功', async (t) => {
  const first = split();
  for (const reason of ['net', 'changed']) {
    await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: split({ given: [given(7, 1, 2, 1125)] }), rows: [] })], acts: [reason] }), async (p) => {
      await flush();
      p.click('.pk-give-btn'); await flush(); p.tick(1180); await flush();
      assert.deepEqual([p.alert(), cards(p)], ['', ['你补给小明了 · 12 月 22 日|RM 11.25✓']], reason);
    });
  }
  // 看到的是另一个数、另一个方向：不是同一件事，照样说没记上
  for (const g of [given(7, 1, 2, 1000), given(7, 2, 1, 1125)]) {
    await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: split({ given: [g] }), rows: [] })], acts: ['changed'] }), async (p) => {
      await flush();
      p.click('.pk-give-btn'); await flush(); p.tick(1180); await flush();
      assert.match(p.alert(), /^没记上/);
    });
  }
});

test('给了：服务器记下了、却拿不到新的样子 → 说一声连上网络就看得到，不会像没按过', async (t) => {
  const first = split();
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), 'net'], acts: [OK] }), async (p) => {
    await flush();
    p.click('.pk-give-btn'); await flush(); p.tick(1180); await flush();
    assert.deepEqual([p.alert(), p.text('.toast-message')], ['', '记下了，连上网络就看得到']);
    assert.equal(p.el().querySelectorAll('.pk-give.is-go').length, 0, '还没看到印章：头像、按钮先回来');
    p.tick(200); assert.equal(p.el().querySelectorAll('.pk-coin').length, 0, '硬币收掉');
  });
});

test('给了：有还没传的账先传；传不上去也照样送', async (t) => {
  for (const ok of [true, false]) {
    const first = split();
    const syncNow = async (store) => { if (ok) await store.markUploaded('transactions', store.transactions(), [], { owner: A }); };
    await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: first, rows: [] })], acts: [OK], txs: [own(1, { amount_minor: 2250, dirty: 1 })], syncNow }), async (p) => {
      await flush();
      p.click('.pk-give-btn'); await flush(); p.tick(1180); await flush();
      const order = p.sent.map((x) => x[0]).filter((x) => x === 'sync' || x === 'give');
      assert.deepEqual([order, p.store.transactions().filter((x) => x.dirty).length], [['sync', 'give'], ok ? 0 : 1]);
    });
  }
});

test('改回：按印章不用先问，提示条写「改回还没给」，卡回来；没成功说原因', async (t) => {
  const first = split({ given: [given(1, 1, 2, 1125)] });
  const log = [];
  await page(t, show(first, { stage: (dom) => watchMoves(dom, log), rows: [got({ pocket: first, rows: [] }), got({ pocket: split(), rows: [] })], acts: [OK] }), async (p) => {
    await flush(); log.length = 0;
    p.click('.pk-stamp'); await flush();
    assert.equal(log.filter(([e, k]) => e.contains(p.one('.pk-give-btn')) && k[0].transform === 'translateY(-10px) scale(0.96)').length, 1, '回来的那张弹进来');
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
    fire(p.el().querySelectorAll('.pk-give-btn')[0], 'click'); await flush(); p.tick(1180); await flush();
    const { items } = p.sent.find((x) => x[0] === 'give')[1];
    assert.deepEqual(items.map(({ id, ...x }) => x), [{ key: '2026-11', from: 1, to: 2, v: 2000, seen: [], split: row(E(1, 2)) }]);
    assert.deepEqual(cards(p), ['11 月，你补给小明了 · 12 月 22 日|RM 20.00✓', '你要补给小明|RM 11.25']);
    p.click('[aria-label="上一期"]'); await flush();
    assert.deepEqual([cards(p), dues(p)], [['你补给小明了 · 12 月 22 日|RM 20.00✓'], ['付清了', '付清了']]);
  });
  await page(t, show(done), async (p) => { await flush(); assert.deepEqual(cards(p), ['你要补给小明|RM 11.25'], '下次进来就没有'); });
});

test('以前没给的、给过的：「11 月，」和后面那句各一块，放不下先断在逗号后面；名字里的逗号不切；这一期的没有前面那段，不包', async (t) => {
  const named = (first) => ({ ...first, members: first.members.map((m) => (m.no === 2 ? { ...m, name: '小，明' } : m)) });
  const first = named(monthly());
  const done = named(monthly({ given: [given(1, 1, 2, 2000, '2026-11-30', '2026-12-22T09:00:00+00:00'), given(2, 1, 2, 1125)] }));
  const bits = (give) => give.querySelectorAll('p > span > span').map((e) => e.textContent);
  const ghosts = [];
  const stage = (dom) => {
    const mk = dom.doc.createElement;
    dom.doc.createElement = (tag) => {
      const e = mk(tag);
      e.getBoundingClientRect = () => { if (e.classList.contains('pk-stamp') && e.closest('.is-ghost')) ghosts.push(bits(e.closest('.pk-give'))); return { left: 0, top: 0, width: 0, height: 0 }; };
      return e;
    };
  };
  await page(t, show(first, { stage, rows: [got({ pocket: first, rows: [] }), got({ pocket: done, rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    const all = () => p.el().querySelectorAll('.pk-give').map(bits);
    assert.deepEqual(all(), [['11 月，', '你要补给小，明'], []]);
    const btn = p.el().querySelectorAll('.pk-give-btn')[0];
    assert.equal(btn.getAttribute('aria-label'), '给了，11 月，你要补给小，明 RM 20.00', '念的还是整句');
    fire(btn, 'click'); await flush(); p.tick(1180); await flush();
    assert.deepEqual(ghosts, [['11 月，', '你补给小，明了 · 12 月 22 日']], '量位置的那张看不见的，断法要一样');
    assert.deepEqual(all(), [['11 月，', '你补给小，明了 · 12 月 22 日'], []]);
    assert.equal(p.el().querySelectorAll('.pk-stamp')[0].getAttribute('aria-label'), '结清了，11 月，你补给小，明了 · 12 月 22 日，按一下改回还没给');
  });
  assert.match(blockAfter(css, '\n.pk-give > p > span > span {'), /display: inline-block;/);
});

test('退出了的人，名单里还有他：以前那一期他没花过也列出来，看得到他该付多少', async (t) => {
  const first = monthly({
    splits: [row(E(1, 2, 3)), row(E(1, 2), { from: '2026-12-01' })],
    members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 8500, by: { '2026-11': 4000, '2026-12': 4500 } }), member(3, { name: 'May', spent: 0, by: {}, left: true })],
  });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: first, rows: [] })] }), async (p) => {
    await flush();
    assert.equal(p.who().length, 2);
    p.click('[aria-label="上一期"]'); await flush();
    assert.deepEqual(p.who(), ['我RM 0.00该付 13.34', '小明RM 40.00该付 13.33', 'May已退出RM 0.00该付 13.33']);
  });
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
    p.click('.pk-give-btn'); await flush(); p.tick(1180); await flush();
    assert.deepEqual(cards(p), ['你补给小明了 · 12 月 22 日 · 第 2 次|RM 6.25✓', '你补给小明了 · 12 月 22 日|RM 5.00✓']);
  });
  await page(t, show(after), async (p) => { await flush(); assert.deepEqual(cards(p).length, 1); });
});

test('同一对人两张（以前的、这一期的），按这一期那张：盖的是这一张，焦点也到这一张；以前那张还在、不会多一张印章', async (t) => {
  const log = [];
  const first = monthly();
  const after = monthly({ given: [given(1, 1, 2, 1125)] });
  await page(t, show(first, { stage: (dom) => { watchMoves(dom, log); stack(dom); }, rows: [got({ pocket: first, rows: [] }), got({ pocket: after, rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    const [old, now] = p.el().querySelectorAll('.pk-give-btn');
    now.focus();
    fire(now, 'click'); await flush(); log.length = 0; p.tick(1180); await flush();
    assert.deepEqual(cards(p), ['11 月，你要补给小明|RM 20.00', '你补给小明了 · 12 月 22 日|RM 11.25✓']);
    assert.equal(p.dom.doc.activeElement, p.one('.pk-stamp'));
    assert.equal(p.one('.pk-give-btn'), old, '以前那张没有重画');
    assert.deepEqual([slid(p, log), moved(log, 'pk-stamp').length], [[], 1], '原地盖章：不是从以前那张的位置滑过来');
  });
});

test('三个人，按上面那张：印章从它原来的位置滑到下面，另一张往上补', async (t) => {
  const log = [];
  const first = three();
  const after = three({ given: [given(1, 1, 3, 1500)] });
  await page(t, show(first, { stage: (dom) => { watchMoves(dom, log); stack(dom); }, rows: [got({ pocket: first, rows: [] }), got({ pocket: after, rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    fire(p.el().querySelectorAll('.pk-give-btn')[0], 'click'); await flush(); log.length = 0; p.tick(1180); await flush();
    assert.deepEqual(cards(p), ['你要补给小明|RM 7.50', '你补给 May 了 · 12 月 22 日|RM 15.00✓']);
    assert.deepEqual(slid(p, log), [['你要补给小明', 'translateY(82px)'], ['你补给 May 了 · 12 月 22 日', 'translateY(-82px)']]);
  });
  // 按下面那张：原地盖章，不会从上面那个人的位置滑过来
  const low = three({ given: [given(1, 1, 2, 750)] });
  await page(t, show(first, { stage: (dom) => { watchMoves(dom, log); stack(dom); }, rows: [got({ pocket: first, rows: [] }), got({ pocket: low, rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    fire(p.el().querySelectorAll('.pk-give-btn')[1], 'click'); await flush(); log.length = 0; p.tick(1180); await flush();
    assert.deepEqual([cards(p), slid(p, log), moved(log, 'pk-stamp').length], [['你要补给 May|RM 15.00', '你补给小明了 · 12 月 22 日|RM 7.50✓'], [], 1]);
  });
});

test('焦点在第二张的「给了」，每 30 秒那次数字变了：焦点还在第二张，不会跳到第一张（再按就记错人）；那张不见了、反过来变成我要补给他，都到 ⇄ 那颗', async (t) => {
  const who = (may) => three({ rules: [month], members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 0 }), member(3, { name: 'May', spent: may, by: { '2026-12': may } })] });
  const txs = [own(1, { amount_minor: 9000 })];
  const on = (p) => p.dom.doc.activeElement.getAttribute('aria-label');
  await page(t, show(who(0), { txs, rows: [got({ pocket: who(0), rows: [] }), ...[600, 4500, 0, 30000].map((v) => got({ pocket: who(v), rows: [] }))] }), async (p) => {
    await flush();
    const [, b] = p.el().querySelectorAll('.pk-give-btn');
    b.focus();
    assert.equal(on(p), '给了，May 要补给你 RM 30.00');
    await p.wait(30_000);
    assert.equal(on(p), '给了，May 要补给你 RM 26.00');
    await p.wait(30_000);
    assert.deepEqual([cards(p), p.dom.doc.activeElement === p.one('.pk-split')], [['小明要补给你|RM 45.00'], true]);
    await p.wait(30_000);
    p.el().querySelectorAll('.pk-give-btn')[1].focus();
    assert.equal(on(p), '给了，May 要补给你 RM 30.00');
    await p.wait(30_000);
    assert.deepEqual([cards(p), p.dom.doc.activeElement === p.one('.pk-split')], [['你要补给 May|RM 40.00'], true]);
  });
});

test('旁边已经有一张印章时，按着的「给了」盖了章：焦点到刚盖的那张；没盖章就不见了：到 ⇄ 那颗，不到旧的印章（再按就把上一次的改回了）', async (t) => {
  const old = (nov, ...g) => monthly({ members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 0, by: { '2026-10': 3000, '2026-11': nov } })], given: g });
  const [g1, g2] = OLD2;
  const start = [old(0), old(0, g1), old(4000, g1)];
  const steps = (end) => [...start, end].map((x) => got({ pocket: x, rows: [] }));
  const on = (p) => p.dom.doc.activeElement;
  const ready = async (p) => { await flush(); await p.wait(30_000); await p.wait(30_000); const b = p.el().querySelectorAll('.pk-give-btn').find((x) => x.getAttribute('aria-label').startsWith('给了，11 月')); assert.ok(b); b.focus(); await p.wait(30_000); };
  await page(t, show(start[0], { rows: steps(old(4000, g1, g2)) }), async (p) => {
    await ready(p);
    assert.equal(on(p).getAttribute('aria-label'), '结清了，11 月，你补给小明了 · 12 月 22 日，按一下改回还没给');
  });
  await page(t, show(start[0], { rows: steps(old(0, g1)) }), async (p) => {
    await ready(p);
    assert.deepEqual([cards(p)[0], cards(p).some((x) => x.startsWith('11 月')), on(p) === p.one('.pk-split')], ['10 月，你补给小明了 · 12 月 22 日|RM 15.00✓', false, true]);
  });
});

test('以前没给的，先后给了两次：各留一张印章，不会混成一张', async (t) => {
  const old = (by, ...g) => monthly({ members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 0, by: { '2026-12': 4500, ...by } })], given: g });
  const [g1, g2] = OLD2;
  const rows = [old({ '2026-10': 3000 }), old({ '2026-10': 3000 }, g1), old({ '2026-10': 3000, '2026-11': 4000 }, g1), old({ '2026-10': 3000, '2026-11': 4000 }, g1, g2)];
  await page(t, show(rows[0], { rows: rows.map((x) => got({ pocket: x, rows: [] })) }), async (p) => {
    await flush();
    for (let i = 0; i < 3; i += 1) await p.wait(30_000);
    assert.deepEqual(cards(p), ['10 月，你补给小明了 · 12 月 22 日|RM 15.00✓', '11 月，你补给小明了 · 12 月 22 日|RM 20.00✓', '你要补给小明|RM 11.25']);
  });
});

test('以前没给的，别人之间补了：不会变成我的一张印章', async (t) => {
  const who = (o) => monthly({ splits: [row(E(1, 2, 3))], members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 0 }), member(3, { name: 'May', spent: 9000, by: { '2026-11': 9000 } })], ...o });
  const paid = who({ given: [given(1, 2, 3, 3000, '2026-11-30', '2026-12-22T09:00:10+00:00')] });
  await page(t, show(who(), { txs: [], rows: [got({ pocket: who(), rows: [] }), got({ pocket: paid, rows: [] })] }), async (p) => {
    await flush();
    await p.wait(30_000);
    assert.deepEqual(cards(p), ['11 月，你要补给 May|RM 30.00']);
  });
});

test('同一对人两张都盖了章：焦点跟着刚按的那一张', async (t) => {
  const first = monthly();
  const one = monthly({ given: [given(2, 1, 2, 2000, '2026-11-30', '2026-12-22T09:00:00+00:00')] });
  const both = monthly({ given: [...one.given, given(1, 1, 2, 1125)] });
  await page(t, show(first, { rows: [first, one, both].map((x) => got({ pocket: x, rows: [] })), acts: [OK, OK] }), async (p) => {
    await flush();
    for (const [i, want] of [[0, '11 月，你补给小明了'], [0, '你补给小明了']]) {
      const btn = p.el().querySelectorAll('.pk-give-btn')[i];
      btn.focus();
      fire(btn, 'click'); await flush(); p.tick(1180); await flush();
      assert.equal(p.dom.doc.activeElement.getAttribute('aria-label'), `结清了，${want} · 12 月 22 日，按一下改回还没给`);
    }
  });
});

test('硬币还在飞就翻到别期：马上换；翻回来那颗还不能按、硬币不会再飞一次；好了照样盖章', async (t) => {
  const first = monthly();
  const after = monthly({ given: [given(1, 1, 2, 1125)] });
  let now = first;
  const rows = Array.from({ length: 8 }, () => () => got({ pocket: now, rows: [] }));
  await page(t, show(first, { rows, acts: [() => { now = after; return OK; }] }), async (p) => {
    await flush();
    fire(p.el().querySelectorAll('.pk-give-btn')[1], 'click');
    p.click('[aria-label="上一期"]');
    assert.deepEqual(cards(p), ['你要补给小明|RM 20.00']);
    p.click('[aria-label="下一期"]');
    assert.deepEqual(p.el().querySelectorAll('.pk-give-btn').map(off), [false, true]);
    assert.equal(p.el().querySelectorAll('.pk-give.is-go, .pk-coin').length, 0);
    await flush(); p.tick(1180); await flush();
    assert.deepEqual(cards(p), ['11 月，你要补给小明|RM 20.00', '你补给小明了 · 12 月 22 日|RM 11.25✓']);
  });
});

/** 按月，10 月小明 30、11 月小明 40、12 月小明 45，我 12 月 22.50：以前那张是两期合起来的。 */
const twoOld = (o = {}) => monthly({ members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 11500, by: { '2026-10': 3000, '2026-11': 4000, '2026-12': 4500 } })], ...o });
const OLD2 = [given(1, 1, 2, 1500, '2026-10-31', '2026-12-22T09:00:00+00:00'), given(2, 1, 2, 2000, '2026-11-30', '2026-12-22T09:00:00+00:00')];

test('以前那张是两期合起来的：硬币飞的时候翻到那两期、再翻回来 → 还是一整张印章，不会不见、也不会只剩一半', async (t) => {
  const first = twoOld();
  const after = twoOld({ given: OLD2 });
  const rows = [got({ pocket: first, rows: [] }), ...Array.from({ length: 6 }, () => got({ pocket: after, rows: [] }))];
  await page(t, show(first, { rows, acts: [OK] }), async (p) => {
    await flush();
    assert.deepEqual(cards(p), ['10–11 月，你要补给小明|RM 35.00', '你要补给小明|RM 11.25']);
    fire(p.el().querySelectorAll('.pk-give-btn')[0], 'click'); await flush();
    p.click('[aria-label="上一期"]');
    p.click('[aria-label="上一期"]');
    p.click('[aria-label="下一期"]');
    p.click('[aria-label="下一期"]');
    p.tick(1180); await flush();
    assert.deepEqual(cards(p), ['10–11 月，你补给小明了 · 12 月 22 日|RM 35.00✓', '你要补给小明|RM 11.25']);
  });
});

test('以前那张两期合起来的，改回：两期一起；没收到回应、看到还有一期没改回 → 说没改回', async (t) => {
  const first = twoOld();
  const after = twoOld({ given: OLD2 });
  const half = twoOld({ given: OLD2.slice(1) });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: after, rows: [] }), got({ pocket: half, rows: [] })], acts: [OK, 'net'] }), async (p) => {
    await flush();
    fire(p.el().querySelectorAll('.pk-give-btn')[0], 'click'); await flush(); p.tick(1180); await flush();
    assert.equal(cards(p)[0], '10–11 月，你补给小明了 · 12 月 22 日|RM 35.00✓');
    p.click('.pk-stamp'); await flush();
    assert.deepEqual(p.sent.find((x) => x[0] === 'ungive')[1].ids, [G(1), G(2)]);
    assert.match(p.alert(), /^没改回/);
  });
});

test('以前没给的，一次重拿看到两个人各补了：两张印章；两期刚好互抵、没有卡的，对方补了其中一期也不会冒出印章', async (t) => {
  const who = (o) => monthly({ splits: [row(E(1, 2, 3))], members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 0 }), member(3, { name: 'May', spent: 0 })], ...o });
  const txs = [own(1, { amount_minor: 9000, occurred_on: '2026-11-05' })];
  const at = '2026-12-22T09:00:10+00:00';
  const both = who({ given: [given(1, 2, 1, 3000, '2026-11-30', at), given(2, 3, 1, 3000, '2026-11-30', at)] });
  await page(t, show(who(), { txs, rows: [got({ pocket: who(), rows: [] }), got({ pocket: both, rows: [] })] }), async (p) => {
    await flush();
    assert.deepEqual(cards(p), ['11 月，小明要补给你|RM 30.00', '11 月，May 要补给你|RM 30.00']);
    await p.wait(30_000);
    assert.deepEqual(cards(p), ['11 月，小明补给你了 · 12 月 22 日|RM 30.00✓', '11 月，May 补给你了 · 12 月 22 日|RM 30.00✓']);
  });
  // 10 月我要补 15、11 月他要补 15 → 抵掉；12 月我要补 11.25
  const zero = (o) => monthly({ members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 7500, by: { '2026-10': 3000, '2026-12': 4500 } })], ...o });
  const mine = [own(1, { amount_minor: 3000, occurred_on: '2026-11-05' }), own(2, { amount_minor: 2250 })];
  await page(t, show(zero(), { txs: mine, rows: [got({ pocket: zero(), rows: [] }), got({ pocket: zero({ given: [given(1, 2, 1, 1500, '2026-11-30', at)] }), rows: [] })] }), async (p) => {
    await flush();
    assert.deepEqual(cards(p), ['你要补给小明|RM 11.25']);
    await p.wait(30_000);
    assert.deepEqual(cards(p), ['10 月，你要补给小明|RM 15.00', '你要补给小明|RM 11.25']);
  });
});

test('别人之间的：平常一对人只看得到最近那次；这一页开着的时候，看过的不会自己不见', async (t) => {
  const a = three({ given: [given(1, 3, 2, 500), given(2, 3, 2, 100)] });
  const b = three({ given: [given(1, 3, 2, 500), given(2, 3, 2, 100), given(3, 3, 2, 50)] });
  await page(t, show(a, { rows: [got({ pocket: a, rows: [] }), got({ pocket: b, rows: [] })] }), async (p) => {
    await flush();
    assert.deepEqual(between(p), ['May 补给小明了RM 1.00']);
    await p.wait(30_000);
    assert.deepEqual(between(p), ['May 补给小明了RM 1.00', 'May 补给小明了RM 0.50']);
  });
});

// ---------- 重画 ----------
test('每 30 秒重拿一次，一样的不碰：按钮、那颗里面的字还是同一个（按着的时候被换掉，Safari 会当没按）；头像换了才换', async (t) => {
  const first = split();
  const face = split({ members: [first.members[0], { ...first.members[1], slot: 4 }] });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: first, rows: [] }), got({ pocket: face, rows: [] })] }), async (p) => {
    await flush();
    const ul = p.el().querySelector('.pk-owe');
    let put = 0;
    const { insertBefore } = ul;
    ul.insertBefore = (...a) => { put += 1; return insertBefore.apply(ul, a); };
    const see = () => [p.one('.pk-give-btn'), p.one('.pk-split').children[0]];
    const was = see();
    const color = () => p.el().querySelectorAll(FACES)[1].className;
    const old = color();
    await p.wait(30_000);
    assert.ok(see().every((e, i) => e === was[i]));
    await p.wait(30_000);
    assert.notEqual(color(), old);
    assert.equal(put, 0, '卡在原位：不用再插一次');
  });
});

test('横条上那一格：打开、第一次出现、几成没变、减少动态效果，都不滑', async (t) => {
  const log = [];
  const a = split();
  const b = split({ members: [a.members[0], member(2, { spent: 9000, name: '小明' })] });
  const c = split({ splits: [row({ 1: 70, 2: 30 })] });
  const keep = globalThis.matchMedia;
  const rows = [split({ splits: [] }), a, b, c].map((x) => got({ pocket: x, rows: [] }));
  await page(t, show(split({ splits: [] }), { stage: (dom) => watchMoves(dom, log), rows }), async (p) => {
    await flush();
    await p.wait(30_000);
    assert.deepEqual([ticks(p), moved(log, 'pkw-tick')], [['translateX(50%)', 'translateX(50%)'], []]);
    await p.wait(30_000);
    assert.deepEqual([p.who()[1], moved(log, 'pkw-tick')], ['小明RM 90.00该付 56.25', []]);
    globalThis.matchMedia = () => ({ matches: true });
    try { await p.wait(30_000); } finally { if (keep) globalThis.matchMedia = keep; else delete globalThis.matchMedia; }
    assert.deepEqual([ticks(p)[0], moved(log, 'pkw-tick')], ['translateX(70%)', []]);
  });
});

// ---------- 没成功的几种 ----------
test('做到一半丢错：当成没成功，说一声，还可以再按', async (t) => {
  await page(t, show(split(), { acts: [() => { throw new Error('假的'); }] }), async (p) => {
    await flush();
    p.click('.pk-give-btn'); await flush(); p.tick(1180); await flush();
    assert.deepEqual([p.alert(), cards(p), off(p.el().querySelector('.pk-give-btn'))], ['没记上没成功，等一下再试好', ['你要补给小明|RM 11.25'], false]);
    assert.ok(p.logs.some((x) => x.includes('分摊没做完')));
    p.logs.length = 0;
  });
});

test('Pocket 已经不在了：只说这一句，不会再多一个「没记上」「没改回」', async (t) => {
  for (const [first, sel] of [[split(), '.pk-give-btn'], [split({ given: [given(1, 1, 2, 1125)] }), '.pk-stamp']]) {
    await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), 'gone'], acts: ['gone'], lists: [[]] }), async (p) => {
      await flush();
      p.click(sel); await flush(); p.tick(1180); await flush();
      assert.equal(p.alert(), '这个 Pocket 已经不在了你自己记的账都还在。好', sel);
    });
  }
});

test('已经给过一样多的、或别的期刚好一样多：不能当成这次记上了', async (t) => {
  // 我 22.50 ＋ 给过 11.25、小明 67.50 － 11.25：还差 11.25，跟上次一样多
  const again = split({ members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 6750 })], given: [given(1, 1, 2, 1125)] });
  const elsewhere = monthly({ given: [given(1, 1, 2, 1125, '2026-11-30')] });
  for (const [first, now] of [[again, again], [monthly(), elsewhere]]) {
    await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: now, rows: [] })], acts: ['net'] }), async (p) => {
      await flush();
      const btn = p.el().querySelectorAll('.pk-give-btn').pop();
      assert.match(btn.getAttribute('aria-label'), /11\.25$/);
      fire(btn, 'click'); await flush(); p.tick(1180); await flush();
      assert.equal(p.alert(), '没记上连不上，等一下再试好');
    });
  }
});

test('印章连按两下：只送一次；还没好就离开这一页：不会再冒出提示条', async (t) => {
  let done;
  const first = split({ given: [given(1, 1, 2, 1125)] });
  await page(t, show(first, { rows: [got({ pocket: first, rows: [] }), got({ pocket: split(), rows: [] })], acts: [() => new Promise((r) => { done = () => r(OK); })] }), async (p) => {
    await flush();
    const el = p.el();
    p.click('.pk-stamp');
    fire(el.querySelector('.pk-stamp'), 'click'); await flush();
    assert.equal(p.sent.filter((x) => x[0] === 'ungive').length, 1);
    popLayer(); p.tick(1000); await flush();
    assert.equal(p.el(), null);
    done(); await flush();
    assert.equal(el.querySelector('.toast'), null);
  });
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

test('连着变两次：上一次还没滑完的先停掉再量，才不会从错的地方开始', async (t) => {
  const log = [];
  const stopped = [];
  const first = three({ splits: [] });
  const a = three();
  const b = three({ given: [given(1, 1, 3, 1500)] });
  const c = three({ given: [given(1, 1, 3, 1500), given(2, 1, 2, 750)] });
  const stage = (dom) => {
    watchMoves(dom, log); stack(dom);
    const mk = dom.doc.createElement;
    dom.doc.createElement = (tag) => {
      const e = mk(tag);
      const { animate } = e;
      let on = [];
      e.animate = (k, o) => { animate(k, o); const x = { id: o.id ?? '', finished: Promise.resolve(), cancel() { on = on.filter((y) => y !== x); stopped.push([e, x.id]); } }; on.push(x); return x; };
      e.getAnimations = () => on;
      return e;
    };
  };
  await page(t, show(first, { stage, rows: [first, a, b, c].map((x) => got({ pocket: x, rows: [] })) }), async (p) => {
    await flush();
    await p.wait(30_000);
    const low = p.el().querySelectorAll('.pk-sec')[1];
    assert.deepEqual(stopped.filter(([e]) => e === low), []);
    await p.wait(30_000);
    assert.deepEqual(stopped.filter(([e]) => e === low), [[low, 'flip']]);
    assert.equal(slid(p, log).length > 0, true);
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
    assert.deepEqual([moved(log, 'pk-stamp').map((x) => x[2].duration), moved(log, 'pk-give').map((x) => [x[2].duration, x[2].delay]), p.el().querySelectorAll('.pk-coin').length], [[420], [[420, 0]], 0]);
    const [[, k]] = moved(log, 'pk-stamp');
    assert.deepEqual(k.map((x) => [x.offset, x.transform]), [[undefined, 'rotate(-34deg) scale(0.4545)'], [0.45, 'rotate(-10deg) scale(1.1)'], [undefined, 'rotate(-12deg)']], '从硬币那么大（30／66）撑开');
    const hot = moved(log, 'pk-hot');
    assert.deepEqual([hot.length, hot[0][1].map((x) => [x.offset, x.opacity]), hot[0][2].duration, hot[0][2].easing, hot[0][3].classList.contains('pk-stamp')], [1, [[undefined, 1], [0.58, 1], [undefined, 0]], 950, 'linear', true], '柠檬底盖在印章上，停到 1730，到 2130 淡完');
    assert.deepEqual(log.filter((x) => x[3]?.classList?.contains('pk-hot')).map((x) => [x[1][0].opacity, x[2].duration]), [[0, 120]], '黑字淡进来');
    assert.equal(p.el().querySelectorAll('.pk-hot').length, 0, '淡完就拿走');
    assert.deepEqual(log.filter(([e]) => e.tagName === 'SPAN' && e.parent?.parent?.classList?.contains('pk-give')).map((x) => [x[1][0].opacity, x[2].duration, x[2].easing]), [[0, 240, 'linear']], '上面那行小字淡进来');
  });
  log.length = 0;
  await page(t, show(after, { stage: (dom) => watchMoves(dom, log) }), async (p) => {
    await flush();
    assert.deepEqual([cards(p).length, moved(log, 'pk-stamp'), moved(log, 'pk-give')], [1, [], []]);
  });
});

/** 假的位置：卡在 (16, 100)；付的人在左边，盖了章的样子印章在右边、金额靠左。记下量的时候那张看不见的卡写什么。 */
function places(dom, said) {
  const mk = dom.doc.createElement;
  const R = (left, top, width, height) => ({ left, top, width, height });
  dom.doc.createElement = (tag) => {
    const e = mk(tag);
    e.getBoundingClientRect = () => {
      const is = (c) => e.classList.contains(c);
      const done = !!e.closest?.('.pk-give.is-done');
      if (is('pk-give')) return R(16, 100, 408, 74);
      if (is('pk-av')) return R(30, 118, 38, 38);
      if (is('pk-stamp')) { const give = e.closest('.pk-give'); said.push(dom.textOf(give.querySelector('p > span')) + (give.classList.contains('is-ghost') ? '' : '（看得到！）')); return R(345, 103, 66, 66); }
      if (e.tagName === 'B') return done ? R(36, 137, 90, 25) : R(133, 139, 90, 25);
      return R(0, 0, 0, 0);
    };
    return e;
  };
}
test('给了：硬币从付的人正中间飞到印章正中间、金额滑到盖章以后的位置；量的时候照盖章以后的字排，量完不留东西', async (t) => {
  const said = [];
  const first = split();
  const after = split({ given: [given(1, 1, 2, 1125)] });
  await page(t, show(first, { stage: (dom) => places(dom, said), rows: [got({ pocket: first, rows: [] }), got({ pocket: after, rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    p.click('.pk-give-btn');
    const give = p.one('.pk-give');
    const coin = p.one('.pk-coin');
    assert.deepEqual([coin.style.left, coin.style.top, coin.getAttribute('aria-hidden')], ['33px', '37px', 'true']);
    assert.deepEqual(['--dx', '--dy', '--tx', '--ty'].map((v) => give.style.getPropertyValue(v)), ['329px', '-1px', '-97px', '-2px']);
    assert.deepEqual([p.el().querySelectorAll('.pk-give').length, p.el().querySelectorAll('.pk-stamp').length], [1, 0], '量完就拿掉');
    await flush(); p.tick(1180); await flush();
    assert.deepEqual([said.at(-1), cards(p)], ['你补给小明了 · 12 月 22 日', ['你补给小明了 · 12 月 22 日|RM 11.25✓']]);
  });
  // 同一期给第二次：量的时候也要写「第 2 次」，字比较长
  const again = split({ given: [given(1, 1, 2, 500)] });
  await page(t, show(again, { stage: (dom) => places(dom, said), rows: [got({ pocket: again, rows: [] }), got({ pocket: again, rows: [] })], acts: [OK] }), async (p) => {
    await flush();
    said.length = 0;
    p.click('.pk-give-btn');
    assert.deepEqual(said, ['你补给小明了 · 12 月 22 日 · 第 2 次']);
    await flush(); p.tick(1180); await flush();
  });
});

test('给了没成功，马上按另一张：上一张的硬币还在淡掉，不会又跳回飞的样子', async (t) => {
  const first = three();
  await page(t, show(first, { acts: ['error', () => new Promise(() => {})] }), async (p) => {
    await flush();
    const [a, b] = p.el().querySelectorAll('.pk-give-btn');
    fire(a, 'click'); await flush(); p.tick(1180); await flush();
    fire(b, 'click'); await flush();
    assert.deepEqual(p.el().querySelectorAll('.pk-give').map((e) => e.classList.contains('is-go')), [false, true]);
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
      p.click('.pk-give-btn');
      assert.equal(p.el().querySelectorAll('.pk-give.is-go, .pk-coin').length, 0, '等的时候只有按钮变浅，头像和字都还在');
      await flush(); p.tick(0); await flush();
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
    await flush(); p.tick(1180); await flush();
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
  // 满宽的一层用 translateX(几 %) 往右推：要先放在左边外面，推到 100% 也不会超出右边，页面才不会左右推得动
  assert.match(at('.pkw-tick'), /left: -100%;\s*right: 100%;/);
  assert.match(at('.pkw-tick > i'), /(?:^|[\s;{])right: -2px;/);
  assert.match(at('.pk-owe'), /margin: 12px 0 39px;/, '有卡时到「明细」要比平常宽（照样稿量过：标题在卡下面 40）');
  // 硬币：180 跳出来、1000 飞过去；到了还没说好就慢慢转（不停）。飞过的东西一样一样淡掉，金额一直在
  assert.match(at('.pk-coin'), /animation: pk-coin-go 1s cubic-bezier\(0\.4, 0, 0\.45, 1\) 0\.18s both;/);
  assert.match(at('.pk-coin > span'), /animation: pk-coin-up 1\.18s linear both;/);
  assert.match(at('.pk-coin svg'), /width: 30px;\s*height: 30px;[\s\S]*animation: pk-coin-turn 1s ease-in-out 0\.18s both, pk-coin-turn-slow 1\.8s ease-in-out 1\.18s infinite;/);
  assert.match(at('.pk-give.is-go > .pk-flow > *'), /opacity: 0;\s*transition: opacity 0\.22s linear 0\.56s;/);
  assert.match(at('.pk-give.is-go > .pk-flow > :first-child'), /transition-delay: 0\.44s;/);
  assert.match(at('.pk-give.is-go > .pk-flow > svg'), /transition-delay: 0\.5s;/);
  assert.match(at('.pk-give.is-go > .pk-give-btn'), /opacity: 0;\s*transition: transform 0\.12s ease, opacity 0\.22s linear 0\.84s;/);
  assert.match(at('.pk-give.is-go > p'), /transform: translate\(var\(--tx\), var\(--ty\)\);\s*transition: transform 0\.52s cubic-bezier\(0\.45, 0, 0\.2, 1\) 0\.64s;/);
  assert.match(at('.pk-give.is-ghost'), /position: absolute;\s*inset: 0 0 auto;\s*visibility: hidden;/, '照自己的高度排：字大时旧卡比较高，拉成一样高就量歪了');
  assert.match(at('.pk-hot'), /background: #E7FE54;\s*color: #282828;/, '落地那一下深色也一样');
  assert.match(at('.pk-hot'), /pointer-events: none;/, '亮的那层 1 秒后就拿掉：按着的时候被拿掉，那一下「改回」会没反应，所以不接手指');
  for (const name of ['pk-coin-go', 'pk-coin-up', 'pk-coin-turn', 'pk-coin-turn-slow']) {
    const k = blockAfter(css, `@keyframes ${name} {`);
    assert.ok(k.length > 40, name);
    assert.deepEqual([...k.matchAll(/([a-z-]+):/g)].map((m) => m[1]).filter((x) => x !== 'opacity' && x !== 'transform' && x !== 'animation-timing-function'), [], name);
  }
  assert.match(css, /\n {2}\.pks \.pks-sum td \+ td, \.pks \.pks-sum th \+ th \{ min-width: 84px; \}/, '最窄的手机小表两栏各 84：基础规则写在后面，要多一层 class 才赢');
  assert.match(css, /\n\s*\.pk-split, \.pk-give, \.pk-between, \.pks-sum \{ box-shadow: 0 0 0 1px var\(--ink-2\); \}/);
  assert.match(css, /\n\s*\.pk-give-btn, label\.pks-num, \.pks-chips > button, \.pks-step > button \{ box-shadow: inset 0 0 0 1px var\(--ink-2\); \}/, '卡里面、面板里面的按钮也要看得出边');
  for (const sel of ['.pk-give > p > span', '.pk-between p']) assert.match(blockAfter(css, `\n${sel} {`), /text-wrap: balance/, '名字长要换行时，最后不要只剩一个字');
});
