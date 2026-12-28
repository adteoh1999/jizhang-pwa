// TNG／Apple Pay 自动记账：收 iPhone 快捷指令送来的通知（Task 6 同步部分；背景 AI 与 bot 讯息是 Task 7 的 anBackground）。
// Apple Pay（钱包 App 的通知）是第一批 Task 3 加的：同步段在 anNotifyWallet，跟 TNG 付款共用 anPay。
// 部署要 --no-verify-jwt（用密钥认人，不用登录）。快捷指令送：
//   通知 { v: 1, k, src, t, at, ti?, st? }（ti＝标题、st＝副标题，Apple Pay 才送）｜手动按 ▶ 测试 { v: 1, k, test: true }；body ≤ 2048 bytes。
// 回应：
//   入口不合格（不查资料库）：不是 POST → 405；Content-Type 不是 JSON、body 太大、不是 JSON 物件、v 不是 1、
//     test 不是 boolean、通知的 t 不是字串 → 400
//   密钥格式不对、或 begin 查不到钥匙 → 401
//   测试：太多次 → 429；暂时连不上（begin 出错，包括 55P03 锁超时）→ 503；其他 → 200（快捷指令直接显示这句话）
//   以上讯息回应一律纯文字（text/plain，body 就是那句话本身）：iOS 快捷指令不好拆 JSON（Task 13）
//   通知：一律 200 JSON { ok: true }（不透露结果：记了、问了、重复、丢掉、暂停、出错都一样）
// 同步做完（认人、限流、比对、记账或建问句、样本）才回；AI、bot 讯息、App 推送交给背景（waitUntil，不等它做完）。
// 日志只记「步骤＋rpc 固定文字」，绝不记原文、商家、名字、密钥（明文与 hash）、user id、telegram id。
// 不回 CORS 头（只给快捷指令叫，不给网页叫）。
// 打包规则：这个档自己的顶层名字一律 an／An／AN_ 开头；提到共用档的行只能是下面的单行 import。
import { json, secretKey, rpc } from '../_shared/http.ts';
import { autoKeyOk, autoKeyHash, autoAtSec, autoDedupeHash, autoSrc } from '../_shared/auto-util.ts';
import { tngNormalize, tngParse, tngRemitSelf, tngSafeNote, tngRmAmounts, tngSampleMask, TNG_TOPUP_NAME } from '../_shared/tng-parse.ts';
import { wpParse, wpLines, wpDedupeText, wpSampleText, wpSplitPlace, wpFuelHold, wpUnsureWhy, type WpFields } from '../_shared/wallet-parse.ts';
import { botMergeCategories, BOT_DEFAULT_CATEGORIES, type BotCat } from '../_shared/bot-categories.ts';
import { botFallbackCategory, botToday, botCheckExtraction } from '../_shared/bot-extract.ts';
import { aiKeyOk, aiBuildRequest, aiExtract } from '../_shared/ai-extract.ts';
import { botRecordedText, botRecordedKeyboard, botAskKeyboard, botTopupFailKeyboard, botFormatRM, botUndoneText, BOT_SKIPPED, BOT_KEEP, BOT_ANS_DELETED, type BotMarkup } from '../_shared/bot-reply.ts';
import { tgBotTokenOk, tgBotCallResult } from '../_shared/telegram.ts';
import { PUSH_VAPID_PUBLIC, pushVapidLoad, pushSend, pushResult, pushDeclarative, type PushTarget } from '../_shared/push.ts';

export type AnDeps = {
  env: (k: string) => string | undefined;
  fetch: typeof fetch;
  nowSec?: () => number;                                     // 预设 Math.floor(Date.now() / 1000)
  waitUntil?: (p: Promise<unknown>) => void;                 // 预设 EdgeRuntime.waitUntil（不 await）
  background?: (job: AnJob, ctx: AnCtx) => Promise<void>;    // 预设 anBackground；测试注入假的收 job
  sleep?: (ms: number) => Promise<void>;                     // 预设真的等（setTimeout）；测试注入假的（不真的等）
  pushPublic?: string;                                       // 只给测试注入；预设 PUSH_VAPID_PUBLIC
};

export type AnTx = { id: string; kind: string; amount_minor: number; category_id: string; occurred_on: string; note: string; deleted?: boolean };
export type AnPending = { id: string; kind: string; amount_minor: number; category_id: string; occurred_on: string; note: string };

// 认得的来源代号（event、record、sample 的 src；SQL 收任何 ^[a-z][a-z0-9_]{1,19}$ 的代号）
type AnSrc = 'tng' | 'applepay';
// 提醒的种类（背景照它选句子）：Apple Pay 三种（第一批 Task 4）；TNG 三种（用户 12-20 逐字定稿）——
// 'tng_cancel'＝商家取消、找不到对应的账或找账出错；'tng_number'＝带账户或电话号码、所以不自动记（这两种是第二批 Task 16c；
// Task 16e 起不占每天提醒额度、一定发，见 AN_NOTICE_SURE）；'tng_acct'＝只有账户号码、有 RM 金额、钱字眼与扣钱字眼都没有（Task 16e，
// 用户答 U9；判断在 tng-parse 的 tngUnknown；照旧占每天 3 则）。TNG 认不出的提醒不带 msg
type AnApNoticeMsg = 'applepay_refund' | 'applepay_foreign' | 'applepay_unclear';
type AnTngNoticeMsg = 'tng_cancel' | 'tng_number' | 'tng_acct';
export type AnNoticeMsg = AnApNoticeMsg | AnTngNoticeMsg;

// 交给背景的工作。'recorded' 的 hold（小轮 A3，选填）：Apple Pay 油站刚好 RM 200.00 才放 true（讯息多一行），不是就不放这个键。
// 'asked' 的 reason：'big'／'similar' 照 rpc；'income' 是转账、'unsure' 是 Apple Pay 排法对不上、
// 'topup' 是 TNG 分不出的充值（第二批 Task 11 加、Task 13 从 'unsure' 分出来换问句）、
// 'pending_dup' 是待商家接收那笔记了之后、同家同金额的一般 TNG 付款（第二批 Task 16b；similar＝待接收那笔）
// （都是 Edge 自己定的显示值，rpc 存的是 'big'）。
// 'notice'：TNG 认不出的只有 rmMinor、不带 msg（形状锁在测试里；背景看到没有 msg 就是 TNG 认不出）；
// TNG 取消对不上、带号码、只有账户号码的带 msg 'tng_cancel'／'tng_number'（第二批 Task 16c）／'tng_acct'（Task 16e）（rmMinor 一定是合格金额）；
// Apple Pay 的带 msg（退款 rmMinor＝退款金额；外币、看不懂 rmMinor 是 null，外币另带 amountText，例「SGD 10.00」）
// tg 是 null＝没连 Telegram，只走 App（v5.1，服务器有推送金钥才会有）；'asked' 的 why＝'unsure' 分细（只给 App 写小字）
// 'topup_fail'（第二批 Task 13）：TNG 充值失败、找得到 48 小时内自动记的同金额话费 → 问要不要撤销（tx＝那笔）
// 'pay_cancel'（第二批 Task 16）：TNG「交易已被商家取消」→ 背景等一下再找刚自动记的同金额付款（amountMinor＝取消的金额）
export type AnJob =
  | { kind: 'recorded'; user: string; tg: number | null; eventId: number; tx: AnTx; merchant: string; hold?: true }
  | { kind: 'asked'; user: string; tg: number | null; eventId: number; reason: 'big' | 'similar' | 'income' | 'unsure' | 'topup' | 'pending_dup'; pending: AnPending; similar: AnTx | null; who: string; why?: 'declined' | 'card' }
  | { kind: 'ai_unknown'; user: string; tg: number | null; text: string; rmMinor: number; hash: string; window: number; occurredOn: string }
  | { kind: 'notice'; user: string; tg: number | null; rmMinor: number }
  | { kind: 'notice'; user: string; tg: number | null; rmMinor: number; msg: AnTngNoticeMsg }
  | { kind: 'notice'; user: string; tg: number | null; rmMinor: number | null; msg: AnApNoticeMsg; amountText?: string }
  | { kind: 'topup_fail'; user: string; tg: number | null; tx: AnTx }
  | { kind: 'pay_cancel'; user: string; tg: number | null; amountMinor: number }
  | { kind: 'limit_warn'; tg: number | null };

// 背景要用的东西。today＝「现在」的马来西亚日期（只给 bot 讯息与 AI 提示用）；账的日期另外带：
// tx／pending 的 occurred_on、ai_unknown 的 occurredOn（＝通知的马来西亚日期，没有可信的 at 才用现在）。
// src＝来源代号（'tng'／'applepay'，照通知的来源），背景不用自己写死。sleep＝重送 bot 讯息前等一下（deps.sleep，预设真的等）。
export type AnCtx = {
  fetch: typeof fetch; base: string; key: string; bot: string | undefined; aiKey: string | undefined;
  cats: BotCat[]; today: string; nowSec: () => number; user: string; tg: number | null; src: string; sleep: (ms: number) => Promise<void>;
  push?: AnPush;   // 服务器有推送金钥才有；没有＝跟 v5.0 一样，只发 Telegram
};
// after＝回应快捷指令之后才放行；route＝选哪边、有哪些手机（查不到是 null）；going＝正在送的推送（永不 reject），anBackground 最后才等它们；asked＝推送前先存「为什么问」那次（永不 reject），存讯息编号要排在它后面
type AnPush = { key: string; pub: string; after: Promise<void>; route: Promise<AnRoute | null>; going: Promise<unknown>[]; asked?: Promise<unknown> };
type AnRoute = { channel: 'telegram' | 'app' | 'both'; subs: (PushTarget & { id: string })[] };
// 要在 App 里也能按的问句：要记吗（add，id＝问句）／要撤销吗（undo，id＝那笔账）、为什么问（只给 App 写小字）、像哪一笔
type AnAsk = { id: string; ask: 'add' | 'undo'; reason: string; similar: string | null };
// 推送的一则（字照设计 §5）：第一行、第二行、点了去哪（网址 # 后面，v5.0 的 App 不认得就是开首页）、标签（没给＝每则不同）
type AnApp = { title: string; body: string; to: string; tag?: string; ask?: AnAsk };

// begin 回传（已检查过格式）
type AnWho = { user: string; tg: number | null; paused: string | null; limited: boolean; warn: boolean; keep_samples: boolean; ai_ok: boolean };

type AnOutcome =
  | { status: 'recorded'; tx: AnTx; eventId: number }
  | { status: 'asked'; reason: 'big' | 'similar'; pending: AnPending; similar: AnTx | null; eventId: number }
  | { status: 'dup' }
  | { status: 'gone'; why: string };

// 一个通知请求的状态
type AnState = {
  deps: AnDeps;
  base: string;
  key: string;
  bot: string | undefined;
  aiKey: string | undefined;
  call: (name: string, args: unknown, ms?: number) => Promise<unknown>;
  who: AnWho;
  src: AnSrc | null;            // 认得的来源代号（来源不认得 → null）
  srcRaw: string | null;        // event 的 src_raw：没带来源 ''、来源不认得＝原字串（截 40 字）、TNG null
  sampleSrcRaw: string;         // 样本的 src_raw：原字串（截 40 字）；没带来源 ''
  nowSec: () => number;
  after: Promise<void>;         // 回应交出去之后才 resolve（只给推送用）
  vapid: string | undefined;    // 推送金钥；没有＝跟 v5.0 一样，只发 Telegram、没连 Telegram 的不记
  route?: Promise<AnRoute | null>;   // 选哪边（anRoute，只问一次）
};

const AN_BODY_MAX = 2048;
const AN_TEXT_MAX = 500;
const AN_BIG_MINOR = 100000;
const AN_WINDOW_AT = 172800;
const AN_WINDOW_NO_AT = 30;
const AN_SRC_RAW_MAX = 40;
const AN_RPC_MS = 4000;          // svc_auto_*（含 svc_auto_category；待商家接收的记号 K 登记例外，见 anPendingClaim；svc_auto_pending_tx、svc_auto_near 也例外，用 AN_READ_MS）：比 SQL 的 lock_timeout 3 秒长
const AN_READ_MS = 2000;         // svc_bot_categories（只读，同 telegram-bot）；svc_auto_near；待商家接收的记号 K 登记（整段审核 M-1）；anPendingTx（svc_auto_pending_tx，Task 16b）、推送那几个（选哪边、存问句、交结果）也用它
const AN_SAMPLE_MS = 2000;       // 试用期样本（只是附带的，不让它拖久）
const AN_ERR_EVENT_MS = 1500;    // record／claim 出错（例如锁超时）之后补写的 'error' event：同一把锁多半还在忙，不久等
const AN_PENDING_CLAIM_SEC = 30; // 待商家接收那笔的记号 K 用的去重窗口（svc_auto_claim 只收 30／172800；30 秒＝同一则重送才算重复）
const AN_SRC = 'tng';            // TNG 的来源代号（没带来源也当 TNG）
// TNG 付款（支付、汇款、「付款」页扫码扣款、RFID 扣款、充话费）一律记进这个分类（2026-12-02）；AI 认出是付款的也记进来（2026-12-03 Q9）；
// 分不出的充值（先问）也记进来（第二批 Task 11）。
// 服务器第一次用到时替这个人建（svc_auto_category，05-auto-category.sql；同步段付款、背景 AI 判成付款时共用 anAutoCat），
// 之后用户在 App 改名、换图示、删掉都照用户的。名字与图示只在第一次建时用。
// 名字用户 2026-12-03 定「TNG 自动」（Q6）；要换只改 AN_CAT_NAME（测试 tests/auto-notify.test.js 的 CAT_NAME 跟着改）。
// 「已记」讯息：记进这个分类而且名字没改过 → 不加结尾 AN_TAIL（Q7，anSendRecorded）。
const AN_CAT_ID = 'auto_tng';
const AN_CAT_NAME = 'TNG 自动';
const AN_CAT_ICON = 'phone';     // App 的 18 个图示名之一（js/ui/icons.js），旧版 App 认得
// Apple Pay（第一批 Task 3，设计 §5.4 第 5 点）：付款与先问的一律记进这个分类（不套关键词、不叫 AI 猜），
// 跟 TNG 一样第一次用到时替这个人建、之后照用户的。图示用「购物」（18 个分类图示之一；「卡片」不在分类可选清单里）。
// AN_AP_TAIL 是「已记」讯息的结尾（名字改过才加，Task 4 用）。TNG 的四个常数原样不动（测试逐字锁）
const AN_AP_CAT_ID = 'auto_applepay';
const AN_AP_CAT_NAME = 'Apple Pay 自动';
const AN_AP_CAT_ICON = 'shopping';
const AN_AP_TAIL = ' · Apple Pay 自动';
// 专用分类的代号、名字、图示（anAutoCat 收这个当参数：TNG 与 Apple Pay 共用同一个呼叫点）
type AnAutoDef = { id: string; name: string; icon: string };
const AN_TNG_AUTO: AnAutoDef = { id: AN_CAT_ID, name: AN_CAT_NAME, icon: AN_CAT_ICON };
const AN_AP_AUTO: AnAutoDef = { id: AN_AP_CAT_ID, name: AN_AP_CAT_NAME, icon: AN_AP_CAT_ICON };
// 样本原文拿掉 Postgres 存不了的：NUL、落单的代理字元（成对的表情符号照留）；拿掉之后才打码（anSample，Task 16d）
const AN_SAMPLE_BAD = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

