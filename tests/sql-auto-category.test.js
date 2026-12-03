// TNG 汇款修正（2026-12-02 方案 r2 附录 B）：supabase/sql/05-auto-category.sql、verify-auto-category.sql 的形状测试。
// SQL 本身要到服务器预演才实跑；这里先锁住关键写法（每条都做过变异检查）。做法照 tests/sql-auto.test.js：
// 比对前先去掉 `--` 行尾注释与 `/* */` 注释，再把连续空白压成一个空格；去注释后每一行的单引号必须是偶数。
// 定位一律用完整锚点、先确认只出现一次；切片先断言起点 ≥ 0、终点 > 起点。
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
const sql = () => norm('supabase/sql/05-auto-category.sql');
const verify = () => norm('supabase/sql/verify-auto-category.sql');

const at1 = (s, needle) => {
  assert.equal(count(s, needle), 1, `「${needle}」应该刚好出现 1 次`);
  return s.indexOf(needle);
};
const inOrder = (s, needles) => {
  const at = needles.map((n) => at1(s, n));
  for (let i = 1; i < at.length; i += 1) {
    assert.ok(at[i - 1] < at[i], `「${needles[i - 1]}」应该在「${needles[i]}」前面`);
  }
};
// 函数：表头（到 as $$ 为止）与函数体（$$ … $$）
const fnParts = (s, needle) => {
  const at = at1(s, needle);
  assert.ok(at >= 0);
  const open = s.indexOf('$$', at);
  const close = s.indexOf('$$;', open + 2);
  assert.ok(open > at && close > open, `切不出「${needle}」的函数体`);
  return { head: s.slice(at, open), body: s.slice(open + 2, close) };
};

const SIG = 'svc.svc_auto_category(p_user uuid, p_id text, p_name text, p_icon text) returns jsonb';
const FN = () => fnParts(sql(), `create or replace function ${SIG} `);

const PARAM_CHECK = "if p_user is null or p_id is null or p_id !~ '^auto_[a-z][a-z0-9_]{1,19}$' "
  + 'or p_name is null or char_length(p_name) not between 1 and 30 or p_name <> btrim(p_name) '
  + "or p_icon is null or char_length(p_icon) not between 1 and 30 then raise exception '参数不合格'; end if;";
const KEY_CHECK = "if not exists (select 1 from private.auto_keys k where k.user_id = p_user) then raise exception '没有自动记账钥匙'; end if;";
const SORT = 'least(greatest(coalesce(max(x.sort)::bigint + 1, 0), 6), 1000000)::integer';
const INSERT = 'insert into public.categories (user_id, id, kind, name, icon, sort, updated_at) '
  + `select p_user, p_id, 'expense', p_name, p_icon, ${SORT}, now() `
  + "from public.categories x where x.user_id = p_user and x.kind = 'expense' "
  + 'on conflict (user_id, id) do nothing;';
const RETURN = "return jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind, 'sort', c.sort, 'deleted', c.deleted, 'created', v_new);";

// ---------- 档案外框 ----------
test('05-auto-category.sql：开头 begin; 接着 3 秒拿不到锁就放弃；结尾 notify pgrst 再 commit;（各只有一次）', () => {
  const s = sql();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s';"), `开头不对：${s.slice(0, 60)}`);
  assert.ok(s.endsWith("notify pgrst, 'reload schema'; commit;"), `结尾不对：${s.slice(-60)}`);
  assert.equal(count(s, 'begin;'), 1);
  assert.equal(count(s, 'commit;'), 1);
  assert.equal(count(s, 'notify pgrst'), 1);
});

