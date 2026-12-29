// 「一键设定」页（js/ui/setup-page.js）：字照设计档逐字；接线用假 DOM、假服务器、假时钟，绝不连网。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withAuto as auto, autoServer, autoStore, SESSION, USER, NOW, iso } from './helpers/auto-env.js';
import { plain } from './helpers/plain.js';
import { depth } from '../js/ui/nav.js';
import { glue, h } from '../js/ui/dom.js';
import { pushLayer } from '../js/ui/nav.js';
const withAuto = (t, run, opts) => auto(t, async (env) => { mod._resetSetup?.(); await run(env); }, opts); // 每条测试都当作 App 刚打开

const mod = await import('../js/ui/setup-page.js').catch((e) => ({ err: e }));
const need = (name) => { assert.ok(mod[name] !== undefined, `js/ui/setup-page.js 要 export ${name}（${mod.err ? mod.err.message : ''}）`); return mod[name]; };
const LINK = 'https://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef';
const RUN = 'shortcuts://run-shortcut?name=%E8%87%AA%E5%8A%A8%E8%AE%B0%E8%B4%A6';
const OPEN = 'shortcuts://open-shortcut?name=%E8%87%AA%E5%8A%A8%E8%AE%B0%E8%B4%A6';

const S1 = '一直按蓝色的钮。看到空格就按住，选「粘贴」。';
const S2 = '先按右上角的「编辑」，再照图按 1、打开 2。';
const S3 = '问你的话按「允许」。看到「连上了」就回来。';
const OLD = '先到「快捷指令」删掉旧的「自动记账」，再按下面，照图粘贴。';
const LATE = '还没连上。再按一次试试，还是不行就看「弄不好？」。';
const FOOT = '连上了，这一页会自己换。';
const HEAD = '返回|一键设定|';
const SCREEN1 = `${HEAD}1|添加快捷指令|${S1}|复制，去添加|2|打开自动化|3|试一下|${FOOT}|弄不好？`;
const SCREEN2 = `${HEAD}做好了，|添加快捷指令|再加一次|2|打开自动化|${S2}|打开快捷指令|3|试一下|${FOOT}|弄不好？`;
const SCREEN3 = `${HEAD}做好了，|添加快捷指令|再加一次|做好了，|打开自动化|再打开一次|3|试一下|${S3}|试一下|${FOOT}|弄不好？`;
const DONE = `${HEAD}连上了|下次用 TNG、Apple Pay 付款，会自己记|做好了，|添加快捷指令|再加一次|做好了，|打开自动化|再打开一次|做好了，|试一下|再试一次|完成`;

async function open(env, srv, store, opts = {}) {
  const page = need('openSetupPage')(store, SESSION, { fetchFn: srv.fetchFn, win: env.win, link: LINK, ...opts });
  await env.settle();
  return page;
}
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
const noKey = (env, store) => {
  const seen = (n) => (typeof n === 'string' ? n : `${Object.values(n.attrs || {}).join(' ')} ${(n.children || []).map(seen).join(' ')}`);
  assert.ok(!seen(env.doc.body).includes('jza_'), '画面、属性里不能有密钥');
  assert.ok(!env.logs.join('\n').includes('jza_'), '日志里不能有密钥');
  assert.ok(!JSON.stringify([...store.meta]).includes('jza_'), '手机里存的不能有密钥');
};

test('四个画面的字逐字照设计档；复制、打开、跑一次、连上了', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const store = autoStore();
  await open(env, srv, store);
  assert.equal(env.say(), SCREEN1);
  assert.deepEqual(srv.actions(), ['status', 'create', 'status']);
  const go1 = env.find('复制，去添加');
  assert.equal(go1.getAttribute('href'), LINK);
  assert.equal(go1.getAttribute('target'), '_blank');
  const ev = await env.tap(go1);
  assert.equal(ev.defaultPrevented, false, '链接要在同一下打开');
  assert.deepEqual(env.board, srv.keys, '剪贴簿收到的就是那把密钥');
  noKey(env, store);
  assert.equal(env.say(), SCREEN1, '还没离开过：不动');
  await env.leave(); await env.back();
  assert.equal(env.say(), SCREEN2);
  assert.equal(env.focused(), '打开自动化', '焦点放到新打开那张的标题');
  assert.deepEqual(env.page().querySelectorAll('.su-card').map((c) => [c.getAttribute('aria-disabled'), c.getAttribute('aria-current')]), [[null, null], [null, 'step'], ['true', null]]);
  const go2 = env.find('打开快捷指令');
  assert.equal(go2.getAttribute('href'), OPEN);
  assert.equal((await env.tap(go2)).defaultPrevented, false);
  await env.leave(); await env.back();
  assert.equal(env.say(), SCREEN3);
  const go3 = env.find('试一下');
  assert.equal(go3.getAttribute('href'), RUN);
  await env.tap(go3);
  await env.leave();
  srv.st.tested_at = iso(NOW + 5000);
  env.announced();
  await env.back();
  assert.equal(env.say(), DONE);
  assert.deepEqual(env.announced(), ['连上了。下次用 TNG、Apple Pay 付款，会自己记']);
  assert.equal(store.meta.get('autoSetup'), null, '做完了：不用再记');
  assert.deepEqual(srv.actions().filter((a) => a !== 'status'), ['create'], '从头到尾只拿一次密钥');
  noKey(env, store);
  const before = depth();
  await env.tap('完成');
  assert.equal(depth(), before - 1);
}));

test('换成「连上了」：Safari 按钮不留焦点，焦点一样要到「连上了」；他在「弄不好？」里就不抢', (t) => withAuto(t, async (env) => {
  for (const help of [false, true]) {
    const srv = autoServer({ tested_at: null });
    const page = await open(env, srv, autoStore({ meta: { autoSetup: { userId: USER, step: 3, tapped: true, copied: true, seenAt: null, old: false } } }));
    if (help) await env.tap('弄不好？'); else env.doc.activeElement.blur();
    const was = env.doc.activeElement;
    srv.st.tested_at = iso(NOW + 5000);
    await env.leave(); await env.back();
    assert.equal(env.doc.activeElement === was, help);
    if (!help) assert.equal(env.focused(), '连上了');
    if (help) await env.tap('返回');
    page.close(); await env.wait(500);
  }
}));

