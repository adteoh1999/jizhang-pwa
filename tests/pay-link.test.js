// 付款通知（v5.1）：点通知进来的网址（js/pay-link.js）。只认自己写的那几种，Telegram 的 #tgWebAppData 不碰。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePayLink, watchPayLinks } from '../js/pay-link.js';

const ID = '66666666-6666-4666-8666-66666666abcd';

test('认得的写法：记好的、油站、要先问的、记一笔（没金额、有金额、收入）', () => {
  assert.deepEqual(parsePayLink(`#tx=${ID}`), { open: 'tx', id: ID, hold: false });
  assert.deepEqual(parsePayLink(`#tx=${ID}&hold`), { open: 'tx', id: ID, hold: true });
  assert.deepEqual(parsePayLink(`#ask=${ID}`), { open: 'ask', id: ID });
  assert.deepEqual(parsePayLink('#add'), { open: 'add', amountMinor: null, kind: 'expense' });
  assert.deepEqual(parsePayLink('#add=1640'), { open: 'add', amountMinor: 1640, kind: 'expense' });
  assert.deepEqual(parsePayLink('#add=1640&in'), { open: 'add', amountMinor: 1640, kind: 'income' });
  assert.deepEqual(parsePayLink('#add=9999999999'), { open: 'add', amountMinor: 9999999999, kind: 'expense' }, 'App 收的最大金额');
});

test('其他一律不理：Telegram 的、乱写的、编号不对、金额 0、太大、小数、负数', () => {
  for (const hash of ['', '#', undefined, null, '#tgWebAppData=x&tgWebAppVersion=8', `#tgWebAppData=x&tx=${ID}`, `#x#tx=${ID}`, `#x#ask=${ID}`, '#home', `tx=${ID}`, `#TX=${ID}`, `#tx=${ID.toUpperCase()}`,
    '#tx=', '#tx=1', `#tx=${ID}0`, `#tx=${ID}&hold=1`, `#tx=${ID}&hold&in`, `#tx=${ID}\n`, `#ask=${ID}&hold`, '#ask=', '#add=', '#add=0', '#add=0100', '#add=16.40', '#add=-5', '#add=1640&hold', '#add&in', '#add=1e5']) {
    assert.equal(parsePayLink(hash), null, String(hash));
  }
});

test('金额大到这里不收：照样打开「记一笔」，只是不填', () => {
  assert.deepEqual(parsePayLink('#add=10000000000'), { open: 'add', amountMinor: null, kind: 'expense' });
  assert.deepEqual(parsePayLink('#add=99999999999&in'), { open: 'add', amountMinor: null, kind: 'income' });
});

test('推送写的网址，这里都认得（同一份写法）', () => {
  const src = readFileSync(new URL('../supabase/functions/auto-notify/index.ts', import.meta.url), 'utf8');
  const kinds = [...new Set([...src.matchAll(/[`'](#(?:tx|ask|add)\b[^`']*)[`']/g)].map((m) => m[1]))];
  assert.ok(kinds.length >= 4, kinds.join(' '));
  assert.match(src, /\$\{miss\.to\}&in`/, '收入那种：接在金额后面');
  for (const k of kinds) {
    for (const hold of ['&hold', '']) {
      const hash = k.replace("${hold ? '&hold' : ''}", hold).replace(/\$\{hold \? $/, hold).replace(/\$\{[^}]*(?:id)\}/, ID).replace(/\$\{[^}]*[mM]inor[^}]*\}/, '1640');
      assert.ok(!hash.includes('$'), `没换掉：${hash}`);
      assert.notEqual(parsePayLink(hash), null, hash);
    }
  }
});

function fakeWin(hash) {
  const on = {};
  const listen = (t) => ({ addEventListener: (name, fn) => { (on[`${t}:${name}`] ??= []).push(fn); } });
  const win = {
    location: { hash, pathname: '/', search: '?tab=cards' },
    history: { state: { keep: 1 }, urls: [], replaceState(state, _, url) { this.urls.push([state, url]); win.location.hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; } },
    document: { hidden: false, ...listen('doc') },
    ...listen('win'),
  };
  win.fire = (name) => { for (const fn of on[name] ?? []) fn({}); };
  return win;
}

test('开 App 时网址带着 → 马上打开一次，网址清干净（问号后面那段留着）；之后回前景不会再开', () => {
  const win = fakeWin(`#ask=${ID}`);
  const opened = [];
  watchPayLinks({ win, open: (l) => opened.push(l) });
  assert.deepEqual(opened, [{ open: 'ask', id: ID }]);
  assert.deepEqual(win.history.urls, [[{ keep: 1 }, '/?tab=cards']]);
  for (const e of ['win:hashchange', 'win:pageshow', 'doc:visibilitychange']) win.fire(e);
  assert.equal(opened.length, 1);
});

test('App 开着时点通知：网址换了、回前景、从快取回来，都会打开；同一则再点一次也会', () => {
  for (const e of ['win:hashchange', 'win:pageshow', 'win:focus', 'doc:visibilitychange']) {
    const win = fakeWin('');
    const opened = [];
    watchPayLinks({ win, open: (l) => opened.push(l.id) });
    assert.equal(opened.length, 0);
    for (let i = 1; i <= 2; i += 1) {
      win.location.hash = `#tx=${ID}`;
      win.fire(e);
      assert.equal(opened.length, i, e);
      assert.equal(win.location.hash, '');
    }
  }
});

test('画面收到背景的那一下不打开，回来才打开', () => {
  const win = fakeWin('');
  const opened = [];
  watchPayLinks({ win, open: (l) => opened.push(l) });
  win.location.hash = '#add';
  win.document.hidden = true;
  win.fire('doc:visibilitychange');
  assert.equal(opened.length, 0);
  win.document.hidden = false;
  win.fire('doc:visibilitychange');
  assert.equal(opened.length, 1);
});

test('不是我们的网址：不打开、也不动它（Telegram 的登录资料在那里）', () => {
  const win = fakeWin('#tgWebAppData=abc');
  let n = 0;
  watchPayLinks({ win, open: () => { n += 1; } });
  win.fire('win:hashchange');
  assert.equal(n, 0);
  assert.equal(win.location.hash, '#tgWebAppData=abc');
  assert.equal(win.history.urls.length, 0);
});

test('阻挡画面出现过：不打开，但网址照样清掉', () => {
  const win = fakeWin(`#tx=${ID}`);
  let n = 0;
  watchPayLinks({ win, open: () => { n += 1; }, stopped: () => true });
  assert.equal(n, 0);
  assert.equal(win.location.hash, '');
});

test('打开时出错：不连累开机，只记哪一种；网址已经清掉，不会每次回前景都再错一次', (t) => {
  const logs = [];
  t.mock.method(console, 'warn', (...a) => logs.push(a.join(' ')));
  const win = fakeWin(`#tx=${ID}`);
  let n = 0;
  watchPayLinks({ win, open: () => { n += 1; throw new TypeError('假的'); } });
  win.fire('doc:visibilitychange');
  assert.equal(win.location.hash, '');
  assert.equal(n, 1);
  assert.deepEqual(logs, ['[pay-link] 打不开：TypeError']);
});

test('sw.js 的离线清单有 pay-link.js', () => {
  assert.match(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), /^ {2}'\.\/js\/pay-link\.js',$/m);
});
