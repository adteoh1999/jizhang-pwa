// 朋友也能用自动记账：supabase/sql/18-auto-friends.sql、19-auto-clean-cron.sql 的写法。
// 行为由 verify-auto-friends.sql 检查（本机沙盒里真的跑过、改坏过）；这里只锁它看不出来的：
// 只加新的、先拿人锁再动、存原文跟旧的只差一个条件、排程（沙盒没有 pg_cron）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const raw = (f) => readFileSync(new URL(`../supabase/sql/${f}`, import.meta.url), 'utf8');
const read = (f) => raw(f).replace(/--.*$/gm, '').replace(/\s+/g, ' ');
const body = (s, name) => {
  const at = s.indexOf(`create or replace function ${name}(`);
  const open = s.indexOf('$$', at);
  const close = s.indexOf('$$;', open + 2);
  assert.ok(at >= 0 && open > at && close > open, `找不到 ${name}`);
  return s.slice(open + 2, close);
};
const OLD = ['01-tables.sql', '02-private.sql', '04-auto.sql', '05-auto-category.sql', '06-cards.sql', '07-card-remind.sql', '09-push.sql', '10-auto-topup.sql',
  '11-pocket.sql', '12-pocket-period.sql', '13-tg-chat.sql', '14-auto-push.sql', '15-pocket-color.sql', '16-card-remind-last4.sql', '17-avatar.sql'];

test('18：只加新的——3 张新表、5 个新函数，不改也不删旧东西；全部开放一开始是关的，重跑不会改到它', () => {
  const s = read('18-auto-friends.sql');
  assert.deepEqual([...s.matchAll(/create table if not exists (\S+)/g)].map((m) => m[1]), ['private.auto_open', 'private.auto_open_all', 'private.auto_near']);
  const mine = [...s.matchAll(/create or replace function ([^\s(]+)/g)].map((m) => m[1]);
  assert.deepEqual(mine, ['svc.svc_auto_extra', 'svc.svc_auto_keep', 'svc.svc_auto_sample_opt', 'svc.svc_auto_near', 'private.auto_cleanup_daily']);
  for (const f of OLD) for (const name of mine) assert.ok(!read(f).includes(`function ${name}(`), `${f} 已经有 ${name}`);
  assert.deepEqual([...s.matchAll(/alter table [^;]+/g)].map((m) => m[0]),
    ['auto_open', 'auto_open_all', 'auto_near'].map((t) => `alter table private.${t} enable row level security`));
  assert.doesNotMatch(s, /\bdrop\b|create (or replace )?trigger|create policy|create extension|cron\./i);
  assert.ok(s.includes('insert into private.auto_open_all (only_one, on_) values (true, false) on conflict (only_one) do nothing;'));
  assert.deepEqual([...new Set([...s.matchAll(/\b(?:insert into|update|delete from) ((?:private|public|auth)\.\w+)/g)].map((m) => m[1]))].sort(),
    ['private.auto_app_asks', 'private.auto_keys', 'private.auto_near', 'private.auto_open_all', 'private.auto_samples'], '不写账、不碰别的表');
});

test('18：档头写着怎么加人（照邮箱找 id）、怎么全部开放、怎么收回', () => {
  const s = raw('18-auto-friends.sql');
  for (const t of ["insert into private.auto_open (user_id) values ((select id from auth.users where email = ", 'delete from private.auto_open where user_id = ',
    'update private.auto_open_all set on_ = true;', 'update private.auto_open_all set on_ = false;']) assert.ok(s.includes(t), t);
});

test('18：会写的三个，第一件事都是拿同一把人锁', () => {
  const s = read('18-auto-friends.sql');
  for (const name of ['svc.svc_auto_keep', 'svc.svc_auto_sample_opt', 'svc.svc_auto_near']) {
    const b = body(s, name);
    const lock = b.indexOf('perform private.bot_lock_user(p_user);');
    const first = b.search(/(?:from|into|update) (?:private|public)\./);
    assert.ok(lock > 0 && lock < first, `${name}：读写之前先拿锁（${lock}、${first}）`);
  }
});

test('18：存原文跟旧的 svc_auto_sample 一字不差，只少了「是不是站主」那两行', () => {
  const old = body(read('04-auto.sql'), 'svc.svc_auto_sample');
  const owner = 'join auth.users u on u.id = k.user_id join private.owner_emails o on o.email = lower(u.email) ';
  assert.equal(old.split(owner).length, 2);
  assert.equal(body(read('18-auto-friends.sql'), 'svc.svc_auto_sample_opt'), old.replace(owner, ''));
});

test('18：找第一笔只看登记以后建的', () => {
  assert.match(body(read('18-auto-friends.sql'), 'svc.svc_auto_near'), /t\.created_at >= v_at/);
});

test('19：先看有没有 pg_cron，没有就报错；只排一个，每天马来西亚 4:17 清一次', () => {
  const s = read('19-auto-clean-cron.sql');
  const check = s.indexOf("if not exists (select 1 from pg_extension where extname = 'pg_cron') then raise exception");
  const job = s.indexOf("select cron.schedule('auto-clean-daily', '17 20 * * *', $$select private.auto_cleanup_daily()$$);");
  assert.ok(s.indexOf('begin;') >= 0 && check > 0 && job > check, `${check}、${job}`);
  assert.equal(s.split('cron.schedule(').length, 2);
  assert.match(s, /commit;\s*$/);
  assert.doesNotMatch(s, /create extension|cron\.unschedule|\bdrop\b|\balter\b|\bgrant\b/i);
});

test('verify-auto-friends：整段一个 do 区块、最后用错误结束让一切撤回；没有 commit；没有 when others then null', () => {
  const s = read('verify-auto-friends.sql').trim();
  assert.ok(s.startsWith('do $$ declare '));
  assert.match(s, /raise exception 'VERIFY auto-friends: % \/ % PASS。失败: %', pass, total, [^;]*; end \$\$;$/);
  assert.doesNotMatch(s, /\bcommit\b|when others then null/i);
  for (let i = 0; i <= 10; i += 1) assert.equal(s.split(`exception when others then fails := array_append(fails, 'AF${i}:' || sqlerrm);`).length, 2, `AF${i}`);
  assert.deepEqual([...new Set([...s.matchAll(/'[^']*@([^']+)'/g)].map((m) => m[1]))], ['test.invalid']);
});
