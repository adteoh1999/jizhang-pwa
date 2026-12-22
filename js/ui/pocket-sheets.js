// Pocket 的面板：建一个、用邀请码加入、改名字和额度、改自己的名字、邀请、成员；还有清单和明细共用的小东西。
// 外观、错误的写法照卡片面板 card-sheet.js，邀请照生成邀请码的结果（invites-page.js）。
// 有输入框的必须在使用者的点击里「同步」呼叫：第一格的 focus() 在任何 await 之前，iOS 才会弹出键盘。
// 日志不记名字、额度、邀请码。
import { h } from './dom.js';
import { openSheet } from './sheet.js';
import { actionSheet, messageDialog, busyOverlay } from './dialogs.js';
import { confirmDiscard } from './components.js';
import { announce } from './announce.js';
import { bigCode, copyText, sendButtons, shareOut } from './invites-page.js';
import { depth, whenIdle } from './nav.js';
import { showToastLater } from './toast.js';
import { haptic } from '../tg-chrome.js';
import { formatDay, toLocalDateString } from '../dates.js';
import { expiryTimeLabel, pocketShareText } from '../invite-format.js';
import { minorToDecimalString, parseAmount } from '../money.js';
import { cleanName, memberColor, pocketMembers } from '../pocket.js';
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
  unsent: '还有账没上传，连上网络再试',
  stuck: '有账传不上去，再按一次「退出」会写清楚有几笔',
});

// 面板标题、右上角的字（tests/sheet-bar-cap.test.js 照着量宽度，改字要重量）
const TITLES = { create: '建一个 Pocket', join: '加入 Pocket', edit: '改名字、额度', me: '改我的名字' };
const BUTTONS = { create: '建立', join: '加入', edit: '储存', me: '储存' };

/** 拿资料没成功的原因：要他重新登录、重新整理的照实说，其他都是「连不上」。 */
export const failText = (reason) => (reason === 'relogin' || reason === 'switched' ? REASON[reason] : REASON.net);

/** 头像：第一个字＋颜色（is-me、is-0…is-6）。 */
export const avatar = (m, me) => h('span', { class: `pk-av is-${memberColor(m, me)}`, 'aria-hidden': 'true' }, m.me ? '我' : [...m.name][0]);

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

const sorry = (title, reason) => messageDialog({ title, message: REASON[reason] || REASON.error })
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
  if (!r.ok) haptic('error');
  if (!r.ok && r.reason !== 'gone') sorry(failTitle, r.reason);
  return r;
}

/** 先问一次（红字那颗），按了才回 true。 */
export const confirmRed = async (title, message, label) => (
  await actionSheet({ title, message, actions: [{ label, style: 'destructive' }, { label: '取消', style: 'cancel' }] })) === label;

let seq = 0;

/**
 * 共用的小表单。kind：标题和按钮的字（TITLES、BUTTONS）。fields：
 * [{ key, label, value, placeholder, hint, prefix（写在格子里最前面）, attrs, check(打的字) → { value } 或 { error } }]。
 * send(values) → { ok: true, spoken（读屏念）或 say（提示条）[, after（面板收完才叫）] }；{ ok: false, reason[, field] }：
 * 有 field 就写在那一格下面，没有就跳对话框；改的时候 gone 只关面板（明细页会说）。
 */
