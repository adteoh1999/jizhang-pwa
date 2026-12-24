// AI 记账的面板（v5.0）：写一句就记好，卡上能改分类、撤销。认字在 note-parse.js，账走「记一笔」同一条路。
// openAiSheet 要在点击里「同步」呼叫：输入框的 focus() 在任何 await 之前，iPhone 才会弹键盘。
import { h } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { createBot } from './bot.js';
import { rowParts, rowAmountView } from './home.js';
import { announce } from './announce.js';
import { showToastLater } from './toast.js';
import { whenIdle } from './nav.js';
import { markSaved, reducedMotion, unmarkSaved } from './motion.js';
import { haptic } from '../tg-chrome.js';
import { formatRM, minorToDecimalString } from '../money.js';
import { formatDay, formatDayHeader, todayLocal } from '../dates.js';
import { parseNote, localCategory, fallbackCategory, sameDayTwin, AUTO_CATS, NOT_A_CHOICE, NOTE_TEXT_MAX } from '../note-parse.js';
import { uuid } from '../uuid.js';

const FAILS = {
  amount: '没看到金额。写成「zus 6.9」就能记。',
  foreign: '现在只能记 RM。换成 RM 再写一次。',
  big: '金额太大了，看一下有没有写错。',
};
const NOT_SAVED = '没存成功，再试一次';
const ASK = '这句我认不出，想问 AI。你写的字和分类名称会交给 AI 服务商，一般最多留 30 天。';
const NO_ANSWER = { none: 'AI 也认不出', limit: 'AI 次数用完了', offline: '现在没网络', net: '这次没认出来', slow: '还在问 AI' };
const THINK_MS = 600; // 自己认得出的也想这么久，不然像没反应
const SLOW_MS = 2000; // AI 这么久还没回就先出卡
const LEAD = 132;     // 空面板：圆扣 104＋隔 28（影子跟字才不挤）。变小时照比例
const SMALL = 66 / 104;
const EXAMPLE = '例如 zus 6.9'; // 输入条的灰字

let draft = ''; // 关掉时还没送出的字（重新开 App 就没了）
let seq = 0;

// ---------- 飞来飞去的那颗：首页和面板里的圆扣看起来是同一颗，飞的时候两边都藏起来 ----------
let fly = null; // 同一时间最多一颗：{ el, goal, land, timer }

/** 从 from 飞到 to（画面上的位置），到了叫 land。已经在飞 → 同一颗从现在的位置掉头，上一个 land 不叫了。 */
function flyTo(from, to, land) {
  const at = (r) => `translate(${r.left.toFixed(1)}px, ${r.top.toFixed(1)}px) scale(${(r.width / 104).toFixed(4)})`; // 取整：差一点点小数会当成换了地方、重新飞
  if (!fly) {
    const el = h('div', { class: 'bot bot-fly', 'aria-hidden': 'true' });
    fly = { el };
    el.style.transform = at(from);
    el.addEventListener('transitionend', (e) => { if (e.target === el) landFly(); });
    document.body.append(el);
    createBot(el).tap();
    void el.offsetWidth; // 先画在起点，才飞得起来
  }
  const goal = at(to);
  if (fly.goal === goal && fly.land === land) return; // 去的地方没变
  clearTimeout(fly.timer);
  fly.goal = goal;
  fly.land = land;
  fly.timer = setTimeout(landFly, 900); // 后备：没收到「飞完了」（分页在背景）
  fly.el.style.transform = goal;
}
function landFly() {
  const { el, land, timer } = fly;
  fly = null;
  clearTimeout(timer);
  el.remove();
  land();
}

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const rm = (tx) => formatRM(tx.amount_minor, { sign: 'none' });
const warn = (e) => console.warn(`[ai-sheet] 没存成：${e?.name || 'Error'}`); // 只记种类，不记写了什么

