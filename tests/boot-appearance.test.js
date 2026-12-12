// 第 6 件 Task 2：boot 判定平台后再套一次外观（设计 §5「第一帧就对」：内嵌 script 用网址猜平台，可能猜错）。
// 读 app.js 原文（Node 里不执行 app.js）；比对前先去掉 /* */ 与 // 注释（同 tests/tg-chrome-wiring.test.js:8–10）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8')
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
