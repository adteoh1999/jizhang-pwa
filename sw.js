// 每次发布都要同时改 js/version.js 的 APP_VERSION 与 sw.js 的 VERSION（测试会检查两者相同、资产清单完整）
const VERSION = 'v6.2-2027-01-02';
const CACHE = `jizhang-${VERSION}`;

const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/admin-api.js',
  './js/ai-note.js',
  './js/pocket.js',
  './js/pocket-period.js',
  './js/pocket-split.js',
  './js/pocket-icon.js',
  './js/ui/pocket-period-ui.js',
  './js/pocket-api.js',
  './js/owner-check.js',
  './js/invite-format.js',
  './js/ui/invites-page.js',
  './js/auto-api.js',
  './js/auto-control.js',
  './js/auto-setup.js',
  './js/ui/setup-page.js',
  './js/ui/auto-page.js',
  './js/ui/remind-page.js',
  './js/app.js',
  './js/appearance.js',
  './js/auth.js',
  './js/auto-asks.js',
  './js/card-periods.js',
  './js/banks.js',
  './js/cards.js',
  './js/config.js',
  './js/csv.js',
  './js/dates.js',
  './js/db.js',
  './js/fuel.js',
  './js/ledger-channel.js',
  './js/realtime.js',
  './js/login-flow.js',
  './js/merge.js',
  './js/model.js',
  './js/money.js',
  './js/note-parse.js',
  './js/photo-rules.js',
  './js/note-words.js',
  './js/pay-link.js',
  './js/push.js',
  './js/rest.js',
  './js/stats.js',
  './js/view-month.js',
  './js/view-fx.js',
  './js/splash.js',
  './js/spend-chart.js',
  './js/splash-c.js',
  './js/store.js',
  './js/sync.js',
  './js/timefmt.js',
  './js/ui/announce.js',
  './js/ui/categories-page.js',
  './js/ui/cards-view.js',
  './js/ui/cards-page.js',
  './js/ui/wallet.js',
  './js/ui/bank-card.js',
  './js/ui/card-sheet.js',
  './js/ui/pocket-card.js',
  './js/ui/pocket-flight.js',
  './js/ui/pocket-detail.js',
  './js/ui/pocket-page.js',
  './js/ui/pocket-sheets.js',
  './js/ui/pocket-split-ui.js',
  './js/ui/pocket-split-sheet.js',
  './js/ui/face-photo.js',
  './js/ui/me-photo.js',
  './js/ui/avatar-crop.js',
  './js/ui/photo-file.js',
  './js/ui/photo-view.js',
  './js/ui/ai-photo.js',
  './js/ui/card-pay.js',
  './js/ui/keywords-page.js',
  './js/ui/info-page.js',
  './js/ui/appearance-page.js',
  './js/ui/page-bar.js',
  './js/ui/pay-sheet.js',
  './js/ui/pay-bar.js',
  './js/ui/month-switch.js',
  './js/ui/day-strip.js',
  './js/ui/ai-answer.js',
  './js/ui/ai-sheet.js',
  './js/ui/bank-pick.js',
  './js/ui/bot.js',
  './js/ui/components.js',
  './js/ui/delete-account.js',
  './js/ui/sign-out.js',
  './js/ui/fatal.js',
  './js/ui/dialogs.js',
  './js/ui/dom.js',
  './js/ui/entry-sheet.js',
  './js/ui/export-csv.js',
  './js/ui/hidden-sync.js',
  './js/ui/home.js',
  './js/ui/icons.js',
  './js/ui/install-hint.js',
  './js/ui/login.js',
  './js/ui/motion.js',
  './js/ui/nav.js',
  './js/ui/note-card.js',
  './js/ui/ring.js',
  './js/ui/settings.js',
  './js/ui/sheet.js',
  './js/ui/stack.js',
  './js/ui/stagger.js',
  './js/ui/spotlight.js',
  './js/ui/stats-view.js',
  './js/ui/sync-prompt.js',
  './js/ui/tabbar.js',
  './js/ui/toast.js',
  './js/ui/spend-chart.js',
  './js/update.js',
  './js/uuid.js',
  './js/version.js',
  './icons/icon-32.png',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/tng-ewallet.jpg',
  './icons/banks/mbb.webp',
  './icons/banks/cimb.webp',
  './icons/banks/pbb.webp',
  './icons/banks/rhb.webp',
  './icons/banks/hlb.webp',
  './icons/banks/amb.webp',
  './icons/banks/uob.webp',
  './icons/banks/sc.webp',
  './icons/banks/hsbc.webp',
  './icons/banks/ocbc.webp',
  './icons/banks/alb.webp',
  './icons/banks/afb.webp',
  './icons/banks/bi.webp',
  './icons/banks/bsn.webp',
  './icons/banks/br.webp',
  './icons/banks/bm.webp',
  './icons/banks/ac.webp',
  './icons/banks/icbc.webp',
  './icons/banks/boc.webp',
  './icons/banks/pd.webp',
  './icons/banks/gx.webp',
  './icons/banks/bst.webp',
  './icons/banks/aeon.webp',
  './icons/banks/ryt.webp',
  './icons/banks/kaf.webp',
  './icons/banks/mbsb.webp',
  './icons/banks/agro.webp',
  './icons/banks/arb.webp',
  './icons/banks/kfh.webp',
  './icons/banks/citi.webp',
  './icons/banks/cbp.webp',
  './icons/banks/bpmb.webp',
  './icons/banks/sme.webp',
  './icons/banks/exim.webp',
  './icons/banks/kng.webp',
  './icons/banks/bmi.webp',
  './icons/banks/bbl.webp',
  './icons/banks/boa.webp',
  './icons/banks/bnp.webp',
  './icons/banks/ccb.webp',
  './icons/banks/db.webp',
  './icons/banks/jpm.webp',
  './icons/banks/miz.webp',
  './icons/banks/mufg.webp',
  './icons/banks/smbc.webp',
  './icons/wallet/wallet-back.webp',
  './icons/wallet/wallet-front.webp',
  './icons/wallet/wallet-lit.webp',
  './icons/wallet/wallet-strap.webp',
  './icons/wallet/stamp-ink.webp',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))));
  // 不自动 skipWaiting：由页面上的「更新」按钮触发
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('jizhang-') && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return; // 非同源完全不处理
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') {
      return (await cache.match('./index.html')) || fetch(req);
    }
    return (await cache.match(req)) || fetch(req);
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// 推送：声明式推送（event.notification 有值）Safari 已经显示了，这里不再叫 showNotification（叫了只会改那一则）。
// 其他推送一定要显示一则：看不懂的内容（旧格式、坏 JSON、空内容）或合格那则显示失败，都改显示通用那则，不然 Safari 会收回推送权限。
// 整段包成 async 函数交给 waitUntil（派发当下就叫），同步丢错也接得住；通用那则再失败就让它 reject。
self.addEventListener('push', (event) => {
  if (event.notification) return;
  event.waitUntil((async () => {
    let note = null;
    try {
      const p = event.data ? event.data.json() : null;
      const n = p && p.web_push === 8030 ? p.notification : null;
      if (n && typeof n === 'object' && typeof n.title === 'string' && n.title !== '') note = n;
    } catch {
      note = null; // json() 读不了：显示通用那则
    }
    if (note) {
      try {
        await self.registration.showNotification(note.title, { body: note.body, tag: note.tag, lang: note.lang, data: { url: note.navigate } });
        return;
      } catch {
        // 合格那则显示不了：改显示通用那则
      }
    }
    await self.registration.showNotification('记账有新提醒', { data: { url: './' } });
  })());
});

// 按通知：只开同来源、同协定的网址（外站、blob: 等、解析不了、没有网址一律开卡包），有视窗就切过去，切不过去或找不到视窗就开新视窗
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data;
  const raw = data && typeof data.url === 'string' ? data.url : '';
  let url = new URL('./?tab=cards', self.location.href).href;
  if (raw) {
    try {
      const u = new URL(raw, self.location.href);
      if (u.origin === self.location.origin && u.protocol === self.location.protocol) url = u.href;
    } catch {
      // 解析不了：照旧开卡包
    }
  }
  event.waitUntil((async () => {
    let wins = [];
    try {
      wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    } catch {
      wins = []; // 找视窗失败：当成没有视窗，开新视窗
    }
    if (wins.length) {
      try {
        await wins[0].focus();
        await wins[0].navigate(url);
        return;
      } catch {
        // 没被这个 worker 控制的视窗 navigate 会 reject：改开新视窗
      }
    }
    await self.clients.openWindow(url);
  })());
});
