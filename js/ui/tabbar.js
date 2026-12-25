// 底部导航（方向 C，设计 §4.1）：mountTabBar(root, { tabs: [{id,label,icon}], onSelect(id), selected, sideTab = 'me' })
// → { setSelected, setBadge, select（跟按那颗一样）, element }
// nav.tabbar 是透明的排版容器（role="tablist"）：子元素依序 span.tabbar-cap（胶囊底）、span.tabbar-pill（选中格的底色）、
// 每个分页一颗按钮（都是 nav 的直接子元素）。sideTab 那颗是胶囊旁边的圆钮（className 多 tabbar-side、只有图示没有字），排在最后。
// 换分页只设属性（按钮的 aria-selected、选中格后面那几格的 data-after、选圆钮时 nav 的 data-side-on、nav 的 --i）；
// 位移、过渡全写在 CSS（css/app.css「5. Tab Bar」），不量位置、不用 JS 动画。
// 只用 tests/tabbar-badge.test.js 假 DOM 有的方法（setAttribute、removeAttribute、className、style.setProperty、append、focus…）。
import { h } from './dom.js';
import { tabIcon } from './icons.js';

/** 胶囊停靠的位置（0 起算）；未知 id 退回 0。 */
export function pillIndex(tabs, id) {
  const i = tabs.findIndex((t) => t.id === id);
  return i === -1 ? 0 : i;
}

export function mountTabBar(root, { tabs, onSelect, selected = tabs[0].id, sideTab = 'me' }) {
  const capTabs = tabs.filter((t) => t.id !== sideTab);   // 胶囊里的格子（照 tabs 顺序）
  const order = [...capTabs, ...tabs.filter((t) => t.id === sideTab)];   // 画面上的顺序：胶囊四格，再来圆钮
  const buttons = new Map();
  const bar = h('nav', { class: 'tabbar', role: 'tablist', 'aria-label': '主选单' },
    h('span', { class: 'tabbar-cap', 'aria-hidden': 'true' }),
    h('span', { class: 'tabbar-pill', 'aria-hidden': 'true' }),
    order.map((t) => {
      const side = t.id === sideTab;
      const btn = h('button', {
        type: 'button', class: side ? 'tabbar-item tabbar-side' : 'tabbar-item', role: 'tab', 'data-tab': t.id,
        id: `tab-${t.id}`, 'aria-controls': `screen-${t.id}`, 'aria-label': t.label,
        on: { click: () => onSelect(t.id) },
      }, tabIcon(t.icon), side ? null : h('span', { class: 'tabbar-label', 'aria-hidden': 'true' }, t.label));
      // 胶囊里第几格：选圆钮时 CSS 用它把四格平均分
      if (!side) btn.style.setProperty('--k', String(capTabs.indexOf(t)));
      buttons.set(t.id, btn);
      return btn;
    }));

  function setSelected(id) {
    if (!buttons.has(id)) return;   // 不认识的 id：什么都不改（不然每颗按钮都会变成 tabIndex −1，Tab 键走不到导航）
    const inCap = capTabs.some((t) => t.id === id);
    const at = pillIndex(capTabs, id);
    // 底色胶囊停在选中格；选圆钮时 --i 不动：底色胶囊在原处淡出，不会滑出胶囊
    if (inCap) bar.style.setProperty('--i', String(at));
    if (id === sideTab) bar.setAttribute('data-side-on', '');   // 上面已挡掉不认识的 id：没有圆钮时这里不会成立
    else bar.removeAttribute('data-side-on');
    capTabs.forEach((t, k) => {
      const btn = buttons.get(t.id);
      if (inCap && k > at) btn.setAttribute('data-after', '');   // 选中格后面的格子往右让出字的位置
      else btn.removeAttribute('data-after');
    });
    for (const [tid, btn] of buttons) {
      const on = tid === id;
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    }
  }

  // 左右方向键在分页之间移动（tablist 惯例；照画面上的顺序，含圆钮，头尾循环）
  bar.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.repeat) return; // 按住不放不要一直切（每次切都会重播淡入，画面会闪）
    const ids = order.map((t) => t.id);
    const cur = ids.findIndex((id) => buttons.get(id) === document.activeElement);
    if (cur === -1) return;
    const next = ids[(cur + (e.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length];
    buttons.get(next).focus();
    onSelect(next);
  });

  // 小红点（设计 §6.4：卡包有快到期的卡）：count > 0 → 按钮里加 span.tabbar-badge（读屏不念它），按钮 aria-label 换成 label
  // （例如「卡包，2 张快到期」；没给 label 就维持分页名）；其他（0、负数、NaN、没给）→ 拿掉红点、aria-label 回分页名。
  // 红点一直用同一个元素（重复呼叫、张数变了都不重建）；不认识的 id 什么都不做。
  const badges = new Map();
  function setBadge(id, count, label) {
    const btn = buttons.get(id);
    if (!btn) return;
    const name = tabs.find((t) => t.id === id).label;
    const on = count > 0;
    const dot = badges.get(id);
    if (on && !dot) {
      const el = h('span', { class: 'tabbar-badge', 'aria-hidden': 'true' });
      badges.set(id, el);
      btn.append(el);
    } else if (!on && dot) {
      dot.remove();
      badges.delete(id);
    }
    btn.setAttribute('aria-label', on && label ? label : name);
  }

  setSelected(selected);
  root.append(bar);
  return { setSelected, setBadge, select: onSelect, element: bar };
}
