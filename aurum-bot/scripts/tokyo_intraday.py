"""Recherche d'une stratégie intraday sur l'or pendant la session de Tokyo (3-4 trades par jour visés).

  python3 scripts/tokyo_intraday.py <dossier CSV 1m PAXG> [--spread 0.5] [--tokyo 1,6] [--out res.json]

Méthode (anti-suroptimisation) :
  - bougies M5 construites depuis le 1 min ; signal sur une bougie M5 close, entrée à l'ouverture de la
    minute suivante (jamais au prix de clôture qui a servi au signal) ;
  - sortie gérée minute par minute : stop, objectif, ou fin de session ; stop et objectif dans la même
    minute → stop ; écart achat/vente payé à chaque trade ;
  - une position à la fois, au plus MAXT trades par jour ;
  - paramètres choisis sur la période d'entraînement (01/2024-06/2025) uniquement, avec 2 à 5 trades/jour ;
    verdict sur la période de test (07/2025-12/2026) jamais utilisée pour le choix.
Familles testées :
  bb    retour à la moyenne : clôture hors des bandes de Bollinger M5 → contre-tendance, objectif la moyenne
  rsi   RSI(2) extrême sur M5 → contre-tendance, objectif/stop en ATR, filtre de tendance H1 optionnel
  vwap  écart au VWAP de la session > k ATR → retour vers le VWAP
  fade  fausse cassure du range de la 1re heure de Tokyo → retour dans le range
  brk   cassure du range de la 1re heure → suivi (continuation)
  mom   grande bougie M5 (corps > k ATR) → suivi
  drift achat à l'ouverture de Tokyo, vente à la fin (1 trade/jour, référence)
"""
import csv, glob, os, sys, json, math, itertools
import numpy as np
from datetime import datetime, timezone

args = sys.argv[1:]
DIR = args[0]
opt = lambda k, d: args[args.index(k) + 1] if k in args else d
SPREAD = float(opt('--spread', 0.5))
T0, T1 = (int(x) for x in opt('--tokyo', '1,6').split(','))
OUT = opt('--out', None)
MAXT = int(opt('--maxt', 5))
SPLIT = '2025-07-01'

rows = []
for f in sorted(glob.glob(os.path.join(DIR, '*.csv'))):
    for r in csv.reader(open(f)):
        if r and r[0][:1].isdigit():
            t = int(r[0]); t = t // 1000 if t > 1e14 else t
            rows.append((t, float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[5])))
rows.sort()
A = np.array(rows)
t1, o1, h1, l1, c1, v1 = A.T
t1 = t1.astype(np.int64)
del rows, A

# ---- M5 ----
k5 = t1 - t1 % 300000
starts = np.r_[0, np.nonzero(np.diff(k5))[0] + 1]
ends = np.r_[starts[1:], len(t1)]
T5 = k5[starts]
O5 = o1[starts]; C5 = c1[ends - 1]
H5 = np.maximum.reduceat(h1, starts); L5 = np.minimum.reduceat(l1, starts)
V5 = np.add.reduceat(v1, starts)
TP5 = (H5 + L5 + C5) / 3
n5 = len(T5)
# ATR(14) M5
pc = np.r_[C5[0], C5[:-1]]
TR = np.maximum(H5 - L5, np.maximum(abs(H5 - pc), abs(L5 - pc)))
ATR = np.convolve(TR, np.ones(14) / 14, 'full')[:n5]; ATR[:14] = np.nan
# RSI(2)
def rsi(c, n):
    d = np.diff(c, prepend=c[0]); up = np.where(d > 0, d, 0.0); dn = np.where(d < 0, -d, 0.0)
    au = np.zeros_like(c); ad = np.zeros_like(c)
    for i in range(1, len(c)):
        au[i] = (au[i - 1] * (n - 1) + up[i]) / n; ad[i] = (ad[i - 1] * (n - 1) + dn[i]) / n
    return 100 - 100 / (1 + au / np.maximum(ad, 1e-12))
RSI2 = rsi(C5, 2)
# Bollinger
def roll(x, n):
    cs = np.cumsum(np.r_[0, x]); cs2 = np.cumsum(np.r_[0, x * x])
    m = (cs[n:] - cs[:-n]) / n; s = np.sqrt(np.maximum((cs2[n:] - cs2[:-n]) / n - m * m, 0))
    return np.r_[np.full(n - 1, np.nan), m], np.r_[np.full(n - 1, np.nan), s]
