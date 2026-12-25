-- 记账 App · 14 付款通知（private.auto_app_asks、auto_notify_prefs 与 9 个 svc 函数）的检查
--   AP0 结构与权限；AP1 选哪里通知＋订阅；AP2 存「为什么问」和讯息编号；AP3 不该存的不存；AP4 还开着的清单；
--   AP5 App 按要记（只有一笔、跟 Telegram 按的一样）；AP6 App 按不用、之后「还是要记」；AP7 Telegram 先按、App 后按；
--   AP8 过了 24 小时、没连或解除了 Telegram 照样按得到；满 14 天、别人的、没有的；AP9 记好又删掉、再按不会变回来；
--   AP10 参数不合格；AP11 Telegram 那边按了不用、过了 24 小时也不会再问；AP12 要撤销吗；
--   AP13 没连 Telegram 的两个函数跟旧的一样；AP14 开这台手机的通知不动卡包提醒；AP15 删号跟着删（放最后）
-- 用法：先跑过 14-auto-push.sql，再 supabase db query --remote -f supabase/sql/verify-auto-push.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY auto-push: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、问句、账会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，或红字开头不是 VERIFY auto-push，就把整段讯息贴给 Claude。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 「预期会报错」只认参数不合格（raise_exception 而且讯息有「参数」等固定字）；其他错误掉到外层记成失败。
-- 测试用户 …-0000000014a1 起的假号段；Telegram 编号 50000014xx；邮箱 @test.invalid；订阅网址 QFAKE14…；名字一律假的。
-- 同一个交易里 now() 不会变：要「过了 24 小时」一律自己改时间。

do $$
declare
  a   uuid := '00000000-0000-4000-8000-0000000014a1';  -- A：连了 Telegram、有钥匙（主要的人）
  b   uuid := '00000000-0000-4000-8000-0000000014a2';  -- B：别人，也连了、也有钥匙
  c   uuid := '00000000-0000-4000-8000-0000000014a3';  -- C：等一下解除 Telegram
  d   uuid := '00000000-0000-4000-8000-0000000014a4';  -- D：从来没连过 Telegram、有钥匙
  e   uuid := '00000000-0000-4000-8000-0000000014a5';  -- E：跟 D 做一样的事、但连了 Telegram（比对新旧函数）
  tga bigint := 5000001401;
  tgb bigint := 5000001402;
  tgc bigint := 5000001403;
  tge bigint := 5000001405;
  shot uuid := '00000000-0000-4000-8000-0000000014f1'; -- 截图来的问句（只有 bot_pending、没有 auto_asks）
  olds uuid := '00000000-0000-4000-8000-0000000014f2'; -- 像的那一笔
  bold uuid := '00000000-0000-4000-8000-0000000014f3'; -- B 的一笔账（A 的问句不能带出它）
  hand uuid := '00000000-0000-4000-8000-0000000014f4'; -- 手动记的（不能问要不要撤销）
  none uuid := '00000000-0000-4000-8000-0000000014ff'; -- 没有这个编号
  ep  text := 'https://web.push.apple.com/QFAKE14';
  pk  text := repeat('A', 87);
  au  text := repeat('a', 22);
  tbls text[] := array['private.auto_app_asks', 'private.auto_notify_prefs'];
  sigs text[] := array['svc.svc_auto_push(uuid)', 'svc.svc_auto_push_set(uuid,text)', 'svc.svc_auto_push_subscribe(uuid,text,text,text)',
                       'svc.svc_auto_ask_save(uuid,uuid,text,text,uuid,bigint)', 'svc.svc_auto_asks(uuid)',
                       'svc.svc_auto_ask_answer(uuid,uuid,text,boolean,boolean)', 'svc.svc_auto_claim_app(uuid,text,integer)',
                       'svc.svc_auto_record_app(uuid,text,text,integer,text,text,bigint,text,date,text,bigint)', 'svc.svc_auto_cats(uuid)'];
  insd text[] := array['private.auto_app_sync(uuid)', 'private.auto_app_state(uuid,uuid)'];
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  v  text;
  s  text;
  n  int;
  n2 int;
  j  jsonb;
  j2 jsonb;
  j3 jsonb;
  k  uuid;
  k2 uuid;
  k3 uuid;
  x  record;
  t0 timestamptz;
