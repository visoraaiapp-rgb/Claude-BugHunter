import test from 'node:test';
import assert from 'node:assert/strict';
import { PLANS, grant, isPremium, daysLeft, addMonths, formatPrice, perMonth, savingsVsMonthly, limits, planById } from '../js/plans.js';

test('les 5 packs ont les prix demandés', () => {
  assert.deepEqual(PLANS.map((p) => [p.label, formatPrice(p.price)]), [
    ['1 mois', '2,99 €'], ['3 mois', '9,99 €'], ['6 mois', '14,99 €'], ['12 mois', '24,99 €'], ['À vie', '49,99 €'],
  ]);
});

test('addMonths garde la fin de mois', () => {
  assert.equal(addMonths(new Date('2026-01-31T10:00:00Z'), 1).toISOString(), '2026-02-28T10:00:00.000Z');
  assert.equal(addMonths(new Date('2026-12-25T00:00:00Z'), 12).toISOString(), '2027-12-25T00:00:00.000Z');
});

test('grant : nouvel achat, prolongation et accès à vie', () => {
  const now = new Date('2026-12-25T12:00:00Z');
  const a = grant(null, 'm1', now);
  assert.equal(a.expires_at, '2027-01-25T12:00:00.000Z');
  // un pack acheté avant la fin s'ajoute à la durée restante
  const b = grant(a, 'm3', now);
  assert.equal(b.expires_at, '2027-04-25T12:00:00.000Z');
  // un droit expiré repart d'aujourd'hui
  const c = grant({ plan: 'm1', expires_at: '2026-01-01T00:00:00Z' }, 'm6', now);
  assert.equal(c.expires_at, '2027-06-25T12:00:00.000Z');
  const life = grant(b, 'life', now);
  assert.deepEqual(life, { plan: 'life', lifetime: true, expires_at: null });
  // un accès à vie le reste
  assert.equal(grant(life, 'm1', now).lifetime, true);
  assert.throws(() => grant(null, 'inconnu', now));
});

test('isPremium et daysLeft', () => {
  const now = new Date('2026-12-25T00:00:00Z');
  assert.equal(isPremium(null, now), false);
  assert.equal(isPremium({ lifetime: true }, now), true);
  assert.equal(isPremium({ expires_at: '2026-12-24T00:00:00Z' }, now), false);
  assert.equal(isPremium({ expires_at: '2026-12-26T00:00:00Z' }, now), true);
  assert.equal(daysLeft({ expires_at: '2027-01-04T00:00:00Z' }, now), 10);
  assert.equal(daysLeft({ lifetime: true }, now), Infinity);
});

test('prix mensuel et économies affichées honnêtement', () => {
  assert.equal(perMonth(planById('m12')), 208);
  assert.equal(perMonth(planById('life')), null);
  // 3 mois à 9,99 € coûte plus cher au mois que 1 mois : aucune économie affichée
  assert.equal(savingsVsMonthly(planById('m3')), 0);
  assert.equal(savingsVsMonthly(planById('m6')), 16);
  assert.equal(savingsVsMonthly(planById('m12')), 30);
});

test('limites gratuit / premium', () => {
  assert.equal(limits(false).maxHeight, 720);
  assert.equal(limits(true).maxHeight, Infinity);
  assert.equal(limits(false).profiles, 1);
  assert.equal(limits(true).downloads, true);
});

test('plafond gratuit : 720p, sans tomber en basse définition', async () => {
  const { capFor } = await import('../js/plans.js');
  assert.equal(capFor(720, [1080, 720, 480]), 720);
  assert.equal(capFor(720, [1080, 480]), 720, 'le 480p suffit');
  assert.equal(capFor(720, [872, 240]), 872, 'Sintel : pas de 240p imposé');
  assert.equal(capFor(720, [750, 350, 200]), 750);
  assert.equal(capFor(720, [360]), 720);
  assert.equal(capFor(720, []), 720);
  assert.equal(capFor(Infinity, [2160]), Infinity);
});
