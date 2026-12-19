// Gestion du risque : taille de position, limites journalières, filtres.

import { roundSize } from './capital.js';

export const DEFAULT_RISK = {
  sizing: 'risk', // 'risk' : % du capital risqué au stop ; 'fixed' : taille fixe
  riskPct: 0.5, // % du solde perdu si le stop est touché
  fixedSize: 1,
  maxNotional: 5000, // valeur maximale d'une position (devise du compte, approximative)
  maxPositions: 3, // positions du robot ouvertes en même temps
  maxPerEpic: 1,
  maxDailyLossPct: 3, // arrêt automatique du robot pour la journée
  maxTradesPerDay: 10,
  maxSpreadAtr: 0.3, // refuse si le spread dépasse 30 % de l'ATR
  cooldownMin: 30, // pas de nouveau trade sur le même marché pendant N minutes
};

/**
 * Taille à envoyer. Approximation : 1 unité de taille = 1 unité de devise de
 * cotation par point de prix (cas des CFD Capital.com). Si la devise de
 * cotation diffère de celle du compte, le risque réel diffère d'autant :
 * l'écran affiche donc la taille et la perte estimée avant tout envoi.
 */
export function positionSize({ balance, entry, sl, minSize = 0, maxSize = Infinity }, risk = DEFAULT_RISK) {
  const dist = Math.abs(entry - sl);
  if (!(dist > 0)) return { size: 0, reason: 'Distance au stop nulle' };
  let size = risk.sizing === 'fixed' ? +risk.fixedSize : (balance * risk.riskPct / 100) / dist;
  const capByNotional = risk.maxNotional > 0 ? risk.maxNotional / entry : Infinity;
  if (size > capByNotional) size = capByNotional;
  if (size > maxSize) size = maxSize;
  size = roundSize(size, minSize || 0.01);
  if (minSize && size < minSize) {
    return { size: 0, reason: `Taille calculée sous le minimum du marché (${minSize}) : trade ignoré plutôt que de risquer davantage.` };
  }
  return { size, estLoss: size * dist, notional: size * entry };
}

/** Vérifie toutes les règles avant d'ouvrir. Renvoie la liste des refus (vide = autorisé). */
export function preTradeChecks({ sig, epic, spread, managed, journalToday, dayPnlPct, now = Date.now(), lastTradeAt = {} }, risk = DEFAULT_RISK) {
  const refus = [];
  const open = managed.filter((m) => m.status === 'open');
  if (open.length >= risk.maxPositions) refus.push(`Déjà ${open.length} positions ouvertes (max. ${risk.maxPositions})`);
  if (open.filter((m) => m.epic === epic).length >= risk.maxPerEpic) refus.push(`Déjà une position sur ${epic}`);
  if (dayPnlPct <= -Math.abs(risk.maxDailyLossPct)) refus.push(`Perte du jour ${dayPnlPct.toFixed(2)} % ≥ limite ${risk.maxDailyLossPct} %`);
  if (journalToday >= risk.maxTradesPerDay) refus.push(`${journalToday} trades aujourd'hui (max. ${risk.maxTradesPerDay})`);
  if (Number.isFinite(spread) && sig.atr > 0 && spread > risk.maxSpreadAtr * sig.atr) refus.push(`Spread trop large (${spread} > ${risk.maxSpreadAtr} × ATR)`);
  const last = lastTradeAt[epic];
  if (last && now - last < risk.cooldownMin * 60e3) refus.push(`Pause de ${risk.cooldownMin} min sur ${epic}`);
  return refus;
}
