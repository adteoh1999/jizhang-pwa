// 第 6 件 Task 4：方向 C 导航＋第 5 个分页「个人」（设计 §4.1；样图 docs/nav-theme/3-方向C.png、tools/mock.css:39-51）。
// 结构：nav.tabbar 是透明的排版容器（role="tablist"），子元素依序 span.tabbar-cap（胶囊底）、span.tabbar-pill（选中底色）、5 颗按钮；
// sideTab（预设 'me'）那颗是胶囊旁边的圆钮。换分页只设属性，位移、过渡全写在 CSS。
// mountTabBar 用跟 tabbar-badge.test.js:10-37 同一套最小假 DOM（只多一件事：focus() 会把自己记成 document.activeElement，
// 用来测方向键）；假 DOM 没有 classList、dataset、querySelector、getBoundingClientRect、animate，实作用到就会丢错。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, blockAfter, namesAndValues } from './helpers/css-tokens.js';
import { mountTabBar } from '../js/ui/tabbar.js';
import { TAB_ICON_DATA } from '../js/ui/icons.js';

// ---------------- 假 DOM（同 tabbar-badge.test.js） ----------------
class FakeNode {}
function fakeDom() {
  const made = [];
  const document = { activeElement: null };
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
      focus() { document.activeElement = el; },
    });
    Object.defineProperty(el, 'className', { get: () => cls, set: (v) => { cls = String(v); } });
    made.push(el);
    return el;
  };
  Object.assign(document, { createElement: (tag) => mk(tag), createElementNS: (ns, tag) => mk(tag) });
  return { document, mk, made };
}

// 照 app.js 的 TABS（第 5 格「个人」）
const TABS = [
  { id: 'home', label: '首页', icon: 'tab-home' },
  { id: 'stats', label: '统计', icon: 'tab-stats' },
  { id: 'cards', label: '卡包', icon: 'tab-cards' },
  { id: 'settings', label: '设置', icon: 'tab-settings' },
  { id: 'me', label: '个人', icon: 'tab-me' },
];
const CAP = ['home', 'stats', 'cards', 'settings'];

