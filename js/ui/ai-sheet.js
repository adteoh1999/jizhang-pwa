// AI 记账的面板（v5.0）：写一句就记好，卡上能改分类、撤销。认字在 note-parse.js，账走「记一笔」同一条路。
// openAiSheet 要在点击里「同步」呼叫：输入框的 focus() 在任何 await 之前，iPhone 才会弹键盘。
import { h } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { createBot } from './bot.js';
import { rowParts, rowAmountView } from './home.js';
import { announce } from './announce.js';
import { whenIdle } from './nav.js';
import { markSaved, unmarkSaved } from './motion.js';
import { haptic } from '../tg-chrome.js';
import { formatRM } from '../money.js';
import { formatDay, formatDayHeader, todayLocal } from '../dates.js';
import { parseNote, localCategory, fallbackCategory, sameDayTwin, NOTE_TEXT_MAX } from '../note-parse.js';
import { uuid } from '../uuid.js';

const EXAMPLES = ['zus 6.9', 'grab 12', '昨天 打油 50'];
const FAILS = {
  amount: '没看到金额。写成「zus 6.9」就能记。',
  foreign: '现在只能记 RM。换成 RM 再写一次。',
  big: '金额太大了，看一下有没有写错。',
};
const NOT_SAVED = '没存成功，再试一次';
const THINK_MS = 600; // 自己认得出的也想这么久，不然像没反应

let draft = ''; // 关掉时还没送出的字（重新开 App 就没了）
let seq = 0;

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const rm = (tx) => formatRM(tx.amount_minor, { sign: 'none' });
const warn = (e) => console.warn(`[ai-sheet] 没存成：${e?.name || 'Error'}`); // 只记种类，不记写了什么

