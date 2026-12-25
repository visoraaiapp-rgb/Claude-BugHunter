import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyStripeSignature, stripeForm } from '../api/_lib.js';
import { applyPayment, POST as webhook } from '../api/stripe-webhook.js';
import { POST as checkout } from '../api/checkout.js';
import { GET as config } from '../api/config.js';

const sign = (payload, secret, t = Math.floor(Date.now() / 1000)) =>
  `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;

test('signature Stripe', () => {
  const body = '{"a":1}';
  assert.equal(verifyStripeSignature(body, sign(body, 'whsec_x'), 'whsec_x'), true);
  assert.equal(verifyStripeSignature(body, sign(body, 'autre'), 'whsec_x'), false);
  assert.equal(verifyStripeSignature(body + ' ', sign(body, 'whsec_x'), 'whsec_x'), false);
  assert.equal(verifyStripeSignature(body, sign(body, 'whsec_x', 1000), 'whsec_x'), false, 'horodatage trop ancien');
  assert.equal(verifyStripeSignature(body, '', 'whsec_x'), false);
});

test('encodage des formulaires Stripe', () => {
  assert.equal(stripeForm({ a: 1, b: { c: 'x', d: { e: 2 } }, z: undefined }).toString(), 'a=1&b%5Bc%5D=x&b%5Bd%5D%5Be%5D=2');
});

function fakeDb() {
  const payments = new Map();
  const ents = new Map();
  const calls = [];
  const db = async (path, opts = {}) => {
    calls.push([path, opts.method || 'GET']);
    if (path.startsWith('payments')) {
      if (payments.has(opts.body.id)) return [];
      payments.set(opts.body.id, opts.body);
      return [opts.body];
    }
    if (path.startsWith('entitlements?user_id=eq.')) {
      const id = decodeURIComponent(path.split('eq.')[1].split('&')[0]);
      return ents.has(id) ? [ents.get(id)] : [];
    }
    if (path.startsWith('entitlements?on_conflict')) { ents.set(opts.body.user_id, opts.body); return null; }
    throw new Error(path);
  };
  return { db, payments, ents, calls };
}

test('paiement appliqué une seule fois et cumulé', async () => {
  const f = fakeDb();
  const now = new Date('2026-12-25T00:00:00Z');
  const s1 = { id: 'cs_1', payment_status: 'paid', amount_total: 299, currency: 'eur', metadata: { user_id: 'u1', plan: 'm1' } };
  const r1 = await applyPayment(s1, f.db, now);
  assert.equal(r1.granted.expires_at, '2027-01-25T00:00:00.000Z');
  const again = await applyPayment(s1, f.db, now);
  assert.equal(again.skipped, 'déjà traité');
  const r2 = await applyPayment({ ...s1, id: 'cs_2', metadata: { user_id: 'u1', plan: 'm12' } }, f.db, now);
  assert.equal(r2.granted.expires_at, '2028-01-25T00:00:00.000Z');
  assert.equal((await applyPayment({ ...s1, id: 'cs_3', payment_status: 'unpaid' }, f.db, now)).skipped, 'paiement unpaid');
  assert.equal((await applyPayment({ ...s1, id: 'cs_4', metadata: { user_id: 'u1', plan: 'x' } }, f.db, now)).skipped, 'métadonnées manquantes');
});

test('webhook : refuse une signature invalide', async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  const body = JSON.stringify({ type: 'ping' });
  const bad = await webhook(new Request('https://x/api/stripe-webhook', { method: 'POST', body, headers: { 'stripe-signature': 't=1,v1=00' } }));
  assert.equal(bad.status, 400);
  const ok = await webhook(new Request('https://x/api/stripe-webhook', { method: 'POST', body, headers: { 'stripe-signature': sign(body, 'whsec_test') } }));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).ignored, 'ping');
});

test('checkout : validations et création de session', async () => {
  delete process.env.STRIPE_SECRET_KEY;
  const req = (body, token = 'tok') => new Request('https://streamix.test/api/checkout', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
  assert.equal((await checkout(req({ plan: 'm1', waiver: true }))).status, 503);
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  process.env.SUPABASE_URL = 'https://sb.test';
  process.env.SUPABASE_ANON_KEY = 'anon';
  assert.equal((await checkout(req({ plan: 'zz', waiver: true }))).status, 400);
  assert.equal((await checkout(req({ plan: 'm1' }))).status, 400, 'renonciation obligatoire');
  const realFetch = globalThis.fetch;
  let stripeBody = null;
  globalThis.fetch = async (url, opts) => {
    if (String(url).endsWith('/auth/v1/user')) {
      return opts.headers.Authorization === 'Bearer tok' ? Response.json({ id: 'u1', email: 'a@b.c' }) : new Response('no', { status: 401 });
    }
    if (String(url).includes('api.stripe.com')) { stripeBody = new URLSearchParams(String(opts.body)); return Response.json({ url: 'https://checkout.stripe.com/c/pay/cs_1' }); }
    throw new Error(url);
  };
  try {
    assert.equal((await checkout(req({ plan: 'm1', waiver: true }, 'mauvais'))).status, 401);
    const r = await checkout(req({ plan: 'm12', waiver: true }));
    assert.equal(r.status, 200);
    assert.equal((await r.json()).url, 'https://checkout.stripe.com/c/pay/cs_1');
    assert.equal(stripeBody.get('mode'), 'payment');
    assert.equal(stripeBody.get('line_items[0][price_data][unit_amount]'), '2499');
    assert.equal(stripeBody.get('metadata[plan]'), 'm12');
    assert.equal(stripeBody.get('metadata[user_id]'), 'u1');
    assert.equal(stripeBody.get('success_url'), 'https://streamix.test/#/premium?paid=1&plan=m12');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('config publique sans secret', async () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-secret';
  const c = await (await config()).json();
  assert.deepEqual(Object.keys(c).sort(), ['payments', 'supabaseAnonKey', 'supabaseUrl']);
  assert.ok(!JSON.stringify(c).includes('service-secret'));
});