const AN_MSG_METHOD = '只接受 POST';
const AN_MSG_BAD = '看不懂这个请求';
// 快捷指令测试回应（用户 2026-12-02 定稿，12-28 换掉 KEY、PAUSED、OK 三句，逐字）
const AN_MSG_KEY = '密钥不对。到 App「自动记账」按「重新设定」，再做一次。';
const AN_MSG_LIMIT = '测试太多次了，一小时后再试。';
const AN_MSG_NO_TG = '连上了，不过你还没连 Telegram。先到 App 连好，才会开始自动记。';
const AN_MSG_PAUSED = '连上了，不过自动记账现在关着，到 App 打开就好。';
const AN_MSG_OK = '✅ 连上了。回记账就好。';
const AN_MSG_DOWN = '暂时连不上，等一下再试。';

// ---- 背景（Task 7）----
const AN_AI_MS = 8000;           // AI 硬上限：超过就改发「认不出」提醒
const AN_SEND_MS = 5000;         // 每次 sendMessage
const AN_NEAR_WAIT_MS = 1000;    // 同一则几乎同时到、第一则还没记好：第二则等一下再记（先走到的话，两则都会变成问、一笔都没直接记）
const AN_SEND_GAP_MS = 1000;     // 重试前等：第 2 次前 1 秒、第 3 次前 2 秒（每次多 1 秒）
const AN_SEND_TRIES = 3;         // 暂时失败（连不上／逾时、429、5xx）最多试几次（含第一次）
const AN_AI_SRC_MAX = 10;        // TNG 每人 24 小时 AI 次数
const AN_AI_USER_MAX = 30;       // 每人 24 小时 AI 记账次数（跟 bot 共用）：同 telegram-bot 的 TB_AI_USER_MAX（测试比对）
const AN_AI_SITE_MAX = 200;      // 全站 24 小时：同 telegram-bot 的 TB_AI_SITE_MAX（测试比对）
const AN_NOTICE_MAX = 3;         // 「认不出」这类提醒每人 24 小时最多几则（第 3 则加一句，之后不发；AN_NOTICE_SURE 的两种不算，Task 16e）
const AN_TAIL = ' · TNG 自动';
const AN_PUSH_MS = 5000;         // 每一台的推送（同卡包提醒）
const AN_PUSH_TTL = 86400;       // 手机没开机：推送服务替我们留 24 小时
const AN_JWTS: Map<string, { jwt: string; exp: number }> = new Map(); // 推送签章留着重用（Apple：一小时内不要重签）；同一个实例只有一把金钥
const AN_APP_URL = 'https://jizhang.adteoh.com/';
const AN_NAME_SHOW = 30;         // 问句里的商家／名字最多显示几个字（同 bot 显示备注）
const AN_CANCEL_WAIT_MS = 10000; // 商家取消（第二批 Task 16）：第一次找之前等（付款那则可能晚 1 秒才到、才记好）
const AN_CANCEL_WAIT2_MS = 20000;// 第一次找不到 → 再等这么久，放宽到 48 小时（AN_WINDOW_AT）找第二次
const AN_CANCEL_NEW_SEC = 600;   // 第一次只找这么多秒内新增的（10 分钟：找到的就是刚记的那笔）
// AI 只看得到这两个通用分类（用户 2026-12-03：不再把用户的分类名称送 AI，对应 App 新的同意文字）。
// 送 AI 的分类清单（anAskAi）、检查 AI 结果（botCheckExtraction）两处都只用它；AI 回的 category_id 不看（anRecognize）。
// 记哪个分类由 anBgUnknown 决定（支出 → TNG 专用分类、收入 → 后备收入分类）
const AN_AI_CATS: { id: string; name: string; kind: 'expense' | 'income' }[] = [
  { id: 'other', name: '其他', kind: 'expense' },
  { id: 'other_income', name: '其他收入', kind: 'income' },
];
// bot 讯息（用户 2026-12-02 定稿，逐字）。认不出：App 上没有认不出的数字，不叫用户去 App 看（整体审核 I-1）
const anMsgNotice = (amt: string) => `有一则 ${amt} 的 TNG 通知我看不懂，没记到，截图传给我就好。`;
const AN_MSG_NOTICE_MORE = '接下来再有看不懂的，我先不一则一则说了。';
const AN_MSG_LIMIT_WARN = 'TNG 自动记账突然收到很多通知，有点不对劲。如果不是你弄的，到 App「自动记账」按「停用」。';
// 充值失败、找得到自动记的话费（第二批 Task 13，用户答第 7 题逐字定稿）：按钮［撤销］（u:）［不用］（k:）
const anMsgTopupFail = (amt: string) => `TNG 那笔话费充值 ${amt} 没成功，已经自动记了，要撤销吗？`;
// 商家取消、找得到自动记的那笔（第二批 Task 16，用户 12-15 答 P3 逐字定稿；who＝「（那笔的备注）」，空的不带括号）：按钮同上
const anMsgPayCancel = (amt: string, who: string) => `TNG 那笔 ${amt}${who}被商家取消了，已经自动记了，要撤销吗？`;
// 待商家接收那笔记了之后、同家同金额的一般付款先问（第二批 Task 16b，用户 12-20 答 R3 逐字定稿；不带日期开头；
// amt、who 照待接收那笔，who＝「（那笔的备注）」，空的不带括号）：按钮［要记］［不用］（botAskKeyboard 'big'）
const anMsgPendingDup = (amt: string, who: string) => `TNG 那笔 ${amt}${who}已经记过了，这则像是同一笔，还要再记吗？`;
// 提醒（notice）的两句 TNG 新句（第二批 Task 16c，用户 12-20 逐字定稿；amt＝botFormatRM，没有按钮）：
// 商家取消、找不到对应的账（含找到的已删）或找账出错（R2：不再发「看不懂」那句）
const anMsgCancelMiss = (amt: string) => `TNG 有一笔 ${amt} 被商家取消了，我没对上是哪一笔。你记过的话，记得删掉。`;
// 因为「账户号码」或商家像电话才不自动记（用户另加的：也不发「看不懂…截图传给我」）
const anMsgHasNumber = (amt: string) => `TNG 有一笔 ${amt} 带账户或电话号码，我没自动记，要记的话自己记一下。`;
// 只有账户号码、有 RM 金额、钱字眼与扣钱字眼都没有（第二批 Task 16e，用户 12-20 答 U9 逐字定稿；amt＝botFormatRM，没有按钮；不叫截图）
const anMsgAcctOnly = (amt: string) => `有一则 TNG 通知 ${amt} 带账户号码，我没处理，是付款的话自己记一下。`;
// 一定发、不占每天 AN_NOTICE_MAX 则的提醒（第二批 Task 16e，用户 12-20 答 U2「两句都不占额度，一定发」）：取消对不上、带号码。
// 只写 event 'drop'（不写 'notice'，别的提醒的次数不会变多）、句子后面不接任何字（anBgNotice）
const AN_NOTICE_SURE: readonly AnTngNoticeMsg[] = ['tng_cancel', 'tng_number'];
// Apple Pay 的 bot 句子（第一批 Task 4；设计附录 A，用户 12-13 答 A7「照草稿」，逐字；退款、外币结尾统一「要的话自己记一下」）。
// 已记照 botRecordedText（结尾 AN_AP_TAIL，anSendRecorded）；先问的句子在 anBgAsked（TNG 的句型，「TNG」换成「Apple Pay」）。
// 三种提醒跟 TNG 共用每天 AN_NOTICE_MAX 则（svc_auto_event 'notice' 只按人数、不分来源），第 3 则加 AN_AP_MSG_NOTICE_MORE
// （用户 12-14 答第 14 题：退款、外币接「看不懂的」意思怪，改「这类通知」；只改 Apple Pay，TNG 认不出照旧 AN_MSG_NOTICE_MORE）。
// TNG 只有账户号码的提醒（第二批 Task 16e，有 msg 'tng_acct'）也占这 3 则、第 3 则也接 AN_AP_MSG_NOTICE_MORE（规则是「有 msg 就用这句」；
// 主控裁定：这句不是「看不懂」，接「看不懂的」意思怪）。取消对不上、带号码（AN_NOTICE_SURE）不占、不接句。
// 小轮 A4（用户 12-21 逐字定稿）：退款、外币、看不懂、只有账户号码四种都用「24 小时内…」这句（SQL 的 3 则是往前算 24 小时，不是过了半夜重来）
const anApMsgRefund = (amt: string) => `有一则 ${amt} 的 Apple Pay 退款通知，我没记，要的话自己记一下。`;
const anApMsgForeign = (amt: string) => `有一则 ${amt} 的 Apple Pay 付款不是马币，我没记，要的话自己记一下。`;
const AN_AP_MSG_UNCLEAR = '有一则 Apple Pay 通知我看不懂，没记到，截图传给我就好。';
// 油站加油前先扣的那笔（小轮 A3，用户逐字定稿；amt 照那笔账的金额）
const anMsgFuelHold = (amt: string): string => `这笔可能是油站加油前先扣的 ${amt}，加完油记得改成实际金额。`;
const AN_AP_MSG_NOTICE_MORE = '24 小时内再有这类通知，我就先不一则一则说了。';
const AN_AP_MSG_LIMIT_WARN = 'Apple Pay 自动记账突然收到很多通知，有点不对劲。如果不是你弄的，到 App「自动记账」按「停用」。';
const AN_RESERVE_WHY = ['src', 'user', 'site'];   // 日志只记这几个认得的原因

