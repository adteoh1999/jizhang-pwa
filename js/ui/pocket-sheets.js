// Pocket 的面板：建一个、用邀请码加入、Pocket 设置、开始新的一期、改自己的名字、邀请、成员；还有清单和明细共用的小东西。
// 外观、错误的写法照卡片面板 card-sheet.js，邀请照生成邀请码的结果（invites-page.js）。
// 有输入框的必须在使用者的点击里「同步」呼叫：第一格的 focus() 在任何 await 之前，iOS 才会弹出键盘。
// 日志不记名字、额度、邀请码。
import { h } from './dom.js';
import { openSheet } from './sheet.js';
import { actionSheet, messageDialog, busyOverlay } from './dialogs.js';
import { confirmDiscard, optionSegmented } from './components.js';
import { announce } from './announce.js';
import { putPhoto } from './face-photo.js';
import { openEntrySheet } from './entry-sheet.js';
import { icon } from './icons.js';
import { bigCode, copyText, sendButtons, shareOut } from './invites-page.js';
import { depth, whenIdle } from './nav.js';
import { formSection, nextField, periodField } from './pocket-period-ui.js';
import { showToast, showToastLater } from './toast.js';
import { todayMY } from '../card-periods.js';
import { formatDay, toLocalDateString } from '../dates.js';
import { expiryTimeLabel, pocketShareText } from '../invite-format.js';
import { minorToDecimalString, parseAmount } from '../money.js';
import { TONES, cleanName, memberColor, pocketMembers, toneOf } from '../pocket.js';
import { entryDate, entryNote, lastRule, ruleName, rulesOf } from '../pocket-period.js';
import { uuid } from '../uuid.js';

/** 没成功的原因（js/pocket-api.js 的 reason）→ 画面上的字；没列到的一律用 error 那句。 */
export const REASON = Object.freeze({
  offline: '要连上网络才行',
  net: '连不上，等一下再试',
  error: '没成功，等一下再试',
  unclaimed: '先开始同步，才能跟别人一起记',
  relogin: '登录已过期，请先在「个人」页「同步」那一列重新登录。',
  switched: '账号已更换，请重新整理。',
  many: '最多建 20 个 Pocket，先删掉不用的',
  bad: '邀请码不对，或已经过期。跟朋友要一个新的',
  full: '这个 Pocket 已经满 8 个人',
  limited: '试太多次了，过 1 小时再试',
  overlap: '开始日期要在上一期结束之后', // 服务器说的（少见）；平常面板自己先挡，写得出是哪一天
  changed: '这个 Pocket 刚在别的地方改过，关掉再打开看一次。',
  unsent: '还有账没上传，连上网络再试',
  stuck: '有账传不上去，再按一次「退出」会写清楚有几笔',
});

// 面板标题、右上角的字（tests/sheet-bar-cap.test.js 照着量宽度，改字要重量）
const TITLES = { create: '建一个 Pocket', join: '加入 Pocket', edit: 'Pocket 设置', next: '开始新的一期', me: '改我的名字', split: '怎么分' };
const BUTTONS = { create: '建立', join: '加入', edit: '储存', next: '开始', me: '储存', split: '储存' };

/** 拿资料没成功的原因：要他重新登录、重新整理的照实说，其他都是「连不上」。 */
export const failText = (reason) => (reason === 'relogin' || reason === 'switched' ? REASON[reason] : REASON.net);

/** 头像上的字（用户 2026-12-25）：有中文字的用最后一个中文字（小美、小明才分得出来），没有的用第一个字。 */
const initial = (name) => /^.*(\p{Script=Han})/u.exec(name)?.[1] ?? [...name][0];
/** 头像：一个字＋颜色（is-me、is-0…is-6；退出的多一个 is-left 变浅），放了照片（av＝版本号）就盖在字上面。吃 pocketPeople 的一个人；size：''、is-md（卡上）、is-lg（一列的左边）。 */
export function face({ name, color, left, av }, size = '') {
  const el = h('span', { class: ['pk-av pk-c', `is-${color}`, left && 'is-left', size].filter(Boolean).join(' '), 'aria-hidden': 'true' }, initial(name));
  if (av && !left) putPhoto(el, av);
  return el;
}
/** 成员的头像。 */
export const avatar = (m, me, size) => face({ name: m.me ? '我' : m.name, color: memberColor(m, me), left: m.left, av: m.av }, size);

