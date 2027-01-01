// 「AI 记账」整页（v6.0）的测试共用：真的开在假 DOM 上、用真的 store；AI 是假的。
import { withDom, makeStore, flush, said } from './pocket-ui.js';
import { fire } from './fake-dom.js';
import { plain } from './plain.js';
import { openAiSheet } from '../../js/ui/ai-sheet.js';
import { takeSavedForList } from '../../js/ui/motion.js';

export const NOW = Date.parse('2026-12-24T12:00:00.000Z'); // 两个时区都是 24 号
export const TODAY = '2026-12-24';
export const old = (n, o = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, kind: 'expense', amount_minor: 1000, category_id: 'food', occurred_on: '2026-12-20', note: '',
  created_at: '2026-12-20T01:00:00.000Z', updated_at: '2026-12-20T01:00:00.000Z', deleted: false, dirty: 0, ...o,
});

/** 假的 js/ai-note.js。on：同意了没（null＝还没问过）；answers：依序回什么（函数＝自己决定什么时候回）。 */
export const fakeAi = (on, answers = []) => {
  const ai = {
    on, asked: [], saved: [],
    consent: async () => ai.on,
    setConsent: async (v) => { ai.saved.push(v); ai.on = v; },
    ask: async (q) => { ai.asked.push(q); const a = answers.shift() ?? { ok: true, categoryId: null, kind: null }; return typeof a === 'function' ? a() : a; },
  };
  return ai;
};
export const said1 = (categoryId, kind = 'expense') => ({ ok: true, categoryId, kind });
/** 慢慢回的 AI。x.answer(答案, 第几个)＝现在才回。 */
export const slowAi = (on = true) => {
  const wait = [];
  const ai = fakeAi(on, Array.from({ length: 6 }, () => () => new Promise((r) => { wait.push(r); })));
  ai.answer = (a, i = 0) => wait.splice(i, 1)[0](a);
  return ai;
};
/** 看单据的 AI 回的那包（js/ai-note.js 的 createAiPhoto）。 */
export const shot = (o = {}) => ({ ok: true, answer: { r: 'ok', state: 'paid', kind: 'expense', amount_minor: 4730, label: 'TOTAL', clear: true, merchant: 'Pasar Mini Contoh', fuel: false, category_id: 'shopping', date: TODAY, ...o } });
export const nope = (why) => ({ ok: true, answer: { r: 'no', why } });
/** 假的「打开照片」（js/ui/photo-file.js 的 readPhoto）：不画、不压。pics 记下每一张做了几次、丢掉没。 */
export const fakeRead = ({ bad = false, unmade = false } = {}) => {
  const pics = [];
  const read = async (file) => {
    if (bad) throw new Error('empty');
    const pic = { file, png: file.type === 'image/png', w: 3000, h: 4000, src: `blob:原${pics.length + 1}`, n: pics.length + 1, made: 0, gone: 0 };
    pic.make = async () => { pic.made += 1; if (unmade) throw new Error('too big'); return { jpeg: `图${pic.n}`, big: `blob:大${pic.n}`, small: `blob:小${pic.n}` }; };
    pic.drop = () => { pic.gone += 1; };
    pics.push(pic);
    return pic;
  };
  return Object.assign(read, { pics });
};
export const JPG = { type: 'image/jpeg' };
export const PNG = { type: 'image/png' };
export const memory = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
};
export const NOTED = 'jizhang.aiNoted';

