// 卡包「卡片」那一叠（v5.7；设计 .superpowers/sdd/2026-12-29-cards-stack/design 的 README）：js/ui/cards-stack.js 画、js/ui/cards-page.js 管什么时候画。
// 取代以前的大卡（cards-hero.test.js）和清单（cards-list.test.js）；「我还了」的规则（连按、过期才按、撤销、改回还没还、换规则）整组搬过来。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fire } from './helpers/fake-dom.js';
import { flush, said, withDom } from './helpers/pocket-ui.js';
import { stripComments } from './helpers/strip-comments.js';
import { mountCards } from '../js/ui/cards-page.js';
import { cardState } from '../js/card-periods.js';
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

/** 挂好卡包页跑 fn。shown：眼睛开着（看得到金额）；reduce：减少动态效果。pay：换成测试自己的 onPay（预设：真的标到按的那一期）。 */
async function page(t, { cards = SIX, shown = true, reduce = false, read = () => {} } = {}, fn) {
  const mm = globalThis.matchMedia;
  globalThis.matchMedia = (q) => ({ matches: reduce && /reduced-motion/.test(q) });
  said();
  try {
    await withDom(t, async (ui) => {
      const { dom } = ui;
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
      store.cards = () => { read(); return all.call(store); };
      const storage = memStorage();
      setHiddenAll(storage, !shown);
      const badges = [];
      const opened = [];
      const paid = [];
      const p = {
        ...ui, screen, store, storage, badges, opened, paid,
        pay: (c) => { store.update(c.id, { paid_through: cardState(c, TODAY).payTarget }); },
        open: () => {},
      };
      p.cards = mountCards(screen, store, {
        storage, onBadge: (n) => badges.push(n),
        onOpenCard: (...a) => { opened.push(a); return p.open(...a); },
        onPay: (c, more) => { paid.push(c.name); p.more = more; return p.pay(c, more); },
      });
      p.list = screen.querySelector('.cards-stack');
      p.rows = () => p.list.children;
      p.names = () => p.rows().map((li) => li.querySelector('.bkc-name').textContent);
      p.row = (name) => p.rows().find((li) => li.querySelector('.bkc-name').textContent === name);
      p.front = () => p.rows()[p.rows().length - 1];
      p.hit = (li) => li.querySelector('.pkc-hit');
      p.payBtn = () => ui.live('.bkc-pay');
      p.tap = (name) => fire(p.hit(p.row(name)), 'click');
      p.tapPay = () => { const [b] = p.payBtn(); assert.ok(b, '最前面那张要有「我还了」'); fire(b, 'click'); };
      p.strip = (name) => p.row(name).querySelector('.pkc-strip').textContent;
      p.face = (name) => p.row(name).querySelector('.pkc-face').textContent;
      p.gated = () => p.payBtn().map((b) => b.getAttribute('aria-disabled') === 'true');
      p.wait = async (ms) => { for (let i = 0; i < ms; i += 1) ui.tick(1); await flush(); }; // 一格一格走：假时钟一次跳过去，中间才设的计时器会晚到
      await flush();
      await fn(p);
    }, NOW);
  } finally { if (mm === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = mm; }
}

/** 每张卡照它现在排第几回位置（同真的画面：后面的 56 一条、窄一点），记下每段动作。 */
function placed(p) {
  const log = [];
  const wire = (li) => {
    if (li.wired) return;
    li.wired = true;
    li.getBoundingClientRect = () => {
      const i = p.list.children.indexOf(li);
      if (i < 0) return { top: 0, bottom: 0, left: 0, width: 0, height: 0 };
      const last = i === p.list.children.length - 1;
      return { top: 181 + i * 56, bottom: 400 + i * 56, left: last ? 16 : 20, width: last ? 408 : 400, height: 218 };
    };
    const run = [];
    li.animate = (f, o) => { const a = { who: li.querySelector('.bkc-name').textContent, from: f[0], ms: o.duration, stopped: false, cancel() { a.stopped = true; }, finished: Promise.resolve() }; log.push(a); run.push(a); return a; };
    li.getAnimations = () => run.filter((a) => !a.stopped);
  };
  p.rows().forEach(wire);
  const mk = p.dom.doc.createElement;
  p.dom.doc.createElement = (tag) => { const el = mk(tag); if (tag === 'li') wire(el); return el; };
  return log;
}
const flow = (log) => Object.fromEntries(log.splice(0).map((x) => [x.who, [x.from.opacity, x.from.transform, x.ms]]));

// ---------------- 样子和顺序 ----------------
test('叠法：越急越前面，最前面那张在最后；没设到期日的在最上面；大卡、清单和「其他 N 张」那些字都没有了', async (t) => {
  await page(t, {}, async (p) => {
    assert.deepEqual(p.names(), ['GXBank', 'UOB', '新家', 'Maybank', 'Public Bank 车贷', 'CIMB Bank']);
    assert.deepEqual(p.rows().map((li) => [li.classList.contains('is-strip'), li.classList.contains('is-front')]),
      [[true, false], [true, false], [true, false], [true, false], [true, false], [false, true]]);
    assert.deepEqual(p.rows().map((li) => li.style.getPropertyValue('--i')), ['0', '1', '2', '3', '4', '5']);
    assert.equal(p.list.style.getPropertyValue('--n'), '5');
    assert.equal(p.list.getAttribute('role'), 'list');
    assert.ok(p.list.classList.contains('pk-stack') && !p.list.classList.contains('home-card-wrap'), '跟 Pocket 同一套；没有青、米那两条边');
    assert.doesNotMatch(p.screen.textContent, /其他|共 \d|这几天不用还|这期都还了|没有要还的|下一笔/);
  });
});

test('一条和摊开的字：logo、名字、类型、右边那句；最前面＝规则、大字、卡号、金额、小牌', async (t) => {
  await page(t, {}, async (p) => {
    assert.deepEqual(p.names().map(p.strip), ['GXBankDebit**** 0417', 'UOBCredit还有 18 天', '新家房贷还有 14 天', 'MaybankCredit还有 2 天', 'Public Bank 车贷今天到期', 'CIMB BankCredit已过 6 天']);
    assert.equal(p.face('CIMB Bank'), 'CIMB BankCredit过期了每月 12 号4364 **** 0921已过6天');
    assert.equal(p.face('Public Bank 车贷'), 'Public Bank 车贷每月 18 号今天到期RM 1,250.00 / 月');
    assert.equal(p.face('GXBank'), 'GXBankDebit卡号4895 **** 0417');
    const kind = (name) => p.row(name).querySelector('.bkc-tail').className.replace('bkc-tail', '').trim();
    assert.deepEqual(['GXBank', 'UOB', 'Maybank', 'Public Bank 车贷', 'CIMB Bank'].map(kind), ['', '', 'is-near', 'is-near', 'is-over']);
    assert.ok(p.row('CIMB Bank').querySelector('.bkc-tag').classList.contains('is-over'));
    assert.equal(p.row('CIMB Bank').querySelector('.bkc-gap').hidden, false, '有「我还了」就留位置');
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

test('logo 和颜色：看名字里有没有写银行（自己打的名字也算）；没有银行的是黑卡，放自己的图示', async (t) => {
  await page(t, { cards: [...SIX, card('c-ins', 'Great Eastern', '保险', 9, '2026-12')] }, async (p) => {
    const look = (name) => {
      const li = p.row(name);
      const imgs = li.querySelectorAll('img');
      assert.equal(li.querySelectorAll('.bkc-tile').length, 2, '一条和摊开各一块');
      return [imgs.map((i) => i.getAttribute('src')), li.querySelectorAll('.bkc-tile').every((x) => x.classList.contains('is-dark')),
        ['--lit', '--main', '--deep', '--cink', '--csub', '--wave'].map((k) => li.style.getPropertyValue(k))];
    };
    const inks = (card, wave = card[2]) => [...card, wave]; // 卡面的光平常就是深色，只有 Maybank 另外写
    const src = (code) => [`./icons/banks/${code}.webp`, `./icons/banks/${code}.webp`];
    assert.deepEqual(look('CIMB Bank'), [src('cimb'), false, inks(bankOf('CIMB Bank').card)]);
    assert.deepEqual(look('Public Bank 车贷'), [src('pbb'), false, inks(bankOf('Public Bank').card)]);
    assert.deepEqual(look('新家'), [[], true, inks(BLACK_CARD)]);
    assert.deepEqual(look('Great Eastern'), [[], true, inks(BLACK_CARD)]);
    assert.deepEqual(look('Maybank'), [src('mbb'), false, inks(bankOf('Maybank').card, '#EE9A00')]);
    assert.deepEqual(rulesOf('.bkc-wave').map((b) => b.trim()), ['fill: var(--wave); fill-opacity: var(--waveo);']);
    // 字是深色的卡（Maybank 黄）另外标出来：光、小牌、「我还了」的颜色不一样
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

test('眼睛关着：卡号、金额换成点点，天数看得到；按眼睛马上换；读屏念「已隐藏」', async (t) => {
  await page(t, { shown: false }, async (p) => {
    assert.doesNotMatch(p.list.textContent, /4364|0921|0417|1,250/);
    assert.match(p.strip('GXBank'), new RegExp(`\\*{4} ${MASK}$`));
    assert.match(p.strip('UOB'), /还有 18 天/);
    assert.match(p.hit(p.front()).getAttribute('aria-label'), /已隐藏$/);
    fire(p.one('.cards-eye'), 'click');
    assert.match(p.face('CIMB Bank'), /4364 \*{4} 0921/);
    assert.equal(p.cards.amountsHidden(), false);
    assert.equal(readHidden(p.storage), false);
    p.storage.setItem = () => { throw new Error('存不了'); };
    fire(p.one('.cards-eye'), 'click');
    assert.equal(p.cards.amountsHidden(), true, '存不进去也跟画面一样');
    assert.doesNotMatch(p.list.textContent, /4364|0921/);
  });
});

test('读屏：看得到的字不重复念；后面那条念「把 … 放到最前面」、最前面念「打开 …」；后面的没有按得到的「我还了」', async (t) => {
  await page(t, {}, async (p) => {
    for (const li of p.rows()) {
      for (const k of li.children) if (!/pkc-hit|bkc-pay/.test(k.className)) assert.equal(k.getAttribute('aria-hidden'), 'true', k.className);
    }
    assert.equal(p.hit(p.row('UOB')).getAttribute('aria-label'), '把 UOB 放到最前面，还有 18 天，Credit');
    assert.equal(p.hit(p.front()).getAttribute('aria-label'), '打开 CIMB Bank，Credit，已过 6 天，每月 12 号，4364 **** 0921');
    assert.deepEqual(p.payBtn().map((b) => b.getAttribute('aria-label')), ['CIMB Bank 我还了']);
    assert.ok(p.front().contains(p.payBtn()[0]));
  });
});

test('没有卡：空的画面；全部没设到期日、只有一张：照样有一张摊开的真的卡', async (t) => {
  await page(t, { cards: [] }, async (p) => {
    assert.ok(p.dom.visible(p.one('.cards-empty')));
    assert.equal(p.list.hidden, true);
    p.store.add(GX);
    assert.equal(p.screen.querySelector('.cards-empty').hidden, true);
    assert.deepEqual([p.list.hidden, p.names(), p.payBtn().length], [false, ['GXBank'], 0]);
    assert.equal(p.front().querySelector('.bkc-gap').hidden, true, '没有「我还了」就不留位置');
    assert.equal(p.list.style.getPropertyValue('--n'), '0');
    p.store.remove('c-gx');
    assert.equal(p.list.hidden, true);
    assert.equal(p.rows().length, 0);
  });
});

test('小红点：快到期、过期还没还的有几张；还了、跨日回到 App 都重算', async (t) => {
  await page(t, {}, async (p) => {
    assert.deepEqual(p.badges, [3]);
    p.store.update('c-may', { paid_through: '2026-12' });
    assert.equal(p.badges[p.badges.length - 1], 2);
    p.tick(11 * 86400000); // 12-29：新家 1 月 1 号，还有 3 天
    p.dom.doc.fire('visibilitychange');
    assert.equal(p.badges[p.badges.length - 1], 3);
  });
});

// ---------------- 抽到最前面、打开 ----------------
test('点后面的：抽到最前面，其他照旧；念一声；不打开。再点最前面的才打开那张', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('UOB');
    assert.deepEqual(p.names(), ['GXBank', '新家', 'Maybank', 'Public Bank 车贷', 'CIMB Bank', 'UOB']);
    assert.equal(said(), 'UOB 放到最前面了');
    assert.equal(p.opened.length, 0);
    assert.deepEqual(p.payBtn().map((b) => b.getAttribute('aria-label')), ['UOB 我还了']);
    p.tap('GXBank');
    assert.deepEqual(p.names(), ['新家', 'Maybank', 'Public Bank 车贷', 'CIMB Bank', 'UOB', 'GXBank']);
    p.tap('GXBank');
    assert.equal(p.opened.length, 1);
    assert.equal(p.opened[0][0].id, 'c-gx');
    assert.deepEqual(Object.keys(p.opened[0][1]).sort(), ['onUndone', 'onUnpaid']);
    p.cards.enter();
    assert.deepEqual(p.names(), ['GXBank', 'UOB', '新家', 'Maybank', 'Public Bank 车贷', 'CIMB Bank'], '离开再进来：照到期日重新排');
  });
});

test('打开编辑、改了日期：那张留在最前面，不会自己跑掉；离开再进来才照新的日期排', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('CIMB Bank');
    p.store.update('c-cimb', { due_day: 30, start_on: TODAY, paid_through: '' });
    assert.equal(p.names()[5], 'CIMB Bank');
    p.cards.enter();
    assert.equal(p.names()[5], 'Public Bank 车贷');
  });
});

test('「最先要还」跟着最急的那张，不跟着位置', async (t) => {
  await page(t, { cards: [MAY, HL, PB] }, async (p) => {
    p.tap('Maybank');
    assert.equal(p.front().querySelector('.bkc-tag').hidden, true);
    assert.match(p.face('Public Bank 车贷'), /最先要还/);
  });
});

test('动作：抽出来的从原本的位置淡入放下来（500），其他同时补位（520）；减少动态效果只有那张淡入', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    const log = placed(p);
    p.tap('新家');
    assert.deepEqual(flow(log), {
      新家: [0, `translateY(-112px) scale(${400 / 408})`, 500],
      Maybank: [undefined, 'translateY(56px) scale(1)', 520],
      'Public Bank 车贷': [undefined, `translateY(56px) scale(${408 / 400})`, 520],
    });
  });
  await page(t, { cards: [PB, MAY, HL], reduce: true }, async (p) => {
    const log = placed(p);
    p.tap('新家');
    assert.deepEqual(flow(log), { 新家: [0, undefined, 200] });
  });
});

