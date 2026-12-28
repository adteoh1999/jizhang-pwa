-- 记账 App · 18 朋友也能用自动记账（private.auto_open、auto_open_all、auto_near 与 5 个 svc 函数、每天清一次）的检查
--   AF0 结构与权限；AF1 名单；AF2 邮箱查不到就报错、不会变成谁都能用；AF3 全部开放；AF4 留原文的开关；
--   AF5 自己打开了才存得进原文；AF6 两分钟内同样的字来两次；AF7 是哪一笔；AF8 参数不合格；AF9 每天清一次；AF10 删号跟着删（放最后）
-- 用法：先跑过 18-auto-friends.sql，再 supabase db query --remote -f supabase/sql/verify-auto-friends.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY auto-friends: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、钥匙、账会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，或红字开头不是 VERIFY auto-friends，就把整段讯息贴给 Claude。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 「预期会报错」只认参数不合格（raise_exception）或指定的错误；其他错误掉到外层记成失败。
-- 测试用户 …-0000000018a1 起的假号段；邮箱 @test.invalid；名字一律假的。
-- 同一个交易里 now() 不会变：要「过了 120 秒」一律自己改时间。

do $$
declare
  a    uuid := '00000000-0000-4000-8000-0000000018a1';  -- A：有钥匙（主要的人）
  b    uuid := '00000000-0000-4000-8000-0000000018a2';  -- B：别人，也有钥匙
  c    uuid := '00000000-0000-4000-8000-0000000018a3';  -- C：没有钥匙
  h    text := repeat('a', 64);
  h2   text := repeat('b', 64);
  tbls text[] := array['private.auto_open', 'private.auto_open_all', 'private.auto_near'];
  sigs text[] := array['svc.svc_auto_extra(uuid)', 'svc.svc_auto_keep(uuid,boolean)',
                       'svc.svc_auto_sample_opt(uuid,text,text,timestamptz,text,text)', 'svc.svc_auto_near(uuid,text,text,bigint)'];
  daily text := 'private.auto_cleanup_daily()';
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  v  text;
  s  text;
  n  int;
  n2 int;
  j  jsonb;
  x  record;
  t1 uuid := '00000000-0000-4000-8000-0000000018b1';
  t2 uuid := '00000000-0000-4000-8000-0000000018b2';
