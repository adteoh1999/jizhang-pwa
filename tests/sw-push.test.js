// sw.js 的 push、notificationclick：用 node:vm 跑整份 sw.js（假 self、caches、clients、registration），派假事件。
// 服务器送的声明式推送格式：supabase/functions/_shared/push.ts 的 pushDeclarative
//   {"web_push":8030,"notification":{"title","body","navigate","lang":"zh-CN","tag"}}
// 声明式推送交给服务工作线程时带 event.notification，Safari 已经显示了，sw.js 直接 return，不再叫 showNotification。
// 其他任何推送一定要显示一则（看不懂的就显示通用那则），不然 Safari 会收回推送权限。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://app.jizhang.test';
const CARDS = `${ORIGIN}/?tab=cards`;
const GENERIC = { title: '记账有新提醒', options: { data: { url: './' } } };

// vm 里建的物件原型跟这边不同，deepStrictEqual 会因原型不同而不等：先抄成这边的一般物件（保留值是 undefined 的键）
const plain = (v) => {
  if (Array.isArray(v)) return Array.from(v, plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
};

// windows：每个视窗的 focus 是 'ok'／'reject'／'throw'，navigate 是 'ok'／'reject'
// show：第 i 次 showNotification 的结果 'ok'／'reject'／'throw'（没写的都是 'ok'）；不管成功失败都先记进 shown
// matchAllFails：clients.matchAll 回 reject
function load({ windows = [], show = [], matchAllFails = false } = {}) {
  const listeners = {};
  const log = [];
  const shown = [];
  const matchAllArgs = [];
  const wins = windows.map((spec, i) => {
    const w = {
      focus() {
        log.push(`focus win${i}`);
        if (spec.focus === 'throw') throw new TypeError('假的：focus 同步丢错');
        return spec.focus === 'reject' ? Promise.reject(new TypeError('假的：不准切换视窗')) : Promise.resolve(w);
      },
      navigate(url) {
        log.push(`navigate win${i} ${url}`);
        return spec.navigate === 'reject' ? Promise.reject(new TypeError('假的：视窗没被这个 worker 控制')) : Promise.resolve(w);
      },
    };
    return w;
  });
  const g = {
    URL,
    console,
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    skipWaiting() { log.push('skipWaiting'); },
    caches: {
      open() { return Promise.reject(new Error('这个测试不该开快取')); },
      keys() { return Promise.resolve([]); },
      delete() { return Promise.resolve(true); },
    },
    registration: {
      showNotification(title, options) {
        const how = show[shown.length] || 'ok';
        shown.push({ title, options: plain(options) });
        if (how === 'throw') throw new TypeError('假的：showNotification 同步丢错');
        return how === 'reject' ? Promise.reject(new TypeError('假的：显示不了')) : Promise.resolve();
      },
    },
    clients: {
      matchAll(opts) {
        log.push('matchAll');
        matchAllArgs.push(plain(opts));
        return matchAllFails ? Promise.reject(new TypeError('假的：找不到视窗')) : Promise.resolve(wins);
      },
      openWindow(url) {
        log.push(`open ${url}`);
        return Promise.resolve(null);
      },
      claim() { return Promise.resolve(); },
    },
  };
  g.self = g;
  vm.createContext(g);
  vm.runInContext(SRC, g, { filename: 'sw.js' });
  const only = (type) => {
    const fns = listeners[type] || [];
    assert.equal(fns.length, 1, `${type} 监听要刚好一个（现在 ${fns.length} 个）`);
    return fns[0];
  };
  return { listeners, log, shown, matchAllArgs, only };
}

// 照浏览器：waitUntil 只能在派发事件的当下叫（派发结束后再叫会丢错）
async function fire(handler, fields) {
  const waits = [];
  let live = true;
  const event = {
    ...fields,
    waitUntil(p) {
      if (!live) throw new Error('派发结束后才叫 waitUntil');
      waits.push(p);
    },
  };
  handler(event);
  live = false;
  const settled = await Promise.allSettled(waits);
  await new Promise((r) => setImmediate(r)); // 没包进 waitUntil 的非同步工作也让它跑完
  return { waits: waits.length, settled: settled.map((s) => s.status) };
}

// 推送内容：json() 照浏览器用 JSON.parse（不是 JSON 就同步丢 SyntaxError）
const msg = (text) => {
  const d = { calls: 0, json() { d.calls += 1; return JSON.parse(text); } };
  return d;
};
const msgOf = (obj) => msg(JSON.stringify(obj));

const CARD_PUSH = {
  web_push: 8030,
  notification: { title: '卡包提醒', body: '假卡甲 明天要还\n假卡乙 后天要还', navigate: CARDS, lang: 'zh-CN', tag: 'card-remind' },
};
const TEST_PUSH = {
  web_push: 8030,
  notification: { title: '测试通知', body: '收到这则就表示开好了', navigate: CARDS, lang: 'zh-CN', tag: 'push-test' },
};

const clickEvent = (data, log) => ({
  notification: { data, close() { log.push('close'); } },
});

// ---------------- 监听 ----------------

test('监听：push、notificationclick 各刚好一个；原本的 install、activate、fetch、message 照旧各一个', () => {
  const sw = load();
  for (const type of ['install', 'activate', 'fetch', 'message', 'push', 'notificationclick']) sw.only(type);
});

// ---------------- push ----------------

test('声明式推送（event.notification 有值）→ 直接 return：不 waitUntil、不 showNotification、不读内容', async () => {
  for (const data of [msgOf(CARD_PUSH), null]) {
    const sw = load();
    const r = await fire(sw.only('push'), { notification: { title: '卡包提醒', data: { url: CARDS } }, data });
    assert.equal(r.waits, 0, '不该 waitUntil');
    assert.deepEqual(sw.shown, [], '不该 showNotification');
    if (data) assert.equal(data.calls, 0, '不该读内容');
  }
});

for (const [name, payload] of [['卡包提醒（tag card-remind）', CARD_PUSH], ['测试通知（tag push-test）', TEST_PUSH]]) {
  test(`合格的推送：${name} → 标题、内文、tag、lang、data.url 逐字，一定包在 waitUntil 里`, async () => {
    const sw = load();
    const r = await fire(sw.only('push'), { data: msgOf(payload) });
    assert.equal(r.waits, 1, '要 waitUntil 一次');
    assert.deepEqual(r.settled, ['fulfilled']);
    const n = payload.notification;
    assert.deepEqual(sw.shown, [{ title: n.title, options: { body: n.body, tag: n.tag, lang: n.lang, data: { url: n.navigate } } }]);
  });
}

test('合格的推送、事件上 notification 是 null（不是声明式）→ 照样显示合格那则，waitUntil 1 次', async () => {
  const sw = load();
  const r = await fire(sw.only('push'), { notification: null, data: msgOf(CARD_PUSH) });
  assert.equal(r.waits, 1, '要 waitUntil 一次');
  assert.deepEqual(r.settled, ['fulfilled']);
  const n = CARD_PUSH.notification;
  assert.deepEqual(sw.shown, [{ title: n.title, options: { body: n.body, tag: n.tag, lang: n.lang, data: { url: n.navigate } } }]);
});

test('合格那则 showNotification 回 reject → 改显示通用那则；waitUntil 派发当下叫 1 次、promise 是 fulfilled', async () => {
  const sw = load({ show: ['reject'] });
  const r = await fire(sw.only('push'), { data: msgOf(CARD_PUSH) });
  assert.equal(r.waits, 1, '要 waitUntil 一次');
  assert.deepEqual(r.settled, ['fulfilled']);
  assert.equal(sw.shown.length, 2, '先试合格那则、再试通用那则');
  assert.equal(sw.shown[0].title, CARD_PUSH.notification.title);
  assert.deepEqual(sw.shown.at(-1), GENERIC);
});

test('合格那则 showNotification 同步丢错 → 一样改显示通用那则；丢错不会跑出监听', async () => {
  const sw = load({ show: ['throw'] });
  const r = await fire(sw.only('push'), { data: msgOf(CARD_PUSH) });
  assert.equal(r.waits, 1, '要 waitUntil 一次');
  assert.deepEqual(r.settled, ['fulfilled']);
  assert.equal(sw.shown.length, 2, '先试合格那则、再试通用那则');
  assert.equal(sw.shown[0].title, CARD_PUSH.notification.title);
  assert.deepEqual(sw.shown.at(-1), GENERIC);
});

test('通用那则也显示不了 → waitUntil 的 promise reject（不吞掉、不重试）', async () => {
  const cases = [
    ['合格那则、通用那则都 reject', { show: ['reject', 'reject'] }, { data: msgOf(CARD_PUSH) }, 2],
    ['看不懂的推送、通用那则 reject', { show: ['reject'] }, { data: msg('卡包提醒') }, 1],
    ['看不懂的推送、通用那则同步丢错', { show: ['throw'] }, { data: null }, 1],
  ];
  for (const [name, opts, fields, tries] of cases) {
    const sw = load(opts);
    const r = await fire(sw.only('push'), fields);
    assert.equal(r.waits, 1, `${name}：要 waitUntil 一次`);
    assert.deepEqual(r.settled, ['rejected'], name);
    assert.equal(sw.shown.length, tries, `${name}：showNotification 叫几次`);
    assert.deepEqual(sw.shown.at(-1), GENERIC, `${name}：最后试的是通用那则`);
  }
});

test('合格的推送只有 title（其他选填都没有）→ 照样显示那个标题；body、tag、lang、data.url 都是 undefined', async () => {
  const sw = load();
  const r = await fire(sw.only('push'), { data: msgOf({ web_push: 8030, notification: { title: '卡包提醒' } }) });
  assert.equal(r.waits, 1);
  assert.equal(sw.shown.length, 1);
  const [s] = sw.shown;
  assert.equal(s.title, '卡包提醒');
  assert.equal(s.options.body, undefined);
  assert.equal(s.options.tag, undefined);
  assert.equal(s.options.lang, undefined);
  assert.equal(s.options.data.url, undefined);
});

const BAD = [
  ['没有内容（event.data 是 null）', { data: null }],
  ['事件上没有 data', {}],
  ['事件上 notification 是 null、内容不是 JSON', { notification: null, data: msg('卡包提醒') }],
  ['空内容（json() 丢 SyntaxError）', { data: msg('') }],
  ['不是 JSON（json() 丢 SyntaxError）', { data: msg('卡包提醒') }],
  ['json() 丢别的错', { data: { json() { throw new TypeError('假的：读不了'); } } }],
  ['JSON 是 null', { data: msg('null') }],
  ['JSON 是数字', { data: msg('8030') }],
  ['JSON 是阵列', { data: msgOf([8030, { title: '卡包提醒' }]) }],
  ['旧格式（没有 web_push、title 放外层）', { data: msgOf({ title: '卡包提醒', body: '假卡甲 明天要还' }) }],
  ['web_push 是 8031', { data: msgOf({ ...CARD_PUSH, web_push: 8031 }) }],
  ['web_push 是字串 "8030"', { data: msgOf({ ...CARD_PUSH, web_push: '8030' }) }],
  ['notification 是 null', { data: msgOf({ web_push: 8030, notification: null }) }],
  ['notification 是字串', { data: msgOf({ web_push: 8030, notification: '卡包提醒' }) }],
  ['没有 notification', { data: msgOf({ web_push: 8030 }) }],
  ['缺 title', { data: msgOf({ web_push: 8030, notification: { body: '假卡甲 明天要还', navigate: CARDS } }) }],
  ['title 是空字串', { data: msgOf({ web_push: 8030, notification: { ...CARD_PUSH.notification, title: '' } }) }],
  ['title 是数字', { data: msgOf({ web_push: 8030, notification: { ...CARD_PUSH.notification, title: 123 } }) }],
  ['title 是 null', { data: msgOf({ web_push: 8030, notification: { ...CARD_PUSH.notification, title: null } }) }],
];

for (const [name, fields] of BAD) {
  test(`看不懂的推送：${name} → 一定显示通用那一则（记账有新提醒、data.url ./），包在 waitUntil 里`, async () => {
    const sw = load();
    const r = await fire(sw.only('push'), fields);
    assert.equal(r.waits, 1, '要 waitUntil 一次');
    assert.deepEqual(r.settled, ['fulfilled']);
    assert.deepEqual(sw.shown, [GENERIC]);
  });
}

// ---------------- notificationclick ----------------

test('按通知：同来源的绝对网址 → close、找视窗（type window、含没被控制的）、第一个 focus 再 navigate 那个网址，不开新视窗', async () => {
  const sw = load({ windows: [{}] });
  const url = `${ORIGIN}/?tab=cards&from=push`;
  const r = await fire(sw.only('notificationclick'), clickEvent({ url }, sw.log));
  assert.equal(r.waits, 1, '要 waitUntil 一次');
  assert.deepEqual(r.settled, ['fulfilled']);
  assert.deepEqual(sw.matchAllArgs, [{ type: 'window', includeUncontrolled: true }]);
  assert.deepEqual(sw.log, ['close', 'matchAll', 'focus win0', `navigate win0 ${url}`]);
});

test('按通知：同来源的相对网址 ./ → 用 sw 的网址解析成绝对网址再 navigate', async () => {
  const sw = load({ windows: [{}] });
  await fire(sw.only('notificationclick'), clickEvent({ url: './' }, sw.log));
  assert.deepEqual(sw.log, ['close', 'matchAll', 'focus win0', `navigate win0 ${ORIGIN}/`]);
});

test('按通知：有两个视窗 → 只用第一个', async () => {
  const sw = load({ windows: [{}, {}] });
  await fire(sw.only('notificationclick'), clickEvent({ url: CARDS }, sw.log));
  assert.deepEqual(sw.log, ['close', 'matchAll', 'focus win0', `navigate win0 ${CARDS}`]);
});

test('按通知：不是同来源同协定的网址（外站、协定不同、port 不同、javascript:、data:、// 开头、origin 跟本站一样的 blob:）→ 改成 ./?tab=cards', async () => {
  const blob = `blob:${ORIGIN}/7d2c0a4e-0000-4000-8000-000000000001`;
  // 前提：blob: 网址的 origin 跟本站一样，只有协定不同（不然这条测不到协定检查）
  const bu = new URL(blob, `${ORIGIN}/sw.js`);
  assert.equal(bu.origin, ORIGIN, 'blob 网址的 origin 要跟本站一样');
  assert.equal(bu.protocol, 'blob:');
  const bad = [
    'https://evil.example/?tab=cards',
    '//evil.example/?tab=cards',
    'http://app.jizhang.test/?tab=cards',
    'https://app.jizhang.test:8443/?tab=cards',
    'javascript:alert(1)',
    'data:text/html,hi',
    blob,
  ];
  for (const url of bad) {
    const sw = load({ windows: [{}] });
    const r = await fire(sw.only('notificationclick'), clickEvent({ url }, sw.log));
    assert.deepEqual(r.settled, ['fulfilled'], url);
    assert.deepEqual(sw.log, ['close', 'matchAll', 'focus win0', `navigate win0 ${CARDS}`], url);
  }
});

test('按通知：网址解析丢错 → 改成 ./?tab=cards', async () => {
  // 前提：用 sw 网址当基准解析这个字串真的会丢错（不然这条测不到 catch 那条路）
  assert.throws(() => new URL('https://[', `${ORIGIN}/sw.js`), TypeError);
  const sw = load({ windows: [{}] });
  const r = await fire(sw.only('notificationclick'), clickEvent({ url: 'https://[' }, sw.log));
  assert.deepEqual(r.settled, ['fulfilled']);
  assert.deepEqual(sw.log, ['close', 'matchAll', 'focus win0', `navigate win0 ${CARDS}`]);
});

test('按通知：没有网址（data 是 null、空物件、url 空字串、url 不是字串、没有 data）→ 改成 ./?tab=cards（不会开到 sw.js 本身）', async () => {
  const cases = [['data null', null], ['data {}', {}], ['url 空字串', { url: '' }], ['url 是数字', { url: 123 }], ['没有 data', undefined]];
  for (const [name, data] of cases) {
    const sw = load({ windows: [{}] });
    const r = await fire(sw.only('notificationclick'), clickEvent(data, sw.log));
    assert.deepEqual(r.settled, ['fulfilled'], name);
    assert.deepEqual(sw.log, ['close', 'matchAll', 'focus win0', `navigate win0 ${CARDS}`], name);
  }
});

test('按通知：没有视窗 → openWindow 那个网址（同来源照用、外站改卡包）', async () => {
  for (const [url, want] of [[`${ORIGIN}/?tab=cards&from=push`, `${ORIGIN}/?tab=cards&from=push`], ['https://evil.example/', CARDS]]) {
    const sw = load({ windows: [] });
    const r = await fire(sw.only('notificationclick'), clickEvent({ url }, sw.log));
    assert.equal(r.waits, 1);
    assert.deepEqual(r.settled, ['fulfilled']);
    assert.deepEqual(sw.log, ['close', 'matchAll', `open ${want}`], url);
  }
});

test('按通知：clients.matchAll 回 reject → 当成没有视窗，照样 openWindow；waitUntil 的 promise 是 fulfilled', async () => {
  const sw = load({ windows: [{}], matchAllFails: true });
  const r = await fire(sw.only('notificationclick'), clickEvent({ url: CARDS }, sw.log));
  assert.equal(r.waits, 1, '要 waitUntil 一次');
  assert.deepEqual(r.settled, ['fulfilled']);
  assert.deepEqual(sw.log, ['close', 'matchAll', `open ${CARDS}`]);
});

test('按通知：navigate 丢错（视窗没被这个 worker 控制）→ 改 openWindow 同一个网址', async () => {
  const sw = load({ windows: [{ navigate: 'reject' }] });
  const r = await fire(sw.only('notificationclick'), clickEvent({ url: CARDS }, sw.log));
  assert.deepEqual(r.settled, ['fulfilled']);
  assert.deepEqual(sw.log, ['close', 'matchAll', 'focus win0', `navigate win0 ${CARDS}`, `open ${CARDS}`]);
});

test('按通知：focus 回 reject → 不 navigate、改 openWindow', async () => {
  const sw = load({ windows: [{ focus: 'reject' }] });
  const r = await fire(sw.only('notificationclick'), clickEvent({ url: CARDS }, sw.log));
  assert.deepEqual(r.settled, ['fulfilled']);
  assert.deepEqual(sw.log, ['close', 'matchAll', 'focus win0', `open ${CARDS}`]);
});

test('按通知：focus 同步丢错 → 不 navigate、改 openWindow', async () => {
  const sw = load({ windows: [{ focus: 'throw' }] });
  const r = await fire(sw.only('notificationclick'), clickEvent({ url: CARDS }, sw.log));
  assert.deepEqual(r.settled, ['fulfilled']);
  assert.deepEqual(sw.log, ['close', 'matchAll', 'focus win0', `open ${CARDS}`]);
});

test('串起来：看不懂的推送显示通用那一则，按了打开 App 首页（./ 解析成同来源）', async () => {
  const sw = load({ windows: [] });
  await fire(sw.only('push'), { data: msg('不是 JSON') });
  assert.deepEqual(sw.shown, [GENERIC]);
  await fire(sw.only('notificationclick'), clickEvent(sw.shown[0].options.data, sw.log));
  assert.deepEqual(sw.log, ['close', 'matchAll', `open ${ORIGIN}/`]);
});
