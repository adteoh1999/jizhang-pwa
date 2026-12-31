// AI 记账（v5.0）：圆扣（js/ui/bot.js）的表情和计时。动作数字照设计档 bot.html；假 DOM＋假计时器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeDom, FakeNode } from './helpers/fake-dom.js';
import { css, blockAfter } from './helpers/css-tokens.js';
import { createBot } from '../js/ui/bot.js';

/** 在假画面里跑：clock.tick(ms) 走时间、clock.live() 还剩几个计时器；结束一律还原。 */
async function stage(fn, { calm = false, random = 0.5, observer = false, coins } = {}) {
  const names = ['document', 'Node', 'matchMedia', 'IntersectionObserver', 'setTimeout', 'clearTimeout'];
  const keep = names.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const realRandom = Math.random;
  const dom = fakeDom();
  let now = 0;
  let seq = 0;
  const timers = new Map();
  const clock = {
    live: () => timers.size,
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    },
  };
  const seen = [];
  const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  try {
    set('document', dom.doc);
    set('Node', FakeNode);
    set('matchMedia', () => ({ matches: calm }));
    set('IntersectionObserver', observer ? class {
      constructor(cb) { this.cb = cb; this.on = false; seen.push(this); }
      observe() { this.on = true; }
      disconnect() { this.on = false; }
    } : undefined);
    set('setTimeout', (f, ms = 0) => { seq += 1; timers.set(seq, { at: now + ms, fn: f }); return seq; });
    set('clearTimeout', (id) => { timers.delete(id); });
    Math.random = () => random;
    const el = dom.mk('button');
    el.className = 'bot';
    dom.doc.body.append(el);
    await fn({ el, bot: createBot(el, coins && { coins }), clock, dom, seen, eyes: el.querySelector('.bot-eyes'), mood: () => el.getAttribute('data-mood'), is: (c) => el.classList.contains(c) });
  } finally {
    Math.random = realRandom;
    for (const [k, d] of keep) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  }
}

test('长相：影子、身体、两只眼睛、硬币都在，全部不给读屏念；每一颗的渐变编号不同', () => stage(({ el, dom }) => {
  assert.equal(el.querySelectorAll('.bot-eye').length, 2);
  assert.equal(el.querySelectorAll('[class="bot-smile"]').length, 2);
  for (const c of ['.bot-shadow', '[class="bot-skin"]', '.bot-coin', '[class="bot-edge"]']) assert.equal(el.querySelectorAll(c).length, 1, c);
  for (const c of el.children) assert.equal(c.getAttribute('aria-hidden'), 'true');
  const other = dom.mk('span');
  createBot(other);
  const ids = [el, other].map((x) => x.querySelectorAll('radialGradient, linearGradient').map((g) => g.getAttribute('id')));
  assert.equal(new Set(ids.flat()).size, 8, '一颗四个，两颗都不重复');
  const skin = el.querySelector('[class="bot-skin"]');
  const used = skin.children.slice(1).flatMap((c) => ['fill', 'stroke'].map((k) => c.getAttribute(k))).filter((v) => /^url/.test(v ?? ''));
  assert.deepEqual(used, ids[0].map((id) => `url(#${id})`), '四个渐变都用到了，照先后');
  assert.equal(el.querySelector('[class="bot-edge"]').getAttribute('fill'), `url(#${el.querySelector('radialGradient').getAttribute('id')})`);
}));

test('新皮（v6.0，照样稿）：暗色的球、边上一圈青到柠檬的细光、里面的面板、上面一片淡淡的反光', () => stage(({ el }) => {
  const stops = (g) => g.children.map((s) => [s.getAttribute('offset'), s.getAttribute('stop-color'), s.getAttribute('stop-opacity')].filter((v) => v !== null).join(' '));
  const g = el.querySelectorAll('radialGradient, linearGradient');
  assert.deepEqual(g.map(stops), [
    ['0 #5A5A52', '0.3 #36362F', '0.7 #1F1F1D', '1 #121211'],
    ['0 #DFF6F8 0.75', '0.34 #fff 0.06', '0.7 #fff 0.04', '1 #E7FE54 0.6'],
    ['0 #2B2B28', '1 #151514'],
    ['0 #fff 0.34', '1 #fff 0'],
  ]);
  assert.deepEqual(el.querySelector('[class="bot-skin"]').querySelectorAll('circle').map((c) => c.getAttribute('r')), ['49', '48', '41.5', '41.5']);
}));

