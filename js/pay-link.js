// 付款通知（v5.1）点进来的网址：写在 # 后面，App 开着时换它不会整页重新整理。写的那边是 supabase/functions/auto-notify 的 AN_APP_URL＋to。
//   #tx=<账>[&hold]  记好的（hold＝油站先扣的；App 自己看账就知道，js/fuel.js）；#ask=<问句>  要先问的；#add[=<分>[&in]]  打开「记一笔」（知道金额就先填好；in＝收入）
import { MAX_MINOR } from './money.js';

const ID = '([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})';
const TX = new RegExp(`^#tx=${ID}(?:&hold)?$`);
const ASK = new RegExp(`^#ask=${ID}$`);
const ADD = /^#add(?:=([1-9]\d{0,10})(&in)?)?$/;

/** 不认得（没有、乱写、Telegram 的 #tgWebAppData=…）→ null。 */
export function parsePayLink(hash) {
  const s = String(hash ?? '');
  let m = TX.exec(s);
  if (m) return { open: 'tx', id: m[1] };
  m = ASK.exec(s);
  if (m) return { open: 'ask', id: m[1] };
  m = ADD.exec(s);
  if (!m) return null;
  const minor = Number(m[1]); // 没写金额是 NaN
  return { open: 'add', amountMinor: minor <= MAX_MINOR ? minor : null, kind: m[2] ? 'income' : 'expense' };
}

/**
 * 现在就看一次网址，之后 # 换了、回前景、从快取回来都再看。认得就先清掉 # 后面那段、再叫 open(link)：
 * 不清的话，同一则再点一次网址没变、不会有反应。stopped() 是 true（阻挡画面出现过）→ 只清、不打开。
 */
export function watchPayLinks({ win = window, open, stopped = () => false }) {
  function look() {
    const link = parsePayLink(win.location.hash);
    if (!link || win.document.hidden) return;
    win.history.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}`);
    if (stopped()) return;
    try { open(link); } catch (e) { console.warn(`[pay-link] 打不开：${e?.name || 'Error'}`); }
  }
  win.addEventListener('hashchange', look);
  win.addEventListener('pageshow', look);
  win.addEventListener('focus', look); // 后备：网址在背景就换了、回前景那一下没收到
  win.document.addEventListener('visibilitychange', look);
  look();
}
