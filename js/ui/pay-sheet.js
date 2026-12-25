// 付款通知的小面板「自动记账」（v5.1）：点通知、点首页「1 笔等你决定」打开。记好的可以改分类、撤销；要先问的按「要记」「不用」「撤销」。
// 问句在 js/auto-asks.js。这里不写新的账：服务器记好、同步拿回来才有，所以跟 Telegram 两边都按也只有一笔。
import { h } from './dom.js';
import { openSheet } from './sheet.js';
import { createBot } from './bot.js';
import { openEntrySheet } from './entry-sheet.js';
import { carryBot, cardHead, catCells } from './note-card.js';
import { failText } from './pocket-sheets.js';
import { announce } from './announce.js';
import { animate, cancelAnims, markSaved, reducedMotion, unmarkSaved, EASE_OUT } from './motion.js';
import { formatRM } from '../money.js';
import { formatDayHeader, todayLocal } from '../dates.js';

const WHY = {
  big: '超过 RM 1,000，先问你一声',
  similar: '已经有一笔一样金额的，怕记两次', // 那笔也还没按、或已经删了
  pending_dup: '这两天有一笔一样的，怕记两次',
  income: '有人转钱给你',
  topup: '看不出是充话费，还是充进你自己的 TNG',
  declined: '看起来没有付成功',
  card: '可能是外币',
  unsure: '通知写得跟平常不一样',
  ai: 'AI 看出来的，你看一下对不对',
  self: '看起来是转给你自己',
  cancelled: 'TNG 说这笔取消了',
  topup_failed: 'TNG 说这笔充值没成功',
};
const EDIT = '分类不对可以改';
const HOLD = '可能是油站先扣的，加完油记得改成实际金额';
const ELSEWHERE = '别的地方先按了';
const NOT_DONE = '没按成';
const NOT_SURE = '不知道有没有按成';
const whyNot = (reason) => (['relogin', 'switched'].includes(reason) ? failText(reason) : reason === 'offline' ? '现在没有网络，有网络再按' : '服务器出了点问题，等一下再按');

const rm = (tx) => formatRM(tx.amount_minor, { sign: 'none' });

/** 为什么要先问他（设计 §5 的表）。 */
export function askWhy({ reason, similar }, { today }) {
  if (reason === 'similar' && similar && !similar.deleted) return `${formatDayHeader(similar.occurred_on, today).replace(/ 周.$/, '')}已经有一笔 ${rm(similar)}，怕记两次`;
  return WHY[reason] || '先问你一声';
}

/** 换掉里面的东西；没变就不动（重放会再跳一次、焦点会不见）。 */
function put(el, kids) {
  if (kids.length !== el.children.length || kids.some((k, i) => el.children[i] !== k)) el.replaceChildren(...kids);
}

let shown = null; // 同一时间只开一个

/**
 * link：js/pay-link.js 认出来的 { open: 'tx' | 'ask', id, hold }；null＝从第一笔还没按的看起，没有就不开（回 null）。已经开着就换到那一笔。
 * asks：js/auto-asks.js；sync：js/sync.js；homeBot：首页那颗圆扣（home.js），面板开着时让出来。
 */
