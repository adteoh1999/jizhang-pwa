-- 记账 App · 10 TNG 充值失败找话费（svc.svc_auto_topup_tx）的检查
--   AT0 结构与权限；AT1 48 小时内多笔 → 取最新；AT2 先问后按［要记］（svc_bot_confirm＋auto_mark 补 via）的那笔也找得到；
--   AT3 最新一笔删了、旧一笔还在 → 回旧的；AT4 48 小时边界（47 小时 59 分找得到、49 小时找不到）；
--   AT5 只差一个条件的（删了的、别人的、别的金额、别的备注、不是 bot 记的、via 不是 tng、收入）→ null；AT6 参数不合格 → 报错
-- 用法：先跑过 10-auto-topup.sql，再 supabase db query --remote -f supabase/sql/verify-auto-topup.sql --yes（或贴到 SQL Editor 按 Run）。
--       预演：把 10-auto-topup.sql 的内容（拿掉 begin; 与 commit;）接在这一段前面，包在同一个交易里跑，最后整个撤回。
-- 结果：一定会出现一个「错误」，内容是 VERIFY auto-topup: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、Telegram 连接、问句、账会全部自动撤回，不留垃圾。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 测试用 user id、账目 id 用 …000000000e01 起的假号段；Telegram id 用假的 5000001011；邮箱一律假网域 @test.invalid。备注一律假的。
-- 整段在同一个交易里跑，now() 从头到尾是同一个时间：账的 created_at 直接写成 now() 减几小时（lww_guard 不动 created_at）。

do $$
declare
  ua uuid := '00000000-0000-4000-8000-000000000e01';  -- 主角（AT1、AT5）
  ub uuid := '00000000-0000-4000-8000-000000000e02';  -- 别人（AT5）
  uc uuid := '00000000-0000-4000-8000-000000000e03';  -- 先问后按［要记］（AT2）
  ud uuid := '00000000-0000-4000-8000-000000000e04';  -- 最新一笔删了（AT3）
  ue uuid := '00000000-0000-4000-8000-000000000e05';  -- 48 小时边界（AT4）
  tc bigint := 5000001011;                            -- uc 的假 Telegram id
  t1 uuid := '00000000-0000-4000-8000-000000000e11';  -- ua 3 小时前
  t2 uuid := '00000000-0000-4000-8000-000000000e12';  -- ua 1 小时前（最新）
  pc uuid := '00000000-0000-4000-8000-000000000e21';  -- uc 的问句（按［要记］后就是账目 id）
  d1 uuid := '00000000-0000-4000-8000-000000000e31';  -- ud 3 小时前（没删）
  d2 uuid := '00000000-0000-4000-8000-000000000e32';  -- ud 1 小时前（最新、删了）
  e1 uuid := '00000000-0000-4000-8000-000000000e41';  -- ue 47 小时 59 分前
  e2 uuid := '00000000-0000-4000-8000-000000000e42';  -- ue 49 小时前
  x1 uuid := '00000000-0000-4000-8000-000000000e51';  -- ua 删了的
  x3 uuid := '00000000-0000-4000-8000-000000000e53';  -- ua 别的备注
  x4 uuid := '00000000-0000-4000-8000-000000000e54';  -- ua 不是 bot 记的（manual）
  x5 uuid := '00000000-0000-4000-8000-000000000e55';  -- ua via applepay
  x6 uuid := '00000000-0000-4000-8000-000000000e56';  -- ua via null（一般 bot 记的）
  x7 uuid := '00000000-0000-4000-8000-000000000e57';  -- ua 收入
  xb uuid := '00000000-0000-4000-8000-000000000e58';  -- ub 自己的（AT5「别人的」）
  nt text := '话费充值';
  d  date := current_date;
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  ok boolean;
  v  text;
  j  jsonb;
  j2 jsonb;
