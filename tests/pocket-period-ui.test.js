// Pocket「多久重新算」那一格（v4.9）：三选一、两个日期、说明字、哪里不对；还有「Pocket 设置」「开始新的一期」两个面板。
// 假 DOM＋假的 act，不连网；画面字逐字照用户看过的。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodField } from '../js/ui/pocket-period-ui.js';
import { openPocketEdit, openPocketNext } from '../js/ui/pocket-sheets.js';
import { depth } from '../js/ui/nav.js';
import { P1, flush, pocket, said, withDom } from './helpers/pocket-ui.js';
import { css, blockAfter } from './helpers/css-tokens.js';

const T = '2026-12-18';
const month = (from, limit_minor = 100000) => ({ from, mode: 'month', starts: null, ends: null, limit_minor });
const custom = (from, starts, ends, limit_minor = 100000) => ({ from, mode: 'custom', starts, ends, limit_minor });
const TRIP = [custom(null, '2026-12-24', '2026-12-28')];
const OVER = [custom(null, '2026-12-01', '2026-12-05')];

const field = (t, o, fn) => withDom(t, async (ui) => {
  const modes = [];
  const f = periodField({ rules: [], keys: [], today: T, onMode: (m) => modes.push(m), ...o });
  ui.dom.doc.body.append(f.box);
  const dates = () => ui.live('input');
  await fn({
    ...ui, f, modes, dates,
    pick: (label) => ui.click('.segment', label),
    set: (...v) => dates().forEach((e, i) => { if (v[i] !== undefined) ui.type(e, v[i]); }),
    hint: () => ui.dom.textOf(ui.one('.settings-footer')),
  });
});

test('多久重新算：三格照顺序、默认「不重新算」；选「自定义」才有两个日期，先填今天和 6 天后；切走再切回来还在', async (t) => {
  await field(t, {}, async (p) => {
    assert.deepEqual(p.live('.segment').map((e) => [p.dom.textOf(e), e.getAttribute('aria-checked')]), [['不重新算', 'true'], ['每个月', 'false'], ['自定义', 'false']]);
    assert.equal(p.one('.segmented').getAttribute('aria-label'), '多久重新算');
    assert.deepEqual([p.dates().length, p.f.check(), p.f.dirty()], [0, { value: { mode: 'none' } }, false]);
    p.pick('每个月');
    assert.deepEqual([p.dates().length, p.f.check(), p.f.dirty()], [0, { value: { mode: 'month' } }, true]);
    p.pick('自定义');
    assert.deepEqual(p.dates().map((e) => [e.getAttribute('type'), e.value, e.getAttribute('min'), e.getAttribute('max')]), [['date', '2026-12-18', '2000-01-01', '2099-12-31'], ['date', '2026-12-24', '2000-01-01', '2099-12-31']]);
    assert.deepEqual(p.live('label.entry-row').map((e) => [p.dom.textOf(e), e.getAttribute('for')]), [['开始', p.dates()[0].getAttribute('id')], ['结束', p.dates()[1].getAttribute('id')]], '读屏念得到是哪一格');
    p.set('2026-12-24', '2026-12-28');
    p.pick('不重新算');
    assert.equal(p.f.dirty(), false, '换回原本的＝没动过');
    p.pick('自定义');
    assert.deepEqual(p.f.check(), { value: { mode: 'custom', starts: '2026-12-24', ends: '2026-12-28' } });
    assert.deepEqual(p.modes, ['none', 'month', 'custom', 'none', 'custom']);
  });
});