/** day：首页亮着的那天（今天＝null）。homeBot：首页那颗圆扣（home.js），面板开着时让出来。 */
export function openAiSheet(store, { day = null, homeBot }) {
  let closed = false;
  let closePick = () => {}; // 收起正展开的那张「改分类」

  const face = h('div', { class: 'bot ai-bot', 'aria-hidden': 'true' });
  const bot = createBot(face);
  const keepFocus = (e) => e.preventDefault(); // 按下去不抢走光标，键盘才不会收
  const examples = EXAMPLES.map((t) => h('button', {
    type: 'button', class: 'ai-eg pressable', on: { mousedown: keepFocus, click: () => { record(t); } },
  }, t));
  const hello = h('div', { class: 'ai-hello' },
    h('p', { class: 'ai-hello-title' }, '写一句，我帮你记'),
    h('p', { class: 'ai-hello-sub' }, '店名和金额就够了'),
    h('div', { class: 'ai-egs' }, examples));
  const log = h('div', { class: 'ai-log' });
  const input = h('input', {
    class: 'ai-input', type: 'text', maxlength: NOTE_TEXT_MAX, enterkeyhint: 'send', placeholder: '例如 zus 6.9', 'aria-label': '写一句记账',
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
  const sendBtn = h('button', {
    type: 'button', class: 'ai-send', 'aria-label': '记下来', on: { mousedown: keepFocus, click: () => send() },
  }, icon('arrow-up', 22));
  const dayLine = day ? h('p', { class: 'entry-day', id: `ai-day-${++seq}` }, `记在 ${formatDay(day, todayLocal())}`) : null;
  const content = h('div', { class: 'ai' }, dayLine,
    h('div', { class: 'ai-stage' }, h('div', { class: 'ai-face' }, face), log, hello),
    h('div', { class: 'ai-bar' }, input, sendBtn));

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

  /** 捲到整个看得到；比讯息区还高就先看到上面。 */
  function reveal(el) {
    const a = el.getBoundingClientRect();
    const b = log.getBoundingClientRect();
    const down = Math.min(a.bottom - b.bottom + 18, a.top - b.top);
    if (down > 0) log.scrollTop += down;
  }
  const bubble = (text) => h('p', { class: 'ai-say' }, text);

  async function record(text) {
    closePick();
    input.focus({ preventScroll: true });
    content.classList.add('is-small');
    hello.classList.add('is-off');
    hello.inert = true;
    const turn = h('div', { class: 'ai-turn' }, h('p', { class: 'ai-me' }, h('span', { class: 'ai-me-text' }, text)));
    log.append(turn);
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
    const r = parseNote(text, { today, day });
    if (r.fail) { await say(FAILS[r.fail]); return; }
    if (r.rest) setInput(r.rest);

    const cats = [...store.categories('expense'), ...store.categories('income')];
    const categoryId = localCategory(r, { keywords: store.keywords(), cats, txs: store.transactions() }) ?? fallbackCategory(cats, r.kind);
    const id = uuid();
    let tx;
    markSaved(id, true); // 存之前就标，首页才认得是刚记的（同「记一笔」）
    try {
      tx = await store.saveTransaction({
        id, kind: r.kind, amountMinor: r.amountMinor, categoryId, occurredOn: r.occurredOn, note: r.note, byAi: true,
      });
    } catch (e) {
      warn(e);
      unmarkSaved(id);
      if (closed) draft = text;
      else if (input.value === r.rest) setInput(text);
      await say(NOT_SAVED);
      return;
    }
    const hints = [
      sameDayTwin(tx, store.transactions()) && `${formatDayHeader(tx.occurred_on, today)}已经有一笔 ${rm(tx)}，同一笔就按撤销`,
      r.rest && '一次写一笔，剩下的按一下就记',
    ].filter(Boolean);
    await thought;
    if (closed) return;
    addCard(turn, tx, hints);
    haptic('success');
  }

  /** 记好的那张卡，和撤销以后的那一格。画的都是账现在的样子。 */
  function addCard(turn, first, hints) {
    let tx = first;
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
      hints.map((t) => h('p', { class: 'ai-hint' }, t)),
      h('div', { class: 'ai-two' }, editBtn, undoBtn), grid);
    const backBtn = h('button', { type: 'button', class: 'ai-back', on: { click: () => change(() => store.restoreTransaction(tx.id)) } }, '放回去');
    const undoneText = `撤销了，${rm(tx)} 没有记`;
    const undone = h('div', { class: 'ai-undone' }, h('span', { class: 'ai-undone-text' }, undoneText), backBtn);
    const oops = bubble(NOT_SAVED);

    function openPick() {
      closePick = () => {
        closePick = () => {};
        editBtn.setAttribute('aria-expanded', 'false');
        grid.hidden = true;
        grid.replaceChildren();
      };
      editBtn.setAttribute('aria-expanded', 'true');
      grid.hidden = false;
      grid.replaceChildren(...store.categories(tx.kind).map((c) => h('button', {
        type: 'button', class: 'ai-cat', 'aria-pressed': String(c.id === tx.category_id), on: { click: () => pick(c.id) },
      }, icon(c.icon, 22), h('span', { class: 'ai-cat-name' }, c.name))));
      reveal(turn);
    }
    function pick(categoryId) {
      closePick();
      editBtn.focus({ preventScroll: true });
      if (categoryId === tx.category_id) return;
      change(() => store.recategorize(tx.id, { kind: tx.kind, categoryId, ifUpdatedAt: now()?.updated_at }));
    }

    // 撤销、放回去、改分类：存不进就说一声，画面不动
    async function change(work) {
      closePick();
      oops.remove();
      try {
        await work();
      } catch (e) {
        warn(e);
        turn.append(oops);
        reveal(turn);
        announce(NOT_SAVED);
        return;
      }
      if (now()) markSaved(tx.id, true); else unmarkSaved(tx.id);
      if (!closed) show();
    }

    function show() {
      const live = now();
      let line = undoneText;
      if (live) {
        tx = live;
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
      }
      const next = live ? card : undone;
      if (next !== shown) {
        const swap = shown !== null;
        if (swap) shown.remove();
        turn.append(next);
        shown = next;
        if (swap) (live ? undoBtn : backBtn).focus({ preventScroll: true }); // 按的那颗不见了，焦点跟着走
      }
      reveal(turn);
      announce(line);
    }
    show();
  }

  bot.start();
  setInput(draft);
  homeBot.hide();
  const sheet = openSheet({
    title: 'AI 记账',
    content,
    rightAction: { label: '完成', bold: true, onClick: () => sheet.close() },
    onClosed: () => {
      closed = true;
      draft = input.value;
      bot.stop();
      whenIdle(() => homeBot.show());
    },
  });
  sheet.panel.classList.add('is-ai');
  if (dayLine) sheet.panel.setAttribute('aria-describedby', dayLine.id);
  sheet.overlay.addEventListener('pointerdown', (e) => { if (!face.contains(e.target)) bot.lookAt(e.clientX, e.clientY); });
  input.focus({ preventScroll: true }); // 必须同步

  return { close: sheet.close };
}
