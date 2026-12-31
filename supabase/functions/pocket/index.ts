// Pocket（几个人一起记的预算袋）：App 叫 Pocket 的唯一入口。要用户 token（邮箱登录）。App 送 { action, … }：
//   list                       → 200 { pockets: [pocket…] }
//   rows   { pocket, n, key?, after? } → 200 { pocket, rows, more }（别人的账，新到旧前 n 笔，1–3000）。
//                                       key：只要那一期的（all｜2026-12｜2026-12-24｜next）；after：再加上日期晚过那天的
//   create { id, name, limit, me, mode?, starts?, ends?, color? } → 200 { id }／409 { code: 'many' }（已经建了 20 个）。id 由 App 产生：没收到回应就带同一个再送，不会多一个；
//                                       编号是别人的或用过的 → 503（App 的编号是随机的，碰不到，不另外分）
//   edit   { pocket, name, limit, mode?, starts?, ends?, was?, color? } → 200 { ok: true }／409 { code: 'overlap' }（跟别的一期重叠）／409 { code: 'changed' }（别的地方刚改过）
//          多久重新算 mode：none｜month｜custom｜next（开始新的一期，只有 edit）；custom、next 要有 starts、ends。edit 有 mode 就要有 was＝App 以为现在是什么（none｜month｜最后一期的开始日期）
//          没带这几样（v4.8）→ 送给资料库的跟以前一字不差，多久重新算不会变
//          颜色 color：PK_TONES 其中一个。没带（v5.1 以前）→ 不改
//   delete { pocket }｜revoke { pocket }｜leave { pocket }｜remove { pocket, no }｜rename { pocket, me } → 200 { ok: true }
//   invite { pocket }          → 200 { code, expires_at }
//   join   { code, me }        → 200 { id }／400 { code: 'bad' }／409 { code: 'full' }／409 { code: 'already', id }／429 { code: 'limited' }
//   avatar { pocket, no }      → 200 { v, jpeg }／200 { v: null }（没有照片、不是成员、已经退出：同一句，不分是哪一种）；都不带＝自己的
//   avatar_set { jpeg }        → 200 { v }／429 { code: 'limited' }（一天 20 次）。jpeg＝256×256 JPEG 的 base64，附带的资料在这里拿掉才存；只能换自己的
//   avatar_drop                → 200 { ok: true }
//   split  { pocket, key, mode, w, was } → 200 { ok: true }／409 { code: 'changed' }：分摊怎么分（只有建的人），从 key 那一期起（all｜2026-12｜2026-12-24）
//          mode：even｜own｜off；w＝{ 成员编号: 几成 }：own 合计 100、even 每人 1、off 是 {}。was＝App 看到那一期用的那一列 { from, mode, w }，没有＝null
//   give   { pocket, items }   → 200 { ok: true }／409 { code: 'changed' }：补给了（付的人、收的人都能按），1–100 笔，要就全部成功
//          一笔＝{ id（App 产生，再送一次不会多）, key, from, to, v（仙）, seen（看到这一期这两个人给过的编号）, split（看到那一期用的那一列） }
//   ungive { pocket, ids }     → 200 { ok: true }／409 { code: 'changed' }：改回还没给（只有那两个人）
// 共用：OPTIONS → 204；不是 POST → 405；没 token → 401；动作或参数不对 → 400（一个服务器都不叫）；
//   查身份 gone／unauthorized → 401、失败 → 503；不是邮箱账号 → 403；没有这个 Pocket、不是成员、不是建的人 → 404 { code: 'gone' }（不分是哪一种）；
//   资料库失败或回的样子不对 → 503；服务器少了设定 → 500；整个请求大过 PK_BODY_MAX → 400。
// 谁能看、谁能改、分期怎么算都写在 SQL 里（11-pocket.sql、12-pocket-period.sql、15-pocket-color.sql、17-avatar.sql、20-pocket-split.sql）；这里只负责「是谁」和整理参数。p_user 一律用查到的身份，不看 App 送的。
// 日志只记「哪个动作＋rpc 固定文字」，绝不记名字、金额、备注、邀请码、照片、id、邮箱、token。
import { json, secretKey, rpc, corsHeaders } from '../_shared/http.ts';
import { getUser, bearer } from '../_shared/user.ts';

type PkDeps = { env: (k: string) => string | undefined; fetch: typeof fetch };
type PkReply = (status: number, obj: unknown) => Response;
type PkObj = Record<string, any>;
// args：参数不对回 null；back：rpc 回的东西 → [状态, 内容]，样子不对回 null
type PkAction = { rpc: string; args: (x: PkObj) => PkObj | null; back: (r: any) => [number, unknown] | null };

