// Pocket 颜色：服务器 SQL 的形状测试（15-pocket-color.sql、verify-pocket-color.sql）。
// 真的跑得对不对在沙盒的 Postgres 里验（不进 git）；这里锁住写法：一个交易、只多一栏、跟 12 比只多哪几处、权限、旧签名先删。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../supabase/sql/${p}`, import.meta.url), 'utf8');
const count = (s, needle) => s.split(needle).length - 1;
const squash = (s) => s.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
const norm = (p) => squash(read(p).replace(/--.*$/gm, ''));
const s12 = () => norm('12-pocket-period.sql');
const s15 = () => norm('15-pocket-color.sql');
const sv = () => norm('verify-pocket-color.sql');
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
const swap = (s, pairs) => pairs.reduce((t, [a, b]) => { at1(t, a); return t.replace(a, () => b); }, s);

const TONES = "'lemon', 'aqua', 'orange', 'lilac', 'mint', 'sky'";
const OLD = ['svc.svc_pocket_create(uuid, uuid, text, bigint, text, text, date, date)', 'svc.svc_pocket_edit(uuid, uuid, text, bigint, text, date, date, text)'];
const NEW = ['svc.svc_pocket_create(uuid, uuid, text, bigint, text, text, date, date, text)', 'svc.svc_pocket_edit(uuid, uuid, text, bigint, text, date, date, text, text)'];
const JSON_FN = 'private.pocket_json(uuid, uuid)';

test('15：整段一个交易；3 秒拿不到锁就放弃；没跑过 12 就先丢错；最后自己查过才 notify、commit', () => {
  const s = s15();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s'; do $$ begin if to_regclass('private.pocket_rules') is null then raise exception"), s.slice(0, 140));
  assert.ok(s.endsWith("$$; notify pgrst, 'reload schema'; commit;"), s.slice(-60));
  for (const one of ['begin;', 'commit;', 'notify pgrst']) assert.equal(count(s, one), 1, one);
  const chk = s.slice(s.lastIndexOf('do $$'));
  assert.ok(s.lastIndexOf('do $$') > s.lastIndexOf('grant execute'), '权限都给完才查');
  for (const f of [JSON_FN, ...NEW]) assert.ok(chk.includes(`'${f.replace(/, /g, ',')}'`), `自己查：${f}`);
  assert.ok(chk.includes('group by p.proname having count(*) > 1'), '同名两个 → 分不出叫哪一个');
  for (const r of ["'anon', 'authenticated'", "'service_role'"]) assert.ok(chk.includes(r), r);
  assert.equal(count(chk, 'raise exception'), 3, '同名、少函数、权限不对，各丢一次错');
});

test('15：只多一栏 color——可以空、没有预设值（没选过＝空＝柠檬）、只收 6 个颜色；别的表和栏位都不动', () => {
  const s = s15();
  assert.deepEqual(s.match(/\balter [^;]*;/g), [`alter table private.pockets add column if not exists color text constraint pockets_color check (color in (${TONES}));`]);
  const quiet = s.replace(/'[^']*'/g, "''");
  assert.doesNotMatch(quiet, /\bpolicy\b|\btrigger\b|publication|\btruncate\b|\bexecute (?!on function)|\bcreate (?!or replace function)|\bdelete from\b/i);
  assert.deepEqual([...new Set([...s.matchAll(/\b(?:insert into|update) ([\w.]+)/g)].map((m) => m[1]).filter((w) => w !== 'set'))].sort(), ['private.pocket_members', 'private.pockets']);
});

