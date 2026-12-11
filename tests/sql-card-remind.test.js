// 卡片到期提醒（第 4 件阶段 B，Task 20）服务器 SQL 的形状测试：
//   supabase/sql/07-card-remind.sql（去重表与 3 个 svc 函数）、verify-card-remind.sql（服务器上的检查）、
//   08-card-remind-cron.sql（两个排程）。
// 本机没有 Postgres：SQL 要到 Task 22、问过用户才在服务器实跑；这里先锁住关键写法（每条都做过变异检查）。
// 做法照 tests/sql-cards.test.js：比对前先去掉 `--` 行尾注释与 `/* */` 注释，再把连续空白压成一个空格、
// 去掉左括号后与右括号前的空白（换行排版不影响比对）；去注释后每一行的单引号必须是偶数
// （字串里有 `--` 会被当成注释切掉半句 → 直接红，不让后面的比对静默出错）。
// 定位一律用完整锚点、先确认只出现一次；切片先断言起点 ≥ 0、终点 > 起点。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SUPABASE_URL } from '../js/config.js';
import { PERIOD_MONTH, PERIOD_YEAR } from '../js/card-periods.js';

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
const squash = (s) => s.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
const norm = (p) => squash(stripChecked(p));
const s07 = () => norm('supabase/sql/07-card-remind.sql');
const s08 = () => norm('supabase/sql/08-card-remind-cron.sql');
const sv = () => norm('supabase/sql/verify-card-remind.sql');
const s06 = () => norm('supabase/sql/06-cards.sql');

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
// 函数：表头（到 as $$ 为止）与函数体（$$ … $$，去掉前后空白）
const fnParts = (s, needle) => {
  const at = at1(s, needle);
  const open = s.indexOf('$$', at);
  const close = s.indexOf('$$;', open + 2);
  assert.ok(open > at && close > open, `切不出「${needle}」的函数体`);
  return { head: s.slice(at, open), body: s.slice(open + 2, close).trim() };
};

// ---------- 07-card-remind.sql 的定案（计划 Task 20 Interfaces 与主控裁定） ----------
const TABLE = squash(`create table if not exists private.card_remind_sends (
  user_id uuid not null references auth.users (id) on delete cascade,
  card_id uuid not null,
  period text not null,
  kind text not null check (kind in ('pre3', 'today', 'over1')),
  due_on date not null,
  sent_on date not null,
  at timestamptz not null default now(),
  unique (user_id, card_id, period, kind, due_on)
)`);

const SIG_T = 'svc.svc_card_remind_targets() returns setof jsonb';
const SIG_R = 'svc.svc_card_remind_reserve(p_user uuid, p_day date, p_items jsonb) returns jsonb';
const SIG_L = 'svc.svc_card_remind_release(p_user uuid, p_day date) returns void';
const fnT = () => fnParts(s07(), `create or replace function ${SIG_T} `);
const fnR = () => fnParts(s07(), `create or replace function ${SIG_R} `);
const fnL = () => fnParts(s07(), `create or replace function ${SIG_L} `);

// 卡片只给这 8 栏（裁定 1：不给 first4、last4、备注、金额）
const CARD_KEYS = ['id', 'name', 'type', 'due_kind', 'due_month', 'due_day', 'paid_through', 'start_on'];
const CARD_OBJ = `jsonb_build_object(${CARD_KEYS.map((k) => `'${k}', c.${k}`).join(', ')})`;
const TARGETS_BODY = squash(`select jsonb_build_object('user_id', l.user_id, 'telegram_id', l.telegram_id,
    'cards', jsonb_agg(${CARD_OBJ} order by c.id))
  from private.telegram_links l
  join public.cards c on c.user_id = l.user_id
  where not c.deleted and c.due_kind <> 'none'
  group by l.user_id, l.telegram_id
  order by l.user_id;`);

const RE_UUID = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
const RE_PERIOD = '^[0-9]{4}(-(0[1-9]|1[0-2]))?$';
const RE_DATE = '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$';
const P_CHECK = "if p_user is null or p_day is null or p_items is null or jsonb_typeof(p_items) <> 'array' then "
  + "raise exception '参数不合格'; end if;";
const ITEM_CHECK = squash(`if exists (select 1 from jsonb_array_elements(p_items) as t(x)
    where jsonb_typeof(t.x) <> 'object'
       or coalesce(t.x->>'card_id', '') !~* '${RE_UUID}'
       or coalesce(t.x->>'period', '') !~ '${RE_PERIOD}'
       or coalesce(t.x->>'kind', '') not in ('pre3', 'today', 'over1')
       or case when coalesce(t.x->>'due_on', '') ~ '${RE_DATE}' then (t.x->>'due_on')::date is null else true end) then
  raise exception '参数不合格';
end if;`);
const LOCK = "perform pg_advisory_xact_lock(hashtext('card_remind:' || p_user::text));";
const CLEAN = 'delete from private.card_remind_sends where user_id = p_user and sent_on < p_day - 60;';
const ONE_A_DAY = 'if exists (select 1 from private.card_remind_sends where user_id = p_user and sent_on = p_day) then '
  + "return '[]'::jsonb; end if;";
