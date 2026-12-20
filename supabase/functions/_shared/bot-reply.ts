// bot 回给用户的全部文字与按钮（3d）。只有这里会组出回复；AI 的文字不会直接进来（店名已在 bot-extract 清理过）。
// 文案用户 2026-11-26 深夜同意（3d 计划文末「用户的决定」），测试逐字锁住，要改先问用户。
// 打包规则：这个档不能 import 别档；顶层名字一律 bot／BOT_ 开头。

export const BOT_NOT_UNDERSTOOD = '没看懂这笔帐，请传付款截图，或打像『午餐 12.50』这样的文字';
export const BOT_FOREIGN = '目前只支援 RM，这笔请手动记';
export const BOT_QUOTA = 'AI 记账次数用完了（每人 24 小时内 30 次），请晚点再试，或打开 App 手动记。';
export const BOT_DOWN = '现在记不了，请稍后再试，或打开 App 手动记。';
// 全站 24 小时次数用完（3f 审核 I-1，用户 2026-11-28 定）：不说成个人用完
export const BOT_QUOTA_SITE = '今天大家的 AI 记账次数用完了，晚点再试，或打开 App 手动记。';
export const BOT_IMAGE_BAD = '这张图片读不了，请传截图（JPG／PNG，5 MB 以内）。';
export const BOT_UNLINKED_START = '请先点下方按钮打开记账、用邮箱登录。';
export const BOT_SKIPPED = '好，这笔不记。';
// 充值失败问句按［不用］（k:）之后的字（第二批 Task 13；主控草稿，等用户定字）
export const BOT_KEEP = '好，不撤销。';
// 用户 2026-11-27：给用户看的文字不出现 Claude／Anthropic，统一说「AI 服务商」（但不说成是我们自己的 AI）；文字尽量简短
export const BOT_HELP = '传付款截图，或打「午餐 12.50」「昨天 晚餐 15」「工资 3000」，就会自动记一笔。记错了按［改分类］或［撤销］；改讯息不会改账，请按［改分类］或到 App 改。没有回应就再传一次。\n'
  + '截图、文字和分类名称会交给 AI 服务商自动识别，服务商一般最多保存 30 天；我们不存截图。目前只支援 RM。';
// 同意说明：用户 2026-11-27 给的原文
export const BOT_CONSENT = '第一次用 AI 记账前请先看：你传的截图、文字和分类名称，会交给 AI 服务商自动识别金额和分类，服务商一般最多保存 30 天。'
  + '我们这里不存截图；截图只留在你和 bot 的聊天记录里，可以自己删。\n同意后，请再传一次这笔。';
export const BOT_CONSENT_OK = '✅ 已同意。现在可以传付款截图，或打「午餐 12.50」记账了。';

// 按按钮后的短字（answerCallbackQuery，0–200 字）。
// BOT_ANS_DELETED 也当整则讯息的内容用：按［撤销］（u）、［改分类］（c）、［取消］（b）、选分类（s）碰到已删的账，
// 讯息改成这句、拿掉按钮，改不了才当短字（第二批 Task 15b、15d）
export const BOT_ANS_EXPIRED = '这个按钮已经过期了。';
export const BOT_ANS_DELETED = '这笔已经删除了。';
export const BOT_ANS_CAT_CHANGED = '分类有变动，请重新按［改分类］。';
export const BOT_ANS_UNDONE = '已撤销';
export const BOT_ANS_RECORDED = '已记好';
export const botAnsCategory = (name: string) => `已改成 ${name}`;

const BOT_APP_URL = 'https://jizhang.adteoh.com/';
const BOT_NOTE_SHOW = 30;
const BOT_CAT_MAX = 30;

