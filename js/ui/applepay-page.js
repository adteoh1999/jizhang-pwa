// 第一批 Task 5：设置 ›「Apple Pay 自动记账」子页（设计 §5.7；试用期只有管理的人看得到，入口在设置页「自动记账」区）。
// 跟 TNG 自动记账共用同一把密钥：这页只在开页时问一次状态（auto-key 的 status；不改服务器、不轮询），
// 没有开启、暂停、作废按钮——要做这些都到 TNG 页（「TNG 自动记账 ›」入口跳过去；从 TNG 页回来再问一次，画面才跟得上）。
// 状态判断与「读不到」的做法直接用 TNG 页的 tngView（原因句同一个来源，不另抄；bot 被封锁那句例外，这页自己写，用户 12-14 答 3c）。
// 画面文字：说明＝设计附录 B 第 1、3、4 句，其他是主控 12-13 裁定的句子；用户 12-14 答 3a–3e 改过几句，集中放在 APPLEPAY_COPY。
// 版面照 TNG 页：说明、状态、步骤都放米白浮起卡（.info-card），［重试］用深色胶囊（.info-action）；
// 去 TNG 页的入口每种状态都有（用户 12-14 答 3d），是一般的列＋右箭头（照设置页的 buttonRow），自己一区，不另加 CSS。
import { h } from './dom.js';
import { icon } from './icons.js';
import { pushLayer, depth, onDepthChange } from './nav.js';
import { trapFocus } from './dialogs.js';
import { announce } from './announce.js';
import { pageBar, focusPageStart } from './page-bar.js';
import { readOwnerFlag } from '../owner-check.js';
import { TNG_BUTTONS, tngView, loadStatus, createLatestGate, openTngPage } from './tng-page.js';

