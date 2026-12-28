-- 记账 App · 04 自动记账的检查
--   A 组：via 栏、auto_asks、auto_mark 触发器
--   B 组：钥匙建立、开始（认人＋限流）、试用期样本、作废；K 组：钥匙管理；S 组：状态页；E 组：事件；C 组：清旧资料
--   B5–B13：去重、记账（先问／直接记）、AI 改分类、AI 次数、问句按［要记］、登记（claim）、连接被解除、钥匙暂停／作废
--   G 闸门：样本表有几列、没打开「留原文」却有样本的几列（一定要是 0）、打开的是哪几个账号（id 前 4 个字；不算 PASS／失败，只在最后列出来）
-- 用法：先跑过 04-auto.sql，再 supabase db query --remote -f supabase/sql/verify-auto.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY auto: 通过数 / 总数 PASS。失败: …。G 闸门…：样本 N 列、没打开留原文却有的 0 列、打开的账号 xxxx。
--       这是故意的：用错误结束，脚本里建的临时用户、连接、账目、问句会全部自动撤回，不留垃圾。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 这里也是 PostgreSQL 行为的实测证据（触发器的 WHEN、模拟 App 的 upsert 不动 via）；不依赖触发器的执行顺序。
-- 测试用 user id 用 …0000000a01 起、Telegram id 用 5000000611 起、update_id 用 9000000601 起的假号段。
-- 假站主的邮箱用假网域 owner-test…@example.invalid，插进 owner_emails 后跟着整段撤回。
-- 整段在同一个交易里跑，now() 从头到尾是同一个时间：B5 的去重是「先后两次」，不是并发（真并发在上线时实测）。
-- B 组记账用的金额一律 70000 仙起（跟 A 组的 601xx 分开），同一天同金额的账不会互相干扰。
-- 之后的检查接在最后 raise exception 那段的前面。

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
  g_bad     bigint;
  g_keep    text;
  -- 以下 B2b、B5–B13、K4、S3 用
  ue  uuid := '00000000-0000-4000-8000-000000000a07';  -- B2b 限流提醒（一开始没连 Telegram）
  uf  uuid := '00000000-0000-4000-8000-000000000a08';  -- B12 连接被解除
  ug  uuid := '00000000-0000-4000-8000-000000000a09';  -- B8 AI 次数
  te  bigint := 5000000613;
  tf  bigint := 5000000614;
  he  text := md5('auto-he') || md5('auto-he-2');
  hf  text := md5('auto-hf') || md5('auto-hf-2');
  h1  text;  -- 去重用的 hash（格式跟 Edge Function 一样是 64 个十六进位字；函数只检查长度）
  h2  text;
  u2  uuid;
  j2  jsonb;
  eid bigint;
  fns text[] := array[
    'svc.svc_auto_key_set(uuid,text,boolean,text)', 'svc.svc_auto_key_pause(uuid,boolean)', 'svc.svc_auto_key_revoke(uuid)',
    'svc.svc_auto_ai_consent(uuid,text,boolean)', 'svc.svc_auto_key_status(uuid)', 'svc.svc_auto_begin(text,boolean,text)',
    'svc.svc_auto_event(uuid,text,text,text)', 'svc.svc_auto_sample(uuid,text,text,timestamptz,text,text)',
    'svc.svc_auto_claim(uuid,bigint,text,integer)',
    'svc.svc_auto_record(uuid,bigint,text,text,integer,text,text,bigint,text,date,text,bigint)',
    'svc.svc_auto_set_ai_category(uuid,uuid,text,text)', 'svc.svc_auto_notified(uuid,bigint,boolean)',
    'svc.svc_auto_tg_blocked(uuid)', 'svc.svc_auto_ai_reserve(uuid,text,integer,integer,integer)',
    'svc.svc_auto_ai_refund(uuid,bigint,bigint)'];
