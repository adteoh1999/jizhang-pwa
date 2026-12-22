// 第 6 件 Task 7：子页面顶栏（设计 §4.6）。各子页面共用：.nav-page-bar 三格——返回键、标题、占位（或 end 给的按钮）。
// Telegram 里（Telegram 的返回键真的能用：tg-chrome 装上了、版本 6.1 以上）不画 App 自己的返回键：第一格换成空的占位，
// 还是三格，标题照样置中（app.css 的 grid 三栏 minmax(max-content, 1fr) auto 1fr）。返回靠 Telegram 的「返回」（tg-chrome 关最上面一层）。
// 旧版 Telegram（返回键不能用）照样有 App 的返回，不会卡在子页面出不去。主屏幕 App、一般浏览器完全照旧。
// import 时不碰 document／window（只在函数里用）。
import { h } from './dom.js';
import { icon } from './icons.js';
import { tgBackAvailable } from '../tg-chrome.js';

/**
 * 子页面顶栏。backLabel：返回键的字（例如「设置」）；onBack()：按返回键时叫；
 * title：标题（字或元素；可以不给，之后再填）；titleId：标题的 id（页面的 aria-labelledby 指向它）；
 * end：右边那格放的元素（没给＝占位）；hideBack：不画返回键（预设看 Telegram 的返回键能不能用）。回 { bar, backBtn（不画时 null）, titleEl }。
 */
export function pageBar({ backLabel, onBack, title, titleId, end, hideBack = tgBackAvailable() } = {}) {
  const backBtn = hideBack ? null : h('button', { type: 'button', class: 'nav-back', on: { click: () => onBack() } },
    h('span', { class: 'nav-back-chevron', 'aria-hidden': 'true' }, icon('chevron-left', 22)),
    h('span', null, backLabel));
  const titleEl = h('h2', { class: 'nav-page-title', id: titleId }, title);
  const bar = h('header', { class: 'nav-page-bar' },
    backBtn || h('span', { 'aria-hidden': 'true' }), // 没有返回键：左上那格留空，标题照样在中间
    titleEl,
    end || h('span', { 'aria-hidden': 'true' }));
  return { bar, backBtn, titleEl };
}

/**
 * 打开子页面时放焦点：有返回键就放返回键（主屏幕 App 照旧）；没有（Telegram）就放标题，读屏从标题开始念。
 * 标题本来不能聚焦：给 tabindex -1（程式放得进去；Tab 不会停在这里，trapFocus 也不算它）。
 */
export function focusPageStart({ backBtn, titleEl }) {
  if (backBtn) {
    backBtn.focus({ preventScroll: true });
    return;
  }
  titleEl.setAttribute('tabindex', '-1');
  titleEl.focus({ preventScroll: true });
}
