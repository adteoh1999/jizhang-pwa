// 已经在线上跑过的 SQL 档：整份用指纹锁住（去掉注释和多余空白再算，跟 sql-pocket-period 锁 12 同一种算法）。
// 红了＝有人改到上线过的档：不要改它，另外写一个新号码的档。要改 pocket_json，从 20 那份抄。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const LOCKED = {
  '11-pocket.sql': '29ae8504f4db327d',
  '13-tg-chat.sql': '65bf2316c31943b5',
  '14-auto-push.sql': '01838cbf64f0436f',
  '15-pocket-color.sql': '9c47316f991e77ef',
  '16-card-remind-last4.sql': '20687de7ddcc9c2d',
  '17-avatar.sql': 'abbdaad281994186',
  '20-pocket-split.sql': '2b0e6789aff82ba9',
};
const print = (file) => createHash('sha256').update(readFileSync(new URL(`../supabase/sql/${file}`, import.meta.url), 'utf8')
  .replace(/--.*$/gm, '').replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim()).digest('hex').slice(0, 16);

for (const [file, want] of Object.entries(LOCKED)) test(`${file} 已经上线，内容不能再改`, () => {
  assert.equal(print(file), want, `${file} 改过了：上线过的不要改，另写一个新档`);
});
