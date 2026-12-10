// 「我还了」与「改回还没还」的流程（第 4 件 A1 Task 16；设计 §6.3、§8，字照附录 A「提示条」与 cards-view.js）。
// payFlow：卡包页大卡、清单的「我还了」（cards-page.js 的 onPay）；unpayFlow：编辑面板的「改回还没还」（card-sheet.js 的 onUnpay）。
// 注意：payFlow 必须在使用者的点击事件里「同步」呼叫——没金额要开记一笔面板，面板的金额框 focus() 在任何 await 之前，
// iOS 才会弹出键盘。回的 Promise 每条路都一定结束（卡包页的连按闸等它，见 cards-page.js startPay）。
// 「今天」由呼叫者给（马来西亚日期 todayMY）；console 只记错误种类，不记名称、卡号、金额、讯息。
import { openEntrySheet } from './entry-sheet.js';
import { showToast } from './toast.js';
import { messageDialog } from './dialogs.js';
import { paidToast, recordedToast, unpaidToast, payNote, UNDONE_TOAST } from './cards-view.js';
import { paymentTxId } from '../cards.js';
import { cardState, dueDateOf } from '../card-periods.js';
import { ValidationError } from '../model.js';

const UNDO_LABEL = '撤销';
const UNKNOWN_CATEGORY = '未分类'; // 分类查不到时（同首页账单列）

const errName = (err) => (err && typeof err.name === 'string' && err.name !== '' ? err.name : '未知');

// 画面过时：期对不上（ValidationError('period')），或卡已经不在了（同步删掉：store 丢一般错）。
// 卡在不在一律问 store.cardById（已删除或不存在回 undefined），不看错误讯息
function isStale(store, cardId, err) {
  if (err instanceof ValidationError && err.field === 'period') return true;
  try {
    return store.cardById(cardId) === undefined;
  } catch {
    return false;
  }
}

// 画面过时：叫呼叫者重画（那张卡消失、或按钮不见），不弹窗、不加新字。onStale 自己丢错也不往外丢
function stale(onStale) {
  try {
    if (onStale) onStale();
  } catch (err) {
    console.error(`[cards] 重画卡包失败：${errName(err)}`);
  }
}

// 那笔账目的分类名（用写入那笔的 category_id：一键退回「其他」、面板改了分类都照实际）
function categoryName(store, categoryId) {
  const c = store.categoryById(categoryId);
  return c ? c.name : UNKNOWN_CATEGORY;
}

// 出提示条「当下」的眼睛（用户 2026-12-10：眼睛藏金额时，卡包提示条的金额也遮）：amountsHidden 由呼叫者给
// （app.js 转交卡包页 mountCards 回传的 amountsHidden＝卡包画面当下的眼睛），这里不另找来源；没给＝不遮。
// 看真假值、跟画面一样（Task 17c-2 M2）。读的时候丢错 → 当成藏着（宁可遮），只记错误种类
const NOT_HIDDEN = () => false;
function hiddenNow(amountsHidden) {
  try {
    return Boolean(amountsHidden());
  } catch (err) {
    console.error(`[cards] 读不到眼睛，提示条金额先遮起来：${errName(err)}`);
    return true;
  }
}

// 提示条的「撤销」：同一次写入还原卡片与账目，好了出「撤销了」；失败跳对话框（卡片撤销不一定有账目，不用首页那句）。
// 撤销成功才呼叫 onUndone()（卡包页：过期才按的那张，按钮马上回来；用户 2026-12-10），失败不叫。
// toast.js 呼叫 onAction 不 await：出「撤销了」、开对话框、onUndone 丢错也只记种类，不往外丢
function undoToast(store, toast, text, token, onUndone) {
  toast(text, {
    actionLabel: UNDO_LABEL,
    onAction: async () => {
      try {
        try {
          await store.revertCardChange(token);
        } catch (err) {
          console.error(`[cards] 撤销没做完：${errName(err)}`);
          // messageDialog 回 Promise（开不出来是 reject、不是同步丢错）：接住，不 await（不等使用者关掉对话框）
          messageDialog({ title: '撤销失败', message: '请稍后再试一次。' }).catch((e) => {
            console.error(`[cards] 撤销失败的对话框没开出来：${errName(e)}`);
          });
          return;
        }
        if (onUndone) {
          try {
            onUndone();
          } catch (err) {
            console.error(`[cards] 撤销之后重画卡包失败：${errName(err)}`);
          }
        }
        toast(UNDONE_TOAST);
      } catch (err) {
        console.error(`[cards] 撤销之后的提示没出来：${errName(err)}`);
      }
    },
  });
}

