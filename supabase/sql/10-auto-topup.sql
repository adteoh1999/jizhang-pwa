-- 记账 App · 10 TNG 充值失败找话费（第二批 Task 13：新函数，不改旧东西）
-- 用途：TNG 送来「充值失败」通知时，auto-notify 用这个函数找这个人 48 小时内自动记的、同金额的「话费充值」那笔；
--       找得到才问用户要不要撤销（［撤销］［不用］），找不到就照旧略过。
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/10-auto-topup.sql）。可以重复执行。
-- 前提：01-tables.sql、02-private.sql、04-auto.sql 已经跑过（要用 public.transactions 的 via 栏、private.bot_tx_json）。
--       跑完用 verify-auto-topup.sql 检查。
-- 部署顺序：这个档 → verify-auto-topup.sql → verify-2b.sql → 确认 PostgREST 认得新函数（rpc 不回 404）
--       → 部署 telegram-bot（认得［不用］按钮 k:；先部署 auto-notify 的话，用户按［不用］会看到「按钮已经过期」）
--       → 最后部署 auto-notify（才会叫这个函数、发问句）。
-- 原则：服务器只新增，不改旧东西——只建一个新函数 svc.svc_auto_topup_tx；不改任何表结构、旧函数、触发器。
--       只读：不写任何表、不锁人。只有 service_role 能执行（给 Edge Function auto-notify 用）。
-- 函数一律 security definer + search_path = ''，内容写完整名称。

begin;

-- 3 秒拿不到锁就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

-- 找这个人「TNG 自动记的话费充值」那一笔：source 'bot'、via 'tng'（直接记的由 svc_auto_record 写；
-- 先问后按［要记］的由 svc_bot_confirm 写、auto_mark 触发器补 via，两种都算）、支出、没删、金额相同、备注相同、
-- 48 小时内新增的（created_at；跟 auto-notify 的去重窗口 AN_WINDOW_AT 一样）；有好几笔取最新的一笔。
-- 回传 private.bot_tx_json（{"id","kind","amount_minor","category_id","occurred_on","note","deleted"}）；找不到 → null。
-- 参数不合格（null、金额不在 1–9999999999、备注不是 1–500 字）→ raise exception '参数不合格'。
-- 已知限制：48 小时内刚好有同金额的话费时，「充进自己钱包失败」的通知也会问（按［不用］就好）。
create or replace function svc.svc_auto_topup_tx(p_user uuid, p_amount_minor bigint, p_note text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null or p_amount_minor is null or p_amount_minor not between 1 and 9999999999
     or p_note is null or char_length(p_note) not between 1 and 500 then
    raise exception '参数不合格';
  end if;
  return (select private.bot_tx_json(p_user, t.id) from public.transactions t
           where t.user_id = p_user and t.source = 'bot' and t.via = 'tng' and t.kind = 'expense' and not t.deleted
             and t.amount_minor = p_amount_minor and t.note = p_note
             and t.created_at > now() - interval '48 hours'
           order by t.created_at desc limit 1);
end;
$$;

revoke all on function svc.svc_auto_topup_tx(uuid, bigint, text) from public, anon, authenticated;
grant execute on function svc.svc_auto_topup_tx(uuid, bigint, text) to service_role;

-- ======================= 结尾：让 PostgREST 重新读函数清单，然后提交 =======================
notify pgrst, 'reload schema';
commit;