const anLog = (step: string, detail: string) => console.error(`[auto-notify] ${step}: ${detail}`);
// rpc 抛的讯息是自己写的固定文字（函数名＋状态码），可以记；其他错误一律只记「失败」
const anErr = (e: unknown) => (e instanceof Error && e.message.startsWith('rpc ') ? e.message : '失败');
const anReply = (status: number, obj: unknown) => json(status, obj, { 'Cache-Control': 'no-store' });
const anOk = () => anReply(200, { ok: true });
// 讯息回应：纯文字，body 就是那句话本身（快捷指令「显示提醒」直接显示）；照旧 no-store、不回 CORS 头
const anMsg = (status: number, msg: string) =>
  new Response(msg, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
// 暂时连不上：测试告诉用户；通知照样固定回应
const anDown = (isTest: boolean) => (isTest ? anMsg(503, AN_MSG_DOWN) : anOk());
const anNowSec = () => Math.floor(Date.now() / 1000);
const anSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const anCut = (s: string, n: number) => [...s].slice(0, n).join('');
// 带了标题或副标题（ti、st 有一个是字串；空字串也算带了，不是字串当没带）
const anHasTitle = (f: WpFields) => typeof f.ti === 'string' || typeof f.st === 'string';
// ti、st 的长度：不是字串当没带（合格）；是字串就要 ≤ 500 字（同 t，按字元算）
const anFieldOk = (v: unknown) => typeof v !== 'string' || [...v].length <= AN_TEXT_MAX;
// 带了标题／副标题时像不像验证码（Apple Pay：像的不记、不存样本，拆出来不是 none 都改发「看不懂」提醒、none 只写 event 'otp'；
// 不认得的来源：像的不存样本）：三格接起来看（验证码字样、数字可能分在不同格，审核 M-3），
// 正文单独也看一次（同以前：接起来后前面多了字，TNG 整句的排法可能就对不上）
const anOtpish = (f: WpFields) => tngParse(wpDedupeText(f)).type === 'otp' || tngParse(f.t).type === 'otp';

export async function handleAutoNotify(req: Request, deps: AnDeps): Promise<Response> {
  const mode = { test: false };
  let release = () => {};
  const after = new Promise<void>((resolve) => { release = resolve; });
  try {
    return await anFlow(req, deps, mode, after);
  } catch {
    anLog('意外错误', '失败');
    return anDown(mode.test);
  } finally {
    setTimeout(release, 0);   // 让出一轮：先把回应交给平台，推送才开始；中途出错也一定放行
  }
}

async function anFlow(req: Request, deps: AnDeps, mode: { test: boolean }, after: Promise<void>): Promise<Response> {
  // ---- 入口检查（不查资料库）----
  if (req.method !== 'POST') return anMsg(405, AN_MSG_METHOD);
  if (!anIsJson(req.headers.get('Content-Type'))) return anMsg(400, AN_MSG_BAD);
  const input = await anReadJson(req);
  if (!input || input.v !== 1) return anMsg(400, AN_MSG_BAD);
  if (input.test !== undefined && typeof input.test !== 'boolean') return anMsg(400, AN_MSG_BAD);
  const isTest = input.test === true;
  if (!isTest && typeof input.t !== 'string') return anMsg(400, AN_MSG_BAD);
  mode.test = isTest;
  // 密钥格式不对 → 401，不叫任何 rpc（autoKeyHash 只在格式对了才叫）
  if (!autoKeyOk(input.k)) return anMsg(401, AN_MSG_KEY);

  let base: string;
  let key: string;
  let bot: string | undefined;
  let aiKey: string | undefined;
  let vapid: string | undefined;
  try {
    base = deps.env('SUPABASE_URL') ?? '';
    key = secretKey(deps.env);
    if (!base) throw new Error('缺设定');
    bot = deps.env('TELEGRAM_BOT_TOKEN');
    aiKey = deps.env('ANTHROPIC_API_KEY');
    vapid = deps.env('VAPID_PRIVATE_KEY') || undefined;
  } catch {
    anLog('设定', '缺 SUPABASE_URL 或 secret key');
    return anDown(isTest);
  }
  // 回传 null 的函数 PostgREST 会送 "null"；空内容一律当异常（不能把空内容当成「查不到钥匙」回 401）
  const call = (name: string, args: unknown, ms = AN_RPC_MS) => rpc(deps.fetch, base, key, name, args, ms, { emptyOk: false });

  // ---- 认人＋限流（SQL 一起做）----
  // 来源：含 tng → 'tng'；空的／没带 → 也当 TNG（event 带 src_raw ''）；整个等于钱包 App 的名称 → 'applepay'；
  // 其他 → null（只写 event 'unsupported'）
  const srcKind = autoSrc(input.src);
  const src: AnSrc | null = srcKind === 'other' ? null : srcKind === 'applepay' ? 'applepay' : AN_SRC;
  let who: AnWho | null;
  try {
    const r = await call('svc_auto_begin', { p_key_hash: await autoKeyHash(input.k), p_test: isTest, p_src: src });
    if (r === null) return anMsg(401, AN_MSG_KEY);
    who = anWhoOf(r);
    if (!who) throw new Error('rpc svc_auto_begin 失败：回传格式不对');
  } catch (e) {
    // 包括 55P03（同一人突发多则、排队超过 3 秒）：是暂时错误，绝不能当成「密钥不对」
    anLog('begin', anErr(e));
    return anDown(isTest);
  }

  const rawSrc = typeof input.src === 'string' ? anCut(tngNormalize(input.src), AN_SRC_RAW_MAX) : '';
  const s: AnState = {
    deps, base, key, bot, aiKey, call, who, src,
    srcRaw: isTest ? null : srcKind === 'missing' ? '' : srcKind === 'other' ? rawSrc : null,
    sampleSrcRaw: srcKind === 'missing' ? '' : rawSrc,
    nowSec: deps.nowSec ?? anNowSec, after, vapid,
  };

  // ---- 测试 ----
  if (isTest) {
    if (who.limited) return anMsg(429, AN_MSG_LIMIT);   // 'limited' event 由 begin 写
    await anEvent(s, 'test');
    const msg = who.tg === null && !vapid ? AN_MSG_NO_TG : who.paused !== null ? AN_MSG_PAUSED : AN_MSG_OK;
    return anMsg(200, msg);
  }

  // ---- 通知 ----
  // ti（标题）、st（副标题）可有可无：不是字串当没带（wpLines／wpSampleText 都不看非字串）；只有 Apple Pay
  // 与「不认得的来源」的样本会用到，TNG 不看
  await anNotify(s, { ti: input.ti, st: input.st, t: input.t as string }, input.at);
  return anOk();
}

async function anNotify(s: AnState, f: WpFields, at: unknown): Promise<void> {
  const { who } = s;
  const t = f.t;
  const now = s.nowSec();
  // 超过次数：不处理（'limited' event 由 begin 写，每小时最多一笔）；warn 时请背景用 bot 提醒（每天最多一次）
  if (who.limited) {
    if (who.warn && (who.tg !== null || s.vapid)) anHandOff(s, { kind: 'limit_warn', tg: who.tg }, anCtxOf(s, who.tg, [], botToday(now)));
    return;
  }
  if (who.paused !== null) return await anEvent(s, 'paused');
  // 没连 Telegram：有推送金钥就照记、只走 App（tg 一路是 null）；没有金钥照旧不记
  if (who.tg === null && !s.vapid) return await anEvent(s, 'no_tg');
  const tg = who.tg;
  const len = [...t].length;
  const textOk = len >= 1 && len <= AN_TEXT_MAX;
  const atSec = autoAtSec(at, now);

  // 来源不认得：只记 event（不记、不比对、不送 AI）；试用期样本照存（像验证码的绝不存）。
  // 带了标题／副标题（ti、st 有一个是字串）→ 存「标题／副标题／正文」三段（iOS 送来的钱包名称跟 autoSrc 的清单不同时，
  // 第一笔样本才看得到卡名、店名在哪一格，审核 I-4）；拆出来没有像钱的数字（none，金额全是 0.00 的也是）的不存（用户答 A9：只留有金额的）。
  // 没带 → 照旧只存正文（TNG 旧快捷指令不变）。像不像验证码：带了的三格接起来看（anOtpish），没带的照旧只看正文
  if (s.src === null) {
    await anEvent(s, 'unsupported');
    if (who.keep_samples && textOk) {
      if (!anHasTitle(f)) {
        if (tngParse(t).type !== 'otp') await anSample(s, t, atSec, 'unsupported');
      } else if (!anOtpish(f) && wpParse(f).type !== 'none') {
        await anSample(s, wpSampleText(f), atSec, 'unsupported');
      }
    }
    return;
  }
  // 选哪边先问、不等它：记完账、交给背景时多半早就回来了，Telegram 讯息不会晚
  if (s.vapid) anRoute(s);
  // Apple Pay 的正文可以是空的，长度自己检查（anNotifyWallet）；TNG 照旧要 1–500 字
  if (s.src === 'applepay') return await anNotifyWallet(s, f, tg, atSec, now);
  // t 要先确认是 1–500 字的字串，才正规化、算 hash
  if (!textOk) return await anEvent(s, 'unknown');

  const parsed = tngParse(t);
  if (parsed.type === 'otp') return await anEvent(s, 'otp');   // 不存样本
  if (parsed.type === 'drop') {
    await anEvent(s, 'drop');
    if (who.keep_samples) await anSample(s, t, atSec, 'drop');
    return;
  }

  const norm = tngNormalize(t);
  const window = atSec === null ? AN_WINDOW_NO_AT : AN_WINDOW_AT;   // 有带到秒的通知时间 48 小时，没有就 30 秒
  const hash = await autoDedupeHash(norm, atSec);
  const day = botToday(atSec ?? now);    // 账的日期：通知的马来西亚当天
  const today = botToday(now);            // 现在的马来西亚当天（给 bot 讯息与 AI 提示）

  if (parsed.type === 'pay') {
    // TNG 付款（支付、汇款、「付款」页扫码扣款、RFID 扣款、充话费、待商家接收）一律记进 TNG 专用分类（2026-12-02）：不套关键词、不叫 AI 猜分类（跟 Apple Pay 共用 anPay）。
    // 待商家接收（第二批 Task 16）：照付款记；记好或先问之后登记记号 K（anPendingKey，claimKey）。
    // 一般付款（付款①–⑦，第二批 Task 16b）：记账前用同一个 K（同金额、备注的比对名相同）查待接收那笔（pendingKey，anPay 里查）；
    // 待接收那则自己不查（同一家同金额连付两次待接收，第二次照记）。
    // K 用备注的比对名算（anNoteKey，Task 16f：结尾的点、空格、大小写不算）；比对名是空的（备注是空的、或只有点和空白）
    // → 不登记、不查：备注是空的，SQL 会报「参数不合格」（只收 1–500 字）；备注不空但比对式是空的，SQL 回 null。
    // 两种都查不到，结果一样是照记
    const note = tngSafeNote(parsed.merchant);
    const key = anNoteKey(note) === '' ? null : await anPendingKey(parsed.amountMinor, note);
    return await anPay(s, tg, {
      def: AN_TNG_AUTO, mode: 'auto', reason: null, amountMinor: parsed.amountMinor, note,
      hash, window, day, today, sampleText: who.keep_samples ? t : null, result: 'pay', atSec, nearText: norm,
      ...(key === null ? {} : parsed.pending === true ? { claimKey: key } : { pendingKey: key }),
    });
  }

  if (parsed.type === 'transfer_in') {
    // 收到转账一律先问（不套关键词、不叫 AI）；分类读不到 → 'other_income'
    let cats: BotCat[] = [];
    try {
      const c = await anCats(s, tg);
      if (c === null) return await anEvent(s, 'no_tg');
      cats = c;
    } catch (e) {
      anLog('categories', anErr(e));
    }
    const name = tngSafeNote(parsed.name);
    const out = await anRecord(s, tg, {
      p_user: who.user, p_src: AN_SRC, p_hash: hash, p_window_sec: window,
      p_mode: 'ask', p_kind: 'income', p_amount_minor: parsed.amountMinor, p_category_id: botFallbackCategory(cats, 'income'),
      p_occurred_on: day, p_note: name, p_big_minor: AN_BIG_MINOR,
    });
    if (!out || out.status === 'dup') return;
    if (out.status === 'gone') return await anGone(s, out.why);
    const ctx = anCtxOf(s, tg, cats, today);
    if (out.status === 'asked') {
      anHandOff(s, { kind: 'asked', user: who.user, tg, eventId: out.eventId, reason: 'income', pending: out.pending, similar: out.similar, who: name }, ctx);
    } else {
      // 防御用：'ask' 模式 SQL 一律先问、不会回 recorded；万一回了照「已记」交背景（不无声消失）
      anHandOff(s, { kind: 'recorded', user: who.user, tg, eventId: out.eventId, tx: out.tx, merchant: name }, ctx);
    }
    if (who.keep_samples) await anSample(s, t, atSec, 'transfer_in');
    return;
  }

  if (parsed.type === 'topup_unsure') {
    // TNG 分不出的充值（第二批 Task 11）：一律先问（ask）、不叫 AI，记进 TNG 专用分类。
    // Task 13（用户答第 3 题）：备注＝TNG_TOPUP_NAME（「话费充值」：按［要记］就照话费充值记，telegram-bot 现有的 confirm 照备注写账）；
    // 问句用 reason 'topup'（anBgAsked，用户逐字定稿，不带备注括号）；样本 result 照旧 'unsure'。
    // 一定要在下面的 claim 之前：anPay 不 claim、靠 record 的 p_hash 去重，先 claim 的话去重表已经登记了，record 会把它当成重复、一次都不问
    return await anPay(s, tg, {
      def: AN_TNG_AUTO, mode: 'ask', reason: 'topup', amountMinor: parsed.amountMinor, note: TNG_TOPUP_NAME,
      hash, window, day, today, sampleText: who.keep_samples ? t : null, result: 'unsure', atSec,
    });
  }

  if (parsed.type === 'topup_failed') return await anTopupFailed(s, tg, parsed.amountMinor, hash, window, today, t, atSec);
  if (parsed.type === 'pay_cancelled') return await anPayCancelled(s, tg, parsed.amountMinor, hash, window, today, t, atSec);

  // ---- 认不出、带号码（第二批 Task 16c 并进这段）、只有账户号码（Task 16e）：先登记去重（claim，原文 hash），new 才往下 ----
  const claim = await anClaim(s, tg, hash, window);
  if (claim === null || claim === 'dup') return;            // 出错已写 'error'；dup 由 claim 写 event
  if (claim !== 'new') return await anGone(s, claim.why);
  if (parsed.type === 'has_number') {
    // 带账户或电话号码（用户 12-20）：样本 'has_number' → 交背景提醒 tng_number（「…带账户或电话号码，我没自动记…」）。
    // 不叫 AI（就算 ai_ok：号码不送 AI）、不 record、不读分类；event 由背景写（Task 16e 起写 'drop'：不占每天 3 则、一定发）
    if (who.keep_samples) await anSample(s, t, atSec, 'has_number');
    anHandOff(s, { kind: 'notice', user: who.user, tg, rmMinor: parsed.amountMinor, msg: 'tng_number' }, anCtxOf(s, tg, [], today));
    return;
  }
  if (parsed.type === 'acct_only') {
    // 只有账户号码、有 RM 金额、钱字眼与扣钱字眼都没有（Task 16e，用户 12-20 答 U9；有扣钱字眼的是 has_number，修正第 1 轮）：
    // 样本 'acct_only'（照样打码）→ 交背景提醒 tng_acct
    // （「有一则 TNG 通知 RM … 带账户号码，我没处理…」）。不叫 AI（就算 ai_ok）、不 record、不读分类；
    // event 由背景写（'notice'，照旧占每天 3 则）
    if (who.keep_samples) await anSample(s, t, atSec, 'acct_only');
    anHandOff(s, { kind: 'notice', user: who.user, tg, rmMinor: parsed.amountMinor, msg: 'tng_acct' }, anCtxOf(s, tg, [], today));
    return;
  }
  if (who.keep_samples) await anSample(s, t, atSec, 'unknown');
  if (parsed.rmMinor !== null && parsed.moneyish && who.ai_ok) {
    let cats: BotCat[] | null = null;
    try {
      cats = await anCats(s, tg);
      if (cats === null) return await anEvent(s, 'no_tg');
    } catch (e) {
      anLog('categories', anErr(e));   // 读不到分类 → 不叫 AI，改发提醒（U-2）
    }
    if (cats) {
      // 完整的分类清单交给背景：AI 看不到它（只送两个通用分类 AN_AI_CATS），背景只拿它挑后备分类、写讯息
      anHandOff(s, { kind: 'ai_unknown', user: who.user, tg, text: norm, rmMinor: parsed.rmMinor, hash, window, occurredOn: day },
        anCtxOf(s, tg, cats, today));
      return;
    }
  }
  if (parsed.rmMinor !== null) {
    anHandOff(s, { kind: 'notice', user: who.user, tg, rmMinor: parsed.rmMinor }, anCtxOf(s, tg, [], today));
    return;
  }
  await anEvent(s, 'unknown');
}

// 付款（anPay 的参数）：def＝记进哪个专用分类；mode 'auto'（大额、相似由 SQL 决定先问）／'ask'（一律先问）；
// reason＝交背景的问句要显示的原因（null＝照 rpc 的 big／similar；'unsure'＝Apple Pay 排法对不上；'topup'＝TNG 分不出的充值；
// 'pending_dup'＝待商家接收那笔已经记过，anPay 查到那笔时自己改）；
// note＝备注（也当 job 的 merchant／who）；
// sampleText＝试用期样本要存的字（null＝不存）、result＝样本的 p_result；
// claimKey（第二批 Task 16，选填）＝TNG 待商家接收那笔的记号 K：record 回 recorded／asked 之后登记（anPendingClaim），其他付款不带；
// 备注的比对名是空的（Task 16f）也不带；
// pendingKey（第二批 Task 16b，选填）＝同一个 K：只有 TNG 一般付款（付款①–⑦、备注的比对名不是空的，Task 16f）带，记账前查待接收那笔（anPendingTx）；
// Apple Pay、分不出的充值、待接收那则自己不带（不查）；
// similar（第二批 Task 16b，选填）＝查到的那笔（待接收、或两分钟内同样的字；anPay 自己填），交背景时优先用它（没有才用 rpc 回的）；
// nearText（v5.6 第 2 段，选填）＝去重用的那份字：本来会直接记的才带，记账前查两分钟内是不是来过一样的（anNear）；
// hold（小轮 A3，选填）＝像油站加油前先扣的那笔（wpFuelHold，只有 Apple Pay 带；真的直接记了才交给背景，先问的不带）
type AnPayIn = {
  def: AnAutoDef; mode: 'auto' | 'ask'; reason: 'unsure' | 'topup' | 'pending_dup' | 'similar' | null; amountMinor: number; note: string;
  why?: 'declined' | 'card' | null;   // 'unsure' 分细（v5.1，只给 App）
  hash: string; window: number; day: string; today: string; sampleText: string | null; result: string; atSec: number | null;
  claimKey?: string;
  pendingKey?: string;
  similar?: AnTx | null;
  nearText?: string;
  hold?: boolean;
};

// 付款（TNG 支付／汇款／扫码扣款／RFID 扣款／充话费、TNG 分不出的充值（先问）、Apple Pay 直接记与先问）：只记支出、不套关键词、不叫 AI 猜分类。
// TNG 与 Apple Pay 共用这一段（同步段拿专用分类只有这一个呼叫点，分类代号、名字、图示由 p.def 决定）。
// 同时做两件事：拿专用分类（没有就替这个人建，逾时 4 秒）、读分类（bot 讯息用名字、判断有没有连 Telegram，逾时 2 秒）；
// 带 pendingKey 的（TNG 一般付款，第二批 Task 16b）再一起查待商家接收那笔（anPendingTx，逾时 2 秒）；
// 带 nearText 的（本来会直接记的）再一起查两分钟内是不是来过一样的字（anNear，逾时 2 秒），四个并行。
// 最坏要等 4 秒（以前 2 秒）。专用分类在去重与记账之前就建：重复通知、记账出错、先问后按［不用］都可能留下空分类（无害）。
// 读分类回 null（没连接）→ 当 no_tg、不记、不问（查到待接收那笔也一样）；读不到（出错）→ 照记（U-2）。
// 查到待接收那笔（记号还在、账也还在、没删）→ 不直接记，改成先问：mode 'ask'、reason 'pending_dup'、similar＝那笔、样本 'pay_dup'
// （用户 12-15 答 P3、12-20 答 R3）；查不到（null、已删）→ 照旧；查询出错、逾时、格式不对 → 只记固定日志、照旧
// （宁可多记一笔让用户按撤销，也不要漏记）。已知：K 登记逾时时服务器可能其实已登记（d887063），读到的结果只会是「多问一次」；
// K 真的没登记成功时，之后的成功通知会照记第二笔（按撤销就好；不重试，免得同步段再多等 2 秒）。
// 两分钟内来过一样的字（v5.6 第 2 段：同一则通知送两次、时间差一两秒，去重认不出来）→ 改成先问：reason 'similar'、similar＝那笔
// （还没记好、没记成都是 null，等 1 秒让第一则先记，照样问）；出错、逾时、格式不对 → 只记固定日志、照记。待接收那笔也对上的话照 'pending_dup'。
// 专用分类不能用（用户删了、不是支出、格式不对、出错、逾时）→ 后备分类（「其他」，没有就第一个支出分类）。
// 不 claim：record 自己用 p_hash 登记去重；dup、gone、出错都不存样本
async function anPay(s: AnState, tg: number | null, p: AnPayIn): Promise<void> {
  const { who } = s;
  const [autoR, catsR, dupR, nearR] = await Promise.allSettled([
    anAutoCat(s.call, who.user, p.def), anCats(s, tg),
    p.pendingKey === undefined ? null : anPendingTx(s, p.pendingKey, p.amountMinor, p.note),
    p.nearText === undefined ? null : anNear(s, p.nearText, p.amountMinor),
  ]);
  if (catsR.status === 'fulfilled' && catsR.value === null) return await anEvent(s, 'no_tg');
  if (catsR.status === 'rejected') anLog('categories', anErr(catsR.reason));
  if (dupR.status === 'rejected') anLog('pending_tx', anErr(dupR.reason));
  if (nearR.status === 'rejected') anLog('near', anErr(nearR.reason));
  if (dupR.status === 'fulfilled' && dupR.value !== null) {
    p = { ...p, mode: 'ask', reason: 'pending_dup', similar: dupR.value, result: 'pay_dup' };
  } else if (nearR.status === 'fulfilled' && nearR.value !== null) {
    if (nearR.value.tx === null) await (s.deps.sleep ?? anSleep)(AN_NEAR_WAIT_MS);
    p = { ...p, mode: 'ask', reason: 'similar', similar: nearR.value.tx };
  }
  const auto = autoR.status === 'fulfilled' ? autoR.value : null;   // anAutoCat 不会 throw
  const cats = catsR.status === 'fulfilled' && catsR.value ? catsR.value : [];
  // 读到的分类里还没有它（第一次建、跟读分类同时发生；或读分类失败）→ 补进去，bot 讯息才写得出名字（不然是「未分类」）
  if (auto && !cats.some((c) => c.id === auto.id)) cats.push(auto);
  const categoryId = auto ? auto.id : botFallbackCategory(cats, 'expense');
  const out = await anRecord(s, tg, {
    p_user: who.user, p_src: s.src, p_hash: p.hash, p_window_sec: p.window,
    p_mode: p.mode, p_kind: 'expense', p_amount_minor: p.amountMinor, p_category_id: categoryId,
    p_occurred_on: p.day, p_note: p.note, p_big_minor: AN_BIG_MINOR,
  });
  if (!out || out.status === 'dup') return;
  if (out.status === 'gone') return await anGone(s, out.why);
  const ctx = anCtxOf(s, tg, cats, p.today);
  if (out.status === 'recorded') {
    // 'ask' 模式 SQL 一律先问、不会回 recorded；万一回了照「已记」交背景（不无声消失）
    anHandOff(s, {
      kind: 'recorded', user: who.user, tg, eventId: out.eventId, tx: out.tx, merchant: p.note, ...(p.hold ? { hold: true as const } : {}),
    }, ctx);
  } else {
    anHandOff(s, {
      kind: 'asked', user: who.user, tg, eventId: out.eventId, reason: p.reason ?? out.reason,
      pending: out.pending, similar: p.similar ?? out.similar, who: p.note, ...(p.why ? { why: p.why } : {}),
    }, ctx);
  }
  // 待商家接收（Task 16）：记好或先问才登记 K（dup、gone、出错在上面已经返回，不登记）
  if (p.claimKey !== undefined) await anPendingClaim(s, tg, p.claimKey);
  if (p.sampleText !== null) await anSample(s, p.sampleText, p.atSec, p.result);
}

// 待商家接收那笔的记号 K（第二批 Task 16）：金额（仙）＋备注的比对名（备注就是记进账的那个字、已过 tngSafeNote，
// Task 16f 起再过 anNoteKey；登记与查都经过这里）算 hash、不带时间。比对名是空的不要叫（呼叫端先挡）。
// 开头放 NUL 字元：TNG、Apple Pay 的原文正规化后都拿掉控制字元，不可能跟原文的去重 hash 撞（方案审核建议 5）。
// 原始码里一律用 String.fromCharCode(0) 写，不写跳脱字（测试锁着、档里不能有真的 NUL 字元）
function anPendingKey(amountMinor: number, note: string): Promise<string> {
  return autoDedupeHash(String.fromCharCode(0) + 'tng-pending\n' + amountMinor + '\n' + anNoteKey(note), null);
}

// 备注的比对名（第二批 Task 16f，用户 12-20 答 U8）：记号 K 与 svc_auto_pending_tx 比备注时，结尾的「.」、空格、大小写不算
// （「FAKE SDN. BHD.」「FAKE SDN. BHD」「fake sdn. bhd」对得上；中间的点照算：「SDN. BHD」跟「SDN BHD」对不上）。三步、照这个顺序：
// ①英文大写 A–Z 逐字换成 a–z（不用 toLowerCase：它还会改带点大写 I、开尔文符号等非 ASCII 字，SQL 的 translate 不会）；
// ②拿掉半形空格、tab、LF、CR 这四种（不用 \s：它还会拿掉不换行空格、全形空格、VT、FF，SQL 不会；商家名已过 tngNormalize，
//   别种空白已变半形空格）；所有位置的都拿（主控裁定：只差空格的两家同金额会先问一次，不会漏记）；
// ③拿掉结尾的「.」（一个或几个；在拿掉空白之后：「FAKE. .」→「fake」）。
// 跟 supabase/sql/10-auto-topup.sql 的比对式 rtrim(translate(x, 'A–Z' || chr(32) || chr(9) || chr(10) || chr(13), 'a–z'), '.')
// 规则一样（改一边要两边一起改；tests/sql-auto-topup.test.js 照 SQL 字表逐例对照）。结果是空字串 → 呼叫端不登记、不查。
// export 只为了让测试直接测（原始档与打包档），程式里没有别的档用它
export function anNoteKey(note: string): string {
  return note
    .replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32))
    .replace(/[ \t\n\r]/g, '')
    .replace(/\.+$/, '');
}

