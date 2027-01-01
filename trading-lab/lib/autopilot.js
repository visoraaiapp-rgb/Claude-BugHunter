// Pilote automatique : choisir le ou les traders à copier, sans intervention.
//
// Source officielle : le classement public Hyperliquid (stats-data.hyperliquid.xyz),
// fenêtres jour / semaine / mois / depuis le début (gains, ROI, volume).
//
// Deux stratégies :
//   - « pro » (par défaut, recommandée) : régularité sur 30 jours.
//       Score = 60 % ROI 30 j + 25 % ROI 7 j + 15 % ROI depuis le début (plafonné à 300 %).
//       Filtres : ROI positif sur 7 j, 30 j et depuis le début ; ROI 30 j entre +10 % et +150 %
//       (au-delà : levier excessif) ; compte ≥ 100 000 $ ; volume 30 j ≥ 1 M$ ; pas de scalping.
//       Nouvelle sélection chaque semaine (heure de Paris), avec une marge de 20 % : le trader
//       en place est gardé si le meilleur candidat ne fait pas nettement mieux.
//       Remplacement immédiat sur dégradation (ROI 7 jours négatif) ou inactivité (24 h).
//   - « day » : le meilleur trader des dernières 24 h, nouvelle recherche chaque jour, après
//       chaque trade perdant, et après 2 h d'inactivité.
//
// Le pilote copie 1 trader, ou les 3 meilleurs avec un vote à la majorité (2 sur 3).
// L'état (équipe copiée, depuis quand, historique) est conservé dans la configuration de la
// tâche cron-job.org : le serveur n'a pas de base de données.

import { HL_LEADERBOARD, normalizeLeaderboard, hlFills, isAddress } from '../js/smartmoney.js';
import { limiter } from './server.js';

export const INACTIVE_MS = 2 * 3600e3; // stratégie « day »
const LB_TTL = 10 * 60e3;
const SCALPER_FILLS = 400; // plus de 400 exécutions sur la période : impossible à copier avec du retard
const MARGIN = 1.2; // un remplaçant doit faire 20 % de mieux à la sélection hebdomadaire
let lbCache = { at: 0, rows: null };
let lastFailedSearch = 0; // une recherche sans résultat n'est retentée qu'après 5 min

