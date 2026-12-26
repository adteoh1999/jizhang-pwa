// Pocket 名字配图示（设计档 icons.json；v5.3）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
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

test('离线清单有这个档；不用旧手机没有的写法（往回看的正则）', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.ok(read('../sw.js').includes("'./js/pocket-icon.js'"));
  assert.ok(!read('../js/pocket-icon.js').includes('(?<'));
});
