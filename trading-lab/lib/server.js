// Logique serveur partagée par les fonctions Vercel : authentification,
// configuration, alertes 24h/24 et copy-trading vers Capital.com.

import { hlState, hlFills, pmTrades, formatAlert, isAddress } from '../js/smartmoney.js';
import { CapitalClient, capitalEnv, capitalConfigured, roundSize } from './capital.js';
import { isEpic } from './markets.js';
import { tradeAmount } from '../js/copysim.js';

// ------------------------------------------------------------ sécurité

/**
 * Toutes les routes serveur exigent `Authorization: Bearer <CRON_SECRET>`
 * (c'est aussi l'en-tête qu'envoie Vercel Cron). Sans CRON_SECRET défini,
 * tout est refusé : impossible de déclencher des ordres par accident.
 */
export function checkAuth(req, env = process.env) {
  const secret = env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return { ok: false, status: 500, error: 'CRON_SECRET absent ou trop court (16 caractères minimum) dans les variables Vercel.' };
  }
  const h = req.headers?.authorization || req.headers?.Authorization || '';
  const given = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!safeEqual(given, secret)) return { ok: false, status: 401, error: 'Clé invalide.' };
  return { ok: true };
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ------------------------------------------------------------ configuration

export const DEFAULT_COPY = {
  enabled: false,
  dryRun: true, // simulation : aucun ordre n'est envoyé
  leader: '',
  markets: { BTC: 'BTCUSD', ETH: 'ETHUSD' },
  amountUsd: 100,
  maxPositions: 3,
  joinExisting: false, // ne pas entrer sur une position du leader ouverte depuis longtemps
  freshMinutes: 15,
  minLeaderNotional: 1000,
  capUsd: 100000, // plafond par trade choisi dans l'application
  sizing: 'fixed', // 'fixed' ou 'conviction' (selon la part du compte engagée par le leader)
  maxMult: 3, // conviction : multiplicateur maximal du montant de base
  slPct: 0, // stop-loss en % du prix d'entrée (0 = aucun)
  tpPct: 0, // take-profit en % (0 = aucun)
  trailing: false, // stop suiveur
};

/** Plafond absolu par trade : aucun réglage ne peut le dépasser. */
export const HARD_MAX_USD = 100000;
export const CAP_CHOICES = [100, 500, 1000, 5000, 10000, 25000, 50000, 100000];

/** Configuration non secrète, stockée en JSON dans la variable TL_CONFIG. */
export function loadConfig(env = process.env) {
  let raw = {};
  if (env.TL_CONFIG) {
    try {
      raw = JSON.parse(env.TL_CONFIG);
    } catch {
      throw new Error('TL_CONFIG n\'est pas un JSON valide.');
    }
  }
  return parseConfig(raw);
}

/**
 * Configuration complète { alerts, copy } à partir d'un objet : TL_CONFIG, ou
 * le corps envoyé par le planificateur (la configuration est alors stockée
 * dans la tâche cron-job.org, sans variable Vercel à recopier).
 */
export function parseConfig(raw = {}) {
  const alerts = raw.alerts || {};
  const wallets = (Array.isArray(alerts.wallets) ? alerts.wallets : [])
    .filter((w) => w && isAddress(w.address))
    .slice(0, 30)
    .map((w) => ({
      address: w.address.trim(),
      platform: w.platform === 'polymarket' ? 'polymarket' : 'hyperliquid',
      label: String(w.label || '').slice(0, 40),
    }));
  return {
    alerts: { minNotional: Math.max(0, +alerts.minNotional || 0), wallets },
    copy: normalizeCopy(raw.copy || {}),
  };
}