test('待机：开始后 2.6–5.8 秒眨一次、眨 125ms，之后一直有', async () => {
  for (const [random, first] of [[0.3, 2600 + 0.3 * 3200], [0.79, 2600 + 0.79 * 3200]]) {
    await stage(({ bot, clock, is }) => {
      bot.start();
      clock.tick(first - 1);
      assert.equal(is('is-blink'), false);
      clock.tick(1);
      assert.equal(is('is-blink'), true);
      clock.tick(124);
      assert.equal(is('is-blink'), true);
      clock.tick(1);
      assert.equal(is('is-blink'), false);
      clock.tick(first - 125);
      assert.equal(is('is-blink'), true, '还会再眨');
    }, { random });
  }
});

test('待机：有时连眨两下，有时看旁边 0.9 秒再回来', async () => {
  await stage(({ bot, clock, is }) => {
    bot.start();
    clock.tick(2600 + 0.9 * 3200 + 125);
    assert.equal(is('is-blink'), false);
    clock.tick(175);
    assert.equal(is('is-blink'), true, '第二下');
  }, { random: 0.9 });
  for (const [random, x] of [[0.1, -11], [0.2, 11]]) {
    await stage(({ bot, clock, eyes }) => {
      bot.start();
      clock.tick(2600 + random * 3200);
      assert.equal(eyes.style.transform, `translate(${x}%, 0%)`);
      clock.tick(900);
      assert.equal(eyes.style.transform, 'translate(0%, 0%)');
    }, { random });
  }
});

test('记好：硬币掉、跳一下，0.33 秒后微笑，2.1 秒回平常；连着叫会从头来', () => stage(({ bot, clock, mood, is }) => {
  bot.happy();
  assert.deepEqual([is('is-happy'), mood()], [true, null]);
  clock.tick(330);
  assert.equal(mood(), 'smile');
  clock.tick(430);
  assert.equal(is('is-happy'), false, '0.76 秒跳完');
  clock.tick(1000);
  bot.happy();
  assert.deepEqual([is('is-happy'), mood()], [true, null]);
  clock.tick(400);
  assert.equal(mood(), 'smile', '上一次的「回平常」不会打断这一次');
  clock.tick(1700);
  assert.deepEqual([mood(), is('is-happy'), clock.live()], [null, false, 0]);
}));

test('在想：不会自己停；歪头 1.9 秒；歪头后马上又在想，歪头的「回平常」不会把它停掉', () => stage(({ bot, clock, mood }) => {
  bot.think();
  clock.tick(60_000);
  assert.equal(mood(), 'think');
  bot.huh();
  clock.tick(1899);
  assert.equal(mood(), 'huh');
  clock.tick(1);
  assert.equal(mood(), null);
  bot.huh();
  clock.tick(1000);
  bot.think();
  clock.tick(5000);
  assert.equal(mood(), 'think');
  bot.idle();
  assert.equal(mood(), null);
}));

test('有表情的时候不眨眼、不看旁边', async () => {
  for (const random of [0.1, 0.5]) {
    await stage(({ bot, clock, is, eyes }) => {
      bot.start();
      bot.think();
      for (let i = 0; i < 100; i += 1) {
        clock.tick(100);
        assert.deepEqual([is('is-blink'), eyes.style.transform], [false, 'translate(0%, 0%)']);
      }
    }, { random });
  }
});

test('眼睛往点的地方看，0.76 秒回来；有表情时不看', () => stage(({ el, bot, clock, eyes }) => {
  el.getBoundingClientRect = () => ({ left: 100, top: 100, width: 54, height: 54 });
  bot.start();
  bot.lookAt(400, 127);
  assert.equal(eyes.style.transform, 'translate(14%, 0%)');
  clock.tick(759);
  assert.equal(eyes.style.transform, 'translate(14%, 0%)');
  clock.tick(1);
  assert.equal(eyes.style.transform, 'translate(0%, 0%)');
  bot.lookAt(127, 900);
  assert.equal(eyes.style.transform, 'translate(0%, 18%)');
  bot.think();
  bot.lookAt(400, 127);
  assert.equal(eyes.style.transform, 'translate(0%, 0%)');
}));

test('停了、捲出画面、减少动态：点画面不看，也不排计时器', async () => {
  const quiet = ({ bot, eyes, clock }, live, why) => {
    const was = eyes.style.transform;
    bot.lookAt(400, 400);
    assert.deepEqual([eyes.style.transform, clock.live()], [was, live], why);
  };
  await stage((x) => { x.bot.start(); x.bot.stop(); quiet(x, 0, '停了'); });
  await stage((x) => { x.bot.start(); x.seen[0].cb([{ isIntersecting: false }]); quiet(x, 0, '捲出画面'); }, { observer: true });
  await stage((x) => { x.bot.start(); quiet(x, 0, '减少动态'); }, { calm: true });
});

