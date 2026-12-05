// 卡包（第 4 件）服务器 SQL：supabase/sql/06-cards.sql、verify-cards.sql 的形状测试。
// 本机没有 Postgres：SQL 要到 A0 收尾、问过用户才在服务器实跑；这里先锁住关键写法（每条都做过变异检查）。
// 做法照 tests/sql-auto.test.js：比对前先去掉 `--` 行尾注释与 `/* */` 注释，再把连续空白压成一个空格；
// 去注释后每一行的单引号必须是偶数（字串里有 `--` 会被当成注释切掉半句 → 直接红，不让后面的比对静默出错）。
// 定位一律用完整锚点、先确认只出现一次；切片先断言起点 ≥ 0、终点 > 起点。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UPLOAD_COLUMNS } from '../js/rest.js';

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
const s06 = () => norm('supabase/sql/06-cards.sql');
const s01 = () => norm('supabase/sql/01-tables.sql');
const sv = () => norm('supabase/sql/verify-cards.sql');

const at1 = (s, needle) => {
  assert.equal(count(s, needle), 1, `「${needle}」应该刚好出现 1 次`);
  return s.indexOf(needle);
};
// 从锚点那一句的开头（前一个分号之后）切到这一句的分号（不含）；切出来的句子必须以 head 开头。
const statementAt = (s, needle, head = needle) => {
  const at = at1(s, needle);
  const a = s.lastIndexOf(';', at) + 1;
  const b = s.indexOf(';', at);
  assert.ok(b > at, `切不出「${needle}」那一句`);
  const st = s.slice(a, b).trim();
  assert.ok(st.startsWith(head), `「${needle}」那一句应该以「${head}」开头：${st.slice(0, 80)}`);
  return st;
};
// 依序出现（每个锚点都只出现一次）
const inOrder = (s, needles) => {
  const at = needles.map((n) => at1(s, n));
  for (let i = 1; i < at.length; i += 1) {
    assert.ok(at[i - 1] < at[i], `「${needles[i - 1]}」应该在「${needles[i]}」前面`);
  }
};
// 依序出现（可以重复出现：每个都从上一个的后面开始找）
const seq = (st, needles, label) => {
  let at = 0;
  for (const n of needles) {
    const i = st.indexOf(n, at);
    assert.ok(i >= at, `${label}：找不到（或顺序不对）「${n}」`);
    at = i + n.length;
  }
};

// 设计 §6.1 的定案（计划 Task 2 Step 3 原文；check 写法一字不改）
const CARDS_TABLE = `create table if not exists public.cards (
  user_id           uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id                uuid        not null,
  kind              text        not null check (kind in ('credit', 'debit', 'other')),
  type              text        not null check (char_length(type) between 1 and 12),
  name              text        not null check (char_length(name) between 1 and 30),
  first4            text        not null default '' check (first4 ~ '^([0-9]{4})?$'),
  last4             text        not null default '' check (last4 ~ '^([0-9]{4})?$'),
  due_kind          text        not null check (due_kind in ('monthly', 'yearly', 'none')),
  due_month         smallint    check (due_month between 1 and 12),
  due_day           smallint    check (due_day between 1 and 31),
  amount_minor      bigint      check (amount_minor between 1 and 9999999999),
  record_expense    boolean     not null,
  category_id       text        not null default 'bills' check (char_length(category_id) between 1 and 64),
  note              text        not null default '' check (char_length(note) <= 200),
  paid_through      text        not null default '' check (paid_through ~ '^([0-9]{4}(-(0[1-9]|1[0-2]))?)?$'),
  start_on          date        not null,
  sort              integer     not null default 0,
  updated_at        timestamptz not null,
  deleted           boolean     not null default false,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, id),
  constraint cards_due_shape check (
       (due_kind = 'none'    and due_month is null     and due_day is null)
    or (due_kind = 'monthly' and due_month is null     and due_day is not null)
    or (due_kind = 'yearly'  and due_month is not null and due_day is not null)),
  constraint cards_numbers_only_cards check (kind in ('credit', 'debit') or (first4 = '' and last4 = ''))
)`.replace(/\s+/g, ' ');

