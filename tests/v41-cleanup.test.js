// v4.1（跟第 4 件卡包一起上；用户 2026-12-10）：整理清单 docs/redesign-c/cleanup-todo-2026-12-05.md「一、用户已经说要换的」两项。
// 1. 安装提示条换暖色：浅色 --glass-edge、--glass-shade 照 C 预览 docs/redesign-c/full/cfull.css:6；深色两块的值不动。
// 2. 小图示换色（浅、深都换）：--icon-ink 浅 #282828（cfull.css:17）、深色两块 #F1F3E6（cfull.css:45）。
// 三块 token 都检查：浅 :root、@media 深色、[data-theme="dark"]。
import test from 'node:test';
import assert from 'node:assert/strict';
import { light, mediaDark, attrDark } from './helpers/css-tokens.js';

const DARK = [['mediaDark', mediaDark], ['attrDark', attrDark]];

test('安装提示条暖色：浅色 --glass-edge rgba(40, 40, 40, 0.10)、--glass-shade rgba(60, 66, 20, 0.16)；深色两块照旧', () => {
  assert.equal(light['--glass-edge'], 'rgba(40, 40, 40, 0.10)');
  assert.equal(light['--glass-shade'], 'rgba(60, 66, 20, 0.16)');
  for (const [name, t] of DARK) {
    assert.equal(t['--glass-edge'], 'rgba(255, 255, 255, 0.16)', name);
    assert.equal(t['--glass-shade'], 'rgba(0, 0, 0, 0.35)', name);
  }
});

test('小图示 --icon-ink：浅 #282828、深色两块 #F1F3E6（照 C 预览）', () => {
  assert.equal(light['--icon-ink'], '#282828');
  for (const [name, t] of DARK) assert.equal(t['--icon-ink'], '#F1F3E6', name);
});
