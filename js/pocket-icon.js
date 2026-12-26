// Pocket 的图示：看名字里有什么字，从上到下第一个对上的就用，都没有就是卡包（v5.3，设计档 icons.json）。不存、不让人选。
const RULES = [
  ['travel', ['旅行', '旅游', '出国', '机票', '酒店', '民宿', '度假', '海边', '看海', '出去玩', '露营', 'trip', 'travel', 'holiday',
    '日本', '东京', '大阪', '京都', '泰国', '曼谷', '合艾', '韩国', '首尔', '台湾', '台北', '香港', '新加坡', '越南', '印尼', '巴厘岛',
    '槟城', '马六甲', '怡保', '云顶', '金马仑', '沙巴', '兰卡威']],
  ['gift', ['生日', '礼物', '婚礼', '结婚', '圣诞', '新年', '满月', '红包', 'birthday', 'gift', 'wedding']],
  ['transport', ['车', '汽油', '打油', '停车', '过路费', 'car', 'petrol']],
  ['food', ['吃', '餐', '饭', '火锅', '烧烤', '零食', '宵夜', '咖啡', 'makan', 'food', 'dinner', 'lunch']],
  ['shopping', ['购物', '买', '超市', 'shopping']],
  ['bills', ['水电', '水费', '电费', '网费', '电话费', '账单', 'bill']],
  ['house', ['家用', '家庭', '家里', '我家', '新家', '搬家', '房', '租', '宿舍', '装修', 'home', 'rent']],
];
const ENGLISH = /^[a-z]+$/;

/** 名字 → js/ui/icons.js 的图示名。英文不分大小写、要整个字才算（Daycare 不是车）。 */
export function pocketIcon(name) {
  const words = name.toLowerCase().split(/[^a-z]+/);
  const hit = RULES.find(([, list]) => list.some((w) => (ENGLISH.test(w) ? words.includes(w) : name.includes(w))));
  return hit ? hit[0] : 'wallet';
}
