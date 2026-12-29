// 「自动记账」页（设置进来），和它下面的「没记到？」「手机不到 iOS 27」。画哪一种由 autoView 决定（纯函数），这里只做接线。
// 打开这几页只会问状态；会改东西的只有他自己按的开关、［停用］。拿密钥在「一键设定」（setup-page.js）。
import { h, glue } from './dom.js';
import { icon } from './icons.js';
import { confirmDialog } from './dialogs.js';
import { announce } from './announce.js';
import { showToast } from './toast.js';
import { createBot } from './bot.js';
import { openRemindPage, payChannel, PAY_TEXT } from './remind-page.js';
import { openSetupPage, subPage, SETUP_TEXT } from './setup-page.js';
import { autoCall, createTngController, tngWhen } from '../auto-control.js';
import { setupConnected, setupStart, SETUP_KEY } from '../auto-setup.js';
import { readOwnerFlag, writeAutoFlag } from '../owner-check.js';
import { AUTO_CATS } from '../note-parse.js';
import { AUTO_SHORTCUT_URL } from '../config.js';

const b = (text) => Object.freeze({ b: text }); // 粗体的小标题
export const AUTO_TEXT = Object.freeze({
  title: '自动记账',
  back: '设置',
  loading: '正在载入…',
  retry: '重试',
  closed: '还没开放给你，先问邀请你的人。',
  off: '付完钱，账自己记好',
  offSmall: 'TNG、Apple Pay 都行',
  offCard: Object.freeze(['记好会跟你说一声。RM 1,000 以上、同一天有一样金额的、别人转钱给你的、Apple Pay 看不太懂的，会先问你。',
    '会传给记账服务器的：TNG 和钱包里有小数点的通知，连标题、时间和 App 名字一起。记完不留原文。']),
  setup: '一键设定',
  resume: '接着设定',
  ios: '只有 iPhone 能用，要 iOS 27 以上。',
  inTelegram: '在主屏幕的记账 App 里设定。',
  oldPhone: '手机不到 iOS 27？',
  on: '连上了',
  waiting: '等第一则付款通知',
  waitCard: Object.freeze(['下次用 TNG 或 Apple Pay 付钱，账就自己记好。', '付完大约一分钟还没记好，就是 iPhone 漏了。到首页按机器人写一句，例如「午餐 12.50」。']),
  muteCard: Object.freeze([b('要它跟你说一声的话'), '开启这台手机的通知就好，不用 Telegram。', '没开也会照记；要先问你的，会在首页等你。']),
  notify: '开启这台手机的通知',
  seen: (when) => `最近收到：${when}`,
  sums: Object.freeze(['今天收到', '记好了', '先问你']),
  rest: (n) => `另外 ${n} 则没有记：重复的、广告这类。`,
  unsupported: (n) => `有 ${n} 则认不出是哪个 App 的，没处理。`,
  unnotified: (n) => `有 ${n} 笔记好了，但没通知到你，可以到账单看。`,
  paused: '暂停中',
  pausedSmall: 'TNG、Apple Pay 付款都不会自动记',
  pausedBlocked: '你把 bot 封锁了，到 Telegram 解除封锁，再打开开关',
  quiet: '好几天没动静',
  quietCard: Object.freeze(['这几天有用 TNG 或 Apple Pay 付过钱的话，看看快捷指令里「自动记账」的「自动化」有没有关掉。']),
  shortcuts: '打开快捷指令',
  footOn: '关掉就先不记，快捷指令不用动。',
  footOff: '打开就继续记，快捷指令不用动。',
  pay: PAY_TEXT.title,
  notPicked: '还没选',
  ai: '认不出的交给 AI',
  aiFoot: 'TNG 认不出的那句才会交给 AI，一天最多 10 次。',
  // 用户 2026-12-03 定稿（原本在 TNG 页）
  aiAsk: Object.freeze({
    title: '认不出的交给 AI？',
    message: '有的 TNG 通知认不出来，就会把那整句通知交给 AI 服务商帮忙看，服务商一般最多存 30 天。24 小时内最多 10 次，也算进你 24 小时 30 次的 AI 次数里（bot、AI 记账合起来算）。',
    confirmLabel: '同意',
  }),
  missed: '没记到？',
  again: '重新设定',
  stop: '停用',
  stopAsk: Object.freeze({ title: '要停用吗？', message: '停用以后就不会自动记了，留着的原文也会一起删，「认不出的交给 AI」也会关掉。快捷指令里那张要自己删。要再用，就重新设定一次，交给 AI 那项也要再同意一次。', confirmLabel: '停用', cancelLabel: '不用', destructive: true }),
  stopped: '停用了',
  gone: (name) => `「${name}」删掉了，现在先记到「其他」。`,
  putBack: '放回来',
  notSaved: '没存成功，再试一次',
  missedCards: Object.freeze([
    Object.freeze(['iPhone 偶尔不会触发，那一笔就没送出来，我们也看不到。', '平常几秒就记好。过了大约一分钟还没记好，账单里也没多一笔，就是漏了。',
      '用 Apple Watch 付款的话，手机可能不会跳通知，没记到的话自己记一下。']), // 他 12-14 定稿，从旧的 Apple Pay 页搬来
    Object.freeze([b('补一笔'), '到首页按机器人写一句，例如「昨天 停车 3」。通知晚到的话，同一天、一样金额会先问你。']),
  ]),
  write: '用机器人写一句',
  keep: '留原文帮忙认字',
  keepFoot: '有通知认不出来的话，打开这个。原文留 14 天，号码先遮掉，管理的人会看，用来改进认字。随时可以关，关了马上删。',
  oldTitle: '手机不到 iOS 27',
  oldCards: Object.freeze([
    Object.freeze([b('先看你的是几版'), 'iPhone「设置」› 通用 › 关于本机 ›「iOS 版本」。']),
    Object.freeze([b('可以更新'), 'iPhone「设置」› 通用 › 软件更新。更新好再回来按「一键设定」。']),
    Object.freeze([b('不能更新，或用安卓'), '付完钱，到首页按机器人写一句，例如「午餐 12.50」，它会帮你记好。']),
  ]),
});
const T = AUTO_TEXT;
const QUIET_MS = 7 * 24 * 3600_000;

