// 记忆体版 DbAdapter：行为对齐 IndexedDB（深拷贝存取）。表清单跟 js/db.js 同一份（3e：加关键词表）。
import { STORES } from '../../js/db.js';

const WRITE_KEYS = ['remove', 'clear', 'meta', 'clearMeta', 'clearMetaPrefix', 'removeMeta', 'expect'];
// 跟 js/db.js 的 keyRange.bound(prefix, prefix + '\uffff') 同一个范围（两端都含、按 UTF-16 码元比）
const inPrefix = (key, prefix) => key >= prefix && key <= prefix + '\uffff';

export function createMemoryDb() {
  const stores = Object.fromEntries(STORES.map((s) => [s, new Map()]));
  const meta = new Map();
  const calls = [];
  let failure = null;
  const known = (s) => { if (!stores[s]) throw new Error(`未知的资料表：${s}`); return stores[s]; };
  return {
    calls,
    failNextWrite(err) { failure = err; },
    async getAll(store) { return [...known(store).values()].map((r) => structuredClone(r)); },
    async write(changes) {
      for (const k of Object.keys(changes)) if (!stores[k] && !WRITE_KEYS.includes(k)) throw new Error(`未知的资料键：${k}`);
      // 跟 db.js 同一条检查：removeMeta／clearMetaPrefix 有给就要是「非空字串的阵列」，否则报错、什么都不做、calls 不记
      for (const k of ['clearMetaPrefix', 'removeMeta']) {
        const v = changes[k];
        if (v !== undefined && !(Array.isArray(v) && v.every((x) => typeof x === 'string' && x !== ''))) {
          throw new Error(`资料键格式不对：${k} 要是非空字串的阵列`);
        }
      }
      if (failure) { const e = failure; failure = null; throw e; }
      for (const [k, v] of Object.entries(changes.expect || {})) {
        if (((meta.has(k) ? meta.get(k) : null) ?? null) !== (v ?? null)) { const e = new Error('meta 不符'); e.name = 'MetaMismatch'; throw e; }
      }
      calls.push(Object.keys(changes).filter((k) => k !== 'expect'));
      const rm = changes.remove || {};
      // 顺序跟 db.js 一样：clearMeta → clearMetaPrefix → removeMeta → 各表 → meta put
      if (changes.clearMeta) meta.clear();
      for (const p of changes.clearMetaPrefix || []) for (const k of [...meta.keys()]) if (inPrefix(k, p)) meta.delete(k);
      for (const k of changes.removeMeta || []) meta.delete(k);
      for (const s of changes.clear || []) known(s).clear();
      for (const s of Object.keys(rm)) known(s);
      for (const s of STORES) {
        for (const id of rm[s] || []) stores[s].delete(id);
        for (const r of changes[s] || []) stores[s].set(r.id, structuredClone(r));
      }
      for (const [k, v] of Object.entries(changes.meta || {})) meta.set(k, structuredClone(v));
    },
    metaKeys() { return [...meta.keys()].sort(); },
    async getMeta(key) { return meta.has(key) ? structuredClone(meta.get(key)) : undefined; },
    async listMeta(prefix) {
      return [...meta.keys()].filter((k) => inPrefix(k, prefix)).sort().map((key) => ({ key, value: structuredClone(meta.get(key)) }));
    },
    async clear() { for (const m of Object.values(stores)) m.clear(); meta.clear(); },
    close() {},
  };
}
