// 建一个 Pocket、用邀请码加入（第 4a 段）：两个面板。假 DOM＋真的 store＋假的 api。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPocketCreate, openPocketJoin } from '../js/ui/pocket-sheets.js';
import { popLayer, depth } from '../js/ui/nav.js';
import { MAX_MINOR } from '../js/money.js';
import { pocketShareText } from '../js/invite-format.js';
import { isLowerUuid } from '../js/timefmt.js';
import { TONES } from '../js/pocket.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { fire } from './helpers/fake-dom.js';
import { A, P1, P2, P3, member, pocket, flush, makeStore, said, withDom } from './helpers/pocket-ui.js';

/** acts、lists：依序的答案（函数就叫它）。lists 的一个＝阵列（拿到这份清单）或字串（失败的 reason）。 */
async function sheet(t, open, { acts = [], lists = [], at = '2026-12-22T09:00:00.000Z', ...seed }, fn) {
  const clock = { t: Date.parse(at) };
  const { store } = await makeStore({ clock, ...seed });
  const extra = []; // 多送的：在假 api 里丢错会被面板接住，所以记下来、最后才断言
  await withDom(t, async (ui) => {
    const sent = [];
    const next = async (from, what) => { if (!from.length) extra.push(what); const a = from.shift(); return typeof a === 'function' ? a() : a; };
    const refresh = async () => {
      sent.push('list');
      const a = await next(lists, 'list');
      if (typeof a === 'string') return { ok: false, reason: a };
      await store.savePockets({ list: a }, { owner: A });
      return { ok: true };
    };
    const api = { act: async (action, args) => { sent.push([action, args]); const a = await next(acts, action); return typeof a === 'string' ? { ok: false, reason: a } : a; } };
    const entered = [];
    open({ store, api, refresh, onReady: (id) => entered.push(id), now: () => new Date(clock.t) });
    const inputs = () => ui.dom.doc.querySelectorAll('.modal-sheet input').filter((e) => e.getAttribute('type') !== 'date'); // 打字的几格（日期在 pocket-period-ui.test.js）
    const p = {
      ...ui, store, sent, acts, lists, inputs, entered,
      fill: (...vals) => vals.forEach((v, i) => ui.type(inputs()[i], v)),
      send: async () => { ui.click('.modal-sheet-right'); await flush(); },
      errors: () => ui.live('.field-error').map((e) => ui.dom.textOf(e)),
      dialog: () => ui.live('.alert').map((e) => ui.dom.textOf(e)),
      isOpen: () => ui.live('.modal-sheet').length === 1,
      closed: () => ui.dom.doc.querySelectorAll('.modal-sheet').every((e) => !ui.dom.reachable(e)) && depth() === 0,
    };
    await fn(p);
  });
  assert.deepEqual(extra, []);
}
const create = (t, seed, fn) => sheet(t, openPocketCreate, { list: [], ...seed }, fn);
const join = (t, seed, fn) => sheet(t, openPocketJoin, { list: [], ...seed }, fn);
const OK = { ok: true, data: { id: P1 } };
const mine = (o = {}) => pocket(P1, { name: '出去玩', limit_minor: 100000, ...o });

// ---------- 建 ----------
test('建：五格照顺序（名字、颜色、额度、多久重新算、你在这里叫什么）、每格的名字和说明都接得上；名字那格先有光标', async (t) => {
  await create(t, {}, async (p) => {
    assert.deepEqual(p.live('.modal-sheet-bar button, .modal-sheet-title').map((e) => p.dom.textOf(e)), ['取消', '建一个 Pocket', '建立']);
    assert.equal(p.dom.doc.activeElement, p.inputs()[0]);
    assert.deepEqual(p.live('.entry-section-label').map((e) => p.dom.textOf(e)), ['名字', '颜色', '额度', '多久重新算', '你在这里叫什么']);
    const by = (e, k) => (e.getAttribute(k) ?? '').split(' ').filter(Boolean).map((id) => { const x = p.dom.doc.querySelector(`#${id}`); assert.ok(x, `${k} 指到不存在的 ${id}`); return p.dom.textOf(x); }).join('');
    assert.deepEqual(p.inputs().map((e) => [by(e, 'aria-labelledby'), e.getAttribute('placeholder'), by(e, 'aria-describedby'), e.getAttribute('inputmode')]), [
      ['名字', '例如出去玩、家用', '', null],
      ['额度RM', '例如 1000', '大家加起来最多花多少', 'decimal'],
      ['你在这里叫什么', '例如小明', '一起记的人看得到这个名字，和你放进这个 Pocket 的账', null],
    ]);
  });
});

