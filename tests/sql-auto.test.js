// TNG 自动记账 SQL（supabase/sql/04-auto.sql、verify-auto.sql）的形状测试。
// SQL 本身要到服务器预演（Task 2c）才实跑；这里先锁住关键写法（每条都做过变异检查）。
// 比对前先去掉 `--` 行尾注释与 `/* */` 注释（注释里提到旧函数名不能让「不含」误红），再把连续空白压成一个空格。
// 定位一律用完整锚点、先确认只出现一次（count()==1）；切片先断言起点 ≥ 0、终点 > 起点。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 读档放进函数（档案还不存在时每条测试各自红，看得出缺什么）
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');
const norm = (s) => strip(s).replace(/\s+/g, ' ').trim();
const sql = () => norm(read('supabase/sql/04-auto.sql'));
const verify = () => norm(read('supabase/sql/verify-auto.sql'));

const count = (s, needle) => s.split(needle).length - 1;
const at1 = (s, needle) => {
  assert.equal(count(s, needle), 1, `「${needle}」应该刚好出现 1 次`);
  return s.indexOf(needle);
};
// 从锚点那一句的开头（前一个分号之后）切到这一句的分号（不含）
const statementAt = (s, needle) => {
  const at = at1(s, needle);
  const a = s.lastIndexOf(';', at) + 1;
  const b = s.indexOf(';', at);
  assert.ok(a >= 0 && b > at, `切不出「${needle}」那一句`);
  return s.slice(a, b).trim();
};
// 函数：表头（到 as $$ 为止）与函数体（$$ … $$）
const fnParts = (s, needle) => {
  const at = at1(s, needle);
  const open = s.indexOf('$$', at);
  const close = s.indexOf('$$;', open + 2);
  assert.ok(open > at && close > open, `切不出「${needle}」的函数体`);
  return { head: s.slice(at, open), body: s.slice(open + 2, close) };
};

// ---------- 档案外框 ----------
test('04-auto.sql：开头 begin; 接着 3 秒拿不到锁就放弃；结尾 notify pgrst 再 commit;（各只有一次）', () => {
  const s = sql();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s';"), `开头不对：${s.slice(0, 60)}`);
  assert.ok(s.endsWith("notify pgrst, 'reload schema'; commit;"), `结尾不对：${s.slice(-60)}`);
  assert.equal(count(s, 'begin;'), 1);
  assert.equal(count(s, 'commit;'), 1);
  assert.equal(count(s, 'notify pgrst'), 1);
});

// ---------- via 栏 ----------
test('via 栏：单独一句 add column if not exists via text（没有 default、not null、约束）', () => {
  const st = statementAt(sql(), 'add column if not exists via text');
  assert.doesNotMatch(st, /default|not null|constraint|check/i);
  assert.equal(st, 'alter table public.transactions add column if not exists via text');
});

test('via 约束 transactions_via_code：null 或小写来源代号，包在「pg_constraint 找不到才加」的 do $$ 里', () => {
  const s = sql();
  const at = at1(s, 'add constraint transactions_via_code');
  const start = s.lastIndexOf('do $$', at);
  const end = s.indexOf('$$;', at);
  assert.ok(start >= 0 && end > at, '约束不在 do $$ … $$; 里');
  const block = s.slice(start, end);
  assert.ok(!block.slice(5, at - start).includes('$$'), 'do 区块在约束之前就结束了');
  assert.match(block, /^do \$\$ begin if not exists \(select 1 from pg_constraint c where c\.conrelid = 'public\.transactions'::regclass and c\.conname = 'transactions_via_code'\) then alter table public\.transactions add constraint transactions_via_code /);
  assert.ok(block.includes("add constraint transactions_via_code check (via is null or via ~ '^[a-z][a-z0-9_]{1,19}$');"), '检查条件不对');
});

// ---------- private.auto_asks ----------
test('private.auto_asks：栏位、主键、账号删掉跟着删；开 RLS、不给 public／anon／authenticated 任何权限', () => {
  const s = sql();
  const st = statementAt(s, 'create table if not exists private.auto_asks (');
  assert.equal(st, 'create table if not exists private.auto_asks ( '
    + 'user_id uuid not null references auth.users (id) on delete cascade, '
    + 'pending_id uuid not null, '
    + "via text not null check (via ~ '^[a-z][a-z0-9_]{1,19}$'), "
    + 'created_at timestamptz not null default now(), '
    + 'primary key (user_id, pending_id) )');
  at1(s, 'alter table private.auto_asks enable row level security;');
  at1(s, 'revoke all on private.auto_asks from public, anon, authenticated;');
  assert.doesNotMatch(s, /grant [^;]*private\.auto_asks/);
});

