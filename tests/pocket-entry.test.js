// Pocket 第 4b 段：编辑面板多一列「Pocket」、从 Pocket 里记一笔、首页那一列写出 Pocket 的名字。
// 面板用假 DOM＋真的 store；首页的列在 mountHome 的闭包里，只能测抽出来的小函数＋读原始码，画面另外用真浏览器看。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openEntrySheet } from '../js/ui/entry-sheet.js';
import { pocketNameOf, rowNote } from '../js/ui/home.js';
import { depth } from '../js/ui/nav.js';
import { fire } from './helpers/fake-dom.js';
import { css, light, mediaDark, attrDark, blockAfter } from './helpers/css-tokens.js';
import { contrast, parse } from './helpers/contrast.js';
import { P1, P2, P3, pocket, own, flush, makeStore, withDom } from './helpers/pocket-ui.js';

const TWO = [pocket(P1, { name: '出去玩' }), pocket(P2, { name: '家用' })];

/** tx＝要编辑的那笔（没有＝新增）；opts＝openEntrySheet 的其他选项。 */
async function sheet(t, { tx = null, list = TWO, ...opts }, fn) {
  const clock = { t: Date.parse('2026-12-22T09:00:00.000Z') };
  const { store } = await makeStore({ clock, list, txs: tx ? [tx] : [] });
  await withDom(t, async (ui) => {
    openEntrySheet(store, { ...(tx ? { transaction: store.transactions()[0] } : {}), ...opts });
    const row = () => ui.dom.doc.querySelectorAll('.modal-sheet .entry-row').find((e) => ui.dom.textOf(e).startsWith('Pocket'));
    const sel = () => ui.dom.doc.querySelector('.modal-sheet select');
    await fn({
      ...ui, store, row, sel,
      pick: (v) => { assert.ok(ui.dom.reachable(sel()), '选单要看得到'); sel().value = v; fire(sel(), 'change'); },
      save: async () => { ui.click('.modal-sheet-right'); await flush(); },
      amount: (v) => ui.type(ui.dom.doc.querySelector('.entry-amount-input'), v),
      saved: () => store.transactions()[0],
      day: (v) => { const el = ui.dom.doc.querySelector('.modal-sheet input[type="date"]') ?? ui.live('.modal-sheet input').find((e) => e.getAttribute('type') === 'date'); el.value = v; fire(el, 'input'); fire(el, 'change'); },
    });
  }, clock.t);
}

// ---------- 编辑面板那一列 ----------
test('编辑一笔支出：日期、备注下面多一列「Pocket」，选单是「不放」＋每个 Pocket；现在在哪个就选着哪个', async (t) => {
  await sheet(t, { tx: own(1) }, async (p) => {
    const rows = p.dom.doc.querySelectorAll('.modal-sheet .entry-list .entry-row');
    assert.equal(rows.length, 3);
    assert.equal(rows[2], p.row(), '在最下面');
    assert.deepEqual(p.sel().options.map((o) => [o.value, p.dom.textOf(o)]), [['', '不放'], [P1, '出去玩'], [P2, '家用']]);
    assert.equal(p.sel().value, P1);
    const label = p.row().querySelector('label');
    assert.deepEqual([p.dom.textOf(label), label.getAttribute('for')], ['Pocket', p.sel().id], '点「Pocket」两个字也开得了选单、读屏念得出是什么');
  });
});

test('换到别的 Pocket、换成「不放」：存好就跟着变；没动过的不碰', async (t) => {
  await sheet(t, { tx: own(1) }, async (p) => { p.pick(P2); await p.save(); assert.equal(p.saved().pocket_id, P2); });
  await sheet(t, { tx: own(1) }, async (p) => { p.pick(''); await p.save(); assert.equal('pocket_id' in p.saved(), false); });
  await sheet(t, { tx: own(1) }, async (p) => {
    p.amount('99');
    await p.save();
    assert.deepEqual([p.saved().pocket_id, p.saved().amount_minor, 'pocket_set' in p.saved()], [P1, 9900, false]);
  });
  const free = own(1);
  delete free.pocket_id;
  await sheet(t, { tx: free }, async (p) => {
    assert.equal(p.sel().value, '');
    p.pick(P2);
    await p.save();
    assert.equal(p.saved().pocket_id, P2);
  });
});

