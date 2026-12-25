// App 推送（第二批 Task 3）：App 用来管这台手机的推送。要用户 token（邮箱登录）。App 送 { action, … }：
//   status      ：{ endpoint? } → 200 { channel, tg, device, subs }
//                 （channel：卡包提醒选的管道，没选过是 null；device：这台的订阅是这个人的 mine／别人的 other／没有 none）
//   subscribe   ：{ endpoint, keys: { p256dh, auth } } → 200 { ok: true, channel }（服务器照规则改偏好，回现在的 channel）
//   unsubscribe ：{ endpoint } → 200 { ok: true }（照订阅网址删，不管是谁的：拿得到订阅网址＝拿着那台手机）
//   set-channel ：{ topic（一定要写）, channel: 'telegram'／'app'／'both' } → 200 { ok: true }
//   test        ：{ endpoint } → 推一则测试通知到这台：200 { ok: true }／404 { code: 'none' }（不是这个人的订阅）／
//                 410 { code: 'gone' }（推送服务说失效，已删）／502 { code: 'push' }（其他失败）／429（一小时 5 次）／
//                 503（没有推送金钥或资料库失败）
//                 { endpoint: 网址或 null, telegram: true }（v4.9：选哪边测哪边）→ 200 { app, tg }，同时送、一边失败不影响另一边，只算一次：
//                 app：ok／none／gone／push（其他失败，含没有推送金钥）／null（没要）；tg：ok／none（没连 Telegram）／fail。
//                 429 照旧；限次出错 503。没写 telegram（或 false）的回应跟以前一字不差（v4.8 的手机还在用）
// topic（v5.1）：'card_remind' 卡包提醒（没写也是）；'auto' 付款通知——选哪里分开存，订阅和测试次数两边共用：
//   status 的 channel 是付款通知现在会用的（没选过也算好，不会是 null）、subscribe 不动卡包的选择、set-channel 只存付款通知的、test 的第二句和网址不同。
//   没写 topic 的请求，叫的函数和回应跟以前一字不差（卡包提醒页、v5.0 的手机在用）。
// 共用：OPTIONS → 204；不是 POST → 405；没 token → 401；action 或参数形状不对 → 400（一个服务器都不叫）；
//   查身份 gone／unauthorized → 401、失败 → 503；不是邮箱账号 → 403；
//   subscribe 的主机、标准写法、金钥格式、试加密不合格 → 400（查身份之后才查：只叫过查身份，记一行固定文字日志）；
//   资料库失败（含 409 撞 unique）→ 503。
// 时间预算（照 auto-key）：查身份 3＋rpc 4＝7 秒 < App 15 秒；test＝查身份 3＋限次 4＋取订阅 4＋推送 5＋写结果 4＝20 秒 < App 25 秒
// （Telegram 那边：查编号 4＋送 5，跟推送同时走，不会更久）。
// 叫 rpc 时每个参数的键都要传（PostgREST 照参数名找函数，少一个键就找不到）：没有 endpoint 也传 p_endpoint: null。
// 日志只记「哪一步＋状态码／rpc 固定文字」，绝不记订阅网址、金钥、token、JWT、邮箱、user id、订阅 id、Telegram 编号、推送内容。
import { json, secretKey, rpc, corsHeaders } from '../_shared/http.ts';
import { getUser, bearer } from '../_shared/user.ts';
import { PUSH_VAPID_PUBLIC, pushHostOk, pushKeysOk, pushEncrypt, pushVapidLoad, pushSend, pushResult, pushDeclarative } from '../_shared/push.ts';
import { tgBotCallResult } from '../_shared/telegram.ts';

type PsDeps = {
  env: (k: string) => string | undefined;
  fetch: typeof fetch;
  now?: () => Date;                                   // 只给测试注入；预设现在
  pushPublic?: string;                                // 只给测试注入；预设 PUSH_VAPID_PUBLIC
  jwts?: Map<string, { jwt: string; exp: number }>;   // 只给测试注入（每条测试一个新的）；预设模组层的 PS_JWTS
};
type PsReply = (status: number, obj: unknown) => Response;
type PsArgs = { auto: boolean; endpoint: string | null; p256dh: string; auth: string; channel: string; telegram: boolean };
type PsCall = (name: string, body: unknown, emptyOk: boolean) => Promise<unknown>;
type PsVapid = Awaited<ReturnType<typeof pushVapidLoad>>;
type PsSub = { id: string; endpoint: string; p256dh: string; auth: string };

