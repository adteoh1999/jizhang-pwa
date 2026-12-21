// 第二批 Task 1：_shared/push.ts（网页推送共用：VAPID、aes128gcm 加密、送出、主机白名单）。
// 原始档与打包档都跑（打包档：在系统暂存区建一个只 import push.ts 的假函数，照 scripts/build-functions.mjs 打包后载入）。
// fetch 一律是这档自己写的推送专用假 fetch（body 是 Uint8Array，共用 helper 的 fakeFetch 会 JSON.parse 收不了）；
// 没设定的网址丢错，绝不连网。VAPID 金钥在测试里用 crypto.subtle.generateKey 临时产生。
// RFC 8291 的例子是公开的标准例子（不是我们的金钥），抄成常数；测试执行时不读任何 docs／.superpowers 的档。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createECDH, createDecipheriv, hkdfSync, createPublicKey, verify as nodeVerify } from 'node:crypto';
import { bundle, SHARED_IMPORT_FORBIDDEN } from '../scripts/build-functions.mjs';
import * as CONFIG from '../js/config.js';

// ---- RFC 8291 例子（公开标准例子） ----
// 手机端（user agent）金钥与 auth：出处 WebKit Tools/TestWebKitAPI/Tests/WebCore/PushMessageCrypto.cpp:53-55（RFC 8291 第 5 节的值）
const UA_PUB = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const UA_PRIV = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
const UA_AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
// RFC 密文（明文 watermelon）：出处 PushMessageCrypto.cpp:67
const RFC_WATERMELON = 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';
const WATERMELON = 'When I grow up, I want to be a watermelon';
// 带 padding（明文 foobar）：出处 PushMessageCrypto.cpp:78
const RFC_FOOBAR = 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_DkNRXA6CYFiG805FVNqPbr9v9EW9lfwpny0c';
// padding 不对（一定要解不出来）：出处 PushMessageCrypto.cpp:89
const RFC_BADPAD = 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_DkNRXA6CbFiG80zK6Bf1IRIL9ovjHp7iLjCw';
// 空明文：出处 PushMessageCrypto.cpp:98
const RFC_EMPTY = 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A-nWA9JFLVeQ32ERULH8YEUcA';
// RFC 例子的服务器端临时私钥（计划「已查证」第 6 点；下面的逐字测试会再核一次：由它算出的公钥＝RFC 密文表头第 21–85 byte）
const AS_PRIV = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';

// ---- 假资料 ----
const EP1 = 'https://web.push.apple.com/QFAKE-sub-1';
const EP2 = 'https://web.push.apple.com/QFAKE-sub-2';
const EP_FCM = 'https://fcm.googleapis.com/fcm/send/QFAKE-sub-3';
const NOW_SEC = 1_800_000_000;   // 随便一个固定的秒数
const PAYLOAD = '{"web_push":8030,"notification":{"title":"测试标题","body":"测试内文 Fake Card","navigate":"https://jizhang.adteoh.com/?tab=cards","lang":"zh-CN","tag":"t"}}';

const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const unb64 = (s) => Buffer.from(s, 'base64url');
const enc = (s) => new TextEncoder().encode(s);

// ---- 介面名字（Task 3、4 会用，一个字都不能改） ----
const NAMES = [
  'PUSH_VAPID_PUBLIC', 'PUSH_SUBJECT', 'PUSH_HOSTS', 'PUSH_MAX_PAYLOAD',
  'pushB64u', 'pushB64uBytes', 'pushHostOk', 'pushKeysOk', 'pushVapidLoad', 'pushJwt',
  'pushEncrypt', 'pushSend', 'pushResult', 'pushDeclarative',
];
const SRC_PATH = new URL('../supabase/functions/_shared/push.ts', import.meta.url);

