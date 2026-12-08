# Recherche d'une stratégie or rentable à 20 trades par jour

Date : 8 décembre 2026. Données : **XAU/USD réel, bougies de 5 minutes, 12 mois** (8 déc. 2025 → 7 déc. 2026),
backtests lancés sur Cubrik (entrée à l'ouverture de la bougie suivante, stop prioritaire si stop et objectif sont touchés
dans la même bougie, 2,3 points de base de spread et slippage par aller-retour, 0,2 % de risque par trade).

## Résultats

| Stratégie (les deux sens) | Trades / jour | Gagnants | Profit factor | Résultat net | Frais simulés | Avant frais ≈ |
|---|---|---|---|---|---|---|
| RSI 3 < 10 / > 90 dans le sens de l'EMA 200 | 4,4 | 54 % | 0,86 | −11,8 % | 2 434 $ | +12 % |
| EMA 9 / 21 dans le sens de l'EMA 200 | 6,5 | 36 % | 0,82 | −29,2 % | 4 149 $ | +12 % |
| Supertrend (10, 2) | 12,8 | 33 % | 0,84 | −42,9 % | 5 377 $ | +11 % |
| Bollinger 20/2 dans le sens de l'EMA 200 | 5,1 | 39 % | 0,78 | −28,6 % | 3 471 $ | +6 % |
| RSI 3 < 20 / > 80 dans le sens de l'EMA 200 | 12,9 | 52 % | 0,74 | −50,4 % | 5 439 $ | +4 % |
| Hull 21 dans le sens de l'EMA 200 | 15,5 | 31 % | 0,73 | −68,6 % | 7 006 $ | +1 % |
| Bollinger 20/2 si ADX < 20 | 6,9 | 46 % | 0,76 | −34,8 % | 3 428 $ | 0 % |
| RSI 3 < 15 / > 85 si ADX < 20 | 10,0 | 52 % | 0,65 | −50,7 % | 4 307 $ | −8 % |
| Cassure du dernier sommet / creux | 14,0 | 32 % | 0,65 | −78,6 % | 6 884 $ | −10 % |
| Reprise du VWAP de séance | 0 | — | — | — | — | (aucun signal) |

« Avant frais » = résultat net + frais simulés, en % du capital de départ. C'est approximatif, car le capital
diminue au fil des pertes et les frais avec lui.

## Ce que cela montre

1. **Aucune des 10 stratégies n'est rentable.** Les moins mauvaises perdent 12 % par an.
2. **Avant frais, toutes sont proches de zéro** : entre −10 % et +12 % sur un an, avec des milliers de trades.
   Ramené à un trade, c'est au mieux +0,06 R. Ces indicateurs n'ont pratiquement pas d'avantage sur l'or en 5 minutes.
3. **Plus il y a de trades, plus la perte est forte.** Au-delà de 12 trades par jour, toutes perdent 40 % à 80 %.
   Chaque trade paie le spread, alors que l'avantage par trade est quasi nul.
4. **Avec les frais de Capital.com** (spread ≈ 0,35 $ ≈ 1 point de base, au lieu de 2,3 dans ces tests), la meilleure,
   « RSI 3 < 10 / > 90 », serait à peu près à l'équilibre. Elle ne fait que 4 trades par jour, et c'est sans compter
   les élargissements du spread aux annonces ou la nuit.

## Conclusion

Aucune stratégie testée n'est rentable à 20 trades par jour. Pour l'être, il faudrait un avantage d'au moins 0,25 R par trade
avant frais, soit environ cinq fois celui des meilleures stratégies testées. Avec des indicateurs classiques, une exécution
au marché toutes les minutes (cron-job.org) et le spread d'un CFD, cet avantage n'apparaît pas sur 12 mois d'or réel.

Tester encore des dizaines de variantes sur la même année finirait par en faire sortir une qui « gagne ». Ce serait du hasard
(surapprentissage), et elle perdrait ensuite en réel.

## Pistes réalistes

- **Moins de trades, plus d'avantage par trade** : objectifs plus larges (0,5 à 1 %), unité de temps de 15 min ou 1 h,
  en visant 1 à 5 trades par jour. Les frais y pèsent 3 à 10 fois moins.
