-- 记账 App · 14 付款通知（v5.1）：TNG、Apple Pay 自动记账的讯息也推送到 App；等他决定的（要记吗、要撤销吗）App 里也能按，
--   留 14 天，没连 Telegram 的人也能用；可以选在 Telegram 还是 App 通知。
-- 用法：在 Supabase SQL Editor 贴上整个文件，按 Run（或 supabase db query --remote -f supabase/sql/14-auto-push.sql）。可以重复执行。
-- 前提：01、02、04、09 已经跑过。跑完用 verify-auto-push.sql 检查。
-- 原则：只新增 2 张表、2 个内部函数、9 个 svc 函数；不改任何旧表、旧栏位、旧函数。没有人叫它的时候没有任何影响。
-- 绝不记两笔：App 按「要记」写的账，编号＝问句编号（跟 Telegram 按钮写的同一个），on conflict do nothing。
-- 函数一律 security definer + search_path = ''；只有 service_role 能执行（给 Edge Function auto-notify、auto-ask、push-sub 用）。

begin;

-- 3 秒拿不到锁就放弃（整个文件撤回、什么都没改）
set local lock_timeout = '3s';

-- ---------- 1. 资料表 ----------
-- 等他决定的，一个一列，自己带一份草稿：bot_pending 只留 24 小时、而且一定要有 Telegram。
--   ask：add＝要记吗（id＝问句编号＝之后那笔账的编号）；undo＝要撤销吗（id＝那笔账的编号）。
--   bot：Telegram 那边也问了（bot_pending 有同一个编号）。reason：为什么问（App 写小字用）。message_id：Telegram 那则的编号，还没送到是 null。
--   said_no：按了「不用」（App 按的，或 auto_app_sync 看出 Telegram 按了）。按了「要记」不用另外存：账在就是记了。
--            在 App 按了「撤销」也记：账删着时照样算 yes，之后他按「放回去」就算「不用」，不会再问一次。
--   满 14 天的，下次读或写的时候顺手删（只删这个人的）。reason 有哪些，svc_auto_ask_save 检查。
create table if not exists private.auto_app_asks (
  user_id       uuid        not null references auth.users (id) on delete cascade,
  id            uuid        not null,
  ask           text        not null check (ask in ('add', 'undo')),
  bot           boolean     not null,
  via           text        not null,
  reason        text        not null,
  kind          text        not null check (kind in ('expense', 'income')),
  amount_minor  bigint      not null check (amount_minor between 1 and 9999999999),
  category_id   text        not null,
  occurred_on   date        not null,
  note          text        not null,
  similar_tx_id uuid,
  message_id    bigint      check (message_id > 0),
  said_no       boolean     not null default false,
  created_at    timestamptz not null default now(),
  primary key (user_id, id)
);

-- 付款通知要发到哪；没有这一列＝没选过（预设看 svc_auto_push）。跟卡包提醒的 notify_prefs 分开（那张表只收卡包的）。
create table if not exists private.auto_notify_prefs (
  user_id    uuid        primary key references auth.users (id) on delete cascade,
  channel    text        not null check (channel in ('telegram', 'app', 'both')),
  updated_at timestamptz not null default now()
);

-- 多一层防线：开 RLS、不建 policy（definer 函数不受影响）；外人与一般用户都碰不到
alter table private.auto_app_asks enable row level security;
alter table private.auto_notify_prefs enable row level security;
revoke all on private.auto_app_asks from public, anon, authenticated;
revoke all on private.auto_notify_prefs from public, anon, authenticated;

