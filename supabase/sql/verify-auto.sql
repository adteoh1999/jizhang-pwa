-- 记账 App · 04 自动记账的检查
--   A 组：via 栏、auto_asks、auto_mark 触发器
--   B 组：钥匙建立、开始（认人＋限流）、试用期样本、作废；K 组：钥匙管理；S 组：状态页；E 组：事件；C 组：清旧资料
--   G 闸门：样本表有几列、有没有 keep_samples 为真的钥匙（不算 PASS／失败，只在最后列出数字；开放给朋友前要是「0 列、false」）
-- 用法：先跑过 04-auto.sql，再 supabase db query --remote -f supabase/sql/verify-auto.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY auto: 通过数 / 总数 PASS。失败: …。G 闸门…：样本 N 列、有 keep_samples 为真的钥匙 true／false。
--       这是故意的：用错误结束，脚本里建的临时用户、连接、账目、问句会全部自动撤回，不留垃圾。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 这里也是 PostgreSQL 行为的实测证据（触发器的 WHEN、模拟 App 的 upsert 不动 via）；不依赖触发器的执行顺序。
-- 测试用 user id 用 …0000000a01 起、Telegram id 用 5000000611 起、update_id 用 9000000601 起的假号段。
-- 假站主的邮箱用假网域 owner-test…@example.invalid，插进 owner_emails 后跟着整段撤回。
-- 之后的检查（Task 2b 的 B5 起…）接在最后 raise exception 那段的前面。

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
  -- 以下 B／K／S／E／C 组用
  uc  uuid := '00000000-0000-4000-8000-000000000a03';  -- 没有钥匙（C1 也用他）
  ud  uuid := '00000000-0000-4000-8000-000000000a04';  -- 状态页
  uo  uuid := '00000000-0000-4000-8000-000000000a05';  -- 假站主（邮箱插进 owner_emails）
  uo2 uuid := '00000000-0000-4000-8000-000000000a06';  -- 假站主，但钥匙不留样本（E1 也用他）
  td  bigint := 5000000612;
  pc1 uuid := '00000000-0000-4000-8000-000000000c11';  -- C1 过期的问句
  pc2 uuid := '00000000-0000-4000-8000-000000000c12';  -- C1 期限内的问句
  -- 假钥匙的 sha256（64 个十六进位字；不是真的 sha256，只要格式对）
  ha  text := md5('auto-ha') || md5('auto-ha-2');
  hb  text := md5('auto-hb') || md5('auto-hb-2');
  hb2 text := md5('auto-hb2') || md5('auto-hb2-2');
  hd  text := md5('auto-hd') || md5('auto-hd-2');
  ho  text := md5('auto-ho') || md5('auto-ho-2');
  ho2 text := md5('auto-ho2') || md5('auto-ho2-2');
  hx  text := md5('auto-hx') || md5('auto-hx-2');  -- 没有人用的钥匙
  b   boolean;
  b2  boolean;
  n   int;
  n2  int;
  n3  int;
  f   text;
  ts  timestamptz;
  g_samples bigint;
  g_keep    boolean;
  fns text[] := array[
    'svc.svc_auto_key_set(uuid,text,boolean,text)', 'svc.svc_auto_key_pause(uuid,boolean)', 'svc.svc_auto_key_revoke(uuid)',
    'svc.svc_auto_ai_consent(uuid,text,boolean)', 'svc.svc_auto_key_status(uuid)', 'svc.svc_auto_begin(text,boolean,text)',
    'svc.svc_auto_event(uuid,text,text,text)', 'svc.svc_auto_sample(uuid,text,text,timestamptz,text,text)'];
