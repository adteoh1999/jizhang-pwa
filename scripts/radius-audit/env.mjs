// 量测用的假环境（只在无头浏览器里）：固定时间、假即时连线、假 Telegram、假资料。没有任何真实个人资料。

// 时间固定在马来西亚 2026-12-18 20:30（真实时间照走，只加位移）
export const FAKE_NOW = `(() => {
  const target = Date.parse('2026-12-18T20:30:00+08:00');
  const RealDate = Date; const realNow = RealDate.now.bind(RealDate); const off = target - realNow();
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(realNow() + off); else super(...a); }
    static now() { return realNow() + off; }
  }
  globalThis.Date = FakeDate;
})();`;

// 主屏幕 App（standalone）＋假即时连线：网址有 /realtime/ 的回 ok（通用比对，不写死网域），其他马上失败
export const ENV_INIT = (standalone = true) => `(() => {
  try { Object.defineProperty(Navigator.prototype, 'standalone', { get() { return ${standalone}; }, configurable: true }); } catch (e) {}
  class FakeWS extends EventTarget {
    constructor(url) {
      super(); this.url = String(url); this.readyState = 0; this.onopen = this.onmessage = this.onclose = this.onerror = null;
      if (!/^wss?:\\/\\/[^/]+\\/realtime\\//.test(this.url)) { setTimeout(() => { this.readyState = 3; if (this.onerror) this.onerror(new Event('error')); if (this.onclose) this.onclose({ code: 1006 }); }, 0); return; }
      setTimeout(() => { this.readyState = 1; if (this.onopen) this.onopen(new Event('open')); }, 30);
    }
    send(raw) {
      let m; try { m = JSON.parse(raw); } catch (e) { return; }
      const reply = (o, ms) => setTimeout(() => { if (this.readyState === 1 && this.onmessage) this.onmessage({ data: JSON.stringify(o) }); }, ms);
      if (m.event === 'phx_join') {
        const pc = ((m.payload && m.payload.config && m.payload.config.postgres_changes) || []).map((x, i) => Object.assign({}, x, { id: 1000 + i }));
        reply({ topic: m.topic, event: 'phx_reply', ref: m.ref, payload: { status: 'ok', response: { postgres_changes: pc } } }, 20);
        reply({ topic: m.topic, event: 'system', payload: { status: 'ok', extension: 'postgres_changes', message: 'ok' } }, 60);
      } else if (m.event === 'heartbeat') reply({ topic: 'phoenix', event: 'phx_reply', ref: m.ref, payload: { status: 'ok', response: {} } }, 20);
    }
    close() { this.readyState = 3; }
  }
  FakeWS.CONNECTING = 0; FakeWS.OPEN = 1; FakeWS.CLOSING = 2; FakeWS.CLOSED = 3;
  window.WebSocket = FakeWS;
})();`;

// Telegram：桥接物件＋深浅色（假 SDK 由 cdp.mjs 拦 telegram-web-app.js 的请求回给它）
export const TG_INIT = (scheme) => `(() => { window.TelegramWebviewProxy = { postEvent: function () {} }; window.__tgScheme = '${scheme}'; })();`;
export const FAKE_TG_SDK = `(function () {
  var w = window;
  var cmp = function (a, b) { var x = a.split('.').map(Number), y = b.split('.').map(Number); for (var i = 0; i < Math.max(x.length, y.length); i++) { var d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
  var authDate = Math.floor(Date.now() / 1000);
  w.Telegram = { WebApp: {
    initData: 'query_id=demo&user=%7B%22id%22%3A777000111%2C%22first_name%22%3A%22Demo%22%7D&auth_date=' + authDate + '&hash=demo',
    initDataUnsafe: { user: { id: 777000111, first_name: 'Demo' }, auth_date: authDate },
    platform: 'ios', version: '9.1',
    get colorScheme() { return w.__tgScheme === 'dark' ? 'dark' : 'light'; },
    themeParams: {}, isFullscreen: false,
    safeAreaInset: { top: 0, right: 0, bottom: 0, left: 0 }, contentSafeAreaInset: { top: 0, right: 0, bottom: 0, left: 0 },
    isVersionAtLeast: function (v) { return cmp('9.1', String(v)) >= 0; },
    ready: function () {}, expand: function () {}, close: function () {},
    setHeaderColor: function () {}, setBackgroundColor: function () {},
    disableVerticalSwipes: function () {}, onEvent: function () {}, offEvent: function () {},
    BackButton: { show: function () { w.__tgBack = true; }, hide: function () { w.__tgBack = false; }, onClick: function () {}, offClick: function () {} },
    HapticFeedback: { impactOccurred: function () {}, selectionChanged: function () {}, notificationOccurred: function () {} },
  } };
})();`;