const PK_RPC_MS = 4000;          // 比 SQL 的 lock_timeout 3 秒长（同 push-sub）
const PK_FAIL_MSG = '暂时无法连接，请稍后再试';
const PK_BAD_MSG = '看不懂这个请求';
const PK_LOGIN_MSG = '请重新登录后再试';
const PK_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PK_CODE_RE = /^[A-HJKMNP-Z2-9]{10}$/;   // 同 11-pocket.sql 的 svc_pocket_join
const PK_KEY_RE = /^(all|next|\d{4}-\d\d(-\d\d)?)$/;   // 同 12-pocket-period.sql 的 pocket_key；很久以前的账也翻得到，所以不限年份
const PK_TONES = ['lemon', 'aqua', 'orange', 'lilac', 'mint', 'sky'];   // 同 15-pocket-color.sql、js/pocket.js 的 TONES
// 看不见的字（零宽字、软连字号、改文字方向的）：名字会显示在别人手机上，先拿掉
const PK_INVISIBLE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const PK_CONTROL = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;
const PK_BODY_MAX = 100_000;     // 最大的照片 81920 个字，其他动作都只有几百个
const PK_JPEG_MAX = 81920;       // 60 KB 的 base64，同 17-avatar.sql
const PK_JPEG_RE = /^\/9j\/[A-Za-z0-9+/]+={0,2}$/;
const PK_GONE: [number, unknown] = [404, { code: 'gone' }];

const pkLog = (step: string, detail: string) => console.error(`[pocket] ${step}: ${detail}`);
const pkIsObj = (x: unknown): x is PkObj => !!x && typeof x === 'object' && !Array.isArray(x);
const pkInt = (x: unknown, max: number): x is number => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= max;
const pkId = (x: unknown): x is string => typeof x === 'string' && PK_UUID_RE.test(x);

// 名字：整理好再查（长度照码点数，跟 Postgres 的 char_length 一样）；不合格回 null
function pkName(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(PK_INVISIBLE, '').replace(/\p{Zs}+/gu, ' ').trim();
  const len = [...s].length;
  return len >= 1 && len <= max && !PK_CONTROL.test(s) ? s : null;
}
const pkPocketName = (raw: unknown) => pkName(raw, 20);
// 自己的名字给别人看：不能有 @，免得把邮箱填上去
const pkMe = (raw: unknown) => { const s = pkName(raw, 12); return s === null || s.includes('@') ? null : s; };
const pkCode = (raw: string) => raw.toUpperCase().replace(/[\s\p{Pd}]/gu, '');