// 原始档＋打包档：打包档是把 push.ts 复制进系统暂存区的假函数资料夹，用正式的 bundle() 打包，载入后马上删掉暂存资料夹
async function loadPushBoth() {
  const raw = await import(SRC_PATH.href);
  const dir = mkdtempSync(join(tmpdir(), 'push-shared-'));
  try {
    mkdirSync(join(dir, '_shared'));
    mkdirSync(join(dir, 'push-probe'));
    writeFileSync(join(dir, '_shared', 'push.ts'), readFileSync(SRC_PATH, 'utf8'));
    writeFileSync(join(dir, 'push-probe', 'index.ts'), `import { ${NAMES.join(', ')} } from '../_shared/push.ts';\n`);
    const out = join(dir, 'push-probe.ts');
    writeFileSync(out, bundle(dir, 'push-probe') + '\n');
    return [['原始档', raw], ['打包档', await import(pathToFileURL(out).href)]];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 解密小工具（只用 node:crypto，不 import push.ts 的任何东西） ----
// 检查 rs＝4096、idlen＝65、单一记录；去掉尾端 0x00 后最后一个 byte 一定是 0x02（不对就丢错）
function wpDecrypt(body, uaPrivB64u = UA_PRIV, authB64u = UA_AUTH) {
  const buf = Buffer.from(body);
  if (buf.length < 86 + 17) throw new Error('太短');
  const salt = buf.subarray(0, 16);
  const rs = buf.readUInt32BE(16);
  const idlen = buf[20];
  if (rs !== 4096) throw new Error('rs 不是 4096');
  if (idlen !== 65) throw new Error('idlen 不是 65');
  const asPub = buf.subarray(21, 86);
  const ct = buf.subarray(86);
  if (ct.length > rs) throw new Error('不是单一记录');
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(unb64(uaPrivB64u));
  const uaPub = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(asPub);
  const zero = Buffer.from([0]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, unb64(authB64u), Buffer.concat([Buffer.from('WebPush: info'), zero, uaPub, asPub]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm'), zero]), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: nonce'), zero]), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const padded = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let end = padded.length;
  while (end > 0 && padded[end - 1] === 0) end--;
  if (end === 0 || padded[end - 1] !== 2) throw new Error('padding 不对');
  return padded.subarray(0, end - 1).toString('utf8');
}

// ---- 测试用 VAPID 金钥（临时产生） ----
async function newVapid() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const pub = b64(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
  return { d: jwk.d, pub, x: jwk.x, y: jwk.y };
}
const V = await newVapid();
const V2 = await newVapid();

// 用 node:crypto 验 ES256 签章（签章是 64 bytes 的 r‖s）
function es256Ok(vapid, data, sig) {
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: vapid.x, y: vapid.y }, format: 'jwk' });
  return nodeVerify('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig));
}

// ---- 推送专用假 fetch ----
// 只认 known 里的网址（逐字），其他一律丢错；记下每次的 url、init
function pushFetch(handler = () => new Response(null, { status: 201 }), known = [EP1, EP2, EP_FCM]) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (!known.includes(String(url))) throw new Error('没有设定的网址：' + String(url).slice(0, 40));
    return handler(String(url), init);
  };
  f.calls = calls;
  return f;
}
// 一直不回、只靠 signal 中断；另开 1 秒保底计时器撑住事件循环（Node 的 AbortSignal.timeout 计时器不撑），到了就以「逾时没触发」reject
const hangPush = (url, init) => new Promise((_, reject) => {
  const keep = setTimeout(() => reject(new Error('测试：逾时没触发')), 1000);
  init.signal?.addEventListener('abort', () => { clearTimeout(keep); reject(init.signal.reason); });
});

// 拆 Authorization：vapid t=<jwt>, k=<公钥>
function authOf(call) {
  const a = new Headers(call.init.headers).get('authorization') ?? '';
  const m = a.match(/^vapid t=([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+), k=([A-Za-z0-9_-]+)$/);
  assert.ok(m, 'Authorization 格式不对（开头）：' + a.slice(0, 12));
  return {
    raw: a, k: m[4], data: `${m[1]}.${m[2]}`, sig: unb64(m[3]),
    head: unb64(m[1]).toString('utf8'), claims: JSON.parse(unb64(m[2]).toString('utf8')),
  };
}

const sub = (endpoint = EP1, p256dh = UA_PUB, auth = UA_AUTH) => ({ endpoint, p256dh, auth });
const opts = (o = {}) => ({ ttl: 600, urgency: 'high', timeoutMs: 5000, nowSec: NOW_SEC, jwts: new Map(), ...o });

// ================= 只跑一次的 =================

test('解密小工具：RFC 密文＝watermelon、带 padding＝foobar、空明文＝空字串、padding 不对一定丢错', () => {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(unb64(UA_PRIV));
  assert.equal(b64(ecdh.getPublicKey()), UA_PUB, '手机端私钥算出的公钥＝例子的公钥');
  assert.equal(wpDecrypt(unb64(RFC_WATERMELON)), WATERMELON);
  assert.equal(wpDecrypt(unb64(RFC_FOOBAR)), 'foobar');
  assert.equal(wpDecrypt(unb64(RFC_EMPTY)), '');
  assert.throws(() => wpDecrypt(unb64(RFC_BADPAD)), /padding 不对/);
});

test('原始码：顶层名字一律 push／Push／PUSH_ 开头；不 import 任何档；没有任何日志（console）', () => {
  const src = readFileSync(SRC_PATH, 'utf8');
  const re = /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|type|interface|class|enum)\s+([A-Za-z_$][\w$]*)/gm;
  const names = [...src.matchAll(re)].map((m) => m[1]);
  for (const n of [...NAMES, 'PushVapid', 'PushTarget', 'PushOpts']) assert.ok(names.includes(n), '少了顶层名字 ' + n);
  assert.deepEqual(names.filter((n) => !/^(push|Push|PUSH_)/.test(n)), []);
  assert.equal(SHARED_IMPORT_FORBIDDEN.test(src), false, '不能 import 别档');
  assert.doesNotMatch(src, /console/);
});

