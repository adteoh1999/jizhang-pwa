// 小轮 B3：账单列图标左上角的小标签（用户 12-21 选「样子 2」：自动＝浅青、AI＝柠檬）。
// 标签看「这笔是怎么记进来的」（via、source），不看分类；用户自己在 App 记的不标，分不出来的也不标。
// 标题已经有「自动」→ 平常不标，免得重复字；标题放不下被「…」截掉时才补上（用户 12-21）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as home from '../js/ui/home.js';
import { css, light, mediaDark, attrDark, blockAfter } from './helpers/css-tokens.js';
import { contrast, parse } from './helpers/contrast.js';

const homeSrc = readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8');

// ---------- 哪一笔标什么 ----------
test('rowTag：TNG、Apple Pay 自动记的 → auto；bot 打字、截图记的 → ai', () => {
  assert.equal(home.rowTag({ via: 'tng', source: 'bot' }), 'auto');
  assert.equal(home.rowTag({ via: 'applepay', source: 'bot' }), 'auto');
  assert.equal(home.rowTag({ via: 'tng' }), 'auto', '旧账还没补到 source，照样看 via');
  assert.equal(home.rowTag({ source: 'bot' }), 'ai');
  assert.equal(home.rowTag({ via: null, source: 'bot' }), 'ai');
});

test('rowTag：自己记的、不认得的 → null（不要猜）', () => {
  for (const tx of [{}, { source: 'manual' }, { source: 'import' }, { via: null }, { via: 'grab', source: 'bot' }, { via: 'TNG' }, { source: 'BOT' }]) {
    assert.equal(home.rowTag(tx), null, JSON.stringify(tx));
  }
});

test('rowTagView：改了分类、金额，标签还在（只看 via、source）', () => {
  const a = home.rowTagView({ via: 'tng', source: 'bot', category_id: 'food', amount_minor: 1 }, '餐饮');
  const b = home.rowTagView({ via: 'tng', source: 'bot', category_id: 'shopping', amount_minor: 999 }, '购物');
  assert.deepEqual(a, b);
  assert.deepEqual([a.kind, a.text, a.whenCut], ['auto', '自动', false]);
});

test('rowTagView：标题已经有「自动」→ 只有被截掉时才标（whenCut）；AI 的不受影响', () => {
  assert.equal(home.rowTagView({ via: 'tng' }, 'TNG 自动').whenCut, true);
  assert.equal(home.rowTagView({ via: 'applepay' }, 'Apple Pay 自动').whenCut, true);
  assert.equal(home.rowTagView({ via: 'applepay' }, '购物').whenCut, false);
  assert.equal(home.rowTagView({ via: 'applepay' }, '未分类').whenCut, false);
  const ai = home.rowTagView({ source: 'bot' }, 'TNG 自动');
  assert.deepEqual([ai.kind, ai.text, ai.whenCut], ['ai', 'AI', false]);
});

test('rowTagView：不标的回 null', () => {
  assert.equal(home.rowTagView({}, '餐饮'), null);
  assert.equal(home.rowTagView({ via: 'grab', source: 'bot' }, '餐饮'), null);
});

test('读屏：Apple Pay 念「Apple Pay 自动记账，」、AI 念「AI 记账，」；标题已有「自动」不再念；TNG 用原本那句，这里不给（不念两次）', () => {
  assert.equal(home.rowTagView({ via: 'applepay' }, '购物').sr, 'Apple Pay 自动记账，');
  assert.equal(home.rowTagView({ via: 'applepay' }, 'Apple Pay 自动').sr, null);
  assert.equal(home.rowTagView({ source: 'bot' }, '咖啡').sr, 'AI 记账，');
  assert.equal(home.rowTagView({ via: 'tng' }, '餐饮').sr, null);
  assert.equal(home.rowTagView({ via: 'tng' }, 'TNG 自动').sr, null);
});

