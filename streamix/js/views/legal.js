// Mentions légales, CGV des packs, confidentialité, sources et licences des contenus.
// Les champs entre crochets sont à compléter par l'exploitant avant la mise en ligne.

import { esc, tmdbLogo } from '../ui.js';
import { curated } from '../catalog.js';
import { PLANS, formatPrice } from '../plans.js';

export async function legalView({ main }) {
  const titles = await curated();
  main.innerHTML = `<section class="page narrow legal">
    <h1>Informations légales</h1>
    <nav class="scroll-links"><a href="#/legal#mentions">Mentions légales</a><a href="#/legal#cgv">Conditions de vente</a><a href="#/legal#confidentialite">Confidentialité</a><a href="#/legal#sources">Sources et licences</a></nav>

    <h2 id="mentions">Mentions légales</h2>
    <p>Éditeur du service STREAMIX : [raison sociale], [forme juridique], [adresse], [numéro SIREN/RCS], [adresse e-mail de contact]. Directeur de la publication : [nom].</p>
    <p>Hébergement : Vercel Inc. (États-Unis), [adresse de l'hébergeur]. Comptes et données : Supabase. Paiements : Stripe.</p>

    <h2 id="cgv">Conditions générales de vente des packs Premium</h2>
    <p>Les packs Premium donnent accès aux fonctionnalités Premium décrites sur la page <a href="#/premium">Premium</a> (qualité maximale, lecture sans annonce, téléchargements hors ligne, jusqu'à 5 profils, thèmes et avatars exclusifs, support prioritaire).</p>
    <ul>${PLANS.map((p) => `<li>${esc(p.label)} : ${formatPrice(p.price)} TTC${p.lifetime ? ', accès sans limite de durée tant que le service est exploité' : ''}</li>`).join('')}</ul>
    <p>Chaque pack est payé en une fois. Il n'y a ni abonnement ni renouvellement automatique : à la fin de la période, le compte repasse en offre gratuite. Un pack acheté pendant une période active prolonge celle-ci de sa durée. Le paiement est traité par Stripe ; STREAMIX ne conserve aucune donnée de carte bancaire.</p>
    <p>Droit de rétractation : l'accès Premium est un contenu numérique fourni sans support matériel, dont l'exécution commence dès le paiement. Conformément à l'article L221-28 13° du Code de la consommation, le client demande expressément cet accès immédiat et renonce à son droit de rétractation en cochant la case prévue avant le paiement.</p>
    <p>Réclamations : [adresse e-mail du support]. Médiateur de la consommation : [nom et coordonnées du médiateur].</p>

    <h2 id="confidentialite">Confidentialité</h2>
    <p>Données traitées : adresse e-mail et nom du compte (ou profil Google si vous choisissez cette connexion), historique et progression de lecture, liste et réglages, historique d'achats. Finalités : fournir le service, synchroniser vos appareils, gérer les accès Premium. Les données sont hébergées par Supabase et ne sont ni vendues ni utilisées à des fins publicitaires.</p>
    <p>Vous pouvez à tout moment consulter vos données depuis la page Compte, et demander leur rectification ou leur suppression à [adresse e-mail]. Les vidéos du domaine public sont lues depuis Internet Archive, qui reçoit alors votre adresse IP comme tout site consulté.</p>

    <h2 id="sources">Sources et licences des contenus</h2>
    <p>STREAMIX ne diffuse que des œuvres dont la diffusion est autorisée : œuvres entrées dans le domaine public, œuvres sous licence libre (Creative Commons), et contenus dont l'exploitant détient les droits. Si vous pensez qu'un titre est diffusé à tort, écrivez à [adresse e-mail] : il sera retiré après vérification.</p>
    <h3>Films libres</h3>
    <ul>${titles.map((t) => `<li><strong>${esc(t.title)}</strong>${t.year ? ` (${t.year})` : ''} — ${esc(t.license?.attribution || '')}${t.license?.url ? ` · <a href="${esc(t.license.url)}" target="_blank" rel="noopener">${esc(t.license.name)}</a>` : ''}</li>`).join('')}</ul>
    <h3>Domaine public</h3>
    <p>Les films, séries, dessins animés et documentaires des rubriques du catalogue proviennent des collections du domaine public d'Internet Archive (feature_films, classic_tv, classic_cartoons, Prelinger Archives). La fiche de chaque titre renvoie vers sa page source. Avant une exploitation commerciale à grande échelle, vérifiez le statut de chaque œuvre dans votre pays et hébergez les fichiers sur votre propre stockage (voir le README).</p>
    <h3>Rubrique Nouveautés</h3>
    <p class="tmdb-legal">${tmdbLogo()}</p>
    <p>La rubrique Nouveautés présente des films et séries proposés par Netflix et Prime Video. STREAMIX n'en diffuse aucune vidéo : chaque fiche montre la bande-annonce officielle (YouTube) et renvoie vers la plateforme qui diffuse le titre. STREAMIX n'est affilié ni à Netflix ni à Amazon ; ces noms sont des marques de leurs propriétaires. Fiches, affiches et bandes-annonces : <a href="https://www.themoviedb.org/" target="_blank" rel="noopener">TMDB</a> (ce site utilise l'API TMDB mais n'est ni approuvé ni certifié par TMDB). Disponibilités par plateforme : <a href="https://www.justwatch.com/fr" target="_blank" rel="noopener">JustWatch</a>.</p>
  </section>`;
}
