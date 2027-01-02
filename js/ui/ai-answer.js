// 「AI 记账」的答案卡（v6.0）：一句一张。在记 → 记好了几笔（改分类、不要这一笔、全部撤销、放回去），或没记成、问能不能给 AI 看。
// 传图的（v6.2）也是这张：多了先不记的样子、[再试一次]、[看原图]、[改金额、日期]。
// 整页在 ai-sheet.js，样式在 css/app.css 的 .aip-。
import { h, glue } from './dom.js';
import { icon } from './icons.js';
import { rowParts, rowAmountView } from './home.js';
import { catCells } from './note-card.js';
import { announce } from './announce.js';
import { showToast, toastTxText } from './toast.js';
import { markSaved, unmarkSaved } from './motion.js';
import { formatRM } from '../money.js';
import { shiftDay, todayLocal } from '../dates.js';
import { photoDay } from '../photo-rules.js';

export const NOT_SAVED = '没存成功，再试一次';
const JOINED = '当成一笔了。要分两笔，逗号后面空一格';
const NO_ANSWER = { none: 'AI 也认不出', limit: 'AI 次数用完了', offline: '现在没网络', net: '这次没认出来', slow: '还在问 AI' };

/** 一小句一块：放不下时整句换到下一行（.aip-bit），最后一行不会只剩一两个字。 */
export const bits = (text) => text.match(/[^，。]+[，。]?/g).map((t) => h('span', { class: 'aip-bit' }, glue(t)));

export const rm = (minor) => formatRM(minor, { sign: 'none' });
export const warn = (e) => console.warn(`[ai-sheet] 没存成：${e?.name || 'Error'}`); // 只记种类，不记写了什么
export const noWeekday = (text) => text.replace(/ 周.$/, '');
export const dayShort = (date, today) => (date === shiftDay(today, -1) ? '昨天' : photoDay(date, today)); // 今天、昨天、12 月 8 日；年份会把店名挤掉，近的不写
const focus = (el) => el.focus({ preventScroll: true });
const TWICE_MS = 500;

/**
 * page：整页给的 { bar, closePick, toast, isClosed(), reveal(el), happy(几笔), idle(), focus()（焦点先放回整页）, edit(账, 关掉以后), watch(fn)（账变了就叫，关页自己停） }。
 * photo：传图的那种才有 { wait（平常等的时候写什么）, view()（看大图） }。
 * 回 { el, wait(写什么), ask(元素), fail(一句话, 再试一次), hold({ title, tx, when, ghost, foot, button, onPress, main })（不是新记的，给他看那一笔；main：[字, 按下去]，左边多一颗主要的，两颗一样宽）, done(items, 有没有剩下的), late(哪笔, 为什么没认出来) }。
 * items 每笔 { id, tx, first（一开始放的分类）, joined（金额里的全形逗号当成千分位）, twin（同一天已经有一样金额的那句）, miss（NO_ANSWER 的键） }，传图的多 { tip（底下要先说的）, seen（写着 TOTAL 47.30） }；照写的先后，卡上永远照这个排。
 */
