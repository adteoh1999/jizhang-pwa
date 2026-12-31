// 付款通知（v5.1）的小面板「自动记账」：记好的、要记吗、要撤销吗、好几笔、找不到、两边先后按（设计 §7）。
// 面板真的开在假 DOM 上，用真的 store、真的 js/auto-asks.js；服务器是假的，绝不连网。资料一律假名字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withDom, makeStore, flush, said, A, P1 } from './helpers/pocket-ui.js';
import { fire } from './helpers/fake-dom.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { openPaySheet, openPayLink, askWhy } from '../js/ui/pay-sheet.js';
import { openAiSheet } from '../js/ui/ai-sheet.js';
import { createAutoAsks } from '../js/auto-asks.js';
import { createFuel } from '../js/fuel.js';
import { takeFloats, takeSavedForList } from '../js/ui/motion.js';
import { depth } from '../js/ui/nav.js';

const NOW = Date.parse('2026-12-24T12:00:00.000Z'); // 两个时区都是 24 号
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ask = (n, o = {}) => ({
  id: ID(n), ask: 'add', src: 'tng', reason: 'big', kind: 'expense', amount_minor: 120000, category_id: 'shopping', occurred_on: '2026-12-24', note: 'FAKE ELEKTRIK',
  created_at: '2026-12-24T03:59:00+00:00', similar: null, ...o,
});
/** 服务器上的一笔账（同步拿回来的样子）。 */
const row = (n, o = {}) => ({
  id: ID(n), kind: 'expense', amount_minor: 120000, category_id: 'shopping', occurred_on: '2026-12-24', note: 'FAKE ELEKTRIK', deleted: false,
  created_at: '2026-12-24T04:00:00.000Z', updated_at: '2026-12-24T04:00:00.000Z', source: 'bot', via: 'tng', ...o,
});
const txOf = ({ id, kind, amount_minor, category_id, occurred_on, note, deleted }) => ({ id, kind, amount_minor, category_id, occurred_on, note, deleted });
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };

/** 开面板。asks／rows：服务器现在有的；local：手机已经有的账。x.server.answer 可以换；x.server.up＝false 是断线。 */
const sheet = (t, fn, { asks: list = [], rows = [], local = [], link = null, open = true, calm = false, home = { left: 370, top: 467, width: 54, height: 54 } } = {}) => withDom(t, async (x) => {
  takeSavedForList();
  said();
  const keepMedia = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: calm });
  const make = document.createElement;
  const geo = { panel: 402, home };
  const anims = [];
  document.createElement = (tag) => {
    const el = make(tag);
    const is = (c) => el.classList.contains(c);
    const box = (left, top, width) => ({ left, top, width, height: width });
    el.getBoundingClientRect = () => (is('modal-sheet') ? box(0, 956 - el.offsetHeight, 440) : is('pay-bot') ? box(178, 956 - geo.panel + 66, 84) : box(0, 0, 0));
    Object.defineProperty(el, 'offsetHeight', { get: () => (is('modal-sheet') ? geo.panel : 0) });
    Object.defineProperty(el, 'clientHeight', { get: () => (is('overlay') ? 956 : 0) });
    el.animate = (frames, o) => { const a = { el, frames, ...o, on: true, cancel() { a.on = false; } }; anims.push(a); return a; };
    el.getAnimations = () => anims.filter((a) => a.el === el && a.on);
    return el;
  };
  const { store } = await makeStore({ clock: { t: NOW }, txs: local });
  const server = { asks: list, rows, up: true, online: true, sent: [], syncs: 0, listFails: false };
  server.answer = ({ id, ask: kind, yes }) => {
    const a = server.asks.find((z) => z.id === id);
    server.asks = server.asks.filter((z) => z.id !== id);
    if (kind === 'undo') {
      const r = server.rows.find((z) => z.id === id);
      if (yes) Object.assign(r, { deleted: true, updated_at: '2026-12-24T12:00:01.000Z' });
      return { state: yes ? 'yes' : 'no', tx: txOf(r) };
    }
    if (!yes) return { state: 'no', tx: null };
    const { kind: k, amount_minor, category_id, occurred_on, note, src } = a ?? ask(1);
    server.rows.push(row(0, { id, kind: k, amount_minor, category_id, occurred_on, note, via: src }));
    return { state: 'yes', tx: txOf(server.rows.at(-1)) };
  };
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  const asks = createAutoAsks({
    store, userId: A, enabled: async () => true, isOnline: () => server.online,
    getSession: async () => ({ session: { user_id: A, access_token: 'tok' } }),
    fetchFn: async (url, init) => {
      const { action, ...body } = JSON.parse(init.body);
      server.sent.push([action, body]);
      if (server.hold) await server.hold.p;
      if (!server.up || (action === 'list' && server.listFails)) return reply(503, {});
      return reply(200, action === 'list' ? { asks: server.asks } : await server.answer(body));
    },
  });
  const fuel = createFuel({ store, asks });
  const pull = () => store.applyRemote('transactions', server.rows.map((r) => ({ ...r })), { owner: A });
  const sync = { result: 'ok', async syncNow() { server.syncs += 1; if (sync.hold) await sync.hold.p; if (sync.result === 'ok') await pull(); return sync.result; } };
  const calls = [];
  let away = false; // 同 home.js：已经借走就回 false
  const homeBot = { rect: () => geo.home, hide() { const was = away; away = true; calls.push('hide'); return !was; }, show() { away = false; calls.push('show'); } };
  const go = (l) => openPaySheet(store, { asks, fuel, sync, link: l, homeBot, isOnline: () => server.online });
  const q = (sel) => document.querySelectorAll(sel);
  const s = {
    ...x, store, server, asks, fuel, sync, pull, calls, geo, anims, q, go, homeBot,
    said: () => [...q('.pay-big'), ...q('.pay-small')].map(x.dom.textOf),
    btns: () => q('.ai-two .ai-btn').map((b) => [x.dom.textOf(b), b.disabled]),
    bar: () => [...q('.ai-undone-text').map(x.dom.textOf), ...q('.ai-back').map((b) => [x.dom.textOf(b), b.disabled])],
    rest: () => q('.pay-rest').map((e) => [e.tagName, x.dom.textOf(e)]),
    live: () => store.transactions().map((r) => r.id),
    bot: () => q('.pay-bot')[0],
    mood: () => q('.pay-bot')[0].getAttribute('data-mood'),
    async press(text) { x.click('button', text); await flush(); },
    async land() { x.tick(900); await flush(); },
  };
  await asks.refresh();
  server.sent.length = 0;
  if (open) { s.view = go(link); await flush(); }
  try { await fn(s); } finally {
    globalThis.matchMedia = keepMedia;
    for (let i = 0; i < 4 && depth(); i += 1) { x.click('.modal-sheet-action', x.has('.modal-sheet-action', '取消') ? '取消' : '完成'); await flush(); }
    x.tick(5000);
  }
}, NOW);

// ---------------- 为什么问 ----------------
test('为什么问：每一种原因的小字照设计', () => {
  const why = (reason, similar = null) => askWhy({ reason, similar }, { today: '2026-12-24' });
  const old = (o = {}) => txOf(row(9, { amount_minor: 1640, ...o }));
  assert.deepEqual({
    big: why('big'), today: why('similar', old()), yesterday: why('similar', old({ occurred_on: '2026-12-23' })), lastYear: why('similar', old({ occurred_on: '2025-12-30' })), older: why('similar', old({ occurred_on: '2026-12-08' })),
    pending: why('similar'), deleted: why('similar', old({ deleted: true })), dup: why('pending_dup', old()), income: why('income'), topup: why('topup'), declined: why('declined'),
    card: why('card'), unsure: why('unsure'), ai: why('ai'), self: why('self'), cancelled: why('cancelled'), topup_failed: why('topup_failed'), other: why('other'), later: why('以后才有的'),
  }, {
    big: '超过 RM 1,000，先问你一声', today: '今天已经有一笔 RM 16.40，怕记两次', yesterday: '昨天已经有一笔 RM 16.40，怕记两次', lastYear: '2025 年 12 月 30 日已经有一笔 RM 16.40，怕记两次', older: '12 月 8 日已经有一笔 RM 16.40，怕记两次',
    pending: '已经有一笔一样金额的，怕记两次', deleted: '已经有一笔一样金额的，怕记两次', dup: '这两天有一笔一样的，怕记两次', income: '有人转钱给你', topup: '看不出是充话费，还是充进你自己的 TNG', declined: '看起来没有付成功',
    card: '可能是外币', unsure: '通知写得跟平常不一样', ai: 'AI 看出来的，你看一下对不对', self: '看起来是转给你自己', cancelled: 'TNG 说这笔取消了', topup_failed: 'TNG 说这笔充值没成功', other: '先问你一声', later: '先问你一声',
  });
});

// ---------------- 要记吗 ----------------
test('要记吗：标题、右边「完成」；大字、为什么、那张卡（自动、TNG、店名和日子、金额）、要记（黑的）和不用；光标在那句话；圆扣飞过来坐好才歪头', (t) => sheet(t, async (s) => {
  assert.deepEqual([s.q('.modal-sheet-title').map(s.dom.textOf), s.q('.modal-sheet-action').map(s.dom.textOf)], [['自动记账'], ['完成']]);
  assert.equal(s.q('.modal-sheet')[0].classList.contains('is-pay'), true);
  assert.deepEqual(s.said(), ['这笔要记吗？', '超过 RM 1,000，先问你一声']);
  assert.deepEqual(['.home-row-tag', '.home-row-name', '.home-row-amount'].map((c) => s.q(c).map(s.dom.textOf)), [['自动'], ['购物'], ['−RM 1,200.00']]);
  assert.deepEqual(s.q('.ai-card-sub .nb').map(s.dom.textOf), ['FAKE ELEKTRIK', '今天']);
  assert.deepEqual(s.btns(), [['要记', false], ['不用', false]]);
  assert.deepEqual(s.q('.ai-btn').map((b) => b.classList.contains('is-main')), [true, false]);
  assert.equal(s.q('button.ai-card-head').length, 0, '还没记：卡片按不开');
  assert.equal(document.activeElement, s.q('.pay-q')[0]);
  assert.deepEqual([s.calls, s.bot().classList.contains('is-away'), s.bot().classList.contains('is-ask')], [['hide'], true, false]);
  await s.land();
  assert.deepEqual([s.bot().classList.contains('is-away'), s.bot().classList.contains('is-ask'), s.mood()], [false, true, null]);
  const eyes = s.q('.bot-eyes').at(-1);
  const down = eyes.style.transform;
  fire(s.q('.overlay-modal')[0], 'pointerdown', { target: document.body, clientX: 0, clientY: 0 });
  assert.notEqual(eyes.style.transform, down, '按到哪就看一下哪');
  s.click('.modal-sheet-action', '完成');
  assert.equal(depth(), 0);
  await s.land();
  assert.deepEqual(s.calls, ['hide', 'show']);
  assert.equal(s.asks.list().length, 1, '没按就还留着');
}, { asks: [ask(1)] }));