export const APPLEPAY_COPY = Object.freeze({
  title: 'Apple Pay 自动记账',
  back: '设置',
  // 说明段：附录 B 第 1、3、4 句。第 2 句（「在这里或 TNG 页暂停、作废」）不放：这页没有暂停、作废按钮，改成状态段那几句。
  // 用户 12-14 答 3a：「RM1,000」→「RM 1,000」；Apple Watch 那句改写（用户原文没有句号，照这页其他句子补「。」）
  intro: '用 Apple Pay 付完钱，钱包会跳一则通知，快捷指令把它传给记账服务器，账就自己记好，bot 也会跟你说一声。RM 1,000 以上、同一天已经有一样金额的、或看不太懂的，会先问你。',
  trial: '试用这段时间，你的付款通知原文会先留 14 天，拿来改进辨认，之后就删掉。', // 只给管理的人（同 TNG 页的 trial）
  watch: '用 Apple Watch 付款的话，手机可能不会跳通知，没记到的话自己记一下。',
  // 状态段（主控裁定）：暂停的原因句不在这里，直接用 TNG 页的（tngView）；只有 bot 被封锁那句这页自己写（pausedBlocked）
  nokey: '先到「TNG 自动记账」开启，两边用同一把密钥。',
  // 用户 12-14 答（问题清单 r4 新段第 1 项）：这页叫那一页只用「TNG 自动记账」——原本写「TNG 页」的 3 处（这句、on、untested 句尾）改掉；
  // 「TNG 那边」「跟 TNG 共用」说的是 TNG 那个功能，照旧
  resumeAtTng: '到「TNG 自动记账」按［继续］。',
  // 用户 12-14 答 3c（叫人到 TNG 页按［继续］）：TNG 页那句说「再回来按［继续］」，这页没有［继续］→ 这页自己的一句（主控照答复写；用户 12-14 答 r4 新段第 1 项「可以」）
  pausedBlocked: '你把 bot 封锁了，到 Telegram 解除封锁，再到「TNG 自动记账」按［继续］。',
  on: '密钥跟 TNG 共用：在「TNG 自动记账」暂停、作废，这边会一起停。',
  // 有密钥、但 TNG 的快捷指令还没测通（setup；审核 M-2）：要先在 TNG 那边接通，复制出来的才能用。
  // 复审 m-2（主控 12-14 写，用户 12-14 答第一批问题第 3 题定稿）：不提「贴密钥」——这时 TNG 页多半已经看不到密钥，只叫他照 TNG 页的步骤接通
  setup: 'TNG 那边还没接通：先到「TNG 自动记账」照步骤接通（按 ▶ 测试，看到「✅ 连上了」），再照下面的步骤复制。',
  // 服务器说 on、但没按过 ▶ 测试（tested_at 是空的）：分不出是刚重新产生密钥还是一直在正常用，两种都说（复审 B-I1，主控 12-14 写，用户 12-14 答第一批问题第 3 题定稿）；
  // 用户 12-14 答 3e：句尾加「到 TNG 页按一次 ▶ 测试，这句就不会再出现。」（用户原文没有句号，补「。」，用户答 r4 新段第 1 项「可以」）；
  // 之后用户答 r4 新段第 1 项：句尾的「TNG 页」改成加了引号的 TNG 自动记账
  untested: 'TNG 那边还没按 ▶ 测试过。如果刚重新产生过密钥，先到「TNG 自动记账」把新密钥接通；没换过就直接照下面的步骤复制。到「TNG 自动记账」按一次 ▶ 测试，这句就不会再出现。',
  // 入口列的字（用户 12-14 答 3d：每种状态都放一个「TNG 自动记账 ›」；箭头是图示，不在字里）
  toTng: 'TNG 自动记账',
  // 从这页跳去的 TNG 页，返回键的字（同分类页从记一笔叠上来写「返回」）：写这页的标题「Apple Pay 自动记账」在 320 宽＋最大字级会把 TNG 页的标题挤出画面
  tngBack: '返回',
  // 快捷指令步骤（照设计 §5.2；做母版时照真画面改）。格式照 TNG 页的三步：①②… 一句一段
  stepsTitle: '快捷指令怎么设',
  steps: Object.freeze([
    '① 在「快捷指令」App 长按「TNG 记账」→「复制」，把复制出来的那个改名「Apple Pay 记账」。',
    '② 打开「Apple Pay 记账」→ 右上「编辑」，把第一格「的通知时」里的 App 从「TNG eWallet」改成「钱包」，再拿掉「信息 包含 RM」那个条件。',
    // 用户 12-14 真机做过后补最后一句：值那一格要先放「通知」，再点它选「标题」／「副标题」
    '③ 在「如果」里的「获取 URL 内容」加两个字段：ti＝通知的「标题」、st＝通知的「副标题」（找不到「副标题」就只加 ti）。值那一格先放「通知」，再点它选「标题」／「副标题」。',
    '④ 最上面「文本」那格的密钥不用改，两边用同一把。',
    '⑤ 第一格「的通知时」旁边的 > 里看「自动化」有没有打开（复制出来的可能是关的）；再到 ⓘ ›「隐私」打开「锁定时允许运行」。',
  ]),
});
const A = APPLEPAY_COPY;

/** 说明段的句子（纯函数）：管理的人多一句试用期（同 TNG 页只给站主看 trial）。 */
export function applePayIntro(owner = false) {
  return owner ? [A.intro, A.trial, A.watch] : [A.intro, A.watch];
}

