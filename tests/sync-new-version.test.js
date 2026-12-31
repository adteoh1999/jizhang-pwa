// 新版第一次打开就把每天一次的完整对账提前做一次（用户 2026-12-21）：旧账缺的栏位（例如 source，给「AI」标签用）马上补上，不用等 24 小时。
// 完整对账（每天那次、新版那次都是同一条路）先等 whenCalm：开场还在退就等它退完，不跟开场动画抢。
// 测试资料一律假店名、假 uuid。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSync } from '../js/sync.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { stripComments } from './helpers/strip-comments.js';

const ME = 'u-1';
const NOW = Date.parse('2026-12-21T10:00:00Z');
const fakeUuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const jsonRes = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); };
const ROW = {
  id: fakeUuid(900), kind: 'expense', amount_minor: 4200, category_id: 'food', occurred_on: '2026-12-20', note: '假店甲',
  created_at: '2026-12-20T00:00:00+00:00', updated_at: '2026-12-20T00:00:00+00:00', deleted: false, server_updated_at: '2026-12-20T00:00:01.5+00:00',
};
const CURSOR = { ts: ROW.server_updated_at, id: ROW.id, at: NOW - 3600_000 }; // 一小时前就拉到这里：增量拉取不会再看到 ROW

// 假服务器：没带游标条件＝完整拉取的第一页 → 回整张表（账目只有 ROW，现在带 source）；带条件 → 空页。
async function setup({ version = 'v-old', fullSyncAt = NOW - 3600_000, whenCalm, onGet = () => null } = {}) {
  const db = createMemoryDb();
  const store = createStore({ db, now: () => new Date(NOW), uuid: () => fakeUuid(1) });
  await store.init();
  await store.setMeta('owner_user_id', ME);
  await store.markUploaded('categories', await store.pendingRows('categories'), []); // 默认分类当成早就传过
  await store.applyRemote('transactions', [ROW], { owner: ME }); // 旧版存下来的样子：没有 source
  await store.setMetas({ syncErrorVersion: version, fullSyncAt, ...Object.fromEntries(['transactions', 'categories'].map((t) => [`cursor:${t}`, CURSOR])) });
  assert.equal((await store.pendingRows('categories')).length, 0, '前提：没有待上传的');
  const cats = await db.getAll('categories');
  const gets = [];
  const posts = [];
  const fetchFn = async (url, init = {}) => {
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    if (init.method === 'POST') { posts.push(table); return jsonRes(201, JSON.parse(init.body).map((r) => ({ id: r.id, updated_at: r.updated_at }))); }
    const full = !u.searchParams.has('server_updated_at') && !u.searchParams.has('or');
    gets.push({ table, full });
    const special = onGet(table, full);
    if (special) return special;
    if (!full) return jsonRes(200, []);
    if (table === 'transactions') return jsonRes(200, [{ ...ROW, via: null, source: 'bot' }]);
    if (table === 'categories') return jsonRes(200, cats.map((c) => ({ ...c, server_updated_at: ROW.server_updated_at })));
    return jsonRes(200, []);
  };
  const sync = createSync({
    store, fetchFn, userId: ME, appVersion: 'v-new',
    getSession: async () => ({ session: { access_token: 'tok', user_id: ME } }),
    now: () => NOW, setTimer: () => 1, clearTimer: () => {}, isOnline: () => true, win: null, doc: null, locks: null,
    ...(whenCalm ? { whenCalm } : {}),
  });
  const fullTx = () => gets.filter((g) => g.table === 'transactions' && g.full).length;
  return { db, store, sync, gets, posts, fullTx, source: () => store.transactions()[0].source };
}

test('新版第一次同步：离上次完整对账才 1 小时，也马上做一次 → 旧账补上 source、记 fullSyncAt；不多一笔、不上传', async () => {
  const r = await setup();
  assert.equal(r.source(), undefined);
  assert.equal(await r.sync.syncNow(), 'ok');
  assert.equal(r.source(), 'bot');
  assert.equal(r.fullTx(), 1);
  assert.equal(await r.store.getMeta('fullSyncAt'), NOW);
  assert.equal(r.store.transactions().length, 1);
  assert.deepEqual(r.posts, []);
});

test('只提早一次：同一版第二轮回到增量；版本没变的打开也不提早', async () => {
  const r = await setup();
  await r.sync.syncNow();
  await r.sync.syncNow();
  assert.equal(r.fullTx(), 1);
  const same = await setup({ version: 'v-new' });
  assert.equal(await same.sync.syncNow(), 'ok');
  assert.equal(same.fullTx(), 0);
  assert.equal(same.source(), undefined);
});

