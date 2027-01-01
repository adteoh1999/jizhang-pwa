// 进入点：开 DB → 建 store → init → 读登录状态：没登录 → 登录页（2d）；有 → 挂载 Tab Bar 与四个分页（含卡包） → 安装提示。
// 最后注册 Service Worker（离线 + 更新提示）。
import { openDatabase, whenSlow } from './db.js';
import { createStore } from './store.js';
import { h } from './ui/dom.js';
import { mountTabBar } from './ui/tabbar.js';
import { onDepthChange, depth } from './ui/nav.js';
import { maybeShowInstallHint } from './ui/install-hint.js';
import { mountHome, playStackIn } from './ui/home.js';
import { openAiSheet } from './ui/ai-sheet.js';
import { createAiNote, createAiPhoto } from './ai-note.js';
import { openPayLink, openPaySheet } from './ui/pay-sheet.js';
import { createAutoAsks, followSync } from './auto-asks.js';
import { createFuel } from './fuel.js';
import { watchPayLinks } from './pay-link.js';
import { reopenSetup } from './ui/setup-page.js';
import { usesAuto } from './owner-check.js';
import { mountStats } from './ui/stats-view.js';
import { createViewMonth } from './view-month.js';
import { mountSettings } from './ui/settings.js';
import { mountCards, initialTab, takeRemind } from './ui/cards-page.js';
import { mountPocketPage } from './ui/pocket-page.js';
import { endFlight } from './ui/pocket-flight.js';
import { createPockets } from './pocket-api.js';
import { photosFrom, photoArrived } from './ui/face-photo.js';
import { openCardSheet } from './ui/card-sheet.js';
import { payFlow, unpayFlow } from './ui/card-pay.js';
import { openCategoriesPage } from './ui/categories-page.js';
import { todayMY } from './card-periods.js';
import { badgeLabel } from './ui/cards-view.js';
import { onLedgerResetElsewhere, onPulledElsewhere, announcePulled } from './ledger-channel.js';
import { mountLogin } from './ui/login.js';
import { loadSession, bootTarget, getValidSession } from './auth.js';
import { readAppearance, applyAppearance, endSplashBar } from './appearance.js';
import { installTapRelay } from './view-fx.js';
import { startSplash, splashExitHome } from './splash.js';
import { splashGone, SPLASH_WAIT_TEXT } from './splash.js';
import { renderDbError, renderLoading } from './ui/fatal.js';
import { renderHomeWait } from './ui/fatal.js';
import { createRealtime } from './realtime.js';
import { showToast, whenToastIdle } from './ui/toast.js';
import { initAnnouncer } from './ui/announce.js';
import { onUpdateAvailable, markUpdateAvailable, applyUpdate } from './update.js';
import { createSync, ensureClaimed, createClaimRunner } from './sync.js';
import { askSyncStart } from './ui/sync-prompt.js';
import { messageDialog } from './ui/dialogs.js';
import { APP_VERSION } from './version.js';
import { animate, fade, cancelAnims, reducedMotion, clipSupported, DUR, EASE_OUT } from './ui/motion.js';
import { pushCheckLoop, pushCheckOnOpen } from './push.js';

const TABS = [
  { id: 'home', label: '首页', icon: 'tab-home', title: '记账' }, // v3.8 起月份在首页内容里的切换器上
  { id: 'stats', label: '统计', icon: 'tab-stats', title: '统计' },
  { id: 'cards', label: '卡包', icon: 'tab-cards', title: '卡包' }, // 第 4 件（设计 §6.4）
  { id: 'settings', label: '设置', icon: 'tab-settings', title: '设置' },
  { id: 'me', label: '个人', icon: 'tab-me', title: '个人' }, // 第 6 件：胶囊旁边的圆钮（tabbar.js 的 sideTab）；内容由 mountSettings 画（meRoot）
];

// 同步引擎在这些状态时，Realtime 不连线（登录过期、换了账号、账本不是这个账号的、还没开始同步、已停止）
const REALTIME_BLOCKED = new Set(['signed-out', 'stale', 'other-owner', 'unclaimed', 'stopped']);

