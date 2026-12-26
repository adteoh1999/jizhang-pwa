// 头像：手机里存照片（js/store.js 的 pocketCache）、去服务器拿和换（js/pocket-api.js）。假 fetch，绝不连网；照片是编的字。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPockets } from '../js/pocket-api.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';

const A = 'u-A';
const P1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const P2 = 'bbbbbbbb-0000-4000-8000-000000000002';
const V = (n) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pic = (n) => `/9j/${String(n).padStart(4, 'A')}`;
const me = (av) => ({ no: 1, slot: 0, name: '假名1', me: true, owner: true, left: false, spent: null, ...(av !== undefined && { av }) });
const mate = (no, av, o = {}) => ({ no, slot: no - 1, name: `假名${no}`, me: false, owner: false, left: false, spent: 0, ...(av !== undefined && { av }), ...o });
const pocket = (id, members, o = {}) => ({ id, name: '假旅行', limit_minor: 100000, owner: true, invite: null, members, ...o });
const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };
const res = (status, obj) => new Response(JSON.stringify(obj), { status });
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { wait: () => p, open }; };

// server：{ list, rows, photos: { 'P no': [版本, 照片] }, mine }；answer(请求) 有回东西就用它的
async function setup(server = {}, { answer, online = () => true } = {}) {
  let t = Date.parse('2026-12-26T09:00:00.000Z');
  const db = createMemoryDb(); const writes = []; const raw = db.write.bind(db); db.write = (c) => { writes.push(c); return raw(c); };
  const store = createStore({ db, now: () => new Date((t += 1000)) });
  await store.init(); await store.setMeta('owner_user_id', A);
  let shouts = 0; store.subscribe(() => { shouts += 1; });
  const calls = []; const arrived = [];
  const fetchFn = async (url, init) => {
    const b = JSON.parse(init.body); calls.push(b);
    const own = answer && (await answer(b, calls)); if (own) return own;
    if (b.action === 'list') return res(200, { pockets: server.list });
    if (b.action === 'rows') return res(200, { pocket: server.list.find((p) => p.id === b.pocket), rows: [], more: false });
    if (b.action === 'avatar') { const [v = null, jpeg] = (b.pocket ? server.photos?.[`${b.pocket} ${b.no}`] : server.mine) ?? []; return res(200, v ? { v, jpeg } : { v: null }); }
    if (b.action === 'avatar_set') return res(200, { v: server.next });
    if (b.action === 'avatar_drop' || b.action === 'leave') return res(200, { ok: true });
    throw new Error(`没想到的动作 ${b.action}`);
  };
  const api = createPockets({ store, fetchFn, userId: A, isOnline: online, onPhoto: (v) => arrived.push([v, store.photo(v)]), getSession: async () => ({ session: { user_id: A, access_token: 'tok' } }) });
  const asked = () => calls.filter((c) => c.action === 'avatar').map((c) => (c.pocket ? `${c.pocket === P1 ? 'P1' : 'P2'} ${c.no}` : '自己'));
  return { db, store, api, calls, asked, arrived, fetchFn, writes, server, shouts: () => shouts };
}
const quiet = async (fn) => { const keep = [console.warn, console.error]; const lines = []; console.warn = (...a) => lines.push(a.join(' ')); console.error = console.warn; try { return { r: await fn(), lines }; } finally { [console.warn, console.error] = keep; } };
const save = (store, o) => store.savePockets(o, { owner: A });

// ---------- store ----------
test('存照片：存得进、读得到、重开 App 还在；不通知画面（首页不用白重画）', async () => {
  const { db, store, shouts } = await setup();
  assert.equal(store.photo(V(1)), null); assert.equal(store.photo(null), null); assert.equal(store.photo('constructor'), null); assert.equal(store.myPhoto(), null);
  await save(store, { list: [pocket(P1, [me(null), mate(2, V(1))])] }); const n = shouts();
  await save(store, { photos: { [V(1)]: pic(1) } });
  assert.equal(store.photo(V(1)), pic(1)); assert.equal(shouts(), n);
  const again = createStore({ db }); await again.init();
  assert.equal(again.photo(V(1)), pic(1)); assert.equal(again.pocketById(P1).members[1].av, V(1));
});