// 画面文字（limited 是草稿，等用户定稿；App 的 REMIND_TEXT.limited 同一句）
export const PS_TEXT = Object.freeze({
  limited: '测试太多次了，一小时后再试。',
  testTitle: '通知开好了 ✓',
  testBody: '卡包到期会在这里提醒你。',
});
const PS_RPC_MS = 4000;          // svc_push_*：比 SQL 的 lock_timeout 3 秒长（同 auto-key）
const PS_PUSH_MS = 5000;         // 推送一次的时限（同 card-remind）
const PS_TG_MS = 5000;           // Telegram 送一次的时限（同 card-remind）
const PS_TEST_TTL = 600;         // 测试通知 10 分钟内送不到就不送了
const PS_TEST_URL = 'https://jizhang.adteoh.com/?tab=cards';
const PS_TEST_TAG = 'push-test';
const PS_TOPIC = 'card_remind';
const PS_AUTO = 'auto';
const PS_AUTO_BODY = '付了款会在这里告诉你。';
const PS_AUTO_URL = 'https://jizhang.adteoh.com/';
const PS_ACTIONS = ['status', 'subscribe', 'unsubscribe', 'set-channel', 'test'];
const PS_CHANNELS = ['telegram', 'app', 'both'];
const PS_DEVICES = ['mine', 'other', 'none'];
const PS_ENDPOINT_MAX = 1024;    // 同表的检查（09-push.sql）
const PS_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PS_FAIL_MSG = '暂时无法连接，请稍后再试';
const PS_BAD_MSG = '看不懂这个请求';
const PS_LOGIN_MSG = '请重新登录后再试';
// VAPID JWT 快取：同一个暖的执行环境里重用（一小时内不重签，测试通知一小时 5 次也不会每次重签）。
// 快取只用 aud 当键、不分金钥，但不会跨金钥：pushVapidLoad 每次都核对私钥跟公钥配对，公钥是程式常数，
// 所以同一个模组实例里能通过的私钥只有一把
const PS_JWTS: Map<string, { jwt: string; exp: number }> = new Map();

const psLog = (step: string, detail: string) => console.error(`[push-sub] ${step}: ${detail}`);
// rpc 抛的讯息是自己写的固定文字（函数名＋状态码）；其他错误一律只记「失败」
const psErrText = (e: unknown) => (e instanceof Error && e.message.startsWith('rpc ') ? e.message : '失败');
const psIsObj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const psEndpointOk = (x: unknown): x is string => typeof x === 'string' && x !== '' && x.length <= PS_ENDPOINT_MAX;

export async function psHandle(req: Request, deps: PsDeps): Promise<Response> {
  const cors = { ...corsHeaders(req.headers.get('Origin')), 'Cache-Control': 'no-store' };
  const reply: PsReply = (status, obj) => json(status, obj, cors);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    return await psFlow(req, deps, reply);
  } catch {
    psLog('意外错误', '失败');
    return reply(500, { error: PS_FAIL_MSG });
  }
}

