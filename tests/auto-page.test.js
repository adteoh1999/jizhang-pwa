// 「自动记账」「没记到？」「手机不到 iOS 27？」（js/ui/auto-page.js）：画哪一种（autoView，纯函数）＋接线（假 DOM、假服务器、假时钟，绝不连网）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withAuto, autoServer, autoStore, SESSION, USER, NOW, iso } from './helpers/auto-env.js';
import { plain } from './helpers/plain.js';
import { glue } from '../js/ui/dom.js';
import { css } from './helpers/css-tokens.js';
import { depth } from '../js/ui/nav.js';
import { tngWhen } from '../js/auto-control.js';

const mod = await import('../js/ui/auto-page.js').catch((e) => ({ err: e }));
const need = (name) => { assert.ok(mod[name] !== undefined, `js/ui/auto-page.js 要 export ${name}（${mod.err ? mod.err.message : ''}）`); return mod[name]; };
const LINK = 'https://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef';
const DAY = 24 * 3600_000;
const OWNER = { ownerFlag: { userId: USER, value: true, checkedAt: NOW } };
const today = (o) => ({ received: 0, recorded: 0, asked: 0, dropped: 0, unsupported: 0, unnotified: 0, ...o });
const ON = { state: 'on', tg: false, tested_at: iso(NOW - DAY), seen_at: iso(NOW - 3600_000), today: today({ received: 3, recorded: 3 }) };
const WAIT = { state: 'waiting', tg: false, tested_at: iso(NOW - 1000) };

// ---------- 画哪一种 ----------
const view = (st, o = {}) => need('autoView')({ st: st && { state: 'on', paused: null, tested_at: null, seen_at: null, today: today(), ...st }, now: NOW, canSetup: true, ...o });
const kind = (st, o) => view(st, o).kind;

test('画哪一种：照计划那张表，从上到下第一个对上的', () => {
  assert.equal(kind(null), 'loading');
  assert.equal(kind({ state: 'error', message: '暂时连不上，请稍后再试' }), 'error');
  assert.equal(kind({ state: 'off', can: false }), 'closed');
  assert.equal(kind({ state: 'off', can: false }, { owner: true }), 'off', '站主不用看名单');
  assert.equal(kind({ state: 'off' }), 'off', '旧的服务器没回 can：不当成没开放');
  assert.equal(kind({ state: 'off', can: true }), 'off');
  assert.equal(kind({ state: 'tg' }), 'pending', '有钥匙、没试过也没收过');
  assert.equal(kind({ state: 'tg', can: false }), 'closed', '还没连上就被拿出名单：再拿一把一定不行，不叫他接着设定');
  assert.equal(kind({ state: 'tg', can: false }, { owner: true }), 'pending', '站主不用看名单');
  assert.equal(kind({ can: false, tested_at: iso(NOW) }), 'waiting', '已经有钥匙：拿出名单也看得到');
  assert.equal(kind({ seen_at: iso(NOW) }, { rec: { copied: true, seenAt: iso(NOW) } }), 'pending', '换了新的一把：以前收到的不算');
  assert.equal(kind({ paused: 'user', tested_at: iso(NOW) }), 'paused');
  assert.equal(kind({ state: 'tg', tested_at: iso(NOW) }), 'waiting', '没连 Telegram 不当成一种状态');
  assert.equal(kind({ seen_at: iso(NOW - 1000) }), 'on');
});

test('7 天没收到才算没动静：看最近收到，没有就看试的那次', () => {
  assert.equal(kind({ seen_at: iso(NOW - 7 * DAY) }), 'quiet');
  assert.equal(kind({ seen_at: iso(NOW - 7 * DAY + 1000) }), 'on');
  assert.equal(kind({ seen_at: iso(NOW - 1000), tested_at: iso(NOW - 90 * DAY) }), 'on');
  assert.equal(kind({ tested_at: iso(NOW - 7 * DAY) }), 'quiet');
  assert.equal(kind({ tested_at: iso(NOW - 6 * DAY) }), 'waiting');
  assert.equal(kind({ paused: 'user', seen_at: iso(NOW - 9 * DAY) }), 'paused', '自己关的不说没动静');
  assert.equal(view({ tested_at: iso(NOW - 7 * DAY) }).primary, 'shortcuts');
});

