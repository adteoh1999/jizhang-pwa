// Pocket 分摊：服务器 SQL 的形状测试（20-pocket-split.sql、verify-pocket-split.sql）。
// 真的跑得对不对在沙盒的 Postgres 里验（不进 git）；这里锁住写法：一个交易、只多两张表、pocket_json 只多两栏、每个动作先锁、权限。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../supabase/sql/${p}`, import.meta.url), 'utf8');
const count = (s, needle) => s.split(needle).length - 1;
const squash = (s) => s.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
const norm = (p) => squash(read(p).replace(/--.*$/gm, ''));
const s20 = norm('20-pocket-split.sql');
const sv = norm('verify-pocket-split.sql');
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
const SVC = ['svc.svc_pocket_split(uuid, uuid, text, text, jsonb, jsonb)', 'svc.svc_pocket_give(uuid, uuid, jsonb)', 'svc.svc_pocket_ungive(uuid, uuid, uuid[])'];
const INNER = ['private.pocket_now(uuid)', 'private.pocket_span(uuid, text)', 'private.pocket_row(uuid, date)', 'private.pocket_who(uuid, text, jsonb)', 'private.pocket_fit(uuid)', 'private.pocket_member_fit()', 'private.pocket_rule_moved()', 'private.pocket_json(uuid, uuid)'];
const TABLES = ['private.pocket_splits', 'private.pocket_given'];
const quiet = s20.replace(/'[^']*'/g, "''");

test('20：整段一个交易；3 秒拿不到锁就放弃；没跑过 17 就先丢错；最后自己查过才 notify、commit', () => {
  assert.ok(s20.startsWith("begin; set local lock_timeout = '3s'; do $$ begin if to_regclass('private.avatars') is null then raise exception '17 "), s20.slice(0, 160));
  assert.ok(s20.endsWith("$$; notify pgrst, 'reload schema'; commit;"), s20.slice(-60));
  for (const one of ['begin;', 'commit;', 'notify pgrst']) assert.equal(count(s20, one), 1, one);
  const chk = s20.slice(s20.lastIndexOf('do $$'));
  assert.ok(s20.lastIndexOf('do $$') > s20.lastIndexOf('grant execute'), '权限都给完才查');
  for (const f of [...SVC, ...INNER]) assert.ok(chk.includes(`'${f.replace(/, /g, ',')}'`), `自己查：${f}`);
  assert.equal(count(chk, 'raise exception'), 4, '函数、权限、表、触发器，各丢一次错');
});

