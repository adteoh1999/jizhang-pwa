// 登录画面：欢迎 → 邮箱（＋邀请码）→ 6 位数验证码 →（Telegram 模式）确认连接。欢迎页（3c-1）：倾斜的示例结余卡＋两张账单卡、左上小标志（App 图标）、单行标题；其余照登录页预览（晨雾背景、按钮紧跟输入框）。
// 流程逻辑都在 js/login-flow.js；这里只负责画、绑事件、键盘、倒数。
// 规则：DOM 一次建好，状态变化只改文字与属性，不重建输入框（内容、焦点、键盘不丢）。
import { h } from './dom.js';
import { icon } from './icons.js';
import { isIosBrowserTab } from './install-hint.js';
import { confirmDialog, choiceDialog } from './dialogs.js';
import { createExporter, canShareCsv, withCardsNote, TG_EXPORT_SWITCH_TEXT } from './export-csv.js';
import { animate, fade, reducedMotion, EASE_OUT } from './motion.js';
import { announce } from './announce.js';
import { onDepthChange } from './nav.js';
import { createLoginFlow } from '../login-flow.js';
import { setPageBack, clearPageBack } from '../tg-chrome.js';
// 另起一行、不跟上一行合并：tests/tg-chrome-wiring.test.js:59 逐字锁上一行（同 app.js:25–26 的做法，第 6 件 Task 12b）
import { tgBackAvailable } from '../tg-chrome.js';
import { splashLeaveWhenReady } from '../splash.js';
import { registerEmail, requestOtp, verifyOtp, logoutServer } from '../auth.js';
import { announceLedgerReset } from '../ledger-channel.js';

export const LOGIN_TEXT = Object.freeze({
  welcomeTitle: '我的小账本',   // 3c-1 用户定稿：短、像真人说的话，没有副标题
  brandName: '记账',
  welcomeButton: '用邮箱登录',
  welcomeFoot: '第一次使用需要邀请码',
  emailTitle: '登录',
  emailSub: '我们会寄一组 6 位数验证码到你的邮箱。',
  emailSubTail: '到你的邮箱。',
  emailLabel: '邮箱',
  inviteLabel: '邀请码（第一次使用才需要）',
  invitePlaceholder: '例如 K7MP-Q4XZ',
  inviteHint: '已经注册过的邮箱，不用再填。',
  sendButton: '发送验证码',
  sending: '正在发送…',
  codeTitle: '输入验证码',
  codeLabel: '6 位数验证码',
  codeAuto: '输满 6 位会自动登录。',
  // 3f（用户 2026-11-28 定稿）：口语、简短
  privacyNote: '你的账会存在服务器上，管理的人在后台看得到。详细看 设置 › 关于。',
  privacyNoteTail: '详细看 设置 › 关于。',
  spamHint: '信也可能在垃圾邮件里。',
  codeButton: '进入记账',
  signingIn: '正在登录…',
  resendButton: '重新发送验证码',
  safariHint: '请先加到主屏幕再使用：点 分享 → 添加到主屏幕。在这里登录后，加到主屏幕还要再登录一次。',
  switchTitle: (n) => (n > 0 ? `还有 ${n} 笔记录没上传` : '还有没上传的改动'),
  switchMessage: '换成新账号会清除这台设备上的账本。已上传的记录还在原来的账号里，没上传的会消失。可以先导出 CSV，或取消后用原来的账号登录、等它上传完。',
  switchMessageNoExport: '换成新账号会清除这台设备上的账本。已上传的记录还在原来的账号里，没上传的会消失。要保留，请取消后用原来的账号登录、等它上传完。',
  switchExport: '导出 CSV',
  switchClear: '清除并登录',
  switchCancel: '取消登录',
  clearTitle: '清除没上传的记录？',
  clearMessage: 'CSV 存好了吗？清除后无法恢复。',
  clearMessageNoExport: '清除后无法恢复。',
  clearConfirm: '清除',
  sentTo: (email) => `已寄到 ${email}，10 分钟内有效。`,
  sentToTail: '10 分钟内有效。',
  resendIn: (sec) => `没收到？${sec} 秒后可以重新发送`,
  // 3b-8：Telegram 模式
  linkTitle: '连接 Telegram',
  linkNote: '连接后，这个 Telegram 账号可以直接打开、修改这本账。只连接你自己的 Telegram。',
  linkButton: '连接',
  linking: '正在连接…',
  linkCancel: '取消',
  tgEmailHint: '登录后会连接到这个 Telegram。',
  tgNameFallback: '这个 Telegram',
});

