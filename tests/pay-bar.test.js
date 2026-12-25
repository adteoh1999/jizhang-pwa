// 首页「1 笔等你决定」（v5.1 设计 §8）：付款通知要他按的那几笔。首页真的挂在假 DOM 上；样式读 app.css。资料一律假名字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withDom, makeStore } from './helpers/pocket-ui.js';
import { fire } from './helpers/fake-dom.js';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { mountHome, HIDE_KEY } from '../js/ui/home.js';
import { createViewMonth } from '../js/view-month.js';

const NOW = Date.parse('2026-12-24T12:00:00.000Z'); // 两个时区都是 24 号
const ask = (n, o = {}) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ask: 'add', kind: 'expense', amount_minor: 120000, note: 'FAKE ELEKTRIK', ...o });

const home = (t, fn, { list = [], calm = false, shown = true, txs = [], closed = false } = {}) => withDom(t, async (x) => {
  const keepMedia = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: calm });
  const anims = [];
  const make = document.createElement;
  let root = null;
  document.createElement = (tag) => {
    const el = make(tag);
    el.ownerDocument = document;
    el.before = (...cs) => { for (const c of cs) el.parent.insertBefore(c, el); };
    Object.defineProperties(el, { firstChild: { get: () => el.children[0] }, lastChild: { get: () => el.children.at(-1) } }); // 假 DOM 没有这几个
    el.animate = (frames, o) => { const a = { el, frames, ...o, on: true, cancel() { a.on = false; } }; anims.push(a); return a; };
    el.getAnimations = () => anims.filter((a) => a.el === el && a.on);
    // 版面：那条在的时候，账单低 66；还在滑的话，看到的位置是中间那点
    el.getBoundingClientRect = () => {
      if (!el.classList.contains('home-drawer') || !shown) return { top: 0, left: 0, width: 0, height: 0 };
      const sliding = el.getAnimations().length ? x.mid ?? 0 : 0;
      return { top: 549 + (root.querySelector('.pay-slot').classList.contains('is-off') ? 0 : 66) + sliding, left: 16, width: 408, height: 300 };
    };
    return el;
  };
  try {
    const { store } = await makeStore({ clock: { t: NOW }, txs });
    const screen = document.createElement('section');
    root = document.createElement('div');
    screen.append(root);
    document.body.append(screen);
    let now = list;
    const subs = [];
    const asks = { list: () => now, subscribe: (f) => { subs.push(f); return () => {}; } };
    const opened = [];
    const kept = new Map(closed ? [[HIDE_KEY, '1']] : []);
    const view = mountHome(root, store, {
      viewMonth: createViewMonth({ today: () => '2026-12-24' }),
      storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
      openAi() {}, asks, openPay: (o) => opened.push(o),
    });
    const q = (s) => root.querySelector(s);
    await fn({
      ...x, x, root, screen, view, opened, anims, q,
      set(next) { now = next; for (const f of subs) f(now); },
      on: () => !q('.pay-slot').classList.contains('is-off'),
      words: () => [q('.pay-bar-text').textContent, q('.pay-bar-amt').textContent],
      eyes: () => q('.home-ai .bot-eyes').style.transform,
      slides: () => anims.filter((a) => a.el === q('.home-drawer')),
    });
  } finally { globalThis.matchMedia = keepMedia; }
}, NOW);

test('没有要决定的：那一条收着；有一笔：写笔数和金额；在「记一笔」和账单中间', (t) => home(t, ({ q, on, words, set }) => {
  assert.equal(on(), false);
  assert.deepEqual(q('.home-body').children.slice(1).map((c) => c.classList.item?.(0) ?? c.className.split(' ')[0]), ['home-add-row', 'pay-slot', 'home-drawer']);
  set([ask(1)]);
  assert.equal(on(), true);
  assert.deepEqual(words(), ['1 笔等你决定', 'RM 1,200.00']);
  const bar = q('.pay-bar');
  assert.deepEqual([bar.tagName, bar.getAttribute('type'), q('.pay-bar-tail').getAttribute('aria-hidden')], ['BUTTON', 'button', 'true']);
}));

test('打开 App 时清单已经有了：马上在', (t) => home(t, ({ on, words, eyes }) => {
  assert.equal(on(), true);
  assert.deepEqual(words(), ['1 笔等你决定', 'RM 1,200.00']);
  assert.equal(eyes(), 'translate(0%, 16%)');
}, { list: [ask(1)] }));

