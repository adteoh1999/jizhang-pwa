// 画面清单（每次从程式重新产生，裁定 18、22②）＋每个画面怎么打开（情境）。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { UID } from './env.mjs';

// ---------- 画面清单：grep js/ 里 open／mount／render／show 开头的函数、role dialog、overlay ----------
export function inventory(repo) {
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith('.js')) files.push(p); } };
  walk(join(repo, 'js'));
  const items = [];
  for (const p of files.sort()) {
    const rel = relative(repo, p);
    const lines = readFileSync(p, 'utf8').split('\n');
    let fn = '(档案开头)';
    lines.forEach((line, i) => {
      // 「所在函数」只认顶层函数（行首的 function／export function／async function），函数里面的小函数不算
      const m = line.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)\s*\(/);
      if (m) fn = m[1];
      const f = line.match(/function\s+((?:open|mount|render|show)[A-Z][A-Za-z0-9_]*)\s*\(/);
      if (f) items.push({ key: `${rel}#${f[1]}`, kind: '函数', line: i + 1 });
      if (/role:\s*'(alert)?dialog'/.test(line)) items.push({ key: `${rel}#${fn}（dialog）`, kind: 'dialog', line: i + 1 });
      if (/class:\s*[`']overlay[ `]/.test(line)) items.push({ key: `${rel}#${fn}（overlay）`, kind: 'overlay', line: i + 1 });
    });
  }
  const seen = new Set();
  return items.filter((x) => (seen.has(x.key) ? false : (seen.add(x.key), true)));
}

// 不是画面、或是某个画面的一部分（量那个画面时一起量到）：写清楚原因
export const NOT_SCREEN = {
  'js/db.js#openDatabase': '开资料库，不是画面',
  'js/ui/keywords-page.js#showError': '关键词编辑的错误状态：在 keyword-editor-error 量',
  'js/ui/keywords-page.js#showNotice': '关键词编辑的提示文字（纯文字，没有框）：在 keyword-editor 一起量',
  'js/ui/keywords-page.js#renderGrid': '关键词编辑的分类格：在 keyword-editor 量',
  'js/ui/keywords-page.js#renderList': '关键词页的清单：在 keywords 量',
  'js/ui/invites-page.js#showStatus': '邀请码页的状态文字：在 invites 量（载入完会藏起来）',
  'js/ui/invites-page.js#renderList': '邀请码页的清单：在 invites 量',
  'js/ui/invites-page.js#renderInfo': '邀请码明细的资料列：在 invite-detail 量',
  'js/ui/invites-page.js#openNewInvite': '只是转去 openNewInviteSheet：在 invite-new 量',
  'js/ui/categories-page.js#showNameError': '分类编辑的错误状态：在 category-editor-error 量',
  'js/ui/categories-page.js#renderIcons': '分类编辑的图示格：在 category-editor 量',
  'js/ui/categories-page.js#renderList': '分类页的清单：在 categories 量',
  'js/ui/home.js#openRowTo': '首页左滑露出删除：在 home 的 revealed 状态量',
  'js/ui/entry-sheet.js#renderGrid': '记一笔的分类格：在 entry-new 量',
  'js/ui/entry-sheet.js#showError': '记一笔的错误状态（.has-error）：在 entry-new 的 error 状态量',
  'js/ui/pay-sheet.js#openPick': '小面板「自动记账」里的分类格：在 pay 的 pick 状态量',
  'js/ui/pay-sheet.js#openFill': '小面板「自动记账」里打实际金额那格：在 pay-fuel 的 fill、over 状态量',
  'js/ui/card-sheet.js#showError': '卡片面板的错误状态（.has-error）：在 card-new 的 error 状态量',
  'js/ui/settings.js#renderSync': '设置页同步列：在 me 量',
  'js/ui/cards-page.js#openCardArgs': '纯函数（组参数），不是画面',
  'js/ui/wallet.js#openUp': '钱包打开的动作，不是画面：打开的样子在 cards 量',
  'js/ui/ring.js#mountRing': '圆环：在 home、stats 量',
  'js/ui/pocket-sheets.js#openForm': '新增、加入共用的小表单：在 pocket-new 量',
  'js/ui/pocket-sheets.js#openPocketJoin': '跟 pocket-new 同一个小表单，只是两格',
  'js/ui/pocket-sheets.js#openPocketRename': '改我在这里的名字：跟 pocket-new 同一个小表单，只有一格',
  'js/ui/month-switch.js#mountMonthSwitch': '月份切换：在 home、stats 量',
  'js/ui/day-strip.js#mountDayStrip': '选哪一天那排：在 home 量',
  'js/app.js#showLedgerChangedNotice': '跟 showDbClosedNotice 同一个阻挡画面（showBlockingNotice），只是字不同：在 blocking 量',
  'js/app.js#showBlockingNotice': '阻挡画面本体：在 blocking 量',
  'js/app.js#showBlockingNotice（dialog）': '阻挡画面本体：在 blocking 量',
  'js/app.js#showBlockingNotice（overlay）': '阻挡画面本体：在 blocking 量',
  'js/ui/fatal.js#renderFatal': 'renderDbError 用它：在 fatal 量',
  'js/ui/fatal.js#renderHomeWait': '开场等到 4 秒时「首页的样子」：柠檬卡、后叠两张跟首页同一个元件、同一份样式，里面只有一行字：在 home 量',
  'js/ui/sheet.js#openSheet（dialog）': '面板本体：在 entry-new 等面板画面量',
  'js/ui/sheet.js#openSheet（overlay）': '面板遮罩：在 entry-new 等面板画面量',
  // 第二批 Task 7：renderDevice 是 openRemindPage 里画「这台手机」那区的小函数（换状态时重建那一组列），不是另外的画面
  'js/ui/remind-page.js#renderDevice': '卡包到期提醒页「这台手机」那区：在 remind 量',
  // 第二批 Task 14 修正 1：showToastLater 只是排队（等浮层、等现在的提示条收起）后转去 showToast，画的是同一个提示条元件
  'js/ui/toast.js#showToastLater': '只是排队后转去 showToast（同一个提示条）：在 toast-plain、toast-update、pay-toast 量',
};

