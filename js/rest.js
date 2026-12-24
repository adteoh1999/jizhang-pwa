// PostgREST 请求小工具（2e）。不打印回应内容或 token；出错只回状态码与 PostgREST 的 code。
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

// 上传栏位（本地专用的 dirty、sync_error 不送；user_id 由服务器默认 auth.uid() 补）
export const UPLOAD_COLUMNS = Object.freeze({
  transactions: Object.freeze(['id', 'kind', 'amount_minor', 'category_id', 'occurred_on', 'note', 'created_at', 'updated_at', 'deleted']),
  categories: Object.freeze(['id', 'kind', 'name', 'icon', 'sort', 'updated_at', 'deleted']),
  category_keywords: Object.freeze(['keyword', 'category_id', 'updated_at', 'deleted']),
  // 卡包（第 4 件）：服务器 public.cards（06-cards.sql）的栏位；本机存在 meta 的 card:<id>（本机多带 dirty、sync_error、ledgerId）
  cards: Object.freeze(['id', 'kind', 'type', 'name', 'first4', 'last4', 'due_kind', 'due_month', 'due_day',
    'amount_minor', 'record_expense', 'category_id', 'note', 'paid_through', 'start_on', 'sort', 'updated_at', 'deleted']),
});
// 下载栏位（auto）：transactions 多拿 via（服务器标的「怎么记的」，'tng'＝TNG 通知自动记；服务器说了算，
// 只下载、绝不上传——上面的 UPLOAD_COLUMNS 不能加）；其他表＝上传栏位。
// source（小轮 B2）：服务器的「谁记的」（manual／bot／import，01-tables.sql 本来就有）。不放进固定的上传栏位；
// 只有标了 bot 的那一批用 upsertRows 的 source 选项另外传（v5.0 AI 记账：新增时服务器照它写，改旧账时服务器保持旧值）。
// pocket_id（Pocket）：App 会改这一栏，但不放进固定的上传栏位——这次真的换过 Pocket 的列（本机记号 pocket_set）
// 才用 upsertRows 的 pocket 选项另外传，不然会用旧值（或 null）盖掉服务器的。
// 部署顺序（via、pocket_id；source 本来就有、不用跑 SQL）：一定先在服务器跑 SQL 加这一栏，再上线这版 App；顺序反了 select= 会 4xx，App 整个下载失败（这里不做后备）。
export const PULL_COLUMNS = Object.freeze({
  transactions: Object.freeze([...UPLOAD_COLUMNS.transactions, 'via', 'source', 'pocket_id']),
  categories: UPLOAD_COLUMNS.categories,
  category_keywords: UPLOAD_COLUMNS.category_keywords,
  cards: UPLOAD_COLUMNS.cards,
});
// 每张表的主键栏位（3e）：关键词表没有 id，主键是 (user_id, keyword)。本地把 id 当 keyword 的别名，
// 只在这里设定：上传 on_conflict、回传与拉取用 PostgREST 别名 id:keyword、排序与 keyset 用 keyword。
// TABLE_KEY 维持这三个键（tests/rest-keywords.test.js:16 锁住；第 4 件主控裁定）。
// TABLE_KEY 没写、但在 UPLOAD_COLUMNS 里 → 'id'（卡片）；都不是 → undefined（未知的表跟以前一样拿不到主键）
export const TABLE_KEY = Object.freeze({ transactions: 'id', categories: 'id', category_keywords: 'keyword' });
const own = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k); // 不用 Object.hasOwn：旧 WebView 没有
const keyOf = (table) => (own(TABLE_KEY, table) ? TABLE_KEY[table] : own(UPLOAD_COLUMNS, table) ? 'id' : undefined);
// select 的 id：主键就是 id → 'id'；否则 PostgREST 别名 'id:<主键>'
const idSelect = (table) => (keyOf(table) === 'id' ? 'id' : `id:${keyOf(table)}`);
const DEFAULT_TIMEOUT_MS = 15_000;
export const SELECT_TIMEOUT_MS = 20_000;
export const PAGE_SIZE = 1000;

const pick = (row, cols) => Object.fromEntries(cols.map((c) => [c, row[c]]));

