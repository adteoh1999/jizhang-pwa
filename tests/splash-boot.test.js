// 第 6 件 Task 11：开场接到 fatal.js、login.js、app.js（简报 .superpowers/sdd/2026-12-11-nav-theme/task-11-brief.md Step 2）。
// fatal.js 用最小的假 DOM 真的跑（照 tests/tg-gone.test.js 的写法）；app.js、login.js 不能在 Node 跑，读原文（去注释）检查接线。
// 注意：renderLoading 那条要是这个档第一个呼叫 announce 的（announce.js 第一次呼叫时才用当下的 document 建读屏区）。
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripComments } from './helpers/strip-comments.js';
import { startSplash, splashActive, _resetSplash, SPLASH_MAX_MS } from '../js/splash.js';
import { renderFatal, renderDbError, renderLoading } from '../js/ui/fatal.js';
import { mountLogin, askReset } from '../js/ui/login.js';
import { pushLayer, onDepthChange, depth } from '../js/ui/nav.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const flush = () => new Promise((r) => { setImmediate(r); });

// ---------- 假时间、假开场（同 tests/splash.test.js，只留这个档用得到的） ----------
function fakeClock() {
  let now = 0;
  let seq = 0;
  const timers = [];
  return {
    get now() { return now; },
    setTimer(fn, ms = 0) {
      seq += 1;
      timers.push({ at: now + Math.max(0, Number(ms) || 0), fn, id: seq });
      return seq;
    },
    async advance(ms) {
      const end = now + ms;
      await flush();
      for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        if (!timers.length || timers[0].at > end) break;
        const t = timers.shift();
        now = t.at;
        t.fn();
        await flush();
      }
      now = end;
      await flush();
    },
  };
}

function fakeSplash(clock) {
  const status = { textContent: '' };
  return {
    hidden: false,
    removed: false,
    fades: [],
    status,
    ownerDocument: { documentElement: { classList: { contains: () => false } } },
    querySelector(sel) {
      if (sel === '.splash-status') return status;
      if (sel === '.splash-word') return { getAnimations: () => [] };
      return null;
    },
    animate(keyframes, options) {
      let done;
      const finished = new Promise((r) => { done = r; });
      const anim = { keyframes, options, finished, cancel() {} };
      this.fades.push(anim);
      clock.setTimer(() => done(anim), options.duration);
      return anim;
    },
    remove() { this.removed = true; },
  };
}

// 启动一个假开场。onDepth：接哪个 onDepthChange（默认不接）；letters：waitLetters（默认 800ms 出完）
function start({ onDepth, letters } = {}) {
  _resetSplash();
  const clock = fakeClock();
  const el = fakeSplash(clock);
  let ends = 0;
  startSplash({
    el,
    win: { addEventListener() {}, removeEventListener() {} },
    reduced: () => false,
    vt: () => false,
    exitFx: () => { throw new Error('这个档不走 exitFx'); },
    setTimer: clock.setTimer,
    waitLetters: letters ?? (() => new Promise((r) => { clock.setTimer(() => r(0), 800); })),
    onDepthChange: onDepth,
    onEnd: () => { ends += 1; },
  });
  assert.equal(splashActive(), true, '假开场启动了');
  return { clock, el, ends: () => ends };
}

// ---------- 最小的假 DOM：只够 h()、fatal.js、announce.js 用（元素要是 Node 的实例，h() 才当成子元素） ----------
class FakeNode {}
function fakeDocument() {
  const mk = (tag) => {
    const el = new FakeNode();
    Object.assign(el, {
      tagName: tag.toUpperCase(), className: '', attrs: {}, children: [], listeners: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      focus() { this.focused = true; },
      addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
      append(...cs) { for (const c of cs) this.children.push(typeof c === 'string' ? { text: c } : c); },
      replaceChildren(...cs) { this.children = []; this.append(...cs); },
    });
    Object.defineProperty(el, 'textContent', {
      get() { return this.children.map((c) => (c.text !== undefined ? c.text : c.textContent)).join(''); },
      set(v) { this.children = v === '' ? [] : [{ text: String(v) }]; },
    });
    return el;
  };
  return { createElement: mk, body: mk('body') };
}

