-- 记账 App · 19 自动记账每天清一次的排程（叫 18 的 private.auto_cleanup_daily，不经过 Edge Function）
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/19-auto-clean-cron.sql）。可以重复执行：
--       cron.schedule 用同一个名字再跑一次＝更新那个排程（不会多出一个）。
-- 前提：18-auto-friends.sql 跑过；pg_cron 开着（卡片提醒已经在用）。少一样就报错、什么都不排。
-- 时间：pg_cron 用 UTC（同 08-card-remind-cron.sql）。UTC 20:17＝马来西亚 4:17，没人用的时候。
-- 跑完去哪看：cron.job（排程有没有建好）、cron.job_run_details（每次跑的纪录）。
-- 拿掉：select cron.unschedule('auto-clean-daily');

begin;

do $check$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception '还没开 pg_cron，排程没建（这个档不开扩展）';
  end if;
  if to_regprocedure('private.auto_cleanup_daily()') is null then
    raise exception '还没跑 18-auto-friends.sql，排程没建';
  end if;
end
$check$;

select cron.schedule('auto-clean-daily', '17 20 * * *', $$select private.auto_cleanup_daily()$$);

commit;