test('05-auto-category.sql：只建一个函数 svc.svc_auto_category（表头逐字：plpgsql、definer、search_path 空、3 秒锁）；不建表、触发器、policy、索引', () => {
  const s = sql().toLowerCase();
  const fns = [...s.matchAll(/create (?:or replace )?function ([\w.]+)\(/g)].map((m) => m[1]);
  assert.deepEqual(fns, ['svc.svc_auto_category']);
  const { head } = FN();
  assert.equal(head, `create or replace function ${SIG} language plpgsql security definer set search_path = '' set lock_timeout = '3s' as `);
  assert.doesNotMatch(s, /\bcreate (?:or replace )?(?:table|trigger|policy|index|view|type|schema|sequence)\b/);
});

// ---------- 函数体 ----------
test('svc_auto_category：先检查参数（raise）→ 再检查 private.auto_keys 有这个人（没有就 raise）→ 才 insert', () => {
  const { body } = FN();
  inOrder(body, [PARAM_CHECK, KEY_CHECK, INSERT]);
});

test('svc_auto_category：insert 逐字——支出、名字与图示照参数、sort＝这个人支出分类（含删掉的）max 先转 bigint 再 +1、至少 6、最多 1000000；on conflict (user_id, id) do nothing', () => {
  const { body } = FN();
  at1(body, INSERT);
  at1(body, SORT);
  assert.ok(SORT.includes('max(x.sort)::bigint + 1'), '先转 bigint 再 +1（不然 2147483647 + 1 会溢位）');
});

test('svc_auto_category：insert 之后马上 v_new := found，再读这一列（不管新建或原本就有）、回传逐字带 sort：{id, name, kind, sort, deleted, created}', () => {
  const { body } = FN();
  inOrder(body, [INSERT, 'v_new := found;', 'select * into c from public.categories x where x.user_id = p_user and x.id = p_id;', RETURN]);
  // insert 与 found 之间不能夹别的句子（found 只看上一句）
  const a = body.indexOf(INSERT) + INSERT.length;
  const b = body.indexOf('v_new := found;');
  assert.ok(a > 0 && b >= a, '切不出 insert 与 found 之间');
  assert.equal(body.slice(a, b).trim(), '');
  assert.match(body, /declare c public\.categories; v_new boolean; begin /);
});

test('svc_auto_category：只有那一句写旧表；整份没有 update／delete／drop／alter／truncate／merge／动态 SQL；不碰 lww_guard、svc_bot_、svc_tg_ 与其他 svc_auto_ 函数', () => {
  const s = sql().toLowerCase();
  assert.equal(count(s, 'insert into '), 1);
  assert.equal(count(s, 'insert into public.categories '), 1);
  for (const bad of [/\bupdate\b/, /\bdelete\b/, /\bdrop\b/, /\balter\b/, /\btruncate\b/, /\bmerge\b/, /\bcopy\b/,
    /lww_guard/, /svc\.svc_bot_/, /svc\.svc_tg_/, /svc\.svc_auto_(?!category\b)/]) {
    assert.doesNotMatch(s, bad);
  }
  const { body } = FN();
  assert.doesNotMatch(body.toLowerCase(), /\bexecute\b/, '函数体不能用动态 SQL');
});

test('svc_auto_category：revoke public／anon／authenticated、grant service_role（各一次）；整份只有这一句 grant', () => {
  const s = sql();
  at1(s, 'revoke all on function svc.svc_auto_category(uuid, text, text, text) from public, anon, authenticated;');
  at1(s, 'grant execute on function svc.svc_auto_category(uuid, text, text, text) to service_role;');
  assert.equal(count(s.toLowerCase(), 'grant '), 1);
});

// ---------- verify-auto-category.sql ----------
const ITEMS = ['AC0', 'AC1', 'AC2', 'AC3', 'AC4', 'AC5', 'AC6', 'AC7', 'AC8', 'AC9', 'AC10', 'AC11'];
// verify 的一项：从这一项的「total := total + 1;」切到它自己的 exception（('k:' || sqlerrm)）
const verifyItem = (s, k) => {
  const end = at1(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`);
  const start = s.lastIndexOf('total := total + 1;', end);
  assert.ok(start >= 0 && end > start, `切不出 ${k}`);
  return s.slice(start, end);
};
// 预期会报错的呼叫：只认 raise exception（sqlstate P0001）而且讯息里有该有的字
const EXPECT_ERR = (word) => `exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '${word}') = 0 then`;

test('verify-auto-category.sql：整段一个 do 区块、最后 raise exception 让一切撤回；没有 commit', () => {
  const s = verify();
  assert.ok(s.startsWith('do $$ declare '), `开头不对：${s.slice(0, 40)}`);
  assert.match(s, /raise exception 'VERIFY auto-category: % \/ % PASS。失败: %', pass, total, [^;]*; end \$\$;$/);
  assert.doesNotMatch(s, /\bcommit\b/i);
  assert.equal(count(s, 'total := total + 1;'), ITEMS.length);
});

test('verify-auto-category.sql：AC0–AC11 各有自己的 exception', () => {
  const s = verify();
  for (const k of ITEMS) {
    assert.equal(count(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`), 1, `${k} 没有自己的 exception`);
  }
});

