// Pocket 分摊（v6.1）「怎么分」那块面板：两个人的拉杆和大数字、三个人以上的加减、下面的小表、不分摊、只能看。资料一律假名字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { depth } from '../js/ui/nav.js';
import { fire } from './helpers/fake-dom.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { P1, member, own, flush } from './helpers/pocket-ui.js';
import { OK, got, guest, page, two } from './helpers/pocket-page.js';

const E = (...nos) => Object.fromEntries(nos.map((no) => [no, 1]));
const row = (w, o = {}) => ({ from: null, mode: Object.values(w).every((n) => n === 1) ? 'even' : 'own', w, ...o });
const G = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const given = (n, from, to, v, day = '2026-12-22') => ({ id: G(n), from, to, v, day, at: `${day}T04:00:00+00:00` });
const month = { from: null, mode: 'month', starts: null, ends: null, limit_minor: 100000 };
/** 别人：这个月花了 v。 */
const they = (no, name, v, o = {}) => member(no, { name, spent: v, by: { '2026-12': v }, ...o });
/** 设计的例子：我（甲）付了 850、小明 350。 */
const TX = [own(1, { amount_minor: 85000 })];
const pair = (o = {}) => two({ rules: [month], limit_minor: 200000, splits: [], given: [], members: [member(1, { me: true, spent: null, name: '甲' }), they(2, '小明', 35000)], ...o });
/** 三个人：860、516、344（设计 pic/18–20）。 */
const TX3 = [own(1, { amount_minor: 86000 })];
const trio = (o = {}) => pair({ members: [member(1, { me: true, spent: null, name: '甲' }), they(2, '小明', 51600), they(3, 'May', 34400)], ...o });
const show = (first, o = {}) => ({ first, rows: [got({ pocket: first, rows: [] })], txs: TX, ...o });
/** 储存以后重拿的那次：splits 换成这样。 */
const after = (first, splits) => got({ pocket: { ...first, splits }, rows: [] });

const open = async (p) => { await flush(); p.click('.pk-split'); await flush(); p.say(); };
const sheet = (p) => p.dom.doc.querySelector('.modal-sheet');
const see = (p, sel) => sheet(p).querySelectorAll(sel).filter((e) => p.dom.visible(e));
const nums = (p) => see(p, '.pks-num input').map((e) => e.value);
const slide = (p) => p.one('.pks-slide');
const at = (p) => sheet(p).querySelectorAll('.pks-go').map((e) => e.style.transform);
const chips = (p) => see(p, '.pks-chips button').filter((b) => b.hasAttribute('aria-pressed')).map((b) => p.dom.textOf(b) + (b.getAttribute('aria-pressed') === 'true' ? '✓' : ''));
/** 小表：每一列的字，用 | 隔开。 */
const table = (p) => see(p, '.pks-sum tr').map((e) => e.children.map((c) => p.dom.textOf(c)).join('|'));
const ends = (p) => see(p, '.pks-ends > p').map((e) => e.children.map((c) => p.dom.textOf(c)).filter(Boolean).join('|'));
const people = (p) => see(p, '.pks-p').map((li) => ['.pks-n', 'small', 'em'].map((s) => li.querySelector(s)).filter((e) => e && p.dom.visible(e)).map((e) => p.dom.textOf(e)).join('|'));
const key = (p, k) => fire(slide(p), 'keydown', { key: k });
const save = async (p) => { p.click('.modal-sheet-action', '储存'); await flush(); };
const splits = (p) => p.sent.filter((x) => x[0] === 'split').map((x) => x[1]);
const off = (b) => b.getAttribute('aria-disabled') === 'true';
/** 拉杆在画面上的位置：左边 16、宽 370（把手 58，能走 312）。 */
const place = (p) => { slide(p).getBoundingClientRect = () => ({ left: 16, width: 370, top: 0, right: 386, bottom: 58, height: 58 }); };
const X = (v) => 16 + 29 + (v / 100) * 312;
const ptr = (p, type, x, o = {}) => fire(slide(p), type, { pointerId: 1, button: 0, clientX: x, ...o });

// ---------- 两个人 ----------
test('第一次按：先填 50 / 50，小表马上算好；没有「不分摊」；没动过按「取消」直接关；按「储存」送平分、当时没设（was: null）', async (t) => {
  const first = pair();
  await page(t, show(first, { acts: [OK], rows: [got({ pocket: first, rows: [] }), after(first, [row(E(1, 2))])] }), async (p) => {
    await open(p);
    assert.equal(p.text('.pk-split'), '分摊');
    assert.equal(p.dom.textOf(sheet(p).querySelector('.modal-sheet-title')), '怎么分');
    assert.ok(sheet(p).classList.contains('is-fit'));
    assert.deepEqual([nums(p), chips(p), at(p)], [['50', '50'], ['50 / 50✓', '60 / 40', '70 / 30'], ['translateX(50%)', 'translateX(50%)']]);
    assert.deepEqual(table(p), ['12 月|付了|该付', '我|850.00|600.00', '小明|350.00|600.00']);
    assert.deepEqual(ends(p), ['小明要补给你|RM 250.00']);
    assert.deepEqual([p.has('.pks-off'), p.has('.pks-only'), p.has('.pks-list')], [false, false, false]);
    assert.deepEqual(see(p, '.pks-nums .pk-av').map((e) => p.dom.textOf(e)), ['我', '明']);
    p.click('.modal-sheet-action', '取消');
    await flush();
    assert.deepEqual([depth(), splits(p)], [1, []], '没动过：不问、不送');

    p.click('.pk-split');
    await save(p);
    assert.deepEqual(splits(p), [{ pocket: P1, key: '2026-12', mode: 'even', w: { 1: 1, 2: 1 }, was: null }]);
    assert.deepEqual([depth(), p.text('.pk-split'), p.say()], [1, '50 / 50', '改好了']);
    assert.ok(p.dom.doc.activeElement === p.one('.pk-split'), '关掉以后焦点回到那颗（Safari 按了按钮不给焦点）');
  });
});

