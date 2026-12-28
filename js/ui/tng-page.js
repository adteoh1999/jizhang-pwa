// TNG 自动记账子画面（Task 10，试用期只有站主看得到）：设置 › 管理 ›「TNG 自动记账」。
// 开启（产生密钥，只显示这一次）、看状态、测试说明、暂停／继续、作废密钥、「认不出的交给 AI」开关。
// 跟服务器说话的部分（autoCall、loadStatus、keyAction、setAi、simpleAction）与画面文字（tngView、tngWhen）
// 是纯函数或只靠注入的 fetch，测试直接叫；画面（openTngPage）只做接线，照邀请码页、关键词页的导航推入。
// 密钥只放在 openTngPage 里的一个变数：不写进 console、localStorage、IndexedDB、网址；关页就丢。
import { h } from './dom.js';
import { icon } from './icons.js';
import { pushLayer } from './nav.js';
import { confirmDialog, messageDialog, busyOverlay, trapFocus } from './dialogs.js';
import { announce } from './announce.js';
import { openInfoPage } from './info-page.js';
import { pageBar, focusPageStart } from './page-bar.js';
import { AUTO_NET, STATES, tngWhen, createTngController as createControl } from '../auto-control.js';
import { readOwnerFlag } from '../owner-check.js';
import { readTgStatus, refreshTgStatus } from '../tg-status.js';

export const TNG_COPY = Object.freeze({
  title: 'TNG 自动记账',
  back: '设置',
  // ---- 用户 2026-12-01 夜定稿（Global Constraints，逐字；改字要先问用户）；用户 12-14 答 3a：「RM1,000」→「RM 1,000」----
  offIntro: '用 TNG 付完钱，账会自己记好，bot 也会跟你说一声记了什么；RM 1,000 以上、同一天你已经自己记过一样金额的、或别人转钱给你，会先问你。iPhone 的快捷指令只会把 TNG 通知里有 RM 的那句、通知时间和来自哪个 App 传给记账服务器，服务器不会留着原文。要 iOS 27 以上，也要先连好 Telegram。',
  trial: '试用这段时间，你的通知原文会先留 14 天，拿来改进辨认，之后就删掉。',
  // aiConsent：用户 2026-12-03 改定（AI 不再选分类、不再收到分类名称；并进 v4.0）
  aiConsent: '有的 TNG 通知认不出来，就会把那整句通知交给 AI 服务商帮忙看，服务商一般最多存 30 天。24 小时内最多 10 次，也算进你 24 小时 30 次的 AI 次数里（bot、AI 记账合起来算）。',
  // ---- 状态句（用户 2026-12-02 看过定稿，逐字）----
  loading: '正在载入…',
  keyOnce: '这是你的密钥，只会显示这一次。',
  // 三步说明：用户 2026-12-02 照真画面逐字定稿（设计 §5.10；内层引号用「」）
  steps: Object.freeze([
    '① 把密钥贴进快捷指令「TNG 记账」最上面的「文本」那格。',
    '② 打开「TNG 记账」→ 右上「编辑」→ 按下面的 ▶。出现「允许」时选「允许」，看到「✅ 连上了」就好。',
    '③ 第一格「的通知时」旁边的 > 里打开「自动化」；再到 ⓘ ›「隐私」打开「锁定时允许运行」。',
  ]),
  keyGone: '密钥只会显示一次。如果还没贴进快捷指令，按［重新产生密钥］。',
  lost: '新密钥可能已经产生了，但没传到这里。按［重新产生密钥］，再把新的贴进快捷指令。',
  waiting: '连上了，等第一则 TNG 通知进来。',
  reminder: '不用了的话，记得也到快捷指令把自动化关掉。iPhone 偶尔会漏掉通知，发现漏了就截图传给 bot。',
  noTg: '还没连接 Telegram，连好后会自动恢复。',
  // 用户自己按的、不认得原因的暂停都用这句；用户 12-14 答 3b：钥匙共用，两页都写「TNG、Apple Pay」（Apple Pay 页暂停时也用这句；句号是照这页其他句子补的）
  paused: '暂停中，TNG、Apple Pay 付款都不会自动记。',
  pausedBlocked: '你把 bot 封锁了，到 Telegram 解除封锁，再回来按［继续］。',
  seen: (when) => `最近收到通知：${when}`,
  recorded: (when) => `最近一次自动记：${when}`,
  // 四个数字对上 SQL 的 received／recorded／asked／dropped（整体审核 I-1：先问的也要看得到，加起来才对得上）。
  // 第一批 Task 5：svc_auto_key_status 不分来源，Apple Pay（钱包）的通知也算进去 → 写明「含 Apple Pay」（用户 12-13 要求，12-14 答第一批问题第 2 题定稿）
  today: (received, recorded, asked, dropped) => `今天收到 ${received} 则（含 Apple Pay）、记了 ${recorded} 笔、先问 ${asked} 则、略过 ${dropped} 则`,
  unsupported: (n) => `有 ${n} 则通知认不出是不是 TNG 的，没处理。`,
  unnotified: (n) => `有 ${n} 笔记好了，但 bot 没通知到你，可以到账单看。`,
  never: AUTO_NET.never,
  aiTitle: '认不出的交给 AI？',
  aiAgree: '同意',
  aiUpdating: AUTO_NET.aiUpdating,
  regenTitle: '重新产生密钥？',
  regenConfirm: '重新产生后，快捷指令里的旧密钥马上就不能用了，要把新的贴进去。',
  regenButton: '重新产生',
  cancel: '取消',
  aiNote: '作废密钥会一起取消 AI 同意，重新开启后要再同意一次。',
  revokeTitle: '作废密钥？',
  revokeConfirm: '作废后快捷指令就不能用了，要重新开启才能再用。',
  revokeButton: '作废',
  revoked: '已作废',
  copied: '已拷贝',
  copyFail: '拷贝不了，长按密钥自己拷贝。',
  creating: '正在产生密钥…',
  keyFailTitle: '没能产生密钥',
  failTitle: '没能完成',
  net: AUTO_NET.net,
  relogin: AUTO_NET.relogin,
  switched: AUTO_NET.switched,
});
const T = TNG_COPY;