test('那一笔的 Pocket 已经删了、拿不到：写「不放」，但没动它就不改', async (t) => {
  await sheet(t, { tx: own(1, { pocket_id: P3 }) }, async (p) => {
    assert.equal(p.sel().value, '');
    p.amount('99');
    await p.save();
    assert.deepEqual([p.saved().pocket_id, p.saved().amount_minor], [P3, 9900]);
  });
});

test('改成收入：这一列藏起来，存的时候从 Pocket 拿出来；切回支出又看得到、选的还在', async (t) => {
  await sheet(t, { tx: own(1) }, async (p) => {
    p.pick(P2);
    p.click('.segment', '收入');
    assert.equal(p.row().hidden, true);
    p.click('.segment', '支出');
    assert.deepEqual([p.row().hidden, p.sel().value], [false, P2]);
    p.click('.segment', '收入');
    await p.save();
    assert.deepEqual([p.saved().kind, 'pocket_id' in p.saved()], ['income', false]);
  });
});

test('本来是收入的：这一列一开始就藏着', async (t) => {
  await sheet(t, { tx: own(1, { kind: 'income', category_id: 'salary', pocket_id: undefined }) }, async (p) => assert.equal(p.row().hidden, true));
});

test('换过 Pocket 直接关：会问要不要放弃；选回原本那个＝没动，直接关', async (t) => {
  await sheet(t, { tx: own(1) }, async (p) => {
    p.pick(P2);
    p.click('.modal-sheet-left');
    await flush();
    assert.ok(p.has('.action-sheet .sheet-title', '放弃这次修改？'));
    p.click('.sheet-cancel');
    await flush();
    p.pick(P1);
    p.click('.modal-sheet-left');
    await flush();
    assert.equal(depth(), 0);
  });
});

test('一个 Pocket 都没有：编辑面板跟以前一样，没有这一列；平常按「记一笔」也没有', async (t) => {
  await sheet(t, { tx: own(1), list: [] }, async (p) => {
    assert.deepEqual([p.sel(), p.dom.doc.querySelectorAll('.modal-sheet .entry-list .entry-row').length], [null, 2]);
    p.amount('99');
    await p.save();
    assert.equal(p.saved().pocket_id, P1, '不认得的照旧留着');
  });
  await sheet(t, {}, async (p) => assert.equal(p.sel(), null));
});

// ---------- 从 Pocket 里记一笔 ----------
test('从 Pocket 里记：最上面写「记到「出去玩」」，没有支出／收入可选，存的时候带着编号', async (t) => {
  await sheet(t, { pocket: { id: P1, name: '出去玩' } }, async (p) => {
    assert.equal(p.dom.textOf(p.one('.modal-sheet .entry-day')), '记到「出去玩」');
    assert.equal(p.one('.modal-sheet').getAttribute('aria-describedby'), p.one('.modal-sheet .entry-day').id, '读屏一打开就念得到');
    assert.equal(p.has('.modal-sheet .segment'), false);
    assert.equal(p.sel(), null);
    p.amount('12.5');
    await p.save();
    assert.deepEqual([p.saved().pocket_id, p.saved().kind, p.saved().amount_minor], [P1, 'expense', 1250]);
  });
});

test('从 Pocket 里记：日期不是今天就在最上面多写那天，改日期跟着变、改回今天就拿掉；不是今年才写年份；清空就不写', async (t) => {
  await sheet(t, { pocket: { id: P1, name: '出去玩' }, date: '2026-12-28' }, async (p) => {
    const pill = p.one('.modal-sheet .entry-day');
    const read = () => p.dom.textOf(pill);
    assert.equal(read(), '记到「出去玩」12 月 28 日');
    assert.deepEqual(pill.querySelectorAll('.pk-gmeta-in > .nb').map((e) => p.dom.textOf(e)), ['记到「出去玩」', '12 月 28 日'], '两块：中间的点跟清单同一套样式，换行时点不见');
    assert.equal(p.dom.textOf(pill.querySelector('.entry-day-end')), '」');
    assert.ok(pill.classList.contains('is-pocket'));
    p.day('2027-01-03');
    assert.equal(read(), '记到「出去玩」2027 年 1 月 3 日');
    p.day('2026-12-22');
    assert.equal(read(), '记到「出去玩」');
    p.day('2026-12-21');
    assert.equal(read(), '记到「出去玩」12 月 21 日');
    p.day('');
    assert.equal(read(), '记到「出去玩」');
    assert.equal(pill.hidden, false, '记到哪里还是要看得到');
  });
  await sheet(t, { pocket: { id: P1, name: '出去玩' }, date: '2026-12-28' }, async (p) => {
    p.click('.modal-sheet-left');
    await flush();
    assert.equal(depth(), 0, '先填好的日期没动过：不问「放弃」');
  });
});

