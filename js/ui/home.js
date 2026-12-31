// 首页：月份切换「‹ 2026 年 12 月 ›」、该月结余卡（眼睛隐藏金额 + 右下圆环）、「记一笔」、那天的账单（左滑删除 + 撤销）。
// v3.8（用户 2026-12-01）：只显示「正在看的月份」，月份与统计页共用（viewMonth）；打开 App 默认本月。
// 用户 2026-12-22：账单列表只显示「正在看的那天」（也在 viewMonth），上面一排日子可以换；结余卡、圆环照旧算整个月。
// 注意：entry-sheet.js 必须静态导入，openEntrySheet 必须在点击事件里同步呼叫（不能先 await），
// iOS 才会在金额框 focus() 时弹出键盘。
//
// 无障碍删除路径：每一列的红色「删除」按钮一直在 DOM 里（排在列内容之后），
// 键盘 Tab / VoiceOver 都能直接到达并启动，不必左滑；键盘焦点落在它上面时，该列自动滑开露出按钮。
import { h } from './dom.js';
import { icon, rowIconAttr } from './icons.js';
import { openEntrySheet } from './entry-sheet.js';
import { openCategoriesPage } from './categories-page.js';
import { showToast, deletedToastText } from './toast.js';
import { messageDialog } from './dialogs.js';
import { depth, whenIdle, onDepthChange, isIdle } from './nav.js';
import {
  rollTo, animate, fade, cancelAnims, reducedMotion, shouldAnimateCard, takeFloats, takeSavedForList, peekSaved,
  markUndo, peekUndo, clearUndo, DUR,
  EASE_OUT, snapshotTops, playFlip, playEnter,
} from './motion.js';
import { summarizeMonth, groupByDate } from '../stats.js';
import { formatRM } from '../money.js';
import { todayLocal, monthOf, shiftMonth, formatDay, recordedTime } from '../dates.js';
import { mountMonthSwitch, createMonthSlide } from './month-switch.js';
import { mountDayStrip } from './day-strip.js';
import { ringView, mountRing, ringAnimMode } from './ring.js';
import { measureVisible, playStagger } from './stagger.js';
import { attachSpotlight } from './spotlight.js';
import { onHiddenChange, setHiddenAll } from './hidden-sync.js';
import { createBot } from './bot.js';
import { mountPayBar } from './pay-bar.js';

const PAGE = 200;            // 一次显示的笔数
const AWAY_MS = 10 * 60 * 1000;   // 离开 App 超过这么久，回来就回今天
const ACTION_W = 80;         // 「删除」按钮宽度
const OPEN_MIN = 40;         // 放开时滑超过这个距离 → 停在打开
const FULL_RATIO = 0.6;      // 滑过列宽 60% → 直接删除
const LOCK_DIST = 10;        // 判断方向前要移动的距离
const LOST_GRACE = 150;      // 失去 pointer capture 后等多久才当作手势中断（ms）
// 账单卡按下反馈（设计 §5.3，用户 2026-12-02 真机定）
const PRESS_DELAY = 90;      // 按下多久才显示（ms）：iOS 原生列表也是这样，从卡片上开始捲动不会闪一下
const PRESS_FLASH = 120;     // 快点（还没到 PRESS_DELAY 就放开、手指没移动）时闪一下多久（ms）
const SCROLL_QUIET = 150;    // 离最后一次捲动不到这么久就按下＝轻点停住惯性捲动 → 这一下不按（ms）
const PRESS_SLOP = 8;        // 按住时手指移动超过这个距离 → 收起（px）
const SCROLL_MARK_TTL = 100; // 首页重画自己还原捲动位置时留的记号多久作废（ms）：scroll 事件下一帧就到，没来就当没这回事

/** 结余数字拆成整数与「.角」；负数在整数前加 U+2212（「RM」另外显示）。 */
export function balanceParts(minor) {
  const [i, f] = formatRM(minor, { sign: 'none' }).slice(3).split('.');
  return { sign: minor < 0 ? '\u2212' : '', int: i, dec: `.${f}` };
}

/** 依整数部分字元数（含 U+2212 与逗号，不含「RM」）决定大数字缩级：≤5 → ''，6–9 → is-long，≥10 → is-xlong。 */
export function balanceSizeClass(minor) {
  const { sign, int } = balanceParts(minor);
  const n = sign.length + int.length;
  return n >= 10 ? 'is-xlong' : n >= 6 ? 'is-long' : '';
}

/** 账单列的图示种类：TNG 自动记的账（via 'tng'）→ 'tng'（TNG App 图标）；其他 via 值照分类：
 *  有效分类 → 'cat'，已删除 / 未分类 → 'muted'（跟 rowIconAttr 为 null 一致）。 */
export function rowIconKind(tx, cat) {
  if (tx && tx.via === 'tng') return 'tng';
  return rowIconAttr(cat) === null ? 'muted' : 'cat';
}

// ---------- 图标左上角的小标签（小轮 B，用户 2026-12-21 选「样子 2」） ----------
/** 这一笔是怎么记进来的：TNG／Apple Pay 自动记的（via）→ 'auto'；bot 打字、截图记的，和 App 的 AI 记账 → 'ai'；
 *  自己在 App 记的、不认得的 → null（不标，不要猜）。只看 via、source，改了分类、金额也不变。 */
export function rowTag(tx) {
  if (!tx) return null;
  if (tx.via) return tx.via === 'tng' || tx.via === 'applepay' ? 'auto' : null;
  return tx.source === 'bot' ? 'ai' : null;
}

/**
 * 标签要画的内容（纯函数）；null → 不标。自动记的一律标「自动」，不看标题（用户 2026-12-22）。
 * sr：读屏在名称前面念的那句（标签自己 aria-hidden）；分类名已经有「自动」的不再念 → null。
 */
export function rowTagView(tx, name) {
  const kind = rowTag(tx);
  if (!kind) return null;
  if (kind === 'ai') return { kind, text: 'AI', sr: 'AI 记账，' };
  return { kind, text: '自动', sr: name.includes('自动') ? null : `${tx.via === 'tng' ? 'TNG' : 'Apple Pay'} 自动记账，` };
}

// 内建的两个自动分类（supabase/functions/auto-notify 的 AN_CAT_NAME、AN_AP_CAT_NAME）→ 列上的短标题
const AUTO_TITLES = new Map([['TNG 自动', 'TNG'], ['Apple Pay 自动', 'Apple Pay']]);
/** 列上看到的标题：旁边已经标「自动」的，内建分类名不再写一次「自动」；其他照旧全名。只改列上的字，分类名、资料都不动。 */
export function rowTitle(tx, name) {
  return (rowTag(tx) === 'auto' && AUTO_TITLES.get(name)) || name;
}

/** 一列的共用部分（首页、Pocket 明细）：name 全名；mark 图标＋小标签；sr 名称前面读屏念的那句（没有＝null）；title 名称那格的内容。 */
export function rowParts(tx, cat) {
  const name = cat ? cat.name : '未分类';
  const kind = rowIconKind(tx, cat); // tng → TNG App 图标；muted → 灰色（已删除 / 未分类）
  // TNG 图标纯装饰（alt 空、格子 aria-hidden），读屏靠名称前面 rowTagView 给的那句
  const iconEl = kind === 'tng'
    ? h('span', { class: 'home-row-icon is-tng', 'aria-hidden': 'true' },
      h('img', { src: './icons/tng-ewallet.jpg', alt: '', width: 40, height: 40, decoding: 'async' }))
    : h('span', { class: `home-row-icon${kind === 'muted' ? ' is-muted' : ''}`, 'data-icon': rowIconAttr(cat) }, icon(cat ? cat.icon : 'other', 22));
  // 小标签：跟图标包在同一层、浮在左上角（TNG 图标那格会裁圆角，不能放里面）；只是给眼睛看的，读屏念名称前面那句
  const tag = rowTagView(tx, name);
  const title = rowTitle(tx, name);   // 缩短了的，后面补一段读屏字：听到的还是整个分类名
  const tagEl = tag ? h('span', { class: `home-row-tag is-${tag.kind}`, 'aria-hidden': 'true' }, tag.text) : null;
  return {
    name,
    mark: tagEl ? h('span', { class: 'home-row-mark' }, iconEl, tagEl) : iconEl,
    sr: tag && tag.sr ? h('span', { class: 'sr-only' }, tag.sr) : null,
    title: [title, title !== name ? h('span', { class: 'sr-only' }, name.slice(title.length)) : null],
  };
}

/** 这笔支出放在哪个 Pocket（名字）；没放、收入、清单里没有的 → null。 */
export function pocketNameOf(store, tx) {
  const p = tx.kind === 'expense' && tx.pocket_id ? store.pocketById(tx.pocket_id) : null;
  return p ? p.name : null;
}

/** 首页列的第二行：Pocket 名字＋备注；都没有 → null。 */
export function rowNote(tx, pocket) {
  if (!pocket) return tx.note ? h('span', { class: 'home-row-note' }, tx.note) : null;
  return h('span', { class: 'pk-hn' },
    h('span', { class: 'pk-hn-n' }, h('span', { class: 'sr-only' }, '在 Pocket '), pocket),
    tx.note ? h('span', { class: 'pk-hn-t' }, tx.note) : null);
}

/** 卡片里收入 / 支出金额：字串 ≥13 字元（RM 999,999.99 起）缩一级字。 */
export function flowSizeClass(minor) {
  return formatRM(minor, { sign: 'none' }).length >= 13 ? 'is-small' : '';
}

// ---------- 眼睛：隐藏金额 ----------
// 状态只存在这台装置（localStorage），不上传；读写失败（私密模式、被停用）一律当作「显示」。
export const HIDE_KEY = 'jizhang.hideAmounts';
export const MASK = '\u2022\u2022\u2022\u2022'; // ••••

/** 读隐藏状态。storage 由呼叫端传入（Node 测试不碰 localStorage）。 */
export function readHidden(storage) {
  try { return storage?.getItem(HIDE_KEY) === '1'; } catch { return false; }
}

