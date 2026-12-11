// 卡片到期提醒（第 4 件「卡包」阶段 B，Task 21）：排程每天马来西亚 09:00、12:00 补发（UTC 01:00、04:00，
// supabase/sql/08-card-remind-cron.sql）POST 进来，用 Telegram bot 提醒卡片到期：
//   pre3 到期前 3 天｜today 今天到期｜over1 昨天到期（这一期还没按「我还了」才发）。
// 部署要 --no-verify-jwt（不用登录）：header x-card-remind-secret 跟 env CARD_REMIND_SECRET 比（固定时间比较）。
// 回应：不是 POST → 405；密钥不对（含 env 没设、空字串、env 的值不合格：不到 32 字或有英数与 _- 以外的字）→ 401；
//   都马上回、不碰资料库、不进背景。
//   认人通过 → 马上回 202 { ok: true }，其余交给背景（waitUntil）：pg_net 预设 2 秒逾时、文件查不到断线会不会
//   停掉函数（docs/cards-loans/b-verify.md ⑤）。
// 背景：整个请求只算一次「今天」（马来西亚日期）→ targets（谁、哪些卡）→ 一个人一个人依序做：算出要提醒的项目
//   → reserve 登记（一天最多一则、同一项不重发；只有回 2xx 而且是阵列才算登记成功）→ 只用登记成功、对得上卡片的
//   项目组一则讯息 → sendMessage（不重试）→ 没送成功（连不上、逾时、400、403、429、5xx 一律）→ release，让 12:00 补发。
//   reserve 结果不明（出错、逾时、回的不是阵列、一项都对不上）→ 不发、release（漏发比重发糟）。reserve 回 [] → 什么都不做。
//   bot 被封锁（403）也只是 release：不叫自动记账那边记「被封锁」的函数、不暂停什么。一个人出错不影响下一个。
// 日志只记步骤、人数、项目数、成功／失败次数与状态码；绝不记名称、类型、卡号、金额、user id、telegram id、密钥。
// 不回 CORS 头（只给排程叫，不给网页叫）。
// 打包规则：这个档自己的顶层名字一律 cr／Cr／CR_ 开头；提到共用档的行只能是下面的单行 import。
import { json, secretKey, rpc } from '../_shared/http.ts';
import { tgBotTokenOk, tgBotCallResult, tgSecretOk, tgSecretEqual } from '../_shared/telegram.ts';
import { cpTodayMY, cpDueDateOf, cpCardState, cpCardLabel, cpNameWith, cpDayText, cpPaidOf, cpDayNumber } from '../_shared/card-periods.ts';

export type CrDeps = {
  env: (k: string) => string | undefined;
  fetch: typeof fetch;
  now?: () => Date;                              // 预设 new Date()
  waitUntil?: (p: Promise<unknown>) => void;     // 预设 EdgeRuntime.waitUntil（不 await）
};

type CrKind = 'pre3' | 'today' | 'over1';
// targets 给的卡片（已检查过格式）；只有算到期要用的栏位
type CrCard = {
  id: string; name: string; type: string; due_kind: string; due_month: number | null; due_day: number;
  paid_through: unknown; start_on: string;
};
type CrItem = { card: CrCard; kind: CrKind; period: string; due: string };
type CrWho = { user: string; tg: number; cards: unknown[] };
type CrCall = (name: string, args: unknown, emptyOk: boolean) => Promise<unknown>;
type CrStats = { people: number; items: number; sent: number; failed: number; dup: number; none: number; bad: number; badCards: number };

const CR_RPC_MS = 4000;          // svc_card_remind_*：比 SQL 的 lock_timeout 3 秒长（同 auto-notify）；rpc 预设 1 秒太短
const CR_SEND_MS = 5000;         // sendMessage（同 tgBotCallResult 预设）
// 「打开卡包」按钮：网域同 bot-reply 的 App 网址；App 读 ?tab=cards 直接开卡包（js/app.js）
const CR_APP_URL = 'https://jizhang.adteoh.com/?tab=cards';
const CR_KEYBOARD = { inline_keyboard: [[{ text: '打开卡包', web_app: { url: CR_APP_URL } }]] };
// 讯息（附录 A＋用户 2026-12-11 定的合并样子，逐字）
const CR_ICON = '⏰ ';
const CR_HEAD = '⏰ 这几张要还了：';
const CR_PAY_HINT = '还了的话，去卡包按一下「我还了」';
const CR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CR_DATE = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