test('建：额度那格前面有「RM」，跟「记一笔」的金额一样；点它，光标到额度那格；别格没有', async (t) => {
  await create(t, {}, async (p) => {
    const rm = p.one('.modal-sheet .entry-amount-prefix');
    const input = p.inputs()[1];
    assert.equal(p.dom.textOf(rm), 'RM');
    assert.deepEqual(rm.parent.children, [rm, input], '就在额度那格前面');
    assert.deepEqual([rm.tagName.toLowerCase(), rm.getAttribute('for')], ['label', input.id]);
  });
  await join(t, {}, async (p) => { assert.equal(p.has('.modal-sheet .entry-amount-prefix'), false); });
  assert.match(blockAfter(css, '\n.pk-form .entry-amount-prefix {'), /font: var\(--font-body\);\s*font-weight: 600;/, '跟旁边输入的字一样大，不然大小、高低对不齐');
});

test('标题列：标题左右不留空——320 宽、字最大（25px）时「建一个 Pocket」要靠这 8px 才放得下，不然「取消」「建立」会变两行', () => {
  assert.match(blockAfter(css, '\n.modal-sheet-title {'), /padding: 0;/);
});

test('建：送出整理过的名字、颜色、额度（仙）、我的名字；建好就关，清单跟着更新', async (t) => {
  await create(t, { acts: [OK], lists: [[mine()]] }, async (p) => {
    p.fill('  出去玩 ', '1,000', ' 甲 ');
    await p.send();
    const { id, ...rest } = p.sent[0][1];
    assert.ok(isLowerUuid(id), '编号由 App 带，服务器只收小写');
    assert.deepEqual([p.sent[0][0], rest, p.sent[1], p.sent.length], ['create', { name: '出去玩', color: 'lemon', limit: 100000, me: '甲', mode: 'none' }, 'list', 2], '默认柠檬、不重新算');
    assert.ok(p.closed());
    assert.equal(p.store.pockets().length, 1);
    p.tick(1000);
    await flush();
    assert.equal(p.has('.toast'), false, '看得到新的那一列，就不用再说一次');
  });
});

test('建：选「自定义」→ 今天用马来西亚的日期、连两个日期一起送；没收到回应时分期也对才算建好；建好以后照拿到的画', async (t) => {
  const trip = (ends) => mine({ rules: [{ from: null, mode: 'custom', starts: '2026-12-23', ends, limit_minor: 100000 }] });
  for (const [answer, list, good] of [[OK, trip('2026-12-29'), true], ['net', trip('2026-12-29'), true], ['net', trip('2026-12-28'), false], ['net', mine({ rules: [] }), false], [OK, mine({ name: '别的手机改过', rules: [] }), true]]) {
    let made;
    await create(t, { at: '2026-12-22T17:00:00.000Z', acts: [answer], lists: [() => [{ ...list, id: made() }]] }, async (p) => { // 马来西亚已经 23 号
      made = () => p.sent[0][1].id;
      p.fill('出去玩', '1000', '甲');
      p.click('.modal-sheet .segment', '自定义');
      await p.send();
      const { id, ...rest } = p.sent[0][1];
      assert.deepEqual(rest, { name: '出去玩', color: 'lemon', limit: 100000, me: '甲', mode: 'custom', starts: '2026-12-23', ends: '2026-12-29' });
      p.tick(1000);
      assert.deepEqual([p.closed(), p.entered], good ? [true, [id]] : [false, []], JSON.stringify(list.rules));
    });
  }
});

// ---------- 颜色 ----------
const tones = (p) => p.live('.modal-sheet .pk-tones [role="radio"]').map((e) => [p.dom.textOf(e), e.getAttribute('aria-checked')]);

