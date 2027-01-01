// Accès à l'API publique Hyperliquid (info) : univers des perps et noms exacts des actifs.
// Aucune clé n'est nécessaire.

export const HL_INFO = 'https://api.hyperliquid.xyz/info';

export async function hlPost(body, tries = 3) {
  let r;
  for (let k = 0; k < tries; k++) {
    r = await fetch(HL_INFO, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      // une requête bloquée ne doit pas faire dépasser les 30 s de cron-job.org
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
    });
    if (r.status !== 429 || k === tries - 1) break;
    await new Promise((res) => setTimeout(res, 800 * (k + 1))); // limite de débit : on patiente
  }
  if (!r.ok) {
    const txt = (await r.text()).trim();
    throw new Error(`Hyperliquid a refusé la requête (${r.status}${txt && txt !== 'null' ? ` : ${txt.slice(0, 200)}` : ''}).`);
  }
  return r.json();
}

/**
 * Retrouve le nom exact d'un actif Hyperliquid, insensible à la casse.
 * Les noms sont sensibles à la casse côté API : `kPEPE`, et les perps HIP-3
 * déployés par des tiers ont un préfixe en minuscules (`xyz:CL`). Un nom
 * inexact renvoie une erreur 500 sans explication.
 */
export function matchHlCoin(input, names) {
  const q = input.trim().toLowerCase().replace(/[-/](usdc?|usdt|perp)$/, '');
  const exact = names.find((n) => n.toLowerCase() === q);
  if (exact) return { name: exact };
  // "CL" saisi seul alors que l'actif s'appelle "xyz:CL"
  const bare = names.filter((n) => n.includes(':') && n.split(':')[1].toLowerCase() === q);
  if (bare.length === 1) return { name: bare[0] };
  const close = names.filter((n) => n.toLowerCase().includes(q.split(':').pop())).slice(0, 8);
  return { name: null, suggestions: bare.length ? bare : close };
}

const hlUniverse = new Map(); // dex ('' = principal) -> noms des actifs

async function hlNames(dex) {
  if (!hlUniverse.has(dex)) {
    const meta = await hlPost(dex ? { type: 'meta', dex } : { type: 'meta' });
    hlUniverse.set(dex, (meta.universe || []).map((u) => u.name));
  }
  return hlUniverse.get(dex);
}

export async function resolveHlCoin(input) {
  const raw = input.trim();
  if (!raw) throw new Error('Indique un symbole, par ex. BTC, ETH, SOL, kPEPE ou xyz:CL.');
  const dex = raw.includes(':') ? raw.split(':')[0].toLowerCase() : '';
  let names;
  try {
    names = await hlNames(dex);
  } catch {
    throw new Error(`Plateforme « ${dex} » inconnue sur Hyperliquid.`);
  }
  if (dex) names = names.map((n) => (n.includes(':') ? n : `${dex}:${n}`));
  const m = matchHlCoin(raw, names);
  if (m.name) return m.name;
  const hint = m.suggestions.length ? ` Actifs proches : ${m.suggestions.join(', ')}.` : '';
  const hip3 = dex ? '' : ' Pour un marché HIP-3, préfixe la plateforme (ex. xyz:CL).';
  throw new Error(`Actif « ${raw} » introuvable sur Hyperliquid.${hint || hip3}`);
}

/** Tous les perps Hyperliquid tradables (principal + HIP-3), triés par volume 24 h. */
export async function hlAllPerps(post = hlPost) {
  let dexes = [''];
  try {
    const list = await post({ type: 'perpDexs' });
    dexes = ['', ...(list || []).filter((d) => d && d.name).map((d) => d.name)];
  } catch { /* principal seulement */ }
  const out = [];
  await Promise.all(dexes.map(async (dex) => {
    try {
      const [meta, ctxs] = await post(dex ? { type: 'metaAndAssetCtxs', dex } : { type: 'metaAndAssetCtxs' });
      (meta.universe || []).forEach((u, i) => {
        if (u.isDelisted) return;
        const name = dex && !u.name.includes(':') ? `${dex}:${u.name}` : u.name;
        out.push({ coin: name, dex, volume: +(ctxs?.[i]?.dayNtlVlm ?? 0) });
      });
    } catch { /* une plateforme HIP-3 indisponible ne bloque pas les autres */ }
  }));
  return out.sort((a, b) => b.volume - a.volume);
}
