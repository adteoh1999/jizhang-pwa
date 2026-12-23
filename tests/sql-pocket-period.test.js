// v4.9「多久重新算」：服务器 SQL 的形状测试：
//   12-pocket-period.sql（规则表、期名、改三个 svc 函数）、13-tg-chat.sql（测试通知查 Telegram）、verify-v49.sql（服务器上的检查）、11 多的一道挡。
// 分期算得对不对，真的跑在沙盒的 Postgres 里（不进 git）；这里锁住写法：一个交易、旧签名先删、权限、哪些东西没动。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../supabase/sql/${p}`, import.meta.url), 'utf8');
const count = (s, needle) => s.split(needle).length - 1;
const squash = (s) => s.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
const norm = (p) => {
  const s = read(p).replace(/--.*$/gm, '');
  s.split('\n').forEach((line, i) => assert.equal(count(line, "'") % 2, 0, `${p} 去注释后第 ${i + 1} 行单引号是奇数：${line.trim().slice(0, 80)}`));
  return squash(s);
};
const s11 = () => norm('11-pocket.sql');
const s12 = () => norm('12-pocket-period.sql');
const s13 = () => norm('13-tg-chat.sql');
const sv = () => norm('verify-v49.sql');
const at1 = (s, needle) => { assert.equal(count(s, needle), 1, `「${needle}」应该刚好出现 1 次`); return s.indexOf(needle); };
const inOrder = (s, needles) => {
  const at = needles.map((n) => at1(s, squash(n)));
  for (let i = 1; i < at.length; i += 1) assert.ok(at[i - 1] < at[i], `「${needles[i - 1]}」应该在「${needles[i]}」前面`);
};

// [名字, 参数, 回传, 语言, 唯读吗, revoke／grant 用的签名]
const FNS = {
  day: ['private.pocket_day', 'p_at timestamptz', 'date', 'sql', true, '(timestamptz)'],
  key: ['private.pocket_key', 'p_pocket uuid, p_day date', 'text', 'sql', true, '(uuid, date)'],
  set: ['private.pocket_rule_set', 'p_pocket uuid, p_mode text, p_starts date, p_ends date, p_limit bigint, p_was text, p_today date', 'text', 'plpgsql', false, '(uuid, text, date, date, bigint, text, date)'],
  json: ['private.pocket_json', 'p_pocket uuid, p_user uuid', 'jsonb', 'sql', true, '(uuid, uuid)'],
  rows: ['svc.svc_pocket_rows', 'p_user uuid, p_pocket uuid, p_n int, p_key text default null, p_after date default null', 'jsonb', 'plpgsql', true, '(uuid, uuid, int, text, date)'],
  create: ['svc.svc_pocket_create', 'p_user uuid, p_id uuid, p_name text, p_limit bigint, p_me text, p_mode text default null, p_starts date default null, p_ends date default null', 'uuid', 'plpgsql', false, '(uuid, uuid, text, bigint, text, text, date, date)'],
  edit: ['svc.svc_pocket_edit', 'p_user uuid, p_pocket uuid, p_name text, p_limit bigint, p_mode text default null, p_starts date default null, p_ends date default null, p_was text default null', 'jsonb', 'plpgsql', false, '(uuid, uuid, text, bigint, text, date, date, text)'],
};
const SVC = Object.values(FNS).filter(([n]) => n.startsWith('svc.'));
const OLD = ['svc.svc_pocket_rows(uuid, uuid, int)', 'svc.svc_pocket_create(uuid, uuid, text, bigint, text)', 'svc.svc_pocket_edit(uuid, uuid, text, bigint)'];
const cut = (s, head) => {
  const at = at1(s, head);
  const open = s.indexOf('$$', at);
  const close = s.indexOf('$$;', open + 2);
  assert.ok(open > at && close > open, `切不出 ${head} 的函数体`);
  return { head: s.slice(at, open), body: s.slice(open + 2, close).trim() };
};
const fn = (k) => cut(s12(), `create or replace function ${FNS[k][0]}(`);
const fn11 = (k) => cut(s11(), `create or replace function ${FNS[k][0]}(`);

