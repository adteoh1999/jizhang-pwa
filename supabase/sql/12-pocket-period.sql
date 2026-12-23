-- 记账 App · 12 Pocket 多久重新算（v4.9）：一张规则表、3 个新的内部函数、改 pocket_json 和 3 个 svc 函数
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/12-pocket-period.sql）。可以重复执行。
-- 前提：11-pocket.sql 已经跑过。跑过这个档以后不能再单独跑 11（会把旧的三个函数建回来），11 开头有一道挡；
--       以后要改 11 里别的函数（例如加入），另写一个新档。跑完用 verify-pocket.sql、verify-v49.sql 检查。
-- 部署顺序：这个档 → pocket 函数 → App。旧的 pocket 函数、v4.8 的 App 照样叫得到（新的参数都有预设值）。
-- 原则：账目表一个字都不动；账本身不会被改，变的只是「算在哪一期」。旧的表也不加栏位。
--       没有规则＝不重新算，所以现有的 Pocket 不用写任何东西。每一笔账永远刚好算在一期里。
-- 权限跟 11 一样：svc 函数只有 service_role 能执行，private 的谁都不能直接叫。

begin;

-- 建外键要锁 private.pockets：3 秒拿不到就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

-- ---------- 1. 规则表 ----------
-- 一列＝从 from_on 那天开始用什么规则。哪一天归哪一列：from_on 不晚过那天的最后一列。
--   month：1 号到月底一期。custom：starts_on 到 ends_on 一期（开始以前、又归这列管的也算进来：先买好的机票）。
--   有列的话，最早那列一定从 -infinity 开始；自定义后面那列一定从它结束的隔天开始，中间不会有空的日子。
-- limit_minor：这一段的额度。private.pockets.limit_minor 永远等于最后一列的（v4.8 只看那个）。
create table if not exists private.pocket_rules (
  pocket_id   uuid   not null references private.pockets (id) on delete cascade,
  from_on     date   not null default '-infinity',
  mode        text   not null check (mode in ('month', 'custom')),
  starts_on   date,
  ends_on     date,
  limit_minor bigint not null check (limit_minor between 1 and 9999999999),
  primary key (pocket_id, from_on),
  constraint pocket_rules_dates check (case when mode = 'custom'
    then starts_on is not null and ends_on is not null and starts_on >= '2000-01-01' and starts_on <= ends_on and ends_on <= '2099-12-31' and from_on <= starts_on
    else starts_on is null and ends_on is null end)
);
alter table private.pocket_rules enable row level security;
revoke all on private.pocket_rules from public, anon, authenticated;

-- 参数变多的三个：先删旧的再建新的，不然同名两个，PostgREST 分不出要叫哪一个（同一个交易，外面看不到中间的样子）
drop function if exists svc.svc_pocket_rows(uuid, uuid, int);
drop function if exists svc.svc_pocket_create(uuid, uuid, text, bigint, text);
drop function if exists svc.svc_pocket_edit(uuid, uuid, text, bigint);

-- ---------- 2. 内部函数 ----------

-- 那一刻在马来西亚是几号（同 04-auto.sql、App 的 todayMY）
create or replace function private.pocket_day(p_at timestamptz) returns date
language sql stable security definer set search_path = '' as $$
  select (p_at at time zone 'Asia/Kuala_Lumpur')::date;
$$;

-- 那天的账算在哪一期：all（不重新算）｜2026-12（按月）｜2026-12-24（自定义，用开始日期当名字）｜next（自定义结束以后、下一期还没开）。
-- App 有一样的一套（js/pocket-period.js 的 periodKey），两边要一起改。
create or replace function private.pocket_key(p_pocket uuid, p_day date) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when r.mode = 'month' then to_char(p_day::timestamp, 'YYYY-MM')
                when p_day <= r.ends_on then to_char(r.starts_on::timestamp, 'YYYY-MM-DD')
                else 'next' end
      from private.pocket_rules r where r.pocket_id = p_pocket and r.from_on <= p_day order by r.from_on desc limit 1), 'all');
$$;

