-- 记账 App · 17（头像）的检查
--   AV0 表、约束、3 个函数的设定与权限；AV1 甲放了照片：乙在清单、里面都看得到同一个版本，也拿得到那张；AV2 甲换一张：版本跟着换，乙拿到新的；
--   AV3 甲拿掉：乙看到空的；AV4 只拿到邀请码的、不相干的、只带一半的：都拿不到，回的话一模一样；
--   AV5 退出、被移出：别人看不到他、他也看不到别人，自己的照片还在；再加入就回来；AV6 一天 20 次，拿掉再放绕不过，隔天重新算；
--   AV7 样子不对、太长的不收，原来的不变；改自己的不会动到别人；AV8 删账号照片一起删；一般登录、没登录都叫不到
-- 用法：先跑过 17-avatar.sql，再 supabase db query --remote -f supabase/sql/verify-avatar.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY avatar: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、Pocket、照片会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，就把整段讯息贴给 Claude；红字开头不是 VERIFY avatar 也请整段贴回来。
-- 每一项都包在自己的 begin … exception 里（写法同 verify-pocket-color.sql）。测试用户一律 …-000000000exx 的假号段，邮箱一律假网域 @test.invalid。
-- 照片是编的字（不是真的图，这里只查谁拿得到、有没有换），失败讯息里也不印。

do $$
declare
  a   uuid := '00000000-0000-4000-8000-000000000e01';  -- 甲：建 Pocket
  b   uuid := '00000000-0000-4000-8000-000000000e02';  -- 乙：加入 p1
  c   uuid := '00000000-0000-4000-8000-000000000e03';  -- 丙：只拿到邀请码，没加入
  p1  uuid := '00000000-0000-4000-8000-000000000e11';
  svcs text[] := array['svc.svc_avatar_get(uuid,uuid,int)', 'svc.svc_avatar_set(uuid,text)'];
  pic1 text := '/9j/' || repeat('A', 96);
  pic2 text := '/9j/' || repeat('B', 96);
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  v   text;
  rl  text;
  cd  text;
  j   jsonb;
  j2  jsonb;
  n   bigint;