test('打开时光标不在数字里：不会一打开就跳出键盘', async (t) => {
  await page(t, show(pair()), async (p) => {
    await open(p);
    assert.ok(sheet(p).contains(p.dom.doc.activeElement));
    assert.equal(p.dom.doc.activeElement.tagName, 'BUTTON');
  });
});

test('快选、两边对换：数字、拉杆、小表一起变；送自己填的几成和我看到的那一列', async (t) => {
  const was = row({ 1: 60, 2: 40 }, { from: '2026-12-01' });
  const first = pair({ splits: [was] });
  await page(t, show(first, { acts: [OK], rows: [got({ pocket: first, rows: [] }), after(first, [row({ 1: 30, 2: 70 })])] }), async (p) => {
    await open(p);
    assert.deepEqual([nums(p), chips(p)], [['60', '40'], ['50 / 50', '60 / 40✓', '70 / 30']]);
    p.click('.pks-chips button', '70 / 30');
    assert.deepEqual([nums(p), chips(p), at(p)[0]], [['70', '30'], ['50 / 50', '60 / 40', '70 / 30✓'], 'translateX(70%)']);
    assert.deepEqual([table(p).slice(1), ends(p)], [['我|850.00|840.00', '小明|350.00|360.00'], ['小明要补给你|RM 10.00']]);
    const swap = see(p, '.pks-chips button').pop();
    assert.equal(swap.getAttribute('aria-label'), '两边对换');
    fire(swap, 'click');
    assert.deepEqual([nums(p), chips(p)], [['30', '70'], ['50 / 50', '60 / 40', '70 / 30']]);
    assert.deepEqual(ends(p), ['小明要补给你|RM 490.00']);
    await save(p);
    assert.deepEqual(splits(p), [{ pocket: P1, key: '2026-12', mode: 'own', w: { 1: 30, 2: 70 }, was }]);
  });
});

test('拉杆：手指跟着走、一格 5%，拉的时候没有动画；捏在把手旁边一点不会先跳一格；第二根手指不理', async (t) => {
  await page(t, show(pair()), async (p) => {
    await open(p);
    place(p);
    ptr(p, 'pointerdown', X(50) + 12); // 捏在圆扣中间偏右 12
    assert.deepEqual([nums(p), slide(p).classList.contains('is-drag')], [['50', '50'], true]);
    ptr(p, 'pointermove', X(50) + 13);
    assert.deepEqual(nums(p), ['50', '50'], '从捏的地方算起：只动了 1');
    ptr(p, 'pointermove', X(63) + 12);
    assert.deepEqual([nums(p), at(p)], [['65', '35'], ['translateX(65%)', 'translateX(65%)']]);
    let wrote = 0;
    const { setAttribute } = slide(p);
    slide(p).setAttribute = (...a) => { wrote += 1; setAttribute.apply(slide(p), a); };
    ptr(p, 'pointermove', X(64) + 12);
    assert.equal(wrote, 0, '还在同一格：不重算');
    ptr(p, 'pointermove', X(20), { pointerId: 2 });
    ptr(p, 'pointerdown', X(20), { pointerId: 2 });
    ptr(p, 'pointerup', X(20), { pointerId: 2 });
    assert.deepEqual([nums(p), slide(p).classList.contains('is-drag')], [['65', '35'], true]);
    ptr(p, 'pointermove', 2000);
    assert.deepEqual(nums(p), ['100', '0']);
    ptr(p, 'pointermove', -2000);
    assert.deepEqual([nums(p), ends(p)], [['0', '100'], ['小明要补给你|RM 850.00']]);
    ptr(p, 'pointerup', -2000);
    assert.equal(slide(p).classList.contains('is-drag'), false);
    ptr(p, 'pointermove', X(50));
    assert.deepEqual(nums(p), ['0', '100'], '放开了就不跟');
    ptr(p, 'pointerdown', X(80)); // 点在条上：直接过去
    ptr(p, 'pointercancel', X(80));
    assert.deepEqual([nums(p), slide(p).classList.contains('is-drag')], [['80', '20'], false]);
    ptr(p, 'pointerdown', X(10), { button: 2 });
    assert.deepEqual(nums(p), ['80', '20'], '右键不算');
  });
});

