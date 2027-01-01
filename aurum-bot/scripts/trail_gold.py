"""Tendance lente or (EMA 50/200 jour, achat seul, 1 once) avec / sans stop suiveur, chemin en bougies 1 min PAXG.
Après un stop suiveur, rachat à l'ouverture du jour suivant si la tendance est toujours haussière (comme le robot)."""
import csv, glob, os, sys, math
import numpy as np
from datetime import datetime, timezone
H1, M1 = sys.argv[1], sys.argv[2]
def load(d):
    rows = []
    for f in sorted(glob.glob(os.path.join(d, '*.csv'))):
        for r in csv.reader(open(f)):
            if r and r[0][:1].isdigit():
                t = int(r[0]); t = t // 1000 if t > 1e14 else t
                rows.append((t, float(r[1]), float(r[2]), float(r[3]), float(r[4])))
    rows.sort(); return rows
day = lambda t: datetime.fromtimestamp(t / 1000, timezone.utc).strftime('%Y-%m-%d')
D = {}
for t, o, h, l, c in load(H1): D[day(t)] = c
ks = sorted(D); ef = es = None; on = {}
for k in ks:
    c = D[k]; ef = c if ef is None else ef + (c - ef) * 2 / 51; es = c if es is None else es + (c - es) * 2 / 201
    on[k] = ef > es  # état connu à la clôture du jour k → agit le jour suivant
m = load(M1)
T = np.array([x[0] for x in m]); O = np.array([x[1] for x in m]); Hh = np.array([x[2] for x in m]); L = np.array([x[3] for x in m]); C = np.array([x[4] for x in m])
days = np.array([day(t) for t in T[::1]]) if len(T) < 0 else None
dk = [day(t) for t in T]
prevday = {ks[i]: ks[i - 1] for i in range(1, len(ks))}
SPREAD = 0.4
def run(trail, start=60, pip=0.1, keep=0.5):
    pos = None; pnl = 0.0; trades = 0; stopped_today = None; curday = None
    for i in range(len(T)):
        k = dk[i]
        if k != curday:
            curday = k; pd = prevday.get(k)
            sig = on.get(pd, False)
            if pos and not sig:  # sortie de tendance à l'ouverture
                pnl += O[i] - pos['e'] - SPREAD; pos = None; trades += 1
            if not pos and sig:
                pos = {'e': O[i], 'stop': None}
        if pos and trail:
            if pos['stop'] is not None and L[i] <= pos['stop']:
                pnl += pos['stop'] - pos['e'] - SPREAD; pos = None; trades += 1; continue
            g = Hh[i] - pos['e']
            if g >= start * pip:
                lvl = pos['e'] + keep * g
                if pos['stop'] is None or lvl > pos['stop']: pos['stop'] = lvl
    if pos: pnl += C[-1] - pos['e'] - SPREAD; trades += 1
    return round(pnl, 1), trades
print('période 1 min', dk[0], '→', dk[-1])
print('sans stop suiveur      : gain $/once, trades', run(False))
print('stop 60 pips (6 $), 50%:', run(True, 60, 0.1))
print('stop 60 $ , 50%        :', run(True, 60, 1))
print('stop 600 pips (60 $)   :', run(True, 600, 0.1))
