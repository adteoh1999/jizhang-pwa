-- 记账 App · 06 卡包（public.cards：信用卡、借记卡、车贷、房贷、保险的到期提醒，一张卡＝一列）
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/06-cards.sql）。可以重复执行。
-- 前提：01-tables.sql 已经跑过（要用它的 public.lww_guard()）。跑完用 verify-cards.sql 检查。
-- 原则：服务器只新增，不改旧东西——只建一张新表 public.cards，加上它自己的索引、权限、RLS、触发器；
--       不改 lww_guard、不改任何旧表旧函数、不加进 Realtime 发布（其他设备最慢约 60 秒更新）。
-- 只有本人读得到、改得到：RLS 三条规则都比对「这列是不是登录的人的」；未登录（anon）什么权限都没有；
--       登录的人与未登录都不能删除（App 一律标记删除 deleted = true；只有 service_role 与删号时的 cascade 会真的删掉）。
-- 服务器的检查只挡「资料坏掉」，不比 App 严：不挡完整卡号（App 挡），也不管「4 月 31 号」这类月份配日子（App 算月底）。
--       不然 App 存得进、上传却被拒，就会一直卡在「同步失败」。

begin;

-- 3 秒拿不到锁就放弃（整个文件撤回、什么都没改）：建外键要短暂锁住 auth.users，不让登录、注册排在后面卡住
set local lock_timeout = '3s';

-- ---------- 1. 资料表 ----------
-- 共通栏位跟 01 的三张表一样：user_id（谁的）、updated_at（客户端最后修改时间）、deleted（标记删除）、
--   server_updated_at（服务器写入时间，同步拉取的游标，由 trigger 设定）
-- 卡号只存前 4、后 4 位（空字串或刚好 4 个数字），而且只有信用卡、借记卡才有；车贷、房贷这类（other）一律空的。
-- 到期日三种形状：none 没有到期日；monthly 每月几号（只有 due_day）；yearly 每年几月几号（due_month、due_day 都要有）。
-- paid_through：已还到哪一期——每月的是 'YYYY-MM'、每年的是 'YYYY'，空字串＝还没还过。
create table if not exists public.cards (
  user_id           uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id                uuid        not null,
  kind              text        not null check (kind in ('credit', 'debit', 'other')),   -- 信用卡、借记卡、其他（车贷、房贷、保险、自定义）
  type              text        not null check (char_length(type) between 1 and 12),     -- 显示的类型字
  name              text        not null check (char_length(name) between 1 and 30),
  first4            text        not null default '' check (first4 ~ '^([0-9]{4})?$'),
  last4             text        not null default '' check (last4 ~ '^([0-9]{4})?$'),
  due_kind          text        not null check (due_kind in ('monthly', 'yearly', 'none')),
  due_month         smallint    check (due_month between 1 and 12),
  due_day           smallint    check (due_day between 1 and 31),
  amount_minor      bigint      check (amount_minor between 1 and 9999999999),             -- 每期金额（仙），可空；上限同账目
  record_expense    boolean     not null,                                                  -- 按「我还了」时要不要记一笔支出
  category_id       text        not null default 'bills' check (char_length(category_id) between 1 and 64),
  note              text        not null default '' check (char_length(note) <= 200),
  paid_through      text        not null default '' check (paid_through ~ '^([0-9]{4}(-(0[1-9]|1[0-2]))?)?$'),
  start_on          date        not null,                                                  -- 从哪天开始算期（马来西亚日期）
  sort              integer     not null default 0,                                        -- 预留，这一版不给手动排序
  updated_at        timestamptz not null,
  deleted           boolean     not null default false,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, id),   -- 每人各自不重复，跟 01 的三张表一样
  constraint cards_due_shape check (
       (due_kind = 'none'    and due_month is null     and due_day is null)
    or (due_kind = 'monthly' and due_month is null     and due_day is not null)
    or (due_kind = 'yearly'  and due_month is not null and due_day is not null)),
  constraint cards_numbers_only_cards check (kind in ('credit', 'debit') or (first4 = '' and last4 = ''))
);

-- 同步拉取用：按「谁的、服务器时间」找新改过的列
create index if not exists cards_sync_idx on public.cards (user_id, server_updated_at);

-- ---------- 2. 权限：登录的人可读、可新增、可修改；不能删除；未登录什么都不行（照 01） ----------
revoke all on public.cards from public, anon, authenticated;
grant select, insert, update on public.cards to authenticated;
grant select, insert, update on public.cards to service_role;

-- ---------- 3. RLS：只有本人读得到、改得到（每个人只能碰自己的列） ----------
alter table public.cards enable row level security;

drop policy if exists own_select on public.cards;
drop policy if exists own_insert on public.cards;
drop policy if exists own_update on public.cards;
create policy own_select on public.cards for select to authenticated using (user_id = (select auth.uid()));
create policy own_insert on public.cards for insert to authenticated with check (user_id = (select auth.uid()));
create policy own_update on public.cards for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------- 4. 「最后修改者胜」trigger：沿用 01 的 public.lww_guard()，不改它 ----------
-- 它会：客户端时间快 5 分钟以上就压回现在；修改时旧时间静默略过；修改时 user_id 改回原值；设 server_updated_at。
-- （它只对 transactions 的 source 栏有特别处理，卡片用不到。）
drop trigger if exists lww_guard on public.cards;
create trigger lww_guard before insert or update on public.cards for each row execute function public.lww_guard();

-- 请 API 重新读一次表清单（新表要让 App 查得到；重复通知无害）
notify pgrst, 'reload schema';

commit;
