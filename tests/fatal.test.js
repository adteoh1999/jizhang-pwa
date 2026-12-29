// 全屏阻挡画面（js/ui/fatal.js）：跑在只够 h() 和 renderFatal 用的假 DOM 上
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

class FakeNode {}
function fakeDocument() {
  const mk = (tag) => {
    const el = new FakeNode();
    Object.assign(el, {
      tagName: tag.toUpperCase(), className: '', attrs: {}, children: [], listeners: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      focus() { this.focused = true; },
      addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
      append(...cs) { for (const c of cs) this.children.push(typeof c === 'string' ? { text: c } : c); },
      replaceChildren(...cs) { this.children = []; this.append(...cs); },
    });
    Object.defineProperty(el, 'textContent', { get() { return this.children.map((c) => (c.text !== undefined ? c.text : c.textContent)).join(''); } });
    return el;
  };
  return { createElement: mk };
}

test('renderFatal：标题、内文、按钮（点了叫 onClick）；renderDbError 文字不变', async () => {
  const prevDoc = globalThis.document;
  const prevNode = globalThis.Node;
  globalThis.document = fakeDocument();
  globalThis.Node = FakeNode;
  try {
    const { renderFatal, renderDbError } = await import('../js/ui/fatal.js');
    const root = globalThis.document.createElement('div');
    let clicked = 0;
    renderFatal(root, { title: '需要网络', message: '连上网络后再试。', buttonLabel: '再试一次', onClick: () => { clicked += 1; } });
    const box = root.children[0];
    assert.equal(box.className, 'fatal');
    assert.equal(box.attrs.role, 'alert');
    const [h1, p, btn] = box.children;
    assert.equal(h1.textContent, '需要网络');
    assert.equal(p.textContent, '连上网络后再试。');
    assert.equal(btn.textContent, '再试一次');
    btn.listeners.click[0]();
    assert.equal(clicked, 1);
    assert.equal(h1.attrs.tabindex, '-1');
    assert.equal(h1.focused, true, '换成挡画面后焦点移到标题（读屏）');

    renderDbError(root, new Error('IndexedDB 已停用'));
    const [t2, m2, b2] = root.children[0].children;
    assert.equal(t2.textContent, '无法开启资料库');
    assert.equal(m2.textContent, 'IndexedDB 已停用');
    assert.equal(b2.textContent, '重新整理');
  } finally {
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
  }
});

test('fatal.js：「正在读取…」用 announce 念（role=status 跟内容一起插入时 VoiceOver 常不念）', () => {
  const src = readFileSync(new URL('../js/ui/fatal.js', import.meta.url), 'utf8');
  assert.match(src, /announce\(text\)/);
});

test('renderFatal：没给 buttonLabel → 不放按钮', async () => {
  const prevDoc = globalThis.document;
  const prevNode = globalThis.Node;
  globalThis.document = fakeDocument();
  globalThis.Node = FakeNode;
  try {
    const { renderFatal } = await import('../js/ui/fatal.js');
    const root = globalThis.document.createElement('div');
    renderFatal(root, { title: 'T', message: 'M' });
    const box = root.children[0];
    assert.equal(box.children.length, 2);
    assert.deepEqual(box.children.map((c) => c.tagName), ['H1', 'P']);
  } finally {
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
  }
});
