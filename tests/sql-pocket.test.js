// 第三批 Pocket Task 2：服务器 SQL 的形状测试：
//   supabase/sql/11-pocket.sql（账目多一栏 pocket_id、4 张私有表、3 个内部函数、11 个 svc 函数）、
//   verify-pocket.sql（服务器上的检查）。
// 本机没有 Postgres：SQL 要等上线那一步、问过用户才在服务器实跑；这里先锁住关键写法（每条都做过变异检查）。
// 做法照 tests/sql-push.test.js：比对前去掉注释、压空白；去注释后每一行的单引号必须是偶数；锚点先确认只出现一次。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
const s11 = () => norm('supabase/sql/11-pocket.sql');
const sv = () => norm('supabase/sql/verify-pocket.sql');

const at1 = (s, needle) => {
  assert.equal(count(s, needle), 1, `「${needle}」应该刚好出现 1 次`);
  return s.indexOf(needle);
};
const inOrder = (s, needles) => {
  const at = needles.map((n) => at1(s, n));
  for (let i = 1; i < at.length; i += 1) assert.ok(at[i - 1] < at[i], `「${needles[i - 1]}」应该在「${needles[i]}」前面`);
};
const statementAt = (s, needle) => {
  const at = at1(s, needle);
  const b = s.indexOf(';', at);
  assert.ok(b > at, `切不出「${needle}」那一句`);
  return s.slice(at, b);
};
const has = (body, needles, label) => { for (const n of needles) assert.ok(body.includes(squash(n)), `${label} 少了「${squash(n)}」`); };

// ---------- 定案（计划 Task 2） ----------
const NAME_OK = (max) => `name = btrim(name) and char_length(name) between 1 and ${max} and name !~ '[[:cntrl:]]'`;
const TABLES = {
  'private.pockets': squash(`create table if not exists private.pockets (
    id uuid primary key,
    owner uuid not null references auth.users (id) on delete cascade,
    name text not null check (${NAME_OK(20)}),
    limit_minor bigint not null check (limit_minor between 1 and 9999999999),
    next_no int not null default 2,
    invite_code text unique,
    invite_expires timestamptz,
    created_at timestamptz not null default now()
  )`),
  'private.pocket_members': squash(`create table if not exists private.pocket_members (
    pocket_id uuid not null references private.pockets (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    no int not null,
    slot int not null check (slot between 0 and 7),
    name text not null check (${NAME_OK(12)} and strpos(name, '@') = 0),
    joined_at timestamptz not null default now(),
    left_at timestamptz,
    primary key (pocket_id, user_id),
    unique (pocket_id, no)
  )`),
  'private.pocket_frozen': squash(`create table if not exists private.pocket_frozen (
    pocket_id uuid not null,
    user_id uuid not null,
    tx_id uuid not null,
    amount_minor bigint not null,
    note text not null,
    occurred_on date not null,
    created_at timestamptz not null,
    cat_name text,
    cat_icon text,
    mark text,
    primary key (pocket_id, user_id, tx_id),
    foreign key (pocket_id, user_id) references private.pocket_members (pocket_id, user_id) on delete cascade
  )`),
  'private.pocket_tries': squash(`create table if not exists private.pocket_tries (
    user_id uuid not null references auth.users (id) on delete cascade,
    at timestamptz not null default now()
  )`),
};
const T = Object.keys(TABLES);
const INDEXES = [
  'create index if not exists transactions_pocket_idx on public.transactions (pocket_id, user_id) where pocket_id is not null;',
  'create index if not exists pockets_owner_idx on private.pockets (owner);',
  'create index if not exists pocket_members_user_idx on private.pocket_members (user_id);',
  'create unique index if not exists pocket_members_slot_idx on private.pocket_members (pocket_id, slot) where left_at is null;',
  'create index if not exists pocket_tries_user_idx on private.pocket_tries (user_id, at);',
];

