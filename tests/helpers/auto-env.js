// 「一键设定」「自动记账」两页测试共用：假 DOM、假登录、假 auto-key／push-sub 服务器、假剪贴簿、假时钟。绝不连网。
import assert from 'node:assert/strict';
import { fakeDom, fire, FakeNode } from './fake-dom.js';
import { initAnnouncer } from '../../js/ui/announce.js';
import { depth, popLayer } from '../../js/ui/nav.js';
import { SUPABASE_URL } from '../../js/config.js';
import { plain } from './plain.js';

// 读屏朗读区是模组单例：先用假 document 建好，say() 排的 fn 收起来（照 tests/remind-page.test.js）
const spoken = [];
const region = { className: '', textContent: '', isConnected: true, setAttribute() {} };
{
  const keep = [globalThis.setTimeout, globalThis.clearTimeout];
  globalThis.document = { createElement: () => region, body: { append() {} } };
  globalThis.setTimeout = (fn) => { spoken.push(fn); return spoken.length; };
  globalThis.clearTimeout = () => {};
  try { initAnnouncer(); } finally {
    [globalThis.setTimeout, globalThis.clearTimeout] = keep;
    delete globalThis.document;
  }
}

export const NOW = Date.parse('2026-12-28T12:00:00.000Z');
export const iso = (ms) => new Date(ms).toISOString();
export const USER = 'fake-user-1';
export const SESSION = { user_id: USER, access_token: 'fake-at', refresh_token: 'fake-rt', email: 'a@example.invalid', expires_at: NOW + 3600_000 * 24 };
const URL_KEY = `${SUPABASE_URL}/functions/v1/auto-key`;
const URL_PUSH = `${SUPABASE_URL}/functions/v1/push-sub`;
const FRESH = { state: 'setup', paused: null, tg: false, tested_at: null, seen_at: null, recorded_at: null, ai_ok: {}, today: { received: 0, recorded: 0, asked: 0, dropped: 0, unsupported: 0, unnotified: 0 } };

/** 假服务器：st 是 null＝没有钥匙。hook[动作] 可以换掉回应（回 {status, body}；丢错＝断网；done＝服务器其实做了）。 */
export function autoServer(st = null, { push = { channel: 'app', tg: false, device: 'other', subs: 1 }, extra = {} } = {}) {
  const srv = {
    st: st && { ...FRESH, ...st }, extra, push, log: [], keys: [], hook: {}, down: false,
    actions: () => srv.log.map((x) => x.action),
    async fetchFn(url, init) {
      const body = JSON.parse(init.body);
      if (url === URL_PUSH) {
        srv.log.push({ action: `push:${body.action}`, body });
        if (srv.down || !srv.push) throw new Error('offline');
        if (srv.hook[`push:${body.action}`]) { const r = await srv.hook[`push:${body.action}`](init); if (r) return { status: r[0], json: async () => r[1] }; }
        if (body.action === 'set-channel') srv.push = { ...srv.push, channel: body.channel };
        return { status: 200, json: async () => ({ ...srv.push, ...(body.topic === 'auto' && { topic: 'auto' }) }) };   // 跟真的一样：只有付款通知会写 topic
      }
      assert.equal(url, URL_KEY, `没准备的网址：${url}`);
      srv.log.push({ action: body.action, body });
      if (srv.down) throw new Error('offline');
      const reply = (status, b) => ({ status, json: async () => b });
      const act = () => {
        if (body.action === 'status') return [200, srv.st ? { ...srv.st, ...srv.extra } : { state: 'off', ...srv.extra }];
        if (body.action === 'create' || body.action === 'reset') {
          if (body.action === 'create' && srv.st) return [409, { code: 'exists' }];
          if (body.action === 'reset' && !srv.st) return [409, { code: 'none' }];
          const key = `jza_${String(srv.keys.length + 1).padStart(32, 'k')}`;
          srv.keys.push(key);
          srv.st = { ...FRESH, ...(srv.st ? { seen_at: srv.st.seen_at, tg: srv.st.tg } : {}) };
          return [200, { key }];
        }
        if (!srv.st) return [409, { code: 'none' }];
        if (body.action === 'pause') srv.st = { ...srv.st, state: 'paused', paused: 'user' };
        else if (body.action === 'resume') srv.st = { ...srv.st, state: 'on', paused: null };
        else if (body.action === 'revoke') srv.st = null;
        else if (body.action === 'ai-consent') srv.st = { ...srv.st, ai_ok: body.on ? { [body.src]: true } : {} };
        else if (body.action === 'keep') srv.extra = { ...srv.extra, keep: body.on };
        else throw new Error(`假服务器不认得的动作：${body.action}`);
        return [200, { ok: true }];
      };
      const h = srv.hook[body.action];
      if (h) { const r = await h(act, init); if (r) return reply(...r); }
      return reply(...act());
    },
  };
  return srv;
}

