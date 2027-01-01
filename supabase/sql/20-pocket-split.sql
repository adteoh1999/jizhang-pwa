-- 记账 App · 20 Pocket 分摊（v6.1）：两张私有表、7 个内部函数、2 个触发器、3 个 svc 函数；pocket_json 多两栏 splits（怎么分）、given（给过的）
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/20-pocket-split.sql）。可以重复执行。
-- 前提：17-avatar.sql 已经跑过。跑过这个档以后不要再单独跑 12、15、17：会把 splits、given 盖掉，App 看不到分摊（资料还在，再跑一次这个档就好）。
--       跑完用 verify-pocket-split.sql、verify-pocket.sql、verify-pocket-color.sql、verify-avatar.sql、verify-v49.sql 检查。
-- 部署顺序：这个档 → pocket 函数 → App。旧的 pocket 函数、旧的 App 照常（多出来的两栏它们不看）。
-- 原则：账目表一个字都不动，补的钱不是账；旧的表不加栏位，旧的函数只换 pocket_json 一个。没设过分摊的 Pocket 一列都不会写。
-- 该付多少、谁补给谁是 App 算的（js/pocket-split.js）；这里只存「怎么分」和「谁给过谁」。

begin;

-- 建外键、触发器要锁 pockets、pocket_members、pocket_rules：3 秒拿不到就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

do $$ begin
  if to_regclass('private.avatars') is null then raise exception '17 还没跑过，先跑 17-avatar.sql'; end if;
end $$;

-- ---------- 1. 两张表 ----------
-- 怎么分。一列＝从 from_on 那天起用什么分法。一期用哪一列：from_on 不晚过那一期最后一天的最后一列（App 的 rowAt，两边要一起改）。
--   mode：even 平分｜own 自己填｜off 不分摊。w＝名单 { 成员编号: 几成 }；平分也存名单（每人 1），后来有人进来、退出，以前的期才不会变。
create table if not exists private.pocket_splits (
  pocket_id uuid  not null references private.pockets (id) on delete cascade,
  from_on   date  not null default '-infinity',
  mode      text  not null check (mode in ('even', 'own', 'off')),
  w         jsonb not null,
  primary key (pocket_id, from_on),
  constraint pocket_splits_w check (jsonb_typeof(w) = 'object' and (mode <> 'off' or w = '{}'))
);

-- 给过的：谁补给谁多少，不是账。id 由 App 带来，没收到回应再送一次不会多一笔。day＝算在哪一天，用 pocket_key 换成哪一期。
-- 照成员编号外键：删账号、删 Pocket 时跟他有关的一起不见；退出的人名单还在，所以留着。
create table if not exists private.pocket_given (
  pocket_id uuid        not null,
  id        uuid        not null,
  from_no   int         not null,
  to_no     int         not null,
  v         bigint      not null check (v between 1 and 9999999999),
  day       date        not null,
  at        timestamptz not null default now(),
  primary key (pocket_id, id),
  constraint pocket_given_two check (from_no <> to_no),
  foreign key (pocket_id, from_no) references private.pocket_members (pocket_id, no) on delete cascade,
  foreign key (pocket_id, to_no) references private.pocket_members (pocket_id, no) on delete cascade
);

alter table private.pocket_splits enable row level security;
alter table private.pocket_given  enable row level security;
revoke all on private.pocket_splits from public, anon, authenticated;
revoke all on private.pocket_given  from public, anon, authenticated;

-- ---------- 2. 内部函数 ----------