/** 资料是几点拿的：今天只写几点；不是今天就写日期，昨天也写（用户 2026-12-22）。 */
function asOf(at, now) {
  const [day, today] = [at, now].map(toLocalDateString);
  const hm = at.toTimeString().slice(0, 5);
  return day === today ? hm : `${formatDay(day, today).replace(/ 周.$/, '')} ${hm}`;
}

/** 「连不上，上次更新 09:41」那一行＋「再试」。onLost()：焦点在「再试」上而它不见了。set(没成功的 reason 或 null, 画面上的是几点拿的（毫秒）, 现在)。 */
export function staleLine(onRetry, onLost) {
  const text = h('p', { class: 'pk-note', role: 'status' });
  const retry = h('button', { type: 'button', class: 'pk-retry', on: { click: onRetry } }, '再试');
  const el = h('div', { class: 'pk-stale', hidden: true }, text, retry);
  return {
    el,
    set(fail, at, now) {
      const why = failText(fail);
      const had = el.contains(document.activeElement);
      el.hidden = fail === null;
      retry.hidden = why !== REASON.net;
      text.textContent = fail === null ? '' : why === REASON.net ? `连不上，上次更新 ${asOf(new Date(at), now)}` : why;
      if (had && (el.hidden || retry.hidden)) onLost();
    },
  };
}

/** 从 Pocket 里记一笔（清单、里面共用）：记到 pocket，日期先填 key 那一期的。 */
export function addEntry(store, pocket, key, { onAddCategory, onSaved, now }) {
  const rules = rulesOf(pocket);
  const today = () => toLocalDateString(now());
  openEntrySheet(store, {
    pocket: { id: pocket.id, name: pocket.name, note: (day) => entryNote(rules, key, day, today()) },
    date: entryDate(rules, key, today()), onAddCategory, onSaved,
  });
}

export const sorry = (title, message) => messageDialog({ title, message })
  .catch((e) => console.error(`[pocket] 对话框没开出来：${e?.name || 'Error'}`));

/** 挡住画面做一件事；丢错当成没成功。 */
async function hold(text, fn) {
  const stop = busyOverlay(text);
  try {
    return await fn();
  } catch (e) {
    console.error(`[pocket] 没做完：${e?.name || 'Error'}`);
    return { ok: false, reason: 'error' };
  } finally {
    stop();
  }
}

/** 挡住画面做一件事，没成功就说原因。「不在了」由明细页自己说（面板都关掉之后），这里不说。 */
export async function perform(text, failTitle, fn) {
  const r = await hold(text, fn);
  if (!r.ok && r.reason !== 'gone') sorry(failTitle, REASON[r.reason] || REASON.error);
  return r;
}

/** 先问一次（红字那颗），按了才回 true。 */
export const confirmRed = async (title, message, label) => (
  await actionSheet({ title, message, actions: [{ label, style: 'destructive' }, { label: '取消', style: 'cancel' }] })) === label;

let seq = 0;

/**
 * 打字的一格。prefix＝写在格子里最前面的字；check(打的字) → { value } 或 { error }。
 * 每一格（这个、pocket-period-ui.js 的 periodField、nextField）给 openForm 的样子都一样：
 * { key, box, input（打开时有光标的那种才有）, check() → { value } 或 { error[, at] }, dirty(), clear(), fail(字, at) }。
 */