test('多久重新算：说明字每一种逐字；写哪一句就送哪一种', async (t) => {
  const NEW = '只算这几天，先买好的机票、酒店也算';
  for (const [rules, keys, pick, dates, hint, mode, why] of [
    [[], [], '不重新算', null, '一直加上去，不会归零', 'none'],
    [[month(null)], [], '不重新算', null, '一直加上去，以前每一期的也合在一起算', 'none'],
    [TRIP, [], '不重新算', null, '一直加上去，以前每一期的也合在一起算', 'none'],
    [[], [], '每个月', null, '每个月 1 号从头算，没花完的不带过去', 'month'],
    [TRIP, ['2026-12-24'], '每个月', null, '每个月 1 号从头算，没花完的不带过去', 'month'],
    [[], [], '自定义', null, NEW, 'custom'],
    [[], ['all'], '自定义', null, '只算这几天，之前放进来的账也算', 'custom', '本来不重新算、里面有账'],
    [[month(null)], ['2026-11'], '自定义', null, '从开始日期算起，之前的照旧留在原本的月份', 'custom'],
    [[month(null), custom('2026-12-24', '2026-12-24', '2026-12-28')], [], null, null, '从开始日期算起，之前的照旧留在原本的月份', 'custom', '前面是按月的：先买好的不算进来，不能写那句'],
    [TRIP, ['2026-12-24'], null, ['2027-01-05', '2027-01-09'], NEW, 'custom', '还没结束：整期搬走也是同一期'],
    [OVER, ['2026-12-01'], null, null, NEW, 'custom', '结束了、有账'],
    [OVER, ['2026-12-01'], null, [undefined, '2026-12-30'], NEW, 'custom', '只把结束往后延'],
    [OVER, ['2026-12-01'], null, ['2026-12-06', '2026-12-30'], '上一期留着，这几天算新的一期', 'next', '开始也选在上一期结束以后'],
    [OVER, ['2026-12-01'], null, ['2026-12-05', '2026-12-30'], NEW, 'custom', '开始＝上一期最后一天，还是同一期'],
    [OVER, ['next'], null, ['2026-12-20', '2026-12-30'], NEW, 'custom', '里面没有账：直接改掉，不留'],
  ]) {
    await field(t, { rules, keys }, async (p) => {
      if (pick && !p.live('.segment').some((e) => p.dom.textOf(e) === pick && e.getAttribute('aria-checked') === 'true')) p.pick(pick);
      if (dates) p.set(...dates);
      assert.deepEqual([p.hint(), p.f.check().value.mode], [hint, mode], why ?? hint);
    });
  }
  await field(t, { rules: TRIP, keys: ['2026-12-24'], today: '2026-12-28' }, async (p) => { // 最后一天还没结束：整期搬走
    p.set('2027-01-05', '2027-01-09');
    assert.deepEqual([p.hint(), p.f.check().value.mode], [NEW, 'custom']);
  });
  await field(t, { rules: OVER, keys: ['2026-12-01'] }, async (p) => { // 改过去又改回来
    p.set('2026-12-06', '2026-12-30');
    p.set('2026-12-01', '2026-12-05');
    assert.deepEqual([p.hint(), p.f.check().value.mode, p.f.dirty()], [NEW, 'custom', false]);
  });
});

test('多久重新算：说明字换了读屏会念；字一样就不碰（才不会改一次日期念一次）', async (t) => {
  await field(t, { rules: OVER, keys: ['2026-12-01'] }, async (p) => {
    const tip = p.one('.settings-footer');
    assert.equal(tip.getAttribute('aria-live'), 'polite');
    let changed = 0;
    const put = tip.replaceChildren;
    tip.replaceChildren = (...a) => { changed += 1; put(...a); };
    p.set(undefined, '2026-12-30');
    assert.equal(changed, 0, '还是同一句');
    p.set('2026-12-06');
    assert.deepEqual([changed, p.hint()], [1, '上一期留着，这几天算新的一期']);
  });
});

test('多久重新算：日期不对写在那一格下面、光标到不对的那个，读屏听得到；一改就收掉', async (t) => {
  const TWO = [custom(null, '2026-11-01', '2026-11-10'), custom('2026-11-11', '2026-12-24', '2026-12-28')];
  for (const [rules, dates, at, say] of [
    [TRIP, ['', '2026-12-28'], 0, '请选择日期'], [TRIP, ['2026-12-24', ''], 1, '请选择日期'],
    [TRIP, ['1999-12-31', '2026-12-28'], 0, '请选择日期'], [TRIP, ['2026-12-24', '2100-01-01'], 1, '请选择日期'],
    [TRIP, ['2026-12-24', '2026-12-23'], 1, '结束日期不能早过开始日期'], [TWO, ['2026-11-10', '2026-12-28'], 0, '上一期到 11 月 10 日，开始日期要在那之后'], [TWO, ['2026-11-08', '2026-12-28'], 0, '上一期到 11 月 10 日，开始日期要在那之后'],
  ]) {
    await field(t, { rules }, async (p) => {
      p.set(...dates);
      const bad = p.f.check();
      assert.equal(bad.error, say);
      p.f.fail(bad.error, bad.at);
      const el = p.dates()[at];
      assert.deepEqual([p.dom.textOf(p.one('.field-error')), p.dom.doc.activeElement === el, el.getAttribute('aria-invalid')], [say, true, 'true']);
      assert.ok(el.getAttribute('aria-describedby').split(' ').includes(p.one('.field-error').getAttribute('id')));
      p.type(el, '2026-12-26');
      assert.deepEqual([p.live('.field-error').length, el.getAttribute('aria-invalid')], [0, null]);
    });
  }
  await field(t, { rules: TWO, today: '2027-01-03' }, async (p) => { p.set('2026-11-10', '2026-12-28'); assert.equal(p.f.check().error, '上一期到 2026 年 11 月 10 日，开始日期要在那之后', '不是今年的写年份'); });
  await field(t, { rules: TWO }, async (p) => { p.set('2026-11-11', '2026-11-12'); assert.deepEqual(p.f.check().value, { mode: 'custom', starts: '2026-11-11', ends: '2026-11-12' }); });
  await field(t, { rules: TRIP }, async (p) => { // 切去别的选法：日期的错误跟着收掉，送得出去
    p.set('', '2026-12-28');
    p.f.fail('请选择日期', p.f.check().at);
    p.pick('每个月');
    assert.deepEqual([p.live('.field-error').length, p.f.check()], [0, { value: { mode: 'month' } }]);
  });
});

