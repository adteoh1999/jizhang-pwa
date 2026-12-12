// B＝子元件「单独用」时的圆角（主控裁定 r2 第 8 点）：它自己基础规则的值；选择器带祖先的规则才算嵌套覆写，
// 元素自己的修饰 class 是变体、算它自己的 B。每个角附来源（档名:行号）。用 CDP CSS.getMatchedStylesForNode 查。
import { CORNERS } from './measure.mjs';

const LONG = { tl: 'border-top-left-radius', tr: 'border-top-right-radius', br: 'border-bottom-right-radius', bl: 'border-bottom-left-radius' };

/** 选择器只有一个复合选择器（没有空白、>、+、~ 连接祖先或兄弟）→ 元素自己的规则。 */
export function isOwnSelector(sel) {
  let s = String(sel); let prev;
  do { prev = s; s = s.replace(/\([^()]*\)/g, '()').replace(/\[[^[\]]*\]/g, '[]'); } while (s !== prev);
  return !/[\s>+~]/.test(s.trim());
}

// border-radius 简写 → 四角（只取水平半径；有「/」就当椭圆照原字串留着）
export function expandShorthand(v) {
  const s = String(v).trim();
  if (s.includes('/')) return { tl: s, tr: s, br: s, bl: s };
  const p = splitTop(s);
  const [a, b = a, c = a, d = b] = p;
  return { tl: a, tr: b, br: c, bl: d };
}
function splitTop(s) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

// 很小的算式求值（只有数字、px、+ − × ÷、括号）；解不出来回 null。不用 eval。
export function evalLength(expr) {
  let s = String(expr).trim().replace(/^calc/, '');
  s = s.replace(/(-?[\d.]+)px/g, '$1');
  if (!/^[\d.\s+\-*/()]+$/.test(s)) return null;
  let i = 0;
  const skip = () => { while (s[i] === ' ') i++; };
  const num = () => {
    skip();
    if (s[i] === '(') { i++; const v = add(); skip(); if (s[i] !== ')') throw new Error('括号'); i++; return v; }
    if (s[i] === '-') { i++; return -num(); }
    const m = s.slice(i).match(/^[\d.]+/); if (!m) throw new Error('数字'); i += m[0].length; return parseFloat(m[0]);
  };
  const mul = () => { let v = num(); for (;;) { skip(); if (s[i] === '*') { i++; v *= num(); } else if (s[i] === '/') { i++; v /= num(); } else return v; } };
  const add = () => { let v = mul(); for (;;) { skip(); if (s[i] === '+') { i++; v += mul(); } else if (s[i] === '-') { i++; v -= mul(); } else return v; } };
  try { const v = add(); skip(); return i === s.length && Number.isFinite(v) ? v : null; } catch { return null; }
}

function resolveVars(value, custom) {
  let s = String(value); let guard = 0;
  while (/var\(/.test(s) && guard++ < 10) {
    s = s.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (all, name, fb) => (custom[name] !== undefined && custom[name] !== '' ? custom[name] : (fb ?? all)));
  }
  return s.trim();
}

/**
 * 查一个子元件的 B。b：launch() 的物件；backendId：元素（伪元素给宿主）；pseudo：'before'／'after'／null；
 * sheets：Map(styleSheetId → 网址)；inherited：{ tl: '12px', … } 父元素算出来的圆角（给 inherit 用）。
 * 回传 { tl: { v, decl, src, own }, … }：v＝数字（px）；decl＝写的值；src＝档名:行号；own＝false 表示没有自己的规则（预设 0）。
 */
export async function lookupB(b, { backendId, pseudo, sheets, inherited = {}, repoUrl }) {
  const { nodeIds } = await b.send('DOM.pushNodesByBackendIdsToFrontend', { backendNodeIds: [backendId] });
  const nodeId = nodeIds[0];
  if (!nodeId) throw new Error(`找不到节点 ${backendId}`);
  const m = await b.send('CSS.getMatchedStylesForNode', { nodeId });
  let matches = m.matchedCSSRules || [];
  if (pseudo) {
    const pe = (m.pseudoElements || []).find((x) => x.pseudoType === pseudo);
    matches = pe ? pe.matches : [];
  }
  const cs = await b.send('CSS.getComputedStyleForNode', { nodeId });
  const custom = {};
  for (const p of cs.computedStyle) if (p.name.startsWith('--')) custom[p.name] = p.value;
  const out = {};
  for (const k of CORNERS) out[k] = { v: 0, decl: '0px', src: '（没有自己的圆角规则，预设 0）', own: false };
  for (const rm of matches) {
    const rule = rm.rule;
    if (rule.origin !== 'regular') continue;
    const sels = (rm.matchingSelectors || []).map((i) => rule.selectorList.selectors[i].text);
    if (!sels.some(isOwnSelector)) continue;
    const props = rule.style.cssProperties.filter((p) => !p.disabled && p.parsedOk !== false);
    const url = sheets.get(rule.styleSheetId) || '';
    const file = url.replace(/^http:\/\/127\.0\.0\.1:\d+\//, ''); // 本机任何埠的前缀都去掉，只留档名
    for (const k of CORNERS) {
      let decl = null; let line = null;
      for (const p of props) {
        if (p.name === LONG[k]) { decl = p.value; line = p.range ? p.range.startLine : line; }
        if (p.name === 'border-radius' && p.range) { decl = expandShorthand(p.value)[k]; line = p.range.startLine; }
      }
      if (decl === null) continue;
      if (line === null) line = rule.style.range ? rule.style.range.startLine : 0;
      out[k] = { decl, src: `${file}:${line + 1}`, own: true, selector: sels.find(isOwnSelector) };
    }
  }
  for (const k of CORNERS) {
    const o = out[k];
    let v = resolveVars(o.decl, custom);
    if (v === 'inherit') v = inherited[k] || '0px';
    o.resolved = v;
    if (/%/.test(v) || /\s/.test(v.replace(/calc\(.*\)/, ''))) { o.v = null; o.ellipse = true; continue; }
    const n = evalLength(v);
    o.v = n;
  }
  return out;
}
