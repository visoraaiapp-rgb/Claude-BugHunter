# Backtest AURUM X4 — juin à décembre 2026

Le script `scripts/backtest.js` fait tourner **le vrai robot** (`lib/bot.js`, `lib/strategy.js`) minute par
minute sur l'historique, avec un courtier simulé.

**Période :** 1er juin au 30 décembre 2026, 7 mois, environ 306 000 bougies M1 par marché.

**Données :** archives officielles Binance (`data.binance.vision`).
- Bitcoin : BTC/USDT.
- Or : PAXG/USDT (jeton adossé à l'or), dont on retire les heures de fermeture de l'or.

**Hypothèses du courtier simulé :**
- Solde de départ : 2 000 $.
- Écart achat/vente : 0,40 $ pour l'or, 50 $ pour le BTC.
- Marge : 5 % pour l'or, 50 % pour le BTC.
- Un ordre est refusé si la marge est insuffisante.
- Clôture forcée quand les capitaux tombent sous 50 % de la marge utilisée.

**Réglages :** ceux par défaut de l'app (lot de départ 1 oz pour l'or, 0,01 BTC pour le bitcoin,
perte max. 150 $ par panier, 300 $ par jour). La garde des annonces est coupée, faute d'historique
du calendrier économique.

**Deux fréquences de surveillance :**
- *1/min* : un cycle par minute, ce qui correspond à la production actuelle quand l'app est fermée
  (ping cron-job.org) ;
- *4/min* : quatre cycles par minute, aux extrêmes de chaque bougie. C'est optimiste.

## Résultats (solde de départ 2 000 $)

| Marché · mode | Cycles | Résultat | Paniers | Réussite | Gain moyen | Perte moyenne | Facteur de profit | Baisse max. |
|---|---|---|---|---|---|---|---|---|
| Or · couverture auto | 1/min | **−1 224 $** (−61 %) | 1 937 | 96,9 % | +4,30 | −154,92 | 0,87 | −2 169 $ |
| Or · couverture auto | 4/min | +12 837 $ (+642 %) | 10 484 | 98,1 % | +4,47 | −165,82 | 1,39 | −863 $ |
| Or · marché volatil | 1/min | **−1 305 $** (−65 %) | 1 448 | 95,5 % | +6,46 | −157,44 | 0,87 | −2 735 $ |
| Or · marché volatil | 4/min | −76 $ (−4 %) | 2 789 | 96,2 % | +6,36 | −160,12 | 1,00 | −1 686 $ |
| Bitcoin · couverture auto | 1/min | **−494 $** (−25 %) | 100 | 95,0 % | +2,81 | −152,18 | 0,35 | −602 $ |
| Bitcoin · couverture auto | 4/min | −74 $ (−4 %) | 258 | 97,7 % | +3,31 | −151,49 | 0,92 | −402 $ |
| Bitcoin · marché volatil | 1/min | **−124 $** (−6 %) | 62 | 95,2 % | +5,74 | −154,32 | 0,73 | −374 $ |
| Bitcoin · marché volatil | 4/min | −345 $ (−17 %) | 97 | 93,8 % | +6,15 | −150,78 | 0,62 | −485 $ |

## Lecture

1. **Taux de réussite trompeur.** 95 à 98 % de paniers gagnants, mais un panier perdant
   (environ −150 $) efface 25 à 50 paniers gagnants (+3 à +6 $). C'est le profil classique d'une
   couverture à lots croissants (martingale).
2. **Dans les conditions réelles de production (1/min), les 4 configurations perdent.** L'or perd
   61 à 65 % du capital en 7 mois.
3. **Le seul résultat positif (or, couverture auto, 4/min) n'est pas fiable :**
   - Il suppose que le robot voit le plus haut et le plus bas exacts de chaque minute.
   - Sur PAXG, ces extrêmes viennent souvent des allers-retours entre prix d'achat et de vente d'un
     marché très peu liquide : 23 % de bougies M1 sans aucun mouvement, volume médian de 0,55 once
     par minute.
   - Avec un objectif de 2 $ sur 1 once, c'est ce bruit qui déclenche les gains.
   - La même configuration surveillée une fois par minute perd 61 %.
