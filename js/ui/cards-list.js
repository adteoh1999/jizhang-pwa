// 卡包清单（第 4 件 A1 Task 14；设计 §6.4、§8「清单」，字照附录 A「大卡与清单」「卡片上」与 cards-view.js；外观照预览 tp_cp.css 方向 3 .cp-row*）。
// 大卡下面：标题（listTitle：「其他 N 张」／「共 N 张」）＋每张一列（同首页账单列：米白 20 圆角、40px 圆形图示）。
// 每列＝button.card-row-main（整列，开编辑；图示、名称、副行、右边状态都在里面，读屏点到整列念得到）
//      ＋ 有期可还才有的 button.card-row-pay「我还了」（兄弟层，按钮不放进按钮里；有没有一律问 mountCards 给的 canPay）。
// 小「我还了」叠在 main 右下：main 的右边状态下面留一个同字同大的隐形占位（.card-row-ghost），按钮绝对定位叠上去。
// 元素照卡 id 留着重用：内容签名一样就不换（保住键盘、读屏焦点），顺序变了只搬 li。
// 按下整列缩（照首页账单列 home.js 的数值与收起条件；触控事件，按下的那个元素本身也挂 move／end／cancel——手指下的元素会在按着时被换掉）。
import { h } from './dom.js';
import { icon } from './icons.js';
import { measureVisible, playStagger } from './stagger.js';
import { bankLogo } from './bank-pick.js';
import { bankOf } from '../banks.js';
import { kindOfType } from '../cards.js';
import { listTitle, rowSubParts, rowSubSrText, rowIcon, statusText, payLabel } from './cards-view.js';

// 按下反馈（同 home.js 账单卡，设计 §5.3；tests/cards-list.test.js 读原始码核对两边一样）
const PRESS_DELAY = 90;      // 按下多久才显示（ms）：从卡片上开始捲动不会闪一下
const PRESS_FLASH = 120;     // 快点（还没到 PRESS_DELAY 就放开、手指没移动）时闪一下多久（ms）
const SCROLL_QUIET = 150;    // 离最后一次捲动不到这么久就按下＝轻点停住惯性捲动 → 这一下不按（ms）
const PRESS_SLOP = 8;        // 按住时手指移动超过这个距离 → 收起（px）

/**
 * 挂清单到 slot（mountCards 建的 .cards-list-slot）。
 * canPay(card, st)：「我还了」有没有（mountCards 的，大卡与清单共用）；onOpenCard(card)：点整列（mountCards 给的那层再加改回用的两个回呼，Task 17c-2 M5）；onPay(card)：点「我还了」。
 * 回传 { paint(pick, states, hidden), clear(), setGate(busy), stagger() }：
 * pick＝heroPick 的结果（清单列 pick.rest），states＝卡 id → 那张的 cardState（mountCards 试算坏卡时已经算好；照 id 取，pick.rest 是复制品也对得上）。
 */