/**
 * 按「我还了」（设计 §6.3）。card：画面上那张；today：马来西亚日期 'YYYY-MM-DD'（呼叫者用 todayMY）。
 * 标哪一期＝cardState(card, today).payTarget；null（这期还了、没设到期日）→ 什么都不做。
 * 开关关 → 只标已还；开关开＋有金额 → 一键标已还＋记一笔（日期由 store 用马来西亚今天）；开关开＋没金额 → 开记一笔面板（预填），
 * 存好才标。画面过时（期对不上、卡被删）→ onStale()、不弹窗。回 Promise：动作结束（写入完成，或面板关掉）才结束，每条路都会结束。
 * amountsHidden()：出提示条当下眼睛有没有藏金额（藏 →「记好了：账单 RM ••••（…）」；没给＝不遮）；
 * onUndone()：按提示条的「撤销」而且撤销成功才呼叫（卡包页给，用户 2026-12-10）。
 */
export async function payFlow(store, card, {
  today, openEntry = openEntrySheet, toast = showToast, onStale, onAddCategory, amountsHidden = NOT_HIDDEN, onUndone,
} = {}) {
  const st = cardState(card, today);
  const period = st.payTarget;
  if (period === null) return;
  if (card.record_expense === true && (card.amount_minor === null || card.amount_minor === undefined)) {
    await payInSheet(store, card, period, { today, openEntry, toast, onStale, onAddCategory, amountsHidden, onUndone });
    return;
  }
  const withTx = card.record_expense === true;
  let res;
  try {
    res = await store.payCard(card.id, withTx
      ? { period, tx: { amountMinor: card.amount_minor, categoryId: card.category_id, note: payNote(card) } }
      : { period });
  } catch (err) {
    if (isStale(store, card.id, err)) {
      stale(onStale);
      return;
    }
    console.error(`[cards] 「我还了」没存成：${errName(err)}`);
    // 开不出来是 reject：接住、不 await（同 undoToast 的「撤销失败」；Task 18b）
    messageDialog({ title: '储存失败', message: '请稍后再试一次。' }).catch((e) => {
      console.error(`[cards] 储存失败的对话框没开出来：${errName(e)}`);
    });
    return;
  }
  // 只标已还：过期才按的那次写刚还那期的到期日（「Maybank 12 月 1 号那期还了 ✓」），不然「这期还了 ✓」
  const text = res.tx
    ? recordedToast(categoryName(store, res.tx.category_id), res.tx.amount_minor, card, hiddenNow(amountsHidden))
    : paidToast(card, st.status === 'over' ? dueDateOf(card, period) : null);
  undoToast(store, toast, text, res.token, onUndone);
}

