// Pocket 的那张卡（v5.3）：叠在后面的一条和摊开的一张是同一个元素的两个样子；清单、里面、飞的那张都用它。
// 还有里面、清单共用的横条和账的一列。数字照设计档 sizes.json、colors.json（样式在 css 15c）。
import { h } from './dom.js';
import { icon } from './icons.js';
import { animate, cancelAnims, reducedMotion } from './motion.js';
import { rowIconKind, rowParts } from './home.js';
import { HIDDEN_AMOUNT } from './toast.js';
import { face } from './pocket-sheets.js';
import { formatRM } from '../money.js';
import { memberColor, myPocketTxs, pocketMembers, pocketTotals, toneOf } from '../pocket.js';
import { pocketIcon } from '../pocket-icon.js';
import { currentKey, periodLine, periodShort, periodState, rulesOf } from '../pocket-period.js';

/** 一串金额大约几个字宽（em，宁可多算一点）：css 用它决定字要缩多小才放得下。 */
const wide = (s) => [...s].reduce((n, c) => n + (/\d/.test(c) ? 0.65 : /[.,\s]/.test(c) ? 0.3 : /[A-Z]/.test(c) ? 0.85 : 1), 0);

/** 金额；眼睛关着：画面写点点，读屏念「已隐藏」。 */
export const money = (minor, hidden) => (hidden ? [h('span', { 'aria-hidden': 'true' }, HIDDEN_AMOUNT), h('span', { class: 'sr-only' }, '已隐藏')] : formatRM(minor));

/** 一张卡要画的东西（纯资料）。txs＝我全部的账；key＝哪一期（不给＝现在这一期）；hidden＝眼睛关着：没有金额，也看不出有没有超出。 */
export function cardView(p, txs, { key, hidden, today }) {
  const rules = rulesOf(p);
  const k = key ?? currentKey(rules, today);
  const state = periodState(rules, k, today);
  const t = pocketTotals(p, myPocketTxs(txs, p.id), k);
  const over = !hidden && t.over;
  const rm = (n) => (hidden ? HIDDEN_AMOUNT : formatRM(n));
  const left = rm(Math.abs(t.left));
  const word = over ? '超出' : state.over ? '剩下' : '还有';
  const [int, dec] = hidden ? ['••••', ''] : left.slice(3).split(/(?=\.)/);
  const strip = state.over ? '结束了' : over ? `超出 ${left}` : left;
  const [spent, limit, when] = [rm(t.spent), rm(t.limit), periodLine(rules, k, today)];
  const say = hidden ? '金额已隐藏' : `${word} ${left}，额度 ${limit}，已花 ${spent}`;
  const me = p.members.find((m) => m.me);
  return {
    name: p.name, icon: pocketIcon(p.name), tone: toneOf(p),
    faces: pocketMembers(p).map((m) => ({ name: m.me ? '我' : m.name, color: memberColor(m, me), av: m.av })),
    word, int, dec, over, ended: state.over, spent, limit, x: hidden ? 0 : Math.min(1, t.spent / t.limit),
    when, strip, stripOver: over && !state.over,
    k: wide(int) + 1.5, // 1.5＝前面的 RM 和后面的仙（字比较小）
    stripK: wide(strip) + Math.min(4, wide(p.name)), whenK: wide(when), subK: 2.3 + Math.max(wide(spent), wide(limit)), // 名字至少留 4 个字；2.3＝「花了 」
    money: say,
    tapBack: `把${p.name}放到最前面，${hidden ? say : state.over ? strip : `${word} ${left}`}`,
    tapFront: `打开${[p.name, ...(k === 'all' ? [] : [periodShort(rules, k, today), state.text]), say].filter(Boolean).join('，')}`,
  };
}

/** 横条。set(几成 0–1, { over：整条红, anim }) → anim：grow 从左边长出来、still 直接换；不给＝变多从原本的长度接着长。 */
export function makeBar(cls) {
  const fill = h('i');
  const el = h('span', { class: `pk-bar ${cls}`, 'aria-hidden': 'true' }, fill);
  let last = 0;
  function set(x, { over = false, anim } = {}) {
    const from = anim === 'grow' ? 0 : last;
    el.classList.toggle('is-over', over);
    fill.hidden = x === 0;
    fill.style.width = `${x * 100}%`;
    if (x !== last || anim) cancelAnims(fill, { id: 'bar' }); // 还在长的时候又画一次：不打断
    if (x > from && anim !== 'still' && !reducedMotion()) {
      animate(fill, [{ transform: `translateX(${(from / x - 1) * 100}%)` }, { transform: 'none' }], { duration: 700, easing: 'cubic-bezier(0.3, 0.8, 0.25, 1)', id: 'bar' });
    }
    last = x;
  }
  return { el, set };
}