test('回来只算一次：几个「回来」的事件一起来，也只往下一步；没按过大按钮，回来不动', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  await open(env, srv, autoStore());
  await env.leave(); await env.back();
  assert.equal(env.say(), SCREEN1);
  await env.tap('复制，去添加');
  await env.leave();
  await env.back(299);
  assert.equal(env.say(), SCREEN1, '先等 0.3 秒，让他看得到');
  await env.wait(1);
  assert.equal(env.say(), SCREEN2);
  env.win.fire('focus'); await env.wait(300);
  assert.equal(env.say(), SCREEN2);
}));

test('还没到的步骤：按了没反应、没有链接', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  await open(env, srv, autoStore());
  const cards = env.page().querySelectorAll('.su-card');
  assert.equal(cards.length, 3);
  assert.deepEqual(cards.map((c) => c.getAttribute('aria-disabled')), [null, 'true', 'true']);
  assert.deepEqual(cards.map((c) => c.getAttribute('aria-current')), ['step', null, null]);
  for (const c of cards.slice(1)) assert.equal(c.querySelectorAll('a, button').length, 0);
}));

test('App 重新载入（记忆清空）：停在第 2 步、第 1 步打勾，只问状态，不拿新密钥', (t) => withAuto(t, async (env) => {
  const srv = autoServer({ tested_at: null });
  const store = autoStore({ meta: { autoSetup: { userId: USER, step: 1, tapped: true, copied: true, seenAt: null, old: false } } });
  await open(env, srv, store);
  assert.equal(env.say(), SCREEN2);
  await env.wait(20_000);
  assert.deepEqual([...new Set(srv.actions())], ['status']);
  assert.deepEqual(store.meta.get('autoSetup').step, 2, '存起来：再关掉也停在这里');
}));

test('别的账号留下的进度不算', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  await open(env, srv, autoStore({ meta: { autoSetup: { userId: 'someone-else', step: 3, tapped: true, copied: true, seenAt: null, old: true } } }));
  assert.equal(env.say(), SCREEN1);
}));

test('站主已经连上：开几次都只问状态；没有「再加一次」', (t) => withAuto(t, async (env) => {
  const srv = autoServer({ state: 'on', tested_at: iso(NOW - 1000), seen_at: iso(NOW - 500) });
  const store = autoStore();
  for (let i = 0; i < 3; i += 1) {
    const p = await open(env, srv, store, { owner: true });
    assert.equal(env.say(), DONE.replace('|再加一次', ''));
    await env.wait(60_000);
    p.close(); await env.wait(500);
  }
  assert.deepEqual([...new Set(srv.actions())], ['status']);
  assert.equal(srv.actions().length, 3, '连上了就不用一直问');
  assert.deepEqual(env.announced(), [], '本来就连上了：不用另外念');
}));

test('连上以后按「再打开一次」：上面照样写连上了，那张打开；回来收起，手机里不记', (t) => withAuto(t, async (env) => {
  const srv = autoServer({ state: 'on', seen_at: iso(NOW - 1000) }); // 只收过通知，没按过 ▶
  const store = autoStore();
  await open(env, srv, store);
  await env.tap('再打开一次');
  assert.match(env.say(), /连上了\|下次用 TNG/);
  assert.match(env.say(), new RegExp(S2));
  await env.tap('打开快捷指令');
  await env.leave(); await env.back();
  assert.equal(env.say(), DONE);
  assert.ok(!store.meta.get('autoSetup'));
  assert.deepEqual([...new Set(srv.actions())], ['status']);
}));

test('已经连上了，又按「再加一次」：先问；按不用什么都不做；按换新的才换，只换一次，从第 1 步重来', (t) => withAuto(t, async (env) => {
  const srv = autoServer({ state: 'on', tested_at: iso(NOW - 9000), seen_at: iso(NOW - 8000) });
  const store = autoStore();
  await open(env, srv, store);
  await env.tap('再加一次');
  assert.match(env.say(env.doc.body), /要换新的吗？\|再加一次会换一把新的密钥，原本那张就不会记了。\|/);
  await env.tap('不用');
  assert.equal(env.say(), DONE);
  assert.deepEqual([...new Set(srv.actions())], ['status']);
  await env.tap('再加一次');
  await env.tap('换新的');
  await env.wait(500);
  assert.equal(srv.actions().filter((a) => a === 'reset').length, 1);
  assert.equal(env.say(), SCREEN1.replace(S1, OLD), '手机上还有旧的一张：先叫他删');
  await env.wait(20_000);
  assert.equal(env.say(), SCREEN1.replace(S1, OLD), '以前收过的那则不算连上');
  srv.st.seen_at = iso(NOW - 1); // 旧的密钥刚好又送来一则（新的还没复制）
  await env.wait(10_000);
  assert.equal(env.say(), SCREEN1.replace(S1, OLD));
  await env.tap('复制，去添加');
  assert.deepEqual(env.board, srv.keys);
  await env.leave(); await env.back();
  assert.equal(env.say(), SCREEN2);
  srv.st.seen_at = iso(NOW + 60_000);
  await env.wait(10_000);
  assert.equal(env.say(), DONE, '复制以后才来的通知＝连上了');
}));

test('换新的没成功（没网、太多次）：照旧写连上了，把原因说出来；再按还是先问', (t) => withAuto(t, async (env) => {
  const srv = autoServer({ state: 'on', tested_at: iso(NOW - 9000) });
  const store = autoStore();
  await open(env, srv, store);
  srv.hook.reset = () => [429, { error: '密钥产生太多次了，明天这个时候再试。' }];
  await env.tap('再加一次'); await env.tap('换新的'); await env.wait(500);
  assert.equal(env.toast(), '密钥产生太多次了，明天这个时候再试。');
  assert.equal(env.say().replace(/\|密钥产生太多次了.*$/, ''), DONE);
  assert.ok(!store.meta.get('autoSetup'));
}));

