// Notifications Web Push (RFC 8030 / 8291 / 8292) sans dépendance : clés VAPID, chiffrement aes128gcm,
// envoi au service de push du navigateur (Apple, Google, Mozilla). Sur iPhone : app ajoutée à l'écran
// d'accueil (iOS 16.4 et plus) et notifications autorisées depuis l'app.

import crypto from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

/** Nouvelle paire de clés VAPID : { publicKey (point brut base64url), privateKey (JWK « d » base64url) }. */
export function vapidKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' });
  const priv = privateKey.export({ format: 'jwk' });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(pub.x), unb64u(pub.y)])), privateKey: priv.d };
}

function privateKeyObject({ publicKey, privateKey }) {
  const raw = unb64u(publicKey);
  return crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)), d: privateKey } });
}

/** Jeton VAPID (JWT ES256) pour l'origine du service de push. */
export function vapidAuth(endpoint, keys, subject = 'https://aurum-x4.vercel.app', now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: privateKeyObject(keys), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.publicKey}`;
}

/** Chiffre `payload` pour un abonnement { keys: { p256dh, auth } } (aes128gcm, un seul enregistrement). */
export function encrypt(payload, sub, { salt = crypto.randomBytes(16), ecdh = null } = {}) {
  const uaPub = unb64u(sub.keys.p256dh);
  const auth = unb64u(sub.keys.auth);
  const as = ecdh || crypto.createECDH('prime256v1');
  if (!ecdh) as.generateKeys();
  const asPub = as.getPublicKey();
  const shared = as.computeSecret(uaPub);
  const prkKey = hmac(auth, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, body]);
}

/**
 * Envoie une notification à chaque abonnement. Retourne { sent, gone: [endpoints expirés], errors }.
 * msg : { title, body, tag, url }
 */
export async function sendPush(subs, msg, keys, fetchImpl = globalThis.fetch) {
  const out = { sent: 0, gone: [], errors: [] };
  const payload = JSON.stringify(msg);
  await Promise.all(subs.map(async (sub) => {
    try {
      const r = await fetchImpl(sub.endpoint, {
        method: 'POST',
        headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '3600', Urgency: 'high', Authorization: vapidAuth(sub.endpoint, keys) },
        body: encrypt(payload, sub),
        signal: AbortSignal.timeout(8000),
      });
      if (r.status === 404 || r.status === 410) out.gone.push(sub.endpoint);
      else if (!r.ok) out.errors.push(`HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 80)}`);
      else out.sent++;
    } catch (e) {
      out.errors.push(e.message);
    }
  }));
  return out;
}

/** Abonnement valide venant du navigateur (https, clés présentes). */
export function cleanSub(s) {
  if (!s || typeof s !== 'object') return null;
  let u;
  try { u = new URL(s.endpoint); } catch { return null; }
  if (u.protocol !== 'https:' || !s.keys?.p256dh || !s.keys?.auth) return null;
  if (unb64u(s.keys.p256dh).length !== 65 || unb64u(s.keys.auth).length < 16) return null;
  return { endpoint: u.href, keys: { p256dh: String(s.keys.p256dh), auth: String(s.keys.auth) } };
}