test('存照片：没有人在用的就丢掉——换了一张、退出、被删的 Pocket、我退出；晚到的带不回来；两个 Pocket 都有他，走了一个还在', async () => {
  const { store } = await setup();
  const two = [pocket(P1, [me(null), mate(2, V(1)), mate(3, V(2))]), pocket(P2, [me(null), mate(2, V(1))])];
  const fill = async () => { await save(store, { list: two }); await save(store, { photos: { [V(1)]: pic(1), [V(2)]: pic(2) } }); };
  const has = () => [store.photo(V(1)), store.photo(V(2))].map(Boolean);
  await fill(); assert.deepEqual(has(), [true, true]);
  await save(store, { rows: { [P1]: { pocket: pocket(P1, [me(null), mate(2, V(1)), mate(3, V(9))]), rows: [], more: false } } }); assert.deepEqual(has(), [true, false], '换了一张');
  await fill(); await save(store, { list: [pocket(P1, [me(null), mate(2, V(1)), mate(3, null, { left: true })])] }); assert.deepEqual(has(), [true, false], '退出');
  await fill(); await save(store, { list: [pocket(P1, [me(null), mate(2, V(1)), mate(3, V(2), { left: true })])] }); assert.deepEqual(has(), [true, false], '就算服务器说错，退出的人也不留');
  await fill(); await save(store, { drop: P1 }); assert.deepEqual(has(), [true, false], '我退出 P1：P2 还有 2 号');
  await save(store, { drop: P2 }); assert.deepEqual(has(), [false, false]);
  await save(store, { photos: { [V(1)]: pic(1) } }); assert.deepEqual(has(), [false, false], '晚到的不留');
});

test('存照片：换账号、登出清空一起没有；不是这个账号的不存', async () => {
  const { store, db } = await setup();
  await save(store, { list: [pocket(P1, [me(V(3)), mate(2, V(1))])] }); await save(store, { photos: { [V(1)]: pic(1), [V(3)]: pic(3) } });
  assert.equal(await store.savePockets({ photos: { [V(1)]: pic(9) } }, { owner: 'u-B' }), null); assert.equal(store.photo(V(1)), pic(1));
  await store.resetForAccount('u-B');
  assert.equal(store.photo(V(1)), null); assert.equal(store.myPhoto(), null);
  assert.ok(!JSON.stringify(await db.getMeta('pocketCache') ?? null).includes('/9j/'), '资料库里也没有');
});

test('自己的照片：清单里「我」的版本就是我的；一个 Pocket 都没有 → 不动；有我但没这一栏（旧资料库）→ 没有', async () => {
  const { store, db } = await setup();
  await save(store, { mine: V(3), photos: { [V(3)]: pic(3) } }); assert.equal(store.myPhoto(), V(3)); assert.equal(store.photo(V(3)), pic(3), '还没有 Pocket 也留着');
  { const again = createStore({ db }); await again.init(); assert.equal(again.myPhoto(), V(3), '重开 App 还记得'); }
  await save(store, { list: [] }); assert.equal(store.myPhoto(), V(3), '空的清单不动'); assert.equal(store.photo(V(3)), pic(3));
  await save(store, { list: [pocket(P1, [me(V(3)), mate(2)])] }); assert.equal(store.photo(V(3)), pic(3));
  await save(store, { drop: P1 }); assert.equal(store.photo(V(3)), pic(3), '退出了 Pocket，自己的还在');
  await save(store, { list: [pocket(P1, [me(V(4))])] }); assert.equal(store.myPhoto(), V(4), '别的手机换过'); assert.equal(store.photo(V(3)), null);
  await save(store, { list: [pocket(P1, [me()])] }); assert.equal(store.myPhoto(), null, '旧资料库');
});

