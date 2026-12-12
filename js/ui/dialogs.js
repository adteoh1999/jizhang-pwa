// iOS 风格 alert（置中、270pt 宽）与 action sheet（底部、分组按钮 + 独立的取消按钮）。
// 全部入栈（nav.js）：Esc → popLayer。action sheet 点背景 = 取消（null）；alert 点背景不关闭。
import { h } from './dom.js';
import { pushLayer } from './nav.js';

let seq = 0;

// 3f：加 a[href]（说明页的「打开 @adjizhangbot」是真的链接，Tab 要按得到）
export const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/**
 * 焦点留在 panel 里（Tab / Shift+Tab 循环）。sheet.js 也用。
 * 只算 Tab 按得到的：FOCUSABLE 的 button／input／a 不管 tabindex，tabindex -1 的另外排掉（第 6 件 Task 3 审核 Important 1：
 * 外观页的缩图与没选中的列都是 -1，不排掉的话最后一个永远是「深色」那列，没选深色时 Tab 会跑出这一页）。
 * 用 getAttribute 比字串（不用 el.tabIndex）。
 * 第 6 件 Task 7：Telegram 里子页面没有 App 的返回键，打开时焦点在标题（tabindex -1，不算在里面）：
 * - 一个都没有（例如隐私说明）：Tab、Shift+Tab 都拦下，焦点留在原地，不跑出这一层；
 * - 焦点在第一个之前（标题）按 Shift+Tab、在最后一个之后按 Tab：一样绕回来（不支援 compareDocumentPosition 的环境照旧）。
 * Task 7 审核 I-1：自己或祖先带 hidden 的也排掉（藏着的 focus() 没作用；邀请码页藏着的「重试」排在清单前面、
 * 明细页的排在最后，算进首尾的话 Shift+Tab 会跑出这一页、Tab 会卡住）。
 */
export function trapFocus(overlay, panel) {
  overlay.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const items = [...panel.querySelectorAll(FOCUSABLE)].filter((el) => !el.closest('[inert]') && !el.closest('[hidden]') && el.getAttribute('tabindex') !== '-1');
    if (items.length === 0) { e.preventDefault(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    const a = document.activeElement;
    const inside = !!a && panel.contains(a);
    if (e.shiftKey && (a === first || (inside && precedes(a, first)))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (a === last || (inside && precedes(last, a)))) { e.preventDefault(); first.focus(); }
  });
}

// x 在文件里排在 y 前面（y 在 x 后面，或 x 包着 y）。4＝DOCUMENT_POSITION_FOLLOWING。不支援就当不知道（false）
function precedes(x, y) {
  try {
    return x !== y && (x.compareDocumentPosition(y) & 4) !== 0;
  } catch {
    return false;
  }
}

// 建立遮罩 + 面板，入栈；回传 { overlay, close }。onClosed 在关闭时（任何途径）呼叫一次。
function present({ kind, panel, onClosed, onBackdrop }) {
  // 已经有「需要重新载入」阻挡画面：不再叠对话框（例如账本换掉后的「保存失败」），当成马上关掉
  if (document.querySelector('[data-db-closed]')) {
    queueMicrotask(() => { if (onClosed) onClosed(); });
    return { close() {}, overlay: null };
  }
  const opener = document.activeElement;
  const overlay = h('div', { class: `overlay overlay-${kind}` }, panel);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && onBackdrop) onBackdrop();
  });
  trapFocus(overlay, panel);

  let closed = false;
  const handle = pushLayer({
    element: overlay, // 上面再开一层时自动 inert
    onClose: () => {
      closed = true;
      overlay.classList.remove('is-visible');
      const remove = () => overlay.remove();
      overlay.addEventListener('transitionend', (e) => { if (e.target === overlay) remove(); });
      setTimeout(remove, 400); // 后备
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
      onClosed();
    },
  });
  document.body.append(overlay);
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) overlay.classList.add('is-visible'); }));
  return { overlay, close: handle.close };
}

function alertPanel({ title, message, extra, buttons }) {
  const id = `dlg-${++seq}`;
  const panel = h('div', {
    class: 'alert', role: 'dialog', 'aria-modal': 'true',
    'aria-labelledby': `${id}-title`, 'aria-describedby': message ? `${id}-msg` : null,
  },
  h('div', { class: 'alert-body' },
    h('h2', { class: 'alert-title', id: `${id}-title` }, title),
    message ? h('p', { class: 'alert-message', id: `${id}-msg` }, message) : null,
    extra),
  h('div', { class: `alert-buttons${buttons.length > 2 ? ' is-stacked' : ''}` }, buttons));
  return panel;
}

// ---------- 两钮对话框：标签一行放不下就上下叠（改版 C ⑬，Apple 对话框做法） ----------
// 焦点框画在钮里（.alert-button:focus-visible outline-offset −10px、框宽 2，框内缘离钮边 10），字要离框内缘至少 2px：
// 标签排成一行的宽（不含左右内距）要 ≤ 钮宽 − 2 × STACK_INSET。改焦点框内缩要一起改（tests/dialog-stack.test.js 对过 CSS）
export const STACK_INSET = 12;

