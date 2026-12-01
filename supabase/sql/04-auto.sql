-- 记账 App · 04 自动记账（TNG 付款通知 → 自动记账；名字一律用 auto，以后 Apple Pay 共用）
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/04-auto.sql）。可以重复执行。
-- 前提：01-tables.sql、02-private.sql 已经跑过。跑完用 verify-auto.sql 检查。
-- 原则：服务器只新增，不改旧东西——不改 lww_guard、不改任何现有 svc.*／private.* 函数、不改 telegram-bot；
--       现有表只多 transactions.via 一栏（可为空、没有预设、旧账不补值）＋ auto_mark 一个触发器。
-- 函数一律 security definer + search_path = ''，内容写完整名称。
-- 本文件分段写：之后的段落接在最后「结尾」那段的前面；notify pgrst 与 commit 永远在最后。

begin;

-- 改 transactions 要拿表锁：3 秒拿不到就放弃（整个文件撤回、什么都没改），不让 App 的读写排在后面卡住
set local lock_timeout = '3s';

-- ======================= 第 1 段：via 栏、auto_asks、auto_mark 触发器 =======================

-- via：这笔账是哪个自动来源记的（这次只会写 'tng'）。手动、一般 bot、导入、旧账都是 null。
-- 可为空、没有预设：加栏只改表定义，旧账不会被改写。App 上传的栏位清单不含 via，所以 App 不会洗掉它
-- （用户用自己的凭证直接打 API 仍可改自己的 via；via 不能当安全依据）。
alter table public.transactions add column if not exists via text;

-- via 的格式：null，或小写英文字母开头、2–20 个字（小写字母、数字、底线），例如 'tng'、'applepay'。
-- 约束跟栏位分开加：pg_constraint 找不到才加（可重复执行）。
do $$
begin
  if not exists (select 1 from pg_constraint c where c.conrelid = 'public.transactions'::regclass and c.conname = 'transactions_via_code') then
    alter table public.transactions add constraint transactions_via_code check (via is null or via ~ '^[a-z][a-z0-9_]{1,19}$');
  end if;
end
$$;

