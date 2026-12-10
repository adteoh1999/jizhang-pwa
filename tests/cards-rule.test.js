// 卡片的到期规则只准一份（Task 18b，主控 23:0x 裁定）：js/cards.js export RULE_FIELDS／ruleOf／sameRule，
// store.js（撤销「我还了」「改回还没还」前核对规则没变）与卡包页 cards-page.js（「过期才按」的集合：规则变了就拿掉）都 import 这一份，
// 自己不再另写。行为（改规则 → 按钮马上回来）在 tests/card-pay.test.js「18b…」那几条。
// 用命名空间取：还没 export 时测试照样载入、在断言红（不会整档载入失败）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as cardsModel from '../js/cards.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// 去掉 /* */ 与整行、行尾的 // 注释（网址里的 // 前面是冒号，不算）
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');

const CARD = Object.freeze({
  id: 'c-1', name: 'Maybank', type: '信用卡', due_kind: 'monthly', due_month: null, due_day: 15,
  paid_through: '2026-11', start_on: '2026-01-01', amount_minor: 125000, note: '',
});

test('js/cards.js：RULE_FIELDS＝到期规则四栏（due_kind、due_month、due_day、start_on），冻结', () => {
  assert.deepEqual(cardsModel.RULE_FIELDS, ['due_kind', 'due_month', 'due_day', 'start_on']);
  assert.ok(Object.isFrozen(cardsModel.RULE_FIELDS));
});

test('js/cards.js：ruleOf 只取四栏（缺的当 null）、回冻结的新物件；sameRule 四栏都一样才 true，其他栏位不管', () => {
  const { ruleOf, sameRule } = cardsModel;
  assert.equal(typeof ruleOf, 'function');
  assert.equal(typeof sameRule, 'function');
  const rule = ruleOf(CARD);
  assert.deepEqual(rule, { due_kind: 'monthly', due_month: null, due_day: 15, start_on: '2026-01-01' });
  assert.ok(Object.isFrozen(rule));
  assert.deepEqual(ruleOf({ due_kind: 'none' }), { due_kind: 'none', due_month: null, due_day: null, start_on: null }, '缺的栏位当 null');
  assert.equal(sameRule(CARD, rule), true);
  // 名称、金额、备注、已还到哪期变了：规则照样一样
  assert.equal(sameRule({ ...CARD, name: 'Maybank Visa', amount_minor: 99900, note: '新', paid_through: '2026-12' }, rule), true);
  // 四栏任一栏变了：不一样
  for (const [k, v] of [['due_kind', 'yearly'], ['due_month', 12], ['due_day', 20], ['start_on', '2026-12-18']]) {
    assert.equal(sameRule({ ...CARD, [k]: v }, rule), false, k);
  }
  // 缺栏位与 null 当成一样（同 ruleOf）
  const { due_month: _drop, ...noMonth } = CARD;
  assert.equal(sameRule(noMonth, rule), true, '缺 due_month＝null');
});

test('读原始码：store.js 与 cards-page.js 都从 js/cards.js import ruleOf、sameRule；js/ 底下只有 cards.js 定义 RULE_FIELDS／ruleOf／sameRule', () => {
  const store = noComments(read('js/store.js'));
  const page = noComments(read('js/ui/cards-page.js'));
  // 用 ok(test) 不用 match：失败时不把整份原始码印出来
  assert.ok(/\nimport \{[^}]*\bruleOf\b[^}]*\} from '\.\/cards\.js';/.test(store), 'store.js 要 import ruleOf');
  assert.ok(/\nimport \{[^}]*\bsameRule\b[^}]*\} from '\.\/cards\.js';/.test(store), 'store.js 要 import sameRule');
  assert.ok(/\nimport \{[^}]*\bruleOf\b[^}]*\} from '\.\.\/cards\.js';/.test(page), 'cards-page.js 要 import ruleOf');
  assert.ok(/\nimport \{[^}]*\bsameRule\b[^}]*\} from '\.\.\/cards\.js';/.test(page), 'cards-page.js 要 import sameRule');
  // 定义＝const／let／var／function 宣告这三个名字（量法先试：宣告抓得到、呼叫与 import 不算）
  const DEF = /\b(?:const|let|var|function)\s+(RULE_FIELDS|ruleOf|sameRule)\b/g;
  const defs = (src) => [...src.matchAll(DEF)].map((m) => m[1]);
  assert.deepEqual(defs('const RULE_FIELDS = [];\nfunction ruleOf(c) {}\nexport const sameRule = () => 1;'), ['RULE_FIELDS', 'ruleOf', 'sameRule']);
  assert.deepEqual(defs("import { ruleOf, sameRule } from './cards.js';\nsameRule(card, ruleOf(card));"), []);
  const root = new URL('../js/', import.meta.url);
  const files = readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.js')).sort();
  for (const f of ['cards.js', 'store.js', 'ui/cards-page.js']) assert.ok(files.includes(f), `没扫到 ${f}（共 ${files.length} 个档）`);
  const found = [];
  for (const f of files) for (const name of defs(noComments(readFileSync(new URL(f, root), 'utf8')))) found.push(`${f}:${name}`);
  assert.deepEqual(found.sort(), ['cards.js:RULE_FIELDS', 'cards.js:ruleOf', 'cards.js:sameRule']);
});
