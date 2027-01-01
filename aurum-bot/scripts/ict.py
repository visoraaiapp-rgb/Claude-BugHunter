"""Backtest des 2 stratégies « D.A.B » sur l'or, bougies 1 min (PAXG) regroupées en M5 et H1.

  python3 scripts/ict.py <dossier CSV 1m> [--spread 0.4] [--out fichier.json]

Stratégie A — FVG H1 + Asian High liquidé + IFVG M5 (trade 1 de la vidéo, 7h35) :
  1. Un FVG H1 baissier (bougie n-2 : plus bas > plus haut de la bougie n) formé dans les 48 h,
     jamais retouché depuis (aucun plus haut H1 n'a atteint son bord bas).
  2. Le plus haut de la session asiatique (00:00-06:00 UTC) est juste sous ce FVG
     (entre bas du FVG − 0,5 ATR H1 et haut du FVG).
  3. Pendant Londres (06:00-11:00 UTC), le prix dépasse l'Asian High (liquidité prise) et entre
     dans le FVG H1, sans clôture M5 au-dessus du FVG.
  4. Un FVG M5 haussier formé pendant la poussée est cassé : clôture M5 sous son bord bas
     (IFVG M5) → VENTE à la clôture.
  Stop au-dessus du plus haut de la chasse. Objectif final : l'Asian Low (liquidité opposée).
  Symétrique à l'achat (FVG H1 haussier, Asian Low liquidé, FVG M5 baissier inversé).

Stratégie B — OTE H1 + IFVG M5 (trade 2 de la vidéo, 16h20) :
  1. Jambe du jour : du plus haut de Londres (06:00-11:00 UTC) au plus bas atteint ensuite,
     d'au moins 1 ATR H1.
  2. Fibonacci sur la jambe : le prix remonte dans l'OTE (62-79 %), sans dépasser le plus haut.
  3. Un FVG M5 haussier formé pendant la remontée est cassé à la baisse (IFVG M5) → VENTE,
     entre 11:00 et 17:00 UTC.
  Stop au-dessus du plus haut de la remontée. Objectif final : le bas de la jambe.
  Symétrique à l'achat.

Gestion commune (non détaillée dans la vidéo, règles ICT standard) : TP1 / TP2 / TP3 au tiers,
aux deux tiers et à l'objectif final, un tiers de la position à chacun, stop remis à l'entrée
après TP1 ; rapport gain/risque final ≥ 1,5 exigé ; un trade par stratégie et par jour ; clôture
forcée à 20:00 UTC. Stop et objectif dans la même minute : on compte le stop (prudent).
Résultats en R (1 R = risque initial), en pips (0,1 $) et sur un compte risquant 1 % par trade.
"""
import csv, glob, os, sys, json, math
from datetime import datetime, timezone

args = sys.argv[1:]
DIR = args[0]
SPREAD = float(args[args.index('--spread') + 1]) if '--spread' in args else 0.4
OUT = args[args.index('--out') + 1] if '--out' in args else None
BUF = 0.5          # marge au-delà du plus haut/bas de la chasse pour le stop ($)
MIN_RR = 1.5
if '--rr' in args: MIN_RR = float(args[args.index('--rr') + 1])
LEG_ATR = float(args[args.index('--leg') + 1]) if '--leg' in args else 3.0   # jambe B ≥ n ATR H1
TOKYO = tuple(int(x) for x in args[args.index('--tokyo') + 1].split(',')) if '--tokyo' in args else (0, 6)  # session de Tokyo (h UTC)
B_START = int(args[args.index('--bstart') + 1]) if '--bstart' in args else 12  # entrée B à partir de (h UTC)
PIP = 0.1
SIMPLE = '--simple' in args    # variante : tout à l'objectif final, sans TP partiels ni stop à l'entrée

# ---------- données ----------
m1 = {}
for f in sorted(glob.glob(os.path.join(DIR, '*.csv'))):
    for r in csv.reader(open(f)):
        if r and r[0][:1].isdigit():
            t = int(r[0]); t = t // 1000 if t > 1e14 else t
            m1[t] = (float(r[1]), float(r[2]), float(r[3]), float(r[4]))
