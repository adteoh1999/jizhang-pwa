// 改版 C Task 20-3 ⑬：两钮对话框的标签一行放不下就上下叠（用户 2026-12-04 维持原排程，HANDOFF ⑬；主控裁定 task-20-rulings.md R3-3；
// 账本 :513–:521：「仍要解除连接」19px 左右离焦点框 0.5、23px 折成「仍要解除连／接」）。
// 「放不下」的定义：钮里的焦点框内缩 10（.alert-button:focus-visible outline-offset −10px、框宽 2，框内缘离钮边 10），
// 字要离框内缘至少 2px → 标签排成一行的宽（不含左右内距）要 ≤ 钮宽 − 2 ×（10＋2）。只看「会不会折行」不够：19px 一行放得下但贴着框。
// 量法只用 clientWidth（.alert 显示前有 transform: scale(1.12)，getBoundingClientRect 会多 12%）：
//   钮宽＝并排时的 clientWidth；标签一行宽＝暂时改成「照内容宽、不折行、左右内距 0」时的 clientWidth，量完还原行内样式。
// 放不下 → 加现有的 is-stacked（直排规则现成）、DOM 顺序换成［确认, 取消］（Apple 直排：取消在最下）；起始焦点照旧（破坏性时在取消）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as dialogs from '../js/ui/dialogs.js';

const fn = (name) => {
  assert.equal(typeof dialogs[name], 'function', `js/ui/dialogs.js 要汇出 ${name}`);
  return dialogs[name];
};
const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const src = readFileSync(new URL('../js/ui/dialogs.js', import.meta.url), 'utf8');
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');   // 去掉注释（/* */ 与行尾 //）再比
const body = (start) => {
  const i = code.indexOf(start);
  assert.ok(i >= 0, `找不到 ${start}`);
  const j = code.indexOf('\n}\n', i);
  assert.ok(j > i, `${start} 找不到结尾`);
  return code.slice(i, j);
};

// ---------- 判断式（纯函数） ----------
test('STACK_INSET＝焦点框内缩（CSS .alert-button:focus-visible 的 outline-offset）＋字离框 2', () => {
  const m = css.match(/\n\.alert-button:focus-visible \{ outline-offset: -(\d+)px; \}/);
  assert.ok(m, '.alert-button:focus-visible 单行写法');
  assert.equal(dialogs.STACK_INSET, Number(m[1]) + 2);
});

test('labelsCramped：任一颗「一行宽 > 钮宽 − 2×12」就是放不下；刚好等于放得下', () => {
  const cramped = fn('labelsCramped');
  // 并排钮宽 135（对话框 270 两等分）：一行宽要 ≤ 111
  assert.equal(cramped([{ text: 102, box: 135 }, { text: 34, box: 135 }]), false, '17px「仍要解除连接」102 放得下');
  assert.equal(cramped([{ text: 114, box: 135 }, { text: 38, box: 135 }]), true, '19px「仍要解除连接」114：一行放得下但贴着焦点框 → 放不下');
  assert.equal(cramped([{ text: 38, box: 135 }, { text: 138, box: 135 }]), true, '23px：右边那颗放不下也算');
  assert.equal(cramped([{ text: 111, box: 135 }, { text: 111, box: 135 }]), false, '刚好 111 放得下');
  assert.equal(cramped([{ text: 112, box: 135 }, { text: 20, box: 135 }]), true, '112 放不下');
  // 直排后钮宽 270：33px「仍要解除连接」198 ≤ 246 放得下（直排不会再「放不下」到要别的处理）
  assert.equal(cramped([{ text: 198, box: 270 }]), false);
});

test('stackedOrder（choiceDialog 两颗）：取消类（不粗体、不红字）放下面；其余照 confirmDialog 把右边那颗放上面', () => {
  const order = fn('stackedOrder');
  const plain = (label) => ({ label });
  assert.deepEqual(order([plain('稍后'), { label: '再试一次', bold: true }]), [1, 0], '解除连接没登出其他设备：再试一次在上');
  assert.deepEqual(order([plain('取消'), { label: '继续', destructive: true }]), [1, 0], '移除用户：红字在上、取消在下');
  assert.deepEqual(order([plain('先关闭'), { label: '清除', destructive: true }]), [1, 0], 'Telegram 已解除／别人的账本：清除在上');
  assert.deepEqual(order([{ label: '仍要解除连接', destructive: true }, plain('取消')]), [0, 1], '登出（没有导出、不能先同步）：本来就是直排顺序，取消已在下');
  assert.deepEqual(order([{ label: '清除并登录', destructive: true }, plain('取消')]), [0, 1], '换账号（不能导出）：取消已在下');
  assert.deepEqual(order([plain('甲'), plain('乙')]), [1, 0], '两颗都是一般钮：照 confirmDialog，右边那颗放上面');
});

// ---------- 量测步骤（node 里用假元素） ----------
// 假钮：并排时 clientWidth＝box；行内样式改成「照内容宽、不折行、左右内距 0」时 clientWidth＝text（标签一行宽）
function fakeButton(label, { box, text, style = {} } = {}) {
  const s = { flex: '', width: '', whiteSpace: '', paddingLeft: '', paddingRight: '', ...style };
  const reads = [];
  return {
    label, style: s, reads,
    get clientWidth() {
      const one = s.width === 'max-content' && s.whiteSpace === 'nowrap' && s.flex === 'none' && s.paddingLeft === '0px' && s.paddingRight === '0px';
      reads.push(one ? 'text' : 'box');
      return one ? text : box;
    },
    getBoundingClientRect() { throw new Error('不能用 getBoundingClientRect（.alert 显示前 scale 1.12）'); },
  };
}
function fakeRow(children, { connected = true } = {}) {
  const cls = new Set(['alert-buttons']);
  return {
    isConnected: connected, children: [...children],
    classList: { add: (c) => cls.add(c), contains: (c) => cls.has(c) },
    replaceChildren(...k) { this.children = k; },
  };
}