function textField({ key, label, value, placeholder, hint, prefix, attrs, check }) {
  const id = `pk-form-${++seq}`;
  const pre = prefix && h('label', { class: 'entry-amount-prefix', id: `${id}-prefix`, for: id, 'aria-hidden': 'true' }, prefix);
  const input = h('input', {
    class: 'entry-input entry-note', id, type: 'text', autocomplete: 'off', enterkeyhint: 'done',
    placeholder, 'aria-labelledby': `${id}-label${pre ? ` ${id}-prefix` : ''}`, ...attrs,
  });
  input.value = value;
  const card = h('div', { class: 'entry-card' }, h('div', { class: 'entry-row' }, pre, input));
  const part = formSection({ id, label, hint, parts: [card], shake: card, controls: [input] });
  input.addEventListener('input', part.clear);
  // Enter 只收键盘，不送出；输入法组字中不管
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229 || e.key !== 'Enter') return;
    e.preventDefault();
    input.blur();
  });
  return { key, input, ...part, check: () => check(input.value), dirty: () => input.value !== value };
}

/**
 * 共用的小表单，回 { submit, close }。kind：标题和按钮的字（TITLES、BUTTONS）。fit：面板多高照内容。again：再按一次就可能好的（连不上、没成功）改写这一句。fields：每一格（见 textField）。before(values)：送出前先问，回 false 就留在面板。
 * submit(over)：over＝这一次盖掉哪几格的值（没成功不会留着）。
 * send(values) → { ok: true, spoken（读屏念）或 say（提示条；有 host 就放在那一页里、马上出来）[, after（面板收完才叫）] }；{ ok: false, reason[, field] }：
 * 有 field 就写在那一格下面，没有就跳对话框；从明细页打开的（建、加入以外）遇到 gone 只关面板（明细页会说）。
 */
export function openForm({ kind, busyText, failTitle, again, fit = false, fields: rows, before = () => true, send }) {
  let busy = false;
  let confirming = false;

  async function onDismissRequest(close) {
    if (busy || confirming) return;
    if (!rows.some((r) => r.dirty())) { close(); return; }
    confirming = true;
    try {
      if (await confirmDiscard()) close();
    } finally {
      confirming = false;
    }
  }

  async function submit(over) {
    if (busy || confirming) return;
    const values = {};
    for (const r of rows) r.clear();
    for (const r of rows) {
      const v = r.check();
      if (v.error) { r.fail(v.error, v.at); return; }
      values[r.key] = v.value;
    }
    Object.assign(values, over);
    confirming = true;
    try {
      if (!await before(values)) return;
    } finally {
      confirming = false;
    }
    busy = true;
    const res = await hold(busyText, () => send(values));
    busy = false;
    if (res.ok) {
      sheet.close();
      if (res.say && res.host) showToast(res.say, { host: res.host });
      else if (res.say) showToastLater(res.say);
      else if (depth()) announce(res.spoken); // 底下是明细页：等不到浮层全关
      else whenIdle(() => announce(res.spoken));
      if (res.after) whenIdle(res.after);
      return;
    }
    if (res.reason === 'gone' && kind !== 'create' && kind !== 'join') { sheet.close(); return; }
    const text = REASON[res.reason] || REASON.error;
    const row = rows.find((r) => r.key === res.field);
    if (row) { row.fail(text); return; }
    sorry(failTitle, (text === REASON.net || text === REASON.error) && again || text);
  }

  const sheet = openSheet({
    title: TITLES[kind],
    content: h('div', { class: 'entry card-sheet pk-form' }, rows.map((r) => r.box)),
    leftAction: { label: '取消', onClick: () => sheet.requestDismiss() },
    rightAction: { label: BUTTONS[kind], bold: true, onClick: () => { submit(); } },
    onDismissRequest,
  });
  sheet.panel.classList.toggle('is-fit', fit);
  (rows[0].input || sheet.panel.querySelector('button')).focus({ preventScroll: true }); // 第一格是日期的不抢光标：会一打开就跳出日期选单
  return { submit, close: sheet.close };
}

const checkName = (max, noAt) => (raw) => {
  const value = cleanName(raw, max);
  if (value === null) return { error: cleanName(raw, Infinity) === null ? '名字还没填' : `名字最多 ${max} 个字` };
  return noAt && value.includes('@') ? { error: '名字不能有 @' } : { value };
};

