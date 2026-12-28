// 卡包的编辑面板（新增一张／编辑；设计 §6.1、§6.4「编辑面板」、§8、附录 A「编辑面板」与「A1 开工前补的字」）：
// 类型、银行／名称、卡号前后 4（只有信用卡、借记卡）、到期、每期金额、还款时记成支出（到期「不用」时整行不显示）、分类、备注；
// 编辑模式底部多「改回还没还」（paid_through 不是空才有）与「删除这张」。写法照记一笔面板 entry-sheet.js。
// 新增先只有 6 个类型，选了才出来其他栏位（用户 2026-12-24）：Credit、Debit 跳「选银行」（bank-pick.js），其他自己写名称。
// 打开时不弹键盘；名称框的 focus() 都在点击事件里同步做，iOS 才会弹出键盘。
// 卡号只收前 4／后 4（输入框 maxlength 4）；console 只记错误种类，不记名称、卡号、金额、备注。
import { h } from './dom.js';
import { openSheet } from './sheet.js';
import { confirmDialog, messageDialog } from './dialogs.js';
import { optionSegmented, confirmDiscard } from './components.js';
import { announce } from './announce.js';
import { animate, cancelAnims, reducedMotion, EASE_OUT } from './motion.js';
import { bankLogo, openBankPicker } from './bank-pick.js';
import { icon } from './icons.js';
import { whenIdle } from './nav.js';
import { nameWith } from './cards-view.js';
import { haptic } from '../tg-chrome.js';
import { parseAmount, minorToDecimalString } from '../money.js';
import { ValidationError } from '../model.js';
import { uuid } from '../uuid.js';
import { bankOf } from '../banks.js';
import { TYPE_PRESETS, CARD_NAME_MAX, CARD_TYPE_MAX, CARD_NOTE_MAX, kindOfType, cardLabel, typeText } from '../cards.js';

const CUSTOM = 'custom';            // 类型按钮「其他…」（自己打类型）的代号
const CUSTOM_LABEL = '其他…';
const CUSTOM_EMPTY = '其他';        // 「其他…」没打字：类型存成「其他」（附录 A；同 cards.js buildCard）
const DEFAULT_CATEGORY = 'bills';   // 新增预设「账单」
const FALLBACK_CATEGORY = 'other';  // 卡的分类已删除 → 显示「其他」
const DUE_OPTIONS = [{ id: 'monthly', label: '每月' }, { id: 'yearly', label: '每年' }, { id: 'none', label: '不用' }];
const ALNUM = /^[A-Za-z0-9]$/;
const PICK_DELAY = 180;             // 选了 Credit、Debit，先看到选中了，再跳出「选银行」
// 名称的灰字（Credit、Debit 自己写时是「银行名称」）
const NAME_EG = { 车贷: '例如 Myvi 车贷', 房贷: '例如 新家房贷', 保险: '例如 车险、医药卡', [CUSTOM]: '例如 手机分期' };

let seq = 0;

const errName = (err) => (err && typeof err.name === 'string' && err.name !== '' ? err.name : '未知');

/** 储存时 store 丢的 ValidationError.field → 面板上的字；null＝画面上到不了的栏位（type、due、note、category 等），照其他错误跳「储存失败」。 */
export function cardErrorText(field) {
  switch (field) {
    case 'name': return '名称还没填';
    case 'name-cardno':
    case 'note-cardno': return '这串数字像完整卡号，不能存';
    case 'first4':
    case 'last4': return '卡号要填 4 个数字';
    case 'amount': return '金额格式不对';
    default: return null;
  }
}

/** 那个月最多几号（每年到期的日选项）：2 月到 29（平年由期的计算算月底，同 cards.js 的每年规则）。用闰年 2024 算。 */
export function daysInMonth(month) {
  return new Date(Date.UTC(2024, month, 0)).getUTCDate();
}

/**
 * 「小月没有这天的话，算月底那天」要不要出现（用户 23:3x 选 b）：每月选 29、30、31 号；
 * 每年只有 2 月 29 号（每年其他月份的日选项本来就不超过那个月的天数）；不用 → 不出现。
 */
export function dueHintShown(kind, month, day) {
  if (kind === 'monthly') return day >= 29;
  if (kind === 'yearly') return month === 2 && day === 29;
  return false;
}

