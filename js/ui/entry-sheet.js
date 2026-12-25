// 记一笔 / 编辑：金额（大字）、支出/收入、分类网格、日期、备注；编辑模式多一个「删除这笔」。
// 注意：openEntrySheet 必须在使用者的点击事件里「同步」呼叫——金额框的 focus() 在任何 await 之前，
// iOS 才会弹出键盘。
import { h } from './dom.js';
import { icon, iconKey } from './icons.js';
import { openSheet } from './sheet.js';
import { actionSheet, messageDialog } from './dialogs.js';
import { kindSegmented, confirmDiscard } from './components.js';
import { showToast, deletedToastText } from './toast.js';
import { announce } from './announce.js';
import { depth, whenIdle } from './nav.js';
import { haptic } from '../tg-chrome.js';
import { parseAmount, minorToDecimalString } from '../money.js';
import { MAX_DAYS_AHEAD, dayNumber, todayLocal, isValidDateString, formatDay } from '../dates.js';
import { dayText } from '../pocket-period.js';
import { ValidationError, NOTE_MAX } from '../model.js';
import { uuid } from '../uuid.js';
import {
  markSaved, unmarkSaved, markUndo, clearUndo, animate, reducedMotion, DUR,
} from './motion.js';

let seq = 0;

/** 储存前的栏位检查（store 也会再验证一次）；回传 { field, message } 或 null。 */
function checkFields({ amountText, date }) {
  if (amountText.trim() === '') return { field: 'amount', message: '请输入金额' };
  if (parseAmount(amountText) === null) return { field: 'amount', message: '金额格式不对' };
  if (date === '') return { field: 'date', message: '请选择日期' };
  if (!isValidDateString(date)) return { field: 'date', message: '请选择日期' };
  if (dayNumber(date) - dayNumber(todayLocal()) > MAX_DAYS_AHEAD) return { field: 'date', message: '日期太远了' };
  return null;
}

// store 抛出的 ValidationError.field → 中文讯息（绝不直接显示 e.message）；未知栏位 → null
function messageFor(field, { amountText, date }, categoryMissing) {
  switch (field) {
    case 'amount': return amountText.trim() === '' ? '请输入金额' : '金额格式不对';
    case 'date': return date === '' ? '请选择日期' : '日期太远了';
    case 'note': return `备注最多 ${NOTE_MAX} 字`;
    case 'category': return categoryMissing ? '请选择其他分类' : '请选择分类';
    default: return null;
  }
}

// 删掉之后出提示条「当下」的眼睛（第一批 Task 6f；照 card-pay.js 的 hiddenNow 自己写一份，编辑面板不依赖卡包模组）：
// amountsHidden 由呼叫者给（首页点列开编辑面板时传 () => hidden＝首页当下的眼睛）；没给＝不遮。
// 看真假值、跟画面一样。读的时候丢错 → 当成藏着（宁可遮），只记错误种类（不记讯息内容）
const NOT_HIDDEN = () => false;
const errName = (err) => (err && typeof err.name === 'string' && err.name !== '' ? err.name : '未知');
function hiddenNow(amountsHidden) {
  try {
    return Boolean(amountsHidden());
  } catch (err) {
    console.error(`[entry] 读不到眼睛，提示条金额先遮起来：${errName(err)}`);
    return true;
  }
}

