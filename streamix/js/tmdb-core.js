// Nouveautés Netflix et Prime Video : construction des requêtes TMDB et mise en forme des réponses.
// Module pur, partagé par la fonction serveur (api/tmdb.js), le navigateur et les tests.
// Données : TMDB (fiches, images, bandes-annonces) ; disponibilités par plateforme : JustWatch, via TMDB.

export const TMDB_API = 'https://api.themoviedb.org/3';
export const TMDB_IMG = 'https://image.tmdb.org/t/p';
export const REGION = 'FR';
export const LANGUAGE = 'fr-FR';

/** Plateformes suivies. `ids` : identifiants TMDB des offres (avec et sans publicité). */
export const PROVIDERS = {
  netflix: { label: 'Netflix', ids: [8, 1796], search: (q) => `https://www.netflix.com/search?q=${encodeURIComponent(q)}` },
  prime: { label: 'Prime Video', ids: [119, 2100], search: (q) => `https://www.primevideo.com/search/ref=atv_nb_sr?phrase=${encodeURIComponent(q)}` },
};
export const PROVIDER_FILTERS = {
  all: { label: 'Netflix et Prime Video', ids: [8, 119] },
  netflix: { label: 'Netflix', ids: [8] },
  prime: { label: 'Prime Video', ids: [119] },
};

// Genres TMDB : 16 animation, 99 documentaire, 10763 actualités, 10766 feuilletons quotidiens, 10767 talk-shows.
export const CATEGORIES = {
  tout: { label: 'Tout', queries: [{ type: 'movie' }, { type: 'tv', without: '10763,10766,10767' }] },
  films: { label: 'Films', queries: [{ type: 'movie', without: '16,99' }] },
  series: { label: 'Séries', queries: [{ type: 'tv', without: '16,99,10763,10766,10767' }] },
  animation: { label: 'Animation', queries: [{ type: 'movie', with: '16' }, { type: 'tv', with: '16' }] },
  documentaires: { label: 'Documentaires', queries: [{ type: 'movie', with: '99' }, { type: 'tv', with: '99' }] },
};
export const SORTS = { popular: 'Les plus populaires', recent: 'Les plus récents' };

const DAY = 86400000;
const isoDay = (d) => d.toISOString().slice(0, 10);

/**
 * Requêtes « discover » pour une page de la rubrique.
 * Films sortis depuis un an ; séries dont un épisode est sorti depuis quatre mois
 * et lancées depuis moins de cinq ans (écarte les séries au long cours comme les feuilletons ou le catch).
 */
export function buildDiscover({ cat = 'tout', provider = 'all', sort = 'popular', page = 1, today = new Date() } = {}) {
  const C = CATEGORIES[cat], P = PROVIDER_FILTERS[provider];
  if (!C || !P || !SORTS[sort]) throw Object.assign(new Error('paramètre invalide'), { status: 400 });
  const p = Math.min(Math.max(1, Math.trunc(+page) || 1), 500);
  const end = isoDay(today);
  return C.queries.map((q) => {
    const params = new URLSearchParams({
      language: LANGUAGE,
      watch_region: REGION,
      with_watch_providers: P.ids.join('|'),
      with_watch_monetization_types: 'flatrate',
      include_adult: 'false',
      page: String(p),
    });
    if (q.type === 'movie') {
      params.set('primary_release_date.gte', isoDay(new Date(today - 365 * DAY)));
      params.set('primary_release_date.lte', end);
      params.set('sort_by', sort === 'recent' ? 'primary_release_date.desc' : 'popularity.desc');
    } else {
      params.set('air_date.gte', isoDay(new Date(today - 120 * DAY)));
      params.set('air_date.lte', end);
      params.set('first_air_date.gte', isoDay(new Date(today - 5 * 365 * DAY)));
      params.set('sort_by', sort === 'recent' ? 'first_air_date.desc' : 'popularity.desc');
    }
    if (sort === 'recent') params.set('vote_count.gte', '10'); // écarte les fiches vides
    if (q.with) params.set('with_genres', q.with);
    if (q.without) params.set('without_genres', q.without);
    return { type: q.type, url: `${TMDB_API}/discover/${q.type}?${params}` };
  });
}

/** Adresse de la fiche complète d'un film ou d'une série. */
export function detailUrl(type, id) {
  if (!['movie', 'tv'].includes(type) || !/^\d{1,9}$/.test(String(id))) throw Object.assign(new Error('titre invalide'), { status: 400 });
  const extra = type === 'movie' ? 'videos,credits,watch/providers,release_dates' : 'videos,aggregate_credits,watch/providers,content_ratings';
  const params = new URLSearchParams({ language: LANGUAGE, append_to_response: extra, include_video_language: 'fr,en,null' });
  return `${TMDB_API}/${type}/${id}?${params}`;
}

export const img = (path, size) => (typeof path === 'string' && /^\/[\w.-]+$/.test(path) ? `${TMDB_IMG}/${size}${path}` : '');
const yearOf = (d) => (/^\d{4}/.test(d || '') ? +d.slice(0, 4) : null);

function kindLabel(type, genreIds = []) {
  if (genreIds.includes(16)) return 'Animation';
  if (genreIds.includes(99)) return 'Documentaire';
  return type === 'movie' ? 'Film' : 'Série';
}

