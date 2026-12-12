// 第 6 件 Task 6：Telegram bot 子页面（设计 §4.5、附录 A）。从个人页管理区「Telegram bot」那列推入；标题「Telegram bot」、返回「个人」。
// - 三列（设定／检查／暂停 Telegram bot）由设置页现有的 adminRowEl 产生，这里照传进来的顺序原样放进一组 inset-group，不自己排、不加别的东西。
//   按了做的事、忙碌时的样子都在设置页（createTgAdminActions 不改）；这一页只负责画。
// - onClosed()：任何途径关页（返回键、Esc、Telegram 返回、close()）后叫一次，在焦点还原之后（同 openCategoryEditor）：
//   设置页在这里清掉三列的登记（tgAdminRows），再开时重新产生、重新登记。
// 骨架照 appearance-page：nav-page 推入、返回键、Esc／返回手势关、焦点留在页内、关掉后焦点回到打开它的那一列
// （那一列不在了、或所在的区被藏起来〔服务器说不是管理的人〕，就叫 restoreFocus；同 invites-page 的判断）。
// 顶栏先照现有写法（Task 7 统一换 pageBar）。import 时不碰 document／window（只在函数里用）。
import { h } from './dom.js';
import { icon } from './icons.js';
import { pushLayer } from './nav.js';
import { trapFocus } from './dialogs.js';

export const TG_BOT_PAGE_TEXT = Object.freeze({
  title: 'Telegram bot',
  back: '个人',
});

let seq = 0;

/**
 * 推入 Telegram bot 页。rows：要放进去的列（原样、照顺序）。
 * restoreFocus()：关页时打开它的那一列已经不在画面上，改由它放焦点。onClosed()：任何途径关页后叫一次。回 { close }。
 */
export function openTgBotPage({ rows = [], restoreFocus, onClosed } = {}) {
  const T = TG_BOT_PAGE_TEXT;
  const opener = document.activeElement;
  const uid = `tgbot-${++seq}`;

  const backBtn = h('button', { type: 'button', class: 'nav-back', on: { click: () => close() } },
    h('span', { class: 'nav-back-chevron', 'aria-hidden': 'true' }, icon('chevron-left', 22)),
    h('span', null, T.back));
  const bar = h('header', { class: 'nav-page-bar' },
    backBtn,
    h('h2', { class: 'nav-page-title', id: `${uid}-title` }, T.title),
    h('span', { 'aria-hidden': 'true' }));

  const body = h('div', { class: 'nav-page-body' },
    h('section', { class: 'settings-section' },
      h('div', { class: 'inset-group' }, rows)));
  const el = h('div', {
    class: 'nav-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title`,
  }, bar, body);
  trapFocus(el, el);

  let closed = false;
  const handle = pushLayer({
    element: el,
    onClose: () => {
      closed = true;
      el.classList.remove('is-visible');
      const remove = () => el.remove();
      el.addEventListener('transitionend', (e) => { if (e.target === el) remove(); });
      setTimeout(remove, 450); // 后备
      // 那一列可能已被藏起来（管理区藏起来）：focus 没作用，改用 restoreFocus
      const shown = opener && typeof opener.focus === 'function' && opener.isConnected && !opener.closest('[hidden]');
      if (shown) opener.focus({ preventScroll: true });
      else if (restoreFocus) restoreFocus();
      if (onClosed) onClosed();
    },
  });
  function close() { handle.close(); }

  document.body.append(el);
  backBtn.focus({ preventScroll: true });
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) el.classList.add('is-visible'); }));
  return { close };
}