/** 存隐藏状态：隐藏 → '1'；显示 → 删掉这个键。 */
export function writeHidden(storage, hidden) {
  try {
    if (hidden) storage?.setItem(HIDE_KEY, '1');
    else storage?.removeItem(HIDE_KEY);
  } catch { /* 存不了就只在这次开启时有效 */ }
}

/** 拿到 localStorage；取用本身就可能 throw（Safari 停用网站资料时）。 */
export function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

const STACK_IN_CLASS = 'is-stack-in';
const STACK_IN_NAME = 'stack-in';     // css @keyframes stack-in
// 保险（事件没来也照样拿掉）：米色那张（::after）延迟 330＋420＝750ms 播完，再留真机晚开始的余裕（裁定 12d-3）。
// 从加 class 算；Chrome 量到加 class 到米色播完约 784ms，iPhone 的 View Transition 里动画可能更晚开始，太短会让米色那张中途跳回原位；
// 太长的代价只有「动画事件都没来、又在 1.5 秒内切走再回首页」时重播一次
const STACK_IN_SAFETY_MS = 1500;

/**
 * 开场播完、露出首页那一次：结余卡后面两张（.home-card-wrap::before 青、::after 米）依序从卡片下面滑上来（第 6 件 Task 12d，
 * 手机样品 renderHome(true) 的 p1／p2；动画写在 css .home-card-wrap.is-stack-in::before／::after）。
 * app.js 只在 splashExitHome 给 { reveal: true } 时呼叫，传首页那个 wrap。
 * class 不能在 splashExitHome 结束时拿（开场 0.18 秒就淡完，米色那张还没播完会跳回原位），也不能一直留着（首页藏起来再显示，
 * CSS 动画会重播）：米色那张的 stack-in 播完（animationend）或被取消（animationcancel，例如切到别页、首页 hidden），
 * 或保险计时先到，就拿掉 class，监听与计时一起清掉。class 已经在（还在播）→ 不再挂一次。
 */