test('新版那次对账中途断线 → 下一轮照样完整对账，不会漏掉', async () => {
  let bad = true;
  const r = await setup({ onGet: (table) => (bad && table === 'transactions' ? jsonRes(503, {}) : null) });
  const warn = console.warn;
  console.warn = () => {};
  try { assert.equal(await r.sync.syncNow(), 'fail'); } finally { console.warn = warn; }
  assert.equal(r.source(), undefined);
  bad = false;
  assert.equal(await r.sync.syncNow(), 'ok');
  assert.equal(r.source(), 'bot');
});

test('完整对账先等 whenCalm：等到之前一个下载都没发；等到了才下载', async () => {
  let go;
  const r = await setup({ whenCalm: () => new Promise((res) => { go = res; }) });
  const p = r.sync.syncNow();
  await settle();
  assert.equal(r.gets.length, 0);
  assert.equal(typeof go, 'function', 'whenCalm 有被叫到');
  go();
  assert.equal(await p, 'ok');
  assert.equal(r.source(), 'bot');
});

test('平常的增量同步不等 whenCalm（开 App 照旧马上拿新账）', async () => {
  let asked = 0;
  const r = await setup({ version: 'v-new', whenCalm: () => { asked += 1; return new Promise(() => {}); } });
  assert.equal(await r.sync.syncNow(), 'ok');
  assert.equal(asked, 0);
  assert.ok(r.gets.length > 0);
});

test('等 whenCalm 时停掉（登出、阻挡画面）→ 之后不下载、不写 fullSyncAt', async () => {
  let go;
  const r = await setup({ whenCalm: () => new Promise((res) => { go = res; }) });
  const p = r.sync.syncNow();
  await settle();
  r.sync.stop();
  go();
  assert.equal(await p, 'halt');
  assert.equal(r.gets.length, 0);
  assert.equal(await r.store.getMeta('fullSyncAt'), null);
});

test('每天那次（版本没变、上次是 25 小时前）也一样先等 whenCalm', async () => {
  let go;
  const r = await setup({ version: 'v-new', fullSyncAt: NOW - 25 * 3600_000, whenCalm: () => new Promise((res) => { go = res; }) });
  const p = r.sync.syncNow();
  await settle();
  assert.equal(r.gets.length, 0);
  go();
  assert.equal(await p, 'ok');
  assert.equal(r.fullTx(), 1);
});

test('记下新版本号那一步写不进去 → 下一轮整段重来，照样完整对账（先清时间、后记版本，顺序不能反）', async () => {
  const r = await setup();
  const write = r.db.write.bind(r.db);
  let bad = true;
  r.db.write = async (c) => {
    if (bad && c.meta && ('syncErrorVersion' in c.meta || 'fullSyncAt' in c.meta) && (seen += 1) === 2) { bad = false; throw new Error('假的写入失败'); }
    return write(c);
  };
  let seen = 0; // 两次写入的第二次丢错：顺序对的话，掉的是版本号
  const warn = console.warn;
  console.warn = () => {};
  try { assert.equal(await r.sync.syncNow(), 'fail'); } finally { console.warn = warn; }
  assert.equal(bad, false, '真的有丢错');
  assert.equal(await r.sync.syncNow(), 'ok');
  assert.equal(r.source(), 'bot');
});

test('app.js 接线：画首页的当下问开场还在不在（splashGone），在就等它退完再多等 CALM_AFTER_SPLASH_MS；按到期提醒进来的，还要等那张卡抽好（drawn）', () => {
  const app = stripComments(readFileSync(new URL('../js/app.js', import.meta.url), 'utf8'));
  assert.match(app, /import \{[^}]*\bsplashGone\b[^}]*\} from '\.\/splash\.js'/);
  const from = app.indexOf('function mountShell(');
  const to = app.indexOf('function enterApp(');
  assert.ok(from >= 0 && to > from);
  const shell = app.slice(from, to);
  const ask = shell.indexOf('const gone = splashGone();');
  const make = shell.indexOf('createSync({');
  assert.ok(ask >= 0 && make > ask, '先问、再建同步引擎');
  assert.match(shell.slice(make), /whenCalm: \(\) => \(gone \? gone\.then\(\(\) => new Promise\(\(r\) => setTimeout\(r, CALM_AFTER_SPLASH_MS\)\)\)\.then\(\(\) => drawn\) : drawn\)/);
});
