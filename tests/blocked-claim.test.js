// Task 12f：「请重新整理」的阻挡画面出现过，就不再问「开始同步」（用户 2026-12-13 停点 3：挡①开始同步对话框、不挡②设置页查状态）。
// 改之前（d568bcd 真浏览器量到）：对话框遇到阻挡画面本来就不叠（dialogs.js present 当成马上关掉），但 askSyncStart 因此回
// 'dismiss'，ensureClaimed 就写进 DISMISSED（替用户按了「以后再说」，重新整理后不再自动问）。
// app.js 一 import 就会跑 boot，所以读原文（去注释）检查接线；ensureClaimed 用记忆体资料库真的跑「ask 丢错」。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripComments } from './helpers/strip-comments.js';
import { ensureClaimed, createClaimRunner } from '../js/sync.js';
import { createStore } from '../js/store.js';
import { createMemoryDb } from './helpers/memory-db.js';
import { saveSession } from '../js/auth.js';

const app = stripComments(readFileSync(new URL('../js/app.js', import.meta.url), 'utf8'));
function between(src, a, b) {
  const i = src.indexOf(a);
  assert.ok(i >= 0, `找不到 ${a}`);
  const j = src.indexOf(b, i + a.length);
  assert.ok(j > i, `找不到 ${a} 之后的 ${JSON.stringify(b)}`);
  return src.slice(i, j);
}
const shell = () => between(app, 'function mountShell(', '\n}\n');