test('收入写 +；两笔以上只写笔数；剩一笔又写金额；都按完了就收起来（字留着，淡出时才不会先空一块）', (t) => home(t, ({ on, words, set }) => {
  set([ask(1, { kind: 'income', amount_minor: 4500 })]);
  assert.deepEqual(words(), ['1 笔等你决定', '+RM 45.00']);
  set([ask(3), ask(2), ask(1)]);
  assert.deepEqual(words(), ['3 笔等你决定', '']);
  set([ask(2, { amount_minor: 60000 })]);
  assert.deepEqual(words(), ['1 笔等你决定', 'RM 600.00']);
  set([]);
  assert.equal(on(), false);
  assert.deepEqual(words(), ['1 笔等你决定', 'RM 600.00']);
}));

test('眼睛关着：不写金额；关着时来了新的也不写；打开又写', (t) => home(t, ({ q, words, set }) => {
  set([ask(1)]);
  fire(q('.home-eye'), 'click');
  assert.deepEqual(words(), ['1 笔等你决定', '']);
  set([ask(2, { amount_minor: 60000 })]);
  assert.deepEqual(words(), ['1 笔等你决定', '']);
  fire(q('.home-eye'), 'click');
  assert.deepEqual(words(), ['1 笔等你决定', 'RM 600.00']);
}));

test('打开 App 时眼睛本来就关着：不写金额', (t) => home(t, ({ on, words }) => {
  assert.equal(on(), true);
  assert.deepEqual(words(), ['1 笔等你决定', '']);
}, { list: [ask(1)], closed: true }));

test('点了：同一下就打开小面板，把圆扣交给它', (t) => home(t, ({ q, opened, view, set }) => {
  set([ask(1)]);
  fire(q('.pay-bar'), 'click');
  assert.equal(opened.length, 1);
  assert.equal(opened[0].homeBot, view.homeBot);
}));

test('点了：滑开的那一列先关上', (t) => home(t, ({ q, set, tick }) => {
  set([ask(1)]);
  fire(q('.home-row-delete'), 'focus');
  assert.match(q('.home-row-content').style.transform, /-\d/);
  fire(q('.pay-bar'), 'click');
  tick(400);
  assert.doesNotMatch(q('.home-row-content').style.transform, /-\d/);
}, { txs: [{ id: '00000000-0000-4000-8000-000000000077', kind: 'expense', amount_minor: 500, category_id: 'food', occurred_on: '2026-12-24', note: '', created_at: '2026-12-24T03:00:00.000Z', updated_at: '2026-12-24T03:00:00.000Z', deleted: false }] }));

test('出现、收起：账单同时滑 66，不会先跳过去；只换笔数不滑；滑到一半又变，从看到的位置接着滑', (t) => home(t, ({ x, set, slides }) => {
  const last = () => { const { frames, duration, easing, fill } = slides().at(-1); return [frames.map((f) => f.transform), duration, easing, fill]; };
  set([ask(1)]);
  assert.deepEqual(last(), [['translateY(-66px)', 'none'], 460, 'cubic-bezier(0.32, 0.72, 0, 1)', 'backwards']);
  x.mid = 40; // 滑到一半
  set([ask(2), ask(1)]);
  assert.deepEqual(slides().map((a) => a.on), [true], '只换笔数：照样滑它的');
  slides()[0].on = false; // 播完了
  set([]);
  assert.deepEqual(last()[0], ['translateY(66px)', 'none']);
  set([ask(3)]);
  assert.deepEqual(last()[0], ['translateY(-26px)', 'none']);
  assert.deepEqual(slides().map((a) => a.on), [false, false, true], '上一次的停掉');
}));

test('减少动态、首页不在画面上：账单不滑，直接到位', async (t) => {
  await home(t, ({ on, set, slides }) => { set([ask(1)]); assert.deepEqual([on(), slides().length], [true, 0]); set([]); assert.equal(slides().length, 0); }, { calm: true });
  await home(t, ({ on, set, slides }) => { set([ask(1)]); assert.deepEqual([on(), slides().length], [true, 0]); }, { shown: false });
});

test('圆扣往下看它；收起来就看回前面；搬去面板再回来还是看着它', (t) => home(t, ({ view, eyes, set }) => {
  assert.equal(eyes(), 'translate(0%, 0%)');
  set([ask(1)]);
  assert.equal(eyes(), 'translate(0%, 16%)');
  view.homeBot.hide();
  view.homeBot.show();
  assert.equal(eyes(), 'translate(0%, 16%)');
  view.homeBot.hide();
  set([]);
  view.homeBot.show();
  assert.equal(eyes(), 'translate(0%, 0%)');
}));