// Task 6 rest.js 的 UPLOAD_COLUMNS.cards：服务器栏位名要对得上（Task 6 起直接从 rest.js 取，不再手抄）
const UPLOAD_COLUMNS_CARDS = [...UPLOAD_COLUMNS.cards];

// create table 括号里最外层用逗号分开的各段（字串内容先换成 ''，里面的括号、逗号不算）
const topLevelParts = (st) => {
  const body = st.slice(st.indexOf('(') + 1, st.lastIndexOf(')')).replace(/'[^']*'/g, "''");
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of body) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  parts.push(cur.trim());
  return parts;
};

const POLICIES = [
  'create policy own_select on public.cards for select to authenticated using (user_id = (select auth.uid()));',
  'create policy own_insert on public.cards for insert to authenticated with check (user_id = (select auth.uid()));',
  'create policy own_update on public.cards for update to authenticated '
    + 'using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));',
];

// ---------- 06-cards.sql ----------
test('06：整段 begin; … commit;（各一次）；开头 3 秒拿不到锁就放弃；结尾 notify pgrst 再 commit', () => {
  const s = s06();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s';"), `开头不对：${s.slice(0, 60)}`);
  assert.ok(s.endsWith("notify pgrst, 'reload schema'; commit;"), `结尾不对：${s.slice(-60)}`);
  assert.equal(count(s, 'begin;'), 1);
  assert.equal(count(s, 'commit;'), 1);
  assert.equal(count(s, 'notify pgrst'), 1);
});

test('06：public.cards 栏位与 check 照设计 §6.1', () => {
  const sql06 = s06();
  for (const re of [
    /create table if not exists public\.cards/,
    /user_id\s+uuid\s+not null default auth\.uid\(\) references auth\.users \(id\) on delete cascade/,
    /kind\s+text\s+not null check \(kind in \('credit', 'debit', 'other'\)\)/,
    /first4\s+text\s+not null default '' check \(first4 ~ '\^\(\[0-9\]\{4\}\)\?\$'\)/,
    /last4\s+text\s+not null default '' check \(last4 ~ '\^\(\[0-9\]\{4\}\)\?\$'\)/,
    /due_kind\s+text\s+not null check \(due_kind in \('monthly', 'yearly', 'none'\)\)/,
    /amount_minor\s+bigint\s+check \(amount_minor between 1 and 9999999999\)/,
    /primary key \(user_id, id\)/,
    /cards_due_shape/, /cards_numbers_only_cards/,
  ]) assert.match(sql06, re);
});

test('06：create table 整句逐字等于计划的定案；栏位名＝Task 6 的 UPLOAD_COLUMNS.cards（加 user_id、server_updated_at）', () => {
  const st = statementAt(s06(), 'create table if not exists public.cards (');
  assert.equal(st, CARDS_TABLE);
  const cols = topLevelParts(st).map((p) => p.split(' ')[0]).filter((w) => w !== 'primary' && w !== 'constraint');
  assert.deepEqual(cols, ['user_id', ...UPLOAD_COLUMNS_CARDS, 'server_updated_at']);
});

test('06：权限照 01（不能删除）、RLS 三条、沿用 lww_guard、索引', () => {
  const s = s06();
  at1(s, 'create index if not exists cards_sync_idx on public.cards (user_id, server_updated_at);');
  inOrder(s, [
    'revoke all on public.cards from public, anon, authenticated;',
    'grant select, insert, update on public.cards to authenticated;',
    'grant select, insert, update on public.cards to service_role;',
    'alter table public.cards enable row level security;',
    'drop policy if exists own_select on public.cards;',
    'drop policy if exists own_insert on public.cards;',
    'drop policy if exists own_update on public.cards;',
    ...POLICIES,
    'drop trigger if exists lww_guard on public.cards;',
    'create trigger lww_guard before insert or update on public.cards for each row execute function public.lww_guard();',
  ]);
  // 三条 policy 跟 01 的 transactions 那三条逐字一样（只换表名）
  const old = s01();
  for (const name of ['own_select', 'own_insert', 'own_update']) {
    const st = statementAt(old, `create policy ${name} on public.transactions `);
    at1(s, `${st.replace('public.transactions', 'public.cards')};`);
  }
});

