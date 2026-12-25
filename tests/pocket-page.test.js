// 卡包页的「Pocket」分段：清单（第 4a 段）。真的卡包页（mountCards）＋真的 store＋假的 api。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountCards } from '../js/ui/cards-page.js';
import { mountPocketPage } from '../js/ui/pocket-page.js';
import { writeHidden } from '../js/ui/home.js';
import { popLayer } from '../js/ui/nav.js';
import { fire } from './helpers/fake-dom.js';
import { A, P1, P2, P3, member, pocket, own, flush, makeStore, said, withDom } from './helpers/pocket-ui.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

/** answers：每次 load 依序拿一个：阵列＝拿到这份清单；字串＝失败的 reason；函数＝自己决定。 */
const shownText = (n) => (typeof n === 'string' ? n : n.hidden ? '' : n.children.map(shownText).join(''));

async function page(t, { answers = [], acts = [], rowsOf, realOpen = false, startState = 'idle', eyeOff = false, ...seed }, fn) {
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
      rows: async (id) => {
        assert.ok(rowsOf, '这里不该拿账');
        await store.savePockets({ rows: { [id]: rowsOf(id) } }, { owner: A });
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
      ...ui, db, store, clock, screen, content, cards, loads, view, started, opened, answers, root,
      text: () => shownText(root),
      // 画面字＋读屏字
      everything: () => [root, ...root.querySelectorAll('*')].flatMap((e) => ['aria-label', 'title', 'alt'].map((k) => e.getAttribute(k) ?? '')).join('\n') + dom.textOf(root),
      go: async (label) => { ui.click('.pk-seg .segment', label); await flush(); },
      syncTo: async (s) => { state = s; for (const f of syncSubs) f({ state: s }); await flush(); },
      rows: () => root.querySelectorAll('.pk-gcard'),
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
    assert.deepEqual(p.rows().map((r) => p.dom.textOf(r.querySelector('.pk-gname'))), ['假旅行', '假家用']);
    assert.ok(!p.text().includes('正在读取'));
    await p.go('卡片');
    assert.deepEqual([p.content.hidden, p.root.hidden], [false, true]);
    assert.equal(p.one('.cards-add').getAttribute('aria-label'), '新增');
  });
});

test('每一列：还有多少、额度、已花（我的从这台算）、头像、读屏一句话；按下去带那个 id', async (t) => {
  const list = [
    pocket(P1, { members: [member(1, { spent: 2500, name: 'Bo' }), member(2, { me: true, spent: null, name: '甲' }), member(3, { left: true, spent: 500, name: '乙' })] }),
    pocket(P2, { name: '假礼物', limit_minor: 3000, members: [member(1, { me: true, spent: null }), member(2, { spent: 7200 })] }),
  ];
  await page(t, { txs: [own(1), own(2, { pocket_id: null })], answers: [list] }, async (p) => {
    await p.go('Pocket');
    const [a, b] = p.rows();
    const part = (li, sel) => p.dom.textOf(li.querySelector(sel));
    assert.deepEqual(['.pk-gleft', '.pk-gmeta', '.rg-mid b', '.rg-mid small'].map((s) => part(a, s)), ['还有 RM 960.00', '额度 RM 1,000.00已花 RM 40.00', '4%', '']);
    assert.deepEqual(['.pk-gleft', '.rg-mid b'].map((s) => part(b, s)), ['超出 RM 42.00', '240%']);
    assert.deepEqual([a, b].map((li) => li.querySelector('.pk-gleft').classList.contains('is-over')), [false, true]);
    // 我排第一个（比我早加入的也排后面）；已经退出的不列
    assert.deepEqual(a.querySelectorAll('.pk-av').map((e) => [e.className, p.dom.textOf(e)]), [['pk-av pk-c is-me', '我'], ['pk-av pk-c is-0', 'B']]);
    assert.equal(a.querySelector('.pk-gmain').getAttribute('aria-label'), '假旅行，还有 RM 960.00，额度 RM 1,000.00，已花 RM 40.00，一起记的有：我、Bo');
    assert.equal(b.querySelector('.pk-gmain').getAttribute('aria-label'), '假礼物，超出 RM 42.00，额度 RM 30.00，已花 RM 72.00，一起记的有：我、假名2');
    fire(b.querySelector('.pk-gmain'), 'click');
    assert.deepEqual(p.opened, [P2]);
  });
});

