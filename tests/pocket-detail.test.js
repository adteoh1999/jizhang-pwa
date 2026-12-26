// Pocket 第 4b 段：明细、邀请、成员、「···」。假 DOM＋真的 store＋假的 api（js/pocket-api.js 的 { rows, act }）。资料一律假名字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openPocketDetail } from '../js/ui/pocket-detail.js';
import * as nav from '../js/ui/nav.js';
import { installTgChrome, _resetTgChrome } from '../js/tg-chrome.js';
import { setHiddenAll } from '../js/ui/hidden-sync.js';
import { whenToastIdle } from '../js/ui/toast.js';
import { FakeNode, fire } from './helpers/fake-dom.js';
import { ICON_DATA } from '../js/ui/icons.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { A, P1, P2, member, pocket, own, flush, makeStore, said, withDom } from './helpers/pocket-ui.js';

const { depth, popLayer } = nav;
const uid = (n) => `99999999-0000-4000-8000-${String(n).padStart(12, '0')}`;
const theirs = (n, o = {}) => ({
  id: uid(n), no: 2, amount_minor: 4500, note: 'Nasi lemak', occurred_on: '2026-12-22', created_at: '2026-12-22T02:00:00.000Z', cat_name: '餐饮', cat_icon: 'food', mark: null, ...o,
});
const two = (o = {}) => pocket(P1, { name: '出去玩', members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { spent: 4500, name: '小明' })], ...o });
const solo = (o = {}) => two({ members: [member(1, { me: true, spent: null, name: '甲' })], ...o });
/** 我不是建的人。 */
const guest = (o = {}) => two({ owner: false, members: [member(1, { spent: 4500, name: '小明' }), member(2, { me: true, owner: false, spent: null, name: '甲' })], ...o });
const got = (o = {}) => ({ pocket: two(), rows: [theirs(1)], more: false, ...o });
const INVITE = { code: 'ABCDEFGHJK', expires_at: '2026-12-29T04:00:00+00:00' };
const OK = { ok: true, data: {} };

/**
 * rows：每次拿账依序的答案（物件＝拿到、存起来；字串＝失败的 reason；函数＝自己决定）；acts：每个动作的答案；lists：重拿清单的答案。
 * cache：开之前本机就有的 rows。share／clip：navigator 的分享、剪贴簿（没给＝这台没有）。
 */
async function page(t, { stage, rows = [got()], acts = [], lists = [], cache = null, first = two(), txs = [own(1, { amount_minor: 2250, note: '咖啡' })], hidden = false, share, clip, syncNow, retryNow, onAddCategory, ...seed }, fn) {
  const clock = { t: Date.parse('2026-12-22T09:00:00.000Z') };
  const { store } = await makeStore({ clock, list: [first, pocket(P2, { name: '家用' })], txs, ...seed });
  if (cache) await store.savePockets({ rows: { [P1]: cache } }, { owner: A });
  const extra = [];
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { ...(share ? { share } : {}), ...(clip ? { clipboard: { writeText: clip } } : {}) } });
  try {
    await withDom(t, async (ui) => {
      const { dom } = ui;
      const opener = dom.mk('button');
      dom.doc.body.append(opener);
      if (stage) stage(dom);
      opener.focus();
      const sent = [];
      const next = async (from, what) => { if (!from.length) { extra.push(what); return 'net'; } const a = from.shift(); return typeof a === 'function' ? a() : a; };
      const api = {
        rows: async (id, n, ...opts) => {
          sent.push(['rows', id, n, ...opts]);
          const { key, save = true } = opts[0] ?? {};
          const a = await next(rows, 'rows');
          if (typeof a === 'string') return { ok: false, reason: a };
          await store.savePockets({ rows: { [id]: save ? { ...a, key } : { pocket: a.pocket } } }, { owner: A });
          return save ? { ok: true } : { ok: true, data: { rows: a.rows, more: a.more } };
        },
        act: async (action, args) => { sent.push([action, args]); const a = await next(acts, action); return typeof a === 'string' ? { ok: false, reason: a } : a; },
      };
      const refresh = async () => {
        sent.push(['list']);
        const a = await next(lists, 'list');
        if (typeof a === 'string') return { ok: false, reason: a };
        await store.savePockets({ list: a }, { owner: A });
        return { ok: true };
      };
      let closed = 0;
      let subs = 0;
      const { subscribe } = store;
      store.subscribe = (f) => { subs += 1; const off = subscribe(f); return () => { subs -= 1; off(); }; };
      const shown = openPocketDetail(store, P1, {
        api, refresh, sync: { syncNow: async () => { sent.push(['sync']); if (syncNow) await syncNow(store); } }, retry: async () => { sent.push(['retry']); if (retryNow) await retryNow(store); }, hidden, onAddCategory, onClosed: () => { closed += 1; }, now: () => new Date(clock.t),
      });
      const el = () => dom.doc.querySelector('.pk-page');
      const texts = (sel) => (el() ? el().querySelectorAll(sel).filter((e) => dom.visible(e)).map((e) => dom.textOf(e)) : []);
      await fn({
        ...ui, store, clock, sent, rows, acts, lists, opener, shown, el, texts,
        text: (sel) => texts(sel).join('|'),
        closed: () => closed,
        subs: () => subs,
        // 谁花了多少：每一行的名字（退出的多「已退出」）＋金额；bars：横条占几 %、还是空的
        who: () => el().querySelectorAll('.pk-who > li').map((li) => li.querySelectorAll('.pkw-n, .pkw-a').map((e) => dom.textOf(e)).join('')),
        bars: () => el().querySelectorAll('.pk-who .pk-bar').map((e) => (e.children[0].hidden ? 0 : Math.round(parseFloat(e.children[0].style.width) * 100) / 100)),
        // 那张卡：还有｜大金额｜花了、额度
        card: () => ['.pkc-word', '.pkc-num', '.pkc-sub'].map((sel) => texts(sel).join('')).join('|'),
        head: () => texts('.pk-h').pop(), // 「明细」那一条
        asked: () => sent.filter((x) => x[0] === 'rows').length,
        wait: async (ms) => { clock.t += ms; ui.tick(ms); await flush(); },
        menu: async (label) => { ui.click('.pk-more-btn'); await flush(); if (label) { ui.click('.action-sheet .sheet-button', label); await flush(); } },
        choose: async (label) => { ui.click('.action-sheet .sheet-button', label); await flush(); },
        alert: () => ui.live('.alert').map((e) => dom.textOf(e)).join('|'),
        say: said,
      });
    }, clock.t);
  } finally {
    if (nav) Object.defineProperty(globalThis, 'navigator', nav); else delete globalThis.navigator;
  }
  assert.deepEqual(extra, [], '多送了请求');
}

// ---------- 数字 ----------
test('打开：名字、那张卡、每个人花多少；焦点在返回键，返回写「卡包」；关掉焦点回原来那一列', async (t) => {
  await page(t, {}, async (p) => {
    await flush();
    assert.equal(depth(), 1);
    assert.deepEqual([p.text('.nav-page-title'), p.text('.nav-back')], ['出去玩', '卡包']);
    assert.equal(p.dom.doc.activeElement, p.one('.nav-back'));
    assert.equal(p.card(), '还有|RM932.50|花了 RM 67.50额度 RM 1,000.00', '上面已经有哪一期了：卡里不写');
    assert.deepEqual(p.who(), ['我RM 22.50', '小明RM 45.00']);
    assert.equal(p.one('.pk-who').getAttribute('aria-label'), '谁花了多少');
    assert.equal(p.text('.pkc .sr-only'), '还有 RM 932.50，额度 RM 1,000.00，已花 RM 67.50', '大字分成几块，读屏另外给一句');
    assert.equal(p.has('.pkc-hit'), false, '里面那张按不下去');
    p.click('.nav-back');
    assert.deepEqual([depth(), p.closed(), p.dom.doc.activeElement], [0, 1, p.opener]);
  });
});

test('在 Telegram 里（用它自己的返回键）：不画「卡包」，焦点放标题；面板关掉也回到标题', async (t) => {
  const wa = { isVersionAtLeast: (v) => v === '6.1', onEvent() {}, BackButton: { show() {}, hide() {}, onClick() {} } };
  assert.ok(installTgChrome(wa, { root: {}, win: {}, nav, defer: (f) => f() }));
  try {
    await page(t, {}, async (p) => {
      await flush();
      assert.equal(p.has('.nav-back'), false);
      assert.equal(p.dom.doc.activeElement, p.one('.nav-page-title'));
      await p.menu('取消');
      assert.equal(p.dom.doc.activeElement, p.one('.nav-page-title'));
    });
  } finally { _resetTgChrome(); }
});

test('谁花了多少：横条＝占大家一共花的几成；我第一、花最多的先、没花的也列；退出而且花过的最后、变浅、写「已退出」，没花过的不列', async (t) => {
  const first = two({ limit_minor: 10000, members: [member(1, { me: true, spent: null }), member(2, { spent: 600, name: '小明' }), member(3, { spent: 0, name: 'Wei' }), member(4, { spent: 450, name: '小芳', left: true }), member(5, { spent: 0, name: '阿强', left: true }), member(6, { spent: 4500, name: '阿文' })] });
  await page(t, { first, rows: [got({ pocket: first, rows: [] })], txs: [own(1, { amount_minor: 450 })] }, async (p) => {
    await flush();
    assert.deepEqual(p.who(), ['我RM 4.50', '阿文RM 45.00', '小明RM 6.00', 'WeiRM 0.00', '小芳已退出RM 4.50']);
    assert.deepEqual(p.bars(), [7.5, 75, 10, 0, 7.5]);
    assert.deepEqual(p.el().querySelectorAll('.pk-who .pk-av').map((e) => [e.className, p.dom.textOf(e)]), [
      ['pk-av pk-c is-me is-lg', '我'], ['pk-av pk-c is-4 is-lg', '文'], ['pk-av pk-c is-0 is-lg', '明'], ['pk-av pk-c is-1 is-lg', 'W'], ['pk-av pk-c is-2 is-left is-lg', '芳'],
    ]);
    assert.deepEqual(p.el().querySelectorAll('.pk-who > li').map((li) => li.classList.contains('is-left')), [false, false, false, false, true]);
  });
});

test('谁花了多少：横条只在进来的时候从左边长；之后变多从原本的长度接着长，一样就不动；关眼睛再打开不播', async (t) => {
  const mm = globalThis.matchMedia;
  const r = (spent) => got({ pocket: two({ members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { spent, name: '小明' })] }), rows: [] });
  for (const reduce of [false, true]) {
    const log = [];
    globalThis.matchMedia = (q) => ({ matches: reduce && /reduced-motion/.test(q) });
    const stage = (dom) => { const mk = dom.doc.createElement; dom.doc.createElement = (tag) => { const e = mk(tag); if (tag === 'i') e.animate = (k) => { if (e.parent?.classList.contains('pkw-bar')) log.push(Math.round(parseFloat(/-?[\d.]+/.exec(k[0].transform)[0]))); return { cancel() {} }; }; return e; }; };
    try {
      await page(t, { stage, first: r(3000).pocket, txs: [own(1, { amount_minor: 3000 })], rows: [r(3000), r(9000), r(9000)] }, async (p) => {
        assert.deepEqual(log.splice(0), reduce ? [] : [-100, -100], '两个人都从 0');
        await flush();
        await p.wait(30_000);
        assert.deepEqual([p.bars(), log.splice(0)], [[25, 75], reduce ? [] : [-33]], '小明 50 → 75；我变短：直接换');
        await p.wait(30_000);
        setHiddenAll(null, true);
        setHiddenAll(null, false);
        assert.deepEqual([p.bars(), log], [[25, 75], []]);
      });
    } finally { if (mm === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = mm; }
  }
});

