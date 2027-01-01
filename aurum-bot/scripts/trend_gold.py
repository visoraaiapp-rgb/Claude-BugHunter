"""Suivi de tendance lent sur l'or (achat seul) : robustesse avant mise en production.

  python3 scripts/trend_gold.py <dossier CSV 1h PAXG>

Règle : chaque jour à la clôture (00:00 UTC), si EMA rapide > EMA lente des clôtures journalières → être acheteur,
sinon à plat. Taille = capitaux × volatilité cible / volatilité réalisée 30 jours (plafonnée à un levier max).
Ajustement seulement si l'écart de taille dépasse 20 % (peu d'ordres). Exécution à l'ouverture du jour suivant.
Frais : écart 0,012 % + glissement 0,005 % par ordre ; financement nocturne d'une position CFD longue.
"""
import csv, glob, os, sys, math, json
from datetime import datetime, timezone

DIR = sys.argv[1]
rows = []
for f in sorted(glob.glob(os.path.join(DIR, '*.csv'))):
    for r in csv.reader(open(f)):
        if r and r[0][:1].isdigit():
            t = int(r[0]); t = t // 1000 if t > 1e14 else t
            rows.append((t, float(r[1]), float(r[2]), float(r[3]), float(r[4])))
rows.sort()
D = {}
for t, o, h, l, c in rows:
    k = datetime.fromtimestamp(t / 1000, timezone.utc).strftime('%Y-%m-%d')
    if k not in D: D[k] = [k, o, h, l, c]
    else: x = D[k]; x[2] = max(x[2], h); x[3] = min(x[3], l); x[4] = c
D = [tuple(v) for v in D.values()]

def run(fast=50, slow=200, target=0.15, funding=0.0002, lev=3, start='0000', vt=True):
    cash, units, eqs, closes, tgt = 10000.0, 0.0, {}, [], 0.0
    ef = es = None; trades = 0
    for i, (k, o, h, l, c) in enumerate(D):
        if i and abs(tgt - units) > 0.2 * max(abs(units), 1e-9) and k >= start:
            dq = tgt - units
            cash -= dq * o + abs(dq) * o * (0.00006 + 0.00005)
            if (units == 0) != (tgt == 0): trades += 1
            units = tgt
        closes.append(c)
        ef = c if ef is None else ef + (c - ef) * 2 / (fast + 1)
        es = c if es is None else es + (c - es) * 2 / (slow + 1)
        if i >= slow:
            r = [math.log(closes[j] / closes[j - 1]) for j in range(i - 29, i + 1)]
            vol = (sum(x * x for x in r) / len(r)) ** 0.5 * math.sqrt(365)
            eq = cash + units * c
            on = ef > es
            size = (eq * target / max(vol, 1e-6) / c) if vt else eq / c
            tgt = min(size, eq * lev / c) if on else 0.0
        cash -= units * c * funding  # financement : chaque nuit, y compris week-end (approx.)
        if k >= start: eqs[k] = cash + units * c
    ks = sorted(eqs); v = [eqs[k] for k in ks]
    yrs = len(v) / 365; cagr = (v[-1] / v[0]) ** (1 / yrs) - 1
    pk = v[0]; mdd = 0
    for x in v: pk = max(pk, x); mdd = max(mdd, 1 - x / pk)
    ann = {}
    for k, x in zip(ks, v): ann[k[:4]] = x
    prev = v[0]; yr = {}
    for y, x in ann.items(): yr[y] = round((x / prev - 1) * 100, 1); prev = x
    return dict(cagr=round(cagr * 100, 1), mdd=round(mdd * 100, 1), entrees=trades, annees=yr)

def hold(funding, start='0000'):
    v = [(k, c) for k, o, h, l, c in D if k >= start]
    eq = 1.0; out = {}
    for i in range(1, len(v)):
        eq *= v[i][1] / v[i - 1][1] * (1 - funding); out[v[i][0]] = eq
    yrs = len(v) / 365
    pk = 1; mdd = 0
    for x in out.values(): pk = max(pk, x); mdd = max(mdd, 1 - x / pk)
    return dict(cagr=round((eq ** (1 / yrs) - 1) * 100, 1), mdd=round(mdd * 100, 1))

res = {'periode': [D[0][0], D[-1][0]]}
res['reference_50_200_vc15_fin0.02'] = run()
res['acheter_garder_fin0.02'] = hold(0.0002)
res['acheter_garder_sans_fin'] = hold(0)
res['grille'] = {}
for fs in [(20, 100), (30, 150), (50, 150), (50, 200), (100, 200), (100, 300)]:
    for vc in (0.10, 0.15, 0.20):
        for fin in (0.0, 0.00015, 0.0002, 0.0003):
            r = run(fs[0], fs[1], vc, fin)
            res['grille'][f'{fs[0]}/{fs[1]} vc{int(vc*100)} fin{fin*100:.3f}%'] = (r['cagr'], r['mdd'], r['entrees'])
res['sans_vol_cible_50_200_fin0.02'] = run(vt=False)
print(json.dumps(res, ensure_ascii=False, indent=1))