/** 开整页。s.send(字)＝打字、按 Enter、等到有结果。calm：减少动态；touch：触控手机。 */
export const page = (t, fn, { day = null, txs = [], ai = fakeAi(false), before, storage = memory(), calm = false, touch = false, aiPhoto = fakeAi(true), read = fakeRead(), refresh = async () => 'ok', fuel = null } = {}) => withDom(t, async (x) => {
  takeSavedForList();
  said();
  const make = document.createElement;
  // 画面上的位置（照 440×956、最上面让开 59）：中间那块高 743；键盘出来就少掉键盘的高度
  const geo = { room: 743, hero: [112, 139], rows: 341, title: 53, input: 0, ruler: () => 0, text: () => 22, log: null };
  const px = (el, k) => parseFloat(el.style.getPropertyValue(k)) || 0;
  document.createElement = (tag) => {
    const el = make(tag);
    const is = (c) => el.classList.contains(c);
    const get = (k, f) => Object.defineProperty(el, k, { configurable: true, get: f });
    if (el.tagName === 'TEXTAREA') el.value = '';
    el.scrollTop = 0;
    get('offsetTop', () => (is('aip-hero') ? geo.hero[0] : is('aip-try') && !el.hidden ? geo.rows + 70 * el.parent.children.indexOf(el) : 0));
    get('offsetHeight', () => (is('aip-hero') ? geo.hero[1] : is('aip-try') && !el.hidden ? 60 : 0));
    get('clientHeight', () => {
      if (!is('aip-stage')) return 0;
      const p = el.closest('.modal-sheet');
      return geo.room - Math.max(0, px(p, '--keyboard') - 26, px(p, '--keyboard-guess') - 26); // 平常输入条下面 34，键盘出来是键盘上面 8
    });
    get('clientWidth', () => (is('aip-input') ? geo.input : 0));
    get('offsetWidth', () => (is('modal-sheet-title') ? geo.title : 0));
    get('scrollWidth', () => (is('aip-ruler') ? geo.ruler(el.textContent) : 0));
    get('scrollHeight', () => (is('aip-input') ? geo.text(el.value) : 0));
    return el;
  };
  const media = globalThis.matchMedia;
  globalThis.matchMedia = (q) => ({ matches: q.includes('reduced-motion') ? calm : q.includes('coarse') ? touch : false });
  const { store } = await makeStore({ clock: { t: NOW }, txs });
  if (before) await before(store);
  const calls = [];
  const homeBot = { rect: () => ({ left: 370, top: 467, width: 54, height: 54 }), hide: (o) => { calls.push(['hide', o]); return true; }, show: (o) => { calls.push(['show', o]); } };
  const q = (sel) => document.querySelectorAll(sel);
  const s = {
    ...x, store, calls, q, ai, geo, storage, homeBot, aiPhoto, read,
    open: (o = {}) => { s.view = openAiSheet(store, { ai, aiPhoto, read, refresh, fuel, day, homeBot, storage, ...o }); return s.view; },
    input: () => x.one('.aip-input'),
    go: () => q('.aip-go')[0],
    bot: () => q('.aip .bot')[0],
    mood: () => s.bot().getAttribute('data-mood'),
    mine: () => store.transactions().filter((r) => r.source === 'bot'),
    text: (sel) => q(sel).map((e) => plain(x.dom.textOf(e))),
    /** 答案卡上的每一列：[分类, 名字 · 哪天, 金额]。 */
    rows: () => q('.aip-item').map((e) => ['.aip-name', '.aip-sub', '.aip-amt'].map((c) => e.querySelectorAll(c).map(x.dom.textOf).join(''))),
    tips: () => s.text('.aip-tip'),
    row: (name) => { const r = q('.aip-row').find((e) => x.dom.textOf(e).includes(name)); fire(r, 'click'); return r; },
    pressed: () => q('.ai-cat').filter((b) => b.getAttribute('aria-pressed') === 'true').map(x.dom.textOf),
    enter: (extra) => fire(s.input(), 'keydown', { key: 'Enter', ...extra }),
    back: () => x.click('.modal-sheet-left'),
    async wait(ms = 820) { await flush(); x.tick(ms); await flush(); },
    async send(v) { x.type(s.input(), v); s.enter(); await s.wait(); },
    async press(sel, text) { x.click(sel, text); await flush(); },
    /** 选好一张（还没等答案）。camera：从「拍一张单据」那个选的。 */
    async pick(file = JPG, camera = false) {
      const el = q('.aip input').find((i) => i.hasAttribute('capture') === camera);
      el.files = [file];
      fire(el, 'change');
      await flush();
    },
    /** 选好一张，等到答案出来。 */
    async shoot(file) { await s.pick(file); await s.wait(900); },
    thumb: () => q('.aip-photo').at(-1),
  };
  s.open();
  try { await fn(s); } finally { // 没送出的字不留给下一条
    for (const i of q('.aip-input')) i.value = '';
    s.view?.close();
    x.tick(5000);
    await flush();
    if (media === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = media;
  }
}, NOW);
