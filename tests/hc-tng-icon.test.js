// 改版 C Task 20-2（主控裁定 R2-3；Task 9 审核 Minor 2）：增加对比度时 TNG 图标不要框。
// 增加对比度区块的 .home-row .home-row-icon:not(.is-muted)（优先度 0,3,0）把内框也加到 TNG 图标上；图片盖不住四个圆角的反锯齿边缘，
// 改前实拍（HEAD cd2d439）四角共 128 个装置像素看得到内框（最多差 39 阶）。
// 做法：is-tng 不能写进 @media（tests/home-tng.test.js「is-tng 只出现在最外层规则」），所以在那块 @media「后面」写一条同优先度的最外层规则，靠顺序赢。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter } from './helpers/css-tokens.js';

const HC = '@media (prefers-contrast: more)';
const RULE = '.home-row-content .home-row-icon.is-tng';
const FRAME = '.home-row .home-row-icon:not(.is-muted)';
function topLevelBlocks(src) {
  const out = [];
  let depth = 0;
  let from = 0;
  let open = -1;
  for (let k = 0; k < src.length; k++) {
    const ch = src[k];
    if (ch === '{') {
      if (depth++ === 0) open = k;
    } else if (ch === '}') {
      if (--depth === 0) { out.push({ start: from, open, end: k, prelude: src.slice(from, open).trim(), body: src.slice(open + 1, k) }); from = k + 1; }
    } else if (ch === ';' && depth === 0) from = k + 1;
  }
  return out;
}
// 只有 class（含 :not() 里的 class）的选择器：优先度＝class 个数
const classCount = (sel) => (sel.match(/\.[\w-]+/g) || []).length;

test('增加对比度时 TNG 图标不要框：最外层一条 .home-row-content .home-row-icon.is-tng { box-shadow: none; }', () => {
  const marker = `\n${RULE} {`;
  assert.equal(css.split(marker).length - 1, 1, `${RULE} 要刚好一条，写在行首（最外层）`);
  assert.match(blockAfter(css, marker), /^\s*box-shadow:\s*none;\s*$/);
  const before = css.slice(0, css.indexOf(marker) + 1);
  assert.equal((before.match(/\{/g) || []).length - (before.match(/\}/g) || []).length, 0, '要在最外层（不在 @media 里）');
});

test('它排在每一块含内框规则（.home-row .home-row-icon:not(.is-muted)）的增加对比度 @media 之后，而且优先度不低于内框规则（同为 0,3,0，靠顺序赢）', () => {
  const at = css.indexOf(`\n${RULE} {`);
  assert.ok(at >= 0, `找不到 ${RULE}`);
  const blocks = topLevelBlocks(css).filter((b) => b.prelude === HC && b.body.includes(FRAME));
  assert.ok(blocks.length >= 1, '找不到内框规则所在的增加对比度区块');
  for (const b of blocks) assert.ok(at > b.end, '要排在那块 @media 后面');
  assert.ok(classCount(RULE) >= classCount(FRAME), `${classCount(RULE)} < ${classCount(FRAME)}`);
});