-- 自动记账先问「要记吗」的那一笔（RM1,000 以上、同金额同天、转账、AI 认出的）：pending_id 就是之后的账目 id。
-- 用户按［要记］时，由现有的 bot 确认函数照旧写账（source = 'bot'、不填 via），再由下面的 auto_mark 触发器补上 via。
-- 只留 48 小时（清理写在之后的段落）。账号删掉时跟着删。
create table if not exists private.auto_asks (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  pending_id uuid        not null,
  via        text        not null check (via ~ '^[a-z][a-z0-9_]{1,19}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, pending_id)
);

-- 多一层防线：开 RLS、不建 policy（definer 函数不受影响）；外人与一般用户都碰不到
alter table private.auto_asks enable row level security;
revoke all on private.auto_asks from public, anon, authenticated;

-- auto_mark：新增一笔 source = 'bot'、via 是空的账时，看这个人的 auto_asks 有没有这个账目 id；有 → 补上那一列的 via。
-- 进不进来由触发器的 when 决定（App 上传的账 source 不是 bot、自带 via 的账，根本不会进函数）。
-- 只做一次主键查询；不写任何资料、不用动态 SQL。
-- security definer：不管是谁新增 source = 'bot' 的列（包括用户自己用登录凭证打 API），都读得到 private.auto_asks。
-- 出任何错都原样放行（via 留空、只在 log 记错误代码），绝不因为它挡住记账。
-- 跟 lww_guard 的顺序：同一事件的 BEFORE 触发器按名字执行，auto_mark 在前；结果不受顺序影响。
create or replace function private.auto_mark() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v text;
begin
  begin
    select a.via into v from private.auto_asks a where a.user_id = new.user_id and a.pending_id = new.id;
    if found then
      new.via := v;
    end if;
  exception when others then
    raise warning 'auto_mark 略过（%）', sqlstate;
    return new;
  end;
  return new;
end;
$$;

revoke all on function private.auto_mark() from public, anon, authenticated;

drop trigger if exists auto_mark on public.transactions;
create trigger auto_mark before insert on public.transactions
  for each row when (new.source = 'bot' and new.via is null)
  execute function private.auto_mark();

-- ======================= 第 2 段：密钥、开始、事件、样本、清理 =======================
-- 一个人一把「自动记账密钥」（各来源共用；以后 Apple Pay 也用这把），库里只存 sha256（64 个小写十六进位字）。
-- 下面 7 张表都只放在 private：开 RLS、不建 policy、对 public／anon／authenticated 收回全部权限；账号删掉时跟着删。
-- 来源代号（src）的格式跟 via 一样：小写英文字母开头、2–20 个字（这次只有 'tng'）。

-- 钥匙（一人一把）。
--   paused：暂停原因（'user' 用户自己按暂停｜'tg_blocked' bot 被封锁；null＝没暂停）
--   keep_samples：试用期留通知原文（存样本的函数还会再查一次是不是站主）
--   last_test_at／last_seen_at／last_record_at：最近一次测试、收到认得来源的通知、自动记账的时间（状态页用）
--   limit_warned_on：哪一天（马来西亚）已经用 bot 提醒过「收到太多次」（每天最多一次）
create table if not exists private.auto_keys (
  user_id         uuid        primary key references auth.users (id) on delete cascade,
  key_hash        text        not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at      timestamptz not null default now(),
  paused          text        check (paused in ('user', 'tg_blocked')),
  keep_samples    boolean     not null default false,
  last_test_at    timestamptz,
  last_seen_at    timestamptz,
  last_record_at  timestamptz,
  limit_warned_on date
);

-- AI 同意，按来源分开记（同意文字写的是 TNG；以后 Apple Pay 要另外同意，不用改表）。ok_at＝第一次同意的时间。
-- 作废钥匙时一起删（重开要再同意）。
create table if not exists private.auto_ai_ok (
  user_id uuid        not null references auth.users (id) on delete cascade,
  src     text        not null check (src ~ '^[a-z][a-z0-9_]{1,19}$'),
  ok_at   timestamptz not null default now(),
  primary key (user_id, src)
);

-- 每则通知／每个动作的结果，不存原文。留 7 天。给状态页「今天收到几则…」与各种次数上限用。
--   src：认得的来源代号（null＝认不出或用不到）
--   src_raw：只在 'unsupported' 时存原来的来源名字（截 40 字）；空字串 ''＝快捷指令没带来源；平常 null
--   kind：recorded 已记｜asked 先问｜dup 重复｜drop 有要丢的字眼｜otp 像验证码｜unknown 认不出｜unsupported 来源还不支援｜
--         paused 暂停中｜no_tg 没连 Telegram｜limited 超过次数｜test 手动测试｜notice 认不出的提醒｜key 建立／换钥匙｜error 出错
--   notified：recorded／asked 的 bot 讯息（null＝还没送完、true 送到、false 没送到）
create table if not exists private.auto_events (
  id         bigserial   primary key,
  user_id    uuid        not null references auth.users (id) on delete cascade,
  at         timestamptz not null default now(),
  src        text        check (src ~ '^[a-z][a-z0-9_]{1,19}$'),
  src_raw    text        check (char_length(src_raw) <= 40),
  kind       text        not null check (kind in ('recorded', 'asked', 'dup', 'drop', 'otp', 'unknown', 'unsupported',
                                                  'paused', 'no_tg', 'limited', 'test', 'notice', 'key', 'error')),
  tx_id      uuid,
  pending_id uuid,
  notified   boolean
);
create index if not exists auto_events_user_idx on private.auto_events (user_id, at);
create index if not exists auto_events_at_idx   on private.auto_events (at);

-- 去重：同一个人、同一则通知的 hash（怎么算由 Edge Function 决定）。留 48 小时。
create table if not exists private.auto_recent (
  user_id uuid        not null references auth.users (id) on delete cascade,
  hash    text        not null,
  at      timestamptz not null default now(),
  primary key (user_id, hash)
);
create index if not exists auto_recent_at_idx on private.auto_recent (at);

-- 限流：每个没被挡下的请求记一笔（test＝手动测试）。留 2 天。
create table if not exists private.auto_hits (
  id      bigserial   primary key,
  user_id uuid        not null references auth.users (id) on delete cascade,
  at      timestamptz not null default now(),
  test    boolean     not null
);
create index if not exists auto_hits_user_idx on private.auto_hits (user_id, test, at);
create index if not exists auto_hits_at_idx   on private.auto_hits (at);

-- 各来源叫 AI 的次数（TNG 每人 24 小时 10 次用；bot 的 30 次另记在 private.bot_ai_uses）。留 2 天。
create table if not exists private.auto_ai_uses (
  id      bigserial   primary key,
  user_id uuid        not null references auth.users (id) on delete cascade,
  src     text        not null check (src ~ '^[a-z][a-z0-9_]{1,19}$'),
  at      timestamptz not null default now()
);
create index if not exists auto_ai_uses_user_idx on private.auto_ai_uses (user_id, src, at);
create index if not exists auto_ai_uses_at_idx   on private.auto_ai_uses (at);

-- 试用期站主的通知原文（拿来改进辨认）。留 14 天（照 saved_at）；作废钥匙时马上删；开放给朋友前整表清空（verify 的 G 闸门）。
--   text：通知正文（截 1000 字）；at：通知自己的时间（可能没有）；result：比对结果（截 40 字）；src_raw：原来的来源名字（截 40 字）
create table if not exists private.auto_samples (
  id       bigserial   primary key,
  user_id  uuid        not null references auth.users (id) on delete cascade,
  src      text        check (src ~ '^[a-z][a-z0-9_]{1,19}$'),
  src_raw  text        check (char_length(src_raw) <= 40),
  text     text        not null check (char_length(text) <= 1000),
  at       timestamptz,
  result   text        not null check (char_length(result) <= 40),
  saved_at timestamptz not null default now()
);
create index if not exists auto_samples_saved_idx on private.auto_samples (saved_at);

-- 第 1 段的 auto_asks 也要按时间清（48 小时）
create index if not exists auto_asks_time_idx on private.auto_asks (created_at);

-- 多一层防线：开 RLS、不建 policy（definer 函数不受影响）；外人与一般用户都碰不到（编号器也一样）
alter table private.auto_keys    enable row level security;
alter table private.auto_ai_ok   enable row level security;
alter table private.auto_events  enable row level security;
alter table private.auto_recent  enable row level security;
alter table private.auto_hits    enable row level security;
alter table private.auto_ai_uses enable row level security;
alter table private.auto_samples enable row level security;
revoke all on private.auto_keys    from public, anon, authenticated;
revoke all on private.auto_ai_ok   from public, anon, authenticated;
revoke all on private.auto_events  from public, anon, authenticated;
revoke all on private.auto_recent  from public, anon, authenticated;
revoke all on private.auto_hits    from public, anon, authenticated;
revoke all on private.auto_ai_uses from public, anon, authenticated;
revoke all on private.auto_samples from public, anon, authenticated;
revoke all on sequence private.auto_events_id_seq, private.auto_hits_id_seq, private.auto_ai_uses_id_seq, private.auto_samples_id_seq
  from public, anon, authenticated;

-- ---------- 清旧资料 ----------
-- 项目没有排程：由 svc_auto_begin（查到钥匙之后）与 svc_auto_key_status 顺手叫。保留期限：
--   events 7 天、recent 48 小时、hits 2 天、asks 48 小时、ai_uses 2 天、samples 14 天（照存进来的时间 saved_at）。
-- 跳过别人正锁着的列（同 02-private.sql 的 svc_bot_claim）：很多请求同时清也不会互等。
create or replace function private.auto_cleanup() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.auto_events where id in
    (select id from private.auto_events where at < now() - interval '7 days' for update skip locked);
  delete from private.auto_recent where (user_id, hash) in
    (select user_id, hash from private.auto_recent where at < now() - interval '48 hours' for update skip locked);
  delete from private.auto_hits where id in
    (select id from private.auto_hits where at < now() - interval '2 days' for update skip locked);
  delete from private.auto_asks where (user_id, pending_id) in
    (select user_id, pending_id from private.auto_asks where created_at < now() - interval '48 hours' for update skip locked);
  delete from private.auto_ai_uses where id in
    (select id from private.auto_ai_uses where at < now() - interval '2 days' for update skip locked);
  delete from private.auto_samples where id in
    (select id from private.auto_samples where saved_at < now() - interval '14 days' for update skip locked);
end;
$$;

revoke all on function private.auto_cleanup() from public, anon, authenticated;

-- ---------- 钥匙管理（auto-key 用：用户登录后才叫得到；「试用期只准站主」由 Edge Function 先查） ----------
-- 参数不合格一律 raise exception（那是程式错误，不是使用者情况）。
-- 「按人上锁」用现有的 private.bot_lock_user（同一个人的请求一个一个来）。

-- 建立（create）或换一把（reset）钥匙。回传：
--   'exists'  ：create 但已经有钥匙
--   'none'    ：reset 但还没有钥匙
--   'limited' ：24 小时内已经建立／换过 5 次（数 kind 'key' 的 event；作废再建立也算）
--   'created'／'replaced'：成功，另写一笔 kind 'key' 的 event
-- reset 只换 hash、清掉 last_test_at（要重新测试）；paused 与其他栏位（包括 keep_samples）都不动。
create or replace function svc.svc_auto_key_set(p_user uuid, p_key_hash text, p_keep_samples boolean, p_mode text) returns text
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_has boolean;
  n     integer;
begin
  if p_user is null then
    raise exception 'user_id 不能是 null';
  end if;
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'key_hash 不合格';
  end if;
  if p_keep_samples is null then
    raise exception 'keep_samples 不能是 null';
  end if;
  if p_mode is null or p_mode not in ('create', 'reset') then
    raise exception 'mode 不合格';
  end if;
  perform private.bot_lock_user(p_user);
  v_has := exists (select 1 from private.auto_keys k where k.user_id = p_user);
  if p_mode = 'create' and v_has then
    return 'exists';
  end if;
  if p_mode = 'reset' and not v_has then
    return 'none';
  end if;
  select count(*) into n from private.auto_events e
   where e.user_id = p_user and e.kind = 'key' and e.at > now() - interval '24 hours';
  if n >= 5 then
    return 'limited';
  end if;
  if p_mode = 'create' then
    insert into private.auto_keys (user_id, key_hash, keep_samples) values (p_user, p_key_hash, p_keep_samples);
  else
    update private.auto_keys set key_hash = p_key_hash, last_test_at = null where user_id = p_user;
  end if;
  insert into private.auto_events (user_id, kind) values (p_user, 'key');
  return case when p_mode = 'create' then 'created' else 'replaced' end;
end;
$$;

-- 暂停（p_pause true → 原因 'user'）或继续（false → 清掉任何原因，包括 bot 被封锁）。回传有没有钥匙。
create or replace function svc.svc_auto_key_pause(p_user uuid, p_pause boolean) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null or p_pause is null then
    raise exception '参数不合格';
  end if;
  update private.auto_keys set paused = case when p_pause then 'user' end where user_id = p_user;
  return found;
end;
$$;

-- 作废钥匙：删掉钥匙、AI 同意、这个人的样本（站主的样本马上全删）。之后那把密钥送来一律查不到。回传有没有删到钥匙。
-- 按人上锁：正在存的样本要嘛在作废之前存好（一起删掉），要嘛作废之后才轮到（那时已经查不到钥匙、存不进去）。
create or replace function svc.svc_auto_key_revoke(p_user uuid) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  n integer;
begin
  if p_user is null then
    raise exception 'user_id 不能是 null';
  end if;
  perform private.bot_lock_user(p_user);
  delete from private.auto_keys where user_id = p_user;
  get diagnostics n = row_count;
  delete from private.auto_ai_ok where user_id = p_user;
  delete from private.auto_samples where user_id = p_user;
  return n > 0;
end;
$$;

-- AI 同意（按来源）：p_on true → 记下（已经同意过就保留第一次的时间）；false → 删掉那一列。
-- 没有钥匙 → 什么都不写、回 false（作废会一起删同意，重开要再同意）；有钥匙 → 回 true。
-- 按人上锁：跟作废排队，作废之后不会再留下同意。
create or replace function svc.svc_auto_ai_consent(p_user uuid, p_src text, p_on boolean) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null or p_on is null then
    raise exception '参数不合格';
  end if;
  if p_src is null or p_src !~ '^[a-z][a-z0-9_]{1,19}$' then
    raise exception 'src 不合格';
  end if;
  perform private.bot_lock_user(p_user);
  if not exists (select 1 from private.auto_keys k where k.user_id = p_user) then
    return false;
  end if;
  if p_on then
    insert into private.auto_ai_ok (user_id, src) values (p_user, p_src) on conflict (user_id, src) do nothing;
  else
    delete from private.auto_ai_ok where user_id = p_user and src = p_src;
  end if;
  return true;
end;
$$;

-- 状态页用。没钥匙 → null；有钥匙 →
--   {"paused": 原因|null, "tg": 有没有连 Telegram, "tested_at", "seen_at", "recorded_at",
--    "ai_ok": {"<来源>": true, …}（同意过的来源；都没有就是 {}）,
--    "today": {received, recorded, asked, dropped, unsupported, unnotified}}
-- today 只算这个人、马来西亚今天 00:00 起的 event：
--   received＝kind 不是 test／key／limited 的；dropped＝drop＋otp＋unknown＋error；
--   unnotified＝recorded／asked 里 bot 讯息没送到的（notified false，或还是 null 而且超过 2 分钟＝背景被砍掉）。
--   （别的种类本来就不送讯息、notified 一直是 null，所以只看 recorded／asked。）
-- 顺手清旧资料（14 天前的样本也会在这里清掉）。
create or replace function svc.svc_auto_key_status(p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_day      timestamptz := date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur';
  v_paused   text;
  v_tested   timestamptz;
  v_seen     timestamptz;
  v_recorded timestamptz;
  v_today    jsonb;
begin
  if p_user is null then
    raise exception 'user_id 不能是 null';
  end if;
  perform private.auto_cleanup();
  select k.paused, k.last_test_at, k.last_seen_at, k.last_record_at into v_paused, v_tested, v_seen, v_recorded
    from private.auto_keys k where k.user_id = p_user;
  if not found then
    return null;
  end if;
  select jsonb_build_object(
           'received', count(*) filter (where e.kind not in ('test', 'key', 'limited')),
           'recorded', count(*) filter (where e.kind = 'recorded'),
           'asked', count(*) filter (where e.kind = 'asked'),
           'dropped', count(*) filter (where e.kind in ('drop', 'otp', 'unknown', 'error')),
           'unsupported', count(*) filter (where e.kind = 'unsupported'),
           'unnotified', count(*) filter (where e.kind in ('recorded', 'asked')
                                            and (e.notified = false or (e.notified is null and e.at < now() - interval '2 minutes'))))
    into v_today
    from private.auto_events e where e.user_id = p_user and e.at >= v_day;
  return jsonb_build_object('paused', v_paused, 'tg', exists (select 1 from private.telegram_links l where l.user_id = p_user),
    'tested_at', v_tested, 'seen_at', v_seen, 'recorded_at', v_recorded,
    'ai_ok', coalesce((select jsonb_object_agg(a.src, true) from private.auto_ai_ok a where a.user_id = p_user), '{}'::jsonb),
    'today', v_today);
end;
$$;

-- ---------- 收通知（auto-notify 用：每个请求先叫 begin） ----------
-- 认人＋限流。p_src＝认得的来源代号；Edge Function 认不出来源时传 null。回传：
--   null：钥匙查不到（这时什么都不做，连旧资料都不清——免得乱猜的密钥也能让服务器做事）
--   {"user": uuid, "tg": telegram_id|null, "paused": 原因|null, "limited": bool, "warn": bool, "keep_samples": bool, "ai_ok": bool}
-- 限流：这个人 1 小时内同一类（通知／测试）没被挡下的请求，通知满 60、测试满 5 → limited：
--   不写 hit；warn＝要不要用 bot 提醒「收到太多次」（只给通知、马来西亚每天一次，记在 limit_warned_on）；
--   'limited' event 每人每小时最多一笔（密钥外泄被狂送时也不会一直加列）。
-- 没超过：写一笔 hit；测试 → 更新 last_test_at；通知而且来源认得（p_src 不是 null）→ 更新 last_seen_at。
-- ai_ok＝这个来源有没有同意 AI（p_src null → false）。暂停中照样回传（由 Edge Function 决定怎么处理、写 event）。
create or replace function svc.svc_auto_begin(p_key_hash text, p_test boolean, p_src text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_user    uuid;
  v_paused  text;
  v_keep    boolean;
  v_warned  date;
  v_today   date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_limited boolean := false;
  v_warn    boolean := false;
  n         integer;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'key_hash 不合格';
  end if;
  if p_test is null then
    raise exception 'test 不能是 null';
  end if;
  if p_src is not null and p_src !~ '^[a-z][a-z0-9_]{1,19}$' then
    raise exception 'src 不合格';
  end if;
  -- 1. 认人：查不到就回 null，什么都不做
  select a.user_id into v_user from private.auto_keys a where a.key_hash = p_key_hash;
  if not found then
    return null;
  end if;
  -- 2. 按人上锁，再顺手清旧资料（先锁再清：清理只锁得到的列、不等别人，所以拿着人锁也不会卡住）
  perform private.bot_lock_user(v_user);
  perform private.auto_cleanup();
  -- 3. 锁里再读一次钥匙：等锁的时候钥匙可能刚被作废或换掉
  select a.paused, a.keep_samples, a.limit_warned_on into v_paused, v_keep, v_warned
    from private.auto_keys a where a.user_id = v_user and a.key_hash = p_key_hash;
  if not found then
    return null;
  end if;
  -- 4. 限流（CASE 要包括号：plpgsql 读 IF 条件时，读到第一个括号外的 then 就当条件结束）
  select count(*) into n from private.auto_hits h
   where h.user_id = v_user and h.test = p_test and h.at > now() - interval '1 hour';
  if n >= (case when p_test then 5 else 60 end) then
    v_limited := true;
    if not p_test and v_warned is distinct from v_today then
      v_warn := true;
      update private.auto_keys set limit_warned_on = v_today where user_id = v_user;
    end if;
    if not exists (select 1 from private.auto_events e
                    where e.user_id = v_user and e.kind = 'limited' and e.at > now() - interval '1 hour') then
      insert into private.auto_events (user_id, src, kind) values (v_user, p_src, 'limited');
    end if;
  else
    insert into private.auto_hits (user_id, test) values (v_user, p_test);
    if p_test then
      update private.auto_keys set last_test_at = now() where user_id = v_user;
    elsif p_src is not null then
      update private.auto_keys set last_seen_at = now() where user_id = v_user;
    end if;
  end if;
  return jsonb_build_object('user', v_user, 'tg', (select l.telegram_id from private.telegram_links l where l.user_id = v_user),
    'paused', v_paused, 'limited', v_limited, 'warn', v_warn, 'keep_samples', v_keep,
    'ai_ok', p_src is not null and exists (select 1 from private.auto_ai_ok o where o.user_id = v_user and o.src = p_src));
end;
$$;

-- 记一笔 event（不存原文），回这个人 24 小时内同种类的数目（含这一笔；例如「认不出的提醒每人每天最多 3 则」用）。
-- src_raw 只在 'unsupported'（原来的来源名字，截 40 字）或空字串（＝快捷指令没带来源）时存，其他一律存 null。
-- 种类不在清单 → 表的检查会报错。按人上锁：同时几则进来也数得准。
create or replace function svc.svc_auto_event(p_user uuid, p_src text, p_kind text, p_src_raw text default null) returns integer
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  n integer;
begin
  if p_user is null or p_kind is null then
    raise exception '参数不合格';
  end if;
  if p_src is not null and p_src !~ '^[a-z][a-z0-9_]{1,19}$' then
    raise exception 'src 不合格';
  end if;
  perform private.bot_lock_user(p_user);
  insert into private.auto_events (user_id, src, kind, src_raw)
  values (p_user, p_src, p_kind, case when p_kind = 'unsupported' or p_src_raw = '' then left(p_src_raw, 40) end);
  select count(*) into n from private.auto_events e
   where e.user_id = p_user and e.kind = p_kind and e.at > now() - interval '24 hours';
  return n;
end;
$$;

-- 试用期样本：只有钥匙的 keep_samples 为真，而且这个人的邮箱「现在」就在站主名单（private.owner_emails）才存
-- （旗标出错也存不到朋友的原文）。原文截 1000 字、src_raw 与 result 截 40 字。回传有没有存。
-- 按人上锁：跟作废钥匙排队（作废之后不会再多一笔）。
create or replace function svc.svc_auto_sample(p_user uuid, p_src text, p_text text, p_at timestamptz, p_result text, p_src_raw text default null) returns boolean
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null or p_text is null or p_result is null then
    raise exception '参数不合格';
  end if;
  if p_src is not null and p_src !~ '^[a-z][a-z0-9_]{1,19}$' then
    raise exception 'src 不合格';
  end if;
  perform private.bot_lock_user(p_user);
  if not exists (select 1 from private.auto_keys k
                   join auth.users u on u.id = k.user_id
                   join private.owner_emails o on o.email = lower(u.email)
                  where k.user_id = p_user and k.keep_samples) then
    return false;
  end if;
  insert into private.auto_samples (user_id, src, src_raw, text, at, result)
  values (p_user, p_src, left(p_src_raw, 40), left(p_text, 1000), p_at, left(p_result, 40));
  return true;
end;
$$;

-- 第 2 段的 svc 函数一律只给 service_role（Postgres 新建函数默认开放给 public，要逐一收回）
revoke all on function svc.svc_auto_key_set(uuid, text, boolean, text)                  from public, anon, authenticated;
revoke all on function svc.svc_auto_key_pause(uuid, boolean)                            from public, anon, authenticated;
revoke all on function svc.svc_auto_key_revoke(uuid)                                    from public, anon, authenticated;
revoke all on function svc.svc_auto_ai_consent(uuid, text, boolean)                     from public, anon, authenticated;
revoke all on function svc.svc_auto_key_status(uuid)                                    from public, anon, authenticated;
revoke all on function svc.svc_auto_begin(text, boolean, text)                          from public, anon, authenticated;
revoke all on function svc.svc_auto_event(uuid, text, text, text)                       from public, anon, authenticated;
revoke all on function svc.svc_auto_sample(uuid, text, text, timestamptz, text, text)   from public, anon, authenticated;
grant execute on function svc.svc_auto_key_set(uuid, text, boolean, text)                to service_role;
grant execute on function svc.svc_auto_key_pause(uuid, boolean)                          to service_role;
grant execute on function svc.svc_auto_key_revoke(uuid)                                  to service_role;
grant execute on function svc.svc_auto_ai_consent(uuid, text, boolean)                   to service_role;
grant execute on function svc.svc_auto_key_status(uuid)                                  to service_role;
grant execute on function svc.svc_auto_begin(text, boolean, text)                        to service_role;
grant execute on function svc.svc_auto_event(uuid, text, text, text)                     to service_role;
grant execute on function svc.svc_auto_sample(uuid, text, text, timestamptz, text, text) to service_role;

-- ======================= 结尾（之后的段落加在这一行前面） =======================

-- 请 API 重新读一次栏位与函数清单（新增 via 栏要让 App 查得到；重复通知无害）
notify pgrst, 'reload schema';

commit;