// 登记记号 K（第二批 Task 16）：svc_auto_claim（p_hash K、30 秒窗口）。不用 anClaim：它出错会写 'error'，这里账已经记了。
// 回 new、dup（SQL 另写一笔 dup event，已知小事）、gone（主控裁定：不写 event、不记日志）都不用再做什么；
// 出错、格式不对 → 只记固定日志。
// 逾时用 AN_READ_MS（2 秒，整段审核 M-1）：K 由 Task 16b 的 anPendingTx 读，这次登记不到只是之后同家同金额的付款会照记（不先问）；
// 它在同步段、账已经记好，用 2 秒让同步段最坏少等 2 秒。2 秒比 SQL 的 lock_timeout 3 秒短：这边逾时时
// 服务器可能还是登记成功，只是多记一行固定日志（之后读到的结果只会是「多问一次」）
async function anPendingClaim(s: AnState, tg: number | null, k: string): Promise<void> {
  try {
    const r = await s.call(anTgFn('svc_auto_claim', tg), { p_user: s.who.user, ...anTgArg(tg), p_hash: k, p_window_sec: AN_PENDING_CLAIM_SEC }, AN_READ_MS);
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    if (o.status !== 'new' && o.status !== 'dup' && o.status !== 'gone') throw new Error('rpc svc_auto_claim 失败：回传格式不对');
  } catch (e) {
    anLog('pending_claim', anErr(e));
  }
}

// 查待商家接收那笔（第二批 Task 16b）：svc_auto_pending_tx（p_hash＝K，同金额、备注的比对名相同）——记号还在（48 小时内）、
// 账也还在（这个人自动记的 TNG 支出、同金额、备注用比对式比（Task 16f：SQL 两边都过，规则同 anNoteKey）、没删）才回那笔，
// 否则 null（SQL 两个都看）。p_note 照旧传原备注（SQL 自己过比对式）。只读，逾时 AN_READ_MS（2 秒）。
// 回 null 或已删（防御）→ null；回传格式不对 → throw（rpc 出错、逾时也 throw）：anPay 只记固定日志、照记
async function anPendingTx(s: AnState, k: string, amountMinor: number, note: string): Promise<AnTx | null> {
  const r = await s.call('svc_auto_pending_tx', { p_user: s.who.user, p_hash: k, p_amount_minor: amountMinor, p_note: note }, AN_READ_MS);
  if (r === null) return null;
  if (!anTxOk(r)) throw new Error('rpc svc_auto_pending_tx 失败：回传格式不对');
  return r.deleted === true ? null : r;
}

// 两分钟内是不是来过一样的字（svc_auto_near，18-auto-friends.sql；没来过的话它顺便登记这一次）：text＝去重用的那份字、不带时间。
// 没有 → null；有 → { tx }：上一次记的那笔（还没记好、没记成、已删 → null）。只为了「直接记以前先问一句」，出错、逾时、格式不对都 throw、照记
async function anNear(s: AnState, text: string, amountMinor: number): Promise<{ tx: AnTx | null } | null> {
  const r = await s.call('svc_auto_near', { p_user: s.who.user, p_src: s.src, p_hash: await autoDedupeHash(text, null), p_amount_minor: amountMinor }, AN_READ_MS);
  const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
  if (o.near === false) return null;
  if (o.near !== true || (o.tx !== null && !anTxOk(o.tx))) throw new Error('rpc svc_auto_near 失败：回传格式不对');
  return { tx: o.tx === null || o.tx.deleted === true ? null : o.tx };
}

// ---- TNG 充值失败（第二批 Task 13，用户答第 7 题）----
// 先 claim 去重（同一则重送只问一次）→ 样本 'topup_fail' → svc_auto_topup_tx 找这个人 48 小时内自动记的、同金额、
// 备注「话费充值」的那笔（只读，逾时 4 秒）→ event 'drop'（找到、找不到都是：这则通知本身不记账）。
// 找得到而且没删 → 交背景问要不要撤销；找不到（null）＝照旧略过。不 record、不叫 AI、不读分类。
// rpc 出错、回传格式不对 → 只记固定日志＋event 'error'（不发问句）；claim 之后出错，这则不会再问（重送是 dup，已知限制）
async function anTopupFailed(
  s: AnState, tg: number | null, amountMinor: number, hash: string, window: number, today: string, t: string, atSec: number | null,
): Promise<void> {
  const claim = await anClaim(s, tg, hash, window);
  if (claim === null || claim === 'dup') return;            // 出错已写 'error'；dup 由 claim 写 event
  if (claim !== 'new') return await anGone(s, claim.why);
  if (s.who.keep_samples) await anSample(s, t, atSec, 'topup_fail');
  let tx: AnTx | null;
  try {
    const r = await s.call('svc_auto_topup_tx', { p_user: s.who.user, p_amount_minor: amountMinor, p_note: TNG_TOPUP_NAME }, AN_RPC_MS);
    if (r === null) tx = null;
    else if (anTxOk(r)) tx = r;
    else throw new Error('rpc svc_auto_topup_tx 失败：回传格式不对');
  } catch (e) {
    anLog('topup_tx', anErr(e));
    return await anEvent(s, 'error', AN_ERR_EVENT_MS);
  }
  await anEvent(s, 'drop');
  if (tx !== null && tx.deleted !== true) anHandOff(s, { kind: 'topup_fail', user: s.who.user, tg, tx }, anCtxOf(s, tg, [], today));
}

// ---- TNG 商家取消（第二批 Task 16，用户 12-15 答 P3）----
// 先 claim 去重（同一则重送只处理一次）→ 样本 'pay_cancel' → 交背景 pay_cancel（背景等一下再找刚自动记的同金额付款，anBgPayCancel）。
// 同步段不找账、不写 event（event 由背景写：一则通知一笔）；不 record、不叫 AI、不读分类
async function anPayCancelled(
  s: AnState, tg: number | null, amountMinor: number, hash: string, window: number, today: string, t: string, atSec: number | null,
): Promise<void> {
  const claim = await anClaim(s, tg, hash, window);
  if (claim === null || claim === 'dup') return;            // 出错已写 'error'；dup 由 claim 写 event
  if (claim !== 'new') return await anGone(s, claim.why);
  if (s.who.keep_samples) await anSample(s, t, atSec, 'pay_cancel');
  anHandOff(s, { kind: 'pay_cancel', user: s.who.user, tg, amountMinor }, anCtxOf(s, tg, [], today));
}

