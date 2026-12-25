// Catalogue STREAMIX : contenus légaux uniquement.
//  - catalogue maison (data/catalog.json) : films libres et vos propres vidéos, avec sources HLS/MP4 ;
//  - Internet Archive : collections du domaine public (films, séries TV, dessins animés, archives).
// Aucune source de copie non autorisée n'est utilisée ni prévue.

export const IA = 'https://archive.org';

export const SECTIONS = {
  films: { label: 'Films', kind: 'film', q: 'collection:feature_films' },
  series: { label: 'Séries', kind: 'serie', q: 'collection:classic_tv' },
  animation: { label: 'Animation', kind: 'animation', q: 'collection:classic_cartoons' },
  documentaires: { label: 'Documentaires', kind: 'documentaire', q: 'collection:prelinger' },
};

export const KIND_LABEL = { film: 'Film', serie: 'Série', animation: 'Animation', documentaire: 'Documentaire' };

export const GENRES = [
  { id: 'action', label: 'Action et aventure', q: 'subject:(action OR adventure)' },
  { id: 'comedie', label: 'Comédie', q: 'subject:(comedy)' },
  { id: 'drame', label: 'Drame', q: 'subject:(drama)' },
  { id: 'horreur', label: 'Horreur', q: 'subject:(horror)' },
  { id: 'sf', label: 'Science-fiction', q: 'subject:("science fiction" OR sci-fi OR scifi)' },
  { id: 'noir', label: 'Policier et film noir', q: 'subject:("film noir" OR crime OR mystery OR detective)' },
  { id: 'western', label: 'Western', q: 'subject:(western)' },
  { id: 'romance', label: 'Romance', q: 'subject:(romance OR romantic)' },
  { id: 'guerre', label: 'Guerre', q: 'subject:(war)' },
  { id: 'muet', label: 'Cinéma muet', q: 'subject:(silent)' },
  { id: 'famille', label: 'Famille', q: 'subject:(family OR children)' },
  { id: 'musical', label: 'Comédie musicale', q: 'subject:(musical OR music)' },
];

const GENRE_WORDS = [
  [/horror|horreur/i, 'Horreur'], [/science ?fiction|sci-?fi/i, 'Science-fiction'], [/film noir|noir/i, 'Film noir'],
  [/comed/i, 'Comédie'], [/drama/i, 'Drame'], [/western/i, 'Western'], [/romance|romantic/i, 'Romance'],
  [/war\b/i, 'Guerre'], [/silent/i, 'Muet'], [/crime|detective|mystery/i, 'Policier'], [/adventure/i, 'Aventure'],
  [/action/i, 'Action'], [/musical/i, 'Musical'], [/animation|cartoon/i, 'Animation'], [/thriller|suspense/i, 'Thriller'],
  [/documentary|documentaire/i, 'Documentaire'], [/family|children/i, 'Famille'], [/fantasy/i, 'Fantastique'],
];

export const SORTS = [
  { id: 'popular', label: 'Les plus vus', ia: 'downloads desc' },
  { id: 'week', label: 'Tendance de la semaine', ia: 'week desc' },
  { id: 'rating', label: 'Les mieux notés', ia: 'avg_rating desc' },
  { id: 'newest', label: 'Les plus récents', ia: 'year desc' },
  { id: 'oldest', label: 'Les plus anciens', ia: 'year asc' },
  { id: 'title', label: 'Titre de A à Z', ia: 'titleSorter asc' },
  { id: 'added', label: 'Ajoutés récemment', ia: 'addeddate desc' },
];

export const DECADES = [1900, 1910, 1920, 1930, 1940, 1950, 1960, 1970, 1980];

// Exclut les contenus pour adultes, présents dans certaines collections ouvertes.
const SAFE = 'mediatype:movies AND -subject:(adult OR erotic OR erotica OR sexploitation OR nudity OR nude OR xxx)';
const ALL_COLLECTIONS = '(collection:feature_films OR collection:classic_tv OR collection:classic_cartoons OR collection:prelinger)';
const FIELDS = ['identifier', 'title', 'year', 'date', 'description', 'subject', 'downloads', 'avg_rating', 'collection'];

const PLAYABLE = new Set(['MPEG4', 'h.264', 'h.264 IA', 'h.264 HD', '512Kb MPEG4', 'HiRes MPEG4']);
const GUESS_HEIGHT = { '512Kb MPEG4': 240, 'h.264': 480, 'h.264 IA': 480, 'h.264 HD': 720 };

// ---------- outils purs (testés) ----------

