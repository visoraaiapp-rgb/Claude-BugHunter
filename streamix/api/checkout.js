// POST /api/checkout { plan, waiver } : crée une session Stripe Checkout pour un pack Premium.
// Paiement unique (mode « payment ») : aucun abonnement, aucun renouvellement automatique.
// Le droit Premium n'est accordé qu'à la réception du webhook signé (api/stripe-webhook.js).
import { PLANS, CURRENCY, planById } from '../js/plans.js';
import { env, json, siteUrl, stripeForm, verifyUser } from './_lib.js';

export async function POST(request) {
  if (!env('STRIPE_SECRET_KEY') || !env('SUPABASE_URL')) return json({ error: 'Paiements non configurés sur le serveur.' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Requête invalide.' }, 400); }
  const plan = planById(body?.plan);
  if (!plan) return json({ error: `Pack inconnu. Packs valides : ${PLANS.map((p) => p.id).join(', ')}.` }, 400);
  if (body.waiver !== true) return json({ error: 'Vous devez demander l\'accès immédiat pour acheter un pack.' }, 400);

  const user = await verifyUser(request).catch(() => null);
  if (!user) return json({ error: 'Session expirée : reconnectez-vous.' }, 401);

  const site = siteUrl(request);
  const form = stripeForm({
    mode: 'payment',
    success_url: `${site}/#/premium?paid=1&plan=${plan.id}`,
    cancel_url: `${site}/#/premium?canceled=1`,
    client_reference_id: user.id,
    customer_email: user.email || undefined,
    locale: 'fr',
    allow_promotion_codes: 'true',
    'line_items[0][quantity]': 1,
    'line_items[0][price_data][currency]': CURRENCY,
    'line_items[0][price_data][unit_amount]': plan.price,
    'line_items[0][price_data][product_data][name]': `STREAMIX Premium · ${plan.label}`,
    'line_items[0][price_data][product_data][description]': plan.lifetime ? 'Accès Premium à vie, paiement unique' : `Accès Premium pendant ${plan.label}, sans renouvellement automatique`,
    'metadata[user_id]': user.id,
    'metadata[plan]': plan.id,
    'metadata[waiver]': 'immediate_access_requested',
    'payment_intent_data[metadata][user_id]': user.id,
    'payment_intent_data[metadata][plan]': plan.id,
  });
  const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('STRIPE_SECRET_KEY')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
    signal: AbortSignal.timeout(15000),
  });
  const s = await r.json().catch(() => ({}));
  if (!r.ok || !s.url) return json({ error: s?.error?.message || 'Stripe a refusé la création du paiement.' }, 502);
  return json({ url: s.url });
}
