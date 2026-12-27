// 间距量测的清单（v5.4）：首页、统计、卡包的卡片、设置和子页、记一笔。gaps.mjs 照这里开画面、量。
// 目标照 v5.3 的规则（.superpowers/sdd/2026-12-26-pocket-new/design 的 sizes.json），只用 4、8、12、16、20、24、32：
//   区跟区 32；有内容的卡四边 24；一列一列的卡左右 16；标题到内容、块跟块 16；图示到字 12；名字到小字、小标题到卡 8；页边 卡和钮 16、直接写在页面上的字 20。
// 钮、分段、日子格、图里的格子和柱子里面的留白是「大小」，不在这里。画面 id 是 screens.mjs 的。
// 一条：[名称, 目标, 上（左）, 下（右）, 方向]；写法见 gaps.mjs 的 gap()。{ s, box: true }＝用元件的框（没有底色、看不见的）。
const P = 'page';
const M = '.modal-sheet ';
const N = '.nav-page ';
const nth = (s, at, more = {}) => ({ s, at, ...more });
const line = (s, at = 1) => ({ s, at, peek: true });
const box = (s) => ({ s, box: true });
const text = (s) => ({ s, text: true }); // 字的左边：有些字（「1」「卡」「设」）自己左边就空 1.5–3，照看得见的边量会差，所以量字的框
const BAR = { s: '.nav-page-bar', box: true };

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
    ['页边：「＋」', 16, P, '.cards-add', 'right'], ['页边：卡', 16, P, '.cards-hero', 'left'], ['页边：「其他几张」', 20, P, '.cards-list-title', 'left'],
    ['眼睛 → 「＋」', 12, '.cards-eye', '.cards-add', 'x'], ['标题 → 分段', 12, '.large-title', '.pk-seg'], ['「＋」→ 分段', 12, '.cards-add', '.pk-seg'], ['分段 → 大卡', 16, '.pk-seg', '.cards-hero'],
    ['大卡里：上', 24, '.cards-hero', '.cards-hero-kicker', 'top'], ['大卡里：左', 24, '.cards-hero', '.cards-hero-name', 'left'], ['大卡里：右（类型）', 24, '.cards-hero', '.cards-hero-type', 'right'],
    ['大卡里：右（我还了）', 24, '.cards-hero', '.cards-pay', 'right'], ['大卡里：下（我还了）', 24, '.cards-hero', '.cards-pay', 'bottom'],
    ['「最先要还」→ 名字', 8, '.cards-hero-kicker', '.cards-hero-name'], ['名字 → 还有几天', 20, '.cards-hero-name', '.cards-hero-status'], ['还有几天 → 金额', 16, '.cards-hero-status', '.cards-hero-amt'], ['金额 → 每月几号', 8, '.cards-hero-amt', '.cards-hero-rule'],
    ['底边 → 其他几张（区跟区）', 32, { s: '.cards-hero-wrap', peek: true }, '.cards-list-title'], ['其他几张 → 第一列', 8, '.cards-list-title', '.card-row'], ['列跟列', 8, '.card-row', nth('.card-row', 1)],
    ['列里：左（图示）', 12, '.card-row', '.card-row-ic', 'left'], ['列里：上（还有几天）', 12, '.card-row', '.card-row-status', 'top'], ['列里：右（我还了）', 16, '.card-row', '.card-row-pay', 'right'], ['列里：下（我还了）', 12, '.card-row', '.card-row-pay', 'bottom'],
    ['图示 → 字', 12, '.card-row-ic', '.card-row-name', 'x'], ['名字 → 小字', 8, '.card-row-name', '.card-row-sub'], ['还有几天 → 我还了', 8, '.card-row-status', '.card-row-pay'],
  ] },
  { at: '设置', id: 'settings', gaps: [
    ['页边：卡', 16, P, '.inset-group', 'left'], ['页边：区标题', 20, P, text('.settings-header'), 'left'], ['页边：说明', 20, P, '.settings-footer', 'left'],
    ['大标题 → 第一张卡', 16, '.large-title', '.inset-group'], ['卡 → 下一区标题（区跟区）', 32, '.inset-group', '.settings-header'], ['区标题 → 卡', 8, '.settings-header', nth('.inset-group', 1)],
    ['卡 → 说明', 8, nth('.inset-group', 1), '.settings-footer'], ['说明 → 下一区标题（区跟区）', 32, '.settings-footer', nth('.settings-header', 1)],
    ['列里：左（字）', 16, nth('.inset-group', 1), nth('.inset-row-label', 1), 'left'], ['列里：右（版本）', 16, nth('.inset-group', 6), { s: '.inset-row-detail', last: true }, 'right'],
    ['字 → 细线', 20, nth('.inset-row-label', 1), line('.inset-group .inset-row + .inset-row', 0)], ['字 → 箭头', 16, '.inset-row-detail', '.inset-row-chevron', 'x'],
  ] },
  { at: '外观', id: 'appearance', gaps: [
    ['上面那条线 → 手机图', 16, BAR, `${N}.appearance-thumb.is-shown .appearance-frame`], ['手机图 → 字', 8, `${N}.appearance-thumb.is-shown .appearance-frame`, `${N}.appearance-thumb-label`],
    ['字 → 卡', 24, `${N}.appearance-thumb-label`, `${N}.inset-group`], ['列里：左（字）', 16, `${N}.inset-group`, `${N}.inset-row-label`, 'left'], ['卡 → 说明', 8, `${N}.inset-group`, `${N}.settings-footer`],
  ] },
  { at: '分类', id: 'categories', gaps: [
    ['上面那条线 → 分段', 16, BAR, `${N}.segmented`], ['分段 → 卡', 16, `${N}.segmented`, `${N}.inset-group`], ['列里：左（图示）', 16, `${N}.inset-group`, `${N}.home-row-icon`, 'left'], ['列里：上（图示）', 8, `${N}.inset-group`, `${N}.home-row-icon`, 'top'],
    ['图示 → 字', 12, `${N}.home-row-icon`, `${N}.cat-row-name`, 'x'], ['图示 → 细线', 8, `${N}.home-row-icon`, line(`${N}.cat-row .cat-row-main`)], ['卡 → 说明', 8, `${N}.inset-group`, `${N}.settings-footer`], ['页边：说明', 20, P, `${N}.settings-footer`, 'left'],
  ] },
  { at: '编辑分类', id: 'category-editor', gaps: [
    ['标题 → 名字那格', 20, `${M}.modal-sheet-title`, `${M}.entry-card`], ['名字：左', 16, `${M}.entry-card`, `${M}.cat-name-input`, 'left'], ['名字那格 → 「图示」', 24, `${M}.entry-card`, `${M}.entry-section-label`],
    ['「图示」→ 卡', 8, `${M}.entry-section-label`, `${M}.cat-card`], ['卡里：上', 16, `${M}.cat-card`, `${M}.cat-tile-icon`, 'top'], ['图示跟图示（上下）', 16, `${M}.cat-tile-icon`, nth(`${M}.cat-tile-icon`, 4)], ['卡里：下', 16, `${M}.cat-card`, { s: `${M}.cat-tile-icon`, last: true }, 'bottom'],
    ['卡 → 删除分类', 16, `${M}.cat-card`, `${M}.entry-delete`],
  ] },
  { at: '关键词', id: 'keywords', gaps: [
    ['上面那条线 → 新增', 16, BAR, `${N}.kw-add`], ['新增 → 清单', 16, `${N}.kw-add`, `${N}.kw-list`], ['列里：左（字）', 16, `${N}.kw-list`, `${N}.kw-row-name`, 'left'], ['分类图示 → 字', 8, `${N}.kw-cat-icon`, `${N}.kw-cat-name`, 'x'],
    ['清单 → 说明', 8, `${N}.kw-list`, `${N}.settings-footer`],
  ] },
  { at: '编辑关键词', id: 'keyword-editor', gaps: [
    ['标题 → 「关键词」', 24, `${M}.modal-sheet-title`, `${M}.entry-section-label`], ['「关键词」→ 卡', 8, `${M}.entry-section-label`, `${M}.entry-card`], ['字：左', 16, `${M}.entry-card`, `${M}.kw-input`, 'left'], ['卡 → 说明', 8, `${M}.entry-card`, `${M}.settings-footer`],
    ['说明 → 分段', 16, `${M}.settings-footer`, `${M}.segmented`], ['分段 → 「分类」', 24, `${M}.segmented`, nth(`${M}.entry-section-label`, 1)], ['「分类」→ 卡', 8, nth(`${M}.entry-section-label`, 1), `${M}.cat-card`], ['卡 → 删除关键词', 16, `${M}.cat-card`, `${M}.entry-delete`],
  ] },
  { at: 'TNG 自动记账', id: 'tng', gaps: [
    ['上面那条线 → 卡', 16, BAR, `${N}.info-card`], ['卡里：左（字）', 16, `${N}.info-card`, `${N}.info-para`, 'left'], ['卡里：上（字）', 16, `${N}.info-card`, `${N}.info-para`, 'top'], ['卡里：下（字）', 16, `${N}.info-card`, { s: `${N}.info-para`, last: true }, 'bottom'],
    ['段跟段', 16, `${N}.info-para`, nth(`${N}.info-para`, 1)], ['卡 → 下一张卡', 24, `${N}.info-card`, `${N}.inset-group`], ['卡 → 说明', 8, `${N}.inset-group`, `${N}.settings-footer`], ['说明 → 下一张卡', 24, `${N}.settings-footer`, nth(`${N}.inset-group`, 1)],
    ['列里：左（字）', 16, `${N}.inset-group`, `${N}.inset-row-label`, 'left'], ['列里：右（开关）', 16, `${N}.inset-group`, `${N}.tng-switch`, 'right'],
  ] },
  { at: 'Apple Pay 自动记账', id: 'applepay', gaps: [
    ['上面那条线 → 卡', 16, BAR, `${N}.info-card`], ['卡里：上（字）', 16, `${N}.info-card`, `${N}.info-para`, 'top'], ['段跟段', 16, `${N}.info-para`, nth(`${N}.info-para`, 1)], ['卡 → 「快捷指令怎么设」（区跟区）', 32, `${N}.inset-group`, `${N}.settings-header`], ['「快捷指令怎么设」→ 卡', 8, `${N}.settings-header`, { s: `${N}.info-card`, last: true }],
  ] },
  { at: '卡包到期提醒', id: 'remind', gaps: [
    ['上面那条线 → 「发到哪里」', 24, BAR, `${N}.settings-header`], ['「发到哪里」→ 卡', 8, `${N}.settings-header`, `${N}.inset-group`], ['卡 → 发一则测试通知', 16, `${N}.inset-group`, nth(`${N}.inset-group`, 1)],
    ['卡 → 「这台手机」（区跟区）', 32, nth(`${N}.inset-group`, 1), nth(`${N}.settings-header`, 1)], ['卡 → 说明', 8, nth(`${N}.inset-group`, 2), `${N}.settings-footer`], ['说明跟说明', 8, `${N}.settings-footer`, nth(`${N}.settings-footer`, 1)],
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
];