const crLog = (step: string, detail: string) => console.error(`[card-remind] ${step}: ${detail}`);
// rpc 抛的讯息是自己写的固定文字（函数名＋状态码或错误种类），可以记；其他错误一律只记「失败」
const crErr = (e: unknown) => (e instanceof Error && e.message.startsWith('rpc ') ? e.message : '失败');
const crReply = (status: number, obj: unknown) => json(status, obj, { 'Cache-Control': 'no-store' });
const crNow = () => new Date();

export async function crHandle(req: Request, deps: CrDeps): Promise<Response> {
  try {
    if (req.method !== 'POST') return crReply(405, { ok: false });
    const want = deps.env('CARD_REMIND_SECRET');
    if (!want) {
      crLog('认人', '没设密钥');
      return crReply(401, { ok: false });
    }
    // 设了但不够强（tgSecretOk：至少 32 字、只收英数与 _-）→ 跟没设一样：--no-verify-jwt 部署后这是唯一的门
    if (!tgSecretOk(want)) {
      crLog('认人', '密钥设定不合格');
      return crReply(401, { ok: false });
    }
    if (!(await tgSecretEqual(req.headers.get('x-card-remind-secret'), want))) {
      crLog('认人', '密钥不对');
      return crReply(401, { ok: false });
    }
    // 整个请求只算一次今天（不每人各算，免得做到一半跨午夜）
    const today = cpTodayMY((deps.now ?? crNow)());
    crHandOff(deps, today);
    return crReply(202, { ok: true });
  } catch {
    crLog('意外错误', '失败');
    return crReply(500, { ok: false });
  }
}

// 交给背景：不 await；出错只记日志（交给 waitUntil 的 promise 不会 reject）
function crHandOff(deps: CrDeps, today: string): void {
  let p: Promise<unknown>;
  try {
    p = crRun(deps, today);
  } catch (e) {
    p = Promise.reject(e);
  }
  const safe = p.catch(() => crLog('背景', '失败'));
  try {
    (deps.waitUntil ?? crWaitUntil)(safe);
  } catch {
    crLog('waitUntil', '失败');
  }
}

function crWaitUntil(p: Promise<unknown>): void {
  const er = (globalThis as any).EdgeRuntime;
  if (er && typeof er.waitUntil === 'function') er.waitUntil(p);
  else p.catch(() => {});
}

async function crRun(deps: CrDeps, today: string): Promise<void> {
  let base: string;
  let key: string;
  let bot: string | undefined;
  try {
    base = deps.env('SUPABASE_URL') ?? '';
    key = secretKey(deps.env);
    if (!base) throw new Error('缺设定');
    bot = deps.env('TELEGRAM_BOT_TOKEN');
  } catch {
    crLog('设定', '缺 SUPABASE_URL 或 secret key');
    return;
  }
  // bot token 不合格 → 一则都送不出去：不登记、不碰资料库（免得登记完又全部 release）
  if (!tgBotTokenOk(bot)) {
    crLog('设定', 'bot token 不合格');
    return;
  }
  const token = bot;
  const call: CrCall = (name, args, emptyOk) => rpc(deps.fetch, base, key, name, args, CR_RPC_MS, { emptyOk });

  let rows: unknown;
  try {
    rows = await call('svc_card_remind_targets', {}, false);
  } catch (e) {
    crLog('targets', crErr(e));
    return;
  }
  if (!Array.isArray(rows)) {
    crLog('targets', '回传格式不对');
    return;
  }
  const st: CrStats = { people: rows.length, items: 0, sent: 0, failed: 0, dup: 0, none: 0, bad: 0, badCards: 0 };
  console.log(`[card-remind] targets: ${st.people} 人`);
  for (const row of rows) {
    try {
      await crPerson(deps, call, token, today, row, st);
    } catch {
      // 走到这里时可能已经登记、当天 12:00 不会补发（已知限制，用户 2026-12-11 选不改；reserve 之后各步不会丢错）
      st.failed++;
      crLog('处理一个人', '失败');
    }
  }
  console.log(`[card-remind] 完成: ${st.people} 人、要提醒 ${st.items} 项；发出 ${st.sent} 则、失败 ${st.failed} 则；` +
    `今天发过 ${st.dup} 人、没有要提醒 ${st.none} 人；资料不对 ${st.bad} 人、${st.badCards} 张卡`);
}

