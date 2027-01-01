// 「AI 记账」整页：拍单据、传截图（v6.2）。选好 → 小图 → AI 看 → 记好一笔，或说为什么不记。
// 整页在 ai-sheet.js，答案卡在 ai-answer.js，记在哪天、记过了没在 ../photo-rules.js。图只放在内存，关掉这一页就丢掉。
import { h } from './dom.js';
import { icon } from './icons.js';
import { NOT_SAVED, rm } from './ai-answer.js';
import { loadImg, thumbSize } from './photo-file.js';
import { openPhotoView } from './photo-view.js';
import { depth } from './nav.js';
import { readHidden } from './home.js';
import { announce } from './announce.js';
import { messageDialog } from './dialogs.js';
import { showToast, showToastLater, toastTxText } from './toast.js';
import { markSaved, unmarkSaved, reducedMotion } from './motion.js';
import { HOLD_MINOR } from '../fuel.js';
import { todayLocal } from '../dates.js';
import { localCategory, wordCategory, fallbackCategory, AUTO_CATS, NOTE_TEXT_MAX } from '../note-parse.js';
import { photoDay, photoFuel, photoPlan, photoTwin } from '../photo-rules.js';
import { uuid } from '../uuid.js';

// 时间照设计档 sizes.json
const GROW_MS = 460;   // 小图长出来；第一张晚 200 开始，之后的 40
const SOON_MS = 900;   // 最早什么时候出答案
const SLOW_MS = 6000;  // 这么久换一句
const QUIT_MS = 24000; // 再久就当没看成
const SYNC_MS = 2000;  // 看有没有记过以前，最多再等同步多久

const STILL = '还在看，再等一下';
const BAD = '这张打不开，换一张试试';
const NOT_SENT = '好，图没有传出去。写一句也能记，例如 zus 6.9。';
const LATER = '刚才那张没记成，打开 AI 记账再传一次';
/** 为什么没有记：[卡上写的, 关了这一页才知道就写「刚才那张…，没有记」]。没有第二句的可以再试一次。 */
const WHY = {
  failed: ['这笔付款没成功，没有记。', '付款没成功'],
  self: ['这笔是自己转给自己，不算花钱，没有记。', '是自己转给自己'],
  many: ['这张有好几笔，一次只能认一笔。点开其中一笔再截图。', '有好几笔'],
  foreign: ['这张不是 RM，没有记。换成 RM 写一句就好。', '不是 RM'],
  amount: ['金额看不清楚。拍近一点、亮一点，再传一次。', '金额看不清楚'],
  other: ['这张看不出花了什么钱。传单据、付款截图，或者写一句。', '看不出花了什么钱'],
  bad: [`${BAD}。`, '打不开'],
  limit: ['今天的 AI 次数用完了。写一句也能记，例如 zus 6.9。', ' AI 次数用完了'],
  offline: ['现在没网络，连上再试一次。'],
  net: ['这次没看成。'],
};
const MOVED = '先扣的那笔刚刚改过了，这里没有改';
/**
 * 不是新记一笔的：[标题, 钮, 按了那颗做什么（decide 的 by）, 关了这一页才知道写的, 底下那句]。记过了的底下写那一笔在哪天。
 * fuel：油站先扣了 RM 200，左边多一颗「改成 RM 80.00」；fixed：按了那颗。
 */
const HOLD = {
  dup: ['这笔记过了，没有再记', '还是要记', 'again', '刚才那张记过了，没有再记'],
  pending: ['这笔还在处理，没有记', '先记下来', 'early', '刚才那张还在处理，没有记', '付好了再传，或者先记'],
  unpaid: ['这张还没付，没有记', '先记下来', 'early', '刚才那张还没付，没有记', '付了再传，或者先记'],
  fuel: [`油站先扣了 ${rm(HOLD_MINOR)}`, '另外记一笔', 'extra', '刚才那张油站先扣过了，没有记'],
  fixed: ['改好了', '改回去', 'back', '', `原本是 ${rm(HOLD_MINOR)}`],
};

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const warn = (what, e) => console.warn(`[ai-photo] ${what}：${e?.name || 'Error'}`); // 只记种类，不记图、店名