test('动作：飞到一半又点另一张：上一次的先停掉，再从当下的位置接；拿掉的那张不动', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    const log = placed(p);
    p.tap('新家');
    const first = log.splice(0);
    p.tap('Maybank');
    assert.deepEqual([first.length, first.every((a) => a.stopped)], [3, true]);
    log.length = 0;
    p.store.remove('c-hl');
    assert.deepEqual([log.length > 0, log.some((a) => a.who === '新家')], [true, false]);
  });
});

test('很多张：抽到前面的那张在画面外 → 捲过去看得到', async (t) => {
  const many = Array.from({ length: 20 }, (_, i) => card(`m${i}`, `假卡${i}`, '保险', 1 + i, '2026-12'));
  await page(t, { cards: many }, async (p) => {
    const li = p.rows()[0];
    const seen = [];
    li.scrollIntoView = (o) => seen.push([o.block, o.behavior]);
    fire(p.hit(li), 'click');
    assert.deepEqual(seen, [['nearest', 'smooth']]);
  });
});

// ---------------- 别台同步进来 ----------------
test('资料没变：节点一个都不换（焦点、读屏不跳）；变了一张只换那张；焦点在哪张就留在哪张', async (t) => {
  await page(t, {}, async (p) => {
    const nodes = () => p.rows().flatMap((li) => [li, ...li.querySelectorAll('span'), ...li.querySelectorAll('button')]);
    const was = nodes();
    p.store.notify();
    p.cards.rerender();
    p.store.update('c-uob', { note: '看不到的备注' });
    assert.ok(nodes().length === was.length && nodes().every((x, i) => x === was[i]));
    const keep = p.row('Maybank').querySelector('.bkc-name');
    p.hit(p.row('UOB')).focus();
    p.store.update('c-uob', { name: 'Ryt Bank' });
    assert.equal(p.row('Maybank').querySelector('.bkc-name'), keep);
    assert.equal(p.dom.doc.activeElement, p.hit(p.row('Ryt Bank')));
    p.tap('Ryt Bank');
    p.tap('Ryt Bank');
    assert.equal(p.opened[0][0].note, '看不到的备注', '点下去拿到的是最新的资料');
  });
});

