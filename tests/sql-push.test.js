// 第二批 Task 2（App 推送）服务器 SQL 的形状测试：
//   supabase/sql/09-push.sql（订阅、偏好、测试次数三张表与 8 个 svc 函数，含新的 svc_card_remind_targets2）、
//   verify-push.sql（服务器上的检查）。
// 本机没有 Postgres：SQL 要等上线那一步、问过用户才在服务器实跑；这里先锁住关键写法（每条都做过变异检查）。
// 做法照 tests/sql-card-remind.test.js：比对前先去掉 `--` 行尾注释与 `/* */` 注释，再把连续空白压成一个空格、
// 去掉左括号后与右括号前的空白（换行排版不影响比对）；去注释后每一行的单引号必须是偶数
// （字串里有 `--` 会被当成注释切掉半句 → 直接红，不让后面的比对静默出错）。
// 定位一律用完整锚点、先确认只出现一次；切片先断言起点 ≥ 0、终点 > 起点。
// 执行时只读进 git 的档（09、verify-push、07）；假资料一律假号段（…-0000000009xx、50000009xx、@test.invalid、QFAKE 网址）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 读档放进函数（档案还不存在时每条测试各自红，看得出缺什么）
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const count = (s, needle) => s.split(needle).length - 1;
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');
const stripChecked = (p) => {
  const s = strip(read(p));
  s.split('\n').forEach((line, i) => {
    assert.equal(count(line, "'") % 2, 0,
      `${p} 去注释后第 ${i + 1} 行单引号是奇数（字串里有 -- 或跨行字串？）：${line.trim().slice(0, 80)}`);
  });
  return s;
};
const squash = (s) => s.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
const norm = (p) => squash(stripChecked(p));
const s09 = () => norm('supabase/sql/09-push.sql');
const sv = () => norm('supabase/sql/verify-push.sql');
const s07 = () => norm('supabase/sql/07-card-remind.sql');

const at1 = (s, needle) => {
  assert.equal(count(s, needle), 1, `「${needle}」应该刚好出现 1 次`);
  return s.indexOf(needle);
};
// 从锚点那一句的开头（前一个分号之后）切到这一句的分号（不含）；切出来的句子必须以 head 开头。
const statementAt = (s, needle, head = needle) => {
  const at = at1(s, needle);
  const a = s.lastIndexOf(';', at) + 1;
  const b = s.indexOf(';', at);
  assert.ok(b > at, `切不出「${needle}」那一句`);
  const st = s.slice(a, b).trim();
  assert.ok(st.startsWith(head), `「${needle}」那一句应该以「${head}」开头：${st.slice(0, 80)}`);
  return st;
};
// 依序出现（每个锚点都只出现一次）
const inOrder = (s, needles) => {
  const at = needles.map((n) => at1(s, n));
  for (let i = 1; i < at.length; i += 1) {
    assert.ok(at[i - 1] < at[i], `「${needles[i - 1]}」应该在「${needles[i]}」前面`);
  }
};
// 依序出现（可以重复出现：每个都从上一个的后面开始找）
const seq = (st, needles, label) => {
  let at = 0;
  for (const n of needles) {
    const i = st.indexOf(n, at);
    assert.ok(i >= at, `${label}：找不到（或顺序不对）「${n}」`);
    at = i + n.length;
  }
};
// 函数：表头（到 as $$ 为止）与函数体（$$ … $$，去掉前后空白）
const fnParts = (s, needle) => {
  const at = at1(s, needle);
  const open = s.indexOf('$$', at);
  const close = s.indexOf('$$;', open + 2);
  assert.ok(open > at && close > open, `切不出「${needle}」的函数体`);
  return { head: s.slice(at, open), body: s.slice(open + 2, close).trim() };
};

// ---------- 09-push.sql 的定案（计划 Task 2 Interfaces） ----------
const RE_ENDPOINT = '^https://';
const RE_P256DH = '^[A-Za-z0-9_-]{87}$';   // 65 bytes 的 base64url（不带 =）
const RE_AUTH = '^[A-Za-z0-9_-]{22}$';     // 16 bytes 的 base64url（不带 =）
const RE_UUID = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

const T_SUBS = squash(`create table if not exists private.push_subs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '${RE_ENDPOINT}' and length(endpoint) <= 1024),
  p256dh text not null check (p256dh ~ '${RE_P256DH}'),
  auth text not null check (auth ~ '${RE_AUTH}'),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  fail_count int not null default 0
)`);
const T_PREFS = squash(`create table if not exists private.notify_prefs (
  user_id uuid not null references auth.users (id) on delete cascade,
  topic text not null check (topic in ('card_remind')),
  channel text not null check (channel in ('telegram', 'app', 'both')),
  updated_at timestamptz not null default now(),
  primary key (user_id, topic)
)`);
const T_LOG = squash(`create table if not exists private.push_test_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now()
)`);
const TABLES = ['private.push_subs', 'private.notify_prefs', 'private.push_test_log'];
const IDX_SUBS = 'create index if not exists push_subs_user_idx on private.push_subs (user_id, created_at);';
const IDX_LOG = 'create index if not exists push_test_log_user_idx on private.push_test_log (user_id, at);';

// 8 个函数（照计划 Interfaces 的顺序）：签名逐字（Task 3、4 照这些名字、参数名叫）
const SIG = {
  status: 'svc.svc_push_status(p_user uuid, p_topic text, p_endpoint text) returns jsonb',
  subscribe: 'svc.svc_push_subscribe(p_user uuid, p_endpoint text, p_p256dh text, p_auth text, p_topic text) returns text',
  unsubscribe: 'svc.svc_push_unsubscribe(p_endpoint text) returns boolean',
  subGet: 'svc.svc_push_sub_get(p_user uuid, p_endpoint text) returns jsonb',
  results: 'svc.svc_push_results(p_results jsonb) returns void',
  prefSet: 'svc.svc_notify_pref_set(p_user uuid, p_topic text, p_channel text) returns void',
  testTake: 'svc.svc_push_test_take(p_user uuid) returns boolean',
  targets2: 'svc.svc_card_remind_targets2() returns setof jsonb',
};
const ARGS = {
  status: 'svc.svc_push_status(uuid, text, text)',
  subscribe: 'svc.svc_push_subscribe(uuid, text, text, text, text)',
  unsubscribe: 'svc.svc_push_unsubscribe(text)',
  subGet: 'svc.svc_push_sub_get(uuid, text)',
  results: 'svc.svc_push_results(jsonb)',
  prefSet: 'svc.svc_notify_pref_set(uuid, text, text)',
  testTake: 'svc.svc_push_test_take(uuid)',
  targets2: 'svc.svc_card_remind_targets2()',
};
const ORDER = ['status', 'subscribe', 'unsubscribe', 'subGet', 'results', 'prefSet', 'testTake', 'targets2'];
const FN_REVOKES = ORDER.map((k) => `revoke all on function ${ARGS[k]} from public, anon, authenticated;`);
const FN_GRANTS = ORDER.map((k) => `grant execute on function ${ARGS[k]} to service_role;`);
const fn = (k) => fnParts(s09(), `create or replace function ${SIG[k]} `);
const HEAD_RO = (k, lang) => `create or replace function ${SIG[k]} language ${lang} stable security definer set search_path = '' as `;
const HEAD_RW = (k) => `create or replace function ${SIG[k]} language plpgsql security definer set search_path = '' set lock_timeout = '3s' as `;

const BAD = "raise exception '参数不合格';";
const LOCK = "perform pg_advisory_xact_lock(hashtext('push:' || p_user::text));";

