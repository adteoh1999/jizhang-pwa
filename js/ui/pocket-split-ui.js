// Pocket 分摊（v6.1）在里面那一页的部分：⇄ 那颗、「该付」和横条上那一格、谁补给谁的卡、按「给了」和改回。
// 怎么算在 ../pocket-split.js，改怎么分的面板在 pocket-split-sheet.js。数字照设计档（2027-01-01-split/design 的 sizes.json），样式在 css 15c。
import { h } from './dom.js';
import { icon } from './icons.js';
import { coinSvg, svg } from './bot.js';
import { announce } from './announce.js';
import { animate, cancelAnims, fade, reducedMotion } from './motion.js';
import { makeBar } from './pocket-card.js';
import { avatar, REASON, sorry } from './pocket-sheets.js';
import { HIDDEN_AMOUNT, showToast } from './toast.js';
import { formatRM } from '../money.js';
import { gap, pocketMembers } from '../pocket.js';
import { periodKey, rulesOf } from '../pocket-period.js';
import { giveItems, mineByPeriod, pairName, pairOf, periodSplit, pillOf, splitCards, stampText } from '../pocket-split.js';
import { uuid } from '../uuid.js';

const FLY_MS = 1180; // 硬币飞多久（css 的 pk-coin-…：180 跳出来＋1000 飞过去），到了才盖章
const SLIDE = { duration: 320, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', id: 'flip' };

/** 横条＋上面那一格（标在「该付 ÷ 一共」）。set 见 makeBar；mark(几成 0–1，null＝没有那一格)。 */
export function makeTrack() {
  const bar = makeBar('pkw-bar');
  const tick = h('span', { class: 'pkw-tick', 'aria-hidden': 'true', hidden: true }, h('i'));
  let last = null;
  function mark(x) {
    const at = x === null ? null : `translateX(${x * 100}%)`;
    if (at === last) return;
    cancelAnims(tick, { id: 'tick' });
    tick.hidden = at === null;
    tick.style.transform = at ?? '';
    if (last && at && !reducedMotion()) animate(tick, [{ transform: last }, { transform: at }], { duration: 600, easing: 'cubic-bezier(0.3, 0.8, 0.25, 1)', id: 'tick' });
    last = at;
  }
  return { el: h('span', { class: 'pkw-track' }, bar.el, tick), set: bar.set, mark };
}

/** 金额下面那行小字。line＝dueLine 的结果，null＝没有这一行。眼睛关着看不出付清了没有。 */
export function dueText(line, hidden) {
  if (!line) return null;
  const clear = line.kind === 'clear' && !hidden;
  return h('small', { class: `pkw-due${clear ? ' is-clear' : ''}` }, line.kind === 'out' ? '还没算进来'
    : hidden ? ['该付 ', h('span', { 'aria-hidden': 'true' }, HIDDEN_AMOUNT.slice(3)), h('span', { class: 'sr-only' }, '已隐藏')]
      : clear ? '付清了' : `该付 ${formatRM(line.v).slice(3)}`);
}

const stamp = () => svg('svg', { viewBox: '0 0 66 66', 'aria-hidden': 'true' },
  svg('circle', { cx: 33, cy: 33, r: 30.5, 'stroke-width': 2.6, opacity: 0.9 }), svg('circle', { cx: 33, cy: 33, r: 25.8, 'stroke-width': 1.3, opacity: 0.75 }),
  svg('path', { d: 'M21 27.5c1.3-3.6 3.2-5.2 5.4-5.2s4.1 1.6 5.4 5.2M34.3 27.5c1.3-3.6 3.2-5.2 5.4-5.2s4.1 1.6 5.4 5.2', 'stroke-width': 3.2 }),
  svg('text', { x: 33, y: 45 }, '结清'));

/** 硬币落地：从硬币那么大撑成印章，柠檬底、黑字停一下再淡成平常的；卡轻轻一震、上面那行小字淡进来。曲线每一段各走一次，所以写在每一格。 */
function land(li) {
  const at = li.querySelector('.pk-stamp');
  const ink = stamp();
  const hot = h('i', { class: 'pk-hot' }, ink);
  at.append(hot);
  const each = (easing, frames) => frames.map((f) => ({ ...f, easing }));
  const linear = { easing: 'linear' };
  animate(at, each('cubic-bezier(0.25, 0.8, 0.3, 1)', [{ transform: 'rotate(-34deg) scale(0.4545)' }, { transform: 'rotate(-10deg) scale(1.1)', offset: 0.45 }, { transform: 'rotate(-12deg)' }]), { duration: 420, ...linear });
  animate(li.querySelector('.pk-give'), each('cubic-bezier(0.3, 0, 0.3, 1)', [{ transform: 'none' }, { transform: 'scale(0.982) rotate(-0.4deg)', offset: 0.3 }, { transform: 'scale(1.004)', offset: 0.7 }, { transform: 'none' }]), { duration: 420, ...linear });
  fade(li.querySelector('p > span'), 'in', { duration: 240, ...linear });
  fade(ink, 'in', { duration: 120, ...linear });
  const cool = animate(hot, [{ opacity: 1 }, { opacity: 1, offset: 0.58 }, { opacity: 0 }], { duration: 950, ...linear });
  Promise.resolve(cool?.finished).catch(() => {}).then(() => hot.remove());
}

/**
 * splitPart({ id, store, page, low, act, unsent, redraw, onOpen }) → { pill, el, paint }
 * page()＝那一整页（提示条放在里面）；low＝卡下面那一段，跟着一起滑；act、unsent 见 pocket-detail.js；redraw()＝整页重画一次；onOpen()＝按了那颗。
 */
export function splitPart({ id, store, page, low, act, unsent, redraw, onOpen }) {
  const pill = h('button', { type: 'button', class: 'pk-split pressable', hidden: true, on: { click: () => { pill.focus({ preventScroll: true }); onOpen(); } } }); // Safari 按了不给焦点：自己给，关掉面板才回得来
  const el = h('ul', { class: 'pk-owe', role: 'list', 'aria-label': '谁补给谁', hidden: true });
  const items = new Map(); // 卡的编号 → { li, sig }；内容变了只换里面，不会重新出来一次
  const shown = new Set(); // 这次打开看过的印章：不会自己不见
  const olds = [];         // 这次打开以后才给的「以前没给的」：一次按的留成一张
  let last = null;         // 上次画的 { key, cards, hidden, today }
  let seen = null;         // 上次看现在这一期时的 { cards, ids（给过的编号） }：翻去别期时才给的，翻回来也留得成一张
  let busy = null;         // 正在给、正在改回：{ id, key, hold（硬币还没到，先不换卡）, all（全部都先不能按） }

  function card(c, p) {
    const cut = 'po'.includes(c.id[0]) ? c.text.indexOf('，') + 1 : 0; // 以前的：「12 月，」和后面那句各一块，放不下先断在逗号后面。只切第一个：名字里也可能有逗号
    const me = p.members.find((m) => m.me);
    const face = (no) => avatar(p.members.find((m) => m.no === no), me);
    const flow = () => h('span', { class: 'pk-flow', 'aria-hidden': 'true' }, face(c.from), icon('arrow-right', 17), face(c.to));
    return h('div', { class: `pk-give${c.done ? ' is-done' : ''}` }, !c.done && flow(),
      h('p', null, h('span', null, cut ? [h('span', null, c.text.slice(0, cut)), h('span', null, c.text.slice(cut))] : c.text), h('b', null, formatRM(c.v))),
      c.done
        ? h('button', { type: 'button', class: 'pk-stamp', 'aria-label': `结清了，${c.text}，按一下改回还没给`, on: { click: () => { undo(c); } } }, stamp())
        : h('button', { type: 'button', class: 'pk-give-btn pressable', 'aria-label': `给了，${c.text} ${formatRM(c.v)}`, on: { click: () => { give(c); } } }, '给了'));
  }
  /** 别人之间的：一张小的，没有按钮。 */
  function others(list, p) {
    const me = p.members.find((m) => m.me);
    const face = (no) => avatar(p.members.find((m) => m.no === no), me);
    return h('ul', { class: 'pk-between', role: 'list' }, list.map((c) => h('li', { class: c.done ? 'is-done' : null },
      h('span', { class: 'pk-flow', 'aria-hidden': 'true' }, face(c.from), icon('arrow-right', 14), face(c.to)), h('p', null, c.text), h('b', null, formatRM(c.v)))));
  }

  /** 硬币要从哪飞到哪、金额滑到哪：先画一张看不见的「盖了章的样子」量好、拿掉；动作和时间都在 css（pk-coin-…、.is-go）。 */
  function putCoin(c, p, nth) {
    const give = items.get(c.id).li.querySelector('.pk-give');
    const after = card({ ...c, done: true, text: stampText(p, c, nth, last.today) }, p);
    after.classList.add('is-ghost');
    give.append(after);
    const box = give.getBoundingClientRect();
    const mid = (n) => { const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    const num = (n) => { const r = n.querySelector('b').getBoundingClientRect(); return [r.left, r.top]; };
    const [x, y] = mid(give.querySelector('.pk-av'));
    const [x2, y2] = mid(after.querySelector('.pk-stamp'));
    const [a, b] = num(after);
    after.remove();
    const [l, t] = num(give);
    give.style.setProperty('--dx', `${x2 - x}px`);
    give.style.setProperty('--dy', `${y2 - y}px`);
    give.style.setProperty('--tx', `${a - l}px`);
    give.style.setProperty('--ty', `${b - t}px`);
    const coin = h('span', { class: 'pk-coin', 'aria-hidden': 'true' }, h('span', null, coinSvg()));
    coin.style.left = `${x - box.left}px`;
    coin.style.top = `${y - box.top}px`;
    give.append(coin);
  }

  /** 按得到、按不到、硬币：照 busy 写。不用 disabled：焦点会掉。 */
  function mark() {
    for (const [key, { li }] of items) {
      const mine = busy?.id === key;
      const btn = li.querySelector('.pk-give-btn') ?? li.querySelector('.pk-stamp');
      if (btn && (mine || busy?.all)) btn.setAttribute('aria-disabled', 'true'); else btn?.removeAttribute('aria-disabled');
      const coin = li.querySelector('.pk-coin');
      const give = li.querySelector('.pk-give');
      if (coin && mine) give.classList.add('is-go');
      else if (give?.classList.contains('is-go')) { // 没成功：都回到原样
        give.classList.remove('is-go');
        for (const n of give.querySelector('.pk-flow').children) fade(n, 'in');
        fade(coin, 'out');
        setTimeout(() => coin.remove(), 200);
      }
    }
  }

  /** 那一期的卡。刚给的「以前没给的」也留成一张（见 olds）。 */
  function cardsOf(s, mineBy) {
    const given = s.p.given ?? [];
    const now = s.key === s.cur;
    if (now && seen) {
      const fresh = given.filter((g) => !seen.ids.includes(g.id) && periodKey(s.rules, g.day) !== s.key && seen.cards.some((c) => c.id[0] === 'p' && pairOf(c) === pairOf(g)));
      for (const pair of new Set(fresh.map(pairOf))) olds.push(fresh.filter((g) => pairOf(g) === pair).map((g) => g.id));
    }
    const view = splitCards(s.p, mineBy, { ...s, shown, olds });
    for (const c of [...view.cards, ...view.between]) if (c.done) for (const g of c.ids) shown.add(g);
    if (now) seen = { cards: view.cards, ids: given.map((g) => g.id) };
    return view;
  }
  /** 同一张盖章前、盖章后：p…＝以前没给的（盖了章是 o…），n…＝这一期的（盖了章是 d…）。 */
  const twin = (a, b) => pairOf(a) === pairOf(b) && a.done !== b.done && 'po'.includes(a.id[0]) === 'po'.includes(b.id[0]);

  function draw({ cards, between }, p) {
    const faces = p.members.map(({ no, name, slot, left, av }) => [no, name, slot, left, av]);
    const want = cards.map((c) => [c.id, c, () => card(c, p)]);
    if (between.length) want.push(['between', between, () => others(between, p)]);
    const at = [...items].find(([, { li }]) => li.contains(document.activeElement))?.[0];
    for (const [key, { li }] of items) if (!want.some(([k]) => k === key)) { li.remove(); items.delete(key); }
    want.forEach(([key, value, make], i) => {
      if (!items.has(key)) items.set(key, { li: h('li'), sig: null });
      const it = items.get(key);
      const sig = JSON.stringify([value, faces]);
      if (it.sig !== sig) it.li.replaceChildren(make());
      it.sig = sig;
      if (el.children[i] !== it.li) el.insertBefore(it.li, el.children[i] ?? null);
    });
    el.hidden = want.length === 0;
    mark();
    if (at !== undefined && !el.contains(document.activeElement)) { // 焦点跟着那一张；不见了就到 ⇄ 那颗，绝不到别张：再按就记错人
      const was = last.cards.find((c) => c.id === at);
      const to = cards.find((c) => c.id === at) ?? (was && cards.find((c) => twin(c, was) && !last.cards.some((o) => o.id === c.id))); // 刚出来的那张，不是旧的印章
      (to ? items.get(to.id).li.querySelector('button') : pill).focus({ preventScroll: true });
    }
  }

  /**
   * 画这一期。s＝pocket-detail.js 的 scope()；reason 同 render()；covered＝上面有面板：先不画，关掉再画，新的卡才看得到它出来。
   * drawWho(periodSplit 的结果)＝画上面那几行（跟卡一起换、一起滑）。
   */
  function paint(s, { hidden, reason, covered }, drawWho) {
    const { p, key, cur } = s;
    const mineBy = mineByPeriod(s.rules, s.mine);
    const sp = periodSplit(p, mineBy, key);
    const { text, fresh } = pillOf(p, sp, key, cur);
    const again = fresh && p.owner;
    pill.hidden = !(p.owner || sp.row) || pocketMembers(p).length < 2;
    if (pill.getAttribute('data-text') !== text) pill.replaceChildren(icon('swap', 19), text);
    pill.setAttribute('data-text', text);
    pill.classList.toggle('is-new', again);
    pill.setAttribute('aria-label', !sp.row ? '设怎么分' : again ? '怎么分，有人还没算进来，重新设' : `怎么分，现在是${gap(text[0])}${text}`);

    if (busy && (reason !== 'data' || busy.key !== key)) busy.hold = false; // 关了眼睛、翻了页：硬币不等了，照常画
    if (busy?.hold || covered) return;
    const view = cardsOf(s, mineBy);
    const was = last;
    const move = was?.key === key && !was.hidden && !hidden && !reducedMotion();
    const from = (c) => c.done && was.cards.find((o) => twin(o, c)); // 新的印章从「给了」那张的位置过来
    const top = (n) => n.getBoundingClientRect().top;
    const before = move ? new Map([low, ...[...items.values()].map((x) => x.li)].map((n) => [n, top(n)])) : null;
    const old = new Map(items);

    drawWho(sp);
    draw(hidden ? { cards: [], between: [] } : view, p);
    last = { key, cards: view.cards, hidden, today: s.today };
    if (!move) return;

    const news = view.cards.filter((c) => !old.has(c.id));
    for (const n of before.keys()) cancelAnims(n, { id: 'flip' });
    const slides = [...before].filter(([n]) => n === low || el.contains(n));
    for (const c of news) {
      const o = from(c);
      if (o && old.has(o.id)) slides.push([items.get(c.id).li, before.get(old.get(o.id).li)]);
    }
    const moves = slides.map(([n, y]) => [n, y - top(n)]); // 全部量完才开始动
    for (const [n, dy] of moves) if (Math.abs(dy) >= 0.5) animate(n, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], SLIDE);
    for (const c of news) {
      const { li } = items.get(c.id);
      if (from(c)) {
        land(li);
      } else {
        animate(li, [{ opacity: 0, transform: 'translateY(-10px) scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: 500, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1.1)', id: 'pop' });
      }
    }
  }

  /** 做一件事，一次只有一件；丢错当成没成功。 */
  async function run(job, fn) {
    busy = job;
    mark();
    let r;
    try {
      r = await fn();
    } catch (e) {
      console.error(`[pocket] 分摊没做完：${e?.name || 'Error'}`);
      r = { ok: false, reason: 'error' };
    }
    busy = null;
    redraw();
    return r;
  }
  const said = (word) => { if (page().isConnected) showToast(word, { host: page() }); };

  async function give(c) {
    if (busy) return;
    const p = store.pocketById(id);
    const news = giveItems(p, c.parts, uuid);
    const there = (now) => news.every((n) => (now?.given ?? []).some((g) => g.id === n.id
      || (!n.seen.includes(g.id) && g.from === n.from && g.to === n.to && g.v === n.v && periodKey(rulesOf(now), g.day) === n.key))); // 对方刚好同时按了，也算给了
    const job = { id: c.id, key: last.key, hold: true, all: false };
    const still = reducedMotion();
    if (!still) putCoin(c, p, news[0].seen.length + 1);
    const coin = new Promise((done) => { setTimeout(done, still ? 0 : FLY_MS); }).then(() => { job.all = true; mark(); });
    const r = await run(job, async () => {
      await unsent(); // 有还没传的账先传，两边才算得一样；传不上去也照送，对不上服务器会说
      const got = await act('give', { pocket: id, items: news }, there);
      await coin;
      return got;
    });
    if (r.ok) {
      announce(pairName(p, c.from, c.to, true));
      if (!there(store.pocketById(id))) said('记下了，连上网络就看得到');
    } else if (r.reason !== 'gone') { // 不在了：明细页会说
      sorry('没记上', r.reason === 'changed' ? '刚有人改过，看一下新的数字再按。' : REASON[r.reason] || REASON.error);
    }
  }

  async function undo(c) {
    if (busy) return;
    const back = (now) => !(now?.given ?? []).some((g) => c.ids.includes(g.id));
    const r = await run({ id: c.id, key: last.key, hold: false, all: false }, () => act('ungive', { pocket: id, ids: c.ids }, back));
    if (r.ok) said(back(store.pocketById(id)) ? '改回还没给' : '改回了，连上网络就看得到');
    else if (r.reason !== 'gone') sorry('没改回', REASON[r.reason] || REASON.error);
  }

  return { pill, el, paint };
}
