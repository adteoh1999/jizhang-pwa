-- 记账 App · 14 付款通知（private.auto_ask_msgs 与 svc.svc_push_subs、svc_auto_ask_save、svc_auto_asks、svc_auto_ask_answer）的检查
--   AP0 结构与权限；AP1 取推送订阅；AP2 存「为什么问」和讯息编号；AP3 不是自动记账的问句不存；AP4 还没按的清单；
--   AP5 App 按要记（只有一笔、跟 Telegram 按的一样）；AP6 App 按不用；AP7 Telegram 先按、App 后按；
--   AP8 太久、别人的、没有的、解除了 Telegram；AP9 记好又删掉、再按不会变回来；AP10 参数不合格；
--   AP11 旧的超过 48 小时顺手删；AP12 删号跟着删（用到测试资料的项目里放最后）
-- 用法：先跑过 14-auto-push.sql，再 supabase db query --remote -f supabase/sql/verify-auto-push.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY auto-push: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、问句、账会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，或红字开头不是 VERIFY auto-push，就把整段讯息贴给 Claude。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 「预期会报错」只认参数不合格（raise_exception 而且讯息有「参数」）；其他错误掉到外层记成失败。
-- 测试用户 …-0000000014a1 起的假号段；Telegram 编号 50000014xx；邮箱 @test.invalid；订阅网址 QFAKE14…；名字一律假的。
-- 同一个交易里 now() 不会变：要「过了 24 小时」一律自己改时间。

do $$
declare
  a   uuid := '00000000-0000-4000-8000-0000000014a1';  -- A：连了 Telegram、有钥匙（主要的人）
  b   uuid := '00000000-0000-4000-8000-0000000014a2';  -- B：别人，也连了、也有钥匙
  c   uuid := '00000000-0000-4000-8000-0000000014a3';  -- C：等一下解除 Telegram
  tga bigint := 5000001401;
  tgb bigint := 5000001402;
  tgc bigint := 5000001403;
  shot uuid := '00000000-0000-4000-8000-0000000014f1'; -- 截图来的问句（只有 bot_pending、没有 auto_asks）
  olds uuid := '00000000-0000-4000-8000-0000000014f2'; -- 像的那一笔
  bold uuid := '00000000-0000-4000-8000-0000000014f3'; -- B 的一笔账（A 的问句不能带出它）
  none uuid := '00000000-0000-4000-8000-0000000014ff'; -- 没有这个编号
  sigs text[] := array['svc.svc_push_subs(uuid)', 'svc.svc_auto_ask_save(uuid,uuid,text,uuid,bigint)', 'svc.svc_auto_asks(uuid)',
                       'svc.svc_auto_ask_answer(uuid,uuid,boolean)'];
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  v  text;
  n  int;
  n2 int;
  j  jsonb;
  j2 jsonb;
  j3 jsonb;
  k  uuid;
  k2 uuid;
  k3 uuid;