export const UID = '00000000-0000-4000-8000-000000000001';
export const EMAIL = 'demo@example.com';
// 假账目（虚构的店名、金额）：十二月＋十一月、十月（趋势图要有几个月）
const ROWS = [
  ['2026-10-01', 'income', '4500.00', '工资', '十月薪水'], ['2026-10-03', 'expense', '1350.00', '账单', '房租'], ['2026-10-12', 'expense', '210.40', '餐饮', '十月吃饭'],
  ['2026-11-01', 'income', '4500.00', '工资', '十一月薪水'], ['2026-11-02', 'expense', '1350.00', '账单', '房租'], ['2026-11-09', 'expense', '96.30', '购物', '日用品'],
  ['2026-11-20', 'expense', '388.00', '餐饮', '十一月吃饭'],
  ['2026-12-01', 'income', '4800.00', '工资', '十二月薪水'], ['2026-12-01', 'expense', '1350.00', '账单', '房租'], ['2026-12-02', 'expense', '12.50', '餐饮', 'KEDAI CONTOH SATU'],
  ['2026-12-03', 'expense', '4.20', '交通', 'TOL CONTOH'], ['2026-12-04', 'expense', '89.90', '购物', '周末买菜'], ['2026-12-06', 'expense', '38.00', '娱乐', '电影'],
  ['2026-12-08', 'income', '650.00', '副业', '设计稿'], ['2026-12-09', 'expense', '6.90', '餐饮', '早餐'], ['2026-12-11', 'expense', '120.00', '账单', '电费'],
  ['2026-12-15', 'expense', '25.80', '交通', '车资'], ['2026-12-17', 'expense', '52.35', '购物', 'KEDAI CONTOH DUA'], ['2026-12-18', 'expense', '18.50', '餐饮', '晚餐'],
  ['2026-12-18', 'expense', '9.80', '餐饮', '宵夜'],
];
export const CSV = ['id,date,kind,amount,category,note,updated_at', ...ROWS.map((r) => `,${r.join(',')},`)].join('\n');

export const sessionOf = (email = EMAIL) => `{ access_token: 'demo', refresh_token: 'demo', user_id: '${UID}', expires_at: Date.now() + 86400000 * 30, email: '${email}' }`;

