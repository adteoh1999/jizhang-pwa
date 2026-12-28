// TNG 自动记账密钥管理（Task 5）：要用户 token（邮箱登录）。App 送 { action, src?, on? }。
//   status       ：没钥匙 → { state: 'off', can }；有钥匙 → { state, can, keep, ...svc_auto_key_status 回传原样 }
//                  can＝在名单上（或全部开放）、keep＝留原文开着；名单查不到就没有这两栏，其他照旧（资料库还没跑 18 也一样）
//   create／reset：产生新密钥，只回这一次 { key }；资料库只存 sha256。站主，或名单上的人（18-auto-friends.sql）
//   pause／resume：暂停／继续；revoke：作废钥匙（连 AI 同意、样本一起删）
//   ai-consent   ：{ src: 'tng', on: boolean } 同意／取消把认不出的通知交给 AI；没钥匙 → 409 none
//   keep         ：{ on: boolean } 留原文帮忙认字；关＝他留的原文马上删；没钥匙 → 409 none
// 限频只在 SQL：create／reset 24 小时 5 次（'limited' → 429）；其他动作不限。
// 日志只记「哪一步＋状态码／rpc 固定文字」，绝不记密钥、hash、token、邮箱、user id。
import { json, secretKey, rpc, corsHeaders } from '../_shared/http.ts';
import { getUser, bearer } from '../_shared/user.ts';
import { autoKeyNew, autoKeyHash } from '../_shared/auto-util.ts';

type AkDeps = {
  env: (k: string) => string | undefined;
  fetch: typeof fetch;
  rand?: (n: number) => Uint8Array;   // 只给测试注入；预设 crypto.getRandomValues
};
type AkReply = (status: number, obj: unknown) => Response;

const AK_RPC_MS = 4000;          // svc_auto_*：比 SQL 的 lock_timeout 3 秒长
const AK_OWNER_MS = 3000;        // svc_is_owner、svc_auto_extra（合计 查身份 3＋站主 3＋名单 3＋写入 4 = 13 秒 < 前端 15 秒）
const AK_FAIL_MSG = '暂时无法连接，请稍后再试';
const AK_ACTIONS = ['status', 'create', 'reset', 'pause', 'resume', 'revoke', 'ai-consent', 'keep'];
const AK_SRCS = ['tng'];         // 这次只认 TNG（以后 Apple Pay 共用同一把钥匙、另外同意 AI）
const AK_SET_REPLY: Record<string, [number, Record<string, string>]> = {
  exists: [409, { code: 'exists' }],
  none: [409, { code: 'none' }],
  limited: [429, { error: '密钥产生太多次了，明天这个时候再试。' }],   // 用户 2026-12-02 定稿；App 的 LIMIT_MESSAGES 同一句
};

const akLogFail = (step: string, detail: string) => console.error(`[auto-key] ${step}: ${detail}`);
// rpc 抛的讯息是自己写的固定文字（函数名＋状态码）；其他错误一律只记「失败」
const akErrText = (e: unknown) => (e instanceof Error && e.message.startsWith('rpc ') ? e.message : '失败');

export async function handleAutoKey(req: Request, deps: AkDeps): Promise<Response> {
  const cors = { ...corsHeaders(req.headers.get('Origin')), 'Cache-Control': 'no-store' };
  const reply: AkReply = (status, obj) => json(status, obj, cors);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    return await akFlow(req, deps, reply);
  } catch {
    akLogFail('意外错误', '失败');
    return reply(500, { error: AK_FAIL_MSG });
  }
}