-- 设规则（建、改共用）。呼叫的人先锁住 Pocket 那一列、确认是建的人；回 ok 才可以接着改名字和额度。
--   p_mode：none｜month｜custom（改现在这一期）｜next（接着开新的一期）｜null（没动，只改额度；v4.8 都是这样）。
--   p_was：App 以为现在是什么（none｜month｜最后一期的开始日期）。对不上 → changed：另一台手机画面还是旧的，不能把分期盖掉。null＝不比（建的时候）。
--   overlap：跟别的一期重叠。changed、overlap 都什么都没改。
-- 结束了的那一期，里面有账才留着（用户 12-23）：年份打错、建好就「结束了」的，改对日期（custom）或改成每个月，不会多一期空的。
-- 「算不算新的一期」由 App 决定（custom 或 next），这里不猜：画面怎么说就怎么做。App 以为里面没有账、送来直接改，其实有（别人刚记的）→ changed，不能盖掉。
create or replace function private.pocket_rule_set(p_pocket uuid, p_mode text, p_starts date, p_ends date, p_limit bigint, p_was text, p_today date) returns text
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  l     private.pocket_rules;  -- 最后一列（没有列时每一栏都是 null）
  b     private.pocket_rules;  -- 新的一列前面那一列
  v_old bigint;                -- 以前最后一段按月的额度
  v_keep boolean;              -- 最后一期结束了、里面有账：要留着
begin
  if p_mode not in ('none', 'month', 'custom', 'next') then raise exception '参数不合格'; end if;
  select * into l from private.pocket_rules r where r.pocket_id = p_pocket order by r.from_on desc limit 1;
  if p_mode is null then
    p_mode := coalesce(l.mode, 'none'); p_starts := l.starts_on; p_ends := l.ends_on; p_was := null;
  end if;

  -- 已经是这个内容（没收到回应又送一次）→ 不多加列；自定义日期一样就只改额度
  if (p_mode = 'none' and l.mode is null) or (p_mode = 'month' and l.mode = 'month' and l.limit_minor = p_limit) then return 'ok'; end if;
  if l.mode = 'custom' and l.starts_on = p_starts and l.ends_on = p_ends and (p_mode = 'custom' or (p_mode = 'next' and l.limit_minor = p_limit)) then
    update private.pocket_rules r set limit_minor = p_limit where r.pocket_id = p_pocket and r.from_on = l.from_on;
    return 'ok';
  end if;

  if p_was <> (case when l.mode is null then 'none' when l.mode = 'month' then 'month' else to_char(l.starts_on::timestamp, 'YYYY-MM-DD') end) then
    return 'changed';
  end if;

  v_keep := l.mode = 'custom' and l.ends_on < p_today and exists (select 1 from private.pocket_shown(p_pocket) s where s.occurred_on between l.from_on and l.ends_on);
  if p_mode = 'none' then
    delete from private.pocket_rules r where r.pocket_id = p_pocket;
    return 'ok';
  elsif p_mode = 'month' then
    if l.mode is null then
      insert into private.pocket_rules (pocket_id, mode, limit_minor) values (p_pocket, 'month', p_limit) returning * into l;
    elsif l.mode = 'custom' then
      -- 以前本来就按月的：先接回原本的额度，以前的月份才不会变
      select r.limit_minor into v_old from private.pocket_rules r where r.pocket_id = p_pocket and r.mode = 'month' order by r.from_on desc limit 1;
      if v_keep then  -- 结束了：那一期留着，隔天起按月
        insert into private.pocket_rules (pocket_id, from_on, mode, limit_minor) values (p_pocket, l.ends_on + 1, 'month', coalesce(v_old, p_limit)) returning * into l;
      else            -- 还没结束、或空的：直接改成按月，前面本来按月的就接回去
        delete from private.pocket_rules r where r.pocket_id = p_pocket and r.from_on = l.from_on;
        select * into b from private.pocket_rules r where r.pocket_id = p_pocket order by r.from_on desc limit 1;
        if b.mode = 'month' then
          l := b;
        else
          insert into private.pocket_rules (pocket_id, from_on, mode, limit_minor) values (p_pocket, l.from_on, 'month', coalesce(v_old, p_limit)) returning * into l;
        end if;
      end if;
    end if;
    -- 新的额度从这个月 1 号起，之前的月份不变
    if l.limit_minor <> p_limit then
      insert into private.pocket_rules (pocket_id, from_on, mode, limit_minor)
      values (p_pocket, greatest(l.from_on, date_trunc('month', p_today::timestamp)::date), 'month', p_limit)
      on conflict (pocket_id, from_on) do update set limit_minor = excluded.limit_minor;
    end if;
  else
    if p_mode = 'next' then
      if l.mode is distinct from 'custom' or p_starts <= l.ends_on then return 'overlap'; end if;
      b := l;
    else
      if v_keep and p_starts > l.ends_on then return 'changed'; end if;
      if exists (select 1 from private.pocket_rules r where r.pocket_id = p_pocket and r.mode = 'custom' and r.ends_on >= p_starts and r.from_on <> l.from_on) then
        return 'overlap';
      end if;
      -- 换掉现在这一期；开始日期以后的按月那几列也拿掉（知道的限制：那几个月改过的额度会忘掉，账不会错）
      delete from private.pocket_rules r where r.pocket_id = p_pocket and ((r.mode = 'custom' and r.from_on = l.from_on) or (r.mode = 'month' and r.from_on >= p_starts));
      select * into b from private.pocket_rules r where r.pocket_id = p_pocket order by r.from_on desc limit 1;
    end if;
    insert into private.pocket_rules (pocket_id, from_on, mode, starts_on, ends_on, limit_minor)
    values (p_pocket, case when b.mode is null then '-infinity' when b.mode = 'month' then p_starts else b.ends_on + 1 end, 'custom', p_starts, p_ends, p_limit);
  end if;

  -- 平常用不到；没有这一条，一直加的话朋友的整份清单会慢到打不开
  if (select count(*) from private.pocket_rules r where r.pocket_id = p_pocket) > 400 then raise exception '分期太多'; end if;
  return 'ok';
