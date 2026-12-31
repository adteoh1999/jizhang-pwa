// 卡包「卡片」：像真的钱包（v5.9；设计 .superpowers/sdd/2026-12-30-wallet/design 的 README、sizes.json、play）。
// js/ui/wallet.js 管位置、动作、盖章；js/ui/bank-card.js 画一张卡；js/ui/cards-page.js 管「我还了」的规则。
// 「我还了」的规则（连按、过期才按、撤销、改回还没还、换规则）从 v5.7 的那一叠（cards-stack.test.js）整组搬过来。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fire } from './helpers/fake-dom.js';
import { flush, said, withDom } from './helpers/pocket-ui.js';
import { stripComments } from './helpers/strip-comments.js';
import { mountCards } from '../js/ui/cards-page.js';
import { mountWallet, walletLayout } from '../js/ui/wallet.js';
import { wide } from '../js/ui/stack.js';
import { cardState } from '../js/card-periods.js';
import { stackView } from '../js/ui/cards-view.js';
import { setHiddenAll } from '../js/ui/hidden-sync.js';
import { pushLayer } from '../js/ui/nav.js';
import { MASK, readHidden } from '../js/ui/home.js';
import { BANKS, BLACK_CARD, bankOf } from '../js/banks.js';
import { blockAfter, css } from './helpers/css-tokens.js';
import { parse, ratio } from './helpers/contrast.js';

