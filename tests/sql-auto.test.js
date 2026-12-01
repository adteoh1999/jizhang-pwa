// TNG 自动记账 SQL（supabase/sql/04-auto.sql、verify-auto.sql）的形状测试。
// SQL 本身要到服务器预演（Task 2c）才实跑；这里先锁住关键写法（每条都做过变异检查）。
// 比对前先去掉 `--` 行尾注释与 `/* */` 注释（注释里提到旧函数名不能让「不含」误红），再把连续空白压成一个空格。
// 去掉注释后，每一行的单引号必须是偶数：字串里如果有 `--`，会被当成注释切掉半句（单引号就变奇数）→ 直接红，不让后面的比对静默出错。
// 定位一律用完整锚点、先确认只出现一次（count()==1）；切片先断言起点 ≤ 锚点、终点 > 锚点。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 读档放进函数（档案还不存在时每条测试各自红，看得出缺什么）
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const count = (s, needle) => s.split(needle).length - 1;
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');
const stripChecked = (p) => {
  const s = strip(read(p));
  s.split('\n').forEach((line, i) => {
    assert.equal(count(line, "'") % 2, 0,
      `${p} 去注释后第 ${i + 1} 行单引号是奇数（字串里有 -- 或跨行字串？）：${line.trim().slice(0, 80)}`);
  });
  return s;
};
const norm = (p) => stripChecked(p).replace(/\s+/g, ' ').trim();
const sql = () => norm('supabase/sql/04-auto.sql');
const verify = () => norm('supabase/sql/verify-auto.sql');