async function withDom(fn) {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevNode = Object.getOwnPropertyDescriptor(globalThis, 'Node');
  const doc = fakeDocument();
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: doc });
  Object.defineProperty(globalThis, 'Node', { configurable: true, writable: true, value: FakeNode });
  try {
    await fn(doc);
  } finally {
    for (const [k, d] of [['document', prevDoc], ['Node', prevNode]]) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    _resetSplash();
  }
}

// ---------------- fatal.js ----------------
test('renderFatal（假 root）→ 呼叫 splashLeave；renderDbError 也是', async () => {
  await withDom(async (doc) => {
    for (const [name, draw, text] of [
      ['renderFatal', (root) => renderFatal(root, { title: '需要网络', message: '连上网络后再试。' }), '需要网络连上网络后再试。'],
      ['renderDbError', (root) => renderDbError(root, new Error('IndexedDB 已停用')), '无法开启资料库IndexedDB 已停用重新整理'],
    ]) {
      const s = start();
      const root = doc.createElement('div');
      draw(root);
      assert.equal(splashActive(), false, `${name}：开场被叫走`);
      assert.equal(s.el.fades.length, 1, `${name}：开场马上淡出（不等字母）`);
      assert.equal(s.el.fades[0].options.duration, 200, `${name}：splashLeave 的 0.2 秒`);
      assert.equal(s.clock.now, 0, `${name}：字母还没出完`);
      assert.equal(s.ends(), 1, `${name}：onEnd 一次`);
      assert.equal(root.textContent, text, `${name}：错误画面照样画进 #app`);
      await s.clock.advance(200);
      assert.equal(s.el.removed, true, `${name}：淡完移除`);
    }
  });
});

test('renderLoading → #app 里有载入字、有 announce、开场里也有同一句', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await withDom(async (doc) => {
      const s = start();
      const root = doc.createElement('div');
      renderLoading(root, '正在准备资料…');
      assert.equal(root.textContent, '正在准备资料…', '#app 里有载入字');
      assert.equal(s.el.status.textContent, '正在准备资料…', '开场里也有同一句（只给眼睛看）');
      assert.equal(splashActive(), true, '载入字不会把开场叫走');
      assert.equal(s.el.fades.length, 0);
      mock.timers.tick(100); // announce：先清空，100ms 后才放字
      const region = doc.body.children.find((c) => c.attrs && c.attrs.role === 'status');
      assert.ok(region, '有读屏朗读区（announce 建的）');
      assert.equal(region.textContent, '正在准备资料…', '读屏念得到');
    });
  } finally {
    mock.timers.reset();
  }
});

test('10 秒保险之后：#app 里有 renderLoading 画的字（不是空的）', async () => {
  await withDom(async (doc) => {
    const s = start({ letters: () => new Promise(() => {}) }); // 字母一直没出完也一样
    const root = doc.createElement('div');
    renderLoading(root, '正在准备资料…');
    await s.clock.advance(SPLASH_MAX_MS - 1);
    assert.equal(splashActive(), true, '9999ms 开场还盖着');
    await s.clock.advance(1);
    assert.equal(splashActive(), false, '10 秒到：开场退');
    await s.clock.advance(200);
    assert.equal(s.el.removed, true, '开场移除');
    assert.equal(root.textContent, '正在准备资料…', '底下 #app 有载入字，不是空白');
  });
});