test('建：颜色 6 选 1，先选好柠檬；每颗都有名字（不靠颜色分）；说明接得上读屏；按一颗换一颗，送出去的就是那颗', async (t) => {
  await create(t, { acts: [OK], lists: [[mine()]] }, async (p) => {
    assert.deepEqual(tones(p), [['柠檬', 'true'], ['青', 'false'], ['橘', 'false'], ['紫', 'false'], ['绿', 'false'], ['蓝', 'false']]);
    const group = p.one('.modal-sheet .pk-tones');
    assert.deepEqual([group.getAttribute('role'), group.getAttribute('aria-label'), p.dom.textOf(p.dom.doc.querySelector(`#${group.getAttribute('aria-describedby')}`))], ['radiogroup', '颜色', '大家看到的都是这个颜色']);
    assert.deepEqual(group.children.map((b) => [b.className, b.querySelectorAll('.pk-sw').map((e) => e.className), b.querySelectorAll('svg').length, b.getAttribute('aria-label')]), ['lemon', 'aqua', 'orange', 'lilac', 'mint', 'sky'].map((k) => ['pk-tone-opt', [`pk-sw tone-${k}`], 1, null]), '圆里都有勾（没选的用样式藏），名字就是画面上的字');
    p.click('.modal-sheet .pk-tone-opt', '紫');
    assert.deepEqual(tones(p).filter((x) => x[1] === 'true'), [['紫', 'true']]);
    p.fill('出去玩', '1000', '甲');
    await p.send();
    assert.equal(p.sent[0][1].color, 'lilac');
  });
});

test('建：颜色用方向键也能换，光标跟着走；按 Tab 只停在选好的那颗', async (t) => {
  await create(t, {}, async (p) => {
    const group = p.one('.modal-sheet .pk-tones');
    const key = (k) => fire(group, 'keydown', { key: k });
    key('ArrowRight');
    assert.deepEqual([p.dom.textOf(p.dom.doc.activeElement), group.children.map((b) => b.tabIndex)], ['青', [-1, 0, -1, -1, -1, -1]]);
    key('ArrowLeft');
    key('ArrowLeft');
    assert.equal(p.dom.textOf(p.dom.doc.activeElement), '蓝', '到头绕回来');
    assert.deepEqual(tones(p).filter((x) => x[1] === 'true'), [['蓝', 'true']]);
  });
});

test('建：只换了颜色也算动过，关掉会先问；换回来就不问', async (t) => {
  await create(t, {}, async (p) => {
    p.click('.modal-sheet .pk-tone-opt', '绿');
    p.click('.modal-sheet-left');
    await flush();
    assert.ok(p.has('.action-sheet .sheet-title', '放弃这次修改？'));
    p.click('.sheet-cancel');
    await flush();
    p.click('.modal-sheet .pk-tone-opt', '柠檬');
    p.click('.modal-sheet-left');
    assert.ok(p.closed());
  });
});

test('建：没收到回应，清单里那个颜色不对 → 不算建好（第一次送的是别的颜色）；对了才算；服务器没有颜色当柠檬', async (t) => {
  for (const [pick, color, good] of [['紫', 'lilac', true], ['紫', 'sky', false], ['紫', undefined, false], ['柠檬', undefined, true], ['柠檬', null, true]]) {
    let made;
    await create(t, { acts: ['net'], lists: [() => [{ ...mine({ color }), id: made() }]] }, async (p) => {
      made = () => p.sent[0][1].id;
      p.fill('出去玩', '1000', '甲');
      if (pick !== '柠檬') p.click('.modal-sheet .pk-tone-opt', pick);
      await p.send();
      p.tick(1000);
      assert.equal(p.closed(), good, `选${pick}、拿到 ${color}`);
    });
  }
});

test('加入：没有选颜色（建的人决定）', async (t) => {
  await join(t, {}, async (p) => { assert.equal(p.has('.modal-sheet .pk-tones'), false); });
});

test('颜色那一格的样子：一排 6 颗、放不下自己换行，不写画面宽度；没选的那几颗勾藏起来；每颗至少 44 高', () => {
  const grid = blockAfter(css, '\n.pk-tones {');
  assert.match(grid, /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);\s*grid-template-columns: repeat\(auto-fill, .*max\(44px, 1\.7rem\)/, '前面那行是后备：不认得长算式的旧手机排 3 颗，不会变成一直排');
  for (const x of TONES) assert.match(css, new RegExp(`\\n\\.tone-${x.key} \\{[^}]*--tone-2: #`), x.name);
  assert.match(blockAfter(css, '\n.pk-tone-opt {'), /min-height: var\(--hit\);/);
  assert.match(blockAfter(css, '\n.pk-sw {'), /background: var\(--tone-2\);/);
  assert.match(css, /\n\.pk-tone-opt:not\(\[aria-checked="true"\]\) \.pk-sw svg \{ visibility: hidden; \}/);
});