test('那张卡：进来时横条已经在那里（跟清单同一张，不重长）；之后变多才接着长', async (t) => {
  const log = [];
  const stage = (dom) => { const mk = dom.doc.createElement; dom.doc.createElement = (tag) => { const e = mk(tag); if (tag === 'i') e.animate = (k) => { if (e.parent?.classList.contains('pkc-bar')) log.push(k[0].transform); return { cancel() {} }; }; return e; }; };
  await page(t, { stage }, async (p) => {
    await flush();
    assert.deepEqual(log, []);
    await p.store.saveTransaction({ id: uid(77), kind: 'expense', amountMinor: 6750, categoryId: 'food', occurredOn: '2026-12-22', note: '水', pocketId: P1 });
    await flush();
    assert.deepEqual(log, ['translateX(-50%)']);
  });
});

test('卡的颜色照它选的；没选过、不认得的是柠檬；别的手机改了，下一次拿到就换；这一页的底跟别的页一样', async (t) => {
  await page(t, { first: two({ color: 'lilac' }), rows: [got({ pocket: two({ color: 'lilac' }) }), got({ pocket: two({ color: 'mint' }) }), got({ pocket: two({ color: '彩虹' }) }), got()] }, async (p) => {
    const tone = () => p.one('.pkc').className.split(' ').filter((c) => c.startsWith('tone-'));
    assert.deepEqual(tone(), ['tone-lilac']);
    await flush();
    await p.wait(30_000);
    assert.deepEqual(tone(), ['tone-mint']);
    await p.wait(30_000);
    assert.deepEqual(tone(), ['tone-lemon']);
    assert.doesNotMatch(p.el().className, /tone-/);
    assert.equal(p.el().querySelector('.pk-bg').className, 'sky pk-bg');
  });
});

test('超出额度：写「超出」多少，金额红字、横条整条红', async (t) => {
  await page(t, { first: two({ limit_minor: 5000 }), rows: [got({ pocket: two({ limit_minor: 5000 }) })] }, async (p) => {
    await flush();
    assert.equal(p.card(), '超出|RM17.50|花了 RM 67.50额度 RM 50.00');
    assert.deepEqual(['.pkc-num', '.pkc-bar'].map((sel) => p.one(sel).classList.contains('is-over')), [true, true]);
    assert.match(p.text('.pkc .sr-only'), /^超出 RM 17\.50，/);
  });
});

test('「邀请」：建的人才有，按了跟「···」里的一样；只有自己（没人退出过）换成卡下面的「邀请朋友」，没有「谁花了多少」；满 8 个人、不是建的人都没有', async (t) => {
  const see = async (first, want, fn) => page(t, { first, rows: [got({ pocket: first, rows: [] })] }, async (p) => {
    await flush();
    assert.deepEqual([p.has('.pk-who'), p.has('.pk-inv', '邀请'), p.texts('.pk-invite button')], want);
    if (fn) await fn(p);
  });
  await see(two({ invite: INVITE }), [true, true, []], async (p) => { p.click('.pk-inv'); await flush(); assert.ok(p.has('.modal-sheet-title', '邀请朋友')); });
  await see(solo(), [false, false, ['邀请朋友']], (p) => assert.equal(p.one('.pk-invite button').querySelectorAll('svg').length, 1, '前面有「人＋号」'));
  await see(two({ members: [two().members[0], { ...two().members[1], left: true }] }), [true, true, []]);
  await see(guest(), [true, false, []]);
  await see(two({ members: Array.from({ length: 8 }, (_, i) => member(i + 1, i ? {} : { me: true, spent: null })) }), [true, false, []]);
});

test('关着眼睛：没有任何金额（画面、读屏）、不说有没有超出、横条都是空的；打开眼睛马上看得到', async (t) => {
  await page(t, { hidden: true, first: two({ limit_minor: 5000 }), rows: [got({ pocket: two({ limit_minor: 5000 }) })] }, async (p) => {
    await flush();
    const all = () => p.dom.textOf(p.el()) + p.el().querySelectorAll('*').map((e) => e.getAttribute('aria-label') ?? '').join('');
    assert.doesNotMatch(all(), /\d[.,]\d|%|超出|超过/);
    assert.match(all(), /RM ••••/);
    assert.deepEqual(p.bars(), [0, 0]);
    assert.equal(p.el().querySelectorAll('.is-over').length, 0);
    assert.match(p.text('.pkc .sr-only'), /已隐藏/);
    setHiddenAll(null, false);
    assert.match(all(), /超出RM17\.50/);
    assert.deepEqual([p.who(), p.bars()], [['我RM 22.50', '小明RM 45.00'], [33.33, 66.67]]);
    setHiddenAll(null, true);
    assert.deepEqual([p.who().join(), p.bars()], ['我RM ••••已隐藏,小明RM ••••已隐藏', [0, 0]]);
  });
});

test('关着眼睛：几个人照加入先后排，看不出谁花最多；打开就照花最多的排', async (t) => {
  const first = two({ members: [member(1, { me: true, spent: null }), member(2, { spent: 100, name: '小明' }), member(3, { spent: 900, name: '小芳' })] });
  await page(t, { hidden: true, first, rows: [got({ pocket: first, rows: [] })] }, async (p) => {
    await flush();
    const names = () => p.el().querySelectorAll('.pkw-n').map((e) => p.dom.textOf(e));
    assert.deepEqual(names(), ['我', '小明', '小芳']);
    setHiddenAll(null, false);
    assert.deepEqual(names(), ['我', '小芳', '小明']);
  });
});

// ---------- 明细 ----------
test('明细：两边的账合起来照日期分组；第二行写分类和谁记的；没备注用分类名；图示一律灰底圆圈、单色，没有彩色小标签', async (t) => {
  const rows = [
    theirs(1), theirs(2, { note: '', occurred_on: '2026-12-21', created_at: '2026-12-21T02:00:00.000Z', cat_name: 'TNG 自动', cat_icon: 'transport', mark: 'tng', amount_minor: 600 }),
    theirs(3, { note: '药', occurred_on: '2026-12-21', created_at: '2026-12-21T01:00:00.000Z', cat_name: null, cat_icon: null, mark: 'bot', amount_minor: 100 }),
  ];
  await page(t, { rows: [got({ rows })] }, async (p) => {
    await flush();
    assert.deepEqual(p.texts('.pkd-h'), ['今天RM 45.00', '昨天RM 7.00', '12 月 20 日 周日RM 22.50']);
    assert.deepEqual(p.texts('.pkl'), [
      'Nasi lemak餐饮 · 小明记的RM 45.00', 'TNG 自动小明记的RM 6.00', 'AI 记账，药未分类 · 小明记的RM 1.00', '咖啡餐饮 · 我记的RM 22.50',
    ], '金额没有正负号；「TNG 自动」画面写「TNG」，读屏补后面那段；怎么记的只有读屏念');
    const icons = p.el().querySelectorAll('.pkl .pk-ic');
    assert.deepEqual(icons.map((e) => [e.className, e.getAttribute('aria-hidden'), Object.keys(ICON_DATA).find((k) => String(ICON_DATA[k]) === String(e.querySelectorAll('path').map((x) => x.getAttribute('d'))))]),
      [['pk-ic', 'true', 'food'], ['pk-ic', 'true', 'tng'], ['pk-ic is-muted', 'true', 'other'], ['pk-ic', 'true', 'food']]);
    assert.equal(p.el().querySelectorAll('.home-row-tag, .home-row-mark, .home-group, .pkl .pk-av, .pkl img').length, 0);
    assert.equal(p.head(), '明细4 笔');
    assert.deepEqual(p.el().querySelectorAll('.pkl').map((e) => e.querySelectorAll('button').length), [0, 0, 0, 1], '只有自己那几笔按得动');
  });
});

test('还没拿到别人的账：先列自己的，写「正在读取…」；一笔都没有写「还没有人记账」', async (t) => {
  let open;
  await page(t, { rows: [() => new Promise((r) => { open = () => r({ pocket: solo(), rows: [], more: false }); })], first: solo(), txs: [] }, async (p) => {
    await flush();
    assert.equal(p.head(), '明细正在读取…');
    assert.equal(p.text('.pk-none'), '');
    open();
    await flush();
    assert.equal(p.head(), '明细');
    assert.equal(p.text('.pk-none'), '还没有人记账');
  });
});

test('超过 30 笔：写「最近 30 笔」、最下面「看更早的」；按了多 30 笔；没拿到就还是原本那么多，按钮说连不上；最后那天还没列完就不写合计', async (t) => {
  const many = (n) => Array.from({ length: n }, (_, i) => theirs(i + 1, { occurred_on: i < 10 ? '2026-12-22' : '2026-12-10', amount_minor: 100 }));
  await page(t, { txs: [], rows: [got({ rows: many(30), more: true }), 'net', got({ rows: many(45), more: false })] }, async (p) => {
    await flush();
    assert.equal(p.head(), '明细最近 30 笔');
    assert.deepEqual(p.texts('.pkd-h'), ['今天RM 10.00', '12 月 10 日 周四']);
    p.one('.home-more').focus();
    p.click('.home-more', '看更早的');
    p.click('.home-more', '正在读取…');
    await flush();
    assert.equal(p.asked(), 2, '连按两下只拿一次');
    assert.deepEqual([p.sent[1], p.texts('.pkl').length, p.text('.home-more')], [['rows', P1, 60], 30, '连不上，再试一次']);
    p.click('.home-more');
    await flush();
    assert.deepEqual([p.sent[2], p.texts('.pkl').length, p.text('.home-more'), p.head()], [['rows', P1, 60], 45, '', '明细45 笔']);
    assert.deepEqual(p.texts('.pkd-h'), ['今天RM 10.00', '12 月 10 日 周四RM 35.00']);
    assert.equal(p.dom.doc.activeElement, p.one('.nav-back'), '按钮不见了，焦点回到返回键');
  });
});

test('没网络时记一笔：还剩马上变；重新拿到资料后不会算两次', async (t) => {
  await page(t, { rows: ['offline', got()], cache: got() }, async (p) => {
    await flush();
    assert.equal(p.text('.pkc-num'), 'RM932.50');
    await p.store.saveTransaction({ id: uid(77), kind: 'expense', amountMinor: 1000, categoryId: 'food', occurredOn: '2026-12-22', note: '水', pocketId: P1 });
    await flush();
    assert.equal(p.text('.pkc-num'), 'RM922.50');
    await p.wait(30_000);
    assert.equal(p.asked(), 2);
    assert.equal(p.text('.pkc-num'), 'RM922.50');
  });
});