const COLS = 'user_id uuid, tx_id uuid, amount_minor bigint, note text, occurred_on date, created_at timestamptz, cat_name text, cat_icon text, mark text';
// [签名, revoke／grant 用的参数型别, 语言, 唯读吗]
const INNER = {
  shown: [`private.pocket_shown(p_pocket uuid) returns table (${COLS})`, 'private.pocket_shown(uuid)', 'sql', true],
  json: ['private.pocket_json(p_pocket uuid, p_user uuid) returns jsonb', 'private.pocket_json(uuid, uuid)', 'sql', true],
  out: ['private.pocket_out(p_pocket uuid, p_user uuid) returns boolean', 'private.pocket_out(uuid, uuid)', 'plpgsql', false],
};
const SVC = {
  list: ['svc.svc_pocket_list(p_user uuid) returns jsonb', 'svc.svc_pocket_list(uuid)', 'sql', true],
  rows: ['svc.svc_pocket_rows(p_user uuid, p_pocket uuid, p_n int) returns jsonb', 'svc.svc_pocket_rows(uuid, uuid, int)', 'plpgsql', true],
  create: ['svc.svc_pocket_create(p_user uuid, p_id uuid, p_name text, p_limit bigint, p_me text) returns uuid', 'svc.svc_pocket_create(uuid, uuid, text, bigint, text)', 'plpgsql', false],
  edit: ['svc.svc_pocket_edit(p_user uuid, p_pocket uuid, p_name text, p_limit bigint) returns boolean', 'svc.svc_pocket_edit(uuid, uuid, text, bigint)', 'plpgsql', false],
  del: ['svc.svc_pocket_delete(p_user uuid, p_pocket uuid) returns boolean', 'svc.svc_pocket_delete(uuid, uuid)', 'plpgsql', false],
  inviteNew: ['svc.svc_pocket_invite_new(p_user uuid, p_pocket uuid) returns jsonb', 'svc.svc_pocket_invite_new(uuid, uuid)', 'plpgsql', false],
  inviteRevoke: ['svc.svc_pocket_invite_revoke(p_user uuid, p_pocket uuid) returns boolean', 'svc.svc_pocket_invite_revoke(uuid, uuid)', 'plpgsql', false],
  join: ['svc.svc_pocket_join(p_user uuid, p_code text, p_me text) returns jsonb', 'svc.svc_pocket_join(uuid, text, text)', 'plpgsql', false],
  leave: ['svc.svc_pocket_leave(p_user uuid, p_pocket uuid) returns boolean', 'svc.svc_pocket_leave(uuid, uuid)', 'plpgsql', false],
  remove: ['svc.svc_pocket_remove(p_user uuid, p_pocket uuid, p_no int) returns boolean', 'svc.svc_pocket_remove(uuid, uuid, int)', 'plpgsql', false],
  renameMe: ['svc.svc_pocket_rename_me(p_user uuid, p_pocket uuid, p_me text) returns boolean', 'svc.svc_pocket_rename_me(uuid, uuid, text)', 'plpgsql', false],
};
const FNS = { ...INNER, ...SVC };
const fn = (k) => {
  const s = s11();
  const at = at1(s, `create or replace function ${FNS[k][0]} `);
  const open = s.indexOf('$$', at);
  const close = s.indexOf('$$;', open + 2);
  assert.ok(open > at && close > open, `切不出 ${k} 的函数体`);
  return { head: s.slice(at, open), body: s.slice(open + 2, close).trim() };
};
const LOCK_OWNER = 'perform 1 from private.pockets k where k.id = p_pocket and k.owner = p_user for update; if not found then';

// ---------- 11-pocket.sql ----------
test('11：整段 begin; … commit;（各一次）；开头 3 秒拿不到锁就放弃；结尾 notify pgrst 再 commit', () => {
  const s = s11();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s';"), s.slice(0, 60));
  assert.ok(s.endsWith("notify pgrst, 'reload schema'; commit;"), s.slice(-60));
  for (const one of ['begin;', 'commit;', 'notify pgrst']) assert.equal(count(s, one), 1, one);
});

test('11：账目表只多一栏 pocket_id——可空、没有预设、不设外键；其他 alter 只有私有表开 RLS', () => {
  const s = s11();
  assert.deepEqual(s.match(/\balter [^;]*;/g), [
    'alter table public.transactions add column if not exists pocket_id uuid;',
    ...T.map((t) => `alter table ${t} enable row level security;`),
  ]);
});

test('11：4 张私有表整句逐字（长度、额度、没有 @、控制字元、编号不重复、删号与删 Pocket 都 cascade）；只建这 4 张；5 个索引', () => {
  const s = s11();
  assert.deepEqual([...s.matchAll(/\bcreate table (?:if not exists )?([\w.]+)/g)].map((m) => m[1]), T);
  for (const t of T) assert.equal(statementAt(s, `create table if not exists ${t} (`), TABLES[t], t);
  assert.deepEqual(s.match(/\bcreate (?:unique )?index [^;]*;/g), INDEXES);
});