const count = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);

/**
 * 画哪一种（纯函数）→ { kind, hero, notes, card, primary, foot, main }。
 * st：auto-key status（null＝还没问到；{state:'error', message}＝问不到）；rec：一键设定做到哪一步；
 * notify：「付款通知」选哪边（null＝问不到）；canSetup：有母版链接。
 * 不看 st.state 的 'tg'、'setup'…：没连 Telegram 照样能用。
 */
export function autoView({ st, rec = null, notify = null, now, owner = false, canSetup = false, telegram = false }) {
  const v = { kind: 'loading', hero: null, notes: [], card: null, primary: null, foot: null, main: false };
  if (!st) return v;
  if (st.state === 'error') return { ...v, kind: 'error', card: [st.message], primary: 'retry' };
  const off = st.state === 'off';
  if (off || !setupConnected(st, rec)) {
    if (!owner && st.can === false) return { ...v, kind: 'closed', card: [T.closed] };
    return { ...v, kind: off ? 'off' : 'pending', hero: { big: T.off, small: T.offSmall, mood: 'smile' }, card: T.offCard,
      primary: !canSetup || telegram ? null : off ? 'setup' : 'resume', foot: telegram ? T.inTelegram + T.ios : T.ios };
  }
  const t = st.today || {};
  const [got, done, asked] = [t.received, t.recorded, t.asked].map(count);
  const more = [[T.unsupported, count(t.unsupported)], [T.unnotified, count(t.unnotified)]].filter(([, n]) => n).map(([f, n]) => f(n));
  const seen = T.seen(tngWhen(st.seen_at, new Date(now)));
  const m = { ...v, main: true, notes: more };
  if (st.paused) return { ...m, kind: 'paused', hero: { big: T.paused, small: st.paused === 'tg_blocked' ? T.pausedBlocked : T.pausedSmall, mood: 'sleep', plain: true } };
  if (now - Date.parse(st.seen_at || st.tested_at) >= QUIET_MS) return { ...m, kind: 'quiet', hero: { big: T.quiet, small: seen, plain: true }, card: T.quietCard, primary: telegram ? null : 'shortcuts' };
  if (!st.seen_at) {
    const hero = { big: T.on, small: T.waiting, mood: 'smile' };
    return notify && !notify.tg && !notify.subs ? { ...m, kind: 'mute', hero, card: T.muteCard, primary: 'notify' } : { ...m, kind: 'waiting', hero, card: T.waitCard };
  }
  const rest = got - done - asked;
  return { ...m, kind: 'on', notes: rest > 0 ? [T.rest(rest), ...more] : more,
    hero: { big: T.on, small: seen, mood: 'smile', sums: [`${got} 则`, `${done} 笔`, `${asked} 笔`].map((n, i) => [T.sums[i], n]) } };
}