begin
  insert into auth.users (instance_id, id, aud, role, email)
  select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.m
    from (values (a, 'a18@test.invalid'), (b, 'b18@test.invalid'), (c, 'c18@test.invalid')) u(id, m);
  insert into private.auto_keys (user_id, key_hash) values (a, repeat('a', 62) || '18'), (b, repeat('b', 62) || '18');

  -- AF0. 结构与权限
  total := total + 1;
  begin
    v := '';
    foreach s in array tbls loop
      if not exists (select 1 from pg_class z where z.oid = s::regclass and z.relrowsecurity) then v := v || s || ' RLS没开 '; end if;
      if exists (select 1 from pg_policy pol where pol.polrelid = s::regclass) then v := v || s || ' 有policy '; end if;
      if exists (select 1 from unnest(array['anon', 'authenticated']) r(rl)
                  where has_table_privilege(r.rl, s, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) then
        v := v || s || ' 开放给一般用户 ';
      end if;
    end loop;
    if (select count(*) from pg_constraint z where z.conrelid in ('private.auto_open'::regclass, 'private.auto_near'::regclass)
           and z.contype = 'f' and z.confrelid = 'auth.users'::regclass and z.confdeltype = 'c') <> 2 then v := v || '删号不会跟着删 '; end if;
    if (select count(*) from pg_proc p where p.oid in (select to_regprocedure(f.sig)::oid from unnest(sigs || daily) f(sig))
           and p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}'))) <> 5 then v := v || '函数设定 '; end if;
    if (select count(*) from pg_proc p where p.oid in (select to_regprocedure(f.sig)::oid from unnest(sigs) f(sig))
           and p.provolatile = 'v' and 'lock_timeout=3s' = any(coalesce(p.proconfig, '{}'))) <> 3 then v := v || '会写的没有3秒锁 '; end if;
    if exists (select 1 from unnest(sigs || daily) f(sig), unnest(array['anon', 'authenticated']) r(rl)
                where has_function_privilege(r.rl, f.sig, 'execute')) then v := v || '开放给一般用户 '; end if;
    if exists (select 1 from unnest(sigs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then
      v := v || 'service_role不能用 ';
    end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF0 结构／权限:' || v); end if;
  exception when others then fails := array_append(fails, 'AF0:' || sqlerrm);
  end;

  -- 全部开放先关着（真的开放以后跑这份也一样；最后整份撤回）
  update private.auto_open_all set on_ = false;

  -- AF1. 名单：不在 → 不能用；加了 → 只有他能用；拿掉 → 不能用。没有钥匙的人也问得到
  total := total + 1;
  begin
    v := '';
    if svc.svc_auto_extra(c) is distinct from '{"can":false,"keep":false}'::jsonb then v := v || format('不在名单 %s ', svc.svc_auto_extra(c)); end if;
    insert into private.auto_open (user_id) values ((select u.id from auth.users u where u.email = 'c18@test.invalid'));
    if svc.svc_auto_extra(c) is distinct from '{"can":true,"keep":false}'::jsonb then v := v || format('在名单 %s ', svc.svc_auto_extra(c)); end if;
    if (svc.svc_auto_extra(b)->>'can')::boolean then v := v || '别人也能用 '; end if;
    delete from private.auto_open where user_id = c;
    if (svc.svc_auto_extra(c)->>'can')::boolean then v := v || '拿掉还能用 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF1 名单:' || v); end if;
  exception when others then fails := array_append(fails, 'AF1:' || sqlerrm);
  end;

  -- AF2. 邮箱打错（查不到）：加人那句报错、没有多一行、也没有变成谁都能用
  total := total + 1;
  begin
    v := '没报错 ';
    select count(*) into n from private.auto_open;
    begin
      insert into private.auto_open (user_id) values ((select u.id from auth.users u where u.email = 'nobody18@test.invalid'));
    exception when not_null_violation then v := '';
    end;
    select count(*) into n2 from private.auto_open;
    if n2 <> n then v := v || '多了一行 '; end if;
    if (svc.svc_auto_extra(c)->>'can')::boolean then v := v || '变成能用 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF2 邮箱查不到:' || v); end if;
  exception when others then fails := array_append(fails, 'AF2:' || sqlerrm);
  end;

  -- AF3. 全部开放：只有一行；开了谁都能用（没有钥匙的也是）；关了只剩名单
  total := total + 1;
  begin
    v := '';
    select count(*) into n from private.auto_open_all;
    if n <> 1 then v := v || format('有 %s 行 ', n); end if;
    begin insert into private.auto_open_all (only_one, on_) values (true, true); v := v || '多一行没挡 '; exception when unique_violation then null; end;
    begin insert into private.auto_open_all (only_one, on_) values (false, true); v := v || 'false 那行没挡 '; exception when check_violation then null; end;
    update private.auto_open_all set on_ = true;
    if not (svc.svc_auto_extra(c)->>'can')::boolean or not (svc.svc_auto_extra(a)->>'can')::boolean then v := v || '开了还不能用 '; end if;
    update private.auto_open_all set on_ = false;
    if (svc.svc_auto_extra(c)->>'can')::boolean or (svc.svc_auto_extra(a)->>'can')::boolean then v := v || '关了还能用 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF3 全部开放:' || v); end if;
  exception when others then fails := array_append(fails, 'AF3:' || sqlerrm);
  end;

  -- AF4. 留原文的开关：没有钥匙 → false、什么都没写；开 → 看得到开着；关 → 他的原文马上 0 列、别人的不动
  total := total + 1;
  begin
    v := '';
    if svc.svc_auto_keep(c, true) then v := v || '没有钥匙也说有 '; end if;
    if exists (select 1 from private.auto_keys k where k.user_id = c) then v := v || '多了一把钥匙 '; end if;
    if not svc.svc_auto_keep(a, true) then v := v || '开不了 '; end if;
    if not (svc.svc_auto_extra(a)->>'keep')::boolean then v := v || '开了看不到 '; end if;   -- 要另起一句：同一句会看到改之前的样子
    if (svc.svc_auto_extra(b)->>'keep')::boolean then v := v || '别人的跟着开 '; end if;
    perform svc.svc_auto_keep(b, true);
    insert into private.auto_samples (user_id, src, text, result) values (a, 'tng', '假的原文一', 'pay'), (a, 'tng', '假的原文二', 'pay'), (b, 'tng', '别人的原文', 'pay');
    perform svc.svc_auto_keep(a, true);
    select count(*) into n from private.auto_samples m where m.user_id = a;
    if n <> 2 then v := v || format('再开一次剩 %s 列 ', n); end if;
    if not svc.svc_auto_keep(a, false) then v := v || '关不了 '; end if;
    if (svc.svc_auto_extra(a)->>'keep')::boolean then v := v || '关了还开着 '; end if;
    select count(*) filter (where m.user_id = a), count(*) filter (where m.user_id = b) into n, n2 from private.auto_samples m where m.user_id in (a, b);
    if n <> 0 or n2 <> 1 then v := v || format('关了以后他的 %s 列、别人的 %s 列 ', n, n2); end if;
    if not (svc.svc_auto_extra(b)->>'keep')::boolean then v := v || '别人的跟着关 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF4 留原文:' || v); end if;
  exception when others then fails := array_append(fails, 'AF4:' || sqlerrm);
  end;

  -- AF5. 存原文：没打开的、没有钥匙的存不进；打开了才存，不用是站主；太长的截掉
  total := total + 1;
  begin
    v := '';
    if svc.svc_auto_sample_opt(a, 'tng', '假的原文', now(), 'pay') or svc.svc_auto_sample_opt(c, 'tng', '假的原文', now(), 'pay')
       or exists (select 1 from private.auto_samples m where m.user_id in (a, c)) then v := v || '没打开也存了 '; end if;
    perform svc.svc_auto_keep(a, true);
    if exists (select 1 from auth.users u join private.owner_emails o on o.email = lower(u.email) where u.id = a) then v := v || 'A 不该是站主 '; end if;
    if not svc.svc_auto_sample_opt(a, null, repeat('字', 1200), '2026-12-24 04:00:00+00', repeat('r', 60), repeat('来', 60)) then v := v || '打开了没存 '; end if;
    select count(*) into n from private.auto_samples m where m.user_id = a and m.src is null and m.text = repeat('字', 1000) and m.at = '2026-12-24 04:00:00+00'
       and m.result = repeat('r', 40) and m.src_raw = repeat('来', 40) and m.saved_at = now();
    if n <> 1 then v := v || '存的不对 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF5 存原文:' || v); end if;
  exception when others then fails := array_append(fails, 'AF5:' || sqlerrm);
  end;

  -- AF6. 两分钟内同样的字：第一次不算；119 秒内算、而且不更新时间；满 120 秒当新的；别人的、字不一样的不算
  total := total + 1;
  begin
    v := '';
    if svc.svc_auto_near(a, 'tng', h, 1640) is distinct from '{"near":false}'::jsonb then v := v || '第一次 '; end if;
    if svc.svc_auto_near(a, 'tng', h, 1640) is distinct from '{"near":true,"tx":null}'::jsonb then v := v || format('马上再来 %s ', svc.svc_auto_near(a, 'tng', h, 1640)); end if;
    if svc.svc_auto_near(b, 'tng', h, 1640) is distinct from '{"near":false}'::jsonb then v := v || '不同人 '; end if;
    if svc.svc_auto_near(a, 'tng', h2, 1640) is distinct from '{"near":false}'::jsonb then v := v || '字不一样 '; end if;
    update private.auto_near set at = now() - interval '119 seconds' where user_id = a and hash = h;
    if svc.svc_auto_near(a, 'tng', h, 1640)->>'near' is distinct from 'true' then v := v || '119 秒 '; end if;
    if (select m.at from private.auto_near m where m.user_id = a and m.hash = h) is distinct from now() - interval '119 seconds' then v := v || '时间被更新 '; end if;
    update private.auto_near set at = now() - interval '120 seconds' where user_id = a and hash = h;
    if svc.svc_auto_near(a, 'tng', h, 1640) is distinct from '{"near":false}'::jsonb then v := v || '满 120 秒 '; end if;
    if (select m.at from private.auto_near m where m.user_id = a and m.hash = h) is distinct from now() then v := v || '没有重新登记 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF6 两分钟内:' || v); end if;
  exception when others then fails := array_append(fails, 'AF6:' || sqlerrm);
  end;

  -- AF7. 是哪一笔：登记以后建的第一笔，同来源、同金额、支出、没删、自己的；一个条件不对就不算
  total := total + 1;
  begin
    v := '';
    update private.auto_near set at = now() - interval '60 seconds' where user_id = a and hash = h;
    for x in select * from (values
      ('登记以前的', a, 1640, 'tng', 'expense', false, 61), ('别的来源', a, 1640, 'applepay', 'expense', false, 10), ('手动记的', a, 1640, null, 'expense', false, 10),
      ('金额不同', a, 1641, 'tng', 'expense', false, 10), ('收入', a, 1640, 'tng', 'income', false, 10), ('删掉的', a, 1640, 'tng', 'expense', true, 10),
      ('别人的', b, 1640, 'tng', 'expense', false, 10)) q(nm, who, amt, via, kind, gone, ago) loop
      insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via, deleted)
      values (x.who, gen_random_uuid(), x.kind, x.amt, 'auto_tng', '2026-12-24', x.nm, now() - make_interval(secs => x.ago), now(), case when x.via is null then 'manual' else 'bot' end, x.via, x.gone);
      j := svc.svc_auto_near(a, 'tng', h, 1640);
      if j is distinct from '{"near":true,"tx":null}'::jsonb then v := v || x.nm || '也算 '; end if;
      delete from public.transactions where user_id = x.who;
    end loop;
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via)
    values (a, t2, 'expense', 1640, 'auto_tng', '2026-12-24', '假店后来', now() - interval '5 seconds', now(), 'bot', 'tng'),
           (a, t1, 'expense', 1640, 'auto_tng', '2026-12-24', '假店一', now() - interval '50 seconds', now(), 'bot', 'tng'),
           (b, gen_random_uuid(), 'expense', 1640, 'auto_tng', '2026-12-24', '别人更早的', now() - interval '55 seconds', now(), 'bot', 'tng');
    j := svc.svc_auto_near(a, 'tng', h, 1640);
    if j is distinct from jsonb_build_object('near', true, 'tx', jsonb_build_object('id', t1, 'kind', 'expense', 'amount_minor', 1640, 'category_id', 'auto_tng',
         'occurred_on', '2026-12-24', 'note', '假店一', 'deleted', false)) then v := v || format('第一笔 %s ', j); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF7 是哪一笔:' || v); end if;
  exception when others then fails := array_append(fails, 'AF7:' || sqlerrm);
  end;

  -- AF8. 参数不合格一律报错
  total := total + 1;
  begin
    v := '';
    for x in select * from (values
      ('extra null', 'svc.svc_auto_extra(null)'),
      ('keep 谁', 'svc.svc_auto_keep(null, true)'), ('keep 开关', format('svc.svc_auto_keep(%L, null)', a)),
      ('sample 谁', 'svc.svc_auto_sample_opt(null, ''tng'', ''x'', null, ''pay'')'), ('sample 字', format('svc.svc_auto_sample_opt(%L, ''tng'', null, null, ''pay'')', a)),
      ('sample 结果', format('svc.svc_auto_sample_opt(%L, ''tng'', ''x'', null, null)', a)), ('sample 来源', format('svc.svc_auto_sample_opt(%L, ''TNG'', ''x'', null, ''pay'')', a)),
      ('near 谁', format('svc.svc_auto_near(null, ''tng'', %L, 1)', h)), ('near 来源', format('svc.svc_auto_near(%L, null, %L, 1)', a, h)), ('near 来源大写', format('svc.svc_auto_near(%L, ''TNG'', %L, 1)', a, h)),
      ('near 指纹', format('svc.svc_auto_near(%L, ''tng'', null, 1)', a)), ('near 指纹太长', format('svc.svc_auto_near(%L, ''tng'', %L, 1)', a, repeat('a', 129))), ('near 指纹空', format('svc.svc_auto_near(%L, ''tng'', '''', 1)', a)),
      ('near 金额', format('svc.svc_auto_near(%L, ''tng'', %L, null)', a, h)), ('near 金额 0', format('svc.svc_auto_near(%L, ''tng'', %L, 0)', a, h))) q(nm, call) loop
      begin
        execute 'select ' || x.call;
        v := v || x.nm || ' 没挡 ';
      exception when raise_exception then
        if sqlerrm not like '%不合格%' then v := v || x.nm || '：' || sqlerrm || ' '; end if;
      end;
    end loop;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF8 参数:' || v); end if;
  exception when others then fails := array_append(fails, 'AF8:' || sqlerrm);
  end;

  -- AF9. 每天清一次：原文、等他决定的满 13 天的清掉；两分钟的登记满 1 天的清掉；没满的留着；本来管的那几张也一起清
  total := total + 1;
  begin
    v := '';
    delete from private.auto_samples where user_id = a;
    insert into private.auto_samples (user_id, src, text, result, saved_at)
    values (a, 'tng', '满了', 'pay', now() - interval '13 days 1 minute'), (a, 'tng', '还没', 'pay', now() - interval '12 days 23 hours');
    insert into private.auto_app_asks (user_id, id, ask, bot, via, reason, kind, amount_minor, category_id, occurred_on, note, created_at)
    values (a, t1, 'add', false, 'tng', 'big', 'expense', 1, 'other', '2026-12-24', '满了', now() - interval '13 days 1 minute'),
           (a, t2, 'add', false, 'tng', 'big', 'expense', 1, 'other', '2026-12-24', '还没', now() - interval '12 days 23 hours');
    delete from private.auto_near where user_id = a;
    insert into private.auto_near (user_id, hash, at) values (a, '满了', now() - interval '1 day 1 minute'), (a, '还没', now() - interval '23 hours');
    insert into private.auto_events (user_id, src, kind, at) values (a, 'tng', 'drop', now() - interval '8 days'), (a, 'tng', 'drop', now() - interval '6 days');
    perform private.auto_cleanup_daily();
    if (select array_agg(m.text) from private.auto_samples m where m.user_id = a) is distinct from array['还没'] then v := v || '原文 '; end if;
    if (select array_agg(m.note) from private.auto_app_asks m where m.user_id = a) is distinct from array['还没'] then v := v || '等他决定的 '; end if;
    if (select array_agg(m.hash) from private.auto_near m where m.user_id = a) is distinct from array['还没'] then v := v || '两分钟的登记 '; end if;
    if (select count(*) from private.auto_events m where m.user_id = a) <> 1 then v := v || '本来管的那几张 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF9 每天清:' || v); end if;
  exception when others then fails := array_append(fails, 'AF9:' || sqlerrm);
  end;

  -- AF10. 删号：private 里名字是 auto_ 开头、有 user_id 的表，一张不漏都要变 0 列（先每张都放一列）
  total := total + 1;
  begin
    v := '';
    insert into private.auto_open (user_id) values (a);
    insert into private.auto_ai_ok (user_id, src) values (a, 'tng');
    insert into private.auto_recent (user_id, hash) values (a, 'x');
    insert into private.auto_hits (user_id, test) values (a, false);
    insert into private.auto_ai_uses (user_id, src) values (a, 'tng');
    insert into private.auto_asks (user_id, pending_id, via) values (a, t1, 'tng');
    insert into private.auto_notify_prefs (user_id, channel) values (a, 'app');
    for s in select z.oid::regclass::text from pg_class z join pg_attribute t on t.attrelid = z.oid and t.attname = 'user_id'
              where z.relnamespace = 'private'::regnamespace and z.relkind = 'r' and z.relname like 'auto\_%' order by 1 loop
      execute format('select count(*) from %s where user_id = %L', s, a) into n;
      if n = 0 then v := v || s || ' 没放到 '; end if;
    end loop;
    delete from auth.users where id = a;
    for s in select z.oid::regclass::text from pg_class z join pg_attribute t on t.attrelid = z.oid and t.attname = 'user_id'
              where z.relnamespace = 'private'::regnamespace and z.relkind = 'r' and z.relname like 'auto\_%' order by 1 loop
      execute format('select count(*) from %s where user_id = %L', s, a) into n;
      if n <> 0 then v := v || format('%s 剩 %s 列 ', s, n); end if;
    end loop;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AF10 删号:' || v); end if;
  exception when others then fails := array_append(fails, 'AF10:' || sqlerrm);
  end;

  raise exception 'VERIFY auto-friends: % / % PASS。失败: %', pass, total, coalesce(nullif(array_to_string(fails, '；'), ''), '无');
end
$$;