const read = (p) => stripComments(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

// 马来西亚 2026-12-18 12:00（纽约还是 12-17 晚上；「今天」一律 todayMY）
const NOW = Date.UTC(2026, 11, 18, 4, 0);
const TODAY = '2026-12-18';
const M = { due_month: null, start_on: '2026-01-01', first4: '', last4: '', amount_minor: null, note: '', updated_at: '2026-12-01T00:00:00.000Z' };
const card = (id, name, type, due_day, paid_through, o = {}) => Object.freeze({ ...M, id, name, type, due_kind: due_day ? 'monthly' : 'none', due_day, paid_through, ...o });
const CIMB = card('c-cimb', 'CIMB Bank', '信用卡', 12, '2026-11', { first4: '4364', last4: '0921' });          // 已过 6 天
const PB = card('c-pb', 'Public Bank 车贷', '车贷', 18, '2026-11', { amount_minor: 125000 });                  // 今天到期
const MAY = card('c-may', 'Maybank', '信用卡', 20, '2026-11', { first4: '5412', last4: '3456' });              // 还有 2 天
const HL = card('c-hl', '新家', '房贷', 1, '2026-12', { amount_minor: 238000 });                                // 还有 14 天
const UOB = card('c-uob', 'UOB', '信用卡', 5, '2026-12');                                                      // 还有 18 天
const GX = card('c-gx', 'GXBank', '借记卡', null, '', { first4: '4895', last4: '0417' });                      // 没设到期日
const SIX = [GX, HL, MAY, CIMB, UOB, PB];

test('假资料前提：六张卡在 2026-12-18 的状态', () => {
  assert.deepEqual([CIMB, PB, MAY, HL, UOB, GX].map((c) => [cardState(c, TODAY).status, cardState(c, TODAY).days]),
    [['over', 6], ['today', 0], ['soon', 2], ['far', 14], ['far', 18], ['none', null]]);
});

// ---------------- 位置怎么算（纯函数；数字照样稿 play 在 440 宽量到的，钱包上缘＝0） ----------------
const near = (a, b, d = 0.06) => assert.ok(Math.abs(a - b) <= d, `${a} ≠ ${b}`);
test('位置：5 张、440 宽的手机，每张的上缘和大小跟样稿一样；抽出来的到最上面', () => {
  const l = walletLayout({ n: 5, width: 408 });
  assert.deepEqual([l.k, l.room, l.up], [1, 314, 0]);
  for (const [i, top, wide] of [[0, 462, 379.4], [1, 412.5, 370.9], [2, 363, 362.3], [3, 313.5, 353.7], [4, 264, 345.2]]) {
    near(578 + l.sit(i).y, top);
    near(408 * l.sit(i).s, wide);
  }
});
test('位置：只有几张时整个往上放一点（最多 90）；很多张时6 张以内不变高，之后每张多 39.6；越后面越小但不会小过 0.72', () => {
  const up = (n) => walletLayout({ n, width: 408 }).up;
  assert.deepEqual([1, 2, 3, 4, 5, 8].map(up), [90, 72, 45, 18, 0, 0]);
  assert.deepEqual([5, 6, 7, 8].map((n) => walletLayout({ n, width: 408 }).room), [314, 314, 354, 393]);
  const many = walletLayout({ n: 30, width: 408 });
  near(many.sit(1).y - many.sit(0).y, -39.6, 0.02);
  assert.ok(many.sit(29).s >= 0.72);
  assert.equal(walletLayout({ n: 0, width: 408 }).room, 314, '一张都没有：版面跟有卡时一样高');
});
test('位置：沉在里面的，手机再窄、卡再高、再多张，都不会从钱包底露出来，也不会高过后片', () => {
  for (const width of [288, 343, 361, 408]) for (const tall of [218, 260, 330, 420]) for (const n of [1, 5, 12, 30]) {
    const l = walletLayout({ n, width, card: tall });
    for (let i = 0; i < n; i += 1) {
      const { y, s } = l.sunk(i);
      assert.ok(y + tall * s <= 244 * l.k - 12 * l.k, `${width}/${tall}/${n}/${i}`);
      assert.ok(y >= 12 * l.k - 1e-6 && s > 0);
    }
  }
  near(walletLayout({ n: 5, width: 408 }).sunk(0).s, 0.876, 1e-9);
});
test('位置：字很大（卡变高、天数那行变低）→ 放卡的地方跟着变高，「我还了」压不到钱包；最前面那张露到那一行下面', () => {
  const l = walletLayout({ n: 3, width: 408, card: 330, row: 210, strip: 78, pay: 60 });
  assert.equal(l.room, 330 + 16 + 60 + 32);
  near(-l.sit(0).y, 210 * 0.93 - 1, 0.6);
  near(l.sit(0).y - l.sit(1).y, 78, 1e-9);
});

test('位置：卡很高、天数那行却不低 → 最前面那张多露一点，后面那半不会从钱包底露出来', () => {
  for (const width of [288, 361, 408]) for (const card of [218, 260, 330, 420]) {
    const l = walletLayout({ n: 3, width, card });
    const { y, s } = l.sit(0);
    assert.ok(y + card * s <= 232 * l.k + 0.6, `${width}/${card}`);
  }
});

// ---------------- 帮手 ----------------
// 同真的：cards() 回复制品；改好才通知
function fakeStore(list) {
  const subs = new Set();
  return {
    list: [...list],
    cards() { return this.list.map((c) => ({ ...c })); },
    cardById(id) { const c = this.list.find((x) => x.id === id); return c && { ...c }; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    notify() { for (const fn of [...subs]) fn(); },
    update(id, patch) { this.list = this.list.map((c) => (c.id === id ? { ...c, ...patch } : c)); this.notify(); },
    add(c) { this.list = [...this.list, c]; this.notify(); },
    remove(id) { this.list = this.list.filter((c) => c.id !== id); this.notify(); },
  };
}
const memStorage = (init = { hidden: null }) => {
  const map = new Map(Object.entries(init).filter(([, v]) => v !== null));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
};
const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

/**
 * 挂好卡包页、进去、等钱包打开好了才跑 fn（enter: false＝只挂上）。low＝矮的手机。shown：眼睛开着（看得到金额）；reduce：减少动态效果。
 * 尺寸照真的给（一张卡 218 高、天数那行到 126）；p.moves＝每一段播过的动作 [哪个元素的 class, 第一格, 时间, 晚多久]。
 */
async function page(t, { cards = SIX, shown = true, reduce = false, low = false, enter = true, read: onRead = () => {} } = {}, fn) {
  const keep = [globalThis.matchMedia, globalThis.ResizeObserver];
  globalThis.matchMedia = (q) => ({ matches: (reduce && /reduced-motion/.test(q)) || (low && q === '(max-height: 700px)') });
  const seers = [];
  globalThis.ResizeObserver = class { constructor(f) { this.f = f; } observe(el) { seers.push([el, this.f]); } disconnect() {} };
  said();
  try {
    await withDom(t, async (ui) => {
      const { dom } = ui;
      const moves = [];
      const sizes = { width: 408, card: 218 };
      const mk = dom.doc.createElement;
      dom.doc.createElement = (tag) => {
        const el = mk(tag);
        const is = (c) => el.classList.contains(c);
        const prop = (k, get) => Object.defineProperty(el, k, { get, configurable: true });
        prop('clientWidth', () => sizes.width);
        prop('offsetHeight', () => (is('bkc') ? sizes.card : is('bkc-mid') || is('bkc-strip') ? 54 : is('wallet-pay') ? 48 : 64));
        prop('offsetTop', () => (is('bkc-mid') ? 72 : 0));
        el.animate = (f, o) => { moves.push({ who: el.className || el.tagName, el, from: f[0], frames: f, ms: o.duration, wait: o.delay }); return { cancel() {}, finished: Promise.resolve() }; };
        return el;
      };
      const screen = dom.mk('section');
      const title = dom.mk('h1');
      title.className = 'large-title';
      title.append('卡包');
      const content = dom.mk('div');
      content.className = 'screen-content';
      screen.append(title, content);
      dom.doc.body.append(screen);
      const store = fakeStore(cards);
      const all = store.cards;
      store.cards = () => { onRead(); return all.call(store); };
      const storage = memStorage();
      setHiddenAll(storage, !shown);
      const badges = [];
      const opened = [];
      const paid = [];
      const p = {
        ...ui, screen, store, storage, badges, opened, paid, moves, sizes,
        pay: (c) => { store.update(c.id, { paid_through: cardState(c, TODAY).payTarget }); },
        open: () => {},
      };
      p.cards = mountCards(screen, store, {
        storage, onBadge: (n) => badges.push(n),
        onOpenCard: (...a) => { opened.push(a); return p.open(...a); },
        onPay: (c, more) => { paid.push(c.name); p.more = more; return p.pay(c, more); },
      });
      const q = (s) => screen.querySelector(s);
      p.q = q;
      p.root = q('.wallet');
      p.list = q('.wallet-cards');
      p.rows = () => p.list.children;
      p.name = (li) => li.querySelector('.bkc-name').textContent;
      /** 画面上由后到前（看 z-index；元素的先后要等动完才搬）。 */
      p.names = () => [...p.rows()].sort((a, b) => a.style.zIndex - b.style.zIndex).map(p.name);
      p.inPage = () => p.rows().map(p.name);
      p.row = (name) => p.rows().find((li) => p.name(li) === name);
      p.front = () => p.names().at(-1);
      p.out = () => { const li = p.rows().find((x) => x.classList.contains('is-out')); return li ? p.name(li) : null; };
      p.hit = (name) => p.row(name).querySelector('.bkc-hit');
      p.to = (name) => { const m = /^translate3d\(0, (-?[\d.]+)px, 0\) scale\(([\d.]+)\)$/.exec(p.row(name).style.transform); return [Math.round(+m[1] * 10) / 10, Math.round(+m[2] * 1000) / 1000]; };
      p.shut = () => p.root.classList.contains('is-shut');
      p.payBtn = () => ui.live('.wallet-pay');
      p.tap = (name) => { assert.ok(dom.reachable(p.hit(name)), `${name} 要按得到`); fire(p.hit(name), 'click'); };
      p.wallet = () => fire(ui.one('.wallet-tap'), 'click');
      p.tapPay = () => { const [b] = p.payBtn(); assert.ok(b, '抽出来的那张要有「我还了」'); fire(b, 'click'); };
      p.strip = (name) => p.row(name).querySelector('.bkc-strip').textContent;
      p.face = (name) => p.row(name).querySelector('.bkc-face').textContent;
      p.stamped = (name) => p.row(name).classList.contains('is-paid');
      p.count = () => [q('.wallet-num').querySelectorAll('.roll-on').map((x) => x.textContent).join(''), q('.wallet-of').textContent, q('.wallet-label').textContent].join(' ');
      p.gated = () => p.payBtn().map((b) => b.getAttribute('aria-disabled') === 'true');
      p.size = (o) => { Object.assign(sizes, o); for (const [, f] of seers) f([]); };
      p.wait = async (ms) => { for (let i = 0; i < ms; i += 1) ui.tick(1); await flush(); }; // 一格一格走：假时钟一次跳过去，中间才设的计时器会晚到
      await flush();
      if (enter) { p.cards.enter(); await p.wait(1500); moves.length = 0; said(); }
      await fn(p);
    }, NOW);
  } finally { [globalThis.matchMedia, globalThis.ResizeObserver] = keep; }
}
const moved = (p) => p.moves.splice(0).map((m) => m.who);

// ---------------- 样子和顺序 ----------------
test('排法：越急越前面；最前面那张摊开，后面的一条一条；没设到期日的在最后面；元素的先后（读屏的顺序）也一样', async (t) => {
  await page(t, {}, async (p) => {
    const want = ['GXBank', 'UOB', '新家', 'Maybank', 'Public Bank 车贷', 'CIMB Bank'];
    assert.deepEqual([p.names(), p.inPage()], [want, want]);
    assert.deepEqual(p.rows().map((li) => [li.classList.contains('is-strip'), li.classList.contains('is-face')]),
      [[true, false], [true, false], [true, false], [true, false], [true, false], [false, true]]);
    assert.equal(p.list.getAttribute('role'), 'list');
    const l = walletLayout({ n: 6, width: 408 });
    want.forEach((name, i) => assert.deepEqual(p.to(name), [Math.round(l.sit(5 - i).y * 10) / 10, Math.round(l.sit(5 - i).s * 1000) / 1000], name));
    assert.equal(p.root.style.getPropertyValue('--room'), '314px');
    assert.doesNotMatch(p.screen.textContent, /其他|共 \d|这几天不用还|这期都还了|没有要还的|下一笔/);
  });
});

test('一条和摊开的字：logo、名字、类型、右边那句；摊开＝小牌、大字、金额；抽出来才看得到的规则和卡号', async (t) => {
  await page(t, {}, async (p) => {
    assert.deepEqual(p.names().map(p.strip), ['GXBankDebit**** 0417', 'UOBCredit还有 18 天', '新家房贷还有 14 天', 'MaybankCredit还有 2 天', 'Public Bank 车贷今天到期', 'CIMB BankCredit已过 6 天']);
    assert.equal(p.face('CIMB Bank'), 'CIMB BankCredit过期了已过6天每月 12 号4364 **** 0921');
    assert.equal(p.face('Public Bank 车贷'), 'Public Bank 车贷今天到期RM 1,250.00 / 月每月 18 号');
    assert.equal(p.face('GXBank'), 'GXBankDebit4895 **** 0417没设到期日');
    const kind = (name) => p.row(name).querySelector('.bkc-tail').className.replace('bkc-tail', '').trim();
    assert.deepEqual(['GXBank', 'UOB', 'Maybank', 'Public Bank 车贷', 'CIMB Bank'].map(kind), ['', '', 'is-near', 'is-near', 'is-over']);
    assert.ok(p.row('CIMB Bank').querySelector('.bkc-tag').classList.contains('is-over'));
    // 大约几个字宽（css 用来缩字）：大字「6」＋前后的字；一条「已过 6 天」＋名字至少 4 个字
    const k = (name) => ['--k', '--sk'].map((x) => Number(p.row(name).style.getPropertyValue(x)).toFixed(2));
    assert.deepEqual([k('CIMB Bank'), k('Public Bank 车贷'), k('新家')], [['2.15', '8.25'], ['4.00', '8.00'], ['2.80', '6.90']]);
  });
  await page(t, { cards: [MAY, HL] }, async (p) => {
    assert.match(p.face('Maybank'), /最先要还/);
    assert.ok(!p.row('Maybank').querySelector('.bkc-tag').classList.contains('is-over'));
    assert.equal(p.row('新家').querySelector('.bkc-tag').hidden, true);
  });
});

test('还了的卡：有印章（写哪个月）、小牌前面有勾、金额那格先淡掉不拿走；没还的印章淡掉、不写月份', async (t) => {
  await page(t, { cards: [{ ...HL, paid_through: '2027-01' }, MAY] }, async (p) => {
    assert.deepEqual([p.stamped('新家'), p.stamped('Maybank')], [true, false]);
    assert.equal(p.row('新家').querySelector('.bkc-stamp').textContent, '已还1 月');
    assert.equal(p.row('Maybank').querySelector('.bkc-stamp').textContent, '已还');
    const ticks = (name) => ['.bkc-tag', '.bkc-tail'].map((s) => p.row(name).querySelectorAll(`${s} > svg`).length);
    assert.deepEqual([ticks('新家'), ticks('Maybank')], [[1, 1], [0, 0]]);
    assert.match(p.face('新家'), /下次 2 月 1 号RM 2,380\.00 \/ 月每月 1 号RM 2,380\.00/); // 中间的「·」是 css 画的
  });
});

test('logo 和颜色：看名字里有没有写银行（自己打的名字也算）；没有银行的是黑卡，放自己的图示', async (t) => {
  await page(t, { cards: [...SIX, card('c-ins', 'Great Eastern', '保险', 9, '2026-12')] }, async (p) => {
    const look = (name) => {
      const li = p.row(name);
      const imgs = li.querySelectorAll('img');
      assert.equal(li.querySelectorAll('.bkc-tile').length, 2, '一条和摊开各一块');
      return [imgs.map((i) => i.getAttribute('src')), li.querySelectorAll('.bkc-tile').every((x) => x.classList.contains('is-dark')),
        ['--lit', '--main', '--deep', '--cink', '--csub', '--wave'].map((k) => li.style.getPropertyValue(k))];
    };
    const inks = (c, wave = c[2]) => [...c, wave]; // 卡面的光平常就是深色，只有 Maybank 另外写
    const src = (code) => [`./icons/banks/${code}.webp`, `./icons/banks/${code}.webp`];
    assert.deepEqual(look('CIMB Bank'), [src('cimb'), false, inks(bankOf('CIMB Bank').card)]);
    assert.deepEqual(look('Public Bank 车贷'), [src('pbb'), false, inks(bankOf('Public Bank').card)]);
    assert.deepEqual(look('新家'), [[], true, inks(BLACK_CARD)]);
    assert.deepEqual(look('Great Eastern'), [[], true, inks(BLACK_CARD)]);
    assert.deepEqual(look('Maybank'), [src('mbb'), false, inks(bankOf('Maybank').card, '#EE9A00')]);
    assert.deepEqual(rulesOf('.bkc-wave').map((b) => b.trim()), ['fill: var(--wave); fill-opacity: var(--waveo);']);
    // 字是深色的卡（Maybank 黄）另外标出来：光、小牌、印章的颜色不一样
    assert.deepEqual(['Maybank', 'CIMB Bank', '新家'].map((n) => p.row(n).classList.contains('is-light')), [true, false, false]);
    // 改了名字（银行变了）马上换
    p.store.update('c-hl', { name: 'RHB 房贷' });
    assert.deepEqual(look('RHB 房贷'), [src('rhb'), false, inks(bankOf('RHB Bank').card)]);
    p.store.update('c-hl', { name: '新家' });
    assert.deepEqual(look('新家'), [[], true, inks(BLACK_CARD)]);
    // Credit 自己打的名字也认；换成别家，Maybank 的光不会留着
    p.store.update('c-may', { name: 'Maybank Visa' });
    assert.deepEqual(look('Maybank Visa'), [src('mbb'), false, inks(bankOf('Maybank').card, '#EE9A00')]);
    p.store.update('c-may', { name: 'CIMB 副卡' });
    assert.deepEqual(look('CIMB 副卡'), [src('cimb'), false, inks(bankOf('CIMB Bank').card)]);
    p.store.update('c-may', { name: '备用卡' });
    assert.deepEqual(look('备用卡'), [[], true, inks(BLACK_CARD)]);
    // 光的渐层编号每张不同（同一页重复的编号，拿掉一张别张就没有光）
    const ids = p.list.querySelectorAll('linearGradient').map((g) => g.getAttribute('id'));
    assert.equal(ids.length, p.rows().length);
    assert.equal(new Set(ids).size, ids.length);
  });
});

test('字是深色的那几家，画面和颜色表认的是同一批（两边各有各的判断）', async (t) => {
  const all = BANKS.map((b) => card(`b-${b.code}`, b.name, '借记卡', null, ''));
  await page(t, { cards: all }, async (p) => {
    const dark = (hex) => ratio(parse(hex).rgb, [255, 255, 255]) > 7;
    const want = BANKS.filter((b) => dark(b.card[3])).map((b) => b.code).sort();
    assert.deepEqual(BANKS.filter((b) => p.row(b.name).classList.contains('is-light')).map((b) => b.code).sort(), want);
    assert.deepEqual(want, ['BM', 'BSN', 'CBP', 'KFH', 'MBB', 'SME']);
  });
});

test('同名同类型的两张：类型后面加后 4 位；眼睛关着不写出来', async (t) => {
  const two = [card('a', 'Maybank', '信用卡', 20, '2026-11', { last4: '1111' }), card('b', 'maybank', '信用卡', 25, '2026-11', { last4: '2222' }), UOB];
  await page(t, { cards: two }, async (p) => {
    assert.deepEqual(p.rows().map((li) => li.querySelector('.bkc-type').textContent), ['Credit', 'Credit 2222', 'Credit 1111']);
    setHiddenAll(p.storage, true);
    assert.doesNotMatch(p.list.textContent, /1111|2222/);
  });
});

test('眼睛关着：卡号、金额换成点点，天数、上面的数字看得到；按眼睛马上换；读屏念「已隐藏」', async (t) => {
  await page(t, { shown: false }, async (p) => {
    p.tap('CIMB Bank');
    assert.doesNotMatch(p.list.textContent, /4364|0921|0417|1,250/);
    assert.match(p.strip('GXBank'), new RegExp(`\\*{4} ${MASK}$`));
    assert.match(p.strip('UOB'), /还有 18 天/);
    assert.equal(p.count(), '0 / 5 这期还了');
    assert.match(p.hit('CIMB Bank').getAttribute('aria-label'), /已隐藏$/);
    const at = p.rows().map((li) => li.style.transform + li.style.transition);
    p.moves.length = 0;
    fire(p.one('.cards-eye'), 'click');
    assert.deepEqual([p.rows().map((li) => li.style.transform + li.style.transition), p.moves.length], [at, 0], '只换字，不动');
    assert.match(p.face('CIMB Bank'), /4364 \*{4} 0921/);
    assert.equal(p.cards.amountsHidden(), false);
    assert.equal(readHidden(p.storage), false);
    p.storage.setItem = () => { throw new Error('存不了'); };
    fire(p.one('.cards-eye'), 'click');
    assert.equal(p.cards.amountsHidden(), true, '存不进去也跟画面一样');
    assert.doesNotMatch(p.list.textContent, /4364|0921/);
  });
});

// ---------------- 上面的数字 ----------------
test('上面的数字：分母＝有设到期日的、分子＝这期还了的；全部还完换一句；一张到期日都没设就不出现', async (t) => {
  await page(t, {}, async (p) => {
    assert.equal(p.count(), '0 / 5 这期还了');
    p.store.update('c-may', { paid_through: '2026-12' });
    assert.equal(p.count(), '1 / 5 这期还了');
    assert.deepEqual([p.q('.wallet-count').getAttribute('role'), p.q('.wallet-count').getAttribute('aria-label')], ['img', '这期还了 1 张，一共 5 张']);
    const roll = p.moves.filter((m) => m.who === 'roll-col');
    assert.deepEqual(roll.map((m) => m.ms), [560]);
  });
  await page(t, { cards: [{ ...HL, paid_through: '2027-01' }, { ...UOB, paid_through: '2027-01' }, GX] }, async (p) => {
    assert.equal(p.count(), '2 / 2 这期都还完了');
    assert.equal(p.q('.bot').getAttribute('data-mood'), 'smile', '全部还完，圆扣一直笑');
    await p.wait(5000);
    assert.equal(p.q('.bot').getAttribute('data-mood'), 'smile');
    p.tap('UOB');
    assert.equal(p.q('.bot').getAttribute('data-mood'), null, '抽着一张：往上看，不笑');
    p.wallet();
    assert.equal(p.q('.bot').getAttribute('data-mood'), 'smile');
    p.size({ width: 0 });
    assert.equal(p.q('.bot').getAttribute('data-mood'), null, '看不到了就停');
  });
  await page(t, { cards: [GX] }, async (p) => {
    assert.ok(p.q('.wallet-count').classList.contains('is-none'));
    assert.equal(p.q('.wallet-count').getAttribute('aria-hidden'), 'true');
    p.store.add(MAY);
    assert.ok(!p.q('.wallet-count').classList.contains('is-none'));
    assert.equal(p.q('.wallet-count').getAttribute('aria-hidden'), null);
  });
});

test('上面的数字：还没进来、在别的分页时直接换，不滚', async (t) => {
  const rolls = (p) => p.moves.filter((m) => m.who === 'roll-col').length;
  await page(t, { enter: false }, async (p) => {
    p.store.update('c-may', { paid_through: '2026-12' });
    assert.deepEqual([p.count(), rolls(p)], ['1 / 5 这期还了', 0]);
    p.cards.enter();
    await p.wait(1500);
    p.size({ width: 0 });
    p.store.update('c-may', { paid_through: '2026-11' });
    assert.deepEqual([p.count(), rolls(p)], ['0 / 5 这期还了', 0]);
  });
});

test('小红点：快到期、过期还没还的有几张；还了、跨日回到 App 都重算', async (t) => {
  await page(t, { enter: false }, async (p) => {
    assert.deepEqual(p.badges, [3]);
    p.store.update('c-may', { paid_through: '2026-12' });
    assert.equal(p.badges[p.badges.length - 1], 2);
    p.tick(11 * 86400000); // 12-29：新家 1 月 1 号，还有 3 天
    p.dom.doc.fire('visibilitychange');
    assert.equal(p.badges[p.badges.length - 1], 3);
  });
});

// ---------------- 进来 ----------------
test('第一次进来：合着停 150 才打开；之后每次进来：已经开着，卡从里面升起来，没有流光', async (t) => {
  await page(t, { enter: false }, async (p) => {
    p.cards.enter();
    assert.deepEqual([p.shut(), p.live('.bkc-hit').length], [true, 0]);
    assert.deepEqual(p.to('CIMB Bank'), [33, 0.876]);
    await p.wait(149);
    assert.equal(p.shut(), true);
    await p.wait(1);
    assert.equal(p.shut(), false);
    const front = p.row('CIMB Bank').style.transition;
    assert.match(front, /^transform 720ms .* 400ms$/, '最后面的先，每张隔 42：最前面那张 190＋42×5');
    assert.match(p.row('GXBank').style.transition, /^transform 720ms .* 190ms$/);
    assert.ok(moved(p).includes('wallet-glow'));
    p.cards.enter();
    assert.equal(p.shut(), false);
    assert.match(p.row('CIMB Bank').style.transition, /^transform 460ms .* 120ms$/);
    assert.deepEqual(moved(p), []);
  });
});

test('第一次进来还没打开就按钱包：马上开，不会一开又合上；按「＋」也一样，关掉以后是开着的', async (t) => {
  await page(t, { enter: false }, async (p) => {
    p.cards.enter();
    await p.wait(50);
    p.wallet();
    assert.equal(p.shut(), false);
    await p.wait(1000);
    assert.equal(p.shut(), false);
  });
  await page(t, { enter: false }, async (p) => {
    p.cards.enter();
    fire(p.one('.cards-add'), 'click');
    assert.equal(p.shut(), false);
  });
});

test('第一次进来还没打开，别台就把卡删光了：空的钱包合着，不会自己打开', async (t) => {
  await page(t, { cards: [MAY], enter: false }, async (p) => {
    p.cards.enter();
    await p.wait(50);
    p.store.remove(MAY.id);
    await p.wait(1500);
    assert.ok(p.shut() && p.root.classList.contains('is-empty'));
  });
});
test('四十几张：后面的卡再多，也不会盖到钱包的前片（40）、圆扣、「我还了」', async (t) => {
  const many = Array.from({ length: 45 }, (_, i) => ({ ...GX, id: `many-${i}`, name: `卡 ${i}` }));
  await page(t, { cards: many }, async (p) => {
    const z = p.rows().map((li) => Number(li.style.zIndex));
    assert.equal(z.length, 45);
    assert.ok(z.every((v, i) => v < 40 && v >= 2 && (i === 0 || v >= z[i - 1])), z.join());
  });
});
test('合上、再打开：卡都沉进去、按不到、读不到；读屏念的字跟着换', async (t) => {
  await page(t, {}, async (p) => {
    const label = () => p.one('.wallet-tap').getAttribute('aria-label');
    assert.equal(label(), '合上钱包');
    p.wallet();
    assert.deepEqual([p.shut(), label(), p.live('.bkc-hit').length], [true, '打开钱包', 0]);
    assert.ok(p.rows().every((li) => li.inert === true));
    assert.deepEqual(p.to('CIMB Bank'), [33, 0.876]);
    assert.match(p.q('.wallet-body').style.transform, /translate3d\(0, -152px, 0\) scale\(0\.94\)/);
    p.wallet();
    assert.deepEqual([p.shut(), label(), p.live('.bkc-hit').length], [false, '合上钱包', 6]);
  });
});

test('离开、切到 Pocket（那块没有宽度了）：抽着的安静放回去；回来开着、照到期日排', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('UOB');
    p.size({ width: 0 });
    p.moves.length = 0;
    p.size({ width: 408 });
    assert.deepEqual([p.out(), p.shut(), p.front()], [null, false, 'CIMB Bank']);
    assert.deepEqual([p.row('UOB').style.transition, moved(p)], ['none', []]);
  });
});