async function psFlow(req: Request, deps: PsDeps, reply: PsReply): Promise<Response> {
  if (req.method !== 'POST') return reply(405, { error: '只接受 POST' });

  const token = bearer(req);
  if (!token) return reply(401, { error: PS_LOGIN_MSG });

  let input: any;
  try { input = await req.json(); } catch { input = null; }
  const action = psIsObj(input) && typeof input.action === 'string' ? input.action : '';
  if (!PS_ACTIONS.includes(action)) return reply(400, { error: PS_BAD_MSG });
  // 参数形状检查（不连网）放在查身份之前：形状不对一个服务器都不叫；subscribe 的深层检查在查身份之后（psSubWhy）
  const args = psArgs(action, input);
  if (!args) return reply(400, { error: PS_BAD_MSG });

  let base: string;
  let key: string;
  try {
    base = deps.env('SUPABASE_URL') ?? '';
    key = secretKey(deps.env);
    if (!base) throw new Error('缺设定');
  } catch {
    psLog('设定', '缺 SUPABASE_URL 或 secret key');
    return reply(500, { error: PS_FAIL_MSG });
  }

  const user = await getUser(deps.fetch, base, key, token);
  if (user === 'gone' || user === 'unauthorized') return reply(401, { error: PS_LOGIN_MSG });
  if (user === 'error') {
    psLog('查身份', '失败');
    return reply(503, { error: PS_FAIL_MSG });
  }
  if (user.kind !== 'email') return reply(403, { error: '没有权限' });

  // 回传 jsonb／text／boolean 的函数：空内容当异常（emptyOk false）；回传 void 的（pref_set、results）传 true
  const call: PsCall = (name, body, emptyOk) => rpc(deps.fetch, base, key, name, body, PS_RPC_MS, { emptyOk });
  const fail = (step: string, e: unknown) => {
    psLog(step, psErrText(e));
    return reply(503, { error: PS_FAIL_MSG });
  };

  switch (action) {
    case 'status': {
      let s: any;
      let channel: unknown;
      try {
        const [st, auto] = await Promise.all([
          call('svc_push_status', { p_user: user.id, p_topic: PS_TOPIC, p_endpoint: args.endpoint }, false),
          args.auto ? call('svc_auto_push', { p_user: user.id }, false) : null,
        ]) as any[];
        s = st;
        if (!psStatusOk(s)) throw new Error('rpc svc_push_status 失败：回传格式不对');
        channel = args.auto ? auto?.channel : s.channel;
        if (args.auto && !PS_CHANNELS.includes(channel as string)) throw new Error('rpc svc_auto_push 失败：回传格式不对');
      } catch (e) {
        return fail('status', e);
      }
      return reply(200, { channel, tg: s.tg, device: s.device, subs: s.subs, ...(args.auto ? { topic: PS_AUTO } : {}) });
    }

    case 'subscribe': {
      // 深层检查放在查身份之后：没登录的请求不会让函数做试加密；不合格只记是哪一关（不含任何内容）
      const why = await psSubWhy(args.endpoint as string, args.p256dh, args.auth);
      if (why) {
        psLog('subscribe 参数', why);
        return reply(400, { error: PS_BAD_MSG });
      }
      let ch: unknown;
      try {
        const body = { p_user: user.id, p_endpoint: args.endpoint, p_p256dh: args.p256dh, p_auth: args.auth };
        ch = args.auto ? await call('svc_auto_push_subscribe', body, false)
          : await call('svc_push_subscribe', { ...body, p_topic: PS_TOPIC }, false);
        if (typeof ch !== 'string' || !PS_CHANNELS.includes(ch)) throw new Error(`rpc ${args.auto ? 'svc_auto_push_subscribe' : 'svc_push_subscribe'} 失败：回传格式不对`);
      } catch (e) {
        // 两个账号同时存同一个网址会撞 unique（PostgREST 回 409）：也算资料库失败，App 照「连不上」处理、再按一次就好
        return fail('subscribe', e);
      }
      return reply(200, { ok: true, channel: ch });
    }

    case 'unsubscribe': {
      try {
        const had = await call('svc_push_unsubscribe', { p_endpoint: args.endpoint }, false);
        if (typeof had !== 'boolean') throw new Error('rpc svc_push_unsubscribe 失败：回传格式不对');
      } catch (e) {
        return fail('unsubscribe', e);
      }
      return reply(200, { ok: true });
    }

    case 'set-channel': {
      try {
        if (args.auto) await call('svc_auto_push_set', { p_user: user.id, p_channel: args.channel }, true);
        else await call('svc_notify_pref_set', { p_user: user.id, p_topic: PS_TOPIC, p_channel: args.channel }, true);
      } catch (e) {
        return fail('set-channel', e);
      }
      return reply(200, { ok: true });
    }

    case 'test':
      return await psTest(deps, user.id, args, call, fail, reply);
  }
  return reply(400, { error: PS_BAD_MSG });
}