-- 现在这一期叫什么（同 App 的 currentKey）。自定义结束了、下一期还没开 → 还是刚结束的那一期
create or replace function private.pocket_now(p_pocket uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when k.key <> 'next' then k.key
              else (select to_char(r.starts_on::timestamp, 'YYYY-MM-DD') from private.pocket_rules r where r.pocket_id = p_pocket order by r.from_on desc limit 1) end
    from (select private.pocket_key(p_pocket, private.pocket_day(now())) as key) k;
$$;

-- 那一期设分法时从哪天写起（s）、最后一天是哪天（l，同 App 的 periodSpan）。没有这一期 → 两个都是 null。
-- 月份中间夹了一期自定义：只算后半段，设那个月才不会改到夹在中间的那一期。不重新算：换掉最后一列
create or replace function private.pocket_span(p_pocket uuid, p_key text, out s date, out l date)
language plpgsql stable security definer set search_path = '' as $$
declare
  m date;
begin
  if p_key = 'all' then
    if not exists (select 1 from private.pocket_rules r where r.pocket_id = p_pocket) then
      s := coalesce((select max(x.from_on) from private.pocket_splits x where x.pocket_id = p_pocket), '-infinity');
      l := 'infinity';
    end if;
  elsif p_key ~ '^[1-9]\d{3}-(0[1-9]|1[0-2])$' then
    m := (p_key || '-01')::date;
    select greatest(r.from_on, m), least(r.next_on - 1, (m + interval '1 month')::date - 1) into s, l
      from (select x.from_on, x.mode, lead(x.from_on) over (order by x.from_on) as next_on from private.pocket_rules x where x.pocket_id = p_pocket) r
     where r.mode = 'month' and r.from_on < m + interval '1 month' and (r.next_on is null or r.next_on > m)
     order by r.from_on desc limit 1;
  else
    select r.from_on, r.ends_on into s, l
      from private.pocket_rules r where r.pocket_id = p_pocket and r.mode = 'custom' and to_char(r.starts_on::timestamp, 'YYYY-MM-DD') = p_key;
  end if;
end;
$$;

-- 最后一天是 p_last 的那一期用哪一列 → { from, mode, w }（跟 pocket_json 的 splits 同一个样子）；没有、不分摊 → null
create or replace function private.pocket_row(p_pocket uuid, p_last date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when x.mode <> 'off' then jsonb_build_object('from', case when x.from_on > '-infinity' then x.from_on end, 'mode', x.mode, 'w', x.w) end
    from private.pocket_splits x where x.pocket_id = p_pocket and x.from_on <= p_last order by x.from_on desc limit 1;
$$;

-- 名单对上现任成员：退出了的拿掉；平分的把新来的加进去；自己填的不加（App 写「还没算进来」）
create or replace function private.pocket_who(p_pocket uuid, p_mode text, p_w jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(m.no::text, coalesce(p_w -> m.no::text, '1'::jsonb)), '{}'::jsonb)
    from private.pocket_members m
   where m.pocket_id = p_pocket and m.left_at is null and p_mode <> 'off' and (p_mode = 'even' or p_w ? m.no::text);
$$;

-- 有人进来、退出、改了分法以后：现在这一期和以后的名单都对上现任成员，以前的期不动。每次从头算，跑几次都一样。
-- 现在这一期用的是更早那一期的列 → 先在这一期抄一列再改；名单没变就不抄（以后改更早那期才流得过来）。
-- 在「加入、退出」里面跑，所以绝不丢错；没设过分摊的 Pocket 第一行就回去
create or replace function private.pocket_fit(p_pocket uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c record;
begin
  if not exists (select 1 from private.pocket_splits x where x.pocket_id = p_pocket) then return; end if;
  select * into c from private.pocket_span(p_pocket, private.pocket_now(p_pocket));
  insert into private.pocket_splits (pocket_id, from_on, mode, w)
  select p_pocket, c.s, r.mode, private.pocket_who(p_pocket, r.mode, r.w)
    from (select * from private.pocket_splits x where x.pocket_id = p_pocket and x.from_on <= c.l order by x.from_on desc limit 1) r
   where r.from_on < c.s and r.w <> private.pocket_who(p_pocket, r.mode, r.w);
  update private.pocket_splits x set w = private.pocket_who(p_pocket, x.mode, x.w)
   where x.pocket_id = p_pocket and x.from_on >= c.s and x.w <> private.pocket_who(p_pocket, x.mode, x.w);
end;
$$;

create or replace function private.pocket_member_fit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.pocket_fit(new.pocket_id);
  return null;
end;
$$;

-- 自定义那一期改了日期：那一期看到的分法不能变，前面那个月也不能忽然换成它的。
-- pocket_rule_set 是「删掉旧的、再写新的」，所以等整个交易做完才看（延后触发器）；最后一条不是自定义（改回按月、不重新算、删 Pocket）→ 不用搬。
create or replace function private.pocket_rule_moved() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  n   private.pocket_rules;
  had private.pocket_splits;  -- 改日期以前用的那一列（没有＝每一栏都是 null）
  has private.pocket_splits;
begin
  if not exists (select 1 from private.pocket_splits x where x.pocket_id = old.pocket_id) then return null; end if;
  select * into n from private.pocket_rules r where r.pocket_id = old.pocket_id order by r.from_on desc limit 1;
  if n.mode is distinct from 'custom' then return null; end if;
  select * into had from private.pocket_splits x where x.pocket_id = old.pocket_id and x.from_on <= old.ends_on order by x.from_on desc limit 1;
  -- 1 号开始的那一列也可能是那个月自己的：留着，那个月才不会忽然没有分摊
  if n.from_on <> old.from_on and extract(day from old.from_on) <> 1 then
    delete from private.pocket_splits x where x.pocket_id = old.pocket_id and x.from_on = old.from_on;
  end if;
  select * into has from private.pocket_splits x where x.pocket_id = old.pocket_id and x.from_on <= n.ends_on order by x.from_on desc limit 1;
  if (coalesce(has.mode, 'off'), coalesce(has.w, '{}')) <> (coalesce(had.mode, 'off'), coalesce(had.w, '{}')) then
    delete from private.pocket_splits x where x.pocket_id = old.pocket_id and x.from_on between n.from_on and n.ends_on;
    insert into private.pocket_splits (pocket_id, from_on, mode, w) values (old.pocket_id, n.from_on, coalesce(had.mode, 'off'), coalesce(had.w, '{}'));
  end if;
  perform private.pocket_fit(old.pocket_id);  -- 现在这一期可能又变回这个月：自定义那几天进出的人也要对上
  return null;
end;
$$;

-- 删成员没有触发器：删账号、删 Pocket 时写任何东西都可能撞外键、整个删不掉。名单里剩下的旧编号 App 会略过，下次有人进出再清
drop trigger if exists pocket_members_fit on private.pocket_members;
create trigger pocket_members_fit after insert or update of left_at on private.pocket_members
  for each row execute function private.pocket_member_fit();
drop trigger if exists pocket_rules_moved on private.pocket_rules;
create constraint trigger pocket_rules_moved after delete on private.pocket_rules deferrable initially deferred
  for each row when (old.mode = 'custom') execute function private.pocket_rule_moved();

-- 跟 17 比只多两栏，其他一字不差：
--   splits：怎么分，旧到新；最早那列的 from 是 null。given：给过的，照按的先后。没有＝[]。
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
    'splits', (
      select coalesce(jsonb_agg(jsonb_build_object('from', case when s.from_on > '-infinity' then s.from_on end, 'mode', s.mode, 'w', s.w) order by s.from_on), '[]'::jsonb)
        from private.pocket_splits s where s.pocket_id = k.id),
    'given', (
      select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'from', g.from_no, 'to', g.to_no, 'v', g.v, 'day', g.day, 'at', g.at) order by g.at, g.id), '[]'::jsonb)
        from private.pocket_given g where g.pocket_id = k.id),
    'invite', case when k.owner = p_user and k.invite_expires > now() then jsonb_build_object('code', k.invite_code, 'expires_at', k.invite_expires) end)
    from private.pockets k where k.id = p_pocket;
