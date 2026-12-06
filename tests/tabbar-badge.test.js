// 导航岛小红点（A1 Task 11；设计 §6.4：卡包分页有小红点（快到期数 > 0），读屏念「卡包，2 张快到期」）。
// mountTabBar 回传的 setBadge(id, count, label) 用最小的假 DOM 测（照 spotlight.test.js 的做法：只假 dom.js 的 h()、
// icons.js 的 tabIcon 与 tabbar.js 用得到的）；CSS 读 css/app.css 原文。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css as cssNoComments, light } from './helpers/css-tokens.js';
import { mountTabBar } from '../js/ui/tabbar.js';

// ---------------- 假 DOM ----------------
class FakeNode {}
function fakeDom() {
  const made = [];
  const mk = (tag) => {
    const el = new FakeNode();
    let cls = '';
    Object.assign(el, {
      tagName: tag.toUpperCase(), attrs: {}, children: [], parent: null, listeners: [], tabIndex: 0,
      style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
      setAttribute(k, v) { el.attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null; },
      removeAttribute(k) { delete el.attrs[k]; },
      append(...cs) { for (const c of cs) { if (c instanceof FakeNode) c.parent = el; el.children.push(c); } },
      appendChild(c) { el.append(c); return c; },
      remove() { if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el); el.parent = null; },
      addEventListener(type, fn) { el.listeners.push({ type, fn }); },
      focus() {},
    });
    Object.defineProperty(el, 'className', { get: () => cls, set: (v) => { cls = String(v); } });
    made.push(el);
    return el;
  };
  return {
    document: { createElement: (tag) => mk(tag), createElementNS: (ns, tag) => mk(tag), activeElement: null },
    mk, made,
  };
}

const TABS = [
  { id: 'home', label: '首页', icon: 'tab-home' },
  { id: 'stats', label: '统计', icon: 'tab-stats' },
  { id: 'cards', label: '卡包', icon: 'tab-cards' },
  { id: 'settings', label: '设置', icon: 'tab-settings' },
];