/**
 * 连接确认句的片段：「要把 Telegram 用户 ＜名字＞ 连接到 ＜邮箱＞ 吗？」（名字空 →「要把这个 Telegram 连接到…」）。
 * 回 [{text, strong?}]；名字是对方填的，画的时候一律当文字（h() 用 text node），不解析。
 */
export function linkLeadParts(label, email) {
  const name = typeof label === 'string' ? label.trim() : '';
  const lead = name
    ? [{ text: '要把 Telegram 用户 ' }, { text: name, strong: true }, { text: ' 连接到 ' }]
    : [{ text: '要把' }, { text: LOGIN_TEXT.tgNameFallback, strong: true }, { text: ' 连接到 ' }];
  return [...lead, { text: email, strong: true }, { text: ' 吗？' }];
}

/** 平台不同时多／少显示的东西：Telegram 里没有「加到主屏幕」这回事，邮箱页改提示会连接这个 Telegram。 */
export function loginExtras({ telegram, iosTab }) {
  return { safari: !telegram && !!iosTab, tgHint: !!telegram };
}

/**
 * 键盘挡住表单时要往上移多少 px（纯函数）。
 * blockTop / blockBottom / focusTop：表单块与正在输入的栏位「现在量到」的位置（已含目前实际的位移 currentLift）；
 * 可见范围是 [vvOffsetTop, vvOffsetTop + vvHeight]。上限：表单顶端不高于 minTop，
 * 而且正在输入的栏位顶端不能被推出可见范围（留 8px）——大字级 + 小屏幕时优先让输入框看得到。
 */
export function keyboardLift({ blockTop, blockBottom, currentLift = 0, vvHeight, vvOffsetTop = 0, minTop = 0, focusTop = null, gap = 12 }) {
  const top = blockTop + currentLift;
  const bottom = blockBottom + currentLift;
  const need = bottom + gap - (vvOffsetTop + vvHeight);
  if (need <= 0) return 0;
  let cap = top - minTop;
  if (Number.isFinite(focusTop)) cap = Math.min(cap, focusTop + currentLift - (vvOffsetTop + 8));
  return Math.max(0, Math.min(need, cap));
}

/**
 * 错误区写入器（可注入计时器，方便测试）。fresh：同一句再出现也要重念（先清空、delay 后写回）。
 * 每次调用都作废还没写回的那一次——包括「目标文字和现在一样」直接返回的情况：
 * 否则延迟写回期间错误被清掉（节点本来就是空的），旧句子仍会在 delay 后复活。
 */
export function makeErrorWriter({ alive = () => true, delay = 60, schedule = setTimeout } = {}) {
  let seq = 0;
  return function sayError(node, text, fresh) {
    const my = ++seq;
    if (!fresh && node.textContent === text) return;
    if (fresh && text && node.textContent === text) {
      node.textContent = '';
      schedule(() => { if (alive() && my === seq) node.textContent = text; }, delay);
      return;
    }
    node.textContent = text;
  };
}

/** 把句尾 tail 拆出来（整组不断行用）：[前段, tail]；句子不是以 tail 结尾、或整句就是 tail → [原句, null]。 */
export function splitTail(text, tail) {
  if (typeof text !== 'string' || !tail || text === tail || !text.endsWith(tail)) return [text, null];
  return [text.slice(0, -tail.length), tail];
}

/** 验证码 6 格的显示内容：下一个要输入的那格 active。 */
export function codeCells(code) {
  const s = typeof code === 'string' ? code : '';
  return Array.from({ length: 6 }, (_, i) => ({ v: s[i] || '', active: i === s.length }));
}

// 欢迎页进场（3c-1）：品牌、结余卡、两张账单卡、标题、按钮区依序升起；只动 opacity / transform，只播一次
export const ENTRANCE = Object.freeze({ duration: 220, delays: Object.freeze([0, 40, 80, 120, 150, 180]) });
/**
 * 欢迎页进场怎么播：只在登录画面一挂上、第一个显示的就是欢迎页时播（登出后重新挂上会再播一次）；
 * 从邮箱页／连接页返回、或开机恢复到邮箱／验证码页 → 'none'（返回照旧整页淡入）。减少动态 → 'fade'。
 */
