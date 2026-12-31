"""Retour à la moyenne à l'ouverture de Tokyo (00:00 UTC), stop court — bougies 1 min.

  python3 scripts/tokyo.py <dossier CSV 1m> <BTC|GOLD>

Zone : position de la dernière clôture avant 00:00 UTC dans le range des W heures précédentes.
Bas du range -> achat, haut du range -> vente, à l'ouverture de 00:00 UTC (lundi à vendredi).
Stop = s × volatilité horaire moyenne (24 h), objectif = r × stop, sortie forcée après 4 h.
Si stop et objectif sont touchés dans la même minute, on compte le stop (prudent).
Réglage sur la période d'apprentissage, vérification sur la période de test, frais déduits.
"""
import csv, glob, os, sys, json, math, itertools
from array import array
from datetime import datetime, timezone

DIR, ASSET = sys.argv[1], sys.argv[2]
RT = {'BTC': 0.0010, 'GOLD': 0.00022}[ASSET]
SPLIT = datetime(2025, 7, 1, tzinfo=timezone.utc).timestamp() * 1000
HOLD = 240

T, O, Hh, L, C = array('q'), array('d'), array('d'), array('d'), array('d')
rows = []
for f in sorted(glob.glob(os.path.join(DIR, '*.csv'))):
    for r in csv.reader(open(f)):
        if not r or not r[0][:1].isdigit():
            continue
        t = int(r[0]); t = t // 1000 if t > 1e14 else t
        rows.append((t, float(r[1]), float(r[2]), float(r[3]), float(r[4])))
rows.sort()
last = None
for t, o, h, l, c in rows:
    if t == last:
        continue
    last = t; T.append(t); O.append(o); Hh.append(h); L.append(l); C.append(c)
del rows
idx = {T[i]: i for i in range(len(T)) if T[i] % 3600000 == 0}

# Préparation des journées : zone et volatilité calculées une fois pour toutes
days = []
for t0, i0 in idx.items():
    if t0 % 86400000:
        continue
    wd = datetime.fromtimestamp(t0 / 1000, timezone.utc).weekday()
    if wd >= 5 or i0 < 1440 or i0 + HOLD >= len(T):
        continue
    if T[i0 - 1440] != t0 - 86400000:
        continue  # trou dans les données
    ranges = [max(Hh[i0 - 60 * (k + 1):i0 - 60 * k]) - min(L[i0 - 60 * (k + 1):i0 - 60 * k]) for k in range(24)]
    atr = sum(ranges) / 24
    zone = {}
    for W in (2, 4, 6):
        hi = max(Hh[i0 - 60 * W:i0]); lo = min(L[i0 - 60 * W:i0])
        zone[W] = (C[i0 - 1] - lo) / (hi - lo) if hi > lo else 0.5
    days.append((t0, i0, atr, zone))
days.sort()

def trade(i0, side, atr, s, r):
    e = O[i0]
    sl = e - side * s * atr; tp = e + side * r * s * atr
    for i in range(i0, i0 + HOLD):
        if (side > 0 and L[i] <= sl) or (side < 0 and Hh[i] >= sl):
            return side * (sl / e - 1) - RT
        if (side > 0 and Hh[i] >= tp) or (side < 0 and L[i] <= tp):
            return side * (tp / e - 1) - RT
    return side * (C[i0 + HOLD - 1] / e - 1) - RT

def run(W, q, s, r):
    tr, te = [], []
    for t0, i0, atr, zone in days:
        z = zone[W]
        side = 1 if z <= q else (-1 if z >= 1 - q else 0)
        if not side or atr <= 0:
            continue
        (tr if t0 < SPLIT else te).append((t0, trade(i0, side, atr, s, r)))
    return tr, te

def st(x):
    v = [b for _, b in x]
    if not v:
        return dict(n=0, moy_bp=0, reussite=0, t=0, total=0, dd=0, mois_pos=0)
    n = len(v); m = sum(v) / n
    sd = (sum((a - m) ** 2 for a in v) / max(1, n - 1)) ** 0.5
    eq = pk = 1.0; dd = 0
    for a in v:
        eq *= 1 + a; pk = max(pk, eq); dd = max(dd, 1 - eq / pk)
    mo = {}
    for t, a in x:
        k = datetime.fromtimestamp(t / 1000, timezone.utc).strftime('%Y-%m'); mo[k] = mo.get(k, 0) + a
    return dict(n=n, moy_bp=round(m * 1e4, 2), reussite=round(100 * sum(1 for a in v if a > 0) / n, 1),
                t=round(m / sd * math.sqrt(n), 2) if sd else 0, total=round((eq - 1) * 100, 1),
                dd=round(dd * 100, 1), mois_pos=round(100 * sum(1 for a in mo.values() if a > 0) / len(mo), 1))

grid = []
for W, q, s, r in itertools.product((2, 4, 6), (0.15, 0.25), (0.25, 0.5, 1.0), (1, 2)):
    tr, te = run(W, q, s, r)
    grid.append(dict(fenetre_h=W, zone=q, stop_atr=s, objectif_r=r, apprentissage=st(tr), test=st(te)))
best = max(grid, key=lambda g: g['apprentissage']['moy_bp'] if g['apprentissage']['n'] >= 50 else -1e9)
pos_train = sum(1 for g in grid if g['apprentissage']['moy_bp'] > 0)
pos_test = sum(1 for g in grid if g['test']['moy_bp'] > 0)
both = [g for g in grid if g['apprentissage']['moy_bp'] > 0 and g['test']['moy_bp'] > 0]
print(json.dumps(dict(actif=ASSET, jours=len(days), debut=datetime.fromtimestamp(days[0][0] / 1000, timezone.utc).date().isoformat(),
                      fin=datetime.fromtimestamp(days[-1][0] / 1000, timezone.utc).date().isoformat(), combinaisons=len(grid),
                      positives_apprentissage=pos_train, positives_test=pos_test, positives_les_deux=both,
                      meilleure_en_apprentissage=best, grille=grid), ensure_ascii=False))