test('在别的分页时字放大了：切进来那一下就照新的大小排', async (t) => {
  await page(t, { enter: false }, async (p) => {
    p.sizes.card = 300;
    p.cards.enter();
    await p.wait(1500);
    p.tap('CIMB Bank');
    assert.deepEqual(p.to('CIMB Bank'), [-396, 1]);
  });
});

test('转方向、改字级：位置马上照新的大小排，不慢慢滑；大小没变的通知不会打断正在动的', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('UOB');
    assert.deepEqual(p.rows().filter((li) => li.classList.contains('is-strip')).length, 0, '沉进去的没有字');
    const was = p.row('UOB').style.transition;
    p.size({});
    assert.equal(p.row('UOB').style.transition, was);
    p.size({ width: 343, card: 300 });
    assert.deepEqual([p.row('UOB').style.transition, p.to('UOB')], ['none', [-396, 1]]);
    assert.equal(p.q('.wallet-pay').style.top, '-80px');
  });
});

// ---------------- 抽出来、放回去、打开 ----------------
test('点卡：那张抽出来、其他沉回去，不会改顺序；念一声；不打开。再点抽出来的才打开', async (t) => {
  await page(t, {}, async (p) => {
    const order = p.names();
    p.tap('UOB');
    assert.equal(p.out(), 'UOB');
    assert.deepEqual(p.to('UOB'), [-314, 1]);
    assert.deepEqual(p.names(), order);
    assert.equal(p.to('CIMB Bank')[1], 0.876);
    assert.equal(said(), 'UOB 抽出来了');
    assert.equal(p.opened.length, 0);
    assert.deepEqual(p.payBtn().map((b) => b.getAttribute('aria-label')), ['UOB 我还了']);
    assert.deepEqual(p.live('.bkc-hit').length, 1, '沉在里面的按不到');
    p.tap('UOB');
    assert.equal(p.opened.length, 1);
    assert.equal(p.opened[0][0].id, 'c-uob');
    assert.deepEqual(Object.keys(p.opened[0][1]).sort(), ['onUndone', 'onUnpaid']);
    assert.equal(p.out(), 'UOB', '打开编辑：抽着的不动');
  });
});

// ---------------- 按到期提醒进来：替他抽那张（v5.9.1） ----------------
const REST = 150 + 1200; // 合着停 150，再等六张都停好
test('按到期提醒进来：钱包照平常整个打开，卡都停好了才抽今天到期那张（不是排最前面、过期 6 天的），「我还了」马上按得到', async (t) => {
  await page(t, { enter: false }, async (p) => {
    p.cards.remind();
    assert.equal(p.shut(), true);
    await p.wait(150);
    assert.equal(p.shut(), false);
    assert.match(p.row('CIMB Bank').style.transition, /^transform 720ms .* 400ms$/, '打开的动作跟平常一样');
    await p.wait(REST - 151);
    assert.deepEqual([p.out(), said()], [null, '']);
    await p.wait(1);
    assert.deepEqual([p.out(), said()], ['Public Bank 车贷', 'Public Bank 车贷抽出来了']);
    assert.deepEqual([p.opened.length, p.payBtn().length], [0, 1]);
    p.tapPay();
    assert.deepEqual(p.paid, ['Public Bank 车贷']);
  });
});

test('自己抽的跟用手点的是同一个动作：每张卡去哪里、播了哪些、多久，全部一样', async (t) => {
  const look = (p) => [p.moves.splice(0).map((m) => [m.who, m.frames, m.ms, m.wait]), [...p.rows()].map((r) => [p.name(r), r.style.transform, r.style.transition, r.className]), p.names(), said()];
  let hand;
  await page(t, { enter: false }, async (p) => { p.cards.enter(); await p.wait(REST); look(p); p.tap('Public Bank 车贷'); hand = look(p); });
  await page(t, { enter: false }, async (p) => { p.cards.remind(); await p.wait(REST - 1); look(p); await p.wait(1); assert.deepEqual(look(p), hand); });
});

test('一次只抽一张、只抽这一次：盖章插回去以后不抽下一张；切走再回来也不抽', async (t) => {
  await page(t, { enter: false }, async (p) => {
    p.cards.remind();
    await p.wait(REST);
    p.tapPay();
    await flush();
    await p.wait(6000);
    assert.deepEqual([p.out(), p.stamped('Public Bank 车贷')], [null, true]);
    said();
    p.cards.enter();
    await p.wait(6000);
    assert.deepEqual([p.out(), said()], [null, '']);
  });
});

test('抽以前他先碰了画面、按了键、离开了 App、有面板或阻挡画面、已经不在这一页 → 不抽，钱包照平常开着', async (t) => {
  const layer = (p) => { const el = p.dom.mk('div'); p.dom.doc.body.append(el); return pushLayer({ element: el }); };
  const stops = {
    碰了画面: (p) => p.dom.doc.fire('pointerdown'),
    '读屏按了（只有 click）': (p) => p.dom.doc.fire('click'),
    按了键: (p) => p.dom.doc.fire('keydown'),
    '切到别的 App 又回来': (p) => { for (const off of [true, false]) { p.dom.doc.hidden = off; p.dom.doc.visibilityState = off ? 'hidden' : 'visible'; p.dom.doc.fire('visibilitychange'); } },
    面板还开着: layer,
    阻挡画面: (p) => { const el = p.dom.mk('div'); el.setAttribute('data-db-closed', ''); p.dom.doc.body.append(el); },
    已经在别的分页: (p) => { p.screen.hidden = true; },
  };
  for (const [name, stop] of Object.entries(stops)) for (const when of [50, REST - 10]) {
    await page(t, { enter: false }, async (p) => {
      let done = false;
      p.cards.remind().then(() => { done = true; });
      await p.wait(when);
      stop(p);
      await p.wait(REST - when);
      assert.deepEqual([p.out(), p.shut(), said(), done], [null, false, '', true], `${name}（${when}）`);
      await p.wait(5000);
      assert.equal(p.out(), null, name);
    });
  }
});

test('按提醒打开 App 时画面从看不到变成看得到，不算离开：照样抽', async (t) => {
  await page(t, { enter: false }, async (p) => {
    p.cards.remind();
    await p.wait(100);
    p.dom.doc.fire('visibilitychange');
    await p.wait(REST - 100);
    assert.equal(p.out(), 'Public Bank 车贷');
  });
});

test('等的时候同步进来：照最新的抽——那张别台还了就抽下一张；都没有要还的就不抽、不出声', async (t) => {
  await page(t, { enter: false }, async (p) => {
    p.cards.remind();
    await p.wait(300);
    p.store.update('c-pb', { paid_through: '2026-12' });
    await p.wait(REST - 300);
    assert.equal(p.out(), 'Maybank');
  });
  for (const cards of [[HL, UOB, GX], []]) await page(t, { cards, enter: false }, async (p) => {
    p.cards.remind();
    await p.wait(5000);
    assert.deepEqual([p.out(), said(), p.shut()], [null, '', cards.length === 0]);
  });
});

test('二十张：等最后一张也停了才抽', async (t) => {
  const cards = [PB, ...Array.from({ length: 19 }, (_, i) => card(`c-${i}`, `卡 ${String(i).padStart(2, '0')}`, '信用卡', 5, '2026-12'))];
  await page(t, { cards, enter: false }, async (p) => {
    p.cards.remind();
    await p.wait(150 + 900 + 42 * 20 - 1);
    assert.equal(p.out(), null);
    await p.wait(1);
    assert.equal(p.out(), 'Public Bank 车贷');
  });
});

test('减少动态效果：一叫就已经是抽好的样子，没有动作；读屏照样念', async (t) => {
  await page(t, { reduce: true, enter: false }, async (p) => {
    let done = false;
    p.cards.remind().then(() => { done = true; });
    assert.deepEqual([p.out(), p.shut(), p.payBtn().length, said(), p.moves], ['Public Bank 车贷', false, 1, 'Public Bank 车贷抽出来了', []]);
    await flush();
    assert.equal(done, true);
    await p.wait(3000);
    assert.equal(p.out(), 'Public Bank 车贷');
  });
});

test('完整对账等的那个：卡抽好（动作全部播完）才放行；没有要抽的，钱包停好就放行', async (t) => {
  for (const [cards, ms] of [[SIX, REST + 1010], [[HL, UOB, GX, card('a', '甲', '信用卡', 5, '2026-12'), card('b', '乙', '信用卡', 5, '2026-12'), card('c', '丙', '信用卡', 5, '2026-12')], REST]]) {
    await page(t, { cards, enter: false }, async (p) => {
      let done = false;
      p.cards.remind().then(() => { done = true; });
      if (ms > REST) await p.wait(REST);
      await p.wait((ms > REST ? ms - REST : ms) - 1);
      assert.equal(done, false);
      await p.wait(1);
      assert.equal(done, true);
      const longest = Math.max(0, ...p.moves.filter((m) => !/dot|ring/.test(m.who)).map((m) => m.ms + (m.wait || 0)));
      assert.ok(longest <= 1010, `最久的一段 ${longest}`);
    });
  }
});

test('一张卡都没有：完整对账不用等', async (t) => {
  await page(t, { cards: [], enter: false }, async (p) => {
    let done = false;
    p.cards.remind().then(() => { done = true; });
    await p.wait(1);
    assert.equal(done, true);
  });
});

test('抽的时候出错：只记种类，等它的完整对账照样放行；用完的监听都拿掉', async (t) => {
  const kinds = ['pointerdown', 'click', 'keydown', 'visibilitychange'];
  const count = (p) => kinds.map((k) => p.dom.docListeners(k));
  let plain; // 平常进来的那次有几个（圆扣自己也会挂）
  await page(t, { enter: false }, async (p) => { p.cards.enter(); await p.wait(REST); plain = count(p); });
  await page(t, { enter: false }, async (p) => {
    p.q('.wallet-count').scrollIntoView = () => { throw new TypeError('秘密'); };
    const before = count(p);
    let done = false;
    p.cards.remind().then(() => { done = true; });
    assert.deepEqual(count(p), before.map((n) => n + 1));
    await p.wait(REST);
    assert.deepEqual([p.logs, done, count(p)], [['[cards] 按提醒进来没抽好：TypeError'], true, plain]);
    p.logs.length = 0;
  });
});