// ---- Apple Pay（钱包 App 的通知；第一批 Task 3，设计 §5.3、§5.4）----
// 标题、副标题、正文交给 wpParse 拆；不套关键词、不叫 AI（ai_ok 不看）：
//   pay    → 照 TNG 付款（auto：大额、相似由 SQL 先问），备注「店名 · 卡名 · 地点」（地点见 wpSplitPlace，没有就不接）；店名过完 tngSafeNote 是空的 → 当 unsure
//   unsure → 一律先问（ask），备注只放猜的店名与它后面的地点（排法对不上时卡名不可靠，不放）
//   （pay、unsure 都记进「Apple Pay 自动」分类、不 claim：record 自己去重）
//   refund／foreign／unclear → 先 claim 去重，new 才交背景发提醒（notice 带 msg；外币另带 amountText）
//   none（卡片加好了、票券…；金额全是 0.00 的加卡验证也是，用户 12-14 第 12 题）→ 只写 event 'unknown'：不发讯息、不存样本
//   三段像验证码（anOtpish）→ 一律不记、不存样本（第一批 Task 4 Step 0）：拆不出任何像钱的东西（none）→ 只写 event 'otp'（同 TNG）；
//     拆出来不是 none（pay／unsure／refund／foreign／unclear）→ 先 claim、交背景「看不懂」提醒（审核修正 I-1＋df9a44c：验证码规则会误中真付款）
// 去重 hash：所有行正规化后用换行接起来（wpDedupeText）＋通知时间；有秒 48 小时、没秒 30 秒（同 TNG）。
// 样本：有 keep_samples、三格接起来不像验证码（anOtpish，同 TNG 的规则）、不是 none 才存「标题／副标题／正文」三段（wpSampleText）。
// 暂停、超限（没有推送金钥时还有没连 Telegram）在 anNotify 开头已经挡过（event 的来源是 'applepay'）
async function anNotifyWallet(s: AnState, f: WpFields, tg: number | null, atSec: number | null, now: number): Promise<void> {
  const { who } = s;
  // t ≤ 500 字、可以是空的（卡名、店名、金额可能全在标题、副标题，审核 I-1）；ti、st 是字串的话也各 ≤ 500 字（设计 §14）；
  // 三格合起来至少要有一行（都是空的、只有空白 → 'unknown'）
  if (!anFieldOk(f.t) || !anFieldOk(f.ti) || !anFieldOk(f.st) || wpLines(f).length === 0) return await anEvent(s, 'unknown');
  const parsed = wpParse(f);
  // 像验证码（三段任何一段，anOtpish）：一律不记、不存样本（第一批 Task 4 Step 0，主控 12-13 裁定：以前会照样记，备注还带着验证码）。
  // 拆得出任何像钱的东西（pay／unsure／refund／foreign／unclear）→ 下面先 claim、改发「看不懂」提醒（审核修正 I-1 做法 A，
  // 外币、看不懂是主控 12-13 再放宽：验证码规则会误中真付款，例如店名有 KOD／TAC／OTP 又接 4–8 位数字，不能默默丢掉；
  // 提醒不带金额、店名、卡名，讯息里不会出现验证码数字）；拆不出任何像钱的东西（none）才照 TNG 只写 event 'otp'（不 claim、不交背景）
  const otpish = anOtpish(f);
  if (otpish && parsed.type === 'none') return await anEvent(s, 'otp');
  if (parsed.type === 'none') return await anEvent(s, 'unknown');
  const window = atSec === null ? AN_WINDOW_NO_AT : AN_WINDOW_AT;
  const flat = wpDedupeText(f);
  const hash = await autoDedupeHash(flat, atSec);
  const day = botToday(atSec ?? now);    // 账的日期：通知的马来西亚当天
  const today = botToday(now);            // 现在的马来西亚当天（给 bot 讯息）
  // 像验证码的不存样本（样本是原文，绝不能存到验证码）
  const sampleText = who.keep_samples && !otpish ? wpSampleText(f) : null;

  if (!otpish && (parsed.type === 'pay' || parsed.type === 'unsure')) {
    // 备注（用户答 A4、审核 r3 I9；地点移到最后：用户 12-21 答小轮题 2）：「店名 · 卡名 · 地点」。
    // 店名、卡名各自先过 tngSafeNote，空的不接（不加「 · 」），连地点接起来整个再过一次（去网址、截到 500、不切开表情符号）；
    // 先问的（排法对不上）不放卡名；店名过完是空的 → 备注空的（地点也不放）、照旧先问
    const split = wpSplitPlace(parsed.merchant);
    const merchant = tngSafeNote(split.name);
    const card = parsed.type === 'pay' ? tngSafeNote(parsed.card) : '';
    const sure = parsed.type === 'pay' && merchant !== '';
    const note = merchant === '' ? '' : tngSafeNote([merchant, card, split.place].filter((x) => x !== '').join(' · '));
    return await anPay(s, tg, {
      def: AN_AP_AUTO, mode: sure ? 'auto' : 'ask', reason: sure ? null : 'unsure', amountMinor: parsed.amountMinor, note,
      hash, window, day, today, sampleText, result: sure ? 'pay' : 'unsure', atSec,
      hold: sure && wpFuelHold(split.name, parsed.amountMinor), why: sure ? null : wpUnsureWhy(f), ...(sure ? { nearText: flat } : {}),
    });
  }

  // 退款／外币／看不懂（含像验证码而且拆出来不是 none 的）：先登记去重（claim），new 才往下（快捷指令重送不会提醒两次，审核 I-5）
  const claim = await anClaim(s, tg, hash, window);
  if (claim === null || claim === 'dup') return;            // 出错已写 'error'；dup 由 claim 写 event
  if (claim !== 'new') return await anGone(s, claim.why);
  // 像验证码、又拆得出像钱的东西（none 在上面已经只写 event 'otp' 走掉了）：日志记一行固定字，方便以后查为什么没记
  // （用户 12-14 答第 16 题）。放在 claim 回 new 之后：一则通知只写一行，快捷指令重送（dup）不写。
  // 不带任何内容（原文、店名、卡名、金额、数字都不记）；字里不能有「验证码」「OTP」「TAC」「KOD」（测试会挡）。不是错误，用 console.log
  if (otpish) console.log('[auto-notify] applepay: 像一次性密码，不记');
  if (sampleText !== null) await anSample(s, sampleText, atSec, parsed.type);
  // 像验证码的一律发「看不懂」（不发退款那句、不带金额）
  let job: AnJob;
  if (!otpish && parsed.type === 'refund') {
    job = { kind: 'notice', user: who.user, tg, rmMinor: parsed.amountMinor, msg: 'applepay_refund' };
  } else if (!otpish && parsed.type === 'foreign') {
    job = { kind: 'notice', user: who.user, tg, rmMinor: null, msg: 'applepay_foreign', amountText: parsed.amountText };
  } else {
    job = { kind: 'notice', user: who.user, tg, rmMinor: null, msg: 'applepay_unclear' };
  }
  anHandOff(s, job, anCtxOf(s, tg, [], today));
}

// Content-Type 是 application/json（可带 charset 等参数，不分大小写）
function anIsJson(ct: string | null): boolean {
  return (ct ?? '').split(';')[0].trim().toLowerCase() === 'application/json';
}

// 读 body：超过 2048 bytes 就停（不整个读进来）；要是 UTF-8 的 JSON 物件，否则 null
async function anReadJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    if (Number(req.headers.get('Content-Length')) > AN_BODY_MAX || !req.body) return null;
    const reader = req.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > AN_BODY_MAX) {
        reader.cancel().catch(() => {});
        return null;
      }
      parts.push(value);
    }
    const bytes = new Uint8Array(size);
    let off = 0;
    for (const p of parts) {
      bytes.set(p, off);
      off += p.byteLength;
    }
    const v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function anWhoOf(r: unknown): AnWho | null {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const o = r as Record<string, unknown>;
  if (typeof o.user !== 'string' || o.user === '') return null;
  const tg = o.tg ?? null;
  if (tg !== null && !(Number.isSafeInteger(tg) && (tg as number) > 0)) return null;
  const paused = o.paused ?? null;
  if (paused !== null && typeof paused !== 'string') return null;
  return {
    user: o.user, tg: tg as number | null, paused: paused as string | null,
    limited: o.limited === true, warn: o.warn === true, keep_samples: o.keep_samples === true, ai_ok: o.ai_ok === true,
  };
}

function anTxOk(t: unknown): t is AnTx {
  if (!t || typeof t !== 'object') return false;
  const o = t as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.kind === 'string' && Number.isSafeInteger(o.amount_minor)
    && typeof o.category_id === 'string' && typeof o.occurred_on === 'string' && typeof o.note === 'string';
}

// svc_auto_record 回传 → 检查过的结果；格式不对 → null
function anOutcomeOf(r: unknown): AnOutcome | null {
  if (!r || typeof r !== 'object') return null;
  const o = r as Record<string, unknown>;
  if (o.status === 'dup') return { status: 'dup' };
  if (o.status === 'gone') return { status: 'gone', why: typeof o.why === 'string' ? o.why : '' };
  if (!Number.isSafeInteger(o.event_id)) return null;
  const eventId = o.event_id as number;
  if (o.status === 'recorded' && anTxOk(o.tx)) return { status: 'recorded', tx: o.tx, eventId };
  const similar = o.similar ?? null;
  if (o.status === 'asked' && (o.reason === 'big' || o.reason === 'similar') && anTxOk(o.pending)
      && (similar === null || anTxOk(similar))) {
    const { id, kind, amount_minor, category_id, occurred_on, note } = o.pending;
    return { status: 'asked', reason: o.reason, pending: { id, kind, amount_minor, category_id, occurred_on, note }, similar, eventId };
  }
  return null;
}

// 没连 Telegram 的人：记账、登记去重走 _app 那两个（检查一样，只少了「有没有连 Telegram」），分类照人读
const anTgFn = (name: 'svc_auto_record' | 'svc_auto_claim', tg: number | null) => (tg === null ? `${name}_app` : name);
const anTgArg = (tg: number | null) => (tg === null ? {} : { p_telegram_id: tg });

async function anCats(s: AnState, tg: number | null): Promise<BotCat[] | null> {
  const server = tg === null ? await s.call('svc_auto_cats', { p_user: s.who.user }, AN_READ_MS)
    : await s.call('svc_bot_categories', { p_telegram_id: tg }, AN_READ_MS);
  return server === null ? null : botMergeCategories(server);
}

// 专用分类（TNG 自动、Apple Pay 自动；svc_auto_category：没有就替这个人建、已经有就照实回传；逾时 4 秒）。
// 同步段（anPay：TNG 与 Apple Pay 付款）与背景（TNG 的 AI 判成付款）共用：
// call＝怎么叫 rpc（同步段 s.call、背景 anBgRpc，逾时都是预设的 AN_RPC_MS），user＝这个人，def＝分类代号、名字、图示。
// 永不 throw，回能用的 BotCat 或 null：
// 能用＝是物件、id 对、是支出、deleted 是 false、名字 1–30 字（不是全空白）、sort 是整数。
// 用户删掉了（deleted true）→ null、不记日志（正常情况）；收支不是支出、其他格式不对 → null、日志「回传格式不对」；
// 出错、逾时 → null、日志只记 rpc 固定文字（不写 'error' event：照记后备分类就好）
async function anAutoCat(call: (name: string, args: unknown) => Promise<unknown>, user: string, def: AnAutoDef): Promise<BotCat | null> {
  try {
    const r = await call('svc_auto_category', { p_user: user, p_id: def.id, p_name: def.name, p_icon: def.icon });
    const o = (r && typeof r === 'object' && !Array.isArray(r) ? r : {}) as Record<string, unknown>;
    if (o.id === def.id && o.deleted === true) return null;
    const name = o.name;
    if (o.id !== def.id || o.kind !== 'expense' || o.deleted !== false || typeof name !== 'string' || name.trim() === ''
        || [...name].length > 30 || !Number.isSafeInteger(o.sort)) {
      throw new Error('rpc svc_auto_category 失败：回传格式不对');
    }
    return { id: def.id, kind: 'expense', name, sort: o.sort as number };
  } catch (e) {
    anLog('auto_category', anErr(e));
    return null;
  }
}

// 记一笔 event（不存原文）；写不进去只记日志
async function anEvent(s: AnState, kind: string, ms = AN_RPC_MS): Promise<void> {
  try {
    await s.call('svc_auto_event', { p_user: s.who.user, p_src: s.src, p_kind: kind, p_src_raw: s.srcRaw }, ms);
  } catch (e) {
    anLog(`event ${kind}`, anErr(e));
  }
}

// record／claim 回 gone 的原因 → 要写的 event：钥匙已作废 → null（不写）；原因认不得 → 'error'（不猜成没连 Telegram）
// 同步段与背景共用
const anGoneKind = (why: string) => (why === 'no_key' ? null : why === 'no_tg' ? 'no_tg' : why === 'paused' ? 'paused' : 'error');

async function anGone(s: AnState, why: string): Promise<void> {
  const kind = anGoneKind(why);
  if (kind !== null) await anEvent(s, kind);
}

// 出错（包括 55P03 锁超时、格式不对）→ 写 event 'error'（能写就写）、回 null
async function anRecord(s: AnState, tg: number | null, args: Record<string, unknown>): Promise<AnOutcome | null> {
  try {
    const out = anOutcomeOf(await s.call(anTgFn('svc_auto_record', tg), { p_user: args.p_user, ...anTgArg(tg), ...args }));
    if (!out) throw new Error('rpc svc_auto_record 失败：回传格式不对');
    return out;
  } catch (e) {
    anLog('record', anErr(e));
    await anEvent(s, 'error', AN_ERR_EVENT_MS);
    return null;
  }
}

async function anClaim(s: AnState, tg: number | null, hash: string, window: number): Promise<'new' | 'dup' | { why: string } | null> {
  try {
    const r = await s.call(anTgFn('svc_auto_claim', tg), { p_user: s.who.user, ...anTgArg(tg), p_hash: hash, p_window_sec: window });
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    if (o.status === 'new' || o.status === 'dup') return o.status;
    if (o.status === 'gone') return { why: typeof o.why === 'string' ? o.why : '' };
    throw new Error('rpc svc_auto_claim 失败：回传格式不对');
  } catch (e) {
    anLog('claim', anErr(e));
    await anEvent(s, 'error', AN_ERR_EVENT_MS);
    return null;
  }
}

// 样本（留原文开着才存，SQL 会再查一次开关；18-auto-friends.sql）：存原文（不正规化），先拿掉 NUL 与落单的代理字元（Postgres 存不了），
// 再打码（tngSampleMask，第二批 Task 16d，用户 12-20：「账户号码」后面的号码、像电话的数字换成 xxx；12-25 起转账人、收款人的名字也遮；所有来源的样本都过）。
// 顺序不能反过来（方案审核必须改 3）：先打码的话，号码中间夹落单代理字元、或「账户号码」四个字与分隔里夹 NUL／落单代理字元时对不上，
// 拿掉之后完整号码就存进去了（号码中间夹 NUL 不受影响：NUL 是控制字元，本来就算连接字元）。
// 去重 hash、记账、AI 都照原文（不经过这里）。at 只传 autoAtSec 认过的时间。同步做（不放背景），逾时 2 秒
async function anSample(s: AnState, t: string, atSec: number | null, result: string): Promise<void> {
  try {
    await s.call('svc_auto_sample_opt', {
      p_user: s.who.user, p_src: s.src, p_text: tngSampleMask(t.replace(AN_SAMPLE_BAD, '')),
      p_at: atSec === null ? null : new Date(atSec * 1000).toISOString(), p_result: result, p_src_raw: s.sampleSrcRaw,
    }, AN_SAMPLE_MS);
  } catch (e) {
    anLog('sample', anErr(e));
  }
}