test('按「要记」：按钮先变淡、圆扣在想，服务器回来才变；马上写「记好了」，「改分类」「撤销」等手机拿到那笔才亮；卡片不会重新跳出来', (t) => sheet(t, async (s) => {
  await s.land();
  s.server.hold = gate();
  s.sync.hold = gate();
  const card = s.q('.ai-card')[0];
  await s.press('要记');
  assert.deepEqual([s.btns(), s.mood(), s.bot().classList.contains('is-ask')], [[['要记', true], ['不用', true]], 'think', false]);
  assert.equal(s.said()[0], '这笔要记吗？');
  s.server.hold.open();
  s.server.hold = null;
  await flush();
  assert.deepEqual(s.server.sent, [['answer', { id: ID(1), ask: 'add', yes: true, again: false }]]);
  assert.deepEqual(s.said(), ['记好了', '分类不对可以改']);
  assert.equal(s.q('button.ai-card-head').length, 0, '手机还没有那笔：点不开');
  assert.deepEqual([s.btns(), s.live(), s.server.syncs], [[['改分类', true], ['撤销', true]], [], 1]);
  assert.equal(s.bot().classList.contains('is-happy'), true);
  assert.equal(s.q('.ai-card')[0], card);
  s.sync.hold.open();
  await flush();
  assert.deepEqual([s.btns(), s.live(), s.q('button.ai-card-head').length], [[['改分类', false], ['撤销', false]], [ID(1)], 1]);
  assert.deepEqual(takeFloats(), [ID(1)], '回到首页：跟自己记的一样飘出来、圆扣笑');
  await s.press('撤销');
  await s.press('放回去');
  await s.press('撤销');
  assert.deepEqual(takeFloats(), [], '撤销了就不飘');
  assert.deepEqual(s.logs, []);
}, { asks: [ask(1)] }));

test('按「不用」：好，不记；卡变成一条「RM 1,200.00 没有记」；「还是要记」照样只有那一笔', (t) => sheet(t, async (s) => {
  await s.land();
  await s.press('不用');
  assert.deepEqual([s.said(), s.bar(), s.q('.ai-card').length], [['好，不记', '按错了可以改回来'], ['RM 1,200.00 没有记', ['还是要记', false]], 0]);
  const blink = () => s.bot().classList.contains('is-blink');
  const twice = [blink()];
  for (const ms of [130, 140, 130]) { s.tick(ms); twice.push(blink()); }
  assert.deepEqual([twice, takeFloats()], [[true, false, true, false], []]);
  s.server.hold = gate();
  await s.press('还是要记');
  assert.deepEqual([s.bar()[1], s.mood()], [['还是要记', true], 'think']);
  s.server.hold.open();
  await flush();
  assert.deepEqual(s.server.sent.map((x) => x[1]), [{ id: ID(1), ask: 'add', yes: false, again: false }, { id: ID(1), ask: 'add', yes: true, again: true }]);
  assert.deepEqual([s.said(), s.live(), s.btns()], [['记好了', '分类不对可以改'], [ID(1)], [['改分类', false], ['撤销', false]]]);
}, { asks: [ask(1)] }));

test('没按成：没网络（说没有网络，不说「没连上」）、服务器出问题 → 说一声、按钮回来；不知道结果 → 不说没记到，再按一次就好；「还是要记」也一样', (t) => sheet(t, async (s) => {
  await s.land();
  s.server.online = false;
  await s.press('要记');
  assert.deepEqual([s.said(), s.btns()], [['没按成', '现在没有网络，有网络再按'], [['要记', false], ['不用', false]]]);
  assert.equal(s.mood(), 'huh');
  s.tick(1900);
  assert.equal(s.bot().classList.contains('is-ask'), true, '又回到问他的样子');
  s.server.online = true;
  const { answer } = s.server;
  s.server.answer = () => ({ state: 'open', tx: null });
  await s.press('要记');
  assert.deepEqual(s.said(), ['没按成', '服务器出了点问题，等一下再按']);
  s.server.answer = answer;
  s.server.up = false;
  await s.press('不用');
  assert.deepEqual([s.said(), s.btns()], [['不知道有没有按成', '等一下再按一次，不会记两次'], [['要记', false], ['不用', false]]]);
  s.server.up = true;
  await s.press('不用');
  assert.equal(s.said()[0], '好，不记');
  s.server.online = false;
  await s.press('还是要记');
  assert.deepEqual([s.said(), s.bar()], [['没按成', '现在没有网络，有网络再按'], ['RM 1,200.00 没有记', ['还是要记', false]]]);
  assert.deepEqual(s.q('.ai-undone-text .nb').map(s.dom.textOf), ['没有记'], '字很大也不拆成「没有／记」');
}, { asks: [ask(1)] }));

test('不知道结果、其实服务器记好了：自己重看一次，找到那笔就写记好了', (t) => sheet(t, async (s) => {
  await s.land();
  const { answer } = s.server;
  s.server.answer = (b) => { answer(b); return 'x'; }; // 做了，但回来的看不懂
  await s.press('要记');
  assert.deepEqual([s.said(), s.live(), s.btns()], [['记好了', '分类不对可以改'], [ID(1)], [['改分类', false], ['撤销', false]]]);
}, { asks: [ask(1)] }));

test('别的地方先按了：照真正的结果写，小字说一声；太久了的收起来', (t) => {
  const cases = [
    ['不用', { state: 'yes', tx: txOf(row(1)) }, ['记好了', '别的地方先按了'], 1, 0],
    ['要记', { state: 'no', tx: null }, ['好，不记', '别的地方先按了'], 0, 1],
    ['要记', { state: 'yes', tx: txOf(row(1, { deleted: true })) }, ['撤销了', '别的地方先按了'], 0, 1],
    ['要记', { state: 'gone', tx: null }, ['这笔已经决定过了', ''], 0, 0],
  ];
  return cases.reduce((p, [btn, r, words, cards, bars]) => p.then(() => sheet(t, async (s) => {
    await s.land();
    s.server.answer = () => { s.server.asks = []; if (r.tx) s.server.rows = [row(1, { deleted: r.tx.deleted })]; return r; };
    await s.press(btn);
    assert.deepEqual([s.said(), s.q('.ai-card').length, s.q('.ai-undone').length], [words, cards, bars]);
    assert.deepEqual(takeFloats(), btn === '不用' ? [ID(1)] : []);
  }, { asks: [ask(1)] })), Promise.resolve());
});

test('面板开着、Telegram 那边按了：这里跟着变，不用再按', (t) => sheet(t, async (s) => {
  await s.land();
  s.server.answer({ id: ID(1), ask: 'add', yes: true });
  await s.asks.refresh();
  await flush();
  assert.deepEqual([s.said(), s.btns()], [['记好了', '别的地方先按了'], [['改分类', false], ['撤销', false]]]);
}, { asks: [ask(1)] }).then(() => sheet(t, async (s) => {
  await s.land();
  s.server.asks = [];
  await s.asks.refresh();
  await flush();
  assert.deepEqual([s.said(), s.q('.ai-card').length], [['这笔已经决定过了', ''], 0]);
}, { asks: [ask(1)] })));

// ---------------- 要撤销吗 ----------------
const cancelled = { asks: [ask(1, { ask: 'undo', reason: 'cancelled' })], rows: [row(1)], local: [row(1)] };
test('要撤销吗：撤销 → 那条「没有记」，「放回去」等手机那份跟上才亮；放回去就是原来那笔', (t) => sheet(t, async (s) => {
  await s.land();
  assert.deepEqual([s.said(), s.btns()], [['要撤销吗？', 'TNG 说这笔取消了'], [['撤销', false], ['不用', false]]]);
  s.sync.hold = gate();
  await s.press('撤销');
  assert.deepEqual(s.server.sent, [['answer', { id: ID(1), ask: 'undo', yes: true, again: false }]]);
  assert.deepEqual([s.said(), s.bar(), s.live()], [['撤销了', '按错了可以放回去'], ['RM 1,200.00 没有记', ['放回去', true]], [ID(1)]]);
  s.tick(270);
  assert.equal(s.bot().classList.contains('is-blink'), false, '只眨一下');
  s.sync.hold.open();
  await flush();
  assert.deepEqual([s.bar(), s.live()], [['RM 1,200.00 没有记', ['放回去', false]], []]);
  await s.press('放回去');
  assert.deepEqual([s.said(), s.live(), s.server.sent.length], [['记好了', '分类不对可以改'], [ID(1)], 1]);
}, structuredClone(cancelled)));

test('要撤销吗：不用 → 好，不撤销，账还在、可以改分类；那笔不见了 → 这笔已经删除了', (t) => sheet(t, async (s) => {
  await s.land();
  await s.press('不用');
  assert.deepEqual([s.said(), s.btns(), s.live()], [['好，不撤销', '分类不对可以改'], [['改分类', false], ['撤销', false]], [ID(1)]]);
  assert.equal(s.bot().classList.contains('is-blink'), true);
  assert.deepEqual(takeFloats(), [], '本来就在账上：首页不飘');
  await s.store.deleteTransaction(ID(1)); // 从别的地方删了
  await flush();
  assert.deepEqual(s.said(), ['撤销了', '按错了可以放回去']);
}, structuredClone(cancelled)).then(() => sheet(t, async (s) => {
  await s.land();
  s.server.answer = () => ({ state: 'gone', tx: null });
  await s.press('撤销');
  assert.deepEqual([s.said(), s.q('.ai-card').length], [['这笔已经删除了', ''], 0]);
}, structuredClone(cancelled))));

// ---------------- 记好的 ----------------
const tx1 = { open: 'tx', id: ID(1) };
test('点「已记」的通知：记好了、分类不对可以改；圆扣坐好以后笑一下、不跳', (t) => sheet(t, async (s) => {
  assert.deepEqual([s.said(), s.btns(), s.server.syncs, s.server.sent], [['记好了', '分类不对可以改'], [['改分类', false], ['撤销', false]], 0, []]);
  await s.land();
  assert.deepEqual([s.mood(), s.bot().classList.contains('is-happy')], ['smile', false]);
  assert.deepEqual(takeFloats(), [], '首页不会再飘一次');
}, { local: [row(1)], link: tx1 }));