/** 删卡确认的标题：「要删掉 Maybank Credit 吗？」；名字用 cardLabel，前后接中文不空、接英文数字空一格（同 nameWith）。 */
export function deleteTitle(card) {
  const label = cardLabel(card);
  const first = [...label.normalize('NFKC')][0] ?? '';
  return `${ALNUM.test(first) ? '要删掉 ' : '要删掉'}${nameWith(label, '吗？')}`;
}

/**
 * openCardSheet(store, { card = null, onUnpay }) → { close }
 * card：要编辑的卡（store.cardById 的复制品）；不给＝新增一张。
 * onUnpay(card)：按「改回还没还」（有没存的改动先问放弃修改）→ 关面板后呼叫（Task 16 接 unpayFlow）。
 */
export function openCardSheet(store, { card = null, onUnpay = () => {} } = {}) {
  const editing = card !== null && card !== undefined;
  const id = editing ? card.id : uuid(); // 打开时就决定 id：储存失败再按一次，写的还是同一张
  const uid = `card-sheet-${++seq}`;
  let saving = false;
  let confirming = false;

  // Enter：收起键盘（不送出）；输入法组字中不管
  const blurOnEnter = (input) => input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
  });
  const textInput = (cls, attrs = {}) => {
    const el = h('input', { class: `entry-input ${cls}`, type: 'text', autocomplete: 'off', enterkeyhint: 'done', ...attrs });
    blurOnEnter(el);
    return el;
  };
  const errorLine = (key) => h('p', { class: 'field-error', id: `${uid}-${key}-err`, role: 'alert', hidden: true });
  const sectionLabel = (key, text) => h('h3', { class: 'entry-section-label', id: `${uid}-${key}-label` }, text);
  const footer = (cls, key, text) => h('p', { class: `settings-footer ${cls}`, id: `${uid}-${key}-hint` }, text);
  const row = (forId, label, control, cls = '') => h('label', { class: `entry-row${cls ? ` ${cls}` : ''}`, for: forId },
    h('span', { class: 'entry-row-label' }, label), control);

  // ---------- 类型：五个预设＋「其他…」（自己打）；新增还没选＝null ----------
  const choiceOf = (t) => (TYPE_PRESETS.includes(t) ? t : CUSTOM);
  let typeChoice = editing ? choiceOf(card.type) : null;
  const typeButtons = [...TYPE_PRESETS, CUSTOM].map((t) => h('button', {
    type: 'button', class: 'card-type-option', 'data-type': t, 'aria-pressed': 'false',
    on: { click: () => chooseType(t) },
  }, t === CUSTOM ? CUSTOM_LABEL : typeText(t))); // 看得到的字用显示字（信用卡→Credit，用户 2026-12-11），data-type 照存的字
  const customInput = textInput('entry-note card-type-input', {
    maxlength: String(CARD_TYPE_MAX), placeholder: '类型，可以不填，例如学费', 'aria-label': '类型名称',
  });
  customInput.value = editing && typeChoice === CUSTOM && typeof card.type === 'string' ? card.type : '';
  const customBox = h('div', { class: 'entry-card card-type-custom' }, h('div', { class: 'entry-row' }, customInput));
  const typeField = h('div', { class: 'entry-section card-type-field' },
    sectionLabel('type', '类型'),
    h('div', { class: 'card-types', role: 'group', 'aria-labelledby': `${uid}-type-label` }, typeButtons),
    customBox);
  // 现在的类型字（「其他…」没打字＝「其他」）；决定有没有卡号、信用卡小字、开关预设
  const currentType = () => (typeChoice === CUSTOM ? (customInput.value.trim() || CUSTOM_EMPTY) : typeChoice ?? '');
  const hasNumbers = () => {
    const kind = kindOfType(currentType());
    return kind === 'credit' || kind === 'debit';
  };

  // ---------- 名称：Credit、Debit 是「银行」那一行（从名单里选的，存银行全名）；其他类型、或「自己写」是名称框 ----------
  const isBankType = () => kindOfType(typeChoice) !== 'other';
  let bank = editing && isBankType() && bankOf(card.name) ? card.name : '';
  let ownBank = editing && isBankType() && !bank; // 名单里没有、自己写的
  const nameInput = textInput('entry-note card-name-input', {
    id: `${uid}-name`, maxlength: String(CARD_NAME_MAX), 'aria-labelledby': `${uid}-name-label`,
  });
  nameInput.value = editing && !bank && typeof card.name === 'string' ? card.name : '';
  const nameLabel = sectionLabel('name', '名称');
  const nameCard = h('div', { class: 'entry-card' }, h('div', { class: 'entry-row' }, nameInput));
  const bankBtn = h('button', { type: 'button', class: 'entry-card card-bank pressable', on: { click: () => pickBank() } });
  const listBtn = h('button', { type: 'button', class: 'card-from-list pressable', on: { click: () => pickBank() } }, '从名单里选');
  const nameError = errorLine('name');
  const nameField = h('div', { class: 'entry-section card-name' }, nameLabel, bankBtn, nameCard, listBtn, nameError);
  const picking = () => isBankType() && !ownBank;
  const cardName = () => (picking() ? bank : nameInput.value);

  // ---------- 卡号前后 4（只有信用卡、借记卡） ----------
  const numbersHint = footer('card-numbers-hint', 'num', '只要前后各 4 位，中间会显示 ****。完整卡号、CVV 都不用填');
  const fourInput = (key, value) => {
    const el = textInput(`card-four card-${key}`, {
      id: `${uid}-${key}`, inputmode: 'numeric', maxlength: '4', 'aria-describedby': numbersHint.getAttribute('id'),
    });
    el.value = typeof value === 'string' ? value : '';
    return el;
  };
  const first4 = fourInput('first4', editing ? card.first4 : '');
  const last4 = fourInput('last4', editing ? card.last4 : '');
  const numbersCard = h('div', {
    class: 'entry-card entry-list card-numbers-group', role: 'group', 'aria-labelledby': `${uid}-num-label`,
  }, row(first4.getAttribute('id'), '前 4 位', first4), row(last4.getAttribute('id'), '后 4 位', last4));
  const numbersError = errorLine('num');
  const numbersField = h('div', { class: 'entry-section card-numbers' },
    sectionLabel('num', '卡号'), numbersCard, numbersHint, numbersError);

  // ---------- 到期：每月｜每年｜不用；几月（每年才有）、几号 ----------
  let dueKind = editing ? card.due_kind : 'monthly';
  if (!DUE_OPTIONS.some((o) => o.id === dueKind)) dueKind = 'none';
  const monthSel = h('select', { class: 'entry-input card-select card-month', id: `${uid}-month` },
    Array.from({ length: 12 }, (_, i) => h('option', { value: String(i + 1) }, `${i + 1} 月`)));
  const daySel = h('select', { class: 'entry-input card-select card-day', id: `${uid}-day` });
  const okInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  monthSel.value = String(editing && dueKind === 'yearly' && okInt(card.due_month, 1, 12) ? card.due_month : 1);
  const maxDay = () => (dueKind === 'yearly' ? daysInMonth(Number(monthSel.value)) : 31);
  // 日的选项跟着最多天数（数量变了才重建）；想要的日超过就改成最后一天
  function fillDays(want) {
    const n = maxDay();
    if (daySel.options.length !== n) {
      daySel.replaceChildren(...Array.from({ length: n }, (_, i) => h('option', { value: String(i + 1) }, `${i + 1} 号`)));
    }
    daySel.value = String(Math.min(Math.max(1, Number.isInteger(want) ? want : 1), n));
  }
  fillDays(editing && dueKind !== 'none' && okInt(card.due_day, 1, 31) ? card.due_day : 1);
  const dueSeg = optionSegmented({
    options: DUE_OPTIONS, value: dueKind, label: '到期',
    onChange: (k) => { dueKind = k; syncDue(); },
  });
  const monthRow = row(monthSel.getAttribute('id'), '几月', monthSel, 'card-month-row');
  const dayRow = row(daySel.getAttribute('id'), '几号', daySel, 'card-day-row');
  const dueRows = h('div', { class: 'entry-card entry-list card-due-rows' }, monthRow, dayRow);
  const dueHint = footer('card-due-hint', 'due', '小月没有这天的话，算月底那天');
  const dueField = h('div', { class: 'entry-section card-due' }, sectionLabel('due', '到期'), dueSeg.element, dueRows, dueHint);
  monthSel.addEventListener('change', () => { fillDays(Number(daySel.value)); syncDue(); });
  daySel.addEventListener('change', () => syncDue());

  // ---------- 每期金额（可以不填） ----------
  const amountInput = textInput('card-amount', { id: `${uid}-amount`, inputmode: 'decimal', placeholder: '可以不填' });
  amountInput.value = editing && Number.isInteger(card.amount_minor) ? minorToDecimalString(card.amount_minor) : '';
  const amountCard = h('div', { class: 'entry-card' }, row(amountInput.getAttribute('id'), '每期金额', amountInput));
  const amountError = errorLine('amount');
  const amountField = h('div', { class: 'entry-section card-amount-field' }, amountCard, amountError);

  // ---------- 还款时记成支出（开关，照 auto-page.js 的 role=switch 列） ----------
  // 新增：跟着类型（信用卡关、其他开），用户自己碰过就不再跟着变。编辑：照卡上的设定（旧资料不是布林才用类型的预设）
  let recordExpense = editing && typeof card.record_expense === 'boolean'
    ? card.record_expense : kindOfType(currentType()) !== 'credit';
  let switchTouched = false;
  const recordHint = footer('card-record-hint', 'record', '刷卡时没有每笔都记的才打开，不然会重复算钱');
  const recordSwitch = h('button', {
    type: 'button', class: 'inset-row tng-switch-row card-record-switch', role: 'switch', 'aria-checked': 'false',
    on: {
      click: () => {
        switchTouched = true;
        recordExpense = !recordExpense;
        paintSwitch();
        haptic('selection');
      },
    },
  }, h('span', { class: 'inset-row-label' }, '还款时记成支出'), h('span', { class: 'tng-switch', 'aria-hidden': 'true' }));
  const recordField = h('div', { class: 'entry-section card-record' }, h('div', { class: 'inset-group' }, recordSwitch), recordHint);

  // ---------- 分类（支出分类；预设账单；卡的分类已删除 → 「其他」） ----------
  const cats = store.categories('expense');
  const catSel = h('select', { class: 'entry-input card-select card-category-select', id: `${uid}-cat` },
    cats.map((c) => h('option', { value: c.id }, c.name)));
  const active = new Set(cats.map((c) => c.id));
  const wantCat = editing ? card.category_id : DEFAULT_CATEGORY;
  catSel.value = active.has(wantCat) ? wantCat
    : active.has(FALLBACK_CATEGORY) ? FALLBACK_CATEGORY : (cats[0] ? cats[0].id : '');
  const categoryField = h('div', { class: 'entry-section card-category' },
    h('div', { class: 'entry-card' }, row(catSel.getAttribute('id'), '分类', catSel)));

  // ---------- 备注（可以不填；小字「不要写完整卡号」） ----------
  const noteHint = footer('card-note-hint', 'note', '不要写完整卡号');
  const noteInput = textInput('entry-note card-note-input', {
    maxlength: String(CARD_NOTE_MAX), placeholder: '可以不填',
    'aria-labelledby': `${uid}-note-label`, 'aria-describedby': noteHint.getAttribute('id'),
  });
  noteInput.value = editing && typeof card.note === 'string' ? card.note : '';
  const noteCard = h('div', { class: 'entry-card' }, h('div', { class: 'entry-row' }, noteInput));
  const noteError = errorLine('note');
  const noteField = h('div', { class: 'entry-section card-note' }, sectionLabel('note', '备注'), noteCard, noteHint, noteError);

  // ---------- 编辑模式底部：改回还没还（paid_through 不是空；没设到期日的卡没有期可退）、删除这张 ----------
  const canUnpay = editing && typeof card.paid_through === 'string' && card.paid_through !== '' && card.due_kind !== 'none';
  const actions = editing
    ? h('div', { class: 'entry-section card-sheet-actions' },
      canUnpay ? h('button', { type: 'button', class: 'entry-delete card-unpay', on: { click: () => { startUnpay(); } } }, '改回还没还') : null,
      h('button', { type: 'button', class: 'entry-delete card-delete', on: { click: () => { confirmDelete(); } } }, '删除这张'))
    : null;

  const rest = h('div', { class: 'card-rest' },
    nameField, numbersField, dueField, amountField, recordField, categoryField, noteField, actions);
  const content = h('div', { class: 'entry card-sheet' }, typeField, rest);

  // ---------- 跟着变 ----------
  function paintSwitch() {
    recordSwitch.setAttribute('aria-checked', recordExpense ? 'true' : 'false');
    // 信用卡的小字藏起来就不当说明（读屏会念被 hidden 的说明）
    if (recordHint.hidden) recordSwitch.removeAttribute('aria-describedby');
    else recordSwitch.setAttribute('aria-describedby', recordHint.getAttribute('id'));
  }
  let shownType = null; // 上次画的类型字：换了类型就清掉卡号那块的旧错误
  function syncType() {
    const now = currentType();
    if (shownType !== null && now !== shownType) clearSpot('first4'); // 前后 4 共用一行错误字：红框、错误字、说明一起还原
    shownType = now;
    rest.hidden = typeChoice === null;
    for (const b of typeButtons) b.setAttribute('aria-pressed', b.getAttribute('data-type') === typeChoice ? 'true' : 'false');
    customBox.hidden = typeChoice !== CUSTOM;
    numbersField.hidden = !hasNumbers();                         // 卡号只有信用卡、借记卡有（藏起来、填过的留着）
    recordHint.hidden = kindOfType(currentType()) !== 'credit';  // 信用卡才有「会重复算钱」的小字
    paintSwitch();
    syncName();
  }
  function syncName() {
    const pick = picking();
    nameLabel.textContent = pick ? '银行' : '名称';
    bankBtn.hidden = !pick;
    nameCard.hidden = pick;
    listBtn.hidden = !(isBankType() && ownBank);
    nameInput.setAttribute('placeholder', isBankType() ? '银行名称' : NAME_EG[typeChoice] ?? '');
    const known = bankOf(bank);
    bankBtn.replaceChildren(...(known ? [bankLogo(known)] : []),
      h('span', { class: 'card-bank-name' }, bank || '选一家银行'),
      h('span', { class: 'card-bank-act' }, bank ? '换一家' : '', icon('chevron-right', 17)));
    syncSave();
  }
  // 还没有名称（还没选类型时一定没有）：储存是灰的（照设计）
  function syncSave() {
    sheet.rightButton.disabled = saving || cardName().trim() === '';
  }
  // 新增、用户还没碰过开关：开关跟着类型（信用卡关、其他开）
  function followType() {
    if (!editing && !switchTouched) recordExpense = kindOfType(currentType()) !== 'credit';
  }
  let pickTimer = 0;
  function chooseType(t) {
    const short = typeChoice === null && sheet.panel.getBoundingClientRect().top; // 矮的时候在哪里：要在栏位出来以前量
    const untouched = !editing && !isDirty();
    if (t !== typeChoice) {
      typeChoice = t;
      haptic('selection');
    }
    followType();
    syncType();
    if (untouched) initial = snapshot(); // 新增一定要先选类型：只选了类型不算有改动，按取消不问
    sheet.panel.classList.remove('is-short');
    clearTimeout(pickTimer);
    if (isBankType()) {
      if (!bank && !ownBank && bankOf(nameInput.value)) { bank = bankOf(nameInput.value).name; syncName(); } // 名称框里就是名单里的银行
      if (!bank && !ownBank) pickTimer = setTimeout(pickBank, PICK_DELAY);
    } else if (nameInput.value === '') nameInput.focus({ preventScroll: false }); // 直接可以打字
    else if (t === CUSTOM) customInput.focus({ preventScroll: false });
    if (short) grow(short); // 聚焦完才开始滑：iPhone 弹键盘时照最后的位置算
  }
  // 矮面板（只有类型）长成平常的高度：从现在看到的地方滑上去
  function grow(from) {
    const { panel, overlay } = sheet;
    const d = Math.round(from - (overlay.clientHeight - panel.offsetHeight));
    if (d > 0 && !reducedMotion()) animate(panel, [{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 460, easing: EASE_OUT, id: 'grow' });
  }
  const stopGrow = () => cancelAnims(sheet.panel, { id: 'grow' }); // 下拉要跟着手指、关掉要滑得下去
  function pickBank() {
    // 计时器到的时候上面有对话框（正在问要不要放弃）、面板已经关掉（都是 inert），或正在往下拉：不叠上去
    if (saving || sheet.overlay.inert || sheet.panel.classList.contains('is-dragging')) return;
    openBankPicker({
      kind: kindOfType(typeChoice),
      onPick: (name) => {
        bank = name;
        ownBank = false;
        clearSpot('name');
        syncName();
        bankBtn.focus({ preventScroll: true });
      },
      onOwn: (text) => {
        if (text) nameInput.value = text; // 没有带字过来：框里本来写的留着
        ownBank = true;
        clearSpot('name');
        syncName();
        (text ? listBtn : nameInput).focus({ preventScroll: true }); // 名字已经填好就不弹键盘
      },
    });
  }
  customInput.addEventListener('input', () => { followType(); syncType(); });

  function syncDue() {
    const none = dueKind === 'none';
    dueRows.hidden = none;
    monthRow.hidden = dueKind !== 'yearly';
    if (!none && daySel.options.length !== maxDay()) fillDays(Number(daySel.value)); // 每月 ↔ 每年：日的选项跟着变
    const hint = dueHintShown(dueKind, Number(monthSel.value), Number(daySel.value));
    dueHint.hidden = !hint;
    if (hint) daySel.setAttribute('aria-describedby', dueHint.getAttribute('id'));
    else daySel.removeAttribute('aria-describedby');
    recordField.hidden = none; // 到期「不用」：没有「我还了」，开关整行不显示（值留着）
  }

  // ---------- 错误显示 ----------
  // 栏位 → 哪一块、哪一行错误字、哪个框标红聚焦（卡号前后 4 共用一行错误字）
  const spots = {
    name: { box: nameField, card: nameCard, err: nameError, input: nameInput },
    first4: { box: numbersField, card: numbersCard, err: numbersError, input: first4 },
    last4: { box: numbersField, card: numbersCard, err: numbersError, input: last4 },
    amount: { box: amountField, card: amountCard, err: amountError, input: amountInput },
    note: { box: noteField, card: noteCard, err: noteError, input: noteInput },
  };
  const SPOT_OF = { name: 'name', 'name-cardno': 'name', first4: 'first4', last4: 'last4', amount: 'amount', 'note-cardno': 'note' };
  // 框原本的说明（小字）；显示错误时说明＝小字＋错误字，清掉时还原
  const baseDescribed = new Map([first4, last4, noteInput].map((x) => [x, x.getAttribute('aria-describedby')]));
  function describe(input, errId) {
    const ids = [baseDescribed.get(input), errId].filter(Boolean).join(' ');
    if (ids) input.setAttribute('aria-describedby', ids);
    else input.removeAttribute('aria-describedby');
  }
  function clearSpot(key) {
    const s = spots[key];
    if (s.err.hidden) return;
    s.err.hidden = true;
    s.err.textContent = '';
    s.box.classList.remove('has-error');
    for (const x of Object.values(spots)) {
      if (x.err !== s.err) continue;
      x.input.removeAttribute('aria-invalid');
      describe(x.input, null);
    }
  }
  const clearAllErrors = () => { for (const k of Object.keys(spots)) clearSpot(k); };
  function showError(field, text) {
    const s = spots[SPOT_OF[field]];
    s.err.textContent = text;
    s.err.hidden = false; // role=alert：读屏会念
    s.box.classList.add('has-error');
    s.input.setAttribute('aria-invalid', 'true');
    describe(s.input, s.err.getAttribute('id'));
    // 抖一下（减少动态效果时 CSS 不做动画）
    s.card.classList.remove('is-shaking');
    void s.card.offsetWidth; // 重新触发动画
    s.card.classList.add('is-shaking');
    setTimeout(() => s.card.classList.remove('is-shaking'), 500);
    s.input.focus({ preventScroll: false });
  }
  nameInput.addEventListener('input', () => { clearSpot('name'); syncSave(); });
  first4.addEventListener('input', () => clearSpot('first4'));
  last4.addEventListener('input', () => clearSpot('last4'));
  amountInput.addEventListener('input', () => clearSpot('amount'));
  noteInput.addEventListener('input', () => clearSpot('note'));

  // ---------- 状态 ----------
  // 卡号：中文输入法有时打出全形数字，先 NFKC 转半形再去空白（同 cards.js looksLikeCardNumber 的 NFKC；不删字，不是数字照样由 store 挡）
  const fourText = (v) => v.normalize('NFKC').trim();
  // 现在画面上的值（看不到的栏位照存进去的样子算：非卡类型没有卡号、每月没有几月、不用没有几号）。送出与算「有没有改动」都用它
  function snapshot() {
    const numbers = hasNumbers();
    return {
      name: cardName(),
      type: currentType(),
      first4: numbers ? fourText(first4.value) : '',
      last4: numbers ? fourText(last4.value) : '',
      dueKind,
      dueMonth: dueKind === 'yearly' ? Number(monthSel.value) : null,
      dueDay: dueKind === 'none' ? null : Number(daySel.value),
      amountText: amountInput.value.trim(),
      recordExpense,
      categoryId: catSel.value,
      note: noteInput.value,
    };
  }

  let initial; // 打开时画面上的样子（分类已删除显示「其他」、旧资料的开关等都照画面）：跟它比才知道有没有改
  const isDirty = () => {
    const now = snapshot();
    return Object.keys(initial).some((k) => now[k] !== initial[k]);
  };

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

  async function save() {
    if (saving || confirming) return;
    clearAllErrors();
    const s = snapshot();
    const input = {
      id, name: s.name, type: s.type, first4: s.first4, last4: s.last4,
      dueKind: s.dueKind, dueMonth: s.dueMonth, dueDay: s.dueDay,
      // 没填＝没有金额；填了但格式不对 → NaN，交给 buildCard 照栏位顺序报 'amount'（名称没填等前面的栏位先报）
      amountMinor: s.amountText === '' ? null : (parseAmount(s.amountText) ?? NaN),
      recordExpense: s.recordExpense, categoryId: s.categoryId, note: s.note,
    };
    saving = true;
    sheet.rightButton.disabled = true;
    try {
      await store.saveCard(input); // 别台已经删掉这张：照 store 现在的行为带着这次的改动复活（M-4，用户 10:2x 同意）
    } catch (e) {
      saving = false;
      syncSave();
      haptic('error');
      const text = e instanceof ValidationError ? cardErrorText(e.field) : null;
      if (text) showError(e.field, text);
      else {
        // 只记错误种类（ValidationError 加栏位代号），不记讯息、名称、卡号、金额
        console.error(`[cards] 储存卡片失败：${errName(e)}${e instanceof ValidationError ? ` ${String(e.field)}` : ''}`);
        // messageDialog 开不出来是 reject：接住、不 await（同 card-pay.js 的「撤销失败」；Task 18b）
        messageDialog({ title: '储存失败', message: '请稍后再试一次。' }).catch((err) => {
          console.error(`[cards] 储存失败的对话框没开出来：${errName(err)}`);
        });
      }
      return;
    }
    haptic('success');
    // 已经存好：马上关。saving 维持 true，退场中不能再存或删除
    sheet.panel.classList.add('is-saving');
    sheet.close();
    whenIdle(() => announce('已储存'));
  }

  async function confirmDelete() {
    if (saving || confirming) return;
    confirming = true;
    let ok;
    try {
      ok = await confirmDialog({
        title: deleteTitle(card), message: '其他设备上也会一起删掉', confirmLabel: '删除', destructive: true,
      });
    } finally {
      confirming = false;
    }
    if (!ok) return;
    saving = true;
    try {
      await store.deleteCard(card.id);
    } catch (e) {
      saving = false;
      console.error(`[cards] 删卡失败：${errName(e)}`);
      haptic('error');
      // messageDialog 开不出来是 reject：接住、不 await（同 card-pay.js 的「撤销失败」；Task 18b）
      messageDialog({ title: '删除失败', message: '请稍后再试一次。' }).catch((err) => {
        console.error(`[cards] 删除失败的对话框没开出来：${errName(err)}`);
      });
      return;
    }
    sheet.close();
  }

  // 改回还没还：有没存的改动先问放弃修改（取消就留在面板），然后关面板、交给 onUnpay（Task 16 的 unpayFlow）
  async function startUnpay() {
    if (saving || confirming) return;
    if (isDirty()) {
      confirming = true;
      let ok;
      try {
        ok = await confirmDiscard();
      } finally {
        confirming = false;
      }
      if (!ok) return;
    }
    saving = true; // 关面板中：不能再存、删
    sheet.close();
    onUnpay(card);
  }

  // ---------- 打开 ----------
  const sheet = openSheet({
    title: editing ? '编辑' : '新增一张',
    content,
    leftAction: { label: '取消', onClick: () => sheet.requestDismiss() },
    rightAction: { label: '储存', bold: true, onClick: () => { save(); } },
    onDismissRequest,
    onClosed: () => stopGrow(),
  });
  // 长高到一半就往下拉：先停在长好的样子（按内容不用停）
  sheet.panel.addEventListener('pointerdown', (e) => { if (!content.contains(e.target)) stopGrow(); });
  sheet.panel.classList.toggle('is-short', !editing);
  syncType();
  syncDue();
  initial = snapshot();
  return { close: sheet.close };
}
