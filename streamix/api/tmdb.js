// GET /api/tmdb : relais vers l'API TMDB pour la rubrique Nouveautés (la clé reste côté serveur).
//   ?route=list&cat=tout|films|series|animation|documentaires&provider=all|netflix|prime&sort=popular|recent&page=1
//   ?route=title&type=movie|tv&id=123
// Les réponses sont mises en cache par le CDN de Vercel (1 h, puis rafraîchies en arrière-plan).
import { env, json } from './_lib.js';
import { buildDiscover, detailUrl, mergeLists, normalizeDetail } from '../js/tmdb-core.js';

const CACHE = { 'Cache-Control': 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400' };

/** Appel TMDB avec une clé v3 (paramètre api_key) ou un jeton de lecture v4 (en-tête Bearer). */
export async function tmdbFetch(url, key, fetchImpl = fetch) {
  const u = new URL(url);
  const headers = { Accept: 'application/json' };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  else u.searchParams.set('api_key', key);
  const r = await fetchImpl(u, { headers, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw Object.assign(new Error(`TMDB ${r.status}`), { status: r.status });
  return r.json();
}

export async function handle(request, { key = env('TMDB_API_KEY'), fetchImpl = fetch, today = new Date() } = {}) {
  if (!key) return json({ error: 'tmdb_unconfigured' }, 503, { 'Cache-Control': 'public, max-age=60' });
  const q = new URL(request.url).searchParams;
  try {
    if (q.get('route') === 'list') {
      const opts = { cat: q.get('cat') || 'tout', provider: q.get('provider') || 'all', sort: q.get('sort') || 'popular', page: +q.get('page') || 1 };
      const queries = buildDiscover({ ...opts, today });
      const data = await Promise.all(queries.map((x) => tmdbFetch(x.url, key, fetchImpl)));
      return json(mergeLists(queries.map((x, i) => ({ type: x.type, data: data[i] })), opts), 200, CACHE);
    }
    if (q.get('route') === 'title') {
      const type = q.get('type'), id = q.get('id');
      const d = await tmdbFetch(detailUrl(type, id), key, fetchImpl);
      return json(normalizeDetail(type, d), 200, CACHE);
    }
    return json({ error: 'route inconnue' }, 400);
  } catch (e) {
    if (e.status === 400) return json({ error: e.message }, 400);
    if (e.status === 404) return json({ error: 'introuvable' }, 404, CACHE);
    if (e.status === 401) return json({ error: 'tmdb_key_invalid' }, 502);
    return json({ error: 'tmdb_unavailable' }, 502);
  }
}

export function GET(request) {
  return handle(request);
}
