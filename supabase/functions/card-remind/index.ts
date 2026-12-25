// 卡片到期提醒（第 4 件「卡包」阶段 B，Task 21）：排程每天马来西亚 09:00、12:00 补发（UTC 01:00、04:00，
// supabase/sql/08-card-remind-cron.sql）POST 进来，用 Telegram bot 提醒卡片到期：
//   pre3 剩 3 天，这一期还没提前提醒过的话剩 2 天、1 天也补发｜today 今天到期｜over1 昨天到期（这一期还没按「我还了」才发）。
// 部署要 --no-verify-jwt（不用登录）：header x-card-remind-secret 跟 env CARD_REMIND_SECRET 比（固定时间比较）。
// 回应：不是 POST → 405；密钥不对（含 env 没设、空字串、env 的值不合格：不到 32 字或有英数与 _- 以外的字）→ 401；
//   都马上回、不碰资料库、不进背景。
//   认人通过 → 马上回 202 { ok: true }，其余交给背景（waitUntil）：pg_net 预设 2 秒逾时、文件查不到断线会不会
//   停掉函数（docs/cards-loans/b-verify.md ⑤）。
// 背景：整个请求只算一次「今天」（马来西亚日期）→ targets2（谁、哪些卡、选哪个管道、有哪些推送订阅）→ 一个人一个人依序做：
//   算出要提醒的项目 → 决定管道（crPlan；两个都没有就不登记、不发）→ reserve 登记（一天最多一则、同一项不重发；只有回 2xx
//   而且是阵列才算登记成功）→ 只用登记成功、对得上卡片的项目组一则讯息 → 照管道送（Telegram 不重试；推送每个订阅一次）
//   → 推送完叫一次 svc_push_results → **全部管道都没送成功**才 release，让 12:00 补发（一个管道成功就不 release，免得重发）。
//   管道（第二批，用户 2026-12-14）：channel 是 null 或 telegram → 只发 Telegram（跟以前一模一样）；
//     app → 只推送；推不了（没订阅或没推送金钥）而且有 Telegram → 一开始就发 Telegram（没订阅才在最后加 P4 那句）；
//       推了但这个人的订阅一个都没成功、有 Telegram → 同一轮马上改发 Telegram（Q6；订阅全部失效（404／410）才加 P4 那句）；
//     both → Telegram 与推送同时送、各看各的（推送全失败也不再多发；不加 P4 那句，Q7）。
//   bot token 不合格 → 只记日志，推送照推；推送金钥不能用 → 只记日志，Telegram 照发；两个都不能用才整个不做。
//   reserve 结果不明（出错、逾时、回的不是阵列、一项都对不上）→ 不发、release（漏发比重发糟）。reserve 回 [] → 什么都不做。
//     已知：release 撤的是这一天全部，所以 09:00 发成功、12:00 这一步才出错的话，隔天会多提前提醒一次。
//   bot 被封锁（403）也只是 release：不叫自动记账那边记「被封锁」的函数、不暂停什么。一个人出错不影响下一个。
// 日志只记步骤、人数、项目数、成功／失败次数与状态码；绝不记名称、类型、卡号、金额、user id、telegram id、密钥、
//   订阅网址、p256dh、auth、推送内容。
// 不回 CORS 头（只给排程叫，不给网页叫）。
// 打包规则：这个档自己的顶层名字一律 cr／Cr／CR_ 开头；提到共用档的行只能是下面的单行 import。
import { json, secretKey, rpc } from '../_shared/http.ts';
import { tgBotTokenOk, tgBotCallResult, tgSecretOk, tgSecretEqual } from '../_shared/telegram.ts';
import { cpTodayMY, cpDueDateOf, cpCardState, cpCardLabel, cpNameWith, cpDayText, cpPaidOf, cpDayNumber } from '../_shared/card-periods.ts';
import { PUSH_VAPID_PUBLIC, PUSH_MAX_PAYLOAD, pushVapidLoad, pushSend, pushResult, pushDeclarative } from '../_shared/push.ts';

