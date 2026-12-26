-- 记账 App · 15 Pocket 的颜色（v5.2）：private.pockets 多一栏 color，改 pocket_json、svc_pocket_create、svc_pocket_edit
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/15-pocket-color.sql）。可以重复执行。
-- 前提：12-pocket-period.sql 已经跑过。跑过这个档以后不能再单独跑 12（会把旧的两个函数建回来，同名两个，12 自己的检查会整份撤回）。
--       跑完用 verify-pocket-color.sql、verify-pocket.sql、verify-v49.sql 检查。
-- 部署顺序：这个档 → pocket 函数 → App。旧的 pocket 函数、旧的 App 照样叫得到（新的参数有预设值），看到的是柠檬色。
-- 原则：没选过＝空的＝柠檬，所以现有的 Pocket 不用写任何东西；没给颜色＝不改，旧版的手机改名字、额度，选好的颜色留着。
--       只有建的人能改（edit 本来就先确认），大家看到同一个。颜色的 key 跟 js/pocket.js 的 TONES、pocket 函数的 PK_TONES 是同一套，要改三边一起改。

begin;

-- 改表要锁 private.pockets：3 秒拿不到就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

do $$ begin
  if to_regclass('private.pocket_rules') is null then raise exception '12 还没跑过，先跑 12-pocket-period.sql'; end if;
  if to_regclass('private.avatars') is not null then raise exception '17 已经跑过，不要再跑 15（会把头像盖掉）'; end if;
end $$;

-- ---------- 1. 栏位 ----------
alter table private.pockets add column if not exists color text
  constraint pockets_color check (color in ('lemon', 'aqua', 'orange', 'lilac', 'mint', 'sky'));

-- 参数变多的两个：先删旧的再建新的（理由同 12）
drop function if exists svc.svc_pocket_create(uuid, uuid, text, bigint, text, text, date, date);
drop function if exists svc.svc_pocket_edit(uuid, uuid, text, bigint, text, date, date, text);

-- ---------- 2. 函数（跟 12 比只多颜色，其他一字不差） ----------

-- 多一个栏位 color；没选过是 null，App 当柠檬
create or replace function private.pocket_json(p_pocket uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', k.id, 'name', k.name, 'limit_minor', k.limit_minor, 'color', k.color, 'owner', k.owner = p_user,
    'members', (
      select jsonb_agg(jsonb_build_object(
               'no', m.no, 'slot', m.slot, 'name', m.name, 'me', m.user_id = p_user, 'owner', m.user_id = k.owner, 'left', m.left_at is not null,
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

-- 多 p_color：没给＝空的。同一个编号重按（12 写的规则不变）：会照内容改的那几种，给了颜色也一起改
create or replace function svc.svc_pocket_create(p_user uuid, p_id uuid, p_name text, p_limit bigint, p_me text, p_mode text default null, p_starts date default null, p_ends date default null, p_color text default null) returns uuid
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  perform pg_advisory_xact_lock(hashtext('pocket:' || p_user::text));
  perform 1 from private.pockets k where k.id = p_id and k.owner = p_user for update;
  if found then
    if p_mode is not null and exists (select 1 from public.transactions t where t.pocket_id = p_id) then return p_id; end if;
    if private.pocket_rule_set(p_id, p_mode, p_starts, p_ends, p_limit, null, private.pocket_day(now())) = 'ok' then
      update private.pockets k set name = p_name, limit_minor = p_limit, color = coalesce(p_color, k.color) where k.id = p_id;
      update private.pocket_members m set name = p_me where m.pocket_id = p_id and m.user_id = p_user;
    end if;
    return p_id;
  end if;
  if (select count(*) from private.pockets k where k.owner = p_user) >= 20 then return null; end if;
  if exists (select 1 from public.transactions t where t.pocket_id = p_id) then raise exception '编号用过了'; end if;
  insert into private.pockets (id, owner, name, limit_minor, color) values (p_id, p_user, p_name, p_limit, p_color);
  insert into private.pocket_members (pocket_id, user_id, no, slot, name) values (p_id, p_user, 1, 0, p_me);
  if private.pocket_rule_set(p_id, p_mode, p_starts, p_ends, p_limit, null, private.pocket_day(now())) <> 'ok' then raise exception '参数不合格'; end if;
  return p_id;
end;
$$;

-- 多 p_color：没给＝不改
create or replace function svc.svc_pocket_edit(p_user uuid, p_pocket uuid, p_name text, p_limit bigint, p_mode text default null, p_starts date default null, p_ends date default null, p_was text default null, p_color text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v text;
begin
  if p_mode is not null and p_was is null then raise exception '参数不合格'; end if;
  perform 1 from private.pockets k where k.id = p_pocket and k.owner = p_user for update;
  if not found then return 'false'::jsonb; end if;
  v := private.pocket_rule_set(p_pocket, p_mode, p_starts, p_ends, p_limit, p_was, private.pocket_day(now()));
  if v <> 'ok' then return to_jsonb(v); end if;
  update private.pockets k set name = p_name, limit_minor = p_limit, color = coalesce(p_color, k.color) where k.id = p_pocket;
  return 'true'::jsonb;
end;
$$;

-- ---------- 3. 权限 ----------
revoke all on function private.pocket_json(uuid, uuid) from public, anon, authenticated;
revoke all on function svc.svc_pocket_create(uuid, uuid, text, bigint, text, text, date, date, text) from public, anon, authenticated;
revoke all on function svc.svc_pocket_edit(uuid, uuid, text, bigint, text, date, date, text, text) from public, anon, authenticated;
grant execute on function svc.svc_pocket_create(uuid, uuid, text, bigint, text, text, date, date, text) to service_role;
grant execute on function svc.svc_pocket_edit(uuid, uuid, text, bigint, text, date, date, text, text) to service_role;

-- ---------- 4. 自己先查一次，不对就整份撤回 ----------
do $$
declare
  svcs text[] := array['svc.svc_pocket_create(uuid,uuid,text,bigint,text,text,date,date,text)', 'svc.svc_pocket_edit(uuid,uuid,text,bigint,text,date,date,text,text)'];
  fns  text[] := svcs || array['private.pocket_json(uuid,uuid)'];
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'svc'::regnamespace and p.proname like 'svc\_pocket\_%' group by p.proname having count(*) > 1) then
    raise exception '有同名的两个函数，整份撤回';
  end if;
  if exists (select 1 from unnest(fns) f(sig) where to_regprocedure(f.sig) is null) then raise exception '少了函数，整份撤回'; end if;
  if exists (select 1 from unnest(fns) f(sig), unnest(array['anon', 'authenticated']) r(rl) where has_function_privilege(r.rl, f.sig, 'execute'))
     or exists (select 1 from unnest(svcs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then
    raise exception '权限不对，整份撤回';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