const LIMIT_HINT = '大家加起来最多花多少';
const nameField = (value) => textField({ key: 'name', label: '名字', value, placeholder: '例如出去玩、家用', check: checkName(20) });
const limitField = (value) => textField({
  key: 'limit', label: '额度', prefix: 'RM', value, placeholder: '例如 1000', hint: LIMIT_HINT, attrs: { inputmode: 'decimal' },
  check: (raw) => {
    if (raw.trim() === '') return { error: '额度还没填' };
    const minor = parseAmount(raw);
    return minor === null ? { error: '额度格式不对' } : { value: minor };
  },
});
/** 颜色 6 选 1：圆里打勾、下面写名字。 */
function toneField(value) {
  const seg = optionSegmented({
    label: '颜色', value, cls: ['pk-tones', 'pk-tone-opt'], onChange: () => {},
    options: TONES.map((t) => ({ id: t.key, label: [h('span', { class: `pk-sw tone-${t.key}` }, icon('check')), t.name] })),
  });
  const part = formSection({ id: `pk-form-${++seq}`, label: '颜色', hint: '大家看到的都是这个颜色', parts: [seg.element], shake: seg.element, controls: [seg.element] });
  return { key: 'color', ...part, check: () => ({ value: seg.value() }), dirty: () => seg.value() !== value };
}
/** 「你在这里叫什么」：别人看得到，不能填邮箱；先填这个 Pocket（建、加入时是上一个）用的名字。 */
const meField = (pocket) => textField({
  key: 'me', label: '你在这里叫什么', placeholder: '例如小明', hint: '一起记的人看得到这个名字，和你放进这个 Pocket 的账',
  value: pocket?.members?.find((m) => m.me)?.name ?? '', check: checkName(12, true),
});

/** 刚拿到的分期已经是送出去的 want（{ mode, starts?, ends? }）了吗。额度另外看 limit_minor：它永远是现在这一期的。 */
function samePeriod(p, { mode, starts, ends }) {
  const is = ruleName(rulesOf(p));
  return mode === 'none' || mode === 'month' ? is === mode : is === starts && lastRule(p).ends === ends;
}

/** 建一个。refresh()＝重新拿清单、画面跟着变（清单页给的），回 { ok } 或 { ok: false, reason }；onReady(id)：清单里有了、面板也收完才叫。 */
export function openPocketCreate({ store, api, refresh, onReady, now = () => new Date() }) {
  const id = uuid(); // 打开时就决定编号：没收到回应再按一次，服务器认得是同一个，不会多建
  async function send({ name, color, limit, period, me }) {
    const r = await api.act('create', { id, name, color, limit, me, ...period });
    if (!r.ok && r.reason !== 'net') return r;
    const seen = (await refresh()).ok;
    const done = { ok: true, spoken: '建好了', after: () => onReady(id) };
    if (r.ok) return seen ? done : { ok: true, say: '建好了，连上网络就看得到' };
    // 没收到回应：刚拿到的清单里已经是这次的内容，就是建好了
    const p = seen && store.pocketById(id);
    return p?.name === name && toneOf(p) === color && p.limit_minor === limit && samePeriod(p, period) && p.members?.some((m) => m.name === me) ? done : r;
  }

  openForm({
    kind: 'create', busyText: '正在建立…', failTitle: '没建成', send,
    fields: [nameField(''), toneField('lemon'), limitField(''), periodField({ rules: [], keys: [], today: todayMY(now()) }), meField(store.pockets().pop())],
  });
}

/** 邀请码：大写、去掉空白和横线（同服务器的 pkCode）；贴上朋友传来的整段话也行，自己找最后一个「5 个字-5 个字」。 */
function readCode(raw) {
  const s = raw.toUpperCase();
  const tidy = s.replace(/[\s\p{Pd}]/gu, '');
  const found = [...s.matchAll(/(?:^|[^A-Z0-9])([A-Z0-9]{5})\p{Pd}([A-Z0-9]{5})(?![A-Z0-9])/gu)].pop();
  return found ? found[1] + found[2] : tidy;
}

