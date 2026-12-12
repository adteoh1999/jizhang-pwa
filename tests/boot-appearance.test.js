// 第 6 件 Task 2：boot 判定平台后再套一次外观（设计 §5「第一帧就对」：内嵌 script 用网址猜平台，可能猜错）。
// 读 app.js 原文（Node 里不执行 app.js）；比对前先去掉 /* */ 与 // 注释（同 tests/tg-chrome-wiring.test.js:8–10）。
// 已知漏洞（Task 2 在 tg-chrome.js:4 抓到）：行注释里如果出现「斜线接星号」（例如写路径 ui/ 后面接星号），
// 去区块注释的正则会把它当开头，一路吞到下一个星号斜线，中间的程式全被当注释删掉，doesNotMatch 就会空过。
// 所以最后两条护栏检查：去注释后尾端还在；被当成区块注释的多行内容，续行都要以星号开头（真的区块注释才会这样）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const raw = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
const app = raw
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

test("app.js：Telegram 路在 installTgChrome( 之前先 setTgAppearance(readAppearance('telegram'))", () => {
  // setTgAppearance 另起一行 import（tg-chrome-wiring.test.js:25 逐字锁旧的那行，不准动）
  assert.match(app, /^import \{ installTgChrome, setPageBack \} from '\.\/tg-chrome\.js';$/m);
  assert.match(app, /^import \{ setTgAppearance \} from '\.\/tg-chrome\.js';$/m);
  assert.match(app, /^import \{[^}]*\breadAppearance\b[^}]*\} from '\.\/appearance\.js';$/m);

  const a = app.indexOf('detectTelegram().then((t) => {');
  const b = app.indexOf('installTgChrome(t.webApp', a);
  assert.ok(a >= 0 && b > a, '找不到 detectTelegram().then 里装 tg-chrome 的地方（锚点改名了？）');
  const c = app.indexOf("t.mode === 'telegram'", a);
  assert.ok(c > a && c < b, "装 tg-chrome 前要先判断 t.mode === 'telegram'");
  const branch = app.slice(c, b);
  assert.match(branch, /setTgAppearance\(readAppearance\('telegram'\)\);/, '要在 installTgChrome( 之前');
  assert.doesNotMatch(branch, /\}/, "要在同一个 Telegram 分支里（从 t.mode === 'telegram' 到 installTgChrome( 之间没有结束的大括号）");
});

test("app.js：判定是 PWA 之后再套一次 applyAppearance(readAppearance('pwa'))（不播动效、不传其他参数）", () => {
  assert.match(app, /^import \{[^}]*\bapplyAppearance\b[^}]*\} from '\.\/appearance\.js';$/m);
  assert.match(app, /if \((?:t|tg)\.mode === 'pwa'\) \{?\s*applyAppearance\(readAppearance\('pwa'\)\);/);
  assert.doesNotMatch(app, /themeColorFollowsChoice/, 'themeColorFollowsChoice 只给测试用，App 程式不准传');
});

// 审核修正第 1 回合（Minor 4）。renderLoading( 不当锚点：boot 里唯一的 renderLoading( 是 Promise.all 那行 whenSlow 的回呼，
// 文字上一定在 detectTelegram().then 前面（tg-chrome-wiring.test.js:27 逐字锁那一行），见 task-2-report.md 第 1 回合。
test('护栏：PWA 的再套一次在 boot 里第一个 mountLogin(、mountShell( 之前', () => {
  const start = app.indexOf('async function boot() {');
  assert.ok(start >= 0, '找不到 async function boot() {');
  const boot = app.slice(start);
  const at = boot.indexOf("applyAppearance(readAppearance('pwa'))");
  assert.ok(at >= 0, "boot 里找不到 applyAppearance(readAppearance('pwa'))");
  const anchors = ['mountLogin(', 'mountShell('];
  for (const anchor of anchors) assert.ok(boot.indexOf(anchor) >= 0, `boot 里找不到 ${anchor}`);
  // 一次列出所有排在它前面的锚点（变异时看得出每个锚点都有在检查）
  assert.deepEqual(anchors.filter((anchor) => boot.indexOf(anchor) < at), [], '再套一次要在这些呼叫之前');
});

test('护栏：去注释没有吞掉程式（尾端 boot().then( 还在；多行的区块注释续行都以星号开头）', () => {
  const tail = 'boot().then(() => registerServiceWorker());';
  assert.equal(raw.split(tail).length - 1, 1, `app.js 原文里 ${tail} 要刚好 1 次`);
  assert.ok(app.includes(tail), '去注释后找不到尾端：有一段程式被当成区块注释吞掉了');
  for (const block of raw.match(/\/\*[\s\S]*?\*\//g) ?? []) {
    for (const line of block.split('\n').slice(1)) {
      assert.match(line, /^\s*\*/, `这段会被当成区块注释删掉，但续行不像注释：${line.trim().slice(0, 60)}`);
    }
  }
});
