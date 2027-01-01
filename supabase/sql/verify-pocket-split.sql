-- 记账 App · 20（Pocket 分摊）的检查
--   PS0 表、外键、触发器、函数的设定与权限；PS1 设怎么分：只有建的人、大家看得到、再送一次、刚被改过；PS2 以前的期和现在各是各的；不分摊；
--   PS3 有人进来、退出、再进来：只改现在这一期，平分的跟着、自己填的不跟；PS4 给了：两个人都能按，别人不能，再送一次不会多，两边同时按只记一次；
--   PS5 好几期一起：全部记或全部不记，算在哪一天；没有分摊、比例刚改过的不记；PS6 改回；
--   PS7 自定义改日期，分法跟着搬；改完又变回这个月的，名单对上现任成员；PS8 没设过分摊的：进出、删都照常，两栏是空的，其他栏位一个不少；
--   PS9 删账号、删 Pocket 一起不见；一般登录、没登录都叫不到
-- 用法：先跑过 20-pocket-split.sql，再 supabase db query --remote -f supabase/sql/verify-pocket-split.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY pocket-split: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、Pocket 会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，就把整段讯息贴给 Claude；红字开头不是 VERIFY pocket-split 也请整段贴回来。
-- 每一项都包在自己的 begin … exception 里（写法同 verify-avatar.sql）。测试用户一律 …-000000000fxx 的假号段，邮箱一律假网域 @test.invalid。

do $$
declare
  a   uuid := '00000000-0000-4000-8000-000000000f01';  -- 甲：建的人，1 号
  b   uuid := '00000000-0000-4000-8000-000000000f02';  -- 乙：2 号
  c   uuid := '00000000-0000-4000-8000-000000000f03';  -- 丙：3 号
  d   uuid := '00000000-0000-4000-8000-000000000f04';  -- 丁：不在里面
  p1  uuid := '00000000-0000-4000-8000-000000000f11';  -- 按月
  p2  uuid := '00000000-0000-4000-8000-000000000f12';  -- 自定义
  p3  uuid := '00000000-0000-4000-8000-000000000f13';  -- 没设过分摊
  p4  uuid := '00000000-0000-4000-8000-000000000f14';  -- 自定义里有人进出，再改日期
  g1  uuid := '00000000-0000-4000-8000-000000000f21';
  g2  uuid := '00000000-0000-4000-8000-000000000f22';
  g3  uuid := '00000000-0000-4000-8000-000000000f23';
  g4  uuid := '00000000-0000-4000-8000-000000000f24';
  svcs text[] := array['svc.svc_pocket_split(uuid,uuid,text,text,jsonb,jsonb)', 'svc.svc_pocket_give(uuid,uuid,jsonb)', 'svc.svc_pocket_ungive(uuid,uuid,uuid[])'];
  inns text[] := array['private.pocket_now(uuid)', 'private.pocket_span(uuid,text)', 'private.pocket_row(uuid,date)', 'private.pocket_who(uuid,text,jsonb)', 'private.pocket_fit(uuid)',
                       'private.pocket_member_fit()', 'private.pocket_rule_moved()', 'private.pocket_json(uuid,uuid)'];
  today date := private.pocket_day(now());
  -- 昨天；昨天是 1 号就用前天（1 号开始的那一列本来就留着，试不出来）
  yday  date := private.pocket_day(now()) - case extract(day from private.pocket_day(now())) when 2 then 2 else 1 end;
  m1    date := date_trunc('month', private.pocket_day(now())::timestamp)::date;  -- 这个月 1 号
  this  text := to_char(private.pocket_day(now())::timestamp, 'YYYY-MM');
  prev  text := to_char(private.pocket_day(now())::timestamp - interval '1 month', 'YYYY-MM');
  yes   jsonb := 'true';
  no    jsonb := 'false';
  chg   jsonb := '"changed"';
  even3 jsonb := '{"1":1,"2":1,"3":1}';
  own3  jsonb := '{"1":40,"2":35,"3":25}';
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  v   text;
  rl  text;
  cd  text;
  j   jsonb;
  r1  jsonb;
  r2  jsonb;
  it  jsonb;
  n   bigint;
