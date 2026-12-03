-- 记账 App · 05 自动记账分类（svc.svc_auto_category）的检查
--   AC0 结构与权限；AC1 第一次建；AC2 第二次不动；AC3 改过名、换过图示不盖回；AC4 删掉的不复活；
--   AC5 别人的分类不受影响；AC6 没有任何分类 → sort 6；AC7 已有 sort 2147483647 → 1000000、不报错；
--   AC8 没有自动记账钥匙 → 报错、没建；AC9 同名说明测试（已知限制）；AC10 参数不合格 → 报错；AC11 已有同 id 的收入分类 → 照实回传、不动
-- 用法：先跑过 05-auto-category.sql，再 supabase db query --remote -f supabase/sql/verify-auto-category.sql --yes（或贴到 SQL Editor 按 Run）。
--       预演：把 05-auto-category.sql 的内容（拿掉 begin; 与 commit;）接在这一段前面，包在同一个交易里跑，最后整个撤回。
-- 结果：一定会出现一个「错误」，内容是 VERIFY auto-category: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、钥匙、分类会全部自动撤回，不留垃圾。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 测试用 user id 用 …000000000d01 起的假号段；邮箱一律假网域 @test.invalid。名字一律假的。
-- 整段在同一个交易里跑，now() 从头到尾是同一个时间：模拟 App 改名／删除时，updated_at 要比旧的大（不然 lww_guard 会静默略过）。

do $$
declare
  ua uuid := '00000000-0000-4000-8000-000000000d01';  -- 主角（AC1–AC4）：有钥匙、有几个分类
  ub uuid := '00000000-0000-4000-8000-000000000d02';  -- 别人（AC5）
  uc uuid := '00000000-0000-4000-8000-000000000d03';  -- 没有任何分类（AC6）
  ud uuid := '00000000-0000-4000-8000-000000000d04';  -- 已有 sort 2147483647 的支出分类（AC7）
  ue uuid := '00000000-0000-4000-8000-000000000d05';  -- 没有自动记账钥匙（AC8）
  uf uuid := '00000000-0000-4000-8000-000000000d06';  -- 已有同名的支出分类（AC9）
  ug uuid := '00000000-0000-4000-8000-000000000d07';  -- 参数不合格（AC10）
  uh uuid := '00000000-0000-4000-8000-000000000d08';  -- 已有 id auto_tng 的收入分类（AC11）
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  ok boolean;
  v  text;
  j  jsonb;
  n  int;
  r  public.categories;
  t0 timestamptz;
