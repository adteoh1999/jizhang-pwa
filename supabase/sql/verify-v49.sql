-- 记账 App · 12（Pocket 多久重新算）、13（查 Telegram 编号）的检查
--   PP0 结构与权限：规则表锁住、删 Pocket 跟着删、8 个函数的设定、svc_pocket_* 没有同名的两个；
--   PP1 v4.8 的叫法（没有新参数）三个都叫得通，回的跟以前一样；PP2 每一天算在哪一期；
--   PP3 每个月：只改这个月起的额度；另一台画面还是旧的 → changed，什么都没改；PP4 自定义、下一期、重叠 → overlap，什么都没改；结束了没有账的那期改掉、不留；
--   PP5 自定义结束了改回每个月：里面有账的那一期留着（拿 custom 盖它 → changed）、没有账的不留、以前月份的额度不变；PP6 只拿某一期、加上以后的账，各期加起来＝累计；
--   PP7 马来西亚的日子、一般登录和没登录都叫不到；PP8 查 Telegram 编号：有连、没连；删 Pocket 规则跟着删
-- 用法：先跑过 12-pocket-period.sql、13-tg-chat.sql，再 supabase db query --remote -f supabase/sql/verify-v49.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY v49: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、账目、Pocket 会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，就把整段讯息贴给 Claude；红字开头不是 VERIFY v49 也请整段贴回来。
-- 每一项都包在自己的 begin … exception 里（写法同 verify-pocket.sql）。测试用户、账目一律 …-000000000cxx 的假号段，邮箱一律假网域 @test.invalid。

do $$
declare
  a   uuid := '00000000-0000-4000-8000-000000000c01';  -- 甲：建 Pocket
  b   uuid := '00000000-0000-4000-8000-000000000c02';  -- 乙：加入 p1
  p1  uuid := '00000000-0000-4000-8000-000000000c11';
  p2  uuid := '00000000-0000-4000-8000-000000000c12';
  p3  uuid := '00000000-0000-4000-8000-000000000c13';
  tx  uuid[] := array['00000000-0000-4000-8000-000000000c21', '00000000-0000-4000-8000-000000000c22', '00000000-0000-4000-8000-000000000c23', '00000000-0000-4000-8000-000000000c24']::uuid[];
  fns text[] := array['private.pocket_day(timestamptz)', 'private.pocket_key(uuid,date)', 'private.pocket_json(uuid,uuid)', 'svc.svc_pocket_rows(uuid,uuid,int,text,date)', 'svc.svc_tg_chat(uuid)',
                      'private.pocket_rule_set(uuid,text,date,date,bigint,text,date)', 'svc.svc_pocket_create(uuid,uuid,text,bigint,text,text,date,date,text)', 'svc.svc_pocket_edit(uuid,uuid,text,bigint,text,date,date,text,text)'];
  t0  timestamptz := now() - interval '1 hour';
  tdy date := '2026-12-10';                            -- 检查里的「今天」
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  v   text;
  rl  text;
  j   jsonb;
  j2  jsonb;
  n   bigint;
  n2  bigint;