test('打字时往下看：看旁边、有表情以后都回到往下看，叫它抬头才抬', () => stage(({ bot, clock, eyes }) => {
  bot.start();
  bot.look(0, 18);
  assert.equal(eyes.style.transform, 'translate(0%, 18%)');
  clock.tick(2600 + 0.1 * 3200);
  assert.equal(eyes.style.transform, 'translate(-11%, 0%)');
  clock.tick(900);
  assert.equal(eyes.style.transform, 'translate(0%, 18%)');
  bot.huh();
  assert.equal(eyes.style.transform, 'translate(0%, 0%)');
  clock.tick(1900);
  assert.equal(eyes.style.transform, 'translate(0%, 18%)');
  bot.think();
  bot.look(0, 0);
  bot.look(0, 18);
  assert.equal(eyes.style.transform, 'translate(0%, 0%)', '在想的时候先记着');
  bot.look(0, 0);
  bot.idle();
  assert.equal(eyes.style.transform, 'translate(0%, 0%)');
}, { random: 0.1 }));

test('点一下：压扁 0.13 秒', () => stage(({ bot, clock, is }) => {
  bot.tap();
  assert.equal(is('is-press'), true);
  clock.tick(130);
  assert.equal(is('is-press'), false);
}));

test('停：每一种动作做到一半停，都一个计时器不剩、回平常，也不再听画面切换', async () => {
  for (const act of ['tap', 'think', 'huh', 'happy', 'lookAt']) {
    await stage(({ bot, clock, mood, is, eyes, dom }) => {
      bot.start();
      bot[act](400, 400);
      bot.stop();
      assert.equal(clock.live(), 0, act);
      assert.deepEqual([mood(), is('is-blink'), is('is-press'), is('is-happy')], [null, false, false, false], act);
      assert.equal(eyes.style.transform, 'translate(0%, 0%)', act);
      assert.equal(dom.docListeners('visibilitychange'), 0);
      dom.doc.fire('visibilitychange');
      clock.tick(20_000);
      assert.equal(is('is-blink'), false);
    });
  }
});

test('App 在后台不排眨眼，回来再排；减少动态一直不排', async () => {
  await stage(({ bot, clock, dom }) => {
    bot.start();
    assert.equal(clock.live(), 1);
    dom.doc.hidden = true;
    dom.doc.fire('visibilitychange');
    assert.equal(clock.live(), 0);
    dom.doc.hidden = false;
    dom.doc.fire('visibilitychange');
    assert.equal(clock.live(), 1);
  });
  await stage(({ bot, clock }) => { bot.start(); assert.equal(clock.live(), 0); }, { calm: true });
});

test('减少动态：记好不跳、不掉硬币，马上微笑', () => stage(({ bot, clock, mood, is }) => {
  bot.happy();
  clock.tick(0);
  assert.deepEqual([is('is-happy'), mood()], [false, 'smile']);
  clock.tick(2100);
  assert.equal(mood(), null);
}, { calm: true }));

test('捲到看不见的地方不排眨眼，回来再排；停了就不再看', () => stage(({ bot, clock, seen }) => {
  bot.start();
  const io = seen[0];
  assert.equal(io.on, true);
  io.cb([{ isIntersecting: true }, { isIntersecting: false }]);
  assert.equal(clock.live(), 0, '照最后一次的结果');
  io.cb([{ isIntersecting: true }]);
  assert.equal(clock.live(), 1);
  bot.stop();
  assert.equal(io.on, false);
}, { observer: true }));

test('开始两次也只有一组待机', () => stage(({ bot, clock, dom }) => {
  bot.start();
  bot.start();
  assert.deepEqual([clock.live(), dom.docListeners('visibilitychange')], [1, 1]);
}));

// ---------------- 付款通知（v5.1） ----------------
test('要问他的时候：歪着头、往下看，照样会眨眼；有表情时先收起来，做完回到往下看；叫它别问了就回正', () => stage(({ bot, clock, eyes, is }) => {
  bot.start();
  bot.ask(true);
  assert.deepEqual([is('is-ask'), eyes.style.transform], [true, 'translate(0%, 11%)']);
  clock.tick(2600 + 0.5 * 3200);
  assert.equal(is('is-blink'), true);
  bot.huh();
  assert.equal(eyes.style.transform, 'translate(0%, 0%)');
  clock.tick(1900);
  assert.equal(eyes.style.transform, 'translate(0%, 11%)');
  bot.ask(false);
  assert.deepEqual([is('is-ask'), eyes.style.transform], [false, 'translate(0%, 0%)']);
}));

