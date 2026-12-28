// h(tag, attrs?, ...children)：建立元素的小工具
// attrs.class → className；attrs.on → { click: fn, ... }；其余照属性设定（true → 空字串，false/null/undefined → 略过）
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key === 'class') el.className = value;
    else if (key === 'on') for (const [type, fn] of Object.entries(value)) el.addEventListener(type, fn);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  append(el, children);
  return el;
}

// 换行时整个不拆：数字和单位、日期、时间，还有分词不认得的词
const KEEP = new RegExp(`(${[
  /Apple Pay|TNG 或|RM \d[\d,.]*|iOS \d+|\d+ 月 \d+ 日|\d+ (?:小时|[年次天则笔个])|按 \d|[上下]午 \d+:\d\d/,
  /快捷指令|自动化|机器人|服务[器商]|密钥|光标|安卓|写一句|去添加|照图|付过钱|有没有|认不出|第一则|这一页|那一[格笔]|一分钟|一小时/,
  /账自己记好(?=。)/, // 设置那一列底下那句；大字那张太窄，放不下五个字
].map((r) => r.source).join('|')})`);
const WORDS = Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'word' }) : null; // iOS 14.5 起；没有就只管 KEEP
const WJ = String.fromCharCode(0x200d); // 看不见、不占位置，前后不给换行。不用 U+2060：有些中文语音会一个字一个字念
const NBSP = String.fromCharCode(0xa0);

/** 字很大、手机很窄时照「词」换行，不剩一个字掉到下一行：不该拆开的字用看不见的字元黏起来（一个词比一行还宽时照样会断）。 */
export function glue(text) {
  const bits = text.split(KEEP).flatMap((t, i) => (i % 2 ? t.replace(/ /g, NBSP) : t.split(/([一-鿿]+)/)
    .flatMap((x) => (!/^[一-鿿]/.test(x) ? x : WORDS ? [...WORDS.segment(x)].map((w) => w.segment) : [...x])))).filter(Boolean);
  const out = [];
  for (const bit of [...bits, '']) {
    const n = out.length - 1;
    const one = !!WORDS && /^[一-鿿]$/.test(out[n]); // 上一个词只有一个字：找旁边的一起
    if (WORDS && /^[的了吗]$/.test(bit) && /[一-鿿]$/.test(out[n])) out[n] += bit; // 跟前面的字，不放在行首
    else if (one && /^[一-鿿]/.test(bit)) out[n] += bit;
    else if (one && /[一-鿿」]$/.test(out[n - 1])) out.splice(n - 1, 2, out[n - 1] + out[n], bit);
    else if (one && bit[0] === '「') out[n] += bit;
    else out.push(bit);
  }
  return out.map((c) => c.replace(/[一-鿿](?=[一-鿿「])|」(?=[一-鿿])/g, `$&${WJ}`)).join('');
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false || c === true) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : String(c));
  }
}