export function entrancePlan({ prevStep, step, reduced }) {
  if (prevStep || step !== 'welcome') return 'none';
  return reduced ? 'fade' : 'stagger';
}
export function entranceKeyframes() {
  return [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }];
}

// 欢迎页示例卡：App 自己的柠檬结余卡（.wl-card 跟首页结余卡共用柠檬卡规则）＋两张账单卡（假资料，整块对读屏隐藏）。
// 外层 .wl-layer 给进场动画用，内层 .wl-card / .wl-tx 负责倾斜，两者不抢 transform。
const SAMPLE = Object.freeze({
  label: '本月结余', cur: 'RM', int: '2,486', dec: '.50',
  income: ['收入', 'RM 3,000.00'], expense: ['支出', 'RM 513.50'],
  tx1: ['food', '餐饮', '午餐 椰浆饭', '\u2212RM 12.50', false],
  tx2: ['salary', '工资', '十一月', '+RM 3,000.00', true],
});
function welcomeHero() {
  const flow = (name, [k, v]) => h('div', { class: 'wl-flow-item' },
    h('span', { class: 'wl-flow-k' }, icon(name, 12), k), h('span', { class: 'wl-flow-v' }, v));
  const tx = (layer, [ic, name, note, amt, income]) => h('div', { class: `wl-layer ${layer}` },
    h('div', { class: 'wl-tx' },
      h('span', { class: 'wl-tx-ic', 'data-icon': ic }, icon(ic, 22)),
      h('span', { class: 'wl-tx-t' }, h('span', { class: 'wl-tx-name' }, name), h('span', { class: 'wl-tx-note' }, note)),
      h('span', { class: income ? 'wl-tx-amt is-income' : 'wl-tx-amt' }, amt)));
  const card = h('div', { class: 'wl-layer wl-layer-card' },
    h('div', { class: 'wl-card' },
      h('div', { class: 'wl-card-label' }, SAMPLE.label),
      h('div', { class: 'wl-amt' },
        h('span', { class: 'wl-amt-cur' }, SAMPLE.cur), h('span', { class: 'wl-amt-int' }, SAMPLE.int), h('span', { class: 'wl-amt-dec' }, SAMPLE.dec)),
      h('div', { class: 'wl-flow' }, flow('arrow-up', SAMPLE.income), flow('arrow-down', SAMPLE.expense))));
  const tx1 = tx('wl-layer-tx1', SAMPLE.tx1);
  const tx2 = tx('wl-layer-tx2', SAMPLE.tx2);
  const el = h('div', { class: 'wl-hero', 'aria-hidden': 'true' }, h('div', { class: 'wl-stage' }, tx2, tx1, card));
  return { el, card, tx1, tx2 };
}

/**
 * 换账号、本地还有没上传的记录（审核 M5）：先「导出 CSV」（在点击里直接导出、不关窗），
 * 再「清除并登录」→ 第二个破坏性确认；第二个按取消 → 回到第一个。回 true = 清除。
 */
// exportable：false → 不提供「导出 CSV」（Telegram 里只有能分享 CSV 时才提供，3c-2）
export async function askReset(store, { txCount }, { choice = choiceDialog, confirm = confirmDialog, exporter = createExporter, exportable = true } = {}) {
  const T = LOGIN_TEXT;
  const exportCsv = exportable ? exporter(store, { tgFallback: TG_EXPORT_SWITCH_TEXT }) : null; // 记录还没上传：不叫人去浏览器导出
  // 先收起键盘：关对话框时焦点回到验证码栏，iOS 会在两个对话框之间弹一下键盘（审核 S-6）
  if (globalThis.document && document.activeElement && document.activeElement.blur) document.activeElement.blur();
  for (;;) {
    const v = await choice({
      title: T.switchTitle(txCount),
      message: exportable ? withCardsNote(store, T.switchMessage) : T.switchMessageNoExport, // 有卡片时最后加卡包那句（第 4 件）
      // 直排三个：建议动作（导出）最上、红字清除、取消在最下且有焦点（Enter 不会直接清除）
      buttons: [
        ...(exportable ? [{ label: T.switchExport, bold: true, keepOpen: true, onClick: exportCsv }] : []),
        { label: T.switchClear, destructive: true, value: 'clear' },
        { label: T.switchCancel, value: 'cancel', focus: true },
      ],
    });
    if (v !== 'clear') return false;
    const message = exportable ? T.clearMessage : T.clearMessageNoExport;
    if (await confirm({ title: T.clearTitle, message, confirmLabel: T.clearConfirm, destructive: true })) return true;
  }
}