-- ---------- 2. 内部小工具（放 private，不开放给 API） ----------
-- 把这个人的清单弄成现在的样子；每次读写前先叫。原则：有一点不确定就当还开着（多问一次没事，藏起来会漏记）。
-- 1. 删掉满 14 天的。
-- 2. Telegram 还开着的自动记账问句，清单里没有就补上（没存成的、旧版 auto-notify 问的）。时间照抄问句的，第 3 条才算得准。
--    bot_pending 的 big 也用在转账那些「一律先问」的，所以不到 RM 1,000 的写 other（只说「先问你一声」）；auto-notify 存到会换成真的原因。
-- 3. Telegram 按了［不用］的记下来：问句没了、账也没有。24 小时一过 bot 会自己清问句，那不算「不用」，所以只认 23 小时 55 分以内的；
--    解除 Telegram 也会清问句，所以要现在连着、而且问之前就连着。
create or replace function private.auto_app_sync(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.auto_app_asks q where q.user_id = p_user and q.created_at < now() - interval '14 days';
  insert into private.auto_app_asks (user_id, id, ask, bot, via, reason, kind, amount_minor, category_id, occurred_on, note, similar_tx_id, created_at)
  select b.user_id, b.id, 'add', true, a.via, case when b.reason = 'big' and b.amount_minor < 100000 then 'other' else b.reason end, b.kind, b.amount_minor, b.category_id, b.occurred_on, b.note, b.similar_tx_id, b.created_at
    from private.bot_pending b
    join private.auto_asks a on a.user_id = b.user_id and a.pending_id = b.id
   where b.user_id = p_user and b.created_at > now() - interval '24 hours'
  on conflict (user_id, id) do nothing;
  update private.auto_app_asks q set said_no = true
   where q.user_id = p_user and q.ask = 'add' and q.bot and not q.said_no and q.created_at > now() - interval '23 hours 55 minutes'
     and exists (select 1 from private.telegram_links l where l.user_id = p_user and l.linked_at <= q.created_at)
     and not exists (select 1 from private.bot_pending b where b.id = q.id)
     and not exists (select 1 from public.transactions t where t.user_id = p_user and t.id = q.id);
end;
$$;

-- 这一个现在怎样 → {"state": …, "tx": 那笔账或 null}：
--   open＝还没按；yes＝照做了（要记：账在，之后删掉的也是 yes、tx.deleted 是 true；要撤销：账删了）；no＝按了不用；
--   gone＝满 14 天、别人的、没有这个编号、要撤销的那笔账不见了。
create or replace function private.auto_app_state(p_user uuid, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  q    private.auto_app_asks;
  v_tx jsonb;
begin
  select * into q from private.auto_app_asks x where x.user_id = p_user and x.id = p_id;
  if not found then
    return jsonb_build_object('state', 'gone', 'tx', null);
  end if;
  v_tx := private.bot_tx_json(p_user, p_id);
  return jsonb_build_object('state', case
    when q.ask = 'undo' and v_tx is null then 'gone'
    when q.ask = 'undo' and (v_tx->>'deleted')::boolean then 'yes'
    when q.ask = 'add' and v_tx is not null then 'yes'
    when q.said_no then 'no'
    else 'open' end, 'tx', v_tx);
end;
$$;

-- ---------- 3. 选哪里通知 ----------
-- { channel, subs: [{ id, endpoint, p256dh, auth }]，先开的在前面 }（只读）。
-- channel：选过的照选的；没选过：没连 Telegram＝app，连了＝telegram，连了又开了 App 通知＝both。
create or replace function svc.svc_auto_push(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_subs jsonb;
begin
  if p_user is null then raise exception '参数不合格'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)
                            order by s.created_at, s.id), '[]'::jsonb) into v_subs
    from private.push_subs s where s.user_id = p_user;
  return jsonb_build_object('subs', v_subs, 'channel', coalesce(
    (select p.channel from private.auto_notify_prefs p where p.user_id = p_user),
    case when not exists (select 1 from private.telegram_links l where l.user_id = p_user) then 'app'
         when v_subs = '[]'::jsonb then 'telegram' else 'both' end));
end;
$$;

create or replace function svc.svc_auto_push_set(p_user uuid, p_channel text) returns void
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null or coalesce(p_channel, '') not in ('telegram', 'app', 'both') then raise exception '参数不合格'; end if;
  insert into private.auto_notify_prefs (user_id, channel, updated_at) values (p_user, p_channel, now())
  on conflict (user_id) do update set channel = excluded.channel, updated_at = excluded.updated_at;
end;
$$;

-- 在「付款通知」页开这台手机的通知；回付款通知的 channel。订阅照旧由 svc_push_subscribe 存（它会顺手改卡包提醒的选择，
-- 两页是分开选的，所以改完放回原样）；付款通知选的是 telegram → 改成 both。
create or replace function svc.svc_auto_push_subscribe(p_user uuid, p_endpoint text, p_p256dh text, p_auth text) returns text
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_card private.notify_prefs;
  v_had  boolean;
