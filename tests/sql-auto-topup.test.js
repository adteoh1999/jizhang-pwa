// 第二批 Task 13（用户答第 7 题）：supabase/sql/10-auto-topup.sql、verify-auto-topup.sql 的形状测试。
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
const SELECT = 'return (select private.bot_tx_json(p_user, t.id) from public.transactions t where '
  + `${COND.user} and ${COND.source} and ${COND.via} and ${COND.kind} and ${COND.deleted} `
  + `and ${COND.amount} and ${COND.note} and ${WINDOW_48H} order by t.created_at desc limit 1);`;

// ---------- 档案外框 ----------
test('10-auto-topup.sql：开头 begin; 接着 3 秒拿不到锁就放弃；结尾 notify pgrst 再 commit;（各只有一次）——少了 notify，PostgREST 认不到新函数、rpc 回 404', () => {
  const s = sql();
  assert.ok(s.startsWith("begin; set local lock_timeout = '3s';"), `开头不对：${s.slice(0, 60)}`);
  assert.ok(s.endsWith("notify pgrst, 'reload schema'; commit;"), `结尾不对：${s.slice(-60)}`);
  assert.equal(count(s, 'begin;'), 1);
  assert.equal(count(s, 'commit;'), 1);
  assert.equal(count(s, 'notify pgrst'), 1);
});

test('10-auto-topup.sql：档头注释写用途、用法、前提（01、02、04）、跑完用 verify-auto-topup.sql、部署顺序（SQL → telegram-bot → auto-notify）', () => {
  const raw = read(SQL_PATH);
  const head = raw.slice(0, raw.indexOf('\nbegin;'));
  assert.ok(head.length > 0 && raw.indexOf('\nbegin;') > 0, '找不到 begin; 之前的档头');
  assert.ok(head.startsWith('-- 记账 App · 10 '), head.slice(0, 40));
  for (const must of ['话费', '用法：', 'supabase/sql/10-auto-topup.sql', '可以重复执行', '前提：', '01-tables.sql', '02-private.sql', '04-auto.sql',
    'verify-auto-topup.sql', 'telegram-bot', 'auto-notify', '只读', 'service_role']) {
    assert.ok(head.includes(must), `档头缺「${must}」`);
  }
  // 部署顺序：telegram-bot 在 auto-notify 前面（不然［不用］按钮 k: 会被还不认得的 telegram-bot 当成过期）
  const order = head.slice(head.indexOf('顺序'));
  assert.ok(head.indexOf('顺序') > 0 && order.indexOf('telegram-bot') >= 0 && order.indexOf('telegram-bot') < order.indexOf('auto-notify'), '部署顺序要写 telegram-bot 在 auto-notify 前面');
});

