-- 记账 App · 09 App 推送（卡包到期提醒也推到主屏幕的记账 App）：订阅、偏好、测试次数三张表与 8 个 svc 函数
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/09-push.sql）。可以重复执行。
-- 前提：01-tables.sql、02-private.sql、06-cards.sql、07-card-remind.sql 已经跑过（要用 private／svc 两个 schema、
--       private.telegram_links、public.cards）。跑完用 verify-push.sql 检查。
-- 原则：服务器只新增，不改旧东西——只建 3 张新表与 8 个新函数；不改任何旧表旧函数。旧的 svc_card_remind_targets 不动
--       （旧版 card-remind 还在用它）；新版 card-remind 改叫 svc_card_remind_targets2。
-- 函数一律 security definer + search_path = ''，内容写完整名称；只有 service_role 能执行（给 Edge Function push-sub、card-remind 用）。
-- 订阅网址、金钥只存在 private 表。格式检查跟 _shared/push.ts 一样：网址 https、最多 1024 字；p256dh 87 字、auth 22 字 base64url（不带 =）。
--       推送服务的主机白名单由 Edge Function 在存之前、送出当下各查一次（这里只挡 https 与长度）。

begin;

-- 3 秒拿不到锁就放弃（整个文件撤回、什么都没改）：建外键要短暂锁住 auth.users，不让登录、注册排在后面卡住
set local lock_timeout = '3s';

-- ---------- 1. 资料表 ----------
-- 推送订阅：一台装置（一个订阅网址）一列；订阅网址全站唯一（同一台手机换人登录时改归新的人，见 svc_push_subscribe）。
-- 每人最多 10 列（超过删最旧的）。last_ok_at：最后一次推送成功的时间；fail_count：失败次数（这批只记录、不据此删）。
-- 账号删掉时跟着删。
create table if not exists private.push_subs (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users (id) on delete cascade,
  endpoint   text        not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1024),
  p256dh     text        not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth       text        not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  fail_count int         not null default 0
);
-- 取这个人的订阅、找最旧的用
create index if not exists push_subs_user_idx on private.push_subs (user_id, created_at);

-- 通知偏好：每人每个主题一列（这次只有 card_remind）。没有这一列＝没选过＝照现在（连了 Telegram 就只发 Telegram）。
create table if not exists private.notify_prefs (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  topic      text        not null check (topic in ('card_remind')),
  channel    text        not null check (channel in ('telegram', 'app', 'both')),
  updated_at timestamptz not null default now(),
  primary key (user_id, topic)
);