begin
  if p_user is null then raise exception '参数不合格'; end if;
  perform pg_advisory_xact_lock(hashtext('push:' || p_user::text));   -- 跟 svc_push_subscribe 同一把
  select * into v_card from private.notify_prefs p where p.user_id = p_user and p.topic = 'card_remind';
  v_had := found;
  perform svc.svc_push_subscribe(p_user, p_endpoint, p_p256dh, p_auth, 'card_remind');
  if v_had then
    update private.notify_prefs p set channel = v_card.channel, updated_at = v_card.updated_at where p.user_id = p_user and p.topic = 'card_remind';
  else
    delete from private.notify_prefs p where p.user_id = p_user and p.topic = 'card_remind';
  end if;
  update private.auto_notify_prefs p set channel = 'both', updated_at = now() where p.user_id = p_user and p.channel = 'telegram';
  return svc.svc_auto_push(p_user)->>'channel';
end;
$$;

-- ---------- 4. 等他决定的 ----------
-- 存「为什么问」和 Telegram 讯息编号；回现在怎样（auto_app_state）。会叫两次：推送前（编号 null）、Telegram 送到以后（带编号；null 不会洗掉旧的）。
--   add：问句要在清单里（auto_app_sync 从 bot_pending 补、svc_auto_record_app 直接存），没有就回 gone、不存。
--   undo：那笔账要在、没删、是自动记的。原本是「要记吗」的那列改成问撤销；已经问过撤销的只更新：推送前那次（编号 null）＝又来一则取消，按过的重新问；存编号那次照按过的回。
-- 跟 answer 拿同一把人锁，所以「刚存好编号」和「App 刚按」一定有先后：先存好 → answer 拿得到编号；先按了 → 这里回 yes／no，由 auto-notify 自己去改那则讯息。
create or replace function svc.svc_auto_ask_save(p_user uuid, p_id uuid, p_ask text, p_reason text, p_similar uuid, p_message_id bigint) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null or p_id is null or coalesce(p_ask, '') not in ('add', 'undo')
     or coalesce(p_reason, '') not in ('big', 'similar', 'income', 'unsure', 'declined', 'card', 'topup', 'pending_dup', 'ai', 'self', 'other', 'cancelled', 'topup_failed')
     or (p_message_id is not null and p_message_id <= 0) then
    raise exception '参数不合格';
  end if;
  perform private.bot_lock_user(p_user);
  perform private.auto_app_sync(p_user);
  if p_ask = 'add' then
    update private.auto_app_asks q set reason = p_reason, similar_tx_id = p_similar, message_id = coalesce(p_message_id, q.message_id)
     where q.user_id = p_user and q.id = p_id and q.ask = 'add';
  else
    insert into private.auto_app_asks as q (user_id, id, ask, bot, via, reason, kind, amount_minor, category_id, occurred_on, note, message_id)
    select t.user_id, t.id, 'undo', false, t.via, p_reason, t.kind, t.amount_minor, t.category_id, t.occurred_on, t.note, p_message_id
      from public.transactions t
     where t.user_id = p_user and t.id = p_id and not t.deleted and t.via is not null
    on conflict (user_id, id) do update set
      ask = 'undo', bot = false, reason = excluded.reason, kind = excluded.kind, amount_minor = excluded.amount_minor,
      category_id = excluded.category_id, occurred_on = excluded.occurred_on, note = excluded.note, similar_tx_id = null,
      message_id = case when q.ask = 'undo' then coalesce(excluded.message_id, q.message_id) else excluded.message_id end,
      said_no = q.ask = 'undo' and q.said_no and p_message_id is not null,
      created_at = case when q.ask = 'undo' then q.created_at else now() end;
  end if;
  return private.auto_app_state(p_user, p_id);
end;
$$;

