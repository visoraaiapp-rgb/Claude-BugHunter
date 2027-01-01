"""Robot bitcoin « Tendance » (Turtle 20/10, stop 2 ATR, risque 1 %) avec / sans stop suiveur sur gain.

  python3 scripts/trail_btc.py <dossier CSV 1h BTCUSDT> <dossier CSV 1 min BTCUSDT>

Reproduit le robot : signal à la clôture journalière (00:00 UTC), entrée à l'ouverture suivante, sortie sur la
cassure inverse de 10 jours (à l'ouverture suivante) ou au stop (2 ATR) touché en cours de journée. Après une
sortie, nouvelle entrée seulement sur une nouvelle cassure de 20 jours. Chemin en bougies 1 min : le stop suiveur
utilise le plus haut (achat) / plus bas (vente) de chaque minute, contrôle toutes les 5 s approximé à la minute ;
si le stop est touché dans la même minute, il est compté d'abord (prudent).
Frais : écart 30 $ par aller-retour, levier max 2× (particulier UE). Capital de départ 10 000 $.
"""
import csv, glob, os, sys, json
from datetime import datetime, timezone

H1, M1 = sys.argv[1], sys.argv[2]
ENTRY, EXIT, ATRN, STOPATR, RISK, SPREAD, LEV = 20, 10, 20, 2.0, 0.01, 30.0, 2


def load(d):
    rows = []
    for f in sorted(glob.glob(os.path.join(d, '*.csv'))):
        for r in csv.reader(open(f)):
            if r and r[0][:1].isdigit():
                t = int(r[0]); t = t // 1000 if t > 1e14 else t
                rows.append((t, float(r[1]), float(r[2]), float(r[3]), float(r[4])))
    rows.sort()
    return rows


day = lambda t: datetime.fromtimestamp(t / 1000, timezone.utc).strftime('%Y-%m-%d')
D = {}
for t, o, h, l, c in load(H1):
    k = day(t)
    if k not in D: D[k] = [o, h, l, c]
    else: x = D[k]; x[1] = max(x[1], h); x[2] = min(x[2], l); x[3] = c
ks = sorted(D)
sig = {}  # signal connu à la clôture du jour k
for i in range(max(ENTRY, EXIT, ATRN) + 1, len(ks)):
    c = D[ks[i]][3]
    prev = lambda n: [D[ks[j]] for j in range(i - n, i)]
    hh = max(x[1] for x in prev(ENTRY)); ll = min(x[2] for x in prev(ENTRY))
    eh = max(x[1] for x in prev(EXIT)); el = min(x[2] for x in prev(EXIT))
    tr = 0
    for j in range(i - ATRN + 1, i + 1):
        o, h, l, cc = D[ks[j]]; pc = D[ks[j - 1]][3]
        tr += max(h - l, abs(h - pc), abs(l - pc))
    sig[ks[i]] = dict(c=c, dir=1 if c > hh else -1 if c < ll else 0, eh=eh, el=el, atr=tr / ATRN)
prevday = {ks[i]: ks[i - 1] for i in range(1, len(ks))}

M = load(M1)
DK = [day(t) for t, *_ in M]


def run(trail_usd=0, keep=0.5):
    eq = 10000.0; pos = None; trades = []; cur = None; peak_eq = eq; mdd = 0
    for i, (t, o, h, l, c) in enumerate(M):
        k = DK[i]
        if k != cur:
            cur = k
            s = sig.get(prevday.get(k))
            if s:
                if pos and ((pos['d'] > 0 and s['c'] < s['el']) or (pos['d'] < 0 and s['c'] > s['eh'])):
                    pnl = (o - pos['e']) * pos['d'] * pos['q'] - SPREAD * pos['q']; eq += pnl; trades.append((pnl, 'sortie', pos['tr'])); pos = None
                if not pos and s['dir']:
                    dist = STOPATR * s['atr']
                    q = min(eq * RISK / dist, eq * LEV / o)
                    pos = dict(d=s['dir'], e=o, q=q, stop=o - s['dir'] * dist, tr=False)
        if pos:
            d = pos['d']
            if (d > 0 and l <= pos['stop']) or (d < 0 and h >= pos['stop']):
                pnl = (pos['stop'] - pos['e']) * d * pos['q'] - SPREAD * pos['q']; eq += pnl
                trades.append((pnl, 'suiveur' if pos['tr'] else 'stop', pos['tr'])); pos = None
            elif trail_usd > 0:
                g = ((h if d > 0 else l) - pos['e']) * d
                if g >= trail_usd:
                    lvl = pos['e'] + d * keep * g
                    if (lvl - pos['stop']) * d > 0: pos['stop'] = lvl; pos['tr'] = True
        m2m = eq + ((c - pos['e']) * pos['d'] * pos['q'] if pos else 0)
        peak_eq = max(peak_eq, m2m); mdd = max(mdd, 1 - m2m / peak_eq)
    if pos:
        pnl = (M[-1][4] - pos['e']) * pos['d'] * pos['q'] - SPREAD * pos['q']; eq += pnl; trades.append((pnl, 'fin', pos['tr']))
    w = [x for x in trades if x[0] > 0]
    by = {}
    for p, why, _ in trades: by[why] = by.get(why, 0) + 1
    return dict(final=round(eq), rendement=round((eq / 10000 - 1) * 100, 1), baisse_max=round(mdd * 100, 1), trades=len(trades),
                reussite=round(100 * len(w) / max(1, len(trades)), 1), sorties=by,
                gain_moyen=round(sum(x[0] for x in w) / max(1, len(w)), 1),
                perte_moyenne=round(sum(x[0] for x in trades if x[0] <= 0) / max(1, len(trades) - len(w)), 1))


res = {'periode': [DK[0], DK[-1]]}
for name, v in [('sans stop suiveur', 0), ('stop suiveur dès 60 $ (réglage du robot)', 60), ('dès 300 $', 300),
                ('dès 1 000 $', 1000), ('dès 3 000 $', 3000), ('dès 6 000 $', 6000)]:
    res[name] = run(v)
print(json.dumps(res, ensure_ascii=False, indent=1))
