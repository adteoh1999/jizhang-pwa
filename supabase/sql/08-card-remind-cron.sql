-- 记账 App · 08 卡片到期提醒的排程（每天叫两次 Edge Function card-remind）
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/08-card-remind-cron.sql）。可以重复执行：
--       cron.schedule 用同一个名字再跑一次＝更新那个排程（不会多出一个）。
-- 跑之前要先有 pg_cron、pg_net 与 Vault 里的 card_remind_secret（这三样这个档都不建；少一样，开头的检查会报错、什么都不排）。
--       也要先跑过 07-card-remind.sql、部署好 card-remind（它的 CARD_REMIND_SECRET 跟 Vault 里的是同一个值）。
--       card-remind 要用 --no-verify-jwt 部署（不然网关先回 401、每天静悄悄不发）。
--       密钥格式：只用英数、至少 32 字（例如 64 个十六进制字），没有空白、换行、#、=、引号；
--       Edge secret CARD_REMIND_SECRET 与 Vault card_remind_secret 是同一个值，换密钥要两边一起换。
-- 时间：pg_cron 预设用 GMT（＝UTC；跑之前先只读 show cron.timezone 确认，不是 GMT／UTC 就停下重算）。
--       UTC 01:00＝马来西亚 09:00（UTC+8，没有夏令时）→ card-remind-0900 用 '0 1 * * *'
--       UTC 04:00＝马来西亚 12:00 → card-remind-1200 用 '0 4 * * *'（补发：9 点没送出去的，12 点再试一次；已送出的不会重发）
-- 叫法：net.http_post 是非同步的（交易提交后才送出）。自己给 headers 会盖掉预设的 Content-Type，所以两个 header 都要写；
--       密钥每次从 Vault 读（vault.decrypted_secrets），不写进这个档；预设逾时只有 2 秒，这里给 5 秒（函数会马上回 202）。
--       网址是前端本来就公开的 Supabase 网址（js/config.js），不是秘密。
-- 跑完去哪看：cron.job（排程有没有建好）、cron.job_run_details（每次跑的纪录）、net._http_response（回应，只留 6 小时）。

begin;

-- 先检查三样东西都在（都只读）；少一样就报错，整个文件撤回、什么都没排
do $check$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception '还没开 pg_cron，排程没建（这个档不开扩展）';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    raise exception '还没开 pg_net，排程没建（这个档不开扩展）';
  end if;
  if not exists (select 1 from vault.decrypted_secrets where name = 'card_remind_secret' and coalesce(decrypted_secret, '') <> '') then
    raise exception '还没在 Vault 建 card_remind_secret，排程没建（这个档不建密钥）';
  end if;
end
$check$;

-- 马来西亚 09:00（UTC 01:00）
select cron.schedule('card-remind-0900', '0 1 * * *', $$
  select net.http_post(
    url := 'https://xzsjdqtrdfbiotypooet.supabase.co/functions/v1/card-remind',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-card-remind-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'card_remind_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
$$);

-- 马来西亚 12:00（UTC 04:00）：补发
select cron.schedule('card-remind-1200', '0 4 * * *', $$
  select net.http_post(
    url := 'https://xzsjdqtrdfbiotypooet.supabase.co/functions/v1/card-remind',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-card-remind-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'card_remind_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
$$);

commit;
