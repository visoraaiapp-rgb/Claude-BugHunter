// Rubrique « Nouveautés Netflix et Prime Video » : fiches TMDB, bandes-annonces officielles
// et liens vers la plateforme qui diffuse le titre. Aucune vidéo de ces plateformes n'est lue ici.

import { $, esc, icon, toast, modal, fmtDuration, safeUrl, artFor, tmdbLogo } from '../ui.js';
import { store } from '../store.js';
import { go } from '../app.js';
import { infinite } from './browse.js';
import { tmdbList, tmdbTitle } from '../tmdb.js';
import { CATEGORIES, PROVIDER_FILTERS, SORTS, PROVIDERS } from '../tmdb-core.js';

const ATTRIBUTION = `<div class="tmdb-attr">${tmdbLogo()}<p>Fiches, images et bandes-annonces : <a href="https://www.themoviedb.org/" target="_blank" rel="noopener">TMDB</a>.
  Disponibilités par plateforme : <a href="https://www.justwatch.com/fr" target="_blank" rel="noopener">JustWatch</a>.
  Ce site utilise l'API TMDB mais n'est ni approuvé ni certifié par TMDB. STREAMIX n'est affilié ni à Netflix ni à Amazon :
  les titres de cette rubrique se regardent sur la plateforme qui les diffuse.</p></div>`;

const unconfigured = `<div class="panel soon">${icon('sparkle')}<div><h2>Bientôt disponible</h2>
  <p class="muted">Les nouveautés de Netflix et Prime Video arrivent très vite sur STREAMIX. En attendant, profitez de notre catalogue en streaming.</p>
  <a class="btn" href="#/films">Voir les films</a></div></div>`;

export async function nouveautesView({ main, query, isCurrent }) {
  if (store.profile.kids) { go('#/', { replace: true }); return; }
  const cat = CATEGORIES[query.cat] ? query.cat : 'tout';
  const provider = PROVIDER_FILTERS[query.p] ? query.p : 'all';
  const sort = SORTS[query.sort] ? query.sort : 'popular';
  const link = (o) => {
    const q = new URLSearchParams({ cat, p: provider, sort, ...o });
    if (q.get('cat') === 'tout') q.delete('cat');
    if (q.get('p') === 'all') q.delete('p');
    if (q.get('sort') === 'popular') q.delete('sort');
    return `#/nouveautes${q.toString() ? `?${q}` : ''}`;
  };
  main.innerHTML = `<section class="page wide nouveautes">
    <header class="page-head">
      <div><span class="eyebrow">Sur Netflix et Prime Video</span><h1>Nouveautés</h1>
        <p class="muted">Les films, séries, animations et documentaires du moment sur Netflix et Prime Video en France. Regardez la bande-annonce ici, puis lancez le titre sur sa plateforme. <span class="count"></span></p></div>
      <div class="filters">
        <div class="provs" role="group" aria-label="Plateforme">${Object.entries(PROVIDER_FILTERS).map(([k, v]) => `<a class="chip ${k === provider ? 'on' : ''}" href="${link({ p: k })}">${esc(v.label)}</a>`).join('')}</div>
        <label class="select"><span class="sr">Tri</span><select data-f="sort">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      </div>
    </header>
    <div class="chips" role="list">${Object.entries(CATEGORIES).map(([k, v]) => `<a role="listitem" class="chip ${k === cat ? 'on' : ''}" href="${link({ cat: k })}">${esc(v.label)}</a>`).join('')}</div>
    <div class="grid"></div><div class="status"></div><div class="sentinel"></div>
    ${ATTRIBUTION}
  </section>`;
  $('[data-f="sort"]', main).addEventListener('change', (e) => go(link({ sort: e.target.value }), { replace: true }));
  // première page : si la rubrique n'est pas encore configurée, on l'annonce au lieu d'une erreur
  try { await tmdbList({ cat, provider, sort, page: 1 }); } catch (e) {
    if (!isCurrent()) return;
    if (e.code === 'unconfigured') { $('.grid', main).outerHTML = unconfigured; $('.count', main).textContent = ''; return; }
  }
  if (!isCurrent()) return;
  infinite(main, isCurrent, (page) => tmdbList({ cat, provider, sort, page }));
}

/** Fiche d'une nouveauté. */
export async function sortieView({ main, params, isCurrent }) {
  if (store.profile.kids) { go('#/', { replace: true }); return; }
  const [type, id] = params;
  main.innerHTML = '<div class="detail loading"><div class="spinner" aria-label="Chargement"></div></div>';
  let it;
  try { it = await tmdbTitle(type, id); } catch (e) {
    if (!isCurrent()) return;
    main.innerHTML = `<section class="page empty"><h1>${e.code === 'not_found' ? 'Titre introuvable' : e.code === 'unconfigured' ? 'Bientôt disponible' : 'Fiche indisponible'}</h1>
      <p class="muted">${esc(e.code === 'not_found' ? 'Ce titre n\'existe pas ou plus.' : e.message)}</p><a class="btn" href="#/nouveautes">Toutes les nouveautés</a></section>`;
    return;
  }
  if (!isCurrent()) return;
  renderSortie(main, it);
}