// 开关开、没金额：开记一笔面板（同步打开），存好才标已还＋记那一笔（同一次写入）；面板关掉（存好、取消、被系统关掉）才结束
function payInSheet(store, card, period, { today, openEntry, toast, onStale, onAddCategory, amountsHidden, onUndone }) {
  // 预填的分类：卡的分类不存在、已删除、不是支出分类 → 其他
  const cat = store.categoryById(card.category_id);
  const categoryId = cat && !cat.deleted && cat.kind === 'expense' ? card.category_id : 'other';
  let result = null;   // 存好那次 payCard 的回传（提示条用写入那笔、撤销用它的 token）
  const saveTx = async (input) => {
    try {
      result = await store.payCard(card.id, { period, tx: input, strictCategory: true });
    } catch (err) {
      if (isStale(store, card.id, err)) {
        stale(onStale);
        const aborted = new Error('画面过时');
        aborted.name = 'SaveAborted'; // 面板自己关、不弹窗（entry-sheet.js）
        throw aborted;
      }
      if (err instanceof ValidationError) throw err; // 栏位错误（分类不对等）：面板照旧显示在栏位下面
      // 其他错误：entry-sheet 会把丢回去的错整个 console.error 出来——这里只记种类，丢回不带讯息的一般错（照旧弹「储存失败」）
      console.error(`[cards] 记一笔没存成：${errName(err)}`);
      throw new Error();
    }
    return result;
  };
  // 在 entry-sheet 的 save() 里呼叫、没人 catch：丢错只记种类，不往外丢
  const onSaved = () => {
    try {
      if (!result || !result.tx) return;
      const text = recordedToast(categoryName(store, result.tx.category_id), result.tx.amount_minor, card, hiddenNow(amountsHidden));
      undoToast(store, toast, text, result.token, onUndone);
    } catch (err) {
      console.error(`[cards] 提示条没出来：${errName(err)}`);
    }
  };
  return new Promise((resolve) => {
    openEntry(store, {
      prefill: { kind: 'expense', categoryId, date: today, note: payNote(card) },
      id: paymentTxId(card.id, period),
      saveTx, onSaved, onAddCategory,
      onClosed: () => resolve(),
    });
  });
}

/**
 * 编辑面板的「改回还没还」（设计 §8 的 A）。card：面板打开当下的复制品——只用它的 id，其他一律向 store 重新取。
 * 前提同面板显示这颗按钮的条件：paid_through 不是空、有设到期日；不符合或卡已删除 → 当画面过时 onStale()。
 * 有删账目 →「改回还没还，也删掉了 账单 RM 1,250.00」（amountsHidden() 当下藏着 → 金额换成「RM ••••」，没给＝不遮）；
 * 没有 →「Maybank 改回还没还」；都可以撤销。回 Promise，每条路都会结束、不会 reject
 * （card-sheet.js 呼叫 onUnpay 不 await、不 catch：任何地方丢错只记种类）。
 * onUnpaid()：改回存好了才呼叫（失败、画面过时不叫）；onUndone()：这次改回的「撤销」成功才呼叫——都是卡包页给的
 * （过期才按的那张：改回后按钮马上回来、撤销改回就回到改回之前；Task 17c-2 M5）。
 */
export async function unpayFlow(store, card, opts = {}) {
  try {
    await unpay(store, card, opts);
  } catch (err) {
    console.error(`[cards] 改回还没还没做完：${errName(err)}`);
  }
}

async function unpay(store, card, { toast = showToast, onStale, amountsHidden = NOT_HIDDEN, onUnpaid, onUndone } = {}) {
  const fresh = store.cardById(card.id);
  if (!fresh || typeof fresh.paid_through !== 'string' || fresh.paid_through === '' || fresh.due_kind === 'none') {
    stale(onStale);
    return;
  }
  let res;
  try {
    res = await store.unpayCard(card.id);
  } catch (err) {
    if (isStale(store, card.id, err)) {
      stale(onStale);
      return;
    }
    console.error(`[cards] 改回还没还没存成：${errName(err)}`);
    // 开不出来是 reject：接住、不 await（同 undoToast 的「撤销失败」；Task 18b）
    messageDialog({ title: '储存失败', message: '请稍后再试一次。' }).catch((e) => {
      console.error(`[cards] 储存失败的对话框没开出来：${errName(e)}`);
    });
    return;
  }
  // 改回存好了：通知卡包页（过期才按的那张按钮马上回来）；丢错只记种类，提示条照出
  if (onUnpaid) {
    try {
      onUnpaid();
    } catch (err) {
      console.error(`[cards] 改回之后重画卡包失败：${errName(err)}`);
    }
  }
  const del = res.deletedTx;
  // 有删账目才有金额、才读眼睛
  const text = del
    ? unpaidToast(fresh, del, categoryName(store, del.category_id), hiddenNow(amountsHidden))
    : unpaidToast(fresh, null, null);
  undoToast(store, toast, text, res.token, onUndone);
}
