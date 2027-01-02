import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { vapidKeys, vapidAuth, encrypt, sendPush, cleanSub } from '../lib/push.js';
import { Calendar, KEEP_MS } from '../lib/calendar.js';
import { Bot } from '../lib/bot.js';
import { fetchActual, expectedPeriod, versus } from '../lib/actuals.js';
import { SimBroker } from '../lib/sim.js';
import { CapitalBroker } from '../lib/capital.js';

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

/** Réponse BLS simulée : séries mensuelles, la plus récente = `last` (AAAA-MM). */
function blsFake(values, last) {
  return async (url, o) => {
    assert.match(url, /api\.bls\.gov\/publicAPI\/v1/);
    const ids = JSON.parse(o.body).seriesid;
    const [y, m] = last.split('-').map(Number);
    const series = ids.map((id) => ({ seriesID: id, data: values[id].map((v, i) => { const d = new Date(Date.UTC(y, m - 1 - i, 1)); return { year: String(d.getUTCFullYear()), period: `M${String(d.getUTCMonth() + 1).padStart(2, '0')}`, value: String(v) }; }) }));
    return { ok: true, json: async () => ({ status: 'REQUEST_SUCCEEDED', Results: { series } }) };
  };
}

test('chiffre réel : calculé depuis les séries officielles BLS, seulement une fois publié', async () => {
  const t = Date.UTC(2027, 0, 8, 13, 30); // NFP de décembre, publié en janvier
  const nfp = { title: 'Non-Farm Employment Change', time: t };
  const vals = { CES0000000001: [159950, 159775, 159700] };
  assert.equal(await fetchActual(nfp, { fetchImpl: blsFake(vals, '2026-11') }), null, 'novembre encore en tête : pas publié');
  assert.equal(await fetchActual(nfp, { fetchImpl: blsFake(vals, '2026-12') }), '175K');
  const cpi = { title: 'CPI m/m', time: Date.UTC(2027, 0, 13, 13, 30) };
  assert.equal(await fetchActual(cpi, { fetchImpl: blsFake({ CUSR0000SA0: [325.1, 324.0] }, '2026-12') }), '0.3%');
  const yy = Array.from({ length: 13 }, (_, i) => (i === 0 ? 103 : i === 12 ? 100 : 101));
  assert.equal(await fetchActual({ title: 'CPI y/y', time: cpi.time }, { fetchImpl: blsFake({ CUUR0000SA0: yy }, '2026-12') }), '3.0%');
  assert.equal(await fetchActual({ title: 'Unemployment Rate', time: t }, { fetchImpl: blsFake({ LNS14000000: [4.3, 4.2] }, '2026-12') }), '4.3%');
  assert.equal(await fetchActual({ title: 'JOLTS Job Openings', time: Date.UTC(2027, 1, 3, 15) }, { fetchImpl: blsFake({ JTS000000000000000JOL: [7441, 7300] }, '2026-12') }), '7.44M');
  assert.equal(await fetchActual({ title: 'ISM Services PMI', time: t }), null, 'pas de source officielle gratuite');
  assert.equal(expectedPeriod(Date.UTC(2027, 0, 8), 1), '2026M12');
  // Fed : borne haute de la fourchette du communiqué
  const fed = async (url) => (url.endsWith('.xml')
    ? { ok: true, text: async () => `<rss><item><title>Federal Reserve issues FOMC statement</title><link>https://www.federalreserve.gov/newsevents/pressreleases/monetary20270127a.htm</link><pubDate>Wed, 27 Jan 2027 19:00:00 GMT</pubDate></item></rss>` }
    : { ok: true, text: async () => '<p>the Committee decided to lower the target range for the federal funds rate to 3-1/4 to 3-1/2 percent.</p>' });
  assert.equal(await fetchActual({ title: 'Federal Funds Rate', time: Date.UTC(2027, 0, 27, 19) }, { fetchImpl: fed }), '3.50%');
  assert.equal(versus('175K', '150K'), 'plus haut que prévu');
  assert.equal(versus('0.2%', '0.3%'), 'plus bas que prévu');
  assert.equal(versus('4.3%', '4.3%'), 'conforme aux prévisions');
});