test('06：只有本人读得到、改得到（r3 用户要求）——RLS 开着；own_select using、own_insert with check、own_update 的 using 与 with check 四处都是 user_id = (select auth.uid())；三条 policy 都是 `to authenticated`、档里没有 `using (true)`；anon 没有任何 grant；没有 delete 的 grant 或 policy', () => {
  const s = s06();
  at1(s, 'alter table public.cards enable row level security;');
  assert.doesNotMatch(s, /disable row level security/i);
  // policy 刚好这三条，每条都只给登录的人
  assert.deepEqual(s.match(/\bcreate policy [^;]*;/g), POLICIES);
  for (const p of s.match(/\bcreate policy [^;]*;/g) ?? []) assert.match(p, / to authenticated (using|with check) /);
  assert.doesNotMatch(s, /using \(true\)|with check \(true\)/i);
  assert.doesNotMatch(s, /\bfor (all|delete)\b/i);
  // 四处条件都是本人
  assert.equal(count(s, ' using ('), 2);
  assert.equal(count(s, ' with check ('), 2);
  assert.equal(count(s, ' using (user_id = (select auth.uid()))'), 2);
  assert.equal(count(s, ' with check (user_id = (select auth.uid()))'), 2);
  // grant 一律白名单：anon、public 一个都没有，没有 delete、all、truncate；先全部收回再给
  const grants = s.match(/\bgrant [^;]*;/g) ?? [];
  assert.deepEqual(grants, [
    'grant select, insert, update on public.cards to authenticated;',
    'grant select, insert, update on public.cards to service_role;',
  ]);
  for (const g of grants) {
    assert.doesNotMatch(g, /\b(delete|all|truncate)\b/i, g);
    assert.doesNotMatch(g, / to [^;]*\b(anon|public)\b/i, g);
  }
  inOrder(s, ['revoke all on public.cards from public, anon, authenticated;', grants[0]]);
});

test('06：只新增——不改 lww_guard、不碰 Realtime 发布、不 drop、不改旧表', () => {
  const sql06 = s06();
  assert.doesNotMatch(sql06, /create or replace function public\.lww_guard|alter publication|drop table|drop function|alter table public\.(transactions|categories|category_keywords)/i);
  // 加强：drop 只准重建 policy 与触发器那 4 句；alter table 只准开 RLS；只建 public.cards 一张表；不建函数、不写资料
  const s = sql06.toLowerCase();
  assert.deepEqual(s.match(/\bdrop [^;]*;/g), [
    'drop policy if exists own_select on public.cards;',
    'drop policy if exists own_insert on public.cards;',
    'drop policy if exists own_update on public.cards;',
    'drop trigger if exists lww_guard on public.cards;',
  ]);
  assert.deepEqual(s.match(/\balter table\b[^;]*;/g), ['alter table public.cards enable row level security;']);
  assert.deepEqual([...s.matchAll(/\bcreate table (?:if not exists )?([\w.]+)/g)].map((m) => m[1]), ['public.cards']);
  assert.doesNotMatch(s, /\bcreate (or replace )?(function|procedure|view|publication|rule)\b/);
  assert.doesNotMatch(s, /\b(insert into|delete from|update public\.|update auth\.|truncate|merge into)\b/);
  assert.doesNotMatch(s, /publication|supabase_realtime/);
  // lww_guard 只出现在挂触发器的地方（drop if exists、create trigger、execute function）
  assert.equal(count(s, 'lww_guard'), 3);
});