/** 按钮 id → 文字（tngView 回传的 buttons 用 id）。 */
export const TNG_BUTTONS = Object.freeze({
  enable: '开启',
  'tg-connect': '先连接 Telegram',
  'tg-help': '打开说明',
  copy: '拷贝密钥',
  regen: '重新产生密钥',
  pause: '暂停',
  resume: '继续',
  revoke: '作废密钥',
  ai: '认不出的交给 AI',
  retry: '重试',
});

// ======================= 纯函数 =======================

const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
const pausedLine = (p) => (p === 'tg_blocked' ? T.pausedBlocked : T.paused);

/**
 * 画面要显示什么（纯函数）→ { state, lines, buttons[, ai] }。buttons 是 TNG_BUTTONS 的 id。
 * st：auto-key status 的回传（null＝载入中；{state:'error', message}＝问不到）。
 * key：这次 create／reset 拿到的密钥（只决定显不显示密钥区，lines 里不放密钥）。
 * lost：create／reset 没拿到回应而状态不是 off（可能已经换了密钥，要用户重新产生）。
 * tgLinked：只给未开启页用（有钥匙时以服务器的 state 'tg' 为准）；null＝还不知道，先让他开启。
 */
export function tngView(st, { owner = false, tgLinked = null, key = null, lost = false, now = new Date() } = {}) {
  if (!st) return { state: 'loading', lines: [T.loading], buttons: [] };
  if (st.state === 'error' || !STATES.includes(st.state)) {
    const msg = st.state === 'error' && typeof st.message === 'string' && st.message ? st.message : T.net;
    return { state: 'error', lines: [msg], buttons: ['retry'] };
  }
  if (st.state === 'off') {
    return { state: 'off', lines: owner ? [T.offIntro, T.trial] : [T.offIntro], buttons: [tgLinked === false ? 'tg-connect' : 'enable'] };
  }
  // 以下都有钥匙
  if (lost) return { state: st.state, lines: [T.lost], buttons: ['regen', 'revoke'] };
  const t = st.today && typeof st.today === 'object' ? st.today : {};
  // 来源不认识（认不出是不是 TNG 的通知）：setup、waiting、on 都显示（整体审核 I-2：第一次接通失败也看得到原因）
  const unsupported = count(t.unsupported) > 0 ? [T.unsupported(count(t.unsupported))] : [];
  // 手上有新密钥：设定中、没连 Telegram、暂停中，或还没测过（tested_at 是 null；reset 后服务器可能因为旧的 seen_at
  // 说 on，第 2 轮）→ 显示密钥＋三步，让用户一定拷贝得到
  if (key && (st.state === 'setup' || st.state === 'tg' || st.state === 'paused' || !st.tested_at)) {
    const lines = [T.keyOnce, ...T.steps];
    const buttons = ['copy'];
    if (st.state !== 'tg' && st.state !== 'paused') lines.push(...unsupported);
    if (st.state === 'tg') { lines.push(T.noTg); buttons.push('tg-help'); }
    if (st.state === 'paused') { lines.push(pausedLine(st.paused)); buttons.push('resume'); }
    buttons.push('revoke');
    return { state: 'setup', lines, buttons };
  }
  // 有密钥的画面都有［重新产生密钥］，紧接在［作废密钥］前面（用户 2026-12-02；按下先确认，见 tngRegenConfirm）
  switch (st.state) {
    case 'tg': return { state: 'tg', lines: [T.noTg], buttons: ['tg-help', 'regen', 'revoke'] };
    case 'paused': return { state: 'paused', lines: [pausedLine(st.paused)], buttons: ['resume', 'regen', 'revoke'] };
    case 'setup': return { state: 'setup', lines: [T.keyGone, ...T.steps, ...unsupported], buttons: ['regen', 'revoke'] };
    case 'waiting': return { state: 'waiting', lines: [T.waiting, ...unsupported, T.reminder], buttons: ['regen', 'revoke'] };
    default: {
      const lines = [
        T.seen(tngWhen(st.seen_at, now)),
        T.recorded(tngWhen(st.recorded_at, now)),
        T.today(count(t.received), count(t.recorded), count(t.asked), count(t.dropped)),
        ...unsupported,
      ];
      if (count(t.unnotified) > 0) lines.push(T.unnotified(count(t.unnotified)));
      lines.push(T.reminder);
      const ai = !!(st.ai_ok && typeof st.ai_ok === 'object' && st.ai_ok.tng === true);
      return { state: 'on', lines, buttons: ['ai', 'pause', 'regen', 'revoke'], ai };
    }
  }
}

