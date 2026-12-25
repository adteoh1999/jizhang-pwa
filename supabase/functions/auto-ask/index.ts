// 付款通知（v5.1）：App 里看还没按的自动记账问句、按「要记」「不用」「撤销」。要用户 token（邮箱登录）。App 送 { action, … }：
//   list → 200 { asks: [{ id, ask, src, reason, kind, amount_minor, category_id, occurred_on, note, created_at, similar }] }
//   answer { id, ask, yes, again? } → 200 { state, tx }。ask：他看到的那一种（add 要记吗｜undo 要撤销吗）；again：按过不用、又按「还是要记」
//     state：yes 照做了（add 记了、undo 撤销了）｜no 按的是不用｜gone 太久、没有这个问句、那笔不见了｜open 没按成；tx：那笔账或 null
//     App 拿「我按的」跟 state 比，不一样＝另一边（Telegram）先按了。
// 写账、撤销都在资料库的一个函数里做，用问句的编号当那笔账的编号（14-auto-push.sql），这里不写账，所以不会两笔。
// 回应 App 之后才去改 Telegram 那则讯息；改不到也只是那则停在没按过的样子（再按不会多一笔）。
// 共用（照 pocket）：OPTIONS → 204；不是 POST → 405；没 token、登录过期 → 401；看不懂 → 400；不是邮箱账号 → 403；
//   查身份、资料库失败或回的样子不对 → 503；服务器少了设定 → 500。p_user 一律用查到的身份，不看 App 送的。
// 日志只记「哪一步＋固定文字、状态码」，绝不记店名、金额、编号、邮箱、token。
import { json, secretKey, rpc, corsHeaders } from '../_shared/http.ts';
import { getUser, bearer } from '../_shared/user.ts';
import { tgBotTokenOk, tgBotCallResult } from '../_shared/telegram.ts';
import { botRecordedText, botUndoneText, botRecordedKeyboard, BOT_SKIPPED, BOT_KEEP, BOT_ANS_DELETED } from '../_shared/bot-reply.ts';
import { botMergeCategories } from '../_shared/bot-categories.ts';
import { botToday } from '../_shared/bot-extract.ts';

type AaDeps = {
  env: (k: string) => string | undefined;
  fetch: typeof fetch;
  nowSec?: () => number;
  waitUntil?: (p: Promise<unknown>) => void;
  sleep?: (ms: number) => Promise<void>;
};
type AaTx = { id: string; kind: string; amount_minor: number; category_id: string; occurred_on: string; note: string; deleted: boolean };
type AaCall = (name: string, args: unknown, ms?: number) => Promise<unknown>;

const AA_RPC_MS = 4000;          // 比 SQL 的 lock_timeout 3 秒长（同 pocket）
const AA_READ_MS = 2000;         // 读分类（同 telegram-bot）
const AA_SEND_MS = 5000;
const AA_TRIES = 3;              // 改讯息暂时失败最多试几次（同 auto-notify）
const AA_FAIL_MSG = '暂时无法连接，请稍后再试';
const AA_BAD_MSG = '看不懂这个请求';
const AA_LOGIN_MSG = '请重新登录后再试';
const AA_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const aaLog = (step: string, detail: string) => console.error(`[auto-ask] ${step}: ${detail}`);
// rpc 抛的讯息是自己写的固定文字（函数名＋状态码）；其他错误一律只记「失败」
const aaErr = (e: unknown) => (e instanceof Error && e.message.startsWith('rpc ') ? e.message : '失败');
const aaIsObj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const aaTxOk = (t: unknown): t is AaTx => aaIsObj(t) && typeof t.id === 'string' && (t.kind === 'expense' || t.kind === 'income')
  && Number.isSafeInteger(t.amount_minor) && typeof t.category_id === 'string' && typeof t.occurred_on === 'string'
  && typeof t.note === 'string' && typeof t.deleted === 'boolean';

