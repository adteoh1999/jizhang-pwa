-- 记账 App · 18 朋友也能用自动记账：开给谁的名单、留原文的开关、两分钟内同样的字来两次、每天清一次。
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/18-auto-friends.sql）。可以重复执行。
-- 前提：01、02、04、14 已经跑过。跑完用 verify-auto-friends.sql 检查；每天清一次的排程在 19-auto-clean-cron.sql。
-- 原则：只新增 3 张表、4 个 svc 函数、1 个每天清的函数；不改任何旧表、旧函数。没有人叫它的时候没有任何影响。
-- 函数一律 security definer + search_path = ''；svc 的只有 service_role 能执行（给 Edge Function auto-key、auto-notify 用）。
--
-- 开给谁（都是一句，跑之前先问用户）：
--   加一个人（邮箱打错就报错、什么都不加）：
--     insert into private.auto_open (user_id) values ((select id from auth.users where email = '他的邮箱'));
--   拿掉（只是不能再拿新密钥，已经有的还能用）：delete from private.auto_open where user_id = '他的 id';
--   要他马上停：先拿掉，再 select svc.svc_auto_key_revoke('他的 id');（反过来他可以自己再拿一把）
--   全部开放：update private.auto_open_all set on_ = true;　　收回：update private.auto_open_all set on_ = false;
-- 站主不用在名单里：auto-key 自己先看 svc_is_owner。

begin;

-- 3 秒拿不到锁就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

