// Pocket（几个人一起记的预算袋）怎么算：纯函数，不碰资料库、不连网。金额一律是仙。
// pocket＝服务器回的那个（supabase/sql/11-pocket.sql 的 pocket_json）；rows＝别人的账（svc_pocket_rows）；我自己的账永远从本机算。
import { compareTx, groupByDate } from './stats.js';
import { ringView } from './ui/ring.js';

const FULL_WIDTH = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}\uff00-\uffef]/u;
/** 「小明记的」「Daniel 记的」：最后一个字是中日韩文字或全角标点才不空格。自己传「我」。
 *  取最后一个字再比，不写成 /[…]$/：Chrome 的引擎对罕用字（𠮷）会漏。 */
export const byline = (name) => `${name}${FULL_WIDTH.test([...name].pop()) ? '' : ' '}记的`;

/** 我自己在这个 Pocket 的账。跟服务器同一条规则：收入不算（bot 把一笔改成收入时 pocket_id 会留着）。 */
export const myPocketTxs = (txs, id) => txs.filter((t) => t.pocket_id === id && t.kind === 'expense' && !t.deleted);

/** 合计：我的从本机算（刚记的马上算进去），别人的用服务器算好的（含已退出的）。left 可以是负的。 */
export function pocketTotals(pocket, myTxs) {
  const mine = myTxs.reduce((n, t) => n + t.amount_minor, 0);
  const others = pocket.members.reduce((n, m) => (m.me ? n : n + m.spent), 0);
  const spent = mine + others;
  return { mine, others, spent, left: pocket.limit_minor - spent, over: spent > pocket.limit_minor };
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

/** 成员的颜色编号：'me' 自己、'left' 已退出、其他 0–6（照 slot，跳过我那一格，所以最多 7 种就够）。 */
export function memberColor(member, me) {
  if (member.left) return 'left';
  if (member.no === me.no) return 'me';
  return member.slot > me.slot ? member.slot - 1 : member.slot;
}

/** 圆环：跟首页同一套数字（mountRing 直接用），只有读屏句子改成说额度。 */
export function pocketRing(limit, spent, hidden) {
  const v = ringView(limit, spent, hidden);
  if (v.mode === 'hidden') return v;
  return { ...v, label: v.mode === 'over' ? '支出已超过额度' : `已花掉额度的${v.big === '<1%' ? '不到 1%' : ` ${v.big}`}` };
}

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
