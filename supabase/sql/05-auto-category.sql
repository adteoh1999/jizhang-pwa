-- 记账 App · 05 自动记账的分类（新函数，不改旧东西）
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/05-auto-category.sql）。可以重复执行。
-- 前提：01-tables.sql、02-private.sql、04-auto.sql 已经跑过。跑完用 verify-auto-category.sql 检查。
-- 原则：服务器只新增，不改旧东西——只建一个新函数 svc.svc_auto_category；不改任何表结构、旧函数、触发器。
--       唯一会写的旧表是 public.categories：替开了自动记账的人新增一列固定 id 的分类（已经有就不动）。
-- 函数一律 security definer + search_path = ''，内容写完整名称。

begin;

-- 3 秒拿不到锁就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

-- 自动记账专用分类：第一次用到时替这个人新增一列（固定 id，例如 'auto_tng'；App 同步后自己出现，旧版 App 不用更新）。
-- 只替开了自动记账的人建（private.auto_keys 有这个人），没有就报错。
-- 已经有这一列（改过名、换过图示、删掉了、收支不一样都算）→ 一律不动它，照实回传。
-- sort：排在这个人所有支出分类（含删掉的）最后、至少 6（App 内建支出分类是 0–5）、最多 1000000
--       （max(sort) 先转 bigint 再 +1：sort 是 integer，最大值再 +1 会溢位报错）。
-- 两则同时来：on conflict do nothing，不会建出两个；不加 private.bot_lock_user（少一个「等锁逾时」的来源）。
-- 已知限制：这个人已经有同名的支出分类时，会再建一个同名的（不同 id）——App 改那个分类的图示会存不了、
--           CSV 导出再导入会并成一个。verify AC9 有说明测试。
-- 回传 {"id","name","kind","sort","deleted","created"}（created：这次有没有新增）。
create or replace function svc.svc_auto_category(p_user uuid, p_id text, p_name text, p_icon text) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  c     public.categories;
  v_new boolean;
begin
  if p_user is null or p_id is null or p_id !~ '^auto_[a-z][a-z0-9_]{1,19}$'
     or p_name is null or char_length(p_name) not between 1 and 30 or p_name <> btrim(p_name)
     or p_icon is null or char_length(p_icon) not between 1 and 30 then
    raise exception '参数不合格';
  end if;
  if not exists (select 1 from private.auto_keys k where k.user_id = p_user) then
    raise exception '没有自动记账钥匙';
  end if;
  -- 没有 group by 的 max() 一定刚好一列：这个人没有任何支出分类时 max 是 null → coalesce 0 → 至少 6
  insert into public.categories (user_id, id, kind, name, icon, sort, updated_at)
  select p_user, p_id, 'expense', p_name, p_icon,
         least(greatest(coalesce(max(x.sort)::bigint + 1, 0), 6), 1000000)::integer, now()
    from public.categories x where x.user_id = p_user and x.kind = 'expense'
  on conflict (user_id, id) do nothing;
  v_new := found;
  select * into c from public.categories x where x.user_id = p_user and x.id = p_id;
  return jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind, 'sort', c.sort, 'deleted', c.deleted, 'created', v_new);
end;
$$;

revoke all on function svc.svc_auto_category(uuid, text, text, text) from public, anon, authenticated;
grant execute on function svc.svc_auto_category(uuid, text, text, text) to service_role;

-- ======================= 结尾：让 PostgREST 重新读函数清单，然后提交 =======================
notify pgrst, 'reload schema';
commit;