test('捏在圆扣上还没拉：不是 5 的倍数的（53）不会自己跳到 55', async (t) => {
  await page(t, show(pair({ splits: [row({ 1: 53, 2: 47 })] })), async (p) => {
    await open(p);
    place(p);
    ptr(p, 'pointerdown', X(53));
    ptr(p, 'pointerup', X(53));
    assert.deepEqual(nums(p), ['53', '47']);
  });
});

test('拉杆给读屏和键盘：说得出两边各几成；方向键一次 5，Home／End 到底', async (t) => {
  await page(t, show(pair({ splits: [row({ 1: 98, 2: 2 })] })), async (p) => {
    await open(p);
    const s = slide(p);
    const says = () => [s.getAttribute('aria-valuenow'), s.getAttribute('aria-valuetext')];
    assert.deepEqual(['role', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'tabindex'].map((k) => s.getAttribute(k)), ['slider', '我付几成', '0', '100', '0']);
    assert.deepEqual(says(), ['98', '我 98%，小明 2%']);
    const e = key(p, 'ArrowRight');
    assert.ok(e.defaultPrevented);
    assert.deepEqual(says(), ['100', '我 100%，小明 0%'], '剩不到 5 就到底');
    key(p, 'ArrowLeft'); key(p, 'ArrowDown');
    assert.equal(says()[0], '90');
    key(p, 'ArrowUp');
    assert.equal(says()[0], '95');
    key(p, 'Home'); assert.equal(says()[0], '0');
    key(p, 'End'); assert.equal(says()[0], '100');
    assert.equal(key(p, 'a').defaultPrevented, false);
  });
});

test('往哪边拉眼睛就看哪边，0.42 秒后回来', async (t) => {
  await page(t, show(pair()), async (p) => {
    await open(p);
    const eyes = () => sheet(p).querySelector('.pks-knob .bot-eyes').style.transform;
    p.click('.pks-chips button', '70 / 30');
    assert.equal(eyes(), 'translateX(3px)');
    p.click('.pks-chips button', '60 / 40');
    assert.equal(eyes(), 'translateX(-3px)');
    await p.wait(420);
    assert.equal(eyes(), '');
    p.click('.pks-chips button', '60 / 40');
    assert.equal(eyes(), '', '没变就不用看');
    p.click('.pks-chips button', '70 / 30');
    await p.wait(300);
    p.click('.pks-chips button', '50 / 50');
    await p.wait(300);
    assert.equal(eyes(), 'translateX(-3px)', '连着拉：从最后一次算 0.42 秒，不会提早回来');
  });
});

test('自己打数字：马上跟着算，另一边补到 100；超过 100 当 100；不是数字的不理；打到一半直接按「储存」也算数', async (t) => {
  const first = pair();
  await page(t, show(first, { acts: [OK], rows: [got({ pocket: first, rows: [] }), after(first, [row({ 1: 27, 2: 73 })])] }), async (p) => {
    await open(p);
    const [a, b] = see(p, '.pks-num input');
    assert.deepEqual([a, b].map((e) => ['inputmode', 'aria-label'].map((k) => e.getAttribute(k))), [['numeric', '我付几成'], ['numeric', '小明付几成']]);
    let picked = 0;
    a.select = () => { picked += 1; };
    a.focus(); fire(a, 'focus');
    assert.equal(picked, 1, '点进去整个选起来，直接打就换掉');
    p.type(a, '7');
    assert.deepEqual([nums(p), at(p)[0]], [['7', '93'], 'translateX(7%)']);
    p.type(a, '73');
    assert.deepEqual(nums(p), ['73', '27']);
    p.type(a, '730');
    assert.deepEqual(nums(p), ['100', '0']);
    p.type(a, 'a4.');
    assert.deepEqual(nums(p), ['4', '96']);
    p.type(a, '70.5');
    assert.deepEqual(nums(p), ['70', '30'], '小数点后面不要，不会变成 705');
    p.type(a, '３５');
    assert.deepEqual(nums(p), ['35', '65'], '全形数字也认得');
    let wrote = 0;
    const kept = a.value;
    Object.defineProperty(a, 'value', { configurable: true, get: () => kept, set: () => { wrote += 1; } });
    fire(a, 'input');
    assert.equal(wrote, 0, '字没变就不重写：重写会把光标推到最后面');
    delete a.value;
    a.value = kept;
    fire(a, 'blur');
    b.focus(); fire(b, 'focus');
    p.type(b, '73');
    assert.deepEqual([nums(p), ends(p)], [['27', '73'], ['小明要补给你|RM 526.00']]);
    await save(p);
    assert.deepEqual(splits(p).map((x) => [x.mode, x.w]), [['own', { 1: 27, 2: 73 }]]);
  });
});

