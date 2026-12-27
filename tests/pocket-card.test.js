// Pocket 的那张卡（v5.3）：叠在后面的一条、摊开的一张、横条、账的一列。资料一律假名字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardView, line, makeBar, makeCard } from '../js/ui/pocket-card.js';
import { FakeNode, fakeDom, fire } from './helpers/fake-dom.js';
import { P1, member, own, pocket } from './helpers/pocket-ui.js';
import { attrDark, css, light, mediaDark } from './helpers/css-tokens.js';

const DAY = '2026-12-22';
const MONTH = [{ from: '2026-11-01', mode: 'month', starts: null, ends: null, limit_minor: 300000 }];
const TRIP = [{ from: '2026-12-10', mode: 'custom', starts: '2026-12-10', ends: '2026-12-14', limit_minor: 100000 }];
const view = (p, o = {}) => cardView(p, o.txs ?? [], { today: DAY, hidden: false, ...o });

/** 装上假 DOM；anims＝播过的动画。still：减少动态效果。 */
function dom(fn, { still = false } = {}) {
  const keep = ['document', 'Node', 'matchMedia'].map((k) => [k, globalThis[k]]);
  const d = fakeDom();
  const anims = [];
  const make = d.doc.createElement;
  d.doc.createElement = (t) => { const e = make(t); e.animate = (f, o) => { anims.push({ e, f, o }); return { cancel() {}, finished: Promise.resolve() }; }; return e; };
  Object.assign(globalThis, { document: d.doc, Node: FakeNode, matchMedia: () => ({ matches: still }) });
  try { return fn(d, anims); } finally { for (const [k, v] of keep) if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
}

test('平常：还有多少、花了、额度、哪一期、图示；只算现在这一期；后面那一条只写金额', () => {
  const v = view(pocket(P1, { name: '假家用', color: 'aqua', rules: MONTH, members: [member(1, { me: true, spent: null }), member(2, { spent: 9900, by: { '2026-12': 2500, '2026-11': 7400 } })] }), {
    txs: [own(1), own(2, { occurred_on: '2026-11-30' }), own(3, { pocket_id: null })],
  });
  assert.deepEqual([v.icon, v.tone, v.word, v.int, v.dec, v.when], ['house', 'aqua', '还有', '2,965', '.00', '12 月']);
  assert.deepEqual([v.over, v.ended, v.spent, v.limit, v.strip], [false, false, 'RM 35.00', 'RM 3,000.00', 'RM 2,965.00']);
  assert.ok(Math.abs(v.x - 3500 / 300000) < 1e-9);
  assert.equal(v.money, '还有 RM 2,965.00，额度 RM 3,000.00，已花 RM 35.00');
  assert.equal(v.tapBack, '把假家用放到最前面，还有 RM 2,965.00');
  assert.match(v.tapFront, /^打开假家用，12 月，.*还有 RM 2,965\.00，额度 RM 3,000\.00，已花 RM 35\.00$/);
});

test('超出：写「超出」、横条整条；刚好花完不算超出；结束了写「剩下」，后面那一条写「结束了」；结束又超出：卡上「超出」、那一条「结束了」不算超出', () => {
  const p = (spent, o) => pocket(P1, { limit_minor: 10000, members: [member(1, { me: true, spent: null }), member(2, { spent })], ...o });
  const over = view(p(22000));
  assert.deepEqual([over.word, over.int, over.over, over.x, over.strip, over.stripOver], ['超出', '120', true, 1, '超出 RM 120.00', true]);
  assert.equal(over.tapBack, '把假旅行放到最前面，超出 RM 120.00');
  const even = view(p(10000));
  assert.deepEqual([even.word, even.int, even.over, even.x, even.stripOver], ['还有', '0', false, 1, false]);
  const trip = (spent) => view(pocket(P1, { rules: TRIP, members: [member(1, { me: true, spent: null }), member(2, { by: { '2026-12-10': spent } })] }));
  const ended = trip(2500);
  assert.deepEqual([ended.word, ended.over, ended.ended, ended.strip, ended.stripOver, ended.when], ['剩下', false, true, '结束了', false, '12 月 10–14 日 · 结束了']);
  assert.equal(ended.tapBack, '把假旅行放到最前面，结束了');
  const both = trip(170000);
  assert.deepEqual([both.word, both.over, both.ended, both.strip, both.stripOver], ['超出', true, true, '结束了', false]);
});

test('翻到以前那一期：照那一期算、写「剩下」', () => {
  const v = view(pocket(P1, { rules: MONTH, members: [member(1, { me: true, spent: null })] }), { key: '2026-11', txs: [own(1), own(2, { occurred_on: '2026-11-30', amount_minor: 200 })] });
  assert.deepEqual([v.word, v.spent, v.when], ['剩下', 'RM 2.00', '11 月']);
});

test('眼睛关着：没有金额、不说有没有超出、横条是空的；读屏也一样', () => {
  const v = view(pocket(P1, { limit_minor: 100, members: [member(1, { me: true, spent: null }), member(2, { spent: 99900 })] }), { hidden: true });
  assert.deepEqual([v.word, v.int, v.dec, v.over, v.x, v.strip, v.stripOver], ['还有', '••••', '', false, 0, 'RM ••••', false]);
  assert.doesNotMatch(JSON.stringify(v), /超出|999|\d\.\d\d/);
  assert.deepEqual([v.money, v.tapBack, v.tapFront], ['金额已隐藏', '把假旅行放到最前面，金额已隐藏', '打开假旅行，金额已隐藏']);
});

test('大金额越长字越小（画面上不会凸出）；短的不缩', () => {
  const k = (limit) => view(pocket(P1, { limit_minor: limit, members: [member(1, { me: true, spent: null })] }));
  const [a, b, c] = [100, 328000, 9999999999].map(k);
  assert.ok(a.k < b.k && b.k < c.k && a.stripK < b.stripK && b.stripK < c.stripK);
  assert.ok(c.k * 46 <= 360, `440 宽的手机，最长的金额也不用缩（${c.k}）`);
});

test('字很大、画面很窄时：后面那一条的名字先留 4 个字的位置；哪一期、花了多少各自一行放得下', () => {
  const of = (o) => view(pocket(P1, { members: [member(1, { me: true, spent: null })], ...o }));
  const [two, four, ten] = ['一二', '一二三四', '一二三四五六七八九十'].map((name) => of({ name }).stripK);
  assert.ok(Math.abs(four - two - 2) < 1e-9 && ten === four, '名字算进去，最多算 4 个字');
  assert.ok(of({ rules: TRIP }).whenK >= [...'12 月 10–14 日 · 结束了'].length * 0.6 && of({ rules: MONTH }).whenK < of({ rules: TRIP }).whenK);
  const sub = (spent, limit) => of({ limit_minor: limit, members: [member(1, { me: true, spent: null }), member(2, { spent })] }).subK;
  assert.ok(sub(100, 9999999999) === sub(9999999999, 100) && sub(100, 100) < sub(100, 9999999999), '两边字一样大：照比较长的那边算');
  assert.ok(sub(100, 100) >= '花了 RM 1.00'.length * 0.6, '前面那两个字也算');
});

/** 卡上的头像：[字, 只在平常宽才有, 只在最窄才有]。 */
const heads = (d, card) => card.el.querySelectorAll('.pkc-heads .pk-av').map((e) => [d.textOf(e), e.classList.contains('is-wide'), e.classList.contains('is-narrow')]);
test('头像：4 个人以内全放、5 个以上放 3 个再写「+几」；最窄的手机少放一个；退出的人不放', () => dom((d) => {
  const people = (n, o = {}) => pocket(P1, { members: [member(1, { me: true, spent: null }), ...Array.from({ length: n - 1 }, (_, i) => member(i + 2, { name: 'BCDEFGH'[i] }))], ...o });
  const card = makeCard({ onTap() {} });
  const at = (n) => { card.paint(view(people(n)), { front: true }); return heads(d, card); };
  const all = [false, false];
  assert.deepEqual(at(3), [['我', ...all], ['B', ...all], ['C', ...all]]);
  assert.deepEqual(at(4), [['我', ...all], ['B', ...all], ['C', true, false], ['D', true, false], ['+2', false, true]]);
  assert.deepEqual(at(5), [['我', ...all], ['B', ...all], ['C', true, false], ['+2', true, false], ['+3', false, true]]);
  assert.deepEqual(at(8).slice(-2), [['+5', true, false], ['+6', false, true]]);
  card.paint(view(pocket(P1, { members: [member(1, { me: true, spent: null }), member(2, { left: true, spent: 100, name: 'B' })] })), { front: true });
  assert.deepEqual(heads(d, card), [['我', ...all]]);
}));

test('同一张卡换样子：节点不重建（焦点、动画接得上）；后面那一条不念卡里的字，按钮念「把…放到最前面」；摊开时念「打开…」', () => dom((d) => {
  const taps = [];
  const card = makeCard({ onTap: () => taps.push(1) });
  const v = view(pocket(P1, { color: 'mint' }));
  card.paint(v, { front: false });
  const { btn, el } = card;
  assert.deepEqual([el.tagName, el.className, btn.getAttribute('aria-label')], ['LI', 'pkc pk-tone tone-mint is-strip', v.tapBack]);
  card.paint({ ...v, tone: 'sky' }, { front: true });
  assert.equal(card.btn, btn);
  assert.ok(el.children.includes(btn));
  assert.deepEqual([el.className, btn.getAttribute('aria-label')], ['pkc pk-tone tone-sky is-front', v.tapFront]);
  assert.deepEqual(el.children.map((e) => e.getAttribute('aria-hidden')), ['true', 'true', null]);
  fire(btn, 'click');
  assert.equal(taps.length, 1);
  assert.equal(d.textOf(el.querySelector('.pkc-word')), '还有');
  el.classList.add('is-away');
  card.paint(v, { front: true });
  assert.ok(el.classList.contains('is-away'), '飞的时候刚好重画，不会提早露出来');
}));

test('里面那张：不是按钮、不写哪一期、读屏一句话', () => dom((d) => {
  const card = makeCard();
  const v = view(pocket(P1, { rules: MONTH }));
  card.paint(v, { dated: false });
  assert.deepEqual([card.el.tagName, card.el.querySelectorAll('button').length], ['ARTICLE', 0]);
  assert.ok(!d.textOf(card.el).includes('12 月'));
  assert.equal(d.textOf(card.el.querySelector('.sr-only')), v.money);
  card.paint(v);
  assert.ok(d.textOf(card.el.querySelector('.pkc-word')).endsWith('12 月'));
  assert.deepEqual(['--k', '--sk', '--wk', '--bk'].map((k) => card.el.style.getPropertyValue(k)), [v.k, v.stripK, v.whenK, v.subK].map(String));
}));

test('超出用红字、横条整条红；眼睛一关就都拿掉', () => dom((d) => {
  const p = pocket(P1, { limit_minor: 100 });
  const card = makeCard({ onTap() {} });
  card.paint(view(p));
  const red = () => [card.el.querySelector('.pkc-word > b'), card.el.querySelector('.pkc-num'), card.el.querySelector('.pkc-strip > em'), card.el.querySelector('.pk-bar')].map((e) => e.classList.contains('is-over'));
  assert.deepEqual(red(), [true, true, true, true]);
  card.paint(view(p, { hidden: true }));
  assert.deepEqual(red(), [false, false, false, false]);
  assert.equal(card.el.querySelector('.pk-bar > i').hidden, true);
  assert.doesNotMatch(d.textOf(card.el), /超出|\d\.\d\d/);
}));

test('横条：0 是空的；变多从原本的长度接着长、变少直接换；grow 从左边长；still 不动', () => dom((d, anims) => {
  const bar = makeBar('x');
  const fill = bar.el.children[0];
  const go = (x, o) => { anims.length = 0; bar.set(x, o); return [fill.hidden, fill.style.width, anims.map((a) => a.f[0].transform)]; };
  assert.deepEqual(go(0), [true, '0%', []]);
  assert.deepEqual(go(0.25, { anim: 'still' }), [false, '25%', []]);
  assert.deepEqual(go(0.5), [false, '50%', ['translateX(-50%)']]);
  assert.deepEqual([anims[0].f[1].transform, anims[0].o.duration, anims[0].o.easing], ['none', 700, 'cubic-bezier(0.3, 0.8, 0.25, 1)']);
  assert.deepEqual(go(0.5), [false, '50%', []]);
  assert.deepEqual(go(0.2), [false, '20%', []]);
  assert.deepEqual(go(0.2, { anim: 'grow' }), [false, '20%', ['translateX(-100%)']]);
  assert.deepEqual(go(1, { over: true, anim: 'still' }), [false, '100%', []]);
  assert.ok(bar.el.classList.contains('is-over'));
  bar.set(0.3);
  assert.ok(!bar.el.classList.contains('is-over'));
}));

test('横条：还在长的时候又画一次、几成没变 → 不打断；变了、换眼睛才停', () => dom((d) => {
  const bar = makeBar('x');
  let stopped = 0;
  bar.el.children[0].getAnimations = () => [{ id: 'bar', cancel: () => { stopped += 1; } }];
  const go = (...a) => { stopped = 0; bar.set(...a); return stopped; };
  bar.set(0.5, { anim: 'grow' });
  assert.deepEqual([go(0.5), go(0.5, { over: true }), go(0.6), go(0.6, { anim: 'still' })], [0, 0, 1, 1]);
}));

test('横条：减少动态效果时直接换', () => dom((d, anims) => {
  const bar = makeBar('x');
  bar.set(0.5, { anim: 'grow' });
  assert.deepEqual([bar.el.children[0].style.width, anims.length], ['50%', 0]);
}, { still: true }));

test('账的一列：我自己的才是按钮；有小字、金额、记得是哪一笔', () => dom((d) => {
  const lead = d.mk('i');
  let n = 0;
  const mine = line({ key: 'k1', lead, title: '假名目', sub: '餐饮', amount: 'RM 1.00', onClick: () => { n += 1; } });
  assert.deepEqual([mine.tagName, mine.getAttribute('data-key'), mine.children[0].tagName, d.textOf(mine)], ['LI', 'k1', 'BUTTON', '假名目餐饮RM 1.00']);
  fire(mine.children[0], 'click');
  assert.equal(n, 1);
  const his = line({ key: 'k2', lead: d.mk('i'), title: '假名目', sub: null, amount: 'RM 1.00' });
  assert.deepEqual([his.children[0].tagName, his.querySelectorAll('.pkl-s').length], ['DIV', 0]);
}));

// ---------- 样式：数字照设计档 colors.json、sizes.json ----------
const more = [...css.matchAll(/@media \(prefers-contrast: more\) \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => m[1]).join('\n');
const plain = css.replace(/@media \(prefers-contrast: more\) \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '').replace(/@media \(max-width: 359px\) \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
const rule = (sel) => { const m = [...plain.matchAll(/(?<=^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)].filter((x) => x[1].trim() === sel); assert.equal(m.length, 1, `${sel} 要刚好一条（现在 ${m.length}）`); return m[0][2]; };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (hex) => { const [r, g, b] = rgb(hex).map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const TONE_VALUES = {
  lemon: ['#ECFF6E', '#E7FE54', '#DFF645', '70, 84, 0', '#516800', '#C7DE34'], aqua: ['#D9F4F5', '#C6ECEE', '#B2E2E6', '20, 80, 90', '#385E60', '#A6CCCE'],
  orange: ['#FFE2B8', '#FFD197', '#FFC47C', '120, 70, 0', '#74460C', '#DFB177'], lilac: ['#E8E1FF', '#DBD1FF', '#CDC0FB', '60, 40, 130', '#534977', '#BBB1DF'],
  mint: ['#E0F8D3', '#CDF2BB', '#BCEBA6', '40, 90, 30', '#3E632C', '#ADD29B'], sky: ['#DDE9FF', '#CADDFF', '#B7D0FD', '30, 60, 140', '#405375', '#AABDDF'],
};

test('6 个颜色照设计档；卡上的小字、「超出」的红字，压在每张卡最暗的那一站都看得清（≥ 4.5）', () => {
  for (const [key, [a, b, c, sh, ink, track]] of Object.entries(TONE_VALUES)) {
    assert.equal(rule(`.tone-${key}`).trim(), `--tone-1: ${a}; --tone-2: ${b}; --tone-3: ${c}; --tone-sh: ${sh}; --tone-ink-2: ${ink}; --tone-track: ${track};`, key);
    assert.ok(contrast(ink, c) >= 4.5, `${key} 小字 ${contrast(ink, c)}`);
    assert.ok(contrast(light['--over-text'], b) >= 4.5, `${key} 红字 ${contrast(light['--over-text'], b)}`); // 红字最低只到大金额那一行，在中站附近
  }
});

test('字头像照设计档，7 个颜色都看得清；「我」黑底柠檬字；退出的整个变浅', () => {
  const want = [['#B5E6EA', '#12484F'], ['#FFCB8F', '#5C3507'], ['#DCCBFF', '#412C78'], ['#D2D8C2', '#3B4030'], ['#E8E0B8', '#4A4218'], ['#BFEBC4', '#1F4D2C'], ['#BCD4FF', '#1F3B73']];
  want.forEach(([bg, ink], i) => {
    assert.equal(rule(`.pk-c.is-${i}`).trim(), `--who: ${bg}; --who-ink: ${ink};`);
    assert.ok(contrast(bg, ink) >= 4.5, String(i));
  });
  assert.equal(rule('.pk-c.is-me').trim(), '--who: #282828; --who-ink: #E7FE54;');
  assert.match(rule('.pk-av.is-left'), /opacity: 0\.5;/);
});

test('第二层的字是算好的实色，不是半透明：浅色页 #616356、深色页 #A9A9A6，压在底色上看得清；深浅三块都有', () => {
  assert.deepEqual([light, mediaDark, attrDark].map((x) => x['--pk-ink-2']), ['#616356', '#A9A9A6', '#A9A9A6']);
  assert.match(rule('.pk-root, .pk-page'), /--ink-2: var\(--pk-ink-2\);\s*--secondary-label: var\(--pk-ink-2\);/);
  assert.ok(contrast('#616356', light['--sky-bottom']) >= 4.5);
  assert.deepEqual([light, attrDark].map((x) => [x['--pk-ic'], x['--pk-line'], x['--pk-track']]), [['#E5E7DA', 'rgba(40, 40, 40, 0.09)', '#DDDFD2'], ['rgba(255, 255, 255, 0.08)', 'rgba(255, 255, 255, 0.09)', 'rgba(255, 255, 255, 0.12)']]);
});

test('「邀请」和下面那颗大钮：浅色 #FAFBF5、深色 #26271F（比卡片亮一点，才看得出是钮）', () => {
  assert.deepEqual([light, mediaDark, attrDark].map((x) => x['--pk-btn']), ['#FAFBF5', '#26271F', '#26271F']);
  for (const sel of ['.pk-inv', '.pk-invite > button']) assert.match(rule(sel), /background: var\(--pk-btn\);/, sel);
});

test('增加对比度：卡没有白光、一圈实线；头像、横条、灰底圆圈、按钮都有线', () => {
  for (const re of [
    /\n\s*\.pk-tone \{ background: linear-gradient\(170deg, var\(--tone-1\), var\(--tone-2\) 46%, var\(--tone-3\)\); box-shadow: 0 0 0 1px var\(--tone-ink-2\); \}/,
    /\n\s*\.pkc\.is-front, \.pkc\.is-strip \{ box-shadow: 0 0 0 1px var\(--tone-ink-2\); \}/,
    /\n\s*\.pk-av, \.pk-ic, \.pk-inv, \.pk-invite > button \{ box-shadow: 0 0 0 1px var\(--ink-2\); \}/,
    /\n\s*\.pk-av\.is-md, \.pk-av\.is-md\.is-me\.has-photo \{ box-shadow: 0 0 0 1px var\(--tone-ink-2\); \}/,
    /\n\s*\.pk-bar \{ box-shadow: inset 0 0 0 1px var\(--ink-2\); \}/,
    /\n\s*\.pkc-bar \{ box-shadow: inset 0 0 0 1px var\(--tone-ink-2\); \}/,
  ]) assert.match(more, re);
  assert.ok(more.indexOf('.pk-tone {') > more.indexOf('.home-card, .stats-summary, .wl-card, .me-card { background'), '要压得过柠檬卡那条');
  assert.ok(css.indexOf('\n.pk-tone {') > css.indexOf('\n.home-card,'), '要排在柠檬卡共用规则后面才压得过');
});
