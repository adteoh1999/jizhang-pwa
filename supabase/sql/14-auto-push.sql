-- 记账 App · 14 付款通知（v5.1）：TNG、Apple Pay 自动记账的讯息也推送到 App；要先问的，App 里也能按「要记」「不用」。
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/14-auto-push.sql）。可以重复执行。
-- 前提：01、02、04、09 已经跑过（要用 private.bot_pending、auto_asks、push_subs 和 svc_bot_confirm／svc_bot_discard）。跑完用 verify-auto-push.sql 检查。
-- 原则：只新增 1 张表、1 个内部函数、4 个 svc 函数；不改任何旧表、旧栏位、旧函数。没有人叫它的时候没有任何影响。
-- 绝不记两笔：App 按的走 Telegram 按钮现在用的同一个函数、同一个编号；这个文件自己不写账。
-- 函数一律 security definer + search_path = ''；只有 service_role 能执行（给 Edge Function auto-notify、auto-ask 用）。

begin;

-- 3 秒拿不到锁就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

-- 自动记账先问的那一笔：为什么问、像哪一笔、Telegram 那则讯息的编号（App 按了要去改那一则；还没送到是 null）。
-- bot_pending.reason 只分 similar／big，不够 App 写出一样的问句，所以另外存。这个人下次存的时候，顺手删掉他超过 48 小时的。
-- reason 的清单跟 svc_auto_ask_save 里那份要一起改。
create table if not exists private.auto_ask_msgs (
  user_id       uuid        not null references auth.users (id) on delete cascade,
  pending_id    uuid        not null,
  reason        text        not null check (reason in ('big', 'similar', 'income', 'unsure', 'topup', 'pending_dup', 'ai')),
  similar_tx_id uuid,
  message_id    bigint      check (message_id > 0),
  created_at    timestamptz not null default now(),
  primary key (user_id, pending_id)
);

-- 多一层防线：开 RLS、不建 policy（definer 函数不受影响）；外人与一般用户都碰不到
alter table private.auto_ask_msgs enable row level security;
revoke all on private.auto_ask_msgs from public, anon, authenticated;

-- 内部小工具（放 private，不开放给 API）：这个问句现在怎样 → {"state": …, "tx": 账或 null}。看现有的表推出来，不另外存「按了什么」：
--   open＝还没按、不到 24 小时（跟 svc_bot_confirm 同一个写法）；yes＝已经记了（之后删掉的也是 yes，tx.deleted 是 true）；
--   no＝问句没了、也没有账（按了不用，或解除了 Telegram）；gone＝太久、别人的、不是自动记账的问句、没有这个编号。
create or replace function private.auto_ask_state(p_user uuid, p_pending uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_at timestamptz;
  v_tx jsonb;
begin
  select a.created_at into v_at from private.auto_asks a where a.user_id = p_user and a.pending_id = p_pending;
  if not found then
    return jsonb_build_object('state', 'gone', 'tx', null);
  end if;
  if exists (select 1 from private.bot_pending b
              where b.id = p_pending and b.user_id = p_user and b.created_at > now() - interval '24 hours') then
    return jsonb_build_object('state', 'open', 'tx', null);
  end if;
  v_tx := private.bot_tx_json(p_user, p_pending);
  if v_tx is not null then
    return jsonb_build_object('state', 'yes', 'tx', v_tx);
  end if;
  return jsonb_build_object('state', case when v_at > now() - interval '24 hours' then 'no' else 'gone' end, 'tx', null);
end;
$$;

-- 这个人的推送订阅（只读）：[{ id, endpoint, p256dh, auth }]，先开的在前面；没有回 []。
-- 没有单独的「付款通知」开关：开了 App 推送的装置就收得到。
create or replace function svc.svc_push_subs(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null then raise exception '参数不合格'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)
                                    order by s.created_at, s.id), '[]'::jsonb)
            from private.push_subs s where s.user_id = p_user);
end;
$$;

-- 存「为什么问」和 Telegram 讯息编号；回现在怎样（auto_ask_state）。p_message_id 是 null ＝ 还没送到（原来有的编号留着）。
-- 同一个问句会存两次（推送前、Telegram 送到后），原因两次都一样，所以第二次只更新编号。
-- 不是这个人的自动记账问句 → 不存、回 gone。跟 answer 拿同一把人锁，所以「刚存好编号」和「App 刚按」一定有先后：
-- 先存好 → answer 拿得到编号；先按了 → 这里回 yes／no，由 auto-notify 自己去改那则讯息。
create or replace function svc.svc_auto_ask_save(p_user uuid, p_pending uuid, p_reason text, p_similar uuid, p_message_id bigint) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null or p_pending is null
     or p_reason is null or p_reason not in ('big', 'similar', 'income', 'unsure', 'topup', 'pending_dup', 'ai')
     or (p_message_id is not null and p_message_id <= 0) then
    raise exception '参数不合格';
  end if;
  perform private.bot_lock_user(p_user);
  if exists (select 1 from private.auto_asks a where a.user_id = p_user and a.pending_id = p_pending) then
    delete from private.auto_ask_msgs m where m.user_id = p_user and m.created_at < now() - interval '48 hours';
    insert into private.auto_ask_msgs as m (user_id, pending_id, reason, similar_tx_id, message_id)
    values (p_user, p_pending, p_reason, p_similar, p_message_id)
    on conflict (user_id, pending_id) do update set message_id = coalesce(excluded.message_id, m.message_id);
  end if;
  return private.auto_ask_state(p_user, p_pending);