$$;

-- ---------- 3. svc 函数（Edge Function pocket 用；数字的样子由它先查过） ----------
-- 三个都先锁住 Pocket 那一列，同一个 Pocket 的事一件一件做。回 true｜false（不能做，不分是哪一种）｜"changed"（App 看到的已经不是现在的样子，什么都没改）。

-- 设怎么分（只有建的人）。从 p_key 那一期起；后面另外设过的不动，更早的不动。
-- 名单：现在这一期要刚好是现任成员；以前的期可以有退出了的，也可以没有后来才进来的。
-- p_was＝App 看到那一期用的那一列（没有＝null）。已经是这样 → true（没收到回应又送一次）。
-- 名单一定要有全部现任成员；退出了的只准在以前的期（那时他在）
create or replace function svc.svc_pocket_split(p_user uuid, p_pocket uuid, p_key text, p_mode text, p_w jsonb, p_was jsonb) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  c   record;
  r   jsonb;
  now_l date;
begin
  perform 1 from private.pockets k where k.id = p_pocket and k.owner = p_user for update;
  if not found then return 'false'::jsonb; end if;
  select * into c from private.pocket_span(p_pocket, p_key);
  if c.l is null then return '"changed"'::jsonb; end if;
  r := private.pocket_row(p_pocket, c.l);
  if coalesce(r ->> 'mode', 'off') = p_mode and coalesce(r -> 'w', '{}') = p_w then return 'true'::jsonb; end if;
  if r is distinct from nullif(p_was, 'null'::jsonb) then return '"changed"'::jsonb; end if;
  if p_mode <> 'off' then
    select x.l into now_l from private.pocket_span(p_pocket, private.pocket_now(p_pocket)) x;
    if exists (select 1 from private.pocket_members m where m.pocket_id = p_pocket and m.left_at is null and c.l >= now_l and not p_w ? m.no::text)
       or exists (select 1 from jsonb_object_keys(p_w) q(no)
                   where not exists (select 1 from private.pocket_members m where m.pocket_id = p_pocket and m.no::text = q.no and (m.left_at is null or c.l < now_l))) then
      return '"changed"'::jsonb;
    end if;
    -- 最后一道（函数已经挡过）：乱的比例存进去，大家的钱会照着算错、没有人会发现
    if p_w = '{}'
       or p_mode = 'even' and exists (select 1 from jsonb_each(p_w) e where e.value <> '1')
       or p_mode = 'own' and (select sum(case when e.value::text ~ '^\d{1,3}$' then e.value::text::int else 1000 end) from jsonb_each(p_w) e) is distinct from 100 then
      raise exception '比例不对';
    end if;
  end if;
  delete from private.pocket_splits x where x.pocket_id = p_pocket and x.from_on between c.s and c.l;
  insert into private.pocket_splits (pocket_id, from_on, mode, w) values (p_pocket, c.s, p_mode, p_w);
  if (select count(*) from private.pocket_splits x where x.pocket_id = p_pocket) > 400 then raise exception '分法太多'; end if;
  perform private.pocket_fit(p_pocket);  -- 设以前的期会往后流到现在：退出了的要拿掉
  return 'true'::jsonb;
