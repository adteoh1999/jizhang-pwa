-- 记账 App · 13 测试通知查 Telegram（v4.9）：这个人连接的 Telegram 编号，没连是 null。「发一则测试通知」选 Telegram 时用。
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/13-tg-chat.sql）。可以重复执行。
-- 前提：02-private.sql 已经跑过（private.telegram_links：一个人最多一列）。跑完用 verify-v49.sql 检查。
-- 不用撤回档：没有人叫它的时候没有任何影响。编号只给 Edge Function，不回给 App、不写日志。

begin;

set local lock_timeout = '3s';

create or replace function svc.svc_tg_chat(p_user uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select l.telegram_id from private.telegram_links l where l.user_id = p_user;
$$;

revoke all on function svc.svc_tg_chat(uuid) from public, anon, authenticated;
grant execute on function svc.svc_tg_chat(uuid) to service_role;

-- 自己先查一次，不对就整份撤回
do $$
begin
  if (select count(*) from pg_proc p where p.pronamespace = 'svc'::regnamespace and p.proname = 'svc_tg_chat') <> 1
    or has_function_privilege('anon', 'svc.svc_tg_chat(uuid)', 'execute') or has_function_privilege('authenticated', 'svc.svc_tg_chat(uuid)', 'execute')
    or not has_function_privilege('service_role', 'svc.svc_tg_chat(uuid)', 'execute') then
    raise exception '同名两个、或权限不对，整份撤回';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
