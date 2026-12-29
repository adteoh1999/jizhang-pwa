// 卡包页的「Pocket」分段：清单（第 4a 段）。真的卡包页（mountCards）＋真的 store＋假的 api。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountCards } from '../js/ui/cards-page.js';
import { mountPocketPage } from '../js/ui/pocket-page.js';
import { face } from '../js/ui/pocket-sheets.js';
import { writeHidden } from '../js/ui/home.js';
import { popLayer } from '../js/ui/nav.js';
import { fire } from './helpers/fake-dom.js';
import { A, P1, P2, P3, member, pocket, own, flush, makeStore, said, withDom } from './helpers/pocket-ui.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

/** answers：每次 load 依序拿一个：阵列＝拿到这份清单；字串＝失败的 reason；函数＝自己决定。 */
const shownText = (n) => (typeof n === 'string' ? n : n.hidden ? '' : n.children.map(shownText).join(''));

async function page(t, { answers = [], acts = [], rowsOf = () => ({ rows: [], more: false }), realOpen = false, startState = 'idle', eyeOff = false, ...seed }, fn) {
  const clock = { t: Date.parse('2026-12-22T09:00:00.000Z') };
  const { db, store } = await makeStore({ clock, ...seed });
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
    const box = new Map();
    const storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v), removeItem: (k) => box.delete(k) };
    writeHidden(storage, eyeOff);
    const cards = mountCards(screen, store, { storage });
    const loads = [];
    const pulls = [];
    const api = {
      load: async () => {
        loads.push(clock.t);
        assert.ok(answers.length > 0, '多拿了一次清单');
        let a = answers.shift();
        if (typeof a === 'function') a = await a();
        if (typeof a === 'string') return { ok: false, reason: a };
        await store.savePockets({ list: a }, { owner: A });
        return { ok: true };
      },
      act: async (action, args) => (acts.length ? acts.shift()(args) : assert.fail('这里不该送动作')),
      rows: async (id, n, ask) => { // rowsOf 回字串＝没拿到的 reason
        pulls.push([id, n, ask]);
        const r = await rowsOf(id);
        if (typeof r === 'string') return { ok: false, reason: r };
        await store.savePockets({ rows: { [id]: { pocket: store.pocketById(id), key: ask?.key, ...r } } }, { owner: A });
        return { ok: true };
      },
    };
    const syncSubs = [];
    let state = startState;
    const sync = { status: () => ({ state }), subscribe: (f) => { syncSubs.push(f); return () => {}; } };
    const started = [];
    const opened = [];
    const view = mountPocketPage(screen, store, {
      api, sync, cards, onStartSync: () => started.push(1), ...(realOpen ? {} : { onOpen: (id) => opened.push(id) }), now: () => new Date(clock.t),
    });
    const root = dom.doc.querySelector('.pk-root');
    await fn({
      ...ui, db, store, clock, screen, content, cards, loads, pulls, view, started, opened, answers, root,
      text: () => shownText(root),
      // 画面字＋读屏字
      everything: () => [root, ...root.querySelectorAll('*')].flatMap((e) => ['aria-label', 'title', 'alt'].map((k) => e.getAttribute(k) ?? '')).join('\n') + dom.textOf(root),
      go: async (label) => { ui.click('.pk-seg .segment', label); await flush(); },
      syncTo: async (s) => { state = s; for (const f of syncSubs) f({ state: s }); await flush(); },
      rows: () => root.querySelectorAll('.pkc'),
    });
  });
}

test('一开始在「卡片」：一个请求都不送、也不碰卡片的画面；Pocket 的「＋」藏着', async (t) => {
  await page(t, {}, async (p) => {
    const seg = p.dom.doc.querySelector('.pk-seg');
    assert.equal(seg.getAttribute('aria-label'), '卡包显示');
    assert.deepEqual(seg.querySelectorAll('.segment').map((b) => [p.dom.textOf(b), b.getAttribute('aria-checked')]), [['卡片', 'true'], ['Pocket', 'false']]);
    assert.deepEqual(p.screen.children.map((e) => e.className), ['cards-head', 'segmented is-multi pk-seg', 'screen-content', 'pk-root']);
    assert.equal(p.content.hidden, false);
    assert.equal(p.root.hidden, true);
    assert.equal(p.one('.cards-add').getAttribute('aria-label'), '新增');
    p.view.enter();
    await p.syncTo('syncing');
    await p.syncTo('idle');
    p.clock.t += 3600_000;
    p.dom.doc.fire('visibilitychange');
    p.win('online');
    await flush();
    assert.deepEqual([p.loads.length, p.scrolls.length], [0, 0]);
  });
});

test('点「Pocket」：先写「正在读取…」，拿到就换成清单；卡片的内容和「＋」藏起来，点回「卡片」都回来', async (t) => {
  let open;
  const wait = new Promise((r) => { open = r; });
  await page(t, { answers: [() => wait] }, async (p) => {
    await p.go('Pocket');
    assert.equal(p.text(), '正在读取…');
    assert.equal(p.content.hidden, true);
    assert.equal(p.one('.cards-add').getAttribute('aria-label'), '建一个或加入 Pocket');
    open([pocket(P1), pocket(P2, { name: '假家用' })]);
    await flush();
    assert.deepEqual(p.rows().map((r) => p.dom.textOf(r.querySelector('.pkc-strip b'))), ['假旅行', '假家用']);
    assert.ok(!p.text().includes('正在读取'));
    await p.go('卡片');
    assert.deepEqual([p.content.hidden, p.root.hidden], [false, true]);
    assert.equal(p.one('.cards-add').getAttribute('aria-label'), '新增');
  });
});

/** 后面那几条和最前面那张都有的字：名字、右边写什么。 */
const strip = (p, li) => ['b', 'em'].map((s) => p.dom.textOf(li.querySelector(`.pkc-strip ${s}`)));
const names = (p) => p.rows().map((li) => strip(p, li)[0]);
const hit = (li) => li.querySelector('.pkc-hit');
const many = (n) => Array.from({ length: n }, (_, i) => pocket(`dddddddd-0000-4000-8000-0000000000${String(i + 10)}`, { name: `假${i}` }));

test('叠起来：最后一张摊开、其他各一条；点后面的换到最前面，再点才进去；读屏念得出来', async (t) => {
  const list = [pocket(P1), pocket(P2, { name: '假礼物', limit_minor: 3000, members: [member(1, { me: true, spent: null }), member(2, { spent: 7200 })] }), pocket(P3, { name: '假家用' })];
  await page(t, { txs: [own(1)], answers: [list] }, async (p) => {
    await p.go('Pocket');
    const [a, b, c] = p.rows();
    said();
    assert.deepEqual([a, b, c].map((li) => strip(p, li)), [['假旅行', 'RM 965.00'], ['假礼物', '超出 RM 42.00'], ['假家用', 'RM 975.00']]);
    assert.deepEqual([a, b, c].map((li) => [li.classList.contains('is-front'), li.style.getPropertyValue('--i')]), [[false, '0'], [false, '1'], [true, '2']]);
    assert.equal(p.one('.pk-stack').style.getPropertyValue('--n'), '2');
    assert.match(hit(a).getAttribute('aria-label'), /^把假旅行放到最前面/);
    assert.match(hit(c).getAttribute('aria-label'), /^打开假家用/);
    hit(a).focus();
    fire(hit(a), 'click');
    assert.deepEqual([names(p), p.opened], [['假礼物', '假家用', '假旅行'], []]);
    assert.ok(p.rows()[2] === a && a.classList.contains('is-front') && c.classList.contains('is-strip'), '还是同一张');
    assert.equal(p.dom.doc.activeElement, hit(a), '焦点跟着那张');
    assert.equal(said(), '假旅行放到最前面了');
    assert.match(hit(a).getAttribute('aria-label'), /^打开假旅行/);
    fire(hit(a), 'click');
    assert.deepEqual(p.opened, [P1]);
    // 离开再回来、服务器再给一次原本的先后：最前面还是上次用的
    p.answers.push(list);
    await p.go('卡片');
    await p.go('Pocket');
    assert.deepEqual(names(p), ['假礼物', '假家用', '假旅行']);
  });
});