test('10-auto-topup.sql：只建一个函数 svc.svc_auto_topup_tx（表头逐字：plpgsql、stable、definer、search_path 空）；不建表、触发器、policy、索引', () => {
  const s = sql().toLowerCase();
  const fns = [...s.matchAll(/create (?:or replace )?function ([\w.]+)\(/g)].map((m) => m[1]);
  assert.deepEqual(fns, ['svc.svc_auto_topup_tx']);
  const { head } = FN();
  assert.equal(head, `create or replace function ${SIG} language plpgsql stable security definer set search_path = '' as `);
  assert.doesNotMatch(s, /\bcreate (?:or replace )?(?:table|trigger|policy|index|view|type|schema|sequence)\b/);
});

// ---------- 函数体 ----------
test('svc_auto_topup_tx：先检查参数（null、金额 1–9999999999、备注 1–500 字，不合格 raise「参数不合格」）→ 才查', () => {
  const { body } = FN();
  inOrder(body, [PARAM_CHECK, SELECT]);
  assert.match(body, /^ begin if /);
  assert.match(body, / end; $/);
});

test('svc_auto_topup_tx：条件逐字——这个人的、source bot、via tng、支出、没删、金额相同、备注相同；回传 private.bot_tx_json、最新一笔；找不到＝null', () => {
  const { body } = FN();
  at1(body, SELECT);
  for (const [k, c] of Object.entries(COND)) assert.equal(count(body, c), 1, `${k}：${c}`);
  at1(body, 'private.bot_tx_json(p_user, t.id)');
  at1(body, 'order by t.created_at desc limit 1');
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

test('svc_auto_topup_tx：只读——整份没有 insert／update／delete／drop／alter／truncate／merge／copy／动态 SQL；不锁人、不碰 lww_guard、其他 svc 函数', () => {
  const s = sql().toLowerCase();
  for (const bad of [/\binsert\b/, /\bupdate\b/, /\bdelete\b/, /\bdrop\b/, /\balter\b/, /\btruncate\b/, /\bmerge\b/, /\bcopy\b/,
    /\bexecute\b(?! on function svc\.svc_auto_topup_tx\(uuid, bigint, text\) to service_role;)/, /bot_lock_user/, /lww_guard/, /svc\.svc_bot_/, /svc\.svc_tg_/, /svc\.svc_auto_(?!topup_tx\b)/]) {
    assert.doesNotMatch(s, bad);
  }
  // 对照：真的读到了函数（doesNotMatch 不是空过）
  assert.match(s, /svc\.svc_auto_topup_tx/);
});

test('svc_auto_topup_tx：revoke public／anon／authenticated、grant service_role（各一次）；整份只有这一句 grant', () => {
  const s = sql();
  at1(s, 'revoke all on function svc.svc_auto_topup_tx(uuid, bigint, text) from public, anon, authenticated;');
  at1(s, 'grant execute on function svc.svc_auto_topup_tx(uuid, bigint, text) to service_role;');
  assert.equal(count(s.toLowerCase(), 'grant '), 1);
  inOrder(s, ['$$;', 'revoke all on function svc.svc_auto_topup_tx', 'grant execute on function svc.svc_auto_topup_tx', 'notify pgrst']);
});

// ---------- verify-auto-topup.sql ----------
const ITEMS = ['AT0', 'AT1', 'AT2', 'AT3', 'AT4', 'AT5', 'AT6'];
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

test('verify-auto-topup.sql：AT0–AT6 各有自己的 exception；没有 when others then null', () => {
  const s = verify();
  for (const k of ITEMS) {
    assert.equal(count(s, `fails := array_append(fails, ('${k}:' || sqlerrm))`), 1, `${k} 没有自己的 exception`);
  }
  assert.doesNotMatch(s, /when others then null/);
});

test('verify-auto-topup.sql：AT0 查函数的 definer、stable、search_path 与权限（anon／authenticated 不能叫、service_role 能）', () => {
  const at0 = verifyItem(verify(), 'AT0');
  const sig = 'svc.svc_auto_topup_tx(uuid,bigint,text)';
  for (const must of [`to_regprocedure('${sig}')`, 'p.prosecdef', "p.provolatile = 's'", `'search_path=""'`,
    `has_function_privilege('anon', '${sig}', 'execute')`,
    `has_function_privilege('authenticated', '${sig}', 'execute')`,
    `not has_function_privilege('service_role', '${sig}', 'execute')`]) {
    assert.ok(at0.includes(must), must);
  }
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

test('verify-auto-topup.sql：测试用户一律 …000000000e0x 的假 id、邮箱一律 @test.invalid', () => {
  const s = verify();
  const emails = s.match(/'[^']*@[^']*'/g) ?? [];
  assert.ok(emails.length >= 5, `邮箱太少：${emails.length}`);
  for (const e of emails) assert.match(e, /@test\.invalid'$/, e);
  const ids = s.match(/'00000000-0000-4000-8000-[0-9a-f]{12}'/g) ?? [];
  assert.ok(ids.length >= 5, `测试 id 太少：${ids.length}`);
  for (const id of ids) assert.match(id, /^'00000000-0000-4000-8000-000000000e\d{2}'$/, id);
});