/** 卡上的头像：平常最多 4 个，最窄的手机最多 3 个；放不下的写「+几」。两套都画，css 选一套。 */
function heads(faces) {
  const n = faces.length;
  const more = (left, cls) => h('span', { class: `pk-av is-more is-md ${cls}` }, `+${n - left}`);
  const only = n > 3 ? 2 : 3; // 前几个两套都有
  const out = faces.slice(0, n > 4 ? 3 : 4).map((f, i) => {
    const el = face(f, 'is-md');
    if (i >= only) el.classList.add('is-wide');
    return el;
  });
  if (n > 4) out.push(more(3, 'is-wide'));
  if (n > 3) out.push(more(2, 'is-narrow'));
  return out;
}

/** 一张卡。onTap 有给＝清单里的（一整张是按钮）；没给＝里面那张（读屏念一句）。节点只建一次。 */
export function makeCard({ onTap } = {}) {
  const text = (cls, ...kids) => h('span', { class: cls }, kids);
  const strip = h('span', { class: 'pkc-strip', 'aria-hidden': 'true' });
  const top = text('pkc-top');
  const word = text('pkc-word');
  const num = text('pkc-num');
  const bar = makeBar('pkc-bar');
  const sub = text('pkc-sub');
  const front = h('span', { class: 'pkc-face', 'aria-hidden': 'true' }, top, word, num, bar.el, sub);
  const btn = onTap ? h('button', { type: 'button', class: 'pkc-hit', on: { click: onTap } }) : null;
  const say = onTap ? null : h('p', { class: 'sr-only' });
  const el = h(onTap ? 'li' : 'article', null, strip, front, btn, say);
  let topSig = '';

  /** front：摊开的那张（不然是后面那一条）；dated：写不写哪一期；anim：横条怎么动（见 makeBar）。 */
  function paint(v, { front: isFront = true, dated = true, anim } = {}) {
    const red = (on) => (on ? 'is-over' : null);
    const away = el.classList.contains('is-away'); // 正在飞（pocket-flight.js）：重画也继续藏着
    el.className = `pkc pk-tone tone-${v.tone} ${isFront ? 'is-front' : 'is-strip'}${away ? ' is-away' : ''}`;
    el.style.setProperty('--k', v.k);
    el.style.setProperty('--sk', v.stripK);
    el.style.setProperty('--wk', v.whenK);
    el.style.setProperty('--bk', v.subK);
    strip.replaceChildren(icon(v.icon, 22), h('b', null, v.name), h('em', { class: red(v.stripOver) }, v.strip));
    const sig = JSON.stringify([v.icon, v.name, v.faces]);
    if (sig !== topSig) top.replaceChildren(text('pkc-id', icon(v.icon, 26), h('b', null, v.name)), text('pkc-heads', heads(v.faces))); // 没变就不重建：头像不用再载一次
    topSig = sig;
    word.replaceChildren(h('b', { class: red(v.over) }, v.word), dated ? h('span', null, v.when) : '');
    num.className = `pkc-num${v.over ? ' is-over' : ''}`;
    num.replaceChildren(h('i', null, 'RM'), h('b', null, v.int), h('s', null, v.dec));
    bar.set(v.x, { over: v.over, anim });
    sub.replaceChildren(h('span', null, `花了 ${v.spent}`), h('span', null, `额度 ${v.limit}`));
    if (btn) btn.setAttribute('aria-label', isFront ? v.tapFront : v.tapBack);
    if (say) say.textContent = v.money;
  }
  return { el, btn, paint };
}

/** 一笔账叫什么、什么图示（最近、明细共用）：{ title, sr（读屏多念的）, ico, muted }。别人的分类只有名字和图示；来源标记（tng、applepay、bot）换成首页那一列认得的 via、source。 */
export function txLook(store, t) {
  const tx = t.mine ? t : { via: t.mark === 'bot' ? null : t.mark, source: t.mark };
  const cat = t.mine ? store.categoryById(t.category_id) : t.cat_name && { name: t.cat_name, icon: t.cat_icon, deleted: t.cat_icon === null };
  const kind = rowIconKind(tx, cat);
  const { title, sr } = rowParts(tx, cat);
  return { title, sr, ico: kind === 'tng' ? 'tng' : cat ? cat.icon : 'other', muted: kind === 'muted' };
}

/** 账的一列（清单的「最近」、里面的「明细」）：左边 44 的圆圈、名字、小字、金额。onClick 有给才按得下去；sr＝读屏多念的。 */
export function line({ key, lead, sr, title, sub, amount, onClick }) {
  const inner = [lead,
    h('span', { class: 'pkl-text' }, sr, h('span', { class: 'pkl-t' }, title), sub && h('span', { class: 'pkl-s' }, sub)),
    h('span', { class: 'pkl-a' }, amount)];
  return h('li', { class: 'pkl', 'data-key': key }, onClick
    ? h('button', { type: 'button', class: 'pkl-in', on: { click: onClick } }, inner)
    : h('div', { class: 'pkl-in' }, inner));
}
