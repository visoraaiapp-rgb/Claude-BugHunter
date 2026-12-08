// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES DU BOT ARGENT (XAG/USD, epic Capital.com SILVER) — même stratégie
//  MACD 1 h que le bot or, sur l'argent. Chaque valeur peut être remplacée par une
//  variable d'environnement préfixée par SILVER_ (ex. SILVER_RISK_PCT=0.25).
//
//  Règles (backtest Cubrik du 8 déc. 2026 sur XAG/USD : +6,4 % sur 13 mois, baisse max 8,4 %,
//  mais avec un spread simulé de 0,5 point de base ; au spread habituel de Capital.com,
//  ~0,025 $ soit ~5 points de base, le résultat estimé est proche de zéro) :
//    Achat  : le MACD (12, 26, 9) croise sa ligne de signal vers le haut
//             et la clôture 1 h est au-dessus de l'EMA 200.
//    Vente  : le MACD croise sa ligne de signal vers le bas
//             et la clôture 1 h est sous l'EMA 200.
//    Sortie : stop à 0,7 %, objectif à 1,4 %, ou au bout de 48 heures.
//    Une seule position argent à la fois. Les bots or, DAX et argent sont indépendants.
// ─────────────────────────────────────────────────────────────────────────────
import type { GoldConfig } from '../gold/config.ts';

export const SILVER_DEFAULTS: GoldConfig = {
  // Marché
  EPIC: 'SILVER',               // vérifier avec GET /markets?searchTerm=silver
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
  MAX_SPREAD: 0.05,             // $ : pas d'entrée si le spread est plus large (habituel : ~0,025 $)
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce

  // Gestion du risque (propre au bot argent : s'ajoute à celle des bots or et DAX)
  RISK_PCT: 0.5,                // % du solde risqué par trade (comme dans le backtest)
  MAX_DAILY_LOSS_PCT: 2.0,      // plus d'entrée argent ce jour-là au-delà
  MAX_CONSEC_LOSSES: 4,         // plus d'entrée argent ce jour-là après 4 pertes d'affilée
  MAX_SIZE: 2000,               // taille maximale absolue (garde-fou) : le stop ne fait que ~0,30 $,
                                // il faut ~160 unités pour risquer 50 $ (bien plus que sur l'or)
};

/** Applique les surcharges SILVER_* lues dans l'environnement. */
export function loadSilverConfig(env: Record<string, string | undefined>): GoldConfig {
  const cfg: Record<string, unknown> = { ...SILVER_DEFAULTS };
  for (const [k, def] of Object.entries(SILVER_DEFAULTS)) {
    const raw = env[`SILVER_${k}`];
    if (raw === undefined || raw === '') continue;
    if (typeof def === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(`SILVER_${k} doit être un nombre (reçu « ${raw} »)`);
      cfg[k] = n;
    } else {
      cfg[k] = raw;
    }
  }
  return cfg as GoldConfig;
}
