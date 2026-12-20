// 网页推送（Web Push）共用：VAPID（RFC 8292）、内容加密（RFC 8291＋RFC 8188 aes128gcm）、送出、订阅主机白名单。
// 纯 WebCrypto，不装第三方套件。打包规则：这个档不能 import 别档；顶层名字一律 push／Push／PUSH_ 开头。
// 不记任何日志：错误一律吞掉回 0／null（呼叫的人只记状态码）。
// 金钥种类：Web Push 标准规定 P-256（RFC 8291 的 ECDH、RFC 8292 的 ES256），Apple 推送服务只收这种。

// VAPID 公钥（不是秘密）：跟 js/config.js 的 VAPID_PUBLIC_KEY 一样（测试锁）；2026-12-20 第二批 S2 产生，私钥只在服务器 secret VAPID_PRIVATE_KEY
// 以后换金钥：这里、js/config.js、服务器 secret 三处一起换，push-sub、card-remind 重新部署，App 一起上传
export const PUSH_VAPID_PUBLIC = 'BD1fPag-gTHzdQl5owQ2UPqjB5ax4WxOSoOo2xdg7lX7WHkzhOWIk-2ZoGdEMDYPf76DsJZClv8aO2TumsDlYcU';
// JWT 的 sub：网站网址（Apple 收 https 开头的网址，不写邮箱）
export const PUSH_SUBJECT = 'https://jizhang.adteoh.com';
// 只准送到这几家推送服务：hostname 整个等于、或以「.＋名单之一」结尾
export const PUSH_HOSTS = ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com'];
// 推送 JSON 的 UTF-8 bytes 上限（呼叫的人截短用，留余量）
export const PUSH_MAX_PAYLOAD = 3000;
// 明文上限：单一记录 rs＝4096 → 明文＋1 分隔＋16 tag ≤ 4096 → ≤ 4079；
// Apple 整个 body ≤ 4 KB → 86 表头＋明文＋17 ≤ 4096 → ≤ 3993（取小的）
const PUSH_MAX_PLAIN = 3993;
const PUSH_RS = 4096;
const PUSH_JWT_LIFE = 43200;    // JWT 有效 12 小时（Apple：不能超过一天）
const PUSH_JWT_REUSE = 3600;    // 剩超过 1 小时才重用（Apple：一小时内不要重签）
const PUSH_ENDPOINT_MAX = 1024;
const PUSH_B64U_RE = /^[A-Za-z0-9_-]*$/;
const PUSH_IPV4_RE = /^\d+\.\d+\.\d+\.\d+$/;

export type PushVapid = { pub: string; key: CryptoKey };
export type PushTarget = { endpoint: string; p256dh: string; auth: string };
// 一个 jwts Map 只给一把金钥用（快取只用 aud 当键）
export type PushOpts = {
  ttl: number;
  urgency: 'normal' | 'high';
  timeoutMs: number;
  nowSec: number;
  jwts: Map<string, { jwt: string; exp: number }>;
};

