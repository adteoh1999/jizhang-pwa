// 第二批 Task 13（用户答第 7 题）、Task 16（用户 12-15 答 P3：加 svc_auto_cancel_tx、svc_auto_pending_tx，找账的 order by 加第二键）：
// supabase/sql/10-auto-topup.sql、verify-auto-topup.sql 的形状测试。
// SQL 本身要到部署那步（S-TNG）才实跑；这里先锁住关键写法（每条都做过变异检查）。做法照 tests/sql-auto-category.test.js：
// 比对前先去掉 `--` 行尾注释与 `/* */` 注释，再把连续空白压成一个空格；去注释后每一行的单引号必须是偶数。
// 定位一律用完整锚点、先确认只出现一次；切片先断言起点 ≥ 0、终点 > 起点。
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
const norm = (p) => stripChecked(p).replace(/\s+/g, ' ').trim();
const SQL_PATH = 'supabase/sql/10-auto-topup.sql';
const VERIFY_PATH = 'supabase/sql/verify-auto-topup.sql';
const sql = () => norm(SQL_PATH);
const verify = () => norm(VERIFY_PATH);

const at1 = (s, needle) => {
  assert.equal(count(s, needle), 1, `「${needle}」应该刚好出现 1 次`);
  return s.indexOf(needle);
};
const inOrder = (s, needles) => {
  const at = needles.map((n) => at1(s, n));
  for (let i = 1; i < at.length; i += 1) {
    assert.ok(at[i - 1] < at[i], `「${needles[i - 1]}」应该在「${needles[i]}」前面`);
  }
};
// 函数：表头（到 as $$ 为止）与函数体（$$ … $$）
const fnParts = (s, needle) => {
  const at = at1(s, needle);
  assert.ok(at >= 0);
  const open = s.indexOf('$$', at);
  const close = s.indexOf('$$;', open + 2);
  assert.ok(open > at && close > open, `切不出「${needle}」的函数体`);
  return { head: s.slice(at, open), body: s.slice(open + 2, close) };
};

const SIG = 'svc.svc_auto_topup_tx(p_user uuid, p_amount_minor bigint, p_note text) returns jsonb';
const FN = () => fnParts(sql(), `create or replace function ${SIG} `);

const PARAM_CHECK = 'if p_user is null or p_amount_minor is null or p_amount_minor not between 1 and 9999999999 '
  + "or p_note is null or char_length(p_note) not between 1 and 500 then raise exception '参数不合格'; end if;";
// 找那笔：这个人的、bot 记的、TNG 自动记的、支出、没删、金额相同、备注相同、48 小时内；多笔取最新
const COND = {
  user: 't.user_id = p_user',
  source: "t.source = 'bot'",
  via: "t.via = 'tng'",
  kind: "t.kind = 'expense'",
  deleted: 'not t.deleted',
  amount: 't.amount_minor = p_amount_minor',
  note: 't.note = p_note',
};
const WINDOW_48H = "t.created_at > now() - interval '48 hours'";
// 多笔取最新；同一个时间取 id 大的（Task 16 补的第二键，三个找账函数都一样）
const ORDER_2 = 'order by t.created_at desc, t.id desc limit 1';
const SELECT = 'return (select private.bot_tx_json(p_user, t.id) from public.transactions t where '
  + `${COND.user} and ${COND.source} and ${COND.via} and ${COND.kind} and ${COND.deleted} `
  + `and ${COND.amount} and ${COND.note} and ${WINDOW_48H} ${ORDER_2});`;

// Task 16：商家取消找那笔（不看备注、时间窗由参数定）
const SIG_C = 'svc.svc_auto_cancel_tx(p_user uuid, p_amount_minor bigint, p_within_sec integer) returns jsonb';
const FN_C = () => fnParts(sql(), `create or replace function ${SIG_C} `);
const PARAM_CHECK_C = 'if p_user is null or p_amount_minor is null or p_amount_minor not between 1 and 9999999999 '
  + "or p_within_sec is null or p_within_sec not between 1 and 172800 then raise exception '参数不合格'; end if;";
const WINDOW_PARAM = 't.created_at > now() - make_interval(secs => p_within_sec)';
const SELECT_C = 'return (select private.bot_tx_json(p_user, t.id) from public.transactions t where '
  + `${COND.user} and ${COND.source} and ${COND.via} and ${COND.kind} and ${COND.deleted} `
  + `and ${COND.amount} and ${WINDOW_PARAM} ${ORDER_2});`;
// Task 16：待商家接收的记号（private.auto_recent，48 小时内）＋那笔账（同 svc_auto_topup_tx 的条件，备注＝参数）
const SIG_P = 'svc.svc_auto_pending_tx(p_user uuid, p_hash text, p_amount_minor bigint, p_note text) returns jsonb';
const FN_P = () => fnParts(sql(), `create or replace function ${SIG_P} `);
const PARAM_CHECK_P = 'if p_user is null or p_hash is null or char_length(p_hash) not between 1 and 128 '
  + 'or p_amount_minor is null or p_amount_minor not between 1 and 9999999999 '
  + "or p_note is null or char_length(p_note) not between 1 and 500 then raise exception '参数不合格'; end if;";
const KEY_CHECK = 'if not exists (select 1 from private.auto_recent r where r.user_id = p_user and r.hash = p_hash '
  + "and r.at > now() - interval '48 hours') then return null; end if;";