-- 还没按的：新到旧、最多 20 个；没有回 []。截图来的问句（没有 auto_asks）App 不管。
create or replace function svc.svc_auto_asks(p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
begin
  if p_user is null then raise exception '参数不合格'; end if;
  perform private.auto_app_sync(p_user);
  return (select coalesce(jsonb_agg(z.j order by z.created_at desc, z.id desc), '[]'::jsonb) from (
    select q.created_at, q.id, jsonb_build_object(
             'id', q.id, 'ask', q.ask, 'src', q.via, 'reason', q.reason, 'kind', q.kind, 'amount_minor', q.amount_minor,
             'category_id', q.category_id, 'occurred_on', q.occurred_on, 'note', q.note, 'created_at', q.created_at,
             'similar', private.bot_tx_json(p_user, q.similar_tx_id)) as j
      from private.auto_app_asks q
     where q.user_id = p_user and private.auto_app_state(p_user, q.id)->>'state' = 'open'
     order by q.created_at desc, q.id desc limit 20) z);
end;
$$;

-- App 按了「要记」「撤销」（p_yes true）或「不用」（false）；p_ask：他画面上看到的是哪一种；p_again：按过不用、又按「还是要记」。
-- 还开着才照做；已经按过的不推翻（先按的算），只有 p_again 能把「不用」改成要记。
-- 画面还停在「要记吗」、那笔其实已经记了又改成问撤销 → 什么都不做，回「已经记了」（不能把「要记」当成「撤销」）。
-- 要记：Telegram 那边也问了的，先叫它按钮用的同一个 svc_bot_confirm，再看一次：还开着（过了 24 小时、没连 Telegram）或他按「还是要记」，
--   才用自己的草稿、同一个编号写，on conflict do nothing，所以怎么按都只有一笔，删掉的也不会变回来。
--   再看一次变成 no ＝同一瞬间 Telegram 按了［不用］，先按的算。写完把过期的旧问句丢掉，不然 Telegram 那边再按［不用］会说「不记」。
-- 撤销：跟 svc_bot_undo 同一句（时间一定往后，别的手机才收得到）。
-- 回 auto_app_state ＋ telegram_id、message_id（给 Edge Function 改那则讯息，不回给 App）。问了以后才连的 Telegram（换了一个）→ 编号是 null：那则不在这里。
create or replace function svc.svc_auto_ask_answer(p_user uuid, p_id uuid, p_ask text, p_yes boolean, p_again boolean) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  q       private.auto_app_asks;
  v_tg    bigint;
  v_since timestamptz;
  v_state text;
begin
  if p_user is null or p_id is null or coalesce(p_ask, '') not in ('add', 'undo') or p_yes is null or p_again is null then raise exception '参数不合格'; end if;
  perform private.bot_lock_user(p_user);
  perform private.auto_app_sync(p_user);
  select * into q from private.auto_app_asks x where x.user_id = p_user and x.id = p_id;
  select l.telegram_id, l.linked_at into v_tg, v_since from private.telegram_links l where l.user_id = p_user;
  v_state := private.auto_app_state(p_user, p_id)->>'state';
  if q.ask <> p_ask then
    return jsonb_build_object('state', case when p_ask = 'add' and private.bot_tx_json(p_user, p_id) is not null then 'yes' else 'gone' end, 'tx', private.bot_tx_json(p_user, p_id),
                              'telegram_id', v_tg, 'message_id', null);
  end if;
  if q.ask = 'add' and p_yes and (v_state = 'open' or p_again) then
    if q.bot and v_tg is not null then
      perform svc.svc_bot_confirm(v_tg, p_id);
      perform private.auto_app_sync(p_user);
    end if;
    if p_again or private.auto_app_state(p_user, p_id)->>'state' = 'open' then
      insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via)
      values (p_user, p_id, q.kind, q.amount_minor, q.category_id, q.occurred_on, q.note, now(), now(), 'bot', q.via)
      on conflict (user_id, id) do nothing;
    end if;
    if q.bot and v_tg is not null and private.auto_app_state(p_user, p_id)->>'state' = 'yes' then
      perform svc.svc_bot_discard(v_tg, p_id);
    end if;
  elsif q.ask = 'undo' and p_yes and v_state = 'open' then
    update public.transactions t set deleted = true, updated_at = greatest(t.updated_at + interval '1 millisecond', now())
     where t.user_id = p_user and t.id = p_id;
    update private.auto_app_asks x set said_no = true where x.user_id = p_user and x.id = p_id;
  elsif not p_yes and v_state = 'open' then
    if q.bot and v_tg is not null then
      perform svc.svc_bot_discard(v_tg, p_id);
    end if;
    update private.auto_app_asks x set said_no = true where x.user_id = p_user and x.id = p_id;
  end if;
  return private.auto_app_state(p_user, p_id) || jsonb_build_object('telegram_id', v_tg, 'message_id', case when v_since <= q.created_at then q.message_id end);
end;
$$;

-- ---------- 5. 没连 Telegram 的人记账 ----------
-- 跟 04-auto.sql 的 svc_auto_claim、svc_auto_record 一条一条一样，只差：不用连 Telegram；要先问的存 auto_app_asks（bot 是 false）、不写 bot_pending。
-- 连了 Telegram 的人照旧走旧的两个。旧的改了规则，这里要一起改（verify AP13 逐项比对两边）。
-- 分类清单也是：svc_bot_categories 要用 Telegram 编号查，这个直接照人查，内容一样。
create or replace function svc.svc_auto_cats(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is null then raise exception '参数不合格'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'name', c.name, 'sort', c.sort, 'deleted', c.deleted)), '[]'::jsonb)
            from public.categories c where c.user_id = p_user);
