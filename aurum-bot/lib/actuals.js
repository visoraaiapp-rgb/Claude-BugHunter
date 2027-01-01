// Chiffre réel publié d'une annonce, lu à la source officielle dès sa publication :
//  - BLS (api.bls.gov) : inflation CPI, prix à la production PPI, emplois NFP, chômage, salaires, JOLTS ;
//  - Réserve fédérale (federalreserve.gov) : taux directeur, dans le communiqué du FOMC.
// Le calendrier Forex Factory ne fournit pas ce chiffre. Les variations (m/m, a/a) sont calculées à
// partir des index officiels publiés, comme le font les calendriers économiques.
// Clé BLS facultative (BLS_API_KEY) : sans clé, l'API v1 limite à 25 requêtes par jour et par IP ;
// si elle refuse, les mêmes séries sont lues chez FRED (sans clé, quelques minutes plus tard).

const BLS_V1 = 'https://api.bls.gov/publicAPI/v1/timeseries/data/';
const BLS_V2 = 'https://api.bls.gov/publicAPI/v2/timeseries/data/';
const FED_FEED = 'https://www.federalreserve.gov/feeds/press_monetary.xml';

const pct = (a, b) => (a / b - 1) * 100;
const f1 = (x) => `${(Math.round(x * 10) / 10).toFixed(1)}%`;
const mom = (id) => ({ series: [id], calc: (d) => f1(pct(d[id][0].v, d[id][1].v)) });
const yoy = (id) => ({ series: [id], calc: (d) => { const s = d[id]; const y = s.find((x) => x.key === `${+s[0].key.slice(0, 4) - 1}${s[0].key.slice(4)}`); return y ? f1(pct(s[0].v, y.v)) : null; } });

// Titres Forex Factory → séries officielles. lag : mois de référence = mois de publication − lag.
export const SPECS = [
  { re: /^Core CPI m\/m/i, lag: 1, ...mom('CUSR0000SA0L1E') },
  { re: /^Core CPI y\/y/i, lag: 1, ...yoy('CUUR0000SA0L1E') },
  { re: /^CPI m\/m/i, lag: 1, ...mom('CUSR0000SA0') },
  { re: /^CPI y\/y/i, lag: 1, ...yoy('CUUR0000SA0') },
  { re: /^Core PPI m\/m/i, lag: 1, ...mom('WPSFD49104') },
  { re: /^PPI m\/m/i, lag: 1, ...mom('WPSFD4') },
  { re: /^Non-Farm Employment Change/i, lag: 1, series: ['CES0000000001'], calc: (d) => `${Math.round(d.CES0000000001[0].v - d.CES0000000001[1].v)}K` },
  { re: /^Unemployment Rate/i, lag: 1, series: ['LNS14000000'], calc: (d) => f1(d.LNS14000000[0].v) },
  { re: /^Average Hourly Earnings m\/m/i, lag: 1, ...mom('CES0500000003') },
  { re: /^JOLTS Job Openings/i, lag: 2, series: ['JTS000000000000000JOL'], calc: (d) => `${(d.JTS000000000000000JOL[0].v / 1000).toFixed(2)}M` },
  { re: /^Federal Funds Rate/i, fed: true },
];

export const specFor = (title) => SPECS.find((s) => s.re.test(title)) || null;

/** Mois de référence attendu (AAAAMMM, format BLS) pour une publication à `time`. */
export function expectedPeriod(time, lag) {
  const d = new Date(time);
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - lag, 1));
  return `${m.getUTCFullYear()}M${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Séries BLS → { id: [{ key: 'AAAAMmm', v }] } du plus récent au plus ancien (mois seulement). */
export async function blsSeries(ids, { fetchImpl = globalThis.fetch, key = '' } = {}) {
  const now = new Date();
  const body = { seriesid: ids, startyear: String(now.getUTCFullYear() - 2), endyear: String(now.getUTCFullYear()) };
  if (key) body.registrationkey = key;
  const r = await fetchImpl(key ? BLS_V2 : BLS_V1, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`BLS HTTP ${r.status}`);
  const j = await r.json();
  if (j.status !== 'REQUEST_SUCCEEDED') throw new Error(`BLS : ${(j.message || [j.status]).join(' ').slice(0, 120)}`);
  const out = {};
  for (const s of j.Results?.series || []) {
    out[s.seriesID] = (s.data || [])
      .filter((x) => /^M(0[1-9]|1[0-2])$/.test(x.period) && Number.isFinite(parseFloat(x.value)))
      .map((x) => ({ key: `${x.year}${x.period}`, v: parseFloat(x.value) }))
      .sort((a, b) => (a.key < b.key ? 1 : -1));
  }
  return out;
}

// Secours sans clé : les mêmes séries officielles republiées par FRED (Fed de St. Louis), en CSV.
export const FRED = { CUSR0000SA0: 'CPIAUCSL', CUUR0000SA0: 'CPIAUCNS', CUSR0000SA0L1E: 'CPILFESL', CUUR0000SA0L1E: 'CPILFENS', CES0000000001: 'PAYEMS', LNS14000000: 'UNRATE', CES0500000003: 'CES0500000003', WPSFD4: 'PPIFIS', JTS000000000000000JOL: 'JTSJOL' }; // PPI sous-jacent : BLS seulement

export async function fredSeries(ids, { fetchImpl = globalThis.fetch } = {}) {
  if (!ids.every((id) => FRED[id])) throw new Error('série absente de FRED');
  const out = {};
  await Promise.all(ids.map(async (id) => {
    const r = await fetchImpl(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${FRED[id]}&cosd=${new Date().getUTCFullYear() - 2}-01-01`, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!r.ok) throw new Error(`FRED HTTP ${r.status}`);
    out[id] = (await r.text()).trim().split(/\r?\n/).slice(1)
      .map((l) => l.split(','))
      .filter(([d, v]) => /^\d{4}-\d{2}-01$/.test(d) && Number.isFinite(parseFloat(v)))
      .map(([d, v]) => ({ key: `${d.slice(0, 4)}M${d.slice(5, 7)}`, v: parseFloat(v) }))
      .reverse();
  }));
  return out;
}

