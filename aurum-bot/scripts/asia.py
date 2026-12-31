"""Stratégies autour de 3 h du matin, heure de Paris (changement d'heure compris), bougies 1 h.

  python3 scripts/asia.py <dossier CSV 1h> <BTC|GOLD>

Chaque trade est mesuré en % de la valeur engagée (levier 1), frais d'un aller-retour déduits.
Les positions sont fermées avant 22 h UTC : pas de financement nocturne.
"""
import csv, glob, os, sys, json, math
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

DIR, ASSET = sys.argv[1], sys.argv[2]
RT = {'BTC': 0.0010, 'GOLD': 0.00022}[ASSET]  # aller-retour : écart + glissement
PARIS = ZoneInfo('Europe/Paris')

bars = {}
for f in sorted(glob.glob(os.path.join(DIR, '*.csv'))):
    for r in csv.reader(open(f)):
        if not r or not r[0][:1].isdigit():
            continue
        t = int(r[0]); t = t // 1000 if t > 1e14 else t
        bars[t] = (float(r[1]), float(r[2]), float(r[3]), float(r[4]))
T = sorted(bars)
# index par (jour de Paris, heure de Paris)
P = {}
for t in T:
    d = datetime.fromtimestamp(t / 1000, timezone.utc).astimezone(PARIS)
    if ASSET == 'GOLD' and d.weekday() >= 5:
        continue  # or : pas de cotation le week-end
    P.setdefault(d.strftime('%Y-%m-%d'), {})[d.hour] = bars[t]

days = sorted(P)

def summary(name, trades):
    if not trades:
        return None
    r = [x for _, x in trades]
    n = len(r); m = sum(r) / n
    sd = (sum((x - m) ** 2 for x in r) / max(1, n - 1)) ** 0.5
    half = n // 2
    a, b = r[:half], r[half:]
    months = {}
    for d, x in trades:
        months[d[:7]] = months.get(d[:7], 0) + x
    eq = 1.0; peak = 1.0; mdd = 0
    for x in r:
        eq *= 1 + x; peak = max(peak, eq); mdd = max(mdd, 1 - eq / peak)
    return dict(strategie=name, trades=n, moy_bp=round(m * 1e4, 2), reussite=round(100 * sum(1 for x in r if x > 0) / n, 1),
                t_stat=round(m / sd * math.sqrt(n), 2) if sd else 0,
                moitie1_bp=round(sum(a) / len(a) * 1e4, 2), moitie2_bp=round(sum(b) / len(b) * 1e4, 2),
                total_pct=round((eq - 1) * 100, 1), baisse_max=round(mdd * 100, 1),
                mois_pos=round(100 * sum(1 for v in months.values() if v > 0) / len(months), 1))

def hold(entry_h, exit_h, side_fn, name):
    """Entrée à l'ouverture de entry_h, sortie à l'ouverture de exit_h (heures de Paris)."""
    tr = []
    for i, d in enumerate(days):
        h = P[d]
        if entry_h not in h or exit_h not in h:
            continue
        side = side_fn(d, i, h)
        if not side:
            continue
        e, x = h[entry_h][0], h[exit_h][0]
        tr.append((d, side * (x / e - 1) - RT))
    return summary(name, tr)

def overnight(d, i, h, frm=18):
    """Mouvement de la veille 18 h -> 3 h."""
    if i == 0 or frm not in P[days[i - 1]] or 3 not in h:
        return 0
    return h[3][0] / P[days[i - 1]][frm][0] - 1

res = []
# 1. biais directionnel pur après 3 h
for x in (4, 6, 9, 12):
    res.append(hold(3, x, lambda d, i, h: 1, f'Achat 3 h → {x} h'))
    res.append(hold(3, x, lambda d, i, h: -1, f'Vente 3 h → {x} h'))
# 2. continuation / retour du mouvement de la nuit (18 h → 3 h)
for x in (6, 9):
    res.append(hold(3, x, lambda d, i, h: (1 if overnight(d, i, h) > 0 else -1) if overnight(d, i, h) else 0, f'Suivre la nuit 18→3 h, sortie {x} h'))
    res.append(hold(3, x, lambda d, i, h: (-1 if overnight(d, i, h) > 0 else 1) if overnight(d, i, h) else 0, f'Contrer la nuit 18→3 h, sortie {x} h'))

# 3. cassure du range de la première heure (3 h - 4 h), sortie 9 h, stop de l'autre côté
def breakout(exit_h=9, rr=None):
    tr = []
    for d in days:
        h = P[d]
        if 3 not in h or exit_h not in h:
            continue
        top, bot = h[3][1], h[3][2]
        w = top - bot
        if w <= 0:
            continue
        pos = None
        for hr in range(4, exit_h):
            if hr not in h:
                continue
            o, hi, lo, c = h[hr]
            if pos is None:
                if hi > top: pos = (1, max(o, top), bot)
                elif lo < bot: pos = (-1, min(o, bot), top)
                else: continue
                tp = pos[1] + pos[0] * rr * w if rr else None
            s, e, stp = pos
            if (s > 0 and lo <= stp) or (s < 0 and hi >= stp):
                tr.append((d, s * (stp / e - 1) - RT)); pos = 'x'; break
            if tp and ((s > 0 and hi >= tp) or (s < 0 and lo <= tp)):
                tr.append((d, s * (tp / e - 1) - RT)); pos = 'x'; break
        if pos and pos != 'x':
            s, e, _ = pos
            tr.append((d, s * (h[exit_h][0] / e - 1) - RT))
    return tr
res.append(summary('Cassure range 3-4 h, sortie 9 h', breakout()))
res.append(summary('Cassure range 3-4 h, objectif 1,5×, sortie 9 h', breakout(rr=1.5)))

# 4. référence sans frais : rendement moyen de chaque heure de Paris (en points de base)
hourly = {}
for d in days:
    for hr, (o, hi, lo, c) in P[d].items():
        hourly.setdefault(hr, []).append(c / o - 1)
seas = {hr: round(sum(v) / len(v) * 1e4, 2) for hr, v in sorted(hourly.items())}

print(json.dumps({'actif': ASSET, 'debut': days[0], 'fin': days[-1], 'frais_aller_retour_bp': RT * 1e4,
                  'resultats': [r for r in res if r], 'rendement_moyen_par_heure_bp_sans_frais': seas}, ensure_ascii=False))
