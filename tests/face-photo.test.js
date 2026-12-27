// 头像圆圈里的照片（js/ui/face-photo.js）：先是字，照片载好才盖上去；坏了、没有、退出的都是字。照片是编的字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photoArrived, photosFrom, putPhoto } from '../js/ui/face-photo.js';
import { avatar, face } from '../js/ui/pocket-sheets.js';
import { cardView, makeCard } from '../js/ui/pocket-card.js';
import { pocketPeople } from '../js/pocket.js';
import { FakeNode, fakeDom, fire } from './helpers/fake-dom.js';
import { P1, member, pocket } from './helpers/pocket-ui.js';
import { attrDark, css, light, mediaDark } from './helpers/css-tokens.js';

const V = (n) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const B64 = '/9j/AAAA';
/** instant：图一放上去就已经载好（重画时浏览器手上还有）。 */
function dom(fn, { photos = {}, instant = () => false, wide = 256 } = {}) {
  const keep = ['document', 'Node', 'matchMedia'].map((k) => [k, globalThis[k]]);
  const d = fakeDom(); const make = d.doc.createElement;
  d.doc.createElement = (t) => { const e = make(t); if (t === 'img') Object.defineProperty(e, 'complete', { get: () => instant() }), Object.defineProperty(e, 'naturalWidth', { get: () => (instant() ? wide : 0) }); return e; };
  Object.assign(globalThis, { document: d.doc, Node: FakeNode, matchMedia: () => ({ matches: false }) });
  photosFrom((v) => photos[v] ?? null);
  try { return fn(d, photos); } finally { photosFrom(() => null); for (const [k, v] of keep) if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
}
const img = (el) => el.querySelector('img');
const who = (o = {}) => ({ name: '假名小明', color: 0, ...o });

test('没放照片 → 只有字，没有多的东西；有版本、照片还没到 → 字，记着在等哪一张', () => dom(({ textOf }) => {
  const a = face(who()); assert.equal(textOf(a), '明'); assert.equal(a.getAttribute('data-av'), null); assert.equal(img(a), null); assert.equal(a.className, 'pk-av pk-c is-0');
  const b = face(who({ av: V(1) })); assert.equal(textOf(b), '明'); assert.equal(b.getAttribute('data-av'), V(1)); assert.equal(img(b), null);
}));

test('有照片：字还在下面，图载好才盖上去；读屏照旧不念圆圈，图也没有字', () => dom(({ textOf }) => {
  const a = face(who({ av: V(1) }), 'is-lg'); const i = img(a);
  assert.ok(i); assert.match(i.src, /^blob:/); assert.equal(i.getAttribute('alt'), ''); assert.equal(textOf(a), '明'); assert.equal(a.getAttribute('aria-hidden'), 'true');
  assert.ok(!a.classList.contains('has-photo'), '还没载好'); fire(i, 'load'); assert.ok(a.classList.contains('has-photo'));
  assert.ok(!a.classList.contains('is-still'), '第一次：淡进来');
}, { photos: { [V(1)]: B64 } }));

test('重画：浏览器手上还有那张 → 马上就在，不再淡一次；同一版本用同一个网址', () => dom(() => {
  const [a, b] = [face(who({ av: V(1) })), face(who({ av: V(1) }))];
  assert.ok(a.classList.contains('has-photo') && a.classList.contains('is-still')); assert.equal(img(a).src, img(b).src);
}, { photos: { [V(1)]: B64 }, instant: () => true }));

test('坏掉的图浏览器也说「载完了」（宽 0）：不能当成好了；网址说清楚是 JPEG', () => dom(() => {
  const real = URL.createObjectURL; const got = []; URL.createObjectURL = (b) => { got.push(b.type, b.size); return real(b); };
  try { const a = face(who({ av: V(9) })); assert.ok(img(a)); assert.ok(!a.classList.contains('has-photo')); assert.deepEqual(got, ['image/jpeg', 6]); } finally { URL.createObjectURL = real; }
}, { photos: { [V(9)]: B64 }, instant: () => true, wide: 0 }));

test('照片坏掉 → 拿掉、看到字；解不开的 base64 也是，不会当掉', () => dom(({ textOf }) => {
  const a = face(who({ av: V(1) })); fire(img(a), 'error'); assert.equal(img(a), null); assert.ok(!a.classList.contains('has-photo')); assert.equal(textOf(a), '明');
  const b = face(who({ av: V(2) })); assert.equal(img(b), null); assert.equal(textOf(b), '明');
}, { photos: { [V(1)]: B64, [V(2)]: '*' } }));

test('照片到了：画面上每一个在等它的圆圈都放上去；已经有的不重放、别人的不动', () => dom((d, photos) => {
  const els = [face(who({ av: V(1) })), face(who({ av: V(1) }), 'is-lg'), face(who({ av: V(2) })), face(who())]; d.doc.body.append(...els);
  photoArrived(V(1)); assert.deepEqual(els.map((e) => !!img(e)), [false, false, false, false], '其实还没有');
  photos[V(1)] = B64; photoArrived(V(1)); assert.deepEqual(els.map((e) => !!img(e)), [true, true, false, false]);
  const first = img(els[0]); photoArrived(V(1)); assert.equal(img(els[0]), first);
}));

test('退出的人：就算带着版本也只有字', () => dom(() => {
  const a = face(who({ av: V(1), left: true })); assert.equal(img(a), null); assert.equal(a.getAttribute('data-av'), null);
  const me = member(1, { me: true }); assert.equal(img(avatar(member(2, { left: true, av: V(1) }), me)), null); assert.ok(img(avatar(member(2, { av: V(1) }), me)));
}, { photos: { [V(1)]: B64 } }));

test('换一张、拿掉：同一个圆圈换掉里面的图，拿掉就剩字；手机里没有了（登出、他退出）就不再给', () => dom(({ textOf }, photos) => {
  const a = face(who({ av: V(1) })); fire(img(a), 'load'); const old = img(a).src;
  putPhoto(a, V(2)); assert.equal(a.getAttribute('data-av'), V(2)); assert.notEqual(img(a).src, old); assert.equal(a.querySelectorAll('img').length, 1); assert.ok(!a.classList.contains('has-photo'), '新的还没载好');
  const kept = img(a); putPhoto(a, V(2)); assert.equal(img(a), kept, '一样的不重放'); putPhoto(a, null); assert.equal(img(a), null); assert.equal(a.getAttribute('data-av'), null); assert.ok(!a.classList.contains('has-photo')); assert.equal(textOf(a), '明');
  delete photos[V(1)]; assert.equal(img(face(who({ av: V(1) }))), null);
}, { photos: { [V(1)]: B64, [V(2)]: '/9j/BBBB' } }));

test('每个地方都带版本：卡上、谁花了多少；重画同一张卡，头像还是同一个节点，换了版本、名字、图示才重建', () => dom(() => {
  const p = (o = {}) => pocket(P1, { members: [member(1, { me: true, spent: null, av: V(1) }), member(2, { av: V(2), ...o })] });
  assert.deepEqual(pocketPeople(p(), [], 'all', false).map((m) => m.av), [V(1), V(2)]);
  const v = (o, q = {}) => cardView({ ...p(o), ...q }, [], { today: '2026-12-22', hidden: false }); assert.deepEqual(v().faces.map((f) => f.av), [V(1), V(2)]);
  const c = makeCard(); c.paint(v()); const heads = () => c.el.querySelectorAll('.pkc-heads .pk-av'); const [one, two] = heads();
  c.paint(v({ spent: 9900 })); assert.equal(heads()[0], one, '金额变了，头像不重建'); assert.equal(heads()[1], two);
  c.paint(v({ av: V(3) })); assert.notEqual(heads()[1], two); assert.equal(heads()[1].getAttribute('data-av'), V(3));
  const now = heads()[0]; c.paint(v({ av: V(3) }, { name: '假家用' })); assert.notEqual(heads()[0], now);
}, { photos: { [V(1)]: B64, [V(2)]: B64, [V(3)]: B64 } }));

test('样式：图盖满圆圈、慢慢淡进来（重画的不淡）；有照片就没有「我」那圈细线；增加对比度照样有边', () => {
  const s = css; const rule = (sel) => { const at = s.indexOf(`\n${sel} {`); assert.ok(at >= 0, sel); return s.slice(at, s.indexOf('}', at)); };
  assert.match(rule('.pk-av'), /position: relative;/);
  const i = rule('[data-av] > img'); for (const x of ['position: absolute', 'inset: 0', 'width: 100%', 'height: 100%', 'border-radius: 50%', 'opacity: 0', 'transition: opacity 200ms ease']) assert.ok(i.includes(x), x);
  assert.match(rule('.has-photo > img'), /opacity: 1;/); assert.match(rule('.is-still > img'), /transition: none;/);
  assert.match(rule('.pk-av.is-me.has-photo'), /box-shadow: none;/);
  assert.ok(s.indexOf('\n.pk-av.is-me.has-photo {') > s.indexOf('\n.pk-av.is-lg.is-me {'), '一样重：写在后面才赢');
  const hc = s.slice(s.indexOf('@media (prefers-contrast: more)')); assert.match(hc, /\.pk-av\.has-photo, \.pk-av\.is-me\.has-photo \{ box-shadow: 0 0 0 1px var\(--ink-2\); \}/, '「我」有照片也要有边：基础那条 .is-me.has-photo 拿掉了线，这里要一样重才赢');
  assert.match(hc, /\.pk-av\.is-md, \.pk-av\.is-md\.is-me\.has-photo \{ box-shadow: 0 0 0 1px var\(--tone-ink-2\); \}/, '卡上那种用卡的线色');
  assert.ok(hc.indexOf('.pk-av.is-md, .pk-av.is-md.is-me.has-photo {') > hc.indexOf('.pk-av.has-photo, .pk-av.is-me.has-photo {'));
});

test('照片边上一圈很淡的细线（白底的照片才看得出是圆的）：盖在照片上面、不挡点按、不占位置；增加对比度不画这条，照旧那圈', () => {
  assert.deepEqual([light, mediaDark, attrDark].map((x) => x['--photo-line']), ['rgba(40, 40, 40, 0.1)', 'rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0.14)']);
  const at = css.indexOf('\n.has-photo::after {'); assert.ok(at > css.indexOf('\n[data-av] > img {'), '写在照片那条后面'); const r = css.slice(at, css.indexOf('}', at));
  for (const x of ['content: ""', 'position: absolute', 'inset: 0', 'border-radius: 50%', 'box-shadow: inset 0 0 0 1px var(--photo-line)', 'pointer-events: none']) assert.ok(r.includes(x), x);
  const hc = css.slice(css.lastIndexOf('@media (prefers-contrast: more)', css.indexOf('.pk-av.has-photo, .pk-av.is-me.has-photo {'))); const no = hc.indexOf('\n  .has-photo::after { display: none; }');
  assert.ok(no > 0 && no < hc.indexOf('\n}'), '写在增加对比度那一块里');
});

test('深色时个人页的卡、Pocket 的卡还是亮的：上面的照片深浅都用浅色那条细线；别的地方照旧跟着换', () => {
  const at = css.indexOf('\n.me-avatar, .pk-av.is-md { --photo-line: '); assert.ok(at > 0); const line = css.slice(at + 1, css.indexOf('\n', at + 1));
  assert.ok(line.startsWith(`.me-avatar, .pk-av.is-md { --photo-line: ${light['--photo-line']}; }`), line);
  assert.equal(css.split('--photo-line: ').length - 1, 4, '浅、深、深，加上卡上这一条');
});

test('照片淡完，下面的底色就拿掉（两个圆叠着，边上会漏出底色，「我」是黑的看得到）；没有 has-photo 就没有这几条，底色自己回来', () => {
  const rule = (sel) => { const at = css.indexOf(`\n${sel} {`); assert.ok(at >= 0, sel); return css.slice(at, css.indexOf('}', at)); };
  assert.match(rule('[data-av].has-photo'), /\{ background-color: transparent; $/, '要比 .me-avatar 重：它写在后面');
  assert.match(rule('.pk-av.is-md'), /padding-box, #FBFCF6 border-box; background-size: 100% 100%;/, '写成 100% 才能等 200 毫秒再换（auto 会马上换）');
  assert.match(rule('.pk-av.is-md.has-photo'), /\{ background-color: #FBFCF6; background-size: 0 0; $/, '卡上那种：外面那圈 2 的边要留着');
  const fade = rule('[data-av] > img').match(/transition: opacity (\d+ms)/)?.[1]; assert.ok(fade, '照片淡进来写的是几毫秒');
  assert.ok(rule('[data-av].has-photo:not(.is-still)').endsWith(`{ transition: background-color 0s ${fade}, background-size 0s ${fade}; `), '等照片淡完才拿掉；重画的马上拿掉');
});
