// v5.8：Telegram 不用了（用户 2026-12-29）。App 送到手机的档里不准再有 Telegram：程式、画面的字、注释都算。
// 服务器那边（_shared/telegram.ts、auto-notify、auto-ask、card-remind、push-sub）还有，不归这里管。旧的在 git 标签 telegram-last。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const walk = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(`${dir}${e.name}/`) : [`${dir}${e.name}`]));
const FILES = ['index.html', 'sw.js', 'manifest.webmanifest', ...walk('js/'), ...walk('css/')].filter((f) => /\.(js|css|html|webmanifest)$/.test(f));

const TG = /telegram|tgWebApp|adjizhangbot|haptic|jz-inset|initData|BackButton|(?:^|[^a-z])tg(?![a-z])|(?:^|[^a-zA-Z])tg[A-Z]/i;
const isTg = (s) => TG.test(s) || /[a-z]Tg(?![a-z])/.test(s);   // 夹在名字中间的（installTgChrome）：要分大小写，不然 outgoing 也算

test('守门的写法认得每一种 Telegram 的名字，也不会认错别的字', () => {
  for (const s of ['Telegram', 'jz_tg_login', 'jz_appearance_tg', 'tgStatus()', 'TG_SKY_TOP', 'r.tg', '{ tg: true }', "'tg'", 'tg-boot.js', 'initData', 'HapticFeedback', 'BackButton', 'installTgChrome', 'fromTg']) assert.ok(isTg(s), s);
  for (const s of ['.bot-eye', "source: 'bot'", 'TNG', 'msgText', 'outgoing', 'lengthGap', 'heightGrid']) assert.ok(!isTg(s), s);
});

// 留着的，每一句都要写明为什么
const KEEP = {
  // 从 Telegram 里点开的旧网址后面会带这一串：认得出来才不会当成付款通知的链接
  'js/pay-link.js': /Telegram 的 #tgWebAppData=/,
  // 自动记账的状态名：服务器还会回这个字（以前是「还没连 Telegram」），收到要认得，不然整页写连不上
  'js/auto-control.js': /STATES = \['off', 'tg', /,
  // 一句好几笔认得的字（设计档 字.json）：tgv 是戏院的名字
  'js/note-words.js': /\btgv\b/,
};

test('送到手机的档里没有 Telegram（留着的逐句列在 KEEP）', () => {
  assert.ok(FILES.length > 80, `只扫到 ${FILES.length} 个档`);
  const bad = [];
  for (const f of FILES) {
    read(f).split('\n').forEach((line, i) => {
      if (!isTg(KEEP[f] ? line.replace(KEEP[f], '') : line)) return;   // 只放行那一小段，同一行再多写别的照样抓
      bad.push(`${f}:${i + 1} ${line.trim().slice(0, 90)}`);
    });
  }
  assert.deepEqual(bad, []);
  for (const [f, re] of Object.entries(KEEP)) assert.match(read(f), re, `${f} 已经没有这一句：从 KEEP 拿掉`);
});

test('只给 Telegram 用的档都不在了，离线清单也没有', () => {
  const gone = ['js/telegram.js', 'js/tg-api.js', 'js/tg-boot.js', 'js/tg-chrome.js', 'js/tg-status.js',
    'js/ui/tg-admin-actions.js', 'js/ui/tg-bot-page.js', 'js/ui/tg-gone.js', 'js/ui/tg-unlink.js'];
  const sw = read('sw.js');
  for (const f of gone) {
    assert.ok(!existsSync(new URL(f, root)), f);
    assert.ok(!sw.includes(f), `sw.js：${f}`);
  }
});

test('只给 Telegram 用的 4 个函数、2 个共用档都不在了；别的函数没有人还在用它们', () => {
  for (const f of ['telegram-bot', 'tg-login', 'tg-link', 'tg-admin', '_shared/notice.ts', '_shared/bot-keywords.ts']) {
    assert.ok(!existsSync(new URL(`supabase/functions/${f}`, root)), f);
  }
  const ts = walk('supabase/functions/').filter((f) => f.endsWith('.ts'));
  assert.ok(ts.length > 20, `只扫到 ${ts.length} 个档`);
  for (const f of ts) assert.doesNotMatch(read(f), /from ['"][^'"]*(?:\/notice|\/bot-keywords|telegram-bot|tg-(?:login|link|admin))/, f);
});

test('首页的圆扣也叫 bot，不是 Telegram 的：还在', () => {
  assert.ok(existsSync(new URL('js/ui/bot.js', root)));
  assert.match(read('css/app.css'), /\n\.bot[\s.,{-]/);
  assert.match(read('sw.js'), /js\/ui\/bot\.js/);
});