function openForm({ kind, busyText, failTitle, fields, send }) {
  const uid = `pk-form-${++seq}`;
  let busy = false;
  let confirming = false;

  const rows = fields.map((f, i) => {
    const id = `${uid}-${i}`;
    const hint = f.hint ? h('p', { class: 'settings-footer', id: `${id}-hint` }, f.hint) : null;
    const prefix = f.prefix && h('label', { class: 'entry-amount-prefix', id: `${id}-prefix`, for: id, 'aria-hidden': 'true' }, f.prefix);
    const input = h('input', {
      class: 'entry-input entry-note', id, type: 'text', autocomplete: 'off', enterkeyhint: 'done',
      placeholder: f.placeholder, 'aria-labelledby': `${id}-label${prefix ? ` ${id}-prefix` : ''}`, 'aria-describedby': hint && `${id}-hint`, ...f.attrs,
    });
    input.value = f.value;
    const card = h('div', { class: 'entry-card' }, h('div', { class: 'entry-row' }, prefix, input));
    const err = h('p', { class: 'field-error', id: `${id}-err`, role: 'alert', hidden: true });
    const box = h('div', { class: 'entry-section' }, h('h3', { class: 'entry-section-label', id: `${id}-label` }, f.label), card, hint, err);
    const describe = (...ids) => {
      const list = [hint && `${id}-hint`, ...ids].filter(Boolean).join(' ');
      if (list) input.setAttribute('aria-describedby', list);
      else input.removeAttribute('aria-describedby');
    };
    const clear = () => {
      err.hidden = true;
      err.textContent = '';
      box.classList.remove('has-error');
      input.removeAttribute('aria-invalid');
      describe();
    };
    const fail = (text) => {
      err.textContent = text;
      err.hidden = false; // role=alert：读屏会念
      box.classList.add('has-error');
      input.setAttribute('aria-invalid', 'true');
      describe(`${id}-err`);
      card.classList.remove('is-shaking');
      void card.offsetWidth; // 重新触发动画（减少动态效果时 CSS 不做）
      card.classList.add('is-shaking');
      setTimeout(() => card.classList.remove('is-shaking'), 500);
      input.focus({ preventScroll: false });
      haptic('error');
    };
    input.addEventListener('input', clear);
    // Enter 只收键盘，不送出；输入法组字中不管
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229 || e.key !== 'Enter') return;
      e.preventDefault();
      input.blur();
    });
    return { ...f, box, input, clear, fail };
  });

  async function onDismissRequest(close) {
    if (busy || confirming) return;
    if (rows.every((r) => r.input.value === r.value)) { close(); return; }
    confirming = true;
    try {
      if (await confirmDiscard()) close();
    } finally {
      confirming = false;
    }
  }

  async function submit() {
    if (busy || confirming) return;
    const values = {};
    for (const r of rows) r.clear();
    for (const r of rows) {
      const v = r.check(r.input.value);
      if (v.error) { r.fail(v.error); return; }
      values[r.key] = v.value;
    }
    busy = true;
    const res = await hold(busyText, () => send(values));
    busy = false;
    if (res.ok) {
      haptic('success');
      sheet.close();
      if (res.say) showToastLater(res.say);
      else if (depth()) announce(res.spoken); // 底下是明细页：等不到浮层全关
      else whenIdle(() => announce(res.spoken));
      if (res.after) whenIdle(res.after);
      return;
    }
    if (res.reason === 'gone' && (kind === 'edit' || kind === 'me')) { sheet.close(); return; }
    const text = REASON[res.reason] || REASON.error;
    const row = rows.find((r) => r.key === res.field);
    if (row) { row.fail(text); return; }
    haptic('error');
    sorry(failTitle, res.reason);
  }

  const sheet = openSheet({
    title: TITLES[kind],
    content: h('div', { class: 'entry card-sheet pk-form' }, rows.map((r) => r.box)),
    leftAction: { label: '取消', onClick: () => sheet.requestDismiss() },
    rightAction: { label: BUTTONS[kind], bold: true, onClick: () => { submit(); } },
    onDismissRequest,
  });
  rows[0].input.focus({ preventScroll: true });
}

const checkName = (max, noAt) => (raw) => {
  const value = cleanName(raw, max);
  if (value === null) return { error: cleanName(raw, Infinity) === null ? '名字还没填' : `名字最多 ${max} 个字` };
  return noAt && value.includes('@') ? { error: '名字不能有 @' } : { value };
};