/** Un résultat de liste TMDB → carte STREAMIX. */
export function normalizeListItem(type, r, tag = '') {
  const title = (type === 'movie' ? r.title || r.original_title : r.name || r.original_name) || 'Sans titre';
  return {
    id: `tmdb:${type}:${r.id}`,
    href: `#/nouveautes/${type}/${r.id}`,
    source: 'tmdb',
    type,
    tmdbId: r.id,
    title,
    year: yearOf(type === 'movie' ? r.release_date : r.first_air_date),
    date: /^\d{4}-\d{2}-\d{2}$/.test((type === 'movie' ? r.release_date : r.first_air_date) || '') ? (type === 'movie' ? r.release_date : r.first_air_date) : '',
    kindLabel: kindLabel(type, r.genre_ids),
    poster: img(r.poster_path, 'w342'),
    backdrop: img(r.backdrop_path, 'w1280'),
    note: typeof r.vote_average === 'number' && r.vote_count > 0 ? Math.round(r.vote_average * 10) / 10 : null,
    popularity: r.popularity || 0,
    tag,
  };
}

/**
 * Fusionne les pages films et séries d'une même page de rubrique, par popularité
 * (ou par date pour le tri « récents »).
 */
export function mergeLists(parts, { provider = 'all', sort = 'popular', page = 1 } = {}) {
  const tag = provider === 'all' ? '' : PROVIDER_FILTERS[provider]?.label || '';
  const items = parts.flatMap(({ type, data }) => (data?.results || []).map((r) => normalizeListItem(type, r, tag)));
  if (sort === 'recent') items.sort((a, b) => b.date.localeCompare(a.date) || b.popularity - a.popularity);
  else items.sort((a, b) => b.popularity - a.popularity);
  const total = parts.reduce((n, { data }) => n + Math.min(data?.total_results || 0, 10000), 0);
  const totalPages = Math.min(500, Math.max(0, ...parts.map(({ data }) => data?.total_pages || 0)));
  return { items, page, total, totalPages };
}

/** Bande-annonce YouTube : bande-annonce avant teaser, français avant anglais, officielle d'abord. */
export function pickTrailer(videos = []) {
  const yt = videos.filter((v) => v.site === 'YouTube' && /^[\w-]{6,20}$/.test(v.key || '') && ['Trailer', 'Teaser'].includes(v.type));
  const score = (v) => (v.type === 'Trailer' ? 4 : 0) + (v.iso_639_1 === 'fr' ? 2 : 0) + (v.official ? 1 : 0);
  const best = yt.sort((a, b) => score(b) - score(a))[0];
  return best ? { key: best.key, name: best.name || 'Bande-annonce', lang: best.iso_639_1 || '' } : null;
}

/** Disponibilité en France : plateformes par abonnement, et si Netflix ou Prime Video en fait partie. */
export function providersFR(wp) {
  const fr = wp?.results?.[REGION];
  const stream = [...(fr?.flatrate || []), ...(fr?.ads || [])]
    .filter((p, i, a) => a.findIndex((x) => x.provider_id === p.provider_id) === i)
    .map((p) => ({ id: p.provider_id, name: p.provider_name, logo: img(p.logo_path, 'w92') }));
  const has = (k) => stream.some((p) => PROVIDERS[k].ids.includes(p.id));
  return { link: typeof fr?.link === 'string' && fr.link.startsWith('https://') ? fr.link : '', stream, netflix: has('netflix'), prime: has('prime') };
}

function certificationFR(type, d) {
  if (type === 'movie') {
    const fr = d.release_dates?.results?.find((x) => x.iso_3166_1 === REGION);
    return fr?.release_dates?.map((x) => x.certification).find(Boolean) || '';
  }
  return d.content_ratings?.results?.find((x) => x.iso_3166_1 === REGION)?.rating || '';
}

/** Fiche TMDB complète → fiche STREAMIX. */
export function normalizeDetail(type, d) {
  const title = (type === 'movie' ? d.title || d.original_title : d.name || d.original_name) || 'Sans titre';
  const original = type === 'movie' ? d.original_title : d.original_name;
  const genreIds = (d.genres || []).map((g) => g.id);
  const credits = {};
  if (type === 'movie') {
    const dir = (d.credits?.crew || []).filter((c) => c.job === 'Director').map((c) => c.name);
    if (dir.length) credits['Réalisation'] = dir.slice(0, 3).join(', ');
  } else if (d.created_by?.length) {
    credits['Création'] = d.created_by.slice(0, 3).map((c) => c.name).join(', ');
  }
  const cast = (type === 'movie' ? d.credits?.cast : d.aggregate_credits?.cast) || [];
  if (cast.length) credits['Avec'] = cast.slice(0, 6).map((c) => c.name).join(', ');
  const runtime = type === 'movie' ? d.runtime || 0 : d.episode_run_time?.[0] || 0;
  return {
    id: `tmdb:${type}:${d.id}`,
    source: 'tmdb',
    type,
    tmdbId: d.id,
    title,
    originalTitle: original && original !== title ? original : '',
    year: yearOf(type === 'movie' ? d.release_date : d.first_air_date),
    kindLabel: kindLabel(type, genreIds),
    genres: (d.genres || []).map((g) => g.name).filter(Boolean),
    synopsis: d.overview || '',
    tagline: d.tagline || '',
    runtime: runtime * 60,
    seasons: type === 'tv' ? d.number_of_seasons || 0 : 0,
    episodes: type === 'tv' ? d.number_of_episodes || 0 : 0,
    note: typeof d.vote_average === 'number' && d.vote_count > 0 ? Math.round(d.vote_average * 10) / 10 : null,
    certification: certificationFR(type, d),
    poster: img(d.poster_path, 'w500'),
    backdrop: img(d.backdrop_path, 'w1280'),
    credits,
    trailer: pickTrailer(d.videos?.results),
    providers: providersFR(d['watch/providers']),
  };
}