end;
$$;

create or replace function svc.svc_auto_claim_app(p_user uuid, p_hash text, p_window_sec integer) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_paused text;
begin
  if p_user is null or p_hash is null or char_length(p_hash) not between 1 and 128
     or p_window_sec is null or p_window_sec not in (30, 172800) then
    raise exception '参数不合格';
  end if;
  perform private.bot_lock_user(p_user);
  select k.paused into v_paused from private.auto_keys k where k.user_id = p_user;
  if not found then
    return jsonb_build_object('status', 'gone', 'why', 'no_key');
  end if;
  if v_paused is not null then
    return jsonb_build_object('status', 'gone', 'why', 'paused');
  end if;
  insert into private.auto_recent as r (user_id, hash) values (p_user, p_hash)
    on conflict (user_id, hash) do update set at = now() where r.at < now() - make_interval(secs => p_window_sec);
  if not found then
    insert into private.auto_events (user_id, kind) values (p_user, 'dup');
    return jsonb_build_object('status', 'dup');
  end if;
  return jsonb_build_object('status', 'new');
end;
$$;

create or replace function svc.svc_auto_record_app(p_user uuid, p_src text, p_hash text, p_window_sec integer,
  p_mode text, p_kind text, p_amount_minor bigint, p_category_id text, p_occurred_on date, p_note text, p_big_minor bigint) returns jsonb
language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare
  v_id      uuid := gen_random_uuid();
  v_similar uuid;
  v_pend    boolean := false;
  v_reason  text;
  v_event   bigint;
  v_paused  text;
begin
  if p_user is null or p_src is null or p_src !~ '^[a-z][a-z0-9_]{1,19}$'
     or (p_hash is not null and (char_length(p_hash) not between 1 and 128
                                 or p_window_sec is null or p_window_sec not in (30, 172800)))
     or p_mode is null or p_mode not in ('auto', 'ask')
     or p_kind is null or p_kind not in ('expense', 'income')
     or p_amount_minor is null or p_amount_minor not between 1 and 9999999999
     or p_category_id is null or char_length(p_category_id) not between 1 and 64
     or p_occurred_on is null or p_note is null or char_length(p_note) > 500
     or (p_mode = 'auto' and (p_big_minor is null or p_big_minor not between 1 and 9999999999)) then
    raise exception '参数不合格';
  end if;
  perform private.bot_lock_user(p_user);
  select k.paused into v_paused from private.auto_keys k where k.user_id = p_user;
  if not found then
    return jsonb_build_object('status', 'gone', 'why', 'no_key');
  end if;
  if v_paused is not null then
    return jsonb_build_object('status', 'gone', 'why', 'paused');
  end if;
  if p_hash is not null then
    insert into private.auto_recent as r (user_id, hash) values (p_user, p_hash)
      on conflict (user_id, hash) do update set at = now() where r.at < now() - make_interval(secs => p_window_sec);
    if not found then
      insert into private.auto_events (user_id, src, kind) values (p_user, p_src, 'dup');
      return jsonb_build_object('status', 'dup');
    end if;
  end if;

  if p_mode = 'auto' then
    select t.id into v_similar from public.transactions t
     where t.user_id = p_user and not t.deleted and t.kind = p_kind
       and t.amount_minor = p_amount_minor and t.occurred_on = p_occurred_on
       and t.via is distinct from p_src
     order by t.created_at desc limit 1;
    if v_similar is null then
      v_pend := exists (select 1 from private.auto_app_asks q
                         where q.user_id = p_user and q.kind = p_kind and q.amount_minor = p_amount_minor
                           and q.occurred_on = p_occurred_on and q.created_at > now() - interval '24 hours'
                           and q.ask = 'add' and private.auto_app_state(p_user, q.id)->>'state' = 'open');
    end if;
    if v_similar is not null or v_pend then
      v_reason := 'similar';
    elsif p_amount_minor >= p_big_minor then
      v_reason := 'big';
    end if;
  else
    v_reason := 'big';
  end if;

  if v_reason is not null then
    insert into private.auto_app_asks (user_id, id, ask, bot, via, reason, kind, amount_minor, category_id, occurred_on, note, similar_tx_id)
    values (p_user, v_id, 'add', false, p_src, v_reason, p_kind, p_amount_minor, p_category_id, p_occurred_on, p_note, v_similar);
    insert into private.auto_events (user_id, src, kind, pending_id) values (p_user, p_src, 'asked', v_id) returning id into v_event;
    return jsonb_build_object('status', 'asked', 'reason', v_reason, 'event_id', v_event,
      'pending', jsonb_build_object('id', v_id, 'kind', p_kind, 'amount_minor', p_amount_minor, 'category_id', p_category_id,
                                    'occurred_on', p_occurred_on, 'note', p_note),
      'similar', private.bot_tx_json(p_user, v_similar));
  end if;

  insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via)
  values (p_user, v_id, p_kind, p_amount_minor, p_category_id, p_occurred_on, p_note, now(), now(), 'bot', p_src);
  update private.auto_keys set last_record_at = now() where user_id = p_user;
  insert into private.auto_events (user_id, src, kind, tx_id) values (p_user, p_src, 'recorded', v_id) returning id into v_event;
  return jsonb_build_object('status', 'recorded', 'tx', private.bot_tx_json(p_user, v_id), 'event_id', v_event);