test('没有一台手机开着通知：叫他开；问不到就不说', () => {
  const st = { tested_at: iso(NOW) };
  assert.equal(kind(st, { notify: { on: false, subs: 0 } }), 'mute');
  assert.equal(kind(st, { notify: { on: null, subs: 0 } }), 'mute', '从浏览器打开也一样：没有手机收得到');
  assert.equal(kind(st, { notify: { on: false, subs: 1 } }), 'waiting', '别台开着');
  assert.equal(kind(st, { notify: null }), 'waiting');
  assert.equal(kind({ ...st, seen_at: iso(NOW) }, { notify: { on: false, subs: 0 } }), 'on');
});

test('「另外 N 则没有记」＝收到－记好－先问，大于 0 才放；坏的数字当 0', () => {
  const notes = (o) => view({ seen_at: iso(NOW), today: today(o) }).notes;
  assert.deepEqual(notes({ received: 5, recorded: 3, asked: 1 }), ['另外 1 则没有记：重复的、广告这类。']);
  assert.deepEqual(notes({ received: 4, recorded: 3, asked: 1 }), []);
  assert.deepEqual(notes({ received: 1, recorded: 3, asked: 1 }), []);
  assert.deepEqual(notes({ received: 'x', recorded: null, asked: -1 }), []);
  assert.deepEqual(notes({ received: 9, recorded: 9, unsupported: 2, unnotified: 1 }), ['有 2 则认不出是哪个 App 的，没处理。', '有 1 笔记好了，但没通知到你，可以到账单看。']);
  assert.equal(notes({ received: 9, recorded: 7, unsupported: 1 }).length, 2, '两种都有就两行');
  assert.deepEqual(view({ seen_at: iso(NOW), today: undefined }).hero.sums, [['今天收到', '0 则'], ['记好了', '0 笔'], ['先问你', '0 笔']]);
  assert.deepEqual(view({ tested_at: iso(NOW), today: today({ received: 1, unsupported: 1 }) }).notes, ['有 1 则认不出是哪个 App 的，没处理。'], '第一则就认不出：等着的时候也看得到');
});

test('没有母版链接＝没有［一键设定］', () => {
  const p = (o) => [view({ state: 'off' }, o).primary, view({ state: 'off' }, o).foot];
  const IOS = '只有 iPhone 能用，要 iOS 27 以上。';
  assert.deepEqual(p({}), ['setup', IOS]);
  assert.deepEqual(p({ canSetup: false }), [null, IOS]);
});

// ---------- 画面 ----------
/** 画面上每一段字都黏过（不剩一个字掉到下一行）。返回键、示意图、只给读屏的除外。 */
function allGlued(env) {
  const bad = [];
  const walk = (n) => {
    if (typeof n === 'string') { if (n.trim() && n !== glue(plain(n))) bad.push(plain(n)); return; }
    if (n.hidden || n.getAttribute('aria-hidden') === 'true' || n.classList.contains('nav-back') || n.classList.contains('sr-only')) return;
    n.children.forEach(walk);
  };
  walk(env.page());
  assert.deepEqual(bad, []);
}
async function open(env, srv, { meta = {}, cats = [], ...opts } = {}) {
  const store = autoStore({ meta, cats });
  const page = need('openAutoPage')(store, SESSION, { fetchFn: srv.fetchFn, win: env.win, link: LINK, ...opts });
  await env.settle();
  return { store, page };
}
const HEAD = '设置|自动记账|';
const MAIN = '自动记账|关掉就先不记，快捷指令不用动。|付款通知|认不出的交给 AI|TNG 认不出的那句才会交给 AI，一天最多 10 次。|没记到？|重新设定|停用';
const OFF = '付完钱，账自己记好|TNG、Apple Pay 都行|记好会跟你说一声。RM 1,000 以上、同一天有一样金额的、别人转钱给你的、Apple Pay 看不太懂的，会先问你。|会传给记账服务器的：TNG 和钱包里有小数点的通知，连标题、时间和 App 名字一起。记完不留原文。|';
const FOOT = '|只有 iPhone 能用，要 iOS 27 以上。|手机不到 iOS 27？';