export type CrDeps = {
  env: (k: string) => string | undefined;
  fetch: typeof fetch;
  now?: () => Date;                              // 预设 new Date()
  waitUntil?: (p: Promise<unknown>) => void;     // 预设 EdgeRuntime.waitUntil（不 await）
  pushPublic?: string;                           // 只给测试注入；预设 PUSH_VAPID_PUBLIC
};

type CrKind = 'pre3' | 'today' | 'over1';
// targets 给的卡片（已检查过格式）；只有算到期要用的栏位
type CrCard = {
  id: string; name: string; type: string; due_kind: string; due_month: number | null; due_day: number;
  paid_through: unknown; start_on: string;
  last4: string;   // 卡号后 4 位：只有这个人还有另一张名称、类型都一样的卡，清单（16）才会给；不然是空的
};
type CrItem = { card: CrCard; kind: CrKind; period: string; due: string; left: number };   // left：离到期还有几天（昨天到期是 -1）
type CrChannel = 'telegram' | 'app' | 'both' | null;
type CrSub = { id: string; endpoint: string; p256dh: string; auth: string };
// tg：null＝没连 Telegram；channel：null＝没选过；badSubs：格式不对、丢掉的订阅数
type CrWho = { user: string; tg: number | null; channel: CrChannel; subs: CrSub[]; badSubs: number; cards: unknown[] };
// tg／push：这一轮要不要送；note：Telegram 那则最后加 P4 那句；fallback：先推送、全失败才同一轮改发 Telegram
type CrPlan = { tg: boolean; push: boolean; note: boolean; fallback: boolean };
type CrPushR = 'ok' | 'gone' | 'fail';
type CrVapid = NonNullable<Awaited<ReturnType<typeof pushVapidLoad>>>;
type CrCall = (name: string, args: unknown, emptyOk: boolean) => Promise<unknown>;
type CrStats = {
  people: number; items: number; sent: number; failed: number; dup: number; none: number; bad: number; badCards: number;
  pushOk: number; pushFail: number; pushGone: number; fallback: number; noWay: number; badSubs: number;
};
// 一轮（一个请求）共用的东西
type CrCtx = {
  deps: CrDeps; call: CrCall; today: string; st: CrStats;
  token: string | null;                                    // bot token 合格才有
  vapid: CrVapid | null;                                   // 推送金钥能用才有
  jwts: Map<string, { jwt: string; exp: number }>;         // 这一轮的 VAPID JWT 快取（同一家推送服务重用）
};