// ---------- 自己更新 ----------
test('停在这一页：每 30 秒拿一次；锁屏、上面开着面板时不拿，回来马上拿；关掉就停', async (t) => {
  await page(t, { rows: Array.from({ length: 5 }, () => got()) }, async (p) => {
    await flush();
    assert.equal(p.asked(), 1);
    await p.wait(29_000);
    assert.equal(p.asked(), 1);
    await p.wait(1000);
    assert.equal(p.asked(), 2);
    p.dom.doc.hidden = true;
    await p.wait(60_000);
    assert.equal(p.asked(), 2, '锁屏不拿');
    p.dom.doc.hidden = false;
    p.dom.doc.fire('visibilitychange');
    await flush();
    assert.equal(p.asked(), 3, '回来马上拿');
    await p.menu();
    await p.wait(60_000);
    assert.equal(p.asked(), 3, '选单开着不拿');
    popLayer();
    await flush();
    assert.equal(p.asked(), 4, '关掉选单，隔很久了就拿');
    p.click('.nav-back');
    await p.wait(120_000);
    p.dom.doc.fire('visibilitychange');
    await flush();
    assert.equal(p.asked(), 4);
  });
});

test('正在拿的时候不会再叫第二次', async (t) => {
  let open;
  await page(t, { rows: [() => new Promise((r) => { open = () => r(got()); }), got()] }, async (p) => {
    await flush();
    await p.wait(90_000);
    p.dom.doc.fire('visibilitychange');
    await flush();
    assert.equal(p.asked(), 1);
    open();
    await flush();
    await p.wait(30_000);
    assert.equal(p.asked(), 2);
  });
});

test('拿到的跟上次一样：一个节点都不换；不一样才重画，焦点留在同一笔', async (t) => {
  await page(t, { rows: [got(), got(), got({ rows: [theirs(1), theirs(2, { note: '水果' })] })] }, async (p) => {
    await flush();
    const row = () => p.el().querySelectorAll('.pkl').find((e) => p.dom.textOf(e).startsWith('咖啡'));
    const [before, legend] = [row(), p.el().querySelector('.pk-who li')];
    before.querySelector('button').focus();
    await p.wait(30_000);
    assert.equal(p.asked(), 2);
    assert.deepEqual([row() === before, p.el().querySelector('.pk-who li') === legend], [true, true]);
    await p.wait(30_000);
    assert.equal(p.texts('.pkl').length, 3);
    assert.equal(p.dom.doc.activeElement, row().querySelector('button'));
  });
});

test('连不上：上面写一行上次更新的时间＋「再试」，不弹提示；再试拿到就收掉', async (t) => {
  await page(t, { cache: got(), rows: ['net', got()] }, async (p) => {
    await flush();
    assert.match(p.text('.pk-stale'), /^连不上，上次更新 \d\d:\d\d再试$/);
    assert.equal(depth(), 1);
    p.one('.pk-retry').focus();
    p.click('.pk-retry');
    await flush();
    assert.equal(p.text('.pk-stale'), '');
    assert.equal(p.dom.doc.activeElement, p.one('.nav-back'));
  });
  await page(t, { rows: ['relogin'] }, async (p) => {
    await flush();
    assert.equal(p.text('.pk-note'), '登录已过期，请先在「个人」页「同步」那一列重新登录。');
    assert.equal(p.has('.pk-retry'), false, '重新登录前再试也没用，不放按钮');
  });
});

test('一直按「看更早的」：到服务器给的上限 3,000 笔就不再放按钮', async (t) => {
  await page(t, { rows: Array.from({ length: 100 }, () => got({ more: true })) }, async (p) => {
    await flush();
    for (let i = 0; i < 99; i += 1) { p.click('.home-more', '看更早的'); await flush(); }
    assert.deepEqual([p.sent[p.sent.length - 1], p.has('.home-more')], [['rows', P1, 3000], false]);
  });
});

test('两次一起拿：照先后来，晚叫的那次也拿足够多笔（不会把刚拿到的盖成比较少）', async (t) => {
  let open;
  await page(t, { rows: [got({ more: true }), () => new Promise((r) => { open = () => r(got({ more: true })); }), got()] }, async (p) => {
    await flush();
    p.click('.home-more', '看更早的');
    p.click('.pk-foot button', '记一笔');
    p.type(p.one('.entry-amount-input'), '10');
    p.click('.modal-sheet-right');
    await flush();
    assert.equal(p.asked(), 2, '前一次还没回来，先等');
    open();
    await flush();
    assert.deepEqual(p.sent.map((x) => x[2]), [30, 60, 60]);
  });
});

test('他改了名字、退出了，账没变，那一列也跟着变', async (t) => {
  const later = (o) => got({ pocket: two({ members: [member(1, { me: true, spent: null }), member(2, { spent: 4500, ...o })] }) });
  await page(t, { rows: [got(), later({ name: '阿强' })] }, async (p) => {
    const his = () => p.texts('.pkl')[0];
    await flush();
    assert.match(his(), /小明记的/);
    await p.wait(30_000);
    assert.match(his(), /阿强记的/);
  });
});

test('别人的分类删掉了：图示变灰、名字还在；我改了分类的名字，那一列跟着变', async (t) => {
  await page(t, { txs: [own(1, { note: '' })], rows: [got({ rows: [theirs(1, { cat_icon: null, note: '' })] })] }, async (p) => {
    await flush();
    const rows = () => p.el().querySelectorAll('.pkl');
    assert.deepEqual([rows()[0].querySelector('.pk-ic').classList.contains('is-muted'), p.dom.textOf(rows()[0])], [true, '餐饮小明记的RM 45.00']);
    await p.store.saveCategory({ ...p.store.categoryById('food'), name: '吃的' });
    await flush();
    assert.match(p.dom.textOf(rows()[1]), /^吃的/);
  });
});

test('关掉以后收干净：不再听资料、不再听「回到 App」、不再排下一次', async (t) => {
  await page(t, { rows: [got()] }, async (p) => {
    const before = p.dom.docListeners('visibilitychange');
    await flush();
    assert.equal(p.subs(), 1);
    p.click('.nav-back');
    await p.wait(1000);
    assert.deepEqual([p.subs(), before - p.dom.docListeners('visibilitychange')], [0, 1]);
    const real = globalThis.setTimeout;
    let timers = 0;
    globalThis.setTimeout = (...a) => { timers += 1; return real(...a); };
    try { await p.wait(60_000); } finally { globalThis.setTimeout = real; }
    assert.equal(timers, 0);
  });
});

// ---------- 不在了 ----------
test('看着的时候 Pocket 没了：关掉这一页、重拿清单、说一句；自己的账都还在', async (t) => {
  await page(t, { rows: [got(), 'gone'], lists: [[pocket(P2)]] }, async (p) => {
    await flush();
    await p.wait(30_000);
    assert.equal(p.alert(), '这个 Pocket 已经不在了你自己记的账都还在。好');
    assert.equal(p.closed(), 1);
    assert.deepEqual(p.sent.map((x) => x[0]), ['rows', 'rows', 'list']);
    assert.deepEqual([p.store.pockets().length, p.store.transactions().length], [1, 1]);
  });
});

test('说不在了的时候上面还开着面板：不关掉正在打字的面板，等它关了才说', async (t) => {
  let open;
  await page(t, { rows: [got(), () => new Promise((r) => { open = () => r('gone'); })], lists: [[]] }, async (p) => {
    await flush();
    await p.wait(30_000);
    p.click('.pk-foot button');
    open();
    await flush();
    assert.deepEqual([depth(), p.alert()], [2, '']);
    p.click('.modal-sheet-left');
    await flush();
    assert.match(p.alert(), /^这个 Pocket 已经不在了/);
    assert.equal(p.has('.pk-page'), false);
  });
});

// ---------- 记一笔、改自己那笔 ----------
test('记一笔：面板写「记到「出去玩」」；存好数字马上变，再拿一次别人的账', async (t) => {
  await page(t, { rows: [got(), got()] }, async (p) => {
    await flush();
    p.click('.pk-foot button', '记一笔');
    assert.equal(p.dom.textOf(p.one('.modal-sheet .entry-day')), '记到「出去玩」');
    p.type(p.one('.entry-amount-input'), '10');
    p.click('.modal-sheet-right');
    await flush();
    assert.equal(p.text('.pkc-num'), 'RM922.50');
    assert.equal(p.asked(), 2);
    p.tick(200);
    assert.match(p.say(), /已储存/, '不用等离开这一页才念');
  });
});

test('点自己那一笔：开编辑面板；删掉后的「撤销」在这一页就看得到、按得到', async (t) => {
  await page(t, { onAddCategory: () => {} }, async (p) => {
    await flush();
    p.one('.pkl button').focus();
    p.click('.pkl button');
    assert.ok(p.has('.modal-sheet .cat-tile-add'), '也能新增分类');
    assert.ok(p.has('.modal-sheet-title', '编辑'));
    p.click('.modal-sheet .entry-delete');
    await flush();
    await p.choose('删除');
    assert.equal(p.text('.pkc-num'), 'RM955.00');
    const undo = p.one('.toast button', '撤销');
    assert.ok(p.el().contains(undo), '提示条在这一页里面：不会被盖住、读屏到得了');
    assert.equal(p.dom.doc.activeElement, p.one('.nav-back'), '那一列没了，焦点回到返回键');
    await p.menu();
    await p.choose('取消');
    assert.ok(p.has('.toast button', '撤销'), '开过选单，回来还按得到');
    fire(undo, 'click');
    await flush();
    assert.equal(p.text('.pkc-num'), 'RM932.50');
    p.click('.pkl button');
    p.click('.modal-sheet .entry-delete');
    await flush();
    await p.choose('删除');
    p.click('.nav-back');
    p.tick(500);
    fire(p.one('.toast button', '撤销'), 'click');
    await flush();
    assert.equal(p.store.transactions().length, 1, '离开这一页，还来得及撤销');
  });
});

test('关着眼睛删掉一笔：提示条也不写金额', async (t) => {
  await page(t, { hidden: true }, async (p) => {
    await flush();
    p.click('.pkl button');
    p.click('.modal-sheet .entry-delete');
    await flush();
    await p.choose('删除');
    assert.match(p.dom.textOf(p.one('.toast')), /RM ••••/);
  });
});

// ---------- 「···」 ----------
test('「···」：建的人和其他人看到的不一样，删和退出是红字', async (t) => {
  const items = (p) => p.live('.action-sheet .sheet-button').map((e) => p.dom.textOf(e) + (e.classList.contains('is-destructive') ? '!' : ''));
  await page(t, {}, async (p) => {
    await flush();
    assert.equal(p.one('.pk-more-btn').getAttribute('aria-label'), '更多');
    await p.menu();
    assert.deepEqual(items(p), ['邀请朋友', '成员', 'Pocket 设置', '改我在这里的名字', '删掉这个 Pocket!', '取消']);
    await p.choose('取消');
  });
  await page(t, { first: guest(), rows: [got({ pocket: guest(), rows: [] })] }, async (p) => {
    await flush();
    await p.menu();
    assert.deepEqual(items(p), ['成员', '改我在这里的名字', '退出这个 Pocket!', '取消']);
    await p.choose('取消');
  });
});

