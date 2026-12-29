// Supabase 连线设定。这里只能放公开的 publishable key（只放在 apikey header）；
// secret key、Resend key 等绝不能出现在前端（tests/auth.test.js 会检查）。
export const SUPABASE_URL = 'https://xzsjdqtrdfbiotypooet.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_fDAq67NruV3kBXPcdebKaA_ujun8vU5';
export const REGISTER_URL = `${SUPABASE_URL}/functions/v1/register`;
export const TG_LOGIN_URL = `${SUPABASE_URL}/functions/v1/tg-login`;
export const TG_LINK_URL = `${SUPABASE_URL}/functions/v1/tg-link`;
export const TG_ADMIN_URL = `${SUPABASE_URL}/functions/v1/tg-admin`;
// 网页推送的 VAPID 公钥（公开的，不是秘密；私钥只在服务器）。跟 supabase/functions/_shared/push.ts 的 PUSH_VAPID_PUBLIC 一样（测试锁）；2026-12-20 第二批 S2 产生
export const VAPID_PUBLIC_KEY = 'BD1fPag-gTHzdQl5owQ2UPqjB5ax4WxOSoOo2xdg7lX7WHkzhOWIk-2ZoGdEMDYPf76DsJZClv8aO2TumsDlYcU';
// 「一键设定」加进快捷指令的那张母版（iCloud 分享链接，公开的，里面没有密钥）。换链接以前先照 docs/自动记账-做母版.md 下半检查过。
export const AUTO_SHORTCUT_URL = 'https://www.icloud.com/shortcuts/ce494da993a24778a929201f1d2eaa09';
export const AUTO_SHORTCUT_NAME = '自动记账'; // 他手机上那张快捷指令的名字，要跟母版一样
