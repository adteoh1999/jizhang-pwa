// 间距量测（v5.3）：量「看得见的边」到「看得见的边」。量法：把那个东西藏起来，前后各拍一张，差在哪里就是它看得见的边。
//   node scripts/radius-audit/gaps.mjs [--tmp=<暂存资料夹>] [--md=<表存哪里>] [--all]（--all＝过的也印）
// 先量一页自己写的、间距已经知道的小页（校准），量得准才量 App。跟目标差 1 以内算过；有不过、有量不到 → exit 1。
// 目标照设计档 sizes.json 的 gaps（440 宽、字 17px）。Pocket 的写在这里，其他页的在 gaps-app.mjs（v5.4）。改了 css 里的间距就跑一次；只跑一部分：--only=pocket、--only=app、--at=home,stats。只连 127.0.0.1。
import { writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { launch, serve, REPO, sleep } from './cdp.mjs';
import { FAKE_NOW, ENV_INIT, FAKE_TG_SDK, backendMocks, seed } from './env.mjs';
import { SCENARIOS, PAGE_HELPERS } from './screens.mjs';
import { helper } from './app.mjs';
import { APP_SCENES, APP_ROWS, APP_CATS } from './gaps-app.mjs';

const W = 440;
const H = 1700; // 够高：里面整页不用捲，下面那截淡出也盖不到要量的
const DPR = 3;
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

/** PNG（8 位、RGB／RGBA、不交错，Chrome 截图就是这种）→ { w, h, ch, px }。 */
function decode(buf) {
  let at = 8;
  let w; let h; let ch;
  const parts = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      ch = { 2: 3, 6: 4 }[data[9]];
      if (data[8] !== 8 || !ch || data[12]) throw new Error('不认得这种 PNG');
    } else if (type === 'IDAT') parts.push(data);
    at += len + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const row = w * ch;
  const px = Buffer.alloc(row * h);
  for (let y = 0; y < h; y += 1) {
    const f = raw[y * (row + 1)];
    for (let i = 0; i < row; i += 1) {
      const a = i >= ch ? px[y * row + i - ch] : 0;
      const b = y ? px[(y - 1) * row + i] : 0;
      const c = y && i >= ch ? px[(y - 1) * row + i - ch] : 0;
      let add = 0;
      if (f === 1) add = a;
      else if (f === 2) add = b;
      else if (f === 3) add = (a + b) >> 1;
      else if (f === 4) { const p = a + b - c; const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]; add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * row + i] = raw[y * (row + 1) + 1 + i] + add;
    }
  }
  return { w, h, ch, px };
}

/** 两张差在哪里 → { l, t, r, b }（点）；一样 → null。差 8（满分 255）以上就算：很淡的底也要量得到；字边的反锯齿最多让量到的大 1/3 点。 */
function changed(A, B, clip) {
  let l = Infinity; let t = Infinity; let r = -1; let b = -1;
  for (let i = 0; i < A.w * A.h; i += 1) {
    if (![0, 1, 2].some((k) => Math.abs(A.px[i * A.ch + k] - B.px[i * B.ch + k]) >= 8)) continue;
    const x = i % A.w;
    const y = (i - x) / A.w;
    l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1);
  }
  return r < 0 ? null : { l: clip.x + l / DPR, t: clip.y + t / DPR, r: clip.x + r / DPR, b: clip.y + b / DPR };
}

// 影子不算边；动画、过渡全部关掉；欢迎页斜的示范卡放正才量
const STILL = '*, *::before, *::after { box-shadow: none !important; transition: none !important; animation: none !important; } .__gap-hide, .__gap-hide * { visibility: hidden !important; } .__gap-peek::before, .__gap-peek::after { visibility: hidden !important; } .__gap-ink, .__gap-ink * { color: transparent !important; } .wl-card, .wl-tx { transform: none !important; }';

