// 「选银行」面板与小牌子（js/ui/bank-pick.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeDom, fire, FakeNode } from './helpers/fake-dom.js';
import { bankLogo, openBankPicker } from '../js/ui/bank-pick.js';
import { BANKS, bankOf } from '../js/banks.js';
import { depth, popLayer } from '../js/ui/nav.js';
import { said } from './helpers/pocket-ui.js';

const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const OWN = '没有我的银行，自己写';

async function withPicker(t, kind, fn) {
  const keys = ['document', 'Node', 'window', 'requestAnimationFrame'];
  const keep = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  const dom = fakeDom();
  Object.assign(globalThis, { document: dom.doc, Node: FakeNode, window: { innerHeight: 844 }, requestAnimationFrame: () => 0 });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const opener = dom.mk('button');
    dom.doc.body.append(opener);
    opener.focus();
    const got = [];
    const at = () => [depth(), dom.doc.activeElement === opener];
    openBankPicker({ kind, onPick: (name) => got.push(['pick', name, ...at()]), onOwn: (text) => got.push(['own', text, ...at()]) });
    const panel = dom.doc.querySelector('.modal-sheet');
    const input = panel.querySelector('input');
    const click = (el) => { assert.ok(dom.reachable(el)); fire(el, 'click'); };
    await fn({
      dom, panel, input, got, click, opener,
      groups: () => panel.querySelectorAll('.bank-title').filter(dom.visible).map((h) => [h.textContent,
        panel.querySelectorAll('.bank-grid').find((g) => g.getAttribute('aria-labelledby') === h.id).querySelectorAll('.bank-cell').filter(dom.visible).map((c) => c.textContent)]),
      cell: (name) => panel.querySelectorAll('.bank-cell').find((c) => c.querySelector('.bank-cell-name').textContent === name),
      own: () => panel.querySelector('.bank-own'),
      type: (q) => { input.value = q; fire(input, 'input'); },
    });
  } finally {
    for (let i = 0; i < 5 && depth() > 0; i += 1) popLayer();
    t.mock.timers.tick(5000);
    t.mock.timers.reset();
    for (const k of keys) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}

test('小牌子：48 方格，先铺底色、再画形状、最后写缩写（位置、字大照设计），读屏不念', () => {
  const keep = globalThis.document;
  globalThis.document = fakeDom().doc;
  try {
    for (const b of BANKS) {
      const svg = bankLogo(b);
      assert.deepEqual([svg.getAttribute('class'), svg.getAttribute('viewBox'), svg.getAttribute('aria-hidden')], ['bank-logo', '0 0 48 48', 'true']);
      const [bg, shape, text] = svg.children;
      assert.equal(svg.children.length, 3);
      assert.deepEqual([bg.getAttribute('d'), bg.getAttribute('fill')], ['M0 0h48v48H0z', b.bg]);
      assert.deepEqual([shape.getAttribute('d'), shape.getAttribute('fill')], [b.path, b.shape]);
      assert.deepEqual(['x', 'y', 'font-size', 'fill'].map((k) => text.getAttribute(k)), ['6.5', '41', String(b.fontSize), b.text]);
      assert.equal(text.textContent, b.code);
    }
  } finally { if (keep === undefined) delete globalThis.document; else globalThis.document = keep; }
});

test('打开：标题「选银行」、左边「取消」、没有右边的钮；搜寻框的字；不弹键盘', async (t) => {
  await withPicker(t, 'credit', ({ dom, panel, input, opener }) => {
    assert.equal(panel.querySelector('.modal-sheet-title').textContent, '选银行');
    assert.deepEqual(panel.querySelectorAll('.modal-sheet-action').map((b) => b.textContent), ['取消']);
    assert.ok(panel.classList.contains('is-bank'));
    assert.deepEqual([input.getAttribute('placeholder'), input.getAttribute('aria-label'), input.getAttribute('maxlength')], ['找银行，中文也可以', '找银行', '30']);
    assert.deepEqual([input.getAttribute('autocorrect'), input.getAttribute('autocapitalize'), input.getAttribute('spellcheck')], ['off', 'off', 'false'], '缩写不能被自动改字');
    assert.notEqual(dom.doc.activeElement, input);
    assert.equal(dom.doc.activeElement, opener);
  });
});

test('两组：先列有这种卡的，再列「其他银行」；加起来 45 家；每一格是小牌子＋名称', async (t) => {
  for (const [kind, title] of [['credit', '有 Credit 卡的'], ['debit', '有 Debit 卡的']]) {
    await withPicker(t, kind, ({ groups, cell, own }) => {
      assert.deepEqual(groups().map(([h, list]) => [h, list.map((s) => s)]), [
        [title, BANKS.filter((b) => b[kind]).map((b) => b.code + b.name)],
        ['其他银行', BANKS.filter((b) => !b[kind]).map((b) => b.code + b.name)],
      ]);
      const maybank = cell('Maybank');
      assert.deepEqual([maybank.tagName, maybank.getAttribute('type')], ['BUTTON', 'button']);
      assert.equal(maybank.querySelector('svg').getAttribute('aria-hidden'), 'true');
      assert.equal(own().textContent, OWN);
    });
  }
});

