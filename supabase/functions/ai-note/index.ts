// AI 记账（v5.0）：App 自己认不出分类时才叫。要用户 token（邮箱登录）。App 送 { text, cats: [{ id, name, kind }] }：
//   → 200 { category_id, kind }｜200 { category_id: null }（AI 也认不出、说不是记账、不是 RM）
//   → 429 { code: 'user' }（自己的次数用完）｜429 { code: 'site' }（全部人的用完）
//   → 没 token、登录过期 401；内容不对 400（一个服务器都不叫）；不是邮箱账号 403；不是 POST 405；少了设定 500；其他失败 503
// 只回分类和收支：账 App 已经存好了，金额和日期以 App 认的为准。次数跟 Telegram bot 合起来算（来源代号 app）。
// 句子不存。日志只有步骤和状态码，绝不记句子、分类名、id、邮箱、token。
import { json, secretKey, rpc, corsHeaders } from '../_shared/http.ts';
import { getUser, bearer } from '../_shared/user.ts';
import { aiKeyOk, aiBuildRequest, aiExtract } from '../_shared/ai-extract.ts';
import { botCheckExtraction, botToday } from '../_shared/bot-extract.ts';

type NoteDeps = { env: (k: string) => string | undefined; fetch: typeof fetch; now?: () => number };
type NoteCat = { id: string; name: string; kind: 'expense' | 'income' };

// 每人、全部人 24 小时的次数：同 telegram-bot 的 TB_AI_USER_MAX、TB_AI_SITE_MAX（测试比对）
const NOTE_USER_MAX = 30;
const NOTE_SITE_MAX = 200;
const NOTE_RPC_MS = 4000;     // 比 SQL 的 lock_timeout 3 秒长
const NOTE_AI_MS = 8000;      // 最坏合起来约 15 秒（查登录 3＋扣次数 4＋AI 8）；App 等 16 秒
const NOTE_FAIL_MSG = '暂时无法连接，请稍后再试';
const NOTE_LOGIN_MSG = '请重新登录后再试';

const noteLog = (step: string, detail: string) => console.error(`[ai-note] ${step}: ${detail}`);
// rpc 抛的讯息是自己写的固定文字（函数名＋状态码）；其他错误一律只记「失败」
const noteErr = (e: unknown) => (e instanceof Error && e.message.startsWith('rpc ') ? e.message : '失败');
const noteStr = (x: unknown, max: number): x is string => typeof x === 'string' && x.trim() !== '' && [...x].length <= max;

// 内容不对回 null（多带的栏位不会送给 AI：aiBuildRequest 只挑 id、name、kind）
function noteInput(raw: any): { text: string; cats: NoteCat[] } | null {
  const text = raw?.text;
  const cats = raw?.cats;
  if (!noteStr(text, 200) || !/[0-9]/.test(text)) return null;
  if (!Array.isArray(cats) || cats.length < 1 || cats.length > 100) return null;
  if (!cats.every((c) => noteStr(c?.id, 64) && noteStr(c.name, 30) && (c.kind === 'expense' || c.kind === 'income'))) return null;
  return { text, cats };
}

export async function noteHandle(req: Request, deps: NoteDeps): Promise<Response> {
  const cors = { ...corsHeaders(req.headers.get('Origin')), 'Cache-Control': 'no-store' };
  const reply = (status: number, obj: unknown) => json(status, obj, cors);
  const fail = () => reply(503, { error: NOTE_FAIL_MSG });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: '只接受 POST' });

  const token = bearer(req);
  if (!token) return reply(401, { error: NOTE_LOGIN_MSG });
  let raw: unknown;
  try { raw = await req.json(); } catch { raw = null; }
  const input = noteInput(raw);
  if (!input) return reply(400, { error: '看不懂这个请求' });

  let base: string;
  let key: string;
  try {
    base = deps.env('SUPABASE_URL') ?? '';
    key = secretKey(deps.env);
    if (!base) throw new Error('缺设定');
  } catch {
    noteLog('设定', '缺 SUPABASE_URL 或 secret key');
    return reply(500, { error: NOTE_FAIL_MSG });
  }
  const aiKey = deps.env('ANTHROPIC_API_KEY');
  if (!aiKeyOk(aiKey)) {
    noteLog('设定', 'AI key 不合格');
    return fail();
  }

  const user = await getUser(deps.fetch, base, key, token);
  if (user === 'gone' || user === 'unauthorized') return reply(401, { error: NOTE_LOGIN_MSG });
  if (user === 'error') {
    noteLog('查身份', '失败');
    return fail();
  }
  if (user.kind !== 'email') return reply(403, { error: '没有权限' });

  // 先扣次数再叫 AI
  let held: any;
  try {
    held = await rpc(deps.fetch, base, key, 'svc_auto_ai_reserve', {
      p_user: user.id, p_src: 'app', p_src_max: NOTE_USER_MAX, p_user_max: NOTE_USER_MAX, p_site_max: NOTE_SITE_MAX,
    }, NOTE_RPC_MS, { emptyOk: false });
  } catch (e) {
    noteLog('扣次数', noteErr(e));
    return fail();
  }
  if (held?.ok !== true) {
    if (held?.why === 'src' || held?.why === 'user') return reply(429, { code: 'user' });
    if (held?.why === 'site') return reply(429, { code: 'site' });
    noteLog('扣次数', '回传格式不对');
    return fail();
  }

  const today = botToday(Math.floor((deps.now ?? Date.now)() / 1000));
  const ai = await aiExtract(deps.fetch, aiKey, aiBuildRequest({ today, cats: input.cats, text: input.text }), NOTE_AI_MS);
  if (!ai.ok) {
    noteLog('AI', ai.why === 'http' ? `HTTP ${ai.status}${ai.errType ? ` ${ai.errType}` : ''}` : ai.why);
    if (ai.why === 'http') { // 没算钱才退次数；逾时、拒答可能已经算了（同 bot）
      try {
        await rpc(deps.fetch, base, key, 'svc_auto_ai_refund', { p_user: user.id, p_use_id: held.use_id, p_bot_use_id: held.bot_use_id }, NOTE_RPC_MS);
      } catch (e) {
        noteLog('退次数', noteErr(e));
      }
    }
    return ai.why === 'format' || ai.why === 'max_tokens' ? reply(200, { category_id: null }) : fail();
  }
  // 用量只有两个数字（aiExtract 已确认）
  if (ai.usage) console.log(`[ai-note] AI 用量: 输入 ${ai.usage.input_tokens} 输出 ${ai.usage.output_tokens}`);

  // 跟 bot 同一套核对；分类一定要是 AI 自己从清单挑的（botCheckExtraction 找不到会换成「其他」，这里要分得出来）
  const check = botCheckExtraction(ai.data, { source: 'text', text: input.text, caption: '', today, cats: input.cats });
  const cat = 'fail' in check ? undefined : input.cats.find((c) => c.id === (ai.data as { category_id?: unknown }).category_id);
  return reply(200, cat ? { category_id: cat.id, kind: cat.kind } : { category_id: null });
}

function noteRealDeps(): NoteDeps {
  const D = (globalThis as any).Deno;
  return { env: (k) => D.env.get(k), fetch: (input: any, init?: any) => fetch(input, init) };
}

if ((globalThis as any).Deno) (globalThis as any).Deno.serve((req: Request) => noteHandle(req, noteRealDeps()));