export async function aaHandle(req: Request, deps: AaDeps): Promise<Response> {
  const cors = { ...corsHeaders(req.headers.get('Origin')), 'Cache-Control': 'no-store' };
  const reply = (status: number, obj: unknown) => json(status, obj, cors);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: '只接受 POST' });

  const token = bearer(req);
  if (!token) return reply(401, { error: AA_LOGIN_MSG });

  let input: unknown;
  try { input = await req.json(); } catch { input = null; }
  const list = aaIsObj(input) && input.action === 'list';
  const answer = aaIsObj(input) && input.action === 'answer' && typeof input.id === 'string' && AA_UUID_RE.test(input.id)
    && (input.ask === 'add' || input.ask === 'undo') && typeof input.yes === 'boolean' && (input.again === undefined || input.again === false || (input.again === true && input.ask === 'add' && input.yes))
    ? { id: input.id as string, ask: input.ask as string, yes: input.yes as boolean, again: input.again === true } : null;
  if (!list && !answer) return reply(400, { error: AA_BAD_MSG });

  let base: string;
  let key: string;
  try {
    base = deps.env('SUPABASE_URL') ?? '';
    key = secretKey(deps.env);
    if (!base) throw new Error('缺设定');
  } catch {
    aaLog('设定', '缺 SUPABASE_URL 或 secret key');
    return reply(500, { error: AA_FAIL_MSG });
  }

  const user = await getUser(deps.fetch, base, key, token);
  if (user === 'gone' || user === 'unauthorized') return reply(401, { error: AA_LOGIN_MSG });
  if (user === 'error') {
    aaLog('查身份', '失败');
    return reply(503, { error: AA_FAIL_MSG });
  }
  if (user.kind !== 'email') return reply(403, { error: '没有权限' });

  const call: AaCall = (name, args, ms = AA_RPC_MS) => rpc(deps.fetch, base, key, name, args, ms, { emptyOk: false });
  try {
    if (!answer) {
      const asks = await call('svc_auto_asks', { p_user: user.id });
      if (!Array.isArray(asks)) throw new Error('rpc svc_auto_asks 失败：回传格式不对');
      return reply(200, { asks });
    }
    const r = await call('svc_auto_ask_answer', { p_user: user.id, p_id: answer.id, p_ask: answer.ask, p_yes: answer.yes, p_again: answer.again });
    if (!aaIsObj(r) || !['open', 'yes', 'no', 'gone'].includes(r.state) || (r.tx === null ? r.state === 'yes' : !aaTxOk(r.tx))) {
      throw new Error('rpc svc_auto_ask_answer 失败：回传格式不对');
    }
    // 已经按过了（不管哪边按的）→ Telegram 那则改成真正的结果。可以重做：上次没改成的，再按一次会补改
    if ((r.state === 'yes' || r.state === 'no') && Number.isSafeInteger(r.telegram_id) && Number.isSafeInteger(r.message_id)) {
      const p = aaEdit(deps, call, r.telegram_id, r.message_id, answer.ask === 'undo', r.state, r.tx).catch((e) => aaLog('改讯息', aaErr(e)));
      try { (deps.waitUntil ?? aaWaitUntil)(p); } catch { aaLog('waitUntil', '失败'); }
    }
    return reply(200, { state: r.state, tx: r.tx });
  } catch (e) {
    aaLog(answer ? 'answer' : 'list', aaErr(e));
    return reply(503, { error: AA_FAIL_MSG });
  }
}

// 把 Telegram 那则问句改成按过的样子：字和按钮跟在 Telegram 按的一样（telegram-bot 的 y、n、u、k）。
// 只有「要记」那笔后来删了不一样：它只弹一句短的、不改那则，这里把那则改成「这笔已经删除了。」
async function aaEdit(deps: AaDeps, call: AaCall, tg: number, mid: number, undo: boolean, state: string, tx: AaTx | null): Promise<void> {
  const bot = deps.env('TELEGRAM_BOT_TOKEN');
  if (!tgBotTokenOk(bot)) return aaLog('设定', 'bot token 不合格');
  // 让出一轮：先把回应交给平台
  await new Promise((resolve) => setTimeout(resolve, 0));
  const payload: Record<string, unknown> = { chat_id: tg, message_id: mid, text: undo ? BOT_KEEP : BOT_SKIPPED, link_preview_options: { is_disabled: true } };
  if (state === 'yes' && tx?.deleted && !undo) {
    payload.text = BOT_ANS_DELETED;
  } else if (state === 'yes' && tx) {
    let cats: { id: string; name: string }[] = [];
    try {
      cats = botMergeCategories(await call('svc_bot_categories', { p_telegram_id: tg }, AA_READ_MS));
    } catch (e) {
      aaLog('categories', aaErr(e));   // 只是显示名字：读不到就写「未分类」（同 telegram-bot）
    }
    const line = {
      kind: tx.kind, amountMinor: tx.amount_minor, categoryName: cats.find((c) => c.id === tx.category_id)?.name ?? '未分类', note: tx.note,
      occurredOn: tx.occurred_on, today: botToday((deps.nowSec ?? (() => Math.floor(Date.now() / 1000)))()),
    };
    payload.text = undo ? botUndoneText(line) : botRecordedText(line);
    if (!undo) payload.reply_markup = botRecordedKeyboard(tx.id);
  }
  for (let i = 0; i < AA_TRIES; i++) {
    if (i > 0) await (deps.sleep ?? aaSleep)(1000 * i);
    const r = await tgBotCallResult(deps.fetch, bot, 'editMessageText', payload, AA_SEND_MS);
    if (r.ok) return;
    aaLog('editMessageText', `HTTP ${r.status}`);
    if (!(r.status === 0 || r.status === 429 || r.status >= 500)) return;
  }
}

const aaSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function aaWaitUntil(p: Promise<unknown>): void {
  const er = (globalThis as any).EdgeRuntime;
  if (er && typeof er.waitUntil === 'function') er.waitUntil(p);
}

function aaRealDeps(): AaDeps {
  const D = (globalThis as any).Deno;
  return { env: (k) => D.env.get(k), fetch: (input: any, init?: any) => fetch(input, init) };
}

if ((globalThis as any).Deno) (globalThis as any).Deno.serve((req: Request) => aaHandle(req, aaRealDeps()));