end;
$$;

-- 给了（付的人、收的人都能按）。p_items＝[{ id, key（哪一期）, from, to, v, seen, split }]，要就全部记、要就都不记。
--   seen＝App 看到这一期这两个人给过的编号（不分谁给谁）；split＝App 看到那一期用的那一列。对不上 → changed：
--   两边同时按，后到的那个 seen 少一笔，所以只会记一次。
--   全部已经在、内容一样 → true（没收到回应又送一次）。对方可以是退出了的（以前没给的照样能还）。
-- 算在哪一天（同 App 的 entryDate）：今天就在那一期里 → 今天；以前的 → 那一期最后一天；还没开始的 → 开始那天。
create or replace function svc.svc_pocket_give(p_user uuid, p_pocket uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  me    int;
  today date := private.pocket_day(now());
  n     int := jsonb_array_length(p_items);
begin
  perform 1 from private.pockets k where k.id = p_pocket for update;
  select m.no into me from private.pocket_members m where m.pocket_id = p_pocket and m.user_id = p_user and m.left_at is null;
  if me is null or exists (select 1 from jsonb_to_recordset(p_items) i("from" int, "to" int) where me not in (i."from", i."to")) then return 'false'::jsonb; end if;

  if n = (select count(*) from jsonb_to_recordset(p_items) i(id uuid, "from" int, "to" int, v bigint)
            join private.pocket_given g on g.pocket_id = p_pocket and g.id = i.id and g.from_no = i."from" and g.to_no = i."to" and g.v = i.v) then
    return 'true'::jsonb;
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) i(key text, "from" int, "to" int, seen jsonb, split jsonb)
      cross join lateral private.pocket_span(p_pocket, i.key) c
      cross join lateral (select private.pocket_row(p_pocket, c.l) as row) r
     where r.row is null or r.row is distinct from i.split
        or (select count(*) from private.pocket_members m where m.pocket_id = p_pocket and m.no in (i."from", i."to")) <> 2
        or (select coalesce(jsonb_agg(g.id order by g.id), '[]') from private.pocket_given g
             where g.pocket_id = p_pocket and least(g.from_no, g.to_no) = least(i."from", i."to") and greatest(g.from_no, g.to_no) = greatest(i."from", i."to")
               and private.pocket_key(p_pocket, g.day) = i.key)
           <> (select coalesce(jsonb_agg(e.id::uuid order by e.id::uuid), '[]') from jsonb_array_elements_text(i.seen) e(id))) then
    return '"changed"'::jsonb;
  end if;

  -- 平常用不到；没有这一条，一直加的话大家的清单会越来越慢
  if n + (select count(*) from private.pocket_given g where g.pocket_id = p_pocket) > 2000 then raise exception '给过的太多'; end if;
  insert into private.pocket_given (pocket_id, id, from_no, to_no, v, day)
  select p_pocket, i.id, i."from", i."to", i.v, 
         case when private.pocket_key(p_pocket, today) = i.key then today
              else least(greatest(today, c.s, case when i.key ~ '^\d{4}-\d\d-\d\d$' then i.key::date end), c.l) end
    from jsonb_to_recordset(p_items) i(id uuid, key text, "from" int, "to" int, v bigint)
    cross join lateral private.pocket_span(p_pocket, i.key) c;
  return 'true'::jsonb;
