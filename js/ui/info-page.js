// 3f：设置里的说明页（隐私说明）。文案用户 2026-11-28 定稿：口语、简短；
// 不提 Claude／Anthropic（只说「AI 服务商」）、不用「站主」（说「管理的人」）。改字要先问用户。
// 骨架照 keywords-page：nav-page 推入、返回键、Esc／返回手势关闭、焦点留在页内、关掉后焦点回到打开它的那一列。
import { h } from './dom.js';
import { pushLayer } from './nav.js';
import { trapFocus } from './dialogs.js';
import { pageBar, focusPageStart } from './page-bar.js';

export const INFO_PAGES = Object.freeze({
  privacy: Object.freeze({
    title: '隐私说明',
    paras: Object.freeze([
      '账先存在手机里，登录后会同步，换手机也是同一本账。', // 这句和第 3 段：用户 12-29 定
      '管理的人在后台看得到你的账和邮箱。',
      '「AI 记账」认不出的时候，你写的字和分类名称会交给 AI 服务商认分类，一般最多留 30 天。用「记一笔」记的不会。你传的单据、截图也会交给 AI 服务商，认金额、店名和日期，一般最多留 30 天，我们不存。', // 最后一句：v6.2 设计档
      '开了付款通知，要先问你的那几笔（金额、店名、日期）会在服务器最多留 14 天。通知上的字会经过 Apple 或 Google 送到你的手机。', // v5.1，用户 12-25 定
      '开了自动记账，TNG 和钱包里有小数点的通知，会连标题和时间传到服务器记账，记完不留原文。', // 这两句：用户 12-28 定（方案第 11 节）
      '你打开「留原文帮忙认字」的话，号码先遮掉，留 14 天，管理的人会看，用来改进认字。随时可以关，关了马上删。',
      '放进 Pocket 的账，一起记的人看得到金额、备注、日期、分类、是不是自动记的、你填的名字、分摊的比例，和谁补给谁多少，其他账他们看不到。你退出之后，之前放进去的还会留在里面；删除账号的话会一起删掉。',
      '头像只有跟你同一个 Pocket 的人看得到。你退出或删除账号后，他们就看不到了。', // v5.3，设计档「三、头像」那句
      '不想用了，在「个人」页最下面删账号，服务器上的账会全部删掉。删之前可以先导出 CSV。', // 第 6 件附录 A（删账号搬到个人页）
      '有问题直接问邀请你的人。',
    ]),
  }),
});

let seq = 0;

/**
 * 推入说明页。kind：'privacy'。回 { close }。
 */
export function openInfoPage(kind) {
  const page = INFO_PAGES[kind];
  const opener = document.activeElement;
  const uid = `info-${++seq}`;

  const top = pageBar({ backLabel: '设置', onBack: () => close(), title: page.title, titleId: `${uid}-title` });

  const body = h('div', { class: 'nav-page-body' }, h('div', { class: 'info-card' }, page.paras.map((t) => h('p', { class: 'info-para' }, t))));
  const el = h('div', {
    class: 'nav-page', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': `${uid}-title`,
  }, top.bar, body);
  trapFocus(el, el);

  let closed = false;
  const handle = pushLayer({
    element: el,
    onClose: () => {
      closed = true;
      el.classList.remove('is-visible');
      const remove = () => el.remove();
      el.addEventListener('transitionend', (e) => { if (e.target === el) remove(); });
      setTimeout(remove, 450); // 后备
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus({ preventScroll: true });
    },
  });
  function close() { handle.close(); }

  document.body.append(el);
  focusPageStart(top);
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!closed) el.classList.add('is-visible'); }));
  return { close };
}
