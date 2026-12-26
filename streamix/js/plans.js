// Packs Premium STREAMIX : paiement unique, sans renouvellement automatique.
// Fichier partagé entre le navigateur et les fonctions serveur (api/checkout.js, api/stripe-webhook.js).

export const PLANS = [
  { id: 'm1', label: '1 mois', months: 1, price: 299 },
  { id: 'm3', label: '3 mois', months: 3, price: 999 },
  { id: 'm6', label: '6 mois', months: 6, price: 1499 },
  { id: 'm12', label: '12 mois', months: 12, price: 2499, badge: 'Recommandé' },
  { id: 'life', label: 'À vie', months: null, price: 4999, badge: 'Meilleure valeur', lifetime: true },
];

export const CURRENCY = 'eur';

/** Fonctionnalités incluses dans chaque formule (affichées sur la page Premium). */
export const FEATURES = [
  { key: 'catalog', label: 'Tout le catalogue en streaming', free: true, premium: true },
  { key: 'account', label: 'Connexion Google ou e-mail', free: true, premium: true },
  { key: 'list', label: 'Ma liste', free: '30 titres', premium: 'Illimitée' },
  { key: 'resume', label: 'Reprise de lecture et historique synchronisés', free: true, premium: true },
  { key: 'quality', label: 'Qualité d\'image', free: 'Jusqu\'à 720p', premium: 'Maximale (1080p et plus)' },
  { key: 'ads', label: 'Lecture sans annonce', free: false, premium: true },
  { key: 'downloads', label: 'Téléchargements pour regarder hors ligne', free: false, premium: true },
  { key: 'profiles', label: 'Profils', free: '1', premium: 'Jusqu\'à 5, dont profils enfants' },
  { key: 'themes', label: 'Thèmes de couleur et avatars exclusifs', free: false, premium: true },
  { key: 'badge', label: 'Badge Premium', free: false, premium: true },
  { key: 'support', label: 'Support prioritaire', free: false, premium: true },
];

/** Limites appliquées par l'application selon la formule. */
export function limits(premium) {
  return premium
    ? { maxHeight: Infinity, listMax: Infinity, profiles: 5, downloads: true, preroll: false, themes: true }
    : { maxHeight: 720, listMax: 30, profiles: 1, downloads: false, preroll: true, themes: false };
}

export function planById(id) {
  return PLANS.find((p) => p.id === id) || null;
}

/** Prix en euros, au format français : 2,99 €. */
export function formatPrice(cents) {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

/** Prix mensuel équivalent en centimes (null pour l'offre à vie). */
export function perMonth(plan) {
  return plan.months ? Math.round(plan.price / plan.months) : null;
}

/** Économie par rapport au pack 1 mois, en % entier (0 si le pack n'est pas moins cher au mois). */
export function savingsVsMonthly(plan) {
  const base = PLANS[0];
  if (!plan.months || plan.id === base.id) return 0;
  const full = base.price * plan.months;
  const pct = Math.round((1 - plan.price / full) * 100);
  return pct > 0 ? pct : 0;
}

/** Ajoute des mois calendaires à une date (le 31 janvier + 1 mois donne le dernier jour de février). */
export function addMonths(date, months) {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/**
 * Nouveau droit après l'achat d'un pack. Un pack acheté avant la fin du précédent s'y ajoute.
 * @param {{plan?:string, expires_at?:string|null, lifetime?:boolean}|null} current
 * @param {string} planId
 * @param {Date} now
 */
export function grant(current, planId, now = new Date()) {
  const plan = planById(planId);
  if (!plan) throw new Error(`pack inconnu : ${planId}`);
  if (current?.lifetime || plan.lifetime) {
    return { plan: 'life', lifetime: true, expires_at: null };
  }
  const curEnd = current?.expires_at ? new Date(current.expires_at) : null;
  const start = curEnd && curEnd > now ? curEnd : now;
  return { plan: plan.id, lifetime: false, expires_at: addMonths(start, plan.months).toISOString() };
}

/** Le droit est-il actif à la date donnée ? */
export function isPremium(ent, now = new Date()) {
  if (!ent) return false;
  if (ent.lifetime) return true;
  return !!ent.expires_at && new Date(ent.expires_at) > now;
}

/** Jours restants (arrondi supérieur), Infinity pour l'offre à vie, 0 si expiré. */
export function daysLeft(ent, now = new Date()) {
  if (!ent) return 0;
  if (ent.lifetime) return Infinity;
  if (!ent.expires_at) return 0;
  return Math.max(0, Math.ceil((new Date(ent.expires_at) - now) / 86400000));
}

/**
 * Plafond de qualité réellement appliqué à une vidéo pour un plafond d'offre donné.
 * Jusqu'à maxHeight ; mais si la source n'a rien entre le SD (480p) et ce plafond
 * (ex. 872p et 240p seulement), on prend la plus petite version au-dessus plutôt
 * que de tomber en basse définition.
 */
export function capFor(maxHeight, heights) {
  if (!Number.isFinite(maxHeight)) return Infinity;
  const hs = (heights || []).filter((h) => h > 0);
  const under = hs.filter((h) => h <= maxHeight);
  if (!hs.length || (under.length && Math.max(...under) >= 480)) return maxHeight;
  const over = hs.filter((h) => h > maxHeight).sort((a, b) => a - b);
  return over.length ? over[0] : maxHeight;
}
