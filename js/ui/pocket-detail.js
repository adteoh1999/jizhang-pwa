// 一个 Pocket 的里面（v5.3 新样子）：清单那张卡、谁花了多少、大家的账、记一笔、「···」。
// 我自己的账永远从本机算（刚记的马上算进去），别人的用 api.rows() 拿回来存在本机的那份。
// 分期的（v4.9）：标题写哪一期，‹ › 翻以前的；手机只存现在这一期那份，翻到别期当场去拿、关页就没了。
// 停在这一页：每 30 秒、回到 App、关掉上面的面板时去拿；锁屏、开着面板时不拿。日志只记错误种类，不记名字、金额。
import { h } from './dom.js';
import { icon } from './icons.js';
import { depth, onDepthChange, pushLayer } from './nav.js';
import { actionSheet, messageDialog, trapFocus } from './dialogs.js';
import { focusPageStart, pageBar } from './page-bar.js';
import { openEntrySheet } from './entry-sheet.js';
import { onHiddenChange } from './hidden-sync.js';
import { keepFocus } from './invites-page.js';
import { HIDDEN_AMOUNT, showToastLater } from './toast.js';
import { cardView, line, makeCard, money, txLook } from './pocket-card.js';
import { cardFlight } from './pocket-flight.js';
import {
  addEntry, confirmRed, face, openPocketEdit, openPocketInvite, openPocketMembers, openPocketNext, openPocketRename, perform, REASON, staleLine,
} from './pocket-sheets.js';
import { periodBar } from './pocket-period-ui.js';
import { openPocketSplit } from './pocket-split-sheet.js';
import { dueText, makeTrack, splitPart } from './pocket-split-ui.js';
import { todayMY } from '../card-periods.js';
import { formatDayHeader, toLocalDateString } from '../dates.js';
import { formatRM } from '../money.js';
import {
  byline, myPocketTxs, periodTxs, pocketDays, pocketKeys, pocketMembers, pocketMore, pocketPeople, waitLine,
} from '../pocket.js';
import { currentKey, dayMark, periodKey, periodList, periodState, periodTitle, rowsAsk, rulesOf } from '../pocket-period.js';
import { dueLine, givenKeys, leaveSay, mineByPeriod, periodSplit, removeSay } from '../pocket-split.js';
import { normalizeTs } from '../timefmt.js';

const PAGE = 30;
const MAX = 3000; // 服务器一次最多给这么多（PAGE 的倍数：到了就不再放「看更早的」）
const POLL_MS = 30_000;
const FULL = 8;

let seq = 0;

/**
 * openPocketDetail(store, id, { api, refresh, sync, retry, hidden, onAddCategory, from, onClosed, now }) → { close }
 * api＝createPockets 的 { rows, act }；refresh()＝清单页的重新拿清单；sync.syncNow()；retry()＝传不上去的清掉记号、再同步一轮；hidden＝打开时眼睛是不是关着（之后听通知）；
 * onAddCategory＝记一笔里的「＋ 新增」；from＝清单给的，卡从哪里滑上来（见 pocket-flight.js；没给就淡入）；onClosed()＝关掉后叫一次（清单重画）。
 */
