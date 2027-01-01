import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { vapidKeys, vapidAuth, encrypt, sendPush, cleanSub } from '../lib/push.js';
import { Calendar, KEEP_MS } from '../lib/calendar.js';
import { Bot } from '../lib/bot.js';
import { SimBroker } from '../lib/sim.js';

const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();

/** Côté navigateur : abonnement + déchiffrement RFC 8291 (pour vérifier le chiffrement du serveur). */
function browser() {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const sub = { endpoint: 'https://web.push.apple.com/QWERTY', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
  const decrypt = (buf) => {
    const salt = buf.subarray(0, 16); const idlen = buf[20]; const asPub = buf.subarray(21, 21 + idlen); const ct = buf.subarray(21 + idlen);
    const ikm = hmac(hmac(auth, ua.computeSecret(asPub)), Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub, Buffer.from([1])]));
    const prk = hmac(salt, ikm);
    const d = crypto.createDecipheriv('aes-128-gcm', hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
    d.setAuthTag(ct.subarray(ct.length - 16));
    const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    assert.equal(pt[pt.length - 1], 2, 'délimiteur du dernier enregistrement');
    return pt.subarray(0, -1).toString();
  };
  return { sub, decrypt };
}

test('Web Push : chiffrement lisible par le navigateur, jeton VAPID signé', async () => {
  const keys = vapidKeys();
  assert.equal(Buffer.from(keys.publicKey, 'base64url').length, 65);
  const { sub, decrypt } = browser();
  assert.equal(decrypt(encrypt('{"title":"CPI"}', sub)), '{"title":"CPI"}');

  const auth = vapidAuth(sub.endpoint, keys, 'https://aurum-x4.vercel.app', 1_800_000_000_000);
  const [, jwt, k] = auth.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [h, b, sig] = jwt.split('.');
  const claims = JSON.parse(Buffer.from(b, 'base64url'));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.exp, 1_800_000_000 + 12 * 3600);
  const raw = Buffer.from(keys.publicKey, 'base64url');
  const pub = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${b}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));

  // envoi : 201 remis, 410 abonnement expiré retiré
  const gone = { ...browser().sub, endpoint: 'https://fcm.googleapis.com/x' };
  const seen = [];
  const r = await sendPush([sub, gone], { title: 't' }, keys, async (url, o) => { seen.push(o.headers); return { ok: url === sub.endpoint, status: url === sub.endpoint ? 201 : 410, text: async () => '' }; });
  assert.deepEqual(r, { sent: 1, gone: [gone.endpoint], errors: [] });
  assert.equal(seen[0]['Content-Encoding'], 'aes128gcm');
  assert.equal(cleanSub({ endpoint: 'http://x', keys: sub.keys }), null);
  assert.equal(cleanSub({ endpoint: sub.endpoint, keys: {} }), null);
  assert.deepEqual(cleanSub(sub), sub);
});

test('calendrier : annonces passées gardées 48 h (même après le changement de semaine), puis effacées', async () => {
  const now = Date.UTC(2027, 0, 11, 12); // lundi
  const feeds = [
    [{ title: 'CPI y/y', country: 'USD', impact: 'High', date: new Date(now - 30 * 3600e3).toISOString(), forecast: '3.0%', previous: '2.9%' },
      { title: 'Old', country: 'USD', impact: 'High', date: new Date(now - 50 * 3600e3).toISOString() },
      { title: 'ECB', country: 'EUR', impact: 'High', date: new Date(now).toISOString() }],
    [{ title: 'Retail Sales m/m', country: 'USD', impact: 'High', date: new Date(now + 3600e3).toISOString() }], // nouvelle semaine
  ];
  let i = 0;
  const cal = new Calendar(async () => ({ ok: true, json: async () => feeds[i++] }));
  await cal.refresh(true, now);
  assert.deepEqual(cal.events.map((e) => e.title), ['CPI y/y']);
  await cal.refresh(true, now);
  assert.deepEqual(cal.recent(now).map((e) => e.title), ['CPI y/y', 'Retail Sales m/m']);
  await cal.refresh(false, now + 18 * 3600e3 + 1); // 48 h après le CPI
  assert.deepEqual(cal.events.map((e) => e.title), ['Retail Sales m/m']);
  assert.equal(KEEP_MS, 48 * 3600e3);
});

function bot() {
  const b = new Bot({ broker: new SimBroker({ fetchImpl: async () => { throw new Error('hors ligne'); } }), calendar: new Calendar(async () => ({ ok: true, json: async () => [] })) });
  b.sent = [];
  b.notify = async (m) => { b.sent.push(m); return { sent: 1, gone: [], errors: [] }; };
  return b;
}

test('alerte : une seule notification par annonce à fort impact, à sa publication, si activée', async () => {
  const b = bot();
  const t = Date.now() - 20e3;
  b.calendar.events = [
    { title: 'Non-Farm Employment Change', time: t, impact: 'high', prev: '150K', fcst: '180K', act: '' },
    { title: 'Medium thing', time: t, impact: 'medium', prev: '', fcst: '', act: '' },
    { title: 'CPI m/m', time: Date.now() + 30e3, impact: 'high', prev: '', fcst: '', act: '' },
  ];
  assert.equal(await b.newsAlerts(), 0, 'désactivées par défaut');
  b.global.newsAlerts = true;
  assert.equal(await b.newsAlerts(), 1);
  assert.equal(await b.newsAlerts(), 0, 'pas deux fois');
  assert.match(b.sent[0].title, /Emplois non agricoles \(NFP\) · publié/);
  assert.match(b.sent[0].body, /prévu 180K · précédent 150K/);
  assert.ok(b.feed.some((e) => e.kind === 'news'));
  assert.equal(b.calendar.dueWithin(Date.now(), 55e3).title, 'CPI m/m');
  // activation : les annonces déjà publiées ne sont pas envoyées d'un coup
  const c = bot();
  c.calendar.events = [{ title: 'FOMC Statement', time: Date.now() - 60e3, impact: 'high' }];
  c.setGlobal({ newsAlerts: true });
  assert.equal(await c.newsAlerts(), 0);
  // les clés VAPID restent dans l'état, jamais dans l'instantané de l'interface
  c.pushKeys();
  assert.ok(c.exportState().push.keys.privateKey);
  assert.ok(!JSON.stringify(c.snapshot()).includes(c.push.keys.privateKey));
});

test('clôture groupée : gains seulement ou tout, filtre robot / externes', async () => {
  const b = bot();
  const pos = [
    { dealId: 'A', epic: 'GOLD', dir: 1, size: 1, level: 1, upl: 12 },
    { dealId: 'B', epic: 'GOLD', dir: 1, size: 1, level: 1, upl: -5 },
    { dealId: 'C', epic: 'BTCUSD', dir: -1, size: 1, level: 1, upl: 3 },
  ];
  const closed = [];
  b.broker.positions = async () => pos.filter((p) => !closed.includes(p.dealId));
  b.broker.close = async (id) => { closed.push(id); return {}; };
  b.sym.GOLD.gt.legs = [{ dealId: 'A', size: 1 }];
  assert.deepEqual(await b.closeBulk({ which: 'win', scope: 'ext' }), { found: 1, closed: 1, pnl: 3, left: 0, errors: 0 });
  assert.deepEqual(closed, ['C']);
  const r = await b.closeBulk({ which: 'all', scope: 'all' });
  assert.equal(r.closed, 2);
  assert.deepEqual(closed, ['C', 'A', 'B']);
  await assert.rejects(b.closeBulk({ which: 'x' }), /inconnu/);
});