test('没给清单：没有那一条，首页照旧三块', (t) => withDom(t, async () => {
  const make = document.createElement;
  document.createElement = (tag) => { const el = make(tag); el.ownerDocument = document; el.before = (...cs) => { for (const c of cs) el.parent.insertBefore(c, el); }; return el; };
  const { store } = await makeStore({ clock: { t: NOW } });
  const root = document.createElement('div');
  document.body.append(root);
  mountHome(root, store, { viewMonth: createViewMonth({ today: () => '2026-12-24' }), storage: { getItem: () => null, setItem() {}, removeItem() {} } });
  assert.equal(root.querySelector('.home-body').children.length, 3);
}, NOW));

test('接线：app.js 把清单和打开小面板的函数交给首页', () => {
  const js = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.match(js, /mountHome\([^;]*\{ viewMonth, openAi, asks, openPay \}\);/);
  assert.match(js, /const openPay = \(o\) => openPaySheet\(store, \{ asks, sync, onAddCategory, \.\.\.o \}\);/);
});

test('样子照样稿：高 52、圆角 20、离「记一笔」15、下面让出 66；从圆扣那里放大；尖角对准圆扣中心（右边数 27）', () => {
  const slot = blockAfter(css, '\n.pay-slot {');
  assert.match(slot, /margin-bottom: -1px;/); // 15＋52−1＝66
  assert.match(blockAfter(css, '\n.pay-slot.is-off {'), /height: 0;[^}]*margin-bottom: 0;/); // 不占位，那一条自己停在原位淡出
  const bar = blockAfter(css, '\n.pay-bar {');
  for (const s of ['margin-top: 15px', 'min-height: 52px', 'padding: 0 10px 0 18px', 'border-radius: 20px', 'background: var(--drawer)', 'box-shadow: var(--pay-bar-shadow)', 'gap: 8px', 'transform-origin: calc(100% - 27px) -6px',
    'transition: transform 0.46s cubic-bezier(0.2, 0.9, 0.25, 1.1), opacity 0.2s']) assert.ok(bar.includes(`${s};`), s);
  const off = blockAfter(css, '\n.pay-slot.is-off .pay-bar {');
  for (const s of ['opacity: 0', 'transform: scale(0.6)', 'visibility: hidden', 'transition: transform 0.46s cubic-bezier(0.2, 0.9, 0.25, 1.1), opacity 0.2s, visibility 0s 0.2s']) assert.ok(off.includes(`${s};`), s);
  assert.match(blockAfter(css, '\n.pay-bar:active {'), /transform: scale\(0\.97\);[^}]*transition-duration: 0\.14s;/);
  const tail = blockAfter(css, '\n.pay-bar-tail {');
  for (const s of ['right: 19px', 'top: -6px', 'width: 16px', 'height: 16px', 'border-radius: 4px 0 0 0', 'transform: rotate(45deg)', 'box-shadow: -1px -1px 0 0 var(--hairline)']) assert.ok(tail.includes(`${s};`), s);
  assert.equal(light['--pay-bar-shadow'], 'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 0 0 1px rgba(40, 40, 40, 0.05), 0 12px 22px -14px rgba(60, 66, 20, 0.45)');
  for (const dark of [mediaDark, attrDark]) assert.equal(dark['--pay-bar-shadow'], 'var(--row-shadow)');
});

test('字很大：先收金额（换到第二行、被裁掉），「1 笔等你决定」一定看得到（最大 30）', () => {
  const line = blockAfter(css, '\n.pay-bar-line {');
  for (const s of ['flex-wrap: wrap', 'overflow: hidden', 'height: 1.294em']) assert.ok(line.includes(`${s};`), s);
  assert.match(line, /font: 600 min\(1rem, 30px\)\/1\.294 var\(--font-family\);/);
  assert.match(blockAfter(css, '\n.pay-bar-text {'), /flex: 1 0 auto;/);
  assert.match(blockAfter(css, '\n.pay-bar-amt {'), /font-variant-numeric: tabular-nums;/);
});

test('减少动态：直接出现、按下不缩；增加对比度：一圈实线', () => {
  const at = css.indexOf('\n.pay-bar {');
  const calm = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)', at));
  assert.match(calm.slice(0, 400), /\.pay-bar, \.pay-slot\.is-off \.pay-bar \{ transition: none; \}/);
  assert.match(calm.slice(0, 400), /\.pay-bar:active \{ transform: none; \}/);
  const hc = css.slice(css.indexOf('@media (prefers-contrast: more)', at));
  assert.match(hc.slice(0, 300), /\.pay-bar \{ box-shadow: 0 0 0 1px var\(--ink-2\); \}/);
  assert.match(hc.slice(0, 300), /\.pay-bar-tail \{ box-shadow: -1px -1px 0 0 var\(--ink-2\); \}/); // 尖角那一段不要断开
});
