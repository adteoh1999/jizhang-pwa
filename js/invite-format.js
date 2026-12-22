// 邀请码显示用的纯函数（2f Task 8）。日期一律用马来西亚时间（UTC+8，没有夏令时间），跟设备时区无关。
import { normalizeTs } from './timefmt.js';

export const USES_MIN = 1;
export const USES_MAX = 20;
export const NOTE_MAX = 40;
export const DEFAULT_DAYS = 7;
export const VALIDITY_OPTIONS = Object.freeze([
  { label: '1 天', days: 1 }, { label: '7 天', days: 7 }, { label: '30 天', days: 30 }, { label: '永不过期', days: null },
]);
const APP_URL = 'https://jizhang.adteoh.com';
const MY_OFFSET_MS = 8 * 60 * 60 * 1000;
const STATUS = { active: '有效', disabled: '已停用', expired: '已过期', used_up: '已用完' };

/** 注册用的 8 码、Pocket 的 10 码从中间分两组；其他原样一组。 */
function groups(code) {
  const s = typeof code === 'string' ? code : '';
  return [8, 10].includes(s.length) ? [s.slice(0, s.length / 2), s.slice(s.length / 2)] : [s];
}

/** 'K7MPQ4XZ' → 'K7MP-Q4XZ'。 */
export const formatCode = (code) => groups(code).join('-');

/** 读屏用：逐字分开、两组之间停顿（'K 7 M P，Q 4 X Z'）。 */
export const spokenCode = (code) => groups(code).map((x) => [...x].join(' ')).join('，');

export const statusLabel = (status) => STATUS[status] || '';
export const usesLabel = (used, max) => `已用 ${used}/${max}`;

/** 服务器时间 → 马来西亚的「M 月 D 日」（数字前后加空格，跟 TNG 设定页的日期统一，用户 2026-12-02）；看不懂回 ''。 */
export function dateLabelMY(ts) {
  const iso = normalizeTs(ts);
  if (!iso) return '';
  const d = new Date(Date.parse(iso) + MY_OFFSET_MS);
  return `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日`;
}

export function expiryLabel(expiresAt) {
  if (expiresAt === null || expiresAt === undefined) return '永不过期';
  const d = dateLabelMY(expiresAt);
  return d ? `${d}到期` : '';
}

/** Pocket 的码写到几点：「12 月 29 日 12:00 到期」，最后一天过了那个时刻就不能用了。 */
export function expiryTimeLabel(ts) {
  const iso = normalizeTs(ts);
  return iso ? `${dateLabelMY(ts)} ${new Date(Date.parse(iso) + MY_OFFSET_MS).toISOString().slice(11, 16)} 到期` : '';
}

/** 列表第二行：「有效 · 已用 0/1 · 12 月 2 日到期」（看不懂的段落略过）。 */
export function inviteMeta(inv) {
  return [statusLabel(inv.status), usesLabel(inv.used_count, inv.max_uses), expiryLabel(inv.expires_at)]
    .filter(Boolean).join(' · ');
}

export const shareText = (code) => `用邀请码 ${formatCode(code)} 注册：${APP_URL}`;

/** 传给朋友的整段话。App 注册也有「邀请码」，所以写清楚这个码在哪里填、不能拿来注册（用户 2026-12-22）。 */
export const pocketShareText = (name, code, expiresAt) => `一起记「${name}」吧！
1. 要先有记账 App 的账号（还没有的先跟我说）：${APP_URL}
2. 登录后到「卡包 › Pocket › ＋ › 我有邀请码」填这个码：
${formatCode(code)}
（${expiryTimeLabel(expiresAt)}；只能加入这个 Pocket，不能拿来注册账号）`;

/** 次数夹到 1–20 的整数（不是数字 → 1）。 */
export function clampUses(n) {
  const v = Math.trunc(Number(n));
  if (!Number.isFinite(v)) return USES_MIN;
  return Math.min(USES_MAX, Math.max(USES_MIN, v));
}
