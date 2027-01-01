// 量 App：每个组合（390／320 × 浅／深）× 每个画面：打开 → 一般状态 → 按住（裁定 14）→ 焦点框（裁定 16）→ 其他状态（选中、错误…，裁定 15）。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { measureState } from './core.mjs';
import { SCENARIOS, PAGE_HELPERS } from './screens.mjs';
import { FAKE_NOW, ENV_INIT, backendMocks, seed } from './env.mjs';

export const COMBOS = [
  { id: '390-浅', w: 390, h: 844, dark: false },
  { id: '390-深', w: 390, h: 844, dark: true },
  { id: '320-浅', w: 320, h: 690, dark: false },
  { id: '320-深', w: 320, h: 690, dark: true },
];
export const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
export const JS_PRESSED = ['.home-row', '.home-card', '.stats-summary']; // JS 加 .is-pressed 的元件
/** 左右推得动的盒子：真的往右推一次，说得出是谁撑宽的。页面、面板都只准上下捲。本来就要左右滑的那几排写 ok。 */
export const WIDE = (ok) => `(() => { const out = [];
  for (const e of [document.scrollingElement, ...document.querySelectorAll('*')]) {
    if (!e.getClientRects().length || (e !== document.scrollingElement && !/auto|scroll/.test(getComputedStyle(e).overflowX)) || e.closest(${JSON.stringify(ok)})) continue;
    const was = e.scrollLeft; e.scrollLeft = 9999; const went = e.scrollLeft; e.scrollLeft = was;
    if (went <= 0) continue;
    const edge = e.getBoundingClientRect().left + e.clientWidth;
    const who = [...e.querySelectorAll('*')].map((x) => [x, x.getBoundingClientRect().right - edge]).sort((a, b) => b[1] - a[1])[0];
    out.push((e.className || e.tagName) + ' 推得动 ' + Math.round(went) + ' ← ' + (who ? who[0].getAttribute('class') || who[0].tagName : ''));
  }
  return out; })()`;
export const SIDEWAYS = '.day-strip, .sc-roll'; // 本来就要左右滑的
const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex], [role="switch"], [role="button"]';

