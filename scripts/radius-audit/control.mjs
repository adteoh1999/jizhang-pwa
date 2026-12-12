// 对照组（Step 4）：量 control.html，每个子元件的结论要等于 data-expect 写的。回传 { ok, lines }。
import { measureState } from './core.mjs';

export async function runControl(ctx, url) {
  const { b } = ctx;
  await b.viewport(390, 844);
  await b.media({ dark: false });
  await b.goto(url, 600);
  await b.send('DOM.getDocument', { depth: 0 });
  const base = await measureState(ctx, { state: 'base' });
  const focus = await measureState(ctx, { state: 'focus', focus: true });
  const lines = []; let ok = true; let checked = 0;
  const check = (rows, attr, label) => {
    const want = new Map();
    for (const r of rows) {
      const spec = r.expect && r.expect[attr];
      if (!spec) continue;
      if (attr === 'data-expect-before' && r.pseudo !== 'before') continue;
      if (attr === 'data-expect' && r.pseudo) continue;
      for (const part of spec.split(',')) { const [k, st] = part.split(':'); if (k === r.corner) want.set(`${r.child}|${r.parent}|${k}|${JSON.stringify(r.prect)}`, { r, st }); }
    }
    for (const { r, st } of want.values()) {
      checked++;
      const good = r.status === st;
      if (!good) ok = false;
      const extra = [];
      const eb = r.expect[`${attr}-b`];
      if (eb !== undefined && attr !== 'data-expect-focus') { const g = r.B === Number(eb); if (!g) ok = false; extra.push(`B=${r.B}${g ? '' : `（应为 ${eb}）`} ${r.Bsrc}`); }
      const et = r.expect[`${attr}-target`];
      if (et !== undefined) { const g = Math.abs(r.target - Number(et)) < 1e-6; if (!g) ok = false; extra.push(`目标=${r.target}${g ? '' : `（应为 ${et}）`}`); }
      const er = r.expect[`${attr}-r`];
      if (er !== undefined) { const g = Math.abs(r.r - Number(er)) < 1e-6; if (!g) ok = false; extra.push(`r=${r.r}${g ? '' : `（应为 ${er}）`}`); }
      const es = r.expect[`${attr}-stroke`];
      if (es !== undefined) {
        const [kind, w] = es.split(' '); const s = r.stroke;
        const got = kind === 'border' ? Math.max(...Object.values(s.border)) : s.inset;
        const g = got === Number(w); if (!g) ok = false; extra.push(`描边 ${kind}=${got}${g ? '' : `（应为 ${w}）`}`);
      }
      lines.push(`${good ? '✓' : '✗'} ${label} ${r.child} ← ${r.parent} ${r.corner}：${r.status}${good ? '' : `（应为 ${st}）`} R=${r.R} d=${r.d ?? '-'} r=${r.r} ${extra.join(' ')}`);
    }
  };
  check(base.rows, 'data-expect', '一般');
  check(base.rows, 'data-expect-before', '伪元素');
  check(focus.rows, 'data-expect-focus', '焦点框');
  // 每个写了期待的元件都要量到（少量一个也算失败）
  const expectCount = await b.run(`(() => { let n = 0; for (const el of document.querySelectorAll('[data-expect],[data-expect-before],[data-expect-focus]')) { for (const a of ['data-expect', 'data-expect-before', 'data-expect-focus']) { const v = el.getAttribute(a); if (v) n += v.split(',').length; } } return n; })()`);
  if (checked !== expectCount) { ok = false; lines.push(`✗ 期待 ${expectCount} 个角，只量到 ${checked} 个`); }
  const errorsBefore = b.page.consoleErrors.length;
  if (errorsBefore) { ok = false; lines.push(`✗ console 错误：${b.page.consoleErrors.join(' / ')}`); }
  // 对外请求对照组：故意发两个对外请求（fetch、图片），两个都要被拦下、记下来
  const n0 = b.page.blocked.length;
  await b.run(`(async () => { try { await fetch('https://example.org/ra-control-fetch', { cache: 'no-store' }); } catch (e) {} const i = new Image(); i.src = 'https://example.com/ra-control.png'; await new Promise((r) => setTimeout(r, 800)); return 1; })()`);
  await b.sleep(300);
  const got = b.page.blocked.slice(n0);
  const netOk = got.some((x) => x.includes('example.org')) && got.some((x) => x.includes('example.com'));
  if (!netOk) ok = false;
  lines.push(`${netOk ? '✓' : '✗'} 对外请求对照：故意发 2 个，拦下 ${got.length} 个（${got.join('；')}）`);
  // 焦点框实际画法（裁定 16）：拍 k11（圆角 12＋外框 2＋间距 2）、k11b（直角）左上角，放大看
  if (ctx.shotDir) {
    for (const id of ['k11', 'k11b']) {
      const r = await b.run(`(() => { const e = document.querySelector('#${id} .c'); e.scrollIntoView({ block: 'center' }); const x = e.getBoundingClientRect(); return { x: x.left + scrollX, y: x.top + scrollY }; })()`);
      await b.sleep(150);
      await b.shot(`${ctx.shotDir}control-focus-${id}.png`, { x: r.x - 8, y: r.y - 8, width: 36, height: 36 });
    }
  }
  lines.push(`对照组：${checked}/${expectCount} 个角，${ok ? '全部照预期' : '有不符'}；console 错误 ${errorsBefore}`);
  return { ok, lines, base, focus };
}