// ---------- 邀请 ----------
const SAY = '一起记「出去玩」吧！\n1. 要先有记账 App 的账号（还没有的先跟我说）：https://jizhang.adteoh.com\n2. 登录后到「卡包 › Pocket › ＋ › 我有邀请码」填这个码：\nABCDE-FGHJK\n（12 月 29 日 12:00 到期；只能加入这个 Pocket，不能拿来注册账号）';

test('只有我一个人：卡下面就有「邀请朋友」；还有有效的码就不用再要一个', async (t) => {
  await page(t, { first: solo({ invite: INVITE }), rows: [got({ pocket: solo({ invite: INVITE }), rows: [] })] }, async (p) => {
    await flush();
    p.click('.pk-invite button', '邀请朋友');
    await flush();
    assert.ok(p.has('.modal-sheet-title', '邀请朋友'));
    assert.deepEqual(p.sent.map((x) => x[0]), ['rows']);
  });
});

test('邀请：没有码就要一个；看得到码、哪天到期、会送出去的整段话；一按就分享、一按就复制', async (t) => {
  const shared = [];
  const copied = [];
  await page(t, { rows: [got(), got({ pocket: two({ invite: INVITE }) })], acts: [{ ok: true, data: INVITE }], share: async (x) => { shared.push(x); }, clip: async (x) => { copied.push(x); } }, async (p) => {
    await flush();
    await p.menu('邀请朋友');
    assert.deepEqual(p.sent.slice(1), [['invite', { pocket: P1 }], ['rows', P1, 30]]);
    assert.equal(p.dom.textOf(p.one('.invite-big-code-text')), 'ABCDE-FGHJK');
    assert.equal(p.dom.textOf(p.one('.invite-result-hint')), '12 月 29 日 12:00 到期');
    assert.equal(p.dom.textOf(p.one('.pk-say')), SAY);
    p.click('.invite-action', '分享');
    assert.deepEqual(shared, [{ text: SAY }], '点的当下就叫，iPhone 才开得了分享');
    p.click('.invite-action', '复制');
    await flush();
    assert.deepEqual(copied, [SAY]);
    assert.ok(p.has('.invite-action', '已复制'));
    p.tick(2000);
    assert.ok(p.has('.invite-action', '复制'));
  });
});

test('这台没有分享：只有「复制」；复制不了就请他长按那段话', async (t) => {
  await page(t, { first: two({ invite: INVITE }), rows: [got({ pocket: two({ invite: INVITE }) })], clip: async () => { throw new Error('x'); } }, async (p) => {
    await flush();
    await p.menu('邀请朋友');
    assert.deepEqual(p.live('.invite-action').map((e) => p.dom.textOf(e)), ['复制']);
    p.click('.invite-action');
    await flush();
    assert.equal(p.dom.textOf(p.one('.invite-result-hint')), '复制不了，请长按下面那段话手动复制');
  });
});

test('本机记着的码已经过期：要一个新的', async (t) => {
  const old = { code: 'ZZZZZZZZZZ', expires_at: '2026-12-22T08:59:00+00:00' };
  await page(t, { first: two({ invite: old }), rows: ['net', got({ pocket: two({ invite: INVITE }) })], acts: [{ ok: true, data: INVITE }] }, async (p) => {
    await flush();
    await p.menu('邀请朋友');
    assert.equal(p.dom.textOf(p.one('.invite-big-code-text')), 'ABCDE-FGHJK');
  });
});

test('要到了码、可是接着再拿资料没拿到：照样看得到码', async (t) => {
  await page(t, { rows: [got(), 'net'], acts: [{ ok: true, data: INVITE }] }, async (p) => {
    await flush();
    await p.menu('邀请朋友');
    assert.equal(p.dom.textOf(p.one('.invite-big-code-text')), 'ABCDE-FGHJK');
  });
});

test('要码、移出的时候才发现 Pocket 没了：面板关掉，只说一次「已经不在了」', async (t) => {
  await page(t, { rows: [got(), 'gone'], acts: ['gone'], lists: [[]] }, async (p) => {
    await flush();
    await p.menu('邀请朋友');
    assert.equal(p.alert(), '这个 Pocket 已经不在了你自己记的账都还在。好');
  });
  await page(t, { rows: [got(), 'gone'], acts: ['gone'], lists: [[]] }, async (p) => {
    await flush();
    await p.menu('成员');
    p.click('.pk-member button');
    await flush();
    await p.choose('移出');
    assert.deepEqual([p.has('.modal-sheet'), p.alert()], [false, '这个 Pocket 已经不在了你自己记的账都还在。好']);
  });
});

test('要码没成功：说原因；没收到回应、但再拿一次已经有了＝成功', async (t) => {
  await page(t, { rows: [got()], acts: ['offline'] }, async (p) => {
    await flush();
    await p.menu('邀请朋友');
    assert.equal(p.alert(), '没拿到邀请码要连上网络才行好');
  });
  await page(t, { rows: [got(), got({ pocket: two({ invite: INVITE }) })], acts: ['net'] }, async (p) => {
    await flush();
    await p.menu('邀请朋友');
    assert.ok(p.has('.invite-big-code-text', 'ABCDE-FGHJK'));
  });
  await page(t, { rows: [got(), got()], acts: ['net'] }, async (p) => {
    await flush();
    await p.menu('邀请朋友');
    assert.equal(p.alert(), '没拿到邀请码连不上，等一下再试好');
  });
});

test('已经满 8 个人：直接说，不去要码', async (t) => {
  const members = [member(1, { me: true, spent: null }), ...[2, 3, 4, 5, 6, 7, 8].map((n) => member(n))];
  await page(t, { first: two({ members }), rows: [got({ pocket: two({ members }), rows: [] })] }, async (p) => {
    await flush();
    await p.menu('邀请朋友');
    assert.match(p.alert(), /这个 Pocket 已经满 8 个人/);
  });
});

test('作废：先问一次；做好就关掉面板，下次再开会要新的', async (t) => {
  await page(t, { first: two({ invite: INVITE }), rows: [got({ pocket: two({ invite: INVITE }) }), got()], acts: [OK] }, async (p) => {
    await flush();
    await p.menu('邀请朋友');
    p.click('.modal-sheet .entry-delete', '作废这个码');
    await flush();
    assert.equal(p.sent.length, 1);
    await p.choose('作废');
    assert.deepEqual(p.sent.slice(1), [['revoke', { pocket: P1 }], ['rows', P1, 30]]);
    assert.equal(p.has('.modal-sheet'), false);
    p.tick(200);
    assert.match(p.say(), /邀请码作废了/);
    assert.equal(p.store.pocketById(P1).invite, null);
  });
});

// ---------- 成员 ----------
test('成员：我在最前面，写得出谁是建的人；建的人可以移出别人（先问一次），名单马上变', async (t) => {
  const three = two({ members: [...two().members, member(3, { name: 'Daniel' })] });
  const after = two({ members: [two().members[0], { ...two().members[1], left: true }, member(3, { name: 'Daniel' })] });
  await page(t, { first: three, rows: [got({ pocket: three }), got({ pocket: after })], acts: [OK] }, async (p) => {
    await flush();
    await p.menu('成员');
    const names = () => p.live('.pk-member').map((e) => p.dom.textOf(e));
    assert.deepEqual(names(), ['我甲（我）建的人', '明小明移出', 'DDaniel移出']);
    const kick = p.live('.pk-member button')[0];
    assert.equal(kick.getAttribute('aria-label'), '移出 小明');
    kick.focus();
    fire(kick, 'click');
    await flush();
    assert.equal(p.dom.textOf(p.one('.action-sheet .sheet-head')), '移出「小明」？之前放进来的账会留着，现在的邀请码会作废。', '服务器移人时也把码作废，要先说');
    await p.choose('移出');
    assert.deepEqual(p.sent.slice(1), [['remove', { pocket: P1, no: 2 }], ['rows', P1, 30]]);
    assert.deepEqual(names(), ['我甲（我）建的人', 'DDaniel移出']);
    assert.equal(p.dom.textOf(p.dom.doc.activeElement), '完成', '按钮不见了，焦点还在面板里');
  });
  await page(t, { first: guest(), rows: [got({ pocket: guest(), rows: [] })] }, async (p) => {
    await flush();
    await p.menu('成员');
    assert.deepEqual(p.live('.pk-member').map((e) => p.dom.textOf(e)), ['我甲（我）', '明小明建的人']);
  });
});

test('移出时他刚好自己先退出了：重拿名单就好，不说「不在了」', async (t) => {
  const after = two({ members: [two().members[0], { ...two().members[1], left: true }] });
  await page(t, { rows: [got(), got({ pocket: after })], acts: ['gone'] }, async (p) => {
    await flush();
    await p.menu('成员');
    p.click('.pk-member button');
    await flush();
    await p.choose('移出');
    assert.deepEqual([p.alert(), p.live('.pk-member').length], ['', 1]);
  });
});

// ---------- 改名字、额度、我的名字 ----------
test('Pocket 设置：先填着现在的；存好就关，这一页跟着变', async (t) => {
  await page(t, { rows: [got(), got({ pocket: two({ name: '去槟城', limit_minor: 200050 }) })], acts: [OK] }, async (p) => {
    await flush();
    await p.menu('Pocket 设置');
    const inputs = p.dom.doc.querySelectorAll('.modal-sheet input').filter((e) => e.getAttribute('type') !== 'date');
    assert.deepEqual([p.dom.textOf(p.one('.modal-sheet-title')), p.dom.textOf(p.one('.modal-sheet-right')), inputs.map((e) => e.value)], ['Pocket 设置', '储存', ['出去玩', '1000.00']]);
    p.type(inputs[0], ' 去槟城 ');
    p.type(inputs[1], '2,000.50');
    p.click('.modal-sheet-right');
    await flush();
    assert.deepEqual(p.sent.slice(1), [['edit', { pocket: P1, name: '去槟城', limit: 200050 }], ['rows', P1, 30]]);
    assert.deepEqual([depth(), p.text('.nav-page-title')], [1, '去槟城']);
    p.tick(200);
    assert.match(p.say(), /改好了/);
  });
});