-- ---------- 1. 资料表 ----------
-- 开给谁：一个人一行。主键不准空，所以照邮箱找不到人的时候会报错，不会变成别的意思
create table if not exists private.auto_open (
  user_id  uuid        primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

-- 全部开放的开关：只准一行，一开始是关的。跟名单分开，加人打错字不会变成对所有人开放
create table if not exists private.auto_open_all (
  only_one boolean primary key default true check (only_one),
  on_      boolean not null default false
);
insert into private.auto_open_all (only_one, on_) values (true, false) on conflict (only_one) do nothing;

-- 两分钟内同样的字来两次用：只存算过的指纹（不带时间）和登记的时间，不存原文。留 1 天
create table if not exists private.auto_near (
  user_id uuid        not null references auth.users (id) on delete cascade,
  hash    text        not null,
  at      timestamptz not null default now(),
  primary key (user_id, hash)
);

-- 多一层防线：开 RLS、不建 policy（definer 函数不受影响）；外人与一般用户都碰不到
alter table private.auto_open enable row level security;
alter table private.auto_open_all enable row level security;
alter table private.auto_near enable row level security;
revoke all on private.auto_open     from public, anon, authenticated;
revoke all on private.auto_open_all from public, anon, authenticated;
revoke all on private.auto_near     from public, anon, authenticated;

-- ---------- 2. 能不能用、留原文 ----------
-- { can: 在名单里，或全部开放；keep: 有没有打开留原文（没有钥匙是 false）}（只读）
create or replace function svc.svc_auto_extra(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null then raise exception '参数不合格'; end if;
  return jsonb_build_object(
    'can', exists (select 1 from private.auto_open o where o.user_id = p_user) or exists (select 1 from private.auto_open_all a where a.on_),
    'keep', exists (select 1 from private.auto_keys k where k.user_id = p_user and k.keep_samples));
end;
$$;

-- 打开或关掉留原文；回有没有钥匙（没有就什么都不写）。关掉的同时把他留着的原文删掉。
-- 拿人锁：正在存的那一则要嘛先存好、一起删掉，要嘛轮到它时已经关了、存不进去
create or replace function svc.svc_auto_keep(p_user uuid, p_on boolean) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_has boolean;
begin
  if p_user is null or p_on is null then raise exception '参数不合格'; end if;
  perform private.bot_lock_user(p_user);
  update private.auto_keys set keep_samples = p_on where user_id = p_user;
  v_has := found;
  if not p_on then
    delete from private.auto_samples where user_id = p_user;
  end if;
  return v_has;
end;
$$;

-- 存原文：跟 04-auto.sql 的 svc_auto_sample 一样，只差不看是不是站主——谁自己打开了就存谁的。
create or replace function svc.svc_auto_sample_opt(p_user uuid, p_src text, p_text text, p_at timestamptz, p_result text, p_src_raw text default null) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null or p_text is null or p_result is null then
    raise exception '参数不合格';
  end if;
  if p_src is not null and p_src !~ '^[a-z][a-z0-9_]{1,19}$' then
    raise exception 'src 不合格';
  end if;
  perform private.bot_lock_user(p_user);
  if not exists (select 1 from private.auto_keys k
                  where k.user_id = p_user and k.keep_samples) then
    return false;
  end if;
  insert into private.auto_samples (user_id, src, src_raw, text, at, result)
  values (p_user, p_src, left(p_src_raw, 40), left(p_text, 1000), p_at, left(p_result, 40));
  return true;
end;
$$;

-- ---------- 3. 两分钟内同样的字来两次 ----------
-- 两台手机都开着、或同一则通知跳两次，时间差一两秒，去重（连时间一起比）认不出来。p_hash＝那则的字算的指纹，不带时间。
--   第一次、或离上次登记满 120 秒 → 登记，回 {"near": false}
--   120 秒内 → {"near": true, "tx": 第一次记成的那笔，还没记好、没记成、删掉了是 null}；不更新时间，所以第三次一样从第一次算起
-- tx 只看登记以后建的：先登记才记账，第一次记的那笔一定比登记晚。
create or replace function svc.svc_auto_near(p_user uuid, p_src text, p_hash text, p_amount_minor bigint) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_at timestamptz;
begin
  if p_user is null or p_src is null or p_src !~ '^[a-z][a-z0-9_]{1,19}$'
     or p_hash is null or char_length(p_hash) not between 1 and 128
     or p_amount_minor is null or p_amount_minor not between 1 and 9999999999 then
    raise exception '参数不合格';
  end if;
  perform private.bot_lock_user(p_user);
  insert into private.auto_near as m (user_id, hash) values (p_user, p_hash)
    on conflict (user_id, hash) do update set at = now() where m.at <= now() - interval '120 seconds';
  if found then
    return jsonb_build_object('near', false);
  end if;
  select m.at into v_at from private.auto_near m where m.user_id = p_user and m.hash = p_hash;
  return jsonb_build_object('near', true, 'tx', private.bot_tx_json(p_user, (
    select t.id from public.transactions t
     where t.user_id = p_user and t.via = p_src and t.kind = 'expense' and t.amount_minor = p_amount_minor
       and t.created_at >= v_at and not t.deleted
     order by t.created_at, t.id limit 1)));
end;
$$;

-- ---------- 4. 每天清一次 ----------
-- 平常是有人用才顺手清（private.auto_cleanup、auto_app_sync），一直没人用就会留超过说好的 14 天。
-- 一天跑一次、满 13 天就清，所以最多留 14 天。跳过别人正锁着的列（同 auto_cleanup），明天再清。
create or replace function private.auto_cleanup_daily() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.auto_cleanup();
  delete from private.auto_samples where id in
    (select id from private.auto_samples where saved_at < now() - interval '13 days' for update skip locked);
  delete from private.auto_app_asks where (user_id, id) in
    (select user_id, id from private.auto_app_asks where created_at < now() - interval '13 days' for update skip locked);
  delete from private.auto_near where (user_id, hash) in
    (select user_id, hash from private.auto_near where at < now() - interval '1 day' for update skip locked);
end;
$$;

-- ---------- 5. 权限：svc 的只有 service_role 能执行；每天清的谁都不能直接叫（排程用 postgres 跑） ----------
revoke all on function svc.svc_auto_extra(uuid)                                            from public, anon, authenticated;
revoke all on function svc.svc_auto_keep(uuid, boolean)                                    from public, anon, authenticated;
revoke all on function svc.svc_auto_sample_opt(uuid, text, text, timestamptz, text, text)  from public, anon, authenticated;
revoke all on function svc.svc_auto_near(uuid, text, text, bigint)                         from public, anon, authenticated;
revoke all on function private.auto_cleanup_daily()                                        from public, anon, authenticated;
grant execute on function svc.svc_auto_extra(uuid)                                           to service_role;
grant execute on function svc.svc_auto_keep(uuid, boolean)                                   to service_role;
grant execute on function svc.svc_auto_sample_opt(uuid, text, text, timestamptz, text, text) to service_role;
grant execute on function svc.svc_auto_near(uuid, text, text, bigint)                        to service_role;

-- 自己先查一次，不对就整份撤回
do $$
declare
  f text;
begin
  foreach f in array array['svc.svc_auto_extra(uuid)', 'svc.svc_auto_keep(uuid,boolean)', 'svc.svc_auto_sample_opt(uuid,text,text,timestamptz,text,text)',
                           'svc.svc_auto_near(uuid,text,text,bigint)'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute')
       or not has_function_privilege('service_role', f, 'execute') then
      raise exception '权限不对（%），整份撤回', f;
    end if;
  end loop;
end
$$;

notify pgrst, 'reload schema';

commit;