/** CSS 里每个带 :active 的选择器 → 要强制 :active 的那个元件（拿掉 :active、截到那一段为止）。 */
export function activeTargets(cssText) {
  const css = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = new Set();
  for (const m of css.matchAll(/([^{}]+)\{/g)) {
    for (const sel of splitTop(m[1], ',')) {
      if (!sel.includes(':active')) continue;
      const parts = sel.trim().split(/(\s*[>+~]\s*|\s+)/);
      let acc = '';
      for (const p of parts) {
        if (p.includes(':active')) { acc += p.replace(/:active/g, ''); break; }
        acc += p;
      }
      if (acc.trim()) out.add(acc.trim());
    }
  }
  return [...out];
}
function splitTop(s, ch) {
  const out = []; let depth = 0; let cur = '';
  for (const c of s) {
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (c === ch && depth === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

export const J = (v) => JSON.stringify(v ?? null);
export function helper(b) {
  return {
    b, sleep: b.sleep, run: (e) => b.run(e),
    async click(sel, text, wait = 700) { await b.run(`window.__ra.click(${J(sel)}, ${J(text)})`); await b.sleep(wait); },
  };
}

export async function forceAll(b, selectors, cls) {
  const { root } = await b.send('DOM.getDocument', { depth: 0 });
  const ids = new Set();
  for (const s of selectors) {
    try { const r = await b.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: s }); r.nodeIds.forEach((x) => ids.add(x)); } catch { /* 选择器浏览器不认得就跳过 */ }
  }
  for (const id of ids) await b.send('CSS.forcePseudoState', { nodeId: id, forcedPseudoClasses: cls }).catch(() => {});
  return [...ids];
}
export async function unforce(b, ids) { for (const id of ids) await b.send('CSS.forcePseudoState', { nodeId: id, forcedPseudoClasses: [] }).catch(() => {}); }

/**
 * ctx：{ b, sheets, bCache, frozenB, origins: { data, empty, login }（网址）}。opts：{ combos, only, log }。
 * 回传 { runs: [{ combo, scenario, state, rows, error }], screens: 有量到的画面 }。
 */
export async function runApp(ctx, { combos = COMBOS, only = null, log = () => {}, shot = null } = {}) {
  const { b } = ctx;
  const css = readFileSync(join(ctx.repo, 'css/app.css'), 'utf8');
  const actives = activeTargets(css);
  b.mocks.length = 0;
  b.mocks.push(...backendMocks());
  // 同一个浏览器跑第二轮（--check 结尾的变异自检）时不重复加
  if (!ctx.appInitDone) {
    await b.addInit(FAKE_NOW);
    await b.addInit(ENV_INIT(true));
    await b.addInit(PAGE_HELPERS);
    ctx.appInitDone = true;
  }
  const ua = (await b.send('Browser.getVersion')).userAgent;
  const runs = [];
  const S = helper(b);
  for (const combo of combos) {
    await b.viewport(combo.w, combo.h);
    await b.media({ dark: combo.dark });
    ctx.vw = combo.w; ctx.vh = combo.h;
    // 每个组合开始前：三个来源都清空资料库与 localStorage，重新放假资料（前一组合的操作不会影响这一组）
    for (const [name, base] of Object.entries(ctx.origins)) {
      await b.goto(`${base}css/app.css`, 200);
      await b.run(`(async () => { localStorage.clear(); sessionStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('jizhang'); q.onsuccess = q.onerror = q.onblocked = () => r(); }); return 1; })()`);
      if (name !== 'login') log(`  ${combo.id} 假资料（${name}）：${await seed(b, base, { withData: name === 'data' })}`);
    }
    for (const sc of SCENARIOS) {
      if (only && !only.includes(sc.id)) continue;
      const base = ctx.origins[sc.origin || 'data'];
      const inits = [];
      if (sc.browserTab) {
        inits.push(await b.addInit(ENV_INIT(false)));
        await b.send('Emulation.setUserAgentOverride', { userAgent: IPHONE_UA });
      }
      const t0 = Date.now();
      const record = (state, res, extra = {}) => runs.push({ combo: combo.id, scenario: sc.id, state, rows: res.rows, animsLeft: res.animsLeft, layout: res.layout, ...extra });
      try {
        await b.goto(`${base}${sc.url || ''}`, 1800);
        await b.send('DOM.getDocument', { depth: 0 });
        await sc.open(S);
        // 「打开确认」：画面上要看得到这个元件，才算打开对的画面（0 处的画面靠它防「没打开」）
        if (sc.ready && !(await b.run(`[...document.querySelectorAll(${J(sc.ready)})].some((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')`))) throw new Error(`没打开：看不到 ${sc.ready}`);
        await b.sleep(300);
        if (shot) await shot(sc, 'base', combo);
        record('base', await measureState(ctx, { state: 'base' }), { wide: await b.run(WIDE(SIDEWAYS)) });
        if (sc.press !== false) {
          const ids = await forceAll(b, actives, ['active']);
          await b.run(`(() => { for (const e of document.querySelectorAll(${J(JS_PRESSED.join(','))})) e.classList.add('is-pressed'); return 1; })()`);
          await b.sleep(250);
          record('pressed', await measureState(ctx, { state: 'pressed' }), { forced: ids.length });
          // 卡片按下的淡色遮罩只在「减少动态效果」时出现（裁定 14）
          // 只算画面上看得到的（其他分页的卡片还在 DOM 里，但藏着）
          const cards = await b.run(`[...document.querySelectorAll('.home-card, .stats-summary')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').length`);
          if (cards) {
            await b.media({ dark: combo.dark, motion: 'reduce' });
            await b.sleep(300);
            record('pressed-reduced', await measureState(ctx, { state: 'pressed-reduced' }));
            await b.media({ dark: combo.dark });
          }
          await unforce(b, ids);
          await b.run(`(() => { for (const e of document.querySelectorAll('.is-pressed')) e.classList.remove('is-pressed'); return 1; })()`);
          await b.sleep(250);
        }
        if (sc.focus !== false) {
          const ids = await forceAll(b, [FOCUSABLE], ['focus', 'focus-visible']);
          await b.sleep(150);
          record('focus', await measureState(ctx, { state: 'focus', focus: true }), { forced: ids.length });
          await unforce(b, ids);
        }
        for (const st of sc.states || []) {
          await st.apply(S);
          await b.sleep(300);
          if (shot) await shot(sc, st.id, combo);
          record(st.id, await measureState(ctx, { state: st.id, keepScroll: !!st.keepScroll }));
        }
        log(`  ${combo.id} ${sc.id}：${runs.filter((r) => r.combo === combo.id && r.scenario === sc.id).map((r) => `${r.state} ${r.rows.length}`).join('、')}（${((Date.now() - t0) / 1000).toFixed(1)} 秒；console 错误 ${b.page.consoleErrors.filter((e) => !/favicon|404/.test(e)).length}）`);
      } catch (e) {
        runs.push({ combo: combo.id, scenario: sc.id, state: 'error', rows: [], error: String(e.message || e) });
        log(`  ✗ ${combo.id} ${sc.id}：${String(e.message || e).slice(0, 200)}`);
      } finally {
        for (const id of inits) await b.removeInit(id);
        if (sc.browserTab) await b.send('Emulation.setUserAgentOverride', { userAgent: ua });
        try { await b.run(`(() => { localStorage.removeItem('jz_appearance'); return 1; })()`); } catch { /* 页面坏了就算了 */ }
      }
    }
  }
  return { runs };
}
