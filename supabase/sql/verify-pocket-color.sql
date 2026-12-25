-- 记账 App · 15（Pocket 的颜色）的检查
--   PC0 栏位、约束、3 个函数的设定与权限、没有同名的两个；PC1 旧版的叫法（没有颜色）：建得起来，颜色是空的，其他跟以前一样；
--   PC2 建的时候选颜色：自己和朋友看到同一个；PC3 旧版的叫法改名字、额度：颜色留着；PC4 换颜色：6 个都存得进去，名字、额度、分期也照送的改；
--   PC5 不认得的颜色：建、改都整个不做；PC6 不是建的人改不了；PC7 同一个编号重按：还没有人记账的照新的颜色，有人记账又带分期的整个不改；
--   PC8 一般登录和没登录都叫不到；清单也带颜色
-- 用法：先跑过 15-pocket-color.sql，再 supabase db query --remote -f supabase/sql/verify-pocket-color.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY pocket-color: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、账目、Pocket 会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，就把整段讯息贴给 Claude；红字开头不是 VERIFY pocket-color 也请整段贴回来。
-- 每一项都包在自己的 begin … exception 里（写法同 verify-v49.sql）。测试用户、账目一律 …-000000000dxx 的假号段，邮箱一律假网域 @test.invalid。

do $$
declare
  a   uuid := '00000000-0000-4000-8000-000000000d01';  -- 甲：建 Pocket
  b   uuid := '00000000-0000-4000-8000-000000000d02';  -- 乙：加入 p1、p2
  p1  uuid := '00000000-0000-4000-8000-000000000d11';  -- 旧版建的
  p2  uuid := '00000000-0000-4000-8000-000000000d12';  -- 选了紫
  p3  uuid := '00000000-0000-4000-8000-000000000d13';
  tx  uuid := '00000000-0000-4000-8000-000000000d21';
  svcs text[] := array['svc.svc_pocket_create(uuid,uuid,text,bigint,text,text,date,date,text)', 'svc.svc_pocket_edit(uuid,uuid,text,bigint,text,date,date,text,text)'];
  tones text[] := array['lemon', 'aqua', 'orange', 'lilac', 'mint', 'sky'];
  t0  timestamptz := now() - interval '1 hour';
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  v   text;
  rl  text;
  j   jsonb;
  j2  jsonb;
  n   bigint;