/** 换上假 DOM、挂好导航跑 fn({ bar, nav, btn, dom, picked })；结束还原全域。tabs 预设照 app.js 的 5 格。 */
function withBar(fn, { selected = 'home', tabs = TABS } = {}) {
  const keys = ['document', 'Node'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  globalThis.document = dom.document;
  globalThis.Node = FakeNode;
  try {
    const root = dom.mk('div');
    const picked = [];
    const bar = mountTabBar(root, { tabs, onSelect: (id) => picked.push(id), selected });
    assert.equal(root.children.length, 1, 'root 里只挂一个 nav');
    const nav = root.children[0];
    const btn = (id) => nav.children.find((c) => c.attrs && c.attrs['data-tab'] === id);
    return fn({ bar, nav, btn, dom, picked });
  } finally {
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}
const has = (el, attr) => Object.prototype.hasOwnProperty.call(el.attrs, attr);
const afterIds = (btn) => TABS.map((t) => t.id).filter((id) => has(btn(id), 'data-after'));

// ---------------- 结构 ----------------
test("方向 C：5 个按钮都是 nav 的直接子元素，'me' 那颗 className 含 tabbar-side", () => {
  withBar(({ nav, btn }) => {
    assert.equal(nav.tagName, 'NAV');
    assert.equal(nav.className, 'tabbar');
    assert.equal(nav.attrs.role, 'tablist');
    const kids = nav.children.map((c) => `${c.tagName}.${c.className}`);
    assert.deepEqual(kids, [
      'SPAN.tabbar-cap', 'SPAN.tabbar-pill',
      'BUTTON.tabbar-item', 'BUTTON.tabbar-item', 'BUTTON.tabbar-item', 'BUTTON.tabbar-item', 'BUTTON.tabbar-item tabbar-side',
    ]);
    assert.equal(nav.children[0].attrs['aria-hidden'], 'true', '胶囊底读屏不念');
    assert.equal(nav.children[1].attrs['aria-hidden'], 'true', '底色胶囊读屏不念');
    assert.deepEqual(nav.children.slice(2).map((b) => b.attrs['data-tab']), TABS.map((t) => t.id), '按钮顺序照 tabs，圆钮在最后');
    for (const t of TABS) {
      const b = btn(t.id);
      assert.equal(b.attrs.role, 'tab', t.id);
      assert.equal(b.attrs['aria-label'], t.label, `${t.id} 有 aria-label（没选中的格没有字，读屏靠这个）`);
      assert.equal(b.attrs.id, `tab-${t.id}`);
      assert.equal(b.attrs['aria-controls'], `screen-${t.id}`);
    }
    assert.equal(btn('me').attrs['aria-label'], '个人');
    assert.ok(btn('me').className.split(' ').includes('tabbar-side'));
    for (const id of CAP) assert.ok(!btn(id).className.includes('tabbar-side'), id);
  });
});

test('方向 C：圆钮「个人」只有图示（子元素只有 svg、没有 .tabbar-label）；胶囊四格照旧是图示＋字（字 aria-hidden）', () => {
  withBar(({ btn }) => {
    assert.deepEqual(btn('me').children.map((c) => `${c.tagName}.${c.className}`), ['SVG.']);
    for (const id of CAP) {
      const kids = btn(id).children;
      assert.equal(kids.length, 2, id);
      assert.equal(kids[0].tagName, 'SVG', id);
      assert.equal(kids[1].className, 'tabbar-label', id);
      assert.equal(kids[1].attrs['aria-hidden'], 'true', id);
      assert.deepEqual(kids[1].children, [TABS.find((t) => t.id === id).label], id);
    }
  });
});

test('方向 C：胶囊四格依序有 --k（0–3，选「个人」时 CSS 用来平均分）；圆钮没有', () => {
  withBar(({ btn }) => {
    assert.deepEqual(CAP.map((id) => btn(id).style.props['--k']), ['0', '1', '2', '3']);
    assert.equal(btn('me').style.props['--k'], undefined);
  });
});

test('方向 C：没传 sideTab 就是 \'me\'；tabs 里没有那一格（4 格）时没有圆钮、也不出错', () => {
  withBar(({ bar, nav }) => {
    assert.equal(nav.children.length, 6);
    assert.ok(!nav.children.some((c) => c.className.includes('tabbar-side')));
    bar.setSelected('me');
    assert.ok(!has(nav, 'data-side-on'), '没有圆钮就不会标 data-side-on');
  }, { tabs: TABS.slice(0, 4) });
});

test('方向 C：setSelected 收到不认识的 id 什么都不改（不会把每颗按钮都变成 tabIndex −1、选中状态照旧）', () => {
  withBar(({ bar, nav, btn }) => {
    bar.setSelected('stats');
    const snap = () => JSON.stringify({
      nav: { attrs: nav.attrs, props: nav.style.props },
      btns: TABS.map((t) => ({ attrs: btn(t.id).attrs, tabIndex: btn(t.id).tabIndex })),
    });
    const before = snap();
    for (const id of ['nope', 'toString', '__proto__', '', undefined, null]) {
      assert.doesNotThrow(() => bar.setSelected(id), String(id));
      assert.equal(snap(), before, String(id));
    }
    assert.equal(btn('stats').tabIndex, 0, '选中那颗还能用 Tab 键走到');
  });
});

// ---------------- setSelected：只设属性 ----------------
test("方向 C：setSelected('me') → nav 有 data-side-on；setSelected('home') → 没有", () => {
  withBar(({ bar, nav, btn }) => {
    assert.ok(!has(nav, 'data-side-on'), '一开始在首页');
    bar.setSelected('cards');
    assert.equal(nav.style.props['--i'], '2');
    bar.setSelected('me');
    assert.ok(has(nav, 'data-side-on'));
    assert.equal(btn('me').attrs['aria-selected'], 'true');
    for (const id of CAP) assert.equal(btn(id).attrs['aria-selected'], 'false', id);
    assert.deepEqual(afterIds(btn), [], '选圆钮时胶囊里没有「选中格后面的格子」');
    assert.equal(nav.style.props['--i'], '2', '选圆钮时 --i 不动（底色胶囊在原处淡出，不滑出胶囊）');
    assert.equal(btn('me').tabIndex, 0);
    for (const id of CAP) assert.equal(btn(id).tabIndex, -1, id);
    bar.setSelected('home');
    assert.ok(!has(nav, 'data-side-on'));
    assert.equal(nav.style.props['--i'], '0');
    assert.equal(btn('me').attrs['aria-selected'], 'false');
  });
});

test("方向 C：setSelected('stats') → cards、settings 有 data-after，home 没有", () => {
  withBar(({ bar, nav, btn }) => {
    assert.deepEqual(afterIds(btn), ['stats', 'cards', 'settings'], '一开始在首页：后面三格都让位');
    bar.setSelected('stats');
    assert.deepEqual(afterIds(btn), ['cards', 'settings']);
    assert.ok(!has(btn('home'), 'data-after'));
    assert.ok(!has(btn('stats'), 'data-after'), '选中格自己不让位');
    assert.ok(!has(btn('me'), 'data-after'), '圆钮不在胶囊里，不让位');
    assert.equal(nav.style.props['--i'], '1');
    assert.equal(btn('stats').attrs['aria-selected'], 'true');
    bar.setSelected('settings');
    assert.deepEqual(afterIds(btn), []);
    assert.equal(nav.style.props['--i'], '3');
  });
});

test('方向 C：连续 setSelected 三次不丢错（假 DOM 没有 getBoundingClientRect／animate）', () => {
  withBar(({ bar, nav, btn }) => {
    assert.doesNotThrow(() => {
      bar.setSelected('cards');
      bar.setSelected('me');
      bar.setSelected('stats');
    });
    assert.equal(btn('stats').attrs['aria-selected'], 'true');
    assert.ok(!has(nav, 'data-side-on'));
    assert.deepEqual(afterIds(btn), ['cards', 'settings']);
  });
});

// ---------------- 方向键 ----------------
const keydown = (nav, key, repeat = false) => {
  const hits = nav.listeners.filter((l) => l.type === 'keydown');
  assert.equal(hits.length, 1, 'nav 上有一个 keydown');
  hits[0].fn({ key, repeat });
};

test('方向 C：右键从「设置」到「个人」、再右键回「首页」', () => {
  withBar(({ nav, btn, dom, picked }) => {
    dom.document.activeElement = btn('settings');
    keydown(nav, 'ArrowRight');
    assert.deepEqual(picked, ['me']);
    assert.equal(dom.document.activeElement, btn('me'), '焦点移到圆钮');
    keydown(nav, 'ArrowRight');
    assert.deepEqual(picked, ['me', 'home']);
    assert.equal(dom.document.activeElement, btn('home'));
    keydown(nav, 'ArrowLeft');
    assert.deepEqual(picked, ['me', 'home', 'me'], '左键从首页绕回个人');
    keydown(nav, 'ArrowRight', true);
    assert.deepEqual(picked, ['me', 'home', 'me'], '按住不放（repeat）照旧不切');
    dom.document.activeElement = null;
    keydown(nav, 'ArrowRight');
    assert.equal(picked.length, 3, '焦点不在按钮上不动');
  });
});

// ---------------- 小红点 ----------------
test('方向 C：setBadge(\'cards\', 2, …) 照旧（红点在卡包按钮里）', () => {
  withBar(({ bar, btn }) => {
    bar.setBadge('cards', 2, '卡包，2 张快到期');
    const dots = btn('cards').children.filter((c) => c.className === 'tabbar-badge');
    assert.equal(dots.length, 1);
    assert.equal(dots[0].attrs['aria-hidden'], 'true');
    assert.equal(btn('cards').attrs['aria-label'], '卡包，2 张快到期');
    for (const id of ['home', 'stats', 'settings', 'me']) {
      assert.ok(!btn(id).children.some((c) => c.className === 'tabbar-badge'), id);
    }
    bar.setSelected('me');
    assert.equal(btn('cards').children.filter((c) => c.className === 'tabbar-badge').length, 1, '换到个人红点照留');
    bar.setBadge('cards', 0);
    assert.equal(btn('cards').attrs['aria-label'], '卡包');
  });
});

// ---------------- 人形图示、app.js 接线 ----------------
test('方向 C：tab-me 人形图示照 mock.js 的 personIcon（线条两条；实心两条只填色、不描边）', () => {
  const d = TAB_ICON_DATA['tab-me'];
  assert.ok(d, 'tab-me');
  assert.deepEqual([...d.line], ['M8.3 8.2a3.7 3.7 0 1 0 7.4 0a3.7 3.7 0 1 0 -7.4 0Z', 'M4.7 20.2c.6-3.9 3.7-6.3 7.3-6.3s6.7 2.4 7.3 6.3']);
  assert.deepEqual([...d.solid], []);
  assert.deepEqual([...d.solidFlat], ['M7.8 8.2a4.2 4.2 0 1 0 8.4 0a4.2 4.2 0 1 0 -8.4 0Z', 'M4 20.6c.5-4.3 3.9-7.2 8-7.2s7.5 2.9 8 7.2Z']);
  for (const v of [d, d.line, d.solid, d.solidFlat]) assert.ok(Object.isFrozen(v));
});

const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const app = noComments(readFileSync(new URL('../js/app.js', import.meta.url), 'utf8'));
function between(src, a, b) {
  const i = src.indexOf(a);
  assert.ok(i >= 0, `找不到 ${a}`);
  const j = src.indexOf(b, i + a.length);
  assert.ok(j > i, `找不到 ${b}`);
  return src.slice(i, j);
}

test('方向 C：app.js TABS 第 5 格是「个人」；onSelect 选「个人」时叫 settings.enter()', () => {
  const tabs = between(app, 'const TABS = [', '];');
  assert.ok(tabs.includes("{ id: 'me', label: '个人', icon: 'tab-me', title: '个人' }"));
  const sel = between(app, 'onSelect(id) {', '\n    },\n  });');
  assert.match(sel, /\n\s+if \(id === 'me'\) settings\.enter\(\);/);
  assert.match(sel, /\n\s+if \(id === 'settings'\) settings\.enter\(\);/, '设置那行照旧');
});

// ---------------- CSS ----------------
const allRules = (src) => [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
const declsOf = (body) => Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim().replace(/\s+/g, ' ')]));
// 顶层（不在 @media 里）的规则：选择器整串等于 sel 的刚好一条，回传它的宣告
function topLevelRules(src) {
  const out = [];
  let depth = 0;
  let from = 0;
  let open = -1;
  for (let k = 0; k < src.length; k++) {
    const ch = src[k];
    if (ch === '{') {
      if (depth++ === 0) open = k;
    } else if (ch === '}') {
      if (--depth === 0) { out.push({ sel: src.slice(from, open).trim(), body: src.slice(open + 1, k) }); from = k + 1; }
    } else if (ch === ';' && depth === 0) from = k + 1;
  }
  return out.filter((r) => !r.sel.startsWith('@'));
}
const BASE = topLevelRules(css);
const one = (sel) => {
  const hits = BASE.filter((r) => r.sel === sel);
  assert.equal(hits.length, 1, `${sel} 基础规则刚好一条（现在 ${hits.length} 条）`);
  return declsOf(hits[0].body);
};
const NARROW = '@media (max-width: 359px) {';
// 第一块 359（首页结余那块，主控交代导航的 320 宽规则写进这块）
const narrow0 = () => {
  const at = css.indexOf(NARROW);
  assert.ok(at >= 0, '找不到 359 区块');
  return { at, body: blockAfter(css, NARROW, at) };
};
const BLUR = 'saturate(180%) blur(20px)';
// '44px'、'-9px' → 数字；不是 px 直接红（不会悄悄变成 NaN）
const px = (v) => {
  const m = /^(-?\d+(?:\.\d+)?)px$/.exec(String(v));
  assert.ok(m, `不是 px 值：${v}`);
  return Number(m[1]);
};
// 窄屏等比例（Task 5c，停点 1 主控裁定）：视窗 <301（整组 293 两边留不到 4px）时导航整组等比例缩，
// 写法一律 min(原值px, calc((100vw - 18px) * 原值 / 283))；回传原值，并检查两个参数的原值一样、比例是同一个（18／283 由下面 359 那条从 CSS 算出来核对）
const NARROW_LESS = 18;
const NARROW_DEN = 283;
const SCALED_RE = /^min\((\d+(?:\.\d+)?)px, calc\(\(100vw - (\d+)px\) \* (\d+(?:\.\d+)?) \/ (\d+)\)\)$/;
const scaled = (v) => {
  const m = SCALED_RE.exec(String(v));
  assert.ok(m, `不是窄屏等比例的写法：${v}`);
  assert.equal(m[1], m[3], `min() 两个参数的原值要一样：${v}`);
  assert.deepEqual([Number(m[2]), Number(m[4])], [NARROW_LESS, NARROW_DEN], `跟导航同一个比例 (100vw − ${NARROW_LESS}px) / ${NARROW_DEN}：${v}`);
  return Number(m[1]);
};
// 视窗 vw 时等比例写法算出来的值
const scaledAt = (v, vw) => { const a = scaled(v); return Math.min(a, ((vw - NARROW_LESS) * a) / NARROW_DEN); };
// 版面 token（例如 --tabbar-h）在顶层 :root 的值；档案里有两块 :root（颜色、版面），要刚好定义一次
const rootVar = (name) => {
  const vals = BASE.filter((r) => r.sel === ':root').map((r) => declsOf(r.body)[name]).filter((v) => v !== undefined);
  assert.equal(vals.length, 1, `${name} 在顶层 :root 刚好定义一次（现在 ${vals.length} 次）`);
  return vals[0];
};

