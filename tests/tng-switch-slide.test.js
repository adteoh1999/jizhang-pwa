// 开关切换时圆钮滑过去、底色一下子换（改版 C Task 19 ⑮）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter } from './helpers/css-tokens.js';

const transitioned = (body) => [...body.matchAll(/transition\s*:\s*([^;]+);/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/).map((x) => x.trim().split(/\s+/)[0]));

test('.tng-switch 不过渡（底色一下子换；动画只动 transform、opacity），其他宣告一个字都不改', () => {
  assert.equal(css.split('\n.tng-switch {').length - 1, 1, '.tng-switch 只有一条');
  const sw = blockAfter(css, '\n.tng-switch {');
  assert.doesNotMatch(sw, /transition/);
  assert.equal(sw, '\n  flex: none; position: relative; width: 51px; height: 31px; border-radius: 999px;\n  background: var(--fill);\n');
});

test('.tng-switch::after 只过渡 transform（0.2s --ease-out，原样）；减少动态效果两个都不过渡', () => {
  const knob = blockAfter(css, '\n.tng-switch::after {');
  assert.match(knob, /transition:\s*transform 0\.2s var\(--ease-out\);/);
  assert.deepEqual(transitioned(knob), ['transform']);
  const RM = '@media (prefers-reduced-motion: reduce) {';
  let found = 0;
  for (let i = css.indexOf(RM); i >= 0; i = css.indexOf(RM, i + 1)) {
    for (const m of blockAfter(css, RM, i).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sels = m[1].split(',').map((s) => s.trim());
      if (sels.includes('.tng-switch') && sels.includes('.tng-switch::after') && /transition:\s*none;/.test(m[2])) found += 1;
    }
  }
  assert.equal(found, 1);
});
