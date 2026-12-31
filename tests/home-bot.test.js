// AI 记账（v5.0）：首页「记一笔」旁边的圆扣——长什么样、点了做什么、什么时候笑（设计 §3、§12）。
// 首页真的挂在假 DOM 上、用真的 store；样式读 app.css。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withDom, makeStore, flush } from './helpers/pocket-ui.js';
import { fire } from './helpers/fake-dom.js';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { mountHome } from '../js/ui/home.js';
import { openAiSheet } from '../js/ui/ai-sheet.js';
import { carryBot } from '../js/ui/note-card.js';
import { createViewMonth } from '../js/view-month.js';
import { markSaved, unmarkSaved, markUndo } from '../js/ui/motion.js';
import { pushLayer } from '../js/ui/nav.js';

const NOW = Date.parse('2026-12-24T12:00:00.000Z'); // 两个时区都是 24 号
const TODAY = '2026-12-24';

/** 挂起首页。ai＝false：不给 openAi。 */
const home = (t, fn, { ai = true, txs = [] } = {}) => withDom(t, async (x) => {
  const make = document.createElement;
  document.createElement = (tag) => {
    const el = make(tag);
    el.ownerDocument = document;
    el.before = (...cs) => { for (const c of cs) el.parent.insertBefore(c, el); }; // 假 DOM 没有这两个
    return el;
  };
  const { store } = await makeStore({ clock: { t: NOW }, txs });
  const screen = document.createElement('section');
  const root = document.createElement('div');
  screen.append(root);
  document.body.append(screen);
  const viewMonth = createViewMonth({ today: () => TODAY });
  const opened = [];
  const view = mountHome(root, store, { viewMonth, storage: { getItem: () => null, setItem() {}, removeItem() {} }, ...(ai ? { openAi: (o) => { opened.push(o); } } : {}) });
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(900 + (n += 1)).padStart(12, '0')}`;
  const add = async (over = {}) => {
    const key = over.id ?? id();
    markSaved(key, over.isNew !== false);
    await store.saveTransaction({ kind: 'expense', amountMinor: 690, categoryId: 'food', occurredOn: TODAY, note: '', id: key, ...over });
    await flush();
    return key;
  };
  const bot = root.querySelector('.home-ai');
  await fn({ ...x, store, screen, root, view, viewMonth, opened, bot, add, happy: () => bot.classList.contains('is-happy') });
}, NOW);

test('「记一笔」和圆扣同一排：记一笔在左、圆扣在右；圆扣是按钮，读屏念「AI 记账」', (t) => home(t, ({ root, bot }) => {
  const row = root.querySelector('.home-add-row');
  assert.deepEqual(row.children.map((c) => c.className), ['home-add pressable', 'bot home-ai']);
  assert.deepEqual([bot.tagName, bot.getAttribute('type'), bot.getAttribute('aria-label')], ['BUTTON', 'button', 'AI 记账']);
  assert.equal(root.querySelector('.home-body').children[1], row);
}));

test('接上真的整页（v6.0）：按下去它压扁一下、留在原地给整页盖住；关了才笑 1.5 秒（没有硬币、不跳）；记了又撤销不笑', async (t) => {
  for (const undo of [false, true]) {
    await home(t, async ({ bot, opened, store, click, one, type, tick, happy }) => {
      fire(bot, 'click');
      openAiSheet(store, { ai: { consent: async () => false }, ...opened[0] });
      assert.deepEqual([bot.classList.contains('is-press'), bot.classList.contains('is-away')], [true, false]);
      const wait = async (ms) => { await flush(); tick(ms); await flush(); };
      type(one('.aip-input'), 'zus 6.9');
      fire(one('.aip-input'), 'keydown', { key: 'Enter' });
      await wait(820);
      if (undo) { click('.aip-undo', '撤销'); await flush(); }
      assert.deepEqual([happy(), bot.getAttribute('data-mood')], [false, null], '整页开着：盖着的那颗不笑');
      click('.modal-sheet-left');
      await wait(500);
      assert.equal(bot.getAttribute('data-mood'), null, '还在往下滑');
      await wait(100);
      assert.deepEqual([bot.getAttribute('data-mood'), happy(), store.transactions().length], [undo ? null : 'smile', false, undo ? 0 : 1]);
      await wait(1500);
      assert.equal(bot.getAttribute('data-mood'), null);
      assert.equal(document.querySelectorAll('.bot-fly').length, 0);
    });
  }
});

test('自动记账面板那颗还在飞回首页就按圆扣：先收掉飞的那颗，整页照样开、关了照样还', (t) => home(t, async ({ view, bot, store, tick }) => {
  bot.getBoundingClientRect = () => ({ left: 370, top: 467, width: 54, height: 54 });
  const face = document.createElement('div');
  face.className = 'bot';
  document.body.append(face);
  face.getBoundingClientRect = () => ({ left: 200, top: 300, width: 54, height: 54 });
  const carry = carryBot(face, view.homeBot, () => null);
  carry.leave();
  assert.deepEqual([document.querySelectorAll('.bot-fly').length, bot.classList.contains('is-away')], [1, true]);
  const page = openAiSheet(store, { ai: { consent: async () => false }, homeBot: view.homeBot });
  assert.deepEqual([document.querySelectorAll('.bot-fly').length, bot.classList.contains('is-away')], [0, false]);
  page.close();
  tick(1000);
  await flush();
  assert.notEqual(view.homeBot.hide(), false, '还回来了，可以再借');
}));

test('圆扣借出去一次就好：已经借走再借回 false（两个面板叠着，不会多出一颗）', (t) => home(t, ({ view, bot }) => {
  assert.notEqual(view.homeBot.hide(), false);
  assert.equal(view.homeBot.hide(), false);
  assert.equal(bot.classList.contains('is-away'), true);
  view.homeBot.show();
  assert.equal(bot.classList.contains('is-away'), false);
  assert.notEqual(view.homeBot.hide(), false);
}));

test('没给 openAi → 没有圆扣，「记一笔」照旧', (t) => home(t, async ({ root, add }) => {
  assert.equal(root.querySelectorAll('.bot').length, 0);
  assert.equal(root.querySelectorAll('.home-add').length, 1);
  await add();
}, { ai: false }));

test('点圆扣：同一下就打开，带着那排亮着的那天；亮着今天 → null', (t) => home(t, ({ bot, opened, viewMonth, view, tick }) => {
  fire(bot, 'click');
  assert.equal(opened.length, 1);
  assert.equal(opened[0].day, null);
  viewMonth.setDay('2026-12-08', 'home');
  view.enter();
  tick(1000);
  fire(bot, 'click');
  assert.equal(opened[1].day, '2026-12-08');
}));

test('新记的一笔 → 笑一次；改旧账、删除、按撤销、同步拉来的都不笑', (t) => home(t, async ({ store, add, happy, bot, tick }) => {
  const id = await add();
  assert.equal(happy(), true);
  tick(400);
  assert.equal(bot.getAttribute('data-mood'), 'smile');
  tick(3000);
  assert.equal(bot.getAttribute('data-mood'), null);
  await add({ id, amountMinor: 700, isNew: false });
  assert.equal(happy(), false, '改旧账');
  await store.deleteTransaction(id);
  await flush();
  assert.equal(happy(), false, '删除');
  markUndo(id);
  await store.restoreTransaction(id);
  await flush();
  assert.equal(happy(), false, '撤销');
  await store.saveTransaction({ kind: 'expense', amountMinor: 1, categoryId: 'food', occurredOn: TODAY, note: '' });
  await flush();
  assert.equal(happy(), false, '没有「本机刚存」的标记');
  const other = await add();
  assert.equal(happy(), true, '再记一笔又笑');
  unmarkSaved(other);
}));

test('首页不在画面上（例如在卡包记）→ 不笑，切回来也不补', (t) => home(t, async ({ screen, view, add, happy, tick }) => {
  screen.hidden = true;
  await add();
  assert.equal(happy(), false);
  screen.hidden = false;
  view.enter();
  tick(100);
  assert.equal(happy(), false);
}));

test('面板开着时圆扣让出来（看不见、还占位），关了、放回来才笑一次', (t) => home(t, async ({ bot, opened, add, happy, tick }) => {
  fire(bot, 'click');
  const { homeBot } = opened[0];
  assert.deepEqual(Object.keys(homeBot).sort(), ['hide', 'rect', 'show']);
  bot.getBoundingClientRect = () => ({ left: 370, top: 467, width: 54, height: 54 });
  assert.equal(homeBot.rect().left, 370);
  homeBot.hide();
  assert.equal(bot.classList.contains('is-away'), true);
  const layer = pushLayer({});
  await add();
  await add();
  assert.equal(happy(), false);
  layer.close();
  tick(10);
  assert.equal(happy(), false, '还没放回来');
  homeBot.show();
  assert.deepEqual([bot.classList.contains('is-away'), happy()], [false, true]);
  tick(5000);
  homeBot.hide();
  homeBot.show();
  assert.equal(happy(), false, '没有新记的就不笑');
}));

test('眼睛往点的地方看；点圆扣自己、有面板盖着、首页不在画面上 → 不看', (t) => home(t, ({ dom, bot, screen, tick }) => {
  const eyes = bot.querySelector('.bot-eyes');
  bot.getBoundingClientRect = () => ({ left: 370, top: 467, width: 54, height: 54 });
  const press = (target) => { for (const l of dom.pointerdown()) l({ target, clientX: 397, clientY: 40, pointerId: 1 }); };
  press(document.body);
  assert.equal(eyes.style.transform, 'translate(0%, -18%)');
  tick(760);
  press(bot);
  assert.equal(eyes.style.transform, 'translate(0%, 0%)');
  const layer = pushLayer({});
  press(document.body);
  assert.equal(eyes.style.transform, 'translate(0%, 0%)');
  layer.close();
  screen.hidden = true;
  press(document.body);
  assert.equal(eyes.style.transform, 'translate(0%, 0%)');
}));

// ---------- 样式 ----------
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2], at: m.index }));
const botRules = rules.filter((r) => /\.bot\b|\.home-ai\b|\.bot-/.test(r.sel));

test('那一排：直排改成横排、隔 12；圆扣 54 不缩；让出来时看不见但还在', () => {
  const row = blockAfter(css, '\n.home-add-row {');
  assert.match(row, /display:\s*flex/);
  assert.match(row, /gap:\s*12px/);
  assert.match(row, /align-items:\s*center/, '大字级时记一笔会变高');
  const ai = blockAfter(css, '\n.home-ai {');
  assert.match(ai, /flex:\s*none/);
  assert.match(blockAfter(css, '\n.bot {'), /--s:\s*54px/);
  assert.match(blockAfter(css, '\n.bot.is-away {'), /^\s*opacity:\s*0;\s*$/);
});

test('圆扣会动的只有 transform、opacity', () => {
  let n = 0;
  for (const r of botRules) {
    for (const m of r.body.matchAll(/transition:\s*([^;]+);/g)) {
      n += 1;
      for (const one of m[1].split(/,(?![^(]*\))/)) assert.match(one.trim(), /^(transform|opacity) /, `${r.sel}：${one}`);
    }
  }
  assert.ok(n >= 4, '找得到圆扣的 transition');
  for (const name of ['bot-scan', 'bot-hop', 'bot-coin']) {
    const props = [...blockAfter(css, `@keyframes ${name} `).matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
    assert.ok(props.length > 1 && props.every((p) => p === 'transform' || p === 'opacity'), `${name}：${props}`);
  }
});

test('深色多一圈荧光黄细边：浅色透明、深色一半；增加对比度时浅深都看得见', () => {
  assert.equal(light['--bot-edge'], 'rgba(231, 254, 84, 0)');
  for (const t of [mediaDark, attrDark]) assert.equal(t['--bot-edge'], 'rgba(231, 254, 84, 0.5)');
  const edge = blockAfter(css, '\n.bot-edge {');
  assert.match(edge, /stroke:\s*var\(--bot-edge\)/);
  assert.match(edge, /stroke-width:\s*2\.4/);
  const more = css.slice(css.lastIndexOf('@media (prefers-contrast: more) {'));
  assert.match(more, /\.bot-edge \{ stroke: var\(--ink-2\); \}/);
});

test('减少动态：不跳、不扫、不压扁，只换表情；写在圆扣那几条后面才盖得过', () => {
  const at = css.indexOf('.bot * { animation: none !important;');
  assert.ok(at > 0, '找不到');
  assert.ok(css.lastIndexOf('@media (prefers-reduced-motion: reduce) {', at) > css.lastIndexOf('@media', at) - 1);
  const block = css.slice(css.lastIndexOf('@media', at), css.indexOf('\n}', at));
  assert.match(block, /transition-duration: 0\.01ms !important/);
  assert.match(block, /\.bot:active \.bot-body, \.bot\.is-press \.bot-body \{ transform: none; \}/);
});

test('app.js 把打开面板的函数交给首页；bot.js 进离线清单', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(app, /mountHome\(home\.querySelector\('\.screen-content'\), store, \{ viewMonth, openAi, asks: fuel, openPay \}\);/);
  assert.match(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), /'\.\/js\/ui\/bot\.js',/);
});
