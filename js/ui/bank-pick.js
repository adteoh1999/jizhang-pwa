// 卡包「选银行」：小牌子＋第二层面板（叠在「新增一张」上）。样子照用户 2026-12-24 选定的设计；名单在 js/banks.js。
import { h } from './dom.js';
import { icon } from './icons.js';
import { openSheet } from './sheet.js';
import { announce } from './announce.js';
import { BANKS, findBanks } from '../banks.js';
import { CARD_NAME_MAX } from '../cards.js';

function svg(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}

/** 一家银行的小牌子（自己设计的，不是真的 logo）；大小、圆角在 CSS 的 .bank-logo。 */
export function bankLogo(bank) {
  return svg('svg', { class: 'bank-logo', viewBox: '0 0 48 48', 'aria-hidden': 'true' },
    svg('path', { d: 'M0 0h48v48H0z', fill: bank.bg }),
    svg('path', { d: bank.path, fill: bank.shape }),
    svg('text', { x: '6.5', y: '41', 'font-size': bank.fontSize, fill: bank.text }, bank.code));
}

let seq = 0;

/**
 * kind：'credit'｜'debit'（先列有这种卡的）。
 * onPick(银行全名)｜onOwn(打的字；不是「找不到」时是空的)：都在这层关掉、焦点还原之后才呼叫，还在同一次点击里（呼叫的人可以同步聚焦输入框）。
 */
export function openBankPicker({ kind, onPick, onOwn }) {
  const uid = `bank-pick-${++seq}`;
  const done = (fn, arg) => { sheet.close(); fn(arg); };
  const cells = new Map(BANKS.map((b) => [b, h('button', { type: 'button', class: 'bank-cell pressable', on: { click: () => done(onPick, b.name) } },
    bankLogo(b), h('span', { class: 'bank-cell-name' }, b.name))]));
  const group = (key, title, banks) => h('div', {}, h('h3', { class: 'bank-title', id: `${uid}-${key}` }, title),
    h('div', { class: 'bank-grid', role: 'group', 'aria-labelledby': `${uid}-${key}` }, banks.map((b) => cells.get(b))));
  const all = findBanks('', kind);
  const main = group('main', kind === 'debit' ? '有 Debit 卡的' : '有 Credit 卡的', all.main);
  const other = group('other', '其他银行', all.other);
  const input = h('input', {
    class: 'entry-input', type: 'text', placeholder: '找银行，中文也可以', 'aria-label': '找银行', maxlength: String(CARD_NAME_MAX),
    enterkeyhint: 'search', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false',
  });
  const own = h('button', { type: 'button', class: 'bank-own pressable', on: { click: () => done(onOwn, missing) } });
  const scroll = h('div', { class: 'bank-scroll' }, main, other, own);
  let missing = ''; // 完全找不到时打的字
  function paint() {
    const hit = findBanks(input.value, kind);
    const shown = new Set([...hit.main, ...hit.other]);
    for (const [b, cell] of cells) cell.hidden = !shown.has(b);
    main.hidden = !hit.main.length;
    other.hidden = !hit.other.length;
    missing = shown.size ? '' : input.value.trim();
    own.textContent = missing ? `没有「${missing}」，就用这个名字` : '没有我的银行，自己写';
    scroll.scrollTop = 0;
    return shown.size;
  }
  input.addEventListener('input', () => { const n = paint(); announce(n ? `找到 ${n} 家` : '没有找到，可以就用这个名字'); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) input.blur(); });
  paint();
  const sheet = openSheet({
    title: '选银行',
    content: h('div', { class: 'bank-pick' }, h('label', { class: 'bank-search' }, icon('search', 20), input), scroll),
    leftAction: { label: '取消', onClick: () => sheet.close() },
  });
  sheet.panel.classList.add('is-bank');
  return { close: sheet.close };
}
