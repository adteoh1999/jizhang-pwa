// TNG 自动记账的小工具（纯函数，不连网、不碰资料库）：密钥、通知时间、去重 hash、来源。
// 打包规则：这个档不能 import 别档；顶层名字一律 auto／AUTO 开头，免得和其他 _shared 档撞名。
// 资料库只存 sha256 小写 hex（64 字），SQL 只查长度或简单格式，格式靠这里的测试锁住。

export const AUTO_KEY_PREFIX = 'jza_';
const AUTO_KEY_BYTES = 24;                        // 24 bytes → base64url 32 字（不用补 =）
const AUTO_KEY_RE = /^jza_[A-Za-z0-9_-]{32}$/;
const AUTO_AT_PAST_SEC = 3 * 86400;               // 通知时间最多早于现在 3 天
const AUTO_AT_FUTURE_SEC = 300;                   // 最多晚于现在 5 分钟（手机时钟可能快一点）
// ISO 8601：日期 T（或空格）时:分:秒（一定要有秒）［.小数秒］时区（Z、±hh:mm、±hhmm、±hh；一定要有）
const AUTO_AT_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:(Z)|([+-])(\d{2})(?::?(\d{2}))?)$/i;
// App 名称里的「Touch 'n Go」：中间可以没有撇号，或是 ' ‘ ’ ʼ ` ´ 任一个，前后可有空格。
// App Store 官方名称是「Touch ‘n Go eWallet」（左单引号 U+2018、没有 tng 字样）。
const AUTO_SRC_TOUCH = /touch\s*['\u2018\u2019\u02BC`\u00B4]?\s*n\s*go/i;
// 零宽字元（U+200B–U+200D、U+2060、U+FEFF）：先拿掉再判断，只有零宽字元的名称当作没带
const AUTO_SRC_INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g;
// 钱包 App（Apple Pay 付款通知）的名称，小写：英文、简体、繁体、「Apple Wallet」（用户 iPhone 是中文，很可能送「钱包」）
const AUTO_SRC_WALLET: readonly string[] = ['wallet', '钱包', '錢包', '銀包', 'apple wallet'];

function autoB64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function autoSha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

// 新密钥：'jza_' ＋ base64url(24 个乱数 byte)，共 36 字。rand 只给测试注入用，预设 crypto.getRandomValues。
export function autoKeyNew(rand?: (n: number) => Uint8Array): string {
  const bytes = rand ? rand(AUTO_KEY_BYTES) : crypto.getRandomValues(new Uint8Array(AUTO_KEY_BYTES));
  if (!(bytes instanceof Uint8Array) || bytes.length !== AUTO_KEY_BYTES) throw new Error('乱数长度不对');
  return AUTO_KEY_PREFIX + autoB64url(bytes);
}

// 密钥格式对不对（不是字串一律不对；不去空白，快捷指令送来的必须一字不差）
export function autoKeyOk(k: unknown): k is string {
  return typeof k === 'string' && AUTO_KEY_RE.test(k);
}

// 密钥的 sha256 小写 hex（资料库只存这个）
export async function autoKeyHash(k: string): Promise<string> {
  if (typeof k !== 'string') throw new TypeError('密钥要是字串');
  return autoSha256Hex(k);
}

// 通知时间 → Unix 秒数。只认带秒＋带时区的 ISO 8601；不带秒、看不懂、不存在的日期时间、
// 早于 now−3 天或晚于 now+300 秒 → null（呼叫端当作没有 at）。小数秒无条件舍去。
export function autoAtSec(at: unknown, nowSec: number): number | null {
  if (typeof at !== 'string' || typeof nowSec !== 'number' || !Number.isFinite(nowSec)) return null;
  const m = AUTO_AT_RE.exec(at);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  if (h > 23 || mi > 59 || s > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  const t = new Date(ms);
  // 不准「进位」：11-31 会变 12-01、0 月会变前一年 12 月，换回来对不上就不认
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  let off = 0;
  if (!m[7]) {
    const oh = Number(m[9]);
    const om = m[10] === undefined ? 0 : Number(m[10]);
    if (oh > 23 || om > 59) return null;
    off = (m[8] === '-' ? -1 : 1) * (oh * 3600 + om * 60);
  }
  const sec = ms / 1000 - off;
  if (sec < nowSec - AUTO_AT_PAST_SEC || sec > nowSec + AUTO_AT_FUTURE_SEC) return null;
  return sec;
}

// 去重 hash：sha256 小写 hex of `${atSec ?? ''}\n${normText}`。normText 要先用 tngNormalize 正规化（呼叫端做）。
export async function autoDedupeHash(normText: string, atSec: number | null): Promise<string> {
  if (typeof normText !== 'string') throw new TypeError('正文要是字串');
  if (atSec != null && !Number.isSafeInteger(atSec)) throw new TypeError('atSec 要是整数或 null');
  return autoSha256Hex(`${atSec ?? ''}\n${normText}`);
}

// 通知来自哪个 App：不是字串／空的／只有空白或零宽字元 → missing；含 tng（不分大小写）或 Touch 'n Go → tng；
// 去掉零宽字元、头尾空白后「整个等于」钱包 App 的名称（不分大小写）→ applepay（第一批 Task 3，设计 §5.3；
// TNG 的 App 名称里有「eWallet」，所以只认整个等于、而且排在 TNG 之后）；其他 → other
export function autoSrc(app: unknown): 'tng' | 'applepay' | 'missing' | 'other' {
  if (typeof app !== 'string') return 'missing';
  const name = app.replace(AUTO_SRC_INVISIBLE, '');
  if (name.trim() === '') return 'missing';
  if (/tng/i.test(name) || AUTO_SRC_TOUCH.test(name)) return 'tng';
  if (AUTO_SRC_WALLET.includes(name.trim().toLowerCase())) return 'applepay';
  return 'other';
}