// 测试通知：金钥 → 限次 → 要哪边送哪边（两边同时）。
// 金钥放在限次之前：只要推送、又没有金钥（正式环境金钥那一步之前）不扣测试次数、一个请求都不送。
async function psTest(
  deps: PsDeps, userId: string, { auto, endpoint, telegram }: PsArgs,
  call: PsCall, fail: (step: string, e: unknown) => Response, reply: PsReply,
): Promise<Response> {
  let vapid: PsVapid = null;
  if (endpoint) {
    try {
      vapid = await pushVapidLoad(deps.env('VAPID_PRIVATE_KEY'), deps.pushPublic ?? PUSH_VAPID_PUBLIC);
    } catch {
      vapid = null;
    }
    if (!vapid) {
      psLog('test', '没有推送金钥');
      if (!telegram) return reply(503, { error: PS_FAIL_MSG });
    }
  }

  let took: unknown;
  try {
    took = await call('svc_push_test_take', { p_user: userId }, false);
    if (typeof took !== 'boolean') throw new Error('rpc svc_push_test_take 失败：回传格式不对');
  } catch (e) {
    return fail('test 限次', e);
  }
  if (!took) return reply(429, { error: PS_TEXT.limited });

  const [app, tg] = await Promise.all([
    endpoint ? psTestApp(deps, userId, endpoint, vapid, call, auto) : null,
    telegram ? psTestTg(deps, userId, call, auto) : null,
  ]);
  if (telegram) return reply(200, { app: app === 'db' ? 'push' : app, tg });
  if (app === 'ok') return reply(200, { ok: true });
  if (app === 'none') return reply(404, { code: 'none' });
  if (app === 'gone') return reply(410, { code: 'gone' });
  if (app === 'db') return reply(503, { error: PS_FAIL_MSG });
  return reply(502, { code: 'push' });
}