test('建：我的名字先填上一个 Pocket 用的；没动过直接关，改过才问要不要放弃', async (t) => {
  const list = [pocket(P1), pocket(P2, { members: [member(1), member(2, { me: true, name: '阿甲' })] })];
  await create(t, { list }, async (p) => {
    assert.equal(p.inputs()[2].value, '阿甲');
    p.click('.modal-sheet-left');
    assert.ok(p.closed());
  });
  await create(t, { list }, async (p) => {
    p.type(p.inputs()[2], '新名字');
    p.click('.modal-sheet-left');
    await flush();
    assert.ok(p.has('.action-sheet .sheet-title', '放弃这次修改？'));
    p.click('.sheet-cancel');
    await flush();
    assert.ok(p.isOpen());
  });
});

test('清单里找不到我自己：名字那格空着，面板照样开得出来', async (t) => {
  for (const members of [[member(1)], null]) {
    await create(t, { list: [pocket(P1, { members })] }, async (p) => {
      assert.equal(p.inputs()[2].value, '');
    });
  }
});

test('建：没填好就不送，字写在那一格下面、光标移过去；一打字错误就收掉', async (t) => {
  const cases = [
    [['', '1000', '甲'], 0, '名字还没填'], [['   ', '1000', '甲'], 0, '名字还没填'], [['x'.repeat(21), '1000', '甲'], 0, '名字最多 20 个字'],
    [['玩', '', '甲'], 1, '额度还没填'], [['玩', '0', '甲'], 1, '额度格式不对'], [['玩', '12.345', '甲'], 1, '额度格式不对'], [['玩', '100000000', '甲'], 1, '额度格式不对'],
    [['玩', '1000', ''], 2, '名字还没填'], [['玩', '1000', 'x'.repeat(13)], 2, '名字最多 12 个字'], [['玩', '1000', 'a@b'], 2, '名字不能有 @'],
  ];
  await create(t, {}, async (p) => {
    for (const [vals, i, say] of cases) {
      p.fill(...vals);
      await p.send();
      const at = p.inputs()[i];
      assert.deepEqual(p.errors(), [say], JSON.stringify(vals));
      assert.equal(p.dom.doc.activeElement, at);
      assert.equal(at.getAttribute('aria-invalid'), 'true');
      const err = p.one('.field-error');
      assert.ok(at.getAttribute('aria-describedby').split(' ').includes(err.id), '读屏听得到错在哪');
      p.type(at, '1');
      assert.deepEqual(p.errors(), []);
      assert.equal(at.getAttribute('aria-invalid'), null);
    }
    assert.deepEqual(p.sent, []);
  });
});

test('建：最大的额度收得下', async (t) => {
  await create(t, { acts: [OK], lists: [[]] }, async (p) => {
    p.fill('玩', '99,999,999.99', '甲');
    await p.send();
    assert.equal(p.sent[0][1].limit, MAX_MINOR);
  });
});

test('建：连按两下只送一次；等的时候关不掉', async (t) => {
  let open;
  const wait = new Promise((r) => { open = r; });
  await create(t, { acts: [() => wait], lists: [[mine()]] }, async (p) => {
    p.fill('出去玩', '1000', '甲');
    const btn = p.one('.modal-sheet-right');
    const quit = p.one('.modal-sheet-left');
    btn.listeners[0].fn({ target: btn });
    btn.listeners[0].fn({ target: btn });
    await flush();
    assert.equal(p.sent.length, 1);
    assert.ok(p.has('.alert-busy', '正在建立…'));
    popLayer();
    quit.listeners[0].fn({ target: quit });
    await flush();
    assert.equal(p.dom.doc.querySelectorAll('.modal-sheet').length, 1);
    assert.equal(p.dom.doc.querySelectorAll('.action-sheet').length, 0, '也不问要不要放弃');
    open(OK);
    await flush();
    assert.ok(p.closed());
  });
});