const at1 = (s, needle) => {
  assert.equal(count(s, needle), 1, `「${needle}」应该刚好出现 1 次`);
  return s.indexOf(needle);
};
// 从锚点那一句的开头（前一个分号之后）切到这一句的分号（不含）
const statementAt = (s, needle) => {
  const at = at1(s, needle);
  const a = s.lastIndexOf(';', at) + 1;
  const b = s.indexOf(';', at);
  assert.ok(a <= at && b > at, `切不出「${needle}」那一句`);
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
// 依序出现（每个锚点都只出现一次）
const inOrder = (s, needles) => {
  const at = needles.map((n) => at1(s, n));
  for (let i = 1; i < at.length; i += 1) {
    assert.ok(at[i - 1] < at[i], `「${needles[i - 1]}」应该在「${needles[i]}」前面`);
  }
};

// plpgsql 读 IF／ELSIF 的条件时只认括号：读到第一个括号外的 then 就当条件结束。
// 条件里有没包括号的 CASE … THEN …，会在 CASE 里的 then 就切断，整段语法错。回传有问题的条件开头。
const bareCaseInIf = (body) => {
  const s = body.replace(/'[^']*'/g, "''");  // 字串内容不算
  const bad = [];
  for (const m of s.matchAll(/\b(if|elsif)\b/g)) {
    if (/\bend $/.test(s.slice(Math.max(0, m.index - 4), m.index))) continue;  // end if
    let depth = 0;
    for (let i = m.index + m[0].length; i < s.length; i += 1) {
      const c = s[i];
      const word = (w) => depth === 0 && s.startsWith(w, i) && /\W/.test(s[i - 1]) && /\W/.test(s[i + w.length] ?? ' ');
      if (c === '(') depth += 1;
      else if (c === ')') depth -= 1;
      else if (depth === 0 && c === ';') break;
      else if (word('then')) break;
      else if (word('case')) { bad.push(s.slice(m.index, m.index + 80)); break; }
    }
  }
  return bad;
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

test('plpgsql 的 IF／ELSIF 条件里没有「没包括号的 CASE」（不然读到 CASE 里的 then 就当条件结束、整段语法错）', () => {
  for (const s of [sql(), verify()]) {
    const bodies = s.split('$$').filter((_, i) => i % 2 === 1);
    assert.ok(bodies.length >= 1, '一个 $$ 区块都没找到');
    assert.ok(bodies.some((b) => /\bif\b/.test(b)), '一个 if 都没找到（扫描写错了？）');
    for (const b of bodies) assert.deepEqual(bareCaseInIf(b), []);
  }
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

test('不改旧东西：drop 只准 drop trigger if exists auto_mark；每一句 alter table 都要在白名单（transactions 只准加 via 栏与 via 约束）', () => {
  const s = sql().toLowerCase();
  const drops = s.match(/\bdrop [^;]*;/g) ?? [];
  assert.deepEqual(drops, ['drop trigger if exists auto_mark on public.transactions;']);
  // 抓「所有」alter table 开头的句子（含 if exists、only、不写 schema、带引号的名字），逐句跟白名单比
  const alters = s.match(/\balter table\b[^;]*/g) ?? [];
  assert.ok(alters.length >= 3, `alter table 句子太少（锚点改了？）：${alters.length}`);
  const allowed = (st) => st === 'alter table public.transactions add column if not exists via text'
    || st === "alter table public.transactions add constraint transactions_via_code check (via is null or via ~ '^[a-z][a-z0-9_]{1,19}$')"
    || /^alter table private\.auto_[a-z_]+ enable row level security$/.test(st);
  for (const st of alters) assert.ok(allowed(st), `alter table 不在白名单：${st}`);
  assert.equal(alters.filter((st) => st.includes('transactions')).length, 2, '改 transactions 的句子只能有 2 句');
});

test('只新增：没有 update 旧表、alter function、create policy、create or replace trigger、对旧表或整个 schema 的 grant', () => {
  const s = sql().toLowerCase();
  // 以后真的要改旧表的列（例如 Task 2b 的 AI 改分类），在这里逐句列出白名单
  const UPDATE_OLD_OK = [];
  assert.deepEqual(s.match(/\bupdate (?:only )?(?:public\.|(?:transactions|categories|category_keywords)\b)[^;]*/g) ?? [], UPDATE_OLD_OK);
  assert.doesNotMatch(s, /\balter function\b/);
  assert.doesNotMatch(s, /\bcreate policy\b/);
  assert.doesNotMatch(s, /\bcreate or replace trigger\b/);
  assert.doesNotMatch(s, /\bgrant\b[^;]*(?:public\.transactions|public\.categories|public\.category_keywords|private\.bot_|private\.telegram_links|schema (?:public|private)\b)/);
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

// ---------- 第 2 段：表 ----------
const SRC_RX = "'^[a-z][a-z0-9_]{1,19}$'";  // 来源代号的格式
const AUTO_TABLES = {
  auto_keys: 'create table if not exists private.auto_keys ( '
    + 'user_id uuid primary key references auth.users (id) on delete cascade, '
    + "key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'), "
    + 'created_at timestamptz not null default now(), '
    + "paused text check (paused in ('user', 'tg_blocked')), "
    + 'keep_samples boolean not null default false, '
    + 'last_test_at timestamptz, last_seen_at timestamptz, last_record_at timestamptz, '
    + 'limit_warned_on date )',
  auto_ai_ok: 'create table if not exists private.auto_ai_ok ( '
    + 'user_id uuid not null references auth.users (id) on delete cascade, '
    + `src text not null check (src ~ ${SRC_RX}), `
    + 'ok_at timestamptz not null default now(), '
    + 'primary key (user_id, src) )',
  auto_events: 'create table if not exists private.auto_events ( '
    + 'id bigserial primary key, '
    + 'user_id uuid not null references auth.users (id) on delete cascade, '
    + 'at timestamptz not null default now(), '
    + `src text check (src ~ ${SRC_RX}), `
    + 'src_raw text check (char_length(src_raw) <= 40), '
    + "kind text not null check (kind in ('recorded', 'asked', 'dup', 'drop', 'otp', 'unknown', 'unsupported', "
    + "'paused', 'no_tg', 'limited', 'test', 'notice', 'key', 'error')), "
    + 'tx_id uuid, pending_id uuid, notified boolean )',
  auto_recent: 'create table if not exists private.auto_recent ( '
    + 'user_id uuid not null references auth.users (id) on delete cascade, '
    + 'hash text not null, '
    + 'at timestamptz not null default now(), '
    + 'primary key (user_id, hash) )',
  auto_hits: 'create table if not exists private.auto_hits ( '
    + 'id bigserial primary key, '
    + 'user_id uuid not null references auth.users (id) on delete cascade, '
    + 'at timestamptz not null default now(), '
    + 'test boolean not null )',
  auto_ai_uses: 'create table if not exists private.auto_ai_uses ( '
    + 'id bigserial primary key, '
    + 'user_id uuid not null references auth.users (id) on delete cascade, '
    + `src text not null check (src ~ ${SRC_RX}), `
    + 'at timestamptz not null default now() )',
  auto_samples: 'create table if not exists private.auto_samples ( '
    + 'id bigserial primary key, '
    + 'user_id uuid not null references auth.users (id) on delete cascade, '
    + `src text check (src ~ ${SRC_RX}), `
    + 'src_raw text check (char_length(src_raw) <= 40), '
    + 'text text not null check (char_length(text) <= 1000), '
    + 'at timestamptz, '
    + 'result text not null check (char_length(result) <= 40), '
    + 'saved_at timestamptz not null default now() )',
};

test('第 2 段 7 张表：栏位与约束照介面（events 种类含 error、有 src_raw）；账号删掉跟着删；开 RLS；收回全部权限、不 grant', () => {
  const s = sql();
  for (const [t, want] of Object.entries(AUTO_TABLES)) {
    assert.equal(statementAt(s, `create table if not exists private.${t} (`), want, t);
    at1(s, `alter table private.${t} enable row level security;`);
    at1(s, `revoke all on private.${t} from public, anon, authenticated;`);
    assert.doesNotMatch(s, new RegExp(`grant [^;]*private\\.${t}\\b`), t);
  }
  at1(s, 'revoke all on sequence private.auto_events_id_seq, private.auto_hits_id_seq, private.auto_ai_uses_id_seq, '
    + 'private.auto_samples_id_seq from public, anon, authenticated;');
});

test('第 2 段索引：events (user_id, at)、hits (user_id, test, at)、ai_uses (user_id, src, at)；清旧资料用的时间索引', () => {
  const s = sql();
  for (const st of [
    'create index if not exists auto_asks_time_idx on private.auto_asks (created_at);',
    'create index if not exists auto_events_user_idx on private.auto_events (user_id, at);',
    'create index if not exists auto_events_at_idx on private.auto_events (at);',
    'create index if not exists auto_recent_at_idx on private.auto_recent (at);',
    'create index if not exists auto_hits_user_idx on private.auto_hits (user_id, test, at);',
    'create index if not exists auto_hits_at_idx on private.auto_hits (at);',
    'create index if not exists auto_ai_uses_user_idx on private.auto_ai_uses (user_id, src, at);',
    'create index if not exists auto_ai_uses_at_idx on private.auto_ai_uses (at);',
    'create index if not exists auto_samples_saved_idx on private.auto_samples (saved_at);',
  ]) at1(s, st);
});

// ---------- 第 2 段：函数外框 ----------
// Task 5／6 照这些名字与参数叫，逐字锁住
const SVC_AUTO_2 = [
  'svc.svc_auto_key_set(p_user uuid, p_key_hash text, p_keep_samples boolean, p_mode text) returns text',
  'svc.svc_auto_key_pause(p_user uuid, p_pause boolean) returns boolean',
  'svc.svc_auto_key_revoke(p_user uuid) returns boolean',
  'svc.svc_auto_ai_consent(p_user uuid, p_src text, p_on boolean) returns boolean',
  'svc.svc_auto_key_status(p_user uuid) returns jsonb',
  'svc.svc_auto_begin(p_key_hash text, p_test boolean, p_src text) returns jsonb',
  'svc.svc_auto_event(p_user uuid, p_src text, p_kind text, p_src_raw text default null) returns integer',
  'svc.svc_auto_sample(p_user uuid, p_src text, p_text text, p_at timestamptz, p_result text, p_src_raw text default null) returns boolean',
];

test('第 2 段 svc 函数：名字、参数、回传照介面逐字；plpgsql、definer、search_path 空、3 秒锁', () => {
  const s = sql();
  for (const sig of SVC_AUTO_2) {
    const { head } = fnParts(s, `create or replace function ${sig} `);
    assert.equal(head, `create or replace function ${sig} language plpgsql security definer set search_path = '' set lock_timeout = '3s' as `);
  }
});

test('每个 svc.svc_auto_* 函数：definer、search_path 空、3 秒锁、参数不合格会 raise；有对应的 revoke（public／anon／authenticated）与 grant（service_role）', () => {
  const s = sql();
  const fns = [...s.matchAll(/create or replace function (svc\.svc_auto_\w+)\(([^)]*)\) returns [^$]*?\$\$/g)];
  assert.ok(fns.length >= SVC_AUTO_2.length, `svc_auto 函数太少：${fns.length}`);
  for (const m of fns) {
    assert.match(m[0], /security definer/, m[1]);
    assert.match(m[0], /set search_path = ''/, m[1]);
    assert.match(m[0], /set lock_timeout = '3s'/, m[1]);
    const { body } = fnParts(s, m[0].slice(0, -2));
    assert.match(body, /raise exception/, `${m[1]} 没检查参数`);
    const types = m[2] ? m[2].split(',').map((a) => a.trim().split(' ')[1]).join(', ') : '';
    at1(s, `revoke all on function ${m[1]}(${types}) from public, anon, authenticated;`);
    at1(s, `grant execute on function ${m[1]}(${types}) to service_role;`);
  }
});

test('每个 private.auto_* 函数：definer、search_path 空；对 public／anon／authenticated 收回权限、不 grant', () => {
  const s = sql();
  const fns = [...s.matchAll(/create or replace function (private\.auto_\w+)\(([^)]*)\) returns [^$]*?\$\$/g)];
  assert.ok(fns.length >= 2, `private.auto 函数太少：${fns.length}`);
  for (const m of fns) {
    assert.match(m[0], /security definer/, m[1]);
    assert.match(m[0], /set search_path = ''/, m[1]);
    assert.equal(m[2], '', `${m[1]} 有参数（下面的 revoke 要跟着改）`);
    at1(s, `revoke all on function ${m[1]}() from public, anon, authenticated;`);
    assert.doesNotMatch(s, new RegExp(`grant [^;]*${m[1].replace('.', '\\.')}\\(`), m[1]);
  }
});

// ---------- 第 2 段：清旧资料 ----------
test('private.auto_cleanup：6 张表照保留期限删（events 7 天、recent 48 小时、hits 2 天、asks 48 小时、ai_uses 2 天、samples 14 天），一律 for update skip locked', () => {
  const { head, body } = fnParts(sql(), 'create or replace function private.auto_cleanup() returns void');
  assert.equal(head, "create or replace function private.auto_cleanup() returns void language plpgsql security definer set search_path = '' as ");
  for (const keep of ["interval '14 days'", "interval '7 days'", "interval '48 hours'", "interval '2 days'"]) {
    assert.ok(body.includes(keep), keep);
  }
  for (const st of [
    "delete from private.auto_events where id in (select id from private.auto_events where at < now() - interval '7 days' for update skip locked);",
    "delete from private.auto_recent where (user_id, hash) in (select user_id, hash from private.auto_recent where at < now() - interval '48 hours' for update skip locked);",
    "delete from private.auto_hits where id in (select id from private.auto_hits where at < now() - interval '2 days' for update skip locked);",
    "delete from private.auto_asks where (user_id, pending_id) in (select user_id, pending_id from private.auto_asks where created_at < now() - interval '48 hours' for update skip locked);",
    "delete from private.auto_ai_uses where id in (select id from private.auto_ai_uses where at < now() - interval '2 days' for update skip locked);",
    "delete from private.auto_samples where id in (select id from private.auto_samples where saved_at < now() - interval '14 days' for update skip locked);",
  ]) at1(body, st);
  assert.equal(count(body, 'delete from'), 6);
  assert.equal(count(body, 'for update skip locked'), 6);
});

// ---------- 第 2 段：钥匙 ----------
test('svc_auto_key_set：mode 只准 create／reset；按人上锁；exists → none → limited（24 小时 5 笔 key event）的顺序；reset 只换 hash、清 last_test_at（paused 不动）；成功写一笔 key event', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_key_set(');
  at1(body, "if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then raise exception");
  at1(body, "if p_mode is null or p_mode not in ('create', 'reset') then raise exception");
  inOrder(body, [
    'perform private.bot_lock_user(p_user);',
    "if p_mode = 'create' and v_has then return 'exists'; end if;",
    "if p_mode = 'reset' and not v_has then return 'none'; end if;",
    "select count(*) into n from private.auto_events e where e.user_id = p_user and e.kind = 'key' and e.at > now() - interval '24 hours'; if n >= 5 then return 'limited'; end if;",
    'insert into private.auto_keys (user_id, key_hash, keep_samples) values (p_user, p_key_hash, p_keep_samples);',
    'update private.auto_keys set key_hash = p_key_hash, last_test_at = null where user_id = p_user;',
    "insert into private.auto_events (user_id, kind) values (p_user, 'key');",
    "return case when p_mode = 'create' then 'created' else 'replaced' end;",
  ]);
  assert.equal(count(body, 'update private.auto_keys'), 1);
  assert.doesNotMatch(body, /paused/, 'reset 不能动 paused');
});

test('svc_auto_key_pause：暂停写 user、继续清掉任何原因，回有没有钥匙；svc_auto_key_revoke：按人上锁、删钥匙＋AI 同意＋这个人的样本', () => {
  const s = sql();
  const pause = fnParts(s, 'create or replace function svc.svc_auto_key_pause(').body;
  at1(pause, "update private.auto_keys set paused = case when p_pause then 'user' end where user_id = p_user; return found;");
  const revoke = fnParts(s, 'create or replace function svc.svc_auto_key_revoke(').body;
  inOrder(revoke, [
    'perform private.bot_lock_user(p_user);',
    'delete from private.auto_keys where user_id = p_user; get diagnostics n = row_count;',
    'delete from private.auto_ai_ok where user_id = p_user;',
    'delete from private.auto_samples where user_id = p_user;',
    'return n > 0;',
  ]);
});

test('svc_auto_ai_consent：来源格式检查；按人上锁；没钥匙不写；开 → 新增（保留第一次时间）、关 → 删掉那一列', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_ai_consent(');
  at1(body, "if p_src is null or p_src !~ '^[a-z][a-z0-9_]{1,19}$' then raise exception");
  inOrder(body, [
    'perform private.bot_lock_user(p_user);',
    'if not exists (select 1 from private.auto_keys k where k.user_id = p_user) then return false; end if;',
    'if p_on then insert into private.auto_ai_ok (user_id, src) values (p_user, p_src) on conflict (user_id, src) do nothing;',
    'else delete from private.auto_ai_ok where user_id = p_user and src = p_src; end if;',
    'return true;',
  ]);
});

test('svc_auto_key_status：先清旧资料；没钥匙 → null；today 从马来西亚 00:00 起；received／dropped／unsupported／unnotified 的算法', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_key_status(');
  at1(body, "v_day timestamptz := date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur';");
  inOrder(body, [
    'perform private.auto_cleanup();',
    'from private.auto_keys k where k.user_id = p_user; if not found then return null; end if;',
    "'received', count(*) filter (where e.kind not in ('test', 'key', 'limited')),",
    "'recorded', count(*) filter (where e.kind = 'recorded'),",
    "'asked', count(*) filter (where e.kind = 'asked'),",
    "'dropped', count(*) filter (where e.kind in ('drop', 'otp', 'unknown', 'error')),",
    "'unsupported', count(*) filter (where e.kind = 'unsupported'),",
    "'unnotified', count(*) filter (where e.kind in ('recorded', 'asked') and (e.notified = false or (e.notified is null and e.at < now() - interval '2 minutes'))))",
    'from private.auto_events e where e.user_id = p_user and e.at >= v_day;',
    "'tg', exists (select 1 from private.telegram_links l where l.user_id = p_user),",
    "'ai_ok', coalesce((select jsonb_object_agg(a.src, true) from private.auto_ai_ok a where a.user_id = p_user), '{}'::jsonb),",
  ]);
  at1(body, "return jsonb_build_object('paused', v_paused, 'tg', ");
  assert.match(body, /'tested_at', v_tested, 'seen_at', v_seen, 'recorded_at', v_recorded, 'ai_ok', [^;]*, 'today', v_today\);/);
});

// ---------- 第 2 段：开始（每个请求先叫） ----------
test('svc_auto_begin：钥匙查不到 → 回 null、不清理；查到才锁人、清旧资料；锁里再确认钥匙还在', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_begin(');
  at1(body, "if p_src is not null and p_src !~ '^[a-z][a-z0-9_]{1,19}$' then raise exception");
  inOrder(body, [
    'select a.user_id into v_user from private.auto_keys a where a.key_hash = p_key_hash; if not found then return null; end if;',
    'perform private.bot_lock_user(v_user);',
    'perform private.auto_cleanup();',
    'from private.auto_keys a where a.user_id = v_user and a.key_hash = p_key_hash; if not found then return null; end if;',
    'select count(*) into n from private.auto_hits h',
  ]);
});

test('svc_auto_begin：1 小时内同类 hits（通知 60／测试 5）；超过 → 不写 hit、warn 只给通知且马来西亚每天一次、limited event 每人每小时最多一笔；没超过 → 写 hit、last_seen_at 只在来源认得的通知才更新', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_begin(');
  at1(body, "v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;");
  inOrder(body, [
    "select count(*) into n from private.auto_hits h where h.user_id = v_user and h.test = p_test and h.at > now() - interval '1 hour';",
    'if n >= (case when p_test then 5 else 60 end) then v_limited := true;',
    'if not p_test and v_warned is distinct from v_today then v_warn := true; update private.auto_keys set limit_warned_on = v_today where user_id = v_user; end if;',
    "if not exists (select 1 from private.auto_events e where e.user_id = v_user and e.kind = 'limited' and e.at > now() - interval '1 hour') then insert into private.auto_events (user_id, src, kind) values (v_user, p_src, 'limited'); end if;",
    'else insert into private.auto_hits (user_id, test) values (v_user, p_test); if p_test then update private.auto_keys set last_test_at = now() where user_id = v_user; elsif p_src is not null then update private.auto_keys set last_seen_at = now() where user_id = v_user; end if; end if;',
  ]);
  assert.equal(count(body, 'insert into private.auto_hits'), 1);
});

test('svc_auto_begin：回 {user, tg, paused, limited, warn, keep_samples, ai_ok}；ai_ok 看这个来源有没有同意（null → false），不写死 tng', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_begin(');
  at1(body, "return jsonb_build_object('user', v_user, 'tg', (select l.telegram_id from private.telegram_links l where l.user_id = v_user), "
    + "'paused', v_paused, 'limited', v_limited, 'warn', v_warn, 'keep_samples', v_keep, "
    + "'ai_ok', p_src is not null and exists (select 1 from private.auto_ai_ok o where o.user_id = v_user and o.src = p_src));");
  assert.doesNotMatch(sql(), /ai_ok_tng/);
});

// ---------- 第 2 段：事件、样本 ----------
test('svc_auto_event：按人上锁；src_raw 只在 unsupported（或空字串＝没带来源）时存、截 40 字；回这个人 24 小时内同种类数目（含这笔）', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_event(');
  inOrder(body, [
    'perform private.bot_lock_user(p_user);',
    "insert into private.auto_events (user_id, src, kind, src_raw) values (p_user, p_src, p_kind, case when p_kind = 'unsupported' or p_src_raw = '' then left(p_src_raw, 40) end);",
    "select count(*) into n from private.auto_events e where e.user_id = p_user and e.kind = p_kind and e.at > now() - interval '24 hours'; return n;",
  ]);
});

test('svc_auto_sample：keep_samples 真而且邮箱现在就在 private.owner_emails 才写；原文截 1000 字、src_raw 与 result 截 40 字', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_sample(');
  assert.ok(body.includes('private.owner_emails'), '没有再查站主名单');
  inOrder(body, [
    'perform private.bot_lock_user(p_user);',
    'if not exists (select 1 from private.auto_keys k join auth.users u on u.id = k.user_id '
      + 'join private.owner_emails o on o.email = lower(u.email) where k.user_id = p_user and k.keep_samples) then return false; end if;',
    'insert into private.auto_samples (user_id, src, src_raw, text, at, result) '
      + 'values (p_user, p_src, left(p_src_raw, 40), left(p_text, 1000), p_at, left(p_result, 40)); return true;',
  ]);
  assert.equal(count(body, 'insert into'), 1);
});

// ---------- verify-auto.sql ----------
test('verify-auto.sql：整段一个 do 区块、最后 raise exception 让一切撤回（带 G 闸门的数字）', () => {
  const s = verify();
  assert.ok(s.startsWith('do $$ declare '), `开头不对：${s.slice(0, 40)}`);
  assert.match(s, /raise exception 'VERIFY auto: % \/ % PASS。失败: %。G 闸门[^']*样本 % 列[^']*%', pass, total, [^;]*, g_samples, g_keep; end \$\$;$/);
  assert.doesNotMatch(s, /\bcommit\b/i);
});

test('verify-auto.sql：A0–A7、B0–B4（B3 分三项）、K1–K3、S1–S2、E1、C1 各有自己的 exception', () => {
  const s = verify();
  for (const k of ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'B0', 'B1', 'B2', 'B3a', 'B3b', 'B3c', 'B4',
    'K1', 'K2', 'K3', 'S1', 'S2', 'E1', 'C1']) {
    assert.equal(count(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`), 1, `${k} 没有自己的 exception`);
  }
});

test('verify-auto.sql：G 闸门在插入任何测试资料之前先数（只列数字，不算 PASS／失败）', () => {
  const s = verify();
  const g1 = at1(s, 'g_samples := (select count(*) from private.auto_samples);');
  const g2 = at1(s, 'g_keep := exists (select 1 from private.auto_keys k where k.keep_samples);');
  const first = s.indexOf('insert into ');
  assert.ok(first > 0 && g1 < first && g2 < first, 'G 闸门要在第一个 insert 之前');
  // 只出现在：宣告、数的那一句、最后的 raise（不拿来算 PASS）
  assert.equal(count(s, 'g_samples'), 3);
  assert.equal(count(s, 'g_keep'), 3);
});

test('verify-auto.sql：插进 owner_emails 与假站主账号的邮箱一律是假网域 @example.invalid', () => {
  const s = verify();
  const ins = s.match(/insert into private\.owner_emails [^;]*;/g) ?? [];
  assert.equal(ins.length, 1, 'owner_emails 只插一次');
  const emails = ins[0].match(/'[^']*'/g) ?? [];
  assert.ok(emails.length >= 2, ins[0]);
  for (const e of emails) {
    assert.match(e, /^'owner-test\d*@example\.invalid'$/, e);
    assert.ok(s.includes(`${e}, '{"kind":"email"}')`), `${e} 没有对应的假账号`);
  }
});