test('复制不到：停在第 1 步、写一句，密钥不画出来；再按一次就好', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const store = autoStore();
  await open(env, srv, store);
  await env.tap('复制，去添加');
  await env.leave(30_000); await env.back();
  assert.match(env.say(), new RegExp(`${S1}\\|复制，去添加`));
  assert.equal(env.toast(), '没复制到，再按一次', '回来还看得到');
  assert.equal(store.meta.get('autoSetup').copied, false);
  noKey(env, store);
  env.clip.mode = 'ok';
  await env.tap('复制，去添加');
  assert.equal(env.toast(), null);
  await env.leave(); await env.back();
  assert.equal(env.say(), SCREEN2);
}, { clipboard: 'no' }));

test('等剪贴簿的时候已经连上了：后来说没复制到也不管，不留纪录', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const store = autoStore();
  await open(env, srv, store);
  let fail;
  env.clip.writeText = () => new Promise((_, no) => { fail = no; });
  await env.tap('复制，去添加');
  srv.st.tested_at = iso(NOW);
  await env.wait(2000);
  assert.equal(env.say(), DONE);
  fail(new Error('NotAllowed')); await env.settle();
  assert.equal(store.meta.get('autoSetup'), null);
  assert.equal(env.toast(), null);
}));

test('没网络时按「复制，去添加」：挡下、写一句；有网络了照样能做', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  await open(env, srv, autoStore());
  env.win.navigator.onLine = false;
  const ev = await env.tap('复制，去添加');
  assert.equal(ev.defaultPrevented, true);
  assert.equal(env.toast(), '现在没有网络，有网络了再按');
  assert.deepEqual(env.board, []);
  env.win.navigator.onLine = true;
  assert.equal((await env.tap('复制，去添加')).defaultPrevented, false);
  assert.deepEqual(env.board, srv.keys);
}));

test('开页的时候没网：还不知道连上了没有，不画步骤、只说原因；网络回来自己接着做', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  env.win.navigator.onLine = false;
  await open(env, srv, autoStore());
  assert.equal(env.say(), `${HEAD}暂时连不上，请稍后再试`);
  assert.equal(env.toast(), null, '同一句不写两次');
  assert.equal(env.announced().filter((x) => x === '暂时连不上，请稍后再试').length, 1);
  await env.wait(2000);
  assert.deepEqual(env.announced(), [], '再问不到：不重复念');
  env.win.navigator.onLine = true;
  await env.wait(2000);
  assert.equal(srv.keys.length, 1);
  assert.equal(env.say(), SCREEN1);
}));

test('做到一半、开页没网：照停在那一步，原因写在提示条', (t) => withAuto(t, async (env) => {
  env.win.navigator.onLine = false;
  await open(env, autoServer({}), autoStore({ meta: { autoSetup: { userId: USER, step: 2, tapped: false, copied: true, seenAt: null, old: false } } }));
  assert.equal(env.toast(), '暂时连不上，请稍后再试');
  assert.ok(env.say().startsWith(SCREEN2));
}));

test('回来换到下一步：看得到那张卡；字很大、卡比画面高，就从卡的最上面看起', (t) => withAuto(t, async (env) => {
  await open(env, autoServer(null), autoStore());
  const cards = env.page().querySelectorAll('.su-card');
  env.page().querySelector('.su-body').clientHeight = 500;
  cards[1].offsetHeight = 400; cards[2].offsetHeight = 900;
  await env.tap('复制，去添加'); await env.leave(); await env.back();
  await env.tap('打开快捷指令'); await env.leave(); await env.back();
  assert.deepEqual(env.scrolled.map(([el, block]) => [cards.indexOf(el), block]), [[1, 'nearest'], [2, 'start']]);
}));

test('剪贴簿还没回应、页面就被关掉：记得按过，再打开是第 2 步', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const store = autoStore();
  const p = await open(env, srv, store);
  env.clip.writeText = () => new Promise(() => {}); // iPhone 切去「快捷指令」，这一页等不到回应
  await env.tap('复制，去添加');
  p.close(); await env.wait(500);
  await open(env, srv, store);
  assert.equal(env.say(), SCREEN2);
}));

test('剪贴簿后来说没复制到：关了页也还原，再打开还是第 1 步', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const store = autoStore();
  const p = await open(env, srv, store);
  let fail;
  env.clip.writeText = () => new Promise((_, no) => { fail = no; });
  await env.tap('复制，去添加');
  p.close();
  fail(new Error('NotAllowed')); await env.settle();
  assert.equal(env.toast(), null, '页都关了：不再跳提示条');
  assert.deepEqual([store.meta.get('autoSetup').tapped, store.meta.get('autoSetup').copied], [false, false]);
  await env.wait(500);
  await open(env, srv, store);
  assert.equal(env.say(), SCREEN1);
}));

test('还在拿密钥：按钮写正在准备…、按了不离开；好了才能按', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  let release;
  srv.hook.create = async (act) => { await new Promise((r) => { release = r; }); return act(); };
  await open(env, srv, autoStore());
  const go = env.find('正在准备…');
  assert.equal((await env.tap(go)).defaultPrevented, true);
  assert.deepEqual(env.board, []);
  release(); await env.settle();
  assert.ok(env.has('复制，去添加'));
  assert.ok(!env.announced().includes('复制，去添加'), '开页自己拿的：不出声');
}));