end;
$$;

-- 一个 Pocket 给 p_user 看的样子（呼叫的人先确认他是现任成员）。跟 11 比多两样，其他栏位不变：
--   rules：规则，旧到新；最早那列的 from 是 null。没有＝[]。
--   by：别人每一期各花了多少 { 期名: 合计 }，跟 spent（从头到现在）同一次加出来；没花的是 {}，自己的是 null（App 照本机的账算）。
-- 先照每个人每一天加好，再换期名：同一天只问一次。
create or replace function private.pocket_json(p_pocket uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', k.id, 'name', k.name, 'limit_minor', k.limit_minor, 'owner', k.owner = p_user,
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

-- ---------- 3. svc 函数（Edge Function pocket 用） ----------

-- 跟 11 一样，多两个参数：p_key 给了就只回那一期的，加上日期晚过 p_after 的（「以后的账」）；笔数、还有没有更早的也只算这些。没给＝全部。
create or replace function svc.svc_pocket_rows(p_user uuid, p_pocket uuid, p_n int, p_key text default null, p_after date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(p_n, 0) not between 1 and 3000 then raise exception '参数不合格'; end if;
  if not exists (select 1 from private.pocket_members m where m.pocket_id = p_pocket and m.user_id = p_user and m.left_at is null) then
    return null;
  end if;
  return (
    with o as (
      select s.*, m.no, row_number() over (order by s.occurred_on desc, s.created_at desc, m.no, s.tx_id) as rn
        from private.pocket_shown(p_pocket) s
        join private.pocket_members m on m.pocket_id = p_pocket and m.user_id = s.user_id
       where s.user_id <> p_user and (p_key is null or private.pocket_key(p_pocket, s.occurred_on) = p_key or s.occurred_on > p_after))
    select jsonb_build_object(
      'pocket', private.pocket_json(p_pocket, p_user),
      'rows', coalesce(jsonb_agg(jsonb_build_object('id', o.tx_id, 'no', o.no, 'amount_minor', o.amount_minor, 'note', o.note,
                                                    'occurred_on', o.occurred_on, 'created_at', o.created_at,
                                                    'cat_name', o.cat_name, 'cat_icon', o.cat_icon, 'mark', o.mark)
                                 order by o.rn) filter (where o.rn <= p_n), '[]'::jsonb),
      'more', count(*) > p_n)
      from o);
end;
$$;

-- 跟 11 一样（同一个编号重按不会多一个、最多 20 个、用过的编号不收），多了照内容设规则。
-- 知道的限制同 11：两次内容不同、第 1 次晚到的话会盖掉第 2 次，规则也一样；后来已经开了下一期、对不上的就整个不改。
-- 已经有人记账的，带规则的重送整个不改：面板开了很久才再按一次，不能把别的手机后来设的分期盖掉。还没有人记账的照这次的内容（没收到回应，改了内容再按）。
create or replace function svc.svc_pocket_create(p_user uuid, p_id uuid, p_name text, p_limit bigint, p_me text, p_mode text default null, p_starts date default null, p_ends date default null) returns uuid
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  perform pg_advisory_xact_lock(hashtext('pocket:' || p_user::text));
  perform 1 from private.pockets k where k.id = p_id and k.owner = p_user for update;
  if found then
    if p_mode is not null and exists (select 1 from public.transactions t where t.pocket_id = p_id) then return p_id; end if;
    if private.pocket_rule_set(p_id, p_mode, p_starts, p_ends, p_limit, null, private.pocket_day(now())) = 'ok' then
      update private.pockets k set name = p_name, limit_minor = p_limit where k.id = p_id;
      update private.pocket_members m set name = p_me where m.pocket_id = p_id and m.user_id = p_user;
    end if;
    return p_id;
  end if;
  if (select count(*) from private.pockets k where k.owner = p_user) >= 20 then return null; end if;
  if exists (select 1 from public.transactions t where t.pocket_id = p_id) then raise exception '编号用过了'; end if;
  insert into private.pockets (id, owner, name, limit_minor) values (p_id, p_user, p_name, p_limit);
  insert into private.pocket_members (pocket_id, user_id, no, slot, name) values (p_id, p_user, 1, 0, p_me);
  if private.pocket_rule_set(p_id, p_mode, p_starts, p_ends, p_limit, null, private.pocket_day(now())) <> 'ok' then raise exception '参数不合格'; end if;
  return p_id;
end;
$$;

-- 改名、改额度、改多久重新算、开始新的一期（只有建的人）→ true｜false（不是建的人）｜"overlap"｜"changed"。后面三种什么都没改。
-- 旧的叫法（只有前四个参数）成功照旧是 true，多久重新算不会变。
create or replace function svc.svc_pocket_edit(p_user uuid, p_pocket uuid, p_name text, p_limit bigint, p_mode text default null, p_starts date default null, p_ends date default null, p_was text default null) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v text;
begin
  if p_mode is not null and p_was is null then raise exception '参数不合格'; end if;
  perform 1 from private.pockets k where k.id = p_pocket and k.owner = p_user for update;
  if not found then return 'false'::jsonb; end if;
  v := private.pocket_rule_set(p_pocket, p_mode, p_starts, p_ends, p_limit, p_was, private.pocket_day(now()));
  if v <> 'ok' then return to_jsonb(v); end if;
  update private.pockets k set name = p_name, limit_minor = p_limit where k.id = p_pocket;
  return 'true'::jsonb;
end;
$$;

-- ---------- 4. 权限 ----------
revoke all on function private.pocket_day(timestamptz) from public, anon, authenticated;
revoke all on function private.pocket_key(uuid, date) from public, anon, authenticated;
revoke all on function private.pocket_rule_set(uuid, text, date, date, bigint, text, date) from public, anon, authenticated;
revoke all on function private.pocket_json(uuid, uuid) from public, anon, authenticated;
revoke all on function svc.svc_pocket_rows(uuid, uuid, int, text, date) from public, anon, authenticated;
revoke all on function svc.svc_pocket_create(uuid, uuid, text, bigint, text, text, date, date) from public, anon, authenticated;
revoke all on function svc.svc_pocket_edit(uuid, uuid, text, bigint, text, date, date, text) from public, anon, authenticated;
grant execute on function svc.svc_pocket_rows(uuid, uuid, int, text, date) to service_role;
grant execute on function svc.svc_pocket_create(uuid, uuid, text, bigint, text, text, date, date) to service_role;
grant execute on function svc.svc_pocket_edit(uuid, uuid, text, bigint, text, date, date, text) to service_role;

-- ---------- 5. 自己先查一次，不对就整份撤回 ----------
do $$
declare
  inns text[] := array['private.pocket_day(timestamptz)', 'private.pocket_key(uuid,date)', 'private.pocket_rule_set(uuid,text,date,date,bigint,text,date)', 'private.pocket_json(uuid,uuid)'];
  svcs text[] := array['svc.svc_pocket_rows(uuid,uuid,int,text,date)', 'svc.svc_pocket_create(uuid,uuid,text,bigint,text,text,date,date)', 'svc.svc_pocket_edit(uuid,uuid,text,bigint,text,date,date,text)'];
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'svc'::regnamespace and p.proname like 'svc\_pocket\_%' group by p.proname having count(*) > 1) then
    raise exception '有同名的两个函数，整份撤回';
  end if;
  if exists (select 1 from unnest(inns || svcs) f(sig) where to_regprocedure(f.sig) is null) then raise exception '少了函数，整份撤回'; end if;
  if exists (select 1 from unnest(inns || svcs) f(sig), unnest(array['anon', 'authenticated']) r(rl) where has_function_privilege(r.rl, f.sig, 'execute'))
     or exists (select 1 from unnest(svcs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute'))
     or exists (select 1 from unnest(array['anon', 'authenticated']) r(rl) where has_table_privilege(r.rl, 'private.pocket_rules', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) then
    raise exception '权限不对，整份撤回';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
