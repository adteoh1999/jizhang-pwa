// 给「读原始码的测试」用的去注释器：去掉 // 与 /* */ 注释（Task 9 审核 9-5／9-6：从 tests/wording-admin.test.js 逐字搬来，程式不变）。
// 换成空白、换行留着（长度、行号不变）。字串 '…' "…"、模板 `…`（含 ${…} 巢状）、正则字面量原样留着（网址里的 // 不会被当注释）。
export function stripComments(src) {
  const out = [];
  const stack = []; // 遇到 { 推 '{'；模板里遇到 ${ 推 '${'；} 弹出 '${' 就回到模板
  const n = src.length;
  let i = 0;
  let prev = ''; // 上一个记号的最后一个字元（判断 / 是除号还是正则）
  let word = ''; // 上一个记号是识别字时的字（return /x/ 之类）
  const blank = (a, b) => out.push(src.slice(a, b).replace(/[^\n]/g, ' '));
  const keep = (a, b) => out.push(src.slice(a, b));
  const KW = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof']);
  const template = () => { // i 在模板内容的开头（` 或 } 之后）
    const a = i;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '`') { i += 1; keep(a, i); prev = ')'; word = ''; return; }
      if (c === '$' && src[i + 1] === '{') { i += 2; keep(a, i); stack.push('${'); prev = '('; word = ''; return; }
      i += 1;
    }
    keep(a, n);
  };
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      const a = i;
      while (i < n && src[i] !== '\n') i += 1;
      blank(a, i);
    } else if (c === '/' && d === '*') {
      const a = i;
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
      blank(a, i);
    } else if (c === "'" || c === '"') {
      const a = i;
      i += 1;
      while (i < n && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1;
      i += 1;
      keep(a, i); prev = ')'; word = '';
    } else if (c === '`') {
      i += 1; out.push('`'); template();
    } else if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev) || KW.has(word))) {
      // 正则字面量：到同一行没被跳脱、不在 [...] 里的 /，再加旗标
      const a = i;
      i += 1;
      let cls = false;
      while (i < n && src[i] !== '\n') {
        const x = src[i];
        if (x === '\\') { i += 2; continue; }
        if (x === '[') cls = true;
        else if (x === ']') cls = false;
        else if (x === '/' && !cls) break;
        i += 1;
      }
      i += 1;
      while (i < n && /[a-z]/i.test(src[i])) i += 1;
      keep(a, i); prev = ')'; word = '';
    } else if (/[\w$]/.test(c)) {
      const a = i;
      while (i < n && /[\w$]/.test(src[i])) i += 1;
      keep(a, i); prev = 'a'; word = src.slice(a, i);
    } else if (/\s/.test(c)) {
      keep(i, i + 1); i += 1;
    } else if (c === '{') {
      stack.push('{'); keep(i, i + 1); i += 1; prev = '{'; word = '';
    } else if (c === '}') {
      i += 1;
      out.push('}');
      if (stack.pop() === '${') template();
      else { prev = '}'; word = ''; }
    } else {
      keep(i, i + 1); i += 1; prev = c; word = '';
    }
  }
  return out.join('');
}