// bytes → base64url（不补 =）
export function pushB64u(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// base64url → bytes；只收 [A-Za-z0-9_-]（不收 =、+、/），长度不合法或不是字串回 null
export function pushB64uBytes(s: unknown): Uint8Array | null {
  if (typeof s !== 'string' || !PUSH_B64U_RE.test(s) || s.length % 4 === 1) return null;
  try {
    const std = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
    const bin = atob(std);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

// 订阅网址的主机合不合格（存的时候查、送出当下再查一次）
export function pushHostOk(endpoint: unknown): boolean {
  if (typeof endpoint !== 'string' || endpoint.length > PUSH_ENDPOINT_MAX) return false;
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username !== '' || u.password !== '') return false;
  if (u.port !== '' && u.port !== '443') return false;
  const h = u.hostname;
  if (h.includes(':') || PUSH_IPV4_RE.test(h)) return false;
  // 空的网域段（以「.」开头、或连续的「..」）不算（new URL 解析得了，但不是正常的主机名）
  if (h.startsWith('.') || h.includes('..')) return false;
  return PUSH_HOSTS.some((d) => h === d || h.endsWith('.' + d));
}

// 订阅金钥格式：p256dh 解出 65 bytes 且第一个是 0x04（未压缩点）；auth 解出 16 bytes
export function pushKeysOk(p256dh: unknown, auth: unknown): boolean {
  const k = pushB64uBytes(p256dh);
  const a = pushB64uBytes(auth);
  return !!k && k.length === 65 && k[0] === 4 && !!a && a.length === 16;
}

// 载入 VAPID 私钥：d 是 43 字 base64url（32 bytes），用 pub 的 x、y 组 JWK 汇入成 ECDSA P-256 签章钥。
// 自我检查：签一次、用 pub 验一次；不通过、任何错误、pub 空字串都回 null
export async function pushVapidLoad(d: string | undefined, pub: string): Promise<PushVapid | null> {
  try {
    if (typeof d !== 'string' || d.length !== 43) return null;
    const db = pushB64uBytes(d);
    const pb = pushB64uBytes(pub);
    if (!db || db.length !== 32 || !pb || pb.length !== 65 || pb[0] !== 4) return null;
    const alg = { name: 'ECDSA', namedCurve: 'P-256' };
    const jwk = { kty: 'EC', crv: 'P-256', d: pushB64u(db), x: pushB64u(pb.subarray(1, 33)), y: pushB64u(pb.subarray(33, 65)) };
    const key = await crypto.subtle.importKey('jwk', jwk, alg, false, ['sign']);
    const check = await crypto.subtle.importKey('raw', pb, alg, false, ['verify']);
    const probe = new TextEncoder().encode('push-vapid-self-check');
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, probe);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, check, sig, probe);
    return ok ? { pub, key } : null;
  } catch {
    return null;
  }
}