test('清空没打：放回原本的；写到一半的 0 开头收成平常的写法；Enter 只收键盘、不送', async (t) => {
  await page(t, show(pair({ splits: [row({ 1: 70, 2: 30 })] })), async (p) => {
    await open(p);
    const [a] = see(p, '.pks-num input');
    a.focus(); fire(a, 'focus');
    p.type(a, '');
    assert.deepEqual([nums(p), at(p)[0]], [['', '30'], 'translateX(70%)'], '清空的时候先照原本的算');
    fire(a, 'blur');
    assert.deepEqual(nums(p), ['70', '30']);
    fire(a, 'focus');
    p.type(a, '4');
    p.type(a, '');
    fire(a, 'blur');
    assert.deepEqual(nums(p), ['70', '30'], '打过又清空：也是放回点进来的时候那个');
    fire(a, 'focus');
    p.type(a, '05');
    fire(a, 'blur');
    assert.deepEqual(nums(p), ['5', '95']);
    a.focus();
    fire(a, 'keydown', { key: 'Enter', isComposing: true });
    fire(a, 'keydown', { key: 'Enter', keyCode: 229 });
    assert.equal(p.dom.doc.activeElement, a, '输入法组字中的 Enter 不管');
    assert.ok(fire(a, 'keydown', { key: 'Enter' }).defaultPrevented);
    assert.notEqual(p.dom.doc.activeElement, a);
    assert.deepEqual([depth(), splits(p)], [2, []]);
  });
});

test('改过才按「取消」：问要不要放弃；改回原本的就不问', async (t) => {
  await page(t, show(pair({ splits: [row({ 1: 70, 2: 30 })] })), async (p) => {
    await open(p);
    p.click('.pks-chips button', '50 / 50');
    p.click('.modal-sheet-action', '取消');
    await flush();
    assert.ok(p.has('.action-sheet .sheet-button', '放弃修改'));
    await p.choose('取消');
    p.click('.pks-chips button', '70 / 30');
    p.click('.modal-sheet-action', '取消');
    await flush();
    assert.equal(depth(), 1);
  });
});

test('没改就按「储存」：直接关，不送、不说改好了；退出以后加起来不是 100 的（40 比 35）也一样，不会被换成 53 / 47', async (t) => {
  for (const w of [{ 1: 70, 2: 30 }, E(1, 2), { 1: 40, 2: 35 }]) {
    await page(t, show(pair({ splits: [row(w)] })), async (p) => {
      await open(p);
      if (w[1] === 40) assert.deepEqual(nums(p), ['53', '47']);
      await save(p);
      assert.deepEqual([depth(), splits(p), p.say()], [1, [], '']);
    });
  }
});

test('自己填的 50 / 50（第三个人退出以后）：没动过按「储存」也送成平分，之后有人进来才会一起分', async (t) => {
  const was = row({ 1: 50, 2: 50 });
  const first = pair({ splits: [was] });
  await page(t, show(first, { acts: [OK], rows: [got({ pocket: first, rows: [] }), after(first, [row(E(1, 2))])] }), async (p) => {
    await open(p);
    await save(p);
    assert.deepEqual(splits(p).map((x) => [x.mode, x.w, x.was]), [['even', E(1, 2), was]]);
  });
});

test('给过的：小表多一行（同一对人合起来），差多少连它一起算；刚好就写「刚刚好，不用补」', async (t) => {
  const first = pair({ splits: [row(E(1, 2))], given: [given(1, 2, 1, 20000), given(2, 2, 1, 9000), given(3, 1, 2, 4000)] });
  await page(t, show(first), async (p) => {
    await open(p);
    assert.deepEqual(table(p).slice(3), ['小明补给你了|250.00']);
    assert.deepEqual(ends(p), ['刚刚好，不用补']);
    p.click('.pks-chips button', '70 / 30');
    assert.deepEqual(ends(p), ['你要补给小明|RM 240.00']);
  });
});

test('小表：不重新算的 Pocket 上面不写哪一期；来回给到刚好抵掉的不列；该付不会写成负的', async (t) => {
  const first = two({ splits: [row(E(1, 2))], given: [given(1, 1, 2, 500), given(2, 2, 1, 500)], members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 35000 })] });
  await page(t, show(first), async (p) => {
    await open(p);
    assert.deepEqual(table(p), ['|付了|该付', '我|850.00|600.00', '小明|350.00|600.00']);
  });
  // May 补过小明 900 就退出了，账又删到剩 1.00
  const odd = pair({ splits: [row(E(1, 2))], given: [given(1, 3, 2, 90000)], members: [member(1, { me: true, spent: null, name: '甲' }), they(2, '小明', 100), they(3, 'May', 0, { left: true })] });
  await page(t, show(odd, { txs: [] }), async (p) => {
    await open(p);
    assert.deepEqual(table(p).slice(1), ['我|0.00|0.00', '小明|1.00|0.00', 'May 补给小明了|900.00']);
  });
});

