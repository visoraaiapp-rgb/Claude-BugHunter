// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES DU BOT Nasdaq 100 (epic Capital.com US100) : même stratégie MACD 1 h que
//  le bot or, sur un autre marché. Chaque valeur peut être remplacée par une
//  variable d'environnement préfixée par US100_ (ex. US100_RISK_PCT=0.25).
//
//  Règles (backtest Cubrik du 8 déc. 2026, +3,9 % sur 13 mois, baisse max 9,2 %, profit factor 1,07) :
//    Achat  : le MACD (12, 26, 9) croise sa ligne de signal vers le haut
//             et la clôture 1 h est au-dessus de l'EMA 200.
//    Vente  : le MACD croise sa ligne de signal vers le bas
//             et la clôture 1 h est sous l'EMA 200.
//    Sortie : stop à 0,7 %, objectif à 1,4 %, ou au bout de 48 heures.
//    Une seule position Nasdaq 100 à la fois. Chaque bot est indépendant des autres.
// ─────────────────────────────────────────────────────────────────────────────
import type { GoldConfig } from '../gold/config.ts';
import { type BotDef, runBotTick } from './runBot.ts';

export const US100_DEFAULTS: GoldConfig = {
  // Marché
  EPIC: 'US100',                // vérifier avec GET /markets?searchTerm=us%20tech
  POINT_VALUE: 1,               // gain/perte en devise du compte pour 1 point et une taille de 1
                                // (compte en USD : 1 ; compte en EUR : ~0.86, l'inverse du cours EUR/USD)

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
  MAX_SPREAD: 3,                // points : pas d'entrée si le spread est plus large (nuit, ouverture)
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce

  // Gestion du risque (propre à ce bot : s'ajoute à celle des autres bots)
  RISK_PCT: 0.5,                // % du solde risqué par trade (comme dans le backtest)
  MAX_DAILY_LOSS_PCT: 2.0,      // plus d'entrée sur ce marché ce jour-là au-delà
  MAX_CONSEC_LOSSES: 4,         // plus d'entrée sur ce marché ce jour-là après 4 pertes d'affilée
  MAX_SIZE: 5,                  // taille maximale absolue (garde-fou)
};

export const US100_BOT: BotDef = { bot: 'NASDAQ 100', prefix: 'US100', defaults: US100_DEFAULTS, nameMatch: /us\s*tech\s*100|us100|nasdaq/i };

/** Une passe du bot Nasdaq 100, appelée chaque minute par cron-job.org. */
export function runUs100Tick(env: Record<string, string | undefined>, now = new Date()) {
  return runBotTick(US100_BOT, env, now);
}