const nameField = (value) => ({ key: 'name', label: '名字', value, placeholder: '例如 出去玩、家用', check: checkName(20) });
const limitField = (value) => ({
  key: 'limit', label: '额度', prefix: 'RM', value, placeholder: '例如 1000', hint: '大家加起来最多花多少', attrs: { inputmode: 'decimal' },
  check: (raw) => {
    if (raw.trim() === '') return { error: '额度还没填' };
    const minor = parseAmount(raw);
    return minor === null ? { error: '额度格式不对' } : { value: minor };
  },
});
/** 「你在这里叫什么」：别人看得到，不能填邮箱；先填这个 Pocket（建、加入时是上一个）用的名字。 */
const meField = (pocket) => ({
  key: 'me', label: '你在这里叫什么', placeholder: '例如 小明', hint: '一起记的人看得到这个名字，和你放进这个 Pocket 的账',
  value: pocket?.members?.find((m) => m.me)?.name ?? '', check: checkName(12, true),
});

/** 建一个。refresh()＝重新拿清单、画面跟着变（清单页给的），回 { ok } 或 { ok: false, reason }；onReady(id)：清单里有了、面板也收完才叫。 */
export function openPocketCreate({ store, api, refresh, onReady }) {
  const id = uuid(); // 打开时就决定编号：没收到回应再按一次，服务器认得是同一个，不会多建
  async function send({ name, limit, me }) {
    const r = await api.act('create', { id, name, limit, me });
    if (!r.ok && r.reason !== 'net') return r;
    const seen = (await refresh()).ok;
    const done = { ok: true, spoken: '建好了', after: () => onReady(id) };
    if (r.ok) return seen ? done : { ok: true, say: '建好了，连上网络就看得到' };
    // 没收到回应：刚拿到的清单里已经是这次的内容，就是建好了
    const p = seen && store.pocketById(id);
    return p?.name === name && p.limit_minor === limit && p.members?.some((m) => m.name === me) ? done : r;
  }

  openForm({
    kind: 'create', busyText: '正在建立…', failTitle: '没建成', send, fields: [nameField(''), limitField(''), meField(store.pockets().pop())],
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
      {
        key: 'code', label: '邀请码', value: '', placeholder: '10 个英文字母和数字', hint: '朋友传来的整段话也可以直接贴上',
        attrs: { autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false' },
        check: (raw) => { // 字对不对交给服务器说
          const value = readCode(raw);
          if (value === '') return { error: '邀请码还没填' };
          return value.length === 10 ? { value } : { error: '邀请码是 10 个字，再看一次' };
        },
      },
      meField(store.pockets().pop()),
    ],
  });
}

// ---------- 从明细页打开的。act(动作, 内容, done(刚拿到的 pocket) → 已经是这样了吗)：做一件事，回 { ok } 或 { ok: false, reason } ----------
const CHANGED = { ok: true, spoken: '改好了' };

/** 改名字、额度（只有建的人）。 */
export function openPocketEdit({ pocket, act }) {
  openForm({
    kind: 'edit', busyText: '正在储存…', failTitle: '没改成', fields: [nameField(pocket.name), limitField(minorToDecimalString(pocket.limit_minor))],
    send: async ({ name, limit }) => {
      const r = await act('edit', { pocket: pocket.id, name, limit }, (p) => p.name === name && p.limit_minor === limit);
      return r.ok ? CHANGED : r;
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
    if (r.ok) { haptic('success'); announce('邀请码作废了'); }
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

/** 成员：谁在里面、谁是建的人；建的人可以移出别人。 */
export function openPocketMembers({ store, id, act }) {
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
    if (!await confirmRed(`移出「${m.name}」？`, '之前放进来的账会留着，现在的邀请码会作废。', '移出')) return;
    const r = await perform('正在移出…', '没移出', () => act('remove', { pocket: id, no: m.no }, (p) => p.members.some((x) => x.no === m.no && x.left)));
    if (r.reason === 'gone') { sheet.close(); return; }
    if (!r.ok) return;
    haptic('success');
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