test('眼睛关着：钱写 ••••，不列给过的，也不写谁要补给谁；一样可以改', async (t) => {
  await page(t, show(pair({ splits: [row(E(1, 2))], given: [given(1, 2, 1, 20000)] }), { hidden: true }), async (p) => {
    await open(p);
    assert.deepEqual(table(p), ['12 月|付了|该付', '我|••••|••••', '小明|••••|••••']);
    assert.deepEqual([ends(p), see(p, '.pks-ends').length], [[], 0]);
    assert.equal(p.dom.textOf(sheet(p).querySelector('.pks-ends')), '', '藏着的那块里面也没有真的金额');
    p.click('.pks-chips button', '70 / 30');
    assert.deepEqual([nums(p), table(p)[1], see(p, '.pks-ends').length], [['70', '30'], '我|••••|••••', 0]);
  });
});

// ---------- 没成功 ----------
test('没成功：留在面板、写原因，改的还在；再按一次就好', async (t) => {
  const first = pair({ splits: [row({ 1: 70, 2: 30 })] });
  await page(t, show(first, { acts: ['net', 'changed', OK], rows: [got({ pocket: first, rows: [] }), 'net', got({ pocket: first, rows: [] }), after(first, [row({ 1: 60, 2: 40 })])] }), async (p) => {
    await open(p);
    p.click('.pks-chips button', '60 / 40');
    await save(p);
    assert.equal(p.alert(), '没改成连不上，等一下再试好');
    p.click('.alert button', '好');
    await flush();
    await save(p);
    assert.equal(p.alert(), '没改成这个 Pocket 刚在别的地方改过，关掉再打开看一次。好');
    p.click('.alert button', '好');
    await flush();
    assert.deepEqual([depth(), nums(p)], [2, ['60', '40']]);
    await save(p);
    assert.deepEqual([depth(), splits(p).length, p.text('.pk-split')], [1, 3, '60 / 40']);
  });
});

test('没收到回应、其实存进去了：当成改好了', async (t) => {
  const first = pair();
  await page(t, show(first, { acts: ['net'], rows: [got({ pocket: first, rows: [] }), after(first, [row({ 1: 70, 2: 30 })])] }), async (p) => {
    await open(p);
    p.click('.pks-chips button', '70 / 30');
    await save(p);
    assert.deepEqual([depth(), p.alert(), p.say()], [1, '', '改好了']);
  });
});

test('没收到回应、同时别台刚关掉分摊：「储存」说没改成；自己按「不分摊」的就是成了', async (t) => {
  const was = row({ 1: 70, 2: 30 });
  const first = pair({ splits: [was] });
  const gone = after(first, [was, row({}, { from: '2026-12-01', mode: 'off' })]);
  await page(t, show(first, { acts: ['net'], rows: [got({ pocket: first, rows: [] }), gone] }), async (p) => {
    await open(p);
    p.click('.pks-chips button', '60 / 40');
    await save(p);
    assert.deepEqual([p.alert(), depth() > 1], ['没改成连不上，等一下再试好', true]);
  });
  await page(t, show(first, { acts: ['net'], rows: [got({ pocket: first, rows: [] }), gone] }), async (p) => {
    await open(p);
    p.click('.pks-off', '不分摊');
    await flush();
    assert.deepEqual([p.alert(), depth(), p.text('.toast-message')], ['', 1, '不分摊了']);
  });
});

test('Pocket 已经不在了：只关面板，明细页自己说', async (t) => {
  await page(t, show(pair(), { acts: ['gone'], rows: [got({ pocket: pair(), rows: [] }), 'gone'], lists: [[]] }), async (p) => {
    await open(p);
    await save(p);
    assert.equal(p.alert(), '这个 Pocket 已经不在了你自己记的账都还在。好', '不会再多一个「没改成」');
  });
});

// ---------- 不分摊 ----------
test('「不分摊」：设过才有；按了直接关、不用再问，写「不分摊了」；数字打到一半也一样', async (t) => {
  const was = row({ 1: 70, 2: 30 });
  const first = pair({ splits: [was], given: [given(1, 2, 1, 100)] });
  await page(t, show(first, { acts: [OK], rows: [got({ pocket: first, rows: [] }), after(first, [was, row({}, { from: '2026-12-01', mode: 'off' })])] }), async (p) => {
    await open(p);
    p.type(see(p, '.pks-num input')[0], '4');
    p.click('.pks-off', '不分摊');
    await flush();
    assert.deepEqual(splits(p), [{ pocket: P1, key: '2026-12', mode: 'off', w: {}, was }]);
    assert.deepEqual([depth(), p.text('.toast-message'), p.text('.pk-split')], [1, '不分摊了', '分摊']);
  });
});

test('「不分摊」没成功：留在面板；再按「储存」送的是上面选的，不会变成不分摊', async (t) => {
  const first = pair({ splits: [row({ 1: 70, 2: 30 })] });
  await page(t, show(first, { acts: ['net', OK], rows: [got({ pocket: first, rows: [] }), 'net', after(first, [row({ 1: 60, 2: 40 })])] }), async (p) => {
    await open(p);
    p.click('.pks-chips button', '60 / 40');
    p.click('.pks-off', '不分摊');
    await flush();
    p.click('.alert button', '好');
    await flush();
    await save(p);
    assert.deepEqual(splits(p).map((x) => x.mode), ['off', 'own']);
  });
});