test('拿了密钥、没复制就重新载入：开页 5 次都不会换新的；按了才换，不用问', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  const store = autoStore({ meta: { autoSetup: { userId: USER, step: 1, tapped: false, copied: false, seenAt: null, old: false } } });
  for (let i = 0; i < 5; i += 1) { const p = await open(env, srv, store); assert.equal(env.say(), SCREEN1); p.close(); await env.wait(500); }
  assert.deepEqual([...new Set(srv.actions())], ['status']);
  await open(env, srv, store);
  assert.equal((await env.tap('复制，去添加')).defaultPrevented, true);
  assert.equal(srv.actions().filter((a) => a === 'reset').length, 1);
  assert.equal((await env.tap('复制，去添加')).defaultPrevented, false);
  assert.deepEqual(env.board, srv.keys);
}));

test('关掉这一页再打开：还是同一把密钥，不用再拿', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const store = autoStore();
  const p = await open(env, srv, store);
  p.close(); await env.wait(500);
  await open(env, srv, store);
  await env.tap('复制，去添加');
  assert.deepEqual(env.board, srv.keys);
  assert.equal(srv.keys.length, 1);
}));

test('拿好密钥、关掉这一页以后被停用了：再打开要拿新的一把，不复制作废的那把', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const store = autoStore();
  const p = await open(env, srv, store);
  p.close(); await env.wait(500);
  srv.st = null; // 在「自动记账」按了［停用］
  await open(env, srv, store);
  await env.tap('复制，去添加');
  assert.equal(srv.keys.length, 2);
  assert.deepEqual(env.board, [srv.keys[1]]);
}));

test('两台设备：这台拿了没复制，另一台换新的、贴好了 → 这台打开只看到连上了', (t) => withAuto(t, async (env) => {
  const srv = autoServer({ tested_at: iso(NOW - 10) });
  await open(env, srv, autoStore({ meta: { autoSetup: { userId: USER, step: 1, tapped: false, copied: false, seenAt: null, old: false } } }));
  assert.equal(env.say(), DONE);
  assert.deepEqual([...new Set(srv.actions())], ['status']);
}));

test('钥匙是另一台拿的、还没连上：停在第 2 步；按再加一次先问', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  await open(env, srv, autoStore());
  assert.equal(env.say(), SCREEN2);
  await env.tap('再加一次');
  await env.tap('不用');
  assert.equal(env.say(), SCREEN2);
  assert.deepEqual([...new Set(srv.actions())], ['status']);
  await env.tap('打开快捷指令');
  await env.leave(); await env.back();
  assert.equal(env.say(), SCREEN3);
}));

test('钥匙没了（别处停用了）：拿新的，从第 1 步、先删旧的；拿不到也停在第 1 步', (t) => withAuto(t, async (env) => {
  const old = { autoSetup: { userId: USER, step: 3, tapped: true, copied: true, seenAt: null, old: false } };
  const srv = autoServer(null);
  await open(env, srv, autoStore({ meta: old }));
  assert.equal(env.say(), SCREEN1.replace(S1, OLD));
  assert.equal(srv.keys.length, 1);
  env.page().querySelector('.nav-back') && await env.tap('返回');
  mod._resetSetup();
  const no = autoServer(null);
  no.hook.create = () => [429, { error: '密钥产生太多次了，明天这个时候再试。' }];
  const store = autoStore({ meta: old });
  await open(env, no, store);
  assert.equal(env.toast(), '密钥产生太多次了，明天这个时候再试。');
  assert.match(env.say(), new RegExp(`${S1}\\|复制，去添加`));
  assert.equal(store.meta.get('autoSetup').copied, true, '没拿到：手机里照旧');
  await env.wait(60_000);
  assert.equal(no.actions().filter((a) => a === 'create').length, 1, '不会自己一直拿');
}));

test('正在重开第 2 步时连上了：那张收起来', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  await open(env, srv, autoStore({ meta: { autoSetup: { userId: USER, step: 3, tapped: false, copied: true, seenAt: null, old: false } } }));
  await env.tap('再打开一次');
  srv.st.tested_at = iso(NOW);
  await env.wait(2000);
  assert.equal(env.say(), DONE);
}));

test('动画：换步才动；同一个样子又问到一次，不重播；减少动态效果＝都不动', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const moved = [];
  let stopped = 0;
  const mk = env.doc.createElement;
  env.doc.createElement = (tag) => { const el = mk(tag); el.animate = (kf, o) => { moved.push([el.className, o.duration, o.delay]); return { cancel() {} }; }; el.getAnimations = () => { stopped += 1; return []; }; return el; };
  await open(env, srv, autoStore());
  await env.wait(10_000);
  assert.deepEqual(moved, [], '一打开、一直问：都不动');
  await env.tap('复制，去添加'); await env.leave(); await env.back();
  assert.deepEqual(moved, [['su-ill', 340, 80], ['su-text', 340, 120], ['info-action su-go', 340, 160], ['su-n', 400, 0]]);
  moved.length = 0; stopped = 0;
  await env.wait(6000);
  assert.deepEqual([moved, stopped], [[], 0], '没变就不碰正在播的');
  srv.st.tested_at = iso(NOW);
  await env.wait(6000);
  assert.deepEqual(moved, [['su-n', 400, 0], ['su-n', 400, 0], ['bot', 520, 0], ['su-done-title', 340, 160], ['', 340, 220]]);
  globalThis.matchMedia = (q) => ({ matches: q.includes('reduce') });
  try {
    moved.length = 0;
    await env.tap('再打开一次');
    assert.deepEqual(moved, []);
  } finally { delete globalThis.matchMedia; }
}));

test('手上有密钥、还没连上，按再加一次：直接打开第 1 步，不换；做完回到第 2 步', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const store = autoStore();
  await open(env, srv, store);
  await env.tap('复制，去添加'); await env.leave(); await env.back();
  await env.tap('打开快捷指令'); await env.leave(); await env.back();
  assert.equal(env.say(), SCREEN3);
  await env.tap('再加一次');
  assert.match(env.say(), new RegExp(S1));
  assert.equal(env.focused(), '添加快捷指令');
  assert.equal(store.meta.get('autoSetup').step, 3, '还没按大按钮：不存');
  await env.tap('复制，去添加'); await env.leave(); await env.back();
  assert.equal(env.say(), SCREEN2);
  assert.equal(srv.keys.length, 1);
}));

