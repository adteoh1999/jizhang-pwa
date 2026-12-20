-- 记账 App · 10 TNG 充值失败找话费、商家取消找那笔、待商家接收的记号（第二批 Task 13 建；Task 16 加两个函数）
-- 用途（三件事，都给 Edge Function auto-notify 用、都只读）：
--   ① svc_auto_topup_tx（Task 13）：TNG 送来「充值失败」通知时，找这个人 48 小时内自动记的、同金额的「话费充值」那笔；
--      找得到才问用户要不要撤销（［撤销］［不用］），找不到就照旧略过。
--   ② svc_auto_cancel_tx（Task 16）：TNG 送来「交易已被商家取消」通知时，找这个人自动记的、同金额的 TNG 付款
--      （不看备注：取消那则没写商家；时间窗由 auto-notify 给：先找 10 分钟内新增的，找不到再放宽到 48 小时）；
--      找得到才问要不要撤销，找不到或查询出错发「没对上是哪一笔」提醒（Task 16c；Task 16e 起这句提醒不占每天 3 则的额度、一定发）。
--   ③ svc_auto_pending_tx（Task 16 建，Task 16b 才开始用）：「款项正待商家接收」那则记好后，auto-notify 在 private.auto_recent
--      登记一个记号；之后同一家、同金额的付款通知来时，记号还在（48 小时内）而且那笔账还在 → 回那笔，auto-notify 改成先问。
--      记号跟账两个都要：待接收那笔被撤销（按［撤销］、或在 App 删了）之后，同一家同金额再付就照记。
--      「同一家」＝备注用比对式比（Task 16f，用户 12-20 答 U8）：英文大写变小写、拿掉空格／tab／换行、拿掉结尾的点，
--      「FAKE SDN. BHD.」和「FAKE SDN. BHD」对得上（规则同 auto-notify 的 anNoteKey）。
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/10-auto-topup.sql）。可以重复执行。
-- 前提：01-tables.sql、02-private.sql、04-auto.sql 已经跑过（要用 public.transactions 的 via 栏、private.bot_tx_json、private.auto_recent）。
--       跑完用 verify-auto-topup.sql 检查。（Task 16 时这个档还没在服务器跑过：三个函数一起跑一次就好。）
-- 部署顺序：这个档 → verify-auto-topup.sql → verify-2b.sql → 确认 PostgREST 认得新函数（rpc 不回 404）
--       → 部署 telegram-bot（认得［不用］按钮 k:；先部署 auto-notify 的话，用户按［不用］会看到「按钮已经过期」）
--       → 最后部署 auto-notify（才会叫这几个函数、发问句）。
-- 原则：服务器只新增，不改旧东西——只建三个新函数 svc.svc_auto_topup_tx、svc.svc_auto_cancel_tx、svc.svc_auto_pending_tx；
--       不改任何表结构、旧函数、触发器。只读：不写任何表、不锁人。只有 service_role 能执行（给 Edge Function auto-notify 用）。
-- 函数一律 security definer + search_path = ''，内容写完整名称。

begin;

-- 3 秒拿不到锁就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

-- ① 找这个人「TNG 自动记的话费充值」那一笔：source 'bot'、via 'tng'（直接记的由 svc_auto_record 写；
-- 先问后按［要记］的由 svc_bot_confirm 写、auto_mark 触发器补 via，两种都算）、支出、没删、金额相同、备注相同、
-- 48 小时内新增的（created_at；跟 auto-notify 的去重窗口 AN_WINDOW_AT 一样）；有好几笔取最新的一笔（同一个时间取 id 大的，Task 16 补第二键）。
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
           order by t.created_at desc, t.id desc limit 1);
end;
$$;

revoke all on function svc.svc_auto_topup_tx(uuid, bigint, text) from public, anon, authenticated;
grant execute on function svc.svc_auto_topup_tx(uuid, bigint, text) to service_role;

