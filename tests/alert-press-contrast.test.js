// 第一批 Task 6h（用户 2026-12-14 答「第一批做完要一起问的」第 18 题「要，一起修」）：
// 置中对话框（dialogs.js confirmDialog／choiceDialog → .overlay.overlay-alert > .alert > .alert-buttons > button.alert-button）
// 里红色按钮（作废密钥、删除卡片、登出、删除账号…）按下时，红字对按下底色的对比不比换暖色前淡（不追 4.5；做法同 6c 底部选单）。
// Step 0 无头 Chrome 实量（390×844、17px；CSS.forcePseudoState 强制 :active 再读计算样式；对照组 6c 底部选单量到浅 4.151、深 4.031，
//   跟 6c 报告一样）：改前（按下底 --fill）浅 3.686–3.697、深 3.108–3.119；同一叠法、按下底换回换暖色前的 --fill：浅 3.976–3.988、
//   深 3.570–3.580——每一点都比换暖色前淡。
// 量过的对话框：个人页「登出」、「删除账号和全部数据」的第一个对话框（直排）、卡包删除卡片、设置 › TNG 自动记账「作废密钥」。
//   量到的「后面」：分组卡 --drawer（.inset-group）、编辑面板 --sky-top（.modal-sheet）、子页面渐变 --sky-*（.nav-page），
//   以及底下元素的字（列名 --ink、卡号说明 --ink-2 一类）。
// 没量的红色对话框（tg-unlink.js:59、tng-page.js:317、tg-admin-actions.js:61、invites-page.js:276／:282、login.js:191／:197、
//   tg-gone.js:43／:47／:63、tg-boot.js:167、sign-out.js:134、delete-account.js:123）：不一个个补量，靠下面 BEHIND 的纯黑、纯白两个极端底。
//   对话框开在编辑面板上、按钮那一点在面板外面（多一层面板的遮罩）也一样：多叠的那层遮罩加上底下的画面还是一个不透明色，在纯黑、纯白之间。
// 叠法：后面 → 遮罩 .overlay（--dim）→ 对话框 .alert（--alert-material）→ 按钮按下的底；字＝按钮的 color。
//   .alert 的 backdrop-filter（模糊、饱和）只影响透过来的 6%，公式不算（Step 0 截图取像素交叉核对，差 ≤ 0.06）。
// 门槛：
//   - 后面是页面底 --sky-top、分组卡 --drawer 时：浅 3.99、深 3.53（同 tests/sheet-press-contrast.test.js 的 MIN：换暖色前审核量的，
//     出处 docs/redesign-c/cleanup-review-2026-12-13.md 第 13 行；对话框跟底部选单同一组 token、同一叠法；测试执行时不读 docs/，抄成常数）。
//     降低透明度／增加对比度（对话框不透明）也用这两个数。
//   - 每一种叠法：都不能比「同一叠法、按下底换回换暖色前的 --fill」淡（PRE_FILL 抄自 tests/fill-clarity.test.js:16-19，e7c5154）。
// 按钮的字色、按下底色从 app.css 的规则读（照优先度挑赢的那条），不写死 token 名；规则只认 var(--…)（专案惯例：颜色用 token）。
// 提到 .alert-button 的规则这支测试都要看得懂：看不懂、或类名不认得（不确定会不会套到对话框里的红色钮）→ 直接失败。
// 阻挡画面（app.js showBlockingNotice）的黑色药丸也是 .alert-button，但它只有 is-bold、没有 is-destructive，而且有阻挡画面时
//   dialogs.js present() 不再叠对话框；下面另外确认就算它带了 is-destructive，按下底色仍是它自己的 --btn-bg（新规则盖不过它）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter, namesAndValues } from './helpers/css-tokens.js';
import { tokens, parse, over, ratio } from './helpers/contrast.js';

const MIN = { light: 3.99, dark: 3.53 }; // 后面是页面底时，换暖色前（cleanup-review-2026-12-13.md 第 13 行；同 sheet-press-contrast.test.js）
// 换暖色前（e7c5154）的 --fill：抄自 tests/fill-clarity.test.js:16-19
const PRE_FILL = { light: 'rgba(120, 120, 128, 0.2)', dark: 'rgba(120, 120, 128, 0.36)' };
// 按下底 vs 没按下底至少要差这么多（看得出被按下）。同 sheet-press-contrast.test.js 的 SEEN_PRESS（6c 实作者挑的下限，不是用户定的）。
// 对话框 Step 0 实量：换暖色前 浅 1.259、深 1.551；改前（--fill）浅 1.358、深 1.782；改后（--ink-tint）浅 1.206、深 1.379。
const SEEN_PRESS = 1.15;

