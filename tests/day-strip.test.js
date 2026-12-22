// 首页账单上面那排日子＋日历钮（用户 2026-12-22 选样子 2：有小点＝那天有记账；只淡真的被切掉的那格）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripDays, mountDayStrip } from '../js/ui/day-strip.js';

// ---------- 哪几天 ----------
const ends = (o) => { const d = stripDays(o); return [d[0], d.at(-1), d.length]; };

test('stripDays：这个月＝1 号到最晚能选的那天；连着、没有漏', () => {
  assert.deepEqual(ends({ month: '2026-12', today: '2026-12-22', day: '2026-12-22', last: '2026-12-22' }), ['2026-12-01', '2026-12-22', 22]);
  assert.deepEqual(ends({ month: '2026-12', today: '2026-12-22', day: '2026-12-22', last: '2026-12-25' }), ['2026-12-01', '2026-12-25', 25], '有未来的账');
  assert.deepEqual(ends({ month: '2026-12', today: '2026-12-22', day: '2026-12-22', last: '2027-01-05' }), ['2026-12-01', '2026-12-31', 31], '未来的账在下个月');
  assert.deepEqual(stripDays({ month: '2026-12', today: '2026-12-07', day: '2026-12-07', last: '2026-12-07' }).map((d) => d.slice(8)), ['01', '02', '03', '04', '05', '06', '07']);
});

test('stripDays：月初补满 7 天（1 号那天也点得到「昨天」）', () => {
  assert.deepEqual(ends({ month: '2026-12', today: '2026-12-01', day: '2026-12-01', last: '2026-12-01' }), ['2026-11-25', '2026-12-01', 7]);
  assert.deepEqual(ends({ month: '2027-01', today: '2027-01-03', day: '2027-01-03', last: '2027-01-03' }), ['2026-12-28', '2027-01-03', 7], '跨年');
});

test('stripDays：以前的月份＝1 号到月底（小月、闰年）；整个月没账（day 是 null）一样', () => {
  const o = { today: '2026-12-01', last: '2026-12-01' };
  assert.deepEqual(ends({ ...o, month: '2026-11', day: '2026-11-30' }), ['2026-11-01', '2026-11-30', 30]);
  assert.deepEqual(ends({ ...o, month: '2024-02', day: null }), ['2024-02-01', '2024-02-29', 29]);
});

test('stripDays：未来的月份只到最晚一笔那天；正在看的那天更晚（刚删掉那笔）就画到它', () => {
  const o = { month: '2027-01', today: '2026-12-22' };
  assert.deepEqual(ends({ ...o, day: '2027-01-05', last: '2027-01-05' }), ['2027-01-01', '2027-01-05', 5]);
  assert.deepEqual(ends({ month: '2026-12', today: '2026-12-22', day: '2026-12-28', last: '2026-12-22' }), ['2026-12-01', '2026-12-28', 28]);
});

