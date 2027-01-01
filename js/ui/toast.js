// 底部提示：一次只显示一个（新的取代旧的），位于 Tab Bar 上方。
// duration: Infinity → 一直显示，直到按下动作或被取代。
import { h } from './dom.js';
import { depth, onDepthChange, whenIdle, isIdle } from './nav.js';
import { formatRM } from '../money.js';

// 删掉一笔后的提示字（改版 C ㉑；原句照 C 预览「删掉了 午餐 RM 18.50」）：首页左滑、编辑面板删除共用。
// 名＝备注（去头尾空白）→ 分类名 → 「未分类」（同首页账单列）；超过 12 个字（Array.from 数，emoji 算 1 个）截成前 12 个字＋「…」，
// 截出来的尾巴是空白就先去掉（「abc …」→「abc…」；第一批 6a）。
// 金额永远完整，收入也不加「+」。读屏念的就是这句（提示条是 role="status"）。
// hidden（第一批 Task 6e）：眼睛关着 → 金额换成「RM ••••」（截名字规则不变）；由呼叫端在出提示条那一刻看眼睛决定。
const DELETED_NAME_MAX = 12;
// 眼睛关着时的金额：跟首页 `RM ${MASK}`、卡包的 HIDDEN_AMOUNT 同值。toast.js 是底层档，不 import home.js、cards-view.js，
// 自己放一份（tests/delete-toast.test.js 比对它等于首页的 `RM ${MASK}`）
export const HIDDEN_AMOUNT = 'RM ••••';
const toastName = (tx, cat) => {
  const note = typeof tx.note === 'string' ? tx.note.trim() : '';
  const chars = Array.from(note || (cat ? cat.name : '未分类'));
  return chars.length > DELETED_NAME_MAX ? `${chars.slice(0, DELETED_NAME_MAX).join('').trimEnd()}…` : chars.join('');
};
/** 提示条里的「名字 金额」；mid：夹在中间的字（「zus 记好了 RM 6.90」）。 */
export function toastTxText(tx, cat, hidden = false, mid = '') {
  return `${toastName(tx, cat)} ${mid && `${mid} `}${hidden ? HIDDEN_AMOUNT : formatRM(tx.amount_minor, { sign: 'none' })}`;
}
export function deletedToastText(tx, cat, hidden = false) { return `删掉了 ${toastTxText(tx, cat, hidden)}`; }

let current = null; // { el, timer }
const idleQueue = [];

/** 等到没有 toast 时呼叫一次 fn（现在就空闲则立刻呼叫）。被别的 toast 取代时不算「空闲」，只在 toast 自然结束 / 被按下 / close() 后才轮到。 */
export function whenToastIdle(fn) {
  if (!current) fn(); else idleQueue.push(fn);
}

// 非同步（微任务）逐个放行；每次放行前重新确认没有 toast，有就留在队列里继续等。
function flushIdle() {
  queueMicrotask(() => {
    while (idleQueue.length && !current) idleQueue.shift()();
  });
}

// 有浮层时 toast 被遮罩盖住，也不可操作；放在整页里面的（host）跟着那一页走
const covered = (t) => depth() > 0 && !t.host?.contains(t.el);
onDepthChange(() => { if (current) current.el.inert = covered(current); });

/** replaced=true：正被新 toast 取代，不通知等待者。 */
function dismiss(t, replaced = false) {
  if (!t || t.gone) return;
  t.gone = true;
  clearTimeout(t.timer);
  if (current === t) {
    current = null;
    document.body.classList.remove('has-toast');
    if (!replaced) flushIdle();
  }
  t.el.classList.remove('is-visible');
  const remove = () => t.el.remove();
  t.el.addEventListener('transitionend', remove, { once: true });
  setTimeout(remove, 400); // 后备：reduced motion 或没有 transition
}

/** host（选填）：放进这个整页里（Pocket 明细），盖不住、按得到；没给＝直接放在 body。 */
export function showToast(message, { actionLabel, onAction, duration = 4000, host = null } = {}) {
  dismiss(current, true);
  const t = { gone: false, acted: false, timer: 0, el: null, host };
  const action = actionLabel
    ? h('button', {
      type: 'button', class: 'toast-action pressable',
      on: {
        click: () => {
          // 只算第一下：按下去就收起，但收起动画期间还点得到（卡包「撤销」的凭证只能用一次，第二下会跳假的「撤销失败」）。
          // 用专门的旗标、不看 gone：到期淡出中、被新的取代正在退场时，第一下照旧有效
          if (t.acted) return;
          t.acted = true;
          dismiss(t);
          if (onAction) onAction();
        },
      },
    }, actionLabel)
    : null;
  // 没有按钮时加 is-text-only：右内距照左边（基础右内距 6 是留给按钮的；Task 20-4 ⑫）
  t.el = h('div', { class: action ? 'toast' : 'toast is-text-only', role: 'status', 'aria-live': 'polite' },
    h('span', { class: 'toast-message' }, message), action);
  (host || document.body).append(t.el);
  t.el.inert = covered(t);
  current = t;
  document.body.classList.add('has-toast');
  // 下一帧加 class 才有进场动画
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!t.gone) t.el.classList.add('is-visible'); }));
  if (Number.isFinite(duration)) t.timer = setTimeout(() => dismiss(t), duration);
  return { close: () => dismiss(t) };
}

/**
 * 晚到的结果（第二批 Task 14 修正 1，主控裁定 I-1）：例如关页后才做完的提示（卡包到期提醒页）。
 * 不马上叫 showToast（会取代别处刚出的「撤销」提示条）：① 等浮层都关、退场播完（nav.js whenIdle）② 再等现在没有提示条
 * （whenToastIdle，同 app.js「有新版本」）③ 轮到时再看一次：又有浮层（或退场还在播）就从 ① 重新排。
 * 多句依序出（前一句收起才出下一句）。opts 照传给 showToast；opts.skipIf()：轮到要出那一刻才问，回 true 就丢掉这句。
 */
export function showToastLater(message, { skipIf, ...opts } = {}) {
  whenIdle(() => whenToastIdle(() => {
    if (!isIdle()) {
      showToastLater(message, { skipIf, ...opts });
      return;
    }
    if (skipIf && skipIf()) return;
    showToast(message, opts);
  }));
}