test('measureLabel：先量并排钮宽、再量一行宽，都只用 clientWidth；量完行内样式还原（原本有的值也还原）', () => {
  const measure = fn('measureLabel');
  const b = fakeButton('仍要解除连接', { box: 135, text: 138, style: { flex: '1 1 auto', paddingLeft: '3px' } });
  assert.deepEqual(measure(b), { text: 138, box: 135 });
  assert.deepEqual(b.reads, ['box', 'text']);
  assert.deepEqual(b.style, { flex: '1 1 auto', width: '', whiteSpace: '', paddingLeft: '3px', paddingRight: '' });
});

test('stackIfCramped：放不下 → 加 is-stacked、子元素换成［确认, 取消］，回 true', () => {
  const stack = fn('stackIfCramped');
  const cancel = fakeButton('取消', { box: 135, text: 46 });
  const confirm = fakeButton('仍要解除连接', { box: 135, text: 138 });
  const row = fakeRow([cancel, confirm]);
  assert.equal(stack(row, [confirm, cancel]), true);
  assert.ok(row.classList.contains('is-stacked'));
  assert.deepEqual(row.children.map((c) => c.label), ['仍要解除连接', '取消']);
  for (const b of [cancel, confirm]) assert.deepEqual(b.style, { flex: '', width: '', whiteSpace: '', paddingLeft: '', paddingRight: '' }, `${b.label} 行内样式要还原`);
});

test('stackIfCramped：放得下 → 不动（还是并排、顺序照旧），回 false', () => {
  const stack = fn('stackIfCramped');
  const cancel = fakeButton('取消', { box: 135, text: 34 });
  const confirm = fakeButton('登出', { box: 135, text: 34 });
  const row = fakeRow([cancel, confirm]);
  assert.equal(stack(row, [confirm, cancel]), false);
  assert.ok(!row.classList.contains('is-stacked'));
  assert.deepEqual(row.children.map((c) => c.label), ['取消', '登出']);
});

test('stackIfCramped：对话框没挂上（有阻挡画面时 present 不放进画面）→ 不量、不动', () => {
  const stack = fn('stackIfCramped');
  const a = fakeButton('取消', { box: 0, text: 0 });
  const b = fakeButton('仍要解除连接', { box: 0, text: 0 });
  const row = fakeRow([a, b], { connected: false });
  assert.equal(stack(row, [b, a]), false);
  assert.deepEqual([a.reads, b.reads], [[], []], '没挂上不量');
  assert.ok(!row.classList.contains('is-stacked'));
});

// ---------- 接上两种两钮对话框（挂上之后、放焦点之前量一次） ----------
test('confirmDialog：present 之后、放焦点之前叫 stackIfCramped(按钮列, [confirmBtn, cancelBtn])；起始焦点照旧', () => {
  const b = body('export function confirmDialog(');
  const p = b.indexOf("present({ kind: 'alert', panel");
  const s = b.indexOf("stackIfCramped(panel.querySelector('.alert-buttons'), [confirmBtn, cancelBtn]);");
  const f = b.indexOf('(input || (destructive ? cancelBtn : confirmBtn)).focus({ preventScroll: true });');
  assert.ok(p > 0, '找不到 present');
  assert.ok(s > p, '要在 present 之后叫 stackIfCramped(按钮列, [confirmBtn, cancelBtn])');
  assert.ok(f > s, '起始焦点照旧（破坏性在取消），而且在换顺序之后才放（移动聚焦中的钮会掉焦点）');
  assert.ok(b.includes('buttons: [cancelBtn, confirmBtn]'), '并排时照旧取消在前（HIG：取消在 leading）');
});

test('choiceDialog：只有两颗时，present 之后、放焦点之前照 stackedOrder 叫 stackIfCramped；三颗以上照旧直排', () => {
  const b = body('export function choiceDialog(');
  const p = b.indexOf("present({ kind: 'alert', panel");
  const s = b.indexOf("if (els.length === 2) stackIfCramped(panel.querySelector('.alert-buttons'), stackedOrder(buttons).map((i) => els[i]));");
  const f = b.indexOf('.focus({ preventScroll: true });');
  assert.ok(p > 0, '找不到 present');
  assert.ok(s > p, '两颗时要在 present 之后照 stackedOrder 叫 stackIfCramped');
  assert.ok(f > s, '放焦点要在换顺序之后');
  const ap = body('function alertPanel(');
  assert.ok(ap.includes("h('div', { class: `alert-buttons${buttons.length > 2 ? ' is-stacked' : ''}` }, buttons)"), '三颗以上照旧一开始就直排');
});

test('dialogs.js 量宽度不用 getBoundingClientRect（.alert 显示前 scale 1.12）', () => {
  assert.ok(!code.includes('getBoundingClientRect'), 'dialogs.js 不能用 getBoundingClientRect');
});