// ---------- 情境 ----------
// origin：data（有假资料）、empty（登录了、没资料）、login（没登录）。browserTab：iOS Safari 分页（不是主屏幕 App）。
// open(S)：打开画面；states：另外要量的状态（选中、错误…）；press／focus：要不要量按住、焦点框（预设要）。
const tab = (id) => async (S) => { await S.click(`#tab-${id}`); };
const openPocketTab = async (S) => { await S.click('#tab-cards'); await S.click('.pk-seg .segment', 'Pocket', 1200); };
const openPocketOf = (name) => async (S) => { await openPocketTab(S); if (!await S.run(`document.querySelector('.pk-root .pk-stack > .is-front').textContent.includes('${name}')`)) await S.click('.pk-root .pk-stack > .is-strip .pkc-hit', undefined, 900); await S.click('.pk-root .pk-stack > .is-front .pkc-hit', undefined, 1200); }; // App 会记住上次选的，不在前面才换
const openPocketDetail = openPocketOf('示例旅行');
const pocketMenu = (label) => async (S) => { await openPocketDetail(S); await S.click('.pk-more-btn', undefined, 900); await S.click('.action-sheet .sheet-button', label, 2000); };
const openPocketNext = async (S) => { await openPocketDetail(S); await S.click('.pk-invite .info-action', '开始新的一期', 1200); };
const aiSay = (text) => async (S) => { await S.run(`(() => { const i = document.querySelector('.aip-input'); i.value = '${text}'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`); await S.click('.aip-go', undefined, 3800); }; // 圆扣笑完、停下来才量
const sheetRight = async (S) => { await S.click('.modal-sheet .modal-sheet-bar button:last-of-type'); };
const settingsRow = (label) => async (S) => { await S.click('#tab-settings'); await S.click('#screen-settings .inset-row', label, 900); };
const meRow = (label) => async (S) => { await S.click('#tab-me'); await S.click('#screen-me .inset-row', label, 900); };
const dlg = (expr) => async (S) => { await S.run(`(() => { ${expr}; return 1; })()`); await S.sleep(900); };
// 等到 expr（页面里的式子）成立；每 200ms 看一次，过了 ms 还不成立就丢错（这个情境记成「量失败」），错误讯息附上 why（页面里的式子，说明当下画的是什么）
const waitUntil = async (S, expr, ms, what, why) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await S.run(`!!(${expr})`)) return;
    await S.sleep(200);
  }
  throw new Error(`等不到${what}（${ms / 1000} 秒）：${await S.run(why)}`);
};
// 第二批 Task 7：卡包到期提醒页的「这台手机」区要画「通知已开」（一列状态＋测试、关掉两颗按钮＋两句小字，这页元件最多的状态），
// 要有：权限 granted、serviceWorker 注册、本机订阅。无头 Chrome 都没有 → 打开前在页面里换成假的（只在这一页、只在本机，不连网；订阅网址是假的）。
// 假后端 push-sub status 回 device 'mine'（env.mjs），三样齐了 remindView 才会给 'on'
// 换掉 navigator.serviceWorker、Notification.permission 后不还原：每个情境都会先 b.goto 重新开页（app.mjs:109），假环境带不到下一个情境
const REMIND_PUSH_STUB = `(() => {
  const sub = { endpoint: 'https://web.push.apple.com/QFAKE-radius-audit', unsubscribe: () => Promise.resolve(true) };
  const reg = { active: {}, pushManager: { getSubscription: () => Promise.resolve(sub), subscribe: () => Promise.resolve(sub) } };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, get: () => ({ ready: Promise.resolve(reg), getRegistration: () => Promise.resolve(reg) }) });
  Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'granted' });
  return 1;
})()`;
const openRemind = (label, before = null, page = null) => async (S) => {
  await S.run(REMIND_PUSH_STUB);
  if (before) { await before(S); await S.click(`${page} .inset-row`, label, 900); } else await settingsRow(label)(S);
  await waitUntil(S, `document.querySelector('.nav-page .remind-body [data-act="test"]') && document.querySelector('.nav-page .remind-body [data-act="off"]')`, 8000,
    '「通知已开」（测试、关掉两颗按钮）', `[...document.querySelectorAll('.nav-page .remind-body .inset-group')].map((g) => g.textContent.trim()).join('／') || '没有打开这一页'`);
};

