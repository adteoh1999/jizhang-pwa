-- 记账 App · 10 TNG 充值失败找话费（svc.svc_auto_topup_tx）、商家取消找那笔（svc.svc_auto_cancel_tx）、
-- 待商家接收的记号（svc.svc_auto_pending_tx）的检查（后两个是第二批 Task 16 加的）
--   AT0 三个函数的结构与权限；AT1 48 小时内多笔 → 取最新；AT2 先问后按［要记］（svc_bot_confirm＋auto_mark 补 via）的那笔也找得到；
--   AT3 最新一笔删了、旧一笔还在 → 回旧的；AT4 48 小时边界（47 小时 59 分找得到、49 小时找不到）；
--   AT5 只差一个条件的（删了的、别人的、别的金额、别的备注、不是 bot 记的、via 不是 tng、收入）→ null；AT6 参数不合格 → 报错；
--   AT7 商家取消不看备注、多笔取最新、只差一个条件的 → null；AT8 商家取消的时间窗两侧（600 秒、48 小时）；
--   AT9 商家取消：删了的、别人的 → null，同一个时间的两笔取 id 大的（topup_tx 也查）；AT10 商家取消参数不合格 → 报错；
--   AT11 待商家接收：记号和账两个都有才回那笔（只有记号、只有账、记号过期、账删了、别人的、别的备注 → null）；AT12 参数不合格 → 报错；
--   AT13 商家取消：最新一笔删了、旧一笔还在 → 回旧的（修正 M-5）；
--   AT14 待商家接收对账名（Task 16f）：备注用比对式比——结尾的点、空格（含 tab、换行）、大小写不算，中间的点照算；
--        p_note 的比对式是空的（只有点和空白）→ null（有对照账：同一个人、同金额、有记号、备注「.」）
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
  -- Task 16：商家取消（AT7–AT10）
  uf uuid := '00000000-0000-4000-8000-000000000e06';  -- 商家取消的主角
  ug uuid := '00000000-0000-4000-8000-000000000e07';  -- 商家取消的别人（AT9）
  uj uuid := '00000000-0000-4000-8000-000000000e10';  -- 同一个时间的两笔（AT9）
  c1 uuid := '00000000-0000-4000-8000-000000000e61';  -- uf 6000 3 小时前「FAKE TELCO」
  c2 uuid := '00000000-0000-4000-8000-000000000e62';  -- uf 6000 1 小时前「假商家乙」（最新）
  c3 uuid := '00000000-0000-4000-8000-000000000e63';  -- uf 6100 9 分钟前
  c4 uuid := '00000000-0000-4000-8000-000000000e64';  -- uf 6200 11 分钟前
  c5 uuid := '00000000-0000-4000-8000-000000000e65';  -- uf 6300 47 小时 59 分前
  c6 uuid := '00000000-0000-4000-8000-000000000e66';  -- uf 6400 49 小时前
  c7 uuid := '00000000-0000-4000-8000-000000000e67';  -- uf 6500 删了的
  c8 uuid := '00000000-0000-4000-8000-000000000e68';  -- ug 6600 别人的
  c9 uuid := '00000000-0000-4000-8000-000000000e69';  -- uf 6700 不是 bot 记的（manual）
  c10 uuid := '00000000-0000-4000-8000-000000000e70'; -- uf 6800 via applepay
  c11 uuid := '00000000-0000-4000-8000-000000000e71'; -- uf 6900 via null
  c12 uuid := '00000000-0000-4000-8000-000000000e72'; -- uf 7000 收入
  c13 uuid := '00000000-0000-4000-8000-000000000e73'; -- uj 7100 同一个时间（id 小）
  c14 uuid := '00000000-0000-4000-8000-000000000e74'; -- uj 7100 同一个时间（id 大）
  s1 uuid := '00000000-0000-4000-8000-000000000e75';  -- uj 7200 话费充值 同一个时间（id 小）
  s2 uuid := '00000000-0000-4000-8000-000000000e76';  -- uj 7200 话费充值 同一个时间（id 大）
  c15 uuid := '00000000-0000-4000-8000-000000000e77'; -- uf 7300 3 小时前（没删；修正 M-5 的 AT13）
  c16 uuid := '00000000-0000-4000-8000-000000000e78'; -- uf 7300 1 小时前（最新、删了）
  -- Task 16：待商家接收（AT11–AT12）
  uh uuid := '00000000-0000-4000-8000-000000000e08';  -- 待商家接收的主角
  ui uuid := '00000000-0000-4000-8000-000000000e09';  -- 待商家接收的别人
  p1 uuid := '00000000-0000-4000-8000-000000000e81';  -- uh 8000 3 小时前
  p2 uuid := '00000000-0000-4000-8000-000000000e82';  -- uh 8000 1 小时前（最新）
  p3 uuid := '00000000-0000-4000-8000-000000000e83';  -- uh 8200（只有账：记号 'fake-k-none' 没登记）
  p4 uuid := '00000000-0000-4000-8000-000000000e84';  -- uh 8300（记号 'fake-k-old' 过期）
  p5 uuid := '00000000-0000-4000-8000-000000000e85';  -- uh 8400 删了的
  p6 uuid := '00000000-0000-4000-8000-000000000e86';  -- ui 8500 别人的账
  p7 uuid := '00000000-0000-4000-8000-000000000e87';  -- uh 8600（记号 'fake-k-ui' 是别人的）
  p8 uuid := '00000000-0000-4000-8000-000000000e88';  -- uh 8700 别的备注
  p9 uuid := '00000000-0000-4000-8000-000000000e89';  -- uh 8800 49 小时前
  p10 uuid := '00000000-0000-4000-8000-000000000e90'; -- uh 8900 47 小时 59 分前
  p11 uuid := '00000000-0000-4000-8000-000000000e91'; -- uh 9000 同一个时间（id 小）
  p12 uuid := '00000000-0000-4000-8000-000000000e92'; -- uh 9000 同一个时间（id 大）
  p13 uuid := '00000000-0000-4000-8000-000000000e93'; -- uh 9100 不是 bot 记的（manual）
  -- Task 16f：待商家接收对账名（AT14；金额避开 AT11 用过的 8000–9100）
  q1 uuid := '00000000-0000-4000-8000-000000000e94';  -- uh 9500「FAKE SDN. BHD.」
  q2 uuid := '00000000-0000-4000-8000-000000000e95';  -- uh 9500「.」（对照账：比对式是空的）
  q3 uuid := '00000000-0000-4000-8000-000000000e96';  -- uh 9600 小写、多空格、结尾两个点
  q4 uuid := '00000000-0000-4000-8000-000000000e97';  -- uh 9700 备注里有 tab、CR、LF
  kt text := 'FAKE TELCO';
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
         ('00000000-0000-0000-0000-000000000000', ue, 'authenticated', 'authenticated', 'uetopup@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uf, 'authenticated', 'authenticated', 'uftopup@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ug, 'authenticated', 'authenticated', 'ugtopup@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uh, 'authenticated', 'authenticated', 'uhtopup@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', ui, 'authenticated', 'authenticated', 'uitopup@test.invalid', '{"kind":"email"}'),
         ('00000000-0000-0000-0000-000000000000', uj, 'authenticated', 'authenticated', 'ujtopup@test.invalid', '{"kind":"email"}');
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
  -- Task 16：商家取消（AT7–AT9）、待商家接收（AT11；Task 16f 的 AT14 接在最后四笔）的账。同样每一笔只差一个条件；
  -- 48 小时边界两侧写成 2879 分钟（47 小时 59 分）、2940 分钟（49 小时），跟上面 AT4 的写法分开
  insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via, deleted)
  values (uf, c1, 'expense', 6000, 'auto_tng', d, kt, now() - interval '3 hours', now(), 'bot', 'tng', false),
         (uf, c2, 'expense', 6000, 'auto_tng', d, '假商家乙', now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uf, c3, 'expense', 6100, 'auto_tng', d, kt, now() - interval '9 minutes', now(), 'bot', 'tng', false),
         (uf, c4, 'expense', 6200, 'auto_tng', d, kt, now() - interval '11 minutes', now(), 'bot', 'tng', false),
         (uf, c5, 'expense', 6300, 'auto_tng', d, kt, now() - interval '2879 minutes', now(), 'bot', 'tng', false),
         (uf, c6, 'expense', 6400, 'auto_tng', d, kt, now() - interval '2940 minutes', now(), 'bot', 'tng', false),
         (uf, c7, 'expense', 6500, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', true),
         (ug, c8, 'expense', 6600, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uf, c9, 'expense', 6700, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'manual', 'tng', false),
         (uf, c10, 'expense', 6800, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'applepay', false),
         (uf, c11, 'expense', 6900, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', null, false),
         (uf, c12, 'income', 7000, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uj, c13, 'expense', 7100, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uj, c14, 'expense', 7100, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uj, s1, 'expense', 7200, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uj, s2, 'expense', 7200, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uf, c15, 'expense', 7300, 'auto_tng', d, kt, now() - interval '3 hours', now(), 'bot', 'tng', false),
         (uf, c16, 'expense', 7300, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', true),
         (uh, p1, 'expense', 8000, 'auto_tng', d, kt, now() - interval '3 hours', now(), 'bot', 'tng', false),
         (uh, p2, 'expense', 8000, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, p3, 'expense', 8200, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, p4, 'expense', 8300, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, p5, 'expense', 8400, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', true),
         (ui, p6, 'expense', 8500, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, p7, 'expense', 8600, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, p8, 'expense', 8700, 'auto_tng', d, '假商家乙', now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, p9, 'expense', 8800, 'auto_tng', d, kt, now() - interval '2940 minutes', now(), 'bot', 'tng', false),
         (uh, p10, 'expense', 8900, 'auto_tng', d, kt, now() - interval '2879 minutes', now(), 'bot', 'tng', false),
         (uh, p11, 'expense', 9000, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, p12, 'expense', 9000, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, p13, 'expense', 9100, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'manual', 'tng', false),
         (uh, q1, 'expense', 9500, 'auto_tng', d, 'FAKE SDN. BHD.', now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, q2, 'expense', 9500, 'auto_tng', d, '.', now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, q3, 'expense', 9600, 'auto_tng', d, 'fake  sdn.bhd..', now() - interval '1 hour', now(), 'bot', 'tng', false),
         (uh, q4, 'expense', 9700, 'auto_tng', d, 'FAKE' || chr(9) || 'SDN.' || chr(13) || chr(10) || 'BHD.', now() - interval '1 hour', now(), 'bot', 'tng', false);
  -- 待商家接收的记号（auto-notify 平常用 svc_auto_claim 登记；这里直接写，at 才能设成过去的时间）。
  -- 只有账的那项（8200）用一个没登记的记号，所以那个记号整个档只在 AT11 出现一次
  insert into private.auto_recent (user_id, hash, at)
  values (uh, 'fake-k-both', now() - interval '1 hour'),
         (uh, 'fake-k-only', now() - interval '1 hour'),
         (uh, 'fake-k-old', now() - interval '2940 minutes'),
         (ui, 'fake-k-ui', now() - interval '1 hour');

  -- AT0. 结构与权限（三个函数各查一次）：definer、stable、search_path = ''；anon／authenticated 不能执行、service_role 能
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
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure('svc.svc_auto_cancel_tx(uuid,bigint,integer)')
                    and p.prosecdef and p.provolatile = 's' and 'search_path=""' = any(coalesce(p.proconfig, '{}'))) then
      v := v || 'cancel函数设定 ';
    end if;
    if has_function_privilege('anon', 'svc.svc_auto_cancel_tx(uuid,bigint,integer)', 'execute')
       or has_function_privilege('authenticated', 'svc.svc_auto_cancel_tx(uuid,bigint,integer)', 'execute') then
      v := v || 'cancel开放给一般用户 ';
    end if;
    if not has_function_privilege('service_role', 'svc.svc_auto_cancel_tx(uuid,bigint,integer)', 'execute') then
      v := v || 'cancel的service_role不能用 ';
    end if;
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure('svc.svc_auto_pending_tx(uuid,text,bigint,text)')
                    and p.prosecdef and p.provolatile = 's' and 'search_path=""' = any(coalesce(p.proconfig, '{}'))) then
      v := v || 'pending函数设定 ';
    end if;
    if has_function_privilege('anon', 'svc.svc_auto_pending_tx(uuid,text,bigint,text)', 'execute')
       or has_function_privilege('authenticated', 'svc.svc_auto_pending_tx(uuid,text,bigint,text)', 'execute') then
      v := v || 'pending开放给一般用户 ';
    end if;
    if not has_function_privilege('service_role', 'svc.svc_auto_pending_tx(uuid,text,bigint,text)', 'execute') then
      v := v || 'pending的service_role不能用 ';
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

  -- AT7. 商家取消（svc_auto_cancel_tx）不看备注：6000 有两笔、备注不同（3 小时前 kt、1 小时前「假商家乙」）→ 回最新那笔；
  --      只差一个条件的（不是 bot 记的、via applepay、via null、收入、没有这个金额）→ 一律 null
  total := total + 1;
  begin
    v := '';
    if exists (select 1 from public.transactions t where t.user_id = uf and t.id = c11 and t.via is not null) then
      v := v || 'c11 的 via 不是 null（资料没准备好） ';
    end if;
    j := svc.svc_auto_cancel_tx(uf, 6000, 172800);
    if j is distinct from private.bot_tx_json(uf, c2) or j->>'id' is distinct from c2::text then
      v := v || '不看备注取最新不对:' || coalesce(j::text, 'null') || ' ';
    end if;
    if svc.svc_auto_cancel_tx(uf, 6700, 172800) is not null then v := v || '不是bot记的 '; end if;
    if svc.svc_auto_cancel_tx(uf, 6800, 172800) is not null then v := v || 'via是applepay '; end if;
    if svc.svc_auto_cancel_tx(uf, 6900, 172800) is not null then v := v || 'via是null '; end if;
    if svc.svc_auto_cancel_tx(uf, 7000, 172800) is not null then v := v || '收入 '; end if;
    if svc.svc_auto_cancel_tx(uf, 5999, 172800) is not null then v := v || '别的金额 '; end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT7 商家取消找那笔不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT7:' || sqlerrm));
  end;

  -- AT8. 商家取消的时间窗两侧：600 秒（9 分钟前找得到；11 分钟前、1 小时前找不到）；
  --      172800 秒（11 分钟前、47 小时 59 分前找得到；49 小时前找不到）
  total := total + 1;
  begin
    v := '';
    if (svc.svc_auto_cancel_tx(uf, 6100, 600))->>'id' is distinct from c3::text then v := v || '600秒内9分钟找不到 '; end if;
    if svc.svc_auto_cancel_tx(uf, 6200, 600) is not null then v := v || '600秒内11分钟还找得到 '; end if;
    if svc.svc_auto_cancel_tx(uf, 6000, 600) is not null then v := v || '600秒内1小时还找得到 '; end if;
    if (svc.svc_auto_cancel_tx(uf, 6200, 172800))->>'id' is distinct from c4::text then v := v || '48小时内11分钟找不到 '; end if;
    if (svc.svc_auto_cancel_tx(uf, 6300, 172800))->>'id' is distinct from c5::text then v := v || '47小时59分找不到 '; end if;
    if svc.svc_auto_cancel_tx(uf, 6400, 172800) is not null then v := v || '49小时还找得到 '; end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT8 商家取消时间窗不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT8:' || sqlerrm));
  end;

  -- AT9. 商家取消：删了的、别人的 → null（对照：别人自己叫找得到自己的那笔）；
  --      同一个时间的两笔取 id 大的（cancel_tx 与 topup_tx 都查；先确认两笔的时间真的相同）
  total := total + 1;
  begin
    v := '';
    if (select t.created_at from public.transactions t where t.user_id = uj and t.id = c13)
       is distinct from (select t.created_at from public.transactions t where t.user_id = uj and t.id = c14)
       or (select count(distinct t.created_at) from public.transactions t where t.user_id = uj and t.id in (s1, s2)) <> 1 then
      v := v || '同时间的两笔时间不同（资料没准备好） ';
    end if;
    if svc.svc_auto_cancel_tx(uf, 6500, 172800) is not null then v := v || '删了的 '; end if;
    if svc.svc_auto_cancel_tx(uf, 6600, 172800) is not null then v := v || '别人的 '; end if;
    if (svc.svc_auto_cancel_tx(ug, 6600, 172800))->>'id' is distinct from c8::text then v := v || '对照别人自己找不到 '; end if;
    j := svc.svc_auto_cancel_tx(uj, 7100, 172800);
    if j->>'id' is distinct from c14::text then v := v || 'cancel同时间没取id大的:' || coalesce(j::text, 'null') || ' '; end if;
    j := svc.svc_auto_topup_tx(uj, 7200, nt);
    if j->>'id' is distinct from s2::text then v := v || 'topup同时间没取id大的:' || coalesce(j::text, 'null') || ' '; end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT9 删了的／别人的／同时间不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT9:' || sqlerrm));
  end;

  -- AT10. 商家取消参数不合格（7 种）→ 一律 raise exception（sqlstate P0001、讯息有「参数」）
  total := total + 1;
  begin
    v := '';
    begin
      perform svc.svc_auto_cancel_tx(null, 6000, 172800);
      v := v || 'user空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || 'user空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_cancel_tx(uf, null, 172800);
      v := v || '金额空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '金额空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_cancel_tx(uf, 0, 172800);
      v := v || '金额0没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '金额0错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_cancel_tx(uf, 10000000000, 172800);
      v := v || '金额超过上限没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '金额超过上限错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_cancel_tx(uf, 6000, null);
      v := v || '秒数null没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '秒数null错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_cancel_tx(uf, 6000, 0);
      v := v || '秒数0没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '秒数0错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_cancel_tx(uf, 6000, 172801);
      v := v || '秒数超过48小时没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '秒数超过48小时错误不对:' || sqlerrm || ' ';
    end if;
    end;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT10 商家取消参数检查不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT10:' || sqlerrm));
  end;

  -- AT11. 待商家接收（svc_auto_pending_tx）：记号和账两个都有才回那笔（多笔取最新、同一个时间取 id 大的）；
  --       只有记号、只有账、记号超过 48 小时、账删了、别人的账、别人的记号、别的备注、账超过 48 小时、不是 bot 记的 → null；
  --       每一项都有对照（同一个金额改用两个都有的记号、或对的备注、或那个人自己叫 → 找得到）
  total := total + 1;
  begin
    v := '';
    if (select count(distinct t.created_at) from public.transactions t where t.user_id = uh and t.id in (p11, p12)) <> 1 then
      v := v || 'p11、p12 时间不同（资料没准备好） ';
    end if;
    j := svc.svc_auto_pending_tx(uh, 'fake-k-both', 8000, kt);
    if j is distinct from private.bot_tx_json(uh, p2) or j->>'id' is distinct from p2::text then
      v := v || '两个都有取最新不对:' || coalesce(j::text, 'null') || ' ';
    end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-only', 8100, kt) is not null then v := v || '只有记号 '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-none', 8200, kt) is not null then v := v || '只有账 '; end if;
    if (svc.svc_auto_pending_tx(uh, 'fake-k-both', 8200, kt))->>'id' is distinct from p3::text then v := v || '对照只有账找不到 '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-old', 8300, kt) is not null then v := v || '记号超过48小时 '; end if;
    if (svc.svc_auto_pending_tx(uh, 'fake-k-both', 8300, kt))->>'id' is distinct from p4::text then v := v || '对照记号过期找不到 '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-both', 8400, kt) is not null then v := v || '账删了 '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-both', 8500, kt) is not null then v := v || '别人的账 '; end if;
    if (svc.svc_auto_pending_tx(ui, 'fake-k-ui', 8500, kt))->>'id' is distinct from p6::text then v := v || '对照别人自己找不到 '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-ui', 8600, kt) is not null then v := v || '别人的记号 '; end if;
    if (svc.svc_auto_pending_tx(uh, 'fake-k-both', 8600, kt))->>'id' is distinct from p7::text then v := v || '对照别人的记号找不到 '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-both', 8700, kt) is not null then v := v || '别的备注 '; end if;
    if (svc.svc_auto_pending_tx(uh, 'fake-k-both', 8700, '假商家乙'))->>'id' is distinct from p8::text then v := v || '对照对的备注找不到 '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-both', 8800, kt) is not null then v := v || '账超过48小时 '; end if;
    if (svc.svc_auto_pending_tx(uh, 'fake-k-both', 8900, kt))->>'id' is distinct from p10::text then v := v || '账47小时59分找不到 '; end if;
    j := svc.svc_auto_pending_tx(uh, 'fake-k-both', 9000, kt);
    if j->>'id' is distinct from p12::text then v := v || '同时间没取id大的:' || coalesce(j::text, 'null') || ' '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-both', 9100, kt) is not null then v := v || '不是bot记的 '; end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT11 待商家接收找那笔不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT11:' || sqlerrm));
  end;

  -- AT12. 待商家接收参数不合格（10 种）→ 一律 raise exception（sqlstate P0001、讯息有「参数」）
  total := total + 1;
  begin
    v := '';
    begin
      perform svc.svc_auto_pending_tx(null, 'fake-k-both', 8000, kt);
      v := v || 'user空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || 'user空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_pending_tx(uh, null, 8000, kt);
      v := v || '记号null没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '记号null错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_pending_tx(uh, '', 8000, kt);
      v := v || '记号空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '记号空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_pending_tx(uh, repeat('k', 129), 8000, kt);
      v := v || '记号129字没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '记号129字错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_pending_tx(uh, 'fake-k-both', null, kt);
      v := v || '金额空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '金额空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_pending_tx(uh, 'fake-k-both', 0, kt);
      v := v || '金额0没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '金额0错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_pending_tx(uh, 'fake-k-both', 10000000000, kt);
      v := v || '金额超过上限没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '金额超过上限错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_pending_tx(uh, 'fake-k-both', 8000, null);
      v := v || '备注null没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '备注null错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_pending_tx(uh, 'fake-k-both', 8000, '');
      v := v || '备注空没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '备注空错误不对:' || sqlerrm || ' ';
    end if;
    end;
    begin
      perform svc.svc_auto_pending_tx(uh, 'fake-k-both', 8000, repeat('甲', 501));
      v := v || '备注501字没挡 ';
    exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '参数') = 0 then
      v := v || '备注501字错误不对:' || sqlerrm || ' ';
    end if;
    end;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT12 待商家接收参数检查不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT12:' || sqlerrm));
  end;

  -- AT13. 商家取消：最新一笔（1 小时前）删了、旧一笔（3 小时前）还在 → 回旧的那笔（照 AT3；修正 M-5）
  total := total + 1;
  begin
    v := '';
    j := svc.svc_auto_cancel_tx(uf, 7300, 172800);
    if j is distinct from private.bot_tx_json(uf, c15) or j->>'id' is distinct from c15::text then
      v := v || '回传=' || coalesce(j::text, 'null') || ' ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT13 商家取消删了最新那笔不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT13:' || sqlerrm));
  end;

  -- AT14. 待商家接收对账名（Task 16f，用户 12-20 答 U8）：备注用比对式比（英文大写变小写、拿掉空格／tab／LF／CR、拿掉结尾的点）。
  --       账「FAKE SDN. BHD.」：p_note 小写没结尾点、大写少结尾点 → 找到；中间没点 → null；
  --       p_note「..」「 . 」（比对式是空的）→ null——对照账 q2（同一个人、同金额、记号 'fake-k-both' 在、备注「.」）：
  --       拿掉「比对式空回 null」的话 q2 就会被找到；账是小写多空格（q3）、有 tab／CR／LF（q4）→ 标准写法找得到
  total := total + 1;
  begin
    v := '';
    if not exists (select 1 from public.transactions t where t.user_id = uh and t.id = q1 and t.note = 'FAKE SDN. BHD.')
       or not exists (select 1 from public.transactions t where t.user_id = uh and t.id = q2 and t.note = '.' and t.amount_minor = 9500
                    and t.source = 'bot' and t.via = 'tng' and t.kind = 'expense' and not t.deleted
                    and t.created_at > now() - interval '48 hours')
       or not exists (select 1 from private.auto_recent r where r.user_id = uh and r.hash = 'fake-k-both' and r.at > now() - interval '48 hours')
       or not exists (select 1 from public.transactions t where t.user_id = uh and t.id = q3 and strpos(t.note, '  ') > 0)
       or not exists (select 1 from public.transactions t where t.user_id = uh and t.id = q4
                       and strpos(t.note, chr(9)) > 0 and strpos(t.note, chr(10)) > 0 and strpos(t.note, chr(13)) > 0) then
      v := v || 'q1、q2、q3、q4 或记号没准备好 ';
    end if;
    j := svc.svc_auto_pending_tx(uh, 'fake-k-both', 9500, 'fake sdn. bhd');
    if j is distinct from private.bot_tx_json(uh, q1) or j->>'id' is distinct from q1::text then
      v := v || '小写没结尾点找不到:' || coalesce(j::text, 'null') || ' ';
    end if;
    if (svc.svc_auto_pending_tx(uh, 'fake-k-both', 9500, 'FAKE SDN. BHD'))->>'id' is distinct from q1::text then v := v || '少结尾点找不到 '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-both', 9500, 'FAKE SDN BHD') is not null then v := v || '中间没点也对上 '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-both', 9500, '..') is not null then v := v || '比对式空的没回null '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-both', 9500, ' . ') is not null then v := v || '只有空白和点没回null '; end if;
    -- 不该拿的没拿（整段审核 M1）：不换行空格 chr(160)、非 ASCII 大写（带重音的 E）chr(201) 不在比对式的字表里，照留 → 跟 q1 对不上
    if svc.svc_auto_pending_tx(uh, 'fake-k-both', 9500, 'FAKE' || chr(160) || 'SDN. BHD.') is not null then v := v || '不换行空格被拿掉 '; end if;
    if svc.svc_auto_pending_tx(uh, 'fake-k-both', 9500, 'FAKE' || chr(201) || 'SDN. BHD.') is not null then v := v || '非ASCII大写被拿掉 '; end if;
    if (svc.svc_auto_pending_tx(uh, 'fake-k-both', 9600, 'FAKE SDN. BHD.'))->>'id' is distinct from q3::text then v := v || '小写多空格找不到 '; end if;
    if (svc.svc_auto_pending_tx(uh, 'fake-k-both', 9700, 'FAKE SDN. BHD.'))->>'id' is distinct from q4::text then v := v || '有tab换行找不到 '; end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('AT14 待商家接收对账名不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('AT14:' || sqlerrm));
  end;

  -- ======================= 结尾（之后的检查加在这一段前面） =======================
  raise exception 'VERIFY auto-topup: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
