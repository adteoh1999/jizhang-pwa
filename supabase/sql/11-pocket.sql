-- 记账 App · 11 Pocket（几个人一起记的预算袋）：账目多一栏 pocket_id、4 张私有表、3 个内部函数、11 个 svc 函数
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/11-pocket.sql）。可以重复执行；跑过 12-pocket-period.sql 以后不行（会自己停下来）。
-- 前提：01-tables.sql、02-private.sql、04-auto.sql 已经跑过（要用 private／svc 两个 schema、transactions.via）。
--       正式跑之前先预演（这个档拿掉 commit ＋ verify-pocket.sql ＋ rollback，全部撤回）；跑完再用 verify-pocket.sql 检查。
-- 部署顺序：先跑这个档，再上线会下载 pocket_id 的 App；反了 select=pocket_id 会 4xx，App 整个下载失败。
-- 原则：每一笔账照旧只存在「记的人自己的账本」；账目表的权限（RLS、policy、grant）一个字都不动。
--       别人的账只有一条路看得到：private.pocket_shown → svc_pocket_rows／svc_pocket_list → Edge Function pocket（查过身份才叫）。
--       现有的表只多 transactions.pocket_id 一栏；不改任何旧函数、旧触发器。
-- 函数一律 security definer + search_path = ''，内容写完整名称；svc 函数只有 service_role 能执行，private 的谁都不能直接叫。
-- p_user 是 Edge Function 查过身份的人。不是现任成员（或 Pocket 已经没了）一律回 null／false，不分是哪一种。
-- 名字由 Edge Function 先整理（零宽字、空白），这里的 check 是最后一道。

begin;

-- 加栏、建索引、建外键要锁 transactions 与 auth.users：3 秒拿不到就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

-- 跑过 12 以后不能再单独跑这个档：会把旧的三个函数建回来，同名两个，PostgREST 分不出要叫哪一个，Pocket 整个打不开
do $$
begin
  if to_regclass('private.pocket_rules') is not null then raise exception '12 已经跑过了，不能再单独跑 11'; end if;
end
$$;

-- ---------- 1. 账目多一栏 ----------
-- 这笔账放进哪个 Pocket。可空、没有预设：旧账不会被改写。不设外键：Pocket 删了账还在，填错也不会让上传失败（卡住同步），
-- 只是不算进去（pocket_shown 只认现任成员）。App 上传时没带这一栏＝服务器留着旧值，带 null 才清掉。
alter table public.transactions add column if not exists pocket_id uuid;
create index if not exists transactions_pocket_idx on public.transactions (pocket_id, user_id) where pocket_id is not null;