/**
 * 按钮分组（纯函数；画面照这个由上往下画）：primary 大按钮 →（AI 开关另外画）→ rows 一般列 →
 * key 密钥那组：［重新产生密钥］第一列（一般列，不是红字）、［作废密钥］（红字）在它下面（用户 2026-12-02）。
 * 顺序照这里固定的排法，不照 buttons 的顺序；copy、ai 另外画，不在这里。
 */
export function tngButtonGroups(buttons) {
  const pick = (ids) => ids.filter((id) => buttons.includes(id));
  return {
    primary: pick(['enable', 'tg-connect', 'retry']),
    rows: pick(['tg-help', 'pause', 'resume']),
    key: pick(['regen', 'revoke']),
  };
}

/**
 * AI 开关要不要「滑过去」（纯函数；Task 19 ⑮）：前后两个画面都有开关、而且开关的值变了 → 回旧值（'true'／'false'），
 * render 重画后先设回旧值、读一次版面、再设新值，圆钮的过渡才播得出来；第一次画、前一个或下一个画面没有开关、值没变 → null。
 */
export function tngSwitchFrom(prev, next) {
  const has = (v) => !!v && Array.isArray(v.buttons) && v.buttons.includes('ai');
  if (!has(prev) || !has(next) || !!prev.ai === !!next.ai) return null;
  return prev.ai ? 'true' : 'false';
}

export const TNG_POLL_MS = 5000;
export const TNG_POLL_MAX_MS = 3 * 60 * 1000;
/**
 * 要不要再问一次状态（纯函数）：页面看得到、离开始不到 3 分钟、不是 lost（要用户先重新产生），而且
 * 设定中，或手上有新密钥（key）而还没测过（tested_at 是 null；reset 后服务器可能因为旧的 seen_at 说 on，第 2 轮）。
 */
export function tngShouldPoll(st, { hidden = false, elapsedMs = 0, lost = false, key = false } = {}) {
  if (!st || hidden || lost || elapsedMs > TNG_POLL_MAX_MS) return false;
  return st.state === 'setup' || (!!key && !st.tested_at && (st.state === 'on' || st.state === 'waiting'));
}

// ======================= 跟服务器说话（不碰画面） =======================