/** 纯函数：sizes＝每颗钮 { text: 标签一行的宽, box: 钮宽 }；任一颗放不下 → true。 */
export function labelsCramped(sizes, inset = STACK_INSET) {
  return sizes.some(({ text, box }) => text > box - 2 * inset);
}

/**
 * 量一颗钮（只用 clientWidth：.alert 显示前有 transform: scale(1.12)，getBoundingClientRect 会多 12%）：
 * box＝现在（并排）的钮宽；text＝暂时改成「照内容宽、不折行、左右内距 0」量到的宽＝标签一行的宽。量完还原行内样式。
 */
export function measureLabel(btn) {
  const s = btn.style;
  const box = btn.clientWidth;
  const keep = [s.flex, s.width, s.whiteSpace, s.paddingLeft, s.paddingRight];
  s.flex = 'none';
  s.width = 'max-content';
  s.whiteSpace = 'nowrap';
  s.paddingLeft = '0px';
  s.paddingRight = '0px';
  const text = btn.clientWidth;
  [s.flex, s.width, s.whiteSpace, s.paddingLeft, s.paddingRight] = keep;
  return { text, box };
}

/** 两颗 choiceDialog 直排的顺序（纯函数，回 index）：取消类（不粗体、不红字）放下面；其余照 confirmDialog 把右边那颗（主要动作）放上面。 */
export function stackedOrder(buttons) {
  const plain = (b) => !b.bold && !b.destructive;
  return !plain(buttons[0]) && plain(buttons[1]) ? [0, 1] : [1, 0];
}

/** 对话框挂上之后量一次：任一颗放不下 → 加 is-stacked（直排规则现成）、子元素换成 stacked（［确认, 取消］）。回 true＝改成直排。 */
export function stackIfCramped(row, stacked) {
  if (!row || !row.isConnected) return false; // 有阻挡画面时 present 没把对话框放进画面
  if (!labelsCramped(stacked.map(measureLabel))) return false;
  row.classList.add('is-stacked');
  row.replaceChildren(...stacked);
  return true;
}

function alertButton(label, { style = 'default', bold = false, onClick } = {}) {
  return h('button', {
    type: 'button',
    class: `alert-button${style === 'destructive' ? ' is-destructive' : ''}${bold ? ' is-bold' : ''}`,
    on: { click: onClick },
  }, label);
}

/** 确认对话框；requireText：输入完全相同的文字才能按确认。回传 true / false。 */
export function confirmDialog({
  title, message, confirmLabel, cancelLabel = '取消', destructive = false, requireText,
}) {
  return new Promise((resolve) => {
    let result = false;
    let input = null;
    const confirmBtn = alertButton(confirmLabel, {
      style: destructive ? 'destructive' : 'default',
      bold: !destructive, // 非破坏性时确认是建议动作（粗体）；破坏性时不设为默认按钮
      onClick: () => { result = true; close(); },
    });
    const cancelBtn = alertButton(cancelLabel, { onClick: () => close() });
    if (typeof requireText === 'string') {
      input = h('input', {
        class: 'alert-input', type: 'text', autocomplete: 'off', autocapitalize: 'off',
        autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done',
        'aria-label': `请输入「${requireText}」以确认`, placeholder: requireText,
      });
      confirmBtn.disabled = true;
      input.addEventListener('input', () => { confirmBtn.disabled = input.value !== requireText; });
      input.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return; // 输入法组字中
        if (e.key === 'Enter' && !confirmBtn.disabled) { e.preventDefault(); confirmBtn.click(); }
      });
    }
    // HIG：取消在前（leading），主要动作在后（trailing）
    // 输入框视觉保持 iOS 的紧凑高度，外层包一个 ≥44px 的点击区
    const field = input
      ? h('div', {
        class: 'alert-field',
        on: { pointerdown: (e) => { if (e.target !== input) { e.preventDefault(); input.focus(); } } },
      }, input)
      : null;
    const panel = alertPanel({ title, message, extra: field, buttons: [cancelBtn, confirmBtn] });
    const { close } = present({ kind: 'alert', panel, onClosed: () => resolve(result) });
    // ⑬ 标签一行放不下 → 上下叠、确认在上取消在下；要在放焦点之前换（移动聚焦中的钮会掉焦点）
    stackIfCramped(panel.querySelector('.alert-buttons'), [confirmBtn, cancelBtn]);
    (input || (destructive ? cancelBtn : confirmBtn)).focus({ preventScroll: true });
  });
}