begin
  insert into auth.users (instance_id, id, aud, role, email)
  select '00000000-0000-0000-0000-000000000000'::uuid, w.id, 'authenticated', 'authenticated', 'ps' || w.ord || '@test.invalid' from unnest(array[a, b, c, d]) with ordinality w(id, ord);

  -- PS0. 结构
  total := total + 1;
  begin
    v := '';
    select count(*) into n from pg_class k where k.oid in ('private.pocket_splits'::regclass, 'private.pocket_given'::regclass) and k.relrowsecurity;
    if n <> 2 then v := v || '没开RLS '; end if;
    if exists (select 1 from unnest(array['anon', 'authenticated']) r(rl), unnest(array['private.pocket_splits', 'private.pocket_given']) t(tab), unnest(array['select', 'insert', 'update', 'delete']) p(pr) where has_table_privilege(r.rl, t.tab, p.pr)) then v := v || '外人碰得到表 '; end if;
    select count(*) into n from pg_constraint k where k.conrelid in ('private.pocket_splits'::regclass, 'private.pocket_given'::regclass) and k.contype = 'f' and k.confdeltype = 'c' and k.convalidated;
    if n <> 3 then v := v || format('外键 %s 个 ', n); end if;
    select count(*) into n from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O'
       and ((t.tgrelid = 'private.pocket_members'::regclass and t.tgname = 'pocket_members_fit' and not t.tgdeferrable)
         or (t.tgrelid = 'private.pocket_rules'::regclass and t.tgname = 'pocket_rules_moved' and t.tgdeferrable and t.tginitdeferred));
    if n <> 2 then v := v || format('触发器 %s 个 ', n); end if;
    select count(*) into n from unnest(svcs || inns) f(sig) join pg_proc r on r.oid = to_regprocedure(f.sig) where r.prosecdef and 'search_path=""' = any (coalesce(r.proconfig, '{}'));
    if n <> 11 then v := v || format('函数 %s 个 ', n); end if;
    select count(*) into n from unnest(svcs) f(sig) join pg_proc r on r.oid = to_regprocedure(f.sig) where 'lock_timeout=3s' = any (coalesce(r.proconfig, '{}'));
    if n <> 3 then v := v || '没设等锁的时间 '; end if;
    if exists (select 1 from unnest(svcs || inns) f(sig), unnest(array['anon', 'authenticated']) r(rl) where has_function_privilege(r.rl, f.sig, 'execute')) then v := v || '外人叫得到函数 '; end if;
    if exists (select 1 from unnest(svcs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then v := v || 'service_role叫不到 '; end if;
    if exists (select 1 from pg_proc r where r.pronamespace = 'svc'::regnamespace and r.proname like 'svc\_%' group by r.proname having count(*) > 1) then v := v || '有同名的两个函数 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PS0 结构不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS0:' || sqlerrm));
  end;

  -- PS1. 设怎么分
  total := total + 1;
  begin
    v := '';
    perform svc.svc_pocket_create(p_user => a, p_id => p1, p_name => '家用', p_limit => 100000, p_me => '甲', p_mode => 'month');
    cd := svc.svc_pocket_invite_new(a, p1)->>'code';
    if svc.svc_pocket_join(b, cd, '乙')->>'r' is distinct from 'ok' or svc.svc_pocket_join(c, cd, '丙')->>'r' is distinct from 'ok' then v := v || '加不进 '; end if;
    j := svc.svc_pocket_rows(a, p1, 1) -> 'pocket';
    if j -> 'splits' is distinct from '[]' or j -> 'given' is distinct from '[]' then v := v || '还没设就有 '; end if;
    if svc.svc_pocket_split(b, p1, this, 'even', even3, null) <> no then v := v || '不是建的人也能设 '; end if;
    if svc.svc_pocket_split(d, p1, this, 'even', even3, null) <> no then v := v || '外人也能设 '; end if;
    if svc.svc_pocket_split(a, p1, 'all', 'even', even3, null) <> chg then v := v || '没有这一期也设 '; end if;
    if svc.svc_pocket_split(a, p1, this, 'even', '{"1":1,"2":1}', null) <> chg then v := v || '少了人也收 '; end if;
    if svc.svc_pocket_split(a, p1, this, 'even', '{"1":1,"2":1,"3":1,"4":1}', null) <> chg then v := v || '多了人也收 '; end if;
    if svc.svc_pocket_split(a, p1, this, 'even', even3, null) <> yes then v := v || '设不进去 '; end if;
    if svc.svc_pocket_split(a, p1, this, 'even', even3, null) <> yes then v := v || '再送一次不认得 '; end if;
    r1 := jsonb_build_object('from', m1, 'mode', 'even', 'w', even3);
    if svc.svc_pocket_rows(b, p1, 1) #> '{pocket,splits}' is distinct from jsonb_build_array(r1) then v := v || '乙在里面看到的不对 '; end if;
    if svc.svc_pocket_list(c) #> '{0,splits}' is distinct from jsonb_build_array(r1) then v := v || '丙在清单看到的不对 '; end if;
    if svc.svc_pocket_split(a, p1, this, 'own', own3, null) <> chg then v := v || '画面是旧的也盖掉 '; end if;
    if svc.svc_pocket_split(a, p1, this, 'own', own3, r1) <> yes then v := v || '改不了 '; end if;
    if svc.svc_pocket_rows(b, p1, 1) #> '{pocket,splits}' is distinct from jsonb_build_array(jsonb_build_object('from', m1, 'mode', 'own', 'w', own3)) then v := v || '改了以后不对 '; end if;
    foreach j in array array['["own",{"1":50,"2":25,"3":20}]', '["even",{"1":1,"2":1,"3":2}]', '["even",{}]']::jsonb[] loop  -- 乱的比例：存之前最后一道要丢错
      begin
        perform svc.svc_pocket_split(a, p1, prev, j ->> 0, j -> 1, null);
        v := v || format('乱的比例也收 %s ', j);
      exception when raise_exception then null;
      end;
    end loop;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PS1 设怎么分:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS1:' || sqlerrm));
  end;

  -- PS2. 以前的期、现在这一期
  total := total + 1;
  begin
    v := '';
    if svc.svc_pocket_split(a, p1, prev, 'even', even3, null) <> yes then v := v || '上个月设不了 '; end if;
    j := svc.svc_pocket_rows(a, p1, 1) #> '{pocket,splits}';
    if jsonb_array_length(j) <> 2 or j #> '{0,w}' <> even3 or j #> '{1,w}' <> own3 then v := v || '两个月不是各是各的 '; end if;
    if private.pocket_row(p1, m1 - 1) -> 'w' is distinct from even3 or private.pocket_row(p1, today) -> 'w' is distinct from own3 or private.pocket_row(p1, (m1 - interval '2 month')::date) is not null then v := v || '用错列 '; end if;
    if svc.svc_pocket_split(a, p1, this, 'off', '{}', j -> 1) <> yes then v := v || '关不掉 '; end if;
    if private.pocket_row(p1, today) is not null or private.pocket_row(p1, m1 - 1) -> 'w' is distinct from even3 then v := v || '关掉以后不对 '; end if;
    if svc.svc_pocket_split(a, p1, this, 'own', own3, 'null') <> yes then v := v || '关掉以后再设不了 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PS2 每一期:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS2:' || sqlerrm));
  end;

  -- PS3. 有人进出（只在这一段里试，做完用 raise 撤回到这一段以前）
  total := total + 1;
  begin
    v := '';
    begin
      if not svc.svc_pocket_leave(c, p1) then v := v || '退不出 '; end if;
      if private.pocket_row(p1, today) -> 'w' is distinct from '{"1":40,"2":35}' then v := v || '自己填的：退出没拿掉 '; end if;
      if private.pocket_row(p1, m1 - 1) -> 'w' is distinct from even3 then v := v || '以前的期变了 '; end if;
      cd := svc.svc_pocket_invite_new(a, p1)->>'code';
      if svc.svc_pocket_join(c, cd, '丙')->>'r' is distinct from 'ok' then v := v || '再加不进 '; end if;
      if private.pocket_row(p1, today) -> 'w' is distinct from '{"1":40,"2":35}' then v := v || '自己填的：再进来就算他 '; end if;
      if svc.svc_pocket_split(a, p1, this, 'off', '{}', private.pocket_row(p1, today)) <> yes then v := v || '关不掉 '; end if;
      delete from private.pocket_splits s where s.pocket_id = p1 and s.from_on = m1;  -- 这个月改成跟着上个月（平分）
      if svc.svc_pocket_join(d, cd, '丁')->>'r' is distinct from 'ok' then v := v || '丁加不进 '; end if;
      if private.pocket_row(p1, today) -> 'w' is distinct from even3 || '{"4":1}' or private.pocket_row(p1, m1 - 1) -> 'w' is distinct from even3 then v := v || '平分的：进来不对 '; end if;
      if not svc.svc_pocket_remove(a, p1, 2) then v := v || '移不出 '; end if;
      if private.pocket_row(p1, today) -> 'w' is distinct from '{"1":1,"3":1,"4":1}' or private.pocket_row(p1, m1 - 1) -> 'w' is distinct from even3 then v := v || '平分的：移出不对 '; end if;
      raise exception 'PS3 做完' using errcode = 'PS003';
    exception when sqlstate 'PS003' then null;
    end;
    if private.pocket_row(p1, today) -> 'w' is distinct from own3 then v := v || '没撤回 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PS3 有人进出:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS3:' || sqlerrm));
  end;

  -- PS4. 给了
  total := total + 1;
  begin
    v := '';
    r2 := private.pocket_row(p1, today);
    it := jsonb_build_object('id', g1, 'key', this, 'from', 2, 'to', 1, 'v', 250, 'seen', '[]'::jsonb, 'split', r2);
    if svc.svc_pocket_give(c, p1, jsonb_build_array(it)) <> no then v := v || '第三个人也能按 '; end if;
    if svc.svc_pocket_give(d, p1, jsonb_build_array(it)) <> no then v := v || '外人也能按 '; end if;
    if svc.svc_pocket_give(b, p1, jsonb_build_array(it)) <> yes then v := v || '付的人按不了 '; end if;
    if svc.svc_pocket_give(b, p1, jsonb_build_array(it)) <> yes then v := v || '再送一次不认得 '; end if;
    if svc.svc_pocket_give(a, p1, jsonb_build_array(it || jsonb_build_object('id', g2))) <> chg then v := v || '两边同时按记了两次 '; end if;
    j := svc.svc_pocket_rows(c, p1, 1) #> '{pocket,given}';
    if jsonb_array_length(j) <> 1 or (j -> 0) - 'at' is distinct from jsonb_build_object('id', g1, 'from', 2, 'to', 1, 'v', 250, 'day', today) then v := v || '记的不对 '; end if;
    if svc.svc_pocket_give(a, p1, jsonb_build_array(it || jsonb_build_object('id', g2, 'from', 1, 'to', 2, 'v', 5, 'seen', jsonb_build_array(g1)))) <> yes then v := v || '收的人按不了 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PS4 给了:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS4:' || sqlerrm));
  end;

  -- PS5. 好几期一起
  total := total + 1;
  begin
    v := '';
    it := jsonb_build_array(
      jsonb_build_object('id', g3, 'key', prev, 'from', 3, 'to', 1, 'v', 100, 'seen', '[]'::jsonb, 'split', private.pocket_row(p1, m1 - 1)),
      jsonb_build_object('id', g4, 'key', this, 'from', 1, 'to', 3, 'v', 40, 'seen', '[]'::jsonb, 'split', r2));
    if svc.svc_pocket_give(c, p1, jsonb_set(it, '{1,split}', private.pocket_row(p1, m1 - 1))) <> chg then v := v || '比例不对也记 '; end if;
    if svc.svc_pocket_give(c, p1, jsonb_build_array((it -> 0) || jsonb_build_object('key', to_char(m1 - interval '2 month', 'YYYY-MM'), 'split', null))) <> chg then v := v || '没有分摊也记 '; end if;
    if (select count(*) from private.pocket_given g where g.pocket_id = p1) <> 2 then v := v || '记了一半 '; end if;
    if svc.svc_pocket_give(c, p1, it) <> yes then v := v || '两期一起记不了 '; end if;
    if (select g.day from private.pocket_given g where g.id = g3) <> m1 - 1 or (select g.day from private.pocket_given g where g.id = g4) <> today then v := v || '算在哪一天不对 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PS5 好几期:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS5:' || sqlerrm));
  end;

  -- PS6. 改回
  total := total + 1;
  begin
    v := '';
    if svc.svc_pocket_ungive(b, p1, array[g3]) <> no then v := v || '第三个人也能改回 '; end if;
    if svc.svc_pocket_ungive(d, p1, array[g3]) <> no then v := v || '外人也能改回 '; end if;
    if svc.svc_pocket_ungive(a, p1, array[g3, d]) <> chg then v := v || '少一笔也删 '; end if;
    if (select count(*) from private.pocket_given g where g.pocket_id = p1) <> 4 then v := v || '不该删的删了 '; end if;
    if svc.svc_pocket_ungive(a, p1, array[g3, g4]) <> yes then v := v || '两笔一起改不回 '; end if;
    if svc.svc_pocket_ungive(a, p1, array[g3, g4]) <> chg then v := v || '已经没有了还说好了 '; end if;
    if (select count(*) from private.pocket_given g where g.pocket_id = p1) <> 2 then v := v || '剩下的不对 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PS6 改回:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS6:' || sqlerrm));
  end;

  -- PS7. 自定义改日期：平常是交易做完才搬，这里叫它马上做
  total := total + 1;
  begin
    v := '';
    perform svc.svc_pocket_create(p_user => a, p_id => p2, p_name => '旅行', p_limit => 100000, p_me => '甲', p_mode => 'month');
    if svc.svc_pocket_split(a, p2, this, 'even', '{"1":1}', null) <> yes then v := v || '这个月设不了 '; end if;
    if svc.svc_pocket_edit(p_user => a, p_pocket => p2, p_name => '旅行', p_limit => 100000, p_mode => 'custom', p_starts => m1 + 40, p_ends => m1 + 45, p_was => 'month') <> yes then v := v || '开不了自定义 '; end if;
    set constraints all immediate;
    set constraints all deferred;
    if svc.svc_pocket_split(a, p2, to_char(m1 + 40, 'YYYY-MM-DD'), 'own', '{"1":100}', private.pocket_row(p2, m1 + 45)) <> yes then v := v || '自定义设不了 '; end if;
    if svc.svc_pocket_edit(p_user => a, p_pocket => p2, p_name => '旅行', p_limit => 100000, p_mode => 'custom', p_starts => m1 + 50, p_ends => m1 + 55, p_was => to_char(m1 + 40, 'YYYY-MM-DD')) <> yes then v := v || '改不了日期 '; end if;
    set constraints all immediate;
    set constraints all deferred;
    if private.pocket_row(p2, m1 + 55) is distinct from jsonb_build_object('from', m1 + 50, 'mode', 'own', 'w', '{"1":100}'::jsonb) then v := v || '没跟着搬 '; end if;
    if private.pocket_row(p2, m1 + 49) -> 'mode' is distinct from '"even"' then v := v || '前面那段变了 '; end if;
    -- 三个人平分 → 自定义到今天 → 丙退出、丁加入 → 日期改到 40 天后：现在又是这个月，要没有丙、有丁；上个月照旧
    perform svc.svc_pocket_create(p_user => a, p_id => p4, p_name => '改日期', p_limit => 100000, p_me => '甲', p_mode => 'month');
    cd := svc.svc_pocket_invite_new(a, p4)->>'code';
    if svc.svc_pocket_join(b, cd, '乙')->>'r' is distinct from 'ok' or svc.svc_pocket_join(c, cd, '丙')->>'r' is distinct from 'ok' then v := v || '加不进 '; end if;
    if svc.svc_pocket_split(a, p4, prev, 'even', even3, null) <> yes then v := v || '平分设不了 '; end if;
    if svc.svc_pocket_edit(p_user => a, p_pocket => p4, p_name => '改日期', p_limit => 100000, p_mode => 'custom', p_starts => yday, p_ends => today, p_was => 'month') <> yes then v := v || '改不成自定义 '; end if;
    set constraints all immediate;
    set constraints all deferred;
    if not svc.svc_pocket_leave(c, p4) or svc.svc_pocket_join(d, cd, '丁')->>'r' is distinct from 'ok' then v := v || '自定义里进出不了 '; end if;
    if svc.svc_pocket_edit(p_user => a, p_pocket => p4, p_name => '改日期', p_limit => 100000, p_mode => 'custom', p_starts => today + 40, p_ends => today + 45, p_was => to_char(yday::timestamp, 'YYYY-MM-DD')) <> yes then v := v || '改不到以后 '; end if;
    set constraints all immediate;
    set constraints all deferred;
    if private.pocket_now(p4) <> this then v := v || '没变回这个月 '; end if;
    if private.pocket_row(p4, today) -> 'w' is distinct from '{"1":1,"2":1,"4":1}' then v := v || '变回这个月，名单没对上 '; end if;
    if private.pocket_row(p4, today + 45) -> 'w' is distinct from '{"1":1,"2":1,"4":1}' then v := v || '以后那一期不对 '; end if;
    if private.pocket_row(p4, m1 - 1) -> 'w' is distinct from even3 then v := v || '上个月也变了 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PS7 改日期:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS7:' || sqlerrm));
  end;

  -- PS8. 没设过分摊的
  total := total + 1;
  begin
    v := '';
    perform svc.svc_pocket_create(p_user => a, p_id => p3, p_name => '没设过', p_limit => 100000, p_me => '甲');
    cd := svc.svc_pocket_invite_new(a, p3)->>'code';
    if svc.svc_pocket_join(b, cd, '乙')->>'r' is distinct from 'ok' or not svc.svc_pocket_leave(b, p3) then v := v || '进出不照常 '; end if;
    if exists (select 1 from private.pocket_splits s where s.pocket_id = p3) then v := v || '自己多了一列 '; end if;
    j := svc.svc_pocket_rows(a, p3, 1) -> 'pocket';
    if (select array_agg(k order by k) from jsonb_object_keys(j) q(k)) is distinct from array['color', 'given', 'id', 'invite', 'limit_minor', 'members', 'name', 'owner', 'rules', 'splits'] then v := v || '栏位不对 '; end if;
    if (select array_agg(k order by k) from jsonb_object_keys(j #> '{members,0}') q(k)) is distinct from array['av', 'by', 'left', 'me', 'name', 'no', 'owner', 'slot', 'spent'] then v := v || '成员的栏位不对 '; end if;
    if j -> 'splits' is distinct from '[]' or j -> 'given' is distinct from '[]' then v := v || '不是空的 '; end if;
    if not svc.svc_pocket_delete(a, p3) then v := v || '删不掉 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PS8 没设过:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS8:' || sqlerrm));
  end;

  -- PS9. 删账号、删 Pocket；谁叫得到
  total := total + 1;
  begin
    v := '';
    delete from auth.users u where u.id = b;
    if exists (select 1 from private.pocket_given g where g.pocket_id = p1) then v := v || '删了账号，他给过的还在 '; end if;
    if private.pocket_row(p1, today) is null then v := v || '分法不见了 '; end if;
    it := jsonb_build_array(jsonb_build_object('id', g1, 'key', this, 'from', 2, 'to', 1, 'v', 5, 'seen', '[]'::jsonb, 'split', private.pocket_row(p1, today)));
    if svc.svc_pocket_give(a, p1, it) <> chg then v := v || '对方不在了也记 '; end if;
    if svc.svc_pocket_give(a, p1, jsonb_set(it, '{0,from}', '3')) <> yes then v := v || '其他人记不了 '; end if;
    if not svc.svc_pocket_delete(a, p1) then v := v || '删不掉 '; end if;
    if exists (select 1 from private.pocket_splits s where s.pocket_id = p1) or exists (select 1 from private.pocket_given g where g.pocket_id = p1) then v := v || '删了 Pocket 还有剩 '; end if;
    foreach rl in array array['anon', 'authenticated'] loop
      perform set_config('request.jwt.claims', json_build_object('role', rl, 'sub', a)::text, true);
      perform set_config('role', rl, true);
      begin perform svc.svc_pocket_split(a, p2, this, 'off', '{}', null); v := v || rl || '叫得到split '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_give(a, p2, '[]'); v := v || rl || '叫得到give '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_ungive(a, p2, '{}'); v := v || rl || '叫得到ungive '; exception when insufficient_privilege then null; end;
      begin perform t.w from private.pocket_splits t; v := v || rl || '读得到分法 '; exception when insufficient_privilege then null; end;
      begin perform t.v from private.pocket_given t; v := v || rl || '读得到给过的 '; exception when insufficient_privilege then null; end;
      perform set_config('role', 'postgres', true);
    end loop;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PS9 删掉、谁叫得到:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS9:' || sqlerrm));
  end;

  raise exception 'VERIFY pocket-split: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
