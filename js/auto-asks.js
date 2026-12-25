// 自动记账要先问的那几笔（v5.1）：跟 Edge Function auto-ask 拿还没按的、回答「要记」「不用」「撤销」。
// App 不写账：记好的那笔由服务器写、等同步拿回来，所以跟 Telegram 两边都按也只有一笔。日志只记动作和状态码。
import { createCaller } from './pocket-api.js';

const STATES = ['yes', 'no', 'gone', 'open'];

/**
 * enabled()：要不要问服务器（只有用自动记账的人才问）。list()：还没按的，新到旧（不准改它）。subscribe(fn)：清单变了才叫，回取消的函数。
 * refresh()（回有没有真的拿到清单）、answer(ask, yes, { again }) 都不会 reject。ask＝list() 里那个（只用 id 和 ask：add 要记吗、undo 要撤销吗）；again＝按过不用、又按「还是要记」。answer 回：
 * { ok: true, state, tx }：画面要看 state（ok 只代表问到了）：yes 照做了（记了、撤销了）、no 按的是不用、gone 太久了或那笔不见了、open 没按成（问句留着，可以再按）；
 *   跟自己按的不一样＝Telegram 那边先按了。
 * { ok: false, reason }：busy（同一个还在送）、offline、unclaimed、switched、relogin、error（同 createPockets）；问句留着。
 *   net＝不知道服务器记了没有：会自己重拿一次清单，其实记好了的就不见了。画面不能说「没记到」。
 */
export function createAutoAsks({ store, fetchFn, userId, enabled, isOnline, getSession }) {
  const call = createCaller('auto-ask', { store, fetchFn, userId, isOnline, getSession });
  const subs = new Set();
  const busy = new Set();
  let asks = [];
  let gen = 0; // 按完一个加 1：之前送出、之后才到的清单可能还有它，不收
  let loading = null; // { gen, p }
  let stopped = false;

  function set(next) {
    if (stopped || JSON.stringify(next) === JSON.stringify(asks)) return;
    asks = next;
    for (const fn of [...subs]) {
      try { fn(asks); } catch (e) { console.warn(`[auto-ask] 画面出错：${e?.name || 'Error'}`); }
    }
  }

  async function guarded(fn) {
    try {
      return await fn();
    } catch (e) { // 本机资料库读不到：只记种类
      console.warn(`[auto-ask] 本机出错：${e?.name || 'Error'}`);
      return { ok: false, reason: 'error' };
    }
  }

  async function fetchList() {
    const mine = gen;
    if (!(await enabled())) { set([]); return false; }
    const r = await call('list');
    if (mine !== gen) return refresh();
    const got = r.ok && Array.isArray(r.data.asks);
    if (got) set(r.data.asks);
    return got;
  }

  function refresh() {
    if (stopped) return Promise.resolve(false);
    if (loading?.gen === gen) return loading.p;
    const p = guarded(fetchList).then((got) => {
      if (loading?.p === p) loading = null;
      return got === true;
    });
    loading = { gen, p };
    return p;
  }

  async function answer({ id, ask }, yes, { again = false } = {}) {
    if (stopped) return { ok: false, reason: 'switched' };
    if (busy.has(id)) return { ok: false, reason: 'busy' };
    busy.add(id);
    const r = await guarded(() => call('answer', { id, ask, yes, again }));
    busy.delete(id);
    gen += 1;
    const { state, tx = null } = r.ok ? r.data : {};
    if (r.reason === 'net' || (r.ok && !STATES.includes(state))) {
      refresh();
      return { ok: false, reason: 'net' };
    }
    if (!r.ok) return r;
    if (state !== 'open') set(asks.filter((a) => a.id !== id));
    return { ok: true, state, tx };
  }

  return {
    list: () => asks,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    refresh,
    answer,
    stop() { stopped = true; subs.clear(); },
  };
}

/** 每轮同步做完就重拿一次清单（开 App、回前景、别的手机按了都会有一轮）；同步停了（登出、阻挡画面）就跟着停。 */
export function followSync(asks, sync) {
  let was = '';
  sync.subscribe(({ state }) => {
    if (state === 'stopped') asks.stop();
    else if (was === 'syncing' && state !== 'syncing') asks.refresh();
    was = state;
  });
}