begin
  -- G 闸门：在插入任何测试资料之前先数（不算 PASS／失败，只在最后列出数字）
  g_samples := (select count(*) from private.auto_samples);
  g_bad := (select count(*) from private.auto_samples m where not exists (select 1 from private.auto_keys k where k.user_id = m.user_id and k.keep_samples));
  g_keep := (select string_agg(left(k.user_id::text, 4), '、' order by k.user_id) from private.auto_keys k where k.keep_samples);

  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data)
  values ('00000000-0000-0000-0000-000000000000', ua, 'authenticated', 'authenticated', 'uaauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ub, 'authenticated', 'authenticated', 'ubauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uc, 'authenticated', 'authenticated', 'ucauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ud, 'authenticated', 'authenticated', 'udauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uo, 'authenticated', 'authenticated', 'owner-test@example.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uo2, 'authenticated', 'authenticated', 'owner-test2@example.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ue, 'authenticated', 'authenticated', 'ueauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uf, 'authenticated', 'authenticated', 'ufauto@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ug, 'authenticated', 'authenticated', 'ugauto@test.invalid', '{"kind":"email"}');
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
  --     15 个 svc 函数（第 2、3 段）definer、search_path = ''、lock_timeout 3s、anon／authenticated 不能执行、service_role 能；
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

  -- B2b. 限流提醒要发得出去才算：通知满 60 次时，没连 Telegram → limited、warn false、limit_warned_on 不写（tg 是 null）；
  --      连了但 bot 被封锁（paused 'tg_blocked'）→ 一样 warn false、不写；用户自己暂停（'user'）→ warn true、limit_warned_on = 今天
  total := total + 1;
  begin
    v := '';
    v2 := svc.svc_auto_key_set(ue, he, false, 'create');
    insert into private.auto_hits (user_id, test) select ue, false from generate_series(1, 60);
    j := svc.svc_auto_begin(he, false, 'tng');
    if j->>'limited' is distinct from 'true' or j->>'warn' is distinct from 'false' or j->'tg' is distinct from 'null'::jsonb
       or (select k.limit_warned_on from private.auto_keys k where k.user_id = ue) is not null then
      v := v || '没连=' || coalesce(j::text, 'null') || ' ';
    end if;
    insert into private.telegram_links (telegram_id, user_id, kind) values (te, ue, 'email');
    update private.auto_keys set paused = 'tg_blocked' where user_id = ue;
    j := svc.svc_auto_begin(he, false, 'tng');
    if j->>'limited' is distinct from 'true' or j->>'warn' is distinct from 'false' or (j->>'tg')::bigint is distinct from te
       or (select k.limit_warned_on from private.auto_keys k where k.user_id = ue) is not null then
      v := v || '封锁=' || coalesce(j::text, 'null') || ' ';
    end if;
    update private.auto_keys set paused = 'user' where user_id = ue;
    j := svc.svc_auto_begin(he, false, 'tng');
    if j->>'limited' is distinct from 'true' or j->>'warn' is distinct from 'true'
       or (select k.limit_warned_on from private.auto_keys k where k.user_id = ue) is distinct from d then
      v := v || '自己暂停=' || coalesce(j::text, 'null') || ' ';
    end if;
    ok := v2 = 'created' and v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B2b 限流提醒不对:' || coalesce(v2, 'null') || ' ' || v)); end if;
  exception when others then fails := array_append(fails, ('B2b:' || sqlerrm));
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

  -- K4. bot 被封锁：svc_auto_tg_blocked → paused 变 'tg_blocked'（原本是用户自己暂停也一样）、begin 回传跟着变；
  --     没钥匙的人 → 不报错、不多出钥匙；之后按继续（pause false）→ 清掉
  total := total + 1;
  begin
    v := '';
    select k.key_hash into v2 from private.auto_keys k where k.user_id = ub;
    perform svc.svc_auto_tg_blocked(ub);
    if (select k.paused from private.auto_keys k where k.user_id = ub) is distinct from 'tg_blocked'
       or (svc.svc_auto_begin(v2, false, 'tng'))->>'paused' is distinct from 'tg_blocked' then
      v := v || '封锁 ';
    end if;
    perform svc.svc_auto_tg_blocked(uc);
    if exists (select 1 from private.auto_keys k where k.user_id = uc) then
      v := v || '没钥匙的人多了钥匙 ';
    end if;
    perform svc.svc_auto_key_pause(ub, false);
    if (select k.paused from private.auto_keys k where k.user_id = ub) is not null then
      v := v || '继续 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('K4 bot 被封锁不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('K4:' || sqlerrm));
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

  -- S3. 通知结果（ud 在 S2 连了 Telegram td）：svc_auto_record 写的 recorded event 一开始 notified 是 null；
  --     超过 2 分钟还是 null → 状态页 unnotified 多 1；svc_auto_notified(true) → 减回去；别人（ua）改不到；
  --     另一笔 notified(false) → 马上算进去；别种类（dup）的 event 改不到（notified 仍是 null）
  --     注意：马来西亚 00:00–00:05 之间跑，3 分钟前的测试列会落在昨天而误报，换个时间再跑。
  --     （S2 把 ud 设成 'tg_blocked'；暂停中 record 会回 gone，所以先解除暂停）
  total := total + 1;
  begin
    v := '';
    update private.auto_keys set paused = null where user_id = ud;
    n := ((svc.svc_auto_key_status(ud))->'today'->>'unnotified')::int;
    j := svc.svc_auto_record(ud, td, 'tng', null, null, 'auto', 'expense', 70301, 'other', d, '假店S3', 100000);
    eid := (j->>'event_id')::bigint;
    if j->>'status' is distinct from 'recorded'
       or (select e.notified from private.auto_events e where e.id = eid) is not null then
      v := v || '记账=' || coalesce(j::text, 'null') || ' ';
    end if;
    update private.auto_events set at = now() - interval '3 minutes' where id = eid;
    n2 := ((svc.svc_auto_key_status(ud))->'today'->>'unnotified')::int;
    if n2 is distinct from n + 1 then
      v := v || format('超过2分钟=%s(之前%s) ', n2, n);
    end if;
    perform svc.svc_auto_notified(ua, eid, false);
    if (select e.notified from private.auto_events e where e.id = eid) is not null then
      v := v || '别人改到了 ';
    end if;
    perform svc.svc_auto_notified(ud, eid, true);
    n2 := ((svc.svc_auto_key_status(ud))->'today'->>'unnotified')::int;
    if n2 is distinct from n or (select e.notified from private.auto_events e where e.id = eid) is distinct from true then
      v := v || format('送到后=%s(之前%s) ', n2, n);
    end if;
    j := svc.svc_auto_record(ud, td, 'tng', null, null, 'auto', 'expense', 70302, 'other', d, '假店S3', 100000);
    perform svc.svc_auto_notified(ud, (j->>'event_id')::bigint, false);
    n2 := ((svc.svc_auto_key_status(ud))->'today'->>'unnotified')::int;
    if n2 is distinct from n + 1 then
      v := v || format('没送到=%s(之前%s) ', n2, n);
    end if;
    perform svc.svc_auto_event(ud, 'tng', 'dup');
    select max(e.id) into eid from private.auto_events e where e.user_id = ud and e.kind = 'dup';
    perform svc.svc_auto_notified(ud, eid, true);
    if (select e.notified from private.auto_events e where e.id = eid) is not null then
      v := v || 'dup被改 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('S3 通知结果不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('S3:' || sqlerrm));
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

  -- ======================= B5–B13：记账、AI 改分类、AI 次数、登记、暂停／作废 =======================
  -- 主角 ua 连着 Telegram ta；金额一律 70000 仙起（同一天同金额才会互相影响）。
  -- 注意前后依赖：record／claim 要「连着 Telegram、有钥匙、没暂停」才会做事。
  --   ua 的钥匙是 B1 建的（连接在开头插入）；ud 的钥匙是 S1 建的、连接是 S2 插的（S2 还把他设成暂停，S3、B11 会先解除）。
  --   B1 或 S1（S2）失败的话，这一段用到 ua／ud 的项目会跟着一连串失败（多半回 gone）——先修好 B1、S1、S2 再看后面。

  -- B5. 去重（先后两次）：window 172800 同 hash 两次 → 第二次刚好回 {"status":"dup"}、账只有 1 笔；
  --     登记时间改成 1 小时前也还是 dup（48 小时内）；每次 dup 都写一笔 src 'tng' 的 dup event；
  --     window 30：同 hash 第二次 dup，把 auto_recent.at 改成 31 秒前 → 第三次可记（账 2 笔、登记时间改成现在）
  total := total + 1;
  begin
    v := '';
    h1 := md5('auto-b5-1') || md5('auto-b5-1b');
    j := svc.svc_auto_record(ua, ta, 'tng', h1, 172800, 'auto', 'expense', 70501, 'food', d, '假店B5', 100000);
    j2 := svc.svc_auto_record(ua, ta, 'tng', h1, 172800, 'auto', 'expense', 70501, 'food', d, '假店B5', 100000);
    if j->>'status' is distinct from 'recorded' or j2 is distinct from '{"status": "dup"}'::jsonb then
      v := v || '48小时两次=' || coalesce(j::text, 'null') || ',' || coalesce(j2::text, 'null') || ' ';
    end if;
    update private.auto_recent set at = now() - interval '1 hour' where user_id = ua and hash = h1;
    j2 := svc.svc_auto_record(ua, ta, 'tng', h1, 172800, 'auto', 'expense', 70501, 'food', d, '假店B5', 100000);
    if j2 is distinct from '{"status": "dup"}'::jsonb then
      v := v || '48小时一小时前=' || coalesce(j2::text, 'null') || ' ';
    end if;
    select count(*) into n from public.transactions t where t.user_id = ua and t.amount_minor = 70501;
    select count(*) into n2 from private.auto_events e where e.user_id = ua and e.kind = 'dup' and e.src = 'tng';
    if n <> 1 or n2 <> 2 then
      v := v || format('账=%s dup事件=%s ', n, n2);
    end if;
    h2 := md5('auto-b5-2') || md5('auto-b5-2b');
    j := svc.svc_auto_record(ua, ta, 'tng', h2, 30, 'auto', 'expense', 70502, 'food', d, '假店B5', 100000);
    j2 := svc.svc_auto_record(ua, ta, 'tng', h2, 30, 'auto', 'expense', 70502, 'food', d, '假店B5', 100000);
    if j->>'status' is distinct from 'recorded' or j2->>'status' is distinct from 'dup' then
      v := v || '30秒两次=' || coalesce(j::text, 'null') || ',' || coalesce(j2::text, 'null') || ' ';
    end if;
    update private.auto_recent set at = now() - interval '31 seconds' where user_id = ua and hash = h2;
    j := svc.svc_auto_record(ua, ta, 'tng', h2, 30, 'auto', 'expense', 70502, 'food', d, '假店B5', 100000);
    select count(*) into n from public.transactions t where t.user_id = ua and t.amount_minor = 70502;
    if j->>'status' is distinct from 'recorded' or n <> 2
       or (select r.at from private.auto_recent r where r.user_id = ua and r.hash = h2) is distinct from now() then
      v := v || format('31秒后=%s 账=%s ', coalesce(j::text, 'null'), n);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B5 去重不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B5:' || sqlerrm));
  end;

  -- B6. 'auto' 先问还是直接记：
  --   ① 已有一笔手动账（via null）同金额同天 → asked、reason 'similar'、similar＝那一笔；回传刚好 5 个键（含数字 event_id）；
  --      bot_pending（这个 telegram_id、similar_tx_id、reason、分类、备注）、auto_asks（via 'tng'）、asked event（pending_id、notified null）都对；没有写账
  --   ② 同金额同天只有 via 'tng' 的 → recorded：回传刚好 3 个键；账 source 'bot'、via 'tng'、两个时间都是 now()；
  --      last_record_at = now()；recorded event（tx_id、notified null）
  --   ③ 24 小时内有同收支同金额同天的问句（还没按）→ asked 'similar'、similar 是 null
  --   ④ 金额 = 100000（p_big_minor）→ asked 'big'、similar null；99999 → recorded
  --   ⑤ 同金额同天的账已删除、收支不同、或不是同一天 → recorded
  total := total + 1;
  begin
    v := '';
    u := gen_random_uuid();
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at)
    values (ua, u, 'expense', 70601, 'food', d, '假店B6手动', now() - interval '1 hour', now() - interval '1 hour');
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70601, 'other', d, '假店B6', 100000);
    u2 := (j->'pending'->>'id')::uuid;
    if j->>'status' is distinct from 'asked' or j->>'reason' is distinct from 'similar' or (j->'similar'->>'id')::uuid is distinct from u
       or (select array_agg(x order by x) from jsonb_object_keys(j) x) is distinct from array['event_id', 'pending', 'reason', 'similar', 'status']
       or jsonb_typeof(j->'event_id') is distinct from 'number'
       or not exists (select 1 from private.bot_pending bp where bp.id = u2 and bp.user_id = ua and bp.telegram_id = ta
                        and bp.reason = 'similar' and bp.similar_tx_id = u and bp.kind = 'expense' and bp.amount_minor = 70601
                        and bp.category_id = 'other' and bp.occurred_on = d and bp.note = '假店B6')
       or not exists (select 1 from private.auto_asks a where a.user_id = ua and a.pending_id = u2 and a.via = 'tng')
       or not exists (select 1 from private.auto_events e where e.id = (j->>'event_id')::bigint and e.user_id = ua
                        and e.kind = 'asked' and e.src = 'tng' and e.pending_id = u2 and e.tx_id is null and e.notified is null)
       or exists (select 1 from public.transactions t where t.user_id = ua and t.id = u2) then
      v := v || '①=' || coalesce(j::text, 'null') || ' ';
    end if;
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via)
    values (ua, gen_random_uuid(), 'expense', 70602, 'food', d, '假店B6tng', now() - interval '1 hour', now() - interval '1 hour', 'bot', 'tng');
    update private.auto_keys set last_record_at = null where user_id = ua;
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70602, 'other', d, '假店B6', 100000);
    u := (j->'tx'->>'id')::uuid;
    if j->>'status' is distinct from 'recorded'
       or (select array_agg(x order by x) from jsonb_object_keys(j) x) is distinct from array['event_id', 'status', 'tx']
       or jsonb_typeof(j->'event_id') is distinct from 'number'
       or j->'tx'->>'category_id' is distinct from 'other' or j->'tx'->>'note' is distinct from '假店B6'
       or (j->'tx'->>'amount_minor')::bigint is distinct from 70602
       or not exists (select 1 from public.transactions t where t.user_id = ua and t.id = u and t.source = 'bot' and t.via = 'tng'
                        and t.kind = 'expense' and t.occurred_on = d and not t.deleted and t.created_at = now() and t.updated_at = now())
       or (select k.last_record_at from private.auto_keys k where k.user_id = ua) is distinct from now()
       or not exists (select 1 from private.auto_events e where e.id = (j->>'event_id')::bigint and e.user_id = ua
                        and e.kind = 'recorded' and e.src = 'tng' and e.tx_id = u and e.pending_id is null and e.notified is null) then
      v := v || '②=' || coalesce(j::text, 'null') || ' ';
    end if;
    insert into private.bot_pending (id, user_id, telegram_id, reason, kind, amount_minor, category_id, occurred_on, note)
    values (gen_random_uuid(), ua, ta, 'big', 'expense', 70603, 'food', d, '假店B6问句');
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70603, 'other', d, '假店B6', 100000);
    if j->>'status' is distinct from 'asked' or j->>'reason' is distinct from 'similar' or j->'similar' is distinct from 'null'::jsonb then
      v := v || '③=' || coalesce(j::text, 'null') || ' ';
    end if;
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 100000, 'other', d, '假店B6', 100000);
    j2 := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 99999, 'other', d, '假店B6', 100000);
    if j->>'status' is distinct from 'asked' or j->>'reason' is distinct from 'big' or j->'similar' is distinct from 'null'::jsonb
       or j2->>'status' is distinct from 'recorded' then
      v := v || '④=' || coalesce(j::text, 'null') || ',' || coalesce(j2::text, 'null') || ' ';
    end if;
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, deleted)
    values (ua, gen_random_uuid(), 'expense', 70605, 'food', d, '假店B6删', now() - interval '1 hour', now() - interval '1 hour', true),
           (ua, gen_random_uuid(), 'income', 70606, 'salary', d, '假人B6收入', now() - interval '1 hour', now() - interval '1 hour', false),
           (ua, gen_random_uuid(), 'expense', 70607, 'food', d - 1, '假店B6昨天', now() - interval '1 hour', now() - interval '1 hour', false);
    if (svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70605, 'other', d, '假店B6', 100000))->>'status' is distinct from 'recorded'
       or (svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70606, 'other', d, '假店B6', 100000))->>'status' is distinct from 'recorded'
       or (svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70607, 'other', d, '假店B6', 100000))->>'status' is distinct from 'recorded' then
      v := v || '⑤ ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B6 先问／直接记不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B6:' || sqlerrm));
  end;

  -- B7a. AI 改分类：刚记好的 → 'done'：分类真的变成 p_to、updated_at > created_at（没被 lww_guard 静默略过）、收支不变；
  --      同一笔再叫一次 → 'skip'、分类不变；另一笔 p_from 跟现在的分类对不上 → 'skip'、分类不变
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70701, 'other', d, '假店B7', 100000);
    u := (j->'tx'->>'id')::uuid;
    v2 := svc.svc_auto_set_ai_category(ua, u, 'other', 'food');
    if v2 is distinct from 'done'
       or not exists (select 1 from public.transactions t where t.user_id = ua and t.id = u and t.category_id = 'food'
                        and t.kind = 'expense' and t.updated_at > t.created_at) then
      v := v || '第一次=' || coalesce(v2, 'null') || ' ';
    end if;
    v2 := svc.svc_auto_set_ai_category(ua, u, 'food', 'shopping');
    if v2 is distinct from 'skip' or (select t.category_id from public.transactions t where t.user_id = ua and t.id = u) is distinct from 'food' then
      v := v || '再一次=' || coalesce(v2, 'null') || ' ';
    end if;
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70704, 'other', d, '假店B7', 100000);
    u := (j->'tx'->>'id')::uuid;
    v2 := svc.svc_auto_set_ai_category(ua, u, 'shopping', 'food');
    if v2 is distinct from 'skip' or (select t.category_id from public.transactions t where t.user_id = ua and t.id = u) is distinct from 'other' then
      v := v || 'from对不上=' || coalesce(v2, 'null') || ' ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B7a AI 改分类不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B7a:' || sqlerrm));
  end;

  -- B7b. 用户先改过（updated_at 只多 1 微秒，模拟 App 编辑）→ 'skip'、分类不变（比的是资料库里的微秒，不是毫秒）
  total := total + 1;
  begin
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70702, 'other', d, '假店B7', 100000);
    u := (j->'tx'->>'id')::uuid;
    update public.transactions set updated_at = updated_at + interval '1 microsecond' where user_id = ua and id = u;
    v2 := svc.svc_auto_set_ai_category(ua, u, 'other', 'food');
    select t.category_id into v from public.transactions t where t.user_id = ua and t.id = u;
    ok := v2 = 'skip' and v = 'other'
      and (select t.updated_at - t.created_at from public.transactions t where t.user_id = ua and t.id = u) = interval '1 microsecond';
    if ok then pass := pass + 1; else fails := array_append(fails, format('B7b 用户改过还被改:回=%s 分类=%s', v2, v)); end if;
  exception when others then fails := array_append(fails, ('B7b:' || sqlerrm));
  end;

  -- B7c. 不该改的一律 'skip'、分类不变（每笔都是 updated_at = created_at、分类 = p_from，只差一个条件）：
  --      已删除的自动账、手动账（source 'manual'）却带 via、bot 账但 via 是 null（一般 bot 记的）、别人（ub）叫
  total := total + 1;
  begin
    v := '';
    u := gen_random_uuid();
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via, deleted)
    values (ua, u, 'expense', 70703, 'other', d, '假店B7删', now(), now(), 'bot', 'tng', true);
    if svc.svc_auto_set_ai_category(ua, u, 'other', 'food') is distinct from 'skip' then
      v := v || '已删除 ';
    end if;
    u := gen_random_uuid();
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via, deleted)
    values (ua, u, 'expense', 70705, 'other', d, '假店B7手动', now(), now(), 'manual', 'tng', false);
    if svc.svc_auto_set_ai_category(ua, u, 'other', 'food') is distinct from 'skip' then
      v := v || '手动 ';
    end if;
    u := gen_random_uuid();
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via, deleted)
    values (ua, u, 'expense', 70706, 'other', d, '假店B7一般bot', now(), now(), 'bot', null, false);
    if svc.svc_auto_set_ai_category(ua, u, 'other', 'food') is distinct from 'skip' then
      v := v || 'via空 ';
    end if;
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70707, 'other', d, '假店B7', 100000);
    if svc.svc_auto_set_ai_category(ub, (j->'tx'->>'id')::uuid, 'other', 'food') is distinct from 'skip' then
      v := v || '别人 ';
    end if;
    select count(*) into n from public.transactions t
     where t.user_id = ua and t.amount_minor in (70703, 70705, 70706, 70707) and t.category_id = 'other';
    if n <> 4 then
      v := v || format('分类还是other的只有%s笔 ', n);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B7c 不该改的被改:' || v)); end if;
  exception when others then fails := array_append(fails, ('B7c:' || sqlerrm));
  end;

  -- B7d. p_from = p_to → 一定是 raise exception（sqlstate P0001、讯息有 'p_from'），那笔账完全不动（updated_at 仍 = created_at）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 70708, 'other', d, '假店B7', 100000);
    u := (j->'tx'->>'id')::uuid;
    begin
      perform svc.svc_auto_set_ai_category(ua, u, 'other', 'other');
      v := v || '相同没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, 'p_from') = 0 then
      v := v || '相同错误不对:' || sqlerrm || ' ';
    end if;
    end;
    if j->>'status' is distinct from 'recorded'
       or not exists (select 1 from public.transactions t where t.user_id = ua and t.id = u
                        and t.category_id = 'other' and t.updated_at = t.created_at) then
      v := v || '账被动了=' || coalesce(j::text, 'null') || ' ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B7d 分类相同不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B7d:' || sqlerrm));
  end;

  -- B8. AI 次数（ug）：第一次 → ok、两边各一笔（auto_ai_uses 带来源 'tng'、bot_ai_uses）；
  --     refund：别人（ub）退 → 不删；本人退 → 两边都删；6 分钟前的 → 不删；
  --     这个来源 24 小时满 10 笔 → 刚好回 {"ok":false,"why":"src"}、不多写；别的来源（'applepay'）不受影响；
  --     bot_ai_uses 这个人满 30 笔 → why 'user'；全站上限 = 现在全站 24 小时笔数 → why 'site'（换 uc：他自己 0 笔）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_ai_reserve(ug, 'tng', 10, 30, 1000);
    if j->>'ok' is distinct from 'true'
       or not exists (select 1 from private.auto_ai_uses a where a.id = (j->>'use_id')::bigint and a.user_id = ug and a.src = 'tng')
       or not exists (select 1 from private.bot_ai_uses bu where bu.id = (j->>'bot_use_id')::bigint and bu.user_id = ug) then
      v := v || '第一次=' || coalesce(j::text, 'null') || ' ';
    end if;
    perform svc.svc_auto_ai_refund(ub, (j->>'use_id')::bigint, (j->>'bot_use_id')::bigint);
    select count(*) into n from private.auto_ai_uses a where a.user_id = ug;
    select count(*) into n2 from private.bot_ai_uses bu where bu.user_id = ug;
    if n <> 1 or n2 <> 1 then
      v := v || format('别人退后=%s,%s ', n, n2);
    end if;
    perform svc.svc_auto_ai_refund(ug, (j->>'use_id')::bigint, (j->>'bot_use_id')::bigint);
    select count(*) into n from private.auto_ai_uses a where a.user_id = ug;
    select count(*) into n2 from private.bot_ai_uses bu where bu.user_id = ug;
    if n <> 0 or n2 <> 0 then
      v := v || format('本人退后=%s,%s ', n, n2);
    end if;
    j := svc.svc_auto_ai_reserve(ug, 'tng', 10, 30, 1000);
    update private.auto_ai_uses set at = now() - interval '6 minutes' where id = (j->>'use_id')::bigint;
    update private.bot_ai_uses set at = now() - interval '6 minutes' where id = (j->>'bot_use_id')::bigint;
    perform svc.svc_auto_ai_refund(ug, (j->>'use_id')::bigint, (j->>'bot_use_id')::bigint);
    select count(*) into n from private.auto_ai_uses a where a.user_id = ug;
    select count(*) into n2 from private.bot_ai_uses bu where bu.user_id = ug;
    if n <> 1 or n2 <> 1 then
      v := v || format('6分钟前退后=%s,%s ', n, n2);
    end if;
    insert into private.auto_ai_uses (user_id, src) select ug, 'tng' from generate_series(1, 9);
    j := svc.svc_auto_ai_reserve(ug, 'tng', 10, 30, 1000);
    select count(*) into n from private.auto_ai_uses a where a.user_id = ug;
    select count(*) into n2 from private.bot_ai_uses bu where bu.user_id = ug;
    if j is distinct from '{"ok": false, "why": "src"}'::jsonb or n <> 10 or n2 <> 1 then
      v := v || format('来源满=%s 笔数=%s,%s ', coalesce(j::text, 'null'), n, n2);
    end if;
    j := svc.svc_auto_ai_reserve(ug, 'applepay', 10, 30, 1000);
    if j->>'ok' is distinct from 'true' then
      v := v || '别的来源=' || coalesce(j::text, 'null') || ' ';
    end if;
    insert into private.bot_ai_uses (user_id) select ug from generate_series(1, 28);
    j := svc.svc_auto_ai_reserve(ug, 'applepay', 10, 30, 1000);
    if j is distinct from '{"ok": false, "why": "user"}'::jsonb then
      v := v || '本人满=' || coalesce(j::text, 'null') || ' ';
    end if;
    select count(*) into n from private.bot_ai_uses bu where bu.at > now() - interval '24 hours';
    j := svc.svc_auto_ai_reserve(uc, 'tng', 10, 30, n);
    if j is distinct from '{"ok": false, "why": "site"}'::jsonb then
      v := v || format('全站满(%s)=%s ', n, coalesce(j::text, 'null'));
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B8 AI 次数不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B8:' || sqlerrm));
  end;

  -- B9. 用 svc_auto_record 建的问句（金额 ≥ 上限 → 'big'）→ 现有 svc_bot_confirm 写账 → 那笔 id = 问句 id、via = 'tng'、source 'bot'；问句删掉
  total := total + 1;
  begin
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 120009, 'other', d, '假店B9', 100000);
    u := (j->'pending'->>'id')::uuid;
    j2 := svc.svc_bot_confirm(ta, u);
    select t.via, t.source into v, v2 from public.transactions t where t.user_id = ua and t.id = u;
    ok := j->>'status' = 'asked' and j->>'reason' = 'big' and j2->>'status' = 'recorded' and v = 'tng' and v2 = 'bot'
      and not exists (select 1 from private.bot_pending bp where bp.id = u);
    if ok then pass := pass + 1; else fails := array_append(fails, format('B9 按要记后:via=%s source=%s %s %s', coalesce(v, 'null'), coalesce(v2, 'null'), coalesce(j::text, 'null'), coalesce(j2::text, 'null'))); end if;
  exception when others then fails := array_append(fails, ('B9:' || sqlerrm));
  end;

  -- B10. 'ask' 模式（转账）＋收入：就算有同金额同天的手动收入 → 仍是 asked、reason 'big'（bot_pending 存 'big'）、similar null；
  --      svc_bot_confirm 之后 → via 'tng'、kind 'income'、source 'bot'
  total := total + 1;
  begin
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at)
    values (ua, gen_random_uuid(), 'income', 70910, 'salary', d, '假人B10手动', now() - interval '1 hour', now() - interval '1 hour');
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'ask', 'income', 70910, 'other_income', d, '假人B10', 100000);
    u := (j->'pending'->>'id')::uuid;
    b := exists (select 1 from private.bot_pending bp where bp.id = u and bp.reason = 'big' and bp.kind = 'income' and bp.similar_tx_id is null);
    j2 := svc.svc_bot_confirm(ta, u);
    select t.via, t.kind into v, v2 from public.transactions t where t.user_id = ua and t.id = u and t.source = 'bot';
    ok := j->>'status' = 'asked' and j->>'reason' = 'big' and j->'similar' = 'null'::jsonb and b
      and j2->>'status' = 'recorded' and v = 'tng' and v2 = 'income';
    if ok then pass := pass + 1; else fails := array_append(fails, format('B10 转账问句:问句=%s via=%s kind=%s %s', b, coalesce(v, 'null'), coalesce(v2, 'null'), coalesce(j::text, 'null'))); end if;
  exception when others then fails := array_append(fails, ('B10:' || sqlerrm));
  end;

  -- B11. claim：同 hash 两次 → 刚好回 {"status":"new"}、{"status":"dup"}，dup 写一笔 src 是 null 的 dup event；
  --      window 172800：登记时间改成 1 小时前 → 仍是 dup（48 小时内）；
  --      别人（ud，连着 td）同 hash → new；claim 的 window 30：31 秒后再来 → new；
  --      record 带 p_hash null → 不查重、不登记（同内容连记两次都成功）；
  --      参数不合格 → 一定是 raise exception（sqlstate P0001），而且讯息里有对应的字：
  --      claim／record 的 window 60 → 'window'、来源大写 → 'src'、mode 不认识 → 'mode'、'auto' 没有 big_minor → 'big_minor'
  --      （别的错误混过去会记成失败）
  total := total + 1;
  begin
    v := '';
    update private.auto_keys set paused = null where user_id = ud;  -- S2 把 ud 设成 'tg_blocked'（暂停中 claim 会回 gone）
    h1 := md5('auto-b11') || md5('auto-b11b');
    select count(*) into n from private.auto_events e where e.user_id = ua and e.kind = 'dup' and e.src is null;
    j := svc.svc_auto_claim(ua, ta, h1, 172800);
    j2 := svc.svc_auto_claim(ua, ta, h1, 172800);
    select count(*) into n2 from private.auto_events e where e.user_id = ua and e.kind = 'dup' and e.src is null;
    if j is distinct from '{"status": "new"}'::jsonb or j2 is distinct from '{"status": "dup"}'::jsonb or n2 <> n + 1 then
      v := v || format('两次=%s,%s dup事件=%s→%s ', coalesce(j::text, 'null'), coalesce(j2::text, 'null'), n, n2);
    end if;
    update private.auto_recent set at = now() - interval '1 hour' where user_id = ua and hash = h1;
    if svc.svc_auto_claim(ua, ta, h1, 172800) is distinct from '{"status": "dup"}'::jsonb then
      v := v || '48小时一小时前 ';
    end if;
    if svc.svc_auto_claim(ud, td, h1, 30) is distinct from '{"status": "new"}'::jsonb then
      v := v || '别人同hash ';
    end if;
    update private.auto_recent set at = now() - interval '31 seconds' where user_id = ud and hash = h1;
    if svc.svc_auto_claim(ud, td, h1, 30) is distinct from '{"status": "new"}'::jsonb then
      v := v || '30秒后 ';
    end if;
    select count(*) into n from private.auto_recent r where r.user_id = ua;
    j := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 71101, 'other', d, '假店B11', 100000);
    j2 := svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 71101, 'other', d, '假店B11', 100000);
    select count(*) into n2 from private.auto_recent r where r.user_id = ua;
    select count(*) into n3 from public.transactions t where t.user_id = ua and t.amount_minor = 71101;
    if j->>'status' is distinct from 'recorded' or j2->>'status' is distinct from 'recorded' or n2 <> n or n3 <> 2 then
      v := v || format('null hash=%s,%s 登记%s→%s 账=%s ', j->>'status', j2->>'status', n, n2, n3);
    end if;
    begin
      perform svc.svc_auto_claim(ua, ta, md5('auto-b11-w') || md5('auto-b11-w2'), 60);
      v := v || 'claim window60没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, 'window') = 0 then
      v := v || 'claim window60错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_record(ua, ta, 'tng', md5('auto-b11-w') || md5('auto-b11-w2'), 60, 'auto', 'expense', 71102, 'other', d, '假店B11', 100000);
      v := v || 'record window60没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, 'window') = 0 then
      v := v || 'record window60错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_record(ua, ta, 'TNG', null, null, 'auto', 'expense', 71102, 'other', d, '假店B11', 100000);
      v := v || '来源大写没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, 'src') = 0 then
      v := v || '来源大写错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_record(ua, ta, 'tng', null, null, 'maybe', 'expense', 71102, 'other', d, '假店B11', 100000);
      v := v || 'mode没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, 'mode') = 0 then
      v := v || 'mode错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_record(ua, ta, 'tng', null, null, 'auto', 'expense', 71102, 'other', d, '假店B11', null);
      v := v || 'auto没big没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, 'big_minor') = 0 then
      v := v || 'auto没big错误不对:' || sqlerrm || ' ';
    end if;
    end;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B11 登记／不查重不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B11:' || sqlerrm));
  end;

  -- B12. begin 之后 Telegram 连接被解除 → record（auto、ask）与 claim 都刚好回 {"status":"gone","why":"no_tg"}；
  --      telegram_id 对、但属于别人（ua 的 ta）→ 也是 gone、no_tg；这个人没有新账、没有问句、没有登记、没有 key 以外的 event
  total := total + 1;
  begin
    v := '';
    v2 := svc.svc_auto_key_set(uf, hf, false, 'create');
    insert into private.telegram_links (telegram_id, user_id, kind) values (tf, uf, 'email');
    j := svc.svc_auto_begin(hf, false, 'tng');
    if v2 is distinct from 'created' or (j->>'tg')::bigint is distinct from tf then
      v := v || 'begin=' || coalesce(j::text, 'null') || ' ';
    end if;
    delete from private.telegram_links where telegram_id = tf;
    h1 := md5('auto-b12') || md5('auto-b12b');
    if svc.svc_auto_record(uf, tf, 'tng', h1, 172800, 'auto', 'expense', 71201, 'other', d, '假店B12', 100000) is distinct from '{"status": "gone", "why": "no_tg"}'::jsonb
       or svc.svc_auto_record(uf, tf, 'tng', null, null, 'ask', 'income', 71202, 'other_income', d, '假人B12', 100000) is distinct from '{"status": "gone", "why": "no_tg"}'::jsonb
       or svc.svc_auto_claim(uf, tf, h1, 172800) is distinct from '{"status": "gone", "why": "no_tg"}'::jsonb then
      v := v || '解除后不是gone ';
    end if;
    if svc.svc_auto_record(uf, ta, 'tng', h1, 172800, 'auto', 'expense', 71203, 'other', d, '假店B12', 100000) is distinct from '{"status": "gone", "why": "no_tg"}'::jsonb
       or svc.svc_auto_claim(uf, ta, h1, 172800) is distinct from '{"status": "gone", "why": "no_tg"}'::jsonb then
      v := v || '别人的tg不是gone ';
    end if;
    if exists (select 1 from public.transactions t where t.user_id = uf)
       or exists (select 1 from public.transactions t where t.amount_minor in (71201, 71202, 71203))
       or exists (select 1 from private.bot_pending bp where bp.user_id = uf)
       or exists (select 1 from private.auto_asks a where a.user_id = uf)
       or exists (select 1 from private.auto_recent r where r.user_id = uf)
       or exists (select 1 from private.auto_events e where e.user_id = uf and e.kind <> 'key') then
      v := v || '有写东西 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B12 连接被解除不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B12:' || sqlerrm));
  end;

  -- B13. 钥匙暂停或作废之后（连接都还在）→ record（auto、ask）与 claim 都刚好回 gone 而且原因对，什么都不写：
  --      用户自己暂停（'user'）→ why 'paused'、bot 被封锁（'tg_blocked'）→ why 'paused'、作废钥匙 → why 'no_key'；
  --      中间解除暂停时 record 能记（对照：证明 gone 是钥匙造成的，不是连接）。
  --      最后检查：ue 只有那一笔对照账，没有问句、auto_asks、登记，recorded 以外没有新的 asked／dup event
  total := total + 1;
  begin
    v := '';
    insert into private.telegram_links (telegram_id, user_id, kind) values (te, ue, 'email') on conflict do nothing;
    if not exists (select 1 from private.auto_keys k where k.user_id = ue) then
      v2 := svc.svc_auto_key_set(ue, he, false, 'create');
    end if;
    select count(*) into n from private.auto_events e where e.user_id = ue and e.kind in ('recorded', 'asked', 'dup');
    h1 := md5('auto-b13') || md5('auto-b13b');
    update private.auto_keys set paused = 'user' where user_id = ue;
    if svc.svc_auto_record(ue, te, 'tng', h1, 172800, 'auto', 'expense', 71301, 'other', d, '假店B13', 100000) is distinct from '{"status": "gone", "why": "paused"}'::jsonb
       or svc.svc_auto_record(ue, te, 'tng', null, null, 'ask', 'income', 71302, 'other_income', d, '假人B13', 100000) is distinct from '{"status": "gone", "why": "paused"}'::jsonb
       or svc.svc_auto_claim(ue, te, h1, 172800) is distinct from '{"status": "gone", "why": "paused"}'::jsonb then
      v := v || '自己暂停 ';
    end if;
    update private.auto_keys set paused = 'tg_blocked' where user_id = ue;
    if svc.svc_auto_record(ue, te, 'tng', h1, 172800, 'auto', 'expense', 71301, 'other', d, '假店B13', 100000) is distinct from '{"status": "gone", "why": "paused"}'::jsonb
       or svc.svc_auto_record(ue, te, 'tng', null, null, 'ask', 'income', 71302, 'other_income', d, '假人B13', 100000) is distinct from '{"status": "gone", "why": "paused"}'::jsonb
       or svc.svc_auto_claim(ue, te, h1, 172800) is distinct from '{"status": "gone", "why": "paused"}'::jsonb then
      v := v || 'bot被封锁 ';
    end if;
    update private.auto_keys set paused = null where user_id = ue;
    j := svc.svc_auto_record(ue, te, 'tng', null, null, 'auto', 'expense', 71303, 'other', d, '假店B13对照', 100000);
    if j->>'status' is distinct from 'recorded' then
      v := v || '对照=' || coalesce(j::text, 'null') || ' ';
    end if;
    b := svc.svc_auto_key_revoke(ue);
    if not b
       or svc.svc_auto_record(ue, te, 'tng', h1, 172800, 'auto', 'expense', 71301, 'other', d, '假店B13', 100000) is distinct from '{"status": "gone", "why": "no_key"}'::jsonb
       or svc.svc_auto_record(ue, te, 'tng', null, null, 'ask', 'income', 71302, 'other_income', d, '假人B13', 100000) is distinct from '{"status": "gone", "why": "no_key"}'::jsonb
       or svc.svc_auto_claim(ue, te, h1, 172800) is distinct from '{"status": "gone", "why": "no_key"}'::jsonb then
      v := v || '作废 ';
    end if;
    select count(*) into n2 from private.auto_events e where e.user_id = ue and e.kind in ('recorded', 'asked', 'dup');
    select count(*) into n3 from public.transactions t where t.user_id = ue;
    if n3 <> 1 or n2 <> n + 1
       or exists (select 1 from public.transactions t where t.user_id = ue and t.amount_minor in (71301, 71302))
       or exists (select 1 from private.bot_pending bp where bp.user_id = ue)
       or exists (select 1 from private.auto_asks a where a.user_id = ue)
       or exists (select 1 from private.auto_recent r where r.user_id = ue) then
      v := v || format('有写东西:账=%s event=%s→%s ', n3, n, n2);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('B13 暂停／作废后不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('B13:' || sqlerrm));
  end;

  -- ======================= 结尾（之后的检查加在这一段前面） =======================
  raise exception 'VERIFY auto: % / % PASS。失败: %。G 闸门（没打开的要 0 列）：样本 % 列、没打开留原文却有的 % 列、打开的账号 %',
    pass, total, case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end, g_samples, g_bad, coalesce(g_keep, '没有');
end
$$;
