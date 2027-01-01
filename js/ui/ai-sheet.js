// 「AI 记账」整页（v6.0）：写一句就记好，一句可以好几笔。认字在 note-parse.js，答案卡在 ai-answer.js，账走「记一笔」同一条路。
// 拍单据、传截图（v6.2）在 ai-photo.js。
import { h } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { createBot } from './bot.js';
import { endFly } from './note-card.js';
import { answerCard, bits, dayShort, noWeekday, NOT_SAVED, rm, warn } from './ai-answer.js';
import { createPhotos, saving } from './ai-photo.js';
import { readPhoto } from './photo-file.js';
import { openEntrySheet } from './entry-sheet.js';
import { defaultStorage, readHidden } from './home.js';
import { announce } from './announce.js';
import { showToastLater } from './toast.js';
import { money } from './pocket-card.js';
import { markSaved, unmarkSaved, reducedMotion } from './motion.js';
import { whenIdle } from './nav.js';
import { minorToDecimalString } from '../money.js';
import { formatDay, todayLocal } from '../dates.js';
import { parseNotes, localCategory, wordCategory, fallbackCategory, sameDayTwin, oftenNoted, AUTO_CATS, NOT_A_CHOICE, NOTE_TEXT_MAX } from '../note-parse.js';
import { uuid } from '../uuid.js';

const FAILS = {
  amount: '没看到金额。写成「zus 6.9」就能记。',
  foreign: '现在只能记 RM。换成 RM 再写一次。',
  big: '金额太大了，看一下有没有写错。',
};
/** 第一次问 AI 以前说清楚：文字、图各问各的、各记各的。 */
const ASK = {
  note: { text: '你写的字和分类名称会交给 AI 服务商，一般最多留 30 天。', no: '不用，放「其他」' },
  photo: { title: '看图要问 AI。', text: '你传的图会交给 AI 服务商，认金额、店名和日期。一般最多留 30 天，我们不存。', no: '不用' },
};
const TRY = '打油 80，Toll 6.5，Mamak 18';
const HINTS = ['写一句，例如 zus 6.9', '例如 zus 6.9', 'zus 6.9']; // 输入条的灰字：放不下就用短的
const NOTED_KEY = 'jizhang.aiNoted'; // 用这一页记成功几次，数到 3 就不再数
const NOTED_ENOUGH = 3;
// 时间照设计档 sizes.json
const UP_MS = 380;     // 打开以后圆扣才冒出来
const DUCK_MS = 200;   // 圆扣先躲好，才搬到下一张卡
const FIRST_MS = 820;  // 第一句最早什么时候出答案，之后的 620。自己认得出的也想这么久，不然像没反应
const NEXT_MS = 620;
const SLOW_MS = 2000;  // AI 这么久还没回就先出卡
const KEYS_MS = 700;   // 键盘这么久还没出来就是没有（外接键盘）

let draft = ''; // 关掉时还没送出的字（重新开 App 就没了）
let seq = 0;

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** 好几行接成一行。下一行是数字开头就空一格，不然「2，150」会当成一笔。 */
const oneLine = (text) => text.trim().replace(/[\s，,、；;]*\n\s*(?=[\d０-９])/g, '， ').replace(/[\s，,、；;]*\n\s*/g, '，');

/**
 * ai、aiPhoto：js/ai-note.js。day：首页亮着的那天（今天＝null）。homeBot：首页那颗圆扣（home.js），整页盖着时停下来。
 * read、refresh、fuel：见 ai-photo.js。onAddCategory：给「改金额、日期」那个面板（entry-sheet.js）。
 */
