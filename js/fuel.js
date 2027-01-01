// 油站加油前先扣 RM 200.00（v5.5）：Apple Pay 自动记的那笔还停在 200，就提醒他填实际的。只看手机上的账，不问服务器。
// 名单跟 supabase/functions/_shared/wallet-parse.ts 的 WP_FUEL 一样（App 载不了 .ts；tests/fuel.test.js 锁两边一样）
const STATION = new RegExp('(?:^|[^a-z0-9])('
  + ['shell', 'petronas', 'petron', 'caltex', 'bhpetrol', 'bhp'].map((w) => [...w].join('\\s*')).join('|')
  + ')(?![a-z0-9])', 'i');
export const HOLD_MINOR = 20000;
const FOR_MS = 14 * 86400000; // 14 天后不再提醒
const OK_KEY = 'fuelOk';      // 按过「就是 RM 200.00」的那几笔；只记在这台手机

/** 哪个牌子的油站：shell、petronas、petron、caltex、bhp；不是油站回空的。 */
export const stationOf = (name) => (STATION.exec(name)?.[1] ?? '').replace(/\s/g, '').toLowerCase().replace('bhpetrol', 'bhp');
/** 备注是「店名 · 卡名 · 地点」（auto-notify），只看店名。只改过分类、放进 Pocket 的照样算。 */
export const isFuelHold = (tx, now) => tx.via === 'applepay' && tx.kind === 'expense' && tx.amount_minor === HOLD_MINOR
  && stationOf(tx.note.split(' · ')[0]) !== '' && now - Date.parse(tx.created_at) < FOR_MS;

/**
 * 首页「1 笔等你决定」看的清单：问句（js/auto-asks.js）在前、油站那几笔（账本身）在后，都是新的先。油站那几笔没有 ask 这一栏。
 * list()、subscribe(fn)（真的变了才叫，回取消的函数）同 auto-asks；has(id)：这笔要不要填实际的；keep(id)：就是 RM 200.00，不再提醒（存不进会 reject）。
 */
export function createFuel({ store, asks, now = Date.now }) {
  const subs = new Set();
  let ok = null; // 还没从手机读出来：先不提醒，按过的才不会闪一下
  let holds = [];

  const list = () => { // 同一笔也在问「要撤销吗」：先问那句，只算一笔
    const first = asks.list();
    return [...first, ...holds.filter((t) => !first.some((a) => a.id === t.id))];
  };
  function tell() {
    for (const fn of [...subs]) {
      try { fn(list()); } catch (e) { console.warn(`[fuel] 画面出错：${e?.name || 'Error'}`); }
    }
  }
  function look() {
    if (!ok) return;
    const was = holds.map((t) => t.id).join();
    holds = store.transactions().filter((t) => isFuelHold(t, now()) && !ok.includes(t.id))
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    if (holds.map((t) => t.id).join() !== was) tell();
  }

  store.subscribe(look);
  asks.subscribe(tell);
  store.getMeta(OK_KEY).catch(() => null).then((v) => { ok = v ?? []; look(); });

  return {
    list,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    has: (id) => holds.some((t) => t.id === id),
    async keep(id) {
      const next = [...ok, id];
      await store.setMeta(OK_KEY, next);
      ok = next;
      look();
    },
  };
}