test('还没开：字照图 02；按一键设定就推入那一页，做完回来是连上了', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const { store } = await open(env, srv);
  assert.equal(env.say(), `${HEAD}${OFF}一键设定${FOOT}`);
  assert.equal(srv.actions().filter((a) => a !== 'status' && a !== 'push:status').length, 0, '打开不拿密钥');
  env.find('一键设定').focus(); // 用键盘按的（iPhone 点按钮不给焦点）
  await env.tap('一键设定');
  assert.match(env.say(), /^返回\|一键设定\|/);
  srv.st.tested_at = iso(NOW);
  srv.st.state = 'waiting';
  await env.wait(2000);
  await env.tap('完成');
  await env.settle();
  assert.match(env.say(), /^设置\|自动记账\|连上了\|等第一则付款通知\|/);
  assert.equal(env.focused(), '连上了', '原来那颗按钮没有了：焦点放大字');
  assert.ok(!JSON.stringify([...store.meta]).includes('jza_'));
}));

test('做到一半：按钮写接着设定', (t) => withAuto(t, async (env) => {
  await open(env, autoServer({ state: 'setup' }), { meta: { autoSetup: { userId: USER, step: 2, tapped: false, copied: true, seenAt: null, old: false } } });
  assert.equal(env.say(), `${HEAD}${OFF}接着设定${FOOT}`);
}));

test('等第一则：字照图 07', (t) => withAuto(t, async (env) => {
  await open(env, autoServer(WAIT));
  assert.equal(env.say(), `${HEAD}连上了|等第一则付款通知|下次用 TNG 或 Apple Pay 付钱，账就自己记好。|付完大约一分钟还没记好，就是 iPhone 漏了。到首页按机器人写一句，例如「午餐 12.50」。|${MAIN}`);
}));

test('连上了：字照图 08；三格数字、另外 N 则', (t) => withAuto(t, async (env) => {
  await open(env, autoServer({ ...ON, today: today({ received: 5, recorded: 3, asked: 1 }) }));
  assert.equal(env.say(), `${HEAD}连上了|最近收到：${tngWhen(ON.seen_at, new Date(NOW))}|今天收到|5 则|记好了|3 笔|先问你|1 笔|另外 1 则没有记：重复的、广告这类。|${MAIN}`);
}));

test('暂停：字照图 09；服务器说是以前的 bot 被封锁，也写一样的', (t) => withAuto(t, async (env) => {
  const main = MAIN.replace('关掉就先不记，快捷指令不用动。', '打开就继续记，快捷指令不用动。');
  const { page } = await open(env, autoServer({ ...ON, state: 'paused', paused: 'user' }));
  assert.equal(env.say(), `${HEAD}暂停中|TNG、Apple Pay 付款都不会自动记|${main}`);
  assert.equal(env.find('自动记账').getAttribute('aria-checked'), 'false');
  page.close(); await env.wait(500);
  await open(env, autoServer({ ...ON, state: 'paused', paused: 'tg_blocked' }));
  assert.equal(env.say(), `${HEAD}暂停中|TNG、Apple Pay 付款都不会自动记|${main}`);
}));

test('没开通知：字照图 11；按下去是付款通知那页，开好回来右边写开着', (t) => withAuto(t, async (env) => {
  env.phone(false);
  const srv = autoServer({ ...WAIT, state: 'tg' }, { push: { channel: null, tg: false, device: 'none', subs: 0 } });
  await open(env, srv);
  assert.equal(env.say(), `${HEAD}连上了|等第一则付款通知|要它跟你说一声的话|开启这台手机的通知就好。|没开也会照记；要先问你的，会在首页等你。|开启这台手机的通知|${MAIN.replace('付款通知|', '付款通知|还没开|')}`);
  await env.tap('开启这台手机的通知');
  assert.match(env.say(), /^返回\|付款通知\|这台手机\|开启这台手机的通知\|/, '返回键写返回');
  env.phone(true);
  srv.push = { channel: 'app', tg: false, device: 'mine', subs: 1 };
  await env.tap('返回');
  await env.settle();
  assert.match(env.say(), /付款通知\|开着\|/);
  assert.match(env.say(), /下次用 TNG 或 Apple Pay 付钱/, '换成图 07');
}));

test('好几天没动静：字照图 14；打开快捷指令只打开 App，不点名哪一张', (t) => withAuto(t, async (env) => {
  const seen = iso(NOW - 19 * DAY);
  await open(env, autoServer({ ...ON, seen_at: seen }));
  assert.equal(env.say(), `${HEAD}好几天没动静|最近收到：${tngWhen(seen, new Date(NOW))}|这几天有用 TNG 或 Apple Pay 付过钱的话，看看快捷指令里「自动记账」的「自动化」有没有关掉。|打开快捷指令|${MAIN}`);
  assert.equal(env.find('打开快捷指令').getAttribute('href'), 'shortcuts://');
}));

