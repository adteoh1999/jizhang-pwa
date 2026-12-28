// 「一键设定」做到哪一步（纯函数）：连上了没、要不要拿密钥、按了大按钮、离开又回来、快捷指令的网址。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupConnected, setupKeyPlan, setupStart, setupTap, setupReturn, setupSeen, setupLeft, shortcutLink } from '../js/auto-setup.js';
import { AUTO_SHORTCUT_URL, AUTO_SHORTCUT_NAME } from '../js/config.js';

const OFF = { state: 'off' };
const st = (more = {}) => ({ state: 'setup', paused: null, tg: false, tested_at: null, seen_at: null, ...more });
const A = '2026-12-28T10:00:00.000Z';
const B = '2026-12-28T11:00:00.000Z';
const rec = (more = {}) => ({ userId: 'u', step: 1, tapped: false, copied: false, seenAt: null, ...more });

test('setupConnected：服务器收到这把密钥的测试（或复制以后才来的通知）才算连上', () => {
  for (const [what, s, r, want] of [
    ['还没问到', null, null, false],
    ['问不到', { state: 'error', message: 'x' }, rec({ copied: true }), false],
    ['没有钥匙', OFF, null, false],
    ['刚拿到钥匙', st(), rec(), false],
    ['按过 ▶', st({ tested_at: A }), rec({ copied: true }), true],
    ['没按过 ▶，直接来了通知', st({ seen_at: A }), rec({ copied: true }), true],
    ['换过密钥，还是以前那则', st({ state: 'on', seen_at: A }), rec({ copied: true, seenAt: A }), false],
    ['换过密钥，又来了新的一则', st({ state: 'on', seen_at: B }), rec({ copied: true, seenAt: A }), true],
    ['新密钥还没复制，旧密钥刚好又来一则', st({ state: 'on', seen_at: B }), rec({ copied: false, seenAt: A }), false],
    ['复制了，但还不知道以前那则是什么时候', st({ state: 'on', seen_at: A }), rec({ copied: true, seenAt: undefined }), false],
    ['站主：这台手机没有纪录', st({ state: 'on', tested_at: A, seen_at: B }), null, true],
    ['另一台设备：没有纪录、没测过、收过通知', st({ state: 'on', seen_at: B }), null, true],
    ['关着，但测过', st({ state: 'paused', paused: 'user', tested_at: A }), null, true],
    ['没连 Telegram，测过', st({ state: 'tg', tested_at: A }), null, true],
  ]) assert.equal(setupConnected(s, r), want, what);
});

test('setupKeyPlan：连上了、手上有 → 不拿；没钥匙 → 拿；这台拿了没复制过 → 重拿；其他 → 先问', () => {
  for (const [what, args, want] of [
    ['没钥匙', { st: OFF, rec: null, hasKey: false }, 'create'],
    ['没钥匙，手机还记着上次', { st: OFF, rec: rec({ step: 3, copied: true }), hasKey: false }, 'create'],
    ['手上有', { st: st(), rec: rec(), hasKey: true }, 'none'],
    ['拿了没复制过、App 重新载入', { st: st(), rec: rec(), hasKey: false }, 'reset'],
    ['复制过了、App 重新载入', { st: st(), rec: rec({ step: 2, copied: true }), hasKey: false }, 'ask'],
    ['另一台设备拿的', { st: st(), rec: null, hasKey: false }, 'ask'],
    ['连上了', { st: st({ tested_at: A }), rec: null, hasKey: false }, 'none'],
    ['还没问到', { st: null, rec: null, hasKey: false }, 'none'],
    ['问不到（没网）', { st: { state: 'error', message: 'x' }, rec: rec(), hasKey: false }, 'none'],
  ]) assert.equal(setupKeyPlan(args), want, what);
  // 测过的一定不动，不管手机记着什么
  for (const r of [null, rec(), rec({ copied: true }), rec({ step: 3, tapped: true, copied: true, seenAt: A })]) {
    for (const hasKey of [true, false]) assert.equal(setupKeyPlan({ st: st({ tested_at: A }), rec: r, hasKey }), 'none');
  }
});

test('setupStart：从第 1 步重来；以前复制过（或停用过）的，记着手机上还有旧的一张', () => {
  assert.deepEqual(setupStart('u', null, OFF), { userId: 'u', step: 1, tapped: false, copied: false, seenAt: null, old: false });
  assert.equal(setupStart('u', rec({ copied: true }), st()).old, true);
  assert.equal(setupStart('u', { ...rec(), old: true }, st()).old, true, '换了新的、还没复制就重新载入：还是要先删旧的');
  assert.equal(setupStart('u', rec(), st()).old, false, '没复制过：手机上没有旧的');
  assert.equal(setupStart('u', null, st({ seen_at: A })).seenAt, A);
  assert.equal(setupStart('u', null, st({ tested_at: A })).old, true, '连上过：手机上有一张');
  assert.equal(setupStart('u', null, st({ seen_at: A })).old, true, '收过通知：手机上有一张');
});