test('11：私有表不建 policy、权限全收回；函数一律先收回，只有 11 个 svc 函数给 service_role，内部 3 个谁都不给', () => {
  const s = s11();
  assert.deepEqual(s.match(/\brevoke [^;]*;/g), [
    ...T.map((t) => `revoke all on ${t} from public, anon, authenticated;`),
    ...Object.values(FNS).map((f) => `revoke all on function ${f[1]} from public, anon, authenticated;`),
  ]);
  assert.deepEqual(s.match(/\bgrant [^;]*;/g), Object.values(SVC).map((f) => `grant execute on function ${f[1]} to service_role;`));
  assert.doesNotMatch(s, /\bcreate policy\b|disable row level security/);
});

test('11：只建这 14 个函数；表头逐字——definer、search_path 空；唯读的是 stable，会写的有 3 秒锁', () => {
  const s = s11();
  assert.deepEqual([...s.matchAll(/create (?:or replace )?function ([\w.]+)\(/g)].map((m) => m[1]),
    Object.values(FNS).map((f) => f[1].slice(0, f[1].indexOf('('))));
  for (const [k, [sig, , lang, ro]] of Object.entries(FNS)) {
    assert.equal(fn(k).head, `create or replace function ${sig} language ${lang} ${ro ? 'stable ' : ''}security definer set search_path = ''${ro ? '' : " set lock_timeout = '3s'"} as `, k);
  }
  for (const k of Object.keys(FNS).filter((x) => FNS[x][3])) assert.doesNotMatch(fn(k).body, /\b(insert|update|delete|perform)\b/, `${k} 唯读`);
});

test('11：只新增——不 drop、不碰 lww_guard、policy、publication；不提旧的 svc 函数；没有动态 SQL；写入只碰这 4 张新表', () => {
  const s = s11().toLowerCase();
  assert.doesNotMatch(s, /\bdrop\b|\btruncate\b|\bmerge\b|lww_guard|publication|supabase_realtime|auto_mark/);
  assert.doesNotMatch(s, /\bcreate (?:or replace )?(?:trigger|view|type|schema|sequence|extension)\b|\bformat\(|\bexecute '|\bexecute format/);
  assert.deepEqual([...new Set([...s.matchAll(/\bsvc\.(\w+)\(/g)].map((m) => m[1]))].filter((n) => !n.startsWith('svc_pocket_')), []);
  const wrote = [...s.matchAll(/\b(?:insert into|delete from|update) ([\w.]+)/g)].map((m) => m[1]);
  assert.ok(wrote.length >= 12, `写入太少：${wrote.length}`);
  for (const w of wrote) assert.ok(T.includes(w), `不该写 ${w}`);
});

// ---------- 谁看得到什么 ----------
test('pocket_shown：现任成员自己账本里、放进这个 Pocket、是支出、没删的；加上冻结的；外人乱填 pocket_id 不算', () => {
  const { body } = fn('shown');
  has(body, [
    `from private.pocket_members m
     join public.transactions t on t.user_id = m.user_id and t.pocket_id = m.pocket_id
     left join public.categories c on c.user_id = t.user_id and c.id = t.category_id
     where m.pocket_id = p_pocket and m.left_at is null and t.kind = 'expense' and not t.deleted
     union all`,
    'from private.pocket_frozen f where f.pocket_id = p_pocket;',
  ], 'pocket_shown');
});

test('pocket_shown：Apple Pay 的备注只留店名（卡名、地点在这里就拿掉）；标签只有 tng／applepay／bot；删掉的分类不给图标', () => {
  const { body } = fn('shown');
  has(body, [
    "case when t.via = 'applepay' or c.name = 'Apple Pay 自动' or t.category_id = 'auto_applepay' then rtrim(regexp_replace(t.note, ' · .*$|[,，].*$', '')) else t.note end",
    "case when t.via in ('tng', 'applepay') then t.via when t.source = 'bot' then 'bot' end",
    'c.name, case when not c.deleted then c.icon end',
  ], 'pocket_shown');
  // 备注只有这一条路出去：整份 SQL 直接读 t.note 只在这里
  assert.equal(count(s11(), 't.note'), 2);
  assert.equal(count(s11(), 'public.transactions t'), 2, '读账目表只有这一处＋create 查编号用过没有（只问有没有，不回内容）');
  assert.equal(count(s11(), 'public.categories c'), 1);
});

test('Apple Pay 的备注怎么切：第一个「 · 」或逗号（全形也算）开始全部拿掉——新旧两种写法、认不出州名的地点都不会漏', () => {
  const re = stripChecked('supabase/sql/11-pocket.sql').match(/rtrim\(regexp_replace\(t\.note, '([^']+)', ''\)\)/);
  assert.ok(re, '找不到切备注那一句');
  const cut = (note) => note.replace(new RegExp(re[1], 's'), '').replace(/ +$/, '');   // Postgres 的「.」也吃换行，所以加 s
  for (const [note, shown] of [
    ['假店名 · 假卡 1234 · 假城市', '假店名'],
    ['假店名, 假城市 · 假卡 1234', '假店名'],          // 地点没拆出来的（旧账、英文地名）
    ['FAKE SHOP, FAKE TOWN', 'FAKE SHOP'],
    ['假店名，假城市', '假店名'],
    ['假店名 , 假城市', '假店名'],
    ['假店名 · 假卡\n假城市', '假店名'],
    ['假店名', '假店名'],
    ['7-FAKE·SHOP', '7-FAKE·SHOP'],                    // 前后没有空格的点是店名的一部分
    ['', ''],
  ]) assert.equal(cut(note), shown, note);
  assert.ok(read('supabase/functions/auto-notify/index.ts').includes("const AN_AP_CAT_NAME = 'Apple Pay 自动';"), 'SQL 里写死的分类名要跟自动记账用的一样');
  assert.ok(read('supabase/functions/auto-notify/index.ts').includes("const AN_AP_CAT_ID = 'auto_applepay';"), 'SQL 里写死的分类 id 也要一样（用户改了分类名还认得）');
});

test('pocket_json：每个人带编号、颜色编号、名字、是不是我、是不是建的人、退出了没、花了多少（我自己的是 null）；邀请码只给建的人、没过期才给', () => {
  const { body } = fn('json');
  const keys = [...body.matchAll(/'(\w+)', (?!expires|code)/g)].map((m) => m[1]);
  assert.deepEqual(keys, ['id', 'name', 'limit_minor', 'owner', 'members', 'no', 'slot', 'name', 'me', 'owner', 'left', 'spent', 'invite', 'code', 'expires_at']);
  has(body, [
    "'owner', k.owner = p_user",
    "'no', m.no, 'slot', m.slot, 'name', m.name, 'me', m.user_id = p_user, 'owner', m.user_id = k.owner, 'left', m.left_at is not null",
    "'spent', case when m.user_id <> p_user then coalesce(x.spent, 0) end) order by m.no)",
    'left join (select s.user_id, sum(s.amount_minor) as spent from private.pocket_shown(k.id) s group by s.user_id) x on x.user_id = m.user_id',
    'where m.pocket_id = k.id)',
    "'invite', case when k.owner = p_user and k.invite_expires > now() then jsonb_build_object('code', k.invite_code, 'expires_at', k.invite_expires) end)",
    'from private.pockets k where k.id = p_pocket;',
  ], 'pocket_json');
});

test('list：只列我现在还在的；没有就是 []', () => {
  assert.equal(fn('list').body, squash(`select coalesce(jsonb_agg(private.pocket_json(m.pocket_id, p_user) order by m.joined_at, m.pocket_id), '[]'::jsonb)
    from private.pocket_members m where m.user_id = p_user and m.left_at is null;`));
});

test('rows：笔数 1–3000 之外报错；不是现任成员回 null；不含我自己的；新到旧拿 p_n 笔；还有没有更早的；没有 user id、category_id', () => {
  const { body } = fn('rows');
  inOrder(body, [
    "if coalesce(p_n, 0) not between 1 and 3000 then raise exception '参数不合格'; end if;",
    'if not exists (select 1 from private.pocket_members m where m.pocket_id = p_pocket and m.user_id = p_user and m.left_at is null) then return null; end if;',
    'with o as (',
    "'pocket', private.pocket_json(p_pocket, p_user)",
  ]);
  has(body, [
    'row_number() over (order by s.occurred_on desc, s.created_at desc, m.no, s.tx_id) as rn',
    `from private.pocket_shown(p_pocket) s
     join private.pocket_members m on m.pocket_id = p_pocket and m.user_id = s.user_id
     where s.user_id <> p_user)`,
    "order by o.rn) filter (where o.rn <= p_n), '[]'::jsonb)",
    "'more', count(*) > p_n)",
  ], 'rows');
  const row = body.slice(at1(body, "jsonb_agg(jsonb_build_object('id', o.tx_id"), at1(body, ') order by o.rn)'));
  assert.deepEqual([...row.matchAll(/'(\w+)', o\./g)].map((m) => m[1]),
    ['id', 'no', 'amount_minor', 'note', 'occurred_on', 'created_at', 'cat_name', 'cat_icon', 'mark']);
  assert.doesNotMatch(row, /user_id/);
});

// ---------- 谁能改什么 ----------
test('只有建的人能改、删、邀请、作废、移出：条件都写在 SQL 里（owner = p_user）', () => {
  assert.equal(fn('edit').body, squash(`begin
    update private.pockets k set name = p_name, limit_minor = p_limit where k.id = p_pocket and k.owner = p_user;
    return found; end;`));
  assert.equal(fn('del').body, squash(`begin
    delete from private.pockets k where k.id = p_pocket and k.owner = p_user;
    return found; end;`));
  assert.equal(fn('inviteRevoke').body, squash(`begin
    update private.pockets k set invite_code = null, invite_expires = null where k.id = p_pocket and k.owner = p_user;
    return found; end;`));
  assert.ok(fn('inviteNew').body.includes(`${LOCK_OWNER} return null; end if;`));
  assert.ok(fn('remove').body.includes(`${LOCK_OWNER} return false; end if;`));
  assert.equal(count(s11(), 'k.owner = p_user'), 9, '5 个动作＋pocket_json 两处＋create 两处（是不是我自己的编号、已经建了几个）');
});

test('create：自己的锁 → 这个编号我建过就照这次的改 → 已经建了 20 个回 null → 用过的编号不收 → 建 Pocket ＋ 自己是 1 号、颜色 0', () => {
  const { body } = fn('create');
  inOrder(body, [
    "perform pg_advisory_xact_lock(hashtext('pocket:' || p_user::text));",
    'update private.pockets k set name = p_name, limit_minor = p_limit where k.id = p_id and k.owner = p_user;',
    'if found then update private.pocket_members m set name = p_me where m.pocket_id = p_id and m.user_id = p_user; return p_id; end if;',
    'if (select count(*) from private.pockets k where k.owner = p_user) >= 20 then return null; end if;',
    "if exists (select 1 from public.transactions t where t.pocket_id = p_id) then raise exception '编号用过了'; end if;",
    'insert into private.pockets (id, owner, name, limit_minor) values (p_id, p_user, p_name, p_limit);',
    'insert into private.pocket_members (pocket_id, user_id, no, slot, name) values (p_id, p_user, 1, 0, p_me); return p_id; end;',
  ]);
});

test('invite_new：10 个字、跟注册邀请码同一套字、超过 248 的丢掉重抽（机率一样）；撞号重来；7 天；盖掉旧的码', () => {
  const { body } = fn('inviteNew');
  const abc = body.match(/alphabet constant text := '([^']+)';/)?.[1];
  assert.equal(abc, read('supabase/sql/02-private.sql').match(/alphabet constant text := '([^']+)';/)?.[1]);
  assert.equal(abc.length, 31);
  inOrder(body, [
    LOCK_OWNER,
    'while length(v_code) < 10 loop',
    'extensions.gen_random_bytes(16)',
    'if x < 248 then v_code := v_code || substr(alphabet, (x % 31) + 1, 1); exit when length(v_code) = 10; end if;',
    "update private.pockets k set invite_code = v_code, invite_expires = now() + interval '7 days' where k.id = p_pocket;",
    "return jsonb_build_object('code', v_code, 'expires_at', now() + interval '7 days');",
    'exception when unique_violation then null; end;',
  ]);
  // join 收的格式刚好就是这套字、10 个
  const re = fn('join').body.match(/!~ '([^']+)' then/)?.[1];
  for (const c of abc) assert.match(c.repeat(10), new RegExp(re), c);
  for (const bad of ['I', 'L', 'O', '0', '1', 'a', '-', ' ']) assert.doesNotMatch(`ABCDEFGHJ${bad}`, new RegExp(re), bad);
  for (const n of [9, 11]) assert.doesNotMatch('A'.repeat(n), new RegExp(re), `${n} 字`);
});

test('join：先看格式 → 自己的锁 → 一小时 10 次（先记再查码）→ 找没过期的码并锁住 → 已经在里面 → 满 8 个', () => {
  const { body } = fn('join');
  inOrder(body, [
    "if coalesce(p_code, '') !~ '^[A-HJKMNP-Z2-9]{10}$' then raise exception '参数不合格'; end if;",
    "perform pg_advisory_xact_lock(hashtext('pocket:' || p_user::text));",
    "delete from private.pocket_tries r where r.user_id = p_user and r.at <= now() - interval '1 hour';",
    "if (select count(*) from private.pocket_tries r where r.user_id = p_user) >= 10 then return jsonb_build_object('r', 'limited'); end if;",
    'insert into private.pocket_tries (user_id) values (p_user);',
    'select * into k from private.pockets p where p.invite_code = p_code and p.invite_expires > now() for update;',
    "if not found then return jsonb_build_object('r', 'bad'); end if;",
    'select * into m from private.pocket_members x where x.pocket_id = k.id and x.user_id = p_user;',
    "if m.user_id is not null and m.left_at is null then return jsonb_build_object('r', 'already', 'id', k.id); end if;",
    `select min(g.i) into v_slot from generate_series(0, 7) g(i)
      where not exists (select 1 from private.pocket_members x where x.pocket_id = k.id and x.left_at is null and x.slot = g.i);`.replace(/\s+/g, ' '),
    "if v_slot is null then return jsonb_build_object('r', 'full'); end if;",
    'if m.user_id is not null then',
    "return jsonb_build_object('r', 'ok', 'id', k.id);",
  ]);
});

test('join：重新加入 → 删掉他的冻结、沿用旧编号；第一次加入 → 编号从 next_no 拿（永远不重用）', () => {
  const { body } = fn('join');
  inOrder(body, [
    'if m.user_id is not null then',
    'delete from private.pocket_frozen f where f.pocket_id = k.id and f.user_id = p_user;',
    'update private.pocket_members x set left_at = null, joined_at = now(), name = p_me, slot = v_slot where x.pocket_id = k.id and x.user_id = p_user;',
    'else',
    'update private.pockets p set next_no = p.next_no + 1 where p.id = k.id;',
    'insert into private.pocket_members (pocket_id, user_id, no, slot, name) values (k.id, p_user, k.next_no, v_slot, p_me);',
  ]);
  assert.doesNotMatch(body, /\bset [^;]*\bno = /, '旧编号不改');
});

test('退出／移出：先锁 Pocket；冻结存的就是朋友看得到的那份（pocket_shown），抄完才写 left_at；已经不在的回 false', () => {
  const { body } = fn('out');
  inOrder(body, [
    'if not exists (select 1 from private.pocket_members m where m.pocket_id = p_pocket and m.user_id = p_user and m.left_at is null) then return false; end if;',
    'insert into private.pocket_frozen (pocket_id, user_id, tx_id, amount_minor, note, occurred_on, created_at, cat_name, cat_icon, mark) '
      + 'select p_pocket, s.user_id, s.tx_id, s.amount_minor, s.note, s.occurred_on, s.created_at, s.cat_name, s.cat_icon, s.mark '
      + 'from private.pocket_shown(p_pocket) s where s.user_id = p_user;',
    'update private.pocket_members m set left_at = now() where m.pocket_id = p_pocket and m.user_id = p_user;',
    'return true;',
  ]);
  assert.equal(fn('leave').body, squash(`begin
    perform 1 from private.pockets k where k.id = p_pocket and k.owner <> p_user for update;
    if not found then return false; end if;
    return private.pocket_out(p_pocket, p_user); end;`), '建的人不能退出');
  inOrder(fn('remove').body, [
    LOCK_OWNER,
    'select m.user_id into v_user from private.pocket_members m where m.pocket_id = p_pocket and m.no = p_no and m.user_id <> p_user;',
    'if not private.pocket_out(p_pocket, v_user) then return false; end if;',
    'update private.pockets k set invite_code = null, invite_expires = null where k.id = p_pocket;',
    'return true;',
  ]);
});

test('rename_me：只改自己、只有还在里面的人', () => {
  assert.equal(fn('renameMe').body, squash(`begin
    update private.pocket_members m set name = p_me where m.pocket_id = p_pocket and m.user_id = p_user and m.left_at is null;
    return found; end;`));
});

// ---------- verify-pocket.sql ----------
const KEYS = Array.from({ length: 17 }, (_, i) => `PK${i}`);
const item = (k) => {
  const s = sv();
  const end = at1(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`);
  const start = s.lastIndexOf('total := total + 1;', end);
  assert.ok(start >= 0 && end > start, `切不出 ${k}`);
  return s.slice(start, end);
};

test('verify：一个 do 区块、一定用错误结束（全部撤回）；不建不改任何结构', () => {
  const s = sv();
  assert.ok(s.startsWith('do $$ declare '), s.slice(0, 40));
  assert.ok(s.endsWith("raise exception 'VERIFY pocket: % / % PASS。失败: %', pass, total, "
    + "case when cardinality(fails) = 0 then '无' else array_to_string(fails, '；') end; end $$;"), s.slice(-120));
  assert.equal(count(s, 'raise exception'), 1);
  assert.doesNotMatch(s.replace(/'[^']*'/g, "''"), /\b(commit|rollback|create|alter|drop|grant|revoke|truncate|execute)\b/i);
});

test('verify：PK0–PK16 依序、各有自己的 exception；when others 只用来记失败；预期报错只接特定错误', () => {
  const s = sv();
  inOrder(s, KEYS.map((k) => `fails := array_append(fails, ('${k}:' || sqlerrm))`));
  assert.equal(count(s, 'total := total + 1;'), KEYS.length);
  assert.equal(count(s, 'when others then null'), 0);
  const names = [...s.matchAll(/\bexception when (\w+)/g)].map((m) => m[1]);
  assert.equal(names.filter((n) => n === 'others').length, KEYS.length);
  assert.deepEqual([...new Set(names)].sort(), ['check_violation', 'insufficient_privilege', 'others', 'raise_exception', 'unique_violation']);
  // 每个「pass + 1」都有对应的「记失败」，不会默默少算
  assert.equal(count(s, 'pass := pass + 1;'), KEYS.length);
});

test('verify：假号段——用户、账目一律 …-000000000bxx，邮箱一律 @test.invalid；只删测试用户；只动测试用的列', () => {
  const s = sv();
  const uuids = s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? [];
  assert.ok(uuids.length >= 10, `uuid 太少：${uuids.length}`);
  for (const u of uuids) assert.match(u, /^00000000-0000-(4000-8000-000000000b[0-9a-f]{2}|0000-0000-000000000000)$/, u);
  for (const e of s.match(/'[^']*@[^']*'/g) ?? []) assert.match(e, /@test\.invalid'$|^'(甲@乙|@)'$/, e);
  for (const d of s.match(/delete from [^;]*;/g) ?? []) assert.match(d, /^delete from auth\.users where id = \w+;$/, d);
  for (const u of s.match(/\bupdate (?:private|public)\.[^;]*;/g) ?? []) assert.match(u, /user_id = |\.id = |x\.id|k\.id/, `没限定是哪一列：${u}`);
});

test('verify：每个 svc 函数都真的叫过；一般登录与未登录两种身份，14 个函数、4 张表都试过', () => {
  const s = sv();
  for (const [k, f] of Object.entries(SVC)) assert.ok(count(s, `${f[1].slice(0, f[1].indexOf('('))}(`) >= 3, `${k}：签名清单、PK12 之外还要真的叫`);
  const i0 = item('PK0');
  at1(s, `tbs text[] := array[${T.map((t) => `'${t}'`).join(', ')}];`);
  at1(s, `inns text[] := array[${Object.values(INNER).map((f) => `'${f[1].replace(/, /g, ',')}'`).join(', ')}];`);
  // 12（多久重新算）把三个函数的参数变多了，15（颜色）又给建、改各多一个：检查档查的是全部跑过以后的样子
  const now = { 'svc.svc_pocket_rows(uuid, uuid, int)': 'svc.svc_pocket_rows(uuid,uuid,int,text,date)', 'svc.svc_pocket_create(uuid, uuid, text, bigint, text)': 'svc.svc_pocket_create(uuid,uuid,text,bigint,text,text,date,date)', 'svc.svc_pocket_edit(uuid, uuid, text, bigint)': 'svc.svc_pocket_edit(uuid,uuid,text,bigint,text,date,date,text)' };
  const s12 = norm('supabase/sql/12-pocket-period.sql');
  for (const [old, sig] of Object.entries(now)) { at1(s12, `drop function if exists ${old};`); at1(s12, `grant execute on function ${sig.replace(/,/g, ', ')} to service_role;`); }
  const s15 = norm('supabase/sql/15-pocket-color.sql');
  for (const k of Object.keys(now).slice(1)) { at1(s15, `drop function if exists ${now[k].replace(/,/g, ', ')};`); now[k] = now[k].replace(/\)$/, ',text)'); at1(s15, `grant execute on function ${now[k].replace(/,/g, ', ')} to service_role;`); }
  at1(s, `svcs text[] := array[${Object.values(SVC).map((f) => `'${now[f[1]] ?? f[1].replace(/, /g, ',')}'`).join(', ')}];`);
  has(i0, ['unnest(tbs) t(tb)', 'unnest(svcs || inns) f(sig)', "is distinct from array['own_insert', 'own_select', 'own_update']"], 'PK0');
  const i12 = item('PK12');
  has(i12, ["foreach rl in array array['anon', 'authenticated'] loop", "perform set_config('role', rl, true);", "perform set_config('role', 'postgres', true);"], 'PK12');
  for (const f of Object.values(FNS)) assert.equal(count(i12, `${f[1].slice(0, f[1].indexOf('('))}(`), 1, f[1]);
  for (const t of T) assert.ok(i12.includes(`from ${t};`), t);
  assert.equal(count(i12, 'exception when insufficient_privilege then null; end;'), Object.keys(FNS).length + T.length);
});

test('verify：最要紧的几条真的有查（名称＋数字）', () => {
  has(item('PK1'), ["'spent', 10000, 'by', jsonb_build_object('all', 10000))", "'spent', null::numeric, 'by', null::jsonb)"], 'PK1 v4.9 多的「每一期各多少」');
  has(item('PK15'), ["svc.svc_pocket_edit(b, p, '乙改的', 1) = 'true'::jsonb or", "svc.svc_pocket_edit(a, p, '新名字', 200000) is distinct from 'true'::jsonb or"], 'PK15 v4.9 起回的是 jsonb');
  has(item('PK1'), ["strpos(j::text, a::text)", "strpos(j::text, 'test.invalid')", "strpos(j::text, 'category_id')"], 'PK1');
  has(item('PK3'), ["'假店名, 假城市 · 假卡 1234'", "'假店二 · 假卡 5678 · 假城市'", "'打字记的 · 假卡 9012'", "strpos(j::text, '假卡')", "strpos(j::text, '假城市')", "strpos(j2::text, '假卡')", "strpos(j2::text, '假城市')",
    "j3->>'note' is distinct from '打字记的'", "j3->>'note' is distinct from '假店二'",
    "'假店三，假城市' || chr(10) || '假卡 1111'", "'auto_applepay', '2026-12-19', '假店四 · 假卡 2222'", "in ('假店三', '假店四')"], 'PK3');
  has(item('PK6'), ["if strpos(j::text, '假卡') > 0 or strpos(j::text, '假城市') > 0 then v := v || '冻结的漏出卡名或地点 '; end if;"], 'PK6');
  has(item('PK7'), ["strpos(j::text, a::text)", "strpos(j::text, b::text)", "strpos(j::text, 'test.invalid')", 'svc.svc_pocket_list(a)::text'], 'PK7');
  has(item('PK8'), ["svc.svc_pocket_rename_me(b, p, '乙')"], 'PK8');
  has(item('PK5'), ["array[ta3::text, ta1::text, ta2::text, ta4::text]"], 'PK5');
  has(sv(), ["(a, ta4, 'expense', 300, 'ap', '2026-12-18', '打字记的 · 假卡 9012', t0 + interval '2 minutes',"], 'PK5 日期最早的那笔要最晚记，才分得出是照日期排');
  has(item('PK9'), ["(svc.svc_pocket_rows(a, p, 1) #>> '{pocket,invite,expires_at}')::timestamptz is distinct from now() + interval '7 days'"], 'PK9 存进去的也是 7 天');
  has(item('PK10'), ["svc.svc_pocket_join(ms[3], cd, '回来')->>'r' is distinct from 'ok'", 'm.user_id = ms[3] and m.slot = 2 and m.no = 4 and m.left_at is null'], 'PK10 回来的人拿空出来的颜色');
  has(item('PK11'), ["set at = now() - interval '59 minutes' where r.user_id = e;", "'59分钟就放行 '"], 'PK11 真的是一小时');
  // PK12 用乙的身份数账目表（标成删除的也算）：预期的数字要等于前面真的放了几笔
  const [, own] = item('PK12').match(/n2 <> (\d+)/) ?? [];
  assert.equal(sv().slice(0, sv().indexOf("('PK12:'")).match(/\(b, tb\d, '/g).length, Number(own), 'PK12 乙自己的笔数');
  has(item('PK13'), ['on conflict (user_id, id) do update set'], 'PK13');
  has(item('PK14'), ["svc.svc_pocket_join(ms[8], svc.svc_pocket_invite_new(c, x1)->>'code', '友')", "svc.svc_pocket_create(c, x1, '改过的', 300, '新丙') is distinct from x1", "svc.svc_pocket_create(b, x1, '抢', 1, '乙')", 'if n <> 20 or n2 <> 1 or n3 <> 1 then'], 'PK14 同一个编号重按');
  has(item('PK16'), ['delete from auth.users where id = b;', 'delete from auth.users where id = a;', "svc.svc_pocket_create(e, q, '再用', 1, '戊')"], 'PK16');
});
