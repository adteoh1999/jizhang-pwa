-- 记账 App · 07 卡片到期提醒（private.card_remind_sends、svc.svc_card_remind_*）的检查
--   CR0 结构与权限；CR1 targets 只给连了 Telegram 的人、没删、有到期日的卡（只有 8 栏）；
--   CR2 第一次登记回全部、同一天第二次回 []；CR3 部分已发过 → 只回新的；CR4 改了到期日，同一期同一种能再登记；
--   CR5 别人同一天不受影响；CR6 release 后能再登记；CR7 空阵列回 []、那天还算没发过；CR8 参数不合格 → 报错、没登记；
--   CR9 顺便删早于 60 天的列（只删这个人的）；CR10 未登录、一般登录的人叫不到、读不到；
--   CR11 删号跟着删（用到测试资料的项目里放最后）；CR12 App 的身份（anon、authenticated）读不到 Vault（只查权限、不读内容）
-- 用法：先跑过 07-card-remind.sql，再 supabase db query --remote -f supabase/sql/verify-card-remind.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY card-remind: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、卡片、Telegram 连接、登记列会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，就把整段讯息贴给 Claude；红字开头不是 VERIFY card-remind 也请整段贴回来。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 「预期会报错」只认对应的错误：参数不合格＝raise_exception（而且讯息有「参数」）、没有这一天＝datetime_field_overflow、
--   没权限＝insufficient_privilege；其他错误不吞，掉到那一项外层记成失败。「应该成功」的路一律看回传值与表里的列数。
-- targets 会回线上所有连了 Telegram 的人：这里只挑测试用户来看，失败讯息也只印测试用户的东西。
-- 测试用户 …-0000000007c1 起、卡片 …-0000000007a1 起的假号段；Telegram 编号 50000007xx；邮箱一律假网域 @test.invalid；名字一律假的。
-- 切换身份照 verify-cards.sql：request.jwt.claims 决定 auth.uid() 是谁，role 决定用哪个角色的权限；做完切回 postgres。
-- 日期：d1 = 2026-12-15（A 每月 15 号那张今天到期）、d2 = 隔天、d3 = 再隔天；登记表只认传进去的日期，不看今天几号。

do $$
declare
  a    uuid := '00000000-0000-4000-8000-0000000007c1';  -- A：主角，连了 Telegram
  b    uuid := '00000000-0000-4000-8000-0000000007c2';  -- B：没连 Telegram、有一张每月的卡（CR5 别人、CR11 删号）
  c    uuid := '00000000-0000-4000-8000-0000000007c3';  -- C：连了 Telegram，但只有没到期日的卡与删掉的卡（CR7 空阵列）
  d    uuid := '00000000-0000-4000-8000-0000000007c4';  -- D：参数不合格（CR8）
  e    uuid := '00000000-0000-4000-8000-0000000007c5';  -- E：清旧列（CR9）
  ka1  uuid := '00000000-0000-4000-8000-0000000007a1';  -- A：信用卡，每月 15 号
  ka2  uuid := '00000000-0000-4000-8000-0000000007a2';  -- A：保险，每年 3 月 31 号
  ka3  uuid := '00000000-0000-4000-8000-0000000007a3';  -- A：借记卡，没有到期日（不出现）
  ka4  uuid := '00000000-0000-4000-8000-0000000007a4';  -- A：信用卡，每月 20 号，已删（不出现）
  ka5  uuid := '00000000-0000-4000-8000-0000000007a5';  -- A：车贷，每月 18 号
  kb1  uuid := '00000000-0000-4000-8000-0000000007b1';  -- B：房贷，每月 18 号（B 没连 Telegram，不出现）
  kc1  uuid := '00000000-0000-4000-8000-0000000007b2';  -- C：借记卡，没有到期日
  kc2  uuid := '00000000-0000-4000-8000-0000000007b3';  -- C：信用卡，每月 5 号，已删
  ke1  uuid := '00000000-0000-4000-8000-0000000007b4';  -- E：清旧列用的卡片编号（只出现在登记表）
  ta   bigint := 5000000711;
  tc   bigint := 5000000713;
  d1   date := '2026-12-15';
  d2   date := '2026-12-16';
  d3   date := '2026-12-17';
  t0   timestamptz := now() - interval '1 hour';   -- 测试卡片的「客户端修改时间」
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  ok  boolean;
  n   int;
  n2  int;
  n3  int;
  n4  int;
  v   text;
  j   jsonb;
  j2  jsonb;