const CALM_AFTER_SPLASH_MS = 1000; // 开场退完再多等这么久才做完整对账：首页的圆环、列表进场也播完了

const isDevHost = () => location.hostname === 'localhost' || location.hostname === '127.0.0.1';

const fetchFn = (url, init) => fetch(url, init);

/** 资料库被其他分页升级 / 删除：连线已关闭，写入会失败 → 不可关闭的阻挡画面（不入 nav 栈，Esc 关不掉）。 */
export function showDbClosedNotice() {
  showBlockingNotice('请重新整理', '以继续使用。');
}

/** 别的分页换账号、登出或删号清除了账本（复审 6：写清楚原因；2f M5 文案改通用）。 */
export function showLedgerChangedNotice() {
  showBlockingNotice('这台设备的账本已清除或换了账号，', '请重新整理。');
}

// 阻挡画面已经出现过（Task 11 修正 11-1）。jizhang:blocked 派发中才挂上的监听，这一次不会被呼叫（DOM 规定）：
// 开场还在播时出现阻挡画面，splashLeave 会在派发中当下执行 mountShell，它那时才挂的监听收不到这次事件；
// 更早出现也一样（例如 boot 在 await loadSession 时：那时 mountShell 根本还没挂监听）。mountShell 挂好监听后自己看这个旗标停掉同步与 Realtime。
let blockingShown = false;

// 阻挡画面出现过时，认领不问「开始同步」、丢这个错结束这一轮（Task 12f）。不能照常问：对话框遇到阻挡画面会马上当成关掉
// （dialogs.js present），askSyncStart 回 'dismiss'；也不能回任何答案：ensureClaimed 只要答案不是 'start' 就写 DISMISSED
// （＝替用户按了「以后再说」，重新整理后不再自动问）。onError 只记一行「[sync] 认领失败：BlockingNotice」（自动路径不弹窗）。
const blockingError = () => {
  const e = new Error('阻挡画面出现过');
  e.name = 'BlockingNotice';
  return e;
};

// tail：句尾整组换行（窄的对话框里「理。」不会单独落到下一行）
function showBlockingNotice(head, tail) {
  if (document.querySelector('[data-db-closed]')) return;
  blockingShown = true; // 要在派发之前：派发中才画出来的首页（mountShell）靠它停掉同步
  window.dispatchEvent(new Event('jizhang:blocked')); // 停掉同步与 Realtime（这个画面只能重新整理）
  for (const el of document.body.children) el.inert = true;
  const btn = h('button', {
    type: 'button', class: 'alert-button is-bold', on: { click: () => location.reload() },
  }, '重新整理');
  const panel = h('div', {
    class: 'alert', role: 'alertdialog', 'aria-modal': 'true',
    'aria-labelledby': 'db-closed-title', 'aria-describedby': 'db-closed-msg',
  },
  h('div', { class: 'alert-body' },
    h('h2', { class: 'alert-title', id: 'db-closed-title' }, '需要重新载入'),
    h('p', { class: 'alert-message', id: 'db-closed-msg' }, head, h('span', { class: 'nowrap' }, tail))),
  h('div', { class: 'alert-buttons' }, btn));
  const overlay = h('div', { class: 'overlay overlay-alert overlay-blocking is-visible', 'data-db-closed': '' }, panel);
  document.body.append(overlay);
  btn.focus({ preventScroll: true });
}