begin
  insert into auth.users (instance_id, id, aud, role, email)
  select '00000000-0000-0000-0000-000000000000'::uuid, w.id, 'authenticated', 'authenticated', 'pc' || w.ord || '@test.invalid' from unnest(array[a, b]) with ordinality w(id, ord);

  -- PC0. 栏位、约束、函数
  total := total + 1;
  begin
    v := '';
    if not exists (select 1 from pg_attribute t where t.attrelid = 'private.pockets'::regclass and t.attname = 'color' and not t.attisdropped and not t.attnotnull and not t.atthasdef and t.atttypid = 'text'::regtype) then v := v || '栏位不对 '; end if;
    if not exists (select 1 from pg_constraint k where k.conrelid = 'private.pockets'::regclass and k.conname = 'pockets_color' and k.contype = 'c' and k.convalidated) then v := v || '约束不对 '; end if;
    select count(*) into n from unnest(svcs) f(sig) join pg_proc r on r.oid = to_regprocedure(f.sig)
     where r.prosecdef and r.provolatile = 'v' and 'search_path=""' = any (coalesce(r.proconfig, '{}')) and 'lock_timeout=3s' = any (coalesce(r.proconfig, '{}'));
    if n <> 2 then v := v || format('会写而且有3秒锁 %s 个 ', n); end if;
    if not exists (select 1 from pg_proc r where r.oid = 'private.pocket_json(uuid,uuid)'::regprocedure and r.prosecdef and r.provolatile = 's' and 'search_path=""' = any (coalesce(r.proconfig, '{}'))) then v := v || 'json函数不对 '; end if;
    if exists (select 1 from unnest(svcs || array['private.pocket_json(uuid,uuid)']) f(sig), unnest(array['anon', 'authenticated']) r(rl) where has_function_privilege(r.rl, f.sig, 'execute')) then v := v || '外人叫得到函数 '; end if;
    if exists (select 1 from unnest(svcs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then v := v || 'service_role叫不到 '; end if;
    if exists (select 1 from pg_proc r where r.pronamespace = 'svc'::regnamespace and r.proname like 'svc\_%' group by r.proname having count(*) > 1) then v := v || '有同名的两个函数 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PC0 结构不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PC0:' || sqlerrm));
  end;

  -- PC1. 旧版的叫法：照名字送，没有颜色
  total := total + 1;
  begin
    v := '';
    if svc.svc_pocket_create(p_user => a, p_id => p1, p_name => '旧的建法', p_limit => 100000, p_me => '甲') is distinct from p1 then v := v || '建不起来 '; end if;
    if svc.svc_pocket_join(b, svc.svc_pocket_invite_new(a, p1)->>'code', '乙')->>'r' is distinct from 'ok' then v := v || '乙加不进 '; end if;
    j := svc.svc_pocket_rows(p_user => b, p_pocket => p1, p_n => 1)->'pocket';
    if not j ? 'color' or j->'color' is distinct from 'null'::jsonb then v := v || '颜色应该是空的=' || coalesce((j->'color')::text, '没有这栏') || ' '; end if;
    if j->>'name' is distinct from '旧的建法' or j->>'limit_minor' is distinct from '100000' or j->'rules' is distinct from '[]'::jsonb or jsonb_array_length(j->'members') is distinct from 2 then v := v || '其他栏位变了 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PC1 旧的叫法:' || v)); end if;
  exception when others then fails := array_append(fails, ('PC1:' || sqlerrm));
  end;

  -- PC2. 建的时候选紫色：两个人看到同一个
  total := total + 1;
  begin
    v := '';
    if svc.svc_pocket_create(p_user => a, p_id => p2, p_name => '出去玩', p_limit => 5000, p_me => '甲', p_mode => 'month', p_color => 'lilac') is distinct from p2 then v := v || '建不起来 '; end if;
    if svc.svc_pocket_join(b, svc.svc_pocket_invite_new(a, p2)->>'code', '乙')->>'r' is distinct from 'ok' then v := v || '乙加不进 '; end if;
    if svc.svc_pocket_rows(a, p2, 1) #>> '{pocket,color}' is distinct from 'lilac' then v := v || '自己看到的不对 '; end if;
    if svc.svc_pocket_rows(b, p2, 1) #>> '{pocket,color}' is distinct from 'lilac' then v := v || '朋友看到的不对 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PC2 建的时候选:' || v)); end if;
  exception when others then fails := array_append(fails, ('PC2:' || sqlerrm));
  end;

  -- PC3. 旧版的手机改名字、额度，或没收到回应又按一次「建立」：颜色留着
  total := total + 1;
  begin
    v := '';
    if svc.svc_pocket_edit(p_user => a, p_pocket => p2, p_name => '改名', p_limit => 6000) is distinct from 'true'::jsonb then v := v || '改不动 '; end if;
    j := svc.svc_pocket_rows(b, p2, 1)->'pocket';
    if j->>'color' is distinct from 'lilac' or j->>'name' is distinct from '改名' or j->>'limit_minor' is distinct from '6000' then v := v || '回的不对=' || coalesce(j::text, 'null') || ' '; end if;
    perform svc.svc_pocket_create(p_user => a, p_id => p2, p_name => '再按一次', p_limit => 6500, p_me => '甲', p_mode => 'month');
    j := svc.svc_pocket_rows(b, p2, 1)->'pocket';
    if j->>'color' is distinct from 'lilac' or j->>'name' is distinct from '再按一次' then v := v || '再按一次建立不对=' || coalesce(j::text, 'null') || ' '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PC3 旧版改名:' || v)); end if;
  exception when others then fails := array_append(fails, ('PC3:' || sqlerrm));
  end;

  -- PC4. 换颜色：6 个都试；同时改名字、分期也照改
  total := total + 1;
  begin
    v := '';
    foreach rl in array tones loop
      if svc.svc_pocket_edit(p_user => a, p_pocket => p1, p_name => '家用', p_limit => 700, p_color => rl) is distinct from 'true'::jsonb then v := v || rl || '改不动 '; end if;
      if svc.svc_pocket_rows(b, p1, 1) #>> '{pocket,color}' is distinct from rl then v := v || rl || '没存 '; end if;
    end loop;
    if svc.svc_pocket_edit(a, p1, '家用', 800, 'month', null, null, 'none', 'mint') is distinct from 'true'::jsonb then v := v || '跟分期一起改不动 '; end if;
    j := svc.svc_pocket_rows(b, p1, 1)->'pocket';
    if j->>'color' is distinct from 'mint' or j->>'name' is distinct from '家用' or j->>'limit_minor' is distinct from '800' or j #>> '{rules,0,mode}' is distinct from 'month' then v := v || '回的不对=' || coalesce(j::text, 'null') || ' '; end if;
    -- 分期对不上 → changed，颜色也不改
    if svc.svc_pocket_edit(a, p1, '旧画面', 5, 'none', null, null, 'none', 'sky') is distinct from '"changed"'::jsonb then v := v || '旧画面没挡下 '; end if;
    if svc.svc_pocket_rows(b, p1, 1)->'pocket' is distinct from j then v := v || '挡下却改到了 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PC4 换颜色:' || v)); end if;
  exception when others then fails := array_append(fails, ('PC4:' || sqlerrm));
  end;

  -- PC5. 不认得的颜色：整个不做（pocket 函数会先挡，这里是最后一道）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_pocket_rows(a, p1, 1)->'pocket';
    begin perform svc.svc_pocket_edit(p_user => a, p_pocket => p1, p_name => '坏颜色', p_limit => 9, p_color => 'red'); v := v || '改成功了 '; exception when check_violation then null; end;
    begin perform svc.svc_pocket_create(p_user => a, p_id => p3, p_name => '坏颜色', p_limit => 9, p_me => '甲', p_color => 'LEMON'); v := v || '建起来了 '; exception when check_violation then null; end;
    if svc.svc_pocket_rows(a, p1, 1)->'pocket' is distinct from j then v := v || '名字额度被改到 '; end if;
    if exists (select 1 from private.pockets k where k.id = p3) or exists (select 1 from private.pocket_members m where m.pocket_id = p3) then v := v || '留下半个 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PC5 不认得的颜色:' || v)); end if;
  exception when others then fails := array_append(fails, ('PC5:' || sqlerrm));
  end;

  -- PC6. 不是建的人
  total := total + 1;
  begin
    v := '';
    j := svc.svc_pocket_rows(a, p1, 1)->'pocket';
    if svc.svc_pocket_edit(p_user => b, p_pocket => p1, p_name => '乙改的', p_limit => 1, p_color => 'aqua') is distinct from 'false'::jsonb then v := v || '不是false '; end if;
    if svc.svc_pocket_rows(a, p1, 1)->'pocket' is distinct from j then v := v || '改到了 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PC6 不是建的人:' || v)); end if;
  exception when others then fails := array_append(fails, ('PC6:' || sqlerrm));
  end;

  -- PC7. 同一个编号重按（没收到回应，换了颜色再按）
  total := total + 1;
  begin
    v := '';
    perform svc.svc_pocket_create(a, p3, '第一次', 100, '甲', 'none', null, null, 'orange');
    perform svc.svc_pocket_create(a, p3, '第二次', 200, '甲', 'none', null, null, 'sky');
    j := svc.svc_pocket_rows(a, p3, 1)->'pocket';
    if j->>'color' is distinct from 'sky' or j->>'name' is distinct from '第二次' then v := v || '没照新的=' || coalesce(j::text, 'null') || ' '; end if;
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, pocket_id) values (a, tx, 'expense', 100, 'food', '2026-12-05', '', t0, t0, p3);
    perform svc.svc_pocket_create(a, p3, '第三次', 300, '甲', 'none', null, null, 'aqua');
    if svc.svc_pocket_rows(a, p3, 1)->'pocket' is distinct from j then v := v || '有人记账了还改到 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PC7 重按:' || v)); end if;
  exception when others then fails := array_append(fails, ('PC7:' || sqlerrm));
  end;

  -- PC8. 一般登录、没登录都叫不到；清单也带颜色。下面四句只证明进不了 svc、private 两个 schema；函数自己的权限看 PC0
  total := total + 1;
  begin
    v := '';
    j2 := svc.svc_pocket_list(b);
    select string_agg(x->>'color', ',' order by x->>'id') into rl from jsonb_array_elements(j2) x;
    if rl is distinct from 'mint,lilac' then v := v || '清单=' || coalesce(rl, 'null') || ' '; end if;
    foreach rl in array array['anon', 'authenticated'] loop
      perform set_config('request.jwt.claims', json_build_object('role', rl, 'sub', a)::text, true);
      perform set_config('role', rl, true);
      begin perform svc.svc_pocket_edit(a, p1, 'x', 1, null, null, null, null, 'sky'); v := v || rl || '叫得到edit '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_create(a, p3, 'x', 1, 'x', null, null, null, 'sky'); v := v || rl || '叫得到create '; exception when insufficient_privilege then null; end;
      begin perform private.pocket_json(p1, a); v := v || rl || '叫得到json '; exception when insufficient_privilege then null; end;
      begin perform k.color from private.pockets k; v := v || rl || '读得到颜色 '; exception when insufficient_privilege then null; end;
      perform set_config('role', 'postgres', true);
    end loop;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PC8 谁叫得到:' || v)); end if;
  exception when others then fails := array_append(fails, ('PC8:' || sqlerrm));
  end;

  raise exception 'VERIFY pocket-color: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