// 自动记账、一键设定（v5.6）：母版链接还没有、服务器的状态要换好几种，所以直接在页面里开同一个函数，后端用假的（不连网）
const AUTO_DAY = { state: 'on', paused: null, tested_at: '2026-12-10T00:00:00Z', seen_at: '2026-12-18T11:00:00Z', ai_ok: {}, today: { received: 12, recorded: 6, asked: 2, unsupported: 3, unnotified: 1 } };
// 机器人刚进来会先笑约两秒：等它笑完才量，不然这次拍到笑、下次拍到眨眼
const calm = async (S) => { await waitUntil(S, "!document.querySelector('.ap-bot[data-mood], .su-done .bot[data-mood]')", 8000, '机器人笑完', "document.querySelector('.bot[data-mood]')?.dataset.mood"); await S.sleep(500); };
const autoRow = async (S) => { await settingsRow('自动记账')(S); await calm(S); };
const openIn = (file, fn, st, opts) => `(async () => {
  const { ${fn} } = await import('/js/ui/${file}.js');
  const reply = (p) => (p.topic ? { channel: 'app', device: 'mine', subs: 1, topic: p.topic } : p.action === 'create' ? { key: 'jza_' + 'k'.repeat(32) } : ${JSON.stringify(st)});
  const fetchFn = async (url, init) => { const body = reply(JSON.parse(init.body)); return { status: 200, json: async () => body }; };
  ${fn}(window.__store, await window.__store.getMeta('session'), { fetchFn, link: 'https://example.com/', openAi: () => {}, ${opts} });
  return 1; })()`;
const openAuto = (st) => async (S) => { await S.click('#tab-settings'); await S.run(openIn('auto-page', 'openAutoPage', st, '')); await waitUntil(S, "document.querySelector('.auto-page .ap-big')", 8000, '自动记账页', "document.querySelector('.auto-page')?.textContent || '没有打开'"); await calm(S); };
/** step：1、2、3 停在那一步；0 连上了。 */
const openSetup = (step) => async (S) => {
  await S.click('#tab-settings');
  await S.run(`window.__store.getMeta('session').then((s) => window.__store.setMeta('autoSetup', ${step ? `{ userId: s.user_id, step: ${step}, tapped: false, copied: ${step > 1}, seenAt: null, old: false }` : 'null'})).then(() => 1)`);
  await S.run(openIn('setup-page', 'openSetupPage', step ? { state: step > 1 ? 'setup' : 'off', tested_at: null, seen_at: null } : AUTO_DAY, 'owner: false'));
  await waitUntil(S, "document.querySelector('.su-steps:not([hidden]), .su-done:not([hidden])')", 8000, '一键设定', "document.querySelector('.su-page')?.textContent || '没有打开'");
  await S.sleep(900);
  if (!step) await calm(S);
};

// 付款通知（v5.1）：问句只在这几个画面里有（页面里换掉 auto-ask 那一个请求；其他画面照 env.mjs 回空的，首页不会多一条）
const PAY_ASK = 'aaaaaaaa-0000-4000-9100-000000000001';
const PAY_STUB = `(() => {
  const real = window.fetch;
  const ask = (id, kind, amount_minor, note) => ({ id, ask: 'add', src: 'tng', reason: 'big', kind, amount_minor, category_id: 'food', occurred_on: '2026-12-18', note, created_at: '2026-12-18T12:00:00.000001+00:00', similar: null });
  const asks = [ask('${PAY_ASK}', 'expense', 120000, 'KEDAI CONTOH TIGA'), ask('aaaaaaaa-0000-4000-9100-000000000002', 'income', 5000, '示例朋友')];
  window.fetch = async (u, o) => (String(u).endsWith('/auto-ask') ? new Response(JSON.stringify({ asks }), { status: 200 }) : real(u, o));
  // 首页那条的小圆扣：3 轮马上播完、安静的那一下不来，量的是静止的样子（js/ui/pay-bar.js 的 LIVELY、REST）
  const later = window.setTimeout;
  window.setTimeout = (f, ms, ...a) => later(f, !String(f).includes('beat = 0') ? ms : ms === 15000 ? 0 : ms === 11300 ? 1e9 : ms, ...a); // 只认它的计时器：连线逾时也是 15 秒
  return 1;
})()`;
const PAY_FUEL_ID = 'aaaaaaaa-0000-4000-9100-000000000003';
const putFuel = (id, day = '2026-12-18') => `(() => { const at = new Date().toISOString(); return window.__store.applyRemote('transactions', [{ id: '${id}', kind: 'expense', amount_minor: 20000, category_id: window.__store.categories('expense')[0].id, occurred_on: '${day}', note: 'SHELL CONTOH · 示例卡', created_at: at, updated_at: at, deleted: false, source: 'bot', via: 'applepay' }], { owner: '${UID}' }).then(() => 1); })()`;
// 拍单据、传截图（v6.2）：图是画出来的，答案是假的（页面里换掉 ai-photo 那一个请求）
const PHOTO_STUB = `(() => {
  const real = window.fetch;
  window.fetch = async (u, o) => (String(u).endsWith('/ai-photo') ? new Response(JSON.stringify(window.__photo), { status: 200 }) : real(u, o));
  return window.__store.setMeta('ai_photo_ok', null).then(() => 1);
})()`;
const PHOTO_OK = { r: 'ok', state: 'paid', kind: 'expense', amount_minor: 4730, label: 'JUMLAH', clear: true, merchant: '示例杂货', fuel: false, category_id: 'food', date: '' };
const givePhoto = (answer) => async (S) => {
  await S.run(`(async () => {
    window.__photo = ${JSON.stringify(answer)}; window.__photo.amount_minor += 100 * window.__store.transactions().length; // 每次不同：一样的会说「记过了」
    const c = document.createElement('canvas'); c.width = 600; c.height = 800; const p = c.getContext('2d'); p.fillStyle = '#7FA08C'; p.fillRect(0, 0, 600, 800);
    const t = new DataTransfer(); t.items.add(new File([await new Promise((r) => c.toBlob(r, 'image/jpeg'))], 'a.jpg', { type: 'image/jpeg' }));
    const i = document.querySelector('.aip-bar input[type=file]'); i.files = t.files; i.dispatchEvent(new Event('change', { bubbles: true })); return 1;
  })()`);
  await S.sleep(3800); // 圆扣笑完、停下来才量
};
const openPay = (hash) => async (S) => { await S.run(PAY_STUB); await S.run(`(() => { location.hash = ${hash}; return 1; })()`); await S.sleep(1800); };

