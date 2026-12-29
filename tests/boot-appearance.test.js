// 第 6 件 Task 2：boot 再套一次外观（设计 §5「第一帧就对」：内嵌 script 没跑成的话，这里补上）。
// 读 app.js 原文（Node 里不执行 app.js）；比对前先去掉 /* */ 与 // 注释。
// 已知漏洞：行注释里如果出现「斜线接星号」（例如写路径 ui/ 后面接星号），
// 去区块注释的正则会把它当开头，一路吞到下一个星号斜线，中间的程式全被当注释删掉，doesNotMatch 就会空过。
// 所以最后两条护栏检查：去注释后尾端还在；被当成区块注释的多行内容，续行都要以星号开头（真的区块注释才会这样）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const raw = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
const app = raw
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

test('app.js：boot 再套一次 applyAppearance(readAppearance())（不播动效、不传其他参数）', () => {
  assert.match(app, /^import \{[^}]*\breadAppearance\b[^}]*\bapplyAppearance\b[^}]*\} from '\.\/appearance\.js';$/m);
  assert.equal(app.split('applyAppearance(readAppearance());').length, 2);
  assert.doesNotMatch(app, /themeColorFollowsChoice/, 'themeColorFollowsChoice 只给测试用，App 程式不准传');
});

test('app.js：开库超过 1 秒先显示「正在读取…」；Service Worker 先检查支援、注册整段 try', () => {
  assert.match(app, /const db = await whenSlow\(openDatabase\(\), 1000, \(\) => renderLoading\(root, SPLASH_WAIT_TEXT\)\);/);
  const fn = app.slice(app.indexOf('async function registerServiceWorker'), app.indexOf('async function boot()'));
  assert.match(fn, /^async function registerServiceWorker\(\) \{\s*if \(!\('serviceWorker' in navigator\)\) return;/);
  assert.match(fn, /try \{[\s\S]*sw\.register\('sw\.js'[\s\S]*\} catch \(err\) \{/);
});

test('护栏：再套一次在 boot 里开库、第一个 mountLogin(、mountShell( 之前', () => {
  const start = app.indexOf('async function boot() {');
  assert.ok(start >= 0, '找不到 async function boot() {');
  const boot = app.slice(start);
  const at = boot.indexOf("applyAppearance(readAppearance())");
  assert.ok(at >= 0, "boot 里找不到 applyAppearance(readAppearance())");
  const anchors = ['openDatabase(', 'mountLogin(', 'mountShell('];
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