test('换到前面只搬那一张：其他留在原地（换样子的淡入淡出才播得到）；只有 1 个 Pocket 就只有摊开那张', async (t) => {
  await page(t, { answers: [[pocket(P1), pocket(P2), pocket(P3)], [pocket(P3)]] }, async (p) => {
    await p.go('Pocket');
    const list = p.one('.pk-stack');
    const put = list.insertBefore;
    const moved = [];
    // 同真的浏览器：搬过的节点会掉焦点
    list.insertBefore = (el, ref) => { moved.push(p.rows().indexOf(el)); if (el.contains(p.dom.doc.activeElement)) p.dom.doc.activeElement = p.dom.doc.body; return put(el, ref); };
    const btn = hit(p.rows()[1]);
    btn.focus();
    const seen = [];
    Object.defineProperty(list, 'offsetWidth', { get: () => { seen.push(p.rows().map((e) => /is-(strip|front)/.exec(e.className)[1])); return 0; } });
    fire(btn, 'click');
    assert.deepEqual(moved, [1]);
    assert.deepEqual(seen, [['strip', 'front', 'strip']], '搬到最后以后先认得旧样子，再换成摊开：一条的字才会慢慢换过去');
    assert.deepEqual(p.rows().map((e) => e.classList.contains('is-front')), [false, false, true]);
    await p.db.write({ transactions: [own(2)] });
    await p.store.reloadFromDb();
    assert.equal(seen.length, 1, '没换顺序就不用');
    assert.equal(p.dom.doc.activeElement, btn, '焦点放回去');
    p.clock.t += 60_000;
    p.dom.doc.fire('visibilitychange');
    await flush();
    assert.deepEqual([p.rows().length, list.style.getPropertyValue('--n'), p.rows()[0].classList.contains('is-front')], [1, '0', true]);
  });
});

test('多了一个：新的那张先画好才排版，不会从空白慢慢现出来', async (t) => {
  await page(t, { answers: [[pocket(P1)], [pocket(P1), pocket(P2)]] }, async (p) => {
    await p.go('Pocket');
    const seen = [];
    Object.defineProperty(p.one('.pk-stack'), 'offsetWidth', { get: () => { seen.push(p.rows().map((e) => /is-(strip|front)/.test(e.className))); return 0; } });
    p.clock.t += 60_000;
    p.dom.doc.fire('visibilitychange');
    await flush();
    assert.deepEqual(seen, [[true, true]]);
  });
});

/** 每张卡照它现在排第几回位置：后面的 56 一条、窄一点；量得到的位置＝画面上的。 */
function placed(p) {
  const list = p.one('.pk-stack');
  const log = [];
  for (const li of p.rows()) {
    li.getBoundingClientRect = () => {
      const i = list.children.indexOf(li);
      const last = i === list.children.length - 1;
      return { top: 100 + i * 56, bottom: 318 + i * 56, left: last ? 16 : 20, width: last ? 408 : 400, height: 218 };
    };
    li.animate = (f, o) => { log.push({ who: strip(p, li)[0], from: f[0], ms: o.duration }); return { cancel() {}, finished: Promise.resolve() }; };
  }
  return log;
}