test('方向 C CSS：.tabbar 是透明的排版容器（没有底、模糊、投影）；格宽固定 px：一般 52、选中 93，胶囊宽＝选中＋3 格＋左右 5', () => {
  const bar = one('.tabbar');
  for (const p of ['background', 'background-color', 'backdrop-filter', '-webkit-backdrop-filter', 'box-shadow']) assert.ok(!(p in bar), `.tabbar 不能有 ${p}`);
  assert.equal(bar['--tab-w'], '52px');
  assert.equal(bar['--tab-sel-w'], '93px');
  assert.equal(bar['--tab-side-gap'], '10px');
  assert.equal(bar['--tab-cap-w'], 'calc(var(--tab-sel-w) + 3 * var(--tab-w) + 10px)');
  assert.equal(bar.width, 'calc(var(--tab-cap-w) + var(--tab-side-gap) + var(--tabbar-h))');
  assert.equal(one('.tabbar-item').width, 'var(--tab-w)');
  assert.equal(one('.tabbar-pill').width, 'var(--tab-sel-w)');
  assert.equal(one('.tabbar-pill').transform, 'translateX(calc(var(--i, 0) * var(--tab-w)))');
});

test('方向 C CSS：.tabbar-cap 有 var(--tab-island) 底与毛玻璃（照原本导航岛的值）', () => {
  const cap = one('.tabbar-cap');
  assert.equal(cap.position, 'absolute');
  assert.equal(cap.width, 'var(--tab-cap-w)');
  assert.equal(cap.background, 'var(--tab-island)');
  assert.equal(cap['-webkit-backdrop-filter'], BLUR);
  assert.equal(cap['backdrop-filter'], BLUR);
  assert.equal(cap['box-shadow'], 'var(--tab-shadow)');
  assert.equal(cap['border-radius'], '31px');
});