- **Partir de la seule piste presque à l'équilibre** (RSI 3 < 10 / > 90 dans le sens de l'EMA 200), et la valider sur une
  autre période (5 ans d'historique) avant tout réglage.
- **Réduire le coût d'exécution** : ordres limites plutôt qu'au marché. Bolt.new + cron-job.org ne le permettent pas facilement.

---

# Piste 1 : moins de trades, objectifs plus larges (15 min et 1 h)

Demandé sur 5 ans, mais **Cubrik n'a l'historique de XAU/USD que depuis fin octobre 2025** : chaque test porte en
réalité sur **environ 13 mois**. Six stratégies ont été fixées avant de lancer les tests et n'ont pas été réglées ensuite.
Risque : 0,5 % par trade.

| Stratégie | Unité de temps | Trades / jour | Gagnants | Profit factor | Résultat | Baisse max |
|---|---|---|---|---|---|---|
| **MACD / signal dans le sens de l'EMA 200** (stop 0,7 %, objectif 1,4 %) | 1 h | 0,7 | 38 % | **1,16** | **+9,8 %** | 5,1 % |
| Repli en tendance (EMA 50/200, RSI 14 < 40, reprise EMA 20) | 1 h | 0,25 | 35 % | 1,06 | +1,2 % | 4,3 % |
| EMA 20 / 50 avec ADX > 20 | 15 min | 0,8 | 37 % | 1,00 | +0,2 % | 9,0 % |
| Survente RSI 3 dans le sens de l'EMA 200 | 15 min | 1,4 | 60 % | 0,87 | −6,6 % | 11,4 % |
| Cassure en tendance forte (ADX > 25) | 15 min | 1,4 | 35 % | 0,91 | −9,4 % | 14,5 % |
| Supertrend (10, 3) dans le sens de l'EMA 200 | 15 min | 1,3 | 31 % | 0,89 | −11,3 % | 17,4 % |

## Robustesse du MACD 1 h

| Variante | Période | Résultat | Profit factor |
|---|---|---|---|
| XAU/USD, stop 0,5 % / objectif 1,0 % | 13 mois | **+15,0 %** | 1,21 |
| XAU/USD, stop 0,7 % / objectif 1,4 % (référence) | 13 mois | +9,8 % | 1,16 |
| XAU/USD, stop 1,0 % / objectif 2,0 % | 13 mois | −1,0 % | 0,98 |
| Contrat perpétuel XAU/USDT, mêmes règles | 12 mois | **+16,6 %** | 1,23 |
| XAUT/USDT, mêmes règles (frais simulés 10 pdb, 4 fois plus) | 8 mois | −3,0 % | 0,94 |

## Lecture

- **Le MACD 1 h est la seule piste positive et assez stable** : 3 variantes sur 5 gagnent. Les deux qui perdent
  s'expliquent : un stop plus large, ou des frais 4 fois plus élevés (XAUT ; avant frais il gagnerait environ 8 %).
- **Ce n'est pas encore une preuve.** Tous les tests couvrent les mêmes 12 à 13 mois. Environ 190 trades, c'est
  statistiquement faible : un avantage de 0,1 à 0,15 R par trade peut encore être dû au hasard. C'est aussi la meilleure
  de 6 stratégies, donc un peu favorisée par la sélection. Une partie notable du gain vient de juin 2026.
- **Fréquence** : environ 0,7 trade par jour, très loin des 20 trades par jour demandés au départ.

## Étape suivante recommandée

Faire tourner le MACD 1 h (stop 0,5 à 0,7 %, objectif 2 fois le stop) **en démo pendant 2 à 3 mois**, puis comparer
aux résultats ci-dessus avant tout passage en réel.

# Scalping intensif, nouvelle série (8 déc. 2026)

Quatre familles de stratégies différentes des 10 premières, fixées avant les tests et non réglées ensuite.
Mêmes conditions : XAU/USD réel en 5 min sur 12 mois, 2,3 points de base de frais par aller-retour, 0,2 % de risque par trade.
**Le 1 minute est impossible à tester** : Cubrik ne garde pas d'historique 1 min pour les métaux (« timeframe_unavailable »).

| Stratégie (les deux sens, dans le sens de l'EMA 200) | Stop / objectif | Trades / jour | Gagnants | Profit factor | Résultat net | Frais | Avant frais ≈ |
|---|---|---|---|---|---|---|---|
| Cassure de la bande de Keltner avec ADX > 25 | 0,25 / 0,5 % | 3,4 | 37 % | 1,00 | −0,3 % | 1 621 $ | +16 % |
| Balayage du dernier creux / sommet puis reprise | 0,2 / 0,4 % | 6,2 | 32 % | 0,83 | −31,3 % | 3 054 $ | 0 % |
| Stochastique (5, 3, 3) sorti de survente, ADX > 20 | 0,2 / 0,4 % | 5,8 | 31 % | 0,81 | −30,8 % | 2 751 $ | −3 % |
| Retour dans un « fair value gap » en structure haussière / baissière | 0,2 / 0,4 % | 15,2 | 31 % | 0,85 | −51,7 % | 5 866 $ | −23 % |

**Bilan : 14 stratégies de scalping testées en 5 min, aucune rentable après frais.** La seule à l'équilibre (cassure Keltner)
fait 3 à 4 trades par jour, pas 20. Avec le spread de Capital.com (≈ 1 point de base au lieu de 2,3), elle gagnerait peut-être
quelques % par an. Mais c'est la meilleure de 14 essais, sur une seule année : ce résultat peut être dû au hasard.

# Stratégie à faire tourner en parallèle du bot or (8 déc. 2026)

Trois stratégies fixées avant les tests, chacune testée telle quelle sur 8 marchés de Capital.com autres que l'or
(historique Cubrik disponible : environ 13 mois, depuis fin octobre 2025). Risque 0,5 % par trade, frais Cubrik propres à chaque marché.

## A. La règle du bot or (MACD 1 h dans le sens de l'EMA 200, stop 0,7 %, objectif 1,4 %, 48 h max), sans aucun réglage

| Marché | Trades | Gagnants | Profit factor | Résultat | Baisse max |
|---|---|---|---|---|---|
| **DAX (GER30 / DE40)** | 145 | 42 % | **1,22** | **+9,6 %** | 4,5 % |
| Argent (XAG/USD) | 236 | 36 % | 1,08 | +6,4 % | 8,4 % |
| GBP/USD | 101 | 51 % | 1,31 | +3,9 % | 2,4 % |
| Nasdaq 100 | 185 | 37 % | 1,07 | +3,9 % | 9,2 % |
| S&P 500 | 138 | 43 % | 1,06 | +2,4 % | 6,7 % |
| EUR/USD | 102 | 51 % | 1,05 | +0,6 % | 3,8 % |
| Pétrole (WTI) | 250 | 32 % | 0,87 | −10,7 % | 11,7 % |
| USD/JPY | 0 | — | — | — | (taille minimale non atteinte dans le simulateur) |

## B. Cassure du plus haut / plus bas de 20 bougies 4 h dans le sens de l'EMA 200 (stop 1,5 %, objectif 3 %)

Argent +15,3 % (PF 1,48, 106 trades), EUR/USD +1,6 %, pétrole +0,3 %, GBP/USD −1,0 %, Nasdaq −2,5 %, DAX −2,7 %,
S&P 500 −6,2 %, USD/JPY aucun trade. Positive sur un seul marché nettement : probablement la forte tendance de l'argent
sur la période, pas un avantage général.

## C. RSI 2 < 10 au-dessus de la moyenne 200 jours (journalier, achat seulement)

Non concluant : la moyenne 200 jours laisse seulement 4 mois de mesure, 0 à 6 trades par marché.

## Lecture

- **La règle MACD 1 h gagne sur 6 marchés sur 7** où elle a tradé, sans aucun réglage : c'est le résultat le plus solide de
  toute cette recherche, car il ne s'agit pas d'une règle choisie parmi beaucoup d'autres sur un seul marché.
- **Le DAX est le meilleur candidat pour un second bot** : +9,6 %, baisse max 4,5 %, 9 mois gagnants sur 14,
  frais faibles (spread du DE40 ≈ 1 à 2 points sur ~26 000).
- Limites : toujours les mêmes 13 mois ; le DAX et l'or ont donné des résultats proches, mais leurs mauvais mois ne
  coïncident pas toujours, ce qui est l'intérêt de les combiner.

# Plus de trades par jour sur l'or et le DAX : MACD en 15 min (8 déc. 2026)

Même règle que les bots (croisement MACD 12/26/9 dans le sens de l'EMA 200, 96 bougies max), appliquée sur des bougies de 15 min.
Données Cubrik du 8 déc. 2025 au 7 déc. 2026, risque 0,5 % par trade.

| Marché | Stop / objectif | Trades (par jour ouvré) | Gagnants | Profit factor | Résultat | Baisse max |
|---|---|---|---|---|---|---|
| Or | 0,35 % / 0,7 % | 669 (~2,6) | 32 % | 0,93 | −14,4 % | 28,0 % |
| Or | 0,5 % / 1,0 % | 504 (~2,0) | 35 % | 1,01 | +1,4 % | 19,1 % |
| DAX | 0,35 % / 0,7 % | 473 (~1,8) | 36 % | 1,04 | +5,7 % | 15,1 % |
| DAX | 0,5 % / 1,0 % | 335 (~1,3) | 41 % | 1,05 | +4,7 % | 9,8 % |

Conclusion : passer en 15 min multiplie les trades par 2 à 4 mais fait tomber l'avantage à presque rien
(profit factor 0,93 à 1,05, avec des baisses deux à trois fois plus fortes). Sur l'or, c'est perdant ou à l'équilibre.
Les bots restent en 1 h. Pour avoir plus de trades, il vaut mieux ajouter des marchés où la règle 1 h a tenu
(GBP/USD, Nasdaq 100, S&P 500) que de descendre en unité de temps.
