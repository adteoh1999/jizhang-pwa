-- 记账 App · 11 Pocket（账目的 pocket_id、private.pocket_*、svc.svc_pocket_*）的检查
--   PK0 结构与权限（账目表的 policy 没动、4 张私有表锁住、14 个函数的设定、删号与删 Pocket 跟着删）；
--   PK1 两个人各看到对方的、看不到自己的，没有 user id／邮箱／分类 id；PK2 不是成员的人什么都拿不到；
--   PK3 Apple Pay 的卡名、地点拿掉，标签、分类；PK4 收入、删掉的、没放进去的、外人乱填的都不算；
--   PK5 最近几笔、还有没有更早的、合计算全部；PK6 退出后改金额、加新账，合计不变；PK7 重新加入不算两次、编号不变；
--   PK8 移出、旧码不能用；PK9 邀请码换新、作废、过期、已经在里面；PK10 第 9 个人进不来、有人退出就空出来；
--   PK11 一小时试 10 次；PK12 未登录、一般登录的人叫不到、读不到，账目表还是只看得到自己的；
--   PK13 照 App 的上传法：没带 pocket_id 留着旧的、带 null 才清掉；PK14 名字、额度不合格，一人最多 20 个，同一个编号重按不会多一个；
--   PK15 不是建的人改不了，建的人不能退出，改名、改额度有效；PK16 删 Pocket、成员删号、建的人删号（放最后）
-- 用法：先跑过 11-pocket.sql 和 12-pocket-period.sql（v4.9 起查的是跑过 12 的样子），再 supabase db query --remote -f supabase/sql/verify-pocket.sql --yes（或贴到 SQL Editor 按 Run）。
-- 结果：一定会出现一个「错误」，内容是 VERIFY pocket: 通过数 / 总数 PASS。失败: …
--       这是故意的：用错误结束，脚本里建的临时用户、账目、Pocket 会全部自动撤回，不留垃圾。
--       看到「失败:」后面有项目名称，就把整段讯息贴给 Claude；红字开头不是 VERIFY pocket 也请整段贴回来。
-- 每一项都包在自己的 begin … exception 里：某一项出错只记成失败，其他项照样检查（后面的项用到前面建的东西，前面坏了后面也会跟着报）。
-- 「预期会报错」只认对应的错误：参数不合格＝raise_exception、表的检查＝check_violation、编号是别人的＝unique_violation、没权限＝insufficient_privilege。
-- 测试用户、账目一律 …-000000000bxx 的假号段，邮箱一律假网域 @test.invalid，店名、卡名、地点都是假的。
-- 切换身份照 verify-push.sql：request.jwt.claims 决定 auth.uid() 是谁，role 决定用哪个角色的权限；做完切回 postgres。
-- 同一个交易里 now() 不会变：账目的时间一律自己给（t0 加几分钟）。

do $$
declare
  a   uuid := '00000000-0000-4000-8000-000000000b01';  -- 甲：建 Pocket p
  b   uuid := '00000000-0000-4000-8000-000000000b02';  -- 乙：加入 p，退出、再加入、被移出
  c   uuid := '00000000-0000-4000-8000-000000000b03';  -- 丙：外人；PK14 建满 20 个；最后加入 p
  d   uuid := '00000000-0000-4000-8000-000000000b04';  -- 丁：建 Pocket q（满 8 个人）
  e   uuid := '00000000-0000-4000-8000-000000000b05';  -- 戊：一直试错的邀请码
  ms  uuid[] := array['00000000-0000-4000-8000-000000000b11', '00000000-0000-4000-8000-000000000b12', '00000000-0000-4000-8000-000000000b13', '00000000-0000-4000-8000-000000000b14',
                      '00000000-0000-4000-8000-000000000b15', '00000000-0000-4000-8000-000000000b16', '00000000-0000-4000-8000-000000000b17', '00000000-0000-4000-8000-000000000b18']::uuid[];
  ta1 uuid := '00000000-0000-4000-8000-000000000b21';
  ta2 uuid := '00000000-0000-4000-8000-000000000b22';
  ta3 uuid := '00000000-0000-4000-8000-000000000b23';
  ta4 uuid := '00000000-0000-4000-8000-000000000b24';
  ta5 uuid := '00000000-0000-4000-8000-000000000b25';
  ta6 uuid := '00000000-0000-4000-8000-000000000b26';
  ta7 uuid := '00000000-0000-4000-8000-000000000b27';
  tb1 uuid := '00000000-0000-4000-8000-000000000b31';
  tb2 uuid := '00000000-0000-4000-8000-000000000b32';
  tb3 uuid := '00000000-0000-4000-8000-000000000b33';
  tb4 uuid := '00000000-0000-4000-8000-000000000b34';
  tb5 uuid := '00000000-0000-4000-8000-000000000b35';
  tc1 uuid := '00000000-0000-4000-8000-000000000b41';
  tm1 uuid := '00000000-0000-4000-8000-000000000b51';
  t0  timestamptz := now() - interval '1 hour';
  tbs  text[] := array['private.pockets', 'private.pocket_members', 'private.pocket_frozen', 'private.pocket_tries'];
  inns text[] := array['private.pocket_shown(uuid)', 'private.pocket_json(uuid,uuid)', 'private.pocket_out(uuid,uuid)'];
  svcs text[] := array['svc.svc_pocket_list(uuid)', 'svc.svc_pocket_rows(uuid,uuid,int,text,date)', 'svc.svc_pocket_create(uuid,uuid,text,bigint,text,text,date,date,text)', 'svc.svc_pocket_edit(uuid,uuid,text,bigint,text,date,date,text,text)', 'svc.svc_pocket_delete(uuid,uuid)', 'svc.svc_pocket_invite_new(uuid,uuid)', 'svc.svc_pocket_invite_revoke(uuid,uuid)', 'svc.svc_pocket_join(uuid,text,text)', 'svc.svc_pocket_leave(uuid,uuid)', 'svc.svc_pocket_remove(uuid,uuid,int)', 'svc.svc_pocket_rename_me(uuid,uuid,text)'];
  ros  text[] := array['private.pocket_shown(uuid)', 'private.pocket_json(uuid,uuid)', 'svc.svc_pocket_list(uuid)', 'svc.svc_pocket_rows(uuid,uuid,int,text,date)'];
  pass  int := 0;
  total int := 0;
  fails text[] := '{}';
  v   text;
  rl  text;
  cd  text;
  cd2 text;
  cd3 text;
  cd4 text;
  p   uuid;
  q   uuid;
  u   uuid;
  x1  uuid;
  j   jsonb;
  j2  jsonb;
  j3  jsonb;
  n   bigint;
  n2  bigint;
  n3  bigint;