begin
  insert into auth.users (instance_id, id, aud, role, email)
  select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.m
    from (values (a, 'a14@test.invalid'), (b, 'b14@test.invalid'), (c, 'c14@test.invalid'), (d, 'd14@test.invalid'), (e, 'e14@test.invalid')) u(id, m);
  insert into private.telegram_links (telegram_id, user_id, kind, linked_at)
  values (tga, a, 'email', now() - interval '30 days'), (tgb, b, 'email', now() - interval '30 days'),
         (tgc, c, 'email', now() - interval '30 days'), (tge, e, 'email', now() - interval '30 days');
  insert into private.auto_keys (user_id, key_hash)
  values (a, repeat('a', 62) || '14'), (b, repeat('b', 62) || '14'), (c, repeat('c', 62) || '14'), (d, repeat('d', 62) || '14'), (e, repeat('e', 62) || '14');
  insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via)
  values (a, olds, 'expense', 1640, 'food', '2026-12-24', '假的旧账', now(), now(), 'manual', null),
         (a, hand, 'expense', 1640, 'food', '2026-12-20', '手动的账', now(), now(), 'manual', null),
         (b, bold, 'expense', 1640, 'food', '2026-12-24', '别人的旧账', now(), now(), 'bot', 'tng');

  -- AP0. 结构与权限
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
      if not exists (select 1 from pg_constraint z where z.conrelid = s::regclass and z.contype = 'f'
                        and z.confrelid = 'auth.users'::regclass and z.confdeltype = 'c') then v := v || s || ' 删号不会跟着删 '; end if;
    end loop;
    if (select count(*) from pg_proc p where p.oid in (select to_regprocedure(f.sig)::oid from unnest(sigs || insd) f(sig))
           and p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}'))) <> 11 then v := v || '函数设定 '; end if;
    if (select count(*) from pg_proc p where p.oid in (select to_regprocedure(f.sig)::oid from unnest(sigs) f(sig))
           and p.provolatile = 'v' and 'lock_timeout=3s' = any(coalesce(p.proconfig, '{}'))) <> 7 then v := v || '会写的没有3秒锁 '; end if;
    if exists (select 1 from unnest(sigs || insd) f(sig), unnest(array['anon', 'authenticated']) r(rl)
                where has_function_privilege(r.rl, f.sig, 'execute')) then v := v || '开放给一般用户 '; end if;
    if exists (select 1 from unnest(sigs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then
      v := v || 'service_role不能用 ';
    end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP0 结构／权限:' || v); end if;
  exception when others then fails := array_append(fails, 'AP0:' || sqlerrm);
  end;

  -- AP1. 选哪里通知：没选过——没连＝app、只连 Telegram＝telegram、连了又开了 App 通知＝both；选过的照选的。订阅只有自己的、先开的在前
  total := total + 1;
  begin
    v := '';
    if svc.svc_auto_push(d) is distinct from '{"channel":"app","subs":[]}'::jsonb then v := v || format('没连 %s ', svc.svc_auto_push(d)); end if;
    if svc.svc_auto_push(a) is distinct from '{"channel":"telegram","subs":[]}'::jsonb then v := v || format('只连 %s ', svc.svc_auto_push(a)); end if;
    insert into private.push_subs (user_id, endpoint, p256dh, auth, created_at)
    values (a, ep || 'a2', repeat('B', 87), repeat('b', 22), now() - interval '1 minute'), (a, ep || 'a1', pk, au, now() - interval '2 minutes'),
           (b, ep || 'b1', pk, au, now());
    j := svc.svc_auto_push(a);
    if j->>'channel' is distinct from 'both' or jsonb_array_length(j->'subs') <> 2 or j->'subs'->0->>'endpoint' is distinct from ep || 'a1'
       or j->'subs'->0->>'p256dh' is distinct from pk or j->'subs'->0->>'auth' is distinct from au or j->'subs'->1->>'endpoint' is distinct from ep || 'a2'
       or (select array_agg(z order by z) from jsonb_object_keys(j->'subs'->0) z) is distinct from array['auth', 'endpoint', 'id', 'p256dh'] then
      v := v || format('两台 %s 台、%s ', jsonb_array_length(j->'subs'), j->>'channel');
    end if;
    foreach s in array array['app', 'telegram', 'both'] loop
      perform svc.svc_auto_push_set(a, s);
      if svc.svc_auto_push(a)->>'channel' is distinct from s then v := v || '选了 ' || s || ' 没用 '; end if;
    end loop;
    if svc.svc_auto_push(b)->>'channel' is distinct from 'both' then v := v || '别人的跟着变 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP1 选哪里:' || v); end if;
  exception when others then fails := array_append(fails, 'AP1:' || sqlerrm);
  end;

  -- AP2. 存：先存原因和像哪一笔（还没有讯息编号）→ open；再存讯息编号 → 都在；再存一次 null 不会洗掉编号；草稿跟问句一样
  total := total + 1;
  begin
    v := '';
    k := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 1640, 'auto_tng', '2026-12-24', '假店一', 100000)->'pending'->>'id')::uuid;
    j := svc.svc_auto_ask_save(a, k, 'add', 'pending_dup', olds, null);
    if j is distinct from '{"state":"open","tx":null}'::jsonb then v := v || format('第一次回 %s ', j); end if;
    perform svc.svc_auto_ask_save(a, k, 'add', 'self', null, null); -- 看起来是转给他自己
    if svc.svc_auto_asks(a)->0->>'reason' is distinct from 'self' then v := v || '转给自己 '; end if;
    perform svc.svc_auto_ask_save(a, k, 'add', 'pending_dup', olds, 77);
    perform svc.svc_auto_ask_save(a, k, 'add', 'pending_dup', olds, null);
    select count(*) into n from private.auto_app_asks m
     where m.user_id = a and m.id = k and m.ask = 'add' and m.bot and not m.said_no and m.via = 'tng' and m.reason = 'pending_dup' and m.similar_tx_id = olds
       and m.message_id = 77 and m.kind = 'expense' and m.amount_minor = 1640 and m.category_id = 'auto_tng' and m.occurred_on = '2026-12-24' and m.note = '假店一';
    select count(*) into n2 from private.auto_app_asks m where m.id = k;
    if n <> 1 or n2 <> 1 then v := v || format('存成 %s 列、对的 %s 列 ', n2, n); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP2 存问句资料:' || v); end if;
  exception when others then fails := array_append(fails, 'AP2:' || sqlerrm);
  end;

  -- AP3. 截图来的问句（没有 auto_asks）、别人的问句 → gone、没有存、App 也不能按
  total := total + 1;
  begin
    insert into private.bot_pending (id, user_id, telegram_id, reason, kind, amount_minor, category_id, occurred_on, note)
    values (shot, a, tga, 'big', 'expense', 990, 'food', '2026-12-24', '假截图');
    j := svc.svc_auto_ask_save(a, shot, 'add', 'big', null, 5);
    j2 := svc.svc_auto_ask_save(b, k, 'add', 'big', null, 5);
    j3 := svc.svc_auto_ask_answer(a, shot, 'add', true, true);
    select count(*) into n from private.auto_app_asks m where m.id = shot or (m.user_id = b and m.id = k);
    select count(*) into n2 from public.transactions t where t.id = shot;
    if j->>'state' = 'gone' and j2->>'state' = 'gone' and j3->>'state' = 'gone' and n = 0 and n2 = 0
       and (select m.message_id from private.auto_app_asks m where m.id = k) = 77 then pass := pass + 1;
    else fails := array_append(fails, format('AP3 不该存的（截图 %s、别人 %s、App 按截图 %s、存了 %s 列、记了 %s 笔）', j->>'state', j2->>'state', j3->>'state', n, n2)); end if;
  exception when others then fails := array_append(fails, 'AP3:' || sqlerrm);
  end;

  -- AP4. 还开着的清单：新到旧；没有截图来的、别人的；没存过的（存失败、旧版问的）从问句补进来；像的那笔带上、不带别人的；按过的不在
  total := total + 1;
  begin
    v := '';
    update private.bot_pending set created_at = now() - interval '3 hours' where id = k;
    update private.auto_app_asks set created_at = now() - interval '3 hours' where id = k;
    k2 := (svc.svc_auto_record(a, tga, 'applepay', null, 30, 'auto', 'expense', 250000, 'auto_applepay', '2026-12-23', '假店二', 100000)->'pending'->>'id')::uuid;
    update private.bot_pending set created_at = now() - interval '1 hour', similar_tx_id = bold where id = k2;
    perform svc.svc_auto_record(b, tgb, 'tng', null, 30, 'ask', 'expense', 700, 'auto_tng', '2026-12-24', '别人的假店', 100000);
    j := svc.svc_auto_asks(a);
    if exists (select 1 from private.auto_app_asks m where m.user_id = b) then v := v || '动到别人的 '; end if;
    if jsonb_array_length(j) <> 2 then v := v || format('有 %s 个 ', jsonb_array_length(j));
    else
      if j->0->>'id' is distinct from k2::text or j->0->>'ask' is distinct from 'add' or j->0->>'src' is distinct from 'applepay' or j->0->>'reason' is distinct from 'big'
         or j->0->>'kind' is distinct from 'expense' or (j->0->>'amount_minor')::bigint is distinct from 250000 or j->0->>'category_id' is distinct from 'auto_applepay'
         or j->0->>'occurred_on' is distinct from '2026-12-23' or j->0->>'note' is distinct from '假店二' or (j->0->'similar') is distinct from 'null'::jsonb
         or (j->0->>'created_at')::timestamptz is distinct from now() - interval '1 hour' then v := v || format('第一个不对 %s ', j->0); end if;
      if j->1->>'id' is distinct from k::text or j->1->>'reason' is distinct from 'pending_dup' or j->1->'similar'->>'id' is distinct from olds::text
         or j->1->'similar'->>'note' is distinct from '假的旧账' then v := v || format('第二个不对 %s ', j->1); end if;
      if (select array_agg(z order by z) from jsonb_object_keys(j->0) z) is distinct from
         array['amount_minor', 'ask', 'category_id', 'created_at', 'id', 'kind', 'note', 'occurred_on', 'reason', 'similar', 'src'] then v := v || '栏位 '; end if;
    end if;
    if svc.svc_auto_asks(c) is distinct from '[]'::jsonb then v := v || '没有的人不是空的 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP4 清单:' || v); end if;
  exception when others then fails := array_append(fails, 'AP4:' || sqlerrm);
  end;

  -- AP5. App 按要记：yes、一笔（编号＝问句编号、bot、来源补上）、带 Telegram 编号和讯息编号；再按 → 一样、还是一笔；
  --      之后 Telegram 再按要记 → recorded、还是一笔；再按不用 → false、账还在；App 再按不用 → yes、账还在；清单里不见了
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_ask_answer(a, k, 'add', true, false);
    j2 := svc.svc_auto_ask_answer(a, k, 'add', true, true);
    if j->>'state' is distinct from 'yes' or j->'tx'->>'id' is distinct from k::text
       or (j->>'telegram_id')::bigint is distinct from tga or (j->>'message_id')::bigint is distinct from 77 then v := v || format('第一次 %s ', j); end if;
    if j2 is distinct from j then v := v || format('第二次 %s ', j2); end if;
    if svc.svc_bot_confirm(tga, k)->>'status' is distinct from 'recorded' then v := v || 'Telegram 再按要记不对 '; end if;
    if svc.svc_bot_discard(tga, k) then v := v || 'Telegram 再按不用竟然有东西丢 '; end if;
    if svc.svc_auto_ask_answer(a, k, 'add', false, false)->>'state' is distinct from 'yes' then v := v || 'App 再按不用 '; end if;
    select count(*) into n from public.transactions t
     where t.user_id = a and t.id = k and t.source = 'bot' and t.via = 'tng' and t.amount_minor = 1640 and t.note = '假店一'
       and t.category_id = 'auto_tng' and t.occurred_on = '2026-12-24' and not t.deleted;
    select count(*) into n2 from public.transactions t where t.user_id = a and t.note = '假店一';
    if n <> 1 or n2 <> 1 then v := v || format('账 %s 笔、对的 %s 笔 ', n2, n); end if;
    if svc.svc_auto_ask_save(a, k, 'add', 'pending_dup', olds, 78)->>'state' is distinct from 'yes' then v := v || '按完再存编号没说已经按了 '; end if;
    if jsonb_array_length(svc.svc_auto_asks(a)) <> 1 then v := v || '清单还有它 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP5 App 要记:' || v); end if;
  exception when others then fails := array_append(fails, 'AP5:' || sqlerrm);
  end;

  -- AP6. App 按不用：no、没有账、问句真的丢了；之后 Telegram 按要记 → gone；App 晚按的要记 → 还是 no、没有账；
  --      按「还是要记」→ yes、一笔、来源对；再按一次还是一笔
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_ask_answer(a, k2, 'add', false, false);
    if j->>'state' is distinct from 'no' or (j->'tx') is distinct from 'null'::jsonb
       or (j->>'telegram_id')::bigint is distinct from tga or (j->'message_id') is distinct from 'null'::jsonb then v := v || format('第一次 %s ', j); end if;
    if exists (select 1 from private.bot_pending p where p.id = k2) then v := v || '问句还在 '; end if;
    if svc.svc_bot_confirm(tga, k2)->>'status' is distinct from 'gone' then v := v || 'Telegram 之后还记得进去 '; end if;
    j := svc.svc_auto_ask_answer(a, k2, 'add', true, false);
    if j->>'state' is distinct from 'no' then v := v || '晚按的要记 '; end if;
    if svc.svc_auto_ask_save(a, k2, 'add', 'big', null, 9)->>'state' is distinct from 'no' then v := v || '按完再存编号没说不用 '; end if;
    if svc.svc_auto_asks(a) is distinct from '[]'::jsonb then v := v || '清单还有它 '; end if;
    select count(*) into n from public.transactions t where t.id = k2;
    if n <> 0 then v := v || format('多了 %s 笔 ', n); end if;
    if svc.svc_auto_ask_answer(a, k2, 'add', false, true)->>'state' is distinct from 'no' then v := v || '不用加还是要记 '; end if;
    j := svc.svc_auto_ask_answer(a, k2, 'add', true, true);
    j2 := svc.svc_auto_ask_answer(a, k2, 'add', true, true);
    if j->>'state' is distinct from 'yes' or (j->>'message_id')::bigint is distinct from 9 or j2 is distinct from j then v := v || format('还是要记 %s ', j); end if;
    select count(*) into n from public.transactions t
     where t.user_id = a and t.id = k2 and t.source = 'bot' and t.via = 'applepay' and t.amount_minor = 250000 and t.note = '假店二'
       and t.category_id = 'auto_applepay' and t.occurred_on = '2026-12-23' and t.kind = 'expense' and not t.deleted;
    if n <> 1 or (select count(*) from public.transactions t where t.user_id = a and t.note = '假店二') <> 1 then v := v || '补记的账不对 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP6 App 不用:' || v); end if;
  exception when others then fails := array_append(fails, 'AP6:' || sqlerrm);
  end;

  -- AP7. Telegram 先按：要记 → App 按不用：yes、账没被删；不用 → App 按要记：no、没有账
  total := total + 1;
  begin
    v := '';
    k := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 333, 'auto_tng', '2026-12-24', '假店三', 100000)->'pending'->>'id')::uuid;
    k2 := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 444, 'auto_tng', '2026-12-24', '假店四', 100000)->'pending'->>'id')::uuid;
    perform svc.svc_auto_ask_save(a, k, 'add', 'big', null, null);
    perform svc.svc_auto_ask_save(a, k2, 'add', 'big', null, null);
    perform svc.svc_bot_confirm(tga, k);
    perform svc.svc_bot_discard(tga, k2);
    if svc.svc_auto_asks(a) is distinct from '[]'::jsonb then v := v || '按过的还在清单 '; end if;
    j := svc.svc_auto_ask_answer(a, k, 'add', false, false);
    j2 := svc.svc_auto_ask_answer(a, k2, 'add', true, false);
    if j->>'state' is distinct from 'yes' or j->'tx'->>'deleted' is distinct from 'false' then v := v || format('先要记 %s ', j); end if;
    if j2->>'state' is distinct from 'no' then v := v || format('先不用 %s ', j2); end if;
    select count(*) filter (where t.id = k and not t.deleted), count(*) filter (where t.id = k2) into n, n2 from public.transactions t where t.user_id = a;
    if n <> 1 or n2 <> 0 then v := v || format('账 %s、%s 笔 ', n, n2); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP7 Telegram 先按:' || v); end if;
  exception when others then fails := array_append(fails, 'AP7:' || sqlerrm);
  end;

  -- AP8. 过了 24 小时：问句还在（还没被 bot 清掉）、已经被清掉，两种 App 都还开着、按要记都是一笔；
  --      C 解除 Telegram 以后还开着、按得到、来源对；差一点满 14 天的还在，满了的 → gone、清单没有；别人的、没有这个编号 → gone
  total := total + 1;
  begin
    v := '';
    for n in 1..2 loop
      k := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 500 + n, 'auto_tng', '2026-12-24', '假店五', 100000)->'pending'->>'id')::uuid;
      perform svc.svc_auto_ask_save(a, k, 'add', 'income', null, 60 + n);
      update private.bot_pending set created_at = now() - interval '24 hours 1 second' where id = k;
      update private.auto_app_asks set created_at = now() - interval '24 hours 1 second' where id = k;
      if n = 2 then delete from private.bot_pending where id = k; end if;
      j := svc.svc_auto_asks(a);
      if j->0->>'id' is distinct from k::text or j->0->>'reason' is distinct from 'income' then v := v || format('第 %s 种没开着 ', n); end if;
      if svc.svc_bot_confirm(tga, k)->>'status' is distinct from 'gone' then v := v || 'Telegram 过期还按得到 '; end if;
      j := svc.svc_auto_ask_answer(a, k, 'add', true, false);
      if j->>'state' is distinct from 'yes' or (j->>'message_id')::bigint is distinct from 60 + n then v := v || format('第 %s 种按要记 %s ', n, j); end if;
      if svc.svc_auto_ask_answer(a, k, 'add', true, false)->>'state' is distinct from 'yes' then v := v || '再按一次 '; end if;
      if exists (select 1 from private.bot_pending p where p.id = k) then v := v || '旧问句没清 '; end if;
      select count(*) into n2 from public.transactions t where t.user_id = a and t.note = '假店五' and t.amount_minor = 500 + n and t.via = 'tng' and t.id = k;
      if n2 <> 1 or (select count(*) from public.transactions t where t.user_id = a and t.note = '假店五') <> n then v := v || format('第 %s 种记了 %s 笔 ', n, n2); end if;
    end loop;
    k := (svc.svc_auto_record(c, tgc, 'tng', null, 30, 'ask', 'expense', 555, 'auto_tng', '2026-12-24', '假店六', 100000)->'pending'->>'id')::uuid;
    k2 := (svc.svc_auto_record(c, tgc, 'tng', null, 30, 'ask', 'expense', 556, 'auto_tng', '2026-12-24', '假店六', 100000)->'pending'->>'id')::uuid;
    if (select array_agg(z->>'reason') from jsonb_array_elements(svc.svc_auto_asks(c)) z) is distinct from array['other', 'other'] then v := v || '补进来的原因 '; end if;
    perform svc.svc_tg_unlink(c);
    if jsonb_array_length(svc.svc_auto_asks(c)) <> 2 then v := v || '解除以后不见了 '; end if;
    j := svc.svc_auto_ask_answer(c, k, 'add', true, false);
    if j->>'state' is distinct from 'yes' or (j->'telegram_id') is distinct from 'null'::jsonb
       or not exists (select 1 from public.transactions t where t.user_id = c and t.id = k and t.via = 'tng' and t.source = 'bot') then v := v || format('解除以后按要记 %s ', j); end if;
    -- 解除以后又连（比问的时间晚）：没按过的不能当成「Telegram 按了不用」
    insert into private.telegram_links (telegram_id, user_id, kind, linked_at) values (tgc, c, 'email', now() + interval '1 second');
    if jsonb_array_length(svc.svc_auto_asks(c)) <> 1 then v := v || '重连以后不见了 '; end if;
    -- 那则讯息在旧的 Telegram 里：编号不能拿去改新的那个
    update private.auto_app_asks set message_id = 5 where id = k;
    j := svc.svc_auto_ask_answer(c, k, 'add', true, false);
    if j->>'state' is distinct from 'yes' or (j->>'telegram_id')::bigint is distinct from tgc or (j->'message_id') is distinct from 'null'::jsonb then v := v || format('重连以后的编号 %s ', j); end if;
    update private.auto_app_asks set created_at = now() - interval '13 days 23 hours' where id = k2;
    if jsonb_array_length(svc.svc_auto_asks(c)) <> 1 then v := v || '不到 14 天就不见了 '; end if;
    update private.auto_app_asks set created_at = now() - interval '14 days 1 second' where id = k2;
    insert into private.auto_app_asks (user_id, id, ask, bot, via, reason, kind, amount_minor, category_id, occurred_on, note, created_at)
    values (b, none, 'add', false, 'tng', 'big', 'expense', 1, 'food', '2026-12-01', '', now() - interval '20 days');
    j := svc.svc_auto_ask_answer(c, k2, 'add', true, true);
    if j->>'state' is distinct from 'gone' or svc.svc_auto_asks(c) is distinct from '[]'::jsonb
       or exists (select 1 from private.auto_app_asks m where m.id = k2) then v := v || '满 14 天还在 '; end if;
    if not exists (select 1 from private.auto_app_asks m where m.user_id = b and m.id = none) then v := v || '清到别人的 '; end if;
    k3 := (svc.svc_auto_asks(b)->0->>'id')::uuid;
    if k3 is null or svc.svc_auto_ask_answer(a, k3, 'add', true, true)->>'state' is distinct from 'gone' or svc.svc_auto_ask_answer(a, k3, 'add', false, false)->>'state' is distinct from 'gone' then v := v || '别人的 '; end if;
    if not exists (select 1 from private.bot_pending p where p.id = k3) then v := v || '别人的问句被丢掉 '; end if;
    if svc.svc_auto_ask_answer(a, none, 'add', true, true)->>'state' is distinct from 'gone' then v := v || '没有的 '; end if;
    select count(*) into n from public.transactions t where t.id in (k2, k3, none);
    if n <> 0 then v := v || format('多了 %s 笔 ', n); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP8 太久、解除:' || v); end if;
  exception when others then fails := array_append(fails, 'AP8:' || sqlerrm);
  end;

  -- AP9. 记好以后删掉（App 或 Telegram 撤销）→ 再按要记、还是要记：yes、tx.deleted true、没有变回来
  total := total + 1;
  begin
    k := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 666, 'auto_tng', '2026-12-24', '假店七', 100000)->'pending'->>'id')::uuid;
    perform svc.svc_auto_ask_answer(a, k, 'add', true, false);
    perform svc.svc_bot_undo(tga, k);
    j := svc.svc_auto_ask_answer(a, k, 'add', true, true);
    select count(*) into n from public.transactions t where t.id = k and t.deleted;
    if j->>'state' = 'yes' and j->'tx'->>'deleted' = 'true' and n = 1 then pass := pass + 1;
    else fails := array_append(fails, format('AP9 删掉的又变回来（%s、删掉的 %s 笔）', j, n)); end if;
  exception when others then fails := array_append(fails, 'AP9:' || sqlerrm);
  end;

  -- AP10. 参数不合格 → 报错「参数不合格」、什么都没存、没改
  total := total + 1;
  begin
    v := '';
    k := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 888, 'auto_tng', '2026-12-24', '假店八', 100000)->'pending'->>'id')::uuid;
    for x in select * from (values
      ('push null', 'select svc.svc_auto_push(null)'),
      ('set 人', 'select svc.svc_auto_push_set(null, ''app'')'),
      ('set 值', format('select svc.svc_auto_push_set(%L, ''sms'')', a)),
      ('set null', format('select svc.svc_auto_push_set(%L, null)', a)),
      ('subscribe 人', format('select svc.svc_auto_push_subscribe(null, %L, %L, %L)', ep || 'x', pk, au)),
      ('subscribe 网址', format('select svc.svc_auto_push_subscribe(%L, ''http://x'', %L, %L)', a, pk, au)),
      ('asks null', 'select svc.svc_auto_asks(null)'), ('cats null', 'select svc.svc_auto_cats(null)'),
      ('answer yes null', format('select svc.svc_auto_ask_answer(%L, %L, ''add'', null, false)', a, k)),
      ('answer 问法 null', format('select svc.svc_auto_ask_answer(%L, %L, null, true, false)', a, k)),
      ('answer 问法', format('select svc.svc_auto_ask_answer(%L, %L, ''x'', true, false)', a, k)),
      ('answer again null', format('select svc.svc_auto_ask_answer(%L, %L, ''add'', true, null)', a, k)),
      ('answer 编号 null', format('select svc.svc_auto_ask_answer(%L, null, ''add'', true, false)', a)),
      ('save 原因 null', format('select svc.svc_auto_ask_save(%L, %L, ''add'', null, null, null)', a, k)),
      ('save 原因 abc', format('select svc.svc_auto_ask_save(%L, %L, ''add'', ''abc'', null, null)', a, k)),
      ('save 问法', format('select svc.svc_auto_ask_save(%L, %L, ''del'', ''big'', null, null)', a, k)),
      ('save 问法 null', format('select svc.svc_auto_ask_save(%L, %L, null, ''big'', null, null)', a, k)),
      ('save 讯息编号 0', format('select svc.svc_auto_ask_save(%L, %L, ''add'', ''big'', null, 0)', a, k))) q(nm, q) loop
      begin
        execute x.q;
        v := v || x.nm || ' 没挡 ';
      exception when raise_exception then
        if sqlerrm not like '%参数%' then v := v || x.nm || '：' || sqlerrm || ' '; end if;
      end;
    end loop;
    if exists (select 1 from private.auto_app_asks m where m.id = k) or not exists (select 1 from private.bot_pending p where p.id = k)
       or svc.svc_auto_push(a)->>'channel' is distinct from 'both' then v := v || '改到东西了 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP10 参数:' || v); end if;
  exception when others then fails := array_append(fails, 'AP10:' || sqlerrm);
  end;

  -- AP11. Telegram 那边按了不用：App 在 24 小时内看过一次，之后（问句早就清掉）也不会再问；还是要记照样可以。
  --       快满 24 小时（23 小时 56 分）才不见的不当成「不用」：那可能是 bot 自己清掉的
  total := total + 1;
  begin
    v := '';
    perform svc.svc_auto_ask_save(a, k, 'add', 'big', null, 88);
    k2 := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 889, 'auto_tng', '2026-12-24', '假店九', 100000)->'pending'->>'id')::uuid;
    perform svc.svc_auto_ask_save(a, k2, 'add', 'big', null, 89);
    perform svc.svc_bot_discard(tga, k);
    update private.auto_app_asks set created_at = now() - interval '23 hours 54 minutes' where id = k;
    delete from private.bot_pending where id = k2;
    update private.auto_app_asks set created_at = now() - interval '23 hours 56 minutes' where id = k2;
    j := svc.svc_auto_asks(a);
    if jsonb_array_length(j) <> 1 or j->0->>'id' is distinct from k2::text then v := v || format('24 小时内 %s 个 ', jsonb_array_length(j)); end if;
    update private.auto_app_asks set created_at = now() - interval '3 days' where id = k;
    if jsonb_array_length(svc.svc_auto_asks(a)) <> 1 then v := v || '过了 24 小时又问 '; end if;
    if svc.svc_auto_ask_answer(a, k, 'add', true, false)->>'state' is distinct from 'no' or svc.svc_auto_ask_answer(a, k, 'add', true, true)->>'state' is distinct from 'yes' then v := v || '还是要记 '; end if;
    if svc.svc_auto_ask_answer(a, k2, 'add', false, false)->>'state' is distinct from 'no' then v := v || '收尾 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP11 Telegram 按了不用:' || v); end if;
  exception when others then fails := array_append(fails, 'AP11:' || sqlerrm);
  end;

  -- AP12. 要撤销吗：手动的、没有的、别人的、已经删掉的不问；撤销 → 账删掉、时间往后；不用 → 账还在、不再问；
  --       同一笔再存编号不会把按过的洗掉；又来一则取消（推送前那次、没有编号）才重新问；「要记吗」问过的那笔又取消 → 改成问要不要撤销；别处先删了 → 收起来
  total := total + 1;
  begin
    v := '';
    if svc.svc_auto_ask_save(a, hand, 'undo', 'cancelled', null, null)->>'state' is distinct from 'gone' or svc.svc_auto_ask_save(a, none, 'undo', 'cancelled', null, null)->>'state' is distinct from 'gone'
       or svc.svc_auto_ask_save(a, bold, 'undo', 'cancelled', null, null)->>'state' is distinct from 'gone' or svc.svc_auto_asks(a) is distinct from '[]'::jsonb then v := v || '不该问的 '; end if;
    if exists (select 1 from private.auto_app_asks m where m.id in (hand, none, bold) and m.user_id in (a, b) and m.ask = 'undo') then v := v || '不该问的留了列 '; end if;
    k := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'auto', 'expense', 901, 'auto_tng', '2026-12-25', '假店十', 100000)->'tx'->>'id')::uuid;
    j := svc.svc_auto_ask_save(a, k, 'undo', 'cancelled', null, null);
    if j->>'state' is distinct from 'open' or j->'tx'->>'id' is distinct from k::text then v := v || format('存 %s ', j); end if;
    perform svc.svc_auto_ask_save(a, k, 'undo', 'cancelled', null, 91);
    j := svc.svc_auto_asks(a);
    if jsonb_array_length(j) <> 1 or j->0->>'id' is distinct from k::text or j->0->>'ask' is distinct from 'undo' or j->0->>'reason' is distinct from 'cancelled'
       or j->0->>'src' is distinct from 'tng' or (j->0->>'amount_minor')::int is distinct from 901 or j->0->>'note' is distinct from '假店十' then v := v || format('清单 %s ', j); end if;
    j := svc.svc_auto_ask_answer(a, k, 'undo', false, false);
    if j->>'state' is distinct from 'no' or j->'tx'->>'deleted' is distinct from 'false' or (j->>'message_id')::bigint is distinct from 91 then v := v || format('不用 %s ', j); end if;
    if svc.svc_auto_ask_save(a, k, 'undo', 'cancelled', null, 92)->>'state' is distinct from 'no' or svc.svc_auto_asks(a) is distinct from '[]'::jsonb then v := v || '按过又问 '; end if;
    j := svc.svc_auto_ask_answer(a, k, 'undo', true, false);
    if j->>'state' is distinct from 'no' or (select t.deleted from public.transactions t where t.id = k) then v := v || '晚按的撤销 '; end if;
    if svc.svc_auto_ask_save(a, k, 'undo', 'topup_failed', null, null)->>'state' is distinct from 'open' or svc.svc_auto_asks(a)->0->>'reason' is distinct from 'topup_failed' then v := v || '又取消没再问 '; end if;
    j := svc.svc_auto_ask_answer(a, k, 'undo', false, false);
    if j->>'state' is distinct from 'no' or svc.svc_auto_ask_save(a, k, 'undo', 'topup_failed', null, 97)->>'state' is distinct from 'no' then v := v || '第二次按了又问 '; end if;
    -- 「要记吗」→ 记了 → 又取消
    k2 := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 902, 'auto_tng', '2026-12-25', '假店十一', 100000)->'pending'->>'id')::uuid;
    perform svc.svc_auto_ask_save(a, k2, 'add', 'big', null, 93);
    perform svc.svc_auto_ask_answer(a, k2, 'add', true, false);
    update private.auto_app_asks set created_at = now() - interval '2 days' where id = k2;
    j := svc.svc_auto_ask_save(a, k2, 'undo', 'topup_failed', null, null);
    if j->>'state' is distinct from 'open' then v := v || '改问撤销 '; end if;
    if not exists (select 1 from private.auto_app_asks m where m.id = k2 and m.ask = 'undo' and m.reason = 'topup_failed' and m.message_id is null and m.created_at = now()) then v := v || '改问的那列 '; end if;
    select t.updated_at into t0 from public.transactions t where t.id = k2;
    j := svc.svc_auto_ask_answer(a, k2, 'undo', true, false);
    j2 := svc.svc_auto_ask_answer(a, k2, 'undo', true, false);
    if j->>'state' is distinct from 'yes' or j->'tx'->>'deleted' is distinct from 'true' or j2 is distinct from j then v := v || format('撤销 %s ', j); end if;
    if (select t.updated_at from public.transactions t where t.id = k2) <= t0 then v := v || '时间没往后 '; end if;
    j := svc.svc_auto_ask_answer(a, k2, 'undo', false, false);
    if j->>'state' is distinct from 'yes' or not (select t.deleted from public.transactions t where t.id = k2) then v := v || '撤销以后按不用又变回来 '; end if;
    if svc.svc_auto_ask_save(a, k2, 'undo', 'cancelled', null, 94)->>'state' is distinct from 'yes' then v := v || '撤销以后存编号 '; end if;
    -- 按了撤销、又按「放回去」（App 在手机上改回来再同步）：回答过了，不再问
    update public.transactions set deleted = false, updated_at = updated_at + interval '1 millisecond' where id = k2;
    if svc.svc_auto_asks(a) is distinct from '[]'::jsonb or svc.svc_auto_ask_answer(a, k2, 'undo', true, false)->>'state' is distinct from 'no'
       or (select t.deleted from public.transactions t where t.id = k2) then v := v || '放回去又问 '; end if;
    k3 := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'auto', 'expense', 904, 'auto_tng', '2026-12-25', '假店十三', 100000)->'tx'->>'id')::uuid;
    perform svc.svc_bot_undo(tga, k3);
    j := svc.svc_auto_ask_save(a, k3, 'undo', 'cancelled', null, 95);
    if exists (select 1 from private.auto_app_asks m where m.id = k3) then v := v || '删掉的也问 '; end if;
    -- App 画面还停在「要记吗」，那笔其实已经记了、又被取消：按「要记」「不用」都不能动那笔账、也不能当成回答了撤销
    k3 := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'auto', 'expense', 905, 'auto_tng', '2026-12-25', '假店十四', 100000)->'tx'->>'id')::uuid;
    perform svc.svc_auto_ask_save(a, k3, 'undo', 'cancelled', null, 96);
    foreach s in array array['true', 'false'] loop
      j := svc.svc_auto_ask_answer(a, k3, 'add', s::boolean, true);
      if j->>'state' is distinct from 'yes' or j->'tx'->>'deleted' is distinct from 'false' or (j->'message_id') is distinct from 'null'::jsonb then v := v || format('旧画面按 %s：%s ', s, j); end if;
    end loop;
    j := svc.svc_auto_asks(a);
    if jsonb_array_length(j) <> 1 or j->0->>'id' is distinct from k3::text then v := v || '旧画面按掉了撤销 '; end if;
    j := svc.svc_auto_ask_answer(a, k3, 'undo', false, false);
    -- 别处先删了
    k3 := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'auto', 'expense', 903, 'auto_tng', '2026-12-25', '假店十二', 100000)->'tx'->>'id')::uuid;
    perform svc.svc_auto_ask_save(a, k3, 'undo', 'cancelled', null, null);
    perform svc.svc_bot_undo(tga, k3);
    if svc.svc_auto_asks(a) is distinct from '[]'::jsonb or svc.svc_auto_ask_answer(a, k3, 'undo', false, false)->>'state' is distinct from 'yes' then v := v || '别处删了 '; end if;
    -- 账真的没了（删资料删到一半）：不问、也不能按
    k3 := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'auto', 'expense', 906, 'auto_tng', '2026-12-25', '假店十五', 100000)->'tx'->>'id')::uuid;
    perform svc.svc_auto_ask_save(a, k3, 'undo', 'cancelled', null, null);
    delete from public.transactions where id = k3;
    j := svc.svc_auto_ask_answer(a, k3, 'undo', true, false);
    if j->>'state' is distinct from 'gone' or svc.svc_auto_asks(a) is distinct from '[]'::jsonb then v := v || format('账没了 %s ', j); end if;
    j := svc.svc_auto_ask_answer(a, k3, 'add', true, true);
    if j->>'state' is distinct from 'gone' or exists (select 1 from public.transactions t where t.id = k3) then v := v || format('账没了、旧画面 %s ', j); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP12 要撤销吗:' || v); end if;
  exception when others then fails := array_append(fails, 'AP12:' || sqlerrm);
  end;

  -- AP13. 没连 Telegram 的两个函数：同一串动作，D 走新的、E 走旧的，回传（去掉编号）、留下的账、事件都一样
  total := total + 1;
  begin
    v := '';
    for x in select * from (values
      ('小额', 'tng', 'h1', 'auto', 'expense', 1200, '2026-12-24', '甲', 100000),
      ('同一则再送', 'tng', 'h1', 'auto', 'expense', 1200, '2026-12-24', '甲', 100000),
      ('同来源同金额', 'tng', 'h2', 'auto', 'expense', 1200, '2026-12-24', '甲', 100000),
      ('别的来源同金额', 'applepay', null, 'auto', 'expense', 1200, '2026-12-24', '乙', 100000),
      ('别的来源、别天', 'applepay', null, 'auto', 'expense', 1200, '2026-12-23', '乙', 100000),
      ('刚好大额', 'tng', null, 'auto', 'expense', 100000, '2026-12-24', '丙', 100000),
      ('跟没按的问句同金额', 'applepay', null, 'auto', 'expense', 100000, '2026-12-24', '丁', 200000),
      ('一律先问', 'tng', null, 'ask', 'income', 300, '2026-12-24', '戊', null),
      ('收入同金额', 'tng', null, 'auto', 'income', 1200, '2026-12-24', '己', 100000)) q(nm, src, hash, md, kd, amt, dt, note, big) loop
      j := svc.svc_auto_record_app(d, x.src, x.hash, 30, x.md, x.kd, x.amt, 'food', x.dt::date, x.note, x.big);
      j2 := svc.svc_auto_record(e, tge, x.src, x.hash, 30, x.md, x.kd, x.amt, 'food', x.dt::date, x.note, x.big);
      j3 := j;
      j := (j - 'event_id') #- '{tx,id}' #- '{pending,id}' #- '{similar,id}';
      j2 := (j2 - 'event_id') #- '{tx,id}' #- '{pending,id}' #- '{similar,id}';
      if j is distinct from j2 then v := v || format('%s：%s ≠ %s ', x.nm, j, j2); end if;
      if j->>'status' = 'asked' and svc.svc_auto_ask_save(d, (j3->'pending'->>'id')::uuid, 'add', j->>'reason', (j3->'similar'->>'id')::uuid, null)->>'state' is distinct from 'open' then v := v || x.nm || ' 存不到 '; end if;
      if j->>'status' <> 'dup' and coalesce(j3->>'event_id', '') !~ '^\d+$' then v := v || x.nm || ' 没有事件 '; end if;
    end loop;
    if (select array_agg(array[t.kind, t.amount_minor::text, t.note, t.via, t.source] order by t.note, t.occurred_on, t.id is null) from public.transactions t where t.user_id = d)
       is distinct from (select array_agg(array[t.kind, t.amount_minor::text, t.note, t.via, t.source] order by t.note, t.occurred_on, t.id is null) from public.transactions t where t.user_id = e) then v := v || '账不一样 '; end if;
    if (select array_agg(z.w order by z.w) from (select coalesce(ev.src, '') || ev.kind || (ev.tx_id is not null)::text || (ev.pending_id is not null)::text as w from private.auto_events ev where ev.user_id = d) z)
       is distinct from (select array_agg(z.w order by z.w) from (select coalesce(ev.src, '') || ev.kind || (ev.tx_id is not null)::text || (ev.pending_id is not null)::text as w from private.auto_events ev where ev.user_id = e) z) then v := v || '事件不一样 '; end if;
    if (select ky.last_record_at from private.auto_keys ky where ky.user_id = d) is null then v := v || '没记最后记账时间 '; end if;
    if exists (select 1 from private.bot_pending p where p.user_id = d) then v := v || '写到 Telegram 的问句 '; end if;
    if svc.svc_auto_asks(d)->0->>'reason' is null or exists (select 1 from private.auto_app_asks m where m.user_id = d and m.bot) then v := v || '清单 '; end if;
    -- App 按：要记一笔、来源对；不用 → 没有；还是要记
    j := svc.svc_auto_asks(d);
    n := jsonb_array_length(j);
    k := (select (z->>'id')::uuid from jsonb_array_elements(j) z where z->>'note' = '丙');
    k2 := (select (z->>'id')::uuid from jsonb_array_elements(j) z where z->>'note' = '戊');
    if n <> 4 then v := v || format('等决定的 %s 个 ', n); end if;
    j := svc.svc_auto_ask_answer(d, k, 'add', true, false);
    j2 := svc.svc_auto_ask_answer(d, k, 'add', true, false);
    if j->>'state' is distinct from 'yes' or j2->>'state' is distinct from 'yes'
       or (select count(*) from public.transactions t where t.user_id = d and t.note = '丙' and t.via = 'tng' and t.source = 'bot' and t.id = k) <> 1 then v := v || 'D 要记 '; end if;
    j := svc.svc_auto_ask_answer(d, k2, 'add', false, false);
    if j->>'state' is distinct from 'no' or exists (select 1 from public.transactions t where t.id = k2) then v := v || 'D 不用 '; end if;
    if svc.svc_auto_ask_answer(d, k2, 'add', true, true)->'tx'->>'kind' is distinct from 'income' then v := v || 'D 还是要记 '; end if;
    if jsonb_array_length(svc.svc_auto_asks(d)) <> 2 then v := v || 'D 清单没少 '; end if;
    insert into private.telegram_links (telegram_id, user_id, kind, linked_at) values (5000001404, d, 'email', now() - interval '30 days');
    if jsonb_array_length(svc.svc_auto_asks(d)) <> 2 then v := v || 'D 连了以后不见了 '; end if;
    delete from private.telegram_links where user_id = d;
    insert into public.categories (user_id, id, kind, name, sort, updated_at) values (d, 'c14', 'expense', '假分类', 5, now()), (e, 'c14', 'expense', '假分类', 5, now());
    if svc.svc_auto_cats(d) is distinct from svc.svc_bot_categories(tge) or jsonb_array_length(svc.svc_auto_cats(d)) <> 1 then v := v || '分类 '; end if;
    -- 只去重的那个
    if svc.svc_auto_claim_app(d, 'c1', 30) is distinct from svc.svc_auto_claim(e, tge, 'c1', 30) or svc.svc_auto_claim_app(d, 'c1', 30) is distinct from '{"status":"dup"}'::jsonb then v := v || '去重 '; end if;
    -- 不合格的参数两个一样挡
    for x in select * from (values
      ('src', 'null, null, 30, ''auto'', ''expense'', 1, ''food'', ''2026-12-24'', '''', 1'),
      ('window', '''tng'', ''h9'', 31, ''auto'', ''expense'', 1, ''food'', ''2026-12-24'', '''', 1'),
      ('mode', '''tng'', null, 30, ''x'', ''expense'', 1, ''food'', ''2026-12-24'', '''', 1'),
      ('金额', '''tng'', null, 30, ''auto'', ''expense'', 0, ''food'', ''2026-12-24'', '''', 1'),
      ('备注', '''tng'', null, 30, ''auto'', ''expense'', 1, ''food'', ''2026-12-24'', null, 1'),
      ('big', '''tng'', null, 30, ''auto'', ''expense'', 1, ''food'', ''2026-12-24'', '''', null')) q(nm, args) loop
      begin
        execute format('select svc.svc_auto_record_app(%L, %s)', d, x.args);
        v := v || x.nm || ' 没挡 ';
      exception when raise_exception then
        if sqlerrm not like '%不合格%' then v := v || x.nm || '：' || sqlerrm || ' '; end if;
      end;
    end loop;
    begin perform svc.svc_auto_claim_app(d, 'c2', 31); v := v || '去重 window 没挡 '; exception when raise_exception then null; end;
    -- 暂停、没钥匙
    update private.auto_keys set paused = 'user' where user_id = d;
    if svc.svc_auto_record_app(d, 'tng', null, 30, 'auto', 'expense', 5, 'food', '2026-12-24', '暂停', 100000) is distinct from '{"status":"gone","why":"paused"}'::jsonb
       or svc.svc_auto_claim_app(d, 'c3', 30) is distinct from '{"status":"gone","why":"paused"}'::jsonb then v := v || '暂停 '; end if;
    delete from private.auto_keys where user_id = d;
    if svc.svc_auto_record_app(d, 'tng', null, 30, 'auto', 'expense', 5, 'food', '2026-12-24', '没钥匙', 100000) is distinct from '{"status":"gone","why":"no_key"}'::jsonb
       or svc.svc_auto_claim_app(d, 'c4', 30) is distinct from '{"status":"gone","why":"no_key"}'::jsonb then v := v || '没钥匙 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP13 没连 Telegram:' || v); end if;
  exception when others then fails := array_append(fails, 'AP13:' || sqlerrm);
  end;

  -- AP14. 在「付款通知」页开这台手机：订阅存好；卡包提醒的选择四种都不动；付款通知选 telegram 的改 both、app 的不动
  total := total + 1;
  begin
    v := '';
    j := to_jsonb(svc.svc_auto_push_subscribe(d, ep || 'd1', pk, au));
    if j is distinct from '"app"'::jsonb or exists (select 1 from private.notify_prefs p where p.user_id = d)
       or jsonb_array_length(svc.svc_auto_push(d)->'subs') <> 1 then v := v || '没选过、没连 '; end if;
    foreach s in array array['telegram', 'app', 'both'] loop
      delete from private.notify_prefs where user_id = a;
      insert into private.notify_prefs (user_id, topic, channel, updated_at) values (a, 'card_remind', s, '2026-01-01');
      perform svc.svc_auto_push_set(a, s);
      j := to_jsonb(svc.svc_auto_push_subscribe(a, ep || 'a3', pk, au));
      if (select p.channel || p.updated_at::date::text from private.notify_prefs p where p.user_id = a) is distinct from s || '2026-01-01' then v := v || '卡包 ' || s || ' 变了 '; end if;
      if j #>> '{}' is distinct from (case when s = 'telegram' then 'both' else s end) then v := v || format('付款 %s → %s ', s, j); end if;
    end loop;
    if jsonb_array_length(svc.svc_auto_push(a)->'subs') <> 3 then v := v || '订阅数 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP14 开这台手机:' || v); end if;
  exception when others then fails := array_append(fails, 'AP14:' || sqlerrm);
  end;

  -- AP15. 删号跟着删
  total := total + 1;
  begin
    select (select count(*) from private.auto_app_asks m where m.user_id = a) * (select count(*) from private.auto_notify_prefs m where m.user_id = a) into n;
    delete from auth.users where id = a;
    select (select count(*) from private.auto_app_asks m where m.user_id = a) + (select count(*) from private.auto_notify_prefs m where m.user_id = a) into n2;
    if n > 0 and n2 = 0 then pass := pass + 1; else fails := array_append(fails, format('AP15 删号（之前 %s、之后 %s 列）', n, n2)); end if;
  exception when others then fails := array_append(fails, 'AP15:' || sqlerrm);
  end;

  raise exception 'VERIFY auto-push: % / % PASS。失败: %', pass, total, coalesce(nullif(array_to_string(fails, '；'), ''), '无');
end
$$;
