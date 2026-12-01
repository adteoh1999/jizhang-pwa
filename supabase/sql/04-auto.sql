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
-- 可为空、没有预设：加栏只改表定义，旧账不会被改写。App 上传的栏位清单不含 via，所以 App 洗不掉它。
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

-- ======================= 结尾（之后的段落加在这一行前面） =======================

-- 请 API 重新读一次栏位与函数清单（新增 via 栏要让 App 查得到；重复通知无害）
notify pgrst, 'reload schema';

commit;