// ---------------- login.js ----------------
// Task 12e（用户 12-13 停点 3 选「等字出完」）：第一句原本是 splashLeave()（马上 0.2 秒淡掉，字母只升起 m 和一点 y），
// 改成 splashLeaveWhenReady()：登录页照样马上画在开场底下，开场等字出完（＋停 0.3 秒）才照一般退场淡出 0.3 秒。
test('mountLogin 一开始呼叫 splashLeaveWhenReady：登录页画在开场底下，开场等字出完（800＋300ms）才淡出 0.3 秒', async () => {
  const src = stripComments(read('js/ui/login.js'));
  assert.match(src, /^import \{ splashLeaveWhenReady \} from '\.\.\/splash\.js';$/m);
  assert.doesNotMatch(src, /\bsplashLeave\(/, 'login.js 不再马上叫走开场');
  const head = 'export function mountLogin(';
  const a = src.indexOf(head);
  assert.ok(a >= 0, `找不到 ${head}`);
  const open = '}) {\n';
  const b = src.indexOf(open, a);
  assert.ok(b > a, '找不到 mountLogin 参数列的结尾');
  assert.match(src.slice(b + open.length), /^\s*splashLeaveWhenReady\(\);/, 'mountLogin 的第一句');
  // 真的跑一次：Node 里没有 DOM，mountLogin 画到一半会丢错；第一句已经排好「等字出完才退」
  const s = start();
  try {
    mountLogin({ replaceChildren() {} }, { store: {}, fetchFn: async () => ({}), onSignedIn: () => {} });
  } catch { /* 预期：没有 document */ }
  assert.equal(splashActive(), true, '登录页挂了：开场还盖着（在等字）');
  assert.equal(s.el.fades.length, 0, '没有马上淡');
  await s.clock.advance(1099);
  assert.equal(s.el.fades.length, 0, '1099ms 还没淡');
  assert.equal(s.ends(), 0, '还没开始退：onEnd 还没叫');
  await s.clock.advance(1);
  assert.equal(splashActive(), false, '1100ms（字出完 800＋停 300）开始退');
  assert.equal(s.el.fades.length, 1);
  assert.equal(s.el.fades[0].options.duration, 300, '一般退场 0.3 秒（不是 splashLeave 的 0.2 秒）');
  assert.equal(s.ends(), 1);
  await s.clock.advance(300);
  assert.equal(s.el.removed, true, '淡完移除');
  _resetSplash();
});

test('mountLogin 挂了、开场还在等字时出现错误页（renderFatal）→ 照旧马上 0.2 秒淡掉；之后 ready 到了不再淡', async () => {
  const s = start();
  try {
    mountLogin({ replaceChildren() {} }, { store: {}, fetchFn: async () => ({}), onSignedIn: () => {} });
  } catch { /* 预期：没有 document */ }
  await s.clock.advance(500);
  assert.equal(splashActive(), true, '500ms 还在等字');
  await withDom(async (doc) => {
    renderFatal(doc.createElement('div'), { title: '需要网络', message: '连上网络后再试。' });
    assert.equal(splashActive(), false, '错误页一出现就叫走开场');
    assert.equal(s.el.fades.length, 1);
    assert.equal(s.el.fades[0].options.duration, 200, 'splashLeave 的 0.2 秒');
    assert.equal(s.ends(), 1);
    await s.clock.advance(SPLASH_MAX_MS);
    assert.equal(s.el.fades.length, 1, 'ready 到了不再淡');
    assert.equal(s.ends(), 1);
    assert.equal(s.el.removed, true);
  });
});

// ---------------- 浮层：Telegram 启动时的 askReset ----------------
test('Telegram 启动时弹 askReset 对话框（经 pushLayer，深度变 1）→ 开场淡出（接真的 ui/nav.js）', async () => {
  const s = start({ onDepth: onDepthChange });
  assert.equal(depth(), 0);
  let seen = null;
  // 照 dialogs.js 的 choiceDialog：开对话框＝pushLayer，按了就 close
  const choice = async () => {
    const layer = pushLayer({});
    seen = { depth: depth(), active: splashActive(), fades: s.el.fades.length };
    layer.close();
    return 'cancel';
  };
  assert.equal(await askReset({}, { txCount: 3 }, { choice, exportable: false }), false);
  assert.deepEqual(seen, { depth: 1, active: false, fades: 1 }, '对话框一开，开场马上淡出');
  assert.equal(s.ends(), 1);
  await s.clock.advance(200);
  assert.equal(s.el.removed, true);
  // dialogs.js 的对话框真的经过 pushLayer（上面的假 choice 照它做）
  const dialogs = stripComments(read('js/ui/dialogs.js'));
  assert.match(dialogs, /^import \{ pushLayer \} from '\.\/nav\.js';$/m);
  assert.match(dialogs, /const handle = pushLayer\(\{/);
  _resetSplash();
});

// ---------------- app.js（读原文） ----------------
const app = stripComments(read('js/app.js'));
function between(src, a, b) {
  const i = src.indexOf(a);
  assert.ok(i >= 0, `找不到 ${a}`);
  const j = src.indexOf(b, i + a.length);
  assert.ok(j > i, `找不到 ${a} 之后的 ${JSON.stringify(b)}`);
  return src.slice(i, j);
}
const enterFn = () => between(app, 'function enterApp(', '\n}\n');
const bootFn = () => between(app, 'async function boot() {', '\n}\n');
// splashExitHome((exit = {}) => { update }, { morph, onError: (err) => { … } }).finally(() => { … });
// Task 12d（裁定 12d-1）：update 收 splashExitHome 给的 { morph }（真的缩卡那次才 true），所以参数是 (exit = {})
function exitCall(fn, name) {
  const m = fn.match(/splashExitHome\(\(exit = \{\}\) => \{([\s\S]*?)\n\s*\}, \{\s*morph,\s*onError: \(err\) => \{([^}]*)\},?\s*\}\)\.finally\(\(\) => \{([^}]*)\}\);/);
  assert.ok(m, `${name}：找不到 splashExitHome((exit = {}) => { … }, { morph, onError: (err) => { … } }).finally(() => { … });`);
  return { update: m[1], onError: m[2], after: m[3] };
}

test('app.js：boot 有 startSplash(，参数里 onEnd 呼叫 endSplashBar(（import 自 ./splash.js、./appearance.js）', () => {
  assert.match(app, /^import \{ startSplash, splashExitHome \} from '\.\/splash\.js';$/m);
  assert.match(app, /^import \{[^}]*\bendSplashBar\b[^}]*\} from '\.\/appearance\.js';$/m);
  const boot = bootFn();
  const m = boot.match(/startSplash\(\{([^]*?)\}\);/);
  assert.ok(m, 'boot 里有 startSplash({ … });');
  assert.match(m[1], /\bonDepthChange\b/, '浮层打开就退：接 ui/nav.js 的 onDepthChange');
  assert.match(m[1], /onEnd: \(\) => endSplashBar\(\)/);
  assert.equal(app.split('startSplash(').length - 1, 1, '整个 app.js 只呼叫一次');
  // 在 boot 里任何会画画面、开对话框的呼叫之前
  const at = boot.indexOf('startSplash(');
  for (const k of ['renderLoading(', 'renderFatal(', 'renderDbError(', 'mountLogin(', 'mountShell(', 'splashExitHome(', 'bootTelegram(', 'detectTelegram(']) {
    const i = boot.indexOf(k);
    assert.ok(i >= 0, `boot 里找得到 ${k}`);
    assert.ok(at < i, `startSplash 要在 ${k} 之前`);
  }
});

