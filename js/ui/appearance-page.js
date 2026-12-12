// 第 6 件 Task 3：外观子页面（设计 §4.4，字照附录 A 逐字）。从设置页最上面「外观」那列推入；标题「外观」、返回「设置」。
// - 缩图：上面两张小手机（浅色、深色），按缩图＝选那个。现在画面实际用的那张（shownTheme，不是设定）有一圈框（is-shown）。
//   缩图对读屏隐藏（aria-hidden、tabindex -1），手指照样按得到；读屏只用下面三列，免得同时听到两套「深色」。
// - 列：一组 role="radiogroup"（名字「外观」）、三列 role="radio"；选中的打勾、tabindex 0，其他 -1。
//   上下键（左右键也算，radio 惯例）在组里移动并选取，头尾相接。不用 components.js 的 change(（tests/tg-chrome-wiring.test.js:72 锁 2 个）。
// - 按了马上生效、马上存，没有「储存」键：交给 onPick(pref)。只传 pref、不传按的位置（切换动效固定从右上角出发，Task 9 自己算）。
// - 打开期间监听 jizhang:theme-changed 与手机深浅色（prefers-color-scheme）的 change：每次都重读设定与画面、整组重画（幂等；
//   Telegram 里颜色有变时会连收两次，不数次数）。关页时解除。
// 骨架照 info-page：nav-page 推入、返回键、Esc／返回手势关、焦点留在页内、关掉后焦点回到打开它的那一列（那一列不在了就叫 restoreFocus）。
// 顶栏先照现有写法（Task 7 统一换 pageBar）。import 时不碰 document／window（只在函数里用）。
import { h } from './dom.js';
import { icon } from './icons.js';
import { pushLayer } from './nav.js';
import { trapFocus } from './dialogs.js';
import { readAppearance, setAppearance, shownTheme, appearanceLabel } from '../appearance.js';

export const APPEARANCE_PAGE_TEXT = Object.freeze({
  title: '外观',
  back: '设置',
  group: '外观',
  thumbs: Object.freeze({ light: '浅色', dark: '深色' }),
  footer: Object.freeze({
    pwa: '「跟随手机」：手机换深浅色，记账也跟着换。选浅色或深色，就一直用这个。',
    telegram: '「跟随 Telegram」：Telegram 换深浅色，记账也跟着换。选浅色或深色，就一直用这个。',
  }),
});

const PREFS = ['system', 'light', 'dark'];
const THEMES = ['light', 'dark'];
const STEP = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
const attempt = (fn) => { try { fn(); } catch { /* 这个环境不支援：不监听 */ } };

let seq = 0;

// 小手机缩图：画的是「浅色」或「深色」那种画面，颜色固定、不跟主题（样式在 app.css 外观页段）
const mini = (theme) => h('span', { class: `appearance-mini is-${theme}` },
  h('span', { class: 'appearance-mini-card' }),
  h('span', { class: 'appearance-mini-row' }),
  h('span', { class: 'appearance-mini-row' }),
  h('span', { class: 'appearance-mini-nav' }));

/**
 * 推入外观页。platform：'pwa' | 'telegram'（读写各自的键；第一列「跟随手机」／「跟随 Telegram」）。
 * onPick(pref)：按缩图、按列、用方向键选时叫，pref 是 'system' | 'light' | 'dark'。
 * restoreFocus()：关页时打开它的那一列已经不在画面上，改由它放焦点。回 { close }。
 */
export function openAppearancePage({ platform, onPick = (pref) => setAppearance(platform, pref), restoreFocus } = {}) {
  const T = APPEARANCE_PAGE_TEXT;
  const win = globalThis.window;
  const opener = document.activeElement;
  const uid = `appearance-${++seq}`;

  const backBtn = h('button', { type: 'button', class: 'nav-back', on: { click: () => close() } },
    h('span', { class: 'nav-back-chevron', 'aria-hidden': 'true' }, icon('chevron-left', 22)),
    h('span', null, T.back));
  const bar = h('header', { class: 'nav-page-bar' },
    backBtn,
    h('h2', { class: 'nav-page-title', id: `${uid}-title` }, T.title),
    h('span', { 'aria-hidden': 'true' }));

  const thumbs = THEMES.map((theme) => h('button', {
    type: 'button', class: 'appearance-thumb', 'aria-hidden': 'true', tabindex: '-1', on: { click: () => onPick(theme) },
  },
  h('span', { class: 'appearance-frame' }, mini(theme)),
  h('span', { class: 'appearance-thumb-label' }, T.thumbs[theme])));

  const checks = PREFS.map(() => h('span', { class: 'appearance-check', 'aria-hidden': 'true' }));
  const rows = PREFS.map((pref, i) => h('button', {
    type: 'button', class: 'inset-row appearance-option', role: 'radio', on: { click: () => onPick(pref) },
  },
  h('span', { class: 'inset-row-label' }, appearanceLabel(pref, platform)),
  checks[i]));
  // 读屏到了这一组会念下面那句小字（审核 Minor 7）
  const group = h('div', {
    class: 'inset-group', role: 'radiogroup', 'aria-label': T.group, 'aria-describedby': `${uid}-note`,
  }, rows);
  group.addEventListener('keydown', (e) => {
    const step = STEP[e.key];
    const at = rows.indexOf(e.target);
    if (!step || at === -1) return;
    e.preventDefault();
    const next = (at + step + rows.length) % rows.length;
    rows[next].focus();
    onPick(PREFS[next]);
  });

  const body = h('div', { class: 'nav-page-body' },
    h('div', { class: 'appearance-thumbs' }, thumbs),
    h('section', { class: 'settings-section' },
      group,
      h('p', { class: 'settings-footer', id: `${uid}-note` }, platform === 'telegram' ? T.footer.telegram : T.footer.pwa)));
  const el = h('div', {
    class: 'nav-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title`,
  }, bar, body);
  trapFocus(el, el);

  // 重画：设定 → 打勾；画面实际的深浅 → 圈框。只读现况、不记前一次，收到几次都一样
  function render() {
    const pref = readAppearance(platform);
    const shown = shownTheme();
    thumbs.forEach((b, i) => b.classList.toggle('is-shown', THEMES[i] === shown));
    rows.forEach((r, i) => {
      const on = PREFS[i] === pref;
      r.setAttribute('aria-checked', String(on));
      r.setAttribute('tabindex', on ? '0' : '-1');
      checks[i].replaceChildren(...(on ? [icon('check', 20)] : []));
    });
  }
  const onThemeChange = () => render();
  let mql = null;
  attempt(() => win.addEventListener('jizhang:theme-changed', onThemeChange));
  attempt(() => {
    const q = win.matchMedia('(prefers-color-scheme: dark)');
    q.addEventListener('change', onThemeChange);
    mql = q;
  });
  const unlisten = () => {
    attempt(() => win.removeEventListener('jizhang:theme-changed', onThemeChange));
    if (mql) attempt(() => mql.removeEventListener('change', onThemeChange));
    mql = null;
  };

  let closed = false;
  const handle = pushLayer({
    element: el,
    onClose: () => {
      closed = true;
      unlisten();
      el.classList.remove('is-visible');
      const remove = () => el.remove();
      el.addEventListener('transitionend', (e) => { if (e.target === el) remove(); });
      setTimeout(remove, 450); // 后备
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
      else if (restoreFocus) restoreFocus();
    },
  });
  function close() { handle.close(); }

  render();
  document.body.append(el);
  backBtn.focus({ preventScroll: true });
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) el.classList.add('is-visible'); }));
  return { close };
}
