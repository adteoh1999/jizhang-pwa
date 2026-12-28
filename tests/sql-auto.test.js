// TNG 自动记账 SQL（supabase/sql/04-auto.sql、verify-auto.sql）的形状测试。
// SQL 本身要到服务器预演（Task 2c）才实跑；这里先锁住关键写法（每条都做过变异检查）。
// 比对前先去掉 `--` 行尾注释与 `/* */` 注释（注释里提到旧函数名不能让「不含」误红），再把连续空白压成一个空格。
// 去掉注释后，每一行的单引号必须是偶数：字串里如果有 `--`，会被当成注释切掉半句（单引号就变奇数）→ 直接红，不让后面的比对静默出错。
// 定位一律用完整锚点、先确认只出现一次（count()==1）；切片先断言终点 > 锚点、切出来的句子以该有的开头开始。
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
// 从锚点那一句的开头（前一个分号之后）切到这一句的分号（不含）。
// 切出来的句子必须以 head 开头（预设就是锚点本身）：不然就是锚点落在别的句子里（例如被包进 do $$ 区块、前面多了字）。
const statementAt = (s, needle, head = needle) => {
  const at = at1(s, needle);
  const a = s.lastIndexOf(';', at) + 1;
  const b = s.indexOf(';', at);
  assert.ok(b > at, `切不出「${needle}」那一句`);
  const st = s.slice(a, b).trim();
  assert.ok(st.startsWith(head), `「${needle}」那一句应该以「${head}」开头：${st.slice(0, 80)}`);
  return st;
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
  const st = statementAt(sql(), 'add column if not exists via text', 'alter table public.transactions ');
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

// 旧表＝public、auth 的表，private 里不是 auto_ 开头的表（bot_*、telegram_links、owner_emails…），以及不写 schema 的旧表名
const OLD_TABLE = String.raw`(?:only )?(?:public\.|auth\.|private\.(?!auto_)|(?:transactions|categories|category_keywords|bot_\w+|telegram_links)\b)`;
const oldWrites = (s, verb) => (s.match(new RegExp(String.raw`\b${verb} ${OLD_TABLE}[^;]*`, 'g')) ?? []).sort();
// 真的要写旧表的句子逐句列白名单（整句精确比对，只放第 3 段函数真的要用的那几句）
const UPDATE_OLD_OK = [  // svc_auto_set_ai_category
  "update public.transactions set category_id = p_to, updated_at = greatest(updated_at + interval '1 millisecond', now()) "
    + "where user_id = p_user and id = p_tx and source = 'bot' and via is not null and not deleted "
    + 'and category_id = p_from and updated_at = created_at',
];
const DELETE_OLD_OK = [  // svc_auto_ai_refund
  "delete from private.bot_ai_uses where id = p_bot_use_id and user_id = p_user and at > now() - interval '5 minutes'",
];
const INSERT_OLD_OK = [
  // svc_auto_record 先问
  'insert into private.bot_pending (id, user_id, telegram_id, reason, similar_tx_id, kind, amount_minor, category_id, occurred_on, note) '
    + 'values (v_id, p_user, p_telegram_id, v_reason, v_similar, p_kind, p_amount_minor, p_category_id, p_occurred_on, p_note)',
  // svc_auto_record 直接记
  'insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via) '
    + "values (p_user, v_id, p_kind, p_amount_minor, p_category_id, p_occurred_on, p_note, now(), now(), 'bot', p_src)",
  // svc_auto_ai_reserve
  'insert into private.bot_ai_uses (user_id) values (p_user) returning id into v_bot_id',
];

test('只新增：写旧表（update／delete from／insert into public.*、auth.*、private 里非 auto_ 的表）一律逐句白名单；没有 merge into、truncate、alter function、create policy、create or replace trigger、对旧表或整个 schema 的 grant', () => {
  const s = sql().toLowerCase();
  assert.deepEqual(oldWrites(s, 'update'), [...UPDATE_OLD_OK].sort());
  assert.deepEqual(oldWrites(s, 'delete from'), [...DELETE_OLD_OK].sort());
  assert.deepEqual(oldWrites(s, 'insert into'), [...INSERT_OLD_OK].sort());
  // 另外两种写资料的句子：整份（去掉注释后）一律不准出现，不管对象是不是旧表
  assert.doesNotMatch(s, /\bmerge into\b/);
  assert.doesNotMatch(s, /\btruncate\b/);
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
// 第 3 段（Task 6／7 照这些名字与参数叫，逐字锁住）
const SVC_AUTO_3 = [
  'svc.svc_auto_claim(p_user uuid, p_telegram_id bigint, p_hash text, p_window_sec integer) returns jsonb',
  'svc.svc_auto_record(p_user uuid, p_telegram_id bigint, p_src text, p_hash text, p_window_sec integer, p_mode text, p_kind text, '
    + 'p_amount_minor bigint, p_category_id text, p_occurred_on date, p_note text, p_big_minor bigint) returns jsonb',
  'svc.svc_auto_set_ai_category(p_user uuid, p_tx uuid, p_from text, p_to text) returns text',
  'svc.svc_auto_notified(p_user uuid, p_event_id bigint, p_ok boolean) returns void',
  'svc.svc_auto_tg_blocked(p_user uuid) returns void',
  'svc.svc_auto_ai_reserve(p_user uuid, p_src text, p_src_max integer, p_user_max integer, p_site_max integer) returns jsonb',
  'svc.svc_auto_ai_refund(p_user uuid, p_use_id bigint, p_bot_use_id bigint) returns void',
];

test('第 2、3 段 svc 函数：名字、参数、回传照介面逐字；plpgsql、definer、search_path 空、3 秒锁', () => {
  const s = sql();
  for (const sig of [...SVC_AUTO_2, ...SVC_AUTO_3]) {
    const { head } = fnParts(s, `create or replace function ${sig} `);
    assert.equal(head, `create or replace function ${sig} language plpgsql security definer set search_path = '' set lock_timeout = '3s' as `);
  }
});

test('每个 svc.svc_auto_* 函数：definer、search_path 空、3 秒锁、参数不合格会 raise；有对应的 revoke（public／anon／authenticated）与 grant（service_role）', () => {
  const s = sql();
  const fns = [...s.matchAll(/create or replace function (svc\.svc_auto_\w+)\(([^)]*)\) returns [^$]*?\$\$/g)];
  assert.ok(fns.length >= SVC_AUTO_2.length + SVC_AUTO_3.length, `svc_auto 函数太少：${fns.length}`);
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
    'select l.telegram_id into v_tg from private.telegram_links l where l.user_id = v_user;',
    'select count(*) into n from private.auto_hits h',
  ]);
});