export function mountCardsList(slot, { canPay, onOpenCard, onPay }) {
  let hidden = false;          // 这次画的眼睛状态（paint 带进来）
  const title = h('h2', { class: 'cards-list-title', hidden: true });
  const list = h('ul', { class: 'cards-list' });
  slot.append(title, list);
  const recs = new Map();      // 卡 id → { li, sig, card, payCard }

  // 一列要显示的全部算成 view（只有字串与布林），另外回传按钮要用的卡；rowContent 只吃 view 建节点。
  // 签名＝JSON.stringify(view)，跟上次一样就不换。字只用 cards-view.js（设计 §8、附录 A）
  function rowModel(card, st) {
    const pay = canPay(card, st);
    const ic = rowIcon(card);
    return {
      card, payCard: pay ? card : null,
      view: {
        id: card.id, name: card.name, bank: kindOfType(card.type) !== 'other' && bankOf(card.name) !== null, glyph: ic.glyph, tone: ic.tone, subParts: rowSubParts(card, hidden), subSr: rowSubSrText(card, hidden),
        status: st.status, statusText: statusText(st), hidden, pay, payLabel: pay ? payLabel(card) : '',
      },
    };
  }

  // 副行看得到的字：只有卡号时，卡号那段包 .card-row-num（等宽字）、中间「****」再包 .card-num-mid（变淡），
  // 照样品 tp_cp.css:133、:47（修正轮 1）；接起来跟 rowSubText 一字不差。有金额、只有类型 → 照旧一整句字
  function subShown(parts) {
    if (parts.num === null) return [parts.text];
    const [a, mid, b] = parts.num;
    return [parts.text, h('span', { class: 'card-row-num' }, `${a} `, h('span', { class: 'card-num-mid' }, mid), ` ${b}`)];
  }

  // 只吃 view 建节点；按钮读 rec 上最新的卡（内容没换时，备注等不显示的栏位变了也拿得到新的）
  function rowContent(view, rec) {
    const main = h('button', {
      type: 'button', class: 'card-row-main',
      on: { click: () => { if (rec.card) onOpenCard(rec.card); } },
    },
    view.bank ? bankLogo(bankOf(view.name)) // Credit、Debit 而且名称在名单里：小牌子（用户 2026-12-24）
      : h('span', { class: `card-row-ic is-${view.tone}`, 'aria-hidden': 'true' }, icon(view.glyph, 22)),
    h('span', { class: 'card-row-text' },
      h('span', { class: 'card-row-name' }, view.name),
      // 画面字 aria-hidden，读屏念旁边的 .sr-only（隐藏时念「类型 · 已隐藏」，不念圆点；同首页）
      h('span', { class: 'card-row-sub' },
        h('span', { 'aria-hidden': 'true' }, ...subShown(view.subParts)),
        h('span', { class: 'sr-only' }, view.subSr))),
    h('span', { class: view.pay ? 'card-row-side has-pay' : 'card-row-side' },
      h('span', { class: `card-row-status is-${view.status}` }, view.status === 'paid' ? icon('check', 16) : null, view.statusText),
      // 隐形占位：跟「我还了」同字同大，按钮绝对定位叠在这里（读屏不念）
      view.pay ? h('span', { class: 'card-row-ghost', 'aria-hidden': 'true' }, '我还了') : null));
    if (!view.pay) return [main];   // 不能回 null：replaceChildren(null) 会画出「null」这几个字
    const pay = h('button', {
      type: 'button', class: view.status === 'far' ? 'card-row-pay is-quiet' : 'card-row-pay', 'aria-label': view.payLabel,
      on: { click: () => { if (rec.payCard) onPay(rec.payCard); } },
    }, '我还了');
    return [main, pay];
  }

  // 画清单：全部列先算好、内容先建好才动画面（建到一半丢错，画面不会只换一半）；签名变了的列才换内容
  function paint(pick, states, nextHidden) {
    hidden = nextHidden;
    const head = listTitle(pick);
    const models = pick.rest.map((card) => rowModel(card, states.get(card.id)));
    const plans = models.map((m) => {
      const rec = recs.get(m.card.id);
      const sig = JSON.stringify(m.view);
      const fresh = rec || { li: h('li', { class: 'card-row' }), sig: null, card: null, payCard: null };
      return { m, rec: fresh, sig, kids: fresh.sig === sig ? null : rowContent(m.view, fresh) };
    });

    title.hidden = head === null;
    if (head !== null && title.textContent !== head) title.textContent = head;
    const keep = new Set();
    for (const { m, rec, sig, kids } of plans) {
      recs.set(m.card.id, rec);
      keep.add(m.card.id);
      rec.card = m.card;
      rec.payCard = m.payCard;
      if (kids) {
        // 焦点（键盘、读屏）在这列被换掉的内容里（例如刚按完的「我还了」，按钮跟着消失）→ 换完移到这列新的 main，
        // 不让焦点掉回页面开头
        const focused = document.activeElement;
        const hadFocus = !!focused && rec.li.contains(focused);
        rec.li.replaceChildren(...kids);
        rec.sig = sig;
        const main = hadFocus ? rec.li.querySelector('.card-row-main') : null; // 找不到就算了（同大卡），不丢错、后面的列照常更新
        if (main) main.focus({ preventScroll: true });
      }
    }
    // 不在清单里了（删掉、搬上大卡）：拿掉那列；按着的就是它 → 收起
    for (const [id, rec] of recs) {
      if (keep.has(id)) continue;
      if (press && press.li === rec.li) cancelPress();
      rec.li.remove();
      recs.delete(id);
    }
    // 顺序：位置不对的才搬（没变就一个都不动）
    plans.forEach(({ rec }, i) => {
      if (list.children[i] !== rec.li) list.insertBefore(rec.li, list.children[i] ?? null);
    });
  }

  // 画失败（mountCards 包着）：清单留空、签名全部作废
  function clear() {
    cancelPress();
    clearFlash();
    list.replaceChildren();
    recs.clear();
    title.hidden = true;
  }

  // 连按闸（mountCards 管时间）：停用期间每个「我还了」aria-disabled="true"、点了不做事（mountCards 的 startPay 挡）
  function setGate(busy) {
    for (const b of list.querySelectorAll('.card-row-pay')) {
      if (busy) b.setAttribute('aria-disabled', 'true');
      else b.removeAttribute('aria-disabled');
    }
  }

  // 错开进场（设计 §6.4；只在切进卡包时，照统计页）：标题与看得到的列照画面顺序，量到视窗底就停、最多 10 个
  function stagger() {
    const els = [...(title.hidden ? [] : [title]), ...list.children];
    if (els.length > 0) playStagger(measureVisible(els, window.innerHeight));
  }

  // ---------- 按下整列（照 home.js 账单卡的数值与收起条件） ----------
  // 按下 PRESS_DELAY 后 li 才加 .is-pressed（CSS：单独的 scale 属性缩 0.98＋淡墨色遮罩）。移动超过 PRESS_SLOP、touchcancel、
  // 捲动、第二根手指都收起；快点（计时器还没到就放开）→ 立刻加、PRESS_FLASH 后拿掉；刚捲动过（< SCROLL_QUIET）的按下不启动。
  // 按在「我还了」上整列不缩（按钮自己 :active 缩）。
  let press = null;              // 这一下：{ li, x0, y0, timer }
  let flash = null;              // 快点时的闪光：{ li, timer }
  let lastScrollAt = -Infinity;

  function clearFlash() {
    if (!flash) return;
    clearTimeout(flash.timer);
    flash.li.classList.remove('is-pressed');
    flash = null;
  }
  function cancelPress() {
    if (!press) return;
    clearTimeout(press.timer);
    press.li.classList.remove('is-pressed');
    press = null;
    unwatch();
  }
  function onStart(e) {
    cancelPress();
    clearFlash();
    if (e.touches.length !== 1) return;
    const target = e.target;
    if (!(target instanceof Element) || target.closest('.card-row-pay')) return;
    const li = target.closest('.card-row');
    if (!li || performance.now() - lastScrollAt < SCROLL_QUIET) return;
    const p0 = e.touches[0];
    const p = { li, x0: p0.clientX, y0: p0.clientY, timer: 0 };
    p.timer = setTimeout(() => { p.timer = 0; if (press === p) li.classList.add('is-pressed'); }, PRESS_DELAY);
    press = p;
    watch(target);
  }
  function onMove(e) {
    if (!press) return;
    const p0 = e.touches[0];
    if (e.touches.length !== 1 || Math.hypot(p0.clientX - press.x0, p0.clientY - press.y0) > PRESS_SLOP) cancelPress();
  }
  function onEnd() {
    if (!press) return;
    const p = press;
    press = null;
    unwatch();
    if (p.timer) {   // 还没显示就放开（移动过的已被收起）→ 闪一下
      clearTimeout(p.timer);
      p.li.classList.add('is-pressed');
      flash = { li: p.li, timer: setTimeout(clearFlash, PRESS_FLASH) };
      return;
    }
    p.li.classList.remove('is-pressed');   // 已显示 → 拿掉，CSS 回弹
  }

  // 按着的元素被移出清单（照 spotlight.js watch／unwatch；项目错误记录 12-04）：touch 事件一律送到按下那一下的元素，
  // 再冒泡到它「当下」的祖先。按着时那列资料变了、内容整组换掉，那个元素一离开清单，之后的移动／放开／取消就到不了清单。
  // 所以按下时也在那个元素上挂这三个监听，手势结束才拿掉；它已经不在清单里才处理，还在就交给冒泡到清单的那一份。
  let watched = null;
  const gone = () => !list.contains(watched);
  const onWatchedMove = (e) => { if (gone()) onMove(e); };
  const onWatchedEnd = () => { if (gone()) onEnd(); };
  const onWatchedCancel = () => { if (gone()) cancelPress(); };
  function watch(el) {
    unwatch();
    if (!el || typeof el.addEventListener !== 'function') return;
    watched = el;
    el.addEventListener('touchmove', onWatchedMove, { passive: true });
    el.addEventListener('touchend', onWatchedEnd, { passive: true });
    el.addEventListener('touchcancel', onWatchedCancel, { passive: true });
  }
  function unwatch() {
    if (!watched) return;
    watched.removeEventListener('touchmove', onWatchedMove);
    watched.removeEventListener('touchend', onWatchedEnd);
    watched.removeEventListener('touchcancel', onWatchedCancel);
    watched = null;
  }

  // 只挂在清单 ul 上（app.js 只准有一处 document 的 touchstart，tests/spotlight.test.js 锁）
  list.addEventListener('touchstart', onStart, { passive: true });
  list.addEventListener('touchmove', onMove, { passive: true });
  list.addEventListener('touchend', onEnd, { passive: true });
  list.addEventListener('touchcancel', cancelPress, { passive: true });
  // 捲动（页面捲动的 scroll 送到 document）：记时间、收起
  function noteScroll() {
    lastScrollAt = performance.now();
    cancelPress();
  }
  document.addEventListener('scroll', noteScroll, { passive: true });

  return {
    paint, clear, setGate, stagger,
  };
}