const MONTH = [{ from: null, mode: 'month', starts: null, ends: null, limit_minor: 100000 }];
const ENDED = (starts = '2026-12-10', ends = '2026-12-14') => [{ from: null, mode: 'custom', starts, ends, limit_minor: 100000 }];
test('Pocket 设置改分期：还没传的账先传；服务器说「刚在别的地方改过」→ 再拿一次，已经是这样就算好了，不是才说', async (t) => {
  for (const [rules, say, again] of [[MONTH, '', [['rows', P1, 30, { key: '2026-12', after: '2026-12-31', save: true }]]], [[], '没改成这个 Pocket 刚在别的地方改过，关掉再打开看一次。好', []]]) {
    await page(t, { txs: [own(1, { dirty: 1 })], rows: [got(), got({ pocket: two({ rules }) }), ...again.map(() => got({ pocket: two({ rules }) }))], acts: ['changed'] }, async (p) => {
      await flush();
      await p.menu('Pocket 设置');
      p.click('.modal-sheet .segment', '每个月');
      p.click('.modal-sheet-right');
      await flush();
      assert.deepEqual(p.sent.slice(1), [['sync'], ['edit', { pocket: P1, name: '出去玩', limit: 100000, mode: 'month', was: 'none' }], ['rows', P1, 30], ...again], '分期变了：照新的那一期再拿');
      assert.deepEqual([p.alert(), depth()], [say, say ? 3 : 1], '没改成：面板留着');
    });
  }
});

test('Pocket 设置：现在这一期里面有没有账——我的看本机（收入不算）、别人的看服务器加好的（退出了的也算）', async (t) => {
  const past = (by, extra = []) => two({ rules: ENDED(), members: [member(1, { me: true, spent: null, by: null, name: '甲' }), member(2, { spent: 0, by, name: '小明' }), ...extra] });
  for (const [first, txs, mode] of [
    [past({}), [], 'custom'], [past({}), [own(1, { occurred_on: '2026-12-11' })], 'next'], [past({}), [own(1, { occurred_on: '2026-12-11', kind: 'income' })], 'custom'],
    [past({ '2026-12-10': 5 }), [], 'next'], [past({}, [member(3, { left: true, spent: 5, by: { '2026-12-10': 5 }, name: 'Wei' })]), [], 'next'],
  ]) {
    await page(t, { first, txs, rows: [got({ pocket: first, rows: [] })], acts: ['error'] }, async (p) => {
      await flush();
      await p.menu('Pocket 设置');
      p.live('.modal-sheet input').filter((e) => e.getAttribute('type') === 'date').forEach((e, i) => p.type(e, ['2026-12-20', '2026-12-25'][i]));
      p.click('.modal-sheet-right');
      await flush();
      assert.equal(p.sent.pop()[1].mode, mode);
    });
  }
});

test('改我在这里的名字：没收到回应但再拿一次已经是新的＝成功；还是旧的 → 说连不上、面板留着', async (t) => {
  const renamed = two({ members: [{ ...two().members[0], name: '阿甲' }, two().members[1]] });
  await page(t, { rows: [got(), got(), got({ pocket: renamed })], acts: ['net', 'net'] }, async (p) => {
    await flush();
    await p.menu('改我在这里的名字');
    const input = p.one('.modal-sheet input');
    assert.deepEqual([p.dom.textOf(p.one('.modal-sheet-title')), input.value], ['改我的名字', '甲']);
    p.type(input, '阿甲');
    p.click('.modal-sheet-right');
    await flush();
    assert.equal(p.alert(), '没改成连不上，等一下再试好');
    p.click('.alert-button');
    p.click('.modal-sheet-right');
    await flush();
    assert.deepEqual([depth(), p.sent[3]], [1, ['rename', { pocket: P1, me: '阿甲' }]]);
  });
});

test('改的时候服务器说不在了、可是再拿一次还在：说没成功，面板留着；两次都没回应、没改过字，也不当成功', async (t) => {
  await page(t, { rows: [got(), got()], acts: ['gone'] }, async (p) => {
    await flush();
    await p.menu('改我在这里的名字');
    p.type(p.one('.modal-sheet input'), '阿甲');
    p.click('.modal-sheet-right');
    await flush();
    assert.equal(p.alert(), '没改成没成功，等一下再试好');
    assert.equal(depth(), 3);
  });
  await page(t, { rows: [got(), 'net'], acts: ['net'] }, async (p) => {
    await flush();
    await p.menu('改我在这里的名字');
    p.click('.modal-sheet-right');
    await flush();
    assert.equal(p.alert(), '没改成连不上，等一下再试好');
  });
});

test('改的时候才发现 Pocket 没了：面板关掉、只说「已经不在了」', async (t) => {
  await page(t, { rows: [got(), 'gone'], acts: ['gone'], lists: [[]] }, async (p) => {
    await flush();
    await p.menu('改我在这里的名字');
    p.type(p.one('.modal-sheet input'), '阿甲');
    p.click('.modal-sheet-right');
    await flush();
    assert.match(p.alert(), /^这个 Pocket 已经不在了/);
    assert.equal(p.has('.modal-sheet'), false);
  });
});

// ---------- 退出、删掉 ----------
const guestPage = () => ({ first: guest(), rows: [got({ pocket: guest(), rows: [] })] });

test('退出：先问一次；取消就没事；做好关掉这一页、说一句，自己的账都还在', async (t) => {
  await page(t, { ...guestPage(), acts: [OK], lists: [[]] }, async (p) => {
    await flush();
    await p.menu('退出这个 Pocket');
    assert.match(p.dom.textOf(p.one('.action-sheet .sheet-head')), /^退出「出去玩」？/);
    p.click('.sheet-cancel');
    await flush();
    assert.equal(p.sent.length, 1);
    await p.menu('退出这个 Pocket');
    await p.choose('退出');
    assert.deepEqual(p.sent.slice(1), [['leave', { pocket: P1 }], ['list']], '都传上去了，不用再同步');
    assert.deepEqual([depth(), p.closed(), p.alert()], [0, 1, ''], '不会多说一次「已经不在了」');
    p.tick(1000);
    await flush();
    assert.ok(p.has('.toast', '退出了「出去玩」'));
    assert.deepEqual(p.store.transactions().map((x) => x.pocket_id), [P1], '自己的账都还在，再加入会接得上');
  });
});

test('退出前有账还没上传：先同步；同步完才退，没同步完就不退、说清楚', async (t) => {
  const dirty = [own(1, { dirty: 1 })];
  await page(t, { ...guestPage(), txs: dirty }, async (p) => {
    await flush();
    await p.menu('退出这个 Pocket');
    await p.choose('退出');
    assert.deepEqual(p.sent.slice(1), [['sync']]);
    assert.equal(p.alert(), '没退出还有账没上传，连上网络再试好');
    p.click('.alert-button');
    await flush();
    assert.ok(p.has('.pk-page'), '还在这一页');
  });
  const syncNow = (store) => store.markUploaded('transactions', store.transactions(), [], { owner: A });
  await page(t, { ...guestPage(), txs: dirty, syncNow, acts: [OK], lists: [[]] }, async (p) => {
    await flush();
    await p.menu('退出这个 Pocket');
    await p.choose('退出');
    assert.deepEqual(p.sent.slice(1).map((x) => x[0]), ['sync', 'leave', 'list']);
    assert.equal(depth(), 0);
  });
});

// 传不上去的（有错误记号）不挡退出：退出前再试一次（v4.9），还是不行也照样退；要让人知道那几笔会怎样
const stuck = (n, o = {}) => own(n, { dirty: 1, pocket_set: 1, sync_error: { code: '22000', at: '2026-12-22T08:00:00.000Z' }, ...o });
const headOf = (p) => p.dom.textOf(p.one('.action-sheet .sheet-head'));
const LEAVE = '退出「出去玩」？你放进来的账会留在里面，自己的账也都还在。';

const IN = (n) => `有 ${n} 笔还没传上去，退出前会再试一次，还是不行就不会出现在这个 Pocket 里。`;
const OUT = (n) => `有 ${n} 笔拿出来的还没传上去，退出前会再试一次，还是不行就会留在里面。`;
// 两种都有（用户 12-23 定）：合成一句，先说总共几笔
const BOTH = (a, b) => `有 ${a + b} 笔还没传上去，退出前会再试一次。还是不行的话，放进来的 ${a} 笔不会出现在里面，拿出来的 ${b} 笔会留在里面。`;

test('退出的确认：有几笔传不上去就写几笔，再试一次还是不行，照样可以退出；没有就不写', async (t) => {
  const others = [
    own(3), // 传好的
    stuck(5, { pocket_id: undefined, pocket_set: undefined }), stuck(6, { kind: 'income' }), stuck(7, { deleted: true }), // 不在这个 Pocket 的
    stuck(8, { pocket_set: undefined }), // 早就在里面、后来改了才传不上去：里面还有改之前的，不能说「不会出现」
  ];
  const out = (n, o) => stuck(n, { pocket_id: null, ...o }); // 拿出来的：只知道动过、不知道原本在哪个 Pocket，一律算（宁可多说）
  for (const [txs, head, again] of [
    [others, LEAVE, []],
    [[stuck(1), ...others], LEAVE + IN(1), ['retry']],
    [[stuck(1), stuck(2), ...others], LEAVE + IN(2), ['retry']],
    [[out(1), ...others], LEAVE + OUT(1), ['retry']],
    [[stuck(4, { pocket_id: P2 }), ...others], LEAVE + OUT(1), ['retry']], // 从这里换到别的 Pocket 却没传上去：服务器上还在这里
    [[out(1, { kind: 'income' }), stuck(2), out(9), ...others], LEAVE + BOTH(1, 2), ['retry']],
    [[stuck(1), stuck(2), out(9)], `退出「出去玩」？你放进来的账会留在里面，自己的账也都还在。有 3 笔还没传上去，退出前会再试一次。还是不行的话，放进来的 2 笔不会出现在里面，拿出来的 1 笔会留在里面。`, ['retry']],
  ]) {
    await page(t, { ...guestPage(), txs, acts: [OK], lists: [[]] }, async (p) => {
      await flush();
      await p.menu('退出这个 Pocket');
      assert.equal(headOf(p), head);
      await p.choose('退出');
      assert.deepEqual([p.sent.slice(1).map((x) => x[0]), depth()], [[...again, 'leave', 'list'], 0], '照样退得出去');
    });
  }
});

test('退出前再试一次：记号清掉、传上去了就退出；清掉了却没传完（没网络）→ 不退；25 秒没消息也不会一直转', async (t) => {
  const clear = (store) => store.clearSyncErrors({ owner: A });
  const sentAll = async (store) => { await clear(store); await store.markUploaded('transactions', store.transactions(), [], { owner: A }); };
  await page(t, { ...guestPage(), txs: [stuck(1)], retryNow: sentAll, acts: [OK], lists: [[]] }, async (p) => {
    await flush();
    await p.menu('退出这个 Pocket');
    await p.choose('退出');
    assert.deepEqual(p.sent.slice(1).map((x) => x[0]), ['retry', 'leave', 'list']);
    assert.equal(p.store.syncCounts().txErrors, 0);
    assert.equal(depth(), 0);
  });
  for (const retryNow of [clear, async (store) => { await clear(store); return new Promise(() => {}); }]) {
    await page(t, { ...guestPage(), txs: [stuck(1)], retryNow }, async (p) => {
      await flush();
      await p.menu('退出这个 Pocket');
      await p.choose('退出');
      await p.wait(25_000);
      assert.deepEqual(p.sent.filter((x) => x[0] === 'leave'), []);
      assert.equal(p.alert(), '没退出还有账没上传，连上网络再试好');
      p.click('.alert-button');
      await flush();
      assert.ok(p.has('.pk-page'), '还在这一页');
    });
  }
});

