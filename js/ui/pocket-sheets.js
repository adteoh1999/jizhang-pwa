// Pocket 的两个面板：建一个、用邀请码加入（第 4a 段）。外观、错误的写法照卡片面板 card-sheet.js。
// 必须在使用者的点击里「同步」呼叫：第一格的 focus() 在任何 await 之前，iOS 才会弹出键盘。
// 日志不记名字、额度、邀请码。
import { h } from './dom.js';
import { openSheet } from './sheet.js';
import { messageDialog, busyOverlay } from './dialogs.js';
import { confirmDiscard } from './components.js';
import { announce } from './announce.js';
import { whenIdle } from './nav.js';
import { showToastLater } from './toast.js';
import { haptic } from '../tg-chrome.js';
import { parseAmount } from '../money.js';
import { cleanName } from '../pocket.js';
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
});

let seq = 0;

/**
 * 共用的小表单。join：加入还是建一个（标题列的字要写死在 openSheet 里，tests/sheet-bar-cap.test.js 照着量宽度）。fields：
 * [{ key, label, value, placeholder, hint, prefix（写在格子里最前面）, attrs, check(打的字) → { value } 或 { error } }]。
 * send(values) → { ok: true } 就关面板、叫 done()；{ ok: false, reason[, field] }：有 field 就写在那一格下面，没有就跳对话框。
 */
function openForm({ join, busyText, failTitle, fields, send }) {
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
    const stop = busyOverlay(busyText);
    let res;
    try {
      res = await send(values);
    } catch (e) {
      console.error(`[pocket] 没做完：${e?.name || 'Error'}`);
      res = { ok: false, reason: 'error' };
    } finally {
      stop();
      busy = false;
    }
    if (res.ok) {
      haptic('success');
      sheet.close();
      if (res.say) showToastLater(res.say);
      else whenIdle(() => announce(res.spoken));
      return;
    }
    const text = REASON[res.reason] || REASON.error;
    const row = rows.find((r) => r.key === res.field);
    if (row) { row.fail(text); return; }
    haptic('error');
    messageDialog({ title: failTitle, message: text }).catch((e) => console.error(`[pocket] 对话框没开出来：${e?.name || 'Error'}`));
  }

  const sheet = openSheet({
    title: join ? '加入 Pocket' : '建一个 Pocket',
    content: h('div', { class: 'entry card-sheet pk-form' }, rows.map((r) => r.box)),
    leftAction: { label: '取消', onClick: () => sheet.requestDismiss() },
    rightAction: { label: join ? '加入' : '建立', bold: true, onClick: () => { submit(); } },
    onDismissRequest,
  });
  rows[0].input.focus({ preventScroll: true });
}

const checkName = (max, noAt) => (raw) => {
  const value = cleanName(raw, max);
  if (value === null) return { error: cleanName(raw, Infinity) === null ? '名字还没填' : `名字最多 ${max} 个字` };
  return noAt && value.includes('@') ? { error: '名字不能有 @' } : { value };
};

/** 「你在这里叫什么」：别人看得到，不能填邮箱；先填上一个 Pocket 用的名字。 */
const meField = (store) => {
  const last = store.pockets().pop();
  return {
    key: 'me', label: '你在这里叫什么', placeholder: '例如 小明', hint: '一起记的人看得到这个名字，和你放进这个 Pocket 的账',
    value: last?.members?.find((m) => m.me)?.name ?? '', check: checkName(12, true),
  };
};

/** 建一个。refresh()＝重新拿清单、画面跟着变（清单页给的），回 { ok } 或 { ok: false, reason }。 */
export function openPocketCreate({ store, api, refresh }) {
  const id = uuid(); // 打开时就决定编号：没收到回应再按一次，服务器认得是同一个，不会多建
  async function send({ name, limit, me }) {
    const r = await api.act('create', { id, name, limit, me });
    if (!r.ok && r.reason !== 'net') return r;
    const seen = (await refresh()).ok;
    const done = { ok: true, spoken: '建好了' };
    if (r.ok) return seen ? done : { ok: true, say: '建好了，连上网络就看得到' };
    // 没收到回应：刚拿到的清单里已经是这次的内容，就是建好了
    const p = seen && store.pocketById(id);
    return p?.name === name && p.limit_minor === limit && p.members?.some((m) => m.name === me) ? done : r;
  }

  openForm({
    join: false, busyText: '正在建立…', failTitle: '没建成', send,
    fields: [
      { key: 'name', label: '名字', value: '', placeholder: '例如 出去玩、家用', check: checkName(20) },
      {
        key: 'limit', label: '额度', prefix: 'RM', value: '', placeholder: '例如 1000', hint: '大家加起来最多花多少', attrs: { inputmode: 'decimal' },
        check: (raw) => {
          if (raw.trim() === '') return { error: '额度还没填' };
          const value = parseAmount(raw);
          return value === null ? { error: '额度格式不对' } : { value };
        },
      },
      meField(store),
    ],
  });
}

/** 用邀请码加入。 */
export function openPocketJoin({ store, api, refresh }) {
  async function send({ code, me }) {
    const r = await api.act('join', { code, me });
    if (r.ok || r.reason === 'already' || r.reason === 'net') await refresh(); // 没收到回应也看一次：可能其实进去了
    if (r.ok) return { ok: true, spoken: '加入了' };
    if (r.reason === 'already') return { ok: true, say: '你已经在这个 Pocket 里了' };
    return ['bad', 'full', 'limited'].includes(r.reason) ? { ...r, field: 'code' } : r;
  }

  openForm({
    join: true, busyText: '正在加入…', failTitle: '没加入', send,
    fields: [
      {
        key: 'code', label: '邀请码', value: '', placeholder: '10 个英文字母和数字',
        attrs: { autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false' },
        check: (raw) => { // 整理法同服务器的 pkCode；字对不对交给服务器说
          const value = raw.toUpperCase().replace(/[\s\p{Pd}]/gu, '');
          if (value === '') return { error: '邀请码还没填' };
          return value.length === 10 ? { value } : { error: '邀请码是 10 个字，再看一次' };
        },
      },
      meField(store),
    ],
  });
}
