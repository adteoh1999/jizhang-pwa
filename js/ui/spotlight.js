// 柠檬卡按压与 spotlight（改版 C Task 19；设计 §6.2；样品 v3 第 999–1060 行；主控裁定 task-19-rulings.md 第 1–11 条）。
// 首页结余卡、统计摘要卡共用（欢迎页示意卡不挂）：
// - 按下：卡片微微下沉（CSS .is-pressed；首页后叠两张跟着往上收），手指下亮起一团柔光。
// - 按住满 0.2 秒、没移动超过 8px：柔光跟着手指走，这张卡上不捲页面（touchmove 挡掉）。
//   跟随中滑出卡片外 12px：柔光收起、卡片弹回，但这次手势仍然不捲（swallow，只等放开）。
// - 0.2 秒内移动超过 8px：当成捲动，马上收起，页面照常捲。
// - 减少动态效果：照挂；按下只加 is-pressed（CSS 只留淡色遮罩），不跟随、不挡捲动。每次按下当下问，系统设定中途改也跟得上。
// - 柔光只写 2D translate（四舍五入）；位置用按下时量的卡片框算，移动中不重量（不在每次移动强制排版）。
// - 不提示浏览器预先建图层（全域限制）；不做桌面滑鼠试用、不挡 contextmenu（按住不跳系统选单靠 CSS -webkit-touch-callout）。
import { h } from './dom.js';
import { reducedMotion } from './motion.js';

const HOLD = 200;   // 按住多久才跟随（ms）
const SLOP = 8;     // 跟随之前移动超过这么多（px）当成捲动（刚好 8 不算）
const EDGE = 12;    // 跟随中离卡片边缘这么多（px）以内还算在卡片上

const IDLE = Object.freeze({ phase: 'idle' });

/**
 * 状态机（纯函数）：phase 是 idle｜pending（按下、还在等）｜follow（跟随）｜scroll（当成捲动）｜swallow（滑出卡片，这次手势不捲、只等放开）。
 * ev.type：start（x、y、t、touches、onExcluded、reduced）｜move（x、y、touches、outside）｜tick（t）｜end｜cancel。
 * 状态没变就回同一个物件（外层靠这个判断要不要动画面）。
 */
export function spotStep(state, ev) {
  if (ev.type === 'end' || ev.type === 'cancel' || ev.touches > 1) return IDLE;
  if (ev.type === 'start') {
    if (ev.onExcluded) return IDLE;
    return { phase: 'pending', x0: ev.x, y0: ev.y, t0: ev.t, x: ev.x, y: ev.y, reduced: !!ev.reduced };
  }
  if (ev.type === 'tick') {
    return state.phase === 'pending' && !state.reduced && ev.t - state.t0 >= HOLD ? { ...state, phase: 'follow' } : state;
  }
  if (ev.type === 'move') {
    if (state.phase === 'pending') return Math.hypot(ev.x - state.x0, ev.y - state.y0) > SLOP ? { ...state, phase: 'scroll' } : state;
    if (state.phase === 'follow') return ev.outside ? { ...state, phase: 'swallow' } : { ...state, x: ev.x, y: ev.y };
  }
  return state;
}

/**
 * 挂到卡片上：自己建 <span class="spot-clip" aria-hidden="true"><span class="spot"></span></span> 放在卡片第一个子元素。
 * exclude：按在这些元素上不按压（首页传 '.home-eye'）；wrap：跟卡片一起加／拿 is-pressed（首页传 .home-card-wrap）。
 * 回传解除函数。正式程式没人呼叫：首页、统计页都在建卡片骨架时挂一次，卡片跟着页面一直留着、不卸载（裁定 10）；留着给测试与以后要卸载时用。
 */