export const SCENARIOS = [
  { id: 'home', covers: ['js/app.js#mountShell', 'js/ui/home.js#mountHome', 'js/ui/tabbar.js#mountTabBar'], open: async () => {},
    states: [
      { id: 'revealed', keepScroll: true, apply: async (S) => { await S.run(`(() => { document.querySelector('.home-row-delete').focus(); return 1; })()`); await S.sleep(700); } },
      // 「显示更多」要一个月超过 200 笔才出现（home.js:30 PAGE）；直接把按钮显示出来量外观
      { id: 'more', apply: async (S) => { await S.run(`(() => { const m = document.querySelector('.home-more'); if (!m) throw new Error('找不到 .home-more'); m.hidden = false; m.scrollIntoView({ block: 'center' }); return 1; })()`); } },
    ] },
  { id: 'stats', covers: ['js/ui/stats-view.js#mountStats', 'js/ui/spend-chart.js#mountSpendChart'], open: tab('stats'),
    states: [
      { id: 'income', apply: async (S) => { await S.click('#screen-stats .segment', '收入'); } },
      { id: 'month', apply: async (S) => { await S.click('#screen-stats .segment', '每月', 1200); } },
    ] },
  { id: 'cards', covers: ['js/ui/cards-page.js#mountCards', 'js/ui/wallet.js#mountWallet'], open: async (S) => { await S.click('#tab-cards', undefined, 2200); },
    states: [ // 钱包打开的样子；抽出一张；合上
      { id: 'out', apply: async (S) => { await S.click('.bkc.is-face .bkc-hit', undefined, 1500); } },
      { id: 'shut', apply: async (S) => { await S.click('.wallet-tap', undefined, 1500); await S.click('.wallet-tap', undefined, 1500); } },
    ] },
  { id: 'pocket', covers: ['js/ui/pocket-page.js#mountPocketPage'], open: openPocketTab,
    states: [
      { id: 'empty', apply: async (S) => { await S.run("(async () => { const s = window.__store; await s.savePockets({ list: [] }, { owner: await s.getMeta('owner_user_id') }); return 1; })()"); await S.sleep(400); } },
    ] },
  { id: 'pocket-new', covers: ['js/ui/pocket-sheets.js#openPocketCreate'],
    open: async (S) => { await openPocketTab(S); await S.click('.pk-add', undefined, 700); await S.click('.action-sheet .sheet-button', '建一个', 1000); },
    states: [
      { id: 'error', apply: sheetRight },
      { id: 'custom', apply: async (S) => { await S.click('.pk-form .segment', '自定义'); } },
    ] },
  // Pocket 里面、「···」选单里的邀请和成员（假后端 pocket 的 rows、invite 在 env.mjs）
  { id: 'pocket-detail', covers: ['js/ui/pocket-detail.js#openPocketDetail', 'js/ui/pocket-detail.js#openPocketDetail（dialog）'], open: openPocketDetail, ready: '.pk-page .pkl',
    states: [{ id: 'menu', apply: async (S) => { await S.click('.pk-more-btn', undefined, 900); } }] },
  { id: 'pocket-set', covers: ['js/ui/pocket-sheets.js#openPocketEdit'], open: pocketMenu('Pocket 设置'), ready: '.pk-dates' },
  { id: 'pocket-next', covers: ['js/ui/pocket-sheets.js#openPocketNext'], open: openPocketNext, ready: '.pk-dates',
    states: [{ id: 'error', apply: async (S) => { await S.run("(() => { const e = document.querySelector('.pk-dates input'); e.value = '2026-12-12'; e.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()"); await sheetRight(S); } }] },
  { id: 'pocket-invite', covers: ['js/ui/pocket-sheets.js#openPocketInvite'], open: pocketMenu('邀请朋友'), ready: '.pk-invite-sheet' },
  { id: 'pocket-members', covers: ['js/ui/pocket-sheets.js#openPocketMembers'], open: pocketMenu('成员'), ready: '.pk-member' },
  // 分摊（v6.1）：两个人的拉杆；8 个人（别人之间的那张白卡、自己填、平分）；不是建的人只能看（直接在页面里开同一个函数）
  { id: 'pocket-split', covers: ['js/ui/pocket-split-sheet.js#openPocketSplit'], open: async (S) => { await openPocketDetail(S); await S.click('.pk-split', undefined, 1200); }, ready: '.pks-slide' },
  { id: 'pocket-crowd', covers: [], open: openPocketOf('示例聚餐'), ready: '.pk-between' },
  { id: 'pocket-split-many', covers: [], open: async (S) => { await openPocketOf('示例聚餐')(S); await S.click('.pk-split', undefined, 1200); }, ready: '.pks-step button',
    states: [{ id: 'even', apply: async (S) => { await S.click('.pks .segment', '平分'); } }] },
  { id: 'pocket-split-look', covers: [], open: async (S) => { await openPocketTab(S); await S.run(`(async () => {
    const { openPocketSplit } = await import('/js/ui/pocket-split-sheet.js');
    const { rulesOf } = await import('/js/pocket-period.js');
    const p = window.__store.pockets().find((x) => x.name === '示例旅行');
    openPocketSplit({ p: { ...p, owner: false, members: p.members.map((m) => ({ ...m, me: !m.owner })) }, rules: rulesOf(p), key: '2026-12-10', cur: '2026-12-10', today: '2026-12-18', mine: [], hidden: false });
    return 1; })()`); await S.sleep(1000); }, ready: '.pks-two' },
  { id: 'settings', covers: ['js/ui/settings.js#mountSettings'], open: tab('settings') },
  { id: 'me', covers: [], open: tab('me') },
  // 裁头像那页（v5.3）：照片用画布自己画一张；「没传上去」那行字也量
  { id: 'avatar-crop', covers: ['js/ui/avatar-crop.js#openAvatarCrop', 'js/ui/avatar-crop.js#openAvatarCrop（dialog）'], ready: '.crop-ok',
    open: async (S) => { await S.click('#tab-me'); await dlg(`import('./js/ui/avatar-crop.js').then((m) => { const c = document.createElement('canvas'); c.width = 900; c.height = 1200; const p = c.getContext('2d'); p.fillStyle = '#7FA08C'; p.fillRect(0, 0, 900, 1200); m.openAvatarCrop(c, { send: async () => ({ ok: false }), onDone() {} }); })`)(S); },
    states: [{ id: 'error', apply: async (S) => { await S.click('.crop-ok', undefined, 900); } }] },
  { id: 'entry-new', covers: ['js/ui/entry-sheet.js#openEntrySheet', 'js/ui/sheet.js#openSheet'], open: async (S) => { await S.click('.home-add', undefined, 1000); },
    states: [
      { id: 'cat-picked', apply: async (S) => { await S.click('.modal-sheet .cat-tile:not(.cat-tile-add)'); } },
      { id: 'income', apply: async (S) => { await S.click('.modal-sheet .segment', '收入'); } },
      { id: 'error', apply: async (S) => { await S.click('.modal-sheet .modal-sheet-bar button:last-of-type'); } },
    ] },
  { id: 'entry-edit', covers: [], open: async (S) => { await S.click('.home-row-content', undefined, 1000); } },
  { id: 'card-new', covers: ['js/ui/card-sheet.js#openCardSheet'], open: async (S) => { await S.click('#tab-cards'); await S.click('.cards-add', undefined, 1000); },
    states: [
      { id: 'type-picked', apply: async (S) => { await S.click('.modal-sheet .card-type-option', '房贷', 1000); } }, // 先只有 6 个类型，选了才长高；Credit、Debit 会跳「选银行」，在 bank-pick 量
      { id: 'switch-on', apply: async (S) => { await S.click('.modal-sheet .card-record-switch'); } },
      { id: 'error', apply: async (S) => { await S.run(`(() => { for (const [k, v] of [['.card-name-input', '房贷'], ['.card-amount', '1..2']]) { const i = document.querySelector('.modal-sheet ' + k); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); } return 1; })()`); await S.click('.modal-sheet .modal-sheet-bar button:last-of-type'); } },
    ] },
  { id: 'bank-pick', covers: ['js/ui/bank-pick.js#openBankPicker'], open: async (S) => { await S.click('#tab-cards'); await S.click('.cards-add', undefined, 1000); await S.click('.modal-sheet .card-type-option', 'Credit', 1400); }, ready: '.bank-cell',
    states: [
      { id: 'none', apply: async (S) => { await S.run(`(() => { const i = document.querySelector('.bank-search input'); i.value = 'Bank XYZ'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`); } },
      { id: 'own', apply: async (S) => { await S.click('.bank-own', undefined, 1000); } },
      { id: 'picked', apply: async (S) => { await S.click('.card-from-list', undefined, 1200); await S.click('.bank-cell', undefined, 1000); } },
    ] },
  { id: 'card-edit', covers: [], open: async (S) => { await S.click('#tab-cards', undefined, 2200); await S.click('.bkc.is-face .bkc-hit', undefined, 1500); await S.click('.bkc.is-out .bkc-hit', undefined, 1000); } },
  { id: 'card-delete', covers: [], open: async (S) => { await S.click('#tab-cards', undefined, 2200); await S.click('.bkc.is-face .bkc-hit', undefined, 1500); await S.click('.bkc.is-out .bkc-hit', undefined, 1000); await S.click('.modal-sheet .card-delete', undefined, 900); } },
  { id: 'categories', covers: ['js/ui/categories-page.js#openCategoriesPage', 'js/ui/categories-page.js#openCategoriesPage（dialog）'], open: settingsRow('管理分类') },
  { id: 'category-editor', covers: ['js/ui/categories-page.js#openCategoryEditor'], open: async (S) => { await settingsRow('管理分类')(S); await S.click('.nav-page .cat-row:not(.cat-row-add) .cat-row-main', undefined, 1000); },
    states: [
      { id: 'icon-picked', apply: async (S) => { await S.click('.modal-sheet .icon-grid .cat-tile[aria-pressed="false"]'); } },
      { id: 'error', apply: async (S) => { await S.run(`(() => { const i = document.querySelector('.modal-sheet .cat-name-input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`); await S.click('.modal-sheet .modal-sheet-bar button:last-of-type'); } },
    ] },
  { id: 'category-delete', covers: ['js/ui/dialogs.js#actionSheet（dialog）'], open: async (S) => { await settingsRow('管理分类')(S); await S.click('.nav-page .cat-row:not(.cat-row-add) .cat-row-main', undefined, 1000); await S.click('.modal-sheet .entry-delete', undefined, 900); } },
  { id: 'keywords', covers: ['js/ui/keywords-page.js#openKeywordsPage', 'js/ui/keywords-page.js#openKeywordsPage（dialog）'], open: settingsRow('关键词') },
  { id: 'keyword-editor', covers: ['js/ui/keywords-page.js#openKeywordEditor'], open: async (S) => { await settingsRow('关键词')(S); await S.click('.nav-page .kw-list .cat-row-main', undefined, 1000); },
    states: [
      { id: 'error', apply: async (S) => { await S.run(`(() => { const i = document.querySelector('.modal-sheet .kw-input'); i.value = 'tng'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`); await S.click('.modal-sheet .modal-sheet-bar button:last-of-type'); } },
    ] },
  { id: 'invites', covers: ['js/ui/invites-page.js#openInvitesPage', 'js/ui/invites-page.js#openInvitesPage（dialog）'], open: meRow('邀请朋友') },
  { id: 'invite-new', covers: ['js/ui/invites-page.js#openNewInviteSheet'], open: async (S) => { await meRow('邀请朋友')(S); await S.click('.nav-page .cat-row-add .cat-row-main', undefined, 1000); } },
  { id: 'invite-result', covers: ['js/ui/invites-page.js#openResultSheet'], open: async (S) => { await meRow('邀请朋友')(S); await S.click('.nav-page .cat-row-add .cat-row-main', undefined, 1000); await S.click('.modal-sheet .modal-sheet-bar button:last-of-type', undefined, 1500); } },
  { id: 'invite-detail', covers: ['js/ui/invites-page.js#openInviteDetail', 'js/ui/invites-page.js#openInviteDetail（dialog）'], open: async (S) => { await meRow('邀请朋友')(S); await S.click('.nav-page .invite-row', undefined, 1200); } },
  // 自动记账、一键设定（v5.6）。从设置进去是「开着」；其他样子见 openAuto
  { id: 'auto', covers: ['js/ui/auto-page.js#openAutoPage'], open: autoRow },
  { id: 'auto-off', covers: [], open: openAuto({ state: 'off' }) },
  { id: 'auto-missed', covers: [], open: async (S) => { await openAuto({ ...AUTO_DAY, keep: false })(S); await S.click('.auto-page .inset-row', '没记到？', 900); } },
  { id: 'auto-old-phone', covers: [], open: async (S) => { await openAuto({ state: 'off' })(S); await S.click('.auto-page .inset-row', '手机不到 iOS 27', 900); } },
  { id: 'setup', covers: ['js/ui/setup-page.js#openSetupPage', 'js/ui/setup-page.js#subPage（dialog）'], open: openSetup(1) },
  { id: 'setup-2', covers: [], open: openSetup(2) },
  { id: 'setup-3', covers: [], open: openSetup(3) },
  { id: 'setup-done', covers: [], open: openSetup(0) },
  { id: 'setup-help', covers: ['js/ui/setup-page.js#openSetupHelp'], open: async (S) => { await openSetup(1)(S); await S.click('.su-page button', '弄不好？', 900); } },
  // 第二批 Task 7：卡包到期提醒子页（有登录就有，从设置页「提醒」区打开）。先装 REMIND_PUSH_STUB（上面），假后端 push-sub status 回
  // 「存着『这个 App』、这台已开（mine）、1 台」→「这台手机」画「通知已开」三列＋两句小字。
  // 量之前等页面读完：「这台手机」区出现测试、关掉两颗按钮（不量到「正在读取…」）；8 秒等不到就让这个情境失败，印出那区当下的字
  { id: 'remind', covers: ['js/ui/remind-page.js#openRemindPage', 'js/ui/remind-page.js#openRemindPage（dialog）'],
    open: openRemind('卡包到期提醒') },
  { id: 'pay-notify', covers: [], open: openRemind('付款通知', autoRow, '.auto-page') }, // 同一页，换了字、多一句说明；从自动记账那页进
  { id: 'info-privacy', covers: ['js/ui/info-page.js#openInfoPage', 'js/ui/info-page.js#openInfoPage（dialog）'], open: settingsRow('隐私说明') },
  { id: 'appearance', covers: ['js/ui/appearance-page.js#openAppearancePage', 'js/ui/appearance-page.js#openAppearancePage（dialog）'], open: settingsRow('外观'),
    states: [
      { id: 'pick-light', apply: async (S) => { await S.click('.nav-page .appearance-option', '浅色', 1400); } },
      { id: 'pick-dark', apply: async (S) => { await S.click('.nav-page .appearance-option', '深色', 1400); } },
    ] },
  { id: 'dialog-signout', covers: [], open: meRow('登出') },
  { id: 'dialog-delete-account', covers: [], open: meRow('删除账号和全部数据') },
  { id: 'dialog-message', covers: ['js/ui/dialogs.js#alertPanel（dialog）', 'js/ui/dialogs.js#present（overlay）'], open: dlg(`import('./js/ui/dialogs.js').then((m) => m.messageDialog({ title: '储存失败', message: '请稍后再试一次。' }))`) },
  { id: 'dialog-busy', covers: ['js/ui/dialogs.js#busyOverlay（dialog）', 'js/ui/dialogs.js#busyOverlay（overlay）'], press: false, open: dlg(`import('./js/ui/dialogs.js').then((m) => { window.__raUnblock = m.busyOverlay('正在建立密钥…'); })`) },
  { id: 'toast-update', covers: [], open: dlg(`import('./js/ui/toast.js').then((m) => m.showToast('有新版本', { actionLabel: '更新', duration: Infinity, onAction: () => {} }))`) },
  { id: 'toast-plain', covers: [], open: dlg(`import('./js/ui/toast.js').then((m) => m.showToast('已导入 3 笔，略过 0 笔', { duration: Infinity }))`) },
  { id: 'blocking', covers: ['js/app.js#showDbClosedNotice'], press: false, open: dlg(`import('./js/app.js').then((m) => m.showDbClosedNotice())`) },
  { id: 'fatal', covers: ['js/ui/fatal.js#renderDbError'], url: '?simulateDbError=1', ready: '.fatal-button', zero: '只有标题、说明和一颗按钮，都直接放在页面底上（没有看得到边的父容器，手机屏幕不算父），没有嵌套的盒子', open: async () => {} },
  { id: 'loading', covers: ['js/ui/fatal.js#renderLoading'], press: false, ready: '.fatal-message', zero: '只有一行字，没有盒子', open: dlg(`import('./js/ui/fatal.js').then((m) => m.renderLoading(document.getElementById('app'), '正在读取…'))`) },
  { id: 'welcome', origin: 'login', ready: '.login-welcome', covers: ['js/ui/login.js#mountLogin'], open: async () => {} },
  { id: 'login-email', origin: 'login', covers: [], ready: '#login-email', zero: '两个输入框、发送按钮都直接放在页面底上（没有看得到边的父容器），没有嵌套的盒子', open: async (S) => { await S.click('.wl-cta .login-primary', undefined, 1200); },
    states: [{ id: 'error', apply: async (S) => { await S.run(`(() => { const i = document.getElementById('login-email'); i.value = 'abc'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`); await S.click('.login-step[data-step="email"] .login-primary', undefined, 1000); } }] },
  // 排在登录的最后：App 会记住做到哪一步，后面再开就不是欢迎页了
  { id: 'login-code', origin: 'login', covers: [], ready: '.login-cells', zero: '六格、按钮都直接放在页面底上（没有看得到边的父容器），没有嵌套的盒子', open: async (S) => { if (await S.run(`!!document.querySelector('.login-cells').getClientRects().length`)) return; await S.click('.wl-cta .login-primary', undefined, 1200); await S.run(`(() => { const i = document.getElementById('login-email'); i.value = 'demo@example.com'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`); await S.click('.login-step[data-step="email"] .login-primary', undefined, 1500); } },
  { id: 'install-hint', origin: 'empty', browserTab: true, covers: [], open: async () => {} },
  { id: 'empty-home', origin: 'empty', covers: [], open: async () => {} },
  { id: 'empty-stats', origin: 'empty', covers: [], open: tab('stats') },
  { id: 'empty-cards', origin: 'empty', covers: [], open: tab('cards') },
  // AI 记账（整页，v6.0）。会真的记几笔，排后面才不影响前面的画面
  { id: 'ai', covers: ['js/ui/ai-sheet.js#openAiSheet'], ready: '.aip-hero-card', open: async (S) => { await S.click('.home-ai', undefined, 2000); },
    states: [
      { id: 'done', apply: aiSay('打油 80，Toll 6.5，Mamak 18') },
      { id: 'pick', apply: async (S) => { await S.click('.aip-row', undefined, 900); } },
      { id: 'toast', apply: dlg(`import('./js/ui/toast.js').then((m) => { window.__raToast = m.showToast('Toll RM 6.50 没有记', { host: document.querySelector('.aip-bar'), actionLabel: '放回去', duration: Infinity, onAction: () => {} }); })`) },
      { id: 'undone', apply: async (S) => { await S.run('window.__raToast?.close(), 1'); await S.click('.aip-undo', undefined, 900); } },
      { id: 'fail', apply: aiSay('你好') },
      { id: 'ask', apply: aiSay('示例店 3.30') },
    ] },
  { id: 'ai-photo', covers: ['js/ui/photo-view.js#openPhotoView', 'js/ui/photo-view.js#openPhotoView（dialog）'], ready: '.aip-pic', open: async (S) => { await S.click('.home-ai', undefined, 2000); await S.run(PHOTO_STUB); },
    states: [
      { id: 'ask', apply: givePhoto(PHOTO_OK) },
      { id: 'done', apply: async (S) => { await S.click('.aip-ask-two button', '可以', 3800); } },
      { id: 'pick', apply: async (S) => { await S.click('button.aip-row', undefined, 900); } },
      { id: 'hold', apply: givePhoto({ ...PHOTO_OK, state: 'unpaid', amount_minor: 13245 }) },
      { id: 'fail', apply: givePhoto({ r: 'no', why: '不认得的' }) }, // 样子不对的答案 →「这次没看成」＋再试一次
      { id: 'fuel', apply: async (S) => { await S.run(putFuel('aaaaaaaa-0000-4000-9100-000000000004', '2026-12-17')); await givePhoto({ ...PHOTO_OK, merchant: 'SHELL CONTOH', fuel: true })(S); } }, // 油站先扣了 RM 200；放前一天，后面的画面拿到的第一笔才不会变
      { id: 'fixed', apply: async (S) => { await S.click('.aip-ask-two .is-main', undefined, 3800); } },
      { id: 'view', apply: async (S) => { await S.click('.aip-photo', undefined, 1200); } },
    ] },
  // 付款通知（v5.1）：点通知进来的小面板（记好的、要记吗），关掉以后首页那条。会真的删一笔，排后面
  { id: 'pay-ask', covers: ['js/ui/pay-sheet.js#openPayLink'], ready: '.pay-more .pay-rest', open: openPay(`'#ask=${PAY_ASK}'`) },
  { id: 'pay-bar', covers: ['js/ui/pay-bar.js#mountPayBar'], ready: '.pay-bar', open: async (S) => { await openPay(`'#ask=${PAY_ASK}'`)(S); await S.click('.modal-sheet-right', undefined, 1200); } },
  { id: 'pay', covers: ['js/ui/pay-sheet.js#openPaySheet'], ready: 'button.ai-card-head', open: openPay("'#tx=' + (window.__store.transactions().find((t) => t.via === 'tng') || window.__store.transactions()[0]).id"), // 真的一定是自动记的那种（图示上有「自动」）
    states: [
      { id: 'pick', apply: async (S) => { await S.click('.ai-btn', '改分类'); } },
      { id: 'undone', apply: async (S) => { await S.click('.ai-btn', '撤销'); } },
    ] },
  // 油站先扣 RM 200（v5.5）：会多一笔账，排在后面
  { id: 'pay-fuel', covers: [], ready: '.ai-two.is-fuel', open: async (S) => { await S.run(putFuel(PAY_FUEL_ID)); await openPay(`'#tx=${PAY_FUEL_ID}'`)(S); },
    states: [
      { id: 'fill', apply: async (S) => { await S.click('.ai-btn', '填实际金额', 1200); } },
      { id: 'over', apply: async (S) => { await S.run(`(() => { const i = document.querySelector('.pay-amt input'); i.value = '15333'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`); await S.click('.pay-save', undefined, 700); } },
    ] },
  // pay-toast 会改资料（把一张卡标成这期还了，卡包分页的红点跟着消失）：放最后，同一组合里它后面没有别的画面；下个组合会重新放假资料
  { id: 'pay-toast', covers: ['js/ui/toast.js#showToast'], open: async (S) => { await S.click('#tab-cards', undefined, 2200); await S.click('.bkc.is-face .bkc-hit', undefined, 1500); await S.click('.wallet-pay', undefined, 1200); } },
];

// 页面内的找元件、点按小工具（每个页面一载入就有）
export const PAGE_HELPERS = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const txt = (e) => (e.textContent || '').replaceAll(String.fromCharCode(0x200d), '').replace(/\\s+/g, ' ').trim();
  window.__ra = {
    q(sel, text) {
      const list = [...document.querySelectorAll(sel)].filter(vis);
      if (text === undefined || text === null) return list[0] || null;
      return list.find((e) => txt(e) === text) || list.find((e) => txt(e).startsWith(text)) || null;
    },
    click(sel, text) { const e = window.__ra.q(sel, text); if (!e) throw new Error('找不到 ' + sel + (text ? '「' + text + '」' : '')); e.click(); return true; },
  };
})();`;
