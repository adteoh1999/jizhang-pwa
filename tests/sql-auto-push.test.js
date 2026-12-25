// 付款通知（v5.1）服务器 SQL 的写法：supabase/sql/14-auto-push.sql。
// 行为由 verify-auto-push.sql 检查（本机沙盒里真的跑过、改坏 91 种）；这里只锁它看不出来的：
// 只加新的、写账只有那两种写法、存和按都拿同一把人锁（沙盒只有一条连线，测不到真的同时按）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { askWhy } from '../js/ui/pay-sheet.js';

const read = (f) => readFileSync(new URL(`../supabase/sql/${f}`, import.meta.url), 'utf8').replace(/--.*$/gm, '').replace(/\s+/g, ' ');
const sql = () => read('14-auto-push.sql');
const body = (s, name) => {
  const at = s.indexOf(`create or replace function ${name}(`);
  const open = s.indexOf('$$', at);
  const close = s.indexOf('$$;', open + 2);
  assert.ok(at >= 0 && open > at && close > open, `找不到 ${name}`);
  return s.slice(open + 2, close);
};

test('14：只加新的——2 张新表、11 个新函数，不改也不删旧东西', () => {
  const s = sql();
  assert.deepEqual([...s.matchAll(/create table if not exists (\S+)/g)].map((m) => m[1]), ['private.auto_app_asks', 'private.auto_notify_prefs']);
  const mine = [...s.matchAll(/create or replace function ([^\s(]+)/g)].map((m) => m[1]);
  assert.deepEqual(mine, ['private.auto_app_sync', 'private.auto_app_state', 'svc.svc_auto_push', 'svc.svc_auto_push_set', 'svc.svc_auto_push_subscribe',
    'svc.svc_auto_ask_save', 'svc.svc_auto_asks', 'svc.svc_auto_ask_answer', 'svc.svc_auto_cats', 'svc.svc_auto_claim_app', 'svc.svc_auto_record_app']);
  for (const f of ['02-private.sql', '04-auto.sql', '05-auto-category.sql', '07-card-remind.sql', '09-push.sql', '10-auto-topup.sql', '11-pocket.sql', '12-pocket-period.sql', '13-tg-chat.sql']) {
    const old = read(f);
    for (const name of mine) assert.ok(!old.includes(`function ${name}(`), `${f} 已经有 ${name}`);
  }
  assert.deepEqual([...s.matchAll(/alter table [^;]+/g)].map((m) => m[0]),
    ['alter table private.auto_app_asks enable row level security', 'alter table private.auto_notify_prefs enable row level security']);
  assert.doesNotMatch(s, /\bdrop\b|create (or replace )?trigger|create policy/i);
  // 会写到的旧表：账、三张自动记账的（跟 svc_auto_record 一样）、把卡包的选择放回原样
  assert.deepEqual([...new Set([...s.matchAll(/\b(?:insert into|update|delete from) ((?:private|public|auth)\.\w+)/g)].map((m) => m[1]))].sort(),
    ['private.auto_app_asks', 'private.auto_events', 'private.auto_keys', 'private.auto_notify_prefs', 'private.auto_recent', 'private.notify_prefs', 'public.transactions']);
});

test('14：App 按要记——先叫 Telegram 按钮用的那个函数、再看一次，还开着（或他按还是要记）才用同一个编号写；写到有就不动', () => {
  const s = body(sql(), 'svc.svc_auto_ask_answer');
  const steps = [
    'perform private.bot_lock_user(p_user);',
    'if q.ask <> p_ask then return',
    "if q.ask = 'add' and p_yes and (v_state = 'open' or p_again) then",
    'perform svc.svc_bot_confirm(v_tg, p_id); perform private.auto_app_sync(p_user);',
    "if p_again or private.auto_app_state(p_user, p_id)->>'state' = 'open' then insert into public.transactions",
    "values (p_user, p_id, q.kind, q.amount_minor, q.category_id, q.occurred_on, q.note, now(), now(), 'bot', q.via) on conflict (user_id, id) do nothing;",
  ].map((t) => s.indexOf(t));
  assert.ok(steps[0] > 0 && steps.every((at, i) => i === 0 || at > steps[i - 1]), JSON.stringify(steps));
  assert.equal(s.split('insert into public.transactions').length, 2, '只有一个写账的地方');
  assert.match(s, /elsif not p_yes and v_state = 'open' then/, '只有还开着才算「不用」');
});

test('14：资料库收的每一种原因，App 都有自己的话（只有 other 写「先问你一声」）', () => {
  const list = body(sql(), 'svc.svc_auto_ask_save').match(/p_reason, ''\) not in \(([^)]+)\)/)[1].split(', ').map((x) => x.slice(1, -1));
  assert.deepEqual(list, ['big', 'similar', 'income', 'unsure', 'declined', 'card', 'topup', 'pending_dup', 'ai', 'self', 'other', 'cancelled', 'topup_failed']);
  assert.deepEqual(list.filter((reason) => askWhy({ reason, similar: null }, { today: '2026-12-25' }) === '先问你一声'), ['other']);
});

test('14：撤销跟 Telegram 按钮同一句（时间一定往后）', () => {
  const set = "set deleted = true, updated_at = greatest(t.updated_at + interval '1 millisecond', now())";
  assert.ok(body(read('02-private.sql'), 'svc.svc_bot_undo').includes(set));
  assert.ok(body(sql(), 'svc.svc_auto_ask_answer').includes(set));
});

test('14：存讯息编号、App 按下去、没连 Telegram 的人记账，第一件事都是拿同一把人锁', () => {
  for (const name of ['svc.svc_auto_ask_save', 'svc.svc_auto_ask_answer', 'svc.svc_auto_claim_app', 'svc.svc_auto_record_app']) {
    const s = body(sql(), name);
    const lock = s.indexOf('perform private.bot_lock_user(p_user);');
    const first = s.slice(s.indexOf(' begin ')).search(/(?:from|into|update|perform) (?:private\.auto|private\.telegram|public\.)/) + s.indexOf(' begin ');
    assert.ok(lock > 0 && lock < first, `${name}：读写之前先拿锁（${lock}、${first}）`);
  }
});