end;
$$;

-- 改回还没给（只有那两个人）。少了任何一笔（另一边刚改回）→ changed，一笔都不删
create or replace function svc.svc_pocket_ungive(p_user uuid, p_pocket uuid, p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  me int;
begin
  perform 1 from private.pockets k where k.id = p_pocket for update;
  select m.no into me from private.pocket_members m where m.pocket_id = p_pocket and m.user_id = p_user and m.left_at is null;
  if me is null or exists (select 1 from private.pocket_given g where g.pocket_id = p_pocket and g.id = any (p_ids) and me not in (g.from_no, g.to_no)) then
    return 'false'::jsonb;
  end if;
  if (select count(*) from private.pocket_given g where g.pocket_id = p_pocket and g.id = any (p_ids)) <> cardinality(p_ids) then return '"changed"'::jsonb; end if;
  delete from private.pocket_given g where g.pocket_id = p_pocket and g.id = any (p_ids);
  return 'true'::jsonb;
end;
$$;

-- ---------- 4. 权限 ----------
revoke all on function private.pocket_now(uuid) from public, anon, authenticated;
revoke all on function private.pocket_span(uuid, text) from public, anon, authenticated;
revoke all on function private.pocket_row(uuid, date) from public, anon, authenticated;
revoke all on function private.pocket_who(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function private.pocket_fit(uuid) from public, anon, authenticated;
revoke all on function private.pocket_member_fit() from public, anon, authenticated;
revoke all on function private.pocket_rule_moved() from public, anon, authenticated;
revoke all on function private.pocket_json(uuid, uuid) from public, anon, authenticated;
revoke all on function svc.svc_pocket_split(uuid, uuid, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function svc.svc_pocket_give(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function svc.svc_pocket_ungive(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function svc.svc_pocket_split(uuid, uuid, text, text, jsonb, jsonb) to service_role;
grant execute on function svc.svc_pocket_give(uuid, uuid, jsonb) to service_role;
grant execute on function svc.svc_pocket_ungive(uuid, uuid, uuid[]) to service_role;

-- ---------- 5. 自己先查一次，不对就整份撤回 ----------
do $$
declare
  svcs text[] := array['svc.svc_pocket_split(uuid,uuid,text,text,jsonb,jsonb)', 'svc.svc_pocket_give(uuid,uuid,jsonb)', 'svc.svc_pocket_ungive(uuid,uuid,uuid[])'];
  fns  text[] := svcs || array['private.pocket_now(uuid)', 'private.pocket_span(uuid,text)', 'private.pocket_row(uuid,date)', 'private.pocket_who(uuid,text,jsonb)', 'private.pocket_fit(uuid)',
                               'private.pocket_member_fit()', 'private.pocket_rule_moved()', 'private.pocket_json(uuid,uuid)'];
  tabs text[] := array['private.pocket_splits', 'private.pocket_given'];
begin
  if exists (select 1 from unnest(fns) f(sig) where to_regprocedure(f.sig) is null)
     or exists (select 1 from pg_proc p where p.pronamespace = 'svc'::regnamespace and p.proname like 'svc\_pocket\_%' group by p.proname having count(*) > 1) then
    raise exception '函数不对，整份撤回';
  end if;
  if exists (select 1 from unnest(fns) f(sig), unnest(array['anon', 'authenticated']) r(rl) where has_function_privilege(r.rl, f.sig, 'execute'))
     or exists (select 1 from unnest(svcs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then
    raise exception '权限不对，整份撤回';
  end if;
  if exists (select 1 from unnest(tabs) t(tab) join pg_class c on c.oid = t.tab::regclass where not c.relrowsecurity)
     or exists (select 1 from unnest(tabs) t(tab), unnest(array['anon', 'authenticated']) r(rl) where has_table_privilege(r.rl, t.tab, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
     or (select count(*) from pg_constraint k where k.conrelid = any (tabs::regclass[]) and k.contype = 'f' and k.confdeltype = 'c') <> 3 then
    raise exception '分摊的表不对，整份撤回';
  end if;
  if (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O' and (t.tgrelid, t.tgname) in (('private.pocket_members'::regclass, 'pocket_members_fit'), ('private.pocket_rules'::regclass, 'pocket_rules_moved'))) <> 2 then
    raise exception '触发器不对，整份撤回';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
