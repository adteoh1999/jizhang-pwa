// Pocket 分摊（v6.1）：该付多少、谁补给谁。纯函数，不碰资料库、不连网、不读时钟。金额一律是仙，人都用成员编号 no。
// 前四个照设计 2026-12-31 的算.mjs；47 条手算的答案在 tests/fixtures/pocket-split.json，改这里一定要全部过。
import { todayMY } from './card-periods.js';
import { gap, memberSpent, pocketMembers } from './pocket.js';
import { dayText, periodKey, periodSpan, periodTitle, rulesOf } from './pocket-period.js';
import { normalizeTs } from './timefmt.js';

/** net＝{ 编号: 差多少 }（正的＝人家要补给他）。欠最多的补给该收最多的，一直到平 → [[谁, 给谁, 多少]]。一样多编号小的先：照编号排、不照画面的先后，每台手机才会一样。不到 5 仙的不用补。 */
export function owes(net) {
  const left = { ...net };
  const nos = Object.keys(left).map(Number).sort((a, b) => a - b);
  const out = [];
  if (nos.length === 0) return out;
  for (;;) {
    const to = nos.reduce((a, b) => (left[b] > left[a] ? b : a));
    const from = nos.reduce((a, b) => (left[b] < left[a] ? b : a));
    const v = Math.min(left[to], -left[from]);
    if (!(v >= 5)) return out; // 坏资料算出 NaN 也停得下来
    left[to] -= v;
    left[from] += v;
    out.push([from, to, v]);
  }
}

/**
 * 一期。paid＝{ 编号: 这一期花了多少 }；w＝这一期的名单 { 编号: 几成 }（平分＝每个人 1，加起来不必是 100）；
 * given＝这一期给过的 [[谁给, 给谁, 多少]]；owner＝建的人。
 * 回 { due（该付）, net（正的＝人家要补给他）, owes }。不在名单里的：自己花的、给过的都算自己的，不欠也不收。
 */
export function split({ paid, w, given = [], owner }) {
  const nos = [...new Set([...Object.keys(paid), ...Object.keys(w), ...given.flatMap(([a, b]) => [a, b])].map(Number))].sort((a, b) => a - b);
  const put = (no) => (paid[no] ?? 0) + given.reduce((n, [from, to, v]) => n + (from === no ? v : 0) - (to === no ? v : 0), 0); // 付了＋补出去−收到
  const inn = nos.filter((no) => w[no] !== undefined);
  const due = {};
  let rest = nos.reduce((n, no) => n + put(no), 0); // 给来给去加起来是 0，所以这就是一共花的
  for (const no of nos) if (w[no] === undefined) { due[no] = put(no); rest -= due[no]; }
  const sum = inn.reduce((n, no) => n + w[no], 0);
  const part = (no) => (sum ? w[no] : 1); // 剩下的人全是 0% → 平分
  for (const no of inn) due[no] = Math.floor((rest * part(no)) / (sum || inn.length));
  // 零头算几成最多的那个人的；一样多算建的人的，建的人不在里面就编号小的
  const top = [...inn].sort((a, b) => part(b) - part(a) || (b === owner) - (a === owner) || a - b)[0];
  if (top !== undefined) due[top] += rest - inn.reduce((n, no) => n + due[no], 0);
  const net = Object.fromEntries(nos.map((no) => [no, put(no) - due[no]]));
  return { due, net, owes: owes(net) };
}

/** 以前没给的：list＝[{ key（哪一期）, owes }]。一对人合成一张，方向相反的互相抵，抵完不到 5 仙就不出 → [{ from, to, v, keys }]。 */
export function past(list) {
  const pairs = new Map();
  for (const { key, owes: all } of list) {
    for (const [from, to, v] of all) {
      const [a, b] = from < to ? [from, to] : [to, from];
      const p = pairs.get(`${a}-${b}`) ?? { a, b, v: 0, keys: [] };
      p.v += from === a ? v : -v;
      p.keys.push(key);
      pairs.set(`${a}-${b}`, p);
    }
  }
  return [...pairs.values()].filter((p) => Math.abs(p.v) >= 5)
    .map((p) => ({ from: p.v > 0 ? p.a : p.b, to: p.v > 0 ? p.b : p.a, v: Math.abs(p.v), keys: p.keys }));
}

/** 那一期用哪一列名单：开始日期不晚过那一期最后一天（last；不重新算＝null）的最后一列。没有列、不分摊 → null。 */
export function rowAt(splits, last) {
  const row = splits.filter((r) => last === null || (r.from ?? '') <= last).pop();
  return !row || row.mode === 'off' ? null : row;
}