test('从 Pocket 里记：note 说的那句写在日期下面，读屏听得到；没有就不占位置；首页记的、编辑旧账没有这一行', async (t) => {
  const asked = [];
  const note = (day) => { asked.push(day); return day === '2026-12-30' ? '这一期到 12 月 28 日，这天的账会算进下一期' : ''; };
  await sheet(t, { pocket: { id: P1, name: '出去玩', note }, date: '2026-12-28' }, async (p) => {
    const line = p.dom.doc.querySelector('.modal-sheet .entry-late');
    assert.deepEqual([line.hidden, asked], [true, ['2026-12-28']]);
    p.day('2026-12-30');
    assert.deepEqual([line.hidden, p.dom.textOf(line)], [false, '这一期到 12 月 28 日，这天的账会算进下一期']);
    assert.equal((line.parentNode ?? line.parent).getAttribute('aria-live'), 'polite', '外面那层一直都在，读屏才会念');
    p.day('2026-12-27');
    assert.equal(line.hidden, true);
  });
  for (const o of [{}, { tx: own(1) }, { date: '2026-12-08' }, { pocket: { id: P1, name: '出去玩' } }]) {
    await sheet(t, o, async (p) => assert.equal(p.has('.modal-sheet .entry-late'), false, JSON.stringify(o)));
  }
});

// ---------- 首页那一列 ----------
test('首页：在 Pocket 里的支出才写名字；收入、不认得的 Pocket、没放的都不写', async () => {
  const { store } = await makeStore({ clock: { t: Date.parse('2026-12-22T09:00:00.000Z') }, list: TWO });
  assert.equal(pocketNameOf(store, own(1)), '出去玩');
  for (const o of [{ kind: 'income' }, { pocket_id: P3 }, { pocket_id: undefined }, { pocket_id: null }]) assert.equal(pocketNameOf(store, own(1, o)), null, JSON.stringify(o));
});

test('首页第二行：Pocket 名字＋备注；没备注只写名字；没放 Pocket 的跟以前一模一样', async (t) => {
  await withDom(t, async ({ dom }) => {
    const both = rowNote({ note: '午餐' }, '出去玩');
    assert.equal(both.className, 'pk-hn');
    assert.deepEqual(both.children.map((e) => [e.className, dom.textOf(e)]), [['pk-hn-n', '在 Pocket 出去玩'], ['pk-hn-t', '午餐']]);
    assert.deepEqual([both.children[0].children[0].className, dom.textOf(both.children[0].children[0])], ['sr-only', '在 Pocket '], '「在 Pocket」只给读屏');
    assert.equal(rowNote({ note: '' }, '出去玩').children.length, 1);
    const old = rowNote({ note: '午餐' }, null);
    assert.deepEqual([old.tagName, old.className, dom.textOf(old), old.children.length], ['SPAN', 'home-row-note', '午餐', 1]);
    assert.equal(rowNote({ note: '' }, null), null);
  });
});

test('首页：Pocket 换了、改了名字，那一列会重画（rowSig 看得到）', () => {
  const home = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');
  const at = home.indexOf('  function rowSig(tx, cat) {');
  assert.match(home.slice(at, home.indexOf('\n  }\n', at)), /pocketNameOf\(store, tx\)/);
  const fill = home.indexOf('  function fillRow(rec, tx) {');
  assert.match(home.slice(fill, home.indexOf('\n  }\n', fill)), /rowNote\(tx, pocketNameOf\(store, tx\)\)/);
});

test('Pocket 名字的颜色：浅色、深色两块都有，压在列底上都看得清楚（4.5:1 以上）', () => {
  assert.match(blockAfter(css, '\n.pk-hn-n {'), /color: var\(--pk-name\);/);
  for (const [name, b, want] of [['浅色', light, '#0B6070'], ['深色（跟系统）', mediaDark, '#BFE8EC'], ['深色（自己选）', attrDark, '#BFE8EC']]) {
    assert.equal(b['--pk-name'], want, name);
    assert.ok(contrast(parse(want), parse(b['--drawer']).rgb) >= 4.5, name);
  }
});