// Task 16f（用户 12-20 答 U8）：待商家接收对账名用「比对式」——英文大写 A–Z 变小写、拿掉半形空格／tab／LF／CR、拿掉结尾的点
// （一个或几个；translate 在里面、rtrim 在外面＝先拿空白再拿结尾的点）。跟 auto-notify 的 anNoteKey 同一套（下面有逐例对照）。
// Postgres translate：from 比 to 长，多出来的字（这四个空白）被删掉
const PG_FROM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const PG_FROM_DEL = [32, 9, 10, 13];   // chr(32) 半形空格、chr(9) tab、chr(10) LF、chr(13) CR
const PG_TO = 'abcdefghijklmnopqrstuvwxyz';
const MATCH = (x) => `rtrim(translate(${x}, '${PG_FROM}'${PG_FROM_DEL.map((c) => ` || chr(${c})`).join('')}, '${PG_TO}'), '.')`;
const NOTE_P = `${MATCH('t.note')} = ${MATCH('p_note')}`;
const NOTE_EMPTY_P = `if ${MATCH('p_note')} = '' then return null; end if;`;
const SELECT_P = 'return (select private.bot_tx_json(p_user, t.id) from public.transactions t where '
  + `${COND.user} and ${COND.source} and ${COND.via} and ${COND.kind} and ${COND.deleted} `
  + `and ${COND.amount} and ${NOTE_P} and ${WINDOW_48H} ${ORDER_2});`;
const SIGS_SHORT = ['svc.svc_auto_topup_tx(uuid, bigint, text)', 'svc.svc_auto_cancel_tx(uuid, bigint, integer)',
  'svc.svc_auto_pending_tx(uuid, text, bigint, text)'];

// ---------- 档案外框 ----------
test('10-auto-topup.sql：开头 begin; 接着 3 秒拿不到锁就放弃；结尾 notify pgrst 再 commit;（各只有一次）——少了 notify，PostgREST 认不到新函数、rpc 回 404', () => {
  const s = sql();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s';"), `开头不对：${s.slice(0, 60)}`);
  assert.ok(s.endsWith("notify pgrst, 'reload schema'; commit;"), `结尾不对：${s.slice(-60)}`);
  assert.equal(count(s, 'begin;'), 1);
  assert.equal(count(s, 'commit;'), 1);
  assert.equal(count(s, 'notify pgrst'), 1);
});

test('10-auto-topup.sql：档头注释写用途（三件事：充值失败找话费、商家取消找那笔、待商家接收的记号）、用法、前提（01、02、04）、跑完用 verify-auto-topup.sql、部署顺序（SQL → telegram-bot → auto-notify）', () => {
  const raw = read(SQL_PATH);
  const head = raw.slice(0, raw.indexOf('\nbegin;'));
  assert.ok(head.length > 0 && raw.indexOf('\nbegin;') > 0, '找不到 begin; 之前的档头');
  assert.ok(head.startsWith('-- 记账 App · 10 '), head.slice(0, 40));
  for (const must of ['话费', '用法：', 'supabase/sql/10-auto-topup.sql', '可以重复执行', '前提：', '01-tables.sql', '02-private.sql', '04-auto.sql',
    'verify-auto-topup.sql', 'telegram-bot', 'auto-notify', '只读', 'service_role',
    'svc_auto_topup_tx', 'svc_auto_cancel_tx', 'svc_auto_pending_tx', '商家取消', '待商家接收', 'private.auto_recent', 'Task 16b']) {
    assert.ok(head.includes(must), `档头缺「${must}」`);
  }
  // 部署顺序：telegram-bot 在 auto-notify 前面（不然［不用］按钮 k: 会被还不认得的 telegram-bot 当成过期）
  const order = head.slice(head.indexOf('顺序'));
  assert.ok(head.indexOf('顺序') > 0 && order.indexOf('telegram-bot') >= 0 && order.indexOf('telegram-bot') < order.indexOf('auto-notify'), '部署顺序要写 telegram-bot 在 auto-notify 前面');
});