test('自己的照片：换了以后每个 Pocket 里的「我」一起变，别人不动；拿掉也是；只拿一个 Pocket 的账，另一个里的我也跟着', async () => {
  const { store } = await setup();
  const avs = () => store.pockets().map((p) => p.members.map((m) => m.av));
  await save(store, { list: [pocket(P1, [me(null), mate(2, V(1))]), pocket(P2, [mate(1, V(2)), { ...me(null), no: 2 }])] });
  await save(store, { mine: V(3), photos: { [V(3)]: pic(3) } }); assert.deepEqual(avs(), [[V(3), V(1)], [V(2), V(3)]]);
  await save(store, { rows: { [P1]: { pocket: pocket(P1, [me(V(4)), mate(2, V(1))]), rows: [], more: false } } }); assert.deepEqual(avs(), [[V(4), V(1)], [V(2), V(4)]]); assert.equal(store.myPhoto(), V(4));
  await save(store, { mine: null }); assert.deepEqual(avs(), [[null, V(1)], [V(2), null]]); assert.equal(store.photo(V(4)), null);
});

test('旧资料照常：没有照片那两栏、Pocket 没有成员名单、没有版本那一栏，都不会坏，也不会多出栏位', async () => {
  const { store, db } = await setup();
  const old = pocket(P1, [me(), mate(2)]); await save(store, { list: [old, { id: P2, name: '假', limit_minor: 1 }] });
  assert.deepEqual(store.pocketById(P1).members, old.members, '一个字都没多'); assert.equal(store.pocketById(P2).members, undefined);
  const v = await db.getMeta('pocketCache'); delete v.photos; delete v.mine; await db.write({ meta: { pocketCache: v } });
  const again = createStore({ db }); await again.init(); assert.equal(again.photo(V(1)), null); assert.equal(again.myPhoto(), null); assert.equal(again.pockets().length, 2);
  assert.equal(await again.savePockets({ photos: { [V(1)]: pic(1) } }, { owner: A }), true);
});

// ---------- 去拿 ----------
test('去拿照片：拿完清单在背景拿，清单不等它；从最前面那张开始，一张一张；手机里有的、没放的、退出的不问；同一个人只问一次；存好才说', async () => {
  const g = gate(); let first = true;
  const { api, store, asked, arrived, calls, fetchFn } = await setup({
    list: [pocket(P1, [me(null), mate(2, V(1)), mate(3, null), mate(4, V(4), { left: true })]), pocket(P2, [me(null), mate(2, V(2)), mate(3, V(1))])],
    photos: { [`${P1} 2`]: [V(1), pic(1)], [`${P2} 2`]: [V(2), pic(2)], [`${P2} 3`]: [V(1), pic(1)] },
  }, { answer: (b) => { if (b.action === 'avatar' && first) { first = false; return g.wait().then(() => null); } return null; } });
  assert.deepEqual(await api.load(), { ok: true }); await flush();
  assert.deepEqual(asked(), ['P2 2'], '最前面那张是最后一个；一次一张');
  await api.load(); await api.rows(P1, 30); await flush(); assert.deepEqual(asked(), ['P2 2'], '还在拿：不会同时跑两轮');
  g.open(); await flush();
  assert.deepEqual(asked(), ['P2 2', 'P2 3']);
  assert.deepEqual(arrived, [[V(2), pic(2)], [V(1), pic(1)]]);
  assert.deepEqual(calls.filter((c) => c.action === 'avatar')[0], { pocket: P2, no: 2, action: 'avatar' });
  await api.load(); await api.rows(P1, 30); await flush(); assert.equal(asked().length, 2, '都有了：不再问'); assert.equal(store.photo(V(1)), pic(1));
  const again = createPockets({ store, fetchFn, userId: A, isOnline: () => true, getSession: async () => ({ session: { user_id: A, access_token: 'tok' } }) }); await again.load(); await flush(); assert.equal(asked().length, 2, '重开 App：手机里有的不问');
});