export function stripHtml(s) {
  return String(s ?? '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

const first = (v) => (Array.isArray(v) ? v[0] : v);
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

export function parseYear(v) {
  const m = String(first(v) ?? '').match(/\b(18[89]\d|19\d\d|20\d\d)\b/);
  return m ? +m[1] : null;
}

/** « 01:23:45 », « 83:20 » ou « 5025.3 » vers des secondes. */
export function parseLength(v) {
  if (v == null || v === '') return 0;
  const s = String(v);
  if (s.includes(':')) return s.split(':').reduce((acc, x) => acc * 60 + (parseFloat(x) || 0), 0);
  return parseFloat(s) || 0;
}

export function genresFromSubjects(subject, max = 3) {
  const out = [];
  for (const s of list(subject).flatMap((x) => String(x).split(/[;,]/))) {
    for (const [re, label] of GENRE_WORDS) {
      if (re.test(s) && !out.includes(label)) out.push(label);
    }
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

export function kindFromCollections(col) {
  const c = list(col).map(String);
  if (c.includes('classic_tv')) return 'serie';
  if (c.includes('classic_cartoons')) return 'animation';
  if (c.includes('prelinger')) return 'documentaire';
  return 'film';
}

const cleanTitle = (t) => stripHtml(first(t) || '').replace(/\s+/g, ' ').trim() || 'Sans titre';

/** Nettoie une recherche libre pour la syntaxe Lucene d'Internet Archive. */
export function cleanQuery(q) {
  return String(q || '').replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** Document de recherche Internet Archive vers carte STREAMIX. */
export function normalizeDoc(doc, kind) {
  const k = kind || kindFromCollections(doc.collection);
  return {
    id: `ia:${doc.identifier}`,
    ia: doc.identifier,
    source: 'ia',
    title: cleanTitle(doc.title),
    year: parseYear(doc.year || doc.date),
    synopsis: stripHtml(first(doc.description)).slice(0, 400),
    genres: genresFromSubjects(doc.subject),
    thumb: `${IA}/services/img/${encodeURIComponent(doc.identifier)}`,
    score: doc.avg_rating ? +doc.avg_rating : null,
    views: +doc.downloads || 0,
    kind: k,
    kindLabel: KIND_LABEL[k],
  };
}

const natural = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

const prettyName = (name) =>
  name.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Regroupe les fichiers vidéo lisibles d'un élément Internet Archive en épisodes,
 * chacun avec ses variantes de qualité (du meilleur au moins bon).
 */
export function episodesFromFiles(identifier, files) {
  const groups = new Map();
  // titres saisis sur les fichiers d'origine (souvent non lisibles, comme les MPEG2)
  const titles = new Map((files || []).filter((f) => f.title).map((f) => [f.name, stripHtml(f.title)]));
  for (const f of files || []) {
    if (!/\.mp4$/i.test(f.name || '') || !PLAYABLE.has(f.format)) continue;
    const key = f.source === 'original' ? f.name : f.original || f.name;
    if (!groups.has(key)) groups.set(key, { key, title: '', length: 0, variants: [] });
    const g = groups.get(key);
    const height = parseInt(f.height, 10) || GUESS_HEIGHT[f.format] || 480;
    g.variants.push({
      type: 'mp4',
      src: `${IA}/download/${encodeURIComponent(identifier)}/${f.name.split('/').map(encodeURIComponent).join('/')}`,
      height,
      size: +f.size || 0,
      original: f.source === 'original',
    });
    g.length = Math.max(g.length, parseLength(f.length));
    if (f.title && (!g.title || f.source === 'original')) g.title = stripHtml(f.title);
  }
  // titre de secours : nom du fichier original
  let eps = [...groups.values()].map((g) => {
    const seen = new Set();
    const variants = g.variants
      .sort((a, b) => b.height - a.height || b.size - a.size)
      .filter((v) => (seen.has(v.height) ? false : seen.add(v.height)));
    return { title: titles.get(g.key) || g.title || prettyName(g.key.split('/').pop()), duration: Math.round(g.length), sources: variants, key: g.key };
  });
  // écarte bandes-annonces et extraits s'il existe des vidéos longues
  const long = eps.filter((e) => e.duration >= 120);
  if (long.length && long.length < eps.length) eps = long;
  eps.sort((a, b) => natural.compare(a.key, b.key));
  return eps.map(({ key, ...e }) => e);
}

/**
 * Films : plusieurs fichiers d'origine de même durée sont le même film en plusieurs formats.
 * On les fusionne en un seul épisode (qualités cumulées). Les parties de durées différentes restent séparées.
 */
export function mergeSameLength(eps) {
  const out = [];
  for (const e of eps) {
    const twin = out.find((o) => e.duration && o.duration && Math.abs(o.duration - e.duration) <= Math.max(5, 0.02 * o.duration));
    if (!twin) { out.push({ ...e, sources: [...e.sources] }); continue; }
    const seen = new Set(twin.sources.map((s) => s.height));
    for (const s of e.sources) if (!seen.has(s.height)) { twin.sources.push(s); seen.add(s.height); }
    twin.sources.sort((a, b) => b.height - a.height);
  }
  return out;
}

/** Plus grande image d'origine d'un élément (pour la bannière). */
export function backdropFromFiles(identifier, files) {
  const imgs = (files || []).filter((f) => /\.(jpe?g|png)$/i.test(f.name || '') && f.source === 'original' && !/thumb|__ia_/i.test(f.name));
  imgs.sort((a, b) => (+b.size || 0) - (+a.size || 0));
  const f = imgs[0];
  return f ? `${IA}/download/${encodeURIComponent(identifier)}/${f.name.split('/').map(encodeURIComponent).join('/')}` : null;
}

/** Métadonnées complètes Internet Archive vers fiche détaillée. */
export function normalizeMetadata(identifier, data) {
  const m = data?.metadata || {};
  const kind = kindFromCollections(m.collection);
  let episodes = episodesFromFiles(identifier, data?.files);
  if (kind === 'film' || kind === 'documentaire') episodes = mergeSameLength(episodes);
  if (episodes.length === 1) episodes[0].title = cleanTitle(m.title);
  const credits = {};
  if (m.director) credits['Réalisation'] = list(m.director).join(', ');
  if (m.creator) credits[m.director ? 'Production' : 'Auteur'] = list(m.creator).slice(0, 3).join(', ');
  if (m.publisher) credits['Distribution'] = list(m.publisher).slice(0, 2).join(', ');
  const thumb = `${IA}/services/img/${encodeURIComponent(identifier)}`;
  const maxH = Math.max(0, ...episodes.flatMap((e) => e.sources.map((s) => s.height)));
  return {
    id: `ia:${identifier}`,
    ia: identifier,
    source: 'ia',
    title: cleanTitle(m.title),
    year: parseYear(m.year || m.date),
    synopsis: stripHtml(first(m.description)).slice(0, 2400),
    genres: genresFromSubjects(m.subject, 4),
    kind,
    kindLabel: KIND_LABEL[kind],
    thumb,
    backdrop: backdropFromFiles(identifier, data?.files) || thumb,
    duration: episodes.length === 1 ? episodes[0].duration : parseLength(m.runtime) || 0,
    credits,
    license: {
      name: m.licenseurl ? 'Licence indiquée par la source' : 'Domaine public',
      url: m.licenseurl || '',
      attribution: `Source : Internet Archive (${identifier})`,
      page: `${IA}/details/${encodeURIComponent(identifier)}`,
    },
    hd: maxH >= 720,
    episodes,
  };
}

/** Requête de recherche Internet Archive complète. */
export function buildQuery({ section, genre, decade, text, kids } = {}) {
  const parts = [];
  if (kids) parts.push(SECTIONS.animation.q);
  else if (section && SECTIONS[section]) parts.push(SECTIONS[section].q);
  else parts.push(ALL_COLLECTIONS);
  const g = GENRES.find((x) => x.id === genre);
  if (g) parts.push(g.q);
  if (decade) parts.push(`year:[${+decade} TO ${+decade + 9}]`);
  const t = cleanQuery(text);
  if (t) parts.push(/^\d{4}$/.test(t) ? `year:${t}` : `(title:(${t}) OR subject:(${t}))`);
  parts.push(SAFE);
  return parts.join(' AND ');
}

export function searchUrl({ q, sort = 'downloads desc', rows = 40, page = 1 }) {
  const p = new URLSearchParams();
  p.set('q', q);
  for (const f of FIELDS) p.append('fl[]', f);
  if (sort) p.append('sort[]', sort);
  p.set('rows', String(rows));
  p.set('page', String(page));
  p.set('output', 'json');
  return `${IA}/advancedsearch.php?${p}`;
}

// ---------- accès réseau (navigateur) ----------

const mem = new Map();
const TTL = 30 * 60 * 1000;

async function getJSON(url, { timeout = 15000 } = {}) {
  const hit = mem.get(url);
  if (hit && Date.now() - hit.t < TTL) return hit.v;
  try {
    const s = sessionStorage.getItem('sx:' + url);
    if (s) {
      const o = JSON.parse(s);
      if (Date.now() - o.t < TTL) { mem.set(url, o); return o.v; }
    }
  } catch { /* stockage indisponible */ }
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const v = await r.json();
  const o = { t: Date.now(), v };
  mem.set(url, o);
  try { sessionStorage.setItem('sx:' + url, JSON.stringify(o)); } catch { /* quota */ }
  return v;
}

let curatedP = null;
/** Catalogue maison (data/catalog.json). */
export function curated() {
  curatedP ||= fetch('/data/catalog.json')
    .then((r) => (r.ok ? r.json() : { titles: [] }))
    .then((d) => (d.titles || []).map(normalizeCurated))
    .catch(() => []);
  return curatedP;
}

export function normalizeCurated(t) {
  const kind = t.kind || 'film';
  const episodes = t.episodes?.length
    ? t.episodes.map((e) => ({ title: e.title, duration: e.duration || 0, sources: e.sources || [] }))
    : [{ title: t.title, duration: t.duration || 0, sources: t.sources || [] }];
  const maxH = Math.max(0, ...episodes.flatMap((e) => e.sources.map((s) => s.height || (s.type === 'hls' ? 1080 : 0))));
  return {
    id: `c:${t.id}`,
    source: 'curated',
    title: t.title,
    year: t.year || null,
    synopsis: t.synopsis || '',
    genres: t.genres || [],
    kind,
    kindLabel: KIND_LABEL[kind] || 'Film',
    ia: t.ia || '',
    poster: t.poster || (t.ia ? `${IA}/services/img/${encodeURIComponent(t.ia)}` : ''),
    thumb: t.poster || (t.ia ? `${IA}/services/img/${encodeURIComponent(t.ia)}` : ''),
    backdrop: t.backdrop || '',
    palette: t.palette,
    duration: t.duration || episodes.reduce((a, e) => a + (e.duration || 0), 0),
    credits: t.credits || {},
    license: t.license || null,
    featured: !!t.featured,
    kids: !!t.kids,
    hd: maxH >= 720,
    tagline: t.tagline || '',
    episodes,
  };
}

/** Recherche paginée dans Internet Archive, normalisée. */
export async function browse({ section, genre, decade, sort = 'popular', page = 1, rows = 40, text, kids } = {}) {
  const s = SORTS.find((x) => x.id === sort) || SORTS[0];
  const q = buildQuery({ section, genre, decade, text, kids });
  const data = await getJSON(searchUrl({ q, sort: s.ia, rows, page }));
  const docs = data?.response?.docs || [];
  const kind = section && SECTIONS[section] ? SECTIONS[section].kind : undefined;
  return { total: data?.response?.numFound || 0, items: docs.map((d) => normalizeDoc(d, kind)) };
}

/** Fiche complète d'un titre (catalogue maison ou Internet Archive). */
export async function getTitle(id) {
  if (id.startsWith('c:')) {
    const all = await curated();
    const t = all.find((x) => x.id === id);
    if (!t) throw new Error('Titre introuvable');
    // titre maison sans source directe : fichiers résolus depuis Internet Archive
    if (t.ia && t.episodes.every((e) => !e.sources.length)) {
      const data = await getJSON(`${IA}/metadata/${encodeURIComponent(t.ia)}`);
      const eps = episodesFromFiles(t.ia, data?.files);
      if (eps.length === 1) eps[0].title = t.title;
      if (eps.length) {
        t.episodes = eps;
        t.hd = eps.some((e) => e.sources.some((s) => s.height >= 720));
        if (!t.backdrop) t.backdrop = backdropFromFiles(t.ia, data?.files) || '';
      }
    }
    return t;
  }
  if (id.startsWith('ia:')) {
    const identifier = id.slice(3);
    if (!/^[A-Za-z0-9._-]+$/.test(identifier)) throw new Error('Identifiant invalide');
    const data = await getJSON(`${IA}/metadata/${encodeURIComponent(identifier)}`);
    if (!data || !data.metadata) throw new Error('Titre introuvable');
    if (String(data.metadata.mediatype) !== 'movies') throw new Error('Ce titre n\'est pas une vidéo');
    return normalizeMetadata(identifier, data);
  }
  throw new Error('Titre introuvable');
}

/** Recherche globale : catalogue maison puis Internet Archive. */
export async function search(text, { kids = false, page = 1 } = {}) {
  const t = cleanQuery(text).toLowerCase();
  if (!t) return { items: [], total: 0 };
  const local = (await curated()).filter((x) => (!kids || x.kids) && `${x.title} ${x.genres.join(' ')} ${x.year}`.toLowerCase().includes(t));
  let remote = { items: [], total: 0 };
  try { remote = await browse({ text, kids, page, rows: 48 }); } catch { /* hors ligne */ }
  return { items: page === 1 ? [...local, ...remote.items] : remote.items, total: local.length + remote.total };
}

/** Titres similaires (même section, même genre principal). */
export async function similar(item) {
  if (item.source === 'curated') {
    return (await curated()).filter((x) => x.id !== item.id);
  }
  const section = Object.entries(SECTIONS).find(([, s]) => s.kind === item.kind)?.[0];
  const genre = GENRES.find((g) => item.genres?.some((x) => g.label.toLowerCase().includes(x.toLowerCase().split(' ')[0])))?.id;
  try {
    const r = await browse({ section, genre, rows: 18 });
    return r.items.filter((x) => x.id !== item.id).slice(0, 16);
  } catch { return []; }
}
