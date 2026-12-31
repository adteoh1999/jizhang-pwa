// 开一页 Pocket 的里面（pocket-detail、pocket-split-ui、pocket-split-sheet 共用）：真的 store＋假的 api＋假 DOM。资料一律假名字。
import assert from 'node:assert/strict';
import { openPocketDetail } from '../../js/ui/pocket-detail.js';
import { A, P1, P2, member, pocket, own, flush, makeStore, said, withDom } from './pocket-ui.js';

export const uid = (n) => `99999999-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const theirs = (n, o = {}) => ({
  id: uid(n), no: 2, amount_minor: 4500, note: 'Nasi lemak', occurred_on: '2026-12-22', created_at: '2026-12-22T02:00:00.000Z', cat_name: '餐饮', cat_icon: 'food', mark: null, ...o,
});
export const two = (o = {}) => pocket(P1, { name: '出去玩', members: [member(1, { me: true, spent: null, name: '甲' }), member(2, { spent: 4500, name: '小明' })], ...o });
export const solo = (o = {}) => two({ members: [member(1, { me: true, spent: null, name: '甲' })], ...o });
/** 我不是建的人。 */
export const guest = (o = {}) => two({ owner: false, members: [member(1, { spent: 4500, name: '小明' }), member(2, { me: true, owner: false, spent: null, name: '甲' })], ...o });
export const got = (o = {}) => ({ pocket: two(), rows: [theirs(1)], more: false, ...o });
export const INVITE = { code: 'ABCDEFGHJK', expires_at: '2026-12-29T04:00:00+00:00' };
export const OK = { ok: true, data: {} };

/**
 * rows：每次拿账依序的答案（物件＝拿到、存起来；字串＝失败的 reason；函数＝自己决定）；acts：每个动作的答案；lists：重拿清单的答案。
 * cache：开之前本机就有的 rows。share／clip：navigator 的分享、剪贴簿（没给＝这台没有）。
 */
export async function page(t, { stage, rows = [got()], acts = [], lists = [], cache = null, first = two(), txs = [own(1, { amount_minor: 2250, note: '咖啡' })], hidden = false, share, clip, syncNow, retryNow, onAddCategory, ...seed }, fn) {
  const clock = { t: Date.parse('2026-12-22T09:00:00.000Z') };
  const { store } = await makeStore({ clock, list: [first, pocket(P2, { name: '家用' })], txs, ...seed });
  if (cache) await store.savePockets({ rows: { [P1]: cache } }, { owner: A });
  const extra = [];
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { ...(share ? { share } : {}), ...(clip ? { clipboard: { writeText: clip } } : {}) } });
  try {
    await withDom(t, async (ui) => {
      const { dom } = ui;
      const opener = dom.mk('button');
      dom.doc.body.append(opener);
      if (stage) stage(dom);
      opener.focus();
      const sent = [];
      const next = async (from, what) => { if (!from.length) { extra.push(what); return 'net'; } const a = from.shift(); return typeof a === 'function' ? a() : a; };
      const api = {
        rows: async (id, n, ...opts) => {
          sent.push(['rows', id, n, ...opts]);
          const { key, save = true } = opts[0] ?? {};
          const a = await next(rows, 'rows');
          if (typeof a === 'string') return { ok: false, reason: a };
          await store.savePockets({ rows: { [id]: save ? { ...a, key } : { pocket: a.pocket } } }, { owner: A });
          return save ? { ok: true } : { ok: true, data: { rows: a.rows, more: a.more } };
        },
        act: async (action, args) => { sent.push([action, args]); const a = await next(acts, action); return typeof a === 'string' ? { ok: false, reason: a } : a; },
      };
      const refresh = async () => {
        sent.push(['list']);
        const a = await next(lists, 'list');
        if (typeof a === 'string') return { ok: false, reason: a };
        await store.savePockets({ list: a }, { owner: A });
        return { ok: true };
      };
      let closed = 0;
      let subs = 0;
      const { subscribe } = store;
      store.subscribe = (f) => { subs += 1; const off = subscribe(f); return () => { subs -= 1; off(); }; };
      const shown = openPocketDetail(store, P1, {
        api, refresh, sync: { syncNow: async () => { sent.push(['sync']); if (syncNow) await syncNow(store); } }, retry: async () => { sent.push(['retry']); if (retryNow) await retryNow(store); }, hidden, onAddCategory, onClosed: () => { closed += 1; }, now: () => new Date(clock.t),
      });
      const el = () => dom.doc.querySelector('.pk-page');
      const texts = (sel) => (el() ? el().querySelectorAll(sel).filter((e) => dom.visible(e)).map((e) => dom.textOf(e)) : []);
      await fn({
        ...ui, store, clock, sent, rows, acts, lists, opener, shown, el, texts,
        text: (sel) => texts(sel).join('|'),
        closed: () => closed,
        subs: () => subs,
        // 谁花了多少：每一行的名字（退出的多「已退出」）＋金额；bars：横条占几 %、还是空的
        who: () => el().querySelectorAll('.pk-who > li').map((li) => li.querySelectorAll('.pkw-n, .pkw-a').map((e) => dom.textOf(e)).join('')),
        bars: () => el().querySelectorAll('.pk-who .pk-bar').map((e) => (e.children[0].hidden ? 0 : Math.round(parseFloat(e.children[0].style.width) * 100) / 100)),
        // 那张卡：还有｜大金额｜花了、额度
        card: () => ['.pkc-word', '.pkc-num', '.pkc-sub'].map((sel) => texts(sel).join('')).join('|'),
        head: () => texts('.pk-h').pop(), // 「明细」那一条
        asked: () => sent.filter((x) => x[0] === 'rows').length,
        wait: async (ms) => { clock.t += ms; ui.tick(ms); await flush(); },
        menu: async (label) => { ui.click('.pk-more-btn'); await flush(); if (label) { ui.click('.action-sheet .sheet-button', label); await flush(); } },
        choose: async (label) => { ui.click('.action-sheet .sheet-button', label); await flush(); },
        alert: () => ui.live('.alert').map((e) => dom.textOf(e)).join('|'),
        say: said,
      });
      assert.deepEqual(ui.logs.filter((x) => /画明细失败|分摊没做完/.test(x)), [], '画面自己丢错了'); // 有「丢错就静静收起来」的退路，不看这里会以为没事
    }, clock.t);
  } finally {
    if (nav) Object.defineProperty(globalThis, 'navigator', nav); else delete globalThis.navigator;
  }
  assert.deepEqual(extra, [], '多送了请求');
}