/**
 * ［重新产生密钥］要不要先确认（纯函数，审核 Minor 4）：有密钥的画面（setup、waiting、on、paused、tg）都要
 *（旧密钥会马上失效；用户 2026-12-02）；lost 画面不用。
 */
export function tngRegenConfirm(lost) {
  if (lost) return null;
  return { title: T.regenTitle, message: T.regenConfirm, confirmLabel: T.regenButton, cancelLabel: T.cancel, destructive: true };
}

/** 控制器多一个 view()：照现在的状态、密钥、lost 算出 TNG 页要画什么。 */
export function createTngController(deps, on) {
  const c = createControl(deps, on);
  return { ...c, view: (opts = {}) => { const { st, key, lost } = c.snapshot(); return tngView(st, { ...opts, key, lost }); } };
}

export * from '../auto-control.js';

// ======================= 画面（DOM；Task 11 headless 截图确认） =======================

let seq = 0;

/**
 * openTngPage(store, session, { telegram?, fetchFn?, from? }) → { close }：从设置页推入，返回键「‹ 设置」。
 * telegram：在 Telegram Mini App 里（一定连着 Telegram）。
 * from：返回键的字（打开它的那一页；同 openInfoPage）。第一批 Task 5：从 Apple Pay 页跳过来时写「返回」。
 */
