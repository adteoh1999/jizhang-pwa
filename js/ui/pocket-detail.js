// 一个 Pocket 的明细（第 4b 段）：还剩多少、谁花了多少、大家的账、记一笔、「···」。外观照样稿 v3。
// 我自己的账永远从本机算（刚记的马上算进去），别人的用 api.rows() 拿回来存在本机的那份。
// 停在这一页：每 30 秒、回到 App、关掉上面的面板时去拿；锁屏、开着面板时不拿。日志只记错误种类，不记名字、金额。
import { h } from './dom.js';
import { icon } from './icons.js';
import { depth, onDepthChange, pushLayer } from './nav.js';
import { actionSheet, messageDialog, trapFocus } from './dialogs.js';
import { focusPageStart, pageBar } from './page-bar.js';
import { openEntrySheet } from './entry-sheet.js';
import { onHiddenChange } from './hidden-sync.js';
import { rowParts } from './home.js';
import { keepFocus } from './invites-page.js';
import { mountRing, ringAnimMode } from './ring.js';
import { HIDDEN_AMOUNT, showToastLater } from './toast.js';
import {
  confirmRed, openPocketEdit, openPocketInvite, openPocketMembers, openPocketRename, perform, REASON, staleLine,
} from './pocket-sheets.js';
import { haptic } from '../tg-chrome.js';
import { formatDayHeader, toLocalDateString } from '../dates.js';
import { formatRM } from '../money.js';
import { byline, memberColor, myPocketTxs, pocketDays, pocketMembers, pocketMore, pocketRing, pocketTotals } from '../pocket.js';
import { normalizeTs } from '../timefmt.js';

const PAGE = 30;
const MAX = 3000; // 服务器一次最多给这么多（PAGE 的倍数：到了就不再放「看更早的」）
const POLL_MS = 30_000;
const FULL = 8;

let seq = 0;

const srOnly = (text) => h('span', { class: 'sr-only' }, text);
/** 圆环中间的大数字：整数越长字越小，99,999,999 也放得进去。 */
const midSize = (int) => (int.length <= 3 ? 38 : int.length <= 5 ? 32 : int.length <= 7 ? 25 : 18);

/**
 * openPocketDetail(store, id, { api, refresh, sync, retry, hidden, onAddCategory, onClosed, now }) → { close }
 * api＝createPockets 的 { rows, act }；refresh()＝清单页的重新拿清单；sync.syncNow()；retry()＝传不上去的清掉记号、再同步一轮；hidden＝打开时眼睛是不是关着（之后听通知）；
 * onAddCategory＝记一笔里的「＋ 新增」；onClosed()＝关掉后叫一次（清单重画）。
 */