/** 看得见的边。what：选择器；{ s, at, peek }：第几个；peek＝只藏它的 ::before／::after；ink＝只藏它里面的字（底色留着）。 */
async function edges(b, what) {
  const { s, at = 0, last = false, peek = false, ink = false, box: rect = false, text = false } = typeof what === 'string' ? { s: what } : what;
  const q = `[...document.querySelectorAll(${JSON.stringify(s)})].filter((e) => e.getClientRects().length).at(${last ? -1 : at})`;
  const box = await b.run(`(() => { const e = ${q}; if (!e) return null; const g = document.createRange(); g.selectNodeContents(e); const r = (${text} ? g : e).getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; })()`);
  if (box && (rect || text)) return { l: box.x, t: box.y, r: box.x + box.width, b: box.y + box.height };
  if (!box) throw new Error(`找不到 ${s} 第 ${at + 1} 个`);
  // 只看它自己的框（多 1）：藏起一个有圆角裁切的东西，旁边的字会换一种反锯齿画法，差一点点，不能算进来
  const x = Math.max(0, Math.floor(box.x) - 1);
  const y = Math.max(0, Math.floor(box.y) - 1);
  const clip = { x, y, width: Math.min(W - x, Math.ceil(box.x + box.width) + 1 - x), height: Math.ceil(box.y + box.height) + (peek ? 60 : 1) - y };
  const shot = async () => decode(Buffer.from((await b.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })).data, 'base64'));
  const cls = peek ? '__gap-peek' : ink ? '__gap-ink' : '__gap-hide';
  const before = await shot();
  await b.run(`(() => { ${q}.classList.add('${cls}'); })()`);
  const after = await shot();
  await b.run(`(() => { document.querySelector('.${cls}').classList.remove('${cls}'); })()`);
  const e = changed(before, after, clip);
  if (!e) throw new Error(`藏起来没有差别：${s}`);
  return e;
}

/** 一条：[名称, 目标, 上面（左边）那个, 下面（右边）那个, 方向]。方向：y 下→上、x 右→左、top／bottom／left／right 是「外面的框」到「里面的东西」。 */
async function gap(b, [name, want, a, c, dir = 'y'], seen = new Map()) {
  const at = async (what) => { const k = JSON.stringify(what); if (!seen.has(k)) seen.set(k, what === 'page' ? { l: 0, t: 0, r: W, b: H } : await edges(b, what)); return seen.get(k); }; // 同一个东西只量一次
  const A = await at(a);
  const C = await at(c);
  const got = { y: C.t - A.b, x: C.l - A.r, top: C.t - A.t, bottom: A.b - C.b, left: C.l - A.l, right: A.r - C.r }[dir];
  return { name, want, got: Math.round(got * 10) / 10, ok: Math.abs(got - want) <= 1.05 }; // 0.05：dpr 3 的一格是 0.33，刚好差 1 的不要因为小数被挡
}

// ---------- 校准 ----------
// 方块的框比看得见的大（padding 里是透明的）、颜色很淡、有影子：量到的都要是看得见那块
const CAL = `<div style="position:absolute;left:16px;top:20px;width:300px;height:90px;background:#e4ff54;box-shadow:0 0 20px #000" id="a"><i id="b" style="position:absolute;left:14px;top:3px;padding:10px;width:40px;height:30px;background:#282828 content-box"></i></div>
<div id="c" style="position:absolute;left:20px;top:118.5px;width:200px;padding:3.5px 0;height:8px;background:#e6e8db content-box"></div>
<div id="d" style="position:absolute;left:20px;top:150px;font:400 100px/200px sans-serif"><span style="display:inline-block;width:30px;height:30px;border-radius:50%;background:#282828;vertical-align:top;margin-top:12px"></span></div>`;
const CAL_GAPS = [
  ['页边', 16, 'page', '#a', 'left'], ['框 → 里面的方块（左）', 24, '#a', '#b', 'left'], ['框 → 里面的方块（上）', 13, '#a', '#b', 'top'],
  ['框 → 里面的方块（下）', 47, '#a', '#b', 'bottom'], ['框 → 很淡的一条', 12, '#a', '#c'], ['很淡的一条 → 圆', 32, '#c', '#d'],
];

