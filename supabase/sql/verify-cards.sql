-- 记账 App · 卡包（public.cards）的检查
-- 用法：supabase db query --remote -f supabase/sql/verify-cards.sql --yes（或贴到 SQL Editor 按 Run）。
-- 前提：06-cards.sql 已经跑过。
-- 结果：一定会出现一个「错误」，内容是 VERIFY cards: 通过数 / 总数 PASS。
--       这是故意的：用错误结束，脚本里建的临时用户、卡片会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，就把整段讯息贴给 Claude；
--       如果红字开头不是 VERIFY cards（例如 relation does not exist、permission denied），也请整段贴回来。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 切换身份照 verify-2b.sql：request.jwt.claims 决定 auth.uid() 是谁，role 决定用哪个角色的权限。
--   每一项开头切成要测的身份，做完切回 postgres（建测试资料、看结果都用 postgres，它看得到全部的列）。
-- 测试用户用 …-0000000004c1（A，主角）、…-0000000004c2（B，别人）的假号段；卡片编号也用 …-0000000004xx。
-- 「只有本人读得到、改得到」（用户要求）是第 0、2a–2d、3、4 项。

do $$
declare
  a    uuid := '00000000-0000-4000-8000-0000000004c1';  -- A：主角
  b    uuid := '00000000-0000-4000-8000-0000000004c2';  -- B：别人
  ka   uuid := '00000000-0000-4000-8000-0000000004a1';  -- A 的信用卡（postgres 先建好，好几项拿它测）
  k1   uuid := '00000000-0000-4000-8000-0000000004a2';  -- 1：A 自己新增的卡
  k5a  uuid := '00000000-0000-4000-8000-0000000004a3';  -- 5：卡号前 4 位空白
  k5b  uuid := '00000000-0000-4000-8000-0000000004a4';  -- 5：卡号前 4 位 1234
  k6   uuid := '00000000-0000-4000-8000-0000000004a5';  -- 6：车贷（没有卡号）
  k7   uuid := '00000000-0000-4000-8000-0000000004a6';  -- 7：每年 4 月 31 号
  k9   uuid := '00000000-0000-4000-8000-0000000004a7';  -- 9：送假的 server_updated_at
  kb   uuid := '00000000-0000-4000-8000-0000000004b1';  -- 2a：B 自己的保险
  kx   uuid := '00000000-0000-4000-8000-0000000004b2';  -- 2c：B 冒用 A 新增的（不该存在）
  kz   uuid := '00000000-0000-4000-8000-0000000004b3';  -- 4：未登录新增的（不该存在）
  k10  uuid := '00000000-0000-4000-8000-0000000004b4';  -- 10：B 的房贷（删号时跟着删）
  t0   timestamptz := now() - interval '1 hour';       -- 测试卡片的「客户端修改时间」从一小时前开始
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  ok  boolean;
  n   int;
  n2  int;
  n3  int;
  n4  int;
  v   text;
  v2  text;
  uid uuid;
  ts  timestamptz;
  ts2 timestamptz;
