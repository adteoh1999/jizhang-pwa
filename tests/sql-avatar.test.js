// 头像：服务器 SQL 的形状测试（17-avatar.sql、verify-avatar.sql）。
// 真的跑得对不对在沙盒的 Postgres 里验（不进 git）；这里锁住写法：一个交易、只多一张表、pocket_json 只多 av、权限、照片不会进错误讯息。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../supabase/sql/${p}`, import.meta.url), 'utf8');
const count = (s, needle) => s.split(needle).length - 1;
const squash = (s) => s.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
const norm = (p) => squash(read(p).replace(/--.*$/gm, ''));
const s17 = () => norm('17-avatar.sql');
const sv = () => norm('verify-avatar.sql');
const at1 = (s, needle) => { assert.equal(count(s, needle), 1, `「${needle}」应该刚好出现 1 次`); return s.indexOf(needle); };
const inOrder = (s, needles) => {
  const at = needles.map((n) => at1(s, n));
  for (let i = 1; i < at.length; i += 1) assert.ok(at[i - 1] < at[i], `「${needles[i - 1]}」应该在「${needles[i]}」前面`);
};
/** 整个函数（表头＋内容）。 */
const fn = (s, name) => {
  const at = at1(s, `create or replace function ${name}(`);
  const end = s.indexOf('$$;', s.indexOf('$$', at) + 2);
  assert.ok(end > at, `切不出 ${name}`);
  return s.slice(at, end + 3);
};
const GET = 'svc.svc_avatar_get(uuid, uuid, int)';
const SET = 'svc.svc_avatar_set(uuid, text)';
const JSON_FN = 'private.pocket_json(uuid, uuid)';
const AV = "'av', case when m.left_at is null then (select a.v from private.avatars a where a.user_id = m.user_id) end, ";

test('17：整段一个交易；3 秒拿不到锁就放弃；没跑过 15 就先丢错；最后自己查过才 notify、commit', () => {
  const s = s17();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s'; do $$ begin if not exists (select 1 from pg_attribute a where a.attrelid = to_regclass('private.pockets') and a.attname = 'color' and not a.attisdropped) then raise exception '15 "), s.slice(0, 260));
  assert.ok(s.endsWith("$$; notify pgrst, 'reload schema'; commit;"), s.slice(-60));
  for (const one of ['begin;', 'commit;', 'notify pgrst']) assert.equal(count(s, one), 1, one);
  const chk = s.slice(s.lastIndexOf('do $$'));
  assert.ok(s.lastIndexOf('do $$') > s.lastIndexOf('grant execute'), '权限都给完才查');
  for (const f of [JSON_FN, GET, SET]) assert.ok(chk.includes(`'${f.replace(/, /g, ',')}'`), `自己查：${f}`);
  for (const what of ["'anon', 'authenticated'", "'service_role'", 'relrowsecurity', "confdeltype = 'c'", 'has_table_privilege']) assert.ok(chk.includes(what), what);
  assert.equal(count(chk, 'raise exception'), 3, '函数、函数的权限、表，各丢一次错');
});

test('17：只多一张私有表——删账号跟着删、照片和版本一起有或一起没有、最长 60 KB；开 RLS、谁都没权限；旧的表不动', () => {
  const s = s17();
  assert.deepEqual(s.match(/\bcreate table [^;]*;/g), ['create table if not exists private.avatars (user_id uuid primary key references auth.users (id) on delete cascade, v uuid, jpeg text, day date, times int not null default 0, constraint avatars_pair check ((v is null) = (jpeg is null)), constraint avatars_size check (char_length(jpeg) <= 81920));']);
  assert.deepEqual(s.match(/\balter [^;]*;/g), ['alter table private.avatars enable row level security;']);
  const quiet = s.replace(/'[^']*'/g, "''");
  assert.doesNotMatch(quiet, /\bpolicy\b|\btrigger\b|publication|\btruncate\b|\bdrop\b|\bexecute (?!on function)|\bcreate (?!or replace function|table)|\bdelete from\b/i);
  assert.deepEqual([...new Set([...s.matchAll(/\b(?:insert into|update) ([\w.]+)/g)].map((m) => m[1]).filter((w) => w !== 'set'))].filter((w) => w.includes('.')), ['private.avatars']);
});

