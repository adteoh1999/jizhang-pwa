// 「怎么分」那块面板（Pocket 分摊 v6.1）：两个人用拉杆或自己打数字，三个人以上平分或一次加减 5；下面的小表马上跟着算。不是建的人只能看。
// 怎么算在 ../pocket-split.js。拉的时候只改圆扣、黑条的 transform 和变了的那几个字。数字照设计档 sizes.json，样式在 css 15c。
import { h } from './dom.js';
import { icon } from './icons.js';
import { drawBot } from './bot.js';
import { announce } from './announce.js';
import { optionSegmented } from './components.js';
import { avatar, openForm } from './pocket-sheets.js';
import { openSheet } from './sheet.js';
import { HIDDEN_AMOUNT } from './toast.js';
import { formatRM } from '../money.js';
import { gap } from '../pocket.js';
import { periodShort } from '../pocket-period.js';
import { bump, evenStart, mineByPeriod, pairName, pcts, periodSplit, rawRow, split, splitMembers } from '../pocket-split.js';

const STEP = 5;
const KNOB = 58; // 圆扣多大（css 的 .pks-knob）
const LOOK_MS = 420;

const nameOf = (m) => (m.me ? '我' : m.name);
const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };

/** 下面的小表。paint(名单)＝照这份名单算一次。眼睛关着：钱写 ••••，不列给过的、也不写谁要补给谁。 */
function sumTable({ p, rules, key, today }, s, people, hidden) {
  const rm = (v) => (hidden ? HIDDEN_AMOUNT : formatRM(v)).slice(3);
  const owner = p.members.find((m) => m.owner).no;
  const given = s.given.map((g) => [g.from, g.to, g.v]);
  const pairs = new Map(); // 给过的：一对人合成一行
  for (const [from, to, v] of hidden ? [] : given) {
    const [a, b] = from < to ? [from, to] : [to, from];
    pairs.set(`${a}-${b}`, [a, b, (pairs.get(`${a}-${b}`)?.[2] ?? 0) + (from === a ? v : -v)]);
  }
  const due = new Map(people.map((m) => [m.no, h('td')]));
  const ends = h('div', { class: 'pks-ends', hidden });
  const el = h('div', { class: 'pks-sum' },
    h('table', null,
      h('thead', null, h('tr', null, h('th', null, key === 'all' ? '' : periodShort(rules, key, today)), h('th', null, '付了'), h('th', null, '该付'))),
      h('tbody', null,
        people.map((m) => h('tr', null, h('td', null, nameOf(m)), h('td', null, rm(s.paid[m.no] ?? 0)), due.get(m.no))),
        [...pairs.values()].filter(([, , v]) => v !== 0).map(([a, b, v]) => h('tr', null, h('td', { colspan: 2 }, v < 0 ? pairName(p, b, a, true) : pairName(p, a, b, true)), h('td', null, rm(Math.abs(v))))))),
    ends);
  let most = 0; // 位置只会变多：连着按加减时，按钮才不会从手指下面跑掉
  function paint(w) {
    const got = split({ paid: s.paid, w, given, owner });
    for (const m of people) put(due.get(m.no), w[m.no] === undefined ? '–' : rm(Math.max(0, got.due[m.no])));
    if (hidden) return;
    const lines = got.owes.length ? got.owes.map(([from, to, v]) => [pairName(p, from, to), formatRM(v)]) : [['刚刚好，不用补', '']];
    lines.forEach(([text, v], i) => {
      if (!ends.children[i]) ends.append(h('p', null, h('span'), h('b')));
      put(ends.children[i].children[0], text);
      put(ends.children[i].children[1], v);
    });
    while (ends.children.length > lines.length) ends.children[lines.length].remove();
    if (lines.length > most) ends.style.setProperty('--n', String(most = lines.length));
  }
  return { el, paint };
}