const STATUS_BODY = squash(`begin
  if p_user is null or coalesce(p_topic, '') not in ('card_remind') then ${BAD} end if;
  return jsonb_build_object(
    'channel', (select np.channel from private.notify_prefs np where np.user_id = p_user and np.topic = p_topic),
    'tg', exists (select 1 from private.telegram_links l where l.user_id = p_user),
    'device', case when p_endpoint is null then 'none'
                   when exists (select 1 from private.push_subs s where s.endpoint = p_endpoint and s.user_id = p_user) then 'mine'
                   when exists (select 1 from private.push_subs s where s.endpoint = p_endpoint) then 'other'
                   else 'none' end,
    'subs', (select count(*)::int from private.push_subs s where s.user_id = p_user));
end;`);

const SUB_CHECK = squash(`if p_user is null
     or coalesce(p_endpoint, '') !~ '${RE_ENDPOINT}' or length(p_endpoint) > 1024
     or coalesce(p_p256dh, '') !~ '${RE_P256DH}'
     or coalesce(p_auth, '') !~ '${RE_AUTH}'
     or coalesce(p_topic, '') not in ('card_remind') then
    ${BAD}
  end if;`);
const SUB_OWNER = 'select s.user_id into v_owner from private.push_subs s where s.endpoint = p_endpoint for update;';
const SUB_SAME = 'if v_owner = p_user then update private.push_subs s set p256dh = p_p256dh, auth = p_auth where s.endpoint = p_endpoint;';
const SUB_OTHER = 'else if v_owner is not null then delete from private.push_subs s where s.endpoint = p_endpoint; end if;';
const SUB_INSERT = 'insert into private.push_subs (user_id, endpoint, p256dh, auth) values (p_user, p_endpoint, p_p256dh, p_auth); end if;';
const SUB_TRIM = squash(`delete from private.push_subs d
   where d.id in (select s.id from private.push_subs s
                   where s.user_id = p_user and s.endpoint <> p_endpoint
                   order by s.created_at desc, s.id desc
                  offset 9);`);
const SUB_PREF_READ = 'select np.channel into v_channel from private.notify_prefs np where np.user_id = p_user and np.topic = p_topic for update;';
const SUB_PREF_IF = "if v_channel is null or v_channel = 'telegram' then";
const SUB_PREF_PICK = "v_channel := case when exists (select 1 from private.telegram_links l where l.user_id = p_user) then 'both' else 'app' end;";
const UPSERT = (val) => `insert into private.notify_prefs (user_id, topic, channel, updated_at) values (p_user, p_topic, ${val}, now()) `
  + 'on conflict (user_id, topic) do update set channel = excluded.channel, updated_at = excluded.updated_at;';
const SUB_PIECES = [SUB_CHECK, LOCK, SUB_OWNER, SUB_SAME, SUB_OTHER, SUB_INSERT, SUB_TRIM, SUB_PREF_READ, SUB_PREF_IF,
  SUB_PREF_PICK, UPSERT('v_channel')];
const SUB_BODY = `declare v_owner uuid; v_channel text; begin ${SUB_PIECES.join(' ')} end if; return v_channel; end;`;

const UNSUB_BODY = squash(`declare v_n int; begin
  if p_endpoint is null then ${BAD} end if;
  delete from private.push_subs s where s.endpoint = p_endpoint;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;`);

const SUB_KEYS = ['id', 'endpoint', 'p256dh', 'auth'];
const SUB_OBJ = `jsonb_build_object(${SUB_KEYS.map((k) => `'${k}', s.${k}`).join(', ')})`;
const SUBGET_BODY = `select ${SUB_OBJ} from private.push_subs s where s.endpoint = p_endpoint and s.user_id = p_user;`;

const RES_P_CHECK = `if p_results is null or jsonb_typeof(p_results) <> 'array' then ${BAD} end if;`;
const RES_ITEM_CHECK = squash(`if exists (select 1 from jsonb_array_elements(p_results) as t(x)
    where jsonb_typeof(t.x) <> 'object'
       or coalesce(t.x->>'id', '') !~* '${RE_UUID}'
       or coalesce(t.x->>'r', '') not in ('ok', 'gone', 'fail')) then
  ${BAD}
end if;`);
const IDS = (r) => `(select (t.x->>'id')::uuid from jsonb_array_elements(p_results) as t(x) where t.x->>'r' = '${r}')`;
const RES_OK = `update private.push_subs s set last_ok_at = now(), fail_count = 0 where s.id in ${IDS('ok')};`;
const RES_FAIL = `update private.push_subs s set fail_count = s.fail_count + 1 where s.id in ${IDS('fail')};`;
const RES_GONE = `delete from private.push_subs s where s.id in ${IDS('gone')};`;
const RES_BODY = `begin ${RES_P_CHECK} ${RES_ITEM_CHECK} ${RES_OK} ${RES_FAIL} ${RES_GONE} end;`;

const PREF_CHECK = squash(`if p_user is null or coalesce(p_topic, '') not in ('card_remind')
     or coalesce(p_channel, '') not in ('telegram', 'app', 'both') then
    ${BAD}
  end if;`);
const PREF_BODY = `begin ${PREF_CHECK} ${UPSERT('p_channel')} end;`;

const TAKE_CLEAN = "delete from private.push_test_log l where l.user_id = p_user and l.at < now() - interval '1 day';";
const TAKE_FULL = "if (select count(*) from private.push_test_log l where l.user_id = p_user and l.at > now() - interval '1 hour') >= 5 then "
  + 'return false; end if;';
const TAKE_INSERT = 'insert into private.push_test_log (user_id) values (p_user); return true;';
const TAKE_BODY = `begin if p_user is null then ${BAD} end if; ${LOCK} ${TAKE_CLEAN} ${TAKE_FULL} ${TAKE_INSERT} end;`;

// targets2：卡片只给旧 targets 那 8 栏、照 id 排（逐字同 07）；订阅 4 栏、照 created_at, id 排
const CARD_KEYS = ['id', 'name', 'type', 'due_kind', 'due_month', 'due_day', 'paid_through', 'start_on'];
const CARD_AGG = `jsonb_agg(jsonb_build_object(${CARD_KEYS.map((k) => `'${k}', c.${k}`).join(', ')}) order by c.id)`;
const SUBS_AGG = `jsonb_agg(${SUB_OBJ} order by s.created_at, s.id)`;
const CARD_OK = "not c.deleted and c.due_kind <> 'none'";
const T2_CARDS = `coalesce((select ${CARD_AGG} from public.cards c where c.user_id = u.user_id and ${CARD_OK}), '[]'::jsonb)`;
const T2_SUBS = `coalesce((select ${SUBS_AGG} from private.push_subs s where s.user_id = u.user_id), '[]'::jsonb)`;
const T2_PEOPLE = 'from (select tl.user_id from private.telegram_links tl union select ps.user_id from private.push_subs ps) u';
const T2_JOINS = 'left join private.telegram_links l on l.user_id = u.user_id '
  + "left join private.notify_prefs np on np.user_id = u.user_id and np.topic = 'card_remind'";
const T2_EXISTS = `where exists (select 1 from public.cards c where c.user_id = u.user_id and ${CARD_OK})`;
const T2_SELECT = `select jsonb_build_object('user_id', u.user_id, 'telegram_id', l.telegram_id, 'channel', np.channel, `
  + `'cards', ${T2_CARDS}, 'subs', ${T2_SUBS})`;
const TARGETS2_BODY = `${T2_SELECT} ${T2_PEOPLE} ${T2_JOINS} ${T2_EXISTS} order by u.user_id;`;