test('方向 C CSS：.tabbar-side 圆形、直径 var(--tabbar-h)，有 var(--tab-island) 底与毛玻璃；选中时内圈出现 --tab-pill 底色', () => {
  const side = one('.tabbar-side');
  assert.equal(side.width, 'var(--tabbar-h)');
  assert.equal(side.height, 'var(--tabbar-h)');
  assert.equal(side['border-radius'], '50%');
  assert.equal(side.background, 'var(--tab-island)');
  assert.equal(side['-webkit-backdrop-filter'], BLUR);
  assert.equal(side['backdrop-filter'], BLUR);
  assert.equal(side['box-shadow'], 'var(--tab-shadow)');
  // 圆钮要排在 .tabbar-item 后面（同优先度，宽高、圆角才盖得过）
  assert.ok(css.indexOf('\n.tabbar-side {') > css.indexOf('\n.tabbar-item {'), '.tabbar-side 在 .tabbar-item 之后');
  const ring = one('.tabbar-side::before');
  assert.equal(ring.background, 'var(--tab-pill)');
  assert.equal(ring.opacity, '0');
  assert.equal(ring['z-index'], '-1', '画在按钮的底之上、图示之下（按钮是 z-index 1 的堆叠环境）');
  assert.equal(one('.tabbar-side[aria-selected="true"]::before').opacity, '1');
});