/** 两个人：两个大数字、一条拉杆、快选。v＝第一个人（我）几成。 */
function duo([a, b], me, v, changed) {
  const pays = (m) => `${nameOf(m)}${gap([...nameOf(m)].pop())}付几成`;
  let back = 0;    // 点进去的时候是多少：清空没打就放回来
  let drag = null; // 手指按着：{ id, from（0% 在画面哪里）, span（0 到 100% 多宽） }
  let gaze = 0;

  const inputs = [a, b].map((m, i) => {
    const mine = (n) => (i === 0 ? n : 100 - n);
    const el = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', enterkeyhint: 'done', 'aria-label': pays(m) });
    el.addEventListener('focus', () => { back = mine(v); el.select(); });
    el.addEventListener('blur', () => draw());
    el.addEventListener('input', () => {
      const digits = /\d+/.exec(el.value.normalize('NFKC'))?.[0]; // 全形数字也认得；70.5 是 70
      const typed = digits ? String(Math.min(100, Number(digits))) : '';
      if (el.value !== typed) el.value = typed; // 一样就不写：光标会跳到最后面
      set(mine(typed ? Number(typed) : back), el);
    });
    el.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229 || e.key !== 'Enter') return;
      e.preventDefault();
      el.blur();
    });
    return el;
  });
  const box = (i) => h('label', { class: 'pks-num' }, inputs[i], h('i', { 'aria-hidden': 'true' }, '%'));

  const knob = h('span', { class: 'pks-knob bot' });
  const eyes = drawBot(knob, 0);
  // 满宽减掉圆扣的一层，推几 % 就是几成；黑条的右边在圆扣正中
  const moves = [h('span', { class: 'pks-go' }, h('i')), h('span', { class: 'pks-go' }, knob)];
  const at = (e) => Math.max(0, Math.min(100, Math.round(((e.clientX - drag.from) / drag.span) * (100 / STEP)) * STEP));
  const drop = (e) => {
    if (e.pointerId !== drag?.id) return;
    drag = null;
    slide.classList.remove('is-drag');
  };
  const slide = h('div', {
    class: 'pks-slide', role: 'slider', tabindex: 0, 'aria-label': pays(a), 'aria-valuemin': 0, 'aria-valuemax': 100,
    on: {
      pointerdown: (e) => {
        if (drag || e.button > 0) return;
        const { left, width } = slide.getBoundingClientRect(); // 只量这一次
        const span = width - KNOB;
        const from = left + KNOB / 2;
        const off = e.clientX - from - (v / 100) * span;
        const held = Math.abs(off) <= KNOB / 2; // 捏在圆扣上：从捏的地方开始跟，不会先跳一格
        drag = { id: e.pointerId, from: from + (held ? off : 0), span };
        slide.classList.add('is-drag');
        try { slide.setPointerCapture(e.pointerId); } catch { /* 部分浏览器不支援 */ }
        if (!held) set(at(e));
      },
      pointermove: (e) => { if (e.pointerId === drag?.id && at(e) !== v) set(at(e)); },
      pointerup: drop,
      pointercancel: drop,
      keydown: (e) => {
        const to = { ArrowRight: v + STEP, ArrowUp: v + STEP, ArrowLeft: v - STEP, ArrowDown: v - STEP, Home: 0, End: 100 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        set(Math.max(0, Math.min(100, to)));
      },
    },
  }, h('span', { class: 'pks-rail' }, moves[0]), moves[1]);

  const quick = [50, 60, 70].map((n) => [n, h('button', { type: 'button', on: { click: () => set(n) } }, `${n} / ${100 - n}`)]);
  const swap = h('button', { type: 'button', 'aria-label': '两边对换', on: { click: () => set(100 - v) } }, icon('swap', 20));

  /** typing＝正在打字的那一格：里面的字不去动它。 */
  function draw(typing) {
    [v, 100 - v].forEach((n, i) => {
      const el = inputs[i];
      if (el !== typing && el.value !== String(n)) el.value = String(n);
      el.style.setProperty('--n', String(el.value.length || 1));
    });
    for (const m of moves) m.style.transform = `translateX(${v}%)`;
    slide.setAttribute('aria-valuenow', String(v));
    slide.setAttribute('aria-valuetext', `${nameOf(a)} ${v}%，${nameOf(b)} ${100 - v}%`);
    for (const [n, btn] of quick) btn.setAttribute('aria-pressed', String(n === v));
  }
  function set(next, typing) {
    if (next !== v) { // 往哪边拉，眼睛就看哪边
      eyes.style.transform = `translateX(${next > v ? 3 : -3}px)`;
      clearTimeout(gaze);
      gaze = setTimeout(() => { eyes.style.transform = ''; }, LOOK_MS);
    }
    v = next;
    draw(typing);
    changed();
  }
  draw();
  return {
    els: [h('div', { class: 'pks-nums' }, h('div', null, avatar(a, me), box(0)), h('div', null, box(1), avatar(b, me))), slide,
      h('div', { class: 'pks-chips', role: 'group', 'aria-label': '快选' }, quick.map(([, btn]) => btn), swap)],
    value: () => (v === 50 ? { mode: 'even', w: { [a.no]: 1, [b.no]: 1 } } : { mode: 'own', w: { [a.no]: v, [b.no]: 100 - v } }), // 一人一半就是平分：第三个人进来会一起分
  };
}