test('10-auto-topup.sql：只建三个函数（topup_tx、cancel_tx、pending_tx，照这个顺序；表头逐字：plpgsql、stable、definer、search_path 空）；不建表、触发器、policy、索引', () => {
  const s = sql().toLowerCase();
  const fns = [...s.matchAll(/create (?:or replace )?function ([\w.]+)\(/g)].map((m) => m[1]);
  assert.deepEqual(fns, ['svc.svc_auto_topup_tx', 'svc.svc_auto_cancel_tx', 'svc.svc_auto_pending_tx']);
  for (const [sig, fn] of [[SIG, FN], [SIG_C, FN_C], [SIG_P, FN_P]]) {
    assert.equal(fn().head, `create or replace function ${sig} language plpgsql stable security definer set search_path = '' as `, sig);
  }
  assert.doesNotMatch(s, /\bcreate (?:or replace )?(?:table|trigger|policy|index|view|type|schema|sequence)\b/);
});

// ---------- 函数体 ----------
test('svc_auto_topup_tx：先检查参数（null、金额 1–9999999999、备注 1–500 字，不合格 raise「参数不合格」）→ 才查', () => {
  const { body } = FN();
  inOrder(body, [PARAM_CHECK, SELECT]);
  assert.match(body, /^ begin if /);
  assert.match(body, / end; $/);
});

test('svc_auto_topup_tx：条件逐字——这个人的、source bot、via tng、支出、没删、金额相同、备注相同；回传 private.bot_tx_json、最新一笔（同时间取 id 大的，Task 16）；找不到＝null', () => {
  const { body } = FN();
  at1(body, SELECT);
  for (const [k, c] of Object.entries(COND)) assert.equal(count(body, c), 1, `${k}：${c}`);
  at1(body, 'private.bot_tx_json(p_user, t.id)');
  at1(body, ORDER_2);
});

test('10-auto-topup.sql（Task 16）：三个找账函数的 order by 都是两键（created_at desc, id desc）；整份没有只排 created_at 的', () => {
  const s = sql();
  assert.equal(count(s, ORDER_2), 3);
  assert.equal(count(s, 'order by'), 3);
  assert.doesNotMatch(s, /order by t\.created_at desc limit/);
});

// ---------- svc_auto_cancel_tx（Task 16） ----------
test('svc_auto_cancel_tx：先检查参数（null、金额 1–9999999999、秒数 1–172800，不合格 raise「参数不合格」）→ 才查', () => {
  const { body } = FN_C();
  inOrder(body, [PARAM_CHECK_C, SELECT_C]);
  assert.match(body, /^ begin if /);
  assert.match(body, / end; $/);
});

test('svc_auto_cancel_tx：条件逐字——同 svc_auto_topup_tx 但不看备注；时间窗由参数定（make_interval，没有写死的 interval）；最新一笔（两键）', () => {
  const { body } = FN_C();
  at1(body, SELECT_C);
  for (const [k, c] of Object.entries(COND)) {
    assert.equal(count(body, c), k === 'note' ? 0 : 1, `${k}：${c}`);
  }
  assert.equal(count(body, 't.note'), 0, '不看备注（取消那则没写商家）');
  at1(body, WINDOW_PARAM);
  assert.equal(count(body, "interval '"), 0, '时间窗只能用参数');
  at1(body, ORDER_2);
});

// ---------- svc_auto_pending_tx（Task 16） ----------
test('svc_auto_pending_tx：先检查参数（null、hash 1–128 字、金额 1–9999999999、备注 1–500 字）→ 备注的比对式是空的回 null（Task 16f）→ 再看记号（auto_recent 48 小时内，没有就 null）→ 才找账', () => {
  const { body } = FN_P();
  inOrder(body, [PARAM_CHECK_P, NOTE_EMPTY_P, KEY_CHECK, SELECT_P]);
  assert.match(body, /^ begin if /);   // 不加 declare 区块：比对式直接写在句子里
  assert.match(body, / end; $/);
});

test('svc_auto_pending_tx：记号只认这个人的、同 hash、48 小时内；账的条件同 svc_auto_topup_tx，但备注两边都过比对式（Task 16f）、48 小时内、两键取最新', () => {
  const { body } = FN_P();
  at1(body, KEY_CHECK);
  at1(body, SELECT_P);
  for (const [k, c] of Object.entries(COND)) assert.equal(count(body, c), k === 'note' ? 0 : 1, `${k}：${c}`);
  at1(body, NOTE_P);
  for (const c of ['r.user_id = p_user', 'r.hash = p_hash', "r.at > now() - interval '48 hours'"]) at1(body, c);
  assert.equal(count(body, "interval '48 hours'"), 2, '记号与账各一个 48 小时');
  assert.equal(count(body, 'return null;'), 2, '比对式空的、记号没有，各回一次 null');
  // p_note 的比对式两次（一次判空、一次比对），t.note 的一次；没有不经过比对式的备注比较
  assert.equal(count(body, MATCH('p_note')), 2);
  assert.equal(count(body, MATCH('t.note')), 1);
  assert.equal(count(body, 't.note'), 1);
  assert.equal(count(body, 'translate('), 3);
  assert.equal(count(body, 'rtrim('), 3);
});

// Task 16 变异 m23（pending_tx 找账前多一句 return '{}'::jsonb）上面几条都没红：inOrder／at1 只看「有、顺序对」，不挡多出来的句子
test('三个函数的函数体逐字：只有「参数检查 →（pending_tx 才有的比对式判空、记号检查）→ 找账」这几句，多一句、少一句都不行', () => {
  assert.equal(FN().body, ` begin ${PARAM_CHECK} ${SELECT} end; `);
  assert.equal(FN_C().body, ` begin ${PARAM_CHECK_C} ${SELECT_C} end; `);
  assert.equal(FN_P().body, ` begin ${PARAM_CHECK_P} ${NOTE_EMPTY_P} ${KEY_CHECK} ${SELECT_P} end; `);
});

// ---------- Task 16f：比对式（用户 12-20 答 U8） ----------
test('Task 16f：比对式逐字——translate 的 from 是 A–Z 照顺序＋chr(32)、chr(9)、chr(10)、chr(13)，to 是 a–z 照顺序（多出来的四个空白被删）；外面 rtrim 点；只用在 pending_tx（topup_tx 照旧 t.note = p_note、cancel_tx 不看备注）', () => {
  // 字表本身不能打错：跟程式产生的 A–Z、a–z 逐字比
  assert.equal(PG_FROM, Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)).join(''));
  assert.equal(PG_TO, Array.from({ length: 26 }, (_, i) => String.fromCharCode(97 + i)).join(''));
  assert.deepEqual(PG_FROM_DEL, [32, 9, 10, 13]);
  const s = sql();
  assert.equal(count(s, 'translate('), 3, '整份只有 pending_tx 的三个比对式');
  assert.equal(count(s, 'rtrim('), 3);
  assert.equal(count(s, MATCH('p_note')), 2);
  assert.equal(count(s, MATCH('t.note')), 1);
  // 对照：topup_tx 照旧逐字比备注
  assert.equal(count(FN().body, COND.note), 1);
  assert.equal(count(FN().body, 'translate('), 0);
  assert.equal(count(FN_C().body, 'translate('), 0);
});