begin
  insert into auth.users (instance_id, id, aud, role, email)
  select '00000000-0000-0000-0000-000000000000'::uuid, w.id, 'authenticated', 'authenticated', 'av' || w.ord || '@test.invalid' from unnest(array[a, b, c]) with ordinality w(id, ord);

  -- AV0. 表、约束、函数
  total := total + 1;
  begin
    v := '';
    if not exists (select 1 from pg_class k where k.oid = 'private.avatars'::regclass and k.relrowsecurity) then v := v || '没开RLS '; end if;
    if exists (select 1 from unnest(array['anon', 'authenticated']) r(rl), unnest(array['select', 'insert', 'update', 'delete']) p(pr) where has_table_privilege(r.rl, 'private.avatars', p.pr)) then v := v || '外人碰得到表 '; end if;
    select count(*) into n from pg_constraint k where k.conrelid = 'private.avatars'::regclass and k.convalidated
       and ((k.conname in ('avatars_pair', 'avatars_size') and k.contype = 'c') or (k.contype = 'f' and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c'));
    if n <> 3 then v := v || format('约束 %s 个 ', n); end if;
    if not exists (select 1 from pg_proc r where r.oid = to_regprocedure('svc.svc_avatar_set(uuid,text)') and r.prosecdef and r.provolatile = 'v' and 'search_path=""' = any (coalesce(r.proconfig, '{}')) and 'lock_timeout=3s' = any (coalesce(r.proconfig, '{}'))) then v := v || '存的函数不对 '; end if;
    select count(*) into n from unnest(array['svc.svc_avatar_get(uuid,uuid,int)', 'private.pocket_json(uuid,uuid)']) f(sig) join pg_proc r on r.oid = to_regprocedure(f.sig)
     where r.prosecdef and r.provolatile = 's' and 'search_path=""' = any (coalesce(r.proconfig, '{}'));
    if n <> 2 then v := v || format('只读的函数 %s 个 ', n); end if;
    if exists (select 1 from unnest(svcs || array['private.pocket_json(uuid,uuid)']) f(sig), unnest(array['anon', 'authenticated']) r(rl) where has_function_privilege(r.rl, f.sig, 'execute')) then v := v || '外人叫得到函数 '; end if;
    if exists (select 1 from unnest(svcs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then v := v || 'service_role叫不到 '; end if;
    if exists (select 1 from pg_proc r where r.pronamespace = 'svc'::regnamespace and r.proname like 'svc\_%' group by r.proname having count(*) > 1) then v := v || '有同名的两个函数 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('AV0 结构不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AV0:' || sqlerrm));
  end;

  -- AV1. 甲放照片，乙看得到
  total := total + 1;
  begin
    v := '';
    perform svc.svc_pocket_create(p_user => a, p_id => p1, p_name => '家用', p_limit => 100000, p_me => '甲');
    cd := svc.svc_pocket_invite_new(a, p1)->>'code';
    if svc.svc_pocket_join(b, cd, '乙')->>'r' is distinct from 'ok' then v := v || '乙加不进 '; end if;
    j := svc.svc_pocket_rows(b, p1, 1);
    if not (j #> '{pocket,members,0}') ? 'av' or j #>> '{pocket,members,0,av}' is not null or j #>> '{pocket,members,1,av}' is not null then v := v || '还没放就有 '; end if;
    if svc.svc_avatar_get(b, p1, 1) is distinct from jsonb_build_object('v', null) then v := v || '还没放就拿得到 '; end if;
    j := svc.svc_avatar_set(a, pic1);
    if j->>'r' is distinct from 'ok' or j->>'v' is null then v := v || '放不进去 '; end if;
    if svc.svc_pocket_rows(b, p1, 1) #>> '{pocket,members,0,av}' is distinct from j->>'v' then v := v || '乙在里面看不到 '; end if;
    if svc.svc_pocket_list(b) #>> '{0,members,0,av}' is distinct from j->>'v' then v := v || '乙在清单看不到 '; end if;
    if svc.svc_pocket_list(a) #>> '{0,members,0,av}' is distinct from j->>'v' then v := v || '甲在清单看不到自己 '; end if;
    if svc.svc_pocket_rows(b, p1, 1) #>> '{pocket,members,1,av}' is not null then v := v || '乙没放却有 '; end if;
    if svc.svc_avatar_get(b, p1, 1) is distinct from jsonb_build_object('v', j->>'v', 'jpeg', pic1) then v := v || '乙拿到的不对 '; end if;
    if svc.svc_avatar_get(a) is distinct from jsonb_build_object('v', j->>'v', 'jpeg', pic1) then v := v || '甲拿自己的不对 '; end if;
    if svc.svc_avatar_get(b) is distinct from jsonb_build_object('v', null) then v := v || '乙没放却拿得到 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('AV1 看得到:' || v)); end if;
  exception when others then fails := array_append(fails, ('AV1:' || sqlerrm));
  end;

  -- AV2. 甲换一张
  total := total + 1;
  begin
    v := '';
    j := svc.svc_avatar_get(a);
    j2 := svc.svc_avatar_set(a, pic2);
    if j2->>'r' is distinct from 'ok' or j2->>'v' is null or j2->>'v' is not distinct from j->>'v' then v := v || '版本没换 '; end if;
    if svc.svc_pocket_rows(b, p1, 1) #>> '{pocket,members,0,av}' is distinct from j2->>'v' then v := v || '乙看到的版本不对 '; end if;
    if svc.svc_avatar_get(b, p1, 1) is distinct from jsonb_build_object('v', j2->>'v', 'jpeg', pic2) then v := v || '乙拿到的不是新的 '; end if;
    select count(*) into n from private.avatars t where t.user_id = a;
    if n <> 1 then v := v || format('甲有 %s 行 ', n); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('AV2 换一张:' || v)); end if;
  exception when others then fails := array_append(fails, ('AV2:' || sqlerrm));
  end;

  -- AV3. 甲拿掉
  total := total + 1;
  begin
    v := '';
    if svc.svc_avatar_set(a, null) is distinct from jsonb_build_object('r', 'ok', 'v', null) then v := v || '拿不掉 '; end if;
    if svc.svc_pocket_rows(b, p1, 1) #>> '{pocket,members,0,av}' is not null then v := v || '乙还看得到 '; end if;
    if svc.svc_avatar_get(b, p1, 1) is distinct from jsonb_build_object('v', null) or svc.svc_avatar_get(a) is distinct from jsonb_build_object('v', null) then v := v || '还拿得到 '; end if;
    if not exists (select 1 from private.avatars t where t.user_id = a and t.v is null and t.jpeg is null and t.times = 2) then v := v || '照片没清掉或次数不对 '; end if;
    if svc.svc_avatar_set(c, null) is distinct from jsonb_build_object('r', 'ok', 'v', null) then v := v || '没放过的人拿掉会坏 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('AV3 拿掉:' || v)); end if;
  exception when others then fails := array_append(fails, ('AV3:' || sqlerrm));
  end;

  -- AV4. 看不到的人：丙有邀请码但没加入；只带一半；不存在的 Pocket、号码
  total := total + 1;
  begin
    v := '';
    perform svc.svc_avatar_set(a, pic1);
    if svc.svc_avatar_get(c, p1, 1) is distinct from jsonb_build_object('v', null) then v := v || '丙拿得到 '; end if;
    if svc.svc_pocket_rows(c, p1, 1) is not null then v := v || '丙看得到里面 '; end if;
    if strpos(coalesce(svc.svc_pocket_list(c)::text, ''), '"av"') > 0 then v := v || '丙的清单有人 '; end if;
    -- 用甲来问：甲自己有照片，只带一半要是被当成「拿自己的」才看得出来
    if svc.svc_avatar_get(a, p1, null) is distinct from jsonb_build_object('v', null) or svc.svc_avatar_get(a, null, 1) is distinct from jsonb_build_object('v', null) then v := v || '只带一半也拿得到 '; end if;
    if svc.svc_avatar_get(b, p1, 9) is distinct from jsonb_build_object('v', null) or svc.svc_avatar_get(b, gen_random_uuid(), 1) is distinct from jsonb_build_object('v', null) then v := v || '不存在的不是同一句 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('AV4 看不到的人:' || v)); end if;
  exception when others then fails := array_append(fails, ('AV4:' || sqlerrm));
  end;

  -- AV5. 乙退出、再加入、被移出
  total := total + 1;
  begin
    v := '';
    j := svc.svc_avatar_set(b, pic2);
    if svc.svc_avatar_get(a, p1, 2)->>'v' is distinct from j->>'v' then v := v || '甲先看不到乙 '; end if;
    perform svc.svc_pocket_leave(b, p1);
    if svc.svc_pocket_rows(a, p1, 1) #>> '{pocket,members,1,left}' is distinct from 'true' or svc.svc_pocket_rows(a, p1, 1) #>> '{pocket,members,1,av}' is not null then v := v || '退出了甲还看得到版本 '; end if;
    if svc.svc_avatar_get(a, p1, 2) is distinct from jsonb_build_object('v', null) then v := v || '退出了甲还拿得到 '; end if;
    if svc.svc_avatar_get(b, p1, 1) is distinct from jsonb_build_object('v', null) or svc.svc_avatar_get(b, p1, 2) is distinct from jsonb_build_object('v', null) then v := v || '退出的人还拿得到 '; end if;
    if svc.svc_avatar_get(b)->>'v' is distinct from j->>'v' then v := v || '自己的不见了 '; end if;
    if svc.svc_pocket_join(b, cd, '乙')->>'r' is distinct from 'ok' then v := v || '再加不进 '; end if;
    if svc.svc_avatar_get(a, p1, 2)->>'v' is distinct from j->>'v' then v := v || '再加入没回来 '; end if;
    perform svc.svc_pocket_remove(a, p1, 2);
    if svc.svc_pocket_rows(a, p1, 1) #>> '{pocket,members,1,av}' is not null or svc.svc_avatar_get(a, p1, 2) is distinct from jsonb_build_object('v', null) then v := v || '移出了还看得到 '; end if;
    if svc.svc_avatar_get(b, p1, 1) is distinct from jsonb_build_object('v', null) then v := v || '被移出的人还拿得到 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('AV5 退出、移出:' || v)); end if;
  exception when others then fails := array_append(fails, ('AV5:' || sqlerrm));
  end;

  -- AV6. 一天 20 次
  total := total + 1;
  begin
    v := '';
    update private.avatars t set times = 19 where t.user_id = a;
    j := svc.svc_avatar_set(a, pic1);
    if j->>'r' is distinct from 'ok' then v := v || '第20次不行 '; end if;
    if svc.svc_avatar_set(a, pic2) is distinct from jsonb_build_object('r', 'limited') then v := v || '第21次可以 '; end if;
    if svc.svc_avatar_get(a) is distinct from jsonb_build_object('v', j->>'v', 'jpeg', pic1) then v := v || '挡下却换了 '; end if;
    if svc.svc_avatar_set(a, null)->>'r' is distinct from 'ok' then v := v || '用完了拿不掉 '; end if;
    if svc.svc_avatar_get(b)->>'v' is null then v := v || '甲拿掉连乙的也没了 '; end if;
    if svc.svc_avatar_set(a, pic2)->>'r' is distinct from 'limited' then v := v || '拿掉就能再放 '; end if;
    update private.avatars t set day = t.day - 1 where t.user_id = a;
    if svc.svc_avatar_set(a, pic2)->>'r' is distinct from 'ok' then v := v || '隔天还不行 '; end if;
    if not exists (select 1 from private.avatars t where t.user_id = a and t.times = 1 and t.day = private.pocket_day(now())) then v := v || '隔天没重新算 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('AV6 一天20次:' || v)); end if;
  exception when others then fails := array_append(fails, ('AV6:' || sqlerrm));
  end;

  -- AV7. 不收的；只动自己
  total := total + 1;
  begin
    v := '';
    j := svc.svc_avatar_get(a);
    j2 := svc.svc_avatar_get(b);
    foreach rl in array array['', '/9j/', 'iVBORw0KGgoAAAAA', '/9j/AAA', '/9j/AA*A', '/9j/AAAA' || chr(10), '/9j/' || repeat('A', 81920)] loop
      if svc.svc_avatar_set(a, rl) is distinct from jsonb_build_object('r', 'bad') then v := v || format('长度%s的收了 ', char_length(rl)); end if;
    end loop;
    -- 分两句：写在同一句会看到存之前的样子
    if svc.svc_avatar_set(c, 'x')->>'r' is distinct from 'bad' then v := v || '坏的收了 '; end if;
    if exists (select 1 from private.avatars t where t.user_id = c) then v := v || '不收的留下一行 '; end if;
    if svc.svc_avatar_get(a) is distinct from j then v := v || '不收却改到了 '; end if;
    if svc.svc_avatar_set(a, '/9j/' || repeat('A', 81916))->>'r' is distinct from 'ok' then v := v || '刚好60KB的不收 '; end if;
    if svc.svc_avatar_get(b) is distinct from j2 then v := v || '动到乙的 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('AV7 不收的:' || v)); end if;
  exception when others then fails := array_append(fails, ('AV7:' || sqlerrm));
  end;

  -- AV8. 删账号；谁叫得到
  total := total + 1;
  begin
    v := '';
    if not exists (select 1 from private.avatars t where t.user_id = b) then v := v || '乙本来就没有 '; end if;
    -- 账号已经不在（刚好同时删掉）还送照片：资料库自己挡，讯息里没有照片
    delete from auth.users u where u.id = b;
    begin perform svc.svc_avatar_set(b, pic1); v := v || '没有账号也收 '; exception when foreign_key_violation then if strpos(sqlerrm, '/9j/') > 0 then v := v || '讯息带照片 '; end if; end;
    if exists (select 1 from private.avatars t where t.user_id = b) then v := v || '删了账号照片还在 '; end if;
    foreach rl in array array['anon', 'authenticated'] loop
      perform set_config('request.jwt.claims', json_build_object('role', rl, 'sub', a)::text, true);
      perform set_config('role', rl, true);
      begin perform svc.svc_avatar_get(a); v := v || rl || '叫得到get '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_avatar_set(a, null); v := v || rl || '叫得到set '; exception when insufficient_privilege then null; end;
      begin perform t.v from private.avatars t; v := v || rl || '读得到表 '; exception when insufficient_privilege then null; end;
      perform set_config('role', 'postgres', true);
    end loop;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('AV8 删账号、谁叫得到:' || v)); end if;
  exception when others then fails := array_append(fails, ('AV8:' || sqlerrm));
  end;

  raise exception 'VERIFY avatar: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