// ---------- 从一个 Pocket（pocket_json 的 splits、given）变成画面要的东西 ----------
// key＝哪一期，cur＝现在这一期（currentKey），mineBy＝mineByPeriod 的结果。手机里存着的旧资料没有 splits、given：当没设。

/** 我的账每一期各花了多少 { 期名: 仙 }。myTxs＝myPocketTxs。 */
export function mineByPeriod(rules, myTxs) {
  const out = {};
  const keyOf = new Map(); // 同一天只算一次是哪一期
  for (const { occurred_on: day, amount_minor: v } of myTxs) {
    if (!keyOf.has(day)) keyOf.set(day, periodKey(rules, day));
    const key = keyOf.get(day);
    out[key] = (out[key] ?? 0) + v;
  }
  return out;
}

/** 给过的在哪几期：账删光了，债还在，那一期要翻得到。 */
export const givenKeys = (pocket) => (pocket.given ?? []).map((g) => periodKey(rulesOf(pocket), g.day));

/** 那一期用的那一列，照服务器给的原样（送回去比对用）；没设 → null。 */
export const rawRow = (pocket, key) => rowAt(pocket.splits ?? [], periodSpan(rulesOf(pocket), key)?.to ?? null);

/** 那一期：{ row（用哪一列名单，没设＝null）, paid, all（一共花的）, given, due, net, owes }。row 可以自己带（面板试算）。 */
export function periodSplit(pocket, mineBy, key, raw = rawRow(pocket, key)) {
  // 删了账号的人整个不见了，名单里还有他的编号：当没有
  const row = raw && { ...raw, w: Object.fromEntries(Object.entries(raw.w).filter(([no]) => pocket.members.some((m) => m.no === Number(no)))) };
  const paid = Object.fromEntries(pocket.members.map((m) => [m.no, m.me ? mineBy[key] ?? 0 : memberSpent(m, key)]));
  const all = Object.values(paid).reduce((n, v) => n + v, 0);
  const given = (pocket.given ?? []).filter((g) => periodKey(rulesOf(pocket), g.day) === key);
  const sums = row ? split({ paid, w: row.w, given: given.map((g) => [g.from, g.to, g.v]), owner: pocket.members.find((m) => m.owner).no }) : { due: {}, net: {}, owes: [] };
  return { row, paid, all, given, ...sums };
}

/** 几成换成合计 100 的整数（有人退出以后加起来不是 100）。差的算几成最多的那个人，一样多算建的人。 */
export function pcts(w, owner) {
  const nos = Object.keys(w).map(Number);
  const sum = nos.reduce((n, no) => n + w[no], 0);
  const out = Object.fromEntries(nos.map((no) => [no, Math.round((sum ? w[no] / sum : 1 / nos.length) * 100)]));
  const top = [...nos].sort((a, b) => w[b] - w[a] || (b === owner) - (a === owner) || a - b)[0];
  out[top] += 100 - nos.reduce((n, no) => n + out[no], 0);
  return out;
}

const ownerNo = (pocket) => pocket.members.find((m) => m.owner).no;
/** 他还没算进来：在里面，名单上没有他。以前的期只看那时花过的：后来才进来的不提。 */
const outside = (s, m, key, cur) => !m.left && s.row.w[m.no] === undefined && (key === cur || s.paid[m.no] > 0);

/** 「⇄ 分摊」那一颗写什么。s＝periodSplit。fresh＝有人还没算进来（建的人那颗变柠檬色「重新设」）。 */
export function pillOf(pocket, s, key, cur) {
  if (!s.row) return { text: '分摊', fresh: false };
  const { mode, w } = s.row;
  const me = pocket.members.find((m) => m.me);
  const fresh = pocket.members.some((m) => outside(s, m, key, cur));
  const mine = Object.keys(w).length === 2 && w[me.no] !== undefined ? pcts(w, ownerNo(pocket))[me.no] : null;
  const text = mine !== null ? `${mine} / ${100 - mine}` : mode === 'even' ? '平分' : '按比例';
  return { text: fresh && me.owner ? '重新设' : text, fresh };
}

/** 金额下面那行小字和横条上那一格：{ kind: 'due'｜'clear'（给过、不差了）, v（该付）, x（在横条哪里 0–1） }、{ kind: 'out' }（还没算进来），不写 → null。 */
export function dueLine(s, m, key, cur) {
  if (!s.row || s.all === 0) return null;
  if (s.row.w[m.no] === undefined) return outside(s, m, key, cur) ? { kind: 'out' } : null;
  if (Object.keys(s.row.w).length < 2) return null;
  const v = Math.max(0, s.due[m.no]);
  const clear = Math.abs(s.net[m.no]) < 5 && s.given.some((g) => g.from === m.no || g.to === m.no);
  return { kind: clear ? 'clear' : 'due', v, x: Math.min(1, v / s.all) };
}

