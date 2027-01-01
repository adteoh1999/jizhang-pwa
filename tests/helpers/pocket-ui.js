// Pocket 画面测试共用：假 DOM＋记忆体 store＋假的 api（js/pocket-api.js 的 createPockets 那个形状）。资料一律假名字。
import assert from 'node:assert/strict';
import { createStore } from '../../js/store.js';
import { createMemoryDb } from './memory-db.js';
import { FakeNode, fakeDom, fire } from './fake-dom.js';
import { popLayer, depth } from '../../js/ui/nav.js';
import { initAnnouncer } from '../../js/ui/announce.js';
import { plain } from './plain.js';

// 读屏朗读区是单例：先用假的建好，之后每条测试换假 DOM 都念到这里
const spoken = [];
const region = { textContent: '', isConnected: true, setAttribute() {} };
{
  const keep = [globalThis.setTimeout, globalThis.clearTimeout];
  globalThis.document = { createElement: () => region, body: { append() {} } };
  globalThis.setTimeout = (fn) => { spoken.push(fn); return 0; };
  globalThis.clearTimeout = () => {};
  initAnnouncer();
  [globalThis.setTimeout, globalThis.clearTimeout] = keep;
  delete globalThis.document;
}
/** 念过的字；念完清空。 */
export const said = () => { const out = spoken.splice(0).map((fn) => { fn(); return region.textContent; }); spoken.length = 0; return out.join('|'); };

export const A = 'u-A';
export const P1 = 'aaaaaaaa-0000-4000-8000-000000000001';
export const P2 = 'bbbbbbbb-0000-4000-8000-000000000002';
export const P3 = 'cccccccc-0000-4000-8000-000000000003';
export const member = (no, o = {}) => ({ no, slot: no - 1, name: `假名${no}`, me: false, owner: no === 1, left: false, spent: 0, ...o });
export const pocket = (id, o = {}) => ({
  id, name: '假旅行', limit_minor: 100000, owner: true, invite: null, members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { spent: 2500 })], ...o,
});
export const own = (n, o = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, kind: 'expense', amount_minor: 1000, category_id: 'food', occurred_on: '2026-12-20', note: '',
  created_at: '2026-12-20T01:00:00.000Z', updated_at: '2026-12-20T01:00:00.000Z', deleted: false, dirty: 0, pocket_id: P1, ...o,
});
export const flush = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r)); };

export async function makeStore({ owner = A, list = null, txs = [], clock }) {
  const db = createMemoryDb();
  if (txs.length) await db.write({ transactions: txs });
  const store = createStore({ db, now: () => new Date(clock.t) });
  await store.init();
  if (owner) await store.setMeta('owner_user_id', owner);
  if (list) assert.equal(await store.savePockets({ list }, { owner }), true);
  return { db, store };
}

/** 装上假的 document／window，跑完还原。logs：console 印过的字。at：连「今天」也用假的（毫秒，跟着 tick 走）。 */
export async function withDom(t, fn, at) {
  const keys = ['document', 'Node', 'Element', 'window', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const keepLog = [console.warn, console.error];
  const dom = fakeDom();
  const winListeners = [];
  const scrolls = [];
  const logs = [];
  Object.assign(globalThis, {
    document: dom.doc, Node: FakeNode, Element: FakeNode,
    window: { innerHeight: 844, scrollTo: (...a) => scrolls.push(a), addEventListener: (type, f) => winListeners.push({ type, f }), removeEventListener: (type, f) => { const i = winListeners.findIndex((l) => l.type === type && l.f === f); if (i >= 0) winListeners.splice(i, 1); } },
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    getComputedStyle: (el) => ({ opacity: el.style.opacity ?? '1' }),
  });
  console.warn = (...a) => { logs.push(a.join(' ')); };
  console.error = console.warn;
  t.mock.timers.enable(at ? { apis: ['setTimeout', 'setInterval', 'Date'], now: at } : { apis: ['setTimeout', 'setInterval'] });
  const live = (sel) => dom.doc.querySelectorAll(sel).filter(dom.reachable);
  const one = (sel, text) => {
    const found = live(sel).filter((e) => text === undefined || plain(dom.textOf(e)) === text);
    assert.equal(found.length, 1, `${sel}${text ? `「${text}」` : ''} 要刚好一个按得到的（现在 ${found.length} 个）`);
    return found[0];
  };
  const ui = {
    dom, logs, scrolls, live, one,
    has: (sel, text) => live(sel).some((e) => text === undefined || plain(dom.textOf(e)) === text),
    click: (sel, text) => { const e = one(sel, text); fire(e, 'click'); return e; },
    type: (input, text) => { assert.ok(dom.reachable(input), '输入框要看得到'); input.value = text; fire(input, 'input'); },
    win: (type) => { for (const l of winListeners.filter((x) => x.type === type)) l.f({ type }); },
    tick: (ms) => t.mock.timers.tick(ms),
  };
  try {
    return await fn(ui);
  } finally {
    // 还开着的都关掉（改过的面板会问要不要放弃 → 放弃），下一条测试才不会被这条的退场卡住
    for (let i = 0; i < 6 && depth() > 0; i += 1) {
      const quit = live('.action-sheet .is-destructive')[0];
      if (quit) fire(quit, 'click'); else popLayer();
      await flush();
    }
    t.mock.timers.tick(10000);
    t.mock.timers.reset();
    [console.warn, console.error] = keepLog;
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}