// 照 SQL 的字表模拟 Postgres translate（逐个字元：在 from 里而且 to 有对应 → 换；在 from 里但 to 没有 → 删；不在 → 不变）＋ rtrim(x, '.')
const pgMatch = (x) => {
  const from = [...PG_FROM, ...PG_FROM_DEL.map((c) => String.fromCharCode(c))];
  let out = '';
  for (const ch of x) {
    const i = from.indexOf(ch);
    if (i < 0) out += ch;
    else if (i < PG_TO.length) out += PG_TO[i];
  }
  while (out.endsWith('.')) out = out.slice(0, -1);
  return out;
};
const cp = (...codes) => String.fromCodePoint(...codes);

// 这条会真的载入 auto-notify 的 index.ts，只对原始档；打包档的 anNoteKey 由 tests/auto-notify.test.js 逐例测（整段审核 16f M2）
test('Task 16f：SQL 比对式跟 auto-notify 的 anNoteKey 规则一样——照 SQL 字表模拟的结果，跟 anNoteKey 逐例相同（含不换行空格、全形空格、VT、FF、带点大写 I、开尔文符号、非 ASCII 大写、表情符号）', async () => {
  const { anNoteKey } = await import('../supabase/functions/auto-notify/index.ts');
  assert.equal(typeof anNoteKey, 'function', 'auto-notify 要 export anNoteKey');
  const samples = [
    'FAKE SDN. BHD.', 'FAKE SDN. BHD', 'fake sdn. bhd', 'FAKE  SDN.BHD.', 'FAKE SDN BHD', 'SDN. BHD..', 'FAKE. .', 'FAKE...',
    '.', '..', ' . ', '', '.FAKE', 'FAKE.SDN', '假商家', `假商家${cp(0x1f600)}`,
    `FAKE${cp(9)}SDN${cp(13, 10)}BHD.`, `FAKE${cp(0xa0)}SDN`, `FAKE${cp(0x3000)}SDN`, `FAKE${cp(11)}SDN`, `FAKE${cp(12)}SDN`,
    `FAKE${cp(0x130)}`, `FA${cp(0x212a)}E`, `FAK${cp(0xc9)}`, `${cp(0x3a3)}FAKE`, `${cp(0xff21)}FAKE`, `FAKE.${cp(0xa0)}`,
  ];
  for (const x of samples) assert.equal(anNoteKey(x), pgMatch(x), JSON.stringify(x));
  // 对照：模拟本身做得出三件事（不然上面全是空过）
  assert.equal(pgMatch('FAKE SDN. BHD..'), 'fakesdn.bhd');
  assert.equal(pgMatch(`FAKE${cp(9)}. .`), 'fake');
  assert.equal(pgMatch(`FAKE${cp(0xa0)}`), `fake${cp(0xa0)}`);
});

test('svc_auto_topup_tx：48 小时那行逐字（created_at 在 48 小时内；同 Edge 去重窗口 AN_WINDOW_AT）', () => {
  const { body } = FN();
  at1(body, WINDOW_48H);
  assert.equal(count(body, 'interval'), 1, '只有这一个时间窗口');
  // 对照：Edge 的去重窗口是 172800 秒＝48 小时（主控裁定 48 小时就是跟它一样）
  const an = read('supabase/functions/auto-notify/index.ts');
  assert.match(an, /^const AN_WINDOW_AT = 172800;/m);
  assert.equal(172800 / 3600, 48);
});

test('三个函数都只读——整份没有 insert／update／delete／drop／alter／truncate／merge／copy／动态 SQL；不锁人、不碰 lww_guard、其他 svc 函数（Task 16：pending_tx 只读 private.auto_recent）', () => {
  const s = sql().toLowerCase();
  for (const bad of [/\binsert\b/, /\bupdate\b/, /\bdelete\b/, /\bdrop\b/, /\balter\b/, /\btruncate\b/, /\bmerge\b/, /\bcopy\b/,
    /\bexecute\b(?! on function svc\.svc_auto_(?:topup_tx\(uuid, bigint, text\)|cancel_tx\(uuid, bigint, integer\)|pending_tx\(uuid, text, bigint, text\)) to service_role;)/,
    /bot_lock_user/, /lww_guard/, /svc\.svc_bot_/, /svc\.svc_tg_/, /svc\.svc_auto_(?!(?:topup|cancel|pending)_tx\b)/, /\bfor update\b/]) {
    assert.doesNotMatch(s, bad);
  }
  // 对照：真的读到了三个函数（doesNotMatch 不是空过）
  for (const n of ['topup_tx', 'cancel_tx', 'pending_tx']) assert.match(s, new RegExp(`svc\\.svc_auto_${n}\\(`));
});