// ---------- 三个人以上 ----------
test('三个人第一次按：平分，每个人写 1/3、没有加减；按「储存」送平分', async (t) => {
  const first = trio();
  await page(t, show(first, { txs: TX3, acts: [OK], rows: [got({ pocket: first, rows: [] }), after(first, [row(E(1, 2, 3))])] }), async (p) => {
    await open(p);
    assert.deepEqual(see(p, '.segment').map((b) => p.dom.textOf(b) + (b.getAttribute('aria-checked') === 'true' ? '✓' : '')), ['平分✓', '自己填']);
    assert.deepEqual([people(p), see(p, '.pks-p button').length], [['我|1/3', '小明|1/3', 'May|1/3'], 0]);
    assert.deepEqual([p.has('.pks-nums'), p.has('.pks-slide'), p.has('.pks-chips')], [false, false, false]);
    assert.deepEqual([table(p).slice(1), ends(p)], [['我|860.00|573.34', '小明|516.00|573.33', 'May|344.00|573.33'], ['May 要补给你|RM 229.33', '小明要补给你|RM 57.33']]);
    await save(p);
    assert.deepEqual(splits(p).map((x) => [x.mode, x.w, x.was]), [['even', E(1, 2, 3), null]]);
  });
});

test('换成「自己填」：别人先填一人几成往下取 5 的倍数，剩下的算建的人；一次加减 5，到底就按不动；念出来', async (t) => {
  const first = trio({ splits: [row(E(1, 2, 3))] });
  await page(t, show(first, { txs: TX3, acts: [OK], rows: [got({ pocket: first, rows: [] }), after(first, [row({ 1: 0, 2: 70, 3: 30 })])] }), async (p) => {
    await open(p);
    p.click('.segment', '自己填');
    assert.deepEqual(people(p), ['我|剩下的算我的|40%', '小明|30%', 'May|30%']);
    const btn = (label) => see(p, '.pks-p button').find((b) => b.getAttribute('aria-label') === label);
    assert.deepEqual(see(p, '.pks-p button').map((b) => b.getAttribute('aria-label')), ['小明少一点', '小明多一点', 'May 少一点', 'May 多一点']);
    p.say();
    fire(btn('小明多一点'), 'click');
    assert.deepEqual([people(p), p.say()], [['我|剩下的算我的|35%', '小明|35%', 'May|30%'], '小明 35%，我 35%']);
    for (let i = 0; i < 7; i += 1) fire(btn('小明多一点'), 'click');
    assert.deepEqual([people(p)[0], people(p)[1], off(btn('小明多一点')), off(btn('May 多一点')), off(btn('小明少一点'))], ['我|剩下的算我的|0%', '小明|70%', true, true, false]);
    p.say();
    fire(btn('May 多一点'), 'click');
    assert.deepEqual([people(p)[2], p.say()], ['May|30%', ''], '我剩 0：再按也没有用');
    assert.deepEqual(ends(p), ['小明要补给你|RM 688.00', 'May 要补给你|RM 172.00']);
    await save(p);
    assert.deepEqual(splits(p).map((x) => [x.mode, x.w]), [['own', { 1: 0, 2: 70, 3: 30 }]]);
  });
});

test('换回「平分」再换过来：从头填；换来换去回到原本的，按「取消」不用问', async (t) => {
  await page(t, show(trio({ splits: [row(E(1, 2, 3))] }), { txs: TX3 }), async (p) => {
    await open(p);
    p.click('.segment', '自己填');
    fire(see(p, '.pks-p button')[1], 'click');
    p.click('.segment', '平分');
    assert.deepEqual([people(p), see(p, '.pks-p button').length], [['我|1/3', '小明|1/3', 'May|1/3'], 0]);
    p.click('.segment', '自己填');
    assert.deepEqual(people(p), ['我|剩下的算我的|40%', '小明|30%', 'May|30%']);
    p.click('.segment', '平分');
    p.click('.modal-sheet-action', '取消');
    await flush();
    assert.equal(depth(), 1);
  });
});

test('有人刚进来：打开时他是 0%；没动过按「储存」也送出去（他就算进来了）', async (t) => {
  const was = row({ 1: 60, 2: 40 });
  const first = trio({ splits: [was] });
  await page(t, show(first, { txs: TX3, acts: [OK], rows: [got({ pocket: first, rows: [] }), after(first, [row({ 1: 60, 2: 40, 3: 0 })])] }), async (p) => {
    await open(p);
    assert.deepEqual(people(p), ['我|剩下的算我的|60%', '小明|40%', 'May|0%']);
    assert.ok(off(see(p, '.pks-p button').find((b) => b.getAttribute('aria-label') === 'May 少一点')));
    await save(p);
    assert.deepEqual(splits(p).map((x) => [x.mode, x.w, x.was]), [['own', { 1: 60, 2: 40, 3: 0 }, was]]);
  });
});