// ---------- 假资料（今天＝2026-12-18，env.mjs） ----------
const id = (n) => `aaaaaaaa-0000-4000-8000-0000000001${n}`;
const person = (no, name, by) => ({ no, slot: no - 1, name, me: no === 1, owner: no === 1, left: false, spent: by ? Object.values(by).reduce((x, y) => x + y, 0) : null, by: by ?? null });
const month = { from: null, mode: 'month', starts: null, ends: null };
const row = (n, date, no, amount_minor, note, cat_name, cat_icon) => ({ id: `aaaaaaaa-0000-4000-9000-0000000001${n}`, no, amount_minor, note, occurred_on: date, created_at: `${date}T01:00:00.000001+00:00`, cat_name, cat_icon, mark: null });
const pocket = (n, name, limit_minor, rules, members) => ({ id: id(n), name, limit_minor, owner: true, invite: null, rules: rules.map((r) => ({ ...r, limit_minor })), members });
const LIST = [
  pocket(11, '示例车子', 60000, [month], [person(1, '甲')]),
  pocket(12, '示例旅行', 150000, [{ from: null, mode: 'custom', starts: '2026-12-10', ends: '2026-12-14' }], [person(1, '甲'), person(2, '乙', { '2026-12-10': 7600 })]),
  pocket(13, '示例家庭', 300000, [month], [person(1, '甲'), person(2, '乙', { '2026-12': 16040, '2026-11': 900 }), person(3, '丙', { '2026-12': 7400 })]),
];
const ROWS = {
  [id(11)]: [],
  [id(12)]: [row(21, '2026-12-14', 2, 7600, '午餐', '餐饮', 'food')],
  [id(13)]: [row(31, '2026-12-18', 2, 8640, '超市采购', '购物', 'shopping'), row(32, '2026-12-17', 3, 7400, '晚餐', '餐饮', 'food'), row(33, '2026-12-17', 2, 7400, '电费', '账单', 'bills')],
};
const MINE = [[13, '2026-12-18', 6000, 'transport', '加油'], [13, '2026-12-17', 80000, 'bills', '房租'], [12, '2026-12-14', 3840, 'transport', '过路费'], [11, '2026-12-18', 6000, 'transport', '加油'], [11, '2026-12-12', 16830, 'transport', '换机油']];