-- ② 商家取消找那笔（Task 16）：条件同 ① 但不看备注（取消那则没写商家）——这个人的、source 'bot'、via 'tng'、支出、没删、金额相同、
-- created_at 在 p_within_sec 秒内（auto-notify 第一次传 600、第二次传 172800）；有好几笔取最新的一笔（同一个时间取 id 大的）。
-- 回传 private.bot_tx_json；找不到 → null。参数不合格（null、金额不在 1–9999999999、秒数不在 1–172800）→ raise exception '参数不合格'。
-- 已知限制：不看商家，时间窗内同金额的别笔自动账也会被找到（问句括号里有名字，用户看得出来）。
create or replace function svc.svc_auto_cancel_tx(p_user uuid, p_amount_minor bigint, p_within_sec integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null or p_amount_minor is null or p_amount_minor not between 1 and 9999999999
     or p_within_sec is null or p_within_sec not between 1 and 172800 then
    raise exception '参数不合格';
  end if;
  return (select private.bot_tx_json(p_user, t.id) from public.transactions t
           where t.user_id = p_user and t.source = 'bot' and t.via = 'tng' and t.kind = 'expense' and not t.deleted
             and t.amount_minor = p_amount_minor
             and t.created_at > now() - make_interval(secs => p_within_sec)
           order by t.created_at desc, t.id desc limit 1);
end;
$$;

revoke all on function svc.svc_auto_cancel_tx(uuid, bigint, integer) from public, anon, authenticated;
grant execute on function svc.svc_auto_cancel_tx(uuid, bigint, integer) to service_role;

-- ③ 待商家接收的记号＋那笔账（Task 16 建，Task 16b 才开始用）：
-- 备注用比对式比（Task 16f，用户 12-20 答 U8）：rtrim(translate(x, 'A…Z' || chr(32) || chr(9) || chr(10) || chr(13), 'a…z'), '.')
-- ＝英文大写 A–Z 变小写、拿掉半形空格／tab／LF／CR（translate 的 from 比 to 长，多出来的字被删掉）、再拿掉结尾的点（一个或几个）。
-- 账的备注和 p_note 两边都过同一个比对式；规则跟 auto-notify 的 anNoteKey 一样（改一边要两边一起改）。不加 declare：直接写在句子里。
-- 先看 p_note 的比对式：是空的（备注只有点和空白）→ null（auto-notify 本来就不会叫；防御）；
-- 再看记号：private.auto_recent 有这个人、hash＝p_hash、48 小时内（at）的那一列（auto-notify 用 svc_auto_claim 登记），没有 → null；
-- 再找账：条件同 ①（这个人的、source 'bot'、via 'tng'、支出、没删、金额相同、48 小时内新增的），但备注用比对式比，最新的一笔（同时间取 id 大的）。
-- 两个都要（记号还在、账也还在）才回那笔；回传 private.bot_tx_json，否则 null。
-- 参数不合格（null、hash 不是 1–128 字、金额不在 1–9999999999、备注（原文）不是 1–500 字）→ raise exception '参数不合格'。
create or replace function svc.svc_auto_pending_tx(p_user uuid, p_hash text, p_amount_minor bigint, p_note text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null or p_hash is null or char_length(p_hash) not between 1 and 128
     or p_amount_minor is null or p_amount_minor not between 1 and 9999999999
     or p_note is null or char_length(p_note) not between 1 and 500 then
    raise exception '参数不合格';
  end if;
  if rtrim(translate(p_note, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' || chr(32) || chr(9) || chr(10) || chr(13), 'abcdefghijklmnopqrstuvwxyz'), '.') = '' then
    return null;
  end if;
  if not exists (select 1 from private.auto_recent r
                  where r.user_id = p_user and r.hash = p_hash and r.at > now() - interval '48 hours') then
    return null;
  end if;
  return (select private.bot_tx_json(p_user, t.id) from public.transactions t
           where t.user_id = p_user and t.source = 'bot' and t.via = 'tng' and t.kind = 'expense' and not t.deleted
             and t.amount_minor = p_amount_minor
             and rtrim(translate(t.note, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' || chr(32) || chr(9) || chr(10) || chr(13), 'abcdefghijklmnopqrstuvwxyz'), '.')
               = rtrim(translate(p_note, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' || chr(32) || chr(9) || chr(10) || chr(13), 'abcdefghijklmnopqrstuvwxyz'), '.')
             and t.created_at > now() - interval '48 hours'
           order by t.created_at desc, t.id desc limit 1);
end;
$$;

revoke all on function svc.svc_auto_pending_tx(uuid, text, bigint, text) from public, anon, authenticated;
grant execute on function svc.svc_auto_pending_tx(uuid, text, bigint, text) to service_role;

-- ======================= 结尾：让 PostgREST 重新读函数清单，然后提交 =======================
notify pgrst, 'reload schema';
commit;