test('结果的行数变少时位置留着：连着按加减，按钮不会从手指下面跑掉', async (t) => {
  await page(t, show(trio({ splits: [row(E(1, 2, 3))] }), { txs: TX3 }), async (p) => {
    await open(p);
    const box = sheet(p).querySelector('.pks-ends');
    assert.deepEqual([ends(p).length, box.style['--n']], [2, '2']);
    p.click('.segment', '自己填');
    const plus = see(p, '.pks-p button').find((b) => b.getAttribute('aria-label') === '小明少一点');
    for (let i = 0; i < 6; i += 1) fire(plus, 'click');
    assert.deepEqual([people(p)[1], ends(p).length, box.style['--n']], ['小明|0%', 2, '2']);
  });
  await page(t, show(trio({ splits: [row({ 1: 50, 2: 30, 3: 20 })], members: trio().members.map((m) => ({ ...m, ...(m.me ? {} : { spent: 0, by: {} }) })) }), { txs: TX3 }), async (p) => {
    await open(p);
    const box = sheet(p).querySelector('.pks-ends');
    const minus = see(p, '.pks-p button').find((b) => b.getAttribute('aria-label') === 'May 少一点');
    for (let i = 0; i < 4; i += 1) fire(minus, 'click');
    assert.deepEqual([ends(p), box.style['--n']], [['小明要补给你|RM 258.00'], '2']);
  });
});

// ---------- 看哪一期就改哪一期 ----------
test('翻到 11 月按：改的是 11 月、小表写 11 月；后来才进来、那时没花过的人不列', async (t) => {
  const was = row({ 1: 50, 2: 50 }, { from: '2026-11-01', mode: 'own' });
  const first = trio({
    splits: [was, row(E(1, 2, 3), { from: '2026-12-01' })],
    members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { name: '小明', spent: 45000, by: { '2026-11': 10000, '2026-12': 35000 } }), member(3, { name: 'May', spent: 100, by: { '2026-12': 100 } })],
  });
  const rows = [got({ pocket: first, rows: [] }), got({ pocket: first, rows: [] }), got({ pocket: first, rows: [] })];
  await page(t, show(first, { txs: [own(1, { amount_minor: 30000, occurred_on: '2026-11-05' })], acts: [OK], rows }), async (p) => {
    await flush();
    fire(p.live('.month-switch-btn')[0], 'click');
    await flush();
    await open(p);
    assert.deepEqual([nums(p), table(p)[0], table(p).length], [['50', '50'], '11 月|付了|该付', 3]);
    p.click('.pks-chips button', '70 / 30');
    await save(p);
    assert.deepEqual(splits(p), [{ pocket: P1, key: '2026-11', mode: 'own', w: { 1: 70, 2: 30 }, was }]);
  });
});

// ---------- 只能看 ----------
test('不是建的人：两个人看到两个数字（我的在左）和一条颜色，写「只有小明能改」；没有拉杆、没有储存', async (t) => {
  const first = guest({ limit_minor: 200000, splits: [row({ 1: 70, 2: 30 })], given: [], members: [member(1, { name: '小明', spent: 85000 }), member(2, { me: true, owner: false, spent: null, name: '甲' })] });
  await page(t, show(first, { txs: [own(1, { amount_minor: 35000 })] }), async (p) => {
    await open(p);
    assert.deepEqual(see(p, '.pks-num').map((e) => p.dom.textOf(e)), ['30%', '70%']);
    assert.deepEqual(see(p, '.pks-nums .pk-av').map((e) => p.dom.textOf(e)), ['我', '明']);
    assert.deepEqual(sheet(p).querySelectorAll('.pks-two i').map((e) => e.style.flexGrow), ['30', '70']);
    assert.deepEqual(see(p, '.pks-only').map((e) => p.dom.textOf(e)), ['只有小明能改']);
    assert.deepEqual(['role', 'aria-label'].map((k) => see(p, '.pks-nums')[0].getAttribute(k)), ['img', '我 30%，小明 70%'], '读屏听得出谁几成');
    assert.ok(sheet(p).classList.contains('is-fit'), '面板高照内容');
    assert.equal(p.dom.textOf(p.dom.doc.activeElement), '完成');
    assert.deepEqual([see(p, 'input').length, see(p, '.pks-slide').length, see(p, '.pks-off').length], [0, 0, 0]);
    assert.deepEqual([table(p).slice(1), ends(p)], [['我|350.00|360.00', '小明|850.00|840.00'], ['你要补给小明|RM 10.00']]);
    assert.deepEqual(see(p, '.modal-sheet-action').map((e) => p.dom.textOf(e)), ['完成']);
    p.click('.modal-sheet-action', '完成');
    await flush();
    assert.equal(depth(), 1);
  });
});