/** 服务器照第 n 次送的内容建好的那个（编号是 App 带的）。 */
const built = (sent, o = {}) => { const [, x] = sent.filter((c) => c[0] === 'create').at(-1); return pocket(x.id, { name: x.name, limit_minor: x.limit, members: [member(1, { me: true, name: x.me })], ...o }); };
const names = (sent) => sent.map((x) => (x === 'list' ? x : x[0]));

test('建：没收到回应 → 看一次清单；这个编号在里面、内容也对，就当建好', async (t) => {
  let q;
  await create(t, { acts: ['net'], lists: [() => [pocket(P2, { name: '出去玩' }), built(q.sent)]] }, async (p) => {
    q = p;
    p.fill('出去玩', '1000', '甲');
    await p.send();
    assert.deepEqual(names(p.sent), ['create', 'list']);
    assert.ok(p.closed());
  });
});

test('建：没收到回应、清单里没有这个编号（同名的不算）→ 说一声、填好的还在；再按带的是同一个编号', async (t) => {
  const same = pocket(P2, { name: '出去玩', members: [member(1, { me: true, name: '甲' })] });
  await create(t, { acts: ['net', OK], lists: [[same], [same, mine()]] }, async (p) => {
    p.fill('出去玩', '1000', '甲');
    await p.send();
    assert.deepEqual(p.dialog(), ['没建成连不上，等一下再试好']);
    p.click('.alert-button');
    assert.equal(p.inputs()[0].value, '出去玩');
    await p.send();
    assert.deepEqual(names(p.sent), ['create', 'list', 'create', 'list']);
    assert.deepEqual(p.sent[2], p.sent[0], '同一个编号，服务器才不会多建一个');
    assert.ok(p.closed());
  });
});

test('建：其实建好了但清单也拿不到，改了一格再按、又没收到回应 → 清单里还是旧的就不算好；再按送新的内容、同一个编号', async (t) => {
  for (const [i, text, key, value] of [[0, '出去吃', 'name', '出去吃'], [1, '2000', 'limit', 200000], [2, '阿甲', 'me', '阿甲']]) {
    let q; let first;
    await create(t, { acts: ['net', 'net', OK], lists: ['net', () => [first], () => [built(q.sent)]] }, async (p) => {
      q = p;
      p.fill('出去玩', '1000', '甲');
      await p.send();
      first = built(p.sent);
      p.click('.alert-button');
      p.type(p.inputs()[i], text);
      await p.send();
      assert.deepEqual(p.dialog(), ['没建成连不上，等一下再试好'], key);
      p.click('.alert-button');
      await p.send();
      assert.deepEqual(p.sent.filter((x) => x !== 'list').map(([, x]) => [x.id === first.id, x[key]]), [[true, p.sent[0][1][key]], [true, value], [true, value]]);
      assert.ok(p.closed());
    });
  }
});

test('建：没收到回应、这次清单也没拿到 → 本机存着的可能是旧的，不拿来当建好', async (t) => {
  await create(t, { acts: ['net', 'net'], lists: ['net', 'net'] }, async (p) => {
    p.fill('出去玩', '1000', '甲');
    await p.send();
    p.click('.alert-button');
    await p.store.savePockets({ list: [built(p.sent)] }, { owner: A }); // 面板后面的清单页自己拿到过一次
    await p.send();
    assert.deepEqual(p.dialog(), ['没建成连不上，等一下再试好']);
  });
});

test('建：清单里我的那个少了成员名单（坏资料）→ 不会当掉，说一声就好', async (t) => {
  let q;
  await create(t, { acts: ['net'], lists: [() => [built(q.sent, { members: null })]] }, async (p) => {
    q = p;
    p.fill('出去玩', '1000', '甲');
    await p.send();
    assert.deepEqual(p.dialog(), ['没建成连不上，等一下再试好']);
  });
});

test('建：这台还没拿过清单也直接建；重开面板是新的编号', async (t) => {
  const ids = [];
  for (let i = 0; i < 2; i += 1) {
    await create(t, { list: null, acts: [OK], lists: [[mine()]] }, async (p) => {
      p.fill('出去玩', '1000', '甲');
      await p.send();
      assert.deepEqual(names(p.sent), ['create', 'list']);
      ids.push(p.sent[0][1].id);
    });
  }
  assert.notEqual(ids[0], ids[1]);
});

