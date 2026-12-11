-- 记账 App · 07 卡片到期提醒（bot 每天马来西亚 09:00 发、12:00 补发）：去重表与 3 个 svc 函数
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/07-card-remind.sql）。可以重复执行。
-- 前提：01-tables.sql、02-private.sql、06-cards.sql 已经跑过（要用 private／svc 两个 schema、private.telegram_links、public.cards）。
--       跑完用 verify-card-remind.sql 检查；排程另外在 08-card-remind-cron.sql。
-- 原则：服务器只新增，不改旧东西——只建一张新表 private.card_remind_sends 与 3 个新函数；不改任何旧表旧函数；
--       不用 private.bot_lock_user（用自己的一把锁，不跟 bot 记账排同一条队）；不呼叫 svc_auto_tg_blocked。
-- 函数一律 security definer + search_path = ''，内容写完整名称；只有 service_role 能执行（给 Edge Function card-remind 用）。
-- 日期一律马来西亚日期，由 Edge Function 算好传进来（p_day、due_on）；这里不读时钟换日。

begin;

-- 3 秒拿不到锁就放弃（整个文件撤回、什么都没改）：建外键要短暂锁住 auth.users，不让登录、注册排在后面卡住
set local lock_timeout = '3s';

-- ---------- 1. 去重表：每发一则提醒，记下里面的每一项（哪张卡、哪一期、哪一种、到期日） ----------
-- kind：pre3 到期前 3 天｜today 今天到期｜over1 昨天到期
-- period：卡片的期代号（每月 'YYYY-MM'、每年 'YYYY'）；due_on：那一期的到期日；sent_on：发送那天（马来西亚日期）
-- 唯一键含到期日：用户改了到期日，同一期同一种还能再发（审核 S6）。
-- 一个人 sent_on 同一天有任何一列＝那天已经发过（一天最多一则）。早于 60 天的列由 reserve 顺便删（只删那个人的）。
-- 账号删掉时跟着删。卡片删掉不用管：不会再出现在 targets，旧列 60 天后清掉。
create table if not exists private.card_remind_sends (
  user_id uuid        not null references auth.users (id) on delete cascade,
  card_id uuid        not null,
  period  text        not null,
  kind    text        not null check (kind in ('pre3', 'today', 'over1')),
  due_on  date        not null,
  sent_on date        not null,
  at      timestamptz not null default now(),
  unique (user_id, card_id, period, kind, due_on)
);
-- 查「这个人这天发过没有」、清这个人的旧列用
create index if not exists card_remind_sends_user_idx on private.card_remind_sends (user_id, sent_on);

-- 多一层防线：开 RLS、不建 policy（definer 函数不受影响）；外人与一般用户都碰不到
alter table private.card_remind_sends enable row level security;
revoke all on private.card_remind_sends from public, anon, authenticated;

-- ---------- 2. svc 函数（Edge Function card-remind 用） ----------

-- 要提醒的人与卡（只读）：只有连了 Telegram 的人；卡片只给没删、有到期日（due_kind 不是 none）的；
-- 一张这样的卡都没有的人不出现（不回 cards 是空阵列的列）。
-- 每列 { user_id, telegram_id, cards: [{ id, name, type, due_kind, due_month, due_day, paid_through, start_on }] }：
--   卡片只给算到期要用的这 8 栏（不给前 4／后 4 位、备注、金额）；start_on 是 'YYYY-MM-DD' 字串（date 转 jsonb 本来就是）。
create or replace function svc.svc_card_remind_targets() returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('user_id', l.user_id, 'telegram_id', l.telegram_id,
           'cards', jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'type', c.type, 'due_kind', c.due_kind,
                                                 'due_month', c.due_month, 'due_day', c.due_day,
                                                 'paid_through', c.paid_through, 'start_on', c.start_on)
                              order by c.id))
    from private.telegram_links l
    join public.cards c on c.user_id = l.user_id
   where not c.deleted and c.due_kind <> 'none'
   group by l.user_id, l.telegram_id
   order by l.user_id;
$$;