/** Normalise des réglages de copy-trading (valeurs bornées, marchés valides). */
export function normalizeCopy(raw = {}) {
  const copy = { ...DEFAULT_COPY, ...raw };
  copy.enabled = Boolean(copy.enabled);
  copy.dryRun = copy.dryRun !== false;
  copy.joinExisting = Boolean(copy.joinExisting);
  copy.leader = String(copy.leader || '').trim();
  copy.amountUsd = Math.max(0, +copy.amountUsd || 0);
  copy.maxPositions = Math.min(50, Math.max(0, Math.floor(+copy.maxPositions || 0)));
  copy.freshMinutes = Math.max(1, +copy.freshMinutes || DEFAULT_COPY.freshMinutes);
  copy.minLeaderNotional = Math.max(0, +copy.minLeaderNotional || 0);
  copy.sizing = copy.sizing === 'conviction' ? 'conviction' : 'fixed';
  copy.maxMult = Math.min(10, Math.max(1, +copy.maxMult || 3));
  copy.slPct = Math.min(50, Math.max(0, +copy.slPct || 0));
  copy.tpPct = Math.min(500, Math.max(0, +copy.tpPct || 0));
  copy.trailing = Boolean(copy.trailing) && copy.slPct > 0;
  const cap = +copy.capUsd;
  copy.capUsd = cap > 0 ? Math.min(cap, HARD_MAX_USD) : HARD_MAX_USD;
  const markets = {};
  for (const [coin, epic] of Object.entries(copy.markets || {}).slice(0, 300)) {
    if (/^[A-Za-z0-9:_.-]{1,40}$/.test(coin) && isEpic(epic)) markets[coin] = epic.toUpperCase();
  }
  copy.markets = markets;
  return copy;
}

/** Plafond serveur par trade : 100 000 $, ou moins avec la variable COPY_MAX_USD. */
export function maxAmount(env = process.env) {
  const v = +env.COPY_MAX_USD;
  return v > 0 ? Math.min(v, HARD_MAX_USD) : HARD_MAX_USD;
}

/** Plafond effectif : le plus petit entre celui choisi dans l'application et celui du serveur. */
export function effectiveCap(copy, env = process.env) {
  return Math.min(copy.capUsd > 0 ? copy.capUsd : HARD_MAX_USD, maxAmount(env));
}

export function capError(copy, env = process.env) {
  const cap = effectiveCap(copy, env);
  if (copy.amountUsd <= cap) return '';
  const who = cap === maxAmount(env) && cap < (copy.capUsd || HARD_MAX_USD) ? 'du serveur (COPY_MAX_USD)' : 'choisi';
  return `Montant par trade de ${copy.amountUsd} $ refusé : au-dessus du plafond ${who} de ${cap} $.`;
}

/**
 * Réglages envoyés par l'application (bouton « Lancer le copy-trading »).
 * Validés côté serveur : leader, marchés, plafond de montant.
 */
export function manualCopy(body, env = process.env) {
  const copy = normalizeCopy({ ...(body?.copy || {}), enabled: true });
  if (!isAddress(copy.leader)) throw new Error('Adresse du leader invalide.');
  if (!Object.keys(copy.markets).length) throw new Error('Aucun marché associé : ajoute au moins une ligne ACTIF=EPIC.');
  if (!(copy.amountUsd > 0)) throw new Error('Montant par trade invalide.');
  const err = capError(copy, env);
  if (err) throw new Error(err);
  return copy;
}

// ------------------------------------------------------------ Telegram

export async function telegram(text, env = process.env, fetchImpl = globalThis.fetch) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return false;
  const r = await fetchImpl(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }),
  });
  return r.ok;
}

// ------------------------------------------------------------ alertes

/**
 * Sans base de données, on traite la minute précédente complète :
 * [début de la minute - 60 s, début de la minute). Appelé chaque minute,
 * chaque ordre tombe dans exactement une fenêtre.
 */
export function alertWindow(now, periodMs = 60e3) {
  const to = Math.floor(now / periodMs) * periodMs;
  return { from: to - periodMs, to };
}

export async function runAlerts(cfg, { now = Date.now(), periodMs = 60e3, deps = {} } = {}) {
  const fetchHl = deps.hlFills || hlFills;
  const fetchPm = deps.pmTrades || pmTrades;
  const { from, to } = alertWindow(now, periodMs);
  const out = [];
  for (const w of cfg.alerts.wallets) {
    try {
      const events = w.platform === 'polymarket' ? await fetchPm(w.address, 50) : await fetchHl(w.address, from);
      for (const e of events) {
        if (e.time >= from && e.time < to && e.notional >= cfg.alerts.minNotional) out.push({ wallet: w, event: e, text: formatAlert(w, e) });
      }
    } catch (err) {
      out.push({ wallet: w, error: err.message, text: `⚠️ ${w.label || w.address} : ${err.message}` });
    }
  }
  return out.sort((a, b) => (a.event?.time || 0) - (b.event?.time || 0));
}

// ------------------------------------------------------------ copy-trading

/**
 * Réconciliation sans état : on compare la direction du leader (Hyperliquid)
 * avec tes positions Capital.com sur chaque marché associé, puis on calcule
 * les actions pour aligner la direction (pas la taille : montant fixe par trade).
 * Toutes les positions ouvertes sur un epic associé sont considérées comme
 * gérées par le copy-trading : utilise un compte dédié.
 */
