import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDiscover, detailUrl, normalizeListItem, mergeLists, pickTrailer, providersFR, normalizeDetail, img } from '../js/tmdb-core.js';
import { handle, tmdbFetch } from '../api/tmdb.js';

const TODAY = new Date('2026-12-26T10:00:00Z');

test('requêtes discover : plateformes, région, dates et genres', () => {
  const [movie, tv] = buildDiscover({ cat: 'tout', today: TODAY });
  const m = new URL(movie.url).searchParams, t = new URL(tv.url).searchParams;
  assert.equal(movie.type, 'movie');
  assert.equal(m.get('watch_region'), 'FR');
  assert.equal(m.get('with_watch_providers'), '8|119');
  assert.equal(m.get('with_watch_monetization_types'), 'flatrate');
  assert.equal(m.get('language'), 'fr-FR');
  assert.equal(m.get('primary_release_date.gte'), '2025-12-26');
  assert.equal(m.get('primary_release_date.lte'), '2026-12-26');
  assert.equal(m.get('sort_by'), 'popularity.desc');
  assert.equal(t.get('air_date.gte'), '2026-08-28');
  assert.equal(t.get('first_air_date.gte'), '2021-12-27');
  assert.equal(t.get('without_genres'), '10763,10766,10767');

  const [nf] = buildDiscover({ cat: 'films', provider: 'netflix', sort: 'recent', page: 3, today: TODAY });
  const n = new URL(nf.url).searchParams;
  assert.equal(n.get('with_watch_providers'), '8');
  assert.equal(n.get('without_genres'), '16,99');
  assert.equal(n.get('sort_by'), 'primary_release_date.desc');
  assert.equal(n.get('vote_count.gte'), '10');
  assert.equal(n.get('page'), '3');

  const anim = buildDiscover({ cat: 'animation', provider: 'prime', today: TODAY });
  assert.deepEqual(anim.map((q) => q.type), ['movie', 'tv']);
  assert.ok(anim.every((q) => new URL(q.url).searchParams.get('with_genres') === '16'));
  assert.equal(new URL(anim[0].url).searchParams.get('with_watch_providers'), '119');

  assert.equal(new URL(buildDiscover({ page: 9999, today: TODAY })[0].url).searchParams.get('page'), '500');
  assert.throws(() => buildDiscover({ cat: 'x' }), /invalide/);
  assert.throws(() => buildDiscover({ provider: 'disney' }), /invalide/);
});

test('adresse de fiche validée', () => {
  assert.match(detailUrl('movie', 550), /\/movie\/550\?.*append_to_response=videos%2Ccredits%2Cwatch%2Fproviders%2Crelease_dates/);
  assert.match(detailUrl('tv', '1399'), /\/tv\/1399\?.*aggregate_credits/);
  assert.throws(() => detailUrl('person', 1));
  assert.throws(() => detailUrl('movie', '1;drop'));
});

test('images TMDB : chemin validé', () => {
  assert.equal(img('/abc.jpg', 'w342'), 'https://image.tmdb.org/t/p/w342/abc.jpg');
  assert.equal(img(null, 'w342'), '');
  assert.equal(img('https://evil.example/x.jpg', 'w342'), '');
});

test('cartes : film, série, animation, documentaire', () => {
  const m = normalizeListItem('movie', { id: 1, title: 'Le Film', release_date: '2026-05-01', genre_ids: [28], poster_path: '/p.jpg', vote_average: 7.36, vote_count: 120, popularity: 50 });
  assert.equal(m.id, 'tmdb:movie:1');
  assert.equal(m.href, '#/nouveautes/movie/1');
  assert.equal(m.kindLabel, 'Film');
  assert.equal(m.year, 2026);
  assert.equal(m.note, 7.4);
  assert.equal(m.poster, 'https://image.tmdb.org/t/p/w342/p.jpg');
  const s = normalizeListItem('tv', { id: 2, name: 'La Série', first_air_date: '2025-01-10', genre_ids: [18], vote_count: 0 });
  assert.equal(s.kindLabel, 'Série');
  assert.equal(s.note, null);
  assert.equal(normalizeListItem('tv', { id: 3, name: 'A', genre_ids: [16] }).kindLabel, 'Animation');
  assert.equal(normalizeListItem('movie', { id: 4, title: 'D', genre_ids: [99] }).kindLabel, 'Documentaire');
  assert.equal(normalizeListItem('movie', { id: 5 }).title, 'Sans titre');
});