function mountShell(root, store, session) {
  const hintSlot = h('div', { class: 'hint-slot' });
  const screens = new Map();
  const scrollPos = new Map(); // 每个分页各自记住滚动位置（只在记忆体）
  let active = initialTab(location.search); // 深链 ?tab=cards（卡包提醒的通知）一开始就在卡包

  const main = h('main', { class: 'screens' }, TABS.map((t) => {
    const s = h('section', {
      'data-screen': t.id, id: `screen-${t.id}`, role: 'tabpanel', 'aria-labelledby': `tab-${t.id}`,
      class: 'screen', hidden: t.id !== active,
    },
    h('h1', { class: 'large-title' }, t.title),
    h('div', { class: 'screen-content' }));
    screens.set(t.id, s);
    return s;
  }));

  const shell = h('div', { class: 'shell' }, hintSlot, main);
  root.replaceChildren(shell);

  // 同步（2e）：背景上传；账本还没归属时先问一次（用户决定 3）。引擎与认领在 mountShell 最后才开始。
  // 画首页的当下问：开场还在退才要等（重新整理、刚登录时开场已经不在，照旧马上）。一定等得到：splash.js 每条退场路都有计时保险
  const gone = splashGone();
  // 按到期提醒进来的（网址记过 seen 就不算；还没记就重新载入的也不算：index.html 那时加 no-splash）：替他抽提醒说的那张卡，完整对账等抽好才开始
  const byRemind = takeRemind(window) && !document.documentElement.classList.contains('no-splash');
  let drawn = null;
  const sync = createSync({
    store, fetchFn: (url, init) => fetch(url, init), userId: session.user_id, appVersion: APP_VERSION, onPulled: announcePulled,
    whenCalm: () => (gone ? gone.then(() => new Promise((r) => setTimeout(r, CALM_AFTER_SPLASH_MS))).then(() => drawn) : drawn),
  });
  let userStarted = false; // 这次是不是用户自己按了「开始同步」
  const runClaim = createClaimRunner({
    // consented：用户已在别处同意（登出时按「先同步」），认领提示直接当成「开始」、不再问（用户 2026-11-25 决定）
    ensure: (fromUser, { consented = false } = {}) => {
      userStarted = fromUser && !consented; // consented 的失败由登出流程自己说明（复核 3：不叠两个对话框）
      return ensureClaimed(store, session, {
        ask: consented ? async () => 'start' : async (n) => {
          // ensureClaimed 先读完资料才问：阻挡画面可能在中间出现 → 不问（Task 12f）
          if (blockingShown) throw blockingError();
          const a = await askSyncStart(store, n); userStarted = userStarted || a === 'start'; return a;
        },
        fromUser,
      });
    },
    onMine: () => { sync.syncNow(); }, // claim 不触发 onLocalWrite：自己跑一轮（设置页也会马上更新）
    onError: (e) => {
      console.warn(`[sync] 认领失败：${e && e.name ? e.name : '未知'}`);
      // 只有用户自己按过才提示；自动路径不在开 App 时弹窗（设置页会显示「尚未开始同步 · 开始」）
      if (userStarted) messageDialog({ title: '没能开始同步', message: '请稍后再试一次。' });
    },
  });

  const home = screens.get('home');
  const viewMonth = createViewMonth();   // 首页与统计页共用的「正在看的月份」（v3.8）
  // 月份变了：不在画面上的那页下次切回来从顶端开始（审核 Minor 8）
  viewMonth.subscribe(() => { for (const id of ['home', 'stats']) if (id !== active) scrollPos.delete(id); });
  const aiNote = createAiNote({ store, fetchFn: (url, init) => fetch(url, init), userId: session.user_id });
  const aiPhoto = createAiPhoto({ store, fetchFn: (url, init) => fetch(url, init), userId: session.user_id });
  const openAi = (o) => openAiSheet(store, { ai: aiNote, aiPhoto, refresh: sync.syncNow, fuel, onAddCategory, ...o });   // AI 记账（v5.0）：首页的圆扣在点击里同步呼叫
  // 自动记账要先问他的那几笔（v5.1）。没用自动记账的人不问服务器；从通知点进来的一定是在用
  let fromPush = false;
  const asks = createAutoAsks({
    store, fetchFn: (url, init) => fetch(url, init), userId: session.user_id,
    enabled: async () => fromPush || await usesAuto(store, session.user_id),
  });
  followSync(asks, sync);
  const fuel = createFuel({ store, asks });   // 问句＋油站先扣 RM 200 还没填的（v5.5）
  const openPay = (o) => openPaySheet(store, { asks, fuel, sync, onAddCategory, ...o });   // 首页「1 笔等你决定」
  const homeView = mountHome(home.querySelector('.screen-content'), store, { viewMonth, openAi, asks: fuel, openPay });
  // 统计页「看这天」：首页换成那天，切过去
  const seeDay = (day) => {
    const had = screens.get('stats').contains(document.activeElement);   // 键盘按的：这一页藏起来以后焦点会掉
    viewMonth.setDay(day, 'stats');
    scrollPos.delete('home');   // 从最上面开始看（同一个月不会通知，上面那句清不到）
    tabbar.select('home');
    if (had) document.getElementById('tab-home').focus({ preventScroll: true });
  };
  const stats = mountStats(screens.get('stats').querySelector('.screen-content'), store, { viewMonth, onSeeDay: seeDay });
  // Realtime 门铃（2e-3）：服务器上自己的资料有改动 → 跑一轮同步。同步引擎在这些状态时不连
  const realtime = createRealtime({
    userId: session.user_id,
    getSession: (failedToken) => getValidSession(store, (url, init) => fetch(url, init), { failedToken }),
    onPoke: () => sync.schedule(),
    allowed: () => !REALTIME_BLOCKED.has(sync.status().state),
  });
  sync.subscribe(() => realtime.check()); // sync.stop() 也会最后通知一次（登出、重新登录）
  window.addEventListener('jizhang:blocked', () => { realtime.stop(); sync.stop(); }, { once: true });
  // 阻挡画面已经出现（含派发中才画首页、监听收不到这次事件）→ 马上停；之后的 start() 遇到已经 stop 的不会再开
  if (blockingShown) { realtime.stop(); sync.stop(); }
  photosFrom((v) => store.photo(v));
  const pockets = createPockets({ store, fetchFn, userId: session.user_id, onPhoto: photoArrived });
  // 设置页与个人页（第 6 件 Task 5）由同一个 mountSettings 画：设置页画进 settings 分页，身份卡、账号等画进 meRoot
  const settings = mountSettings(screens.get('settings').querySelector('.screen-content'), store, {
    session, sync, realtime, onStartSync: (opts) => runClaim(true, opts), aiNote, aiPhoto, pockets,
    meRoot: screens.get('me').querySelector('.screen-content'),
    openAi: () => { tabbar.select('home'); openAi({ homeBot: homeView.homeBot }); }, // 自动记账「用机器人写一句」：切到首页打开 AI 记账
  });

  const tabbar = mountTabBar(root, {
    tabs: TABS,
    selected: active,
    onSelect(id) {
      if (id === active) {
        // 再按一次目前的分页：滚回顶端（iOS 惯例）
        window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
        return;
      }
      endFlight(); // Pocket 的卡还在滑回去：先收掉，不然会飞在别的分页上面
      scrollPos.set(active, window.scrollY);
      const ids = TABS.map((t) => t.id);
      const dir = ids.indexOf(id) > ids.indexOf(active) ? 1 : -1;   // 往右的分页从右边来
      // 只取消分页切换自己的动画（id 'tab'），不碰列表删除滑出等其他动画
      for (const s of screens.values()) cancelAnims(s, { id: 'tab' });
      screens.get(active).hidden = true;
      const next = screens.get(id);
      next.hidden = false;
      active = id;
      tabbar.setSelected(id);
      window.scrollTo(0, scrollPos.get(id) || 0);
      // v2.3：新分页淡入＋轻微横向滑动（只能横向：首页的 FLIP 量的是 top）。
      // 减弱动态、或不支援 overflow-x: clip（iOS < 16，滑动时会出现横向滚动）→ 只淡入
      if (reducedMotion() || !clipSupported()) fade(next, 'in', { id: 'tab' });
      else {
        animate(next, [{ opacity: 0, transform: `translateX(${dir * 8}px)` }, { opacity: 1, transform: 'none' }],
          { duration: DUR.tab, easing: EASE_OUT, id: 'tab' });
      }
      if (id === 'home') homeView.enter();
      if (id === 'stats') stats.enter();
      if (id === 'cards') pocketPage.enter(); // 回到「卡片」，再让卡片重画
      if (id === 'cards') cards.enter();
      if (id === 'settings') settings.enter(); // 站主判断（最多一天问一次服务器，S16）
      if (id === 'me') settings.enter();
    },
  });

  // 卡包（第 4 件）：跟首页一样在这里就挂（眼睛同步从一开始就订好）；挂上就回报一次小红点，所以要在 tabbar 建好之后。
  // onOpenCard：编辑面板（在点击里同步呼叫，新增时名称框才叫得出键盘）；onPay：「我还了」（payFlow 也要在点击里同步呼叫：
  // 没金额时开记一笔面板）。onStale：画面过时（期对不上、卡被删）重画卡包。面板的 onUnpay：「改回还没还」（unpayFlow 用 card.id 向 store 重新取卡）
  // onPay 的 { onUndone }：卡包页给，提示条「撤销」成功时呼叫（过期才按的那张按钮马上回来；用户 2026-12-10）
  // 记一笔里的「＋ 新增」：同首页——叠一层分类管理子画面，新增后回到记一笔并选中新分类
  const onAddCategory = ({ kind, select, refocus }) => openCategoriesPage(store, {
    kind, from: 'entry', onPicked: select, restoreFocus: refocus,
  });
  // 卡包提示条要不要遮金额（用户 2026-12-10）：出提示条当下、跟卡包画面一样（卡包页记着的眼睛；
  // storage 写不进去时画面照样靠通知变，只读 storage 会对不上——主控 20:0x 裁定）
  const amountsHidden = () => cards.amountsHidden();
  const cards = mountCards(screens.get('cards'), store, {
    onBadge: (n) => tabbar.setBadge('cards', n, badgeLabel(n)),
    // 卡包页给的 { onUnpaid, onUndone }（点最前面那张才有；「＋」只传 null）照转给改回流程（Task 17c-2 M5）
    onOpenCard: (card, { onUnpaid, onUndone } = {}) => openCardSheet(store, {
      card, onUnpay: (c) => unpayFlow(store, c, { onStale: cards.rerender, amountsHidden, onUnpaid, onUndone }),
    }),
    onPay: (card, { onUndone } = {}) => payFlow(store, card, {
      today: todayMY(new Date()), onStale: cards.rerender, onAddCategory, amountsHidden, onUndone,
    }),
  });
  // 深链：一开始就在卡包。开场还盖着就等它退完，才看得到钱包打开；减少动态效果没有打开的动作，先摆好
  const openCards = () => (active !== 'cards' ? null : byRemind ? cards.remind() : cards.enter());
  drawn = gone && !reducedMotion() ? gone.then(openCards) : openCards();
  // 卡包页里的「Pocket」分段（第三批）：眼睛的状态问卡片那边，所以挂在它后面
  const pocketPage = mountPocketPage(screens.get('cards'), store, {
    api: pockets, sync, cards, onStartSync: () => runClaim(true), onAddCategory,
    retry: async () => { await store.clearSyncErrors({ owner: session.user_id }); await sync.syncNow(); }, // 退出 Pocket 前：被服务器拒绝过的也再试一次
  });

  // 有浮层时，底下的画面不可操作（VoiceOver 也不会读到）
  const syncLayer = (d) => {
    const off = d > 0 || !!document.querySelector('[data-db-closed]'); // 阻挡画面在时保持不可操作
    shell.inert = off;
    tabbar.element.inert = off;
    document.documentElement.classList.toggle('has-layer', d > 0);
  };
  onDepthChange((d) => syncLayer(d));
  // 挂好之后自己先套一次现在的深度：mountShell 是在派发中才挂上去的话（例如首页在等开场播完时有对话框打开，
  // splashLeave 当下跑 mountShell），nav.js 的 notify 先复制了监听清单，这一次收不到（整条分支最后审核 M-1）
  syncLayer(depth());

  maybeShowInstallHint(hintSlot, store).catch((e) => console.error(e));

  // 画面都挂好了才开始同步、才问认领（前面任何一步丢错，就不会在错误画面上跑）
  sync.start();
  realtime.start();
  if (!blockingShown) runClaim(false); // 阻挡画面出现过就不问「开始同步」（Task 12f；设置页查状态照旧）
  settings.enter(); // 站主判断：启动时、回前景时（S16）
  document.addEventListener('visibilitychange', () => { if (!document.hidden) settings.enter(); });

  // 推送（第二批 Task 8）：开 App 核对这台手机的通知订阅是不是现在这个人的（别人的就关掉）；连不上就等回前景、连上网络再试。
  // 也涵盖不经过 signOut 的两条路：forgetSession（重新登录）、登录时换了账号。阻挡画面出现过就不做
  if (!blockingShown) {
    const getToken = async () => { try { const r = await getValidSession(store, fetchFn, { waitMs: 3000 }); return r && r.session ? r.session.access_token : null; } catch { return null; } };
    pushCheckLoop({ check: () => pushCheckOnOpen({ fetchFn, getToken }), stopped: () => blockingShown });
  }

  // 点付款通知进来（v5.1）：画面、浮层的监听都挂好了才看网址
  watchPayLinks({
    stopped: () => blockingShown,
    open: (link) => { fromPush = true; openPayLink(store, { link, asks, fuel, sync, homeBot: homeView.homeBot, onAddCategory }); },
  });
  // 「一键设定」做到一半，iPhone 把 App 关掉重开了：自己打开到那一步
  reopenSetup(store, session, { fetchFn, stopped: () => blockingShown }).catch((e) => console.warn(`[setup] 没能接着做：${e?.name || '未知'}`));

}

