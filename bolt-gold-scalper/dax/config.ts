// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES DU BOT DAX (Germany 40, epic Capital.com DE40) — même stratégie
//  MACD 1 h que le bot or, sur un autre marché. Chaque valeur peut être remplacée
//  par une variable d'environnement préfixée par DAX_ (ex. DAX_RISK_PCT=0.25).
//
//  Règles (backtest Cubrik du 8 déc. 2026 sur GER30, +9,6 % sur 13 mois, baisse max 4,5 %) :
//    Achat  : le MACD (12, 26, 9) croise sa ligne de signal vers le haut
//             et la clôture 1 h est au-dessus de l'EMA 200.
//    Vente  : le MACD croise sa ligne de signal vers le bas
//             et la clôture 1 h est sous l'EMA 200.
//    Sortie : stop à 0,7 %, objectif à 1,4 %, ou au bout de 48 heures.
//    Une seule position DAX à la fois. Le bot or et le bot DAX sont indépendants.
// ─────────────────────────────────────────────────────────────────────────────
import type { GoldConfig } from '../gold/config.ts';

export const DAX_DEFAULTS: GoldConfig = {
  // Marché
  EPIC: 'DE40',                 // vérifier avec GET /markets?searchTerm=germany
  POINT_VALUE: 1,               // gain/perte en devise du compte pour 1 point et une taille de 1
                                // (compte en EUR : 1 ; compte en USD : ~1.16, le cours EUR/USD)

  // Signal (bougies de 1 heure)
  MACD_FAST: 12,
  MACD_SLOW: 26,
  MACD_SIGNAL: 9,
  TREND_EMA: 200,
  ENTRY_WINDOW_MIN: 10,         // n'entre que dans les 10 min qui suivent la clôture de la bougie signal

  // Sorties (en % du prix d'entrée)
  SL_PCT: 0.7,
  TP_PCT: 1.4,
  MAX_HOLD_H: 48,               // clôture forcée au bout de 48 heures

  // Filtres
  MAX_SPREAD: 4,                // points : pas d'entrée si le spread est plus large (nuit, ouverture)
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce

  // Gestion du risque (propre au bot DAX : s'ajoute à celle du bot or)
  RISK_PCT: 0.5,                // % du solde risqué par trade (comme dans le backtest)
  MAX_DAILY_LOSS_PCT: 2.0,      // plus d'entrée DAX ce jour-là au-delà
  MAX_CONSEC_LOSSES: 4,         // plus d'entrée DAX ce jour-là après 4 pertes d'affilée
  MAX_SIZE: 5,                  // taille maximale absolue (garde-fou)
};

/** Applique les surcharges DAX_* lues dans l'environnement. */
export function loadDaxConfig(env: Record<string, string | undefined>): GoldConfig {
  const cfg: Record<string, unknown> = { ...DAX_DEFAULTS };
  for (const [k, def] of Object.entries(DAX_DEFAULTS)) {
    const raw = env[`DAX_${k}`];
    if (raw === undefined || raw === '') continue;
    if (typeof def === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(`DAX_${k} doit être un nombre (reçu « ${raw} »)`);
      cfg[k] = n;
    } else {
      cfg[k] = raw;
    }
  }
  return cfg as GoldConfig;
}