test('svc_auto_begin：1 小时内同类 hits（通知 60／测试 5）；超过 → 不写 hit、warn 只给通知而且发得出去（连着 Telegram、bot 没被封锁）、马来西亚每天一次、limited event 每人每小时最多一笔；没超过 → 写 hit、last_seen_at 只在来源认得的通知才更新', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_begin(');
  at1(body, "v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;");
  inOrder(body, [
    "select count(*) into n from private.auto_hits h where h.user_id = v_user and h.test = p_test and h.at > now() - interval '1 hour';",
    'if n >= (case when p_test then 5 else 60 end) then v_limited := true;',
    "if not p_test and v_tg is not null and v_paused is distinct from 'tg_blocked' and v_warned is distinct from v_today then "
      + 'v_warn := true; update private.auto_keys set limit_warned_on = v_today where user_id = v_user; end if;',
    "if not exists (select 1 from private.auto_events e where e.user_id = v_user and e.kind = 'limited' and e.at > now() - interval '1 hour') then insert into private.auto_events (user_id, src, kind) values (v_user, p_src, 'limited'); end if;",
    'else insert into private.auto_hits (user_id, test) values (v_user, p_test); if p_test then update private.auto_keys set last_test_at = now() where user_id = v_user; elsif p_src is not null then update private.auto_keys set last_seen_at = now() where user_id = v_user; end if; end if;',
  ]);
  assert.equal(count(body, 'insert into private.auto_hits'), 1);
});