test('方向 C CSS：圆钮选中时的焦点框整圈落在深色内圈里面（不跨内圈边界、不碰图示），颜色 --tab-on', () => {
  const sel = '.tabbar-side[aria-selected="true"]:focus-visible';
  const d = one(sel);
  // 框宽来自全域 :focus-visible 的 outline（导航规则只改 offset、颜色）
  const w = /^(\d+(?:\.\d+)?)px solid /.exec(one(':focus-visible').outline);
  assert.ok(w, '全域 :focus-visible 的 outline 写法变了');
  const width = Number(w[1]);
  const offset = px(d['outline-offset']);
  const ringInset = px(one('.tabbar-side::before').inset);
  // offset 为负：框的外缘离圆钮边 −offset − 宽、内缘离圆钮边 −offset
  assert.ok(-offset - width >= ringInset + 1, `框外缘（离边 ${-offset - width}）要在内圈（离边 ${ringInset}）里面、至少空 1px`);
  const iconInset = (px(rootVar('--tabbar-h')) - 24) / 2;
  assert.ok(-offset <= iconInset - 4, `框内缘（离边 ${-offset}）离图示（离边 ${iconInset}）至少 4px`);
  // 颜色：这条有写就看它，没写就是选中格焦点框那条
  const selFocus = one('.tabbar-item[aria-selected="true"]:focus-visible');
  assert.equal(d['outline-color'] ?? selFocus['outline-color'], 'var(--tab-on)');
  // 同优先度（都是 0,3,0），要排在选中格焦点框那条后面才盖得过 offset
  assert.ok(css.indexOf(`\n${sel} {`) > css.indexOf('\n.tabbar-item[aria-selected="true"]:focus-visible {'), '排在 .tabbar-item[aria-selected="true"]:focus-visible 后面');
});

test('方向 C CSS：[data-after] 的规则只用 transform（往右让出 选中宽 − 一般宽）；.tabbar-item 的过渡含 transform', () => {
  const after = allRules(css).filter((r) => r.sel.includes('[data-after]'));
  assert.ok(after.length >= 1, '有 [data-after] 的规则');
  for (const r of after) assert.deepEqual(Object.keys(declsOf(r.body)), ['transform'], r.sel);
  assert.equal(one('.tabbar-item[data-after]').transform, 'translateX(calc(var(--tab-sel-w) - var(--tab-w)))');
  assert.match(one('.tabbar-item').transition, /(^|, )transform 0\.25s var\(--spring\)(,|$)/, '跟底色胶囊同一个时长与回弹');
});

test('方向 C CSS：选「个人」时底色胶囊淡出、胶囊四格平均分（只用 transform）', () => {
  const fade = allRules(css).filter((r) => r.sel === '.tabbar[data-side-on] .tabbar-pill');
  assert.equal(fade.length, 1, '有 .tabbar[data-side-on] .tabbar-pill');
  assert.deepEqual(declsOf(fade[0].body), { opacity: '0' });
  const spread = allRules(css).filter((r) => r.sel === '.tabbar[data-side-on] .tabbar-item:not(.tabbar-side)');
  assert.equal(spread.length, 1);
  assert.deepEqual(declsOf(spread[0].body), { transform: 'translateX(calc((var(--tab-sel-w) - var(--tab-w)) * (var(--k) + 0.5) / 4))' });
  assert.match(one('.tabbar-pill').transition, /opacity 0\.2s ease/);
});

test('方向 C CSS：没选中的 .tabbar-label 是 opacity: 0，选中的 opacity: 1、15px；359 区块里选中的字 14px（视窗 <301 跟导航同一个比例缩）', () => {
  const lab = one('.tabbar-label');
  assert.equal(lab.opacity, '0');
  assert.equal(lab['white-space'], 'nowrap');
  assert.equal(lab['pointer-events'], 'none', '藏起来的字不挡别的格子');
  const on = allRules(css).filter((r) => r.sel === '.tabbar-item[aria-selected="true"] .tabbar-label');
  assert.equal(on.length, 1);
  const onD = declsOf(on[0].body);
  assert.equal(onD.opacity, '1');
  assert.equal(onD['pointer-events'], 'auto', '选中格多出来的那段（字）按得到');
  // 选中的字级：选中规则有写就看它，没写就是 .tabbar-label 的（字级写在基础规则：淡出时不会先变大小）
  assert.equal(onD['font-size'] ?? lab['font-size'], '15px');
  const { body } = narrow0();
  const nLab = allRules(body).filter((r) => r.sel === '.tabbar-label');
  assert.equal(nLab.length, 1, '359 区块里一条 .tabbar-label');
  assert.equal(scaled(declsOf(nLab[0].body)['font-size']), 14, '原值 14px（320 宽照旧）');
  assert.ok(!allRules(body).some((r) => r.sel === '.tabbar-item[aria-selected="true"] .tabbar-label' && /font-size/.test(r.body)), '359 区块没有别的规则盖掉 14px');
});

// 停点 1 截图（修正 2）：换分页时字不能露在米白底上。无头 Chrome 逐帧量（tmp/task-4/frames）：
// 底色胶囊最快约 13 ms 就离开字（320 宽从「设置」跳回「首页」，那格还往右让位），淡出 0.03s 都还有 33% 露在外面，所以离开的字不做淡出
test('方向 C CSS：离开那格的字立刻消失（.tabbar-label 基础规则 transition: none）', () => {
  assert.equal(one('.tabbar-label').transition, 'none');
});

test('方向 C CSS：新选中的字等底色胶囊盖住整个字才淡入——选中规则自己写完整的 transition：opacity 0.18s ease、晚 0.09s', () => {
  const on = one('.tabbar-item[aria-selected="true"] .tabbar-label');
  assert.equal(on.transition, 'opacity 0.18s ease 0.09s');
  for (const k of ['transition-delay', 'transition-duration', 'transition-property', 'transition-timing-function']) assert.ok(!(k in on), `不另写 ${k}`);
});