test('去拿照片：自己的（别的手机换的）也一起拿', async () => {
  const { api, store, asked } = await setup({ list: [pocket(P1, [me(V(3))])], photos: { [`${P1} 1`]: [V(3), pic(3)] } });
  await api.load(); await flush(); assert.deepEqual(asked(), ['P1 1']); assert.equal(store.myPhoto(), V(3)); assert.equal(store.photo(V(3)), pic(3));
});

test('去拿照片：没网络就停、下次再问；拿到一半断掉，前面的留着', async () => {
  let down = true;
  const { api, asked, store } = await setup({
    list: [pocket(P1, [me(null), mate(2, V(1)), mate(3, V(2)), mate(4, V(4))])], photos: { [`${P1} 2`]: [V(1), pic(1)], [`${P1} 3`]: [V(2), pic(2)], [`${P1} 4`]: [V(4), pic(4)] },
  }, { answer: (b) => { if (b.action === 'avatar' && b.no === 3 && down) throw new TypeError('net'); return null; } });
  await quiet(async () => { await api.load(); await flush(); }); assert.deepEqual(asked(), ['P1 2', 'P1 3'], '断了就停，不接着问 4 号'); assert.equal(store.photo(V(1)), pic(1));
  down = false; await api.rows(P1, 30); await flush(); assert.deepEqual(asked(), ['P1 2', 'P1 3', 'P1 3', 'P1 4'], '拿账的时候再问');
});

test('去拿照片：旧的函数不认得（400）→ 这次开 App 不再问，清单、账照常', async () => {
  const { api, asked } = await setup({ list: [pocket(P1, [me(null), mate(2, V(1)), mate(3, V(2))])] }, { answer: (b) => (b.action === 'avatar' ? res(400, { error: '看不懂这个请求' }) : null) });
  await quiet(async () => { for (let i = 0; i < 5; i += 1) { assert.deepEqual(await api.load(), { ok: true }); assert.deepEqual(await api.rows(P1, 30), { ok: true }); await flush(); } });
  assert.deepEqual(asked(), ['P1 2']);
});

test('去拿照片：说没有、版本对不上、不是照片 → 不存、这个版本不再问，接着问下一个；换了新版本就再问', async () => {
  const server = { list: [pocket(P1, [me(null), mate(2, V(1)), mate(3, V(2)), mate(4, V(4)), mate(5, V(5)), mate(6, V(6))])], photos: { [`${P1} 3`]: [V(9), pic(9)], [`${P1} 4`]: [V(4), 'iVBORw0K'], [`${P1} 5`]: [V(5), `/9j/${'A'.repeat(81920)}`], [`${P1} 6`]: [V(6), pic(6)] } };
  const { api, asked, store, arrived } = await setup(server);
  for (let i = 0; i < 3; i += 1) { await api.load(); await flush(); }
  assert.deepEqual(asked(), ['P1 2', 'P1 3', 'P1 4', 'P1 5', 'P1 6']); assert.deepEqual(arrived, [[V(6), pic(6)]]);
  for (const v of [V(1), V(2), V(4), V(5), V(9)]) assert.equal(store.photo(v), null);
  server.list = [pocket(P1, [me(null), mate(2, V(1)), mate(3, V(9)), mate(6, V(6))])]; await api.load(); await flush(); assert.deepEqual(asked().slice(5), ['P1 3']); assert.equal(store.photo(V(9)), pic(9));
});

test('去拿照片：版本不是编号的样子 → 不问；拿的时候那个人退出了 → 不留；拿的时候清单又变 → 接着拿新的', async () => {
  const bad = await setup({ list: [pocket(P1, [me(null), mate(2, 'x'), mate(3, 5), mate(4, '__proto__'), mate(5, V(1).toUpperCase())])] }); await bad.api.load(); await flush(); assert.deepEqual(bad.asked(), []);
  const g = gate(); let first = true;
  const s = { list: [pocket(P1, [me(null), mate(2, V(1))])], photos: { [`${P1} 2`]: [V(1), pic(1)], [`${P1} 3`]: [V(2), pic(2)] } };
  const { api, store, asked, arrived } = await setup(s, { answer: (b) => { if (b.action === 'avatar' && first) { first = false; return g.wait().then(() => null); } return null; } });
  await api.load(); await flush(); s.list = [pocket(P1, [me(null), mate(2, null, { left: true }), mate(3, V(2))])]; await api.load(); g.open(); await flush();
  assert.equal(store.photo(V(1)), null); assert.deepEqual(asked(), ['P1 2', 'P1 3']); assert.equal(store.photo(V(2)), pic(2)); assert.deepEqual(arrived, [[V(2), pic(2)]], '没存的不说');
});