test('等的时候画面丢错（钱包收掉了）：不抽、不念「抽出来了」', async (t) => {
  await page(t, { enter: false }, async (p) => {
    p.cards.remind();
    await p.wait(300);
    const mk = p.dom.doc.createElement;
    p.dom.doc.createElement = () => { throw new RangeError('秘密'); };
    p.store.add(card('c-x', '新的', '信用卡', 28, '2026-12'));
    p.dom.doc.createElement = mk;
    await p.wait(REST);
    assert.deepEqual([p.logs, said()], [['[cards] 画不出来：RangeError'], '']);
    p.logs.length = 0;
  });
});

test('抽着的时候：按钱包、按旁边空白都是放回去，回到照到期日的位置；没抽着时没有那块空白', async (t) => {
  await page(t, {}, async (p) => {
    const order = p.names();
    assert.equal(p.live('.wallet-rest').length, 0);
    p.tap('GXBank');
    assert.equal(p.payBtn().length, 0, '没设到期日：没有「我还了」');
    assert.equal(p.one('.wallet-tap').getAttribute('aria-label'), '把卡放回去');
    p.wallet();
    assert.deepEqual([p.out(), p.shut(), p.names()], [null, false, order]);
    assert.match(p.row('GXBank').style.transition, /^transform 500ms/);
    assert.match(p.row('CIMB Bank').style.transition, /^transform 680ms .* 220ms$/);
    p.tap('UOB');
    const rest = p.one('.wallet-rest');
    assert.deepEqual([rest.getAttribute('aria-hidden'), rest.getAttribute('tabindex')], ['true', '-1']);
    fire(rest, 'click');
    assert.equal(p.out(), null);
  });
});

test('抽着的时候改了日期：先不动，放回去才到新的位置；「最先要还」跟着最急的那张', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('CIMB Bank');
    p.store.update('c-cimb', { due_day: 30, start_on: TODAY, paid_through: '' });
    assert.deepEqual([p.front(), p.out()], ['CIMB Bank', 'CIMB Bank']);
    assert.match(p.face('Public Bank 车贷'), /最先要还/);
    p.wallet();
    assert.equal(p.front(), 'Public Bank 车贷');
    await p.wait(1200);
    assert.deepEqual(p.inPage(), p.names(), '动完了，元素的先后也搬好');
  });
});

test('动作：抽一张＝那张 600、歪一下、流光、皮往外倾、卡面的光、圆扣往上看；连着抽，歪的方向相反', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tap('新家');
    assert.match(p.row('新家').style.transition, /^transform 600ms .* 0ms$/);
    assert.match(p.row('Public Bank 车贷').style.transition, /^transform 460ms .* 0ms$/);
    assert.match(p.row('Maybank').style.transition, /^transform 460ms .* 16ms$/);
    assert.equal(p.q('.bot-eyes').style.transform, 'translate(0%, -32%)');
    const by = (who) => p.moves.filter((m) => m.who === who);
    const tilt = by('bkc-in')[0];
    assert.deepEqual([tilt.ms, by('wallet-glow')[0].ms, by('wallet-glow')[0].wait, by('wallet-front')[0].ms, by('bkc-gl')[0].ms, by('bkc-gl')[0].wait], [660, 950, 60, 700, 800, 120]);
    p.wallet();
    assert.equal(p.q('.bot-eyes').style.transform, 'translate(0%, 0%)');
    await p.wait(1100);
    p.moves.length = 0;
    p.tap('Maybank');
    assert.notEqual(by('bkc-in')[0].frames[1].transform, tilt.frames[1].transform);
  });
});

test('动作：流光、外倾还没播完就按别的：不重播、不半路切掉；播完以后才再扫', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tap('新家');
    p.moves.length = 0;
    await p.wait(300);
    p.wallet();
    assert.deepEqual(moved(p), []);
    await p.wait(1000);
    p.tap('新家');
    assert.ok(moved(p).includes('wallet-glow'));
  });
});

test('减少动态效果：没有流光、不歪、圆扣不跳、卡不滑；印章直接出现，900 以后放回去；第一次进来马上打开', async (t) => {
  await page(t, { cards: [PB, MAY, HL], reduce: true, enter: false }, async (p) => {
    p.cards.enter();
    await p.wait(0);
    p.tick(0);
    assert.equal(p.shut(), false);
    p.tap('Public Bank 车贷');
    p.tapPay();
    await flush();
    p.tick(0);
    assert.equal(p.stamped('Public Bank 车贷'), true);
    await p.wait(899);
    assert.equal(p.out(), 'Public Bank 车贷');
    await p.wait(1);
    assert.equal(p.out(), null);
    assert.deepEqual(moved(p).filter((w) => !/roll/.test(w)), []);
    fire(p.one('.cards-add'), 'click');
    p.store.add({ ...UOB, id: 'c-n3', name: 'RHB Bank' });
    p.open = (c) => { if (c === null) p.store.add({ ...UOB, id: 'c-n4', name: 'HSBC' }); };
    fire(p.one('.cards-add'), 'click');
    assert.equal(p.out(), 'HSBC');
    await p.wait(699);
    assert.equal(p.out(), 'HSBC');
    await p.wait(1);
    assert.equal(p.out(), null, '新加的也停短一点');
  });
});

test('抽出来的那张最上面在画面外 → 捲过去看得到', async (t) => {
  await page(t, {}, async (p) => {
    const seen = [];
    p.q('.wallet-count').scrollIntoView = (o) => seen.push([o.block, o.behavior]);
    p.tap('UOB');
    assert.deepEqual(seen, [['nearest', 'smooth']]);
    assert.equal(p.root.style.getPropertyValue('--reach'), '301px', '数字下面到「我还了」：19＋卡 218＋16＋按钮 48');
    p.size({ card: 300 });
    assert.equal(p.root.style.getPropertyValue('--reach'), '383px');
  });
  assert.match(rulesOf('.wallet-count', mine).join(), /scroll-margin: calc\(var\(--safe-top\) \+ 16px\) 0 calc\(var\(--reach\) \+ var\(--tabbar-total\) \+ var\(--safe-bottom\) \+ 16px\)/, '矮的手机、大字：「我还了」也要捲出来，不被导航挡住');
});

// ---------------- 读屏 ----------------
test('读屏：看得到的字不重复念；没抽出来的念「把 … 抽出来」、抽出来的念「打开 …」', async (t) => {
  await page(t, {}, async (p) => {
    for (const li of p.rows()) {
      for (const k of li.children) if (k.className !== 'bkc-hit') assert.equal(k.getAttribute('aria-hidden'), 'true', k.className);
    }
    assert.equal(p.hit('UOB').getAttribute('aria-label'), '把 UOB 抽出来，还有 18 天，Credit');
    assert.equal(p.hit('CIMB Bank').getAttribute('aria-label'), '把 CIMB Bank 抽出来，已过 6 天，Credit');
    p.tap('CIMB Bank');
    assert.equal(p.hit('CIMB Bank').getAttribute('aria-label'), '打开 CIMB Bank，Credit，已过 6 天，每月 12 号，4364 **** 0921');
    assert.equal(p.q('.wallet-bot').getAttribute('aria-hidden'), 'true');
    for (const i of p.q('.wallet-body').children) if (i.tagName === 'IMG') assert.equal(i.getAttribute('alt'), '');
  });
});

test('焦点（键盘、读屏）：按完「我还了」移到那张自己、放回去还在那张；用钱包放回去也回到那张；没在这里的焦点不抢', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    const at = () => p.dom.doc.activeElement;
    p.tap('Public Bank 车贷');
    p.payBtn()[0].focus();
    p.tapPay();
    await flush();
    assert.equal(at(), p.hit('Public Bank 车贷'));
    await p.wait(3000);
    assert.equal(at(), p.hit('Public Bank 车贷'));
    p.tap('Maybank');
    p.one('.wallet-tap').focus();
    p.wallet();
    assert.equal(at(), p.hit('Maybank'));
    p.tap('Maybank');
    p.one('.cards-eye').focus();
    p.tapPay();
    await flush();
    await p.wait(3000);
    assert.equal(at(), p.one('.cards-eye'));
  });
});

// ---------------- 一张卡都没有 ----------------
test('没有卡、矮的手机（iPhone SE）：钱包和那两行字一起往上 100，字才不会被导航盖住；有卡以后位置照旧', async (t) => {
  await page(t, { cards: [], low: true }, async (p) => {
    const y = () => p.q('.wallet-body').style.transform;
    assert.match(y(), /translate3d\(0, -322px, 0\) scale\(0\.94\)/);
    assert.ok(p.root.classList.contains('is-raised'), '字跟着钱包的 class 走：手机高度中途变了，两样也不会叠在一起');
    p.store.add(GX);
    assert.match(y(), /translate3d\(0, -152px, 0\)/);
    assert.match(p.q('.wallet-body').style.transition, /^transform 560ms/);
    assert.equal(p.root.classList.contains('is-raised'), false);
    await p.wait(200);
    p.store.remove('c-gx');
    assert.deepEqual([p.root.classList.contains('is-raised'), /, -322px,/.test(y())], [true, true], '删光了，又放回上面');
  });
  await page(t, { cards: [] }, async (p) => assert.equal(p.root.classList.contains('is-raised'), false));
  const px = (sel) => Number(/margin-top: (-\d+)px/.exec(rulesOf(sel)[0])[1]);
  assert.equal(px('.wallet.is-raised + .cards-empty'), px('.wallet + .cards-empty') - 100, '字跟钱包往上一样多');
});
test('没有卡：钱包合着放中间、圆扣闭眼，下面两行字；按钱包＝按「＋」；加了第一张就打开', async (t) => {
  await page(t, { cards: [] }, async (p) => {
    assert.ok(p.dom.visible(p.one('.cards-empty')));
    assert.deepEqual([p.shut(), p.root.hidden, p.rows().length], [true, false, 0]);
    assert.match(p.q('.wallet-body').style.transform, /translate3d\(0, -222px, 0\) scale\(0\.94\)/);
    assert.equal(p.one('.wallet-tap').getAttribute('aria-label'), '新增一张');
    p.wallet();
    assert.deepEqual(p.opened, [[null]]);
    p.store.add(GX);
    assert.match(p.q('.wallet-body').style.transition, /^transform 560ms/, '钱包从中间滑下来，不会一下子跳');
    assert.deepEqual([p.shut(), p.row('GXBank').style.transition], [true, 'none']);
    await p.wait(200);
    assert.equal(p.screen.querySelector('.cards-empty').hidden, true);
    assert.deepEqual([p.names(), p.shut()], [['GXBank'], false]);
    p.store.remove('c-gx');
    assert.deepEqual([p.shut(), p.rows().length, p.screen.querySelector('.cards-empty').hidden], [true, 0, false]);
    p.store.add(MAY);
    await p.wait(200);
    assert.deepEqual([p.names(), p.shut()], [['Maybank'], false], '又有卡了，再打开');
    p.store.remove('c-may');
    p.cards.enter();
    assert.equal(p.shut(), true, '空的钱包，再进来还是合着');
  });
});

// ---------------- 别台同步进来 ----------------
test('资料没变：节点一个都不换（焦点、读屏不跳）、位置不重写；变了一张只换那张；焦点在哪张就留在哪张', async (t) => {
  await page(t, {}, async (p) => {
    const nodes = () => p.rows().flatMap((li) => [li, ...li.querySelectorAll('span'), ...li.querySelectorAll('button')]);
    const was = nodes();
    p.tap('UOB');
    const move = p.row('UOB').style.transition;
    p.store.notify();
    p.cards.rerender();
    p.store.update('c-uob', { note: '看不到的备注' });
    assert.ok(nodes().length === was.length && nodes().every((x, i) => x === was[i]));
    assert.equal(p.row('UOB').style.transition, move);
    const keep = p.row('Maybank').querySelector('.bkc-name');
    p.hit('UOB').focus();
    p.store.update('c-uob', { name: 'Ryt Bank' });
    assert.equal(p.row('Maybank').querySelector('.bkc-name'), keep);
    assert.equal(p.dom.doc.activeElement, p.hit('Ryt Bank'));
    p.tap('Ryt Bank');
    assert.equal(p.opened[0][0].note, '看不到的备注', '点下去拿到的是最新的资料');
  });
});

test('同步改了顺序：安静地滑过去，不抽、不念、没有流光；元素的先后等动完才搬', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.store.update('c-pb', { paid_through: '2026-12' });
    assert.deepEqual(p.names(), ['Public Bank 车贷', '新家', 'Maybank']);
    assert.match(p.row('Maybank').style.transition, /^transform 680ms/);
    assert.deepEqual([p.out(), said(), moved(p).filter((w) => !/roll/.test(w))], [null, '', []]);
    assert.deepEqual(p.inPage(), ['新家', 'Maybank', 'Public Bank 车贷'], '还在动：先不搬');
    await p.wait(1199);
    assert.deepEqual(p.inPage(), ['新家', 'Maybank', 'Public Bank 车贷']);
    await p.wait(1);
    assert.deepEqual(p.inPage(), p.names());
  });
});

