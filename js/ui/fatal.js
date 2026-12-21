// 全屏阻挡画面（开库失败、Telegram 启动时的「需要网络」「无法确认 Telegram 身份」等）。
// 开场：错误画面要马上看得到 → renderFatal 先叫走开场；开场太久还没好 → renderHomeWait 先画首页的样子（用户 2026-12-21）。
import { h } from './dom.js';
import { announce } from './announce.js';
import { splashLeave, SPLASH_WAIT_TEXT } from '../splash.js';

let waitShell = null;   // renderHomeWait 画的外壳：还在画面上时，renderLoading 不把它退回载入画面

/** 标题、说明、一个按钮（没给 buttonLabel 就不放）。文字一律当文字（h() 用 text node）。焦点移到标题（整个画面被换掉时读屏从这里念）。 */
export function renderFatal(root, { title, message, buttonLabel, onClick }) {
  splashLeave(); // 开场还在：马上淡掉，不等播完（renderDbError 也经过这里）
  const t = h('h1', { class: 'fatal-title', tabindex: '-1' }, title);
  root.replaceChildren(h('div', { class: 'fatal', role: 'alert' },
    t,
    h('p', { class: 'fatal-message' }, message),
    buttonLabel ? h('button', { type: 'button', class: 'fatal-button pressable', on: { click: onClick } }, buttonLabel) : null));
  try { t.focus({ preventScroll: true }); } catch { /* 忽略 */ }
}

/** 开库失败的全屏画面。 */
export function renderDbError(root, err) {
  renderFatal(root, {
    title: '无法开启资料库',
    message: (err && err.message) || String(err || '未知错误'),
    buttonLabel: '重新整理',
    onClick: () => location.reload(),
  });
}

/** 「正在载入…」（Telegram 启动等服务器超过 1 秒时）。没有按钮。 */
export function renderLoading(root, text) {
  if (waitShell && root.children[0] === waitShell) return;
  root.replaceChildren(h('div', { class: 'fatal' }, h('p', { class: 'fatal-message' }, text)));
  try { announce(text); } catch { /* 读屏区还没准备好：不影响画面 */ }
}

/** 开场到上限、资料还没好：先进首页的样子（标题＋柠檬卡，位置同真的首页）。不写金额（会像真的 0）、不放按钮（还不能用）；好了由 mountShell 换掉。 */
export function renderHomeWait(root) {
  waitShell = h('div', { class: 'shell' },
    h('main', { class: 'screens' },
      h('section', { class: 'screen', 'data-screen': 'home' },
        h('h1', { class: 'large-title' }, '记账'),
        h('div', { class: 'screen-content' },
          h('div', { class: 'month-switch' }, h('span', { class: 'month-switch-btn' })),   // 空的月份列：只占高度
          h('div', { class: 'home-card-wrap' },
            h('div', { class: 'home-card' }, h('p', { class: 'home-card-label' }, SPLASH_WAIT_TEXT)))))));
  root.replaceChildren(waitShell);
  try { announce(SPLASH_WAIT_TEXT); } catch { /* 同上 */ }
}