export function openPocketDetail(store, id, { api, refresh, sync, retry, hidden, onAddCategory, onClosed, now = () => new Date() }) {
  const opener = document.activeElement;
  const uid = `pk-detail-${++seq}`;
  let shown = PAGE;     // 明细最多列几笔；拿到更早的才加大
  let fail = null;      // 上次没拿到的 reason
  let moreState = '';   // 「看更早的」：''、busy、fail
  let gone = false;     // 不在了（被删、被移出）：等上面的面板都关了才说
  let leaving = false;  // 自己按了退出、删掉：不用再说「不在了」
  let closed = false;
  let lastTry = -Infinity;
  let lastRing = null;

  // ---------- 骨架 ----------
  const more = h('button', { type: 'button', class: 'pk-more-btn', 'aria-label': '更多', on: { click: () => { menu(); } } }, '•••');
  const top = pageBar({ backLabel: '卡包', onBack: () => handle.close(), titleId: `${uid}-title`, end: more });
  const stale = staleLine(() => { pull(); }, () => focusPageStart(top));
  const mid = h('span', { class: 'pk-mid' });
  const ring = mountRing({ size: 184, stroke: 15, variant: 'pkbig', center: mid });
  const sum = h('p', { class: 'sr-only' });
  const spentEl = h('span');
  const split = h('div', { class: 'pk-split', 'aria-hidden': 'true' });
  const legend = h('ul', { class: 'pk-legend', role: 'list' });
  const card = h('article', { class: 'home-card pk-ringcard' }, ring.el, sum,
    h('p', { class: 'pk-split-h' }, h('span', null, '谁花了多少'), spentEl), split, legend);
  const inviteBox = h('div', { class: 'pk-invite', hidden: true },
    h('button', { type: 'button', class: 'info-action pressable', on: { click: () => { invite(); } } }, '邀请朋友'));
  const count = h('span', { class: 'home-drawer-count', role: 'status' });
  const list = h('div', { class: 'pk-days' });
  const moreBtn = h('button', { type: 'button', class: 'home-more', on: { click: () => { older(); } } });
  const body = h('div', { class: 'nav-page-body' }, stale.el, card, inviteBox,
    h('div', { class: 'home-drawer-head pk-dhead' }, h('h3', { class: 'home-drawer-title' }, '明细'), count), list, moreBtn);
  const foot = h('div', { class: 'pk-foot' },
    h('button', { type: 'button', class: 'home-add pressable', on: { click: () => add() } }, icon('plus', 20), '记一笔'));
  const page = h('div', { class: 'nav-page pk-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title` }, top.bar, body, foot);
  trapFocus(page, page);

  // ---------- 画面 ----------
  /** 金额；眼睛关着：画面写点点，读屏念「已隐藏」。 */
  const money = (minor) => (hidden ? [h('span', { 'aria-hidden': 'true' }, HIDDEN_AMOUNT), srOnly('已隐藏')] : formatRM(minor));

  // 内容一样就不碰节点：每 30 秒拿一次，焦点、读屏、捲动位置才不会跳
  const drawn = new Map();
  function when(key, value, draw) {
    const sig = JSON.stringify(value);
    if (drawn.get(key) === sig) return;
    drawn.set(key, sig);
    draw(value);
  }

  function drawCard({ limit, spent, left, people }, reason) {
    const over = !hidden && left < 0; // 关着眼睛就不说有没有超出
    const word = over ? '超出' : '还有';
    const [int, dec] = hidden ? ['••••', ''] : formatRM(Math.abs(left)).slice(3).split('.');
    const num = h('span', { class: 'pk-mid-v' }, h('i', null, 'RM'), h('b', null, int), dec && h('s', null, `.${dec}`));
    num.style.setProperty('--fs', `${midSize(int)}px`);
    const quota = h('span', { class: 'pk-mid-k' }, `额度 ${hidden ? HIDDEN_AMOUNT : formatRM(limit)}`);
    quota.style.setProperty('--fs', `${210 / quota.textContent.length}px`); // 这行靠近圆环下缘，太长会碰到
    mid.replaceChildren(h('span', { class: 'pk-mid-k' }, word), num, quota);
    const view = pocketRing(limit, spent, hidden);
    ring.set(view, { anim: reason === 'eye' ? 'none' : ringAnimMode({ first: !lastRing, reason, moved: false, hidden, prev: lastRing, next: view }) });
    lastRing = view;
    card.classList.toggle('is-over', over);
    sum.textContent = hidden ? '金额和花掉多少已隐藏' : `${word} ${formatRM(Math.abs(left))}，额度 ${formatRM(limit)}，${view.label}`;
    spentEl.replaceChildren('已花 ', ...[money(spent)].flat());
    split.replaceChildren(...people.filter((m) => !hidden && m.spent > 0).map((m) => {
      const bar = h('span', { class: `is-${m.color}` });
      bar.style.flexGrow = String(m.spent);
      return bar;
    }));
    legend.classList.toggle('is-wide', !hidden && people.some((m) => m.spent >= 1_000_000)); // RM 10,000.00 起一栏放不下
    legend.replaceChildren(...people.map((m) => h('li', null,
      h('span', { class: 'pk-legend-n' }, h('span', { class: `pk-dot is-${m.color}`, 'aria-hidden': 'true' }), h('span', { class: 't' }, m.name), m.left && h('span', { class: 'pk-legend-left' }, '已退出')),
      h('span', { class: 'pk-legend-v' }, money(m.spent)))));
  }

  function row(t, who) {
    // 别人的分类只有名字和图示；来源标记（tng、applepay、bot）换成首页那一列认得的 via、source
    const tx = t.mine ? t : { via: t.mark === 'bot' ? null : t.mark, source: t.mark };
    const cat = t.mine ? store.categoryById(t.category_id) : t.cat_name && { name: t.cat_name, icon: t.cat_icon, deleted: t.cat_icon === null };
    const parts = rowParts(tx, cat);
    const by = byline(who.get(t.no));
    const inner = [parts.mark,
      h('span', { class: 'home-row-text' }, parts.sr, h('span', { class: 'home-row-name' }, t.note || parts.title),
        h('span', { class: 'pk-by' }, t.note && [h('span', { class: 'pk-by-c' }, parts.title), h('span', { class: 'pk-by-dot' }, ' · ')], h('span', { class: 'pk-by-n' }, by))),
      h('span', { class: 'home-row-amount' }, money(t.amount_minor))];
    return h('li', { class: 'home-row', 'data-key': t.key }, t.mine
      ? h('button', { type: 'button', class: 'home-row-content', on: { click: () => openEntrySheet(store, { transaction: t, onAddCategory, amountsHidden: () => hidden, toastHost: page }) } }, inner)
      : h('div', { class: 'home-row-content' }, inner));
  }

  function drawList({ days, names, today, cut, none }) {
    const at = list.contains(document.activeElement) ? document.activeElement.closest('[data-key]').getAttribute('data-key') : null;
    const who = new Map(names);
    list.replaceChildren(...days.map((d, i) => h('section', { class: 'home-day' },
      h('h4', { class: 'home-day-header' }, h('span', null, formatDayHeader(d.date, today)),
        // 还有更早的：最后那天可能没列完，不写合计
        h('span', { class: 'home-day-net' }, cut && i === days.length - 1 ? '' : money(d.items.reduce((n, t) => n + t.amount_minor, 0)))),
      h('ul', { class: 'home-group', role: 'list' }, d.items.map((t) => row(t, who))))));
    if (none) list.append(h('p', { class: 'pk-none' }, '还没有人记账'));
    if (at) [...list.querySelectorAll('.home-row')].find((e) => e.getAttribute('data-key') === at)?.querySelector('button')?.focus({ preventScroll: true });
  }

  function paint(reason) {
    const p = store.pocketById(id);
    if (!p) { gone = true; return; } // 画面先留着，settle() 关掉
    const got = store.pocketRows(id);
    const mine = myPocketTxs(store.transactions(), id);
    const me = p.members.find((m) => m.me);
    const total = pocketTotals(p, mine);
    const people = [...pocketMembers(p), ...p.members.filter((m) => m.left && m.spent > 0)]
      .map((m) => ({ name: m.me ? '我' : m.name, color: memberColor(m, me), left: m.left, spent: m.me ? total.mine : m.spent }));
    const had = page.contains(document.activeElement);

    when('title', p.name, () => { top.titleEl.textContent = p.name; });
    when('card', { limit: p.limit_minor, spent: total.spent, left: total.left, people, hidden }, (v) => drawCard(v, reason));
    inviteBox.hidden = pocketMembers(p).length > 1; // 只剩一个人的一定是建的人

    const days = pocketDays(mine, got ? got.rows : [], me.no, shown);
    const items = days.reduce((n, d) => n + d.items.length, 0);
    const cut = pocketMore(mine, got ? got.rows : [], !!got && got.more, shown);
    when('list', {
      days, today: toLocalDateString(now()), cut, none: !!got && items === 0, hidden,
      names: p.members.map((m) => [m.no, m.me ? '我' : m.name]), cats: mine.map((t) => store.categoryById(t.category_id)),
    }, drawList);
    when('count', got ? (items === 0 ? '' : cut ? `最近 ${items} 笔` : `${items} 笔`) : (fail ? '' : '正在读取…'), (text) => { count.textContent = text; });
    when('more', !cut || shown >= MAX ? null : moreState, (s) => {
      moreBtn.hidden = s === null;
      moreBtn.textContent = s === 'busy' ? '正在读取…' : s === 'fail' ? '连不上，再试一次' : '看更早的';
    });
    stale.set(fail, got ? got.at : store.pocketsAt(), now());
    keepFocus(page, had, [top.backBtn, top.titleEl]);
  }

  function render(reason = 'data') {
    try {
      paint(reason);
    } catch (e) {
      console.error(`[pocket] 画明细失败：${e?.name || 'Error'}`);
    }
  }

  // ---------- 拿别人的账 ----------
  let line = Promise.resolve(); // 一个一个拿，画面才不会被晚到的旧资料盖掉
  let busy = 0;
  function pull(n = shown) {
    busy += 1;
    line = line.then(async () => {
      lastTry = now().getTime();
      const r = await api.rows(id, Math.max(n, shown));
      busy -= 1;
      gone = gone || r.reason === 'gone';
      fail = r.ok || gone ? null : r.reason;
      if (r.ok) shown = Math.max(n, shown);
      if (!closed) { render(); settle(); }
      return r;
    });
    return line;
  }
  async function older() {
    if (moreState === 'busy') return;
    moreState = 'busy';
    render();
    const r = await pull(shown + PAGE);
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
    settle();
    if (!gone && !busy && now().getTime() - lastTry >= POLL_MS) pull();
  }
  let timer = 0;
  function poll() {
    timer = setTimeout(poll, POLL_MS);
    if (watching() && !busy) pull();
  }
  const onVisible = () => { if (watching() && !busy) pull(); };

  /**
   * 做一件事，再看一次（look）刚拿到的样子。没收到回应、或服务器说不在了：看到的已经是这样（done）就算成功。
   * 回 { ok: true[, data] } 或 { ok: false, reason }；reason 是 gone＝真的不在了，back() 会说。
   */
  async function act(action, args, done, look = pull) {
    const r = await api.act(action, args);
    if (!r.ok && r.reason !== 'net' && r.reason !== 'gone') return r;
    const seen = await look();
    if (r.ok) return r;
    if (seen.ok && done(store.pocketById(id))) return { ok: true };
    if (seen.reason === 'gone') return seen;
    return r.reason === 'gone' ? { ok: false, reason: seen.ok ? 'error' : 'net' } : r;
  }

  // ---------- 操作 ----------
  function add() {
    openEntrySheet(store, { pocket: { id, name: store.pocketById(id)?.name ?? '' }, onAddCategory, onSaved: () => { pull(); } });
    haptic('light');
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
      message: `你放进来的账会留在里面，自己的账也都还在。${say}`,
      busyText: '正在退出…', failTitle: '没退出', said: `退出了「${p.name}」`,
      before: async () => await unsent(put + taken > 0) || (more() ? 'stuck' : null), // 刚刚那一下才传不上去的，还没跟他说过
    });
  }

  async function menu() {
    const p = store.pocketById(id);
    if (!p) return;
    const items = [
      p.owner && ['邀请朋友', invite],
      ['成员', () => openPocketMembers({ store, id, act })],
      p.owner && ['改名字、额度', () => openPocketEdit({ pocket: p, act })],
      ['改我在这里的名字', () => openPocketRename({ pocket: p, act })],
      p.owner
        ? ['删掉这个 Pocket', () => quit({
          action: 'delete', title: `删掉「${p.name}」？`, message: '大家都会看不到它，不能复原。每个人自己记的账都还在。', label: '删掉',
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
      page.classList.remove('is-visible');
      const remove = () => page.remove();
      page.addEventListener('transitionend', (e) => { if (e.target === page) remove(); });
      setTimeout(remove, 450); // 后备
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
      if (onClosed) onClosed();
    },
  });
  const level = depth();
  document.addEventListener('visibilitychange', onVisible);

  render('enter');
  document.body.append(page);
  focusPageStart(top);
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) page.classList.add('is-visible'); }));
  timer = setTimeout(poll, POLL_MS);
  pull();
  return { close: handle.close };
}