test('同步改了顺序：安静地滑过去，不抽、不念；正在动的时候只换字，等动完再换位置', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    const log = placed(p);
    p.store.update('c-pb', { paid_through: '2026-12' });
    assert.deepEqual(p.names(), ['Public Bank 车贷', '新家', 'Maybank']);
    assert.ok(Object.values(flow(log)).every(([opacity, , ms]) => opacity === undefined && ms === 520));
    assert.equal(said(), '');
    p.tick(100);
    p.store.update('c-may', { paid_through: '2026-12' });
    assert.deepEqual(p.names(), ['Public Bank 车贷', '新家', 'Maybank'], '还在动：先不换位置');
    assert.match(p.strip('Maybank'), /这期还了/, '字先换');
    assert.equal(log.length, 0);
    p.tick(519);
    assert.equal(p.names()[2], 'Maybank');
    p.tick(1);
    assert.deepEqual(p.names(), ['Maybank', 'Public Bank 车贷', '新家']);
    // 动完以后又通知一次：不会再动
    log.length = 0;
    p.tick(5000);
    p.store.notify();
    assert.equal(log.length, 0);
  });
});

test('正在动的时候删掉一张、多一张：马上拿掉、马上放进去；抽到前面的那张被删了，后面的补上来，点不到已经不在的卡', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('UOB');
    p.store.remove('c-uob');
    assert.deepEqual(p.names(), ['GXBank', '新家', 'Maybank', 'Public Bank 车贷', 'CIMB Bank']);
    assert.ok(p.front().classList.contains('is-front'));
    p.store.add(UOB);
    assert.deepEqual(p.names(), ['GXBank', 'UOB', '新家', 'Maybank', 'Public Bank 车贷', 'CIMB Bank'], '回来的那张照到期日放');
  });
});