/**
 * openEntrySheet(store, { transaction?, onAddCategory?, date?, prefill?, pocket?, id?, saveTx?, onSaved?, onClosed?, amountsHidden? }) → { close }
 * onAddCategory({ kind, select, refocus })：有给才显示「＋ 新增」。kind 是目前的类型；
 * select(category) 由呼叫者在新增分类成功后呼叫 → 切到该分类的类型并选中它（网格由 store.subscribe 重画）；
 * refocus() 把焦点放回目前的「＋ 新增」格（网格重画后原本的按钮已不在 DOM 时用）。
 * date：新增时的日期初始值（首页那排亮着的那天，用户 2026-12-22；没给或 null＝今天；有 prefill 用 prefill 的）。
 *   不是今天就在面板最上面写「记在 12 月 8 日 周二」：键盘会盖住下面的日期栏。
 * 第 4 件「我还了」（设计 §6.3）用的选项，只对新增有效（编辑既有记录不管 prefill、id）：
 * prefill { kind, categoryId, date, note, amountMinor? }：初始值（没给金额就空着；isDirty 跟它比）。id：新增那笔的 id（预设新的 uuid）。
 * saveTx(input)：取代 store.saveTransaction（回 Promise）；丢 name 是 'SaveAborted' 的错 → 面板直接关、不弹窗。
 * onSaved(input)：存好、面板关掉之后呼叫一次。onClosed()：面板任何途径关掉之后呼叫一次。
 * pocket { id, name, note? }：从那个 Pocket 里记一笔——最上面写「记到「出去玩」」（日期不是今天再接「· 12 月 28 日」）、只能记支出、存的时候带它的编号。
 *   note(日期) → 日期下面那行字（这天的账会算进哪一期），'' ＝不写；这里不认识分期。
 * amountsHidden()（第一批 Task 6f，只对编辑既有记录的「删除」有用）：删掉、面板关掉之后出提示条那一刻，眼睛有没有藏金额
 * （藏 →「删掉了 午餐 RM ••••」；没给＝不遮；读的时候丢错＝当藏着）。首页点列开编辑面板时传 () => hidden。
 * 一定要传函数（不能直接传 true／false）：传 null 或不是函数的值，读的时候会丢错 → 当藏着，并记一条错误。
 * toastHost：从整页里打开时传那一页，删掉后的提示条放在它里面（不然会被盖住）。
 */