export function playStackIn(wrap, { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  if (!wrap || wrap.classList.contains(STACK_IN_CLASS)) return;
  let timer = null;
  const done = () => {
    wrap.removeEventListener('animationend', onAnim);
    wrap.removeEventListener('animationcancel', onAnim);
    clearTimer(timer);
    wrap.classList.remove(STACK_IN_CLASS);
  };
  // 只认 wrap 自己的 ::after（子孙的动画事件会冒泡上来；青色那张 ::before 比米色早 70ms 播完）
  function onAnim(e) {
    if (e.target === wrap && e.pseudoElement === '::after' && e.animationName === STACK_IN_NAME) done();
  }
  wrap.addEventListener('animationend', onAnim);
  wrap.addEventListener('animationcancel', onAnim);
  timer = setTimer(done, STACK_IN_SAFETY_MS);
  wrap.classList.add(STACK_IN_CLASS);
}

/**
 * 结余卡要显示的内容（纯函数）。
 * 隐藏时：数字都换成 ••••，负号、缩级 class 也拿掉（不能从大小或正负看出金额），读屏读「已隐藏」。
 * ring：右下圆环要画的内容（ringView 的结果，改版 C §5.4）；读屏句子是 ring.label。
 *   隐藏时一律是固定的隐藏圆环（「支出已超过收入」「还没有收入」本身就会透露结余正负），
 *   所以卡上「支出已超过收入」那行看 ring.mode === 'over'：只有超支且没隐藏才显示（字看 overNoteText）。
 *   s.prevIncome（可以没有，当 0）：上个月收入，updateCard 只在看本月时放；上个月收入有 RM 100 以上、本月收入不到它的一半
 *   （本月 0 也算）时圆环按它算（第一批 Task 6d、6g；门槛在 ring.js 的 ringView）。
 */
export function cardView(s, hidden, word = '本月') {
  if (hidden) {
    const flow = { text: `RM ${MASK}`, sr: '已隐藏', cls: '' };
    return {
      sign: '', int: MASK, dec: '', sizeCls: '', balSr: '已隐藏', income: flow, expense: { ...flow },
      ring: ringView(0, 0, true),
    };
  }
  const bp = balanceParts(s.balance);
  const flow = (v) => {
    const text = formatRM(v, { sign: 'none' });
    return { text, sr: text, cls: flowSizeClass(v) };
  };
  return {
    sign: bp.sign, int: bp.int, dec: bp.dec, sizeCls: balanceSizeClass(s.balance),
    balSr: formatRM(s.balance), income: flow(s.income), expense: flow(s.expense),
    ring: ringView(s.income, s.expense, false, word, s.prevIncome || 0),
  };
}

/** 卡上超支那行的字（ring 是 cardView 的 ring）：按上个月收入算时说「上月收入」。字用户 12-14 定稿（第一批 Task 6d；问题第 4 题）。 */
export function overNoteText(ring) {
  return ring.base === 'prev' ? '支出已超过上月收入' : '支出已超过收入';
}

// ---------- 账单列金额、每天小计也跟着眼睛藏（第一批 Task 6e，圆环眼睛设计二；用户答 C3） ----------
// 藏着时一律「RM ••••」：不带正负号、不用收入的颜色（同结余卡：不能从正负、颜色看出）；
// 读屏照结余卡收入／支出（flowValue）的做法：看得到的字 aria-hidden，旁边 .sr-only 念 sr（藏着时念「已隐藏」，不念圆点）。

/** 账单列金额那一格：text 看得到的字、cls 整个 class、sr 读屏字。显示时跟原本一样（收入「+RM x」绿字、支出「−RM x」）。 */
export function rowAmountView(tx, hidden) {
  if (hidden) return { text: `RM ${MASK}`, cls: 'home-row-amount', sr: '已隐藏' };
  const income = tx.kind === 'income';
  const text = income ? formatRM(tx.amount_minor, { sign: 'always' }) : formatRM(-tx.amount_minor);
  return { text, cls: income ? 'home-row-amount is-income' : 'home-row-amount', sr: text };
}

/** 每天标题右边的小计（netMinor 是那天收入减支出）：显示时正数带「+」、负数「−」、0 不带；藏着时「RM ••••」。 */
export function dayNetView(netMinor, hidden) {
  if (hidden) return { text: `RM ${MASK}`, sr: '已隐藏' };
  const text = formatRM(netMinor, { sign: 'always' });
  return { text, sr: text };
}

/** 左滑删除钮的读屏名字：显示时「删除 午餐 −RM 18.50」（amountText 是显示时的金额字），藏着时「删除 午餐，金额已隐藏」。 */
export function rowDeleteLabel(name, amountText, hidden) {
  return hidden ? `删除 ${name}，金额已隐藏` : `删除 ${name} ${amountText}`;
}

/** 记账后卡片上飘出的字：收入「+RM x」、支出「−RM x」（U+2212）。 */
export function floatText(tx) {
  return tx.kind === 'income'
    ? formatRM(tx.amount_minor, { sign: 'always' })
    : formatRM(-tx.amount_minor);
}

/** 一次记了好几笔（AI 记账一句好几笔）：飘加起来的。没有、刚好抵掉回 null。 */
export function floatSum(txs) {
  const net = txs.reduce((a, tx) => a + (tx.kind === 'income' ? tx.amount_minor : -tx.amount_minor), 0);
  return net === 0 ? null : { kind: net > 0 ? 'income' : 'expense', amount_minor: Math.abs(net) };
}

/** 列表重画后，新出现的列要不要从上方滑入：只有资料变动（不是首次、显示更多、从背景回来）。 */
export function flipEnterable(reason, first) {
  return !first && reason === 'data';
}

/** 重画原因合并：'data'（资料变动，会动画）优先，其余保留先来的。 */
export function mergeReason(pending, reason) {
  return pending === 'data' || reason === 'data' ? 'data' : (pending || reason);
}

/**
 * 本机刚存后列表的进场目标（v2.3.1：储存不补位，只让新的那笔进场）。
 * added：[{ rowKey, dayKey }]；dayKey 是这次新出现的日期区块 → 动区块（同一个只动一次），否则动那一列。
 */
export function enterTargets(added, newDays) {
  const out = [];
  for (const { rowKey, dayKey } of added) {
    const key = newDays.has(dayKey) ? dayKey : rowKey;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * 把 current（key 顺序）变成 next 的操作（纯函数）。
 * remove：current 有、next 没有；moves：依 next 顺序，位置上不是它时 [key, beforeKey|null]（null = 放最后）。
 * 已在正确位置的不动；顶端或中间插入只动一个（一个 key 往下搬过 N 个邻居会变 N 次，实际几乎遇不到）。
 */
export function reconcile(current, next) {
  const want = new Set(next);
  const remove = current.filter((k) => !want.has(k));
  const cur = current.filter((k) => want.has(k));
  const moves = [];
  next.forEach((key, i) => {
    if (cur[i] === key) return;
    moves.push([key, cur[i] === undefined ? null : cur[i]]);
    const j = cur.indexOf(key, i);
    if (j >= 0) cur.splice(j, 1);
    cur.splice(i, 0, key);
  });
  return { remove, moves };
}

/**
 * 让 container 的子节点变成 next（key = data-flip），只搬需要搬的。elOf(key) → 现在代表这个 key 的节点。
 * 先拿掉「不是 elOf(key) 的旧节点」（没有 key 的空列表提示、删除后撤销留下的透明旧列）。
 */
export function syncChildren(container, next, elOf) {
  for (const el of [...container.children]) if (elOf(el.dataset.flip) !== el) el.remove();
  const live = [...container.children];
  const { remove, moves } = reconcile(live.map((el) => el.dataset.flip), next);
  for (const k of remove) elOf(k).remove();
  for (const [k, before] of moves) container.insertBefore(elOf(k), before === null ? null : elOf(before));
}

/**
 * 「之前」的位置里拿掉已不在 rows 的列（删除后重画被延后、又按撤销时，DOM 里还留着透明旧列）：
 * 不拿掉的话，复原的新列会被当成「没动」而直接出现，不会滑入。日期区块（d…）保留。
 */
export function pruneBefore(before, hasRow) {
  for (const k of [...before.keys()]) if (k.startsWith('t') && !hasRow(k.slice(1))) before.delete(k);
  return before;
}

/** 这次画出、上一次没有的日期区块（判断新区块；不能靠「之前量到的位置」）。 */
export function newDayKeys(days, lastDays) {
  return new Set([...days].filter((d) => !lastDays.has(d)));
}

/**
 * 结余卡要不要先画（v2.3.1）：没有浮层、又有还没画上去的变动 → 卡片马上画，列表照旧等退场播完。
 * 只有换月份（'month'）不先画：卡片要跟滑进来的内容一起换（v3.8，审核 Minor 2）。
 */
export function paintCardEarly({ depth: d, pendingReason }) {
  return d === 0 && pendingReason !== null && pendingReason !== 'month';
}

/** 有还没画上去的变动（面板正在退场、首页延后重画）时不处理点列：列上还是旧资料。 */
export function rowTapAllowed(pendingReason) {
  return pendingReason === null;
}

/**
 * 账单卡按下反馈能不能启动（设计 §5.3）：这一下是为了关别列（closingGesture）、这列删除中、
 * 这列自己滑开着（点一下只是关它）→ 都不缩。不看 openRow 是否为空：document capture 阶段已先把别列关掉。
 */
export function pressAllowed({ closingGesture, deleting, selfOpen }) {
  return !closingGesture && !deleting && !selfOpen;
}

/**
 * 这个 scroll 事件是不是首页重画自己还原捲动位置造成的（纯函数，Task 18 C5）：render 呼叫 window.scrollTo 前
 * 记下 mark＝{ y 目标位置, at 时间 }；事件当下 scrollY 刚好等于目标、离记下不超过 SCROLL_MARK_TTL → 是自己捲的，
 * 不算「刚捲动过」（不然重画后马上按卡片会没反应）。位置对不上（使用者同一帧也在捲、目标超出可捲范围被夹住）一律当成真的捲动。
 */
export function isOwnScroll(mark, y, now) {
  return !!mark && y === mark.y && now - mark.at <= SCROLL_MARK_TTL;
}

/** 眼睛按钮的读屏标签与图示：标签说「按了会怎样」。 */
export function eyeButtonState(hidden) {
  return hidden ? { label: '显示金额', icon: 'eye-off' } : { label: '隐藏金额', icon: 'eye' };
}

// 比例线文案 meterText 搬到 ring.js（圆环也用；home.js 会 import ring.js，放这里会互相 import），这里转出，旧的 import 照样能用。
export { meterText } from './ring.js';

/** 抽屉标题右侧：那一天的记录数。 */
export function countText(n) {
  return `共 ${n} 笔`;
}

const monthNum = (month) => Number(month.slice(5));

/** 结余卡标题：本月「本月结余」，其他月「11 月结余」（年份在切换器上）。 */
export function cardLabelText(month, cur) {
  return month === cur ? '本月结余' : `${monthNum(month)} 月结余`;
}

/** 卡片里「还没有收入」那句用的字：本月「本月」、其他月「11 月」。 */
function cardWordOf(month, cur) {
  return month === cur ? '本月' : `${monthNum(month)} 月`;
}

/** 整个月没账（别的月份；这个月一律看今天，用 emptyDayText）：以前的月份教怎么补记；未来的月份只说没有记账。 */
export function emptyText(month, cur) {
  return { title: `${monthNum(month)} 月没有记账`, sub: month < cur ? '要补记的话，先点上面的日子，再点「记一笔」' : '' };
}

/** 那一天没有账（「记一笔」就记在那排亮着的那天）。 */
export function emptyDayText(day, today) {
  if (day === today) return { title: '今天还没记账', sub: '点上面的「记一笔」就好' };
  return { title: '这天还没记账', sub: '点上面的「记一笔」，就记在这天' };
}

/** ids 从最后一个往前找第一个在 txs 里的，回它的日子；都找不到 → null。 */
export function jumpDay(ids, txs) {
  for (let i = ids.length - 1; i >= 0; i--) {
    const tx = txs.find((t) => t.id === ids[i]);
    if (tx) return tx.occurred_on;
  }
  return null;
}

/**
 * 存好一笔（或撤销删除）后要跳到哪个月（纯函数）：那一笔照 jumpDay 找；
 * 它的月份不是正在看的月份就回那个月份，否则（同月、都找不到）回 null。
 */
export function jumpTarget(ids, txs, month) {
  const day = jumpDay(ids, txs);
  return day === null || monthOf(day) === month ? null : monthOf(day);
}

/**
 * 跳月的决定（纯函数）：savedIds 本机刚存的、undoId 刚按撤销的（排最后、优先）、txs 全部交易、month 正在看的月份。
 * 回 { target 要跳到的月份或 null, undoHit 撤销那笔已写进去就是它的 id（呼叫端要清掉标记）否则 null }。
 */
export function jumpPlan({ savedIds, undoId, txs, month }) {
  const target = jumpTarget(undoId ? [...savedIds, undoId] : savedIds, txs, month);
  const undoHit = undoId && txs.some((t) => t.id === undoId) ? undoId : null;
  return { target, undoHit };
}

/**
 * 列表重画的动画（纯函数）：'flip' 量位置补位、'enter' 只让本机刚存的那笔进场、'none' 不动。
 * 月份变了（自己按、另一页通知、跳月、被上限拉回）一律不补位：旧月份的位置没有意义（审核 I-5）。
 */
export function listAnim({ reason, first, localSize, monthChanged }) {
  if (first) return 'none';
  if (monthChanged) return localSize > 0 ? 'enter' : 'none';
  if (!flipEnterable(reason, first)) return 'none';
  return localSize > 0 ? 'enter' : 'flip';
}

/**
 * 这次重画要不要让账单列表错开进场（改版 C §6.4，纯函数）：flag 是首页的进场旗标（第一次画出首页、自己按 ‹ ›、
 * 切回首页会重画时才设），reason 是合并后的重画原因。旗标 true 而且是资料变动、换月份、切回首页才跑；
 * 显示更多、背景回来（延后时先来的是它们）不跑，列表直接出现。首页藏着、listAnim 不是 none 由呼叫端另外挡。
 */
export function takeStagger(flag, reason) {
  return flag === true && (reason === 'data' || reason === 'month' || reason === 'enter');
}

/** openAi({ day, homeBot })：打开 AI 记账的面板，在点击里同步呼叫；没给就没有圆扣。 */
export function mountHome(root, store, { viewMonth, storage = defaultStorage(), openAi = null, asks = null, openPay = null } = {}) {
  let today = todayLocal();
  let view = viewMonth.resolve(store.transactions());   // { month 正在看的月份, cur 本月, max › 的上限 }
  let lastMonth = null;   // 列表上次画的月份（判断月份变了没）
  let cardMonth = null;   // 卡片上次画的月份（月份变了数字不滚）
  let cardWord = '本月';  // 卡片「还没有收入」那句用的字
  // 有没有「本机刚存／刚撤销」的那笔在别的月份（有的话卡片不先画，等列表一起换）
  function jumpPending() {
    const all = store.transactions();
    return jumpPlan({ savedIds: peekSaved(), undoId: peekUndo(), txs: all, month: viewMonth.resolve(all).month }).target !== null;
  }
  let shown = PAGE;
  let openRow = null;          // 目前滑开的列 record
  // 这次按下是用来关闭滑开的列 → 接着的 click 不打开 sheet。
  // 用时间窗而非一直留着的旗标：iOS 的 click 可能在 pointerup 之后另一个 task 才到，
  // 但也不能让旗标残留到之后的键盘操作。
  let closingGesture = false;
  let swallowClickUntil = 0;
  const CLICK_WINDOW = 500;
  const rows = new Map();      // id → record { id, tx, el, content, del, sig, offset, amt, name }
  let order = [];              // 目前画出来的列 id（由上到下）
  let openScrollY = 0;         // 列滑开时的 scrollY；只有真的滚离这个位置才关闭
  // 记一笔里的「＋ 新增」：叠一层分类管理子画面，新增后回到记一笔并选中新分类
  const onAddCategory = ({ kind, select, refocus }) => openCategoriesPage(store, {
    kind, from: 'entry', onPicked: select, restoreFocus: refocus,
  });

  // ---------- 静态骨架 ----------
  // 结余卡（改版 C 柠檬卡）：后面叠的两张是 .home-card-wrap::before／::after（在卡片后面；平常静态，开场退掉那次由 app.js 叫 playStackIn 滑上来）
  // 视觉上拆成三段（aria-hidden），读屏读完整金额（.sr-only）；隐藏金额时读屏读「已隐藏」
  // 隐藏状态在第一次 render 之前就读好，启动时金额不会先闪一下
  let hidden = readHidden(storage);
  let lastSummary = null;
  const balSr = h('span', { class: 'sr-only' });
  const balInt = h('span', { class: 'home-balance-int', 'aria-hidden': 'true' });
  const balDec = h('span', { class: 'home-balance-dec', 'aria-hidden': 'true' });
  const balSign = h('span', { class: 'home-balance-sign', 'aria-hidden': 'true' });
  const balanceEl = h('p', { class: 'home-balance' },
    balSr, balSign, h('span', { class: 'home-balance-cur', 'aria-hidden': 'true' }, 'RM'), balInt, balDec);
  // 收入 / 支出：看得到的字 aria-hidden，读屏读 .sr-only（隐藏时不会读成一串圆点）
  const flowValue = () => {
    const vis = h('span', { 'aria-hidden': 'true' });
    const sr = h('span', { class: 'sr-only' });
    return { el: h('span', { class: 'home-flow-v' }, vis, sr), vis, sr };
  };
  const income = flowValue();
  const expense = flowValue();
  const flowCol = (name, label, valueEl) => h('div', { class: 'home-flow-item' },
    h('span', { class: 'home-flow-k' }, icon(name, 12), label), valueEl);
  // 右下圆环（改版 C §5.4）：读屏念 ring.label（role=img）。大小用偶数：奇数会让半圆窗口落在半个像素上出细缝
  const ring = mountRing({ size: 108, stroke: 11, variant: 'home' });
  ring.set(ringView(0, 0, hidden), { anim: 'none' });   // 挂上就先画（第一次 set 之前没有 aria-label）；下面 render() 马上换成真的
  // 超支那行：只有超支且没隐藏才显示；读屏由圆环念超支那句（照本月或按上月，见 ring.js 的 ringView），这行不重复念（字由 paintCard 照 overNoteText 换）
  const overNote = h('p', { class: 'home-over-note', 'aria-hidden': 'true', hidden: true }, '支出已超过收入');
  // 眼睛：切换 aria-label（「隐藏金额 / 显示金额」），不另加 aria-pressed（两个一起读会混乱）
  // 按下走 setHiddenAll（写一次 storage、通知所有页）；首页自己也靠下面的 onHiddenChange 订阅收到、重画（设计 §6.4）
  const eyeBtn = h('button', {
    type: 'button', class: 'home-eye pressable',
    on: { click: () => setHiddenAll(storage, !hidden) },
  });
  const cardLabel = h('h2', { class: 'home-card-label', id: 'home-card-label' }, '本月结余');
  const summary = h('section', { class: 'home-card', 'aria-labelledby': 'home-card-label' },
    cardLabel,
    eyeBtn,
    balanceEl,
    // 底部一排：左边收入、支出（超支时下面多一行），右边圆环；放不下时圆环换到下一行（CSS flex-wrap）
    h('div', { class: 'home-card-foot' },
      h('div', { class: 'home-flow' },
        flowCol('arrow-up', '收入', income.el),
        flowCol('arrow-down', '支出', expense.el),
        overNote),
      ring.el));

  // 「记一笔」的日期＝那排亮着的那天（用户 2026-12-22），paintDays 画那排时一起记下。亮着今天、没有哪天亮着 → null：面板用按下那一刻的今天
  let entryDate = null;
  const addBtn = h('button', {
    type: 'button', class: 'home-add pressable',
    on: { click: () => { closeOpenRow(); openEntrySheet(store, { onAddCategory, date: entryDate }); } }, // 同步呼叫
  }, icon('plus', 20), '记一笔');
  // AI 记账的圆扣（v5.0）。面板开着时它「搬过去」：hide() 让出来（还占位、还点得到），show() 放回来
  const aiBtn = openAi && h('button', {
    type: 'button', class: 'bot home-ai', 'aria-label': 'AI 记账',
    on: { click: () => { closeOpenRow(); openAi({ day: entryDate, homeBot }); } },
  });
  const bot = aiBtn && createBot(aiBtn);
  let botAway = false;
  let gaze = 0;       // 眼睛平常看哪：下面有「1 笔等你决定」就往下看它
  let owed = false;   // 圆扣不在的时候记了新的：放回来才笑
  const homeBot = {
    rect: () => aiBtn.getBoundingClientRect(),
    /** 让出来；已经被别的面板借走了就回 false（那个面板会还）。stay：留在原地压扁一下就好，整页会盖住它（v6.0）。 */
    hide({ stay = false } = {}) {
      if (botAway) return false;
      botAway = true;
      bot.stop();
      if (stay) bot.tap(); else aiBtn.classList.add('is-away');
      return true;
    },
    /** smile：有新记的只笑一下，不掉硬币（整页里已经掉过了）。 */
    show({ smile = false } = {}) {
      botAway = false;
      aiBtn.classList.remove('is-away');
      bot.start();
      bot.look(0, gaze);
      payBar?.sync();
      if (owed) { owed = false; if (!payBar?.busy()) { if (smile) bot.smile({ ms: 1500 }); else bot.happy(); } }
    },
  };
  // 笑只有这里决定：updateCard 拿到本机新记的那几笔时叫
  function cheer() {
    if (!bot || list.closest('[hidden]')) return;
    if (botAway) owed = true; else if (!payBar?.busy()) bot.happy(); // 有小圆扣滚过来：它跳进来才笑，不同时掉硬币
  }
  const addRow = h('div', { class: 'home-add-row' }, addBtn, aiBtn);

  const countEl = h('span', { class: 'home-drawer-count' });
  const list = h('div', { class: 'home-list' });
  const moreBtn = h('button', {
    type: 'button', class: 'home-more', hidden: true,
    on: { click: () => { shown += PAGE; requestRender('more'); } },
  }, '显示更多');

  // 账单区（改版 C）：没有底板，每笔一张卡（li.home-row）直接放在页面底上；照旧撑满到画面底部（CSS flex）
  const drawer = h('section', { class: 'home-drawer', 'aria-labelledby': 'home-drawer-title' },
    h('div', { class: 'home-drawer-head' },
      h('h2', { class: 'home-drawer-title', id: 'home-drawer-title' }, '账单'), countEl),
    list, moreBtn);

  const dayStrip = mountDayStrip({ onPick: pickDay });
  list.before(dayStrip.element);   // 标题下面、列表上面

  const cardWrap = h('div', { class: 'home-card-wrap' }, summary);
  // 柠檬卡按压与 spotlight（Task 19）：建骨架时挂一次、不放进 render；按在眼睛上不按压，后叠两张跟着卡片动
  attachSpotlight(summary, { exclude: '.home-eye', wrap: cardWrap });
  // 月份切换器（与统计页同一个元件）；换月份时只有账单列表（list）淡出再错开进场，切换器、结余卡、「记一笔」留在原地
  const switcher = mountMonthSwitch({
    onPrev: () => goMonth(-1),
    // 在点击当下用最新的上限判断（连点不会冲过头，审核 I-4）
    onNext: () => { const { month, max } = viewMonth.resolve(store.transactions()); if (month < max) goMonth(1); },
  });
  const body = h('div', { class: 'home-body' }, cardWrap, addRow, drawer);
  // 付款通知要他按的那几笔（v5.1）
  const payBar = asks && bot && mountPayBar({
    asks, below: drawer, big: aiBtn,
    onOpen() { closeOpenRow(); openPay({ homeBot }); },
    onToggle(on) { gaze = on ? 16 : 0; if (!botAway) bot.look(0, gaze); },
    onLand() { bot.smile(); bot.tap(); },
  });
  if (payBar) drawer.before(payBar.el);
  root.replaceChildren(switcher.element, body);

  // 换月份：先关上滑开的列；改共用月份（统计页在背景跟着重画）、标题马上变；账单列表淡出 → 排队重画 →
  // render 画好新列表后 reveal（回到不透明）并错开进场（设计 §6.4）
  const monthSlide = createMonthSlide(list, () => requestRender('month'));
  // 下一次重画要不要错开进场（takeStagger）：第一次画出首页、自己按 ‹ ›、切回首页会重画时设；render 每次都取走
  let staggerNext = true;
  function goMonth(delta) {
    closeOpenRow();
    viewMonth.set(shiftMonth(viewMonth.get(), delta), 'home');
    const { month, max } = viewMonth.resolve(store.transactions());
    switcher.set(month, month >= max);
    staggerNext = true;   // 先设再淡出：不支援动画时 slide 会马上 swap、马上重画
    monthSlide.slide();
  }

  // 换日子（点那排、日历里选）：那排马上换；goMonth(0)＝月份不动，其他跟换月份一样（关滑开的列、列表淡出再错开进场）。
  // 选了别的月份的日子：setDay 会通知统计页，卡片跟着列表一起换
  function pickDay(picked) {
    // 开着过了午夜、还没重画过：写着「今天」的那格其实已经是昨天，点它是要看今天
    const day = picked === today ? todayLocal() : picked;
    if (day === viewMonth.getDay()) return;
    viewMonth.setDay(day, 'home');
    const all = store.transactions();
    view = viewMonth.resolve(all);
    paintDays(all);
    goMonth(0);
  }
  function paintDays(all) {
    const have = new Set(all.map((t) => t.occurred_on));
    const last = [...have].reduce((a, b) => (b > a ? b : a), today);
    const day = viewMonth.getDay();
    entryDate = day === today ? null : day;
    dayStrip.set({ month: view.month, today, day, last, have });
  }

  function emptyState() {
    const day = viewMonth.getDay();
    const t = day === null ? emptyText(view.month, view.cur) : emptyDayText(day, today);
    return h('div', { class: 'home-empty-state' },
      h('span', { class: 'home-empty-icon', 'aria-hidden': 'true' }, icon('calendar', 26)),
      h('p', { class: 'home-empty-title' }, t.title),
      t.sub ? h('p', { class: 'home-empty-sub' }, t.sub) : null);
  }

  // ---------- 列 ----------
  function rowSig(tx, cat) {
    return [tx.kind, tx.amount_minor, tx.note, tx.category_id, tx.via, tx.source, pocketNameOf(store, tx) ?? '', recordedTime(tx.created_at, tx.occurred_on) ?? '',
      cat ? `${cat.name}|${cat.icon}|${cat.deleted}` : '-'].join('\u0001');
  }

  function buildRow(tx) {
    const rec = {
      id: tx.id, tx, el: null, content: null, del: null, sig: '', offset: 0, suppressClickUntil: 0,
      amt: null, name: '',   // 金额那一格 { el, vis, sr } 与分类名（fillRow 写；眼睛切换时 paintRowAmount 用）
    };
    rec.content = h('button', { type: 'button', class: 'home-row-content' });
    rec.del = h('button', {
      type: 'button', class: 'home-row-delete',
      on: {
        click: () => deleteRow(rec),
        focus: () => { if (!rec.dragging) openRowTo(rec); },
      },
    }, '删除');
    rec.el = h('li', { class: 'home-row', 'data-id': tx.id, 'data-flip': `t${tx.id}` }, rec.content, rec.del);
    rec.el.addEventListener('focusout', (e) => {
      if (rendering) return; // 重排列节点时 Chrome 也会发 focusout（relatedTarget=null），不算焦点离开
      if (openRow === rec && !rec.el.contains(e.relatedTarget)) closeRow(rec);
    });
    rec.content.addEventListener('click', () => onRowClick(rec));
    attachSwipe(rec);
    return rec;
  }

  // 看得到的金额比「−RM 9,999.99」（12 个字）长几个字：放不放得下时间照它算（css 的 .has-time）
  const setLong = (el, text) => el.style.setProperty('--long', String(Math.max(0, text.length - 12)));

  function fillRow(rec, tx) {
    const cat = store.categoryById(tx.category_id);
    const sig = rowSig(tx, cat);
    rec.tx = tx;
    if (sig === rec.sig) return;
    rec.sig = sig;
    const row = rowParts(tx, cat);
    // 金额那一格照当下的眼睛画（第一批 Task 6e）：看得到的字 aria-hidden、读屏念旁边的 .sr-only。
    // 记在 rec.amt（rec.name 给删除钮的读屏名字）：眼睛切换时 paintAmounts 只换这一格的字、class、读屏字，不重建列
    const a = rowAmountView(tx, hidden);
    const amtVis = h('span', { 'aria-hidden': 'true' }, a.text);
    const amtSr = h('span', { class: 'sr-only' }, a.sr);
    rec.amt = { el: h('span', { class: a.cls }, amtVis, amtSr), vis: amtVis, sr: amtSr };
    setLong(rec.amt.el, a.text);
    const time = recordedTime(tx.created_at, tx.occurred_on);
    if (time) rec.amt.el.append(h('span', { class: 'home-row-time' }, time));
    rec.content.classList.toggle('has-time', !!time);
    rec.name = row.name;
    rec.content.replaceChildren(
      row.mark,
      h('span', { class: 'home-row-text' }, row.sr, h('span', { class: 'home-row-name' }, row.title), rowNote(tx, pocketNameOf(store, tx))),
      rec.amt.el);
    rec.del.setAttribute('aria-label', rowDeleteLabel(row.name, rowAmountView(tx, false).text, hidden));
  }

  // ---------- 眼睛切换：账单列金额、每天小计（第一批 Task 6e） ----------
  // 只换金额那几格的字、class、读屏字与删除钮的读屏名字：不重排、不重建列、不重播进场（列的位置不变）
  function paintRowAmount(rec) {
    const a = rowAmountView(rec.tx, hidden);
    rec.amt.vis.textContent = a.text;
    rec.amt.sr.textContent = a.sr;
    rec.amt.el.className = a.cls;
    setLong(rec.amt.el, a.text);
    rec.del.setAttribute('aria-label', rowDeleteLabel(rec.name, rowAmountView(rec.tx, false).text, hidden));
  }
  // 每天小计：d.netMinor 是原值（render 记的），d.net 存「画出来的字」（藏着时是遮住的字）；字一样就不动
  function paintDayNet(d) {
    const v = dayNetView(d.netMinor, hidden);
    if (d.net === v.text) return;
    d.net = v.text;
    d.netEl.firstChild.textContent = v.text;
    d.netEl.lastChild.textContent = v.sr;
  }
  function paintAmounts() {
    for (const rec of rows.values()) if (rec.amt) paintRowAmount(rec);
    for (const d of dayRecs.values()) paintDayNet(d);
  }

  // ---------- 渲染 ----------
  let dragging = 0;            // 正在拖动的列数；拖动中不重排 DOM（会让 pointer capture 失效）
  let renderPending = false;
  let rendering = false;       // render() 正在搬动 DOM
  let lastDays = new Set();    // 上一次画出的日期区块 key（判断新区块）
  const dayRecs = new Map();   // 日期区块 key → { el, headEl, labelEl, netEl, ul, label, net, netMinor }（重用，不每次重建）
  const rowElOf = (k) => (k ? (rows.get(k.slice(1)) || {}).el : undefined);
  const dayElOf = (k) => (k ? (dayRecs.get(k) || {}).el : undefined);
  function buildDay(date) {
    const labelEl = h('span');
    // 小计：看得到的字（aria-hidden）＋读屏字（.sr-only），由 paintDayNet 写（第一批 Task 6e；同结余卡 flowValue）
    const netEl = h('span', { class: 'home-day-net' }, h('span', { 'aria-hidden': 'true' }), h('span', { class: 'sr-only' }));
    const ul = h('ul', { class: 'home-group', role: 'list' });
    const headEl = h('h2', { class: 'home-day-header' }, labelEl, netEl);   // 错开进场的对象之一（staggerEls）
    const el = h('section', { class: 'home-day', 'data-flip': `d${date}` }, headEl, ul);
    return { el, headEl, labelEl, netEl, ul, label: null, net: null };
  }
  const activeDrags = new Set(); // 拖动中的列 record
  // reason：'data' 资料变动（会动画）、'wake' 从背景回来、'more' 显示更多、'month' 换月份（v3.8）、
  // 'enter' 切回首页（改版 C：圆环从 0 转，§6.3；跟列表的进场模式 listAnim 'enter' 无关）。多次合并时 'data' 优先。
  // 列表要不要错开进场（§6.4）不看 reason 本身，看旗标 staggerNext（takeStagger）：换月份被合并成 'data' 照样跑。
  // 有浮层（记一笔面板等）时延后到浮层关完、退场播完（whenIdle），动画才看得到。
  let pendingReason = null;
  let idleQueued = false;
  function requestRender(reason = 'data') {
    pendingReason = mergeReason(pendingReason, reason);
    // 浮层已关、只剩退场在播：卡片先画（数字马上滚），列表等 whenIdle。
    // 完全闲置时 whenIdle 会马上整页画（含卡片），这里不必先画
    if (!isIdle() && paintCardEarly({ depth: depth(), pendingReason }) && !jumpPending()) {
      try { updateCard(pendingReason); } catch (e) { console.error(e); } // 卡片只是先画：出错也要照常排队画列表
    }
    if (dragging > 0) { renderPending = true; return; }
    if (idleQueued) return;
    idleQueued = true;
    // whenIdle 是唯一的判断来源：没有浮层、退场也播完 → 同步执行；否则排队
    whenIdle(() => {
      idleQueued = false;
      if (pendingReason === null) return;   // 已经画过了
      if (dragging > 0) { renderPending = true; return; }
      flushRender();
    });
  }
  function flushRender() {
    const r = pendingReason || 'data';
    pendingReason = null;
    render(r);
  }
  // 最上层浮层一关（例如记一笔存好）：卡片马上画；列表仍等退场播完（whenIdle）
  onDepthChange((d) => {
    if (paintCardEarly({ depth: d, pendingReason }) && !jumpPending()) updateCard(pendingReason);
  });

  // ---------- 结余卡（切换眼睛只重画这一块，不重排账单列表） ----------
  let painted = false;    // 第一次画卡片数字不动画（圆环第一次画从 0 转，§6.3）
  let ringTiming = null;  // updateCard 交给 paintCard 的圆环时机 { first, reason, moved }；paintCard 一进来就取走（眼睛切换不交，是 null）
  let ringShown = null;   // 上一次画给圆环的 view（ringAnimMode 的 prev）
  // 重新算「正在看的月份」摘要并画卡片；资料变动时滚数字、飘字（本机刚新增的那笔）。不动 pendingReason（列表可能还没画）。
  // 列表画时会再呼叫一次：rollTo 字串相同直接返回、圆环模式和比例都没变就回 none（不重播）。回传全部交易给 render 用。
  // 月份来自共用 viewMonth（跨月跟到新本月、超过上限拉回）；卡片的月份变了，数字直接换、不滚，圆环从 0 转。
  function updateCard(reason) {
    today = todayLocal();
    const all = store.transactions();
    view = viewMonth.resolve(all);
    lastSummary = summarizeMonth(all, view.month);
    // 本月收入不到上个月一半（含还没收入）时圆环按上个月收入算（第一批 Task 6d、6g；上个月不到 RM 100 不算，门槛在 ringView）：
    // 只有看本月才放上个月收入（以前的月份照实算，没有这个栏位＝0）；
    // 存在 lastSummary 里，眼睛切换（setHidden → paintCard）也拿得到。shiftMonth 跨年对（2027-01 → 2026-12）
    if (view.month === view.cur) lastSummary.prevIncome = summarizeMonth(all, shiftMonth(view.month, -1)).income;
    cardLabel.textContent = cardLabelText(view.month, view.cur);
    cardWord = cardWordOf(view.month, view.cur);
    switcher.set(view.month, view.month >= view.max);
    const cardMoved = cardMonth !== null && cardMonth !== view.month;
    cardMonth = view.month;
    const first = !painted;
    const anim = shouldAnimateCard({ first, hidden, reason });
    painted = true;
    // 数字滚轮看 anim；圆环不跟它，时机交给 paintCard 用 ringAnimMode 决定（月份变了 moved：含存好后跳月、被上限拉回）
    ringTiming = { first, reason, moved: cardMoved };
    paintCard(anim && !cardMoved);
    // 资料变动就取走飘字标记（隐藏金额时也取走，免得之后显示金额再有变动时飘出旧的一笔）；只有 anim 才真的飘
    const floats = !first && reason === 'data' ? takeFloats() : [];
    if (floats.length) cheer();
    if (anim) floatUp(floatSum(floats.map((id) => all.find((t) => t.id === id)).filter((tx) => tx && monthOf(tx.occurred_on) === view.month))); // 记在别的月份不飘
    return all;
  }
  function paintCard(anim = false) {
    const timing = ringTiming;   // 一进来就取走：提前 return 也不会留给下一次（例如眼睛切换）
    ringTiming = null;
    const eye = eyeButtonState(hidden);
    if (eyeBtn.getAttribute('aria-label') !== eye.label) { // 状态变了才换图示，不必每次 render 重建 SVG
      eyeBtn.setAttribute('aria-label', eye.label);
      eyeBtn.replaceChildren(icon(eye.icon, 22));
    }
    if (!lastSummary) return;
    const v = cardView(lastSummary, hidden, cardWord);
    balSign.textContent = v.sign;
    balSign.hidden = !v.sign;
    // 数字滚轮：只有变的位数滚动（隐藏时 anim 一定是 false，直接显示 ••••）
    rollTo(balInt, v.int, { animate: anim });
    rollTo(balDec, v.dec, { animate: anim });
    balanceEl.className = `home-balance ${v.sizeCls}`.trim();
    balSr.textContent = v.balSr;
    for (const [f, d] of [[income, v.income], [expense, v.expense]]) {
      rollTo(f.vis, d.text, { animate: anim });
      f.sr.textContent = d.sr;
      f.el.className = `home-flow-v ${d.cls}`.trim();
    }
    // 圆环（§6.3）：不看 anim（数字滚轮的 shouldAnimateCard），用 updateCard 交来的时机经 ringAnimMode 决定；
    // hidden 与 next 都取自上面这个 v（同一个 cardView），prev 是上一次画给圆环的 view
    // （卡片会连画两次：先卡片、再列表；第二次模式和比例都没变 → none，set 什么都不做，正在播的照播）。
    // 没有时机＝眼睛切换（setHidden）：直接不动、不经过 ringAnimMode（画面变了，set 会取消动画、直接定格）
    if (timing) ring.set(v.ring, { anim: ringAnimMode({ ...timing, hidden: v.ring.mode === 'hidden', prev: ringShown, next: v.ring }) });
    else ring.set(v.ring, { anim: 'none' });
    ringShown = v.ring;
    overNote.hidden = v.ring.mode !== 'over';   // 隐藏金额时 mode 是 hidden：超支也不显示
    overNote.textContent = overNoteText(v.ring);  // 按上个月收入算时说「上月收入」（同一个 v）
  }

  // 眼睛切换（任一页按眼睛，经 onHiddenChange 收到；storage 已由 setHiddenAll 写好，这里不再写）
  function setHidden(next) {
    hidden = next;
    // 正在跑的滚动、飘字立刻停掉：切换眼睛本身不做动画，也不能露出金额（眼睛按钮自己的按压回弹不动）；
    // 圆环：这里不交时机，paintCard 直接 set none（不经过 ringAnimMode）→ 画面变了就取消动画、直接定格
    for (const el of [balanceEl, income.el, expense.el]) cancelAnims(el, { subtree: true });
    for (const f of summary.querySelectorAll('.home-float')) f.remove();
    paintCard(false);
    payBar?.mask(next);
    // 账单列金额、每天小计、删除钮读屏名字也跟着换（第一批 Task 6e）：只换字，列表不重画、不重排
    paintAmounts();
  }

  // 飘字：记账后卡片上飘出「+RM x / −RM x」再淡出（aria-hidden，读屏不重复读）
  function floatUp(tx) {
    if (!tx) return;
    for (const old of summary.querySelectorAll('.home-float')) old.remove(); // 连记两笔：不叠在一起
    // is-income 目前没有样式（柠檬卡上的飘字一律是卡片墨色字 --card-ink，只靠 +／− 区分），留着当语意标记
    const el = h('span', { class: `home-float${tx.kind === 'income' ? ' is-income' : ''}`, 'aria-hidden': 'true' }, floatText(tx));
    summary.append(el);
    const kf = reducedMotion()
      ? [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }]
      : [{ opacity: 0, transform: 'translateY(10px) scale(0.94)' },
        { opacity: 1, transform: 'translateY(-4px) scale(1)', offset: 0.25 },
        { opacity: 1, transform: 'translateY(-12px)', offset: 0.7 },
        { opacity: 0, transform: 'translateY(-24px)' }];
    const a = animate(el, kf, { duration: DUR.float, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' });
    if (a) a.finished.then(() => el.remove(), () => el.remove());
    else el.remove();
  }

  // 本机刚存（新增、编辑）或刚撤销删除的那一笔不在正在看的那天 → 跳到那天；月份不同就连月份一起跳（统计页跟着）。
  // 只在 render 里、takeSavedForList 之前判断：同一次同步执行里标记就被取走，不会重复跳（审核 I-1）。
  // 回传撤销的那一笔（找到了）：月份变了时要让它进场。
  function jumpToSaved(reason) {
    if (reason !== 'data') return null;
    const all = store.transactions();
    const day = jumpDay([...peekSaved(), peekUndo()], all);
    const plan = jumpPlan({ savedIds: peekSaved(), undoId: peekUndo(), txs: all, month: viewMonth.resolve(all).month });
    if (plan.undoHit) clearUndo(plan.undoHit);   // 命中就清掉（不然之后每次资料变动都会被拉回那个月）
    if (plan.target) viewMonth.set(plan.target, 'home');
    if (day) viewMonth.setDay(day, 'home');
    return plan.undoHit;
  }

  // 画好列表、还原捲动之后叫（同一个同步工作里，不然会闪一帧完整列表）：换月份退场停在透明 → 回到不透明；
  // play 而且首页在画面上 → 量位置（targets 是函数：reveal 之后才量）并错开进场（设计 §6.4）
  function revealList(play, targets) {
    monthSlide.reveal();
    if (play && !list.closest('[hidden]')) playStagger(targets());
  }
  // 错开进场的候选，照画面顺序：每天「日期标题 → 那天的每张卡」（交给 measureVisible 量到视窗底就停）
  function staggerEls(keys) {
    const out = [];
    for (const k of keys) {
      const d = dayRecs.get(k);
      out.push(d.headEl, ...d.ul.children);
    }
    return out;
  }

  function render(reason = 'data') {
    renderPending = false;
    const first = !painted;
    const undoHit = jumpToSaved(reason);
    const all = updateCard(reason);
    // 本机刚存的 id：一律在这里取走（含空列表提前 return 的情况），有就走「不补位、只让新的一笔进场」
    const local = takeSavedForList();
    // 错开进场的旗标：每次画都取走（含那天没账提前 return；首页藏着、补位或本机刚存进场时取走但不播）
    const stagger = takeStagger(staggerNext, reason); staggerNext = false;
    paintDays(all);
    // 正在看的那天的账（名字还叫 monthTx：好几条旧测试拿它当锚点）
    const monthTx = all.filter((t) => t.occurred_on === viewMonth.getDay());
    const monthChanged = lastMonth !== null && lastMonth !== view.month;
    lastMonth = view.month;
    if (monthChanged) shown = PAGE;   // 换月份回到 200 笔
    if (undoHit && monthChanged) local.add(undoHit);   // 撤销后跳过去：那一笔照「本机刚存」一样进场
    countEl.textContent = monthTx.length ? countText(monthTx.length) : '';

    const scrollY = window.scrollY;
    const hadFocus = list.contains(document.activeElement) ? document.activeElement : null;
    const focusRow = hadFocus && hadFocus.closest('.home-row');
    const focusIdx = focusRow ? order.indexOf(focusRow.dataset.id) : -1;

    if (monthTx.length === 0) {
      rows.clear();
      order = [];
      openRow = null;
      lastDays = new Set();
      dayRecs.clear();
      list.replaceChildren(emptyState());
      if (hadFocus) addBtn.focus({ preventScroll: true });   // 删掉那天最后一笔：焦点不掉到 body（审核 Minor 7）
      moreBtn.hidden = true;
      if (monthChanged && !list.closest('[hidden]')) markScroll(0);   // 自己捲回顶端：不算「刚捲动过」（C5）
      if (monthChanged && !list.closest('[hidden]')) window.scrollTo(0, 0);
      revealList(stagger, () => [...list.children]);   // 空白提示当一个进场对象
      return;
    }

    const groups = groupByDate(monthTx);
    const seen = new Set();
    const added = [];   // 这次新出现的列
    order = [];
    const dayOrder = [];
    // FLIP：资料变动时先量每一列与日期区块的位置（含进行中的位移），重画后从旧位置补位
    // 首页不在画面上（切到别的分页）时不做：量到的位置都是 0
    // 本机刚存（v2.3.1）：不量位置、不补位，只让新的一笔进场。列表这一帧落在数字滚动中段（遮罩 0.2 秒放行），
    // 所以要尽量轻：不量位置、节点重用（只插入一列）
    const mode = listAnim({ reason, first, localSize: local.size, monthChanged });
    const before = mode === 'flip' && !list.closest('[hidden]') ? snapshotTops(list) : null;
    if (before) pruneBefore(before, (id) => rows.has(id));
    const days = new Set();
    const dayEls = new Map();   // 日期区块 key → section（进场直接拿节点，不用 id 拼选择器）
    rendering = true; // 从这里开始会搬动列节点（insertBefore 时就离开旧位置，焦点可能掉）
    try {
      let budget = shown;
      for (const g of groups) {
        if (budget <= 0) break;
        const items = g.items.slice(0, budget);
        budget -= items.length;
        const keys = items.map((tx) => {
          let rec = rows.get(tx.id);
          if (!rec) { rec = buildRow(tx); rows.set(tx.id, rec); added.push(tx); }
          fillRow(rec, tx);
          seen.add(tx.id);
          order.push(tx.id);
          return `t${tx.id}`;
        });
        const key = `d${g.date}`;
        let d = dayRecs.get(key);
        if (!d) { d = buildDay(g.date); dayRecs.set(key, d); }
        // 区块重用：标题与净额变了才改字；区块内的列只搬需要搬的
        const label = formatDay(g.date, today);
        if (d.label !== label) { d.label = label; d.labelEl.textContent = label; d.el.setAttribute('aria-label', label); }
        // 小计：原值另记在 d.netMinor（眼睛切换时照它重画），d.net 快取存画出来的字（第一批 Task 6e）
        d.netMinor = g.net;
        paintDayNet(d);
        syncChildren(d.ul, keys, rowElOf);
        days.add(key);
        dayEls.set(key, d.el);
        dayOrder.push(key);
      }
      for (const id of [...rows.keys()]) {
        if (!seen.has(id)) {
          if (openRow && openRow.id === id) openRow = null;
          rows.delete(id);
        }
      }
      for (const k of [...dayRecs.keys()]) if (!days.has(k)) dayRecs.delete(k);
      syncChildren(list, dayOrder, dayElOf);
    } finally {
      rendering = false;
    }
    moreBtn.hidden = monthTx.length <= shown;
    const newDays = newDayKeys(days, lastDays);
    lastDays = days;

    // 保持滚动位置与焦点（重排列节点会让焦点掉到 body）；月份变了回顶端（首页不在画面上时由 app.js 清掉记住的位置）。
    // 先记下要捲到哪（跟下面两行同样的目标）：这次 scroll 事件不算「刚捲动过」（C5）
    markScroll(monthChanged && !list.closest('[hidden]') ? 0 : scrollY);
    if (monthChanged && !list.closest('[hidden]')) window.scrollTo(0, 0);
    else if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
    if (hadFocus && document.contains(hadFocus)) {
      if (document.activeElement !== hadFocus) hadFocus.focus({ preventScroll: true });
    } else if (focusIdx !== -1 && order.length) {
      // 有焦点的那列被删掉 → 焦点移到原位置的下一列（键盘 / VoiceOver 不会掉回页首）
      rows.get(order[Math.min(focusIdx, order.length - 1)]).content.focus({ preventScroll: true });
    }
    // 「之后」的位置要在还原 scrollY 之后量
    if (before) {
      // 只有这次新出现的列（新增、撤销）与新的日期区块才滑入；不在「之前」的其他列（例如第 201 笔补上来）不算
      const addedKeys = new Set(added.map((tx) => `t${tx.id}`));
      playFlip(list, before, {
        isEnter: (key) => key.startsWith('d') || addedKeys.has(key),
        skip: (el) => !!(rows.get(el.dataset.id) || {}).deleting,   // 正在滑出的列不要被补位动画盖掉
      });
    } else if (mode === 'enter' && !list.closest('[hidden]')) {
      // 不补位就不用等别的列让位：进场不加延迟（补位时 playFlip 会晚 40ms）
      const mine = added.filter((tx) => local.has(tx.id)).map((tx) => ({ rowKey: `t${tx.id}`, dayKey: `d${tx.occurred_on}` }));
      for (const key of enterTargets(mine, newDays)) {
        const el = key.startsWith('d') ? dayEls.get(key) : (rows.get(key.slice(1)) || {}).el;
        if (el) playEnter(el);
      }
    }
    // 换月份退场停在透明 → 回到不透明；要错开进场就照还原后的捲动位置量（§6.4「用当下捲动位置算」）。
    // 补位、本机刚存进场（mode 不是 none）照旧，不跑错开进场
    revealList(stagger && mode === 'none', () => measureVisible(staggerEls(dayOrder), window.innerHeight));
  }

  // ---------- 滑开 / 关闭 ----------
  function setOffset(rec, x, withTransition) {
    rec.offset = x;
    const anim = withTransition && !reducedMotion();
    rec.content.classList.toggle('is-animating', anim);
    rec.del.classList.toggle('is-animating', anim);
    rec.content.style.transform = x ? `translateX(${x}px)` : '';
    rec.del.style.width = `${Math.max(ACTION_W, -x)}px`;
    rec.el.classList.toggle('is-revealed', x < 0);
  }

  function openRowTo(rec) {
    if (openRow && openRow !== rec) closeRow(openRow);
    openRow = rec;
    openScrollY = window.scrollY;
    setOffset(rec, -ACTION_W, true);
  }

  function closeRow(rec) {
    if (openRow === rec) openRow = null;
    setOffset(rec, 0, true);
  }

  // 从外部关闭（点别处、Esc、按「＋ 记一笔」）：焦点若在这列的删除按钮上，先移回列内容，
  // 免得焦点留在看不见的删除按钮上、按 Enter 就在看不到的情况下删掉。
  function closeOpenRow() {
    if (!openRow) return;
    const rec = openRow;
    if (document.activeElement === rec.del) rec.content.focus({ preventScroll: true });
    closeRow(rec);
  }

  function onRowClick(rec) {
    if (rec.deleting) return;               // 正在滑出 / 删除中
    // 面板刚关、列表还没更新：先补画（同步，openEntrySheet 仍在点击里呼叫），这一列不在了就不做事
    if (pendingReason !== null && dragging === 0) {
      flushRender();
      if (rows.get(rec.id) !== rec) return;
    }
    if (!rowTapAllowed(pendingReason)) return; // 拖动中还没画：列上是旧资料
    const now = performance.now();
    if (now < rec.suppressClickUntil) return;                // 刚拖动过
    if (closingGesture || now < swallowClickUntil) return;   // 这一下是用来关闭别列的
    if (openRow) { closeOpenRow(); return; } // 有列滑开时，点一下只是关闭它
    // 编辑面板删掉这笔时，提示条遮不遮看出提示条那一刻首页的眼睛（第一批 Task 6f）
    openEntrySheet(store, { transaction: rec.tx, onAddCategory, amountsHidden: () => hidden }); // 同步呼叫
  }

  // 左滑删除：整列先往左滑出＋淡出，播完才真的删除；之后 render 移除节点，下面的列由 FLIP 补位
  function slideOut(el) {
    cancelAnims(el, { id: 'flip' });   // 补位中按删除：直接从定位处滑出
    const a = reducedMotion()
      ? fade(el, 'out')
      : animate(el, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-100%)', opacity: 0 }],
        { duration: DUR.rowOut, easing: EASE_OUT, fill: 'forwards' });
    if (!a) return Promise.resolve();
    a.id = 'row-out';
    // 被取消也照样删除；保险计时：App 进背景时动画会停，删除不能因此卡住
    return new Promise((resolve) => {
      const t = setTimeout(resolve, DUR.rowOut + 150);
      a.finished.then(() => {}, () => {}).then(() => { clearTimeout(t); resolve(); });
    });
  }

  function deleteRow(rec) {
    if (rec.deleting) return;
    // 列表还没更新：先补画，这一列不在了就不做事（被删或换成新节点）
    if (pendingReason !== null && dragging === 0) {
      flushRender();
      if (rows.get(rec.id) !== rec) return;
    }
    if (!rowTapAllowed(pendingReason)) { closeRow(rec); return; } // 拖动中还没画：这一笔可能已经被删或改了
    rec.deleting = true;
    if (openRow === rec) openRow = null;   // 滑出中点别处不要再把内容收回来
    const { id } = rec;
    let msg = deletedToastText(rec.tx, store.categoryById(rec.tx.category_id));   // 提示条写出删了哪一笔（㉑）：滑掉时看到的那笔
    // 眼睛关着时的那句（金额「RM ••••」；第一批 Task 6e）：也在滑出之前用同一笔算好，出提示条那一刻才看眼睛挑
    const msgHidden = deletedToastText(rec.tx, store.categoryById(rec.tx.category_id), true);
    slideOut(rec.el).then(() => store.deleteTransaction(id)).then(() => {
      // 旧 rec 从 rows 拿掉：重画被延后时按撤销，这一笔一定建新节点滑入（旧节点停在透明、也不能操作）
      if (rows.get(id) === rec) rows.delete(id);
      // 滑出＋删除写完要一点时间，中间可能按了眼睛：照现在的眼睛（同卡包提示条）
      if (hidden) msg = msgHidden;
      showToast(msg, {
        actionLabel: '撤销',
        onAction: () => {
          markUndo(id);   // 还原后若不在正在看的月份就跳过去（不然看起来像撤销失败）
          store.restoreTransaction(id).catch((e) => {
            clearUndo(id);
            console.error(e);
            messageDialog({ title: '撤销失败', message: '这笔记录没能还原，请稍后再试。' });
          });
        },
      });
    }, (e) => {
      console.error(e);
      rec.deleting = false;
      cancelAnims(rec.el, { id: 'row-out' });   // 列回到原位
      // 焦点若在（即将被收起的）删除按钮上，先移回列内容
      if (document.activeElement === rec.del) rec.content.focus({ preventScroll: true });
      closeRow(rec);
      messageDialog({ title: '删除失败', message: '请稍后再试一次。' });
    });
  }

  // ---------- 按下反馈（设计 §5.3、样品 v3） ----------
  // 按下 PRESS_DELAY 后 li 才加 .is-pressed（CSS：单独的 scale 属性缩 0.98＋淡墨色遮罩；不碰 FLIP／滑出用的 transform）。
  // 移动超过 PRESS_SLOP、进入左滑、pointercancel（直向捲动）、捲动、第二根手指都收起。
  // 快点（计时器还没到就放开、手指没移动）→ 立刻加、PRESS_FLASH 后拿掉；刚捲动过（< SCROLL_QUIET）的按下不启动。
  let press = null;              // 这一下：{ rec, pid, x0, y0, timer }
  let flash = null;              // 快点时的闪光：{ rec, timer }
  let lastScrollAt = -Infinity;
  // 首页重画自己还原捲动位置的记号（isOwnScroll，Task 18 C5）：render 呼叫 window.scrollTo 前用 markScroll 记
  let scrollMark = null;

  // 只在位置真的会变时记：不变就不会有 scroll 事件（记号留着也会在 SCROLL_MARK_TTL 后作废）
  function markScroll(y) {
    if (window.scrollY !== y) scrollMark = { y, at: performance.now() };
  }

  // 捲动：首页重画自己还原捲动位置那次不算「刚捲动过」；记号只给这一个事件用；一律收起按压
  function noteScroll() {
    const own = isOwnScroll(scrollMark, window.scrollY, performance.now());
    scrollMark = null;
    if (!own) lastScrollAt = performance.now();
    cancelPress();
  }

  function clearFlash() {
    if (!flash) return;
    clearTimeout(flash.timer);
    flash.rec.el.classList.remove('is-pressed');
    flash = null;
  }

  function cancelPress() {
    if (!press) return;
    clearTimeout(press.timer);
    press.rec.el.classList.remove('is-pressed');
    press = null;
  }

  function startPress(rec, e) {
    cancelPress();
    clearFlash();
    if (!pressAllowed({ closingGesture, deleting: rec.deleting, selfOpen: openRow === rec })) return;
    if (performance.now() - lastScrollAt < SCROLL_QUIET) return;
    const p = { rec, pid: e.pointerId, x0: e.clientX, y0: e.clientY, timer: 0 };
    p.timer = setTimeout(() => { p.timer = 0; if (press === p) rec.el.classList.add('is-pressed'); }, PRESS_DELAY);
    press = p;
  }

  function movePress(e) {
    if (press && e.pointerId === press.pid
      && Math.hypot(e.clientX - press.x0, e.clientY - press.y0) > PRESS_SLOP) cancelPress();
  }

  function releasePress(e) {
    if (!press || e.pointerId !== press.pid) return;
    const p = press;
    press = null;
    if (p.timer) {   // 还没显示就放开（移动过的已被收起）→ 闪一下
      clearTimeout(p.timer);
      p.rec.el.classList.add('is-pressed');
      flash = { rec: p.rec, timer: setTimeout(clearFlash, PRESS_FLASH) };
      return;
    }
    p.rec.el.classList.remove('is-pressed');   // 已显示 → 拿掉，CSS 用 --spring 回弹
  }

  // 文件层 capture：滑鼠移出列外放开也收得到；touch 直向捲动时浏览器发 pointercancel
  document.addEventListener('pointermove', movePress, true);
  document.addEventListener('pointerup', releasePress, true);
  document.addEventListener('pointercancel', cancelPress, true);
  document.addEventListener('pointerdown', (e) => { if (press && e.pointerId !== press.pid) cancelPress(); }, true);
  window.addEventListener('scroll', noteScroll, { passive: true });

  // ---------- 左滑手势（pointer events，垂直滚动优先） ----------
  // 拖动状态必须成对：每次 dragging += 1 都只能由 finish() 减回来一次。
  // 拖动中的列登记在 activeDrags；新的主要指标按下、或指标在列外放开时，由文件层的后备逻辑收尾，
  // 避免失去 capture 又收不到 pointerup 时 dragging 永远不归零（列表与摘要就不会再更新）。
  function attachSwipe(rec) {
    const c = rec.content;
    let g = null; // { pid, x0, y0, base, state: 'pending'|'drag', lostTimer }

    // 结束指定的手势（只对仍是目前手势的 gs 生效，旧计时器不会清掉新手势）
    function finish(gs, cancelled) {
      if (!gs || g !== gs) return;
      clearTimeout(gs.lostTimer);
      g = null;
      if (gs.state !== 'drag') return;
      activeDrags.delete(rec);
      rec.dragging = false;
      dragging -= 1;
      rec.suppressClickUntil = performance.now() + CLICK_WINDOW; // 拖动后的 click 不要打开 sheet
      const w = rec.el.clientWidth;
      const pulled = -rec.offset;
      if (!cancelled && pulled > w * FULL_RATIO) {
        if (openRow === rec) openRow = null;
        setOffset(rec, -w, true);
        deleteRow(rec);
      } else if (pulled > OPEN_MIN) {
        openRowTo(rec);   // 被中断（cancel / 失去 capture）时停到最近的状态，不删除
      } else {
        closeRow(rec);
      }
      if (renderPending && dragging === 0) { renderPending = false; requestRender(pendingReason || 'data'); }
    }
    rec.finishDrag = (cancelled) => finish(g, cancelled);
    rec.dragPointerId = () => (g ? g.pid : null);

    c.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0) || rec.deleting) return;
      finish(g, true); // 上一个手势没收到 pointerup（例如失去 capture）→ 先收尾，计数保持配对
      g = { pid: e.pointerId, x0: e.clientX, y0: e.clientY, base: rec.offset, state: 'pending', lostTimer: 0 };
      startPress(rec, e);
    });

    c.addEventListener('pointermove', (e) => {
      if (!g || e.pointerId !== g.pid) return;
      clearTimeout(g.lostTimer); // 还收得到 move → 手势仍在进行
      const dx = e.clientX - g.x0;
      const dy = e.clientY - g.y0;
      if (g.state === 'pending') {
        if (Math.hypot(dx, dy) < LOCK_DIST) return;
        if (Math.abs(dy) >= Math.abs(dx)) { g = null; return; } // 偏垂直 → 放弃，让页面滚动
        if (dx > 0 && g.base === 0) { g = null; return; }      // 关着的列往右滑：不处理
        g.state = 'drag';
        cancelPress();   // 进入左滑：不缩
        rec.dragging = true;
        dragging += 1;
        activeDrags.add(rec);
        if (openRow && openRow !== rec) closeRow(openRow);
        try { c.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
      }
      const w = rec.el.clientWidth;
      setOffset(rec, Math.max(-w, Math.min(0, g.base + dx)), false);
    });

    const onEnd = (cancelled) => (e) => { if (g && e.pointerId === g.pid) finish(g, cancelled); };
    c.addEventListener('pointerup', onEnd(false));
    c.addEventListener('pointercancel', onEnd(true));
    // 失去 capture：Chrome 在 touch 的隐式 capture 换成显式 capture 时会先发 lost 再发 got，
    // 所以不立刻结束；短时间内没有拿回 capture、也没有新的 move，才当作中断（停到最近状态）。
    // 正常 pointerup 之后 g 已清空 → 不做事。
    c.addEventListener('lostpointercapture', (e) => {
      if (!g || e.pointerId !== g.pid || g.state !== 'drag') return;
      const gs = g;
      clearTimeout(gs.lostTimer);
      gs.lostTimer = setTimeout(() => finish(gs, true), LOST_GRACE);
    });
    c.addEventListener('gotpointercapture', (e) => {
      if (g && e.pointerId === g.pid) clearTimeout(g.lostTimer);
    });
  }

  // 后备：拖动中的列若已失去 capture，pointerup / cancel 可能落在别处 → 在文件层收尾（当作中断）。
  // 落在该列内容上的事件交给列自己的 handler（不重复处理）。
  const finishStrayDrags = (e) => {
    for (const rec of [...activeDrags]) {
      if (rec.dragPointerId() === e.pointerId && !rec.content.contains(e.target)) rec.finishDrag(true);
    }
  };
  document.addEventListener('pointerup', finishStrayDrags, true);
  document.addEventListener('pointercancel', finishStrayDrags, true);
  // 新的主要指标按下 = 之前的主要指标早已放开；还挂着的拖动一律收尾
  document.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) return;
    for (const rec of [...activeDrags]) {
      if (rec.dragPointerId() !== e.pointerId || !rec.content.contains(e.target)) rec.finishDrag(true);
    }
  }, true);

  // 点其他地方 / 滚动 → 关闭滑开的列
  document.addEventListener('pointerdown', (e) => {
    closingGesture = false;
    swallowClickUntil = 0;
    if (openRow && !openRow.el.contains(e.target)) {
      closingGesture = list.contains(e.target);
      closeOpenRow();
    }
  }, true);
  const endGesture = () => {
    if (!closingGesture) return;
    closingGesture = false;
    swallowClickUntil = performance.now() + CLICK_WINDOW;
  };
  document.addEventListener('pointerup', endGesture, true);
  document.addEventListener('pointercancel', endGesture, true);
  window.addEventListener('scroll', () => {
    // 键盘聚焦删除按钮时浏览器会把它滚进画面；重新渲染时还原 scrollY 也会发 scroll 事件。
    // 这两种都不能把列关掉 → 焦点在删除按钮上时不关；其余只在 scrollY 真的离开打开时的位置才关。
    if (!openRow || openRow.dragging || document.activeElement === openRow.del) return;
    if (Math.abs(window.scrollY - openScrollY) > 4) closeOpenRow();
  }, { passive: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openRow && depth() === 0) closeOpenRow();
  });

  if (bot) {
    bot.start();
    document.addEventListener('pointerdown', (e) => {
      if (depth() === 0 && !list.closest('[hidden]') && !aiBtn.contains(e.target)) bot.lookAt(e.clientX, e.clientY);
    }, { passive: true });
  }
  payBar?.mask(hidden); // 第一次画

  // ---------- 更新时机 ----------
  store.subscribe(() => requestRender('data'));
  // 统计页改了月份 → 跟着重画（首页在背景：不设错开进场的旗标；圆环看月份变了照规则从 0 转）
  viewMonth.subscribe((m, src) => { if (src !== 'home') requestRender('month'); });
  // 眼睛：首页或卡包页按了（setHiddenAll）→ 这里照 setHidden 停动画、拿掉飘字、重画卡片（设计 §6.4）
  onHiddenChange((next) => setHidden(next));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && todayLocal() !== today) requestRender('wake');
  });

  // 离开 App 超过 10 分钟再回来 → 回今天（用户 2026-12-22：不能记错天）。「记一笔」、编辑面板开着就不动。
  // 统计页跟首页看同一个月，会一起回这个月；图也回每天、今天
  let leftAt = Infinity;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') { leftAt = Date.now(); return; }
    const long = Date.now() - leftAt > AWAY_MS;
    leftAt = Infinity;
    if (!long || document.querySelector('.modal-sheet .entry, .modal-sheet.is-ai')) return;
    viewMonth.toToday('home');
    requestRender('wake');
  });

  render();

  // 切回首页（app.js 呼叫）：月份过期（例如 App 开着跨过午夜、统计页已跟到新月份）就照换月份重画；
  // 没过期就用 'enter' 重画一次：圆环从 0 转（§6.3）；数字不滚，列表不补位，照当下捲动位置错开进场（§6.4，旗标 staggerNext）。
  // 浮层还在退场（不闲置）时不重播：那时卡片会先画、列表画时又画一次，圆环会从 0 连播两次。
  // 旗标只在会重画时设：不重画时设了会留给下一次不相干的重画（例如存好一笔），整个列表错开进场一次
  function enter() {
    if (viewMonth.resolve(store.transactions()).month !== lastMonth || isIdle()) staggerNext = true;
    if (viewMonth.resolve(store.transactions()).month !== lastMonth) requestRender('month');
    else if (isIdle()) requestRender('enter');
  }
  return { enter, homeBot };
}