-- ---------- 2. 私有表 ----------
-- Pocket。id 由 App 带来（见 svc_pocket_create）。owner＝建的人，他删账号整个 Pocket 就跟着删（用户 12-22 定）。next_no：下一个新成员的编号，永远不重用。
-- 邀请码同时只有一个有效：换新的＝盖掉，作废＝清空。
create table if not exists private.pockets (
  id             uuid        primary key,
  owner          uuid        not null references auth.users (id) on delete cascade,
  name           text        not null check (name = btrim(name) and char_length(name) between 1 and 20 and name !~ '[[:cntrl:]]'),
  limit_minor    bigint      not null check (limit_minor between 1 and 9999999999),
  next_no        int         not null default 2,
  invite_code    text        unique,
  invite_expires timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists pockets_owner_idx on private.pockets (owner);

-- 成员。no＝加入顺序的编号（给 App 认人用，不给 user id）；slot＝颜色编号，现任成员之间不重复，所以最多 8 个人。
-- left_at 有值＝已经退出或被移出（他的账冻结在 pocket_frozen）。
create table if not exists private.pocket_members (
  pocket_id uuid        not null references private.pockets (id) on delete cascade,
  user_id   uuid        not null references auth.users (id) on delete cascade,
  no        int         not null,
  slot      int         not null check (slot between 0 and 7),
  name      text        not null check (name = btrim(name) and char_length(name) between 1 and 12 and name !~ '[[:cntrl:]]' and strpos(name, '@') = 0),
  joined_at timestamptz not null default now(),
  left_at   timestamptz,
  primary key (pocket_id, user_id),
  unique (pocket_id, no)
);
create index if not exists pocket_members_user_idx on private.pocket_members (user_id);
create unique index if not exists pocket_members_slot_idx on private.pocket_members (pocket_id, slot) where left_at is null;

-- 退出那一刻抄下来的账（已经拿掉卡名、地点，跟朋友原本看得到的一样）。重新加入就删掉，改照他现在的账算。
create table if not exists private.pocket_frozen (
  pocket_id    uuid        not null,
  user_id      uuid        not null,
  tx_id        uuid        not null,
  amount_minor bigint      not null,
  note         text        not null,
  occurred_on  date        not null,
  created_at   timestamptz not null,
  cat_name     text,
  cat_icon     text,
  mark         text,
  primary key (pocket_id, user_id, tx_id),
  foreign key (pocket_id, user_id) references private.pocket_members (pocket_id, user_id) on delete cascade
);

-- 试邀请码的次数（每人每小时最多 10 次）；超过一小时的由 svc_pocket_join 顺便删（只删那个人的）。
create table if not exists private.pocket_tries (
  user_id uuid        not null references auth.users (id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists pocket_tries_user_idx on private.pocket_tries (user_id, at);

-- 多一层防线：开 RLS、不建 policy（definer 函数不受影响）；外人与一般用户都碰不到
alter table private.pockets        enable row level security;
alter table private.pocket_members enable row level security;
alter table private.pocket_frozen  enable row level security;
alter table private.pocket_tries   enable row level security;
revoke all on private.pockets        from public, anon, authenticated;
revoke all on private.pocket_members from public, anon, authenticated;
revoke all on private.pocket_frozen  from public, anon, authenticated;
revoke all on private.pocket_tries   from public, anon, authenticated;

-- ---------- 3. 内部函数 ----------

-- 一个 Pocket 里全部看得到的账（现任成员的＋退出的人冻结的）。合计、明细、冻结都从这里来，要拿掉的东西也只在这里拿掉：
--   Apple Pay 自动记的备注是「店名 · 卡名 · 地点」→ 只留店名（没有店名时整句本来就是空的）。
--     地点只有认得出的（中文州名）才拆到后面，旧账和认不出的是「店名, 地点 · 卡名」→ 逗号后面也拿掉，宁可店名少几个字；
--     没有 via 但在「Apple Pay 自动」这个分类的也照切（CSV 导入的、触发器没补到 via 的；认名字，也认固定的 id——改了名也算）；
--   分类只给名字和图标，不给 id；删掉的分类不给图标（App 画灰色，跟首页一样）。
-- 一定要是现任成员的账：外人把自己的账乱填 pocket_id 不会算进来。收入、删掉的不算。
-- 已知：没有 via、又改到别的分类的 Apple Pay 旧账（从 CSV 导入到新账号的）认不出来，备注整句给；店名和地点中间没有逗号的也分不开。
create or replace function private.pocket_shown(p_pocket uuid)
returns table (user_id uuid, tx_id uuid, amount_minor bigint, note text, occurred_on date, created_at timestamptz, cat_name text, cat_icon text, mark text)
language sql stable security definer set search_path = '' as $$
  select t.user_id, t.id, t.amount_minor,
         case when t.via = 'applepay' or c.name = 'Apple Pay 自动' or t.category_id = 'auto_applepay' then rtrim(regexp_replace(t.note, ' · .*$|[,，].*$', '')) else t.note end,
         t.occurred_on, t.created_at,
         c.name, case when not c.deleted then c.icon end,
         case when t.via in ('tng', 'applepay') then t.via when t.source = 'bot' then 'bot' end
    from private.pocket_members m
    join public.transactions t on t.user_id = m.user_id and t.pocket_id = m.pocket_id
    left join public.categories c on c.user_id = t.user_id and c.id = t.category_id
   where m.pocket_id = p_pocket and m.left_at is null and t.kind = 'expense' and not t.deleted
  union all
  select f.user_id, f.tx_id, f.amount_minor, f.note, f.occurred_on, f.created_at, f.cat_name, f.cat_icon, f.mark
    from private.pocket_frozen f where f.pocket_id = p_pocket;
$$;

-- 一个 Pocket 给 p_user 看的样子（呼叫的人先确认他是现任成员）。
-- spent：别人各花了多少；自己的是 null，由 App 照本机的账算（本机最准，没上传的也算得到）。邀请码只给建的人。
create or replace function private.pocket_json(p_pocket uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', k.id, 'name', k.name, 'limit_minor', k.limit_minor, 'owner', k.owner = p_user,
    'members', (
      select jsonb_agg(jsonb_build_object(
               'no', m.no, 'slot', m.slot, 'name', m.name, 'me', m.user_id = p_user, 'owner', m.user_id = k.owner, 'left', m.left_at is not null,
               'spent', case when m.user_id <> p_user then coalesce(x.spent, 0) end) order by m.no)
        from private.pocket_members m
        left join (select s.user_id, sum(s.amount_minor) as spent from private.pocket_shown(k.id) s group by s.user_id) x on x.user_id = m.user_id
       where m.pocket_id = k.id),
    'invite', case when k.owner = p_user and k.invite_expires > now() then jsonb_build_object('code', k.invite_code, 'expires_at', k.invite_expires) end)
    from private.pockets k where k.id = p_pocket;
$$;

-- 让一个人离开（退出、被移出共用；呼叫的人先锁住 Pocket 那一列）：抄一份朋友看得到的账，再写 left_at。已经不在里面 → false。
create or replace function private.pocket_out(p_pocket uuid, p_user uuid) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if not exists (select 1 from private.pocket_members m where m.pocket_id = p_pocket and m.user_id = p_user and m.left_at is null) then
    return false;
  end if;
  insert into private.pocket_frozen (pocket_id, user_id, tx_id, amount_minor, note, occurred_on, created_at, cat_name, cat_icon, mark)
  select p_pocket, s.user_id, s.tx_id, s.amount_minor, s.note, s.occurred_on, s.created_at, s.cat_name, s.cat_icon, s.mark
    from private.pocket_shown(p_pocket) s where s.user_id = p_user;
  update private.pocket_members m set left_at = now() where m.pocket_id = p_pocket and m.user_id = p_user;
  return true;
end;
$$;

-- ---------- 4. svc 函数（Edge Function pocket 用） ----------

-- 我现在在里面的 Pocket（照加入的先后）；没有 → []
create or replace function svc.svc_pocket_list(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.pocket_json(m.pocket_id, p_user) order by m.joined_at, m.pocket_id), '[]'::jsonb)
    from private.pocket_members m where m.user_id = p_user and m.left_at is null;
$$;

-- 一个 Pocket：{ pocket（同上）, rows（别人的账，新到旧前 p_n 笔）, more（还有没有更早的） }；不是现任成员 → null。
-- stable：里面几个查询看到同一瞬间的资料，正好有人退出时名单、合计、明细也对得上。
-- shortcut: 最多往回看 3000 笔别人的账（合计不受影响），真的有人看到那么后面再改成照日期往回拿。
create or replace function svc.svc_pocket_rows(p_user uuid, p_pocket uuid, p_n int) returns jsonb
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
       where s.user_id <> p_user)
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

-- 建一个 → 回 p_id。编号由 App 带来：没收到回应再按一次，带的是同一个编号 → 照这次的内容改，不会多一个（已经 20 个也一样）。
-- 这个人已经建了 20 个 → null。编号是别人的 → 撞主键丢错；删掉了但还有账挂着的 → 也丢错：
-- 不然退出的人能拿旧编号再建一个，原本那些人一加入，旧账就露给新的人看。
-- 知道的限制：只看建的那一刻（之后才从没同步的手机传上来的旧账挡不到）；两次内容不同、第 1 次晚到的话会盖掉第 2 次，建的人再改就好。
create or replace function svc.svc_pocket_create(p_user uuid, p_id uuid, p_name text, p_limit bigint, p_me text) returns uuid
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  perform pg_advisory_xact_lock(hashtext('pocket:' || p_user::text));
  update private.pockets k set name = p_name, limit_minor = p_limit where k.id = p_id and k.owner = p_user;
  if found then
    update private.pocket_members m set name = p_me where m.pocket_id = p_id and m.user_id = p_user;
    return p_id;
  end if;
  if (select count(*) from private.pockets k where k.owner = p_user) >= 20 then return null; end if;
  if exists (select 1 from public.transactions t where t.pocket_id = p_id) then raise exception '编号用过了'; end if;
  insert into private.pockets (id, owner, name, limit_minor) values (p_id, p_user, p_name, p_limit);
  insert into private.pocket_members (pocket_id, user_id, no, slot, name) values (p_id, p_user, 1, 0, p_me);
  return p_id;
end;
$$;

-- 改名、改额度（只有建的人）
create or replace function svc.svc_pocket_edit(p_user uuid, p_pocket uuid, p_name text, p_limit bigint) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  update private.pockets k set name = p_name, limit_minor = p_limit where k.id = p_pocket and k.owner = p_user;
  return found;
end;
$$;

-- 删掉（只有建的人）：成员名单、冻结的账跟着删（cascade）；大家自己账本里的账不动
create or replace function svc.svc_pocket_delete(p_user uuid, p_pocket uuid) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  delete from private.pockets k where k.id = p_pocket and k.owner = p_user;
  return found;
end;
$$;

-- 产生新的邀请码（只有建的人）：10 个字、7 天，旧的马上不能用。字母表与随机法同 02-private.sql 的 svc_new_invite_code。
create or replace function svc.svc_pocket_invite_new(p_user uuid, p_pocket uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';  -- 31 个字
  v_code text;
  b      bytea;
  x      int;
begin
  perform 1 from private.pockets k where k.id = p_pocket and k.owner = p_user for update;
  if not found then return null; end if;
  loop
    v_code := '';
    while length(v_code) < 10 loop
      b := extensions.gen_random_bytes(16);
      for i in 0..15 loop
        x := get_byte(b, i);
        if x < 248 then  -- 248 = 31 × 8；超过就丢掉重抽，每个字机率才会一样
          v_code := v_code || substr(alphabet, (x % 31) + 1, 1);
          exit when length(v_code) = 10;
        end if;
      end loop;
    end loop;
    begin
      update private.pockets k set invite_code = v_code, invite_expires = now() + interval '7 days' where k.id = p_pocket;
      return jsonb_build_object('code', v_code, 'expires_at', now() + interval '7 days');
    exception when unique_violation then null;  -- 刚好跟别的 Pocket 撞号：再抽一次
    end;
  end loop;
end;
$$;

-- 作废邀请码（只有建的人；本来就没有码也回 true）
create or replace function svc.svc_pocket_invite_revoke(p_user uuid, p_pocket uuid) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  update private.pockets k set invite_code = null, invite_expires = null where k.id = p_pocket and k.owner = p_user;
  return found;
end;
$$;

-- 用邀请码加入。回 { r, id }：
--   limited（一小时试超过 10 次；成功的也算一次）、bad（没有这个码、过期、作废，三种不分）、already（本来就在里面）、
--   full（已经 8 个人）、ok。
-- 锁的顺序固定是「自己 → Pocket」；其他函数都不会拿着 Pocket 再等「自己」那把，不会互相卡住。
-- 等锁的时候码刚好被作废：for update 拿到锁后会照最新的那列重新比一次条件，对不上就是 bad。
create or replace function svc.svc_pocket_join(p_user uuid, p_code text, p_me text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  k      private.pockets;
  m      private.pocket_members;
  v_slot int;
begin
  if coalesce(p_code, '') !~ '^[A-HJKMNP-Z2-9]{10}$' then raise exception '参数不合格'; end if;
  perform pg_advisory_xact_lock(hashtext('pocket:' || p_user::text));
  delete from private.pocket_tries r where r.user_id = p_user and r.at <= now() - interval '1 hour';
  if (select count(*) from private.pocket_tries r where r.user_id = p_user) >= 10 then
    return jsonb_build_object('r', 'limited');
  end if;
  insert into private.pocket_tries (user_id) values (p_user);

  select * into k from private.pockets p where p.invite_code = p_code and p.invite_expires > now() for update;
  if not found then return jsonb_build_object('r', 'bad'); end if;
  select * into m from private.pocket_members x where x.pocket_id = k.id and x.user_id = p_user;
  if m.user_id is not null and m.left_at is null then return jsonb_build_object('r', 'already', 'id', k.id); end if;

  select min(g.i) into v_slot from generate_series(0, 7) g(i)
   where not exists (select 1 from private.pocket_members x where x.pocket_id = k.id and x.left_at is null and x.slot = g.i);
  if v_slot is null then return jsonb_build_object('r', 'full'); end if;

  if m.user_id is not null then
    -- 重新加入：冻结的那份不要了，照他现在的账算（不删就会算两次）；编号沿用
    delete from private.pocket_frozen f where f.pocket_id = k.id and f.user_id = p_user;
    update private.pocket_members x set left_at = null, joined_at = now(), name = p_me, slot = v_slot
     where x.pocket_id = k.id and x.user_id = p_user;
  else
    update private.pockets p set next_no = p.next_no + 1 where p.id = k.id;
    insert into private.pocket_members (pocket_id, user_id, no, slot, name) values (k.id, p_user, k.next_no, v_slot, p_me);
  end if;
  return jsonb_build_object('r', 'ok', 'id', k.id);
end;
$$;

-- 自己退出（建的人不能退出，只能删）
create or replace function svc.svc_pocket_leave(p_user uuid, p_pocket uuid) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  perform 1 from private.pockets k where k.id = p_pocket and k.owner <> p_user for update;
  if not found then return false; end if;
  return private.pocket_out(p_pocket, p_user);
end;
$$;

-- 移出一个人（只有建的人；照编号；不能移自己）。邀请码同时作废，不然他拿旧码马上又能进来
create or replace function svc.svc_pocket_remove(p_user uuid, p_pocket uuid, p_no int) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_user uuid;
begin
  perform 1 from private.pockets k where k.id = p_pocket and k.owner = p_user for update;
  if not found then return false; end if;
  select m.user_id into v_user from private.pocket_members m where m.pocket_id = p_pocket and m.no = p_no and m.user_id <> p_user;
  if not private.pocket_out(p_pocket, v_user) then return false; end if;  -- 没有这个编号时 v_user 是 null → false
  update private.pockets k set invite_code = null, invite_expires = null where k.id = p_pocket;
  return true;
end;
$$;

-- 改自己在这个 Pocket 里的名字
create or replace function svc.svc_pocket_rename_me(p_user uuid, p_pocket uuid, p_me text) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  update private.pocket_members m set name = p_me where m.pocket_id = p_pocket and m.user_id = p_user and m.left_at is null;
  return found;
end;
$$;

-- ---------- 5. 权限 ----------
revoke all on function private.pocket_shown(uuid) from public, anon, authenticated;
revoke all on function private.pocket_json(uuid, uuid) from public, anon, authenticated;
revoke all on function private.pocket_out(uuid, uuid) from public, anon, authenticated;
revoke all on function svc.svc_pocket_list(uuid) from public, anon, authenticated;
revoke all on function svc.svc_pocket_rows(uuid, uuid, int) from public, anon, authenticated;
revoke all on function svc.svc_pocket_create(uuid, uuid, text, bigint, text) from public, anon, authenticated;
revoke all on function svc.svc_pocket_edit(uuid, uuid, text, bigint) from public, anon, authenticated;
revoke all on function svc.svc_pocket_delete(uuid, uuid) from public, anon, authenticated;
revoke all on function svc.svc_pocket_invite_new(uuid, uuid) from public, anon, authenticated;
revoke all on function svc.svc_pocket_invite_revoke(uuid, uuid) from public, anon, authenticated;
revoke all on function svc.svc_pocket_join(uuid, text, text) from public, anon, authenticated;
revoke all on function svc.svc_pocket_leave(uuid, uuid) from public, anon, authenticated;
revoke all on function svc.svc_pocket_remove(uuid, uuid, int) from public, anon, authenticated;
revoke all on function svc.svc_pocket_rename_me(uuid, uuid, text) from public, anon, authenticated;
grant execute on function svc.svc_pocket_list(uuid) to service_role;
grant execute on function svc.svc_pocket_rows(uuid, uuid, int) to service_role;
grant execute on function svc.svc_pocket_create(uuid, uuid, text, bigint, text) to service_role;
grant execute on function svc.svc_pocket_edit(uuid, uuid, text, bigint) to service_role;
grant execute on function svc.svc_pocket_delete(uuid, uuid) to service_role;
grant execute on function svc.svc_pocket_invite_new(uuid, uuid) to service_role;
grant execute on function svc.svc_pocket_invite_revoke(uuid, uuid) to service_role;
grant execute on function svc.svc_pocket_join(uuid, text, text) to service_role;
grant execute on function svc.svc_pocket_leave(uuid, uuid) to service_role;
grant execute on function svc.svc_pocket_remove(uuid, uuid, int) to service_role;
grant execute on function svc.svc_pocket_rename_me(uuid, uuid, text) to service_role;

notify pgrst, 'reload schema';

commit;
