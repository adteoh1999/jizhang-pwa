// Pocket 进去、返回：同一张卡滑过去（js/ui/pocket-flight.js）。位置、不透明度、动画都是假的，只看「从哪里到哪里」和收得干不干净。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardFlight, endFlight } from '../js/ui/pocket-flight.js';
import { withDom } from './helpers/pocket-ui.js';

const at = (top, left = 16, width = 408, height = 218) => ({ left, top, width, height, right: left + width, bottom: top + height });
const LIST = at(293), INSIDE = at(164);           // 清单最前面那张、里面那张
const ADD = at(567, 16, 408, 56), FOOT = at(880, 16, 408, 56); // 「记一笔」在清单、在里面
const STAY = 'translate(0px, 0px) scale(1)'; // 每一格写法一样，浏览器才不会抄近路
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const tick = () => new Promise((r) => setImmediate(r));

/** 假的清单（一张卡、一颗「记一笔」）；make() 开一页里面。anims：播过的动画，live() 还没停的。 */
async function stage(t, fn, { reduce = false } = {}) {
  await withDom(t, async (ui) => {
    const { doc } = ui.dom;
    const anims = [];
    const born = doc.createElement; // 飞卡模组自己建的那几块也要记得到动画
    doc.createElement = (tag) => {
      const e = born.call(doc, tag);
      e.animate = (kf, o) => {
        const a = { el: e, kf, o, on: true };
        const wait = new Promise((res, rej) => { a.done = () => { res(); return tick(); }; a.stop = rej; });
        wait.catch(() => {});
        anims.push(a);
        return { finished: wait, cancel: () => { a.on = false; a.stop(new Error('停')); } };
      };
      return e;
    };
    const el = (tag, cls, box, parent) => {
      const e = doc.createElement(tag);
      e.className = cls;
      if (box) e.getBoundingClientRect = () => e.at ?? box;
      if (parent) parent.append(e);
      return e;
    };
    const mm = globalThis.matchMedia;
    globalThis.matchMedia = () => ({ matches: reduce });
    const list = { card: el('li', 'pkc', LIST, doc.body), add: el('button', 'home-add', ADD, doc.body), gone: false };
    const from = {
      card: () => (list.gone ? null : list.card), add: () => list.add, deck: () => el('ul', 'pk-stack'),
      away: (on) => { for (const e of [list.card, list.add]) e.classList.toggle('is-away', on); },
    };
    const make = (id = 'P', home = from) => {
      const page = el('div', 'nav-page pk-page is-visible', null, doc.body);
      const [bg, bar, body, foot] = ['pk-bg', 'nav-page-bar', 'nav-page-body', 'pk-foot'].map((c) => el('div', c, null, page));
      const card = el('article', 'pkc', INSIDE, body);
      const add = el('button', 'home-add', FOOT, foot);
      const flight = cardFlight({
        id, page, bg, fades: [bar, body], card, add, from: home,
        ghost: () => { const g = el('article', 'pkc', INSIDE); el('span', 'day', null, el('div', 'pkc-word', null, g)); return g; },
      });
      return { page, bg, bar, body, card, add, flight, leave: () => flight.leave(() => page.remove()) };
    };
    const live = () => anims.filter((a) => a.on);
    const ofEl = (e) => live().filter((a) => a.el === e).map((a) => [...a.kf.map((k) => k.transform ?? k.opacity), a.o.duration, a.o.delay]);
    const fly = () => doc.querySelectorAll('.pk-fly > .pkc');
    const deck = () => doc.querySelectorAll('.pk-fly > .pk-stack');
    const edges = () => doc.querySelectorAll('.pk-fly > .home-card-wrap');
    const away = () => [list.card, list.add].map((e) => e.classList.contains('is-away'));
    try {
      await fn({ ...ui, doc, anims, live, ofEl, fly, deck, edges, away, list, make, pages: () => doc.querySelectorAll('.pk-page') });
    } finally {
      endFlight();
      doc.createElement = born;
      if (mm === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = mm;
    }
  });
}
const day = (g) => g.querySelector('.pkc-word > span');
/** 每个人都停了、收干净：没有飞的那张，两边的卡和「记一笔」都看得到。 */
const clean = (s, ...ps) => assert.deepEqual([s.fly().length, s.live().length, s.away(), ps.map((p) => p.card.classList.contains('is-away'))], [0, 0, [false, false], ps.map(() => false)]);

test('进去：另画一张从清单的位置滑到里面的位置（520ms），真的两张先藏着；底色先盖上、内容晚一点淡入、日期淡掉；「记一笔」滑到底', (t) => stage(t, async (s) => {
  const p = s.make();
  p.flight.enter();
  const [g] = s.fly();
  assert.deepEqual([s.fly().length, g.parent.getAttribute('aria-hidden'), g.parent.inert, g.parent.parent], [1, 'true', true, p.page], '读屏、手指都碰不到它');
  assert.deepEqual([g.style.left, g.style.top, g.style.width], ['16px', '164px', '408px']);
  assert.deepEqual([s.away(), p.card.classList.contains('is-away')], [[true, true], true]);
  assert.deepEqual(s.ofEl(g), [['translate(0px, 129px) scale(1)', STAY, 520, 0]]);
  assert.equal(s.live().find((a) => a.el === g).o.easing, EASE);
  assert.deepEqual(s.ofEl(p.add), [['translate(0px, -313px) scale(1)', STAY, 520, 0]]);
  assert.deepEqual([s.ofEl(p.bg), s.ofEl(p.bar), s.ofEl(p.body), s.ofEl(day(g))], [[[0, 1, 140, 0]], [[0, 1, 300, 100]], [[0, 1, 300, 100]], [[1, 0, 240, 0]]]);
  assert.ok(s.live().every((a) => a.o.fill === 'both'), '还没开始、播完了都停在那一格');
  assert.deepEqual([s.deck().length, s.ofEl(s.deck()[0]), g.parent.children.indexOf(g)], [1, [[1, 0, 240, 0]], 2], '后面那几条也另画一份，在那张的下面自己淡掉');
  // 卡下面露出的两条边跟着卡一起走，跟后面那几条一起淡掉（留在原地的话，卡一走就露出一大块）
  const [e] = s.edges();
  assert.deepEqual([s.edges().length, g.parent.children.indexOf(e), ['left', 'top', 'width', 'height'].map((k) => e.style[k])], [1, 0, ['16px', '164px', '408px', '218px']]);
  assert.deepEqual(s.ofEl(e), [['translate(0px, 129px) scale(1)', STAY, 520, 0], [1, 0, 240, 0]]);
  await s.live().find((a) => a.el === g).done();
  clean(s, p);
  assert.equal(p.page.classList.contains('is-fade'), false);
}));

test('返回：反过来——从里面那张的位置滑回清单；450ms 时那一页还在，播完才拿掉', (t) => stage(t, async (s) => {
  const p = s.make();
  p.leave();
  const [g] = s.fly();
  assert.deepEqual([g.style.top, p.page.classList.contains('is-visible'), s.away(), p.card.classList.contains('is-away')], ['293px', false, [true, true], true]);
  assert.deepEqual(s.ofEl(g), [['translate(0px, -129px) scale(1)', STAY, 520, 0]]);
  assert.deepEqual(s.ofEl(p.add), [[STAY, 'translate(0px, -313px) scale(1)', 520, 0]]);
  assert.deepEqual([s.ofEl(p.bg), s.ofEl(p.bar), s.ofEl(p.body), s.ofEl(day(g))], [[[1, 0, 300, 100]], [[1, 0, 140, 0]], [[1, 0, 140, 0]], [[0, 1, 240, 0]]]);
  assert.deepEqual(s.ofEl(s.deck()[0]), [[0, 1, 240, 0]], '后面那几条马上开始出现，不等整页');
  assert.deepEqual(s.ofEl(s.edges()[0]), [['translate(0px, -129px) scale(1)', STAY, 520, 0], [0, 1, 240, 0]], '两条边跟着卡回去');
  s.tick(450);
  assert.equal(s.pages().length, 1);
  await s.live().find((a) => a.el === g).done();
  assert.equal(s.pages().length, 0);
  clean(s);
}));

test('返回：里面那张捲到上面看不到了 → 从画面上缘外面滑下来，不是从很远的地方', (t) => stage(t, async (s) => {
  const p = s.make();
  p.card.at = at(-1500);
  p.leave();
  assert.deepEqual(s.ofEl(s.fly()[0]), [['translate(0px, -511px) scale(1)', STAY, 520, 0]]);
}));

test('两边宽度不一样（转了方向）：跟着缩放', (t) => stage(t, async (s) => {
  s.list.card.at = at(293, 30, 204);
  s.make().flight.enter();
  assert.deepEqual(s.ofEl(s.fly()[0]), [['translate(-88px, 129px) scale(0.5)', STAY, 520, 0]]);
}));

test('飞到一半按返回：同一张从现在的位置、现在的深浅接回去，最后只剩清单', (t) => stage(t, async (s) => {
  const p = s.make();
  p.flight.enter();
  const [g] = s.fly();
  const first = s.live();
  g.at = at(200);
  p.add.at = at(700, 16, 408, 56);
  p.bg.style.opacity = '0.6';
  p.bar.style.opacity = '0.3';
  s.deck()[0].style.opacity = '0.8';
  p.leave();
  assert.deepEqual([s.deck().length, s.ofEl(s.deck()[0])], [1, [[0.8, 1, 240, 0]]]);
  assert.deepEqual([s.fly().length, s.fly()[0] === g, first.some((a) => a.on)], [1, true, false], '还是那一张，前一趟都停了');
  assert.deepEqual([s.ofEl(g), s.ofEl(p.bg), s.ofEl(p.body), s.ofEl(day(g))], [[['translate(0px, -93px) scale(1)', STAY, 520, 0]], [[0.6, 0, 300, 100]], [[0.3, 0, 140, 0]], [[0.8, 1, 240, 0]]]);
  await first.find((a) => a.el === g).done();
  assert.equal(s.pages().length, 1, '前一趟的「播完」不算数');
  await s.live().find((a) => a.el === g).done();
  assert.equal(s.pages().length, 0);
  clean(s);
}));

test('返回到一半又点进去：从那张现在的位置接，旧的那一页马上收掉', (t) => stage(t, async (s) => {
  const a = s.make();
  a.leave();
  s.fly()[0].at = at(250);
  a.bg.style.opacity = '0.7';
  a.bar.style.opacity = '0.2';
  s.deck()[0].style.opacity = '0.9';
  a.add.at = at(600, 16, 408, 56);
  const b = s.make();
  b.flight.enter();
  assert.deepEqual([s.pages(), s.fly().length, s.away()], [[b.page], 1, [true, true]]);
  const [g] = s.fly();
  assert.deepEqual([s.ofEl(g), s.ofEl(b.add), s.ofEl(b.bg), s.ofEl(b.body)], [[['translate(0px, 86px) scale(1)', STAY, 520, 0]], [['translate(0px, -280px) scale(1)', STAY, 520, 0]], [[0.7, 1, 140, 0]], [[0.2, 1, 300, 100]]]);
  assert.deepEqual([s.deck().length, s.ofEl(s.deck()[0])], [1, [[0.9, 0, 240, 0]]]);
  await s.live().find((x) => x.el === g).done();
  assert.equal(s.pages().length, 1);
  clean(s, b);
}));

test('返回到一半点进别的 Pocket：旧的收掉，新的从清单那张的位置开始', (t) => stage(t, async (s) => {
  const a = s.make('P');
  a.leave();
  s.fly()[0].at = at(250);
  const b = s.make('Q');
  b.flight.enter();
  assert.deepEqual([s.pages(), s.ofEl(s.fly()[0])], [[b.page], [['translate(0px, 129px) scale(1)', STAY, 520, 0]]]);
}));

test('返回到一半换卡、切分页（endFlight）：马上收掉；没有在返回就不做事，进去到一半的不算', (t) => stage(t, async (s) => {
  const p = s.make();
  p.leave();
  endFlight();
  assert.equal(s.pages().length, 0);
  clean(s);
  endFlight();
  const q = s.make();
  q.flight.enter();
  endFlight();
  assert.equal(s.fly().length, 1);
}));

test('捲动了：马上落地（那张不会跟着内容走）；刚好同时播完也只收一次；监听不会越积越多', (t) => stage(t, async (s) => {
  const [on, off] = [s.doc.addEventListener, s.doc.removeEventListener];
  let n = 0;
  s.doc.addEventListener = (...a) => { n += a[0] === 'scroll' ? 1 : 0; on(...a); };
  s.doc.removeEventListener = (...a) => { n -= a[0] === 'scroll' ? 1 : 0; off(...a); };
  const p = s.make();
  p.flight.enter();
  assert.equal(n, 1);
  const same = s.live().find((a) => a.el === s.fly()[0]).done();
  s.doc.fire('scroll');
  await same;
  clean(s, p);
  assert.equal(n, 0);
  p.leave();
  s.doc.fire('scroll');
  assert.equal(s.pages().length, 0);
  clean(s);
  s.doc.fire('scroll');
}));

test('手机没说播完了（锁屏）：时间到自己收', (t) => stage(t, async (s) => {
  const p = s.make();
  p.flight.enter();
  s.tick(520);
  assert.equal(s.fly().length, 1);
  s.tick(200);
  clean(s, p);
  p.leave();
  assert.deepEqual([s.fly().length, s.ofEl(s.fly()[0])], [1, [['translate(0px, -129px) scale(1)', STAY, 520, 0]]], '再另画一张，不是上一趟那张');
  s.tick(720);
  assert.equal(s.pages().length, 0);
  clean(s);
}));

test('不会动画的旧手机：直接换过去', (t) => stage(t, async (s) => {
  const mk = s.doc.createElement;
  s.doc.createElement = (tag) => { const e = mk(tag); e.animate = undefined; return e; };
  const q = s.make();
  for (const e of [q.add, q.bg, q.bar, q.body]) e.animate = undefined;
  s.doc.createElement = mk;
  q.flight.enter();
  s.tick(720);
  clean(s, q);
}));

for (const [name, opt, home] of [['减少动态效果', { reduce: true }], ['没有原位（不是从清单进来）', {}, null]]) {
  test(`${name}：整页淡入淡出，没有飞的那张，清单照样看得到`, (t) => stage(t, async (s) => {
    const p = home === null ? s.make('P', null) : s.make();
    p.flight.enter();
    assert.deepEqual([p.page.classList.contains('is-fade'), p.page.classList.contains('is-visible'), s.anims.length], [true, true, 0]);
    clean(s, p);
    p.leave();
    assert.deepEqual([p.page.classList.contains('is-fade'), p.page.classList.contains('is-visible'), s.anims.length, s.pages().length], [true, false, 0, 1]);
    s.tick(199);
    assert.equal(s.pages().length, 1, '还没淡完');
    s.tick(101);
    assert.equal(s.pages().length, 0);
    clean(s);
  }, opt));
}

test('进去的时候没有原位、返回时有：照样滑回去', (t) => stage(t, async (s) => {
  s.list.gone = true;
  const p = s.make();
  p.flight.enter();
  assert.ok(p.page.classList.contains('is-fade'));
  s.list.gone = false;
  p.leave();
  assert.deepEqual([s.fly().length, p.page.classList.contains('is-fade')], [1, false], '拿掉淡入淡出，不然整页会一起变淡');
}));

test('被移出、删掉了（清单上没有它、或已经知道不在了）：飞到一半也马上收，整页淡掉', async (t) => {
  for (const how of ['清单上没有', '知道不在了']) {
    await stage(t, async (s) => {
      const p = s.make();
      p.flight.enter();
      s.list.gone = how === '清单上没有';
      let done = 0;
      p.flight.leave(() => { done += 1; p.page.remove(); }, how === '清单上没有');
      clean(s, p);
      assert.deepEqual([p.page.classList.contains('is-fade'), s.pages().length], [true, 1], how);
      endFlight();
      assert.equal(s.pages().length, 0, '换卡、切分页时也收得掉');
      s.tick(1000);
      assert.equal(done, 1, '晚到的计时不能把后来那一趟的记号清掉');
    });
  }
});

test('飞的时候：两条边跟着卡走；另画的那一叠自己不再画边，才不会留一份在原地', () => {
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
  assert.match(css, /\n\.pk-fly > \.pk-stack::before, \.pk-fly > \.pk-stack::after \{ display: none; \}/);
  assert.match(css, /\n\.pk-fly > \* \{ position: absolute; margin: 0; transform-origin: 50% 0; \}/);
});