test('alerte : chiffre réel attendu jusqu\'à 2 min, une seule alerte, puis relance si le chiffre arrive après', async () => {
  const b = bot();
  const now = Date.UTC(2027, 0, 8, 13, 30, 20);
  const t = Date.UTC(2027, 0, 8, 13, 30);
  let published = false;
  b.fetchImpl = async (url, o) => blsFake({ CES0000000001: [159950, 159775] }, published ? '2026-12' : '2026-11')(url, o);
  b.calendar.events = [
    { title: 'Non-Farm Employment Change', time: t, impact: 'high', prev: '150K', fcst: '160K', act: '' },
    { title: 'FOMC Meeting Minutes', time: t, impact: 'high', prev: '', fcst: '', act: '' },
    { title: 'Medium thing', time: t, impact: 'medium', prev: '', fcst: '', act: '' },
  ];
  assert.equal(await b.newsAlerts(now), 0, 'désactivées par défaut');
  b.global.newsAlerts = true;
  assert.equal(await b.newsAlerts(now), 1, 'compte rendu (sans chiffre) envoyé, NFP attend son chiffre');
  assert.match(b.sent[0].title, /Compte rendu de la Fed \(FOMC\) : publié/);
  published = true;
  assert.equal(await b.newsAlerts(now + 5000), 1);
  assert.equal(b.sent[1].title, '📢 Emplois non agricoles (NFP) : 175K');
  assert.match(b.sent[1].body, /^plus haut que prévu · prévu 160K · précédent 150K · publié à/);
  assert.equal(b.calendar.events[0].act, '175K');
  assert.equal(await b.newsAlerts(now + 9000), 0, 'pas deux fois');
  // chiffre introuvable pendant 2 min : alerte sans chiffre, puis relance avec le chiffre
  const c = bot();
  c.global.newsAlerts = true;
  c.fetchImpl = async (url, o) => blsFake({ LNS14000000: [4.4, 4.3] }, published ? '2026-12' : '2026-11')(url, o);
  published = false;
  c.calendar.events = [{ title: 'Unemployment Rate', time: t, impact: 'high', prev: '4.3%', fcst: '4.3%', act: '' }];
  assert.equal(await c.newsAlerts(t + 60e3), 0);
  assert.equal(await c.newsAlerts(t + 125e3), 1);
  assert.match(c.sent[0].title, /Taux de chômage : publié/);
  published = true;
  assert.equal(await c.newsAlerts(t + 200e3), 1);
  assert.equal(c.sent[1].title, '📊 Taux de chômage : 4.4%');
  assert.match(c.sent[1].body, /plus haut que prévu/);
  // calendrier : le chiffre lu est gardé quand la source (sans chiffre) est relue
  c.calendar.merge([{ title: 'Unemployment Rate', time: t, impact: 'high', prev: '4.3%', fcst: '4.3%', act: '' }], t + 300e3);
  assert.equal(c.calendar.events[0].act, '4.4%');
  assert.equal(c.calendar.dueWithin(t - 30e3, 55e3).title, 'Unemployment Rate');
  // activation : les annonces déjà publiées ne sont pas envoyées d'un coup
  const d = bot();
  d.calendar.events = [{ title: 'FOMC Statement', time: Date.now() - 60e3, impact: 'high' }];
  d.setGlobal({ newsAlerts: true });
  assert.equal(await d.newsAlerts(), 0);
  // les clés VAPID restent dans l'état, jamais dans l'instantané de l'interface
  d.pushKeys();
  assert.ok(d.exportState().push.keys.privateKey);
  assert.ok(!JSON.stringify(d.snapshot()).includes(d.push.keys.privateKey));
});

test('clôture groupée : gains seulement ou tout, filtre robot / externes, relance des refus', async () => {
  const b = bot();
  const pos = [
    { dealId: 'A', epic: 'GOLD', dir: 1, size: 1, level: 1, upl: 12 },
    { dealId: 'B', epic: 'GOLD', dir: 1, size: 1, level: 1, upl: -5 },
    { dealId: 'C', epic: 'BTCUSD', dir: -1, size: 1, level: 1, upl: 3 },
  ];
  const closed = [];
  let refuseB = 1;
  b.broker.positions = async () => pos.filter((p) => !closed.includes(p.dealId));
  b.broker.closeMany = async (ids) => ids.map((id) => {
    if (id === 'B' && refuseB-- > 0) return { id, ok: false, error: '429' };
    closed.push(id); return { id, ok: true };
  });
  b.sym.GOLD.gt.legs = [{ dealId: 'A', size: 1 }];
  const r1 = await b.closeBulk({ which: 'win', scope: 'ext' });
  assert.deepEqual({ ...r1, secs: 0 }, { found: 1, closed: 1, pnl: 3, left: 0, errors: 0, secs: 0 });
  assert.deepEqual(closed, ['C']);
  const r = await b.closeBulk({ which: 'all', scope: 'all' });
  assert.equal(r.closed, 2, 'B refusé une fois puis relancé');
  assert.equal(r.errors, 0);
  assert.deepEqual(closed.sort(), ['A', 'B', 'C']);
  assert.ok(b.feed.some((e) => /Clôture manuelle groupée \(gains et pertes\) : 2 position\(s\) en/.test(e.text)));
  await assert.rejects(b.closeBulk({ which: 'x' }), /inconnu/);
});

test('Capital.com : clôtures lancées en parallèle, 10 par seconde, sans attendre chaque confirmation', async () => {
  const starts = [];
  const cap = new CapitalBroker({ CAPITAL_API_KEY: 'k', CAPITAL_IDENTIFIER: 'i', CAPITAL_PASSWORD: 'p' }, async (url, o) => {
    starts.push([o.method, url.split('/api/v1')[1], Date.now()]);
    await new Promise((r) => setTimeout(r, 300)); // latence du courtier
    return { ok: true, status: 200, text: async () => '{"dealReference":"x"}', json: async () => ({}), headers: { get: () => null } };
  });
  cap.tokens = { CST: 'a', 'X-SECURITY-TOKEN': 'b' };
  cap.loginAt = Date.now();
  const t0 = Date.now();
  const res = await cap.closeMany(['1', '2', '3', '4', '5']);
  const took = Date.now() - t0;
  assert.ok(res.every((x) => x.ok));
  assert.deepEqual(starts.map((x) => x[0] + x[1]), ['DELETE/positions/1', 'DELETE/positions/2', 'DELETE/positions/3', 'DELETE/positions/4', 'DELETE/positions/5'], 'aucune requête de confirmation');
  const gaps = starts.slice(1).map((x, i) => x[2] - starts[i][2]);
  assert.ok(gaps.every((g) => g >= 95 && g < 200), `écarts ${gaps}`);
  assert.ok(took < 5 * 300, `parallèle : ${took} ms pour 5 clôtures (en série : ≥ 1500 ms)`);
});