T1 = sorted(m1)
M1 = [(t,) + m1[t] for t in T1]
del m1

def agg(bars, sec):
    out = {}
    for t, o, h, l, c in bars:
        k = t - t % (sec * 1000)
        x = out.get(k)
        if x is None: out[k] = [k, o, h, l, c]
        else: x[2] = max(x[2], h); x[3] = min(x[3], l); x[4] = c
    return [tuple(v) for _, v in sorted(out.items())]

M5 = agg(M1, 300)
H1 = agg(M1, 3600)
i1 = {b[0]: i for i, b in enumerate(M1)}
HH = 3600e3

# ATR H1 (14)
atrH = [None] * len(H1)
for i in range(15, len(H1)):
    s = 0
    for j in range(i - 13, i + 1):
        pc = H1[j - 1][4]
        s += max(H1[j][2] - H1[j][3], abs(H1[j][2] - pc), abs(H1[j][3] - pc))
    atrH[i] = s / 14
h1idx = {b[0]: i for i, b in enumerate(H1)}
def atr_at(t):
    k = int(t - t % HH) - int(HH)
    i = h1idx.get(k)
    while i is None and k > H1[0][0]:
        k -= int(HH); i = h1idx.get(k)
    return atrH[i] if i is not None else None

# FVG H1 : (formé à, dir, bas, haut) ; dir -1 = baissier
fvgH = []
for i in range(2, len(H1)):
    a, c = H1[i - 2], H1[i]
    if a[3] > c[2]: fvgH.append((c[0] + HH, -1, c[2], a[3]))
    elif a[2] < c[3]: fvgH.append((c[0] + HH, 1, a[2], c[3]))

days = {}
for b in M5:
    days.setdefault(datetime.fromtimestamp(b[0] / 1000, timezone.utc).strftime('%Y-%m-%d'), []).append(b)

def hour(t): return datetime.fromtimestamp(t / 1000, timezone.utc).hour

def untouched(fv, until):
    """FVG H1 jamais retouché entre sa formation et until."""
    t0, d, lo, hi = fv
    for b in H1[h1idx.get(int(t0), 0):]:
        if b[0] >= until: break
        if b[0] < t0: continue
        if (d < 0 and b[2] >= lo) or (d > 0 and b[3] <= hi): return False
    return True

def m5_fvgs(bars, d_want):
    """FVG M5 de sens d_want dans la liste : [(index de formation, bas, haut)]."""
    out = []
    for i in range(2, len(bars)):
        a, c = bars[i - 2], bars[i]
        if d_want > 0 and a[2] < c[3]: out.append((i, a[2], c[3]))
        if d_want < 0 and a[3] > c[2]: out.append((i, c[2], a[3]))
    return out

# ---------- gestion d'un trade sur bougies 1 min ----------
def manage(entry_t, dir_, entry, stop, target):
    risk = abs(entry - stop)
    tps = [entry + dir_ * abs(target - entry) * k / 3 for k in (1, 2, 3)]
    if SIMPLE: tps = [target] * 3
    day_end = entry_t - entry_t % 86400000 + 20 * HH
    j = i1.get(entry_t)
    if j is None: return None
    left, res, sl, hit = 1.0, 0.0, stop, 0
    while j < len(M1):
        t, o, h, l, c = M1[j]
        if t >= day_end:
            px = c - dir_ * SPREAD / 2
            res += left * dir_ * (px - entry); left = 0; break
        adverse = l if dir_ > 0 else h
        if (dir_ > 0 and adverse <= sl) or (dir_ < 0 and adverse >= sl):
            px = sl - dir_ * SPREAD / 2
            res += left * dir_ * (px - entry); left = 0; break
        fav = h if dir_ > 0 else l
        while hit < 3 and ((dir_ > 0 and fav >= tps[hit]) or (dir_ < 0 and fav <= tps[hit])):
            part = left if SIMPLE or hit == 2 else 1 / 3
            res += part * dir_ * (tps[hit] - dir_ * SPREAD / 2 - entry)
            left -= part; hit += 1
            if hit == 1 and not SIMPLE: sl = entry  # stop à l'entrée après TP1
            if SIMPLE: hit = 3
        if left <= 1e-9: break
        j += 1
    return dict(R=res / risk, pips=res / PIP, tp=hit, risk_pips=risk / PIP)