// 后端假回应（路径比对，不看网域）
export function backendMocks(state = { owner: true }) {
  return [
    { re: /^\/rest\/v1\//, method: 'POST', body: (body) => (Array.isArray(body) ? body.map((r) => ({ id: r.id ?? r.keyword, updated_at: r.updated_at })) : []) },
    { re: /^\/rest\/v1\//, method: 'GET', body: [] },
    { re: /^\/functions\/v1\/tg-link/, body: { linked: true, label: 'Demo' } },
    { re: /^\/functions\/v1\/invites/, match: (body) => body && body.action === 'check', body: () => ({ owner: state.owner }) },
    { re: /^\/functions\/v1\/invites/, match: (body) => body && body.action === 'list', body: () => ({ invites: INVITES }) },
    { re: /^\/functions\/v1\/invites/, match: (body) => body && body.action === 'uses', body: () => ({ uses: USES }) },
    { re: /^\/functions\/v1\/invites/, match: (body) => body && body.action === 'create', body: () => ({ code: 'NEWC0DE2' }) },
    { re: /^\/functions\/v1\/auto-key/, match: (body) => body && body.action === 'status', body: () => TNG_ON },
    // 第二批 Task 7：卡包到期提醒页开页时问 push-sub status（假资料：两个都要、有连 Telegram、这台已开、1 台）。
    // 选 device 'mine'：配 screens.mjs 的 REMIND_PUSH_STUB（假的本机订阅＋granted），「这台手机」画「通知已开」，是这页元件最多的状态
    { re: /^\/functions\/v1\/push-sub/, match: (body) => body && body.action === 'status', body: ({ topic }) => ({ channel: 'both', tg: true, device: 'mine', subs: 1, ...(topic && { topic }) }) }, // topic：付款通知那页要看到自己的才认
    { re: /^\/functions\/v1\/auto-ask$/, body: { asks: [] } },
    { re: /^\/functions\/v1\/pocket$/, match: (body) => body && body.action === 'list', body: () => ({ pockets: POCKETS }) },
    { re: /^\/functions\/v1\/pocket$/, match: (body) => body && body.action === 'rows', body: (body) => { const i = POCKETS.findIndex((p) => p.id === body.pocket); return { pocket: POCKETS[i], rows: POCKET_ROWS[i], more: i === 0 }; } },
    { re: /^\/functions\/v1\/pocket$/, match: (body) => body && body.action === 'invite', body: () => ({ code: 'ABCDE23456', expires_at: '2026-12-25T12:30:00.123456+00:00' }) },
    // 头像：自己和第 2 号有照片，其他人是字
    { re: /^\/functions\/v1\/pocket$/, match: (body) => body && body.action === 'avatar', body: (body) => ({ v: FACE_V(body.no ?? 1), jpeg: FACE }) },
    { re: /^\/functions\/v1\/register$/, body: {} },
    { re: /^\/auth\/v1\/otp/, body: {} },
  ];
}
// 假邀请码（虚构）、使用者（example.com 邮箱）、TNG 状态（开着）
const INVITES = [
  { code: 'ABCD2345', status: 'active', used_count: 1, max_uses: 5, expires_at: '2026-12-25T00:00:00Z', active: true, note: '给朋友' },
  { code: 'WXYZ6789', status: 'disabled', used_count: 0, max_uses: 1, expires_at: null, active: false, note: '' },
];
// 假 Pocket：一个分期的（先每个月、再自定义，自定义昨天结束 →「‹ ›」和「开始新的一期」都画得到）、一个超出额度而且 8 个人的（不重新算）
const person = (no, name, spent, by = {}) => ({ no, slot: no - 1, name, me: no === 1, owner: no === 1, left: false, spent: no === 1 ? null : spent, by: no === 1 ? null : by, av: no <= 2 ? FACE_V(no) : null });
const PERIODS = [
  { from: null, mode: 'month', starts: null, ends: null, limit_minor: 100000 },
  { from: '2026-12-10', mode: 'custom', starts: '2026-12-10', ends: '2026-12-17', limit_minor: 100000 },
];
// 一张单色的 256×256 JPEG（照片用）；FACE_V＝第几号那张的版本
const FACE = '/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAYEBAUEBAYFBQUGBgYHCQ4JCQgICRINDQoOFRIWFhUSFBQXGiEcFxgfGRQUHScdHyIjJSUlFhwpLCgkKyEkJST/2wBDAQYGBgkICREJCREkGBQYJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCT/wAARCAEAAQADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB//9k=';
const FACE_V = (no) => `bbbbbbbb-0000-4000-8000-00000000000${no}`;
const POCKETS = [
  { id: 'aaaaaaaa-0000-4000-8000-000000000001', name: '示例旅行', limit_minor: 100000, owner: true, invite: null, rules: PERIODS, members: [person(1, '甲'), person(2, '乙', 4500, { '2026-11': 2000, '2026-12-10': 1500, next: 3000 })] },
  { id: 'aaaaaaaa-0000-4000-8000-000000000002', name: '示例聚餐', limit_minor: 10000, color: 'sky', owner: true, invite: null, members: ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'].map((n, i) => person(i + 1, n, 2000)) },
];
// 每个 Pocket 里别人记的（第一个：一笔自动记的、more：true → 画得到「看更早的」）
const POCKET_ROWS = [[
  { id: 'aaaaaaaa-0000-4000-9000-000000000001', no: 2, amount_minor: 3000, note: '示例早餐', occurred_on: '2026-12-18', created_at: '2026-12-18T01:00:00.000001+00:00', cat_name: '餐饮', cat_icon: 'food', mark: null },
  { id: 'aaaaaaaa-0000-4000-9000-000000000002', no: 2, amount_minor: 1500, note: '', occurred_on: '2026-12-17', created_at: '2026-12-17T01:00:00.000001+00:00', cat_name: 'TNG 自动', cat_icon: 'phone', mark: 'tng' },
], [
  { id: 'aaaaaaaa-0000-4000-9000-000000000003', no: 3, amount_minor: 2000, note: '示例火锅', occurred_on: '2026-12-16', created_at: '2026-12-16T01:00:00.000001+00:00', cat_name: '餐饮', cat_icon: 'food', mark: null },
]];
const USES = [
  { email: 'friend1@example.com', used_at: '2026-12-10T03:00:00Z', owner: false, deleted: false, pending: false },
  { email: 'owner@example.com', used_at: '2026-12-01T03:00:00Z', owner: true, deleted: false, pending: false },
];
const TNG_ON = { state: 'on', seen_at: '2026-12-18T11:00:00Z', recorded_at: '2026-12-18T10:30:00Z', tested_at: '2026-12-10T00:00:00Z',
  today: { received: 3, recorded: 3, asked: 0, dropped: 0 }, ai_ok: { tng: false } };

/** 写登录状态、站主、Telegram 已连接；withData＝true 再导入假账目、3 张卡、关键词。 */
export async function seed(b, base, { withData = true } = {}) {
  await b.goto(base, 1500);
  await b.run(`(async () => {
    const s = window.__store; const now = Date.now();
    await s.setMetas({ session: ${sessionOf()}, owner_user_id: '${UID}', lastUserId: '${UID}', tgId: '777000111',
      ownerFlag: { userId: '${UID}', value: true, checkedAt: now }, tgStatus: { userId: '${UID}', linked: true, label: 'Demo', checkedAt: now } });
    return true; })()`);
  await b.goto(base, 1800);
  if (!withData) return 'no data';
  return b.run(`(async () => { const s = window.__store; if (s.transactions().length) return 'already ' + s.transactions().length;
    const p = s.previewImport(${JSON.stringify(CSV)}); await s.applyImport(p.plan);
    await s.saveCard({ name: 'CIMB 示例卡', type: '信用卡', dueKind: 'monthly', dueDay: 20, amountMinor: 128000 });
    await s.saveCard({ name: 'RHB 示例车子', type: '车贷', dueKind: 'monthly', dueDay: 5, amountMinor: 89000 });
    await s.saveCard({ name: '示例保险', type: '保险', dueKind: 'yearly', dueMonth: 3, dueDay: 1, amountMinor: 240000 });
    const cats = s.categories('expense').slice(0, 4);
    const words = ['grab', 'tng', 'mcd', 'kfc', 'shopee', 'lazada', 'petronas', 'tealive'];
    for (let i = 0; i < words.length; i++) await s.saveKeyword({ keyword: words[i], categoryId: cats[i % cats.length].id });
    return s.transactions().length + ' tx, ' + s.cards().length + ' cards, ' + s.keywords().length + ' keywords'; })()`);
}
