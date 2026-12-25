// 一个 Pocket 的明细（第 4b 段）：还剩多少、谁花了多少、大家的账、记一笔、「···」。外观照样稿 v3。
// 我自己的账永远从本机算（刚记的马上算进去），别人的用 api.rows() 拿回来存在本机的那份。
// 分期的（v4.9）：标题写哪一期，‹ › 翻以前的；手机只存现在这一期那份，翻到别期当场去拿、关页就没了。
// 停在这一页：每 30 秒、回到 App、关掉上面的面板时去拿；锁屏、开着面板时不拿。日志只记错误种类，不记名字、金额。
import { h } from './dom.js';
import { icon } from './icons.js';
import { DUR, animate, reducedMotion } from './motion.js';
import { depth, onDepthChange, pushLayer, topPage } from './nav.js';
import { actionSheet, messageDialog, trapFocus } from './dialogs.js';
import { focusPageStart, pageBar } from './page-bar.js';
import { openEntrySheet } from './entry-sheet.js';
import { onHiddenChange } from './hidden-sync.js';
import { rowParts } from './home.js';
import { keepFocus } from './invites-page.js';
import { mountRing, ringAnimMode, ringFrames } from './ring.js';
import { HIDDEN_AMOUNT, showToastLater } from './toast.js';
import {
  confirmRed, face, openPocketEdit, openPocketInvite, openPocketMembers, openPocketNext, openPocketRename, perform, REASON, staleLine,
} from './pocket-sheets.js';
import { periodBar } from './pocket-period-ui.js';
import { tintTop } from '../appearance.js';
import { haptic } from '../tg-chrome.js';
import { todayMY } from '../card-periods.js';
import { formatDayHeader, toLocalDateString } from '../dates.js';
import { formatRM } from '../money.js';
import {
  TONES, byline, memberColor, myPocketTxs, periodTxs, pocketDays, pocketKeys, pocketMembers, pocketMore, pocketPeople, pocketRing, pocketTotals, ringEnds, toneOf, waitLine,
} from '../pocket.js';
import { currentKey, dayMark, entryDate, entryNote, periodKey, periodList, periodSpan, periodState, periodTitle, rulesOf } from '../pocket-period.js';
import { normalizeTs } from '../timefmt.js';

const PAGE = 30;
const MAX = 3000; // 服务器一次最多给这么多（PAGE 的倍数：到了就不再放「看更早的」）
const POLL_MS = 30_000;
const FULL = 8;

let seq = 0;

const srOnly = (text) => h('span', { class: 'sr-only' }, text);
/** 圆环中间的大数字：整数越长字越小，99,999,999 也放得进去。 */
const midSize = (int) => (int.length <= 5 ? 31 : int.length <= 7 ? 24 : 17);

const LOOP = 2 * Math.PI * 84.5; // 一圈多长。不用 pathLength：旧的 Safari 不一定认
/**
 * 圆环上每个人那一段：一人一个圆，都从正上方画到自己的结尾；后面的人先画、我最上面，看起来就是一段接一段。
 * set(people, anim)：people＝[{ no, color, left, end }]，我第一；anim：none、from0、fromOld（从上一次的结尾接着转，一样就不动）。
 */
