// Pocket（几个人一起记的预算袋）怎么算：纯函数，不碰资料库、不连网。金额一律是仙。
// pocket＝服务器回的那个（supabase/sql/11-pocket.sql 的 pocket_json）；rows＝别人的账（svc_pocket_rows）；我自己的账永远从本机算。
import { compareTx, groupByDate } from './stats.js';
import { periodKey, periodLimit, periodSpan, rulesOf } from './pocket-period.js';

const FULL_WIDTH = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}\uff00-\uffef]/u;
/** 名字和中文中间要不要空一格：中日韩文字、全角标点旁边不空。 */
export const gap = (ch) => (FULL_WIDTH.test(ch) ? '' : ' ');
/** 「小明记的」「Daniel 记的」：最后一个字是中日韩文字或全角标点才不空格。自己传「我」。
 *  取最后一个字再比，不写成 /[…]$/：Chrome 的引擎对罕用字（𠮷）会漏。 */
export const byline = (name) => `${name}${gap([...name].pop())}记的`;
/** 自定义结束了，不是建的人看到的：「等小明开始新的一期」「等 Daniel 开始新的一期」。 */
export const waitLine = (name) => `等${gap([...name][0])}${name}${gap([...name].pop())}开始新的一期`;

/** 我自己在这个 Pocket 的账。跟服务器同一条规则：收入不算（bot 把一笔改成收入时 pocket_id 会留着）。 */
export const myPocketTxs = (txs, id) => txs.filter((t) => t.pocket_id === id && t.kind === 'expense' && !t.deleted);

/** 别人在这一期花的：服务器加好的（by＝{ 期名: 合计 }，v4.9 才有）；'all'＝从头加到现在。 */
export const memberSpent = (m, key) => (key === 'all' ? m.spent : m.by?.[key] ?? 0);

/** 这一期的账；withLater 连日期晚过这一期的也要（看现在这一期时列在最上面）。 */
export function periodTxs(txs, rules, key, withLater) {
  if (key === 'all') return txs;
  const { to } = periodSpan(rules, key);
  return txs.filter((t) => periodKey(rules, t.occurred_on) === key || (withLater && t.occurred_on > to));
}

/** 有账的期名（不重复）：myTxs＝myPocketTxs，我的从本机算；别人的（含已退出的）看服务器加好的。 */
export const pocketKeys = (pocket, myTxs) => [...new Set([
  ...myTxs.map((t) => periodKey(rulesOf(pocket), t.occurred_on)),
  ...pocket.members.flatMap((m) => Object.keys(m.by ?? {})),
])];

/** 那一期的合计和额度：我的从本机算（刚记的马上算进去），别人的用服务器算好的（含已退出的）。left 可以是负的。 */
export function pocketTotals(pocket, myTxs, key = 'all') {
  const mine = periodTxs(myTxs, rulesOf(pocket), key, false).reduce((n, t) => n + t.amount_minor, 0);
  const others = pocket.members.reduce((n, m) => (m.me ? n : n + memberSpent(m, key)), 0);
  const spent = mine + others;
  const limit = periodLimit(pocket, key);
  return { mine, others, spent, limit, left: limit - spent, over: spent > limit };
}

/**
 * 明细：我的和别人的合起来，新到旧取前 n 笔、照日期分组（[{ date, items }]）。no＝我的成员编号；每笔多带 no、mine、key。
 * n 要跟叫服务器拿 rows 的 n 同一个数：合起来的前 n 笔一定在「我的前 n 笔」和「别人的前 n 笔」里面，不会漏。
 */
export function pocketDays(myTxs, rows, no, n) {
  const tag = (t, who, mine) => ({ ...t, no: who, mine, key: `${who}:${t.id}` }); // 两个人的账 id 可能一样
  const all = [...myTxs.map((t) => tag(t, no, true)), ...rows.map((t) => tag(t, t.no, false))];
  return groupByDate(all.sort(compareTx).slice(0, n));
}

/** 还有没有更早的。more＝服务器说别人的还有。 */
export const pocketMore = (myTxs, rows, more, n) => more || myTxs.length + rows.length > n;

/** Pocket 的颜色（建的人选，大家看到同一个）。顺序＝画面上的顺序。色码在 css 的 .tone-*；key 跟 supabase/sql/15-pocket-color.sql 收的一样。 */
export const TONES = Object.freeze([
  { key: 'lemon', name: '柠檬' },
  { key: 'aqua', name: '青' },
  { key: 'orange', name: '橘' },
  { key: 'lilac', name: '紫' },
  { key: 'mint', name: '绿' },
  { key: 'sky', name: '蓝' },
]);

/** 这个 Pocket 是什么颜色：没选过、这一版不认得的 → 柠檬。 */
export const toneOf = (pocket) => (TONES.some((t) => t.key === pocket.color) ? pocket.color : 'lemon');

/** 成员的颜色编号：'me' 自己，其他 0–6（照 slot，跳过我那一格，所以最多 7 种就够）。退出的人留着原本那一格，画面另外变浅。 */
export function memberColor(member, me) {
  if (member.no === me.no) return 'me';
  return (member.slot > me.slot ? member.slot - 1 : member.slot) % 7; // 退出的人那一格可能后来给了我，会算到 7
}

/** 那一期谁花了多少：我第一；其他照花最多的排，一样多照加入先后；退出而且花过的最后。hidden（眼睛关着）只照加入先后，不然看顺序就知道谁花最多。w＝分摊那一期的名单：里面有的，退出了、没花过也列。share＝占大家一共花的几成（0–1）。 */
export function pocketPeople(pocket, myTxs, key, hidden, w = {}) {
  const me = pocket.members.find((m) => m.me);
  const { mine, spent: all } = pocketTotals(pocket, myTxs, key);
  return pocket.members
    .map((m) => ({ no: m.no, name: m.me ? '我' : m.name, color: memberColor(m, me), left: m.left, av: m.av, spent: m.me ? mine : memberSpent(m, key) }))
    .filter((m) => !m.left || m.spent > 0 || w[m.no] !== undefined)
    .map((m) => ({ ...m, share: all > 0 ? m.spent / all : 0 }))
    .sort((a, b) => a.left - b.left || (b.no === me.no) - (a.no === me.no) || (hidden ? 0 : b.spent - a.spent) || a.no - b.no);
}

/** 清单怎么叠：没碰过的照原本先后在后面，碰过的照先后在前面，最后一个＝最前面那张。recent＝碰过的编号，旧到新。 */
export const stackOrder = (pockets, recent) => [...pockets.filter((p) => !recent.includes(p.id)), ...recent.map((id) => pockets.find((p) => p.id === id)).filter(Boolean)];

const INVISIBLE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const CONTROL = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;
/** 名字整理：跟服务器（functions/pocket 的 pkName）同一套，有比对测试。空的、太长、有换行 → null。 */
export function cleanName(raw, max) {
  const s = raw.replace(INVISIBLE, '').replace(/\p{Zs}+/gu, ' ').trim();
  const len = [...s].length;
  return len >= 1 && len <= max && !CONTROL.test(s) ? s : null;
}

/** 画面上列的人：我在最前面，其他照加入的先后；已经退出的不列。 */
export const pocketMembers = (pocket) => pocket.members.filter((m) => !m.left).sort((a, b) => b.me - a.me || a.no - b.no);