test('方向 C CSS：减少动态区块也关掉选中的字（选中规则优先度比 .tabbar-label 高，没列进去就照样淡入）', () => {
  const marker = '@media (prefers-reduced-motion: reduce) {';
  const rmAt = css.indexOf(marker, css.indexOf('\n.tabbar-pill {'));
  const SEL = '.tabbar-item[aria-selected="true"] .tabbar-label';
  const hits = allRules(blockAfter(css, marker, rmAt)).filter((x) => x.sel.split(',').map((s) => s.trim()).includes(SEL));
  assert.equal(hits.length, 1, '减少动态区块里有选中的字');
  assert.equal(declsOf(hits[0].body).transition, 'none');
  const at = css.indexOf(`\n${SEL} {`);
  assert.ok(at >= 0 && at < rmAt, '选中规则排在减少动态区块之前（同优先度靠顺序）');
});

// 停点 1（修正 3）：离开那格的图示也不能在底色走了以后还看得出选中色。逐帧量（tmp/task-4/frames）：
// 胶囊格之间换，底色胶囊最快约 16 ms 就离开图示；原本 0.2s 的颜色过渡在 20 ms 时还剩 93% 选中色、实心图示 0.887
const LEAVE_CAP = '.tabbar:not([data-side-on]) .tabbar-item:not([aria-selected="true"]):not(.tabbar-side)';
const LEAVE_ANY = '.tabbar-item:not([aria-selected="true"])';
const selList = (sel) => sel.split(',').map((s) => s.trim().replace(/\s+/g, ' '));
test('方向 C CSS：胶囊格之间换分页，离开那格的颜色、实心／线条图示立刻换回没选中（只留让位的 transform 过渡）', () => {
  assert.deepEqual(one(LEAVE_CAP), { transition: 'transform 0.25s var(--spring)' });
  const want = [`${LEAVE_CAP} .tab-ic-line`, `${LEAVE_CAP} .tab-ic-solid`].join('|');
  const ic = BASE.filter((r) => selList(r.sel).join('|') === want);
  assert.equal(ic.length, 1, '离开那格的线条／实心图示一条规则');
  assert.deepEqual(declsOf(ic[0].body), { transition: 'none' });
});

test('方向 C CSS：选「个人」、从「个人」回来（底色原地淡出 0.2s），离开那格的颜色 0.18s、比底色快一点', () => {
  assert.equal(one(LEAVE_ANY).transition, 'color 0.18s ease, transform 0.25s var(--spring)');
  assert.match(one('.tabbar-pill').transition, /(^|, )opacity 0\.2s ease(,|$)/, '底色胶囊淡出 0.2s');
  assert.equal(one('.tabbar-side::before').transition, 'opacity 0.2s ease', '圆钮内圈淡出 0.2s');
});

test('方向 C CSS：减少动态区块也关掉离开那格的两条规则（优先度都比区块里的 .tabbar-item 高）', () => {
  const marker = '@media (prefers-reduced-motion: reduce) {';
  const rmAt = css.indexOf(marker, css.indexOf('\n.tabbar-pill {'));
  for (const sel of [LEAVE_ANY, LEAVE_CAP]) {
    const hits = allRules(blockAfter(css, marker, rmAt)).filter((x) => selList(x.sel).includes(sel));
    assert.equal(hits.length, 1, `减少动态区块里有 ${sel}`);
    assert.equal(declsOf(hits[0].body).transition, 'none');
    const at = css.indexOf(`\n${sel} {`);
    assert.ok(at >= 0 && at < rmAt, `${sel} 排在减少动态区块之前`);
  }
});

// 停点 1（修正 4，主控裁定）：新选中那格在底色胶囊盖到之前也不出现选中色（浅色时柠檬色图示先出现在米白底上，像闪一下）。
// 逐帧量（tmp/task-4/frames）：原本 320 宽设置→首页，底色还没盖到时颜色已经走了 80.6%、实心 0.802
const ENTER_CAP = '.tabbar:not([data-side-on]) .tabbar-item[aria-selected="true"]:not(.tabbar-side)';
test('方向 C CSS：胶囊格之间换分页，新选中那格的颜色、实心／线条图示晚 0.09s 才换（跟字同一个延迟）', () => {
  assert.deepEqual(one(ENTER_CAP), { transition: 'color 0.2s ease 0.09s, transform 0.25s var(--spring)' });
  const want = [`${ENTER_CAP} .tab-ic-line`, `${ENTER_CAP} .tab-ic-solid`].join('|');
  const ic = BASE.filter((r) => selList(r.sel).join('|') === want);
  assert.equal(ic.length, 1, '新选中那格的线条／实心图示一条规则');
  assert.deepEqual(declsOf(ic[0].body), { transition: 'opacity 0.18s ease 0.09s' });
  assert.equal(one('.tabbar-item[aria-selected="true"] .tabbar-label').transition.split(' ').pop(), '0.09s', '跟字同一个延迟');
});

test('方向 C CSS：减少动态区块也关掉新选中那格的两条规则（优先度比区块里的 .tabbar-item、.tab-ic-line 高）', () => {
  const marker = '@media (prefers-reduced-motion: reduce) {';
  const rmAt = css.indexOf(marker, css.indexOf('\n.tabbar-pill {'));
  for (const sel of [ENTER_CAP, `${ENTER_CAP} .tab-ic-line`, `${ENTER_CAP} .tab-ic-solid`]) {
    const hits = allRules(blockAfter(css, marker, rmAt)).filter((x) => selList(x.sel).includes(sel));
    assert.equal(hits.length, 1, `减少动态区块里有 ${sel}`);
    assert.equal(declsOf(hits[0].body).transition, 'none');
    const at = css.indexOf(`\n${sel}`);
    assert.ok(at >= 0 && at < rmAt, `${sel} 排在减少动态区块之前`);
  }
});