/**
 * 多选一对话框。buttons：[{label, value, bold, destructive, keepOpen, onClick, focus}]。三个以上会直排。
 * 一定要有一个能关窗的「取消」类按钮（iPhone 没有 Esc，alert 点背景也不关）。
 * keepOpen 的按钮只在点击事件里同步呼叫 onClick、不关窗（例如导出 CSV：navigator.share 要在手势里）。
 * 回传按下的 value；Esc 关掉回 null。
 */
export function choiceDialog({ title, message, buttons }) {
  return new Promise((resolve) => {
    let result = null;
    let close = () => {};
    const els = buttons.map((b) => alertButton(b.label, {
      style: b.destructive ? 'destructive' : 'default',
      bold: !!b.bold,
      onClick: () => {
        if (b.keepOpen) { if (b.onClick) b.onClick(); return; }
        result = b.value ?? null;
        close();
      },
    }));
    const panel = alertPanel({ title, message, buttons: els });
    ({ close } = present({ kind: 'alert', panel, onClosed: () => resolve(result) }));
    // ⑬ 两颗时：标签一行放不下 → 上下叠（取消类在下）；三颗以上一开始就直排。要在放焦点之前换
    if (els.length === 2) stackIfCramped(panel.querySelector('.alert-buttons'), stackedOrder(buttons).map((i) => els[i]));
    const fi = buttons.findIndex((b) => b.focus);
    const bi = buttons.findIndex((b) => b.bold);
    els[fi >= 0 ? fi : bi >= 0 ? bi : els.length - 1].focus({ preventScroll: true });
  });
}

/** 只有「好」按钮的讯息对话框。 */
export function messageDialog({ title, message }) {
  return new Promise((resolve) => {
    const ok = alertButton('好', { bold: true, onClick: () => close() });
    const panel = alertPanel({ title, message, buttons: [ok] });
    const { close } = present({ kind: 'alert', panel, onClosed: () => resolve() });
    ok.focus({ preventScroll: true });
  });
}

/**
 * 「正在…」遮罩（2f-2 审核 4）：没有按钮、Esc 关不掉（onDismiss 不做事），入栈让底下整个画面 inert。
 * 读屏（用户选方案 B＋a）：面板是有名称的 dialog；焦点放在那句字上（iOS VoiceOver 落在叶子元素上，
 * 一定念得到、等待中手指摸得到；可能连对话框名称念两次）。静态、没有动画转圈（效能规则）。回 close()。
 */
export function busyOverlay(text) {
  const opener = document.activeElement; // 底下变 inert 时焦点会被移走：关闭时还回去（复审 3）
  const msg = h('p', { class: 'alert-title', tabindex: '-1' }, text);
  const panel = h('div', { class: 'alert alert-busy', role: 'dialog', 'aria-modal': 'true', 'aria-label': text },
    h('div', { class: 'alert-body' }, msg));
  const overlay = h('div', { class: 'overlay overlay-alert' }, panel);
  const handle = pushLayer({ element: overlay, onDismiss: () => {}, locked: true }); // locked：Telegram 返回键不出现
  document.body.append(overlay);
  msg.focus({ preventScroll: true });
  requestAnimationFrame(() => requestAnimationFrame(() => { if (overlay.isConnected) overlay.classList.add('is-visible'); }));
  return () => {
    handle.close(); // 同步解除底下的 inert，接着开的对话框才拿得到正确的 opener
    overlay.remove();
    if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
  };
}

/** 底部 action sheet；回传被按的 label，取消 / Esc / 点背景 → null。 */
export function actionSheet({ title, message, actions }) {
  return new Promise((resolve) => {
    let result = null;
    const id = `dlg-${++seq}`;
    const pick = (label) => () => { result = label; close(); };
    const main = actions.filter((a) => a.style !== 'cancel');
    const cancel = actions.find((a) => a.style === 'cancel');
    const head = title || message
      ? h('div', { class: 'sheet-head' },
        title ? h('h2', { class: 'sheet-title', id: `${id}-title` }, title) : null,
        message ? h('p', { class: 'sheet-message', id: `${id}-msg` }, message) : null)
      : null;
    const buttons = main.map((a) => h('button', {
      type: 'button', class: `sheet-button${a.style === 'destructive' ? ' is-destructive' : ''}`,
      on: { click: pick(a.label) },
    }, a.label));
    const cancelBtn = h('button', {
      type: 'button', class: 'sheet-button sheet-cancel', on: { click: () => close() },
    }, cancel ? cancel.label : '取消');
    const panel = h('div', {
      class: 'action-sheet', role: 'dialog', 'aria-modal': 'true',
      'aria-labelledby': title ? `${id}-title` : null,
      'aria-describedby': message ? `${id}-msg` : null,
      'aria-label': title ? null : '选项',
    },
    h('div', { class: 'sheet-group' }, head, buttons),
    cancelBtn);
    const { close } = present({
      kind: 'sheet', panel, onClosed: () => resolve(result), onBackdrop: () => close(),
    });
    (buttons[0] || cancelBtn).focus({ preventScroll: true });
  });
}
