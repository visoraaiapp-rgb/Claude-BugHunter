"""Scalping des pics de volatilité, TP court et SL plus large — bougies 1 min.

  python3 scripts/scalp.py <dossier CSV 1m> <BTC|GOLD> [inverse|egal]

« inverse » : TP = 0,5 / 1 / 2 × amplitude et SL = 0,25 / 0,5 × TP (TP plus grand que le SL).
« egal » : TP = SL = 0,25 / 0,5 / 1 / 2 × amplitude.

Signal : bougie dont l'amplitude dépasse m × l'amplitude moyenne des 60 minutes précédentes et dont
le corps fait au moins 60 % de l'amplitude. Entrée à l'ouverture suivante, dans le sens de la bougie
(impulsion) ou à l'inverse (contre). TP = a × amplitude de la bougie, SL = k × TP, sortie forcée
après 60 min. Une position à la fois (plusieurs trades identiques = une seule position).
Si TP et SL sont touchés dans la même minute, on compte le SL. Frais d'un aller-retour déduits.
Puis effet du levier maximal (or 1:20, BTC 1:2) sur la meilleure combinaison.
"""
import csv, glob, os, sys, json, math, itertools
from array import array
from datetime import datetime, timezone

DIR, ASSET = sys.argv[1], sys.argv[2]
VAR = sys.argv[3] if len(sys.argv) > 3 else ''  # 'inverse' : TP grand, SL court ; 'egal' : TP = SL
RT = {'BTC': 0.0010, 'GOLD': 0.00022}[ASSET]
LEV = {'BTC': 2, 'GOLD': 20}[ASSET]
SPLIT = datetime(2025, 7, 1, tzinfo=timezone.utc).timestamp() * 1000

T, O, H, L, C = array('q'), array('d'), array('d'), array('d'), array('d')
rows = []
for f in sorted(glob.glob(os.path.join(DIR, '*.csv'))):
    for r in csv.reader(open(f)):
        if r and r[0][:1].isdigit():
            t = int(r[0]); t = t // 1000 if t > 1e14 else t
            rows.append((t, float(r[1]), float(r[2]), float(r[3]), float(r[4])))
rows.sort()
last = None
for t, o, h, l, c in rows:
    if t != last:
        last = t; T.append(t); O.append(o); H.append(h); L.append(l); C.append(c)
del rows
N = len(T)

# amplitude moyenne glissante sur 60 minutes
avg = array('d', [0.0]) * N
s = 0.0
for i in range(N):
    s += H[i] - L[i]
    if i >= 60:
        s -= H[i - 60] - L[i - 60]
    avg[i] = s / 60 if i >= 60 else 0.0

def signals(m):
    out = []
    for i in range(61, N - 61):
        rg = H[i] - L[i]
        if avg[i - 1] > 0 and rg >= m * avg[i - 1] and abs(C[i] - O[i]) >= 0.6 * rg:
            out.append(i)
    return out

def run(sig, mode, a, k):
    tr, te = [], []
    busy = -1
    for i in sig:
        if i <= busy:
            continue
        d = 1 if C[i] > O[i] else -1
        side = d if mode == 'impulsion' else -d
        rg = H[i] - L[i]
        e = O[i + 1]
        tp = e + side * a * rg; sl = e - side * k * a * rg
        res = None
        for j in range(i + 1, i + 61):
            if (side > 0 and L[j] <= sl) or (side < 0 and H[j] >= sl):
                res = side * (sl / e - 1); hit = 0; break
            if (side > 0 and H[j] >= tp) or (side < 0 and L[j] <= tp):
                res = side * (tp / e - 1); hit = 1; break
        if res is None:
            res = side * (C[i + 60] / e - 1); j = i + 60; hit = 0
        busy = j
        (tr if T[i] < SPLIT else te).append((T[i], res - RT, hit, abs(a * rg / e)))
    return tr, te

def st(x):
    v = [z[1] for z in x]
    if not v:
        return dict(n=0, moy_bp=0, reussite=0, t=0)
    hits = round(100 * sum(z[2] for z in x) / len(x), 1)
    tpbp = round(sorted(z[3] for z in x)[len(x) // 2] * 1e4, 1)
    n = len(v); m = sum(v) / n
    sd = (sum((q - m) ** 2 for q in v) / max(1, n - 1)) ** 0.5
    return dict(n=n, moy_bp=round(m * 1e4, 2), reussite=round(100 * sum(1 for q in v if q > 0) / n, 1),
                t=round(m / sd * math.sqrt(n), 2) if sd else 0, tp_touche=hits, tp_median_bp=tpbp)

def leverage(x, lev):
    """Capital investi en totalité avec le levier maximal à chaque trade."""
    eq = 1.0; pk = 1.0; dd = 0; ruin = None
    for t, r, *_ in x:
        eq *= max(0.0, 1 + lev * r)
        pk = max(pk, eq); dd = max(dd, 1 - eq / pk if pk else 1)
        if eq < 0.05 and ruin is None:
            ruin = datetime.fromtimestamp(t / 1000, timezone.utc).date().isoformat()
            break
    return dict(levier=lev, capital_final_pct=round((eq - 1) * 100, 1), baisse_max_pct=round(dd * 100, 1), compte_vide_le=ruin)

grid = []
cache = {}
for m, mode, a, k in itertools.product((3, 5, 8), ('impulsion', 'contre'), *{'inverse': ((0.5, 1, 2), (0.25, 0.5)), 'egal': ((0.25, 0.5, 1, 2), (1,))}.get(VAR, ((0.25, 0.5), (2, 3)))):
    sig = cache.setdefault(m, signals(m))
    tr, te = run(sig, mode, a, k)
    grid.append(dict(seuil=m, sens=mode, tp_x_amplitude=a, sl_x_tp=k, apprentissage=st(tr), test=st(te), _tr=tr, _te=te))
best = max(grid, key=lambda g: g['apprentissage']['moy_bp'] if g['apprentissage']['n'] >= 100 else -1e9)
out = dict(actif=ASSET, combinaisons=len(grid),
           positives_apprentissage=sum(1 for g in grid if g['apprentissage']['moy_bp'] > 0),
           positives_test=sum(1 for g in grid if g['test']['moy_bp'] > 0),
           meilleure={k: v for k, v in best.items() if not k.startswith('_')},
           levier_max_sur_test=leverage(best['_te'], LEV),
           levier_max_sur_tout=leverage(best['_tr'] + best['_te'], LEV),
           grille=[{k: v for k, v in g.items() if not k.startswith('_')} for g in grid])
print(json.dumps(out, ensure_ascii=False))