test('分期的多一行写哪一期；钱和圆环只算现在这一期；结束了写「剩下」；读屏多念期别；不重新算的不多', async (t) => {
  const month = [{ from: null, mode: 'month', starts: null, ends: null, limit_minor: 60000 }];
  const trip = (starts, ends) => [{ from: null, mode: 'custom', starts, ends, limit_minor: 80000 }];
  const him = (by) => [member(1, { me: true, spent: null, by: null }), member(2, { spent: 99900, by, name: '小明' })];
  const list = [
    pocket(P1, { name: '家用', limit_minor: 60000, rules: month, members: him({ '2026-11': 90000, '2026-12': 3000 }) }),
    pocket(P2, { name: '跨年', limit_minor: 80000, rules: trip('2026-12-20', '2026-12-26'), members: him({ '2026-12-20': 23000 }) }),
    pocket(P3, { name: '出去玩', limit_minor: 80000, rules: trip('2026-12-10', '2026-12-14'), members: him({ '2026-12-10': 10000 }) }),
  ];
  await page(t, { txs: [own(1), own(2, { occurred_on: '2026-11-30', amount_minor: 7 })], answers: [list] }, async (p) => {
    await p.go('Pocket');
    const lines = p.rows().map((li) => li.querySelectorAll('.pk-gmeta-in').map((e) => e.querySelectorAll('.nb').map((x) => p.dom.textOf(x))));
    assert.deepEqual(lines, [
      [['12 月'], ['额度 RM 600.00', '已花 RM 40.00']], [['12 月 20–26 日', '还剩 5 天'], ['额度 RM 800.00', '已花 RM 230.00']], [['12 月 10–14 日', '结束了'], ['额度 RM 800.00', '已花 RM 100.00']],
    ]);
    assert.deepEqual(p.rows().map((li) => p.dom.textOf(li.querySelector('.pk-gleft'))), ['还有 RM 560.00', '还有 RM 570.00', '剩下 RM 700.00']);
    assert.equal(p.rows()[1].querySelector('.pk-gmain').getAttribute('aria-label'), '跨年，12 月 20–26 日，还剩 5 天，还有 RM 570.00，额度 RM 800.00，已花 RM 230.00，一起记的有：我、小明');
  });
  await page(t, { answers: [[pocket(P1)]] }, async (p) => {
    await p.go('Pocket');
    assert.equal(p.rows()[0].querySelectorAll('.pk-gmeta-in').filter((e) => !e.hidden).length, 1);
  });
  await page(t, { answers: [[pocket(P1, { rules: month })]] }, async (p) => { // 换月看马来西亚的日期（这时是 1 月 1 日 00:30）
    p.clock.t = Date.parse('2026-12-31T16:30:00.000Z');
    await p.go('Pocket');
    assert.equal(p.dom.textOf(p.rows()[0].querySelector('.pk-gmeta-in')), '1 月');
  });
});

test('头像：最多 4 个；5 个人以上放 3 个再写「+几」；刚好花完不算超出；表情名字不会切坏', async (t) => {
  const many = (n) => Array.from({ length: n }, (_, i) => member(i + 1, i === 0 ? { me: true, spent: null } : { name: i === 1 ? '🍋酸' : `丙${i}`, spent: 0 }));
  await page(t, { answers: [[pocket(P1, { members: many(4) }), pocket(P2, { members: many(8) }), pocket(P3, { limit_minor: 700, members: [member(1, { me: true, spent: null }), member(2, { spent: 700 })] })]] }, async (p) => {
    await p.go('Pocket');
    const [a, b, c] = p.rows();
    const av = (li) => li.querySelectorAll('.pk-av').map((e) => p.dom.textOf(e));
    assert.deepEqual(av(a), ['我', '🍋', '丙', '丙']);
    assert.deepEqual(av(b), ['我', '🍋', '丙', '+5']);
    assert.ok(b.querySelector('.pk-gmain').getAttribute('aria-label').includes('丙7'), '读屏念全部的人');
    assert.equal(p.dom.textOf(c.querySelector('.pk-gleft')), '还有 RM 0.00');
    assert.equal(p.dom.textOf(c.querySelector('.rg-mid b')), '100%');
  });
});