// VAPID JWT（ES256）：签章是 WebCrypto 原生的 64 bytes（r‖s）；exp 一律整数秒（nowSec 带小数就先取整）
export async function pushJwt(v: PushVapid, aud: string, nowSec: number): Promise<string> {
  const te = new TextEncoder();
  const head = pushB64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = pushB64u(te.encode(JSON.stringify({ aud, exp: Math.floor(nowSec) + PUSH_JWT_LIFE, sub: PUSH_SUBJECT })));
  const data = `${head}.${claims}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, v.key, te.encode(data)));
  return `${data}.${pushB64u(sig)}`;
}

function pushConcat(...parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// HKDF 的 info：文字后面接一个 0 byte
function pushInfo(s: string): Uint8Array {
  return pushConcat(new TextEncoder().encode(s), new Uint8Array([0]));
}

async function pushHkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

// 内容加密（RFC 8291＋RFC 8188 aes128gcm，单一记录，rs＝4096）。
// inject 只给测试注入固定的 salt 与服务器临时金钥（对 RFC 例子）；正式执行每次随机产生。
//   ecdh  = ECDH(as_private, ua_public)
//   ikm   = HKDF(salt = auth, ikm = ecdh, info = "WebPush: info" 0x00 ua_public(65) as_public(65), 32)
//   cek   = HKDF(salt = salt16, ikm = ikm, info = "Content-Encoding: aes128gcm" 0x00, 16)
//   nonce = HKDF(salt = salt16, ikm = ikm, info = "Content-Encoding: nonce" 0x00, 12)
//   body  = salt16 ‖ uint32be(4096) ‖ 0x41 ‖ as_public(65) ‖ AES-128-GCM(cek, nonce, plain ‖ 0x02)
export async function pushEncrypt(
  plain: Uint8Array, p256dh: string, auth: string, inject?: { salt: Uint8Array; keys: CryptoKeyPair },
): Promise<Uint8Array> {
  if (plain.length > PUSH_MAX_PLAIN) throw new Error('推送内容太长');
  const ua = pushB64uBytes(p256dh);
  const secret = pushB64uBytes(auth);
  if (!ua || ua.length !== 65 || ua[0] !== 4 || !secret || secret.length !== 16) throw new Error('订阅金钥不合格');
  const salt = inject ? inject.salt : crypto.getRandomValues(new Uint8Array(16));
  if (salt.length !== 16) throw new Error('salt 长度不对');
  const ecdhAlg = { name: 'ECDH', namedCurve: 'P-256' };
  // 公钥要导出写进表头（WebCrypto 的公钥本来就能导出；这里明写 true，不靠执行环境的预设）
  const keys = inject ? inject.keys : await crypto.subtle.generateKey(ecdhAlg, true, ['deriveBits']) as CryptoKeyPair;
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  if (asPub.length !== 65) throw new Error('服务器公钥长度不对');
  const uaKey = await crypto.subtle.importKey('raw', ua, ecdhAlg, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, keys.privateKey, 256));
  const ikm = await pushHkdf(secret, shared, pushConcat(pushInfo('WebPush: info'), ua, asPub), 32);
  const cek = await pushHkdf(salt, ikm, pushInfo('Content-Encoding: aes128gcm'), 16);
  const nonce = await pushHkdf(salt, ikm, pushInfo('Content-Encoding: nonce'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aes, pushConcat(plain, new Uint8Array([2]))));
  const head = new Uint8Array(21);
  head.set(salt, 0);
  new DataView(head.buffer).setUint32(16, PUSH_RS);
  head[20] = asPub.length;
  return pushConcat(head, asPub, sealed);
}

// 送一则推送：回 HTTP 状态；0＝没送出（主机不合格、金钥格式坏、加密失败、连不上、逾时）。不重试、不记日志。
// JWT 依 aud（推送网址的来源）存在 o.jwts 重用：剩超过 1 小时就用旧的，不然重签再存。
export async function pushSend(fetchFn: typeof fetch, t: PushTarget, payload: string, v: PushVapid, o: PushOpts): Promise<number> {
  try {
    if (!t || !pushHostOk(t.endpoint) || !pushKeysOk(t.p256dh, t.auth)) return 0;
    const u = new URL(t.endpoint);
    const aud = u.origin;
    const now = Math.floor(o.nowSec);   // 跟 pushJwt 一样取整：存进 Map 的 exp 与 JWT 里的一致
    const old = o.jwts.get(aud);
    let jwt: string;
    if (old && old.exp - now > PUSH_JWT_REUSE) {
      jwt = old.jwt;
    } else {
      jwt = await pushJwt(v, aud, now);
      o.jwts.set(aud, { jwt, exp: now + PUSH_JWT_LIFE });
    }
    const body = await pushEncrypt(new TextEncoder().encode(payload), t.p256dh, t.auth);
    const res = await fetchFn(u.href, {
      method: 'POST',
      headers: {
        TTL: String(o.ttl),
        Urgency: o.urgency,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        Authorization: `vapid t=${jwt}, k=${v.pub}`,
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(o.timeoutMs),
    });
    // 回应内容用不到：丢掉，免得连线资源留着（丢的时候出错也不管）
    res.body?.cancel().catch(() => {});
    return res.status;
  } catch {
    return 0;
  }
}

// 状态码 → 结果：2xx → ok；404、410 → gone（订阅失效，删掉）；其他（含 0、3xx）→ fail
export function pushResult(status: number): 'ok' | 'gone' | 'fail' {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 404 || status === 410) return 'gone';
  return 'fail';
}

// 声明式推送（Safari 18.4 起）的 JSON：web_push 一定是 8030；title、navigate 必填
export function pushDeclarative(title: string, body: string, navigate: string, tag: string): string {
  return JSON.stringify({ web_push: 8030, notification: { title, body, navigate, lang: 'zh-CN', tag } });
}
