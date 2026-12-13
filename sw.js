// 每次发布都要同时改 js/version.js 的 APP_VERSION 与 sw.js 的 VERSION（测试会检查两者相同、资产清单完整）
const VERSION = 'v4.3.1-2026-12-13';
const CACHE = `jizhang-${VERSION}`;

const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/admin-api.js',
  './js/owner-check.js',
  './js/invite-format.js',
  './js/ui/invites-page.js',
  './js/auto-api.js',
  './js/ui/tng-page.js',
  './js/ui/applepay-page.js',
  './js/app.js',
  './js/appearance.js',
  './js/auth.js',
  './js/card-periods.js',
  './js/cards.js',
  './js/chart.js',
  './js/config.js',
  './js/csv.js',
  './js/dates.js',
  './js/db.js',
  './js/ledger-channel.js',
  './js/realtime.js',
  './js/login-flow.js',
  './js/merge.js',
  './js/model.js',
  './js/money.js',
  './js/rest.js',
  './js/stats.js',
  './js/view-month.js',
  './js/view-fx.js',
  './js/splash.js',
  './js/store.js',
  './js/sync.js',
  './js/telegram.js',
  './js/tg-chrome.js',
  './js/tg-api.js',
  './js/tg-boot.js',
  './js/tg-status.js',
  './js/timefmt.js',
  './js/ui/announce.js',
  './js/ui/categories-page.js',
  './js/ui/cards-view.js',
  './js/ui/cards-page.js',
  './js/ui/cards-list.js',
  './js/ui/card-sheet.js',
  './js/ui/card-pay.js',
  './js/ui/keywords-page.js',
  './js/ui/info-page.js',
  './js/ui/appearance-page.js',
  './js/ui/tg-bot-page.js',
  './js/ui/page-bar.js',
  './js/ui/month-switch.js',
  './js/ui/components.js',
  './js/ui/delete-account.js',
  './js/ui/sign-out.js',
  './js/ui/tg-gone.js',
  './js/ui/tg-unlink.js',
  './js/ui/tg-admin-actions.js',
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
  './js/ui/ring.js',
  './js/ui/settings.js',
  './js/ui/sheet.js',
  './js/ui/stagger.js',
  './js/ui/spotlight.js',
  './js/ui/stats-view.js',
  './js/ui/sync-prompt.js',
  './js/ui/tabbar.js',
  './js/ui/toast.js',
  './js/ui/month-trend.js',
  './js/update.js',
  './js/uuid.js',
  './js/version.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/tng-ewallet.jpg',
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
