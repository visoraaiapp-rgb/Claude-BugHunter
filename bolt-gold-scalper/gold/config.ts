// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES DU BOT OR (XAU/USD) — stratégie MACD en bougies de 1 heure.
//  Chaque valeur peut être remplacée par une variable d'environnement du même
//  nom préfixée par GOLD_ (ex. GOLD_SL_PCT=0.5).
//
//  Règles (identiques au backtest Cubrik du 8 déc. 2026, +9,8 % sur 13 mois) :
//    Achat  : le MACD (12, 26, 9) croise sa ligne de signal vers le haut
//             et la clôture est au-dessus de l'EMA 200.
//    Vente  : le MACD croise sa ligne de signal vers le bas
//             et la clôture est sous l'EMA 200.
//    Sortie : stop à 0,7 %, objectif à 1,4 %, ou au bout de 48 heures.
//    Une seule position à la fois ; un signal inverse pendant une position est ignoré.
// ─────────────────────────────────────────────────────────────────────────────

export const GOLD_DEFAULTS = {
  // Marché
  EPIC: 'GOLD',                 // vérifier avec GET /markets?searchTerm=gold
  POINT_VALUE: 1,               // gain/perte en devise du compte pour 1 $ de mouvement et une taille de 1
                                // (compte en USD : 1 ; compte en EUR : ~0.86, à ajuster au cours EUR/USD)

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
  MAX_SPREAD: 1.0,              // $ : pas d'entrée si le spread est plus large
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce

  // Gestion du risque
  RISK_PCT: 0.5,                // % du solde risqué par trade (comme dans le backtest)
  MAX_DAILY_LOSS_PCT: 2.0,      // plus d'entrée ce jour-là au-delà
  MAX_CONSEC_LOSSES: 4,         // plus d'entrée ce jour-là après 4 pertes d'affilée
  MAX_SIZE: 5,                  // taille maximale absolue (garde-fou)
};

export type GoldConfig = typeof GOLD_DEFAULTS;

/** Applique les surcharges GOLD_* lues dans l'environnement. */
export function loadGoldConfig(env: Record<string, string | undefined>): GoldConfig {
  const cfg: Record<string, unknown> = { ...GOLD_DEFAULTS };
  for (const [k, def] of Object.entries(GOLD_DEFAULTS)) {
    const raw = env[`GOLD_${k}`];
    if (raw === undefined || raw === '') continue;
    if (typeof def === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(`GOLD_${k} doit être un nombre (reçu « ${raw} »)`);
      cfg[k] = n;
    } else {
      cfg[k] = raw;
    }
  }
  return cfg as GoldConfig;
}