test('打字就筛；没有的那组连标题都不显示；清空又全部回来', async (t) => {
  await withPicker(t, 'credit', ({ groups, type, own, panel }) => {
    panel.querySelector('.bank-scroll').scrollTop = 300;
    type('大众');
    assert.equal(panel.querySelector('.bank-scroll').scrollTop, 0, '找到的在最上面，要捲回去才看得到');
    assert.deepEqual(groups(), [['有 Credit 卡的', ['PBBPublic Bank']]]);
    assert.equal(own().textContent, OWN);
    type('gxbank');
    assert.deepEqual(groups(), [['其他银行', ['GXGXBank']]]);
    type('');
    assert.equal(groups().flatMap(([, l]) => l).length, 45);
  });
});

test('选一家：先关掉这层、焦点回去了，才把银行全名交出去', async (t) => {
  await withPicker(t, 'credit', ({ cell, click, got }) => {
    click(cell('Hong Leong Bank'));
    assert.deepEqual(got, [['pick', 'Hong Leong Bank', 0, true]]);
    assert.equal(bankOf(got[0][1]).code, 'HLB');
  });
});

test('找不到：钮变成「没有「xxx」，就用这个名字」，按了把打的字（去前后空白）交出去；找得到的时候按＝空的', async (t) => {
  await withPicker(t, 'debit', ({ type, own, click, got, groups }) => {
    type('  Bank XYZ ');
    assert.deepEqual(groups(), []);
    assert.equal(own().textContent, '没有「Bank XYZ」，就用这个名字');
    click(own());
    assert.deepEqual(got, [['own', 'Bank XYZ', 0, true]]);
  });
  await withPicker(t, 'debit', ({ type, own, click, got }) => {
    type('may');
    assert.equal(own().textContent, OWN);
    click(own());
    assert.deepEqual(got, [['own', '', 0, true]]);
  });
});

test('筛完念给读屏听：找到几家、找不到；刚打开不念', async (t) => {
  await withPicker(t, 'credit', ({ type }) => {
    said();
    type('大众');
    assert.equal(said(), '找到 1 家');
    type('xyz');
    assert.equal(said(), '没有找到，可以就用这个名字');
    type('');
    assert.equal(said(), '找到 45 家');
  });
  await withPicker(t, 'credit', () => assert.equal(said(), ''));
});

test('取消、Esc：关掉就好，什么都不交', async (t) => {
  await withPicker(t, 'credit', ({ panel, click, got }) => {
    click(panel.querySelector('.modal-sheet-left'));
    assert.equal(depth(), 0);
    assert.deepEqual(got, []);
  });
  await withPicker(t, 'credit', ({ got }) => {
    popLayer();
    assert.equal(depth(), 0);
    assert.deepEqual(got, []);
  });
});

test('CSS：搜寻框固定、只有格子会捲；字至少 16px（iOS 聚焦不放大）；每格、最下面的钮都够大；增加对比度有线', () => {
  const rule = (sel) => {
    const m = css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.[\]()*+?^$|\\]/g, '\\$&')} \\{([^}]*)\\}`));
    assert.ok(m, sel);
    return m[1];
  };
  assert.match(rule('.modal-sheet.is-bank .modal-sheet-body'), /overflow: hidden/);
  assert.match(rule('.bank-scroll'), /overflow-y: auto/);
  assert.match(rule('.bank-scroll'), /var\(--keyboard, 0px\)/, '键盘弹出来时最下面的钮捲得到');
  assert.match(rule('.bank-cell .bank-logo'), /height: 58px/, '一格至少有牌子 58 高，够按（不再固定 112，一排跟一排才是 16）');
  assert.match(rule('.bank-own'), /min-height: 54px/);
  assert.match(rule('.bank-logo'), /border-radius: 30%;\s*overflow: hidden/, '小牌子的圆角（照设计 30%）');
  const hc = css.slice(css.indexOf('@media (prefers-contrast: more)'));
  for (const s of ['.bank-logo', '.bank-search', '.bank-own', '.card-bank']) assert.match(hc, new RegExp(`\\n  [^\\n{]*\\${s}\\b[^\\n{]*\\{[^}]*0 0 0 1px`), s);
});

// 名单里最长的一个字是 Pembangunan：真浏览器量过，12.5px 时约 6.8em 宽（小字的字距较开）；格子比它窄就会拆成「Pembanguna／n」
test('最长的字不拆开：格子最小 6.9em、左右不留空；选好那行的名称至少 6.8em 才跟「换一家」同一行；灰字放不下用 … 收尾', async () => {
  const { css, blockAfter } = await import('./helpers/css-tokens.js');
  assert.equal(Math.max(...BANKS.flatMap((b) => b.name.split(/[ -]/)).map((w) => w.length)), 'Pembangunan'.length, '名单多了更长的字 → 重量');
  assert.match(blockAfter(css, '\n.bank-grid {'), /minmax\(max\(calc\(\(100% - 1px\) \/ 4\), 6\.9em\), 1fr\)/);
  assert.match(blockAfter(css, '\n.bank-cell {'), /padding: 5.5px 0 3.5px;/);
  assert.match(blockAfter(css, '\n.bank-grid {'), /font-size: max\(11px, min\(calc\(12\.5rem \/ 17\), 21px\)\);/, '字调到最小（14px）时也不小过 11');
  assert.match(blockAfter(css, '\n.card-bank-name {'), /flex: 1 1 6\.8em;/);
  assert.match(blockAfter(css, '\n.bank-search .entry-input {'), /text-overflow: ellipsis;/);
});