test('改分类：格子是他自己的分类、现在这个亮着；选了就收起来、换好、圆扣跳一下；再按一次「改分类」也收', (t) => sheet(t, async (s) => {
  await s.land();
  await s.press('改分类');
  assert.deepEqual(s.q('.ai-cat').map((b) => b.getAttribute('data-cat')), s.store.categories('expense').map((c) => c.id));
  assert.deepEqual(s.q('.ai-cat').filter((b) => b.getAttribute('aria-pressed') === 'true').map(s.dom.textOf), ['购物']);
  assert.equal(s.q('.ai-btn')[0].getAttribute('aria-expanded'), 'true');
  await s.press('改分类');
  assert.deepEqual([s.q('.ai-cat').length, s.q('.ai-btn')[0].getAttribute('aria-expanded')], [0, 'false']);
  await s.press('改分类');
  await s.pull(); // 别的账同步进来：格子不会自己收掉
  await flush();
  assert.ok(s.q('.ai-cat').length > 0);
  const food = s.one('.ai-cat', '餐饮');
  food.focus();
  fire(food, 'click');
  assert.equal(s.dom.textOf(document.activeElement), '改分类', '按的那格不见了：焦点跟着走');
  await flush();
  assert.deepEqual([s.store.transactions()[0].category_id, s.q('.ai-cat').length, s.q('.home-row-name').map(s.dom.textOf)], ['food', 0, ['餐饮']]);
  assert.equal(s.bot().classList.contains('is-happy'), true);
  await s.press('改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.equal(s.q('.ai-cat').length, 0, '选同一个：只是收起来');
  const { recategorize } = s.store;
  const saves = [];
  s.store.recategorize = async (...a) => { saves.push(a); return null; }; // 同一下被同步改过
  await s.press('改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.equal(saves.length, 0, '选同一个：不用存');
  await s.press('改分类');
  s.click('.ai-cat', '交通');
  await flush();
  assert.deepEqual([saves.length, s.said()], [1, ['记好了', '没存成功，再试一次']]);
  s.store.recategorize = recategorize;
  await s.press('改分类');
  s.click('.ai-cat', '交通');
  await flush();
  assert.deepEqual(s.said(), ['记好了', '分类不对可以改'], '存好了：那句收掉');
}, { local: [row(1)], rows: [row(2, { note: 'FAKE KOPI' })], link: tx1 }));

test('撤销、放回去：在手机上做，马上就好；存不进就说一声，画面不动、日志没有内容', (t) => sheet(t, async (s) => {
  await s.land();
  await s.press('改分类');
  await s.press('撤销');
  assert.deepEqual([s.said(), s.bar(), s.live()], [['撤销了', '按错了可以放回去'], ['RM 1,200.00 没有记', ['放回去', false]], []]);
  await s.press('放回去');
  assert.deepEqual([s.said()[0], s.live(), s.q('.ai-cat').length, takeFloats()], ['记好了', [ID(1)], 0, [ID(1)]]);
  s.store.deleteTransaction = async () => { throw new TypeError('FAKE ELEKTRIK'); };
  await s.press('撤销');
  assert.deepEqual([s.said(), s.btns()], [['记好了', '没存成功，再试一次'], [['改分类', false], ['撤销', false]]]);
  assert.deepEqual(s.logs, ['[pay-sheet] 没存成：TypeError']);
}, { local: [row(1)], link: tx1 }));

test('点卡片：打开现在的编辑画面；在那里改了金额，回来卡片跟着变；在那里删了，这里写撤销了', (t) => sheet(t, async (s) => {
  await s.land();
  s.click('button.ai-card-head');
  await flush();
  assert.deepEqual(s.q('.modal-sheet-title').map(s.dom.textOf), ['自动记账', '编辑']);
  s.click('.modal-sheet-action', '取消');
  await flush();
  const { id, kind, category_id: categoryId, occurred_on: occurredOn, note } = s.store.transactions()[0];
  await s.store.saveTransaction({ id, kind, categoryId, occurredOn, note, amountMinor: 5000 });
  await flush();
  assert.deepEqual(s.q('.home-row-amount').map(s.dom.textOf), ['−RM 50.00']);
  await s.press('改分类');
  await s.store.saveTransaction({ id, kind: 'income', categoryId: s.store.categories('income')[0].id, occurredOn, note, amountMinor: 5000 });
  await flush();
  assert.equal(s.q('.ai-cat').length, 0, '改成收入了：支出的格子收起来');
  await s.store.deleteTransaction(id);
  await flush();
  assert.deepEqual([s.said()[0], s.bar()[0]], ['撤销了', 'RM 50.00 没有记']);
}, { local: [row(1)], link: tx1 }));


// ---------------- 油站先扣 RM 200（v5.5） ----------------
const shell = (n, o = {}) => row(n, { amount_minor: 20000, category_id: 'transport', note: 'FAKE SHELL · FAKEBANK · 柔佛州 FAKETOWN', via: 'applepay', ...o });
const ASKING = ['加好油了吗？', '油站先扣了 RM 200.00，填实际的就好'];
const TWO = [['填实际金额', false], ['就是 RM 200.00', false]];
const FIXED = ['改好了', '不对可以再改'];
const AGAIN = [['改分类', false], ['再改金额', false]];
const input = (s) => s.q('.pay-fill input')[0];
const hint = (s) => s.q('.pay-hint').map(s.dom.textOf).join('');
const saveBtn = (s) => s.q('.pay-save').map((b) => [s.dom.textOf(b), b.disabled])[0];
const amounts = (s) => s.store.transactions().map((r) => r.amount_minor);
/** 打开金额那一格、打字。 */
const typeIn = async (s, text) => { if (!input(s)) await s.press('填实际金额'); s.type(input(s), text); };
const fillOne = { local: [shell(1)], link: { open: 'tx', id: ID(1) } };

test('油站先扣的：点通知进来就问「加好油了吗？」，两颗钮（填实际金额是黑的）；圆扣坐好歪头；首页那条点进来也一样；卡片照样点得开', async (t) => {
  for (const link of [fillOne.link, null]) {
    await sheet(t, async (s) => {
      if (!link) s.go(null);
      await flush();
      assert.deepEqual([s.said(), s.btns(), s.server.syncs, s.server.sent], [ASKING, TWO, 0, []]);
      assert.deepEqual(s.q('.pay-small .nb').map(s.dom.textOf), ['RM 200.00'], '字很大要换行：不从 RM 后面断开');
      assert.deepEqual([s.q('.ai-btn').map((b) => b.classList.contains('is-main')), s.q('.ai-two')[0].classList.contains('is-fuel')], [[true, false], true]);
      assert.deepEqual([s.q('button.ai-card-head').length, s.q('.home-row-amount').map(s.dom.textOf), s.rest()], [1, ['−RM 200.00'], []]);
      await s.land();
      assert.deepEqual([s.bot().classList.contains('is-ask'), s.mood()], [true, null]);
    }, { local: [shell(1)], link, open: !!link });
  }
});

test('同步才拿到的那笔、问「要记吗」按了要记的那笔，也接着问加好油了没有', async (t) => {
  await sheet(t, async (s) => assert.deepEqual([s.said(), s.btns()], [ASKING, TWO]), { rows: [shell(1)], link: fillOne.link });
  await sheet(t, async (s) => {
    s.server.answer = () => { s.server.asks = []; s.server.rows = [shell(1)]; return { state: 'yes', tx: txOf(shell(1)) }; };
    await s.press('要记');
    assert.deepEqual([s.said(), s.btns()], [ASKING, TWO]);
  }, { asks: [ask(1, { amount_minor: 20000, src: 'applepay', reason: 'similar' })] });
});

test('油站那笔问「要撤销吗」，按了撤销、手机还没跟上：写撤销了，不会又问加好油了没有', (t) => sheet(t, async (s) => {
  await s.land();
  assert.equal(s.said()[0], '要撤销吗？');
  s.sync.hold = gate();
  await s.press('撤销');
  assert.deepEqual([s.said()[0], s.live(), s.bot().classList.contains('is-ask')], ['撤销了', [ID(1)], false]);
  s.sync.hold.open();
  await flush();
  assert.deepEqual([s.said()[0], s.live()], ['撤销了', []]);
}, { local: [shell(1)], rows: [shell(1)], asks: [ask(1, { ask: 'undo', reason: 'cancelled', amount_minor: 20000, src: 'applepay' })] }));

test('按「填实际金额」：同一下就把光标放进去（iPhone 才会跳键盘），是有小数点的数字键盘；还没填，「存」按不下去', (t) => sheet(t, async (s) => {
  await s.land();
  s.click('button', '填实际金额'); // 不等：光标要在同一下
  const i = input(s);
  assert.equal(document.activeElement, i);
  assert.deepEqual(['type', 'inputmode', 'placeholder', 'autocomplete', 'autocorrect', 'spellcheck', 'enterkeyhint', 'aria-label'].map((k) => i.getAttribute(k)), ['text', 'decimal', '0.00', 'off', 'off', 'false', 'done', '实际金额（RM）']);
  assert.deepEqual([s.said(), saveBtn(s), hint(s), s.q('.ai-two').length], [ASKING, ['存', true], '', 0]);
  fire(i, 'keydown', { key: 'Enter' });
  assert.equal(hint(s), '', '空的按 Enter：什么都不说');
  s.type(i, '1');
  assert.deepEqual(saveBtn(s), ['存', false]);
  s.type(i, ' ');
  assert.deepEqual(saveBtn(s), ['存', true]);
  assert.equal(fire(s.q('.pay-save')[0], 'mousedown').defaultPrevented, true, '按「存」不抢走光标，键盘不会先收');
}, fillOne));

test('填好按一下就存：改好了、圆扣笑一下（不跳）；只有金额变，分类、日子、备注、Pocket 都不变；光标离开那格，键盘会收', (t) => sheet(t, async (s) => {
  await s.land();
  const [before] = s.store.transactions();
  await typeIn(s, '153.33');
  said();
  await s.press('存');
  assert.deepEqual([s.said(), s.btns(), s.q('.home-row-amount').map(s.dom.textOf)], [FIXED, AGAIN, ['−RM 153.33']]);
  assert.equal(said(), '', '焦点回到「改好了」那句就会念，不会先多念一次「加好油了吗？」');
  assert.equal(s.q('.ai-two')[0].classList.contains('is-fuel'), true, '字很大放不下：跟前面那两颗钮一样上下排');
  const { amount_minor, updated_at, dirty, ...rest } = s.store.transactions()[0];
  const { amount_minor: a0, updated_at: u0, dirty: d0, ...was } = before;
  assert.deepEqual([rest, amount_minor, dirty, a0, d0 ?? 0], [was, 15333, 1, 20000, 0]);
  assert.equal(was.pocket_id, P1);
  assert.ok(updated_at > u0);
  assert.deepEqual([s.mood(), s.bot().classList.contains('is-happy'), s.bot().classList.contains('is-ask')], ['smile', false, false]);
  assert.deepEqual([document.activeElement, s.q('.pay-fill').length, s.fuel.list(), s.server.sent, s.logs], [s.q('.pay-q')[0], 0, [], [], []]);
  await s.press('改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.deepEqual([s.said(), s.btns(), s.store.transactions()[0].category_id, s.store.transactions()[0].amount_minor], [FIXED, AGAIN, 'food', 15333], '改了分类，那颗钮不会变回「撤销」');
  assert.equal(s.bot().classList.contains('is-happy'), true);
}, { ...fillOne, local: [shell(1, { pocket_id: P1 })] }));

/** 填好 153.33，停在「改好了」。 */
const filled = async (s) => { await s.land(); await typeIn(s, '153.33'); await s.press('存'); assert.deepEqual([s.said(), s.btns()], [FIXED, AGAIN]); await s.land(); };

test('按「再改金额」：回到打字那格，先放好刚才填的数字、同一下就有光标；改了再存也是只有金额变，圆扣再笑一下', (t) => sheet(t, async (s) => {
  await filled(s);
  const [before] = s.store.transactions();
  s.click('button', '再改金额'); // 不等：光标要在同一下
  assert.deepEqual([document.activeElement, input(s).value, saveBtn(s), hint(s), s.said(), s.q('.ai-two').length], [input(s), '153.33', ['存', false], '', ASKING, 0]);
  assert.deepEqual([s.bot().classList.contains('is-ask'), s.mood()], [true, null], '跟第一次填的时候一样歪着头');
  s.type(input(s), '163.33'); // 比刚才填的多，但没有比先扣的多：不用再问
  s.tick(1000);
  said();
  await s.press('存');
  assert.equal(said(), '');
  const [{ amount_minor, updated_at, dirty, ...rest }] = s.store.transactions();
  const { amount_minor: a0, updated_at: u0, dirty: d0, ...was } = before;
  assert.deepEqual([rest, a0, amount_minor, updated_at > u0], [was, 15333, 16333, true]);
  assert.deepEqual([s.said(), s.btns(), s.q('.pay-fill').length, s.fuel.list(), document.activeElement], [FIXED, AGAIN, 0, [], s.q('.pay-q')[0]]);
  assert.deepEqual([s.bot().classList.contains('is-ask'), s.mood()], [false, 'smile']);
}, fillOne));

test('改分类没存成功，再按「再改金额」：那句不会留在打字那格，存好了也不会还写着', (t) => sheet(t, async (s) => {
  await filled(s);
  s.store.recategorize = async () => { throw new TypeError('FAKE SHELL'); };
  await s.press('改分类');
  s.click('.ai-cat', '餐饮');
  await flush();
  assert.deepEqual([s.said(), s.btns()], [['改好了', '没存成功，再试一次'], AGAIN]);
  await s.press('再改金额');
  assert.deepEqual(s.said(), ASKING);
  await s.press('存');
  assert.deepEqual(s.said(), FIXED);
}, fillOne));

test('按了「再改金额」没改就按存：不存、回到改好了；一千以上的数字不带逗号，照样存得进', async (t) => {
  await sheet(t, async (s) => {
    await filled(s);
    s.store.setAmount = async () => { throw new Error('不该存'); };
    await s.press('再改金额');
    await s.press('存');
    assert.deepEqual([s.said(), s.btns(), amounts(s), s.logs, s.mood(), s.bot().classList.contains('is-ask')], [FIXED, AGAIN, [15333], [], 'smile', false]);
  }, fillOne);
  await sheet(t, async (s) => {
    await s.land();
    await typeIn(s, '1533.3');
    await s.press('存');
    s.tick(501);
    await s.press('没错，存');
    await s.press('再改金额');
    assert.deepEqual([input(s).value, saveBtn(s), hint(s)], ['1533.30', ['存', false], ''], '上一次问的那句不会留着');
    s.type(input(s), '1533.4');
    await s.press('存');
    assert.deepEqual([hint(s), amounts(s)], ['比先扣的还多，没打错吗？', [153330]], '还是比先扣的多：一样先问');
    s.type(input(s), '153.33');
    await s.press('存');
    assert.deepEqual([s.said(), amounts(s)], [FIXED, [15333]]);
  }, fillOne);
});

test('再改成 200：存好了，不会又问「加好油了吗？」，首页也不再提醒；存不进就说一声、数字还在，再按就好', async (t) => {
  await sheet(t, async (s) => {
    await filled(s);
    const seen = [];
    s.fuel.subscribe((l) => seen.push(l.length));
    await s.press('再改金额');
    s.type(input(s), '200');
    await s.press('存');
    assert.deepEqual([s.said(), s.btns(), amounts(s), s.fuel.list(), seen, await s.store.getMeta('fuelOk')], [FIXED, AGAIN, [20000], [], [], [ID(1)]]);
  }, fillOne);
  for (const what of ['setAmount', 'setMeta']) {
    await sheet(t, async (s) => {
      await filled(s);
      const keep = s.store[what];
      s.store[what] = async () => { throw new TypeError('FAKE SHELL'); };
      await s.press('再改金额');
      s.type(input(s), '200');
      await s.press('存');
      assert.deepEqual([hint(s), input(s).value, s.said(), amounts(s), s.logs], ['没存成功，再试一次', '200', ASKING, [15333], ['[pay-sheet] 没存成：TypeError']], what);
      s.store[what] = keep;
      await s.press('存');
      assert.deepEqual([s.said(), amounts(s), s.fuel.list()], [FIXED, [20000], []], what);
    }, fillOne);
  }
});

test('按了「再改金额」没打字，别的手机改了金额：按存不会把旧的数字盖回去；改回 200 的重新问', async (t) => {
  for (const [amount_minor, words, btns] of [[9900, FIXED, AGAIN], [20000, ASKING, TWO]]) {
    await sheet(t, async (s) => {
      await filled(s);
      await s.press('再改金额');
      s.server.rows = [shell(1, { amount_minor, updated_at: '2026-12-24T12:30:00.000Z' })];
      await s.pull();
      await flush();
      assert.deepEqual([input(s).value, amounts(s)], ['153.33', [amount_minor]]);
      await s.press('存');
      assert.deepEqual([s.said(), s.btns(), amounts(s), s.store.transactions()[0].dirty ?? 0, await s.store.getMeta('fuelOk') ?? null], [words, btns, [amount_minor], 0, null], String(amount_minor));
    }, fillOne);
  }
});

test('分类的格子开着就按「再改金额」：先收起来，存好回来不会还开着', (t) => sheet(t, async (s) => {
  await filled(s);
  await s.press('改分类');
  assert.equal(s.q('.ai-cats')[0].hidden, false);
  await s.press('再改金额');
  await s.press('存');
  assert.deepEqual([s.said(), s.q('.ai-cats')[0].hidden, s.one('button', '改分类').getAttribute('aria-expanded')], [FIXED, true, 'false']);
}, fillOne));

test('按了「再改金额」正在打字，别的手机先动了：改了金额 → 打的数字留着，照他打的存；删了 → 撤销了，放回来是改好了', async (t) => {
  const later = (o) => shell(1, { amount_minor: 15333, updated_at: '2026-12-24T12:30:00.000Z', ...o });
  await sheet(t, async (s) => {
    await filled(s);
    await s.press('再改金额');
    s.type(input(s), '143.33');
    s.server.rows = [later({ amount_minor: 9900 })];
    await s.pull();
    await flush();
    assert.deepEqual([s.said(), input(s).value, document.activeElement, amounts(s)], [ASKING, '143.33', input(s), [9900]]);
    await s.press('存');
    assert.deepEqual([s.said(), amounts(s)], [FIXED, [14333]]);
  }, fillOne);
  await sheet(t, async (s) => {
    await filled(s);
    await s.press('再改金额');
    s.server.rows = [later({ deleted: true })];
    await s.pull();
    await flush();
    assert.deepEqual([s.said()[0], s.q('.pay-fill').length, s.bot().classList.contains('is-ask')], ['撤销了', 0, false]);
    await s.press('放回去');
    assert.deepEqual([s.said(), s.btns(), s.q('.pay-fill').length], [FIXED, AGAIN, 0]);
  }, fillOne);
});

test('刚好填 200：等于「就是 RM 200.00」；按 Enter 也会存，选字还没选好的 Enter 不算', async (t) => {
  await sheet(t, async (s) => {
    await s.land();
    await typeIn(s, '200');
    await s.press('存');
    assert.deepEqual([s.said(), amounts(s), s.fuel.list(), await s.store.getMeta('fuelOk')], [['记好了', '分类不对可以改'], [20000], [], [ID(1)]]);
  }, fillOne);
  await sheet(t, async (s) => {
    await s.land();
    await typeIn(s, '43.1');
    fire(input(s), 'keydown', { key: 'Enter', isComposing: true });
    fire(input(s), 'keydown', { key: 'Enter', keyCode: 229 });
    fire(input(s), 'keydown', { key: '1' });
    await flush();
    assert.deepEqual(amounts(s), [20000]);
    const enter = fire(input(s), 'keydown', { key: 'Enter' });
    await flush();
    assert.deepEqual([amounts(s), enter.defaultPrevented], [[4310], true]);
  }, fillOne);
});

test('比 200 大：先问一句、还没存，圆扣歪头；再按一次才存（手抖连按两下不算）。改了数字就重新来：还是比 200 大再问一次，小的直接存', async (t) => {
  await sheet(t, async (s) => {
    await s.land();
    await typeIn(s, '15333');
    said();
    await s.press('存');
    assert.deepEqual([hint(s), saveBtn(s), amounts(s), s.said()], ['比先扣的还多，没打错吗？', ['没错，存', false], [20000], ASKING]);
    assert.equal(said(), '比先扣的还多，没打错吗？');
    assert.equal(document.activeElement, input(s), '键盘还在');
    s.type(input(s), '1533.3');
    assert.deepEqual([hint(s), saveBtn(s)], ['', ['存', false]]);
    await s.press('存');
    assert.deepEqual([hint(s), amounts(s)], ['比先扣的还多，没打错吗？', [20000]]);
    for (const ms of [120, 500]) { // 500 是从上一下算起
      s.tick(ms);
      await s.press('没错，存');
      assert.deepEqual([hint(s), saveBtn(s), amounts(s)], ['比先扣的还多，没打错吗？', ['没错，存', false], [20000]], String(ms));
    }
    s.tick(501);
    await s.press('没错，存');
    assert.deepEqual([s.said()[0], amounts(s)], ['改好了', [153330]]);
  }, fillOne);
  await sheet(t, async (s) => {
    await s.land();
    await typeIn(s, '200.01');
    await s.press('存');
    assert.equal(hint(s), '比先扣的还多，没打错吗？');
    s.type(input(s), '20.01');
    await s.press('存');
    assert.deepEqual(amounts(s), [2001]);
  }, fillOne);
});

test('打的不是金额：说格式不对、不存、键盘还在；再打字那句就收掉', (t) => sheet(t, async (s) => {
  await s.land();
  for (const bad of ['0', '1.234', '1.2.3', 'abc', '99999999999']) {
    await typeIn(s, bad);
    said();
    await s.press('存');
    assert.deepEqual([hint(s), said(), amounts(s), saveBtn(s)], ['金额格式不对', '金额格式不对', [20000], ['存', false]], bad);
    assert.equal(document.activeElement, input(s));
    s.type(input(s), '1');
    assert.equal(hint(s), '');
  }
}, fillOne));

test('按「就是 RM 200.00」：记好了、不再提醒、金额不动；存不进就说一声，两颗钮还在', async (t) => {
  await sheet(t, async (s) => {
    await s.land();
    s.one('button', '就是 RM 200.00').focus();
    await s.press('就是 RM 200.00');
    assert.deepEqual([s.said(), s.btns(), amounts(s), s.fuel.list(), s.mood()], [['记好了', '分类不对可以改'], [['改分类', false], ['撤销', false]], [20000], [], 'smile']);
    assert.deepEqual([document.activeElement, s.store.transactions()[0].dirty ?? 0, takeFloats()], [s.q('.pay-q')[0], 0, []]);
    s.view.close();
    await s.land();
    s.go(fillOne.link);
    await flush();
    assert.deepEqual(s.said(), ['记好了', '分类不对可以改'], '再点同一则通知也不问了');
  }, fillOne);
  await sheet(t, async (s) => {
    await s.land();
    const { setMeta } = s.store;
    s.store.setMeta = async () => { throw new TypeError('FAKE SHELL'); };
    await s.press('就是 RM 200.00');
    assert.deepEqual([s.said(), s.btns(), s.logs], [['加好油了吗？', '没存成功，再试一次'], TWO, ['[pay-sheet] 没存成：TypeError']]);
    s.store.setMeta = setMeta;
    await s.press('就是 RM 200.00');
    assert.deepEqual(s.said(), ['记好了', '分类不对可以改'], '存成了，不会还写着没存成');
  }, fillOne);
});

test('问过「要撤销吗」按了不用，接着按「就是 RM 200.00」：写记好了，不会还写着「好，不撤销」', (t) => sheet(t, async (s) => {
  await s.land();
  await s.press('不用');
  assert.deepEqual([s.said()[0], s.btns()], ['好，不撤销', TWO]);
  await s.press('就是 RM 200.00');
  assert.deepEqual(s.said(), ['记好了', '分类不对可以改']);
}, { local: [shell(1)], rows: [shell(1)], asks: [ask(1, { ask: 'undo', reason: 'cancelled', amount_minor: 20000, src: 'applepay' })] }));

test('没存成功：说一声、打的数字还在，再按就好；连按两下只存一次', (t) => sheet(t, async (s) => {
  await s.land();
  const { setAmount } = s.store;
  s.store.setAmount = async () => { throw new TypeError('FAKE SHELL'); };
  await typeIn(s, '153.33');
  await s.press('存');
  assert.deepEqual([hint(s), input(s).value, saveBtn(s), s.said(), s.logs], ['没存成功，再试一次', '153.33', ['存', false], ASKING, ['[pay-sheet] 没存成：TypeError']]);
  let saves = 0;
  s.store.setAmount = (...a) => { saves += 1; return setAmount(...a); };
  const b = s.q('.pay-save')[0];
  fire(b, 'click');
  fire(b, 'click');
  await flush();
  assert.deepEqual([saves, s.said(), amounts(s), s.logs.length], [1, FIXED, [15333], 1]);
}, fillOne));

test('没存成功，改成填 200：写记好了，不写改好了', (t) => sheet(t, async (s) => {
  await s.land();
  s.store.setAmount = async () => { throw new TypeError('FAKE SHELL'); };
  await typeIn(s, '153.33');
  await s.press('存');
  s.type(input(s), '200');
  await s.press('存');
  assert.deepEqual([s.said()[0], amounts(s)], ['记好了', [20000]]);
}, fillOne));

test('正在打字，别的手机先改了：改了分类 → 格子和数字都留着，存得进；改了金额 → 收起来写记好了；删了 → 撤销了', async (t) => {
  const later = (o) => shell(1, { updated_at: '2026-12-24T12:30:00.000Z', ...o });
  await sheet(t, async (s) => {
    await s.land();
    await typeIn(s, '153.33');
    s.server.rows = [later({ category_id: 'food' })];
    await s.pull();
    await flush();
    assert.deepEqual([s.said(), input(s).value, document.activeElement], [ASKING, '153.33', input(s)]);
    await s.press('存');
    assert.deepEqual([s.said()[0], s.store.transactions().map((r) => [r.amount_minor, r.category_id])], ['改好了', [[15333, 'food']]]);
  }, fillOne);
  await sheet(t, async (s) => {
    await s.land();
    await typeIn(s, '99');
    s.server.rows = [later({ amount_minor: 15333 })];
    await s.pull();
    await flush();
    assert.deepEqual([s.said(), s.btns(), s.q('.pay-fill').length, s.bot().classList.contains('is-ask')], [['记好了', '分类不对可以改'], [['改分类', false], ['撤销', false]], 0, false]);
  }, fillOne);
  await sheet(t, async (s) => {
    await s.land();
    await typeIn(s, '99');
    s.server.rows = [later({ deleted: true })];
    await s.pull();
    await flush();
    assert.deepEqual([s.said()[0], s.q('.pay-fill').length], ['撤销了', 0]);
    await s.press('放回去');
    assert.deepEqual([s.said(), s.btns(), s.q('.pay-fill').length], [ASKING, TWO, 0], '放回来：重新问，不会停在打字');
  }, fillOne);
});

test('点卡片进去改了金额：回来是记好了，头回正；再点旧的通知也不再提', (t) => sheet(t, async (s) => {
  await s.land();
  s.click('button.ai-card-head');
  await flush();
  s.type(s.q('.entry-amount-input')[0], '153.33');
  s.click('.modal-sheet-action', '储存');
  await flush();
  assert.deepEqual([s.said(), s.btns(), s.bot().classList.contains('is-ask')], [['记好了', '分类不对可以改'], [['改分类', false], ['撤销', false]], false]);
}, fillOne));

test('还有几笔：问句先、油站那笔后，点「还有 1 笔 ›」就换过去；正在打字时不写这行', async (t) => {
  await sheet(t, async (s) => {
    await s.land();
    assert.deepEqual([s.said()[0], s.rest()], ['这笔要记吗？', [['P', '还有 1 笔']]]);
    await s.press('不用');
    await s.press('还有 1 笔 ›');
    assert.deepEqual([s.said(), s.rest(), s.server.syncs, s.bot().classList.contains('is-ask')], [ASKING, [], 0, true]);
  }, { local: [shell(1)], asks: [ask(2)] });
  await sheet(t, async (s) => {
    await s.land();
    assert.deepEqual(s.rest(), [['BUTTON', '还有 2 笔 ›']]);
    await s.press('填实际金额');
    assert.deepEqual(s.rest(), []);
    s.type(input(s), '50');
    await s.press('存');
    assert.deepEqual(s.rest(), [['BUTTON', '还有 2 笔 ›']]);
    await s.press('还有 2 笔 ›');
    assert.equal(s.said()[0], '这笔要记吗？');
    await s.press('不用');
    await s.press('还有 1 笔 ›');
    assert.deepEqual([s.said()[0], s.q('.pay-fill').length, s.rest()], ['加好油了吗？', 0, []]);
    await s.press('填实际金额');
    assert.equal(input(s).value, '', '上一笔打的不会留着');
  }, { local: [shell(1), shell(3)], asks: [ask(2)], link: fillOne.link });
});

test('键盘：触控手机先垫一个估计的高度（格子不会落在键盘下面被整页往上推），量到真的、或 0.7 秒都没有就拿掉；用鼠标的不垫', async (t) => {
  const guess = (s) => s.q('.modal-sheet')[0].style.getPropertyValue('--keyboard-guess');
  await sheet(t, async (s) => {
    await s.land();
    await s.press('填实际金额');
    assert.equal(guess(s), '');
  }, fillOne);
  await sheet(t, async (s) => {
    await s.land();
    globalThis.matchMedia = (q) => ({ matches: q === '(pointer: coarse)' });
    const { style } = s.q('.modal-sheet-body')[0];
    const log = [];
    Object.defineProperty(style, 'transition', { configurable: true, set: (v) => log.push([v, guess(s), document.activeElement === input(s)]) });
    s.click('button', '填实际金额');
    assert.deepEqual(log, [['none', '', false], ['', '338px', true]], '垫高、放光标时没有动画，之后才还给它（键盘收起要慢慢降）');
    assert.equal(guess(s), '338px', '844 的四成');
    s.tick(699);
    assert.equal(guess(s), '338px');
    s.tick(1);
    assert.equal(guess(s), '');
  }, fillOne);
});

test('键盘：放光标的那一刻，面板已经在最后的位置（滑动还没开始，前一段也停了），iPhone 才不会以为格子在键盘下面；也不准捲整页。放好才滑上去', (t) => sheet(t, async (s) => {
  const make = document.createElement;
  const log = [];
  document.createElement = (tag) => {
    const el = make(tag);
    const { focus } = el;
    if (tag === 'input') el.focus = (o) => { log.push([o, moving()]); focus.call(el); };
    return el;
  };
  s.go(fillOne.link);
  await flush();
  await s.land();
  const [panel] = s.q('.modal-sheet');
  const moving = () => panel.getAnimations().map((x) => x.frames);
  Object.defineProperty(panel, 'offsetHeight', { get: () => (s.q('.pay-fill').length ? 700 : 402) });
  panel.animate([], { id: 'pay' }); // 前一段还在滑
  s.click('button', '填实际金额');
  assert.deepEqual([log, moving()], [[[{ preventScroll: true }, []]], [[{ transform: 'translateY(298px)' }, { transform: 'none' }]]]);
}, { local: [shell(1)], open: false }));

test('读屏：到了金额那格，会接着念「比先扣的还多…」那句', (t) => sheet(t, async (s) => {
  await s.land();
  await typeIn(s, '1533');
  await s.press('存');
  assert.deepEqual([s.q('.pay-hint')[0].getAttribute('id'), hint(s)], [input(s).getAttribute('aria-describedby'), '比先扣的还多，没打错吗？']);
  assert.ok(input(s).getAttribute('aria-describedby'));
}, fillOne));

test('键盘出来、收起：打字那格捲到看得到；没在打字不捲；面板关了就不再听', (t) => sheet(t, async (s) => {
  const fns = new Set();
  window.visualViewport = { height: 844, offsetTop: 0, addEventListener: (k, f) => { if (k === 'resize') fns.add(f); }, removeEventListener: (k, f) => fns.delete(f) };
  s.go(fillOne.link);
  await flush();
  await s.land();
  const [scroll] = s.q('.pay-scroll');
  Object.defineProperty(scroll, 'scrollHeight', { get: () => 480 });
  const resize = (h) => { window.visualViewport.height = h; for (const f of [...fns]) f(); };
  resize(500);
  assert.equal(scroll.scrollTop ?? 0, 0);
  resize(844);
  globalThis.matchMedia = (q) => ({ matches: q === '(pointer: coarse)' });
  await s.press('填实际金额');
  assert.equal(scroll.scrollTop, 480);
  scroll.scrollTop = 0;
  const { style } = s.q('.modal-sheet')[0];
  resize(844);
  assert.equal(style.getPropertyValue('--keyboard-guess'), '338px', '键盘还没出来');
  resize(520);
  assert.deepEqual([scroll.scrollTop, style.getPropertyValue('--keyboard'), style.getPropertyValue('--keyboard-guess')], [480, '324px', '']);
  s.click('.modal-sheet-action', '完成');
  assert.equal(fns.size, 0);
}, { local: [shell(1)], open: false }));

test('样式：金额那格一行、放不下「存」就换行；字至少 16（不然 iPhone 会放大整页）；键盘上面留 16；两颗钮在最窄的手机还是并排', () => {
  const b = (sel) => { assert.equal(css.split(`\n${sel} {`).length, 2, sel); return blockAfter(css, `\n${sel} {`).replace(/\s+/g, ' ').trim(); };
  assert.match(b('.pay-fill'), /display: flex; flex-wrap: wrap; gap: 8px;/);
  assert.match(b('.pay-amt input'), /font-size: max\(16px, min\(/);
  assert.match(b('.modal-sheet.is-pay .modal-sheet-body'), /padding-bottom: max\(0px, calc\(max\(var\(--keyboard, 0px\), var\(--keyboard-guess, 0px\)\) - 35px\)\);/, '.pay-scroll 下面自己有 51');
  assert.match(b('.ai-two.is-fuel'), /grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, 7\.2rem\), 1fr\)\);/);
  assert.match(css, /\n {2}\.pay-amt \{ box-shadow: inset 0 0 0 1px var\(--ink-2\); \}/, '增加对比度：一圈实线');
  assert.match(b('.pay-small .nb'), /white-space: nowrap;/);
  // 字最大（53）＋最窄（320）：两颗钮一行放得下，那句提醒、金额、「没错，存」都在键盘上面
  assert.match(b('.modal-sheet.is-pay .ai-btn'), /font-size: min\(0\.8824rem, 34px\);/);
  assert.match(b('.pay-hint'), /font: 600 min\(0\.8824rem, 24px\)\/1\.4 var\(--font-family\);/);
  assert.match(css, /\n@media \(max-height: 700px\) \{\n {2}\.pay-scroll:has\(\.pay-fill\) \.pay-q \{ display: none; \}\n\}/, '矮的手机打字时：那两句话先收起来，不要切一半');
});
// ---------------- 找那一笔 ----------------
test('手机还没拿到那笔：正在找这一笔 → 同步完就有；真的没有 → 这笔已经删除了', async (t) => {
  await sheet(t, async (s) => {
    s.sync.hold = gate();
    s.go(tx1);
    await flush();
    assert.deepEqual([s.said(), s.mood(), s.q('.is-wait').length], [['正在找这一笔', ''], 'think', 1]);
    s.sync.hold.open();
    await flush();
    assert.deepEqual([s.said(), s.btns(), s.q('.is-wait').length], [['记好了', '分类不对可以改'], [['改分类', false], ['撤销', false]], 0]);
  }, { rows: [row(1)], open: false });
  await sheet(t, async (s) => {
    assert.deepEqual([s.said(), s.q('.ai-card').length, s.q('.ai-undone').length], [['这笔已经删除了', ''], 0, 0]);
  }, { rows: [row(1, { deleted: true })], link: tx1 });
});

test('没网络、同步没成功：不说删了；后来自己同步到了就换成记好了', async (t) => {
  await sheet(t, async (s) => {
    s.server.online = false;
    s.go(tx1);
    await flush();
    assert.deepEqual([s.said(), s.server.syncs], [['现在没有网络', '有网络了再点一次'], 0]);
    s.server.online = true;
    s.go(tx1);
    await flush();
    assert.deepEqual([s.said()[0], depth()], ['记好了', 1], '连上再点一次就找到');
  }, { rows: [row(1)], open: false });
  await sheet(t, async (s) => {
    s.sync.result = 'fail';
    s.go(tx1);
    await flush();
    assert.deepEqual(s.said(), ['还没找到这一笔', '等一下再点一次']);
    await s.pull();
    await flush();
    assert.deepEqual(s.said(), ['记好了', '分类不对可以改']);
  }, { rows: [row(1)], open: false });
});

test('点「要记吗」的通知：清单还没有那笔就先拿清单；拿不到不会说决定过了；问撤销的，账在手机上也要问，不会先写记好了', async (t) => {
  const link = { open: 'ask', id: ID(1) };
  const late = (list, rows, local, fn) => sheet(t, async (s) => { s.server.asks = list; await fn(s); }, { rows, local, open: false });
  await late([ask(2), ask(1)], [], [], async (s) => {
    s.go(link);
    await flush();
    assert.deepEqual([s.said()[0], s.rest()], ['这笔要记吗？', [['P', '还有 1 笔']]]);
  });
  await late([ask(1, { ask: 'undo', reason: 'topup_failed' })], [row(1)], [row(1)], async (s) => {
    s.server.asks = [ask(2)];
    await s.asks.refresh(); // 手机上现在只有 2 号
    s.server.asks = [ask(1, { ask: 'undo', reason: 'topup_failed' }), ask(2)];
    s.server.hold = gate();
    s.go(link);
    await flush();
    assert.deepEqual([s.said()[0], s.rest()], ['正在找这一笔', []]);
    s.server.hold.open();
    await flush();
    assert.deepEqual(s.said(), ['要撤销吗？', 'TNG 说这笔充值没成功']);
  });
  await late([ask(1)], [], [], async (s) => {
    s.server.listFails = true;
    s.go(link);
    await flush();
    assert.deepEqual(s.said(), ['还没找到这一笔', '等一下再点一次']);
    s.server.listFails = false;
    await s.asks.refresh();
    await flush();
    assert.equal(s.said()[0], '这笔要记吗？', '后来拿到了就问');
  });
  await late([], [], [], async (s) => {
    s.go(link);
    await flush();
    assert.deepEqual(s.said(), ['这笔已经决定过了', '']);
  });
  await late([], [row(1)], [], async (s) => {
    s.go(link);
    await flush();
    assert.deepEqual(s.said(), ['记好了', '分类不对可以改']);
  });
});

// ---------------- 好几笔 ----------------
test('好几笔：一次一笔、新的先；还没按写「还有 2 笔」，按完变成按钮，点了换下一笔；最后一笔没有这行', (t) => sheet(t, async (s) => {
  await s.land();
  assert.deepEqual([s.rest(), s.q('.home-row-amount').map(s.dom.textOf)], [[['P', '还有 2 笔']], ['−RM 30.00']]);
  await s.press('不用');
  assert.deepEqual(s.rest(), [['BUTTON', '还有 2 笔 ›']]);
  await s.press('还有 2 笔 ›');
  assert.deepEqual([s.said()[0], s.rest(), s.q('.home-row-amount').map(s.dom.textOf), s.q('.ai-cat').length], ['这笔要记吗？', [['P', '还有 1 笔']], ['−RM 20.00'], 0]);
  assert.equal(s.bot().classList.contains('is-ask'), true);
  await s.press('要记');
  await s.press('还有 1 笔 ›');
  assert.deepEqual([s.said()[0], s.rest()], ['这笔要记吗？', []]);
  s.server.asks = [ask(4), ...s.server.asks];
  await s.asks.refresh();
  await flush();
  assert.deepEqual([s.rest(), s.q('.home-row-amount').map(s.dom.textOf)], [[['P', '还有 1 笔']], ['−RM 10.00']], '新来的：这一笔不会被换掉');
}, { asks: [ask(3, { amount_minor: 3000 }), ask(2, { amount_minor: 2000 }), ask(1, { amount_minor: 1000 })] }));

test('从通知点进来的那笔排第一；面板开着再点一则：同一个面板换过去，不会叠两层；在等的那个回来也不会把画面换掉', (t) => sheet(t, async (s) => {
  await s.land();
  assert.deepEqual([s.q('.home-row-amount').map(s.dom.textOf), s.rest()], [['−RM 10.00'], [['P', '还有 1 笔']]]);
  s.server.hold = gate();
  await s.press('要记');
  s.go({ open: 'ask', id: ID(2) });
  s.go({ open: 'ask', id: ID(2) });
  await flush();
  assert.deepEqual([depth(), s.q('.modal-sheet').length, s.said()[0], s.q('.home-row-amount').map(s.dom.textOf), s.btns()], [1, 1, '这笔要记吗？', ['−RM 20.00'], [['要记', false], ['不用', false]]]);
  s.server.hold.open();
  await flush();
  assert.deepEqual([s.said()[0], s.q('.home-row-amount').map(s.dom.textOf), s.rest(), s.live()], ['这笔要记吗？', ['−RM 20.00'], [], [ID(1)]]);
  s.go(tx1);
  await flush();
  assert.deepEqual([s.said()[0], s.bot().classList.contains('is-ask'), s.rest()], ['记好了', false, [['BUTTON', '还有 1 笔 ›']]], '换到记好的：头回正');
}, { asks: [ask(2, { amount_minor: 2000 }), ask(1, { amount_minor: 1000 })], link: { open: 'ask', id: ID(1) } }));

test('要撤销吗：不知道结果，小字只写「等一下再按一次」（不是记账，不说「不会记两次」）', (t) => sheet(t, async (s) => {
  await s.land();
  s.server.up = false;
  await s.press('不用');
  assert.deepEqual([s.said(), s.btns()], [['不知道有没有按成', '等一下再按一次'], [['撤销', false], ['不用', false]]]);
}, cancelled));

test('同一笔还在送、换走又换回来再按：不送第二次，也不说没按成；前一次的结果到了就照结果写', (t) => sheet(t, async (s) => {
  await s.land();
  s.server.hold = gate();
  await s.press('要记');
  s.go({ open: 'ask', id: ID(2) });
  s.go({ open: 'ask', id: ID(1) });
  await flush();
  await s.press('要记');
  assert.deepEqual([s.said(), s.server.sent.filter(([a]) => a === 'answer').length], [['不知道有没有按成', '等一下再按一次，不会记两次'], 1]);
  s.server.hold.open();
  await flush();
  assert.deepEqual([s.said(), s.live()], [['记好了', '分类不对可以改'], [ID(1)]]);
}, { asks: [ask(2), ask(1)], link: { open: 'ask', id: ID(1) } }));

test('按过了又点同一则通知：照现在的样子，不会重来', (t) => sheet(t, async (s) => {
  await s.land();
  await s.press('不用');
  s.server.sent.length = 0;
  s.go({ open: 'ask', id: ID(1) });
  await flush();
  assert.deepEqual([s.said()[0], s.server.sent.filter(([a]) => a === 'answer')], ['好，不记', []]);
}, { asks: [ask(1)] }));

test('还在找的时候又点了另一则：先找的那笔回来，不会把画面换掉（清单、同步两段都是）', (t) => sheet(t, async (s) => {
  s.server.asks = [ask(3), ask(2, { amount_minor: 2000 })];
  s.server.hold = gate();
  s.go({ open: 'ask', id: ID(3) });
  await flush();
  s.go(tx1);
  await flush();
  assert.equal(s.said()[0], '记好了');
  s.server.hold.open();
  await flush();
  assert.deepEqual([s.said()[0], s.q('.home-row-amount').map(s.dom.textOf)], ['记好了', ['−RM 1,200.00']]);
  s.sync.hold = gate();
  s.server.rows.push(row(4));
  s.go({ open: 'tx', id: ID(4) });
  await flush();
  s.go({ open: 'ask', id: ID(2) });
  await flush();
  s.sync.hold.open();
  await flush();
  assert.deepEqual([s.said()[0], s.q('.home-row-amount').map(s.dom.textOf)], ['这笔要记吗？', ['−RM 20.00']]);
}, { rows: [row(1)], local: [row(1)], open: false }));

test('看着记好的那笔时，TNG 说它取消了：算「还有 1 笔」，点了就问要不要撤销；别的地方先撤销了 → 等同步完才说删了，不会先写记好了', (t) => sheet(t, async (s) => {
  await s.land();
  s.server.asks = [ask(1, { ask: 'undo', reason: 'cancelled' })];
  await s.asks.refresh();
  await flush();
  assert.deepEqual([s.said()[0], s.rest()], ['记好了', [['BUTTON', '还有 1 笔 ›']]]);
  await s.press('还有 1 笔 ›');
  assert.deepEqual([s.said()[0], s.rest()], ['要撤销吗？', []]);
  s.view.close();
  await s.land();
  s.go(tx1);
  await flush();
  assert.equal(s.said()[0], '要撤销吗？', '点旧的「已记」通知也先问');
  s.server.answer({ id: ID(1), ask: 'undo', yes: true });
  s.sync.hold = gate();
  await s.asks.refresh();
  await flush();
  assert.deepEqual([s.said()[0], s.btns()], ['要撤销吗？', [['撤销', true], ['不用', true]]]);
  s.sync.hold.open();
  await flush();
  assert.equal(s.said()[0], '这笔已经删除了');
}, { rows: [row(1)], local: [row(1)], link: tx1 }));

test('没有在等的：不开空的面板', (t) => sheet(t, async (s) => {
  assert.equal(s.go(null), null);
  assert.deepEqual([depth(), s.calls], [0, []]);
}, { open: false }));

test('按了就关掉：回来以后照样同步、首页照样飘出来，不出错', (t) => sheet(t, async (s) => {
  await s.land();
  s.server.hold = gate();
  await s.press('要记');
  s.click('.modal-sheet-action', '完成');
  s.server.hold.open();
  await flush();
  await s.land();
  assert.deepEqual([s.live(), takeFloats(), s.logs, s.calls], [[ID(1)], [ID(1)], [], ['hide', 'show']]);
}, { asks: [ask(1)] }));

// ---------------- 先后顺序（Task 11 审核） ----------------
test('刚关掉、圆扣还在飞回首页，又打开：照样开得出来，同一颗掉头飞回面板，最后只有一颗', (t) => sheet(t, async (s) => {
  await s.land();
  s.view.close();
  assert.equal(s.q('.bot-fly').length, 1);
  s.go({ open: 'ask', id: ID(1) });
  await flush();
  assert.deepEqual([depth(), s.said()[0], s.q('.bot-fly').length], [1, '这笔要记吗？', 1]);
  await s.land();
  assert.deepEqual([s.q('.bot-fly').length, s.q('.pay-bot').at(-1).classList.contains('is-away'), s.calls.includes('show')], [0, false, false]);
}, { asks: [ask(1)] }));

test('「AI 记账」整页开着，这时点了通知：不接走首页那颗、不飞；AI 那颗照样坐好，小面板关掉也不还', (t) => sheet(t, async (s) => {
  const ai = openAiSheet(s.store, { ai: { consent: async () => false }, day: null, homeBot: s.homeBot });
  assert.equal(s.q('.bot-fly').length, 0);
  s.go({ open: 'ask', id: ID(1) });
  await flush();
  await s.land();
  assert.deepEqual([s.q('.bot-fly').length, s.q('.bot.is-away').length], [0, 0]);
  s.click('.modal-sheet-action', '完成');
  await s.land();
  assert.deepEqual([depth(), s.calls.includes('show')], [1, false]);
  ai.close();
  s.tick(1000);
  assert.equal(s.calls.includes('show'), true, '整页关了才还');
}, { asks: [ask(1)], open: false }));

test('「还是要记」不知道结果：不说「没有记」；自己去同步，其实记好了就变记好了', (t) => sheet(t, async (s) => {
  await s.land();
  await s.press('不用');
  const { answer } = s.server;
  s.sync.hold = gate();
  s.server.answer = (b) => { answer(b); return 'x'; }; // 做了，但回来的看不懂
  await s.press('还是要记');
  assert.deepEqual([s.said(), s.bar()], [['不知道有没有按成', '等一下再按一次，不会记两次'], ['RM 1,200.00', ['还是要记', false]]]);
  s.sync.hold.open();
  await flush();
  assert.deepEqual([s.said(), s.live(), s.btns()], [['记好了', '分类不对可以改'], [ID(1)], [['改分类', false], ['撤销', false]]]);
}, { asks: [ask(1)] }));

test('还在送的时候问句先不见了、结果又没回来：自己去找，不会停在「不知道有没有按成」', (t) => sheet(t, async (s) => {
  await s.land();
  const { answer } = s.server;
  s.server.hold = gate();
  s.server.answer = (b) => { answer(b); return 'x'; };
  await s.press('要记');
  const { open } = s.server.hold;
  s.server.hold = null;
  s.server.asks = [];
  await s.asks.refresh(); // 同步做完顺便拿的清单，比回答先到
  assert.equal(s.said()[0], '这笔要记吗？');
  open();
  await flush();
  assert.deepEqual([s.said(), s.live()], [['记好了', '分类不对可以改'], [ID(1)]]);
}, { asks: [ask(1)] }));

test('按了要记、手机还没拿到，别的地方就撤销了：同步完照真的写撤销了，按得下去；反过来按了撤销、别处马上放回去也一样', async (t) => {
  await sheet(t, async (s) => {
    await s.land();
    s.sync.hold = gate();
    await s.press('要记');
    assert.equal(s.said()[0], '记好了');
    Object.assign(s.server.rows[0], { deleted: true, updated_at: '2026-12-24T12:00:05.000Z' });
    s.sync.hold.open();
    await flush();
    assert.deepEqual([s.said(), s.bar(), s.live()], [['撤销了', '按错了可以放回去'], ['RM 1,200.00 没有记', ['放回去', false]], []]);
  }, { asks: [ask(1)] });
  await sheet(t, async (s) => {
    await s.land();
    s.sync.hold = gate();
    await s.press('撤销');
    assert.equal(s.said()[0], '撤销了');
    Object.assign(s.server.rows[0], { deleted: false, updated_at: '2026-12-24T12:00:05.000Z' });
    s.sync.hold.open();
    await flush();
    assert.deepEqual([s.said()[0], s.btns()], ['记好了', [['改分类', false], ['撤销', false]]]);
  }, structuredClone(cancelled));
  await sheet(t, async (s) => { // 换到别笔了：前一笔的同步做完，不动这一笔的画面
    await s.land();
    s.sync.hold = gate();
    await s.press('要记');
    s.server.rows[0].deleted = true;
    await s.press('还有 1 笔 ›');
    s.server.online = false;
    await s.press('要记');
    s.sync.hold.open();
    await flush();
    assert.deepEqual(s.said(), ['没按成', '现在没有网络，有网络再按']);
  }, { asks: [ask(2), ask(1)] });
});

test('按了要记、同步没成功：先照服务器说的写，按钮等着；之后自己同步到了才亮', (t) => sheet(t, async (s) => {
  await s.land();
  s.sync.result = 'fail';
  await s.press('要记');
  assert.deepEqual([s.said()[0], s.btns()], ['记好了', [['改分类', true], ['撤销', true]]]);
  await s.pull();
  await flush();
  assert.deepEqual([s.said()[0], s.btns()], ['记好了', [['改分类', false], ['撤销', false]]]);
}, { asks: [ask(1)] }));

test('看着记好的那笔，点同一笔的「好像取消了」通知：先拿清单，拿到就问要不要撤销', (t) => sheet(t, async (s) => {
  await s.land();
  s.server.asks = [ask(1, { ask: 'undo', reason: 'cancelled' })];
  s.go({ open: 'ask', id: ID(1) });
  await flush();
  assert.deepEqual([s.said(), depth()], [['要撤销吗？', 'TNG 说这笔取消了'], 1]);
  s.server.hold = gate();
  await s.press('不用');
  s.go({ open: 'ask', id: ID(1) }); // 还在送：不会重来
  s.server.hold.open();
  await flush();
  assert.equal(s.said()[0], '好，不撤销');
}, { rows: [row(1)], local: [row(1)], link: tx1 }));

test('按了不用、别的地方又记了：变记好了；再撤销是「撤销了、放回去」，在手机上就放得回去', (t) => sheet(t, async (s) => {
  await s.land();
  await s.press('不用');
  s.server.rows.push(row(1));
  await s.pull();
  await flush();
  assert.equal(s.said()[0], '记好了');
  await s.press('撤销');
  assert.deepEqual([s.said(), s.bar()[1]], [['撤销了', '按错了可以放回去'], ['放回去', false]]);
  const sent = s.server.sent.length;
  await s.press('放回去');
  assert.deepEqual([s.said()[0], s.live(), s.server.sent.length], ['记好了', [ID(1)], sent]);
}, { asks: [ask(1)] }));

test('自己按了、换走又换回来：结果到了不会写成「别的地方先按了」', (t) => sheet(t, async (s) => {
  await s.land();
  s.server.hold = gate();
  await s.press('要记');
  s.go({ open: 'ask', id: ID(2) });
  s.go({ open: 'ask', id: ID(1) });
  s.server.hold.open();
  await flush();
  assert.deepEqual([s.said(), s.live()], [['记好了', '分类不对可以改'], [ID(1)]]);
}, { asks: [ask(2), ask(1)], link: { open: 'ask', id: ID(1) } }));

test('从卡片进去编辑：改了金额、存好回来，光标还在卡片那行；在里面删了，光标回到那句话', (t) => sheet(t, async (s) => {
  await s.land();
  const card = s.q('button.ai-card-head')[0];
  card.focus();
  fire(card, 'click');
  await flush();
  s.type(s.q('.entry-amount-input')[0], '50');
  s.click('.modal-sheet-action', '储存');
  await flush();
  assert.deepEqual([s.q('.home-row-amount').map(s.dom.textOf), depth()], [['−RM 50.00'], 1]);
  assert.equal(document.activeElement, card);
  fire(card, 'click');
  await flush();
  await s.store.deleteTransaction(ID(1));
  await flush();
  s.click('.modal-sheet-action', '取消');
  await flush();
  assert.deepEqual([s.said()[0], document.activeElement === s.q('.pay-q')[0]], ['撤销了', true]);
}, { local: [row(1)], link: tx1 }));

test('登录过期：说要去哪里重新登录，不说「等一下再按」', (t) => sheet(t, async (s) => {
  await s.land();
  s.asks.answer = async () => ({ ok: false, reason: 'relogin' });
  await s.press('要记');
  assert.deepEqual(s.said(), ['没按成', '登录已过期，请先在「个人」页「同步」那一列重新登录。']);
}, { asks: [ask(1)] }));

test('圆扣已经被「AI 记账」借走：不飞、也不还，首页不会多出一颗', (t) => sheet(t, async (s) => {
  const calls = [];
  const view = openPaySheet(s.store, { asks: s.asks, fuel: s.fuel, sync: s.sync, homeBot: { rect: () => s.geo.home, hide: () => { calls.push('hide'); return false; }, show: () => calls.push('show') }, isOnline: () => true });
  await flush();
  assert.deepEqual([s.q('.bot-fly').length, s.q('.pay-bot')[0].classList.contains('is-away'), s.bot().classList.contains('is-ask')], [0, false, true]);
  view.close();
  s.tick(5000);
  await flush();
  assert.deepEqual([calls, s.q('.bot-fly').length], [['hide'], 0]);
}, { asks: [ask(1)], open: false }));

// ---------------- 点通知进来 ----------------
test('点通知：记好的、要问的开小面板；没记到的开「记一笔」，知道金额就先填好（收入也是）、日子是今天，没存就关掉不问要不要放弃', async (t) => {
  const add = (o) => ({ open: 'add', amountMinor: null, kind: 'expense', ...o });
  for (const [link, amount, kind] of [[add(), '', '支出'], [add({ amountMinor: 1640 }), '16.40', '支出'], [add({ amountMinor: 2000, kind: 'income' }), '20.00', '收入']]) {
    await sheet(t, async (s) => {
      openPayLink(s.store, { link, asks: s.asks, fuel: s.fuel, sync: s.sync, homeBot: null, onAddCategory: () => {} });
      await flush();
      assert.deepEqual([s.q('.modal-sheet-title').map(s.dom.textOf), s.q('.entry-amount-input')[0].value], [['记一笔'], amount]);
      assert.deepEqual(s.q('.segmented button').filter((b) => b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true').map(s.dom.textOf), [kind]);
      assert.deepEqual([s.q('.cat-tile').filter((b) => b.getAttribute('aria-pressed') === 'true').length, s.q('input').slice(1).map((i) => i.value).filter((v) => v !== undefined)], [1, ['2026-12-24', '']]);
      s.click('.modal-sheet-action', '取消');
      await flush();
      assert.equal(depth(), 0);
    }, { open: false });
  }
  await sheet(t, async (s) => {
    openPayLink(s.store, { link: tx1, asks: s.asks, fuel: s.fuel, sync: s.sync, homeBot: s.homeBot, onAddCategory: () => {} });
    await flush();
    assert.deepEqual([s.q('.modal-sheet-title').map(s.dom.textOf), s.said()[0]], [['自动记账'], '记好了']);
  }, { local: [row(1)], open: false });
});

test('点通知开「记一笔」先选哪个分类：退款选「其他收入」，删掉了才选收入的第一个；付款照旧选第一个', async (t) => {
  const picked = async (kind, before = () => {}) => {
    let out;
    await sheet(t, async (s) => {
      await before(s.store);
      openPayLink(s.store, { link: { open: 'add', amountMinor: 1640, kind }, asks: s.asks, fuel: s.fuel, sync: s.sync, homeBot: null, onAddCategory: () => {} });
      await flush();
      out = [s.q('.cat-tile').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('data-cat')), s.store.categories(kind)[0].id];
    }, { open: false });
    return out;
  };
  assert.deepEqual(await picked('income'), [['other_income'], 'salary']);
  assert.deepEqual(await picked('income', (store) => store.deleteCategory('other_income')), [['salary'], 'salary']);
  assert.deepEqual(await picked('expense'), [['food'], 'food']);
});

test('app.js 接线：问句层只问用自动记账的人（从通知进来的一定问）、跟着同步；点通知那个最后才挂；小面板的圆扣是首页那颗；阻挡画面出现过不开', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ');
  assert.ok(app.includes('enabled: async () => fromPush || await usesAuto(store, session.user_id),'));
  assert.ok(app.includes('followSync(asks, sync);'));
  assert.ok(app.includes("watchPayLinks({ stopped: () => blockingShown, open: (link) => { fromPush = true; openPayLink(store, { link, asks, fuel, sync, homeBot: homeView.homeBot, onAddCategory }); }, });"));
  assert.ok(app.includes('const fuel = createFuel({ store, asks });'));
  const at = (s) => { assert.equal(app.split(s).length, 2, s); return app.indexOf(s); };
  assert.ok(at('followSync(asks, sync);') < at("window.addEventListener('jizhang:blocked', () => {"), '要在停掉同步之前就听着');
  assert.ok(at('watchPayLinks({ stopped') > at('sync.start();'));
  assert.ok(at('watchPayLinks({ stopped') > at('syncLayer(depth());'), '浮层的监听先挂好，底下的画面才会停用');
});

// ---------------- 读屏、动效、样式 ----------------
test('读屏：换了就念大字、小字和那笔；按的那颗不见了，焦点回到那句话（不念两次）', (t) => sheet(t, async (s) => {
  said();
  await s.press('要记');
  assert.equal(said(), '记好了，分类不对可以改，购物，FAKE ELEKTRIK，RM 1,200.00，今天');
  await s.press('撤销');
  assert.equal(said(), '撤销了，按错了可以放回去，RM 1,200.00 没有记');
  await s.press('放回去');
  said();
  s.one('button', '撤销').focus();
  await s.press('撤销');
  assert.equal(document.activeElement, s.q('.pay-q')[0]);
  assert.equal(said(), '');
}, { asks: [ask(1)] }));

test('高度变了：从原来的高度滑过去 0.46 秒；变矮也一样；还在上来的时候、减少动态不另外滑；关掉时停掉', async (t) => {
  await sheet(t, async (s) => {
    const grow = () => s.anims.filter((a) => a.el.classList.contains('modal-sheet')).map((a) => [a.frames[0].transform, a.duration, a.easing, a.on]);
    const real = s.q('.modal-sheet')[0];
    Object.defineProperty(real, 'offsetHeight', { get: () => (s.q('.ai-cat').length ? 542 : s.q('.ai-undone').length ? 334 : 402) });
    const flying = () => s.q('.bot-fly')[0].style.transform.split(',')[1];
    assert.equal(flying(), ' 620.0px) scale(0.8077)');
    s.geo.panel = 542;
    await s.press('改分类');
    assert.deepEqual([grow(), flying()], [[], ' 480.0px) scale(0.8077)'], '还在上来：不另外滑，飞着的圆扣跟着换地方');
    await s.press('改分类');
    s.geo.panel = 402;
    s.tick(900);
    real.classList.add('is-dragging');
    await s.press('改分类');
    await s.press('改分类');
    real.classList.remove('is-dragging');
    assert.deepEqual(grow(), [], '手指正拉着：不滑');
    await s.press('改分类');
    await s.press('撤销');
    assert.deepEqual(grow(), [['translateY(140px)', 460, 'cubic-bezier(0.32, 0.72, 0, 1)', false], ['translateY(-208px)', 460, 'cubic-bezier(0.32, 0.72, 0, 1)', true]]);
    fire(s.q('.modal-sheet-header')[0], 'pointerdown', { button: 0, pointerId: 1, clientY: 0, timeStamp: 0 });
    assert.equal(grow().some((a) => a[3]), false, '一拉标题列就停，才跟得上手指');
    fire(s.q('.modal-sheet-header')[0], 'pointercancel', { pointerId: 1, clientY: 0, timeStamp: 0 });
    await s.press('放回去');
    assert.equal(grow().at(-1)[3], true);
    s.click('.modal-sheet-action', '完成');
    assert.equal(grow().some((a) => a[3]), false);
  }, { local: [row(1)], link: tx1 });
  await sheet(t, async (s) => {
    s.tick(900);
    Object.defineProperty(s.q('.modal-sheet')[0], 'offsetHeight', { get: () => (s.q('.ai-undone').length ? 334 : 402) });
    await s.press('撤销');
    assert.deepEqual([s.anims.length, s.calls, s.bot().classList.contains('is-away')], [0, ['hide'], false]);
  }, { local: [row(1)], link: tx1, calm: true });
});

test('从别的分页打开（首页不在画面上）：圆扣不飞，直接在面板里', (t) => sheet(t, async (s) => {
  assert.deepEqual([s.bot().classList.contains('is-away'), s.q('.bot-fly').length, s.mood()], [false, 0, 'smile']);
  s.click('.modal-sheet-action', '完成');
  assert.equal(s.q('.bot-fly').length, 0);
  await s.land();
  assert.deepEqual(s.calls, ['hide', 'show']);
}, { local: [row(1)], link: tx1, home: { left: 0, top: 0, width: 0, height: 0 } }));

test('样式照设计档：面板高度照内容、不超过画面；圆扣 84；大字 22/30、小字 15/21；离卡 16；换字 0.34 秒；减少动态不动', () => {
  const b = (sel) => blockAfter(css, `\n${sel} {`).replace(/\s+/g, ' ').trim();
  const panel = b('.modal-sheet.is-pay');
  for (const want of ['height: auto;', 'max-height: calc(100% - var(--safe-top) - 10px);', '--sheet-in-dur: 0.46s;', '--sheet-in-ease: cubic-bezier(0.32, 0.72, 0, 1);']) assert.ok(panel.includes(want), want);
  assert.match(b('.modal-sheet.is-pay::after'), /top: 100%;.*background: var\(--sky-top\);/);
  assert.match(b('.pay-bot'), /--s: 84px;/);
  assert.match(b('.pay-big'), /font: 600 min\(1\.2941rem, 44px\)\/1\.364 var\(--font-family\);/);
  assert.match(b('.pay-small'), /^font: 400 min\(0\.8824rem, 30px\)\/1\.4 var\(--font-family\);.*color: var\(--ink-2\);.*text-wrap: balance;/, '最大字时小字不比大字大');
  assert.match(b('.pay-box > .ai-undone'), /flex-wrap: wrap;/, '字很大：按钮换到下一行，不挤那句话');
  assert.match(b('.pay-box .ai-back'), /margin-left: auto;/);
  assert.doesNotMatch(blockAfter(css, '\n.ai-undone {'), /flex-wrap/, 'AI 记账那条维持原样：最窄的手机、平常字级才不会多一行');
  assert.match(b('.pay-box > *'), /margin-top: 13px;/);   // 加上小字下面自己空的 3＝16
  assert.match(b('.pay-q > *'), /animation: pay-in 0\.34s cubic-bezier\(0\.23, 1, 0\.32, 1\)/);
  assert.match(css, /@keyframes pay-in \{ from \{ opacity: 0; transform: translateY\(8px\); \} to \{ opacity: 1; transform: none; \} \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.pay-q > \* \{ animation: none; \}\s*\.modal-sheet\.is-pay \.modal-sheet-body \{ transition: none; \}\s*\}/);
  assert.match(b('button.pay-rest'), /min-height: var\(--hit\);/);
});

test('样式：捲上去的东西在圆扣下面 16 慢慢淡掉（同 AI 记账），没捲时那 16 是空的', () => {
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  const [, scroll] = css.match(/\n\.pay-scroll \{([^}]*)\}/);
  for (const p of ['-webkit-mask-image', 'mask-image']) assert.ok(scroll.includes(`\n  ${p}: linear-gradient(transparent, #000 16px);`), p);
  assert.match(scroll, /padding: 16px var\(--margin\) max\(51px, calc\(var\(--safe-bottom\) \+ 17px\)\);/);
  assert.match(scroll, /scroll-padding-top: 16px;/, '用键盘跳到的钮不停在淡掉那截');
  const face = css.match(/\n\.pay-face \{([^}]*)\}/);
  assert.ok(face, '.pay-face');
  assert.doesNotMatch(face[1], /padding/, '标题 → 圆扣 20');
});