export function openPaySheet(store, { asks, sync, link = null, homeBot, onAddCategory, isOnline = () => navigator.onLine !== false }) {
  const first = link ?? (asks.list().length ? { open: 'ask', id: asks.list()[0].id } : null);
  if (!first) return null;
  if (shown) { shown.go(first); return shown; }

  let sheet = null;
  let closed = false;
  let seated = false; // 圆扣飞过来坐好了
  let said = '';      // 现在画着的大字小字和那张卡
  const pressed = new Set(); // 在这里按过的：结果到了不会说「别的地方先按了」
  // 正在看的那笔。phase：find 找、lost 找不到、ask 问他、out 有结果。tx：卡上画的。want：服务器说的结果，手机那份还没跟上（按钮先不能按）；跟上了＝null
  let cur = null;

  const face = h('div', { class: 'bot pay-bot', 'aria-hidden': 'true' });
  const bot = createBot(face);
  const button = (label, onClick, cls = '') => h('button', { type: 'button', class: `ai-btn pressable${cls}`, on: { click: onClick } }, label);
  const q = h('div', { class: 'pay-q', tabindex: '-1' });
  const yesBtn = button('', () => press(true), ' is-main');
  const noBtn = button('不用', () => press(false));
  const editBtn = button('改分类', () => (grid.hidden ? openPick() : slide(closePick)));
  const undoBtn = button('撤销', () => change(() => store.deleteTransaction(cur.id)));
  const head = h('div');
  const two = h('div', { class: 'ai-two' });
  const grid = h('div', { class: 'ai-cats', role: 'group', 'aria-label': '分类', hidden: true });
  const barText = h('span', { class: 'ai-undone-text' });
  const backBtn = h('button', { type: 'button', class: 'ai-back', on: { click: () => (cur.never ? press(true, true) : change(() => store.restoreTransaction(cur.id))) } });
  const bar = h('div', { class: 'ai-undone' }, barText, backBtn);
  const box = h('div', { class: 'pay-box' });
  const more = h('div', { class: 'pay-more' });
  const scroll = h('div', { class: 'pay-scroll' }, q, box, more);
  const content = h('div', { class: 'pay' }, h('div', { class: 'pay-face' }, face), scroll);

  const live = (id) => store.transactions().find((t) => t.id === id);
  const asked = (id) => asks.list().find((a) => a.id === id);

  // ---------- 画面 ----------
  /** 面板高度变了：从现在看到的地方滑过去。 */
  function slide(paint) {
    const { panel, overlay } = sheet ?? {};
    const moving = !panel || ['is-entering', 'is-dragging'].some((c) => panel.classList.contains(c));
    const [from, tall] = moving ? [] : [panel.getBoundingClientRect().top, panel.offsetHeight];
    paint();
    if (sheet) carry.resettle();
    if (moving || panel.offsetHeight === tall) return;
    cancelAnims(panel, { id: 'pay' });
    const d = Math.round(from - (overlay.clientHeight - panel.offsetHeight));
    if (d && !reducedMotion()) animate(panel, [{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 460, easing: EASE_OUT, id: 'pay' });
  }

  function words() {
    const { phase, a, tx, big, small, never, holdAt } = cur;
    if (phase === 'find') return ['正在找这一笔', ''];
    if (phase === 'ask') return [big || (a.ask === 'undo' ? '要撤销吗？' : '这笔要记吗？'), small || askWhy(a, { today: todayLocal() })];
    if (phase === 'lost') return [big, small];
    if (cur.on) return [big || '记好了', small || (holdAt && holdAt === tx.updated_at ? HOLD : EDIT)];
    return [big || (never ? '好，不记' : '撤销了'), small || (never ? '按错了可以改回来' : '按错了可以放回去')];
  }

  function draw() {
    const { phase, a, card, busy, want } = cur;
    const row = phase === 'out' && live(cur.id);
    cur.on = phase === 'out' && (want ?? !!row);
    if (row) { cur.tx = row; cur.never = false; }
    const { tx, on } = cur;
    const [big, small] = words();
    let line = '';
    let inside = [];
    if (phase === 'ask' || on) {
      const top = cardHead(store, tx);
      line = top.line;
      const mark = `${line}|${!!row}`;
      if (card.mark !== mark) { // 手机有那笔了才点得开
        card.mark = mark;
        closePick(); // 换了一笔、收支改了：格子是旧的
        if (card.top?.tagName !== (row ? 'BUTTON' : 'DIV')) { // 同一颗留着：从编辑画面回来，焦点要回得到它
          card.top = row ? h('button', { type: 'button', class: 'ai-card-head', on: { click: edit } }) : h('div', { class: 'ai-card-head' });
          head.replaceChildren(card.top);
        }
        card.top.replaceChildren(...top.els);
      }
      put(two, on ? [editBtn, undoBtn] : [yesBtn, noBtn]);
      put(card.el, [head, two, grid]);
      inside = [card.el];
    } else if (phase === 'out') {
      const off = big !== NOT_SURE;
      line = `${rm(tx)}${off ? ' 没有记' : ''}`;
      barText.replaceChildren(...(off ? [`${rm(tx)} `, h('span', { class: 'nb' }, '没有记')] : [line]));
      backBtn.textContent = cur.never ? '还是要记' : '放回去';
      inside = [bar];
    }
    if (!on) closePick();
    if (phase === 'ask') yesBtn.textContent = a.ask === 'undo' ? '撤销' : '要记';
    for (const b of [yesBtn, noBtn, editBtn, undoBtn, backBtn]) b.disabled = busy || want !== null;
    put(box, inside);
    box.classList.toggle('is-wait', phase === 'find');

    const left = asks.list().filter((x) => phase !== 'ask' || x.id !== cur.id).length;
    const rest = `${phase}|${left}`;
    if (more.rest !== rest) {
      more.rest = rest;
      const text = `还有 ${left} 笔`;
      more.replaceChildren(...(!left || phase === 'find' ? [] : [phase === 'ask' ? h('p', { class: 'pay-rest' }, text)
        : h('button', { type: 'button', class: 'pay-rest', on: { click: () => begin({ open: 'ask', id: asks.list()[0].id }) } }, `${text} ›`)]));
    }

    const now = [big, small, line].filter(Boolean).join('，');
    if (now === said) return;
    said = now;
    if (q.shown !== big + small) {
      q.shown = big + small;
      q.replaceChildren(h('p', { class: 'pay-big' }, big), h('p', { class: 'pay-small' }, small));
      scroll.scrollTop = 0; // 字很大、捲下去按的：换了话要看得到
    }
    if (!sheet) return;
    const at = document.activeElement;
    if (!at || at === document.body || !at.isConnected) q.focus({ preventScroll: true }); // 按的那颗不见了：焦点回到这句话，读屏会念
    else announce(now);
  }
  const show = (o) => { Object.assign(cur, o); slide(draw); };
  const edit = () => openEntrySheet(store, { transaction: cur.tx, onAddCategory, onClosed: () => { if (!closed && !cur.on) q.focus({ preventScroll: true }); } }); // 在里面删了：卡片不见了

  function pose() { // 刚看到这一笔
    if (cur.phase === 'find' || cur.busy) { bot.ask(false); bot.think(); return; }
    bot.idle();
    bot.ask(false);
    if (!seated) return;
    if (cur.phase === 'ask') bot.ask(true);
    else if (cur.on) bot.smile();
  }

  // ---------- 换到一笔、找那一笔 ----------
  function begin({ open, id, hold = false }) {
    cur = { id, open, hold, phase: 'find', a: null, tx: null, want: null, busy: false, big: '', small: '', never: false, on: false, card: { el: h('div', { class: 'ai-card', role: 'group' }), mark: '' } };
    locate(cur);
  }

  /** 有问句就问他，账在就是记好了；都没有回 false。 */
  function settle(me, small = '') {
    const a = asked(me.id);
    const row = live(me.id);
    if (!a && !row) return false;
    show({ busy: false, big: '', small: a ? '' : small, ...(a ? { phase: 'ask', a, tx: { ...a, source: 'bot', via: a.src } } : { phase: 'out', tx: row, holdAt: me.hold && row.updated_at }) });
    pose();
    return true;
  }
  const lose = (big, small = '') => { show({ phase: 'lost', busy: false, big, small }); pose(); };
  const gone = (me) => lose(me.open === 'tx' || me.a?.ask === 'undo' ? '这笔已经删除了' : '这笔已经决定过了');

  /** again：本来在问他，问句不见了（别的地方按了，或自己按了没收到回应）。 */
  async function locate(me, again = false) {
    const mine = () => !closed && cur === me;
    if (!again && (me.open === 'tx' || asked(me.id)) && settle(me)) return;
    show({ busy: true });
    pose();
    if (!isOnline()) { lose('现在没有网络', '有网络了再点一次'); return; }
    let sure = true;
    if (!again && me.open === 'ask') { // 手机有那笔也要先问：可能是问他要不要撤销
      sure = await asks.refresh();
      if (!mine() || settle(me)) return;
    }
    sure = await sync.syncNow() === 'ok' && sure;
    if (!mine() || settle(me, again && !pressed.has(me.id) ? ELSEWHERE : '')) return;
    if (sure) gone(me); else lose('还没找到这一笔', '等一下再点一次');
  }

  // ---------- 按下去 ----------
  /** 问句：送给服务器。面板关了也要把结果收好（同步、首页飘出来）。 */
  async function press(yes, again = false) {
    const me = cur;
    const { a } = me;
    pressed.add(me.id);
    show({ busy: true });
    pose();
    const r = await asks.answer(a, yes, { again });
    const up = !!r.tx && !r.tx.deleted; // 现在账上有这笔
    if (up && a.ask === 'add') markSaved(me.id, true);
    const unsure = r.reason === 'net' || r.reason === 'busy';
    if (r.tx || unsure) sync.syncNow().then((done) => { // 同步完还是跟服务器刚才说的不一样：别的地方又改了，照手机这份写
      if (done === 'ok' && !closed && cur === me && me.want !== null) show({ want: null, big: '', small: '' });
    });
    if (closed || cur !== me) return;
    if (r.state === 'gone') { gone(me); return; }
    if (!r.ok || r.state === 'open') {
      if (me.phase === 'ask' && !asked(me.id)) { locate(me, true); return; } // 还在送的时候问句就不见了：去找结果
      const [big, small] = unsure ? [NOT_SURE, `等一下再按一次${a.ask === 'add' ? '，不会记两次' : ''}`] : [NOT_DONE, whyNot(r.reason)];
      show({ busy: false, big, small });
      bot.huh();
      if (me.phase === 'ask') bot.ask(true); // 做完那个表情，回到问他的样子
      return;
    }
    const want = r.tx && up !== !!live(me.id) ? up : null;
    show({
      phase: 'out', busy: false, want, never: a.ask === 'add' && !r.tx, tx: { ...me.tx, ...r.tx },
      big: up && a.ask === 'undo' ? '好，不撤销' : '', small: up === (yes === (a.ask === 'add')) ? '' : ELSEWHERE,
    });
    if (up && a.ask === 'add') bot.happy(); else bot.wink(a.ask === 'undo' && !up ? 1 : 2);
  }

  /** 改分类、撤销、放回去：在手机上做。存不进就说一声，画面不动。 */
  async function change(work) {
    const me = cur;
    try {
      if (await work() === null && live(me.id)) throw new Error('Changed'); // 同一下被同步改过
    } catch (e) {
      console.warn(`[pay-sheet] 没存成：${e?.name || 'Error'}`); // 只记种类
      if (!closed && cur === me) show({ small: '没存成功，再试一次' });
      return;
    }
    const row = live(me.id);
    if (row) markSaved(me.id, true); else unmarkSaved(me.id);
    if (closed || cur !== me) return;
    show({ big: '', small: '' });
    if (row) bot.happy(); else bot.wink(1);
  }

  function openPick() {
    slide(() => {
      editBtn.setAttribute('aria-expanded', 'true');
      grid.hidden = false;
      grid.replaceChildren(...catCells(store, cur.tx, (categoryId) => {
        const { id, tx } = cur;
        if (grid.contains(document.activeElement)) editBtn.focus({ preventScroll: true }); // 按的那格不见了，焦点跟着走
        slide(closePick);
        if (categoryId !== tx.category_id) change(() => store.recategorize(id, { kind: tx.kind, categoryId, ifUpdatedAt: tx.updated_at }));
      }));
    });
    scroll.scrollTop += two.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 16; // 字很大时格子在画面外：按钮那排捲到最上面（淡掉那 16 下面）
  }
  function closePick() {
    editBtn.setAttribute('aria-expanded', 'false');
    grid.hidden = true;
    grid.replaceChildren();
  }

  // ---------- 开、关 ----------
  const carry = carryBot(face, homeBot, () => sheet, () => { seated = true; if (!closed) pose(); });
  editBtn.setAttribute('aria-expanded', 'false');
  bot.start();
  begin(first);
  const offs = [
    asks.subscribe(() => {
      if (cur.phase === 'ask' && !cur.busy && !asked(cur.id)) locate(cur, true);
      else if (cur.phase === 'lost' && asked(cur.id)) settle(cur);
      else show();
    }),
    store.subscribe(() => {
      const row = live(cur.id);
      if (cur.phase === 'lost') { if (row) settle(cur); return; }
      if (cur.phase !== 'out') return;
      if (cur.want === !!row) show({ want: null });
      else if (cur.want === null) show(cur.on === !!row ? {} : { big: '', small: '' });
    }),
  ];
  sheet = openSheet({
    title: '自动记账',
    content,
    rightAction: { label: '完成', bold: true, onClick: () => sheet.close() },
    onClosed: () => {
      closed = true;
      shown = null;
      for (const off of offs) off();
      bot.stop();
      cancelAnims(sheet.panel, { id: 'pay' });
      carry.leave();
    },
  });
  sheet.panel.classList.add('is-pay');
  sheet.panel.children[0].addEventListener('pointerdown', () => cancelAnims(sheet.panel, { id: 'pay' })); // 标题列：下拉要跟着手指
  sheet.overlay.addEventListener('pointerdown', (e) => { if (!face.contains(e.target)) bot.lookAt(e.clientX, e.clientY); });
  q.focus({ preventScroll: true });
  carry.enter();
  shown = {
    close: sheet.close,
    go(next) {
      const me = cur;
      if (next.id !== me.id || me.phase === 'lost') begin(next);
      else if (next.open === 'ask' && me.phase === 'out') { // 看着记好的，来了「要撤销吗」；按过的清单里没有，照现在的样子
        asks.refresh().then(() => { if (!closed && cur === me && asked(me.id)) begin(next); });
      }
    },
  };
  return shown;
}

/** 点通知进来（link 是 js/pay-link.js 认出来的）：没记到的打开「记一笔」，知道金额就先填好；其他打开小面板。 */
export function openPayLink(store, { link, ...o }) {
  if (link.open !== 'add') { openPaySheet(store, { link, ...o }); return; }
  const { kind, amountMinor } = link;
  const cats = store.categories(kind);
  const cat = cats.find((c) => c.id === 'other_income') ?? cats[0]; // 收入只有退款会来：不是工资
  openEntrySheet(store, {
    onAddCategory: o.onAddCategory,
    prefill: amountMinor && { kind, amountMinor, categoryId: cat?.id, date: todayLocal(), note: '' },
  });
}