4. **Marge :** avec 2 000 $, Capital.com refuserait les couches 4 à 6 sur l'or (jusqu'à 14 700 $ de
   marge demandés) et les couches 3 à 6 sur le bitcoin. Les couvertures refusées laissent des
   paniers bloqués : plusieurs mois sans aucun nouveau panier sur le bitcoin, avec un panier ouvert
   pendant des semaines.

## Limites

- PAXG n'est qu'une approximation de l'or Capital.com : prix, liquidité et volatilité diffèrent.
- Les frais de financement nocturne ne sont pas comptés. Ils sont défavorables pour des paniers
  gardés plusieurs jours.
- Le chemin du prix à l'intérieur d'une minute est reconstitué (ouverture, extrêmes, clôture).
- Le passé ne garantit rien, dans un sens comme dans l'autre.

## Relancer

```
node scripts/backtest.js --epic GOLD --mode auto --data <dossier CSV PAXGUSDT> --balance 2000 --ticks 1
node scripts/backtest.js --epic BTCUSD --mode volatile --data <dossier CSV BTCUSDT> --ticks 4 \
  --cfg '{"baseLot":0.005,"maxBasketLossUsd":80}'
```

## Comparaison avec les stratégies classiques (bougies 1 h, plusieurs années)

`scripts/research.py` teste des stratégies publiées, avec leurs paramètres standard et sans
optimisation.

**Hypothèses :**
- Capital de départ : 10 000 $.
- Risque de 1 % par trade pour les stratégies à stop.
- Frais : écart, glissement et financement nocturne approximatifs.
- Levier maximum : 2 pour le BTC, 20 pour l'or.

**Données :**
- Bitcoin : BTC/USDT du 01/2018 au 12/2026 (9 ans).
- Or : PAXG/USDT du 09/2020 au 12/2026 (6,3 ans).

| Bitcoin | Rendement annuel | Baisse max. | Sharpe | % mois positifs | % années positives |
|---|---|---|---|---|---|
| Acheter et garder | 15,4 % | 81 % | 0,55 | 51 % | 56 % |
| **Turtle 20/10 (cassure 20 jours, stop 2 ATR)** | **9,9 %** | **12 %** | **0,93** | 47 % | 78 % |
| Turtle 55/20 | 5,9 % | 22 % | 0,55 | 48 % | 89 % |
| RSI(2) + SMA 200 | 6,9 % | 42 % | 0,39 | 67 % | 57 % |
| Momentum EMA 50/200, volatilité cible | −0,9 % | 52 % | 0,08 | 50 % | 44 % |
| Cassure du range 0-7 h (intraday) | −10,6 % | 78 % | −0,57 | 43 % | 22 % |

| Or (PAXG) | Rendement annuel | Baisse max. | Sharpe | % mois positifs | % années positives |
|---|---|---|---|---|---|
| Acheter et garder | 9,5 % | 37 % | 0,57 | 51 % | 43 % |
| **Momentum EMA 50/200, volatilité cible, achat seul** | **13,2 %** | **27 %** | **0,78** | 55 % | 50 % |
| Turtle 55/20 | 2,6 % | 12 % | 0,37 | 41 % | 43 % |
| Turtle 20/10 | −0,1 % | 17 % | 0,02 | 43 % | 43 % |
| RSI(2) + SMA 200 | −1,9 % | 18 % | −0,19 | 56 % | 33 % |
| Cassure du range 0-7 h (intraday) | −36,9 % | 96 % | −2,69 | 24 % | 14 % |

**À retenir :**
- Aucune stratégie ne gagne chaque mois. Les meilleures sont positives 45 à 67 % des mois.
- Ce sont les stratégies de suivi de tendance, peu fréquentes, qui tiennent le mieux après frais.
  Les stratégies intraday fréquentes sont détruites par les frais.
