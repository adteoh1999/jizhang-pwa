// 间距量测的清单（v5.4）：首页、统计、卡包的卡片、设置和子页、记一笔；第 2 轮加上其他每一页。gaps.mjs 照这里开画面、量。
// 目标照 v5.3 的规则（.superpowers/sdd/2026-12-26-pocket-new/design 的 sizes.json），只用 4、8、12、16、20、24、32：
//   区跟区 32；有内容的卡四边 24；一列一列的卡左右 16；标题到内容、块跟块 16；图示到字 12；名字到小字、小标题到卡 8；页边 卡和钮 16、直接写在页面上的字 20。
// 钮、分段、日子格、图里的格子和柱子里面的留白是「大小」，不在这里。画面 id 是 screens.mjs 的。
// 一条：[名称, 目标, 上（左）, 下（右）, 方向]；写法见 gaps.mjs 的 gap()。{ s, box: true }＝用元件的框（没有底色、看不见的）。
const P = 'page';
const M = '.modal-sheet ';
const N = '.nav-page ';
const TOP = '.nav-page:not([inert]) ';
const nth = (s, at, more = {}) => ({ s, at, ...more });
const line = (s, at = 1) => ({ s, at, peek: true });
const box = (s) => ({ s, box: true });
const ink = (s, at = 0) => ({ s, at, ink: true }); // 只看它里面的字（自己有底色的：钮、要传的那段字）
const text = (s) => ({ s, text: true }); // 字的左边：有些字（「1」「卡」「设」）自己左边就空 1.5–3，照看得见的边量会差，所以量字的框
const BAR = { s: '.nav-page-bar', box: true };
const OUT = '.bkc.is-out'; // 卡包：抽出来的那张（不缩，数字跟设计一样）
const SECOND = '.bkc.is-strip:nth-last-child(2)'; // 摊着的第二张：整张缩成 0.909，里面的数字跟着缩

// 平常很难走到的样子：登录的提示和红字，直接把字放进画面
const SAY = (step, what, say) => `(() => { document.querySelector('[data-step="${step}"] .login-${what}').textContent = '${say}'; return 1; })()`;