test('mountShell：阻挡画面出现过就不跑自动认领（runClaim(false) 前先看 blockingShown）；同步、Realtime 的 start 与设置页查状态照旧', () => {
  const s = shell();
  assert.equal(s.split('runClaim(false)').length - 1, 1, 'runClaim(false) 只有一处');
  assert.match(s, /^\s*if \(!blockingShown\) runClaim\(false\);\s*$/m, 'runClaim(false) 那一句前面就是 if (!blockingShown)');
  // 顺序照旧：sync.start → realtime.start → （没阻挡才）认领 → settings.enter（②设置页查状态不挡）
  assert.match(s, /\n\s*sync\.start\(\);\s*realtime\.start\(\);\s*if \(!blockingShown\) runClaim\(false\);\s*settings\.enter\(\);/);
  assert.doesNotMatch(s, /blockingShown[^;\n]*settings\.enter\(/, 'settings.enter() 不看 blockingShown');
});

test('认领的 ask：问之前再看一次 blockingShown——是就丢错结束（不开对话框、不回任何答案），判断在 askSyncStart 之前', () => {
  const ens = between(shell(), 'ensure: (fromUser, { consented = false } = {}) =>', 'onMine:');
  const head = "ask: consented ? async () => 'start' : async (n) => {";
  const i = ens.indexOf(head);
  assert.ok(i > 0, '找得到不是 consented 那支 ask（区块写法）');
  const body = ens.slice(i + head.length);
  const guard = body.indexOf('if (blockingShown) throw blockingError();');
  const ask = body.indexOf('askSyncStart(');
  assert.ok(guard >= 0, '找得到 if (blockingShown) throw blockingError();');
  assert.ok(ask > guard, `判断在 askSyncStart 之前（${guard}、${ask}）`);
  // 判断到问之间不准有 return：回 'start' 会认领；回别的 ensureClaimed 当成「以后再说」写 DISMISSED（js/sync.js ensureClaimed）
  assert.doesNotMatch(body.slice(0, ask), /\breturn\b/);
  // consented 那支（登出时按了「先同步」）照旧直接当成开始，不在这个 Task 改
  assert.match(ens, /ask: consented \? async \(\) => 'start' : async \(n\) => \{/);
});

test('blockingError：有名字的错（console 那行写「[sync] 认领失败：BlockingNotice」），整个 app.js 只在 ask 里丢', () => {
  const head = 'const blockingError = () => {';
  const fn = between(app, head, '\n};\n').slice(head.length);
  assert.match(fn, /^\s*const e = new Error\('[^']+'\);\s*e\.name = 'BlockingNotice';\s*return e;\s*$/);
  assert.equal(app.split('blockingError()').length - 1, 1, '只有 ask 里用');
  // onError 照旧：只记错的名字；自动路径（userStarted false）不弹窗
  assert.match(shell(), /console\.warn\(`\[sync\] 认领失败：\$\{e && e\.name \? e\.name : '未知'\}`\);\s*if \(userStarted\) messageDialog\(/);
});

// ---------- ensureClaimed 真的跑：阻挡画面在它读资料时才出现 ----------
const ME = { user_id: 'u-1', access_token: 'a', refresh_token: 'r', expires_at: 0, email: 'me@x.com' };
const fakeUuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
async function setup() {
  let n = 0;
  let t = Date.parse('2026-12-13T10:00:00Z');
  const db = createMemoryDb();
  const store = createStore({ db, now: () => new Date((t += 1000)), uuid: () => fakeUuid(++n) });
  await store.init();
  await saveSession(store, ME);
  await store.saveTransaction({ kind: 'expense', amountMinor: 100, categoryId: 'food', occurredOn: '2026-12-10', note: '' });
  return { db, store };
}
// 跟 app.js 那支 ask 同样的形状：问之前看旗标，是就丢错；旗标在 ensureClaimed 读「关掉过没有」时才立起来（读资料中途出现阻挡画面）
function blockedMidRead(store, log) {
  const flag = { blocked: false };
  const getMeta = store.getMeta;
  store.getMeta = async (key) => {
    const v = await getMeta(key);
    log.push(`read ${key}`);
    if (key === 'syncPromptDismissed') flag.blocked = true;
    return v;
  };
  const err = Object.assign(new Error('阻挡画面出现过'), { name: 'BlockingNotice' });
  return { flag, err };
}

test('ensureClaimed：读资料时出现阻挡画面 → ask 看到旗标丢错 → reject；DISMISSED 与 owner 都没写；重新整理后照样会问', async () => {
  const { store } = await setup();
  const log = [];
  const { flag, err } = blockedMidRead(store, log);
  let dialogs = 0;
  const ask = async () => { log.push('ask'); if (flag.blocked) throw err; dialogs++; return 'start'; };
  await assert.rejects(ensureClaimed(store, ME, { ask }), (e) => e === err);
  assert.ok(log.indexOf('ask') > log.indexOf('read syncPromptDismissed'), `ask 在读完「关掉过没有」之后才叫（${log.join('、')}）`);
  assert.equal(dialogs, 0, '没开对话框');
  assert.equal(await store.getMeta('syncPromptDismissed'), undefined, 'DISMISSED 没写（不算按过「以后再说」）');
  assert.equal(await store.getMeta('owner_user_id'), undefined, '没认领');
  // 重新整理后（没有阻挡画面）：照样问
  let asked = 0;
  assert.equal(await ensureClaimed(store, ME, { ask: async () => { asked++; return 'dismiss'; } }), 'unclaimed');
  assert.equal(asked, 1);
});

test('对照：阻挡时 ask 要是回 \'dismiss\'（不丢错）→ DISMISSED 会被写（所以一定要丢错）', async () => {
  const { store } = await setup();
  const { flag } = blockedMidRead(store, []);
  const ask = async () => (flag.blocked ? 'dismiss' : 'start');
  assert.equal(await ensureClaimed(store, ME, { ask }), 'unclaimed');
  assert.equal(await store.getMeta('syncPromptDismissed'), 'u-1', '回答案就会被当成按过「以后再说」');
});

test('createClaimRunner＋ensureClaimed：自动路径 ask 丢错 → 回 \'error\'、onError(错, false) 一次、onMine 没叫', async () => {
  const { store } = await setup();
  const { flag, err } = blockedMidRead(store, []);
  const got = [];
  let mine = 0;
  const run = createClaimRunner({
    ensure: (fromUser) => ensureClaimed(store, ME, { ask: async () => { if (flag.blocked) throw err; return 'start'; }, fromUser }),
    onMine: () => { mine++; },
    onError: (e, fromUser) => { got.push([e, fromUser]); },
  });
  assert.equal(await run(false), 'error');
  assert.deepEqual(got, [[err, false]]);
  assert.equal(mine, 0);
  assert.equal(await store.getMeta('syncPromptDismissed'), undefined);
});