// ---------- auto_mark 函数 ----------
test('private.auto_mark：definer、search_path 空；只做一次主键查询、找到才补 via；出错原样放行', () => {
  const { head, body } = fnParts(sql(), 'create or replace function private.auto_mark() returns trigger');
  assert.match(head, /security definer/);
  assert.match(head, /set search_path = ''/);
  assert.equal(count(body, 'select '), 1, '函数体只能有一次查询');
  assert.ok(body.includes('select a.via into v from private.auto_asks a where a.user_id = new.user_id and a.pending_id = new.id;'), '主键查询不对');
  assert.match(body, /if found then new\.via := v; end if;/);
  assert.match(body, /exception when others then [^;]*;? ?return new;/);
  assert.doesNotMatch(body, /\b(insert|update|delete|execute)\b/, '函数体不能写资料或用动态 SQL');
});

test('private.auto_mark：对 public／anon／authenticated 收回权限', () => {
  at1(sql(), 'revoke all on function private.auto_mark() from public, anon, authenticated;');
});

// ---------- auto_mark 触发器 ----------
test('触发器 auto_mark：只在新增、source=bot 而且 via 是空的才进函数（WHEN 同一句）', () => {
  const st = statementAt(sql(), 'create trigger auto_mark before insert on public.transactions');
  assert.equal(st, 'create trigger auto_mark before insert on public.transactions for each row '
    + "when (new.source = 'bot' and new.via is null) execute function private.auto_mark()");
});

// ---------- 只新增、不改旧东西 ----------
test('不改旧东西：不碰 lww_guard、现有 svc_bot_／svc_tg_、分类与关键词表；不 drop 表或函数', () => {
  const s = sql().toLowerCase();
  for (const bad of [/function public\.lww_guard/, /trigger lww_guard/, /svc\.svc_bot_/, /svc\.svc_tg_/,
    /drop table/, /drop function/, /alter table public\.categories/, /alter table public\.category_keywords/]) {
    assert.doesNotMatch(s, bad);
  }
});

test('不改旧东西：drop 只准 drop trigger if exists auto_mark；改 transactions 只准加 via 栏与 via 约束', () => {
  const s = sql().toLowerCase();
  const drops = s.match(/\bdrop [^;]*;/g) ?? [];
  assert.deepEqual(drops, ['drop trigger if exists auto_mark on public.transactions;']);
  const alters = s.match(/\balter table public\.transactions [^;]*?(?= check|;)/g) ?? [];
  assert.deepEqual(alters, [
    'alter table public.transactions add column if not exists via text',
    'alter table public.transactions add constraint transactions_via_code',
  ]);
});

test('只新增：建的函数一律叫 private.auto_*／svc.svc_auto_*，建的表一律是 private.auto_*', () => {
  const s = sql().toLowerCase();
  const fns = [...s.matchAll(/create (?:or replace )?function ([\w.]+)\(/g)].map((m) => m[1]);
  assert.ok(fns.length >= 1, '一个函数都没找到（锚点改名了？）');
  for (const f of fns) assert.match(f, /^(private\.auto_|svc\.svc_auto_)/, f);
  const tables = [...s.matchAll(/create table (?:if not exists )?([\w.]+)/g)].map((m) => m[1]);
  assert.ok(tables.length >= 1, '一张表都没找到（锚点改名了？）');
  for (const t of tables) assert.match(t, /^private\.auto_/, t);
});

// ---------- verify-auto.sql ----------
test('verify-auto.sql：整段一个 do 区块、最后 raise exception 让一切撤回；有 A0–A7', () => {
  const s = verify();
  assert.ok(s.startsWith('do $$ declare '), `开头不对：${s.slice(0, 40)}`);
  assert.match(s, /raise exception 'VERIFY auto: % \/ % PASS。失败: %', pass, total, [^;]*; end \$\$;$/);
  assert.doesNotMatch(s, /\bcommit\b/i);
  for (const k of ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7']) {
    assert.equal(count(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`), 1, `${k} 没有自己的 exception`);
  }
});