test('方向 C CSS：359 区块里有格宽 44（选中 81、圆钮间距 8、导航高 62，样图 320 宽：胶囊 13.5–236.5、圆到 306.5）；视窗 <301 四个值同一个比例缩、格子最小宽跟着缩', () => {
  const { at, body } = narrow0();
  assert.ok(at > css.indexOf('\n.tabbar {'), '359 区块在导航基础规则之后（同优先度靠顺序）');
  const bars = allRules(body).filter((r) => r.sel === '.tabbar');
  assert.equal(bars.length, 1);
  const d = declsOf(bars[0].body);
  // 原值从 min() 第一个参数取（scaled 同时检查第二个参数是同一个原值、同一个比例）
  const [w, sel, gap, h] = ['--tab-w', '--tab-sel-w', '--tab-side-gap', '--tabbar-h'].map((k) => scaled(d[k]));
  assert.deepEqual([w, sel, gap], [44, 81, 8]);
  assert.equal(h, px(rootVar('--tabbar-h')), '导航高的原值＝:root 的 --tabbar-h（圆钮直径跟着缩，保持正圆）');
  // 算一次 320 宽的位置：数值全从 CSS 取（border-box：.tabbar 的宽含左内距）
  const base = one('.tabbar');
  const cap = /^calc\(var\(--tab-sel-w\) \+ (\d+) \* var\(--tab-w\) \+ (\d+)px\)$/.exec(base['--tab-cap-w']);
  assert.ok(cap, `--tab-cap-w 的写法变了：${base['--tab-cap-w']}`);
  const [others, capPad] = [Number(cap[1]), Number(cap[2])];
  assert.equal(capPad, 2 * px(base['padding-left']), '胶囊左右内距＝.tabbar 左内距的两倍');
  assert.equal(base.width, 'calc(var(--tab-cap-w) + var(--tab-side-gap) + var(--tabbar-h))');
  const capW = sel + others * w + capPad;
  const total = capW + gap + h;
  const left = (320 - total) / 2;
  assert.deepEqual([left, left + capW, left + total], [13.5, 236.5, 306.5]);
  // 比例：分母＝会缩的部分（选中格＋3 格＋间距＋圆钮）；减的 18＝不缩的胶囊左右内距＋两边各留 4 → 缩完整组宽＝视窗 − 8
  assert.equal(NARROW_DEN, sel + others * w + gap + h, '分母＝选中＋3 格＋间距＋圆钮');
  assert.equal(NARROW_LESS, capPad + 2 * 4, '减数＝胶囊左右内距＋两边各 4');
  // 格宽缩到 44 以下时，最小点击区（.tabbar-item 的 min-width: var(--hit)）不能把格子撑开
  const items = allRules(body).filter((r) => r.sel === '.tabbar-item');
  assert.equal(items.length, 1, '359 区块里一条 .tabbar-item');
  assert.equal(declsOf(items[0].body)['min-width'], 'min(var(--hit), var(--tab-w))');
  assert.equal(one('.tabbar-item')['min-width'], 'var(--hit)', '基础规则照旧');
});

// 窄屏字框 left：图示 24 不缩（主控裁定），字框从图示右缘（格中线＋12）起，只有中间的空隙 5 跟着等比例缩
const NARROW_LABEL_LEFT = /^calc\(var\(--tab-w\) \/ 2 \+ (\d+)px \+ (min\(.+\))\)$/;
test('方向 C CSS：窄屏等比例（照 CSS 的数值算）——视窗 ≥301 照原值；300–214 宽两边 ≥4、字到底色胶囊右缘 ≥3、字不碰图示；200 宽圆钮不出画面', () => {
  const { body } = narrow0();
  const bar = declsOf(allRules(body).filter((r) => r.sel === '.tabbar')[0].body);
  const lab = declsOf(allRules(body).filter((r) => r.sel === '.tabbar-label')[0].body);
  const L = NARROW_LABEL_LEFT.exec(lab.left);
  assert.ok(L, `窄屏字框 left 的写法变了：${lab.left}`);
  const ICON = 24; // 图示 svg 宽（tabbar.js 画的、不缩）
  assert.equal(Number(L[1]), ICON / 2, '字框从图示右缘起算');
  const capPad = 2 * px(one('.tabbar')['padding-left']);
  const layout = (vw) => {
    const [w, sel, gap, h] = ['--tab-w', '--tab-sel-w', '--tab-side-gap', '--tabbar-h'].map((k) => scaledAt(bar[k], vw));
    const font = scaledAt(lab['font-size'], vw);
    const iconR = w / 2 + ICON / 2;           // 离选中格左缘
    const textL = iconR + scaledAt(L[2], vw);  // 字框左缘＝字的左缘（字框没有内距）
    // 两个中文字，每个字宽 1em（选中格的字都是两个字：首页、统计、卡包、设置）
    return { margin: (vw - (capPad + sel + 3 * w + gap + h)) / 2, iconGap: textL - iconR, padR: sel - (textL + 2 * font), w, font };
  };
  for (const vw of [301, 320, 359]) assert.deepEqual([layout(vw).w, layout(vw).font], [44, 14], `${vw}：原值`);
  for (const vw of [300, 292, 280, 260, 240, 214]) {
    const o = layout(vw);
    assert.ok(o.margin >= 4 - 1e-9, `${vw}：两边留 ${o.margin}`);
    assert.ok(o.padR >= 3, `${vw}：字到底色胶囊右缘 ${o.padR}`);
    assert.ok(o.iconGap > 0, `${vw}：字跟图示之间 ${o.iconGap}`);
  }
  assert.ok(layout(200).margin >= 0, '200 宽：圆钮不出画面');
});