test('眨一下、眨两下（隔 0.26 秒）：正在想的先停；减少动态不眨', async () => {
  for (const [times, second] of [[1, false], [2, true]]) {
    await stage(({ bot, clock, is, mood }) => {
      bot.think();
      bot.wink(times);
      assert.deepEqual([mood(), is('is-blink')], [null, true]);
      clock.tick(125);
      assert.equal(is('is-blink'), false);
      clock.tick(135);
      assert.equal(is('is-blink'), second, `${times} 下`);
      clock.tick(125);
      assert.deepEqual([is('is-blink'), clock.live()], [false, 0]);
    });
  }
  await stage(({ bot, clock, is, mood }) => {
    bot.think();
    bot.wink(2);
    assert.deepEqual([mood(), is('is-blink'), clock.live()], [null, false, 0]);
  }, { calm: true });
});

test('只笑一下（打开已经记好的）：不跳、不掉硬币，1.9 秒回平常', () => stage(({ bot, clock, mood, is }) => {
  bot.think();
  bot.smile();
  assert.deepEqual([mood(), is('is-happy')], ['smile', false]);
  clock.tick(1899);
  assert.equal(mood(), 'smile');
  clock.tick(1);
  assert.deepEqual([mood(), clock.live()], [null, 0]);
}));

test('一直笑（钱包全部还完，v5.9）：不会自己回平常，叫 idle 才回', () => stage(({ bot, clock, mood }) => {
  bot.start();
  bot.smile({ stay: true });
  clock.tick(60_000);
  assert.equal(mood(), 'smile');
  bot.idle();
  assert.equal(mood(), null);
}));

test('一次记好几笔（v6.0）：一笔一枚硬币、最多 3 枚，每枚晚 0.15 秒；最后一枚进去才跳；笑到 2.3 秒加 0.15×几枚', async () => {
  for (const [n, shown, hop, smile, off, idle] of [[1, 1, 240, 450, 860, 2450], [2, 2, 380, 600, 1000, 2600], [3, 3, 520, 750, 1140, 2750], [10, 3, 520, 750, 1140, 2750]]) {
    await stage(({ el, bot, clock, mood, is }) => {
      const coins = el.querySelectorAll('.bot-coin');
      assert.deepEqual(coins.map((c) => c.style.animationDelay ?? ''), ['0s', '0.15s', '0.3s']);
      bot.happy(n);
      assert.deepEqual([coins.filter((c) => !c.hidden).length, el.style.getPropertyValue('--hop'), is('is-happy')], [shown, `${hop}ms`, true]);
      clock.tick(smile - 1);
      assert.equal(mood(), null);
      clock.tick(1);
      assert.equal(mood(), 'smile');
      clock.tick(off - smile - 1);
      assert.equal(is('is-happy'), true);
      clock.tick(1);
      assert.equal(is('is-happy'), false);
      clock.tick(idle - off - 1);
      assert.equal(mood(), 'smile');
      clock.tick(1);
      assert.equal(mood(), null);
      bot.happy();
      assert.deepEqual([coins.filter((c) => !c.hidden).length, el.style.getPropertyValue('--hop')], [1, ''], '没说几笔：照平常的一枚');
    }, { coins: 3 });
  }
});

test('只笑一下可以说笑多久（v6.0：关掉整页，首页那颗笑 1.5 秒）', () => stage(({ bot, clock, mood }) => {
  bot.smile({ ms: 1500 });
  clock.tick(1499);
  assert.equal(mood(), 'smile');
  clock.tick(1);
  assert.equal(mood(), null);
}));

test('歪头的样式：转 5 度、眼睛长 1.1 倍；写在按下、眨眼、微笑前面，那些才盖得过；减少动态不歪', () => {
  assert.match(blockAfter(css, '\n.bot.is-ask .bot-body {'), /^\s*transform: rotate\(5deg\);\s*$/);
  assert.match(blockAfter(css, '\n.bot.is-ask .bot-open {'), /^\s*transform: scaleY\(1\.1\);\s*$/);
  const at = (s) => { const i = css.indexOf(s); assert.ok(i > 0, s); return i; };
  for (const later of ['\n.bot:active .bot-body', '\n.bot:active .bot-open', '\n.bot.is-blink .bot-open', '\n.bot[data-mood="smile"] .bot-open']) assert.ok(at('\n.bot.is-ask .bot-open') < at(later), later);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{(?:[^{}]*\{[^{}]*\}\s*)*\.bot\.is-ask \.bot-body \{ transform: none; \}/);
});