/**
 * 状态段要显示什么（纯函数）→ { state: 'loading' | 'error' | 'nokey' | 'setup' | 'untested' | 'paused' | 'on', lines }。
 * 「TNG 自动记账 ›」入口每种状态都有（用户 12-14 答 3d），所以回传不再带「要不要跳 TNG 页」。
 * st：auto-key status 的回传（null＝载入中；{state:'error', message}＝问不到），交给 tngView 判断（同一个来源）：
 *   载入中、读不到 → 照 TNG 页的句子（读不到时画面另外放［重试］）；
 *   off（没有密钥）→ nokey；
 *   setup（服务器回的 setup：有密钥、tested_at 和 seen_at 都没有＝真的还没接通）→ setup：先到 TNG 页接通（APPLEPAY_COPY.setup，审核 M-2）；
 *   paused：bot 被封锁（tg_blocked）→ 这页自己的一句（APPLEPAY_COPY.pausedBlocked：到「TNG 自动记账」按［继续］；用户 12-14 答 3c），
 *     不接 resumeAtTng；用户自己按的、不认得的原因 → TNG 页同一个原因的句子＋ resumeAtTng（到「TNG 自动记账」按［继续］）；
 *   tg（没连 Telegram）→ 也当暂停：TNG 页那句（连好会自己恢复，所以不加 resumeAtTng）；
 *   waiting（测过、还没收到认得的通知；服务器的 waiting 一定有 tested_at）→ on；
 *   on 而 tested_at 有值 → on：只说密钥共用，不显示 TNG 的今天数字（Apple Pay 的笔数这次不做，设计 §5.7）；
 *   on 而 tested_at 是空的 → untested：密钥共用那句＋APPLEPAY_COPY.untested（复审 B-I1，取代 m-1 的「归成 setup」）。
 *     tested_at 只有按 ▶ 测试才写（supabase/sql/04-auto.sql 的 last_test_at），真的通知只写 seen_at，服务器把「没测过、
 *     但收过认得的通知」算 on。所以这里有两种人，状态里分不出来：甲＝刚在 TNG 页重新产生密钥、新密钥还没贴（真的还没接通）；
 *     乙＝贴好密钥没按过测试就直接用，一直在正常记账。说成「还没接通」会冤枉乙、说成正常会漏掉甲，所以不下结论，两种情况都写。
 * 状态变了念第一句；只有 untested 念第二句（APPLEPAY_COPY.untested）：
 *   它的第一句跟 on 一字不差，念第一句的话读屏的人听不出「还没按 ▶ 测试过」（复审 B-m1）。
 */
export function applePayView(st) {
  const tv = tngView(st);
  switch (tv.state) {
    case 'loading':
    case 'error':
      return { state: tv.state, lines: [...tv.lines] };
    case 'off':
      return { state: 'nokey', lines: [A.nokey] };
    case 'setup':
      return { state: 'setup', lines: [A.setup] };
    case 'paused':
      if (st.paused === 'tg_blocked') return { state: 'paused', lines: [A.pausedBlocked] };
      return { state: 'paused', lines: [tv.lines[0], A.resumeAtTng] };
    case 'tg':
      return { state: 'paused', lines: [...tv.lines] };
    case 'waiting':
      return { state: 'on', lines: [A.on] };
    default: // on：没按过测试（tested_at 是空的）分不出甲乙两种人，不说「还没接通」（复审 B-I1）
      if (!st.tested_at) return { state: 'untested', lines: [A.on, A.untested] };
      return { state: 'on', lines: [A.on] };
  }
}

let seq = 0;

/**
 * openApplePayPage(store, session, { telegram?, fetchFn? }) → { close }：从设置页推入，返回键「‹ 设置」（参数照 openTngPage）。
 * 开页读一次本机的站主快取（决定试用期那句）、问一次状态；「TNG 自动记账 ›」入口推入 TNG 页（参数照传），
 * TNG 页关掉、回到这页时安静地再问一次（问不到就保留原画面，同 TNG 页从快捷指令 App 回来）。
 */