/** ai：js/ai-note.js。day：首页亮着的那天（今天＝null）。homeBot：首页那颗圆扣（home.js），面板开着时让出来。 */
export function openAiSheet(store, { ai, day = null, homeBot }) {
  let closed = false;
  let closePick = () => {}; // 收起正展开的那张「改分类」
  const picked = new Set(); // 他自己选过分类的那几笔：AI 不能换
  let asking = null;        // 正在等他选要不要问 AI：{ el, yes }，好几句等同一个答案

  const face = h('div', { class: 'bot ai-bot', 'aria-hidden': 'true' });
  const bot = createBot(face);
  const keepFocus = (e) => e.preventDefault(); // 按下去不抢走光标，键盘才不会收
  const title = h('p', { class: 'ai-hello-title' }, '写一句，我帮你记');
  const hello = h('div', { class: 'ai-hello' }, title);
  const log = h('div', { class: 'ai-log' });
  const input = h('input', {
    class: 'ai-input', type: 'text', maxlength: NOTE_TEXT_MAX, enterkeyhint: 'send', placeholder: EXAMPLE, 'aria-label': '写一句记账',
    autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', // 店名不要被改成别的字
    on: {
      input: () => typed(),
      keydown: (e) => {
        if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        send();
      },
    },
  });
  const ruler = h('span', { class: 'sr-only ai-hint-width', 'aria-hidden': 'true' }, EXAMPLE); // 量灰字多宽
  const sendBtn = h('button', {
    type: 'button', class: 'ai-send', 'aria-label': '记下来', on: { mousedown: keepFocus, click: () => send() },
  }, icon('arrow-up', 22));
  const dayLine = day ? h('p', { class: 'entry-day', id: `ai-day-${++seq}` }, `记在 ${formatDay(day, todayLocal())}`) : null;
  const stage = h('div', { class: 'ai-stage' }, h('div', { class: 'ai-face' }, face), log, hello);
  const content = h('div', { class: 'ai' }, dayLine, stage,
    h('div', { class: 'ai-bar' }, input, ruler, sendBtn));

  function typed() {
    const has = input.value.trim() !== '';
    sendBtn.disabled = !has;
    bot.look(0, has ? 18 : 0);
  }
  function setInput(text) { input.value = text; typed(); }
  function send() {
    const text = input.value.trim();
    if (text === '') return;
    setInput('');
    record(text);
  }

  /** 圆扣放哪、多大。空的：跟那句话一起在中间偏上，104 放不下（键盘出来、矮的手机）才 66；有讯息：66、最上面。 */
  function place() {
    const talking = log.children.length > 0;
    const room = stage.clientHeight - title.offsetHeight;
    const small = talking || room < LEAD;
    const lead = small ? LEAD * SMALL : LEAD;
    const y = talking ? 0 : Math.max(0, Math.round((room - lead) * 0.4));
    content.classList.toggle('is-small', small);
    content.style.setProperty('--bot-y', `${y}px`);
    if (!talking) content.style.setProperty('--text-y', `${Math.round(y + lead)}px`);
    input.setAttribute('placeholder', ruler.scrollWidth > input.clientWidth ? EXAMPLE.slice(3) : EXAMPLE); // 字开很大、放不下：只写「zus 6.9」
  }

  /** 捲到整个看得到；比讯息区还高就先看到上面。上下各 16 会淡掉（app.css），停的地方要让开。 */
  function reveal(el) {
    const a = el.getBoundingClientRect();
    const b = log.getBoundingClientRect();
    const down = Math.min(a.bottom - b.bottom + 18, a.top - b.top - (a.bottom - a.top > b.bottom - b.top ? 16 : 0));
    if (down > 0) log.scrollTop += down;
  }
  const bubble = (text) => h('p', { class: 'ai-say' }, text);

  async function record(text) {
    closePick();
    input.focus({ preventScroll: true });
    hello.classList.add('is-off');
    hello.inert = true;
    const turn = h('div', { class: 'ai-turn' }, h('p', { class: 'ai-me' }, h('span', { class: 'ai-me-text' }, text)));
    log.append(turn);
    place();
    resettle();
    reveal(turn);
    bot.think();
    const thought = wait(THINK_MS);
    const say = async (line) => {
      await thought;
      if (closed) return;
      turn.append(bubble(line));
      reveal(turn);
      announce(line);
      bot.huh();
      haptic('error');
    };

    const today = todayLocal();
    const id = uuid();
    let r;
    let cats;
    let known;
    let tx;
    try {
      r = parseNote(text, { today, day });
      if (r.fail) { await say(FAILS[r.fail]); return; }
      if (r.rest) setInput(r.rest);
      cats = [...store.categories('expense'), ...store.categories('income')];
      known = localCategory(r, { keywords: store.keywords(), cats, txs: store.transactions() });
      markSaved(id, true); // 存之前就标，首页才认得是刚记的（同「记一笔」）
      tx = await store.saveTransaction({
        id, kind: r.kind, amountMinor: r.amountMinor, categoryId: known ?? fallbackCategory(cats, r.kind), occurredOn: r.occurredOn, note: r.note, byAi: true,
      });
    } catch (e) {
      warn(e);
      unmarkSaved(id);
      if (closed) {
        draft = text;
        showToastLater('刚才那句没存成功，打开 AI 记账再送一次');
      } else if (input.value === (r?.rest ?? '')) setInput(text);
      await say(NOT_SAVED);
      return;
    }
    const hints = [ // 照先后；一张卡最多两行，认不出分类那种排最后（addCard）
      r.rest && '一次写一笔，剩下的按一下就记',
      sameDayTwin(tx, store.transactions()) && `${formatDayHeader(tx.occurred_on, today)}已经有一笔 ${rm(tx)}，同一笔就按撤销`,
    ].filter(Boolean); // 问 AI 之前就看：等的时候又写一样的，不算
    const why = (k) => k && `${NO_ANSWER[k]}，先放「${store.categoryById(tx.category_id).name}」`;
    const asked = known === null && r.note !== '' && await allowed(turn) && askCategory(tx, cats).catch((e) => { warn(e); return 'net'; }); // 已经存好：等多久、关掉都不会丢
    const miss = asked && await Promise.race([asked, wait(SLOW_MS).then(() => 'slow')]);
    await thought;
    if (closed) return;
    const answered = addCard(turn, tx, why(miss), hints);
    haptic('success');
    if (miss !== 'slow') return;
    const late = await asked;
    if (!closed) answered(why(late));
  }

  /** 能不能问 AI。没问过就先说清楚：好几句一起等，说明只有一个、跟着最新那句。关了面板就一直不回（账已经存好）。 */
  async function allowed(turn) {
    const on = await ai.consent();
    if (on !== null) return on;
    if (closed) return false;
    if (!asking) {
      const el = h('div', { class: 'ai-ask', role: 'group' }, h('p', { class: 'ai-ask-text' }, ASK));
      const yes = new Promise((done) => {
        const answer = (ok) => {
          if (el.contains(document.activeElement)) input.focus({ preventScroll: true });
          el.remove();
          asking = null;
          if (ok) bot.think();
          done(ok);
        };
        const button = (label, cls, click) => h('button', { type: 'button', class: `ai-btn pressable${cls}`, on: { mousedown: keepFocus, click } }, label);
        el.append(h('div', { class: 'ai-two' },
          button('可以', ' is-main', async () => { await ai.setConsent(true).catch(warn); answer(true); }),
          button('不用，放「其他」', '', () => answer(false))));
      });
      asking = { el, yes };
      announce(ASK);
    }
    turn.append(asking.el);
    reveal(turn);
    bot.idle();
    return asking.yes;
  }

  /** 问 AI 这笔是什么分类，换上去。回没换成的原因（NO_ANSWER 的键），换好了、不用说的回 null。 */
  async function askCategory(tx, cats) {
    // 只送名字和认出的金额；函数一次最多收 200 字
    const text = `${[...tx.note].slice(0, 180).join('')} ${minorToDecimalString(tx.amount_minor)}`;
    const r = await ai.ask({ text, cats: cats.filter((c) => !AUTO_CATS.includes(c.id)) });
    if (!r.ok) return r.reason === 'off' ? null : r.reason;
    const cat = store.categoryById(r.categoryId);
    if (!cat || cat.deleted || cat.kind !== r.kind || NOT_A_CHOICE.includes(cat.id)) return 'none';
    if (closed && r.kind !== tx.kind) return null; // 看不到卡：收支不偷偷换
    // 看他有没有改过分类，不看时间：撤销再放回去、传上去，时间也会变
    const live = store.transactions().find((t) => t.id === tx.id);
    if (!live || live.category_id !== tx.category_id || picked.has(tx.id)) return null;
    await store.recategorize(tx.id, { kind: r.kind, categoryId: cat.id, ifUpdatedAt: live.updated_at });
    return null;
  }

  /**
   * 记好的那张卡，和撤销以后的那一格。画的都是账现在的样子。miss：AI 没认出来的那句，改了分类就收起来。
   * 回一个函数：先出卡、AI 后来才回时叫（没认出来就给那句话，认出来了给 null）。
   */
  function addCard(turn, first, miss, hints) {
    let tx = first;
    const hintText = [...hints, miss].filter(Boolean).slice(0, 2);
    const hintEls = hintText.map((t) => h('p', { class: 'ai-hint' }, t));
    const missed = hintEls[hints.length]; // 前面两句占满了就没有
    let shown = null;
    const now = () => store.transactions().find((t) => t.id === tx.id);
    const button = (label, onClick, attrs) => h('button', { type: 'button', class: 'ai-btn pressable', ...attrs, on: { click: onClick } }, label);

    const head = h('div', { class: 'ai-card-head' });
    const editBtn = button('改分类', () => {
      const wasOpen = !grid.hidden;
      closePick();
      if (!wasOpen) openPick();
    }, { 'aria-expanded': 'false' });
    const undoBtn = button('撤销', () => change(() => store.deleteTransaction(tx.id)));
    const grid = h('div', { class: 'ai-cats', role: 'group', 'aria-label': '分类', hidden: true });
    const card = h('div', { class: 'ai-card', role: 'group' }, head,
      hintEls,
      h('div', { class: 'ai-two' }, editBtn, undoBtn), grid);
    const backBtn = h('button', { type: 'button', class: 'ai-back', on: { click: () => change(() => store.restoreTransaction(tx.id)) } }, '放回去');
    const undoneText = `撤销了，${rm(tx)} 没有记`;
    const undone = h('div', { class: 'ai-undone' }, h('span', { class: 'ai-undone-text' }, undoneText), backBtn);
    const oops = bubble(NOT_SAVED);
    const dropMiss = () => { if (grid.hidden) missed?.remove(); else if (missed) missed.style.visibility = 'hidden'; }; // 格子开着：先留着位置，不然格子往上跳、会按错

    function openPick() {
      closePick = () => {
        closePick = () => {};
        editBtn.setAttribute('aria-expanded', 'false');
        grid.hidden = true;
        grid.replaceChildren();
        if (missed && missed.style.visibility) missed.remove();
      };
      editBtn.setAttribute('aria-expanded', 'true');
      grid.hidden = false;
      grid.replaceChildren(...store.categories(tx.kind).map((c) => h('button', {
        type: 'button', class: 'ai-cat', 'data-cat': c.id, 'aria-pressed': String(c.id === tx.category_id), on: { click: () => pick(c.id) },
      }, icon(c.icon, 22), h('span', { class: 'ai-cat-name' }, c.name))));
      reveal(turn);
    }
    function pick(categoryId) {
      picked.add(tx.id);
      const had = grid.contains(document.activeElement);
      closePick();
      if (had) editBtn.focus({ preventScroll: true }); // 按的那颗不见了，焦点跟着走。光标还在输入条就不搬，键盘才不会收
      if (categoryId === tx.category_id) return;
      change(() => store.recategorize(tx.id, { kind: tx.kind, categoryId, ifUpdatedAt: now()?.updated_at }));
    }

    // 撤销、放回去、改分类：存不进就说一声，画面不动
    async function change(work) {
      closePick();
      oops.remove();
      try {
        if (await work() === null && now()) throw new Error('Changed'); // 同一下被同步改过
      } catch (e) {
        warn(e);
        turn.append(oops);
        reveal(turn);
        announce(NOT_SAVED);
        return;
      }
      if (!now()) unmarkSaved(tx.id); else if (!closed) markSaved(tx.id, true);
      if (!closed) show();
    }

    function show() {
      const live = now();
      let line = undoneText;
      if (live) {
        const kind = tx.kind;
        tx = live;
        if (!grid.hidden) { // 正在选的时候 AI 才回：格子留着，只换亮的那格
          if (tx.kind !== kind) openPick();
          else for (const b of grid.children) b.setAttribute('aria-pressed', String(b.getAttribute('data-cat') === tx.category_id));
        }
        if (tx.category_id !== first.category_id) dropMiss();
        const cat = store.categoryById(tx.category_id);
        const row = rowParts(tx, cat);
        const amount = rowAmountView(tx, false); // 刚刚自己写的：不管眼睛有没有关
        const when = formatDayHeader(tx.occurred_on, todayLocal());
        head.replaceChildren(row.mark,
          h('span', { class: 'home-row-text' }, h('span', { class: 'home-row-name' }, row.name),
            h('span', { class: 'pk-gmeta ai-card-sub' }, h('span', { class: 'pk-gmeta-in' }, // 一行放得下中间一个点，放不下日子换行（同 Pocket 清单）
              tx.note ? h('span', { class: 'nb' }, tx.note) : null, h('span', { class: 'nb' }, when)))),
          h('span', { class: amount.cls }, amount.text));
        line = ['记好了', row.name, tx.note, rm(tx), when].filter(Boolean).join('，');
        bot.happy();
      } else bot.idle();
      const next = live ? card : undone;
      if (next !== shown) {
        if (shown === null) line = [line, ...hintText].join('，'); // 小字只念一次
        const had = shown?.contains(document.activeElement);
        shown?.remove();
        turn.append(next);
        shown = next;
        if (had) (live ? undoBtn : backBtn).focus({ preventScroll: true });
      }
      reveal(turn);
      announce(line);
    }
    show();
    return (late) => {
      if (!late) dropMiss(); else if (missed) missed.textContent = late;
      const live = now();
      if (live && live.category_id !== tx.category_id) show(); // 他自己改过、撤销了：账没变，卡不动
      else if (late && missed?.isConnected) announce(late);
    };
  }

  bot.start();
  setInput(draft);
  const from = homeBot.rect();
  homeBot.hide();
  const sheet = openSheet({
    title: 'AI 记账',
    content,
    rightAction: { label: '完成', bold: true, onClick: () => sheet.close() },
    onClosed: () => {
      closed = true;
      draft = input.value;
      bot.stop();
      window.visualViewport?.removeEventListener('resize', onKeyboard);
      window.visualViewport?.removeEventListener('scroll', onKeyboard);
      const back = () => homeBot.show();
      if (reducedMotion()) { whenIdle(back); return; }
      const here = face.getBoundingClientRect();
      face.classList.add('is-away');
      flyTo(here, homeBot.rect(), back);
      whenIdle(() => { // 首页退场播完才重画，位置可能变了
        if (fly?.land !== back) return;
        const home = homeBot.rect();
        if (home.width) flyTo(null, home, back); else landFly(); // 已经切到别的分页：量不到，直接收掉
      });
    },
  });
  sheet.panel.classList.add('is-ai');
  if (dayLine) sheet.panel.setAttribute('aria-describedby', dayLine.id);
  sheet.overlay.addEventListener('pointerdown', (e) => { if (!face.contains(e.target)) bot.lookAt(e.clientX, e.clientY); });
  input.focus({ preventScroll: true }); // 必须同步

  // 面板里那颗停好以后在画面上哪里。面板还在往上滑，所以只量它在面板里的位置
  const seat = () => {
    const p = sheet.panel.getBoundingClientRect();
    const b = face.getBoundingClientRect();
    return { left: b.left, top: sheet.overlay.clientHeight - sheet.panel.offsetHeight + b.top - p.top, width: b.width };
  };
  const arrive = () => face.classList.remove('is-away');
  function resettle() { if (fly) flyTo(null, seat(), arrive); } // 飞到一半换了大小：改去新的位置

  // 键盘出来、收起：重新放一次（高度是 sheet.js 量的，它的监听先跑）。
  // 触控手机一打开先垫一个估计的高度：光标落在键盘会盖住的地方，iPhone 会把整页往上推。量到真的、或 0.7 秒都没有就拿掉
  let guess = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  function onKeyboard() {
    const up = parseInt(sheet.panel.style.getPropertyValue('--keyboard'), 10) > 0;
    if (up) guess = false;
    if (!guess) sheet.panel.style.removeProperty('--keyboard-guess');
    place();
    resettle();
    const last = log.children[log.children.length - 1];
    if (last) reveal(last);
  }
  if (guess) {
    sheet.panel.style.setProperty('--keyboard-guess', `${Math.round(window.innerHeight * 0.42)}px`);
    setTimeout(() => { guess = false; if (!closed) onKeyboard(); }, 700);
  }
  window.visualViewport?.addEventListener('resize', onKeyboard);
  window.visualViewport?.addEventListener('scroll', onKeyboard);
  onKeyboard();

  if (!reducedMotion()) {
    face.classList.add('is-away');
    flyTo(from, seat(), arrive);
  }

  return { close: sheet.close };
}