/** 用邀请码加入。refresh、onReady 同上。 */
export function openPocketJoin({ store, api, refresh, onReady }) {
  async function send({ code, me }) {
    let r = await api.act('join', { code, me });
    // 没收到回应、清单却拿得到（网络是通的）：再问一次，进去了没有、是哪一个听服务器的（已经在里面会回 already）
    if (r.reason === 'net' && (await refresh()).ok) r = await api.act('join', { code, me });
    if (['bad', 'full', 'limited'].includes(r.reason)) return { ...r, field: 'code' };
    if (!r.ok && r.reason !== 'already') return r;
    await refresh();
    const id = r.ok ? r.data.id : r.id;
    const word = r.reason === 'already' ? '你已经在这个 Pocket 里了' : '加入了';
    if (store.pocketById(id)) return { ok: true, spoken: word, after: () => onReady(id) };
    return { ok: true, say: r.ok ? '加入了，连上网络就看得到' : word };
  }

  openForm({
    kind: 'join', busyText: '正在加入…', failTitle: '没加入', send,
    fields: [
      textField({
        key: 'code', label: '邀请码', value: '', placeholder: '10 个英文字母和数字', hint: '朋友传来的整段话也可以直接贴上',
        attrs: { autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false' },
        check: (raw) => { // 字对不对交给服务器说
          const value = readCode(raw);
          if (value === '') return { error: '邀请码还没填' };
          return value.length === 10 ? { value } : { error: '邀请码是 10 个字，再看一次' };
        },
      }),
      meField(store.pockets().pop()),
    ],
  });
}

// ---------- 从明细页打开的。act(动作, 内容, done(刚拿到的 pocket) → 已经是这样了吗)：做一件事，回 { ok } 或 { ok: false, reason } ----------
const CHANGED = { ok: true, spoken: '改好了' };
/** 没动过就不送（null）：另一台手机刚改的颜色、分期才不会被盖掉。 */
const ifDirty = (field) => ({ ...field, check: () => (field.dirty() ? field.check() : { value: null }) });

/**
 * Pocket 设置：名字、颜色、额度、多久重新算（只有建的人）。keys＝有账的期名（pocketKeys），today＝马来西亚今天；
 * syncFirst()＝先把没传的账传上去：服务器才知道现在这一期里面有没有账（有才留）。传不上去也照存，账不会错。
 */
export function openPocketEdit({ pocket, act, keys, today, syncFirst }) {
  const rules = rulesOf(pocket);
  const was = ruleName(rules);
  const limitRow = limitField(minorToDecimalString(pocket.limit_minor));
  const period = periodField({
    rules, keys, today, onMode: (m) => limitRow.setHint(m === 'month' && was === 'month' ? `${LIMIT_HINT}。改了从这个月起算，之前的不变` : LIMIT_HINT),
  });
  openForm({
    kind: 'edit', busyText: '正在储存…', failTitle: '没改成',
    fields: [nameField(pocket.name), ifDirty(toneField(toneOf(pocket))), limitRow, ifDirty(period)],
    before: ({ period: want }) => want?.mode !== 'none' || confirmRed('改成不重新算？', '以前每一期会合在一起算，之后就分不回来了。账都还在。', '改成不重新算'),
    send: async ({ name, color, limit, period: want }) => {
      if (want) await syncFirst();
      const r = await act('edit', { pocket: pocket.id, name, limit, ...(color && { color }), ...(want && { ...want, was }) },
        (p) => p.name === name && p.limit_minor === limit && (!color || toneOf(p) === color) && (!want || samePeriod(p, want)));
      return r.ok ? CHANGED : { ...r, field: r.reason === 'overlap' ? 'period' : undefined };
    },
  });
}

/** 开始新的一期（最后一期是自定义、已经结束，建的人才有）。 */
export function openPocketNext({ pocket, act, today }) {
  const last = lastRule(pocket);
  openForm({
    kind: 'next', busyText: '正在开始…', failTitle: '没开始成功', again: '等一下再按一次。',
    fields: [nextField(last, today), limitField(minorToDecimalString(pocket.limit_minor))],
    send: async ({ limit, period }) => {
      const r = await act('edit', { pocket: pocket.id, name: pocket.name, limit, ...period, was: last.starts }, (p) => p.limit_minor === limit && samePeriod(p, period));
      return r.ok ? { ok: true, spoken: '开始了新的一期' } : { ...r, field: r.reason === 'overlap' ? 'period' : undefined };
    },
  });
}

/** 改我在这里的名字。 */
export function openPocketRename({ pocket, act }) {
  openForm({
    kind: 'me', busyText: '正在储存…', failTitle: '没改成', fields: [meField(pocket)],
    send: async ({ me }) => {
      const r = await act('rename', { pocket: pocket.id, me }, (p) => p.members.some((m) => m.me && m.name === me));
      return r.ok ? CHANGED : r;
    },
  });
}

/** 邀请朋友：码、哪天到期、一按就复制或分享的整段话、作废。 */
export function openPocketInvite({ pocket, invite, act }) {
  const text = pocketShareText(pocket.name, invite.code, invite.expires_at);
  const say = h('p', { class: 'pk-say' }, text);
  const hint = h('p', { class: 'invite-result-hint' }, expiryTimeLabel(invite.expires_at));
  const { copyBtn, shareBtn, stop } = sendButtons({
    copy: () => copyText(text), send: () => shareOut(text), bigText: say, hint, copyFail: '复制不了，请长按下面那段话手动复制',
  });

  async function drop() {
    if (!await confirmRed('作废这个邀请码？', '还没加入的朋友不能再用它，已经加入的不受影响。', '作废')) return;
    const r = await perform('正在作废…', '没作废', () => act('revoke', { pocket: pocket.id }, (p) => !p.invite));
    if (r.ok) announce('邀请码作废了');
    if (r.ok || r.reason === 'gone') sheet.close();
  }

  const sheet = openSheet({
    title: '邀请朋友',
    content: h('div', { class: 'entry invite-result pk-invite-sheet' },
      bigCode(invite.code).big, hint, h('div', { class: 'invite-actions' }, copyBtn, shareBtn), say,
      h('button', { type: 'button', class: 'entry-delete', on: { click: () => { drop(); } } }, '作废这个码')),
    rightAction: { label: '完成', bold: true, onClick: () => sheet.close() },
    onClosed: stop,
  });
  copyBtn.focus({ preventScroll: true });
}

/** 成员：谁在里面、谁是建的人；建的人可以移出别人。kickSay(编号)＝确认那句后面要加的（分摊还没结清）。 */
export function openPocketMembers({ store, id, act, kickSay }) {
  const list = h('ul', { class: 'inset-group pk-members', role: 'list' });

  function paint() {
    const p = store.pocketById(id);
    if (!p) return;
    const me = p.members.find((m) => m.me);
    list.replaceChildren(...pocketMembers(p).map((m) => h('li', { class: 'inset-row pk-member' },
      avatar(m, me), h('span', { class: 'pk-member-n' }, m.name, m.me && '（我）'),
      m.owner ? h('span', { class: 'use-tag' }, '建的人')
        : p.owner && h('button', { type: 'button', class: 'use-remove', 'aria-label': `移出 ${m.name}`, on: { click: () => { kick(m); } } }, '移出'))));
  }

  async function kick(m) {
    if (!await confirmRed(`移出「${m.name}」？`, `之前放进来的账会留着，现在的邀请码会作废。${kickSay(m.no)}`, '移出')) return;
    const r = await perform('正在移出…', '没移出', () => act('remove', { pocket: id, no: m.no }, (p) => p.members.some((x) => x.no === m.no && x.left)));
    if (r.reason === 'gone') { sheet.close(); return; }
    if (!r.ok) return;
    announce(`移出了 ${m.name}`);
    paint();
    if (!sheet.panel.contains(document.activeElement)) focusDone();
  }

  paint();
  const sheet = openSheet({
    title: '成员',
    content: h('div', { class: 'entry' }, list),
    rightAction: { label: '完成', bold: true, onClick: () => sheet.close() },
  });
  const focusDone = () => sheet.panel.querySelector('button').focus({ preventScroll: true }); // 第一颗就是「完成」
  focusDone();
}