// ---------- 标题被截掉才补 ----------
// 假的 ResizeObserver：记下 observe／unobserve，fire() 模拟浏览器排好版之后的通知
function fakeRO() {
  const made = [];
  class RO {
    constructor(cb) { this.cb = cb; this.on = new Set(); made.push(this); }
    observe(el) { this.on.add(el); }
    unobserve(el) { this.on.delete(el); }
    fire(...els) { this.cb(els.map((target) => ({ target }))); }
  }
  return { RO, made };
}
const nameEl = (clientWidth, scrollWidth, isConnected = true) => ({ clientWidth, scrollWidth, isConnected });
// 标签：记下 hidden 被写了几次（没变就不该写，免得白白让浏览器重算）
function tagEl() {
  let v = true;
  const t = { writes: 0 };
  Object.defineProperty(t, 'hidden', { get: () => v, set: (x) => { v = x; t.writes += 1; } });
  return t;
}

test('createCutWatch：标题放不下 → 标签出来；又放得下 → 收回去', () => {
  const { RO, made } = fakeRO();
  const w = home.createCutWatch(RO);
  const name = nameEl(80, 130);
  const tag = tagEl();
  w.watch(name, tag);
  assert.equal(tag.hidden, true, '还没量之前先藏着');
  made[0].fire(name);
  assert.equal(tag.hidden, false);
  name.clientWidth = 200; name.scrollWidth = 200;
  made[0].fire(name);
  assert.equal(tag.hidden, true);
});

test('createCutWatch：没变就不写（列表捲动、重画时不多做事）', () => {
  const { RO, made } = fakeRO();
  const w = home.createCutWatch(RO);
  const fits = nameEl(200, 200); const fitsTag = tagEl();
  const cut = nameEl(80, 130); const cutTag = tagEl();
  w.watch(fits, fitsTag); w.watch(cut, cutTag);
  for (let i = 0; i < 3; i++) made[0].fire(fits, cut);
  assert.equal(fitsTag.writes, 0);
  assert.equal(cutTag.writes, 1);
});

test('createCutWatch：首页藏起来（宽 0）时不动，切回来才不会闪', () => {
  const { RO, made } = fakeRO();
  const w = home.createCutWatch(RO);
  const name = nameEl(80, 130);
  const tag = tagEl();
  w.watch(name, tag);
  made[0].fire(name);
  name.clientWidth = 0; name.scrollWidth = 0;
  made[0].fire(name);
  assert.equal(tag.hidden, false);
});

test('createCutWatch：先全部量完才开始写（一边量一边写会逼浏览器重排很多次）', () => {
  const { RO, made } = fakeRO();
  const w = home.createCutWatch(RO);
  const log = [];
  const pairs = [1, 2, 3].map((i) => {
    const name = { isConnected: true, clientWidth: 80, get scrollWidth() { log.push(`量${i}`); return 130; } };
    const tag = { _h: true, get hidden() { return this._h; }, set hidden(x) { this._h = x; log.push(`写${i}`); } };
    w.watch(name, tag);
    return name;
  });
  made[0].fire(...pairs);
  assert.deepEqual(log, ['量1', '量2', '量3', '写1', '写2', '写3']);
});

test('createCutWatch：列被拿掉（已经不在画面里）→ 不再看它、不写标签', () => {
  const { RO, made } = fakeRO();
  const w = home.createCutWatch(RO);
  const name = nameEl(80, 130);
  const tag = tagEl();
  w.watch(name, tag);
  name.isConnected = false;
  made[0].fire(name);
  assert.equal(made[0].on.has(name), false);
  assert.equal(tag.writes, 0);
});

test('createCutWatch：整个列表只用一个 ResizeObserver；很旧的浏览器没有这个功能 → 不出错、照旧不标', () => {
  const { RO, made } = fakeRO();
  const w = home.createCutWatch(RO);
  for (let i = 0; i < 5; i++) w.watch(nameEl(1, 1), tagEl());
  assert.equal(made.length, 1);
  assert.equal(made[0].on.size, 5);
  const tag = tagEl();
  assert.doesNotThrow(() => home.createCutWatch(null).watch(nameEl(80, 130), tag));
  assert.equal(tag.hidden, true);
});

