-- 记账 App · 04 自动记账的检查（A 组：via 栏、auto_asks、auto_mark 触发器）
-- 用法：先跑过 04-auto.sql，再 supabase db query --remote -f supabase/sql/verify-auto.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY auto: 通过数 / 总数 PASS。
--       这是故意的：用错误结束，脚本里建的临时用户、连接、账目、问句会全部自动撤回，不留垃圾。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 这里也是 PostgreSQL 行为的实测证据（触发器的 WHEN、模拟 App 的 upsert 不动 via）；不依赖触发器的执行顺序。
-- 测试用 user id 用 …0000000a01 起、Telegram id 用 5000000611 起、update_id 用 9000000601 起的假号段。
-- 之后的检查（B 组…）接在最后 raise exception 那段的前面。

do $$
declare
  ua uuid := '00000000-0000-4000-8000-000000000a01';  -- 主角
  ub uuid := '00000000-0000-4000-8000-000000000a02';  -- 别人
  ta bigint := 5000000611;
  p2 uuid := '00000000-0000-4000-8000-000000000a12';  -- A2 问句（之后就是账目 id）
  p3 uuid := '00000000-0000-4000-8000-000000000a13';  -- A3 别人的问句 id
  p4 uuid := '00000000-0000-4000-8000-000000000a14';  -- A4 已标 tng 的账
  p6 uuid := '00000000-0000-4000-8000-000000000a16';  -- A6
  p7 uuid := '00000000-0000-4000-8000-000000000a17';  -- A7
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  ok  boolean;
  v   text;
  v2  text;
  j   jsonb;
  u   uuid;
  d   date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data)
  values ('00000000-0000-0000-0000-000000000000', ua, 'authenticated', 'authenticated', 'uaauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ub, 'authenticated', 'authenticated', 'ubauto@test.invalid', '{"kind":"email"}');
  insert into private.telegram_links (telegram_id, user_id, kind) values (ta, ua, 'email');

  -- ======================= A 组：via 栏、auto_asks、auto_mark =======================

  -- A0. 结构与权限：via 栏是 text、可为空、没有预设；约束在而且已检查过旧账；
  --     auto_asks 开 RLS、anon／authenticated 不能读写；auto_mark 函数 definer、search_path = ''、一般用户不能执行；
  --     触发器是「新增前、每一列」（tgtype 7）、启用、有 WHEN、接到 private.auto_mark()
  total := total + 1;
  begin
    v := '';
    if not exists (select 1 from information_schema.columns c
                    where c.table_schema = 'public' and c.table_name = 'transactions' and c.column_name = 'via'
                      and c.data_type = 'text' and c.is_nullable = 'YES' and c.column_default is null) then
      v := v || 'via栏 ';
    end if;
    if not exists (select 1 from pg_constraint c
                    where c.conrelid = 'public.transactions'::regclass and c.conname = 'transactions_via_code'
                      and c.contype = 'c' and c.convalidated) then
      v := v || '约束 ';
    end if;
    if not exists (select 1 from pg_class where oid = 'private.auto_asks'::regclass and relrowsecurity)
       or has_table_privilege('anon', 'private.auto_asks', 'select') or has_table_privilege('authenticated', 'private.auto_asks', 'select')
       or has_table_privilege('anon', 'private.auto_asks', 'insert') or has_table_privilege('authenticated', 'private.auto_asks', 'insert') then
      v := v || 'auto_asks ';
    end if;
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure('private.auto_mark()')
                    and p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}')))
       or has_function_privilege('anon', 'private.auto_mark()', 'execute')
       or has_function_privilege('authenticated', 'private.auto_mark()', 'execute') then
      v := v || 'auto_mark函数 ';
    end if;
    if not exists (select 1 from pg_trigger t
                    where t.tgrelid = 'public.transactions'::regclass and t.tgname = 'auto_mark' and not t.tgisinternal
                      and t.tgtype = 7 and t.tgenabled = 'O' and t.tgqual is not null
                      and t.tgfoid = 'private.auto_mark()'::regprocedure) then
      v := v || '触发器 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('A0 结构／权限不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('A0:' || sqlerrm));
  end;

  -- A1. 一般 bot 记账（现有 svc_bot_record，没有问句）→ 账是 source 'bot'、via 是 null
  total := total + 1;
  begin
    j := svc.svc_bot_claim(9000000601, ta);
    j := svc.svc_bot_record(9000000601, ta, 'expense', 60101, 'food', d, '假店A1', false);
    u := (j->'tx'->>'id')::uuid;
    select t.via, t.source into v, v2 from public.transactions t where t.user_id = ua and t.id = u;
    ok := j->>'status' = 'recorded' and v2 = 'bot' and v is null;
    if ok then pass := pass + 1; else fails := array_append(fails, format('A1 一般 bot 账:via=%s source=%s %s', coalesce(v, 'null'), coalesce(v2, 'null'), coalesce(j::text, 'null'))); end if;
  exception when others then fails := array_append(fails, ('A1:' || sqlerrm));
  end;

  -- A2. 自动记账问句：auto_asks (ua, p2, 'tng') ＋ bot_pending → 现有 svc_bot_confirm 写账 → 那笔 via = 'tng'、source 仍是 'bot'
  total := total + 1;
  begin
    insert into private.auto_asks (user_id, pending_id, via) values (ua, p2, 'tng');
    insert into private.bot_pending (id, user_id, telegram_id, reason, kind, amount_minor, category_id, occurred_on, note)
    values (p2, ua, ta, 'big', 'expense', 150002, 'food', d, '假店A2');
    j := svc.svc_bot_confirm(ta, p2);
    select t.via, t.source into v, v2 from public.transactions t where t.user_id = ua and t.id = p2;
    ok := j->>'status' = 'recorded' and v = 'tng' and v2 = 'bot';
    if ok then pass := pass + 1; else fails := array_append(fails, format('A2 问句确认后:via=%s source=%s %s', coalesce(v, 'null'), coalesce(v2, 'null'), coalesce(j::text, 'null'))); end if;
  exception when others then fails := array_append(fails, ('A2:' || sqlerrm));
  end;

  -- A3. auto_asks 是别人（ub）的问句 id → 主角（ua）用同一个 id 新增 bot 账 → via 仍是 null（只认自己的问句）
  total := total + 1;
  begin
    insert into private.auto_asks (user_id, pending_id, via) values (ub, p3, 'tng');
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source)
    values (ua, p3, 'expense', 60103, 'food', d, '假店A3', now(), now(), 'bot');
    select t.via, t.source into v, v2 from public.transactions t where t.user_id = ua and t.id = p3;
    ok := v is null and v2 = 'bot';
    if ok then pass := pass + 1; else fails := array_append(fails, format('A3 别人的问句被标:via=%s source=%s', coalesce(v, 'null'), coalesce(v2, 'null'))); end if;
  exception when others then fails := array_append(fails, ('A3:' || sqlerrm));
  end;

  -- A4. 模拟 App 上传（authenticated＋ua；栏位照 js/rest.js UPLOAD_COLUMNS，不含 via、source；PostgREST 的 merge-duplicates）
  --     对一笔 via = 'tng' 的账改分类 → 分类真的改了（不是被 lww_guard 略过），via 仍是 'tng'
  total := total + 1;
  begin
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via)
    values (ua, p4, 'expense', 60104, 'food', d, '假店A4', now(), now(), 'bot', 'tng');
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    insert into public.transactions (id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, deleted)
    values (p4, 'expense', 60104, 'shopping', d, '假店A4', now(), now() + interval '1 second', false)
    on conflict (user_id, id) do update set kind = excluded.kind, amount_minor = excluded.amount_minor,
      category_id = excluded.category_id, occurred_on = excluded.occurred_on, note = excluded.note,
      created_at = excluded.created_at, updated_at = excluded.updated_at, deleted = excluded.deleted;
    perform set_config('role', 'postgres', true);
    select t.via, t.category_id into v, v2 from public.transactions t where t.user_id = ua and t.id = p4;
    ok := v = 'tng' and v2 = 'shopping';
    if ok then pass := pass + 1; else fails := array_append(fails, format('A4 App 上传后:via=%s 分类=%s', coalesce(v, 'null'), coalesce(v2, 'null'))); end if;
  exception when others then
    perform set_config('role', 'postgres', true);  -- 保险（出错时本来就会自动撤回）
    fails := array_append(fails, ('A4:' || sqlerrm));
  end;

  -- A5. via 约束：'applepay'、20 个字可以；1 个字、21 个字、空字串、大写 'TNG' 都被挡下
  total := total + 1;
  begin
    v := '';
    foreach v2 in array array['applepay', 'a' || repeat('b', 19)] loop
      begin
        insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via)
        values (ua, gen_random_uuid(), 'expense', 60105, 'food', d, '假店A5', now(), now(), 'bot', v2);
      exception when check_violation then v := v || v2 || '(被挡) ';
      end;
    end loop;
    foreach v2 in array array['a', 'a' || repeat('b', 20), '', 'TNG'] loop
      begin
        insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via)
        values (ua, gen_random_uuid(), 'expense', 60105, 'food', d, '假店A5', now(), now(), 'bot', v2);
        v := v || coalesce(nullif(v2, ''), '空字串') || '(没挡) ';
      exception when check_violation then null;
      end;
    end loop;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('A5 via 约束不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('A5:' || sqlerrm));
  end;

  -- A6. auto_asks 有 (ua, p6)，App（authenticated＋ua）新增同 id 的账、不带 source（→ 'manual'）→ via 仍是 null（WHEN 挡下）
  total := total + 1;
  begin
    insert into private.auto_asks (user_id, pending_id, via) values (ua, p6, 'tng');
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    insert into public.transactions (id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, deleted)
    values (p6, 'expense', 60106, 'food', d, '假店A6', now(), now(), false);
    perform set_config('role', 'postgres', true);
    select t.via, t.source into v, v2 from public.transactions t where t.user_id = ua and t.id = p6;
    ok := v is null and v2 = 'manual';
    if ok then pass := pass + 1; else fails := array_append(fails, format('A6 手动账被标:via=%s source=%s', coalesce(v, 'null'), coalesce(v2, 'null'))); end if;
  exception when others then
    perform set_config('role', 'postgres', true);  -- 保险（出错时本来就会自动撤回）
    fails := array_append(fails, ('A6:' || sqlerrm));
  end;

  -- A7. source 'bot' 而且自带 via = 'applepay'，auto_asks 写的是 'tng' → 仍是 'applepay'（WHEN 的 via is null 挡下）
  total := total + 1;
  begin
    insert into private.auto_asks (user_id, pending_id, via) values (ua, p7, 'tng');
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via)
    values (ua, p7, 'expense', 60107, 'food', d, '假店A7', now(), now(), 'bot', 'applepay');
    select t.via into v from public.transactions t where t.user_id = ua and t.id = p7;
    ok := v = 'applepay';
    if ok then pass := pass + 1; else fails := array_append(fails, ('A7 自带的 via 被改:' || coalesce(v, 'null'))); end if;
  exception when others then fails := array_append(fails, ('A7:' || sqlerrm));
  end;

  -- ======================= 结尾（之后的检查加在这一段前面） =======================
  raise exception 'VERIFY auto: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
