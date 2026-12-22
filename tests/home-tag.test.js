// 小轮 B3：账单列图标左上角的小标签（用户 12-21 选「样子 2」：自动＝浅青、AI＝柠檬）。
// 标签看「这笔是怎么记进来的」（via、source），不看分类；用户自己在 App 记的不标，分不出来的也不标。
// 用户 12-22 改：自动记的一律标「自动」，不看标题；分类是内建那两个自动分类时标题缩短成「TNG」「Apple Pay」，不写两次「自动」。只改列上看到的字。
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
  assert.deepEqual([a.kind, a.text], ['auto', '自动']);
});

test('rowTagView：自动记的一律标「自动」，不管标题有没有「自动」；AI 的照旧', () => {
  for (const name of ['TNG 自动', 'Apple Pay 自动', '自动洗车', '购物', '未分类']) {
    for (const via of ['tng', 'applepay']) {
      const v = home.rowTagView({ via, source: 'bot' }, name);
      assert.deepEqual([v.kind, v.text], ['auto', '自动'], `${via} ${name}`);
      assert.equal('whenCut' in v, false, '不再有「平常藏着」这回事');
    }
  }
  const ai = home.rowTagView({ source: 'bot' }, 'TNG 自动');
  assert.deepEqual([ai.kind, ai.text], ['ai', 'AI']);
});

test('rowTitle：有「自动」标签、分类是内建那两个 → 缩短；其他一律写全名', () => {
  for (const via of ['tng', 'applepay']) {
    assert.equal(home.rowTitle({ via, source: 'bot' }, 'TNG 自动'), 'TNG');
    assert.equal(home.rowTitle({ via, source: 'bot' }, 'Apple Pay 自动'), 'Apple Pay');
    // fillRow 用 name.slice(title.length) 补给读屏：缩短的标题一定要是全名的开头，不然会念出切错的字
    for (const name of ['TNG 自动', 'Apple Pay 自动']) {
      const title = home.rowTitle({ via, source: 'bot' }, name);
      assert.equal(title + name.slice(title.length), name, name);
    }
    for (const name of ['餐饮', '未分类', '自动洗车', 'TNG 自动 2', 'TNG自动', 'constructor', '__proto__', '']) {
      assert.equal(home.rowTitle({ via, source: 'bot' }, name), name, name);
    }
  }
  // 没有「自动」标签的：自己记的、bot 打字记的、不认得的，选了那个分类也照旧写全名
  for (const tx of [{}, { source: 'manual' }, { source: 'bot' }, { via: 'grab', source: 'bot' }]) {
    assert.equal(home.rowTitle(tx, 'TNG 自动'), 'TNG 自动', JSON.stringify(tx));
    assert.equal(home.rowTitle(tx, 'Apple Pay 自动'), 'Apple Pay 自动', JSON.stringify(tx));
  }
});

test('rowTagView：不标的回 null', () => {
  assert.equal(home.rowTagView({}, '餐饮'), null);
  assert.equal(home.rowTagView({ via: 'grab', source: 'bot' }, '餐饮'), null);
});

// 名称前面念的那句（sr）＋名称自己：合起来「自动」最多一次，而且自动记的一定听得到一次
test('读屏：自动记的念「TNG／Apple Pay 自动记账，」；分类名已经有「自动」就不再念；AI 念「AI 记账，」', () => {
  assert.equal(home.rowTagView({ via: 'tng' }, '餐饮').sr, 'TNG 自动记账，');
  assert.equal(home.rowTagView({ via: 'applepay' }, '购物').sr, 'Apple Pay 自动记账，');
  assert.equal(home.rowTagView({ via: 'tng' }, 'TNG 加值').sr, 'TNG 自动记账，');
  assert.equal(home.rowTagView({ source: 'bot' }, '咖啡').sr, 'AI 记账，');
  for (const via of ['tng', 'applepay']) for (const name of ['TNG 自动', 'Apple Pay 自动', '自动洗车', '餐饮']) {
    const heard = `${home.rowTagView({ via }, name).sr ?? ''}${name}`;
    assert.equal(heard.split('自动').length - 1, 1, `${via}：${heard}`);
  }
});

// ---------- home.js 原始码形状（fillRow 在 mountHome 闭包里，Node 没有 DOM，只能读原始码；画面另外用真浏览器看过） ----------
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
  assert.match(src, /tag \? h\('span', \{ class: `home-row-tag is-\$\{tag\.kind\}`, 'aria-hidden': 'true' \}, tag\.text\) : null/);
  assert.match(src, /tagEl \? h\('span', \{ class: 'home-row-mark' \}, iconEl, tagEl\) : iconEl/);
});

test('fillRow：标题用 rowTitle；缩短了就补一段读屏字，读屏听到的跟分类名一样', () => {
  const src = fillRowSrc();
  const sr = src.indexOf("tag && tag.sr ? h('span', { class: 'sr-only' }, tag.sr) : null");
  assert.ok(sr >= 0, '找不到读屏那句');
  assert.ok(sr < src.indexOf("h('span', { class: 'home-row-name' }"), '要在名称前面');
  assert.match(src, /const title = rowTitle\(tx, name\);/);
  assert.match(src, /h\('span', \{ class: 'home-row-name' \}, title, title !== name \? h\('span', \{ class: 'sr-only' \}, name\.slice\(title\.length\)\) : null\)/);
  assert.match(src, /rec\.name = name;/, '删除钮的读屏名字照旧用全名');
});

test('home.js 不量标题宽度（会逼浏览器多排一次版）', () => {
  assert.doesNotMatch(strip(homeSrc), /scrollWidth|ResizeObserver/);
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
  for (let fs = 14; fs <= 53; fs += 1) {
    const x = (fs * 12) / 17 + px(left, fs);
    const y = (fs * 10) / 17 + px(top, fs);   // 最挤的情况：没有备注、金额换到第二行，图标离卡片上缘只剩内距（平常的列图标上下置中，只会更低）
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