// ---------- 零件 ----------
const card = (paras) => h('div', { class: 'info-card' }, paras.map((p) => h('p', { class: `info-para${p.b ? ' ap-lead' : ''}` }, glue(p.b || p))));
const footer = (text, extra = '') => h('p', { class: `settings-footer${extra}` }, glue(text));
const group = (rows, foot = null) => h('section', { class: 'settings-section' }, h('div', { class: 'inset-group' }, rows), foot);
const bigButton = (label, onClick) => h('button', { type: 'button', class: 'info-action ap-go', on: { click: onClick } }, glue(label));
const row = (label, onClick, detail = null) => {
  const chevron = h('span', { class: 'inset-row-chevron', 'aria-hidden': 'true' }, icon('chevron-right', 16));
  return h('button', { type: 'button', class: `inset-row is-action${detail ? ' has-long-detail is-drop' : ''}`, on: { click: onClick } },
    h('span', { class: 'inset-row-label' }, glue(label)), detail ? h('span', { class: 'inset-row-detail is-end' }, detail, chevron) : chevron);
};

/** 一颗开关：先拨过去再叫服务器，做完照真的画（没成就会拨回来）。write(on, show) 自己决定什么时候先拨。 */
function toggle(label, read, write) {
  let busy = false;
  const el = h('button', { type: 'button', class: 'inset-row tng-switch-row', role: 'switch', on: { click: async () => {
    if (busy) return;
    busy = true;
    const on = !read();
    try { await write(on, () => set(on)); } finally { busy = false; set(read()); }
  } } }, h('span', { class: 'inset-row-label' }, glue(label)), h('span', { class: 'tng-switch', 'aria-hidden': 'true' }));
  const set = (on) => el.setAttribute('aria-checked', String(on));
  set(read());
  return { el, sync: () => { if (!busy) set(read()); } };
}

function heroCard({ big, small, mood = null, plain = false, sums = null }) {
  const face = h('span', { class: 'bot ap-bot' });
  const bot = createBot(face);
  if (mood === 'sleep') face.classList.add('is-blink'); // 暂停：一直闭着
  else { bot.start(); if (mood) bot.smile(); }           // 笑一下，再跟首页那颗一样偶尔眨眼
  const el = h('div', { class: `${plain ? 'info-card ap-plain' : 'me-card'} ap-hero` }, face,
    h('div', { class: 'me-card-text' }, h('h3', { class: 'ap-big', tabindex: '-1' }, glue(big)), h('p', { class: 'ap-small' }, glue(small))),
    sums && h('div', { class: 'ap-sums' }, sums.map(([k, n]) => h('div', { class: 'stats-sum-item' }, h('span', { class: 'stats-sum-k' }, glue(k)), h('span', { class: 'stats-sum-v' }, glue(n))))));
  return { el, bot };
}

/** 几张说明卡＋［用机器人写一句］的那种页（没记到？、手机不到 iOS 27）。 */
const cardPage = (title, cards, { toBot, more = null }) => subPage({
  title, className: 'auto-page',
  body: h('div', { class: 'nav-page-body ap-cards' }, cards.map(card), toBot && bigButton(T.write, toBot), more),
});

/** 「手机不到 iOS 27」。toBot：关掉这几页、打开 AI 记账（没给就不放那颗）。 */
export const openOldPhonePage = ({ toBot = null } = {}) => cardPage(T.oldTitle, T.oldCards, { toBot });