-- 测试通知的次数（每人每小时最多 5 次）；早于 1 天的列由 svc_push_test_take 顺便删（只删那个人的）。
create table if not exists private.push_test_log (
  user_id uuid        not null references auth.users (id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists push_test_log_user_idx on private.push_test_log (user_id, at);

-- 多一层防线：开 RLS、不建 policy（definer 函数不受影响）；外人与一般用户都碰不到
alter table private.push_subs     enable row level security;
alter table private.notify_prefs  enable row level security;
alter table private.push_test_log enable row level security;
revoke all on private.push_subs     from public, anon, authenticated;
revoke all on private.notify_prefs  from public, anon, authenticated;
revoke all on private.push_test_log from public, anon, authenticated;

-- ---------- 2. svc 函数（Edge Function push-sub、card-remind 用） ----------

-- 这个人这个主题的状态（只读）：{ channel: 'telegram'／'app'／'both'／null（没选过）, tg: 有没有连 Telegram,
--   device: 这台装置（p_endpoint）的订阅是这个人的 'mine'／别人的 'other'／没有 'none'（p_endpoint 是 null 也是 'none'）,
--   subs: 这个人的订阅数 }。参数不对 → 报错「参数不合格」。
create or replace function svc.svc_push_status(p_user uuid, p_topic text, p_endpoint text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null or coalesce(p_topic, '') not in ('card_remind') then raise exception '参数不合格'; end if;
  return jsonb_build_object(
    'channel', (select np.channel from private.notify_prefs np where np.user_id = p_user and np.topic = p_topic),
    'tg', exists (select 1 from private.telegram_links l where l.user_id = p_user),
    'device', case when p_endpoint is null then 'none'
                   when exists (select 1 from private.push_subs s where s.endpoint = p_endpoint and s.user_id = p_user) then 'mine'
                   when exists (select 1 from private.push_subs s where s.endpoint = p_endpoint) then 'other'
                   else 'none' end,
    'subs', (select count(*)::int from private.push_subs s where s.user_id = p_user));
end;
$$;

-- 存这台装置的订阅（push-sub 的 subscribe；主机白名单、金钥 Edge Function 先查过，这里再挡一次格式）：
-- 1. 参数不对（格式同表的检查、topic 不是 card_remind）→ 报错「参数不合格」，什么都不存。
-- 2. 这个人自己的一把锁（同一个人同时来两个请求，一个做完另一个才做）；再锁住这个订阅网址那列（有的话）。
-- 3. 照订阅网址：同一个人已有 → 只换金钥（id 不变）；
--    属于别人（同一台手机换人登录）→ 删掉旧列、插新列（新 id；不原地改：card-remind 拿着旧 id 回报 gone 时才不会删到新主人的列）；
--    没有 → 插新列。
-- 4. 这个人超过 10 个 → 删最旧的（照 created_at、id）：这一台一定留着，其他的照新到旧留 9 个。
-- 5. 偏好：原本没选过（没有那列）或是 'telegram' 才改——连了 Telegram → 'both'，没连 → 'app'；
--    原本是 'app'／'both' 不动（第二台手机按开启，不会把「只要 App」改回两个都要）。回现在的 channel。
create or replace function svc.svc_push_subscribe(p_user uuid, p_endpoint text, p_p256dh text, p_auth text, p_topic text) returns text
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_owner   uuid;
  v_channel text;
begin
  if p_user is null
     or coalesce(p_endpoint, '') !~ '^https://' or length(p_endpoint) > 1024
     or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{87}$'
     or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{22}$'
     or coalesce(p_topic, '') not in ('card_remind') then
    raise exception '参数不合格';
  end if;

  perform pg_advisory_xact_lock(hashtext('push:' || p_user::text));

  select s.user_id into v_owner from private.push_subs s where s.endpoint = p_endpoint for update;
  if v_owner = p_user then
    update private.push_subs s set p256dh = p_p256dh, auth = p_auth where s.endpoint = p_endpoint;
  else
    if v_owner is not null then
      delete from private.push_subs s where s.endpoint = p_endpoint;
    end if;
    insert into private.push_subs (user_id, endpoint, p256dh, auth) values (p_user, p_endpoint, p_p256dh, p_auth);
  end if;

  delete from private.push_subs d
   where d.id in (select s.id from private.push_subs s
                   where s.user_id = p_user and s.endpoint <> p_endpoint
                   order by s.created_at desc, s.id desc
                  offset 9);

  select np.channel into v_channel from private.notify_prefs np where np.user_id = p_user and np.topic = p_topic for update;
  if v_channel is null or v_channel = 'telegram' then
    v_channel := case when exists (select 1 from private.telegram_links l where l.user_id = p_user) then 'both' else 'app' end;
    insert into private.notify_prefs (user_id, topic, channel, updated_at) values (p_user, p_topic, v_channel, now())
    on conflict (user_id, topic) do update set channel = excluded.channel, updated_at = excluded.updated_at;
  end if;
  return v_channel;
end;
$$;

-- 删这台装置的订阅（push-sub 的 unsubscribe）：照订阅网址删，不管是谁的（拿得到订阅网址＝拿着那台手机）；回有没有删到。
create or replace function svc.svc_push_unsubscribe(p_endpoint text) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_n int;
begin
  if p_endpoint is null then raise exception '参数不合格'; end if;
  delete from private.push_subs s where s.endpoint = p_endpoint;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- 取这个人这台装置的订阅（只读；push-sub 的 test 用）：{ id, endpoint, p256dh, auth }；不是这个人的（或没有）回 null。
create or replace function svc.svc_push_sub_get(p_user uuid, p_endpoint text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)
    from private.push_subs s
   where s.endpoint = p_endpoint and s.user_id = p_user;
$$;

-- 推送结果（card-remind、push-sub 送完叫一次）：p_results＝[{ id: 订阅 id, r: 'ok'／'gone'／'fail' }]。
-- 1. 先把整个阵列检查完：不是阵列、某项不是物件、id 不是 uuid、r 不是三种之一 → 报错「参数不合格」，一列都不改。
-- 2. ok → last_ok_at 记现在、fail_count 归零；gone（推送服务说失效：404／410）→ 删掉；fail → fail_count + 1（只记录）。
--    id 不存在（例如刚被删掉）就什么都不做；空阵列什么都不做。
create or replace function svc.svc_push_results(p_results jsonb) returns void
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_results is null or jsonb_typeof(p_results) <> 'array' then raise exception '参数不合格'; end if;
  if exists (select 1 from jsonb_array_elements(p_results) as t(x)
              where jsonb_typeof(t.x) <> 'object'
                 or coalesce(t.x->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                 or coalesce(t.x->>'r', '') not in ('ok', 'gone', 'fail')) then
    raise exception '参数不合格';
  end if;

  update private.push_subs s set last_ok_at = now(), fail_count = 0
   where s.id in (select (t.x->>'id')::uuid from jsonb_array_elements(p_results) as t(x) where t.x->>'r' = 'ok');
  update private.push_subs s set fail_count = s.fail_count + 1
   where s.id in (select (t.x->>'id')::uuid from jsonb_array_elements(p_results) as t(x) where t.x->>'r' = 'fail');
  delete from private.push_subs s
   where s.id in (select (t.x->>'id')::uuid from jsonb_array_elements(p_results) as t(x) where t.x->>'r' = 'gone');
end;
$$;

-- 选这个人这个主题要发到哪（push-sub 的 set-channel）：channel＝'telegram'／'app'／'both'；值不对 → 「参数不合格」。
-- 不检查有没有连 Telegram（没连时选 telegram／both 只是发不出 Telegram；App 那边会停用那两项）。
create or replace function svc.svc_notify_pref_set(p_user uuid, p_topic text, p_channel text) returns void
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null or coalesce(p_topic, '') not in ('card_remind')
     or coalesce(p_channel, '') not in ('telegram', 'app', 'both') then
    raise exception '参数不合格';
  end if;
  insert into private.notify_prefs (user_id, topic, channel, updated_at) values (p_user, p_topic, p_channel, now())
  on conflict (user_id, topic) do update set channel = excluded.channel, updated_at = excluded.updated_at;
end;
$$;

-- 测试通知限次（push-sub 的 test）：这个人的锁（跟 subscribe 同一把）→ 删这个人 1 天前的列 →
-- 最近 1 小时已有 5 列 → 回 false；不然记一列 → 回 true。
create or replace function svc.svc_push_test_take(p_user uuid) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null then raise exception '参数不合格'; end if;
  perform pg_advisory_xact_lock(hashtext('push:' || p_user::text));
  delete from private.push_test_log l where l.user_id = p_user and l.at < now() - interval '1 day';
  if (select count(*) from private.push_test_log l where l.user_id = p_user and l.at > now() - interval '1 hour') >= 5 then
    return false;
  end if;
  insert into private.push_test_log (user_id) values (p_user);
  return true;
end;
$$;

-- 要提醒的人与卡（只读；新版 card-remind 用，旧的 svc_card_remind_targets 不动）：
-- 人＝连了 Telegram 或有推送订阅的人，而且至少一张没删、有到期日（due_kind 不是 none）的卡（一张都没有的人不出现）。
-- 每列 { user_id, telegram_id（没连是 null）, channel（卡包提醒的选择；没选过是 null）,
--        cards: [跟旧 targets 一样的 8 栏，照 id 排], subs: [{ id, endpoint, p256dh, auth }，照 created_at、id 排；没有是 []] }，
--   照 user_id 排。
-- cards、subs 各用自己的相关子查询聚合：不能同时 join 卡片与订阅再聚合（2 张卡 × 2 个订阅会乘成 4＋4、同一台推两次）。
-- 「至少一张卡」用 where exists 明写（旧 targets 靠 inner join；这里人名单另外来，要自己挡）。
-- telegram_links 的 user_id 唯一、notify_prefs 主键 (user_id, topic)：两个 left join 都最多一列，不会让人重复。
create or replace function svc.svc_card_remind_targets2() returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('user_id', u.user_id, 'telegram_id', l.telegram_id, 'channel', np.channel,
           'cards', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'type', c.type, 'due_kind', c.due_kind,
                                                                  'due_month', c.due_month, 'due_day', c.due_day,
                                                                  'paid_through', c.paid_through, 'start_on', c.start_on)
                                               order by c.id)
                                from public.cards c
                               where c.user_id = u.user_id and not c.deleted and c.due_kind <> 'none'), '[]'::jsonb),
           'subs', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)
                                              order by s.created_at, s.id)
                               from private.push_subs s
                              where s.user_id = u.user_id), '[]'::jsonb))
    from (select tl.user_id from private.telegram_links tl
          union
          select ps.user_id from private.push_subs ps) u
    left join private.telegram_links l on l.user_id = u.user_id
    left join private.notify_prefs np on np.user_id = u.user_id and np.topic = 'card_remind'
   where exists (select 1 from public.cards c where c.user_id = u.user_id and not c.deleted and c.due_kind <> 'none')
   order by u.user_id;