end;
$$;

-- 还没按的问句（只读）：新到旧、最多 20 个；没有回 []。只有自动记账的（截图来的问句 App 不管）。
-- reason、similar 先用 auto_ask_msgs 的；还没存（或存不进去）就用 bot_pending 的。
create or replace function svc.svc_auto_asks(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null then raise exception '参数不合格'; end if;
  return (select coalesce(jsonb_agg(q.ask order by q.created_at desc, q.id desc), '[]'::jsonb) from (
    select b.created_at, b.id, jsonb_build_object(
             'id', b.id, 'src', a.via, 'reason', coalesce(m.reason, b.reason), 'kind', b.kind, 'amount_minor', b.amount_minor,
             'category_id', b.category_id, 'occurred_on', b.occurred_on, 'note', b.note, 'created_at', b.created_at,
             'similar', private.bot_tx_json(p_user, coalesce(m.similar_tx_id, b.similar_tx_id))) as ask
      from private.bot_pending b
      join private.auto_asks a on a.user_id = b.user_id and a.pending_id = b.id
      left join private.auto_ask_msgs m on m.user_id = b.user_id and m.pending_id = b.id
     where b.user_id = p_user and b.created_at > now() - interval '24 hours'
     order by b.created_at desc, b.id desc limit 20) q);
end;
$$;

-- App 按了「要记」（p_yes true）／「不用」（false）。还开着 → 叫 Telegram 按钮用的那两个函数（同一个编号，所以不会两笔）；
-- 已经按过、太久、别人的 → 什么都不做。回 auto_ask_state ＋ telegram_id、message_id（给 Edge Function 改那则讯息，不回给 App）。
-- svc_bot_discard 自己不看 24 小时，所以一定先看 state 是 open 才叫。
create or replace function svc.svc_auto_ask_answer(p_user uuid, p_pending uuid, p_yes boolean) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_tg bigint;
begin
  if p_user is null or p_pending is null or p_yes is null then raise exception '参数不合格'; end if;
  perform private.bot_lock_user(p_user);
  select l.telegram_id into v_tg from private.telegram_links l where l.user_id = p_user;
  if v_tg is not null and private.auto_ask_state(p_user, p_pending)->>'state' = 'open' then
    if p_yes then
      perform svc.svc_bot_confirm(v_tg, p_pending);
    else
      perform svc.svc_bot_discard(v_tg, p_pending);
    end if;
  end if;
  return private.auto_ask_state(p_user, p_pending) || jsonb_build_object('telegram_id', v_tg,
    'message_id', (select m.message_id from private.auto_ask_msgs m where m.user_id = p_user and m.pending_id = p_pending));
end;
$$;

revoke all on function private.auto_ask_state(uuid, uuid)                      from public, anon, authenticated;
revoke all on function svc.svc_push_subs(uuid)                                 from public, anon, authenticated;
revoke all on function svc.svc_auto_ask_save(uuid, uuid, text, uuid, bigint)   from public, anon, authenticated;
revoke all on function svc.svc_auto_asks(uuid)                                 from public, anon, authenticated;
revoke all on function svc.svc_auto_ask_answer(uuid, uuid, boolean)            from public, anon, authenticated;
grant execute on function svc.svc_push_subs(uuid)                               to service_role;
grant execute on function svc.svc_auto_ask_save(uuid, uuid, text, uuid, bigint) to service_role;
grant execute on function svc.svc_auto_asks(uuid)                               to service_role;
grant execute on function svc.svc_auto_ask_answer(uuid, uuid, boolean)          to service_role;

-- 自己先查一次，不对就整份撤回
do $$
declare
  f text;
begin
  if (select count(*) from pg_proc p where p.pronamespace = 'svc'::regnamespace
        and p.proname in ('svc_push_subs', 'svc_auto_ask_save', 'svc_auto_asks', 'svc_auto_ask_answer')) <> 4 then
    raise exception '函数数目不对，整份撤回';
  end if;
  foreach f in array array['svc.svc_push_subs(uuid)', 'svc.svc_auto_ask_save(uuid,uuid,text,uuid,bigint)', 'svc.svc_auto_asks(uuid)',
                           'svc.svc_auto_ask_answer(uuid,uuid,boolean)'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute')
       or not has_function_privilege('service_role', f, 'execute') then
      raise exception '权限不对（%），整份撤回', f;
    end if;
  end loop;
end
$$;

notify pgrst, 'reload schema';

commit;