// ---------- home.js 原始码形状（fillRow 在 mountHome 闭包里，Node 没有 DOM，只能读原始码；画面另外用真浏览器看过） ----------
// 两个前提在别的档：h() 遇到 hidden: false 不放属性（js/ui/dom.js）；全局 [hidden] { display: none !important } 压得过标签的 display（css/app.css）
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
function slice(src, a, b) {
  const s = src.indexOf(a);
  assert.ok(s >= 0 && src.indexOf(a, s + 1) === -1, `${a} 要刚好一处`);
  const e = src.indexOf(b, s + a.length);
  assert.ok(e > s, `${a} 之后找不到结尾`);
  return src.slice(s, e);
}
const fillRowSrc = () => strip(slice(homeSrc, '  function fillRow(rec, tx) {', '\n  }\n'));

test('rowSig 含 tx.source（同步补上「谁记的」时，那一列马上重画，不用重开 App）', () => {
  assert.match(strip(slice(homeSrc, '  function rowSig(tx, cat) {', '\n  }\n')), /\btx\.source\b/);
});

test('fillRow：标签跟图标包在同一层（.home-row-mark）、读屏不念标签；没有标签就不多包一层', () => {
  const src = fillRowSrc();
  assert.match(src, /const tag = rowTagView\(tx, name\);/);
  assert.match(src, /tag \? h\('span', \{ class: `home-row-tag is-\$\{tag\.kind\}`, 'aria-hidden': 'true', hidden: tag\.whenCut \}, tag\.text\) : null/);
  assert.match(src, /tagEl \? h\('span', \{ class: 'home-row-mark' \}, iconEl, tagEl\) : iconEl/);
});

