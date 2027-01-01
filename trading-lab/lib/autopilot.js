// Pilote automatique : copier uniquement le meilleur trader du jour.
//
// Source officielle : le classement public Hyperliquid (stats-data.hyperliquid.xyz),
// fenêtre « day » (gains des dernières 24 h). Un candidat n'est retenu que s'il :
//   - a un compte d'au moins `minAccount` $, des gains et un ROI positifs sur la journée ;
//   - a tradé dans les 2 dernières heures (jamais un trader inactif) ;
//   - trade au moins un actif disponible sur Capital.com (sinon rien ne serait copiable).
//
// Nouvelle recherche : chaque jour (heure de Paris), dès que le trader copié perd un trade
// (le même trader peut être choisi à nouveau), et s'il reste inactif plus de 2 heures.
// L'état (trader choisi, depuis quand, historique) est conservé dans la configuration
// de la tâche cron-job.org : le serveur n'a pas de base de données.

import { HL_LEADERBOARD, normalizeLeaderboard, hlFills, isAddress } from '../js/smartmoney.js';
import { limiter } from './server.js';

export const INACTIVE_MS = 2 * 3600e3;
const LB_TTL = 10 * 60e3;
let lbCache = { at: 0, rows: null };

/** Classement officiel complet (gardé 10 min en mémoire de la fonction). */
export async function officialLeaderboard({ fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
  if (lbCache.rows && Date.now() - lbCache.at < LB_TTL) return lbCache.rows;
  const r = await fetchImpl(HL_LEADERBOARD, { headers: { 'User-Agent': 'trading-lab/1.0' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`classement Hyperliquid indisponible (${r.status})`);
  lbCache = { at: Date.now(), rows: normalizeLeaderboard(await r.json()) };
  return lbCache.rows;
}

/** Date du jour à Paris (AAAA-MM-JJ) : la journée de trading de l'utilisateur. */
export function parisDay(now = Date.now()) {
  return new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

/** Réglages du pilote, bornés. */
export function normalizeAuto(raw = {}) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const history = (Array.isArray(a.history) ? a.history : []).filter((h) => h && isAddress(h.address)).slice(-40).map((h) => ({
    address: h.address, name: String(h.name || '').slice(0, 40), since: +h.since || 0, until: +h.until || 0,
    reason: String(h.reason || '').slice(0, 80), pnlDay: +h.pnlDay || 0, roiDay: +h.roiDay || 0,
  }));
  return {
    enabled: Boolean(a.enabled),
    minAccount: Math.max(0, Number.isFinite(+a.minAccount) && a.minAccount !== '' && a.minAccount !== undefined ? +a.minAccount : 10000),
    minVolume: Math.max(0, Number.isFinite(+a.minVolume) && a.minVolume !== undefined ? +a.minVolume : 50000),
    leader: isAddress(a.leader) ? a.leader : '',
    name: String(a.name || '').slice(0, 40),
    since: +a.since || 0,
    day: /^\d{4}-\d{2}-\d{2}$/.test(a.day || '') ? a.day : '',
    reason: String(a.reason || '').slice(0, 80),
    prevLeader: isAddress(a.prevLeader) ? a.prevLeader : '',
    pnlDay: +a.pnlDay || 0,
    roiDay: +a.roiDay || 0,
    accountValue: +a.accountValue || 0,
    history,
  };
}

/** Candidats du classement, du meilleur au moins bon (gains de la journée). */
export function rankDay(rows, { minAccount = 10000, minVolume = 50000 } = {}) {
  return rows
    .filter((r) => {
      const d = r.perf?.day;
      return d && isAddress(r.address) && r.accountValue >= minAccount && d.pnl > 0 && d.roi > 0 && d.vlm >= minVolume;
    })
    .sort((a, b) => b.perf.day.pnl - a.perf.day.pnl);
}

/**
 * Meilleur trader du jour, actif et copiable. Vérifie les candidats dans l'ordre du
 * classement (au plus `maxChecks`, 3 à la fois) : le premier qui a tradé dans les 2 h
 * sur un actif associé à Capital.com est retenu.
 */
export async function findBestTrader({ markets = {}, minAccount, minVolume, now = Date.now(), deadline = 0, maxChecks = 12, deps = {} } = {}) {
  const rows = await (deps.leaderboard || officialLeaderboard)();
  const ranked = rankDay(rows, { minAccount, minVolume });
  const getFills = deps.hlFills || hlFills;
  const checked = [];
  const lim = limiter(3);
  const list = ranked.slice(0, maxChecks);
  const results = await Promise.all(list.map((r, i) => lim(async () => {
    if (deadline && Date.now() > deadline) return { r, i, skip: 'temps écoulé' };
    try {
      const fills = await getFills(r.address, now - INACTIVE_MS);
      const last = fills.reduce((m, f) => Math.max(m, f.time), 0);
      if (!last || now - last > INACTIVE_MS) return { r, i, skip: 'inactif depuis plus de 2 h' };
      const coins = [...new Set(fills.map((f) => f.coin))];
      const copiable = coins.filter((c) => markets[c]);
      if (Object.keys(markets).length && !copiable.length) return { r, i, skip: `actifs non disponibles sur Capital.com (${coins.slice(0, 4).join(', ')})` };
      return { r, i, last, copiable };
    } catch (e) {
      return { r, i, skip: `illisible (${e.message})` };
    }
  })));
  results.sort((a, b) => a.i - b.i);
  for (const x of results) checked.push({ address: x.r.address, name: x.r.name, pnlDay: x.r.perf.day.pnl, ok: !x.skip, why: x.skip || 'retenu' });
  const best = results.find((x) => !x.skip);
  if (!best) return { best: null, checked, total: ranked.length };
  const r = best.r;
  return {
    best: {
      address: r.address, name: r.name, accountValue: r.accountValue,
      pnlDay: r.perf.day.pnl, roiDay: r.perf.day.roi, vlmDay: r.perf.day.vlm,
      pnlWeek: r.perf.week?.pnl ?? null, pnlMonth: r.perf.month?.pnl ?? null,
      lastTrade: best.last, copiable: best.copiable, rank: best.i + 1,
    },
    checked,
    total: ranked.length,
  };
}

/**
 * Faut-il relancer la recherche maintenant ? Sans état : une perte n'est vue que pendant la
 * minute où elle a lieu (fenêtre [from, to)), comme les alertes.
 */
export function needSearch(auto, { now = Date.now(), lossFills = [], lastTrade = null, window } = {}) {
  if (!auto.enabled) return '';
  if (!auto.leader) return 'aucun trader copié';
  if (auto.day !== parisDay(now)) return 'nouvelle journée';
  const w = window || { from: now - 60e3, to: now };
  const loss = lossFills.find((f) => f.closedPnl < 0 && f.time >= Math.max(w.from, auto.since) && f.time < w.to
    && (!f.leader || f.leader.toLowerCase() === auto.leader.toLowerCase()));
  if (loss) return `perte de ${Math.round(Math.abs(loss.closedPnl))} $ sur ${loss.coin}`;
  if (lastTrade !== null && now - auto.since > INACTIVE_MS && (!lastTrade || now - lastTrade > INACTIVE_MS)) return 'inactif depuis plus de 2 h';
  return '';
}

/** Nouvel état du pilote après une recherche. */
export function applyPick(auto, best, { now = Date.now(), reason = '' } = {}) {
  const same = auto.leader && auto.leader.toLowerCase() === best.address.toLowerCase();
  const history = [...auto.history];
  if (!same) {
    const last = history[history.length - 1];
    if (last && !last.until) last.until = now;
    history.push({ address: best.address, name: best.name, since: now, until: 0, reason, pnlDay: best.pnlDay, roiDay: best.roiDay });
  }
  return {
    ...auto,
    leader: best.address,
    name: best.name,
    since: same ? auto.since : now,
    day: parisDay(now),
    reason,
    prevLeader: same ? auto.prevLeader : auto.leader,
    pnlDay: best.pnlDay,
    roiDay: best.roiDay,
    accountValue: best.accountValue,
    history: history.slice(-40),
  };
}

/** Réglages de copie imposés par le pilote : un seul leader, toutes ses positions. */
export function autoCopy(copy) {
  const auto = normalizeAuto(copy.auto);
  if (!auto.enabled) return copy;
  return { ...copy, auto, leaders: auto.leader ? [auto.leader] : [], leader: auto.leader, minAgree: 1, joinExisting: true };
}

export const _resetCache = () => { lbCache = { at: 0, rows: null }; };

let lastFailedSearch = 0; // une recherche sans résultat n'est retentée qu'après 5 min

/**
 * Étape du pilote, avant la copie de la minute. Décide s'il faut chercher, cherche,
 * met à jour `cfg.copy` (leader unique) et enregistre le nouvel état avec `persist(auto)`.
 * Renvoie un compte rendu pour le rapport et Telegram.
 */
export async function autopilotStep(cfg, { now = Date.now(), deadline = 0, persist = null, normalize, deps = {} } = {}) {
  const auto = cfg.copy.auto;
  const getFills = deps.hlFills || hlFills;
  let reason = needSearch(auto, { now });
  if (!reason) {
    // perte du trader copié pendant la minute écoulée (exécutions de clôture à perte)
    const to = Math.floor(now / 60e3) * 60e3;
    const w = { from: to - 60e3, to };
    const recent = await getFills(auto.leader, w.from).catch(() => null);
    if (recent) reason = needSearch(auto, { now, window: w, lossFills: recent.map((f) => ({ ...f, leader: auto.leader })) });
    // inactivité : vérifiée toutes les 10 minutes, une fois les 2 h écoulées depuis le choix
    if (!reason && now - auto.since > INACTIVE_MS && (recent?.length ? false : new Date(now).getUTCMinutes() % 10 === 0)) {
      const f2 = await getFills(auto.leader, now - INACTIVE_MS).catch(() => null);
      if (f2) reason = needSearch(auto, { now, lastTrade: f2.reduce((m, f) => Math.max(m, f.time), 0) });
    }
  }
  if (!reason) return { searched: false, leader: auto.leader, name: auto.name };
  if (now - lastFailedSearch < 5 * 60e3 && !auto.leader) return { searched: false, reason, leader: '', error: 'aucun trader actif trouvé, nouvel essai dans quelques minutes' };

  const found = await findBestTrader({ markets: cfg.copy.markets, minAccount: auto.minAccount, minVolume: auto.minVolume, now, deadline, deps });
  let next;
  if (!found.best) {
    lastFailedSearch = now;
    if (reason !== 'inactif depuis plus de 2 h') {
      return { searched: true, reason, leader: auto.leader, error: `aucun trader actif et copiable parmi ${found.checked.length} vérifié(s)`, checked: found.checked.slice(0, 6) };
    }
    // trader inactif et aucun remplaçant : il est retiré de la copie
    next = { ...auto, prevLeader: auto.leader, leader: '', name: '', since: now, reason, history: auto.history.map((h, i, a) => (i === a.length - 1 && !h.until ? { ...h, until: now } : h)) };
  } else {
    lastFailedSearch = 0;
    next = applyPick(auto, found.best, { now, reason });
  }
  const changed = next.leader !== auto.leader || next.day !== auto.day;
  cfg.copy = (normalize || ((c) => c))({ ...cfg.copy, auto: next, leaders: next.leader ? [next.leader] : [], leader: next.leader });
  let saved = null;
  if (changed && persist) {
    try { saved = await persist(next); } catch (e) { saved = { error: e.message }; }
  }
  return {
    searched: true, reason, changed,
    leader: next.leader, name: next.name, best: found.best, checked: found.checked.slice(0, 6), saved,
    previous: auto.leader,
  };
}

/** Message Telegram du pilote (null : rien à signaler). */
export function describeAuto(r) {
  if (!r?.searched) return null;
  const who = (a, n) => `${n ? `${n} ` : ''}${a.slice(0, 6)}…${a.slice(-4)}`;
  if (!r.best && !r.leader) return `🏆 Pilote automatique : trader retiré (${r.reason}). Aucun trader actif et copiable pour l'instant, nouvelle recherche automatique.`;
  if (!r.best) return `🏆 Pilote automatique : recherche (${r.reason}) sans résultat — ${r.error}.`;
  const b = r.best;
  const stats = `gains du jour ${Math.round(b.pnlDay).toLocaleString('fr-FR')} $ · ROI ${(b.roiDay * 100).toFixed(1)} % · compte ${Math.round(b.accountValue).toLocaleString('fr-FR')} $ · ${b.copiable.length} actif(s) copiable(s)`;
  if (r.previous && r.previous.toLowerCase() === b.address.toLowerCase()) return `🔄 Pilote automatique (${r.reason}) : ${who(b.address, b.name)} reste le meilleur trader du jour (${stats}).`;
  return `🏆 Pilote automatique (${r.reason}) : nouveau trader copié ${who(b.address, b.name)}\n${b.address}\n${stats}${r.saved?.error ? `\n⚠️ Non enregistré dans la tâche : ${r.saved.error}` : ''}`;
}