const CR_RPC_MS = 4000;          // svc_card_remind_*：比 SQL 的 lock_timeout 3 秒长（同 auto-notify）；rpc 预设 1 秒太短
const CR_SEND_MS = 5000;         // sendMessage（同 tgBotCallResult 预设）
const CR_PUSH_MS = 5000;         // 推送一次的时限
const CR_PUSH_TTL = 21600;       // 推送服务 6 小时内送不到手机就不送了
const CR_PUSH_TITLE = '卡包提醒';
const CR_PUSH_TAG = 'card-remind';
// P4：只要 App 的人订阅没了（没订阅、或这一轮订阅全部失效）改发 Telegram 时，最后加这一行（用户 12-14 逐字定稿：发在 Telegram 里）
const CR_APP_GONE = '主屏幕的记账 App 收不到通知了，打开它，到「设置 › 卡包到期提醒」再开一次就好。';
// 推送内容太长时截短的最后一行
const CR_PUSH_MORE = (n: number) => `…还有 ${n} 张，打开卡包看`;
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
  let vapidKey: string | undefined;
  try {
    base = deps.env('SUPABASE_URL') ?? '';
    key = secretKey(deps.env);
    if (!base) throw new Error('缺设定');
    bot = deps.env('TELEGRAM_BOT_TOKEN');
    vapidKey = deps.env('VAPID_PRIVATE_KEY');   // 跟其他设定一样在这个 try 里读（env 丢错也接得住）
  } catch {
    crLog('设定', '缺 SUPABASE_URL 或 secret key');
    return;
  }
  // bot token 不合格 → Telegram 一则都送不出去，只记日志（只要推送的人照推）
  const token = tgBotTokenOk(bot) ? bot : null;
  if (token === null) crLog('设定', 'bot token 不合格');
  // 推送金钥：没设、或跟公钥配不上 → pushVapidLoad 回 null（不丢错），只记日志（Telegram 照发）
  const vapid = await pushVapidLoad(vapidKey, deps.pushPublic ?? PUSH_VAPID_PUBLIC);
  if (vapid === null) crLog('设定', '没有推送金钥');
  // 两个都不能用 → 一则都送不出去：不登记、不碰资料库（免得登记完又全部 release）
  if (token === null && vapid === null) return;
  const call: CrCall = (name, args, emptyOk) => rpc(deps.fetch, base, key, name, args, CR_RPC_MS, { emptyOk });

  let rows: unknown;
  try {
    rows = await call('svc_card_remind_targets2', {}, false);
  } catch (e) {
    crLog('targets', crErr(e));
    return;
  }
  if (!Array.isArray(rows)) {
    crLog('targets', '回传格式不对');
    return;
  }
  const st: CrStats = {
    people: rows.length, items: 0, sent: 0, failed: 0, dup: 0, none: 0, bad: 0, badCards: 0,
    pushOk: 0, pushFail: 0, pushGone: 0, fallback: 0, noWay: 0, badSubs: 0,
  };
  console.log(`[card-remind] targets: ${st.people} 人`);
  const ctx: CrCtx = { deps, call, today, st, token, vapid, jwts: new Map() };
  for (const row of rows) {
    try {
      await crPerson(ctx, row);
    } catch {
      // 走到这里时可能已经登记、当天 12:00 不会补发（已知限制，用户 2026-12-11 选不改；reserve 之后各步不会丢错）
      st.failed++;
      crLog('处理一个人', '失败');
    }
  }
  // 发出／失败：以人算（至少一个管道成功＝发出；全部管道都没成功＝失败）；推送成功／失败／删掉：以订阅算；
  // 改发 Telegram：只算推了但全失败、同一轮改发的人；没有管道：有要提醒的、但 Telegram 与推送都送不了的人
  console.log(`[card-remind] 完成: ${st.people} 人、要提醒 ${st.items} 项；发出 ${st.sent} 则、失败 ${st.failed} 则；` +
    `发过了 ${st.dup} 人、没有要提醒 ${st.none} 人；资料不对 ${st.bad} 人、${st.badCards} 张卡；` +
    `推送成功 ${st.pushOk} 个、失败 ${st.pushFail} 个、删掉 ${st.pushGone} 个订阅；改发 Telegram ${st.fallback} 人；` +
    `没有管道 ${st.noWay} 人；坏订阅 ${st.badSubs} 个`);
}

