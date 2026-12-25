-- 记账 App · 09 App 推送（private.push_subs、notify_prefs、push_test_log 与 svc.svc_push_*、svc_notify_pref_set、
--   svc_card_remind_targets2）的检查
--   PS0 结构与权限（RLS、没有 policy、没开放、唯一键、主键、索引、删号跟着删、8 个函数的设定）；
--   PS1 表的检查真的挡（不是 https、太长、金钥格式、偏好的值、同一个订阅网址两列）；
--   PS2 第一次存、同一个人再存只换金钥（id 不变）；PS3 同一个订阅网址换人 → 删旧列插新列；PS4 第 11 个删最旧；
--   PS5 偏好（没选过、原本 telegram 才改；原本 app／both 不动）；PS6 状态三种 device；PS7 照订阅网址删（不管是谁的）；
--   PS8 取订阅（不是这个人的回 null）；PS9 推送结果三种；PS10 参数不合格 → 报错、什么都没改；PS11 测试通知每小时 5 次；
--   PS12 targets2（只有 Telegram、只有订阅、两个都有、两个都没有、没有该提醒的卡；2 张卡＋2 个订阅不会乘开）；
--   PS13 旧的 targets 结果不变；PS14 未登录、一般登录的人叫不到、读不到；PS15 删号三张表跟着删（用到测试资料的项目里放最后）
-- 用法：先跑过 09-push.sql、16-card-remind-last4.sql，再 supabase db query --remote -f supabase/sql/verify-push.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY push: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、卡片、Telegram 连接、订阅、偏好、测试次数会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，就把整段讯息贴给 Claude；红字开头不是 VERIFY push 也请整段贴回来。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查。
-- 「预期会报错」只认对应的错误：参数不合格＝raise_exception（而且讯息有「参数」）、表的检查＝check_violation、
--   同一个订阅网址＝unique_violation、没权限＝insufficient_privilege；其他错误不吞，掉到那一项外层记成失败。
--   「应该成功」的路一律看回传值、表里的列数与栏位值。
-- 新旧 targets 会回线上所有该提醒的人：这里只挑测试用户来看，失败讯息也只印测试用户的东西（数字、固定字）。
-- 测试用户 …-0000000009c1 起、卡片 …-0000000009a1 起、订阅 …-0000000009e1 起的假号段；Telegram 编号 50000009xx；
--   邮箱一律假网域 @test.invalid；订阅网址一律假的 https://web.push.apple.com/QFAKE9…；金钥是重复字母（格式对、不是真的金钥）；名字一律假的。
-- 切换身份照 verify-card-remind.sql：request.jwt.claims 决定 auth.uid() 是谁，role 决定用哪个角色的权限；做完切回 postgres。
-- 同一个交易里 now() 不会变：要分新旧的订阅、测试次数一律自己给时间（now() 减几分钟、几小时）。

do $$
declare
  a    uuid := '00000000-0000-4000-8000-0000000009c1';  -- A：连了 Telegram（订阅、换金钥、状态、限次、删号）
  b    uuid := '00000000-0000-4000-8000-0000000009c2';  -- B：没连 Telegram（同一台手机换人登录，接手 A 的订阅）
  d    uuid := '00000000-0000-4000-8000-0000000009c3';  -- D：什么都没有（没选过的状态、表的检查、参数不合格）
  e    uuid := '00000000-0000-4000-8000-0000000009c4';  -- E：没连 Telegram（第 11 个删最旧、推送结果）
  u1   uuid := '00000000-0000-4000-8000-0000000009c5';  -- U1：连了 Telegram（偏好：原本 telegram → both、原本 app 不动）
  u2   uuid := '00000000-0000-4000-8000-0000000009c6';  -- U2：没连 Telegram（偏好：没选过 → app、原本 both 不动、原本 telegram → app）
  w1   uuid := '00000000-0000-4000-8000-0000000009c7';  -- targets2：只连 Telegram（没选过），有一张该提醒的卡
  w2   uuid := '00000000-0000-4000-8000-0000000009c8';  -- targets2：只有订阅（选了 app），有一张该提醒的卡
  w3   uuid := '00000000-0000-4000-8000-0000000009c9';  -- targets2：两个都有（选了 both），2 张该提醒的卡＋2 个订阅
  w4   uuid := '00000000-0000-4000-8000-0000000009ca';  -- targets2：两个都没有（有卡也不出现）
  w5   uuid := '00000000-0000-4000-8000-0000000009cb';  -- targets2：连了 Telegram、有订阅，但没有该提醒的卡（不出现）
  kw1  uuid := '00000000-0000-4000-8000-0000000009a1';  -- W1：信用卡，每月 15 号
  kw2  uuid := '00000000-0000-4000-8000-0000000009a2';  -- W2：车贷，每月 18 号
  kw3a uuid := '00000000-0000-4000-8000-0000000009a3';  -- W3：信用卡，每月 20 号
  kw3b uuid := '00000000-0000-4000-8000-0000000009a4';  -- W3：保险，每年 3 月 31 号
  kw3n uuid := '00000000-0000-4000-8000-0000000009a5';  -- W3：借记卡，没有到期日（不算）
  kw3d uuid := '00000000-0000-4000-8000-0000000009a6';  -- W3：信用卡，已删（不算）
  kw4  uuid := '00000000-0000-4000-8000-0000000009a7';  -- W4：信用卡，每月 10 号
  kw5n uuid := '00000000-0000-4000-8000-0000000009a8';  -- W5：借记卡，没有到期日
  kw5d uuid := '00000000-0000-4000-8000-0000000009a9';  -- W5：信用卡，已删
  sw2  uuid := '00000000-0000-4000-8000-0000000009e1';  -- W2 的订阅
  sw3a uuid := '00000000-0000-4000-8000-0000000009e2';  -- W3 的订阅甲（编号小、建得晚）
  sw3b uuid := '00000000-0000-4000-8000-0000000009e3';  -- W3 的订阅乙（编号大、建得早 → 照建立时间排在前面）
  sw5  uuid := '00000000-0000-4000-8000-0000000009e4';  -- W5 的订阅
  tga  bigint := 5000000911;
  tgu1 bigint := 5000000915;
  tg1  bigint := 5000000917;
  tg3  bigint := 5000000919;
  tg5  bigint := 5000000921;
  pk1  text := repeat('A', 87);   -- 假 p256dh（87 字 base64url；格式对，不是真的金钥）
  pk2  text := repeat('B', 87);
  au1  text := repeat('a', 22);   -- 假 auth（22 字）
  au2  text := repeat('b', 22);
  t0   timestamptz := now() - interval '1 hour';   -- 测试卡片的「客户端修改时间」
  -- 8 个函数（to_regprocedure 的写法，照 09 的顺序）
  sigs text[] := array['svc.svc_push_status(uuid,text,text)', 'svc.svc_push_subscribe(uuid,text,text,text,text)', 'svc.svc_push_unsubscribe(text)', 'svc.svc_push_sub_get(uuid,text)', 'svc.svc_push_results(jsonb)', 'svc.svc_notify_pref_set(uuid,text,text)', 'svc.svc_push_test_take(uuid)', 'svc.svc_card_remind_targets2()'];
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  ok  boolean;
  bo  boolean;
  bo2 boolean;
  n   int;
  n2  int;
  n3  int;
  n4  int;
  n5  int;
  n6  int;
  o0  int;   -- PS4：别人的（测试用户里不是 E 的）订阅列数，存第 11 个之前
  o1  int;   --      存第 11 个之后
  o2  int;   --      再存已有的之后
  v   text;
  v2  text;
  ch  text;
  ch2 text;
  ch3 text;
  ch4 text;
  j   jsonb;
  j2  jsonb;
  j3  jsonb;
  j4  jsonb;
  j5  jsonb;
  x1  uuid;
  x2  uuid;
  x3  uuid;
  x4  uuid;
  uo  uuid;