// 「看记过了没 ＋ 存」一张一张来，两张一样的才不会同时存进去。关了又打开也是同一排
let line = Promise.resolve();
const typed = new Set(); // 打字那边正在存的：等它存好才看
function inLine(work) {
  const mine = line.then(async () => { while (typed.size) await Promise.allSettled([...typed]); return work(); }); // 等的时候又送出一句，也要等
  line = mine.catch(() => {});
  return mine;
}
/** 打字记的正在存：让传图的知道。原样还给它，不会慢。 */
export function saving(promise) {
  typed.add(promise);
  const done = () => typed.delete(promise);
  promise.then(done, done);
  return promise;
}

/**
 * page：ai-sheet.js 给的（见那里的 page）。ai：js/ai-note.js 的 createAiPhoto。read：打开选好的档（photo-file.js 的 readPhoto）。
 * refresh()：叫一次同步，刚付完、自动记的那笔才看得到。fuel：油站先扣 RM 200 还没填的（js/fuel.js），没有给 null。
 * 回 { button（输入条那颗）, inputs, pick(要不要开相机), close()（这一页关了） }。
 */
export function createPhotos(store, page, { ai, read, refresh, fuel, day, storage }) {
  const all = new Set();
  const input = (camera) => {
    const el = h('input', { type: 'file', accept: 'image/*', capture: camera ? 'environment' : null, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
    el.addEventListener('change', () => {
      const file = el.files[0];
      el.value = ''; // 同一张可以再选一次
      if (file) shoot(file);
    });
    return el;
  };
  const shots = input(false);
  const camera = input(true);

  async function shoot(file) {
    let pic;
    let ok;
    try { [pic, ok] = await Promise.all([read(file), ai.consent()]); } catch (e) {
      warn('打不开', e);
      if (!page.isClosed()) showToast(BAD, { host: page.bar });
      return;
    }
    if (page.isClosed()) { pic.drop(); return; }

    const img = h('img', { src: pic.src, alt: '', decoding: 'async' }); // 原档可能有 4,800 万像素：解开要时间，先画别的
    const thumb = h('button', { type: 'button', class: 'aip-photo', 'aria-label': '你传的图，按一下看大图', on: { click: () => view(it) } }, img, h('span', { class: 'aip-beam', 'aria-hidden': 'true' }));
    [thumb.style.width, thumb.style.height] = thumbSize(pic.w, pic.h).map((n) => `${n}px`);
    const me = h('div', { class: 'aip-me is-photo' }, thumb);
    const it = { pic, thumb, id: uuid(), busy: false, soon: null, rest: () => {} };
    const { card, turn, first } = page.begin(me, { wait: pic.png ? '在看截图' : '在看单据', view: () => view(it) });
    const late = first ? 200 : 40;
    me.style.setProperty('--d', `${late}ms`);
    Object.assign(it, { card, turn });
    all.add(it);
    // 缩小、转 JPEG 会占住画面：等小图的动作做完才做
    it.made = wait(reducedMotion() ? 0 : late + GROW_MS).then(() => { if (it.off) throw new Error('closed'); return pic.make(); });
    it.made.then(async ({ small }) => { await loadImg(small); img.decoding = 'sync'; img.src = small; }).catch(() => {}); // 换成小的，滑动才不卡；没换成就照旧

    if (ok !== true && !await page.askFirst('photo', card, turn)) {
      card.fail(NOT_SENT);
      page.reveal(turn);
      announce(NOT_SENT);
      return;
    }
    look(it);
  }

  /** 看大图。还没处理好就等它：原图可能有 4,800 万像素，不拿来放大。连按、等的时候开了别的：层数不一样就不开。 */
  async function view(it) {
    const layers = depth();
    const made = await it.made.catch(() => null);
    if (made && !page.isClosed() && depth() === layers) openPhotoView({ src: made.big, w: it.pic.w, h: it.pic.h, thumb: it.thumb });
  }

  /** 给 AI 看这张，等到有答案、或太久放弃。 */
  async function look(it) {
    it.busy = true;
    it.card.wait();
    it.thumb.classList.add('is-looking');
    const stopGaze = page.gaze(it.turn);
    it.soon = wait(SOON_MS);
    const synced = Promise.resolve().then(refresh).catch((e) => warn('同步没跑成', e));
    let quit;
    const late = new Promise((r) => { quit = () => r({ ok: false, reason: 'net' }); });
    let end;
    let stop;
    const clock = () => { clearTimeout(stop); end = Date.now() + QUIT_MS; stop = setTimeout(quit, QUIT_MS); };
    clock();
    it.made.then(() => { if (it.busy) clock(); }, () => {}); // 送出去才重新算：函数最久 23 秒，先放弃的话次数白扣
    const slow = setTimeout(() => { if (!page.isClosed()) { it.card.wait(STILL); announce(STILL); } }, SLOW_MS);
    const back = () => { if (Date.now() >= end) quit(); }; // 手机在背景时计时器会停：回来看一次时钟
    document.addEventListener('visibilitychange', back);
    it.rest = () => { // 有样子要给他看了
      it.rest = () => {};
      it.busy = false;
      clearTimeout(stop);
      clearTimeout(slow);
      document.removeEventListener('visibilitychange', back);
      it.thumb.classList.remove('is-looking');
      stopGaze();
      if (page.isClosed()) it.pic.drop();
    };
    const asked = see(it).catch((e) => { warn('没问成', e); return { ok: false, reason: 'net' }; });
    const r = await Promise.race([asked, late]); // 放弃以后才到的答案没有人等，不会记
    clearTimeout(stop);
    clearTimeout(slow);
    if (!r.ok || r.answer.r !== 'ok') {
      const [text, later] = WHY[r.ok ? r.answer.why : r.reason] ?? WHY.net;
      await no(it, text, later, () => look(it));
      return;
    }
    await Promise.race([synced, wait(SYNC_MS)]);
    settle(it, r.answer);
  }
  async function see(it) {
    let made;
    try { made = await it.made; } catch (e) { warn('压不出来', e); return { ok: true, answer: { r: 'no', why: 'bad' } }; }
    return ai.ask({ image: made.jpeg, cats: page.cats().filter((c) => !AUTO_CATS.includes(c.id)) });
  }

  /** 没有记：说为什么。later 没给＝真的没看成，可以再试一次。 */
  async function no(it, text, later, again) {
    if (page.isClosed()) {
      it.rest();
      showToastLater(later ? `刚才那张${later}，没有记` : LATER);
      return;
    }
    await it.soon;
    if (page.isClosed()) { no(it, text, later, again); return; }
    it.rest();
    it.card.fail(text, later ? null : again);
    page.reveal(it.turn);
    announce(text);
    page.huh();
  }

  /** 认好了：记下来，或先不记。by：他按了哪颗（'early' 先记下来、'again' 还是要记、'extra' 另外记一笔、'fix' 改成单据上的、'back' 改回去），平常空的。 */
  async function settle(it, a, by = '') {
    let r;
    try { r = await inLine(() => decide(it, a, by)); } catch (e) {
      warn('没存成', e);
      unmarkSaved(it.id);
      await no(it, NOT_SAVED, '', () => settle(it, a, by)); // 不用再问 AI
      return;
    }
    if (r.moved) { // 再试一次＝从头看：可能变成记过了，也可能就照平常记
      await (by === 'back' ? no(it, `${MOVED}。`, '油站那笔又改过了') : no(it, `${MOVED}，这张也没有记。`, '', () => settle(it, a)));
      return;
    }
    if (!page.isClosed()) await it.soon;
    it.rest();
    const tx = r.tx.via ? { ...r.tx, note: r.tx.note.split(' · ')[0] } : r.tx; // 自动记的备注是「店名 · 卡名 · 地点」（auto-notify）：只写店名
    if (page.isClosed()) { tellLater({ ...r, tx }, by); return; }
    if (r.hold) {
      const [title, button, next, , foot] = HOLD[r.hold];
      it.card.hold({
        title: by === 'back' ? '改回去了' : title, button, foot: foot ?? r.foot, tx, when: photoDay(tx.occurred_on, todayLocal()), ghost: next === 'early',
        onPress: () => settle(it, a, next),
        main: r.hold === 'fuel' ? [`改成 ${rm(a.amount_minor)}`, () => settle(it, a, 'fix')] : null,
      });
      if (r.hold === 'fixed') page.happy(1); else if (by === 'back') page.idle(); else page.nod();
    } else {
      it.card.done([{ id: it.id, tx: r.tx, first: r.tx.category_id, joined: false, twin: '', miss: null, tip: r.tip, seen: `写着 ${a.label ? rm(a.amount_minor).replace('RM', a.label) : rm(a.amount_minor)}` }], false);
    }
    page.reveal(it.turn);
  }

  /** 回 { hold, tx, foot }（先不记，给他看那一笔）或 { tx, tip }（存好了）。 */
  async function decide(it, a, by) {
    if (by === 'fix' || by === 'back') return refill(it, a, by === 'back');
    const today = todayLocal();
    const plan = photoPlan(a, { today, day });
    const txs = store.transactions();
    const cats = page.cats();
    const note = [...a.merchant].slice(0, NOTE_TEXT_MAX).join('');
    const guess = { kind: a.kind, text: note, note };
    const his = store.categoryById(a.category_id);
    const fits = his && !his.deleted && his.kind === a.kind;
    const categoryId = localCategory(guess, { keywords: store.keywords(), cats, txs }) ?? wordCategory(guess, cats) ?? (fits ? his.id : fallbackCategory(cats, a.kind));
    // 先看记过了没、油站先扣了没，再看付了没。按了「先记下来」也再看一次：放着的时候可能自动记了。他说过「另外记一笔」的不再问；「还是要记」只放过那时候已经有的，后来才一样的还要问
    if (by === 'again') it.known = it.same;
    if (by === 'extra') it.gasOk = true;
    const tx = photoTwin(a, plan, txs.filter((t) => !it.known?.has(t.id)));
    if (tx) {
      it.same = new Set(txs.filter((t) => t.amount_minor === a.amount_minor).map((t) => t.id));
      return { hold: 'dup', tx, foot: `${photoDay(tx.occurred_on, today)}已经有一笔 ${rm(tx.amount_minor)}` };
    }
    if (!it.gasOk) {
      const gas = fuel && photoFuel(a, { today, day }, txs, fuel.has);
      if (gas) { it.gas = gas.id; return { hold: 'fuel', tx: gas }; }
    }
    if (a.state !== 'paid' && by === '') {
      return { hold: a.state, tx: { kind: a.kind, amount_minor: a.amount_minor, category_id: categoryId, occurred_on: plan.occurredOn, note, via: null, source: null } };
    }
    markSaved(it.id, true); // 存之前就标，首页才认得是刚记的（同打字的）
    const [saved] = await store.saveTransactions([{ id: it.id, kind: a.kind, amountMinor: a.amount_minor, categoryId, occurredOn: plan.occurredOn, note, byAi: true }]);
    page.countNoted();
    return { tx: saved, tip: plan.tip };
  }
  /** 油站先扣的那一笔改成单据上的金额；back：改回先扣的。别的都不动。回 { moved } ＝别的手机先改了、删了，这里没有动。 */
  async function refill(it, a, back) {
    const [from, to] = back ? [a.amount_minor, HOLD_MINOR] : [HOLD_MINOR, a.amount_minor];
    const now = store.transactions().find((t) => t.id === it.gas);
    if (now?.amount_minor !== from) return { moved: true };
    const tx = await store.setAmount(it.gas, { amountMinor: to, ifUpdatedAt: now.updated_at });
    if (!tx) throw new Error('Changed'); // 同一下被同步改过：再试一次会重看
    if (back) unmarkSaved(it.gas); else markSaved(it.gas, true);
    return { hold: back ? 'fuel' : 'fixed', tx };
  }

  /** 关了这一页才有结果。 */
  function tellLater({ hold, tx }, by) {
    const changed = by === 'back' ? '改回去了' : hold === 'fixed' && '改好了';
    if (hold && !changed) { showToastLater(HOLD[hold][3]); return; }
    const text = (done) => toastTxText(tx, store.categoryById(tx.category_id), readHidden(storage), done);
    if (changed) { showToastLater(text(changed)); return; } // 不放「撤销」：那是删掉整笔
    showToastLater(text('记好了'), {
      actionLabel: '撤销',
      onAction: () => {
        store.deleteTransaction(tx.id).catch((e) => {
          warn('没撤销成', e);
          messageDialog({ title: '撤销失败', message: '请稍后再试一次。' });
        });
      },
    });
  }

  return {
    button: h('button', { type: 'button', class: 'aip-pic pressable', 'aria-label': '传单据或截图', on: { click: () => pick(false) } }, icon('photo', 24)),
    inputs: [shots, camera],
    pick,
    close() { for (const it of all) if (!it.busy) { it.off = true; it.pic.drop(); } }, // 还在看的，有答案才丢
  };
  function pick(withCamera) { (withCamera ? camera : shots).click(); } // 点下去同一下就要开，中间不能等
}
