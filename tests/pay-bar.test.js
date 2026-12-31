// 首页「2 笔等你决定」（v5.1 设计 §8，小圆扣排队）：付款通知要他按的那几笔。首页真的挂在假 DOM 上；样式读 app.css。资料一律假名字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withDom, makeStore, flush } from './helpers/pocket-ui.js';
import { fire } from './helpers/fake-dom.js';
import { css, blockAfter, light, mediaDark, attrDark } from './helpers/css-tokens.js';
import { mountHome, HIDE_KEY } from '../js/ui/home.js';
import { createViewMonth } from '../js/view-month.js';
import { markSaved } from '../js/ui/motion.js';
import { pushLayer, trackExit } from '../js/ui/nav.js';

const NOW = Date.parse('2026-12-24T12:00:00.000Z'); // 两个时区都是 24 号
const ask = (n, o = {}) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, ask: 'add', kind: 'expense', amount_minor: 120000, note: 'FAKE ELEKTRIK', ...o });

const home = (t, fn, { list = [], calm = false, shown = true, txs = [], closed = false, observer = false } = {}) => withDom(t, async (x) => {
  const names = ['matchMedia', 'getComputedStyle', 'IntersectionObserver', 'ResizeObserver'];
  const keep = names.map((k) => [k, globalThis[k]]);
  globalThis.matchMedia = () => ({ matches: calm });
  const random = Math.random;
  Math.random = () => 0.5; // 大圆扣自己只眨眼、不看旁边
  globalThis.getComputedStyle = (el) => ({ transform: x.now?.(el) ?? 'none' }); // 动到一半的位置
  const eyesOn = [];
  if (observer) globalThis.IntersectionObserver = class { constructor(cb) { eyesOn.push(this); this.cb = cb; this.els = []; } observe(el) { this.els.push(el); } disconnect() {} };
  const sizes = [];
  if (observer) globalThis.ResizeObserver = class { constructor(cb) { sizes.push(this); this.cb = cb; this.els = []; } observe(el) { this.els.push(el); } disconnect() {} };
  const anims = [];
  let quit = () => {};
  const make = document.createElement;
  let root = null;
  document.createElement = (tag) => {
    const el = make(tag);
    el.ownerDocument = document;
    el.before = (...cs) => { for (const c of cs) el.parent.insertBefore(c, el); };
    Object.defineProperties(el, { firstChild: { get: () => el.children[0] }, lastChild: { get: () => el.children.at(-1) } }); // 假 DOM 没有这几个
    el.animate = (frames, o) => { const a = { el, frames, ...o, on: true, cancel() { a.on = false; } }; anims.push(a); return a; };
    el.getAnimations = () => anims.filter((a) => a.el === el && a.on);
    // 版面（440 宽）：那条在的时候，账单低 72；还在滑的话，看到的位置是中间那点。大圆扣中心 397、507；小圆扣 38、隔 3
    Object.defineProperty(el, 'offsetWidth', { configurable: true, get: () => (el.classList.contains('pay-mini') ? 38 : 0) });
    el.getBoundingClientRect = () => {
      const is = (c) => el.classList.contains(c);
      const mid = (e) => (e.getAnimations().length ? x.mid ?? 0 : 0);
      const box = (left, top, width, height) => ({ left, top, width, height });
      if (!shown) return box(0, 0, 0, 0);
      if (is('home-drawer')) return box(16, 549 + (root.querySelector('.pay-slot').classList.contains('is-off') ? 0 : 72) + mid(el), 408, 300);
      if (is('home-ai')) return box(370, 480, 54, 54);
      if (is('pay-bar')) return box(16, 549, 408, 56);
      if (is('pay-mini') && el.parent?.children.indexOf(el) > 0 && el.closest('.is-one')) return box(0, 0, 0, 0); // 只留 1 颗：后面的不画
      if (is('pay-mini') && el.parent) return box(27 + 41 * el.parent.children.indexOf(el) + mid(el.parent), 558, 38, 38);
      if (is('pay-bar-text')) return box(34 + 41 * root.querySelector('.pay-minis').children.length + mid(el) + mid(el.parent), 565, 200, 24);
      return box(0, 0, 0, 0);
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
    quit = () => { document.hidden = true; now = []; for (const f of subs) f(now); };
    const opened = [];
    const kept = new Map(closed ? [[HIDE_KEY, '1']] : []);
    const view = mountHome(root, store, {
      viewMonth: createViewMonth({ today: () => '2026-12-24' }),
      storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
      openAi() {}, asks, openPay: (o) => opened.push(o),
    });
    const q = (s) => root.querySelector(s);
    const all = (s) => root.querySelectorAll(s);
    const has = (s, c) => q(s).classList.contains(c);
    const make1 = async (o = {}) => { const id = `00000000-0000-4000-8000-${String(950 + opened.length).padStart(12, '0')}`; markSaved(id, true); await store.saveTransaction({ kind: 'expense', amountMinor: 690, categoryId: 'food', occurredOn: '2026-12-24', note: '', id, ...o }); await flush(); };
    await fn({
      ...x, x, root, screen, view, opened, anims, q,
      set(next) { now = next; for (const f of subs) f(now); },
      on: () => !q('.pay-slot').classList.contains('is-off'),
      words: () => [q('.pay-bar-text').textContent, q('.pay-bar-amt').textContent],
      eyes: () => q('.home-ai .bot-eyes').style.transform,
      slides: () => anims.filter((a) => a.el === q('.home-drawer')),
      all, has, save: make1,
      run(ms) { for (let i = 0; i < ms; i += 20) x.tick(20); }, // 一格一格走：计时器里再排的计时器才照顺序
      minis: () => q('.pay-minis').children.length,
      rolling: () => all('.is-roll').length,
      rolls: () => anims.filter((a) => a.duration === 680),
      lively: () => [has('.pay-slot', 'is-lively'), has('.home-ai', 'is-watch')],
      hops: () => [has('.pay-slot', 'is-beat'), q('.pay-minis').children.map((m) => Number(m.classList.contains('is-hop'))).join('')],
      see(yes, ...who) { // 预设只有那一条；'.home-body'＝整个首页（切分页）
        for (const o of eyesOn) if (o.els.includes(q('.pay-bar'))) o.cb((who.length ? who : ['.pay-bar']).map((s) => { assert.ok(o.els.includes(q(s)), s); return { target: q(s), isIntersecting: yes }; }));
      },
      resized(c) { for (const o of sizes) if (o.els.includes(q(c))) o.cb([]); },
      back(yes) { document.hidden = !yes; document.fire('visibilitychange'); },
      calmDown: async () => { await Promise.resolve(); await Promise.resolve(); },
    });
  } finally {
    quit(); // 清单清空，之后别条测试开面板时它才不会又动起来
    Math.random = random; for (const [k, v] of keep) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } }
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

test('收入写 +；两笔以上只写笔数；剩一笔又写金额；都按完了就收起来（字留着，淡出时才不会先空一块）', (t) => home(t, ({ on, words, set, run }) => {
  set([ask(1, { kind: 'income', amount_minor: 4500 })]);
  assert.deepEqual(words(), ['1 笔等你决定', '+RM 45.00']);
  set([ask(3), ask(2), ask(1)]);
  assert.deepEqual(words(), ['3 笔等你决定', '']);
  run(2000);
  set([ask(2, { amount_minor: 60000 })]);
  run(2000);
  assert.deepEqual(words(), ['1 笔等你决定', 'RM 600.00']);
  set([]);
  run(2000);
  assert.equal(on(), false);
  assert.deepEqual(words(), ['1 笔等你决定', 'RM 600.00']);
}));

test('眼睛关着：不写金额；关着时来了新的也不写；打开又写', (t) => home(t, ({ q, words, set, run }) => {
  set([ask(1)]);
  fire(q('.home-eye'), 'click');
  assert.deepEqual(words(), ['1 笔等你决定', '']);
  set([ask(2, { amount_minor: 60000 })]);
  run(2000);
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

test('出现、收起：账单同时滑 72，不会先跳过去；只换笔数不滑；滑到一半又变，从看到的位置接着滑', (t) => home(t, ({ x, set, slides, run }) => {
  const last = () => { const { frames, duration, easing, fill } = slides().at(-1); return [frames.map((f) => f.transform), duration, easing, fill]; };
  set([ask(1)]);
  assert.deepEqual(last(), [['translateY(-72px)', 'none'], 460, 'cubic-bezier(0.32, 0.72, 0, 1)', 'backwards']);
  x.mid = 40; // 滑到一半
  set([ask(2), ask(1)]);
  assert.deepEqual(slides().map((a) => a.on), [true], '只换笔数：照样滑它的');
  slides()[0].on = false; // 播完了
  set([]);
  run(2000);
  assert.deepEqual(last()[0], ['translateY(72px)', 'none']);
  set([ask(3)]);
  assert.deepEqual(last()[0], ['translateY(-32px)', 'none']);
  assert.deepEqual(slides().map((a) => a.on), [false, false, true], '上一次的停掉');
}));

test('减少动态、首页不在画面上：账单不滑，直接到位', async (t) => {
  await home(t, ({ on, set, slides }) => { set([ask(1)]); assert.deepEqual([on(), slides().length], [true, 0]); set([]); assert.deepEqual([on(), slides().length], [false, 0]); }, { calm: true });
  await home(t, ({ on, set, slides }) => { set([ask(1)]); assert.deepEqual([on(), slides().length], [true, 0]); }, { shown: false });
});

test('圆扣往下看它；收起来就看回前面；搬去面板再回来还是看着它', (t) => home(t, ({ view, eyes, set, run }) => {
  assert.equal(eyes(), 'translate(0%, 0%)');
  set([ask(1)]);
  assert.equal(eyes(), 'translate(0%, 16%)');
  view.homeBot.hide();
  view.homeBot.show();
  assert.equal(eyes(), 'translate(0%, 16%)');
  view.homeBot.hide();
  set([]);
  view.homeBot.show();
  run(5000);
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
  assert.match(js, /mountHome\([^;]*\{ viewMonth, openAi, asks: fuel, openPay \}\);/);
  assert.match(js, /const openPay = \(o\) => openPaySheet\(store, \{ asks, fuel, sync, onAddCategory, \.\.\.o \}\);/);
});

test('小圆扣：几笔就几颗，三笔以上都是三颗；跟大圆扣同一个画法；读屏不念', (t) => home(t, ({ q, all, minis, words, set }) => {
  for (const [list, n] of [[[ask(1)], 1], [[ask(2), ask(1)], 2], [[ask(3), ask(2), ask(1)], 3], [[ask(5), ask(4), ask(3), ask(2), ask(1)], 3]]) {
    set(list);
    assert.deepEqual([minis(), words()[0], q('.pay-slot').getAttribute('data-n')], [n, `${list.length} 笔等你决定`, String(n)]);
  }
  assert.equal(q('.pay-minis').getAttribute('aria-hidden'), 'true');
  assert.deepEqual(q('.pay-bar').children.map((c) => c.className || c.tagName), ['pay-bar-tail', 'pay-minis', 'pay-bar-line', 'svg'.toUpperCase()]);
  for (const m of q('.pay-minis').children) {
    assert.equal(m.className, 'bot pay-mini');
    assert.deepEqual(m.children.map((c) => c.className), q('.home-ai').children.map((c) => c.className));
    assert.equal(m.querySelectorAll('.bot-eye').length, 2);
  }
  assert.equal(new Set(all('linearGradient, radialGradient').map((g) => g.getAttribute('id'))).size, 4 * 4, '四颗，渐变编号不重复');
}));

const LIST = [ask(2), ask(1)];

test('出现以后（等它放大完）连着动 3 轮、约 15 秒，大圆扣一起；之后每 12 秒只有一颗小跳一下、轮着来，跳完就拿掉', (t) => home(t, ({ set, run, lively, hops }) => {
  set(LIST);
  run(440);
  assert.deepEqual(lively(), [false, false]);
  run(20);
  assert.deepEqual(lively(), [true, true]);
  run(14980);
  assert.deepEqual(lively(), [true, true]);
  run(20);
  assert.deepEqual(lively(), [false, false]);
  run(11280);
  assert.deepEqual(hops(), [false, '00']);
  run(20);
  assert.deepEqual(hops(), [true, '01']);
  run(680);
  assert.deepEqual(hops(), [true, '01']);
  run(20);
  assert.deepEqual(hops(), [false, '00']);
  run(11300);
  assert.deepEqual(hops(), [true, '10'], '换另一颗');
  run(12000);
  assert.deepEqual(hops(), [true, '01'], '一直到他按为止');
}));

test('连着多了两笔：字还在滑就又来一笔，从看到的位置接着滑，不会跳一下', (t) => home(t, ({ x, q, anims, set, run }) => {
  set([ask(1)]);
  run(20000);
  x.mid = -20;
  set(LIST);
  run(100);
  set([ask(3), ...LIST]);
  assert.deepEqual(anims.filter((a) => a.el === q('.pay-bar-line')).map((a) => [a.frames[0].transform, a.on]), [['translateX(-41px)', false], ['translateX(-61px)', true]]);
}));

test('清单又来一次、内容一样（同步完）：正在动的不停，12 秒也不重新算', (t) => home(t, ({ set, run, lively, hops }) => {
  set(LIST);
  run(5000);
  set([...LIST]);
  assert.deepEqual(lively(), [true, true]);
  run(10460);
  assert.deepEqual(lively(), [false, false]);
  run(6000);
  set([...LIST]);
  run(5300);
  assert.deepEqual(hops(), [true, '01']);
}));

test('动到一半就少了一笔：先停下来才滚，滚完接着安静地跳', (t) => home(t, ({ set, run, lively, hops, rolling }) => {
  set([ask(3), ...LIST]);
  run(2000);
  set(LIST);
  assert.deepEqual([lively(), rolling()], [[false, false], 1]);
  run(680 + 11280);
  assert.deepEqual([lively(), hops()], [[false, false], [false, '00']]);
  run(20);
  assert.equal(hops()[0], true);
}));

test('多了一笔：新的那颗弹出来（0.4 秒）、字往右让，再连着动 3 轮；已经三颗就只换字', (t) => home(t, ({ q, anims, set, run, lively, minis }) => {
  set([ask(1)]);
  run(20000);
  const before = anims.length;
  set(LIST);
  const pops = anims.slice(before);
  const fresh = q('.pay-minis').children[1];
  assert.deepEqual(pops.map((a) => [a.el === fresh ? 'pop' : a.el.className, a.frames.map((f) => f.transform), a.duration, a.fill]), [
    ['pop', ['translateX(0px) scale(0.2)', 'none'], 400, 'backwards'],
    ['pay-bar-line', ['translateX(-41px)', 'none'], 300, 'backwards'], // 整格一起滑：只滑里面的字，左边的数字会被这一格裁掉
  ]);
  assert.deepEqual(pops[0].frames.map((f) => f.opacity), [0, 1]);
  run(460);
  assert.deepEqual(lively(), [true, true]);
  run(20000);
  set([ask(3), ...LIST]);
  run(20000);
  const n = anims.length;
  set([ask(4), ask(3), ...LIST]);
  assert.deepEqual([minis(), anims.length - n], [3, 0]);
  run(460);
  assert.deepEqual(lively(), [true, true], '多了就再动，不管画不画得下');
}));

test('打开面板、滑出画面、离开首页、App 在背景：都停下来；切回首页、回到 App 再动 3 轮，关掉面板、滑回来只接着安静地跳', (t) => home(t, async ({ screen, view, set, run, lively, hops, see, back, calmDown }) => {
  see(true);
  set(LIST);
  const off = (why) => { assert.deepEqual([lively(), hops()], [[false, false], [false, '00']], why); };
  const quiet = (why) => { off(why); run(40000); off(why); };
  const calm = (why) => { run(11280); off(why); run(20); assert.equal(hops()[0], true, why); };
  const three = (why) => { run(460); assert.deepEqual(lively(), [true, true], why); };
  three('一开始');
  const layer = pushLayer({});
  quiet('面板开着');
  layer.close();
  await calmDown();
  calm('面板关了');
  see(false);
  quiet('滑出画面');
  see(true);
  calm('滑回来');
  back(false);
  quiet('App 在背景');
  back(true);
  three('回到 App');
  screen.hidden = true;
  see(false, '.pay-bar', '.home-body');
  quiet('在别的分页');
  screen.hidden = false;
  view.enter();
  off('还没确定看得到');
  see(true, '.home-body', '.pay-bar'); // 哪个先都一样
  three('切回首页');
  see(false);
  see(false, '.home-body');
  see(true, '.home-body');
  quiet('切走前就捲下去了，回来还没看到它');
  see(true);
  three('捲上来才看到：一样算回到首页');
}, { observer: true }));

test('3 轮还没开始就有东西盖上来（开始同步的对话框）：不算动过，关掉以后再动 3 轮', (t) => home(t, async ({ set, run, lively, calmDown }) => {
  set(LIST);
  run(200);
  const layer = pushLayer({});
  run(3000);
  assert.deepEqual(lively(), [false, false]);
  layer.close();
  await calmDown();
  run(460);
  assert.deepEqual(lively(), [true, true]);
}));

test('动到一半要停：从看到的样子慢慢回正，不会一下跳回去', (t) => home(t, ({ x, q, anims, set, run }) => {
  set(LIST);
  run(460);
  x.now = (el) => (el === q('.home-ai .bot-eyes') ? 'matrix(1, 0, 0, 1, -3, 3)' : el === q('.pay-mini .bot-body') ? 'matrix(1, 0, 0, 1, 0, -20)' : 'none');
  const n = anims.length;
  const layer = pushLayer({});
  assert.deepEqual(anims.slice(n).map((a) => [a.el.className, a.frames.map((f) => f.transform), a.duration]), [
    ['bot-body', ['matrix(1, 0, 0, 1, 0, -20)', 'none'], 180],
    ['bot-eyes', ['matrix(1, 0, 0, 1, -3, 3)', 'translate(0%, 16%)'], 180],
  ]);
  layer.close();
}));

test('安静那一下播完、被打断：只收小圆扣的，大圆扣自己正在做的（记好了在跳）不碰', (t) => home(t, ({ x, q, anims, set, run, hops }) => {
  set(LIST);
  run(460 + 15000 + 11300);
  assert.equal(hops()[0], true);
  x.now = (el) => (el.closest('.home-ai') || el === q('.pay-mini .bot-body') ? 'matrix(1, 0, 0, 1, 0, -8)' : 'none');
  const n = anims.length;
  run(700);
  assert.deepEqual(anims.slice(n).map((a) => (a.el.closest('.home-ai') ? '大' : '小') + a.el.className), ['小bot-body']);
}));

test('面板开着时后面那条不变；大圆扣跳回来以后，决定了几笔就滚走几颗，隔 0.18 秒，字同时变', (t) => home(t, async ({ q, view, set, run, words, minis, rolling, on, calmDown }) => {
  set([ask(3), ask(2), ask(1)]);
  view.homeBot.hide();
  const layer = pushLayer({});
  set([ask(3), ask(1)]);
  set([ask(1, { amount_minor: 60000 })]);
  run(3000);
  assert.deepEqual([words(), minis(), rolling()], [['3 笔等你决定', ''], 3, 0]);
  layer.close();
  await calmDown();
  run(1000);
  assert.deepEqual([words(), minis(), rolling()], [['3 笔等你决定', ''], 3, 0], '面板关了，大圆扣还在飞');
  view.homeBot.show();
  assert.deepEqual([words(), minis(), rolling()], [['2 笔等你决定', ''], 2, 1]);
  run(160);
  assert.equal(rolling(), 1);
  run(20);
  assert.deepEqual([words(), minis(), rolling()], [['1 笔等你决定', 'RM 600.00'], 1, 2]);
  run(2000);
  assert.deepEqual([words(), minis(), rolling(), on(), q('.pay-slot').getAttribute('data-n')], [['1 笔等你决定', 'RM 600.00'], 1, 0, true, '1']);
}));

test('大圆扣先跳回来、面板还在收：等面板收完才滚，这中间也不掉硬币', (t) => home(t, async ({ q, view, set, run, rolling, calmDown, save }) => {
  set(LIST);
  view.homeBot.hide();
  let done = null;
  const layer = pushLayer({ onClose: () => { done = trackExit(); } });
  await save();
  set([ask(1)]);
  layer.close();
  view.homeBot.show();
  assert.equal(q('.home-ai').classList.contains('is-happy'), false);
  await calmDown();
  run(200);
  assert.equal(rolling(), 0);
  done();
  assert.equal(rolling(), 1);
}));

test('滚走：最左边那颗往右滚到尖角下面、跳进大圆扣（0.68 秒，照量到的位置算）；剩下的往左补位 0.3 秒；大圆扣压扁一下、笑', (t) => home(t, ({ x, q, anims, set, run, rolls, rolling }) => {
  set(LIST);
  run(20000);
  const [first, second] = q('.pay-minis').children;
  const n = anims.length;
  set([ask(1)]);
  const [roll, ...rest] = anims.slice(n).sort((a, b) => b.duration - a.duration);
  assert.equal(roll.el, first);
  assert.deepEqual([first.parent, first.classList.contains('is-roll'), first.style.left, first.style.top], [q('.pay-bar'), true, '11px', '9px'], '停在原来的位置开始');
  // 中心 46、577 → 397、507：右 351、上 70；到尖角下面是 330，转 600 度
  assert.deepEqual(roll.frames.map((f) => [f.offset, f.transform, f.opacity, f.easing]), [
    [0, 'translate(0px, 0px) scale(1, 1) rotate(0deg)', 1, 'cubic-bezier(0.4, 0, 0.6, 1)'],
    [0.14, 'translate(-5px, 0px) scale(1.08, 0.9) rotate(-14deg)', undefined, 'cubic-bezier(0.45, 0, 0.75, 0.6)'],
    [0.68, 'translate(330px, 0px) scale(1, 1) rotate(600deg)', 1, 'cubic-bezier(0.2, 0.6, 0.4, 1)'],
    [0.9, undefined, 1, undefined],
    [1, 'translate(351px, -70px) scale(0.52, 0.52) rotate(700deg)', 0, undefined],
  ]);
  assert.deepEqual([roll.duration, roll.easing, roll.fill], [680, 'linear', 'forwards']);
  assert.deepEqual(rest.map((a) => [a.el.className, a.frames.map((f) => f.transform), a.duration]), [
    ['pay-minis', ['translateX(41px)', 'none'], 300], ['pay-bar-text', ['translateX(41px)', 'none'], 300], ['pay-bar-amt', ['translateX(41px)', 'none'], 300]], '金额跟着一起滑，字才不会压到它');
  assert.equal(q('.pay-minis').children[0], second);
  const big = q('.home-ai');
  run(580);
  assert.deepEqual([big.getAttribute('data-mood'), big.classList.contains('is-press')], [null, false]);
  run(20);
  assert.deepEqual([big.getAttribute('data-mood'), big.classList.contains('is-press')], ['smile', true]);
  run(60);
  assert.equal(rolling(), 1);
  run(20);
  assert.equal(rolling(), 0, '跳进去就拿掉，不留在画面上');
  run(100);
  assert.equal(big.classList.contains('is-press'), false);
  assert.equal(rolls().length, 1);
  assert.equal(x.logs.join(), '');
}));

test('好几颗接着滚：第二颗从看到的位置（补位补到一半）开始', (t) => home(t, ({ x, q, anims, set, run, rolls }) => {
  set([ask(3), ask(2), ask(1)]);
  run(20000);
  x.mid = 17;
  set([ask(1)]);
  run(180);
  const [, second] = rolls();
  assert.equal(second.el.style.left, '28px');
  assert.match(second.frames[4].transform, /^translate\(334px, -70px\)/);
  assert.equal(second.frames[2].transform, 'translate(313px, 0px) scale(1, 1) rotate(569deg)', '近一点就滚短一点、转少一点');
  for (const c of ['.pay-minis', '.pay-bar-text', '.pay-bar-amt']) {
    const shift = anims.filter((a) => a.el === q(c) && a.duration === 300 && a.frames[0].transform !== 'translateX(-41px)');
    assert.deepEqual(shift.map((a) => [a.frames[0].transform, a.on]), [['translateX(41px)', false], ['translateX(58px)', true]], `${c} 接着滑：旧的停掉，从看到的位置开始`);
  }
}));

test('全部决定了：最后一颗进去以后整条才收起来、账单才往上移', (t) => home(t, ({ set, run, on, words, rolls, slides, minis }) => {
  set([ask(3), ask(2), ask(1)]);
  run(20000);
  const n = slides().length;
  set([]);
  run(1020);
  assert.deepEqual([rolls().length, on(), slides().length, words(), minis()], [3, true, n, ['1 笔等你决定', ''], 0]);
  run(20);
  assert.deepEqual([on(), slides().length], [false, n + 1]);
  set([ask(4)]);
  assert.deepEqual([on(), words(), minis()], [true, ['1 笔等你决定', 'RM 1,200.00'], 1]);
}));

test('还剩 3 笔以上：滚走一颗就补一颗上来（在自己的位置弹出来，不跟着别颗从字上面滑过来）', (t) => home(t, ({ q, anims, set, run, words, minis, rolling }) => {
  set([5, 4, 3, 2, 1].map((n) => ask(n)));
  run(20000);
  const n = anims.length;
  set([4, 3, 2, 1].map((k) => ask(k)));
  assert.deepEqual([words()[0], minis(), rolling()], ['4 笔等你决定', 3, 1]);
  const made = q('.pay-minis').children[2];
  assert.deepEqual(anims.slice(n).filter((a) => a.el === made).map((a) => [a.frames[0].transform, a.duration]), [['translateX(-41px) scale(0.2)', 400]]);
}));

test('滚的时候又变了：先滚完这几颗，再照最新的清单接着做', (t) => home(t, ({ set, run, words, minis, rolls, on }) => {
  set([ask(3), ask(2), ask(1)]);
  run(20000);
  set(LIST);
  run(100);
  set([ask(4), ask(1)]); // 又按掉一笔、又来一笔
  assert.deepEqual([words()[0], rolls().length], ['2 笔等你决定', 1]);
  run(580);
  assert.deepEqual([words(), rolls().length], [['1 笔等你决定', ''], 2], '马上又变 2 笔：不写别笔的金额');
  run(680);
  assert.deepEqual([words()[0], minis(), rolls().length, on()], ['2 笔等你决定', 2, 2, true]);
}));

test('只剩那一笔换成了另一笔：旧的滚走、新的弹出来，那一条不收', (t) => home(t, ({ q, anims, set, run, words, slides }) => {
  set([ask(1)]);
  run(20000);
  const n = slides().length;
  set([ask(2, { amount_minor: 60000 })]);
  run(680);
  assert.deepEqual([words(), slides().length], [['1 笔等你决定', 'RM 600.00'], n]);
  const [m] = q('.pay-minis').children;
  assert.equal(anims.some((a) => a.el === m && a.duration === 400), true);
}));

test('滚到一半就打开面板、切走：马上变成最后的样子，不会有一颗留在画面上', async (t) => {
  for (const how of ['panel', 'tab', 'back']) {
    await home(t, ({ q, set, run, words, minis, rolling, see, back }) => {
      see(true);
      set([ask(3), ask(2), ask(1)]);
      run(20000);
      set([ask(1)]);
      run(100);
      const layer = how === 'panel' ? pushLayer({}) : null;
      if (how === 'tab') see(false);
      if (how === 'back') back(false);
      assert.deepEqual([words()[0], minis(), rolling()], ['1 笔等你决定', 1, 0], how);
      run(3000);
      assert.deepEqual([words()[0], minis(), q('.home-ai').getAttribute('data-mood')], ['1 笔等你决定', 1, null], how);
      if (layer) layer.close();
    }, { observer: true });
  }
});

test('不在首页、App 在背景、打开了「减少动态效果」：直接少一颗，什么都不动', async (t) => {
  for (const [name, o, go] of [['减少动态', { calm: true }, () => {}], ['别的分页', {}, (s) => { s.screen.hidden = true; }], ['背景', {}, (s) => s.back(false)], ['滑出画面', { observer: true }, (s) => s.see(false)]]) {
    await home(t, (s) => {
      s.see(true);
      s.set([ask(3), ask(2), ask(1)]);
      s.run(20000);
      if (o.calm) assert.deepEqual([s.lively(), s.hops(), s.anims.filter((a) => s.q('.pay-slot').contains(a.el)).length], [[false, false], [false, '000'], 0], name);
      go(s);
      const n = s.anims.length;
      s.set([ask(1)]);
      assert.deepEqual([s.words()[0], s.minis(), s.rolling()], ['1 笔等你决定', 1, 0], name);
      s.set([ask(2), ask(1)]);
      assert.deepEqual([s.words()[0], s.minis(), s.anims.length - n], ['2 笔等你决定', 2, 0], name);
      s.set([]);
      assert.equal(s.on(), false, name);
    }, o);
  }
});

test('要记好了一笔：小圆扣滚进去就是笑，不会同时再掉硬币；没有小圆扣要滚就照旧掉硬币', (t) => home(t, async ({ q, view, set, run, save }) => {
  const big = q('.home-ai');
  set(LIST);
  view.homeBot.hide();
  await save();
  set([ask(1)]);
  view.homeBot.show();
  assert.equal(big.classList.contains('is-happy'), false);
  run(600);
  assert.equal(big.getAttribute('data-mood'), 'smile');
  run(5000);
  set([]); // 正在滚的时候才拿到那一笔
  await save({ id: '00000000-0000-4000-8000-000000000960' }).catch(() => {});
  assert.equal(big.classList.contains('is-happy'), false);
  run(5000);
  view.homeBot.hide();
  markSaved('00000000-0000-4000-8000-000000000961', true);
  await save({ id: '00000000-0000-4000-8000-000000000961' });
  view.homeBot.show();
  assert.equal(big.classList.contains('is-happy'), true);
}));

test('最后一颗还在滚就按那一条：没有要决定的了，不打开面板；这时关上眼睛，金额也不见', (t) => home(t, ({ q, opened, set, run, words }) => {
  set([ask(1)]);
  run(20000);
  set([]);
  run(100);
  assert.deepEqual(words(), ['1 笔等你决定', 'RM 1,200.00']);
  fire(q('.pay-bar'), 'click');
  assert.equal(opened.length, 0);
  fire(q('.home-eye'), 'click');
  assert.deepEqual(words(), ['1 笔等你决定', '']);
}));

test('放不下：小圆扣先缩小，还放不下只留 1 颗（跳、沉也照 1 颗）；放得下又变回来；金额放不放得下不算', (t) => home(t, ({ q, set }) => {
  let need = 0;
  const line = q('.pay-bar-line');
  const words = q('.pay-bar-text');
  const slot = q('.pay-slot');
  const is = () => ['is-small', 'is-one'].filter((c) => slot.classList.contains(c)).join(' ');
  Object.defineProperty(line, 'clientWidth', { get: () => (is().includes('is-one') ? 194 : is() ? 128 : 104) });
  Object.defineProperty(line, 'scrollWidth', { get: () => 999 }); // 收起来的金额
  Object.defineProperty(words, 'offsetWidth', { get: () => need });
  const look = (w, list) => { need = w; set(list); return [is(), slot.getAttribute('data-n')]; };
  const three = [ask(3), ask(2), ask(1)];
  assert.deepEqual(look(104, three), ['', '3']);
  assert.deepEqual(look(105, [...three]), ['is-small', '3']);
  assert.deepEqual(look(129, [...three]), ['is-small is-one', '1']);
  assert.deepEqual(look(100, [...three]), ['', '3']);
}));

test('转向、改了字的大小：清单没变也马上重新量放不放得下', (t) => home(t, ({ q, set, resized }) => {
  let need = 0;
  Object.defineProperty(q('.pay-bar-text'), 'offsetWidth', { get: () => need });
  Object.defineProperty(q('.pay-bar-line'), 'clientWidth', { get: () => 100 });
  set(LIST);
  for (const c of ['.pay-bar', '.pay-bar-text']) {
    need = 101;
    resized(c);
    assert.equal(q('.pay-slot').classList.contains('is-small'), true, c);
    need = 100;
    resized(c);
    assert.equal(q('.pay-slot').classList.contains('is-small'), false, c);
  }
}, { observer: true }));

test('只留 1 颗时滚走一颗：后面藏着的那颗在原地弹出来，不从旁边滑进来', (t) => home(t, ({ q, anims, set, run }) => {
  Object.defineProperty(q('.pay-bar-text'), 'offsetWidth', { get: () => 999 });
  set([ask(3), ask(2), ask(1)]);
  run(20000);
  const [, second] = q('.pay-minis').children;
  const n = anims.length;
  set([ask(3), ask(2)]);
  const moved = anims.slice(n).filter((a) => a.duration !== 680);
  assert.equal(moved.some((a) => a.el === q('.pay-minis')), false);
  assert.deepEqual(moved.filter((a) => a.el === second).map((a) => [a.frames[0].transform, a.duration]), [['translateX(0px) scale(0.2)', 400]]);
}));

test('样子照样稿：高 56、圆角 22、离「记一笔」16、下面让出 72；青色底；从圆扣那里放大；尖角对准圆扣中心（右边数 27）', () => {
  assert.doesNotMatch(css, /\n\.pay-slot \{[^}]*margin/); // 16＋56＝72，不用再扣
  assert.match(blockAfter(css, '\n.pay-slot.is-off {'), /height: 0;/); // 不占位，那一条自己停在原位淡出
  const bar = blockAfter(css, '\n.pay-bar {');
  for (const s of ['margin-top: 16px', 'min-height: 56px', 'padding: 0 10.5px 0 11px', 'border-radius: 22px', 'color: #12343A', 'background: linear-gradient(180deg, #D8F3F6, var(--tag-auto) 50%, #ABDDE3)', 'box-shadow: var(--pay-bar-shadow)', 'gap: 10px', 'transform-origin: calc(100% - 27px) -6px',
    'transition: transform 0.46s cubic-bezier(0.2, 0.9, 0.25, 1.1), opacity 0.2s']) assert.ok(bar.includes(`${s};`), s);
  const off = blockAfter(css, '\n.pay-slot.is-off .pay-bar {');
  for (const s of ['opacity: 0', 'transform: scale(0.6)', 'visibility: hidden', 'transition: transform 0.46s cubic-bezier(0.2, 0.9, 0.25, 1.1), opacity 0.2s, visibility 0s 0.2s']) assert.ok(off.includes(`${s};`), s);
  assert.match(blockAfter(css, '\n.pay-bar:active {'), /transform: scale\(0\.97\);[^}]*transition-duration: 0\.14s;/);
  const tail = blockAfter(css, '\n.pay-bar-tail {'); // 跟底同色、只留上面那半：里面看不到一个菱形
  for (const s of ['right: 19px', 'top: -6px', 'width: 16px', 'height: 16px', 'border-radius: 4px 0 0 0', 'transform: rotate(45deg)', 'background: #D8F3F6', 'clip-path: polygon(-3px -3px, calc(100% + 1px) -3px, -3px calc(100% + 1px))']) assert.ok(tail.includes(`${s};`), s);
  const go = blockAfter(css, '\n.pay-bar > svg {');
  for (const s of ['stroke-width: 2.4', 'color: rgba(18, 52, 58, 0.66)']) assert.ok(go.includes(`${s};`), s);
  for (const x of [light, mediaDark, attrDark]) assert.equal(x['--tag-auto'], '#BFE8EC');
  assert.equal(light['--pay-bar-shadow'], 'inset 0 1px 0 rgba(255, 255, 255, 0.75), 0 0 0 1px rgba(18, 52, 58, 0.11), 0 16px 26px -12px rgba(30, 112, 124, 0.55)');
  for (const dark of [mediaDark, attrDark]) assert.equal(dark['--pay-bar-shadow'], 'inset 0 1px 0 rgba(255, 255, 255, 0.75), 0 0 26px -4px rgba(191, 232, 236, 0.4)');
});

test('小圆扣的样子：38（缩到 30）、隔 3、不要外面那圈边、手指按不到它；滚的时候绕中心转、影子藏起来', () => {
  assert.match(blockAfter(css, '\n.pay-minis {'), /display: flex;[^}]*flex: none;[^}]*gap: 3px;/);
  const mini = blockAfter(css, '\n.pay-mini {');
  for (const s of ['--s: 38px', 'flex: none', 'transform-origin: 50% 100%', 'pointer-events: none']) assert.ok(mini.includes(`${s};`), s);
  assert.ok(css.indexOf('\n.pay-mini {') > css.indexOf('\n.bot {'), '写在 .bot 后面才盖得过大小');
  assert.match(css, /\n\.pay-slot\.is-small \.pay-mini \{ --s: 30px; \}/);
  assert.match(css, /\n\.pay-slot\.is-one \.pay-minis > :nth-child\(n \+ 2\) \{ display: none; \}/);
  assert.match(css, /\n\.pay-mini \.bot-edge \{ stroke: none; \}/); // 比「增加对比度」那条强，深色、增加对比度都没有那圈
  assert.match(css, /\n\.pay-mini \.bot-shadow \{ opacity: 0\.75; \}/);
  assert.match(blockAfter(css, '\n.pay-mini.is-roll {'), /position: absolute;[^}]*transform-origin: 50% 50%;/);
  assert.match(css, /\n\.pay-mini\.is-roll \.bot-shadow \{ opacity: 0; \}/);
});

const frames = (name) => blockAfter(css, `@keyframes ${name} `).replace(/\s+/g, ' ').trim();

test('一轮 4.8 秒 × 3：一颗接一颗隔 0.24 秒跳、各自眨眼；有几颗就沉几次；大圆扣歪头往左下看', () => {
  for (const [sel, s] of [
    ['.pay-slot.is-lively', 'animation: pay-bump-2 4.8s 3'], ['.pay-slot.is-lively[data-n="1"]', 'animation-name: pay-bump-1'], ['.pay-slot.is-lively[data-n="3"]', 'animation-name: pay-bump-3'],
    ['.is-lively .pay-mini .bot-body', 'animation: pay-hop 4.8s var(--late, 0s) 3'], ['.is-lively .pay-mini .bot-shadow', 'animation: pay-shade 4.8s var(--late, 0s) 3'],
    ['.is-lively .pay-mini .bot-eyes', 'animation: pay-look 4.8s 3'], ['.is-lively .pay-mini .bot-open', 'animation: pay-blink 4.8s var(--wink, 0s) 3'],
    ['.is-lively .pay-mini', 'animation: pay-tilt 4.8s 3'], ['.is-lively .pay-mini:nth-child(n + 2)', 'animation-name: pay-tilt-back'], ['.is-lively .pay-mini:nth-child(n + 2) .bot-eyes', 'animation-name: pay-look-back'],
    ['.is-lively[data-n="1"] .pay-mini', 'animation: none'], ['.is-lively[data-n="1"] .pay-mini .bot-eyes', 'animation-name: pay-look-solo'],
    ['.pay-mini:nth-child(2)', '--late: 0.24s; --wink: 0.5s'], ['.pay-mini:nth-child(3)', '--late: 0.48s; --wink: 1.1s'],
    ['.home-ai.is-watch .bot-eyes', 'animation: pay-watch 4.8s 3'], ['.home-ai.is-watch:not(:active):not(.is-happy) .bot-body', 'animation: pay-lean 4.8s 3'],
  ]) assert.ok(css.includes(`\n${sel} { ${s}; }`), sel);
  assert.equal(frames('pay-hop'), '0% { transform: none; animation-timing-function: cubic-bezier(0.3, 0, 0.5, 1); } 2.4% { transform: scale(1.16, 0.78); animation-timing-function: cubic-bezier(0.15, 0.6, 0.35, 1); } 7.2% { transform: translateY(-21px) scale(0.93, 1.1); animation-timing-function: cubic-bezier(0.65, 0, 0.85, 0.45); } 11.6% { transform: scale(1.16, 0.79); animation-timing-function: cubic-bezier(0.15, 0.6, 0.35, 1); } 14.6% { transform: translateY(-6px) scale(0.98, 1.03); animation-timing-function: cubic-bezier(0.65, 0, 0.85, 0.45); } 17.4% { transform: scale(1.05, 0.94); } 20%, 100% { transform: none; }');
  assert.equal(frames('pay-tilt'), '0%, 52% { transform: none; } 56%, 68% { transform: rotate(8deg); } 72%, 100% { transform: none; }');
  assert.equal(frames('pay-tilt-back'), '0%, 52% { transform: none; } 56%, 68% { transform: rotate(-8deg); } 72%, 100% { transform: none; }');
  assert.equal(frames('pay-shade'), '0%, 2.4% { transform: none; opacity: 0.75; } 7.2% { transform: scale(0.6); opacity: 0.3; } 11.6%, 100% { transform: none; opacity: 0.75; }');
  const look = (mid) => `0%, 20% { transform: none; } 25%, 46% { transform: translate(2.4px, -1.8px); } ${mid} 74%, 100% { transform: none; }`;
  assert.equal(frames('pay-look'), look('52%, 68% { transform: translate(2.6px, 0.4px); }'));
  assert.equal(frames('pay-look-back'), look('52%, 66% { transform: translate(-2.6px, 0.4px); }'));
  assert.equal(frames('pay-look-solo'), '0%, 20% { transform: none; } 25%, 46% { transform: translate(2.4px, -1.8px); } 52%, 100% { transform: none; }');
  assert.equal(frames('pay-blink'), '0%, 33% { transform: none; } 34.2% { transform: scaleY(0.1); } 35.6%, 79% { transform: none; } 80.2% { transform: scaleY(0.1); } 81.6%, 100% { transform: none; }');
  assert.equal(frames('pay-bump-1'), '0%, 11.4% { transform: none; } 12.8% { transform: translateY(3px); } 15.4% { transform: translateY(-1px); } 18%, 100% { transform: none; }');
  assert.equal(frames('pay-bump-2'), '0%, 11.4% { transform: none; } 12.8% { transform: translateY(3px); } 15.4% { transform: translateY(-1px); } 16.6% { transform: none; } 17.8% { transform: translateY(3px); } 20.6% { transform: translateY(-1px); } 23%, 100% { transform: none; }');
  assert.equal(frames('pay-bump-3'), '0%, 11.4% { transform: none; } 12.8% { transform: translateY(3px); } 15.4% { transform: translateY(-1px); } 16.6% { transform: none; } 17.8% { transform: translateY(3px); } 20.4% { transform: translateY(-1px); } 21.6% { transform: none; } 22.8% { transform: translateY(3px); } 25.6% { transform: translateY(-1px); } 28%, 100% { transform: none; }');
  assert.equal(frames('pay-lean'), '0%, 12% { transform: none; } 20%, 46% { transform: rotate(-9deg) translateY(1px); } 54%, 100% { transform: none; }');
  assert.equal(frames('pay-watch'), '0%, 8% { transform: translate(0, 2px); } 16%, 46% { transform: translate(-3.4px, 3.2px); } 54%, 88% { transform: translate(0, -0.4px); } 94%, 100% { transform: translate(0, 2px); }');
});

test('安静的时候：一颗小跳一下（高 8、0.7 秒），其他眨一下眼；没有一直挂着的动画；动的只有 transform、opacity', () => {
  assert.ok(css.includes('\n.pay-mini.is-hop .bot-body { animation: pay-skip 0.7s; }'));
  assert.ok(css.includes('\n.is-beat .pay-mini:not(.is-hop) .bot-open { animation: pay-nod 0.7s; }'));
  assert.match(frames('pay-skip'), /translateY\(-8px\)/);
  const names = [...css.matchAll(/@keyframes (pay-[\w-]+) /g)].map((m) => m[1]);
  assert.ok(names.length > 12, '找得到');
  for (const n of names) {
    for (const [, p] of frames(n).matchAll(/([\w-]+):/g)) assert.ok(['transform', 'opacity', 'animation-timing-function'].includes(p), `${n}：${p}`);
  }
  assert.doesNotMatch(css.slice(css.indexOf('\n.pay-slot.is-off {'), css.indexOf('\n.home-drawer-head {')), /infinite/);
});

test('字：18 号 650、金额 16 号；字很大先收金额（换到第二行、被裁掉），「1 笔等你决定」一定看得到（最大 30）', () => {
  const line = blockAfter(css, '\n.pay-bar-line {');
  for (const s of ['flex-wrap: wrap', 'overflow: hidden', 'height: 1.294em']) assert.ok(line.includes(`${s};`), s);
  assert.match(line, /font: 650 min\(1\.0588rem, 30px\)\/1\.294 var\(--font-family\);/); // 18/17
  assert.match(blockAfter(css, '\n.pay-bar-text {'), /flex: 1 0 auto;/);
  assert.match(blockAfter(css, '\n.pay-bar-amt {'), /font-size: 0\.8889em; line-height: 1\.4557; font-variant-numeric: tabular-nums;/); // 16/18，跟左边的字同高
});

test('减少动态：直接出现、按下不缩；增加对比度：一圈实线', () => {
  const at = css.indexOf('\n.pay-bar {');
  const calm = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)', at));
  assert.match(calm.slice(0, 400), /\.pay-bar, \.pay-slot\.is-off \.pay-bar \{ transition: none; \}/);
  assert.match(calm.slice(0, 400), /\.pay-bar:active \{ transform: none; \}/);
  assert.match(calm.slice(0, 400), /\.pay-slot, \.pay-mini \{ animation: none !important; \}/); // 动到一半才打开「减少动态效果」：圆扣里面的由 .bot * 那条停
  const hc = css.slice(css.indexOf('@media (prefers-contrast: more)', at));
  assert.match(hc.slice(0, 300), /\.pay-bar \{ box-shadow: 0 0 0 1px var\(--ink-2\); \}/);
  assert.match(hc.slice(0, 300), /\.pay-bar-tail \{ box-shadow: -1px -1px 0 0 var\(--ink-2\); \}/); // 尖角那一段不要断开
});
