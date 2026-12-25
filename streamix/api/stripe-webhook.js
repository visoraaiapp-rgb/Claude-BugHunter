// POST /api/stripe-webhook : reçoit les événements Stripe signés et accorde le droit Premium.
// À déclarer dans Stripe (Développeurs > Webhooks) avec l'événement checkout.session.completed
// (et checkout.session.async_payment_succeeded pour les moyens de paiement différés).
import { grant, planById } from '../js/plans.js';
import { env, json, supabaseAdmin, verifyStripeSignature } from './_lib.js';

/** Applique un paiement : enregistre l'achat (idempotent) puis prolonge le droit. */
export async function applyPayment(session, db = supabaseAdmin, now = new Date()) {
  const userId = session.metadata?.user_id || session.client_reference_id;
  const planId = session.metadata?.plan;
  if (!userId || !planById(planId)) return { skipped: 'métadonnées manquantes' };
  if (session.payment_status !== 'paid') return { skipped: `paiement ${session.payment_status}` };
  // insertion de l'achat : un doublon (Stripe renvoie parfois l'événement) ne fait rien
  const inserted = await db(`payments?on_conflict=id`, {
    method: 'POST',
    prefer: 'resolution=ignore-duplicates,return=representation',
    body: { id: session.id, user_id: userId, plan: planId, amount: session.amount_total ?? planById(planId).price, currency: session.currency || 'eur' },
  });
  if (!inserted?.length) return { skipped: 'déjà traité' };
  const rows = await db(`entitlements?user_id=eq.${encodeURIComponent(userId)}&select=plan,expires_at,lifetime`);
  const next = grant(rows?.[0] || null, planId, now);
  await db('entitlements?on_conflict=user_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates',
    body: { user_id: userId, ...next, updated_at: now.toISOString() },
  });
  return { granted: next };
}

export async function POST(request) {
  const secret = env('STRIPE_WEBHOOK_SECRET');
  if (!secret || !env('SUPABASE_SERVICE_ROLE_KEY')) return json({ error: 'Webhook non configuré.' }, 503);
  const raw = await request.text();
  if (!verifyStripeSignature(raw, request.headers.get('stripe-signature'), secret)) return json({ error: 'Signature invalide.' }, 400);
  let event;
  try { event = JSON.parse(raw); } catch { return json({ error: 'Corps invalide.' }, 400); }
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    try {
      const out = await applyPayment(event.data.object);
      return json({ received: true, ...out });
    } catch (e) {
      console.error('stripe-webhook', e);
      return json({ error: 'Enregistrement impossible, Stripe réessaiera.' }, 500);
    }
  }
  return json({ received: true, ignored: event.type });
}
