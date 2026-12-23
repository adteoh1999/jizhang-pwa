// Pocket 第 4b 段：明细、邀请、成员、「···」。假 DOM＋真的 store＋假的 api（js/pocket-api.js 的 { rows, act }）。资料一律假名字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openPocketDetail } from '../js/ui/pocket-detail.js';
import * as nav from '../js/ui/nav.js';
import { installTgChrome, _resetTgChrome } from '../js/tg-chrome.js';
import { setHiddenAll } from '../js/ui/hidden-sync.js';
import { whenToastIdle } from '../js/ui/toast.js';
import { fire } from './helpers/fake-dom.js';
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
async function page(t, { rows = [got()], acts = [], lists = [], cache = null, first = two(), txs = [own(1, { amount_minor: 2250, note: '咖啡' })], hidden = false, share, clip, syncNow, retryNow, onAddCategory, ...seed }, fn) {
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
      opener.focus();
      const sent = [];
      const next = async (from, what) => { if (!from.length) { extra.push(what); return 'net'; } const a = from.shift(); return typeof a === 'function' ? a() : a; };
      const api = {
        rows: async (id, n) => {
          sent.push(['rows', id, n]);
          const a = await next(rows, 'rows');
          if (typeof a === 'string') return { ok: false, reason: a };
          await store.savePockets({ rows: { [id]: a } }, { owner: A });
          return { ok: true };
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
        asked: () => sent.filter((x) => x[0] === 'rows').length,
        wait: async (ms) => { clock.t += ms; ui.tick(ms); await flush(); },
        menu: async (label) => { ui.click('.pk-more-btn'); await flush(); if (label) { ui.click('.action-sheet .sheet-button', label); await flush(); } },
        choose: async (label) => { ui.click('.action-sheet .sheet-button', label); await flush(); },
        alert: () => ui.live('.alert').map((e) => dom.textOf(e)).join('|'),
        say: said,
      });
    });
  } finally {
    if (nav) Object.defineProperty(globalThis, 'navigator', nav); else delete globalThis.navigator;
  }
  assert.deepEqual(extra, [], '多送了请求');
}