// 一个人：算项目 → 决定管道 → reserve → 组讯息 → 照管道送 → 全部管道都没成功才 release
async function crPerson(ctx: CrCtx, row: unknown): Promise<void> {
  const { call, today, st } = ctx;
  const who = crWhoOf(row);
  if (!who) {
    st.bad++;
    return;
  }
  st.badSubs += who.badSubs;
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
  const plan = crPlan(who, ctx.token !== null, ctx.vapid !== null);
  if (!plan.tg && !plan.push) {     // 没有管道：不登记、不发
    st.noWay++;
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
  const text = crText(picked);
  const ok = plan.fallback ? await crAppFirst(ctx, who, picked, text) : await crSendNow(ctx, who, plan, picked, text);
  if (ok) {
    st.sent++;
    return;
  }
  st.failed++;
  await crRelease(call, who.user, today);
}

// 每个人的管道（botOk：bot token 合格；pushOk：推送金钥能用）：
//   null／telegram → 只有 Telegram（有连、bot 能用才送）
//   app → 推送（有订阅、金钥能用）；推不了而且有 Telegram → 一开始就发 Telegram（没订阅才加 P4 那句）；
//         推得了而且有 Telegram → fallback（先推送、全失败才同一轮改发，Q6）
//   both → 各看各的、同时送（不加 P4 那句，Q7）
function crPlan(who: CrWho, botOk: boolean, pushOk: boolean): CrPlan {
  const tg = who.tg !== null && botOk;
  const canPush = who.subs.length > 0 && pushOk;
  if (who.channel === 'app') {
    if (canPush) return { tg: false, push: true, note: false, fallback: tg };
    return { tg, push: false, note: tg && who.subs.length === 0, fallback: false };
  }
  if (who.channel === 'both') return { tg, push: canPush, note: false, fallback: false };
  return { tg, push: false, note: false, fallback: false };
}

// Telegram 与推送（照 plan）同时送；有推送就叫一次 svc_push_results。回：至少一个管道成功
async function crSendNow(ctx: CrCtx, who: CrWho, plan: CrPlan, picked: CrItem[], text: string): Promise<boolean> {
  const [tgOk, rs] = await Promise.all([
    plan.tg ? crTg(ctx, who.tg as number, plan.note ? `${text}\n${CR_APP_GONE}` : text) : Promise.resolve(false),
    plan.push ? crPushAll(ctx, who.subs, picked) : Promise.resolve([] as CrPushR[]),
  ]);
  if (plan.push) await crResults(ctx, who.subs, rs);
  return tgOk || rs.includes('ok');
}

// 只要 App、也有 Telegram（Q6）：先推送（同时送）→ 这个人的订阅一个都没成功 → 同一轮马上改发 Telegram
// （订阅全部失效（404／410）才加 P4 那句；有 fail 的不加，免得推送服务暂时出错也说「失效了」）
// → svc_push_results（不管有没有改发都叫）。回：至少一个管道成功（改发的 Telegram 也算）
async function crAppFirst(ctx: CrCtx, who: CrWho, picked: CrItem[], text: string): Promise<boolean> {
  const rs = await crPushAll(ctx, who.subs, picked);
  let ok = rs.includes('ok');
  if (!ok) {
    ctx.st.fallback++;
    const allGone = rs.length > 0 && rs.every((r) => r === 'gone');
    ok = await crTg(ctx, who.tg as number, allGone ? `${text}\n${CR_APP_GONE}` : text);
  }
  await crResults(ctx, who.subs, rs);
  return ok;
}

// sendMessage（不重试、不丢错）；没送成功只记状态码
async function crTg(ctx: CrCtx, chatId: number, text: string): Promise<boolean> {
  const payload = { chat_id: chatId, text, reply_markup: CR_KEYBOARD };
  const r = await tgBotCallResult(ctx.deps.fetch, ctx.token ?? undefined, 'sendMessage', payload, CR_SEND_MS);
  if (r.ok) return true;
  crLog('sendMessage', `HTTP ${r.status}`);
  return false;
}

// 推这个人的每个订阅（同时送），回每个订阅的结果（照订阅顺序）。
// 不丢错：组内文、加密、fetch 丢错、看不懂的回应一律当那个订阅失败（外层 catch 时已登记、不会 release）。
async function crPushAll(ctx: CrCtx, subs: CrSub[], picked: CrItem[]): Promise<CrPushR[]> {
  let rs: CrPushR[];
  try {
    const payload = pushDeclarative(CR_PUSH_TITLE, crPushText(picked), CR_APP_URL, CR_PUSH_TAG);
    // JWT 用真的时钟（推送服务拿真的时间比 exp）；deps.now 只拿来算今天、整个请求只叫一次
    const opts = { ttl: CR_PUSH_TTL, urgency: 'normal' as const, timeoutMs: CR_PUSH_MS, nowSec: Date.now() / 1000, jwts: ctx.jwts };
    const vapid = ctx.vapid as CrVapid;
    rs = await Promise.all(subs.map(async (s): Promise<CrPushR> => {
      let status = 0;
      try {
        const got = await pushSend(ctx.deps.fetch, { endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, payload, vapid, opts);
        status = Number.isInteger(got) ? got : 0;
      } catch {
        status = 0;
      }
      const r = pushResult(status);
      if (r !== 'ok') crLog('推送', `HTTP ${status}`);   // 0＝没送出（主机不合格、加密失败、连不上、逾时）
      return r;
    }));
  } catch {
    crLog('推送', '失败');
    rs = subs.map((): CrPushR => 'fail');
  }
  for (const r of rs) {
    if (r === 'ok') ctx.st.pushOk++;
    else if (r === 'gone') ctx.st.pushGone++;
    else ctx.st.pushFail++;
  }
  return rs;
}

// 推送结果（照订阅顺序）交给 svc_push_results：ok 记成功、gone 删掉、fail 记一次；失败只记日志
async function crResults(ctx: CrCtx, subs: CrSub[], rs: CrPushR[]): Promise<void> {
  try {
    await ctx.call('svc_push_results', { p_results: subs.map((s, i) => ({ id: s.id, r: rs[i] })) }, true);
  } catch (e) {
    crLog('push_results', crErr(e));
  }
}

async function crRelease(call: CrCall, user: string, today: string): Promise<void> {
  try {
    await call('svc_card_remind_release', { p_user: user, p_day: today }, true);
  } catch (e) {
    crLog('release', crErr(e));
  }
}

// targets2 的一列：{ user_id, telegram_id, channel, cards, subs }；格式不对回 null（整个人略过）
//   telegram_id：null 或没有这个键＝没连 Telegram；其他不是正整数＝资料不对
//   channel：没有这个键＝null（没选过）；不是 null／三种之一＝资料不对
//   subs：没有这个键＝[]；不是阵列＝资料不对；格式不对的订阅丢掉（只记数，不记内容）
function crWhoOf(row: unknown): CrWho | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const o = row as Record<string, unknown>;
  if (typeof o.user_id !== 'string' || !CR_UUID.test(o.user_id)) return null;
  let tg: number | null = null;
  if (o.telegram_id !== undefined && o.telegram_id !== null) {
    if (typeof o.telegram_id !== 'number' || !Number.isSafeInteger(o.telegram_id) || o.telegram_id <= 0) return null;
    tg = o.telegram_id;
  }
  const ch = o.channel === undefined ? null : o.channel;
  if (ch !== null && ch !== 'telegram' && ch !== 'app' && ch !== 'both') return null;
  const raw = o.subs === undefined ? [] : o.subs;
  if (!Array.isArray(raw)) return null;
  if (!Array.isArray(o.cards)) return null;
  const subs: CrSub[] = [];
  let badSubs = 0;
  for (const s of raw) {
    const v = crSubOf(s);
    if (v) subs.push(v);
    else badSubs++;
  }
  return { user: o.user_id, tg, channel: ch, subs, badSubs, cards: o.cards };
}

// 一个订阅：id 是 uuid、endpoint／p256dh／auth 是字串（主机、金钥格式送出时 pushSend 再查）；不对回 null
function crSubOf(s: unknown): CrSub | null {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
  const o = s as Record<string, unknown>;
  if (typeof o.id !== 'string' || !CR_UUID.test(o.id)) return null;
  if (typeof o.endpoint !== 'string' || typeof o.p256dh !== 'string' || typeof o.auth !== 'string') return null;
  return { id: o.id, endpoint: o.endpoint, p256dh: o.p256dh, auth: o.auth };
}

// 一张卡：只收有到期日的（每月要有 1–31 号；每年要有 1–12 月、1–31 号）、start_on 是 'YYYY-MM-DD'；格式不对回 null。
// paid_through 原样留着（cpPaidOf 自己把对不上的当没还）。last4 没有这一栏或不是 4 个数字 → 当没有，照样提醒。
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
    last4: typeof o.last4 === 'string' && /^\d{4}$/.test(o.last4) ? o.last4 : '',
  };
}