export function openPocketDetail(store, id, { api, refresh, sync, retry, hidden, onAddCategory, from, onClosed, now = () => new Date() }) {
  const opener = document.activeElement;
  const uid = `pk-detail-${++seq}`;
  let shown = PAGE;     // 明细最多列几笔；拿到更早的才加大
  let fail = null;      // 上次没拿到的 reason
  let moreState = '';   // 「看更早的」：''、busy、fail
  let gone = false;     // 不在了（被删、被移出）：等上面的面板都关了才说
  let leaving = false;  // 自己按了退出、删掉：不用再说「不在了」
  let closed = false;
  let lastTry = -Infinity;
  let view = null;      // 翻到哪一期；null＝现在这一期（跨了月会自己换）
  let lastKey = null;   // 上次画的是哪一期
  let loaded = false;   // 画面上这一期，别人的账拿到过没有
  let late = false;     // 上面有面板时资料变了：谁花了多少、分摊的卡先不换，关掉才换（新的卡才看得到它出来）
  const old = new Map(); // 翻过的别期 → { rows, more, at }

  // ---------- 骨架 ----------
  const more = h('button', { type: 'button', class: 'pk-more-btn', 'aria-label': '更多', on: { click: () => { menu(); } } }, '•••');
  const top = pageBar({ backLabel: '卡包', onBack: () => handle.close(), titleId: `${uid}-title`, end: more });
  const stale = staleLine(() => { pull(); }, () => focusPageStart(top));
  const bar = periodBar({ onStep: go });
  const card = makeCard();
  const inv = h('button', { type: 'button', class: 'pk-inv pressable', on: { click: () => { invite(); } } }, icon('invite', 18), '邀请');
  const whoEl = h('ul', { class: 'pk-who', role: 'list', 'aria-label': '谁花了多少' });
  const bars = new Map(); // 几号 → 横条
  const wide = (label, onClick) => h('div', { class: 'pk-invite', hidden: true }, h('button', { type: 'button', class: 'info-action pressable', on: { click: onClick } }, ...label));
  const inviteBox = wide([icon('invite', 22), '邀请朋友'], () => { invite(); });
  const nextBox = wide(['开始新的一期'], () => openPocketNext({ pocket: store.pocketById(id), act, today: todayMY(now()) }));
  const count = h('span', { class: 'pk-count', role: 'status' });
  const list = h('div', { class: 'pk-days' });
  const moreBtn = h('button', { type: 'button', class: 'home-more', on: { click: () => { older(); } } });
  const low = h('section', { class: 'pk-sec' }, h('div', { class: 'pk-h' }, h('h3', null, '明细'), count), list, moreBtn);
  const split = splitPart({ id, store, page: () => page, low, act, unsent, redraw: () => { render(); settle(); }, onOpen: () => { const s = scope(); if (s) openPocketSplit({ ...s, hidden, act, page }); } });
  const who = h('section', { class: 'pk-sec' }, h('div', { class: 'pk-h' }, h('h3', null, '谁花了多少'), h('span', { class: 'pk-side' }, split.pill, inv)), whoEl);
  const body = h('div', { class: 'nav-page-body' }, stale.el, bar.el, card.el, nextBox, inviteBox, who, split.el, low);
  // 捲上去的在标题那一行下面慢慢淡掉（css 的 --cut-t），最多 16 高；停在最上面时是 0
  let cut = 0;
  body.addEventListener('scroll', () => {
    const next = Math.max(0, Math.min(16, body.scrollTop));
    if (next !== cut) body.style.setProperty('--cut-t', `${cut = next}px`); // 一样就不写：写了整份明细要重算样式
  }, { passive: true });
  const addBtn = h('button', { type: 'button', class: 'home-add pressable', on: { click: () => add() } }, icon('plus', 20), '记一笔');
  const bg = h('div', { class: 'sky pk-bg', 'aria-hidden': 'true' });
  const page = h('div', { class: 'nav-page pk-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title` },
    bg, top.bar, body, h('div', { class: 'pk-foot' }, addBtn));
  trapFocus(page, page);
  const flight = cardFlight({
    id, page, bg, fades: [top.bar, body], card: card.el, add: addBtn, from,
    ghost() { // 跟清单那张一模一样（现在这一期、写日期）
      const c = makeCard();
      c.paint(cardView(store.pocketById(id), store.transactions(), { hidden, today: todayMY(now()) }), { anim: 'still' });
      return c.el;
    },
  });

  // ---------- 哪一期 ----------
  /** 正在看的那一期。later＝现在这一期或更后面的：日期更晚的账也列。Pocket 没了 → null。 */
  function scope() {
    const p = store.pocketById(id);
    if (!p) return null;
    const rules = rulesOf(p);
    const today = todayMY(now());
    const mine = myPocketTxs(store.transactions(), id);
    const periods = periodList(rules, pocketKeys(p, mine).concat(givenKeys(p)), today);
    const cur = currentKey(rules, today);
    if (view === cur || !periods.includes(view)) view = null; // 翻回现在这一期、或那一期被改没了
    const key = view ?? cur;
    const at = periods.indexOf(key);
    return { p, rules, today, mine, periods, cur, key, at, later: at >= periods.indexOf(cur) };
  }
  /** 要跟服务器拿什么；不重新算的 → undefined。 */
  const want = (s) => (s ? rowsAsk(s) : undefined);
  /** 翻到那一期；翻不到的（下一期、以后的月份）＝现在这一期。 */
  function show(key) {
    view = key;
    if (scope()?.key !== lastKey) body.scrollTop = 0;
    render();
  }
  function go(step) {
    const s = scope();
    const to = s?.periods[s.at + step];
    if (!to) return;
    show(to);
    if (!busy) pull(); // 正在拿的话，拿完会看到换了期、自己再拿
  }

  // ---------- 画面 ----------
  // 内容一样就不碰节点：每 30 秒拿一次，焦点、读屏、捲动位置才不会跳
  const drawn = new Map();
  function when(key, value, draw) {
    const sig = JSON.stringify(value);
    if (drawn.get(key) === sig) return;
    drawn.set(key, sig);
    draw(value);
  }

  /** 谁花了多少。lines＝每个人「该付」那一行（见 dueLine；没设分摊都是 null）。anim 见 makeBar。 */
  function drawWho({ people, lines }, anim) {
    // 有那一格的时候横条要一样长才对得齐：金额那一栏都照最长的那个留位置
    const wide = !hidden && lines.some(Boolean) ? people.map((m) => formatRM(m.spent)).reduce((a, b) => (b.length > a.length ? b : a)) : null;
    whoEl.replaceChildren(...people.map((m, i) => {
      if (!bars.has(m.no)) bars.set(m.no, makeTrack());
      const { el, set, mark } = bars.get(m.no);
      set(hidden ? 0 : m.share, { anim });
      mark(hidden ? null : lines[i]?.x ?? null);
      return h('li', { class: m.left ? 'is-left' : null }, face(m, 'is-lg'),
        h('span', { class: 'pkw-text' }, h('span', { class: 'pkw-n' }, h('span', { class: 't' }, m.name), m.left && h('span', { class: 'pkw-q' }, '已退出')), el),
        h('span', { class: 'pkw-a', 'data-w': wide }, money(m.spent, hidden), dueText(lines[i], hidden)));
    }));
  }

  function row(t, names) {
    const look = txLook(store, t);
    return line({
      key: t.key, lead: h('span', { class: `pk-ic${look.muted ? ' is-muted' : ''}`, 'aria-hidden': 'true' }, icon(look.ico, 22)), sr: look.sr, title: t.note || look.title,
      sub: [t.note && [h('span', { class: 'pk-by-c' }, look.title), h('span', { class: 'pk-by-dot' }, ' · ')], h('span', { class: 'pk-by-n' }, byline(names.get(t.no)))],
      amount: money(t.amount_minor, hidden),
      onClick: t.mine && (() => openEntrySheet(store, { transaction: t, onAddCategory, amountsHidden: () => hidden, toastHost: page })),
    });
  }

  function drawList({ days, names, today, marks, cut, none }) {
    const at = list.contains(document.activeElement) ? document.activeElement.closest('[data-key]').getAttribute('data-key') : null;
    const by = new Map(names);
    list.replaceChildren(...days.map((d, i) => h('section', { class: 'pkd' },
      h('h4', { class: 'pkd-h' }, h('span', null, [formatDayHeader(d.date, today), marks[i]].filter(Boolean).join(' · ')),
        // 还有更早的：最后那天可能没列完，不写合计
        h('span', null, cut && i === days.length - 1 ? '' : money(d.items.reduce((n, t) => n + t.amount_minor, 0), hidden))),
      h('ul', { class: 'pkl-list', role: 'list' }, d.items.map((t) => row(t, by))))));
    if (none) list.append(h('p', { class: 'pk-none' }, '还没有人记账'));
    if (at) [...list.querySelectorAll('.pkl')].find((e) => e.getAttribute('data-key') === at)?.querySelector('button')?.focus({ preventScroll: true });
  }

  function paint(reason) {
    const s = scope();
    if (!s) { gone = true; return; } // 画面先留着，settle() 关掉
    const { p, rules, today, key } = s;
    const moved = lastKey !== key; // 手翻的、跨了月、选法改了都算：笔数从头来
    if (moved) { shown = PAGE; moreState = ''; }
    lastKey = key;
    const saved = store.pocketRows(id);
    const got = key === s.cur ? (saved?.key === key ? saved : null) : old.get(key) ?? null; // 存的是别期的：当还没拿到
    loaded = !!got;
    const [mine, rows] = [s.mine, got ? got.rows : []].map((txs) => periodTxs(txs, rules, key, s.later));
    const me = p.members.find((m) => m.me);
    const state = periodState(rules, key, today);
    const sub = state.waiting && !p.owner ? `${state.text} · ${waitLine(p.members.find((m) => m.owner).name)}` : state.text;
    const solo = p.members.length === 1; // 只有我、没人退出过（一定是建的人）
    const anim = reason === 'eye' ? 'still' : undefined;
    const had = page.contains(document.activeElement);

    when('title', p.name, () => { top.titleEl.textContent = p.name; });
    when('bar', key === 'all' ? null : { title: periodTitle(rules, key, today), sub, prev: s.at > 0, next: s.at < s.periods.length - 1, solo: s.periods.length === 1 }, (v) => {
      bar.el.hidden = !v;
      if (v) bar.set(v);
    });
    when('card', cardView(p, s.mine, { key, hidden, today }), (v) => card.paint(v, { dated: false, anim: reason === 'enter' ? 'still' : anim })); // 进来时跟清单那张一样长
    who.hidden = solo;
    inv.hidden = !p.owner || pocketMembers(p).length >= FULL;
    late = reason === 'data' && depth() > level;
    split.paint(s, { hidden, reason, covered: late }, (sp) => {
      if (solo) return;
      const people = pocketPeople(p, s.mine, key, hidden, sp.row?.w);
      when('who', { hidden, people, lines: people.map((m) => dueLine(sp, m, key, s.cur)) }, (v) => drawWho(v, anim));
    });
    nextBox.hidden = !(p.owner && state.waiting);
    inviteBox.hidden = !solo || !nextBox.hidden;

    const days = pocketDays(mine, rows, me.no, shown);
    const items = days.reduce((n, d) => n + d.items.length, 0);
    const cut = pocketMore(mine, rows, !!got && got.more, shown);
    when('list', {
      days, today: toLocalDateString(now()), marks: days.map((d) => dayMark(rules, key, d.date, today)), cut, none: !!got && items === 0, hidden,
      names: p.members.map((m) => [m.no, m.me ? '我' : m.name]), cats: mine.map((t) => store.categoryById(t.category_id)),
    }, drawList);
    when('count', got ? (items === 0 ? '' : cut ? `最近 ${items} 笔` : `${items} 笔`) : (fail ? '' : '正在读取…'), (text) => { count.textContent = text; });
    when('more', !cut || shown >= MAX ? null : moreState, (s) => {
      moreBtn.hidden = s === null;
      moreBtn.textContent = s === 'busy' ? '正在读取…' : s === 'fail' ? '连不上，再试一次' : '看更早的';
    });
    stale.set(fail, got ? got.at : store.pocketsAt(), now());
    keepFocus(page, had, [top.backBtn]);
  }

  function render(reason = 'data') {
    try {
      paint(reason);
    } catch (e) {
      console.error(`[pocket] 画明细失败：${e?.name || 'Error'}`);
    }
  }

  // ---------- 拿别人的账 ----------
  let queue = Promise.resolve(); // 一个一个拿，画面才不会被晚到的旧资料盖掉
  let busy = 0;
  function pull(n = shown) {
    const key = lastKey;
    busy += 1;
    queue = queue.then(async () => {
      lastTry = now().getTime();
      let r;
      let again = false;
      try {
        const ask = want(scope());
        const count = lastKey === key ? Math.max(n, shown) : shown; // 排队的时候翻了页：笔数从头来
        r = await api.rows(id, count, ...(ask ? [ask] : []));
        if (r.ok && ask && !ask.save) old.set(ask.key, { ...r.data, at: now().getTime() });
        const next = want(scope()); // 等的时候翻了页、跨了月，或拿回来才知道选法改了
        if (r.ok && next?.key === ask?.key) shown = Math.max(count, shown);
        again = JSON.stringify(next) !== JSON.stringify(ask);
      } catch (e) { // 当成没拿到：后面排队的、之后每 30 秒那次照样要跑
        console.error(`[pocket] 拿明细失败：${e?.name || 'Error'}`);
        r = { ok: false, reason: 'error' };
      }
      busy -= 1;
      gone = gone || r.reason === 'gone';
      fail = r.ok || gone ? null : r.reason;
      if (closed) return r;
      render();
      settle();
      if (again && !gone && !busy) pull();
      return r;
    });
    return queue;
  }
  async function older() {
    if (moreState === 'busy') return;
    moreState = 'busy';
    render();
    const key = lastKey;
    const r = await pull(shown + PAGE);
    if (lastKey !== key) return; // 翻到别期了
    moreState = r.ok ? '' : 'fail';
    render();
  }

  /** 不在了：上面没有面板时才关掉这一页、说一句。 */
  function settle() {
    if (!gone || leaving || closed || depth() !== level) return;
    handle.close();
    refresh();
    messageDialog({ title: '这个 Pocket 已经不在了', message: '你自己记的账都还在。' });
  }
  const watching = () => !closed && !document.hidden && depth() === level;
  function back() { // 上面的面板关掉了
    if (!watching()) return;
    if (!page.contains(document.activeElement)) focusPageStart(top);
    if (late) render();
    settle();
    if (!gone && !busy && ((!loaded && !fail) || now().getTime() - lastTry >= POLL_MS)) pull(); // 开着面板时跨了月：马上拿
  }
  let timer = 0;
  function poll() {
    timer = setTimeout(poll, POLL_MS);
    if (watching() && !busy) pull();
  }
  const onVisible = () => { if (watching() && !busy) pull(); };

  /**
   * 做一件事，再看一次（look）刚拿到的样子。没收到回应、或服务器说不在了、分期刚在别的地方改过：看到的已经是这样（done）就算成功。
   * 回 { ok: true[, data] } 或 { ok: false, reason }；reason 是 gone＝真的不在了，back() 会说。
   */
  async function act(action, args, done, look = pull) {
    const r = await api.act(action, args);
    if (!r.ok && !['net', 'gone', 'changed'].includes(r.reason)) return r;
    const seen = await look();
    if (r.ok) return r;
    if (seen.ok && done(store.pocketById(id))) return { ok: true };
    if (seen.reason === 'gone') return seen;
    return r.reason === 'gone' ? { ok: false, reason: seen.ok ? 'error' : 'net' } : r;
  }

  // ---------- 操作 ----------
  function add() {
    const s = scope();
    if (!s) return;
    addEntry(store, s.p, s.key, { onAddCategory, now, onSaved: ({ occurredOn }) => { show(periodKey(s.rules, occurredOn)); pull(); } }); // 停在那笔账的那一期
  }

  const usable = (p) => {
    const until = p?.invite && Date.parse(normalizeTs(p.invite.expires_at));
    return until > now().getTime() ? p.invite : null;
  };
  async function invite() {
    const p = store.pocketById(id);
    if (pocketMembers(p).length >= FULL) { messageDialog({ title: REASON.full }); return; }
    let code = usable(p);
    if (!code) {
      const r = await perform('正在拿邀请码…', '没拿到邀请码', () => act('invite', { pocket: id }, usable));
      if (!r.ok) return;
      code = usable(store.pocketById(id)) || r.data;
    }
    openPocketInvite({ pocket: store.pocketById(id), invite: code, act });
  }

  /** 退出、删掉：先问，做好就关掉这一页。before() 回不能做的原因。 */
  async function quit({ action, title, message, label, busyText, failTitle, said, before = () => null }) {
    if (!await confirmRed(title, message, label)) return;
    leaving = true;
    const r = await perform(busyText, failTitle, async () => {
      const no = await before();
      return no ? { ok: false, reason: no } : act(action, { pocket: id }, (p) => !p, refresh);
    });
    leaving = false;
    if (!r.ok) { settle(); return; }
    handle.close();
    showToastLater(said);
  }
  async function unsent(again) { // 退出之后才传上去的账进不了 Pocket：先传完。again：传不上去的也再试一次
    const left = () => store.syncCounts().txPending > 0;
    if (again || left()) await Promise.race([again ? retry() : sync.syncNow(), new Promise((r) => { setTimeout(r, 25_000); })]); // 同登出：一轮最多 120 秒，不能挡那么久
    return left() ? 'unsent' : null;
  }
  /**
   * 退出。放进来、拿出来却传不上去的（有错误记号）再试一次，还是不行也不挡，但要先说有几笔会怎样；
   * 早就在里面、后来改了才传不上去的不算（里面有改之前的）。拿出来、换到别的 Pocket 的只知道动过、不知道原本在哪一个，一律算（宁可多说）。
   */
  function leave(p) {
    const s = scope();
    const owe = leaveSay(p, periodSplit(p, mineByPeriod(s.rules, s.mine), s.cur), (v) => (hidden ? HIDDEN_AMOUNT : formatRM(v)));
    const stuck = () => {
      const bad = store.transactions().filter((t) => t.sync_error && t.pocket_set);
      return [myPocketTxs(bad, id).length, bad.filter((t) => t.pocket_id !== id).length];
    };
    const [put, taken] = stuck();
    const more = () => { const [a, b] = stuck(); return a > put || b > taken; };
    const again = '还没传上去，退出前会再试一次';
    const say = put && taken ? `有 ${put + taken} 笔${again}。还是不行的话，放进来的 ${put} 笔不会出现在里面，拿出来的 ${taken} 笔会留在里面。`
      : put ? `有 ${put} 笔${again}，还是不行就不会出现在这个 Pocket 里。`
        : taken ? `有 ${taken} 笔拿出来的${again}，还是不行就会留在里面。` : '';
    quit({
      action: 'leave', title: `退出「${p.name}」？`, label: '退出',
      message: `你放进来的账会留在里面，自己的账也都还在。${owe}${say}`,
      busyText: '正在退出…', failTitle: '没退出', said: `退出了「${p.name}」`,
      before: async () => await unsent(put + taken > 0) || (more() ? 'stuck' : null), // 刚刚那一下才传不上去的，还没跟他说过
    });
  }

  async function menu() {
    const p = store.pocketById(id);
    if (!p) return;
    const items = [
      p.owner && ['邀请朋友', invite],
      ['成员', () => openPocketMembers({
        store, id, act, kickSay: (no) => { const s = scope(); return removeSay(s.p, periodSplit(s.p, mineByPeriod(s.rules, s.mine), s.cur), no); },
      })],
      p.owner && ['Pocket 设置', () => openPocketEdit({ pocket: p, act, keys: pocketKeys(p, myPocketTxs(store.transactions(), id)), today: todayMY(now()), syncFirst: () => unsent() })],
      ['改我在这里的名字', () => openPocketRename({ pocket: p, act })],
      p.owner
        ? ['删掉这个 Pocket', () => quit({
          action: 'delete', title: `删掉「${p.name}」？`, message: `大家都会看不到它，不能复原。每个人自己记的账都还在。${p.given?.length ? '补过的记录也会不见。' : ''}`, label: '删掉',
          busyText: '正在删掉…', failTitle: '没删掉', said: `删掉了「${p.name}」`,
        }), 'destructive']
        : ['退出这个 Pocket', () => leave(p), 'destructive'],
    ].filter(Boolean);
    const pick = await actionSheet({ actions: [...items.map(([label, , style]) => ({ label, style })), { label: '取消', style: 'cancel' }] });
    items.find(([label]) => label === pick)?.[1]();
  }

  // ---------- 入栈 ----------
  const offs = [
    store.subscribe(() => { render(); settle(); }),
    onHiddenChange((next) => { hidden = next; render('eye'); }),
    onDepthChange(() => queueMicrotask(back)), // 等面板自己的 onClose（还原焦点、开下一个）跑完
  ];
  const handle = pushLayer({
    element: page,
    onClose: () => {
      closed = true;
      clearTimeout(timer);
      for (const off of offs) off();
      document.removeEventListener('visibilitychange', onVisible);
      for (const el of page.querySelectorAll('.toast')) document.body.append(el); // 「撤销」还来得及按
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
      if (onClosed) onClosed();
      flight.leave(() => page.remove(), !gone);
    },
  });
  const level = depth();
  document.addEventListener('visibilitychange', onVisible);

  render('enter');
  document.body.append(page);
  focusPageStart(top);
  flight.enter();
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) page.classList.add('is-visible'); }));
  timer = setTimeout(poll, POLL_MS);
  pull();
  return { close: handle.close };
}