test('fillRow：读屏那句放在名称前面；只有 whenCut 的列才交给 cutWatch 看宽度', () => {
  const src = fillRowSrc();
  const sr = src.indexOf("tag && tag.sr ? h('span', { class: 'sr-only' }, tag.sr) : null");
  assert.ok(sr >= 0, '找不到读屏那句');
  assert.ok(sr < src.indexOf("h('span', { class: 'home-row-name' }"), '要在名称前面');
  assert.match(src, /if \(tag && tag\.whenCut\) cutWatch\.watch\(/);
  assert.equal(src.split('cutWatch.').length - 1, 1);
});

test('画列的时候不量宽度（会逼浏览器多排一次版）：标题的 scrollWidth 只在 createCutWatch 里读', () => {
  const all = strip(homeSrc);
  const watch = strip(slice(homeSrc, 'export function createCutWatch(', '\n}\n'));
  assert.ok(watch.includes('scrollWidth'));
  assert.equal(all.split('scrollWidth').length, watch.split('scrollWidth').length);
  assert.doesNotMatch(fillRowSrc(), /(?:client|offset|scroll)(?:Width|Height)|getBoundingClientRect|getComputedStyle/);
});

// ---------- 样式 ----------
const rule = (sel) => {
  const m = `\n${sel} {`;
  assert.equal(css.split(m).length - 1, 1, `${sel} 要刚好一条`);
  return blockAfter(css, m);
};

test('样式：图标外面那层跟图标一样 40×40、不裁（TNG 图标那格会裁，标签不能放里面）', () => {
  const b = rule('.home-row-mark');
  assert.match(b, /position:\s*relative;/);
  assert.match(b, /flex:\s*none;/);
  assert.match(b, /width:\s*40px;/);
  assert.match(b, /height:\s*40px;/);
  assert.doesNotMatch(b, /overflow/);
});

test('样式：标签字最小 11px（HIG 下限）、最大 13px，不挡点按与左滑，没有动画', () => {
  const b = rule('.home-row-tag');
  assert.match(b, /position:\s*absolute;/);
  assert.match(b, /font:\s*600 clamp\(11px, 11rem \/ 17, 13px\)\/1 var\(--font-family\);/);
  assert.match(b, /pointer-events:\s*none;/);
  assert.doesNotMatch(b, /animation|transition/);
});

// 列的内距跟着字级缩（10rem/17、12rem/17），标签往外凸的量也要跟着收，不然小字级时左上角会被卡片圆角切掉（审核 I-1，真浏览器量到 14、15px 被切）。
// 用 CSS 里的数值算：标签左上角那段圆弧离卡片圆角的圆心最远多少，不能超过卡片圆角
test('样式：字级 14–53px，标签左上角都在卡片圆角里面，不会被切掉', () => {
  const px = (decl, fs) => {   // 只认这里用到的写法：-8px、max(-8px, 8px - 1rem)
    let m = decl.match(/^(-?\d+)px$/);
    if (m) return Number(m[1]);
    m = decl.match(/^max\((-?\d+)px, (\d+)px - 1rem\)$/);
    assert.ok(m, `没见过的写法 ${decl}`);
    return Math.max(Number(m[1]), Number(m[2]) - fs);
  };
  const tag = rule('.home-row-tag');
  const [, top] = tag.match(/\n\s*top:\s*([^;]+);/) || [];
  const [, left] = tag.match(/\n\s*left:\s*([^;]+);/) || [];
  assert.ok(top && left, '找不到 top、left');
  assert.match(rule('.home-row'), /border-radius:\s*20px;/);
  const row = rule('.home-row-content');
  assert.match(row, /padding: calc\(10rem \/ 17\) calc\(16rem \/ 17\) calc\(10rem \/ 17\) calc\(12rem \/ 17\);/);
  assert.match(row, /min-height: calc\(66rem \/ 17\);/);
  for (let fs = 14; fs <= 53; fs += 1) {
    const x = (fs * 12) / 17 + px(left, fs);
    const y = Math.max((fs * 10) / 17, ((fs * 66) / 17 - 40) / 2) + px(top, fs);   // 图标上下置中，最少留内距
    const r = (Math.min(13, Math.max(11, (fs * 11) / 17)) + 5) / 2;                 // 标签是胶囊：圆角＝高的一半
    const far = Math.hypot(Math.max(0, 20 - x - r), Math.max(0, 20 - y - r)) + r;
    assert.ok(x >= 0 && y >= 0 && far <= 20, `字级 ${fs}：离卡片左 ${x.toFixed(2)} 上 ${y.toFixed(2)}，最远 ${far.toFixed(2)}`);
  }
  assert.deepEqual([px(top, 17), px(left, 17)], [-8, -6], '平常字级照用户挑的样子');
});

test('样式：自动＝浅青、AI＝柠檬，浅深色同一组；字压在上面对比 ≥ 4.5', () => {
  assert.match(rule('.home-row-tag'), /color:\s*var\(--card-ink\);/);
  assert.match(rule('.home-row-tag.is-auto'), /background:\s*var\(--tag-auto\);/);
  assert.match(rule('.home-row-tag.is-ai'), /background:\s*var\(--tag-ai\);/);
  for (const [name, tokens] of [['浅', light], ['系统深色', mediaDark], ['手动深色', attrDark]]) {
    assert.equal(tokens['--tag-auto'], '#BFE8EC', name);
    assert.equal(tokens['--tag-ai'], '#E7FE54', name);
    for (const k of ['--tag-auto', '--tag-ai']) {
      const c = contrast(parse(tokens['--card-ink']), parse(tokens[k]).rgb);
      assert.ok(c >= 4.5, `${name} ${k} ${c}`);
    }
  }
});

test('样式：增加对比度时标签加一圈实线', () => {
  const marker = '@media (prefers-contrast: more) {';
  const last = css.lastIndexOf(marker);
  assert.ok(last > css.indexOf('\n.home-row-tag {'), '要排在基础规则之后');
  assert.match(blockAfter(css, marker, last), /\.home-row-tag \{ box-shadow: [^}]*inset 0 0 0 1px var\(--card-ink\); \}/);
});