test('眼睛关掉：画面和读屏都没有金额、百分比，也看不出有没有超出；再打开就回来', async (t) => {
  await page(t, { txs: [own(1)], answers: [[pocket(P1), pocket(P2, { limit_minor: 100, name: '假礼物' })]] }, async (p) => {
    await p.go('Pocket');
    assert.match(p.everything(), /\d/);
    p.click('.cards-eye');
    assert.doesNotMatch(p.everything().replace(/假名2/g, ''), /\d/);
    assert.deepEqual(p.rows().map((r) => p.dom.textOf(r.querySelector('.pk-gleft'))), ['还有 RM ••••', '还有 RM ••••']);
    assert.equal(p.root.querySelectorAll('.is-over').length, 0);
    assert.doesNotMatch(p.everything(), /超/, '读屏也听不出有没有超出');
    assert.equal(p.rows()[0].querySelector('.pk-gmain').getAttribute('aria-label'), '假旅行，金额已隐藏，一起记的有：我、假名2');
    p.click('.cards-eye');
    assert.equal(p.dom.textOf(p.rows()[1].querySelector('.pk-gleft')), '超出 RM 24.00');
    assert.match(p.everything(), /支出已超过额度/);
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
    const btn = a.querySelector('.pk-gmain');
    btn.focus();
    const list = p.root.querySelector('.pk-glist');
    const put = list.replaceChildren;
    let moved = 0;
    list.replaceChildren = (...els) => { moved += 1; put.apply(list, els); };
    await p.db.write({ transactions: [own(2, { amount_minor: 500 })] });
    await p.store.reloadFromDb();
    assert.equal(p.dom.textOf(a.querySelector('.pk-gleft')), '还有 RM 960.00');
    assert.ok(p.rows()[0] === a && p.rows()[1] === b);
    assert.equal(p.dom.doc.activeElement, btn);
    assert.equal(moved, 0, '真的浏览器里，重放同一批节点会丢焦点');
    // 清单换了顺序、少了一个：留下的还是同一列
    await p.store.savePockets({ list: [pocket(P2, { name: '假家用2' })] }, { owner: A });
    assert.ok(p.rows().length === 1 && p.rows()[0] === b);
    assert.equal(p.dom.textOf(b.querySelector('.pk-gname')), '假家用2');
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
  assert.match(app, /createPockets\(\{ store, fetchFn[^}]*userId: session\.user_id \}\)/);
  assert.match(app, /onStartSync: \(\) => runClaim\(true\)/);
  assert.ok(at("if (id === 'cards') pocketPage.enter();") < at("if (id === 'cards') cards.enter();"));
  const sw = read('../sw.js');
  assert.match(app, /onStartSync: \(\) => runClaim\(true\), onAddCategory/);
  assert.match(app, /retry: async \(\) => \{ await store\.clearSyncErrors\(\{ owner: session\.user_id \}\); await sync\.syncNow\(\); \}/, '退出前再试一次：先清掉记号才会真的再送');
  assert.match(read('../js/ui/pocket-page.js'), /openPocketDetail\(store, id, \{ api, refresh, sync, retry, /, '接到明细页');
  for (const f of ['pocket-page', 'pocket-sheets', 'pocket-detail']) assert.ok(sw.includes(`./js/ui/${f}.js`), f);
});

// ---------- 第 4b 段 ----------
test('点一列：开那个 Pocket 的明细；关掉后清单照刚拿到的重画（别人花的变了）', async (t) => {
  const p2 = (spent) => pocket(P1, { members: [member(1, { me: true, spent: null }), member(2, { spent })] });
  await page(t, { answers: [[p2(2500)]], realOpen: true, rowsOf: () => ({ pocket: p2(9900), rows: [], more: false }) }, async (p) => {
    await p.go('Pocket');
    assert.match(p.text(), /还有 RM 975\.00/);
    p.one('.pk-gmain').focus();
    p.click('.pk-gmain');
    await flush();
    assert.equal(p.dom.textOf(p.one('.pk-page .nav-page-title')), '假旅行');
    p.click('.pk-page .nav-back');
    assert.match(p.text(), /还有 RM 901\.00/);
    assert.equal(p.dom.doc.activeElement, p.one('.pk-gmain'));
  });
});

test('建好：面板关完就直接进那个 Pocket，不用自己找', async (t) => {
  let id = null;
  await page(t, { answers: [[], () => [pocket(id, { name: '出去玩' })]], acts: [(args) => { id = args.id; return { ok: true, data: { id } }; }] }, async (p) => {
    await p.go('Pocket');
    p.click('.pk-cta', '建一个');
    const inputs = p.dom.doc.querySelectorAll('.modal-sheet input').filter((e) => e.getAttribute('type') !== 'date');
    ['出去玩', '1000', '甲'].forEach((v, i) => p.type(inputs[i], v));
    p.click('.modal-sheet-right');
    await flush();
    assert.deepEqual(p.opened, [], '等面板收完才进去');
    p.tick(1000);
    await flush();
    assert.deepEqual(p.opened, [id]);
  });
});

test('用邀请码加入：面板关完就直接进那个 Pocket', async (t) => {
  const theirs = pocket(P2, { owner: false, name: '家用' });
  await page(t, { answers: [[], [theirs]], acts: [() => ({ ok: true, data: { id: P2 } })] }, async (p) => {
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
    assert.deepEqual(p.rows().map((li) => p.dom.textOf(li.querySelector('.pk-gname'))), ['假家用']);
    assert.equal(p.logs.filter((x) => x.includes('画不出一列')).length > 0, true);
    assert.ok(!p.logs.join('').includes('假旅行'), '日志不记名字');
  });
});

// ---------- 样式 ----------
const css = read('../css/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const plain = css.replace(/@media \(prefers-contrast: more\) \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, ''); // 增加对比度的另外查
const ruleOf = (sel) => { const all = [...plain.matchAll(/(?<=^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel); assert.equal(all.length, 1, `${sel} 要刚好一条（现在 ${all.length}）`); return all[0][2]; };
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const RIM = '#FBFCF6'; // 圆环、横条的白底，头像外面那圈
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// 头像、圆环每一段、清单横条都用 .pk-c 给的 --who
const colorOf = (k) => ruleOf(`.pk-c.is-${k}`);
const who = (r, k = '') => new RegExp(`--who${k}: (#[0-9A-F]{6});`).exec(r)?.[1];
test('成员颜色：用户挑的甲，每个颜色上面的字都看得清（≥ 4.5）；0–6 跟 memberColor 回的一样多', () => {
  const want = { 0: '#2396A9', 1: '#E06600', 2: '#982DEC', 3: '#057558', 4: '#7A7AF5', 5: '#2B9F4A', 6: '#1A67C2', me: '#282828' };
  for (const [k, bg] of Object.entries(want)) {
    const r = colorOf(k);
    assert.deepEqual([who(r), contrast(bg, who(r, '-ink')) >= 4.5, contrast(bg, RIM) >= 3], [bg, true, true], `${k}：${r}`);
  }
  assert.equal(who(colorOf('me'), '-ink'), '#E7FE54');
  assert.equal((css.match(/\n\.pk-c\.is-\d \{/g) || []).length, 7);
  assert.match(ruleOf('.pk-av'), /background: var\(--who\);\s*color: var\(--who-ink\);/);
});

test('退出的人：同一个颜色混一半白（不变灰），字一律深色、看得清；写在每个人的颜色后面', () => {
  for (let k = 0; k < 7; k += 1) {
    const r = colorOf(k);
    const half = `#${[1, 3, 5].map((i) => Math.round((parseInt(who(r).slice(i, i + 2), 16) + 255) / 2).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    assert.equal(who(r, '-pale'), half, String(k));
    assert.ok(contrast(half, '#141414') >= 4.5, String(k));
  }
  assert.equal(colorOf('left').trim(), '--who: var(--who-pale); --who-ink: #141414;');
  assert.ok(css.indexOf('\n.pk-c.is-left {') > css.indexOf('\n.pk-c.is-6 {'));
});

test('Pocket 卡上的次要字压在 6 个颜色最暗的那一站都看得清；圆环白底三块一样', () => {
  const RGB = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const a = Number(/--tone-ink-2: rgba\(40, 40, 40, (0\.\d+)\)/.exec(ruleOf('.pk-tone'))[1]);
  const tones = [...css.matchAll(/\n\.tone-\w+ \{[^}]*--tone-3: (#[0-9A-F]{6});/g)].map((m) => m[1]);
  assert.equal(tones.length, 6);
  for (const bg of tones) {
    const ink = `#${RGB(bg).map((c) => Math.round(40 * a + c * (1 - a)).toString(16).padStart(2, '0')).join('')}`;
    assert.ok(contrast(ink, bg) >= 4.5, `${bg}：${contrast(ink, bg)}`);
  }
  assert.deepEqual([...css.matchAll(/--pk-rim: ([^;]+);/g)].map((m) => m[1]), [RIM, RIM, RIM]);
});

test('样式：超出的字在浅色、两块深色都有颜色；一行放不下时「·」不会留在行尾；清单不会被长名字撑宽；增加对比度有线', () => {
  assert.deepEqual([...css.matchAll(/--pk-over: ([^;]+);/g)].map((m) => m[1]), ['var(--over-text)', 'var(--red-text)', 'var(--red-text)']);
  assert.deepEqual([...css.matchAll(/--ring-pk-from: ([^;]+);/g)].map((m) => m[1]), ['#B0B1AD', '#BFE8EC', '#BFE8EC'], 'Pocket 清单的小圆环在米白卡上，起点的灰跟统计页（青色卡）不同；不透明');
  assert.match(css, /\n\.rg-pk \{ --ring-from: var\(--ring-pk-from\);/);
  for (const sel of ['.pk-gleft.is-over', '.rg-pk.is-over .rg-mid b']) assert.match(ruleOf(sel), /color: var\(--pk-over\)/);
  assert.match(ruleOf('.pk-gmeta'), /overflow: hidden/);
  assert.match(ruleOf('.pk-gmeta-in'), /flex-wrap: wrap;[^}]*margin-left: -1em/);
  assert.match(ruleOf('.pk-gmeta-in > .nb::before'), /content: "·";[^}]*position: absolute;[^}]*left: 0;[^}]*width: 1em/);
  assert.match(ruleOf('.pk-glist'), /grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(ruleOf('.pk-gname'), /text-overflow: ellipsis/);
  assert.match(ruleOf('.pk-seg .segment'), /font-size: min\(0\.8824rem, 42px\)/, '320 宽、最大一档字时「Pocket」不凸出格子（45px 就会）');
  assert.match(ruleOf('.pk-empty .home-empty-icon'), /margin-bottom: 12px/);
  assert.match(ruleOf('.pk-av'), /font: 700 11\.44px\/1 /, '样稿：26 × .44');
  assert.match(ruleOf('.pk-av.is-more'), /font-size: 10\.4px/, '样稿：26 × .4');
  assert.match(ruleOf('.pk-empty .pk-cta svg'), /color: var\(--sel-ink\)/);
  const more = [...css.matchAll(/@media \(prefers-contrast: more\) \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => m[1]).join('\n');
  assert.match(more, /\.pk-gcard \{ box-shadow: 0 0 0 1px var\(--ink-2\); \}/);
  assert.match(more, /\.rg-pk \{ --ring-track: var\(--ring-s-track-hc\); \}/);
});

test('图标：几个人一起；不进分类图标的选单', async () => {
  const { ICON_DATA, CATEGORY_ICON_CHOICES } = await import('../js/ui/icons.js');
  assert.equal(ICON_DATA.people.length, 6);
  assert.ok(!CATEGORY_ICON_CHOICES.includes('people'));
});