test('第一次拿，服务器其实给了、回应没到：写没准备好，再按一次就换一把，不用问', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  srv.hook.create = (act) => { act(); throw new Error('timeout'); };
  await open(env, srv, autoStore());
  assert.equal(env.toast(), '没准备好，再按一次');
  assert.ok(env.say().startsWith(SCREEN1));
  await env.tap('复制，去添加'); await env.settle();
  await env.tap('复制，去添加');
  assert.deepEqual(env.board, [srv.keys[1]]);
  assert.deepEqual(srv.actions().filter((a) => a !== 'status'), ['create', 'reset']);
}));

test('换新的，服务器其实换好了、回应没到：写没准备好，再按一次就接着做', (t) => withAuto(t, async (env) => {
  const srv = autoServer({ state: 'on', tested_at: iso(NOW - 9000), seen_at: iso(NOW - 8000) });
  const store = autoStore();
  await open(env, srv, store);
  srv.hook.reset = (act) => { act(); throw new Error('断线'); };
  await env.tap('再加一次'); await env.tap('换新的'); await env.wait(500);
  assert.equal(env.toast(), '没准备好，再按一次');
  assert.ok(env.has('复制，去添加'), '不会一直停在正在准备…');
  delete srv.hook.reset;
  assert.equal((await env.tap('复制，去添加')).defaultPrevented, true);
  assert.equal((await env.tap('复制，去添加')).defaultPrevented, false);
  assert.deepEqual(env.board, [srv.keys[srv.keys.length - 1]]);
}));

test('拿到新密钥，那一下状态问不到：以前收过的那则不会被当成连上', (t) => withAuto(t, async (env) => {
  const srv = autoServer({ state: 'on', tested_at: iso(NOW - 9000), seen_at: iso(NOW - 8000) });
  await open(env, srv, autoStore());
  srv.hook.reset = (act) => { const r = act(); srv.hook.status = () => [500, {}]; return r; };
  await env.tap('再加一次'); await env.tap('换新的'); await env.wait(300);
  await env.tap('复制，去添加');
  delete srv.hook.status;
  await env.leave(); await env.back();
  await env.wait(10_000);
  assert.equal(env.say(), SCREEN2);
}));

test('第 3 步按过、满 8 秒没收到：换一句话；没网不算；再按一次换回来', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  const store = autoStore({ meta: { autoSetup: { userId: USER, step: 3, tapped: false, copied: true, seenAt: null, old: false } } });
  await open(env, srv, store);
  await env.wait(15_000);
  assert.equal(env.say(), SCREEN3, '还没按：不换');
  await env.tap('试一下'); await env.leave(); srv.down = true; await env.back();
  for (let i = 0; i < 6; i += 1) await env.wait(2000);
  assert.equal(env.say(), SCREEN3, '问不到不算没连上');
  srv.down = false;
  await env.leave(); await env.back();
  for (let i = 0; i < 3; i += 1) await env.wait(2000);
  assert.equal(env.say(), SCREEN3, '还没到 8 秒');
  for (let i = 0; i < 2; i += 1) await env.wait(2000);
  assert.equal(env.say(), SCREEN3.replace(S3, LATE));
  await env.tap('试一下');
  assert.equal(env.say(), SCREEN3, '又试一次：先换回来');
}));

test('回来了、步骤没变：自己翻开的那张不会被收起来', (t) => withAuto(t, async (env) => {
  const store = autoStore({ meta: { autoSetup: { userId: USER, step: 3, tapped: false, copied: true, seenAt: null, old: false } } });
  await open(env, autoServer({}), store);
  await env.tap('试一下'); await env.tap('再打开一次');
  const seen = env.say();
  assert.notEqual(seen, SCREEN3);
  await env.leave(); await env.back();
  assert.equal(store.meta.get('autoSetup').leftAt, null);
  assert.equal(env.say(), seen);
}));

test('问状态：回来后 0、2、4、6、8 秒，之后 5 秒一次，最多 3 分钟；看不见不问', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  await open(env, srv, autoStore({ meta: { autoSetup: { userId: USER, step: 2, tapped: false, copied: true, seenAt: null, old: false } } }));
  assert.equal(srv.log.length, 1);
  const at = [];
  for (let s = 1; s <= 30; s += 1) { const n = srv.log.length; await env.wait(1000); if (srv.log.length > n) at.push(s); }
  assert.deepEqual(at, [2, 4, 6, 8, 13, 18, 23, 28]);
  await env.leave(60_000);
  assert.equal(srv.log.length, 9, '看不见的时候不问');
  await env.back();
  assert.equal(srv.log.length, 10, '回来马上问');
  for (let s = 0; s < 400; s += 1) await env.wait(1000);
  const n = srv.log.length;
  assert.ok(n < 50, `3 分钟就停：${n}`);
  await env.wait(60_000);
  assert.equal(srv.log.length, n);
}));

/** 第 3 步、还没连上：第二次问状态卡在路上的时候按［试一下］，再放行。 */
async function stuck(env) {
  const srv = autoServer({});
  const page = await open(env, srv, autoStore({ meta: { autoSetup: { userId: USER, step: 3, tapped: false, copied: true, seenAt: null, old: false } } }));
  let release;
  srv.hook.status = async (act) => { delete srv.hook.status; await new Promise((r) => { release = r; }); return act(); };
  await env.wait(2000);
  await env.tap('试一下');
  release(); await env.settle();
  return { srv, page };
}
test('问到一半又按［试一下］：还是只有一条在问', (t) => withAuto(t, async (env) => {
  const { srv } = await stuck(env);
  const at = [];
  for (let s = 1; s <= 30; s += 1) { const n = srv.log.length; await env.wait(1000); for (let i = n; i < srv.log.length; i += 1) at.push(s); }
  assert.deepEqual(at, [2, 4, 6, 8, 13, 18, 23, 28]);
}));
test('问到一半又按［试一下］、然后关页：一次都不再问', (t) => withAuto(t, async (env) => {
  const { srv, page } = await stuck(env);
  await env.wait(1000);
  page.close();
  const n = srv.log.length;
  await env.wait(60_000);
  assert.equal(srv.log.length, n);
}));