// ================= 原始档、打包档都跑 =================

for (const [label, P] of await loadPushBoth()) {
  test(`${label}：常数逐字；介面名字都在`, () => {
    assert.equal(P.PUSH_SUBJECT, 'https://jizhang.adteoh.com');
    assert.deepEqual(P.PUSH_HOSTS, ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com']);
    assert.equal(P.PUSH_MAX_PAYLOAD, 3000);
    for (const n of NAMES.filter((x) => /^push/.test(x))) assert.equal(typeof P[n], 'function', n);
  });

  test(`${label}：PUSH_VAPID_PUBLIC 跟 js/config.js 的 VAPID_PUBLIC_KEY 一样，而且是空字串、或 87 字 base64url 解出 65 bytes 第一个是 0x04`, () => {
    assert.equal(typeof CONFIG.VAPID_PUBLIC_KEY, 'string', 'config.js 要有 VAPID_PUBLIC_KEY');
    assert.equal(typeof P.PUSH_VAPID_PUBLIC, 'string');
    assert.equal(P.PUSH_VAPID_PUBLIC, CONFIG.VAPID_PUBLIC_KEY);
    if (P.PUSH_VAPID_PUBLIC !== '') {
      assert.match(P.PUSH_VAPID_PUBLIC, /^[A-Za-z0-9_-]{87}$/);
      const k = unb64(P.PUSH_VAPID_PUBLIC);
      assert.equal(k.length, 65);
      assert.equal(k[0], 4);
    }
  });

  // 上面那条准许空字串（金钥产生前的样子），两处一起被改回空的它照样绿、推送会静静变成「开不了」→ 另外锁「已经填好」。
  // 第一个 byte 固定是 0x04，所以头两个字一定是 B 加 A–P 其中一个
  test(`${label}：推送公钥已经填好（config.js 与 push.ts 都不是空字串，87 字、B 开头）`, () => {
    assert.match(P.PUSH_VAPID_PUBLIC, /^B[A-P][A-Za-z0-9_-]{85}$/);
    assert.match(CONFIG.VAPID_PUBLIC_KEY, /^B[A-P][A-Za-z0-9_-]{85}$/);
  });

  test(`${label}：pushB64u／pushB64uBytes 来回一样；只收 [A-Za-z0-9_-]、不收 =、长度不合法、非字串`, () => {
    for (let n = 0; n <= 70; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n * 11) % 256);
      const s = P.pushB64u(bytes);
      assert.equal(s, b64(bytes), `长度 ${n}`);
      assert.deepEqual(P.pushB64uBytes(s), bytes, `长度 ${n}`);
    }
    assert.equal(P.pushB64u(new Uint8Array([0xfb, 0xff])), '-_8');
    assert.deepEqual(P.pushB64uBytes('-_8'), new Uint8Array([0xfb, 0xff]));
    for (const bad of ['-_8=', 'AAA=', '+_8', '/_8', 'ab c', 'abcde', 'ab\n', null, undefined, 123, {}, new Uint8Array(3)]) {
      assert.equal(P.pushB64uBytes(bad), null, String(bad));
    }
  });

  test(`${label}：pushEncrypt（RFC 8291 例子逐字）：注入 salt＝RFC 密文前 16 bytes、服务器金钥＝临时私钥＋表头里的公钥 → 每个 byte 一样`, async () => {
    const rfc = unb64(RFC_WATERMELON);
    const asPub = rfc.subarray(21, 86);
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(unb64(AS_PRIV));
    assert.equal(Buffer.compare(ecdh.getPublicKey(), asPub), 0, '临时私钥算出的公钥＝RFC 表头里的公钥');
    const ecdhAlg = { name: 'ECDH', namedCurve: 'P-256' };
    const privateKey = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: AS_PRIV, x: b64(asPub.subarray(1, 33)), y: b64(asPub.subarray(33, 65)) }, ecdhAlg, true, ['deriveBits']);
    const publicKey = await crypto.subtle.importKey('raw', new Uint8Array(asPub), ecdhAlg, true, []);
    const out = await P.pushEncrypt(enc(WATERMELON), UA_PUB, UA_AUTH, { salt: new Uint8Array(rfc.subarray(0, 16)), keys: { privateKey, publicKey } });
    assert.ok(out instanceof Uint8Array);
    assert.equal(out.length, rfc.length);
    assert.equal(b64(out), RFC_WATERMELON);
  });

  test(`${label}：pushEncrypt 不注入：每次 salt 与服务器公钥都不同，用 RFC 手机端金钥解得开、等于原文`, async () => {
    const a = Buffer.from(await P.pushEncrypt(enc(PAYLOAD), UA_PUB, UA_AUTH));
    const b = Buffer.from(await P.pushEncrypt(enc(PAYLOAD), UA_PUB, UA_AUTH));
    assert.notEqual(Buffer.compare(a.subarray(0, 16), b.subarray(0, 16)), 0, 'salt 要不同');
    assert.notEqual(Buffer.compare(a.subarray(21, 86), b.subarray(21, 86)), 0, '服务器公钥要不同');
    for (const x of [a, b]) {
      assert.equal(x[21], 4, '服务器公钥是未压缩点');
      assert.equal(x.length, 86 + Buffer.byteLength(PAYLOAD) + 17);
      assert.equal(wpDecrypt(x), PAYLOAD);
    }
  });

  test(`${label}：pushEncrypt：明文 3993 bytes 可以（整个 4096 bytes、解得开），3994 bytes 丢错`, async () => {
    const ok = await P.pushEncrypt(new Uint8Array(3993).fill(0x61), UA_PUB, UA_AUTH);
    assert.equal(ok.length, 4096);
    assert.equal(wpDecrypt(ok), 'a'.repeat(3993));
    await assert.rejects(P.pushEncrypt(new Uint8Array(3994).fill(0x61), UA_PUB, UA_AUTH));
  });

  test(`${label}：pushVapidLoad：对的 d＋pub → 物件；d 跟 pub 不配、d 长度不对、d 不是合法私钥、pub 空字串、pub 不是 0x04 开头 → null`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    assert.ok(v, '对的金钥要载得进来');
    assert.equal(v.pub, V.pub);
    assert.equal(v.key.type, 'private');
    assert.equal(v.key.algorithm.name, 'ECDSA');
    const pub05 = unb64(V.pub);
    pub05[0] = 5;
    const cases = {
      'd 跟 pub 不配': [V.d, V2.pub],
      'd 少一字': [V.d.slice(0, 42), V.pub],
      'd 多一字': [V.d + 'A', V.pub],
      'd 是 undefined': [undefined, V.pub],
      'd 空字串': ['', V.pub],
      'd 带 =': [V.d.slice(0, 42) + '=', V.pub],
      'd 超过曲线的阶': ['_'.repeat(43), V.pub],
      'pub 空字串': [V.d, ''],
      'pub 不是 0x04 开头': [V.d, b64(pub05)],
      'pub 少一个 byte': [V.d, b64(unb64(V.pub).subarray(0, 64))],
    };
    for (const [what, [d, pub]] of Object.entries(cases)) assert.equal(await P.pushVapidLoad(d, pub), null, what);
  });

  // Node 汇入 JWK 时自己会核对 d 跟 x、y 配不配（上一条的「不配」在汇入就丢错），测不到自我检查；
  // 执行环境（Deno）不一定核对，所以这里暂时把 JWK 汇入换成另一组私钥，模拟「汇入成功但跟 pub 不配」
  test(`${label}：pushVapidLoad：汇入的私钥跟 pub 不配（模拟执行环境汇入 JWK 时不核对 x、y）→ 自我检查挡下、回 null`, async () => {
    const subtle = crypto.subtle;
    const orig = subtle.importKey;
    let swapped = 0;
    subtle.importKey = function (format, data, ...rest) {
      if (format === 'jwk') {
        swapped++;
        return orig.call(subtle, format, { kty: 'EC', crv: 'P-256', d: V2.d, x: V2.x, y: V2.y }, ...rest);
      }
      return orig.call(subtle, format, data, ...rest);
    };
    try {
      assert.equal(await P.pushVapidLoad(V.d, V.pub), null);
      assert.equal(swapped, 1, '有走到 JWK 汇入');
    } finally {
      delete subtle.importKey;
    }
    assert.equal(subtle.importKey, orig, '已还原');
    assert.ok(await P.pushVapidLoad(V.d, V.pub), '对照：还原后同一组金钥载得进来');
  });

  test(`${label}：pushJwt：三段 base64url；header 与 claims 逐字（exp＝nowSec+43200、sub 是网站网址）；用 node:crypto 以公钥 ES256 验得过`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const jwt = await P.pushJwt(v, 'https://web.push.apple.com', NOW_SEC);
    const parts = jwt.split('.');
    assert.equal(parts.length, 3);
    for (const p of parts) assert.match(p, /^[A-Za-z0-9_-]+$/);
    assert.equal(unb64(parts[0]).toString('utf8'), '{"typ":"JWT","alg":"ES256"}');
    assert.equal(unb64(parts[1]).toString('utf8'), `{"aud":"https://web.push.apple.com","exp":${NOW_SEC + 43200},"sub":"https://jizhang.adteoh.com"}`);
    const sig = unb64(parts[2]);
    assert.equal(sig.length, 64);
    assert.equal(es256Ok(V, `${parts[0]}.${parts[1]}`, sig), true);
    assert.equal(es256Ok(V2, `${parts[0]}.${parts[1]}`, sig), false, '对照：别的公钥验不过');
  });

  test(`${label}：pushHostOk 通过：四家推送服务的子网域、:443`, () => {
    const long = 'https://web.push.apple.com/' + 'Q'.repeat(1024 - 27);
    assert.equal(long.length, 1024);
    for (const u of [
      'https://web.push.apple.com/Qx',
      'https://fcm.googleapis.com/fcm/send/x',
      'https://updates.push.services.mozilla.com/wpush/v2/x',
      'https://wns2-par02p.notify.windows.com/w/?token=x',
      'https://web.push.apple.com:443/x',
      long,
    ]) assert.equal(P.pushHostOk(u), true, u.slice(0, 60));
  });

  test(`${label}：pushHostOk 不通过：http、外站、名单网域接在后面、没有点的相似网域、尾巴带点、帐密、别的埠、IP、超过 1024 字、非字串`, () => {
    const long = 'https://web.push.apple.com/' + 'Q'.repeat(1025 - 27);
    assert.equal(long.length, 1025);
    for (const u of [
      'http://web.push.apple.com/x',
      'https://evil.com/x',
      'https://push.apple.com.evil.com/x',
      'https://evilpush.apple.com/x',
      'https://push.apple.com./x',
      'https://u:p@web.push.apple.com/x',
      'https://u@web.push.apple.com/x',
      'https://web.push.apple.com:8443/x',
      'https://17.0.0.1/x',
      'https://[::1]/x',
      'not a url',
      '',
      long,
      null, undefined, 123, {}, ['https://web.push.apple.com/x'],
    ]) assert.equal(P.pushHostOk(u), false, String(u).slice(0, 60));
  });

  test(`${label}：pushKeysOk：RFC 那组通过；p256dh 少一字、第一 byte 不是 04、auth 15 bytes、带 =、带 + 或 /、非字串都不通过`, () => {
    assert.equal(P.pushKeysOk(UA_PUB, UA_AUTH), true);
    const k05 = unb64(UA_PUB);
    k05[0] = 5;
    const cases = [
      [UA_PUB.slice(0, 86), UA_AUTH],
      [b64(k05), UA_AUTH],
      [UA_PUB, b64(unb64(UA_AUTH).subarray(0, 15))],
      [UA_PUB + '=', UA_AUTH],
      [UA_PUB, UA_AUTH + '=='],
      [UA_PUB.replace('-', '+'), UA_AUTH],
      [UA_PUB, UA_AUTH.replace('_', '/')],
      [null, UA_AUTH],
      [UA_PUB, undefined],
      [unb64(UA_PUB), unb64(UA_AUTH)],
    ];
    for (const [k, a] of cases) assert.equal(P.pushKeysOk(k, a), false, `${String(k).slice(0, 10)} / ${String(a).slice(0, 10)}`);
  });

  test(`${label}：pushSend：POST 到订阅网址，header 逐个比、redirect manual、有 signal，body 是 Uint8Array 且解得开；回状态码`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const f = pushFetch();
    const st = await P.pushSend(f, sub(), PAYLOAD, v, opts());
    assert.equal(st, 201);
    assert.equal(f.calls.length, 1);
    const [c] = f.calls;
    assert.equal(c.url, EP1);
    assert.equal(c.init.method, 'POST');
    assert.equal(c.init.redirect, 'manual');
    assert.ok(c.init.signal instanceof AbortSignal);
    const h = [...new Headers(c.init.headers).entries()].filter(([k]) => k !== 'authorization');
    assert.deepEqual(h.sort(), [
      ['content-encoding', 'aes128gcm'],
      ['content-type', 'application/octet-stream'],
      ['ttl', '600'],
      ['urgency', 'high'],
    ]);
    const a = authOf(c);
    assert.equal(a.k, V.pub);
    assert.equal(a.head, '{"typ":"JWT","alg":"ES256"}');
    assert.deepEqual(a.claims, { aud: 'https://web.push.apple.com', exp: NOW_SEC + 43200, sub: 'https://jizhang.adteoh.com' });
    assert.equal(es256Ok(V, a.data, a.sig), true);
    assert.ok(c.init.body instanceof Uint8Array, 'body 要是 Uint8Array');
    assert.equal(wpDecrypt(c.init.body), PAYLOAD);
    // 另一组参数（TTL、Urgency 照传）
    const f2 = pushFetch();
    await P.pushSend(f2, sub(), PAYLOAD, v, opts({ ttl: 21600, urgency: 'normal' }));
    const h2 = new Headers(f2.calls[0].init.headers);
    assert.equal(h2.get('ttl'), '21600');
    assert.equal(h2.get('urgency'), 'normal');
  });

  test(`${label}：pushSend：fetch 的网址用解析后的 href（大写主机、:443 会被正规化）`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const f = pushFetch();
    const st = await P.pushSend(f, sub('https://WEB.push.apple.com:443/QFAKE-sub-1'), PAYLOAD, v, opts());
    assert.equal(st, 201);
    assert.deepEqual(f.calls.map((c) => c.url), [EP1]);
    assert.equal(authOf(f.calls[0]).claims.aud, 'https://web.push.apple.com');
  });

  test(`${label}：pushSend：同来源第二个订阅不重签 JWT（Authorization 一样）；不同来源另签、aud 是那个来源；Map 照来源存`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const f = pushFetch();
    const jwts = new Map();
    for (const ep of [EP1, EP2, EP_FCM]) assert.equal(await P.pushSend(f, sub(ep), PAYLOAD, v, opts({ jwts })), 201);
    const [a1, a2, a3] = f.calls.map(authOf);
    assert.equal(a2.raw, a1.raw);
    assert.notEqual(a3.raw, a1.raw);
    assert.equal(a3.claims.aud, 'https://fcm.googleapis.com');
    assert.deepEqual([...jwts.keys()].sort(), ['https://fcm.googleapis.com', 'https://web.push.apple.com']);
    assert.equal(jwts.get('https://web.push.apple.com').exp, NOW_SEC + 43200);
    assert.equal(`vapid t=${jwts.get('https://web.push.apple.com').jwt}, k=${V.pub}`, a1.raw);
  });

  test(`${label}：pushSend：同一个 Map、JWT 还剩 3601 秒 → 不重签（Authorization 一样）`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const f = pushFetch();
    const jwts = new Map();
    await P.pushSend(f, sub(EP1), PAYLOAD, v, opts({ jwts }));
    await P.pushSend(f, sub(EP2), PAYLOAD, v, opts({ jwts, nowSec: NOW_SEC + 43200 - 3601 }));
    const [a1, a2] = f.calls.map(authOf);
    assert.equal(a2.raw, a1.raw);
    assert.equal(jwts.get('https://web.push.apple.com').exp, NOW_SEC + 43200);
  });

  test(`${label}：pushSend：同一个 Map、JWT 只剩 3600 秒 → 重签（Authorization 不同、新 exp 存回 Map）`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const f = pushFetch();
    const jwts = new Map();
    await P.pushSend(f, sub(EP1), PAYLOAD, v, opts({ jwts }));
    const later = NOW_SEC + 39600;
    await P.pushSend(f, sub(EP2), PAYLOAD, v, opts({ jwts, nowSec: later }));
    const [a1, a2] = f.calls.map(authOf);
    assert.notEqual(a2.raw, a1.raw);
    assert.equal(a2.claims.exp, later + 43200);
    assert.equal(es256Ok(V, a2.data, a2.sig), true);
    assert.equal(jwts.get('https://web.push.apple.com').exp, later + 43200);
    assert.equal(`vapid t=${jwts.get('https://web.push.apple.com').jwt}, k=${V.pub}`, a2.raw);
  });

  test(`${label}：pushSend：主机不合格、金钥格式坏、加密失败（点不在曲线上）、内容太长、订阅不是物件 → 回 0、fetch 0 次`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const offCurve = b64(Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]));
    assert.equal(P.pushKeysOk(offCurve, UA_AUTH), true, '对照：格式是对的（只有加密那步会失败）');
    const cases = {
      'http': [sub('http://web.push.apple.com/QFAKE-sub-1'), PAYLOAD],
      '外站': [sub('https://evil.com/QFAKE'), PAYLOAD],
      '没有点的相似网域': [sub('https://evilpush.apple.com/QFAKE'), PAYLOAD],
      'p256dh 少一字': [sub(EP1, UA_PUB.slice(0, 86)), PAYLOAD],
      'auth 坏': [sub(EP1, UA_PUB, 'x'), PAYLOAD],
      '点不在曲线上': [sub(EP1, offCurve), PAYLOAD],
      '内容 3994 bytes': [sub(), 'a'.repeat(3994)],
      '订阅是 null': [null, PAYLOAD],
    };
    for (const [what, [t, payload]] of Object.entries(cases)) {
      const f = pushFetch();
      assert.equal(await P.pushSend(f, t, payload, v, opts()), 0, what);
      assert.equal(f.calls.length, 0, what + '：不能叫 fetch');
    }
    // 对照：3993 bytes 送得出去
    const f = pushFetch();
    assert.equal(await P.pushSend(f, sub(), 'a'.repeat(3993), v, opts()), 201);
    assert.equal(f.calls[0].init.body.length, 4096);
  });

  test(`${label}：pushSend：fetch 丢错（连不上） → 回 0`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const f = pushFetch(() => { throw new TypeError('fetch failed'); });
    assert.equal(await P.pushSend(f, sub(), PAYLOAD, v, opts()), 0);
    assert.equal(f.calls.length, 1);
  });

  test(`${label}：pushSend：逾时（timeoutMs 50、对方一直不回）→ 1 秒内回 0、signal 被中断`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const f = pushFetch(hangPush);
    const t0 = Date.now();
    const st = await P.pushSend(f, sub(), PAYLOAD, v, opts({ timeoutMs: 50 }));
    const ms = Date.now() - t0;
    assert.equal(st, 0);
    assert.ok(ms < 1000, `花了 ${ms}ms`);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].init.signal.aborted, true);
  });

  test(`${label}：pushSend：回 302／404／410／413／500 → 照回状态码（不跟着跳），pushResult 照算`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    for (const [status, want] of [[302, 'fail'], [404, 'gone'], [410, 'gone'], [413, 'fail'], [500, 'fail']]) {
      const f = pushFetch(() => new Response(null, { status, headers: status === 302 ? { Location: 'https://evil.com/x' } : {} }));
      const st = await P.pushSend(f, sub(), PAYLOAD, v, opts());
      assert.equal(st, status);
      assert.equal(P.pushResult(st), want, String(status));
      assert.equal(f.calls.length, 1);
      assert.equal(f.calls[0].init.redirect, 'manual');
    }
  });

  test(`${label}：pushResult：2xx → ok；404、410 → gone；0、3xx、其他 → fail`, () => {
    for (const s of [200, 201, 202, 204, 299]) assert.equal(P.pushResult(s), 'ok', String(s));
    for (const s of [404, 410]) assert.equal(P.pushResult(s), 'gone', String(s));
    for (const s of [0, 199, 300, 302, 400, 401, 403, 413, 429, 500, 503]) assert.equal(P.pushResult(s), 'fail', String(s));
  });

  test(`${label}：pushDeclarative：逐字等于声明式推送 JSON（web_push 8030、lang zh-CN）`, () => {
    assert.equal(
      P.pushDeclarative('卡包提醒', '第一行\n第二行 "引号"', 'https://jizhang.adteoh.com/?tab=cards', 'card-remind'),
      '{"web_push":8030,"notification":{"title":"卡包提醒","body":"第一行\\n第二行 \\"引号\\"","navigate":"https://jizhang.adteoh.com/?tab=cards","lang":"zh-CN","tag":"card-remind"}}',
    );
  });

  // ---- 审核修正（S1–S4） ----
  test(`${label}：pushJwt：nowSec 带小数 → claims 的 exp 取整（floor(nowSec)＋43200）`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const jwt = await P.pushJwt(v, 'https://web.push.apple.com', 1000.7);
    assert.equal(unb64(jwt.split('.')[1]).toString('utf8'), '{"aud":"https://web.push.apple.com","exp":44200,"sub":"https://jizhang.adteoh.com"}');
  });

  test(`${label}：pushSend：nowSec 带小数 → JWT 与 Map 存的 exp 都是整数；重用门槛照取整后的秒数算`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    const f = pushFetch();
    const jwts = new Map();
    assert.equal(await P.pushSend(f, sub(EP1), PAYLOAD, v, opts({ jwts, nowSec: NOW_SEC + 0.7 })), 201);
    assert.equal(jwts.get('https://web.push.apple.com').exp, NOW_SEC + 43200);
    // 取整后剩 3601 秒 → 重用；剩 3600 秒 → 重签，新 exp 也是整数
    await P.pushSend(f, sub(EP2), PAYLOAD, v, opts({ jwts, nowSec: NOW_SEC + 39599.9 }));
    await P.pushSend(f, sub(EP1), PAYLOAD, v, opts({ jwts, nowSec: NOW_SEC + 39600.2 }));
    const [a1, a2, a3] = f.calls.map(authOf);
    assert.equal(a1.claims.exp, NOW_SEC + 43200);
    assert.equal(a2.raw, a1.raw);
    assert.notEqual(a3.raw, a1.raw);
    assert.equal(a3.claims.exp, NOW_SEC + 39600 + 43200);
    assert.equal(jwts.get('https://web.push.apple.com').exp, NOW_SEC + 39600 + 43200);
  });

  test(`${label}：pushHostOk 不通过：hostname 以「.」开头、或含连续的「..」（这两个网址 new URL 解析得了）`, () => {
    for (const u of ['https://.push.apple.com/x', 'https://a..push.apple.com/x']) {
      assert.ok(new URL(u).hostname.endsWith('.push.apple.com'), '对照：解析得了，hostname 以 .push.apple.com 结尾');
      assert.equal(P.pushHostOk(u), false, u);
    }
    assert.equal(P.pushHostOk('https://a.web.push.apple.com/x'), true, '对照：正常的多层子网域照样通过');
  });

  test(`${label}：pushHostOk 绕过写法都不通过（反斜线、帐密冒充、%2e、名单网域放在路径／查询／片段、接在后面、全形句号）；全大写的正常网址通过`, () => {
    const fullStop = String.fromCodePoint(0x3002);
    for (const u of [
      'https://evil.com\\@web.push.apple.com/x',
      'https://web.push.apple.com:443@evil.com/x',
      'https://web.push.apple.com%2eevil.com/x',
      'https://evil.com/.push.apple.com',
      'https://evil.com?.push.apple.com',
      'https://evil.com#.push.apple.com',
      'https://web.push.apple.com.evil.com/x',
      `https://web.push.apple.com${fullStop}evil.com/x`,
    ]) assert.equal(P.pushHostOk(u), false, u);
    assert.equal(P.pushHostOk('https://WEB.PUSH.APPLE.COM/x'), true);
  });

  test(`${label}：pushSend：推送服务的回应带内容（201、410 带 JSON）→ 照回状态码（回应内容丢掉不影响结果）`, async () => {
    const v = await P.pushVapidLoad(V.d, V.pub);
    for (const status of [201, 410]) {
      const f = pushFetch(() => new Response('{"reason":"x"}', { status, headers: { 'Content-Type': 'application/json' } }));
      assert.equal(await P.pushSend(f, sub(), PAYLOAD, v, opts()), status);
      assert.equal(f.calls.length, 1);
    }
  });
}