export function openApplePayPage(store, session, { telegram = false, fetchFn = (url, init) => fetch(url, init) } = {}) {
  const opener = document.activeElement;
  const uid = `applepay-${++seq}`;
  const userId = session ? session.user_id : null;
  const deps = { store, fetchFn, userId };
  const gate = createLatestGate(); // 只用最后一次问到的状态
  let closed = false;
  let owner = false;
  let st = null;
  let busy = false;
  let view = applePayView(null);
  let lastSig = '';
  let offBack = null; // 等 TNG 页关掉的监听

  const top = pageBar({ backLabel: A.back, onBack: () => close(), title: A.title, titleId: `${uid}-title` });
  const body = h('div', { class: 'nav-page-body tng-body' });
  const page = h('div', { class: 'nav-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title` }, top.bar, body);
  trapFocus(page, page);

  const para = (t) => h('p', { class: 'info-para' }, t);
  // ［重试］：只在读不到时，放在状态卡下面（深色胶囊，同 TNG 页的主要动作）
  const retryButton = () => h('button', {
    type: 'button', class: 'info-action tng-primary pressable', 'data-act': 'retry', on: { click: onRetry },
  }, TNG_BUTTONS.retry);
  // 「TNG 自动记账 ›」入口：每种状态都有（用户 12-14 答 3d）。写法照设置页的 buttonRow（settings.js）：
  // 要进下一层用一般的列＋右箭头（HIG lists-and-tables）；原本没密钥、还没接通时的深色大按钮改成这一列是主控定的
  const toTngRow = () => h('button', {
    type: 'button', class: 'inset-row', 'data-act': 'to-tng', on: { click: onToTng },
  },
  h('span', { class: 'inset-row-label' }, A.toTng),
  h('span', { class: 'inset-row-chevron', 'aria-hidden': 'true' }, icon('chevron-right', 16)));

  function render() {
    if (closed) return;
    const next = applePayView(st);
    const sig = JSON.stringify([next, owner]);
    if (sig === lastSig) return;
    const prevState = view.state;
    lastSig = sig;
    view = next;
    const a = document.activeElement;
    const hadFocus = body.contains(a);
    const act = hadFocus && a.getAttribute ? a.getAttribute('data-act') : null;

    const card = h('div', { class: 'info-card tng-card', tabindex: '-1' }, view.lines.map(para));
    const stepsId = `${uid}-steps`;
    body.replaceChildren(
      h('section', { class: 'settings-section' }, h('div', { class: 'info-card' }, applePayIntro(owner).map(para))),
      h('section', { class: 'settings-section' }, card, view.state === 'error' ? retryButton() : null),
      h('section', { class: 'settings-section' }, h('div', { class: 'inset-group' }, toTngRow())),
      h('section', { class: 'settings-section', 'aria-labelledby': stepsId },
        h('h2', { class: 'settings-header', id: stepsId }, A.stepsTitle),
        h('div', { class: 'info-card' }, A.steps.map(para))),
    );
    if (busy) markBusy(true);
    // 焦点：原本那颗（入口、［重试］）还在就放回去；不在了（例如按了［重试］问到别的状态）→ 放到状态卡，读屏从状态念（同 TNG 页）
    let toCard = false;
    if (hadFocus) {
      const again = act ? body.querySelector(`[data-act="${act}"]`) : null;
      toCard = !again;
      (again || card).focus({ preventScroll: true });
    }
    // 状态变了就念，不打断（第一次载入不念；同 TNG 页）：念第一句，untested 念第二句（第一句跟 on 一样，复审 B-m1）。
    // 只有焦点落到状态卡（原本那颗不见了）才不念——读屏已经从状态卡念起。入口一直都在，从 TNG 页回来焦点会放回入口，
    // 这时状态变了要另外念，不然读屏的人不知道状态变了（审核 I-3）
    if (prevState !== 'loading' && prevState !== view.state && !toCard) announce(view.state === 'untested' ? view.lines[1] : view.lines[0]);
  }

  function markBusy(on) {
    for (const b of body.querySelectorAll('[data-act]')) {
      if (on) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
    }
  }

  // 问状态（同 TNG 页控制器的 refresh）：quiet 问不到时保留原画面（原本就是错误页才换成新的错误）
  async function refresh({ quiet = false } = {}) {
    if (closed) return;
    const my = gate.begin();
    const s = await loadStatus(deps);
    if (closed || !gate.isLatest(my)) return;
    if (s.ok) st = s.st;
    else if (!quiet || !st || st.state === 'error') st = { state: 'error', message: s.message };
    render();
  }

  async function onRetry() {
    if (busy || closed) return;
    busy = true;
    markBusy(true);
    try {
      await refresh();
    } finally {
      busy = false;
      if (!closed) markBusy(false);
    }
  }

  function onToTng() {
    if (busy || closed) return;
    const base = depth();
    openTngPage(store, session, { telegram, fetchFn, from: A.tngBack });
    if (offBack) offBack();
    offBack = onDepthChange((d) => {
      if (d > base) return; // TNG 页（或它上面的对话框）还开着
      offBack();
      offBack = null;
      refresh({ quiet: true });
    });
  }

  const handle = pushLayer({
    element: page,
    onClose: () => {
      closed = true;
      gate.invalidate();
      if (offBack) { offBack(); offBack = null; }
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

  // 先读本机的站主快取（快），马上照它重画说明（试用期那句不等服务器；审核 I-1），再问服务器
  (async () => {
    try {
      owner = await readOwnerFlag(store, userId);
    } catch {
      owner = false;
    }
    render();
    await refresh();
  })().catch((e) => console.warn(`[applepay] 载入出错：${e && e.name ? e.name : '未知'}`));

  return { close };
}