// 选哪边、有哪些手机（svc_auto_push，逾时 2 秒）：一则通知只问一次。查不到、格式不对 → 固定日志、null（照旧只发 Telegram）
function anRoute(s: AnState): Promise<AnRoute | null> {
  return s.route ??= s.call('svc_auto_push', { p_user: s.who.user }, AN_READ_MS).then((r) => {
    const o = r as AnRoute | null;
    if (!['telegram', 'app', 'both'].includes(o?.channel ?? '')) throw new Error('rpc svc_auto_push 失败：回传格式不对');
    return o;
  }).catch((e) => {
    anLog('选哪边', anErr(e));
    return null;
  });
}

function anCtxOf(s: AnState, tg: number | null, cats: BotCat[], today: string): AnCtx {
  return {
    fetch: s.deps.fetch, base: s.base, key: s.key, bot: s.bot, aiKey: s.aiKey,
    // 来源照通知（'tng'／'applepay'）；来源不认得（只有超限提醒会走到这里）→ 照旧 'tng'
    cats, today, nowSec: s.nowSec, user: s.who.user, tg, src: s.src ?? AN_SRC, sleep: s.deps.sleep ?? anSleep,
    ...(s.vapid ? { push: { key: s.vapid, pub: s.deps.pushPublic ?? PUSH_VAPID_PUBLIC, after: s.after, route: anRoute(s), going: [] } } : {}),
  };
}

// 交给背景：不 await；background 出错只记日志（交给 waitUntil 的 promise 不会 reject）
function anHandOff(s: AnState, job: AnJob, ctx: AnCtx): void {
  const background = s.deps.background ?? anBackground;
  let p: Promise<unknown>;
  try {
    p = Promise.resolve(background(job, ctx));
  } catch (e) {
    p = Promise.reject(e);
  }
  const safe = p.catch(() => anLog('背景', '失败'));
  try {
    (s.deps.waitUntil ?? anWaitUntil)(safe);
  } catch {
    anLog('waitUntil', '失败');
  }
}

function anWaitUntil(p: Promise<unknown>): void {
  const er = (globalThis as any).EdgeRuntime;
  if (er && typeof er.waitUntil === 'function') er.waitUntil(p);
  else p.catch(() => {});
}

// ======================= 背景（Task 7）：AI 认出（认不出的通知）、bot 讯息、超限提醒 =======================
// 永不 throw（出错只记日志）。日志同样只记步骤＋固定文字，绝不记原文、商家、名字、id。
// 日期：账的日期在 job 里（tx／pending 的 occurred_on、ai_unknown 的 occurredOn）；ctx.today 是「现在」，
// 只给讯息（不是今天的账才带日期）与 AI 提示的「今天」。来源一律用 ctx.src。
export async function anBackground(job: AnJob, ctx: AnCtx): Promise<void> {
  try {
    if (job.kind === 'recorded') await anBgRecorded(job, ctx);
    else if (job.kind === 'asked') await anBgAsked(job, ctx);
    else if (job.kind === 'ai_unknown') await anBgUnknown(job, ctx);
    else if (job.kind === 'notice') await anBgNotice(ctx, job);
    // 充值失败（第二批 Task 13）：只发问句＋［撤销］［不用］，不写 notified（没有 event id）、不写 event、不叫 AI；送不出去照 anSend
    else if (job.kind === 'topup_fail') await anSendAsk(ctx, null, anMsgTopupFail(botFormatRM(job.tx.amount_minor)), botTopupFailKeyboard(job.tx.id), job.tx, { id: job.tx.id, ask: 'undo', reason: 'topup_failed', similar: null });
    // 商家取消（第二批 Task 16）：等一下再找刚自动记的同金额付款，找得到才问要不要撤销
    else if (job.kind === 'pay_cancel') await anBgPayCancel(job, ctx);
    // 只发讯息、不写 event；句子照来源（Apple Pay 那句是第一批 Task 4 加的，其他来源照旧 TNG 那句）
    else if (job.kind === 'limit_warn') await anSend(ctx, anIsAp(ctx) ? AN_AP_MSG_LIMIT_WARN : AN_MSG_LIMIT_WARN, { title: `突然收到很多 ${anSrcName(ctx)} 通知`, body: '不是你弄的，就到「设置 › 自动记账」按「停用」', to: '' });
  } catch {
    anLog('背景', '失败');
  }
  for (const p of ctx?.push?.going ?? []) await p;   // Telegram 那条全部走完才等推送（推完才加进来的「交结果」也等得到）
}

// 背景叫 rpc：逾时一律 4 秒；回传 void 的函数（notified、tg_blocked、refund）传 emptyOk true
function anBgRpc(ctx: AnCtx, name: string, args: unknown, { ms = AN_RPC_MS, emptyOk = false } = {}): Promise<unknown> {
  return rpc(ctx.fetch, ctx.base, ctx.key, name, args, ms, { emptyOk });
}

// 记一笔 event（来源用 ctx.src、不存 src_raw）；回传这个人 24 小时内同种类的数目，写不进去或格式不对 → null
async function anBgEvent(ctx: AnCtx, kind: string, ms = AN_RPC_MS): Promise<number | null> {
  try {
    const n = await anBgRpc(ctx, 'svc_auto_event', { p_user: ctx.user, p_src: ctx.src, p_kind: kind, p_src_raw: null }, { ms });
    return Number.isSafeInteger(n) ? (n as number) : null;
  } catch (e) {
    anLog(`event ${kind}`, anErr(e));
    return null;
  }
}

// 分类名：先找这个人的分类（ctx.cats）；找不到就用内建分类的名字（整体审核 M-2：同步段读不到分类时 ctx.cats 是空的，
// 账其实记在 'other'／'other_income'，讯息要写「其他」「其他收入」）；内建也没有才「未分类」
const anCatName = (cats: BotCat[], id: string) =>
  cats.find((c) => c.id === id)?.name ?? BOT_DEFAULT_CATEGORIES.find((c) => c.id === id)?.name ?? '未分类';

// 背景讯息照来源选字（第一批 Task 4）：ctx.src 是 'applepay' → Apple Pay 的句子；其他一律照 TNG（旧行为不变）。
// 提醒（notice）例外：看 job 的 msg、不看 ctx.src（没有 msg＝TNG 认不出；'tng_cancel'／'tng_number'／'tng_acct'＝TNG 取消对不上、
// 带号码（第二批 Task 16c）、只有账户号码（Task 16e）；其他 msg＝Apple Pay，见 anNoticeText）
const anIsAp = (ctx: AnCtx) => ctx.src === 'applepay';
const anSrcName = (ctx: AnCtx) => (anIsAp(ctx) ? 'Apple Pay' : 'TNG');

// 问句开头的日期（用户 2026-12-02）：那笔的日期（YYYY-MM-DD）等于 today →「今天」，否则「M月D日」（月日不补零）
function anDayLabel(day: string, today: string): string {
  if (day === today) return '今天';
  const [, m, d] = day.split('-');
  return `${Number(m)}月${Number(d)}日`;
}