-- 登记「这个人今天要发这几项」，回实际登记进去的项目（Edge Function 只用回来的项目组讯息；回 [] 就不发）。
-- p_day：今天（马来西亚日期）；p_items：[{ card_id, period, kind, due_on }]。
-- 1. 参数不对 → 报错「参数不合格」，整个不登记（有一项不对也一样，不默默略过）：
--    不是阵列、某项不是物件、card_id 不是 uuid、period 不是 'YYYY-MM'／'YYYY'、kind 不是三种之一、due_on 不是 'YYYY-MM-DD'。
--    格式对、但没有这一天（例如 2026-02-30）→ 转日期时 Postgres 自己报日期错（case 保证先看格式、对了才转）。
-- 2. 这个人自己的一把锁：同一个人同时来两个请求，一个做完另一个才做。
-- 3. 顺便删这个人 sent_on 早于 p_day 60 天的列（只删这个人的）。
-- 4. 这个人 p_day 已经有任何一列 → 回 []（一天最多一则）。
-- 5. 不然逐项登记：同一张卡、同一期、同一种、同一个到期日以前登记过就跳过；回实际登记进去的那些项目（照到期日排）。
--    空阵列 → 什么都不登记、回 []（那天还算没发过）。
create or replace function svc.svc_card_remind_reserve(p_user uuid, p_day date, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_out jsonb;
begin
  if p_user is null or p_day is null or p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception '参数不合格';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) as t(x)
              where jsonb_typeof(t.x) <> 'object'
                 or coalesce(t.x->>'card_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                 or coalesce(t.x->>'period', '') !~ '^[0-9]{4}(-(0[1-9]|1[0-2]))?$'
                 or coalesce(t.x->>'kind', '') not in ('pre3', 'today', 'over1')
                 or case when coalesce(t.x->>'due_on', '') ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
                         then (t.x->>'due_on')::date is null else true end) then
    raise exception '参数不合格';
  end if;

  perform pg_advisory_xact_lock(hashtext('card_remind:' || p_user::text));

  delete from private.card_remind_sends where user_id = p_user and sent_on < p_day - 60;

  if exists (select 1 from private.card_remind_sends where user_id = p_user and sent_on = p_day) then
    return '[]'::jsonb;
  end if;
  with ins as (
    insert into private.card_remind_sends (user_id, card_id, period, kind, due_on, sent_on)
    select distinct p_user, (t.x->>'card_id')::uuid, t.x->>'period', t.x->>'kind', (t.x->>'due_on')::date, p_day
      from jsonb_array_elements(p_items) as t(x)
    on conflict (user_id, card_id, period, kind, due_on) do nothing
    returning card_id, period, kind, due_on
  )
  select coalesce(jsonb_agg(jsonb_build_object('card_id', ins.card_id, 'period', ins.period, 'kind', ins.kind, 'due_on', ins.due_on)
                            order by ins.due_on, ins.card_id, ins.period, ins.kind), '[]'::jsonb)
    into v_out from ins;
  return v_out;
end;
$$;

-- 送不出去时撤回这个人这一天的登记（让 12:00 能补发）。跟 reserve 用同一把锁。
create or replace function svc.svc_card_remind_release(p_user uuid, p_day date) returns void
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null or p_day is null then raise exception '参数不合格'; end if;
  perform pg_advisory_xact_lock(hashtext('card_remind:' || p_user::text));
  delete from private.card_remind_sends where user_id = p_user and sent_on = p_day;
end;
$$;

-- 权限：只有 service_role 能执行（照 02-private.sql）
revoke all on function svc.svc_card_remind_targets()                  from public, anon, authenticated;
revoke all on function svc.svc_card_remind_reserve(uuid, date, jsonb) from public, anon, authenticated;
revoke all on function svc.svc_card_remind_release(uuid, date)        from public, anon, authenticated;
grant execute on function svc.svc_card_remind_targets()                  to service_role;
grant execute on function svc.svc_card_remind_reserve(uuid, date, jsonb) to service_role;
grant execute on function svc.svc_card_remind_release(uuid, date)        to service_role;

-- ======================= 结尾：让 PostgREST 重新读函数清单，然后提交 =======================
notify pgrst, 'reload schema';
commit;