/**
 * 挂载登录画面。store：读写 meta、换账号时导出与清除；fetchFn：fetch；onSignedIn(session)。
 * 回 { destroy() }。登录成功时会先自动 destroy 再叫 onSignedIn。
 */
export function mountLogin(root, { store, fetchFn, onSignedIn, now = () => Date.now(), telegram = null }) {
  splashLeaveWhenReady(); // 开场还在：登录页先画在开场底下，开场播完才淡掉（第 6 件 Task 12e，用户 12-13 选）
  const T = LOGIN_TEXT;
  const cleanups = [];
  let destroyed = false;
  let timer = null;
  let lift = 0;
  let prevStep = null;

  const flow = createLoginFlow({
    api: {
      registerEmail: (email, invite) => registerEmail(fetchFn, email, invite),
      requestOtp: (email) => requestOtp(fetchFn, email),
      verifyOtp: (email, code, nowMs) => verifyOtp(fetchFn, email, code, nowMs),
      discardSession: (s) => logoutServer(fetchFn, s.access_token),
    },
    store,
    now,
    confirmReset: (info) => askReset(store, info, { exportable: !telegram || canShareCsv() }), // Telegram：能分享才给「先导出」（3c-2）
    onReset: announceLedgerReset,
    onSignedIn: (s) => { destroy(); onSignedIn(s); },
    // initData 过期的挡画面是终点：先拆掉自己（停计时器与监听、清 Telegram 返回键），再交给 app.js（审核 M2）
    telegram: telegram && { ...telegram, onInitStale: () => { destroy(); telegram.onInitStale(); } },
  });
  // Telegram 返回键（3c-2）：邮箱／验证码步骤才有，跟页面上的返回键做同一件事（PWA 里 setPageBack 不做事）
  const tgBack = () => flow.back();
  let backStep = null;
  const extras = loginExtras({ telegram, iosTab: isIosBrowserTab() });
  // 第 6 件 Task 12b（用户 12-12 停点 2）：Telegram 的返回键能用（tg-chrome 装上了、6.1 以上）就不画 App 的「‹」，
  // 只留 Telegram 的返回（同 page-bar.js 的规则）。旧版 Telegram（返回键不能用）、主屏幕 App、浏览器照样画（保底）。
  // 开页时算一次：Telegram 里 tg-chrome 在挂登录页之前就装好了（app.js boot）。焦点本来就不放在「‹」上，不用改。
  const hideBack = tgBackAvailable();

  // ---------- 共用小件 ----------
  const primary = (label, attrs = {}) => h('button', { class: 'login-primary pressable', ...attrs }, label);
  // 不画时回 null（h() 跳过 null 子元素）
  const backBtn = (label) => (hideBack ? null
    : h('button', { type: 'button', class: 'login-back pressable', 'aria-label': label, on: { click: () => flow.back() } }, icon('chevron-left', 24)));
  const statusRows = () => ({
    notice: h('p', { class: 'login-notice' }),   // 提示改走 announce()，这里不设 aria-live（免得念两次）
    error: h('p', { class: 'login-error', role: 'alert' }),
  });
  // 句尾那一段包成 .nowrap（过宽时 CSS 仍让它在段内换行）
  const withTail = (text, tail) => {
    const [head, t] = splitTail(text, tail);
    return t ? [head, h('span', { class: 'nowrap' }, t)] : [head];
  };
  // 3f 隐私小字：「详细看 设置 › 关于。」整段不拆；第一句句尾「看得到。」也不拆（320 宽「到。」落单）
  const privacyNoteParts = () => {
    const [head, tail] = splitTail(T.privacyNote, T.privacyNoteTail);
    return [...withTail(head, '看得到。'), h('span', { class: 'nowrap' }, tail)];
  };
  const safariHint = () => (extras.safari
    ? h('div', { class: 'install-hint login-hint', role: 'note' },
      h('span', { class: 'install-hint-icon' }, icon('square-arrow-up', 20)),
      h('p', { class: 'install-hint-text' }, T.safariHint))
    : null);

  // ---------- 1. 欢迎 ----------
  const brand = h('div', { class: 'wl-brand' }, h('img', { class: 'wl-badge', src: './icons/icon-180.png', alt: '', width: 34, height: 34 }), h('span', { class: 'wl-name' }, T.brandName));
  const hero = welcomeHero();
  const welcomeTitle = h('h1', { class: 'login-title login-title-welcome', id: 'login-title-welcome', tabindex: '-1' }, T.welcomeTitle);
  const welcomeCta = h('div', { class: 'wl-cta' },
    primary(T.welcomeButton, { type: 'button', on: { click: () => flow.goEmail() } }),
    h('p', { class: 'login-footnote' }, T.welcomeFoot));
  const welcome = h('section', { class: 'login-step login-welcome', 'data-step': 'welcome', 'aria-labelledby': 'login-title-welcome' },
    brand, safariHint(), hero.el, welcomeTitle, welcomeCta);
  // 照 entrancePlan 播（必须和 hidden = false 在同一次 render 里同步呼叫，否则会先闪出完整画面）
  const playEntrance = (plan) => {
    if (plan === 'fade') { fade(welcome, 'in', { id: 'login' }); return; }
    [brand, hero.card, hero.tx1, hero.tx2, welcomeTitle, welcomeCta].forEach((node, i) => animate(node, entranceKeyframes(),
      { duration: ENTRANCE.duration, delay: ENTRANCE.delays[i], easing: EASE_OUT, id: 'login' }));
  };

  // ---------- 2. 邮箱 ----------
  const emailInput = h('input', {
    class: 'login-input', id: 'login-email', type: 'email', inputmode: 'email', autocomplete: 'email',
    autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'next', placeholder: 'you@example.com',
  });
  const inviteInput = h('input', {
    class: 'login-input login-input-invite', id: 'login-invite', type: 'text', autocomplete: 'off',
    autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'send', placeholder: T.invitePlaceholder,
  });
  const emailStatus = statusRows();
  const sendBtn = primary(T.sendButton, { type: 'submit' });
  const emailTitle = h('h1', { class: 'login-title', id: 'login-title-email', tabindex: '-1' }, T.emailTitle);
  const emailForm = h('form', { class: 'login-form', novalidate: true },
    h('label', { class: 'login-field', for: 'login-email' }, h('span', { class: 'login-label' }, T.emailLabel)),
    emailInput,
    h('label', { class: 'login-field', for: 'login-invite' }, h('span', { class: 'login-label' }, T.inviteLabel)),
    inviteInput,
    h('p', { class: 'login-field-hint', id: 'login-invite-hint' }, T.inviteHint),
    emailStatus.notice, emailStatus.error, sendBtn);
  inviteInput.setAttribute('aria-describedby', 'login-invite-hint');
  // 邮箱栏按「下一个」跳到邀请码，不直接送出
  emailInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); inviteInput.focus(); }
  });
  // 改动出错的栏位：红字与红框立刻消失（不用等再按一次送出）
  emailInput.addEventListener('input', () => flow.editField('email'));
  inviteInput.addEventListener('input', () => flow.editField('invite'));
  emailForm.addEventListener('submit', (e) => { e.preventDefault(); flow.submitEmail(emailInput.value, inviteInput.value); });
  // Safari 提示放在 .login-body 里：键盘上移时和标题一起移动，不会叠在一起
  const emailBody = h('div', { class: 'login-body' }, safariHint(), backBtn('返回'), emailTitle,
    h('p', { class: 'login-sub' }, withTail(T.emailSub, T.emailSubTail), extras.tgHint ? [h('br'), T.tgEmailHint] : null), emailForm,
    h('p', { class: 'login-footnote' }, privacyNoteParts()));
  const emailStep = h('section', { class: 'login-step', 'data-step': 'email', 'aria-labelledby': 'login-title-email' }, emailBody);

  // ---------- 3. 验证码 ----------
  const cells = Array.from({ length: 6 }, () => h('div', { class: 'login-cell' }));
  const codeInput = h('input', {
    class: 'login-code-input', id: 'login-code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code',
    pattern: '[0-9]*', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done',
    'aria-describedby': 'login-code-desc login-code-auto',
  });
  const codeDesc = h('p', { class: 'login-sub', id: 'login-code-desc' });
  const resendText = h('span', { class: 'login-resend-text' });
  // 重发后这个按钮会被藏起来：焦点移回验证码框，不要掉到页首
  const resendBtn = h('button', {
    type: 'button', class: 'login-link pressable', hidden: true,
    on: { click: () => flow.resend().then(() => { if (!destroyed && flow.state.step === 'code') codeInput.focus({ preventScroll: true }); }) },
  }, T.resendButton);
  const codeStatus = statusRows();
  const enterBtn = primary(T.codeButton, { type: 'submit' });
  const codeTitle = h('h1', { class: 'login-title', id: 'login-title-code', tabindex: '-1' }, T.codeTitle);
  const codeForm = h('form', { class: 'login-form', novalidate: true },
    h('label', { class: 'sr-only', for: 'login-code' }, T.codeLabel),
    h('div', { class: 'login-code' }, h('div', { class: 'login-cells', 'aria-hidden': 'true' }, cells), codeInput),
    h('span', { class: 'sr-only', id: 'login-code-auto' }, T.codeAuto),
    h('p', { class: 'login-resend' }, resendText, resendBtn),
    h('p', { class: 'login-spam' }, T.spamHint),
    codeStatus.notice, codeStatus.error, enterBtn);
  codeInput.addEventListener('input', () => { flow.inputCode(codeInput.value).catch((e) => console.error(e)); });
  // 游标固定在最后（6 格只显示，不支援从中间插入）
  const caretToEnd = () => { const n = codeInput.value.length; try { codeInput.setSelectionRange(n, n); } catch { /* 部分类型不支援 */ } };
  codeInput.addEventListener('focus', caretToEnd);
  codeInput.addEventListener('click', caretToEnd);
  codeForm.addEventListener('submit', (e) => { e.preventDefault(); flow.submitCode().catch((err) => console.error(err)); });
  const codeBody = h('div', { class: 'login-body' }, safariHint(), backBtn('返回，换一个邮箱'), codeTitle, codeDesc, codeForm);
  const codeStep = h('section', { class: 'login-step', 'data-step': 'code', 'aria-labelledby': 'login-title-code' }, codeBody);

  // ---------- 4. 确认连接 Telegram（只有 Telegram 模式会走到） ----------
  const linkLead = h('p', { class: 'login-sub login-link-lead' });
  const linkStatus = statusRows();
  const linkBtn = primary(T.linkButton, { type: 'button', on: { click: () => flow.confirmLink().catch((e) => console.error(e)) } });
  const linkCancelBtn = h('button', { type: 'button', class: 'login-secondary pressable', on: { click: () => flow.cancelLink() } }, T.linkCancel);
  const linkTitle = h('h1', { class: 'login-title', id: 'login-title-link', tabindex: '-1' }, T.linkTitle);
  const linkBody = h('div', { class: 'login-body' }, linkTitle, linkLead,
    h('p', { class: 'login-field-hint login-link-note' }, T.linkNote),
    linkStatus.notice, linkStatus.error, linkBtn, linkCancelBtn);
  const linkStep = h('section', { class: 'login-step', 'data-step': 'link', 'aria-labelledby': 'login-title-link' }, linkBody);
  let linkLeadKey = null;

  const steps = { welcome, email: emailStep, code: codeStep, link: linkStep };
  const el = h('div', { class: 'login' }, welcome, emailStep, codeStep, linkStep);
  for (const node of Object.values(steps)) node.hidden = true; // start() 读完前三步都不显示（避免欢迎页一闪）
  root.replaceChildren(el);

  // 有对话框（换账号确认）时，登录页不可操作、VoiceOver 也不会读到后面
  cleanups.push(onDepthChange((d) => { el.inert = d > 0; }));

  // ---------- 文字区 ----------
  // 错误：同一句再出现（序号变了）先清空再写，role=alert 才会再念
  const sayError = makeErrorWriter({ alive: () => !destroyed });

  // ---------- 倒数 ----------
  function updateResend() {
    const left = flow.resendLeft();
    resendText.textContent = left > 0 ? T.resendIn(left) : '';
    resendText.hidden = left === 0;
    resendBtn.hidden = left > 0;
    if (left === 0 && timer) { clearInterval(timer); timer = null; }
  }
  function startTimer() {
    if (timer) clearInterval(timer);
    timer = null;
    updateResend();
    if (flow.resendLeft() > 0) timer = setInterval(updateResend, 1000);
  }

  // ---------- 键盘：整块往上移（只用 transform） ----------
  function activeBody() {
    const st = flow.state.step;
    return st === 'email' ? emailBody : st === 'code' || st === 'done' ? codeBody : null;
  }
  // 实际的位移（过渡动画中途也对），不用目标值
  function actualLift(body) {
    const tf = getComputedStyle(body).transform;
    if (!tf || tf === 'none') return 0;
    try { return -new DOMMatrixReadOnly(tf).m42; } catch { return 0; }
  }
  function updateLift() {
    const vv = window.visualViewport;
    const body = activeBody();
    if (!vv || !body) return;
    const form = body.querySelector('.login-form');
    const first = body.firstElementChild;        // Safari 提示、返回键或标题（Telegram 里没有返回键）：表单最多移到它原本的位置
    const cur = actualLift(body);
    const r = form.getBoundingClientRect();
    const focused = body.contains(document.activeElement) && document.activeElement.matches('input')
      ? document.activeElement.getBoundingClientRect().top : null;
    let next = keyboardLift({
      blockTop: r.top, blockBottom: r.bottom, currentLift: cur,
      vvHeight: vv.height, vvOffsetTop: vv.offsetTop,
      minTop: first.getBoundingClientRect().top + cur, focusTop: focused,
    });
    const rounded = Math.round(next); // 取整＋容差：避免 1/64px 的差异来回触发过渡
    if (Math.abs(rounded - lift) >= 1) {
      lift = rounded;
      next = rounded;
      body.style.transform = next ? `translateY(${-next}px)` : '';
    }
  }
  let liftQueued = false;
  const queueLift = () => {
    if (liftQueued || destroyed) return;
    liftQueued = true;
    requestAnimationFrame(() => { liftQueued = false; if (!destroyed) updateLift(); });
  };
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', queueLift);
    window.visualViewport.addEventListener('scroll', queueLift);
    cleanups.push(() => {
      window.visualViewport.removeEventListener('resize', queueLift);
      window.visualViewport.removeEventListener('scroll', queueLift);
    });
  }
  el.addEventListener('focusin', queueLift);
  // 位移过渡结束再量一次（过渡中途量到的若不准，这里补正）
  for (const b of [emailBody, codeBody]) b.addEventListener('transitionend', queueLift);

  // 回到前景：倒数用 sentAt 重算（iOS 背景会停计时器）、检查验证码是否过期
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    flow.checkExpiry();
    if (flow.state.step === 'code') startTimer();
  };
  document.addEventListener('visibilitychange', onVisible);
  cleanups.push(() => document.removeEventListener('visibilitychange', onVisible));

  // ---------- 画面 ----------
  let prevBusy = false;
  let prevErrorSeq = 0;
  let prevNoticeSeq = 0;
  let sentText = null;
  function render(s) {
    if (destroyed || !s.ready) return;
    // 用原始的 s.step（done 不给返回）；步骤变了才呼叫（每输入一位验证码都会 render）
    if (s.step !== backStep) {
      backStep = s.step;
      if (s.step === 'email' || s.step === 'code') setPageBack(tgBack);
      else clearPageBack(tgBack);
    }
    const step = s.step === 'done' ? (prevStep === 'link' ? 'link' : 'code') : s.step;
    const changed = step !== prevStep;

    // 邮箱页：回来时预先填好
    if (step === 'email' && changed && !emailInput.value && s.email) emailInput.value = s.email;
    // 验证码页
    const sent = T.sentTo(s.email);
    if (sent !== sentText) { sentText = sent; codeDesc.replaceChildren(...withTail(sent, T.sentToTail)); }
    if (codeInput.value.replace(/\D/g, '').slice(0, 6) !== s.code) codeInput.value = s.code;
    // 连接页：名字、邮箱一律当文字
    const leadKey = `${s.linkLabel}\n${s.linkEmail}`;
    if (leadKey !== linkLeadKey) {
      linkLeadKey = leadKey;
      linkLead.replaceChildren(...linkLeadParts(s.linkLabel, s.linkEmail).map((p) => (p.strong ? h('strong', null, p.text) : p.text)));
    }
    codeCells(s.code).forEach((c, i) => {
      cells[i].textContent = c.v;
      cells[i].classList.toggle('is-active', c.active && !s.busy);
    });

    if (changed) {
      // 先显示新步骤、移焦点，再藏旧步骤（有焦点的输入框先被藏起来，iOS 会收键盘）
      const next = steps[step];
      next.hidden = false;
      for (const b of [emailBody, codeBody, linkBody]) b.style.transform = '';
      lift = 0;
      const entry = entrancePlan({ prevStep, step, reduced: reducedMotion() });
      if (entry !== 'none') playEntrance(entry);
      else if (prevStep && !reducedMotion()) fade(next, 'in', { id: 'login' });
      if (step === 'code') {
        startTimer();
        codeInput.focus({ preventScroll: true });
      } else {
        if (timer) { clearInterval(timer); timer = null; }
        if (step === 'email' && prevStep === 'welcome') emailInput.focus({ preventScroll: true });
        else if (prevStep) ({ welcome: welcomeTitle, email: emailTitle, link: linkTitle })[step].focus({ preventScroll: true });
      }
      for (const [k, node] of Object.entries(steps)) if (k !== step) node.hidden = true;
    } else if (step === 'code') {
      updateResend();
      if (flow.resendLeft() > 0 && !timer) startTimer();
    }

    // 讯息
    const status = step === 'code' ? codeStatus : step === 'link' ? linkStatus : emailStatus;
    for (const other of [codeStatus, emailStatus, linkStatus]) {
      if (other === status) continue;
      other.notice.textContent = '';
      other.error.textContent = '';
    }
    status.notice.textContent = s.notice || '';
    // 提示（过期、已重新发送…）：步骤切换同时出现的字 VoiceOver 常不念，改走 announce
    if (s.notice && s.noticeSeq !== prevNoticeSeq) announce(s.notice);
    const freshError = s.errorSeq !== prevErrorSeq;
    sayError(status.error, s.error || '', freshError || changed);

    // 送出中：按钮文字只跟自己的动作
    sendBtn.textContent = s.busy === 'send' ? T.sending : T.sendButton;
    enterBtn.textContent = s.busy === 'verify' ? T.signingIn : T.codeButton;
    linkBtn.textContent = s.busy === 'link' ? T.linking : T.linkButton;
    for (const b of [sendBtn, enterBtn, resendBtn, linkBtn, linkCancelBtn]) b.setAttribute('aria-disabled', s.busy ? 'true' : 'false');
    if (s.busy === 'verify' && prevBusy !== 'verify') announce('正在登录');
    if (s.busy === 'link' && prevBusy !== 'link') announce('正在连接');

    // 栏位标示错误（aria-invalid 要是字串 "true"，空值等于没错）
    for (const [field, input] of [['email', emailInput], ['invite', inviteInput]]) {
      if (s.error && s.errorField === field) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
    if (s.error && freshError && step === 'email') {
      if (s.errorField === 'invite') inviteInput.focus({ preventScroll: true });
      else if (s.errorField === 'email') emailInput.focus({ preventScroll: true });
    }

    prevBusy = s.busy;
    prevErrorSeq = s.errorSeq;
    prevNoticeSeq = s.noticeSeq;
    prevStep = step;
    queueLift(); // 讯息出现让表单变高时也要重算
  }

  cleanups.push(flow.subscribe(render));
  flow.start().catch((e) => console.warn('[login] start 失败', e && e.name));

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearPageBack(tgBack);
    if (timer) clearInterval(timer);
    for (const fn of cleanups) { try { fn(); } catch { /* 已移除 */ } }
    el.remove();
  }
  return { destroy, flow };
}
