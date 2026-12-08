// ─────────────────────────────────────────────────────────────────────────────
//  PARAMÈTRES OR (XAU/USD) — le seul fichier à modifier pour régler le bot.
//  Toutes les distances sont en dollars ($) sur le prix de l'once.
//  Chaque valeur peut être remplacée par une variable d'environnement
//  du même nom préfixée par GOLD_ (ex. GOLD_RISK_PCT=0.3).
// ─────────────────────────────────────────────────────────────────────────────

export const GOLD_DEFAULTS = {
  // Marché
  EPIC: 'GOLD',                 // vérifier avec GET /markets?searchTerm=gold
  POINT_VALUE: 1,               // gain/perte en devise du compte pour 1 $ de mouvement et une taille de 1
                                // (compte en USD : 1 ; compte en EUR : ~0.86, à ajuster au cours EUR/USD)

  // Tendance (bougies M5)
  TREND_EMA_FAST: 50,
  TREND_EMA_SLOW: 200,

  // Entrée (bougies M1)
  EMA_PULLBACK: 20,             // zone de repli : entre l'EMA 20…
  EMA_SUPPORT: 50,              // …et l'EMA 50
  PULLBACK_LOOKBACK: 5,         // le repli doit avoir eu lieu dans les 5 dernières bougies
  RSI_PERIOD: 14,
  RSI_LONG: 40,                 // achat : le RSI a touché ≤ 40 pendant le repli puis repasse au-dessus
  RSI_SHORT: 60,                // vente : le RSI a touché ≥ 60 pendant le repli puis repasse en dessous
  ATR_PERIOD: 14,

  // Sorties (multiples de l'ATR M1)
  SL_ATR: 1.2,
  TP_ATR: 1.8,
  BREAKEVEN_ATR: 1.0,           // quand le gain atteint 1 × ATR, le stop passe au prix d'entrée
  BREAKEVEN_BUFFER: 0.10,       // $ ajoutés au prix d'entrée pour couvrir le spread
  MAX_HOLD_MIN: 45,             // clôture forcée au bout de 45 minutes

  // Filtres de marché
  MAX_SPREAD: 0.60,             // $ : pas d'entrée si le spread est plus large
  MIN_ATR: 0.40,                // $ : marché trop calme en dessous
  MAX_ATR: 6.00,                // $ : marché trop agité au-dessus
  SESSIONS_PARIS: '09:00-11:00,14:00-17:30',   // heures de Paris, séparées par des virgules
  TRADE_DAYS: '1,2,3,4,5',      // 1 = lundi … 5 = vendredi
  FRIDAY_STOP: '16:00',         // le vendredi, plus d'entrée après cette heure (Paris)
  NEWS_BLACKOUTS: '',           // annonces en UTC, ex. "2026-12-10T19:00,2027-01-09T13:30"
  NEWS_WINDOW_MIN: 30,          // minutes bloquées avant ET après chaque annonce
  NFP_AUTO: true,               // bloque 13:00-15:00 Paris le premier vendredi du mois (NFP)

  // Gestion du risque
  RISK_PCT: 0.5,                // % du solde risqué par trade
  MAX_TRADES_DAY: 6,
  MAX_DAILY_LOSS_PCT: 2.0,      // arrêt du bot pour la journée au-delà
  MAX_CONSEC_LOSSES: 3,         // arrêt pour la journée après 3 pertes d'affilée
  COOLDOWN_MIN: 5,              // pause après chaque clôture
  MAX_SIZE: 5,                  // taille maximale absolue (garde-fou)
};

export type GoldConfig = typeof GOLD_DEFAULTS;

// ─────────────────────────────────────────────────────────────────────────────
//  PROFILS — choisis avec la variable GOLD_PROFILE (défaut : « prudent »).
//  Un profil ne remplace que les valeurs qu'il liste ; les variables GOLD_*
//  restent prioritaires sur le profil.
// ─────────────────────────────────────────────────────────────────────────────

export const GOLD_PROFILES: Record<string, Partial<GoldConfig>> = {
  // Profil d'origine : peu de trades (quelques-uns par semaine), filtres stricts.
  prudent: {},

  // Objectif : 20 trades par jour ou plus. Règles plus souples, positions courtes,
  // journée de trading élargie, risque par trade réduit pour encaisser les séries de pertes.
  rapide: {
    TREND_EMA_FAST: 20,         // tendance M5 plus réactive (EMA 20 / 50)
    TREND_EMA_SLOW: 50,
    EMA_PULLBACK: 9,            // repli sur l'EMA 9…
    EMA_SUPPORT: 21,            // …sans clôturer sous l'EMA 21
    PULLBACK_LOOKBACK: 3,
    RSI_PERIOD: 7,
    RSI_LONG: 60,               // seuils larges : c'est le réglage qui fait monter la fréquence
    RSI_SHORT: 40,
    SL_ATR: 1.2,
    TP_ATR: 1.5,
    BREAKEVEN_ATR: 0.7,
    BREAKEVEN_BUFFER: 0.05,
    MAX_HOLD_MIN: 15,
    MIN_ATR: 0.30,
    SESSIONS_PARIS: '08:00-12:00,13:00-21:00',
    FRIDAY_STOP: '19:00',
    RISK_PCT: 0.2,              // 20 trades × 0,2 % : une mauvaise journée reste sous le plafond de 3 %
    MAX_TRADES_DAY: 40,
    MAX_DAILY_LOSS_PCT: 3.0,
    MAX_CONSEC_LOSSES: 6,
    COOLDOWN_MIN: 1,
  },
};

/** Profil puis surcharges GOLD_* lues dans l'environnement. */
export function loadGoldConfig(env: Record<string, string | undefined>): GoldConfig {
  const name = (env.GOLD_PROFILE || 'prudent').toLowerCase();
  const profile = GOLD_PROFILES[name];
  if (!profile) throw new Error(`GOLD_PROFILE inconnu : « ${name} » (choix : ${Object.keys(GOLD_PROFILES).join(', ')})`);
  const cfg: Record<string, unknown> = { ...GOLD_DEFAULTS, ...profile };
  for (const [k, def] of Object.entries(GOLD_DEFAULTS)) {
    const raw = env[`GOLD_${k}`];
    if (raw === undefined || raw === '') continue;
    if (typeof def === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(`GOLD_${k} doit être un nombre (reçu « ${raw} »)`);
      cfg[k] = n;
    } else if (typeof def === 'boolean') {
      cfg[k] = /^(1|true|oui|yes)$/i.test(raw);
    } else {
      cfg[k] = raw;
    }
  }
  return cfg as GoldConfig;
}