# ---------- stratégie A ----------
def strat_a(day, bars):
    asia = [b for b in bars if TOKYO[0] <= hour(b[0]) < TOKYO[1]]
    lon = [b for b in bars if TOKYO[1] <= hour(b[0]) < 11]
    if len(asia) < 36 or len(lon) < 24: return None
    AH, AL = max(b[2] for b in asia), min(b[3] for b in asia)
    t_lon = lon[0][0]
    atr = atr_at(t_lon)
    if not atr: return None
    cands = [f for f in fvgH if t_lon - 48 * HH <= f[0] <= t_lon - HH and f[3] - f[2] >= 0.15 * atr]
    for d in (-1, 1):  # -1 : vente (Asian High), 1 : achat (Asian Low)
        lvl = AH if d < 0 else AL
        zones = [f for f in cands if f[1] == d and (
            (d < 0 and f[2] - 0.5 * atr <= AH < f[3]) or (d > 0 and f[2] < AL <= f[3] + 0.5 * atr))]
        zones = [f for f in zones if untouched(f, asia[0][0])]  # intact jusqu'à l'Asie
        if not zones: continue
        fv = min(zones, key=lambda f: abs((f[2] if d < 0 else f[3]) - lvl))
        lo, hi = fv[2], fv[3]
        seq = asia[-24:] + lon
        swept, ext, start = False, None, None
        for k in range(24, len(seq)):
            b = seq[k]
            if not swept and ((d < 0 and b[2] > AH) or (d > 0 and b[3] < AL)):
                swept, ext, start = True, b[2] if d < 0 else b[3], k
            if not swept: continue
            ext = max(ext, b[2]) if d < 0 else min(ext, b[3])
            if (d < 0 and b[4] > hi) or (d > 0 and b[4] < lo): break  # FVG H1 invalidé
            if (d < 0 and ext < lo) or (d > 0 and ext > hi): continue  # pas encore dans le FVG
            gaps = [g for g in m5_fvgs(seq[max(0, start - 24):k], -d)]
            if not gaps: continue
            g = gaps[-1]
            if (d < 0 and b[4] < g[1]) or (d > 0 and b[4] > g[2]):
                entry = b[4] + d * SPREAD / 2
                stop = ext + BUF if d < 0 else ext - BUF
                target = AL if d < 0 else AH
                if d * (target - entry) < MIN_RR * abs(entry - stop): return None
                t_in = b[0] + 300e3
                r = manage(int(t_in), d, entry, stop, target)
                return dict(day=day, strat='A', dir=d, t=int(b[0]), entry=round(entry, 2), stop=round(stop, 2), target=round(target, 2), **(r or {}))
    return None

