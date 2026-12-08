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