test('没开放给他：只有一句，没有按钮', (t) => withAuto(t, async (env) => {
  await open(env, autoServer(null, { extra: { can: false } }));
  assert.equal(env.say(), `${HEAD}还没开放给你，先问邀请你的人。`);
}));

test('已经连上、被拿出名单：不放重新设定（按了一定不行），别的照旧', (t) => withAuto(t, async (env) => {
  await open(env, autoServer(ON, { extra: { can: false } }));
  assert.deepEqual([env.has('重新设定'), env.has('没记到？'), env.has('停用')], [false, true, true]);
}));

test('两样都问到才画，不先画一种又马上换；付款通知最多等 4 秒', (t) => withAuto(t, async (env) => {
  const srv = autoServer(WAIT);
  srv.hook['push:status'] = ({ signal }) => new Promise((ok, no) => { signal.addEventListener('abort', () => no(new Error('abort'))); });
  await open(env, srv);
  assert.equal(env.say(), `${HEAD}正在载入…`);
  await env.wait(3900);
  assert.equal(env.say(), `${HEAD}正在载入…`);
  await env.wait(200);
  assert.match(env.say(), /等第一则付款通知.*付款通知\|认不出的交给 AI/);
}));

test('别的账号留下的进度不算；没变就不重画，焦点不会掉', (t) => withAuto(t, async (env) => {
  const seen = iso(NOW - 3600_000);
  await open(env, autoServer({ ...ON, tested_at: null }), { meta: { autoSetup: { userId: 'someone-else', step: 2, copied: true, seenAt: seen } } });
  assert.match(env.say(), /最近收到：/);
  const big = env.page().querySelector('.ap-big');
  await env.leave(); await env.back();
  assert.equal(env.page().querySelector('.ap-big'), big);
}));

test('问不到：一句和重试；重试就再问', (t) => withAuto(t, async (env) => {
  const srv = autoServer(WAIT);
  srv.down = true;
  await open(env, srv);
  assert.equal(env.say(), `${HEAD}暂时连不上，请稍后再试|重试`);
  srv.down = false;
  let go;
  srv.hook.status = () => new Promise((r) => { go = r; });
  env.find('重试').focus();
  await env.tap('重试');
  assert.equal(env.say(), `${HEAD}正在载入…`, '马上看得到有反应');
  assert.equal(env.focused(), '自动记账', '按的那颗不见了：焦点放到页标题，不掉出这一页');
  assert.equal(env.doc.activeElement.getAttribute('tabindex'), '-1', '标题要这样才放得进焦点');
  go(); await env.settle();
  assert.match(env.say(), /连上了\|等第一则付款通知/);
}));

test('站主：没有重新设定；打开、关掉、回来都只问状态', (t) => withAuto(t, async (env) => {
  const srv = autoServer(ON);
  await open(env, srv, { meta: OWNER });
  assert.ok(!env.has('重新设定'));
  assert.ok(env.has('停用'));
  await env.leave(); await env.back();
  assert.deepEqual([...new Set(srv.actions())].sort(), ['push:status', 'status']);
}));

test('朋友按重新设定：直接到一键设定（那里先写连上了）；没有链接就不放', (t) => withAuto(t, async (env) => {
  const srv = autoServer(ON);
  const { page } = await open(env, srv);
  await env.tap('重新设定');
  assert.match(env.say(), /^返回\|一键设定\|连上了\|/);
  await env.tap('完成');
  assert.deepEqual([...new Set(srv.actions())].sort(), ['push:status', 'status']);
  page.close(); await env.wait(500);
  const two = await open(env, srv, { link: '' });
  assert.ok(!env.has('重新设定'));
}));

test('开关：先拨过去，送 pause／resume；没成就拨回来、说原因', (t) => withAuto(t, async (env) => {
  const srv = autoServer(ON);
  await open(env, srv);
  const sw = () => env.find('自动记账').getAttribute('aria-checked');
  let go;
  srv.hook.pause = async (act) => { await new Promise((r) => { go = r; }); return act(); };
  await env.tap('自动记账');
  assert.equal(sw(), 'false', '马上拨过去');
  await env.tap('自动记账');
  assert.equal(srv.actions().filter((a) => a === 'pause').length, 1, '还没回来：再按不算');
  go(); await env.settle();
  assert.match(env.say(), /暂停中/);
  srv.hook.resume = () => [500, {}];
  await env.tap('自动记账');
  await env.settle();
  assert.equal(sw(), 'false');
  assert.equal(env.toast(), '暂时连不上，请稍后再试');
  delete srv.hook.resume;
  await env.tap('自动记账');
  await env.settle();
  assert.equal(sw(), 'true');
  assert.ok(srv.actions().includes('resume'));
}));