begin
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data)
  values ('00000000-0000-0000-0000-000000000000', ua, 'authenticated', 'authenticated', 'uatopup@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ub, 'authenticated', 'authenticated', 'ubtopup@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uc, 'authenticated', 'authenticated', 'uctopup@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ud, 'authenticated', 'authenticated', 'udtopup@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ue, 'authenticated', 'authenticated', 'uetopup@test.invalid', '{"kind":"email"}');
  insert into private.telegram_links (telegram_id, user_id, kind) values (tc, uc, 'email');
  -- 原本就有的账（直接写，跟 svc_auto_record 自动记的一样：source 'bot'、via 'tng'）。
  -- AT5 的每一笔都只差一个条件（其他条件都对），拿掉那个条件的话就会被找到
  insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via, deleted)
  values (ua, t1, 'expense', 5000, 'auto_tng', d, nt, now() - interval '3 hours', now(), 'bot', 'tng', false),
         (ua, t2, 'expense', 5000, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (ud, d1, 'expense', 5000, 'auto_tng', d, nt, now() - interval '3 hours', now(), 'bot', 'tng', false),
         (ud, d2, 'expense', 5000, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'tng', true),
         (ue, e1, 'expense', 5401, 'auto_tng', d, nt, now() - interval '47 hours 59 minutes', now(), 'bot', 'tng', false),
         (ue, e2, 'expense', 5402, 'auto_tng', d, nt, now() - interval '49 hours', now(), 'bot', 'tng', false),
         (ua, x1, 'expense', 5101, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'tng', true),
         (ub, xb, 'expense', 5102, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (ua, x3, 'expense', 5103, 'auto_tng', d, '假备注', now() - interval '1 hour', now(), 'bot', 'tng', false),
         (ua, x4, 'expense', 5104, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'manual', 'tng', false),
         (ua, x5, 'expense', 5105, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'applepay', false),
         (ua, x6, 'expense', 5106, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', null, false),
         (ua, x7, 'income', 5107, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'tng', false);

  -- AT0. 结构与权限：definer、stable、search_path = ''；anon／authenticated 不能执行、service_role 能
  total := total + 1;
  begin
    v := '';
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure('svc.svc_auto_topup_tx(uuid,bigint,text)')
                    and p.prosecdef and p.provolatile = 's' and 'search_path=""' = any(coalesce(p.proconfig, '{}'))) then
      v := v || '函数设定 ';
    end if;
    if has_function_privilege('anon', 'svc.svc_auto_topup_tx(uuid,bigint,text)', 'execute')
       or has_function_privilege('authenticated', 'svc.svc_auto_topup_tx(uuid,bigint,text)', 'execute') then
      v := v || '开放给一般用户 ';
    end if;
    if not has_function_privilege('service_role', 'svc.svc_auto_topup_tx(uuid,bigint,text)', 'execute') then
      v := v || 'service_role不能用 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT0 结构／权限不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT0:' || sqlerrm));
  end;

  -- AT1. 48 小时内有两笔（3 小时前、1 小时前）→ 回最新那笔，内容＝private.bot_tx_json（Edge 的 anTxOk 要的栏位都在）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_topup_tx(ua, 5000, nt);
    if j is distinct from private.bot_tx_json(ua, t2) or j->>'id' is distinct from t2::text then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    if j is null or not (j ?& array['id', 'kind', 'amount_minor', 'category_id', 'occurred_on', 'note', 'deleted'])
       or j->>'deleted' is distinct from 'false' or j->>'note' is distinct from nt then
      v := v || '栏位不对 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT1 取最新不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT1:' || sqlerrm));
  end;

  -- AT2. 先问后按［要记］：auto_asks (uc, pc, 'tng')＋bot_pending → 现有 svc_bot_confirm 写账（source 'bot'、不填 via）
  --      → auto_mark 触发器补 via 'tng' → 这一笔也找得到
  total := total + 1;
  begin
    v := '';
    insert into private.auto_asks (user_id, pending_id, via) values (uc, pc, 'tng');
    insert into private.bot_pending (id, user_id, telegram_id, reason, kind, amount_minor, category_id, occurred_on, note)
    values (pc, uc, tc, 'big', 'expense', 5200, 'auto_tng', d, nt);
    j2 := svc.svc_bot_confirm(tc, pc);
    if j2->>'status' is distinct from 'recorded' then
      v := v || '确认回传=' || coalesce(j2::text, 'null') || ' ';
    end if;
    if not exists (select 1 from public.transactions t where t.user_id = uc and t.id = pc and t.source = 'bot')
       or exists (select 1 from public.transactions t where t.user_id = uc and t.id = pc and t.via is distinct from 'tng') then
      v := v || '确认后的账不是 bot＋tng ';
    end if;
    j := svc.svc_auto_topup_tx(uc, 5200, nt);
    if j->>'id' is distinct from pc::text then
      v := v || '找不到确认的那笔:' || coalesce(j::text, 'null') || ' ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT2 确认的那笔不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT2:' || sqlerrm));
  end;

  -- AT3. 最新一笔（1 小时前）删了、旧一笔（3 小时前）还在 → 回旧的那笔
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_topup_tx(ud, 5000, nt);
    if j is distinct from private.bot_tx_json(ud, d1) or j->>'id' is distinct from d1::text then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT3 删了最新那笔不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT3:' || sqlerrm));
  end;

  -- AT4. 48 小时边界：47 小时 59 分前的找得到、49 小时前的找不到（两笔金额不同，各查各的）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_topup_tx(ue, 5401, nt);
    if j->>'id' is distinct from e1::text then
      v := v || '47小时59分找不到:' || coalesce(j::text, 'null') || ' ';
    end if;
    j := svc.svc_auto_topup_tx(ue, 5402, nt);
    if j is not null then
      v := v || '49小时还找得到 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT4 48 小时边界不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT4:' || sqlerrm));
  end;

  -- AT5. 只差一个条件的 → 一律 null；对照：别人自己叫找得到自己的那笔
  total := total + 1;
  begin
    v := '';
    if exists (select 1 from public.transactions t where t.user_id = ua and t.id = x6 and t.via is not null) then
      v := v || 'x6 的 via 不是 null（资料没准备好） ';
    end if;
    if svc.svc_auto_topup_tx(ua, 5101, nt) is not null then v := v || '删了的 '; end if;
    if svc.svc_auto_topup_tx(ua, 5102, nt) is not null then v := v || '别人的 '; end if;
    if (svc.svc_auto_topup_tx(ub, 5102, nt))->>'id' is distinct from xb::text then v := v || '对照别人自己找不到 '; end if;
    if svc.svc_auto_topup_tx(ua, 5001, nt) is not null then v := v || '别的金额 '; end if;
    if svc.svc_auto_topup_tx(ua, 5103, nt) is not null then v := v || '别的备注 '; end if;
    if svc.svc_auto_topup_tx(ua, 5104, nt) is not null then v := v || '不是bot记的 '; end if;
    if svc.svc_auto_topup_tx(ua, 5105, nt) is not null then v := v || 'via是applepay '; end if;
    if svc.svc_auto_topup_tx(ua, 5106, nt) is not null then v := v || 'via是null '; end if;
    if svc.svc_auto_topup_tx(ua, 5107, nt) is not null then v := v || '收入 '; end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT5 只差一个条件不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT5:' || sqlerrm));
  end;

  -- AT6. 参数不合格（7 种）→ 一律 raise exception（sqlstate P0001、讯息有「参数」）
  total := total + 1;
  begin
    v := '';
    begin
      perform svc.svc_auto_topup_tx(null, 5000, nt);
      v := v || 'user空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || 'user空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_topup_tx(ua, null, nt);
      v := v || '金额空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '金额空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_topup_tx(ua, 0, nt);
      v := v || '金额0没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '金额0错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_topup_tx(ua, 10000000000, nt);
      v := v || '金额超过上限没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '金额超过上限错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_topup_tx(ua, 5000, null);
      v := v || '备注null没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '备注null错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_topup_tx(ua, 5000, '');
      v := v || '备注空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '备注空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_topup_tx(ua, 5000, repeat('甲', 501));
      v := v || '备注501字没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '备注501字错误不对:' || sqlerrm || ' ';
    end if;
    end;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT6 参数检查不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT6:' || sqlerrm));
  end;

  -- ======================= 结尾（之后的检查加在这一段前面） =======================
  raise exception 'VERIFY auto-topup: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
