// Client de la rubrique Nouveautés : appelle le relais /api/tmdb (cache mémoire 10 min).

const memo = new Map();
const TTL = 10 * 60 * 1000;

async function get(params) {
  const qs = new URLSearchParams(params).toString();
  const hit = memo.get(qs);
  if (hit && Date.now() - hit.t < TTL) return hit.p;
  const p = fetch(`/api/tmdb?${qs}`).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    const err = new Error(j.error === 'tmdb_unconfigured' ? 'La rubrique Nouveautés arrive bientôt.' : 'Les nouveautés ne répondent pas pour le moment.');
    err.code = j.error === 'tmdb_unconfigured' ? 'unconfigured' : r.status === 404 ? 'not_found' : 'error';
    throw err;
  });
  memo.set(qs, { t: Date.now(), p });
  p.catch(() => memo.delete(qs));
  return p;
}

export const tmdbList = ({ cat = 'tout', provider = 'all', sort = 'popular', page = 1 } = {}) =>
  get({ route: 'list', cat, provider, sort, page });

export const tmdbTitle = (type, id) => get({ route: 'title', type, id });
