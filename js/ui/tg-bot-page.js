// 第 6 件 Task 6：Telegram bot 子页面（设计 §4.5、附录 A）。从个人页管理区「Telegram bot」那列推入；标题「Telegram bot」、返回「个人」。
// - 三列（设定／检查／暂停）由设置页现有的 adminRowEl 产生，这里照传进来的顺序原样放进一组 inset-group，不自己排、不加别的东西。
//   按了做的事、忙碌时的样子都在设置页（createTgAdminActions 不改）；这一页只负责画。
// - onClosed()：任何途径关页（返回键、Esc、Telegram 返回、close()）后叫一次，在焦点还原之后（同 openCategoryEditor）：
//   设置页在这里清掉三列的登记（tgAdminRows），再开时重新产生、重新登记。
// 骨架照 appearance-page：nav-page 推入、返回键、Esc／返回手势关、焦点留在页内、关掉后焦点回到打开它的那一列
// （那一列不在了、或所在的区被藏起来〔服务器说不是管理的人〕，就叫 restoreFocus；同 invites-page 的判断）。
// 顶栏用共用的 pageBar（Task 7）：Telegram 里没有 App 的返回键，焦点放标题。import 时不碰 document／window（只在函数里用）。
// - 第二批 Task 10：回 say(text)／clear()——三列那组下面一行状态字（p.settings-footer.tg-bot-msg，同提醒页的做法）＋读屏念。
//   提示条（toast）被子页面盖住（app.css .toast z-index 80 < .nav-page 100；toast.js 有浮层就 inert），所以设置页
//   不叫提示条（第二批 Task 12，用户答复），这页开着时只叫 say。一次一句（新的盖旧的）；关页后 say 不写、不念。不放进 inset-group（那组只放传进来的三列）。
//   Task 9 修正 4：跟提醒页一致——主要文字色（app.css .nav-page-body .tg-bot-msg）、出来时捲到看得到。
import { h } from './dom.js';
import { pushLayer } from './nav.js';
import { trapFocus } from './dialogs.js';
import { announce } from './announce.js';
import { pageBar, focusPageStart } from './page-bar.js';

export const TG_BOT_PAGE_TEXT = Object.freeze({
  title: 'Telegram bot',
  back: '个人',
});

let seq = 0;

/**
 * 推入 Telegram bot 页。rows：要放进去的列（原样、照顺序）。
 * restoreFocus()：关页时打开它的那一列已经不在画面上，改由它放焦点。onClosed()：任何途径关页后叫一次。
 * 回 { close, say, clear }：say(text) 在三列那组下面写一行状态字＋读屏念（新的盖旧的；关页后不做事）；clear() 拿掉。
 */
export function openTgBotPage({ rows = [], restoreFocus, onClosed } = {}) {
  const T = TG_BOT_PAGE_TEXT;
  const opener = document.activeElement;
  const uid = `tgbot-${++seq}`;

  const top = pageBar({ backLabel: T.back, onBack: () => close(), title: T.title, titleId: `${uid}-title` });

  const section = h('section', { class: 'settings-section' },
    h('div', { class: 'inset-group' }, rows));
  const body = h('div', { class: 'nav-page-body' }, section);
  let msgEl = null; // 状态字（没有＝null）
  const el = h('div', {
    class: 'nav-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title`,
  }, top.bar, body);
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

  function clear() {
    if (msgEl) msgEl.remove();
    msgEl = null;
  }
  function say(text) {
    if (closed) return;
    clear();
    msgEl = h('p', { class: 'settings-footer tg-bot-msg' }, text);
    section.append(msgEl);
    // 捲到看得到（同提醒页 remind-page.js 的状态字；旧浏览器、测试的假 DOM 没有 scrollIntoView 就不捲）
    if (typeof msgEl.scrollIntoView === 'function') msgEl.scrollIntoView({ block: 'nearest' });
    announce(text);
  }

  document.body.append(el);
  focusPageStart(top);
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) el.classList.add('is-visible'); }));
  return { close, say, clear };
}