BB = {n: roll(C5, n) for n in (20, 40)}
# tendance H1 : EMA 50 sur clôtures H1, valeur de l'heure close précédente
kh = t1 - t1 % 3600000
hs = np.r_[0, np.nonzero(np.diff(kh))[0] + 1]; he = np.r_[hs[1:], len(t1)]
TH = kh[hs]; CH = c1[he - 1]
EMA = np.zeros_like(CH); EMA[0] = CH[0]; a = 2 / 51
for i in range(1, len(CH)): EMA[i] = EMA[i - 1] + a * (CH[i] - EMA[i - 1])
hidx = np.searchsorted(TH, T5 - T5 % 3600000) - 1  # dernière H1 close
TREND = np.where(hidx >= 0, np.sign(CH[np.maximum(hidx, 0)] - EMA[np.maximum(hidx, 0)]), 0)

hour5 = (T5 // 3600000) % 24
day5 = T5 // 86400000
i1 = {int(t): i for i, t in enumerate(t1)}

def exit_path(j0, d, entry, sl, tp, tend):
    """Sortie minute par minute à partir de l'indice 1 min j0. Renvoie (prix de sortie côté mid, type)."""
    j1 = np.searchsorted(t1, tend, 'left')
    if j1 <= j0: return c1[j0], 'time', j0
    H, L = h1[j0:j1], l1[j0:j1]
    if d > 0: hs_ = L <= sl; ht = H >= tp if tp is not None else np.zeros(len(H), bool)
    else: hs_ = H >= sl; ht = L <= tp if tp is not None else np.zeros(len(H), bool)
    a_ = np.argmax(hs_) if hs_.any() else 10**9; b_ = np.argmax(ht) if ht.any() else 10**9
    if a_ == 10**9 and b_ == 10**9: return c1[j1 - 1], 'time', j1 - 1
    if a_ <= b_: return sl, 'stop', j0 + a_
    return tp, 'tp', j0 + b_

def run(family, p):
    trades = []
    days = np.unique(day5)
    for dd in days:
        ids = np.nonzero((day5 == dd) & (hour5 >= T0) & (hour5 < T1))[0]
        if len(ids) < 48: continue
        wd = datetime.fromtimestamp(int(dd) * 86400, timezone.utc).weekday()
        if wd >= 5: continue
        tend = int(dd) * 86400000 + T1 * 3600000
        free_at = 0; n = 0
        # range de la 1re heure / VWAP de session
        first = ids[:12]; rh, rl = H5[first].max(), L5[first].min()
        pv = np.cumsum(TP5[ids] * np.maximum(V5[ids], 1e-9)); vv = np.cumsum(np.maximum(V5[ids], 1e-9)); VW = pv / vv
        if family == 'drift':
            j0 = i1.get(int(T5[ids[0]]))
            if j0 is None: continue
            entry = o1[j0]; x = c1[np.searchsorted(t1, tend) - 1]
            trades.append((int(dd), (x - entry - SPREAD), 1.0)); continue
        for q, i in enumerate(ids[:-1]):
            if n >= MAXT or T5[i] + 300000 < free_at: continue
            at = ATR[i]
            if not at > 0: continue
            d = 0; tp = sl = None
            c = C5[i]
            if family == 'bb':
                m, s = BB[p['n']]
                if not s[i] > 0: continue
                if c > m[i] + p['k'] * s[i]: d = -1
                elif c < m[i] - p['k'] * s[i]: d = 1
                if d: tp = m[i]; sl = c - d * p['sl'] * at
            elif family == 'rsi':
                if RSI2[i] < p['lo']: d = 1
                elif RSI2[i] > 100 - p['lo']: d = -1
                if d and p['trend'] and TREND[i] != d: d = 0
                if d: tp = c + d * p['tp'] * at; sl = c - d * p['sl'] * at
            elif family == 'vwap':
                dev = c - VW[q]
                if q >= 6 and abs(dev) > p['k'] * at: d = -int(np.sign(dev))
                if d: tp = VW[q]; sl = c - d * p['sl'] * at
            elif family in ('fade', 'brk'):
                if q < 12: continue
                up = H5[i] > rh and c > rh; dn = L5[i] < rl and c < rl
                if family == 'brk':
                    if up: d = 1
                    elif dn: d = -1
                    if d: sl = c - d * p['sl'] * at; tp = c + d * p['tp'] * at
                else:  # fausse cassure : mèche hors du range, clôture dedans
                    if H5[i] > rh and c < rh: d = -1
                    elif L5[i] < rl and c > rl: d = 1
                    if d: sl = (H5[i] if d < 0 else L5[i]) - d * p['sl'] * at; tp = (rl + rh) / 2 if p['tp'] == 'mid' else c + d * p['tp'] * at
            elif family == 'spike':
                # pic de volatilité : bougie M5 dont l'amplitude dépasse k × ATR → suivre ou contrer
                rng = H5[i] - L5[i]
                if rng > p['k'] * at and abs(c - O5[i]) > 0.5 * rng:
                    d = int(np.sign(c - O5[i])) * (1 if p['mode'] == 'suivre' else -1)
                if d:
                    sl = (L5[i] if d > 0 else H5[i]) - d * p['sl'] * at if p['mode'] == 'suivre' else c - d * p['sl'] * at
                    if p['mode'] == 'contrer': sl = (H5[i] if d < 0 else L5[i]) - d * p['sl'] * at
                    tp = None if p['tp'] == 'fin' else c + d * p['tp'] * at
            elif family == 'mom':
                body = c - O5[i]
                if abs(body) > p['k'] * at: d = int(np.sign(body))
                if d and p['trend'] and TREND[i] != d: d = 0
                if d: sl = c - d * p['sl'] * at; tp = c + d * p['tp'] * at
            if not d: continue
            j0 = i1.get(int(T5[i] + 300000))
            if j0 is None: continue
            entry = o1[j0]
            risk = abs(entry - sl)
            if risk < 0.3 or (tp is not None and d * (tp - entry) <= SPREAD) or d * (entry - sl) <= 0: continue  # objectif déjà atteint / trop proche
            x, kind, jx = exit_path(j0, d, entry, sl, tp, tend)
            pnl = d * (x - entry) - SPREAD
            trades.append((int(dd), pnl, risk + SPREAD / 2))
            n += 1; free_at = int(t1[jx]) + 60000
    return trades

def stats(tr):
    if not tr: return None
    pnl = np.array([x[1] for x in tr]); R = np.array([x[1] / x[2] for x in tr])
    days = len({x[0] for x in tr})
    eq = np.cumprod(1 + 0.005 * R); dd = float(np.max(1 - eq / np.maximum.accumulate(eq)))
    return dict(n=len(tr), par_jour=round(len(tr) / max(1, days), 2), reussite=round(float((pnl > 0).mean()) * 100, 1),
                usd_trade=round(float(pnl.mean()), 3), R=round(float(R.mean()), 3), t=round(float(R.mean() / (R.std() + 1e-12) * math.sqrt(len(R))), 2),
                compte_05pct=round(float(eq[-1] - 1) * 100, 1), baisse_max=round(dd * 100, 1))

GRID = {
    'bb': [dict(n=n, k=k, sl=s) for n in (20, 40) for k in (1.5, 2, 2.5, 3) for s in (1, 1.5, 2, 3)],
    'rsi': [dict(lo=lo, tp=tp, sl=s, trend=tr) for lo in (5, 10, 20) for tp in (0.5, 1, 1.5) for s in (1, 1.5, 2) for tr in (0, 1)],
    'vwap': [dict(k=k, sl=s) for k in (1, 1.5, 2, 3) for s in (1, 1.5, 2, 3)],
    'fade': [dict(sl=s, tp=tp) for s in (0.2, 0.5, 1) for tp in ('mid', 1, 1.5, 2)],
    'brk': [dict(sl=s, tp=tp) for s in (1, 1.5, 2) for tp in (1, 2, 3)],
    'mom': [dict(k=k, sl=s, tp=tp, trend=tr) for k in (1, 1.5, 2) for s in (1, 1.5) for tp in (1, 2) for tr in (0, 1)],
    'drift': [dict()],
    'spike': [dict(k=k, mode=m, sl=s, tp=tp) for k in (1.5, 2, 2.5, 3) for m in ('suivre', 'contrer') for s in (0, 0.5, 1) for tp in (1, 2, 3, 'fin')],
}
only = opt('--family', None)
res = {}
for fam, grid in GRID.items():
    if only and fam != only: continue
    rows_ = []
    for p in grid:
        tr = run(fam, p)
        trn = [x for x in tr if datetime.fromtimestamp(x[0] * 86400, timezone.utc).strftime('%Y-%m-%d') < SPLIT]
        tst = [x for x in tr if datetime.fromtimestamp(x[0] * 86400, timezone.utc).strftime('%Y-%m-%d') >= SPLIT]
        rows_.append(dict(p=p, train=stats(trn), test=stats(tst)))
    ok = [r for r in rows_ if r['train'] and (fam == 'drift' or (2 <= r['train']['par_jour'] <= 5 if MAXT > 1 else r['train']['n'] >= 100))]
    best = max(ok, key=lambda r: r['train']['R']) if ok else None
    pos_test = sum(1 for r in rows_ if r['test'] and r['test']['R'] > 0)
    res[fam] = dict(choisi=best, configs=len(rows_), positives_en_test=pos_test, toutes=rows_)
    b = best
    print(f"{fam:5s} {len(rows_):3d} réglages · positifs en test {pos_test:3d} | choisi {b['p'] if b else '-'}\n"
          f"      entraînement {b['train'] if b else '-'}\n      test         {b['test'] if b else '-'}", flush=True)
if OUT: json.dump(res, open(OUT, 'w'), ensure_ascii=False)