// 这张卡今天要提醒的项目（审核 M8：不看 status，直接用 cur／next；「这期还了没」一律用 cpPaidOf 比）：
//   pre3：next 还没还、剩 1–3 天（next 的到期日一定在今天之后；上一期没按「我还了」也照发）。
//     平常剩 3 天那天就发了；剩 2 天、1 天是补发（那时还没有这张卡、或没送成功），发过的由 reserve 挡掉
//   today：cur 的到期日是今天、cur 还没还｜over1：cur 的到期日是昨天、cur 还没还
// cur 早于第一期就是 null（新卡这个月的到期日在开始日之前 → 这个月不发 today／over1）。
function crItemsOf(card: CrCard, today: string): CrItem[] {
  const { cur, next } = cpCardState(card, today);
  const paid = cpPaidOf(card, card.paid_through);
  const todayN = cpDayNumber(today);
  const out: CrItem[] = [];
  if (next !== null && paid < next) {
    const due = cpDueDateOf(card, next) as string;
    const left = cpDayNumber(due) - todayN;
    if (left <= 3) out.push({ card, kind: 'pre3', period: next, due, left });
  }
  if (cur !== null && paid < cur) {
    const due = cpDueDateOf(card, cur) as string;
    if (due === today) out.push({ card, kind: 'today', period: cur, due, left: 0 });
    else if (cpDayNumber(due) === todayN - 1) out.push({ card, kind: 'over1', period: cur, due, left: -1 });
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

// 一张一句（名称接字照 App 的 nameWith：英文字母或数字结尾才空一格；有后 4 位时「）」后面不空）
function crLine(i: CrItem): string {
  const label = cpCardLabel(i.card);
  const { last4 } = i.card;
  const text = i.kind === 'today' ? '今天到期' : i.kind === 'over1' ? '昨天到期了'
    : i.left === 1 ? '明天到期' : `${i.left} 天后到期（${cpDayText(i.due)}）`;
  return last4 ? `${label}（${last4}）${text}` : cpNameWith(label, text);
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

// 推送内文（审核 I5）：先用跟 Telegram 一样的 crText；整个推送 JSON 的 UTF-8 bytes 超过 PUSH_MAX_PAYLOAD 才截短：
// 标题＋排序后前 k 张＋「…还有 n−k 张，打开卡包看」（不放「还了的话…」）；k 从 n−1 往下找第一个放得下的（最小 1）。
// 卡名上限 30 字（06-cards.sql），k＝1 一定放得下。
function crPushText(items: CrItem[]): string {
  const full = crText(items);
  if (items.length < 2 || crPushBytes(full) <= PUSH_MAX_PAYLOAD) return full;
  const lines = [...items].sort(crOrder).map(crLine);
  const cut = (k: number) => [CR_HEAD, ...lines.slice(0, k), CR_PUSH_MORE(lines.length - k)].join('\n');
  let k = lines.length - 1;
  while (k > 1 && crPushBytes(cut(k)) > PUSH_MAX_PAYLOAD) k--;
  return cut(k);
}

const crPushBytes = (body: string) => new TextEncoder().encode(pushDeclarative(CR_PUSH_TITLE, body, CR_APP_URL, CR_PUSH_TAG)).length;

function crRealDeps(): CrDeps {
  const D = (globalThis as any).Deno;
  return { env: (k) => D.env.get(k), fetch: (input: any, init?: any) => fetch(input, init) };
}

if ((globalThis as any).Deno) (globalThis as any).Deno.serve((req: Request) => crHandle(req, crRealDeps()));