begin
  -- 十一个临时测试用户（脚本结束时会被撤回）
  insert into auth.users (instance_id, id, aud, role, email)
  values ('00000000-0000-0000-0000-000000000000', a, 'authenticated', 'authenticated', 'a9p@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', b, 'authenticated', 'authenticated', 'b9p@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', d, 'authenticated', 'authenticated', 'd9p@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', e, 'authenticated', 'authenticated', 'e9p@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', u1, 'authenticated', 'authenticated', 'u19p@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', u2, 'authenticated', 'authenticated', 'u29p@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', w1, 'authenticated', 'authenticated', 'w19p@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', w2, 'authenticated', 'authenticated', 'w29p@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', w3, 'authenticated', 'authenticated', 'w39p@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', w4, 'authenticated', 'authenticated', 'w49p@test.invalid'),
         ('00000000-0000-0000-0000-000000000000', w5, 'authenticated', 'authenticated', 'w59p@test.invalid');
  -- A、U1、W1、W3、W5 连了 Telegram（B、D、E、U2、W2、W4 没有）
  insert into private.telegram_links (telegram_id, user_id, kind)
  values (tga, a, 'email'), (tgu1, u1, 'email'), (tg1, w1, 'email'), (tg3, w3, 'email'), (tg5, w5, 'email');
  -- 卡片（用 postgres 直接建；W3 故意先建编号大的那张，看 cards 是不是照 id 排）
  insert into public.cards (user_id, id, kind, type, name, due_kind, due_month, due_day, record_expense,
                            paid_through, start_on, updated_at, deleted)
  values (w1, kw1, 'credit', '信用卡', '假卡一', 'monthly', null, 15, false, '', '2026-12-01', t0, false),
         (w2, kw2, 'other', '车贷', '假车贷二', 'monthly', null, 18, true, '', '2026-12-01', t0, false),
         (w3, kw3b, 'other', '保险', '假保险三乙', 'yearly', 3, 31, true, '', '2026-01-10', t0, false),
         (w3, kw3a, 'credit', '信用卡', '假卡三甲', 'monthly', null, 20, false, '2026-11', '2026-12-01', t0, false),
         (w3, kw3n, 'debit', '借记卡', '假借记三', 'none', null, null, false, '', '2026-12-01', t0, false),
         (w3, kw3d, 'credit', '信用卡', '假删掉的卡三', 'monthly', null, 5, false, '', '2026-12-01', t0, true),
         (w4, kw4, 'credit', '信用卡', '假卡四', 'monthly', null, 10, false, '', '2026-12-01', t0, false),
         (w5, kw5n, 'debit', '借记卡', '假借记五', 'none', null, null, false, '', '2026-12-01', t0, false),
         (w5, kw5d, 'credit', '信用卡', '假删掉的卡五', 'monthly', null, 8, false, '', '2026-12-01', t0, true);
  -- 订阅（直接建、自己给建立时间：W3 的乙比甲早）与偏好（W2 选了 app、W3 选了 both；W1 没选过）
  insert into private.push_subs (id, user_id, endpoint, p256dh, auth, created_at)
  values (sw2, w2, 'https://web.push.apple.com/QFAKE9w2', pk1, au1, now() - interval '3 minutes'),
         (sw3a, w3, 'https://web.push.apple.com/QFAKE9w3a', pk1, au1, now() - interval '2 minutes'),
         (sw3b, w3, 'https://web.push.apple.com/QFAKE9w3b', pk2, au2, now() - interval '5 minutes'),
         (sw5, w5, 'https://web.push.apple.com/QFAKE9w5', pk1, au1, now() - interval '4 minutes');
  insert into private.notify_prefs (user_id, topic, channel) values (w2, 'card_remind', 'app'), (w3, 'card_remind', 'both');

  -- PS0. 结构与权限：三张表开着 RLS、没有 policy、未登录与一般登录的人没有任何表权限；订阅网址唯一；
  --      主键（订阅 id、偏好 (user_id, topic)）；(user_id, created_at)、(user_id, at) 两个索引；三张表都连到 auth.users、删号跟着删；
  --      8 个函数都是 definer、search_path = ''；会写的 5 个有 3 秒锁、不是 stable（PostgREST 才不会用唯读交易叫它）；
  --      只读的 3 个（status、sub_get、targets2）是 stable；anon／authenticated 不能执行、service_role 能
  total := total + 1;
  begin
    v := '';
    if (select count(*) from pg_class x
         where x.oid in ('private.push_subs'::regclass, 'private.notify_prefs'::regclass, 'private.push_test_log'::regclass)
           and x.relrowsecurity) <> 3 then
      v := v || 'RLS没开 ';
    end if;
    if exists (select 1 from pg_policy pol
                where pol.polrelid in ('private.push_subs'::regclass, 'private.notify_prefs'::regclass, 'private.push_test_log'::regclass)) then
      v := v || '有policy ';
    end if;
    -- 列好几个权限时，有「任何一个」就是 true
    if exists (select 1
                 from unnest(array['private.push_subs', 'private.notify_prefs', 'private.push_test_log']) t(tb),
                      unnest(array['anon', 'authenticated']) r(rl)
                where has_table_privilege(r.rl, t.tb, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) then
      v := v || '表开放给一般用户 ';
    end if;
    if not exists (select 1 from pg_constraint k
                    where k.conrelid = 'private.push_subs'::regclass and k.contype = 'u'
                      and (select array_agg(att.attname::text order by u.ord)
                             from unnest(k.conkey) with ordinality u(attnum, ord)
                             join pg_attribute att on att.attrelid = k.conrelid and att.attnum = u.attnum)
                          = array['endpoint']) then
      v := v || '订阅网址不是唯一 ';
    end if;
    if not exists (select 1 from pg_constraint k
                    where k.conrelid = 'private.push_subs'::regclass and k.contype = 'p'
                      and (select array_agg(att.attname::text order by u.ord)
                             from unnest(k.conkey) with ordinality u(attnum, ord)
                             join pg_attribute att on att.attrelid = k.conrelid and att.attnum = u.attnum)
                          = array['id'])
       or not exists (select 1 from pg_constraint k
                       where k.conrelid = 'private.notify_prefs'::regclass and k.contype = 'p'
                         and (select array_agg(att.attname::text order by u.ord)
                                from unnest(k.conkey) with ordinality u(attnum, ord)
                                join pg_attribute att on att.attrelid = k.conrelid and att.attnum = u.attnum)
                             = array['user_id', 'topic']) then
      v := v || '主键不对 ';
    end if;
    -- 索引照栏位比（不比 indexdef 字串）
    if (select count(*) from pg_index ix
         where (ix.indexrelid = to_regclass('private.push_subs_user_idx') and ix.indrelid = 'private.push_subs'::regclass
                and (select array_agg(att.attname::text order by u.ord)
                       from unnest(ix.indkey::int2[]) with ordinality u(attnum, ord)
                       join pg_attribute att on att.attrelid = ix.indrelid and att.attnum = u.attnum) = array['user_id', 'created_at'])
            or (ix.indexrelid = to_regclass('private.push_test_log_user_idx') and ix.indrelid = 'private.push_test_log'::regclass
                and (select array_agg(att.attname::text order by u.ord)
                       from unnest(ix.indkey::int2[]) with ordinality u(attnum, ord)
                       join pg_attribute att on att.attrelid = ix.indrelid and att.attnum = u.attnum) = array['user_id', 'at'])) <> 2 then
      v := v || '索引不对 ';
    end if;
    if (select count(*) from pg_constraint k
         where k.contype = 'f' and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c'
           and k.conrelid in ('private.push_subs'::regclass, 'private.notify_prefs'::regclass, 'private.push_test_log'::regclass)) <> 3 then
      v := v || '删号不会跟着删 ';
    end if;
    if (select count(*) from pg_proc p
         where p.oid in (select to_regprocedure(f.sig)::oid from unnest(sigs) f(sig))
           and p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}'))) <> 8 then
      v := v || '函数设定 ';
    end if;
    if (select count(*) from pg_proc p
         where p.oid in (select to_regprocedure(f.sig)::oid
                           from unnest(array['svc.svc_push_subscribe(uuid,text,text,text,text)', 'svc.svc_push_unsubscribe(text)', 'svc.svc_push_results(jsonb)', 'svc.svc_notify_pref_set(uuid,text,text)', 'svc.svc_push_test_take(uuid)']) f(sig))
           and p.provolatile = 'v' and 'lock_timeout=3s' = any(coalesce(p.proconfig, '{}'))) <> 5 then
      v := v || '会写的函数没有3秒锁或是stable ';
    end if;
    if (select count(*) from pg_proc p
         where p.oid in (select to_regprocedure(f.sig)::oid
                           from unnest(array['svc.svc_push_status(uuid,text,text)', 'svc.svc_push_sub_get(uuid,text)', 'svc.svc_card_remind_targets2()']) f(sig))
           and p.provolatile = 's') <> 3 then
      v := v || '只读的函数不是stable ';
    end if;
    if exists (select 1 from unnest(sigs) f(sig), unnest(array['anon', 'authenticated']) r(rl)
                where has_function_privilege(r.rl, f.sig, 'execute')) then
      v := v || '开放给一般用户 ';
    end if;
    if exists (select 1 from unnest(sigs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then
      v := v || 'service_role不能用 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS0 结构／权限不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS0:' || sqlerrm));
  end;

  -- PS1. 表的检查真的挡（用 postgres 直接写、只认 check_violation／unique_violation）：订阅网址不是 https、1025 字；
  --      p256dh 86 字、带 =；auth 23 字、带 +；偏好的 channel 'sms'、topic 'pocket'；同一个订阅网址两列。
  --      对照：刚好 1024 字、格式对的金钥存得进（U2；不影响后面的偏好检查）；D 一列都没存进去
  total := total + 1;
  begin
    v := '';
    begin
      insert into private.push_subs (user_id, endpoint, p256dh, auth) values (d, 'http://web.push.apple.com/QFAKE9d1', pk1, au1);
      v := v || '收了http ';
    exception when check_violation then null;
    end;
    begin
      insert into private.push_subs (user_id, endpoint, p256dh, auth) values (d, 'https://web.push.apple.com/QFAKE9' || repeat('x', 992), pk1, au1);
      v := v || '收了1025字 ';
    exception when check_violation then null;
    end;
    begin
      insert into private.push_subs (user_id, endpoint, p256dh, auth) values (d, 'https://web.push.apple.com/QFAKE9d2', repeat('A', 86), au1);
      v := v || '收了86字p256dh ';
    exception when check_violation then null;
    end;
    begin
      insert into private.push_subs (user_id, endpoint, p256dh, auth) values (d, 'https://web.push.apple.com/QFAKE9d3', repeat('A', 86) || '=', au1);
      v := v || '收了带等号的p256dh ';
    exception when check_violation then null;
    end;
    begin
      insert into private.push_subs (user_id, endpoint, p256dh, auth) values (d, 'https://web.push.apple.com/QFAKE9d4', pk1, repeat('a', 23));
      v := v || '收了23字auth ';
    exception when check_violation then null;
    end;
    begin
      insert into private.push_subs (user_id, endpoint, p256dh, auth) values (d, 'https://web.push.apple.com/QFAKE9d5', pk1, repeat('a', 21) || '+');
      v := v || '收了带加号的auth ';
    exception when check_violation then null;
    end;
    begin
      insert into private.notify_prefs (user_id, topic, channel) values (d, 'card_remind', 'sms');
      v := v || '收了channel sms ';
    exception when check_violation then null;
    end;
    begin
      insert into private.notify_prefs (user_id, topic, channel) values (d, 'pocket', 'app');
      v := v || '收了topic pocket ';
    exception when check_violation then null;
    end;
    begin
      insert into private.push_subs (user_id, endpoint, p256dh, auth) values (d, 'https://web.push.apple.com/QFAKE9w2', pk1, au1);
      v := v || '同一个订阅网址存了两列 ';
    exception when unique_violation then null;
    end;
    -- 对照：刚好 1024 字（开头 33 字＋991 个 x）、格式对的金钥存得进
    insert into private.push_subs (user_id, endpoint, p256dh, auth) values (u2, 'https://web.push.apple.com/QFAKE9' || repeat('x', 991), pk1, au1);
    select count(*) into n from private.push_subs s where s.user_id = u2 and length(s.endpoint) = 1024;
    select (select count(*) from private.push_subs s where s.user_id = d) + (select count(*) from private.notify_prefs np where np.user_id = d) into n2;
    if v = '' and n = 1 and n2 = 0 then pass := pass + 1;
    else fails := array_append(fails, format('PS1 表的检查不对:%s（1024 字的对照存了 %s 列、D 存进了 %s 列）', v, n, n2)); end if;
  exception when others then fails := array_append(fails, ('PS1:' || sqlerrm));
  end;

  -- PS2. 第一次存（A 连了 Telegram、没选过）：回 'both'、存进一列、偏好变 'both'；
  --      同一个人再存同一个订阅网址（新金钥）→ 只换金钥：id 不变、还是一列、回 'both'；再存第二台 → 两列
  total := total + 1;
  begin
    v := '';
    ch := svc.svc_push_subscribe(a, 'https://web.push.apple.com/QFAKE9a1', pk1, au1, 'card_remind');
    select s.id into x1 from private.push_subs s
     where s.endpoint = 'https://web.push.apple.com/QFAKE9a1' and s.user_id = a and s.p256dh = pk1 and s.auth = au1;
    select np.channel into ch2 from private.notify_prefs np where np.user_id = a and np.topic = 'card_remind';
    if ch is distinct from 'both' or x1 is null or ch2 is distinct from 'both' then
      v := v || format('第一次存不对(回传 %s、存到了 %s、偏好 %s) ', coalesce(ch, 'null'), x1 is not null, coalesce(ch2, 'null'));
    end if;
    ch := svc.svc_push_subscribe(a, 'https://web.push.apple.com/QFAKE9a1', pk2, au2, 'card_remind');
    select s.id into x2 from private.push_subs s
     where s.endpoint = 'https://web.push.apple.com/QFAKE9a1' and s.user_id = a and s.p256dh = pk2 and s.auth = au2;
    select count(*) into n from private.push_subs s where s.user_id = a;
    if ch is distinct from 'both' or x2 is null or x2 is distinct from x1 or n <> 1 then
      v := v || format('同一个人再存不对(回传 %s、换了金钥 %s、id 没变 %s、A 有 %s 列) ',
                       coalesce(ch, 'null'), x2 is not null, x2 is not distinct from x1, n);
    end if;
    ch := svc.svc_push_subscribe(a, 'https://web.push.apple.com/QFAKE9a2', pk1, au1, 'card_remind');
    select count(*) into n2 from private.push_subs s where s.user_id = a;
    if ch is distinct from 'both' or n2 <> 2 then
      v := v || format('存第二台不对(回传 %s、A 有 %s 列) ', coalesce(ch, 'null'), n2);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS2 第一次存／换金钥不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS2:' || sqlerrm));
  end;

  -- PS3. 同一个订阅网址换人（同一台手机换 B 登录）：B 存 A 的 QFAKE9a1 → A 那列（旧 id）不在了、新列 id 不同、归 B；
  --      B 没连 Telegram、没选过 → 回 'app'、B 的偏好 'app'；A 剩一列（QFAKE9a2）、A 的偏好还是 'both'
  total := total + 1;
  begin
    v := '';
    select s.id into x1 from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9a1';
    ch := svc.svc_push_subscribe(b, 'https://web.push.apple.com/QFAKE9a1', pk1, au1, 'card_remind');
    select s.id, s.user_id into x2, uo from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9a1';
    select count(*) into n from private.push_subs s where s.id = x1;
    select count(*) into n2 from private.push_subs s where s.user_id = a;
    select np.channel into ch2 from private.notify_prefs np where np.user_id = b and np.topic = 'card_remind';
    select np.channel into ch3 from private.notify_prefs np where np.user_id = a and np.topic = 'card_remind';
    if x1 is null or n <> 0 or x2 is null or x2 is not distinct from x1 or uo is distinct from b then
      v := v || format('换人不对(旧 id 还在 %s 列、有新列 %s、新 id 跟旧的一样 %s、归 B %s) ',
                       n, x2 is not null, x2 is not distinct from x1, uo is not distinct from b);
    end if;
    if ch is distinct from 'app' or ch2 is distinct from 'app' or ch3 is distinct from 'both' or n2 <> 1 then
      v := v || format('偏好或 A 的列不对(回传 %s、B %s、A %s、A 剩 %s 列) ', coalesce(ch, 'null'), coalesce(ch2, 'null'), coalesce(ch3, 'null'), n2);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS3 换人不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS3:' || sqlerrm));
  end;

  -- PS4. 第 11 个删最旧（E 没连 Telegram）：先直接建 10 列（QFAKE9e1 … e10，e10 最旧；fail_count 都是 2，PS9 用），
  --      E 再存 QFAKE9e11 → 还是 10 列、e10 不在、e9 与 e11 在；满 10 列时同一个人再存已有的 e1（换金钥）→ 还是 10 列、e9 还在
  --      只删 E 自己的：W5 另有一列一天前的（比 E 的都旧；删最旧要是没限定这个人，它一定排在第 9 个之后、会被删），
  --      别人的（测试用户里不是 E 的）订阅列数在存第 11 个之前、之后、再存已有的之后都一样，W5 那列还在
  --      （只数测试用户：服务器上同时有真用户存订阅也不会误判；W5 没有该提醒的卡，多一列不影响 PS12、PS13）
  total := total + 1;
  begin
    v := '';
    insert into private.push_subs (user_id, endpoint, p256dh, auth, created_at, fail_count)
    select e, 'https://web.push.apple.com/QFAKE9e' || gs.i, pk1, au1, now() - gs.i * interval '1 minute', 2
      from generate_series(1, 10) as gs(i);
    insert into private.push_subs (user_id, endpoint, p256dh, auth, created_at)
    values (w5, 'https://web.push.apple.com/QFAKE9w5old', pk1, au1, now() - interval '1 day');
    select count(*) into o0 from private.push_subs s where s.user_id = any (array[a, b, d, u1, u2, w1, w2, w3, w4, w5]);
    ch := svc.svc_push_subscribe(e, 'https://web.push.apple.com/QFAKE9e11', pk1, au1, 'card_remind');
    select count(*) into o1 from private.push_subs s where s.user_id = any (array[a, b, d, u1, u2, w1, w2, w3, w4, w5]);
    select count(*) into n from private.push_subs s where s.user_id = e;
    select count(*) into n2 from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9e10';
    select count(*) into n3 from private.push_subs s
     where s.endpoint in ('https://web.push.apple.com/QFAKE9e9', 'https://web.push.apple.com/QFAKE9e11');
    ch2 := svc.svc_push_subscribe(e, 'https://web.push.apple.com/QFAKE9e1', pk2, au2, 'card_remind');
    select count(*) into n4 from private.push_subs s where s.user_id = e;
    select count(*) into n5 from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9e9';
    select count(*) into o2 from private.push_subs s where s.user_id = any (array[a, b, d, u1, u2, w1, w2, w3, w4, w5]);
    select count(*) into n6 from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9w5old';
    if n <> 10 or n2 <> 0 or n3 <> 2 or n4 <> 10 or n5 <> 1 or ch is distinct from 'app' or ch2 is distinct from 'app' then
      v := v || format('删最旧不对(存第 11 个后 %s 列、最旧的还在 %s 列、e9＋e11 %s 列；再存已有的后 %s 列、e9 %s 列；回传 %s、%s) ',
                       n, n2, n3, n4, n5, coalesce(ch, 'null'), coalesce(ch2, 'null'));
    end if;
    if o0 < 1 or o1 is distinct from o0 or o2 is distinct from o0 or n6 <> 1 then
      v := v || format('删到别人的订阅(别人的：存第 11 个前 %s 列、后 %s 列、再存已有的后 %s 列；W5 一天前那列 %s 列) ',
                       o0, o1, o2, n6);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS4 删最旧不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS4:' || sqlerrm));
  end;

  -- PS5. 偏好只在「没选过」或「原本 telegram」时改：
  --      U1（连了 Telegram）：选 telegram → 存订阅 → 'both'；选 app → 再存一台 → 还是 'app'
  --      U2（没连）：没选过 → 存订阅 → 'app'；选 both → 再存一台 → 还是 'both'；选 telegram → 再存一台 → 'app'
  total := total + 1;
  begin
    v := '';
    perform svc.svc_notify_pref_set(u1, 'card_remind', 'telegram');
    select np.channel into ch from private.notify_prefs np where np.user_id = u1 and np.topic = 'card_remind';
    ch2 := svc.svc_push_subscribe(u1, 'https://web.push.apple.com/QFAKE9u11', pk1, au1, 'card_remind');
    perform svc.svc_notify_pref_set(u1, 'card_remind', 'app');
    ch3 := svc.svc_push_subscribe(u1, 'https://web.push.apple.com/QFAKE9u12', pk1, au1, 'card_remind');
    select np.channel into ch4 from private.notify_prefs np where np.user_id = u1 and np.topic = 'card_remind';
    if ch is distinct from 'telegram' or ch2 is distinct from 'both' or ch3 is distinct from 'app' or ch4 is distinct from 'app' then
      v := v || format('U1 不对(选了 %s、存订阅回 %s、改 app 后再存回 %s、最后 %s) ',
                       coalesce(ch, 'null'), coalesce(ch2, 'null'), coalesce(ch3, 'null'), coalesce(ch4, 'null'));
    end if;
    ch := svc.svc_push_subscribe(u2, 'https://web.push.apple.com/QFAKE9u21', pk1, au1, 'card_remind');
    perform svc.svc_notify_pref_set(u2, 'card_remind', 'both');
    ch2 := svc.svc_push_subscribe(u2, 'https://web.push.apple.com/QFAKE9u22', pk1, au1, 'card_remind');
    perform svc.svc_notify_pref_set(u2, 'card_remind', 'telegram');
    ch3 := svc.svc_push_subscribe(u2, 'https://web.push.apple.com/QFAKE9u23', pk1, au1, 'card_remind');
    select np.channel into ch4 from private.notify_prefs np where np.user_id = u2 and np.topic = 'card_remind';
    if ch is distinct from 'app' or ch2 is distinct from 'both' or ch3 is distinct from 'app' or ch4 is distinct from 'app' then
      v := v || format('U2 不对(没选过存订阅回 %s、选 both 后再存回 %s、选 telegram 后再存回 %s、最后 %s) ',
                       coalesce(ch, 'null'), coalesce(ch2, 'null'), coalesce(ch3, 'null'), coalesce(ch4, 'null'));
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS5 偏好不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS5:' || sqlerrm));
  end;

  -- PS6. 状态：A 带自己的 QFAKE9a2 → { channel 'both', tg true, device 'mine', subs 1 }；带 QFAKE9a1（现在是 B 的）→ 'other'；
  --      带没有的网址、带 null → 'none'；D（没选过、没连、没订阅）→ { channel null, tg false, device 'none', subs 0 }
  total := total + 1;
  begin
    v := '';
    j := svc.svc_push_status(a, 'card_remind', 'https://web.push.apple.com/QFAKE9a2');
    j2 := svc.svc_push_status(a, 'card_remind', 'https://web.push.apple.com/QFAKE9a1');
    j3 := svc.svc_push_status(a, 'card_remind', 'https://web.push.apple.com/QFAKE9none');
    j4 := svc.svc_push_status(a, 'card_remind', null);
    j5 := svc.svc_push_status(d, 'card_remind', null);
    if j is distinct from jsonb_build_object('channel', 'both', 'tg', true, 'device', 'mine', 'subs', 1) then
      v := v || '自己的=' || coalesce(j::text, 'null') || ' ';
    end if;
    if j2->>'device' is distinct from 'other' or j3->>'device' is distinct from 'none' or j4->>'device' is distinct from 'none' then
      v := v || format('device 不对(别人的 %s、没有的 %s、null %s) ',
                       coalesce(j2->>'device', 'null'), coalesce(j3->>'device', 'null'), coalesce(j4->>'device', 'null'));
    end if;
    if j5 is distinct from jsonb_build_object('channel', null::text, 'tg', false, 'device', 'none', 'subs', 0) then
      v := v || '没选过的=' || coalesce(j5::text, 'null') || ' ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS6 状态不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS6:' || sqlerrm));
  end;

  -- PS7. 照订阅网址删，不管是谁的（拿得到网址＝拿着那台手机）：删 B 的 QFAKE9a1 → true、B 剩 0 列；再删一次 → false；A 那列不受影响
  total := total + 1;
  begin
    v := '';
    select count(*) into n from private.push_subs s where s.user_id = b;
    bo := svc.svc_push_unsubscribe('https://web.push.apple.com/QFAKE9a1');
    select count(*) into n2 from private.push_subs s where s.user_id = b;
    bo2 := svc.svc_push_unsubscribe('https://web.push.apple.com/QFAKE9a1');
    select count(*) into n3 from private.push_subs s where s.user_id = a;
    if n <> 1 or bo is distinct from true or n2 <> 0 or bo2 is distinct from false or n3 <> 1 then
      v := v || format('删订阅不对(B 删前 %s 列、回传 %s、删后 %s 列、再删回传 %s、A %s 列) ', n, bo, n2, bo2, n3);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS7 删订阅不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS7:' || sqlerrm));
  end;

  -- PS8. 取订阅：A 取自己的 QFAKE9a2 → 刚好 { id, endpoint, p256dh, auth } 而且值对；B 取 A 的 → null；A 取没有的 → null
  total := total + 1;
  begin
    v := '';
    select s.id into x1 from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9a2';
    j := svc.svc_push_sub_get(a, 'https://web.push.apple.com/QFAKE9a2');
    j2 := svc.svc_push_sub_get(b, 'https://web.push.apple.com/QFAKE9a2');
    j3 := svc.svc_push_sub_get(a, 'https://web.push.apple.com/QFAKE9none');
    if x1 is null or j is distinct from jsonb_build_object('id', x1, 'endpoint', 'https://web.push.apple.com/QFAKE9a2', 'p256dh', pk1, 'auth', au1) then
      v := v || '自己的不对 ';
    end if;
    if j2 is not null or j3 is not null then
      v := v || format('不是自己的没回 null(别人的 %s、没有的 %s) ', j2 is not null, j3 is not null);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS8 取订阅不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS8:' || sqlerrm));
  end;

  -- PS9. 推送结果（E 的订阅，fail_count 原本都是 2）：e2 ok → last_ok_at 有值、fail_count 0；e3 gone → 删掉；e4 fail → fail_count 3；
  --      没有的 id → 什么都不做；e5 没传 → 不变；空阵列 → 不报错、不改；E 剩 9 列
  total := total + 1;
  begin
    v := '';
    select s.id into x1 from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9e2';
    select s.id into x2 from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9e3';
    select s.id into x3 from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9e4';
    select s.id into x4 from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9e5';
    perform svc.svc_push_results(jsonb_build_array(
              jsonb_build_object('id', x1, 'r', 'ok'),
              jsonb_build_object('id', x2, 'r', 'gone'),
              jsonb_build_object('id', x3, 'r', 'fail'),
              jsonb_build_object('id', '00000000-0000-4000-8000-0000000009ff', 'r', 'gone')));
    perform svc.svc_push_results('[]'::jsonb);
    select count(*) into n from private.push_subs s where s.id = x1 and s.last_ok_at is not null and s.fail_count = 0;
    select count(*) into n2 from private.push_subs s where s.id = x2;
    select count(*) into n3 from private.push_subs s where s.id = x3 and s.last_ok_at is null and s.fail_count = 3;
    select count(*) into n4 from private.push_subs s where s.id = x4 and s.last_ok_at is null and s.fail_count = 2;
    select count(*) into n5 from private.push_subs s where s.user_id = e;
    if x1 is null or x2 is null or x3 is null or x4 is null or n <> 1 or n2 <> 0 or n3 <> 1 or n4 <> 1 or n5 <> 9 then
      v := v || format('结果不对(ok %s、gone 还在 %s、fail %s、没传的 %s、E 剩 %s 列) ', n, n2, n3, n4, n5);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS9 推送结果不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS9:' || sqlerrm));
  end;

  -- PS10. 参数不合格 27 种 → 一律 raise「参数不合格」（sqlstate P0001）：订阅 10、偏好 5、状态 2、删订阅 1、限次 1、结果 8；
  --       结果「前一项对、后一项不对」也要整个不做（x4 的 fail_count 还是 2）；D 什么都没存进去
  total := total + 1;
  begin
    v := '';
    select s.id into x4 from private.push_subs s where s.endpoint = 'https://web.push.apple.com/QFAKE9e5';
    begin
      perform svc.svc_push_subscribe(null, 'https://web.push.apple.com/QFAKE9d1', pk1, au1, 'card_remind');
      v := v || '订阅user空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '订阅user空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_subscribe(d, null, pk1, au1, 'card_remind');
      v := v || '订阅网址空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '订阅网址空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_subscribe(d, 'http://web.push.apple.com/QFAKE9d1', pk1, au1, 'card_remind');
      v := v || '订阅网址http没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '订阅网址http错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_subscribe(d, 'https://web.push.apple.com/QFAKE9' || repeat('x', 992), pk1, au1, 'card_remind');
      v := v || '订阅网址1025字没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '订阅网址1025字错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_subscribe(d, 'https://web.push.apple.com/QFAKE9d1', repeat('A', 86), au1, 'card_remind');
      v := v || '订阅p256dh86字没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '订阅p256dh86字错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_subscribe(d, 'https://web.push.apple.com/QFAKE9d1', null, au1, 'card_remind');
      v := v || '订阅p256dh空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '订阅p256dh空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_subscribe(d, 'https://web.push.apple.com/QFAKE9d1', pk1, repeat('a', 21) || '=', 'card_remind');
      v := v || '订阅auth带等号没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '订阅auth带等号错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_subscribe(d, 'https://web.push.apple.com/QFAKE9d1', pk1, repeat('a', 23), 'card_remind');
      v := v || '订阅auth23字没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '订阅auth23字错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_subscribe(d, 'https://web.push.apple.com/QFAKE9d1', pk1, au1, 'pocket');
      v := v || '订阅topic不对没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '订阅topic不对错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_subscribe(d, 'https://web.push.apple.com/QFAKE9d1', pk1, au1, null);
      v := v || '订阅topic空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '订阅topic空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_notify_pref_set(null, 'card_remind', 'app');
      v := v || '偏好user空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '偏好user空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_notify_pref_set(d, 'pocket', 'app');
      v := v || '偏好topic不对没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '偏好topic不对错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_notify_pref_set(d, null, 'app');
      v := v || '偏好topic空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '偏好topic空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_notify_pref_set(d, 'card_remind', 'sms');
      v := v || '偏好channel不对没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '偏好channel不对错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_notify_pref_set(d, 'card_remind', null);
      v := v || '偏好channel空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '偏好channel空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_status(null, 'card_remind', null);
      v := v || '状态user空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '状态user空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_status(d, 'pocket', null);
      v := v || '状态topic不对没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '状态topic不对错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_unsubscribe(null);
      v := v || '删订阅网址空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '删订阅网址空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_test_take(null);
      v := v || '限次user空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '限次user空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_results(null);
      v := v || '结果空没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '结果空错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_results('{}'::jsonb);
      v := v || '结果是物件没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '结果是物件错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_results('"x"'::jsonb);
      v := v || '结果是字串没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '结果是字串错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_results('[1]'::jsonb);
      v := v || '结果项目不是物件没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '结果项目不是物件错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_results(jsonb_build_array(jsonb_build_object('id', x4, 'r', 'fail'), jsonb_build_object('id', x4, 'r', 'maybe')));
      v := v || '结果混了一项r不对没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '结果混了一项r不对错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_results(jsonb_build_array(jsonb_build_object('id', 'abc', 'r', 'ok')));
      v := v || '结果id不是uuid没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '结果id不是uuid错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_results(jsonb_build_array(jsonb_build_object('r', 'ok')));
      v := v || '结果没有id没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '结果没有id错误不对:' || sqlerrm || ' '; end if;
    end;
    begin
      perform svc.svc_push_results(jsonb_build_array(jsonb_build_object('id', x4)));
      v := v || '结果没有r没挡 ';
    exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then v := v || '结果没有r错误不对:' || sqlerrm || ' '; end if;
    end;
    select count(*) into n from private.push_subs s where s.id = x4 and s.fail_count = 2;
    select (select count(*) from private.push_subs s where s.user_id = d) + (select count(*) from private.notify_prefs np where np.user_id = d)
         + (select count(*) from private.push_test_log l where l.user_id = d) into n2;
    if v = '' and n = 1 and n2 = 0 then pass := pass + 1;
    else fails := array_append(fails, format('PS10 参数检查不对:%s（x4 没被改 %s 列、D 存进了 %s 列）', v, n, n2)); end if;
  exception when others then fails := array_append(fails, ('PS10:' || sqlerrm));
  end;

  -- PS11. 测试通知限次（A）：先放一列 2 天前、一列 2 小时前 → 连叫 6 次：前 5 次 true、第 6 次 false（2 小时前那列不算在 1 小时里）；
  --       2 天前那列被删掉、2 小时前那列留着（共 6 列）；B 不受影响（叫一次 true）
  total := total + 1;
  begin
    v := '';
    insert into private.push_test_log (user_id, at) values (a, now() - interval '2 days'), (a, now() - interval '2 hours');
    v2 := '';
    for i in 1..6 loop
      v2 := v2 || case when svc.svc_push_test_take(a) then 'T' else 'F' end;
    end loop;
    select count(*) into n from private.push_test_log l where l.user_id = a and l.at < now() - interval '1 day';
    select count(*) into n2 from private.push_test_log l where l.user_id = a;
    bo := svc.svc_push_test_take(b);
    if v2 is distinct from 'TTTTTF' or n <> 0 or n2 <> 6 or bo is distinct from true then
      v := v || format('限次不对(6 次结果 %s、1 天前的 %s 列、A 共 %s 列、B %s) ', v2, n, n2, bo);
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS11 限次不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS11:' || sqlerrm));
  end;

  -- PS12. targets2（只挑测试用户来看）：W1、W2、W3 各出现刚好一列，W4（两个都没有）、W5（没有该提醒的卡）不出现；
  --       W1 只连 Telegram：telegram_id 是数字、channel null、subs []、cards 只有 kw1；
  --       W2 只有订阅：telegram_id null、channel 'app'、subs 只有 sw2（4 栏、值对）、cards 只有 kw2；
  --       W3 两个都有：2 张卡＋2 个订阅 → cards 刚好 2、subs 刚好 2（同时 join 卡片与订阅再聚合会乘成 4＋4）；
  --          cards 照 id 排（kw3a、kw3b）、subs 照建立时间排（sw3b 早、在前）；外层刚好 5 栏、卡片刚好 9 栏（16 多了 last4）、channel 'both'
  total := total + 1;
  begin
    v := '';
    select count(*) filter (where t.x->>'user_id' = w1::text),
           count(*) filter (where t.x->>'user_id' = w2::text),
           count(*) filter (where t.x->>'user_id' = w3::text),
           count(*) filter (where t.x->>'user_id' in (w4::text, w5::text))
      into n, n2, n3, n4 from svc.svc_card_remind_targets2() as t(x);
    if n <> 1 or n2 <> 1 or n3 <> 1 or n4 <> 0 then
      v := v || format('出现的人不对(W1 %s、W2 %s、W3 %s、W4＋W5 %s 列) ', n, n2, n3, n4);
    end if;
    select t.x into j from svc.svc_card_remind_targets2() as t(x) where t.x->>'user_id' = w1::text;
    select t.x into j2 from svc.svc_card_remind_targets2() as t(x) where t.x->>'user_id' = w2::text;
    select t.x into j3 from svc.svc_card_remind_targets2() as t(x) where t.x->>'user_id' = w3::text;
    if (j->>'telegram_id')::bigint is distinct from tg1 or jsonb_typeof(j->'telegram_id') is distinct from 'number'
       or j->'channel' is distinct from 'null'::jsonb or j->'subs' is distinct from '[]'::jsonb
       or (select array_agg(q->>'id') from jsonb_array_elements(j->'cards') q) is distinct from array[kw1::text] then
      v := v || 'W1(只连Telegram)不对 ';
    end if;
    if j2->'telegram_id' is distinct from 'null'::jsonb or j2->>'channel' is distinct from 'app'
       or j2->'subs' is distinct from jsonb_build_array(jsonb_build_object('id', sw2, 'endpoint', 'https://web.push.apple.com/QFAKE9w2', 'p256dh', pk1, 'auth', au1))
       or (select array_agg(q->>'id') from jsonb_array_elements(j2->'cards') q) is distinct from array[kw2::text] then
      v := v || 'W2(只有订阅)不对 ';
    end if;
    if jsonb_array_length(j3->'cards') is distinct from 2 or jsonb_array_length(j3->'subs') is distinct from 2 then
      v := v || format('W3 乘开了(cards %s 张、subs %s 个) ',
                       coalesce(jsonb_array_length(j3->'cards'), -1), coalesce(jsonb_array_length(j3->'subs'), -1));
    end if;
    if (select array_agg(q.val->>'id' order by q.ord) from jsonb_array_elements(j3->'cards') with ordinality q(val, ord))
       is distinct from array[kw3a::text, kw3b::text] then
      v := v || 'W3 卡片或顺序不对 ';
    end if;
    if j3->'subs' is distinct from jsonb_build_array(
         jsonb_build_object('id', sw3b, 'endpoint', 'https://web.push.apple.com/QFAKE9w3b', 'p256dh', pk2, 'auth', au2),
         jsonb_build_object('id', sw3a, 'endpoint', 'https://web.push.apple.com/QFAKE9w3a', 'p256dh', pk1, 'auth', au1)) then
      v := v || 'W3 订阅或顺序不对 ';
    end if;
    if (select array_agg(k order by k collate "C") from jsonb_object_keys(j3) k)
       is distinct from array['cards', 'channel', 'subs', 'telegram_id', 'user_id']
       or j3->>'channel' is distinct from 'both' or (j3->>'telegram_id')::bigint is distinct from tg3
       or jsonb_typeof(j3->'telegram_id') is distinct from 'number' then
      v := v || 'W3 外层栏位不对 ';
    end if;
    if exists (select 1 from jsonb_array_elements(j3->'cards') q
                where (select array_agg(k order by k collate "C") from jsonb_object_keys(q) k)
                      is distinct from array['due_day', 'due_kind', 'due_month', 'id', 'last4', 'name', 'paid_through', 'start_on', 'type']) then
      v := v || 'W3 卡片栏位不是那9栏 ';
    end if;
    if not exists (select 1 from jsonb_array_elements(j3->'cards') q
                    where q->>'id' = kw3a::text and q->>'name' = '假卡三甲' and q->>'type' = '信用卡' and q->>'due_kind' = 'monthly'
                      and q->'due_month' = 'null'::jsonb and (q->>'due_day')::int = 20 and q->>'paid_through' = '2026-11'
                      and jsonb_typeof(q->'start_on') = 'string' and q->>'start_on' = '2026-12-01') then
      v := v || 'W3 卡片内容不对 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS12 targets2不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS12:' || sqlerrm));
  end;

  -- PS13. 旧的 targets 结果不变（旧版 card-remind 还在用）：只给连了 Telegram 的——W1、W3 各一列，W2（没连）、W4、W5 不出现；
  --       外层还是刚好 3 栏；W3 的 cards 跟 targets2 的一模一样（同样 2 张、同样顺序；targets2 多的 last4 先拿掉再比）
  total := total + 1;
  begin
    v := '';
    select count(*) filter (where t.x->>'user_id' = w1::text),
           count(*) filter (where t.x->>'user_id' = w3::text),
           count(*) filter (where t.x->>'user_id' in (w2::text, w4::text, w5::text))
      into n, n2, n3 from svc.svc_card_remind_targets() as t(x);
    select t.x into j from svc.svc_card_remind_targets() as t(x) where t.x->>'user_id' = w3::text;
    select t.x into j2 from svc.svc_card_remind_targets2() as t(x) where t.x->>'user_id' = w3::text;
    if n <> 1 or n2 <> 1 or n3 <> 0 then
      v := v || format('出现的人不对(W1 %s、W3 %s、其他 %s 列) ', n, n2, n3);
    end if;
    if (select array_agg(k order by k collate "C") from jsonb_object_keys(j) k) is distinct from array['cards', 'telegram_id', 'user_id']
       or j->'cards' is distinct from (select jsonb_agg(q.val - 'last4' order by q.ord) from jsonb_array_elements(j2->'cards') with ordinality q(val, ord)) or jsonb_array_length(j->'cards') is distinct from 2 then
      v := v || 'W3 跟新的不一样 ';
    end if;
    ok := v = '';
    if ok then pass := pass + 1; else fails := array_append(fails, ('PS13 旧的targets不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PS13:' || sqlerrm));
  end;

  -- PS14. 未登录（anon）、一般登录的人（A 自己）：叫 8 个函数、读 3 张表一律没有权限（只认 insufficient_privilege，共 22 处）；
  --       都没被执行到（A 的 QFAKE9a2 还在、偏好还是 'both'）
  total := total + 1;
  begin
    v := '';
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    perform set_config('role', 'anon', true);
    begin perform svc.svc_push_status(a, 'card_remind', null); v := v || '未登录叫得到status ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_push_subscribe(a, 'https://web.push.apple.com/QFAKE9x1', pk1, au1, 'card_remind'); v := v || '未登录叫得到subscribe ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_push_unsubscribe('https://web.push.apple.com/QFAKE9a2'); v := v || '未登录叫得到unsubscribe ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_push_sub_get(a, 'https://web.push.apple.com/QFAKE9a2'); v := v || '未登录叫得到sub_get ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_push_results('[]'::jsonb); v := v || '未登录叫得到results ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_notify_pref_set(a, 'card_remind', 'app'); v := v || '未登录叫得到pref_set ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_push_test_take(a); v := v || '未登录叫得到test_take ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_card_remind_targets2(); v := v || '未登录叫得到targets2 ';
    exception when insufficient_privilege then null; end;
    begin select count(*) into n from private.push_subs; v := v || '未登录读得到订阅表 ';
    exception when insufficient_privilege then null; end;
    begin select count(*) into n from private.notify_prefs; v := v || '未登录读得到偏好表 ';
    exception when insufficient_privilege then null; end;
    begin select count(*) into n from private.push_test_log; v := v || '未登录读得到测试次数表 ';
    exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    begin perform svc.svc_push_status(a, 'card_remind', null); v := v || '登录的人叫得到status ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_push_subscribe(a, 'https://web.push.apple.com/QFAKE9x1', pk1, au1, 'card_remind'); v := v || '登录的人叫得到subscribe ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_push_unsubscribe('https://web.push.apple.com/QFAKE9a2'); v := v || '登录的人叫得到unsubscribe ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_push_sub_get(a, 'https://web.push.apple.com/QFAKE9a2'); v := v || '登录的人叫得到sub_get ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_push_results('[]'::jsonb); v := v || '登录的人叫得到results ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_notify_pref_set(a, 'card_remind', 'app'); v := v || '登录的人叫得到pref_set ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_push_test_take(a); v := v || '登录的人叫得到test_take ';
    exception when insufficient_privilege then null; end;
    begin perform svc.svc_card_remind_targets2(); v := v || '登录的人叫得到targets2 ';
    exception when insufficient_privilege then null; end;
    begin select count(*) into n from private.push_subs; v := v || '登录的人读得到订阅表 ';
    exception when insufficient_privilege then null; end;
    begin select count(*) into n from private.notify_prefs; v := v || '登录的人读得到偏好表 ';
    exception when insufficient_privilege then null; end;
    begin select count(*) into n from private.push_test_log; v := v || '登录的人读得到测试次数表 ';
    exception when insufficient_privilege then null; end;
    perform set_config('role', 'postgres', true);
    select count(*) into n from private.push_subs s where s.user_id = a and s.endpoint = 'https://web.push.apple.com/QFAKE9a2';
    select np.channel into ch from private.notify_prefs np where np.user_id = a and np.topic = 'card_remind';
    if v = '' and n = 1 and ch = 'both' then pass := pass + 1;
    else fails := array_append(fails, format('PS14 一般用户碰得到:%s（A 的订阅剩 %s 列、偏好 %s）', v, n, coalesce(ch, 'null'))); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('PS14:' || sqlerrm));
  end;

  -- PS15. 删号：auth.users 那列删掉 → 那个人的订阅、偏好、测试次数跟着删（on delete cascade）；别人（E）的不受影响
  total := total + 1;
  begin
    select count(*) into n from private.push_subs s where s.user_id = a;
    select count(*) into n2 from private.notify_prefs np where np.user_id = a;
    select count(*) into n3 from private.push_test_log l where l.user_id = a;
    select count(*) into n5 from private.push_subs s where s.user_id = e;
    delete from auth.users where id = a;
    select (select count(*) from private.push_subs s where s.user_id = a)
         + (select count(*) from private.notify_prefs np where np.user_id = a)
         + (select count(*) from private.push_test_log l where l.user_id = a) into n4;
    select count(*) into n6 from private.push_subs s where s.user_id = e;
    if n >= 1 and n2 >= 1 and n3 >= 1 and n4 = 0 and n6 = n5 then pass := pass + 1;
    else fails := array_append(fails, format('PS15 删号后没跟着删（删前 订阅 %s、偏好 %s、测试次数 %s 列；删后共 %s 列；E 的订阅 %s → %s 列）',
                                             n, n2, n3, n4, n5, n6)); end if;
  exception when others then fails := array_append(fails, ('PS15:' || sqlerrm));
  end;

  raise exception 'VERIFY push: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
