// 改版 C Task 20-4 ⑫：没有按钮的提示条，右边留得跟左边一样（用户 2026-12-05「要，右边留得跟左边一样。」）。
// .toast 基础 padding: 6px 6px 6px 16px（右 6 是留给「撤销」等按钮的；settings-look.test.js 锁着，不动）。
// 没有按钮时 js/ui/toast.js 给提示条加状态 class is-text-only（不用 :has()），CSS 另写一条只改 padding-right＝左内距 16px。
import test from 'node:test';
import assert from 'node:assert/strict';
import { css, blockAfter } from './helpers/css-tokens.js';

// ---------- 假 DOM（只做 dom.js 的 h() 与 toast.js 用到的部分） ----------
class FakeNode {}
class FakeEl extends FakeNode {
  constructor(tag) {
    super();
    this.tag = tag; this.attrs = {}; this.children = []; this.className = ''; this.inert = false;
    const self = this;
    const names = () => self.className.split(/\s+/).filter(Boolean);
    this.classList = {
      add(...c) { self.className = [...new Set([...names(), ...c])].join(' '); },
      remove(...c) { self.className = names().filter((x) => !c.includes(x)).join(' '); },
      contains(c) { return names().includes(c); },
    };
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {}
  append(...c) { this.children.push(...c); }
  remove() {}
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (tag) => new FakeEl(tag), body: new FakeEl('body'), addEventListener() {} };   // nav.js 载入时挂 keydown
globalThis.requestAnimationFrame = () => 0;
const { showToast } = await import('../js/ui/toast.js');

const last = () => document.body.children[document.body.children.length - 1];
const hasButton = (el) => el.children.some((c) => c instanceof FakeEl && c.tag === 'button');

test('toast.js：没有按钮的提示条加 is-text-only；有「撤销」等按钮的不加', () => {
  showToast('已用 Telegram 小明 登录', { duration: Infinity });
  const plain = last();
  assert.equal(hasButton(plain), false);
  assert.ok(plain.classList.contains('toast'), plain.className);
  assert.ok(plain.classList.contains('is-text-only'), `没有按钮要有 is-text-only：${plain.className}`);

  showToast('删掉了 午餐 RM 18.50', { actionLabel: '撤销', onAction() {}, duration: Infinity });
  const withAction = last();
  assert.notEqual(withAction, plain);
  assert.equal(hasButton(withAction), true);
  assert.ok(withAction.classList.contains('toast'), withAction.className);
  assert.ok(!withAction.classList.contains('is-text-only'), `有按钮不加 is-text-only：${withAction.className}`);
});

// 最外层规则（不含 @media 里的）：{ sel, body }
const topRules = () => {
  const out = [];
  let depth = 0; let start = 0;
  for (let k = 0; k < css.length; k++) {
    if (css[k] === '{') { if (depth === 0) out.push({ sel: css.slice(start, k).trim(), from: k + 1 }); depth++; }
    else if (css[k] === '}') { depth--; if (depth === 0) { out[out.length - 1].body = css.slice(out[out.length - 1].from, k); start = k + 1; } }
  }
  return out;
};

test('CSS：.toast.is-text-only 只改 padding-right，值＝.toast 的左内距（16px）', () => {
  const base = blockAfter(css, '\n.toast {').match(/(?:^|;)\s*padding:\s*([^;]+);/);
  assert.ok(base, '.toast 要有 padding');
  const [top, right, bottom, left] = base[1].trim().split(/\s+/);
  assert.deepEqual([top, right, bottom, left], ['6px', '6px', '6px', '16px'], '.toast 基础内距照旧');
  const rules = topRules().filter((r) => r.sel === '.toast.is-text-only');
  assert.equal(rules.length, 1, `.toast.is-text-only 最外层刚好一条（现在 ${rules.length} 条）`);
  const decls = rules[0].body.split(';').map((d) => d.trim()).filter(Boolean);
  assert.deepEqual(decls, [`padding-right: ${left}`]);
});

test('CSS：is-text-only 只出现在那一条规则（@media 里不另外写）；提示条不靠 :has() 判断有没有按钮', () => {
  const n = (css.match(/\.is-text-only\b/g) || []).length;
  assert.equal(n, 1, `.is-text-only 只该出现一次（现在 ${n} 次）`);
  assert.doesNotMatch(css, /\.toast[^{]*:has\(/);
});