begin
  -- G 闸门：在插入任何测试资料之前先数（不算 PASS／失败，只在最后列出数字）
  g_samples := (select count(*) from private.auto_samples);
  g_keep := exists (select 1 from private.auto_keys k where k.keep_samples);

  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data)
  values ('00000000-0000-0000-0000-000000000000', ua, 'authenticated', 'authenticated', 'uaauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ub, 'authenticated', 'authenticated', 'ubauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uc, 'authenticated', 'authenticated', 'ucauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ud, 'authenticated', 'authenticated', 'udauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uo, 'authenticated', 'authenticated', 'owner-test@example.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uo2, 'authenticated', 'authenticated', 'owner-test2@example.invalid', '{"kind":"email"}');
  insert into private.telegram_links (telegram_id, user_id, kind) values (ta, ua, 'email');
  insert into private.owner_emails (email) values ('owner-test@example.invalid'), ('owner-test2@example.invalid');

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

  -- ======================= B 组：钥匙建立、开始（认人＋限流）、样本、作废 =======================

  -- B0. 结构与权限：7 张表开 RLS、anon／authenticated 不能读写、账号删掉跟着删；4 个编号器没开放；
  --     8 个 svc 函数 definer、search_path = ''、lock_timeout 3s、anon／authenticated 不能执行、service_role 能；
  --     private.auto_cleanup definer、search_path = ''、anon／authenticated 不能执行
  total := total + 1;
  begin
    v := '';
    foreach f in array array['private.auto_keys', 'private.auto_ai_ok', 'private.auto_events', 'private.auto_recent',
                             'private.auto_hits', 'private.auto_ai_uses', 'private.auto_samples'] loop
      if not exists (select 1 from pg_class where oid = f::regclass and relrowsecurity)
         or has_table_privilege('anon', f, 'select, insert, update, delete')
         or has_table_privilege('authenticated', f, 'select, insert, update, delete') then
        v := v || f || ' ';
      end if;
      if not exists (select 1 from pg_constraint c where c.conrelid = f::regclass and c.contype = 'f'
                      and c.confrelid = 'auth.users'::regclass and c.confdeltype = 'c') then
        v := v || f || '(没跟着账号删) ';
      end if;
    end loop;
    foreach f in array array['private.auto_events_id_seq', 'private.auto_hits_id_seq', 'private.auto_ai_uses_id_seq',
                             'private.auto_samples_id_seq'] loop
      if has_sequence_privilege('anon', f, 'usage, select, update')
         or has_sequence_privilege('authenticated', f, 'usage, select, update') then
        v := v || f || ' ';
      end if;
    end loop;
    foreach f in array fns loop
      if not exists (select 1 from pg_proc p where p.oid = to_regprocedure(f)
                      and p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}'))
                      and 'lock_timeout=3s' = any(coalesce(p.proconfig, '{}'))) then
        v := v || f || ' ';
      elsif has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
        v := v || f || '(开放) ';
      elsif not has_function_privilege('service_role', f, 'execute') then
        v := v || f || '(service_role 不能用) ';
      end if;
    end loop;
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure('private.auto_cleanup()')
                    and p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}')))
       or has_function_privilege('anon', 'private.auto_cleanup()', 'execute')
       or has_function_privilege('authenticated', 'private.auto_cleanup()', 'execute') then
      v := v || 'auto_cleanup ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B0 结构／权限不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B0:' || sqlerrm));
  end;

  -- B1. 建立钥匙 → 'created'＋一笔 key event；begin（来源 null）→ 回 ua 的完整形状、一笔通知 hit、last_seen_at 仍空；
  --     begin（来源 tng）→ last_seen_at 有值、通知 hit 2 笔；测试 begin → 测试 hit 1 笔、last_test_at 有值；查不到的 hash → null
  total := total + 1;
  begin
    v := '';
    v2 := svc.svc_auto_key_set(ua, ha, false, 'create');
    if v2 is distinct from 'created' or (select count(*) from private.auto_events e where e.user_id = ua and e.kind = 'key') <> 1 then
      v := v || 'set=' || coalesce(v2, 'null') || ' ';
    end if;
    j := svc.svc_auto_begin(ha, false, null);
    if j is distinct from jsonb_build_object('user', ua, 'tg', ta, 'paused', null, 'limited', false, 'warn', false,
                                             'keep_samples', false, 'ai_ok', false) then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    select count(*) into n from private.auto_hits h where h.user_id = ua and not h.test;
    if n <> 1 or (select k.last_seen_at from private.auto_keys k where k.user_id = ua) is not null then
      v := v || format('来源null:hits=%s或seen有值 ', n);
    end if;
    j := svc.svc_auto_begin(ha, false, 'tng');
    select count(*) into n from private.auto_hits h where h.user_id = ua and not h.test;
    if (j->>'user')::uuid is distinct from ua or n <> 2
       or (select k.last_seen_at from private.auto_keys k where k.user_id = ua) is null then
      v := v || format('来源tng:hits=%s ', n);
    end if;
    j := svc.svc_auto_begin(ha, true, null);
    select count(*) into n from private.auto_hits h where h.user_id = ua and h.test;
    if j->>'limited' is distinct from 'false' or n <> 1
       or (select k.last_test_at from private.auto_keys k where k.user_id = ua) is null then
      v := v || format('测试:hits=%s ', n);
    end if;
    if svc.svc_auto_begin(hx, false, 'tng') is not null then
      v := v || '查不到的hash没回null ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B1 建立／开始不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B1:' || sqlerrm));
  end;

  -- B2. 通知 1 小时 60 次：补到 60 次都没超过；第 61 次 → limited、warn true、不写 hit、limit_warned_on = 今天；
  --     第 62 次 → limited、warn false；测试补到 5 次，第 6 次 → limited、warn false（测试不提醒）；
  --     'limited' event 前后只有 1 笔（每人每小时最多一笔）
  total := total + 1;
  begin
    v := '';
    select count(*) into n from private.auto_hits h where h.user_id = ua and not h.test;
    for i in (n + 1) .. 60 loop
      j := svc.svc_auto_begin(ha, false, 'tng');
      if j->>'limited' is distinct from 'false' then
        v := v || format('第%s次就limited ', i);
        exit;
      end if;
    end loop;
    j := svc.svc_auto_begin(ha, false, 'tng');
    if j->>'limited' is distinct from 'true' or j->>'warn' is distinct from 'true' then
      v := v || '第61次=' || coalesce(j::text, 'null') || ' ';
    end if;
    j := svc.svc_auto_begin(ha, false, 'tng');
    if j->>'limited' is distinct from 'true' or j->>'warn' is distinct from 'false' then
      v := v || '第62次=' || coalesce(j::text, 'null') || ' ';
    end if;
    select count(*) into n from private.auto_hits h where h.user_id = ua and not h.test;
    if n <> 60 then
      v := v || format('通知hits=%s ', n);
    end if;
    if (select k.limit_warned_on from private.auto_keys k where k.user_id = ua) is distinct from d then
      v := v || 'limit_warned_on ';
    end if;
    select count(*) into n from private.auto_hits h where h.user_id = ua and h.test;
    for i in (n + 1) .. 5 loop
      j := svc.svc_auto_begin(ha, true, null);
      if j->>'limited' is distinct from 'false' then
        v := v || format('测试第%s次就limited ', i);
        exit;
      end if;
    end loop;
    j := svc.svc_auto_begin(ha, true, null);
    if j->>'limited' is distinct from 'true' or j->>'warn' is distinct from 'false' then
      v := v || '测试第6次=' || coalesce(j::text, 'null') || ' ';
    end if;
    select count(*) into n from private.auto_events e where e.user_id = ua and e.kind = 'limited';
    if n <> 1 then
      v := v || format('limited事件=%s ', n);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B2 限流不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B2:' || sqlerrm));
  end;

  -- B3a. 假站主 uo（邮箱在 owner_emails）＋keep_samples 真 → 回 true、1 列；原文截到 1000 字、src_raw 截到 40 字
  total := total + 1;
  begin
    v2 := svc.svc_auto_key_set(uo, ho, true, 'create');
    b := svc.svc_auto_sample(uo, 'tng', repeat('字', 1200), now(), 'pay', repeat('w', 50));
    select count(*), max(char_length(s.text)), max(char_length(s.src_raw)) into n, n2, n3
      from private.auto_samples s where s.user_id = uo;
    ok := v2 = 'created' and b and n = 1 and n2 = 1000 and n3 = 40;
    if ok then pass := pass + 1; else fails := array_append(fails, format('B3a 站主存样本:set=%s 回=%s 列=%s 原文字数=%s src_raw字数=%s', v2, b, n, n2, n3)); end if;
  exception when others then fails := array_append(fails, ('B3a:' || sqlerrm));
  end;

  -- B3b. 假站主 uo2，但钥匙 keep_samples 假 → 回 false、0 列
  total := total + 1;
  begin
    v2 := svc.svc_auto_key_set(uo2, ho2, false, 'create');
    b := svc.svc_auto_sample(uo2, 'tng', '假通知B3b RM1.00', now(), 'pay');
    select count(*) into n from private.auto_samples s where s.user_id = uo2;
    ok := v2 = 'created' and b = false and n = 0;
    if ok then pass := pass + 1; else fails := array_append(fails, format('B3b 不留样本却存了:set=%s 回=%s 列=%s', v2, b, n)); end if;
  exception when others then fails := array_append(fails, ('B3b:' || sqlerrm));
  end;

  -- B3c. 不是站主的 ub，钥匙 keep_samples 却是真（旗标出错的情况）→ 回 false、0 列
  total := total + 1;
  begin
    v2 := svc.svc_auto_key_set(ub, hb, true, 'create');
    b := svc.svc_auto_sample(ub, 'tng', '假通知B3c RM1.00', now(), 'pay');
    select count(*) into n from private.auto_samples s where s.user_id = ub;
    ok := v2 = 'created' and b = false and n = 0;
    if ok then pass := pass + 1; else fails := array_append(fails, format('B3c 非站主存了样本:set=%s 回=%s 列=%s', v2, b, n)); end if;
  exception when others then fails := array_append(fails, ('B3c:' || sqlerrm));
  end;

  -- B4. 作废站主 uo 的钥匙（有 1 笔样本、有 AI 同意）→ 回 true；之后 begin 回 null；
  --     这个人的钥匙、样本、AI 同意都 0 列；再作废一次 → false
  total := total + 1;
  begin
    b := svc.svc_auto_ai_consent(uo, 'tng', true);
    select count(*) into n from private.auto_samples s where s.user_id = uo;
    select count(*) into n2 from private.auto_ai_ok a where a.user_id = uo;
    b2 := svc.svc_auto_key_revoke(uo);
    j := svc.svc_auto_begin(ho, false, 'tng');
    ok := b and n = 1 and n2 = 1 and b2 and j is null
      and not exists (select 1 from private.auto_keys k where k.user_id = uo)
      and not exists (select 1 from private.auto_samples s where s.user_id = uo)
      and not exists (select 1 from private.auto_ai_ok a where a.user_id = uo)
      and svc.svc_auto_key_revoke(uo) = false;
    if ok then pass := pass + 1; else fails := array_append(fails, format('B4 作废:同意=%s 之前样本=%s 之前同意=%s 作废=%s begin=%s', b, n, n2, b2, coalesce(j::text, 'null'))); end if;
  exception when others then fails := array_append(fails, ('B4:' || sqlerrm));
  end;

  -- ======================= K 组：钥匙管理 =======================

  -- K1. key_set：没钥匙 reset → 'none'（不写 event）；已有 create → 'exists'（hash 不变）；
  --     暂停中 reset → 'replaced'：换 hash、清 last_test_at；paused、keep_samples、last_seen_at 都不动；旧 hash 查不到、新 hash 认得；
  --     24 小时内第 6 次建立／换钥匙 → 'limited'（hash 不变）
  total := total + 1;
  begin
    v := '';
    v2 := svc.svc_auto_key_set(uc, hx, false, 'reset');
    if v2 is distinct from 'none' or exists (select 1 from private.auto_keys k where k.user_id = uc)
       or exists (select 1 from private.auto_events e where e.user_id = uc and e.kind = 'key') then
      v := v || 'none=' || coalesce(v2, 'null') || ' ';
    end if;
    v2 := svc.svc_auto_key_set(ub, hb2, false, 'create');
    if v2 is distinct from 'exists' or (select k.key_hash from private.auto_keys k where k.user_id = ub) is distinct from hb then
      v := v || 'exists=' || coalesce(v2, 'null') || ' ';
    end if;
    perform svc.svc_auto_key_pause(ub, true);
    ts := now() - interval '30 minutes';
    update private.auto_keys set last_test_at = now() - interval '1 hour', last_seen_at = ts where user_id = ub;
    v2 := svc.svc_auto_key_set(ub, hb2, false, 'reset');
    if v2 is distinct from 'replaced'
       or not exists (select 1 from private.auto_keys k where k.user_id = ub and k.key_hash = hb2 and k.paused = 'user'
                       and k.keep_samples and k.last_test_at is null and k.last_seen_at = ts) then
      v := v || 'reset=' || coalesce(v2, 'null') || ' ';
    end if;
    if svc.svc_auto_begin(hb, false, 'tng') is not null then
      v := v || '旧hash还认得 ';
    end if;
    j := svc.svc_auto_begin(hb2, false, 'tng');
    if (j->>'user')::uuid is distinct from ub or j->>'paused' is distinct from 'user' then
      v := v || '新hash=' || coalesce(j::text, 'null') || ' ';
    end if;
    -- 到这里 ub 有 2 笔 key event（B3c 建立＋上面的 reset），再换 3 次到 5 笔，第 6 次被挡
    for i in 1 .. 3 loop
      v2 := svc.svc_auto_key_set(ub, md5('auto-hb-loop' || i) || md5('auto-hb-loop-2' || i), false, 'reset');
      if v2 is distinct from 'replaced' then
        v := v || format('第%s次换=%s ', i, v2);
      end if;
    end loop;
    v2 := svc.svc_auto_key_set(ub, hb, false, 'reset');
    if v2 is distinct from 'limited' or (select k.key_hash from private.auto_keys k where k.user_id = ub) = hb then
      v := v || 'limited=' || coalesce(v2, 'null') || ' ';
    end if;
    select count(*) into n from private.auto_events e where e.user_id = ub and e.kind = 'key';
    if n <> 5 then
      v := v || format('key事件=%s ', n);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('K1 建立／换钥匙不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('K1:' || sqlerrm));
  end;

  -- K2. 暂停／继续：没钥匙 → false；继续 → paused 清掉（bot 被封锁 'tg_blocked' 也清掉）；暂停 → 'user'；begin 回传的 paused 跟着变
  total := total + 1;
  begin
    v := '';
    select k.key_hash into v2 from private.auto_keys k where k.user_id = ub;
    if svc.svc_auto_key_pause(uc, true) is distinct from false then
      v := v || '没钥匙 ';
    end if;
    b := svc.svc_auto_key_pause(ub, false);
    if b is distinct from true or (svc.svc_auto_begin(v2, false, 'tng'))->'paused' is distinct from 'null'::jsonb then
      v := v || '继续 ';
    end if;
    update private.auto_keys set paused = 'tg_blocked' where user_id = ub;
    if (svc.svc_auto_begin(v2, false, 'tng'))->>'paused' is distinct from 'tg_blocked' then
      v := v || '封锁 ';
    end if;
    perform svc.svc_auto_key_pause(ub, false);
    if (select k.paused from private.auto_keys k where k.user_id = ub) is not null then
      v := v || '封锁后继续 ';
    end if;
    perform svc.svc_auto_key_pause(ub, true);
    if (select k.paused from private.auto_keys k where k.user_id = ub) is distinct from 'user' then
      v := v || '暂停 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('K2 暂停／继续不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('K2:' || sqlerrm));
  end;

  -- K3. AI 同意：没钥匙 → false、不写；同意 → 1 列，begin 的 ai_ok 只对那个来源是 true（来源 null、'applepay' → false）；
  --     再同意一次 → ok_at 保留第一次的时间；关掉 → 那一列删掉、ai_ok 变 false；来源格式不对（大写 'TNG'）→ 错误
  total := total + 1;
  begin
    v := '';
    if svc.svc_auto_ai_consent(uc, 'tng', true) is distinct from false
       or exists (select 1 from private.auto_ai_ok a where a.user_id = uc) then
      v := v || '没钥匙 ';
    end if;
    b := svc.svc_auto_ai_consent(ua, 'tng', true);
    ts := now() - interval '1 day';
    update private.auto_ai_ok set ok_at = ts where user_id = ua and src = 'tng';
    b2 := svc.svc_auto_ai_consent(ua, 'tng', true);
    if b is distinct from true or b2 is distinct from true
       or (select a.ok_at from private.auto_ai_ok a where a.user_id = ua and a.src = 'tng') is distinct from ts then
      v := v || '同意 ';
    end if;
    if (svc.svc_auto_begin(ha, false, 'tng'))->>'ai_ok' is distinct from 'true'
       or (svc.svc_auto_begin(ha, false, 'applepay'))->>'ai_ok' is distinct from 'false'
       or (svc.svc_auto_begin(ha, false, null))->>'ai_ok' is distinct from 'false' then
      v := v || 'begin的ai_ok ';
    end if;
    b := svc.svc_auto_ai_consent(ua, 'tng', false);
    if b is distinct from true or exists (select 1 from private.auto_ai_ok a where a.user_id = ua)
       or (svc.svc_auto_begin(ha, false, 'tng'))->>'ai_ok' is distinct from 'false' then
      v := v || '关掉 ';
    end if;
    begin
      perform svc.svc_auto_ai_consent(ua, 'TNG', true);
      v := v || '大写来源没挡 ';
    exception when others then null;
    end;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('K3 AI 同意不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('K3:' || sqlerrm));
  end;

  -- ======================= S 组：状态页 =======================

  -- S1. 没钥匙 → null；有钥匙 → 刚好 7 个键，没连 Telegram 时 tg false、ai_ok 是 {}；
  --     today 只算这个人、马来西亚今天 00:00 起的：received 不算 test／key／limited；dropped＝drop＋otp＋unknown＋error；
  --     unnotified 只算 recorded／asked：notified false 算、null 而且 3 分钟前算、null 但 1 分钟前不算、true 不算（别的种类 null 也不算）
  --     注意：马来西亚 00:00–00:15 之间跑，10 分钟前的测试列会落在昨天而误报，换个时间再跑。
  total := total + 1;
  begin
    v2 := svc.svc_auto_key_set(ud, hd, false, 'create');
    insert into private.auto_events (user_id, at, src, kind, notified) values
      (ud, now() - interval '10 minutes', 'tng', 'recorded', true),
      (ud, now() - interval '3 minutes', 'tng', 'recorded', null),
      (ud, now() - interval '1 minute', 'tng', 'recorded', null),
      (ud, now() - interval '10 minutes', 'tng', 'asked', false),
      (ud, now() - interval '10 minutes', 'tng', 'drop', null),
      (ud, now() - interval '10 minutes', 'tng', 'otp', null),
      (ud, now() - interval '10 minutes', 'tng', 'unknown', null),
      (ud, now() - interval '10 minutes', null, 'error', null),
      (ud, now() - interval '10 minutes', null, 'unsupported', null),
      (ud, now() - interval '10 minutes', 'tng', 'dup', null),
      (ud, now() - interval '10 minutes', null, 'test', null),
      (ud, now() - interval '10 minutes', 'tng', 'limited', null),
      (ud, (date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur') - interval '1 minute', 'tng', 'drop', null),
      (ub, now() - interval '10 minutes', 'tng', 'recorded', null);
    j := svc.svc_auto_key_status(ud);
    ok := v2 = 'created' and svc.svc_auto_key_status(uc) is null
      and j is not distinct from jsonb_build_object('paused', null, 'tg', false, 'tested_at', null, 'seen_at', null,
            'recorded_at', null, 'ai_ok', '{}'::jsonb,
            'today', jsonb_build_object('received', 10, 'recorded', 3, 'asked', 1, 'dropped', 4, 'unsupported', 1, 'unnotified', 2));
    if ok then pass := pass + 1; else fails := array_append(fails, ('S1 状态不对:' || coalesce(v2, 'null') || ' ' || coalesce(j::text, 'null'))); end if;
  exception when others then fails := array_append(fails, ('S1:' || sqlerrm));
  end;

  -- S2. 状态跟着资料变：paused 原因、tg（连了 Telegram 就是 true）、三个时间原样回传、ai_ok 列出同意过的来源 {"tng": true}
  total := total + 1;
  begin
    ts := now() - interval '1 hour';
    update private.auto_keys set paused = 'tg_blocked', last_test_at = ts, last_seen_at = ts - interval '1 hour',
                                 last_record_at = ts - interval '2 hours'
     where user_id = ud;
    insert into private.telegram_links (telegram_id, user_id, kind) values (td, ud, 'email');
    b := svc.svc_auto_ai_consent(ud, 'tng', true);
    j := svc.svc_auto_key_status(ud);
    ok := b and j->>'paused' = 'tg_blocked' and j->'tg' = 'true'::jsonb
      and (j->>'tested_at')::timestamptz = ts and (j->>'seen_at')::timestamptz = ts - interval '1 hour'
      and (j->>'recorded_at')::timestamptz = ts - interval '2 hours' and j->'ai_ok' = '{"tng": true}'::jsonb;
    if ok then pass := pass + 1; else fails := array_append(fails, ('S2 状态没跟着变:' || coalesce(j::text, 'null'))); end if;
  exception when others then fails := array_append(fails, ('S2:' || sqlerrm));
  end;

  -- ======================= E 组：事件 =======================

  -- E1. event 回这个人 24 小时内同种类的数目（含这一笔；25 小时前的、别人的、别种类的不算）；
  --     src_raw 只在 'unsupported'（截 40 字）或空字串（没带来源）时存，其他种类一律 null；种类不在清单 → 错误
  total := total + 1;
  begin
    v := '';
    insert into private.auto_events (user_id, at, src, kind) values
      (uo2, now() - interval '25 hours', 'tng', 'notice'),
      (ub, now(), 'tng', 'notice');
    n := svc.svc_auto_event(uo2, 'tng', 'notice');
    n2 := svc.svc_auto_event(uo2, 'tng', 'notice');
    n3 := svc.svc_auto_event(uo2, null, 'dup');
    if n is distinct from 1 or n2 is distinct from 2 or n3 is distinct from 1 then
      v := v || format('数目=%s,%s,%s ', n, n2, n3);
    end if;
    perform svc.svc_auto_event(uo2, null, 'unsupported', repeat('w', 50));
    perform svc.svc_auto_event(uo2, 'tng', 'drop', 'FakeWallet');
    perform svc.svc_auto_event(uo2, 'tng', 'recorded', '');
    if (select char_length(e.src_raw) from private.auto_events e where e.user_id = uo2 and e.kind = 'unsupported') is distinct from 40
       or (select e.src_raw from private.auto_events e where e.user_id = uo2 and e.kind = 'drop') is not null
       or (select e.src_raw from private.auto_events e where e.user_id = uo2 and e.kind = 'recorded') is distinct from ''
       or exists (select 1 from private.auto_events e where e.user_id = uo2 and e.kind in ('notice', 'dup') and e.src_raw is not null) then
      v := v || 'src_raw ';
    end if;
    begin
      perform svc.svc_auto_event(uo2, 'tng', 'nope');
      v := v || '不认识的种类没挡 ';
    exception when others then null;
    end;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('E1 事件不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('E1:' || sqlerrm));
  end;

  -- ======================= C 组：清旧资料 =======================

  -- C1. 查不到钥匙的 begin 不清；查到钥匙的 begin 才清：每张表超过保留期限的删掉、期限内的留着
  --     （events 7 天、recent 48 小时、hits 2 天、asks 48 小时、ai_uses 2 天、samples 14 天）
  total := total + 1;
  begin
    insert into private.auto_events (user_id, at, src, kind) values
      (uc, now() - interval '8 days', 'tng', 'drop'), (uc, now() - interval '6 days', 'tng', 'drop');
    insert into private.auto_recent (user_id, hash, at) values
      (uc, 'c1-old', now() - interval '49 hours'), (uc, 'c1-new', now() - interval '47 hours');
    insert into private.auto_hits (user_id, at, test) values
      (uc, now() - interval '3 days', false), (uc, now() - interval '1 day', false);
    insert into private.auto_asks (user_id, pending_id, via, created_at) values
      (uc, pc1, 'tng', now() - interval '49 hours'), (uc, pc2, 'tng', now() - interval '47 hours');
    insert into private.auto_ai_uses (user_id, src, at) values
      (uc, 'tng', now() - interval '3 days'), (uc, 'tng', now() - interval '1 day');
    insert into private.auto_samples (user_id, src, text, at, result, saved_at) values
      (uc, 'tng', '假通知C1旧', null, 'pay', now() - interval '15 days'),
      (uc, 'tng', '假通知C1新', null, 'pay', now() - interval '13 days');
    -- 三轮各数一次「过期的／期限内的」（6 张表各一位数）：刚插入、查不到钥匙的 begin 之后、查到钥匙的 begin 之后
    v := '';
    for i in 1 .. 3 loop
      if i = 2 then
        j := svc.svc_auto_begin(hx, false, 'tng');
      elsif i = 3 then
        j := svc.svc_auto_begin(ha, false, 'tng');
      end if;
      select format('%s%s%s%s%s%s/%s%s%s%s%s%s',
        (select count(*) from private.auto_events e where e.user_id = uc and e.at < now() - interval '7 days'),
        (select count(*) from private.auto_recent r where r.user_id = uc and r.at < now() - interval '48 hours'),
        (select count(*) from private.auto_hits h where h.user_id = uc and h.at < now() - interval '2 days'),
        (select count(*) from private.auto_asks a where a.user_id = uc and a.created_at < now() - interval '48 hours'),
        (select count(*) from private.auto_ai_uses a where a.user_id = uc and a.at < now() - interval '2 days'),
        (select count(*) from private.auto_samples s where s.user_id = uc and s.saved_at < now() - interval '14 days'),
        (select count(*) from private.auto_events e where e.user_id = uc and e.at >= now() - interval '7 days'),
        (select count(*) from private.auto_recent r where r.user_id = uc and r.at >= now() - interval '48 hours'),
        (select count(*) from private.auto_hits h where h.user_id = uc and h.at >= now() - interval '2 days'),
        (select count(*) from private.auto_asks a where a.user_id = uc and a.created_at >= now() - interval '48 hours'),
        (select count(*) from private.auto_ai_uses a where a.user_id = uc and a.at >= now() - interval '2 days'),
        (select count(*) from private.auto_samples s where s.user_id = uc and s.saved_at >= now() - interval '14 days'))
        into v2;
      v := v || v2 || ' ';
    end loop;
    ok := v = '111111/111111 111111/111111 000000/111111 ';
    if ok then pass := pass + 1; else fails := array_append(fails, ('C1 清旧资料不对（过期/期限内，三轮）:' || v)); end if;
  exception when others then fails := array_append(fails, ('C1:' || sqlerrm));
  end;

  -- ======================= 结尾（之后的检查加在这一段前面） =======================
  raise exception 'VERIFY auto: % / % PASS。失败: %。G 闸门（开放给朋友前要是 0 列、false）：样本 % 列、有 keep_samples 为真的钥匙 %',
    pass, total, case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end, g_samples, g_keep;
end
$$;