// ---------- 两个面板 ----------
/** acts：每次按下去的答案——'ok'、失败的 reason，或物件（没收到回应，但刚拿到的已经是这样）。 */
const panel = (t, open, { p = {}, acts = ['ok'], ...o }, fn) => withDom(t, async (ui) => {
  const sent = [];
  const at = pocket(P1, { name: '出去玩', ...p });
  open({
    pocket: at, keys: [], today: T, syncFirst: async () => { sent.push('sync'); }, ...o,
    act: async (action, args, done) => {
      sent.push([action, args]);
      const a = acts.shift();
      if (a === 'ok') return { ok: true, data: { ok: true } };
      if (typeof a === 'string') return { ok: false, reason: a };
      return done({ ...at, ...a }) ? { ok: true } : { ok: false, reason: 'net' };
    },
  });
  const all = (type) => ui.dom.doc.querySelectorAll('.modal-sheet input').filter((e) => (e.getAttribute('type') === 'date') === (type === 'date') && ui.dom.reachable(e));
  await fn({
    ...ui, sent, acts, dates: () => all('date'), texts: () => all('text'),
    pick: (label) => ui.click('.modal-sheet .segment', label),
    send: async () => { ui.click('.modal-sheet-right'); await flush(); },
    hints: () => ui.live('.modal-sheet .settings-footer').map((e) => ui.dom.textOf(e)),
    dialog: () => ui.live('.alert').map((e) => ui.dom.textOf(e)).join('|'),
    closed: () => ui.dom.doc.querySelectorAll('.modal-sheet').every((e) => !ui.dom.reachable(e)) && depth() === 0,
  });
});
const edit = (t, o, fn) => panel(t, openPocketEdit, o, fn);
const next = (t, o, fn) => panel(t, openPocketNext, { p: { rules: OVER }, ...o }, fn);

test('Pocket 设置：只改名字、额度 → 只送这两样，分期的一个字都不送（别的手机改过的才不会被盖掉），也不用先同步', async (t) => {
  await edit(t, { p: { rules: TRIP } }, async (p) => {
    assert.deepEqual(p.live('.modal-sheet-bar button, .modal-sheet-title').map((e) => p.dom.textOf(e)), ['取消', 'Pocket 设置', '储存']);
    assert.equal(p.dom.doc.activeElement, p.texts()[0], '光标先在名字，在点击里就移过去');
    assert.deepEqual([p.texts().map((e) => e.value), p.dates().map((e) => e.value)], [['出去玩', '1000.00'], ['2026-12-24', '2026-12-28']]);
    p.type(p.texts()[1], '1200');
    await p.send();
    assert.deepEqual(p.sent, [['edit', { pocket: P1, name: '出去玩', limit: 120000 }]]);
    assert.ok(p.closed());
  });
});