/** 假资料库：只有 meta、分类、账。 */
export function autoStore({ meta = {}, cats = [], txs = [] } = {}) {
  const m = new Map(Object.entries({ session: SESSION, ledgerId: 'L1', ...meta }));
  const subs = new Set();
  return {
    meta: m,
    getMeta: async (k) => m.get(k),
    setMeta: async (k, v) => { m.set(k, structuredClone(v)); return true; },
    subs,
    categories: () => cats.filter((c) => !c.deleted), categoryById: (id) => cats.find((c) => c.id === id), transactions: () => txs,
    restoreCategory: async (id) => { if (m.get('full')) throw new Error('存不了'); cats.find((c) => c.id === id).deleted = false; for (const fn of subs) fn(); },
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); },
  };
}

export async function withAuto(t, run, { clipboard = 'ok', online = true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW });
  const dom = fakeDom();
  const { doc } = dom;
  const mk = doc.createElement;
  const scrolled = [];
  doc.createElement = (tag) => Object.assign(mk(tag), { scrollIntoView(o) { scrolled.push([this, o?.block]); }, scrollTop: 0 });
  const winListeners = [];
  const win = {
    navigator: { onLine: online },
    addEventListener(type, fn) { winListeners.push({ type, fn }); },
    removeEventListener(type, fn) { const i = winListeners.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) winListeners.splice(i, 1); },
    fire(type) { for (const l of winListeners.filter((x) => x.type === type)) l.fn({ type }); },
  };
  const board = [];
  const clip = { mode: clipboard, async writeText(s) { if (clip.mode !== 'ok') throw new Error('NotAllowed'); board.push(s); } };
  const logs = [];
  for (const k of ['log', 'info', 'warn', 'error']) t.mock.method(console, k, (...a) => { logs.push(a.map(String).join(' ')); });
  const stray = [];
  const keep = {};
  const globals = {
    document: doc, Node: FakeNode, requestAnimationFrame: (fn) => { fn(); return 0; },
    fetch: (url) => { stray.push(String(url)); throw new Error(`测试不准连网：${url}`); },
  };
  for (const [k, v] of Object.entries(globals)) { keep[k] = Object.getOwnPropertyDescriptor(globalThis, k); Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); }
  keep.navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { get onLine() { return win.navigator.onLine; }, clipboard: clip }, configurable: true });
  const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => { setImmediate(r); }); };
  const env = {
    ...dom, win, clip, board, logs, scrolled, settle, winListeners,
    async wait(ms) { t.mock.timers.tick(ms); await settle(); },
    /** 换成从主屏幕打开的记账 App（预设是浏览器）：通知允许了；sub＝这台手机订阅着。 */
    phone(sub) {
      const reg = { pushManager: { getSubscription: async () => (sub ? { endpoint: 'https://web.push.apple.com/QFAKE1' } : null) } };
      Object.assign(win, { matchMedia: () => ({ matches: true }), PushManager: class {}, Notification: { permission: 'granted' } });
      win.navigator.serviceWorker = { ready: Promise.resolve(reg), getRegistration: async () => reg };
    },
    /** 离开 App 再回来。 */
    async leave(ms = 1000) {
      doc.hidden = true; doc.visibilityState = 'hidden'; doc.fire('visibilitychange'); await env.wait(ms);
    },
    async back(ms = 300) {
      doc.hidden = false; doc.visibilityState = 'visible'; doc.fire('visibilitychange'); win.fire('focus'); win.fire('pageshow'); await settle(); await env.wait(ms);
    },
    announced() {
      const out = [];
      for (const fn of spoken.splice(0)) { fn(); if (region.textContent) out.push(region.textContent); }
      spoken.length = 0;
      return out;
    },
    pages: () => doc.querySelectorAll('.nav-page').filter((p) => !p.inert),
    page: () => env.pages().slice(-1)[0],
    /** 看得到的字（隐藏的、aria-hidden 的不算）。 */
    say(root = env.page()) {
      const walk = (n) => (n instanceof FakeNode ? (n.hidden || n.getAttribute('aria-hidden') === 'true' ? '' : n.children.map(walk).join('|')) : String(n));
      return plain(walk(root)).split('|').filter((x) => x.trim()).join('|');
    },
    /** 用字找按得到的东西（按钮、链接、开关）；找不到就红。 */
    find(label, root = doc.body) {
      const hit = root.querySelectorAll('button, a').filter((b) => env.reachable(b) && (plain(b.textContent) === label || b.getAttribute('aria-label') === label));
      assert.equal(hit.length, 1, `「${label}」按得到的要刚好 1 颗，现在 ${hit.length}；画面：${env.say(root)}`);
      return hit[0];
    },
    has: (label, root = doc.body) => root.querySelectorAll('button, a').some((b) => env.reachable(b) && plain(b.textContent) === label),
    async tap(label, root) { const el = typeof label === 'string' ? env.find(label, root) : label; const ev = fire(el, 'click'); await settle(); return ev; },
    focused: () => plain(doc.activeElement.textContent),
    toast: () => doc.querySelector('.toast.is-visible .toast-message')?.textContent ?? null,
  };
  try {
    await run(env);
    assert.deepEqual(stray, [], '不准连网');
  } finally {
    while (depth() > 0) { const d = depth(); popLayer(); if (depth() === d) break; }
    spoken.length = 0;
    t.mock.timers.reset();
    for (const [k, d] of Object.entries(keep)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}
