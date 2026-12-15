// 第二批 Task 14 修正 1（主控裁定 I-1、I-2）：toast.js 的 showToastLater——「晚到的结果」共用出口（关页后才做完的提示）：
// ① 等浮层都关（nav.js whenIdle）② 再等现在没有提示条（whenToastIdle：不取代别人的「撤销」提示条，同 app.js「有新版本」）
// ③ 轮到时再看一次：又有浮层（或退场还没播完）就从 ① 重新排。多句依序出（前一句收起才出下一句），不会同步互盖。
// skipIf()：轮到要出的那一刻才问，回 true 就丢掉（提醒页：重开过的页不说旧的成功）。
// 假 DOM 照 tests/toast-once.test.js（只做 dom.js 的 h() 与 toast.js、nav.js 用到的部分）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

class FakeNode {}
class FakeEl extends FakeNode {
  constructor(tag) {
    super();
    this.tag = tag; this.attrs = {}; this.children = []; this.listeners = []; this.inert = false; this.parent = null;
    let cls = [];
    Object.defineProperty(this, 'className', { get: () => cls.join(' '), set: (v) => { cls = String(v).split(/\s+/).filter(Boolean); } });
    this.classList = {
      add: (...c) => { for (const n of c) if (!cls.includes(n)) cls.push(n); },
      remove: (...c) => { cls = cls.filter((x) => !c.includes(x)); },
      contains: (c) => cls.includes(c),
    };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(type, fn) { this.listeners.push({ type, fn }); }
  append(...c) { for (const x of c) { if (x instanceof FakeEl) x.parent = this; this.children.push(x); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; }
}
const click = (el) => { for (const l of [...el.listeners]) if (l.type === 'click') l.fn({ type: 'click', target: el }); };
globalThis.Node = FakeNode;
globalThis.document = { createElement: (tag) => new FakeEl(tag), body: new FakeEl('body'), addEventListener() {} }; // nav.js 载入时挂 keydown
globalThis.requestAnimationFrame = () => 0;
const mod = await import('../js/ui/toast.js');
const { showToast } = mod;
const { pushLayer, depth } = await import('../js/ui/nav.js');

const later = (...a) => {
  assert.equal(typeof mod.showToastLater, 'function', 'js/ui/toast.js 要汇出 showToastLater(message, opts)');
  return mod.showToastLater(...a);
};
// 现在显示中的提示条：body 有 has-toast 时是最后加进去的那个（收起中、还在退场的不算）
const current = () => (document.body.classList.contains('has-toast')
  ? document.body.children.filter((c) => c instanceof FakeEl && c.classList.contains('toast')).pop() : null);
const currentText = () => { const el = current(); return el ? el.children[0].children.join('') : null; };
const actionOf = (el) => el.children.find((c) => c instanceof FakeEl && c.tag === 'button');
const flush = () => new Promise((r) => setImmediate(r)); // toast.js 用 queueMicrotask 放行排队的
const UNDO = '删掉了 午餐 RM 18.50';
const layer = () => {
  const el = new FakeEl('div');
  document.body.append(el);
  const l = pushLayer({ element: el });
  return () => { l.close(); el.remove(); };
};

// 每条跑完：拨很久把提示条都收掉、关掉浮层（toast.js、nav.js 的排队是模组单例，不能留给下一条）
async function run(t, fn) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const closers = [];
  try {
    assert.equal(depth(), 0, '前提：没有浮层');
    assert.equal(current(), null, '前提：没有提示条');
    await fn({ open: () => { const c = layer(); closers.push(c); return c; } });
  } finally {
    for (const c of closers.reverse()) c();
    for (let i = 0; i < 10; i += 1) { t.mock.timers.tick(60_000); await flush(); }
    t.mock.timers.reset();
  }
}

test('showToastLater：没有浮层、没有提示条 → 马上出（同步），opts 照传给 showToast（duration）；出来时不是 inert', async (t) => {
  await run(t, async () => {
    later('结果甲', { duration: 8000 });
    assert.equal(currentText(), '结果甲');
    assert.equal(current().inert, false);
    t.mock.timers.tick(7999);
    assert.equal(currentText(), '结果甲', '照传 duration：7999 毫秒还在');
    t.mock.timers.tick(1);
    assert.equal(currentText(), null, '8 秒收起');
  });
});

test('showToastLater：有一条带「撤销」的提示条 → 不取代它（撤销还在、按得到）；它收起后才出；两句依序出（前一句收起才出下一句）', async (t) => {
  await run(t, async () => {
    let undone = 0;
    showToast(UNDO, { actionLabel: '撤销', onAction: () => { undone += 1; } }); // 同 home.js／entry-sheet.js：预设 4 秒
    later('结果甲');
    later('结果乙', { duration: 8000 });
    await flush();
    assert.equal(currentText(), UNDO, '撤销那条没被换掉');
    assert.equal(current().inert, false);
    t.mock.timers.tick(3999);
    await flush();
    assert.equal(currentText(), UNDO, '3999 毫秒还是撤销那条');
    t.mock.timers.tick(1);
    await flush();
    assert.equal(currentText(), '结果甲', '撤销那条收起才出第一句');
    t.mock.timers.tick(3999);
    await flush();
    assert.equal(currentText(), '结果甲', '第二句不会盖掉第一句');
    t.mock.timers.tick(1);
    await flush();
    assert.equal(currentText(), '结果乙', '第一句收起才出第二句');
    assert.equal(undone, 0, '没按撤销');
  });
  await run(t, async () => {
    let undone = 0;
    showToast(UNDO, { actionLabel: '撤销', onAction: () => { undone += 1; } });
    later('结果甲');
    await flush();
    click(actionOf(current()));
    assert.equal(undone, 1, '撤销按得到');
    await flush();
    assert.equal(currentText(), '结果甲', '按了撤销（收起）之后才出');
  });
});

test('showToastLater：有浮层 → 等浮层关了才出；排队中轮到时（撤销那条收起那刻）又开了浮层 → 不出，从头排，浮层关了才出', async (t) => {
  await run(t, async ({ open }) => {
    const close = open();
    later('结果甲');
    await flush();
    assert.equal(current(), null, '有浮层：先不出');
    close();
    assert.equal(currentText(), '结果甲', '浮层关了才出');
    assert.equal(current().inert, false);
  });
  await run(t, async ({ open }) => {
    showToast(UNDO, { actionLabel: '撤销', onAction() {} });
    later('结果乙');
    const close = open(); // 撤销那条还在时又开了浮层
    t.mock.timers.tick(4000); // 撤销那条到期收起 → 轮到结果乙，但有浮层
    await flush();
    assert.equal(depth(), 1);
    assert.equal(current(), null, '轮到时有浮层：不出');
    close();
    assert.equal(currentText(), '结果乙', '浮层关了才出');
    assert.equal(current().inert, false);
  });
});

test('showToastLater：skipIf 轮到要出那一刻才问——回 true 就丢掉、下一句照出；回 false 照出（排队时还是 false、轮到时才变 true 的也丢）', async (t) => {
  await run(t, async () => {
    showToast(UNDO, { actionLabel: '撤销', onAction() {} });
    let stale = false;
    let asked = 0;
    later('旧的成功', { skipIf: () => { asked += 1; return stale; } });
    later('照出的那句', { skipIf: () => false });
    await flush();
    assert.equal(asked, 0, '排队时不问');
    stale = true;
    t.mock.timers.tick(4000);
    await flush();
    assert.equal(asked, 1, '轮到时问一次');
    assert.equal(currentText(), '照出的那句', '旧的成功丢掉，下一句照出');
  });
});