export function attachSpotlight(card, { exclude = '', wrap = null } = {}) {
  const spot = h('span', { class: 'spot' });
  const clip = h('span', { class: 'spot-clip', 'aria-hidden': 'true' }, spot);
  card.prepend(clip);
  let state = IDLE;
  let rect = null;   // 按下时量的卡片框：跟随、判断滑出都用它
  let timer = 0;
  let raf1 = 0;
  let raf2 = 0;

  const setPressed = (on) => {
    card.classList.toggle('is-pressed', on);
    if (wrap) wrap.classList.toggle('is-pressed', on);
  };
  const place = (x, y) => {
    spot.style.transform = `translate(${Math.round(x - rect.left)}px, ${Math.round(y - rect.top)}px)`;
  };
  const isOutside = (x, y) => x < rect.left - EDGE || x > rect.right + EDGE || y < rect.top - EDGE || y > rect.bottom + EDGE;
  // 空的 exclude 不能拿去 closest（会丢错）；target 可能是文字节点
  const onExcluded = (target) => !!exclude && target instanceof Element && target.closest(exclude) !== null;

  function stopTimers() {
    clearTimeout(timer);
    cancelAnimationFrame(raf1);
    cancelAnimationFrame(raf2);
  }
  // 收起：on、jump、is-pressed 一起拿掉（快按快放也照 CSS 的 260ms 淡出）
  function lift() {
    stopTimers();
    spot.classList.remove('on', 'jump');
    setPressed(false);
  }
  // 按下那一下（样品 :1012-1024）：先量位置（加 is-pressed 之前，量到的是没缩的框）→ jump 关掉位置补间（淡入照留）
  // → 放到手指下 → on → is-pressed → 两帧后拿掉 jump，之后的移动才补间
  function press(x, y) {
    stopTimers();
    if (!state.reduced) {
      rect = card.getBoundingClientRect();
      spot.classList.add('jump');
      place(x, y);
      spot.classList.add('on');
    }
    setPressed(true);
    if (state.reduced) return;
    raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => spot.classList.remove('jump')); });
    const { t0 } = state;
    // 计时器可能比 HOLD 早一点点回来（时钟取整）：时间至少算满 HOLD
    timer = setTimeout(() => go({ type: 'tick', t: Math.max(performance.now(), t0 + HOLD) }), HOLD);
  }
  function go(ev) {
    const prev = state;
    state = spotStep(state, ev);
    if (state === prev) return;
    if (state.phase === 'pending') press(ev.x, ev.y);
    else if (state.phase === 'follow') {
      if (prev.phase === 'follow') place(state.x, state.y);
    } else lift();   // idle、scroll、swallow
    // 手势结束才放掉按着的元素（不放在 lift 里：swallow 还要靠它挡捲动、等放开）
    if (state.phase === 'idle') unwatch();
  }

  function onStart(e) {
    const t = e.touches[0];
    go({ type: 'start', x: t.clientX, y: t.clientY, t: performance.now(), touches: e.touches.length, onExcluded: onExcluded(e.target), reduced: reducedMotion() });
    if (state.phase === 'pending') watch(e.target);
  }
  function onMove(e) {
    if (state.phase === 'idle' || state.phase === 'scroll') return;
    const t = e.touches[0];
    const holding = state.phase === 'follow' || state.phase === 'swallow';
    // 页面已经在捲、挡不住（样品 :1042）：收起，不呼叫 preventDefault（不然 Chrome 会印「Ignored attempt to cancel」）
    if (holding && !e.cancelable) {
      go({ type: 'cancel' });
      return;
    }
    go({ type: 'move', x: t.clientX, y: t.clientY, touches: e.touches.length, outside: holding && isOutside(t.clientX, t.clientY) });
    if (state.phase === 'follow' || state.phase === 'swallow') e.preventDefault();
  }
  const onEnd = () => go({ type: 'end' });
  const onCancel = () => go({ type: 'cancel' });

  // 按着的元素被移出文件（审核 I1）：touch 事件一律送到按下那一下的元素（touchstart 的 e.target），再冒泡到它「当下」的祖先。
  // 按着时卡片内容被重画（首页数字 rollTo、统计摘要 setMoney 都会整组换掉子元素），那个元素一离开卡片，
  // 之后的移动／放开／取消就到不了卡片，卡片会一直停在按下（减少动态效果时淡色遮罩留着）。
  // 所以按下时也在那个元素上挂这三个监听，手势结束（回到 idle）才拿掉；它已经不在卡片里才处理，
  // 还在卡片里就交给冒泡到卡片的那一份（每次事件只处理一次）。
  let target = null;
  const gone = () => !card.contains(target);
  const onTargetMove = (e) => { if (gone()) onMove(e); };
  const onTargetEnd = () => { if (gone()) onEnd(); };
  const onTargetCancel = () => { if (gone()) onCancel(); };
  function watch(el) {
    unwatch();
    // 按在卡片本身：卡片自己收得到，不另外挂；目标不能挂监听（防呆）也不挂
    if (!el || el === card || typeof el.addEventListener !== 'function') return;
    target = el;
    el.addEventListener('touchmove', onTargetMove, { passive: false });
    el.addEventListener('touchend', onTargetEnd, { passive: true });
    el.addEventListener('touchcancel', onTargetCancel, { passive: true });
  }
  function unwatch() {
    if (!target) return;
    target.removeEventListener('touchmove', onTargetMove);
    target.removeEventListener('touchend', onTargetEnd);
    target.removeEventListener('touchcancel', onTargetCancel);
    target = null;
  }

  card.addEventListener('touchstart', onStart, { passive: true });
  card.addEventListener('touchmove', onMove, { passive: false });
  card.addEventListener('touchend', onEnd, { passive: true });
  card.addEventListener('touchcancel', onCancel, { passive: true });

  return () => {
    card.removeEventListener('touchstart', onStart);
    card.removeEventListener('touchmove', onMove);
    card.removeEventListener('touchend', onEnd);
    card.removeEventListener('touchcancel', onCancel);
    unwatch();
    lift();
    state = IDLE;
    clip.remove();
  };
}
