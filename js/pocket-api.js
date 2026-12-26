// 叫 Edge Function pocket。日志只记动作和状态码，绝不印 token、名字、邀请码或回应内容。
import { post } from './admin-api.js';
import { getValidSession } from './auth.js';
import { claimState } from './sync.js';
import { isLowerUuid, tidyRows } from './timefmt.js';

export const POCKET_TIMEOUT_MS = 15_000; // 服务器最坏约 7 秒（查身份 3＋资料库 4）

/**
 * 回 { status, body }：body 是物件或 null（不是 JSON、是阵列都当 null）；断网、逾时 → { status: 0, body: null }。
 * 逾时的时候服务器可能已经做完，呼叫的人要再拿一次清单。内容是 { ...args, action }：args 盖不掉 action。
 */
export function callPocket(fetchFn, accessToken, action, args) {
  return callFn('pocket', fetchFn, accessToken, action, args);
}

async function callFn(name, fetchFn, accessToken, action, args = {}) {
  const { status, body } = await post(fetchFn, name, accessToken, { ...args, action }, POCKET_TIMEOUT_MS);
  if (status < 200 || status >= 300) console.warn(`[${name}] ${action} 失败：HTTP ${status}`);
  return { status, body: body && typeof body === 'object' && !Array.isArray(body) ? body : null };
}

const CODES = ['many', 'bad', 'full', 'already', 'limited', 'gone', 'overlap', 'changed']; // 服务器回的 code，画面各有一句话
const no = (reason) => ({ ok: false, reason });
const okPhoto = (s) => typeof s === 'string' && s.length <= 81920 && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(s); // 256×256 的 JPEG，同 17-avatar.sql

/**
 * 送一个动作到 Edge Function name（Pocket、自动记账的问句 js/auto-asks.js 共用）：先核对账本是不是这个账号的、有没有网、登录（401 换新凭证再送一次）。
 * 回 { ok: true, data } 或 { ok: false, reason }，reason 的意思看下面；本机资料库读不到会丢错，外面包 guarded。
 */
export function createCaller(name, {
  store, fetchFn, userId,
  isOnline = () => globalThis.navigator?.onLine !== false,
  getSession = (failedToken) => getValidSession(store, fetchFn, { failedToken, waitMs: 3000 }),
}) {
  return async (action, args) => {
    const claim = await claimState(store, { user_id: userId });
    if (claim !== 'mine') return no(claim === 'unclaimed' ? 'unclaimed' : 'switched');
    if (!isOnline()) return no('offline');
    let token = null;
    for (let i = 0; i < 2; i += 1) {
      const got = await getSession(token);
      if (got.invalid) return no('relogin');
      if (!got.session) return no('net');
      if (got.session.user_id !== userId) return no('switched');
      token = got.session.access_token;
      const { status, body } = await callFn(name, fetchFn, token, action, args);
      if (status >= 200 && status < 300) return body ? { ok: true, data: body } : no('net');
      if (status === 0 || status >= 500) return no('net');
      if (status !== 401) return { ...no(CODES.includes(body?.code) ? body.code : 'error'), ...(body?.code === 'already' && { id: body.id }) };
    }
    return no('relogin');
  };
}

/**
 * 画面用的那一层：load() 拿清单存进本机；rows(id, n, { key, after, save }) 拿某个 Pocket 里别人的账（新到旧前 n 笔）存进本机：
 * key＝只要那一期的（没给＝全部），after＝再加上日期晚过这天的；save: false（翻以前的期）账不存、放在回传的 data 里，只更新那个 Pocket；
 * act(动作, 内容) 做一件事，回 ok 或 net 之后要再叫一次 load() 或 rows()。都不会 reject：
 * { ok: true[, data] }，或 { ok: false, reason }。没送出：offline、unclaimed（还没开始同步）、switched（换了账号）、relogin；
 * net＝不知道服务器做了没有（断线、逾时、5xx、看不懂的回应）；CODES（already 多带 id＝是哪一个）；其他一律 error。
 * 头像：load()、rows() 存好以后，在背景把手机里还没有的照片一张一张拿回来，存好一张叫一次 onPhoto(版本号)；
 * mine() 问自己现在那张（一个 Pocket 都没有时，清单里看不到自己），这次开 App 只问一次；setPhoto(照片 | null) 换或拿掉自己的。
 */