$$;

-- 权限：只有 service_role 能执行（照 02-private.sql、07-card-remind.sql）
revoke all on function svc.svc_push_status(uuid, text, text)                from public, anon, authenticated;
revoke all on function svc.svc_push_subscribe(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function svc.svc_push_unsubscribe(text)                       from public, anon, authenticated;
revoke all on function svc.svc_push_sub_get(uuid, text)                     from public, anon, authenticated;
revoke all on function svc.svc_push_results(jsonb)                          from public, anon, authenticated;
revoke all on function svc.svc_notify_pref_set(uuid, text, text)            from public, anon, authenticated;
revoke all on function svc.svc_push_test_take(uuid)                         from public, anon, authenticated;
revoke all on function svc.svc_card_remind_targets2()                       from public, anon, authenticated;
grant execute on function svc.svc_push_status(uuid, text, text)                to service_role;
grant execute on function svc.svc_push_subscribe(uuid, text, text, text, text) to service_role;
grant execute on function svc.svc_push_unsubscribe(text)                       to service_role;
grant execute on function svc.svc_push_sub_get(uuid, text)                     to service_role;
grant execute on function svc.svc_push_results(jsonb)                          to service_role;
grant execute on function svc.svc_notify_pref_set(uuid, text, text)            to service_role;
grant execute on function svc.svc_push_test_take(uuid)                         to service_role;
grant execute on function svc.svc_card_remind_targets2()                       to service_role;

-- ======================= 结尾：让 PostgREST 重新读函数清单，然后提交 =======================
notify pgrst, 'reload schema';
commit;