end;
$$;

-- ---------- 6. 权限：只有 service_role 能执行；内部小工具谁都不能直接叫 ----------
revoke all on function private.auto_app_sync(uuid)                                   from public, anon, authenticated;
revoke all on function private.auto_app_state(uuid, uuid)                            from public, anon, authenticated;
revoke all on function svc.svc_auto_push(uuid)                                       from public, anon, authenticated;
revoke all on function svc.svc_auto_push_set(uuid, text)                             from public, anon, authenticated;
revoke all on function svc.svc_auto_push_subscribe(uuid, text, text, text)           from public, anon, authenticated;
revoke all on function svc.svc_auto_ask_save(uuid, uuid, text, text, uuid, bigint)   from public, anon, authenticated;
revoke all on function svc.svc_auto_asks(uuid)                                       from public, anon, authenticated;
revoke all on function svc.svc_auto_ask_answer(uuid, uuid, text, boolean, boolean)   from public, anon, authenticated;
revoke all on function svc.svc_auto_cats(uuid)                                       from public, anon, authenticated;
revoke all on function svc.svc_auto_claim_app(uuid, text, integer)                   from public, anon, authenticated;
revoke all on function svc.svc_auto_record_app(uuid, text, text, integer, text, text, bigint, text, date, text, bigint) from public, anon, authenticated;
grant execute on function svc.svc_auto_push(uuid)                                     to service_role;
grant execute on function svc.svc_auto_push_set(uuid, text)                           to service_role;
grant execute on function svc.svc_auto_push_subscribe(uuid, text, text, text)         to service_role;
grant execute on function svc.svc_auto_ask_save(uuid, uuid, text, text, uuid, bigint) to service_role;
grant execute on function svc.svc_auto_asks(uuid)                                     to service_role;
grant execute on function svc.svc_auto_ask_answer(uuid, uuid, text, boolean, boolean) to service_role;
grant execute on function svc.svc_auto_cats(uuid)                                     to service_role;
grant execute on function svc.svc_auto_claim_app(uuid, text, integer)                 to service_role;
grant execute on function svc.svc_auto_record_app(uuid, text, text, integer, text, text, bigint, text, date, text, bigint) to service_role;

-- 自己先查一次，不对就整份撤回
do $$
declare
  f text;
begin
  foreach f in array array['svc.svc_auto_push(uuid)', 'svc.svc_auto_push_set(uuid,text)', 'svc.svc_auto_push_subscribe(uuid,text,text,text)',
                           'svc.svc_auto_ask_save(uuid,uuid,text,text,uuid,bigint)', 'svc.svc_auto_asks(uuid)', 'svc.svc_auto_ask_answer(uuid,uuid,text,boolean,boolean)', 'svc.svc_auto_cats(uuid)',
                           'svc.svc_auto_claim_app(uuid,text,integer)', 'svc.svc_auto_record_app(uuid,text,text,integer,text,text,bigint,text,date,text,bigint)'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute')
       or not has_function_privilege('service_role', f, 'execute') then
      raise exception '权限不对（%），整份撤回', f;
    end if;
  end loop;
end
$$;

notify pgrst, 'reload schema';

commit;
