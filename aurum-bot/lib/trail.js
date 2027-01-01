// Stop suiveur sur gain (trades automatiques des modes Tendance et Tendance lente).
//  - Tant que le gain n'a pas atteint `trailPips` pips, le stop ne bouge pas.
//  - Ensuite, le stop garantit `trailKeep` % (la moitié par défaut) du gain maximal atteint :
//    stop = entrée + trailKeep % × gain. Il ne recule jamais : le stop en place est la mémoire du
//    meilleur gain déjà vu, un niveau moins protecteur est ignoré.
// Le take-profit éventuel n'est jamais modifié. Pip : 0,10 $ sur l'or, 1 $ sur le bitcoin (réglable).

export const TRAIL = { trailOn: true, trailPips: 60, trailKeep: 50 };
export const PIP = { GOLD: 0.1, BTCUSD: 1 };

/**
 * Nouveau niveau de stop, ou null s'il ne faut rien changer.
 * { dir, entry, price (prix de clôture : bid pour un achat, ask pour une vente), stop (actuel ou null),
 *   pip ($ par pip), startPips, keepPct, decimals }
 */
export function trailLevel({ dir, entry, price, stop = null, pip, startPips, keepPct = 50, decimals = 2 }) {
  if (!(startPips > 0) || !(pip > 0) || !(entry > 0) || !(price > 0) || !dir) return null;
  const gain = (price - entry) * dir;
  if (gain + 1e-9 < startPips * pip) return null;
  const raw = entry + dir * gain * (keepPct / 100);
  const k = 10 ** decimals;
  // arrondi du côté prudent (vers l'entrée) : jamais plus que la part promise
  const lvl = (dir > 0 ? Math.floor(raw * k + 1e-6) : Math.ceil(raw * k - 1e-6)) / k;
  if (Number.isFinite(stop) && stop !== null && (lvl - stop) * dir <= 1e-9) return null; // jamais en arrière
  return lvl;
}