test('退出前同步那一下才变成传不上去：先不退、说一声；再按一次就写得出几笔', async (t) => {
  const syncNow = (store) => store.markSyncError('transactions', own(1).id, '22000', own(1).updated_at, { owner: A });
  for (const [pocket_id, then] of [[P1, IN(2)], [null, BOTH(1, 1)]]) await page(t, { ...guestPage(), txs: [own(1, { dirty: 1, pocket_set: 1, pocket_id }), stuck(2)], retryNow: syncNow, acts: [OK], lists: [[]] }, async (p) => {
    await flush();
    await p.menu('退出这个 Pocket');
    assert.equal(headOf(p), LEAVE + IN(1));
    await p.choose('退出');
    assert.deepEqual(p.sent.slice(1), [['retry']], '还没退出');
    assert.equal(p.alert(), '没退出有账传不上去，再按一次「退出」会写清楚有几笔好');
    p.click('.alert-button');
    await flush();
    await p.menu('退出这个 Pocket');
    assert.equal(headOf(p), LEAVE + then);
    await p.choose('退出');
    assert.deepEqual(p.sent.slice(2).map((x) => x[0]), ['retry', 'leave', 'list']);
    assert.equal(depth(), 0);
  });
});

test('删掉的确认不写「没传上去」：整个 Pocket 都没了', async (t) => {
  await page(t, { txs: [stuck(1)] }, async (p) => {
    await flush();
    await p.menu('删掉这个 Pocket');
    assert.doesNotMatch(headOf(p), /没传上去/);
    await p.choose('取消');
  });
});

test('退出成功、可是清单没拿到：本机已经先拿掉，照样关掉这一页、只说「退出了」，不会多说「已经不在了」', async (t) => {
  await page(t, { ...guestPage(), lists: ['net'] }, async (p) => {
    await flush();
    p.acts.push(async () => { await p.store.savePockets({ drop: P1 }, { owner: A }); return OK; }); // 真的 api 就是这样做（pocket-client.test.js）
    await p.menu('退出这个 Pocket');
    await p.choose('退出');
    assert.deepEqual([depth(), p.closed(), p.alert(), p.store.pocketById(P1)], [0, 1, '', undefined]);
    p.tick(1000);
    await flush();
    assert.ok(p.has('.toast', '退出了「出去玩」'));
  });
});

test('退出前同步一直没回来：等 25 秒就不等了，不会卡在「正在退出…」', async (t) => {
  await page(t, { ...guestPage(), txs: [own(1, { dirty: 1 })], syncNow: () => new Promise(() => {}) }, async (p) => {
    await flush();
    await p.menu('退出这个 Pocket');
    await p.choose('退出');
    p.tick(24_000);
    await flush();
    assert.equal(p.alert(), '正在退出…');
    p.tick(1000);
    await flush();
    assert.equal(p.alert(), '没退出还有账没上传，连上网络再试好');
    p.click('.alert-button');
    await flush();
    assert.ok(p.has('.pk-more-btn'), '挡着的东西收掉了，这一页还能用');
  });
});

test('删掉：先问一次、说清楚大家都会看不到；没成功就留在这一页', async (t) => {
  await page(t, { acts: ['offline', OK], lists: [[pocket(P2)]] }, async (p) => {
    await flush();
    await p.menu('删掉这个 Pocket');
    assert.equal(p.dom.textOf(p.one('.action-sheet .sheet-head')), '删掉「出去玩」？大家都会看不到它，不能复原。每个人自己记的账都还在。');
    await p.choose('删掉');
    assert.equal(p.alert(), '没删掉要连上网络才行好');
    p.click('.alert-button');
    await flush();
    await p.menu('删掉这个 Pocket');
    await p.choose('删掉');
    assert.deepEqual(p.sent.slice(1), [['delete', { pocket: P1 }], ['delete', { pocket: P1 }], ['list']]);
    assert.equal(depth(), 0);
    p.tick(1000);
    await flush();
    assert.ok(p.has('.toast', '删掉了「出去玩」'));
  });
});

test('删掉时没收到回应：清单里没有了＝删掉了；还在＝没删掉', async (t) => {
  await page(t, { acts: ['net'], lists: [[]] }, async (p) => {
    await flush();
    await p.menu('删掉这个 Pocket');
    await p.choose('删掉');
    assert.deepEqual([depth(), p.alert()], [0, '']);
  });
  await page(t, { rows: [got(), 'gone'], acts: ['net'], lists: [[two()], []] }, async (p) => {
    await flush();
    await p.menu('删掉这个 Pocket');
    await p.choose('删掉');
    assert.equal(p.alert(), '没删掉连不上，等一下再试好');
    p.click('.alert-button');
    await flush();
    await p.wait(30_000);
    assert.match(p.alert(), /^这个 Pocket 已经不在了/, '后来真的没了，照样会说');
  });
});

// ---------- 分期（v4.9） ----------
const on = (n, occurred_on, amount_minor, note, o = {}) => own(n, { occurred_on, amount_minor, note, created_at: `${occurred_on}T01:00:00.000Z`, ...o });
const his = (n, occurred_on, amount_minor, note, o = {}) => theirs(n, { occurred_on, amount_minor, note, created_at: `${occurred_on}T02:00:00.000Z`, ...o });
/** 今天 2026-12-22。每个月从头算：11 月、12 月都有账，12 月起额度改过；一月已经先记了一笔。 */
const monthly = (o = {}) => two({
  rules: [...MONTH, { from: '2026-12-01', mode: 'month', starts: null, ends: null, limit_minor: 80000 }], limit_minor: 80000,
  members: [member(1, { me: true, spent: null, by: null, name: '甲' }), member(2, { spent: 7000, by: { '2026-11': 2500, '2026-12': 4500 }, name: '小明' }), member(3, { spent: 300, by: { '2026-11': 300 }, left: true, name: '小芳' })], ...o,
});
const MINE = [on(1, '2026-12-20', 2250, '咖啡'), on(2, '2026-11-03', 1000, '车票'), on(3, '2027-01-03', 12000, '一月的水电')];
const DEC = { key: '2026-12', after: '2026-12-31', save: true };
const NOV = { key: '2026-11', after: null, save: false };
const step = (p, label) => { fire(p.dom.doc.querySelectorAll('.month-switch-btn').find((e) => e.getAttribute('aria-label') === label), 'click'); return flush(); };
const arrows = (p) => p.dom.doc.querySelectorAll('.month-switch-btn').map((e) => e.getAttribute('aria-disabled'));
const names = (p) => p.texts('.pkl-t');
const months = (o = {}) => ({ first: monthly(), txs: MINE, rows: [got({ pocket: monthly(), rows: [his(1, '2026-12-22', 4500, 'Nasi lemak')] })], ...o });

test('分期：不重新算的没有「哪一期」那一排，送出去的跟以前一样', async (t) => {
  await page(t, {}, async (p) => {
    await flush();
    assert.deepEqual([p.has('.month-switch'), p.sent], [false, [['rows', P1, 30]]]);
  });
});

test('分期：现在这一期——标题、额度、已花、每个人花的、明细都只算这一期；以后的账列在最上面、写算进哪里、不算进合计', async (t) => {
  await page(t, months(), async (p) => {
    await flush();
    assert.deepEqual(p.sent, [['rows', P1, 30, DEC]]);
    assert.deepEqual([p.text('.month-switch-title'), p.has('.pk-period-sub'), arrows(p)], ['2026 年 12 月', false, ['false', 'true']]);
    assert.equal(p.card(), '还有|RM732.50|花了 RM 67.50额度 RM 800.00');
    assert.equal(p.text('.pkc .sr-only'), '还有 RM 732.50，额度 RM 800.00，已花 RM 67.50');
    assert.deepEqual(p.who(), ['我RM 22.50', '小明RM 45.00'], '以前退出的人这一期没花：不列');
    assert.deepEqual([names(p), p.text('.pk-count')], [['一月的水电', 'Nasi lemak', '咖啡'], '3 笔']);
    assert.match(p.texts('.pkd-h > span')[0], /^2027 年 1 月 3 日 周日 · 算进 1 月$/);
    assert.ok(p.texts('.pkd-h > span').slice(1).every((x) => !x.includes('·')));
  });
});

test('分期：‹ 翻到以前——当场去拿、不存进手机；写「剩下」、那时的额度、退出的人；› 翻回来还在；到头按了不动', async (t) => {
  const nov = got({ pocket: monthly(), rows: [his(7, '2026-11-20', 2500, '电费')] });
  const dec = () => got({ pocket: monthly(), rows: [his(1, '2026-12-22', 4500, 'Nasi lemak')] });
  await page(t, months({ rows: [dec(), nov, dec()] }), async (p) => {
    await flush();
    p.el().querySelector('.nav-page-body').scrollTop = 300;
    await step(p, '下一期');
    assert.deepEqual([p.asked(), p.text('.month-switch-title')], [1, '2026 年 12 月'], '到头：不动、不拿');
    await step(p, '上一期');
    assert.deepEqual(p.sent.slice(1), [['rows', P1, 30, NOV]]);
    assert.deepEqual([p.text('.month-switch-title'), arrows(p), p.el().querySelector('.nav-page-body').scrollTop], ['2026 年 11 月', ['true', 'false'], 0]);
    assert.equal(p.card(), '剩下|RM962.00|花了 RM 38.00额度 RM 1,000.00');
    assert.match(p.text('.pkc .sr-only'), /^剩下 RM 962\.00，/);
    assert.deepEqual(p.who(), ['我RM 10.00', '小明RM 25.00', '小芳已退出RM 3.00']);
    assert.deepEqual([names(p), p.text('.pk-count')], [['电费', '车票'], '2 笔'], '以后的账只在现在这一期列');
    assert.deepEqual([p.store.pocketRows(P1).key, p.store.pocketRows(P1).rows.map((x) => x.note)], ['2026-12', ['Nasi lemak']], '手机里还是现在这一期的');
    await step(p, '上一期');
    assert.equal(p.asked(), 2);
    await step(p, '下一期');
    assert.deepEqual([p.text('.month-switch-title'), names(p), p.sent[2]], ['2026 年 12 月', ['一月的水电', 'Nasi lemak', '咖啡'], ['rows', P1, 30, DEC]]);
  });
});

test('分期：换期时读屏听得到新的标题；两颗按钮读得出名字', async (t) => {
  await page(t, months(), async (p) => {
    await flush();
    const live = p.one('.month-switch-title').parentNode ?? p.one('.month-switch-title').parent;
    assert.equal(live.getAttribute('aria-live'), 'polite');
    assert.deepEqual(p.dom.doc.querySelectorAll('.month-switch-btn').map((e) => e.getAttribute('aria-label')), ['上一期', '下一期']);
  });
});