test('开关送出去的时候资料变了：不会被拨回去；钥匙已经不在：换成还没开，不用说连不上', (t) => withAuto(t, async (env) => {
  const srv = autoServer(ON);
  const { store } = await open(env, srv);
  let go;
  srv.hook.pause = async (act) => { await new Promise((r) => { go = r; }); return act(); };
  await env.tap('自动记账');
  for (const fn of store.subs) fn();
  assert.equal(env.find('自动记账').getAttribute('aria-checked'), 'false');
  srv.st = null;
  go(); await env.settle();
  assert.match(env.say(), /付完钱，账自己记好/);
  assert.equal(env.toast(), null);
}));

test('问到、停用都把「开着／还没开」记下来（设置那一列、首页要不要问都看它）；关掉时告诉打开它的那一页', (t) => withAuto(t, async (env) => {
  const srv = autoServer(ON, { extra: { can: true } });
  let shut = 0;
  const { page, store } = await open(env, srv, { onClosed: () => { shut += 1; } });
  const flag = () => store.meta.get('autoFlag');
  assert.deepEqual([flag()?.userId, flag()?.can, flag()?.state], [USER, true, 'on']);
  await env.tap('自动记账'); await env.settle();
  assert.equal(flag().state, 'off');
  await stop(env);
  assert.equal(flag().state, 'none');
  page.close();
  assert.equal(shut, 1);
}));

test('还在送的时候关掉这页：没成也不跳提示、不再问', (t) => withAuto(t, async (env) => {
  const srv = autoServer(ON);
  const { page } = await open(env, srv);
  let go;
  srv.hook.pause = async () => { await new Promise((r) => { go = r; }); return [500, {}]; };
  await env.tap('自动记账');
  const n = srv.log.length;
  page.close(); go(); await env.settle();
  assert.equal(srv.log.length, n);
  assert.ok(!env.doc.body.classList.contains('has-toast'));
}));

test('认不出的交给 AI：打开前先问（字照定稿），不同意就不动；关掉不用问', (t) => withAuto(t, async (env) => {
  const srv = autoServer(ON);
  await open(env, srv);
  const sw = () => env.find('认不出的交给 AI').getAttribute('aria-checked');
  assert.equal(sw(), 'false');
  const note = env.doc.body.querySelectorAll('.settings-footer').find((p) => p.id && p.id === env.find('认不出的交给 AI').getAttribute('aria-describedby'));
  assert.equal(note && plain(note.textContent), 'TNG 认不出的那句才会交给 AI，一天最多 10 次。', '读屏念开关时，连下面那句一起念');
  await env.tap('认不出的交给 AI');
  assert.match(env.say(env.doc.body), /认不出的交给 AI？\|有的 TNG 通知认不出来，就会把那整句通知交给 AI 服务商帮忙看，服务商一般最多存 30 天。24 小时内最多 10 次，也算进你 24 小时 30 次的 AI 次数里（跟 AI 记账合起来算）。/);
  await env.tap('取消');
  assert.equal(sw(), 'false');
  assert.ok(!srv.actions().includes('ai-consent'));
  await env.tap('认不出的交给 AI'); await env.tap('同意'); await env.settle();
  assert.equal(sw(), 'true');
  await env.tap('认不出的交给 AI'); await env.settle();
  assert.equal(sw(), 'false');
  assert.deepEqual(srv.log.filter((x) => x.action === 'ai-consent').map((x) => [x.body.src, x.body.on]), [['tng', true], ['tng', false]]);
}));