test('读屏：换成「还没连上…」念一次；他按了才拿的密钥，拿好了念一次；没变的字不重写', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  await open(env, srv, autoStore({ meta: { autoSetup: { userId: USER, step: 3, tapped: true, copied: true, seenAt: null, old: false } } }));
  env.announced();
  const text = env.page().querySelector('.su-text');
  let writes = 0;
  const real = text.replaceChildren;
  text.replaceChildren = (...a) => { writes += 1; real.apply(text, a); }; // 假 DOM 改字就是叫这个
  let heard = [];
  for (let i = 0; i < 3; i += 1) { await env.wait(2000); heard = heard.concat(env.announced()); }
  assert.ok(!heard.includes(LATE));
  assert.equal(writes, 0, '问了三次、字没变：不动它，读屏的光标才不会掉');
  for (let i = 0; i < 10; i += 1) { await env.wait(2000); heard = heard.concat(env.announced()); }
  assert.equal(heard.filter((x) => x === LATE).length, 1);
  assert.equal(writes, 1);
  await env.tap('再加一次'); await env.tap('换新的'); await env.wait(500);
  assert.equal(env.announced().filter((x) => x === '复制，去添加').length, 1);
}));

test('停在第 1 步时他自己按了 ▶：一样换成连上了', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  await open(env, srv, autoStore());
  srv.st.tested_at = iso(NOW);
  await env.wait(2000);
  assert.equal(env.say(), DONE);
  assert.ok(env.page().querySelector('.su-done .bot'), '圆扣');
}));

test('关页以后：没有计时器再问、没有留着监听；晚到的回应不做事', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  const docs = env.docListeners('visibilitychange');
  let release;
  srv.hook.status = async (act) => { await new Promise((r) => { release = r; }); return act(); };
  const p = await open(env, srv, autoStore());
  assert.ok(env.winListeners.length > 0);
  p.close();
  release();
  await env.settle(); // 先让晚到的回应走完，再推时间：不然排好的下一次还没排上，看不出来
  await env.wait(60_000);
  assert.equal(srv.log.length, 1);
  assert.equal(env.winListeners.length, 0);
  assert.equal(env.docListeners('visibilitychange'), docs);
  assert.equal(depth(), 0);
}));

test('做完按完成、或返回：告诉打开它的那一页（onDone）', (t) => withAuto(t, async (env) => {
  const srv = autoServer({ tested_at: iso(NOW) });
  let n = 0;
  await open(env, srv, autoStore(), { onDone: () => { n += 1; } });
  await env.tap('完成');
  assert.equal(n, 1);
}));

test('连上了就把「开着」记下来：不用等他关掉这页，首页马上会问有没有等他按的', (t) => withAuto(t, async (env) => {
  const store = autoStore();
  await open(env, autoServer({ state: 'on', tested_at: iso(NOW) }), store);
  assert.equal(store.meta.get('autoFlag')?.state, 'on');
}));

test('弄不好？：6 条，照定过的字；返回键写返回', (t) => withAuto(t, async (env) => {
  await open(env, autoServer(null), autoStore());
  await env.tap('弄不好？');
  assert.equal(env.say(), ['返回', '弄不好？',
    '按住空格没有跳出「粘贴」', '先按一下空格，看到光标再按一次。',
    '「快捷指令」里找不到「自动记账」', '按「再加一次」，一直按到加好。',
    '写着密钥不对', '多半是没贴到。按「再加一次」，重新贴。',
    '按了灰色那条没看到开关', '往下找，开关在那一格的最下面。',
    '手机不到 iOS 27', '「设置 › 通用 › 软件更新」。先不更新的话，按首页的机器人写一句，一样能记。',
    '写着测试太多次', '等一小时再按。'].join('|'));
}));

test('示意图：读屏不念；第 3 张照真的画一句话和［取消］［好］；TNG 只写字、没有图', (t) => withAuto(t, async (env) => {
  await open(env, autoServer({}), autoStore({ meta: { autoSetup: { userId: USER, step: 3, tapped: false, copied: true, seenAt: null, old: false } } }));
  const ill = env.page().querySelector('.su-ill');
  assert.equal(ill.getAttribute('aria-hidden'), 'true');
  assert.equal(ill.textContent, '连上了。回记账就好。取消好');
  await env.tap('再打开一次');
  assert.equal(env.page().querySelector('.su-ill').textContent, '自动化已关闭1我收到来自 TNG eWallet 钱包 的通知时自动化2');
  assert.equal(env.page().querySelectorAll('img').length, 0);
}));

test('示意图第 1 张：那句跟母版的导入问题一字不差（没有引号）', (t) => withAuto(t, async (env) => {
  await open(env, autoServer({}), autoStore({ meta: { autoSetup: { userId: USER, step: 1, tapped: false, copied: true, seenAt: null, old: false } } }));
  assert.equal(env.page().querySelector('.su-ill').textContent, '配置此快捷指令按住下面空格，选粘贴文本粘贴1完成2');
}));