// ---------- 要量的 ----------
const F = '.pk-root .pk-stack > .is-front ';
const IN = '.pk-page ';
const card = (at, f, more = []) => [
  [`${at}卡里：上（头像那排）`, 24, `${f.trim()}`, `${f}.pkc-heads`, 'top'],
  [`${at}卡里：左（图示）`, 24, `${f.trim()}`, `${f}.pkc-id svg`, 'left'],
  [`${at}卡里：左（花了）`, 24, `${f.trim()}`, `${f}.pkc-sub`, 'left'],
  [`${at}卡里：左（还有）`, 24, `${f.trim()}`, `${f}.pkc-word > b`, 'left'],
  [`${at}卡里：右（头像那排）`, 24, `${f.trim()}`, `${f}.pkc-heads`, 'right'],
  [`${at}卡里：右（额度）`, 24, `${f.trim()}`, `${f}.pkc-sub`, 'right'],
  [`${at}卡里：下（花了）`, 24, `${f.trim()}`, `${f}.pkc-sub`, 'bottom'],
  [`${at}头像那排 → 还有`, 20, `${f}.pkc-heads`, `${f}.pkc-word > b`],
  [`${at}还有 → 大金额`, 8, `${f}.pkc-word > b`, `${f}.pkc-num > b`],
  [`${at}大金额（不算逗号）→ 横条`, 16, `${f}.pkc-num > b`, `${f}.pkc-bar`],
  [`${at}横条 → 花了`, 8, `${f}.pkc-bar`, `${f}.pkc-sub`],
  [`${at}图示 → 名字`, 12, `${f}.pkc-id svg`, `${f}.pkc-id b`, 'x'],
  ...more,
];
const LISTED = [
  ['页边：卡', 16, 'page', F.trim(), 'left'], ['页边：记一笔', 16, 'page', '.pk-root .home-add', 'left'],
  ['页边：标题', 20, 'page', '.pk-recent .pk-h h3', 'left'], ['页边：列的头像', 20, 'page', '.pk-recent .pk-av', 'left'], ['页边：列的金额', 20, 'page', '.pk-recent .pkl-a', 'right'],
  ['卡片｜Pocket → 第一条', 16, '.pk-seg', '.pk-root .pk-stack > .is-strip'],
  ['一条的字：上', 20, '.pk-root .pk-stack > .is-strip', '.pk-root .pk-stack > .is-strip .pkc-strip > b', 'top'],
  ['一条的字：下（到下一条）', 20, '.pk-root .pk-stack > .is-strip .pkc-strip > b', { s: '.pk-root .pk-stack > .is-strip', at: 1 }],
  ['底边 → 记一笔', 20, { s: '.pk-root .home-card-wrap', peek: true }, '.pk-root .home-add'],
  ['记一笔 → 最近（区跟区）', 32, '.pk-root .home-add', '.pk-recent .pk-h h3'],
  ['最近 → 第一行头像', 16, '.pk-recent .pk-h h3', '.pk-recent .pk-av'],
  ['一行跟一行（头像到头像）', 16, '.pk-recent .pk-av', { s: '.pk-recent .pk-av', at: 1 }],
  ['细线：上面那个头像 → 线', 8, '.pk-recent .pk-av', { s: '.pk-recent .pkl', at: 1, peek: true }],
  ['头像 → 字', 12, '.pk-recent .pk-av', '.pk-recent .pkl-t', 'x'],
  ['名字 → 小字', 8, '.pk-recent .pkl-t', '.pk-recent .pkl-s'],
];
const MONTHLY = [
  ['日期（一行）→ 卡', 24, `${IN}.month-switch-title`, `${IN}.pkc`],
  ['卡 → 谁花了多少（区跟区）', 32, `${IN}.pkc`, `${IN}.pk-sec h3`],
  ['谁花了多少 → 第一行头像', 16, `${IN}.pk-sec h3`, `${IN}.pk-who .pk-av`],
  ['邀请 → 第一行', 8, `${IN}.pk-inv`, `${IN}.pk-who .pk-av`],
  ['一个人跟一个人（头像到头像）', 16, `${IN}.pk-who .pk-av`, { s: `${IN}.pk-who .pk-av`, at: 1 }],
  ['头像 → 名字', 12, `${IN}.pk-who .pk-av`, `${IN}.pkw-n`, 'x'],
  ['名字 → 横条', 8, `${IN}.pkw-n`, `${IN}.pkw-bar`],
  ['最后一个人 → 明细（区跟区）', 32, { s: `${IN}.pk-who .pk-av`, at: 2 }, { s: `${IN}.pk-sec h3`, at: 1 }],
  ['明细 → 日期小字', 12, { s: `${IN}.pk-sec h3`, at: 1 }, `${IN}.pkd-h > :first-child`],
  ['日期小字 → 第一笔', 8, `${IN}.pkd-h > :first-child`, `${IN}.pk-ic`],
  ['一笔跟一笔（圆到圆）', 16, `${IN}.pk-ic`, { s: `${IN}.pk-ic`, at: 1 }],
  ['圆 → 字', 12, `${IN}.pk-ic`, `${IN}.pkl-t`, 'x'],
  ['名目 → 小字', 8, `${IN}.pkl-t`, `${IN}.pkl-s`],
  ['天跟天', 24, { s: `${IN}.pk-ic`, at: 1 }, { s: `${IN}.pkd-h > :first-child`, at: 1 }],
];
const ENDED = [
  ['日期（两行）→ 卡', 16, `${IN}.pk-period-sub`, `${IN}.pkc`],
  ['卡 → 开始新的一期', 16, `${IN}.pkc`, `${IN}.pk-invite > button`],
  ['开始新的一期 → 谁花了多少（区跟区）', 32, `${IN}.pk-invite > button`, `${IN}.pk-sec h3`],
];
const SOLO = [
  ['卡 → 邀请朋友', 16, `${IN}.pkc`, `${IN}.pk-invite > button`],
  ['邀请朋友 → 明细（区跟区）', 32, `${IN}.pk-invite > button`, `${IN}.pk-sec h3`],
];

// ---------- 开画面、量 ----------
const PORT = 8261;
const base = `http://127.0.0.1:${PORT}/`;

/** 开一个浏览器做完 fn，页面有错误就丢出来。 */
async function browser(port, label, fn) {
  const b = await launch({ port, allowPorts: [PORT], label });
  try {
    await b.viewport(W, H, { dpr: DPR });
    await fn(b);
    if (b.all.consoleErrors.length || b.all.blocked.length) throw new Error(`页面有错误（${label}）：${[...b.all.consoleErrors, ...b.all.blocked].join('；')}`);
  } finally { await b.close(); }
}
async function start(b, withData, ...inits) { // withData null：还没登录（欢迎页、邮箱登录），不放假资料
  for (const x of [FAKE_NOW, ENV_INIT(true), ...inits, "document.addEventListener('readystatechange', () => { document.documentElement.style.fontSize = '17px'; });"]) await b.addInit(x);
  await b.media({ motion: 'reduce' });
  if (withData !== null) await seed(b, base, { withData });
}
/** 量一个画面 → 表里的几行。 */
async function measure(b, scene, gaps, within = 'body') {
  // 金额不算逗号：拿掉再量（字宽变了，高低不变）；Pocket 只有大金额不算（within）。输入框不留选取的底色
  await b.run(`(() => { if (!document.getElementById('__gap')) { const s = document.createElement('style'); s.id = '__gap'; s.textContent = ${JSON.stringify(STILL)}; document.head.append(s); } document.activeElement?.blur(); for (const box of document.querySelectorAll('${within}')) { const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (/\\d,\\d|^,$/.test(w.currentNode.data)) w.currentNode.data = w.currentNode.data.replace(/,/g, ''); } })()`);
  const seen = new Map();
  const rows = [];
  for (const g of gaps) {
    try { rows.push({ scene, ...await gap(b, g, seen) }); } catch (e) { rows.push({ scene, name: g[0], want: g[1], got: null, ok: false, why: e.message }); }
  }
  return rows;
}