// ---------- 数字 ----------
test('打开：名字、圆环里的「还有」、额度、已花、每个人花多少；焦点在返回键，返回写「卡包」；关掉焦点回原来那一列', async (t) => {
  await page(t, {}, async (p) => {
    await flush();
    assert.equal(depth(), 1);
    assert.deepEqual([p.text('.nav-page-title'), p.text('.nav-back')], ['出去玩', '卡包']);
    assert.equal(p.dom.doc.activeElement, p.one('.nav-back'));
    assert.equal(p.text('.pk-mid'), '还有RM932.50额度 RM 1,000.00');
    assert.equal(p.text('.pk-split-h'), '谁花了多少已花 RM 67.50');
    assert.deepEqual(p.texts('.pk-legend li'), ['我RM 22.50', '小明RM 45.00']);
    assert.equal(p.text('.pk-ringcard .sr-only'), '还有 RM 932.50，额度 RM 1,000.00，已花掉额度的 7%', '圆环里的字读屏念不到，另外给一句');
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

test('长条照每个人花的分；没花的人不占长条、图例还在；退出了而且花过的写「已退出」，没花过的不列', async (t) => {
  const first = two({ members: [member(1, { me: true, spent: null }), member(2, { spent: 4500, name: '小明' }), member(3, { spent: 0, name: 'Wei' }), member(4, { spent: 600, name: '小芳', left: true }), member(5, { spent: 0, name: '阿强', left: true })] });
  await page(t, { first, rows: [got({ pocket: first })] }, async (p) => {
    await flush();
    assert.deepEqual(p.el().querySelectorAll('.pk-split span').map((e) => [e.className, e.style.flexGrow]), [['is-me', '2250'], ['is-0', '4500'], ['is-left', '600']]);
    assert.deepEqual(p.texts('.pk-legend li'), ['我RM 22.50', '小明RM 45.00', 'WeiRM 0.00', '小芳已退出RM 6.00']);
    assert.deepEqual(p.el().querySelectorAll('.pk-dot').map((e) => e.className), ['pk-dot is-me', 'pk-dot is-0', 'pk-dot is-1', 'pk-dot is-left']);
  });
});

test('超出额度：写「超出」多少，整张卡标成超出', async (t) => {
  await page(t, { first: two({ limit_minor: 5000 }), rows: [got({ pocket: two({ limit_minor: 5000 }) })] }, async (p) => {
    await flush();
    assert.equal(p.text('.pk-mid'), '超出RM17.50额度 RM 50.00');
    assert.ok(p.one('.pk-ringcard').classList.contains('is-over'));
    assert.match(p.text('.pk-ringcard .sr-only'), /^超出 RM 17\.50，/);
  });
});

test('有人花到五位数：图例改排宽一点，才不会叠到隔壁；额度很长时那一行的字也变小', async (t) => {
  for (const [spent, wide] of [[999999, false], [1000000, true]]) {
    const first = two({ members: [member(1, { me: true, spent: null }), member(2, { spent, name: '小明' })] });
    await page(t, { first, rows: [got({ pocket: first })] }, async (p) => {
      await flush();
      assert.equal(p.one('.pk-legend').classList.contains('is-wide'), wide, String(spent));
      setHiddenAll(null, true);
      assert.equal(p.one('.pk-legend').classList.contains('is-wide'), false, '关着眼睛：排法也不能看出有人花很多');
      setHiddenAll(null, false);
    });
  }
  for (const [limit, px] of [[500000, 15], [100000000, 11.67], [9999999999, 11.05]]) {
    const first = solo({ limit_minor: limit });
    await page(t, { first, txs: [], rows: [{ pocket: first, rows: [], more: false }] }, async (p) => {
      await flush();
      const got = parseFloat(p.el().querySelectorAll('.pk-mid-k')[1].style['--fs']);
      assert.ok(Math.abs(got - px) < 0.01, `${limit} → ${got}`);
    });
  }
});

test('金额越长字越小：最大的数字也放得进圆环', async (t) => {
  for (const [limit, fs] of [[9900, '38px'], [100000, '32px'], [1000000, '25px'], [10000000, '25px'], [100000000, '18px'], [9999999999, '18px']]) {
    const first = solo({ limit_minor: limit });
    await page(t, { first, txs: [], rows: [{ pocket: first, rows: [], more: false }] }, async (p) => {
      await flush();
      assert.equal(p.one('.pk-page .pk-mid-v').style['--fs'], fs, String(limit));
    });
  }
});

test('关着眼睛：没有任何金额（画面、读屏）、不说有没有超出、长条不露比例；打开眼睛马上看得到', async (t) => {
  await page(t, { hidden: true, first: two({ limit_minor: 5000 }), rows: [got({ pocket: two({ limit_minor: 5000 }) })] }, async (p) => {
    await flush();
    const all = () => p.dom.textOf(p.el()) + p.el().querySelectorAll('*').map((e) => e.getAttribute('aria-label') ?? '').join('');
    assert.doesNotMatch(all(), /\d[.,]\d|%|超出|超过/);
    assert.match(all(), /RM ••••/);
    assert.equal(p.el().querySelectorAll('.pk-split span').length, 0);
    assert.equal(p.one('.pk-ringcard').classList.contains('is-over'), false);
    assert.match(p.text('.pk-ringcard .sr-only'), /已隐藏/);
    setHiddenAll(null, false);
    assert.match(all(), /超出RM17\.50/);
  });
});

// ---------- 明细 ----------
test('明细：两边的账合起来照日期分组；第二行写分类和谁记的；没备注用分类名；自动记的有小标签', async (t) => {
  const rows = [
    theirs(1), theirs(2, { note: '', occurred_on: '2026-12-21', created_at: '2026-12-21T02:00:00.000Z', cat_name: 'TNG 自动', cat_icon: 'transport', mark: 'tng', amount_minor: 600 }),
    theirs(3, { note: '药', occurred_on: '2026-12-21', created_at: '2026-12-21T01:00:00.000Z', cat_name: null, cat_icon: null, mark: 'bot', amount_minor: 100 }),
  ];
  await page(t, { rows: [got({ rows })] }, async (p) => {
    await flush();
    assert.deepEqual(p.texts('.home-day-header'), ['今天RM 45.00', '昨天RM 7.00', '12 月 20 日 周日RM 22.50']);
    assert.deepEqual(p.texts('.home-row'), [
      'Nasi lemak餐饮 · 小明记的RM 45.00', '自动TNG 自动小明记的RM 6.00', 'AIAI 记账，药未分类 · 小明记的RM 1.00', '咖啡餐饮 · 我记的RM 22.50',
    ], '金额没有正负号；「TNG 自动」画面写「TNG」，读屏补后面那段');
    assert.equal(p.text('.home-drawer-head'), '明细4 笔');
    assert.deepEqual(p.el().querySelectorAll('.home-row').map((e) => e.querySelectorAll('button').length), [0, 0, 0, 1], '只有自己那几笔按得动');
  });
});

test('还没拿到别人的账：先列自己的，写「正在读取…」；一笔都没有写「还没有人记账」', async (t) => {
  let open;
  await page(t, { rows: [() => new Promise((r) => { open = () => r({ pocket: solo(), rows: [], more: false }); })], first: solo(), txs: [] }, async (p) => {
    await flush();
    assert.equal(p.text('.home-drawer-head'), '明细正在读取…');
    assert.equal(p.text('.pk-none'), '');
    open();
    await flush();
    assert.equal(p.text('.home-drawer-head'), '明细');
    assert.equal(p.text('.pk-none'), '还没有人记账');
  });
});

test('超过 30 笔：写「最近 30 笔」、最下面「看更早的」；按了多 30 笔；没拿到就还是原本那么多，按钮说连不上；最后那天还没列完就不写合计', async (t) => {
  const many = (n) => Array.from({ length: n }, (_, i) => theirs(i + 1, { occurred_on: i < 10 ? '2026-12-22' : '2026-12-10', amount_minor: 100 }));
  await page(t, { txs: [], rows: [got({ rows: many(30), more: true }), 'net', got({ rows: many(45), more: false })] }, async (p) => {
    await flush();
    assert.equal(p.text('.home-drawer-head'), '明细最近 30 笔');
    assert.deepEqual(p.texts('.home-day-net'), ['RM 10.00', '']);
    p.one('.home-more').focus();
    p.click('.home-more', '看更早的');
    p.click('.home-more', '正在读取…');
    await flush();
    assert.equal(p.asked(), 2, '连按两下只拿一次');
    assert.deepEqual([p.sent[1], p.texts('.home-row').length, p.text('.home-more')], [['rows', P1, 60], 30, '连不上，再试一次']);
    p.click('.home-more');
    await flush();
    assert.deepEqual([p.sent[2], p.texts('.home-row').length, p.text('.home-more'), p.text('.home-drawer-head')], [['rows', P1, 60], 45, '', '明细45 笔']);
    assert.deepEqual(p.texts('.home-day-net'), ['RM 10.00', 'RM 35.00']);
    assert.equal(p.dom.doc.activeElement, p.one('.nav-back'), '按钮不见了，焦点回到返回键');
  });
});

test('没网络时记一笔：还剩马上变；重新拿到资料后不会算两次', async (t) => {
  await page(t, { rows: ['offline', got()], cache: got() }, async (p) => {
    await flush();
    assert.equal(p.text('.pk-mid-v'), 'RM932.50');
    await p.store.saveTransaction({ id: uid(77), kind: 'expense', amountMinor: 1000, categoryId: 'food', occurredOn: '2026-12-22', note: '水', pocketId: P1 });
    await flush();
    assert.equal(p.text('.pk-mid-v'), 'RM922.50');
    await p.wait(30_000);
    assert.equal(p.asked(), 2);
    assert.equal(p.text('.pk-mid-v'), 'RM922.50');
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
    const row = () => p.el().querySelectorAll('.home-row').find((e) => p.dom.textOf(e).startsWith('咖啡'));
    const [before, legend] = [row(), p.el().querySelector('.pk-legend li')];
    before.querySelector('button').focus();
    await p.wait(30_000);
    assert.equal(p.asked(), 2);
    assert.deepEqual([row() === before, p.el().querySelector('.pk-legend li') === legend], [true, true]);
    await p.wait(30_000);
    assert.equal(p.texts('.home-row').length, 3);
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

test('别人的分类删掉了：图示变灰、名字还在；我改了分类的名字，那一列跟着变', async (t) => {
  await page(t, { txs: [own(1, { note: '' })], rows: [got({ rows: [theirs(1, { cat_icon: null, note: '' })] })] }, async (p) => {
    await flush();
    const rows = () => p.el().querySelectorAll('.home-row');
    assert.deepEqual([rows()[0].querySelector('.home-row-icon').classList.contains('is-muted'), p.dom.textOf(rows()[0])], [true, '餐饮小明记的RM 45.00']);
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
    assert.equal(p.text('.pk-mid-v'), 'RM922.50');
    assert.equal(p.asked(), 2);
    p.tick(200);
    assert.match(p.say(), /已储存/, '不用等离开这一页才念');
  });
});

test('点自己那一笔：开编辑面板；删掉后的「撤销」在这一页就看得到、按得到', async (t) => {
  await page(t, { onAddCategory: () => {} }, async (p) => {
    await flush();
    p.one('.home-row button').focus();
    p.click('.home-row button');
    assert.ok(p.has('.modal-sheet .cat-tile-add'), '也能新增分类');
    assert.ok(p.has('.modal-sheet-title', '编辑'));
    p.click('.modal-sheet .entry-delete');
    await flush();
    await p.choose('删除');
    assert.equal(p.text('.pk-mid-v'), 'RM955.00');
    const undo = p.one('.toast button', '撤销');
    assert.ok(p.el().contains(undo), '提示条在这一页里面：不会被盖住、读屏到得了');
    assert.equal(p.dom.doc.activeElement, p.one('.nav-back'), '那一列没了，焦点回到返回键');
    await p.menu();
    await p.choose('取消');
    assert.ok(p.has('.toast button', '撤销'), '开过选单，回来还按得到');
    fire(undo, 'click');
    await flush();
    assert.equal(p.text('.pk-mid-v'), 'RM932.50');
    p.click('.home-row button');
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
    p.click('.home-row button');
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
    assert.deepEqual(items(p), ['邀请朋友', '成员', '改名字、额度', '改我在这里的名字', '删掉这个 Pocket!', '取消']);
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

test('只有我一个人：柠檬卡下面就有「邀请朋友」；有别人就没有', async (t) => {
  await page(t, { first: solo({ invite: INVITE }), rows: [got({ pocket: solo({ invite: INVITE }), rows: [] })] }, async (p) => {
    await flush();
    p.click('.pk-invite button', '邀请朋友');
    await flush();
    assert.ok(p.has('.modal-sheet-title', '邀请朋友'));
    assert.deepEqual(p.sent.map((x) => x[0]), ['rows'], '还有有效的码：不用再要一个');
  });
  await page(t, {}, async (p) => { await flush(); assert.equal(p.has('.pk-invite'), false); });
  const left = two({ members: [two().members[0], { ...two().members[1], left: true }] });
  await page(t, { first: left, rows: [got({ pocket: left })] }, async (p) => { await flush(); assert.ok(p.has('.pk-invite button'), '别人都退出了，又只剩我'); });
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
    assert.deepEqual(names(), ['我甲（我）建的人', '小小明移出', 'DDaniel移出']);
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
    assert.deepEqual(p.live('.pk-member').map((e) => p.dom.textOf(e)), ['我甲（我）', '小小明建的人']);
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
test('改名字、额度：先填着现在的；存好就关，这一页跟着变', async (t) => {
  await page(t, { rows: [got(), got({ pocket: two({ name: '去槟城', limit_minor: 200050 }) })], acts: [OK] }, async (p) => {
    await flush();
    await p.menu('改名字、额度');
    const inputs = p.dom.doc.querySelectorAll('.modal-sheet input');
    assert.deepEqual([p.dom.textOf(p.one('.modal-sheet-title')), p.dom.textOf(p.one('.modal-sheet-right')), inputs.map((e) => e.value)], ['改名字、额度', '储存', ['出去玩', '1000.00']]);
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

// ---------- 样式、离线清单 ----------
test('样式：成员颜色三个地方（头像、长条、图例圆点）用同一条规则；标题太长收成「…」；离线清单有这个档', () => {
  assert.match(css, /\n\.pk-av\.is-0, \.pk-split \.is-0, \.pk-dot\.is-0 \{ background: #2396A9;/);
  assert.match(css, /\n\.pk-av\.is-left, \.pk-split \.is-left, \.pk-dot\.is-left \{ background: #7F8175;/);
  assert.match(blockAfter(css, '\n.pk-page .nav-page-title {'), /text-overflow: ellipsis;/);
  // v4.9：那颗钮不被上面卡片的影子盖到、用明细卡片的底色（一页只有「记一笔」一颗主要的）
  assert.match(blockAfter(css, '\n.pk-invite {'), /position: relative;\s*z-index: 1;/);
  assert.match(blockAfter(css, '\n.pk-invite > button {'), /background: var\(--drawer\);\s*color: var\(--ink\);\s*box-shadow: var\(--row-shadow\);/);
  // v4.9：明细在「记一笔」上面慢慢淡掉；最下面一列捲到底时停在淡掉那截的上面
  const body = blockAfter(css, '\n.pk-page .nav-page-body {');
  for (const re of [/padding-bottom: 40px;/, /-webkit-mask-image: linear-gradient\(#000 calc\(100% - 40px\), transparent\);/, /[^-]mask-image: linear-gradient\(#000 calc\(100% - 40px\), transparent\);/]) assert.match(body, re);
  assert.match(blockAfter(css, '\n.pk-foot {'), /padding: 4px /);
  assert.match(css, /\n\.pk-ringcard > \.sr-only \{ position: absolute; \}/, '读屏那句不占位置（.home-card > * 会把它变成 relative）');
  assert.match(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), /'\.\/js\/ui\/pocket-detail\.js'/);
});

test('收尾：没有留下提示条', () => { let idle = false; whenToastIdle(() => { idle = true; }); assert.ok(idle); });