- Le gagnant de l'or profite surtout de la forte hausse de 2024-2025 (+48 % puis +94 %).
- Choisir le meilleur résultat parmi 7 stratégies surestime ce qu'on obtiendra à l'avenir.

## Session asiatique : 3 h du matin, heure de Paris

`scripts/asia.py` teste 14 stratégies autour de 3 h, heure de Paris, changement d'heure compris.

**Stratégies testées :**
- achat ou vente pur, de 3 h jusqu'à 4 h, 6 h, 9 h ou 12 h ;
- suivre ou contrer le mouvement de la nuit (de 18 h à 3 h) ;
- cassure du range de la première heure (3 h - 4 h), avec ou sans objectif.

**Hypothèses :**
- Bougies 1 h : BTC de 2018 à 2026, or (PAXG) de 2020 à 2026.
- Levier 1.
- Frais d'un aller-retour : 10 points de base pour le BTC, 2,2 pour l'or.

**Résultat : aucune des 28 combinaisons (14 stratégies × 2 marchés) n'est rentable après frais.**
- Bitcoin : la meilleure (contrer la nuit, sortie à 9 h) perd en moyenne 3,8 points de base par
  trade, et elle perd sur chacune des deux moitiés de la période.
- Or : la meilleure (contrer la nuit, sortie à 6 h) est à zéro : +0,05 point de base par trade,
  avec t = 0,06, donc indiscernable du hasard.
- Sans aucun frais, le mouvement moyen du BTC entre 3 h et 6 h est d'environ −1 à −2 points de base
  par heure, bien moins que les 10 points de base d'écart à payer. Celui de l'or est quasi nul.

## Contre-tendance à l'ouverture de Tokyo (00:00 UTC), stop court

`scripts/tokyo.py`, sur bougies 1 min de 2024 à 2026 (782 ouvertures, du lundi au vendredi).

**Règles :**
- On repère si la dernière clôture avant 00:00 UTC est dans le bas du range des W heures
  précédentes (achat) ou dans le haut (vente).
- On entre en sens inverse à 00:00 UTC.
- Stop = s × volatilité horaire, objectif = r × stop, sortie forcée après 4 h.
- Si stop et objectif sont touchés dans la même minute, on compte le stop.

**Paramètres testés :** 36 combinaisons (W = 2, 4 ou 6 h ; zone à 15 ou 25 % du range ;
stop à 0,25, 0,5 ou 1 × la volatilité horaire ; objectif à 1 ou 2 × le stop).

**Méthode :** réglage sur 01/2024 – 06/2025 (apprentissage), vérification sur 07/2025 – 12/2026
(test). Frais déduits.

**Résultats :**
- **Bitcoin :** 0 combinaison positive sur 36, ni en apprentissage ni en test. La meilleure en
  apprentissage (−3,0 points de base par trade) tombe à −13,5 points de base par trade en test.