/**
 * 登录成功后进 App：挂好画面、焦点移到目前分页的大标题（深链进来时是卡包）。开场还在 → 等 C 款播完才淡掉。
 * splashExitHome 给的 exit.reveal＝开场播完才露出首页 → 后叠两张依序滑上来（Task 12d；减少动态、已经先进首页时给 false；深链进卡包不播）。
 */
function enterApp(root, store, s) {
  window.scrollTo(0, 0); // 键盘曾让页面滚动过：首页从顶端开始
  splashExitHome((exit = {}) => {
    mountShell(root, store, s);
    if (exit.reveal && initialTab(location.search) === 'home') playStackIn(root.querySelector('#screen-home .home-card-wrap'));
    const title = root.querySelector('.screen:not([hidden]) .large-title');
    if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
  }, {
    onError: (err) => { console.error(err); renderDbError(root, err); }, // 不要留白屏：显示「重新整理」
  });
}

/** 注册 Service Worker；本机网址默认不注册（方便开发），加 ?sw=1 才注册。失败只 warn，不影响 App。 */
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (isDevHost() && new URLSearchParams(location.search).get('sw') !== '1') return;
  try {
    const sw = navigator.serviceWorker;
    let lastController = sw.controller; // 首次安装的 claim（之前没有 controller）不重载
    let reloaded = false;
    sw.addEventListener('controllerchange', () => {
      const hadController = lastController !== null;
      lastController = sw.controller;
      if (!hadController || reloaded) return;
      reloaded = true;
      location.reload();
    });

    // 已有 toast（例如「删掉了 午餐 RM 18.50 · 撤销」）时不抢掉它，等它消失后再显示。
    // 更新 toast 之后被别的 toast 取代是故意的：设置页「版本」行是常驻入口。onUpdateAvailable 只会通知一次，所以最多排队一次。
    onUpdateAvailable(() => whenToastIdle(() => showToast('有新版本', {
      actionLabel: '更新', duration: Infinity, onAction: applyUpdate,
    })));

    const reg = await sw.register('sw.js', { scope: './' });
    const watch = (w) => w.addEventListener('statechange', () => {
      if (w.state === 'installed' && sw.controller) markUpdateAvailable(reg, w);
    });
    if (reg.waiting && sw.controller) markUpdateAvailable(reg, reg.waiting);
    if (reg.installing) watch(reg.installing);
    reg.addEventListener('updatefound', () => { if (reg.installing) watch(reg.installing); });
  } catch (err) {
    console.warn('Service Worker 注册失败:', err);
  }
}