test('建：建好了但清单拿不到 → 关掉，另外说一声建好了', async (t) => {
  await create(t, { acts: [OK], lists: ['net'] }, async (p) => {
    p.fill('出去玩', '1000', '甲');
    await p.send();
    assert.ok(p.closed());
    p.tick(1000);
    await flush();
    assert.equal(p.dom.textOf(p.one('.toast')), '建好了，连上网络就看得到');
  });
});

test('建、加入：每一种不成功各有一句话，填好的都还在', async (t) => {
  const says = {
    offline: '要连上网络才行', many: '最多建 20 个 Pocket，先删掉不用的', error: '没成功，等一下再试', gone: '没成功，等一下再试',
    unclaimed: '先开始同步，才能跟别人一起记', relogin: '登录已过期，请先在「个人」页「同步」那一列重新登录。', switched: '账号已更换，请重新整理。',
  };
  for (const [reason, say] of Object.entries(says)) {
    await create(t, { acts: [reason] }, async (p) => {
      p.fill('出去玩', '1000', '甲');
      await p.send();
      assert.deepEqual(p.dialog(), [`没建成${say}好`]);
      p.click('.alert-button');
      assert.deepEqual(p.inputs().map((e) => e.value), ['出去玩', '1000', '甲']);
    });
  }
  for (const [reason, say] of [['offline', says.offline], ['net', '连不上，等一下再试'], ['error', says.error]]) {
    await join(t, { acts: [reason], lists: ['net'] }, async (p) => {
      p.fill('ABCDEFGHJK', '甲');
      await p.send();
      assert.deepEqual(p.dialog(), [`没加入${say}好`]);
      assert.equal(p.inputs()[0].value, 'ABCDEFGHJK');
    });
  }
});

// ---------- 加入 ----------
test('加入：两格；邀请码自动大写、不自动更正；送出去的拿掉空格和横线；进去了就关', async (t) => {
  await join(t, { list: [pocket(P2, { members: [member(1, { me: true, name: '阿甲' })] })], acts: [OK], lists: [[mine({ owner: false })]] }, async (p) => {
    assert.deepEqual(p.live('.modal-sheet-bar button, .modal-sheet-title').map((e) => p.dom.textOf(e)), ['取消', '加入 Pocket', '加入']);
    const [code, me] = p.inputs();
    assert.equal(p.dom.doc.activeElement, code);
    assert.deepEqual(['autocapitalize', 'autocorrect', 'spellcheck', 'placeholder'].map((k) => code.getAttribute(k)), ['characters', 'off', 'false', '10 个英文字母和数字']);
    assert.equal(me.value, '阿甲');
    p.type(code, ' abcde-fghjk ');
    await p.send();
    assert.deepEqual(p.sent, [['join', { code: 'ABCDEFGHJK', me: '阿甲' }], 'list']);
    assert.ok(p.closed());
  });
});

test('加入：把朋友传来的整段话贴上也行，自己找出那个码（格子会把换行拿掉）', async (t) => {
  for (const name of ['出去玩', 'HELLO-WORLD']) {
    const text = pocketShareText(name, 'ABCDEFGHJK', '2026-12-29T04:00:00+00:00');
    for (const raw of [text, text.replace(/\n/g, ''), text.toLowerCase()]) {
      await join(t, { acts: [OK], lists: [[mine()]] }, async (p) => {
        p.fill(raw, '甲');
        await p.send();
        assert.equal(p.sent[0][1].code, 'ABCDEFGHJK', raw);
      });
    }
  }
});

test('加入：邀请码没填、字数不对就不送（不浪费次数）', async (t) => {
  await join(t, {}, async (p) => {
    for (const [code, say] of [['', '邀请码还没填'], [' - ', '邀请码还没填'], ['ABCDE', '邀请码是 10 个字，再看一次'], ['ABCDEFGHJKM', '邀请码是 10 个字，再看一次'], ['码 ABCDE-FGHJKM', '邀请码是 10 个字，再看一次']]) {
      p.fill(code, '甲');
      await p.send();
      assert.deepEqual(p.errors(), [say]);
    }
    assert.deepEqual(p.sent, []);
  });
});

test('加入：码不对、满了、试太多次 → 写在邀请码下面', async (t) => {
  for (const [reason, say] of [['bad', '邀请码不对，或已经过期。跟朋友要一个新的'], ['full', '这个 Pocket 已经满 8 个人'], ['limited', '试太多次了，过 1 小时再试']]) {
    await join(t, { acts: [reason] }, async (p) => {
      p.fill('ABCDEFGHJK', '甲');
      await p.send();
      assert.deepEqual([p.errors(), p.dialog()], [[say], []]);
      assert.equal(p.dom.doc.activeElement, p.inputs()[0]);
    });
  }
});

