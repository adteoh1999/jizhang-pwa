// TNG 自动记账（Task 10）：Edge Function auto-key 的前端客户端（照 admin-api.js 的 post）。
// fetch 由外面传进来（测试注入假的）。回应原样交给呼叫的人判断；日志只记「动作＋状态码」，
// 绝不印 token 或回应内容（create／reset 的回应里有密钥）。
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const AUTO_KEY_URL = `${SUPABASE_URL}/functions/v1/auto-key`;
const AUTO_KEY_TIMEOUT_MS = 15_000; // 服务器最坏约 13 秒（查身份 3＋站主 3＋名单 3＋写入 4）

const isObj = (b) => !!b && typeof b === 'object' && !Array.isArray(b);

/**
 * 叫 auto-key：回 {status, body}；body 是物件或 null（不是 JSON、是阵列都当 null）。
 * 网络错误、逾时 → {status: 0, body: null}（逾时时服务器可能已经做完，呼叫的人要再问一次状态）。
 * 逾时用 AbortController（iOS 15 没有 AbortSignal.timeout）。payload 是 {...args, action}：args 盖不掉 action。
 */
export async function callAutoKey(fetchFn, accessToken, action, args = {}, { timeoutMs = AUTO_KEY_TIMEOUT_MS } = {}) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  try {
    const res = await fetchFn(AUTO_KEY_URL, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...args, action }),
      signal: ctrl.signal,
    });
    let body = null;
    try { body = await res.json(); } catch { /* 不是 JSON */ }
    // 读内容时计时器到期（标头已到、内容被中止）也算逾时
    if (timedOut && body === null) return { status: 0, body: null };
    if (res.status < 200 || res.status >= 300) console.warn(`[auto] auto-key ${action} 失败：HTTP ${res.status}`);
    return { status: res.status, body: isObj(body) ? body : null };
  } catch {
    console.warn(`[auto] auto-key ${action} 失败：${timedOut ? '逾时' : '网络'}`);
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}