function renderSortie(main, it) {
  const bg = safeUrl(it.backdrop), poster = safeUrl(it.poster);
  const facts = [
    it.year,
    it.type === 'tv' ? (it.seasons ? `${it.seasons} saison${it.seasons > 1 ? 's' : ''}` : '') : fmtDuration(it.runtime),
    it.type === 'tv' && it.episodes ? `${it.episodes} épisodes` : '',
  ].filter(Boolean);
  const pv = it.providers;
  const platformBtns = ['netflix', 'prime'].filter((k) => pv[k]).map((k) => {
    const logo = pv.stream.find((p) => PROVIDERS[k].ids.includes(p.id))?.logo;
    return `<a class="btn prov lg ${k}" href="${esc(PROVIDERS[k].search(it.originalTitle || it.title))}" target="_blank" rel="noopener">
      ${logo ? `<img src="${esc(safeUrl(logo))}" alt="" width="26" height="26">` : icon('play')} Regarder sur ${esc(PROVIDERS[k].label)}</a>`;
  }).join('');
  const others = pv.stream.filter((p) => !PROVIDERS.netflix.ids.includes(p.id) && !PROVIDERS.prime.ids.includes(p.id));
  const credits = Object.entries(it.credits || {});
  main.innerHTML = `<article class="detail sortie" data-id="${esc(it.id)}" data-title="${esc(it.title)}">
    <div class="detail-bg">${bg ? `<img src="${esc(bg)}" alt="" data-fallback class="cover">` : artFor(it, 'cover')}</div>
    <div class="detail-in">
      <div class="detail-poster" data-title="${esc(it.title)}">${poster ? `<img src="${esc(poster)}" alt="Affiche de ${esc(it.title)}" data-fallback>` : artFor(it)}</div>
      <div class="detail-info">
        <span class="eyebrow">${esc(it.kindLabel)}${it.tagline ? ` · ${esc(it.tagline)}` : ''}</span>
        <h1>${esc(it.title)}</h1>
        ${it.originalTitle ? `<p class="muted orig">${esc(it.originalTitle)}</p>` : ''}
        <p class="facts">${facts.map(esc).join(' · ')}
          ${it.certification ? `<span class="tag">${esc(/^\d+$/.test(it.certification) ? `-${it.certification}` : it.certification)}</span>` : ''}
          ${it.note ? `<span class="tag">${icon('star')} ${String(it.note).replace('.', ',')}/10</span>` : ''}</p>
        ${it.genres.length ? `<div class="chips">${it.genres.map((g) => `<span class="chip static">${esc(g)}</span>`).join('')}</div>` : ''}
        <div class="actions">
          ${platformBtns}
          ${it.trailer ? `<button class="btn ${platformBtns ? 'ghost' : 'play'} lg" data-act="trailer">${icon('play')} Bande-annonce</button>` : ''}
          <button class="btn icon ghost" data-act="share" aria-label="Partager" title="Partager">${icon('share')}</button>
        </div>
        ${!platformBtns ? `<p class="muted avail">${others.length ? `Disponible en France sur ${esc(others.map((p) => p.name).join(', '))}.` : 'Ce titre n\'est plus proposé par abonnement en France pour le moment.'}</p>` : ''}
        <div class="syn"><p>${esc(it.synopsis || 'Aucun résumé disponible en français.')}</p></div>
        ${credits.length ? `<dl class="credits">${credits.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
        ${pv.link ? `<p class="license">${icon('info')} <a href="${esc(pv.link)}" target="_blank" rel="noopener">Toutes les offres pour ce titre</a> · disponibilités : JustWatch</p>` : ''}
      </div>
    </div>
  </article>
  <section class="page wide">${ATTRIBUTION}</section>`;

  main.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'trailer') openTrailer(it);
    if (act === 'share') {
      const url = location.href;
      try {
        if (navigator.share) await navigator.share({ title: it.title, url });
        else { await navigator.clipboard.writeText(url); toast('Lien copié.'); }
      } catch { /* partage annulé */ }
    }
  });
}

function openTrailer(it) {
  const t = it.trailer;
  if (!t || !/^[\w-]{6,20}$/.test(t.key)) return;
  modal(`<div class="trailer"><iframe src="https://www.youtube-nocookie.com/embed/${t.key}?autoplay=1&rel=0&modestbranding=1"
    title="${esc(`Bande-annonce : ${it.title}`)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
    <p class="small muted">${esc(t.name)}${t.lang === 'en' ? ' (en anglais)' : ''} · vidéo YouTube</p>`, { cls: 'trailer-modal', label: `Bande-annonce de ${it.title}` });
}