begin
  -- 临时测试用户、分类（脚本结束时会被撤回）
  insert into auth.users (instance_id, id, aud, role, email)
  select '00000000-0000-0000-0000-000000000000'::uuid, w.id, 'authenticated', 'authenticated', 'pk' || w.ord || '@test.invalid'
    from unnest(array[a, b, c, d, e] || ms) with ordinality w(id, ord);
  insert into public.categories (user_id, id, kind, name, icon, sort, updated_at, deleted)
  values (a, 'food', 'expense', '餐饮', 'food', 0, t0, false),
         (a, 'old', 'expense', '旧分类', 'gift', 1, t0, true),
         (a, 'ap', 'expense', 'Apple Pay 自动', 'shopping', 2, t0, false),
         (b, 'food', 'expense', '餐饮', 'food', 0, t0, false),
         (b, 'auto_applepay', 'expense', '改过的名字', 'shopping', 1, t0, false);

  -- PK0. 结构与权限
  total := total + 1;
  begin
    v := '';
    if not exists (select 1 from pg_attribute x
                    where x.attrelid = 'public.transactions'::regclass and x.attname = 'pocket_id' and x.atttypid = 'uuid'::regtype
                      and not x.attnotnull and not x.atthasdef and not x.attisdropped) then
      v := v || 'pocket_id栏不对 ';
    end if;
    if exists (select 1 from pg_constraint k join pg_attribute x on x.attrelid = k.conrelid and x.attnum = any (k.conkey)
                where k.conrelid = 'public.transactions'::regclass and k.contype = 'f' and x.attname = 'pocket_id') then
      v := v || 'pocket_id有外键 ';
    end if;
    if to_regclass('public.transactions_pocket_idx') is null then v := v || '少了账目索引 '; end if;
    if (select array_agg(pol.polname::text order by pol.polname::text) from pg_policy pol where pol.polrelid = 'public.transactions'::regclass)
       is distinct from array['own_insert', 'own_select', 'own_update'] then
      v := v || '账目表policy变了 ';
    end if;
    if has_table_privilege('authenticated', 'public.transactions', 'DELETE,TRUNCATE')
       or has_table_privilege('anon', 'public.transactions', 'SELECT,INSERT,UPDATE,DELETE') then
      v := v || '账目表权限变了 ';
    end if;
    if exists (select 1 from unnest(tbs) t(tb) left join pg_class x on x.oid = to_regclass(t.tb) where x.relrowsecurity is distinct from true) then
      v := v || '私有表RLS没开 ';
    end if;
    if exists (select 1 from unnest(tbs) t(tb) join pg_policy pol on pol.polrelid = to_regclass(t.tb)) then v := v || '私有表有policy '; end if;
    if exists (select 1 from unnest(tbs) t(tb), unnest(array['anon', 'authenticated']) r(rl)
                where has_table_privilege(r.rl, t.tb, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) then
      v := v || '私有表开放了 ';
    end if;
    -- 外键 5 个，都是跟着删：建的人、成员→Pocket、成员→用户、冻结→成员、试码次数→用户
    select count(*), count(*) filter (where k.confdeltype = 'c') into n, n2
      from pg_constraint k join unnest(tbs) t(tb) on k.conrelid = to_regclass(t.tb) where k.contype = 'f';
    if n <> 5 or n2 <> 5 then v := v || format('外键 %s 个、跟着删 %s 个 ', n, n2); end if;
    select count(*) into n from unnest(svcs || inns) f(sig) join pg_proc r on r.oid = to_regprocedure(f.sig)
     where r.prosecdef and 'search_path=""' = any (coalesce(r.proconfig, '{}'));
    if n <> 14 then v := v || format('definer／search_path 对的只有 %s 个函数 ', n); end if;
    select count(*) filter (where r.provolatile = 's' and f.sig = any (ros)),
           count(*) filter (where r.provolatile = 'v' and f.sig <> all (ros) and 'lock_timeout=3s' = any (coalesce(r.proconfig, '{}')))
      into n, n2 from unnest(svcs || inns) f(sig) join pg_proc r on r.oid = to_regprocedure(f.sig);
    if n <> 4 or n2 <> 10 then v := v || format('唯读 %s 个、会写而且有3秒锁 %s 个 ', n, n2); end if;
    if exists (select 1 from unnest(svcs || inns) f(sig), unnest(array['anon', 'authenticated']) r(rl) where has_function_privilege(r.rl, f.sig, 'execute')) then
      v := v || '外人叫得到函数 ';
    end if;
    if exists (select 1 from unnest(svcs) f(sig) where not has_function_privilege('service_role', f.sig, 'execute')) then
      v := v || 'service_role叫不到 ';
    end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK0 结构不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK0:' || sqlerrm));
  end;

  -- PK1. 甲建 Pocket、乙用邀请码加入；甲记 100.00、乙记 50.00 → 乙看到甲那笔（刚好 9 栏）、看不到自己的；甲反过来
  total := total + 1;
  begin
    v := '';
    p := svc.svc_pocket_create(a, gen_random_uuid(), '出去玩', 100000, '甲');
    cd := svc.svc_pocket_invite_new(a, p)->>'code';
    j := svc.svc_pocket_join(b, cd, '乙');
    if p is null or j is distinct from jsonb_build_object('r', 'ok', 'id', p) then v := v || '建立或加入=' || coalesce(j::text, 'null') || ' '; end if;
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, pocket_id)
    values (a, ta1, 'expense', 10000, 'food', '2026-12-20', '甲的一笔', t0, t0, p),
           (b, tb1, 'expense', 5000, 'food', '2026-12-21', '乙的一笔', t0, t0, p);
    j := svc.svc_pocket_rows(b, p, 30);
    j2 := svc.svc_pocket_rows(a, p, 30);
    if j->'rows' is distinct from jsonb_build_array(jsonb_build_object('id', ta1, 'no', 1, 'amount_minor', 10000, 'note', '甲的一笔',
         'occurred_on', '2026-12-20', 'created_at', t0, 'cat_name', '餐饮', 'cat_icon', 'food', 'mark', null::text)) then
      v := v || '乙看到的=' || coalesce((j->'rows')::text, 'null') || ' ';
    end if;
    if jsonb_array_length(j2->'rows') is distinct from 1 or j2 #>> '{rows,0,id}' is distinct from tb1::text or j2 #>> '{rows,0,no}' is distinct from '2' then
      v := v || '甲看到的不对 ';
    end if;
    if (select jsonb_agg(m - 'av') from jsonb_array_elements(j #> '{pocket,members}') m) is distinct from jsonb_build_array(
         jsonb_build_object('no', 1, 'slot', 0, 'name', '甲', 'me', false, 'owner', true, 'left', false, 'spent', 10000, 'by', jsonb_build_object('all', 10000)),
         jsonb_build_object('no', 2, 'slot', 1, 'name', '乙', 'me', true, 'owner', false, 'left', false, 'spent', null::numeric, 'by', null::jsonb)) then
      v := v || '成员=' || coalesce((j #> '{pocket,members}')::text, 'null') || ' ';
    end if;
    if j #> '{pocket,invite}' is distinct from 'null'::jsonb or j2 #>> '{pocket,invite,code}' is distinct from cd
       or j #>> '{pocket,owner}' is distinct from 'false' or j2 #>> '{pocket,owner}' is distinct from 'true'
       or j #>> '{pocket,name}' is distinct from '出去玩' or j #>> '{pocket,limit_minor}' is distinct from '100000' then
      v := v || 'Pocket本身不对 ';
    end if;
    if svc.svc_pocket_list(b) is distinct from jsonb_build_array(j->'pocket') then v := v || '清单跟明细不一样 '; end if;
    if strpos(j::text, a::text) > 0 or strpos(j::text, b::text) > 0 or strpos(j::text, 'test.invalid') > 0 or strpos(j::text, 'category_id') > 0 then
      v := v || '漏出user id、邮箱或分类id ';
    end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK1 互相看到的不对:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK1:' || sqlerrm));
  end;

  -- PK2. 丙不是成员：看不到、清单是空的、不能改名、不能退出；没有这个 Pocket 也是 null；笔数 0、3001、null 都报错
  total := total + 1;
  begin
    v := '';
    if svc.svc_pocket_rows(c, p, 30) is not null then v := v || '外人看得到 '; end if;
    if svc.svc_pocket_list(c) is distinct from '[]'::jsonb then v := v || '外人清单不是空的 '; end if;
    if svc.svc_pocket_rename_me(c, p, '丙') or svc.svc_pocket_leave(c, p) then v := v || '外人改得动 '; end if;
    if svc.svc_pocket_rows(a, tc1, 30) is not null then v := v || '没有的Pocket没回null '; end if;
    begin perform svc.svc_pocket_rows(a, p, 0); v := v || '0笔没挡 '; exception when raise_exception then null; end;
    begin perform svc.svc_pocket_rows(a, p, 3001); v := v || '3001笔没挡 '; exception when raise_exception then null; end;
    begin perform svc.svc_pocket_rows(a, p, null); v := v || '笔数空的没挡 '; exception when raise_exception then null; end;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK2 外人:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK2:' || sqlerrm));
  end;

  -- PK3. Apple Pay 的卡名、地点朋友收不到（地点在逗号后面的、没有 via 但在「Apple Pay 自动」分类的也一样，改过分类名、备注有换行的也一样）；TNG 的备注整句给；标签；删掉的分类没有图标、没有的分类是 null
  total := total + 1;
  begin
    v := '';
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via, pocket_id)
    values (a, ta2, 'expense', 100, 'old', '2026-12-19', '假店名, 假城市 · 假卡 1234', t0, t0, 'bot', 'applepay', p),
           (a, ta3, 'expense', 200, 'none', '2026-12-20', '假商店 · 二楼', t0 + interval '1 minute', t0, 'bot', 'tng', p),
           (a, ta4, 'expense', 300, 'ap', '2026-12-18', '打字记的 · 假卡 9012', t0 + interval '2 minutes', t0, 'bot', null, p),
           (b, tb2, 'expense', 400, 'food', '2026-12-19', '假店二 · 假卡 5678 · 假城市', t0, t0, 'bot', 'applepay', p);
    j := svc.svc_pocket_rows(b, p, 30);
    j2 := svc.svc_pocket_rows(a, p, 30);
    if strpos(j::text, '假卡') > 0 or strpos(j::text, '假城市') > 0 or strpos(j2::text, '假卡') > 0 or strpos(j2::text, '假城市') > 0 then
      v := v || '漏出卡名或地点 ';
    end if;
    select r.x into j3 from jsonb_array_elements(j->'rows') r(x) where r.x->>'id' = ta2::text;
    if j3->>'note' is distinct from '假店名' or j3->>'mark' is distinct from 'applepay' or j3->>'cat_name' is distinct from '旧分类'
       or j3->'cat_icon' is distinct from 'null'::jsonb then
      v := v || 'ApplePay那笔=' || coalesce(j3::text, 'null') || ' ';
    end if;
    select r.x into j3 from jsonb_array_elements(j->'rows') r(x) where r.x->>'id' = ta3::text;
    if j3->>'note' is distinct from '假商店 · 二楼' or j3->>'mark' is distinct from 'tng' or j3->'cat_name' is distinct from 'null'::jsonb then
      v := v || 'TNG那笔=' || coalesce(j3::text, 'null') || ' ';
    end if;
    select r.x into j3 from jsonb_array_elements(j->'rows') r(x) where r.x->>'id' = ta4::text;
    if j3->>'mark' is distinct from 'bot' or j3->>'note' is distinct from '打字记的' then v := v || 'bot那笔=' || coalesce(j3::text, 'null') || ' '; end if;
    select r.x into j3 from jsonb_array_elements(j2->'rows') r(x) where r.x->>'id' = tb2::text;
    if j3->>'note' is distinct from '假店二' then v := v || '乙的ApplePay那笔=' || coalesce(j3::text, 'null') || ' '; end if;
    -- 多放两笔再看一次，看完标成删除（后面的合计不算它们）
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, source, via, pocket_id)
    values (b, tb4, 'expense', 1, 'none', '2026-12-19', '假店三，假城市' || chr(10) || '假卡 1111', t0, t0, 'bot', 'applepay', p),
           (b, tb5, 'expense', 1, 'auto_applepay', '2026-12-19', '假店四 · 假卡 2222', t0, t0, 'import', null, p);
    j2 := svc.svc_pocket_rows(a, p, 30);
    select count(*) into n from jsonb_array_elements(j2->'rows') r(x) where r.x->>'note' in ('假店三', '假店四');
    if n <> 2 or strpos(j2::text, '假卡') > 0 or strpos(j2::text, '假城市') > 0 then v := v || '换行或改过分类名的=' || coalesce(j2::text, 'null') || ' '; end if;
    update public.transactions t set deleted = true, updated_at = t0 + interval '1 minute' where t.user_id = b and t.id in (tb4, tb5);
    get diagnostics n = row_count;
    if n <> 2 then v := v || '测试自己没收掉那两笔 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK3 备注与标签:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK3:' || sqlerrm));
  end;

  -- PK4. 不算的：收入、删掉的、没放进来的、外人自己乱填这个 pocket_id 的。甲 10600（4 笔）、乙 5400（2 笔）不变、还是两个人
  total := total + 1;
  begin
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, deleted, pocket_id)
    values (a, ta5, 'income', 777, 'salary', '2026-12-20', '收入', t0, t0, false, p),
           (a, ta6, 'expense', 888, 'food', '2026-12-20', '删掉的', t0, t0, true, p),
           (a, ta7, 'expense', 999, 'food', '2026-12-20', '没放进来', t0, t0, false, null),
           (c, tc1, 'expense', 666, 'food', '2026-12-20', '外人乱填', t0, t0, false, p);
    j := svc.svc_pocket_rows(b, p, 30);
    j2 := svc.svc_pocket_rows(a, p, 30);
    if j #>> '{pocket,members,0,spent}' = '10600' and jsonb_array_length(j->'rows') = 4 and j2 #>> '{pocket,members,1,spent}' = '5400'
       and jsonb_array_length(j2->'rows') = 2 and jsonb_array_length(j2 #> '{pocket,members}') = 2 then pass := pass + 1;
    else fails := array_append(fails, format('PK4 不该算的算进去了（甲 %s、乙 %s）', j #>> '{pocket,members,0,spent}', j2 #>> '{pocket,members,1,spent}')); end if;
  exception when others then fails := array_append(fails, ('PK4:' || sqlerrm));
  end;

  -- PK5. 新到旧（日期、再看记的时间）：甲的 4 笔是 ta3、ta1、ta2、ta4（ta4 最晚记，但日期最早，所以排最后）。拿 2 笔 → 前两笔、还有更早的、合计还是全部；拿 3 笔还有；拿 4 笔没有了
  total := total + 1;
  begin
    j := svc.svc_pocket_rows(b, p, 2);
    j2 := svc.svc_pocket_rows(b, p, 4);
    if (select array_agg(r.x->>'id' order by r.ord) from jsonb_array_elements(j->'rows') with ordinality r(x, ord)) = array[ta3::text, ta1::text]
       and (select array_agg(r.x->>'id' order by r.ord) from jsonb_array_elements(j2->'rows') with ordinality r(x, ord)) = array[ta3::text, ta1::text, ta2::text, ta4::text]
       and j->'more' = 'true'::jsonb and svc.svc_pocket_rows(b, p, 3)->'more' = 'true'::jsonb and j2->'more' = 'false'::jsonb
       and j #>> '{pocket,members,0,spent}' = '10600' then pass := pass + 1;
    else fails := array_append(fails, format('PK5 分批不对（2 笔 %s、4 笔 more %s）', coalesce(j::text, 'null'), coalesce(j2->>'more', 'null'))); end if;
  exception when others then fails := array_append(fails, ('PK5:' || sqlerrm));
  end;

  -- PK6. 乙退出 → 他原本那 2 笔冻结；之后他改金额、再加一笔，甲看到的都不变；乙自己看不到了；再退一次是 false；冻结的也没有卡名、地点
  total := total + 1;
  begin
    v := '';
    if not svc.svc_pocket_leave(b, p) then v := v || '退不出 '; end if;
    update public.transactions t set amount_minor = 99999, updated_at = t0 + interval '1 minute' where t.user_id = b and t.id = tb1;
    get diagnostics n = row_count;
    if n <> 1 then v := v || '测试自己没改到金额 '; end if;
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, pocket_id)
    values (b, tb3, 'expense', 7777, 'food', '2026-12-21', '退出后记的', t0, t0, p);
    j := svc.svc_pocket_rows(a, p, 30);
    if j #>> '{pocket,members,1,spent}' is distinct from '5400' or j #>> '{pocket,members,1,left}' is distinct from 'true'
       or jsonb_array_length(j->'rows') is distinct from 2 or j #>> '{rows,0,amount_minor}' is distinct from '5000' then
      v := v || '甲看到的变了=' || coalesce(j::text, 'null') || ' ';
    end if;
    if strpos(j::text, '假卡') > 0 or strpos(j::text, '假城市') > 0 then v := v || '冻结的漏出卡名或地点 '; end if;
    if svc.svc_pocket_list(b) is distinct from '[]'::jsonb or svc.svc_pocket_rows(b, p, 30) is not null then v := v || '退出的人还看得到 '; end if;
    if svc.svc_pocket_leave(b, p) then v := v || '退了两次 '; end if;
    select count(*), count(*) filter (where strpos(f.note, '假卡') > 0 or strpos(f.note, '假城市') > 0) into n, n2 from private.pocket_frozen f where f.pocket_id = p;
    if n <> 2 or n2 <> 0 then v := v || format('冻结 %s 笔、带卡名地点 %s 笔 ', n, n2); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK6 退出:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK6:' || sqlerrm));
  end;

  -- PK7. 乙用同一个码再加入（换了名字）→ 还是 2 号、冻结的清掉、照他现在的账算一次：99999＋400＋7777＝108176，3 笔；明细和清单都没有 user id
  total := total + 1;
  begin
    j2 := svc.svc_pocket_join(b, cd, '乙乙');
    j := svc.svc_pocket_rows(a, p, 30);
    select count(*) into n from private.pocket_frozen f where f.pocket_id = p;
    if j2->>'r' = 'ok' and j #>> '{pocket,members,1,no}' = '2' and j #>> '{pocket,members,1,name}' = '乙乙' and j #>> '{pocket,members,1,left}' = 'false'
       and j #>> '{pocket,members,1,spent}' = '108176' and jsonb_array_length(j->'rows') = 3
       and jsonb_array_length(j #> '{pocket,members}') = 2 and n = 0
       and strpos(j::text, a::text) = 0 and strpos(j::text, b::text) = 0 and strpos(j::text, 'test.invalid') = 0
       and strpos(svc.svc_pocket_list(a)::text, a::text) = 0 and strpos(svc.svc_pocket_list(a)::text, b::text) = 0 then pass := pass + 1;
    else fails := array_append(fails, format('PK7 重新加入不对（%s，冻结剩 %s 笔）', coalesce(j::text, 'null'), n)); end if;
  exception when others then fails := array_append(fails, ('PK7:' || sqlerrm));
  end;

  -- PK8. 甲移出乙（2 号）→ 合计留着、旧码马上不能用、甲那边也没有码了；移自己、移没有的编号、再移一次都是 false
  total := total + 1;
  begin
    v := '';
    if svc.svc_pocket_remove(a, p, 1) or svc.svc_pocket_remove(a, p, 99) then v := v || '移了不该移的 '; end if;
    if not svc.svc_pocket_remove(a, p, 2) then v := v || '移不出 '; end if;
    if svc.svc_pocket_remove(a, p, 2) then v := v || '移了两次 '; end if;
    j := svc.svc_pocket_rows(a, p, 30);
    if j #>> '{pocket,members,1,spent}' is distinct from '108176' or j #>> '{pocket,members,1,left}' is distinct from 'true'
       or j #> '{pocket,invite}' is distinct from 'null'::jsonb then
      v := v || '移出后不对=' || coalesce(j::text, 'null') || ' ';
    end if;
    if svc.svc_pocket_rows(b, p, 30) is not null or svc.svc_pocket_rename_me(b, p, '乙') then v := v || '被移出还看得到或改得动 '; end if;
    if svc.svc_pocket_join(b, cd, '乙')->>'r' is distinct from 'bad' then v := v || '旧码还能用 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK8 移出:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK8:' || sqlerrm));
  end;

  -- PK9. 邀请码：10 个字；换新的旧的就不能用；已经在里面回 already；作废、过期都是 bad、甲也看不到；格式不对报错
  total := total + 1;
  begin
    v := '';
    cd2 := svc.svc_pocket_invite_new(a, p)->>'code';
    cd3 := svc.svc_pocket_invite_new(a, p)->>'code';
    if coalesce(cd2, '') !~ '^[A-HJKMNP-Z2-9]{10}$' or coalesce(cd3, '') !~ '^[A-HJKMNP-Z2-9]{10}$' or cd2 = cd3 then v := v || '码的样子不对 '; end if;
    if svc.svc_pocket_join(b, cd2, '乙')->>'r' is distinct from 'bad' then v := v || '换新后旧码还能用 '; end if;
    if svc.svc_pocket_join(b, cd3, '乙')->>'r' is distinct from 'ok' then v := v || '新码不能用 '; end if;
    if svc.svc_pocket_join(b, cd3, '乙') is distinct from jsonb_build_object('r', 'already', 'id', p) then v := v || '已经在里面没回already '; end if;
    if not svc.svc_pocket_invite_revoke(a, p) or svc.svc_pocket_join(c, cd3, '丙')->>'r' is distinct from 'bad' then v := v || '作废后还能用 '; end if;
    j := svc.svc_pocket_invite_new(a, p);
    cd4 := j->>'code';
    if (j->>'expires_at')::timestamptz is distinct from now() + interval '7 days'
       or (svc.svc_pocket_rows(a, p, 1) #>> '{pocket,invite,expires_at}')::timestamptz is distinct from now() + interval '7 days' then
      v := v || '不是7天 ';
    end if;
    update private.pockets k set invite_expires = now() - interval '1 second' where k.id = p;
    if svc.svc_pocket_join(c, cd4, '丙')->>'r' is distinct from 'bad' then v := v || '过期还能用 '; end if;
    if svc.svc_pocket_rows(a, p, 1) #> '{pocket,invite}' is distinct from 'null'::jsonb then v := v || '过期的码还给甲看 '; end if;
    begin perform svc.svc_pocket_join(c, 'abc', '丙'); v := v || '格式不对没挡 '; exception when raise_exception then null; end;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK9 邀请码:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK9:' || sqlerrm));
  end;

  -- PK10. 丁建 q，7 个人加入（连丁 8 个，颜色编号 0–7 都不同）→ 第 9 个人 full；第 3 个人退出 → 他进得来、拿到空出来的颜色、编号是新的 9；
  --       退出的那个再回来 → full；又有人退出 → 他回得来，编号还是原本的 4，颜色是刚空出来的 2
  total := total + 1;
  begin
    v := '';
    q := svc.svc_pocket_create(d, gen_random_uuid(), '家用', 5000, '丁');
    cd := svc.svc_pocket_invite_new(d, q)->>'code';
    foreach u in array ms[1:7] loop
      if svc.svc_pocket_join(u, cd, '朋友')->>'r' is distinct from 'ok' then v := v || '加不进 '; end if;
    end loop;
    select count(distinct m.slot), max(m.slot), max(m.no) into n, n2, n3 from private.pocket_members m where m.pocket_id = q and m.left_at is null;
    if n <> 8 or n2 <> 7 or n3 <> 8 then v := v || format('颜色 %s 种、最大 %s、编号最大 %s ', n, n2, n3); end if;
    if svc.svc_pocket_join(ms[8], cd, '朋友') is distinct from jsonb_build_object('r', 'full') then v := v || '第9个人没挡 '; end if;
    if not svc.svc_pocket_leave(ms[3], q) or svc.svc_pocket_join(ms[8], cd, '朋友')->>'r' is distinct from 'ok' then v := v || '空出来还进不去 '; end if;
    if not exists (select 1 from private.pocket_members m where m.pocket_id = q and m.user_id = ms[8] and m.slot = 3 and m.no = 9) then v := v || '颜色或编号不对 '; end if;
    if svc.svc_pocket_join(ms[3], cd, '朋友')->>'r' is distinct from 'full' then v := v || '满了还回得来 '; end if;
    if not svc.svc_pocket_leave(ms[2], q) or svc.svc_pocket_join(ms[3], cd, '回来')->>'r' is distinct from 'ok' then v := v || '回不来 '; end if;
    -- 要另起一句：同一句里前面刚写的，后面的查询看不到
    if not exists (select 1 from private.pocket_members m where m.pocket_id = q and m.user_id = ms[3] and m.slot = 2 and m.no = 4 and m.left_at is null) then
      v := v || '回来的颜色或编号不对 ';
    end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK10 满8个:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK10:' || sqlerrm));
  end;

  -- PK11. 戊试 10 次错的 → 都是 bad；第 11 次就算码是对的也是 limited；过了 59 分钟还是不行；61 分钟 → 又可以试，旧的那 10 列清掉
  total := total + 1;
  begin
    v := '';
    for i in 1..10 loop
      if svc.svc_pocket_join(e, 'ABCDEFGHJK', '戊')->>'r' is distinct from 'bad' then v := v || '第' || i || '次不是bad '; end if;
    end loop;
    if svc.svc_pocket_join(e, cd, '戊')->>'r' is distinct from 'limited' then v := v || '第11次没挡 '; end if;
    update private.pocket_tries r set at = now() - interval '59 minutes' where r.user_id = e;
    if svc.svc_pocket_join(e, cd, '戊')->>'r' is distinct from 'limited' then v := v || '59分钟就放行 '; end if;
    update private.pocket_tries r set at = now() - interval '61 minutes' where r.user_id = e;
    if svc.svc_pocket_join(e, 'ABCDEFGHJK', '戊')->>'r' is distinct from 'bad' then v := v || '一小时后还挡 '; end if;
    select count(*) into n from private.pocket_tries r where r.user_id = e;
    if n <> 1 then v := v || format('剩 %s 列 ', n); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK11 限次:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK11:' || sqlerrm));
  end;

  -- PK12. 未登录、一般登录的人（甲自己）：14 个函数都叫不到、4 张私有表都读不到；
  --       乙直接查账目表还是只有自己的（跟甲在同一个 Pocket 也一样），改甲那笔改不到
  total := total + 1;
  begin
    v := '';
    foreach rl in array array['anon', 'authenticated'] loop
      perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', rl)::text, true);
      perform set_config('role', rl, true);
      begin perform private.pocket_shown(p); v := v || rl || '叫得到shown '; exception when insufficient_privilege then null; end;
      begin perform private.pocket_json(p, a); v := v || rl || '叫得到json '; exception when insufficient_privilege then null; end;
      begin perform private.pocket_out(p, a); v := v || rl || '叫得到out '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_list(a); v := v || rl || '叫得到list '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_rows(a, p, 1); v := v || rl || '叫得到rows '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_create(a, gen_random_uuid(), '假', 1, '甲'); v := v || rl || '叫得到create '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_edit(a, p, '假', 1); v := v || rl || '叫得到edit '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_delete(a, p); v := v || rl || '叫得到delete '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_invite_new(a, p); v := v || rl || '叫得到invite_new '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_invite_revoke(a, p); v := v || rl || '叫得到revoke '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_join(a, 'ABCDEFGHJK', '甲'); v := v || rl || '叫得到join '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_leave(a, p); v := v || rl || '叫得到leave '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_remove(a, p, 2); v := v || rl || '叫得到remove '; exception when insufficient_privilege then null; end;
      begin perform svc.svc_pocket_rename_me(a, p, '假'); v := v || rl || '叫得到rename '; exception when insufficient_privilege then null; end;
      begin select count(*) into n from private.pockets; v := v || rl || '读得到pockets '; exception when insufficient_privilege then null; end;
      begin select count(*) into n from private.pocket_members; v := v || rl || '读得到members '; exception when insufficient_privilege then null; end;
      begin select count(*) into n from private.pocket_frozen; v := v || rl || '读得到frozen '; exception when insufficient_privilege then null; end;
      begin select count(*) into n from private.pocket_tries; v := v || rl || '读得到tries '; exception when insufficient_privilege then null; end;
      perform set_config('role', 'postgres', true);
    end loop;
    perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    select count(*) filter (where t.user_id <> b), count(*) filter (where t.user_id = b) into n, n2 from public.transactions t;
    update public.transactions t set amount_minor = 1, updated_at = now() where t.user_id = a and t.id = ta1;
    get diagnostics n3 = row_count;
    perform set_config('role', 'postgres', true);
    -- 乙自己 5 笔：tb1–tb5（PK3 标成删除的两笔也在表里）
    if n <> 0 or n2 <> 5 or n3 <> 0 then v := v || format('乙查账目表：别人的 %s 笔、自己的 %s 笔、改到甲的 %s 笔 ', n, n2, n3); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK12 权限:' || v)); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('PK12:' || sqlerrm));
  end;

  -- PK13. 照 App 的上传法（登录身份、on conflict）：没带 pocket_id 改金额 → pocket_id 还在；带 null → 清掉；再带 id → 放回去
  total := total + 1;
  begin
    v := '';
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    insert into public.transactions (id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, deleted)
    values (ta1, 'expense', 12000, 'food', '2026-12-20', '甲的一笔', t0, t0 + interval '2 minutes', false)
    on conflict (user_id, id) do update set kind = excluded.kind, amount_minor = excluded.amount_minor, category_id = excluded.category_id,
      occurred_on = excluded.occurred_on, note = excluded.note, created_at = excluded.created_at, updated_at = excluded.updated_at, deleted = excluded.deleted;
    select t.amount_minor, t.pocket_id into n, x1 from public.transactions t where t.user_id = a and t.id = ta1;
    if n is distinct from 12000 or x1 is distinct from p then v := v || format('没带的时候（金额 %s、pocket_id %s） ', n, coalesce(x1::text, 'null')); end if;
    insert into public.transactions (id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, deleted, pocket_id)
    values (ta1, 'expense', 12000, 'food', '2026-12-20', '甲的一笔', t0, t0 + interval '3 minutes', false, null)
    on conflict (user_id, id) do update set updated_at = excluded.updated_at, pocket_id = excluded.pocket_id;
    select t.pocket_id into x1 from public.transactions t where t.user_id = a and t.id = ta1;
    if x1 is not null then v := v || '带null没清掉 '; end if;
    insert into public.transactions (id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, deleted, pocket_id)
    values (ta1, 'expense', 12000, 'food', '2026-12-20', '甲的一笔', t0, t0 + interval '4 minutes', false, p)
    on conflict (user_id, id) do update set updated_at = excluded.updated_at, pocket_id = excluded.pocket_id;
    select t.pocket_id into x1 from public.transactions t where t.user_id = a and t.id = ta1;
    if x1 is distinct from p then v := v || '放不回去 '; end if;
    perform set_config('role', 'postgres', true);
    if svc.svc_pocket_rows(b, p, 30) #>> '{pocket,members,0,spent}' is distinct from '12600' then v := v || '合计没跟着变 '; end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK13 上传:' || v)); end if;
  exception when others then
    perform set_config('role', 'postgres', true);
    fails := array_append(fails, ('PK13:' || sqlerrm));
  end;

  -- PK14. 名字、额度不合格一律 check_violation、什么都没建；Pocket 名字可以有 @；一个人最多 20 个，第 21 个回 null；
  --       建过的编号再送一次（满了也一样）→ 回同一个、照这次的内容改、没有多一个、朋友的名字没被动到；别人的编号 → 建不了、别人的没被动到
  total := total + 1;
  begin
    v := '';
    begin perform svc.svc_pocket_create(c, gen_random_uuid(), '', 100, '丙'); v := v || '空名字没挡 '; exception when check_violation then null; end;
    begin perform svc.svc_pocket_create(c, gen_random_uuid(), ' 前面空格', 100, '丙'); v := v || '前面空格没挡 '; exception when check_violation then null; end;
    begin perform svc.svc_pocket_create(c, gen_random_uuid(), repeat('长', 21), 100, '丙'); v := v || '21字没挡 '; exception when check_violation then null; end;
    begin perform svc.svc_pocket_create(c, gen_random_uuid(), '换' || chr(10) || '行', 100, '丙'); v := v || '换行没挡 '; exception when check_violation then null; end;
    begin perform svc.svc_pocket_create(c, gen_random_uuid(), '好名字', 0, '丙'); v := v || '额度0没挡 '; exception when check_violation then null; end;
    begin perform svc.svc_pocket_create(c, gen_random_uuid(), '好名字', 10000000000, '丙'); v := v || '额度太大没挡 '; exception when check_violation then null; end;
    begin perform svc.svc_pocket_create(c, gen_random_uuid(), '好名字', 100, '甲@乙'); v := v || '自己名字像邮箱没挡 '; exception when check_violation then null; end;
    begin perform svc.svc_pocket_create(c, gen_random_uuid(), '好名字', 100, repeat('长', 13)); v := v || '自己名字13字没挡 '; exception when check_violation then null; end;
    select count(*) into n from private.pockets k where k.owner = c;
    if n <> 0 then v := v || format('还是建了 %s 个 ', n); end if;
    x1 := gen_random_uuid();
    if svc.svc_pocket_create(c, x1, '甲@乙', 9999999999, repeat('长', 12)) is distinct from x1 then v := v || '合格的建不了 '; end if;
    for i in 2..20 loop
      if svc.svc_pocket_create(c, gen_random_uuid(), repeat('长', 20), 1, '丙') is null then v := v || '第' || i || '个建不了 '; end if;
    end loop;
    if svc.svc_pocket_create(c, gen_random_uuid(), '第21个', 1, '丙') is not null then v := v || '第21个没挡 '; end if;
    if svc.svc_pocket_join(ms[8], svc.svc_pocket_invite_new(c, x1)->>'code', '友')->>'r' is distinct from 'ok' then v := v || '朋友加不进 '; end if;
    if svc.svc_pocket_create(c, x1, '改过的', 300, '新丙') is distinct from x1 then v := v || '重按没回同一个 '; end if;
    begin perform svc.svc_pocket_create(b, x1, '抢', 1, '乙'); v := v || '别人的编号也收 '; exception when unique_violation then null; end;
    select count(*) into n from private.pockets k where k.owner = c;
    select count(*) into n2 from private.pockets k where k.id = x1 and k.owner = c and k.name = '改过的' and k.limit_minor = 300;
    select count(*) into n3 from private.pocket_members m where m.pocket_id = x1 and m.name = '新丙';
    if n <> 20 or n2 <> 1 or n3 <> 1 then v := v || format('重按之后（共 %s 个、照这次的改 %s 个、名字 %s 个） ', n, n2, n3); end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK14 建立:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK14:' || sqlerrm));
  end;

  -- PK15. 乙（成员、不是建的人）改、删、邀请、作废、移出都不成功；甲（建的人）不能退出；甲改名改额度、乙改自己的名字，对方都看得到
  total := total + 1;
  begin
    v := '';
    if svc.svc_pocket_edit(b, p, '乙改的', 1) = 'true'::jsonb or svc.svc_pocket_delete(b, p) or svc.svc_pocket_invite_revoke(b, p) or svc.svc_pocket_remove(b, p, 1) then
      v := v || '不是建的人改得动 ';
    end if;
    if svc.svc_pocket_invite_new(b, p) is not null then v := v || '不是建的人拿得到码 '; end if;
    if svc.svc_pocket_leave(a, p) then v := v || '建的人退得出 '; end if;
    if svc.svc_pocket_rows(b, p, 1) #>> '{pocket,name}' is distinct from '出去玩' then v := v || '名字被改了 '; end if;
    if svc.svc_pocket_edit(a, p, '新名字', 200000) is distinct from 'true'::jsonb or not svc.svc_pocket_rename_me(b, p, '新乙') then v := v || '该改的改不动 '; end if;
    if svc.svc_pocket_rows(b, p, 1) #>> '{pocket,name}' is distinct from '新名字' or svc.svc_pocket_rows(b, p, 1) #>> '{pocket,limit_minor}' is distinct from '200000'
       or svc.svc_pocket_rows(a, p, 1) #>> '{pocket,members,1,name}' is distinct from '新乙' then
      v := v || '改了看不到 ';
    end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK15 谁能改:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK15:' || sqlerrm));
  end;

  -- PK16. 删：丁删 q → 成员名单没了、朋友自己的账还在、清单没有它；账还挂着的旧编号不能拿来再建（不然朋友加入时旧账会跟着露出来）；
  --       乙（退出过、有冻结的账）删号 → 他的冻结和名字都没了、p 还在；
  --       甲（建的人）删号 → p 对大家都没了、丙自己的账还在
  total := total + 1;
  begin
    v := '';
    insert into public.transactions (user_id, id, kind, amount_minor, category_id, occurred_on, note, created_at, updated_at, pocket_id)
    values (ms[1], tm1, 'expense', 321, 'food', '2026-12-20', '朋友的一笔', t0, t0, q);
    if not svc.svc_pocket_delete(d, q) or svc.svc_pocket_delete(d, q) then v := v || '删Pocket的回传不对 '; end if;
    select count(*) into n from private.pocket_members m where m.pocket_id = q;
    select count(*) into n2 from public.transactions t where t.user_id = ms[1] and t.id = tm1 and t.amount_minor = 321 and not t.deleted;
    if n <> 0 or n2 <> 1 or svc.svc_pocket_list(ms[1]) is distinct from '[]'::jsonb then v := v || format('删Pocket后（成员剩 %s、朋友的账 %s 笔） ', n, n2); end if;

    begin perform svc.svc_pocket_create(e, q, '再用', 1, '戊'); v := v || '用过的编号还能建 '; exception when raise_exception then null; end;

    if not svc.svc_pocket_leave(b, p) then v := v || '乙退不出 '; end if;
    select count(*) into n from private.pocket_frozen f where f.pocket_id = p;
    delete from auth.users where id = b;
    select count(*) into n2 from private.pocket_frozen f where f.pocket_id = p;
    if n <> 3 or n2 <> 0 or jsonb_array_length(svc.svc_pocket_rows(a, p, 30) #> '{pocket,members}') is distinct from 1 then
      v := v || format('乙删号（冻结 %s → %s 笔） ', n, n2);
    end if;

    if svc.svc_pocket_join(c, svc.svc_pocket_invite_new(a, p)->>'code', '丙')->>'r' is distinct from 'ok' then v := v || '丙加不进 '; end if;
    delete from auth.users where id = a;
    select count(*) into n from private.pocket_members m where m.pocket_id = p;
    select count(*) into n2 from private.pockets k where k.id = p;
    select count(*) into n3 from public.transactions t where t.user_id = c and t.id = tc1 and t.amount_minor = 666 and not t.deleted;
    if n <> 0 or n2 <> 0 or n3 <> 1 or svc.svc_pocket_rows(c, p, 30) is not null or jsonb_array_length(svc.svc_pocket_list(c)) is distinct from 20 then
      v := v || format('甲删号（成员剩 %s、Pocket 剩 %s、丙的账 %s 笔） ', n, n2, n3);
    end if;
    if v = '' then pass := pass + 1; else fails := array_append(fails, ('PK16 删除:' || v)); end if;
  exception when others then fails := array_append(fails, ('PK16:' || sqlerrm));
  end;

  raise exception 'VERIFY pocket: % / % PASS。失败: %', pass, total,
    case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end;
end
$$;
