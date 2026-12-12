// 布局比对（裁定 13）：两份 run.mjs --layout 的结果，逐画面状态、逐元素比 border-box（x、y、宽、高），差要是 0。
// 用法：node scripts/radius-audit/layout-diff.mjs <改前.json> <改后.json> [噪声.json]
//   噪声.json（可无）：同一份 CSS 连跑两次的比对结果（--save-noise 存），里面列到的元素不算（例如一直在转的动画）。
//   --save-noise=<档>：把这次比出的差异存成噪声清单（只在两边是同一份 CSS 时用）。
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith('--'));
const saveNoise = (args.find((a) => a.startsWith('--save-noise=')) || '').slice('--save-noise='.length);
const [A, B] = files.slice(0, 2).map((f) => JSON.parse(readFileSync(f, 'utf8')));
const noise = files[2] ? new Set(JSON.parse(readFileSync(files[2], 'utf8'))) : new Set();
const diffs = []; const noiseHit = [];
const keys = new Set([...Object.keys(A), ...Object.keys(B)]);
for (const k of [...keys].sort()) {
  if (!A[k] || !B[k]) { diffs.push(`${k}：只有${A[k] ? '改前' : '改后'}有这个画面状态`); continue; }
  const els = new Set([...Object.keys(A[k]), ...Object.keys(B[k])]);
  for (const e of els) {
    if (A[k][e] === B[k][e]) continue;
    const id = `${k} ${e}`;
    if (noise.has(id)) { noiseHit.push(id); continue; }
    diffs.push(`${id}：${A[k][e] || '（没有）'} → ${B[k][e] || '（没有）'}`);
  }
}
if (saveNoise) {
  writeFileSync(saveNoise, JSON.stringify(diffs.map((d) => d.split('：')[0])));
  console.log(`噪声清单 ${diffs.length} 项 → ${saveNoise}`);
}
console.log(`画面状态 ${keys.size} 个；不一样的元素 ${diffs.length} 个；落在噪声清单、不算的 ${noiseHit.length} 个`);
for (const d of diffs.slice(0, 60)) console.log(`  ✗ ${d}`);
if (diffs.length > 60) console.log(`  …还有 ${diffs.length - 60} 个`);
process.exit(saveNoise || diffs.length === 0 ? 0 : 1);