test('每一段字都黏过：三步、还没连上、连上了、弄不好？；问要不要换新的那句也是', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  const at = (step, o) => autoStore({ meta: { autoSetup: { userId: USER, step, tapped: false, copied: true, seenAt: null, old: false, ...o } } });
  for (const store of [at(1), at(1, { old: true }), at(2), at(3)]) { const p = await open(env, srv, store); allGlued(env); p.close(); await env.wait(500); }
  await open(env, srv, at(3));
  await env.tap('试一下'); await env.leave(); await env.back(); await env.wait(10_000);
  assert.ok(env.say().includes(LATE));
  allGlued(env);
  await env.tap('再加一次');
  const msg = env.doc.body.querySelector('.alert-message').textContent;
  assert.equal(msg, glue(plain(msg)));
  await env.tap('不用');
  srv.st.tested_at = iso(NOW); await env.leave(); await env.back();
  assert.match(env.say(), /连上了/);
  allGlued(env);
  srv.st.tested_at = null;
  await env.tap('完成'); await env.wait(500);
  await open(env, srv, at(2)); await env.tap('弄不好？');
  allGlued(env);
}));

// ---------- iPhone 把 App 关掉重开：自己打开到那一步（用户 2026-12-28 答第 2 题） ----------
const MIN = 60_000;
const left = (step, ago = 5 * MIN, o = {}) => ({ autoSetup: { userId: USER, step, tapped: true, copied: true, seenAt: null, old: false, leftAt: NOW - ago, ...o } });
async function relaunch(env, srv, store, opts = {}) {
  await need('reopenSetup')(store, SESSION, { fetchFn: srv.fetchFn, win: env.win, link: LINK, ...opts });
  await env.settle();
  return env.page() ? env.say() : null;
}

test('三颗大按钮都记下几点离开；活着回来就清掉；按返回离开也清掉', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const store = autoStore();
  await open(env, srv, store);
  const at = () => store.meta.get('autoSetup').leftAt ?? null;
  assert.equal(at(), null);
  for (const label of ['复制，去添加', '打开快捷指令', '试一下']) {
    const now = Date.now();
    await env.tap(label);
    assert.equal(at(), now, label);
    await env.leave(); await env.back();
    assert.equal(at(), null, `${label}：回来了`);
  }
  await env.tap('试一下');
  assert.ok(at());
  await env.tap('返回');
  assert.equal(at(), null, '自己按返回：不要再自动打开');
  assert.equal(store.meta.get('autoSetup').step, 3, '做到哪一步照样记着');
}));

test('重开 App：30 分钟内、还没连上 → 自己打开到那一步；只问状态，不拿新密钥', (t) => withAuto(t, async (env) => {
  for (const [step, want] of [[1, SCREEN2], [2, SCREEN3], [3, SCREEN3]]) {
    const srv = autoServer({});
    const store = autoStore({ meta: left(step) });
    assert.equal(await relaunch(env, srv, store), want, `第 ${step} 步离开的`);
    assert.deepEqual([...new Set(srv.actions())], ['status']);
    assert.equal(store.meta.get('autoSetup').leftAt, null, '打开过了：再重开一次不会又跳出来');
    await env.tap('返回'); await env.wait(500);
    assert.equal(depth(), 0);
    assert.equal(await relaunch(env, srv, store), null);
  }
}));

test('重开 App：第 3 步试成功了 → 也自己打开，看到「连上了」；只有一次', (t) => withAuto(t, async (env) => {
  // 按 ▶ 收到的，或刚好先来了一则真的通知
  for (const got of [{ tested_at: iso(NOW - MIN) }, { seen_at: iso(NOW - MIN) }]) {
    const srv = autoServer(got);
    const store = autoStore({ meta: left(3) });
    env.announced();
    assert.equal(await relaunch(env, srv, store), DONE, Object.keys(got)[0]);
    assert.deepEqual(env.announced(), ['连上了。下次用 TNG、Apple Pay 付款，会自己记']);
    assert.deepEqual([...new Set(srv.actions())], ['status'], '不拿新密钥');
    assert.equal(store.meta.get('autoSetup'), null);
    await env.tap('完成'); await env.wait(500);
    assert.equal(depth(), 0);
    assert.equal(await relaunch(env, srv, store), null, '看过了：再重开一次不会又跳出来');
  }
}));

test('重开 App：没复制到就离开的，停在第 1 步', (t) => withAuto(t, async (env) => {
  assert.equal(await relaunch(env, autoServer({}), autoStore({ meta: left(1, MIN, { tapped: false, copied: false }) })), SCREEN1);
}));

test('重开 App：这几种都不打开', (t) => withAuto(t, async (env) => {
  const none = async (what, srv, meta, opts) => assert.equal(await relaunch(env, srv, autoStore({ meta }), opts), null, what);
  await none('第 2 步离开、已经连上了', autoServer({ tested_at: iso(NOW) }), left(2));
  await none('第 3 步连上了，可是超过 30 分钟', autoServer({ tested_at: iso(NOW) }), left(3, 31 * MIN));
  await none('第 3 步连上了，可是自己按返回离开的', autoServer({ tested_at: iso(NOW) }), left(3, 0, { leftAt: null }));
  await none('第 3 步离开，后来停用了', autoServer(null), left(3));
  await none('超过 30 分钟', autoServer({}), left(2, 31 * MIN));
  await none('没有纪录', autoServer({}), {});
  await none('自己按返回离开的', autoServer({}), left(2, 0, { leftAt: null }));
  await none('没有母版链接', autoServer({}), left(2), { link: '' });
  await none('出现过阻挡画面', autoServer({}), left(2), { stopped: () => true });
  await none('钥匙没了（别处停用了）：不要自己跳出来又拿一把', autoServer(null), left(2));
  const quiet = autoServer({});
  await none('超过 30 分钟', quiet, left(2, 31 * MIN));
  assert.equal(quiet.log.length, 0, '不用打开的，连状态都不问');
}));

test('重开 App：等服务器的时候他已经打开别的东西 → 不盖上去', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  let go;
  srv.hook.status = async (act) => { await new Promise((r) => { go = r; }); return act(); };
  const p = need('reopenSetup')(autoStore({ meta: left(2) }), SESSION, { fetchFn: srv.fetchFn, win: env.win, link: LINK });
  await env.settle();
  const layer = pushLayer({ element: h('div') });
  go(); await p; await env.settle();
  assert.equal(depth(), 1);
  layer.close();
}));