test('fusion films + séries par popularité', () => {
  const r = mergeLists([
    { type: 'movie', data: { results: [{ id: 1, title: 'A', popularity: 10 }, { id: 2, title: 'B', popularity: 90 }], total_results: 40, total_pages: 2 } },
    { type: 'tv', data: { results: [{ id: 3, name: 'C', popularity: 50 }], total_results: 15, total_pages: 1 } },
  ], { provider: 'netflix', page: 1 });
  assert.deepEqual(r.items.map((x) => x.title), ['B', 'C', 'A']);
  assert.equal(r.total, 55);
  assert.equal(r.totalPages, 2);
  assert.ok(r.items.every((x) => x.tag === 'Netflix'));
  assert.equal(mergeLists([{ type: 'movie', data: { results: [{ id: 1, title: 'A' }] } }], { provider: 'all' }).items[0].tag, '');
  const rec = mergeLists([
    { type: 'movie', data: { results: [{ id: 1, title: 'Ancien', release_date: '2026-03-01', popularity: 99 }, { id: 2, title: 'Sans date', popularity: 50 }] } },
    { type: 'tv', data: { results: [{ id: 3, name: 'Récent', first_air_date: '2026-12-20', popularity: 5 }] } },
  ], { sort: 'recent' });
  assert.deepEqual(rec.items.map((x) => x.title), ['Récent', 'Ancien', 'Sans date']);
});

test('bande-annonce : française et officielle d\'abord, YouTube seulement', () => {
  const t = pickTrailer([
    { site: 'YouTube', key: 'enTrailer01', type: 'Trailer', iso_639_1: 'en', official: true, name: 'Official Trailer' },
    { site: 'YouTube', key: 'frTeaser001', type: 'Teaser', iso_639_1: 'fr', official: true },
    { site: 'YouTube', key: 'frTrailer01', type: 'Trailer', iso_639_1: 'fr', official: true, name: 'Bande-annonce VF' },
    { site: 'Vimeo', key: 'vimeo123456', type: 'Trailer', iso_639_1: 'fr' },
    { site: 'YouTube', key: 'bad key<>', type: 'Trailer', iso_639_1: 'fr' },
  ]);
  assert.deepEqual(t, { key: 'frTrailer01', name: 'Bande-annonce VF', lang: 'fr' });
  assert.equal(pickTrailer([{ site: 'YouTube', key: 'clip0000001', type: 'Clip' }]), null);
  assert.equal(pickTrailer(undefined), null);
});

test('disponibilités en France : Netflix (offre avec pub comprise) et Prime Video', () => {
  const p = providersFR({ results: { FR: {
    link: 'https://www.themoviedb.org/movie/1/watch?locale=FR',
    flatrate: [{ provider_id: 1796, provider_name: 'Netflix basic with Ads', logo_path: '/n.jpg' }, { provider_id: 337, provider_name: 'Disney Plus', logo_path: '/d.jpg' }],
    ads: [{ provider_id: 2100, provider_name: 'Amazon Prime Video with Ads', logo_path: '/a.jpg' }],
  }, US: { flatrate: [{ provider_id: 8 }] } } });
  assert.equal(p.netflix, true);
  assert.equal(p.prime, true);
  assert.equal(p.stream.length, 3);
  assert.equal(p.link, 'https://www.themoviedb.org/movie/1/watch?locale=FR');
  const none = providersFR({ results: { US: { flatrate: [{ provider_id: 8 }] } } });
  assert.deepEqual([none.netflix, none.prime, none.stream.length, none.link], [false, false, 0, '']);
  assert.equal(providersFR({ results: { FR: { link: 'javascript:alert(1)' } } }).link, '');
});

test('fiche film complète', () => {
  const d = normalizeDetail('movie', {
    id: 7, title: 'Le Film', original_title: 'The Movie', release_date: '2026-03-04', runtime: 128, tagline: 'Une accroche',
    genres: [{ id: 28, name: 'Action' }], overview: 'Résumé.', vote_average: 6.84, vote_count: 900, poster_path: '/p.jpg', backdrop_path: '/b.jpg',
    credits: { crew: [{ job: 'Director', name: 'Réa Lisatrice' }, { job: 'Writer', name: 'X' }], cast: [{ name: 'A' }, { name: 'B' }] },
    videos: { results: [{ site: 'YouTube', key: 'abcdefghijk', type: 'Trailer', iso_639_1: 'fr' }] },
    'watch/providers': { results: { FR: { flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.jpg' }] } } },
    release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [{ certification: '' }, { certification: '12' }] }] },
  });
  assert.equal(d.title, 'Le Film');
  assert.equal(d.originalTitle, 'The Movie');
  assert.equal(d.runtime, 7680);
  assert.equal(d.note, 6.8);
  assert.equal(d.certification, '12');
  assert.deepEqual(d.credits, { 'Réalisation': 'Réa Lisatrice', Avec: 'A, B' });
  assert.equal(d.trailer.key, 'abcdefghijk');
  assert.equal(d.providers.netflix, true);
  assert.equal(d.poster, 'https://image.tmdb.org/t/p/w500/p.jpg');
});