// 推到这台：取订阅 → 推送 → 写结果。none：不是这个人的订阅；gone：推送服务说失效，已删；db：取订阅失败；push：其他没送成
async function psTestApp(
  deps: PsDeps, userId: string, endpoint: string, vapid: PsVapid, call: PsCall, auto: boolean,
): Promise<'ok' | 'none' | 'gone' | 'push' | 'db'> {
  if (!vapid) return 'push';
  let sub: unknown;
  try {
    sub = await call('svc_push_sub_get', { p_user: userId, p_endpoint: endpoint }, false);
    if (sub !== null && !psSubOk(sub)) throw new Error('rpc svc_push_sub_get 失败：回传格式不对');
  } catch (e) {
    psLog('test 取订阅', psErrText(e));
    return 'db';
  }
  if (sub === null) return 'none';
  const s = sub as PsSub;

  const now = deps.now ?? (() => new Date());
  const nowSec = Math.floor(now().getTime() / 1000);
  const payload = pushDeclarative(PS_TEXT.testTitle, auto ? PS_AUTO_BODY : PS_TEXT.testBody, auto ? PS_AUTO_URL : PS_TEST_URL, PS_TEST_TAG);
  const status = await pushSend(deps.fetch, { endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, payload, vapid,
    { ttl: PS_TEST_TTL, urgency: 'high', timeoutMs: PS_PUSH_MS, nowSec, jwts: deps.jwts ?? PS_JWTS });
  const r = pushResult(status);
  if (r !== 'ok') psLog('test 推送', status === 0 ? '没送出（连不上、逾时或订阅不合格）' : `HTTP ${status}`);

  // 写结果失败只记日志：推送已经送了（或确定失效），回应照推送结果；没删到的失效订阅，下次推送还会再回 410、再删
  try {
    await call('svc_push_results', { p_results: [{ id: s.id, r }] }, true);
  } catch (e) {
    psLog('test 写结果', psErrText(e));
  }
  return r === 'fail' ? 'push' : r;
}

// 送到 Telegram：查编号 → 送一则。none：没连 Telegram；fail：查不到、被封锁、逾时……
async function psTestTg(deps: PsDeps, userId: string, call: PsCall, auto: boolean): Promise<'ok' | 'none' | 'fail'> {
  let chat: unknown;
  try {
    chat = await call('svc_tg_chat', { p_user: userId }, false);
    if (chat !== null && !(Number.isSafeInteger(chat) && (chat as number) > 0)) throw new Error('rpc svc_tg_chat 失败：回传格式不对');
  } catch (e) {
    psLog('test 查 Telegram', psErrText(e));
    return 'fail';
  }
  if (chat === null) return 'none';
  const r = await tgBotCallResult(deps.fetch, deps.env('TELEGRAM_BOT_TOKEN'), 'sendMessage',
    { chat_id: chat, text: `${PS_TEXT.testTitle}\n${auto ? PS_AUTO_BODY : PS_TEXT.testBody}` }, PS_TG_MS);
  if (r.ok) return 'ok';
  psLog('test Telegram', `HTTP ${r.status}`);   // 0＝连不上、逾时、没有 bot token
  return 'fail';
}

// 各 action 的参数形状（不连网，查身份之前）；不合格回 null。subscribe 这里只查形状，深层检查在 psSubWhy
function psArgs(action: string, input: Record<string, any>): PsArgs | null {
  const { topic = PS_TOPIC } = input;
  if (topic !== PS_TOPIC && topic !== PS_AUTO) return null;
  const none: PsArgs = { auto: topic === PS_AUTO, endpoint: null, p256dh: '', auth: '', channel: '', telegram: false };
  switch (action) {
    case 'status': {
      const ep = input.endpoint;
      if (ep === undefined || ep === null) return none;
      return psEndpointOk(ep) ? { ...none, endpoint: ep } : null;
    }
    case 'test': {
      const { endpoint: ep = null, telegram = false } = input;
      if (typeof telegram !== 'boolean' || (ep === null ? !telegram : !psEndpointOk(ep))) return null;
      return { ...none, endpoint: ep, telegram };
    }
    case 'unsubscribe':
      return psEndpointOk(input.endpoint) ? { ...none, endpoint: input.endpoint } : null;
    case 'set-channel':
      if (input.topic === undefined || typeof input.channel !== 'string' || !PS_CHANNELS.includes(input.channel)) return null;
      return { ...none, channel: input.channel };
    case 'subscribe': {
      const ep = input.endpoint;
      const keys = input.keys;
      if (typeof ep !== 'string' || !psIsObj(keys) || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null;
      return { ...none, endpoint: ep, p256dh: keys.p256dh, auth: keys.auth };
    }
  }
  return null;
}

// subscribe 的深层检查（查身份之后、叫 rpc 之前），照顺序：主机白名单 → 标准写法 → 金钥格式 → 试加密一次。
// 回 null＝合格；不然回是哪一关（固定文字，给日志用）。
//   标准写法：表用原字串去重，大写主机、带 :443 这种变体会变成两列、同一台收两则；
//   试加密：p256dh 格式对、但点不在曲线上的订阅存进去后每次推送都失败（回 0）、永远删不掉
async function psSubWhy(endpoint: string, p256dh: string, auth: string): Promise<string | null> {
  if (!pushHostOk(endpoint)) return '主机不合格';
  if (!psCanonical(endpoint)) return '不是标准写法';
  if (!pushKeysOk(p256dh, auth)) return '金钥格式';
  try {
    await pushEncrypt(new Uint8Array(0), p256dh, auth);
  } catch {
    return '试加密';
  }
  return null;
}

// 标准写法：new URL 解析后一字不差，而且没有 # 片段（送出时片段会被拿掉，带不带都是同一台）。
// 空片段（结尾只有 #）解析后 hash 也是空字串、网址里还留着 #，所以两样都看。
// 空的查询字串（结尾只有 ?）也挡：解析后 search 是空字串、原字串里却有 ?（跟没有 ? 的是同一台）；
// 不用「结尾是 ?」判断：查询内容本身可以以 ? 结尾（?token=a?）。
// 有内容的查询字串不挡（Windows 的推送网址带 ?token=）；任意查询字串的变体（例如 /Qx?a=1）没挡：
// Windows 要留 ?token=，要完全挡得按主机定规则，不值得
function psCanonical(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.href === endpoint && u.hash === '' && !endpoint.includes('#') && !(u.search === '' && endpoint.includes('?'));
  } catch {
    return false;
  }
}

// svc_push_status 的回传：{ channel: null／三种之一, tg: boolean, device: 三种之一, subs: 非负整数 }
function psStatusOk(s: unknown): boolean {
  return psIsObj(s) && (s.channel === null || PS_CHANNELS.includes(s.channel)) && typeof s.tg === 'boolean'
    && PS_DEVICES.includes(s.device) && Number.isInteger(s.subs) && s.subs >= 0;
}

// svc_push_sub_get 的回传：{ id: uuid, endpoint, p256dh, auth }（字串）
function psSubOk(s: unknown): boolean {
  return psIsObj(s) && typeof s.id === 'string' && PS_UUID_RE.test(s.id)
    && typeof s.endpoint === 'string' && typeof s.p256dh === 'string' && typeof s.auth === 'string';
}

function psRealDeps(): PsDeps {
  const D = (globalThis as any).Deno;
  return { env: (k) => D.env.get(k), fetch: (input: any, init?: any) => fetch(input, init) };
}

if ((globalThis as any).Deno) (globalThis as any).Deno.serve((req: Request) => psHandle(req, psRealDeps()));