// 首页要有的几种列：TNG 自动记的、放在 Pocket 的、收入（都是假的）
const row = (n, time, category_id, amount_minor, note, more = {}) => { const at = `2026-12-18T${time}:00.000Z`; return { id: `00000000-0000-4000-9100-00000000000${n}`, kind: 'expense', amount_minor, category_id, occurred_on: '2026-12-18', note, created_at: at, updated_at: at, deleted: false, via: null, source: 'manual', server_updated_at: '2026-12-18T01:00:00.000001+00:00', pocket_id: null, ...more }; };
export const APP_ROWS = [
  row(1, '11:48', 'auto_tng', 5000, 'KEDAI KOPI MAJU', { via: 'tng', source: 'bot' }),
  row(2, '04:31', 'transport', 3000, '停车', { pocket_id: 'aaaaaaaa-0000-4000-8000-000000000001' }),
  row(3, '01:10', 'salary', 50000, '', { kind: 'income' }),
];
export const APP_CATS = [{ id: 'auto_tng', kind: 'expense', name: 'TNG 自动', icon: 'phone', sort: 90, updated_at: '2026-12-10T00:00:00.000Z', deleted: false, server_updated_at: '2026-12-18T01:00:00.000001+00:00' }];
export const APP_SCENES = [
  { at: '首页', id: 'home', gaps: [
    ['页边：大标题', 20, P, text('.large-title'), 'left'], ['页边：卡', 16, P, '.home-card', 'left'], ['页边：记一笔', 16, P, '.home-add', 'left'], ['页边：「账单」', 20, P, '.home-drawer-title', 'left'],
    ['页边：「共几笔」', 20, P, '.home-drawer-count', 'right'], ['页边：日期小字', 20, P, text('.home-day-header > :first-child'), 'left'],
    ['大标题 → 月份', 24, '.large-title', '.month-switch-title'], ['月份 → 卡', 24, '.month-switch-title', '.home-card'],
    ['卡里：上（本月结余）', 24, '.home-card', '.home-card-label', 'top'], ['卡里：左（本月结余）', 24, '.home-card', '.home-card-label', 'left'],
    ['卡里：右（眼睛）', 24, '.home-card', '.home-eye svg', 'right'], ['卡里：右（圆环）', 24, '.home-card', '.rg-home', 'right'], ['卡里：下（圆环）', 24, '.home-card', '.rg-home', 'bottom'],
    ['本月结余 → 大金额', 8, '.home-card-label', '.home-balance-int'], ['RM → 大金额', 8, '.home-balance-cur', '.home-balance-int', 'x'],
    ['大金额 → 圆环那排', 32, '.home-balance-int', '.rg-home'],
    ['收入 → 支出', 16, '.home-flow-v', nth('.home-flow-v', 1)], ['「收入」→ 金额', 12, '.home-flow-k', '.home-flow-v', 'x'],
    ['底边 → 记一笔', 20, { s: '.home-card-wrap', peek: true }, '.home-add'], ['记一笔 → 圆扣', 12, '.home-add', '.home-ai .bot-skin', 'x'],
    ['记一笔 → 账单（区跟区）', 32, '.home-add', '.home-drawer-title'], ['账单 → 日子那排', 16, '.home-drawer-title', '.day-tile[aria-pressed="true"]'],
    ['日子格 → 日历钮', 8, '.day-tile[aria-pressed="true"]', '.day-cal', 'x'], ['日子那排 → 日期小字', 16, '.day-tile[aria-pressed="true"]', '.home-day-header > :first-child'],
    ['日期小字 → 第一笔', 8, '.home-day-header > :first-child', '.home-row'], ['一笔跟一笔（卡到卡）', 8, '.home-row', nth('.home-row', 1)],
    ['列里：左（图示）', 12, '.home-row', '.home-row-icon', 'left'], ['列里：上（图示）', 12, '.home-row', '.home-row-icon', 'top'], ['列里：右（金额）', 16, '.home-row', '.home-row-amount', 'right'],
    ['图示 → 字', 12, '.home-row-icon', '.home-row-name', 'x'], ['名字 → 小字', 8, '.home-row-name', '.home-row-note'],
  ] },
  { at: '统计', id: 'stats', gaps: [
    ['大标题 → 月份', 24, '.large-title', '.month-switch-title'], ['月份 → 卡', 24, '.month-switch-title', '.stats-summary'], ['页边：卡', 16, P, '.stats-summary', 'left'],
    ['柠檬卡里：上', 24, '.stats-summary', '.stats-sum-k', 'top'], ['柠檬卡里：左', 24, '.stats-summary', '.stats-sum-k', 'left'], ['柠檬卡里：下', 24, '.stats-summary', '.stats-sum-v', 'bottom'],
    ['「收入」→ 金额', 8, '.stats-sum-k', '.stats-sum-v'], ['格线 → 字', 12, nth('.stats-sum-item', 1, { box: true }), nth('.stats-sum-k', 1), 'left'],
    ['柠檬卡 → 切换', 16, '.stats-summary', '.stats-segs .segmented'], ['切换跟切换', 12, '.stats-segs .segmented', nth('.stats-segs .segmented', 1), 'x'], ['切换 → 图', 16, '.stats-segs .segmented', '.sc-card'],
    ['图的卡里：上（日期）', 24, '.sc-card', '.sc-line > :first-child', 'top'], ['图的卡里：左（日期）', 24, '.sc-card', '.sc-line > :first-child', 'left'], ['图的卡里：右（平均）', 24, '.sc-card', '.sc-line > :last-child', 'right'],
    ['图的卡里：左（格子）', 16, '.sc-card', box('.sc-grid'), 'left'],
    ['日期 → 看这天', 8, '.sc-line', '.sc-see'], ['日期 → 大金额', 16, '.sc-line > :first-child', '.sc-amt'], ['看这天 → 星期', 12, '.sc-see', '.sc-week'], ['星期 → 第一排格子', 8, '.sc-week', '.sc-day.lv4'],
    ['图 → 分类卡', 16, '.sc-card', '.stats-drawer'],
    ['分类卡里：上（分类）', 24, '.stats-drawer', '.stats-drawer .home-drawer-title', 'top'], ['分类卡里：左（分类）', 24, '.stats-drawer', '.stats-drawer .home-drawer-title', 'left'], ['分类卡里：右（共多少）', 24, '.stats-drawer', '.stats-drawer .home-drawer-count', 'right'],
    ['分类 → 第一列', 16, '.stats-drawer .home-drawer-title', '.stats-row'], ['列 → 分类卡边（左）', 12, '.stats-drawer', '.stats-row', 'left'], ['列 → 分类卡边（下）', 12, '.stats-drawer', nth('.stats-row', 5), 'bottom'], ['列跟列', 8, '.stats-row', nth('.stats-row', 1)],
    ['列里：左（圆环）', 12, '.stats-row', '.rg-stats', 'left'], ['列里：上（圆环）', 12, '.stats-row', '.rg-stats', 'top'], ['列里：右（金额）', 16, '.stats-row', '.stats-row-amount', 'right'],
    ['圆环 → 字', 12, '.rg-stats', '.stats-row-name', 'x'], ['名字 → 百分比', 8, '.stats-row-name', '.stats-row-pct'],
  ] },
  { at: '统计（每月）', id: 'stats', state: 'month', gaps: [
    ['大金额 → 柱子', 16, '.sc-amt', '.sc-bar'], ['柱子 → 月份', 12, '.sc-trk', '.sc-bar-m'], ['月份 → 金额', 8, '.sc-bar-m', '.sc-bar-v'], ['图的卡里：下（金额）', 24, '.sc-card', '.sc-bar-v', 'bottom'],
  ] },
  { at: '卡包', id: 'cards', gaps: [
    ['页边：「＋」', 16, P, '.cards-add', 'right'], ['页边：钱包（左）', 16, P, box('.wallet-body'), 'left'], ['页边：钱包（右）', 16, P, box('.wallet-body'), 'right'],
    ['眼睛 → 「＋」', 12, '.cards-eye', '.cards-add', 'x'], ['标题 → 分段', 12, '.large-title', '.pk-seg'], ['「＋」→ 分段', 12, '.cards-add', '.pk-seg'], ['分段 → 数字', 16, '.pk-seg', box('.wallet-count')],
    ['一条里：左（logo）', 14.5, SECOND, `${SECOND} .bkc-strip .bkc-tile`, 'left'], ['一条里：右（还有几天）', 18.2, SECOND, `${SECOND} .bkc-tail`, 'right'], ['logo → 名字', 10.9, `${SECOND} .bkc-strip .bkc-tile`, `${SECOND} .bkc-name`, 'x'],
  ] },
  { at: '卡包（抽出一张）', id: 'cards', state: 'out', gaps: [
    ['页边：卡（左）', 16, P, box(OUT), 'left'], ['页边：卡（右）', 16, P, box(OUT), 'right'], ['数字那块 → 卡', 19, box('.wallet-count'), box(OUT)],
    ['左（logo）', 22, box(OUT), `${OUT} .bkc-top .bkc-tile`, 'left'], ['上（logo）', 20, box(OUT), `${OUT} .bkc-top .bkc-tile`, 'top'], ['右（小牌）', 20, box(OUT), `${OUT} .bkc-tag`, 'right'],
    ['logo → 名字', 12, `${OUT} .bkc-top .bkc-tile`, box(`${OUT} .bkc-id > b`), 'x'], ['左（规则、卡号）', 24, box(OUT), box(`${OUT} .bkc-line`), 'left'], ['下（卡号）', 16, box(OUT), box(`${OUT} .bkc-line`), 'bottom'],
    ['卡 → 我还了', 16, box(OUT), '.wallet-pay'], ['我还了 → 钱包', 32, '.wallet-pay', box('.wallet-body')],
  ] },
  { at: '设置', id: 'settings', gaps: [
    ['页边：卡', 16, P, '.inset-group', 'left'], ['页边：区标题', 20, P, text('.settings-header'), 'left'], ['页边：说明', 20, P, '.settings-footer', 'left'],
    ['大标题 → 第一张卡', 16, '.large-title', '.inset-group'], ['外观 → 自动记账', 24, '.inset-group', nth('.inset-group', 1)], ['卡 → 下一区标题（区跟区）', 32, nth('.inset-group', 2), nth('.settings-header', 1)], ['区标题 → 卡', 8, '.settings-header', nth('.inset-group', 2)],
    ['卡 → 说明', 8, nth('.inset-group', 1), '.settings-footer'], ['说明 → 下一区标题（区跟区）', 32, '.settings-footer', '.settings-header'],
    ['列里：左（字）', 16, nth('.inset-group', 1), { ...nth('.inset-row-label', 1), text: true }, 'left'], ['列里：右（版本）', 16, nth('.inset-group', 6), { s: '.inset-row-detail', last: true }, 'right'],
    ['字 → 细线', 20, nth('.inset-row-label', 3), line('.inset-group .inset-row + .inset-row', 0)], ['字 → 箭头', 16, '.inset-row-detail.is-end > span:not(.inset-row-chevron)', '.inset-row-chevron', 'x'], ['列里：右（箭头）', 16, '.inset-group', '.inset-row-chevron', 'right'],
  ] },
  { at: '外观', id: 'appearance', gaps: [
    ['上面那条线 → 手机图', 16, BAR, `${N}.appearance-thumb.is-shown .appearance-frame`], ['手机图 → 字', 8, `${N}.appearance-thumb.is-shown .appearance-frame`, `${N}.appearance-thumb-label`],
    ['字 → 卡', 24, `${N}.appearance-thumb-label`, `${N}.inset-group`], ['列里：右（打勾）', 16, `${N}.inset-group`, `${N}.appearance-check svg`, 'right'], ['列里：左（字）', 16, `${N}.inset-group`, `${N}.inset-row-label`, 'left'], ['卡 → 说明', 8, `${N}.inset-group`, `${N}.settings-footer`],
  ] },
  { at: '分类', id: 'categories', gaps: [
    ['上面那条线 → 分段', 16, BAR, `${N}.segmented`], ['分段 → 卡', 16, `${N}.segmented`, `${N}.inset-group`], ['列里：左（图示）', 16, `${N}.inset-group`, `${N}.home-row-icon`, 'left'], ['列里：上（图示）', 8, `${N}.inset-group`, `${N}.home-row-icon`, 'top'],
    ['图示 → 字', 12, `${N}.home-row-icon`, `${N}.cat-row-name`, 'x'], ['图示 → 细线', 8, `${N}.home-row-icon`, line(`${N}.cat-row .cat-row-main`)], ['列里：右（箭头）', 16, `${N}.inset-group`, `${N}.cat-row-chevron`, 'right'], ['卡 → 说明', 8, `${N}.inset-group`, `${N}.settings-footer`], ['页边：说明', 20, P, `${N}.settings-footer`, 'left'],
  ] },
  { at: '编辑分类', id: 'category-editor', gaps: [
    ['标题 → 名字那格', 20, `${M}.modal-sheet-title`, `${M}.entry-card`], ['名字：左', 16, `${M}.entry-card`, `${M}.cat-name-input`, 'left'], ['名字那格 → 「图示」', 24, `${M}.entry-card`, `${M}.entry-section-label`],
    ['「图示」→ 卡', 8, `${M}.entry-section-label`, `${M}.cat-card`], ['卡里：上', 16, `${M}.cat-card`, `${M}.cat-tile-icon`, 'top'], ['图示跟图示（上下）', 16, `${M}.cat-tile-icon`, nth(`${M}.cat-tile-icon`, 4)], ['卡里：下', 16, `${M}.cat-card`, { s: `${M}.cat-tile-icon`, last: true }, 'bottom'],
    ['卡 → 删除分类', 16, `${M}.cat-card`, `${M}.entry-delete`],
  ] },
  { at: '关键词', id: 'keywords', gaps: [
    ['上面那条线 → 新增', 16, BAR, `${N}.kw-add`], ['新增 → 清单', 16, `${N}.kw-add`, `${N}.kw-list`], ['列里：左（＋）', 16, `${N}.kw-add`, `${N}.cat-row-plus`, 'left'], ['＋ → 新增关键词', 12, `${N}.cat-row-plus`, `${N}.kw-add .cat-row-name`, 'x'], ['列里：左（字）', 16, `${N}.kw-list`, `${N}.kw-row-name`, 'left'], ['列里：右（箭头）', 16, `${N}.kw-list`, `${N}.cat-row-chevron`, 'right'], ['分类图示 → 字', 8, `${N}.kw-cat-icon`, `${N}.kw-cat-name`, 'x'],
    ['清单 → 说明', 8, `${N}.kw-list`, `${N}.settings-footer`],
  ] },
  { at: '编辑关键词', id: 'keyword-editor', gaps: [
    ['标题 → 「关键词」', 24, `${M}.modal-sheet-title`, `${M}.entry-section-label`], ['「关键词」→ 卡', 8, `${M}.entry-section-label`, `${M}.entry-card`], ['字：左', 16, `${M}.entry-card`, `${M}.kw-input`, 'left'], ['卡 → 说明', 8, `${M}.entry-card`, `${M}.settings-footer`],
    ['说明 → 分段', 16, `${M}.settings-footer`, `${M}.segmented`], ['分段 → 「分类」', 24, `${M}.segmented`, nth(`${M}.entry-section-label`, 1)], ['「分类」→ 卡', 8, nth(`${M}.entry-section-label`, 1), `${M}.cat-card`], ['卡 → 删除关键词', 16, `${M}.cat-card`, `${M}.entry-delete`],
  ] },
  { at: '自动记账', id: 'auto', gaps: [
    ['上面那条线 → 卡', 16, BAR, `${N}.ap-hero`], ['柠檬卡里：左（圆扣）', 24, `${N}.ap-hero`, `${N}.bot-skin`, 'left'], ['圆扣 → 开着', 12, `${N}.bot-skin`, `${N}.ap-big`, 'x'], ['开着 → 小字', 8, `${N}.ap-big`, `${N}.ap-small`],
    ['圆扣 → 今天收到', 16, `${N}.bot-skin`, `${N}.stats-sum-k`], ['今天收到 → 几则', 8, `${N}.stats-sum-k`, `${N}.stats-sum-v`], ['柠檬卡里：下（几则）', 24, `${N}.ap-hero`, `${N}.stats-sum-v`, 'bottom'], ['柠檬卡里：左（今天收到）', 24, `${N}.ap-hero`, `${N}.stats-sum-k`, 'left'],
    ['卡 → 开关', 24, `${N}.ap-hero`, `${N}.inset-group`], ['开关 → 说明', 8, `${N}.inset-group`, `${N}.ap-main .settings-footer`], ['说明 → 付款通知', 24, `${N}.ap-main .settings-footer`, nth(`${N}.inset-group`, 1)],
    ['卡 → 说明', 8, nth(`${N}.inset-group`, 1), nth(`${N}.ap-main .settings-footer`, 1)], ['说明 → 没记到？', 24, nth(`${N}.ap-main .settings-footer`, 1), nth(`${N}.inset-group`, 2)], ['没记到？ → 停用', 24, nth(`${N}.inset-group`, 2), nth(`${N}.inset-group`, 3)],
    ['列里：左（字）', 16, `${N}.inset-group`, text(`${N}.inset-row-label`), 'left'], ['列里：右（开关）', 16, `${N}.inset-group`, `${N}.tng-switch`, 'right'], ['列里：右（箭头）', 16, nth(`${N}.inset-group`, 1), `${N}.inset-row-chevron`, 'right'],
  ] },
  { at: '自动记账（还没开）', id: 'auto-off', gaps: [
    ['上面那条线 → 卡', 16, BAR, `${N}.ap-hero`], ['柠檬卡里：左（圆扣）', 24, `${N}.ap-hero`, `${N}.bot-skin`, 'left'], ['卡 → 白卡', 16, `${N}.ap-hero`, `${N}.info-card`], ['白卡里：上', 16, `${N}.info-card`, `${N}.info-para`, 'top'], ['白卡里：左', 16, `${N}.info-card`, text(`${N}.info-para`), 'left'],
    ['段跟段', 16, `${N}.info-para`, nth(`${N}.info-para`, 1)], ['白卡里：下', 16, `${N}.info-card`, { s: `${N}.info-para`, last: true }, 'bottom'], ['白卡 → 一键设定', 16, `${N}.info-card`, `${N}.ap-go`], ['一键设定 → 小字', 12, `${N}.ap-go`, `${N}.ap-center`], ['小字 → 手机不到 iOS 27', 24, `${N}.ap-center`, `${N}.inset-group`],
  ] },
  { at: '没记到？', id: 'auto-missed', gaps: [
    ['上面那条线 → 卡', 16, { s: TOP + '.nav-page-bar', box: true }, TOP + '.info-card'], ['卡里：上', 16, TOP + '.info-card', TOP + '.info-para', 'top'], ['段跟段', 16, TOP + '.info-para', nth(TOP + '.info-para', 1)], ['卡跟卡', 16, TOP + '.info-card', nth(TOP + '.info-card', 1)],
    ['补一笔 → 字', 8, TOP + '.ap-lead', TOP + '.ap-lead + .info-para'], ['卡里：下', 16, nth(TOP + '.info-card', 1), { s: TOP + '.info-para', last: true }, 'bottom'], ['卡 → 用机器人写一句', 16, nth(TOP + '.info-card', 1), TOP + '.info-action'], ['用机器人写一句 → 开关', 24, TOP + '.info-action', TOP + '.inset-group'], ['开关 → 说明', 8, TOP + '.inset-group', TOP + '.settings-footer'],
  ] },
  { at: '手机不到 iOS 27', id: 'auto-old-phone', gaps: [
    ['上面那条线 → 卡', 16, { s: TOP + '.nav-page-bar', box: true }, TOP + '.info-card'], ['卡跟卡', 16, TOP + '.info-card', nth(TOP + '.info-card', 1)], ['卡 → 用机器人写一句', 16, { s: TOP + '.info-card', last: true }, TOP + '.info-action'],
  ] },
  ...[1, 2, 3].map((n) => ({ at: `一键设定（第 ${n} 步）`, id: n === 1 ? 'setup' : `setup-${n}`, gaps: [
    ['上面那条线 → 第一张', 16, BAR, `${N}.su-card`], ['卡跟卡', 16, `${N}.su-card`, nth(`${N}.su-card`, 1)],
    ['开着的卡：上（数字）', 16, `${N}.su-card.is-on`, `${N}.is-on .su-n`, 'top'], ['开着的卡：左（数字）', 16, `${N}.su-card.is-on`, `${N}.is-on .su-n`, 'left'], ['数字 → 标题', 12, `${N}.is-on .su-n`, `${N}.is-on .su-title`, 'x'],
    ['数字 → 示意图', 16, `${N}.is-on .su-n`, `${N}.is-on .su-ill`], ['示意图：左', 16, `${N}.su-card.is-on`, `${N}.is-on .su-ill`, 'left'], ['示意图 → 说明', 16, `${N}.is-on .su-ill`, `${N}.is-on .su-text`], ['说明 → 大按钮', 16, `${N}.is-on .su-text`, `${N}.is-on .su-go`], ['开着的卡：下（大按钮）', 16, `${N}.su-card.is-on`, `${N}.is-on .su-go`, 'bottom'],
    ['最后一张 → 小字', 12, { s: `${N}.su-card`, last: true }, `${N}.su-foot`], ['小字 → 弄不好？', 24, `${N}.su-foot`, `${N}.su-help`], ['页边：小字', 20, P, text(`${N}.su-foot`), 'left'],
  ] })),
  { at: '一键设定（连上了）', id: 'setup-done', gaps: [
    ['大字 → 小字', 8, `${N}.su-done-title`, `${N}.su-done p`], ['小字 → 第一张', 32, `${N}.su-done p`, `${N}.su-card`], ['卡跟卡', 16, `${N}.su-card`, nth(`${N}.su-card`, 1)], ['收起来的卡：左（勾）', 16, `${N}.su-card`, `${N}.su-n`, 'left'], ['勾 → 标题', 12, `${N}.su-n`, `${N}.su-title`, 'x'], ['收起来的卡：右（再加一次）', 16, `${N}.su-card`, `${N}.su-again`, 'right'],
    ['最后一张 → 完成', 24, { s: `${N}.su-card`, last: true }, `${N}.su-fin`],
  ] },
  { at: '弄不好？', id: 'setup-help', gaps: [
    ['上面那条线 → 卡', 16, { s: TOP + '.nav-page-bar', box: true }, TOP + '.su-faq'], ['卡里：上', 16, TOP + '.su-faq', TOP + '.su-faq dt', 'top'], ['卡里：左', 16, TOP + '.su-faq', text(TOP + '.su-faq dt'), 'left'], ['问 → 答', 8, TOP + '.su-faq dt', TOP + '.su-faq dd'], ['答 → 线', 16, TOP + '.su-faq dd', nth(TOP + '.su-faq-row', 1, { box: true })], ['线 → 问', 16, nth(TOP + '.su-faq-row', 1, { box: true }), nth(TOP + '.su-faq dt', 1), 'top'],
  ] },
  { at: '卡包到期提醒', id: 'remind', gaps: [
    ['上面那条线 → 「这台手机」', 24, BAR, `${N}.settings-header`], ['「这台手机」→ 卡', 8, `${N}.settings-header`, `${N}.inset-group`], ['列里：左（字）', 16, `${N}.inset-group`, `${N}.inset-row-label`, 'left'],
    ['卡 → 说明', 8, `${N}.inset-group`, `${N}.settings-footer`], ['说明跟说明', 8, `${N}.settings-footer`, nth(`${N}.settings-footer`, 1)],
  ] },
  { at: '隐私说明', id: 'info-privacy', gaps: [
    ['上面那条线 → 卡', 16, BAR, `${N}.info-card`], ['卡里：左（字）', 16, `${N}.info-card`, `${N}.info-para`, 'left'], ['卡里：上（字）', 16, `${N}.info-card`, `${N}.info-para`, 'top'], ['卡里：下（字）', 16, `${N}.info-card`, { s: `${N}.info-para`, last: true }, 'bottom'], ['段跟段', 16, `${N}.info-para`, nth(`${N}.info-para`, 1)],
  ] },
  { at: '记一笔', id: 'entry-new', gaps: [
    ['标题 → 分段', 20, `${M}.modal-sheet-title`, `${M}.segmented`], ['页边：卡', 16, P, `${M}.entry-amount-row`, 'left'], ['页边：「分类」', 20, P, `${M}.entry-section-label`, 'left'], ['分段 → 金额', 16, `${M}.segmented`, `${M}.entry-amount-row`],
    ['金额卡里：左（RM）', 16, `${M}.entry-amount-row`, `${M}.entry-amount-prefix`, 'left'], ['金额卡里：上（数字）', 24, `${M}.entry-amount-row`, `${M}.entry-amount-input`, 'top'], ['金额卡里：下（数字）', 24, `${M}.entry-amount-row`, `${M}.entry-amount-input`, 'bottom'], ['RM → 数字', 12, `${M}.entry-amount-prefix`, `${M}.entry-amount-input`, 'x'],
    ['金额卡 → 「分类」', 24, `${M}.entry-amount-row`, `${M}.entry-section-label`], ['「分类」→ 卡', 8, `${M}.entry-section-label`, `${M}.cat-card`],
    ['分类卡里：上（图示）', 16, `${M}.cat-card`, `${M}.cat-tile-icon`, 'top'], ['图示 → 名字', 8, `${M}.cat-tile-icon`, `${M}.cat-tile-name`], ['名字 → 下一排图示', 16, `${M}.cat-tile-name`, nth(`${M}.cat-tile-icon`, 4)], ['分类卡里：下（名字）', 16, `${M}.cat-card`, nth(`${M}.cat-tile-name`, 4), 'bottom'],
    ['分类卡 → 日期那张', 16, `${M}.cat-card`, `${M}.entry-list`], ['列里：左（日期）', 16, `${M}.entry-list`, text(`${M}.entry-row-label`), 'left'], ['列里：右（日期钮）', 16, `${M}.entry-list`, `${M}.entry-input[type="date"]`, 'right'],
    ['字 → 细线', 20, `${M}.entry-row-label`, line(`${M}.entry-row`)], ['日期钮 → 细线', 8, `${M}.entry-input[type="date"]`, line(`${M}.entry-row`)],
  ] },
  { at: '编辑一笔', id: 'entry-edit', gaps: [['最后一张卡 → 删除这笔', 16, `${M}.entry-list`, `${M}.entry-delete`]] },
  // ---------- 第 2 轮：共用同一份样式、一起变的页（21–37），和付款通知、等你决定、自动记账、AI 记账的卡 ----------
  { at: '个人', id: 'me', gaps: [
    ['页边：大标题', 20, P, text('.large-title'), 'left'], ['页边：卡', 16, P, '.me-card', 'left'], ['大标题 → 卡', 16, '.large-title', '.me-card'],
    ['柠檬卡里：上（照片）', 24, '.me-card', '.me-avatar', 'top'], ['柠檬卡里：左（照片）', 24, '.me-card', '.me-avatar', 'left'], ['柠檬卡里：下（已同步）', 24, '.me-card', '.me-chip', 'bottom'],
    ['照片（连相机）→ 字', 12, '.me-cam', '.me-card-email', 'x'], ['「登录邮箱」→ 邮箱', 8, '.me-card-label', '.me-card-email'], ['照片（连相机）→ 已同步', 16, '.me-cam', '.me-chip'],
    ['卡 → 「账号」（区跟区）', 32, '.me-card', '.settings-header'], ['「账号」→ 卡', 8, '.settings-header', '.inset-group'], ['卡 → 说明', 8, '.inset-group', '.settings-footer'], ['说明 → 「管理」（区跟区）', 32, '.settings-footer', nth('.settings-header', 1)],
    ['列里：左（字）', 16, '.inset-group', text('.inset-row-label'), 'left'], ['列里：右（箭头）', 16, nth('.inset-group', 1), '.inset-row-chevron', 'right'], ['列里：右（已同步）', 16, '.inset-group', '.inset-row-detail', 'right'], ['说明 → 登出那张卡', 24, nth('.settings-footer', 1), nth('.inset-group', 2)], ['登出 → 删除账号', 24, nth('.inset-group', 2), nth('.inset-group', 3)],
  ] },
  { at: '邀请码', id: 'invites', gaps: [
    ['上面那条线 → 卡', 16, BAR, N + '.invite-list'], ['列里：左（＋）', 16, N + '.invite-list', N + '.cat-row-plus', 'left'], ['＋ → 新增邀请码', 12, N + '.cat-row-plus', N + '.cat-row-name', 'x'],
    ['列里：左（邀请码）', 16, N + '.invite-list', N + '.invite-code', 'left'], ['细线 → 邀请码', 16, line(N + '.cat-row + .cat-row .cat-row-main', 0), N + '.invite-code'], ['邀请码 → 小字', 8, N + '.invite-code', N + '.invite-meta'], ['小字 → 备注', 8, N + '.invite-meta', N + '.invite-note'], ['列里：右（箭头）', 16, N + '.invite-list', N + '.cat-row-chevron', 'right'], ['备注 → 细线', 16, N + '.invite-note', line(N + '.cat-row + .cat-row .cat-row-main')],
    ['卡 → 说明', 8, N + '.invite-list', N + '.settings-footer'], ['页边：说明', 20, P, N + '.settings-footer', 'left'],
  ] },
  { at: '邀请码详情', id: 'invite-detail', gaps: [
    ['上面那条线 → 卡', 16, { s: '.nav-page:not([inert]) .nav-page-bar', box: true }, TOP + '.inset-group'], ['列里：左（状态）', 16, TOP + '.inset-group', TOP + '.inset-row-label', 'left'], ['列里：右（有效）', 16, TOP + '.inset-group', TOP + '.inset-row-detail', 'right'], ['卡 → 停用', 24, TOP + '.inset-group', nth(TOP + '.inset-group', 1)],
    ['停用 → 「用这个码注册的人」（区跟区）', 32, nth(TOP + '.inset-group', 1), TOP + '.settings-header'], ['「用这个码注册的人」→ 卡', 8, TOP + '.settings-header', TOP + '.invite-users'],
    ['列里：左（邮箱）', 16, TOP + '.invite-users', TOP + '.use-row-title', 'left'], ['邮箱 → 小字', 8, TOP + '.use-row-title', TOP + '.use-row-detail'], ['列里：右（移除）', 16, TOP + '.invite-users', TOP + '.use-remove', 'right'], ['列里：右（管理的人）', 16, TOP + '.invite-users', TOP + '.use-tag', 'right'], ['卡 → 说明', 8, TOP + '.invite-users', TOP + '.settings-footer'],
  ] },
  { at: '邀请码已生成', id: 'invite-result', gaps: [['标题 → 码', 24, M + '.modal-sheet-title', M + '.invite-big-code-text'], ['码 → 说明', 12, M + '.invite-big-code-text', M + '.invite-result-hint'], ['说明 → 钮', 24, M + '.invite-result-hint', M + '.invite-action']] },
  { at: '加一张卡', id: 'card-new', gaps: [
    ['标题 → 「类型」', 24, M + '.modal-sheet-title', M + '.entry-section-label'], ['「类型」→ 钮', 8, M + '.entry-section-label', M + '.card-type-option'], ['页边：「类型」', 20, P, M + '.entry-section-label', 'left'], ['页边：钮', 16, P, M + '.card-type-option', 'left'],
    ['钮跟钮（左右）', 8, M + '.card-type-option', nth(M + '.card-type-option', 1), 'x'], ['钮跟钮（上下）', 8, M + '.card-type-option', nth(M + '.card-type-option', 3)],
  ] },
  { at: '编辑卡', id: 'card-edit', gaps: [
    ['类型那几颗 → 「名称」', 24, nth(M + '.card-type-option', 3), M + '.card-name .entry-section-label'], ['「名称」→ 卡', 8, M + '.card-name .entry-section-label', M + '.card-name .entry-card'], ['名称：左', 16, M + '.card-name .entry-card', M + '.card-name-input', 'left'], ['卡 → 从名单里选', 16, M + '.card-name .entry-card', M + '.card-from-list'], ['页边：从名单里选', 20, P, M + '.card-from-list', 'left'],
    ['从名单里选 → 「卡号」', 24, M + '.card-from-list', M + '.card-numbers .entry-section-label'], ['「卡号」→ 卡', 8, M + '.card-numbers .entry-section-label', M + '.card-numbers-group'], ['列里：左（前 4 位）', 16, M + '.card-numbers-group', M + '.card-numbers-group .entry-row-label', 'left'], ['卡 → 说明', 8, M + '.card-numbers-group', M + '.card-numbers-hint'],
    ['说明 → 「到期」', 24, M + '.card-numbers-hint', M + '.card-due .entry-section-label'], ['「到期」→ 分段', 8, M + '.card-due .entry-section-label', M + '.card-due .segmented'], ['分段 → 几号', 16, M + '.card-due .segmented', M + '.card-due-rows'], ['列里：右（几号钮）', 16, M + '.card-due-rows', M + '.card-day', 'right'],
    ['几号 → 每期金额', 16, M + '.card-due-rows', M + '.card-amount-field .entry-card'], ['列里：右（金额）', 16, M + '.card-amount-field .entry-card', M + '.card-amount', 'right'], ['每期金额 → 还款时记成支出', 16, M + '.card-amount-field .entry-card', M + '.card-record .inset-group'], ['列里：右（开关）', 16, M + '.card-record .inset-group', M + '.tng-switch', 'right'], ['卡 → 说明', 8, M + '.card-record .inset-group', M + '.card-record-hint'], ['说明 → 分类那张', 16, M + '.card-record-hint', M + '.card-category .entry-card'],
    ['分类那张 → 「备注」', 24, M + '.card-category .entry-card', M + '.card-note .entry-section-label'], ['「备注」→ 卡', 8, M + '.card-note .entry-section-label', M + '.card-note .entry-card'], ['卡 → 说明', 8, M + '.card-note .entry-card', M + '.card-note-hint'], ['说明 → 删除这张', 16, M + '.card-note-hint', M + '.card-delete'],
  ] },
  { at: '选银行', id: 'bank-pick', gaps: [
    ['标题 → 找银行', 20, '.is-bank .modal-sheet-title', '.bank-search'], ['页边：找银行', 16, P, '.bank-search', 'left'], ['找银行里：左（放大镜）', 16, '.bank-search', '.bank-search svg', 'left'], ['放大镜 → 字', 12, '.bank-search svg', '.bank-search input', 'x'],
    ['找银行 → 「有 Credit 卡的」', 24, '.bank-search', '.bank-title'], ['页边：「有 Credit 卡的」', 20, P, '.bank-title', 'left'], ['「有 Credit 卡的」→ 牌子', 8, '.bank-title', '.bank-cell .bank-logo'], ['牌子 → 名字', 8, '.bank-cell .bank-logo', '.bank-cell-name'],
    ['名字（一行）→ 下一排牌子', 16, nth('.bank-cell-name', 8), nth('.bank-cell .bank-logo', 12)], ['名字 → 「其他银行」', 24, nth('.bank-cell-name', 16), nth('.bank-title', 1)],
  ] },
  { at: '选银行（找不到）', id: 'bank-pick', state: 'none', gaps: [['找银行 → 就用这个名字', 16, '.bank-search', '.bank-own']] },
  { at: '选银行（最下面）', id: 'bank-pick', run: "(() => { const s = document.querySelector('.bank-scroll'); s.scrollTop = s.scrollHeight; return 1; })()", gaps: [['最后一排名字 → 没有我的银行', 16, { s: '.bank-cell-name', last: true }, '.bank-own']] },
  { at: '自己写银行（名称像卡号）', id: 'bank-pick', state: 'own', run: "(() => { const i = document.querySelector('.modal-sheet .card-name-input'); i.value = '4111 1111 1111 1111'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.modal-sheet .modal-sheet-bar button:last-of-type').click(); return 1; })()", gaps: [['从名单里选 → 红字', 8, '.card-from-list', '.card-name .field-error']] },
  // AI 记账整页（v6.0）的目标照它自己的设计档（.superpowers/sdd/2026-12-31-bot/design 的 sizes.json）
  { at: 'AI 记账', id: 'ai', gaps: [
    ['页边：返回', 16, P, '.is-ai .modal-sheet-action', 'left'], ['页边：大标题', 20, P, text('.aip-h1'), 'left'], ['页边：记在哪天', 20, P, text('.aip-day .nb'), 'left'], ['页边：渐层卡', 16, P, '.aip-hero-card', 'left'],
    ['渐层卡里：左（大字）', 24, '.aip-hero-card', text('.aip-hero-title'), 'left'], ['渐层卡里：上（大字）', 26, box('.aip-hero-card'), box('.aip-hero-title'), 'top'], ['大字 → 小字', 9, box('.aip-hero-title'), box('.aip-hero-text')], ['渐层卡里：下（小字）', 24, box('.aip-hero-card'), box('.aip-hero-text'), 'bottom'],
    ['渐层卡 → 「试试看」', 48, box('.aip-hero-card'), box('.aip-tries-head')], ['页边：「试试看」', 20, P, text('.aip-tries-head'), 'left'], ['「试试看」→ 第一列', 16, box('.aip-tries-head'), '.aip-try'], ['一列跟一列', 10, '.aip-try', nth('.aip-try', 1)],
    ['列里：左（圆圈）', 8, '.aip-try', '.aip-try-ic', 'left'], ['圆圈 → 字', 12, '.aip-try-ic', text('.aip-try-t'), 'x'], ['列里：右（箭头）', 20, box('.aip-try'), box('.aip-try > svg'), 'right'],
    ['页边：输入条', 16, P, '.aip-in', 'left'], ['输入条 → 送出钮', 10, '.aip-in', '.aip-go', 'x'], ['页边：送出钮', 16, P, '.aip-go', 'right'],
  ] },
  { at: 'AI 记账（记好 3 笔）', id: 'ai', state: 'done', gaps: [
    ['页边：我写的那句', 16, P, '.aip-bubble', 'right'], ['我写的那句 → 卡', 18, '.aip-bubble', '.aip-card'], ['页边：卡', 16, P, '.aip-card', 'left'], ['卡里：左（里面那块）', 16, '.aip-card', '.aip-items', 'left'], ['卡里：左（记好了）', 22, '.aip-card', text('.aip-head'), 'left'], ['卡里：右（合计）', 20, '.aip-card', '.aip-total', 'right'],
    ['合计 → 里面那块', 12, '.aip-total', '.aip-items'], ['列里：左（图示）', 10, '.aip-items', '.aip-row .home-row-icon', 'left'], ['列里：上（图示）', 10, '.aip-items', '.aip-row .home-row-icon', 'top'], ['图示 → 字', 12, '.aip-row .home-row-icon', box('.aip-text'), 'x'], ['金额 → 箭头', 8, box('.aip-amt'), box('.aip-end > svg'), 'x'], ['列里：右（箭头）', 10, '.aip-items', box('.aip-end > svg'), 'right'],
    ['里面那块 → 全部撤销', 10, box('.aip-items'), '.aip-undo'], ['卡里：右（全部撤销）', 16, '.aip-card', '.aip-undo', 'right'], ['卡里：下（全部撤销）', 16, '.aip-card', '.aip-undo', 'bottom'],
  ] },
  { at: 'AI 记账（改分类）', id: 'ai', state: 'done+pick', gaps: [['里面那块：左（格子）', 10, '.aip-items', '.aip-pick .ai-cat', 'left'], ['格子跟格子', 8, '.aip-pick .ai-cat', nth('.aip-pick .ai-cat', 1), 'x'], ['格子 → 不要这一笔', 6, nth('.aip-pick .ai-cat', 4), box('.aip-drop')]] },
  { at: 'AI 记账（想问 AI）', id: 'ai', state: 'ask', gaps: [['我写的那句 → 卡', 18, '.aip-bubble', '.aip-card'], ['卡里：左（字）', 22, '.aip-card', text('.aip-ask-text'), 'left'], ['字 → 钮', 14, box('.aip-ask-text'), '.aip-ask-two button'], ['卡里：左（钮）', 16, '.aip-card', '.aip-ask-two button', 'left'], ['卡里：下（钮）', 16, '.aip-card', '.aip-ask-two button', 'bottom'], ['钮跟钮', 8, '.aip-ask-two button', nth('.aip-ask-two button', 1), 'x']] },
  { at: 'AI 记账（撤销了）', id: 'ai', state: 'done+undone', gaps: [['我写的那句 → 卡', 18, '.aip-bubble', '.aip-card'], ['卡里：左（字）', 22, '.aip-card', text('.aip-undone-text'), 'left']] },
  // 拍单据、传截图（v6.2）的目标照它自己的设计档（.superpowers/sdd/2027-01-01-receipt/design 的 sizes.json）
  { at: 'AI 记账（照片那颗）', id: 'ai-photo', gaps: [['输入条里：左（照片那颗）', 5, '.aip-in', box('.aip-pic'), 'left'], ['输入条里：左（字）', 51, '.aip-in', box('.aip-input'), 'left']] },
  { at: 'AI 记账（看图先问）', id: 'ai-photo', state: 'ask', gaps: [['页边：小图（外面还有 4 的白边，是阴影画的）', 24, P, '.aip-photo', 'right'], ['小图 → 卡', 24, '.aip-photo', '.aip-card'], ['字 → 钮', 14, box('.aip-ask-text'), '.aip-ask-two button'], ['钮跟钮', 8, '.aip-ask-two button', nth('.aip-ask-two button', 1), 'x'], ['卡里：右（钮）', 16, '.aip-card', nth('.aip-ask-two button', 1), 'right']] },
  { at: 'AI 记账（看图记好了）', id: 'ai-photo', state: 'ask+done', gaps: [['小图 → 卡', 24, '.aip-photo', '.aip-card'], ['那一笔 → 看原图', 10, '.aip-items', box('.aip-src button')], ['看原图 → 写着', 10, box('.aip-src button'), box('.aip-seen'), 'x'], ['卡里：左（看原图）', 16, '.aip-card', box('.aip-src button'), 'left']] },
  { at: 'AI 记账（改金额、日期）', id: 'ai-photo', state: 'ask+done+pick', gaps: [['格子 → 改金额、日期', 6, { s: '.aip-pick .ai-cat', last: true }, box('.aip-edit')]] },
  { at: 'AI 记账（还没付）', id: 'ai-photo', state: 'ask+done+hold', gaps: [['小图 → 卡', 24, nth('.aip-photo', 1), nth('.aip-card', 1)], ['卡里：左（淡的那一笔）', 16, nth('.aip-card', 1), box('.aip-items.is-ghost'), 'left'], ['淡的那一笔 → 先记下来', 10, box('.aip-items.is-ghost'), nth('.aip-undo', 1)], ['列里：右（金额）', 16, box('.is-ghost .aip-row'), box('.is-ghost .aip-amt'), 'right']] },
  { at: 'AI 记账（没看成）', id: 'ai-photo', state: 'ask+done+fail', gaps: [['字 → 再试一次', 12, box('.aip-fail'), '.aip-again'], ['卡里：右（再试一次）', 16, nth('.aip-card', 1), '.aip-again', 'right'], ['卡里：下（再试一次）', 16, nth('.aip-card', 1), '.aip-again', 'bottom']] },
  { at: 'AI 记账（油站先扣了）', id: 'ai-photo', state: 'ask+done+fuel', gaps: [['那一笔 → 钮', 14, { ...nth('.aip-items', 1), box: true }, '.aip-ask-two button'], ['钮跟钮', 8, '.aip-ask-two button', nth('.aip-ask-two button', 1), 'x'], ['卡里：左（钮）', 16, nth('.aip-card', 1), '.aip-ask-two button', 'left'], ['卡里：右（钮）', 16, nth('.aip-card', 1), nth('.aip-ask-two button', 1), 'right'], ['卡里：下（钮）', 16, nth('.aip-card', 1), '.aip-ask-two button', 'bottom']] },
  { at: 'AI 记账（油站那笔改好了）', id: 'ai-photo', state: 'ask+done+fuel+fixed', gaps: [['那一笔 → 改回去', 10, { ...nth('.aip-items', 1), box: true }, nth('.aip-undo', 1)], ['卡里：右（改回去）', 16, nth('.aip-card', 1), nth('.aip-undo', 1), 'right']] },
  { at: '看大图', id: 'ai-photo', state: 'ask+done+view', gaps: [['页边：图', 16, P, box('.pview-pic'), 'left'], ['页边：关掉那颗', 16, P, box('.pview-close'), 'right']] },
  { at: '要登出吗', id: 'dialog-signout', gaps: [['上（标题）', 24, '.alert', '.alert-title', 'top'], ['标题 → 说明', 8, '.alert-title', '.alert-message'], ['说明 → 钮那条线', 24, '.alert-message', box('.alert-buttons')]] },
  { at: '删除分类', id: 'category-delete', gaps: [['上（标题）', 16, '.sheet-group', '.sheet-title', 'top'], ['标题 → 说明', 8, '.sheet-title', '.sheet-message'], ['说明 → 删除那条线', 16, '.sheet-message', box('.sheet-group .sheet-button')], ['删除 → 取消', 8, '.sheet-group', '.sheet-cancel']] },
  { at: '建一个 Pocket', id: 'pocket-new', gaps: [
    ['标题 → 「名字」', 24, M + '.modal-sheet-title', M + '.entry-section-label'], ['「名字」→ 卡', 8, M + '.entry-section-label', M + '.entry-card'], ['卡 → 「颜色」', 24, M + '.entry-card', nth(M + '.entry-section-label', 1)], ['「颜色」→ 圆', 8, nth(M + '.entry-section-label', 1), M + '.pk-sw'], ['圆下面的字 → 说明', 16, M + '.pk-tone-opt', M + '.settings-footer'],
    ['说明 → 「额度」', 24, M + '.settings-footer', nth(M + '.entry-section-label', 2)], ['RM → 数字', 12, text(M + '.entry-amount-prefix'), { ...nth(M + '.entry-note', 1), box: true }, 'x'], ['「多久重新算」→ 分段', 8, nth(M + '.entry-section-label', 3), M + '.segmented'], ['分段 → 说明', 8, M + '.segmented', nth(M + '.settings-footer', 2)],   // 「不会归零」那行有逗号，尾巴比字低 1.3；跟「说明 → 额度」同一条规则，量那条就好
  ] },
  { at: 'Pocket 设置', id: 'pocket-set', gaps: [['圆下面的字 → 说明', 16, M + '.pk-tone-opt', M + '.settings-footer'], ['分段 → 开始、结束', 16, M + '.segmented', M + '.pk-dates'], ['列里：右（日期钮）', 16, M + '.pk-dates', M + '.pk-dates .entry-input', 'right'], ['卡 → 说明', 8, M + '.pk-dates', nth(M + '.settings-footer', 2)]] },
  { at: '邀请朋友进 Pocket', id: 'pocket-invite', gaps: [
    ['标题 → 码', 24, M + '.modal-sheet-title', M + '.invite-big-code-text'], ['码 → 几时到期', 12, M + '.invite-big-code-text', M + '.invite-result-hint'], ['几时到期 → 钮', 24, M + '.invite-result-hint', M + '.invite-action'], ['复制 → 分享', 12, M + '.invite-action', nth(M + '.invite-action', 1), 'x'], ['钮 → 要传的那段字', 16, M + '.invite-action', M + '.pk-say'],
    ['那段字：左', 16, M + '.pk-say', text(M + '.pk-say'), 'left'], ['那段字：上', 16, M + '.pk-say', ink(M + '.pk-say'), 'top'], ['那段字：下', 16, M + '.pk-say', ink(M + '.pk-say'), 'bottom'], ['那段字 → 作废', 16, M + '.pk-say', M + '.entry-delete'],
  ] },
  { at: 'Pocket 成员', id: 'pocket-members', gaps: [['标题 → 卡', 20, M + '.modal-sheet-title', M + '.pk-members'], ['列里：左（头像）', 16, M + '.pk-members', M + '.pk-av', 'left'], ['头像 → 名字', 12, M + '.pk-av', text(M + '.pk-member-n'), 'x'], ['列里：右（建的人）', 16, M + '.pk-members', M + '.use-tag', 'right'], ['列里：右（移出）', 16, M + '.pk-members', M + '.use-remove', 'right']] },
  // 分摊（v6.1）：数字照设计档 sizes.json
  { at: 'Pocket 里面（分摊）', id: 'pocket-detail', gaps: [
    ['分摊 → 邀请', 8, '.pk-page .pk-split', '.pk-page .pk-inv', 'x'], ['页边：卡', 16, 'page', '.pk-give', 'left'], ['卡跟卡', 8, '.pk-give', nth('.pk-give', 1)],
    ['卡里：左（头像）', 14, '.pk-give', '.pk-give .pk-av', 'left'], ['头像 → 箭头', 5, '.pk-give .pk-av', box('.pk-give .pk-flow > svg'), 'x'], ['箭头 → 头像', 5, box('.pk-give .pk-flow > svg'), nth('.pk-give .pk-av', 1), 'x'],
    ['头像 → 字', 13, nth('.pk-give .pk-av', 1), text('.pk-give p > b'), 'x'], ['卡里：右（给了）', 13, '.pk-give', '.pk-give-btn', 'right'],
  ] },
  { at: 'Pocket 里面（别人之间的）', id: 'pocket-crowd', gaps: [['页边：卡', 16, 'page', '.pk-between', 'left'], ['卡里：左（头像）', 14, '.pk-between', '.pk-between .pk-av', 'left'], ['卡里：右（金额）', 18, '.pk-between', text('.pk-between b'), 'right'], ['我的卡 → 别人之间的', 8, { s: '.pk-give', last: true }, '.pk-between']] },
  { at: '怎么分（两个人）', id: 'pocket-split', gaps: [
    ['头像 → 数字框', 10, '.pks-nums .pk-av', '.pks-num', 'x'], ['数字框 → 圆扣', 20, '.pks-num', '.pks-knob'], ['圆扣 → 快选', 20, '.pks-knob', '.pks-chips button'], ['快选跟快选', 8, '.pks-chips button', nth('.pks-chips button', 1), 'x'],
    ['快选 → 小表', 20, '.pks-chips button', '.pks-sum'], ['小表里：左（字）', 18, '.pks-sum', text('.pks-ends span'), 'left'], ['小表里：右（字）', 18, '.pks-sum', text('.pks-ends b'), 'right'],
  ] },
  { at: '怎么分（三个人以上）', id: 'pocket-split-many', gaps: [['头像 → 名字', 12, '.pks-p .pk-av', text('.pks-n'), 'x'], ['− → 数字', 12, '.pks-step button', { s: '.pks-step em', at: 1, box: true }, 'x'], ['数字 → ＋', 12, { s: '.pks-step em', at: 1, box: true }, nth('.pks-step button', 1), 'x']] },
  { at: '怎么分（只能看）', id: 'pocket-split-look', gaps: [['条中间的缝', 4, '.pks-two > i', nth('.pks-two > i', 1), 'x'], ['条 → 小表', 20, '.pks-two', '.pks-sum']] },
  { at: '付款通知', id: 'pay-notify', gaps: [
    ['上面那条线 → 「这台手机」', 24, { s: TOP + '.nav-page-bar', box: true }, TOP + '.settings-header'], ['「这台手机」→ 卡', 8, TOP + '.settings-header', TOP + '.inset-group'], ['列里：左（字）', 16, TOP + '.inset-group', TOP + '.inset-row-label', 'left'],
    ['卡 → 说明', 8, TOP + '.inset-group', TOP + '.settings-footer'], ['说明跟说明', 8, TOP + '.settings-footer', nth(TOP + '.settings-footer', 1)], ['说明跟说明（第 2、3 句）', 8, nth(TOP + '.settings-footer', 1), nth(TOP + '.settings-footer', 2)],
  ] },
  { at: '首页（几笔等你决定）', id: 'pay-bar', gaps: [
    ['记一笔 → 等你决定', 16, '.home-add', '.pay-bar'], ['页边：等你决定', 16, P, '.pay-bar', 'left'], ['等你决定 → 账单（区跟区）', 32, '.pay-bar', '.home-drawer-title'], ['里面：左（小圆扣）', 12, '.pay-bar', '.pay-mini .bot-skin', 'left'], ['小圆扣 → 字', 12, nth('.pay-mini .bot-skin', 1), '.pay-bar-text', 'x'], ['里面：右（箭头）', 16, '.pay-bar', '.pay-bar > svg', 'right'],
  ] },
  { at: '自动记账（要记吗）', id: 'pay-ask', gaps: [
    ['标题 → 圆扣', 20, M + '.modal-sheet-title', '.pay-bot .bot-skin'], ['圆扣 → 大字', 20, '.pay-bot .bot-skin', '.pay-big'], ['大字 → 小字', 8, '.pay-big', '.pay-small'], ['小字 → 卡', 16, '.pay-small', '.ai-card'], ['页边：卡', 16, P, '.ai-card', 'left'], ['卡里：左（图示）', 16, '.ai-card', '.ai-card .home-row-icon', 'left'], ['卡里：上（图示）', 16, '.ai-card', '.ai-card .home-row-icon', 'top'], ['卡里：右（金额）', 16, '.ai-card', '.ai-card .home-row-amount', 'right'],
    ['图示 → 钮', 16, '.ai-card .home-row-icon', '.ai-btn'], ['卡里：左（要记）', 12, '.ai-card', '.ai-btn', 'left'], ['卡里：下（要记）', 12, '.ai-card', '.ai-btn', 'bottom'], ['要记 → 不用', 8, '.ai-btn', nth('.ai-btn', 1), 'x'], ['卡 → 还有几笔', 16, '.ai-card', '.pay-rest'],
  ] },
  { at: '自动记账（记好了）', id: 'pay', gaps: [
    ['圆扣 → 大字', 20, '.pay-bot .bot-skin', '.pay-big'], ['大字 → 小字', 8, '.pay-big', '.pay-small'], ['小字 → 卡', 16, '.pay-small', '.ai-card'], ['卡里：左（图示）', 16, '.ai-card', '.ai-card .home-row-icon', 'left'], ['卡里：上（图示）', 16, '.ai-card', '.ai-card .home-row-icon', 'top'], ['图示 → 字', 12, '.ai-card .home-row-icon', '.ai-card .home-row-name', 'x'], ['名字 → 小字', 8, '.ai-card .home-row-name', '.ai-card-sub'], ['图示 → 钮', 16, '.ai-card .home-row-icon', '.ai-btn'], ['卡 → 还有几笔', 16, '.ai-card', '.pay-rest'],
  ] },
  { at: '自动记账（油站先扣的）', id: 'pay-fuel', gaps: [
    ['圆扣 → 大字', 20, '.pay-bot .bot-skin', '.pay-big'], ['大字 → 小字', 8, '.pay-big', '.pay-small'], ['小字 → 卡', 16, '.pay-small', '.ai-card'], ['图示 → 钮', 16, '.ai-card .home-row-icon', '.ai-btn'], ['卡里：左（填实际金额）', 12, '.ai-card', '.ai-btn', 'left'], ['卡里：下（填实际金额）', 12, '.ai-card', '.ai-btn', 'bottom'], ['两颗钮中间', 8, '.ai-btn', nth('.ai-btn', 1), 'x'],
  ] },
  { at: '自动记账（填实际金额）', id: 'pay-fuel', state: 'fill', gaps: [
    ['图示 → 金额那格', 16, '.ai-card .home-row-icon', '.pay-amt'], ['卡里：左（金额那格）', 12, '.ai-card', '.pay-amt', 'left'], ['卡里：下（金额那格）', 12, '.ai-card', '.pay-amt', 'bottom'], ['金额那格 → 存', 8, '.pay-amt', '.pay-save', 'x'], ['卡里：右（存）', 12, '.ai-card', '.pay-save', 'right'], ['那格里：左（RM）', 16, '.pay-amt', '.pay-rm', 'left'],
  ] },
  { at: '自动记账（比先扣的多）', id: 'pay-fuel', state: 'fill+over', gaps: [['金额那格 → 那句', 12, '.pay-amt', '.pay-hint'], ['卡里：左（那句）', 16, '.ai-card', '.pay-hint', 'left'], ['卡里：下（那句）', 16, '.ai-card', '.pay-hint', 'bottom']] },
  { at: '自动记账（撤销了）', id: 'pay', state: 'undone', gaps: [['小字 → 没有记那条', 16, '.pay-small', '.ai-undone'], ['那条里：左（字）', 16, '.ai-undone', '.ai-undone-text', 'left'], ['那条里：右（放回去）', 16, '.ai-undone', '.ai-back', 'right'], ['那条 → 还有几笔', 16, '.ai-undone', '.pay-rest']] },
  { at: '欢迎页', id: 'welcome', gaps: [
    ['页边：标志', 20, P, '.wl-badge', 'left'], ['标志 → 字', 12, '.wl-badge', '.wl-name', 'x'], ['页边：大标题', 20, P, text('.login-title-welcome'), 'left'], ['页边：钮', 16, P, '.login-welcome .login-primary', 'left'], ['大标题 → 钮', 32, '.login-title-welcome', '.login-welcome .login-primary'], ['钮 → 小字', 16, '.login-welcome .login-primary', '.login-welcome .login-footnote'],
    ['示范卡里：上（本月结余）', 24, '.wl-card', '.wl-card-label', 'top'], ['示范卡里：左（本月结余）', 24, '.wl-card', '.wl-card-label', 'left'], ['示范卡里：右（圆环）', 24, '.wl-card', { s: '.wl-card', peek: true }, 'right'], ['示范卡里：下（支出）', 24, '.wl-card', nth('.wl-flow-v', 1), 'bottom'], ['本月结余 → 大金额', 8, '.wl-card-label', '.wl-amt-int'], ['大金额 → 收入', 24, '.wl-amt-int', '.wl-flow-k'], ['RM → 大金额', 8, '.wl-amt-cur', '.wl-amt-int', 'x'], ['「收入」→ 金额', 8, '.wl-flow-k', '.wl-flow-v'],
    ['示范列：左（图示）', 12, '.wl-layer-tx1 .wl-tx', '.wl-layer-tx1 .wl-tx-ic', 'left'], ['示范列：图示 → 字', 12, '.wl-layer-tx1 .wl-tx-ic', '.wl-layer-tx1 .wl-tx-name', 'x'], ['示范列：右（金额）', 16, '.wl-layer-tx1 .wl-tx', '.wl-layer-tx1 .wl-tx-amt', 'right'], ['示范列：名字 → 小字', 8, '.wl-layer-tx1 .wl-tx-name', '.wl-layer-tx1 .wl-tx-note'],
  ] },
  { at: '邮箱登录', id: 'login-email', gaps: [
    ['页边：返回', 20, P, '[data-step="email"] .login-back', 'left'],    ['页边：大标题', 20, P, text('[data-step="email"] .login-title'), 'left'], ['页边：说明', 20, P, text('[data-step="email"] .login-sub'), 'left'], ['页边：「邮箱」', 20, P, text('[data-step="email"] .login-label'), 'left'], ['页边：输入框', 16, P, '#login-email', 'left'], ['页边：钮', 16, P, '[data-step="email"] .login-primary', 'left'],
    ['登录 → 说明', 16, '[data-step="email"] .login-title', '[data-step="email"] .login-sub'], ['说明 → 「邮箱」', 24, '[data-step="email"] .login-sub', '.login-label'], ['「邮箱」→ 输入框', 8, '.login-label', '#login-email'], ['输入框 → 「邀请码」', 24, '#login-email', nth('.login-label', 1)], ['「邀请码」→ 输入框', 8, nth('.login-label', 1), '#login-invite'], ['输入框 → 说明', 8, '#login-invite', '.login-field-hint'], ['说明 → 发送验证码', 24, '.login-field-hint', '[data-step="email"] .login-primary'], ['钮 → 小字', 16, '[data-step="email"] .login-primary', '[data-step="email"] .login-footnote'],
  ] },
  { at: '邮箱登录（写错）', id: 'login-email', state: 'error', gaps: [['说明 → 红字', 16, '.login-field-hint', '[data-step="email"] .login-error'], ['页边：红字', 20, P, '[data-step="email"] .login-error', 'left'], ['红字 → 发送验证码', 16, '[data-step="email"] .login-error', '[data-step="email"] .login-primary']] },
  { at: '邮箱登录（有提示）', id: 'login-email', run: SAY('email', 'notice', '验证码过期了，再发一次。'), gaps: [['说明 → 提示', 16, '.login-field-hint', '[data-step="email"] .login-notice'], ['页边：提示', 20, P, '[data-step="email"] .login-notice', 'left'], ['提示 → 发送验证码', 16, '[data-step="email"] .login-notice', '[data-step="email"] .login-primary']] },
  { at: '输入验证码', id: 'login-code', gaps: [
    ['页边：返回', 20, P, '[data-step="code"] .login-back', 'left'], ['页边：六格', 16, P, '.login-cell', 'left'], ['说明 → 六格', 16, '#login-code-desc', '.login-cells'], ['六格 → 几秒后重发', 16, '.login-cells', '.login-resend-text'], ['几秒后重发 → 垃圾邮件', 16, '.login-resend-text', '.login-spam'], ['垃圾邮件 → 登录', 24, '.login-spam', '[data-step="code"] .login-primary'], ['页边：几秒后重发', 20, P, '.login-resend-text', 'left'], ['页边：垃圾邮件', 20, P, '.login-spam', 'left'],
  ] },
  { at: '输入验证码（写错）', id: 'login-code', run: SAY('code', 'error', '验证码不对，再看一次。'), gaps: [['垃圾邮件 → 红字', 16, '.login-spam', '[data-step="code"] .login-error'], ['红字 → 登录', 16, '[data-step="code"] .login-error', '[data-step="code"] .login-primary']] },
  { at: '输入验证码（有提示）', id: 'login-code', run: SAY('code', 'notice', '已经重新发送。'), gaps: [['垃圾邮件 → 提示', 16, '.login-spam', '[data-step="code"] .login-notice'], ['提示 → 登录', 16, '[data-step="code"] .login-notice', '[data-step="code"] .login-primary']] },
];