/** 换上假 DOM、挂好导航岛跑 fn({ bar, btn, dom })；结束还原全域。 */
function withBar(fn) {
  const keys = ['document', 'Node'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  globalThis.document = dom.document;
  globalThis.Node = FakeNode;
  try {
    const root = dom.mk('div');
    const bar = mountTabBar(root, { tabs: TABS, onSelect: () => {}, selected: 'home' });
    const nav = root.children[0];
    const btn = (id) => nav.children.find((c) => c.attrs && c.attrs['data-tab'] === id);
    return fn({ bar, btn, dom });
  } finally {
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}
const badgesOf = (b) => b.children.filter((c) => c instanceof FakeNode && c.className === 'tabbar-badge');
// 按钮的样子（属性＋子元素清单），用来确认「没被动到」
const shape = (b) => JSON.stringify({ attrs: b.attrs, kids: b.children.map((c) => (c instanceof FakeNode ? `${c.tagName}.${c.className}` : String(c))) });

// ---------------- setBadge ----------------
test('setBadge：mountTabBar 回传 setBadge（setSelected、element 照旧）', () => {
  withBar(({ bar }) => {
    assert.equal(typeof bar.setBadge, 'function');
    assert.equal(typeof bar.setSelected, 'function');
    assert.ok(bar.element instanceof FakeNode);
  });
});

test('setBadge：count > 0 → 那个按钮里多一个空的 span.tabbar-badge（aria-hidden="true"）、aria-label 换成 label；别的按钮不动', () => {
  withBar(({ bar, btn }) => {
    const before = Object.fromEntries(TABS.map((t) => [t.id, shape(btn(t.id))]));
    assert.equal(btn('cards').attrs['aria-label'], '卡包');
    assert.equal(badgesOf(btn('cards')).length, 0, '一开始没有红点');
    bar.setBadge('cards', 2, '卡包，2 张快到期');
    const dots = badgesOf(btn('cards'));
    assert.equal(dots.length, 1);
    assert.equal(dots[0].tagName, 'SPAN');
    assert.equal(dots[0].attrs['aria-hidden'], 'true');
    assert.deepEqual(dots[0].children, [], '红点里面没有字（数字不画出来、读屏念 aria-label）');
    assert.equal(btn('cards').attrs['aria-label'], '卡包，2 张快到期');
    for (const t of TABS.filter((x) => x.id !== 'cards')) assert.equal(shape(btn(t.id)), before[t.id], t.id);
  });
});

test('setBadge：同样的值重复呼叫不重建红点（还是同一个元素、只有一个）；张数变了也只换 aria-label、红点照用同一个', () => {
  withBar(({ bar, btn, dom }) => {
    bar.setBadge('cards', 2, '卡包，2 张快到期');
    const dot = badgesOf(btn('cards'))[0];
    const madeBefore = dom.made.length;
    bar.setBadge('cards', 2, '卡包，2 张快到期');
    bar.setBadge('cards', 2, '卡包，2 张快到期');
    assert.deepEqual(badgesOf(btn('cards')), [dot]);
    bar.setBadge('cards', 3, '卡包，3 张快到期');
    assert.deepEqual(badgesOf(btn('cards')), [dot]);
    assert.equal(dom.made.length, madeBefore, '没有新建任何元素');
    assert.equal(btn('cards').attrs['aria-label'], '卡包，3 张快到期');
  });
});

test('setBadge：count 0 → 拿掉红点、aria-label 回分页名（不管传进来的 label 是什么）；再 > 0 又加回一个', () => {
  withBar(({ bar, btn }) => {
    const plain = shape(btn('cards'));
    bar.setBadge('cards', 1, '卡包，1 张快到期');
    bar.setBadge('cards', 0, '别的字');
    assert.equal(badgesOf(btn('cards')).length, 0);
    assert.equal(btn('cards').attrs['aria-label'], '卡包');
    assert.equal(shape(btn('cards')), plain, '跟没加过红点一模一样');
    bar.setBadge('cards', 0, '卡包');
    assert.equal(shape(btn('cards')), plain, '本来就没有红点时叫 0 也不出错');
    bar.setBadge('cards', 4, '卡包，4 张快到期');
    assert.equal(badgesOf(btn('cards')).length, 1);
    assert.equal(btn('cards').attrs['aria-label'], '卡包，4 张快到期');
  });
});

test('setBadge：count 不是正数（负数、NaN、没给）当成 0；count > 0 但没给 label（或空字串）→ aria-label 维持分页名，不写进「undefined」', () => {
  withBar(({ bar, btn }) => {
    const plain = shape(btn('cards'));
    for (const n of [-1, Number.NaN, undefined, null]) {
      bar.setBadge('cards', n, '卡包，9 张快到期');
      assert.equal(shape(btn('cards')), plain, String(n));
    }
    bar.setBadge('cards', 2);
    assert.equal(badgesOf(btn('cards')).length, 1);
    assert.equal(btn('cards').attrs['aria-label'], '卡包');
    bar.setBadge('cards', 2, '');
    assert.equal(btn('cards').attrs['aria-label'], '卡包');
  });
});

test('setBadge：不认识的 id（含 toString、__proto__）不丢错、什么都不动', () => {
  withBar(({ bar, btn }) => {
    const before = TABS.map((t) => shape(btn(t.id)));
    for (const id of ['nope', 'toString', '__proto__', '', undefined]) {
      assert.doesNotThrow(() => bar.setBadge(id, 3, '卡包，3 张快到期'), String(id));
    }
    assert.deepEqual(TABS.map((t) => shape(btn(t.id))), before);
  });
});

test('setBadge：别的分页也能用（首页加红点不影响卡包）；setSelected 之后红点照留', () => {
  withBar(({ bar, btn }) => {
    bar.setBadge('home', 1, '首页，有新东西');
    bar.setBadge('cards', 2, '卡包，2 张快到期');
    bar.setSelected('cards');
    assert.equal(badgesOf(btn('home')).length, 1);
    assert.equal(badgesOf(btn('cards')).length, 1);
    bar.setBadge('home', 0, '');
    assert.equal(badgesOf(btn('home')).length, 0);
    assert.equal(btn('home').attrs['aria-label'], '首页');
    assert.equal(badgesOf(btn('cards')).length, 1);
  });
});

// ---------------- CSS ----------------
// 原文（含注释）切出「5. Tab Bar」那一段，再去掉注释
const raw = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
function section5() {
  const a = raw.indexOf('/* ---------- 5. Tab Bar');
  const b = raw.indexOf('/* ---------- 6. ', a);
  assert.ok(a >= 0, '找不到 5. Tab Bar 段');
  assert.ok(b > a, '找不到 6. 段');
  assert.equal(raw.indexOf('/* ---------- 5. Tab Bar', a + 1), -1, '5. Tab Bar 段只有一个');
  return strip(raw.slice(a, b));
}
const rules = (src) => [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
const badgeRules = (src) => rules(src).filter((r) => /\.tabbar-badge\b/.test(r.sel));

test('CSS .tabbar-badge：写在「5. Tab Bar」段；8×8 圆点、var(--red)、绝对定位在图示右上（.tabbar-item 是 position: relative）', () => {
  const sec = section5();
  const mine = badgeRules(sec).filter((r) => r.sel === '.tabbar-badge');
  assert.equal(mine.length, 1, '5. Tab Bar 段里有一条 .tabbar-badge');
  const body = mine[0].body;
  assert.match(body, /(^|;)\s*position:\s*absolute;/);
  assert.match(body, /(^|;)\s*width:\s*8px;/);
  assert.match(body, /(^|;)\s*height:\s*8px;/);
  assert.match(body, /(^|;)\s*border-radius:\s*50%;/);
  assert.match(body, /(^|;)\s*background:\s*var\(--red\);/);
  assert.match(body, /(^|;)\s*top:\s*[\d.]+px;/, '有写离按钮上缘多少');
  assert.match(body, /(^|;)\s*left:\s*calc\(50% \+ [\d.]+px\);/, '从按钮中线往右（图示置中，中线右边就是图示右半）');
  const item = rules(sec).find((r) => r.sel === '.tabbar-item');
  assert.match(item.body, /position:\s*relative;/);
  // 整份 CSS（去注释）只有这一条 .tabbar-badge，没有散在别段
  assert.equal(badgeRules(cssNoComments).length, 1, '.tabbar-badge 只写一处');
});

test('CSS .tabbar-badge：没有 transition、animation、will-change、backdrop-filter；用到的 var() 都是既有 token', () => {
  const all = badgeRules(cssNoComments);
  assert.ok(all.length >= 1);
  for (const r of all) {
    for (const bad of ['transition', 'animation', 'will-change', 'backdrop-filter']) {
      // 连 transition-duration、animation-name、-webkit-backdrop-filter 这类长写法一起挡
      assert.ok(!new RegExp(`${bad}[\\w-]*\\s*:`).test(r.body), `${r.sel} 不能有 ${bad}`);
    }
    const vars = [...r.body.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]);
    for (const v of vars) assert.ok(v in light, `${v} 不是既有 token`);
  }
});