test('fiche série complète', () => {
  const d = normalizeDetail('tv', {
    id: 9, name: 'La Série', original_name: 'La Série', first_air_date: '2024-09-01', number_of_seasons: 3, number_of_episodes: 24, episode_run_time: [45],
    genres: [{ id: 16, name: 'Animation' }], created_by: [{ name: 'C1' }], aggregate_credits: { cast: [{ name: 'V1' }] },
    content_ratings: { results: [{ iso_3166_1: 'FR', rating: '10' }] }, 'watch/providers': { results: { FR: { flatrate: [{ provider_id: 119, provider_name: 'Amazon Prime Video' }] } } },
  });
  assert.equal(d.kindLabel, 'Animation');
  assert.equal(d.originalTitle, '');
  assert.equal(d.seasons, 3);
  assert.equal(d.episodes, 24);
  assert.equal(d.runtime, 2700);
  assert.equal(d.certification, '10');
  assert.deepEqual(d.credits, { 'Création': 'C1', Avec: 'V1' });
  assert.equal(d.providers.prime, true);
  assert.equal(d.trailer, null);
});

// ----- relais serveur -----
const req = (qs) => new Request(`https://streamix.example/api/tmdb?${qs}`);
const fakeFetch = (routes, seen = []) => async (u) => {
  seen.push(u);
  const path = new URL(u).pathname;
  for (const [re, body, status = 200] of routes) if (re.test(path)) return new Response(JSON.stringify(body), { status });
  return new Response('{}', { status: 404 });
};

test('relais : 503 sans clé, 400 sur paramètres invalides', async () => {
  const r = await handle(req('route=list'), { key: '' });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, 'tmdb_unconfigured');
  assert.equal((await handle(req('route=list&cat=x'), { key: 'k', fetchImpl: fakeFetch([]) })).status, 400);
  assert.equal((await handle(req('route=title&type=movie&id=abc'), { key: 'k', fetchImpl: fakeFetch([]) })).status, 400);
  assert.equal((await handle(req('route=hack'), { key: 'k', fetchImpl: fakeFetch([]) })).status, 400);
});

test('relais : liste fusionnée, mise en cache CDN', async () => {
  const seen = [];
  const f = fakeFetch([
    [/\/discover\/movie$/, { results: [{ id: 1, title: 'Film', popularity: 5 }], total_results: 1, total_pages: 1 }],
    [/\/discover\/tv$/, { results: [{ id: 2, name: 'Série', popularity: 9 }], total_results: 1, total_pages: 1 }],
  ], seen);
  const r = await handle(req('route=list&cat=tout&provider=all&page=1'), { key: 'abc123', fetchImpl: f, today: TODAY });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /s-maxage=3600/);
  const j = await r.json();
  assert.deepEqual(j.items.map((x) => x.title), ['Série', 'Film']);
  assert.equal(j.total, 2);
  assert.equal(seen.length, 2);
  assert.equal(new URL(seen[0]).searchParams.get('api_key'), 'abc123', 'clé v3 en paramètre');
});

test('relais : fiche, 404 et clé refusée', async () => {
  const f = fakeFetch([[/\/movie\/7$/, { id: 7, title: 'Le Film' }], [/\/movie\/8$/, {}, 404], [/\/tv\/1$/, {}, 401]]);
  const ok = await handle(req('route=title&type=movie&id=7'), { key: 'k', fetchImpl: f });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).title, 'Le Film');
  assert.equal((await handle(req('route=title&type=movie&id=8'), { key: 'k', fetchImpl: f })).status, 404);
  const bad = await handle(req('route=title&type=tv&id=1'), { key: 'k', fetchImpl: f });
  assert.equal(bad.status, 502);
  assert.equal((await bad.json()).error, 'tmdb_key_invalid');
});

test('relais : jeton v4 envoyé en en-tête Bearer, jamais dans l\'adresse', async () => {
  let sent;
  await tmdbFetch('https://api.themoviedb.org/3/movie/1?language=fr-FR', 'eyJhbGciOiJIUzI1NiJ9.x.y', async (u, o) => { sent = { u: String(u), o }; return new Response('{}'); });
  assert.equal(sent.o.headers.Authorization, 'Bearer eyJhbGciOiJIUzI1NiJ9.x.y');
  assert.ok(!sent.u.includes('api_key'));
});