function mountParts() {
  const svg = (tag, attrs) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };
  const el = svg('svg', { class: 'pk-parts', viewBox: '0 0 188 188' });
  let arcs = new Map(); // no → { arc, end }
  function set(people, anim) {
    const old = arcs;
    arcs = new Map();
    for (const { no, color, left, end } of [...people].reverse()) {
      const arc = old.get(no)?.arc ?? svg('circle', { cx: 94, cy: 94, r: 84.5, 'stroke-dasharray': LOOP });
      arc.setAttribute('class', `pk-c is-${color}${left ? ' is-left' : ''}`);
      arc.setAttribute('stroke-dashoffset', LOOP * (1 - end));
      arcs.set(no, { arc, end });
    }
    el.replaceChildren(...[...arcs.values()].map((x) => x.arc));
    if (anim === 'none' || reducedMotion()) return;
    for (const [no, { arc, end }] of arcs) {
      const from = anim === 'fromOld' ? old.get(no)?.end ?? 0 : 0;
      if (from !== end) animate(arc, ringFrames(from, end).map((x) => ({ strokeDashoffset: `${LOOP * (1 - x)}px` })), { duration: DUR.ring, easing: 'linear', id: 'ring' });
    }
  }
  return { el, set };
}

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
  let cols = 1; // 圆环下面一排想放几个人
  let lastRing = null;
  let view = null;      // 翻到哪一期；null＝现在这一期（跨了月会自己换）
  let lastKey = null;   // 上次画的是哪一期
  let loaded = false;   // 画面上这一期，别人的账拿到过没有
  let tone = null;      // 画面上是什么颜色
  const old = new Map(); // 翻过的别期 → { rows, more, at }

  // ---------- 骨架 ----------
  const more = h('button', { type: 'button', class: 'pk-more-btn', 'aria-label': '更多', on: { click: () => { menu(); } } }, '•••');
  const top = pageBar({ backLabel: '卡包', onBack: () => handle.close(), titleId: `${uid}-title`, end: more });
  const stale = staleLine(() => { pull(); }, () => focusPageStart(top));
  const bar = periodBar({ onStep: go });
  const mid = h('span', { class: 'pk-mid' });
  const ring = mountRing({ size: 188, stroke: 13, variant: 'pkbig', center: mid });
  const parts = mountParts();
  ring.el.insertBefore(parts.el, ring.el.children[1]); // 白底上面、超支那圈红下面
  const sum = h('p', { class: 'sr-only' });
  const whoEl = h('ul', { class: 'pk-who', role: 'list', 'aria-label': '谁花了多少' });
  const card = h('article', { class: 'home-card pk-ringcard pk-tone' }, ring.el, sum, whoEl);
  const wide = (label, onClick) => h('div', { class: 'pk-invite', hidden: true }, h('button', { type: 'button', class: 'info-action pressable', on: { click: onClick } }, label));
  const inviteBox = wide('邀请朋友', () => { invite(); });
  const nextBox = wide('开始新的一期', () => openPocketNext({ pocket: store.pocketById(id), act, today: todayMY(now()) }));
  const count = h('span', { class: 'home-drawer-count', role: 'status' });
  const list = h('div', { class: 'pk-days' });
  const moreBtn = h('button', { type: 'button', class: 'home-more', on: { click: () => { older(); } } });
  const head = h('div', { class: 'home-drawer-head pk-dhead' }, h('h3', { class: 'home-drawer-title' }, '明细'), count);
  const body = h('div', { class: 'nav-page-body' }, stale.el, bar.el, h('div', { class: 'home-card-wrap pk-wrap' }, card), inviteBox, nextBox,
    head, list, moreBtn);
  const foot = h('div', { class: 'pk-foot' },
    h('button', { type: 'button', class: 'home-add pressable', on: { click: () => add() } }, icon('plus', 20), '记一笔'));
  const page = h('div', { class: 'nav-page pk-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title` }, top.bar, body, foot);
  trapFocus(page, page);

  // ---------- 哪一期 ----------
  /** 正在看的那一期。later＝现在这一期或更后面的：日期更晚的账也列。Pocket 没了 → null。 */
  function scope() {
    const p = store.pocketById(id);
    if (!p) return null;
    const rules = rulesOf(p);
    const today = todayMY(now());
    const mine = myPocketTxs(store.transactions(), id);
    const periods = periodList(rules, pocketKeys(p, mine), today);
    const cur = currentKey(rules, today);
    if (view === cur || !periods.includes(view)) view = null; // 翻回现在这一期、或那一期被改没了
    const key = view ?? cur;
    const at = periods.indexOf(key);
    return { p, rules, today, mine, periods, cur, key, at, later: at >= periods.indexOf(cur) };
  }
  /** 要跟服务器拿什么；不重新算的 → undefined（送出去的跟 v4.8 一样）。 */
  const want = (s) => (!s || s.key === 'all' ? undefined
    : { key: s.key, after: s.later ? periodSpan(s.rules, s.key).to : null, save: s.key === s.cur });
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

  /** 状态栏跟着这个 Pocket 的颜色；上面盖了别的整页（分类页）、关掉了就还原。面板不算（变暗由 css 管）。 */
  function tint() {
    if (closed) return; // 晚到的资料：可能已经开了别的 Pocket
    tintTop(tone && topPage() === page ? TONES.find((t) => t.key === tone).base : null);
  }

  function drawCard({ limit, spent, left, people, ended }, reason, moved) {
    const over = !hidden && left < 0; // 关着眼睛就不说有没有超出
    const word = over ? '超出' : ended ? '剩下' : '还有';
    const [int, dec] = hidden ? ['••••', ''] : formatRM(Math.abs(left)).slice(3).split('.');
    const num = h('span', { class: 'pk-mid-v' }, h('i', null, 'RM'), h('b', null, int), dec && h('s', null, `.${dec}`));
    num.style.setProperty('--fs', `${midSize(int)}px`);
    const quota = h('span', { class: 'pk-mid-k' }, `额度 ${hidden ? HIDDEN_AMOUNT : formatRM(limit)}`);
    quota.style.setProperty('--fs', `${205 / quota.textContent.length}px`); // 这行靠近圆环下缘，太长会碰到
    mid.replaceChildren(h('span', { class: 'pk-mid-k' }, word), num, quota);
    const ringNow = pocketRing(limit, spent, hidden);
    const anim = reason === 'eye' ? 'none' : ringAnimMode({ first: !lastRing, reason, moved, hidden, prev: lastRing, next: ringNow });
    ring.set(ringNow, { anim });
    const ends = hidden ? [] : ringEnds(people.map((m) => m.spent), limit);
    // ring.set 会先取消圈里的动画，所以在它后面。合计没变、只是谁花多少变了，它不动、每个人的还是要动
    // 超支不动它：留到红色盖上来才由 css 藏，中间才不会闪一下白
    if (!over) parts.set(people.map((m, i) => ({ ...m, end: ends[i] })).filter((m) => m.end && m.spent > 0), reason !== 'eye' && anim === 'none' ? 'fromOld' : anim);
    lastRing = ringNow;
    card.classList.toggle('is-over', over);
    sum.textContent = hidden ? '金额和花掉多少已隐藏' : `${word} ${formatRM(Math.abs(left))}，额度 ${formatRM(limit)}，已花 ${formatRM(spent)}，${ringNow.label}`;
    cols = people.length <= 4 ? people.length : Math.min(4, Math.ceil(people.length / 2)); // 一排几个
    whoEl.classList.toggle('is-4', cols === 4);
    // 最长的金额：每一格都照它留位子（css 的 ::after），才会一样宽、上下对齐
    whoEl.style.setProperty('--w', JSON.stringify(hidden ? HIDDEN_AMOUNT : people.map((m) => formatRM(m.spent)).reduce((a, b) => (b.length > a.length ? b : a))));
    whoEl.replaceChildren(...people.map((m) => h('li', null, face(m, 'is-lg'),
      h('span', { class: 'pk-who-n' }, h('span', { class: 't' }, m.name), m.left && h('span', { class: 'pk-who-left' }, '已退出')),
      h('span', { class: 'pk-who-v' }, money(m.spent)))));
    fitWho();
  }

  /** 放不下、自己换了排：照真的一排几个平均分开，才不会挤在中间。 */
  function fitWho() {
    whoEl.style.setProperty('--n', String(cols));
    const top = whoEl.children[0]?.offsetTop;
    const n = [...whoEl.children].findIndex((e) => e.offsetTop > top);
    if (n > 0) whoEl.style.setProperty('--n', String(n));
  }
  // 刚放上画面、转向、改字的大小。盯「明细」那条：whoEl 换排时自己会变高，盯它会来回叫
  if (typeof ResizeObserver === 'function') new ResizeObserver(fitWho).observe(head);

  function row(t, who) {
    // 别人的分类只有名字和图示；来源标记（tng、applepay、bot）换成首页那一列认得的 via、source
    const tx = t.mine ? t : { via: t.mark === 'bot' ? null : t.mark, source: t.mark };
    const cat = t.mine ? store.categoryById(t.category_id) : t.cat_name && { name: t.cat_name, icon: t.cat_icon, deleted: t.cat_icon === null };
    const parts = rowParts(tx, cat);
    const m = who.get(t.no);
    const by = byline(m.name);
    // 图示右下角放那个人的头像；没有小标签的图示外面没有那层，补一个
    const mark = parts.mark.classList.contains('home-row-mark') ? parts.mark : h('span', { class: 'home-row-mark' }, parts.mark);
    mark.append(face(m, 'is-sm'));
    const inner = [mark,
      h('span', { class: 'home-row-text' }, parts.sr, h('span', { class: 'home-row-name' }, t.note || parts.title),
        h('span', { class: 'pk-by' }, t.note && [h('span', { class: 'pk-by-c' }, parts.title), h('span', { class: 'pk-by-dot' }, ' · ')], h('span', { class: 'pk-by-n' }, by))),
      h('span', { class: 'home-row-amount' }, money(t.amount_minor))];
    return h('li', { class: 'home-row', 'data-key': t.key }, t.mine
      ? h('button', { type: 'button', class: 'home-row-content', on: { click: () => openEntrySheet(store, { transaction: t, onAddCategory, amountsHidden: () => hidden, toastHost: page }) } }, inner)
      : h('div', { class: 'home-row-content' }, inner));
  }

  function drawList({ days, faces, today, marks, cut, none }) {
    const at = list.contains(document.activeElement) ? document.activeElement.closest('[data-key]').getAttribute('data-key') : null;
    const who = new Map(faces.map((m) => [m.no, m]));
    list.replaceChildren(...days.map((d, i) => h('section', { class: 'home-day' },
      h('h4', { class: 'home-day-header' }, h('span', null, [formatDayHeader(d.date, today), marks[i]].filter(Boolean).join(' · ')),
        // 还有更早的：最后那天可能没列完，不写合计
        h('span', { class: 'home-day-net' }, cut && i === days.length - 1 ? '' : money(d.items.reduce((n, t) => n + t.amount_minor, 0)))),
      h('ul', { class: 'home-group', role: 'list' }, d.items.map((t) => row(t, who))))));
    if (none) list.append(h('p', { class: 'pk-none' }, '还没有人记账'));
    if (at) [...list.querySelectorAll('.home-row')].find((e) => e.getAttribute('data-key') === at)?.querySelector('button')?.focus({ preventScroll: true });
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
    const total = pocketTotals(p, s.mine, key);
    const people = pocketPeople(p, s.mine, key, hidden);
    const state = periodState(rules, key, today);
    const sub = state.waiting && !p.owner ? `${state.text} · ${waitLine(p.members.find((m) => m.owner).name)}` : state.text;
    const alone = pocketMembers(p).length === 1; // 只剩一个人的一定是建的人
    const had = page.contains(document.activeElement);

    when('tone', toneOf(p), (to) => {
      page.classList.remove(`tone-${tone}`);
      page.classList.add(`tone-${to}`);
      tone = to;
      tint();
    });
    when('title', p.name, () => { top.titleEl.textContent = p.name; });
    when('bar', key === 'all' ? null : { title: periodTitle(rules, key, today), sub, prev: s.at > 0, next: s.at < s.periods.length - 1, solo: s.periods.length === 1 }, (v) => {
      bar.el.hidden = !v;
      if (v) bar.set(v);
    });
    when('card', { limit: total.limit, spent: total.spent, left: total.left, people, ended: state.over, hidden }, (v) => drawCard(v, reason, moved));
    nextBox.hidden = !(p.owner && state.waiting);
    inviteBox.hidden = !alone || !nextBox.hidden;

    const days = pocketDays(mine, rows, me.no, shown);
    const items = days.reduce((n, d) => n + d.items.length, 0);
    const cut = pocketMore(mine, rows, !!got && got.more, shown);
    when('list', {
      days, today: toLocalDateString(now()), marks: days.map((d) => dayMark(rules, key, d.date, today)), cut, none: !!got && items === 0, hidden,
      faces: p.members.map((m) => ({ no: m.no, name: m.me ? '我' : m.name, color: memberColor(m, me), left: m.left })), cats: mine.map((t) => store.categoryById(t.category_id)),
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
    const key = lastKey;
    busy += 1;
    line = line.then(async () => {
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
    return line;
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
    const today = () => toLocalDateString(now());
    openEntrySheet(store, {
      pocket: { id, name: s.p.name, note: (day) => entryNote(s.rules, s.key, day, today()) },
      date: entryDate(s.rules, s.key, today()), onAddCategory,
      onSaved: ({ occurredOn }) => { show(periodKey(s.rules, occurredOn)); pull(); }, // 停在那笔账的那一期
    });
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
      p.owner && ['Pocket 设置', () => openPocketEdit({ pocket: p, act, keys: pocketKeys(p, myPocketTxs(store.transactions(), id)), today: todayMY(now()), syncFirst: () => unsent() })],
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
    onDepthChange(tint),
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