/** Classement officiel complet (gardé 10 min en mémoire de la fonction). */
export async function officialLeaderboard({ fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
  if (lbCache.rows && Date.now() - lbCache.at < LB_TTL) return lbCache.rows;
  const r = await fetchImpl(HL_LEADERBOARD, { headers: { 'User-Agent': 'trading-lab/1.0' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`classement Hyperliquid indisponible (${r.status})`);
  lbCache = { at: Date.now(), rows: normalizeLeaderboard(await r.json()) };
  return lbCache.rows;
}

/** Date du jour à Paris (AAAA-MM-JJ). */
export function parisDay(now = Date.now()) {
  return new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

/** Semaine ISO à Paris (AAAA-Www) : la sélection « pro » a lieu une fois par semaine. */
export function parisWeek(now = Date.now()) {
  const [y, m, d] = parisDay(now).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const wd = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - wd);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const w = Math.ceil(((t - y0) / 86400e3 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(w).padStart(2, '0')}`;
}

const numOr = (v, d) => (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) ? +v : d);

function normMember(m = {}) {
  return {
    address: m.address, name: String(m.name || '').slice(0, 40), since: +m.since || 0,
    score: +m.score || 0, pnlDay: +m.pnlDay || 0, roiDay: +m.roiDay || 0, roiWeek: +m.roiWeek || 0,
    roiMonth: +m.roiMonth || 0, roiAll: +m.roiAll || 0, pnlMonth: +m.pnlMonth || 0, accountValue: +m.accountValue || 0,
  };
}

/** Réglages et état du pilote, bornés. */
export function normalizeAuto(raw = {}) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const strategy = a.strategy === 'day' ? 'day' : 'pro';
  const pro = strategy === 'pro';
  const history = (Array.isArray(a.history) ? a.history : []).filter((h) => h && isAddress(h.address)).slice(-40).map((h) => ({
    address: h.address, name: String(h.name || '').slice(0, 40), since: +h.since || 0, until: +h.until || 0,
    reason: String(h.reason || '').slice(0, 80), pnlDay: +h.pnlDay || 0, roiDay: +h.roiDay || 0,
    roiMonth: +h.roiMonth || 0, roiWeek: +h.roiWeek || 0,
  }));
  const leader = isAddress(a.leader) ? a.leader : '';
  let team = (Array.isArray(a.team) ? a.team : []).filter((m) => m && isAddress(m.address)).slice(0, 3).map(normMember);
  // ancien format (un seul trader) : l'équipe est ce trader
  if (!team.length && leader && !Array.isArray(a.team)) {
    team = [normMember({ address: leader, name: a.name, since: a.since, pnlDay: a.pnlDay, roiDay: a.roiDay, accountValue: a.accountValue })];
  }
  const lead = team[0] || null;
  return {
    enabled: Boolean(a.enabled),
    strategy,
    count: +a.count === 3 ? 3 : 1,
    inactiveH: Math.min(72, Math.max(1, numOr(a.inactiveH, pro ? 24 : 2))),
    minAccount: Math.max(0, numOr(a.minAccount, pro ? 100000 : 10000)),
    minVolume: Math.max(0, numOr(a.minVolume, pro ? 1e6 : 50000)),
    maxRoiMonth: Math.max(0.2, numOr(a.maxRoiMonth, 1.5)),
    team,
    leader: lead ? lead.address : '',
    name: lead ? lead.name : '',
    since: +a.since || (lead ? lead.since : 0) || 0,
    day: /^\d{4}-\d{2}-\d{2}$/.test(a.day || '') ? a.day : '',
    week: /^\d{4}-W\d{2}$/.test(a.week || '') ? a.week : '',
    reason: String(a.reason || '').slice(0, 80),
    prevLeader: isAddress(a.prevLeader) ? a.prevLeader : '',
    changedAt: +a.changedAt || 0,
    pnlDay: lead ? lead.pnlDay : 0,
    roiDay: lead ? lead.roiDay : 0,
    roiMonth: lead ? lead.roiMonth : 0,
    roiWeek: lead ? lead.roiWeek : 0,
    accountValue: lead ? lead.accountValue : 0,
    history,
  };
}

export const inactiveMs = (auto) => (auto.inactiveH || 2) * 3600e3;

/** Candidats « day » : gains des dernières 24 h. */
export function rankDay(rows, { minAccount = 10000, minVolume = 50000 } = {}) {
  return rows
    .filter((r) => {
      const d = r.perf?.day;
      return d && isAddress(r.address) && r.accountValue >= minAccount && d.pnl > 0 && d.roi > 0 && d.vlm >= minVolume;
    })
    .map((r) => ({ ...r, score: r.perf.day.pnl }))
    .sort((a, b) => b.score - a.score);
}

/** Score « pro » : régularité sur 30 jours (null si le trader ne passe pas les filtres). */
export function proScore(r, { minAccount = 100000, minVolume = 1e6, maxRoiMonth = 1.5 } = {}) {
  const w = r.perf?.week;
  const m = r.perf?.month;
  const a = r.perf?.allTime;
  if (!w || !m || !a || !isAddress(r.address)) return null;
  if (!(r.accountValue >= minAccount) || !(m.vlm >= minVolume)) return null;
  if (!(w.roi > 0 && m.roi > 0 && a.roi > 0)) return null;
  if (m.roi < 0.1 || m.roi > maxRoiMonth) return null;
  return 0.6 * m.roi + 0.25 * w.roi + 0.15 * Math.min(a.roi, 3);
}

export function rankPro(rows, opts = {}) {
  return rows.map((r) => ({ ...r, score: proScore(r, opts) })).filter((r) => r.score !== null).sort((a, b) => b.score - a.score);
}

const rankFor = (rows, auto) => (auto.strategy === 'day' ? rankDay(rows, auto) : rankPro(rows, auto));

function asPick(r, extra = {}) {
  const p = r.perf || {};
  return {
    address: r.address, name: r.name, accountValue: r.accountValue, score: r.score,
    pnlDay: p.day?.pnl ?? 0, roiDay: p.day?.roi ?? 0, vlmDay: p.day?.vlm ?? 0,
    pnlWeek: p.week?.pnl ?? null, roiWeek: p.week?.roi ?? 0,
    pnlMonth: p.month?.pnl ?? null, roiMonth: p.month?.roi ?? 0, roiAll: p.allTime?.roi ?? 0,
    ...extra,
  };
}

/**
 * Meilleurs traders actifs et copiables selon la stratégie. Vérifie les candidats dans l'ordre
 * du classement (au plus `maxChecks`, 3 à la fois), plus les traders déjà copiés (`keep`).
 * Renvoie `best` (le premier retenu), `picks` (les `count` premiers) et `valid` (tous les retenus).
 */
export async function findBestTrader({ markets = {}, auto: autoIn, minAccount, minVolume, now = Date.now(), deadline = 0, maxChecks = 12, keep = [], deps = {} } = {}) {
  const auto = normalizeAuto({
    ...(autoIn || {}),
    ...(minAccount !== undefined ? { minAccount } : {}),
    ...(minVolume !== undefined ? { minVolume } : {}),
  });
  const rows = await (deps.leaderboard || officialLeaderboard)();
  const ranked = rankFor(rows, auto);
  const getFills = deps.hlFills || hlFills;
  const idle = inactiveMs(auto);
  const lim = limiter(3);
  const keepSet = new Set(keep.map((a) => a.toLowerCase()));
  const list = ranked.slice(0, maxChecks + auto.count - 1);
  for (const r of ranked) if (keepSet.has(r.address.toLowerCase()) && !list.includes(r)) list.push(r);
  const results = await Promise.all(list.map((r) => lim(async () => {
    const i = ranked.indexOf(r);
    if (deadline && Date.now() > deadline) return { r, i, skip: 'temps écoulé' };
    try {
      const fills = await getFills(r.address, now - idle);
      const last = fills.reduce((m, f) => Math.max(m, f.time), 0);
      if (!last || now - last > idle) return { r, i, skip: `inactif depuis plus de ${auto.inactiveH} h` };
      if (auto.strategy === 'pro' && fills.length > SCALPER_FILLS) return { r, i, skip: `${fills.length}+ trades en ${auto.inactiveH} h (scalping) : impossible à copier avec du retard` };
      const coins = [...new Set(fills.map((f) => f.coin))];
      const copiable = coins.filter((c) => markets[c]);
      if (Object.keys(markets).length && !copiable.length) return { r, i, skip: `actifs non disponibles sur Capital.com (${coins.slice(0, 4).join(', ')})` };
      return { r, i, last, copiable };
    } catch (e) {
      return { r, i, skip: `illisible (${e.message})` };
    }
  })));
  results.sort((a, b) => a.i - b.i);
  const checked = results.map((x) => ({
    address: x.r.address, name: x.r.name, pnlDay: x.r.perf?.day?.pnl ?? 0, roiMonth: x.r.perf?.month?.roi ?? 0,
    score: x.r.score, ok: !x.skip, why: x.skip || 'retenu',
  }));
  const valid = results.filter((x) => !x.skip).map((x) => asPick(x.r, { lastTrade: x.last, copiable: x.copiable, rank: x.i + 1 }));
  return { best: valid[0] || null, picks: valid.slice(0, auto.count), valid, checked, total: ranked.length, strategy: auto.strategy };
}

/**
 * Faut-il relancer la recherche maintenant ?
 * `lossFills` / `window` : perte d'un trader copié pendant la minute écoulée (stratégie « day »).
 * `lastTrade` : dernière exécution connue (null : non vérifiée). `degraded` : dégradation constatée.
 */
export function needSearch(auto, { now = Date.now(), lossFills = [], lastTrade = null, window, degraded = '' } = {}) {
  if (!auto.enabled) return '';
  if (!auto.leader) return 'aucun trader copié';
  if (auto.strategy === 'day') {
    if (auto.day !== parisDay(now)) return 'nouvelle journée';
    const w = window || { from: now - 60e3, to: now };
    const team = new Set((auto.team.length ? auto.team.map((m) => m.address) : [auto.leader]).map((a) => a.toLowerCase()));
    const loss = lossFills.find((f) => f.closedPnl < 0 && f.time >= Math.max(w.from, auto.since) && f.time < w.to
      && (!f.leader || team.has(f.leader.toLowerCase())));
    if (loss) return `perte de ${Math.round(Math.abs(loss.closedPnl))} $ sur ${loss.coin}`;
  } else {
    if (auto.week !== parisWeek(now)) return 'sélection hebdomadaire';
    if (degraded) return degraded;
  }
  const idle = inactiveMs(auto);
  if (lastTrade !== null && now - auto.since > idle && (!lastTrade || now - lastTrade > idle)) return `inactif depuis plus de ${auto.inactiveH} h`;
  return '';
}

/** Nouvel état du pilote après une recherche : `picks` = équipe retenue (0 à 3 traders). */
export function applyPick(auto, picks, { now = Date.now(), reason = '' } = {}) {
  const list = (Array.isArray(picks) ? picks : [picks]).filter(Boolean);
  const before = new Map(auto.team.map((m) => [m.address.toLowerCase(), m]));
  const after = new Set(list.map((p) => p.address.toLowerCase()));
  const history = auto.history.map((h) => ({ ...h }));
  for (const h of history) if (!h.until && !after.has(h.address.toLowerCase())) h.until = now;
  const team = list.map((p) => {
    const old = before.get(p.address.toLowerCase());
    if (!old) history.push({ address: p.address, name: p.name, since: now, until: 0, reason, pnlDay: p.pnlDay, roiDay: p.roiDay, roiMonth: p.roiMonth || 0, roiWeek: p.roiWeek || 0 });
    return normMember({ ...p, since: old ? old.since || auto.since : now });
  });
  const changed = team.length !== before.size || team.some((m) => !before.has(m.address.toLowerCase()));
  const lead = team[0];
  const sameLead = Boolean(lead && auto.leader && auto.leader.toLowerCase() === lead.address.toLowerCase());
  return normalizeAuto({
    ...auto,
    team,
    leader: lead ? lead.address : '',
    name: lead ? lead.name : '',
    since: sameLead ? auto.since : now,
    day: parisDay(now),
    week: parisWeek(now),
    reason,
    prevLeader: sameLead ? auto.prevLeader : auto.leader,
    changedAt: changed ? now : auto.changedAt,
    history: history.slice(-40),
  });
}

/** Réglages de copie imposés par le pilote : l'équipe choisie, toutes ses positions. */
export function autoCopy(copy) {
  const auto = normalizeAuto(copy.auto);
  if (!auto.enabled) return copy;
  const leaders = auto.team.map((m) => m.address);
  return { ...copy, auto, leaders, leader: leaders[0] || '', minAgree: leaders.length >= 3 ? 2 : 1, joinExisting: true };
}

export const _resetCache = () => { lbCache = { at: 0, rows: null }; lastFailedSearch = 0; };

/**
 * Choix de la nouvelle équipe. Sélection hebdomadaire : les traders en place sont gardés
 * tant qu'ils restent valides et qu'aucun candidat ne fait 20 % de mieux que le plus faible.
 */
export function chooseTeam(auto, found, reason) {
  const { valid } = found;
  if (reason === 'sélection hebdomadaire' && auto.team.length) {
    const byAddr = new Map(valid.map((p) => [p.address.toLowerCase(), p]));
    const kept = auto.team.map((m) => byAddr.get(m.address.toLowerCase())).filter(Boolean);
    if (kept.length === auto.count) {
      const weakest = Math.min(...kept.map((p) => p.score));
      const challenger = valid.find((p) => !kept.includes(p));
      if (!challenger || challenger.score < weakest * MARGIN) return { picks: kept, kept: true };
    }
  }
  return { picks: valid.slice(0, auto.count), kept: false };
}

const label = (m) => m.name || `${m.address.slice(0, 6)}…${m.address.slice(-4)}`;

/**
 * Étape du pilote, avant la copie de la minute. Décide s'il faut chercher, cherche, met à jour
 * `cfg.copy` (équipe copiée) et enregistre le nouvel état avec `persist(auto)`.
 */
export async function autopilotStep(cfg, { now = Date.now(), deadline = 0, persist = null, normalize, deps = {} } = {}) {
  const auto = normalizeAuto(cfg.copy.auto);
  const getFills = deps.hlFills || hlFills;
  const idle = inactiveMs(auto);
  let reason = needSearch(auto, { now });
  if (!reason && auto.strategy === 'day') {
    // perte d'un trader copié pendant la minute écoulée (exécutions de clôture à perte)
    const to = Math.floor(now / 60e3) * 60e3;
    const w = { from: to - 60e3, to };
    const recent = await Promise.all(auto.team.map((m) => getFills(m.address, w.from)
      .then((fs) => fs.map((f) => ({ ...f, leader: m.address }))).catch(() => [])));
    reason = needSearch(auto, { now, window: w, lossFills: recent.flat() });
  }
  // inactivité (et dégradation en « pro ») : contrôlée toutes les 10 min en « day », chaque heure en « pro »
  const minute = new Date(now).getUTCMinutes();
  const checkNow = auto.strategy === 'day' ? minute % 10 === 0 : minute === 7;
  if (!reason && checkNow && auto.team.length) {
    for (const m of auto.team) {
      const since = m.since || auto.since;
      if (now - since <= idle) continue;
      const fs = await getFills(m.address, now - idle).catch(() => null);
      if (!fs) continue;
      const r = needSearch({ ...auto, since }, { now, lastTrade: fs.reduce((x, f) => Math.max(x, f.time), 0) });
      if (r) { reason = `${label(m)} ${r}`; break; }
    }
    if (!reason && auto.strategy === 'pro') {
      const rows = await (deps.leaderboard || officialLeaderboard)().catch(() => null);
      const by = new Map((rows || []).map((r) => [r.address.toLowerCase(), r]));
      for (const m of auto.team) {
        const wk = by.get(m.address.toLowerCase())?.perf?.week?.roi;
        if (wk < 0) { reason = needSearch(auto, { now, degraded: `${label(m)} : ROI 7 jours négatif (${(wk * 100).toFixed(1)} %)` }); break; }
      }
    }
  }
  if (!reason) return { searched: false, leader: auto.leader, name: auto.name, team: auto.team };
  if (now - lastFailedSearch < 5 * 60e3 && !auto.leader) return { searched: false, reason, leader: '', team: [], error: 'aucun trader valide trouvé, nouvel essai dans quelques minutes' };

  const found = await findBestTrader({ markets: cfg.copy.markets, auto, now, deadline, keep: auto.team.map((m) => m.address), deps });
  let next;
  let kept = false;
  if (!found.valid.length) {
    lastFailedSearch = now;
    if (!/inactif|ROI 7 jours/.test(reason)) {
      return { searched: true, reason, leader: auto.leader, team: auto.team, error: `aucun trader valide parmi ${found.checked.length} vérifié(s)`, checked: found.checked.slice(0, 6) };
    }
    // traders inactifs ou dégradés et aucun remplaçant : ils sont retirés de la copie
    next = applyPick(auto, [], { now, reason });
  } else {
    lastFailedSearch = 0;
    const c = chooseTeam(auto, found, reason);
    kept = c.kept;
    next = applyPick(auto, c.picks, { now, reason: kept ? `${reason} : équipe conservée` : reason });
  }
  const changed = next.changedAt !== auto.changedAt || next.leader !== auto.leader;
  const periodChanged = next.day !== auto.day || next.week !== auto.week;
  const leaders = next.team.map((m) => m.address);
  cfg.copy = (normalize || ((c) => c))({ ...cfg.copy, auto: next, leaders, leader: leaders[0] || '' });
  let saved = null;
  if ((changed || periodChanged) && persist) {
    try { saved = await persist(next); } catch (e) { saved = { error: e.message }; }
  }
  return {
    searched: true, reason, changed, kept,
    leader: next.leader, name: next.name, team: next.team, best: found.best, checked: found.checked.slice(0, 6), saved,
    previous: auto.leader, previousTeam: auto.team.map((m) => m.address), strategy: next.strategy,
  };
}

/** Message Telegram du pilote (null : rien à signaler). */
const leadersLabel = (n) => (n > 1 ? `${n} leaders copiés` : n === 1 ? '1 leader copié' : 'aucun leader copié');

/** Message Telegram du pilote : combien de leaders sont copiés (1, 2 ou 3), lesquels et pourquoi. */
export function describeAuto(r) {
  if (!r?.searched) return null;
  const who = (a, n) => `${n ? `${n} ` : ''}${a.slice(0, 6)}…${a.slice(-4)}`;
  const team = r.team || [];
  if (!team.length && !r.error) return `👥 Pilote automatique : ${leadersLabel(0)} (${r.reason}). Aucun trader valide pour l'instant, nouvelle recherche automatique.`;
  if (r.error) return `👥 Pilote automatique : recherche (${r.reason}) sans résultat — ${r.error}.`;
  if (!r.changed) return `🔄 Pilote automatique (${r.reason}) : ${leadersLabel(team.length)}, inchangé${team.length > 1 ? 's' : ''} — ${team.map((m) => who(m.address, m.name)).join(', ')}.`;
  const pct = (x) => `${((+x || 0) * 100).toFixed(1)} %`;
  const stats = (m) => `ROI 30 j ${pct(m.roiMonth)} · 7 j ${pct(m.roiWeek)} · gains du jour ${Math.round(m.pnlDay).toLocaleString('fr-FR')} $ · compte ${Math.round(m.accountValue).toLocaleString('fr-FR')} $`;
  const warn = r.saved?.error ? `\n⚠️ Non enregistré dans la tâche : ${r.saved.error}` : '';
  if (team.length === 1) {
    const m = team[0];
    return `👥 ${leadersLabel(1)} (${r.reason}) : nouveau trader copié ${who(m.address, m.name)}\n${m.address}\n${stats(m)}${warn}`;
  }
  const lines = team.map((m, i) => `${i + 1}. ${who(m.address, m.name)} · ${stats(m)}\n${m.address}`);
  const vote = team.length >= 3 ? ' — vote 2 sur 3' : '';
  return `👥 ${leadersLabel(team.length)} (${r.reason})${vote}\n${lines.join('\n')}${warn}`;
}
