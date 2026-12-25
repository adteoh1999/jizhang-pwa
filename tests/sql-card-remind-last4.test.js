// 到期提醒加后 4 位：服务器 SQL 的形状测试（16-card-remind-last4.sql、verify-card-remind-last4.sql）。
// 真的跑得对不对在沙盒的 Postgres 里验（不进 git）；这里锁住写法：一个交易、跟 09 比只多 last4 那一栏、权限不变。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../supabase/sql/${p}`, import.meta.url), 'utf8');
const count = (s, needle) => s.split(needle).length - 1;
const norm = (p) => read(p).replace(/--.*$/gm, '').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
const at1 = (s, needle) => { assert.equal(count(s, needle), 1, `「${needle}」应该刚好出现 1 次`); return s.indexOf(needle); };
const fn = (s) => {
  const at = at1(s, 'create or replace function svc.svc_card_remind_targets2(');
  const end = s.indexOf('$$;', s.indexOf('$$', at) + 2);
  assert.ok(end > at, '切不出函数');
  return s.slice(at, end + 3);
};
const START = "'start_on', c.start_on";
// 同一个人、另一张、没删、名称（不分大小写）和类型都一样；没设到期日的那张也算
const LAST4 = ", 'last4', case when exists (select 1 from public.cards d where d.user_id = c.user_id and d.id <> c.id and not d.deleted"
  + " and lower(d.name) = lower(c.name) and d.type = c.type) then c.last4 else '' end";

test('16：整段一个交易、3 秒拿不到锁就放弃；只有这一个函数，跟 09 比只多 last4 那一栏', () => {
  const s = norm('16-card-remind-last4.sql');
  const old = fn(norm('09-push.sql'));
  at1(old, START);
  const want = old.replace(START, () => START + LAST4);
  assert.equal(s, "begin; set local lock_timeout = '3s'; " + want
    + ' revoke all on function svc.svc_card_remind_targets2() from public, anon, authenticated;'
    + ' grant execute on function svc.svc_card_remind_targets2() to service_role;'
    + " notify pgrst, 'reload schema'; commit;");
});

const KEYS = ['L0', 'L1', 'L2', 'L3'];
test('verify-card-remind-last4：一个 do 区块、一定用错误结束（全部撤回）；不改结构；每一项自己记失败', () => {
  const s = norm('verify-card-remind-last4.sql');
  assert.ok(s.startsWith('do $$ declare '), s.slice(0, 40));
  assert.ok(s.endsWith("raise exception 'VERIFY card-remind-last4: % / % PASS。失败: %', pass, total, case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end; end $$;"), s.slice(-170));
  assert.doesNotMatch(s.replace(/'[^']*'/g, "''"), /\b(commit|rollback|create|alter|drop|grant|revoke|truncate|execute|delete)\b/i);
  const at = KEYS.map((k) => at1(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  for (const one of ['total := total + 1;', 'pass := pass + 1;', 'exception when others then fails']) assert.equal(count(s, one), KEYS.length, one);
  assert.equal(count(s, 'when others then'), KEYS.length, '其他地方只接特定的错误');
});

test('verify-card-remind-last4：测试资料都是假号段，只挑测试用户来看', () => {
  const s = norm('verify-card-remind-last4.sql');
  for (const u of s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []) assert.match(u, /^00000000-0000-(4000-8000-000000000e[0-9a-f]{2}|0000-0000-000000000000)$/, u);
  for (const e of s.match(/'[^']*@[^']*'/g) ?? []) assert.match(e, /@test\.invalid'$/, e);
  assert.equal(count(s, ' as t(x)'), 3);
  assert.equal((s.match(/ as t\(x\) where t\.x->>'user_id' = [ab]::text/g) ?? []).length, 3, '只挑测试用户来看');
});