test('20：只多两张私有表（开 RLS、谁都没权限、跟着 Pocket 和成员一起删）；旧的表不加栏位、不改、不删', () => {
  assert.deepEqual([...s20.matchAll(/\bcreate table if not exists ([\w.]+)/g)].map((m) => m[1]), TABLES);
  assert.deepEqual(s20.match(/\balter [^;]*;/g), TABLES.map((t) => `alter table ${t} enable row level security;`));
  assert.equal(count(s20, 'on delete cascade'), 3, '分法跟 Pocket、给过的跟两边的成员');
  assert.doesNotMatch(quiet, /\bpolicy\b|publication|\btruncate\b|\bexecute (?!on function|function private\.pocket_(member_fit|rule_moved)\(\))|public\.transactions|transactions/i);
  assert.deepEqual(quiet.match(/\bdrop [^;]*;/g), ['drop trigger if exists pocket_members_fit on private.pocket_members;', 'drop trigger if exists pocket_rules_moved on private.pocket_rules;']);
  const wrote = [...quiet.matchAll(/\b(?:insert into|delete from|update) (private\.\w+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(wrote)].sort(), [...TABLES].sort(), '只写自己的两张表');
});

test('20：建的函数就这些；权限先收回，只有 3 个 svc 函数给 service_role；都是 definer、不看 search_path', () => {
  const name = (f) => f.split('(')[0];
  assert.deepEqual([...s20.matchAll(/create or replace function ([\w.]+)\(/g)].map((m) => m[1]).sort(), [...SVC, ...INNER].map(name).sort());
  assert.deepEqual(s20.match(/\brevoke [^;]*;/g), [...TABLES.map((t) => `revoke all on ${t} from public, anon, authenticated;`), ...[...INNER, ...SVC].map((f) => `revoke all on function ${f} from public, anon, authenticated;`)]);
  assert.deepEqual(s20.match(/\bgrant [^;]*;/g), SVC.map((f) => `grant execute on function ${f} to service_role;`));
  for (const f of [...SVC, ...INNER]) assert.match(fn(s20, name(f)), /security definer set search_path = ''/, f);
});

test('20：pocket_json 只多 splits、given，其他跟 17 一字不差', () => {
  const b = fn(s20, 'private.pocket_json');
  const from = at1(b, "'splits', ("); const to = at1(b, "'invite', case");
  assert.ok(b.slice(from, to).includes("'given', ("));
  assert.equal(b.slice(0, from) + b.slice(to), fn(norm('17-avatar.sql'), 'private.pocket_json'));
});

test('20：三个动作都先锁住 Pocket 那一列，才看是不是成员、对不对得上，最后才写', () => {
  for (const f of SVC) assert.match(fn(s20, f.split('(')[0]), /set lock_timeout = '3s' as \$\$ declare [^$]*? begin perform 1 from private\.pockets k where k\.id = p_pocket( and k\.owner = p_user)? for update;/, f);
  inOrder(fn(s20, 'svc.svc_pocket_split'), ['k.owner = p_user for update;', "return 'false'::jsonb", "return 'true'::jsonb; end if;", 'r is distinct from nullif(p_was', "raise exception '比例不对'", 'delete from private.pocket_splits', 'insert into private.pocket_splits', '> 400 then', 'perform private.pocket_fit(p_pocket);']);
  inOrder(fn(s20, 'svc.svc_pocket_give'), ['for update;', 'm.left_at is null;', "return 'false'::jsonb", "return 'true'::jsonb; end if;", "return '\"changed\"'::jsonb", '> 2000 then', 'insert into private.pocket_given']);
  inOrder(fn(s20, 'svc.svc_pocket_ungive'), ['for update;', 'm.left_at is null;', "return 'false'::jsonb", "return '\"changed\"'::jsonb", 'delete from private.pocket_given']);
});

test('20：跟着成员变的触发器——加入、退出才跟，删成员时不动（会撞外键、整个删不掉）；里面不丢错；改日期的等交易做完才看', () => {
  assert.ok(s20.includes('create trigger pocket_members_fit after insert or update of left_at on private.pocket_members for each row execute function private.pocket_member_fit();'));
  assert.ok(s20.includes("create constraint trigger pocket_rules_moved after delete on private.pocket_rules deferrable initially deferred for each row when (old.mode = 'custom') execute function private.pocket_rule_moved();"));
  for (const f of ['private.pocket_fit', 'private.pocket_member_fit', 'private.pocket_rule_moved']) assert.doesNotMatch(fn(s20, f), /raise /, f);
  assert.match(fn(s20, 'private.pocket_fit'), /begin if not exists \(select 1 from private\.pocket_splits x where x\.pocket_id = p_pocket\) then return; end if;/, '没设过分摊的第一行就回去');
});

test('20：自定义改了日期、搬完以后，再把现在这一期的名单对上现任成员（又变回这个月时，退出的拿掉、新来的加进去）', () => {
  const b = fn(s20, 'private.pocket_rule_moved');
  assert.ok(b.endsWith("coalesce(had.w, '{}')); end if; perform private.pocket_fit(old.pocket_id); return null; end; $$;"), b.slice(-160));
  assert.equal(count(b, 'private.pocket_fit('), 1);
});

// ---------- verify-pocket-split.sql ----------
const KEYS = Array.from({ length: 10 }, (_, i) => `PS${i}`);
test('verify-pocket-split：一个 do 区块、一定用错误结束（全部撤回）；不改结构；每一项自己记失败', () => {
  assert.ok(sv.startsWith('do $$ declare '), sv.slice(0, 40));
  assert.ok(sv.endsWith("raise exception 'VERIFY pocket-split: % / % PASS。失败: %', pass, total, case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end; end $$;"), sv.slice(-180));
  assert.doesNotMatch(sv.replace(/'[^']*'/g, "''"), /\b(commit|rollback|create|alter|drop|grant|revoke|truncate|execute)\b/i);
  inOrder(sv, KEYS.map((k) => `fails := array_append(fails, ('${k}:' || sqlerrm))`));
  for (const one of ['total := total + 1;', 'pass := pass + 1;', 'exception when others then fails']) assert.equal(count(sv, one), KEYS.length, one);
  assert.equal(count(sv, 'when others then'), KEYS.length, '其他地方只接特定的错误');
});

test('verify-pocket-split：测试资料都是假号段；三个动作、两种身份都试过', () => {
  for (const u of sv.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []) assert.match(u, /^00000000-0000-(4000-8000-000000000f[0-9a-f]{2}|0000-0000-000000000000)$/, u);
  for (const e of sv.match(/'[^']*@[^']*'/g) ?? []) assert.match(e, /@test\.invalid'$/, e);
  for (const f of [...SVC, ...INNER]) assert.ok(sv.includes(`'${f.replace(/, /g, ',')}'`), f);
  assert.ok(sv.includes("foreach rl in array array['anon', 'authenticated'] loop"));
});

test('verify-v49：数 svc_pocket_ 函数时不算 20 加的三个，有没有 20 都能用', () => {
  assert.ok(norm('verify-v49.sql').includes("like 'svc\\_pocket\\_%' and r.proname not in ('svc_pocket_split', 'svc_pocket_give', 'svc_pocket_ungive'); if n <> 11 then"));
});
