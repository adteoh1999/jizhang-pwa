// 底部 Tab Bar：mountTabBar(root, { tabs: [{id,label,icon}], onSelect(id) }) → { setSelected, setBadge, element }
import { h } from './dom.js';
import { tabIcon } from './icons.js';

/** 胶囊停靠的位置（0 起算）；未知 id 退回 0。 */
export function pillIndex(tabs, id) {
  const i = tabs.findIndex((t) => t.id === id);
  return i === -1 ? 0 : i;
}

export function mountTabBar(root, { tabs, onSelect, selected = tabs[0].id }) {
  const buttons = new Map();
  const bar = h('nav', { class: 'tabbar', role: 'tablist', 'aria-label': '主选单' },
    [h('span', { class: 'tabbar-pill', 'aria-hidden': 'true' }), ...tabs.map((t) => {
      const btn = h('button', {
        type: 'button', class: 'tabbar-item', role: 'tab', 'data-tab': t.id,
        id: `tab-${t.id}`, 'aria-controls': `screen-${t.id}`, 'aria-label': t.label,
        on: { click: () => onSelect(t.id) },
      }, tabIcon(t.icon), h('span', { class: 'tabbar-label', 'aria-hidden': 'true' }, t.label));
      buttons.set(t.id, btn);
      return btn;
    })]);

  bar.style.setProperty('--n', String(tabs.length));

  function setSelected(id) {
    bar.style.setProperty('--i', String(pillIndex(tabs, id)));
    for (const [tid, btn] of buttons) {
      const on = tid === id;
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    }
  }

  // 左右方向键在分页之间移动（tablist 惯例）
  bar.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.repeat) return; // 按住不放不要一直切（每次切都会重播淡入，画面会闪）
    const ids = tabs.map((t) => t.id);
    const cur = ids.indexOf(document.activeElement?.dataset?.tab);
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
  return { setSelected, setBadge, element: bar };
}