// ---------- 读 css（helpers/css-tokens.js 的 css 已去掉 /* */ 注释）；照 tests/sheet-press-contrast.test.js:36-80 ----------
// 不带大括号、以分号结束的 @ 规则。不放行 @import：它会把别的档的规则带进来、这里读不到
const STATEMENT_AT = /^(?:\s*@(?:charset|namespace|layer)\b[^;{}]*;)+\s*$/;
// @ 区块白名单：@media、@supports 里面是一般规则 → 递回读；确定不含一般规则的（关键帧、字型、自订属性）→ 跳过；其他 → 直接失败
const GROUP_AT = /^@(?:media|supports)\b/;
const SKIP_AT = /^@(?:keyframes|-webkit-keyframes|font-face|property)\b/;
/** 所有样式规则：[{ sel, body, media }]（media＝在 @media、@supports 区块里）；SKIP_AT 跳过，其他 @ 区块失败 */
function allRules(src, media = false) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open < 0) {
      assert.ok(src.slice(i).trim() === '' || STATEMENT_AT.test(src.slice(i)), `看不懂的结尾：${src.slice(i, i + 40)}`);
      break;
    }
    let sel = src.slice(i, open).trim();
    const semi = sel.lastIndexOf(';');
    if (semi >= 0) {
      assert.ok(STATEMENT_AT.test(sel.slice(0, semi + 1)), `选择器前面有看不懂的分号段（要更新 tests/alert-press-contrast.test.js）：${sel.slice(0, 60)}`);
      sel = sel.slice(semi + 1).trim();
    }
    let depth = 0; let k = open;
    for (; k < src.length; k++) {
      if (src[k] === '{') depth++;
      else if (src[k] === '}' && --depth === 0) break;
    }
    assert.ok(k < src.length, `大括号没配对：${sel.slice(0, 40)}`);
    const body = src.slice(open + 1, k);
    if (GROUP_AT.test(sel)) out.push(...allRules(body, true));
    else if (sel.startsWith('@')) assert.ok(SKIP_AT.test(sel), `不认识的 @ 区块，里面的规则会不会套到对话框按钮读不到（要更新 tests/alert-press-contrast.test.js）：${sel.slice(0, 60)}`);
    else out.push({ sel, body, media });
    i = k + 1;
  }
  return out;
}
const RULES = allRules(css);
const topRules = () => RULES.filter((r) => !r.media);
const mentions = (sel) => /\.alert-button(?![\w-])/.test(sel);
const parts = (r) => r.sel.split(',').map((s) => s.trim());
/** 规则内容里某些属性的值（按分号拆，最后一条没写分号也算）；props 是「a|b」形式 */
const decls = (body, props) => body.split(';').map((s) => s.trim()).filter(Boolean)
  .map((s) => [s.slice(0, s.indexOf(':')).trim(), s.slice(s.indexOf(':') + 1).trim()])
  .filter(([p]) => new RegExp(`^(?:${props})$`).test(p)).map(([, v]) => v);

