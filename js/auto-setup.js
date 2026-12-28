// 「一键设定」做到哪一步（纯函数，不碰画面、不碰网络）。
// rec 存在 store.setMeta('autoSetup')：{ userId, step: 1|2|3, tapped, copied, seenAt, old, leftAt }，里面没有密钥。
//   copied：这一把密钥复制过没有；seenAt：复制那时服务器「最近收到」的时间（undefined＝还不知道）；
//   old：手机上可能还有一张旧的「自动记账」（第 1 步先叫他删掉）；
//   leftAt：几点按了大按钮离开的（毫秒）；回来了、自己按返回离开的就清掉。
import { AUTO_SHORTCUT_NAME } from './config.js';

export const SETUP_KEY = 'autoSetup';

/**
 * 连上了没有。按过 ▶（tested_at）最准：换新密钥时服务器会清掉它。
 * 「最近收到」（seen_at）换密钥时不会清，所以要跟复制那时的比；还没复制新的一把以前，来的都是旧的那把。
 */
export function setupConnected(st, rec) {
  if (st?.tested_at) return true;
  if (!st?.seen_at) return false;
  if (!rec) return true;
  return rec.copied && rec.seenAt !== undefined && st.seen_at !== rec.seenAt;
}

/** 要不要拿密钥：'none' 不用（或还没问到）、'create' 没有钥匙、'reset' 换新的（没人用过上一把）、'ask' 换之前先问他。 */
export function setupKeyPlan({ st, rec, hasKey }) {
  if (!st || st.state === 'error' || hasKey || setupConnected(st, rec)) return 'none';
  if (st.state === 'off') return 'create';
  return rec && !rec.copied ? 'reset' : 'ask';
}

/** 拿新的一把密钥之前先存这个：从第 1 步重来。 */
export function setupStart(userId, rec, st) {
  return { userId, step: 1, tapped: false, copied: false, seenAt: st?.seen_at ?? null, old: Boolean(rec?.copied || rec?.old || st?.tested_at || st?.seen_at) };
}

/** 问到状态以后：还没复制就跟着「最近收到」走。没变就回原本那个。 */
export function setupSeen(rec, st) {
  if (!rec || (rec.copied && rec.seenAt !== undefined) || rec.seenAt === (st.seen_at ?? null)) return rec;
  return { ...rec, seenAt: st.seen_at ?? null };
}

/** 按了第 step 步的大按钮（第 1 步要复制成功才叫）。at：现在几点。 */
export function setupTap(rec, step, at) {
  return { ...rec, step, leftAt: at, tapped: true, copied: rec.copied || step === 1 };
}

/** 离开又回来：按过大按钮才往下一步；第 3 步等服务器说收到了。 */
export function setupReturn(rec) {
  const next = rec?.tapped && rec.step < 3 ? { step: rec.step + 1, tapped: false } : null;
  return next || rec?.leftAt ? { ...rec, ...next, leftAt: null } : rec;
}

const LEFT_MS = 30 * 60 * 1000;
/** 按了大按钮离开、30 分钟内回来（iPhone 把 App 关掉重开了）：要不要自己打开到那一步。 */
export const setupLeft = (rec, userId, now) => Boolean(rec?.leftAt) && rec.userId === userId && now >= rec.leftAt && now - rec.leftAt <= LEFT_MS;

/** 打开（open）或按一次 ▶（run）他手机上的「自动记账」。 */
export const shortcutLink = (verb) => `shortcuts://${verb}-shortcut?name=${encodeURIComponent(AUTO_SHORTCUT_NAME)}`;
