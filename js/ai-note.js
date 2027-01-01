// AI 记账：叫 Edge Function ai-note 问分类（v5.0）、ai-photo 看单据（v6.2），和两个「可以」记在哪。日志只记状态码，绝不印句子、图、店名、token。
import { post } from './admin-api.js';
import { getValidSession } from './auth.js';
import { isValidDateString } from './dates.js';
import { MAX_MINOR } from './money.js';

export const AI_NOTE_TIMEOUT_MS = 16_000; // 服务器最坏约 15 秒（查登录 3＋扣次数 4＋AI 8）：App 先放弃的话，次数会白扣
export const AI_PHOTO_TIMEOUT_MS = 24_000; // 服务器从收图开始最多 23 秒
const CATS_MAX = 100; // 服务器一次最多收这么多
const slim = (cats) => cats.slice(0, CATS_MAX).map(({ id, name, kind }) => ({ id, name, kind }));
const isKind = (k) => k === 'expense' || k === 'income';

/**
 * 两个函数共用的那一套。key：同意记在哪个 meta（{ user, on }，记在这台手机、跟着账号；登出时跟其他 meta 一起清掉）。
 * read(body)：看懂了回要给画面的东西，看不懂回 null。
 * consent()：同意了吗（true／false；没回答过、换了账号、读不到 → null）。setConsent(on)：存不进会丢错。
 * ask(payload)：不会 reject：{ ok: true, …read 回的 }，或
 * { ok: false, reason: 'off'（没同意，什么都没送出）| 'limit'（次数用完）| 'offline'（这台没网）| 'net'（其他：没回、坏了、要重新登录） }。
 */
function createAsker({
  store, fetchFn, userId,
  isOnline = () => globalThis.navigator?.onLine !== false,
  getSession = (failedToken) => getValidSession(store, fetchFn, { failedToken, waitMs: 3000 }),
}, { fn, key, timeoutMs, read }) {
  const failed = () => ({ ok: false, reason: isOnline() ? 'net' : 'offline' });

  async function send(payload) {
    if (!isOnline()) return failed();
    let token = null;
    for (let i = 0; i < 2; i += 1) {
      const { session } = await getSession(token);
      if (!session || session.user_id !== userId) return failed();
      token = session.access_token;
      const { status, body } = await post(fetchFn, fn, token, payload, timeoutMs);
      const got = status === 200 && body ? read(body) : null;
      if (got) return { ok: true, ...got };
      console.warn(`[${fn}] 失败：HTTP ${status}`);
      if (status === 429) return { ok: false, reason: 'limit' };
      if (status !== 401) return failed();
    }
    return failed();
  }

  async function consent() {
    const v = await store.getMeta(key).catch(() => null);
    return v && v.user === userId ? v.on === true : null;
  }

  return {
    consent,
    async setConsent(on) {
      await store.setMeta(key, { user: userId, on });
    },
    async ask(payload) {
      try {
        if (await consent() !== true) return { ok: false, reason: 'off' };
        return await send(payload);
      } catch (e) { // 本机资料库读不到之类：只记种类
        console.warn(`[${fn}] 本机出错：${e?.name || 'Error'}`);
        return failed();
      }
    },
  };
}

/** ask({ text, cats })：问这句是哪个分类。cats＝支出、收入还在用的分类。回 { ok: true, categoryId, kind }（AI 也认不出 → 都是 null）。 */
export function createAiNote(deps) {
  const it = createAsker(deps, {
    fn: 'ai-note', key: 'ai_note_ok', timeoutMs: AI_NOTE_TIMEOUT_MS,
    read(body) {
      if (body.category_id === null) return { categoryId: null, kind: null };
      return typeof body.category_id === 'string' && isKind(body.kind) ? { categoryId: body.category_id, kind: body.kind } : null;
    },
  });
  return { ...it, ask: ({ text, cats }) => it.ask({ text, cats: slim(cats) }) };
}

const NO = ['many', 'other', 'failed', 'self', 'foreign', 'amount'];
/** ai-photo 回的那包（supabase/functions/ai-photo 的 photoJudge）：样子对才收，不认得的栏位丢掉。 */
function readPhoto(b) {
  if (b.r === 'no') return NO.includes(b.why) ? { answer: { r: 'no', why: b.why } } : null;
  const { state, kind, amount_minor, label, clear, merchant, fuel, category_id, date } = b;
  const ok = b.r === 'ok' && ['paid', 'pending', 'unpaid'].includes(state) && isKind(kind)
    && Number.isInteger(amount_minor) && amount_minor > 0 && amount_minor <= MAX_MINOR
    && typeof label === 'string' && typeof clear === 'boolean' && typeof merchant === 'string' && typeof fuel === 'boolean'
    && (category_id === null || typeof category_id === 'string') && (date === '' || isValidDateString(date));
  return ok ? { answer: { r: 'ok', state, kind, amount_minor, label, clear, merchant, fuel, category_id, date } } : null;
}

/** ask({ image, cats })：看一张单据、截图（JPEG 的 base64）。回 { ok: true, answer }：{ r: 'ok', … } 是哪一笔，{ r: 'no', why } 是为什么不记。 */
export function createAiPhoto(deps) {
  const it = createAsker(deps, { fn: 'ai-photo', key: 'ai_photo_ok', timeoutMs: AI_PHOTO_TIMEOUT_MS, read: readPhoto });
  return { ...it, ask: ({ image, cats }) => it.ask({ image, cats: slim(cats) }) };
}