// ---------- verify-cards.sql ----------
// verify 的一项：从这一项的「total := total + 1;」切到它自己的 exception（('k:' || sqlerrm)）
const item = (s, k) => {
  const end = at1(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`);
  const start = s.lastIndexOf('total := total + 1;', end);
  assert.ok(start >= 0 && end > start, `切不出 ${k}`);
  return s.slice(start, end);
};
// 切换身份（照 verify-2b.sql:42、:197、:246）
const AS = (who) => `perform set_config('request.jwt.claims', json_build_object('sub', ${who}, 'role', 'authenticated')::text, true); `
  + "perform set_config('role', 'authenticated', true);";
const AS_ANON = "perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); "
  + "perform set_config('role', 'anon', true);";
const BACK = "perform set_config('role', 'postgres', true);";
const DENIED = 'exception when insufficient_privilege then null;';
const REJECTED = 'ok := false; exception when check_violation then null;';
const KEYS = ['0', '1', '2a', '2b', '2c', '2d', '3', '4', '5', '6', '7', '8', '9', '11', '10'];

test("verify-cards：本人限定的检查都在——档里有失败讯息 'B看得到A的卡'、'B改得到A的卡'、'B能冒用A新增'、'user_id被改走'、'未登录读得到卡'，有 `get diagnostics`（数 B update A 影响的列数）与 `insufficient_privilege`（B 冒用新增、anon 读写）；2d 只接 insufficient_privilege、没报错要影响 1 列且 updated_at 变大（审核 I-1）", () => {
  const s = sv();
  for (const msg of ["'B看得到A的卡", "'B改得到A的卡", "'B能冒用A新增", "'user_id被改走'", "'未登录读得到卡"]) {
    assert.ok(s.includes(msg), `少了失败讯息 ${msg}`);
  }
  // 0：表的设定（RLS、三条 policy、权限、触发器）
  seq(item(s, '0'), [
    'c.relrowsecurity',
    "is distinct from array['own_insert', 'own_select', 'own_update']",
    "has_table_privilege('authenticated', 'public.cards', 'DELETE,TRUNCATE,REFERENCES,TRIGGER')",
    "has_table_privilege('anon', 'public.cards', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')",
    "t.tgfoid = 'public.lww_guard()'::regprocedure",
  ], '0');
  // 2a：B 读 A 的卡 0 列（B 自己的卡读得到，当对照）
  seq(item(s, '2a'), [AS('b'), 'values (kb,', 'from public.cards;', BACK,
    'if n = 0 and n2 = 1 and n3 = 1 then pass := pass + 1;', "'B看得到A的卡"], '2a');
  // 2b：B update A 的卡影响 0 列（get diagnostics），切回后 A 的卡内容不变
  seq(item(s, '2b'), [
    'select note, updated_at, server_updated_at into v, ts, ts2 from public.cards where user_id = a and id = ka;',
    AS('b'),
    "update public.cards set note = 'B改的'", 'where id = ka;', 'get diagnostics n = row_count;',
    "update public.cards set note = 'B改的'", 'where user_id = a;', 'get diagnostics n2 = row_count;',
    BACK,
    'n = 0 and n2 = 0', 'c.note = v and c.updated_at = ts and c.server_updated_at = ts2',
    "'B改得到A的卡"], '2b');
  // 2c：B 冒用 A 的 user_id 新增 → insufficient_privilege；冒用 A 的卡编号 upsert 也一样
  seq(item(s, '2c'), [AS('b'),
    'insert into public.cards (user_id, id,', 'values (a, kx,', `ok := false; ${DENIED}`,
    'values (a, ka,', 'on conflict (user_id, id) do update', `ok := false; ${DENIED}`,
    BACK, 'not exists (select 1 from public.cards where id = kx)', "'B能冒用A新增"], '2c');
  // 2d：A 把自己的卡改到 B 名下 → 改不成，而且要有证据（审核 I-1）：update 前、后都用 postgres 身分读 ka 的 updated_at；
  //     内层只接 insufficient_privilege（触发器不在、由 RLS 挡下也算改不走），其他错误不吞、掉到外层记成「2d:」失败；
  //     没报错就要影响刚好 1 列、updated_at 变大（证明 update 真的执行了、user_id 是被 lww_guard 改回的，不是被略过）
  const i2d = item(s, '2d');
  seq(i2d, ['ok := false;', 'n2 := 0;',
    'select updated_at into ts from public.cards where id = ka;', AS('a'),
    "begin update public.cards set user_id = b, updated_at = now() + interval '2 seconds' where id = ka;",
    'get diagnostics n2 = row_count;',
    'exception when insufficient_privilege then ok := true; end;', BACK,
    'select count(*) into n from public.cards where id = ka;',
    'select user_id, updated_at into uid, ts2 from public.cards where id = ka;',
    'if uid = a and n = 1 and (ok or (n2 = 1 and ts2 > ts)) then pass := pass + 1;',
    "elsif uid = a and n = 1 then fails := array_append(fails, format('2d没执行到",
    "else fails := array_append(fails, 'user_id被改走'::text); end if;"], '2d');
  assert.equal(count(i2d, 'exception when'), 2, '2d：内层只接 insufficient_privilege，另一个是这一项自己的 exception');
  // 3：本人也不能删（A、B 各删自己的）
  seq(item(s, '3'), [AS('a'), `delete from public.cards where id = ka; ok := false; ${DENIED}`,
    AS('b'), `delete from public.cards where id = kb; ok := false; ${DENIED}`, BACK], '3');
  // 4：anon 读、新增、修改、删除都只认 insufficient_privilege（读到 0 列不算过）
  const i4 = item(s, '4');
  seq(i4, [AS_ANON,
    "select count(*) into n from public.cards; v := v || '未登录读得到卡 '; " + DENIED,
    'insert into public.cards (user_id, id,', `v := v || '未登录能新增卡 '; ${DENIED}`,
    'update public.cards', `v := v || '未登录能改卡 '; ${DENIED}`,
    'delete from public.cards', `v := v || '未登录能删卡 '; ${DENIED}`,
    BACK, "if v = '' then pass := pass + 1;"], '4');
  assert.equal(count(i4, DENIED), 4, '4：四个动作都要只认 insufficient_privilege');
  assert.equal(count(i4, 'exception when'), 5, '4：除了四个 insufficient_privilege，只有这一项自己的 exception');
  // 「预期会报错」只认对应的错误：整档不准有吞掉所有错误的 when others then null（审核 I-1）
  assert.equal(count(s, 'when others then null'), 0);
  assert.ok(count(s, 'get diagnostics') >= 2);
  assert.ok(count(s, 'insufficient_privilege') >= 8);
});

test('verify-cards：故意用错误结束（全部撤回）、用假号段用户、有「VERIFY cards」', () => {
  const s = sv();
  assert.ok(s.startsWith('do $$ declare '), `开头不对：${s.slice(0, 40)}`);
  assert.ok(s.endsWith("raise exception 'VERIFY cards: % / % PASS。失败: %', pass, total, "
    + "case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end; end $$;"), `结尾不对：${s.slice(-120)}`);
  assert.equal(count(s, 'raise exception'), 1);
  const code = s.replace(/'[^']*'/g, "''");  // 字串内容不算
  assert.doesNotMatch(code, /\b(commit|rollback|create|alter|drop|grant|revoke|truncate)\b/i);
  // 假号段：用户 …04c1（A）、…04c2（B）；档里每个 uuid 都在 …-0000000004xx（instance_id 全 0 除外）
  at1(s, "a uuid := '00000000-0000-4000-8000-0000000004c1';");
  at1(s, "b uuid := '00000000-0000-4000-8000-0000000004c2';");
  const uuids = s.match(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/g) ?? [];
  assert.ok(uuids.length >= 10, `uuid 太少：${uuids.length}`);
  for (const u of uuids) {
    assert.match(u, /^'(00000000-0000-4000-8000-0000000004[0-9a-f]{2}|00000000-0000-0000-0000-000000000000)'$/, u);
  }
  // 只建 A、B 两个假用户（邮箱是假网域 @test.invalid），只删假用户 B
  assert.deepEqual(s.match(/insert into auth\.users [^;]*;/g), [
    'insert into auth.users (instance_id, id, aud, role, email) values '
      + "('00000000-0000-0000-0000-000000000000', a, 'authenticated', 'authenticated', 'a4c@test.invalid'), "
      + "('00000000-0000-0000-0000-000000000000', b, 'authenticated', 'authenticated', 'b4c@test.invalid');",
  ]);
  assert.deepEqual(s.match(/delete from auth\.users[^;]*;/g), ['delete from auth.users where id = b;']);
  // 改、删卡片一律指定哪一张（就算会全部撤回也不写没有 where 的句子）
  for (const st of s.match(/\b(update public\.cards|delete from public\.cards)\b[^;]*;/g) ?? []) {
    assert.match(st, / where /, st);
  }
});

test('verify-cards：0、1、2a–2d、3–11 各有自己的 exception（10 删号放最后）；①⑤–⑪ 的关键值都在', () => {
  const s = sv();
  inOrder(s, KEYS.map((k) => `fails := array_append(fails, ('${k}:' || sqlerrm))`));
  assert.equal(count(s, 'total := total + 1;'), KEYS.length);
  // 1：本人新增（不给 user_id）、读得到、改得到
  seq(item(s, '1'), [AS('a'), 'insert into public.cards (id,', 'values (k1,',
    'select count(*) into n from public.cards where id = k1 and user_id = a;',
    'update public.cards set name =', 'where id = k1;', 'get diagnostics n2 = row_count;', BACK], '1');
  // 5：'12345'、'abcd'、后 4 位 '123' 拒绝；''、'1234' 可以
  const i5 = item(s, '5');
  seq(i5, [AS('a'), "'12345'", REJECTED, "'abcd'", REJECTED, "'123'", REJECTED,
    "(k5a, 'credit', '信用卡', '前四空白', '', ''", "(k5b, 'debit', '借记卡', '前四有数字', '1234',",
    'select count(*) into n from public.cards where id in (k5a, k5b);', BACK, 'if ok and n = 2 then'], '5');
  assert.equal(count(i5, REJECTED), 3);
  // 6：kind other 带前 4 或后 4 位拒绝；都空可以
  const i6 = item(s, '6');
  seq(i6, [AS('a'), "'other'", "'1234'", REJECTED, "'other'", "'5678'", REJECTED, 'values (k6,', BACK], '6');
  assert.equal(count(i6, REJECTED), 2);
  // 7：到期日形状 4 种不合格拒绝；每年 4 月 31 号照收（服务器不比 App 严）
  const i7 = item(s, '7');
  assert.equal(count(i7, REJECTED), 4);
  seq(i7, [AS('a'), "'none', 5,", REJECTED, "'monthly', 3, 5,", REJECTED, "'monthly',", REJECTED, "'yearly', 5,", REJECTED,
    "values (k7, 'other', '保险', '四月三十一', 'yearly', 4, 31,", BACK], '7');
  // 8：较旧的 updated_at → 静默略过（影响 0 列、内容不变）
  seq(item(s, '8'), [AS('a'), "updated_at = ts - interval '1 minute' where id = ka;", 'get diagnostics n = row_count;',
    BACK, 'if n = 0 and v2 = v then'], '8');
  // 9：server_updated_at 由服务器设（送假的会被盖掉），再改一次会往后
  seq(item(s, '9'), [AS('a'), "'2000-01-01 00:00:00+00'", BACK, 'if ts >= now() and ts2 > ts then'], '9');
  // 11：paid_through
  const i11 = item(s, '11');
  assert.equal(count(i11, REJECTED), 3);
  seq(i11, [AS('a'), "paid_through = '2026-13'", REJECTED, "paid_through = '2026-00'", REJECTED, "paid_through = '26-12'", REJECTED,
    "paid_through = '2026-12'", "ok := ok and v = '2026-12';", "paid_through = '2026'", "ok := ok and v = '2026';",
    "paid_through = ''", "ok := ok and v = '';", BACK], '11');
  // 10：删掉假用户 B → B 的卡跟着删，A 的卡不受影响
  seq(item(s, '10'), ['values (b, k10,', 'select count(*) into n from public.cards where user_id = b;',
    'delete from auth.users where id = b;', 'select count(*) into n2 from public.cards where user_id = b;',
    'if n >= 1 and n2 = 0 and n3 >= 1 and n4 = n3 then'], '10');
});
