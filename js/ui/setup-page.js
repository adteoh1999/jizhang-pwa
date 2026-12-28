// 「一键设定」：朋友自己把自动记账接上，三步，一次只打开一张卡（设计档 .superpowers/sdd/2026-12-28-setup/design）。
// - 做到哪一步在 js/auto-setup.js（纯函数），存在 store 的 autoSetup；密钥只在这个档的 held 和剪贴簿：不画、不记日志、不存。
// - 开页只会「没有钥匙就拿一把」（create）；换新的（reset）一定要他按了才做。已经连上的账号，打开这一页只问状态。
// - 三颗大按钮是真的链接：复制和打开在手指按下的同一下做，不等复制完（等了再开，iPhone 可能会挡）。
import { h, glue } from './dom.js';
import { icon } from './icons.js';
import { pushLayer, depth } from './nav.js';
import { trapFocus, confirmDialog } from './dialogs.js';
import { announce } from './announce.js';
import { showToast } from './toast.js';
import { pageBar, focusPageStart } from './page-bar.js';
import { createBot, svg } from './bot.js';
import { animate, cancelAnims, reducedMotion, EASE_OUT } from './motion.js';
import { copyText } from './invites-page.js';
import { loadStatus, keyAction, createLatestGate, AUTO_NET, TNG_STATUS_AFTER_FAIL_MS } from '../auto-control.js';
import { setupConnected, setupKeyPlan, setupStart, setupSeen, setupTap, setupReturn, setupLeft, shortcutLink, SETUP_KEY } from '../auto-setup.js';
import { writeAutoFlag, readOwnerFlag } from '../owner-check.js';
import { AUTO_SHORTCUT_URL } from '../config.js';

const step = (title, text, go, again) => Object.freeze({ title, text, go, again });
export const SETUP_TEXT = Object.freeze({
  title: '一键设定',
  back: '返回',
  steps: Object.freeze([
    step('添加快捷指令', '一直按蓝色的钮。看到空格就按住，选「粘贴」。', '复制，去添加', '再加一次'),
    step('打开自动化', '先按右上角的「编辑」，再照图按 1、打开 2。', '打开快捷指令', '再打开一次'),
    step('试一下', '问你的话按「允许」。看到「连上了」就回来。', '试一下', '再试一次'),
  ]),
  oldFirst: '先到「快捷指令」删掉旧的「自动记账」，再按下面，照图粘贴。', // 他 12-28 答第 3 题
  late: '还没连上。再按一次试试，还是不行就看「弄不好？」。',
  foot: '连上了，这一页会自己换。',
  help: '弄不好？',
  loading: '正在载入…',
  done: '连上了',
  doneText: '下次用 TNG、Apple Pay 付款，会自己记',
  finish: '完成',
  ticked: '做好了，', // 只给读屏
  offline: '现在没有网络，有网络了再按',
  preparing: '正在准备…',
  copyFail: '没复制到，再按一次',
  lost: '没准备好，再按一次',
  renew: Object.freeze({ title: '要换新的吗？', message: '再加一次会换一把新的密钥，原本那张就不会记了。', confirmLabel: '换新的', cancelLabel: '不用', destructive: true }),
  helpRows: Object.freeze([
    ['按住空格没有跳出「粘贴」', '先按一下空格，看到光标再按一次。'],
    ['「快捷指令」里找不到「自动记账」', '按「再加一次」，一直按到加好。'],
    ['写着密钥不对', '多半是没贴到。按「再加一次」，重新贴。'],
    ['按了灰色那条没看到开关', '往下找，开关在那一格的最下面。'],
    ['手机不到 iOS 27', '「设置 › 通用 › 软件更新」。先不更新的话，按首页的机器人写一句，一样能记。'],
    ['写着测试太多次', '等一小时再按。'],
  ]),
});
const T = SETUP_TEXT;
/** 换字，回有没有换。没变就不动：读屏的光标才不会掉。 */
const put = (el, text) => {
  const next = glue(text);
  if (el.textContent === next) return false;
  el.textContent = next;
  return true;
};

