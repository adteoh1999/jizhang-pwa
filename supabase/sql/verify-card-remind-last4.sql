-- 记账 App · 16（到期提醒加后 4 位）的检查
--   L0 函数的设定与权限；L1 哪几张给后 4 位：两张一样的才给（名称大小写不同也算、另一张没设到期日也算），
--   名称一样类型不同、另一张已经删掉、另一张没写，都照规则；L2 别人有一样的卡不算；L3 其他 8 栏跟旧的清单一模一样
-- 用法：先跑过 16-card-remind-last4.sql，再 supabase db query --remote -f supabase/sql/verify-card-remind-last4.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY card-remind-last4: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、卡片会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，就把整段讯息贴给 Claude；红字开头不是 VERIFY card-remind-last4 也请整段贴回来。
-- 清单会回线上所有该提醒的人：这里只挑两个测试用户来看，讯息也只印测试用户的东西。测试用户、卡片一律 …-000000000exx 的假号段，邮箱一律假网域 @test.invalid。

do $$
declare
  a   uuid := '00000000-0000-4000-8000-000000000e01';
  b   uuid := '00000000-0000-4000-8000-000000000e02';
  sig text := 'svc.svc_card_remind_targets2()';
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  v   text;
  j   jsonb;
  j2  jsonb;
begin
  insert into auth.users (instance_id, id, aud, role, email)
  select '00000000-0000-0000-0000-000000000000'::uuid, w.id, 'authenticated', 'authenticated', 'l4' || w.ord || '@test.invalid' from unnest(array[a, b]) with ordinality w(id, ord);
  insert into private.telegram_links (telegram_id, user_id, kind) values (5000001401, a, 'email'), (5000001402, b, 'email');
  insert into public.cards (user_id, id, kind, type, name, last4, due_kind, due_day, record_expense, start_on, updated_at, deleted)
  select w.u, ('00000000-0000-4000-8000-000000000e' || w.k)::uuid, w.kind, w.type, w.name, w.last4, case when w.day is null then 'none' else 'monthly' end, w.day, false, '2026-12-01', now(), w.gone
    from (values (a, '11', 'credit', '信用卡', '假银行甲 abc', '1111', 12, false),    -- 跟 12 一样（大小写不同），12 没设到期日
                 (a, '12', 'credit', '信用卡', '假银行甲 ABC', '2222', null, false),
                 (a, '13', 'credit', '信用卡', '假银行乙', '3333', 12, false),        -- 跟 14 名称一样、类型不同
                 (a, '14', 'debit', '借记卡', '假银行乙', '4444', 12, false),
                 (a, '15', 'credit', '信用卡', '假银行丙', '5555', 12, false),        -- 另一张已经删掉
                 (a, '16', 'credit', '信用卡', '假银行丙', '6666', 12, true),
                 (a, '17', 'credit', '信用卡', '假银行丁', '7777', 12, false),        -- 两张一样，18 没写后 4 位
                 (a, '18', 'credit', '信用卡', '假银行丁', '', 12, false),
                 (b, '21', 'credit', '信用卡', '假银行乙', '8888', 12, false)) w(u, k, kind, type, name, last4, day, gone);

  -- L0. 函数的设定、谁能叫
  total := total + 1;
  begin
    v := '';
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure(sig) and p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']) then v := v || '设定不对 '; end if;
    if has_function_privilege('anon', sig, 'execute') or has_function_privilege('authenticated', sig, 'execute') then v := v || '别人叫得到 '; end if;
    if not has_function_privilege('service_role', sig, 'execute') then v := v || 'service_role叫不到 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('L0 函数不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('L0:' || sqlerrm));
  end;

  select t.x->'cards' into j from svc.svc_card_remind_targets2() as t(x) where t.x->>'user_id' = a::text;
  select t.x->'cards' into j2 from svc.svc_card_remind_targets2() as t(x) where t.x->>'user_id' = b::text;

  -- L1. 哪几张给后 4 位
  total := total + 1;
  begin
    select string_agg(right(q->>'id', 2) || '=' || coalesce(q->>'last4', '没有这一栏'), ',' order by q->>'id') into v from jsonb_array_elements(j) q;
    if v = '11=1111,13=,14=,15=,17=7777,18=' then pass := pass + 1; else fails := array_append(fails, ('L1 给错了:' || coalesce(v, 'null'))); end if;
  exception when others then fails := array_append(fails, ('L1:' || sqlerrm));
  end;

  -- L2. 甲、乙两个人各有一张一样的：都不给
  total := total + 1;
  begin
    if jsonb_array_length(j2) = 1 and j2->0->>'last4' = '' then pass := pass + 1; else fails := array_append(fails, ('L2 别人的卡也算进去了:' || coalesce(j2->0->>'last4', 'null'))); end if;
  exception when others then fails := array_append(fails, ('L2:' || sqlerrm));
  end;

  -- L3. 拿掉 last4，跟旧的清单一模一样（栏位、值、顺序）
  total := total + 1;
  begin
    select jsonb_agg(q.val - 'last4' order by q.ord) into j2 from jsonb_array_elements(j) with ordinality q(val, ord);
    if j2 = (select t.x->'cards' from svc.svc_card_remind_targets() as t(x) where t.x->>'user_id' = a::text) then pass := pass + 1; else fails := array_append(fails, 'L3 其他栏位变了'); end if;
  exception when others then fails := array_append(fails, ('L3:' || sqlerrm));
  end;

  raise exception 'VERIFY card-remind-last4: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