test('样式：TNG 图标跟首页一样是圆角方的（别的分类照旧圆的），增加对比度也没有框；改分类那格 28、不撑高；「没有记」不拆开', () => {
  const RULE = '\n.ai-card .home-row-mark > .is-tng, .aip-row .home-row-icon.is-tng {';
  assert.match(blockAfter(css, '\n.ai-card .home-row-mark > :first-child {'), /border-radius: 50%;/);
  assert.equal(css.split(RULE).length - 1, 1);
  assert.match(blockAfter(css, RULE), /^\s*border-radius: 12px; background: none; box-shadow: none;\s*$/);
  assert.match(blockAfter(css, '\n.home-row .home-row-icon.is-tng {'), /border-radius: 12px;/, '首页的');
  assert.ok(css.indexOf(RULE) > Math.max(css.lastIndexOf('.ai-card .home-row-mark > :first-child'), css.lastIndexOf('.aip-row .home-row-icon,')), '同优先度：排在圆的、加框的后面才赢');
  assert.match(blockAfter(css, '\n.ai-cat img {'), /^\s*margin: -3px 0; border-radius: 8px; pointer-events: none;\s*$/);
  assert.match(blockAfter(css, '\n.ai-undone-text .nb {'), /^\s*white-space: nowrap;\s*$/);
});