// ---------- 画出来（极简假 DOM；版面数字：一格 50、里面的字 24、那排看得到 300） ----------
class FakeNode {}
const TILE = 50;
const VIEW = 300;
function withStrip(fn, { width = VIEW, reduced = false } = {}) {
  const saved = ['document', 'Node', 'matchMedia', 'ResizeObserver'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const doc = { activeElement: null };
  const mk = (tag) => {
    const el = new FakeNode();
    const cls = new Set();
    Object.assign(el, {
      tag, attrs: {}, children: [], parent: null, on: {}, clientWidth: 0, offsetWidth: tag === 'span' ? 24 : TILE, scrollLeft: 0, style: { setProperty(k, v) { el.style[k] = v; } }, scrolls: [], value: '',
      setAttribute(k, v) { el.attrs[k] = String(v); if (k === 'value') el.value = String(v); },
      getAttribute: (k) => el.attrs[k] ?? null,
      append(...cs) { for (const c of cs) { if (c instanceof FakeNode) c.parent = el; el.children.push(c); } },
      appendChild(c) { el.append(c); return c; },
      replaceChildren(...cs) { for (const c of el.children) if (c instanceof FakeNode) c.parent = null; el.children = []; el.append(...cs); },
      remove() { el.parent.children = el.parent.children.filter((c) => c !== el); el.parent = null; },
      contains(n) { for (let p = n; p; p = p.parent) if (p === el) return true; return false; },
      addEventListener(type, f) { (el.on[type] ??= []).push(f); },
      fire(type) { for (const f of el.on[type] ?? []) f({ target: el, currentTarget: el }); },
      focus() { doc.activeElement = el; },
      scrollTo(o) { el.scrolls.push(o); el.scrollLeft = Math.max(0, Math.min(o.left, el.scrollWidth - el.clientWidth)); el.fire('scroll'); },
      classList: { toggle: (n, on) => { if (on) cls.add(n); else cls.delete(n); }, contains: (n) => cls.has(n) },
    });
    Object.defineProperty(el, 'className', { set: (v) => { cls.clear(); for (const n of v.split(' ')) cls.add(n); }, get: () => [...cls].join(' ') });
    Object.defineProperty(el, 'textContent', { get: () => el.children.map((c) => (c instanceof FakeNode ? c.textContent : c)).join(''), set: (v) => el.replaceChildren(String(v)) });
    Object.defineProperty(el, 'offsetLeft', { get: () => el.parent.children.indexOf(el) * TILE });
    Object.defineProperty(el, 'scrollWidth', { get: () => el.children.length * TILE });
    return el;
  };
  Object.assign(doc, { createElement: mk, createElementNS: (ns, t) => mk(t) });
  let ro = null;
  const set = { document: doc, Node: FakeNode, matchMedia: () => ({ matches: reduced }), ResizeObserver: class { constructor(f) { ro = f; } observe() {} } };
  for (const [k, value] of Object.entries(set)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  try {
    const picks = [];
    const ui = mountDayStrip({ onPick: (d) => picks.push(d) });
    const [strip, cal] = ui.element.children;
    strip.clientWidth = width;
    const input = cal.children.find((c) => c.tag === 'input');
    const state = { month: '2026-12', today: '2026-12-22', day: '2026-12-22', last: '2026-12-22', have: new Set() };
    fn({
      ui, strip, cal, input, picks, doc, resize: (w) => { strip.clientWidth = w; ro(); },
      set: (o = {}) => ui.set(Object.assign(state, o)),
      tile: (n) => strip.children.find((t) => t.children[1].textContent === String(n)),
      on: () => strip.children.filter((t) => t.getAttribute('aria-pressed') === 'true').map((t) => t.children[1].textContent),
    });
  } finally {
    for (const [k, d] of saved) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  }
}

test('每一格：上面写今天／昨天／周几、下面几号；读屏念完整日期、有记账才说；小点只给有记账的那天', () => withStrip(({ set, tile, strip }) => {
  set({ have: new Set(['2026-12-22', '2026-12-08', '2026-11-08']) });
  assert.equal(strip.children.length, 22);
  assert.deepEqual([22, 21, 20, 8].map((n) => tile(n).children[0].textContent), ['今天', '昨天', '周日', '周二']);
  assert.equal(tile(8).getAttribute('aria-label'), '12 月 8 日 周二，有记账');
  assert.equal(tile(9).getAttribute('aria-label'), '12 月 9 日 周三');
  assert.equal(tile(22).getAttribute('aria-label'), '今天，12 月 22 日 周二，有记账', '画面上看得到几号，读屏也要听得到');
  assert.equal(tile(21).getAttribute('aria-label'), '昨天，12 月 21 日 周一');
  assert.deepEqual(strip.children.filter((t) => t.classList.contains('has-tx')).map((t) => t.children[1].textContent), ['8', '22']);
  for (const t of strip.children) { assert.equal(t.tag, 'button'); assert.equal(t.getAttribute('type'), 'button'); }
}));

test('选中的只有正在看的那天；整个月没账（null）→ 没有选中的；点一格 → onPick 那天', () => withStrip(({ set, on, tile, picks }) => {
  set({});
  assert.deepEqual(on(), ['22']);
  set({ day: '2026-12-08' });
  assert.deepEqual(on(), ['8']);
  tile(9).fire('click');
  assert.deepEqual(picks, ['2026-12-09']);
  set({ month: '2026-10', day: null });
  assert.deepEqual(on(), []);
}));

test('同一排日子只改内容、尾巴加减格子，不换掉原本的格子（手指按着的格子被换掉，Safari 不给 click）；换月份才整排重建', () => withStrip(({ set, strip, tile }) => {
  set({});
  const kept = [...strip.children];
  set({ day: '2026-12-08', have: new Set(['2026-12-08']) });
  set({ last: '2026-12-24' });
  assert.equal(strip.children.length, 24);
  assert.ok(kept.every((t, i) => strip.children[i] === t), '前面 22 格是同一批');
  set({ last: '2026-12-22' });
  assert.deepEqual(strip.children, kept);
  set({ today: '2026-12-23', last: '2026-12-23', day: '2026-12-23' });
  assert.deepEqual([23, 22, 21].map((n) => tile(n).children[0].textContent), ['今天', '昨天', '周一'], '过了一天，字跟着换');
  set({ month: '2026-11', day: '2026-11-30' });
  assert.equal(strip.children.length, 30);
  assert.ok(!strip.children.includes(kept[0]));
}));

test('换成别的月份时焦点本来在那排里 → 移到选中的那格（不掉到 body）；焦点不在那排就不动', () => withStrip(({ set, tile, doc }) => {
  set({ today: '2026-12-01', last: '2026-12-01', day: '2026-12-01' });
  tile(30).focus();
  set({ month: '2026-11', day: '2026-11-30' });
  assert.equal(doc.activeElement, tile(30));
  doc.activeElement = null;
  set({ month: '2026-12', day: '2026-12-01' });
  assert.equal(doc.activeElement, null);
}));

test('捲动：第一次、换月份直接到位；同一排里换选中的才滑过去；选中的没变就不碰（用户自己滑到哪就停哪）', () => withStrip(({ set, strip }) => {
  set({});
  assert.deepEqual(strip.scrolls.map((s) => s.behavior), ['auto']);
  assert.equal(strip.scrollLeft, 22 * TILE - VIEW, '今天在最右边');
  strip.scrollLeft = 0;
  set({ have: new Set(['2026-12-03']) });
  assert.equal(strip.scrollLeft, 0, '来了同步，不把人拉走');
  set({ day: '2026-12-10' });
  assert.deepEqual(strip.scrolls.at(-1), { left: 9 * TILE - (VIEW - TILE) / 2, behavior: 'smooth' }, '选中的在中间');
  set({ month: '2026-11', day: '2026-11-15' });
  assert.equal(strip.scrolls.at(-1).behavior, 'auto');
}));

test('减少动态效果：换选中的也直接到位', () => withStrip(({ set, strip }) => {
  set({});
  set({ day: '2026-12-10' });
  assert.equal(strip.scrolls.at(-1).behavior, 'auto');
}, { reduced: true }));

test('首页藏着时（宽 0）先不捲；切回首页宽度有了 → 自己捲到选中的那天', () => withStrip(({ set, strip, resize }) => {
  set({});
  assert.equal(strip.scrolls.length, 0);
  resize(0);
  assert.equal(strip.scrolls.length, 0);
  resize(VIEW);
  assert.deepEqual(strip.scrolls.map((s) => s.behavior), ['auto']);
  assert.equal(strip.scrollLeft, 22 * TILE - VIEW);
}, { width: 0 }));

test('两边淡出：完整看得到的日子不淡；只淡字被切到的那一格，不碰旁边的；只切到空白不算（用户 2026-12-22：「1」比「3」浅，像脏了）', () => withStrip(({ set, strip }) => {
  const cut = () => ['--cut-l', '--cut-r'].map((k) => strip.style[k]);
  const slide = (x) => { strip.scrollLeft = x; strip.fire('scroll'); return cut(); };
  set({});
  assert.deepEqual(cut(), ['0px', '0px'], '停在今天：左边还有日子，但最左那格是完整的');
  set({ day: '2026-12-10' });
  assert.deepEqual(cut(), ['25px', '25px'], '两边都切在格子中间：各淡看得到的那一半');
  set({ day: '2026-12-02' });
  assert.deepEqual(slide(0), ['0px', '0px'], '到头');
  assert.deepEqual(slide(110), ['0px', '10px'], '左边只切到空白（字还完整）；右边只露出 10');
  assert.deepEqual(slide(115), ['8px', '15px'], '字刚切到一点：从边上淡一点点，慢慢变多');
  assert.deepEqual(slide(55), ['16px', '5px'], '选中的那格有底色，切到底色就算');
  assert.deepEqual(slide(51), ['0px', '1px'], '差 1px 是位置四舍五入的误差（Safari），不算切到');
  strip.clientWidth = 320;
  set({ month: '2027-01', day: '2027-01-02', last: '2027-01-06' });
  assert.deepEqual(cut(), ['0px', '0px'], '6 格 300，放得下');
  set({ month: '2027-01', day: '2027-01-02', last: '2027-01-09' });
  assert.deepEqual(cut(), ['0px', '20px'], '尾巴多了几天、那排没有捲：也要重算');
  strip.clientWidth = 400; // 7 格 350，放得下
  set({ month: '2027-01', today: '2027-01-01', day: '2027-01-01', last: '2027-01-01' });
  assert.deepEqual(cut(), ['0px', '0px']);
}));

test('旧手机没有 Array.prototype.at 也画得出来（不然整个首页的账单都画不出来）', () => withStrip(({ set, strip }) => {
  const at = Object.getOwnPropertyDescriptor(Array.prototype, 'at');
  delete Array.prototype.at;
  try {
    set({});
    strip.children[2].focus();
    set({ month: '2026-10', day: null }); // 整排重建，焦点本来在里面、又没有选中的那天 → 放到最后一格
  } finally { Object.defineProperty(Array.prototype, 'at', at); }
  assert.equal(strip.children.length, 31);
  assert.equal(document.activeElement, strip.children[30]);
}));

test('日历钮：手机自己的日历（date input，读屏「选别的日期」）；值跟着正在看的那天、最晚能选的那天当上限', () => withStrip(({ set, input }) => {
  set({ last: '2026-12-25' });
  assert.equal(input.getAttribute('type'), 'date');
  assert.equal(input.getAttribute('aria-label'), '选别的日期');
  assert.equal(input.value, '2026-12-22');
  assert.equal(input.getAttribute('max'), '2026-12-25');
  set({ month: '2026-10', day: null });
  assert.equal(input.value, '');
}));

test('日历钮：选了就 onPick；比上限晚 → 当上限（有些手机不挡）；按清除（空的）→ 马上写回正在看的那天；怪的、太早的不理，也不写回（电脑键盘打年份打到一半是 0202 年，写回就永远打不完）', () => withStrip(({ set, input, picks }) => {
  set({ last: '2026-12-25' });
  const choose = (v) => { input.value = v; input.fire('change'); };
  choose('2026-11-08');
  choose('2027-03-01');
  assert.deepEqual(picks, ['2026-11-08', '2026-12-25']);
  for (const v of ['0202-12-08', '2026-02-30']) {
    choose(v);
    assert.equal(input.value, v, '打到一半，不去动它');
  }
  choose('');
  assert.equal(input.value, '2026-12-22');
  assert.equal(picks.length, 2);
}));

test('日历钮：值、上限没变就不重写（重写会打断还在打的数字；开着的日历也不该被动到）', () => withStrip(({ set, input }) => {
  set({ day: '2026-12-08' });
  let value = input.value; const writes = []; const attr = input.setAttribute;
  Object.defineProperty(input, 'value', { get: () => value, set: (v) => { writes.push(v); value = v; } });
  input.setAttribute = (k, v) => { writes.push(`${k}=${v}`); attr(k, v); };
  value = '2026-12-01';   // 用户在日历里选的，onPick 之后画的就是同一天
  set({ day: '2026-12-01' });
  assert.deepEqual(writes, []);
  set({ day: '2026-12-09', last: '2026-12-25' });
  assert.deepEqual(writes, ['max=2026-12-25', '2026-12-09']);
}));

// ---------- CSS ----------
const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (sel) => { const a = css.indexOf(`\n${sel} {`); assert.ok(a >= 0, `找不到 ${sel}`); return css.slice(a, css.indexOf('}', a)); };

test('CSS：那排自己左右滑、不撑宽页面；两边淡出；一格、日历钮都 ≥ 44', () => {
  const s = rule('.day-strip');
  assert.match(s, /overflow-x:\s*auto/);
  assert.match(s, /overscroll-behavior-x:\s*contain/, '滑到头不带动浏览器回上一页');
  assert.match(s, /min-width:\s*0/);
  assert.match(s, /position:\s*relative/, '格子的 offsetLeft 从这排算起');
  for (const p of ['-webkit-mask-image', 'mask-image']) assert.match(s, new RegExp(`\\n\\s*${p}: linear-gradient\\(to right, transparent, #000 var\\(--cut-l\\), #000 calc\\(100% - var\\(--cut-r\\)\\), transparent\\);`));
  assert.match(s, /--cut-l:\s*0px;\s*--cut-r:\s*0px;/);
  const min = (sel, p) => { const m = new RegExp(`${p}:\\s*max\\(var\\(--hit\\),`).exec(rule(sel)); assert.ok(m, `${sel} ${p} 要有 44 的底`); };
  min('.day-tile', 'min-width');
  min('.day-tile', 'min-height');
  min('.day-cal', 'width');
});

test('CSS：选中＝--sel-bg 底、--sel-ink 字；小点只给有记账的；日历的 input 透明盖满整个钮、字 16px（iPhone 聚焦才不会放大）', () => {
  const on = rule('.day-tile[aria-pressed="true"]');
  assert.match(on, /background:\s*var\(--sel-bg\)/);
  assert.match(on, /color:\s*var\(--sel-ink\)/);
  assert.match(rule('.day-tile.has-tx::after'), /background:\s*currentColor/);
  const i = rule('.day-cal input');
  assert.match(i, /position:\s*absolute/);
  assert.match(i, /inset:\s*0/);
  assert.match(i, /opacity:\s*0/);
  assert.match(i, /font-size:\s*16px/);
  assert.match(rule('.day-cal:has(input:focus-visible)'), /outline:\s*2px solid var\(--ink\)/);
  assert.doesNotMatch(css, /\.day-cal:focus-within/, '用手指选完日期，焦点还在 input 上，框不能一直留着');
});