test('Pocket 设置：颜色先选好现在的；没动不送（别的手机刚改的才不会被盖掉），动过才送；没收到回应时颜色也要对', async (t) => {
  const on = (p) => p.live('.modal-sheet .pk-tone-opt').filter((e) => e.getAttribute('aria-checked') === 'true').map((e) => p.dom.textOf(e));
  await edit(t, { p: { color: 'mint' } }, async (p) => {
    assert.deepEqual([p.live('.entry-section-label').map((e) => p.dom.textOf(e)), on(p)], [['名字', '颜色', '额度', '多久重新算'], ['绿']]);
    p.type(p.texts()[0], '新名字');
    await p.send();
    assert.deepEqual(p.sent, [['edit', { pocket: P1, name: '新名字', limit: 100000 }]]);
  });
  await edit(t, {}, async (p) => {
    assert.deepEqual(on(p), ['柠檬'], '没选过的＝柠檬');
    p.click('.modal-sheet .pk-tone-opt', '蓝');
    await p.send();
    assert.deepEqual(p.sent, [['edit', { pocket: P1, name: '出去玩', limit: 100000, color: 'sky' }]]);
    assert.ok(p.closed());
  });
  await edit(t, { p: { color: 'sky' } }, async (p) => { // 换回柠檬也要送：不送就改不回来
    p.click('.modal-sheet .pk-tone-opt', '柠檬');
    await p.send();
    assert.equal(p.sent[0][1].color, 'lemon');
  });
  for (const [seen, good] of [['sky', true], ['aqua', false], [undefined, false]]) {
    await edit(t, { acts: [{ color: seen }] }, async (p) => {
      p.click('.modal-sheet .pk-tone-opt', '蓝');
      await p.send();
      assert.equal(p.closed(), good, String(seen));
    });
  }
  await edit(t, { acts: [{ name: '新名字', color: 'aqua' }] }, async (p) => { // 没动颜色：拿到的是什么颜色都不影响
    p.type(p.texts()[0], '新名字');
    await p.send();
    assert.ok(p.closed());
  });
});

test('Pocket 设置：只换颜色也算动过，关掉会先问', async (t) => {
  await edit(t, {}, async (p) => {
    p.click('.modal-sheet .pk-tone-opt', '橘');
    p.click('.modal-sheet-left');
    await flush();
    assert.ok(p.has('.action-sheet .sheet-title', '放弃这次修改？'));
  });
});

test('开始新的一期：没有选颜色，也不送', async (t) => {
  await next(t, { p: { rules: OVER, color: 'sky' } }, async (p) => {
    assert.equal(p.has('.modal-sheet .pk-tones'), false);
    await p.send();
    assert.equal('color' in p.sent.at(-1)[1], false);
  });
});

test('Pocket 设置：动了「多久重新算」→ 先把还没传的账传上去，再连原本是什么一起送；没动过直接关、动过才问要不要放弃', async (t) => {
  await edit(t, { p: { rules: [] } }, async (p) => {
    p.pick('每个月');
    await p.send();
    assert.deepEqual(p.sent, ['sync', ['edit', { pocket: P1, name: '出去玩', limit: 100000, mode: 'month', was: 'none' }]]);
  });
  await edit(t, { p: { rules: OVER }, keys: ['2026-12-01'] }, async (p) => {
    [p.dates()[0], p.dates()[1]].forEach((e, i) => p.type(e, ['2026-12-20', '2026-12-25'][i]));
    await p.send();
    assert.deepEqual(p.sent[1], ['edit', { pocket: P1, name: '出去玩', limit: 100000, mode: 'next', starts: '2026-12-20', ends: '2026-12-25', was: '2026-12-01' }]);
  });
  await edit(t, { p: { rules: TRIP } }, async (p) => { p.click('.modal-sheet-left'); assert.ok(p.closed()); });
  await edit(t, { p: { rules: TRIP } }, async (p) => {
    p.pick('每个月');
    p.click('.modal-sheet-left');
    await flush();
    assert.ok(p.has('.action-sheet .sheet-title', '放弃这次修改？'));
  });
});

test('Pocket 设置：额度的说明——本来就是每个月、现在也选每个月，多一句从这个月起算', async (t) => {
  const [A, B] = ['大家加起来最多花多少', '大家加起来最多花多少。改了从这个月起算，之前的不变'];
  await edit(t, { p: { rules: [month(null)] } }, async (p) => {
    assert.equal(p.hints()[1], B);
    p.pick('自定义');
    assert.equal(p.hints()[1], A);
    p.pick('每个月');
    assert.equal(p.hints()[1], B);
  });
  await edit(t, { p: { rules: [] } }, async (p) => { p.pick('每个月'); assert.equal(p.hints()[1], A, '本来不是每个月：每个月都用现在填的'); });
});