begin
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data)
  values ('00000000-0000-0000-0000-000000000000', ua, 'authenticated', 'authenticated', 'uacat@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ub, 'authenticated', 'authenticated', 'ubcat@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uc, 'authenticated', 'authenticated', 'uccat@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ud, 'authenticated', 'authenticated', 'udcat@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ue, 'authenticated', 'authenticated', 'uecat@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uf, 'authenticated', 'authenticated', 'ufcat@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ug, 'authenticated', 'authenticated', 'ugcat@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uh, 'authenticated', 'authenticated', 'uhcat@test.invalid', '{"kind":"email"}');
  -- 有自动记账钥匙的人（ue 没有）。假钥匙的 sha256（64 个十六进位字；不是真的 sha256，只要格式对）
  insert into private.auto_keys (user_id, key_hash)
  values (ua, md5('cat-ha') || md5('cat-ha-2')), (ub, md5('cat-hb') || md5('cat-hb-2')), (uc, md5('cat-hc') || md5('cat-hc-2')),
         (ud, md5('cat-hd') || md5('cat-hd-2')), (uf, md5('cat-hf') || md5('cat-hf-2')), (ug, md5('cat-hg') || md5('cat-hg-2')),
         (uh, md5('cat-hh') || md5('cat-hh-2'));
  -- 原本就有的分类
  insert into public.categories (user_id, id, kind, name, icon, sort, updated_at, deleted)
  values (ua, 'food', 'expense', '假餐饮', 'food', 0, now(), false),
         (ua, 'zz_gone', 'expense', '假删掉的', 'other', 9, now(), true),     -- 删掉的也算进 sort
         (ua, 'salary', 'income', '假工资', 'salary', 20, now(), false),      -- 收入不算进 sort
         (ub, 'food', 'expense', '假餐饮B', 'food', 3, now(), false),
         (ud, 'big', 'expense', '假大号', 'other', 2147483647, now(), false),
         (uf, 'my_tng', 'expense', '假分类甲', 'phone', 2, now(), false),
         (uh, 'auto_tng', 'income', '假收入分类', 'other', 4, now(), false);

  -- AC0. 结构与权限：definer、search_path = ''、lock_timeout 3s；anon／authenticated 不能执行、service_role 能
  total := total + 1;
  begin
    v := '';
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure('svc.svc_auto_category(uuid,text,text,text)')
                    and p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}'))
                    and 'lock_timeout=3s' = any(coalesce(p.proconfig, '{}'))) then
      v := v || '函数设定 ';
    end if;
    if has_function_privilege('anon', 'svc.svc_auto_category(uuid,text,text,text)', 'execute')
       or has_function_privilege('authenticated', 'svc.svc_auto_category(uuid,text,text,text)', 'execute') then
      v := v || '开放给一般用户 ';
    end if;
    if not has_function_privilege('service_role', 'svc.svc_auto_category(uuid,text,text,text)', 'execute') then
      v := v || 'service_role不能用 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC0 结构／权限不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC0:' || sqlerrm));
  end;

  -- AC1. 第一次建：回 created true；支出、名字与图示照参数、没删；
  --      sort＝这个人支出分类（含删掉的 9）最大值 +1 = 10（收入的 20 不算）；server_updated_at 有值（App 增量同步拉得到）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_category(ua, 'auto_tng', '假分类甲', 'phone');
    if j is distinct from jsonb_build_object('id', 'auto_tng', 'name', '假分类甲', 'kind', 'expense', 'sort', 10, 'deleted', false, 'created', true) then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    select * into r from public.categories c where c.user_id = ua and c.id = 'auto_tng';
    if not found or r.kind <> 'expense' or r.name <> '假分类甲' or r.icon <> 'phone' or r.sort <> 10 or r.deleted
       or r.server_updated_at is null then
      v := v || '那一列不对 ';
    end if;
    t0 := r.server_updated_at;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC1 第一次建不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC1:' || sqlerrm));
  end;

  -- AC2. 第二次（名字、图示不同）：不动、回 created false；还是只有一列；server_updated_at 没变（App 不会当成有修改）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_category(ua, 'auto_tng', '假分类乙', 'other');
    if j is distinct from jsonb_build_object('id', 'auto_tng', 'name', '假分类甲', 'kind', 'expense', 'sort', 10, 'deleted', false, 'created', false) then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    select count(*) into n from public.categories c where c.user_id = ua and c.id = 'auto_tng';
    select * into r from public.categories c where c.user_id = ua and c.id = 'auto_tng';
    if n <> 1 or r.name <> '假分类甲' or r.icon <> 'phone' or r.sort <> 10 or r.server_updated_at is distinct from t0 then
      v := v || format('那一列被动了(列数%s) ', n);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC2 第二次不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC2:' || sqlerrm));
  end;

  -- AC3. 用户在 App 改过名、换过图示（updated_at 较新）→ 再叫不盖回，回传改过的名字
  total := total + 1;
  begin
    v := '';
    update public.categories set name = '假改过的名字', icon = 'food', updated_at = updated_at + interval '1 second'
     where user_id = ua and id = 'auto_tng';
    j := svc.svc_auto_category(ua, 'auto_tng', '假分类甲', 'phone');
    if j is distinct from jsonb_build_object('id', 'auto_tng', 'name', '假改过的名字', 'kind', 'expense', 'sort', 10, 'deleted', false, 'created', false) then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    if not exists (select 1 from public.categories c where c.user_id = ua and c.id = 'auto_tng'
                    and c.name = '假改过的名字' and c.icon = 'food' and not c.deleted) then
      v := v || '被盖回 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC3 改名后不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC3:' || sqlerrm));
  end;

  -- AC4. 用户删掉这个分类 → 再叫不复活，回 deleted true、created false
  total := total + 1;
  begin
    v := '';
    update public.categories set deleted = true, updated_at = updated_at + interval '1 second'
     where user_id = ua and id = 'auto_tng';
    j := svc.svc_auto_category(ua, 'auto_tng', '假分类甲', 'phone');
    if j->>'deleted' is distinct from 'true' or j->>'created' is distinct from 'false' or j->>'name' is distinct from '假改过的名字' then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    if not exists (select 1 from public.categories c where c.user_id = ua and c.id = 'auto_tng' and c.deleted) then
      v := v || '复活了 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC4 删掉后不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC4:' || sqlerrm));
  end;

  -- AC5. 别人：ua 的几次呼叫没动到 ub；ub 自己叫才建 ub 的（支出最大 3 → 至少 6）；ub 的旧分类、ua 的那一列都不变
  total := total + 1;
  begin
    v := '';
    select count(*) into n from public.categories c where c.user_id = ub;
    if n <> 1 or exists (select 1 from public.categories c where c.user_id = ub and c.id = 'auto_tng') then
      v := v || format('呼叫前别人被动了(列数%s) ', n);
    end if;
    j := svc.svc_auto_category(ub, 'auto_tng', '假分类甲', 'phone');
    if j->>'created' is distinct from 'true' or (j->>'sort')::int is distinct from 6 then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    if not exists (select 1 from public.categories c where c.user_id = ub and c.id = 'food'
                    and c.name = '假餐饮B' and c.sort = 3 and not c.deleted)
       or not exists (select 1 from public.categories c where c.user_id = ua and c.id = 'auto_tng'
                       and c.deleted and c.name = '假改过的名字') then
      v := v || '旧分类被动了 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC5 别人的分类不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC5:' || sqlerrm));
  end;

  -- AC6. 没有任何分类的人 → sort 6（排在 App 内建支出分类 0–5 后面）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_category(uc, 'auto_tng', '假分类甲', 'phone');
    if (j->>'sort')::int is distinct from 6 or j->>'created' is distinct from 'true' or j->>'kind' is distinct from 'expense' then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC6 没有分类不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC6:' || sqlerrm));
  end;

  -- AC7. 已有 sort 2147483647（integer 最大值）的支出分类 → 新的 sort＝1000000（上限）、不报错（先转 bigint 才 +1）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_category(ud, 'auto_tng', '假分类甲', 'phone');
    if (j->>'sort')::int is distinct from 1000000 or j->>'created' is distinct from 'true' then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC7 sort 上限不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC7:' || sqlerrm));
  end;

  -- AC8. 没有自动记账钥匙的人 → 一定是 raise exception（sqlstate P0001、讯息有「钥匙」）、没建任何分类
  total := total + 1;
  begin
    v := '';
    begin
      perform svc.svc_auto_category(ue, 'auto_tng', '假分类甲', 'phone');
      v := v || '没钥匙没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '钥匙') = 0 then
      v := v || '没钥匙错误不对:' || sqlerrm || ' ';
    end if;
    end;
    if exists (select 1 from public.categories c where c.user_id = ue) then
      v := v || '没钥匙也建了 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC8 没钥匙不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC8:' || sqlerrm));
  end;

  -- AC9. 同名（已知限制的说明测试）：已有同名、不同 id 的支出分类 → 照样建出 auto_tng，同名两个
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_category(uf, 'auto_tng', '假分类甲', 'phone');
    select count(*) into n from public.categories c where c.user_id = uf and c.name = '假分类甲';
    if j->>'created' is distinct from 'true' or n <> 2 then
      v := v || format('同名列数%s 回传=%s ', n, coalesce(j::text, 'null'));
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC9 同名说明不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC9:' || sqlerrm));
  end;

  -- AC10. 参数不合格（11 种）→ 一律 raise exception（sqlstate P0001、讯息有「参数」）、没建任何分类
  total := total + 1;
  begin
    v := '';
    begin
      perform svc.svc_auto_category(null, 'auto_tng', '假分类甲', 'phone');
      v := v || 'user空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || 'user空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_category(ug, null, '假分类甲', 'phone');
      v := v || 'id空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || 'id空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_category(ug, 'tng', '假分类甲', 'phone');
      v := v || 'id不是auto开头没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || 'id不是auto开头错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_category(ug, 'auto_TNG', '假分类甲', 'phone');
      v := v || 'id大写没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || 'id大写错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_category(ug, 'auto_tng', null, 'phone');
      v := v || '名字null没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '名字null错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_category(ug, 'auto_tng', '', 'phone');
      v := v || '名字空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '名字空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_category(ug, 'auto_tng', ' 假分类甲 ', 'phone');
      v := v || '名字前后空白没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '名字前后空白错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_category(ug, 'auto_tng', repeat('甲', 31), 'phone');
      v := v || '名字31字没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '名字31字错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_category(ug, 'auto_tng', '假分类甲', null);
      v := v || '图示null没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '图示null错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_category(ug, 'auto_tng', '假分类甲', '');
      v := v || '图示空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '图示空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_category(ug, 'auto_tng', '假分类甲', repeat('x', 31));
      v := v || '图示31字没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '图示31字错误不对:' || sqlerrm || ' ';
    end if;
    end;
    if exists (select 1 from public.categories c where c.user_id = ug) then
      v := v || '不合格也建了 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC10 参数检查不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC10:' || sqlerrm));
  end;

  -- AC11. 已有 id auto_tng 但是收入分类（不该发生，防御用）→ 不动它、照实回传 kind income（Edge 看到不是支出就改记「其他」）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_category(uh, 'auto_tng', '假分类甲', 'phone');
    if j is distinct from jsonb_build_object('id', 'auto_tng', 'name', '假收入分类', 'kind', 'income', 'sort', 4, 'deleted', false, 'created', false) then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    if not exists (select 1 from public.categories c where c.user_id = uh and c.id = 'auto_tng'
                    and c.kind = 'income' and c.name = '假收入分类' and c.icon = 'other' and c.sort = 4) then
      v := v || '被改了 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AC11 收入同 id 不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AC11:' || sqlerrm));
  end;

  -- ======================= 结尾（之后的检查加在这一段前面） =======================
  raise exception 'VERIFY auto-category: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
