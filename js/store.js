// 资料仓库：记忆体快取 + 串行写入队列。先写 db，成功后才更新快取并通知。
import { uuid as defaultUuid } from './uuid.js';
import {
  defaultCategories, buildTransaction, buildCategory, markDeleted, markRestored, ValidationError, DEFAULT_EPOCH,
  nextUpdatedAt, normalizeKeyword, checkKeyword, buildKeyword,
} from './model.js';
import { compareTx } from './stats.js';
import { toCSV, parseCSV, planImport } from './csv.js';
import { normalizeTs, isUuid, isLowerUuid, tidyRows } from './timefmt.js';
import { shouldTakeRemote } from './merge.js';
import { UPLOAD_COLUMNS } from './rest.js';
import { buildCard, paymentTxId, ruleOf, sameRule } from './cards.js';
import { stackOrder } from './pocket.js';
import { todayMY, cardState, prevPeriod, firstPeriod, PERIOD_MONTH, PERIOD_YEAR } from './card-periods.js';

// 3e 加关键词（本地 id＝keyword）；第 4 件加卡片（不是资料库的表：存在 meta 的 card:<id>，commit 负责转换）
const TABLES = ['transactions', 'categories', 'category_keywords', 'cards'];
const CARD_PREFIX = 'card:';
const NO_POCKETS = Object.freeze({ list: [], rows: {}, at: null, recent: [], photos: {}, mine: null });
/** 清单里每个「我」的头像都跟着 mine（换了照片，每个 Pocket 一起变）；本来就一样的不动，旧资料不会多出栏位。 */
const withMine = (list, mine) => list.map((p) => (p.members?.some((m) => m.me && (m.av ?? null) !== mine)
  ? { ...p, members: p.members.map((m) => (m.me ? { ...m, av: mine } : m)) } : p));
const hasOwn = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k); // 不用 Object.hasOwn：旧 WebView 没有
// 设备设定（不属于任何账号）：清空本机账本时保留
export const INSTALL_HINT_KEY = 'installHintDismissed';
const DEVICE_META = [INSTALL_HINT_KEY];
const withoutSyncError = (r) => { const { sync_error: _drop, ...rest } = r; return rest; };
// 卡片的到期规则（四个栏位；ruleOf／sameRule 在 js/cards.js，卡包页也用同一份）。撤销「我还了」「改回还没还」时，规则要跟
// 动作当时一样才改卡片：改规则会把 paid_through 重设成 ''，跟「退到 ''」写的值一样，不比规则就会把旧规则的期代号写到
// 新规则的卡上（主控裁定 Task 7 顾虑 1）
// via（auto）：只有账目有。服务器标的「怎么记的」（'tng'＝TNG 通知自动记），服务器说了算、不参加 LWW、App 不上传。
// 格式同服务器的检查；不合格当 null。本机的 null 一律「不放键」（旧资料、旧测试的形状不变）。
const VIA_RE = /^[a-z][a-z0-9_]{1,19}$/;
function normVia(v) { return typeof v === 'string' && VIA_RE.test(v) ? v : null; }
// source（小轮 B2）：跟 via 同一套规则。本机只留 'bot'（bot 打字、截图、自动记账都是），manual、import、其他值一律当 null、不放键
function normSource(v) { return v === 'bot' ? 'bot' : null; }
// 只换 via、source 这两栏（null → 拿掉键），其他栏位（dirty、updated_at、sync_error…）原样
const withMarks = (r, via, source) => {
  const { via: _via, source: _source, ...rest } = r;
  if (via !== null) rest.via = via;
  if (source !== null) rest.source = source;
  return rest;
};