// ---------------- 新加一张 ----------------
const NEW = card('c-new', 'RHB Bank', '信用卡', 28, '2026-11', { updated_at: '2026-12-18T04:00:00.000Z' });
test('新加一张：面板还开着时先不画；关好了才从下面上来，叠在最前面；离开再进来才照到期日排', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
    const log = placed(p);
    let layer;
    p.open = () => { layer = pushLayer(); };
    fire(p.one('.cards-add'), 'click');
    assert.deepEqual(p.opened, [[null]]);
    p.store.add(NEW);
    assert.deepEqual(p.names(), ['Maybank', 'Public Bank 车贷'], '面板挡着，先不画');
    assert.equal(p.badges[p.badges.length - 1], 2);
    layer.close();
    assert.deepEqual(p.names(), ['Maybank', 'Public Bank 车贷', 'RHB Bank']);
    assert.deepEqual(flow(log), {
      'RHB Bank': [0, 'translateY(150px) scale(0.94)', 620],
      'Public Bank 车贷': [undefined, `translateY(0px) scale(${408 / 400})`, 520],
      Maybank: [undefined, 'translateY(0px) scale(1)', 520],
    });
    p.cards.enter();
    assert.deepEqual(p.names(), ['RHB Bank', 'Maybank', 'Public Bank 车贷']);
  });
});

test('新加第一张：空的画面换成那张，一样从下面上来；没存就关掉：什么都不变，之后同步进来的卡照平常放', async (t) => {
  await page(t, { cards: [] }, async (p) => {
    const log = placed(p);
    let layer;
    p.open = () => { layer = pushLayer(); };
    fire(p.one('.cards-add'), 'click');
    p.store.add(NEW);
    assert.equal(p.screen.querySelector('.cards-empty').hidden, false, '面板底下先不变');
    layer.close();
    assert.equal(p.screen.querySelector('.cards-empty').hidden, true);
    assert.deepEqual(flow(log), { 'RHB Bank': [0, 'translateY(150px) scale(0.94)', 620] });
    p.tick(1000);
    fire(p.one('.cards-add'), 'click');
    layer.close();
    log.length = 0;
    p.store.add(MAY);
    assert.deepEqual(p.names(), ['Maybank', 'RHB Bank'], '刚加的那张留在最前面，离开再进来才重新排');
    assert.ok(!Object.values(flow(log)).some(([, from]) => /150px/.test(from)));
  });
});

test('还完那 1 秒里按「＋」：面板底下不重排，关掉以后那张还在最前面', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tapPay();
    await flush();
    await p.wait(300);
    let layer;
    p.open = () => { layer = pushLayer(); };
    fire(p.one('.cards-add'), 'click');
    await p.wait(3000);
    layer.close();
    assert.equal(p.names()[2], 'Public Bank 车贷');
  });
});

// ---------------- 我还了 ----------------
test('按「我还了」：那张先写「✓ 这期还了」，停 1 秒，再退到后面，下一张自己上来', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tapPay();
    await flush();
    assert.deepEqual(p.paid, ['Public Bank 车贷']);
    assert.equal(p.names()[2], 'Public Bank 车贷');
    assert.match(p.face('Public Bank 车贷'), /下次 1 月 18 号.*这期还了/);
    assert.ok(p.front().querySelector('.bkc-big').classList.contains('is-paid'));
    const ticks = (li) => ['.bkc-big', '.bkc-tail'].map((s) => li.querySelectorAll(`${s} > svg`).length);
    assert.deepEqual([ticks(p.front()), ticks(p.row('Maybank'))], [[1, 1], [0, 0]], '「这期还了」前面有勾，别的没有');
    assert.equal(p.payBtn().length, 0);
    assert.equal(p.front().querySelector('.bkc-gap').hidden, true);
    assert.equal(p.opened.length, 0, '不会顺便打开编辑');
    await p.wait(999);
    assert.equal(p.names()[2], 'Public Bank 车贷');
    await p.wait(1);
    assert.deepEqual(p.names(), ['Public Bank 车贷', '新家', 'Maybank']);
    assert.match(p.face('Maybank'), /最先要还/);
  });
});

test('连按：下一张的「我还了」滑到同一个位置，再过 800 才按得下去', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.tapPay();
    await flush();
    await p.wait(1000);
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

test('1 秒内点了别张：马上照他的，之后不会被弹回去；800 以后可以按那张的「我还了」', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('Maybank');
    p.tapPay();
    await flush();
    await p.wait(400);
    p.tap('UOB');
    assert.equal(p.names()[5], 'UOB');
    await p.wait(799);
    assert.deepEqual(p.gated(), [true]);
    await p.wait(1);
    assert.deepEqual(p.gated(), [false]);
    await p.wait(5000);
    assert.equal(p.names()[5], 'UOB');
  });
});

test('1 秒内离开再进来：马上照到期日排好，旧的那次不会再排一次', async (t) => {
  await page(t, {}, async (p) => {
    p.tap('Maybank');
    p.tapPay();
    await flush();
    p.cards.enter();
    assert.deepEqual(p.names(), ['GXBank', 'Maybank', 'UOB', '新家', 'Public Bank 车贷', 'CIMB Bank']);
    p.tap('UOB');
    await p.wait(1000);
    assert.equal(p.names()[5], 'UOB');
    assert.deepEqual(p.gated(), [false]);
  });
});