test('动到一半又按别的：元素的先后从最后那一次算起，不会在动到一半时搬', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.store.update('c-pb', { paid_through: '2026-12' });
    const was = p.inPage();
    await p.wait(800);
    p.tap('Maybank');
    await p.wait(1199);
    assert.deepEqual(p.inPage(), was);
    await p.wait(1);
    assert.deepEqual(p.inPage(), p.names());
    assert.notDeepEqual(p.inPage(), was);
  });
});

test('二十张：最后几张晚出发，等它们也停了才搬元素的先后（动到一半搬会跳）', async (t) => {
  const many = Array.from({ length: 20 }, (_, i) => ({ ...UOB, id: `c-${i}`, name: `卡 ${i}` }));
  await page(t, { cards: many }, async (p) => {
    p.store.update('c-7', { paid_through: '2026-11' });
    const was = p.inPage();
    const last = Math.max(...p.rows().map((li) => { const m = /transform (\d+)ms .* (\d+)ms$/.exec(li.style.transition); return +m[1] + +m[2]; }));
    assert.ok(last > 1200, String(last));
    await p.wait(last);
    assert.deepEqual(p.inPage(), was);
    await p.wait(400);
    assert.deepEqual(p.inPage(), p.names());
    assert.notDeepEqual(p.inPage(), was);
  });
});

test('抽着的时候别台删掉一张、多一张：抽着的不动；抽着的那张被删了：收掉，其他升起来', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('UOB');
    p.store.remove('c-may');
    p.store.add(card('c-ins', 'Great Eastern', '保险', 19, '2026-11'));
    assert.deepEqual([p.out(), p.row('Great Eastern').inert, p.rows().length], ['UOB', true, 6]);
    p.store.remove('c-uob');
    assert.deepEqual([p.out(), p.names(), p.payBtn().length], [null, ['GXBank', '新家', 'Great Eastern', 'Public Bank 车贷', 'CIMB Bank'], 0]);
    assert.ok(p.row('CIMB Bank').classList.contains('is-face'));
    p.store.add(UOB);
    assert.deepEqual(p.names(), ['GXBank', 'UOB', '新家', 'Great Eastern', 'Public Bank 车贷', 'CIMB Bank'], '回来的那张照到期日放');
  });
});

// ---------------- 新加一张 ----------------
const NEW = card('c-new', 'RHB Bank', '信用卡', 28, '2026-11', { updated_at: '2026-12-18T04:00:00.000Z' });
test('新加一张：面板还开着时先不画；关好了从下面上来（走在钱包前面），停到 1250，再插进照到期日的位置', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
    let layer;
    p.open = () => { layer = pushLayer(); };
    fire(p.one('.cards-add'), 'click');
    assert.deepEqual(p.opened, [[null]]);
    p.store.add(NEW);
    assert.deepEqual(p.names(), ['Maybank', 'Public Bank 车贷'], '面板挡着，先不画');
    assert.equal(p.badges[p.badges.length - 1], 2);
    const first = []; // 第一次量尺寸时的样子（量＝浏览器记下「从这里开始变」）
    const mk = document.createElement;
    document.createElement = (tag) => { const el = mk(tag); const { get } = Object.getOwnPropertyDescriptor(el, 'offsetHeight'); Object.defineProperty(el, 'offsetHeight', { configurable: true, get() { if (el.classList.contains('bkc')) first.push(el.classList.contains('is-face')); return get(); } }); return el; };
    layer.close();
    document.createElement = mk;
    assert.equal(first[0], true, '从头就是摊开的：字跟着卡一起上来，不是半路才淡出来');
    assert.deepEqual([p.out(), p.to('RHB Bank')], ['RHB Bank', [-314, 1]]);
    assert.equal(Number(p.row('RHB Bank').style.zIndex), 46);
    const up = p.moves.find((m) => m.who === 'bkc-in');
    assert.deepEqual([up.ms, up.from.opacity, /translateY\(470px\)/.test(up.from.transform)], [700, 0, true]);
    assert.equal(p.payBtn().length, 0, '还没插进去：先不给「我还了」');
    await p.wait(1249);
    assert.equal(p.out(), 'RHB Bank');
    await p.wait(1);
    assert.deepEqual([p.out(), p.names()], [null, ['RHB Bank', 'Maybank', 'Public Bank 车贷']]);
  });
});

test('新加的还停着就按它：照平常打开，不会自己跑掉；关掉以后有「我还了」', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
    fire(p.one('.cards-add'), 'click');
    p.store.add(NEW);
    p.open = (c) => { if (c === null) p.store.add({ ...NEW, id: 'c-n2', name: 'UOB' }); };
    fire(p.one('.cards-add'), 'click');
    assert.equal(p.out(), 'UOB');
    await p.wait(400);
    p.tap('UOB');
    assert.equal(p.opened.at(-1)[0].id, 'c-n2');
    await p.wait(3000);
    assert.deepEqual([p.out(), p.payBtn().length], ['UOB', 1]);
  });
});

test('新加第一张：空的画面不见，钱包打开、那张从下面上来；没存就关掉：什么都不变，之后同步进来的照平常放', async (t) => {
  await page(t, { cards: [] }, async (p) => {
    let layer;
    p.open = () => { layer = pushLayer(); };
    fire(p.one('.cards-add'), 'click');
    p.store.add(NEW);
    assert.equal(p.screen.querySelector('.cards-empty').hidden, false, '面板底下先不变');
    layer.close();
    assert.deepEqual([p.screen.querySelector('.cards-empty').hidden, p.shut(), p.out()], [true, false, 'RHB Bank']);
    await p.wait(3000);
    fire(p.one('.cards-add'), 'click');
    layer.close();
    p.moves.length = 0;
    p.store.add(MAY);
    assert.deepEqual([p.out(), p.names(), moved(p).filter((w) => !/roll/.test(w))], [null, ['RHB Bank', 'Maybank'], []]);
  });
});

// ---------------- 我还了、盖章 ----------------
test('按「我还了」：存好了才盖章——365 盖下去才换字、数字滚一格、圆扣笑；1420 自己插回去、照到期日重排', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tap('Public Bank 车贷');
    await p.wait(1000);
    p.moves.length = 0;
    p.tapPay();
    await flush();
    assert.deepEqual(p.paid, ['Public Bank 车贷']);
    assert.equal(p.payBtn().length, 0);
    assert.deepEqual([p.moves.find((m) => m.who === 'wallet-bot').ms, p.out()], [980, 'Public Bank 车贷']);
    await p.wait(364);
    assert.match(p.face('Public Bank 车贷'), /今天到期/, '还没盖下去，字不先跳');
    assert.deepEqual([p.stamped('Public Bank 车贷'), p.count(), p.q('.bot').getAttribute('data-mood')], [false, '0 / 3 这期还了', null]);
    p.moves.length = 0;
    p.sizes.card = 260; // 字换了、卡变高：盖着的时候不量、不推动钱包
    await p.wait(1);
    assert.match(p.face('Public Bank 车贷'), /这期还了下次 1 月 18 号/);
    assert.equal(p.row('Public Bank 车贷').querySelector('.bkc-stamp').textContent, '已还12 月');
    assert.deepEqual([p.stamped('Public Bank 车贷'), p.count(), p.q('.bot').getAttribute('data-mood')], [true, '1 / 3 这期还了', 'smile']);
    const by = Object.fromEntries(p.moves.map((m) => [m.who, m.ms]));
    assert.deepEqual([by['bkc-in'], by['bkc-stamp'], by['bkc-ring'], by['bkc-dot'], by['roll-col']], [460, 160, 460, 620, 560]);
    assert.equal(p.moves.filter((m) => m.who === 'bkc-dot').length, 9);
    assert.equal(p.opened.length, 0, '不会顺便打开编辑');
    await p.wait(1054);
    assert.deepEqual([p.out(), p.to('Public Bank 车贷')], ['Public Bank 车贷', [-314, 1]]);
    await p.wait(1);
    assert.equal(p.root.style.getPropertyValue('--room'), '356px', '放回去才照新的高度排');
    assert.deepEqual([p.out(), p.names()], [null, ['Public Bank 车贷', '新家', 'Maybank']]);
    assert.match(p.face('Maybank'), /最先要还/);
    assert.equal(p.q('.bot').getAttribute('data-mood'), null);
    assert.equal(p.row('Public Bank 车贷').querySelectorAll('.bkc-dot').length, 0, '墨点用完就拿掉');
  });
});

test('连按：插回去以后再过 800，「我还了」才按得下去', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tap('Public Bank 车贷');
    p.tapPay();
    await flush();
    await p.wait(1420);
    p.tap('Maybank');
    assert.deepEqual(p.gated(), [true]);
    p.tapPay();
    await p.wait(799);
    p.tapPay();
    assert.deepEqual(p.paid, ['Public Bank 车贷']);
    await p.wait(1);
    assert.deepEqual(p.gated(), [false]);
    p.tapPay();
    await flush();
    assert.deepEqual(p.paid, ['Public Bank 车贷', 'Maybank']);
  });
});

test('盖章到一半按别的：还没换的字马上换好，照他按的走——按钱包＝放回去、按那张＝打开', async (t) => {
  for (const [ms, what] of [[100, 'wallet'], [700, 'wallet'], [100, 'card'], [700, 'card']]) {
    await page(t, {}, async (p) => {
      p.tap('Maybank');
      p.tapPay();
      await flush();
      await p.wait(ms);
      if (what === 'wallet') p.wallet(); else p.tap('Maybank');
      assert.deepEqual([p.stamped('Maybank'), p.count()], [true, '1 / 5 这期还了'], `${ms} ${what}`);
      assert.deepEqual([p.out(), p.opened.length], what === 'wallet' ? [null, 0] : ['Maybank', 1]);
      if (what === 'wallet') {
        p.tap('UOB');
        await p.wait(799);
        assert.deepEqual(p.gated(), [true], '被打断也一样，满 800 才按得下去');
        await p.wait(1);
        assert.deepEqual(p.gated(), [false]);
        p.wallet();
      }
      await p.wait(5000);
      assert.deepEqual(p.out(), what === 'wallet' ? null : 'Maybank', '之后不会自己跑掉');
      assert.equal(p.shut(), false);
    });
  }
});

test('盖章到一半按「＋」：先盖好，面板底下那张不动；关掉以后还抽着', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tap('Public Bank 车贷');
    p.tapPay();
    await flush();
    await p.wait(300);
    let layer;
    p.open = () => { layer = pushLayer(); };
    fire(p.one('.cards-add'), 'click');
    assert.equal(p.stamped('Public Bank 车贷'), true);
    await p.wait(3000);
    layer.close();
    assert.equal(p.out(), 'Public Bank 车贷');
  });
});

test('盖章到一半离开再进来：马上照到期日排好，旧的那次不会再动它；800 以后按得到', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('Maybank');
    p.tapPay();
    await flush();
    p.cards.enter();
    assert.deepEqual([p.out(), p.names()], [null, ['GXBank', 'Maybank', 'UOB', '新家', 'Public Bank 车贷', 'CIMB Bank']]);
    p.tap('UOB');
    await p.wait(1500);
    assert.equal(p.out(), 'UOB');
    assert.deepEqual(p.gated(), [false]);
  });
});

test('盖章到一半切到 Pocket：字先换好、放回去；回来不用再按一次', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('Maybank');
    p.tapPay();
    await flush();
    await p.wait(100);
    p.size({ width: 0 });
    await p.wait(2000);
    p.size({ width: 408 });
    assert.deepEqual([p.out(), p.stamped('Maybank'), p.count()], [null, true, '1 / 5 这期还了']);
    p.tap('UOB');
    assert.deepEqual(p.gated(), [false]);
  });
});

test('有没有标成只看资料，不看 onPay 回什么：回 true 但没标＝没标；回 false、之后才丢错但真的标了＝标了', async (t) => {
  await page(t, {}, async (p) => {
    p.pay = async () => true;
    p.tap('CIMB Bank');
    p.tapPay();
    await p.wait(3000);
    assert.deepEqual([p.out(), p.stamped('CIMB Bank'), p.payBtn().length], ['CIMB Bank', false, 1]);
  });
  for (const after of [() => false, () => { throw new RangeError('假的秘密'); }]) {
    await page(t, {}, async (p) => {
      const mark = p.pay;
      p.pay = async (c) => { mark(c); return after(); };
      p.tap('CIMB Bank');
      p.tapPay();
      await flush();
      await p.wait(365);
      assert.match(p.face('CIMB Bank'), /这期还了/);
      await p.wait(1055);
      assert.equal(p.front(), 'Public Bank 车贷');
    });
  }
});

test('没有标成（取消、失败、丢错）：什么都不变、没有印章，按钮 800 以后回来；丢错只记种类', async (t) => {
  for (const pay of [() => {}, async () => {}, () => { throw new RangeError('假的秘密'); }, async () => { throw new RangeError('假的秘密'); }]) {
    await page(t, {}, async (p) => {
      p.pay = pay;
      p.tap('CIMB Bank');
      await p.wait(1100);
      p.moves.length = 0;
      p.tapPay();
      await flush();
      assert.deepEqual(p.gated(), [true]);
      await p.wait(799);
      assert.deepEqual(p.gated(), [true]);
      await p.wait(1);
      assert.deepEqual(p.gated(), [false]);
      await p.wait(5000);
      assert.deepEqual([p.out(), p.stamped('CIMB Bank'), moved(p)], ['CIMB Bank', false, []]);
      assert.doesNotMatch(p.logs.join('\n'), /假的秘密|CIMB/);
      assert.equal(p.logs.length, /throw/.test(String(pay)) ? 1 : 0);
    });
  }
});