begin
  -- 五个临时测试用户（脚本结束时会被撤回）
  insert into auth.users (instance_id, id, aud, role, email)
  values ('00000000-0000-0000-0000-000000000000', a, 'authenticated', 'authenticated', 'a7c@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', b, 'authenticated', 'authenticated', 'b7c@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', c, 'authenticated', 'authenticated', 'c7c@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', d, 'authenticated', 'authenticated', 'd7c@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', e, 'authenticated', 'authenticated', 'e7c@test.invalid');
  -- A、C 连了 Telegram（B、D、E 没有）
  insert into private.telegram_links (telegram_id, user_id, kind) values (ta, a, 'email'), (tc, c, 'email');
  -- 卡片（用 postgres 直接建）
  insert into public.cards (user_id, id, kind, type, name, due_kind, due_month, due_day, record_expense,
                            paid_through, start_on, updated_at, deleted)
  values (a, ka1, 'credit', '信用卡', '假卡甲', 'monthly', null, 15, false, '2026-11', '2026-12-01', t0, false),
         (a, ka2, 'other', '保险', '假保险乙', 'yearly', 3, 31, true, '', '2026-01-10', t0, false),
         (a, ka3, 'debit', '借记卡', '假借记丙', 'none', null, null, false, '', '2026-12-01', t0, false),
         (a, ka4, 'credit', '信用卡', '假删掉的卡', 'monthly', null, 20, false, '', '2026-12-01', t0, true),
         (a, ka5, 'other', '车贷', '假车贷戊', 'monthly', null, 18, true, '', '2026-12-01', t0, false),
         (b, kb1, 'other', '房贷', '假房贷', 'monthly', null, 18, true, '', '2026-12-01', t0, false),
         (c, kc1, 'debit', '借记卡', '假借记丁', 'none', null, null, false, '', '2026-12-01', t0, false),
         (c, kc2, 'credit', '信用卡', '假删掉的卡二', 'monthly', null, 5, false, '', '2026-12-01', t0, true);

  -- CR0. 结构与权限：表开着 RLS、未登录与一般登录的人没有任何表权限；唯一键刚好是 (user_id, card_id, period, kind, due_on)；
  --      有 (user_id, sent_on) 索引；kind 的检查在；3 个函数都是 definer、search_path = ''；reserve、release 有 3 秒锁；
  --      targets 是 stable；anon／authenticated 不能执行、service_role 能
  total := total + 1;
  begin
    v := '';
    if not coalesce((select x.relrowsecurity from pg_class x where x.oid = 'private.card_remind_sends'::regclass), false) then
      v := v || 'RLS没开 ';
    end if;
    -- 列好几个权限时，有「任何一个」就是 true
    if has_table_privilege('anon', 'private.card_remind_sends', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       or has_table_privilege('authenticated', 'private.card_remind_sends', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      v := v || '表开放给一般用户 ';
    end if;
    if not exists (select 1 from pg_constraint k
                    where k.conrelid = 'private.card_remind_sends'::regclass and k.contype = 'u'
                      and (select array_agg(att.attname::text order by u.ord)
                             from unnest(k.conkey) with ordinality u(attnum, ord)
                             join pg_attribute att on att.attrelid = k.conrelid and att.attnum = u.attnum)
                          = array['user_id', 'card_id', 'period', 'kind', 'due_on']) then
      v := v || '唯一键不对 ';
    end if;
    if not exists (select 1 from pg_indexes i
                    where i.schemaname = 'private' and i.tablename = 'card_remind_sends'
                      and i.indexname = 'card_remind_sends_user_idx' and strpos(i.indexdef, '(user_id, sent_on)') > 0) then
      v := v || '没有(user_id, sent_on)索引 ';
    end if;
    if not exists (select 1 from pg_constraint k
                    where k.conrelid = 'private.card_remind_sends'::regclass and k.contype = 'c'
                      and strpos(pg_get_constraintdef(k.oid), 'pre3') > 0 and strpos(pg_get_constraintdef(k.oid), 'today') > 0
                      and strpos(pg_get_constraintdef(k.oid), 'over1') > 0) then
      v := v || '没有kind检查 ';
    end if;
    if (select count(*) from pg_proc p
         where p.oid in (to_regprocedure('svc.svc_card_remind_targets()'),
                         to_regprocedure('svc.svc_card_remind_reserve(uuid,date,jsonb)'),
                         to_regprocedure('svc.svc_card_remind_release(uuid,date)'))
           and p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}'))) <> 3 then
      v := v || '函数设定 ';
    end if;
    if (select count(*) from pg_proc p
         where p.oid in (to_regprocedure('svc.svc_card_remind_reserve(uuid,date,jsonb)'),
                         to_regprocedure('svc.svc_card_remind_release(uuid,date)'))
           and 'lock_timeout=3s' = any(coalesce(p.proconfig, '{}'))) <> 2 then
      v := v || '没有3秒锁 ';
    end if;
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure('svc.svc_card_remind_targets()') and p.provolatile = 's') then
      v := v || 'targets不是stable ';
    end if;
    if exists (select 1
                 from unnest(array['svc.svc_card_remind_targets()', 'svc.svc_card_remind_reserve(uuid,date,jsonb)',
                                   'svc.svc_card_remind_release(uuid,date)']) f(sig),
                      unnest(array['anon', 'authenticated']) r(rl)
                where has_function_privilege(r.rl, f.sig, 'execute')) then
      v := v || '开放给一般用户 ';
    end if;
    if exists (select 1
                 from unnest(array['svc.svc_card_remind_targets()', 'svc.svc_card_remind_reserve(uuid,date,jsonb)',
                                   'svc.svc_card_remind_release(uuid,date)']) f(sig)
                where not has_function_privilege('service_role', f.sig, 'execute')) then
      v := v || 'service_role不能用 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('CR0 结构／权限不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('CR0:' || sqlerrm));
  end;

  -- CR1. targets（只挑测试用户来看）：A 出现刚好一列——telegram_id 是数字、只有 ka1、ka2、ka5 三张
  --      （ka3 没到期日、ka4 删掉了），每张刚好那 8 栏、start_on 是 'YYYY-MM-DD' 字串；
  --      B（没连 Telegram）、C（连了，但没有该提醒的卡）、D、E 都不出现
  total := total + 1;
  begin
    v := '';
    select count(*) filter (where t.x->>'user_id' = a::text),
           count(*) filter (where t.x->>'user_id' in (b::text, c::text, d::text, e::text))
      into n, n2 from svc.svc_card_remind_targets() as t(x);
    select t.x into j from svc.svc_card_remind_targets() as t(x) where t.x->>'user_id' = a::text;
    if n <> 1 or n2 <> 0 then
      v := v || format('出现的人不对(A %s 列、其他测试用户 %s 列) ', n, n2);
    end if;
    if (j->>'telegram_id')::bigint is distinct from ta or jsonb_typeof(j->'telegram_id') is distinct from 'number' then
      v := v || 'telegram_id不对 ';
    end if;
    if (select array_agg(k order by k collate "C") from jsonb_object_keys(j) k)
       is distinct from array['cards', 'telegram_id', 'user_id'] then
      v := v || '外层栏位不对 ';
    end if;
    if (select array_agg(q->>'id' order by (q->>'id') collate "C") from jsonb_array_elements(j->'cards') q)
       is distinct from array[ka1::text, ka2::text, ka5::text] then
      v := v || '卡片不对 ';
    end if;
    if exists (select 1 from jsonb_array_elements(j->'cards') q
                where (select array_agg(k order by k collate "C") from jsonb_object_keys(q) k)
                      is distinct from array['due_day', 'due_kind', 'due_month', 'id', 'name', 'paid_through', 'start_on', 'type']) then
      v := v || '卡片栏位不是那8栏 ';
    end if;
    if not exists (select 1 from jsonb_array_elements(j->'cards') q
                    where q->>'id' = ka1::text and q->>'name' = '假卡甲' and q->>'type' = '信用卡' and q->>'due_kind' = 'monthly'
                      and q->'due_month' = 'null'::jsonb and (q->>'due_day')::int = 15 and q->>'paid_through' = '2026-11'
                      and jsonb_typeof(q->'start_on') = 'string' and q->>'start_on' = '2026-12-01')
       or not exists (select 1 from jsonb_array_elements(j->'cards') q
                       where q->>'id' = ka2::text and q->>'due_kind' = 'yearly' and (q->>'due_month')::int = 3
                         and (q->>'due_day')::int = 31 and q->>'paid_through' = '' and q->>'start_on' = '2026-01-10') then
      v := v || '卡片内容不对 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('CR1 targets不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('CR1:' || sqlerrm));
  end;

  -- CR2. 第一次登记（d1，故意倒着给）：回登记进去的两项、照到期日排；表里 A 在 d1 有两列。
  --      同一天第二次（换别的项目）→ 回 []、A 一列都没多（一天最多一则）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_card_remind_reserve(a, d1, jsonb_build_array(
           jsonb_build_object('card_id', ka5, 'period', '2026-12', 'kind', 'pre3', 'due_on', '2026-12-18'),
           jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'today', 'due_on', '2026-12-15')));
    if j is distinct from jsonb_build_array(
         jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'today', 'due_on', '2026-12-15'),
         jsonb_build_object('card_id', ka5, 'period', '2026-12', 'kind', 'pre3', 'due_on', '2026-12-18')) then
      v := v || '第一次回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    select count(*) into n from private.card_remind_sends s where s.user_id = a and s.sent_on = d1;
    j2 := svc.svc_card_remind_reserve(a, d1, jsonb_build_array(
            jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'over1', 'due_on', '2026-12-15')));
    select count(*) into n2 from private.card_remind_sends s where s.user_id = a;
    if n <> 2 or j2 is distinct from '[]'::jsonb or n2 <> 2 then
      v := v || format('第二次不对(第一次后 %s 列、第二次回传 %s、之后共 %s 列) ', n, coalesce(j2::text, 'null'), n2);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('CR2 同一天登记不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('CR2:' || sqlerrm));
  end;

  -- CR3. 部分已发过（d2）：ka1 今天到期那项 d1 已登记过 → 跳过；昨天到期那项是新的 → 只回它；A 在 d2 一列、d1 还是两列
  total := total + 1;
  begin
    v := '';
    j := svc.svc_card_remind_reserve(a, d2, jsonb_build_array(
           jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'today', 'due_on', '2026-12-15'),
           jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'over1', 'due_on', '2026-12-15')));
    select count(*) into n from private.card_remind_sends s where s.user_id = a and s.sent_on = d2;
    select count(*) into n2 from private.card_remind_sends s where s.user_id = a and s.sent_on = d1;
    if j is distinct from jsonb_build_array(jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'over1', 'due_on', '2026-12-15')) then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    if n <> 1 or n2 <> 2 then
      v := v || format('列数不对(d2 %s 列、d1 %s 列) ', n, n2);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('CR3 部分已发过不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('CR3:' || sqlerrm));
  end;

  -- CR4. 改了到期日（d3）：ka1 同一期、同一种（today），到期日从 15 号改成 17 号 → 能再登记；这一项现在有两列（15、17 号）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_card_remind_reserve(a, d3, jsonb_build_array(
           jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'today', 'due_on', '2026-12-17')));
    select count(*) into n from private.card_remind_sends s
     where s.user_id = a and s.card_id = ka1 and s.period = '2026-12' and s.kind = 'today';
    if jsonb_array_length(j) is distinct from 1 or n <> 2 or j->0->>'due_on' is distinct from '2026-12-17' then
      v := v || format('回传 %s、这一项 %s 列 ', coalesce(j::text, 'null'), n);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('CR4 改了到期日不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('CR4:' || sqlerrm));
  end;

  -- CR5. 别人同一天不受影响：A 在 d1 已登记过，B 在 d1 照样登记得进去；A 的列数没变
  total := total + 1;
  begin
    v := '';
    select count(*) into n2 from private.card_remind_sends s where s.user_id = a;
    j := svc.svc_card_remind_reserve(b, d1, jsonb_build_array(
           jsonb_build_object('card_id', kb1, 'period', '2026-12', 'kind', 'pre3', 'due_on', '2026-12-18')));
    select count(*) into n from private.card_remind_sends s where s.user_id = b and s.sent_on = d1;
    select count(*) into n3 from private.card_remind_sends s where s.user_id = a;
    if j is distinct from jsonb_build_array(jsonb_build_object('card_id', kb1, 'period', '2026-12', 'kind', 'pre3', 'due_on', '2026-12-18')) then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    if n <> 1 or n3 <> n2 then
      v := v || format('列数不对(B 在 d1 %s 列、A %s → %s 列) ', n, n2, n3);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('CR5 别人同一天不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('CR5:' || sqlerrm));
  end;

  -- CR6. release（A、d1）：只删 A 在 d1 的两列；A 的 d2、d3 各一列与 B 在 d1 的那列都还在；
  --      之后 A 在 d1 再登记同样两项 → 两项都回来（让 12:00 能补发）
  total := total + 1;
  begin
    v := '';
    select count(*) into n4 from private.card_remind_sends s where s.user_id = a and s.sent_on = d1;
    perform svc.svc_card_remind_release(a, d1);
    select count(*) into n from private.card_remind_sends s where s.user_id = a and s.sent_on = d1;
    select count(*) into n2 from private.card_remind_sends s where s.user_id = a and s.sent_on in (d2, d3);
    select count(*) into n3 from private.card_remind_sends s where s.user_id = b and s.sent_on = d1;
    j := svc.svc_card_remind_reserve(a, d1, jsonb_build_array(
           jsonb_build_object('card_id', ka5, 'period', '2026-12', 'kind', 'pre3', 'due_on', '2026-12-18'),
           jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'today', 'due_on', '2026-12-15')));
    if n4 <> 2 or n <> 0 or n2 <> 2 or n3 <> 1 or jsonb_array_length(j) is distinct from 2 then
      v := v || format('撤回前 %s 列、撤回后 %s 列、A 别天 %s 列、B %s 列、再登记回传 %s ', n4, n, n2, n3, coalesce(j::text, 'null'));
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('CR6 release不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('CR6:' || sqlerrm));
  end;

  -- CR7. 空阵列（C、d1）：回 []、一列都不登记；那天还算没发过 → 同一天再给一项照样登记得进去
  --      （只测登记表本身，不管 kc2 是删掉的卡：要不要发由 Edge Function 看 targets 决定）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_card_remind_reserve(c, d1, '[]'::jsonb);
    select count(*) into n from private.card_remind_sends s where s.user_id = c;
    j2 := svc.svc_card_remind_reserve(c, d1, jsonb_build_array(
            jsonb_build_object('card_id', kc2, 'period', '2026-12', 'kind', 'over1', 'due_on', '2026-12-14')));
    if j is distinct from '[]'::jsonb or n <> 0 or jsonb_array_length(j2) is distinct from 1 then
      v := v || format('空阵列回传 %s、登记了 %s 列、之后回传 %s ', coalesce(j::text, 'null'), n, coalesce(j2::text, 'null'));
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('CR7 空阵列不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('CR7:' || sqlerrm));
  end;

  -- CR8. 参数不合格（D、d1）13 种 → 一律报错：12 种是 raise「参数不合格」（sqlstate P0001），
  --      格式对但没有这一天（2026-02-30）是 Postgres 自己的 datetime_field_overflow；
  --      前一项对、后一项不对的阵列也要整个报错（不默默略过）；D 一列都没登记
  total := total + 1;
  begin
    v := '';
    begin
      perform svc.svc_card_remind_reserve(null, d1, '[]'::jsonb);
      v := v || 'user空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || 'user空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, null, '[]'::jsonb);
      v := v || '日期空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '日期空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, null);
      v := v || 'items空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || 'items空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, '{}'::jsonb);
      v := v || 'items是物件没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || 'items是物件错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, '"x"'::jsonb);
      v := v || 'items是字串没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || 'items是字串错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, '[1]'::jsonb);
      v := v || '项目不是物件没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '项目不是物件错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, jsonb_build_array(
                jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'today', 'due_on', '2026-12-15'),
                jsonb_build_object('card_id', ka5, 'period', '2026-12', 'kind', 'pre2', 'due_on', '2026-12-18')));
      v := v || '混了一项kind不对没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '混了一项kind不对错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, jsonb_build_array(
                jsonb_build_object('card_id', ka1, 'period', '2026-12', 'due_on', '2026-12-15')));
      v := v || '没有kind没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '没有kind错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, jsonb_build_array(
                jsonb_build_object('card_id', ka1, 'period', '2026-13', 'kind', 'today', 'due_on', '2026-12-15')));
      v := v || '期代号13月没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '期代号13月错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, jsonb_build_array(
                jsonb_build_object('card_id', ka1, 'period', '', 'kind', 'today', 'due_on', '2026-12-15')));
      v := v || '期代号空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '期代号空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, jsonb_build_array(
                jsonb_build_object('card_id', ka1, 'period', '2026-12', 'kind', 'today', 'due_on', '2026/12/15')));
      v := v || '到期日斜线没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '到期日斜线错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, jsonb_build_array(
                jsonb_build_object('card_id', 'abc', 'period', '2026-12', 'kind', 'today', 'due_on', '2026-12-15')));
      v := v || '卡片编号不是uuid没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '卡片编号不是uuid错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_card_remind_reserve(d, d1, jsonb_build_array(
                jsonb_build_object('card_id', ka1, 'period', '2026-02', 'kind', 'today', 'due_on', '2026-02-30')));
      v := v || '二月三十号没挡 ';
    exception when datetime_field_overflow then null;
    end;
    select count(*) into n from private.card_remind_sends s where s.user_id = d;
    if v = '' and n = 0 then pass := pass + 1;
    else fails := array_append(fails, format('CR8 参数检查不对:%s（D 登记了 %s 列）', v, n)); end if;
  exception when others then fails := array_append(fails, ('CR8:' || sqlerrm));
  end;

  -- CR9. 顺便删旧列（只删这个人的）：E 有 d1−61 与 d1−60 各一列、B 有 d1−61 一列；
  --      E 在 d1 登记 → E 的 d1−61 删掉（早于 60 天）、E 的 d1−60 留着（刚好 60 天不算早于）、B 的 d1−61 留着（别人的不碰）
  total := total + 1;
  begin
    v := '';
    insert into private.card_remind_sends (user_id, card_id, period, kind, due_on, sent_on)
    values (e, ke1, '2026-10', 'today', '2026-10-15', d1 - 61),
           (e, ke1, '2026-10', 'over1', '2026-10-15', d1 - 60),
           (b, kb1, '2026-10', 'pre3', '2026-10-18', d1 - 61);
    j := svc.svc_card_remind_reserve(e, d1, jsonb_build_array(
           jsonb_build_object('card_id', ke1, 'period', '2026-12', 'kind', 'today', 'due_on', '2026-12-15')));
    select count(*) into n from private.card_remind_sends s where s.user_id = e and s.sent_on = d1 - 61;
    select count(*) into n2 from private.card_remind_sends s where s.user_id = e and s.sent_on = d1 - 60;
    select count(*) into n3 from private.card_remind_sends s where s.user_id = b and s.sent_on = d1 - 61;
    if jsonb_array_length(j) is distinct from 1 or n <> 0 or n2 <> 1 or n3 <> 1 then
      v := v || format('回传 %s；E 早于60天 %s 列、刚好60天 %s 列；B 早于60天 %s 列 ', coalesce(j::text, 'null'), n, n2, n3);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('CR9 清旧列不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('CR9:' || sqlerrm));
  end;

  -- CR10. 未登录（anon）、一般登录的人（A 自己）：叫 3 个函数、读登记表一律没有权限（只认 insufficient_privilege）；
  --       release 没被执行到（A 在 d1 还是两列）
  total := total + 1;
  begin
    v := '';
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    perform set_config('role', 'anon', true);
    begin
      perform svc.svc_card_remind_targets(); v := v || '未登录叫得到targets ';
    exception when insufficient_privilege then null;
    end;
    begin
      perform svc.svc_card_remind_reserve(a, d3, '[]'::jsonb); v := v || '未登录叫得到reserve ';
    exception when insufficient_privilege then null;
    end;
    begin
      perform svc.svc_card_remind_release(a, d1); v := v || '未登录叫得到release ';
    exception when insufficient_privilege then null;
    end;
    begin
      select count(*) into n from private.card_remind_sends; v := v || '未登录读得到登记表 ';
    exception when insufficient_privilege then null;
    end;
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    begin
      perform svc.svc_card_remind_targets(); v := v || '登录的人叫得到targets ';
    exception when insufficient_privilege then null;
    end;
    begin
      perform svc.svc_card_remind_reserve(a, d3, '[]'::jsonb); v := v || '登录的人叫得到reserve ';
    exception when insufficient_privilege then null;
    end;
    begin
      perform svc.svc_card_remind_release(a, d1); v := v || '登录的人叫得到release ';
    exception when insufficient_privilege then null;
    end;
    begin
      select count(*) into n from private.card_remind_sends; v := v || '登录的人读得到登记表 ';
    exception when insufficient_privilege then null;
    end;
    perform set_config('role', 'postgres', true);
    select count(*) into n from private.card_remind_sends s where s.user_id = a and s.sent_on = d1;
    if v = '' and n = 2 then pass := pass + 1;
    else fails := array_append(fails, format('CR10 一般用户碰得到:%s（A 在 d1 剩 %s 列）', v, n)); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('CR10:' || sqlerrm));
  end;

  -- CR11. 删号：auth.users 那列删掉 → 那个人的登记列跟着删（on delete cascade）；别人的不受影响
  total := total + 1;
  begin
    select count(*) into n from private.card_remind_sends s where s.user_id = b;
    select count(*) into n3 from private.card_remind_sends s where s.user_id = a;
    delete from auth.users where id = b;
    select count(*) into n2 from private.card_remind_sends s where s.user_id = b;
    select count(*) into n4 from private.card_remind_sends s where s.user_id = a;
    if n >= 2 and n2 = 0 and n3 >= 1 and n4 = n3 then pass := pass + 1;
    else fails := array_append(fails, format('CR11 删号后登记列没跟着删（删前 %s 列、删后 %s 列；A 的 %s → %s 列）', n, n2, n3, n4)); end if;
  exception when others then fails := array_append(fails, ('CR11:' || sqlerrm));
  end;

  -- CR12. App 的用户身份读不到放密钥的表（用户 2026-12-11 要求）：anon、authenticated × vault.secrets、vault.decrypted_secrets，
  --       「读得到」＝ vault schema 有 USAGE 而且表有 SELECT；四个组合都要读不到才通过。
  --       只查权限布尔值、绝不读 Vault 内容；表不在（to_regclass 是 null）→ 这项失败。失败讯息只写身份名与表名。
  --       不切身份、不碰测试资料，所以放在 CR11 删号之后也没关系。
  total := total + 1;
  begin
    v := '';
    if to_regclass('vault.secrets') is null or to_regclass('vault.decrypted_secrets') is null then
      v := v || 'vault 表不在 ';
    else
      select v || coalesce(string_agg(r.rl || ' 读得到 ' || t.tb || ' ', '' order by r.rl, t.tb), '') into v
        from unnest(array['anon', 'authenticated']) r(rl),
             unnest(array['vault.secrets', 'vault.decrypted_secrets']) t(tb)
       where has_schema_privilege(r.rl, 'vault', 'USAGE') and has_table_privilege(r.rl, t.tb, 'SELECT');
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('CR12 Vault 权限不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('CR12:' || sqlerrm));
  end;

  raise exception 'VERIFY card-remind: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
