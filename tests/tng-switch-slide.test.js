// 改版 C Task 19 ⑮：TNG「AI 自动分类」开关切换时圆钮滑过去（主控裁定 task-19-rulings.md 第 19 条）。
// 开关要等服务器回应才变（整页重画），新画的开关没有「前一个样子」所以不会动：重画后先设回旧值、读一次版面、再设新值，过渡才播得出来。
// TNG 功能与现有 TNG 测试都不动；这里测纯函数、render 里的接线顺序（读原始码）、CSS（底色一下子换、只有圆钮滑）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { css, blockAfter } from './helpers/css-tokens.js';
import * as TNG from '../js/ui/tng-page.js';

const NOW = new Date('2026-12-18T12:30:00Z');
const onView = (ai) => TNG.tngView({
  state: 'on', seen_at: '2026-12-18T12:00:00Z', recorded_at: '2026-12-18T12:10:00Z', today: {}, ai_ok: { tng: ai },
}, { owner: true, now: NOW });
const waitingView = () => TNG.tngView({ state: 'waiting', today: {} }, { owner: true, now: NOW });

test('tngSwitchFrom：前后画面都有 AI 开关、值不同 → 回旧值（字串）', () => {
  assert.ok(onView(true).buttons.includes('ai') && onView(true).ai === true, '前提：on 画面有开关、ai 是 true');
  assert.equal(onView(false).ai, false);
  assert.equal(TNG.tngSwitchFrom(onView(false), onView(true)), 'false');
  assert.equal(TNG.tngSwitchFrom(onView(true), onView(false)), 'true');
});

test('tngSwitchFrom：值没变、第一次画（载入中）、前一个或下一个画面没有开关 → null', () => {
  assert.equal(TNG.tngSwitchFrom(onView(true), onView(true)), null);
  assert.equal(TNG.tngSwitchFrom(onView(false), onView(false)), null);
  const loading = TNG.tngView(null);
  assert.equal(loading.state, 'loading');
  assert.equal(TNG.tngSwitchFrom(loading, onView(true)), null);
  assert.ok(!waitingView().buttons.includes('ai'), '前提：等待中的画面没有开关');
  assert.equal(TNG.tngSwitchFrom(waitingView(), onView(true)), null);
  assert.equal(TNG.tngSwitchFrom(onView(true), waitingView()), null);
  assert.equal(TNG.tngSwitchFrom(undefined, onView(true)), null);
  assert.equal(TNG.tngSwitchFrom(onView(true), undefined), null);
});

// ---------- render 接线（读原始码；比顺序前先去注释） ----------
const src = readFileSync(new URL('../js/ui/tng-page.js', import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
function renderBody() {
  const a = src.indexOf('  function render() {');
  const b = src.indexOf('  function markBusy(on) {', a);
  assert.ok(a >= 0, '找不到 render');
  assert.ok(b > a, '找不到 render 的结尾（markBusy）');
  return strip(src.slice(a, b));
}

test('render：换掉 view 之前先记下开关的旧值', () => {
  const body = renderBody();
  const iFrom = body.indexOf('const slideFrom = tngSwitchFrom(view, next);');
  const iView = body.indexOf('view = next;');
  assert.ok(iFrom >= 0, '要有 const slideFrom = tngSwitchFrom(view, next);');
  assert.ok(iView > iFrom, '要在 view = next; 之前');
  assert.equal(body.indexOf('view = next;', iView + 1), -1, 'view = next; 只有一处');
});

test('render：画面换好之后，同一个同步步骤里「设旧值 → 读一次版面 → 设新值」', () => {
  const body = renderBody();
  const iRC = body.indexOf('body.replaceChildren(...[');
  const iRCEnd = body.indexOf('].filter(Boolean));', iRC);
  assert.ok(iRC >= 0 && iRCEnd > iRC, '找不到 body.replaceChildren(...[ … ].filter(Boolean));');
  const iIf = body.indexOf('if (slideFrom) {', iRCEnd);
  assert.ok(iIf > iRCEnd, 'if (slideFrom) { 要在画面换好之后');
  const blk = blockAfter(body, 'if (slideFrom) {', iIf);
  const steps = [
    `const sw = aiGroup.querySelector('[role="switch"]');`,
    "sw.setAttribute('aria-checked', slideFrom);",
    'void sw.offsetWidth;',
    "sw.setAttribute('aria-checked', view.ai ? 'true' : 'false');",
  ].map((s) => [s, blk.indexOf(s)]);
  for (const [s, i] of steps) assert.ok(i >= 0, `少了 ${s}`);
  const at = steps.map(([, i]) => i);
  assert.deepEqual([...at].sort((x, y) => x - y), at, '顺序：找开关 → 设旧值 → 读版面 → 设新值');
  assert.doesNotMatch(blk, /\bawait\b|setTimeout|requestAnimationFrame|queueMicrotask|\.then\(/, '要同步做完');
});

test('建开关那几行一个字都不改', () => {
  const build = [
    "      const sw = h('button', {",
    "        type: 'button', class: 'inset-row tng-switch-row', role: 'switch', 'aria-checked': view.ai ? 'true' : 'false',",
    "        'aria-describedby': noteId, 'data-act': 'ai', on: { click: () => onAct('ai') },",
    "      }, h('span', { class: 'inset-row-label' }, TNG_BUTTONS.ai), h('span', { class: 'tng-switch', 'aria-hidden': 'true' }));",
    "      aiGroup = h('section', { class: 'settings-section' },",
    "        h('div', { class: 'inset-group' }, sw), h('p', { class: 'settings-footer', id: noteId }, T.aiNote));",
  ].join('\n');
  assert.equal(src.split(build).length - 1, 1);
});

// ---------- CSS：底色一下子换、圆钮滑过去 ----------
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
