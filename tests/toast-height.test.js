// Task 17c-2 第 1 题（用户 2026-12-10 选 A；主控 19:42 裁定）：共用提示条加高度上限。
// 大字级＋长句（卡包「记好了：…」、首页删除）时提示条长高到超出画面顶、「撤销」跑到画面外点不到。
// 做法：字（.toast-message）最高到「整条提示条上缘在安全区下 16」，放不下就在提示条里面上下捲；「撤销」（.toast-action）不缩、在右边置中，永远整颗看得到。
// .toast-message 全档只准一条规则（toast-wrap.test.js 锁），新属性加在同一条里。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter } from './helpers/css-tokens.js';

const decls = (body) => [...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]);
const px = (v) => { if (v === '0') return 0; const m = /^(-?\d+(?:\.\d+)?)px$/.exec(v); assert.ok(m, `要是 px：${v}`); return Number(m[1]); };

test('.toast-message 高度上限：先写 100vh 当后备、再写 100dvh（iOS 工具列伸缩时照实际可见高）；扣掉导航岛（--tabbar-total）与安全区（--safe-top）', () => {
  const d = decls(blockAfter(css, '\n.toast-message {')).filter(([k]) => k === 'max-height').map(([, v]) => v);
  assert.equal(d.length, 2, `max-height 要刚好两行（后备＋dvh），现在 ${d.length}`);
  const re = (unit) => new RegExp(`^calc\\(100${unit} - var\\(--tabbar-total\\) - var\\(--safe-top\\) - (\\d+)px\\)$`);
  assert.match(d[0], re('vh'), '第一行是 100vh 的后备');
  assert.match(d[1], re('dvh'), '第二行是 100dvh（写在后面才盖得过）');
  assert.equal(re('vh').exec(d[0])[1], re('dvh').exec(d[1])[1], '两行扣的数一样');
});

test('扣的数＝上面留 16＋提示条离导航岛（.toast 的 bottom 加的那段）＋提示条上下内距：整条最高时上缘刚好在安全区下 16', () => {
  const toast = Object.fromEntries(decls(blockAfter(css, '\n.toast {')));
  const gap = /^calc\(var\(--tabbar-total\) \+ (\d+)px\)$/.exec(toast.bottom);
  assert.ok(gap, `.toast 的 bottom 形状变了：${toast.bottom}`);
  const [padTop, , padBottom = padTop] = toast.padding.split(/\s+/).map(px);
  const max = decls(blockAfter(css, '\n.toast-message {')).find(([k]) => k === 'max-height');
  assert.ok(max, '.toast-message 要有 max-height');
  const m = /- (\d+)px\)$/.exec(max[1]);
  assert.ok(m, `max-height 最后要扣 Npx：${max[1]}`);
  const n = Number(m[1]);
  assert.equal(n, 16 + Number(gap[1]) + padTop + padBottom, `扣 ${n}px，要是 16＋${gap[1]}＋${padTop}＋${padBottom}`);
  // 字的上限算的是 border-box（含字自己的上下内距 6），全档 * 是 border-box 才对得上
  assert.match(css, /\*, \*::before, \*::after \{ box-sizing: border-box; \}/);
});

test('.toast-message 放不下就在里面上下捲（overflow-y: auto），捲到底不带动后面的页面（overscroll-behavior: contain）；左右不捲（照旧断行）', () => {
  const d = Object.fromEntries(decls(blockAfter(css, '\n.toast-message {')));
  assert.equal(d['overflow-y'], 'auto');
  assert.equal(d['overscroll-behavior'], 'contain');
  assert.ok(!('overflow' in d) && !('overflow-x' in d), '不另外设左右捲');
  assert.equal(d['overflow-wrap'], 'anywhere', '照旧断行');
});

test('「撤销」永远整颗看得到、点按 ≥ 44：.toast-action 不缩（flex: none）、看起来 36 高＋伪元素上下各 4；.toast 本身不加高度上限、不裁切（伪元素不被切）、按钮在右边置中', () => {
  const act = Object.fromEntries(decls(blockAfter(css, '\n.toast-action {')));
  assert.equal(act.flex, 'none');
  assert.equal(px(act['min-height']), 36);
  const hit = Object.fromEntries(decls(blockAfter(css, '\n.toast-action::after {')));
  const [top, , bottom = top] = hit.inset.split(/\s+/).map(px);
  assert.ok(36 - top - bottom >= 44, `点按高 ${36 - top - bottom}`);
  const toast = Object.fromEntries(decls(blockAfter(css, '\n.toast {')));
  assert.equal(toast['align-items'], 'center', '按钮在提示条右边上下置中');
  for (const k of ['max-height', 'height', 'overflow', 'overflow-y']) assert.ok(!(k in toast), `.toast 不准有 ${k}（上限只放在字上）`);
});
