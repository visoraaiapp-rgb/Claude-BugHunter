// Packs Premium : présentation, comparatif, paiement (Stripe Checkout) et fenêtres d'incitation.

import { $, esc, icon, toast, modal } from '../ui.js';
import { auth } from '../auth.js';
import { PLANS, FEATURES, planById, formatPrice, perMonth, savingsVsMonthly } from '../plans.js';
import { rerender } from '../app.js';

const REASONS = {
  quality: ['Qualité maximale', 'L\'offre gratuite est limitée à 720p. Avec Premium, profitez de chaque titre dans sa meilleure qualité, en 1080p et au-delà quand la source le permet.'],
  datasaver: ['Économiseur de données actif', 'Désactivez l\'économiseur de données dans les paramètres pour choisir une qualité supérieure.'],
  list: ['Ma liste illimitée', 'L\'offre gratuite garde jusqu\'à 30 titres dans Ma liste. Premium la rend illimitée.'],
  profiles: ['Jusqu\'à 5 profils', 'Créez un profil pour chaque membre du foyer, y compris des profils enfants, avec Premium.'],
  downloads: ['Téléchargements hors ligne', 'Enregistrez films et épisodes sur votre appareil pour les regarder sans connexion, avec Premium.'],
  themes: ['Thèmes et avatars exclusifs', 'Personnalisez STREAMIX avec des thèmes de couleur et des avatars réservés aux membres Premium.'],
};

export function upsellModal(reason = 'quality') {
  const [title, text] = REASONS[reason] || REASONS.quality;
  if (reason === 'datasaver') {
    const m = modal(`<div class="upsell"><h2>${esc(title)}</h2><p>${esc(text)}</p><div class="btns"><a class="btn" href="#/parametres" data-close>Ouvrir les paramètres</a></div></div>`, { label: title });
    return m;
  }
  return modal(`<div class="upsell"><img src="/assets/emblem.svg" alt="" width="84" height="64"><span class="pill">Premium</span><h2>${esc(title)}</h2><p>${esc(text)}</p>
    <ul class="ticks">${FEATURES.filter((f) => f.premium && f.free !== true).slice(0, 5).map((f) => `<li>${icon('check')} ${esc(f.label)}${typeof f.premium === 'string' ? ` : ${esc(f.premium)}` : ''}</li>`).join('')}</ul>
    <div class="btns"><a class="btn" href="#/premium" data-close>Voir les packs dès 2,99 €</a><button class="btn ghost" data-close>Plus tard</button></div></div>`, { cls: 'upsell-modal', label: title });
}

const cell = (v) => (v === true ? `<span class="yes">${icon('check')}<span class="sr">Inclus</span></span>` : v === false ? '<span class="no">—<span class="sr">Non inclus</span></span>' : esc(v));

export async function premiumView({ main, query }) {
  const active = auth.premium;
  main.innerHTML = `<section class="prem">
    <div class="prem-hero">
      <div class="prem-glow" aria-hidden="true"></div>
      <img src="/assets/emblem.svg" alt="" width="120" height="91">
      <h1>STREAMIX Premium</h1>
      <p class="lead">Qualité maximale, zéro annonce, téléchargements et jusqu'à 5 profils.<br>Un paiement unique : <strong>sans abonnement, sans renouvellement automatique.</strong></p>
      ${active ? `<p class="chip-premium">${icon('crown')} Votre accès Premium est actif · <a href="#/compte">voir mon compte</a></p>` : ''}
    </div>
    <div class="plans">${PLANS.map((p) => {
      const pm = perMonth(p), save = savingsVsMonthly(p);
      return `<article class="plan ${p.badge ? 'hot' : ''} ${p.lifetime ? 'life' : ''}">
        ${p.badge ? `<span class="plan-badge">${esc(p.badge)}</span>` : ''}
        <h3>${esc(p.label)}</h3>
        <p class="price">${formatPrice(p.price)}</p>
        <p class="per">${p.lifetime ? 'Une seule fois, pour toujours' : p.months === 1 ? 'pour 1 mois d\'accès' : `soit ${formatPrice(pm)} par mois`}</p>
        ${save ? `<p class="save">−${save} % par rapport au mensuel</p>` : '<p class="save empty"></p>'}
        <button class="btn block ${p.badge ? '' : 'ghost'}" data-buy="${p.id}">${active ? 'Prolonger' : 'Choisir'} ${esc(p.label.toLowerCase())}</button>
      </article>`;
    }).join('')}</div>
    <p class="center small muted">Prix TTC. Paiement sécurisé par Stripe (carte bancaire, Apple Pay, Google Pay selon votre appareil). Un nouveau pack s'ajoute à la durée restante.</p>

    <h2 class="center">Gratuit ou Premium ?</h2>
    <div class="cmp-wrap"><table class="cmp"><thead><tr><th>Fonctionnalité</th><th>Gratuit</th><th class="p">Premium</th></tr></thead>
      <tbody>${FEATURES.map((f) => `<tr><td>${esc(f.label)}</td><td>${cell(f.free)}</td><td class="p">${cell(f.premium)}</td></tr>`).join('')}</tbody></table></div>

    <h2 class="center">Questions fréquentes</h2>
    <div class="faq">
      <details><summary>Est-ce un abonnement ?</summary><p>Non. Chaque pack est un paiement unique qui ouvre l'accès Premium pour la durée choisie (ou à vie). Rien n'est prélevé ensuite : à la fin de la période, votre compte repasse simplement en offre gratuite.</p></details>
      <details><summary>Que se passe-t-il si j'achète un pack alors que mon accès est encore actif ?</summary><p>La nouvelle durée s'ajoute à la date de fin actuelle : vous ne perdez aucun jour.</p></details>
      <details><summary>Puis-je regarder gratuitement ?</summary><p>Oui. Avec un compte gratuit (Google ou e-mail), tout le catalogue est disponible en streaming jusqu'en 720p, avec une courte annonce STREAMIX avant la lecture.</p></details>
      <details><summary>D'où viennent les vidéos ?</summary><p>STREAMIX diffuse uniquement des œuvres du domaine public, des films sous licence libre (Creative Commons) et des contenus dont l'exploitant détient les droits. Détails dans <a href="#/legal#sources">Sources et licences</a>.</p></details>
      <details><summary>Et le droit de rétractation ?</summary><p>L'accès Premium est un contenu numérique fourni immédiatement. Au moment du paiement, vous demandez cet accès immédiat et reconnaissez perdre votre droit de rétractation de 14 jours (article L221-28 du Code de la consommation).</p></details>
      <details><summary>Sur combien d'appareils ?</summary><p>Votre compte fonctionne sur tous vos appareils : ordinateur, mobile, tablette et téléviseur connecté via le navigateur. L'application s'installe aussi comme une application (PWA).</p></details>
    </div>
  </section>`;

  main.querySelector('.plans').addEventListener('click', (e) => {
    const b = e.target.closest('[data-buy]');
    if (b) checkoutModal(b.dataset.buy);
  });

  if (query.paid) await confirmPayment();
  else if (query.canceled) toast('Paiement annulé : aucun montant n\'a été débité.');
  else if (query.plan && planById(query.plan)) checkoutModal(query.plan);
}