// 问句显示用的店名／名字（小轮 A5，用户 12-21 答题 4）：每一步照 bot-extract.ts 的 botCleanMerchant（那边改了这边要跟着改，
// 测试拿一组字逐个比），只多留「后面是空格或已经到结尾」的点（SDN. BHD.）；其他的点像网址（evil.co），照旧换成空格、
// 开头的点拿掉。不改 botCleanMerchant 本身：telegram-bot 也用它。点后面紧接看不见的字、表情符号也当网址（那些字等一下会被拿掉）。
// 只收字串（呼叫端都验过，anTxOk）。export 只为了让测试直接测（原始档与打包档）
export function anShowName(name: string): string {
  let r = name
    .replace(/\.(?!\s|$)/g, ' ')
    .replace(/[/:#\\]/g, ' ')
    .replace(/\s/g, ' ')
    .replace(/[^\p{L}\p{M}\p{Nd} .&'\-()·]/gu, '')
    .replace(/ +/g, ' ')
    // 电话号码：数字之间只隔着空格、标点，累计 7 个以上就整段拿掉
    .replace(/\p{Nd}(?:[^\p{L}\p{M}\p{Nd}]*\p{Nd}){6,}/gu, '')
    .replace(/ +/g, ' ')
    .trim();
  while (/^[=+\-@.]/.test(r)) r = r.slice(1).trim();
  return [...r].slice(0, AN_NAME_SHOW).join('').trim();
}

// 问句里的「（商家）」：空的就不带括号；太长截 30 字加「…」
function anParen(name: string): string {
  const cp = [...name];
  if (cp.length === 0) return '';
  return `（${cp.length > AN_NAME_SHOW ? cp.slice(0, AN_NAME_SHOW).join('') + '…' : name}）`;
}

// 相似问句的后半句（用户 2026-12-02 定稿加「账」；只给 TNG 用，telegram-bot 的 botSimilarText 不动）。只有支出。
// 旧账日期是今天 →「今天」，否则「M月D日」；金额用旧账的；备注同 bot 的显示规则（空的不带括号、超过 30 字截 30 加「…」）。
// 没有旧账（只对上还没按的问句）→「已经有一笔差不多的账。」
function anSimilarText(similar: AnTx | null, catName: string, today: string): string {
  if (!similar) return '已经有一笔差不多的账。还要记这一笔吗？';
  return `${anDayLabel(similar.occurred_on, today)}已经有一笔差不多的账：${catName} ${botFormatRM(similar.amount_minor)}`
    + `${anParen(similar.note)}。还要记这一笔吗？`;
}

// ---- 已记 ----
async function anBgRecorded(job: Extract<AnJob, { kind: 'recorded' }>, ctx: AnCtx): Promise<void> {
  await anSendRecorded(ctx, job.tx, job.eventId, job.hold === true);
}

// 结尾「 · TNG 自动」（用户 2026-12-03 Q7）：记进 TNG 专用分类（用 id 判断）而且它现在的名字（trim 后）还是 AN_CAT_NAME
// → 不加（分类名已经说了）；其他一律加（记到「其他」、后备分类、用户改了名、找不到名字「未分类」）。
// Apple Pay（ctx.src 'applepay'，第一批 Task 4、设计 §5.4 第 9 点）照同一条规则，换成 auto_applepay／「Apple Pay 自动」／AN_AP_TAIL。
// hold（小轮 A3）：像油站加油前先扣的那笔 → 结尾之后换一行加一句（anMsgFuelHold），金额照这笔账
async function anSendRecorded(ctx: AnCtx, tx: AnTx, eventId: number, hold = false): Promise<void> {
  const categoryName = anCatName(ctx.cats, tx.category_id);
  const ap = anIsAp(ctx);
  const def = ap ? AN_AP_AUTO : AN_TNG_AUTO;
  const tail = tx.category_id === def.id && categoryName.trim() === def.name ? '' : ap ? AN_AP_TAIL : AN_TAIL;
  const text = botRecordedText({
    kind: tx.kind, amountMinor: tx.amount_minor, categoryName, note: tx.note,
    occurredOn: tx.occurred_on, today: ctx.today,
  }) + tail + (hold ? `\n${anMsgFuelHold(botFormatRM(tx.amount_minor))}` : '');
  const app: AnApp = {
    title: `已记${tx.kind === 'income' ? '收入' : ''} ${botFormatRM(tx.amount_minor)}`, body: anAppLine(ctx, tx.note, tx.occurred_on),
    to: `#tx=${tx.id}${hold ? '&hold' : ''}`, tag: tx.id,
  };
  await anNotified(ctx, eventId, (await anSend(ctx, text, app, botRecordedKeyboard(tx.id))).ok);
}

// ---- 先问（大额、相似、转账；Apple Pay 的排法对不上、TNG 分不出的充值、待商家接收那笔已经记过）----
// 来源名照 ctx.src（第一批 Task 4，设计附录 A）：Apple Pay →「Apple Pay」，其他照旧「TNG」（TNG 的句子不变）
async function anBgAsked(job: Extract<AnJob, { kind: 'asked' }>, ctx: AnCtx): Promise<void> {
  const p = job.pending;
  const amt = botFormatRM(p.amount_minor);
  // 商家／名字显示前再清一次（@名字、/指令、网址字元），同「AI 认出」那条（整体审核 M-6）；存的备注不变
  const who = anParen(anShowName(job.who));
  const day = anDayLabel(p.occurred_on, ctx.today);   // 问句带日期、放最前面（用户 2026-12-02）
  const srcName = anSrcName(ctx);
  let text: string;
  let markup: BotMarkup;
  if (job.reason === 'income') {
    text = `${day}收到转账 +${amt}${who}，要记成收入吗？`;
    markup = botAskKeyboard(p.id, 'big');
  } else if (job.reason === 'similar') {
    // 分类名＝那笔旧账的分类；没有旧账（只有还没按的问句）→ 空字串（同 telegram-bot）
    // 后半句的「今天／M月D日已经有…的账」照旧账的日期写（anSimilarText）
    const catName = job.similar ? anCatName(ctx.cats, job.similar.category_id) : '';
    text = `${day} ${srcName} 付款 ${amt}${who}。` + anSimilarText(job.similar, catName, ctx.today);
    markup = botAskKeyboard(p.id, 'similar');
  } else if (job.reason === 'unsure') {
    // Apple Pay 排法对不上（一律先问）：照「AI 认出」问句的句型
    //（日期和「有一则」之间没有空格；来源名照 ctx.src）；按钮［要记］［不用］
    text = `${day}有一则 ${srcName} 通知，看起来是付款 ${amt}${who}，要记吗？`;
    markup = botAskKeyboard(p.id, 'big');
  } else if (job.reason === 'topup') {
    // TNG 分不出的充值（第二批 Task 13，用户答第 3 题逐字定稿）：日期后一个半形空格、不带备注括号；按钮［要记］［不用］。
    // 按［要记］由 telegram-bot 现有的 confirm 照备注（「话费充值」）记
    text = `${day} TNG 有一笔充值 ${amt}，看不出是充话费还是充进你自己的 TNG，要记吗？`;
    markup = botAskKeyboard(p.id, 'big');
  } else if (job.reason === 'pending_dup') {
    // 待商家接收那笔记了之后、同家同金额的一般 TNG 付款（第二批 Task 16b，用户 12-20 答 R3 逐字定稿）：不带日期开头；
    // 金额、括号照待接收那笔（job.similar，名字先过 anShowName，同商家取消问句）；similar 万一是 null（防御）→ 用这则的金额与 who。
    // 来源名固定「TNG」（只有 TNG 走这条）；按钮［要记］［不用］
    const dup = job.similar;
    text = dup ? anMsgPendingDup(botFormatRM(dup.amount_minor), anParen(anShowName(dup.note))) : anMsgPendingDup(amt, who);
    markup = botAskKeyboard(p.id, 'big');
  } else {
    text = `${day} ${srcName} 付款 ${amt}${who}，金额比较大，要记吗？`;
    markup = botAskKeyboard(p.id, 'big');
  }
  await anSendAsk(ctx, job.eventId, text, markup, p, { id: p.id, ask: 'add', reason: job.why ?? job.reason, similar: job.similar?.id ?? null });
}

// ---- 认不出、像付款：AI 认 → 一律先问；认不出、用不了、记不进去 → 提醒 ----
// 分类（用户 2026-12-03 Q9）：AI 判成支出 → TNG 专用分类（这时才叫 svc_auto_category，跟同步段共用 anAutoCat；
// 用户删了、出错、逾时、格式不对 → 后备支出分类）；收入 → 后备收入分类（同程式认出的收钱）。
// AI 判成付款后用户按［不用］也会留下空分类（同同步段，无害）。最坏：AI 8 秒＋建分类 4 秒＋记账 4 秒＋发讯息。
async function anBgUnknown(job: Extract<AnJob, { kind: 'ai_unknown' }>, ctx: AnCtx): Promise<void> {
  const draft = await anRecognize(ctx, job.text);
  if (draft === null) return await anBgNotice(ctx, { rmMinor: job.rmMinor });
  let categoryId: string;
  if (draft.kind === 'expense') {
    const auto = await anAutoCat((name, args) => anBgRpc(ctx, name, args), ctx.user, AN_TNG_AUTO);
    // 分类清单里还没有它（第一次建）→ 补进去，防御分支的「已记」讯息才写得出名字（同同步段）
    if (auto && !ctx.cats.some((c) => c.id === auto.id)) ctx = { ...ctx, cats: [...ctx.cats, auto] };
    categoryId = auto ? auto.id : botFallbackCategory(ctx.cats, 'expense');
  } else {
    categoryId = botFallbackCategory(ctx.cats, 'income');
  }
  let out: AnOutcome | null;
  try {
    // 同步段已 claim 过（去重登记了）：p_hash 传 null，不再登记；日期＝通知的马来西亚日期（job.occurredOn）
    out = anOutcomeOf(await anBgRpc(ctx, anTgFn('svc_auto_record', ctx.tg), {
      p_user: ctx.user, ...anTgArg(ctx.tg), p_src: ctx.src, p_hash: null, p_window_sec: job.window,
      p_mode: 'ask', p_kind: draft.kind, p_amount_minor: draft.amountMinor, p_category_id: categoryId,
      p_occurred_on: job.occurredOn, p_note: draft.note, p_big_minor: AN_BIG_MINOR,
    }));
    if (!out) throw new Error('rpc svc_auto_record 失败：回传格式不对');
  } catch (e) {
    anLog('record', anErr(e));
    await anBgEvent(ctx, 'error', AN_ERR_EVENT_MS);
    // 不知道有没有记进去：改发「认不出」提醒（照 notice 的次数规则），跟钱有关的通知不能无声消失
    return await anBgNotice(ctx, { rmMinor: job.rmMinor });
  }
  if (out.status === 'dup') return;
  if (out.status === 'gone') {
    const kind = anGoneKind(out.why);
    if (kind !== null) await anBgEvent(ctx, kind);
    return;
  }
  if (out.status === 'recorded') return await anSendRecorded(ctx, out.tx, out.eventId);   // 防御用：'ask' 不会直接记
  const p = out.pending;
  // 问句（用户 2026-12-03 定稿，逐字）：开头的日期＝记进去的那天（p.occurred_on，就是 job.occurredOn）；
  // 商家／名字显示前再清一次（@名字、/指令、网址字元），存的备注不变
  const day = anDayLabel(p.occurred_on, ctx.today);
  const amt = botFormatRM(p.amount_minor);
  const who = anParen(anShowName(p.note));
  const text = p.kind === 'income'
    ? `${day}有一则 TNG 通知，看起来是收到钱 +${amt}${who}，要记成收入吗？`
    : `${day}有一则 TNG 通知，看起来是付款 ${amt}${who}，要记吗？`;
  await anSendAsk(ctx, out.eventId, text, botAskKeyboard(p.id, 'big'), p, { id: p.id, ask: 'add', reason: tngRemitSelf(job.text) ? 'self' : 'ai', similar: null });
}

// ---- TNG 商家取消（第二批 Task 16，用户 12-15 答 P3）----
// 付款那则跟取消那则可能只差 1 秒、取消先到也要对得上：先等 AN_CANCEL_WAIT_MS（10 秒）再找，第一次只找 AN_CANCEL_NEW_SEC（10 分钟）
// 内新增的（方案审核建议 2：找到的就是刚记的那笔，不会先找到 48 小时内别笔同金额的旧账）；找不到 → 再等 AN_CANCEL_WAIT2_MS（20 秒）、
// 放宽到 48 小时（AN_WINDOW_AT）找一次。找到的已删＝找不到（主控裁定，第一次已删也照样找第二次）。
// 找到 → event 'drop'＋问句（用户逐字定稿；名字先过 anShowName，同 anBgAsked）＋［撤销 u:］［不用 k:］（不写 notified：没有 event id）；
// 两次都找不到 → 发「TNG 有一笔 RM …被商家取消了，我没对上是哪一笔。你记过的话，记得删掉。」（第二批 Task 16c，用户 12-20 答 R2 逐字定稿，
// msg 'tng_cancel'，rmMinor＝取消的金额；不再发「看不懂」；Task 16e（用户答 U2）起不占每天提醒额度、一定发：event 'drop'、不接句）；
// rpc 出错、格式不对 → 固定日志＋event 'error'、不再找，再发同一句（修正 M-2；R2「查询出错」也用这句；Task 16e：只写 'error'，
// 不再写 'drop'——'error' 已经算进 App 状态的「略过」，一则通知只算一次）。最坏约 30 秒＋两次 rpc（Supabase 背景执行上限没查证，S-TNG 真实验证）
async function anBgPayCancel(job: Extract<AnJob, { kind: 'pay_cancel' }>, ctx: AnCtx): Promise<void> {
  let tx: AnTx | null;
  try {
    await ctx.sleep(AN_CANCEL_WAIT_MS);
    tx = await anBgCancelTx(ctx, job.amountMinor, AN_CANCEL_NEW_SEC);
    if (tx === null) {
      await ctx.sleep(AN_CANCEL_WAIT2_MS);
      tx = await anBgCancelTx(ctx, job.amountMinor, AN_WINDOW_AT);
    }
  } catch (e) {
    anLog('cancel_tx', anErr(e));
    await anBgEvent(ctx, 'error', AN_ERR_EVENT_MS);
    // 修正 M-2（主控裁定，照 anBgUnknown 的先例）：找不到那笔也不知道有没有自动记过，照样发提醒，跟钱有关的通知不能无声消失。
    // 上一行已写 'error'：不再写 'drop'（Task 16e，方案审核建议 5）
    return await anBgNotice(ctx, { rmMinor: job.amountMinor, msg: 'tng_cancel' }, { skipSureEvent: true });
  }
  if (tx === null) return await anBgNotice(ctx, { rmMinor: job.amountMinor, msg: 'tng_cancel' });
  await anBgEvent(ctx, 'drop');
  await anSendAsk(ctx, null, anMsgPayCancel(botFormatRM(tx.amount_minor), anParen(anShowName(tx.note))), botTopupFailKeyboard(tx.id),
    tx, { id: tx.id, ask: 'undo', reason: 'cancelled', similar: null });
}

// svc_auto_cancel_tx（只读，逾时 4 秒）：回没删的那笔；null 或已删 → null；回传格式不对 → throw（rpc 出错也 throw）
async function anBgCancelTx(ctx: AnCtx, amountMinor: number, withinSec: number): Promise<AnTx | null> {
  const r = await anBgRpc(ctx, 'svc_auto_cancel_tx', { p_user: ctx.user, p_amount_minor: amountMinor, p_within_sec: withinSec });
  if (r === null) return null;
  if (!anTxOk(r)) throw new Error('rpc svc_auto_cancel_tx 失败：回传格式不对');
  return r.deleted === true ? null : r;
}

// ---- 认不出这类的提醒：先记 event 拿到 24 小时内第几则；第 1–3 则发、第 3 则加一句、之后不发 ----
// event 写不进去（不知道第几则）→ 照发、不加句（宁可多说一则，不让没记的钱无声消失）。
// TNG 认不出与 Apple Pay 的退款／外币／看不懂共用这里（同一种 event，次数一起算；第一批 Task 4）；
// TNG 只有账户号码（第二批 Task 16e，msg 'tng_acct'）也共用、占这 3 则。
// 例外（第二批 Task 16e，用户 12-20 答 U2「两句都不占额度，一定发」）：TNG 取消对不上、带号码（AN_NOTICE_SURE）不占这 3 则——
// 写 event 'drop'（不写 'notice'，别的提醒的次数不会变多；回传数不看；写不进去照发），当天已有几则提醒都发、句子后面不接任何字；
// skipSureEvent＝商家取消找账出错那条路（已经写了 'error'），连 'drop' 也不写；只对 AN_NOTICE_SURE 里的 msg 有效
// （其他提醒传了也照旧写 'notice'、照算次数）。
// 提醒的内容：TNG 认不出的只有金额、不带 msg（同步段只在认出金额时才交）；TNG 取消对不上、带号码、只有账户号码的带 msg 'tng_cancel'／
// 'tng_number'／'tng_acct'（rmMinor 一定是合格金额）；Apple Pay 的带 msg（退款带金额；外币、看不懂 rmMinor 是 null，外币另带 amountText，例「SGD 10.00」）
type AnNoticeIn =
  | { rmMinor: number; msg?: undefined }
  | { rmMinor: number; msg: AnTngNoticeMsg }
  | { rmMinor: number | null; msg: AnApNoticeMsg; amountText?: string };

async function anBgNotice(ctx: AnCtx, note: AnNoticeIn, { skipSureEvent = false } = {}): Promise<void> {
  // 句子先算好：TNG 三种的金额不合格（防御，同步段与背景不会交出这种）→ 只记固定日志、不写 event、不发
  const text = anNoticeText(note);
  if (text === null) {
    anLog('notice', '金额不合格');
    return;
  }
  // 例外（见上面段落说明的「例外」那段）：取消对不上、带号码不占每天 3 则、一定发。
  // 用 some 比、不用 includes：AN_NOTICE_SURE 的型别只收 TNG 的 msg，note.msg 也可能是 Apple Pay 的
  if (note.msg !== undefined && AN_NOTICE_SURE.some((m) => m === note.msg)) {
    if (!skipSureEvent) await anBgEvent(ctx, 'drop');
    await anSend(ctx, text, anNoticeApp(note, false));
    return;
  }
  const n = await anBgEvent(ctx, 'notice');
  if (n !== null && n > AN_NOTICE_MAX) return;
  // 第 3 则的结尾照有没有 msg 选（同 anNoticeText，不看 ctx.src）：没有 msg（TNG 认不出）照旧、有 msg（Apple Pay、
  // TNG 只有账户号码）用「这类通知」那句
  const more = n !== AN_NOTICE_MAX ? '' : note.msg === undefined ? AN_MSG_NOTICE_MORE : AN_AP_MSG_NOTICE_MORE;
  await anSend(ctx, text + more, anNoticeApp(note, n === AN_NOTICE_MAX));
}

// 提醒的句子：没有 msg → TNG 认不出（照旧）；'tng_cancel'／'tng_number' → TNG 的两句新句（第二批 Task 16c，用户逐字定稿）；
// 'tng_acct' → 只有账户号码那句（Task 16e，用户逐字定稿）；其他 msg → Apple Pay（设计附录 A），不看 ctx.src。
// 防御（同步段不会交出这种形状）：TNG 三种的金额不是正的安全整数 → null（不发；不准退回 Apple Pay 那句）；
// Apple Pay 退款金额不是正整数、外币没有 amountText、msg 认不得 → 改发「看不懂」那句
//（Apple Pay 的提醒绝不写「RM 0.00」、绝不写「TNG」，Task 3 审核 I-2）
function anNoticeText(note: AnNoticeIn): string | null {
  if (note.msg === undefined) return anMsgNotice(botFormatRM(note.rmMinor));
  if (note.msg === 'tng_cancel' || note.msg === 'tng_number' || note.msg === 'tng_acct') {
    if (!Number.isSafeInteger(note.rmMinor) || note.rmMinor <= 0) return null;
    const amt = botFormatRM(note.rmMinor);
    return note.msg === 'tng_cancel' ? anMsgCancelMiss(amt) : note.msg === 'tng_number' ? anMsgHasNumber(amt) : anMsgAcctOnly(amt);
  }
  if (note.msg === 'applepay_refund' && note.rmMinor !== null && Number.isSafeInteger(note.rmMinor) && note.rmMinor > 0) {
    return anApMsgRefund(botFormatRM(note.rmMinor));
  }
  if (note.msg === 'applepay_foreign' && typeof note.amountText === 'string' && note.amountText !== '') return anApMsgForeign(note.amountText);
  return AN_AP_MSG_UNCLEAR;
}

// ---- AI ----
// 先占次数再叫 AI。用不了（没设 key、次数满、占次数出错、AI 出错）→ null。
// 只有 HTTP 错误（没算钱）才退次数；逾时不退（照 telegram-bot：可能已经算钱）
async function anAskAi(ctx: AnCtx, text: string): Promise<{ data: unknown } | null> {
  if (!aiKeyOk(ctx.aiKey)) {
    anLog('设定', 'ai_key');
    return null;
  }
  let useId: unknown;
  let botUseId: unknown;
  try {
    const r = await anBgRpc(ctx, 'svc_auto_ai_reserve', {
      p_user: ctx.user, p_src: ctx.src, p_src_max: AN_AI_SRC_MAX, p_user_max: AN_AI_USER_MAX, p_site_max: AN_AI_SITE_MAX,
    });
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    if (o.ok !== true) {
      anLog('ai_reserve', typeof o.why === 'string' && AN_RESERVE_WHY.includes(o.why) ? o.why : '回传格式不对');
      return null;
    }
    useId = o.use_id;
    botUseId = o.bot_use_id;
  } catch (e) {
    anLog('ai_reserve', anErr(e));
    return null;
  }
  const ai = await aiExtract(ctx.fetch, ctx.aiKey, aiBuildRequest({ today: ctx.today, cats: AN_AI_CATS, text }), AN_AI_MS);
  if (!ai.ok) {
    if (ai.why === 'http') {
      anLog('AI', `HTTP ${ai.status}${ai.errType ? ' ' + ai.errType : ''}`);
      await anRefund(ctx, useId, botUseId);
    } else {
      anLog('AI', ai.why);
    }
    return null;
  }
  // 用量只有两个数字（aiExtract 已确认是数字）；不是错误，用 console.log（同 telegram-bot）
  if (ai.usage) console.log(`[auto-notify] AI 用量: 输入 ${ai.usage.input_tokens} 输出 ${ai.usage.output_tokens}`);
  return { data: ai.data };
}

async function anRefund(ctx: AnCtx, useId: unknown, botUseId: unknown): Promise<void> {
  if (!Number.isSafeInteger(useId) || !Number.isSafeInteger(botUseId)) return;
  try {
    await anBgRpc(ctx, 'svc_auto_ai_refund', { p_user: ctx.user, p_use_id: useId, p_bot_use_id: botUseId }, { emptyOk: true });
  } catch (e) {
    anLog('refund', anErr(e));
  }
}

// AI 认出（认不出的通知）：botCheckExtraction（只给两个通用分类 AN_AI_CATS）合格之外再加——金额要是原文里的「RM＋数字」；
// 收支一律用 AI 说的 kind（不能用 botCheckExtraction 的 draft 收支：AI 选到清单里的分类时会被那个分类的收支盖掉）；
// AI 回的 category_id 完全不看：找到、找不到、找得到但收支相反都照收（主控 2026-12-03 裁定「乙」，取代方案第 4 条「丙」；
// 不是用户定的）。理由：AI 固定说明叫它「都不合适就选『其他』类的 id」，清单只剩两项、支出那项刚好叫「其他」，
// 退款／回赠很可能回 income＋other；分类已经不由 AI 决定，这条路一律先问、问句写明「付款／收到钱」。
// 代价：付款被 AI 误判成收入时会问「要记成收入吗」，用户按［不用］就没记（以前同情况是发提醒，一样没记）。
// 备注＝AI 的商家而且是原文的一段（否则空的）再过 tngSafeNote。分类、日期不在这里定（见 anBgUnknown、job.occurredOn）。不合格 → null
async function anRecognize(ctx: AnCtx, text: string): Promise<{ kind: 'expense' | 'income'; amountMinor: number; note: string } | null> {
  const ai = await anAskAi(ctx, text);
  if (ai === null) return null;
  const check = botCheckExtraction(ai.data, { source: 'text', text, caption: '', today: ctx.today, cats: AN_AI_CATS });
  if ('fail' in check) return null;
  const amountMinor = check.draft.amountMinor;
  if (!tngRmAmounts(text).includes(amountMinor)) return null;
  const o = ai.data as Record<string, unknown>;   // botCheckExtraction 合格 → 一定是物件、kind 一定是 'expense'／'income'
  const kind = o.kind as 'expense' | 'income';
  const m = check.merchant;
  const note = tngSafeNote(m !== '' && tngNormalize(text).includes(m) ? m : '');
  return { kind, amountMinor, note };
}

// ---- 送 Telegram ----
// 纯文字、关预览、不引用讯息。暂时失败（连不上／逾时 status 0、429、5xx）最多试 AN_SEND_TRIES 次（第 2 次前等 1 秒、第 3 次前等 2 秒）；
// 403（bot 被封锁）→ 不重试；App 那边也没有一台收到，钥匙才暂停 'tg_blocked'（v5.6 第 2 段：收得到 App 通知的照记）；其他（400 等）不重试。回传有没有送到、那则讯息的编号（没有就 null）。
// 选哪边（v5.1）：两个都要＝同时送、互不等；只选 App＝先推，一台都没收到才改发 Telegram（跟卡包提醒同一个规则）；
// 没连 Telegram＝只推；查不到选哪边＝照旧只发 Telegram。ok＝他有没有收到：Telegram 送到就马上算，不然才看推送的结果。
async function anSend(ctx: AnCtx, text: string, app: AnApp, markup?: BotMarkup): Promise<{ ok: boolean; mid: number | null }> {
  const route = ctx.push ? await ctx.push.route : null;
  const pushed = anPush(ctx, app, route);
  if (ctx.tg === null || (route?.channel === 'app' && await pushed)) return { ok: await pushed, mid: null };
  const payload: Record<string, unknown> = { chat_id: ctx.tg, text, link_preview_options: { is_disabled: true } };
  if (markup) payload.reply_markup = markup;
  const r = await anTg(ctx, 'sendMessage', payload, pushed);
  const mid = (r?.result as { message_id?: unknown } | null | undefined)?.message_id;
  return { ok: r !== null || await pushed, mid: Number.isSafeInteger(mid) ? (mid as number) : null };
}

// 叫一次 Telegram（送、改讯息共用，重试规则见上面）：成功回 { result }，没成功回 null。
// pushed＝App 那边有没有收到（只有送讯息才给）；改讯息的 403 不算被封锁：真的被封锁，下一次送讯息就会知道
async function anTg(ctx: AnCtx, method: 'sendMessage' | 'editMessageText', payload: unknown, pushed?: Promise<boolean>): Promise<{ result: unknown } | null> {
  if (!tgBotTokenOk(ctx.bot)) {
    anLog('设定', 'bot token 不合格');
    return null;
  }
  for (let i = 0; i < AN_SEND_TRIES; i++) {
    if (i > 0) await ctx.sleep(AN_SEND_GAP_MS * i);
    const r = await tgBotCallResult(ctx.fetch, ctx.bot, method, payload, AN_SEND_MS);
    if (r.ok) return r;
    anLog(method, `HTTP ${r.status}`);
    if (r.status === 403 && pushed && !(await pushed)) await anTgBlocked(ctx);
    if (!(r.status === 0 || r.status === 429 || r.status >= 500)) return null;
  }
  return null;
}

// 要他决定的（t＝那笔；ask＝要记吗／要撤销吗，要撤销的没有 event 可以标记，eventId 是 null）：送 → 标记送到 → 存讯息编号。
// 存的时候才发现 App 已经按了（推送比 Telegram 先到）→ 把那则改成按过的样子，
// 字跟 telegram-bot 按完一样。只有 yes／no 才碰那则讯息；还开着、查不到、存不进去都不碰（按钮照样能用）。
async function anSendAsk(ctx: AnCtx, eventId: number | null, text: string, markup: BotMarkup, t: AnPending, ask: AnAsk): Promise<void> {
  const { ok, mid } = await anSend(ctx, text, anAppAsk(ctx, t, ask), markup);
  if (eventId !== null) await anNotified(ctx, eventId, ok);
  if (!ctx.push || mid === null) return;
  await ctx.push.asked; // 最多等 AN_READ_MS
  let r = await anAskSave(ctx, ask, mid);
  if (r === null) {
    await ctx.sleep(AN_SEND_GAP_MS);
    r = await anAskSave(ctx, ask, mid);
  }
  const tx = r?.state === 'yes' && anTxOk(r.tx) ? r.tx : null;
  if (r?.state !== 'no' && tx === null) return;
  const undo = ask.ask === 'undo';
  const payload: Record<string, unknown> = { chat_id: ctx.tg, message_id: mid, text: undo ? BOT_KEEP : BOT_SKIPPED, link_preview_options: { is_disabled: true } };
  if (tx?.deleted === true && !undo) {
    payload.text = BOT_ANS_DELETED;
  } else if (tx) {
    const line = {
      kind: tx.kind, amountMinor: tx.amount_minor, categoryName: anCatName(undo ? await anBgCats(ctx) : ctx.cats, tx.category_id), note: tx.note,
      occurredOn: tx.occurred_on, today: ctx.today,
    };
    payload.text = undo ? botUndoneText(line) : botRecordedText(line);
    if (!undo) payload.reply_markup = botRecordedKeyboard(tx.id);
  }
  await anTg(ctx, 'editMessageText', payload);
}

// 要撤销的那两种，同步段没读分类（ctx.cats 是空的）：要写分类名才读；读不到用内建的
async function anBgCats(ctx: AnCtx): Promise<BotCat[]> {
  try {
    return botMergeCategories(await anBgRpc(ctx, 'svc_auto_cats', { p_user: ctx.user }, { ms: AN_READ_MS }));
  } catch (e) {
    anLog('categories', anErr(e));
    return ctx.cats;
  }
}

// 存「为什么问」和 Telegram 讯息编号（还没送到是 null）；回现在怎样（open／yes／no／gone），存不进去、格式不对 → null
async function anAskSave(ctx: AnCtx, ask: AnAsk, mid: number | null): Promise<{ state: string; tx: unknown } | null> {
  try {
    const r = await anBgRpc(ctx, 'svc_auto_ask_save', {
      p_user: ctx.user, p_id: ask.id, p_ask: ask.ask, p_reason: ask.reason, p_similar: ask.similar, p_message_id: mid,
    }, { ms: AN_READ_MS }) as { state?: unknown; tx?: unknown } | null;
    if (typeof r?.state !== 'string') throw new Error('rpc svc_auto_ask_save 失败：回传格式不对');
    return { state: r.state, tx: r.tx };
  } catch (e) {
    anLog('ask_save', anErr(e));
    return null;
  }
}

// ---- 推送到 App ----
// 字（设计 §5）。第二行「店名 · 来源 · 日期」：店名是备注第一段（Apple Pay 的卡名、地点不写）、照问句清过，没有就不写；今天的不写日期
// 日期跟 App 一样有空格（12 月 23 日）；Telegram 那边照旧没有（anDayLabel）
function anAppLine(ctx: AnCtx, note: string, day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return [anShowName(note.split(' · ')[0]), anSrcName(ctx), day === ctx.today ? '' : `${m} 月 ${d} 日`].filter((x) => x !== '').join(' · ');
}

// 要他决定的那几种（充值的备注是「话费充值」，不是店名，不写）
function anAppAsk(ctx: AnCtx, t: AnPending, ask: AnAsk): AnApp {
  const amt = botFormatRM(t.amount_minor);
  const title = ask.reason === 'cancelled' ? `${amt} 好像取消了` : ask.reason === 'topup_failed' ? `${amt} 好像没充成功`
    : `${t.kind === 'income' ? '收到 ' : ''}${amt} 要记吗？`;
  const note = ask.reason === 'topup' || ask.reason === 'topup_failed' ? '' : t.note;
  return { title, body: anAppLine(ctx, note, t.occurred_on), to: `#ask=${ask.id}`, tag: ask.ask === 'undo' ? `undo-${ask.id}` : ask.id, ask };
}

// 说一声的那几种：照 msg 选（同 anNoticeText，金额不合格、外币没有字的一样退回「看不懂」）；last＝今天最后一则，多一句先不说了
function anNoticeApp(note: AnNoticeIn, last: boolean): AnApp {
  const amt = note.rmMinor !== null && Number.isSafeInteger(note.rmMinor) && note.rmMinor > 0 ? botFormatRM(note.rmMinor) : '';
  const miss = { title: '有一笔没自动记', to: amt === '' ? '#add' : `#add=${note.rmMinor}` };
  const more = last ? '。再有这类的，我先不说了' : '';
  if (note.msg === 'tng_cancel') return { title: `${amt} 好像取消了`, body: '没对上是哪一笔，记过的话记得删掉', to: '' };
  if (note.msg === 'tng_number') return { ...miss, body: `TNG ${amt}，带账户或电话号码` };
  if (note.msg === 'tng_acct') return { ...miss, body: `TNG ${amt}，带账户号码。是付款的话，点这里记一下${more}` };
  if (note.msg === 'applepay_refund' && amt !== '') return { ...miss, body: `Apple Pay 退款 ${amt}，要的话点这里记一下${more}`, to: `${miss.to}&in` };
  if (note.msg === 'applepay_foreign' && note.amountText) return { ...miss, body: `Apple Pay ${note.amountText}，不是马币${more}` };
  return { title: `${note.msg === undefined ? 'TNG' : 'Apple Pay'} 有一则通知看不懂`, body: `有付款的话，点这里记一下${last ? '。再有看不懂的，我先不说了' : ''}`, to: '#add' };
}

// 开始送、不等（anBackground 最后才等）；回有没有一台收到。没有推送金钥 → 什么都不做。永不丢错，Telegram 那条不受影响。
function anPush(ctx: AnCtx, app: AnApp, route: AnRoute | null): Promise<boolean> {
  if (!ctx.push) return Promise.resolve(false);
  const p = anPushRun(ctx, ctx.push, app, route).catch((e) => {
    anLog('推送', anErr(e));
    return false;
  });
  ctx.push.going.push(p);
  return p;
}

async function anPushRun(ctx: AnCtx, push: AnPush, app: AnApp, route: AnRoute | null): Promise<boolean> {
  // 先存：点通知进来时 App 已经写得出为什么问。选哪边都存：不然在 App 按了，Telegram 那则不会变
  push.asked = push.after.then(() => app.ask && anAskSave(ctx, app.ask, null));
  await push.asked;
  if (route === null || route.subs.length === 0 || (route.channel === 'telegram' && ctx.tg !== null)) return false;
  const vapid = await pushVapidLoad(push.key, push.pub);
  if (vapid === null) {
    anLog('设定', '推送金钥不合格');
    return false;
  }
  const payload = pushDeclarative(app.title, app.body, AN_APP_URL + app.to, app.tag ?? crypto.randomUUID());
  // 签章用真的时钟（推送服务拿真的时间比）
  const opts = { ttl: AN_PUSH_TTL, urgency: 'high' as const, timeoutMs: AN_PUSH_MS, nowSec: Date.now() / 1000, jwts: AN_JWTS };
  const results = await Promise.all(route.subs.map(async (s) => {
    const status = await pushSend(ctx.fetch, s, payload, vapid, opts);
    const r = pushResult(status);
    if (r !== 'ok') anLog('推送', `HTTP ${status}`);
    return { id: s.id, r };
  }));
  // 交结果另外走：没收到的时候要马上改发 Telegram；交不出去只是没记到哪台失效
  push.going.push(anBgRpc(ctx, 'svc_push_results', { p_results: results }, { ms: AN_READ_MS, emptyOk: true }).catch((e) => anLog('推送结果', anErr(e))));
  return results.some((x) => x.r === 'ok');
}

async function anTgBlocked(ctx: AnCtx): Promise<void> {
  try {
    await anBgRpc(ctx, 'svc_auto_tg_blocked', { p_user: ctx.user }, { emptyOk: true });
  } catch (e) {
    anLog('tg_blocked', anErr(e));
  }
}

// recorded／asked 的讯息送完：event 标 notified（true 送到、false 没送到）
async function anNotified(ctx: AnCtx, eventId: number, ok: boolean): Promise<void> {
  try {
    await anBgRpc(ctx, 'svc_auto_notified', { p_user: ctx.user, p_event_id: eventId, p_ok: ok }, { emptyOk: true });
  } catch (e) {
    anLog('notified', anErr(e));
  }
}

function anRealDeps(): AnDeps {
  const D = (globalThis as any).Deno;
  return { env: (k) => D.env.get(k), fetch: (input: any, init?: any) => fetch(input, init) };
}

if ((globalThis as any).Deno) (globalThis as any).Deno.serve((req: Request) => handleAutoNotify(req, anRealDeps()));
