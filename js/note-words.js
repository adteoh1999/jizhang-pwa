// 内建的字 → 内建分类编号（v6.0）：他自己的关键词、以前的账都没有才看这里，再没有才问 AI。用 | 隔开。
export const WORDS = {
  food: '早餐|午餐|晚餐|宵夜|下午茶|吃饭|早饭|午饭|晚饭|点心|面包|蛋糕|水果|榴梿|火锅|烧烤|自助餐|咖啡|奶茶|喝茶|饮料|外卖|餐厅|breakfast|lunch|dinner|supper|brunch|makan|food|cafe|restaurant|restoran|kopitiam|mamak|kopi|coffee|teh|tea|milo|roti|nasi|mee|laksa|satay|rice|noodle|noodles|burger|pizza|steamboat|bbq|bakery|bread|cake|durian|zus|starbucks|luckin|tealive|chagee|gigi coffee|mcd|mcdonald|mcdonalds|kfc|texas chicken|subway|domino|dominos|pizza hut|sushi|secret recipe|old town|oldtown|foodpanda|grabfood|shopeefood',
  transport: '打油|加油|汽油|停车|停车费|过路费|打车|的士|巴士|火车|洗车|修车|换轮胎|轮胎|机票|petrol|minyak|ron95|ron97|diesel|toll|parking|grab|taxi|bus|mrt|lrt|ktm|monorail|rapidkl|ets|car wash|tyre|tayar|flight|airasia|shell|petronas|petron|caltex|bhp|bhpetrol',
  shopping: '买菜|巴刹|菜市场|超市|杂货|衣服|裤子|裙子|鞋|包包|化妆品|家具|shirt|shirts|shoes|dress|bag|groceries|grocery|supermarket|pasar|shopee|lazada|tiktok|shein|taobao|淘宝|aeon|lotus|lotuss|giant|speedmart|99 speedmart|econsave|mydin|jaya grocer|village grocer|watsons|guardian|uniqlo|h&m|padini|mr diy|mr.diy|ikea|daiso|decathlon',
  bills: '水电|电费|水费|网费|上网费|电话费|话费|房租|租金|保险|管理费|路税|rent|insurance|bill|bills|electricity|water bill|internet|wifi|topup|top up|tnb|tenaga|air selangor|indah water|unifi|maxis|celcom|digi|celcomdigi|u mobile|umobile|hotlink|yes 5g|astro',
  fun: '电影|看戏|唱歌|游戏|演唱会|门票|旅行|酒店|movie|movies|cinema|ktv|karaoke|game|games|steam|concert|hotel|netflix|spotify|youtube|disney|apple music|gsc|tgv',
  salary: '工资|薪水|薪资|salary|gaji',
  bonus: '花红|奖金|bonus',
};
/** 上面都没中，看名字最后一个字：鸡饭、拉面、肉骨茶算；面试、茶几不算。 */
export const LAST_CHAR = { food: '饭面粥汤茶鸡鱼', bills: '税' };