test('换到前面的动作：那张从原本的位置淡入放下来，其他的同时补上去，「最近」淡入；减少动态效果只淡入', async (t) => {
  const mm = globalThis.matchMedia;
  for (const reduce of [false, true]) {
    globalThis.matchMedia = (q) => ({ matches: reduce && /reduced-motion/.test(q) });
    try {
      await page(t, { answers: [[pocket(P1, { name: '甲' }), pocket(P2, { name: '乙' }), pocket(P3, { name: '丙' })]] }, async (p) => {
        await p.go('Pocket');
        const log = placed(p);
        const recent = [];
        p.one('.pkl-list').parent.animate = (f, o) => { recent.push([f[0].opacity, f[0].transform, o.duration]); return { cancel() {}, finished: Promise.resolve() }; };
        fire(hit(p.rows()[0]), 'click');
        assert.deepEqual(names(p), ['乙', '丙', '甲']);
        const got = Object.fromEntries(log.map((x) => [x.who, [x.from.opacity, x.from.transform, x.ms]]));
        if (reduce) {
          assert.deepEqual(got, { 甲: [0, undefined, 200] });
          assert.deepEqual(recent, [[0, undefined, 200]]);
        } else {
          assert.deepEqual(got, {
            甲: [0, `translateY(-112px) scale(${400 / 408})`, 500],
            乙: [undefined, 'translateY(56px) scale(1)', 520],
            丙: [undefined, `translateY(56px) scale(${408 / 400})`, 520],
          });
          assert.deepEqual(recent, [[0, 'translateY(8px)', 340]]);
        }
      });
    } finally { if (mm === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = mm; }
  }
});

test('很多个：点了上面那张，它放到最下面、在画面外 → 捲过去看得到', async (t) => {
  await page(t, { answers: [many(20)] }, async (p) => {
    await p.go('Pocket');
    const [a] = p.rows();
    const seen = [];
    a.scrollIntoView = (o) => seen.push([o.block, o.behavior]);
    fire(hit(a), 'click');
    assert.deepEqual(seen, [['nearest', 'smooth']]);
  });
});

test('摊开的那张写哪一期；换月看马来西亚的日期', async (t) => {
  const month = [{ from: null, mode: 'month', starts: null, ends: null, limit_minor: 60000 }];
  await page(t, { answers: [[pocket(P1, { rules: month })], [pocket(P1, { rules: month })]] }, async (p) => {
    await p.go('Pocket');
    const when = () => p.dom.textOf(p.one('.pkc-word'));
    assert.equal(when(), '还有12 月');
    p.clock.t = Date.parse('2026-12-31T16:30:00.000Z'); // 马来西亚是 1 月 1 日 00:30
    await p.go('卡片');
    await p.go('Pocket');
    assert.equal(when(), '还有1 月');
  });
});

test('每张用自己的颜色；别台手机改了颜色，下一次拿到就换，还是同一张', async (t) => {
  const tones = (p) => p.rows().map((li) => /tone-\w+/.exec(li.className)[0]);
  await page(t, { answers: [[pocket(P1), pocket(P2, { color: 'lilac' })], [pocket(P1, { color: 'sky' }), pocket(P2, { color: '没听过' })]] }, async (p) => {
    await p.go('Pocket');
    const was = p.rows();
    assert.deepEqual(tones(p), ['tone-lemon', 'tone-lilac']);
    await p.go('卡片');
    await p.go('Pocket');
    assert.deepEqual(tones(p), ['tone-sky', 'tone-lemon']);
    assert.ok(p.rows().every((li, i) => li === was[i]));
  });
});

test('最前面那张的横条：切进来从左边长；账变了从原本的长度接着长；一样就不动；眼睛开关、减少动态不播', async (t) => {
  const mm = globalThis.matchMedia;
  for (const reduce of [false, true]) {
    const log = [];
    globalThis.matchMedia = (q) => ({ matches: reduce && /reduced-motion/.test(q) });
    try {
      const two = () => [pocket(P1, { members: [member(1, { me: true, spent: null }), member(2, { spent: 0 })] })];
      await page(t, { txs: [own(1, { amount_minor: 25000 })], answers: [two(), two()] }, async (p) => {
        await p.go('Pocket');
        p.rows()[0].querySelector('.pkc-bar').children[0].animate = (f, o) => { log.push([f[0].transform, o.duration]); return { cancel() {} }; };
        await p.db.write({ transactions: [own(2, { amount_minor: 25000 })] });
        await p.store.reloadFromDb();
        await p.store.reloadFromDb();
        p.click('.cards-eye');
        p.click('.cards-eye');
        await p.go('卡片');
        await p.go('Pocket');
      });
    } finally { if (mm === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = mm; }
    assert.deepEqual(log, reduce ? [] : [['translateX(-50%)', 700], ['translateX(-100%)', 700]]);
  }
});

// ---------- 最近 ----------
/** 「最近」每一列：[名字, 小字, 金额, 头像, 按不按得下去]。 */
const recent = (p) => p.root.querySelectorAll('.pkl').map((li) => [...['.pkl-t', '.pkl-s', '.pkl-a', '.pk-av'].map((s) => p.dom.textOf(li.querySelector(s))), li.querySelector('.pkl-in').tagName === 'BUTTON']);
const theirs = (n, o = {}) => ({ id: `11111111-0000-4000-8000-${String(n).padStart(12, '0')}`, no: 2, amount_minor: 500, occurred_on: '2026-12-21', note: '', cat_name: '餐饮', cat_icon: 'food', mark: null, created_at: '2026-12-21T02:00:00.000Z', ...o });

test('最近：最前面那张的最后两笔，我的和别人的一起排；有备注写备注、没有写分类；换到前面就跟着换', async (t) => {
  const rowsOf = (id) => (id === P2 ? { rows: [theirs(1, { note: '假火锅' }), theirs(2, { occurred_on: '2026-12-19' })], more: false } : { rows: [theirs(3, { occurred_on: '2026-12-02', cat_name: '假分类' })], more: false });
  await page(t, { txs: [own(1), own(2, { pocket_id: P2, occurred_on: '2026-12-20' })], answers: [[pocket(P1), pocket(P2, { name: '假礼物' })]], rowsOf }, async (p) => {
    await p.go('Pocket');
    assert.equal(p.dom.textOf(p.one('.pk-h h3')), '最近');
    assert.deepEqual(recent(p), [['假名2', '假火锅', 'RM 5.00', '名', false], ['我', '餐饮', 'RM 10.00', '我', true]]);
    fire(hit(p.rows()[0]), 'click');
    assert.deepEqual(recent(p), [['我', '餐饮', 'RM 10.00', '我', true], ['假名2', '假分类', 'RM 5.00', '名', false]]);
    p.click('.pk-all');
    assert.deepEqual(p.opened, [P1], '看全部＝进去');
  });
});

test('最近：只算现在这一期，日期比这一期晚的也算；手机里存的是上个月的，当还没拿到、会再拿', async (t) => {
  const month = [{ from: null, mode: 'month', starts: null, ends: null, limit_minor: 60000 }];
  const p1 = () => pocket(P1, { rules: month });
  const p2 = () => pocket(P2, { rules: month });
  await page(t, { txs: [own(1, { occurred_on: '2026-11-30' }), own(2, { occurred_on: '2027-01-02', note: '以后的' })], answers: [[p2(), p1()], [p2(), p1()]] }, async (p) => {
    await p.go('Pocket');
    assert.deepEqual(recent(p).map((r) => r[1]), ['以后的']);
    assert.deepEqual(p.pulls.map(([id]) => id), [P1, P2]);
    assert.deepEqual(p.pulls[0].slice(1), [30, { key: '2026-12', after: '2026-12-31', save: true }]);
    p.clock.t = Date.parse('2027-01-01T09:00:00.000Z');
    await p.go('卡片');
    await p.go('Pocket');
    assert.deepEqual(p.pulls.slice(2).map(([id, , ask]) => [id, ask.key]), [[P1, '2027-01'], [P2, '2027-01']], '后面那张存的也是上个月的，一样再拿');
  });
});

test('最近：空的写「还没有人记账」；还没拿到写「正在读取…」；连不上写连不上，我自己的照样看得到', async (t) => {
  let open;
  const wait = new Promise((r) => { open = r; });
  await page(t, { answers: [[pocket(P1)]], rowsOf: async () => { await wait; return { rows: [], more: false }; } }, async (p) => {
    await p.go('Pocket');
    assert.equal(p.dom.textOf(p.one('.pk-none')), '正在读取…');
    open();
    await flush();
    assert.equal(p.dom.textOf(p.one('.pk-none')), '还没有人记账');
  });
  await page(t, { txs: [own(1)], answers: [[pocket(P1)]], rowsOf: () => 'net' }, async (p) => {
    await p.go('Pocket');
    assert.deepEqual([recent(p).length, p.dom.textOf(p.one('.pk-none'))], [1, '连不上，等一下再试']);
  });
  // 只有我、也没有人退出过：没有别人的账可以拿
  await page(t, { answers: [[pocket(P1, { members: [member(1, { me: true, spent: null })] })]] }, async (p) => {
    await p.go('Pocket');
    assert.deepEqual([p.dom.textOf(p.one('.pk-none')), p.pulls.length], ['还没有人记账', 0]);
  });
});

test('最近：自己记的点了开那一笔（跟里面一样）；账变了马上换', async (t) => {
  await page(t, { txs: [own(1), own(2, { amount_minor: 200, occurred_on: '2026-12-19' })], answers: [[pocket(P1)]] }, async (p) => {
    await p.go('Pocket');
    const btn = p.root.querySelectorAll('.pkl-in')[1];
    btn.focus();
    await p.db.write({ transactions: [own(3, { occurred_on: '2026-12-21', note: '新的' })] });
    await p.store.reloadFromDb();
    assert.deepEqual(recent(p).map((r) => r[1]), ['新的', '餐饮']);
    fire(p.root.querySelectorAll('.pkl-in')[1], 'click');
    assert.equal(p.dom.textOf(p.one('.modal-sheet-title')), '编辑');
  });
});

test('最近：重画以后焦点留在同一笔', async (t) => {
  await page(t, { txs: [own(1)], answers: [[pocket(P1)]] }, async (p) => {
    await p.go('Pocket');
    p.root.querySelector('.pkl-in').focus();
    await p.db.write({ transactions: [own(3, { occurred_on: '2026-12-21' })] });
    await p.store.reloadFromDb();
    const [, second] = p.root.querySelectorAll('.pkl-in');
    assert.equal(p.dom.doc.activeElement, second);
    p.one('.pkl-list').replaceChildren = () => assert.fail('一样就不碰节点：读屏念到一半不会断');
    await p.store.reloadFromDb();
    assert.deepEqual(p.logs, []);
  });
});

test('记一笔：记到最前面那张，最上面写着；日期先填今天', async (t) => {
  await page(t, { answers: [[pocket(P1), pocket(P2, { name: '假礼物' })]] }, async (p) => {
    await p.go('Pocket');
    assert.equal(p.dom.textOf(p.one('.pk-root .home-add')), '记一笔');
    p.click('.pk-root .home-add');
    assert.match(p.dom.textOf(p.one('.modal-sheet')), /记到「假礼物」/);
    p.type(p.dom.doc.querySelector('.entry-amount-input'), '12');
    p.click('.modal-sheet-right');
    await flush();
    p.tick(1000);
    await flush();
    assert.deepEqual(p.store.transactions().map((x) => [x.pocket_id, x.amount_minor]), [[P2, 1200]]);
    assert.equal(recent(p)[0][2], 'RM 12.00', '回来就看得到');
  });
});

// ---------- 在背景拿别人的账 ----------
test('拿账：最前面那张先，其他的一个一个拿；拿过的不再拿；重画、同步都不会多拿', async (t) => {
  await page(t, { answers: [[pocket(P1), pocket(P2), pocket(P3)]], rowsOf: () => ({ rows: [], more: false }) }, async (p) => {
    await p.go('Pocket');
    assert.deepEqual(p.pulls.map(([id]) => id), [P3, P2, P1]);
    assert.deepEqual(p.pulls[0].slice(1), [30, undefined], '不重新算的：送出去跟里面一样');
    await p.store.reloadFromDb();
    p.click('.cards-eye');
    await flush();
    assert.equal(p.pulls.length, 3);
    fire(hit(p.rows()[0]), 'click');
    await flush();
    assert.equal(p.pulls.length, 3, '30 秒内拿过');
    p.clock.t += 30_000;
    fire(hit(p.rows()[0]), 'click');
    await flush();
    assert.deepEqual(p.pulls.slice(3).map(([id]) => id), [P2], '超过 30 秒：只更新最前面那张');
  });
});

test('拿账：拿到一半换了一张到前面，下一个就先拿它', async (t) => {
  const gates = [];
  await page(t, { answers: [[...many(3), pocket(P1)]], rowsOf: () => new Promise((r) => { gates.push(() => r({ rows: [], more: false })); }) }, async (p) => {
    await p.go('Pocket');
    fire(hit(p.rows()[2]), 'click');
    gates[0]();
    await flush();
    assert.deepEqual(p.pulls.map(([id]) => id), [P1, many(3)[2].id]);
    while (gates.length) { gates.shift()(); await flush(); }
    assert.equal(p.pulls.length, 4);
  });
});

test('拿账：20 个都没拿到就只送 20 次，不会一直试；没网络、连不上就先停', async (t) => {
  for (const [why, n] of [['error', 20], ['offline', 1], ['net', 1]]) {
    await page(t, { answers: [many(20)], rowsOf: () => why }, async (p) => {
      await p.go('Pocket');
      await p.store.reloadFromDb();
      await flush();
      assert.equal(p.pulls.length, n, why);
    });
  }
});

test('拿账：网络回来就再试；有一个已经不在了，重新拿一次清单', async (t) => {
  let ok = false;
  await page(t, { answers: [[pocket(P1)], [pocket(P1)]], rowsOf: () => (ok ? { rows: [], more: false } : 'net') }, async (p) => {
    await p.go('Pocket');
    ok = true;
    p.win('online');
    await flush();
    assert.deepEqual([p.loads.length, p.pulls.length, p.dom.textOf(p.one('.pk-none'))], [2, 2, '还没有人记账']);
    p.win('online');
    await flush();
    assert.equal(p.loads.length, 2);
  });
  await page(t, { answers: [[pocket(P1)], []], rowsOf: () => 'error' }, async (p) => { // 没拿到的那个后来不在了：网络再断断续续也不会一直重拿
    await p.go('Pocket');
    for (let i = 0; i < 3; i += 1) { p.win('online'); await flush(); }
    assert.equal(p.loads.length, 2);
  });
  await page(t, { answers: [[pocket(P1), pocket(P2)], [pocket(P1)]], rowsOf: (id) => (id === P2 ? 'gone' : { rows: [], more: false }) }, async (p) => {
    await p.go('Pocket');
    assert.deepEqual([p.loads.length, p.rows().length, p.pulls.map(([id]) => id)], [2, 1, [P2, P1]]);
  });
  await page(t, { list: [pocket(P1)], answers: [[]] }, async (p) => { // 最后一个也没了：不再为它送
    await p.go('Pocket');
    assert.deepEqual([p.rows().length, p.pulls.length], [0, 0]);
  });
  await page(t, { answers: [[pocket(P1)], [pocket(P1)]], rowsOf: () => 'gone' }, async (p) => { // 清单里一直还在：只重拿一次，不会没完没了
    await p.go('Pocket');
    assert.deepEqual([p.loads.length, p.pulls.length], [2, 2]);
  });
});

test('拿账：停在「卡片」、锁着屏幕、上面开着面板都不拿；回到清单再拿', async (t) => {
  for (const how of ['tab', 'lock', 'sheet']) {
    let open;
    const wait = new Promise((r) => { open = r; });
    await page(t, { list: [pocket(P1)], answers: [() => wait, [pocket(P1)]], rowsOf: () => ({ rows: [], more: false }) }, async (p) => {
      await p.go('Pocket');
      if (how === 'tab') await p.go('卡片');
      if (how === 'lock') p.dom.doc.hidden = true;
      if (how === 'sheet') p.click('.pk-root .home-add');
      open([pocket(P1)]);
      await flush();
      assert.equal(p.pulls.length, 0, how);
      p.dom.doc.hidden = false;
      if (how === 'sheet') popLayer();
      await p.go('卡片');
      await p.go('Pocket');
      assert.equal(p.pulls.length, 1, how);
    });
  }
});

test('头像的字：中文名字用最后一个中文字，没有中文字的用第一个字；表情不会切坏', async (t) => {
  await withDom(t, (p) => {
    const want = { 小美: '美', 小明: '明', 阿伟: '伟', 玲: '玲', '陈 小强': '强', Danny: 'D', wei: 'w', 'Siti N': 'S', 阿May: '阿', Kelly姐: '姐', 'Ah 明': '明', 陳小強: '強', たろう: 'た', '小美🍋': '美', '小明2': '明', '🍋酸': '酸', '🍋': '🍋', '😀 Ali': '😀', 我: '我' };
    for (const [name, text] of Object.entries(want)) assert.equal(p.dom.textOf(face({ name, color: '0' })), text, name);
  });
});

test('眼睛关掉：画面和读屏都没有金额，横条是空的，也看不出有没有超出；再打开就回来', async (t) => {
  await page(t, { txs: [own(1)], answers: [[pocket(P1), pocket(P2, { limit_minor: 100, name: '假礼物' })]], rowsOf: () => ({ rows: [theirs(1)], more: false }) }, async (p) => {
    await p.go('Pocket');
    assert.match(p.everything(), /\d/);
    p.click('.cards-eye');
    assert.doesNotMatch(p.everything().replace(/假名2/g, ''), /\d/);
    assert.deepEqual(p.rows().map((li) => strip(p, li)[1]), ['RM ••••', 'RM ••••']);
    assert.equal(p.root.querySelectorAll('.is-over').length, 0);
    assert.doesNotMatch(p.everything(), /超/, '读屏也听不出有没有超出');
    assert.equal(p.dom.textOf(p.one('.pkl-a')), 'RM ••••已隐藏');
    p.click('.cards-eye');
    assert.deepEqual([strip(p, p.rows()[1])[1], p.dom.textOf(p.one('.pkl-a'))], ['超出 RM 24.00', 'RM 5.00']);
  });
});

test('一开始就关着眼睛：点进来也没有金额', async (t) => {
  await page(t, { eyeOff: true, txs: [own(1)], list: [pocket(P1)], answers: [[pocket(P1)]] }, async (p) => {
    await p.go('Pocket');
    assert.doesNotMatch(p.everything().replace(/假名2/g, ''), /\d/);
  });
});

test('空的：说明一句、「建一个」「我有邀请码」，按下去开对应的面板', async (t) => {
  await page(t, { answers: [[]] }, async (p) => {
    await p.go('Pocket');
    assert.equal(p.text(), '还没有 Pocket跟朋友一起记，看得到还剩多少建一个我有邀请码');
    p.click('.pk-root button', '建一个');
    assert.equal(p.dom.textOf(p.one('.modal-sheet-title')), '建一个 Pocket');
    popLayer();
    p.tick(1000);
    p.click('.pk-root button', '我有邀请码');
    assert.equal(p.dom.textOf(p.one('.modal-sheet-title')), '加入 Pocket');
  });
});

test('「＋」：先选「建一个」或「我有邀请码」；取消就什么都不开', async (t) => {
  await page(t, { list: [pocket(P1)], answers: [[pocket(P1)]] }, async (p) => {
    await p.go('Pocket');
    for (const [pick, title] of [['建一个', '建一个 Pocket'], ['我有邀请码', '加入 Pocket']]) {
      p.click('.pk-add');
      p.click('.sheet-button', pick);
      await flush();
      assert.equal(p.dom.textOf(p.one('.modal-sheet-title')), title);
      popLayer();
      p.tick(1000);
    }
    p.click('.pk-add');
    p.click('.sheet-cancel');
    await flush();
    assert.equal(p.has('.modal-sheet'), false);
  });
});

test('还没开始同步：请他先开始；按按钮或「＋」都是开始同步；开始之后自己去拿清单', async (t) => {
  await page(t, { owner: null, answers: ['unclaimed', [pocket(P1)]], startState: 'unclaimed' }, async (p) => {
    await p.go('Pocket');
    assert.equal(p.text(), '先开始同步，才能跟别人一起记开始同步');
    p.click('.pk-root button', '开始同步');
    p.click('.pk-add');
    assert.equal(p.started.length, 2);
    assert.equal(p.has('.action-sheet'), false);
    await p.syncTo('unclaimed');
    assert.equal(p.loads.length, 1, '还没开始就不用再问');
    await p.store.setMeta('owner_user_id', A);
    await p.syncTo('syncing');
    assert.equal(p.rows().length, 1, '第一轮同步还在跑就换');
  });
});

test('刚开始同步，第一轮没成功：也会离开「先开始同步」', async (t) => {
  for (const state of ['error', 'offline']) {
    await page(t, { answers: ['unclaimed', 'net'], startState: 'unclaimed' }, async (p) => {
      await p.go('Pocket');
      await p.syncTo(state);
      assert.equal(p.text(), '连不上，等一下再试再试一次', state);
    });
  }
});

test('还没开始同步：同步每跑一轮（先 syncing 再 unclaimed），画面不闪、按钮还是同一颗', async (t) => {
  let wait = null;
  await page(t, { answers: ['unclaimed', async () => { await wait; return 'unclaimed'; }], startState: 'unclaimed' }, async (p) => {
    await p.go('Pocket');
    const btn = p.one('.pk-root button', '开始同步');
    let open;
    wait = new Promise((r) => { open = r; });
    await p.syncTo('syncing');
    assert.equal(p.one('.pk-root button', '开始同步'), btn, '在问的时候也不变');
    open();
    await flush();
    await p.syncTo('unclaimed');
    assert.equal(p.one('.pk-root button', '开始同步'), btn);
  });
});

test('第一次就连不上：写出来、可以再试；登录过期、换了账号各有各的话', async (t) => {
  for (const [reason, say] of [
    ['offline', '连不上，等一下再试'], ['net', '连不上，等一下再试'], ['error', '连不上，等一下再试'],
    ['relogin', '登录已过期，请先在「个人」页「同步」那一列重新登录。'], ['switched', '账号已更换，请重新整理。'],
  ]) {
    await page(t, { answers: [reason, [pocket(P1)]] }, async (p) => {
      await p.go('Pocket');
      assert.equal(p.text(), `${say}再试一次`);
      p.one('.pk-root button', '再试一次').focus();
      p.click('.pk-root button', '再试一次');
      assert.equal(p.text(), '正在读取…');
      await flush();
      assert.equal(p.rows().length, 1);
      assert.ok(p.rows()[0].contains(p.dom.doc.activeElement), '焦点接到清单，不掉回页面开头');
    });
  }
});

test('之前拿过、这次连不上：照样看得到旧的，上面写「上次更新」是几点；连上就不写', async (t) => {
  await page(t, { list: [pocket(P1)], answers: ['net', 'relogin', [pocket(P1)]] }, async (p) => {
    const at = new Date(p.store.pocketsAt());
    const hm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
    p.clock.t += 60_000;
    await p.go('Pocket');
    assert.equal(p.dom.textOf(p.one('.pk-note')), `连不上，上次更新 ${hm}`);
    assert.equal(p.rows().length, 1);
    p.win('online');
    await flush();
    assert.equal(p.dom.textOf(p.one('.pk-note')), '登录已过期，请先在「个人」页「同步」那一列重新登录。');
    await p.go('卡片');
    await p.go('Pocket');
    assert.equal(p.has('.pk-note'), false);
  });
});

test('上次更新不是今天就写日期，昨天也写；不同年才写年份', async (t) => {
  for (const [days, year] of [[1, ''], [8, ''], [11, '2026 年 ']]) { // 从 12 月 22 日往后算，11 天在每个时区都是明年
    await page(t, { list: [pocket(P1)], answers: ['net'] }, async (p) => {
      const at = new Date(p.store.pocketsAt());
      p.clock.t += days * 24 * 3600_000;
      await p.go('Pocket');
      assert.equal(p.dom.textOf(p.one('.pk-note')), `连不上，上次更新 ${year}12 月 ${at.getDate()} 日 ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`);
    });
  }
});

test('回到 App：正在看 Pocket、隔了 30 秒才重拿；在卡片、在别的分页都不拿', async (t) => {
  await page(t, { answers: [[pocket(P1)], [pocket(P1)]] }, async (p) => {
    await p.go('Pocket');
    const back = async (ms) => { p.clock.t += ms; p.dom.doc.fire('visibilitychange'); await flush(); return p.loads.length; };
    assert.equal(await back(29_999), 1);
    p.dom.doc.hidden = true;
    p.dom.doc.visibilityState = 'hidden';
    assert.equal(await back(1), 1, '切走的那一下不拿');
    p.dom.doc.hidden = false;
    p.dom.doc.visibilityState = 'visible';
    assert.equal(await back(0), 2);
    p.screen.hidden = true;
    assert.equal(await back(60_000), 2);
    p.screen.hidden = false;
    await p.go('卡片');
    assert.equal(await back(60_000), 2);
  });
});

test('网络回来：上次没拿到的才重拿', async (t) => {
  await page(t, { answers: ['offline', 'offline', [pocket(P1)]] }, async (p) => {
    await p.go('Pocket');
    await p.go('卡片');
    p.win('online');
    await flush();
    assert.equal(p.loads.length, 1, '没在看就不拿');
    await p.go('Pocket');
    p.win('online');
    await flush();
    assert.equal(p.loads.length, 3);
    p.win('online');
    await flush();
    assert.equal(p.loads.length, 3);
  });
});

test('换新手机：同步下来的账有 Pocket、这台没有清单 → 同步完拿一次；停在「卡片」也会拿；之后不再拿', async (t) => {
  await page(t, { txs: [own(1), own(2, { pocket_id: P2 })], answers: ['net', [pocket(P1)]], startState: 'syncing' }, async (p) => {
    await p.syncTo('syncing');
    assert.equal(p.loads.length, 0);
    await p.syncTo('idle');
    assert.equal(p.loads.length, 1);
    await p.syncTo('idle');
    assert.equal(p.loads.length, 1, '刚失败，30 秒内不再试');
    p.clock.t += 30_000;
    await p.syncTo('idle');
    assert.equal(p.loads.length, 2);
    assert.equal(p.store.pocketById(P1).name, '假旅行');
    // P2 是已经退出的：问过了还是没有，就不会每次同步都问
    p.clock.t += 60_000;
    await p.syncTo('idle');
    assert.equal(p.loads.length, 2);
  });
});

test('有 Pocket 的人每次开 App：第一次同步好就自己拿一次清单，不用点进来（被移出、被删的，首页才不会还写着它）；拿到之后不再拿', async (t) => {
  await page(t, { txs: [own(1), own(2, { pocket_id: P2 })], list: [pocket(P1), pocket(P2, { name: '假家用' })], answers: ['net', [pocket(P1)]], startState: 'syncing' }, async (p) => {
    await p.syncTo('syncing');
    assert.equal(p.loads.length, 0, '还没同步好');
    await p.syncTo('idle');
    assert.equal(p.loads.length, 1);
    await p.syncTo('idle');
    assert.equal(p.loads.length, 1, '刚失败，30 秒内不再试');
    p.clock.t += 30_000;
    await p.syncTo('idle');
    assert.equal(p.loads.length, 2, '上次没拿到，再拿一次');
    assert.equal(p.store.pocketById(P2) ?? null, null, '已经不在里面的拿掉了');
    p.clock.t += 3600_000;
    await p.syncTo('idle');
    assert.equal(p.loads.length, 2, '拿到了就不再拿');
  });
});

test('自己点进来拿过了：之后同步好不用再拿', async (t) => {
  await page(t, { txs: [own(1)], list: [pocket(P1)], answers: [[pocket(P1)]], startState: 'syncing' }, async (p) => {
    await p.go('Pocket');
    assert.equal(p.loads.length, 1);
    p.clock.t += 3600_000;
    await p.syncTo('idle');
    assert.equal(p.loads.length, 1);
  });
});

test('没有 Pocket 的人：同步完不拿；已经删掉的账不算', async (t) => {
  await page(t, { txs: [own(1, { pocket_id: null }), own(3, { pocket_id: P2, deleted: true })], list: [] }, async (p) => {
    await p.syncTo('idle');
    p.clock.t += 3600_000;
    await p.syncTo('idle');
    assert.equal(p.loads.length, 0);
  });
});

test('我记了新的一笔：正在看的那一列马上变，列是同一个（焦点还在）；没在看就不画', async (t) => {
  await page(t, { txs: [own(1)], answers: [[pocket(P1), pocket(P2, { name: '假家用' })]] }, async (p) => {
    await p.go('Pocket');
    const [a, b] = p.rows();
    const btn = a.querySelector('.pkc-hit');
    btn.focus();
    const list = p.root.querySelector('.pk-stack');
    let moved = 0;
    for (const k of ['replaceChildren', 'insertBefore', 'append']) { const put = list[k]; list[k] = (...els) => { moved += 1; return put.apply(list, els); }; }
    await p.db.write({ transactions: [own(2, { amount_minor: 500 })] });
    await p.store.reloadFromDb();
    assert.equal(strip(p, a)[1], 'RM 960.00');
    assert.ok(p.rows()[0] === a && p.rows()[1] === b);
    assert.equal(p.dom.doc.activeElement, btn);
    assert.equal(moved, 0, '真的浏览器里，重放同一批节点会丢焦点');
    // 清单换了顺序、少了一个：留下的还是同一列
    await p.store.savePockets({ list: [pocket(P2, { name: '假家用2' })] }, { owner: A });
    assert.ok(p.rows().length === 1 && p.rows()[0] === b);
    assert.equal(strip(p, b)[0], '假家用2');
  });
});

test('少了最后一个：那一列会不见', async (t) => {
  await page(t, { answers: [[pocket(P1), pocket(P2)]] }, async (p) => {
    await p.go('Pocket');
    await p.store.savePockets({ list: [pocket(P1)] }, { owner: A });
    assert.equal(p.rows().length, 1);
  });
});

test('进场的动画：每次点进来播一次；记了一笔、清单更新都不重播', async (t) => {
  await page(t, { txs: [own(1)], answers: [[pocket(P1)], [pocket(P1)]] }, async (p) => {
    await p.go('Pocket');
    const [li] = p.rows();
    let played = 0;
    li.getBoundingClientRect = () => ({ top: 100, bottom: 200 });
    li.animate = () => { played += 1; return { cancel() {} }; };
    await p.db.write({ transactions: [own(2)] });
    await p.store.reloadFromDb();
    assert.equal(played, 0);
    await p.go('卡片');
    await p.go('Pocket');
    assert.equal(p.rows()[0], li);
    assert.equal(played, 1);
  });
});

test('从别页切回卡包：回到「卡片」、画面在最上面；本来就在「卡片」就不动', async (t) => {
  await page(t, { answers: [[pocket(P1)]] }, async (p) => {
    p.view.enter();
    assert.deepEqual(p.scrolls, []);
    await p.go('Pocket');
    p.view.enter();
    assert.deepEqual([p.content.hidden, p.root.hidden], [false, true]);
    assert.equal(p.dom.doc.querySelectorAll('.pk-seg .segment')[0].getAttribute('aria-checked'), 'true');
    assert.deepEqual(p.scrolls, [[0, 0]]);
  });
});

test('有一个 Pocket 的资料坏了：不会整页当掉，日志只记错误种类', async (t) => {
  await page(t, { answers: [[pocket(P1, { name: '假机密', members: null })]] }, async (p) => {
    await p.go('Pocket');
    assert.deepEqual([p.has('.pk-root .home-add'), p.has('.pk-all'), p.dom.doc.querySelector('.pk-root .pk-stack').style.getPropertyValue('--n')], [false, false, '0']);
    await p.go('卡片');
    assert.equal(p.content.hidden, false);
    assert.deepEqual([...new Set(p.logs)], ['[pocket] 画不出一列：TypeError']);
  });
});

test('app.js：Pocket 挂在卡包页之后；切进卡包先回到「卡片」；用同一个登录的人；离线清单有新档', () => {
  const app = read('../js/app.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  const at = (s) => { const i = app.indexOf(s); assert.ok(i >= 0 && app.indexOf(s, i + 1) < 0, `要刚好一处：${s}`); return i; };
  assert.ok(at('mountPocketPage(') > at('mountCards('));
  assert.match(app, /mountPocketPage\(screens\.get\('cards'\), store, \{/);
  assert.match(app, /const pockets = createPockets\(\{ store, fetchFn, userId: session\.user_id, onPhoto: photoArrived \}\);/, '照片到了，画面上等它的圆圈放上去');
  assert.match(app, /mountPocketPage\(screens\.get\('cards'\), store, \{\s*api: pockets, /, '同一份：个人页换了照片，之前送出的清单不会盖回来');
  assert.ok(at('photosFrom((v) => store.photo(v));') < at('mountSettings('));
  assert.match(app, /mountSettings\([^;]*\bpockets,/);
  assert.match(app, /onStartSync: \(\) => runClaim\(true\)/);
  assert.ok(at("if (id === 'cards') pocketPage.enter();") < at("if (id === 'cards') cards.enter();"));
  assert.ok(at('endFlight();') < at('screens.get(active).hidden = true;') && at('endFlight();') > at('if (id === active) {'), '卡还在飞回来就切分页：先收掉，不然会飞在别页上面');
  const sw = read('../sw.js');
  assert.match(app, /onStartSync: \(\) => runClaim\(true\), onAddCategory/);
  assert.match(app, /retry: async \(\) => \{ await store\.clearSyncErrors\(\{ owner: session\.user_id \}\); await sync\.syncNow\(\); \}/, '退出前再试一次：先清掉记号才会真的再送');
  assert.match(read('../js/ui/pocket-page.js'), /openPocketDetail\(store, id, \{ api, refresh, sync, retry, /, '接到明细页');
  for (const f of ['pocket-page', 'pocket-sheets', 'pocket-detail', 'pocket-card', 'pocket-flight', 'face-photo', 'me-photo', 'avatar-crop']) assert.ok(sw.includes(`./js/ui/${f}.js`), f);
});

// ---------- 第 4b 段 ----------
test('点一列：开那个 Pocket 的明细；关掉后清单照刚拿到的重画（别人花的变了）', async (t) => {
  const p2 = (spent) => pocket(P1, { members: [member(1, { me: true, spent: null }), member(2, { spent })] });
  let spent = 2500;
  await page(t, { answers: [[p2(2500)]], realOpen: true, rowsOf: () => ({ pocket: p2(spent), rows: [], more: false }) }, async (p) => {
    await p.go('Pocket');
    spent = 9900;
    assert.equal(strip(p, p.rows()[0])[1], 'RM 975.00');
    p.one('.pkc-hit').focus();
    p.click('.pkc-hit');
    await flush();
    assert.equal(p.dom.textOf(p.one('.pk-page .nav-page-title')), '假旅行');
    p.click('.pk-page .nav-back');
    assert.equal(strip(p, p.rows()[0])[1], 'RM 901.00');
    assert.equal(p.dom.doc.activeElement, p.one('.pkc-hit'));
  });
});

/** 点进去、返回时的那张卡：清单排在画面里（没给位置的都是 0×0，等于看不到），动画停在半路。 */
const box = (top, height = 218) => ({ left: 16, top, width: 408, height, right: 424, bottom: top + height });
async function flying(t, seed, fn) {
  await page(t, { realOpen: true, ...seed }, async (p) => {
    await p.go('Pocket');
    const mk = p.dom.doc.createElement;
    const moved = [];
    p.dom.doc.createElement = (tag) => { const e = mk(tag); e.animate = () => { moved.push(e); return { cancel() {}, finished: new Promise(() => {}) }; }; return e; };
    const place = (top) => p.rows().forEach((el, i) => { el.getBoundingClientRect = () => box(top + i * 56); });
    place(181);
    p.one('.pk-stack').getBoundingClientRect = () => box(125, 330);
    const add = p.one('.pk-root .home-add');
    const stack = p.one('.pk-stack');
    const away = () => [stack, add].map((e) => e.classList.contains('is-away'));
    await fn({ ...p, place, add, away, moved, fly: () => p.dom.doc.querySelectorAll('.pk-fly > .pkc'), pages: () => p.dom.doc.querySelectorAll('.pk-page').length, back: () => p.click('.pk-page .nav-back') });
  });
}
const two = () => ({ answers: [[pocket(P1, { name: '出去玩' }), pocket(P2, { name: '家用', rules: [{ from: null, mode: 'month', starts: null, ends: null, limit_minor: 60000 }], members: [member(1, { me: true, spent: null }), member(2, { spent: 2500, by: { '2026-12': 2500 } })] })]] });

test('点进去、返回：同一张卡滑过去；清单那张和「记一笔」先藏着，到了就放回来', async (t) => {
  await flying(t, two(), async (p) => {
    let stopped = 0;
    p.rows()[1].getAnimations = () => [{ id: 'stagger', cancel: () => { stopped += 1; } }];
    fire(hit(p.rows()[1]), 'click');
    assert.deepEqual([p.fly().length, p.away(), stopped], [1, [true, true], 1], '还在播的进场动画会让它现出来：停掉');
    assert.equal(p.fly()[0].style.top, '0px', '里面那张的位置');
    const deck = p.dom.doc.querySelector('.pk-fly > .pk-stack');
    assert.deepEqual([deck.querySelectorAll('.pkc').map((e) => p.dom.textOf(e.querySelector('.pkc-strip b'))), ['left', 'top', 'width', 'height'].map((k) => deck.style[k]), deck.style.getPropertyValue('--n')], [['出去玩'], ['16px', '125px', '408px', '330px'], '1'], '后面那几条的一份，叠在原位；最前面那张不算');
    assert.equal(p.dom.doc.querySelectorAll('.pk-fly button').length, 0, '抄出来的不留按钮：键盘按不到');
    assert.match(p.dom.textOf(p.fly()[0].querySelector('.pkc-word')), /^还有12 月/, '跟清单那张一样写着哪一期');
    assert.deepEqual(p.moved.filter((e) => p.fly()[0].contains(e)).map((e) => e.tagName), ['ARTICLE', 'SPAN'], '只有整张和日期在动，横条已经在那里');
    p.tick(700);
    assert.deepEqual([p.fly().length, p.away()], [0, [false, false]]);
    p.place(120);
    p.back();
    assert.deepEqual([p.fly().length, p.fly()[0].style.top, p.away(), p.pages()], [1, '176px', [true, true], 1], '重新量清单那张的位置');
    assert.equal(p.one('.pk-stack .is-front .pkc-hit'), hit(p.rows()[1]), '返回途中按得到清单');
    p.tick(700);
    assert.deepEqual([p.fly().length, p.away(), p.pages()], [0, [false, false], 0]);
  });
});

test('返回到一半换到前面：旧的马上收掉，只剩清单；再点进去、看全部也会飞', async (t) => {
  await flying(t, two(), async (p) => {
    fire(hit(p.rows()[1]), 'click');
    p.tick(700);
    p.back();
    fire(hit(p.rows()[0]), 'click');
    assert.deepEqual([p.fly().length, p.away(), p.pages(), names(p)], [0, [false, false], 0, ['家用', '出去玩']]);
    p.place(181);
    p.click('.pk-all');
    assert.deepEqual([p.fly().length, p.away()], [1, [true, true]]);
  });
});

test('返回到一半按「卡片」：飞的那张马上收掉，不会飘在卡片上面', async (t) => {
  await flying(t, two(), async (p) => {
    fire(hit(p.rows()[1]), 'click');
    p.tick(700);
    p.back();
    await p.go('卡片');
    assert.deepEqual([p.fly().length, p.away(), p.pages()], [0, [false, false], 0]);
  });
});

test('清单那张不在画面里（捲走了）、已经离开这一页：不飞，整页淡入淡出', async (t) => {
  for (const [name, move] of [['在上面', (p) => p.place(-600)], ['在下面', (p) => p.place(900)], ['在别的分页', (p) => { p.screen.hidden = true; }], ['里面把一笔换到别的 Pocket，最前面换了', (p) => p.store.touchPocket(P1)]]) {
    await flying(t, two(), async (p) => {
      fire(hit(p.rows()[1]), 'click');
      p.tick(700);
      const back = p.one('.pk-page .nav-back');
      move(p);
      fire(back, 'click');
      assert.deepEqual([p.fly().length, p.away(), p.pages()], [0, [false, false], 1], name);
      p.tick(400);
      assert.equal(p.pages(), 0);
    });
  }
});

test('里面开着时它不在了：不飞回去，清单照样看得到、按得到', async (t) => {
  let gone = false;
  await flying(t, { answers: [...two().answers, [pocket(P1, { name: '出去玩' })]], rowsOf: () => (gone ? 'gone' : { rows: [], more: false }) }, async (p) => {
    gone = true;
    fire(hit(p.rows()[1]), 'click');
    await flush();
    assert.deepEqual([p.fly().length, p.away().includes(true), names(p)], [0, false, ['出去玩']]);
    assert.ok(p.has('.alert'));
    p.tick(400);
    assert.equal(p.pages(), 0);
  });
});

test('清单还在背景拿账就点进去：先停，回来接着拿', async (t) => {
  const gates = [];
  await page(t, { answers: [[pocket(P1), pocket(P2), pocket(P3)]], realOpen: true, rowsOf: () => new Promise((r) => { gates.push(() => r({ rows: [], more: false })); }) }, async (p) => {
    const all = async () => { while (gates.length) { gates.shift()(); await flush(); } };
    await p.go('Pocket');
    fire(hit(p.rows()[2]), 'click');
    await all();
    assert.deepEqual([...new Set(p.pulls.map(([id]) => id))], [P3], '里面自己会拿它那一个，清单的先停');
    p.click('.pk-page .nav-back');
    await all();
    assert.deepEqual([...new Set(p.pulls.map(([id]) => id))], [P3, P2, P1]);
  });
});

test('背景拿账中途出错：只记错误种类，下次照样去拿', async (t) => {
  let bad = true;
  await page(t, { answers: [[pocket(P1)], [pocket(P1)]], rowsOf: () => { if (bad) throw new TypeError('假旅行 RM 9.00'); return { rows: [], more: false }; } }, async (p) => {
    await p.go('Pocket');
    assert.equal(p.pulls.length, 1);
    assert.ok(p.logs.includes('[pocket] 拿账失败：TypeError'), p.logs.join());
    bad = false;
    p.clock.t += 60_000;
    p.dom.doc.fire('visibilitychange');
    await flush();
    assert.equal(p.pulls.length, 2);
  });
});

test('建好：面板关完就直接进那个 Pocket，不用自己找', async (t) => {
  let id = null;
  await page(t, { list: [pocket(P1)], answers: [[], () => [pocket(id, { name: '出去玩' }), pocket(P1)]], acts: [(args) => { id = args.id; return { ok: true, data: { id } }; }] }, async (p) => {
    await p.go('Pocket');
    p.click('.pk-cta', '建一个');
    const inputs = p.dom.doc.querySelectorAll('.modal-sheet input').filter((e) => e.getAttribute('type') !== 'date');
    ['出去玩', '1000', '甲'].forEach((v, i) => p.type(inputs[i], v));
    p.click('.modal-sheet-right');
    await flush();
    assert.deepEqual(p.opened, [], '等面板收完才进去');
    p.tick(1000);
    await flush();
    assert.deepEqual([p.opened, names(p)], [[id], ['假旅行', '出去玩']], '返回时，刚建好的在最前面');
  });
});

test('用邀请码加入：面板关完就直接进那个 Pocket', async (t) => {
  const mine = pocket(P2, { owner: false, name: '家用' });
  await page(t, { answers: [[], [mine]], acts: [() => ({ ok: true, data: { id: P2 } })] }, async (p) => {
    await p.go('Pocket');
    p.click('.pk-code', '我有邀请码');
    ['ABCDEFGHJK', '甲'].forEach((v, i) => p.type(p.dom.doc.querySelectorAll('.modal-sheet input')[i], v));
    p.click('.modal-sheet-right');
    await flush();
    p.tick(1000);
    await flush();
    assert.deepEqual(p.opened, [P2]);
  });
});

test('建好了但清单拿不到：不硬开一个空的明细', async (t) => {
  await page(t, { answers: [[], 'net'], acts: [() => ({ ok: true, data: {} })] }, async (p) => {
    await p.go('Pocket');
    p.click('.pk-cta', '建一个');
    ['出去玩', '1000', '甲'].forEach((v, i) => p.type(p.dom.doc.querySelectorAll('.modal-sheet input').filter((e) => e.getAttribute('type') !== 'date')[i], v));
    p.click('.modal-sheet-right');
    await flush();
    p.tick(1000);
    await flush();
    assert.deepEqual(p.opened, []);
  });
});

test('读屏：第一次拿清单、按「再试」都说一声结果；自己在后面更新的不说', async (t) => {
  said();
  await page(t, { answers: ['net', [pocket(P1), pocket(P2)], [pocket(P1)]] }, async (p) => {
    await p.go('Pocket');
    assert.equal(said(), '连不上，等一下再试');
    p.click('.pk-cta', '再试一次');
    await flush();
    assert.equal(said(), '有 2 个 Pocket');
    p.clock.t += 60_000;
    p.dom.doc.fire('visibilitychange');
    await flush();
    assert.equal(p.loads.length, 3);
    assert.equal(said(), '');
  });
});

test('连不上那一行旁边有「再试」：按了马上再拿', async (t) => {
  await page(t, { list: [pocket(P1)], answers: ['net', 'net', [pocket(P1)]] }, async (p) => {
    await p.go('Pocket');
    p.click('.pk-retry', '再试');
    await flush();
    assert.equal(p.loads.length, 2);
    assert.ok(p.has('.pk-note'));
    p.one('.pk-retry').focus();
    p.click('.pk-retry', '再试');
    await flush();
    assert.deepEqual([p.loads.length, p.has('.pk-note'), p.has('.pk-retry')], [3, false, false]);
    assert.equal(p.dom.textOf(p.dom.doc.activeElement), 'Pocket', '按钮不见了，焦点放回分段');
  });
});

test('有一个 Pocket 的资料坏掉：只跳过那一列，其他照样看得到', async (t) => {
  await page(t, { answers: [[pocket(P1, { members: null }), pocket(P2, { name: '假家用' })]] }, async (p) => {
    await p.go('Pocket');
    assert.deepEqual(names(p), ['假家用']);
    assert.equal(p.logs.filter((x) => x.includes('画不出一列')).length > 0, true);
    assert.ok(!p.logs.join('').includes('假旅行'), '日志不记名字');
  });
});

// ---------- 样式（那张卡的在 pocket-card.test.js） ----------
test('「卡片｜Pocket」下面多的 2px 只加在 Pocket 这边：卡片清单的位置跟以前一样', () => {
  assert.match(ruleOf('.pk-seg'), /margin: 2px 0 14px;/);
  assert.match(ruleOf('.pk-root'), /padding-top: 2px;/);
});
test('按着会变暗的只有清单的卡：里面那张按不下去', () => {
  assert.match(ruleOf('.pk-stack > .pkc:active'), /filter: brightness\(0\.95\);/);
  assert.doesNotMatch(css, /\n\.pkc:active/);
});
const css = read('../css/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const ruleOf = (sel) => { const all = [...css.replace(/@media \((?:prefers-contrast: more|max-width: 359px)\) \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '').matchAll(/(?<=^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel); assert.equal(all.length, 1, `${sel} 要刚好一条（现在 ${all.length}）`); return all[0][2]; };

test('样式：后面那条的按钮只占看得到的部分；焦点框画在里面；换到前面从上缘中间缩放；捲过去时不被导航挡住', () => {
  assert.equal(ruleOf('.pk-stack.is-away, .home-add.is-away').trim(), 'filter: opacity(0);', '不用 opacity：按钮的 opacity 有 0.12 秒过渡，藏起来、放回来都会慢一拍');
  assert.match(ruleOf('.pkc.is-strip > .pkc-hit'), /bottom: auto;\s*height: var\(--pitch\);/);
  assert.match(ruleOf('.pkc-hit:focus-visible'), /outline-color: var\(--card-ink\);\s*outline-offset: -4px;/, '下缘才不会被下一张盖住；深色的 --ink 压在卡上看不见');
  assert.match(ruleOf('.pkc'), /transform-origin: 50% 0;/);
  assert.match(ruleOf('.pk-stack > .is-front'), /scroll-margin: [^;]*var\(--safe-bottom\)/);
  assert.doesNotMatch(css, /\.pk-g(card|main|name|left|when|bar|top|line|list)\b/, '旧的清单样式没有了');
});

test('样式：一行放不下时「·」不会留在行尾；空的、分段的字级', () => {
  assert.match(ruleOf('.pk-gmeta'), /overflow: hidden/);
  assert.match(ruleOf('.pk-gmeta-in'), /flex-wrap: wrap;[^}]*margin-left: -1em/);
  assert.match(ruleOf('.pk-gmeta-in > .nb::before'), /content: "·";[^}]*position: absolute;[^}]*left: 0;[^}]*width: 1em/);
  assert.match(ruleOf('.pk-seg .segment'), /font-size: min\(0\.8824rem, 42px\)/, '320 宽、最大一档字时「Pocket」不凸出格子（45px 就会）');
  assert.match(ruleOf('.pk-empty .home-empty-icon'), /margin-bottom: 12px/);
  assert.match(ruleOf('.pk-empty .pk-cta svg'), /color: var\(--sel-ink\)/);
});

test('图标：几个人一起；不进分类图标的选单', async () => {
  const { ICON_DATA, CATEGORY_ICON_CHOICES } = await import('../js/ui/icons.js');
  assert.equal(ICON_DATA.people.length, 6);
  assert.ok(!CATEGORY_ICON_CHOICES.includes('people'));
});