test('有没有标成只看资料，不看 onPay 回什么：回 true 但没标＝没标；回 false、之后才丢错但真的标了＝标了', async (t) => {
  await page(t, {}, async (p) => {
    p.pay = async () => true;
    p.tapPay();
    await p.wait(3000);
    assert.equal(p.names()[5], 'CIMB Bank');
    assert.equal(p.payBtn().length, 1);
  });
  for (const after of [() => false, () => { throw new RangeError('假的秘密'); }]) {
    await page(t, {}, async (p) => {
      const mark = p.pay;
      p.pay = async (c) => { mark(c); return after(); };
      p.tapPay();
      await flush();
      assert.match(p.face('CIMB Bank'), /这期还了/);
      await p.wait(1000);
      assert.equal(p.names()[5], 'Public Bank 车贷');
    });
  }
});

test('没有标成（取消、失败、丢错）：顺序不动、按钮 800 以后回来；丢错只记种类', async (t) => {
  for (const pay of [() => {}, async () => {}, () => { throw new RangeError('假的秘密'); }, async () => { throw new RangeError('假的秘密'); }]) {
    await page(t, {}, async (p) => {
      p.pay = pay;
      p.tapPay();
      await flush();
      assert.deepEqual(p.gated(), [true]);
      await p.wait(799);
      assert.deepEqual(p.gated(), [true]);
      await p.wait(1);
      assert.deepEqual(p.gated(), [false]);
      await p.wait(5000);
      assert.deepEqual([p.names()[5], p.payBtn().length], ['CIMB Bank', 1]);
      assert.doesNotMatch(p.logs.join('\n'), /假的秘密|CIMB/);
      assert.equal(p.logs.length, /throw/.test(String(pay)) ? 1 : 0);
    });
  }
});

test('停 1 秒的时候别台刚好换了顺序、还在动：1 秒到了照样马上重排，焦点在新的最前面那张', async (t) => {
  await page(t, { cards: [PB, MAY, HL, UOB] }, async (p) => {
    p.payBtn()[0].focus();
    p.tapPay();
    await flush();
    await p.wait(900);
    p.store.update('c-hl', { paid_through: '2027-01' });
    assert.deepEqual(p.names(), ['新家', 'UOB', 'Maybank', 'Public Bank 车贷']);
    await p.wait(100);
    assert.equal(p.names()[3], 'Maybank');
    assert.equal(p.dom.doc.activeElement, p.hit(p.row('Maybank')));
  });
});

test('面板还没关好就离开再进来：旧的那次不会再把他抽的那张换掉', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    const layer = pushLayer();
    p.tapPay();
    await flush();
    p.cards.enter();
    layer.close();
    p.tap('新家');
    await p.wait(2000);
    assert.equal(p.names()[2], '新家');
    assert.deepEqual(p.gated(), [false]);
  });
});

test('面板那条路：面板还开着时按不了；存好了那张先写「这期还了」，等面板关好再停 1 秒才重排', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    const d = deferred();
    const layer = pushLayer();
    p.pay = () => d.promise;
    p.tapPay();
    await p.wait(5000);
    assert.deepEqual(p.gated(), [true], '面板开多久都不能再按');
    p.store.update('c-pb', { paid_through: '2026-12' });
    d.resolve();
    await flush();
    await p.wait(3000);
    assert.equal(p.names()[2], 'Public Bank 车贷', '面板还没关好，不排');
    layer.close();
    await p.wait(999);
    assert.equal(p.names()[2], 'Public Bank 车贷');
    await p.wait(1);
    assert.equal(p.names()[2], 'Maybank');
  });
});

test('过期才按的：状态已经是下一期，这次进来期间一直写「这期还了」、没有按钮（面板还没关就这样写）；离开再进来才照新的状态', async (t) => {
  const late = card('c-late', 'Maybank', '信用卡', 20, '2026-10'); // 11 月 20 号那期没还，12 月 20 号还有 2 天
  await page(t, { cards: [late, UOB] }, async (p) => {
    assert.match(p.strip('Maybank'), /已过 28 天/);
    const d = deferred();
    p.pay = () => d.promise;
    p.tapPay();
    p.store.update('c-late', { paid_through: '2026-11' });
    assert.match(p.face('Maybank'), /下次 12 月 20 号.*这期还了/, '还没做完就先换字，不会闪一下「还有 2 天」');
    d.resolve();
    await flush();
    await p.wait(1000);
    assert.deepEqual([p.names()[1], p.payBtn().length], ['Maybank', 0]);
    p.store.notify();
    assert.match(p.face('Maybank'), /这期还了/);
    p.cards.enter();
    assert.match(p.face('Maybank'), /还有2天/);
    assert.equal(p.payBtn().length, 1);
  });
});

test('过期才按的，下一期也快到了：还是退到还没还的急的后面，「最先要还」写在真的要还的那张', async (t) => {
  const late = card('c-late', 'Maybank', '信用卡', 20, '2026-10');
  await page(t, { cards: [late, card('c-21', 'RHB Bank', '信用卡', 21, '2026-11'), UOB] }, async (p) => {
    p.tapPay();
    await flush();
    await p.wait(1000);
    assert.deepEqual(p.names(), ['UOB', 'Maybank', 'RHB Bank']);
    assert.match(p.face('RHB Bank'), /最先要还/);
    assert.match(p.strip('Maybank'), /这期还了/);
  });
});

test('撤销：那张回到最前面、按钮回来；过期才按的也一样；没退回（别台又标了）就还是「这期还了」', async (t) => {
  await page(t, { cards: [CIMB, PB, UOB] }, async (p) => {
    p.tapPay();
    await flush();
    await p.wait(1800);
    assert.equal(p.names()[2], 'Public Bank 车贷');
    p.store.update('c-cimb', { paid_through: '2026-11' });
    p.more.onUndone();
    assert.deepEqual([p.names()[2], p.payBtn().length], ['CIMB Bank', 1]);
    assert.match(p.face('CIMB Bank'), /已过6天/);
    // 不急的那张：撤销以后也回到最前面（照到期日它不会在最前面）
    p.tap('UOB');
    p.tapPay();
    await flush();
    await p.wait(1800);
    assert.equal(p.names()[2], 'CIMB Bank');
    p.store.update('c-uob', { paid_through: '2026-12' });
    p.more.onUndone();
    assert.equal(p.names()[2], 'UOB');
    // 撤销成功、资料却还在那一期
    p.tap('CIMB Bank');
    p.tapPay();
    await flush();
    await p.wait(1800);
    p.more.onUndone();
    assert.equal(p.names()[2], 'Public Bank 车贷', '没有真的退回：什么都不动');
    assert.match(p.strip('CIMB Bank'), /这期还了/);
    assert.deepEqual(p.payBtn().map((b) => b.getAttribute('aria-label')), ['Public Bank 车贷我还了']);
  });
});