async function stop(env) { env.find('停用').focus(); await env.tap('停用'); await env.tap('停用', env.doc.body.querySelectorAll('.alert').slice(-1)[0]); await env.settle(); }
test('停用：先问；停了回到还没开、下次设定先叫他删旧的；没成说原因', (t) => withAuto(t, async (env) => {
  const srv = autoServer(ON);
  const { store } = await open(env, srv);
  await env.tap('停用');
  assert.match(env.say(env.doc.body), /要停用吗？\|停用以后就不会自动记了，留着的原文也会一起删，「认不出的交给 AI」也会关掉。快捷指令里那张要自己删。要再用，就重新设定一次，交给 AI 那项也要再同意一次。/);
  await env.tap('不用');
  assert.ok(!srv.actions().includes('revoke'));
  srv.hook.revoke = () => [500, {}];
  env.announced();
  await stop(env);
  assert.equal(env.toast(), '暂时连不上，请稍后再试');
  assert.match(env.say(), /连上了/);
  assert.ok(!env.announced().includes('停用了'));
  assert.ok(!store.meta.get('autoSetup'));
  delete srv.hook.revoke;
  await stop(env);
  assert.match(env.say(), /付完钱，账自己记好/);
  assert.equal(env.focused(), '付完钱，账自己记好');
  assert.equal(store.meta.get('autoSetup').old, true);
}));

test('站主停用：他那张叫别的名字，不记「先删旧的」', (t) => withAuto(t, async (env) => {
  const { store } = await open(env, autoServer(ON), { meta: OWNER });
  await stop(env);
  assert.match(env.say(), /付完钱，账自己记好/);
  assert.ok(!store.meta.get('autoSetup'));
}));

test('自动分类被删了：多一行，按放回来就没有了；没删的不写', (t) => withAuto(t, async (env) => {
  const cats = [{ id: 'auto_tng', name: 'TNG 自动', deleted: true }, { id: 'auto_applepay', name: 'Apple Pay 自动', deleted: false }];
  const { page, store } = await open(env, autoServer(ON), { cats, meta: { full: true } });
  assert.match(env.say(), /\|「TNG 自动」删掉了，现在先记到「其他」。\|放回来\|自动记账\|/);
  assert.doesNotMatch(env.say(), /Apple Pay 自动/);
  await env.tap('放回来');
  assert.equal(env.toast(), '没存成功，再试一次');
  store.meta.delete('full');
  await env.tap('放回来');
  await env.settle();
  assert.ok(!env.has('放回来'));
  assert.equal(cats[0].deleted, false);
  page.close();
  assert.equal(store.subs.size, 0, '关页不留着');
}));

test('回到 App 会重问；关页以后不问、晚到的不画；监听都拿掉', (t) => withAuto(t, async (env) => {
  env.phone(true);
  const srv = autoServer(WAIT, { push: { channel: 'app', device: 'mine', subs: 1 } });
  const docs = env.docListeners('visibilitychange');
  const { page } = await open(env, srv);
  assert.equal(env.docListeners('visibilitychange'), docs + 2, '这一页一个、机器人一个');
  srv.st.seen_at = iso(NOW); srv.st.state = 'on';
  await env.leave(); await env.back();
  assert.match(env.say(), /最近收到：/);
  assert.equal(env.docListeners('visibilitychange'), docs + 2, '换了一张卡：旧的那颗停了');
  srv.down = true;
  await env.leave(); await env.back();
  assert.match(env.say(), /最近收到：.*付款通知\|开着\|/, '回来刚好没网：照旧');
  page.close();
  assert.equal(env.docListeners('visibilitychange'), docs);
  const n = srv.log.length;
  await env.leave(); await env.back(); await env.wait(60_000);
  assert.equal(srv.log.length, n);
  assert.equal(depth(), 0);
}));

test('没记到？：字照图 13；用机器人写一句＝两页都关掉再打开', (t) => withAuto(t, async (env) => {
  const calls = [];
  await open(env, autoServer(ON), { openAi: () => { calls.push(depth()); } });
  await env.tap('没记到？');
  assert.equal(env.say(), ['返回', '没记到？',
    'iPhone 偶尔不会触发，那一笔就没送出来，我们也看不到。', '平常几秒就记好。过了大约一分钟还没记好，账单里也没多一笔，就是漏了。',
    '用 Apple Watch 付款的话，手机可能不会跳通知，没记到的话自己记一下。',
    '补一笔', '到首页按机器人写一句，例如「昨天 停车 3」。通知晚到的话，同一天、一样金额会先问你。', '用机器人写一句'].join('|'), '旧的服务器没有留原文：不放');
  await env.tap('用机器人写一句');
  assert.deepEqual(calls, [0]);
}));