test('15：旧的两个签名先删、再建新的；只建 3 个函数；权限先收回、只有 2 个 svc 函数给 service_role', () => {
  const s = s15();
  assert.deepEqual(s.match(/\bdrop [^;]*;/g), OLD.map((f) => `drop function if exists ${f};`));
  assert.deepEqual([...s.matchAll(/create or replace function ([\w.]+)\(/g)].map((m) => m[1]), ['private.pocket_json', 'svc.svc_pocket_create', 'svc.svc_pocket_edit']);
  for (const o of OLD) assert.ok(at1(s, `drop function if exists ${o};`) < at1(s, `create or replace function ${o.slice(0, o.indexOf('('))}(`), o);
  assert.deepEqual(s.match(/\brevoke [^;]*;/g), [JSON_FN, ...NEW].map((f) => `revoke all on function ${f} from public, anon, authenticated;`));
  assert.deepEqual(s.match(/\bgrant [^;]*;/g), NEW.map((f) => `grant execute on function ${f} to service_role;`));
});

test('15：三个函数除了颜色那几处，跟 12 一字不差；没给颜色＝不改（旧版的手机改名字，颜色留着）', () => {
  const [a, b] = [s12(), s15()];
  assert.equal(fn(b, 'private.pocket_json'), swap(fn(a, 'private.pocket_json'), [["'limit_minor', k.limit_minor, 'owner'", "'limit_minor', k.limit_minor, 'color', k.color, 'owner'"]]));
  const upd = [['set name = p_name, limit_minor = p_limit where', 'set name = p_name, limit_minor = p_limit, color = coalesce(p_color, k.color) where']];
  assert.equal(fn(b, 'svc.svc_pocket_create'), swap(fn(a, 'svc.svc_pocket_create'), [
    ['p_ends date default null) returns', 'p_ends date default null, p_color text default null) returns'], ...upd,
    ['insert into private.pockets (id, owner, name, limit_minor) values (p_id, p_user, p_name, p_limit);', 'insert into private.pockets (id, owner, name, limit_minor, color) values (p_id, p_user, p_name, p_limit, p_color);'],
  ]));
  assert.equal(fn(b, 'svc.svc_pocket_edit'), swap(fn(a, 'svc.svc_pocket_edit'), [
    ['p_was text default null) returns', 'p_was text default null, p_color text default null) returns'], ...upd,
  ]));
});

// ---------- verify-pocket-color.sql ----------
const KEYS = Array.from({ length: 9 }, (_, i) => `PC${i}`);
test('verify-pocket-color：一个 do 区块、一定用错误结束（全部撤回）；不改结构；每一项自己记失败', () => {
  const s = sv();
  assert.ok(s.startsWith('do $$ declare '), s.slice(0, 40));
  assert.ok(s.endsWith("raise exception 'VERIFY pocket-color: % / % PASS。失败: %', pass, total, case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end; end $$;"), s.slice(-170));
  assert.doesNotMatch(s.replace(/'[^']*'/g, "''"), /\b(commit|rollback|create|alter|drop|grant|revoke|truncate|execute)\b/i);
  inOrder(s, KEYS.map((k) => `fails := array_append(fails, ('${k}:' || sqlerrm))`));
  for (const one of ['total := total + 1;', 'pass := pass + 1;', 'exception when others then fails']) assert.equal(count(s, one), KEYS.length, one);
  assert.equal(count(s, 'when others then'), KEYS.length, '其他地方只接特定的错误');
});

test('verify-pocket-color：测试资料都是假号段；新旧叫法、6 个颜色、不合格的颜色、外人都真的试过', () => {
  const s = sv();
  for (const u of s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []) assert.match(u, /^00000000-0000-(4000-8000-000000000d[0-9a-f]{2}|0000-0000-000000000000)$/, u);
  for (const e of s.match(/'[^']*@[^']*'/g) ?? []) assert.match(e, /@test\.invalid'$/, e);
  assert.doesNotMatch(s, /\bdelete from\b/);
  for (const f of NEW) assert.ok(s.includes(`'${f.replace(/, /g, ',')}'`), f);
  assert.ok(s.includes(`array[${TONES}]`), '6 个颜色都存得进去');
  assert.equal(count(s, 'exception when check_violation then'), 2, '建、改各一次');
  assert.ok(count(s, 'p_color =>') >= 2);
  assert.ok(s.includes("foreach rl in array array['anon', 'authenticated'] loop"));
});

test('verify-pocket、verify-v49：查的是跑过 15 以后的签名', () => {
  for (const f of ['verify-pocket.sql', 'verify-v49.sql']) {
    const s = norm(f);
    for (const n of NEW) assert.ok(s.includes(`'${n.replace(/, /g, ',')}'`), `${f}：${n}`);
    for (const o of OLD) assert.ok(!s.includes(`'${o.replace(/, /g, ',')}'`), `${f} 还写着旧的：${o}`);
  }
});
