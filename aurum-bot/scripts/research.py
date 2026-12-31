"""Banc d'essai de stratégies classiques sur bougies 1 h (archives Binance).

  python3 scripts/research.py <dossier CSV 1h> <BTC|GOLD>

Paramètres standard publiés (aucune optimisation sur les données) ; risque 1 % du capital par trade
pour les stratégies à stop ; frais : écart, glissement et financement nocturne approximatifs.
"""
import csv, glob, math, os, sys, json
from datetime import datetime, timezone

DIR, ASSET = sys.argv[1], sys.argv[2]
COST = {  # écart total (aller), glissement, financement/jour, levier max (particulier UE)
    'BTC': dict(spread=0.0006, slip=0.0002, funding=0.0006, lev=2),
    'GOLD': dict(spread=0.00012, slip=0.00005, funding=0.00015, lev=20),
}[ASSET]
START = 10000.0

def load():
    rows = []
    for f in sorted(glob.glob(os.path.join(DIR, '*.csv'))):
        for r in csv.reader(open(f)):
            if not r or not r[0][:1].isdigit():
                continue
            t = int(r[0]); t = t // 1000 if t > 1e14 else t
            rows.append((t, float(r[1]), float(r[2]), float(r[3]), float(r[4])))
    rows.sort()
    out, last = [], None
    for x in rows:
        if x[0] != last:
            out.append(x); last = x[0]
    return out

H = load()
day = lambda t: datetime.fromtimestamp(t / 1000, timezone.utc).strftime('%Y-%m-%d')

def daily(h):
    d = {}
    for t, o, hi, lo, c in h:
        k = day(t)
        if k not in d:
            d[k] = [k, o, hi, lo, c]
        else:
            x = d[k]; x[2] = max(x[2], hi); x[3] = min(x[3], lo); x[4] = c
    return [tuple(v) for v in d.values()]

D = daily(H)

def atr(bars, n, i):
    if i < n:
        return None
    s = 0.0
    for j in range(i - n + 1, i + 1):
        pc = bars[j - 1][4]
        s += max(bars[j][2] - bars[j][3], abs(bars[j][2] - pc), abs(bars[j][3] - pc))
    return s / n

class Book:
    """Compte : une position nette, frais à chaque exécution, financement chaque jour."""
    def __init__(self):
        self.cash = START; self.units = 0.0; self.trades = []; self.entry = None; self.curve = {}
    def equity(self, px):
        return self.cash + self.units * px
    def fill(self, target, px):
        dq = target - self.units
        if abs(dq) < 1e-12:
            return
        cost = abs(dq) * px * (COST['spread'] / 2 + COST['slip'])
        old = self.units
        self.cash -= dq * px + cost
        self.units = target
        if old != 0 and (target == 0 or math.copysign(1, target) != math.copysign(1, old)):
            self.trades.append(self.equity(px) - self.entry)
            self.entry = None
        if target != 0 and self.entry is None:
            self.entry = self.equity(px) + cost  # frais d'entrée comptés dans le trade
    def carry(self, px):
        self.cash -= abs(self.units) * px * COST['funding']
    def cap(self, units, px, eq):
        mx = eq * COST['lev'] / px
        return max(-mx, min(mx, units))

def stats(name, b):
    days = sorted(b.curve)
    eq = [b.curve[k] for k in days]
    rets = [eq[i] / eq[i - 1] - 1 for i in range(1, len(eq))]
    peak, mdd = eq[0], 0
    for v in eq:
        peak = max(peak, v); mdd = max(mdd, 1 - v / peak)
    yrs = len(eq) / 365
    cagr = (eq[-1] / START) ** (1 / yrs) - 1 if eq[-1] > 0 else -1
    sd = (sum(r * r for r in rets) / len(rets) - (sum(rets) / len(rets)) ** 2) ** 0.5
    sharpe = (sum(rets) / len(rets)) / sd * math.sqrt(365) if sd else 0
    def period(fmt):
        g = {}
        for k, v in zip(days, eq):
            g[fmt(k)] = v
        vals = list(g.values()); keys = list(g.keys())
        ch = [vals[i] / (vals[i - 1] if i else START) - 1 for i in range(len(vals))]
        return keys, ch
    wk = lambda k: datetime.strptime(k, '%Y-%m-%d').strftime('%G-%V')
    pos = lambda ch: round(100 * sum(1 for x in ch if x > 0) / max(1, sum(1 for x in ch if x != 0)), 1)
    _, dch = period(lambda k: k)
    _, wch = period(wk)
    _, mch = period(lambda k: k[:7])
    yk, ych = period(lambda k: k[:4])
    w = [x for x in b.trades if x > 0]
    return dict(strategie=name, debut=days[0], fin=days[-1], final=round(eq[-1]), cagr=round(cagr * 100, 1),
                mdd=round(mdd * 100, 1), sharpe=round(sharpe, 2), trades=len(b.trades),
                reussite=round(100 * len(w) / max(1, len(b.trades)), 1),
                jours_pos=pos(dch), semaines_pos=pos(wch), mois_pos=pos(mch), annees_pos=pos(ych),
                annees={k: round(v * 100, 1) for k, v in zip(yk, ych)})

# ---------- 0. Référence : acheter et garder ----------
def buy_hold():
    b = Book()
    for i, (k, o, hi, lo, c) in enumerate(D):
        if i == 0:
            b.fill(b.cap(START / o, o, START), o)
        b.curve[k] = b.equity(c)
    return b