begin
  insert into auth.users (instance_id, id, aud, role, email)
  select '00000000-0000-0000-0000-000000000000'::uuid, w.id, 'authenticated', 'authenticated', 'pp' || w.ord || '@test.invalid' from unnest(array[a, b]) with ordinality w(id, ord);

  -- PP0. 结构与权限
  total := total + 1;
  begin
    v := '';
    if (select x.relrowsecurity from pg_class x where x.oid = to_regclass('private.pocket_rules')) is distinct from true then v := v || '规则表RLS没开 '; end if;
    if exists (select 1 from pg_policy pol where pol.polrelid = 'private.pocket_rules'::regclass) then v := v || '规则表有policy '; end if;
    if (select count(*) from pg_constraint k where k.conrelid = 'private.pocket_rules'::regclass and k.contype = 'f' and k.confdeltype = 'c') <> 1 then v := v || '删Pocket不会跟着删 '; end if;
    if exists (select 1 from unnest(array['anon', 'authenticated']) r(rl) where has_table_privilege(r.rl, 'private.pocket_rules', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) then v := v || '规则表开放了 '; end if;
    select count(*) filter (where r.provolatile = 's' and f.ord <= 5), count(*) filter (where r.provolatile = 'v' and f.ord > 5 and 'lock_timeout=3s' = any (coalesce(r.proconfig, '{}')))
      into n, n2 from unnest(fns) with ordinality f(sig, ord) join pg_proc r on r.oid = to_regprocedure(f.sig) where r.prosecdef and 'search_path=""' = any (coalesce(r.proconfig, '{}'));
    if n <> 5 or n2 <> 3 then v := v || format('唯读 %s 个、会写而且有3秒锁 %s 个 ', n, n2); end if;
    if exists (select 1 from unnest(fns) f(sig), unnest(array['anon', 'authenticated']) r(rl) where has_function_privilege(r.rl, f.sig, 'execute')) then v := v || '外人叫得到函数 '; end if;
    if exists (select 1 from unnest(fns) f(sig) where f.sig like 'svc.%' and not has_function_privilege('service_role', f.sig, 'execute')) then v := v || 'service_role叫不到 '; end if;
    if exists (select 1 from pg_proc r where r.pronamespace = 'svc'::regnamespace and r.proname like 'svc\_%' group by r.proname having count(*) > 1) then v := v || '有同名的两个函数 '; end if;
    select count(*) into n from pg_proc r where r.pronamespace = 'svc'::regnamespace and r.proname like 'svc\_pocket\_%' and r.proname not in ('svc_pocket_split', 'svc_pocket_give', 'svc_pocket_ungive');  -- 后面三个是 20 加的，由 verify-pocket-split 看
    if n <> 11 then v := v || format('svc_pocket_有 %s 个 ', n); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PP0 结构不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PP0:' || sqlerrm));
  end;

  -- PP1. v4.8 的叫法：只有旧的参数，照名字送（PostgREST 就是这样叫）
  total := total + 1;
  begin
    v := '';
    if svc.svc_pocket_create(p_user => a, p_id => p1, p_name => '旧的建法', p_limit => 100000, p_me => '甲') is distinct from p1 then v := v || '建不起来 '; end if;
    if svc.svc_pocket_join(b, svc.svc_pocket_invite_new(a, p1)->>'code', '乙')->>'r' is distinct from 'ok' then v := v || '乙加不进 '; end if;
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, pocket_id)
    values (a, tx[1], 'expense', 100, 'food', '2026-11-20', '', t0, t0, p1), (a, tx[2], 'expense', 200, 'food', '2026-12-05', '', t0, t0, p1),
           (a, tx[3], 'expense', 400, 'food', '2026-12-25', '', t0, t0, p1), (a, tx[4], 'expense', 800, 'food', '2027-01-03', '', t0, t0, p1);
    if svc.svc_pocket_edit(p_user => a, p_pocket => p1, p_name => '改名', p_limit => 1000) is distinct from 'true'::jsonb then v := v || '改不动 '; end if;
    if svc.svc_pocket_edit(p_user => b, p_pocket => p1, p_name => '乙改的', p_limit => 1) is distinct from 'false'::jsonb then v := v || '不是建的人改得动 '; end if;
    j := svc.svc_pocket_rows(p_user => b, p_pocket => p1, p_n => 30);
    if j #>> '{pocket,name}' is distinct from '改名' or j #>> '{pocket,limit_minor}' is distinct from '1000' or j #> '{pocket,rules}' is distinct from '[]'::jsonb
       or jsonb_array_length(j->'rows') is distinct from 4 or j #>> '{pocket,members,0,spent}' is distinct from '1500' or j #> '{pocket,members,0,by}' is distinct from '{"all": 1500}'::jsonb
       or j #> '{pocket,members,1,by}' is distinct from 'null'::jsonb then
      v := v || '回的不对=' || coalesce(j::text, 'null') || ' ';
    end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PP1 旧的叫法:' || v)); end if;
  exception when others then fails := array_append(fails, ('PP1:' || sqlerrm));
  end;

  -- PP2. 期名：每个月 1000 → 12 月 24–28 日自定义 500
  total := total + 1;
  begin
    v := '';
    if private.pocket_key(p1, '2026-12-05') is distinct from 'all' then v := v || '没有规则 '; end if;
    if private.pocket_rule_set(p1, 'month', null, null, 1000, 'none', tdy) is distinct from 'ok' then v := v || '换按月 '; end if;
    if private.pocket_key(p1, '2026-12-31') is distinct from '2026-12' then v := v || '按月 '; end if;  -- 先改再查要分两句，同一句会查到改之前的
    if private.pocket_rule_set(p1, 'custom', '2026-12-24', '2026-12-28', 500, 'month', tdy) is distinct from 'ok' then v := v || '换自定义 '; end if;
    select string_agg(private.pocket_key(p1, d.x), ',' order by d.x) into rl from unnest(array['2026-12-23', '2026-12-24', '2026-12-28', '2026-12-29']::date[]) d(x);
    if rl is distinct from '2026-12,2026-12-24,2026-12-24,next' then v := v || '自定义=' || coalesce(rl, 'null') || ' '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PP2 期名:' || v)); end if;
  exception when others then fails := array_append(fails, ('PP2:' || sqlerrm));
  end;

  -- PP3. 每个月：额度从这个月起改；旧画面 → changed；没动多久重新算 → 分期还在
  total := total + 1;
  begin
    v := '';
    perform svc.svc_pocket_create(a, p2, '每个月', 1000, '甲', 'month');
    if private.pocket_rule_set(p2, 'month', null, null, 2000, 'month', tdy) is distinct from 'ok' then v := v || '改额度 '; end if;
    j := private.pocket_json(p2, a)->'rules';
    if j is distinct from '[{"from": null, "mode": "month", "starts": null, "ends": null, "limit_minor": 1000}, {"from": "2026-12-01", "mode": "month", "starts": null, "ends": null, "limit_minor": 2000}]'::jsonb then v := v || '规则=' || coalesce(j::text, 'null') || ' '; end if;
    if svc.svc_pocket_edit(a, p2, '旧画面', 5, 'none', null, null, 'none') is distinct from '"changed"'::jsonb then v := v || '旧画面没挡下 '; end if;
    j2 := svc.svc_pocket_rows(a, p2, 1)->'pocket';
    if j2->'rules' is distinct from j or j2->>'name' is distinct from '每个月' then v := v || '挡下却改到了 '; end if;
    if svc.svc_pocket_edit(a, p2, '只改名', 2000) is distinct from 'true'::jsonb then v := v || '改不了名 '; end if;
    j2 := svc.svc_pocket_rows(a, p2, 1)->'pocket';
    if j2->'rules' is distinct from j or j2->>'name' is distinct from '只改名' then v := v || '只改名字分期却变了 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PP3 每个月:' || v)); end if;
  exception when others then fails := array_append(fails, ('PP3:' || sqlerrm));
  end;

  -- PP4. 自定义、下一期、重叠；同一个请求再送一次不会多一期
  total := total + 1;
  begin
    v := '';
    perform svc.svc_pocket_create(a, p3, '自定义', 500, '甲', 'custom', '2026-12-01', '2026-12-05');
    for i in 1..2 loop
      if svc.svc_pocket_edit(a, p3, '自定义', 600, 'next', '2026-12-24', '2026-12-28', '2026-12-01') is distinct from 'true'::jsonb then v := v || format('下一期第%s次 ', i); end if;
    end loop;
    j := svc.svc_pocket_rows(a, p3, 1)->'pocket';
    if jsonb_array_length(j->'rules') is distinct from 2 or j #>> '{rules,1,from}' is distinct from '2026-12-06' or j->>'limit_minor' is distinct from '600' then v := v || '规则=' || coalesce((j->'rules')::text, 'null') || ' '; end if;
    if svc.svc_pocket_edit(a, p3, '重叠', 7, 'next', '2026-12-28', '2026-12-30', '2026-12-24') is distinct from '"overlap"'::jsonb
       or svc.svc_pocket_edit(a, p3, '重叠', 7, 'custom', '2026-12-05', '2026-12-30', '2026-12-24') is distinct from '"overlap"'::jsonb then v := v || '重叠没挡下 '; end if;
    if svc.svc_pocket_rows(a, p3, 1)->'pocket' is distinct from j then v := v || '挡下却改到了 '; end if;
    -- 结束了又没有账的那一期不留：改日期就直接改掉，改回每个月也不多一期空的
    if private.pocket_rule_set(p3, 'custom', '2027-02-01', '2027-02-05', 600, '2026-12-24', '2027-01-05') is distinct from 'ok'
       or private.pocket_rule_set(p3, 'month', null, null, 600, '2027-02-01', '2027-03-01') is distinct from 'ok' then v := v || '空的那期改不动 '; end if;
    select string_agg(r.mode || coalesce(to_char(r.starts_on, 'MMDD'), ''), ',' order by r.from_on) into rl from private.pocket_rules r where r.pocket_id = p3;
    if rl is distinct from 'custom1201,month' then v := v || '空的那期还留着=' || coalesce(rl, 'null') || ' '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PP4 自定义:' || v)); end if;
  exception when others then fails := array_append(fails, ('PP4:' || sqlerrm));
  end;

  -- PP5. p1 的自定义结束了（隔年 1 月 5 日）改回每个月 900：以前的月份照旧 1000，1 月起 900
  total := total + 1;
  begin
    v := '';
    if private.pocket_rule_set(p1, 'custom', '2027-01-04', '2027-01-06', 9, '2026-12-24', '2027-01-05') is distinct from 'changed' then v := v || '有账的那期被盖掉 '; end if;
    if private.pocket_rule_set(p1, 'month', null, null, 900, '2026-12-24', '2027-01-05') is distinct from 'ok' then v := v || '改不回去 '; end if;
    select string_agg(coalesce(to_char(r.starts_on, 'MMDD'), '月') || ':' || case when r.from_on > '-infinity' then to_char(r.from_on, 'YYYYMMDD') else '最早' end || '=' || r.limit_minor, ',' order by r.from_on) into rl from private.pocket_rules r where r.pocket_id = p1;
    if rl is distinct from '月:最早=1000,1224:20261224=500,月:20261229=1000,月:20270101=900' then v := v || coalesce(rl, 'null') || ' '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PP5 改回每个月:' || v)); end if;
  exception when others then fails := array_append(fails, ('PP5:' || sqlerrm));
  end;

  -- PP6. 只拿某一期、加上以后的账；各期加起来＝累计
  total := total + 1;
  begin
    v := '';
    j := svc.svc_pocket_rows(p_user => b, p_pocket => p1, p_n => 30, p_key => '2026-12', p_after => '2026-12-31');
    select string_agg(x->>'amount_minor', ',' order by o) into rl from jsonb_array_elements(j->'rows') with ordinality y(x, o);
    if rl is distinct from '800,200' or j->>'more' is distinct from 'false' then v := v || '12月加以后的=' || coalesce(rl, 'null') || ' '; end if;
    if j #> '{pocket,members,0,by}' is distinct from '{"2026-11": 100, "2026-12": 200, "2026-12-24": 400, "2027-01": 800}'::jsonb or j #>> '{pocket,members,0,spent}' is distinct from '1500' then
      v := v || '合计=' || coalesce((j #> '{pocket,members,0}')::text, 'null') || ' ';
    end if;
    if jsonb_array_length(svc.svc_pocket_rows(p_user => b, p_pocket => p1, p_n => 30, p_key => '2026-12-24')->'rows') is distinct from 1 then v := v || '自定义那期 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PP6 拿某一期:' || v)); end if;
  exception when others then fails := array_append(fails, ('PP6:' || sqlerrm));
  end;

  -- PP7. 马来西亚的日子；一般登录、没登录都叫不到新函数、读不到规则
  total := total + 1;
  begin
    v := '';
    if private.pocket_day('2026-12-31T15:59:00Z') is distinct from '2026-12-31'::date or private.pocket_day('2026-12-31T16:01:00Z') is distinct from '2027-01-01'::date then v := v || '日子不对 '; end if;
    foreach rl in array array['anon', 'authenticated'] loop
      perform set_config('request.jwt.claims', json_build_object('role', rl, 'sub', a)::text, true);
      perform set_config('role', rl, true);
      begin perform svc.svc_pocket_edit(a, p1, 'x', 1, 'none', null, null, 'month'); v := v || rl || '叫得到edit '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_rows(a, p1, 1, 'all'); v := v || rl || '叫得到rows '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_tg_chat(a); v := v || rl || '叫得到tg '; exception when insufficient_privilege then null; end;
      begin perform private.pocket_rule_set(p1, 'none', null, null, 1, null, tdy); v := v || rl || '叫得到规则函数 '; exception when insufficient_privilege then null; end;
      begin perform 1 from private.pocket_rules; v := v || rl || '读得到规则 '; exception when insufficient_privilege then null; end;
      perform set_config('role', 'postgres', true);
    end loop;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PP7 谁叫得到:' || v)); end if;
  exception when others then fails := array_append(fails, ('PP7:' || sqlerrm));
  end;

  -- PP8. Telegram 编号；删 Pocket → 规则跟着删
  total := total + 1;
  begin
    v := '';
    perform set_config('role', 'postgres', true);
    insert into private.telegram_links (telegram_id, user_id, kind) values (999999990901, a, 'email');
    if svc.svc_tg_chat(a) is distinct from 999999990901 then v := v || '有连的不对 '; end if;
    if svc.svc_tg_chat(b) is not null then v := v || '没连的不是null '; end if;
    select count(*) into n from private.pocket_rules r where r.pocket_id = p3;
    if not svc.svc_pocket_delete(a, p3) then v := v || '删不掉 '; end if;
    select count(*) into n2 from private.pocket_rules r where r.pocket_id = p3;
    if n <> 2 or n2 <> 0 then v := v || format('规则 %s → %s 列 ', n, n2); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PP8 编号、删除:' || v)); end if;
  exception when others then fails := array_append(fails, ('PP8:' || sqlerrm));
  end;

  raise exception 'VERIFY v49: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