// ---------- 09-push.sql ----------
test('09：整段 begin; … commit;（各一次）；开头 3 秒拿不到锁就放弃；结尾 notify pgrst 再 commit', () => {
  const s = s09();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s';"), `开头不对：${s.slice(0, 60)}`);
  assert.ok(s.endsWith("notify pgrst, 'reload schema'; commit;"), `结尾不对：${s.slice(-60)}`);
  assert.equal(count(s, 'begin;'), 1);
  assert.equal(count(s, 'commit;'), 1);
  assert.equal(count(s, 'notify pgrst'), 1);
});

test('09：三张表整句逐字照计划 Interfaces（订阅网址唯一、https、≤ 1024 字；金钥格式；偏好主键 (user_id, topic)；删号 cascade）；只建这三张表', () => {
  const s = s09();
  assert.equal(statementAt(s, 'create table if not exists private.push_subs ('), T_SUBS);
  assert.equal(statementAt(s, 'create table if not exists private.notify_prefs ('), T_PREFS);
  assert.equal(statementAt(s, 'create table if not exists private.push_test_log ('), T_LOG);
  assert.deepEqual([...s.toLowerCase().matchAll(/\bcreate table (?:if not exists )?([\w.]+)/g)].map((m) => m[1]), TABLES);
});

// 护栏：表里那两个金钥正则（从 09 原文取出来）刚好收「65 bytes／16 bytes 的 base64url、不带 =」，跟 _shared/push.ts 的 pushKeysOk 同一个规矩
test('09：表的金钥格式检查对得上推送金钥长度——p256dh 65 bytes＝87 字、auth 16 bytes＝22 字 base64url；不收 =、+、/、多一字少一字', () => {
  const s = s09();
  const p = s.match(/check \(p256dh ~ '([^']+)'\)/);
  const a = s.match(/check \(auth ~ '([^']+)'\)/);
  assert.ok(p && a, '09 里找不到 p256dh／auth 的检查');
  const reP = new RegExp(p[1]);
  const reA = new RegExp(a[1]);
  const p256dh = Buffer.from([4, ...Array.from({ length: 64 }, (_, i) => (i * 37 + 251) % 256)]).toString('base64url');
  const auth = Buffer.from(Array.from({ length: 16 }, (_, i) => (i * 53 + 255) % 256)).toString('base64url');
  assert.equal(p256dh.length, 87);
  assert.equal(auth.length, 22);
  assert.ok(reP.test(p256dh) && reA.test(auth), '真的金钥长度要收');
  assert.ok(/[-_]/.test(p256dh + auth), '对照：例子里有 base64url 专用的 - 或 _');
  for (const bad of [p256dh.slice(1), `${p256dh}A`, `${p256dh.slice(1)}=`, `${p256dh.slice(1)}+`, `${p256dh.slice(1)}/`]) {
    assert.ok(!reP.test(bad), `p256dh 不该收：${bad.length} 字`);
  }
  for (const bad of [auth.slice(1), `${auth}A`, `${auth.slice(1)}=`, `${auth.slice(1)}+`, `${auth.slice(1)}/`]) {
    assert.ok(!reA.test(bad), `auth 不该收：${bad.length} 字`);
  }
});

test('09：两个索引 (user_id, created_at)、(user_id, at)；三张表开 RLS、不建 policy、表权限全收回（不给任何人 grant 表）', () => {
  const s = s09();
  inOrder(s, [
    'create table if not exists private.push_subs (', IDX_SUBS,
    'create table if not exists private.notify_prefs (',
    'create table if not exists private.push_test_log (', IDX_LOG,
    ...TABLES.map((t) => `alter table ${t} enable row level security;`),
    ...TABLES.map((t) => `revoke all on ${t} from public, anon, authenticated;`),
  ]);
  assert.equal(count(s, 'create index '), 2);
  assert.doesNotMatch(s, /\bcreate policy\b|disable row level security|\bgrant [^;]* on (table )?private\./i);
});

