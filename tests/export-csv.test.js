// 导出 CSV：先试分享，分享不行就下载；没有账就说一声。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createExporter } from '../js/ui/export-csv.js';

const store = (n = 2) => ({ transactions: () => Array(n).fill({}), exportCSV: () => '﻿日期,金额\n' });
const doc = () => ({ visibilityState: 'visible', addEventListener() {}, removeEventListener() {} });
const tick = () => new Promise((r) => setTimeout(r, 0));

function rig({ canShare = false, share, n = 2, canShareThrows = false, now } = {}) {
  const saved = [];
  const notes = [];
  const shared = [];
  const nav = {
    canShare: canShareThrows ? () => { throw new TypeError('files'); } : () => canShare,
    share: (data) => { shared.push(data); return share ? share(data) : Promise.resolve(); },
  };
  const exportCsv = createExporter(store(n), {
    nav, doc: doc(), save: (f) => saved.push(f), notify: (o) => notes.push(o),
    ...(now ? { now } : {}),
  });
  return { exportCsv, saved, notes, shared };
}


test('不能分享、canShare 丢错 → 下载', () => {
  for (const o of [{}, { canShareThrows: true }]) {
    const r = rig(o);
    r.exportCsv();
    assert.equal(r.saved.length, 1);
    assert.equal(r.notes.length + r.shared.length, 0);
  }
});

test('能分享 → 分享 CSV 档，不下载', async () => {
  const r = rig({ canShare: true });
  r.exportCsv();
  await tick();
  assert.equal(r.shared.length, 1);
  assert.equal(r.shared[0].files[0].type, 'text/csv');
  assert.equal(r.saved.length + r.notes.length, 0);
});

test('分享失败（不是取消，含同步丢错）→ 下载；在分享选单按取消 → 什么都不做', async () => {
  const abort = Object.assign(new Error('x'), { name: 'AbortError' });
  for (const [share, n] of [[() => Promise.reject(new Error('x')), 1], [() => { throw new Error('x'); }, 1], [() => Promise.reject(abort), 0]]) {
    const r = rig({ canShare: true, share });
    r.exportCsv();
    await tick();
    assert.equal(r.saved.length, n, String(share));
    assert.equal(r.notes.length, 0);
  }
});

test('没有记录：只说「没有可导出的记录」', () => {
  const r = rig({ n: 0 });
  r.exportCsv();
  assert.deepEqual(r.notes, [{ title: '没有可导出的记录' }]);
  assert.equal(r.saved.length + r.shared.length, 0);
});

// ---------- 代码审核 r1（导出）补充 ----------
test('分享计时全部用注入的 now（复审建议 4）', () => {
  const src = readFileSync(new URL('../js/ui/export-csv.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src.slice(src.indexOf('export function createExporter')), /Date\.now\(\)/);
});

test('分享面板一直没回应：30 秒内再按不重复分享；超过 30 秒再按 → 当上一轮已结束（审核建议 4）', () => {
  const clock = { t: 1_000_000 };
  const r = rig({ canShare: true, share: () => new Promise(() => {}), now: () => clock.t });
  r.exportCsv();
  r.exportCsv();
  assert.equal(r.shared.length, 1);
  clock.t += 29_000;
  r.exportCsv();
  assert.equal(r.shared.length, 1);
  clock.t += 2_000;
  r.exportCsv();
  assert.equal(r.shared.length, 2);
});