test('不是建的人、三个人：一人一列；平分写 1/3，自己填写 %，还没算进来的照写、该付是「–」', async (t) => {
  const who = (o) => guest({ given: [], members: [member(1, { name: '小明', spent: 86000 }), member(2, { me: true, owner: false, spent: null, name: '甲' }), member(3, { name: 'May', spent: 34400 })], ...o });
  const txs = [own(1, { amount_minor: 51600 })];
  await page(t, show(who({ splits: [row(E(1, 2, 3))] }), { txs }), async (p) => {
    await open(p);
    assert.deepEqual([people(p), see(p, '.pks-p button').length, see(p, '.segment').length], [['我|1/3', '小明|1/3', 'May|1/3'], 0, 0]);
  });
  await page(t, show(who({ splits: [row({ 1: 40, 2: 35, 3: 25 })] }), { txs }), async (p) => {
    await open(p);
    assert.deepEqual(people(p), ['我|35%', '小明|40%', 'May|25%']);
    assert.deepEqual(ends(p), ['你要补给小明|RM 86.00', 'May 要补给小明|RM 86.00']);
  });
  await page(t, show(who({ splits: [row({ 1: 60, 2: 40 })] }), { txs }), async (p) => {
    await open(p);
    assert.deepEqual([people(p), table(p)[3]], [['我|40%', '小明|60%', 'May|还没算进来'], 'May|344.00|–']);
  });
});

test('不是建的人：100 / 0 的颜色条只有一段；两个人、我不在名单里 → 一人一列，写「还没算进来」；没设的不开面板', async (t) => {
  const members = [member(1, { name: '小明', spent: 85000 }), member(2, { me: true, owner: false, spent: null, name: '甲' })];
  await page(t, show(guest({ splits: [row({ 1: 100, 2: 0 })], given: [], members })), async (p) => {
    await open(p);
    assert.deepEqual([see(p, '.pks-num').map((e) => p.dom.textOf(e)), sheet(p).querySelectorAll('.pks-two i').map((e) => e.style.flexGrow)], [['0%', '100%'], ['100']]);
  });
  await page(t, show(guest({ splits: [row({ 1: 40, 2: 35 })], given: [], members })), async (p) => { // 第三个人退出以后，加起来不是 100
    await open(p);
    assert.equal(see(p, '.pks-nums')[0].getAttribute('aria-label'), '我 47%，小明 53%');
  });
  await page(t, show(guest({ splits: [row({ 1: 70 })], given: [], members })), async (p) => {
    await open(p);
    assert.deepEqual([people(p), see(p, '.pks-nums').length], [['我|还没算进来', '小明|100%'], 0]);
  });
  // 退出的人还在比例里（2 号），我（4 号）还没算进来：键刚好两个，也不能当成两个人都有
  const left = [member(1, { name: '小明', spent: 85000 }), member(2, { name: 'May', spent: 0, left: true }), member(4, { me: true, owner: false, spent: null, name: '甲' })];
  await page(t, show(guest({ splits: [row({ 1: 70, 2: 30 })], given: [], members: left })), async (p) => {
    await open(p);
    assert.deepEqual([people(p), see(p, '.pks-nums').length], [['我|还没算进来', '小明|70%'], 0]);
  });
  await page(t, show(guest({ splits: [], given: [], members })), async (p) => {
    await flush();
    fire(p.el().querySelector('.pk-split'), 'click');
    assert.equal(depth(), 1);
  });
});

// ---------- 样子 ----------
test('样式：面板高照内容、放不下里面自己捲；拉杆不让页面跟着捲、拉的时候没有动画；圆扣自己不接手指', () => {
  assert.match(blockAfter(css, '\n.modal-sheet.is-short, .modal-sheet.is-fit {'), /height: auto;\s*max-height:/);
  assert.match(blockAfter(css, '\n.pks-slide {'), /touch-action: none/);
  assert.match(css, /\n {2}\.pks \.pks-nums > div \{ gap: 8px; \}\n {2}\.pks \.pks-nums > div > \.pk-av \{ width: 40px; height: 40px; \}/, '窄屏那块写在前面，要多一层 class 才盖得过');
  assert.match(blockAfter(css, '\n.pks-num {'), /font: 650 var\(--t\)\/max\(52px, 1\.3684em\)/, '字比 38 小时也在框的正中间');
  assert.match(blockAfter(css, '\n.pks-n {'), /font-size: min\(1rem, 7\.5vw\)/, '字开到最大，名字跟旁边的几 % 一起封顶');
  assert.match(blockAfter(css, '\n.pks-go {'), /transition: transform 0\.34s cubic-bezier\(0\.3, 1\.2, 0\.4, 1\)/);
  assert.match(blockAfter(css, '\n.pks-slide.is-drag .pks-go {'), /transition: none/);
  assert.match(blockAfter(css, '\n.pks-go {'), /left: calc\(58px - 100%\);\s*right: 100%;/, '放在左边外面再往右推，面板才不会左右推得动');
  assert.match(blockAfter(css, '\n.pks-go {'), /pointer-events: none;/, '伸到拉杆左边外面的那段按不到：不会点空白就跳到 0');
  assert.match(blockAfter(css, '\n.pks-knob {'), /left: 100%;/);
  assert.match(blockAfter(css, '\n.pks-knob {'), /pointer-events: none/);
  const at0 = css.indexOf('\n.pks-go {');
  assert.match(css.slice(at0, css.indexOf('\n/* =====', at0)), /@media \(prefers-reduced-motion: reduce\) \{\s*\.pks-go \{ transition: none; \}/);
});