test('加入：码不对之后改别的再送：旧的错误先收掉', async (t) => {
  await join(t, { acts: ['bad'] }, async (p) => {
    p.fill('ABCDEFGHJK', '甲');
    await p.send();
    p.type(p.inputs()[1], '');
    await p.send();
    assert.deepEqual(p.errors(), ['名字还没填']);
  });
});

test('中途出了意外：说一声、面板还能用；日志不记内容', async (t) => {
  await join(t, { acts: [() => { throw new RangeError('假机密'); }, OK], lists: [[mine({ owner: false })]] }, async (p) => {
    p.fill('ABCDEFGHJK', '甲');
    await p.send();
    assert.deepEqual(p.dialog(), ['没加入没成功，等一下再试好']);
    assert.deepEqual(p.logs, ['[pocket] 没做完：RangeError']);
    p.click('.alert-button');
    await p.send();
    assert.ok(p.closed());
  });
});

/** 加入的那个（我不是建的人，我在里面叫「甲」）；older＝本来就在的另一个，我也叫「甲」。 */
const joined = (o = {}) => mine({ owner: false, members: [member(1, { name: '小明' }), member(2, { me: true, spent: null, name: '甲' })], ...o });
const older = (o = {}) => joined({ id: P2, name: '家用', ...o });
const toastOf = async (p) => { p.tick(1000); await flush(); return p.live('.toast').map((e) => p.dom.textOf(e)).join('|'); };

test('加入：成功、本来就在里面 → 面板收完直接进那个 Pocket，不另外弹提示；读屏各说一声', async (t) => {
  for (const [act, say] of [[OK, '加入了'], [{ ok: false, reason: 'already', id: P1 }, '你已经在这个 Pocket 里了']]) {
    await join(t, { list: [older()], acts: [act], lists: [[older(), joined()]] }, async (p) => {
      said();
      p.fill('ABCDEFGHJK', '甲');
      await p.send();
      assert.ok(p.closed());
      assert.deepEqual(p.entered, [], '等面板收完才进去');
      assert.equal(await toastOf(p), '');
      assert.deepEqual(p.entered, [P1]);
      assert.equal(said(), say);
    });
  }
});

test('加入：进去了但清单没拿到（不知道长什么样）→ 回清单、说一声，不硬开一个空的', async (t) => {
  for (const [act, say] of [[OK, '加入了，连上网络就看得到'], [{ ok: false, reason: 'already', id: P1 }, '你已经在这个 Pocket 里了']]) {
    await join(t, { list: [older()], acts: [act], lists: ['net'] }, async (p) => {
      p.fill('ABCDEFGHJK', '甲');
      await p.send();
      assert.ok(p.closed());
      assert.equal(await toastOf(p), say);
      assert.deepEqual(p.entered, []);
    });
  }
});

test('加入：没收到回应、网络其实是通的 → 自己再问一次，是哪一个听服务器的，直接进', async (t) => {
  for (const [again, say] of [[{ ok: false, reason: 'already', id: P1 }, '你已经在这个 Pocket 里了'], [OK, '加入了']]) {
    // 清单里还多了一个 P2（几天前在别台加入的，我也叫「甲」）：不能当成是它
    await join(t, { list: [], acts: ['net', again], lists: [[older()], [older(), joined()]] }, async (p) => {
      said();
      p.fill('ABCDEFGHJK', '甲');
      await p.send();
      const ask = ['join', { code: 'ABCDEFGHJK', me: '甲' }];
      assert.deepEqual(p.sent, [ask, 'list', ask, 'list']);
      assert.ok(p.closed());
      assert.equal(await toastOf(p), '');
      assert.deepEqual(p.entered, [P1]);
      assert.equal(said(), say);
    });
  }
});

