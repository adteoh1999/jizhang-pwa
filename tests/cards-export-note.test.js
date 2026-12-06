// 第 4 件 A1 Task 17 Step 1（设计附录 A「A1 开工前补的字」；用户 2026-12-06 10:2x）：
// 有「导出 CSV」按钮的对话框，这台设备上有卡片（store.cards().length > 0）时，说明最后另起一行加
// 「卡包不会导出；已经同步的，换手机登录还在。」——登出（含 Mini App 解除连接）、Telegram 已解除连接、换账号（askReset）。
// 删除账号不加（卡片会跟着删）；第一次同步提醒不加（不会清资料）。没卡片、没有导出按钮时内文一字不变（旧测试锁着）。
// 登出、换账号只有卡片没同步：沿用现有「还有改动没同步」「还有没上传的改动」对话框（Task 6 已算进卡片）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { runSignOut, SIGNOUT_TEXT } from '../js/ui/sign-out.js';
import { runTgUnlinkMiniApp, TG_UNLINK_TEXT } from '../js/ui/tg-unlink.js';
import { runTgGone, TG_GONE_TEXT } from '../js/ui/tg-gone.js';
import { askReset, LOGIN_TEXT } from '../js/ui/login.js';
import { runDeleteAccount, DELETE_TEXT } from '../js/ui/delete-account.js';
import { createLoginFlow } from '../js/login-flow.js';

const NOTE = '卡包不会导出；已经同步的，换手机登录还在。';
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SESSION = { access_token: 'tok-A', refresh_token: 'ref-A', expires_at: Date.parse('2099-01-01T00:00:00Z'), user_id: 'u-A', email: 'a@example.invalid', platform: 'pwa' };
const CARD = { name: 'Maybank', type: '信用卡', first4: '5412', last4: '3456', dueKind: 'monthly', dueDay: 15 };
const TX = { kind: 'expense', amountMinor: 100, categoryId: 'food', occurredOn: '2026-12-05', note: '' };
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

/**
 * 一本账（owner u-A，原本的账都传上去了）。cards：几张没删除的卡；cardsSynced：卡片也传上去了；
 * deletedCard：另加一张卡再删掉（只剩已删除的卡＝这台设备没有卡片）；unsyncedTx：多 1 笔没上传的账。
 */
async function makeStore({ cards = 0, cardsSynced = false, deletedCard = false, unsyncedTx = true, owner = 'u-A' } = {}) {
  let n = 0;
  const store = createStore({ db: createMemoryDb(), uuid: () => U(++n) });
  await store.init();
  await store.setMetas({ session: SESSION, lastUserId: 'u-A', ...(owner ? { owner_user_id: owner } : {}) });
  await store.saveTransaction(TX);
  for (let i = 0; i < cards; i++) await store.saveCard({ ...CARD, name: `Maybank ${i + 1}` });
  if (deletedCard) {
    const c = await store.saveCard({ ...CARD, name: '删掉的卡' });
    await store.deleteCard(c.id);
  }
  await store.markUploaded('transactions', await store.pendingRows('transactions'), []);
  await store.markUploaded('categories', await store.pendingRows('categories'), []);
  if (cardsSynced) await store.markUploaded('cards', await store.pendingRows('cards'), []);
  if (unsyncedTx) await store.saveTransaction({ ...TX, amountMinor: 200 });
  assert.equal(store.cards().length, cards, '没删除的卡片数要对');
  return store;
}