async function akFlow(req: Request, deps: AkDeps, reply: AkReply): Promise<Response> {
  if (req.method !== 'POST') return reply(405, { error: '只接受 POST' });

  const token = bearer(req);
  if (!token) return reply(401, { error: '请重新登录后再试' });

  let input: any;
  try { input = await req.json(); } catch { input = null; }
  const ok = input && typeof input === 'object' && !Array.isArray(input);
  const action = ok && typeof input.action === 'string' ? input.action : '';
  if (!AK_ACTIONS.includes(action)) return reply(400, { error: '看不懂这个请求' });
  if (action === 'ai-consent' && (!AK_SRCS.includes(input.src) || typeof input.on !== 'boolean')) {
    return reply(400, { error: '看不懂这个请求' });
  }
  if (action === 'keep' && typeof input.on !== 'boolean') return reply(400, { error: '看不懂这个请求' });

  let base: string;
  let key: string;
  try {
    base = deps.env('SUPABASE_URL') ?? '';
    key = secretKey(deps.env);
    if (!base) throw new Error('缺设定');
  } catch {
    akLogFail('设定', '缺 SUPABASE_URL 或 secret key');
    return reply(500, { error: AK_FAIL_MSG });
  }

  const user = await getUser(deps.fetch, base, key, token);
  if (user === 'gone' || user === 'unauthorized') return reply(401, { error: '请重新登录后再试' });
  if (user === 'error') {
    akLogFail('查身份', '失败');
    return reply(503, { error: AK_FAIL_MSG });
  }
  if (user.kind !== 'email') return reply(403, { error: '没有权限' });

  // 回传 null 的函数（status 没钥匙）PostgREST 会送 "null"；空内容一律当异常（emptyOk false）
  const call = (name: string, args: unknown, ms = AK_RPC_MS) => rpc(deps.fetch, base, key, name, args, ms, { emptyOk: false });
  const callBool = async (name: string, args: unknown): Promise<boolean> => {
    const r = await call(name, args);
    if (typeof r !== 'boolean') throw new Error(`rpc ${name} 失败：回传格式不对`);
    return r;
  };
  const extra = async (): Promise<{ can: boolean; keep: boolean }> => {
    const r: any = await call('svc_auto_extra', { p_user: user.id }, AK_OWNER_MS);
    if (typeof r?.can !== 'boolean' || typeof r.keep !== 'boolean') throw new Error('rpc svc_auto_extra 失败：回传格式不对');
    return { can: r.can, keep: r.keep };
  };
  const fail = (step: string, e: unknown) => {
    akLogFail(step, akErrText(e));
    return reply(503, { error: AK_FAIL_MSG });
  };

  switch (action) {
    case 'status': {
      // 名单出错不挡 status：少那两栏，App 当成旧服务器
      const more = extra().catch((e) => { akLogFail('查名单', akErrText(e)); return null; });
      let s: any;
      try {
        s = await call('svc_auto_key_status', { p_user: user.id });
        if (s !== null && (typeof s !== 'object' || Array.isArray(s) || typeof s.tg !== 'boolean')) {
          throw new Error('rpc svc_auto_key_status 失败：回传格式不对');
        }
      } catch (e) {
        return fail('status', e);
      }
      const x = await more;
      if (s === null) return reply(200, { state: 'off', ...(x && { can: x.can }) });
      return reply(200, { ...s, ...x, state: akState(s) });
    }

    case 'create':
    case 'reset': {
      let owner: boolean;
      try {
        owner = (await call('svc_is_owner', { p_email: user.email }, AK_OWNER_MS)) === true;
      } catch (e) {
        return fail('查站主', e);
      }
      if (!owner) {
        try {
          if (!(await extra()).can) return reply(403, { error: '没有权限' });
        } catch (e) {
          return fail('查名单', e);
        }
      }
      const newKey = autoKeyNew(deps.rand);
      const hash = await autoKeyHash(newKey);
      let result: unknown;
      try {
        result = await call('svc_auto_key_set', { p_user: user.id, p_key_hash: hash, p_keep_samples: owner, p_mode: action });
      } catch (e) {
        return fail(action, e);
      }
      if (result === (action === 'create' ? 'created' : 'replaced')) return reply(200, { key: newKey });
      if (typeof result === 'string' && Object.hasOwn(AK_SET_REPLY, result)) {
        const [status, body] = AK_SET_REPLY[result];
        return reply(status, body);
      }
      akLogFail(action, '回传格式不对');
      return reply(503, { error: AK_FAIL_MSG });
    }

    case 'pause':
    case 'resume': {
      try {
        await callBool('svc_auto_key_pause', { p_user: user.id, p_pause: action === 'pause' });
      } catch (e) {
        return fail(action, e);
      }
      return reply(200, { ok: true });
    }

    case 'revoke': {
      try {
        await callBool('svc_auto_key_revoke', { p_user: user.id });
      } catch (e) {
        return fail('revoke', e);
      }
      return reply(200, { ok: true });
    }

    case 'ai-consent': {
      let had: boolean;
      try {
        had = await callBool('svc_auto_ai_consent', { p_user: user.id, p_src: input.src, p_on: input.on });
      } catch (e) {
        return fail('ai-consent', e);
      }
      return had ? reply(200, { ok: true }) : reply(409, { code: 'none' });
    }

    case 'keep': {
      let had: boolean;
      try {
        had = await callBool('svc_auto_keep', { p_user: user.id, p_on: input.on });
      } catch (e) {
        return fail('keep', e);
      }
      return had ? reply(200, { ok: true }) : reply(409, { code: 'none' });
    }
  }
  return reply(400, { error: '看不懂这个请求' });
}

// 状态页的 state（顺序要紧）：没连 Telegram → tg；暂停（user／tg_blocked）→ paused；没测过也没收过认得的通知 → setup；
// 测过但还没收到认得的通知 → waiting；其他 → on（整体审核 I-2：没测过、但已经收过认得的通知，也直接 on，
// 第一次接通就看得到今天的数字与原因，不会一直停在「设定中」）
function akState(s: { tg: boolean; paused?: unknown; tested_at?: unknown; seen_at?: unknown }): string {
  if (s.tg === false) return 'tg';
  if (s.paused != null && s.paused !== '') return 'paused';
  if (!s.tested_at && !s.seen_at) return 'setup';
  if (!s.seen_at) return 'waiting';
  return 'on';
}

function akRealDeps(): AkDeps {
  const D = (globalThis as any).Deno;
  return { env: (k) => D.env.get(k), fetch: (input: any, init?: any) => fetch(input, init) };
}

if ((globalThis as any).Deno) (globalThis as any).Deno.serve((req: Request) => handleAutoKey(req, akRealDeps()));