test('不是过期才按的：别台改回还没还（没有经过这台的「撤销」），按钮马上回来', async (t) => {
  for (const [name, id, was] of [['Public Bank 车贷', 'c-pb', '2026-11'], ['Maybank', 'c-may', '2026-11'], ['UOB', 'c-uob', '2026-12']]) {
    await page(t, { cards: [PB, MAY, UOB] }, async (p) => {
      p.tap(name);
      p.tapPay();
      await flush();
      assert.match(p.face(name), /这期还了/);
      await p.wait(1800);
      p.store.update(id, { paid_through: was });
      assert.doesNotMatch(p.face(name) + p.strip(name), /这期还了/, name);
      p.tap(name);
      assert.deepEqual(p.payBtn().map((b) => b.getAttribute('aria-label').startsWith(name)), [true], name);
    });
  }
});

// 卡被删掉（这台、别台都可能）的三个时候：不丢错、其他照画
test('卡不在了：「我还了」做到一半被删、过期才按以后被删、按「撤销」时已经被删', async (t) => {
  await page(t, { cards: [CIMB, PB, UOB] }, async (p) => {
    const d = deferred();
    p.pay = () => d.promise;
    p.tapPay();
    p.store.remove('c-cimb');
    d.resolve();
    await flush();
    await p.wait(800);
    assert.deepEqual([p.names(), p.gated(), p.logs], [['UOB', 'Public Bank 车贷'], [false], []]);
  });
  await page(t, { cards: [CIMB, PB, UOB] }, async (p) => {
    p.tapPay();
    await flush();
    await p.wait(1800);
    p.store.remove('c-cimb');
    p.store.update('c-uob', { name: 'Ryt Bank' });
    p.more.onUndone();
    assert.deepEqual([p.names(), p.logs], [['Ryt Bank', 'Public Bank 车贷'], []]);
  });
});

test('撤销按得很快（还没重排）：留在最前面，1 秒到了也不会跑掉；跨过离开再进来的撤销不算', async (t) => {
  await page(t, { cards: [MAY, PB, HL] }, async (p) => {
    p.tap('新家');
    p.tapPay();
    await flush();
    await p.wait(300);
    p.store.update('c-hl', { paid_through: '2026-12' });
    p.more.onUndone();
    await p.wait(5000);
    assert.equal(p.names()[2], '新家');
    p.tapPay();
    await flush();
    const old = p.more;
    p.cards.enter();
    p.store.update('c-hl', { paid_through: '2026-12' });
    old.onUndone();
    assert.equal(p.names()[2], 'Public Bank 车贷');
  });
});

test('动作跨过离开再进来才结束：不算进新的这次，按钮照资料', async (t) => {
  await page(t, { cards: [CIMB, UOB] }, async (p) => {
    const d = deferred();
    p.pay = () => d.promise;
    p.tapPay();
    p.cards.enter();
    p.store.update('c-cimb', { paid_through: '2026-12', due_day: 19 });
    p.store.update('c-cimb', { paid_through: '2026-11' });
    d.resolve();
    await flush();
    assert.equal(p.payBtn().length, 1);
    assert.doesNotMatch(p.face('CIMB Bank'), /这期还了/);
    await p.wait(800);
    assert.deepEqual(p.gated(), [false]);
  });
});

test('编辑面板「改回还没还」：按钮马上回来、那张留在最前面；那次改回再撤销 → 又变回「这期还了」', async (t) => {
  await page(t, { cards: [CIMB, UOB] }, async (p) => {
    p.tapPay();
    await flush();
    await p.wait(1800);
    assert.deepEqual(p.names(), ['CIMB Bank', 'UOB']);
    p.tap('CIMB Bank');
    p.tap('CIMB Bank');
    assert.equal(p.opened.length, 1);
    const [, hooks] = p.opened[p.opened.length - 1];
    p.store.update('c-cimb', { paid_through: '2026-11' });
    assert.equal(p.payBtn().length, 0, '别台改回的不算，要等这台的回呼');
    hooks.onUnpaid();
    assert.deepEqual([p.names()[1], p.payBtn().length], ['CIMB Bank', 1]);
    p.store.update('c-cimb', { paid_through: '2026-12' });
    hooks.onUndone();
    assert.match(p.face('CIMB Bank'), /这期还了/);
    assert.equal(p.payBtn().length, 0);
  });
});

test('过期才按以后，到期规则改了：从今天重新算期，按钮照新的规则马上回来', async (t) => {
  await page(t, { cards: [CIMB, UOB] }, async (p) => {
    p.tapPay();
    await flush();
    await p.wait(1800);
    p.store.update('c-cimb', { due_day: 19, start_on: TODAY, paid_through: '' });
    assert.deepEqual(p.names(), ['UOB', 'CIMB Bank']);
    assert.match(p.face('CIMB Bank'), /明天到期/);
    assert.equal(p.payBtn().length, 1);
  });
});

test('过期才按的，存好以前离开再进来：新的这次照资料写下一期、有按钮', async (t) => {
  await page(t, { cards: [CIMB, UOB] }, async (p) => {
    const d = deferred();
    p.pay = () => d.promise;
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

test('焦点（键盘、读屏）：按完「我还了」移到那张自己；重排以后移到新的最前面那张；没在这里的焦点不抢', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    p.payBtn()[0].focus();
    p.tapPay();
    await flush();
    assert.equal(p.dom.doc.activeElement, p.hit(p.row('Public Bank 车贷')));
    await p.wait(1000);
    assert.equal(p.dom.doc.activeElement, p.hit(p.row('Maybank')));
    await p.wait(800);
    p.one('.cards-eye').focus();
    p.tapPay();
    await flush();
    await p.wait(1800);
    assert.equal(p.dom.doc.activeElement, p.one('.cards-eye'));
  });
});

test('焦点：面板那条路，关掉以后原本那颗按钮不在了 → 移到最前面那张，不掉到页面外', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
    p.payBtn()[0].focus();
    let layer;
    const d = deferred();
    p.pay = () => { layer = pushLayer(); p.dom.doc.activeElement = p.dom.doc.body; return d.promise; };
    p.tapPay();
    p.store.update('c-pb', { paid_through: '2026-12' });
    layer.close();
    d.resolve();
    await flush();
    assert.equal(p.dom.doc.activeElement, p.hit(p.row('Public Bank 车贷')));
  });
});