test('三个函数各自 revoke public／anon／authenticated、grant service_role（各一次，紧接在自己的函数后面）；整份只有这三句 grant', () => {
  const s = sql();
  const create = [`create or replace function ${SIG} `, `create or replace function ${SIG_C} `, `create or replace function ${SIG_P} `];
  SIGS_SHORT.forEach((short, i) => {
    const rv = `revoke all on function ${short} from public, anon, authenticated;`;
    const gr = `grant execute on function ${short} to service_role;`;
    at1(s, rv);
    at1(s, gr);
    const fnAt = at1(s, create[i]);
    const end = s.indexOf('$$;', s.indexOf('$$', fnAt) + 2);
    const next = i + 1 < create.length ? s.indexOf(create[i + 1]) : s.indexOf('notify pgrst');
    assert.ok(fnAt < end && end < s.indexOf(rv) && s.indexOf(rv) < s.indexOf(gr) && s.indexOf(gr) < next, short);
  });
  assert.equal(count(s.toLowerCase(), 'grant '), 3);
  assert.equal(count(s, '$$;'), 3);
});

// ---------- verify-auto-topup.sql ----------
const ITEMS = ['AT0', 'AT1', 'AT2', 'AT3', 'AT4', 'AT5', 'AT6', 'AT7', 'AT8', 'AT9', 'AT10', 'AT11', 'AT12', 'AT13', 'AT14'];
// verify 的一项：从这一项的「total := total + 1;」切到它自己的 exception（('k:' || sqlerrm)）
const verifyItem = (s, k) => {
  const end = at1(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`);
  const start = s.lastIndexOf('total := total + 1;', end);
  assert.ok(start >= 0 && end > start, `切不出 ${k}`);
  return s.slice(start, end);
};
// 预期会报错的呼叫：只认 raise exception（sqlstate P0001）而且讯息里有该有的字
const EXPECT_ERR = (word) => `exception when others then if sqlstate <> 'P0001' or strpos(sqlerrm, '${word}') = 0 then`;
const CALL = 'svc.svc_auto_topup_tx(';

test('verify-auto-topup.sql：整段一个 do 区块、最后 raise exception 让一切撤回；没有 commit', () => {
  const s = verify();
  assert.ok(s.startsWith('do $$ declare '), `开头不对：${s.slice(0, 40)}`);
  assert.match(s, /raise exception 'VERIFY auto-topup: % \/ % PASS。失败: %', pass, total, [^;]*; end \$\$;$/);
  assert.doesNotMatch(s, /\bcommit\b/i);
  assert.equal(count(s, 'total := total + 1;'), ITEMS.length);
});

test('verify-auto-topup.sql：AT0–AT14 各有自己的 exception；没有 when others then null', () => {
  const s = verify();
  for (const k of ITEMS) {
    assert.equal(count(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`), 1, `${k} 没有自己的 exception`);
  }
  assert.doesNotMatch(s, /when others then null/);
});

test('verify-auto-topup.sql：AT0 查三个函数的 definer、stable、search_path 与权限（anon／authenticated 不能叫、service_role 能；Task 16 加两个新函数）', () => {
  const at0 = verifyItem(verify(), 'AT0');
  for (const sig of ['svc.svc_auto_topup_tx(uuid,bigint,text)', 'svc.svc_auto_cancel_tx(uuid,bigint,integer)', 'svc.svc_auto_pending_tx(uuid,text,bigint,text)']) {
    for (const must of [`to_regprocedure('${sig}')`,
      `has_function_privilege('anon', '${sig}', 'execute')`,
      `has_function_privilege('authenticated', '${sig}', 'execute')`,
      `not has_function_privilege('service_role', '${sig}', 'execute')`]) {
      assert.equal(count(at0, must), 1, must);
    }
  }
  assert.equal(count(at0, 'p.prosecdef and p.provolatile = \'s\' and \'search_path=""\' = any(coalesce(p.proconfig, \'{}\'))'), 3);
});

test('verify-auto-topup.sql：AT1 多笔取最新；AT2 走 svc_bot_confirm 确认（auto_mark 补 via）的那笔也找得到；AT3 最新一笔删了 → 回旧的', () => {
  const s = verify();
  const at1x = verifyItem(s, 'AT1');
  assert.ok(at1x.includes(CALL), 'AT1 要叫函数');
  assert.match(at1x, /private\.bot_tx_json\(ua, t2\)/);
  const at2 = verifyItem(s, 'AT2');
  for (const must of ['insert into private.auto_asks (user_id, pending_id, via) values (uc, pc, ', 'insert into private.bot_pending ', 'svc.svc_bot_confirm(tc, pc)', CALL]) {
    assert.ok(at2.includes(must), must);
  }
  // 确认后那笔的 via 真的是 tng（auto_mark 补的），才算测到「确认的也找得到」
  assert.match(at2, /t\.via is distinct from 'tng'/);
  const at3 = verifyItem(s, 'AT3');
  assert.ok(at3.includes(CALL));
  assert.match(at3, /private\.bot_tx_json\(ud, d1\)/);
});