// 一个人：算项目 → reserve → 组讯息 → 发 → 没送成功就 release
async function crPerson(deps: CrDeps, call: CrCall, token: string, today: string, row: unknown, st: CrStats): Promise<void> {
  const who = crWhoOf(row);
  if (!who) {
    st.bad++;
    return;
  }
  const items: CrItem[] = [];
  for (const c of who.cards) {
    const card = crCardOf(c);
    if (!card) {
      st.badCards++;
      continue;
    }
    items.push(...crItemsOf(card, today));
  }
  if (items.length === 0) {
    st.none++;
    return;
  }
  st.items += items.length;

  let got: unknown;
  try {
    got = await call('svc_card_remind_reserve', { p_user: who.user, p_day: today, p_items: items.map(crItemArg) }, false);
  } catch (e) {
    crLog('reserve', crErr(e));
    st.failed++;
    await crRelease(call, who.user, today);
    return;
  }
  if (!Array.isArray(got)) {
    crLog('reserve', '回传格式不对');
    st.failed++;
    await crRelease(call, who.user, today);
    return;
  }
  if (got.length === 0) {           // 今天已经发过、或这几项都发过了
    st.dup++;
    return;
  }
  const picked = crPick(items, got);
  if (picked.length === 0) {
    crLog('reserve', '回的项目对不上');
    st.failed++;
    await crRelease(call, who.user, today);
    return;
  }
  const payload = { chat_id: who.tg, text: crText(picked), reply_markup: CR_KEYBOARD };
  const r = await tgBotCallResult(deps.fetch, token, 'sendMessage', payload, CR_SEND_MS);
  if (r.ok) {
    st.sent++;
    return;
  }
  crLog('sendMessage', `HTTP ${r.status}`);
  st.failed++;
  await crRelease(call, who.user, today);
}

async function crRelease(call: CrCall, user: string, today: string): Promise<void> {
  try {
    await call('svc_card_remind_release', { p_user: user, p_day: today }, true);
  } catch (e) {
    crLog('release', crErr(e));
  }
}

// targets 的一列：{ user_id, telegram_id, cards }；格式不对回 null
function crWhoOf(row: unknown): CrWho | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const o = row as Record<string, unknown>;
  if (typeof o.user_id !== 'string' || !CR_UUID.test(o.user_id)) return null;
  if (typeof o.telegram_id !== 'number' || !Number.isSafeInteger(o.telegram_id) || o.telegram_id <= 0) return null;
  if (!Array.isArray(o.cards)) return null;
  return { user: o.user_id, tg: o.telegram_id, cards: o.cards };
}

// 一张卡：只收有到期日的（每月要有 1–31 号；每年要有 1–12 月、1–31 号）、start_on 是 'YYYY-MM-DD'；格式不对回 null。
// paid_through 原样留着（cpPaidOf 自己把对不上的当没还）。
function crCardOf(c: unknown): CrCard | null {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const o = c as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
  if (typeof o.id !== 'string' || !CR_UUID.test(o.id)) return null;
  if (typeof o.name !== 'string' || o.name === '' || typeof o.type !== 'string' || o.type === '') return null;
  const kind = o.due_kind;
  if (kind !== 'monthly' && kind !== 'yearly') return null;
  if (!int(o.due_day, 1, 31)) return null;
  if (kind === 'yearly' && !int(o.due_month, 1, 12)) return null;
  if (typeof o.start_on !== 'string' || !CR_DATE.test(o.start_on)) return null;
  return {
    id: o.id, name: o.name, type: o.type, due_kind: kind, due_month: kind === 'yearly' ? (o.due_month as number) : null,
    due_day: o.due_day, paid_through: o.paid_through, start_on: o.start_on,
  };
}

