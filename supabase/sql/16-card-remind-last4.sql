-- 记账 App · 16 到期提醒加后 4 位（v5.2）：svc.svc_card_remind_targets2 的每张卡多一栏 last4，其他跟 09 一字不差
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/16-card-remind-last4.sql）。可以重复执行。
-- 前提：09-push.sql 已经跑过。以后要是再跑一次 09，提醒会变回没有后 4 位（不会坏），再跑一次这个档就好。
--       跑完用 verify-card-remind-last4.sql、verify-push.sql 检查。
-- 跟 card-remind 函数谁先谁后都可以：旧的函数看到多一栏会当没看到；新的函数没拿到这一栏就不加，照旧提醒。
-- last4：同一个人还有另一张没删的卡，名称（不分大小写）和类型都一样 → 给这张的后 4 位；不然给空的，后 4 位不离开资料库。
--        另一张没设到期日也算（他在卡包里看到的就是两张一样的）。没写后 4 位的卡本来就是空的。
-- 谁要提醒、什么时候发、发几次都不变。

begin;

set local lock_timeout = '3s';

create or replace function svc.svc_card_remind_targets2() returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('user_id', u.user_id, 'telegram_id', l.telegram_id, 'channel', np.channel,
           'cards', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'type', c.type, 'due_kind', c.due_kind,
                                                                  'due_month', c.due_month, 'due_day', c.due_day,
                                                                  'paid_through', c.paid_through, 'start_on', c.start_on,
                                                                  'last4', case when exists (select 1 from public.cards d
                                                                                              where d.user_id = c.user_id and d.id <> c.id and not d.deleted
                                                                                                and lower(d.name) = lower(c.name) and d.type = c.type)
                                                                                then c.last4 else '' end)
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

revoke all on function svc.svc_card_remind_targets2() from public, anon, authenticated;
grant execute on function svc.svc_card_remind_targets2() to service_role;

notify pgrst, 'reload schema';
commit;