begin
  insert into auth.users (instance_id, id, aud, role, email)
  select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.m
    from (values (a, 'a14@test.invalid'), (b, 'b14@test.invalid'), (c, 'c14@test.invalid')) u(id, m);
  insert into private.telegram_links (telegram_id, user_id, kind) values (tga, a, 'email'), (tgb, b, 'email'), (tgc, c, 'email');
  insert into private.auto_keys (user_id, key_hash) values (a, repeat('a', 62) || '14'), (b, repeat('b', 62) || '14'), (c, repeat('c', 62) || '14');
  insert into private.push_subs (user_id, endpoint, p256dh, auth, created_at)
  values (a, 'https://web.push.apple.com/QFAKE14a2', repeat('B', 87), repeat('b', 22), now() - interval '1 minute'),
         (a, 'https://web.push.apple.com/QFAKE14a1', repeat('A', 87), repeat('a', 22), now() - interval '2 minutes'),
         (b, 'https://web.push.apple.com/QFAKE14b1', repeat('A', 87), repeat('a', 22), now());
  insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source)
  values (a, olds, 'expense', 1640, 'food', '2026-12-24', '假的旧账', now(), now(), 'manual'),
         (b, bold, 'expense', 1640, 'food', '2026-12-24', '别人的旧账', now(), now(), 'manual');

  -- AP0. 结构与权限
  total := total + 1;
  begin
    v := '';
    if not exists (select 1 from pg_class x where x.oid = 'private.auto_ask_msgs'::regclass and x.relrowsecurity) then v := v || 'RLS没开 '; end if;
    if exists (select 1 from pg_policy pol where pol.polrelid = 'private.auto_ask_msgs'::regclass) then v := v || '有policy '; end if;
    if exists (select 1 from unnest(array['anon', 'authenticated']) r(rl)
                where has_table_privilege(r.rl, 'private.auto_ask_msgs', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) then
      v := v || '表开放给一般用户 ';
    end if;
    if not exists (select 1 from pg_constraint x where x.conrelid = 'private.auto_ask_msgs'::regclass and x.contype = 'f'
                      and x.confrelid = 'auth.users'::regclass and x.confdeltype = 'c') then v := v || '删号不会跟着删 '; end if;
    if (select count(*) from pg_proc p where p.oid in (select to_regprocedure(f.sig)::oid from unnest(sigs || 'private.auto_ask_state(uuid,uuid)'::text) f(sig))
           and p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}'))) <> 5 then v := v || '函数设定 '; end if;
    if (select count(*) from pg_proc p where p.oid in (to_regprocedure(sigs[2])::oid, to_regprocedure(sigs[4])::oid)
           and p.provolatile = 'v' and 'lock_timeout=3s' = any(coalesce(p.proconfig, '{}'))) <> 2 then v := v || '会写的没有3秒锁 '; end if;
    if exists (select 1 from unnest(sigs || 'private.auto_ask_state(uuid,uuid)'::text) f(sig), unnest(array['anon', 'authenticated']) r(rl)
                where has_function_privilege(r.rl, f.sig, 'execute')) then v := v || '开放给一般用户 '; end if;
    if exists (select 1 from unnest(sigs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then
      v := v || 'service_role不能用 ';
    end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP0 结构／权限:' || v); end if;
  exception when others then fails := array_append(fails, 'AP0:' || sqlerrm);
  end;

  -- AP1. 取推送订阅：A 两台（先开的在前面）、只有四个栏位；C 没有 → []；拿不到 B 的
  total := total + 1;
  begin
    j := svc.svc_push_subs(a);
    j2 := svc.svc_push_subs(c);
    if jsonb_array_length(j) = 2 and j->0->>'endpoint' = 'https://web.push.apple.com/QFAKE14a1' and j->0->>'p256dh' = repeat('A', 87)
       and j->0->>'auth' = repeat('a', 22) and j->1->>'endpoint' = 'https://web.push.apple.com/QFAKE14a2'
       and (select array_agg(x order by x) from jsonb_object_keys(j->0) x) = array['auth', 'endpoint', 'id', 'p256dh'] and j2 = '[]'::jsonb then
      pass := pass + 1;
    else fails := array_append(fails, format('AP1 订阅不对（A %s 台、C %s）', jsonb_array_length(j), j2)); end if;
  exception when others then fails := array_append(fails, 'AP1:' || sqlerrm);
  end;

  -- AP2. 存：先存原因和像哪一笔（还没有讯息编号）→ open；再存讯息编号 → 原因、像哪笔都在；再存一次 null 不会洗掉编号
  total := total + 1;
  begin
    v := '';
    k := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 1640, 'auto_tng', '2026-12-24', '假店一', 100000)->'pending'->>'id')::uuid;
    j := svc.svc_auto_ask_save(a, k, 'pending_dup', olds, null);
    if j->>'state' is distinct from 'open' or (j->'tx') is distinct from 'null'::jsonb then v := v || format('第一次回 %s ', j); end if;
    perform svc.svc_auto_ask_save(a, k, 'pending_dup', olds, 77);
    perform svc.svc_auto_ask_save(a, k, 'pending_dup', olds, null);
    select count(*) into n from private.auto_ask_msgs m
     where m.user_id = a and m.pending_id = k and m.reason = 'pending_dup' and m.similar_tx_id = olds and m.message_id = 77;
    select count(*) into n2 from private.auto_ask_msgs m where m.pending_id = k;
    if n <> 1 or n2 <> 1 then v := v || format('存成 %s 列、对的 %s 列 ', n2, n); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP2 存问句资料:' || v); end if;
  exception when others then fails := array_append(fails, 'AP2:' || sqlerrm);
  end;

  -- AP3. 截图来的问句（没有 auto_asks）、别人的问句 → gone、没有存；App 也不能按
  total := total + 1;
  begin
    insert into private.bot_pending (id, user_id, telegram_id, reason, kind, amount_minor, category_id, occurred_on, note)
    values (shot, a, tga, 'big', 'expense', 990, 'food', '2026-12-24', '假截图');
    j := svc.svc_auto_ask_save(a, shot, 'big', null, 5);
    j2 := svc.svc_auto_ask_save(b, k, 'big', null, 5);
    j3 := svc.svc_auto_ask_answer(a, shot, true);
    select count(*) into n from private.auto_ask_msgs m where m.pending_id = shot or m.user_id = b;
    select count(*) into n2 from public.transactions t where t.id = shot;
    if j->>'state' = 'gone' and j2->>'state' = 'gone' and j3->>'state' = 'gone' and n = 0 and n2 = 0 then pass := pass + 1;
    else fails := array_append(fails, format('AP3 不该存的（截图 %s、别人 %s、App 按截图 %s、存了 %s 列、记了 %s 笔）', j->>'state', j2->>'state', j3->>'state', n, n2)); end if;
  exception when others then fails := array_append(fails, 'AP3:' || sqlerrm);
  end;

  -- AP4. 还没按的清单：新到旧；没有截图来的、过了 24 小时的、别人的；原因先用 auto_ask_msgs 的，没有才用 bot_pending 的；像的那笔带上
  total := total + 1;
  begin
    v := '';
    update private.bot_pending set created_at = now() - interval '3 hours' where id = k;
    k2 := (svc.svc_auto_record(a, tga, 'applepay', null, 30, 'auto', 'expense', 250000, 'auto_applepay', '2026-12-23', '假店二', 100000)->'pending'->>'id')::uuid;
    update private.bot_pending set created_at = now() - interval '1 hour' where id = k2;
    k3 := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'income', 500, 'other_income', '2026-12-24', '假人', 100000)->'pending'->>'id')::uuid;
    update private.bot_pending set created_at = now() - interval '24 hours' where id = k3;
    perform svc.svc_auto_record(b, tgb, 'tng', null, 30, 'ask', 'expense', 700, 'auto_tng', '2026-12-24', '别人的假店', 100000);
    j := svc.svc_auto_asks(a);
    if jsonb_array_length(j) <> 2 then v := v || format('有 %s 个 ', jsonb_array_length(j));
    else
      if j->0->>'id' is distinct from k2::text or j->0->>'src' is distinct from 'applepay' or j->0->>'reason' is distinct from 'big'
         or j->0->>'kind' is distinct from 'expense' or (j->0->>'amount_minor')::bigint is distinct from 250000 or j->0->>'category_id' is distinct from 'auto_applepay'
         or j->0->>'occurred_on' is distinct from '2026-12-23' or j->0->>'note' is distinct from '假店二' or (j->0->'similar') is distinct from 'null'::jsonb
         or (j->0->>'created_at')::timestamptz is distinct from now() - interval '1 hour' then v := v || format('第一个不对 %s ', j->0); end if;
      if j->1->>'id' is distinct from k::text or j->1->>'reason' is distinct from 'pending_dup' or j->1->'similar'->>'id' is distinct from olds::text
         or j->1->'similar'->>'note' is distinct from '假的旧账' then v := v || format('第二个不对 %s ', j->1); end if;
    end if;
    if svc.svc_auto_asks(c) is distinct from '[]'::jsonb then v := v || '没有的人不是空的 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP4 清单:' || v); end if;
  exception when others then fails := array_append(fails, 'AP4:' || sqlerrm);
  end;

  -- AP5. App 按要记：yes、一笔（编号＝问句编号、bot、来源补上）、带 Telegram 编号和讯息编号；再按 → 一样、还是一笔；
  --      之后 Telegram 再按要记 → recorded、还是一笔；再按不用 → false、账还在
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_ask_answer(a, k, true);
    j2 := svc.svc_auto_ask_answer(a, k, true);
    if j->>'state' is distinct from 'yes' or j->'tx'->>'id' is distinct from k::text
       or (j->>'telegram_id')::bigint is distinct from tga or (j->>'message_id')::bigint is distinct from 77 then v := v || format('第一次 %s ', j); end if;
    if j2 is distinct from j then v := v || format('第二次 %s ', j2); end if;
    if svc.svc_bot_confirm(tga, k)->>'status' is distinct from 'recorded' then v := v || 'Telegram 再按要记不对 '; end if;
    if svc.svc_bot_discard(tga, k) then v := v || 'Telegram 再按不用竟然有东西丢 '; end if;
    select count(*) into n from public.transactions t
     where t.user_id = a and t.id = k and t.source = 'bot' and t.via = 'tng' and t.amount_minor = 1640 and t.note = '假店一'
       and t.category_id = 'auto_tng' and t.occurred_on = '2026-12-24' and not t.deleted;
    select count(*) into n2 from public.transactions t where t.user_id = a and t.note = '假店一';
    if n <> 1 or n2 <> 1 then v := v || format('账 %s 笔、对的 %s 笔 ', n2, n); end if;
    if svc.svc_auto_ask_save(a, k, 'pending_dup', olds, 78)->>'state' is distinct from 'yes' then v := v || '按完再存编号没说已经按了 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP5 App 要记:' || v); end if;
  exception when others then fails := array_append(fails, 'AP5:' || sqlerrm);
  end;

  -- AP6. App 按不用：no、没有账；之后 Telegram 按要记 → gone、还是没有账；App 再按要记 → 还是 no
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_ask_answer(a, k2, false);
    if j->>'state' is distinct from 'no' or (j->'tx') is distinct from 'null'::jsonb
       or (j->>'telegram_id')::bigint is distinct from tga or (j->'message_id') is distinct from 'null'::jsonb then v := v || format('第一次 %s ', j); end if;
    if svc.svc_bot_confirm(tga, k2)->>'status' is distinct from 'gone' then v := v || 'Telegram 之后还记得进去 '; end if;
    j2 := svc.svc_auto_ask_answer(a, k2, true);
    if j2->>'state' is distinct from 'no' then v := v || format('再按要记 %s ', j2); end if;
    if svc.svc_auto_ask_save(a, k2, 'big', null, 9)->>'state' is distinct from 'no' then v := v || '按完再存编号没说不用 '; end if;
    select count(*) into n from public.transactions t where t.id = k2;
    if n <> 0 then v := v || format('多了 %s 笔 ', n); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP6 App 不用:' || v); end if;
  exception when others then fails := array_append(fails, 'AP6:' || sqlerrm);
  end;

  -- AP7. Telegram 先按：要记 → App 按不用：yes、账没被删；不用 → App 按要记：no、没有账
  total := total + 1;
  begin
    v := '';
    k := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 333, 'auto_tng', '2026-12-24', '假店三', 100000)->'pending'->>'id')::uuid;
    k2 := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 444, 'auto_tng', '2026-12-24', '假店四', 100000)->'pending'->>'id')::uuid;
    perform svc.svc_bot_confirm(tga, k);
    perform svc.svc_bot_discard(tga, k2);
    j := svc.svc_auto_ask_answer(a, k, false);
    j2 := svc.svc_auto_ask_answer(a, k2, true);
    if j->>'state' is distinct from 'yes' or j->'tx'->>'deleted' is distinct from 'false' then v := v || format('先要记 %s ', j); end if;
    if j2->>'state' is distinct from 'no' then v := v || format('先不用 %s ', j2); end if;
    select count(*) filter (where t.id = k and not t.deleted), count(*) filter (where t.id = k2) into n, n2 from public.transactions t where t.user_id = a;
    if n <> 1 or n2 <> 0 then v := v || format('账 %s、%s 笔 ', n, n2); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP7 Telegram 先按:' || v); end if;
  exception when others then fails := array_append(fails, 'AP7:' || sqlerrm);
  end;

  -- AP8. 过了 24 小时（k3，刚好 24 小时）：按要记、按不用都是 gone，问句也没被丢掉（留给原本的清理）；还差 1 秒的还开着；
  --      别人的、没有这个编号 → gone；C 解除 Telegram 之后按 → no、记不进去；连接没了但问句还在 → open、没按成
  total := total + 1;
  begin
    v := '';
    update private.auto_asks set created_at = now() - interval '24 hours' where pending_id = k3;
    k := (svc.svc_auto_record(c, tgc, 'tng', null, 30, 'ask', 'expense', 555, 'auto_tng', '2026-12-24', '假店五', 100000)->'pending'->>'id')::uuid;
    k2 := (svc.svc_auto_asks(b)->0->>'id')::uuid;
    perform svc.svc_tg_unlink(c);
    if svc.svc_auto_ask_answer(a, k3, true) - 'telegram_id' - 'message_id' is distinct from '{"state":"gone","tx":null}'::jsonb then v := v || '太久的按要记 '; end if;
    if svc.svc_auto_ask_answer(a, k3, false)->>'state' is distinct from 'gone' or not exists (select 1 from private.bot_pending p where p.id = k3) then v := v || '太久的按不用 '; end if;
    update private.auto_asks set created_at = now() - interval '24 hours 1 second' where pending_id = k3;
    update private.bot_pending set created_at = now() - interval '24 hours 1 second' where id = k3;
    j := svc.svc_auto_ask_save(a, k3, 'income', bold, 6);
    j2 := svc.svc_auto_asks(a);
    j3 := svc.svc_auto_ask_answer(a, k3, false);
    if j->>'state' is distinct from 'gone' or j2 is distinct from '[]'::jsonb or j3->>'state' is distinct from 'gone' then v := v || '过 1 秒的还开着 '; end if;
    update private.auto_asks set created_at = now() - interval '23 hours 59 minutes 59 seconds' where pending_id = k3;
    update private.bot_pending set created_at = now() - interval '23 hours 59 minutes 59 seconds' where id = k3;
    j := svc.svc_auto_ask_save(a, k3, 'income', bold, null);
    j2 := svc.svc_auto_asks(a);
    if j->>'state' is distinct from 'open' or j2->0->>'id' is distinct from k3::text or j2->0->>'reason' is distinct from 'income' then v := v || '差 1 秒的没开着 '; end if;
    if (j2->0->'similar') is distinct from 'null'::jsonb then v := v || '带出别人的账 '; end if;
    if svc.svc_auto_ask_answer(a, k3, false)->>'state' is distinct from 'no' then v := v || '差 1 秒的按不到 '; end if;
    if k2 is null or svc.svc_auto_ask_answer(a, k2, true)->>'state' is distinct from 'gone' or svc.svc_auto_ask_answer(a, k2, false)->>'state' is distinct from 'gone' then v := v || '别人的 '; end if;
    if svc.svc_auto_ask_answer(a, none, true)->>'state' is distinct from 'gone' then v := v || '没有的 '; end if;
    j := svc.svc_auto_ask_answer(c, k, true);
    if j->>'state' is distinct from 'no' or (j->'telegram_id') is distinct from 'null'::jsonb then v := v || format('解除之后 %s ', j); end if;
    if not exists (select 1 from private.bot_pending p where p.id = k2) then v := v || '别人的问句被丢掉 '; end if;
    -- 连接没了、问句却还在（存问句跟解除刚好同时）：没按成，回 open、不报错、什么都没动
    insert into private.telegram_links (telegram_id, user_id, kind) values (tgc, c, 'email');
    k := (svc.svc_auto_record(c, tgc, 'tng', null, 30, 'ask', 'expense', 556, 'auto_tng', '2026-12-24', '假店七', 100000)->'pending'->>'id')::uuid;
    delete from private.telegram_links where user_id = c;
    j := svc.svc_auto_ask_answer(c, k, true);
    if j is distinct from '{"state":"open","tx":null,"telegram_id":null,"message_id":null}'::jsonb or not exists (select 1 from private.bot_pending p where p.id = k) then v := v || format('没连接、问句还在 %s ', j); end if;
    select count(*) into n from public.transactions t where t.id in (k, k2, k3, none);
    if n <> 0 then v := v || format('多了 %s 笔 ', n); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP8 不该有反应的:' || v); end if;
  exception when others then fails := array_append(fails, 'AP8:' || sqlerrm);
  end;

  -- AP9. 记好以后删掉（App 或 Telegram 撤销）→ 再按要记：yes、tx.deleted true、没有变回来
  total := total + 1;
  begin
    k := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 666, 'auto_tng', '2026-12-24', '假店六', 100000)->'pending'->>'id')::uuid;
    perform svc.svc_auto_ask_answer(a, k, true);
    perform svc.svc_bot_undo(tga, k);
    j := svc.svc_auto_ask_answer(a, k, true);
    select count(*) into n from public.transactions t where t.id = k and t.deleted;
    if j->>'state' = 'yes' and j->'tx'->>'deleted' = 'true' and n = 1 then pass := pass + 1;
    else fails := array_append(fails, format('AP9 删掉的又变回来（%s、删掉的 %s 笔）', j, n)); end if;
  exception when others then fails := array_append(fails, 'AP9:' || sqlerrm);
  end;

  -- AP10. 参数不合格 → 报错「参数不合格」、什么都没存
  total := total + 1;
  begin
    v := '';
    k := (svc.svc_auto_record(a, tga, 'tng', null, 30, 'ask', 'expense', 888, 'auto_tng', '2026-12-24', '假店八', 100000)->'pending'->>'id')::uuid;
    begin perform svc.svc_push_subs(null); v := v || 'subs null '; exception when raise_exception then if sqlerrm not like '%参数%' then v := v || sqlerrm; end if; end;
    begin perform svc.svc_auto_asks(null); v := v || 'asks null '; exception when raise_exception then if sqlerrm not like '%参数%' then v := v || sqlerrm; end if; end;
    begin perform svc.svc_auto_ask_answer(a, k, null); v := v || 'yes null '; exception when raise_exception then if sqlerrm not like '%参数%' then v := v || sqlerrm; end if; end;
    begin perform svc.svc_auto_ask_answer(a, null, true); v := v || '编号 null '; exception when raise_exception then if sqlerrm not like '%参数%' then v := v || sqlerrm; end if; end;
    begin perform svc.svc_auto_ask_save(a, k, null, null, null); v := v || '原因 null '; exception when raise_exception then if sqlerrm not like '%参数%' then v := v || sqlerrm; end if; end;
    begin perform svc.svc_auto_ask_save(a, k, 'abc', null, null); v := v || '原因 abc '; exception when raise_exception then if sqlerrm not like '%参数%' then v := v || sqlerrm; end if; end;
    begin perform svc.svc_auto_ask_save(a, k, 'big', null, 0); v := v || '讯息编号 0 '; exception when raise_exception then if sqlerrm not like '%参数%' then v := v || sqlerrm; end if; end;
    if exists (select 1 from private.auto_ask_msgs m where m.pending_id = k) or not exists (select 1 from private.bot_pending p where p.id = k) then v := v || '改到东西了 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, 'AP10 参数:' || v); end if;
  exception when others then fails := array_append(fails, 'AP10:' || sqlerrm);
  end;

  -- AP11. 存的时候顺手删这个人超过 48 小时的；47 小时的、别人的留着。先带编号、后带 null 也不会洗掉编号
  total := total + 1;
  begin
    insert into private.auto_ask_msgs (user_id, pending_id, reason, created_at)
    values (a, '00000000-0000-4000-8000-0000000014d1', 'big', now() - interval '49 hours'),
           (a, '00000000-0000-4000-8000-0000000014d2', 'big', now() - interval '47 hours'),
           (b, '00000000-0000-4000-8000-0000000014d3', 'big', now() - interval '49 hours');
    perform svc.svc_auto_ask_save(a, k, 'big', null, 88);
    perform svc.svc_auto_ask_save(a, k, 'big', null, null);
    if (select array_agg(right(m.pending_id::text, 1) order by m.pending_id) from private.auto_ask_msgs m
         where m.pending_id::text like '00000000-0000-4000-8000-0000000014d%') = array['2', '3']
       and (select m.message_id from private.auto_ask_msgs m where m.pending_id = k) = 88 then pass := pass + 1;
    else fails := array_append(fails, 'AP11 清旧的不对'); end if;
  exception when others then fails := array_append(fails, 'AP11:' || sqlerrm);
  end;

  -- AP12. 删号跟着删
  total := total + 1;
  begin
    select count(*) into n from private.auto_ask_msgs m where m.user_id = a;
    delete from auth.users where id = a;
    select count(*) into n2 from private.auto_ask_msgs m where m.user_id = a;
    if n > 0 and n2 = 0 then pass := pass + 1; else fails := array_append(fails, format('AP12 删号（之前 %s 列、之后 %s 列）', n, n2)); end if;
  exception when others then fails := array_append(fails, 'AP12:' || sqlerrm);
  end;

  raise exception 'VERIFY auto-push: % / % PASS。失败: %', pass, total, coalesce(nullif(array_to_string(fails, '；'), ''), '无');
end
$$;