async function calibrate(b) {
  await b.goto(`${base}css/app.css`, 200);
  await b.run(`(() => { document.body.innerHTML = ${JSON.stringify(CAL)}; const s = document.createElement('style'); s.textContent = ${JSON.stringify(STILL)}; document.head.append(s); })()`);
  for (const g of CAL_GAPS) { const r = await gap(b, g); if (Math.abs(r.got - r.want) > 0.34) throw new Error(`校准不准：${r.name} 应该 ${r.want}，量到 ${r.got}`); }
  if ((await gap(b, ['故意写错的', 14, '#a', '#c'])).ok) throw new Error('校准：故意写错的没有抓到');
  console.log(`校准过了：${CAL_GAPS.length} 个已知的间距都对，故意写错的抓得到`);
  b.all.consoleErrors.length = 0; // 校准页没有图示，浏览器自己要的 favicon 404 不算
}

/** Pocket：清单和里面。part 0：清单、里面；1：结束了、只有自己。 */
async function pocketPart(b, part) {
  const mock = (match, body) => ({ re: /^\/functions\/v1\/pocket$/, match: (x) => x?.action === match, body });
  b.mocks.push(mock('list', () => ({ pockets: LIST })), mock('rows', (x) => ({ pocket: LIST.find((p) => p.id === x.pocket), rows: ROWS[x.pocket], more: false })), ...backendMocks());
  await start(b, false);
  await b.run(`(async () => { const s = window.__store; for (const [n, occurredOn, amountMinor, categoryId, note] of ${JSON.stringify(MINE)}) await s.saveTransaction({ kind: 'expense', amountMinor, categoryId, occurredOn, note, pocketId: 'aaaaaaaa-0000-4000-8000-0000000001' + n }); return 1; })()`);
  const click = async (sel, text = null) => {
    if (!await b.run(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.getClientRects().length && (${JSON.stringify(text)} === null || x.textContent.replaceAll(String.fromCharCode(0x200d), '').includes(${JSON.stringify(text)}))); if (!e) return false; e.click(); return true; })()`)) throw new Error(`按不到 ${sel}「${text ?? ''}」`);
    await sleep(900);
  };
  const front = async (name) => { // 换到最前面，再点进去
    await b.goto(base, 1500);
    await click('#tab-cards'); await click('.pk-seg .segment', 'Pocket');
    if (!await b.run(`document.querySelector('.pk-root .pk-stack > .is-front').textContent.includes(${JSON.stringify(name)})`)) await click('.pk-root .pk-stack > .is-strip .pkc-hit[aria-label*="' + name + '"]');
  };
  const inside = async (scene, gaps) => { await click('.pk-root .pk-stack > .is-front .pkc-hit'); return measure(b, scene, gaps, '.pkc-num'); };
  if (part === 0) {
    await front('示例家庭');
    return [...await measure(b, '清单', [...LISTED, ...card('', F)], '.pkc-num'), ...await inside('里面', [...card('', `${IN}.pkc `), ...MONTHLY])];
  }
  await front('示例旅行');
  const ended = await inside('里面（结束了）', ENDED);
  await front('示例车子');
  return [...ended, ...await inside('里面（只有自己）', SOLO)];
}

const originOf = (id) => SCENARIOS.find((x) => x.id === id).origin;
/** Pocket 以外的页（清单在 gaps-app.mjs），画面照 screens.mjs 打开。一份里面要嘛都登录了，要嘛都没有。 */
async function appPart(b, scenes) {
  b.tgSdk = FAKE_TG_SDK;
  // 后端给的那几笔要等 seed 放好假资料才给（先到的话，seed 以为已经有账就不放了）；只给一次
  const wait = { transactions: APP_ROWS, categories: APP_CATS };
  let ready = false;
  const got = (name) => ({ re: new RegExp(`^/rest/v1/${name}`), method: 'GET', body: (_b, u) => { const rows = ready ? wait[name] : []; if (ready) wait[name] = []; const cols = (new URL(u).searchParams.get('select') ?? '').split(','); return rows.map((r) => Object.fromEntries(cols.map((k) => [k, r[k] ?? null]))); } });
  b.mocks.push(got('transactions'), got('categories'), ...backendMocks());
  const signedOut = originOf(scenes[0].id) === 'login';
  await start(b, signedOut ? null : true, PAGE_HELPERS);
  ready = !signedOut;
  // 那几笔和「TNG 自动」真的到了才量：刚好给到正要重开的旧页面就丢了，那就再给一次、再开一次
  const arrived = `window.__store.transactions().filter((t) => ${JSON.stringify(APP_ROWS.map((r) => r.id))}.includes(t.id)).length === ${APP_ROWS.length} && window.__store.categories('expense').some((c) => c.id === '${APP_CATS[0].id}')`;
  for (let i = 0; ; i += 1) {
    await b.goto(base, 2500);
    if (signedOut || await b.run(arrived)) break;
    if (i === 3) throw new Error('假服务器那几笔没到');
    Object.assign(wait, { transactions: APP_ROWS, categories: APP_CATS });
  }
  const S = helper(b);
  const rows = [];
  for (const { at, id, state, run, gaps } of scenes) { // run：平常很难走到的样子，直接放进画面
    const sc = SCENARIOS.find((x) => x.id === id);
    for (let i = 0; ; i += 1) { // 几个浏览器抢着跑时，资料有时晚一点才到：再开一次、等久一点
      try {
        await b.goto(base, 1800 + i * 2000);
        await sc.open(S);
        for (const one of state ? state.split('+') : []) await sc.states.find((x) => x.id === one).apply(S);
        if (run) await S.run(run);
        break;
      } catch (e) { if (i === 2) throw e; }
    }
    await sleep(500);
    rows.push(...await measure(b, at, gaps));
  }
  return rows;
}

// 几个浏览器同时量，表照清单的顺序
const only = arg('only');
const jobs = [];
if (only !== 'app') jobs.push((b) => pocketPart(b, 0), (b) => pocketPart(b, 1));
if (only !== 'pocket') {
  const at = arg('at')?.split(','); // 只量哪几个画面
  const list = APP_SCENES.filter((x) => !at || at.includes(x.id));
  const total = list.reduce((n, x) => n + x.gaps.length + 8, 0); // 开一个画面大约等于量 8 个
  const parts = [];
  let n = 0;
  for (const x of list) {
    const last = parts.at(-1)?.at(-1);
    // 同一个画面的几种状态放在同一份（AI 记账第二次才有「已经有一笔」）
    if (!last || originOf(last.id) !== originOf(x.id) || (n >= total / 10 && last.id !== x.id)) { parts.push([]); n = 0; }
    parts.at(-1).push(x); n += x.gaps.length + 8;
  }
  jobs.push(...parts.map((scenes) => (b) => appPart(b, scenes)));
}
const srv = await serve(REPO, PORT, 'gaps');
const table = [];
try {
  await browser(9461, 'gaps-cal', calibrate);
  const done = [];
  let next = 0;
  const worker = async () => { while (next < jobs.length) { const i = next; next += 1; await browser(9462 + i, `gaps-${i}`, async (b) => { done[i] = await jobs[i](b); }); } };
  const ends = await Promise.allSettled(Array.from({ length: 10 }, worker)); // 最多同时 10 个
  for (const d of ends) if (d.status === 'rejected') throw d.reason;
  table.push(...done.flat());
} finally { await srv.stop(); }
const bad = table.filter((r) => !r.ok);
for (const r of table) if (!r.ok || process.argv.includes('--all')) console.log(`${r.ok ? '✓' : '✗'} ${r.scene}｜${r.name}：目标 ${r.want}，量到 ${r.got ?? `量不到（${r.why}）`}`);
if (arg('md')) writeFileSync(arg('md'), ['| 画面 | 哪里到哪里 | 目标 | 量到 | 差 1 以内 |', '|---|---|---:|---:|:-:|', ...table.map((r) => `| ${r.scene} | ${r.name} | ${r.want} | ${r.got ?? '量不到'} | ${r.ok ? '✓' : '✗'} |`)].join('\n') + '\n');
console.log(`共 ${table.length} 个间距，${bad.length} 个不过`);
process.exitCode = bad.length ? 1 : 0;