/** BLS (clé facultative) puis, s'il refuse ou n'a pas encore le mois attendu, FRED. */
export async function officialSeries(ids, want, { fetchImpl = globalThis.fetch, key = '' } = {}) {
  const fresh = (d) => ids.every((id) => d[id]?.length >= 2 && d[id][0].key >= want);
  let bls = null;
  try { bls = await blsSeries(ids, { fetchImpl, key }); if (fresh(bls)) return bls; } catch { /* quota atteint, coupure : FRED */ }
  try { const f = await fredSeries(ids, { fetchImpl }); if (fresh(f)) return f; } catch { /* rien de plus */ }
  return bls;
}

/** « 3-1/2 » → 3.5 ; « 4.25 » → 4.25 */
const frac = (s) => { const m = String(s).match(/^(?:(\d+)-?)?(?:(\d)\/(\d))?$/); return m && (m[1] || m[2]) ? +(m[1] || 0) + (m[2] ? m[2] / m[3] : 0) : parseFloat(s); };

/** Taux directeur (borne haute) du communiqué FOMC publié après `since`. */
export async function fedRate(since, { fetchImpl = globalThis.fetch } = {}) {
  const r = await fetchImpl(FED_FEED, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`Fed HTTP ${r.status}`);
  const xml = await r.text();
  const tag = (it, t) => ((it.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`, 'i')) || [])[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
  for (const it of xml.split(/<item>/i).slice(1)) {
    const title = tag(it, 'title');
    const link = tag(it, 'link');
    const date = Date.parse(tag(it, 'pubDate'));
    if (!/FOMC statement/i.test(title) || !(date >= since - 10 * 60e3) || !link.startsWith('https://www.federalreserve.gov/')) continue;
    const page = await fetchImpl(link, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } });
    const html = (await page.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const m = html.match(/target range for the federal funds rate(?: by [\d/-]+ percentage points?)? (?:at|to) ([\d./-]+) to ([\d./-]+) percent/i);
    if (m) return `${frac(m[2]).toFixed(2)}%`;
  }
  return null;
}

/** Chiffre réel de l'annonce s'il est déjà publié par la source officielle, sinon null. */
export async function fetchActual(ev, { fetchImpl = globalThis.fetch, env = {} } = {}) {
  const spec = specFor(ev.title);
  if (!spec) return null;
  if (spec.fed) return fedRate(ev.time, { fetchImpl });
  const want = expectedPeriod(ev.time, spec.lag);
  const d = await officialSeries(spec.series, want, { fetchImpl, key: env.BLS_API_KEY || '' });
  if (!d) return null;
  for (const id of spec.series) if (!d[id]?.length || d[id][0].key < want || d[id].length < 2) return null; // pas encore publié
  return spec.calc(d);
}

/** Lecture d'un chiffre « 175K », « 0.3% », « 7.44M », « -12.5K » → nombre comparable. */
export function num(s) {
  const m = String(s || '').replace(',', '.').match(/^(-?\d+(?:\.\d+)?)\s*([KMB%]?)/i);
  if (!m) return null;
  return +m[1] * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase()] || 1);
}

/** « plus haut que prévu » / « plus bas que prévu » / « conforme aux prévisions ». */
export function versus(act, fcst) {
  const a = num(act); const f = num(fcst);
  if (a === null || f === null) return '';
  if (Math.abs(a - f) < 1e-9) return 'conforme aux prévisions';
  return a > f ? 'plus haut que prévu' : 'plus bas que prévu';
}

/** État des sources (un essai léger sur le taux de chômage) : { bls, fred, fed } → 'ok' ou message d'erreur. */
export async function checkSources({ fetchImpl = globalThis.fetch, env = {} } = {}) {
  const res = async (fn) => { try { const d = await fn(); return d ? 'ok' : 'vide'; } catch (e) { return e.message.slice(0, 80); } };
  return {
    bls: await res(async () => (await blsSeries(['LNS14000000'], { fetchImpl, key: env.BLS_API_KEY || '' })).LNS14000000?.length),
    fred: await res(async () => (await fredSeries(['LNS14000000'], { fetchImpl })).LNS14000000?.length),
    fed: await res(async () => { const r = await fetchImpl(FED_FEED, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } }); if (!r.ok) throw new Error(`Fed HTTP ${r.status}`); return /FOMC/i.test(await r.text()); }),
    key: !!env.BLS_API_KEY,
  };
}
