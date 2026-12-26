-- 记账 App · 17 头像（v5.3）：多一张私有表 private.avatars、两个 svc 函数；pocket_json 每个成员多一栏 av（照片的版本号）
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/17-avatar.sql）。可以重复执行。
-- 前提：15-pocket-color.sql 已经跑过。跑过这个档以后不能再单独跑 12、15（15 自己会停下来；会把 av 盖掉，大家变回字）。
--       跑完用 verify-avatar.sql、verify-pocket.sql、verify-pocket-color.sql、verify-v49.sql 检查。
-- 部署顺序：这个档 → pocket 函数 → App。旧的 pocket 函数、旧的 App 照常（多出来的 av 它们不看）。
-- 谁看得到：只有现在跟他同一个 Pocket 的人。照片没有公开网址，只有 Edge Function pocket 查过身份才拿得到。
-- 照片是 256×256 的 JPEG（base64 文字）；宽高、附带的资料由 pocket 函数查过、拿掉才送来，这里只挡样子不对的和太长的。

begin;

-- 建表要锁 auth.users（外键）：3 秒拿不到就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

do $$ begin
  if not exists (select 1 from pg_attribute a where a.attrelid = to_regclass('private.pockets') and a.attname = 'color' and not a.attisdropped) then
    raise exception '15 还没跑过，先跑 15-pocket-color.sql';
  end if;
end $$;

-- ---------- 1. 照片 ----------
-- 一人一行，删账号跟着删。v：随机版本号，每换一次就换，App 用它认手机里有没有这一张；拿掉照片＝v、jpeg 都清空。
-- day、times：那天（马来西亚时间）换过几次，拿掉照片时留着，不然「拿掉再放」就能绕过一天 20 次。81920＝60 KB 的 base64。
create table if not exists private.avatars (
  user_id uuid primary key references auth.users (id) on delete cascade,
  v       uuid,
  jpeg    text,
  day     date,
  times   int  not null default 0,
  constraint avatars_pair check ((v is null) = (jpeg is null)),
  constraint avatars_size check (char_length(jpeg) <= 81920)
);
alter table private.avatars enable row level security;
revoke all on private.avatars from public, anon, authenticated;

-- ---------- 2. 函数 ----------

-- 跟 15 比只多 av：现任成员照片的版本号，没有照片、已经退出＝null。其他一字不差
create or replace function private.pocket_json(p_pocket uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', k.id, 'name', k.name, 'limit_minor', k.limit_minor, 'color', k.color, 'owner', k.owner = p_user,
    'members', (
      select jsonb_agg(jsonb_build_object(
               'no', m.no, 'slot', m.slot, 'name', m.name, 'me', m.user_id = p_user, 'owner', m.user_id = k.owner, 'left', m.left_at is not null,
               'av', case when m.left_at is null then (select a.v from private.avatars a where a.user_id = m.user_id) end,
               'spent', case when m.user_id <> p_user then coalesce(x.spent, 0) end,
               'by', case when m.user_id <> p_user then coalesce(x.by, '{}'::jsonb) end) order by m.no)
        from private.pocket_members m
        left join (
          select g.user_id, sum(g.spent) as spent, jsonb_object_agg(g.key, g.spent) as by
            from (select d.user_id, private.pocket_key(k.id, d.occurred_on) as key, sum(d.spent) as spent
                    from (select s.user_id, s.occurred_on, sum(s.amount_minor) as spent from private.pocket_shown(k.id) s group by s.user_id, s.occurred_on) d
                   group by 1, 2) g
           group by g.user_id) x on x.user_id = m.user_id
       where m.pocket_id = k.id),
    'rules', (
      select coalesce(jsonb_agg(jsonb_build_object('from', case when r.from_on > '-infinity' then r.from_on end, 'mode', r.mode,
                                                   'starts', r.starts_on, 'ends', r.ends_on, 'limit_minor', r.limit_minor) order by r.from_on), '[]'::jsonb)
        from private.pocket_rules r where r.pocket_id = k.id),
    'invite', case when k.owner = p_user and k.invite_expires > now() then jsonb_build_object('code', k.invite_code, 'expires_at', k.invite_expires) end)
    from private.pockets k where k.id = p_pocket;
$$;