test('改成不重新算：先问一次；取消就留在面板、什么都没送；本来就不重新算的不问', async (t) => {
  await edit(t, { p: { rules: TRIP } }, async (p) => {
    p.pick('不重新算');
    await p.send();
    assert.deepEqual(p.live('.action-sheet .sheet-title, .action-sheet .sheet-message, .action-sheet button').map((e) => p.dom.textOf(e)), ['改成不重新算？', '以前每一期会合在一起算，之后就分不回来了。账都还在。', '改成不重新算', '取消']);
    p.click('.sheet-cancel');
    await flush();
    assert.deepEqual([p.sent, p.live('.modal-sheet').length], [[], 1]);
    await p.send();
    p.click('.action-sheet .is-destructive');
    await flush();
    assert.deepEqual(p.sent[1], ['edit', { pocket: P1, name: '出去玩', limit: 100000, mode: 'none', was: '2026-12-24' }]);
    assert.ok(p.closed());
  });
  await edit(t, {}, async (p) => { p.type(p.texts()[0], '新名字'); await p.send(); assert.equal(p.sent.length, 1); });
});

test('没成功：跟上一期重叠写在日期下面；刚在别的地方改过 → 说一声；没收到回应 → 刚拿到的名字、额度、分期都对才算好了', async (t) => {
  await edit(t, { p: { rules: TRIP }, acts: ['overlap', 'changed'] }, async (p) => {
    p.type(p.dates()[1], '2026-12-30');
    await p.send();
    assert.deepEqual([p.live('.field-error').map((e) => p.dom.textOf(e)), p.dom.doc.activeElement === p.dates()[0], p.dialog()], [['开始日期要在上一期结束之后'], true, '']);
    await p.send();
    assert.match(p.dialog(), /没改成.*这个 Pocket 刚在别的地方改过，关掉再打开看一次。/);
  });
  const want = custom(null, '2026-12-24', '2026-12-30');
  for (const [rules, name, good, set] of [
    [[want], '出去玩', true, '自定义'], [TRIP, '出去玩', false, '自定义'], [[want], '旧名字', false, '自定义'], [[custom(null, '2026-12-23', '2026-12-30')], '出去玩', false, '自定义'], [[], '出去玩', false, '自定义'],
    [[month(null)], '出去玩', true, '每个月'], [TRIP, '出去玩', false, '每个月'], [[], '出去玩', false, '每个月'],
  ]) {
    await edit(t, { p: { rules: TRIP }, acts: [{ rules, name }] }, async (p) => {
      if (set === '自定义') p.type(p.dates()[1], '2026-12-30'); else p.pick(set);
      await p.send();
      assert.equal(p.closed(), good, `${set} ${JSON.stringify(rules)} ${name}`);
    });
  }
  for (const [rules, good] of [[[], true], [TRIP, false]]) {
    await edit(t, { p: { rules: TRIP }, acts: [{ rules }] }, async (p) => {
      p.pick('不重新算');
      await p.send();
      p.click('.action-sheet .is-destructive');
      await flush();
      assert.equal(p.closed(), good);
    });
  }
});

test('开始新的一期：先填上一期结束的隔天、同样天数、同样额度；按「开始」送 next，名字照旧', async (t) => {
  await next(t, {}, async (p) => {
    assert.deepEqual(p.live('.modal-sheet-bar button, .modal-sheet-title').map((e) => p.dom.textOf(e)), ['取消', '开始新的一期', '开始']);
    assert.deepEqual([p.dates().map((e) => e.value), p.texts().map((e) => e.value), p.hints()], [['2026-12-06', '2026-12-10'], ['1000.00'], ['从头算，之前那一期还翻得到', '大家加起来最多花多少']]);
    assert.ok(p.one('.modal-sheet').contains(p.dom.doc.activeElement), '焦点在面板里');
    assert.notEqual(p.dom.doc.activeElement.tagName.toLowerCase(), 'input', '不会一打开就跳出日期或键盘');
    await p.send();
    assert.deepEqual(p.sent, [['edit', { pocket: P1, name: '出去玩', limit: 100000, mode: 'next', starts: '2026-12-06', ends: '2026-12-10', was: '2026-12-01' }]]);
    assert.ok(p.closed());
    p.tick(1000);
    await flush();
    assert.equal(said().split('|').pop(), '开始了新的一期');
  });
  await next(t, {}, async (p) => { p.click('.modal-sheet-left'); assert.ok(p.closed(), '没动过直接关'); });
});