// runSignOut 的依赖（都不连网、不碰 DOM）；对话框依序回 choices
function signOutDeps(store, { exportable, online = true, choices = [] } = {}) {
  const seen = { choices: [], confirms: [] };
  const ch = [...choices];
  const deps = {
    store, userId: 'u-A',
    dialogs: {
      choiceDialog: async (o) => { seen.choices.push(o); return ch.length ? ch.shift() : 'cancel'; },
      confirmDialog: async (o) => { seen.confirms.push(o); return false; },
      messageDialog: async () => {},
    },
    fetchFn: async (url) => { throw new Error(`测试不该连网：${url}`); },
    sync: { stop() {}, status: () => ({ state: 'idle' }), syncNow: async () => 'ok' },
    realtime: { stop() {} },
    onStartSync: async () => 'mine',
    storage: { removeItem() {} },
    isOnline: () => online,
    reload() {}, announce() {}, onBusy() {},
    block: () => () => {},
    exportCsv: () => {},
    ...(exportable === undefined ? {} : { exportable }),
  };
  return { seen, deps };
}

// ---------- 登出 ----------
test('登出：有卡片＋有没同步的账（有「导出 CSV」）→ 内文原本那句后面另起一行加卡包那句（句尾有「。」）', async () => {
  const { seen, deps } = await signOutDeps(await makeStore({ cards: 2 }));
  assert.equal(await runSignOut(deps), 'cancel');
  const o = seen.choices.at(-1);
  assert.ok(o.buttons.some((b) => b.label === SIGNOUT_TEXT.exportLabel), '这个对话框要有「导出 CSV」');
  assert.equal(o.message, `登出会遗失这些记录。\n${NOTE}`);
  assert.equal(o.message.split('\n').at(-1), NOTE, '最后一行是卡包那句');
  assert.ok(NOTE.endsWith('。'));
});

test('登出：没卡片（一张都没有、只剩已删除的卡）→ 内文一字不变', async () => {
  for (const opt of [{}, { deletedCard: true }]) {
    const { seen, deps } = signOutDeps(await makeStore(opt));
    await runSignOut(deps);
    assert.equal(seen.choices.at(-1).message, '登出会遗失这些记录。', JSON.stringify(opt));
  }
});

test('登出：没有「导出 CSV」（exportable false）→ 有卡片也不加', async () => {
  const { seen, deps } = signOutDeps(await makeStore({ cards: 1 }), { exportable: false });
  await runSignOut(deps);
  const o = seen.choices.at(-1);
  assert.ok(!o.buttons.some((b) => b.label === SIGNOUT_TEXT.exportLabel));
  assert.equal(o.message, '登出会遗失这些记录。');
});

test('登出：都同步了（一个确认框，没有导出按钮）→ 有卡片也不加', async () => {
  const { seen, deps } = signOutDeps(await makeStore({ cards: 1, cardsSynced: true, unsyncedTx: false }));
  await runSignOut(deps);
  assert.equal(seen.choices.length, 0);
  assert.equal(seen.confirms.at(-1).message, SIGNOUT_TEXT.plainMessage);
});

test('登出：离线（内文有原因那行）→ 卡包那句排在最后', async () => {
  const { seen, deps } = signOutDeps(await makeStore({ cards: 1 }), { online: false });
  await runSignOut(deps);
  assert.equal(seen.choices.at(-1).message, `登出会遗失这些记录。\n现在离线，无法同步，也要连上网络才能再登录。\n${NOTE}`);
});

test('登出：只有卡片没同步 → 沿用「还有改动没同步」那个对话框（四个按钮），最后一行是卡包那句', async () => {
  const { seen, deps } = signOutDeps(await makeStore({ cards: 1, unsyncedTx: false }));
  await runSignOut(deps);
  const o = seen.choices.at(-1);
  assert.equal(o.title, '还有改动没同步');
  assert.deepEqual(o.buttons.map((b) => b.label), ['先同步', '导出 CSV', '仍要登出', '取消']);
  assert.equal(o.message, `登出会遗失这些记录。\n${NOTE}`);
});

// ---------- Mini App 解除连接（走登出流程；能分享 CSV 才有「导出 CSV」） ----------
async function withShare(canShare, fn) {
  const orig = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { canShare: () => canShare, onLine: true }, configurable: true, writable: true });
  try { return await fn(); } finally {
    if (orig) Object.defineProperty(globalThis, 'navigator', orig);
    else delete globalThis.navigator;
  }
}
const miniDeps = (base) => ({
  ...base, env: { initData: 'INIT' },
  getSession: async () => ({ session: SESSION }),
  tgLink: async () => ({ ok: true, data: { ok: true } }),
  tgLogin: async () => null,
  logoutServer: () => {},
});