# ---------- stratégie B ----------
def strat_b(day, bars):
    lon = [b for b in bars if 6 <= hour(b[0]) < 11]
    rest = [b for b in bars if 11 <= hour(b[0]) < 17]
    if len(lon) < 30 or len(rest) < 30: return None
    atr = atr_at(rest[0][0])
    if not atr: return None
    for d in (-1, 1):  # -1 : jambe baissière depuis le high de Londres → vente
        k0 = max(range(len(lon)), key=lambda k: lon[k][2]) if d < 0 else min(range(len(lon)), key=lambda k: lon[k][3])
        H = lon[k0][2] if d < 0 else lon[k0][3]
        seq = lon[k0:] + rest
        L, kL, ote, ext = (seq[0][3] if d < 0 else seq[0][2]), 0, False, None
        for k in range(1, len(seq)):
            b = seq[k]
            if (d < 0 and b[2] > H) or (d > 0 and b[3] < H): break  # au-delà du point de départ : invalidé
            if (d < 0 and b[3] < L) or (d > 0 and b[2] > L):        # nouveau plus bas : la jambe continue
                L, kL, ote = (b[3] if d < 0 else b[2]), k, False
                continue
            leg = abs(H - L)
            if not ote:
                if leg >= LEG_ATR * atr and ((d < 0 and b[2] >= L + 0.62 * leg) or (d > 0 and b[3] <= L - 0.62 * leg)):
                    ote, ext = True, b[2] if d < 0 else b[3]
                continue
            ext = max(ext, b[2]) if d < 0 else min(ext, b[3])
            if hour(b[0]) < B_START: continue
            gaps = m5_fvgs(seq[kL:k], -d)
            if not gaps: continue
            g = gaps[-1]
            if (d < 0 and b[4] < g[1]) or (d > 0 and b[4] > g[2]):
                entry = b[4] + d * SPREAD / 2
                stop = ext + BUF if d < 0 else ext - BUF
                target = L + (0.2 if d < 0 else -0.2)
                if (d < 0 and target >= entry) or (d > 0 and target <= entry): return None
                if abs(target - entry) < MIN_RR * abs(entry - stop): return None
                r = manage(int(b[0] + 300e3), d, entry, stop, target)
                return dict(day=day, strat='B', dir=d, t=int(b[0]), entry=round(entry, 2), stop=round(stop, 2), target=round(target, 2), **(r or {}))
    return None

trades = []
for day, bars in sorted(days.items()):
    if datetime.strptime(day, '%Y-%m-%d').weekday() >= 5: continue
    for fn in (strat_a, strat_b):
        r = fn(day, bars)
        if r and 'R' in r: trades.append(r)

def summary(tr, label):
    if not tr: return dict(strategie=label, trades=0)
    R = [x['R'] for x in tr]
    n = len(R); m = sum(R) / n
    sd = (sum((x - m) ** 2 for x in R) / max(1, n - 1)) ** 0.5
    eq = pk = 1.0; dd = 0; streak = worst = 0
    for x in R:
        eq *= 1 + 0.01 * x; pk = max(pk, eq); dd = max(dd, 1 - eq / pk)
        streak = streak + 1 if x < 0 else 0; worst = max(worst, streak)
    half = n // 2
    yrs = {}
    for x in tr: yrs.setdefault(x['day'][:4], []).append(x['R'])
    months = {}
    for x in tr: months[x['day'][:7]] = months.get(x['day'][:7], 0) + x['R']
    return dict(strategie=label, trades=n, reussite=round(100 * sum(1 for x in R if x > 0) / n, 1),
                tp1=round(100 * sum(1 for x in tr if x['tp'] >= 1) / n, 1), tp3=round(100 * sum(1 for x in tr if x['tp'] == 3) / n, 1),
                stop_plein=round(100 * sum(1 for x in R if x <= -0.9) / n, 1),
                R_moyen=round(m, 3), t=round(m / sd * math.sqrt(n), 2) if sd else 0, R_total=round(sum(R), 1),
                pips_total=round(sum(x['pips'] for x in tr)), risque_moyen_pips=round(sum(x['risk_pips'] for x in tr) / n, 1),
                compte_1pct=round((eq - 1) * 100, 1), baisse_max=round(dd * 100, 1), pertes_suite_max=worst,
                moitie1_R=round(sum(R[:half]) / max(1, half), 3), moitie2_R=round(sum(R[half:]) / max(1, n - half), 3),
                mois_positifs=round(100 * sum(1 for v in months.values() if v > 0) / len(months), 1),
                annees={k: dict(trades=len(v), R=round(sum(v), 1)) for k, v in sorted(yrs.items())})

res = dict(periode=[min(days), max(days)], spread=SPREAD,
           A=summary([x for x in trades if x['strat'] == 'A'], 'FVG H1 + Asian High liquidé + IFVG M5'),
           B=summary([x for x in trades if x['strat'] == 'B'], 'OTE H1 + IFVG M5'),
           ensemble=summary(trades, 'Les deux'),
           jour_video=[x for x in trades if x['day'] == '2026-12-30'])
if OUT: json.dump(dict(res, trades=trades), open(OUT, 'w'), ensure_ascii=False)
print(json.dumps(res, ensure_ascii=False, indent=1))
