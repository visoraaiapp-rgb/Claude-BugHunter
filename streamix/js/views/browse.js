// Catalogue par rubrique (films, séries, animation, documentaires) avec filtres, et recherche.

import { $, esc, card, skeletonCards, icon } from '../ui.js';
import { store } from '../store.js';
import { SECTIONS, GENRES, SORTS, DECADES, browse, curated, search } from '../catalog.js';
import { go } from '../app.js';

const INTRO = {
  films: 'Classiques du domaine public, films libres en HD et pépites oubliées.',
  series: 'Séries télévisées des années 1940 à 1960, épisode par épisode.',
  animation: 'Dessins animés classiques de l\'âge d\'or et courts métrages d\'animation.',
  documentaires: 'Films d\'archives, actualités et documentaires historiques.',
};

/** Grille paginée par défilement infini. */
export function infinite(main, isCurrent, fetchPage, firstItems = []) {
  const grid = $('.grid', main), sentinel = $('.sentinel', main), status = $('.status', main);
  let page = 1, loading = false, done = false, count = 0;
  const load = async () => {
    if (loading || done) return;
    loading = true;
    status.innerHTML = '';
    if (page === 1 && !firstItems.length) grid.innerHTML = skeletonCards(18);
    try {
      const r = await fetchPage(page);
      if (!isCurrent()) return;
      if (page === 1) grid.innerHTML = firstItems.map((x) => card(x)).join('');
      grid.insertAdjacentHTML('beforeend', r.items.map((x) => card(x)).join(''));
      count += r.items.length;
      $('.count', main) && ($('.count', main).textContent = r.total ? `${(r.total + firstItems.length).toLocaleString('fr-FR')} titres` : '');
      done = r.items.length === 0 || count >= r.total;
      page += 1;
      if (!count && !firstItems.length) status.innerHTML = '<p class="muted">Aucun titre ne correspond à ces critères.</p>';
    } catch {
      if (!isCurrent()) return;
      if (page === 1) grid.innerHTML = firstItems.map((x) => card(x)).join('');
      status.innerHTML = '<p class="muted">Le catalogue ne répond pas. <button class="link" data-retry>Réessayer</button></p>';
      $('[data-retry]', status).addEventListener('click', load);
    } finally {
      loading = false;
    }
  };
  const io = new IntersectionObserver((en) => { if (en[0].isIntersecting && isCurrent()) load(); }, { rootMargin: '800px 0px' });
  io.observe(sentinel);
  load();
}

export async function browseView({ main, params, query, isCurrent }) {
  const section = params[0];
  if (store.profile.kids && section !== 'animation') { go('#/animation', { replace: true }); return; }
  const S = SECTIONS[section];
  const genre = query.genre || '', decade = query.decade || '', sort = query.sort || 'popular';
  const sel = (name, opts, cur, all) => `<label class="select"><span class="sr">${name}</span><select data-f="${name}">${all ? `<option value="">${all}</option>` : ''}${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  main.innerHTML = `<section class="page wide">
    <header class="page-head">
      <div><h1>${esc(S.label)}</h1><p class="muted">${esc(INTRO[section])} <span class="count"></span></p></div>
      <div class="filters">
        ${section === 'films' ? sel('genre', GENRES.map((g) => [g.id, g.label]), genre, 'Tous les genres') : ''}
        ${sel('decade', DECADES.map((d) => [d, `Années ${d}`]), decade, 'Toutes les époques')}
        ${sel('sort', SORTS.map((s) => [s.id, s.label]), sort)}
      </div>
    </header>
    ${section === 'films' ? `<div class="chips" role="list">${['', ...GENRES.map((g) => g.id)].map((g) => `<a role="listitem" class="chip ${g === genre ? 'on' : ''}" href="#/films${g ? `?genre=${g}` : ''}">${esc(g ? GENRES.find((x) => x.id === g).label : 'Tout')}</a>`).join('')}</div>` : ''}
    <div class="grid"></div><div class="status"></div><div class="sentinel"></div></section>`;
  $('.filters', main).addEventListener('change', (e) => {
    const q = new URLSearchParams({ genre, decade, sort });
    q.set(e.target.dataset.f, e.target.value);
    for (const [k, v] of [...q]) if (!v || (k === 'sort' && v === 'popular')) q.delete(k);
    go(`#/${section}${q.toString() ? `?${q}` : ''}`, { replace: true });
  });
  // les films libres maison apparaissent en tête des films (sans filtre)
  let first = [];
  if (section === 'films' && !genre && !decade && sort === 'popular') first = await curated();
  if (section === 'animation' && store.profile.kids) first = (await curated()).filter((x) => x.kids);
  if (!isCurrent()) return;
  infinite(main, isCurrent, (page) => browse({ section, genre, decade, sort, page, rows: 36, kids: store.profile.kids }), first);
}

export async function searchView({ main, query, isCurrent }) {
  const q = (query.q || '').trim();
  const input = $('#search-input');
  if (input && document.activeElement !== input) input.value = q;
  if (!q) {
    const recent = store.data.searches;
    main.innerHTML = `<section class="page wide"><h1>Recherche</h1>
      <form class="search big" id="search-page"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input name="q" type="search" placeholder="Un titre, un genre, une année (ex. 1968)…" autofocus></form>
      ${recent.length ? `<h2>Recherches récentes</h2><div class="chips">${recent.map((r) => `<a class="chip" href="#/recherche?q=${encodeURIComponent(r)}">${icon('history')} ${esc(r)}</a>`).join('')}</div>` : ''}
      <h2>Idées</h2><div class="chips">${['Nosferatu', 'Charlie Chaplin', 'Buster Keaton', 'Superman', 'western', 'science fiction', '1950', 'Sherlock Holmes'].map((r) => `<a class="chip" href="#/recherche?q=${encodeURIComponent(r)}">${esc(r)}</a>`).join('')}</div></section>`;
    $('#search-page', main).addEventListener('submit', (e) => {
      e.preventDefault();
      const v = e.target.q.value.trim();
      if (v) { store.addSearch(v); go(`#/recherche?q=${encodeURIComponent(v)}`); }
    });
    return;
  }
  main.innerHTML = `<section class="page wide"><header class="page-head"><div><h1>Résultats pour « ${esc(q)} »</h1><p class="muted count"></p></div></header>
    <div class="grid"></div><div class="status"></div><div class="sentinel"></div></section>`;
  infinite(main, isCurrent, (page) => search(q, { kids: store.profile.kids, page }));
}