test('留原文帮忙认字：服务器有才放；送 keep；没成拨回来', (t) => withAuto(t, async (env) => {
  const srv = autoServer(ON, { extra: { can: true, keep: false } });
  await open(env, srv);
  await env.tap('没记到？');
  assert.match(env.say(), /\|留原文帮忙认字\|有通知认不出来的话，打开这个。原文留 14 天，号码先遮掉，管理的人会看，用来改进认字。随时可以关，关了马上删。$/);
  const sw = () => env.find('留原文帮忙认字').getAttribute('aria-checked');
  assert.equal(sw(), 'false');
  await env.tap('留原文帮忙认字'); await env.settle();
  assert.equal(sw(), 'true');
  assert.deepEqual(srv.log.filter((x) => x.action === 'keep').map((x) => x.body.on), [true]);
  srv.hook.keep = () => [500, {}];
  await env.tap('留原文帮忙认字'); await env.settle();
  assert.equal(sw(), 'true');
  assert.equal(env.toast(), '暂时连不上，请稍后再试');
  assert.ok(env.page().querySelector('.toast'), '话说在上面那页，才看得到');
  await env.tap('返回'); await env.wait(500);
  await env.tap('没记到？');
  assert.equal(sw(), 'true', '再打开还是开着');
}));

test('手机不到 iOS 27？：字照图 10', (t) => withAuto(t, async (env) => {
  const calls = [];
  await open(env, autoServer(null), { openAi: () => { calls.push(depth()); } });
  await env.tap('手机不到 iOS 27？');
  assert.equal(env.say(), ['返回', '手机不到 iOS 27',
    '先看你的是几版', 'iPhone「设置」› 通用 › 关于本机 ›「iOS 版本」。',
    '可以更新', 'iPhone「设置」› 通用 › 软件更新。更新好再回来按「一键设定」。',
    '不能更新，或用安卓', '付完钱，到首页按机器人写一句，例如「午餐 12.50」，它会帮你记好。', '用机器人写一句'].join('|'));
  await env.tap('用机器人写一句');
  assert.deepEqual(calls, [0]);
}));

test('每一段字都黏过：几种样子、没记到？、手机不到 iOS 27；停用、交给 AI 之前问的那句也是', (t) => withAuto(t, async (env) => {
  const old = { ...ON, tested_at: iso(NOW - 30 * DAY), seen_at: iso(NOW - 9 * DAY) };
  for (const [st, sub, extra] of [[null], [null, '手机不到 iOS 27？'], [WAIT], [{ ...ON, today: today({ received: 9, recorded: 3, asked: 1, unsupported: 2, unnotified: 1 }) }], [{ ...ON, state: 'paused', paused: 'tg_blocked' }], [old], [ON, '没记到？', { keep: false }], [{ state: 'off' }, null, { can: false }]]) {
    const { page } = await open(env, autoServer(st, { extra }), { openAi: () => {}, cats: [{ id: 'auto_tng', name: 'TNG 自动', deleted: true }] });
    if (sub) await env.tap(sub);
    allGlued(env);
    if (sub) { await env.tap('返回'); await env.wait(500); }
    page.close(); await env.wait(500);
  }
  await open(env, autoServer(ON));
  for (const label of ['停用', '认不出的交给 AI']) {
    await env.tap(label);
    const msg = env.doc.body.querySelectorAll('.alert-message').slice(-1)[0].textContent;
    assert.equal(msg, glue(plain(msg)), label);
    await env.tap(label === '停用' ? '不用' : '取消'); await env.wait(500);
  }
}));

test('机器人：关页滑走的时候样子不变（笑着就笑着、闭着就闭着），也不再动', (t) => withAuto(t, async (env) => {
  for (const [srv, want] of [[autoServer(ON), ['smile', false]], [autoServer({ ...ON, state: 'paused', paused: 'user' }), [null, true]]]) {
    const { page } = await open(env, srv);
    const bot = env.page().querySelector('.bot');
    const look = () => [bot.getAttribute('data-mood'), bot.classList.contains('is-blink')];
    assert.deepEqual(look(), want);
    page.close();
    assert.deepEqual(look(), want);
    await env.wait(5000);
    assert.deepEqual(look(), want, '计时器都停了');
  }
}));