test('面板那条路：面板还开着时按不了、字也不先换；面板关好了才盖章', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    const d = deferred();
    p.tap('Public Bank 车贷');
    await p.wait(1100);
    const layer = pushLayer();
    p.pay = () => d.promise;
    p.tapPay();
    await p.wait(5000);
    assert.deepEqual(p.gated(), [true], '面板开多久都不能再按');
    p.store.update('c-pb', { paid_through: '2026-12' });
    assert.equal(p.badges[p.badges.length - 1], 1, '小红点照真的资料，不用等');
    d.resolve();
    await flush();
    p.moves.length = 0;
    await p.wait(3000);
    assert.deepEqual([p.out(), p.stamped('Public Bank 车贷'), moved(p)], ['Public Bank 车贷', false, []], '面板还没关好，不盖');
    layer.close();
    await p.wait(365);
    assert.equal(p.stamped('Public Bank 车贷'), true);
    await p.wait(1055);
    assert.deepEqual([p.out(), p.front()], [null, 'Maybank']);
  });
});

test('面板还开着的时候：名字、金额照新的换，只有「这期还了」先不换；存好以后、面板关好以前按了撤销（或别台改回）→ 不盖章，按钮照样回来', async (t) => {
  for (const undo of [true, false]) {
    await page(t, { cards: [PB, MAY, HL] }, async (p) => {
      p.tap('Public Bank 车贷');
      await p.wait(1100);
      const layer = pushLayer();
      p.tapPay();
      await flush();
      p.store.update('c-pb', { name: 'RHB 车贷', amount_minor: 90000 });
      assert.match(p.face('RHB 车贷'), /今天到期RM 900\.00/);
      p.store.update('c-pb', { paid_through: '2026-11' });
      if (undo) p.more.onUndone();
      p.moves.length = 0;
      layer.close();
      await p.wait(3000);
      assert.deepEqual([p.stamped('RHB 车贷'), moved(p).filter((w) => /bot|stamp|dot/.test(w)), p.out()], [false, [], undo ? null : 'RHB 车贷']);
      if (undo) p.tap('RHB 车贷');
      assert.deepEqual(p.gated(), [false]);
    });
  }
});

test('还没存好就按钱包放回去：不盖章，字安静换好', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    const d = deferred();
    p.pay = () => d.promise;
    p.tap('Public Bank 车贷');
    p.tapPay();
    p.wallet();
    await p.wait(1100);
    p.moves.length = 0;
    p.store.update('c-pb', { paid_through: '2026-12' });
    d.resolve();
    await flush();
    assert.deepEqual([p.stamped('Public Bank 车贷'), p.front(), moved(p).filter((w) => !/roll/.test(w))], [true, 'Maybank', []]);
  });
});

test('盖章到一半 App 到背景：字先换好、放回去，回来不用再按一次', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tap('Public Bank 车贷');
    p.tapPay();
    await flush();
    p.dom.doc.hidden = true;
    p.dom.doc.fire('visibilitychange');
    assert.deepEqual([p.out(), p.stamped('Public Bank 车贷')], [null, true]);
    p.dom.doc.hidden = false;
    p.open = (c) => { if (c === null) p.store.add(UOB); };
    fire(p.one('.cards-add'), 'click');
    assert.equal(p.out(), 'UOB');
    p.dom.doc.hidden = true;
    p.dom.doc.fire('visibilitychange');
    assert.equal(p.out(), null, '新加的还停着：也放回去');
    p.dom.doc.hidden = false;
  });
});

test('第 7 张加进来：放卡的地方变高，钱包从原本的位置滑下去，不会一下子跳 40', async (t) => {
  await page(t, {}, async (p) => {
    const body = p.q('.wallet-body');
    const log = [];
    const { style } = body;
    let now = style.transform;
    Object.defineProperty(style, 'transform', { get: () => now, set: (v) => { now = v; log.push([style.transition, v]); } });
    p.store.add(NEW);
    assert.equal(p.root.style.getPropertyValue('--room'), '354px');
    assert.deepEqual(log.map(([, v]) => v), ['translate3d(0, -40px, 0) scale(1)', 'translate3d(0, 0px, 0) scale(1)']);
    assert.equal(log[0][0], 'none');
    assert.match(log[1][0], /^transform 660ms/);
  });
});

test('面板还没关好就离开再进来：旧的那次不会再把他抽的那张换掉', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tap('Public Bank 车贷');
    const layer = pushLayer();
    p.tapPay();
    await flush();
    p.cards.enter();
    layer.close();
    p.tap('新家');
    await p.wait(2500);
    assert.equal(p.out(), '新家');
    assert.deepEqual(p.gated(), [false]);
  });
});

test('盖章的时候别台刚好同步进来：只换字，时间到了照样插回去、照新的到期日排', async (t) => {
  await page(t, { cards: [PB, MAY, HL, UOB] }, async (p) => {
    p.tap('Public Bank 车贷');
    p.payBtn()[0].focus();
    p.tapPay();
    await flush();
    await p.wait(100);
    p.store.notify();
    assert.equal(p.q('.bot').getAttribute('data-mood'), null, '还没盖下去，圆扣不先笑');
    await p.wait(800);
    p.store.update('c-hl', { paid_through: '2027-01' });
    assert.equal(p.out(), 'Public Bank 车贷');
    await p.wait(520);
    assert.deepEqual(p.names(), ['新家', 'Public Bank 车贷', 'UOB', 'Maybank']);
    assert.equal(p.dom.doc.activeElement, p.hit('Public Bank 车贷'));
  });
});

test('过期才按的：状态已经是下一期，这次进来期间一直写「这期还了」、没有按钮；离开再进来才照新的状态', async (t) => {
  const late = card('c-late', 'Maybank', '信用卡', 20, '2026-10'); // 11 月 20 号那期没还，12 月 20 号还有 2 天
  await page(t, { cards: [late, UOB] }, async (p) => {
    assert.match(p.strip('Maybank'), /已过 28 天/);
    const d = deferred();
    p.pay = () => d.promise;
    p.tap('Maybank');
    p.tapPay();
    p.store.update('c-late', { paid_through: '2026-11' });
    assert.match(p.face('Maybank'), /已过28天/, '还没盖章：先照按下去以前的样子，不会闪一下「还有 2 天」');
    d.resolve();
    await flush();
    await p.wait(365);
    assert.match(p.face('Maybank'), /这期还了下次 12 月 20 号/);
    assert.equal(p.row('Maybank').querySelector('.bkc-stamp').textContent, '已还11 月');
    assert.equal(p.count(), '1 / 2 这期还了', '过期才按的那张也算');
    await p.wait(1055);
    p.tap('Maybank');
    assert.equal(p.payBtn().length, 0);
    p.store.notify();
    assert.match(p.face('Maybank'), /这期还了/);
    p.cards.enter();
    assert.match(p.face('Maybank'), /还有2天/);
    p.tap('Maybank');
    assert.equal(p.payBtn().length, 1);
  });
});

test('过期才按的，下一期也快到了：还是退到还没还的急的后面，「最先要还」写在真的要还的那张', async (t) => {
  const late = card('c-late', 'Maybank', '信用卡', 20, '2026-10');
  await page(t, { cards: [late, card('c-21', 'RHB Bank', '信用卡', 21, '2026-11'), UOB] }, async (p) => {
    p.tap('Maybank');
    p.tapPay();
    await flush();
    await p.wait(1420);
    assert.deepEqual(p.names(), ['UOB', 'Maybank', 'RHB Bank']);
    assert.match(p.face('RHB Bank'), /最先要还/);
    assert.match(p.strip('Maybank'), /这期还了/);
  });
});

test('撤销：印章淡掉、数字滚回去、回到照到期日的位置；过期才按的也一样；没退回（别台又标了）就还是「这期还了」', async (t) => {
  await page(t, { cards: [CIMB, PB, UOB] }, async (p) => {
    p.tap('CIMB Bank');
    p.tapPay();
    await flush();
    await p.wait(2300);
    assert.deepEqual([p.front(), p.count()], ['Public Bank 车贷', '1 / 3 这期还了']);
    p.store.update('c-cimb', { paid_through: '2026-11' });
    p.more.onUndone();
    assert.deepEqual([p.front(), p.stamped('CIMB Bank'), p.count()], ['CIMB Bank', false, '0 / 3 这期还了']);
    assert.match(p.face('CIMB Bank'), /已过6天/);
    assert.match(p.row('CIMB Bank').querySelector('.bkc-stamp').textContent, /月/, '月份跟印章一起淡掉，不先不见');
    // 撤销成功、资料却还在那一期
    p.tap('CIMB Bank');
    p.tapPay();
    await flush();
    await p.wait(2300);
    p.more.onUndone();
    assert.equal(p.front(), 'Public Bank 车贷', '没有真的退回：什么都不动');
    assert.match(p.strip('CIMB Bank'), /这期还了/);
  });
});

test('盖章到一半按「撤销」（盖下去以前、以后都一样）：印章没了、马上回到原本的位置，之后不会再动', async (t) => {
  for (const ms of [0, 200, 700]) {
    await page(t, { cards: [MAY, PB, HL] }, async (p) => {
      p.tap('新家');
      p.tapPay();
      await flush();
      await p.wait(ms);
      p.store.update('c-hl', { paid_through: '2026-12' });
      p.more.onUndone();
      assert.deepEqual([p.out(), p.stamped('新家'), p.count(), p.names()], [null, false, '0 / 3 这期还了', ['新家', 'Maybank', 'Public Bank 车贷']], String(ms));
      await p.wait(5000);
      p.tap('新家');
      assert.deepEqual(p.gated(), [false]);
    });
  }
});

test('盖好章以后抽了别张，再按「撤销」：只换那张的字，抽着的不动；放回去才照到期日排', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tap('Public Bank 车贷');
    p.tapPay();
    await flush();
    await p.wait(2300);
    p.tap('Maybank');
    p.store.update('c-pb', { paid_through: '2026-11' });
    p.more.onUndone();
    assert.deepEqual([p.out(), p.stamped('Public Bank 车贷'), p.count()], ['Maybank', false, '0 / 3 这期还了']);
    assert.deepEqual(p.payBtn().length, 1);
    p.wallet();
    assert.equal(p.front(), 'Public Bank 车贷');
  });
});

test('跨过离开再进来的撤销不算', async (t) => {
  await page(t, { cards: [MAY, PB, HL] }, async (p) => {
    p.tap('新家');
    p.tapPay();
    await flush();
    const old = p.more;
    p.cards.enter();
    p.tap('Maybank');
    p.store.update('c-hl', { paid_through: '2026-12' });
    old.onUndone();
    assert.equal(p.out(), 'Maybank');
  });
});

test('不是过期才按的：别台改回还没还（没有经过这台的「撤销」），按钮马上回来', async (t) => {
  for (const [name, id, was] of [['Public Bank 车贷', 'c-pb', '2026-11'], ['Maybank', 'c-may', '2026-11'], ['UOB', 'c-uob', '2026-12']]) {
    await page(t, { cards: [PB, MAY, UOB] }, async (p) => {
      p.tap(name);
      p.tapPay();
      await flush();
      await p.wait(2300);
      assert.match(p.face(name), /这期还了/);
      p.store.update(id, { paid_through: was });
      assert.doesNotMatch(p.face(name) + p.strip(name), /这期还了/, name);
      p.tap(name);
      assert.deepEqual(p.payBtn().map((b) => b.getAttribute('aria-label').startsWith(name)), [true], name);
    });
  }
});

// 卡被删掉（这台、别台都可能）的三个时候：不丢错、其他照画
test('卡不在了：「我还了」做到一半被删、盖章到一半被删、按「撤销」时已经被删', async (t) => {
  await page(t, { cards: [CIMB, PB, UOB] }, async (p) => {
    const d = deferred();
    p.pay = () => d.promise;
    p.tap('CIMB Bank');
    p.tapPay();
    p.store.remove('c-cimb');
    d.resolve();
    await flush();
    await p.wait(800);
    p.tap('UOB');
    assert.deepEqual([p.names(), p.gated(), p.logs], [['UOB', 'Public Bank 车贷'], [false], []]);
  });
  await page(t, { cards: [CIMB, PB, UOB] }, async (p) => {
    p.tap('CIMB Bank');
    p.tapPay();
    await flush();
    await p.wait(200);
    p.store.remove('c-cimb');
    assert.deepEqual([p.out(), p.names()], [null, ['UOB', 'Public Bank 车贷']]);
    await p.wait(2000);
    p.tap('UOB');
    assert.deepEqual([p.gated(), p.logs], [[false], []]);
  });
  await page(t, { cards: [CIMB, PB, UOB] }, async (p) => {
    p.tap('CIMB Bank');
    p.tapPay();
    await flush();
    await p.wait(2300);
    p.store.remove('c-cimb');
    p.store.update('c-uob', { name: 'Ryt Bank' });
    p.more.onUndone();
    assert.deepEqual([p.names(), p.logs], [['Ryt Bank', 'Public Bank 车贷'], []]);
  });
});