export function createStore({ db, now = () => new Date(), uuid = defaultUuid }) {
  const txs = new Map(); // 含已删除
  const cats = new Map(); // 含已删除
  const kws = new Map(); // 关键词（含已删除），key＝id＝keyword
  const cardMap = new Map(); // 卡片（含已删除）；快取的列不带 ledgerId
  let staleCardKeys = []; // 旧卡片键：载入时 ledgerId 对不上的 card:*，下一次核对账本的写入一起删（审核 S1）
  // Pocket 从服务器拿来的清单和别人的账：只放这里（存在 meta 的 pocketCache，值带账本代号），绝不进 txs——
  // 首页、统计、CSV、同步才碰不到别人的账
  let pocketCache = NO_POCKETS;
  const listeners = new Set();
  const localListeners = new Set(); // 只有用户的写入才通知（同步用来排程上传）
  const ledgerListeners = new Set(); // 账本被别的分页换掉（换账号清除）时通知画面
  let ledgerId = null; // 载入时的账本代号：resetForAccount 每次换新；用户写入时在同一次写入里核对
  let queue = Promise.resolve();

  const ctx = () => ({ now: now(), uuid });
  const copy = (r) => Object.freeze({ ...r });

  // 「我还了」「改回还没还」的撤销凭证：只在记忆体（画面原样交回 revertCardChange），只认这个 store 发出的那个物件。
  // 每张卡只有最新那张有效：同一张卡发新凭证时，之前发出、还没用掉的一律作废（A0 补做 2d：不然「我还了 → 改回还没还
  // → 再我还了同一期」之后拿第一张撤销，卡片会退回上一期、新记的那笔被标删除）。不同卡互不影响。
  const cardTokens = new WeakSet();
  const latestCardToken = new Map(); // 卡 id → 这张卡最新发出、还没用掉的凭证
  function issueCardToken(fields) {
    const token = Object.freeze(fields);
    const old = latestCardToken.get(token.cardId);
    if (old) cardTokens.delete(old);
    cardTokens.add(token);
    latestCardToken.set(token.cardId, token);
    return token;
  }
  // 撤销时账目要写的那一列（一律是新的修改）；不用写 → null（那笔已经不在、或已经是动作前的样子）
  function revertedTx(token, at) {
    const t = token.txId === null ? undefined : txs.get(token.txId);
    if (!t) return null;
    const b = token.txBefore;
    if (token.op === 'unpay') return t.deleted ? markRestored(t, at) : null; // 「改回还没还」删掉的 → 复活
    if (b === null || b.deleted) return t.deleted ? null : markDeleted(t, at); // 「我还了」之前没有这笔 → 标删除
    return buildTransaction({ // 之前有内容（别台记过、被这次覆盖）→ 写回原内容
      kind: b.kind, amountMinor: b.amount_minor, categoryId: b.category_id, occurredOn: b.occurred_on, note: b.note, pocketId: b.pocket_id ?? null,
    }, t, { now: at, uuid });
  }

  function enqueue(job) {
    const run = queue.then(job);
    queue = run.catch(() => {}); // 失败不阻断后续写入
    return run;
  }

  function notify() {
    for (const fn of [...listeners]) {
      try { fn(); } catch (e) { console.error(e); }
    }
  }

  function ledgerChanged() {
    for (const fn of [...ledgerListeners]) { try { fn(); } catch (err) { console.error(err); } }
  }

  function notifyLocal() {
    for (const fn of [...localListeners]) {
      try { fn(); } catch (e) { console.error(e); }
    }
  }
  // 旧引擎写回前核对：owner 给了却已不是 owner_user_id（别的分页换了账号）→ false（审核 5 S-4）
  // owner 必须是账号 id；只有 setMeta 另外接受 null＝核对「还没归属」（写 syncPromptDismissed 用，Task 10 前；
  // 资料列的写回不放宽，2f 整体审核小事）
  const ownerOk = async (owner, { allowNull = false } = {}) => owner === undefined
    || ((owner !== null || allowNull) && ((await db.getMeta('owner_user_id')) ?? null) === owner);
  // 先读一次（早点发现、不必写），写入时再在同一个 transaction 里核对一次（审核 S-1）。不符 → null
  async function ownerCommit(owner, changes, opts = {}) {
    if (owner === undefined) { await commit(changes, opts); return true; }
    try {
      await commit(changes, { ...opts, expect: { owner_user_id: owner, ledgerId } }); // 账本代号也要相同（复审 2）
      return true;
    } catch (e) {
      if (e && e.name === 'MetaMismatch') return null;
      throw e;
    }
  }
  const mapOf = (table) => {
    if (table === 'transactions') return txs;
    if (table === 'categories') return cats;
    if (table === 'category_keywords') return kws;
    if (table === 'cards') return cardMap;
    throw new Error(`未知的表：${table}`);
  };

  // 载入卡片（init、reloadFromDb）：值不是物件、ledgerId 不是目前账本（含值里没有 ledgerId 键）、键跟值的 id 对不上
  // → 当不存在，键记进旧卡片键。清单每次整份换掉（不累加）：别的分页以目前账本写回同一个键后，重读就不算旧了。
  // 目前账本 ledgerId 永远不是 undefined（没有＝null），所以值里没有 ledgerId 键也一定对不上。
  function loadCards(recs) {
    cardMap.clear();
    const stale = [];
    for (const { key, value } of recs) {
      if (!value || typeof value !== 'object' || value.ledgerId !== ledgerId
        || typeof value.id !== 'string' || key !== CARD_PREFIX + value.id) { stale.push(key); continue; }
      const { ledgerId: _drop, ...row } = value;
      cardMap.set(row.id, row);
    }
    staleCardKeys = stale;
  }

  function loadPockets(v) {
    pocketCache = v && v.ledgerId === ledgerId ? { list: v.list, rows: v.rows, at: v.at ?? null, recent: v.recent ?? [], photos: v.photos ?? {}, mine: v.mine ?? null } : NO_POCKETS;
  }
  /** 最近用过的 Pocket 排到最后。当下就换，写进资料库的排队：没写成只是下次开 App 不记得。 */
  function touchPocket(id) {
    if (!pocketCache.list.some((p) => p.id === id)) return;
    pocketCache = { ...pocketCache, recent: [...pocketCache.recent.filter((x) => x !== id), id] };
    enqueue(async () => {
      if (!pocketCache.recent.includes(id)) return; // 排队的时候登出了、那个 Pocket 没了
      await commit({ meta: { pocketCache: { ...pocketCache, ledgerId } } }, { expect: { ledgerId }, silent: true });
    }).catch((e) => console.error(`[pocket] 最近用过没存好：${e?.name || 'Error'}`));
  }

  // 卡片不是资料库的表（本机资料库不升版本）：changes.cards → meta 的 card:<id>（值多带 ledgerId）、
  // remove.cards → removeMeta、clear 里的 'cards' → clearMetaPrefix ['card:']。db 永远看不到 cards 键。
  // withStale（这次写入核对账本）→ 旧卡片键一起 removeMeta；同一次写入又写了同一个键的不删。
  // 没东西要删就不送 removeMeta（不送空阵列：没卡片的写入，db 收到的键跟以前一样）。
  function toDbChanges(changes, withStale) {
    const { cards: rows, ...out } = changes;
    const rmCards = (changes.remove && changes.remove.cards) || [];
    if (changes.remove && hasOwn(changes.remove, 'cards')) {
      const { cards: _drop, ...rm } = changes.remove;
      if (Object.keys(rm).length) out.remove = rm; else delete out.remove;
    }
    const cl = changes.clear || [];
    if (cl.includes('cards')) {
      const rest = cl.filter((s) => s !== 'cards');
      if (rest.length) out.clear = rest; else delete out.clear;
      out.clearMetaPrefix = [...(changes.clearMetaPrefix || []), CARD_PREFIX];
    }
    if (rows && rows.length) {
      out.meta = { ...changes.meta };
      for (const r of rows) out.meta[CARD_PREFIX + r.id] = { ...r, ledgerId };
    }
    // 游标自愈（主控裁定，Task 8）：两个分页同时开时，落后的分页可能把别的分页刚用目前账本写回的好卡当旧键删掉。
    // 真的有旧卡片键要删 → 同一次写入把 cursor:cards 设成 null（这次自己带的游标也盖掉），下一轮卡片完整重拉、补回误删的。
    if (withStale && staleCardKeys.some((k) => !hasOwn(out.meta || {}, k))) out.meta = { ...out.meta, 'cursor:cards': null };
    const written = out.meta || {};
    const drop = [...(changes.removeMeta || []), ...rmCards.map((id) => CARD_PREFIX + id), ...(withStale ? staleCardKeys : [])];
    const rmMeta = [...new Set(drop)].filter((k) => !hasOwn(written, k));
    if (rmMeta.length) out.removeMeta = rmMeta; else delete out.removeMeta;
    return out;
  }

  // 写入 db，成功后套用到快取并通知。local：用户的写入（同步会排程上传）；silent：不通知画面。
  // 用户的写入一律核对账本代号（审核 M-2）：别的分页已清除换账号 → 不写、通知画面、丢 LedgerChanged。
  // expect：额外要核对的 meta（引擎写回核对 owner，审核 S-1：与写入同一个 transaction）。
  // 旧卡片键只搭在核对账本（expect 带 ledgerId）的写入上：init 补默认分类、换账号、清空、没带 owner 的写回都不搭。
  async function commit(changes, { local = false, silent = false, expect } = {}) {
    const exp = local ? { ...expect, ledgerId } : expect;
    const withStale = !!exp && hasOwn(exp, 'ledgerId');
    const dbChanges = toDbChanges(changes, withStale);
    try {
      await db.write(exp ? { ...dbChanges, expect: exp } : dbChanges);
    } catch (e) {
      if (local && e && e.name === 'MetaMismatch') {
        ledgerChanged();
        const err = new Error('账本已在别的分页换成另一个账号');
        err.name = 'LedgerChanged';
        throw err;
      }
      throw e;
    }
    // 写入成功：旧卡片键已经一起删了（或全部卡片都清掉了）→ 清单清空；失败就留到下一次
    if (withStale || (changes.clear || []).includes('cards')) staleCardKeys = [];
    if (changes.clear) pocketCache = NO_POCKETS; // 换账号、登出清空：通知画面之前就要空
    for (const s of changes.clear || []) mapOf(s).clear();
    const rm = changes.remove || {};
    for (const t of TABLES) {
      const map = mapOf(t);
      for (const id of rm[t] || []) map.delete(id);
      for (const r of changes[t] || []) map.set(r.id, { ...r });
    }
    if (!silent) notify();
    if (local) notifyLocal();
  }

  const api = {
    init() {
      return enqueue(async () => {
        // 卡片（listMeta）与 ledgerId（getMeta）是两次独立的读取，不在同一个 transaction（审核 M-7）：中间别的分页换了账号
        // → 读到的卡全对不上 ledgerId、全进旧卡片键清单；下一次核对账本的写入删掉它们并把 cursor:cards 设成 null，
        // 卡片完整重拉补回（游标自愈）
        const [t, c, k, cd, lid, pk] = await Promise.all([db.getAll('transactions'), db.getAll('categories'), db.getAll('category_keywords'), db.listMeta(CARD_PREFIX), db.getMeta('ledgerId'), db.getMeta('pocketCache')]);
        txs.clear(); cats.clear(); kws.clear();
        ledgerId = lid ?? null;
        for (const r of t) txs.set(r.id, r);
        for (const r of c) cats.set(r.id, r);
        for (const r of k) kws.set(r.id, r);
        loadCards(cd);
        loadPockets(pk);
        if (cats.size === 0) await commit({ categories: defaultCategories() });
      });
    },

    /**
     * 别的分页拉回资料写进了资料库：重新读进快取并通知画面（2e-3）。
     * 账本代号已变（别的分页换了账号）→ 不换快取、通知 onLedgerChanged，回 'ledger-changed'。
     */
    reloadFromDb() {
      return enqueue(async () => {
        // 同 init：卡片与 ledgerId 是两次独立读取；中间别的分页换账号 → 读到的卡全进旧卡片键清单，靠游标自愈补回
        const [t, c, k, cd, lid, pk] = await Promise.all([db.getAll('transactions'), db.getAll('categories'), db.getAll('category_keywords'), db.listMeta(CARD_PREFIX), db.getMeta('ledgerId'), db.getMeta('pocketCache')]);
        if ((lid ?? null) !== ledgerId) { ledgerChanged(); return 'ledger-changed'; }
        txs.clear(); cats.clear(); kws.clear();
        for (const r of t) txs.set(r.id, r);
        for (const r of c) cats.set(r.id, r);
        for (const r of k) kws.set(r.id, r);
        loadCards(cd);
        loadPockets(pk);
        notify();
        return 'ok';
      });
    },

    transactions() {
      return [...txs.values()].filter((t) => !t.deleted).sort(compareTx).map(copy);
    },
    categories(kind) {
      return [...cats.values()].filter((c) => !c.deleted && c.kind === kind)
        .sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1)).map(copy);   // 同分照编号（同 bot-categories.ts）：不然刚同步回来和重新打开 App 顺序会变
    },
    categoryById(id) {
      const c = cats.get(id);
      return c ? copy(c) : undefined;
    },

    async saveTransaction(input) { return (await api.saveTransactions([input]))[0]; },
    /** 一次存好几笔（圆扣一句好几笔，v6.0）：要就全部存好，有一笔不合格就一笔都不存。 */
    saveTransactions(inputs) {
      return enqueue(async () => {
        const at = now().getTime();
        const recs = inputs.map((input, i) => built(input, new Date(at + i))); // 差 1 毫秒：同一天照写的先后排
        for (const r of recs) if (r.pocket_id && r.pocket_id !== txs.get(r.id)?.pocket_id) touchPocket(r.pocket_id); // 通知画面之前就排好
        await commit({ transactions: recs }, { local: true });
        return recs.map(copy);
      });
      function built(input, when) {
        const cat = cats.get(input.categoryId);
        if (!cat || cat.kind !== input.kind) throw new ValidationError('category');
        const existing = typeof input.id === 'string' ? txs.get(input.id) || null : null;
        // 带的 id 本地找不到、又不是小写 uuid（例如认领换 id 后，开着的旧面板存档）→ 换新 uuid，不用怪 id 新建
        if (!existing && typeof input.id === 'string' && !(isUuid(input.id) && input.id === input.id.toLowerCase())) {
          input = { ...input, id: undefined };
        }
        return buildTransaction(input, existing, { ...ctx(), now: when });
      }
    },
    /**
     * AI 记账（v5.0）：账先存好，AI 后来才回分类。那笔的 updated_at 还是 ifUpdatedAt（没被改过、没删）、分类合用才换；
     * 不然回 null、什么都不写。检查和写入在同一个 enqueue 里，中间插不进别的修改。
     */
    recategorize(id, { kind, categoryId, ifUpdatedAt }) {
      return enqueue(async () => {
        const t = txs.get(id);
        const cat = cats.get(categoryId);
        if (!t || t.deleted || t.updated_at !== ifUpdatedAt || !cat || cat.deleted || cat.kind !== kind) return null;
        const rec = buildTransaction({ kind, amountMinor: t.amount_minor, categoryId, occurredOn: t.occurred_on, note: t.note }, t, ctx());
        await commit({ transactions: [rec] }, { local: true });
        return copy(rec);
      });
    },
    /** 只改金额（油站先扣的那笔填实际的，v5.5）。没被改过才写，不然回 null；同 recategorize。 */
    setAmount(id, { amountMinor, ifUpdatedAt }) {
      return enqueue(async () => {
        const t = txs.get(id);
        if (!t || t.deleted || t.updated_at !== ifUpdatedAt) return null;
        const rec = buildTransaction({ kind: t.kind, amountMinor, categoryId: t.category_id, occurredOn: t.occurred_on, note: t.note }, t, ctx());
        await commit({ transactions: [rec] }, { local: true });
        return copy(rec);
      });
    },
    deleteTransaction(id) {
      return enqueue(async () => {
        const t = txs.get(id);
        if (!t) throw new Error('找不到这笔记录');
        if (t.deleted) return;
        await commit({ transactions: [markDeleted(t, now())] }, { local: true });
      });
    },
    restoreTransaction(id) {
      return enqueue(async () => {
        const t = txs.get(id);
        if (!t) throw new Error('找不到这笔记录');
        if (!t.deleted) return;
        await commit({ transactions: [markRestored(t, now())] }, { local: true });
      });
    },

    saveCategory(input) {
      return enqueue(async () => {
        const existing = typeof input.id === 'string' ? cats.get(input.id) || null : null;
        let build = input;
        if (!existing) {
          const sorts = [...cats.values()].filter((c) => c.kind === input.kind).map((c) => c.sort);
          build = { ...input, sort: sorts.length ? Math.max(...sorts) + 1 : 0 };
        }
        const rec = buildCategory(build, existing, ctx());
        await commit({ categories: [rec] }, { local: true });
        return copy(rec);
      });
    },
    deleteCategory(id) {
      return enqueue(async () => {
        const c = cats.get(id);
        if (!c) throw new Error('找不到这个分类');
        if (c.deleted) return;
        await commit({ categories: [markDeleted(c, now())] }, { local: true });
      });
    },

    /** 把删掉的分类放回来（「自动记账」页：自动分类被删了），照平常同步。 */
    restoreCategory(id) {
      return enqueue(async () => {
        const c = cats.get(id);
        if (!c) throw new Error('找不到这个分类');
        if (!c.deleted) return;
        await commit({ categories: [markRestored(c, now())] }, { local: true });
      });
    },

    // ---------- 关键词（3e）：AI 记账用；本地 id＝keyword ----------
    /** 没删除的关键词，按关键词字串排序，复制品。 */
    keywords() {
      return [...kws.values()].filter((k) => !k.deleted)
        .sort((a, b) => (a.keyword < b.keyword ? -1 : a.keyword > b.keyword ? 1 : 0)).map(copy);
    },
    /**
     * 新增或修改关键词。previous：编辑中的旧关键词（新增时不给）。
     * 关键词改了 → 同一次写入：旧的标删除＋新的写入（主键就是关键词）。新关键词以前删过 → 复活那一列。
     * 检查不过 → ValidationError('keyword-<empty|long|bad|dup|limit>')；分类不在或已删除 → ValidationError('category')。
     */
    saveKeyword({ keyword, categoryId, previous = null }) {
      return enqueue(async () => {
        const active = [...kws.values()].filter((k) => !k.deleted);
        // 先用原字串找（服务器拉回、写法不标准的也找得到，审核 I-2），找不到才用正规化后的
        const prev = previous == null ? null : (kws.has(previous) ? previous : normalizeKeyword(previous));
        const self = prev !== null && kws.has(prev) && !kws.get(prev).deleted ? prev : null;
        const bad = checkKeyword(keyword, { active, selfKeyword: self });
        if (bad) throw new ValidationError(`keyword-${bad}`);
        const cat = cats.get(categoryId);
        if (!cat || cat.deleted) throw new ValidationError('category');
        const k = normalizeKeyword(keyword);
        const rec = buildKeyword({ keyword: k, categoryId }, kws.get(k) || null, ctx());
        const out = [rec];
        if (self !== null && self !== k) out.push(markDeleted(kws.get(self), now()));
        await commit({ category_keywords: out }, { local: true });
        return copy(rec);
      });
    },
    deleteKeyword(keyword) {
      return enqueue(async () => {
        const k = kws.get(keyword) || kws.get(normalizeKeyword(keyword)); // 原字串优先（审核 I-2）
        if (!k) throw new Error('找不到这个关键词');
        if (k.deleted) return;
        await commit({ category_keywords: [markDeleted(k, now())] }, { local: true });
      });
    },

    // ---------- 卡片（第 4 件）：存在 meta 的 card:<id>，对外跟其他表一样 ----------
    /** 没删除的卡片，复制品（不排序：画面用 card-periods.js 的 sortCards）。 */
    cards() {
      return [...cardMap.values()].filter((r) => !r.deleted).map(copy);
    },
    /** 已删除或不存在 → undefined。 */
    cardById(id) {
      const r = cardMap.get(id);
      return r && !r.deleted ? copy(r) : undefined;
    },
    /** 新增或修改卡片（检查见 js/cards.js 的 buildCard，不合格丢 ValidationError）。今天＝马来西亚日期。 */
    saveCard(input) {
      return enqueue(async () => {
        const existing = typeof input.id === 'string' ? cardMap.get(input.id) || null : null;
        // 卡 id 一定是小写 uuid（服务器栏位是 uuid、paymentTxId 也只收 uuid）：带的 id 本地找不到又不是 → 换新 uuid
        if (!existing && typeof input.id === 'string' && !(isUuid(input.id) && input.id === input.id.toLowerCase())) {
          input = { ...input, id: undefined };
        }
        const at = now();
        const rec = buildCard(input, existing, { now: at, uuid, today: todayMY(at) });
        await commit({ cards: [rec] }, { local: true });
        return copy(rec);
      });
    },
    deleteCard(id) {
      return enqueue(async () => {
        const c = cardMap.get(id);
        if (!c) throw new Error('找不到这张卡');
        if (c.deleted) return;
        await commit({ cards: [markDeleted(c, now())] }, { local: true });
      });
    },
    /**
     * 「我还了」（设计 §6.3）。period 只准等于这张卡今天（马来西亚）的 payTarget，不然 ValidationError('period')、什么都不写
     * （「这期还了」或没设到期日 → payTarget 是 null → 一律报错；r3）。卡片：paid_through＝period、新的 updated_at、dirty 1、
     * 拿掉 sync_error。tx（顺便记一笔）：{ amountMinor, categoryId, occurredOn?, note, kind = 'expense' }；日期没给＝马来西亚今天；
     * 账目 id 固定＝paymentTxId(卡, 期)，本机已有（含已删除）就当旧记录（覆盖、复活）。分类不存在、已删除或收支不对：
     * strictCategory（面板）→ ValidationError('category')；一键 → 'other'（收入 'other_income'）。卡片与账目同一次写入。
     * 回 { token（给 revertCardChange）, tx：写入那笔的复制品，只标已还 → null }。
     */
    payCard(id, { period, tx: input, strictCategory = false } = {}) {
      return enqueue(async () => {
        const card = cardMap.get(id);
        if (!card || card.deleted) throw new Error('找不到这张卡');
        const at = now();
        const today = todayMY(at);
        const target = cardState(card, today).payTarget;
        if (target === null || period !== target) throw new ValidationError('period');
        let rec = null;
        let txBefore = null;
        if (input) {
          const kind = input.kind === undefined ? 'expense' : input.kind;
          const cat = cats.get(input.categoryId);
          let categoryId = input.categoryId;
          if (!cat || cat.deleted || cat.kind !== kind) {
            if (strictCategory) throw new ValidationError('category');
            // 刻意不再检查后备分类：other／other_income 被用户删掉也照样记在它底下
            // （跟分类被删、旧账目照样算一致；主控裁定 Task 7 顾虑 2）
            categoryId = kind === 'income' ? 'other_income' : 'other';
          }
          const txId = paymentTxId(id, period);
          txBefore = txs.get(txId) || null;
          rec = buildTransaction({
            id: txId, kind, amountMinor: input.amountMinor, categoryId, occurredOn: input.occurredOn ?? today, note: input.note,
          }, txBefore, { now: at, uuid });
        }
        const cardRec = { ...withoutSyncError(card), paid_through: period, updated_at: nextUpdatedAt(card.updated_at, at), dirty: 1 };
        await commit({ cards: [cardRec], ...(rec ? { transactions: [rec] } : {}) }, { local: true });
        return {
          token: issueCardToken({
            op: 'pay', cardId: id, wrote: period, before: card.paid_through, rule: ruleOf(card),
            txId: rec ? rec.id : null, txBefore: txBefore ? copy(txBefore) : null,
          }),
          tx: rec ? copy(rec) : null,
        };
      });
    },
    /**
     * 「改回还没还」（设计 §8 的 A）：paid_through 退回上一期（早于第一期 → ''）；那一期「我还了」记的账目（固定 id）
     * 还在、没删 → 同一次写入标删除（首页改过金额也照删）。paid_through 已经是空 → ValidationError('period')。
     * paid_through 的格式跟卡片规则对不上（每月不是 'YYYY-MM'、每年不是 'YYYY'；没设到期日的卡却不是空）
     * → 也是 ValidationError('period')、什么都不写（审核 M-6，纵深防御；正则跟 card-periods.js 共用同一份）。
     * 回 { token, deletedTx：删掉那笔的复制品（提示条用当下的分类与金额），没删 → null }。
     */
    unpayCard(id) {
      return enqueue(async () => {
        const card = cardMap.get(id);
        if (!card || card.deleted) throw new Error('找不到这张卡');
        const paid = card.paid_through;
        if (typeof paid !== 'string' || paid === '') throw new ValidationError('period');
        const periodRe = card.due_kind === 'monthly' ? PERIOD_MONTH : card.due_kind === 'yearly' ? PERIOD_YEAR : null;
        if (periodRe === null || !periodRe.test(paid)) throw new ValidationError('period');
        const at = now();
        const first = firstPeriod(card, card.start_on);
        const prev = prevPeriod(card, paid);
        const value = first === null || prev === null || prev < first ? '' : prev;
        const txId = paymentTxId(id, paid);
        const t = txs.get(txId);
        const del = t && !t.deleted ? markDeleted(t, at) : null;
        const cardRec = { ...withoutSyncError(card), paid_through: value, updated_at: nextUpdatedAt(card.updated_at, at), dirty: 1 };
        await commit({ cards: [cardRec], ...(del ? { transactions: [del] } : {}) }, { local: true });
        return {
          token: issueCardToken({
            op: 'unpay', cardId: id, wrote: value, before: paid, rule: ruleOf(card),
            txId: del ? txId : null, txBefore: del ? copy(t) : null,
          }),
          deletedTx: del ? copy(del) : null,
        };
      });
    },
    /**
     * 撤销 payCard／unpayCard（提示条的「撤销」），卡片与账目同一次写入。所有还原都是一次新的修改（审核 M10）：
     * 新的 updated_at、dirty 1、拿掉 sync_error，绝不把旧列原样写回（旧 updated_at 上传会被服务器略过）。
     * 卡片：paid_through 还是这次写的值、而且到期规则（due_kind、due_month、due_day、start_on）跟动作当时一样，
     * 才改回动作前的值；之后又被改过、规则变了、或已删除 → 不动（审核 S12；主控裁定 Task 7 顾虑 1）。
     * 账目：「我还了」之前不存在或已删除 → 标删除；之前有内容（别台记过同一期、被这次覆盖）→ 写回原内容；
     * 「改回还没还」删掉的 → 复活。token 不是这个 store 发的 → 丢错、什么都不写。
     * 凭证只能用一次（审核 I-4）：撤销成功（写入成功，或这次没东西要写）之后作废，再拿来撤销 → 丢同一个错、什么都不写
     * （不然「撤销 → 再按同一期」之后拿旧凭证再撤销，会把新的那次一起撤掉）。写入失败（db 丢错、LedgerChanged）
     * → 凭证不作废，可以再按一次撤销。同一张卡之后又发了新凭证（又按了我还了／改回还没还）→ 这张已经作废（A0 补做 2d）。
     */
    revertCardChange(token) {
      return enqueue(async () => {
        if (!cardTokens.has(token)) throw new Error('看不懂的撤销凭证');
        const at = now();
        const changes = {};
        const card = cardMap.get(token.cardId);
        if (card && !card.deleted && card.paid_through === token.wrote && sameRule(card, token.rule)) {
          changes.cards = [{ ...withoutSyncError(card), paid_through: token.before, updated_at: nextUpdatedAt(card.updated_at, at), dirty: 1 }];
        }
        const rec = revertedTx(token, at);
        if (rec) changes.transactions = [rec];
        if (changes.cards || changes.transactions) await commit(changes, { local: true });
        cardTokens.delete(token); // commit 丢错就到不了这里：凭证留着
        if (latestCardToken.get(token.cardId) === token) latestCardToken.delete(token.cardId);
      });
    },

    // ---------- Pocket：从服务器拿来的清单和别人的账（形状见 supabase/sql/11-pocket.sql） ----------
    pockets() { return pocketCache.list.map(copy); },
    /** 清单叠起来的先后：最后一个＝最前面那张（最近用过的）。 */
    pocketStack() { return stackOrder(pocketCache.list, pocketCache.recent).map(copy); },
    touchPocket,
    /** 上次拿到整份清单的时间（毫秒）；还没拿过 → null。 */
    pocketsAt() { return pocketCache.at; },
    pocketById(id) {
      const p = pocketCache.list.find((x) => x.id === id);
      return p && copy(p);
    },
    /** 别人的账：{ at（拿到的时间，毫秒）, rows, more, key（哪一期的，js/pocket-period.js）}；还没拿过 → null。 */
    pocketRows(id) { return hasOwn(pocketCache.rows, id) ? { key: 'all', ...copy(pocketCache.rows[id]) } : null; },
    /** 头像：版本号 → 照片（JPEG 的 base64）；手机里没有 → null。 */
    photo(v) { return hasOwn(pocketCache.photos, v) ? pocketCache.photos[v] : null; },
    /** 自己现在那张的版本号；没有 → null。 */
    myPhoto() { return pocketCache.mine; },
    /**
     * 存服务器回的东西。list：整份清单；rows：{ [id]: { pocket, rows, more, key } }，里面的 pocket 顺便盖掉清单里那一个；
     * 只有 pocket、没有 rows＝翻以前的期，那份账不存。
     * drop：从本机的清单拿掉这一个（编号）。清单里没有的 Pocket（被删、被移出、自己退出）明细一起丢掉，晚到的回应也带不回来。
     * photos：{ [版本号]: 照片 }；清单里现任成员没有、也不是自己的 → 不留（退出、换了一张、晚到的都是）。
     * mine：自己那张的版本号（null＝拿掉）。没给的话，刚从服务器来的清单里有「我」就照它，一个 Pocket 都没有就不动。
     * owner 不符（换了账号）→ 回 null、什么都不写。清单的 id 或名字变了才通知画面（免得首页、统计白重画）。
     */
    savePockets({ list, rows = {}, drop, photos = {}, mine }, { owner } = {}) {
      return enqueue(async () => {
        if (owner === undefined || !(await ownerOk(owner))) return null;
        const next = { list: (list || pocketCache.list).filter((p) => p.id !== drop).map((p) => (hasOwn(rows, p.id) ? rows[p.id].pocket : p)), rows: {}, at: list ? now().getTime() : pocketCache.at };
        for (const { id } of next.list) {
          if (hasOwn(rows, id) && rows[id].rows) { // 时间先整理成标准写法：服务器给微秒，iOS Safari 的 Date.parse 看不懂
            next.rows[id] = { at: now().getTime(), rows: tidyRows(rows[id].rows), more: rows[id].more, key: rows[id].key ?? 'all' };
          } else if (hasOwn(pocketCache.rows, id)) next.rows[id] = pocketCache.rows[id];
        }
        const self = (list || Object.values(rows).map((r) => r.pocket)).flatMap((p) => p.members ?? []).find((m) => m.me);
        next.mine = mine !== undefined ? mine : self ? self.av ?? null : pocketCache.mine;
        next.list = withMine(next.list, next.mine);
        const used = new Set([next.mine, ...next.list.flatMap((p) => (p.members ?? []).filter((m) => !m.left).map((m) => m.av))]);
        next.photos = Object.fromEntries(Object.entries({ ...pocketCache.photos, ...photos }).filter(([v]) => used.has(v)));
        const alive = () => pocketCache.recent.filter((id) => next.list.some((p) => p.id === id));
        next.recent = alive();
        const names = ({ list: l }) => JSON.stringify(l.map((p) => [p.id, p.name]));
        const changed = names(next) !== names(pocketCache); // 颜色、金额变了不通知：画它们的画面拿完自己重画
        if ((await ownerCommit(owner, { meta: { pocketCache: { ...next, ledgerId } } }, { silent: true })) === null) return null;
        pocketCache = { ...next, recent: alive() }; // 写的时候可能又点了一张
        if (changed) notify();
        return true;
      });
    },

    /**
     * 同步游标（读 cursor:<table>，没有回 null）。卡片的游标绑账本（设计 §6.1）：值里的 ledgerId
     * 不是目前账本（含没有这个键）→ null，从头完整拉取（防退回旧版换账号后，接着上一个账号的游标拉）。
     */
    cursorOf(table) {
      return enqueue(async () => {
        const cur = await db.getMeta(`cursor:${table}`);
        if (cur === undefined || cur === null) return null;
        if (table === 'cards' && (typeof cur !== 'object' || cur.ledgerId !== ledgerId)) return null; // 没有这个键＝undefined，一定对不上
        return cur;
      });
    },

    getMeta: (key) => db.getMeta(key),
    /**
     * 写一个 meta 键。owner（同步引擎用，2f-2 审核小事）：写入前核对 owner_user_id 与账本代号，
     * 不符（别的分页登出／删号清掉了）→ 回 null、什么都不写；写了回 true。
     * ledger（token 刷新写回 session 用，2f 整体审核 I-1）：同一次写入核对资料库的 ledgerId 还是它
     * （读 session 时一起读的值）；登出／删号已换掉账本 → 回 null、不写。
     */
    setMeta(key, value, { owner, ledger } = {}) {
      return enqueue(async () => {
        if (ledger !== undefined) {
          try {
            await db.write({ meta: { [key]: value }, expect: { ledgerId: ledger } });
            return true;
          } catch (e) {
            if (e && e.name === 'MetaMismatch') return null;
            throw e;
          }
        }
        if (owner === undefined) { await db.write({ meta: { [key]: value } }); return undefined; }
        if (!(await ownerOk(owner, { allowNull: true }))) return null;
        return ownerCommit(owner, { meta: { [key]: value } }, { silent: true });
      });
    },
    /** 一次写多个 meta 键（同一个 IndexedDB transaction：要嘛全有要嘛全无）。 */
    setMetas(obj) {
      return enqueue(async () => {
        await db.write({ meta: { ...obj } });
      });
    },
    /** 有 sync_error 的账目（含已删除）、分类、关键词、卡片（设置页「无法同步」明细用），复制品。 */
    syncErrorRows() {
      return {
        txs: [...txs.values()].filter((t) => t.sync_error).sort(compareTx).map(copy),
        cats: [...cats.values()].filter((c) => c.sync_error).map(copy),
        kws: [...kws.values()].filter((k) => k.sync_error).map(copy),
        cards: [...cardMap.values()].filter((r) => r.sync_error).map(copy),
      };
    },
    /** 这台设备有没有「属于某个人」的资料：任何账目、关键词、卡片列（含已删除），或自建 / 改过的分类（默认分类不算）。 */
    hasOwnedData() {
      if (txs.size > 0 || kws.size > 0 || cardMap.size > 0) return true;
      for (const c of cats.values()) if (c.updated_at !== DEFAULT_EPOCH) return true;
      return false;
    },

    exportCSV() {
      return toCSV([...txs.values()], cats);
    },
    previewImport(text) {
      const rows = parseCSV(text); // 格式错误会 throw
      const plan = planImport(rows, {
        existingTxs: txs, categories: [...cats.values()], now: now(), uuid,
      });
      return { plan, imported: plan.imported, skipped: plan.skipped, newCategoryCount: plan.newCategories.length };
    },
    applyImport(plan) {
      return enqueue(async () => {
        if (plan.txs.length || plan.newCategories.length) {
          await commit({ transactions: plan.txs, categories: plan.newCategories }, { local: true });
        }
        return { imported: plan.imported, skipped: plan.skipped };
      });
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** 只有用户的写入（记账、删除、还原、分类、导入）才触发；同步方法不触发（避免上传→通知→再上传）。 */
    onLocalWrite(fn) {
      localListeners.add(fn);
      return () => localListeners.delete(fn);
    },

    // ---------- 给同步用（2e）。都走 enqueue，与用户的写入串行 ----------

    /** 待上传：dirty 1 且没有 sync_error（含已删除）。回复制品。 */
    pendingRows(table) {
      return enqueue(async () => [...mapOf(table).values()]
        .filter((r) => r.dirty === 1 && !r.sync_error).map((r) => ({ ...r })));
    },

    /**
     * 上传成功后写回。sent：送出的列；returned：服务器回传的列（只看 id、updated_at）。
     * 本地 updated_at 仍等于送出时才处理（上传途中用户又改过 → 保持待上传）：dirty 0、清 sync_error；
     * 回传时间（正规化后）不同 → 写回服务器的值（时钟快被压回）。不在 returned 里（LWW 略过）也清 dirty。
     * 一次写入；只有 updated_at 改了才通知画面。
     */
    markUploaded(table, sent, returned, { owner } = {}) {
      return enqueue(async () => {
        if (!(await ownerOk(owner))) return null;
        const map = mapOf(table);
        const back = new Map((returned || []).map((r) => [r.id, r]));
        const out = [];
        let visible = false;
        for (const s of sent) {
          const local = map.get(s.id);
          if (!local || local.updated_at !== s.updated_at) continue;
          const rec = { ...withoutSyncError(local), dirty: 0 };
          delete rec.pocket_set; // 换 Pocket 传到了
          let changed = local.dirty !== 0 || !!local.sync_error;
          const r = back.get(s.id);
          if (r) {
            const ts = normalizeTs(r.updated_at);
            if (ts === null) console.warn(`[store] 回传时间看不懂（${table}），保留本地值`);
            else if (ts !== local.updated_at) { rec.updated_at = ts; visible = true; changed = true; }
          }
          if (changed) out.push(rec);
        }
        if (out.length && (await ownerCommit(owner, { [table]: out }, { silent: !visible })) === null) return null;
      });
    },

    /** 标记坏资料（服务器回 22xxx / 23xxx）。sentUpdatedAt 必填：本地已改过（或没传）→ 不标。dirty 保持 1。 */
    markSyncError(table, id, code, sentUpdatedAt, { owner } = {}) {
      return enqueue(async () => {
        if (!(await ownerOk(owner))) return null;
        const local = mapOf(table).get(id);
        if (!local || local.dirty !== 1) return;
        if (typeof sentUpdatedAt !== 'string' || local.updated_at !== sentUpdatedAt) return;
        return ownerCommit(owner, { [table]: [{ ...local, sync_error: { code: String(code), at: now().toISOString() } }] }, { silent: true });
      });
    },

    /** 清掉所有 sync_error（App 版本变了重试一次）。回清掉的笔数。 */
    clearSyncErrors({ owner } = {}) {
      return enqueue(async () => {
        if (!(await ownerOk(owner))) return null;
        const changes = {};
        let n = 0;
        for (const t of TABLES) {
          const rows = [...mapOf(t).values()].filter((r) => r.sync_error).map(withoutSyncError);
          if (rows.length) { changes[t] = rows; n += rows.length; }
        }
        if (n && (await ownerCommit(owner, changes, { silent: true })) === null) return null;
        return n;
      });
    },

    /**
     * 套用拉回来的列（2e-2）。在队列里对「当下」的快取逐列判断 shouldTakeRemote；
     * 采用的列只留上传栏位（账目另带合格的 via、source、pocket_id）、时间正规化、dirty 0（不带 sync_error）。meta（游标）同一次写入。
     * 整列不采用但账目的 via、source 或 pocket_id 跟本机不同 → 只补这几栏，也算进回传笔数（sync.js 靠它通知画面）。
     * pocket_id 是 App 会改的栏：本机待上传时以本机为准、不补。
     * owner：写入前核对 owner_user_id 还是它，不是 → 回 null、什么都不写（别的分页换了账号）。
     * 回采用笔数；有采用且不 silent 才通知画面。时间看不懂的列跳过。
     */
    applyRemote(table, rows, { meta, owner, silent = false } = {}) {
      return enqueue(async () => {
        if (owner === undefined || !(await ownerOk(owner))) return null;
        const map = mapOf(table);
        const cols = UPLOAD_COLUMNS[table];
        const out = [];
        let skipped = 0;
        for (const r of rows) {
          const rec = Object.fromEntries(cols.map((c) => [c, r[c]]));
          // 关键词表没有 id 栏：id＝服务器的 keyword 原字串（不再正规化：服务器收了就照收，免得这台看不到也删不掉）
          if (table === 'category_keywords') rec.id = typeof rec.keyword === 'string' && rec.keyword !== '' ? rec.keyword : null;
          rec.updated_at = normalizeTs(r.updated_at);
          if ('created_at' in rec) rec.created_at = normalizeTs(r.created_at);
          if (rec.updated_at === null || rec.created_at === null || typeof rec.id !== 'string') { skipped++; continue; }
          const local = map.get(rec.id);
          const via = table === 'transactions' ? normVia(r.via) : null;
          const source = table === 'transactions' ? normSource(r.source) : null;
          const pocket = table === 'transactions' && isLowerUuid(r.pocket_id) ? r.pocket_id : null;
          if (!shouldTakeRemote(local, r)) {
            // 整列不采用（时间相同；或本机待上传、远端较旧），但 via、source 或 pocket_id 跟本机不同 → 只补这几栏，
            // dirty、updated_at、sync_error 与其他栏位都不动。旧版 App 先拉过、或本机编辑后时间相同的列，
            // 这几栏才不会永久丢失（下一次下载／完整对账自己修好）。两边一样（都没有也算）→ 不写，免得每次回退都重写整本。
            if (local && table === 'transactions') {
              const samePocket = local.dirty === 1 || (local.pocket_id ?? null) === pocket; // 待上传＝以本机为准
              if ((local.via ?? null) !== via || (local.source ?? null) !== source || !samePocket) {
                const row = withMarks(local, via, source);
                if (!samePocket) { if (pocket === null) delete row.pocket_id; else row.pocket_id = pocket; }
                out.push(row);
              }
            }
            continue;
          }
          rec.deleted = rec.deleted === true;
          rec.dirty = 0;
          if (via !== null) rec.via = via;
          if (source !== null) rec.source = source;
          if (pocket !== null) rec.pocket_id = pocket;
          out.push(rec);
        }
        if (skipped) console.warn(`[store] 拉回 ${table} 有 ${skipped} 笔时间看不懂，跳过`);
        if (!out.length && !meta) return 0;
        // 卡片的游标绑账本：写 cursor:cards 时值里加目前账本（cursorOf 对不上当没有游标）
        const cc = meta && meta['cursor:cards'];
        if (cc && typeof cc === 'object') meta = { ...meta, 'cursor:cards': { ...cc, ledgerId } };
        const ok = await ownerCommit(owner, { ...(out.length ? { [table]: out } : {}), ...(meta ? { meta } : {}) }, { silent: silent || !out.length });
        return ok === null ? null : out.length;
      });
    },

    /** 完整对账后（审核 S9）：dirty 0 却不在服务器上的列重新标待上传（在 Pocket 的连 Pocket 一起传）。owner 不符回 null。回笔数。 */
    markMissingForUpload(table, serverIds, { owner } = {}) {
      return enqueue(async () => {
        if (owner === undefined || !(await ownerOk(owner))) return null;
        const out = [...mapOf(table).values()].filter((r) => r.dirty !== 1 && !serverIds.has(r.id))
          .map((r) => ({ ...r, dirty: 1, ...(r.pocket_id ? { pocket_set: 1 } : {}) }));
        if (out.length && (await ownerCommit(owner, { [table]: out }, { silent: true })) === null) return null;
        return out.length;
      });
    },

    /**
     * 换账号（spec §7.7、审核 M5）：同一次写入清空账与分类、重建默认分类（dirty 1，epoch：传到已有账号会被 LWW 略过）、
     * owner 换成 userId、清游标与完整对账时间（第一轮完整拉取）、清「关掉提醒」。meta：要一起写的（session、lastUserId）。
     * 不清 session 以外的登录资料（loginPending 由登录流程处理）与 localStorage。
     * 卡片：TABLES 含 cards → 同一次写入 clearMetaPrefix 清掉所有 card:*（含这个分页不知道的），cursor:cards 也清。
     */
    resetForAccount(userId, { meta = {} } = {}) {
      return enqueue(async () => {
        const nextLedger = uuid();
        await commit({
          clear: TABLES,
          categories: defaultCategories().map((c) => ({ ...c, dirty: 1 })),
          meta: {
            ...meta,
            owner_user_id: userId,
            ledgerId: nextLedger,
            'cursor:transactions': null,
            'cursor:categories': null,
            'cursor:category_keywords': null,
            'cursor:cards': null,
            pocketCache: null,
            fullSyncAt: null,
            syncPromptDismissed: null,
            ai_note_ok: null, // 可以问 AI 是各人自己答应的（js/ai-note.js）
            ai_photo_ok: null,
            fuelOk: null, // js/fuel.js
          },
        });
        ledgerId = nextLedger;
      });
    },

    /**
     * 清空这台设备的账本（2f：登出、删号共用）。同一次写入：清空账、分类与全部 meta，重建默认分类
     * （与全新安装相同、不标待上传），换新 ledgerId（别的分页的旧写入会被挡）。只保留设备设定（安装提示）。
     * 不碰 localStorage（隐藏金额由呼叫的人清）。失败就 reject，资料库与快取都不变。
     */
    wipeLocal() {
      return enqueue(async () => {
        const nextLedger = uuid();
        const keep = {};
        for (const k of DEVICE_META) {
          const v = await db.getMeta(k);
          if (v !== undefined && v !== null) keep[k] = v;
        }
        await commit({ clear: TABLES, clearMeta: true, categories: defaultCategories(), meta: { ...keep, ledgerId: nextLedger } });
        ledgerId = nextLedger;
      });
    },

    /**
     * 换账号前：这台设备还有没有「没上传」的东西（审核 S-2、S-8）。
     * 平常：dirty 或 sync_error 的列（没改过的默认分类不算）；all（还没归属、从没同步过）：整本都算。
     * txCount 只数看得到（没删除）的账目。
     */
    unsyncedInfo({ all = false } = {}) {
      const un = (r) => all || r.dirty === 1 || !!r.sync_error;
      let txCount = 0;
      let any = false;
      for (const t of txs.values()) if (un(t)) { any = true; if (!t.deleted) txCount++; }
      for (const c of cats.values()) if (un(c) && c.updated_at !== DEFAULT_EPOCH) any = true;
      for (const k of kws.values()) if (un(k)) any = true;
      for (const r of cardMap.values()) if (un(r)) any = true;
      return { any, txCount };
    },

    /** 账本被别的分页换掉时（用户写入被挡）通知。 */
    onLedgerChanged(fn) {
      ledgerListeners.add(fn);
      return () => ledgerListeners.delete(fn);
    },

    /** 通知画面重画（同步一轮结束时有拉回变化才叫一次）。 */
    notifyChanged() { notify(); },

    /** pending：待上传（各表合计，含删除；含卡片）；errors：有 sync_error。tx*：只数账目（设置页显示用）。 */
    syncCounts() {
      const count = (map) => {
        let p = 0, e = 0;
        for (const r of map.values()) {
          if (r.sync_error) e++;
          else if (r.dirty === 1) p++;
        }
        return [p, e];
      };
      const [tp, te] = count(txs);
      const [cp, ce] = count(cats);
      const [kp, ke] = count(kws);
      const [dp, de] = count(cardMap);
      return { pending: tp + cp + kp + dp, errors: te + ce + ke + de, txPending: tp, txErrors: te };
    },

    /**
     * 认领：所有列标 dirty 1（不改 updated_at）；账目 id 不是小写 uuid 的换 key
     * （大写 uuid 转小写；非 uuid 或转小写会撞到已有 key → 换新 uuid）。meta 同一次写入（owner_user_id）。
     */
    markAllForUpload({ meta } = {}) {
      return enqueue(async () => {
        const outTx = [];
        const removeTx = [];
        const taken = new Set(txs.keys());
        for (const t of txs.values()) {
          let id = t.id;
          if (!(isUuid(id) && id === id.toLowerCase())) {
            const low = isUuid(id) ? id.toLowerCase() : null;
            id = low && !taken.has(low) ? low : uuid();
            while (taken.has(id)) id = uuid();
            taken.add(id);
            removeTx.push(t.id);
          }
          if (id !== t.id || t.dirty !== 1) outTx.push({ ...t, id, dirty: 1 });
        }
        const outCat = [...cats.values()].filter((c) => c.dirty !== 1).map((c) => ({ ...c, dirty: 1 }));
        const outKw = [...kws.values()].filter((k) => k.dirty !== 1).map((k) => ({ ...k, dirty: 1 }));
        const outCard = [...cardMap.values()].filter((r) => r.dirty !== 1).map((r) => ({ ...r, dirty: 1 }));
        const changes = {};
        if (outTx.length) changes.transactions = outTx;
        if (outCat.length) changes.categories = outCat;
        if (outKw.length) changes.category_keywords = outKw;
        if (outCard.length) changes.cards = outCard;
        if (removeTx.length) changes.remove = { transactions: removeTx };
        if (meta) changes.meta = meta;
        // 认领：账本还是这一本、而且还没有主人才写（别的分页刚清除换账号 → MetaMismatch，复审 3）
        if (Object.keys(changes).length) await commit(changes, { silent: removeTx.length === 0, expect: { ledgerId, owner_user_id: null } });
      });
    },
  };
  return api;
}