// ---------- 12 ----------
test('12：整段一个交易；3 秒拿不到锁就放弃；最后自己查过才 notify、commit', () => {
  const s = s12();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s';"), s.slice(0, 60));
  assert.ok(s.endsWith("$$; notify pgrst, 'reload schema'; commit;"), s.slice(-60));
  for (const one of ['begin;', 'commit;', 'notify pgrst', 'do $$']) assert.equal(count(s, one), 1, one);
  const chk = s.slice(at1(s, 'do $$'));
  assert.ok(at1(s, 'do $$') > s.lastIndexOf('grant execute'), '权限都给完才查');
  for (const f of Object.values(FNS)) assert.ok(chk.includes(`'${f[0]}${f[5].replace(/, /g, ',')}'`), `自己查：${f[0]}`);
  assert.ok(chk.includes('group by p.proname having count(*) > 1'), '同名两个 → PostgREST 分不出叫哪一个');
  for (const r of ["'anon', 'authenticated'", "'service_role'", "'private.pocket_rules'"]) assert.ok(chk.includes(r), r);
  assert.equal(count(chk, 'raise exception'), 3, '同名、少函数、权限不对，各丢一次错');
});

test('12：只多一张表——没有列就是「不重新算」；自定义一定有开始和结束；删 Pocket 跟着删；开 RLS、权限收回', () => {
  const s = s12();
  const at = at1(s, 'create table if not exists private.pocket_rules (');
  assert.equal(s.slice(at, s.indexOf(';', at)), squash(`create table if not exists private.pocket_rules (
    pocket_id uuid not null references private.pockets (id) on delete cascade,
    from_on date not null default '-infinity',
    mode text not null check (mode in ('month', 'custom')),
    starts_on date,
    ends_on date,
    limit_minor bigint not null check (limit_minor between 1 and 9999999999),
    primary key (pocket_id, from_on),
    constraint pocket_rules_dates check (case when mode = 'custom'
      then starts_on is not null and ends_on is not null and starts_on >= '2000-01-01' and starts_on <= ends_on and ends_on <= '2099-12-31' and from_on <= starts_on
      else starts_on is null and ends_on is null end)
  )`));
  assert.equal(count(s, 'create table'), 1);
  assert.deepEqual(s.match(/\balter [^;]*;/g), ['alter table private.pocket_rules enable row level security;'], '旧的表都不改');
});