async function confirmPayment() {
  toast('Paiement reçu : activation de votre accès Premium…');
  for (let i = 0; i < 8; i++) {
    await auth.refreshEntitlement();
    if (auth.premium) { toast('Premium activé. Bon visionnage !', 'ok'); history.replaceState(null, '', '#/premium'); return; }
    await new Promise((r) => setTimeout(r, 2000));
  }
  toast('Le paiement est en cours de validation : votre accès sera activé dans quelques instants.');
}

export async function checkoutModal(planId) {
  const plan = planById(planId);
  if (!plan) return;
  if (!auth.user) {
    const { openAuth } = await import('./account.js');
    const ok = await openAuth({ tab: 'signup', reason: 'Créez votre compte gratuit (ou connectez-vous) pour acheter un pack Premium.' });
    if (!ok) return;
  }
  const live = auth.paymentsLive;
  const soon = auth.paymentsSoon;
  const m = modal(`<div class="checkout"><span class="pill">Premium</span><h2>Pack ${esc(plan.label)}</h2>
    <p class="price">${formatPrice(plan.price)} <span class="muted">TTC, paiement unique</span></p>
    <ul class="ticks"><li>${icon('check')} ${plan.lifetime ? 'Accès Premium à vie' : `Accès Premium pendant ${esc(plan.label)}`}</li><li>${icon('check')} Sans renouvellement automatique</li><li>${icon('check')} Compte : ${esc(auth.user.email)}</li></ul>
    <form class="form">
      <label class="check"><input type="checkbox" name="waiver" required> Je demande l'accès immédiat au service et reconnais perdre mon droit de rétractation une fois l'accès ouvert.</label>
      <label class="check"><input type="checkbox" name="cgv" required> J'accepte les <a href="#/legal#cgv" data-close>conditions générales de vente</a>.</label>
      <p class="err" hidden></p>
      <button class="btn block" type="submit" ${soon ? 'disabled' : ''}>${live ? `Payer ${formatPrice(plan.price)}` : soon ? 'Paiements bientôt disponibles' : `Simuler le paiement de ${formatPrice(plan.price)}`}</button>
    </form>
    ${live ? '<p class="small muted">Vous allez être redirigé vers la page de paiement sécurisée Stripe.</p>' : soon ? '<p class="small muted">Les packs Premium seront bientôt en vente. Votre compte gratuit est déjà actif.</p>' : '<p class="demo-note">Mode démo : aucun paiement réel n\'est effectué. Configurez Stripe pour encaisser (voir le README).</p>'}
  </div>`, { label: `Paiement du pack ${plan.label}` });
  $('form', m.el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, err = $('.err', m.el);
    if (!f.waiver.checked || !f.cgv.checked) { err.textContent = 'Cochez les deux cases pour continuer.'; err.hidden = false; return; }
    const btn = $('[type=submit]', m.el);
    btn.disabled = true;
    btn.classList.add('busy');
    try {
      const r = await auth.checkout(plan.id, { waiver: true });
      if (r === 'demo') {
        m.close();
        toast(`Premium activé (${plan.label}, démo).`, 'ok');
        rerender();
      }
    } catch (x) {
      err.textContent = x.message;
      err.hidden = false;
      btn.disabled = false;
      btn.classList.remove('busy');
    }
  });
}
