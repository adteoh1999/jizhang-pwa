// AI 记账（v5.0）：设置页「AI 记账」一区——「认不出时问 AI」开关（设计 §8）；关键词、隐私说明跟着改的字（§11）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withDom, makeStore, flush, A } from './helpers/pocket-ui.js';
import { envText, mountSettings } from '../js/ui/settings.js';
import { createAiNote } from '../js/ai-note.js';
import { plain } from './helpers/plain.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const S = { user_id: A, email: 'me@x.com' };

test('设置页：关于 › 环境写「PWA」或「浏览器」；邮箱、名字一律当文字放，不用 innerHTML', () => {
  assert.deepEqual([envText({ standalone: true }), envText({ standalone: false }), envText()], ['PWA', '浏览器', '浏览器']);
  const src = read('js/ui/settings.js');
  assert.match(src, /export function mountSettings\(/);
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML/);
});

/** 真的 store、真的 ai-note.js（同意记在 meta），挂设置页。 */
const settings = (t, fn, { session = S, on = null } = {}) => withDom(t, async (x) => {
  const every = globalThis.setInterval; // 同步诊断每 5 秒：测试结束不留计时器
  globalThis.setInterval = () => 0;
  try {
    const { store } = await makeStore({ clock: { t: Date.now() } });
    const aiNote = createAiNote({ store, fetchFn: () => assert.fail('设置页不该问 AI'), userId: A });
    if (on !== null) await aiNote.setConsent(on);
    const [root, meRoot] = [x.dom.mk('div'), x.dom.mk('div')];
    document.body.append(root, meRoot);
    const api = mountSettings(root, store, { session, meRoot, aiNote, pockets: { mine: async () => ({ ok: true }) } });
    await flush();
    const heads = root.children.map((c) => c.querySelector && c.querySelector('.settings-header')).filter(Boolean).map(x.dom.textOf);
    const sw = () => root.querySelectorAll('[role="switch"]').find((e) => plain(x.dom.textOf(e)) === '认不出时问 AI');
    await fn({ ...x, root, api, aiNote, store, heads, sw });
  } finally {
    globalThis.setInterval = every;
  }
});
const checked = (e) => e.getAttribute('aria-checked');

test('有登录才有「AI 记账」一区：在「分类」和「数据」中间，一个开关，说明逐字、读屏念得到', async (t) => {
  await settings(t, async (s) => {
    const at = s.heads.indexOf('AI 记账');
    assert.deepEqual(s.heads.slice(at - 1, at + 2), ['分类', 'AI 记账', '数据']);
    const note = document.querySelectorAll('.settings-footer').find((e) => e.id !== '' && e.id === s.sw().getAttribute('aria-describedby'));
    assert.equal(plain(s.dom.textOf(note)), 'AI 记账认不出分类时，把你写的字和分类名称交给 AI 服务商，一般最多留 30 天。关掉就先放「其他」。');
  });
  await settings(t, async (s) => { assert.equal(s.heads.includes('AI 记账'), false); }, { session: null });
});

test('没回答过、关掉过 → 关；同意过 → 开；按一下就换、存起来', async (t) => {
  for (const [on, want] of [[null, 'false'], [false, 'false'], [true, 'true']]) {
    await settings(t, async (s) => {
      assert.equal(checked(s.sw()), want);
      s.click('[role="switch"]', '认不出时问 AI');
      assert.equal(checked(s.sw()), want === 'true' ? 'false' : 'true', '不等存好就动');
      await flush();
      assert.equal(await s.aiNote.consent(), want !== 'true');
    }, { on });
  }
});

test('在面板里按了［可以］，再切到设置 → 是开的', (t) => settings(t, async (s) => {
  await s.aiNote.setConsent(true);
  s.api.enter();
  await flush();
  assert.equal(checked(s.sw()), 'true');
}));

test('一进设置就按：刚才读到一半的旧答案不会把开关盖回去', (t) => settings(t, async (s) => {
  const real = s.store.getMeta;
  let late;
  s.store.getMeta = async (k) => { const v = await real.call(s.store, k); await new Promise((r) => { late = r; }); return v; };
  s.api.enter();
  await flush();
  s.store.getMeta = real;
  s.click('[role="switch"]', '认不出时问 AI');
  late();
  await flush();
  assert.deepEqual([checked(s.sw()), await s.aiNote.consent()], ['true', true]);
}));

test('存不进这台手机 → 弹回真的样子，不丢错', (t) => settings(t, async (s) => {
  s.store.setMeta = async () => { throw new Error('QuotaExceededError'); };
  s.click('[role="switch"]', '认不出时问 AI');
  await flush();
  assert.deepEqual([checked(s.sw()), s.logs], ['false', ['[settings] AI 记账的开关没存成：Error']]);
}));

test('接线：app.js 只建一个 aiNote，面板和设置页用同一个', () => {
  const app = read('js/app.js');
  assert.match(app, /const aiNote = createAiNote\(\{ store, fetchFn: \(url, init\) => fetch\(url, init\), userId: session\.user_id \}\);/);
  assert.equal(app.split('createAiNote(').length, 2);
  const at = app.indexOf('const settings = mountSettings(');
  assert.ok(at > 0);
  assert.match(app.slice(at, app.indexOf('});', at)), /\baiNote,/);
});

test('关键词的 4 处字：AI 记账也会用', () => {
  const k = read('js/ui/keywords-page.js');
  for (const line of [
    "export const KEYWORDS_FOOTER = '用 AI 记账时，备注或店名有你的关键词，就一定记成对应的分类。';",
    "'例如加「grab → 交通」，之后写「Grab 12.50」，就一定记成交通。'",
    "'备注或店名含关键词（不分大小写），就一定记成那个分类，不管 AI 怎么认。两个都对上时，用比较长的那个。'",
    '`之后记账不会再用「${rec.keyword}」决定分类，旧的记录不会改`',
  ]) assert.ok(k.includes(line), line);
});