// ---------- 读得懂的选择器 ----------
// 对话框按钮与祖先（dialogs.js alertPanel／alertButton；app.js showBlockingNotice）：
//   .overlay.overlay-alert.is-visible(.overlay-blocking) > .alert > .alert-buttons(.is-stacked) > button.alert-button(.is-destructive)(.is-bold)
const BUTTON_CLASSES = new Set(['alert-button', 'is-destructive', 'is-bold']);
const ANCESTOR_CLASSES = new Set(['alert-buttons', 'is-stacked', 'alert', 'overlay', 'overlay-alert', 'is-visible', 'overlay-blocking']);
const TARGET_PSEUDO = new Set(['active', 'disabled', 'focus-visible']);
// 一段（compound）只认：.类名、:active、:disabled、:focus-visible、:not(.类名)、:not(:disabled)
const TOKEN = /\.([\w-]+)|:(active|disabled|focus-visible)(?![\w(-])|:not\((?:\.([\w-]+)|:(disabled))\)/y;
function compound(s, sel) {
  const c = { cls: [], pseudo: [], notCls: [], notPseudo: [] };
  assert.ok(s.length > 0, `看不懂的选择器（要更新 tests/alert-press-contrast.test.js）：${sel}`);
  let i = 0;
  while (i < s.length) {
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(s);
    assert.ok(m, `看不懂的选择器（要更新 tests/alert-press-contrast.test.js）：${sel}`);
    if (m[1]) c.cls.push(m[1]); else if (m[2]) c.pseudo.push(m[2]); else if (m[3]) c.notCls.push(m[3]); else c.notPseudo.push(m[4]);
    i = TOKEN.lastIndex;
  }
  return c;
}
const subset = (xs, set) => xs.every((x) => set.has(x));
/**
 * 提到 .alert-button 的选择器（逗号拆开后的一段）→ [{ comb, c }]（左到右；comb＝跟左边那段之间的组合子：' ' 或 '+'）。
 * 只看得懂：后代空格；「+」只能接在目标前面（前一颗兄弟钮）。最后一段（目标）要是 .alert-button；
 * 类名要在上面两张表里（目标、前一颗兄弟用 BUTTON_CLASSES，祖先用 ANCESTOR_CLASSES）；祖先、兄弟上不准有伪类。看不懂 → 直接失败。
 */
function parseSel(sel) {
  const toks = sel.trim().split(/(\s*\+\s*|\s+)/);
  const out = [];
  for (let k = 0; k < toks.length; k += 2) out.push({ comb: k === 0 ? null : (toks[k - 1].trim() === '+' ? '+' : ' '), c: compound(toks[k], sel) });
  const n = out.length;
  const why = `提到 .alert-button，但不确定会不会套到对话框里的红色钮（要更新测试的类名表）：${sel}`;
  const target = out[n - 1].c;
  assert.ok(target.cls.includes('alert-button'), `规则管的不是按钮本身（要更新测试）：${sel}`);
  assert.ok(subset(target.cls, BUTTON_CLASSES) && subset(target.notCls, BUTTON_CLASSES) && subset(target.pseudo, TARGET_PSEUDO), why);
  out.forEach(({ comb }, k) => assert.ok(comb !== '+' || k === n - 1, `「+」只看得懂接在目标前面：${sel}`));
  out.slice(0, n - 1).forEach(({ c }, k) => {
    const sibling = k === n - 2 && out[n - 1].comb === '+';
    assert.ok(!c.pseudo.length && !c.notPseudo.length, `祖先或兄弟上的伪类看不懂：${sel}`);
    const known = sibling ? BUTTON_CLASSES : ANCESTOR_CLASSES;
    assert.ok(c.cls.length && subset(c.cls, known) && subset(c.notCls, known), why);
  });
  return out;
}
const specOf = (ps) => ps.reduce((s, { c }) => s + c.cls.length + c.pseudo.length + c.notCls.length + c.notPseudo.length, 0);

// ---------- 情境：对话框里的按钮 ----------
const el = (cls, st = {}) => ({ cls: new Set(cls), active: false, disabled: false, 'focus-visible': false, ...st });
const matchEl = (c, e) => c.cls.every((x) => e.cls.has(x)) && c.notCls.every((x) => !e.cls.has(x))
  && c.pseudo.every((p) => e[p]) && c.notPseudo.every((p) => !e[p]);
/** 选择器（parseSel 的结果）套不套得到这个情境的按钮：sc＝{ target, prev（前一颗兄弟或 null）, ancestors（由近到远） } */
function matches(ps, sc) {
  let i = ps.length - 1;
  if (!matchEl(ps[i].c, sc.target)) return false;
  let pos = -1;
  for (; i > 0; i--) {
    const c = ps[i - 1].c;
    if (ps[i].comb === '+') {
      if (!sc.prev || !matchEl(c, sc.prev)) return false;
    } else {
      // 后代：从目前位置往上找最近一个对得上的祖先（只有类名条件，找最近的就对）
      let k = pos + 1;
      while (k < sc.ancestors.length && !matchEl(c, sc.ancestors[k])) k++;
      if (k >= sc.ancestors.length) return false;
      pos = k;
    }
  }
  return true;
}
/**
 * 一般对话框里按钮的所有情境：直排／并排 × 粗体或不是 × 前一颗兄弟（没有／一般／粗体／红色）× 键盘焦点有没有。
 * red：目标是红色钮；pressed：按着；blocking：阻挡画面（遮罩多 .overlay-blocking）。
 */
function scenarios({ pressed, red = true, blocking = false }) {
  const out = [];
  for (const stacked of [false, true]) for (const bold of [false, true]) for (const prev of [null, [], ['is-bold'], ['is-destructive']]) for (const fv of [false, true]) {
    out.push({
      name: `${stacked ? '直排' : '并排'}${bold ? '、粗体' : ''}${prev ? `、前面有${prev.length ? prev[0] : '一般'}钮` : ''}${fv ? '、键盘焦点' : ''}`,
      target: el(['alert-button', ...(red ? ['is-destructive'] : []), ...(bold ? ['is-bold'] : [])], { active: pressed, 'focus-visible': fv }),
      prev: prev ? el(['alert-button', ...prev]) : null,
      ancestors: [el(['alert-buttons', ...(stacked ? ['is-stacked'] : [])]), el(['alert']),
        el(['overlay', 'overlay-alert', 'is-visible', ...(blocking ? ['overlay-blocking'] : [])]), el([]), el([])],
    });
  }
  return out;
}
/** 这个情境下某个属性的值：照优先度挑赢的（一样高取后面那条）。没有规则设 → null。只看提到 .alert-button 的最外层规则。 */
function winning(props, sc) {
  let best = null;
  for (const r of topRules()) {
    for (const s of parts(r)) {
      if (!mentions(s)) continue;
      const ps = parseSel(s);
      if (!matches(ps, sc)) continue;
      const vals = decls(r.body, props);
      if (!vals.length) continue;
      const spec = specOf(ps);
      if (!best || spec >= best.spec) best = { spec, value: vals[vals.length - 1], sel: s };
    }
  }
  return best;
}
const tokenOf = (hit, what) => {
  assert.ok(hit, `找不到设定${what}的规则`);
  const m = hit.value.match(/^var\((--[\w-]+)\)$/);
  assert.ok(m, `${hit.sel} 的${what}要用 token（var(--…)），现在是 ${hit.value}`);
  return m[1];
};
/** 一般对话框里红色钮按下时：所有情境下（字色 token、按下底色 token）的组合；也确认没按下时没有底色规则（量测假设） */
function redPressPairs() {
  const pairs = new Map();
  for (const sc of scenarios({ pressed: true })) {
    const fg = tokenOf(winning('color', sc), `字色（${sc.name}）`);
    const bg = tokenOf(winning('background|background-color', sc), `按下底色（${sc.name}）`);
    pairs.set(`${fg}|${bg}`, { fg, bg });
  }
  for (const sc of scenarios({ pressed: false })) {
    assert.equal(winning('background|background-color', sc), null, `对话框红钮没按下时不该有底色规则（量测假设；${sc.name}）`);
  }
  return [...pairs.values()];
}

// 降低透明度／增加对比度的那块（对话框材质改不透明）
const opaqueBlock = blockAfter(css, '@media (prefers-contrast: more), (prefers-reduced-transparency: reduce)');
const OPAQUE = { light: namesAndValues(blockAfter(opaqueBlock, ':root {')), dark: namesAndValues(blockAfter(opaqueBlock, ':root[data-theme="dark"] {')) };

// token 名 → 颜色字串（跟着 var(--x) 往下找；ov 里有的名字用 ov 的值）——照 tests/fill-clarity.test.js 的 val／layer
function val(theme, name, ov, depth = 0) {
  if (name in ov) return ov[name];
  const v = tokens[theme][name];
  assert.ok(v !== undefined && depth < 10, `token ${name} (${theme})`);
  const m = v.match(/^var\((--[\w-]+)\)$/);
  return m ? val(theme, m[1], ov, depth + 1) : v;
}
// 叠层可以是 token 名（--x），也可以直接写颜色（下面 BEHIND 的纯黑、纯白常数）
const colorOf = (theme, n, ov) => parse(n.startsWith('--') ? val(theme, n, ov) : n);
function layer(theme, ov, [base, ...ups]) {
  const b = colorOf(theme, base, ov);
  assert.equal(b.a, 1, `${base} 要不透明`);
  return ups.reduce((bg, n) => { const c = colorOf(theme, n, ov); return over(bg, c.rgb, c.a); }, b.rgb);
}
/** 红字、按下底 token、没按下的叠色、按下的叠色、换暖色前按下的叠色 */
function press(t, ov, under, { fg: fgTok, bg: pressTok }) {
  const fg = parse(val(t, fgTok, ov));
  assert.equal(fg.a, 1, '红字要不透明');
  const plain = layer(t, ov, under);
  const pre = parse(PRE_FILL[t]);
  return { fg, pressTok, plain, pressed: layer(t, ov, [...under, pressTok]), prePressed: over(plain, pre.rgb, pre.a) };
}

// ---------- 后面是页面底、分组卡（Step 0 量到最多的两种）：固定门槛 ----------
// [主题, 说明, 对话框底下的叠层（不含按钮）, 覆盖的 token]
const MODES = ['light', 'dark'].flatMap((t) => [
  [t, '一般（后面是页面底 --sky-top）', ['--sky-top', '--dim', '--alert-material'], {}],
  [t, '一般（后面是分组卡 --drawer）', ['--drawer', '--dim', '--alert-material'], {}],
  [t, '降低透明度／增加对比度（对话框不透明）', ['--alert-material'], OPAQUE[t]],
]);
for (const [t, what, under, ov] of MODES) {
  test(`${t} ${what}：对话框红色钮按下时，红字对按下底色 ≥ 换暖色前 ${MIN[t]}、也不比同叠法的换暖色前淡；按下看得出来`, () => {
    for (const pair of redPressPairs()) {
      const p = press(t, ov, under, pair);
      const r = ratio(p.fg.rgb, p.pressed);
      assert.ok(r >= MIN[t], `${t} ${what}：按下 ${r.toFixed(3)} < ${MIN[t]}（按下底 ${p.pressTok}）`);
      // 审核 6h M-2：固定门槛之外，再比同叠法的换暖色前（降低透明度那行的换暖色前比固定门槛高，只比门槛会漏）
      const pre = ratio(p.fg.rgb, p.prePressed);
      assert.ok(r >= pre, `${t} ${what}：按下 ${r.toFixed(3)} < 同叠法的换暖色前 ${pre.toFixed(3)}（按下底 ${p.pressTok}）`);
      const seen = ratio(p.plain, p.pressed);
      assert.ok(seen >= SEEN_PRESS, `${t} ${what}：按下底 vs 没按下只差 ${seen.toFixed(3)}（要 ≥ ${SEEN_PRESS}）`);
    }
  });
}

// ---------- 对话框后面的每一种底：不比同叠法的换暖色前淡 ----------
// 门槛只把「按钮按下的底」换回换暖色前的 --fill（PRE_FILL）；后面那几层都用现在的值。
// 纯黑、纯白：不靠列举（同 sheet-press-contrast.test.js 的证明）：叠色对底色是逐通道的一次式（遮罩、对话框、按下底都是
//   「底色乘一个正数再加常数」），每个通道的「now − pre」也是底色那个通道的一次式，在 0～255 之间不会变号：纯黑、纯白两端同号，
//   任何不透明底就都同号。浅色时每个通道 now 都比 pre 亮、深色时都比 pre 暗，红字亮度又始终在底的同一侧，所以对任何不透明底 now ≥ pre。
//   这两个前提在纯黑、纯白两条另外断言（逐通道方向、红字在同一侧）。
const BLACK = '#000000';
const WHITE = '#ffffff';
const BEHIND = [
  ['纯黑（极端不透明底）', [BLACK]],
  ['纯白（极端不透明底）', [WHITE]],
  ['页面／编辑面板 --sky-top', ['--sky-top']],
  ...['--sky-mid', '--sky-low', '--sky-bottom'].map((s) => [`子页面渐变 ${s}`, [s]]),
  ['分组卡 --drawer（个人页、设置页的 .inset-group）', ['--drawer']],
  ['底下的字 --ink（列名）', ['--ink']],
  ['底下的红字 --red-text（「登出」「删除账号」列）', ['--red-text']],
  ['底下的次要字 --ink-2（叠在分组卡上）', ['--drawer', '--ink-2']],
  ['底下的次要字 --ink-2（叠在编辑面板上，例如卡号说明）', ['--sky-top', '--ink-2']],
  ['分组卡上的灰色开关轨道 --fill（叠在 --drawer 上）', ['--drawer', '--fill']],
];
test('BEHIND 一定有纯黑、纯白两个极端底各一列（推论的两个前提断言挂在这两列上，少了会安静消失）', () => {
  for (const c of [BLACK, WHITE]) {
    const n = BEHIND.filter(([, behind]) => behind.length === 1 && behind[0] === c).length;
    assert.equal(n, 1, `BEHIND 里只有 ${c} 一层的列要刚好 1 列，现在 ${n} 列`);
  }
});
for (const t of ['light', 'dark']) {
  for (const [what, behind] of BEHIND) {
    test(`${t} 对话框后面是${what}：红色钮按下不比同叠法的换暖色前淡；按下看得出来`, () => {
      for (const pair of redPressPairs()) {
        const p = press(t, {}, [...behind, '--dim', '--alert-material'], pair);
        const now = ratio(p.fg.rgb, p.pressed);
        const pre = ratio(p.fg.rgb, p.prePressed);
        assert.ok(now >= pre, `${t} ${what}：按下 ${now.toFixed(3)} < 换暖色前 ${pre.toFixed(3)}（按下底 ${p.pressTok}）`);
        if (behind.length === 1 && (behind[0] === BLACK || behind[0] === WHITE)) {
          // ① 三个通道 now 与 pre 的大小方向一致（浅色 now ≥ pre、深色 now ≤ pre）
          const up = t === 'light';
          p.pressed.forEach((c, i) => assert.ok(up ? c >= p.prePressed[i] : c <= p.prePressed[i],
            `${t} ${what}：${'RGB'[i]} 通道按下 ${c.toFixed(2)}、换暖色前 ${p.prePressed[i].toFixed(2)}，跟推论要的方向（${up ? 'now ≥ pre' : 'now ≤ pre'}）相反`));
          // ② 红字亮度在两个底的同一侧。跟纯黑的对比度＝(亮度＋0.05)／0.05，跟亮度同升同降，拿来比亮度大小
          const L = (rgb) => ratio(rgb, [0, 0, 0]);
          const [lf, ln, lp] = [L(p.fg.rgb), L(p.pressed), L(p.prePressed)];
          assert.ok(up ? lf <= Math.min(ln, lp) : lf >= Math.max(ln, lp), `${t} ${what}：红字亮度不在两个底的同一侧（${up ? '要比两个底都暗' : '要比两个底都亮'}）`);
        }
        // 按下看得出来（≥ 1.15）：纯黑纯白的推论只管 now ≥ pre，不管这条
        const seen = ratio(p.plain, p.pressed);
        assert.ok(seen >= SEEN_PRESS, `${t} ${what}：按下底 vs 没按下只差 ${seen.toFixed(3)}（要 ≥ ${SEEN_PRESS}）`);
      }
    });
  }
}

// ---------- 规则护栏 ----------
test('叠层假设：遮罩 .overlay 底是 --dim、对话框 .alert 底是 --alert-material、按钮列 .alert-buttons 没有底色', () => {
  const only = (sel, props) => {
    const rs = topRules().filter((r) => parts(r).includes(sel));
    assert.equal(rs.length, 1, `${sel} 规则要刚好一条（现在 ${rs.length} 条）`);
    return decls(rs[0].body, props);
  };
  assert.deepEqual(only('.overlay', 'background|background-color'), ['var(--dim)']);
  // .alert 另有一条只换字色 token 的（v5.4，见 v54-look.test.js）：所有规则加起来，底色只写一次
  assert.deepEqual(topRules().filter((r) => parts(r).includes('.alert')).flatMap((r) => decls(r.body, 'background|background-color')), ['var(--alert-material)']);
  assert.deepEqual(only('.alert-buttons', 'background|background-color'), []);
});

test('一般（不是红色）对话框按钮的按下样式不变：.alert-button:active:not(:disabled) 刚好一条、只写 background: var(--fill)，而且一般钮按下时赢的就是它', () => {
  const rs = topRules().filter((r) => parts(r).includes('.alert-button:active:not(:disabled)'));
  assert.equal(rs.length, 1, `.alert-button:active:not(:disabled) 要刚好一条（现在 ${rs.length} 条）`);
  const ds = rs[0].body.split(';').map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(ds, ['background: var(--fill)'], '.alert-button:active:not(:disabled) 的内容');
  for (const sc of scenarios({ pressed: true, red: false })) {
    const w = winning('background|background-color', sc);
    assert.ok(w && w.sel === '.alert-button:active:not(:disabled)' && w.value === 'var(--fill)', `一般钮按下（${sc.name}）赢的是 ${w && w.sel} ${w && w.value}`);
  }
});

test('对话框红钮停用时按着（例如删除账号第二步还没输入）：没有任何底色规则套到——红钮的按下规则要带 :not(:disabled)（审核 6h M-1）', () => {
  for (const sc of scenarios({ pressed: true })) {
    sc.target.disabled = true;
    const w = winning('background|background-color', sc);
    assert.equal(w, null, `停用的红钮按着（${sc.name}）不该有底色，现在赢的是 ${w && w.sel} ${w && w.value}`);
  }
});

test('阻挡画面的黑色药丸（.overlay-blocking .alert-button）：就算带了 is-destructive，按下的底仍是 --btn-bg、字仍是 --btn-fg（红钮的按下规则盖不过它）', () => {
  for (const sc of scenarios({ pressed: true, blocking: true })) {
    const bg = winning('background|background-color', sc);
    assert.ok(bg && bg.sel === '.overlay-blocking .alert-button:active:not(:disabled)' && bg.value === 'var(--btn-bg)', `阻挡画面按下（${sc.name}）的底赢的是 ${bg && bg.sel} ${bg && bg.value}`);
    const fg = winning('color', sc);
    assert.ok(fg && fg.value === 'var(--btn-fg)', `阻挡画面按下（${sc.name}）的字色赢的是 ${fg && fg.sel} ${fg && fg.value}`);
  }
});

test('提到 .alert-button 的规则都看得懂：每一条都判得出会不会套到对话框里的按钮', () => {
  const sels = topRules().flatMap(parts).filter(mentions);
  assert.ok(sels.length >= 12, `应该至少读到原本那 12 条（.alert-button 等），现在 ${sels.length}`);
  for (const s of sels) parseSel(s);
});

test('套得到一般对话框红色钮的规则不准有 opacity、filter（会让字变淡，上面的对比算不到）；提到 .alert-button 的规则不准有 !important', () => {
  const all = [...scenarios({ pressed: true }), ...scenarios({ pressed: false })];
  const bad = topRules().filter((r) => parts(r).some((s) => mentions(s) && all.some((sc) => matches(parseSel(s), sc)))
    && decls(r.body, 'opacity|filter|-webkit-filter').length).map((r) => r.sel);
  assert.deepEqual(bad, []);
  assert.deepEqual(RULES.filter((r) => parts(r).some(mentions) && /!\s*important/.test(r.body)).map((r) => r.sel), []);
});

test('@media 里没有提到 .alert-button 的规则（上面只读最外层规则，这里确认没漏）', () => {
  assert.deepEqual(RULES.filter((r) => r.media && parts(r).some(mentions)).map((r) => r.sel), [],
    '@media 里出现 .alert-button，要先让这支测试读得懂 @media（winning 只看最外层规则）');
});

test('样式规则的内容里没有 {（CSS 巢状规则这支测试读不到，会被漏掉）', () => {
  assert.deepEqual(RULES.filter((r) => r.body.includes('{')).map((r) => `${r.media ? '@media 里 ' : ''}${r.sel}`), [],
    '有规则里面又写了规则（巢状），要先让这支测试读得懂');
});

test('最外层规则一条都没漏读：读得到档案第一条（token 区块）和对话框按钮的几条规则', () => {
  const tokenBody = blockAfter(css, ':root {');
  assert.ok(topRules().some((r) => r.sel === ':root' && r.body === tokenBody), '没读到第一条 :root（token 区块）');
  const sels = new Set(topRules().flatMap(parts));
  for (const s of ['.alert-button', '.alert-button.is-destructive', '.alert-button:active:not(:disabled)', '.overlay-blocking .alert-button:active:not(:disabled)']) {
    assert.ok(sels.has(s), `没读到 ${s}`);
  }
});