test('setupSeen：复制以前一直跟着服务器的「最近收到」；复制以后定住；还不知道的补上一次', () => {
  assert.equal(setupSeen(rec({ seenAt: A }), st({ seen_at: B })).seenAt, B);
  const copied = rec({ copied: true, seenAt: A });
  assert.equal(setupSeen(copied, st({ seen_at: B })), copied);
  assert.equal(setupSeen(rec({ copied: true, seenAt: undefined }), st({ seen_at: B })).seenAt, B);
  const same = rec({ seenAt: A });
  assert.equal(setupSeen(same, st({ seen_at: A })), same, '没变就回原本那个（不用再存）');
  assert.equal(setupSeen(null, st({ seen_at: B })), null);
  assert.equal(setupSeen(rec({ seenAt: A }), OFF).seenAt, null, '没有钥匙＝没收过');
});

test('setupTap、setupReturn：按过大按钮、离开又回来 → 下一步；没按过不动；第 3 步停在第 3 步', () => {
  const one = setupTap(rec(), 1);
  assert.deepEqual([one.step, one.tapped, one.copied], [1, true, true]);
  const two = setupReturn(one);
  assert.deepEqual([two.step, two.tapped, two.copied], [2, false, true]);
  assert.equal(setupReturn(two), two, '没按过：回原本那个');
  const three = setupReturn(setupTap(two, 2));
  assert.deepEqual([three.step, three.tapped], [3, false]);
  const tried = setupTap(three, 3);
  assert.deepEqual([tried.step, tried.tapped], [3, true]);
  assert.equal(setupReturn(tried), tried, '第 3 步按过：等服务器，不往下');
  assert.equal(setupReturn(setupTap(tried, 1)).step, 2, '在第 3 步重做第 1 步 → 回到第 2 步（新加的那张一定是关的）');
  assert.equal(setupReturn(setupTap(tried, 2)).step, 3, '在第 3 步重开第 2 步 → 回到第 3 步');
  assert.equal(setupTap(rec({ copied: false }), 2).copied, false, '只有第 1 步才算复制过');
  assert.equal(setupTap(rec({ step: 2, copied: true }), 2).copied, true, '复制过就一直算');
  assert.equal(setupReturn(null), null);
});

test('setupTap 记下几点离开的；回来（或在这台打开）就清掉；没按过的不动', () => {
  const left = setupTap(rec(), 1, 1000);
  assert.equal(left.leftAt, 1000);
  assert.deepEqual([setupReturn(left).step, setupReturn(left).leftAt], [2, null]);
  const three = setupReturn(setupTap(rec({ step: 3, copied: true }), 3, 2000));
  assert.deepEqual([three.step, three.tapped, three.leftAt], [3, true, null], '第 3 步：照样等服务器，但算回来过了');
  assert.equal(setupReturn(three), three, '回来过了：回原本那个');
  assert.equal(setupReturn({ ...rec(), leftAt: 5 }).step, 1, '没复制到就离开了：回来还是第 1 步');
});

test('setupLeft：按了大按钮离开、30 分钟内回来才算', () => {
  const MIN = 60_000, now = 1_000_000_000;
  const at = (ms, o) => ({ ...rec(o), leftAt: now - ms });
  for (const [what, r, want] of [
    ['没有纪录', null, false],
    ['没按过大按钮', rec({ step: 2, copied: true }), false],
    ['按过返回（清掉了）', { ...rec({ step: 2, tapped: true }), leftAt: null }, false],
    ['刚离开', at(0), true],
    ['5 分钟前', at(5 * MIN), true],
    ['刚好 30 分钟', at(30 * MIN), true],
    ['30 分钟又 1 毫秒', at(30 * MIN + 1), false],
    ['手机时间被调回去', at(-1), false],
    ['别的账号留下的', { ...at(0), userId: 'other' }, false],
  ]) assert.equal(setupLeft(r, 'u', now), want, what);
});

test('快捷指令的网址；没有母版链接的时候是空的', () => {
  assert.equal(AUTO_SHORTCUT_NAME, '自动记账');
  assert.equal(shortcutLink('open'), 'shortcuts://open-shortcut?name=%E8%87%AA%E5%8A%A8%E8%AE%B0%E8%B4%A6');
  assert.equal(shortcutLink('run'), 'shortcuts://run-shortcut?name=%E8%87%AA%E5%8A%A8%E8%AE%B0%E8%B4%A6');
  assert.ok(AUTO_SHORTCUT_URL === '' || /^https:\/\/www\.icloud\.com\/shortcuts\/[0-9a-f]{32}$/.test(AUTO_SHORTCUT_URL));
});