test('护栏：方向 C CSS 版面值——字框 left／right、窄屏字框 left、圆钮 margin-left: auto、.tabbar 左内距 5', () => {
  const lab = one('.tabbar-label');
  assert.equal(lab.left, 'calc(var(--tab-w) / 2 + 18px)', '字从图示右缘（格中线＋12）再空 6 开始');
  assert.equal(lab.right, 'calc(var(--tab-w) - var(--tab-sel-w))', '字框伸到选中格右缘');
  const nLab = allRules(narrow0().body).filter((r) => r.sel === '.tabbar-label');
  assert.equal(nLab.length, 1, '359 区块里一条 .tabbar-label');
  assert.equal(declsOf(nLab[0].body).left, 'calc(var(--tab-w) / 2 + 12px + min(5px, calc((100vw - 18px) * 5 / 283)))', '窄屏：图示右缘（格中线＋12）再空 5，视窗 <301 只有空隙跟着等比例缩（图示不缩）');
  assert.equal(one('.tabbar-side')['margin-left'], 'auto', '圆钮贴 nav 右边');
  assert.equal(one('.tabbar')['padding-left'], '5px', '胶囊左内距');
});

test('方向 C CSS：减少动态区块里关掉格子位移、字、圆钮内圈的 transition（跟原本的胶囊、图示同一块）', () => {
  const rm = blockAfter(css, '@media (prefers-reduced-motion: reduce) {', css.indexOf('\n.tabbar-pill {'));
  const r = allRules(rm).find((x) => x.sel.split(',').map((s) => s.trim()).includes('.tabbar-item'));
  assert.ok(r, '减少动态区块里有 .tabbar-item');
  const sels = r.sel.split(',').map((s) => s.trim());
  for (const s of ['.tabbar-pill', '.tabbar-item', '.tabbar-label', '.tabbar-side::before']) assert.ok(sels.includes(s), s);
  assert.equal(declsOf(r.body).transition, 'none');
  // 这块要排在那几条基础规则之后（同优先度靠顺序）
  const rmAt = css.indexOf('@media (prefers-reduced-motion: reduce) {', css.indexOf('\n.tabbar-pill {'));
  for (const base of ['\n.tabbar-label {', '\n.tabbar-side::before {', '\n.tabbar-item {']) assert.ok(css.indexOf(base) >= 0 && css.indexOf(base) < rmAt, base);
});

// 增加对比度：顶层 @media (prefers-contrast: more) 区块里，选择器清单含 sel、有 box-shadow 的规则
function hcShadow(sel) {
  const marker = '@media (prefers-contrast: more) {';
  const out = [];
  for (let i = css.indexOf(marker); i >= 0; i = css.indexOf(marker, i + 1)) {
    for (const r of allRules(blockAfter(css, marker, i))) {
      const d = declsOf(r.body);
      if (r.sel.split(',').map((s) => s.trim()).includes(sel) && d['box-shadow']) out.push({ at: i, value: d['box-shadow'] });
    }
  }
  return out;
}
// 降低透明度的后备区（同 tabbar.test.js 的 fallbackIsland）
function fallbackIsland() {
  const MARK = '@media (prefers-contrast: more), (prefers-reduced-transparency: reduce) {';
  let at = css.indexOf(MARK);
  while (at >= 0 && !/^\s*:root\s*\{/.test(blockAfter(css, MARK, at))) at = css.indexOf(MARK, at + 1);
  assert.ok(at >= 0, '找不到后备区');
  const fb = blockAfter(css, MARK, at);
  const sys = blockAfter(css, '@media (prefers-contrast: more) and (prefers-color-scheme: dark)');
  return [
    namesAndValues(blockAfter(fb, ':root {'))['--tab-island'],
    namesAndValues(blockAfter(fb, ':root[data-theme="dark"] {'))['--tab-island'],
    namesAndValues(blockAfter(sys, ':root:not([data-theme="light"])'))['--tab-island'],
  ];
}

test('方向 C CSS：.tabbar-side（和 .tabbar-cap）在增加对比度区块有实线边、在降低透明度区块有不透明后备色', () => {
  for (const sel of ['.tabbar-side', '.tabbar-cap']) {
    const hits = hcShadow(sel);
    assert.equal(hits.length, 1, `${sel} 增加对比度的 box-shadow 刚好一条`);
    assert.equal(hits[0].value, '0 0 0 1px var(--ink-2)', sel);
    assert.ok(hits[0].at > css.indexOf(`\n${sel} {`), `${sel} 增加对比度规则在基础规则之后`);
    // 底色走 --tab-island：后备区把它换成不透明色（浅、深、跟随系统的深）
    assert.equal(one(sel).background, 'var(--tab-island)', sel);
  }
  for (const v of fallbackIsland()) assert.match(v, /^#[0-9A-F]{6}$/i, `后备岛不透明：${v}`);
  assert.ok(!hcShadow('.tabbar').length, '旧的 .tabbar 实线边拿掉（容器是透明的）');
});
