// 首页账单：金额下面一行小字写几点记的（v5.1.1，用户 2026-12-25）。首页真的挂在假 DOM 上；放不放得下照 app.css 的算式算。
// 只看「记下来的时间」（created_at）跟账的日期是不是同一天；放不下时先收起时间（不占高度、不挤店名和金额）。资料一律假名字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDom, makeStore, flush, own, pocket, P1 } from './helpers/pocket-ui.js';
import { fire } from './helpers/fake-dom.js';
import { css } from './helpers/css-tokens.js';
import { mountHome, HIDE_KEY } from '../js/ui/home.js';
import { createViewMonth } from '../js/view-month.js';
import { markSaved } from '../js/ui/motion.js';

const NOW = Date.parse('2026-12-24T12:00:00.000Z'); // 两个时区都是 24 号
const at = (d, h, m) => new Date(2026, 11, d, h, m).toISOString(); // 当地时间：测试在哪个时区跑都一样
const tx = (n, o = {}) => { const t = own(n, { occurred_on: '2026-12-24', created_at: at(24, 15, 56), note: '示例店', ...o }); if (!o.pocket_id) delete t.pocket_id; return t; };

const home = (t, txs, fn, { closed = false } = {}) => withDom(t, async (x) => {
  const make = document.createElement;
  document.createElement = (tag) => {
    const el = make(tag);
    el.ownerDocument = document;
    el.before = (...cs) => { for (const c of cs) el.parent.insertBefore(c, el); };
    Object.defineProperties(el, { firstChild: { get: () => el.children[0] }, lastChild: { get: () => el.children.at(-1) } }); // 假 DOM 没有这几个
    return el;
  };
  const { store } = await makeStore({ clock: { t: NOW }, txs, list: [pocket(P1, { name: '出去玩' })] });
  const root = document.createElement('div');
  document.body.append(root);
  const kept = new Map(closed ? [[HIDE_KEY, '1']] : []);
  mountHome(root, store, {
    viewMonth: createViewMonth({ today: () => '2026-12-24' }),
    storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
  });
  const row = (n) => root.querySelector(`[data-id="${own(n).id}"]`);
  const time = (n) => row(n).querySelectorAll('.home-row-time').map(x.dom.textOf);
  await fn({
    ...x, root, store, row, time,
    open: (n) => row(n).querySelector('.home-row-content').classList.contains('has-time'),
    amount: (n) => row(n).querySelector('.home-row-amount'),
    eye: () => fire(root.querySelector('.home-eye'), 'click'),
  });
  assert.deepEqual(x.logs, []);
}, NOW);

test('当天记的：金额那格里、金额下面写「下午 3:56」；自动记的、Pocket 里的、没备注的都一样', (t) => home(t, [
  tx(1, { via: 'tng', source: 'bot' }), tx(2, { created_at: at(24, 9, 7) }), tx(3, { pocket_id: P1 }), tx(4, { note: '', kind: 'income', category_id: 'salary' }),
], ({ time, open, amount }) => {
  assert.deepEqual([1, 2, 3, 4].map((n) => [time(n), open(n)]), [[['下午 3:56'], true], [['上午 9:07'], true], [['下午 3:56'], true], [['下午 3:56'], true]]);
  for (const n of [1, 2, 3, 4]) assert.equal(amount(n).children.at(-1).className, 'home-row-time', '金额先、时间后：读屏念完金额才念时间');
  assert.equal(amount(1).children.at(-1).hasAttribute('aria-hidden'), false, '读屏念得到');
}));

test('补记的、日期写成别天的：没有时间，那一列跟以前一样', (t) => home(t, [tx(1, { created_at: at(25, 0, 5) }), tx(2, { created_at: at(23, 23, 59) })], ({ time, open, amount }) => {
  assert.deepEqual([1, 2].map((n) => [time(n), open(n), amount(n).children.length]), [[[], false, 2], [[], false, 2]]);
}));

test('编辑时改了日期（存好会跳到那天、同一列重用）：不是记的那天就收起时间；改回来又有', (t) => home(t, [tx(1)], async ({ store, row, time, open }) => {
  const el = row(1);
  const move = async (occurredOn) => {
    markSaved(own(1).id, false);
    await store.saveTransaction({ id: own(1).id, kind: 'expense', amountMinor: 1000, categoryId: 'food', note: '示例店', occurredOn });
    await flush();
    assert.equal(row(1), el, '还是同一列');
  };
  await move('2026-12-23');
  assert.deepEqual([time(1), open(1)], [[], false]);
  await move('2026-12-24');
  assert.deepEqual([time(1), open(1)], [['下午 3:56'], true]);
}));