test('动作跨过离开再进来才结束：不算进新的这次，按钮照资料', async (t) => {
  await page(t, { cards: [CIMB, UOB] }, async (p) => {
    const d = deferred();
    p.pay = () => d.promise;
    p.tap('CIMB Bank');
    p.tapPay();
    p.cards.enter();
    p.store.update('c-cimb', { paid_through: '2026-12', due_day: 19 });
    p.store.update('c-cimb', { paid_through: '2026-11' });
    d.resolve();
    await flush();
    p.tap('CIMB Bank');
    assert.equal(p.payBtn().length, 1);
    assert.doesNotMatch(p.face('CIMB Bank'), /这期还了/);
    await p.wait(800);
    assert.deepEqual(p.gated(), [false]);
  });
});

test('编辑面板「改回还没还」：按钮马上回来、那张还抽着；那次改回再撤销 → 又变回「这期还了」', async (t) => {
  await page(t, { cards: [CIMB, UOB] }, async (p) => {
    p.tap('CIMB Bank');
    p.tapPay();
    await flush();
    await p.wait(2300);
    assert.deepEqual(p.names(), ['CIMB Bank', 'UOB']);
    p.tap('CIMB Bank');
    p.tap('CIMB Bank');
    assert.equal(p.opened.length, 1);
    const [, hooks] = p.opened[p.opened.length - 1];
    p.store.update('c-cimb', { paid_through: '2026-11' });
    assert.equal(p.payBtn().length, 0, '别台改回的不算，要等这台的回呼');
    hooks.onUnpaid();
    assert.deepEqual([p.out(), p.payBtn().length, p.stamped('CIMB Bank')], ['CIMB Bank', 1, false]);
    p.store.update('c-cimb', { paid_through: '2026-12' });
    hooks.onUndone();
    assert.match(p.face('CIMB Bank'), /这期还了/);
    assert.equal(p.payBtn().length, 0);
  });
});

test('过期才按以后，到期规则改了：从今天重新算期，按钮照新的规则马上回来', async (t) => {
  await page(t, { cards: [CIMB, UOB] }, async (p) => {
    p.tap('CIMB Bank');
    p.tapPay();
    await flush();
    await p.wait(2300);
    p.store.update('c-cimb', { due_day: 19, start_on: TODAY, paid_through: '' });
    assert.deepEqual(p.names(), ['UOB', 'CIMB Bank']);
    assert.match(p.face('CIMB Bank'), /明天到期/);
    p.tap('CIMB Bank');
    assert.equal(p.payBtn().length, 1);
  });
});

test('过期才按的，存好以前离开再进来：新的这次照资料写下一期、有按钮', async (t) => {
  await page(t, { cards: [CIMB, UOB] }, async (p) => {
    const d = deferred();
    p.pay = () => d.promise;
    p.tap('CIMB Bank');
    p.tapPay();
    p.cards.enter();
    p.store.update('c-cimb', { paid_through: '2026-12' });
    d.resolve();
    await flush();
    p.store.notify();
    assert.doesNotMatch(p.face('CIMB Bank'), /这期还了/);
    p.tap('CIMB Bank');
    assert.equal(p.payBtn().length, 1);
  });
});

test('焦点：面板那条路，关掉以后焦点还不回去 → 移到抽着的那张，不掉到页面外', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
    p.tap('Public Bank 车贷');
    p.payBtn()[0].focus();
    let layer;
    const d = deferred();
    p.pay = () => { layer = pushLayer(); p.dom.doc.activeElement = p.dom.doc.body; return d.promise; };
    p.tapPay();
    p.store.update('c-pb', { paid_through: '2026-12' });
    layer.close();
    d.resolve();
    await flush();
    assert.equal(p.dom.doc.activeElement, p.hit('Public Bank 车贷'));
  });
});

test('编辑面板里把抽着的那张删掉：焦点移到新的最前面那张，不掉到页面外；本来就没有焦点的（用手点）不抢', async (t) => {
  for (const focused of [true, false]) {
    await page(t, { cards: [CIMB, PB, UOB] }, async (p) => {
      const { doc } = p.dom;
      let layer;
      p.open = () => { layer = pushLayer(); doc.activeElement = doc.body; };
      p.tap('CIMB Bank');
      if (focused) p.hit('CIMB Bank').focus();
      p.tap('CIMB Bank');
      p.store.remove('c-cimb');
      layer.close();
      assert.equal(doc.activeElement, focused ? p.hit('Public Bank 车贷') : doc.body);
    });
  }
  await page(t, { cards: [UOB] }, async (p) => {
    let layer;
    p.open = () => { layer = pushLayer(); p.dom.doc.activeElement = p.dom.doc.body; };
    p.tap('UOB');
    p.hit('UOB').focus();
    p.tap('UOB');
    p.store.remove('c-uob');
    layer.close();
    assert.equal(p.dom.doc.activeElement, p.one('.wallet-tap'), '最后一张也删了 → 钱包');
  });
});

// ---------------- 半路丢错：不准卡到重开 App 才救得回 ----------------
test('按「我还了」那一下画面丢错：不会以后都按不了；只记种类', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
    p.tap('Public Bank 车贷');
    const [btn] = p.payBtn();
    const { setAttribute } = btn;
    btn.setAttribute = () => { throw new TypeError('假的秘密'); };
    p.tapPay();
    await flush();
    btn.setAttribute = setAttribute;
    await p.wait(800);
    assert.deepEqual([p.paid, p.gated(), p.logs], [[], [false], ['[cards] 「我还了」之后更新失败：TypeError']]);
    p.tapPay();
    await flush();
    assert.deepEqual(p.paid, ['Public Bank 车贷']);
  });
});

test('盖章：被打断也一样，换字、收尾各叫一次；换字丢错照样收尾', async (t) => {
  await withDom(t, async (ui) => {
    const wallet = mountWallet({ onTap() {}, onPay() {}, onAdd() {} });
    const v = { ...stackView(PB, cardState(PB, TODAY)), pay: true, payLabel: '' };
    wallet.paint([PB], () => v, { did: 0, total: 1 });
    wallet.enter();
    ui.tick(200);
    const did = [];
    const run = (land) => { wallet.pick(PB.id); wallet.stamp(PB.id, { land, done: () => did.push('done') }); };
    run(() => did.push('land'));
    ui.tick(400);
    ui.tick(1100);
    assert.deepEqual(did.splice(0), ['land', 'done']);
    run(() => did.push('land'));
    wallet.finish();
    assert.deepEqual(did.splice(0), ['land', 'done']);
    run(() => { throw new Error('坏了'); });
    assert.throws(() => wallet.finish(), /坏了/);
    assert.deepEqual(did, ['done']);
  }, NOW);
});

test('盖下去那一下丢错：「我还了」照样会回来', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
    p.tap('Public Bank 车贷');
    p.tapPay();
    await flush();
    const { push } = p.badges;
    p.badges.push = () => { throw new TypeError('假的秘密'); };
    await assert.rejects(p.wait(365));
    p.badges.push = push;
    p.store.notify();
    await p.wait(3000);
    p.tap('Maybank');
    assert.deepEqual(p.gated(), [false]);
  });
});

test('面板关好、盖章一开始就丢错：只记种类，字照样换好，「我还了」800 以后照样回来', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
    p.tap('Public Bank 车贷');
    const layer = pushLayer();
    p.tapPay();
    await flush();
    const ask = globalThis.matchMedia;
    let once = true;
    globalThis.matchMedia = (q) => { if (once) { once = false; throw new TypeError('假的秘密'); } return ask(q); };
    layer.close();
    assert.deepEqual(p.logs, ['[cards] 「我还了」之后更新失败：TypeError']);
    assert.deepEqual([p.stamped('Public Bank 车贷'), p.count()], [true, '1 / 2 这期还了']);
    await p.wait(800);
    p.wallet();
    p.tap('Maybank');
    assert.deepEqual(p.gated(), [false]);
  });
});

test('「＋」的面板打不开：之后同步进来的新卡照样看得到', async (t) => {
  await page(t, { cards: [PB] }, async (p) => {
    p.open = () => { throw new TypeError('假的秘密'); };
    assert.throws(() => fire(p.one('.cards-add'), 'click'), TypeError);
    p.store.add(MAY);
    assert.deepEqual(p.names(), ['Maybank', 'Public Bank 车贷']);
  });
});

test('「我还了」存好以后查卡丢错：只记种类，按钮 800 以后照样回来', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
    const good = p.store.cardById;
    p.tap('Public Bank 车贷');
    p.pay = () => { p.store.cardById = () => { throw new TypeError('假的秘密'); }; };
    p.tapPay();
    await flush();
    p.store.cardById = good;
    await p.wait(800);
    assert.deepEqual([p.gated(), p.logs], [[false], ['[cards] 「我还了」之后更新失败：TypeError']]);
  });
});

// ---------------- 坏资料 ----------------
test('坏掉的一张（缺日期、金额怪、没有名字）：跳过那张、其他照画；同一张只印一次、只印种类；小红点照好的算', async (t) => {
  const bad = [{ ...CIMB, id: 'x1', start_on: undefined }, { ...HL, id: 'x2', amount_minor: 10n }, { ...MAY, id: 'x3', name: '' }, { ...MAY, id: 'x4', name: 5 }];
  for (let i = 0; i < 2; i += 1) await page(t, { cards: [...bad, PB, UOB] }, async (p) => { // 两次：印过的只在这一页算
    assert.deepEqual([p.names(), p.count()], [['UOB', 'Public Bank 车贷'], '0 / 2 这期还了']);
    p.store.notify();
    p.cards.enter();
    assert.equal(p.logs.length, 4);
    for (const s of p.logs) assert.match(s, /^\[cards\] 有一张卡的资料算不出来，先跳过：\w+$/);
    assert.deepEqual([...new Set(p.badges)], [1]);
  });
});

test('有卡，但全部算不出来：不说「这里还空空的」', async (t) => {
  await page(t, { cards: [{ ...MAY, name: '' }] }, async (p) => {
    assert.deepEqual([p.names(), p.screen.querySelector('.cards-empty').hidden, p.root.hidden], [[], true, false]);
  });
});

test('读不到资料：这次不画、不报小红点，App 照样打得开；资料好了下一次照画', async (t) => {
  await page(t, {}, async (p) => {
    const good = p.store.cards;
    const n = p.badges.length;
    p.store.cards = () => { throw new TypeError('假的秘密'); };
    p.store.notify();
    fire(p.one('.cards-add'), 'click');
    assert.equal(p.names().length, 6, '上次的留着');
    assert.equal(p.badges.length, n);
    assert.ok(p.logs.length > 0);
    for (const s of p.logs) assert.equal(s, '[cards] 读不到卡片资料，这次不画：TypeError');
    p.store.cards = good;
    p.store.remove('c-gx');
    assert.equal(p.names().length, 5);
  });
});

test('一打开就读不到资料：不说「这里还空空的」、不报小红点、钱包先不出来；资料好了照画、照样打开', async (t) => {
  let bad = true;
  await page(t, { read: () => { if (bad) throw new TypeError('假的秘密'); } }, async (p) => {
    assert.deepEqual([p.screen.querySelector('.cards-empty').hidden, p.root.hidden, p.badges], [true, true, []]);
    bad = false;
    p.store.notify();
    assert.deepEqual([p.names().length, p.root.hidden, p.badges], [6, false, [3]]);
    await p.wait(150);
    assert.equal(p.shut(), false);
  });
});

test('画到一半丢错：App 照样打得开、小红点照算、不留半叠；只记种类；好了以后照画、照样开着', async (t) => {
  await page(t, {}, async (p) => {
    const uob = p.row('UOB').querySelector('.bkc-id');
    uob.replaceChildren = () => { throw new TypeError('假的秘密'); };
    p.store.update('c-uob', { name: 'Ryt Bank', paid_through: '2026-11', due_day: 19 });
    assert.deepEqual([p.rows().length, p.screen.querySelector('.cards-empty').hidden, p.badges[p.badges.length - 1]], [0, true, 4]);
    assert.deepEqual(p.logs, ['[cards] 画不出来：TypeError']);
    p.store.notify();
    assert.deepEqual([p.names().length, p.logs.length, p.shut()], [6, 1, false]);
    assert.match(p.strip('Ryt Bank'), /明天到期/);
  });
});

test('抽着卡的时候画面丢错：「我还了」和旁边那块空白一起收掉，不会留在空的地方', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('UOB');
    p.row('GXBank').querySelector('.bkc-id').replaceChildren = () => { throw new TypeError('假的秘密'); };
    p.store.update('c-gx', { name: 'Ryt Bank' });
    assert.deepEqual([p.rows().length, p.payBtn().length, p.q('.wallet-rest').hidden], [0, 0, true]);
    p.store.notify();
    assert.deepEqual([p.rows().length, p.out(), p.shut()], [6, null, false]);
  });
});