# ---------- 1. Turtle : cassure 20 jours, sortie 10 jours, stop 2 ATR, risque 1 % ----------
def turtle(entry_n=20, exit_n=10, risk=0.01):
    b = Book(); stop = None; sig = 0
    for i, (k, o, hi, lo, c) in enumerate(D):
        if sig and b.units == 0:  # entrée à l'ouverture
            a = atr(D, 20, i - 1)
            eq = b.equity(o)
            u = b.cap(eq * risk / (2 * a), o, eq) * sig
            b.fill(u, o); stop = o - 2 * a * sig
        sig = 0
        if b.units:
            d = 1 if b.units > 0 else -1
            if (d > 0 and lo <= stop) or (d < 0 and hi >= stop):
                px = min(o, stop) if d > 0 else max(o, stop)
                b.fill(0, px)
        if i >= entry_n:
            hh = max(x[2] for x in D[i - entry_n:i]); ll = min(x[3] for x in D[i - entry_n:i])
            eh = max(x[2] for x in D[i - exit_n:i]); el = min(x[3] for x in D[i - exit_n:i])
            if b.units > 0 and c < el: b.fill(0, c)
            elif b.units < 0 and c > eh: b.fill(0, c)
            if b.units == 0:
                if c > hh: sig = 1
                elif c < ll: sig = -1
        b.carry(c); b.curve[k] = b.equity(c)
    return b

# ---------- 2. Momentum à volatilité cible (style CTA) ----------
def trend_vol(fast=50, slow=200, target=0.20, long_only=False):
    b = Book(); closes = []
    ema = lambda prev, x, n: x if prev is None else prev + (x - prev) * 2 / (n + 1)
    ef = es = None; tgt = 0.0
    for i, (k, o, hi, lo, c) in enumerate(D):
        if i and abs(tgt - b.units) > 0.2 * max(abs(b.units), 1e-9):
            b.fill(tgt, o)
        closes.append(c); ef = ema(ef, c, fast); es = ema(es, c, slow)
        if i >= slow:
            r = [math.log(closes[j] / closes[j - 1]) for j in range(i - 29, i + 1)]
            vol = (sum(x * x for x in r) / len(r)) ** 0.5 * math.sqrt(365)
            d = 1 if ef > es else (0 if long_only else -1)
            eq = b.equity(c)
            tgt = b.cap(d * eq * target / max(vol, 1e-6) / c, c, eq)
        b.carry(c); b.curve[k] = b.equity(c)
    return b

# ---------- 3. Cassure du range asiatique (intraday, 1 trade/jour max) ----------
def session_breakout(r0=0, r1=7, close_h=20, risk=0.01, rr=1.5):
    b = Book(); days = {}
    for t, o, hi, lo, c in H:
        days.setdefault(day(t), []).append((datetime.fromtimestamp(t / 1000, timezone.utc).hour, o, hi, lo, c))
    for k, hs in days.items():
        rng = [x for x in hs if r0 <= x[0] < r1]
        if len(rng) == r1 - r0:
            top = max(x[2] for x in rng); bot = min(x[3] for x in rng); width = top - bot
            done = False; stop = tp = None
            for hr, o, hi, lo, c in hs:
                if hr < r1:
                    continue
                if b.units == 0 and not done and hr < close_h and width > 0:
                    d = 1 if hi > top else (-1 if lo < bot else 0)
                    if d:
                        px = top if d > 0 else bot
                        eq = b.equity(px)
                        b.fill(b.cap(eq * risk / width, px, eq) * d, px)
                        stop = bot if d > 0 else top; tp = px + d * rr * width; done = True
                        continue
                if b.units:
                    d = 1 if b.units > 0 else -1
                    if (d > 0 and lo <= stop) or (d < 0 and hi >= stop): b.fill(0, stop)
                    elif (d > 0 and hi >= tp) or (d < 0 and lo <= tp): b.fill(0, tp)
                    elif hr >= close_h: b.fill(0, c)
            if b.units: b.fill(0, hs[-1][4])
        b.curve[k] = b.equity(hs[-1][4])
    return b

# ---------- 4. Retour à la moyenne RSI(2) avec filtre SMA 200 (Connors, achat seul) ----------
def rsi2(buy=10, exit_ma=5, risk_frac=1.0):
    b = Book(); closes = []; sig = False
    for i, (k, o, hi, lo, c) in enumerate(D):
        if sig and b.units == 0:
            eq = b.equity(o); b.fill(b.cap(eq * risk_frac / o, o, eq), o)
        sig = False
        closes.append(c)
        if i >= 200:
            g = l = 0.0
            for j in (i - 1, i):
                ch = closes[j] - closes[j - 1]; g += max(ch, 0); l += max(-ch, 0)
            r = 100 if l == 0 else 100 - 100 / (1 + g / l)
            sma200 = sum(closes[-200:]) / 200; sma5 = sum(closes[-exit_ma:]) / exit_ma
            if b.units > 0 and c > sma5: b.fill(0, c)
            elif b.units == 0 and c > sma200 and r < buy: sig = True
        b.carry(c); b.curve[k] = b.equity(c)
    return b

res = [stats('Acheter et garder (référence)', buy_hold()),
       stats('Turtle 20/10 (tendance)', turtle()),
       stats('Turtle 55/20 (tendance lente)', turtle(55, 20)),
       stats('Momentum EMA 50/200 vol. cible 20 %', trend_vol()),
       stats('Momentum EMA 50/200 vol. cible, achat seul', trend_vol(long_only=True)),
       stats('Cassure range 0-7 h UTC (intraday)', session_breakout()),
       stats('RSI(2) + SMA 200 (retour à la moyenne)', rsi2())]
print(json.dumps(res, ensure_ascii=False))
