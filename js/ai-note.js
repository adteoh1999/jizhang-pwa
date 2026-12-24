// AI 记账（v5.0）：叫 Edge Function ai-note 问分类，和「可以问 AI」记在哪。日志只记状态码，绝不印句子、分类名、token。
import { post } from './admin-api.js';
import { getValidSession } from './auth.js';

export const AI_NOTE_TIMEOUT_MS = 16_000; // 服务器最坏约 15 秒（查登录 3＋扣次数 4＋AI 8）：App 先放弃的话，次数会白扣
const CATS_MAX = 100; // 服务器一次最多收这么多
const CONSENT = 'ai_note_ok'; // meta：{ user, on }。记在这台手机、跟着账号；登出时跟其他 meta 一起清掉

/**
 * consent()：同意问 AI 了吗（true／false；没回答过、换了账号、读不到 → null）。setConsent(on)：存不进会丢错。
 * ask({ text, cats })：问这句是哪个分类。cats＝支出、收入还在用的分类。不会 reject：
 * { ok: true, categoryId, kind }（AI 也认不出 → categoryId 是 null），或
 * { ok: false, reason: 'off'（没同意，一个字都没送出）| 'limit'（次数用完）| 'offline'（这台没网）| 'net'（其他：没回、坏了、要重新登录） }。
 */
export function createAiNote({
  store, fetchFn, userId,
  isOnline = () => globalThis.navigator?.onLine !== false,
  getSession = (failedToken) => getValidSession(store, fetchFn, { failedToken, waitMs: 3000 }),
}) {
  const failed = () => ({ ok: false, reason: isOnline() ? 'net' : 'offline' });

  async function send(payload) {
    if (!isOnline()) return failed();
    let token = null;
    for (let i = 0; i < 2; i += 1) {
      const { session } = await getSession(token);
      if (!session || session.user_id !== userId) return failed();
      token = session.access_token;
      const { status, body } = await post(fetchFn, 'ai-note', token, payload, AI_NOTE_TIMEOUT_MS);
      if (status === 200 && body && body.category_id === null) return { ok: true, categoryId: null, kind: null };
      if (status === 200 && body && typeof body.category_id === 'string' && (body.kind === 'expense' || body.kind === 'income')) {
        return { ok: true, categoryId: body.category_id, kind: body.kind };
      }
      console.warn(`[ai-note] 失败：HTTP ${status}`);
      if (status === 429) return { ok: false, reason: 'limit' };
      if (status !== 401) return failed();
    }
    return failed();
  }

  async function consent() {
    const v = await store.getMeta(CONSENT).catch(() => null);
    return v && v.user === userId ? v.on === true : null;
  }

  return {
    consent,
    async setConsent(on) {
      await store.setMeta(CONSENT, { user: userId, on });
    },
    async ask({ text, cats }) {
      try {
        if (await consent() !== true) return { ok: false, reason: 'off' };
        return await send({ text, cats: cats.slice(0, CATS_MAX).map(({ id, name, kind }) => ({ id, name, kind })) });
      } catch (e) { // 本机资料库读不到之类：只记种类
        console.warn(`[ai-note] 本机出错：${e?.name || 'Error'}`);
        return failed();
      }
    },
  };
}