// ---------------- 图 ----------------
test('图：App 打开以后空闲时先载、解码好了才拿掉深色块；还没载就进来 → 马上载；载不到就一直用深色块', async (t) => {
  const srcs = (p) => p.root.querySelectorAll('img').filter((i) => !i.classList.contains('bank-logo')).map((i) => i.getAttribute('src'));
  await page(t, { enter: false }, async (p) => {
    assert.ok(srcs(p).every((s) => s === null) && p.root.classList.contains('is-bare'));
    const waits = [];
    for (const i of p.root.querySelectorAll('img')) i.decode = () => { const d = deferred(); waits.push(d); return d.promise; };
    p.cards.enter();
    assert.deepEqual(srcs(p).sort(), ['back', 'front', 'lit', 'strap'].map((n) => `./icons/wallet/wallet-${n}.webp`));
    await flush();
    assert.ok(p.root.classList.contains('is-bare'));
    for (const w of waits) w.resolve();
    await flush();
    assert.ok(!p.root.classList.contains('is-bare'));
  });
  await page(t, { enter: false }, async (p) => {
    for (const i of p.root.querySelectorAll('img')) i.decode = () => Promise.reject(new Error('没网'));
    await p.wait(3000);
    assert.ok(srcs(p).every(Boolean) && p.root.classList.contains('is-bare'));
    assert.deepEqual(p.logs, []);
    for (const i of p.root.querySelectorAll('img')) i.decode = () => Promise.resolve();
    p.cards.enter();
    await flush();
    assert.ok(!p.root.classList.contains('is-bare'), '下次进来再载一次');
  });
});

// ---------------- 样式（真的排得对不对，靠真浏览器量；这里只锁容易漏的） ----------------
const rulesOf = (sel, from = css) => [...from.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').some((s) => s.trim() === sel)).map((m) => m[2]);
const mine = (() => { // 段落靠注释认，切好才去掉注释
  const raw = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const [i, j] = ['/* 钱包（v5.9', '/* 每一段的标题；右边放「看全部」'].map((s) => { assert.equal(raw.split(s).length, 2, s); return raw.indexOf(s); });
  return stripComments(raw.slice(i, j));
})();
test('样式：旧的大卡、清单、v5.7 那一叠整组拿掉了；卡不再吃 Pocket 的 .pkc', () => {
  assert.doesNotMatch(css, /cards-hero|cards-list|\.card-row|card-num-mid|--row-over-dot|cards-stack|bkc-gap|bkc-foot|bkc-pay/);
  assert.ok(mine.length > 2000);
  assert.doesNotMatch(mine, /\.pkc|\.pk-stack/);
});
test('样式：不能卡——钱包这段没有模糊、没有毛玻璃、没有一直转的动画；会动的只有 transform、opacity', () => {
  assert.doesNotMatch(mine, /backdrop-filter|blur\(|@keyframes|animation:/);
  for (const m of mine.matchAll(/transition: ([^;]+);/g)) {
    for (const part of m[1].split(/,(?![^(]*\))/)) assert.match(part.trim(), /^(transform|opacity|visibility|none)\b/, m[0]);
  }
  for (const f of ['js/ui/wallet.js', 'js/ui/bank-card.js']) assert.doesNotMatch(read(f), /requestAnimationFrame|setInterval|iterations|blur\(/, f);
});
test('样式：增加对比度时，卡、钱包、印章都是一圈实线，没有光和白光；白的小牌、按钮、logo 方块都有线', () => {
  const at = css.indexOf('.bkc-in { box-shadow: 0 0 0 1px var(--ink-2); }');
  const start = css.lastIndexOf('@media (prefers-contrast: more)', at);
  assert.ok(at > 0 && start > css.indexOf('.bkc-in {'), '写在增加对比度那块、在基础规则后面');
  const block = blockAfter(css, '@media (prefers-contrast: more)', start);
  const inBlock = (sel) => rulesOf(sel, block);
  assert.ok(inBlock('.bkc-bg > svg').some((b) => /display: none/.test(b)));
  assert.ok(inBlock('.bkc-bg').every((b) => !/radial-gradient/.test(b)) && inBlock('.bkc-bg').length === 1, '没有白光');
  for (const sel of ['.bkc-tile', '.bkc-tile.is-dark', '.bkc-tag', '.bkc-tail.is-near', '.bkc-tail.is-over']) {
    assert.ok(inBlock(sel).some((b) => /box-shadow: 0 0 0 1px var\(--cink\)/.test(b)), sel);
  }
  for (const sel of ['.wallet-edge', '.wallet-pay']) assert.ok(inBlock(sel).some((b) => /box-shadow: 0 0 0 1px var\(--ink-2\)/.test(b)), sel);
  assert.ok(inBlock('.wallet-edge').some((b) => /clip-path: inset\(calc\(64px \* var\(--zoom\)\) -1px -1px\)/.test(b)), '钱包的线从肩膀开始，不横过插着的卡');
  assert.ok(inBlock('.bkc-ink').some((b) => /mask-image: none/.test(b)), '印章不要墨花');
  assert.ok(inBlock('.bkc-stamp').some((b) => /box-shadow: 0 0 0 1px/.test(b)));
});
test('样式：增加对比度时，第一排四边都留得下那圈 1px 的线（这排会裁切），里面的东西一点都不移动', () => {
  const px = (body, prop) => body.match(new RegExp(`(?:^|[ ;])${prop}: (-?\\d+)(?:px)? (-?\\d+)(?:px)? (-?\\d+)(?:px)? (-?\\d+)(?:px)?;`))?.slice(1).map(Number);
  const top = rulesOf('.bkc-top');
  assert.equal(top.length, 2, '平常一条、增加对比度一条');
  assert.match(top[0], /overflow: hidden/);
  const start = css.lastIndexOf('@media (prefers-contrast: more)', css.indexOf('.bkc-in { box-shadow: 0 0 0 1px var(--ink-2); }'));
  assert.deepEqual(rulesOf('.bkc-top', blockAfter(css, '@media (prefers-contrast: more)', start)), [top[1]]);
  const [m0, p0, m1, p1] = [px(top[0], 'margin'), px(top[0], 'padding'), px(top[1], 'margin'), px(top[1], 'padding')];
  assert.ok(p1.every((v) => v >= 1), '四边都有');
  for (const side of [0, 1, 3]) assert.equal(m1[side] + p1[side], m0[side] + p0[side], '往外多留多少，就往外推多少');
  assert.equal(p1[0] + p1[2], p0[0] + p0[2], '高度没改，所以上下留的加起来要一样');
  assert.equal(m1[0] + m1[2], m0[0] + m0[2], '下面那行不会被推动');
});
test('样式：扣带翻过去、翻回来的淡出淡入照样稿（ease）：打开 100 晚 260、合上 60 晚 200', () => {
  assert.match(rulesOf('.wallet-strap-pic', mine).join(), /opacity 100ms ease 260ms/);
  assert.match(rulesOf('.is-shut .wallet-strap-pic', mine).join(), /opacity 60ms ease 200ms/);
});
test('样式：减少动态效果时钱包里全部直接换，最多淡一下', () => {
  // 要用 none：只把时间改很短的话，没写 transition 的元素会连字级、高度也慢一拍，改字级时量到旧的高度
  const at = css.indexOf('.wallet, .wallet * { transition: none !important; }');
  assert.ok(at > 0 && css.lastIndexOf('@media (prefers-reduced-motion: reduce)', at) > css.lastIndexOf('\n}\n', at - 60), '写在减少动态效果那块里');
});
test('样式：还了的卡，字再大也留在印章左边——「下次 … 号」缩小、规则和金额换行、卡号缩小；没还的卡号不凸出', async (t) => {
  assert.match(rulesOf('.bkc', mine).join(), /--d: min\(108px, calc\(100vw - 240px\)\)/, '印章多大：放在整张卡上，字也要用');
  assert.match(rulesOf('.bkc.is-paid .bkc-big.is-word', mine).join(), /font-size: min\(calc\(30rem \/ 17\), 64px, calc\(\(100vw - 64px - var\(--d\)\) \/ var\(--k\)\)\)/);
  assert.match(rulesOf('.bkc.is-paid .bkc-line', mine).join(), /padding-right: calc\(var\(--d\) \+ 12px\)/);
  assert.match(rulesOf('.bkc.is-paid .bkc-line > span', mine).join(), /font-size: min\(1em, calc\(\(100vw - 92px - var\(--d\)\) \/ var\(--lk\)\)\)/);
  assert.match(rulesOf('.bkc.is-paid .bkc-line > b', mine).join(), /font-size: min\(1\.2143em, calc\(\(100vw - 92px - var\(--d\)\) \/ 7\.8\)\)/);
  assert.match(rulesOf('.bkc-line > b', mine).join(), /font-size: min\(1\.2143em, calc\(\(100vw - 80px\) \/ 7\.8\)\)/);
  await page(t, { cards: [CIMB, card('c-paid', 'UOB', '信用卡', 28, '2026-12', { amount_minor: 9999999999 })] }, async (p) => {
    assert.ok(p.stamped('UOB'));
    assert.equal(p.row('UOB').style.getPropertyValue('--lk'), String(wide('RM 99,999,999.99')), '最长的那一段几个字宽');
    assert.deepEqual([...p.row('UOB').querySelector('.bkc-line').children[0].children].map((x) => x.textContent), ['每月 28 号', 'RM 99,999,999.99'], '一段一个，中间的点由 css 画');
  });
});
test('样式：「每月 1 号 · RM …」一行放得下就有「·」，换行就没有：前一段后面留一格看不见的，点挂在后一段左边，换行时落在框外裁掉', async (t) => {
  const seg = '.bkc-line > span > span';
  assert.match(rulesOf(seg, mine).join(), /display: inline-block; position: relative; white-space: pre/);
  assert.equal(rulesOf(`${seg}:not(:last-child)::after`, mine).join().trim(), 'content: " · "; visibility: hidden;');
  assert.equal(rulesOf(`${seg} + span::before`, mine).join().trim(), 'content: " · "; position: absolute; right: 100%;');
  assert.match(rulesOf('.bkc-line > span', mine).join(), /clip-path: inset\(-1em -1em -1em -0\.1em\)/, '左边只多留一点点（点在 0.2em 外），上下右不裁');
  await page(t, { cards: [card('c-small', 'UOB', '信用卡', 28, '2026-12', { amount_minor: 500 })] }, async (p) => {
    assert.equal(p.row('UOB').style.getPropertyValue('--lk'), String(wide('每月 28 号 · ')), '看不见的那一格也算宽度，字不会跟以前不一样大');
  });
});
// 固定的颜色（跟着银行走的在 banks.test.js）
test('样式：白小牌的红字看得清楚（4.5）；停用的时候按下去没有反应；「我还了」跟主按钮同一组颜色', () => {
  const white = [255, 255, 255];
  assert.match(rulesOf('.bkc-tail.is-over')[0], /background: #FFFFFF; color: #282828/);
  assert.equal(rulesOf('.bkc-tail.is-over')[1].trim(), 'color: #C42B41;', '后写的那条盖过去');
  assert.deepEqual(rulesOf('.bkc-tag.is-over').map((b) => b.trim()), ['color: #C42B41;', 'background: #FFFFFF;']);
  assert.ok(ratio(parse('#C42B41').rgb, white) >= 4.5);
  assert.match(rulesOf('.wallet-pay').join(), /background: var\(--btn-bg\); color: var\(--btn-fg\);/);
  assert.ok(rulesOf('.wallet-pay[aria-disabled="true"]:active').some((b) => /transform: none/.test(b)));
});
test('样式：最窄的手机，抽出来的卡那一排收紧一点，RHB Bank、Maybank 跟「这期还了」才放得下；360 宽起跟以前一样', () => {
  const at = (v, w) => { const m = /min\((\d+)px, calc\(([\d.]+)vw - (\d+)px\)\)/.exec(v); assert.ok(m, v); return Math.min(+m[1], (m[2] * w) / 100 - m[3]); };
  const gap = /gap: 13px ([^;]+);/.exec(rulesOf('.bkc-top')[0])[1];
  const pad = /padding: 0 ([^;]+);/.exec(rulesOf('.bkc-tag').find((b) => /inline-flex/.test(b)))[1];
  assert.deepEqual([360, 440].map((w) => [at(gap, w), at(pad, w)]), [[12, 11], [12, 11]]);
  assert.deepEqual([at(gap, 320), at(pad, 320)], [8, 9]);
});
test('样式：logo 载不到时不留白方块（白方块里只放官方 logo）：换成跟小牌一样的淡底，图示跟卡上的字同色', () => {
  assert.deepEqual(rulesOf('.bkc-tile > .bank-logo.is-off').map((b) => b.trim()), ['background: var(--chip); color: var(--cink);']);
  assert.ok(css.indexOf('.bkc-tile > .bank-logo.is-off') > css.indexOf('.bank-logo.is-off {'));
});

// ---------------- 原始码 ----------------
test('原始码：「今天」只用 todayMY(new Date())；Pocket 那叠照旧用 stack.js；日志只记错误种类；home.js 那一路不 import 卡包（会循环）', () => {
  const src = read('js/ui/cards-page.js');
  assert.equal(src.split('new Date()').length, src.split('todayMY(new Date())').length);
  assert.doesNotMatch(src, /getDate\(|getMonth\(|toLocaleDateString/);
  for (const f of ['js/ui/wallet.js', 'js/ui/pocket-page.js']) assert.match(read(f), /from '\.\/stack\.js'/);
  const seen = new Set();
  const walk = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    for (const m of read(f).matchAll(/(?:from|import) '(\.[^']+)'/g)) walk(new URL(m[1], `file:///${f}`).pathname.slice(1));
  };
  walk('js/ui/home.js');
  assert.ok(seen.has('js/ui/hidden-sync.js') && seen.has('js/pocket-period.js'), [...seen].join());
  for (const f of seen) assert.doesNotMatch(f, /ui\/(cards-|wallet|bank-card)/);
});