begin
  -- 两个临时测试用户（脚本结束时会被撤回）
  insert into auth.users (instance_id, id, aud, role, email)
  values ('00000000-0000-0000-0000-000000000000', a, 'authenticated', 'authenticated', 'a4c@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', b, 'authenticated', 'authenticated', 'b4c@test.invalid');
  -- A 的一张信用卡（用 postgres 直接建，给后面的项目用；B 的卡在 2a 由 B 自己新增）
  insert into public.cards (user_id, id, kind, type, name, first4, last4, due_kind, due_day, amount_minor,
                            record_expense, note, start_on, updated_at)
  values (a, ka, 'credit', '信用卡', 'A 的卡', '1234', '5678', 'monthly', 15, 50000, false, '原备注', '2026-12-01', t0);

  -- 0. 表的设定：RLS 开着；规则刚好三条（看、新增、修改），只给登录的人、条件都比对 auth.uid()；
  --    登录的人只能看、新增、修改（不能删），未登录什么权限都没有；挂着 lww_guard；没加进 Realtime 发布
  total := total + 1;
  begin
    v := '';
    if not coalesce((select c.relrowsecurity from pg_class c where c.oid = 'public.cards'::regclass), false) then
      v := v || 'RLS没开 ';
    end if;
    if (select array_agg(p.policyname::text order by p.policyname) from pg_policies p
         where p.schemaname = 'public' and p.tablename = 'cards')
       is distinct from array['own_insert', 'own_select', 'own_update'] then
      v := v || '规则不是刚好三条 ';
    end if;
    if exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'cards'
                and (p.permissive <> 'PERMISSIVE' or p.roles <> array['authenticated']::name[])) then
      v := v || '规则不是只给登录的人 ';
    end if;
    if not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'cards'
                    and p.policyname = 'own_select' and p.cmd = 'SELECT'
                    and strpos(p.qual, 'auth.uid()') > 0 and p.with_check is null)
       or not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'cards'
                       and p.policyname = 'own_insert' and p.cmd = 'INSERT'
                       and p.qual is null and strpos(p.with_check, 'auth.uid()') > 0)
       or not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'cards'
                       and p.policyname = 'own_update' and p.cmd = 'UPDATE'
                       and strpos(p.qual, 'auth.uid()') > 0 and strpos(p.with_check, 'auth.uid()') > 0) then
      v := v || '规则条件不对 ';
    end if;
    if not (has_table_privilege('authenticated', 'public.cards', 'SELECT')
            and has_table_privilege('authenticated', 'public.cards', 'INSERT')
            and has_table_privilege('authenticated', 'public.cards', 'UPDATE')) then
      v := v || '登录的人少了权限 ';
    end if;
    -- 列好几个权限时，有「任何一个」就是 true
    if has_table_privilege('authenticated', 'public.cards', 'DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      v := v || '登录的人能删 ';
    end if;
    if has_table_privilege('anon', 'public.cards', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      v := v || '未登录有权限 ';
    end if;
    if not exists (select 1 from pg_trigger t where t.tgrelid = 'public.cards'::regclass and t.tgname = 'lww_guard'
                    and t.tgfoid = 'public.lww_guard()'::regprocedure and not t.tgisinternal) then
      v := v || '没挂lww_guard ';
    end if;
    if exists (select 1 from pg_publication_tables x where x.schemaname = 'public' and x.tablename = 'cards') then
      v := v || '加进了Realtime发布 ';
    end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('0 表的设定不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('0:' || sqlerrm));
  end;

  -- 1. 本人可以新增（不给 user_id，自动填登录的人）、读得到、改得到
  total := total + 1;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    insert into public.cards (id, kind, type, name, last4, due_kind, due_day, record_expense, start_on, updated_at)
    values (k1, 'credit', '信用卡', '测试卡一', '4321', 'monthly', 20, false, '2026-12-05', t0);
    select count(*) into n from public.cards where id = k1 and user_id = a;
    update public.cards set name = '测试卡一改', updated_at = t0 + interval '1 second' where id = k1;
    get diagnostics n2 = row_count;
    select name into v from public.cards where id = k1;
    perform set_config('role', 'postgres', true);
    if n = 1 and n2 = 1 and v = '测试卡一改' then pass := pass + 1;
    else fails := array_append(fails, format('1 本人新增读改不对（读到 %s 列、改到 %s 列、名称 %s）', n, n2, coalesce(v, 'null'))); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('1:' || sqlerrm));
  end;

  -- ===================== 只有本人读得到、改得到（2a–2d） =====================

  -- 2a. B 读 A 的卡 → 0 列；B 新增自己的卡读得到（对照）；整张表 B 只看到自己那一列
  total := total + 1;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    insert into public.cards (id, kind, type, name, due_kind, record_expense, start_on, updated_at)
    values (kb, 'other', '保险', 'B 的保险', 'none', true, '2026-12-01', t0);
    select count(*) filter (where user_id = a or id = ka), count(*) filter (where user_id = b), count(*)
      into n, n2, n3 from public.cards;
    perform set_config('role', 'postgres', true);
    if n = 0 and n2 = 1 and n3 = 1 then pass := pass + 1;
    else fails := array_append(fails, format('B看得到A的卡（A 的 %s 列、自己的 %s 列、全部 %s 列）', n, n2, n3)); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('2a:' || sqlerrm));
  end;

  -- 2b. B 改 A 的卡 → 影响 0 列（指定卡片编号、指定 A 的 user_id 都一样）；切回后 A 的卡内容不变
  total := total + 1;
  begin
    select note, updated_at, server_updated_at into v, ts, ts2 from public.cards where user_id = a and id = ka;
    perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    update public.cards set note = 'B改的', updated_at = now() + interval '1 minute' where id = ka;
    get diagnostics n = row_count;
    update public.cards set note = 'B改的', updated_at = now() + interval '1 minute' where user_id = a;
    get diagnostics n2 = row_count;
    perform set_config('role', 'postgres', true);
    ok := n = 0 and n2 = 0
      and exists (select 1 from public.cards c where c.user_id = a and c.id = ka
                   and c.note = v and c.updated_at = ts and c.server_updated_at = ts2);
    if ok then pass := pass + 1;
    else fails := array_append(fails, format('B改得到A的卡（影响 %s／%s 列）', n, n2)); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('2b:' || sqlerrm));
  end;

  -- 2c. B 冒用 A 的 user_id 新增 → 被拒；冒用 A 的 user_id 加 A 的卡编号「新增或覆盖」（upsert）→ 也被拒，A 的卡不变
  total := total + 1;
  begin
    ok := true;
    select note, updated_at into v, ts from public.cards where user_id = a and id = ka;
    perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    begin
      insert into public.cards (user_id, id, kind, type, name, due_kind, record_expense, start_on, updated_at)
      values (a, kx, 'other', '保险', 'B 冒用 A', 'none', true, '2026-12-01', t0);
      ok := false;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.cards (user_id, id, kind, type, name, due_kind, record_expense, note, start_on, updated_at)
      values (a, ka, 'other', '保险', 'B 冒用 A', 'none', true, 'B盖的', '2026-12-01', now() + interval '1 minute')
      on conflict (user_id, id) do update set note = excluded.note, updated_at = excluded.updated_at;
      ok := false;
    exception when insufficient_privilege then null;
    end;
    perform set_config('role', 'postgres', true);
    ok := ok and not exists (select 1 from public.cards where id = kx)
      and exists (select 1 from public.cards c where c.user_id = a and c.id = ka and c.note = v and c.updated_at = ts);
    if ok then pass := pass + 1; else fails := array_append(fails, 'B能冒用A新增（或盖掉A的卡）'::text); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('2c:' || sqlerrm));
  end;

  -- 2d. A 想把自己的卡改到 B 名下 → 改不成，而且要有证据（不能「有错误也忽略、之后只看 user_id」）。
  --     lww_guard（01-tables.sql）修改时会把 user_id 改回原值，所以照理不报错：带较新的 updated_at 去改，
  --     要影响刚好 1 列、updated_at 变大（证明 update 真的执行了、user_id 是被触发器改回的，不是被 LWW 略过），
  --     之后读回 user_id 还是 A（而且只有一列）。
  --     触发器不在时，RLS 会挡下（insufficient_privilege）→ 也算改不走；其他错误不吞，掉到外层记成「2d:」失败。
  --     update 前读 updated_at、之后读回 user_id 与 updated_at，都用 postgres 身分（它看得到全部的列）。
  total := total + 1;
  begin
    ok := false;   -- 内层接到 insufficient_privilege（被 RLS 挡下）才设 true
    n2 := 0;       -- update 影响几列（被挡下就停在 0）
    select updated_at into ts from public.cards where id = ka;
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    begin
      update public.cards set user_id = b, updated_at = now() + interval '2 seconds' where id = ka;
      get diagnostics n2 = row_count;
    exception when insufficient_privilege then ok := true;
    end;
    perform set_config('role', 'postgres', true);
    select count(*) into n from public.cards where id = ka;
    select user_id, updated_at into uid, ts2 from public.cards where id = ka;
    if uid = a and n = 1 and (ok or (n2 = 1 and ts2 > ts)) then pass := pass + 1;
    elsif uid = a and n = 1 then fails := array_append(fails, format('2d没执行到（没报错，影响 %s 列、updated_at %s → %s）', n2, ts, ts2));
    else fails := array_append(fails, 'user_id被改走'::text); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('2d:' || sqlerrm));
  end;

  -- 3. 不能删除（本人也不行；App 一律标记删除 deleted = true）：A、B 各删自己的卡 → 没有权限
  total := total + 1;
  begin
    ok := true;
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    begin delete from public.cards where id = ka; ok := false; exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    begin delete from public.cards where id = kb; ok := false; exception when insufficient_privilege then null; end;
    perform set_config('role', 'postgres', true);
    ok := ok and exists (select 1 from public.cards where user_id = a and id = ka);
    if ok then pass := pass + 1; else fails := array_append(fails, '本人删得掉自己的卡'::text); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('3:' || sqlerrm));
  end;

  -- 4. 未登录（anon）：读、新增、修改、删除 → 一律没有权限（只认 insufficient_privilege；读到 0 列也不算过）
  total := total + 1;
  begin
    v := '';
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    perform set_config('role', 'anon', true);
    begin
      select count(*) into n from public.cards; v := v || '未登录读得到卡 ';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.cards (user_id, id, kind, type, name, due_kind, record_expense, start_on, updated_at)
      values (a, kz, 'other', '保险', '未登录新增', 'none', true, '2026-12-01', t0);
      v := v || '未登录能新增卡 ';
    exception when insufficient_privilege then null;
    end;
    begin
      update public.cards set note = '未登录改的', updated_at = now() + interval '1 minute' where id = ka;
      v := v || '未登录能改卡 ';
    exception when insufficient_privilege then null;
    end;
    begin
      delete from public.cards where id = ka;
      v := v || '未登录能删卡 ';
    exception when insufficient_privilege then null;
    end;
    perform set_config('role', 'postgres', true);
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('4 ' || v)); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('4:' || sqlerrm));
  end;

  -- ===================== 资料的检查（以 A 的身份） =====================

  -- 5. 卡号只收前 4／后 4 位：前 4 位 '12345'、'abcd'、后 4 位 '123' → 拒绝；前 4 位 ''、'1234' → 可以
  total := total + 1;
  begin
    ok := true;
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    begin
      insert into public.cards (id, kind, type, name, first4, due_kind, record_expense, start_on, updated_at)
      values (gen_random_uuid(), 'credit', '信用卡', '五位数', '12345', 'none', false, '2026-12-01', t0);
      ok := false;
    exception when check_violation then null;
    end;
    begin
      insert into public.cards (id, kind, type, name, first4, due_kind, record_expense, start_on, updated_at)
      values (gen_random_uuid(), 'credit', '信用卡', '字母', 'abcd', 'none', false, '2026-12-01', t0);
      ok := false;
    exception when check_violation then null;
    end;
    begin
      insert into public.cards (id, kind, type, name, last4, due_kind, record_expense, start_on, updated_at)
      values (gen_random_uuid(), 'debit', '借记卡', '三位数', '123', 'none', false, '2026-12-01', t0);
      ok := false;
    exception when check_violation then null;
    end;
    insert into public.cards (id, kind, type, name, first4, last4, due_kind, record_expense, start_on, updated_at)
    values (k5a, 'credit', '信用卡', '前四空白', '', '', 'none', false, '2026-12-01', t0),
           (k5b, 'debit', '借记卡', '前四有数字', '1234', '9876', 'none', false, '2026-12-01', t0);
    select count(*) into n from public.cards where id in (k5a, k5b);
    perform set_config('role', 'postgres', true);
    if ok and n = 2 then pass := pass + 1;
    else fails := array_append(fails, format('5 卡号 4 位数的检查不对（该挡的都挡下=%s、该收的收了 %s 列）', ok, n)); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('5:' || sqlerrm));
  end;

  -- 6. 车贷、房贷、保险这类（kind other）不能有卡号：带前 4 或后 4 位 → 拒绝；都空 → 可以
  total := total + 1;
  begin
    ok := true;
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    begin
      insert into public.cards (id, kind, type, name, first4, due_kind, record_expense, start_on, updated_at)
      values (gen_random_uuid(), 'other', '车贷', '车贷前四', '1234', 'none', true, '2026-12-01', t0);
      ok := false;
    exception when check_violation then null;
    end;
    begin
      insert into public.cards (id, kind, type, name, last4, due_kind, record_expense, start_on, updated_at)
      values (gen_random_uuid(), 'other', '房贷', '房贷后四', '5678', 'none', true, '2026-12-01', t0);
      ok := false;
    exception when check_violation then null;
    end;
    insert into public.cards (id, kind, type, name, due_kind, due_day, amount_minor, record_expense, start_on, updated_at)
    values (k6, 'other', '车贷', '车贷', 'monthly', 7, 120000, true, '2026-12-01', t0);
    select count(*) into n from public.cards where id = k6;
    perform set_config('role', 'postgres', true);
    if ok and n = 1 then pass := pass + 1;
    else fails := array_append(fails, format('6 车贷这类的卡号检查不对（该挡的都挡下=%s、没卡号的收了 %s 列）', ok, n)); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('6:' || sqlerrm));
  end;

  -- 7. 到期日的形状：没到期日却有日子、每月却有月份、每月却没日子、每年却没月份 → 拒绝；
  --    每年 4 月 31 号服务器照收（月份配日子只在 App 检查，服务器不比 App 严）
  total := total + 1;
  begin
    ok := true;
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    begin
      insert into public.cards (id, kind, type, name, due_kind, due_day, record_expense, start_on, updated_at)
      values (gen_random_uuid(), 'other', '保险', '没到期日有日子', 'none', 5, true, '2026-12-01', t0);
      ok := false;
    exception when check_violation then null;
    end;
    begin
      insert into public.cards (id, kind, type, name, due_kind, due_month, due_day, record_expense, start_on, updated_at)
      values (gen_random_uuid(), 'other', '保险', '每月有月份', 'monthly', 3, 5, true, '2026-12-01', t0);
      ok := false;
    exception when check_violation then null;
    end;
    begin
      insert into public.cards (id, kind, type, name, due_kind, record_expense, start_on, updated_at)
      values (gen_random_uuid(), 'other', '保险', '每月没日子', 'monthly', true, '2026-12-01', t0);
      ok := false;
    exception when check_violation then null;
    end;
    begin
      insert into public.cards (id, kind, type, name, due_kind, due_day, record_expense, start_on, updated_at)
      values (gen_random_uuid(), 'other', '保险', '每年没月份', 'yearly', 5, true, '2026-12-01', t0);
      ok := false;
    exception when check_violation then null;
    end;
    insert into public.cards (id, kind, type, name, due_kind, due_month, due_day, record_expense, start_on, updated_at)
    values (k7, 'other', '保险', '四月三十一', 'yearly', 4, 31, true, '2026-12-01', t0);
    select count(*) into n from public.cards where id = k7;
    perform set_config('role', 'postgres', true);
    if ok and n = 1 then pass := pass + 1;
    else fails := array_append(fails, format('7 到期日形状的检查不对（该挡的都挡下=%s、4 月 31 号收了 %s 列）', ok, n)); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('7:' || sqlerrm));
  end;

  -- 8. 用比较旧的时间改 → 静默略过（不报错、影响 0 列、内容不变）
  total := total + 1;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    select note, updated_at into v, ts from public.cards where id = ka;
    update public.cards set note = '旧资料', updated_at = ts - interval '1 minute' where id = ka;
    get diagnostics n = row_count;
    select note into v2 from public.cards where id = ka;
    perform set_config('role', 'postgres', true);
    if n = 0 and v2 = v then pass := pass + 1;
    else fails := array_append(fails, format('8 旧资料盖掉新资料（影响 %s 列、备注 %s）', n, coalesce(v2, 'null'))); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('8:' || sqlerrm));
  end;

  -- 9. server_updated_at 由服务器设：新增时送假的（2000 年）会被盖掉；之后再改一次，时间会往后
  total := total + 1;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    insert into public.cards (id, kind, type, name, due_kind, record_expense, start_on, updated_at, server_updated_at)
    values (k9, 'debit', '借记卡', '时间测试', 'none', true, '2026-12-01', t0, '2000-01-01 00:00:00+00');
    select server_updated_at into ts from public.cards where id = k9;
    update public.cards set name = '时间测试改', updated_at = t0 + interval '1 second' where id = k9;
    select server_updated_at into ts2 from public.cards where id = k9;
    perform set_config('role', 'postgres', true);
    if ts >= now() and ts2 > ts then pass := pass + 1;
    else fails := array_append(fails, format('9 server_updated_at 没设好（新增 %s、修改后 %s）', coalesce(ts::text, 'null'), coalesce(ts2::text, 'null'))); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('9:' || sqlerrm));
  end;

  -- 11. 已还到哪一期（paid_through）：'2026-13'、'2026-00'、'26-12' → 拒绝；'2026-12'、'2026'、'' → 可以
  --     （第 10 项删号会删掉 B，放在最后）
  total := total + 1;
  begin
    ok := true;
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    select updated_at into ts from public.cards where id = ka;
    begin
      update public.cards set paid_through = '2026-13', updated_at = ts + interval '1 second' where id = ka;
      ok := false;
    exception when check_violation then null;
    end;
    begin
      update public.cards set paid_through = '2026-00', updated_at = ts + interval '1 second' where id = ka;
      ok := false;
    exception when check_violation then null;
    end;
    begin
      update public.cards set paid_through = '26-12', updated_at = ts + interval '1 second' where id = ka;
      ok := false;
    exception when check_violation then null;
    end;
    update public.cards set paid_through = '2026-12', updated_at = ts + interval '2 seconds' where id = ka;
    select paid_through into v from public.cards where id = ka;
    ok := ok and v = '2026-12';
    update public.cards set paid_through = '2026', updated_at = ts + interval '3 seconds' where id = ka;
    select paid_through into v from public.cards where id = ka;
    ok := ok and v = '2026';
    update public.cards set paid_through = '', updated_at = ts + interval '4 seconds' where id = ka;
    select paid_through into v from public.cards where id = ka;
    ok := ok and v = '';
    perform set_config('role', 'postgres', true);
    if ok then pass := pass + 1;
    else fails := array_append(fails, format('11 paid_through 的检查不对（最后读到 %s）', coalesce(v, 'null'))); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('11:' || sqlerrm));
  end;

  -- 10. 删号：auth.users 那列删掉 → 那个人的卡片跟着删（on delete cascade）；别人的卡不受影响
  total := total + 1;
  begin
    insert into public.cards (user_id, id, kind, type, name, due_kind, due_day, record_expense, start_on, updated_at)
    values (b, k10, 'other', '房贷', 'B 的房贷', 'monthly', 1, true, '2026-12-01', t0);
    select count(*) into n from public.cards where user_id = b;
    select count(*) into n3 from public.cards where user_id = a;
    delete from auth.users where id = b;
    select count(*) into n2 from public.cards where user_id = b;
    select count(*) into n4 from public.cards where user_id = a;
    if n >= 1 and n2 = 0 and n3 >= 1 and n4 = n3 then pass := pass + 1;
    else fails := array_append(fails, format('10 删号后卡片没跟着删（删前 %s 列、删后 %s 列；A 的 %s → %s 列）', n, n2, n3, n4)); end if;
  exception when others then fails := array_append(fails, ('10:' || sqlerrm));
  end;

  raise exception 'VERIFY cards: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