- **Or (PAXG) :** 18 combinaisons positives en apprentissage, mais seulement 3 restent positives en
  test, à +0,05 à +0,8 point de base par trade (t ≤ 0,2, c'est-à-dire du bruit). La meilleure en
  apprentissage (+7 points de base par trade) devient négative en test (−1,35).

## Scalping des pics de volatilité (TP court, SL plus large)

`scripts/scalp.py`, sur bougies 1 min de 2024 à 2026.

**Règles :**
- Signal : une bougie dont l'amplitude dépasse 3, 5 ou 8 fois la moyenne des 60 dernières
  minutes, avec un corps d'au moins 60 % de l'amplitude.
- Entrée à la minute suivante, dans le sens de la bougie (impulsion) ou à l'inverse (contre).
- TP = 0,25 ou 0,5 × l'amplitude de la bougie ; SL = 2 ou 3 × le TP ; sortie forcée après 60 min.
- Plusieurs trades identiques (même sens, même TP, même SL) forment une seule position : ils sont
  testés comme une seule.

**Résultats (24 combinaisons par marché, réglage 01/2024 – 06/2025, test 07/2025 – 12/2026) :**
- **Bitcoin :** 0 combinaison positive sur 24, en apprentissage comme en test (≈ −10 points de base
  par trade). Le TP est touché 60 à 71 % du temps, mais il ne vaut que 3 à 8 points de base, contre
  10 points de base d'écart à payer.
- **Or (PAXG) :** 2 combinaisons positives en apprentissage, 0 en test (≈ −2,5 points de base par
  trade). La meilleure en apprentissage (69 % de réussite) tombe à 25 % de réussite en test.
- **Lot maximal :** avec tout le capital au levier maximal (1:20 sur l'or, 1:2 sur le BTC), la
  meilleure combinaison vide le compte de l'or (−100 %, dès avril 2024) et fait perdre 94 % sur le
  bitcoin.

**Variante TP grand / SL court** (`scripts/scalp.py … inverse`) :
- Réglages : TP = 0,5, 1 ou 2 × l'amplitude de la bougie ; SL = 0,25 ou 0,5 × le TP.
- Bitcoin : 0 combinaison positive sur 36, ni en apprentissage ni en test.
- Or : 3 sur 36 positives en apprentissage, 0 en test.
- Résultat par trade en test : environ −8 à −10 points de base sur le BTC, −1,5 à −2 sur l'or.
- Le TP n'est touché que 10 à 45 % du temps et le SL court est pris très souvent.
- Au levier maximal, le compte de l'or est vidé en août 2025.

**Variante TP = SL, ratio 1:1** (`scripts/scalp.py … egal`) :
- Réglages : TP = SL = 0,25, 0,5, 1 ou 2 × l'amplitude de la bougie.
- Bitcoin : 0 combinaison positive sur 24, ni en apprentissage ni en test (≈ −10 points de base
  par trade).
- Or : 5 sur 24 positives en apprentissage, 0 en test (≈ −2,2 points de base par trade).
- Le TP est touché environ 50 % du temps, comme à pile ou face : il ne reste que les frais.

## Stratégies « Smart Money » de la vidéo D.A.B Academy (or, 30 décembre)

Source : vidéo TikTok « +666,2 pips en 2 trades sur le GOLD » (2 ventes, 0 stop, TP3 touchés).
Script : `scripts/ict.py` (bougies 1 min PAXG regroupées en M5 / H1).

**Règles relevées dans la vidéo** (heures de Paris, UTC+1 en hiver)
- **A · FVG H1 + Asian High liquidé + IFVG M5** (vente 7h35) : un FVG H1 baissier de la veille (16 h)
  reste ouvert au-dessus ; l'Asian High et ses stops vendeurs sont juste dessous ; Londres liquide
  l'Asian High pile dans le FVG H1 ; un FVG M5 haussier se forme puis le prix clôture dessous (IFVG) → vente.
- **B · OTE H1 + IFVG M5** (vente 16h20) : jambe baissière du jour, du plus haut de Londres au plus bas ;
  Fibonacci sur la jambe → OTE 62-79 % ; le prix remonte dans l'OTE, un FVG M5 haussier est cassé → vente.
- TP1 / TP2 / TP3, « TP final » = bas de la jambe (B).

**Ce que la vidéo ne précise pas (règles ICT standard retenues)** : Asie = 01h-07h Paris, Londres 07h-12h,
setup B entre 13h et 18h ; FVG H1 intact jusqu'à l'Asie ; jambe B ≥ 3 ATR H1 ; stop 0,5 $ au-delà du plus
haut de la chasse / de la remontée ; objectif A = Asian Low ; TP au tiers, deux tiers et objectif, 1/3 de la
position à chacun, stop à l'entrée après TP1 ; gain/risque ≥ 1,5 ; 1 trade par setup et par jour ; clôture à 21 h.

**Contrôle** : sur les données du 30/12/2026, le moteur reproduit les 2 trades de la vidéo à la minute près
(clôtures M5 de 7h35 et 16h20, ventes, TP3 touchés). Le moteur JS du robot retrouve les 122 signaux du backtest Python.

**Résultats 2024-2026** (écart 0,4 $, stop prioritaire si stop et TP dans la même minute, 1 R = risque initial)

| | Trades | Réussite | TP3 | R moyen | Compte à 1 %/trade | Baisse max. |
|---|---|---|---|---|---|---|
| A · FVG H1 + Asian + IFVG | 40 | 50 % | 10 % | −0,03 | −1,6 % | 7,1 % |
| B · OTE H1 + IFVG | 82 | 43 % | 13 % | −0,13 | −10,6 % | 14,9 % |
| Les deux | 122 | 45 % | 12 % | −0,10 | −12,1 % | 18,3 % |

Robustesse (toutes négatives ou nulles) : sans TP partiels −0,18 / −0,13 R ; gain/risque ≥ 1 ou ≥ 3 ;
jambe 2 ou 4 ATR (meilleur cas B : +0,007 R sur 33 trades) ; écart 0,2 à 0,6 $.

**Conclusion** : les 2 trades de la vidéo existent bien, mais ce sont des gagnants choisis ; sur 3 ans, les
mêmes règles ne gagnent pas. Mode retiré du robot le 01/01/2027 (non rentable) ; le script de backtest reste disponible.
« Pips » de la vidéo : 1 pip = 0,10 $ (363,9 pips = 36,39 $ par once).

**Session asiatique = session de Tokyo.** La fenêtre utilisée, 00:00-06:00 UTC (01h-07h Paris en hiver),
correspond à la séance de Tokyo (9h-15h heure de Tokyo). Variantes testées pour le setup A (`--tokyo début,fin`) :

| Tokyo (UTC) | Paris | Trades | R moyen | Compte 1 % | Trade de la vidéo |
|---|---|---|---|---|---|
| 00-06 (retenu) | 01h-07h | 40 | −0,03 | −1,6 % | oui |
| 00-05 | 01h-06h | 46 | −0,07 | −3,4 % | non |
| 01-06 | 02h-07h | 46 | +0,11 | +4,5 % | oui |
| 02-06 | 03h-07h | 51 | +0,01 | +0,1 % | oui |
| 00-07 | 01h-08h | 31 | −0,04 | −1,4 % | non |
| 00-08 | 01h-09h | 26 | +0,06 | +1,3 % | non |

Tous proches de zéro ; le +0,11 R de 01-06 est isolé (ses voisins 00-06 et 02-06 sont à zéro) : du bruit, pas un avantage.

**Réglage du robot (demandé)** : session de Tokyo 02h-07h Paris (`tokyoStart` 1, `tokyoEnd` 6 en UTC), modifiable dans
les Réglages. Avec ces horaires, setup A : 46 trades, +0,11 R/trade, +4,5 % sur 3 ans à 1 % de risque, baisse max. 5,7 %.
Fragile : sans les 2 meilleurs trades (dont celui de la vidéo) −0,07 R/trade ; 31 % de probabilité que l'avantage réel
soit nul ou négatif (bootstrap) ; 2024-06/2025 −0,49 R/trade, 07/2025-2026 +0,27 R/trade ; sans TP partiels −0,03 R.
Le moteur JS retrouve les 46 signaux du backtest Python.

## Recherche : stratégie intraday sur l'or, session de Tokyo, 3-4 trades par jour

Script : `scripts/tokyo_intraday.py`. Session de Tokyo 02h-07h Paris (01-06 UTC), bougies M5, entrée à l'ouverture
de la minute suivant le signal, sortie minute par minute (stop prioritaire), écart 0,5 $ par trade, une position à la
fois, 5 trades/jour max. Réglages choisis sur 01/2024-06/2025 avec 2 à 5 trades/jour, verdict sur 07/2025-12/2026.

| Famille | Réglages | Positifs en test | Choisi (entraînement) | Test : trades/jour · réussite · R/trade · compte à 0,5 %/trade |
|---|---|---|---|---|
| Bollinger M5, retour à la moyenne | 32 | 0 | +0,03 R | 2,7 · 48 % · −0,13 R · −50 % |
| RSI(2) M5 extrême, contre-tendance | 54 | 0 | −0,02 R | 4,1 · 54 % · −0,12 R · −63 % |
| Écart au VWAP de session → retour | 16 | 0 | +0,02 R | 3,6 · 56 % · −0,11 R · −56 % |
| Fausse cassure du range de la 1re heure | 12 | 0 | −0,04 R | 2,4 · 50 % · −0,18 R · −51 % |
| Cassure du range de la 1re heure (suivi) | 9 | 2 | −0,16 R | 4,0 · 66 % · −0,08 R · −42 % |
| Grande bougie M5 (momentum) | 24 | 2 | −0,21 R | 4,9 · 62 % · −0,08 R · −54 % |
| Achat 02h → vente 07h (référence) | 1 | 0 | ≈ 0 | 1,0 · 47 % · −1,9 $/trade |

148 réglages : 4 seulement positifs en test (+0,00 à +0,02 R), tous perdants en entraînement → hasard.
Même sans aucun frais (écart 0), le retour à la moyenne qui gagnait en 2024-mi 2025 (+0,13 à +0,21 R, t ≈ 4,7) ne
tient plus ensuite (VWAP +0,06 R, t 1,3 ; Bollinger −0,01 R ; RSI −0,06 R) : l'or a changé de régime (forte tendance
et volatilité 2025-2026). Avec 3-4 trades dans une fenêtre de 5 h, l'écart payé représente 10 à 20 % du risque de
chaque trade, ce qui rend ces petits avantages impossibles à exploiter.

**Conclusion : aucune stratégie rentable trouvée pour l'or dans la session de Tokyo avec 3-4 trades par jour.**
Cohérent avec les tests précédents (ouverture de Tokyo à contre-tendance, session de 3 h, scalping de volatilité).

### Un seul trade par session de Tokyo, sur pic de volatilité (`--maxt 1`, famille `spike`)

Signal : 1re bougie M5 de la session (02h-07h Paris) dont l'amplitude dépasse k × ATR(14) M5 et dont le corps fait plus
de la moitié → **suivre** ou **contrer** le mouvement ; stop au-delà de la bougie (+0 à 1 ATR) ; objectif 1, 2, 3 ATR
ou sortie à 07h. 96 réglages.

| | Entraînement 01/2024-06/2025 | Test 07/2025-12/2026 |
|---|---|---|
| Suivre le pic (48 réglages) | 0 positif · −0,27 R/trade en moyenne | 30 positifs · +0,05 R/trade |
| Contrer le pic (48 réglages) | 9 positifs · −0,23 R/trade | 1 positif · −0,23 R/trade |
| Réglage choisi sur l'entraînement (contrer, k 3, objectif 3 ATR) | +0,26 R · +14 % | −0,26 R · −17 % |
| Meilleur réglage du test (suivre, k 1,5, sortie 07h) | −0,37 R · **−52 %** | +0,44 R · +128 % |

Aucun réglage n'est positif sur les deux périodes. Suivre le pic ne marche que pendant la forte tendance de l'or
2025-2026 (et perdait partout avant) ; contrer ne marchait que sur une partie de 2024-2025. C'est le régime de marché
qui décide, pas la stratégie. Les autres familles limitées à 1 trade/jour (Bollinger, RSI, VWAP, fausse cassure,
cassure, momentum) sont toutes négatives en test (−0,03 à −0,22 R).

**Conclusion : pas de stratégie fiable à 1 trade par session de Tokyo non plus.**

## Or : suivi de tendance lent (mode « Tendance lente »)

Script : `scripts/trend_gold.py` (clôtures journalières PAXG 09/2020-12/2026). Moteur du robot : `lib/goldtrend.js`.
Règle : EMA 50 > EMA 200 journalières → acheteur, sinon à plat ; taille pour 15 % de volatilité annuelle (levier max 3×),
ajustée si l'écart dépasse 20 % ; financement nocturne d'un CFD long compté (0,02 %/jour par défaut).

| | Rendement annuel | Baisse max. | Entrées |
|---|---|---|---|
| Réglage du robot (50/200, 15 %) | **+8,7 %** | 22 % | 12 en 6 ans |
| Acheter et garder, même financement | +1,8 % | 41 % | — |
| 18 variantes (EMA 20/100 à 100/300, vol. 10-20 %) | +6,4 à +14,9 % (18/18 positives) | 14 à 38 % | 6 à 20 |
| Financement 0,03 %/jour | +4,7 à +11,6 % (18/18 positives) | | |

Par année (réglage du robot) : 2021 −13 %, 2022 −2 %, 2023 0 %, 2024 +29 %, 2025 +62 %, 2026 −5 %.
Le gain vient des grandes tendances (2024-2025) ; les années sans tendance perdent un peu. Le moteur JS (320 jours
d'historique) donne le même signal que le backtest 96,6 % des jours. Au 30/12/2026 : EMA 50 ≈ 3 710 < EMA 200 ≈ 4 076
→ à plat.

## Stop suiveur sur gain (Tendance lente, or)

Script : `scripts/trail_gold.py` (chemin en bougies 1 min PAXG, 01/2024-12/2026, 1 once, écart 0,40 $ par trade).
Règle : rien jusqu'à +60 pips ; ensuite le stop garde 50 % du gain maximal atteint, jamais de recul. Après un stop,
rachat le lendemain si la tendance EMA 50/200 est toujours haussière (comportement du robot).

| | Gain ($ par once) | Trades |
|---|---|---|
| Sans stop suiveur | +2 024 | 1 |
| Stop suiveur dès 60 pips de 0,10 $ (6 $) | +1 925 | 449 |
| Stop suiveur dès 60 $ | +2 264 | 55 |

Le robot contrôle toutes les 5 s ; le test utilise les plus hauts / plus bas de chaque minute (approximation).

Réglage retenu (01/01/2027) : 1 pip = 1 $ sur l'or comme sur le bitcoin, donc stop suiveur dès 60 $ de gain.

## Stop suiveur sur gain (Tendance, bitcoin)

Script : `scripts/trail_btc.py`. Robot Turtle 20/10 (stop 2 ATR, risque 1 %, levier max 2×), chemin en bougies
1 min BTCUSDT 01/2024-12/2026, écart 30 $ par aller-retour, 10 000 $ au départ. Stop suiveur : 50 % du gain max.

| | Rendement 3 ans | Baisse max. | Trades | Réussite | Gain moyen / perte moyenne |
|---|---|---|---|---|---|
| **Sans stop suiveur** | **+15,0 %** | 8,1 % | 35 | 34 % | +301 $ / −92 $ |
| Dès 60 $ (réglage actuel, 1 pip = 1 $) | +1,3 % | 0,6 % | 119 | 100 % | +1 $ / — |
| Dès 300 $ | +8,7 % | 5,1 % | 108 | 96 % | +13 $ / −109 $ |
| Dès 1 000 $ | +13,7 % | 4,6 % | 97 | 88 % | +32 $ / −110 $ |
| Dès 3 000 $ | +9,6 % | 9,0 % | 53 | 55 % | +115 $ / −99 $ |
| Dès 6 000 $ | +13,3 % | 9,6 % | 40 | 40 % | +221 $ / −92 $ |

À 60 $ (0,06 % du prix), le stop garde +30 $ : à peine l'écart. Chaque trade gagne ~1 $, les grandes tendances
qui font le résultat du Turtle sont coupées. Aucune variante ne fait mieux que sans stop suiveur (échantillon
court : 35 trades). Contrôle réel toutes les 5 s, test à la minute : à 60 $, le réel serait plutôt moins bon.