test('开始新的一期：开始日期还在上一期里 → 本机先挡；没收到回应看刚拿到的；不在了就关掉', async (t) => {
  await next(t, {}, async (p) => {
    p.type(p.dates()[0], '2026-12-05');
    await p.send();
    assert.deepEqual([p.sent, p.live('.field-error').map((e) => p.dom.textOf(e))], [[], ['上一期到 12 月 5 日，开始日期要在那之后']]);
  });
  await next(t, { acts: [{ rules: [...OVER, custom('2026-12-06', '2026-12-06', '2026-12-10')] }] }, async (p) => { await p.send(); assert.ok(p.closed()); });
  await next(t, { acts: [{ rules: OVER }] }, async (p) => { await p.send(); assert.deepEqual([p.closed(), p.dialog()], [false, '没开始成功等一下再按一次。好']); });
  for (const [reason, say] of [['error', '等一下再按一次。'], ['offline', '要连上网络才行'], ['changed', '这个 Pocket 刚在别的地方改过，关掉再打开看一次。']]) {
    await next(t, { acts: [reason] }, async (p) => { await p.send(); assert.equal(p.dialog(), `没开始成功${say}好`, '再按也没用的照旧说原因'); });
  }
  await next(t, { acts: ['gone'] }, async (p) => { await p.send(); assert.deepEqual([p.closed(), p.dialog()], [true, '']); });
});

// ---------- 样式 ----------
test('样式：哪一期那一排——只有一期时两颗按钮不显示、位置留着；字最大时标题、小字有上限（不然 320 宽要折成五行）', () => {
  assert.match(blockAfter(css, '\n.pk-page .month-switch.is-solo .month-switch-btn {'), /visibility: hidden;/);
  assert.match(blockAfter(css, '\n.pk-period .month-switch-title {'), /margin: 0; font-size: min\(1rem, 28px\); line-height: min\(calc\(1rem \* 22 \/ 17\), 36px\);/);
  assert.match(blockAfter(css, '\n.pk-period-sub {'), /font-size: min\(0\.7647rem, 22px\);/);
  assert.match(blockAfter(css, '\n.pk-gmeta-in:not([hidden]) + .pk-gmeta-in {'), /margin-top: 2px;/); // 清单：哪一期、额度两行之间
});

test('样式：面板里的三选一、日期——字最大、320 宽也放得进自己那一格（iOS 会写「2026年12月24日」）', () => {
  assert.match(blockAfter(css, '\n.pk-form .segment {'), /font-size: min\(0\.8824rem, 6\.5vw\);/);
  // 记一笔的日期也是同一条。最小 16px：再小 iPhone 一按就把整个画面放大
  assert.match(blockAfter(css, '\n.entry-list .entry-input[type="date"] {'), /margin-block: 6px;\s*font-size: clamp\(16px, 1rem, 8\.5vw\);/);
  assert.match(blockAfter(css, '\n.entry-list .entry-row {'), /flex-wrap: wrap;\s*row-gap: 0;/, '放不下就换到下一行');
  assert.doesNotMatch(css, /\.pk-dates \.entry-input/);
});

test('样式：「记到「出去玩」· 12 月 28 日」——点两边跟清单一样宽（同一个 .pk-gmeta-in），」自己带的半格空白扣掉；最多两行：名字太长就切尾，日期自己一行，那时点不显示', () => {
  assert.match(blockAfter(css, '\n.entry-day.is-pocket {'), /max-width: 100%;\s*text-spacing-trim: space-all;\s*font-variant-numeric: proportional-nums;/, '名字写满 20 个字也不比画面宽');
  assert.match(blockAfter(css, '\n.entry-day-cut {'), /display: block;\s*overflow: hidden;/);
  assert.match(blockAfter(css, '\n.entry-day-cut .nb {'), /flex: 1 1 auto;\s*max-width: 100%;\s*overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;/);
  assert.match(blockAfter(css, '\n.entry-day-end {'), /display: inline-block;\s*width: 0\.5em;/, '」的空白半格不算进这一块的宽：自己一行时也正中。不能用负的间距：Safari 会当成放不下、切成「出去…」');
  assert.match(blockAfter(css, '\n.entry-day-cut .nb:not(:last-child) {'), /margin-right: -0\.09em;/, '两边都是 0.47–0.485 个字宽（两个引擎量过）');
  assert.doesNotMatch(css, /\.entry-dot/);
  assert.match(blockAfter(css, '\n.settings-footer.entry-late {'), /color: var\(--ink\);/);
});

test('样式：日期下面那句、面板里的说明和红字要折行时，每行差不多长（最窄的手机不会剩一个字自己一行）', () => {
  assert.match(css, /\n\.entry-late, \.pk-form \.settings-footer, \.pk-form \.field-error \{ text-wrap: balance; \}/);
});
