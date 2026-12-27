// Pocket 名字配图示（设计档 icons.json；v5.3）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pocketIcon } from '../js/pocket-icon.js';
import { ICON_DATA, CATEGORY_ICON_CHOICES, TAB_ICON_DATA } from '../js/ui/icons.js';

test('名字里有那个字就配那个图示；从上到下第一个对上的就用', () => {
  const cases = {
    travel: ['日本旅行', '出去玩', '周末去怡保', '机票酒店', '国庆出国', 'Trip', '2026 holiday', 'KL trip2026'],
    gift: ['小美生日', '婚礼', '新年红包', '生日餐', 'Birthday dinner'],
    transport: ['停车', '一起打油', '车', 'Car', 'car wash', 'Petrol'],
    food: ['周末聚餐', '火锅', '办公室咖啡', '吃吃吃', 'makan', 'Lunch club'],
    shopping: ['超市', '一起买', 'Shopping'],
    bills: ['水电', '网费', 'Bill'],
    house: ['家庭日用', '家用', '房租', '宿舍', 'Home', 'rent'],
    wallet: ['哈哈', 'Pocket', 'ABC', '123', '🙂'],
  };
  for (const [want, names] of Object.entries(cases)) for (const n of names) assert.equal(pocketIcon(n), want, n);
});

test('旅行排在吃的前面，礼物排在吃的前面，吃的排在家的前面', () => {
  assert.equal(pocketIcon('日本火锅'), 'travel');
  assert.equal(pocketIcon('生日火锅'), 'gift');
  assert.equal(pocketIcon('家里吃饭'), 'food');
});

test('英文要整个字对上：Daycare 不是车、Parent 不是房租、Homework 不是家', () => {
  for (const n of ['Daycare', 'Parents', 'Homework', 'Billy', 'Triple A', 'Gifted']) assert.equal(pocketIcon(n), 'wallet', n);
});

test('配得到的图示都有画；新的三个（卡包、邀请、TNG）不进分类图标的选单；卡包跟导航那个是同一组线', () => {
  for (const n of ['travel', 'gift', 'transport', 'food', 'shopping', 'bills', 'house', 'wallet', 'invite', 'tng']) assert.ok(ICON_DATA[n]?.length > 0, n);
  for (const n of ['wallet', 'invite', 'tng']) assert.ok(!CATEGORY_ICON_CHOICES.includes(n), n);
  assert.deepEqual([...ICON_DATA.wallet], [...TAB_ICON_DATA['tab-cards'].line]);
});

test('飞机是设计档 icons.json 那个，整个 App 只有这一种', () => {
  assert.deepEqual([...ICON_DATA.travel], ['M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z']);
});

test('飞机是 Lucide 的（ISC）：授权全文逐字跟官方仓库一样，图示那一行写着来源和授权档在哪', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url));
  assert.equal(createHash('sha256').update(read('../licenses/Lucide-LICENSE.txt')).digest('hex'), 'b495047bd93a9b06913511076f504daba17d5bbeb3e0650f3bb53a4220329c57');
  const lines = read('../js/ui/icons.js').toString().split('\n'); const at = lines.findIndex((l) => l.startsWith('  travel: ['));
  for (const w of ['Lucide', 'plane', 'ISC', 'github.com/lucide-icons/lucide', 'licenses/Lucide-LICENSE.txt']) assert.ok(lines[at].includes(w), w);
});

test('TNG 三个字分开：T 跟 N、N 跟 G 中间一样宽，三个字一样高，没有画出格子', () => {
  // 每条线转弯、开头、结尾的点（弧线最左最右都刚好是一个点）；线宽 2，两边各多 1
  const ends = (d) => { let x = 0, y = 0; const out = []; for (const [, c, rest] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) { const n = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number); const rel = c === c.toLowerCase(), C = c.toUpperCase(); const step = { M: 2, L: 2, H: 1, V: 1, A: 7 }[C]; assert.ok(step, `这里不认得 ${c}`); for (let i = 0; i < n.length; i += step) { const p = n.slice(i, i + step); const nx = C === 'V' ? null : p[C === 'A' ? 5 : 0], ny = C === 'H' ? null : p[C === 'A' ? 6 : C === 'V' ? 0 : 1]; if (nx !== null) x = rel ? x + nx : nx; if (ny !== null) y = rel ? y + ny : ny; out.push([x, y]); } } return out; };
  const [bar, stem, n, g] = ICON_DATA.tng; assert.equal(ICON_DATA.tng.length, 4);
  const box = (...ds) => { const p = ds.flatMap(ends); const xs = p.map(([x]) => x), ys = p.map(([, y]) => y); return { l: Math.min(...xs) - 1, r: Math.max(...xs) + 1, t: Math.min(...ys) - 1, b: Math.max(...ys) + 1 }; };
  const T = box(bar, stem), N = box(n), G = box(g); const one = N.l - T.r, two = G.l - N.r;
  assert.ok(Math.abs(one - two) < 0.01, `T–N ${one}、N–G ${two}`); assert.ok(one >= 1.6, `太近：${one}`);
  assert.ok(T.l >= 0 && G.r <= 24); assert.ok(Math.abs(T.t - N.t) < 0.01 && Math.abs(T.b - N.b) < 0.01);
  assert.ok(g.includes('A2.4 2.4') && Math.abs(ends(g)[1][1] - 2.4 - 1 - N.t) < 0.01 && Math.abs(ends(g)[2][1] + 2.4 + 1 - N.b) < 0.01, 'G 的圆头刚好碰到上下两条线');
});

test('离线清单有这个档；不用旧手机没有的写法（往回看的正则）', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.ok(read('../sw.js').includes("'./js/pocket-icon.js'"));
  assert.ok(!read('../js/pocket-icon.js').includes('(?<'));
});