test('sw.js 的离线清单有 pay-sheet.js', () => {
  assert.match(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), /^ {2}'\.\/js\/ui\/pay-sheet\.js',$/m);
});

test('还没有分类规则的：卡上写「TNG」（旁边已经标自动），读屏照旧念整个名字', (t) => sheet(t, async (s) => {
  await s.store.applyRemote('categories', [{ id: 'auto_tng', name: 'TNG 自动', kind: 'expense', icon: 'wallet', sort: 99, deleted: false, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' }], { owner: A });
  s.go(null);
  await flush();
  const [name] = s.q('.home-row-name');
  assert.deepEqual([s.dom.textOf(name.children[0]), s.dom.textOf(name)], ['TNG', 'TNG 自动']);
  await s.press('要记');
  await s.press('改分类');
  const pics = s.q('.ai-cat').map((b) => [b.getAttribute('data-cat'), ...b.querySelectorAll('img').map((i) => [i.getAttribute('src'), i.getAttribute('alt')]), b.querySelectorAll('svg').length]);
  assert.deepEqual(pics.filter((p) => p.length > 2), [['auto_tng', ['./icons/tng-ewallet.jpg', ''], 0]], 'TNG 那格是首页那个图标，不是三个点');
  assert.ok(pics.filter((p) => p.length === 2).every((p) => p[1] === 1) && pics.length > 5, '其他格照旧');
}, { asks: [ask(1, { category_id: 'auto_tng' })], open: false }));

test('字很大要捲的时候：换了那句话就回到最上面看得到；打开格子就捲到格子', (t) => sheet(t, async (s) => {
  const [scroll] = s.q('.pay-scroll');
  scroll.scrollTop = 0;
  s.q('.ai-two')[0].getBoundingClientRect = () => ({ top: 64 });
  await s.press('改分类');
  assert.equal(scroll.scrollTop, 48, '停在淡掉那 16 下面');
  await s.press('撤销');
  assert.equal(scroll.scrollTop, 0);
}, { local: [row(1)], link: tx1 }));