test("app.js：进首页的两处都经过 splashExitHome(；morph 用 initialTab(location.search) === 'home'", () => {
  for (const [name, fn, call] of [['enterApp', enterFn(), 'mountShell(root, store, s, opts);'], ['boot', bootFn(), 'mountShell(root, store, session);']]) {
    assert.equal(fn.split('splashExitHome(').length - 1, 1, `${name}：刚好一个 splashExitHome(`);
    assert.equal(fn.split('mountShell(').length - 1, 1, `${name}：刚好一个 mountShell(`);
    assert.match(fn, /const morph = initialTab\(location\.search\) === 'home';/, `${name}：深链进卡包时不缩卡`);
    const { update } = exitCall(fn, name);
    assert.ok(update.includes(call), `${name}：mountShell 在 update 里`);
  }
  assert.match(bootFn(), /await splashExitHome\(/, 'boot 等退场结束（之后才注册 Service Worker）');
  // 整个 app.js 的 mountShell( 只有定义本身＋这两处
  assert.equal(app.split('mountShell(').length - 1, 3);
});

test('app.js：enterApp 的焦点（.screen:not([hidden]) .large-title）在 update 里、仍在 function enterApp( 的范围内；enterApp 里不再有 try {；onError 照旧 console.error＋renderDbError', () => {
  const fn = enterFn();
  const { update, onError } = exitCall(fn, 'enterApp');
  assert.match(update, /const title = root\.querySelector\('\.screen:not\(\[hidden\]\) \.large-title'\);\s*if \(title\) \{ title\.tabIndex = -1; title\.focus\(\{ preventScroll: true \}\); \}/);
  assert.ok(update.indexOf('.large-title') > update.indexOf('mountShell('), '画好才移焦点');
  assert.doesNotMatch(fn, /try \{/);
  assert.match(onError, /^\s*console\.error\(err\); renderDbError\(root, err\);\s*$/);
  assert.match(fn, /^function enterApp\(root, store, s, opts\) \{\s*window\.scrollTo\(0, 0\);/, 'scrollTo 照旧在最前面');
});

test('app.js：boot 进首页那条的 update 里没有 .large-title（照旧不移焦点）；onError 照旧 console.warn＋renderDbError；外层 try/catch 还在', () => {
  const boot = bootFn();
  const { update, onError } = exitCall(boot, 'boot');
  assert.doesNotMatch(update, /large-title|focus\(/);
  assert.match(onError, /^\s*console\.warn\('boot failed:', err\); renderDbError\(root, err\);\s*$/);
  assert.match(boot, /\} catch \(err\) \{\s*console\.warn\('boot failed:', err\);\s*renderDbError\(root, err\);\s*\}\s*$/, '外层 try/catch（开库等其他错）不动');
});

test("app.js：首页柠檬卡的 viewTransitionName = 'hero' 在 update 里、mountShell 之后（只在 morph 时）；splashExitHome 结束后清成 ''", () => {
  for (const [name, fn] of [['enterApp', enterFn()], ['boot', bootFn()]]) {
    const { update, after } = exitCall(fn, name);
    const hero = "if (morph) { const card = root.querySelector('.home-card'); if (card) card.style.viewTransitionName = 'hero'; }";
    const at = update.indexOf(hero);
    assert.ok(at >= 0, `${name}：update 里有 ${hero}`);
    assert.ok(at > update.indexOf('mountShell('), `${name}：在 mountShell 之后（卡片那时才在）`);
    assert.match(after, /^\s*const card = root\.querySelector\('\.home-card'\); if \(card\) card\.style\.viewTransitionName = '';\s*$/, `${name}：finally 清成 ''（出错那条路也清）`);
  }
});

// 修正回合 1（裁定 11-1）：等字出完时出现阻挡画面 → jizhang:blocked 派发中 splashLeave 当下执行 mountShell，
// mountShell 在派发中才挂的 { once: true } 监听这一次不会被呼叫（DOM 规定），同步与 Realtime 停不掉。
// 改法：showBlockingNotice 派发前设模组旗标 blockingShown；mountShell 挂好监听后看到旗标就马上停。
// app.js 一 import 就会跑 boot，所以读原文（去注释）；tests/realtime.test.js:420–421 锁的两段写法原样留着。
test('阻挡画面：showBlockingNotice 在派发 jizhang:blocked 之前先设 blockingShown（模组层旗标，只有这里设）', () => {
  assert.match(app, /^let blockingShown = false;$/m, '模组层的旗标');
  const fn = between(app, 'function showBlockingNotice(', '\n}\n');
  const guard = fn.indexOf("if (document.querySelector('[data-db-closed]')) return;");
  const set = fn.indexOf('blockingShown = true;');
  const fire = fn.indexOf("window.dispatchEvent(new Event('jizhang:blocked'));");
  assert.ok(guard > 0, '找得到「已经有阻挡画面就 return」');
  assert.ok(set > 0, '找得到 blockingShown = true;');
  assert.ok(fire > 0, '找得到派发 jizhang:blocked');
  assert.ok(guard < set && set < fire, `顺序：已有就 return → 设旗标 → 派发（${guard}、${set}、${fire}）`);
  assert.equal(app.split('blockingShown = true;').length - 1, 1, '只有 showBlockingNotice 设旗标');
  assert.equal(app.split('blockingShown = false').length - 1, 1, '只有宣告那一次是 false（不会被清掉）');
});

test('阻挡画面：mountShell 挂好 jizhang:blocked 的 once 监听之后，下一句就是「blockingShown 为真 → realtime.stop(); sync.stop();」', () => {
  const shell = between(app, 'function mountShell(', '\n}\n');
  const line = "window.addEventListener('jizhang:blocked', () => { realtime.stop(); sync.stop(); }, { once: true });";
  const i = shell.indexOf(line);
  assert.ok(i > 0, '找得到原本的 once 监听（写法原样）');
  assert.equal(shell.split(line).length - 1, 1);
  assert.match(shell.slice(i + line.length), /^\s*if \(blockingShown\) \{ realtime\.stop\(\); sync\.stop\(\); \}/, '监听后面马上补一次');
  // 停在 start 之前也有效：sync.start()／realtime.start() 遇到已经 stop 的都直接 return（sync.js、realtime.js 的 start）
  const start = shell.indexOf('sync.start();');
  assert.ok(start > i, '找得到 sync.start();，而且在监听之后');
  for (const f of ['js/sync.js', 'js/realtime.js']) {
    assert.match(stripComments(read(f)), /\bstart\(\) \{\s*if \(started \|\| stopped\) return;/, `${f}：start() 遇到已经 stop 的直接 return`);
  }
});

// 整条分支最后审核 M-1：mountShell 如果是在 nav.js 派发中才挂上浮层监听（例如首页在等字出完时有对话框打开 → splashLeave
// 当下跑 mountShell），notify 先复制了监听清单，这一次收不到：底下的 shell、导航没有 inert，<html> 没有 has-layer。
// 所以监听写成具名函数，挂好之后马上用 depth() 自己套一次。app.js 不能在 Node 跑：读原文（上面的 app 已去掉 // 与 /* */ 注释）。
// onDepthChange((d) => 照旧留着：tests/tg-chrome-wiring.test.js、tests/cards-page.test.js 拿它当分页 onSelect 范围的终点。
test('mountShell：浮层监听是具名函数（inert、has-layer 照旧），onDepthChange((d) => 它(d)) 挂好之后下一句马上用 depth() 自己套一次', () => {
  const shell = between(app, 'function mountShell(', '\n}\n');
  assert.equal(shell.split('onDepthChange(').length - 1, 1, 'mountShell 只挂一个浮层监听');
  const sub = /onDepthChange\(\(d\) => (\w+)\(d\)\);/.exec(shell);
  assert.ok(sub, '找得到 onDepthChange((d) => 具名函数(d));');
  const name = sub[1];
  const head = `const ${name} = (d) => {`;
  const a = shell.indexOf(head);
  assert.ok(a >= 0, `找得到 ${head}`);
  const b = shell.indexOf('\n  };\n', a);
  assert.ok(b > a, `找得到 ${name} 的结尾`);
  assert.ok(sub.index > b, `先定义 ${name} 再挂`);
  const body = shell.slice(a + head.length, b);
  assert.match(body, /const off = d > 0 \|\| !!document\.querySelector\('\[data-db-closed\]'\);/, '阻挡画面在时照样不可操作');
  assert.match(body, /shell\.inert = off;/);
  assert.match(body, /tabbar\.element\.inert = off;/);
  assert.match(body, /document\.documentElement\.classList\.toggle\('has-layer', d > 0\);/);
  const after = shell.slice(sub.index + sub[0].length);
  assert.match(after, new RegExp(`^\\s*${name}\\(depth\\(\\)\\);`), '挂好之后下一句马上用 depth() 套一次');
  assert.match(app, /^import \{[^}]*\bdepth\b[^}]*\} from '\.\/ui\/nav\.js';$/m, 'depth import 自 ./ui/nav.js');
});

test('sw.js 离线清单有 splash.js（一行一个、两格缩排）', () => {
  assert.match(read('sw.js'), /\n {2}'\.\/js\/splash\.js',\n/);
});

test('fatal.js：renderFatal 第一句 splashLeave()；renderLoading 照旧画、照旧 announce，再 splashStatus(text)；import 自 ../splash.js', () => {
  const src = stripComments(read('js/ui/fatal.js'));
  assert.match(src, /^import \{ splashLeave, splashStatus \} from '\.\.\/splash\.js';$/m);
  assert.match(src, /export function renderFatal\(root, \{ title, message, buttonLabel, onClick \}\) \{\s*splashLeave\(\);/);
  const loading = between(src, 'export function renderLoading(', '\n}\n');
  const i = loading.indexOf('root.replaceChildren(');
  const j = loading.indexOf('announce(text)');
  const k = loading.indexOf('splashStatus(text)');
  assert.ok(i > 0 && j > i && k > j, `renderLoading 顺序：画 → announce → splashStatus（${i}、${j}、${k}）`);
});