const BACK_MS = 300;                 // 回到 App 先停一下，让他看得到换步
const LATE_MS = 8000;
const POLL_MS = [2000, 2000, 2000, 2000]; // 回来后 0、2、4、6、8 秒，之后 5 秒一次
const POLL_REST_MS = 5000;
const POLL_MAX_MS = 3 * 60 * 1000;

let held = null; // { userId, key }：关掉这一页再打开还用同一把；连上了就丢掉
/** 测试用：把手上的密钥丢掉（＝App 重新载入）。 */
export const _resetSetup = () => { held = null; };

// ---------- 示意图（照 12-28 真机画；不放截图、不放 TNG 的图标） ----------
const dot = (n, style) => h('span', { class: 'su-dot', style }, String(n));
const clock = () => svg('svg', { viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
  svg('path', { d: 'M17.2 9.3a7.6 7.6 0 1 0-7.9 8.2' }), svg('path', { d: 'M9.6 5.6v4.4H6.4' }),
  svg('circle', { cx: 15, cy: 15, r: 4.2, fill: 'currentColor', stroke: 'none' }), svg('path', { class: 'su-x', d: 'M13.5 13.5l3 3m0-3l-3 3' }));
const PICTURES = [
  () => h('div', { class: 'su-scr is-ask' }, h('b', null, '配置此快捷指令'), h('i', null, '按住下面空格，选「粘贴」'),
    h('div', { class: 'su-field' }, '文本'),
    h('div', { class: 'su-pop' }, '粘贴', dot(1, 'left:-12px;top:-10px')),
    h('div', { class: 'su-blue' }, '完成', dot(2, 'left:-8px;top:-9px'))),
  () => h('div', { class: 'su-scr is-edit' }, h('div', { class: 'su-dash' },
    h('div', { class: 'su-pill' }, clock(), '自动化已关闭', dot(1, 'right:-6px;top:-8px')),
    h('div', { class: 'su-say' }, '我收到来自 ', h('em', null, 'TNG eWallet'), ' ', h('em', null, '钱包'), ' ', h('span', { class: 'su-nw' }, '的通知时')),
    h('div', { class: 'su-row' }, h('span', null, '自动化'), h('span', { class: 'su-on' }, dot(2, 'left:-13px;top:-9px'))))),
  () => h('div', { class: 'su-scr is-said' }, h('p', null, h('em', null, icon('check', 14)), '连上了。回记账就好。'),
    h('div', { class: 'su-two' }, h('span', null, '取消'), h('span', { class: 'is-yes' }, '好'))),
];

let seq = 0;

/** 整页骨架：顶栏、焦点、返回。「一键设定」「弄不好？」「自动记账」那几页共用。onClose 在关的时候叫一次。 */
export function subPage({ title, from = T.back, className, body, onClose = () => {} }) {
  const opener = document.activeElement;
  const id = `autopage-${++seq}-title`;
  const top = pageBar({ backLabel: from, onBack: () => handle.close(), title: glue(title), titleId: id });
  const page = h('div', { class: `nav-page ${className}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id }, top.bar, body);
  trapFocus(page, page);
  let closed = false;
  const handle = pushLayer({
    element: page,
    onClose: () => {
      closed = true;
      page.classList.remove('is-visible');
      const remove = () => page.remove();
      page.addEventListener('transitionend', (e) => { if (e.target === page) remove(); });
      setTimeout(remove, 450); // 后备
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
      onClose();
    },
  });
  document.body.append(page);
  focusPageStart(top);
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) page.classList.add('is-visible'); }));
  return { page, close: handle.close };
}

/** 「弄不好？」：六条。 */
export function openSetupHelp() {
  return subPage({
    title: T.help, className: 'su-help-page',
    body: h('div', { class: 'nav-page-body' }, h('dl', { class: 'su-faq' },
      T.helpRows.map(([q, a]) => h('div', { class: 'su-faq-row' }, h('dt', null, glue(q)), h('dd', null, glue(a)))))),
  });
}

/**
 * openSetupPage(store, session, { owner?, onDone?, fetchFn?, win?, link? }) → { close }。
 * owner：站主（连上以后不放「再加一次」，免得弄断他自己那张）；onDone：关掉时叫（「自动记账」那页要重问状态）。
 */
export function openSetupPage(store, session, { owner = false, onDone = () => {}, fetchFn = (url, init) => fetch(url, init), win = globalThis, link = AUTO_SHORTCUT_URL } = {}) {
  const userId = session.user_id;
  const online = () => win.navigator.onLine !== false;
  const deps = { store, fetchFn, userId, isOnline: online };
  const gate = createLatestGate();
  if (held && held.userId !== userId) held = null;

  let rec = null;        // 做到哪一步（auto-setup.js）
  let st = null;         // 最后问到的状态；null＝还没问到
  let peek = 0;          // 「再…一次」打开的那一张；0＝照做到的那一步
  let busy = false;      // 正在拿密钥
  let created = false;   // 开页自动拿只试一次，之后等他按
  let late = false;
  let shown = false;     // 画过三步了（之前是「正在载入…」）
  let closed = false;
  let copying = null;
  let failToast = null;
  let pollTimer = 0;
  let pollCount = 0;
  let turn = 0;          // 第几轮：重新开始问，上一轮就停
  let since = Date.now(); // 这一轮问状态从什么时候开始
  let backTimer = 0;

  const connected = () => setupConnected(st, rec);
  const save = (next) => {
    if (next === rec) return;
    rec = next;
    store.setMeta(SETUP_KEY, next).catch((e) => console.warn(`[setup] 没存到：${e && e.name ? e.name : '未知'}`));
  };
  const toast = (message, opts) => showToast(message, { host: page, ...opts });

  // ---------- 画 ----------
  const botEl = h('span', { class: 'bot' });
  const heroTitle = h('h3', { class: 'su-done-title', tabindex: '-1' }, glue(T.done));
  const hero = h('div', { class: 'su-done', hidden: true }, botEl, heroTitle, h('p', null, glue(T.doneText)));
  const bot = createBot(botEl);
  const cards = T.steps.map(() => h('li', { class: 'su-card' }));
  const list = h('ol', { class: 'su-steps', hidden: true }, cards);
  const foot = h('p', { class: 'su-foot', hidden: true }, glue(T.foot));
  const help = h('div', { class: 'inset-group su-help', hidden: true }, h('button', { type: 'button', class: 'inset-row', on: { click: () => openSetupHelp() } },
    h('span', { class: 'inset-row-label' }, glue(T.help)), h('span', { class: 'inset-row-chevron', 'aria-hidden': 'true' }, icon('chevron-right', 16))));
  const fin = h('button', { type: 'button', class: 'info-action su-go su-fin', hidden: true, on: { click: () => close() } }, glue(T.finish));
  const loading = h('p', { class: 'su-loading' }, glue(T.loading));
  const body = h('div', { class: 'nav-page-body su-body' }, loading, hero, list, foot, help, fin);

  function drawCard(card, n, kind) {
    const s = T.steps[n - 1];
    const title = h('h3', { class: 'su-title', tabindex: '-1' }, glue(s.title));
    const num = h('span', { class: 'su-n' }, kind === 'ok' ? icon('check', 16) : String(n));
    card.className = `su-card is-${kind}`;
    card.removeAttribute('aria-disabled');
    card.removeAttribute('aria-current');
    if (kind === 'todo') { card.setAttribute('aria-disabled', 'true'); card.replaceChildren(num, title); return; }
    if (kind === 'ok') {
      title.replaceChildren(h('span', { class: 'sr-only' }, T.ticked), glue(s.title));
      const again = owner && n === 1 && connected() ? null : h('button', { type: 'button', class: 'su-again', on: { click: () => onAgain(n) } }, glue(s.again));
      card.replaceChildren(...[num, title, again].filter(Boolean));
      return;
    }
    card.setAttribute('aria-current', 'step');
    const href = n === 1 ? { href: link, target: '_blank', rel: 'noopener noreferrer' } : { href: shortcutLink(n === 2 ? 'open' : 'run') };
    card.replaceChildren(
      h('div', { class: 'su-head' }, num, title),
      h('div', { class: 'su-ill', 'aria-hidden': 'true' }, h('div', { class: 'su-fit' }, PICTURES[n - 1]())),
      h('p', { class: 'su-text' }),
      h('a', { class: 'info-action su-go', ...href, on: { click: (e) => onGo(e, n) } }));
  }

  function paint() {
    const ok = connected();
    // 没有钥匙：从头来。没有纪录、有钥匙：另一台拿的，从第 2 步接
    const at = ok ? 4 : st?.state === 'off' ? 1 : rec ? rec.step : st ? 2 : 1;
    const open = peek || (ok ? 0 : at);
    cards.forEach((card, i) => {
      const n = i + 1;
      const kind = n === open ? 'on' : n < at ? 'ok' : 'todo';
      const look = `${kind}${ok}`;
      if (card.dataset.look !== look) { drawCard(card, n, kind); card.dataset.look = look; }
      if (kind !== 'on') return;
      put(card.querySelector('.su-text'), n === 1 && rec?.old ? T.oldFirst : n === 3 && late ? T.late : T.steps[i].text);
      const go = card.querySelector('.su-go');
      put(go, n === 1 && busy ? T.preparing : T.steps[i].go);
      if (n === 1 && busy) go.setAttribute('aria-disabled', 'true'); else go.removeAttribute('aria-disabled');
    });
    loading.hidden = true;
    list.hidden = false;
    hero.hidden = fin.hidden = !ok;
    foot.hidden = help.hidden = ok;
    fit();
    return { open, ok };
  }

  /** 窄的手机：示意图整张照比例缩，不换行。 */
  function fit() {
    for (const f of body.querySelectorAll('.su-fit')) {
      const w = f.closest('.su-ill').clientWidth - 24;
      f.style.transform = `translate(-50%, -50%)${w > 0 && w < 312 ? ` scale(${(w / 312).toFixed(3)})` : ''}`;
    }
  }

  /** 重画，换了步就从旧的位置滑过来（只动 transform、opacity；减少动态效果＝直接换）。 */
  function move({ focus = false } = {}) {
    if (closed) return;
    const first = !shown;
    const parts = [...cards, foot, help, fin];
    const looks = () => parts.map((el) => `${el.className}${el.hidden}`).join();
    const before = looks();
    const top = (el) => (first || el.hidden || list.hidden ? null : el.getBoundingClientRect().top);
    const from = parts.map(top);
    const was = cards.map((c) => c.className);
    const wasDone = !hero.hidden;
    const lost = document.activeElement === document.body || cards.some((c) => c.contains(document.activeElement)); // Safari 按钮不留焦点，会在 body
    const { open, ok } = paint();
    shown = true;
    const opened = cards.filter((c, i) => c.className.includes('is-on') && !was[i].includes('is-on'))[0];
    const arrived = ok && !wasDone;
    if (arrived) { bot.start(); bot.smile(); } else if (!ok) bot.stop();
    if (arrived && !first) {
      body.scrollTop = 0;
      if (lost || focus) heroTitle.focus({ preventScroll: true });
      announce(`${T.done}。${T.doneText}`);
    } else if (opened && !first && (focus || lost)) {
      opened.querySelector('.su-title').focus({ preventScroll: true });
      opened.scrollIntoView({ block: opened.offsetHeight > body.clientHeight ? 'start' : 'nearest' }); // 字很大、卡比画面高：从标题看起
    } else if (lost && open === 0) heroTitle.focus({ preventScroll: true });
    if (first || looks() === before || reducedMotion()) return;
    parts.forEach((el, i) => {
      cancelAnims(el); // 上一次还没滑完：从现在看到的位置接着走
      const d = from[i] === null || el.hidden ? 0 : from[i] - el.getBoundingClientRect().top;
      if (d) animate(el, [{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 460, easing: EASE_OUT });
    });
    const rise = (el, delay) => animate(el, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay, easing: EASE_OUT });
    if (opened) opened.querySelectorAll('.su-ill, .su-text, .su-go').forEach((el, n) => rise(el, 80 + n * 40));
    cards.forEach((c, i) => {
      if (c.className.includes('is-ok') && !was[i].includes('is-ok')) animate(c.querySelector('.su-n'), [{ transform: 'scale(0.6)' }, { transform: 'none' }], { duration: 400, easing: 'cubic-bezier(.3, 1.6, .5, 1)' });
    });
    if (arrived) {
      animate(botEl, [{ transform: 'translateY(-28px) scale(0.7)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 520, easing: 'cubic-bezier(.3, 1.5, .5, 1)' });
      hero.querySelectorAll('h3, p').forEach((el, n) => rise(el, 160 + n * 60));
    }
  }

  // ---------- 问状态 ----------
  async function ask({ loud = false } = {}) {
    const my = gate.begin();
    const s = await loadStatus(deps);
    if (!gate.isLatest(my)) return; // 关页也会让它作废
    if (!s.ok) {
      if (shown) { if (loud) toast(s.message); } else if (put(loading, s.message)) announce(s.message); // 还不知道连上了没有：不画步骤
      return;
    }
    st = s.st;
    if (st.state === 'off') held = null; // 停用了：手上那把已经作废
    save(setupSeen(rec, st));
    writeAutoFlag(store, userId, st);
    if (connected()) {
      held = null;
      late = false;
      peek = 0;
      move();
      if (rec) save(null);
      return;
    }
    if (!late && rec?.step === 3 && rec.tapped && Date.now() - since >= LATE_MS) { late = true; announce(T.late); }
    if (st.state === 'off' && !created) { prepare(false); return; }
    move();
  }

  /** 马上问一次，之后照 POLL_MS 排；看不见、连上了、满 3 分钟就停。 */
  function poll({ loud = false } = {}) {
    const my = ++turn;
    clearTimeout(pollTimer);
    pollCount = 0;
    since = Date.now();
    const round = async (opts) => {
      if (!busy) await ask(opts);
      if (closed || my !== turn || connected() || Date.now() - since >= POLL_MAX_MS) return;
      pollTimer = setTimeout(() => { if (!document.hidden) round(); }, POLL_MS[pollCount] ?? POLL_REST_MS);
      pollCount += 1;
    };
    return round({ loud });
  }

  // ---------- 密钥 ----------
  /** 准备一把密钥。asked：他按了（开页时只会 create，不会换掉别台正在用的）。renew：连上了还要再加一次。 */
  async function prepare(asked, { renew = false } = {}) {
    if (busy) return;
    busy = true;
    try {
      if (!st) {
        if (shown) paint();
        const s = await loadStatus(deps);
        if (closed) return;
        if (!s.ok) { toast(s.message); return; }
        st = s.st;
      }
      const plan = renew ? 'ask' : setupKeyPlan({ st, rec, hasKey: Boolean(held) });
      if (plan === 'none') return;
      if (plan === 'ask' && !(await confirmDialog({ ...T.renew, message: glue(T.renew.message) }))) return;
      if (closed) return;
      gate.invalidate(); // 按下以前发出的查询晚到：不能把旧的状态盖回来
      const before = { rec, st };
      created = true;
      save(setupStart(userId, rec, st)); // 先写好：没收到回应也知道是这台拿的
      st = null;
      peek = 0;
      late = false;
      held = null;
      move({ focus: plan === 'ask' });
      const r = await keyAction(deps, before.st.state === 'off' ? 'create' : 'reset');
      if (r.key) held = { userId, key: r.key };
      if (r.key || r.lost) {
        // 状态也问不到：不知道以前最后收到的是什么时候，下次问到再补（不然旧的那则会被当成连上了）
        save(r.st.seen_at === undefined ? { ...rec, seenAt: undefined } : setupSeen(rec, r.st));
        st = r.st.state === 'error' ? null : r.st;
      } else {
        save(before.rec);
        st = r.st.state === 'error' ? before.st : r.st;
      }
      if (closed) return;
      if (r.lost) toast(T.lost); else if (r.message) toast(r.message); else if (asked && r.key) announce(T.steps[0].go);
    } finally {
      busy = false;
      move();
      if (asked && !closed && !connected()) poll(); // 本来连上了、或满 3 分钟：已经停了，要重新开始问
    }
  }

  // ---------- 他按了什么 ----------
  function onGo(e, n) {
    failToast?.close();
    failToast = null;
    if (n === 1) {
      if (!online()) { e.preventDefault(); toast(T.offline); return; }
      if (!held) { e.preventDefault(); prepare(true); return; }
      const { tapped, copied } = rec;
      late = false;
      save(setupTap(rec, 1, Date.now())); // 先记：他马上就离开了，iPhone 可能等不到下面那句
      copying = copyText(held.key, win.navigator.clipboard).then((ok) => {
        if (ok || !rec) return; // 没有 rec＝等的时候已经连上了
        save({ ...rec, tapped, copied });
        if (!closed) failToast = toast(T.copyFail, { duration: Infinity }); // 他可能已经离开了：回来还要看得到
      });
      return;
    }
    late = false;
    if (connected()) return; // 连上以后再打开、再试：不用记
    save(setupTap(rec || { ...setupStart(userId, null, st), copied: true }, n, Date.now()));
    paint();
    poll();
  }

  function onAgain(n) {
    if (busy) return;
    if (n === 1 && !held) { prepare(true, { renew: connected() }); return; }
    peek = n;
    move({ focus: true });
  }

  // ---------- 离开又回来 ----------
  async function back() {
    await copying;
    if (closed) return;
    const next = setupReturn(rec);
    const moved = next?.step !== rec?.step;
    save(next);
    if (moved) { peek = 0; move({ focus: true }); }
    poll();
  }
  function onBack() {
    if (document.hidden) return;
    clearTimeout(backTimer);
    backTimer = setTimeout(back, BACK_MS);
  }

  document.addEventListener('visibilitychange', onBack);
  win.addEventListener('pageshow', onBack);
  win.addEventListener('focus', onBack);
  win.addEventListener('resize', fit);
  const { page, close } = subPage({
    title: T.title, className: 'su-page', body,
    onClose: () => {
      closed = true;
      if (rec?.leftAt) save({ ...rec, leftAt: null }); // 自己按返回离开的：重开 App 不要又跳出来
      gate.invalidate();
      clearTimeout(pollTimer);
      clearTimeout(backTimer);
      failToast?.close();
      bot.stop({ still: true });
      document.removeEventListener('visibilitychange', onBack);
      win.removeEventListener('pageshow', onBack);
      win.removeEventListener('focus', onBack);
      win.removeEventListener('resize', fit);
      onDone();
    },
  });

  (async () => {
    const r = await store.getMeta(SETUP_KEY);
    if (closed) return;
    if (r && r.userId === userId) {
      rec = r;
      save(setupReturn(r)); // App 重新载入时没有「回来」的事件：打开就先算一次
      move();
    }
    poll({ loud: true });
  })();
  return { close };
}

/**
 * App 重新载入时叫：他按了大按钮离开、30 分钟内回来、还没做完，就打开「一键设定」接着做。
 * 第 3 步离开、已经连上了也打开：让他看到「连上了」（他 12-28 说要）。
 * 问不到状态（没网、太慢）也打开；页面自己会再问。stopped：有盖全屏的画面。
 */
export async function reopenSetup(store, session, { fetchFn = (url, init) => fetch(url, init), win = globalThis, link = AUTO_SHORTCUT_URL, stopped = () => false } = {}) {
  const userId = session.user_id;
  const rec = await store.getMeta(SETUP_KEY);
  if (!link || !setupLeft(rec, userId, Date.now())) return;
  const s = await loadStatus({ store, fetchFn, userId, isOnline: () => win.navigator.onLine !== false }, { timeoutMs: TNG_STATUS_AFTER_FAIL_MS });
  const owner = await readOwnerFlag(store, userId);
  if ((s.ok && (s.st.state === 'off' || (rec.step < 3 && setupConnected(s.st, rec)))) || depth() > 0 || stopped()) return; // 钥匙没了：不自己跳出来又拿一把；已经在别的画面：不打断
  openSetupPage(store, session, { owner, fetchFn, win, link });
}