test('机器人：进来先笑一下，再跟首页那颗一样偶尔眨眼；离开这页就停；暂停是一直闭着', (t) => withAuto(t, async (env) => {
  t.mock.method(Math, 'random', () => 0.5); // 每 4.2 秒眨一次
  const { page } = await open(env, autoServer(ON));
  const bot = env.page().querySelector('.bot');
  const shut = () => bot.classList.contains('is-blink');
  assert.equal(bot.getAttribute('data-mood'), 'smile');
  await env.wait(1900);
  assert.equal(bot.getAttribute('data-mood'), null, '笑完换回平常的眼睛');
  await env.wait(2299);
  assert.equal(shut(), false);
  await env.wait(1);
  assert.equal(shut(), true, '眨');
  await env.wait(125);
  assert.equal(shut(), false);
  await env.wait(4075);
  assert.equal(shut(), true, '又眨');
  await env.wait(125);
  page.close();
  let n = 0;
  for (let i = 0; i < 200; i += 1) { await env.wait(50); if (shut()) n += 1; }
  assert.equal(n, 0, '关页以后不眨');
  const still = await open(env, autoServer({ ...ON, tested_at: iso(NOW - 30 * DAY), seen_at: iso(NOW - 9 * DAY) }));
  assert.match(env.say(), /好几天没动静/);
  assert.equal(env.page().querySelector('.bot').getAttribute('data-mood'), null, '没动静：不笑');
  still.page.close(); await env.wait(500);
  await open(env, autoServer({ ...ON, state: 'paused', paused: 'user' }));
  const nap = env.page().querySelector('.bot');
  for (let i = 0; i < 100; i += 1) { await env.wait(100); assert.ok(nap.classList.contains('is-blink') && nap.getAttribute('data-mood') === null, '暂停：一直闭着眼'); }
}));

test('黄卡的影子落在下面白卡的后面', () => {
  assert.match(css, /\n\.ap-hero \{[^}]*z-index: -1;[^}]*\}/);
  assert.match(css, /\n\.nav-page \{[^}]*z-index: 100;[^}]*\}/, '这一页自己一层：黄卡不会掉到页面底色后面');
});

test('字很大、手机很窄：「弄不好？」的标题、步骤那句封顶，「快捷指令」「弄不好？」才放得进一行', () => {
  assert.match(css, /\n\.su-text \{[^}]*font-size: min\(0\.8824rem, 11vw\);[^}]*\}/);
  assert.match(css, /\n\.su-faq dt \{[^}]*font-size: min\(1rem, 12vw\);[^}]*\}/);
  assert.match(css, /\n\.ap-big \{[^}]*font-size: min\(1\.1765rem, 18vw\);[^}]*\}/, '「付完钱，」放得进一行，逗号不跑到行首');
  assert.match(css, /\n\.auto-page \.info-para \{ font-size: min\(1rem, 15vw\); \}/, '「服务器的：」也是');
});

test('付款通知右边：这台手机收得到才写开着；从浏览器打开、问不到、旧的服务器回的是卡包那边就空着', (t) => withAuto(t, async (env) => {
  env.phone(true);
  const mine = { channel: 'app', device: 'mine', subs: 1 };
  const srv = autoServer(ON, { push: mine });
  const one = await open(env, srv);
  assert.match(env.say(), /付款通知\|开着\|/);
  assert.equal(env.page().querySelectorAll('.is-drop .is-end .inset-row-chevron').length, 1, '› 跟右边的字一起换行');
  assert.equal(env.page().querySelectorAll('.inset-row-chevron').length, 3, '付款通知、没记到？、重新设定各一个');
  one.page.close(); await env.wait(500);
  // 没存成「这个 App」：当场补存；存不到就是收不到，不写开着
  srv.push = { ...mine, channel: 'telegram' };
  const saved = await open(env, srv);
  assert.match(env.say(), /付款通知\|开着\|/);
  assert.equal(srv.push.channel, 'app');
  saved.page.close(); await env.wait(500);
  srv.push = { ...mine, channel: 'telegram' };
  srv.hook['push:set-channel'] = () => [502, {}];
  const lost = await open(env, srv);
  assert.match(env.say(), /付款通知\|还没开\|/);
  lost.page.close(); await env.wait(500);
  srv.push = mine;
  const blank = /付款通知\|认不出的交给 AI/;
  srv.hook['push:status'] = () => [200, { ...mine }];
  const two = await open(env, srv);
  assert.match(env.say(), blank, '两种都没写是哪一种：旧的服务器');
  two.page.close(); await env.wait(500);
  delete srv.hook['push:status'];
  env.win.matchMedia = () => ({ matches: false });
  const web = await open(env, srv);
  assert.match(env.say(), blank, '浏览器');
  web.page.close(); await env.wait(500);
  srv.push = null;
  await open(env, srv);
  assert.match(env.say(), blank, '断网');
}));