test('verify-auto-category.sql：AC0 查函数的 definer、search_path、3 秒锁与权限（anon／authenticated 不能叫、service_role 能）', () => {
  const ac0 = verifyItem(verify(), 'AC0');
  for (const must of ["to_regprocedure('svc.svc_auto_category(uuid,text,text,text)')", 'p.prosecdef', `'search_path=""'`, "'lock_timeout=3s'",
    "has_function_privilege('anon', 'svc.svc_auto_category(uuid,text,text,text)', 'execute')",
    "has_function_privilege('authenticated', 'svc.svc_auto_category(uuid,text,text,text)', 'execute')",
    "not has_function_privilege('service_role', 'svc.svc_auto_category(uuid,text,text,text)', 'execute')"]) {
    assert.ok(ac0.includes(must), must);
  }
});

test('verify-auto-category.sql：AC7 先放 sort 2147483647 的支出分类，期待新的 sort＝1000000；AC6 没有分类的人期待 6', () => {
  const s = verify();
  // 准备资料在最前面（不在 AC7 那一段里）：ud 有一个 sort 2147483647 的支出分类、uc 没有任何分类
  at1(s, "(ud, 'big', 'expense', '假大号', 'other', 2147483647, now(), false)");
  assert.doesNotMatch(s, /insert into public\.categories [^;]*\(uc, /, 'uc 不能有分类');
  const ac7 = verifyItem(s, 'AC7');
  assert.ok(ac7.includes("j := svc.svc_auto_category(ud, 'auto_tng', "), 'AC7 要叫 ud');
  assert.match(ac7, /\(j->>'sort'\)::int is distinct from 1000000/);
  const ac6 = verifyItem(s, 'AC6');
  assert.ok(ac6.includes("j := svc.svc_auto_category(uc, 'auto_tng', "), 'AC6 要叫 uc');
  assert.match(ac6, /\(j->>'sort'\)::int is distinct from 6/);
});

test('verify-auto-category.sql：AC8 没钥匙、AC10 参数不合格 → 一律比对 sqlstate 与讯息（没有 when others then null），而且确认没建出来', () => {
  const s = verify();
  assert.doesNotMatch(s, /when others then null/);
  const ac8 = verifyItem(s, 'AC8');
  assert.equal(count(ac8, EXPECT_ERR('钥匙')), 1);
  assert.match(ac8, /exists \(select 1 from public\.categories c where c\.user_id = ue\)/);
  const ac10 = verifyItem(s, 'AC10');
  // 11 种不合格：p_user null；p_id null／不是 auto_ 开头／有大写；p_name null／空／前后空白／31 字；p_icon null／空／31 字
  assert.equal(count(ac10, 'perform svc.svc_auto_category('), 11);
  assert.equal(count(ac10, EXPECT_ERR('参数')), 11);
  assert.match(ac10, /exists \(select 1 from public\.categories c where c\.user_id = ug\)/);
});

test('verify-auto-category.sql：AC9 同名说明测试（已有同名、不同 id 的支出分类 → 照样建出 auto_tng，同名两个）', () => {
  const ac9 = verifyItem(verify(), 'AC9');
  assert.match(ac9, /select count\(\*\) into n from public\.categories c where c\.user_id = uf and c\.name = /);
  assert.match(ac9, /n <> 2/);
});

test('verify-auto-category.sql：测试用户一律 …0000000d0x 的假 id、邮箱一律 @test.invalid', () => {
  const s = verify();
  const emails = s.match(/'[^']*@[^']*'/g) ?? [];
  assert.ok(emails.length >= 6, `邮箱太少：${emails.length}`);
  for (const e of emails) assert.match(e, /@test\.invalid'$/, e);
  const ids = s.match(/'00000000-0000-4000-8000-[0-9a-f]{12}'/g) ?? [];
  assert.ok(ids.length >= 6, `测试 id 太少：${ids.length}`);
  for (const id of ids) assert.match(id, /^'00000000-0000-4000-8000-000000000d\d{2}'$/, id);
});