export function createPockets({ store, fetchFn, userId, isOnline, getSession, onPhoto = () => {} }) {
  const call = createCaller('pocket', { store, fetchFn, userId, isOnline, getSession });
  let gen = 0; // 做完一件事加 1：之前送出、之后才到的清单可能是旧的，不收
  let loading = null; // { gen, p }
  let turn = 0; // 第几次去拿账
  const newest = new Map(); // Pocket 的编号 → 存着的那份账是第几次拿的
  let filling = null; // 正在背景拿照片
  const tried = new Set(); // 问过、没拿到的版本：这次开 App 不再问
  let noPhotos = false; // 服务器还不认得头像（旧的函数）：这次开 App 不再问
  let mineKnown = false;

  async function guarded(fn) {
    try {
      return await fn();
    } catch (e) { // 本机资料库读不到、存不进：只记种类
      console.warn(`[pocket] 本机出错：${e?.name || 'Error'}`);
      return no('error');
    }
  }

  async function fetchList() {
    const mine = gen;
    const r = await call('list');
    if (mine !== gen) return load();
    if (!r.ok) return r;
    if (!Array.isArray(r.data.pockets)) return no('net');
    if ((await store.savePockets({ list: r.data.pockets }, { owner: userId })) === null) return no('switched');
    fillPhotos();
    return { ok: true };
  }

  const missing = () => store.pocketStack().reverse() // 从最前面那张开始
    .flatMap((p) => p.members.filter((m) => !m.left && isLowerUuid(m.av)).map((m) => ({ v: m.av, pocket: p.id, no: m.no })))
    .find(({ v }) => store.photo(v) === null && !tried.has(v));

  async function fill() {
    for (let next = missing(); next && !noPhotos; next = missing()) { // 每次重新看清单：拿的时候人可能换了、走了
      const { v, pocket, no: num } = next;
      const r = await call('avatar', { pocket, no: num });
      if (!r.ok) { noPhotos = r.reason === 'error'; return; } // 没网络：这一轮停，下次拿清单再问
      tried.add(v);
      if (r.data.v !== v || !okPhoto(r.data.jpeg)) continue; // 刚好又换了一张、已经走了：下次的清单会说
      if (await store.savePockets({ photos: { [v]: r.data.jpeg } }, { owner: userId }) && store.photo(v)) {
        tried.delete(v); // 退出再加入，同一张要再拿一次
        onPhoto(v);
      }
    }
  }
  function fillPhotos() {
    if (!filling) filling = guarded(fill).finally(() => { filling = null; });
  }

  async function askMine() {
    if (mineKnown || noPhotos) return { ok: true };
    const at = gen;
    const r = await call('avatar', {});
    if (!r.ok) { noPhotos = r.reason === 'error'; return r; }
    const { v, jpeg } = r.data;
    if (at !== gen || !(v === null || (isLowerUuid(v) && okPhoto(jpeg)))) return { ok: true }; // 问的时候刚换过：这份是旧的
    mineKnown = true;
    if (v === store.myPhoto() && (v === null || store.photo(v))) return { ok: true };
    return (await store.savePockets({ mine: v, photos: v ? { [v]: jpeg } : {} }, { owner: userId })) === null ? no('switched') : { ok: true };
  }

  async function setPhoto(jpeg) {
    const r = await guarded(() => call(jpeg ? 'avatar_set' : 'avatar_drop', jpeg ? { jpeg } : {}));
    gen += 1; // 之前送出的清单、账都是旧的，不能盖回去
    if (!r.ok) { mineKnown = false; return r; } // 可能其实存好了、只是回应没到：下次进个人页再问
    const v = jpeg ? r.data.v : null;
    if (jpeg && !isLowerUuid(v)) return no('net');
    return guarded(async () => ((await store.savePockets({ mine: v, photos: jpeg ? { [v]: jpeg } : {} }, { owner: userId })) === null ? no('switched') : { ok: true }));
  }

  function load() {
    if (loading?.gen === gen) return loading.p;
    const p = guarded(fetchList).finally(() => { if (loading?.p === p) loading = null; });
    loading = { gen, p };
    return p;
  }

  async function fetchRows(id, n, { key = 'all', after = null, save = true } = {}) {
    const at = (turn += 1);
    for (;;) {
      const mine = gen;
      const r = await call('rows', { pocket: id, n, ...(key !== 'all' && { key, ...(after && { after }) }) });
      if (save && at < newest.get(id)) return { ok: true }; // 清单和里面各拿各的：后问的已经存了，这份是旧的、笔数可能比较少
      if (mine !== gen) continue;
      if (!r.ok) return r;
      const { pocket, rows, more } = r.data;
      if (!pocket || !Array.isArray(rows)) return no('net');
      const was = newest.get(id);
      if (save) newest.set(id, at); // 存之前就记：排队存的时候，先问的刚好到也不收
      let kept = null;
      try {
        kept = await store.savePockets({ rows: { [id]: save ? { pocket, rows, more, key } : { pocket } } }, { owner: userId });
      } finally {
        if (save && kept === null && newest.get(id) === at) newest.set(id, was); // 没存进去：先问的晚到还能存
      }
      if (kept === null) return no('switched');
      fillPhotos();
      return save ? { ok: true } : { ok: true, data: { rows: tidyRows(rows), more } };
    }
  }

  async function act(action, args) {
    const r = await guarded(() => call(action, args));
    gen += 1;
    // 接下来的清单可能拿不到：先从本机拿掉，别人的账也一起
    if (r.ok && (action === 'leave' || action === 'delete')) await guarded(() => store.savePockets({ drop: args.pocket }, { owner: userId }));
    return r;
  }

  return { load, rows: (id, n, opts) => guarded(() => fetchRows(id, n, opts)), act, mine: () => guarded(askMine), setPhoto };
}