export function planCopy({ copy, leaderPositions, leaderFills, mine, now }) {
  const actions = [];
  const freshSince = now - copy.freshMinutes * 60e3;
  const epicsOpen = new Set(mine.map((p) => p.epic));

  for (const [coin, epic] of Object.entries(copy.markets)) {
    const lp = leaderPositions.find((p) => p.coin === coin && Math.abs(p.value) >= copy.minLeaderNotional);
    const ldir = lp ? Math.sign(lp.size) : 0;
    const my = mine.filter((p) => p.epic === epic);
    const dirs = new Set(my.map((p) => p.dir));
    const mdir = dirs.size === 1 ? [...dirs][0] : dirs.size === 0 ? 0 : NaN; // NaN : positions mixtes

    if (ldir === mdir) continue;

    for (const p of my) {
      actions.push({ type: 'close', coin, epic, dealId: p.dealId, dir: p.dir, size: p.size, reason: ldir ? 'le leader a changé de sens' : 'le leader a fermé' });
    }
    if (my.length) epicsOpen.delete(epic);

    if (ldir !== 0) {
      const fresh = leaderFills.some((f) => f.coin === coin && f.time >= freshSince && /open|>/i.test(f.dir));
      if (!copy.joinExisting && !fresh) {
        actions.push({ type: 'skip', coin, epic, dir: ldir, reason: `position du leader ouverte il y a plus de ${copy.freshMinutes} min` });
        continue;
      }
      if (epicsOpen.size >= copy.maxPositions) {
        actions.push({ type: 'skip', coin, epic, dir: ldir, reason: `limite de ${copy.maxPositions} position(s) atteinte` });
        continue;
      }
      actions.push({ type: 'open', coin, epic, dir: ldir, amountUsd: copy.amountUsd, leaderValue: lp.value });
      epicsOpen.add(epic);
    }
  }
  return actions.slice(0, 10); // garde-fou : jamais plus de 10 actions par passage
}

export function tradingMode(copy, env = process.env, forceDry = false) {
  if (forceDry || copy.dryRun) return 'simulation';
  return capitalEnv(env) === 'live' ? 'réel' : 'démo';
}