-- 拿一张照片：Pocket、第几号都不带＝自己的；有带＝那个 Pocket 的第几号，而且问的人和被看的人现在都要在里面。
-- 不是成员、已经退出、没有照片、没有这个 Pocket、只带一个：一律回同一句 {"v": null}，分不出是哪一种
create or replace function svc.svc_avatar_get(p_user uuid, p_pocket uuid default null, p_no int default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object('v', a.v, 'jpeg', a.jpeg)
      from private.avatars a
     where a.v is not null
       and a.user_id = case
             when p_pocket is null and p_no is null then p_user
             else (select m.user_id
                     from private.pocket_members m
                     join private.pocket_members me on me.pocket_id = m.pocket_id and me.user_id = p_user and me.left_at is null
                    where m.pocket_id = p_pocket and m.no = p_no and m.left_at is null) end),
    jsonb_build_object('v', null));
$$;

-- 换（或拿掉）自己的照片。p_user 是 Edge Function 查过身份的人，所以改不到别人的。
-- 样子不对的在碰表以前就回 bad：让表的检查去挡的话，报错会把整列（含照片）写进日志。
-- 先放一列、锁住它再数次数：两台手机同时送也不会超过 20
create or replace function svc.svc_avatar_set(p_user uuid, p_jpeg text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  today date := private.pocket_day(now());
  used  int;
  nv    uuid;
begin
  if p_jpeg is null then
    update private.avatars a set v = null, jpeg = null where a.user_id = p_user;
    return jsonb_build_object('r', 'ok', 'v', null);
  end if;
  if char_length(p_jpeg) > 81920 or char_length(p_jpeg) % 4 <> 0 or p_jpeg !~ '^/9j/[A-Za-z0-9+/]+={0,2}$' then
    return jsonb_build_object('r', 'bad');
  end if;
  insert into private.avatars (user_id) values (p_user) on conflict do nothing;
  select case when a.day = today then a.times else 0 end into used from private.avatars a where a.user_id = p_user for update;
  if used >= 20 then return jsonb_build_object('r', 'limited'); end if;
  update private.avatars a set v = gen_random_uuid(), jpeg = p_jpeg, day = today, times = used + 1 where a.user_id = p_user returning a.v into nv;
  return jsonb_build_object('r', 'ok', 'v', nv);
end;
$$;

-- ---------- 3. 权限 ----------
revoke all on function private.pocket_json(uuid, uuid) from public, anon, authenticated;
revoke all on function svc.svc_avatar_get(uuid, uuid, int) from public, anon, authenticated;
revoke all on function svc.svc_avatar_set(uuid, text) from public, anon, authenticated;
grant execute on function svc.svc_avatar_get(uuid, uuid, int) to service_role;
grant execute on function svc.svc_avatar_set(uuid, text) to service_role;

-- ---------- 4. 自己先查一次，不对就整份撤回 ----------
do $$
declare
  svcs text[] := array['svc.svc_avatar_get(uuid,uuid,int)', 'svc.svc_avatar_set(uuid,text)'];
  fns  text[] := svcs || array['private.pocket_json(uuid,uuid)'];
begin
  if exists (select 1 from unnest(fns) f(sig) where to_regprocedure(f.sig) is null)
     or exists (select 1 from pg_proc p where p.pronamespace = 'svc'::regnamespace and p.proname like 'svc\_avatar\_%' group by p.proname having count(*) > 1) then
    raise exception '函数不对，整份撤回';
  end if;
  if exists (select 1 from unnest(fns) f(sig), unnest(array['anon', 'authenticated']) r(rl) where has_function_privilege(r.rl, f.sig, 'execute'))
     or exists (select 1 from unnest(svcs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then
    raise exception '权限不对，整份撤回';
  end if;
  if not exists (select 1 from pg_class c where c.oid = 'private.avatars'::regclass and c.relrowsecurity)
     or not exists (select 1 from pg_constraint k where k.conrelid = 'private.avatars'::regclass and k.contype = 'f' and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c')
     or exists (select 1 from unnest(array['anon', 'authenticated']) r(rl), unnest(array['select', 'insert', 'update', 'delete']) p(pr) where has_table_privilege(r.rl, 'private.avatars', p.pr)) then
    raise exception '照片的表不对，整份撤回';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
