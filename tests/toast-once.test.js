// 提示条的动作按钮只算一次（第 4 件 A1 Task 16 修正轮 1，审核 Important 1；主控裁定修在共用的 toast.js）：
// 按下去提示条就收起（dismiss），但收起动画期间按钮还点得到——第二下不能再呼叫 onAction
// （卡包「撤销」的凭证只能用一次，第二次会跳假的「撤销失败」；首页删除的「撤销」也一样）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---------- 假 DOM（只做 dom.js 的 h() 与 toast.js、nav.js 用到的部分；事件会真的呼叫监听） ----------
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
const { showToast } = await import('../js/ui/toast.js');

const lastToast = () => document.body.children.filter((c) => c instanceof FakeEl && c.classList.contains('toast')).pop();
const button = (toastEl) => toastEl.children.find((c) => c instanceof FakeEl && c.tag === 'button');

test('toast.js：同一个提示条的按钮连按两下（第二下在收起动画期间）→ onAction 只呼叫 1 次', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let n = 0;
    showToast('Maybank 这期还了 ✓', { actionLabel: '撤销', onAction: () => { n += 1; }, duration: Infinity });
    const el = lastToast();
    const btn = button(el);
    assert.ok(btn, '前提：有按钮');
    click(btn);
    assert.equal(n, 1, '第一下照常呼叫');
    assert.equal(el.parent, document.body, '前提：第二下时提示条还在画面上（收起动画还没跑完）');
    click(btn);
    assert.equal(n, 1, '第二下不再呼叫 onAction');
    t.mock.timers.tick(400); // 收起的后备计时器跑完
    assert.equal(el.parent, null);
  } finally {
    t.mock.timers.reset();
  }
});