test('编辑面板里把最前面那张删掉：焦点移到新的最前面那张，不掉到页面外；本来就没有焦点的（用手点）不抢', async (t) => {
  for (const focused of [true, false]) {
    await page(t, { cards: [CIMB, PB, UOB] }, async (p) => {
      const { doc } = p.dom;
      let layer;
      p.open = () => { layer = pushLayer(); doc.activeElement = doc.body; };
      if (focused) p.hit(p.front()).focus();
      fire(p.hit(p.front()), 'click');
      p.store.remove('c-cimb');
      layer.close();
      assert.equal(doc.activeElement, focused ? p.hit(p.row('Public Bank 车贷')) : doc.body);
    });
  }
});

// ---------------- 半路丢错：不准卡到重开 App 才救得回 ----------------
test('按「我还了」那一下画面丢错：不会以后都按不了；只记种类', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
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

test('还完停 1 秒、要重排那一下丢错：下一张的「我还了」照样会回来', async (t) => {
  await page(t, { cards: [PB, MAY] }, async (p) => {
    p.tapPay();
    await flush();
    const { push } = p.badges;
    p.badges.push = () => { throw new TypeError('假的秘密'); };
    await assert.rejects(p.wait(1000));
    p.badges.push = push;
    p.store.notify();
    await p.wait(800);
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
    assert.deepEqual(p.names(), ['UOB', 'Public Bank 车贷']);
    p.store.notify();
    p.cards.enter();
    assert.equal(p.logs.length, 4);
    for (const s of p.logs) assert.match(s, /^\[cards\] 有一张卡的资料算不出来，先跳过：\w+$/);
    assert.deepEqual([...new Set(p.badges)], [1]);
  });
});

test('有卡，但全部算不出来：不说「这里还空空的」', async (t) => {
  await page(t, { cards: [{ ...MAY, name: '' }] }, async (p) => {
    assert.deepEqual([p.names(), p.screen.querySelector('.cards-empty').hidden, p.list.hidden], [[], true, false]);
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

test('一打开就读不到资料：不说「这里还空空的」、不报小红点；资料好了照画', async (t) => {
  let bad = true;
  await page(t, { read: () => { if (bad) throw new TypeError('假的秘密'); } }, async (p) => {
    assert.deepEqual([p.screen.querySelector('.cards-empty').hidden, p.list.hidden, p.badges], [true, true, []]);
    bad = false;
    p.store.notify();
    assert.deepEqual([p.names().length, p.list.hidden, p.badges], [6, false, [3]]);
  });
});

test('画到一半丢错：App 照样打得开、小红点照算、不留半叠；只记种类；好了以后照画', async (t) => {
  await page(t, {}, async (p) => {
    const uob = p.row('UOB').querySelector('.bkc-id');
    uob.replaceChildren = () => { throw new TypeError('假的秘密'); };
    p.store.update('c-uob', { name: 'Ryt Bank', paid_through: '2026-11', due_day: 19 });
    assert.deepEqual([p.rows().length, p.screen.querySelector('.cards-empty').hidden, p.badges[p.badges.length - 1]], [0, true, 4]);
    assert.deepEqual(p.logs, ['[cards] 画不出来：TypeError']);
    p.store.notify();
    assert.deepEqual([p.names().length, p.logs.length], [6, 1]);
    assert.match(p.strip('Ryt Bank'), /明天到期/);
  });
});

// ---------------- 进场 ----------------
test('错开进场只在切进卡包时播一次；资料变了、按眼睛都不播', async (t) => {
  await page(t, { cards: [PB, MAY, HL] }, async (p) => {
    const log = placed(p);
    p.cards.enter();
    const three = [['新家', 'translateY(12px)'], ['Maybank', 'translateY(12px)'], ['Public Bank 车贷', 'translateY(12px)']];
    assert.deepEqual(log.splice(0).map((x) => [x.who, x.from.transform]), three);
    p.tap('新家');
    log.length = 0;
    p.cards.enter();
    assert.deepEqual(log.splice(0).map((x) => [x.who, x.from.transform]), three, '抽过的排回去，不再滑一次');
    p.store.notify();
    fire(p.one('.cards-eye'), 'click');
    assert.equal(log.length, 0);
  });
});

// ---------------- 样式（真的排得对不对，靠真浏览器量；这里只锁容易漏的） ----------------
const rulesOf = (sel, from = css) => [...from.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').some((s) => s.trim() === sel)).map((m) => m[2]);
test('样式：旧的大卡、清单整组拿掉了，没人用的颜色也拿掉', () => {
  assert.doesNotMatch(css, /cards-hero|cards-list|\.card-row|card-num-mid|--row-over-dot/);
});
test('样式：增加对比度时，卡是一圈实线、没有光和白光；白的小牌、按钮、logo 方块都有线', () => {
  const mine = css.indexOf('.bkc.is-front, .bkc.is-strip { box-shadow: 0 0 0 1px var(--ink-2); }');
  const start = css.lastIndexOf('@media (prefers-contrast: more)', mine);
  const base = css.indexOf('.bkc.is-front {');
  assert.ok(base > 0 && start > base, '写在增加对比度那块、在基础规则后面');
  const block = blockAfter(css, '@media (prefers-contrast: more)', start);
  assert.ok(block.indexOf('.pkc.is-front, .pkc.is-strip') >= 0 && block.indexOf('.bkc.is-front, .bkc.is-strip') > block.indexOf('.pkc.is-front, .pkc.is-strip'), '要排在 .pkc 那条后面才盖得过');
  const inBlock = (sel) => rulesOf(sel, block);
  assert.ok(inBlock('.bkc-bg > svg').some((b) => /display: none/.test(b)));
  assert.ok(inBlock('.bkc-bg').every((b) => !/radial-gradient/.test(b)) && inBlock('.bkc-bg').length === 1, '没有白光');
  for (const sel of ['.bkc-tile', '.bkc-tile.is-dark', '.bkc-pay', '.bkc-tag', '.pkc-strip > .bkc-tail.is-near', '.pkc-strip > .bkc-tail.is-over']) {
    assert.ok(inBlock(sel).some((b) => /box-shadow: 0 0 0 1px var\(--cink\)/.test(b)), sel);
  }
});
test('样式：增加对比度时，第一排四边都留得下那圈 1px 的线（这排会裁切），里面的东西一点都不移动', () => {
  const px = (body, prop) => body.match(new RegExp(`(?:^|[ ;])${prop}: (-?\\d+)(?:px)? (-?\\d+)(?:px)? (-?\\d+)(?:px)? (-?\\d+)(?:px)?;`))?.slice(1).map(Number);
  const top = rulesOf('.bkc-top');
  assert.equal(top.length, 2, '平常一条、增加对比度一条');
  assert.match(top[0], /overflow: hidden/);
  const start = css.lastIndexOf('@media (prefers-contrast: more)', css.indexOf('.bkc.is-front, .bkc.is-strip { box-shadow: 0 0 0 1px var(--ink-2); }'));
  assert.deepEqual(rulesOf('.bkc-top', blockAfter(css, '@media (prefers-contrast: more)', start)), [top[1]]);
  const [m0, p0, m1, p1] = [px(top[0], 'margin'), px(top[0], 'padding'), px(top[1], 'margin'), px(top[1], 'padding')];
  assert.ok(p1.every((v) => v >= 1), '四边都有');
  for (const side of [0, 1, 3]) assert.equal(m1[side] + p1[side], m0[side] + p0[side], '往外多留多少，就往外推多少');
  assert.equal(p1[0] + p1[2], p0[0] + p0[2], '高度没改，所以上下留的加起来要一样');
  assert.equal(m1[0] + m1[2], m0[0] + m0[2], '下面那行不会被推动');
});
test('样式：这一叠自己要有 position: relative（Pocket 是外面的 .home-card-wrap 给的；没有的话后面的卡会跑到整页最上面）；金额跟样稿一样 600 粗', () => {
  assert.ok(rulesOf('.cards-stack').some((b) => /position: relative/.test(b)));
  assert.ok(rulesOf('.bkc-amt > b').some((b) => /font-weight: inherit/.test(b)));
  assert.match(rulesOf('.bkc-amt').join(), /font: 600 /);
});
// K：固定的颜色（跟着银行走的在 banks.test.js）
test('样式：白小牌的红字、「我还了」的字看得清楚（4.5）；停用的时候按下去没有反应', () => {
  const white = [255, 255, 255];
  assert.deepEqual(rulesOf('.bkc-tag.is-over').map((b) => b.trim()), ['color: #C42B41;', 'background: #FFFFFF;']);
  assert.match(rulesOf('.pkc-strip > .bkc-tail.is-over')[0], /background: #FFFFFF; color: #282828/);
  assert.equal(rulesOf('.pkc-strip > .bkc-tail.is-over')[1].trim(), 'color: #C42B41;', '后写的那条盖过去');
  assert.ok(ratio(parse('#C42B41').rgb, white) >= 4.5);
  assert.match(rulesOf('.bkc')[0], /--pay: #FFFFFF; --pay-ink: #282828;/);
  assert.match(rulesOf('.bkc.is-light')[0], /--pay: var\(--cink\); --pay-ink: #FFFFFF;/);
  for (const b of BANKS.filter((x) => /^#[0-4]/.test(x.card[3]))) assert.ok(ratio(parse(b.card[3]).rgb, white) >= 4.5, b.name);
  assert.deepEqual(rulesOf('.bkc-pay[aria-disabled="true"]:active').map((b) => b.trim()), ['transform: none; opacity: 1;']);
});
test('样式：logo 载不到时不留白方块（白方块里只放官方 logo）：换成跟小牌一样的淡底，图示跟卡上的字同色', () => {
  assert.deepEqual(rulesOf('.bkc-tile > .bank-logo.is-off').map((b) => b.trim()), ['background: var(--chip); color: var(--cink);']);
  assert.ok(css.indexOf('.bkc-tile > .bank-logo.is-off') > css.indexOf('.bank-logo.is-off {'));
});
test('样式：按「我还了」只有按钮自己缩，整张卡不变暗；这条自己一条（旧手机不认得 :has，写在一起会整条失效）', () => {
  assert.deepEqual(rulesOf('.pk-stack > .bkc:has(> .bkc-pay:active)').map((b) => b.trim()), ['filter: none;']);
  assert.match(css, /\}\s*(\/\*[^*]*\*\/\s*)?\.pk-stack > \.bkc:has\(> \.bkc-pay:active\) \{/);
});

// ---------------- 原始码 ----------------
test('原始码：「今天」只用 todayMY(new Date())；叠法共用 stack.js；日志只记错误种类；home.js 那一路不 import 卡包（会循环）', () => {
  const src = read('js/ui/cards-page.js');
  assert.equal(src.split('new Date()').length, src.split('todayMY(new Date())').length);
  assert.doesNotMatch(src, /getDate\(|getMonth\(|toLocaleDateString/);
  assert.equal(src.split('playStagger(').length, 2, '错开进场只有 enter() 播（挂上那次不播）');
  for (const f of ['js/ui/cards-stack.js', 'js/ui/pocket-page.js']) assert.match(read(f), /from '\.\/stack\.js'/);
  const seen = new Set();
  const walk = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    for (const m of read(f).matchAll(/(?:from|import) '(\.[^']+)'/g)) walk(new URL(m[1], `file:///${f}`).pathname.slice(1));
  };
  walk('js/ui/home.js');
  assert.ok(seen.has('js/ui/hidden-sync.js') && seen.has('js/pocket-period.js'), [...seen].join());
  for (const f of seen) assert.doesNotMatch(f, /ui\/cards-/);
});