// 真的有那一天
const pkDay = (x: unknown): x is string => {
  if (typeof x !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(x)) return false;
  const t = Date.parse(`${x}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === x;
};
// 2000–2099 年（同 12 的表）
const pkDate = (x: unknown): x is string => pkDay(x) && x.startsWith('20');
// 多久重新算：什么都没带 → {}；不对 → null
function pkPeriod(x: PkObj, modes: string[]): PkObj | null {
  const none = x.starts === undefined && x.ends === undefined;
  if (x.mode === undefined) return none && x.was === undefined ? {} : null;
  if (!modes.includes(x.mode)) return null;
  if (x.mode === 'none' || x.mode === 'month') return none ? { p_mode: x.mode } : null;
  return pkDate(x.starts) && pkDate(x.ends) && x.starts <= x.ends ? { p_mode: x.mode, p_starts: x.starts, p_ends: x.ends } : null;
}

// 颜色：没带 → {}；不认得 → null
const pkColor = (x: PkObj): PkObj | null => (x.color === undefined ? {} : PK_TONES.includes(x.color) ? { p_color: x.color } : null);

// 头像：只收 256×256 的 JPEG，一段一段走。认得的段落才留；拍照地点、时间、备注都在 APPn、COM 里，丢掉；结尾后面多出来的也丢掉。
// 不合格回 null。只看段落，不解开画面：画面坏掉的话别人手机上照旧显示字
function pkJpeg(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > PK_JPEG_MAX || raw.length % 4 !== 0 || !PK_JPEG_RE.test(raw)) return null;
  const b = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
  let out = '\xff\xd8';
  const keep = (from: number, to: number) => { for (let k = from; k < to; k += 1) out += String.fromCharCode(b[k]); };
  let sized = false;
  let drawn = false;
  let i = 2;
  for (;;) {
    if (b[i] !== 0xff) return null;
    while (b[i + 1] === 0xff) i += 1;                     // 段落前面可以有好几个 FF
    const m = b[i + 1];
    if (m === 0xd9) return drawn ? btoa(`${out}\xff\xd9`) : null;
    const len = b[i + 2] * 256 + b[i + 3];
    const end = i + 2 + len;
    if (!(len >= 2) || end > b.length) return null;
    if (m >= 0xc0 && m <= 0xc2) {                         // 尺寸：一般、扩充、渐进式；8 位元；黑白或三色
      const n = b[i + 9];
      if (sized || len < 8 || b[i + 4] !== 8 || b[i + 5] * 256 + b[i + 6] !== 256 || b[i + 7] * 256 + b[i + 8] !== 256 || (n !== 1 && n !== 3)) return null;
      sized = true;
      keep(i, end);
    } else if (m === 0xda) {                              // 画面：走到下一个段落；FF 00、分段记号（D0–D7）、连着的 FF 都不是段落
      if (!sized) return null;
      let j = end;
      while (j < b.length && !(b[j] === 0xff && b[j + 1] !== 0 && b[j + 1] !== 0xff && !(b[j + 1] >= 0xd0 && b[j + 1] <= 0xd7))) j += 1;
      keep(i, j);
      drawn = true;
      i = j;
      continue;
    } else if (m === 0xdb || m === 0xc4 || m === 0xdd) keep(i, end); // 量化表、霍夫曼表、分段间隔
    else if (!((m >= 0xe0 && m <= 0xef) || m === 0xfe)) return null;
    i = end;
  }
}

// 分摊
const pkPeriodKey = (x: unknown): x is string => x === 'all' || (typeof x === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(x)) || pkDate(x);
const pkW = (w: unknown): w is PkObj => pkIsObj(w) && Object.keys(w).length <= 100
  && Object.entries(w).every(([no, n]) => /^[1-9]\d{0,8}$/.test(no) && Number.isInteger(n) && n >= 0 && n <= 100);
// App 看到那一期用的那一列：没有 → null；不对 → undefined
const pkRow = (r: any) => (r === null ? null
  : pkIsObj(r) && (r.from === null || pkDay(r.from)) && (r.mode === 'even' || r.mode === 'own') && pkW(r.w) ? { from: r.from, mode: r.mode, w: r.w } : undefined);
const pkIds = (x: unknown): x is string[] => Array.isArray(x) && x.every(pkId) && new Set(x).size === x.length;
const pkNo = (x: unknown): x is number => pkInt(x, 2147483647);
function pkGive(i: any): PkObj | null {
  const split = pkIsObj(i) ? pkRow(i.split) : undefined;
  return split !== undefined && pkId(i.id) && pkPeriodKey(i.key) && pkNo(i.from) && pkNo(i.to) && i.from !== i.to && pkInt(i.v, 9999999999) && pkIds(i.seen)
    ? { id: i.id, key: i.key, from: i.from, to: i.to, v: i.v, seen: i.seen, split } : null;
}

const pkOnlyPocket = (x: PkObj) => (pkId(x.pocket) ? { p_pocket: x.pocket } : null);
const pkDone = (r: unknown): [number, unknown] | null => (r === true ? [200, { ok: true }] : r === false ? PK_GONE : null);
const pkChanged = (r: unknown): [number, unknown] | null => (r === 'changed' ? [409, { code: r }] : pkDone(r));

const PK_ACTIONS = new Map<string, PkAction>([
  ['list', {
    rpc: 'svc_pocket_list',
    args: () => ({}),
    back: (r) => (Array.isArray(r) ? [200, { pockets: r }] : null),
  }],
  ['rows', {
    rpc: 'svc_pocket_rows',
    args: (x) => {
      if (!pkId(x.pocket) || !pkInt(x.n, 3000)) return null;
      const args = { p_pocket: x.pocket, p_n: x.n };
      if (x.key === undefined) return x.after === undefined ? args : null;
      if (typeof x.key !== 'string' || !PK_KEY_RE.test(x.key)) return null;
      if (x.after === undefined) return { ...args, p_key: x.key };
      return pkDate(x.after) ? { ...args, p_key: x.key, p_after: x.after } : null;
    },
    back: (r) => (r === null ? PK_GONE : pkIsObj(r) && pkIsObj(r.pocket) && Array.isArray(r.rows) && typeof r.more === 'boolean'
      ? [200, { pocket: r.pocket, rows: r.rows, more: r.more }] : null),
  }],
  ['create', {
    rpc: 'svc_pocket_create',
    args: (x) => {
      const name = pkPocketName(x.name);
      const me = pkMe(x.me);
      const period = x.was === undefined ? pkPeriod(x, ['none', 'month', 'custom']) : null;
      const color = pkColor(x);
      return pkId(x.id) && name && me && period && color && pkInt(x.limit, 9999999999) ? { p_id: x.id, p_name: name, p_limit: x.limit, p_me: me, ...period, ...color } : null;
    },
    back: (r) => (r === null ? [409, { code: 'many' }] : pkId(r) ? [200, { id: r }] : null),
  }],
  ['edit', {
    rpc: 'svc_pocket_edit',
    args: (x) => {
      const name = pkPocketName(x.name);
      const period = pkPeriod(x, ['none', 'month', 'custom', 'next']);
      const color = pkColor(x);
      if (!pkId(x.pocket) || !name || !period || !color || !pkInt(x.limit, 9999999999)) return null;
      const args = { p_pocket: x.pocket, p_name: name, p_limit: x.limit, ...color };
      if (x.mode === undefined) return args;
      return x.was === 'none' || x.was === 'month' || pkDate(x.was) ? { ...args, ...period, p_was: x.was } : null;
    },
    back: (r) => (r === 'overlap' ? [409, { code: r }] : pkChanged(r)),
  }],
  ['delete', { rpc: 'svc_pocket_delete', args: pkOnlyPocket, back: pkDone }],
  ['invite', {
    rpc: 'svc_pocket_invite_new',
    args: pkOnlyPocket,
    back: (r) => (r === null ? PK_GONE : pkIsObj(r) && typeof r.code === 'string' && typeof r.expires_at === 'string'
      ? [200, { code: r.code, expires_at: r.expires_at }] : null),
  }],
  ['revoke', { rpc: 'svc_pocket_invite_revoke', args: pkOnlyPocket, back: pkDone }],
  ['join', {
    rpc: 'svc_pocket_join',
    args: (x) => {
      const me = pkMe(x.me);
      return me && typeof x.code === 'string' ? { p_code: pkCode(x.code), p_me: me } : null;
    },
    back: (r) => {
      if (!pkIsObj(r)) return null;
      if (r.r === 'ok' && pkId(r.id)) return [200, { id: r.id }];
      if (r.r === 'already' && pkId(r.id)) return [409, { code: 'already', id: r.id }];
      if (r.r === 'bad') return [400, { code: 'bad' }];
      if (r.r === 'full') return [409, { code: 'full' }];
      if (r.r === 'limited') return [429, { code: 'limited' }];
      return null;
    },
  }],
  ['leave', { rpc: 'svc_pocket_leave', args: pkOnlyPocket, back: pkDone }],
  ['remove', {
    rpc: 'svc_pocket_remove',
    args: (x) => (pkId(x.pocket) && pkInt(x.no, 2147483647) ? { p_pocket: x.pocket, p_no: x.no } : null),
    back: pkDone,
  }],
  ['rename', {
    rpc: 'svc_pocket_rename_me',
    args: (x) => {
      const me = pkMe(x.me);
      return pkId(x.pocket) && me ? { p_pocket: x.pocket, p_me: me } : null;
    },
    back: pkDone,
  }],
  ['avatar', {
    rpc: 'svc_avatar_get',
    args: (x) => (x.pocket === undefined && x.no === undefined ? {} : pkId(x.pocket) && pkInt(x.no, 2147483647) ? { p_pocket: x.pocket, p_no: x.no } : null),
    back: (r) => (!pkIsObj(r) ? null : r.v === null ? [200, { v: null }] : pkId(r.v) && typeof r.jpeg === 'string' ? [200, { v: r.v, jpeg: r.jpeg }] : null),
  }],
  ['avatar_set', {
    rpc: 'svc_avatar_set',
    args: (x) => { const jpeg = pkJpeg(x.jpeg); return jpeg && { p_jpeg: jpeg }; },
    back: (r) => {
      if (!pkIsObj(r)) return null;
      if (r.r === 'ok' && pkId(r.v)) return [200, { v: r.v }];
      if (r.r === 'limited') return [429, { code: 'limited' }];
      return r.r === 'bad' ? [400, { error: PK_BAD_MSG }] : null;
    },
  }],
  ['avatar_drop', { rpc: 'svc_avatar_set', args: () => ({ p_jpeg: null }), back: (r) => (pkIsObj(r) && r.r === 'ok' ? [200, { ok: true }] : null) }],
  ['split', {
    rpc: 'svc_pocket_split',
    args: (x) => {
      const was = pkRow(x.was);
      if (!pkId(x.pocket) || !pkPeriodKey(x.key) || was === undefined || !pkW(x.w)) return null;
      const ns: number[] = Object.values(x.w);
      const fits = x.mode === 'own' ? ns.reduce((a, b) => a + b, 0) === 100 : x.mode === 'even' ? ns.length > 0 && ns.every((n) => n === 1) : x.mode === 'off' && ns.length === 0;
      return fits ? { p_pocket: x.pocket, p_key: x.key, p_mode: x.mode, p_w: x.w, p_was: was } : null;
    },
    back: pkChanged,
  }],
  ['give', {
    rpc: 'svc_pocket_give',
    args: (x) => {
      if (!pkId(x.pocket) || !Array.isArray(x.items) || x.items.length < 1 || x.items.length > 100) return null;
      const items = x.items.map(pkGive);
      if (!items.every((i): i is PkObj => i !== null)) return null;
      // 同一期同一对人只能有一笔：不然一次就记了两次
      const once = (of: (i: PkObj) => string) => new Set(items.map((i) => of(i as PkObj))).size === items.length;
      return once((i) => i.id) && once((i) => [i.key, Math.min(i.from, i.to), Math.max(i.from, i.to)].join()) ? { p_pocket: x.pocket, p_items: items } : null;
    },
    back: pkChanged,
  }],
  ['ungive', {
    rpc: 'svc_pocket_ungive',
    args: (x) => (pkId(x.pocket) && pkIds(x.ids) && x.ids.length >= 1 && x.ids.length <= 100 ? { p_pocket: x.pocket, p_ids: x.ids } : null),
    back: pkChanged,
  }],
]);

export async function pkHandle(req: Request, deps: PkDeps): Promise<Response> {
  const cors = { ...corsHeaders(req.headers.get('Origin')), 'Cache-Control': 'no-store' };
  const reply: PkReply = (status, obj) => json(status, obj, cors);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: '只接受 POST' });

  const token = bearer(req);
  if (!token) return reply(401, { error: PK_LOGIN_MSG });

  let input: unknown = null;
  if (!(Number(req.headers.get('Content-Length')) > PK_BODY_MAX)) { // 没说多大：读完再看
    try {
      const text = await req.text();
      if (text.length <= PK_BODY_MAX) input = JSON.parse(text);
    } catch { /* 不是 JSON：当看不懂 */ }
  }
  const name = pkIsObj(input) && typeof input.action === 'string' ? input.action : '';
  const action = PK_ACTIONS.get(name);
  const args = action ? action.args(input as PkObj) : null;
  if (!action || !args) return reply(400, { error: PK_BAD_MSG });
  // 样子就不对的邀请码：直接说不对，不叫服务器（不算一次）
  if (name === 'join' && !PK_CODE_RE.test(args.p_code)) return reply(400, { code: 'bad' });

  let base: string;
  let key: string;
  try {
    base = deps.env('SUPABASE_URL') ?? '';
    key = secretKey(deps.env);
    if (!base) throw new Error('缺设定');
  } catch {
    pkLog('设定', '缺 SUPABASE_URL 或 secret key');
    return reply(500, { error: PK_FAIL_MSG });
  }

  const user = await getUser(deps.fetch, base, key, token);
  if (user === 'gone' || user === 'unauthorized') return reply(401, { error: PK_LOGIN_MSG });
  if (user === 'error') {
    pkLog('查身份', '失败');
    return reply(503, { error: PK_FAIL_MSG });
  }
  if (user.kind !== 'email') return reply(403, { error: '没有权限' });

  try {
    const out = action.back(await rpc(deps.fetch, base, key, action.rpc, { ...args, p_user: user.id }, PK_RPC_MS, { emptyOk: false }));
    if (!out) throw new Error(`rpc ${action.rpc} 失败：回传格式不对`);
    return reply(out[0], out[1]);
  } catch (e) {
    // rpc 抛的讯息是自己写的固定文字（函数名＋状态码）；其他错误一律只记「失败」
    pkLog(name, e instanceof Error && e.message.startsWith('rpc ') ? e.message : '失败');
    return reply(503, { error: PK_FAIL_MSG });
  }
}

function pkRealDeps(): PkDeps {
  const D = (globalThis as any).Deno;
  return { env: (k) => D.env.get(k), fetch: (input: any, init?: any) => fetch(input, init) };
}

if ((globalThis as any).Deno) (globalThis as any).Deno.serve((req: Request) => pkHandle(req, pkRealDeps()));