test('12：旧的三个签名先删、再建新的（不然同名两个）；只建这 7 个函数，表头逐字', () => {
  const s = s12();
  assert.deepEqual(s.match(/\bdrop [^;]*;/g), OLD.map((f) => `drop function if exists ${f};`));
  assert.deepEqual([...s.matchAll(/create (?:or replace )?function ([\w.]+)\(/g)].map((m) => m[1]), Object.values(FNS).map((f) => f[0]));
  for (const o of OLD) assert.ok(at1(s, `drop function if exists ${o};`) < at1(s, `create or replace function ${o.slice(0, o.indexOf('('))}(`), o);
  for (const [k, [name, args, ret, lang, ro]] of Object.entries(FNS)) {
    assert.equal(fn(k).head, `create or replace function ${name}(${args}) returns ${ret} language ${lang} ${ro ? 'stable ' : ''}security definer set search_path = ''${ro ? '' : " set lock_timeout = '3s'"} as `, k);
    if (ro) assert.doesNotMatch(fn(k).body, /\b(insert|update|delete|perform)\b/, `${k} 唯读`);
  }
});

test('12：权限——表和每个函数都先收回；只有 3 个 svc 函数给 service_role', () => {
  const s = s12();
  assert.deepEqual(s.match(/\brevoke [^;]*;/g), [
    'revoke all on private.pocket_rules from public, anon, authenticated;',
    ...Object.values(FNS).map((f) => `revoke all on function ${f[0]}${f[5]} from public, anon, authenticated;`),
  ]);
  assert.deepEqual(s.match(/\bgrant [^;]*;/g), SVC.map((f) => `grant execute on function ${f[0]}${f[5]} to service_role;`));
});

test('12：账目表一个字都不动——只有 create 查「编号用过没有」「有没有人记过」读它；没有 policy、触发器、动态 SQL；写入只碰 3 张 Pocket 的表', () => {
  const s = s12();
  assert.equal(count(s, 'public.'), 2);
  assert.equal(count(fn('create').body, 'exists (select 1 from public.transactions t where t.pocket_id = p_id)'), 2);
  assert.doesNotMatch(s.replace(/'[^']*'/g, "''"), /\bpolicy\b|\btrigger\b|publication|\btruncate\b|\bexecute (?!on function)|\bcreate (?!table|or replace function)/i);
  assert.deepEqual([...new Set([...s.matchAll(/\b(?:insert into|delete from|update) ([\w.]+)/g)].map((m) => m[1]).filter((w) => w !== 'set'))].sort(),
    ['private.pocket_members', 'private.pocket_rules', 'private.pockets']);
});

test('12：「今天」照马来西亚；期名用 to_char，不受日期显示设定影响', () => {
  assert.equal(fn('day').body, "select (p_at at time zone 'Asia/Kuala_Lumpur')::date;");
  assert.equal(count(s12(), 'private.pocket_day(now())'), 3, 'edit 一次、create 两次');
  assert.equal(count(fn('set').body, 'now()'), 0, '规则函数里不准自己拿时间');
  assert.doesNotMatch(s12(), /current_date|clock_timestamp/);
  assert.equal(count(s12(), '::text'), 1, '日期不准直接变成字：只有 create 的锁用到 p_user::text');
});

test('12：rows、pocket_json 除了多出来的，跟 11 一字不差（v4.8 看到的一样）', () => {
  const mine = 'where s.user_id <> p_user)';
  assert.equal(count(fn11('rows').body, mine), 1);
  assert.equal(fn('rows').body, fn11('rows').body.replace(mine, 'where s.user_id <> p_user and (p_key is null or private.pocket_key(p_pocket, s.occurred_on) = p_key or s.occurred_on > p_after))'));
  const keys = (b) => [...b.matchAll(/'(\w+)', (?!expires|code)/g)].map((m) => m[1]);
  const got = keys(fn('json').body); const old = keys(fn11('json').body);
  assert.deepEqual(got.filter((k) => !['by', 'rules', 'from', 'mode', 'starts', 'ends'].includes(k)), [...old.slice(0, old.indexOf('invite')), 'limit_minor', ...old.slice(old.indexOf('invite'))]);
  const b = fn('json').body;
  for (const same of [
    "'id', k.id, 'name', k.name, 'limit_minor', k.limit_minor, 'owner', k.owner = p_user,",
    "'no', m.no, 'slot', m.slot, 'name', m.name, 'me', m.user_id = p_user, 'owner', m.user_id = k.owner, 'left', m.left_at is not null, 'spent', case when m.user_id <> p_user then coalesce(x.spent, 0) end",
    "'invite', case when k.owner = p_user and k.invite_expires > now() then",
  ]) assert.ok(b.includes(same) && fn11('json').body.includes(same), same);
  assert.ok(b.includes("'by', case when m.user_id <> p_user then coalesce(x.by, '{}'::jsonb) end"), '自己是 null、没花的是 {}');
  assert.ok(b.includes("'from', case when r.from_on > '-infinity' then r.from_on end"), '最早那列给 null，不给 -infinity');
});

test('12：edit——先锁住、确认是建的人 → 设规则 → 不行就直接回（名字、额度都不改）→ 才改名字和额度', () => {
  inOrder(fn('edit').body, [
    "if p_mode is not null and p_was is null then raise exception '参数不合格'; end if;",
    "perform 1 from private.pockets k where k.id = p_pocket and k.owner = p_user for update; if not found then return 'false'::jsonb; end if;",
    'v := private.pocket_rule_set(p_pocket, p_mode, p_starts, p_ends, p_limit, p_was, private.pocket_day(now()));',
    "if v <> 'ok' then return to_jsonb(v); end if;",
    'update private.pockets k set name = p_name, limit_minor = p_limit where k.id = p_pocket;',
    "return 'true'::jsonb;",
  ]);
});

test('12：create——除了设规则，跟 11 一样；同一个编号再送一次：已经有人记账、或规则不收，就整个不改', () => {
  inOrder(fn('create').body, [
    "perform pg_advisory_xact_lock(hashtext('pocket:' || p_user::text));",
    'perform 1 from private.pockets k where k.id = p_id and k.owner = p_user for update;',
    'if p_mode is not null and exists (select 1 from public.transactions t where t.pocket_id = p_id) then return p_id; end if;',
    "if private.pocket_rule_set(p_id, p_mode, p_starts, p_ends, p_limit, null, private.pocket_day(now())) = 'ok' then",
    'update private.pockets k set name = p_name, limit_minor = p_limit where k.id = p_id;',
    'update private.pocket_members m set name = p_me where m.pocket_id = p_id and m.user_id = p_user;',
    'if (select count(*) from private.pockets k where k.owner = p_user) >= 20 then return null; end if;',
    "if exists (select 1 from public.transactions t where t.pocket_id = p_id) then raise exception '编号用过了'; end if;",
    'insert into private.pockets (id, owner, name, limit_minor) values (p_id, p_user, p_name, p_limit);',
    'insert into private.pocket_members (pocket_id, user_id, no, slot, name) values (p_id, p_user, 1, 0, p_me);',
    "if private.pocket_rule_set(p_id, p_mode, p_starts, p_ends, p_limit, null, private.pocket_day(now())) <> 'ok' then raise exception '参数不合格'; end if;",
  ]);
});

test('12：规则改了会提醒——分期算得对不对只有沙盒（不进 git）跑得出来', () => {
  assert.equal(createHash('sha256').update(s12()).digest('hex').slice(0, 16), 'c26475d79d578c17',
    '12 改过了：先重跑沙盒 tp_period.mjs（rpc、fn）、tp_period_mut.mjs、tp_mix.mjs 都过，再更新这个指纹。已经上线的话不要改 12，另写一个新档');
});

test('12：一个 Pocket 最多 400 段，超过就丢错（整笔撤回）', () => {
  assert.ok(fn('set').body.includes("> 400 then raise exception '分期太多'; end if;"));
});

// ---------- 11 多的一道挡 ----------
test('11：装过 12 就不准再单独跑（会把旧签名建回来，同名两个）——在动任何东西以前丢错', () => {
  const s = s11();
  assert.ok(s.startsWith(squash(`begin; set local lock_timeout = '3s'; do $$ begin
    if to_regclass('private.pocket_rules') is not null then raise exception '12 已经跑过了，不能再单独跑 11'; end if;
    end $$;`)), s.slice(0, 260));
});

// ---------- 13 ----------
test('13：查自己连的 Telegram 编号，没连是 null；只有 service_role 叫得到；整份逐字', () => {
  assert.equal(s13(), squash(`begin; set local lock_timeout = '3s';
    create or replace function svc.svc_tg_chat(p_user uuid) returns bigint
    language sql stable security definer set search_path = '' as $$
      select l.telegram_id from private.telegram_links l where l.user_id = p_user;
    $$;
    revoke all on function svc.svc_tg_chat(uuid) from public, anon, authenticated;
    grant execute on function svc.svc_tg_chat(uuid) to service_role;
    do $$ begin
      if (select count(*) from pg_proc p where p.pronamespace = 'svc'::regnamespace and p.proname = 'svc_tg_chat') <> 1
        or has_function_privilege('anon', 'svc.svc_tg_chat(uuid)', 'execute') or has_function_privilege('authenticated', 'svc.svc_tg_chat(uuid)', 'execute')
        or not has_function_privilege('service_role', 'svc.svc_tg_chat(uuid)', 'execute') then
        raise exception '同名两个、或权限不对，整份撤回';
      end if;
    end $$;
    notify pgrst, 'reload schema'; commit;`));
  assert.match(norm('02-private.sql'), /telegram_id bigint primary key, user_id uuid not null unique/, '一个人最多一列，才不会回两列');
});

// ---------- verify-v49.sql ----------
const KEYS = Array.from({ length: 9 }, (_, i) => `PP${i}`);
test('verify-v49：一个 do 区块、一定用错误结束（全部撤回）；不改结构；每一项自己记失败', () => {
  const s = sv();
  assert.ok(s.startsWith('do $$ declare '), s.slice(0, 40));
  assert.ok(s.endsWith("raise exception 'VERIFY v49: % / % PASS。失败: %', pass, total, case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end; end $$;"), s.slice(-160));
  assert.doesNotMatch(s.replace(/'[^']*'/g, "''"), /\b(commit|rollback|create|alter|drop|grant|revoke|truncate|execute)\b/i);
  inOrder(s, KEYS.map((k) => `fails := array_append(fails, ('${k}:' || sqlerrm))`));
  for (const one of ['total := total + 1;', 'pass := pass + 1;', 'exception when others then fails']) assert.equal(count(s, one), KEYS.length, one);
  assert.equal(count(s, 'when others then'), KEYS.length, '其他地方只接特定的错误');
});

test('verify-v49：测试资料都是假号段；只动测试用的；真的叫过每个改过的函数，旧的叫法也叫', () => {
  const s = sv();
  for (const u of s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []) assert.match(u, /^00000000-0000-(4000-8000-000000000c[0-9a-f]{2}|0000-0000-000000000000)$/, u);
  for (const e of s.match(/'[^']*@[^']*'/g) ?? []) assert.match(e, /@test\.invalid'$/, e);
  assert.doesNotMatch(s, /\bdelete from\b/);
  for (const old of ['svc.svc_pocket_create(p_user => a, p_id => ', 'svc.svc_pocket_edit(p_user => a, p_pocket => p1, p_name => ', 'svc.svc_pocket_rows(p_user => b, p_pocket => p1, p_n => 30)']) assert.ok(s.includes(old), `v4.8 的叫法：${old}`);
  for (const f of ['private.pocket_key(', 'private.pocket_rule_set(', 'svc.svc_tg_chat(']) assert.ok(count(s, f) >= 2, f);
  assert.ok(s.includes("group by r.proname having count(*) > 1"), '没有同名的两个');
});
