// 推送测试共用：手机端假金钥、解推送内容、临时 VAPID 金钥。
// 手机端金钥是 RFC 8291 第 5 节的公开例子（不是我们的）；wpDecrypt 跟 push-shared.test.js、card-remind.test.js 里那份一样。
import { createECDH, createDecipheriv, hkdfSync } from 'node:crypto';

export const UA_PUB = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const UA_PRIV = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
export const UA_AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';

export function wpDecrypt(body) {
  const buf = Buffer.from(body);
  if (buf.readUInt32BE(16) !== 4096 || buf[20] !== 65) throw new Error('表头不对');
  const salt = buf.subarray(0, 16);
  const asPub = buf.subarray(21, 86);
  const ct = buf.subarray(86);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(UA_PRIV, 'base64url'));
  const zero = Buffer.from([0]);
  const ikm = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(asPub), Buffer.from(UA_AUTH, 'base64url'),
    Buffer.concat([Buffer.from('WebPush: info'), zero, ecdh.getPublicKey(), asPub]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm'), zero]), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.concat([Buffer.from('Content-Encoding: nonce'), zero]), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const padded = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  if (padded[padded.length - 1] !== 2) throw new Error('padding 不对');
  return padded.subarray(0, padded.length - 1).toString('utf8');
}

export async function newVapid() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return { d: jwk.d, pub: Buffer.from(await crypto.subtle.exportKey('raw', kp.publicKey)).toString('base64url') };
}