// 这张卡今天要提醒的项目（审核 M8：不看 status，直接用 cur／next；「这期还了没」一律用 cpPaidOf 比）：
//   pre3：next 还没还、next 的到期日正好是 3 天后（上一期没按「我还了」也照发）
//   today：cur 的到期日是今天、cur 还没还｜over1：cur 的到期日是昨天、cur 还没还
// cur 早于第一期就是 null（新卡这个月的到期日在开始日之前 → 这个月不发 today／over1）。
function crItemsOf(card: CrCard, today: string): CrItem[] {
  const { cur, next } = cpCardState(card, today);
  const paid = cpPaidOf(card, card.paid_through);
  const todayN = cpDayNumber(today);
  const out: CrItem[] = [];
  if (next !== null && paid < next) {
    const due = cpDueDateOf(card, next) as string;
    if (cpDayNumber(due) - todayN === 3) out.push({ card, kind: 'pre3', period: next, due });
  }
  if (cur !== null && paid < cur) {
    const due = cpDueDateOf(card, cur) as string;
    if (due === today) out.push({ card, kind: 'today', period: cur, due });
    else if (cpDayNumber(due) === todayN - 1) out.push({ card, kind: 'over1', period: cur, due });
  }
  return out;
}

const crItemArg = (i: CrItem) => ({ card_id: i.card.id, period: i.period, kind: i.kind, due_on: i.due });

// reserve 回的项目对回自己算的项目（card_id 一律转小写再比；期、种类、到期日都要一样）；对不上的不用、同一项只用一次
function crPick(items: CrItem[], got: unknown[]): CrItem[] {
  const keyOf = (id: string, period: unknown, kind: unknown, due: unknown) => JSON.stringify([id.toLowerCase(), period, kind, due]);
  const want = new Map(items.map((i) => [keyOf(i.card.id, i.period, i.kind, i.due), i]));
  const out: CrItem[] = [];
  for (const g of got) {
    if (!g || typeof g !== 'object' || Array.isArray(g)) continue;
    const o = g as Record<string, unknown>;
    if (typeof o.card_id !== 'string') continue;
    const k = keyOf(o.card_id, o.period, o.kind, o.due_on);
    const it = want.get(k);
    if (it) {
      out.push(it);
      want.delete(k);
    }
  }
  return out;
}

// 一张一句（名称接字照 App 的 nameWith：英文字母或数字结尾才空一格）
function crLine(i: CrItem): string {
  const label = cpCardLabel(i.card);
  if (i.kind === 'pre3') return cpNameWith(label, `3 天后到期（${cpDayText(i.due)}）`);
  if (i.kind === 'today') return cpNameWith(label, '今天到期');
  return cpNameWith(label, '昨天到期了');
}

// 排序：到期日早的先 → 名称（同 App 的 byName）→ id
function crOrder(a: CrItem, b: CrItem): number {
  return (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)
    || a.card.name.localeCompare(b.card.name, 'zh-Hans-CN')
    || (a.card.id < b.card.id ? -1 : a.card.id > b.card.id ? 1 : 0);
}

// 一张：「⏰ 那一句」，昨天到期再接「。还了的话…」；
// 两张以上：第 1 行标题、每张一行（行首不加 ⏰、不加句号）、有昨天到期的 → 最后一行「还了的话…」（只一次）
function crText(items: CrItem[]): string {
  const sorted = [...items].sort(crOrder);
  const lines = sorted.map(crLine);
  const over = sorted.some((i) => i.kind === 'over1');
  if (sorted.length === 1) return CR_ICON + lines[0] + (over ? `。${CR_PAY_HINT}` : '');
  return [CR_HEAD, ...lines, ...(over ? [CR_PAY_HINT] : [])].join('\n');
}

function crRealDeps(): CrDeps {
  const D = (globalThis as any).Deno;
  return { env: (k) => D.env.get(k), fetch: (input: any, init?: any) => fetch(input, init) };
}

if ((globalThis as any).Deno) (globalThis as any).Deno.serve((req: Request) => crHandle(req, crRealDeps()));