test('17：只建 3 个函数；权限先收回、只有 2 个 svc 函数给 service_role', () => {
  const s = s17();
  assert.deepEqual([...s.matchAll(/create or replace function ([\w.]+)\(/g)].map((m) => m[1]), ['private.pocket_json', 'svc.svc_avatar_get', 'svc.svc_avatar_set']);
  assert.deepEqual(s.match(/\brevoke [^;]*;/g), ['revoke all on private.avatars from public, anon, authenticated;', ...[JSON_FN, GET, SET].map((f) => `revoke all on function ${f} from public, anon, authenticated;`)]);
  assert.deepEqual(s.match(/\bgrant [^;]*;/g), [GET, SET].map((f) => `grant execute on function ${f} to service_role;`));
  for (const n of ['svc.svc_avatar_get', 'svc.svc_avatar_set']) assert.match(fn(s, n), /security definer set search_path = ''/, n);
  assert.match(fn(s, 'svc.svc_avatar_set'), /set lock_timeout = '3s'/);
});

test('17：pocket_json 只多 av（退出的人一定空的），其他跟 15 一字不差', () => {
  const b = fn(s17(), 'private.pocket_json');
  at1(b, AV);
  assert.equal(b.replace(AV, ''), fn(norm('15-pocket-color.sql'), 'private.pocket_json'));
});

test('17：拿照片——问的人和被看的人现在都要在里面；都不带＝自己的；没有就回同一句', () => {
  const f = fn(s17(), 'svc.svc_avatar_get');
  assert.ok(f.includes('p_user uuid, p_pocket uuid default null, p_no int default null) returns jsonb'));
  assert.equal(count(f, 'left_at is null'), 2, '两个人各查一次');
  assert.ok(f.includes('when p_pocket is null and p_no is null then p_user'));
  assert.ok(f.includes("jsonb_build_object('v', null)"));
});

test('17：存照片——不合格的在碰表以前就回（不让资料库报错把照片写进日志）；先放一列、锁住，再数次数；拿掉不算次数', () => {
  const f = fn(s17(), 'svc.svc_avatar_set');
  inOrder(f, ['if p_jpeg is null then', "jsonb_build_object('r', 'bad')", 'on conflict do nothing', 'for update', "jsonb_build_object('r', 'limited')", 'gen_random_uuid()']);
  assert.ok(f.includes('insert into private.avatars (user_id) values (p_user) on conflict do nothing;'), '第一次只放编号，不带照片');
  assert.ok(f.includes('>= 20 then'));
  assert.ok(f.includes('char_length(p_jpeg) > 81920'));
  assert.ok(f.includes('private.pocket_day(now())'), '照马来西亚的日子');
  assert.doesNotMatch(f, /raise /, '绝不自己丢错');
  const drop = f.slice(f.indexOf('if p_jpeg is null then'), f.indexOf('end if;'));
  assert.ok(drop.includes('set v = null, jpeg = null where'), '次数、日子留着，才不能拿掉再放绕过 20 次');
});

test('15：跑过 17 以后不能再单独跑（会把 av 盖掉）', () => {
  const s = norm('15-pocket-color.sql');
  const at = at1(s, "if to_regclass('private.avatars') is not null then raise exception '17 ");
  assert.ok(at < s.indexOf('alter table'), '动东西以前就挡');
});

// ---------- verify-avatar.sql ----------
const KEYS = Array.from({ length: 9 }, (_, i) => `AV${i}`);
test('verify-avatar：一个 do 区块、一定用错误结束（全部撤回）；不改结构；每一项自己记失败', () => {
  const s = sv();
  assert.ok(s.startsWith('do $$ declare '), s.slice(0, 40));
  assert.ok(s.endsWith("raise exception 'VERIFY avatar: % / % PASS。失败: %', pass, total, case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end; end $$;"), s.slice(-170));
  assert.doesNotMatch(s.replace(/'[^']*'/g, "''"), /\b(commit|rollback|create|alter|drop|grant|revoke|truncate|execute)\b/i);
  inOrder(s, KEYS.map((k) => `fails := array_append(fails, ('${k}:' || sqlerrm))`));
  for (const one of ['total := total + 1;', 'pass := pass + 1;', 'exception when others then fails']) assert.equal(count(s, one), KEYS.length, one);
  assert.equal(count(s, 'when others then'), KEYS.length, '其他地方只接特定的错误');
});

test('verify-avatar：测试资料都是假号段；失败讯息不会带出照片', () => {
  const s = sv();
  for (const u of s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []) assert.match(u, /^00000000-0000-(4000-8000-000000000e[0-9a-f]{2}|0000-0000-000000000000)$/, u);
  for (const e of s.match(/'[^']*@[^']*'/g) ?? []) assert.match(e, /@test\.invalid'$/, e);
  assert.doesNotMatch(s, /'jpeg'[^|;]*::text \|\|/, '讯息里不印照片');
  for (const f of [GET, SET, JSON_FN]) assert.ok(s.includes(`'${f.replace(/, /g, ',')}'`), f);
  assert.ok(s.includes("foreach rl in array array['anon', 'authenticated'] loop"));
});

test('verify-pocket：逐字比成员以前先拿掉 av，跑过 17、撤回以后都能用', () => {
  const s = norm('verify-pocket.sql');
  assert.ok(s.includes("(select jsonb_agg(m - 'av') from jsonb_array_elements(j #> '{pocket,members}') m) is distinct from jsonb_build_array("));
});