test('眼睛关着：时间照样在；开开关关只换金额，时间不动', async (t) => {
  await home(t, [tx(1)], ({ time, open, amount, eye, dom }) => {
    assert.deepEqual([dom.textOf(amount(1)), time(1), open(1)], ['RM ••••已隐藏下午 3:56', ['下午 3:56'], true]);
    eye();
    assert.deepEqual([dom.textOf(amount(1)), time(1), open(1)], ['−RM 10.00−RM 10.00下午 3:56', ['下午 3:56'], true]);
    eye();
    assert.deepEqual([dom.textOf(amount(1)), time(1)], ['RM ••••已隐藏下午 3:56', ['下午 3:56']]);
  }, { closed: true });
});

test('金额比「−RM 9,999.99」长几个字，照看得到的字算；眼睛关着时不算（不然从时间在不在看得出金额大不大）', (t) => home(t, [
  tx(1), tx(2, { amount_minor: 999999 }), tx(3, { amount_minor: 1000000 }), tx(4, { amount_minor: 9999999999 }),
], ({ amount, eye }) => {
  const long = () => [1, 2, 3, 4].map((n) => amount(n).style.getPropertyValue('--long'));
  assert.deepEqual(long(), ['0', '0', '1', '5']);
  eye();
  assert.deepEqual(long(), ['0', '0', '0', '0']);
  eye();
  assert.deepEqual(long(), ['0', '0', '1', '5']);
}));

// ---------- 样式 ----------
const rule = (sel) => {
  const hit = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].trim() === sel);
  assert.equal(hit.length, 1, `${sel} 要刚好一条`);
  return Object.fromEntries([...hit[0][2].matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};

test('时间跟备注那行同一个字级、行高、颜色；靠右跟着金额；自己不占高度', () => {
  const [time, note] = [rule('.home-row-time'), rule('.home-row-note')];
  assert.deepEqual([time.font, time.color], [note.font, note.color]);
  assert.deepEqual([time.display, time.height, time.position, time.top, time['white-space']], ['block', '0', 'relative', rule('.home-row-text').gap, 'nowrap']);
  assert.equal(rule('.home-row-amount')['text-align'], 'right');
});

test('放得下才留一行的位置：金额会换到第二行的时候，时间整个收起来，列高跟没有时间一样', () => {
  const r = rule('.home-row-content.has-time .home-row-amount');
  assert.equal(r.overflow, 'hidden', '没留位置时看不到');
  const m = r['padding-bottom'].match(/^clamp\(0px, \(100% - (\d+)px - \((\d+) \+ (\d+) \* var\(--long\)\) \* 1rem \/ 17\) \* 1000, (\d+)px \+ (\d+)rem \/ 17\)$/);
  assert.ok(m, `格式（现在 ${r['padding-bottom']}）`);
  const [icon, sum, each, gap, line] = m.slice(1).map(Number);
  // 跟金额保留宽（.home-row-amount 的 min-width）用同一组数：一般金额换行的那一刻，时间同时收起来
  const keep = rule('.home-row-amount')['min-width'].match(/^clamp\(0px, \((\d+)px \+ (\d+)rem \/ 17 - 100%\)/);
  assert.ok(keep, `金额保留宽的格式（现在 ${rule('.home-row-amount')['min-width']}）`);
  assert.deepEqual([icon, sum], keep.slice(1).map(Number));
  // 两边一样高：店名 22＋间距＋备注 18；加上内距 20 不超过最小高 66
  assert.deepEqual([`${gap}px`, line], [rule('.home-row-text').gap, 18]);
  assert.ok(22 + gap + line + 20 <= 66);
  const inner = (w, fs) => w - 32 - (28 * fs) / 17;
  const shown = (w, fs, long) => inner(w, fs) - icon - ((sum + each * long) * fs) / 17 > 0;
  // 无头 Chrome 量的（17px）：金额几个字 → 多宽
  const width = { 12: 115.64, 13: 126.39, 14: 137.14, 16: 153.08, 17: 163.83 };
  for (const [n, px] of Object.entries(width)) assert.ok(116 + each * (n - 12) >= px, `${n} 个字的金额要算得比量到的宽（${116 + each * (n - 12)}／${px}）`);
  for (const w of [320, 360, 375, 390, 402, 430, 440]) {
    for (const fs of [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53]) {
      for (const [n, px] of Object.entries(width)) {
        const beside = icon + ((102 + px) * fs) / 17 <= inner(w, fs); // 图示、两个间距 12、店名至少 78、金额，放得进同一行
        if (shown(w, fs, n - 12)) assert.ok(beside, `${w} 宽 ${fs}px、金额 ${n} 个字：金额已经换行，时间不该还在`);
      }
    }
    assert.ok(shown(w, 17, 0), `${w} 宽、平常字级：一般金额要看得到时间`);
    assert.ok(!shown(w, 53, 0), `${w} 宽、最大字级要收起来`);
  }
  for (const w of [375, 390, 430]) assert.ok(shown(w, 17, 2), `${w} 宽：到 RM 100,000 都看得到`);
  assert.ok(!shown(320, 17, 1), '最窄的手机 RM 10,000 起金额自己一行，时间收起来');
});