test('09：只建 8 个函数（照计划顺序），表头逐字——definer、search_path 空；只读 3 个 stable、会写 5 个 3 秒锁', () => {
  const s = s09().toLowerCase();
  assert.deepEqual([...s.matchAll(/create (?:or replace )?function ([\w.]+)\(/g)].map((m) => m[1]),
    ORDER.map((k) => ARGS[k].slice(0, ARGS[k].indexOf('('))));
  assert.equal(fn('status').head, HEAD_RO('status', 'plpgsql'));
  assert.equal(fn('subGet').head, HEAD_RO('subGet', 'sql'));
  assert.equal(fn('targets2').head, HEAD_RO('targets2', 'sql'));
  for (const k of ['subscribe', 'unsubscribe', 'results', 'prefSet', 'testTake']) assert.equal(fn(k).head, HEAD_RW(k), k);
});

test('status：函数体逐字——参数检查；回 channel、tg、device、subs 四栏；device：null → none、自己的 → mine、别人的 → other、其他 → none', () => {
  const { body } = fn('status');
  assert.equal(body, STATUS_BODY);
  inOrder(body, ["'channel', (", "'tg', exists (", "'device', case when p_endpoint is null then 'none' when exists",
    "then 'mine' when exists", "then 'other' else 'none' end", "'subs', ("]);
  assert.doesNotMatch(body, /\b(insert|update|delete)\b/i, 'status 只读');
});

test('subscribe：函数体逐字——参数检查（格式同表）→ 自己的锁 → 锁住这个网址那列 → 三种情况 → 删超过 10 个 → 偏好 → 回 channel', () => {
  const { body } = fn('subscribe');
  inOrder(body, SUB_PIECES);
  assert.equal(body, SUB_BODY);
  assert.equal(count(body, BAD), 1);
  assert.ok(body.indexOf(BAD) < body.indexOf(LOCK), '先检查完才拿锁');
});

test('subscribe：同一个人 → 只换金钥（id、user_id 不动）；属于别人 → 先删旧列、再插新列（新 id；不原地改 user_id）', () => {
  const { body } = fn('subscribe');
  const updates = body.match(/\bupdate private\.[^;]*;/g) ?? [];
  assert.deepEqual(updates, ['update private.push_subs s set p256dh = p_p256dh, auth = p_auth where s.endpoint = p_endpoint;']);
  assert.equal(count(body, ' do update set '), 1, '另外只有偏好表 upsert 的 do update');
  assert.doesNotMatch(body, /set (?:[^;]*, )?(?:user_id|id) =/, '不原地改 user_id、id');
  // else 分支：删别人的那列在插新列之前（同一个网址唯一，不先删会撞）
  const els = body.slice(at1(body, 'else if v_owner is not null then'), at1(body, SUB_INSERT));
  assert.ok(els.includes('delete from private.push_subs s where s.endpoint = p_endpoint;'));
  assert.equal(count(body, 'insert into private.push_subs '), 1);
});

test('subscribe：超过 10 个删最旧（照 created_at、id）——排除这一台后照新到旧留 9 个（这一台一定留着）；只删这个人的', () => {
  const { body } = fn('subscribe');
  const trim = statementAt(body, 'delete from private.push_subs d', 'delete from private.push_subs d');
  assert.equal(`${trim};`, SUB_TRIM);
  for (const must of ['s.user_id = p_user', 's.endpoint <> p_endpoint', 'order by s.created_at desc, s.id desc', 'offset 9)']) {
    assert.ok(trim.includes(must), `删最旧那句少了「${must}」`);
  }
  assert.ok(body.indexOf(SUB_INSERT) < body.indexOf(SUB_TRIM), '插完才删');
});

test('subscribe：偏好只在「没有那列」或「原本 telegram」时改（连了 Telegram → both、没连 → app）；原本 app、both 不动、照样回', () => {
  const { body } = fn('subscribe');
  inOrder(body, [SUB_PREF_READ, SUB_PREF_IF, SUB_PREF_PICK, UPSERT('v_channel')]);
  // 改偏好的 upsert 只在那个 if 里（if 的 end if; 后面直接 return）
  const after = body.slice(body.indexOf(SUB_PREF_IF));
  assert.ok(after.endsWith(`${SUB_PREF_IF} ${SUB_PREF_PICK} ${UPSERT('v_channel')} end if; return v_channel; end;`));
  assert.doesNotMatch(body, /v_channel = '(app|both)'|v_channel <> /, '不另外比 app、both');
  assert.equal(count(body, 'insert into private.notify_prefs '), 1);
});

test('unsubscribe、sub_get：照网址删、不管是谁的，回有没有删到；取订阅只给这个人自己的那 4 栏（不是这个人的回 null＝没有列）', () => {
  assert.equal(fn('unsubscribe').body, UNSUB_BODY);
  assert.doesNotMatch(fn('unsubscribe').body, /user_id/, '删订阅不看是谁的');
  assert.equal(fn('subGet').body, SUBGET_BODY);
});

test('results：先把整个阵列检查完（不是阵列、某项不是物件、id 不是 uuid、r 不是三种）才写；ok → last_ok_at、fail_count 归零；gone → 删；fail → +1', () => {
  const { body } = fn('results');
  inOrder(body, [RES_P_CHECK, RES_ITEM_CHECK, RES_OK, RES_FAIL, RES_GONE]);
  assert.equal(body, RES_BODY);
  assert.equal(count(body, BAD), 2);
  const lastCheck = body.indexOf(RES_ITEM_CHECK) + RES_ITEM_CHECK.length;
  const writes = [...body.matchAll(/\b(update|delete|insert)\b/g)].map((m) => m.index);
  assert.equal(writes.length, 3);
  for (const w of writes) assert.ok(w > lastCheck, '每个写入都在检查之后');
});

test('pref_set：值不对 → 参数不合格；upsert（照 (user_id, topic)）；不检查有没有连 Telegram', () => {
  const { body } = fn('prefSet');
  assert.equal(body, PREF_BODY);
  assert.doesNotMatch(body, /telegram_links/);
});

test('test_take：参数检查 → 同一把锁 → 只删这个人 1 天前的列 → 最近 1 小时已有 5 列回 false → 不然记一列回 true', () => {
  const { body } = fn('testTake');
  inOrder(body, [BAD, LOCK, TAKE_CLEAN, TAKE_FULL, TAKE_INSERT]);
  assert.equal(body, TAKE_BODY);
});

test('targets2：函数体逐字（只读、stable）', () => {
  const { body } = fn('targets2');
  assert.equal(body, TARGETS2_BODY);
  assert.doesNotMatch(body, /\b(insert|update|delete|truncate|merge)\b/i, 'targets2 只读');
});

test('targets2：卡片 8 栏与排序跟旧 targets（07）逐字一样；卡片条件（没删、有到期日）同 07、用两次（cards 子查询、exists）', () => {
  const old = s07();
  const a = at1(old, "jsonb_agg(jsonb_build_object('id', c.id,");
  const b = old.indexOf(' order by c.id)', a);
  assert.ok(a >= 0 && b > a, '切不出 07 的卡片聚合');
  const oldAgg = old.slice(a, b + ' order by c.id)'.length);
  assert.equal(oldAgg, CARD_AGG, '07 的卡片聚合（对照）');
  at1(old, `where ${CARD_OK}`);
  const { body } = fn('targets2');
  assert.equal(count(body, oldAgg), 1);
  assert.equal(count(body, CARD_OK), 2);
  assert.doesNotMatch(body, /first4|last4|\bnote\b|amount_minor|record_expense|category_id/);
});

test('targets2：cards、subs 各用自己的相关子查询聚合（外层不 join 卡片或订阅、不 group by，2×2 才不会乘成 4＋4）；「至少一张卡」用 where exists 明写；人＝Telegram union 订阅（不是 union all）、left join', () => {
  const { body } = fn('targets2');
  inOrder(body, [T2_SELECT, T2_PEOPLE, T2_JOINS, T2_EXISTS, 'order by u.user_id;']);
  // 外层（去掉 select 那段）只有人名单、两个 left join、exists、排序
  const outer = body.slice(body.indexOf(T2_PEOPLE));
  assert.equal(outer, `${T2_PEOPLE} ${T2_JOINS} ${T2_EXISTS} order by u.user_id;`);
  assert.doesNotMatch(body, /\bjoin (public\.cards|private\.push_subs)\b/, '外层不 join 卡片、订阅');
  assert.doesNotMatch(body, /\bgroup by\b|union all|\binner join\b/);
  assert.equal(count(body, 'jsonb_agg('), 2);
  assert.equal(count(body, '(select jsonb_agg('), 2, '两个聚合各自在子查询里');
  assert.ok(T2_CARDS.includes('where c.user_id = u.user_id and') && T2_SUBS.includes('where s.user_id = u.user_id)'), '相关子查询（对照）');
  assert.equal(count(body, 'left join '), 2);
});

test('targets2：subs 刚好 4 栏（id、endpoint、p256dh、auth）、照 created_at, id 排；cards、subs 没有时是 []（coalesce）', () => {
  const { body } = fn('targets2');
  assert.equal(count(body, SUBS_AGG), 1);
  assert.equal(count(body, "), '[]'::jsonb)"), 2);
  assert.ok(body.includes(`'cards', coalesce((select ${CARD_AGG}`));
  assert.ok(body.includes(`'subs', coalesce((select ${SUBS_AGG}`));
  // 外层刚好 5 栏（从 09 的函数体取 select 那段）
  const cut = body.indexOf(' from (select tl.user_id');
  assert.ok(cut > 0, '切不出 select 那段');
  const sel = body.slice(0, cut);
  const keys = [...sel.matchAll(/'(\w+)', (?:u|l|np)\.|'(cards|subs)', coalesce/g)].map((m) => m[1] ?? m[2]);
  assert.deepEqual(keys, ['user_id', 'telegram_id', 'channel', 'cards', 'subs']);
});

test('09：权限——8 个函数各 revoke public／anon／authenticated、grant service_role；整份只有这 8 句 grant', () => {
  const s = s09();
  inOrder(s, [...FN_REVOKES, ...FN_GRANTS]);
  assert.deepEqual(s.match(/\bgrant [^;]*;/g), FN_GRANTS);
  // 位置一律用 at1 取（刚好出现一次）：找不到时 indexOf 是 -1，「< firstRevoke」会空过（审核 S5）
  const firstRevoke = at1(s, FN_REVOKES[0]);
  for (const k of ORDER) assert.ok(at1(s, `create or replace function ${SIG[k]}`) < firstRevoke, `${k} 要在权限之前建好`);
});

test('09：只新增——不 drop、不改旧表旧函数、不碰 lww_guard 与 Realtime；写入只碰这三张新表；不提旧的 svc_card_remind_targets(；没有动态 SQL', () => {
  const s = s09().toLowerCase();
  assert.doesNotMatch(s, /\bdrop\b|\btruncate\b|\bmerge\b|lww_guard|publication|supabase_realtime/);
  assert.deepEqual(s.match(/\balter [^;]*;/g), TABLES.map((t) => `alter table ${t} enable row level security;`));
  assert.doesNotMatch(s, /\bcreate (?:or replace )?(?:trigger|view|type|schema|sequence|policy|extension)\b/);
  assert.equal(count(s, 'svc_card_remind_targets('), 0, '旧 targets 不提、不改');
  assert.equal(count(s, 'svc_card_remind_targets2('), 3, '建、revoke、grant 各一次');
  const ins = [...s.matchAll(/\binsert into ([\w.]+)/g)].map((m) => m[1]);
  assert.deepEqual(ins, ['private.push_subs', 'private.notify_prefs', 'private.notify_prefs', 'private.push_test_log']);
  const del = [...s.matchAll(/\bdelete from ([\w.]+)/g)].map((m) => m[1]);
  assert.deepEqual(del, ['private.push_subs', 'private.push_subs', 'private.push_subs', 'private.push_subs', 'private.push_test_log']);
  const upd = [...s.matchAll(/\bupdate ([\w.]+)/g)].map((m) => m[1]);
  assert.deepEqual(upd, ['private.push_subs', 'set', 'private.push_subs', 'private.push_subs', 'set'], '只改订阅表；偏好表只有 upsert 的 do update set');
  assert.doesNotMatch(s, /\bformat\(/, '没有动态 SQL');
  for (const k of ORDER) assert.doesNotMatch(fn(k).body.toLowerCase(), /\bexecute\b/, `${k} 没有动态 SQL`);
});

test('09：锁是自己的 push: 那把（subscribe、test_take 各拿一次）；不用 bot_lock_user、不碰 bot／tg／auto 的旧函数', () => {
  const s = s09();
  assert.equal(count(s, LOCK), 2);
  assert.doesNotMatch(s, /bot_lock_user|hashtextextended|svc_auto_tg_blocked|svc\.svc_bot_|svc\.svc_tg_|svc\.svc_auto_|'card_remind:'/);
});

// ---------- verify-push.sql ----------
const KEYS = Array.from({ length: 16 }, (_, i) => `PS${i}`);
// verify 的一项：从这一项的「total := total + 1;」切到它自己的 exception（('k:' || sqlerrm)）
const item = (s, k) => {
  const end = at1(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`);
  const start = s.lastIndexOf('total := total + 1;', end);
  assert.ok(start >= 0 && end > start, `切不出 ${k}`);
  return s.slice(start, end);
};
const AS_A = "perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true); "
  + "perform set_config('role', 'authenticated', true);";
const AS_ANON = "perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); "
  + "perform set_config('role', 'anon', true);";
const BACK = "perform set_config('role', 'postgres', true);";
const DENIED = 'exception when insufficient_privilege then null; end;';
const BAD_ARG = "exception when raise_exception then if strpos(sqlerrm, '参数') = 0 then";
const CHECK_NO = 'exception when check_violation then null; end;';
const EP = (x) => `'https://web.push.apple.com/QFAKE9${x}'`;
const EP_HEAD = 'https://web.push.apple.com/QFAKE9';

test('verify：故意用错误结束（全部撤回）、开头 do $$ declare、结尾印「VERIFY push: 通过 / 总数 PASS」；不建不改任何东西', () => {
  const s = sv();
  assert.ok(s.startsWith('do $$ declare '), `开头不对：${s.slice(0, 40)}`);
  assert.ok(s.endsWith("raise exception 'VERIFY push: % / % PASS。失败: %', pass, total, "
    + "case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end; end $$;"), `结尾不对：${s.slice(-120)}`);
  assert.equal(count(s, 'raise exception'), 1);
  const code = s.replace(/'[^']*'/g, "''");  // 字串内容不算
  assert.doesNotMatch(code, /\b(commit|rollback|create|alter|drop|grant|revoke|truncate|execute)\b/i);
});

test('verify：PS0–PS15 各有自己的 exception、依序出现（PS14 权限在删号之前、PS15 删号放最后）', () => {
  const s = sv();
  inOrder(s, KEYS.map((k) => `fails := array_append(fails, ('${k}:' || sqlerrm))`));
  assert.equal(count(s, 'total := total + 1;'), KEYS.length);
});

test('verify：「预期会报错」只接特定错误码——参数不合格 raise_exception、表的检查 check_violation、同一网址 unique_violation、没权限 insufficient_privilege；when others 只在各项外层记失败', () => {
  const s = sv();
  assert.equal(count(s, 'when others then null'), 0);
  const names = [...s.matchAll(/\bexception when (\w+)/g)].map((m) => m[1]);
  const tally = Object.fromEntries([...new Set(names)].map((n) => [n, names.filter((x) => x === n).length]));
  assert.deepEqual(tally, { others: KEYS.length, check_violation: 8, unique_violation: 1, raise_exception: 27, insufficient_privilege: 22 });
  const outer = s.match(/when others then (?:perform set_config\('role', 'postgres', true\); )?fails := array_append\(fails, \('PS\d+:' \|\| sqlerrm\)\);/g) ?? [];
  assert.equal(outer.length, KEYS.length, 'when others 一律是「这一项记失败」');
  // 「应该成功」的判断要防 null：jsonb_array_length 一律用 is distinct from
  assert.doesNotMatch(s, /jsonb_array_length\([^)]*\) <>/);
});

test('verify：假号段——用户、卡片、订阅 …-0000000009xx（instance_id 全 0 除外）、Telegram 50000009xx、邮箱 *9p@test.invalid、订阅网址一律 QFAKE9；只删假用户 A；verify 自己不直接改、删私有表', () => {
  const s = sv();
  at1(s, "a uuid := '00000000-0000-4000-8000-0000000009c1';");
  const uuids = s.match(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/g) ?? [];
  assert.ok(uuids.length >= 25, `uuid 太少：${uuids.length}`);
  for (const u of uuids) {
    assert.match(u, /^'(00000000-0000-4000-8000-0000000009[0-9a-f]{2}|00000000-0000-0000-0000-000000000000)'$/, u);
  }
  assert.deepEqual(s.match(/\b\d{10}\b/g), ['5000000911', '5000000915', '5000000917', '5000000919', '5000000921']);
  const emails = s.match(/'[^']*@[^']*'/g) ?? [];
  assert.deepEqual(emails, ['a', 'b', 'd', 'e', 'u1', 'u2', 'w1', 'w2', 'w3', 'w4', 'w5'].map((x) => `'${x}9p@test.invalid'`));
  const urls = (s.match(/'[^']*:\/\/[^']*'/g) ?? []).map((x) => x.slice(1, -1));
  assert.ok(urls.length >= 30, `网址太少：${urls.length}`);
  for (const u of urls) assert.ok(u.startsWith(EP_HEAD) || u === 'http://web.push.apple.com/QFAKE9d1', u);
  // 长度边界：开头 33 字＋991＝1024（对照，存得进）、＋992＝1025（挡）
  assert.equal(EP_HEAD.length, 33);
  assert.equal(count(s, `'${EP_HEAD}' || repeat('x', 991)`), 1);
  assert.equal(count(s, `'${EP_HEAD}' || repeat('x', 992)`), 2);
  assert.equal((s.match(/insert into auth\.users [^;]*;/g) ?? []).length, 1);
  assert.deepEqual(s.match(/delete from auth\.users[^;]*;/g), ['delete from auth.users where id = a;']);
  assert.doesNotMatch(s, /\bupdate private\.|\bdelete from private\./, '改、删订阅一律经过 svc 函数');
  at1(s, "insert into private.telegram_links (telegram_id, user_id, kind) values (tga, a, 'email'), (tgu1, u1, 'email'), "
    + "(tg1, w1, 'email'), (tg3, w3, 'email'), (tg5, w5, 'email');");
});

test('verify PS0：三张表（RLS、没 policy、没开放、唯一键、主键、两个索引、删号 cascade）与 8 个函数（definer、search_path、会写的 3 秒锁且不是 stable、只读的 stable、anon／authenticated 不能叫、service_role 能）', () => {
  const i0 = item(sv(), 'PS0');
  seq(i0, [
    "x.oid in ('private.push_subs'::regclass, 'private.notify_prefs'::regclass, 'private.push_test_log'::regclass) and x.relrowsecurity) <> 3",
    'from pg_policy pol',
    "unnest(array['private.push_subs', 'private.notify_prefs', 'private.push_test_log']) t(tb)",
    "has_table_privilege(r.rl, t.tb, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')",
    "k.contype = 'u'", "= array['endpoint']",
    "k.contype = 'p'", "= array['id']", "k.contype = 'p'", "= array['user_id', 'topic']",
    "to_regclass('private.push_subs_user_idx')", "= array['user_id', 'created_at']",
    "to_regclass('private.push_test_log_user_idx')", "= array['user_id', 'at']",
    "k.contype = 'f' and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c'",
    `p.prosecdef and 'search_path=""' = any(coalesce(p.proconfig, '{}'))) <> 8`,
    "p.provolatile = 'v' and 'lock_timeout=3s' = any(coalesce(p.proconfig, '{}'))) <> 5",
    "p.provolatile = 's') <> 3",
    "unnest(array['anon', 'authenticated']) r(rl) where has_function_privilege(r.rl, f.sig, 'execute')",
    "not has_function_privilege('service_role', f.sig, 'execute')",
  ], 'PS0');
  // 8 个函数的签名（to_regprocedure 的写法）都列在 sigs
  const sigs = ORDER.map((k) => `'${ARGS[k].replace(/, /g, ',')}'`);
  seq(sv(), [`sigs text[] := array[${sigs.join(', ')}];`], 'sigs');
  seq(i0, [`array[${sigs.filter((_, i) => [1, 2, 4, 5, 6].includes(i)).join(', ')}]`], '会写的 5 个');
  seq(i0, [`array[${sigs.filter((_, i) => [0, 3, 7].includes(i)).join(', ')}]`], '只读的 3 个');
});

test('verify PS1：表的检查真的挡——不是 https、1025 字、p256dh 86 字／带 =、auth 23 字／带 +、channel sms、topic pocket（check_violation）、同一个网址两列（unique_violation）；对照 1024 字存得进；D 一列都没进去', () => {
  const i1 = item(sv(), 'PS1');
  assert.equal(count(i1, CHECK_NO), 8);
  for (const must of ["(d, 'http://web.push.apple.com/QFAKE9d1', pk1, au1)", `(d, '${EP_HEAD}' || repeat('x', 992), pk1, au1)`,
    "repeat('A', 86), au1)", "repeat('A', 86) || '=', au1)", "pk1, repeat('a', 23))", "pk1, repeat('a', 21) || '+')",
    "(d, 'card_remind', 'sms')", "(d, 'pocket', 'app')"]) {
    assert.ok(i1.includes(must), `PS1 少了 ${must}`);
  }
  seq(i1, [`(d, ${EP('w2')}, pk1, au1); v := v || '同一个订阅网址存了两列 '; exception when unique_violation then null; end;`,
    `(u2, '${EP_HEAD}' || repeat('x', 991), pk1, au1);`,
    'select count(*) into n from private.push_subs s where s.user_id = u2 and length(s.endpoint) = 1024;',
    "if v = '' and n = 1 and n2 = 0 then"], 'PS1');
});

test('verify PS2、PS3：第一次存（连了 Telegram → both）、同一个人再存只换金钥（id 不变、一列）；同一个网址换人 → 旧 id 不在、新 id 不同、归 B、B 回 app、A 剩一列且偏好不变', () => {
  const s = sv();
  seq(item(s, 'PS2'), [
    `ch := svc.svc_push_subscribe(a, ${EP('a1')}, pk1, au1, 'card_remind');`,
    "if ch is distinct from 'both' or x1 is null or ch2 is distinct from 'both' then",
    `ch := svc.svc_push_subscribe(a, ${EP('a1')}, pk2, au2, 'card_remind');`,
    's.user_id = a and s.p256dh = pk2 and s.auth = au2;',
    "if ch is distinct from 'both' or x2 is null or x2 is distinct from x1 or n <> 1 then",
    `ch := svc.svc_push_subscribe(a, ${EP('a2')}, pk1, au1, 'card_remind');`,
    "if ch is distinct from 'both' or n2 <> 2 then"], 'PS2');
  seq(item(s, 'PS3'), [
    `select s.id into x1 from private.push_subs s where s.endpoint = ${EP('a1')};`,
    `ch := svc.svc_push_subscribe(b, ${EP('a1')}, pk1, au1, 'card_remind');`,
    `select s.id, s.user_id into x2, uo from private.push_subs s where s.endpoint = ${EP('a1')};`,
    'select count(*) into n from private.push_subs s where s.id = x1;',
    'if x1 is null or n <> 0 or x2 is null or x2 is not distinct from x1 or uo is distinct from b then',
    "if ch is distinct from 'app' or ch2 is distinct from 'app' or ch3 is distinct from 'both' or n2 <> 1 then"], 'PS3');
});

test('verify PS4：第 11 个删最旧——直接建 10 列（e10 最旧）→ 存 e11 → 还是 10 列、e10 不在、e9 与 e11 在；满 10 列时再存已有的 e1 → 还是 10 列、e9 还在；只删 E 自己的（别人的订阅列数前后不变、W5 那列一天前的还在）', () => {
  const i4 = item(sv(), 'PS4');
  // 别人的（测试用户里不是 E 的）订阅：存第 11 个之前、之后、再存已有的之后各数一次（审核 S1）
  const OTHERS = 'from private.push_subs s where s.user_id = any (array[a, b, d, u1, u2, w1, w2, w3, w4, w5]);';
  seq(i4, [
    'insert into private.push_subs (user_id, endpoint, p256dh, auth, created_at, fail_count)',
    `select e, '${EP_HEAD}e' || gs.i, pk1, au1, now() - gs.i * interval '1 minute', 2 from generate_series(1, 10) as gs(i);`,
    // 别人一列比 E 的都旧（一天前）：删最旧要是没限定这个人，它一定排在第 9 个之后、会被删
    `insert into private.push_subs (user_id, endpoint, p256dh, auth, created_at) values (w5, ${EP('w5old')}, pk1, au1, now() - interval '1 day');`,
    `select count(*) into o0 ${OTHERS}`,
    `ch := svc.svc_push_subscribe(e, ${EP('e11')}, pk1, au1, 'card_remind');`,
    `select count(*) into o1 ${OTHERS}`,
    `s.endpoint = ${EP('e10')};`, `s.endpoint in (${EP('e9')}, ${EP('e11')});`,
    `ch2 := svc.svc_push_subscribe(e, ${EP('e1')}, pk2, au2, 'card_remind');`,
    `select count(*) into o2 ${OTHERS}`,
    `select count(*) into n6 from private.push_subs s where s.endpoint = ${EP('w5old')};`,
    "if n <> 10 or n2 <> 0 or n3 <> 2 or n4 <> 10 or n5 <> 1 or ch is distinct from 'app' or ch2 is distinct from 'app' then",
    'if o0 < 1 or o1 is distinct from o0 or o2 is distinct from o0 or n6 <> 1 then',
    "v := v || format('删到别人的订阅(",
    'ok := v = \'\';',
  ], 'PS4');
  assert.equal(count(i4, OTHERS), 3, '别人的订阅要数 3 次（前、存第 11 个后、再存已有的后）');
});

test('verify PS5：偏好——U1（连了）：telegram → both、app 不动；U2（没连）：没选过 → app、both 不动、telegram → app', () => {
  seq(item(sv(), 'PS5'), [
    "perform svc.svc_notify_pref_set(u1, 'card_remind', 'telegram');",
    `ch2 := svc.svc_push_subscribe(u1, ${EP('u11')}, pk1, au1, 'card_remind');`,
    "perform svc.svc_notify_pref_set(u1, 'card_remind', 'app');",
    `ch3 := svc.svc_push_subscribe(u1, ${EP('u12')}, pk1, au1, 'card_remind');`,
    "if ch is distinct from 'telegram' or ch2 is distinct from 'both' or ch3 is distinct from 'app' or ch4 is distinct from 'app' then",
    `ch := svc.svc_push_subscribe(u2, ${EP('u21')}, pk1, au1, 'card_remind');`,
    "perform svc.svc_notify_pref_set(u2, 'card_remind', 'both');",
    `ch2 := svc.svc_push_subscribe(u2, ${EP('u22')}, pk1, au1, 'card_remind');`,
    "perform svc.svc_notify_pref_set(u2, 'card_remind', 'telegram');",
    `ch3 := svc.svc_push_subscribe(u2, ${EP('u23')}, pk1, au1, 'card_remind');`,
    "if ch is distinct from 'app' or ch2 is distinct from 'both' or ch3 is distinct from 'app' or ch4 is distinct from 'app' then",
  ], 'PS5');
});

test('verify PS6–PS8：状态三种 device（mine、other、none×2）与没选过的整份；照网址删别人的（true、再删 false、A 不受影响）；取订阅（自己的 4 栏、别人的与没有的 null）', () => {
  const s = sv();
  seq(item(s, 'PS6'), [
    `j := svc.svc_push_status(a, 'card_remind', ${EP('a2')});`,
    `j2 := svc.svc_push_status(a, 'card_remind', ${EP('a1')});`,
    `j3 := svc.svc_push_status(a, 'card_remind', ${EP('none')});`,
    "j4 := svc.svc_push_status(a, 'card_remind', null);", "j5 := svc.svc_push_status(d, 'card_remind', null);",
    "if j is distinct from jsonb_build_object('channel', 'both', 'tg', true, 'device', 'mine', 'subs', 1) then",
    "if j2->>'device' is distinct from 'other' or j3->>'device' is distinct from 'none' or j4->>'device' is distinct from 'none' then",
    "if j5 is distinct from jsonb_build_object('channel', null::text, 'tg', false, 'device', 'none', 'subs', 0) then"], 'PS6');
  seq(item(s, 'PS7'), [
    'select count(*) into n from private.push_subs s where s.user_id = b;',
    `bo := svc.svc_push_unsubscribe(${EP('a1')});`, `bo2 := svc.svc_push_unsubscribe(${EP('a1')});`,
    'if n <> 1 or bo is distinct from true or n2 <> 0 or bo2 is distinct from false or n3 <> 1 then'], 'PS7');
  seq(item(s, 'PS8'), [
    `j := svc.svc_push_sub_get(a, ${EP('a2')});`, `j2 := svc.svc_push_sub_get(b, ${EP('a2')});`,
    `j3 := svc.svc_push_sub_get(a, ${EP('none')});`,
    `if x1 is null or j is distinct from jsonb_build_object('id', x1, 'endpoint', ${EP('a2')}, 'p256dh', pk1, 'auth', au1) then`,
    'if j2 is not null or j3 is not null then'], 'PS8');
});

test('verify PS9：推送结果——ok → last_ok_at 有值、fail_count 0；gone → 删；fail → 3；没有的 id 什么都不做；没传的不变；空阵列不报错；E 剩 9 列', () => {
  seq(item(sv(), 'PS9'), [
    "perform svc.svc_push_results(jsonb_build_array(jsonb_build_object('id', x1, 'r', 'ok'), jsonb_build_object('id', x2, 'r', 'gone'), "
      + "jsonb_build_object('id', x3, 'r', 'fail'), jsonb_build_object('id', '00000000-0000-4000-8000-0000000009ff', 'r', 'gone')));",
    "perform svc.svc_push_results('[]'::jsonb);",
    's.id = x1 and s.last_ok_at is not null and s.fail_count = 0;', 's.id = x2;',
    's.id = x3 and s.last_ok_at is null and s.fail_count = 3;', 's.id = x4 and s.last_ok_at is null and s.fail_count = 2;',
    'if x1 is null or x2 is null or x3 is null or x4 is null or n <> 1 or n2 <> 0 or n3 <> 1 or n4 <> 1 or n5 <> 9 then'], 'PS9');
});

test('verify PS10：参数不合格 27 种都要 raise「参数不合格」（订阅 10、偏好 5、状态 2、删 1、限次 1、结果 8）；混了一项不对的阵列整个不做；D 什么都没存、x4 没被改', () => {
  const i10 = item(sv(), 'PS10');
  assert.equal(count(i10, BAD_ARG), 27);
  const calls = (name) => count(i10, `perform svc.${name}(`);
  assert.deepEqual([calls('svc_push_subscribe'), calls('svc_notify_pref_set'), calls('svc_push_status'), calls('svc_push_unsubscribe'),
    calls('svc_push_test_take'), calls('svc_push_results')], [10, 5, 2, 1, 1, 8]);
  for (const must of [
    `svc_push_subscribe(null, ${EP('d1')}, pk1, au1, 'card_remind')`, "svc_push_subscribe(d, null, pk1, au1, 'card_remind')",
    "svc_push_subscribe(d, 'http://web.push.apple.com/QFAKE9d1', pk1, au1, 'card_remind')",
    `svc_push_subscribe(d, '${EP_HEAD}' || repeat('x', 992), pk1, au1, 'card_remind')`,
    `svc_push_subscribe(d, ${EP('d1')}, repeat('A', 86), au1, 'card_remind')`, `svc_push_subscribe(d, ${EP('d1')}, null, au1, 'card_remind')`,
    `svc_push_subscribe(d, ${EP('d1')}, pk1, repeat('a', 21) || '=', 'card_remind')`,
    `svc_push_subscribe(d, ${EP('d1')}, pk1, repeat('a', 23), 'card_remind')`,
    `svc_push_subscribe(d, ${EP('d1')}, pk1, au1, 'pocket')`, `svc_push_subscribe(d, ${EP('d1')}, pk1, au1, null)`,
    "svc_notify_pref_set(null, 'card_remind', 'app')", "svc_notify_pref_set(d, 'pocket', 'app')", "svc_notify_pref_set(d, null, 'app')",
    "svc_notify_pref_set(d, 'card_remind', 'sms')", "svc_notify_pref_set(d, 'card_remind', null)",
    "svc_push_status(null, 'card_remind', null)", "svc_push_status(d, 'pocket', null)",
    'svc_push_unsubscribe(null)', 'svc_push_test_take(null)',
    'svc_push_results(null)', "svc_push_results('{}'::jsonb)", `svc_push_results('"x"'::jsonb)`, "svc_push_results('[1]'::jsonb)",
    "svc_push_results(jsonb_build_array(jsonb_build_object('id', x4, 'r', 'fail'), jsonb_build_object('id', x4, 'r', 'maybe')))",
    "svc_push_results(jsonb_build_array(jsonb_build_object('id', 'abc', 'r', 'ok')))",
    "svc_push_results(jsonb_build_array(jsonb_build_object('r', 'ok')))",
    "svc_push_results(jsonb_build_array(jsonb_build_object('id', x4)))"]) {
    assert.ok(i10.includes(must), `PS10 少了 ${must}`);
  }
  seq(i10, [`select s.id into x4 from private.push_subs s where s.endpoint = ${EP('e5')};`, BAD_ARG,
    'select count(*) into n from private.push_subs s where s.id = x4 and s.fail_count = 2;',
    "if v = '' and n = 1 and n2 = 0 then"], 'PS10');
  for (const t of ['private.push_subs s where s.user_id = d', 'private.notify_prefs np where np.user_id = d',
    'private.push_test_log l where l.user_id = d']) assert.ok(i10.includes(t), `PS10 没查 D 的 ${t}`);
});

test('verify PS11：限次——先放 2 天前、2 小时前各一列 → 连叫 6 次 TTTTTF；2 天前那列删掉、共 6 列；B 不受影响', () => {
  seq(item(sv(), 'PS11'), [
    "insert into private.push_test_log (user_id, at) values (a, now() - interval '2 days'), (a, now() - interval '2 hours');",
    'for i in 1..6 loop', "v2 := v2 || case when svc.svc_push_test_take(a) then 'T' else 'F' end;", 'end loop;',
    "l.user_id = a and l.at < now() - interval '1 day';", 'bo := svc.svc_push_test_take(b);',
    "if v2 is distinct from 'TTTTTF' or n <> 0 or n2 <> 6 or bo is distinct from true then"], 'PS11');
});

test('verify PS12：targets2——W1／W2／W3 各一列、W4／W5 不出现；只有 Telegram、只有订阅各自的形状；2 张卡＋2 个订阅 → cards 刚好 2、subs 刚好 2（不乘开）、各自的排序与栏位', () => {
  const s = sv();
  const i12 = item(s, 'PS12');
  seq(i12, [
    "count(*) filter (where t.x->>'user_id' in (w4::text, w5::text)) into n, n2, n3, n4 from svc.svc_card_remind_targets2() as t(x);",
    'if n <> 1 or n2 <> 1 or n3 <> 1 or n4 <> 0 then',
    "jsonb_typeof(j->'telegram_id') is distinct from 'number'", "j->'channel' is distinct from 'null'::jsonb",
    "j->'subs' is distinct from '[]'::jsonb", 'is distinct from array[kw1::text]',
    "j2->'telegram_id' is distinct from 'null'::jsonb", "j2->>'channel' is distinct from 'app'",
    `j2->'subs' is distinct from jsonb_build_array(jsonb_build_object('id', sw2, 'endpoint', ${EP('w2')}, 'p256dh', pk1, 'auth', au1))`,
    'is distinct from array[kw2::text]',
    "if jsonb_array_length(j3->'cards') is distinct from 2 or jsonb_array_length(j3->'subs') is distinct from 2 then",
    "is distinct from array[kw3a::text, kw3b::text]",
    `if j3->'subs' is distinct from jsonb_build_array(jsonb_build_object('id', sw3b, 'endpoint', ${EP('w3b')}, 'p256dh', pk2, 'auth', au2), `
      + `jsonb_build_object('id', sw3a, 'endpoint', ${EP('w3a')}, 'p256dh', pk1, 'auth', au1)) then`,
    "is distinct from array['cards', 'channel', 'subs', 'telegram_id', 'user_id']",
    "is distinct from array['due_day', 'due_kind', 'due_month', 'id', 'last4', 'name', 'paid_through', 'start_on', 'type']",
    "q->>'id' = kw3a::text and q->>'name' = '假卡三甲'",
  ], 'PS12');
  // 资料：W3 两张该提醒的卡（故意先建编号大的）＋一张没到期日、一张删掉的；两个订阅（编号小的建得晚）；偏好 W2 app、W3 both
  seq(s, ["(w3, kw3b, 'other', '保险', '假保险三乙', 'yearly', 3, 31,", "(w3, kw3a, 'credit', '信用卡', '假卡三甲', 'monthly', null, 20,",
    "(w3, kw3n, 'debit',", "'none', null, null,", "(w3, kw3d, 'credit',", 't0, true)'], '卡片资料');
  seq(s, ['insert into private.push_subs (id, user_id, endpoint, p256dh, auth, created_at) values',
    `(sw2, w2, ${EP('w2')}, pk1, au1, now() - interval '3 minutes')`,
    `(sw3a, w3, ${EP('w3a')}, pk1, au1, now() - interval '2 minutes')`,
    `(sw3b, w3, ${EP('w3b')}, pk2, au2, now() - interval '5 minutes')`,
    "insert into private.notify_prefs (user_id, topic, channel) values (w2, 'card_remind', 'app'), (w3, 'card_remind', 'both');"], '订阅资料');
  at1(s, "sw3a uuid := '00000000-0000-4000-8000-0000000009e2';");
  at1(s, "sw3b uuid := '00000000-0000-4000-8000-0000000009e3';");
});

test('verify PS13：旧的 targets 结果不变——只给连了 Telegram 的（W1、W3），外层还是 3 栏，W3 的 cards 跟 targets2 一模一样（16 多的 last4 先拿掉）', () => {
  const i13 = item(sv(), 'PS13');
  seq(i13, ['from svc.svc_card_remind_targets() as t(x);',
    "select t.x into j from svc.svc_card_remind_targets() as t(x) where t.x->>'user_id' = w3::text;",
    "select t.x into j2 from svc.svc_card_remind_targets2() as t(x) where t.x->>'user_id' = w3::text;",
    'if n <> 1 or n2 <> 1 or n3 <> 0 then',
    "is distinct from array['cards', 'telegram_id', 'user_id']",
    "j->'cards' is distinct from (select jsonb_agg(q.val - 'last4' order by q.ord) from jsonb_array_elements(j2->'cards') with ordinality q(val, ord)) or jsonb_array_length(j->'cards') is distinct from 2"], 'PS13');
  assert.ok(i13.includes("count(*) filter (where t.x->>'user_id' in (w2::text, w4::text, w5::text))"));
  // 旧的 targets 只在这一项叫
  assert.equal(count(sv(), 'svc_card_remind_targets('), 2);
});

test('verify PS14：未登录、一般登录的人叫 8 个函数、读 3 张表一律 insufficient_privilege（22 处），都没被执行到', () => {
  const i14 = item(sv(), 'PS14');
  const calls = ["perform svc.svc_push_status(a, 'card_remind', null);",
    `perform svc.svc_push_subscribe(a, ${EP('x1')}, pk1, au1, 'card_remind');`,
    `perform svc.svc_push_unsubscribe(${EP('a2')});`, `perform svc.svc_push_sub_get(a, ${EP('a2')});`,
    "perform svc.svc_push_results('[]'::jsonb);", "perform svc.svc_notify_pref_set(a, 'card_remind', 'app');",
    'perform svc.svc_push_test_take(a);', 'perform svc.svc_card_remind_targets2();',
    'select count(*) into n from private.push_subs;', 'select count(*) into n from private.notify_prefs;',
    'select count(*) into n from private.push_test_log;'];
  const block = (who) => calls.flatMap((c) => [c, `v := v || '${who}`, DENIED]);
  seq(i14, [AS_ANON, ...block('未登录'), AS_A, ...block('登录的人'), BACK,
    `select count(*) into n from private.push_subs s where s.user_id = a and s.endpoint = ${EP('a2')};`,
    "if v = '' and n = 1 and ch = 'both' then"], 'PS14');
  assert.equal(count(i14, DENIED), 22);
});

test('verify PS15：删掉假用户 A → A 的订阅、偏好、测试次数跟着删，E 的不受影响', () => {
  seq(item(sv(), 'PS15'), [
    'select count(*) into n from private.push_subs s where s.user_id = a;',
    'select count(*) into n2 from private.notify_prefs np where np.user_id = a;',
    'select count(*) into n3 from private.push_test_log l where l.user_id = a;',
    'delete from auth.users where id = a;',
    'select (select count(*) from private.push_subs s where s.user_id = a) + (select count(*) from private.notify_prefs np where np.user_id = a) '
      + '+ (select count(*) from private.push_test_log l where l.user_id = a) into n4;',
    'if n >= 1 and n2 >= 1 and n3 >= 1 and n4 = 0 and n6 = n5 then'], 'PS15');
});