// ---------- 自己的 ----------
test('去拿照片：退出（或我自己退出）以后又加入，同一张照片会再拿一次，不会停在字', async () => {
  const inside = [pocket(P1, [me(null), mate(2, V(1))])];
  const { store, api, asked, server } = await setup({ list: inside, photos: { [`${P1} 2`]: [V(1), pic(1)] } });
  await api.load(); await flush(); assert.equal(store.photo(V(1)), pic(1));
  for (const away of [[pocket(P1, [me(null), mate(2, null, { left: true })])], []]) {
    server.list = away; await api.load(); await flush(); assert.equal(store.photo(V(1)), null);
    server.list = inside; await api.load(); await flush(); assert.equal(store.photo(V(1)), pic(1));
  }
  assert.deepEqual(asked(), ['P1 2', 'P1 2', 'P1 2']);
});

test('问自己的照片：这次开 App 只问一次；没有 → 空的；断线 → 下次再问；旧的函数 → 不再问；跟手机里一样就不写', async () => {
  const a = await setup({ mine: [V(3), pic(3)] }); assert.deepEqual(await a.api.mine(), { ok: true }); await a.api.mine(); assert.deepEqual(a.asked(), ['自己']); assert.equal(a.store.photo(a.store.myPhoto()), pic(3));
  assert.deepEqual(a.calls[0], { action: 'avatar' });
  const b = await setup({}); await save(b.store, { mine: V(3), photos: { [V(3)]: pic(3) } }); await b.api.mine(); assert.equal(b.store.myPhoto(), null, '别的手机拿掉了');
  let down = true; const c = await setup({ mine: [V(3), pic(3)] }, { answer: () => { if (down) throw new TypeError('net'); return null; } });
  await quiet(() => c.api.mine()); down = false; await c.api.mine(); assert.equal(c.store.myPhoto(), V(3)); assert.equal(c.asked().length, 2);
  const d = await setup({}, { answer: () => res(400, {}) }); await quiet(async () => { await d.api.mine(); await d.api.mine(); }); assert.equal(d.asked().length, 1);
  const e = await setup({ mine: [V(3), pic(3)] }); await save(e.store, { mine: V(3), photos: { [V(3)]: pic(3) } }); const n = e.writes.length; await e.api.mine(); assert.equal(e.writes.length, n);
  const f = await setup({ mine: [V(3), 'xx'] }); await save(f.store, { mine: V(4), photos: { [V(4)]: pic(4) } }); await f.api.mine(); assert.equal(f.store.myPhoto(), V(4), '看不懂的不收');
});

test('换照片：送上去、存起来、每个 Pocket 里的我一起换；拿掉也是', async () => {
  const { api, store, calls, arrived } = await setup({ next: V(7), list: [pocket(P1, [me(null)])] }); await api.load();
  assert.deepEqual(await api.setPhoto(pic(7)), { ok: true }); assert.deepEqual(calls[1], { jpeg: pic(7), action: 'avatar_set' });
  assert.equal(store.myPhoto(), V(7)); assert.equal(store.photo(V(7)), pic(7)); assert.equal(store.pocketById(P1).members[0].av, V(7)); assert.deepEqual(arrived, [], '自己换的，画面自己会放');
  assert.deepEqual(await api.setPhoto(null), { ok: true }); assert.deepEqual(calls[2], { action: 'avatar_drop' }); assert.equal(store.myPhoto(), null); assert.equal(store.photo(V(7)), null);
});