/**
 * upsert（服务器端 trigger 决定最后修改者胜；较旧的会被略过、不在回传里）。
 * 回 {status, rows, errorCode}：rows 只有 id、updated_at（成功才有）；status 0 = 网络错或超时。
 * pocket：账目多传 pocket_id 这一栏（只给换过 Pocket 的那一批用；没有这个键＝拿出来，送 null）。
 * source：账目多传 source（只给标了 bot 的那一批用）。
 */
export async function upsertRows(fetchFn, table, rows, accessToken, { timeoutMs = DEFAULT_TIMEOUT_MS, pocket = false, source = false } = {}) {
  const isTx = table === 'transactions';
  const withPocket = pocket && isTx;
  const cols = isTx ? [...UPLOAD_COLUMNS.transactions, ...(pocket ? ['pocket_id'] : []), ...(source ? ['source'] : [])] : UPLOAD_COLUMNS[table];
  if (!cols) throw new Error(`未知的表：${table}`);
  const url = `${SUPABASE_URL}/rest/v1/${table}?on_conflict=user_id,${keyOf(table)}&columns=${cols.join(',')}&select=${idSelect(table)},updated_at`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=representation',
      },
      body: JSON.stringify(rows.map((r) => pick(withPocket ? { ...r, pocket_id: r.pocket_id ?? null } : r, cols))),
      signal: ctrl.signal,
      cache: 'no-store', // 游标没动时网址相同：不能拿浏览器快取的旧结果
    });
    let body = null;
    try { body = await res.json(); } catch { /* 不是 JSON */ }
    const ok = res.status >= 200 && res.status < 300;
    const errorCode = !ok && body && typeof body.code === 'string' ? body.code : null;
    // rows：2xx 且回应是清单才有；2xx 但不是清单 → null（呼叫者当失败，不能当全部成功）
    return { status: res.status, rows: ok && Array.isArray(body) ? body : null, errorCode };
  } catch {
    return { status: 0, rows: null, errorCode: null };
  } finally {
    clearTimeout(timer);
  }
}

// 值用双引号包、整段编码（时间里的 + 必须变 %2B，否则会被当空格）
const q = (v) => `%22${encodeURIComponent(String(v).replace(/[\\"]/g, '\\$&'))}%22`; // " 与 \ 前加反斜线（PostgREST 规则）

/**
 * 拉一页（2e-2）：依 (server_updated_at, id) 排序，每页 1000 列。
 * - after 有值（上一页最后一列的原字串）→ keyset：or=(gt ts, and(eq ts, id gt id))
 * - 否则 since 有值 → server_updated_at=gt.since（增量）；都没有 → 完整拉取
 * 回 {status, rows, errorCode}：rows 只有 2xx 且是清单才有；status 0 = 网络错或超时。
 */
export async function selectPage(fetchFn, table, { after = null, since = null } = {}, accessToken, { timeoutMs = SELECT_TIMEOUT_MS } = {}) {
  const cols = PULL_COLUMNS[table];
  if (!cols) throw new Error(`未知的表：${table}`);
  const key = keyOf(table);
  const sel = [...cols, 'server_updated_at', ...(key === 'id' ? [] : [idSelect(table)])];
  let url = `${SUPABASE_URL}/rest/v1/${table}?select=${sel.join(',')}`
    + `&order=server_updated_at.asc,${key}.asc&limit=${PAGE_SIZE}`;
  if (after) { // after.id：上一页最后一列的 id（关键词表就是 keyword）
    url += `&or=(server_updated_at.gt.${q(after.ts)},and(server_updated_at.eq.${q(after.ts)},${key}.gt.${q(after.id)}))`;
  } else if (since) {
    url += `&server_updated_at=gt.${encodeURIComponent(since)}`;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${accessToken}` },
      signal: ctrl.signal,
      cache: 'no-store', // 游标没动时网址相同：不能拿浏览器快取的旧结果
    });
    let body = null;
    try { body = await res.json(); } catch { /* 不是 JSON */ }
    const ok = res.status >= 200 && res.status < 300;
    const errorCode = !ok && body && typeof body.code === 'string' ? body.code : null;
    return { status: res.status, rows: ok && Array.isArray(body) ? body : null, errorCode };
  } catch {
    return { status: 0, rows: null, errorCode: null };
  } finally {
    clearTimeout(timer);
  }
}