const personRow = (m, me, ...right) => h('li', { class: 'pks-p' }, avatar(m, me), h('span', { class: 'pks-n' }, nameOf(m)), ...right);

/** 三个人以上：平分｜自己填（一次加减 5，剩下的算建的人）。 */
function many(people, me, { mode, w }, changed) {
  const owner = me.no; // 能改的只有建的人
  const nos = people.map((m) => m.no);
  const rows = people.map((m) => {
    const num = h('em');
    if (m.no === owner) return { m, num, side: h('small', null, '剩下的算我的'), el: null };
    const step = (d, word, name) => h('button', {
      type: 'button', 'aria-label': `${m.name}${gap([...m.name].pop())}${word}`,
      on: {
        click: (e) => {
          if (e.currentTarget.getAttribute('aria-disabled')) return;
          w = bump(w, m.no, d, owner);
          draw();
          changed();
          announce(`${m.name} ${w[m.no]}%，我 ${w[owner]}%`);
        },
      },
    }, icon(name, 19));
    return { m, num, less: step(-STEP, '少一点', 'less'), more: step(STEP, '多一点', 'more') };
  });
  const seg = optionSegmented({
    label: '怎么分', value: mode, options: [{ id: 'even', label: '平分' }, { id: 'own', label: '自己填' }],
    onChange: (id) => {
      mode = id;
      w = evenStart(nos, owner);
      draw();
      changed();
    },
  });
  /** 按不动的用 aria-disabled：disabled 会丢掉焦点。 */
  const able = (btn, on) => { btn.hidden = mode === 'even'; if (on) btn.removeAttribute('aria-disabled'); else btn.setAttribute('aria-disabled', 'true'); };
  function draw() {
    for (const { m, num, side, less, more } of rows) {
      put(num, mode === 'even' ? `1/${nos.length}` : `${w[m.no]}%`);
      if (side) { side.hidden = mode === 'even'; continue; }
      able(less, w[m.no] > 0);
      able(more, w[owner] > 0);
    }
  }
  draw();
  return {
    els: [seg.element, h('ul', { class: 'pks-list', role: 'list' }, rows.map(({ m, num, side, less, more }) => personRow(m, me, side, h('span', { class: 'pks-step' }, less, num, more))))],
    value: () => ({ mode, w: mode === 'even' ? Object.fromEntries(nos.map((no) => [no, 1])) : w }),
  };
}