test('Mini App 解除连接：能分享 CSV（有「导出 CSV」）＋有卡片 → 最后一行是卡包那句；不能分享 → 不加', async () => {
  for (const [canShare, want] of [[true, `${TG_UNLINK_TEXT.mini.unsyncedMessage}\n${NOTE}`], [false, TG_UNLINK_TEXT.mini.unsyncedMessage]]) {
    const { seen, deps } = signOutDeps(await makeStore({ cards: 1 }));
    await withShare(canShare, () => runTgUnlinkMiniApp(miniDeps(deps)));
    const o = seen.choices.at(-1);
    assert.equal(o.buttons.some((b) => b.label === SIGNOUT_TEXT.exportLabel), canShare, `canShare=${canShare}`);
    assert.equal(o.message, want, `canShare=${canShare}`);
  }
});

// ---------- Telegram 已解除连接 ----------
function goneDeps(store, { exportable } = {}) {
  const seen = { choices: [] };
  return {
    seen,
    deps: {
      store, stop() {}, wipe: async () => true, reload() {},
      choice: async (o) => { seen.choices.push(o); return 'close'; },
      message: async () => {}, exportCsv: () => {}, closeMiniApp() {}, announceReset() {}, onClosed() {},
      confirm: async () => true,
      ...(exportable === undefined ? {} : { exportable }),
    },
  };
}
const GONE_EXPORT = `${TG_GONE_TEXT.message}${TG_GONE_TEXT.unsynced(1)}${TG_GONE_TEXT.keepHintExport}`;
const GONE_PLAIN = `${TG_GONE_TEXT.message}${TG_GONE_TEXT.unsynced(1)}${TG_GONE_TEXT.keepHint}`;

test('Telegram 已解除连接：有「导出 CSV」＋有卡片 → 原本内文后面另起一行加卡包那句', async () => {
  const { seen, deps } = goneDeps(await makeStore({ cards: 1 }), { exportable: true });
  assert.equal(await runTgGone(deps), 'closed');
  const c = seen.choices[0];
  assert.equal(c.buttons[0].label, TG_GONE_TEXT.exportLabel);
  assert.equal(c.message, `${GONE_EXPORT}\n${NOTE}`);
});

test('Telegram 已解除连接：没卡片 → 不变；有卡片但不能分享（没有导出）→ 不加；只有卡片没上传（没账、没有导出）→ 不加', async () => {
  let r = goneDeps(await makeStore({ deletedCard: true }), { exportable: true });
  await runTgGone(r.deps);
  assert.equal(r.seen.choices[0].message, GONE_EXPORT, '没卡片');
  r = goneDeps(await makeStore({ cards: 1 }), { exportable: false });
  await runTgGone(r.deps);
  assert.equal(r.seen.choices[0].message, GONE_PLAIN, '不能分享');
  r = goneDeps(await makeStore({ cards: 1, unsyncedTx: false }), { exportable: true });
  await runTgGone(r.deps);
  assert.ok(!r.seen.choices[0].buttons.some((b) => b.label === TG_GONE_TEXT.exportLabel), '没账：没有导出按钮');
  assert.equal(r.seen.choices[0].message, `${TG_GONE_TEXT.message}${TG_GONE_TEXT.unsynced(0)}${TG_GONE_TEXT.keepHint}`, '只有卡片没上传');
});

// ---------- 换账号（askReset） ----------
function resetDialogs() {
  const seen = [];
  return { seen, opts: { choice: async (o) => { seen.push(o); return 'cancel'; }, confirm: async () => false, exporter: () => () => {} } };
}