test('分期：翻以前的时候没有网络——自己的账和每个人的合计照样看得到，不说「还没有人记账」', async (t) => {
  await page(t, months({ rows: [got({ pocket: monthly(), rows: [] }), 'net'], txs: [MINE[0]] }), async (p) => {
    await flush();
    await step(p, '上一期');
    assert.deepEqual([p.text('.month-switch-title'), p.who(), names(p)], ['2026 年 11 月', ['我RM 0.00', '小明RM 25.00', '小芳已退出RM 3.00'], []]);
    assert.match(p.text('.pk-note'), /连不上，上次更新/);
    assert.equal(p.has('.pk-none'), false);
  });
});

test('分期：手机里存的是别期的账 → 当还没拿到，不能写「还没有人记账」', async (t) => {
  let open;
  const cache = { ...got({ pocket: monthly(), rows: [his(7, '2026-11-20', 2500, '电费')] }), key: '2026-11' };
  await page(t, months({ cache, txs: [], rows: [() => new Promise((r) => { open = r; })] }), async (p) => {
    assert.deepEqual([p.text('.pk-count'), p.has('.pk-none'), names(p)], ['正在读取…', false, []]);
    await flush();
    open(got({ pocket: monthly(), rows: [] }));
    await flush();
    assert.deepEqual([p.text('.pk-count'), p.has('.pk-none')], ['', true]);
  });
});

test('分期：拿回来才知道建的人改了选法 → 马上照新的那一期再拿一次；之后一样就不再拿', async (t) => {
  await page(t, { txs: MINE, rows: [got({ pocket: monthly() }), got({ pocket: monthly(), rows: [his(1, '2026-12-22', 4500, 'Nasi lemak')] })] }, async (p) => {
    await flush();
    assert.deepEqual(p.sent, [['rows', P1, 30], ['rows', P1, 30, DEC]]);
    assert.deepEqual([p.text('.month-switch-title'), names(p)], ['2026 年 12 月', ['一月的水电', 'Nasi lemak', '咖啡']]);
  });
});

test('分期：正在拿的时候又翻页 → 不一起拿两份，拿完接着拿新的那一期；晚到的不会画错期', async (t) => {
  let open;
  const nov = got({ pocket: monthly(), rows: [his(7, '2026-11-20', 2500, '电费')] });
  await page(t, months({ rows: [() => new Promise((r) => { open = r; }), nov] }), async (p) => {
    await flush();
    await step(p, '上一期');
    assert.deepEqual([p.asked(), p.text('.pk-count')], [1, '正在读取…']);
    open(got({ pocket: monthly(), rows: [his(1, '2026-12-22', 4500, 'Nasi lemak')] }));
    await flush();
    assert.deepEqual([p.sent.slice(1), names(p)], [[['rows', P1, 30, NOV]], ['电费', '车票']]);
  });
});

test('分期：停着不动跨了月——看现在这一期的自己换过去；正在翻以前的不动', async (t) => {
  const jan = { key: '2027-01', after: '2027-01-31', save: true };
  for (const [back, want, last] of [[false, '2027 年 1 月', jan], [true, '2026 年 11 月', NOV]]) {
    const r = () => got({ pocket: monthly(), rows: [] });
    await page(t, months({ rows: Array.from({ length: 6 }, r) }), async (p) => {
      await flush();
      p.clock.t = Date.parse('2026-12-31T15:59:40.000Z'); // 马来西亚 23:59:40
      if (back) await step(p, '上一期');
      await p.wait(30_000);
      assert.deepEqual([p.text('.month-switch-title'), p.sent[p.sent.length - 1]], [want, ['rows', P1, 30, last]]);
    });
  }
});

test('分期：正在看的那一期被建的人改没了 → 回到现在这一期', async (t) => {
  const trip = two({ rules: ENDED('2026-12-24', '2026-12-28') });
  await page(t, months({ rows: [got({ pocket: monthly(), rows: [] }), got({ pocket: trip, rows: [] }), got({ pocket: trip, rows: [] })] }), async (p) => {
    await flush();
    await step(p, '上一期');
    assert.equal(p.text('.month-switch-title'), '12 月 24–28 日');
    assert.equal(p.text('.pk-period-sub'), '还有 2 天开始');
    assert.deepEqual(p.sent[2], ['rows', P1, 30, { key: '2026-12-24', after: '2026-12-28', save: true }]);
  });
});

test('分期：按了「看更早的」还在等，期别自己换了（建的人改了选法）→ 新的那一期笔数从 30 起，按钮照样按得动', async (t) => {
  const rows = Array.from({ length: 30 }, (_, i) => his(100 + i, '2026-12-22', 100, `第${i}笔`));
  const flat = got({ pocket: two(), rows, more: true });
  await page(t, months({ rows: [got({ pocket: monthly(), rows, more: true }), flat, flat, flat] }), async (p) => {
    await flush();
    p.click('.home-more', '看更早的');
    await flush();
    assert.deepEqual([p.sent.slice(1), p.text('.home-more')], [[['rows', P1, 60, DEC], ['rows', P1, 30]], '看更早的']);
    p.click('.home-more');
    await flush();
    assert.deepEqual(p.sent[3], ['rows', P1, 60]);
  });
});

test('拿账的时候丢了错：当成连不上，之后照样会再拿，不会一直停着', async (t) => {
  const rows = Array.from({ length: 30 }, (_, i) => his(100 + i, '2026-12-22', 100, `第${i}笔`));
  await page(t, { rows: [got({ rows, more: true }), () => { throw new TypeError('坏掉的资料'); }, got()] }, async (p) => {
    await flush();
    p.click('.home-more', '看更早的');
    await flush();
    assert.equal(p.text('.home-more'), '连不上，再试一次');
    assert.deepEqual(p.logs.splice(0), ['[pocket] 拿明细失败：TypeError']);
    await p.wait(30_000);
    assert.equal(p.sent.length, 3);
    assert.equal(p.has('.pk-stale'), false);
  });
});

test('分期：开着面板时跨了月 → 关掉面板马上去拿新的那一期，不用等 30 秒', async (t) => {
  const r = () => got({ pocket: monthly(), rows: [] });
  await page(t, months({ rows: [r(), r(), r()] }), async (p) => {
    await flush();
    p.clock.t = Date.parse('2026-12-31T15:59:50.000Z'); // 马来西亚 23:59:50
    p.dom.doc.fire('visibilitychange');
    await flush();
    await p.menu('成员');
    p.clock.t += 15_000;
    await p.store.saveTransaction({ kind: 'expense', amountMinor: 100, categoryId: 'food', occurredOn: '2026-12-31', note: '' });
    p.click('.modal-sheet-right', '完成');
    await flush();
    assert.deepEqual([p.text('.month-switch-title'), p.sent[2]], ['2027 年 1 月', ['rows', P1, 30, { key: '2027-01', after: '2027-01-31', save: true }]]);
  });
});

test('分期：以后才开始的那一期也翻得到，一样不存进手机；只有一期就没有 ‹ ›', async (t) => {
  const rules = [...MONTH, { from: '2026-12-24', mode: 'custom', starts: '2026-12-24', ends: '2026-12-28', limit_minor: 50000 }];
  const cut = () => two({ rules });
  await page(t, { first: cut(), txs: [on(1, '2026-12-20', 2250, '咖啡'), on(2, '2026-12-25', 700, '门票')], rows: [got({ pocket: cut(), rows: [] }), got({ pocket: cut(), rows: [] })] }, async (p) => {
    await flush();
    assert.deepEqual([p.sent[0][3], names(p)], [{ key: '2026-12', after: '2026-12-23', save: true }, ['门票', '咖啡']]);
    assert.match(p.texts('.pkd-h > span')[0], /^12 月 25 日 周五 · 算进 12 月 24–28 日$/);
    assert.equal(p.one('.month-switch').classList.contains('is-solo'), false);
    await step(p, '下一期');
    assert.deepEqual([p.text('.month-switch-title'), p.text('.pk-period-sub'), p.sent[1][3]], ['12 月 24–28 日', '还有 2 天开始', { key: '2026-12-24', after: '2026-12-28', save: false }]);
    assert.equal(p.card(), '还有|RM493.00|花了 RM 7.00额度 RM 500.00');
    assert.equal(p.store.pocketRows(P1).key, '2026-12');
  });
  await page(t, { first: two({ rules: ENDED('2026-12-20', '2026-12-28') }), txs: [on(1, '2026-12-05', 100, '机票')], rows: [got({ pocket: two({ rules: ENDED('2026-12-20', '2026-12-28') }), rows: [] })] }, async (p) => {
    await flush();
    assert.ok(p.one('.month-switch').classList.contains('is-solo'));
    assert.deepEqual([p.text('.pk-period-sub'), p.texts('.pkd-h > span')[0]], ['还剩 7 天', '12 月 5 日 周六 · 开始之前']);
  });
});

test('分期：自定义结束了、下一期还没开——建的人才有「开始新的一期」；其他人看到在等谁；自己一个人时先不放「邀请朋友」', async (t) => {
  const end = (f, o = {}) => f({ rules: ENDED(), ...o });
  const see = async (first, want, sub) => page(t, { first, txs: [], rows: [got({ pocket: first, rows: [] })] }, async (p) => {
    await flush();
    assert.deepEqual([p.texts('.pk-invite button'), p.text('.pk-period-sub'), p.text('.pkc-word')], [want, sub, '剩下']);
  });
  await see(end(two), ['开始新的一期'], '结束了');
  await see(end(solo), ['开始新的一期'], '结束了');
  await see(end(guest), [], '结束了 · 等小明开始新的一期');
  await see(end(guest, { members: [member(1, { spent: 1, name: 'Daniel' }), member(2, { me: true, owner: false, spent: null, name: '甲' })] }), [], '结束了 · 等 Daniel 开始新的一期');
});

test('「开始新的一期」：存好就关，画面换到新的那一期；翻回上一期时按钮不在', async (t) => {
  const now2 = two({ rules: [...ENDED(), { from: '2026-12-15', mode: 'custom', starts: '2026-12-20', ends: '2026-12-25', limit_minor: 100000 }] });
  const old = two({ rules: ENDED() });
  await page(t, { first: old, txs: [on(1, '2026-12-21', 500, '午餐')], rows: [got({ pocket: old, rows: [] }), got({ pocket: now2, rows: [] }), got({ pocket: now2, rows: [] }), got({ pocket: now2, rows: [] })], acts: [OK] }, async (p) => {
    await flush();
    assert.match(p.texts('.pkd-h > span')[0], /算进下一期$/);
    p.click('.pk-invite button', '开始新的一期');
    const dates = p.live('.modal-sheet input').filter((e) => e.getAttribute('type') === 'date');
    p.type(dates[0], '2026-12-14');
    p.click('.modal-sheet-right');
    await flush();
    assert.deepEqual(p.live('.modal-sheet .field-error').map((e) => p.dom.textOf(e)), ['上一期到 12 月 14 日，开始日期要在那之后']);
    dates.forEach((e, i) => p.type(e, ['2026-12-20', '2026-12-25'][i]));
    p.click('.modal-sheet-right');
    await flush();
    assert.deepEqual(p.sent[1], ['edit', { pocket: P1, name: '出去玩', limit: 100000, mode: 'next', starts: '2026-12-20', ends: '2026-12-25', was: '2026-12-10' }]);
    assert.deepEqual([depth(), p.text('.month-switch-title'), p.text('.pk-period-sub'), p.texts('.pk-invite button'), names(p)], [1, '12 月 20–25 日', '还剩 4 天', [], ['午餐']]);
    await step(p, '上一期');
    assert.deepEqual([p.text('.month-switch-title'), p.text('.pk-period-sub'), p.texts('.pk-invite button')], ['12 月 10–14 日', '结束了', []]);
  });
});