export function openTngPage(store, session, { telegram = false, fetchFn = (url, init) => fetch(url, init), from = T.back } = {}) {
  const opener = document.activeElement;
  const uid = `tngpage-${++seq}`;
  const userId = session ? session.user_id : null;
  let closed = false;
  let owner = false;
  let tgLinked = telegram ? true : null;
  let busy = false;
  let pollStart = Date.now();
  let lastSig = '';
  let view = tngView(null);
  let copyTimer = null;
  // 状态、密钥、竞速保护都在控制器里（有 repo 测试）；这里只管画面
  const ctl = createTngController({ store, fetchFn, userId }, { announce, onChange: () => render() });

  // 顶栏：Telegram 里没有 App 的返回键（pageBar）
  const top = pageBar({ backLabel: from, onBack: () => close(), title: T.title, titleId: `${uid}-title` });
  const body = h('div', { class: 'nav-page-body tng-body' });
  const page = h('div', { class: 'nav-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title` }, top.bar, body);
  trapFocus(page, page);

  const actButton = (id, cls, extra = {}) => h('button', {
    type: 'button', class: cls, 'data-act': id, on: { click: () => onAct(id) }, ...extra,
  }, TNG_BUTTONS[id]);

  function keyBlock(key) {
    // 等宽字、可长按选取（同邀请码）；复制不了时选起来让用户自己拷贝
    const keyText = h('p', { class: 'tng-key', translate: 'no' }, key);
    const hint = h('p', { class: 'tng-key-hint', hidden: true });
    const copyBtn = actButton('copy', 'invite-action pressable');
    copyBtn.addEventListener('click', () => onCopy(copyBtn, keyText, hint));
    return [keyText, h('div', { class: 'invite-actions tng-key-actions' }, copyBtn), hint];
  }

  function render() {
    if (closed) return;
    const { key } = ctl.snapshot();
    const next = ctl.view({ owner, tgLinked, now: new Date() });
    const sig = JSON.stringify([next, !!key]);
    if (sig === lastSig) return;
    const prevState = view.state;
    const slideFrom = tngSwitchFrom(view, next);   // 开关的值变了：记下旧值，重画后让圆钮从旧位置滑过去（Task 19 ⑮）
    lastSig = sig;
    view = next;
    const a = document.activeElement;
    const hadFocus = body.contains(a);
    const act = hadFocus && a.dataset ? a.dataset.act : undefined;

    const paras = view.lines.map((t) => h('p', { class: 'info-para' }, t));
    const card = h('div', { class: 'info-card tng-card', tabindex: '-1' },
      view.buttons.includes('copy') && key ? [paras[0], ...keyBlock(key), ...paras.slice(1)] : paras);
    const has = (id) => view.buttons.includes(id);
    const groups = tngButtonGroups(view.buttons);
    const primary = groups.primary.map((id) => actButton(id, 'info-action tng-primary pressable'));
    const rows = groups.rows.map((id) => {
      const b = actButton(id, 'inset-row is-action');
      if (id === 'tg-help') { // 推入说明页：列尾 chevron
        b.replaceChildren(h('span', { class: 'inset-row-label' }, TNG_BUTTONS[id]),
          h('span', { class: 'inset-row-chevron', 'aria-hidden': 'true' }, icon('chevron-right', 16)));
      }
      return b;
    });
    // 密钥那组：［重新产生密钥］一般列（按下先确认）在上、［作废密钥］红字在下
    const keyRows = groups.key.map((id) => actButton(id, id === 'revoke' ? 'inset-row is-destructive' : 'inset-row is-action'));
    let aiGroup = null;
    if (has('ai')) {
      const noteId = `${uid}-ai-note`;
      const sw = h('button', {
        type: 'button', class: 'inset-row tng-switch-row', role: 'switch', 'aria-checked': view.ai ? 'true' : 'false',
        'aria-describedby': noteId, 'data-act': 'ai', on: { click: () => onAct('ai') },
      }, h('span', { class: 'inset-row-label' }, TNG_BUTTONS.ai), h('span', { class: 'tng-switch', 'aria-hidden': 'true' }));
      aiGroup = h('section', { class: 'settings-section' },
        h('div', { class: 'inset-group' }, sw), h('p', { class: 'settings-footer', id: noteId }, T.aiNote));
    }
    // replaceChildren 会把 null 当成文字「null」：先滤掉
    body.replaceChildren(...[
      card,
      ...primary,
      aiGroup,
      rows.length ? h('section', { class: 'settings-section' }, h('div', { class: 'inset-group' }, rows)) : null,
      keyRows.length ? h('section', { class: 'settings-section' }, h('div', { class: 'inset-group' }, keyRows)) : null,
    ].filter(Boolean));
    // 开关是新画的、没有「前一个样子」，直接画成新值不会动：先设回旧值、读一次版面（浏览器先算好旧位置）、再设新值，圆钮才滑过去。
    // 三步在同一个同步步骤里做完，中间不会画出一帧（Task 19 ⑮；减少动态效果时 CSS 不过渡，直接到位）
    if (slideFrom) {
      const sw = aiGroup.querySelector('[role="switch"]');
      sw.setAttribute('aria-checked', slideFrom);
      void sw.offsetWidth;
      sw.setAttribute('aria-checked', view.ai ? 'true' : 'false');
    }
    if (busy) markBusy(true);
    // 焦点：原本那颗按钮还在就放回去；不在了（例如按了「开启」）→ 放到说明卡，读屏从头念
    if (hadFocus) {
      const again = act ? body.querySelector(`[data-act="${act}"]`) : null;
      (again || card).focus({ preventScroll: true });
    }
    // 状态变了（例如测试成功）：念第一句，不打断（第一次载入不念）
    if (prevState !== 'loading' && prevState !== view.state && !hadFocus) announce(view.lines[0]);
  }

  function markBusy(on) {
    for (const b of body.querySelectorAll('[data-act]')) {
      if (b.dataset.act === 'copy') continue; // 拷贝不跟服务器说话
      if (on) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
    }
  }

  async function run(fn) {
    if (busy || closed) return;
    busy = true;
    markBusy(true);
    try {
      await fn();
    } catch (e) {
      console.warn(`[tng] 出错：${e && e.name ? e.name : '未知'}`);
    } finally {
      busy = false;
      if (!closed) markBusy(false);
    }
  }

  const showFail = (r) => messageDialog({ title: T.failTitle, message: r.message });

  function doKey(action) {
    return run(async () => {
      // 重新产生：旧密钥会马上失效，先确认（lost 画面不用）
      const confirm = action === 'reset' ? tngRegenConfirm(ctl.snapshot().lost) : null;
      if (confirm && !(await confirmDialog(confirm))) return;
      const unblock = busyOverlay(T.creating); // 挡住画面：密钥只回一次，途中不能关页
      let r;
      try {
        r = await ctl.keyAction(action);
      } finally {
        unblock();
      }
      pollStart = Date.now();
      render(); // 遮罩关了才重画：焦点先回到原本的按钮，按钮不在了就移到说明卡
      if (r.message) await messageDialog({ title: T.keyFailTitle, message: r.message });
    });
  }

  function onAct(id) {
    if (closed) return;
    if (id === 'copy') return; // keyBlock 另外接
    if (id === 'tg-connect' || id === 'tg-help') { openInfoPage('telegram', { from: T.title }); return; }
    if (busy) return;
    if (id === 'retry') { run(() => ctl.refresh()); return; }
    if (id === 'enable') { doKey('create'); return; }
    if (id === 'regen') { doKey('reset'); return; }
    if (id === 'pause' || id === 'resume') {
      // 控制器先再问一次状态（失败时安静地问：问不到就保留原画面），再说明失败原因
      run(async () => {
        const r = await ctl.act(id);
        if (!r.ok) await showFail(r);
      });
      return;
    }
    if (id === 'revoke') {
      run(async () => {
        const ok = await confirmDialog({ title: T.revokeTitle, message: T.revokeConfirm, confirmLabel: T.revokeButton, destructive: true });
        if (!ok) return;
        const r = await ctl.act('revoke');
        if (r.ok) announce(T.revoked); else await showFail(r);
      });
      return;
    }
    if (id === 'ai') {
      const on = !view.ai;
      run(async () => {
        // 打开前一定先看同意文字（定稿逐字）；关掉直接关
        if (on && !(await confirmDialog({ title: T.aiTitle, message: T.aiConsent, confirmLabel: T.aiAgree }))) return;
        const r = await ctl.ai(on);
        if (!r.ok && r.reason !== 'conflict') await showFail(r); // 409 none：钥匙不在了，重新整理就会看到
      });
    }
  }

  async function onCopy(btn, keyText, hint) {
    const k = ctl.snapshot().key;
    if (!k || closed) return;
    let ok = false;
    try {
      const cb = globalThis.navigator && globalThis.navigator.clipboard;
      if (cb && typeof cb.writeText === 'function') { await cb.writeText(k); ok = true; }
    } catch {
      ok = false;
    }
    if (closed) return;
    clearTimeout(copyTimer);
    if (ok) {
      btn.textContent = T.copied;
      announce(T.copied);
      copyTimer = setTimeout(() => { btn.textContent = TNG_BUTTONS.copy; }, 2000);
      return;
    }
    // 拷贝不了（Telegram 里、权限被拒）：选起画面上的密钥，让用户长按拷贝
    const sel = globalThis.getSelection && globalThis.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(keyText);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    hint.textContent = T.copyFail;
    hint.hidden = false;
    announce(T.copyFail);
  }

  // 设定中：页面看得到时每 5 秒问一次、最多 3 分钟；从快捷指令 App 回来（看得到了）重新算 3 分钟并马上问一次
  const pollTimer = setInterval(() => {
    if (closed || busy || ctl.inflight() > 0) return;
    const { st, lost, key } = ctl.snapshot();
    if (tngShouldPoll(st, { hidden: document.hidden, elapsedMs: Date.now() - pollStart, lost, key: !!key })) ctl.refresh({ quiet: true });
  }, TNG_POLL_MS);
  const onVisible = () => {
    if (closed || document.hidden) return;
    pollStart = Date.now();
    if (!busy) ctl.refresh({ quiet: true });
  };
  document.addEventListener('visibilitychange', onVisible);

  const handle = pushLayer({
    element: page,
    onClose: () => {
      closed = true;
      ctl.dispose(); // 密钥丢掉
      clearInterval(pollTimer);
      clearTimeout(copyTimer);
      document.removeEventListener('visibilitychange', onVisible);
      page.classList.remove('is-visible');
      const remove = () => page.remove();
      page.addEventListener('transitionend', (e) => { if (e.target === page) remove(); });
      setTimeout(remove, 450); // 后备
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
    },
  });
  function close() { handle.close(); }

  render();
  document.body.append(page);
  focusPageStart(top);
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) page.classList.add('is-visible'); }));

  // 先读本机的站主快取与 Telegram 状态（快），再问服务器
  (async () => {
    try {
      owner = await readOwnerFlag(store, userId);
    } catch {
      owner = false;
    }
    if (!telegram) {
      try {
        const v = await readTgStatus(store, userId);
        if (v) tgLinked = v.linked;
      } catch { /* 不知道就先让他开启 */ }
      refreshTgStatus(store, { fetchFn, userId })
        .then((v) => { if (v && !closed) { tgLinked = v.linked; render(); } })
        .catch(() => {});
    }
    await ctl.refresh();
  })().catch((e) => console.warn(`[tng] 载入出错：${e && e.name ? e.name : '未知'}`));

  return { close };
}