test('换账号：有「导出 CSV」＋有卡片 → 原本内文后面另起一行加卡包那句', async () => {
  const store = await makeStore({ cards: 1 });
  const d = resetDialogs();
  assert.equal(await askReset(store, { txCount: 1 }, d.opts), false);
  assert.equal(d.seen[0].buttons[0].label, LOGIN_TEXT.switchExport);
  assert.equal(d.seen[0].message, `${LOGIN_TEXT.switchMessage}\n${NOTE}`);
});

test('换账号：没卡片 → 不变；没有导出（exportable false）→ 有卡片也不加；store 没有 cards()（旧测试的 {}）→ 不变', async () => {
  let d = resetDialogs();
  await askReset(await makeStore({ deletedCard: true }), { txCount: 1 }, d.opts);
  assert.equal(d.seen[0].message, LOGIN_TEXT.switchMessage, '没卡片');
  d = resetDialogs();
  await askReset(await makeStore({ cards: 1 }), { txCount: 1 }, { ...d.opts, exportable: false });
  assert.equal(d.seen[0].message, LOGIN_TEXT.switchMessageNoExport, '没有导出');
  d = resetDialogs();
  await askReset({}, { txCount: 1 }, d.opts);
  assert.equal(d.seen[0].message, LOGIN_TEXT.switchMessage, 'store 没有 cards()');
});

test('换账号：只有卡片没上传 → 沿用「还有没上传的改动」那个对话框（txCount 0），最后一行是卡包那句', async () => {
  const store = await makeStore({ cards: 1, unsyncedTx: false });
  const d = resetDialogs();
  const switches = [];
  const B = { access_token: 'a', refresh_token: 'r', expires_at: Date.parse('2099-01-01T00:00:00Z'), user_id: 'u-B', email: 'b@example.invalid', platform: 'pwa' };
  const flow = createLoginFlow({
    api: {
      registerEmail: async () => ({ ok: true }), requestOtp: async () => ({ ok: true }),
      verifyOtp: async () => ({ ok: true, session: B }), discardSession: async () => {},
    },
    store, now: () => Date.parse('2026-12-06T10:00:00Z'),
    confirmReset: (info) => { switches.push(info); return askReset(store, info, d.opts); },
    onSignedIn: () => {},
  });
  flow.goEmail();
  await flow.submitEmail('b@example.invalid', '');
  await flow.inputCode('481203');
  assert.deepEqual(switches, [{ txCount: 0 }]);
  assert.equal(d.seen[0].title, '还有没上传的改动');
  assert.equal(d.seen[0].message, `${LOGIN_TEXT.switchMessage}\n${NOTE}`);
  assert.equal(store.cards().length, 1, '按取消：卡片还在');
});

// ---------- 不加的地方 ----------
test('删除账号：有卡片、有「先导出 CSV」→ 第一个对话框内文照旧，不加（卡片会跟着删）', async () => {
  const store = await makeStore({ cards: 2 });
  const seen = [];
  const r = await runDeleteAccount({
    store, userId: 'u-A', isOnline: () => true, reload() {}, onBusy() {},
    fetchFn: async (url) => { throw new Error(`测试不该连网：${url}`); },
    dialogs: { choiceDialog: async (o) => { seen.push(o); return 'cancel'; }, confirmDialog: async () => false, messageDialog: async () => {} },
    exportCsv: () => {},
  });
  assert.equal(r, 'cancel');
  assert.equal(seen[0].buttons[0].label, DELETE_TEXT.exportLabel);
  assert.equal(seen[0].message, DELETE_TEXT.firstMessage);
  assert.ok(!seen[0].message.includes('卡包'));
});

test('删除账号、第一次同步提醒的原始码不用卡包那句（去注释后）', () => {
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  for (const f of ['../js/ui/delete-account.js', '../js/ui/sync-prompt.js']) {
    const src = strip(read(f));
    assert.ok(src.length > 200, `${f} 读得到`);
    assert.doesNotMatch(src, /卡包不会导出|CARDS_EXPORT_NOTE|withCardsNote/, f);
  }
});