test('verify-auto-topup.sql：AT4 48 小时边界两侧（47 小时 59 分找得到、49 小时找不到）', () => {
  const s = verify();
  at1(s, "interval '47 hours 59 minutes'");
  at1(s, "interval '49 hours'");
  const at4 = verifyItem(s, 'AT4');
  assert.equal(count(at4, CALL), 2);
});

test('verify-auto-topup.sql：AT5 删了的、别人的、别的金额、别的备注、不是 bot 记的、via 不是 tng（含 null）、收入 → 一律 null（各叫一次）；别人自己叫找得到（对照）', () => {
  const at5 = verifyItem(verify(), 'AT5');
  assert.ok(count(at5, CALL) >= 9, `AT5 叫的次数太少：${count(at5, CALL)}`);
  for (const must of ['svc.svc_auto_topup_tx(ub, 5102, ', 'svc.svc_auto_topup_tx(ua, 5102, ', 'svc.svc_auto_topup_tx(ua, 5001, ']) {
    assert.ok(at5.includes(must), must);
  }
  // 测试资料：每一笔只差一个条件（其他条件都对），拿掉那个条件的变异才会红
  const s = verify();
  for (const must of ["(ua, x1, 'expense', 5101, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'tng', true)",
    "(ua, x3, 'expense', 5103, 'auto_tng', d, '假备注', now() - interval '1 hour', now(), 'bot', 'tng', false)",
    "(ua, x4, 'expense', 5104, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'manual', 'tng', false)",
    "(ua, x5, 'expense', 5105, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'applepay', false)",
    "(ua, x6, 'expense', 5106, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', null, false)",
    "(ua, x7, 'income', 5107, 'auto_tng', d, nt, now() - interval '1 hour', now(), 'bot', 'tng', false)"]) {
    at1(s, must);
  }
});

test('verify-auto-topup.sql：AT6 参数不合格（7 种）→ 一律比对 sqlstate 与讯息', () => {
  const at6 = verifyItem(verify(), 'AT6');
  assert.equal(count(at6, `perform ${CALL}`), 7);
  assert.equal(count(at6, EXPECT_ERR('参数')), 7);
});

// ---------- Task 16：svc_auto_cancel_tx（AT7–AT10）、svc_auto_pending_tx（AT11–AT12） ----------
const CALL_C = 'svc.svc_auto_cancel_tx(';
const CALL_P = 'svc.svc_auto_pending_tx(';

test('verify-auto-topup.sql：AT7 商家取消不看备注（两笔不同备注 → 回最新那笔）；只差一个条件（不是 bot 记的、via applepay／null、收入、别的金额）→ null', () => {
  const s = verify();
  const at7 = verifyItem(s, 'AT7');
  assert.equal(count(at7, `${CALL_C}uf, 6000, 172800)`), 1);
  assert.equal(count(at7, 'private.bot_tx_json(uf, c2)'), 1);
  for (const amt of [6700, 6800, 6900, 7000, 5999]) assert.equal(count(at7, `${CALL_C}uf, ${amt}, 172800)`), 1, String(amt));
  for (const must of ["(uf, c1, 'expense', 6000, 'auto_tng', d, kt, now() - interval '3 hours', now(), 'bot', 'tng', false)",
    "(uf, c2, 'expense', 6000, 'auto_tng', d, '假商家乙', now() - interval '1 hour', now(), 'bot', 'tng', false)",
    "(uf, c9, 'expense', 6700, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'manual', 'tng', false)",
    "(uf, c10, 'expense', 6800, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'applepay', false)",
    "(uf, c11, 'expense', 6900, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', null, false)",
    "(uf, c12, 'income', 7000, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', false)"]) {
    at1(s, must);
  }
});

test('verify-auto-topup.sql：AT8 商家取消的时间窗两侧——600 秒（9 分钟前找得到、11 分钟前与 1 小时前找不到）、172800 秒（11 分钟前、47 小时 59 分前找得到，49 小时前找不到）', () => {
  const s = verify();
  const at8 = verifyItem(s, 'AT8');
  for (const args of ['uf, 6100, 600)', 'uf, 6200, 600)', 'uf, 6200, 172800)', 'uf, 6300, 172800)', 'uf, 6400, 172800)', 'uf, 6000, 600)']) {
    assert.equal(count(at8, CALL_C + args), 1, args);
  }
  for (const must of ["(uf, c3, 'expense', 6100, 'auto_tng', d, kt, now() - interval '9 minutes',",
    "(uf, c4, 'expense', 6200, 'auto_tng', d, kt, now() - interval '11 minutes',",
    "(uf, c5, 'expense', 6300, 'auto_tng', d, kt, now() - interval '2879 minutes',",
    "(uf, c6, 'expense', 6400, 'auto_tng', d, kt, now() - interval '2940 minutes',"]) {
    at1(s, must);
  }
});