test('加入：没收到回应，再问也问不到 → 说原因、面板和邀请码都留着，不会开错一个', async (t) => {
  const NET = '没加入连不上，等一下再试好';
  for (const [seed, sent, dialog, errors] of [
    [{ acts: ['net'], lists: ['net'] }, 2, [NET], []], // 清单也拿不到＝真的没网络，不再问
    [{ acts: ['net', 'net'], lists: [[older()]] }, 3, [NET], []], // 多出来的那个不是这次的
    [{ acts: ['net', 'bad'], lists: [[]] }, 3, [], ['邀请码不对，或已经过期。跟朋友要一个新的']],
  ]) {
    await join(t, { list: [], ...seed }, async (p) => {
      p.fill('ABCDEFGHJK', '甲');
      await p.send();
      assert.equal(p.sent.length, sent);
      assert.deepEqual([p.dialog(), p.errors()], [dialog, errors]);
      assert.deepEqual(p.entered, []);
      if (dialog.length) p.click('.alert-button');
      assert.ok(p.isOpen());
      assert.equal(p.inputs()[0].value, 'ABCDEFGHJK');
    });
  }
});

test('存好之后、按 Enter：Enter 只收键盘、不送出', async (t) => {
  await create(t, {}, async (p) => {
    p.fill('出去玩', '1000', '甲');
    const i = p.inputs()[0];
    i.focus();
    const l = i.listeners.find((x) => x.type === 'keydown');
    l.fn({ key: 'Enter', isComposing: true, preventDefault() {} });
    assert.equal(p.dom.doc.activeElement, i, '选字的时候不管');
    l.fn({ key: 'Enter', isComposing: false, keyCode: 13, preventDefault() {} });
    assert.notEqual(p.dom.doc.activeElement, i);
    assert.deepEqual(p.sent, []);
  });
});

test('面板里每一段：上一块 → 下一个小标题 24（v5.4 跟别的面板同一个间距：16＋小标题自己上面的 8；原本又多 8）', () => {
  assert.match(blockAfter(css, '\n.entry {'), /gap: 16px;/);
  assert.doesNotMatch(css, /\.entry\.pk-form \{[^}]*gap/);
});

// ---------- 面板开着时，后面卡包页的两颗圆钮 ----------
test('面板开着时，卡包页右上角两颗（眼睛、「＋」）淡掉：它们比面板高（17px 高 1、最小的字高 8），不然会露出一截；自己一条规则，不认得 :has 的旧手机不会连别的一起失效', () => {
  assert.match(css, /\nbody:has\(> \.overlay-modal\.is-visible\) \.cards-actions \{ opacity: 0; \}/);
  assert.match(blockAfter(css, '\n.cards-actions {'), /transition: opacity 0\.2s ease;/);
});
test('面板开着时，后面那页的导航列（返回、标题、右上角的钮）也淡掉：字开到很大时它们的上缘比面板高，会露出几个小黑点（用户 2026-12-23）；底色不动。只淡排在面板前面的那页：记一笔 → ＋新增 的分类页盖在面板上面，标题和返回键要看得见', () => {
  assert.match(css, /\n\.nav-page:has\(~ \.overlay-modal\.is-visible\) > \.nav-page-bar > \* \{ opacity: 0; \}/);
  assert.doesNotMatch(css, /body:has\([^{]*\.nav-page-bar/, '不能连盖在面板上面的那页一起淡掉');
  assert.match(css, /\n\.nav-page-bar > \* \{ transition: opacity 0\.2s ease; \}/);
  assert.match(css, /\n\.nav-page-bar > :active \{ transition: none; \}/, '按「返回」照旧马上变淡，不会慢半拍');
});

// ---------- 底部选单 ----------
test('底部选单开着时，贴在底下的三样（导航、明细页的「记一笔」、提示条）都淡掉：两块中间的缝才不会露出它们的边；关上再淡回来', () => {
  const at = css.indexOf('\nbody:has(> .overlay-sheet.is-visible) ');
  assert.ok(at > 0);
  const rule = css.slice(at, css.indexOf('}', at));
  assert.deepEqual([...rule.slice(0, rule.indexOf('{')).matchAll(/body:has\(> \.overlay-sheet\.is-visible\) (\.[\w-]+)/g)].map((m) => m[1]), ['.tabbar', '.pk-foot', '.toast']);
  assert.match(rule.slice(rule.indexOf('{')), /^\{\s*opacity:\s*0;\s*$/);
  for (const sel of ['.tabbar', '.pk-foot']) assert.match(blockAfter(css, `\n${sel} {`), /transition:\s*opacity 0\.2s ease;/, sel);
});
