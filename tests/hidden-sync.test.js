// 眼睛跨页同步（js/ui/hidden-sync.js，设计 §6.4）：首页和卡包页共用同一个 HIDE_KEY，任一处切换，另一处跟着变。
// 前半测模组本身（假 storage，不碰 localStorage）；后半照首页测试惯例读原始码，锁首页的眼睛改走 setHiddenAll、订阅 onHiddenChange。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onHiddenChange, setHiddenAll } from '../js/ui/hidden-sync.js';
import { HIDE_KEY, readHidden } from '../js/ui/home.js';

// 会记下每次写入的假 storage
function countingStorage() {
  const map = new Map();
  const writes = [];
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { writes.push(['set', k, String(v)]); map.set(k, String(v)); },
    removeItem: (k) => { writes.push(['remove', k]); map.delete(k); },
    map, writes,
  };
}

// 订阅者是模组层级的状态：每条测试都在 finally 取消自己的订阅，不留给下一条
test('setHiddenAll：storage 只写一次，两个订阅者都收到同一个值', () => {
  const st = countingStorage();
  const a = [];
  const b = [];
  const offA = onHiddenChange((v) => a.push(v));
  const offB = onHiddenChange((v) => b.push(v));
  try {
    setHiddenAll(st, true);
    assert.deepEqual(st.writes, [['set', HIDE_KEY, '1']]);
    assert.deepEqual(a, [true]);
    assert.deepEqual(b, [true]);
    setHiddenAll(st, false);
    assert.deepEqual(st.writes, [['set', HIDE_KEY, '1'], ['remove', HIDE_KEY]]);
    assert.deepEqual(a, [true, false]);
    assert.deepEqual(b, [true, false]);
  } finally {
    offA();
    offB();
  }
});

test('setHiddenAll：先写 storage 再通知（订阅者收到时读得到新值）', () => {
  const st = countingStorage();
  const seen = [];
  const off = onHiddenChange((v) => seen.push([v, readHidden(st), st.writes.length]));
  try {
    setHiddenAll(st, true);
    setHiddenAll(st, false);
    assert.deepEqual(seen, [[true, true, 1], [false, false, 2]]);
  } finally {
    off();
  }
});

test('onHiddenChange：取消订阅后收不到，其他订阅者照收；没有订阅者也照写 storage', () => {
  const st = countingStorage();
  const a = [];
  const b = [];
  const offA = onHiddenChange((v) => a.push(v));
  const offB = onHiddenChange((v) => b.push(v));
  try {
    setHiddenAll(st, true);
    offA();
    setHiddenAll(st, false);
    assert.deepEqual(a, [true]);
    assert.deepEqual(b, [true, false]);
    offB();
    setHiddenAll(st, true);
    assert.deepEqual(b, [true, false]);
    assert.equal(st.writes.length, 3);
    assert.equal(readHidden(st), true);
  } finally {
    offA();
    offB();
  }
});

test('setHiddenAll：一个订阅者丢错，后面的订阅者照收（不会有一页还露出金额）；错误交给 console.error', (t) => {
  const errors = [];
  t.mock.method(console, 'error', (e) => { errors.push(e); });   // 接住刻意造的错误，不印出来
  const st = countingStorage();
  const got = [];
  const boom = new Error('订阅者坏掉');
  const offBad = onHiddenChange(() => { throw boom; });
  const offGood = onHiddenChange((v) => got.push(v));
  try {
    assert.doesNotThrow(() => setHiddenAll(st, true));
    assert.deepEqual(got, [true]);
    assert.deepEqual(errors, [boom]);
    assert.equal(st.writes.length, 1);
  } finally {
    offBad();
    offGood();
  }
});

// ---- 原始码：拿掉 /* */ 与 // 注释（home.js 的字串里没有 // 与 /*）：只在注释里提到不能过 ----
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
const homeJs = stripComments(readFileSync(new URL('../js/ui/home.js', import.meta.url), 'utf8'));
const syncJs = stripComments(readFileSync(new URL('../js/ui/hidden-sync.js', import.meta.url), 'utf8'));
const slice = (s, from, to) => {
  const a = s.indexOf(from);
  assert.ok(a >= 0, `找不到 ${from}`);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, `找不到 ${to}`);
  return s.slice(a, b);
};
const count = (s, sub) => s.split(sub).length - 1;

test('home.js：眼睛按钮改成 setHiddenAll(storage, !hidden)，不再直接呼叫 setHidden', () => {
  assert.match(homeJs, /import \{ onHiddenChange, setHiddenAll \} from '\.\/hidden-sync\.js';/);
  const eye = slice(homeJs, 'const eyeBtn = h(\'button\', {', '});');
  assert.match(eye, /on: \{ click: \(\) => setHiddenAll\(storage, !hidden\) \},/);
  assert.equal(count(homeJs, 'setHidden(!hidden)'), 0, '眼睛按钮只走 setHiddenAll（首页再由订阅收到）');
});

test('home.js：setHidden 里不再直接 writeHidden；home.js 只剩 writeHidden 的定义（写入一律经 setHiddenAll）', () => {
  const sh = slice(homeJs, 'function setHidden(next) {', 'function floatUp(tx) {');
  assert.ok(!/writeHidden\(/.test(sh), 'setHidden 不写 storage');
  assert.match(sh, /paintCard\(false\);/);   // 收到时做的事照旧（旧测试另外锁停动画、飘字、圆环）
  assert.equal(count(homeJs, 'writeHidden('), 1, '只剩 export function writeHidden( 那一处');
  assert.match(homeJs, /export function writeHidden\(storage, hidden\) \{/);
});

test('home.js：首页订阅 onHiddenChange 一次，收到就照 setHidden 做（停动画、拿掉飘字、paintCard(false)）', () => {
  const mount = homeJs.slice(homeJs.indexOf('export function mountHome('));
  assert.ok(mount.length > 0, '找不到 mountHome');
  assert.match(mount, /onHiddenChange\(\(next\) => setHidden\(next\)\);/);
  assert.equal(count(homeJs, 'onHiddenChange('), 1, '只订阅一次（订两次会重画两次）');
});

test('hidden-sync.js：用 home.js 的 writeHidden（HIDE_KEY、存取方式不搬、不另写一份）', () => {
  assert.match(syncJs, /import \{ writeHidden \} from '\.\/home\.js';/);
  assert.ok(!/HIDE_KEY|hideAmounts|setItem|removeItem|localStorage/.test(syncJs), '存取只在 home.js 一处');
  assert.equal(count(syncJs, 'writeHidden(storage, hidden);'), 1, 'storage 只写一次');
});