const INSERT = squash(`with ins as (
    insert into private.card_remind_sends (user_id, card_id, period, kind, due_on, sent_on)
    select distinct p_user, (t.x->>'card_id')::uuid, t.x->>'period', t.x->>'kind', (t.x->>'due_on')::date, p_day
      from jsonb_array_elements(p_items) as t(x)
    on conflict (user_id, card_id, period, kind, due_on) do nothing
    returning card_id, period, kind, due_on
  )
  select coalesce(jsonb_agg(jsonb_build_object('card_id', ins.card_id, 'period', ins.period, 'kind', ins.kind, 'due_on', ins.due_on)
                            order by ins.due_on, ins.card_id, ins.period, ins.kind), '[]'::jsonb)
    into v_out from ins;
  return v_out;`);
const RELEASE_BODY = squash(`begin
  if p_user is null or p_day is null then raise exception '参数不合格'; end if;
  ${LOCK}
  delete from private.card_remind_sends where user_id = p_user and sent_on = p_day;
end;`);

const REVOKES = [
  'revoke all on function svc.svc_card_remind_targets() from public, anon, authenticated;',
  'revoke all on function svc.svc_card_remind_reserve(uuid, date, jsonb) from public, anon, authenticated;',
  'revoke all on function svc.svc_card_remind_release(uuid, date) from public, anon, authenticated;',
];
const GRANTS = [
  'grant execute on function svc.svc_card_remind_targets() to service_role;',
  'grant execute on function svc.svc_card_remind_reserve(uuid, date, jsonb) to service_role;',
  'grant execute on function svc.svc_card_remind_release(uuid, date) to service_role;',
];

// ---------- 07-card-remind.sql ----------
test('07：整段 begin; … commit;（各一次）；开头 3 秒拿不到锁就放弃；结尾 notify pgrst 再 commit', () => {
  const s = s07();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s';"), `开头不对：${s.slice(0, 60)}`);
  assert.ok(s.endsWith("notify pgrst, 'reload schema'; commit;"), `结尾不对：${s.slice(-60)}`);
  assert.equal(count(s, 'begin;'), 1);
  assert.equal(count(s, 'commit;'), 1);
  assert.equal(count(s, 'notify pgrst'), 1);
});

test('07：private.card_remind_sends 整句逐字照计划 Interfaces（唯一键含到期日、kind 三种、删号 cascade）；只建这一张表', () => {
  const s = s07();
  assert.equal(statementAt(s, 'create table if not exists private.card_remind_sends ('), TABLE);
  assert.deepEqual([...s.toLowerCase().matchAll(/\bcreate table (?:if not exists )?([\w.]+)/g)].map((m) => m[1]),
    ['private.card_remind_sends']);
});

test('07：索引 (user_id, sent_on)；开 RLS、不建 policy、表权限全收回（不给任何人 grant 表）', () => {
  const s = s07();
  inOrder(s, [
    'create table if not exists private.card_remind_sends (',
    'create index if not exists card_remind_sends_user_idx on private.card_remind_sends (user_id, sent_on);',
    'alter table private.card_remind_sends enable row level security;',
    'revoke all on private.card_remind_sends from public, anon, authenticated;',
  ]);
  assert.doesNotMatch(s, /\bcreate policy\b|disable row level security|\bgrant [^;]* on (table )?private\./i);
});