export function openEntrySheet(store, {
  transaction, onAddCategory, date, prefill, pocket, id: newId, saveTx, onSaved, onClosed, amountsHidden = NOT_HIDDEN, toastHost,
} = {}) {
  const tx = transaction || null;
  const id = tx ? tx.id : (newId || uuid()); // 打开时就决定 id：连点储存只会覆盖同一笔
  const uid = `entry-${++seq}`;
  const pre = !tx && prefill ? prefill : null;
  const pockets = tx ? store.pockets() : []; // 一个都没有 → 没有「Pocket」那一列

  const initial = {
    kind: tx ? tx.kind : (pre ? pre.kind : 'expense'),
    amountText: tx ? minorToDecimalString(tx.amount_minor) : (pre?.amountMinor ? minorToDecimalString(pre.amountMinor) : ''),
    categoryId: tx ? tx.category_id : (pre ? pre.categoryId : (store.categories('expense')[0] || {}).id || null),
    date: tx ? tx.occurred_on : (pre ? pre.date : date || todayLocal()),
    note: tx ? tx.note : (pre ? pre.note : ''),
    pocketId: tx && pockets.some((p) => p.id === tx.pocket_id) ? tx.pocket_id : '', // 删了、拿不到的也写「不放」
  };
  // byKind：每个类型各自记住选中的分类，切换类型再切回来时还原（不悄悄换掉使用者没碰过的分类）
  const state = {
    kind: initial.kind,
    categoryId: initial.categoryId,
    byKind: { [initial.kind]: initial.categoryId },
  };
  let saving = false;

  // ---------- 金额 ----------
  const amountInput = h('input', {
    class: 'entry-amount-input', id: `${uid}-amount`, type: 'text', inputmode: 'decimal',
    autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done',
    placeholder: '0.00', 'aria-label': '金额（RM）',
  });
  amountInput.value = initial.amountText;
  const amountError = h('p', { class: 'field-error', id: `${uid}-amount-err`, role: 'alert', hidden: true });
  const amountField = h('div', { class: 'entry-amount' },
    h('label', { class: 'entry-amount-row', for: `${uid}-amount` },
      h('span', { class: 'entry-amount-prefix', 'aria-hidden': 'true' }, 'RM'),
      amountInput),
    amountError);

  // ---------- 支出 / 收入 ----------
  const seg = kindSegmented({ value: state.kind, onChange: (k) => setKind(k) });

  // ---------- 分类网格 ----------
  const grid = h('div', { class: 'cat-grid', role: 'group', 'aria-labelledby': `${uid}-cat-label` });
  const catError = h('p', { class: 'field-error', id: `${uid}-cat-err`, role: 'alert', hidden: true });
  const catField = h('div', { class: 'entry-section' },
    h('h3', { class: 'entry-section-label', id: `${uid}-cat-label` }, '分类'),
    h('div', { class: 'entry-card cat-card' }, grid),
    catError);

  function tile({ catId, name, iconName, deleted = false }) {
    const selected = catId === state.categoryId;
    return h('button', {
      type: 'button', class: `cat-tile${deleted ? ' is-deleted' : ''}`,
      'aria-pressed': selected ? 'true' : 'false', 'data-cat': catId, 'data-icon': deleted ? null : iconKey(iconName),
      'aria-label': deleted ? `${name}（已删除）` : name,
      on: {
        click: () => {
          state.categoryId = catId;
          state.byKind[state.kind] = catId;
          clearError(catField, catError);
          renderGrid();
          popSelected(); // 只有使用者点选时轻弹（store 通知引起的重画不弹）
        },
      },
    },
    h('span', { class: 'cat-tile-icon' }, icon(iconName, 22)),
    h('span', { class: 'cat-tile-name' }, name),
    deleted ? h('span', { class: 'cat-tile-badge' }, '已删除') : null);
  }

  // 选分类：新的圆标 scale(0.8) → 1 轻弹一下（整批图格已重画，对新节点播）
  function popSelected() {
    if (reducedMotion()) return;
    const el = grid.querySelector('[aria-pressed="true"] .cat-tile-icon');
    if (el) animate(el, [{ transform: 'scale(0.8)' }, { transform: 'scale(1)' }], { duration: DUR.pop });
  }

  function renderGrid() {
    const cats = store.categories(state.kind);
    const active = new Set(cats.map((c) => c.id));
    const tiles = [];
    // 不在活动列表里的分类（已删除 / 查不到）放在最前面：
    // - 原本这笔的分类：只要在原本的类型下就一直显示（选中与否），使用者可以再点回来；
    // - 目前选中的分类（例如 sheet 开着时被删）：保持显示与选中，绝不悄悄换掉。
    const extras = [];
    if (state.kind === initial.kind && initial.categoryId && !active.has(initial.categoryId)) {
      extras.push(initial.categoryId);
    }
    const sel = state.categoryId;
    if (sel && !active.has(sel) && !extras.includes(sel)) {
      const c = store.categoryById(sel);
      if (c && c.kind === state.kind) extras.push(sel);
    }
    for (const xid of extras) {
      const c = store.categoryById(xid);
      tiles.push(tile({
        catId: xid, name: c ? c.name : '未分类', iconName: c ? c.icon : 'other', deleted: !!c,
      }));
    }
    for (const c of cats) tiles.push(tile({ catId: c.id, name: c.name, iconName: c.icon }));
    if (onAddCategory) {
      tiles.push(h('button', {
        type: 'button', class: 'cat-tile cat-tile-add', 'aria-label': '新增分类',
        on: { click: () => onAddCategory({ kind: state.kind, select: selectCategory, refocus: focusAddTile }) },
      },
      h('span', { class: 'cat-tile-icon' }, h('span', { class: 'cat-tile-plus', 'aria-hidden': 'true' }, '＋')),
      h('span', { class: 'cat-tile-name' }, '新增')));
    }
    const hadFocus = grid.contains(document.activeElement) ? document.activeElement.dataset.cat : null;
    grid.replaceChildren(...tiles);
    if (hadFocus) {
      const again = [...grid.children].find((b) => b.dataset.cat === hadFocus);
      if (again) again.focus({ preventScroll: true });
    }
  }

  function setKind(kind) {
    if (state.kind === kind) return;
    state.kind = kind;
    // 还原这个类型上次的选择；仍有效（活动分类，或原本这笔的分类）才用，否则选该类型第一个
    const cats = store.categories(kind);
    const remembered = state.byKind[kind];
    const valid = remembered && (cats.some((c) => c.id === remembered)
      || (kind === initial.kind && remembered === initial.categoryId));
    state.categoryId = valid ? remembered : ((cats[0] || {}).id || null);
    state.byKind[kind] = state.categoryId;
    paintPocket();
    seg.set(state.kind);
    clearError(catField, catError);
    renderGrid();
  }

  // 外部（分类管理子画面）新增分类后选中它；分类不存在或已删除就不做事
  function selectCategory(cat) {
    const c = cat && store.categoryById(cat.id);
    if (!c || c.deleted) return;
    if (c.kind !== state.kind) setKind(c.kind);
    state.categoryId = c.id;
    state.byKind[state.kind] = c.id;
    clearError(catField, catError);
    renderGrid();
    const t = grid.querySelector(`[data-cat="${CSS.escape(c.id)}"]`);
    if (t) t.focus({ preventScroll: false });
  }

  function focusAddTile() {
    const t = grid.querySelector('.cat-tile-add');
    if (t) t.focus({ preventScroll: false });
  }

  // ---------- 日期、备注 ----------
  const dateInput = h('input', { class: 'entry-input', id: `${uid}-date`, type: 'date' });
  dateInput.value = initial.date;
  const noteInput = h('input', {
    class: 'entry-input entry-note', id: `${uid}-note`, type: 'text', maxlength: String(NOTE_MAX),
    placeholder: '备注（选填）', autocomplete: 'off', enterkeyhint: 'done', 'aria-label': '备注',
  });
  noteInput.value = initial.note;
  const dateError = h('p', { class: 'field-error', id: `${uid}-date-err`, role: 'alert', hidden: true });
  const noteError = h('p', { class: 'field-error', id: `${uid}-note-err`, role: 'alert', hidden: true });
  const dateRow = h('label', { class: 'entry-row', for: `${uid}-date` },
    h('span', { class: 'entry-row-label' }, '日期'), dateInput);
  const noteRow = h('div', { class: 'entry-row' }, noteInput);
  // 放在哪个 Pocket：系统自己的选单；收入不能放，藏起来
  const pocketSel = pockets.length ? h('select', { class: 'entry-input pk-pick-sel', id: `${uid}-pocket` },
    h('option', { value: '' }, '不放'), pockets.map((p) => h('option', { value: p.id }, p.name))) : null;
  if (pocketSel) pocketSel.value = initial.pocketId;
  const pocketRow = pocketSel && h('div', { class: 'entry-row pk-row' },
    h('label', { class: 'entry-row-label', for: pocketSel.id }, 'Pocket'),
    h('span', { class: 'pk-pick' }, pocketSel, icon('chevron-right', 16)));
  function paintPocket() { if (pocketRow) pocketRow.hidden = state.kind === 'income'; }
  paintPocket();
  const late = pocket?.note ? h('p', { class: 'settings-footer entry-late', hidden: true }) : null;
  const detailField = h('div', { class: 'entry-section' },
    h('div', { class: 'entry-card entry-list' }, dateRow, noteRow, pocketRow),
    late && h('div', { 'aria-live': 'polite' }, late), dateError, noteError);

  // ---------- 记在别的日子、记到 Pocket：最上面写清楚 ----------
  const dayLine = !tx && !pre && (pocket || initial.date !== todayLocal()) ? h('p', { class: `entry-day${pocket ? ' is-pocket' : ''}`, id: `${uid}-day` }) : null;
  function paintDay() {
    if (!dayLine) return;
    const day = dateInput.value;
    const ok = isValidDateString(day);   // 日期清空了：不留旧的日子
    if (pocket) {
      dayLine.replaceChildren(h('span', { class: 'entry-day-cut' }, h('span', { class: 'pk-gmeta-in' }, // 两块中间的点：.pk-gmeta-in
        h('span', { class: 'nb' }, `记到「${pocket.name}`, h('span', { class: 'entry-day-end' }, '」')), ok && day !== todayLocal() && h('span', { class: 'nb' }, dayText(day, todayLocal())))));
      if (late) { late.textContent = pocket.note(day); late.hidden = !late.textContent; }
      return;
    }
    dayLine.hidden = !ok;
    dayLine.textContent = ok ? `记在 ${formatDay(day, todayLocal())}` : '';
  }
  paintDay();

  // ---------- 删除（编辑模式） ----------
  const deleteButton = tx
    ? h('button', { type: 'button', class: 'entry-delete', on: { click: () => confirmDelete() } }, '删除这笔')
    : null;

  const content = h('div', { class: 'entry' },
    dayLine, pocket ? null : seg.element, amountField, catField, detailField,
    deleteButton ? h('div', { class: 'entry-section' }, deleteButton) : null);

  // ---------- 错误显示 ----------
  const fields = {
    amount: { box: amountField, err: amountError, input: amountInput },
    date: { box: detailField, err: dateError, input: dateInput },
    note: { box: detailField, err: noteError, input: noteInput },
    category: { box: catField, err: catError, input: null, describe: grid },
  };

  function clearError(box, err) {
    if (err.hidden) return;
    err.hidden = true;
    err.textContent = '';
    box.classList.remove('has-error');
    for (const f of Object.values(fields)) {
      if (f.err !== err) continue;
      if (f.input) f.input.removeAttribute('aria-invalid');
      (f.input || f.describe).removeAttribute('aria-describedby');
    }
  }
  function clearAllErrors() {
    for (const f of Object.values(fields)) clearError(f.box, f.err);
  }

  function showError(field, message) {
    const f = fields[field];
    f.err.textContent = message;
    f.err.hidden = false; // role=alert：VoiceOver 会读出
    f.box.classList.add('has-error');
    const target = f.input || grid.querySelector('[aria-pressed="true"]') || grid.querySelector('button');
    if (f.input) f.input.setAttribute('aria-invalid', 'true');
    (f.input || f.describe).setAttribute('aria-describedby', f.err.id);
    // 抖一下（reduced motion 时 CSS 不做动画）
    const shake = field === 'date' ? dateRow : field === 'note' ? noteRow : field === 'amount' ? amountField.firstChild : grid;
    shake.classList.remove('is-shaking');
    void shake.offsetWidth; // 重新触发动画
    shake.classList.add('is-shaking');
    setTimeout(() => shake.classList.remove('is-shaking'), 500);
    if (target) target.focus({ preventScroll: false });
  }

  amountInput.addEventListener('input', () => clearError(amountField, amountError));
  dateInput.addEventListener('input', () => clearError(detailField, dateError));
  dateInput.addEventListener('change', () => { clearError(detailField, dateError); paintDay(); });
  noteInput.addEventListener('input', () => clearError(detailField, noteError));
  amountInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); amountInput.blur(); }
  });
  noteInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); noteInput.blur(); }
  });

  // ---------- 状态 ----------
  const current = () => ({
    kind: state.kind, amountText: amountInput.value, categoryId: state.categoryId,
    date: dateInput.value, note: noteInput.value, pocketId: pocketSel ? pocketSel.value : '',
  });
  const isDirty = () => {
    const c = current();
    return Object.keys(initial).some((k) => c[k] !== initial[k]);
  };

  let confirming = false;
  async function onDismissRequest(close) {
    if (saving || confirming) return;
    if (!isDirty()) { close(); return; }
    confirming = true;
    try {
      if (await confirmDiscard()) close();
    } finally {
      confirming = false;
    }
  }

  // saveTx 说这次不存了（画面过时，例如卡包那张卡已经还了或被删）：面板直接关、不弹窗。
  // 写成 save() 外面的小函数：save() 里第一个关面板的呼叫要是存好那一句（tests/theme-tokens.test.js 锁顺序）
  function closeAborted() { sheet.close(); }

  async function save() {
    if (saving) return;
    clearAllErrors();
    const c = current();
    const bad = checkFields(c);
    if (bad) { showError(bad.field, bad.message); haptic('error'); return; }
    saving = true;
    sheet.rightButton.disabled = true;
    const input = {
      id, kind: c.kind, amountMinor: parseAmount(c.amountText), categoryId: c.categoryId, occurredOn: c.date, note: c.note,
    };
    if (pocket) input.pocketId = pocket.id;
    else if (c.pocketId !== initial.pocketId) input.pocketId = c.pocketId || null; // 没动过就不带：不认得的 Pocket 照旧留着
    try {
      markSaved(id, !tx); // 本机刚存（新增才飘字；新增与编辑都不补位）；储存前就标记，不依赖首页何时重画
      await (saveTx ? saveTx(input) : store.saveTransaction(input));
    } catch (e) {
      saving = false;
      sheet.rightButton.disabled = false;
      unmarkSaved(id); // 没存成：清掉标记（重试时会再标记）
      haptic('error'); // Telegram 里：栏位不合格或储存失败（HIG error）；放在状态复位之后
      if (e && e.name === 'SaveAborted') { closeAborted(); return; }
      const missing = !!c.categoryId && !store.categoryById(c.categoryId);
      const msg = e instanceof ValidationError ? messageFor(e.field, c, missing) : null;
      if (msg) showError(e.field, msg);
      else {
        console.error(e);
        messageDialog({ title: '储存失败', message: '请稍后再试一次。' });
      }
      return;
    }
    haptic('success'); // Telegram 里：存好了（HIG success；PWA 不做事）
    // 已经存好：马上关（v2.3.1 拿掉 ✓ 停留）。saving 维持 true，退场中不能再存或删除；面板内容不接受点按。
    sheet.panel.classList.add('is-saving');
    sheet.close();
    // 拿掉 ✓ 之后，读屏用户靠这句知道存好了。等面板退场完、首页重画完（焦点不再变动）才念，免得被焦点朗读盖掉
    if (depth()) announce('已储存'); // 底下是整页（Pocket 明细）：等不到浮层全关
    else whenIdle(() => announce('已储存'));
    if (onSaved) onSaved(input); // 面板已经关了才通知（卡包「我还了」在这里出提示条：浮层下的提示条会被设为 inert）
  }

  async function confirmDelete() {
    if (saving || confirming) return;
    confirming = true;
    let choice;
    try {
      choice = await actionSheet({
        title: '删除这笔记录？',
        actions: [{ label: '删除', style: 'destructive' }, { label: '取消', style: 'cancel' }],
      });
    } finally {
      confirming = false;
    }
    if (choice !== '删除') return;
    saving = true;
    try {
      await store.deleteTransaction(id);
    } catch (e) {
      console.error(e);
      saving = false;
      haptic('error');
      messageDialog({ title: '删除失败', message: '请稍后再试一次。' });
      return;
    }
    sheet.close();
    // sheet 关闭后才显示（浮层下的 toast 会被设为 inert）；写出删了哪一笔（㉑）：打开面板时的那笔（没存的改动不算）。
    // 金额遮不遮看出提示条这一刻的眼睛（第一批 Task 6f；同首页左滑删除、卡包提示条的做法，不在打开面板时读）
    showToast(deletedToastText(tx, store.categoryById(tx.category_id), hiddenNow(amountsHidden)), {
      actionLabel: '撤销', host: toastHost,
      onAction: () => {
        markUndo(id);   // 还原后若不在首页正在看的月份，首页会跳过去（v3.8）
        store.restoreTransaction(id).catch((e) => {
          clearUndo(id);
          console.error(e);
          messageDialog({ title: '撤销失败', message: '这笔记录没能还原，请稍后再试。' });
        });
      },
    });
  }

  // ---------- 打开 ----------
  // 分类在 sheet 开着时有变动（例如 Task 12 新增分类）→ 重画网格
  const unsubscribe = store.subscribe(() => renderGrid());
  renderGrid();

  const sheet = openSheet({
    title: tx ? '编辑' : '记一笔',
    content,
    leftAction: { label: '取消', onClick: () => sheet.requestDismiss() },
    rightAction: { label: '储存', bold: true, onClick: () => { save(); } },
    onDismissRequest,
    onClosed: () => { unsubscribe(); if (onClosed) onClosed(); },
  });
  if (dayLine) sheet.panel.setAttribute('aria-describedby', dayLine.id);
  // 必须同步（不能在 await 之后），iOS 才会弹出键盘
  amountInput.focus({ preventScroll: true });
  if (tx) amountInput.select();

  return { close: sheet.close };
}
