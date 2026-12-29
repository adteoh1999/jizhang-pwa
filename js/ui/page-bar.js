// 第 6 件 Task 7：子页面顶栏（设计 §4.6）。各子页面共用：.nav-page-bar 三格——返回键、标题、占位（或 end 给的按钮）。
// 三格让标题置中（app.css 的 grid 三栏 minmax(max-content, 1fr) auto 1fr）。
// import 时不碰 document／window（只在函数里用）。
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * 子页面顶栏。backLabel：返回键的字（例如「设置」）；onBack()：按返回键时叫；
 * title：标题（字或元素；可以不给，之后再填）；titleId：标题的 id（页面的 aria-labelledby 指向它）；
 * end：右边那格放的元素（没给＝占位）。回 { bar, backBtn, titleEl }。
 */
export function pageBar({ backLabel, onBack, title, titleId, end } = {}) {
  const backBtn = h('button', { type: 'button', class: 'nav-back', on: { click: () => onBack() } },
    h('span', { class: 'nav-back-chevron', 'aria-hidden': 'true' }, icon('chevron-left', 22)),
    h('span', null, backLabel));
  const titleEl = h('h2', { class: 'nav-page-title', id: titleId }, title);
  const bar = h('header', { class: 'nav-page-bar' },
    backBtn,
    titleEl,
    end || h('span', { 'aria-hidden': 'true' }));
  return { bar, backBtn, titleEl };
}

/** 打开子页面时放焦点：放返回键。 */
export const focusPageStart = ({ backBtn }) => backBtn.focus({ preventScroll: true });