test('verify-auto-topup.sql：AT9 删了的、别人的 → null（对照：别人自己叫找得到）；同一个时间的两笔取 id 大的（cancel_tx 与 topup_tx 都查；先确认两笔时间真的相同）', () => {
  const s = verify();
  const at9 = verifyItem(s, 'AT9');
  for (const must of [`${CALL_C}uf, 6500, 172800)`, `${CALL_C}uf, 6600, 172800)`, `${CALL_C}ug, 6600, 172800)`, `${CALL_C}uj, 7100, 172800)`,
    'svc.svc_auto_topup_tx(uj, 7200, nt)', 'c14::text', 's2::text', 'is distinct from (select t.created_at']) {
    assert.equal(count(at9, must), 1, must);
  }
  for (const must of ["(uf, c7, 'expense', 6500, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', true)",
    "(uj, c13, 'expense', 7100,", "(uj, c14, 'expense', 7100,", "(uj, s1, 'expense', 7200,", "(uj, s2, 'expense', 7200,"]) {
    at1(s, must);
  }
  // 同时间那两笔：要回的那笔 id 比较大
  at1(s, "c13 uuid := '00000000-0000-4000-8000-000000000e73';");
  at1(s, "c14 uuid := '00000000-0000-4000-8000-000000000e74';");
  at1(s, "s1 uuid := '00000000-0000-4000-8000-000000000e75';");
  at1(s, "s2 uuid := '00000000-0000-4000-8000-000000000e76';");
});

test('verify-auto-topup.sql：AT10 商家取消参数不合格（7 种：user／金额 null、金额 0、超过上限、秒数 null、0、172801）→ 一律比对 sqlstate 与讯息', () => {
  const at10 = verifyItem(verify(), 'AT10');
  assert.equal(count(at10, `perform ${CALL_C}`), 7);
  assert.equal(count(at10, EXPECT_ERR('参数')), 7);
  for (const must of [`${CALL_C}uf, 6000, 0)`, `${CALL_C}uf, 6000, 172801)`, `${CALL_C}uf, 6000, null)`]) assert.equal(count(at10, must), 1, must);
});

test('verify-auto-topup.sql：AT11 待商家接收——记号和账都有 → 那笔（多笔取最新、同时间取 id 大的）；只有记号、只有账、记号超过 48 小时、账删了、别人的账、别人的记号、别的备注、账超过 48 小时、不是 bot 记的 → null（各有对照）', () => {
  const s = verify();
  const at11 = verifyItem(s, 'AT11');
  assert.ok(count(at11, CALL_P) >= 16, `AT11 叫的次数太少：${count(at11, CALL_P)}`);
  for (const must of [`${CALL_P}uh, 'fake-k-both', 8000, kt)`, `${CALL_P}uh, 'fake-k-only', 8100, kt)`, `${CALL_P}uh, 'fake-k-none', 8200, kt)`,
    `${CALL_P}uh, 'fake-k-both', 8200, kt)`, `${CALL_P}uh, 'fake-k-old', 8300, kt)`, `${CALL_P}uh, 'fake-k-ui', 8600, kt)`,
    `${CALL_P}ui, 'fake-k-ui', 8500, kt)`, `${CALL_P}uh, 'fake-k-both', 9000, kt)`, 'private.bot_tx_json(uh, p2)', 'p12::text']) {
    assert.equal(count(at11, must), 1, must);
  }
  for (const must of ["(uh, 'fake-k-both', now() - interval '1 hour')", "(uh, 'fake-k-only', now() - interval '1 hour')",
    "(uh, 'fake-k-old', now() - interval '2940 minutes')", "(ui, 'fake-k-ui', now() - interval '1 hour')",
    "(uh, p5, 'expense', 8400, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', true)",
    "(uh, p8, 'expense', 8700, 'auto_tng', d, '假商家乙', now() - interval '1 hour', now(), 'bot', 'tng', false)",
    "(uh, p9, 'expense', 8800, 'auto_tng', d, kt, now() - interval '2940 minutes', now(), 'bot', 'tng', false)"]) {
    at1(s, must);
  }
  // 'fake-k-none' 真的没登记（「只有账」那项才测得到「少看记号」）
  assert.equal(count(s, "'fake-k-none'"), 1);
});

test('verify-auto-topup.sql：AT12 待商家接收参数不合格（10 种：user／hash null、hash 空的、129 字、金额 null、0、超过上限、备注 null、空的、501 字）→ 一律比对 sqlstate 与讯息', () => {
  const at12 = verifyItem(verify(), 'AT12');
  assert.equal(count(at12, `perform ${CALL_P}`), 10);
  assert.equal(count(at12, EXPECT_ERR('参数')), 10);
});

test('verify-auto-topup.sql：AT13 商家取消——最新一笔（1 小时前）删了、旧一笔（3 小时前）还在 → 回旧的那笔（照 AT3 的写法；修正 M-5）', () => {
  const s = verify();
  const at13 = verifyItem(s, 'AT13');
  assert.equal(count(at13, `${CALL_C}uf, 7300, 172800)`), 1);
  assert.equal(count(at13, 'private.bot_tx_json(uf, c15)'), 1);
  assert.equal(count(at13, 'c15::text'), 1);
  for (const must of ["(uf, c15, 'expense', 7300, 'auto_tng', d, kt, now() - interval '3 hours', now(), 'bot', 'tng', false)",
    "(uf, c16, 'expense', 7300, 'auto_tng', d, kt, now() - interval '1 hour', now(), 'bot', 'tng', true)",
    "c15 uuid := '00000000-0000-4000-8000-000000000e77';", "c16 uuid := '00000000-0000-4000-8000-000000000e78';"]) {
    at1(s, must);
  }
});

