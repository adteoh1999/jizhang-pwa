// 叫 Edge Function pocket。日志只记动作和状态码，绝不印 token、名字、邀请码或回应内容。
import { post } from './admin-api.js';

export const POCKET_TIMEOUT_MS = 15_000; // 服务器最坏约 7 秒（查身份 3＋资料库 4）

/**
 * 回 { status, body }：body 是物件或 null（不是 JSON、是阵列都当 null）；断网、逾时 → { status: 0, body: null }。
 * 逾时的时候服务器可能已经做完，呼叫的人要再拿一次清单。内容是 { ...args, action }：args 盖不掉 action。
 */
export async function callPocket(fetchFn, accessToken, action, args = {}) {
  const { status, body } = await post(fetchFn, 'pocket', accessToken, { ...args, action }, POCKET_TIMEOUT_MS);
  if (status < 200 || status >= 300) console.warn(`[pocket] ${action} 失败：HTTP ${status}`);
  return { status, body: body && typeof body === 'object' && !Array.isArray(body) ? body : null };
}
