// 付款通知（v5.1）服务器 SQL 的写法：supabase/sql/14-auto-push.sql。
// 行为由 verify-auto-push.sql 检查（本机沙盒里真的跑过、改坏 40 种都抓得到）；这里只锁它看不出来的：
// 只加新的、自己不写账、存和按都拿同一把人锁（沙盒只有一条连线，测不到真的同时按）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = () => readFileSync(new URL('../supabase/sql/14-auto-push.sql', import.meta.url), 'utf8')
  .replace(/--.*$/gm, '').replace(/\s+/g, ' ');
const body = (s, name) => {
  const at = s.indexOf(`create or replace function ${name}(`);
  const open = s.indexOf('$$', at);
  const close = s.indexOf('$$;', open + 2);
  assert.ok(at >= 0 && open > at && close > open, `找不到 ${name}`);
  return s.slice(open + 2, close);
};

test('14：只加新的——1 张新表、5 个新函数，不改也不删旧东西', () => {
  const s = sql();
  assert.deepEqual([...s.matchAll(/create table if not exists (\S+)/g)].map((m) => m[1]), ['private.auto_ask_msgs']);
  assert.deepEqual([...s.matchAll(/create or replace function ([^\s(]+)/g)].map((m) => m[1]),
    ['private.auto_ask_state', 'svc.svc_push_subs', 'svc.svc_auto_ask_save', 'svc.svc_auto_asks', 'svc.svc_auto_ask_answer']);
  assert.deepEqual([...s.matchAll(/alter table [^;]+/g)].map((m) => m[0]), ['alter table private.auto_ask_msgs enable row level security']);
  assert.doesNotMatch(s, /\bdrop\b|create (or replace )?trigger|create policy/i);
  // 会写的只有新表
  assert.deepEqual([...new Set([...s.matchAll(/\b(?:insert into|update|delete from) ((?:private|public|auth)\.\w+)/g)].map((m) => m[1]))], ['private.auto_ask_msgs']);
});

test('14：App 按的走 Telegram 按钮用的那两个函数（同一个编号，不会两笔）；先看还开着才按', () => {
  const s = body(sql(), 'svc.svc_auto_ask_answer');
  const open = s.indexOf("private.auto_ask_state(p_user, p_pending)->>'state' = 'open'");
  const yes = s.indexOf('perform svc.svc_bot_confirm(v_tg, p_pending)');
  const no = s.indexOf('perform svc.svc_bot_discard(v_tg, p_pending)');
  assert.ok(open > 0 && yes > open && no > yes, '先看 open，再叫 confirm／discard');
});

test('14：存讯息编号和 App 按下去，第一件事都是拿同一把人锁（两边才有先后，Telegram 那则不会两边都没改）', () => {
  for (const name of ['svc.svc_auto_ask_save', 'svc.svc_auto_ask_answer']) {
    const s = body(sql(), name);
    const lock = s.indexOf('perform private.bot_lock_user(p_user);');
    const first = s.search(/private\.auto_ask|private\.telegram_links/);
    assert.ok(lock > 0 && lock < first, `${name}：读写之前先拿锁`);
  }
});