export async function runCopy(cfg, { env = process.env, now = Date.now(), forceDry = false, deps = {} } = {}) {
  const copy = cfg.copy;
  if (!copy.enabled) return { status: 'désactivé', actions: [] };
  if (!isAddress(copy.leader)) return { status: 'erreur', error: 'Adresse du leader invalide dans TL_CONFIG.', actions: [] };
  const capErr = capError(copy, env);
  if (capErr) return { status: 'erreur', error: capErr, actions: [] };
  const mode = tradingMode(copy, env, forceDry);

  // les marchés HIP-3 (ex. xyz:GOLD) ont leur propre état de compte par plateforme
  const dexes = [...new Set(Object.keys(copy.markets).filter((c) => c.includes(':')).map((c) => c.split(':')[0]))];
  const getState = deps.hlState || hlState;
  const [states, fills] = await Promise.all([
    Promise.all(['', ...dexes].map((d) => (d ? getState(copy.leader, d).catch(() => ({ positions: [] })) : getState(copy.leader)))),
    (deps.hlFills || hlFills)(copy.leader, now - Math.max(copy.freshMinutes, 5) * 60e3),
  ]);
  const state = {
    positions: states.flatMap((st) => st.positions || []),
    accountValue: states.reduce((a, st) => a + (+st.accountValue || 0), 0),
  };

  let client = null;
  let mine = [];
  if (capitalConfigured(env)) {
    client = deps.capital || new CapitalClient(env);
    mine = (await client.positions()).filter((p) => Object.values(copy.markets).includes(p.epic));
  } else if (mode !== 'simulation') {
    return { status: 'erreur', mode, error: 'Identifiants Capital.com absents : impossible de trader.', actions: [] };
  }

  const actions = planCopy({ copy, leaderPositions: state.positions, leaderFills: fills, mine, now });

  for (const a of actions) {
    if (a.type === 'skip') continue;
    try {
      if (a.type === 'close') {
        if (mode !== 'simulation') await client.close(a.dealId);
        a.done = true;
      } else if (a.type === 'open') {
        if (!client) {
          a.done = false;
          a.note = 'simulation sans compte Capital.com : taille non calculée';
          continue;
        }
        const m = await client.market(a.epic);
        if (m.status && m.status !== 'TRADEABLE') throw new Error(`marché ${a.epic} fermé (${m.status})`);
        const price = a.dir > 0 ? m.offer : m.bid;
        // montant : fixe, ou selon la conviction du leader, toujours sous le plafond
        a.amountUsd = Math.min(tradeAmount(copy, { leaderValue: a.leaderValue, leaderAccount: state.accountValue }), effectiveCap(copy, env));
        const size = roundSize(a.amountUsd / price, m.minSize);
        if (!(size > 0) || size < m.minSize) {
          throw new Error(`${a.amountUsd} $ donne ${size} unité(s), sous le minimum de ${m.minSize} sur ${a.epic}`);
        }
        a.size = Math.min(size, m.maxSize);
        a.price = price;
        // dernier garde-fou : la valeur réelle de l'ordre ne dépasse jamais le plafond
        if (a.size * price > effectiveCap(copy, env) * 1.001) throw new Error(`ordre de ${Math.round(a.size * price)} $ au-dessus du plafond`);
        a.stops = stopLevels({ dir: a.dir, price, slPct: copy.slPct, tpPct: copy.tpPct, trailing: copy.trailing, decimals: m.decimals });
        if (mode !== 'simulation') Object.assign(a, await client.open({ epic: a.epic, dir: a.dir, size: a.size, ...a.stops }));
        a.done = true;
      }
    } catch (err) {
      a.error = err.message;
    }
  }
  // diagnostic : ce que fait le leader et pourquoi rien n'est copié
  const freshSince = now - copy.freshMinutes * 60e3;
  const leaderDiag = state.positions.map((p) => ({
    coin: p.coin,
    dir: Math.sign(p.size),
    value: Math.abs(p.value),
    epic: copy.markets[p.coin] || null,
    fresh: fills.some((f) => f.coin === p.coin && f.time >= freshSince && /open|>/i.test(f.dir)),
  })).sort((a, b) => b.value - a.value);
  const diag = {
    leaderPositions: leaderDiag,
    leaderFills: fills.length,
    lastFill: fills.reduce((m, f) => Math.max(m, f.time), 0) || null,
    mine: mine.map((p) => ({ epic: p.epic, dir: p.dir, size: p.size })),
    capital: Boolean(client),
  };
  return { status: 'ok', mode, leader: copy.leader, actions, diag };
}

/**
 * Niveaux de protection envoyés avec l'ordre Capital.com :
 * stopLevel / profitLevel (prix), ou stopDistance + trailingStop pour un stop suiveur.
 */
export function stopLevels({ dir, price, slPct = 0, tpPct = 0, trailing = false, decimals }) {
  const d = Number.isInteger(decimals) && decimals >= 0 ? decimals : (price >= 1000 ? 2 : price >= 1 ? 4 : 6);
  const r = (x) => Math.round(x * 10 ** d) / 10 ** d;
  const out = {};
  if (slPct > 0) {
    if (trailing) {
      out.trailingStop = true;
      out.stopDistance = r(price * slPct / 100);
    } else {
      out.stopLevel = r(price * (1 - dir * slPct / 100));
    }
  }
  if (tpPct > 0) out.profitLevel = r(price * (1 + dir * tpPct / 100));
  return out;
}

export function describeAction(a, mode) {
  const tag = mode === 'simulation' ? '🧪 [SIMULATION]' : mode === 'réel' ? '💶 [RÉEL]' : '🎓 [DÉMO]';
  const side = a.dir > 0 ? 'ACHAT' : 'VENTE';
  if (a.type === 'open') {
    const prot = a.stops ? [a.stops.stopLevel && `stop ${a.stops.stopLevel}`, a.stops.trailingStop && `stop suiveur ${a.stops.stopDistance}`, a.stops.profitLevel && `objectif ${a.stops.profitLevel}`].filter(Boolean).join(', ') : '';
    const detail = (a.size ? `${a.size} @ ${a.price} (≈ ${Math.round(a.amountUsd)} $)` : `${a.amountUsd} $`) + (prot ? ` · ${prot}` : '');
    return `${tag} Copy-trading : ouverture ${side} ${a.epic} ${detail}${a.error ? ` — ÉCHEC : ${a.error}` : ''}`;
  }
  if (a.type === 'close') {
    return `${tag} Copy-trading : clôture ${a.epic} (${a.reason})${a.error ? ` — ÉCHEC : ${a.error}` : ''}`;
  }
  return `${tag} Copy-trading : ${a.epic} ignoré (${a.reason})`;
}