/** 「小美要补给你」「你补给 May 了」。 */
export function pairName(pocket, from, to, done) {
  const of = (no) => pocket.members.find((m) => m.no === no);
  const name = (m, before, after) => (m.me ? '你' : `${before ? gap([...m.name][0]) : ''}${m.name}${after ? gap([...m.name].pop()) : ''}`);
  return `${name(of(from), false, true)}${done ? '补给' : '要补给'}${name(of(to), true, done)}${done ? '了' : ''}`;
}

const MONTH = /^\d{4}-\d\d$/;
const monthsAgo = (key, today) => (Number(today.slice(0, 4)) - Number(key.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(key.slice(5));

/** 以前那张写的是哪几期：「12 月」「11–12 月」「上一期」「以前 3 期」。一年以前的月份会跟今年的同名，写年份。 */
export function whenText(rules, keys, { periods, cur, today }) {
  const list = periods.filter((k) => keys.includes(k));
  const [first, last] = [list[0], list[list.length - 1]];
  const n = (key) => Number(key.slice(5));
  if (list.every((k) => MONTH.test(k)) && (list.length === 1 || monthsAgo(first, today) < 12)) {
    if (list.length > 1) return `${n(first)}–${n(last)} 月`;
    return monthsAgo(first, today) < 12 ? `${n(first)} 月` : `${Number(first.slice(0, 4))} 年 ${n(first)} 月`;
  }
  if (list.length > 1) return `以前 ${list.length} 期`;
  return periods[periods.indexOf(cur) - 1] === first ? '上一期' : periodTitle(rules, first, today);
}

/** 是哪一对人（不分谁给谁）。 */
export const pairOf = ({ from, to }) => (from < to ? `${from}-${to}` : `${to}-${from}`);

const doneText = (pocket, { from, to }, day, nth = 1) => `${pairName(pocket, from, to, true)} · ${day}${nth > 1 ? ` · 第 ${nth} 次` : ''}`;
/** 还没盖章的那张，今天盖了会写什么（「给了」的硬币照它量位置）。以前没给的合成一张，不写第几次。 */
export const stampText = (pocket, c, nth, today) => (c.id[0] === 'p' ? `${c.text.split('，')[0]}，${doneText(pocket, c, dayText(today, today))}` : doneText(pocket, c, dayText(today, today), nth));

/**
 * 那一期下面的卡：{ cards（跟我有关的，一笔一张）, between（别人之间的） }，由上到下。
 * 要补的 { id, done: false, from, to, v, text, parts（每一期各多少，给 giveItems） }；给过的 { id, done: true, …, ids（改回要带的编号） }。
 * periods＝翻得到的每一期，旧到新；shown＝这次打开看过的印章（给过的编号）：平常一对人只列最近那张，看过的不会自己不见；
 * olds＝这次打开以后盖章的「以前没给的」：[[编号…]…]，一次按的一组。
 */
export function splitCards(pocket, mineBy, { key, cur, periods, today, shown, olds }) {
  const rules = rulesOf(pocket);
  const me = pocket.members.find((m) => m.me).no;
  const isMine = (x) => x.from === me || x.to === me;
  const when = (keys) => whenText(rules, keys, { periods, cur, today });
  const day = (g) => dayText(todayMY(new Date(normalizeTs(g.at))), today);
  const cards = [];
  if (key === cur) {
    const list = periods.slice(0, periods.indexOf(cur)).map((k) => ({ key: k, owes: periodSplit(pocket, mineBy, k).owes }));
    for (const { keys, ...x } of past(list).filter(isMine)) {
      const parts = list.flatMap((p) => p.owes.map(([from, to, v]) => ({ key: p.key, from, to, v })).filter((o) => pairOf(o) === pairOf(x)));
      cards.push({ id: `p${x.from}-${x.to}`, done: false, ...x, text: `${when(keys)}，${pairName(pocket, x.from, x.to)}`, parts });
    }
    for (const ids of olds) {
      const got = (pocket.given ?? []).filter((g) => ids.includes(g.id));
      if (got.length === 0) continue;
      const { from: a, to: b } = got[0];
      const sum = got.reduce((n, g) => n + (g.from === a ? g.v : -g.v), 0);
      const [from, to] = sum < 0 ? [b, a] : [a, b];
      cards.push({ id: `o${ids[0]}`, done: true, from, to, v: Math.abs(sum), text: `${when(got.map((g) => periodKey(rules, g.day)))}，${doneText(pocket, { from, to }, day(got[0]))}`, ids: got.map((g) => g.id) });
    }
  }
  const s = periodSplit(pocket, mineBy, key);
  if (!s.row) return { cards, between: [] };
  const open = s.owes.map(([from, to, v]) => ({ id: `n${from}-${to}`, done: false, from, to, v, text: pairName(pocket, from, to) }));
  const done = s.given.map((g, i) => {
    const nth = s.given.slice(0, i + 1).filter((o) => pairOf(o) === pairOf(g)).length;
    const newest = !s.given.slice(i + 1).some((o) => pairOf(o) === pairOf(g));
    return { g, keep: newest || shown.has(g.id), card: { id: `d${g.id}`, done: true, from: g.from, to: g.to, v: g.v, text: doneText(pocket, g, day(g), nth), ids: [g.id] } };
  });
  cards.push(...open.filter(isMine).map((c) => ({ ...c, parts: [{ key, from: c.from, to: c.to, v: c.v }] })));
  cards.push(...done.filter(({ g, keep }) => keep && isMine(g)).map((d) => d.card).reverse());
  const between = open.filter((c) => !isMine(c))
    .concat(done.filter(({ g, keep }) => keep && !isMine(g)).map(({ g, card }) => ({ ...card, text: pairName(pocket, g.from, g.to, true) })));
  return { cards, between };
}

/** 按 [给了] 要送的：每一期各一笔，带上我看到的样子（这一对在那一期给过哪几笔、用哪一列名单），服务器对不上就不记。 */
export const giveItems = (pocket, parts, newId) => parts.map((p) => {
  const { from, mode, w } = rawRow(pocket, p.key);
  return { id: newId(), ...p, seen: periodSplit(pocket, {}, p.key).given.filter((g) => pairOf(g) === pairOf(p)).map((g) => g.id), split: { from, mode, w } };
});

/** 面板里列谁：现任成员，我第一。以前的期只列那时名单里的（退出了的也列）、那时花过的：后来才进来的列了，就要分他没参与的账。s＝那一期的 periodSplit。 */
export function splitMembers(pocket, s, key, cur) {
  const now = pocketMembers(pocket);
  if (key === cur || !s.row) return now;
  const left = pocket.members.filter((m) => m.left && s.row.w[m.no] !== undefined);
  const then = now.filter((m) => s.row.w[m.no] !== undefined || s.paid[m.no] > 0);
  return (then.length + left.length < 2 ? now : then).concat(left);
}

/** 从「平分」换到「自己填」：其他人先填一人几成、往下取 5 的倍数，剩下的算建的人。 */
export function evenStart(nos, owner) {
  const each = Math.floor(20 / nos.length) * 5;
  return Object.fromEntries(nos.map((no) => [no, no === owner ? 100 - each * (nos.length - 1) : each]));
}

/** 自己填一次加减 step：建的人让出来或收回去，两个人都不会低过 0。 */
export function bump(w, no, step, owner) {
  const d = Math.max(-w[no], Math.min(step, w[owner]));
  return { ...w, [no]: w[no] + d, [owner]: w[owner] - d };
}

/** 退出那句后面加的：这一期我还没结清的。s＝现在这一期的 periodSplit，rm(仙)＝写成金额。没有 → ''。 */
export function leaveSay(pocket, s, rm) {
  const me = pocket.members.find((m) => m.me).no;
  const pay = s.owes.filter(([from]) => from === me);
  const get = s.owes.filter(([, to]) => to === me).map(([from, to, v]) => `${pairName(pocket, from, to).replace('要补给你', '还要补给你')} ${rm(v)}`);
  const name = (no) => pocket.members.find((m) => m.no === no).name;
  const say = pay.length ? [`你还要补给${gap([...name(pay[0][1])][0])}${pay.map(([, to, v]) => `${name(to)} ${rm(v)}`).join('、')}`] : get;
  return say.length ? `${say.join('、')}，退出以后就不算了。` : '';
}

/** 移出别人那句后面加的。 */
export function removeSay(pocket, s, no) {
  if (!s.owes.some(([from, to]) => from === no || to === no)) return '';
  const { name } = pocket.members.find((m) => m.no === no);
  return `${name}${gap([...name].pop())}的分摊还没结清，移出以后由剩下的人分。`;
}