test('分期：「看更早的」只管正在看的那一期；翻走以后晚到的不改新的那一期', async (t) => {
  let open;
  const many = Array.from({ length: 30 }, (_, i) => his(100 + i, '2026-12-22', 100, `第${i}笔`));
  const dec = got({ pocket: monthly(), rows: many, more: true });
  await page(t, months({ rows: [dec, () => new Promise((r) => { open = r; }), got({ pocket: monthly(), rows: [his(7, '2026-11-20', 2500, '电费')], more: true }), dec] }), async (p) => {
    await flush();
    p.click('.home-more');
    await flush();
    assert.equal(p.text('.home-more'), '正在读取…');
    await step(p, '上一期');
    assert.equal(p.has('.home-more'), false, '11 月自己的不到 30 笔');
    open('net');
    await flush();
    assert.deepEqual([p.text('.month-switch-title'), names(p), p.text('.home-more')], ['2026 年 11 月', ['电费', '车票'], '看更早的'], '12 月的没拿到，不写在 11 月');
    await step(p, '下一期');
    assert.deepEqual([p.sent[3], p.text('.home-more'), p.text('.pk-count')], [['rows', P1, 30, DEC], '看更早的', '最近 30 笔']);
  });
  // 已经展开到 60 笔、或 60 笔那次晚到：翻走以后都从 30 起
  for (const late of [false, true]) {
    await page(t, months({ rows: [dec, late ? () => new Promise((r) => { open = r; }) : dec, got({ pocket: monthly(), rows: [] })] }), async (p) => {
      await flush();
      p.click('.home-more');
      await flush();
      await step(p, '上一期');
      if (late) open(dec);
      await flush();
      assert.deepEqual(p.sent.slice(1), [['rows', P1, 60, DEC], ['rows', P1, 30, NOV]], `晚到：${late}`);
    });
  }
  // 按了「看更早的」还排着队就翻走：新的那一期笔数从 30 起
  await page(t, months({ cache: { ...dec, key: '2026-12' }, rows: [() => new Promise((r) => { open = r; }), got({ pocket: monthly(), rows: [] })] }), async (p) => {
    await flush();
    p.click('.home-more');
    await step(p, '上一期');
    open(dec);
    await flush();
    assert.deepEqual(p.sent.slice(1), [['rows', P1, 30, NOV]]);
  });
});

/** 在这一页记一笔：先看面板写什么，再填 1.00（可以改日期）存好。 */
async function record(p, day) {
  p.click('.pk-foot button', '记一笔');
  const input = p.live('.modal-sheet input').find((e) => e.getAttribute('type') === 'date');
  const seen = [input.value, p.dom.textOf(p.one('.modal-sheet .entry-day'))];
  if (day) { input.value = day; fire(input, 'change'); }
  const late = p.live('.entry-late').map((e) => p.dom.textOf(e)).join('');
  p.type(p.one('.entry-amount-input'), '1');
  p.click('.modal-sheet-right');
  await flush();
  return [...seen, late];
}
test('记一笔：今天在这一期就填今天；翻到以前的月份填那个月最后一天，存好停在那个月', async (t) => {
  const r = (rows = []) => got({ pocket: monthly(), rows });
  await page(t, months({ rows: [r(), r(), r(), r(), r()] }), async (p) => {
    await flush();
    assert.deepEqual(await record(p), ['2026-12-22', '记到「出去玩」', '']);
    assert.equal(p.text('.month-switch-title'), '2026 年 12 月');
    await step(p, '上一期');
    assert.deepEqual(await record(p), ['2026-11-30', '记到「出去玩」11 月 30 日', '']);
    assert.deepEqual([p.text('.month-switch-title'), p.who()[0]], ['2026 年 11 月', '我RM 11.00']);
    assert.deepEqual(p.sent[p.sent.length - 1], ['rows', P1, 30, NOV]);
  });
});

test('记一笔：改了日期就停在那笔账的那一期；算进下一期、以后的月份 → 停在现在这一期，那笔列在最上面', async (t) => {
  const r = () => got({ pocket: monthly(), rows: [] });
  await page(t, months({ rows: Array.from({ length: 8 }, r), txs: MINE.slice(0, 2) }), async (p) => {
    await flush();
    assert.equal((await record(p, '2026-11-05'))[2], '这天的账会算进 11 月');
    assert.equal(p.text('.month-switch-title'), '2026 年 11 月');
    assert.equal((await record(p, '2027-01-05'))[2], '这天的账会算进 1 月');
    assert.deepEqual([p.text('.month-switch-title'), p.texts('.pkd-h > span')[0]], ['2026 年 12 月', '2027 年 1 月 5 日 周二 · 算进 1 月']);
  });
  const end = two({ rules: ENDED() });
  await page(t, { first: end, txs: [], rows: Array.from({ length: 3 }, () => got({ pocket: end, rows: [] })) }, async (p) => {
    await flush();
    assert.deepEqual(await record(p, '2026-12-22'), ['2026-12-14', '记到「出去玩」12 月 14 日', '这一期到 12 月 14 日，这天的账会算进下一期']);
    assert.deepEqual([p.text('.month-switch-title'), p.texts('.pkd-h > span')[0]], ['12 月 10–14 日', '今天 · 算进下一期']);
  });
});

test('捲下去：标题那一行下面慢慢淡掉，最多 16 高；停在最上面、往下拉过头都没有', async (t) => {
  await page(t, {}, async (p) => {
    await flush();
    const body = p.el().querySelector('.nav-page-body');
    const cut = () => body.style.getPropertyValue('--cut-t') || '0px';
    assert.equal(cut(), '0px', '刚打开');
    for (const [top, want] of [[1, '1px'], [9.5, '9.5px'], [16, '16px'], [400, '16px'], [0, '0px'], [-30, '0px']]) {
      body.scrollTop = top;
      fire(body, 'scroll');
      assert.equal(cut(), want, `捲到 ${top}`);
    }
    let wrote = 0;
    const { setProperty } = body.style;
    body.style.setProperty = function set(...a) { wrote += 1; setProperty.apply(this, a); };
    for (const top of [20, 300, 900]) { body.scrollTop = top; fire(body, 'scroll'); }
    assert.deepEqual([cut(), wrote], ['16px', 1], '宽度没变就不重写（整份明细要重算样式）');
  });
});

test('记一笔：存在同一期就不跳回最上面、已经展开的笔数也不收', async (t) => {
  const many = Array.from({ length: 60 }, (_, i) => his(100 + i, '2026-12-22', 100, `第${i}笔`));
  const r = () => got({ pocket: monthly(), rows: many, more: true });
  await page(t, months({ rows: [r(), r(), r()] }), async (p) => {
    await flush();
    p.click('.home-more');
    await flush();
    p.el().querySelector('.nav-page-body').scrollTop = 500;
    await record(p);
    assert.deepEqual([p.sent[2], p.el().querySelector('.nav-page-body').scrollTop], [['rows', P1, 60, DEC], 500]);
  });
});

test('分期：关着眼睛——标题看得到，金额、有没有超出都看不到', async (t) => {
  await page(t, months({ hidden: true }), async (p) => {
    await flush();
    await flush();
    assert.equal(p.text('.month-switch-title'), '2026 年 12 月');
    assert.ok(!/RM \d/.test(p.text('.pk-page') + p.texts('.pkd').join('')));
  });
});

// ---------- 样式、离线清单 ----------
const plain = css.replace(/@media \(prefers-contrast: more\) \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, ''); // 增加对比度的另外查
const line = (sel) => { const m = [...plain.matchAll(/(?<=^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)].filter((x) => x[1].trim() === sel); assert.equal(m.length, 1, `${sel} 要刚好一条（现在 ${m.length}）`); return m[0][2]; };
test('样式：里面的底是另一层、自己不滑；导航列没有底；没有圆环、染色', () => {
  assert.match(line('.nav-page.pk-page, .nav-page.pk-page.is-visible'), /background: none;\s*box-shadow: none;\s*transform: none;\s*transition: none;/);
  assert.match(line('.nav-page.pk-page:not(.is-visible)'), /pointer-events: none;/, '返回途中按得到清单');
  assert.match(line('.pk-page .nav-page-bar'), /background: none;/);
  assert.doesNotMatch(css, /pk-ringcard|pk-parts|rg-pkbig|pk-mid|pk-wrap|pk-dhead|--pk-(rim|wash|back|tone)/);
});

test('样式：谁花了多少——放不下时金额换到下一行靠右、名字收成「…」；退出的字用小字颜色、横条变浅', () => {
  assert.match(line('.pk-who > li'), /flex-wrap: wrap;/);
  assert.match(line('.pkw-a'), /min-width: 108px;\s*margin-left: auto;/);
  assert.match(line('.pkw-n > .t'), /text-overflow: ellipsis;/);
  assert.equal(line('.pk-who > .is-left').trim(), 'color: var(--ink-2);');
  assert.equal(line('.pk-who > .is-left .pk-bar').trim(), 'opacity: 0.5;');
});

test('样式：标题太长收成「…」；离线清单有这个档', () => {
  assert.match(blockAfter(css, '\n.pk-page .nav-page-title {'), /text-overflow: ellipsis;/);
  // v4.9：那颗钮不被上面卡片的影子盖到、底色不是主要按钮那种（一页只有「记一笔」一颗主要的）
  assert.match(blockAfter(css, '\n.pk-invite {'), /position: relative;\s*z-index: 1;/);
  assert.match(blockAfter(css, '\n.pk-invite > button {'), /background: var\(--pk-btn\);\s*color: var\(--ink\);\s*box-shadow: var\(--row-shadow\);/);
  // v4.9：明细在「记一笔」上面慢慢淡掉；最下面一列捲到底时停在淡掉那截的上面
  const body = blockAfter(css, '\n.pk-page .nav-page-body {');
  assert.match(body, /padding-bottom: 40px;\s*scroll-padding-top: 16px;/, '键盘移过去的那一列不停在淡掉的那截里');
  // 捲上去的在标题那一行下面也慢慢淡掉：宽度由 --cut-t 给，没捲时是 0（不淡）
  for (const p of ['-webkit-mask-image', 'mask-image']) assert.ok(body.includes(`\n  ${p}: linear-gradient(transparent, #000 var(--cut-t, 0px), #000 calc(100% - 40px), transparent);`), p);
  assert.match(blockAfter(css, '\n.pk-foot {'), /padding: 4px /);
  assert.match(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), /'\.\/js\/ui\/pocket-detail\.js'/);
});

test('收尾：没有留下提示条', () => { let idle = false; whenToastIdle(() => { idle = true; }); assert.ok(idle); });