async function boot() {
  installTapRelay(); // 动画中点到画面：先结束动画，切换深浅色时再补送给手指下的按钮（设计 §6、§12 第 14 项）
  const root = document.getElementById('app');
  // 开场：等 C 款播完；浮层打开、阻挡画面就先退；4 秒还没好就先进首页的样子。开始退的那一刻状态栏换回来
  startSplash({ onDepthChange, onEnd: () => endSplashBar(), onSlow: () => renderHomeWait(root) });
  document.body.prepend(h('div', { class: 'sky', 'aria-hidden': 'true' }));
  initAnnouncer(); // 读屏朗读区：先放好，之后才念得出来
  window.addEventListener('jizhang:db-versionchange', showDbClosedNotice);
  // iOS Safari 要元素（或它的上层）有 touch 监听，按下时 :active 才会成立；‹ ›、眼睛、「记一笔」的按下缩放靠 :active（Task 19，样品 v3 第 619–620 行同做法）。
  // 出处：Apple《Safari Web Content Guide › Customizing Style Sheets › Highlighting Elements》（旧版存档文件，现在的 iOS 是否仍然如此，Task 23 真机确认）
  // https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/AdjustingtheTextSize/AdjustingtheTextSize.html
  // 空的 passive 监听：什么都不做、不挡捲动
  document.addEventListener('touchstart', () => {}, { passive: true });
  try {
    // 开发用：只在本机网址上，?simulateDbError=1 模拟开库失败
    if (isDevHost() && new URLSearchParams(location.search).has('simulateDbError')) {
      throw new Error('（模拟）IndexedDB 已停用');
    }
    applyAppearance(readAppearance()); // 外观（第 6 件）：index.html 的内嵌 script 第一帧已经套过；那段没跑成的话这里补上（不播动效）
    // 开库超过 1 秒（例如别的分页占着、正在升级）→ 显示「正在读取…」，不让画面一直空白
    const db = await whenSlow(openDatabase(), 1000, () => renderLoading(root, SPLASH_WAIT_TEXT));
    const store = createStore({ db });
    await store.init();
    // 别的分页换账号清除了账本：这个分页的画面与快取都旧了 → 阻挡画面、请重新整理（审核 M-2）
    store.onLedgerChanged(showLedgerChangedNotice);
    onLedgerResetElsewhere(showLedgerChangedNotice);
    // 别的分页拉回了别台设备的改动：这个分页的快取重新从资料库读（不然要刷新才看得到）
    store.onLocalWrite(announcePulled); // 这个分页自己记账：其他分页也重新载入（游标会被这边推过去，复审 S5）
    onPulledElsewhere(() => { store.reloadFromDb().catch((e) => console.warn(`[sync] 重新载入失败：${e && e.name ? e.name : '未知'}`)); });
    if (isDevHost()) window.__store = store;
    const session = await loadSession(store);
    if (bootTarget(session) === 'login') {
      mountLogin(root, {
        store,
        fetchFn,
        // 登录成功：焦点移到首页大标题（读屏从这里开始念）
        onSignedIn: (s) => enterApp(root, store, s),
      });
    } else {
      // 等开场播完才淡掉（首页先画在底下，后叠两张滑上来）。这条照旧不移焦点
      await splashExitHome((exit = {}) => {
        mountShell(root, store, session);
        if (exit.reveal && initialTab(location.search) === 'home') playStackIn(root.querySelector('#screen-home .home-card-wrap'));
      }, {
        onError: (err) => { console.warn('boot failed:', err); renderDbError(root, err); },
      });
    }
  } catch (err) {
    console.warn('boot failed:', err);
    renderDbError(root, err);
  }
}

boot().then(() => registerServiceWorker());