test('verify-auto-topup.sql：AT14 待商家接收对账名（Task 16f，用户 12-20 答 U8）——账「FAKE SDN. BHD.」：p_note「fake sdn. bhd」「FAKE SDN. BHD」找到、「FAKE SDN BHD」（中间没点）找不到、「..」「 . 」（比对式空的）→ null（对照账：同人、同金额、有记号、备注「.」）；账「fake  sdn.bhd..」（小写多空格）、账里有 tab／CR／LF → 标准写法找得到；p_note 有不换行空格、非 ASCII 大写（不会被拿掉）→ null（整段审核 M1）', () => {
  const s = verify();
  const at14 = verifyItem(s, 'AT14');
  for (const must of [
    `${CALL_P}uh, 'fake-k-both', 9500, 'fake sdn. bhd')`, `${CALL_P}uh, 'fake-k-both', 9500, 'FAKE SDN. BHD')`,
    `${CALL_P}uh, 'fake-k-both', 9500, 'FAKE SDN BHD')`, `${CALL_P}uh, 'fake-k-both', 9500, '..')`, `${CALL_P}uh, 'fake-k-both', 9500, ' . ')`,
    `${CALL_P}uh, 'fake-k-both', 9600, 'FAKE SDN. BHD.')`, `${CALL_P}uh, 'fake-k-both', 9700, 'FAKE SDN. BHD.')`,
    'private.bot_tx_json(uh, q1)', 'q3::text', 'q4::text']) {
    assert.equal(count(at14, must), 1, must);
  }
  assert.equal(count(at14, 'q1::text'), 2, '小写没结尾点、大写少结尾点，两次都要回 q1');
  // 整段审核 M1：在真 Postgres 上证明「不该拿的没拿」——不换行空格 chr(160)、非 ASCII 大写（带重音的 E）chr(201) 不会被比对式拿掉，
  // 所以跟 q1「FAKE SDN. BHD.」对不上（拿掉的话就会变成 fakesdn.bhd、找到 q1）
  for (const must of [`${CALL_P}uh, 'fake-k-both', 9500, 'FAKE' || chr(160) || 'SDN. BHD.') is not null`,
    `${CALL_P}uh, 'fake-k-both', 9500, 'FAKE' || chr(201) || 'SDN. BHD.') is not null`]) {
    assert.equal(count(at14, must), 1, must);
  }
  assert.equal(count(at14, CALL_P), 9);
  // 资料先确认准备好了（q1 真的是「FAKE SDN. BHD.」（整段审核 M4）、对照账真的是「.」、多空格真的有两个空格、tab／CR／LF 真的在账里），
  // 不然「找不到／找得到」可能是空过
  for (const must of ["t.id = q1 and t.note = 'FAKE SDN. BHD.'", "t.id = q2 and t.note = '.'", "strpos(t.note, chr(9)) > 0", "strpos(t.note, chr(10)) > 0", "strpos(t.note, chr(13)) > 0"]) {
    assert.equal(count(at14, must), 1, must);
  }
  for (const must of ["(uh, q1, 'expense', 9500, 'auto_tng', d, 'FAKE SDN. BHD.', now() - interval '1 hour', now(), 'bot', 'tng', false)",
    "(uh, q2, 'expense', 9500, 'auto_tng', d, '.', now() - interval '1 hour', now(), 'bot', 'tng', false)",
    "(uh, q4, 'expense', 9700, 'auto_tng', d, 'FAKE' || chr(9) || 'SDN.' || chr(13) || chr(10) || 'BHD.', now() - interval '1 hour', now(), 'bot', 'tng', false)",
    "q1 uuid := '00000000-0000-4000-8000-000000000e94';", "q2 uuid := '00000000-0000-4000-8000-000000000e95';",
    "q3 uuid := '00000000-0000-4000-8000-000000000e96';", "q4 uuid := '00000000-0000-4000-8000-000000000e97';"]) {
    at1(s, must);
  }
  // 多空格那笔：verify() 会把连续空白压成一个，这里用只去注释的原文找
  at1(stripChecked(VERIFY_PATH), "(uh, q3, 'expense', 9600, 'auto_tng', d, 'fake  sdn.bhd..', now() - interval '1 hour', now(), 'bot', 'tng', false)");
  at1(stripChecked(VERIFY_PATH), "strpos(t.note, '  ') > 0");
  // 金额避开 AT11 用过的（8000–9100）：9500 只有 q1、q2 两笔，9600、9700 各一笔
  assert.equal(count(s, "'expense', 9500,"), 2);
  assert.equal(count(s, "'expense', 9600,"), 1);
  assert.equal(count(s, "'expense', 9700,"), 1);
});

test('verify-auto-topup.sql：测试用户一律 …000000000e0x 的假 id、邮箱一律 @test.invalid', () => {
  const s = verify();
  const emails = s.match(/'[^']*@[^']*'/g) ?? [];
  assert.ok(emails.length >= 5, `邮箱太少：${emails.length}`);
  for (const e of emails) assert.match(e, /@test\.invalid'$/, e);
  const ids = s.match(/'00000000-0000-4000-8000-[0-9a-f]{12}'/g) ?? [];
  assert.ok(ids.length >= 5, `测试 id 太少：${ids.length}`);
  for (const id of ids) assert.match(id, /^'00000000-0000-4000-8000-000000000e\d{2}'$/, id);
});