// 与 App 的 js/money.js formatRM 相同（测试比对）
export function botFormatRM(minor: number): string {
  const abs = Math.abs(Math.trunc(minor));
  const i = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${minor < 0 ? '−' : ''}RM ${i}.${String(abs % 100).padStart(2, '0')}`;
}

function botMonthDay(day: string): string {
  const [, m, d] = day.split('-');
  return `${Number(m)}月${Number(d)}日`;
}

function botNotePart(note: string): string {
  if (!note) return '';
  const cp = [...note];
  return `（${cp.length > BOT_NOTE_SHOW ? cp.slice(0, BOT_NOTE_SHOW).join('') + '…' : note}）`;
}

// kind 'income' → 金额前加「+」，标题加「收入」（用户 2026-11-27）；没给或其他值当支出、照旧
// keyword（3e）：这笔的分类是用户关键词决定的 → 「已记」回复最后加「 · 关键词 xxx」（纯文字，没有 parse_mode）
type BotLine = { amountMinor: number; categoryName: string; note: string; occurredOn: string; today: string; kind?: string; keyword?: string };

function botLine(d: BotLine): string {
  return `${d.categoryName} ${d.kind === 'income' ? '+' : ''}${botFormatRM(d.amountMinor)}${botNotePart(d.note)}${d.occurredOn !== d.today ? ` · ${botMonthDay(d.occurredOn)}` : ''}`;
}

export function botRecordedText(d: BotLine): string {
  return `✅ 已记${d.kind === 'income' ? '收入' : ''}：${botLine(d)}${d.keyword ? ` · 关键词 ${d.keyword}` : ''}`;
}

export function botUndoneText(d: BotLine): string {
  return `↩️ 已撤销${d.kind === 'income' ? '收入' : ''}：${botLine(d)}`;
}

// kind：这次要记的那笔（问句）的收支；收入标明「收入」＋「+」（用户 2026-11-27），支出照旧
export function botSimilarText(
  similar: { amount_minor: number; note: string; occurred_on: string } | null | undefined, catName: string, today: string,
  kind?: string,
): string {
  const inc = kind === 'income';
  if (!similar) return inc ? '已经有一笔差不多的收入。还要记这一笔吗？' : '已经有一笔差不多的账。还要记这一笔吗？';
  const when = similar.occurred_on === today ? '今天' : botMonthDay(similar.occurred_on);
  return `${when}已经有一笔差不多的${inc ? '收入' : ''}：${catName} ${inc ? '+' : ''}${botFormatRM(similar.amount_minor)}`
    + `${botNotePart(similar.note)}。还要记这一笔吗？`;
}

// 不是今天的账就带日期（用户决定 6，2026-11-27）
export function botBigText(
  pending: { amount_minor: number; occurred_on: string; kind?: string }, catName: string, today: string,
): string {
  const day = pending.occurred_on !== today ? ` · ${botMonthDay(pending.occurred_on)}` : '';
  const amt = pending.kind === 'income' ? `收入是 +${botFormatRM(pending.amount_minor)}` : `金额是 ${botFormatRM(pending.amount_minor)}`;
  return `截图上的${amt}（${catName}${day}），要记吗？`;
}

export function botCategoryPrompt(truncated: boolean): string {
  return truncated ? '要改成哪个分类？（其余分类请到 App 改）' : '要改成哪个分类？';
}

// ---------- 按钮 ----------
type BotButton = { text: string; callback_data: string } | { text: string; web_app: { url: string } };
export type BotMarkup = { inline_keyboard: BotButton[][] };

export function botRecordedKeyboard(tx: string): BotMarkup {
  return { inline_keyboard: [[{ text: '改分类', callback_data: `c:${tx}` }, { text: '撤销', callback_data: `u:${tx}` }]] };
}

export function botAskKeyboard(pending: string, reason: 'similar' | 'big'): BotMarkup {
  return { inline_keyboard: [[
    { text: reason === 'big' ? '要记' : '还要记', callback_data: `y:${pending}` }, { text: '不用', callback_data: `n:${pending}` }]] };
}

// 充值失败（第二批 Task 13）：［撤销］用现有的 u:（svc_bot_undo），［不用］是新的 k:（只改字、不动账）
export function botTopupFailKeyboard(tx: string): BotMarkup {
  return { inline_keyboard: [[{ text: '撤销', callback_data: `u:${tx}` }, { text: '不用', callback_data: `k:${tx}` }]] };
}

export function botConsentKeyboard(): BotMarkup {
  return { inline_keyboard: [[{ text: '同意并开始', callback_data: 'a:1' }]] };
}

export function botUnlinkedKeyboard(): BotMarkup {
  return { inline_keyboard: [[{ text: '记账', web_app: { url: BOT_APP_URL } }]] };
}

// 分类 id 的 SHA-256 前 8 位 hex：选分类的按钮带它，按下时核对清单有没有变（分类 id 最长 64 字，放不进 64 bytes）
export async function botCatHash(id: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)));
  return [...h.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 分类选单：按清单顺序（支出在前）、每排 3 个、最多 30 个、最后［取消］
export async function botCategoryKeyboard(tx: string, cats: { id: string; name: string }[]): Promise<{ markup: BotMarkup; truncated: boolean }> {
  const shown = cats.slice(0, BOT_CAT_MAX);
  const buttons = await Promise.all(shown.map(async (c, i) => ({ text: c.name, callback_data: `s:${tx}:${i}:${await botCatHash(c.id)}` })));
  const rows: BotButton[][] = [];
  for (let i = 0; i < buttons.length; i += 3) rows.push(buttons.slice(i, i + 3));
  rows.push([{ text: '取消', callback_data: `b:${tx}` }]);
  return { markup: { inline_keyboard: rows }, truncated: cats.length > BOT_CAT_MAX };
}

const BOT_UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const BOT_CB_ID = new RegExp(`^([ucbynk]):(${BOT_UUID})$`);
const BOT_CB_SEL = new RegExp(`^s:(${BOT_UUID}):(0|[1-9]\\d?):([0-9a-f]{8})$`);

export type BotCallback =
  | { op: 'u' | 'c' | 'b' | 'y' | 'n' | 'k'; id: string }
  | { op: 's'; id: string; idx: number; h: string }
  | { op: 'a' };

// 按钮资料当不可信输入：格式严格，不合格一律 null
export function botParseCallback(data: unknown): BotCallback | null {
  if (typeof data !== 'string' || data === '' || new TextEncoder().encode(data).length > 64) return null;
  if (data === 'a:1') return { op: 'a' };
  let m = data.match(BOT_CB_ID);
  if (m) return { op: m[1] as 'u' | 'c' | 'b' | 'y' | 'n' | 'k', id: m[2] };
  m = data.match(BOT_CB_SEL);
  if (m) {
    const idx = Number(m[2]);
    return idx < BOT_CAT_MAX ? { op: 's', id: m[1], idx, h: m[3] } : null;
  }
  return null;
}