test('换照片不成功：原来的不动，说得出是哪一种；服务器回的看不懂＝不知道成功没', async () => {
  for (const [answer, reason] of [[() => { throw new TypeError('net'); }, 'net'], [() => res(503, {}), 'net'], [() => res(429, { code: 'limited' }), 'limited'], [() => res(400, {}), 'error'], [() => res(200, { v: 'x' }), 'net'], [() => res(200, {}), 'net']]) {
    const { api, store } = await setup({}, { answer }); await save(store, { mine: V(3), photos: { [V(3)]: pic(3) } });
    const { r } = await quiet(() => api.setPhoto(pic(7))); assert.deepEqual(r, { ok: false, reason }); assert.equal(store.myPhoto(), V(3)); assert.equal(store.photo(V(3)), pic(3));
  }
  const off = await setup({}, { online: () => false }); assert.deepEqual(await off.api.setPhoto(pic(7)), { ok: false, reason: 'offline' }); assert.equal(off.calls.length, 0);
});

test('换照片、拿掉没收到回应（服务器可能其实存好了）：下次进个人页再问一次，没有 Pocket 的人也对得上', async () => {
  for (const jpeg of [pic(3), null]) {
    let down = false; const server = { mine: [V(4), pic(4)] };
    const { api, store, asked } = await setup(server, { answer: (b) => (down && /^avatar_/.test(b.action) ? res(503, {}) : null) });
    await api.mine(); await api.mine(); assert.equal(asked().length, 1); assert.equal(store.myPhoto(), V(4));
    down = true; server.mine = jpeg ? [V(3), jpeg] : null; await quiet(async () => assert.equal((await api.setPhoto(jpeg)).reason, 'net'));
    assert.equal(store.myPhoto(), V(4)); await api.mine(); assert.equal(store.myPhoto(), jpeg ? V(3) : null); await api.mine(); assert.equal(asked().length, 2);
  }
});

test('换照片的时候：之前送出、晚到的清单、账、「自己的照片」都是旧的，盖不掉新的', async () => {
  for (const what of ['list', 'rows', 'mine']) {
    const g = gate(); let held = false; const old = [pocket(P1, [me(V(3))])]; const now = [pocket(P1, [me(V(7))])];
    const server = { next: V(7), list: old, photos: { [`${P1} 1`]: [V(3), pic(3)] }, mine: [V(3), pic(3)] };
    const { api, store } = await setup(server, { answer: (b) => {
      if (held || !(b.action === what || (what === 'mine' && b.action === 'avatar'))) return null;
      held = true; const late = what === 'list' ? { pockets: old } : what === 'rows' ? { pocket: old[0], rows: [], more: false } : { v: V(3), jpeg: pic(3) };
      return g.wait().then(() => res(200, late));
    } });
    await save(store, { list: old, photos: {} }); await save(store, { photos: { [V(3)]: pic(3) } });
    const slow = what === 'list' ? api.load() : what === 'rows' ? api.rows(P1, 30) : api.mine(); await flush(); assert.ok(held, what);
    server.list = now; server.mine = [V(7), pic(7)]; server.photos = { [`${P1} 1`]: [V(7), pic(7)] };
    assert.deepEqual(await api.setPhoto(pic(7)), { ok: true }); g.open(); await slow; await flush();
    assert.equal(store.myPhoto(), V(7), what); assert.equal(store.photo(V(7)), pic(7), what);
  }
});

test('日志：走过各种失败，没有照片、版本、编号', async () => {
  const { lines } = await quiet(async () => {
    for (const answer of [() => { throw new Error(pic(7)); }, () => res(400, { x: pic(7) })]) { const { api } = await setup({}, { answer }); await api.setPhoto(pic(7)); await api.mine(); }
    const { api, db } = await setup({ next: V(7) }); db.write = async () => { throw new Error(pic(7)); }; assert.deepEqual(await api.setPhoto(pic(7)), { ok: false, reason: 'error' });
  });
  assert.ok(lines.length >= 5, lines.join('\n')); assert.doesNotMatch(lines.join('\n'), /9j|[0-9a-f]{8}-/);
});