export function answerCard(store, page, photo = null) {
  let items = [];
  let undone = []; // 「全部撤销」拿掉的：放回去只放这些，前面一笔一笔不要的不回来
  let off = false; // 现在是撤销了的样子
  let more = false;
  let view = null;
  let hint = ''; // 底下那行
  let queue = Promise.resolve();
  let moved = false; // 按的那颗会不见，焦点先放在整页上
  let pressedAt = 0;
  const twice = () => Date.now() - pressedAt < TWICE_MS; // 刚按过：换好的样子在同一个地方可能是别的钮，半秒里的不算

  const oops = h('p', { class: 'aip-oops' }, NOT_SAVED);
  const sum = h('div', { class: 'aip-sum' });
  const list = h('div', { class: 'aip-items' });
  const tip = h('span', { class: 'aip-tip' });
  const undoBtn = h('button', { type: 'button', class: 'aip-undo pressable', on: { click: () => { if (!twice()) undo(); } } });
  const undoneText = h('span', { class: 'aip-undone-text' });
  const backBtn = h('button', { type: 'button', class: 'aip-back pressable', on: { click: putBack } }, '放回去');
  const seen = h('span', { class: 'aip-seen' });
  const src = photo ? h('div', { class: 'aip-src' }, h('button', { type: 'button', class: 'pressable', on: { click: photo.view } }, icon('slip', 18), '看原图'), seen) : null;
  const GOOD = [sum, list, src, h('div', { class: 'aip-foot' }, tip, undoBtn)].filter(Boolean);
  const GONE = [h('div', { class: 'aip-undone' }, undoneText, backBtn)];
  const doing = h('span');
  const WAIT = [h('p', { class: 'aip-wait' }, doing, h('span', { class: 'aip-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')))];
  const el = h('div', { class: 'aip-card' });

  function put(next) { // 一样的就不动：重新放一次，里面的动画会重播
    if (view === next) return;
    view = next;
    el.replaceChildren(...next);
  }
  const live = () => items.filter((i) => i.live);
  /** 只算第一下：按了就换样子，连按不能做两次。 */
  const once = (fn) => {
    let used = false;
    return (arg) => {
      if (used || twice()) return;
      used = true;
      pressedAt = Date.now();
      moved = el.contains(document.activeElement);
      if (moved) page.focus();
      fn(arg);
    };
  };
  function refocus() { // 他没再动过焦点，才放回这张卡
    const b = el.querySelector('button');
    if (b && moved && document.activeElement?.contains(el)) focus(b);
    moved = false;
  }

  /** 照账现在的样子写。在别的手机删了、改了也一样。 */
  function draw() {
    const all = store.transactions();
    const first = view !== GOOD && view !== GONE;
    for (const i of items) {
      i.live = all.find((t) => t.id === i.id) ?? null;
      if (i.live) i.tx = i.live;
    }
    const on = live();
    if (on.length === 0) off = true;
    else if (undone.length === 0) off = false;
    if (off) {
      const gone = undone.length ? undone : items;
      undoneText.replaceChildren(`撤销了，${gone.length > 1 ? `${gone.length} 笔` : `${rm(gone[0].tx.amount_minor)} `}`, h('span', { class: 'nb' }, '没有记'));
      put(GONE);
      return;
    }
    const many = on.length > 1;
    let next = null;
    for (const i of [...items].reverse()) {
      if (!i.live) { i.el?.remove(); continue; }
      drawRow(i);
      if (!list.contains(i.el)) { i.el.style.animationDelay = '0s'; list.insertBefore(i.el, next); }
      next = i.el;
    }
    // 第一次一列一列出来；放回来的马上出来
    if (view !== GOOD) on.forEach((i, n) => { i.el.style.animationDelay = first ? `${(0.08 + n * 0.09).toFixed(2)}s` : '0s'; });
    sum.replaceChildren(h('span', { class: 'aip-head' }, many ? `记好了 ${on.length} 笔` : '记好了'));
    if (many && !hasIncome()) sum.append(h('span', { class: 'aip-total' }, rm(total())));
    hint = special() || (photo ? '哪里不对，按一下就能改' : many ? '按一笔就能改分类' : '分类不对，按一下就能改');
    tip.replaceChildren(...bits(hint));
    undoBtn.textContent = many ? '全部撤销' : '撤销';
    put(GOOD);
  }
  const hasIncome = () => live().some((i) => i.tx.kind === 'income');
  const total = () => live().reduce((a, i) => a + i.tx.amount_minor, 0);

  const rowBits = (tx, cat, when, twin, arrow) => [cat.mark,
    h('span', { class: 'aip-text' },
      h('span', { class: 'aip-name' }, cat.title),
      h('span', { class: 'aip-sub' }, tx.note ? h('span', { class: 'aip-note' }, tx.note) : null, h('span', { class: 'aip-when' }, tx.note ? ` · ${when}` : when)),
      twin ? h('span', { class: 'aip-twin' }, twin) : null),
    h('span', { class: 'aip-end' }, h('span', { class: `aip-amt${tx.kind === 'income' ? ' is-income' : ''}` }, rowAmountView(tx, false).text), arrow)];
  const sayOf = (tx, name, when) => [name, tx.note, rm(tx.amount_minor), when].filter(Boolean).join('，');
  const twinOf = (i) => (live().length > 1 || i.joined) && i.twin; // 只有一笔时写在底下；底下要说逗号，就写在那列
  function drawRow(i) {
    if (!i.el) {
      i.row = h('button', { type: 'button', class: 'aip-row', 'aria-expanded': 'false', on: { click: () => toggle(i) } });
      i.el = h('div', { class: 'aip-item' }, i.row);
    }
    const { tx } = i;
    const cat = rowParts({ ...tx, via: null, source: null }, store.categoryById(tx.category_id)); // 自己刚写的：图示上不用再标「AI」
    const when = dayShort(tx.occurred_on, todayLocal());
    const twin = twinOf(i);
    i.name = tx.note || cat.name;
    i.say = sayOf(tx, cat.name, when);
    i.row.setAttribute('aria-label', [i.say, twin, '改分类'].filter(Boolean).join('，'));
    i.row.replaceChildren(...rowBits(tx, cat, when, twin, icon('chevron-down', 18)));
    if (!i.pick) return;
    // 正在选的时候 AI 才回：格子留着，只换亮的那格；收支变了才整排换
    if (i.pickKind !== tx.kind) fillCats(i);
    else for (const b of i.cats.children) b.setAttribute('aria-pressed', String(b.getAttribute('data-cat') === tx.category_id));
  }

  /** 底下那句要特别说的，一次只说一样；没有就回空的（写平常那句）。 */
  function special() {
    const on = live();
    if (photo) return on[0].tip && on[0].tx.amount_minor === on[0].was.amount_minor && on[0].tx.occurred_on === on[0].was.occurred_on ? on[0].tip : ''; // 改过金额或日期就不用再说
    if (on.some((i) => i.joined)) return JOINED; // 最要紧：金额可能差很多
    if (more) return '一次最多 10 笔，剩下的按一下就记';
    if (on.length === 1 && on[0].twin) return `${on[0].twin}，同一笔就按撤销`;
    const left = on.filter((i) => i.miss && !i.picked && i.tx.category_id === i.first);
    if (left.length === 0) return '';
    const kinds = [...new Set(left.map((i) => i.miss))];
    const why = NO_ANSWER[kinds.includes('slow') ? 'slow' : kinds.length > 1 ? 'net' : kinds[0]];
    const where = [...new Set(left.map((i) => `「${store.categoryById(i.tx.category_id).name}」`))].join('');
    return `${on.length > 1 ? `有 ${left.length} 笔${why.startsWith('AI') ? ' ' : ''}` : ''}${why}，先放${where}`;
  }
  const line = () => (live().length === 1 ? `记好了，${live()[0].say}` : `记好了 ${live().length} 笔${hasIncome() ? '' : `，合计 ${rm(total())}`}`);

  // ---------- 改分类 ----------
  const fillCats = (i) => { i.pickKind = i.tx.kind; i.cats.replaceChildren(...catCells(store, i.tx, (id) => choose(i, id))); };
  function toggle(i) {
    const open = !!i.pick;
    page.closePick();
    if (open) return;
    i.cats = h('div', { class: 'ai-cats', role: 'group', 'aria-label': '分类' });
    fillCats(i);
    i.pick = h('div', { class: 'aip-pick' }, i.cats, live().length > 1 ? h('button', { type: 'button', class: 'aip-drop pressable', on: { click: () => drop(i) } }, '不要这一笔') : null,
      photo ? h('button', { type: 'button', class: 'aip-edit pressable', on: { click: () => edit(i) } }, '改金额、日期') : null);
    i.row.setAttribute('aria-expanded', 'true');
    i.el.append(i.pick);
    page.closePick = () => {
      page.closePick = () => {};
      i.row.setAttribute('aria-expanded', 'false');
      i.pick.remove();
      i.pick = null;
    };
    page.reveal(i.el);
  }
  function edit(i) { // 在点击里直接打开：键盘才叫得出来
    const tx = now(i);
    if (!tx) { draw(); return; } // 同步刚拉回「删掉」、整轮还没完：画面还没通知，直接开会变成新的一笔
    const was = i.say;
    page.edit(tx, () => {
      page.closePick();
      draw();
      focus(off ? backBtn : i.row);
      if (!off && i.say !== was) announce(i.say);
    });
  }
  function choose(i, categoryId) {
    i.picked = true; // 他自己选过了：AI 不能换
    const had = i.pick.contains(document.activeElement);
    page.closePick();
    if (had) focus(i.row); // 按的那颗不见了，焦点跟着走。光标还在输入条就不搬，键盘才不会收
    if (categoryId === i.tx.category_id) { draw(); return; }
    change(() => touch(i, () => store.recategorize(i.id, { kind: i.tx.kind, categoryId, ifUpdatedAt: now(i)?.updated_at })), () => {
      if (!i.live) return;
      announce(i.say);
      page.happy(1);
    });
  }

  // ---------- 不要这一笔、全部撤销、放回去 ----------
  const now = (i) => store.transactions().find((t) => t.id === i.id);
  /** 动一笔账；首页「刚存好」的标记跟着账走。 */
  async function touch(i, work) {
    if (await work() === null && now(i)) throw new Error('Changed'); // 同一下被同步改过
    if (!now(i)) unmarkSaved(i.id); else if (!page.isClosed()) markSaved(i.id, true);
  }
  /** 一件一件来：存不进就说一声，画面照账现在的样子。 */
  function change(work, after) {
    queue = queue.then(async () => {
      oops.remove();
      let bad = null;
      try { await work(); } catch (e) { bad = e; warn(e); }
      if (page.isClosed()) return;
      draw();
      if (!bad) { after(); return; }
      el.append(oops);
      page.reveal(oops);
      announce(NOT_SAVED);
    }).catch(warn); // 画的时候出错也不能堵住后面的
  }
  function drop(i) {
    const had = i.pick.contains(document.activeElement);
    page.closePick();
    change(() => touch(i, () => store.deleteTransaction(i.id)), () => {
      const at = items.indexOf(i);
      const near = items.slice(at).find((x) => x.live) ?? items.slice(0, at).reverse().find((x) => x.live);
      if (had) focus(near?.row ?? backBtn);
      page.toast = showToast(`${toastTxText(i.tx, store.categoryById(i.tx.category_id))} 没有记`, {
        host: page.bar, actionLabel: '放回去',
        onAction: () => {
          const mine = !!document.activeElement?.closest?.('.toast');
          change(() => bring(i), () => { if (mine) focus(i.row); page.happy(1); announce(line()); });
        },
      });
    });
  }
  function undo() {
    const had = el.contains(document.activeElement);
    page.closePick();
    page.toast?.close();
    change(async () => {
      for (const i of live()) { await touch(i, () => store.deleteTransaction(i.id)); undone.push(i); }
    }, () => {
      if (had) focus(backBtn);
      page.idle();
      announce(undoneText.textContent);
    });
  }
  function putBack() {
    const had = el.contains(document.activeElement);
    change(async () => {
      for (const i of undone.length ? [...undone] : items) { await bring(i); undone = undone.filter((x) => x !== i); }
    }, () => {
      if (had) focus(undoBtn);
      page.happy(1);
      announce(line());
    });
  }
  async function bring(i) {
    await touch(i, () => store.restoreTransaction(i.id));
  }

  const wait = (text = photo ? photo.wait : '在记') => { doing.textContent = text; put(WAIT); };
  wait();
  return {
    el, wait,
    ask: (what) => put([what]),
    fail(text, again = null) {
      put([h('p', { class: 'aip-fail' }, photo ? bits(text) : text), ...(again ? [h('button', { type: 'button', class: 'aip-again pressable', on: { click: once(again) } }, '再试一次')] : [])]);
      refocus();
    },
    hold({ title, tx, when, ghost = false, foot = '', button, onPress, main = null }) {
      const cat = rowParts(tx, store.categoryById(tx.category_id));
      const press = once((go) => go()); // 两颗也只算第一下
      const key = (label, cls, go) => h('button', { type: 'button', class: cls, on: { click: () => press(go) } }, glue(label));
      put([
        h('div', { class: 'aip-sum' }, h('span', { class: 'aip-head' }, bits(title))),
        h('div', { class: `aip-items${ghost ? ' is-ghost' : ''}` }, h('div', { class: 'aip-item' }, h('div', { class: 'aip-row' }, rowBits(tx, cat, when, '', null)))),
        main ? h('div', { class: 'aip-ask-two is-even' }, key(main[0], 'pressable is-main', main[1]), key(button, 'pressable', onPress))
          : h('div', { class: 'aip-foot' }, h('span', { class: 'aip-tip' }, bits(foot)), key(button, 'aip-undo pressable', onPress)),
      ]);
      refocus();
      announce([title, sayOf(tx, cat.name, when), foot].filter(Boolean).join('，'));
    },
    done(rows, rest) {
      items = rows;
      more = rest;
      for (const i of items) i.was = i.tx;
      if (photo) { seen.textContent = items[0].seen; page.watch(draw); } // 在「编辑」里删了、又按提示条放回来
      draw();
      refocus();
      if (off) { page.idle(); announce(undoneText.textContent); return; } // 等 AI 的时候在别的手机删了
      page.happy(live().length);
      const twins = live().filter(twinOf).map((i) => `${i.name}，${i.twin}`);
      announce([line(), ...twins, special()].filter(Boolean).join('，')); // 小字只念一次
    },
    /** 先出了卡，AI 后来才回。miss：没认出来的原因；认出来了（账已经换好）、不用说的给 null。 */
    late(i, miss) {
      const was = [i.tx.category_id, hint];
      i.miss = miss;
      draw();
      if (i.tx.category_id !== was[0]) { announce(i.say); page.happy(1); }
      else if (miss && hint !== was[1]) announce(hint);
    },
  };
}