/** 只能看：两个人两个数字和一条颜色，三个人以上一人一列。 */
function readOnly(people, me, { mode, w }, owner) {
  const pct = pcts(w, owner);
  if (people.length === 2 && people.every((m) => w[m.no] !== undefined)) {
    const [a, b] = people;
    const num = (m) => h('span', { class: 'pks-num is-still' }, h('span', null, String(pct[m.no])), h('i', null, '%'));
    const part = (m) => { const el = h('i', { class: m === a ? 'is-first' : null }); el.style.flexGrow = String(pct[m.no]); return el; };
    return [h('div', { class: 'pks-nums', role: 'img', 'aria-label': people.map((m) => `${nameOf(m)} ${pct[m.no]}%`).join('，') }, h('div', null, avatar(a, me), num(a)), h('div', null, num(b), avatar(b, me))),
      h('div', { class: 'pks-two', 'aria-hidden': 'true' }, people.filter((m) => pct[m.no] > 0).map(part))];
  }
  return [h('ul', { class: 'pks-list', role: 'list' }, people.map((m) => personRow(m, me, h('span', { class: 'pks-step' },
    w[m.no] === undefined ? h('em', { class: 'is-out' }, '还没算进来') : h('em', null, mode === 'even' ? `1/${Object.keys(w).length}` : `${pct[m.no]}%`)))))];
}

/** 不是建的人：只能看。 */
function look(p, people, me, row, sum) {
  const boss = p.members.find((m) => m.owner);
  sum.paint(row.w);
  const sheet = openSheet({
    title: '怎么分',
    content: h('div', { class: 'pks' }, readOnly(people, me, row, boss.no), sum.el,
      h('p', { class: 'pks-only' }, `只有${gap([...boss.name][0])}${boss.name}${gap([...boss.name].pop())}能改`)),
    rightAction: { label: '完成', bold: true, onClick: () => sheet.close() },
  });
  sheet.panel.classList.add('is-fit');
  sheet.panel.querySelector('button').focus({ preventScroll: true });
}

/** p、rules、key、cur、today、mine 见 pocket-detail.js 的 scope()；hidden＝眼睛关着；act 见 pocket-detail.js；page＝那一整页（提示条放在里面）。 */
export function openPocketSplit({ p, rules, key, cur, today, mine, hidden, act, page }) {
  const s = periodSplit(p, mineByPeriod(rules, mine), key);
  if (!p.owner && !s.row) return; // 刚被关掉
  const people = splitMembers(p, s, key, cur);
  const me = p.members.find((m) => m.me);
  const sum = sumTable({ p, rules, key, today }, s, people, hidden);

  if (!p.owner) { look(p, people, me, s.row, sum); return; }

  const was = rawRow(p, key);
  const w0 = { ...Object.fromEntries(people.map((m) => [m.no, 0])), ...(s.row && pcts(s.row.w, me.no)) }; // 还没算进来的从 0% 开始
  const changed = () => sum.paint(part.value().w);
  const part = people.length === 2 ? duo(people, me, s.row ? w0[people[0].no] : 50, changed) : many(people, me, { mode: s.row?.mode ?? 'even', w: w0 }, changed);
  changed();
  const first = JSON.stringify(part.value());
  const dirty = () => JSON.stringify(part.value()) !== first;
  const off = s.row && h('button', { type: 'button', class: 'pks-off', on: { click: () => { form.submit({ how: { mode: 'off', w: {} } }); } } }, '不分摊');

  const form = openForm({
    kind: 'split', fit: true, busyText: '正在储存…', failTitle: '没改成',
    fields: [{ key: 'how', box: h('div', { class: 'pks' }, part.els, sum.el, off), check: () => ({ value: part.value() }), dirty, clear() {} }],
    before: ({ how }) => { // 一样的不送：直接关
      const same = how.mode === s.row?.mode && !dirty() && people.every((m) => s.row.w[m.no] !== undefined);
      if (same) form.close();
      return !same;
    },
    send: async ({ how: { mode, w } }) => {
      const r = await act('split', { pocket: p.id, key, mode, w, was }, (now) => {
        const row = rawRow(now, key);
        return mode === 'off' ? row === null : row?.mode === mode && JSON.stringify(row.w) === JSON.stringify(w); // 编号当键，次序一定由小到大
      });
      if (!r.ok) return r;
      return mode === 'off' ? { ok: true, say: '不分摊了', host: page } : { ok: true, spoken: '改好了' };
    },
  });
}