test('svc_auto_begin：回 {user, tg, paused, limited, warn, keep_samples, ai_ok}；ai_ok 看这个来源有没有同意（null → false），不写死 tng', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_begin(');
  at1(body, "return jsonb_build_object('user', v_user, 'tg', v_tg, "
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

// ---------- 第 3 段：登记、记账 ----------
// 锁里复查 Telegram 连接（record 与 claim 共用同一句）；去重登记（同一句，window 用参数、不写死）
// 每个 gone 都带原因 why：no_tg（连接没了）／no_key（钥匙作废）／paused（暂停中），Edge 照原因记 event
const LINK_CHECK = 'if not exists (select 1 from private.telegram_links l where l.telegram_id = p_telegram_id and l.user_id = p_user) '
  + "then return jsonb_build_object('status', 'gone', 'why', 'no_tg'); end if;";
const RECENT_CLAIM = 'insert into private.auto_recent as r (user_id, hash) values (p_user, p_hash) '
  + 'on conflict (user_id, hash) do update set at = now() where r.at < now() - make_interval(secs => p_window_sec);';
// 锁里复查钥匙：还在而且没暂停（设计 §5.3「暂停中 → 不处理」；AI 那几秒里用户按了暂停／作废，之后不能再记账或发问句）。
// 先读这一列，分得出「没有钥匙」与「暂停中」两种原因
const KEY_CHECK = 'select k.paused into v_paused from private.auto_keys k where k.user_id = p_user; '
  + "if not found then return jsonb_build_object('status', 'gone', 'why', 'no_key'); end if; "
  + "if v_paused is not null then return jsonb_build_object('status', 'gone', 'why', 'paused'); end if;";
// 函数体里的 gone 一律带原因：刚好 3 个（no_tg、no_key、paused），没有不带原因的
const goneReasons = (body) => {
  assert.equal(count(body, "'status', 'gone')"), 0, '有不带原因的 gone');
  assert.deepEqual([...body.matchAll(/'status', 'gone', 'why', '(\w+)'\)/g)].map((m) => m[1]), ['no_tg', 'no_key', 'paused']);
};

test('svc_auto_claim：hash 必填、window 只准 30／172800；按人上锁 → 锁里复查连接与钥匙（不在、暂停中 → gone、不登记）→ 照 auto_recent 规则登记 → 重复写 dup event、回 dup；第一次回 new', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_claim(');
  at1(body, 'if p_hash is null or char_length(p_hash) not between 1 and 128 '
    + 'or p_window_sec is null or p_window_sec not in (30, 172800) then raise exception');
  inOrder(body, [
    'perform private.bot_lock_user(p_user);',
    LINK_CHECK,
    KEY_CHECK,
    RECENT_CLAIM,
  ]);
  goneReasons(body);
  inOrder(body, [
    RECENT_CLAIM,
    "if not found then insert into private.auto_events (user_id, kind) values (p_user, 'dup'); return jsonb_build_object('status', 'dup'); end if;",
    "return jsonb_build_object('status', 'new');",
  ]);
  assert.equal(count(body, 'insert into'), 2);
});

test('svc_auto_record：参数检查（来源格式、mode 只准 auto／ask、hash 可为 null、有 hash 时 window 只准 30／172800、auto 要有 big_minor、账目栏位同 bot）', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_record(');
  for (const st of [
    "if p_src is null or p_src !~ '^[a-z][a-z0-9_]{1,19}$' then raise exception",
    'if p_hash is not null and (char_length(p_hash) not between 1 and 128 '
      + 'or p_window_sec is null or p_window_sec not in (30, 172800)) then raise exception',
    "if p_mode is null or p_mode not in ('auto', 'ask') then raise exception",
    "if p_kind is null or p_kind not in ('expense', 'income') or p_amount_minor is null or p_amount_minor not between 1 and 9999999999 "
      + 'or p_category_id is null or char_length(p_category_id) not between 1 and 64 '
      + 'or p_occurred_on is null or p_note is null or char_length(p_note) > 500 then raise exception',
    "if p_mode = 'auto' and (p_big_minor is null or p_big_minor not between 1 and 9999999999) then raise exception",
  ]) at1(body, st);
});

test('svc_auto_record：按人上锁 → 锁里复查连接与钥匙（作废、暂停中 → gone）→ 有 hash 才登记（重复 → dup event、回 dup）→ auto：不是这个来源记的同金额同天账或 24 小时问句 → similar，否则 ≥ big → big；ask 一律 big', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_record(');
  for (const must of ['private.bot_lock_user', 'on conflict (user_id, hash)', 'is distinct from p_src']) {
    assert.ok(body.includes(must), must);
  }
  inOrder(body, [
    'perform private.bot_lock_user(p_user);',
    LINK_CHECK,
    KEY_CHECK,
    `if p_hash is not null then ${RECENT_CLAIM}`,
  ]);
  goneReasons(body);
  inOrder(body, [
    `if p_hash is not null then ${RECENT_CLAIM}`,
    "if not found then insert into private.auto_events (user_id, src, kind) values (p_user, p_src, 'dup'); "
      + "return jsonb_build_object('status', 'dup'); end if; end if;",
    "if p_mode = 'auto' then select t.id into v_similar from public.transactions t "
      + 'where t.user_id = p_user and not t.deleted and t.kind = p_kind and t.amount_minor = p_amount_minor '
      + 'and t.occurred_on = p_occurred_on and t.via is distinct from p_src order by t.created_at desc limit 1;',
    'if v_similar is null then v_pend := exists (select 1 from private.bot_pending b '
      + 'where b.user_id = p_user and b.kind = p_kind and b.amount_minor = p_amount_minor '
      + "and b.occurred_on = p_occurred_on and b.created_at > now() - interval '24 hours'); end if;",
    "if v_similar is not null or v_pend then v_reason := 'similar'; elsif p_amount_minor >= p_big_minor then v_reason := 'big'; end if;",
    "else v_reason := 'big'; end if;",
  ]);
  assert.equal(count(body, 'v_reason :='), 3, 'reason 只在这三处决定');
});

test('svc_auto_record：先问 → bot_pending（这个 telegram_id）＋auto_asks（via＝来源）＋asked event → 回 bot 问句形状＋event_id；直接记 → 账（source bot、via＝来源、两个时间都是 now()）＋last_record_at＋recorded event → 回 tx＋event_id', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_record(');
  at1(body, 'v_id uuid := gen_random_uuid();');
  inOrder(body, [
    `if v_reason is not null then ${INSERT_OLD_OK[0]};`,
    'insert into private.auto_asks (user_id, pending_id, via) values (p_user, v_id, p_src);',
    "insert into private.auto_events (user_id, src, kind, pending_id) values (p_user, p_src, 'asked', v_id) returning id into v_event;",
    "return private.bot_outcome(p_user, 'asked', null, v_id) || jsonb_build_object('event_id', v_event); end if;",
    `${INSERT_OLD_OK[1]};`,
    'update private.auto_keys set last_record_at = now() where user_id = p_user;',
    "insert into private.auto_events (user_id, src, kind, tx_id) values (p_user, p_src, 'recorded', v_id) returning id into v_event;",
    "return jsonb_build_object('status', 'recorded', 'tx', private.bot_tx_json(p_user, v_id), 'event_id', v_event);",
  ]);
  assert.doesNotMatch(body, /notified/, 'event 的 notified 要留 null（送完讯息才改）');
});

// ---------- 第 3 段：AI 改分类、通知结果、bot 被封锁 ----------
test('svc_auto_set_ai_category：一条 UPDATE（只改自动记的 bot 账、没删、分类还是 p_from、从没改过 updated_at = created_at；新时间 max(旧 + 1 毫秒, 现在)），看影响列数回 done／skip；收支不动', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_set_ai_category(');
  for (const must of ['updated_at = created_at', "interval '1 millisecond'"]) assert.ok(body.includes(must), must);
  at1(body, 'p_to is null or char_length(p_to) not between 1 and 64 then raise exception');
  // 分类没变就不该改：不然只是白白把 updated_at 往后推（App 那边会当成有修改）
  inOrder(body, ["if p_from = p_to then raise exception 'p_from 与 p_to 相同", `${UPDATE_OLD_OK[0]};`]);
  inOrder(body, [`${UPDATE_OLD_OK[0]};`, 'get diagnostics n = row_count;', "if n = 1 then return 'done'; end if; return 'skip';"]);
  assert.equal(count(body, 'update '), 1, '只能有一条 UPDATE');
  assert.doesNotMatch(body, /\bkind\b/, '不改收支');
});

test('svc_auto_notified：只改这个人的 recorded／asked event 的 notified；svc_auto_tg_blocked：钥匙暂停原因改成 tg_blocked', () => {
  const s = sql();
  const notified = fnParts(s, 'create or replace function svc.svc_auto_notified(').body;
  at1(notified, "update private.auto_events set notified = p_ok where id = p_event_id and user_id = p_user and kind in ('recorded', 'asked');");
  const blocked = fnParts(s, 'create or replace function svc.svc_auto_tg_blocked(').body;
  at1(blocked, "update private.auto_keys set paused = 'tg_blocked' where user_id = p_user;");
});

// ---------- 第 3 段：AI 次数 ----------
test('svc_auto_ai_reserve：上限 1–1000；按人上锁 → 这个来源（auto_ai_uses）→ 这个人（bot_ai_uses）→ 全站（bot_ai_uses）24 小时 → 两边各写一笔', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_ai_reserve(');
  for (const must of ['private.auto_ai_uses', 'private.bot_ai_uses']) assert.ok(body.includes(must), must);
  at1(body, "if p_src is null or p_src !~ '^[a-z][a-z0-9_]{1,19}$' then raise exception");
  at1(body, 'if p_src_max is null or p_src_max not between 1 and 1000 or p_user_max is null or p_user_max not between 1 and 1000 '
    + 'or p_site_max is null or p_site_max not between 1 and 1000 then raise exception');
  inOrder(body, [
    'perform private.bot_lock_user(p_user);',
    "select count(*) into n from private.auto_ai_uses a where a.user_id = p_user and a.src = p_src and a.at > now() - interval '24 hours'; "
      + "if n >= p_src_max then return jsonb_build_object('ok', false, 'why', 'src'); end if;",
    "select count(*) into n from private.bot_ai_uses b where b.user_id = p_user and b.at > now() - interval '24 hours'; "
      + "if n >= p_user_max then return jsonb_build_object('ok', false, 'why', 'user'); end if;",
    "select count(*) into n from private.bot_ai_uses b where b.at > now() - interval '24 hours'; "
      + "if n >= p_site_max then return jsonb_build_object('ok', false, 'why', 'site'); end if;",
    'insert into private.auto_ai_uses (user_id, src) values (p_user, p_src) returning id into v_id;',
    `${INSERT_OLD_OK[2]};`,
    "return jsonb_build_object('ok', true, 'use_id', v_id, 'bot_use_id', v_bot_id);",
  ]);
});

test('svc_auto_ai_refund：两边各退那一笔，只退这个人的、5 分钟内的', () => {
  const { body } = fnParts(sql(), 'create or replace function svc.svc_auto_ai_refund(');
  inOrder(body, [
    "delete from private.auto_ai_uses where id = p_use_id and user_id = p_user and at > now() - interval '5 minutes';",
    `${DELETE_OLD_OK[0]};`,
  ]);
  assert.equal(count(body, 'delete from'), 2);
});

// ---------- verify-auto.sql ----------
test('verify-auto.sql：整段一个 do 区块、最后 raise exception 让一切撤回（带 G 闸门的数字）', () => {
  const s = verify();
  assert.ok(s.startsWith('do $$ declare '), `开头不对：${s.slice(0, 40)}`);
  assert.match(s, /raise exception 'VERIFY auto: % \/ % PASS。失败: %。G 闸门（没打开的要 0 列）：样本 % 列、没打开留原文却有的 % 列、打开的账号 %', pass, total, [^;]*, g_samples, g_bad, coalesce\(g_keep, '没有'\); end \$\$;$/);
  assert.doesNotMatch(s, /\bcommit\b/i);
});

test('verify-auto.sql：A0–A7、B0–B13（B2b；B3 分三项、B7 分四项）、K1–K4、S1–S3、E1、C1 各有自己的 exception', () => {
  const s = verify();
  for (const k of ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'B0', 'B1', 'B2', 'B2b', 'B3a', 'B3b', 'B3c', 'B4',
    'B5', 'B6', 'B7a', 'B7b', 'B7c', 'B7d', 'B8', 'B9', 'B10', 'B11', 'B12', 'B13',
    'K1', 'K2', 'K3', 'K4', 'S1', 'S2', 'S3', 'E1', 'C1']) {
    assert.equal(count(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`), 1, `${k} 没有自己的 exception`);
  }
});

// verify 的一项：从这一项的「total := total + 1;」切到它自己的 exception（('k:' || sqlerrm)）
const verifyItem = (s, k) => {
  const end = at1(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`);
  const start = s.lastIndexOf('total := total + 1;', end);
  assert.ok(start >= 0 && end > start, `切不出 ${k}`);
  return s.slice(start, end);
};
// 预期会报错的呼叫：只认 raise exception（sqlstate P0001）而且讯息里有该有的字，别的错误不能混过去
const EXPECT_ERR = (word) => `exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '${word}') = 0 then`;

test('verify-auto.sql：B11、B7d 预期会报错的呼叫一律比对 sqlstate 与讯息（没有 when others then null）；B11 也测 claim 的 window 172800：1 小时前登记仍 dup', () => {
  const s = verify();
  const b11 = verifyItem(s, 'B11');
  assert.doesNotMatch(b11, /when others then null/);
  for (const [w, n] of [['window', 2], ['src', 1], ['mode', 1], ['big_minor', 1]]) {
    assert.equal(count(b11, EXPECT_ERR(w)), n, `B11 比对「${w}」的次数`);
  }
  inOrder(b11, [
    "update private.auto_recent set at = now() - interval '1 hour' where user_id = ua and hash = h1;",
    `if svc.svc_auto_claim(ua, ta, h1, 172800) is distinct from '{"status": "dup"}'::jsonb then`,
  ]);
  const b7d = verifyItem(s, 'B7d');
  assert.doesNotMatch(b7d, /when others then null/);
  assert.equal(count(b7d, EXPECT_ERR('p_from')), 1);
});

// verify 里期待的 gone（含原因）
const GONE = (why) => `is distinct from '{"status": "gone", "why": "${why}"}'::jsonb`;

test('verify-auto.sql：B13 钥匙用户自己暂停、bot 被封锁、作废之后，record 与 claim 都要测；每段的呼叫次数与期待的 gone 原因逐段算准', () => {
  const b13 = verifyItem(verify(), 'B13');
  const cut = [
    "update private.auto_keys set paused = 'user' where user_id = ue;",
    "update private.auto_keys set paused = 'tg_blocked' where user_id = ue;",
    'update private.auto_keys set paused = null where user_id = ue;',
    'svc.svc_auto_key_revoke(ue)',
  ];
  inOrder(b13, cut);
  const at = [...cut.map((c) => b13.indexOf(c)), b13.length];
  // [段名, record 次数, claim 次数, 期待的原因（每个呼叫一个）]
  const want = [['自己暂停', 2, 1, 'paused'], ['bot 被封锁', 2, 1, 'paused'], ['解除暂停（对照）', 1, 0, null], ['作废', 2, 1, 'no_key']];
  want.forEach(([name, rec, clm, why], i) => {
    const seg = b13.slice(at[i], at[i + 1]);
    assert.equal(count(seg, 'svc.svc_auto_record(ue, te, '), rec, `${name}：record 次数`);
    assert.equal(count(seg, 'svc.svc_auto_claim(ue, te, '), clm, `${name}：claim 次数`);
    for (const w of ['no_tg', 'no_key', 'paused']) {
      assert.equal(count(seg, GONE(w)), w === why ? rec + clm : 0, `${name}：期待 gone ${w} 的次数`);
    }
  });
});

test('verify-auto.sql：B12（连接被解除、telegram_id 是别人的）5 个呼叫都期待 gone 原因 no_tg；整份 verify 没有不带原因的 gone', () => {
  const s = verify();
  const b12 = verifyItem(s, 'B12');
  assert.equal(count(b12, GONE('no_tg')), 5);
  assert.equal(count(b12, 'svc.svc_auto_record(uf, ') + count(b12, 'svc.svc_auto_claim(uf, '), 5);
  assert.equal(count(s, '{"status": "gone"}'), 0, 'verify 里还有不带原因的 gone');
});

test('verify-auto.sql：B0 的 fns 清单刚好是 04-auto.sql 的每个 svc_auto 函数（参数型别逐字），而且每个函数在检查里真的被叫过', () => {
  const want = [...sql().matchAll(/create or replace function (svc\.svc_auto_\w+)\(([^)]*)\) returns /g)]
    .map((m) => `${m[1]}(${m[2].split(',').map((a) => a.trim().split(' ')[1]).join(',')})`);
  assert.ok(want.length >= SVC_AUTO_2.length + SVC_AUTO_3.length, `svc_auto 函数太少：${want.length}`);
  const s = verify();
  const at = at1(s, 'fns text[] := array[');
  const end = s.indexOf('];', at);
  assert.ok(end > at, '切不出 fns 清单');
  const got = (s.slice(at, end).match(/'[^']*'/g) ?? []).map((x) => x.slice(1, -1));
  assert.deepEqual([...got].sort(), [...want].sort());
  for (const f of want) {
    const name = f.slice(0, f.indexOf('('));
    assert.ok(count(s, `${name}(`) >= 2, `${name} 在 verify 里没被叫过`);
  }
});

test('verify-auto.sql：G 闸门在插入任何测试资料之前先数（只列数字，不算 PASS／失败）', () => {
  const s = verify();
  const g1 = at1(s, "g_samples := (select count(*) from private.auto_samples);");
  const g2 = at1(s, "g_bad := (select count(*) from private.auto_samples m where not exists (select 1 from private.auto_keys k where k.user_id = m.user_id and k.keep_samples));");
  const g3 = at1(s, "g_keep := (select string_agg(left(k.user_id::text, 4), '、' order by k.user_id) from private.auto_keys k where k.keep_samples);");
  const first = s.indexOf('insert into ');
  assert.ok(first > 0 && g1 < first && g2 < first && g3 < first, 'G 闸门要在第一个 insert 之前');
  // 只出现在：宣告、数的那一句、最后的 raise（不拿来算 PASS）
  assert.equal(count(s, 'g_samples'), 3);
  assert.equal(count(s, 'g_bad'), 3);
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