test('重开 App 那一下没网、或服务器很慢：不知道连上了没有，照样打开；最多等 5 秒', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  srv.down = true;
  assert.equal(await relaunch(env, srv, autoStore({ meta: left(1) })), `${SCREEN2}|暂时连不上，请稍后再试`);
  await env.tap('返回'); await env.wait(500);
  const slow = autoServer({});
  slow.hook.status = (act, { signal }) => new Promise((ok, no) => { signal.addEventListener('abort', () => no(new Error('abort'))); });
  need('reopenSetup')(autoStore({ meta: left(1) }), SESSION, { fetchFn: slow.fetchFn, win: env.win, link: LINK });
  await env.settle();
  await env.wait(4999);
  assert.equal(depth(), 0);
  await env.wait(1);
  assert.equal(depth(), 1);
}));

test('重开 App：站主的那份一样没有「再加一次」', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  await relaunch(env, srv, autoStore({ meta: { ...left(2), ownerFlag: { userId: USER, value: true, checkedAt: NOW } } }));
  srv.st.tested_at = iso(NOW); await env.leave(); await env.back();
  assert.equal(env.say(), DONE.replace('|再加一次', ''));
}));

test('app.js 接线：画面都挂好了才看要不要自己打开；Telegram 里不做；阻挡画面出现过不开', () => {
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ');
  const call = 'if (!telegram) reopenSetup(store, session, { fetchFn, stopped: () => blockingShown })';
  assert.equal(app.split(call).length, 2);
  assert.ok(app.indexOf(call) > app.indexOf('watchPayLinks({ stopped'), '点通知进来的先开');
});

test('换了账号：上一个人的密钥不会给下一个人用', (t) => withAuto(t, async (env) => {
  const srv = autoServer(null);
  const p = await open(env, srv, autoStore());
  p.close(); await env.wait(500);
  const two = { ...SESSION, user_id: 'fake-user-2' };
  const srv2 = autoServer({});
  need('openSetupPage')(autoStore({ meta: { session: two, autoSetup: { userId: 'fake-user-2', step: 1, tapped: false, copied: false, seenAt: null, old: false } } }), two, { fetchFn: srv2.fetchFn, win: env.win, link: LINK });
  await env.settle();
  assert.equal((await env.tap('复制，去添加')).defaultPrevented, true, '手上没有他的密钥：先拿一把');
  assert.deepEqual(env.board, []);
}));

test('手机里只在变了才写：一直问状态不会一直写', (t) => withAuto(t, async (env) => {
  const store = autoStore({ meta: { autoSetup: { userId: USER, step: 2, tapped: false, copied: true, seenAt: null, old: false } } });
  let writes = 0;
  const set = store.setMeta;
  store.setMeta = (...a) => { writes += 1; return set(...a); };
  await open(env, autoServer({}), store);
  assert.equal(writes, 1, '第一次问到：写一次「有钥匙、还没连上」');
  await env.wait(2000); await env.wait(2000);
  assert.equal(writes, 1);
}));

test('站主第一次连上：第 1 步的「再加一次」跟着收起来', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  await open(env, srv, autoStore({ meta: { autoSetup: { userId: USER, step: 3, tapped: true, copied: true, seenAt: null, old: false } } }), { owner: true });
  assert.equal(env.say(), SCREEN3);
  srv.st.tested_at = iso(NOW);
  await env.wait(2000);
  assert.equal(env.say(), DONE.replace('|再加一次', ''));
}));

test('旧的那次查询晚到：不会把连上了盖回去', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  await open(env, srv, autoStore({ meta: { autoSetup: { userId: USER, step: 3, tapped: true, copied: true, seenAt: null, old: false } } }));
  let release;
  srv.hook.status = async (act) => { const r = act(); delete srv.hook.status; await new Promise((ok) => { release = ok; }); return r; };
  await env.wait(2000); // 这一次卡在路上
  srv.st.tested_at = iso(NOW);
  await env.leave(); await env.back();
  assert.equal(env.say(), DONE);
  release(); await env.settle();
  assert.equal(env.say(), DONE);
}));

test('按换新的以前发出的查询晚到（那时写着连上了）：不会盖掉第 1 步', (t) => withAuto(t, async (env) => {
  const srv = autoServer({});
  await open(env, srv, autoStore());
  srv.st.tested_at = iso(NOW);
  let release;
  srv.hook.status = async (act) => { const r = act(); delete srv.hook.status; await new Promise((ok) => { release = ok; }); return r; };
  await env.wait(2000);
  let changed;
  srv.hook.reset = async (act) => { const r = act(); await new Promise((ok) => { changed = ok; }); return r; };
  await env.tap('再加一次'); await env.tap('换新的');
  release(); await env.settle(); // 正在换的时候才到
  changed(); await env.settle();
  assert.match(env.say(), /1\|添加快捷指令/);
  await env.tap('复制，去添加');
  assert.deepEqual(env.board, srv.keys);
}));

test('换新的没成功、状态也问不到：照旧写连上了', (t) => withAuto(t, async (env) => {
  const srv = autoServer({ state: 'on', tested_at: iso(NOW - 9000) });
  await open(env, srv, autoStore());
  srv.hook.reset = () => { srv.hook.status = () => [500, {}]; return [429, { error: '密钥产生太多次了，明天这个时候再试。' }]; };
  await env.tap('再加一次'); await env.tap('换新的'); await env.wait(500);
  assert.match(env.say(), /连上了\|下次用 TNG/);
}));

test('复制慢了一点、他已经回来：等复制完才换到第 2 步', (t) => withAuto(t, async (env) => {
  await open(env, autoServer(null), autoStore());
  let done;
  env.clip.writeText = () => new Promise((ok) => { done = ok; });
  await env.tap('复制，去添加');
  await env.leave(); await env.back();
  assert.equal(env.say(), SCREEN1);
  done(); await env.settle();
  assert.equal(env.say(), SCREEN2);
}));