export function openAiSheet(store, { ai, aiPhoto, read = readPhoto, refresh, fuel = null, onAddCategory, day = null, homeBot, storage = defaultStorage() }) {
  let closed = false;
  let waiting = 0;   // 还在想的有几句
  const asking = {}; // 正在等他选要不要问 AI：note、photo 各一个
  let typing = 0;    // 「试试看」正在一个字一个字放
  let whole = null;  // 它放完会是哪一句
  let moving = 0;    // 圆扣正要搬过去
  let nodding = 0;   // 等一下要眨两下
  let guess = 0;     // 键盘还没量到，先垫一个估计的高度
  let last = null;   // 最后那一句

  // ---------- 画面 ----------
  const face = h('div', { class: 'bot', 'aria-hidden': 'true' });
  const bot = createBot(face, { coins: 3 });
  const dayLine = h('p', { class: 'aip-day', id: `aip-day-${++seq}` });
  const hero = h('div', { class: 'aip-hero' }, h('div', { class: 'aip-hero-card' },
    h('p', { class: 'aip-hero-title' }, day ? '这天花了什么？' : '今天花了什么？'),
    h('p', { class: 'aip-hero-text' }, h('span', null, bits('中文、英文都行，几笔一起写也可以。')), h('span', null, bits('单据、截图直接丢给我。')))));
  const often = noted() >= NOTED_ENOUGH
    ? oftenNoted(store.transactions(), { today: todayLocal(), cats: allCats() }).map((one) => tryRow(
      store.categoryById(one.categoryId)?.icon ?? 'other', one.note,
      h('span', { class: 'aip-try-a' }, money(one.amountMinor, readHidden(storage))),
      () => record(`${one.note} ${minorToDecimalString(one.amountMinor)}`, one)))
    : null;
  const tries = often ?? [['pen', TRY, () => fill(TRY)], ['slip', '拍一张单据', () => photos.pick(true)], ['shot', '选一张付款截图', () => photos.pick(false)]]
    .map(([name, text, click]) => tryRow(name, text, icon('arrow-right', 20), click));
  const triesHead = h('h3', { class: 'aip-tries-head' }, often ? ['你常记的', h('span', null, '按一下就记')] : '试试看');
  const triesBox = h('div', { class: 'aip-tries' }, tries);
  const hello = h('div', { class: 'aip-hello' },
    h('p', { class: 'aip-h1', 'aria-hidden': 'true' }, 'AI 记账'), dayLine, hero, // 读屏念上面那个标题
    tries.length ? [triesHead, triesBox] : null);
  const log = h('div', { class: 'aip-log' });
  const stage = h('div', { class: 'aip-stage' }, hello, log);

  const input = h('textarea', {
    class: 'aip-input', rows: 1, maxlength: 1000, enterkeyhint: 'send', 'aria-label': '写一句记账',
    autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', // 店名不要被改成别的字
    on: {
      input: () => {
        stopTyping();
        if (input.value.includes('\n')) input.value = oneLine(input.value); // 贴上好几行
        typed();
      },
      keydown: (e) => {
        if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        send();
      },
    },
  });
  const ruler = h('span', { class: 'sr-only aip-ruler', 'aria-hidden': 'true' }); // 量灰字多宽
  const goBtn = h('button', {
    type: 'button', class: 'aip-go pressable', 'aria-label': '记下来', on: { mousedown: (e) => e.preventDefault(), click: () => send() }, // 不抢走光标，键盘才不会收
  }, icon('arrow-up', 22));
  const box = h('div', {
    class: 'aip-in',
    on: {
      mousedown: (e) => {
        if (e.target.closest('.aip-pic')) return; // 不抢光标、不先弹键盘
        const on = document.activeElement === input;
        if (e.target === input && (on || !touch)) return; // 浏览器自己会放光标
        e.preventDefault();
        if (on) return;
        if (touch) padKeyboard(); // 先垫高再给光标：光标落在键盘会盖住的地方，iPhone 会把整页往上推
        input.focus({ preventScroll: true });
      },
    },
  }, input, ruler);
  const bar = h('div', { class: 'aip-bar' }, box, goBtn);
  const root = h('div', { class: 'aip' }, stage, bar);
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  function tryRow(name, text, end, click) {
    return h('button', { type: 'button', class: 'aip-try pressable', on: { click } },
      h('span', { class: 'aip-try-ic' }, icon(name, 21)), h('span', { class: 'aip-try-t' }, text), end);
  }
  function allCats() { return [...store.categories('expense'), ...store.categories('income')]; }
  function noted() { try { return Number(storage?.getItem(NOTED_KEY)) || 0; } catch { return 0; } }
  function countNoted() {
    const n = noted();
    if (n >= NOTED_ENOUGH) return;
    try { storage?.setItem(NOTED_KEY, String(n + 1)); } catch { /* 存不了：下次照样看到「试试看」 */ }
  }
  function writeDay() {
    const today = todayLocal();
    const text = formatDay(day ?? today, today);
    dayLine.replaceChildren(...(day ? [`记在 ${text}`] : [h('span', { class: 'pk-gmeta-in' }, h('span', { class: 'nb' }, '记在今天'), h('span', { class: 'nb' }, noWeekday(text)))]));
  }

  // ---------- 圆扣坐哪：一定只有一颗，手和它一起 ----------
  const seats = []; // 画面上的座位和手
  function makeSeat(host, size = '') {
    const made = [
      h('div', { class: `aip-seat${size}`, 'aria-hidden': 'true', on: { click: () => { if (waiting === 0) bot.wink(2); } } }),
      ...['l', 'r'].map((side) => h('span', { class: `aip-hand is-${side}${size}`, 'aria-hidden': 'true' })),
    ];
    host.prepend(...made);
    seats.push(...made);
    return made;
  }
  const rise = (made) => { for (const el of made) el.classList.add('is-up'); };
  function sit(host) {
    clearTimeout(moving);
    for (const el of seats) el.classList.remove('is-up');
    const next = makeSeat(host);
    const move = () => {
      next[0].append(face);
      for (const el of seats) if (!next.includes(el)) el.remove();
      void face.offsetWidth; // 先画在卡后面，才升得上来
      rise(next);
    };
    if (reducedMotion()) move(); else moving = setTimeout(move, DUCK_MS);
  }

  // ---------- 输入条 ----------
  function typed() {
    const has = input.value.trim() !== '';
    goBtn.disabled = !has;
    restGaze();
    const was = input.style.height;
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight}px`; // 最多几行交给样式
    if (input.style.height !== was) settle();
  }
  function restGaze() { bot.look(0, input.value.trim() !== '' ? 18 : 0); }
  function setInput(text) { input.value = text; typed(); }
  function send() {
    const text = whole ?? input.value.trim(); // 还没放完就送出：记整句
    if (text === '') return;
    setInput('');
    record(text);
  }
  function stopTyping() { clearInterval(typing); whole = null; }
  function fill(text) {
    stopTyping();
    whole = text;
    const chars = reducedMotion() ? [text] : [...text];
    let n = 0;
    const step = () => {
      n += 1;
      setInput(chars.slice(0, n).join(''));
      if (n < chars.length) return;
      stopTyping();
      announce('写好了，按「记下来」就记');
    };
    typing = setInterval(step, 12);
    step();
  }

  // ---------- 放得下多少：键盘出来、矮的手机、输入条长高 ----------
  const px = (name) => parseInt(sheet.panel.style.getPropertyValue(name), 10) || 0;
  function place() {
    const keys = guess !== 0 || px('--keyboard') > 0;
    root.classList.toggle('is-kb', keys);
    for (const el of [triesHead, ...tries]) el.inert = keys;
    if (last) return; // 开始写了，这些都收起来了
    const room = stage.clientHeight;
    if (!keys) { // 离输入条不到 16 的那列不出现（输入条在中间那块下面 10）
      triesHead.hidden = false;
      for (const el of tries) el.hidden = false;
      const fits = tries.map((el) => el.offsetTop + el.offsetHeight <= room - 6);
      tries.forEach((el, i) => { el.hidden = !fits[i]; });
      triesHead.hidden = !fits.includes(true);
    }
    // 最多移到卡在小标题下面；很窄的手机、字很大时小标题会伸到圆扣那边，就停在圆扣顶在它下面
    const most = hero.offsetTop - (sheet.titleEl.offsetWidth > window.innerWidth - 310 ? 75 : 46);
    const up = Math.max(0, Math.min(hero.offsetTop + hero.offsetHeight - room, most));
    hello.style.setProperty('--up', `${-up || 0}px`);
    sheet.panel.classList.toggle('has-title', up > 0);
  }
  function settle() {
    place();
    if (last) reveal(last);
  }
  /** 捲到整个看得到；比讯息区还高就先看到上面（写得很长、字很大：答案卡至少露出下半边）。上下各 16 会淡掉（app.css），停的地方要让开。 */
  function reveal(el) {
    const a = el.getBoundingClientRect();
    const b = log.getBoundingClientRect();
    const high = b.bottom - b.top;
    const card = el.querySelector('.aip-answer');
    const down = a.bottom - a.top <= high ? a.bottom - b.bottom + 20
      : Math.max(a.top - b.top - 16, card ? card.getBoundingClientRect().top - b.top - high / 2 : 0);
    if (down <= 0) return;
    const top = log.scrollTop + down;
    if (log.scrollTo) log.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' }); else log.scrollTop = top;
  }
  function endGuess() {
    clearTimeout(guess);
    guess = 0;
    sheet.panel.style.removeProperty('--keyboard-guess');
  }
  function padKeyboard() {
    clearTimeout(guess);
    sheet.panel.style.setProperty('--keyboard-guess', `${Math.round(window.innerHeight * 0.42)}px`);
    guess = setTimeout(() => { endGuess(); settle(); }, KEYS_MS);
    settle();
  }
  function onKeyboard() { // 高度是 sheet.js 量的，它的监听先跑
    if (px('--keyboard') > 0) endGuess();
    settle();
  }

  // ---------- 记 ----------
  const page = {
    bar, closePick: () => {}, toast: null, isClosed: () => closed, reveal,
    happy: (n) => { clearTimeout(nodding); if (waiting === 0) bot.happy(n); }, // 别句还在想：不打断
    idle: () => { if (waiting === 0) bot.idle(); },
    huh: () => { if (waiting === 0) bot.huh(); },
    nod: () => { nodding = setTimeout(() => { if (!closed && waiting === 0) bot.wink(2); }, 260); }, // 没有记：眨两下，没有硬币
    focus: () => sheet.panel.focus({ preventScroll: true }),
    edit: (tx, onDone) => { openEntrySheet(store, { transaction: tx, onAddCategory, toastHost: bar, onClosed: onDone }); },
    watch: (fn) => { offs.push(store.subscribe(fn)); },
    cats: allCats, countNoted, begin, askFirst, gaze,
  };
  const offs = [];
  const photos = createPhotos(store, page, { ai: aiPhoto, read, refresh, fuel, day, storage });
  box.prepend(photos.button);
  bar.append(...photos.inputs);

  /** 开新的一段：上面是他写的、传的，下面一张答案卡。圆扣搬过来，捲到看得到。 */
  function begin(me, photo = null) {
    const first = last === null;
    page.closePick();
    if (hello.contains(document.activeElement)) page.focus();
    hello.classList.add('is-out');
    hello.inert = true;
    sheet.panel.classList.add('has-title');
    const card = answerCard(store, page, photo);
    const answer = h('div', { class: 'aip-answer' }, card.el);
    const turn = h('div', { class: 'aip-turn' }, me, answer);
    last = turn;
    log.append(turn);
    sit(answer);
    reveal(turn);
    return { card, turn, first };
  }
  /** 圆扣看着上面那张图：右上、右边，来回看。只看最后那段的；他在打字就看输入条。回停下来的函数。 */
  function gaze(turn) {
    let n = 0;
    let t = 0;
    const look = () => {
      if (closed || turn !== last) return;
      if (input.value.trim() === '' || document.activeElement !== input) bot.look(13, n % 2 ? 1 : -19);
      n += 1;
      if (!reducedMotion()) t = setTimeout(look, 520);
    };
    if (reducedMotion()) look(); else t = setTimeout(look, 260);
    return () => { clearTimeout(t); if (!closed && turn === last) restGaze(); };
  }

  /** quick：按「你常记的」那一列，已经认好的那一笔。 */
  async function record(text, quick = null) {
    stopTyping();
    let ready = wait(last ? NEXT_MS : FIRST_MS);
    const { card, turn } = begin(h('p', { class: 'aip-me' }, h('span', { class: 'aip-bubble' }, text)));
    waiting += 1;
    bot.think();

    let rest = '';
    const fail = async (line) => { // 记不成：那句放回输入条，不用重打。已经在写下一句就不盖掉
      await ready;
      waiting -= 1;
      if (closed) {
        draft = rest && draft.startsWith(rest) ? text + draft.slice(rest.length) : oneLine([text, draft].filter(Boolean).join('\n'));
        if (line === NOT_SAVED) showToastLater('刚才那句没存成功，打开 AI 记账再送一次');
        return;
      }
      if (input.value === rest) setInput(text);
      card.fail(line);
      reveal(turn);
      announce(line);
      page.huh();
    };

    const today = todayLocal();
    let cats;
    let items = [];
    try {
      const r = quick ? { items: [{ ...quick, occurredOn: day ?? today }], rest } : parseNotes(text, { today, day });
      if (r.fail) { await fail(FAILS[r.fail]); return; }
      rest = r.rest;
      if (rest) setInput(rest);
      cats = allCats();
      const txs = store.transactions();
      const keywords = store.keywords();
      items = r.items.map((n) => {
        const known = n.categoryId ?? localCategory(n, { keywords, cats, txs }) ?? wordCategory(n, cats);
        return {
          id: uuid(), joined: n.joined, unsure: known === null && n.note !== '', miss: null,
          input: { kind: n.kind, amountMinor: n.amountMinor, categoryId: known ?? fallbackCategory(cats, n.kind), occurredOn: n.occurredOn, note: [...n.note].slice(0, NOTE_TEXT_MAX).join(''), byAi: true },
          // 跟存之前的账比：同一句里两笔一样的不算
          twin: sameDayTwin({ kind: n.kind, amount_minor: n.amountMinor, occurred_on: n.occurredOn }, txs) ? `${dayShort(n.occurredOn, today)}已经有一笔 ${rm(n.amountMinor)}` : '',
        };
      });
      for (const i of items) markSaved(i.id, true); // 存之前就标，首页才认得是刚记的（同「记一笔」）
      const saved = await saving(store.saveTransactions(items.map((i) => ({ id: i.id, ...i.input }))));
      items.forEach((i, n) => { i.tx = saved[n]; i.first = i.tx.category_id; }); // 存好以后不再做会出错的事：不然会说没存成、再送就变两份
    } catch (e) {
      warn(e);
      for (const i of items) unmarkSaved(i.id);
      await fail(NOT_SAVED);
      return;
    }
    countNoted();

    let shown = false;
    const unsure = items.filter((i) => i.unsure);
    if (unsure.length > 0) {
      let ok = await ai.consent();
      if (ok === null) {
        await ready;
        ok = !closed && await explain(card, turn, items.length > 1);
        if (ok) ready = wait(NEXT_MS);
      }
      if (ok) { // 已经存好：等多久、关掉都不会丢。一笔问一次、同时问
        const answers = unsure.map(async (i) => {
          i.miss = 'slow';
          const miss = await askCategory(i, cats).catch((e) => { warn(e); return 'net'; });
          if (shown) { if (!closed) card.late(i, miss); } else i.miss = miss;
        });
        await Promise.race([Promise.all(answers), wait(SLOW_MS)]);
      }
    }
    await ready;
    waiting -= 1;
    if (closed) return;
    shown = true;
    card.done(items, rest !== '');
    reveal(turn);
  }

  async function explain(card, turn, many) {
    waiting -= 1;
    page.idle();
    const ok = await askFirst('note', card, turn, many ? '有的我认不出，想问 AI。' : '这句我认不出，想问 AI。');
    waiting += 1;
    if (!closed) bot.think();
    return ok;
  }
  /** 没问过就先说清楚：好几段一起等同一个答案，说明只有一个、在最新那张卡上。关了这一页就一直不回（打字的已经存好，图就丢掉）。 */
  function askFirst(kind, card, turn, title = ASK[kind].title) {
    const n = [...log.children].indexOf(turn);
    const fresh = !asking[kind];
    if (fresh) asking[kind] = makeAsk(kind);
    const it = asking[kind];
    if (n > it.n) {
      it.card?.wait();
      Object.assign(it, { n, card });
      it.title.replaceChildren(...bits(title));
      card.ask(it.el);
      reveal(turn);
      if (fresh) announce(title + ASK[kind].text);
    }
    return it.answer;
  }
  function makeAsk(kind) {
    const title = h('p', { class: 'aip-ask-title' });
    const el = h('div', { class: 'aip-ask' }, title, h('p', { class: 'aip-ask-text' }, bits(ASK[kind].text)));
    const it = { el, title, n: -1, card: null };
    it.answer = new Promise((done) => {
      const answer = (ok) => {
        if (asking[kind] !== it) return;
        if (el.contains(document.activeElement)) page.focus();
        asking[kind] = null;
        it.card.wait();
        done(ok);
      };
      const button = (label, cls, click) => h('button', { type: 'button', class: `pressable${cls}`, on: { click } }, label);
      el.append(h('div', { class: `aip-ask-two${kind === 'photo' ? ' is-even' : ''}` },
        button('可以', ' is-main', async () => { await (kind === 'photo' ? aiPhoto : ai).setConsent(true).catch(warn); answer(true); }),
        button(ASK[kind].no, '', () => answer(false))));
    });
    return it;
  }

  /** 问 AI 这笔是什么分类，换上去。回没换成的原因（ai-answer.js 的 NO_ANSWER），换好了、不用说的回 null。 */
  async function askCategory(i, cats) {
    const { tx } = i;
    // 只送名字和认出的金额；函数一次最多收 200 字
    const text = `${[...tx.note].slice(0, 180).join('')} ${minorToDecimalString(tx.amount_minor)}`;
    const r = await ai.ask({ text, cats: cats.filter((c) => !AUTO_CATS.includes(c.id)) });
    if (!r.ok) return r.reason === 'off' ? null : r.reason;
    const cat = store.categoryById(r.categoryId);
    if (!cat || cat.deleted || cat.kind !== r.kind || NOT_A_CHOICE.includes(cat.id)) return 'none';
    if (closed && r.kind !== tx.kind) return null; // 看不到卡：收支不偷偷换
    // 看他有没有改过分类，不看时间：撤销再放回去、传上去，时间也会变
    const live = store.transactions().find((t) => t.id === i.id);
    if (!live || live.category_id !== i.first || i.picked) return null;
    await store.recategorize(i.id, { kind: r.kind, categoryId: cat.id, ifUpdatedAt: live.updated_at });
    return null;
  }

  // ---------- 开、关 ----------
  endFly();
  const mine = homeBot.hide({ stay: true }) !== false; // 别的面板借走了：不还
  const sheet = openSheet({
    title: 'AI 记账',
    leftAction: { label: '返回', icon: 'chevron-left', onClick: () => sheet.close() },
    full: true,
    content: root,
    onClosed: () => {
      closed = true;
      clearTimeout(moving);
      draft = input.value;
      stopTyping();
      page.toast?.close();
      photos.close();
      for (const off of offs) off();
      bot.stop({ still: true });
      document.removeEventListener('visibilitychange', writeDay);
      window.visualViewport?.removeEventListener('resize', onKeyboard);
      window.visualViewport?.removeEventListener('scroll', onKeyboard);
      if (mine) whenIdle(() => homeBot.show({ smile: true })); // 整页退场播完，看得到了才笑
    },
  });
  const { panel } = sheet;
  panel.classList.add('is-ai');
  panel.setAttribute('tabindex', '-1');
  panel.setAttribute('aria-describedby', dayLine.id);
  if (day) sheet.titleEl.append(h('small', { class: 'aip-title-day', 'aria-hidden': 'true' }, `记在 ${noWeekday(formatDay(day, todayLocal()))}`));
  sheet.overlay.addEventListener('pointerdown', (e) => { if (!face.contains(e.target)) bot.lookAt(e.clientX, e.clientY); });
  // 键盘开着按别的钮（卡上的、提示条的）：键盘不收，高度才不会跳。按空白的地方才收
  panel.addEventListener('mousedown', (e) => { if (document.activeElement === input && e.target.closest('button')) e.preventDefault(); });

  makeSeat(hero, ' is-big')[0].append(face);
  if (reducedMotion()) rise(seats); else moving = setTimeout(() => rise(seats), UP_MS);
  bot.start();
  writeDay();
  document.addEventListener('visibilitychange', writeDay); // 开着过了半夜
  const hint = HINTS.find((text) => { ruler.textContent = text; return ruler.scrollWidth <= input.clientWidth; });
  input.setAttribute('placeholder', hint ?? HINTS[HINTS.length - 1]);
  window.visualViewport?.addEventListener('resize', onKeyboard);
  window.visualViewport?.addEventListener('scroll', onKeyboard);
  setInput(draft);
  place();
  panel.focus({ preventScroll: true }); // 一打开键盘不弹：焦点放在整页上

  return { close: sheet.close };
}