test('07：只建 3 个 svc 函数，表头逐字（definer、search_path 空；targets 是 sql stable；reserve／release 3 秒锁）', () => {
  const s = s07().toLowerCase();
  assert.deepEqual([...s.matchAll(/create (?:or replace )?function ([\w.]+)\(/g)].map((m) => m[1]),
    ['svc.svc_card_remind_targets', 'svc.svc_card_remind_reserve', 'svc.svc_card_remind_release']);
  assert.equal(fnT().head, `create or replace function ${SIG_T} language sql stable security definer set search_path = '' as `);
  assert.equal(fnR().head,
    `create or replace function ${SIG_R} language plpgsql security definer set search_path = '' set lock_timeout = '3s' as `);
  assert.equal(fnL().head,
    `create or replace function ${SIG_L} language plpgsql security definer set search_path = '' set lock_timeout = '3s' as `);
});

test('targets：函数体逐字——只有连了 Telegram 的人（inner join，没有该提醒的卡就不出现）、没删、有到期日；只读', () => {
  const { body } = fnT();
  assert.equal(body, TARGETS_BODY);
  assert.doesNotMatch(body, /\bleft join\b|\bouter join\b/i, '没有该提醒的卡的人不能出现（裁定 1）');
  assert.doesNotMatch(body, /\b(insert|update|delete|truncate|merge)\b/i, 'targets 只读');
});

test('targets：卡片刚好 8 栏（id、name、type、due_kind、due_month、due_day、paid_through、start_on），不给前 4／后 4 位、备注、金额', () => {
  const { body } = fnT();
  const obj = body.slice(at1(body, "jsonb_agg(jsonb_build_object('id', c.id,") + 'jsonb_agg('.length);
  const end = obj.indexOf(')');
  assert.ok(end > 0, '切不出卡片物件');
  const pairs = [...obj.slice(0, end).matchAll(/'(\w+)', c\.(\w+)/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(pairs.map((p) => p[0]), CARD_KEYS);
  for (const [k, col] of pairs) assert.equal(col, k, `卡片的 ${k} 要取 c.${k}`);
  assert.doesNotMatch(body, /first4|last4|\bnote\b|amount_minor|record_expense|category_id/);
  // 外层刚好 user_id、telegram_id、cards 三栏
  assert.ok(body.startsWith("select jsonb_build_object('user_id', l.user_id, 'telegram_id', l.telegram_id, 'cards', jsonb_agg("));
});

test('reserve：参数检查（raise）→ 自己的一把锁 → 只删这个人早于 60 天的列 → 这天已有任何列就回 [] → 逐项登记、回实际登记进去的', () => {
  const { body } = fnR();
  assert.ok(body.startsWith('declare v_out jsonb; begin '), `开头不对：${body.slice(0, 40)}`);
  assert.ok(body.endsWith('end;'), `结尾不对：${body.slice(-20)}`);
  inOrder(body, [P_CHECK, ITEM_CHECK, LOCK, CLEAN, ONE_A_DAY, INSERT]);
});

test('reserve：锁是自己的 card_remind: 那把（不用 private.bot_lock_user）；整份不呼叫 svc_auto_tg_blocked、不碰 bot／tg 的旧函数', () => {
  const s = s07();
  assert.equal(count(s, LOCK), 2, 'reserve 与 release 各拿一次同一把锁');
  assert.doesNotMatch(s, /bot_lock_user|hashtextextended|svc_auto_tg_blocked|svc\.svc_bot_|svc\.svc_tg_|svc\.svc_auto_/);
});

// 护栏测试（本来就绿）：只验这三个正则常数本身认什么、挡什么；07 里用的就是它们（ITEM_CHECK 逐字锁在上一条与下一条）
test('reserve：格式检查的三个正则（护栏）——期代号同卡片（每月 YYYY-MM、每年 YYYY，不收空字串）、到期日 YYYY-MM-DD、card_id 是 uuid', () => {
  const s06paid = "paid_through ~ '^([0-9]{4}(-(0[1-9]|1[0-2]))?)?$'";
  at1(s06(), s06paid);   // 06 的 paid_through 检查（多收一个空字串）
  const period = new RegExp(RE_PERIOD);
  for (const ok of ['2026-12', '2026-01', '2026', '2027']) {
    assert.ok(period.test(ok), ok);
    assert.ok(PERIOD_MONTH.test(ok) || PERIOD_YEAR.test(ok), `App 也认得 ${ok}`);
  }
  for (const bad of ['', '2026-13', '2026-00', '26-12', '2026-1', '2026-12-15', 'abcd']) assert.ok(!period.test(bad), bad);
  const date = new RegExp(RE_DATE);
  for (const ok of ['2026-12-15', '2026-02-28', '2026-02-30', '2027-01-01']) assert.ok(date.test(ok), ok);
  for (const bad of ['2026/12/15', '2026-12-32', '2026-13-01', '2026-12-5', '15-12-2026', '']) assert.ok(!date.test(bad), bad);
  const uuid = new RegExp(RE_UUID, 'i');   // !~* 不分大小写
  assert.ok(uuid.test('00000000-0000-4000-8000-0000000007a1'));
  assert.ok(uuid.test('ABCDEF00-0000-4000-8000-0000000007A1'));
  for (const bad of ['abc', '', '00000000-0000-4000-8000-0000000007a', '00000000000040008000000000000007a1']) assert.ok(!uuid.test(bad), bad);
});

test('reserve：先检查完所有项目才拿锁、才写（有一项不对整个报错，不默默略过）；到期日先看格式、对了才转日期（case）', () => {
  const { body } = fnR();
  const lockAt = at1(body, LOCK);
  assert.ok(body.indexOf(P_CHECK) < lockAt && body.indexOf(ITEM_CHECK) < lockAt);
  assert.equal(count(body, "raise exception '参数不合格';"), 2);
  assert.ok(ITEM_CHECK.includes("case when coalesce(t.x->>'due_on', '') ~ "));
  // insert 前那一句就是「这天已有任何列 → 回 []」（中间没夹别的句子）
  const a = body.indexOf(ONE_A_DAY) + ONE_A_DAY.length;
  assert.equal(body.slice(a, body.indexOf(INSERT)).trim(), '');
});

test('release：函数体逐字——参数检查、同一把锁、只删这个人这一天的列', () => {
  assert.equal(fnL().body, RELEASE_BODY);
});

test('07：时间只用 Edge Function 传进来的 p_day（不读时钟换日）；delete 一律限定这个人；没有动态 SQL', () => {
  const s = s07().toLowerCase();
  assert.equal(count(s, 'now()'), 1, 'now() 只在表的 at 栏预设值');
  assert.doesNotMatch(s, /current_date|current_timestamp|localtime|clock_timestamp|statement_timestamp|at time zone|timezone\(/);
  const deletes = s.match(/\bdelete from [^;]*;/g) ?? [];
  assert.deepEqual(deletes, [CLEAN, 'delete from private.card_remind_sends where user_id = p_user and sent_on = p_day;']);
  for (const { body } of [fnT(), fnR(), fnL()]) assert.doesNotMatch(body.toLowerCase(), /\bexecute\b/);
});

test('07：权限——3 个函数各 revoke public／anon／authenticated、grant service_role；整份只有这 3 句 grant', () => {
  const s = s07();
  inOrder(s, [...REVOKES, ...GRANTS]);
  assert.deepEqual(s.match(/\bgrant [^;]*;/g), GRANTS);
  for (const sig of ['svc.svc_card_remind_targets() returns', 'svc.svc_card_remind_reserve(p_user', 'svc.svc_card_remind_release(p_user']) {
    assert.ok(s.indexOf(sig) < s.indexOf(REVOKES[0]), `${sig} 要在权限之前建好`);
  }
});

test('07：只新增——不 drop、不改旧表旧函数、不碰 lww_guard 与 Realtime 发布、没有 update', () => {
  const s = s07().toLowerCase();
  assert.doesNotMatch(s, /\bdrop\b|\btruncate\b|\bmerge\b|lww_guard|publication|supabase_realtime/);
  assert.deepEqual(s.match(/\balter [^;]*;/g), ['alter table private.card_remind_sends enable row level security;']);
  assert.doesNotMatch(s, /\bupdate\b/);
  assert.doesNotMatch(s, /\bcreate (?:or replace )?(?:trigger|view|type|schema|sequence|policy|extension)\b/);
  assert.equal(count(s, 'insert into '), 1, '只在 reserve 登记');
});

// ---------- verify-card-remind.sql ----------
const KEYS = ['CR0', 'CR1', 'CR2', 'CR3', 'CR4', 'CR5', 'CR6', 'CR7', 'CR8', 'CR9', 'CR10', 'CR11', 'CR12'];
// verify 的一项：从这一项的「total := total + 1;」切到它自己的 exception（('k:' || sqlerrm)）
const item = (s, k) => {
  const end = at1(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`);
  const start = s.lastIndexOf('total := total + 1;', end);
  assert.ok(start >= 0 && end > start, `切不出 ${k}`);
  return s.slice(start, end);
};
const AS_A = "perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true); "
  + "perform set_config('role', 'authenticated', true);";
const AS_ANON = "perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); "
  + "perform set_config('role', 'anon', true);";
const BACK = "perform set_config('role', 'postgres', true);";
const DENIED = 'exception when insufficient_privilege then null;';
const BAD_ARG = "exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then";
const NO_DAY = 'exception when datetime_field_overflow then null;';

test('verify：故意用错误结束（全部撤回）、开头 do $$ declare、结尾印「VERIFY card-remind: 通过 / 总数 PASS」；不建不改任何东西', () => {
  const s = sv();
  assert.ok(s.startsWith('do $$ declare '), `开头不对：${s.slice(0, 40)}`);
  assert.ok(s.endsWith("raise exception 'VERIFY card-remind: % / % PASS。失败: %', pass, total, "
    + "case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end; end $$;"), `结尾不对：${s.slice(-120)}`);
  assert.equal(count(s, 'raise exception'), 1);
  const code = s.replace(/'[^']*'/g, "''");  // 字串内容不算
  assert.doesNotMatch(code, /\b(commit|rollback|create|alter|drop|grant|revoke|truncate|execute)\b/i);
});

test('verify：CR0–CR12 各有自己的 exception、依序出现（CR11 删号放在用到测试资料的项目最后；CR12 只查权限、不碰测试资料）', () => {
  const s = sv();
  inOrder(s, KEYS.map((k) => `fails := array_append(fails, ('${k}:' || sqlerrm))`));
  assert.equal(count(s, 'total := total + 1;'), KEYS.length);
});

test('verify：「预期会报错」只接特定错误码——参数不合格 raise_exception、没有这一天 datetime_field_overflow、没权限 insufficient_privilege；when others 只在各项外层记失败（裁定 6）', () => {
  const s = sv();
  assert.equal(count(s, 'when others then null'), 0);
  const names = [...s.matchAll(/\bexception when (\w+)/g)].map((m) => m[1]);
  const tally = Object.fromEntries([...new Set(names)].map((n) => [n, names.filter((x) => x === n).length]));
  assert.deepEqual(tally, { others: KEYS.length, raise_exception: 12, datetime_field_overflow: 1, insufficient_privilege: 8 });
  const outer = s.match(/when others then (?:perform set_config\('role', 'postgres', true\); )?fails := array_append\(fails, \('CR\d+:' \|\| sqlerrm\)\);/g) ?? [];
  assert.equal(outer.length, KEYS.length, 'when others 一律是「这一项记失败」');
});

test('verify：假号段——用户、卡片 …-0000000007xx（instance_id 全 0 除外）、Telegram 50000007xx、邮箱 @test.invalid；只建 5 个假用户、只删假用户 B', () => {
  const s = sv();
  at1(s, "a uuid := '00000000-0000-4000-8000-0000000007c1';");
  at1(s, "b uuid := '00000000-0000-4000-8000-0000000007c2';");
  const uuids = s.match(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/g) ?? [];
  assert.ok(uuids.length >= 12, `uuid 太少：${uuids.length}`);
  for (const u of uuids) {
    assert.match(u, /^'(00000000-0000-4000-8000-0000000007[0-9a-f]{2}|00000000-0000-0000-0000-000000000000)'$/, u);
  }
  const tg = s.match(/\b\d{10}\b/g) ?? [];
  assert.deepEqual(tg, ['5000000711', '5000000713']);
  const emails = s.match(/'[^']*@[^']*'/g) ?? [];
  assert.equal(emails.length, 5);
  for (const e of emails) assert.match(e, /^'[a-e]7c@test\.invalid'$/, e);
  assert.equal((s.match(/insert into auth\.users [^;]*;/g) ?? []).length, 1);
  assert.deepEqual(s.match(/delete from auth\.users[^;]*;/g), ['delete from auth.users where id = b;']);
  at1(s, "insert into private.telegram_links (telegram_id, user_id, kind) values (ta, a, 'email'), (tc, c, 'email');");
  // 改、删登记表一律只经过 svc 函数；verify 自己只 insert 旧列（CR9），不直接 update／delete
  assert.doesNotMatch(s, /\b(update|delete from) private\.card_remind_sends\b/);
});

test('verify CR0：表（RLS、没开放、唯一键、索引、kind 检查）与 3 个函数（definer、search_path、3 秒锁、targets stable、anon／authenticated 不能叫、service_role 能）', () => {
  seq(item(sv(), 'CR0'), [
    "x.oid = 'private.card_remind_sends'::regclass",
    "has_table_privilege('anon', 'private.card_remind_sends', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')",
    "has_table_privilege('authenticated', 'private.card_remind_sends', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')",
    "= array['user_id', 'card_id', 'period', 'kind', 'due_on']",
    "i.indexname = 'card_remind_sends_user_idx'", "strpos(i.indexdef, '(user_id, sent_on)') > 0",
    "strpos(pg_get_constraintdef(k.oid), 'over1') > 0",
    "to_regprocedure('svc.svc_card_remind_targets()')",
    "to_regprocedure('svc.svc_card_remind_reserve(uuid,date,jsonb)')",
    "to_regprocedure('svc.svc_card_remind_release(uuid,date)')",
    `'search_path=""' = any(coalesce(p.proconfig, '{}'))`, "'lock_timeout=3s' = any(coalesce(p.proconfig, '{}'))",
    "p.provolatile = 's'",
    "unnest(array['anon', 'authenticated']) r(rl)", "has_function_privilege(r.rl, f.sig, 'execute')",
    "not has_function_privilege('service_role', f.sig, 'execute')",
  ], 'CR0');
});

test('verify CR1：targets 只挑测试用户来看——A 出现一次（telegram_id 是数字、只有 3 张该提醒的卡、每张刚好 8 栏、start_on 是字串）；B（没连）、C（没该提醒的卡）不出现', () => {
  const i1 = item(sv(), 'CR1');
  seq(i1, [
    'from svc.svc_card_remind_targets() as t(x);',
    "where t.x->>'user_id' = a::text;",
    'if n <> 1 or n2 <> 0 then',
    "jsonb_typeof(j->'telegram_id') is distinct from 'number'",
    "is distinct from array['cards', 'telegram_id', 'user_id']",
    'is distinct from array[ka1::text, ka2::text, ka5::text]',
    "is distinct from array['due_day', 'due_kind', 'due_month', 'id', 'name', 'paid_through', 'start_on', 'type']",
    "jsonb_typeof(q->'start_on') = 'string' and q->>'start_on' = '2026-12-01'",
  ], 'CR1');
  assert.ok(i1.includes("count(*) filter (where t.x->>'user_id' in (b::text, c::text, d::text, e::text))"));
});

test('verify CR2–CR7：第一次回全部、同一天第二次回 []；部分已发过只回新的；改了到期日能再登记；别人同一天不受影响；release 后能再登记；空阵列回 [] 而且那天还算没发过', () => {
  const s = sv();
  seq(item(s, 'CR2'), ['j := svc.svc_card_remind_reserve(a, d1,', 'if j is distinct from jsonb_build_array(',
    'j2 := svc.svc_card_remind_reserve(a, d1,', "if n <> 2 or j2 is distinct from '[]'::jsonb or n2 <> 2 then"], 'CR2');
  seq(item(s, 'CR3'), ['j := svc.svc_card_remind_reserve(a, d2,', "'kind', 'today', 'due_on', '2026-12-15'",
    "'kind', 'over1', 'due_on', '2026-12-15'", 'if j is distinct from jsonb_build_array(jsonb_build_object(',
    "'kind', 'over1', 'due_on', '2026-12-15'))", 'n <> 1 or n2 <> 2'], 'CR3');
  seq(item(s, 'CR4'), ['j := svc.svc_card_remind_reserve(a, d3,', "'kind', 'today', 'due_on', '2026-12-17'",
    "s.card_id = ka1 and s.period = '2026-12' and s.kind = 'today'", 'jsonb_array_length(j) is distinct from 1 or n <> 2'], 'CR4');
  seq(item(s, 'CR5'), ['j := svc.svc_card_remind_reserve(b, d1,', 'if j is distinct from jsonb_build_array(', 'n <> 1 or n3 <> n2'], 'CR5');
  seq(item(s, 'CR6'), [
    'select count(*) into n4 from private.card_remind_sends s where s.user_id = a and s.sent_on = d1;',
    'perform svc.svc_card_remind_release(a, d1);',
    'select count(*) into n from private.card_remind_sends s where s.user_id = a and s.sent_on = d1;',
    'j := svc.svc_card_remind_reserve(a, d1,',
    'n4 <> 2 or n <> 0 or n2 <> 2 or n3 <> 1 or jsonb_array_length(j) is distinct from 2'], 'CR6');
  seq(item(s, 'CR7'), ["j := svc.svc_card_remind_reserve(c, d1, '[]'::jsonb);",
    'select count(*) into n from private.card_remind_sends s where s.user_id = c;',
    'j2 := svc.svc_card_remind_reserve(c, d1,',
    "j is distinct from '[]'::jsonb or n <> 0 or jsonb_array_length(j2) is distinct from 1"], 'CR7');
  // 「应该成功」的判断要防 null：jsonb_array_length 一律用 is distinct from（<> 碰到 null 会让整个条件变 null、误判通过）
  assert.doesNotMatch(s, /jsonb_array_length\([^)]*\) <>/);
});

test('verify CR8：参数不合格 13 种都要报错（12 种 raise「参数不合格」、2 月 30 号 datetime_field_overflow），有一项不对就整个不登记', () => {
  const i8 = item(sv(), 'CR8');
  assert.equal(count(i8, 'perform svc.svc_card_remind_reserve('), 13);
  assert.equal(count(i8, BAD_ARG), 12);
  assert.equal(count(i8, NO_DAY), 1);
  for (const must of ['(null, d1,', '(d, null,', '(d, d1, null)', "'{}'::jsonb", `'"x"'::jsonb`, "'[1]'::jsonb",
    "'kind', 'pre2'", "'period', '2026-13'", "'period', ''", "'due_on', '2026/12/15'", "'card_id', 'abc'", "'due_on', '2026-02-30'"]) {
    assert.ok(i8.includes(must), `CR8 少了 ${must}`);
  }
  // 混合（前一项对、后一项不对）也要整个报错
  seq(i8, ["jsonb_build_array(jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'today', 'due_on', '2026-12-15'),",
    "'kind', 'pre2'"], 'CR8 混合');
  seq(i8, ['select count(*) into n from private.card_remind_sends s where s.user_id = d;', "if v = '' and n = 0 then"], 'CR8');
});

test('verify CR9：只删这个人早于 60 天的列——E 的 d1−61 删掉、d1−60 留着、B 的 d1−61 留着', () => {
  seq(item(sv(), 'CR9'), [
    'insert into private.card_remind_sends (user_id, card_id, period, kind, due_on, sent_on)',
    '(e, ke1,', 'd1 - 61)', '(e, ke1,', 'd1 - 60)', '(b, kb1,', 'd1 - 61);',
    'j := svc.svc_card_remind_reserve(e, d1,',
    's.user_id = e and s.sent_on = d1 - 61;', 's.user_id = e and s.sent_on = d1 - 60;', 's.user_id = b and s.sent_on = d1 - 61;',
    'jsonb_array_length(j) is distinct from 1 or n <> 0 or n2 <> 1 or n3 <> 1',
  ], 'CR9');
});

test('verify CR10：未登录、一般登录的人叫 3 个函数、读登记表一律 insufficient_privilege（8 处），A 的列没被撤回', () => {
  const i10 = item(sv(), 'CR10');
  seq(i10, [AS_ANON,
    `perform svc.svc_card_remind_targets(); v := v || '未登录叫得到targets '; ${DENIED}`,
    `perform svc.svc_card_remind_reserve(a, d3, '[]'::jsonb); v := v || '未登录叫得到reserve '; ${DENIED}`,
    `perform svc.svc_card_remind_release(a, d1); v := v || '未登录叫得到release '; ${DENIED}`,
    `select count(*) into n from private.card_remind_sends; v := v || '未登录读得到登记表 '; ${DENIED}`,
    AS_A,
    `perform svc.svc_card_remind_targets(); v := v || '登录的人叫得到targets '; ${DENIED}`,
    `perform svc.svc_card_remind_reserve(a, d3, '[]'::jsonb); v := v || '登录的人叫得到reserve '; ${DENIED}`,
    `perform svc.svc_card_remind_release(a, d1); v := v || '登录的人叫得到release '; ${DENIED}`,
    `select count(*) into n from private.card_remind_sends; v := v || '登录的人读得到登记表 '; ${DENIED}`,
    BACK, 's.user_id = a and s.sent_on = d1;', "if v = '' and n = 2 then"], 'CR10');
  assert.equal(count(i10, DENIED), 8);
});

test('verify CR11：删掉假用户 B → B 的登记列跟着删，A 的不受影响', () => {
  seq(item(sv(), 'CR11'), ['select count(*) into n from private.card_remind_sends s where s.user_id = b;',
    'delete from auth.users where id = b;', 'select count(*) into n2 from private.card_remind_sends s where s.user_id = b;',
    'if n >= 2 and n2 = 0 and n3 >= 1 and n4 = n3 then'], 'CR11');
});

// 用户 2026-12-11：「App 的用户身份（anon、authenticated）读不到放密钥的那个表。」主控裁定这次只查 Vault、只看权限布尔值
test('verify CR12：App 的身份 anon、authenticated 读不到 vault.secrets、vault.decrypted_secrets（schema USAGE 与表 SELECT 都看、四个组合都要读不到；表不在就失败）；失败讯息只有身份名与表名', () => {
  const i12 = item(sv(), 'CR12');
  seq(i12, [
    "if to_regclass('vault.secrets') is null or to_regclass('vault.decrypted_secrets') is null then v := v || 'vault 表不在 '; else",
    "select v || coalesce(string_agg(r.rl || ' 读得到 ' || t.tb || ' ', '' order by r.rl, t.tb), '') into v",
    "from unnest(array['anon', 'authenticated']) r(rl), unnest(array['vault.secrets', 'vault.decrypted_secrets']) t(tb)",
    "where has_schema_privilege(r.rl, 'vault', 'USAGE') and has_table_privilege(r.rl, t.tb, 'SELECT'); end if;",
    "ok := v = '';",
    "if ok then pass := pass + 1; else fails := array_append(fails, ('CR12 Vault 权限不对:' || v)); end if;",
  ], 'CR12');
  // 这一项不切身份、不碰测试资料（只查权限布尔值）
  assert.doesNotMatch(i12, /set_config|private\.|svc\./);
});

test('verify：只查 Vault 的权限、绝不读 Vault 内容——去掉字串之后整份不出现 vault、decrypted_secret（只把名字当字串传给权限函数）', () => {
  const s = sv();
  assert.ok(s.includes("'vault.decrypted_secrets'"), '对照：CR12 有把表名当字串传进去');
  const code = s.replace(/'[^']*'/g, "''");
  assert.doesNotMatch(code, /\bvault\b|decrypted_secret/i);
});

// ---------- 08-card-remind-cron.sql ----------
const REMIND_URL = `${SUPABASE_URL}/functions/v1/card-remind`;
const SECRET = "(select decrypted_secret from vault.decrypted_secrets where name = 'card_remind_secret')";
const POST = squash(`select net.http_post(
    url := '${REMIND_URL}',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-card-remind-secret', ${SECRET}),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );`);
const JOB = (name, when) => squash(`select cron.schedule('${name}', '${when}', $$ ${POST} $$);`);

test('08：注释写清楚 UTC 01:00＝马来西亚 09:00（UTC+8，没有夏令时）、04:00＝12:00，跑之前要先有 pg_cron、pg_net 与 Vault 密钥', () => {
  const raw = read('supabase/sql/08-card-remind-cron.sql');
  for (const must of ['UTC 01:00＝马来西亚 09:00（UTC+8，没有夏令时）', 'UTC 04:00＝马来西亚 12:00',
    '跑之前要先有 pg_cron、pg_net 与 Vault 里的 card_remind_secret']) {
    assert.ok(raw.includes(must), `08 档头少了「${must}」`);
  }
  // 直接写 9 点＝UTC 09:00＝马来西亚下午 5 点（错）；12 点同理（注释里也不准出现）
  assert.doesNotMatch(raw, /'0 9 \* \* \*'|'0 12 \* \* \*'|'0 17 \* \* \*'|'0 20 \* \* \*'/);
});

test('08（审核 M2）：档头「跑之前要先有」那段写明 card-remind 要用 --no-verify-jwt 部署、密钥格式（只用英数、至少 32 字）、Edge secret 与 Vault 是同一个值要两边一起换', () => {
  const raw = read('supabase/sql/08-card-remind-cron.sql');
  const start = raw.indexOf('-- 跑之前要先有 ');
  assert.ok(start >= 0, '找不到「跑之前要先有」那段');
  const end = raw.indexOf('\n-- 时间：', start);
  assert.ok(end > start, '找不到下一段「时间：」');
  const part = raw.slice(start, end);
  for (const line of part.split('\n')) assert.ok(line.startsWith('--'), `这段每行都要是注释：${line.slice(0, 40)}`);
  for (const must of ['card-remind 要用 --no-verify-jwt 部署', '不然网关先回 401、每天静悄悄不发',
    '只用英数、至少 32 字（例如 64 个十六进制字）', '没有空白、换行、#、=、引号',
    'Edge secret CARD_REMIND_SECRET 与 Vault card_remind_secret 是同一个值', '换密钥要两边一起换']) {
    assert.ok(part.includes(must), `08「跑之前要先有」那段少了「${must}」`);
  }
});

test('08：begin; … commit; 包两个排程（逐字）：card-remind-0900 用 0 1 * * *、card-remind-1200 用 0 4 * * *', () => {
  const s = s08();
  assert.ok(s.startsWith('begin;'), `开头不对：${s.slice(0, 40)}`);
  assert.ok(s.endsWith('commit;'), `结尾不对：${s.slice(-40)}`);
  assert.equal(count(s, 'begin;'), 1);
  assert.equal(count(s, 'commit;'), 1);
  inOrder(s, [JOB('card-remind-0900', '0 1 * * *'), JOB('card-remind-1200', '0 4 * * *')]);
  assert.equal(count(s, 'cron.schedule('), 2);
  assert.equal(count(s, 'net.http_post('), 2);
});

test('08：http_post 自己给 Content-Type 与密钥 header（密钥从 Vault 读）、逾时 5000、网址就是前端公开的 Supabase 网址', () => {
  const s = s08();
  assert.equal(count(s, `'x-card-remind-secret', ${SECRET}`), 2);
  assert.equal(count(s, "'Content-Type', 'application/json'"), 2);
  assert.equal(count(s, 'timeout_milliseconds := 5000'), 2);
  assert.equal(count(s, `url := '${REMIND_URL}'`), 2);
  assert.ok(REMIND_URL.startsWith('https://xzsjdqtrdfbiotypooet.supabase.co/'));
});

test('08：只排程——先检查 pg_cron、pg_net、Vault 密钥都在；不开扩展、不建密钥、不取消排程；字串只有已知的那几个（密钥不写进档）', () => {
  const s = s08();
  inOrder(s, [
    "select 1 from pg_extension where extname = 'pg_cron'",
    "select 1 from pg_extension where extname = 'pg_net'",
    "select 1 from vault.decrypted_secrets where name = 'card_remind_secret'",
    "select cron.schedule('card-remind-0900',",
  ]);
  assert.doesNotMatch(s.toLowerCase(), /create extension|vault\.create_secret|vault\.update_secret|cron\.unschedule|\bdrop\b|\balter\b|\bgrant\b/);
  const allowed = new Set(['card-remind-0900', 'card-remind-1200', '0 1 * * *', '0 4 * * *', REMIND_URL, 'Content-Type',
    'application/json', 'x-card-remind-secret', 'card_remind_secret', '{}', 'pg_cron', 'pg_net', '']);
  const lits = (s.match(/'[^']*'/g) ?? []).map((x) => x.slice(1, -1));
  assert.ok(lits.length >= 20, `字串太少：${lits.length}`);
  for (const x of lits) {
    assert.ok(allowed.has(x) || /^[一-鿿]/.test(x), `08 里不认得的字串（密钥不能写进档）：${x.slice(0, 12)}…`);
  }
});