/** 「没记到？」。keep：留原文的开关（toggle 回的那个；服务器还没有这个功能＝null，不放）。 */
export const openMissedPage = ({ toBot = null, keep = null } = {}) => cardPage(T.missed, T.missedCards, { toBot, more: keep && group([keep.el], footer(T.keepFoot)) });

/** openAutoPage(store, session, { telegram?, fetchFn?, openAi?, onClosed?, win?, link? }) → { close }。openAi：切到首页、打开 AI 记账（在点击里同步叫）。 */
export function openAutoPage(store, session, { telegram = false, fetchFn = (url, init) => fetch(url, init), openAi = null, onClosed = () => {}, win = globalThis, link = AUTO_SHORTCUT_URL } = {}) {
  const userId = session.user_id;
  const deps = { store, fetchFn, userId, win, isOnline: () => win.navigator.onLine !== false };
  let owner = false;
  let rec = null;
  let notify = null;
  let ready = false; // 状态和付款通知都问过了才画，不会先画一种又马上换
  let closed = false;
  let sig = '';
  let hero = null; // 最上面那张：{ el, bot }
  let sub = null;  // 开着的下一层（没记到？、手机不到 iOS 27）
  let keep = null; // 「没记到？」里留原文的开关
  const { st, ...ctl } = createTngController(deps, { announce, onChange: () => { writeAutoFlag(store, userId, st()); render(); } });
  const toast = (r, host = page) => { if (!r.ok && r.reason !== 'conflict' && !closed) showToast(r.message, { host }); }; // conflict＝钥匙已经不在：重画就看得到

  // ---------- 下面几组：只建一次，开关才滑得动 ----------
  const auto = toggle(T.title, () => !st()?.paused, async (on, show) => { show(); toast(await ctl.act(on ? 'resume' : 'pause')); });
  const ai = toggle(T.ai, () => st()?.ai_ok?.tng === true, async (on, show) => {
    if (on && !(await confirmDialog({ ...T.aiAsk, message: glue(T.aiAsk.message) }))) return;
    show();
    toast(await ctl.ai(on));
  });
  const aiFoot = footer(T.aiFoot);
  aiFoot.id = 'auto-ai-foot';
  ai.el.setAttribute('aria-describedby', aiFoot.id); // 读屏念开关时连说明一起念
  const autoFoot = footer('');
  const chan = h('span');
  const goneBox = h('div');
  const againRow = row(T.again, () => toSetup());
  const main = h('div', { class: 'ap-main', hidden: true }, goneBox,
    group([auto.el], autoFoot),
    group([row(T.pay, () => toNotify(), chan), ai.el], aiFoot),
    group([row(T.missed, () => toMissed()), againRow]),
    group([h('button', { type: 'button', class: 'inset-row is-destructive', on: { click: () => onStop() } }, h('span', { class: 'inset-row-label' }, glue(T.stop)))]));
  const top = h('div', { class: 'ap-top' });
  const body = h('div', { class: 'nav-page-body' }, top, main);

  const PRIMARY = {
    setup: () => bigButton(T.setup, () => toSetup()),
    resume: () => bigButton(T.resume, () => toSetup()),
    notify: () => bigButton(T.notify, () => toNotify()),
    retry: () => bigButton(T.retry, () => { ready = false; render(); load(); }),
    shortcuts: () => h('a', { class: 'info-action ap-go', href: 'shortcuts://' }, glue(T.shortcuts)), // 只打开 App：站主那份叫别的名字
  };

  function render() {
    const s = ready ? st() : null;
    const v = autoView({ st: s, rec, notify, now: Date.now(), owner, canSetup: !!link, telegram });
    const next = JSON.stringify(v);
    if (next !== sig) {
      sig = next;
      const had = top.contains(document.activeElement);
      const off = v.kind === 'off' || v.kind === 'pending';
      hero?.bot.stop();
      hero = v.hero && heroCard(v.hero);
      top.replaceChildren(...[
        v.kind === 'loading' ? h('p', { class: 'su-loading' }, glue(T.loading)) : null,
        hero?.el,
        ...v.notes.map((n) => footer(n)),
        v.card && card(v.card),
        v.primary && PRIMARY[v.primary](),
        v.foot && footer(v.foot, ' ap-center'),
        off ? group([row(T.oldPhone, () => { sub = openOldPhonePage({ toBot }); })]) : null,
      ].filter(Boolean));
      // 从下面那颗［停用］按的：那颗跟着收起来，焦点一样要放到上面
      if (had || (!v.main && main.contains(document.activeElement))) {
        const to = top.querySelector('.ap-big') || page.querySelector('.nav-page-title'); // 载入中、问不到：没有大字
        to.setAttribute('tabindex', '-1');
        to.focus({ preventScroll: true });
      }
      main.hidden = !v.main;
    }
    if (!v.main) return;
    auto.sync();
    ai.sync();
    keep?.sync();
    autoFoot.textContent = glue(s.paused ? T.footOff : T.footOn);
    chan.textContent = glue(!notify ? '' : PAY_TEXT[notify.channel || (notify.tg ? 'telegram' : '')] || T.notPicked);
    againRow.hidden = owner || !link || telegram || s.can === false; // 站主那张跟朋友的不一样，不给他换（他 12-28 答第 1 题）；拿出名单了＝拿不到新的
    const gone = AUTO_CATS.map((id) => store.categoryById(id)).filter((c) => c?.deleted);
    goneBox.replaceChildren(...(gone.length ? [group(gone.map((c) => h('div', { class: 'inset-row is-drop' },
      h('span', { class: 'inset-row-label ap-gone' }, glue(T.gone(c.name))),
      h('button', { type: 'button', class: 'inset-row-detail update-action pressable', on: { click: () => store.restoreCategory(c.id).catch(() => showToast(T.notSaved, { host: page })) } }, glue(T.putBack)))))] : []));
  }

  // ---------- 问 ----------
  async function askNotify() {
    notify = await payChannel(deps) || notify;
    render();
  }
  async function load({ quiet = false } = {}) {
    rec = await store.getMeta(SETUP_KEY) || null;
    if (rec && rec.userId !== userId) rec = null;
    await Promise.all([ctl.refresh({ quiet }), askNotify()]);
    ready = true;
    render();
  }

  // ---------- 他按了什么 ----------
  const toSetup = () => openSetupPage(store, session, { owner, fetchFn, win, link, onDone: () => load({ quiet: true }) });
  const toNotify = () => openRemindPage(store, session, { topic: 'auto', telegram, fetchFn, win, from: SETUP_TEXT.back, onClosed: askNotify });
  const toBot = openAi && (() => { sub.close(); close(); openAi(); });
  function toMissed() {
    keep = typeof st()?.keep === 'boolean' ? toggle(T.keep, () => st()?.keep === true, async (on, show) => {
      show();
      const r = await autoCall(deps, 'keep', { on });
      await ctl.refresh({ quiet: true });
      toast(r, sub.page);
    }) : null;
    sub = openMissedPage({ toBot, keep });
  }
  async function onStop() {
    if (!(await confirmDialog({ ...T.stopAsk, message: glue(T.stopAsk.message) }))) return;
    const r = await ctl.act('revoke');
    toast(r);
    if (!r.ok) return;
    announce(T.stopped);
    // 手机上那张「自动记账」还在：下次设定先叫他删掉
    if (!owner) await store.setMeta(SETUP_KEY, { ...setupStart(userId, null, null), old: true });
  }

  const onBack = () => { if (!document.hidden) load({ quiet: true }); };
  document.addEventListener('visibilitychange', onBack);
  const unsubscribe = store.subscribe(() => render());
  const { page, close } = subPage({
    title: T.title, from: T.back, className: 'auto-page', body,
    onClose: () => {
      closed = true;
      hero?.bot.stop({ still: true });
      ctl.dispose();
      unsubscribe();
      document.removeEventListener('visibilitychange', onBack);
      onClosed();
    },
  });
  render();
  readOwnerFlag(store, userId).then((v) => { owner = v; return load(); });
  return { close };
}
