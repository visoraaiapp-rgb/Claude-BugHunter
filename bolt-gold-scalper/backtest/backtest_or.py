#!/usr/bin/env python3
"""
Backtest du bot or (XAU/USD) — reproduit la logique de gold/strategy.ts et gold/runTick.ts.

Simulation minute par minute, comme cron-job.org :
  * décision à la clôture de chaque bougie M1, sur les seules bougies clôturées (aucun regard vers le futur) ;
  * entrée à l'ouverture de la bougie suivante, au prix ask (achat) ou bid (vente), plus le slippage ;
  * stop et take profit testés à l'intérieur de chaque bougie (le stop l'emporte si les deux sont touchés,
    exécution à l'ouverture si le prix saute par-dessus) ;
  * stop au prix d'entrée, durée maximale, horaires, annonces, garde-fous journaliers identiques au bot.

Paramètres : lus dans ../gold/config.ts (mêmes valeurs que le bot), modifiables avec --set CLE=VALEUR.

Exemples :
  python3 backtest_or.py --csv xauusd_m1.csv
  python3 backtest_or.py --csv xauusd_m1.csv --from 2026-01-01 --set RISK_PCT=0.3 --set TP_ATR=2
  python3 backtest_or.py --csv xauusd_m1.csv --optimize
  python3 backtest_or.py --download-capital --from 2026-11-01 --to 2026-12-01 --csv gold_capital_m1.csv
  python3 backtest_or.py --demo          # données synthétiques, pour vérifier que tout fonctionne

Dépendances : numpy et pandas (matplotlib facultatif, pour le graphique).
"""
from __future__ import annotations

import argparse
import itertools
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
CONFIG_TS = HERE.parent / "gold" / "config.ts"

# Valeurs de secours si config.ts est introuvable (identiques à gold/config.ts).
FALLBACK = {
    "EPIC": "GOLD", "POINT_VALUE": 1,
    "TREND_EMA_FAST": 50, "TREND_EMA_SLOW": 200,
    "EMA_PULLBACK": 20, "EMA_SUPPORT": 50, "PULLBACK_LOOKBACK": 5,
    "RSI_PERIOD": 14, "RSI_LONG": 40, "RSI_SHORT": 60, "ATR_PERIOD": 14,
    "SL_ATR": 1.2, "TP_ATR": 1.8, "BREAKEVEN_ATR": 1.0, "BREAKEVEN_BUFFER": 0.10, "MAX_HOLD_MIN": 45,
    "MAX_SPREAD": 0.60, "MIN_ATR": 0.40, "MAX_ATR": 6.00,
    "SESSIONS_PARIS": "09:00-11:00,14:00-17:30", "TRADE_DAYS": "1,2,3,4,5", "FRIDAY_STOP": "16:00",
    "NEWS_BLACKOUTS": "", "NEWS_WINDOW_MIN": 30, "NFP_AUTO": True,
    "RISK_PCT": 0.5, "MAX_TRADES_DAY": 6, "MAX_DAILY_LOSS_PCT": 2.0, "MAX_CONSEC_LOSSES": 3,
    "COOLDOWN_MIN": 5, "MAX_SIZE": 5,
}


# ── Configuration ────────────────────────────────────────────────────────────

def _parse_block(text: str) -> dict:
    out = {}
    for line in text.splitlines():
        mm = re.match(r"\s*([A-Z_][A-Z0-9_]*)\s*:\s*('([^']*)'|true|false|-?[\d.]+)\s*,", line)
        if mm:
            k, raw, s = mm.group(1), mm.group(2), mm.group(3)
            out[k] = s if s is not None else (raw == "true" if raw in ("true", "false") else float(raw))
    return out


def load_config(path: Path = CONFIG_TS, profile: str = "prudent") -> dict:
    """Lit GOLD_DEFAULTS puis le profil choisi (GOLD_PROFILES) dans config.ts,
    pour que le backtest et le bot aient exactement les mêmes réglages."""
    cfg = dict(FALLBACK)
    profile = (profile or "prudent").lower()
    if not path.exists():
        if profile != "prudent":
            raise SystemExit("config.ts introuvable : impossible de lire le profil " + profile)
        print("(config.ts introuvable : valeurs par défaut intégrées)", file=sys.stderr)
        return cfg
    body = path.read_text(encoding="utf-8")
    m = re.search(r"GOLD_DEFAULTS\s*=\s*\{(.*?)\n\};", body, re.S)
    cfg.update(_parse_block(m.group(1) if m else ""))
    profiles = re.search(r"GOLD_PROFILES[^=]*=\s*\{(.*?)\n\};", body, re.S)
    block = re.search(rf"\n\s*{re.escape(profile)}\s*:\s*\{{(.*?)\}},", profiles.group(1) if profiles else "", re.S)
    if block is None:
        if profile != "prudent":
            names = re.findall(r"\n\s{2}([a-z_]+)\s*:\s*\{", profiles.group(1) if profiles else "")
            raise SystemExit(f"Profil inconnu : {profile} (choix : {', '.join(names) or 'prudent'})")
    else:
        cfg.update(_parse_block(block.group(1)))
    cfg["PROFILE"] = profile
    return cfg


def apply_overrides(cfg: dict, pairs: list[str]) -> dict:
    out = dict(cfg)
    for p in pairs or []:
        if "=" not in p:
            raise SystemExit(f"--set attend CLE=VALEUR (reçu « {p} »)")
        k, v = p.split("=", 1)
        k = k.strip().upper().removeprefix("GOLD_")
        if k not in out or k == "PROFILE":
            raise SystemExit(f"Paramètre inconnu : {k}")
        d = out[k]
        out[k] = (v.lower() in ("1", "true", "oui", "yes")) if isinstance(d, bool) else (float(v) if isinstance(d, (int, float)) else v)
    return out


# ── Données ──────────────────────────────────────────────────────────────────

def load_csv(path: str) -> pd.DataFrame:
    """CSV M1 : colonne de temps (time/date/timestamp/datetime, ISO ou secondes/millisecondes UTC),
    open, high, low, close ; colonne `spread` facultative (en $). Prix médian ou bid."""
    df = pd.read_csv(path, sep=None, engine="python")
    df.columns = [c.strip().lower() for c in df.columns]
    tcol = next((c for c in ("time", "timestamp", "date", "datetime", "gmt time", "local time") if c in df.columns), None)
    if tcol is None or not {"open", "high", "low", "close"} <= set(df.columns):
        raise SystemExit(f"Colonnes attendues : time, open, high, low, close (trouvé : {list(df.columns)})")
    t = df[tcol]
    if np.issubdtype(t.dtype, np.number):
        unit = "ms" if t.iloc[0] > 1e11 else "s"
        idx = pd.to_datetime(t, unit=unit, utc=True)
    else:
        idx = pd.to_datetime(t, utc=True, dayfirst=False, format="mixed")
    out = pd.DataFrame({k: pd.to_numeric(df[k], errors="coerce") for k in ("open", "high", "low", "close")})
    if "spread" in df.columns:
        out["spread"] = pd.to_numeric(df["spread"], errors="coerce")
    out.index = idx
    out = out.dropna(subset=["open", "high", "low", "close"])
    out = out[~out.index.duplicated(keep="last")].sort_index()
    return out


def download_capital(start: str, end: str, dest: str, epic: str = "GOLD") -> pd.DataFrame:
    """Télécharge l'historique M1 depuis l'API Capital.com (identifiants dans les variables d'environnement
    CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD, CAPITAL_ENV). L'historique M1 disponible
    chez Capital.com est limité : pour plusieurs mois, préférez un export Dukascopy (voir README)."""
    key, ident, pwd = (os.environ.get(k) for k in ("CAPITAL_API_KEY", "CAPITAL_IDENTIFIER", "CAPITAL_PASSWORD"))
    if not (key and ident and pwd):
        raise SystemExit("Définissez CAPITAL_API_KEY, CAPITAL_IDENTIFIER et CAPITAL_PASSWORD.")
    host = "https://api-capital.backend-capital.com" if os.environ.get("CAPITAL_ENV") == "live" \
        else "https://demo-api-capital.backend-capital.com"
    base = f"{host}/api/v1"
    req = urllib.request.Request(f"{base}/session", method="POST",
                                 data=json.dumps({"identifier": ident, "password": pwd, "encryptedPassword": False}).encode(),
                                 headers={"X-CAP-API-KEY": key, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        tokens = {"CST": r.headers["CST"], "X-SECURITY-TOKEN": r.headers["X-SECURITY-TOKEN"]}

    rows = []
    t0, t1 = pd.Timestamp(start, tz="UTC"), pd.Timestamp(end, tz="UTC")
    step = pd.Timedelta(minutes=1000)
    cur = t0
    while cur < t1:
        nxt = min(cur + step, t1)
        url = (f"{base}/prices/{epic}?resolution=MINUTE&max=1000"
               f"&from={cur.strftime('%Y-%m-%dT%H:%M:%S')}&to={nxt.strftime('%Y-%m-%dT%H:%M:%S')}")
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=tokens), timeout=30) as r:
                prices = json.load(r).get("prices", [])
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")[:200]
            if "no.data" in msg or e.code == 404:
                prices = []          # week-end ou période hors historique
            else:
                raise SystemExit(f"Capital.com {e.code} : {msg}")
        for p in prices:
            mid = lambda q: (float(q["bid"]) + float(q.get("ask", q["bid"]))) / 2
            rows.append({
                "time": p.get("snapshotTimeUTC") or p["snapshotTime"],
                "open": mid(p["openPrice"]), "high": mid(p["highPrice"]),
                "low": mid(p["lowPrice"]), "close": mid(p["closePrice"]),
                "spread": float(p["closePrice"].get("ask", p["closePrice"]["bid"])) - float(p["closePrice"]["bid"]),
            })
        print(f"\r  {cur:%Y-%m-%d %H:%M} … {len(rows)} bougies", end="", file=sys.stderr)
        cur = nxt
        time.sleep(0.15)     # rester sous la limite de 10 requêtes/seconde
    print(file=sys.stderr)
    if not rows:
        raise SystemExit("Aucune bougie reçue : période trop ancienne pour l'API Capital.com ?")
    pd.DataFrame(rows).to_csv(dest, index=False)
    print(f"→ {len(rows)} bougies enregistrées dans {dest}", file=sys.stderr)
    return load_csv(dest)


def synthetic(days: int = 60, seed: int = 7) -> pd.DataFrame:
    """Marche aléatoire avec tendances, uniquement pour tester le script (aucune valeur prédictive)."""
    rng = np.random.default_rng(seed)
    idx = pd.date_range("2026-09-01", periods=days * 1440, freq="1min", tz="UTC")
    idx = idx[idx.dayofweek < 5]
    n = len(idx)
    # échelle calée sur des bougies M1 réelles de l'or (déc. 2026) : ATR(14) M1 ≈ 1,5 $
    drift = np.repeat(rng.normal(0, 0.05, n // 120 + 1), 120)[:n]   # régimes de tendance de 2 h
    close = 3780 + np.cumsum(drift + rng.normal(0, 0.9, n))
    open_ = np.r_[close[0], close[:-1]]
    wick = np.abs(rng.normal(0, 0.45, (2, n)))
    return pd.DataFrame({"open": open_, "high": np.maximum(open_, close) + wick[0],
                         "low": np.minimum(open_, close) - wick[1], "close": close}, index=idx)


# ── Indicateurs (identiques à gold/indicators.ts) ────────────────────────────

def ema(x: np.ndarray, p: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    if len(x) < p:
        return out
    k = 2 / (p + 1)
    prev = x[:p].mean()
    out[p - 1] = prev
    for i in range(p, len(x)):
        prev = x[i] * k + prev * (1 - k)
        out[i] = prev
    return out


def rsi(x: np.ndarray, p: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    if len(x) <= p:
        return out
    d = np.diff(x)
    g = np.clip(d[:p], 0, None).mean()
    l = np.clip(-d[:p], 0, None).mean()
    out[p] = 100.0 if l == 0 else 100 - 100 / (1 + g / l)
    for i in range(p + 1, len(x)):
        di = d[i - 1]
        g = (g * (p - 1) + max(di, 0.0)) / p
        l = (l * (p - 1) + max(-di, 0.0)) / p
        out[i] = 100.0 if l == 0 else 100 - 100 / (1 + g / l)
    return out


def atr(h: np.ndarray, l: np.ndarray, c: np.ndarray, p: int) -> np.ndarray:
    out = np.full(len(c), np.nan)
    if len(c) <= p:
        return out
    pc = np.r_[c[0], c[:-1]]
    tr = np.maximum.reduce([h - l, np.abs(h - pc), np.abs(l - pc)])
    tr[0] = h[0] - l[0]
    prev = tr[1:p + 1].mean()
    out[p] = prev
    for i in range(p + 1, len(c)):
        prev = (prev * (p - 1) + tr[i]) / p
        out[i] = prev
    return out


# ── Pré-calculs vectorisés ───────────────────────────────────────────────────

def _to_min(s: str) -> int:
    h, _, m = s.strip().partition(":")
    return int(h) * 60 + int(m or 0)


@dataclass
class Prepared:
    t: np.ndarray            # ouverture de la bougie, ns UTC
    o: np.ndarray
    h: np.ndarray
    l: np.ndarray
    c: np.ndarray
    spread: np.ndarray
    atr: np.ndarray
    sig: np.ndarray          # +1 achat, -1 vente, 0 rien (décidé à la clôture de la bougie)
    window: np.ndarray       # entrée autorisée à la clôture de la bougie (horaires, annonces)
    day: np.ndarray          # jour de trading (date de Paris) de la clôture
    paris_min: np.ndarray
    stats: dict = field(default_factory=dict)


def prepare(df: pd.DataFrame, cfg: dict, spread: float) -> Prepared:
    o, h, l, c = (df[k].to_numpy(float) for k in ("open", "high", "low", "close"))
    sp = df["spread"].fillna(spread).to_numpy(float) if "spread" in df else np.full(len(df), spread)
    t = df.index.as_unit("ns").asi8
    decide = df.index + pd.Timedelta(minutes=1)                      # heure de la décision (clôture)

    # Tendance M5 : bougies reconstruites à partir du M1, uniquement celles clôturées à l'heure de la décision.
    m5 = df[["close"]].resample("5min", label="left", closed="left").last().dropna()
    c5 = m5["close"].to_numpy(float)
    f5, s5 = ema(c5, int(cfg["TREND_EMA_FAST"])), ema(c5, int(cfg["TREND_EMA_SLOW"]))
    m5_close = (m5.index + pd.Timedelta(minutes=5)).as_unit("ns").asi8
    k = np.searchsorted(m5_close, decide.as_unit("ns").asi8, side="right") - 1
    ok5 = k >= 0
    kk = np.where(ok5, k, 0)
    up = ok5 & (f5[kk] > s5[kk]) & (c5[kk] > f5[kk])
    down = ok5 & (f5[kk] < s5[kk]) & (c5[kk] < f5[kk])

    e20, e50 = ema(c, int(cfg["EMA_PULLBACK"])), ema(c, int(cfg["EMA_SUPPORT"]))
    r, a = rsi(c, int(cfg["RSI_PERIOD"])), atr(h, l, c, int(cfg["ATR_PERIOD"]))
    L = int(cfg["PULLBACK_LOOKBACK"])
    S = lambda x: pd.Series(x)
    prev_window = lambda x, f: getattr(S(x).rolling(L, min_periods=L), f)().shift(1).to_numpy()   # bougies i-L … i-1
    incl_window = lambda x, f: getattr(S(x).rolling(L + 1, min_periods=L + 1), f)().to_numpy()  # bougies i-L … i
    r_prev = np.r_[np.nan, r[:-1]]
    vol_ok = (a >= cfg["MIN_ATR"]) & (a <= cfg["MAX_ATR"])

    with np.errstate(invalid="ignore"):
        long_ = (up & vol_ok
                 & (prev_window((l <= e20).astype(float), "max") == 1)
                 & (incl_window(np.where(np.isnan(e50), np.nan, (c >= e50).astype(float)), "min") == 1)
                 & (prev_window(r, "min") <= cfg["RSI_LONG"])
                 & (c > e20) & (c > o) & (r > cfg["RSI_LONG"]) & (r > r_prev))
        short = (down & vol_ok
                 & (prev_window((h >= e20).astype(float), "max") == 1)
                 & (incl_window(np.where(np.isnan(e50), np.nan, (c <= e50).astype(float)), "min") == 1)
                 & (prev_window(r, "max") >= cfg["RSI_SHORT"])
                 & (c < e20) & (c < o) & (r < cfg["RSI_SHORT"]) & (r < r_prev))
    sig = np.where(long_, 1, np.where(short, -1, 0)).astype(np.int8)

    # Horaires de Paris (heure d'été / d'hiver gérée par le fuseau).
    paris = decide.tz_convert("Europe/Paris")
    wd = paris.dayofweek.to_numpy() + 1
    mins = (paris.hour * 60 + paris.minute).to_numpy()
    dom = paris.day.to_numpy()
    days = [int(x) for x in str(cfg["TRADE_DAYS"]).split(",") if x.strip()]
    win = np.isin(wd, days)
    if cfg["FRIDAY_STOP"]:
        win &= ~((wd == 5) & (mins >= _to_min(cfg["FRIDAY_STOP"])))
    sess = np.zeros(len(df), bool)
    for s in [x for x in str(cfg["SESSIONS_PARIS"]).split(",") if x.strip()]:
        a_, b_ = s.split("-")
        sess |= (mins >= _to_min(a_)) & (mins < _to_min(b_))
    win &= sess
    if cfg["NFP_AUTO"]:
        win &= ~((wd == 5) & (dom <= 7) & (mins >= 13 * 60) & (mins < 15 * 60))
    dn = decide.as_unit("ns").asi8
    w_ns = int(cfg["NEWS_WINDOW_MIN"] * 60e9)
    for s in [x.strip() for x in str(cfg["NEWS_BLACKOUTS"]).split(",") if x.strip()]:
        ts = pd.Timestamp(s)
        ts = (ts.tz_localize("UTC") if ts.tzinfo is None else ts.tz_convert("UTC")).as_unit("ns").value
        win &= ~(np.abs(dn - ts) <= w_ns)

    return Prepared(t=t, o=o, h=h, l=l, c=c, spread=sp, atr=a, sig=sig, window=win,
                    day=paris.normalize().tz_localize(None).to_numpy(), paris_min=mins,
                    stats={"m1": len(df), "m5": len(m5)})


# ── Simulation ───────────────────────────────────────────────────────────────

MIN_NS = 60_000_000_000


def simulate(P: Prepared, cfg: dict, capital: float, slippage: float, min_size: float = 0.01,
             start: int = 0, end: int | None = None) -> tuple[list[dict], pd.Series]:
    end = len(P.c) if end is None else end
    bal = capital
    trades: list[dict] = []
    eq_t, eq_v = [], []
    pos = None                    # position ouverte
    cur_day = None
    day_trades: list[dict] = []   # trades clôturés aujourd'hui (date de Paris)
    pv = cfg["POINT_VALUE"]
    dec = (str(min_size).split(".") + [""])[1]
    f = 10 ** len(dec)

    def close_pos(i: int, price: float, why: str, t_ns: int):
        nonlocal bal, pos
        pnl = (price - pos["entry"]) * pos["dir"] * pos["size"] * pv
        bal += pnl
        tr = {**pos, "exit": price, "exit_time": pd.Timestamp(t_ns, tz="UTC"), "reason": why, "pnl": pnl,
              "r_mult": pnl / pos["risk"] if pos["risk"] else 0.0, "balance": bal}
        trades.append(tr)
        day_trades.append({"time": t_ns, "pnl": pnl})
        pos = None

    for i in range(start, end):
        t_close = P.t[i] + MIN_NS
        half = P.spread[i] / 2
        if P.day[i] != cur_day:
            cur_day = P.day[i]
            day_trades = []

        # 1) Stop / take profit touchés pendant la bougie i (position ouverte avant cette bougie).
        if pos is not None and pos["bar"] < i:
            d = pos["dir"]
            # prix de sortie : bid pour un achat, ask pour une vente
            o_x, h_x, l_x = P.o[i] - d * half, P.h[i] - d * half, P.l[i] - d * half
            worst, best = (l_x, h_x) if d > 0 else (h_x, l_x)
            if (worst - pos["stop"]) * d <= 0:
                fill = o_x if (o_x - pos["stop"]) * d <= 0 else pos["stop"]
                close_pos(i, fill - d * slippage, "stop" if pos["stop_moved"] is False else "stop (entrée)", t_close)
            elif (best - pos["tp"]) * d >= 0:
                fill = o_x if (o_x - pos["tp"]) * d >= 0 else pos["tp"]
                close_pos(i, fill, "take profit", t_close)

        # 2) Passe cron à la clôture de la bougie i : gestion de la position ouverte.
        if pos is not None:
            d = pos["dir"]
            exit_px = P.c[i] - d * half
            if t_close - pos["open_ns"] >= cfg["MAX_HOLD_MIN"] * MIN_NS:
                close_pos(i, exit_px - d * slippage, "durée max", t_close)
            else:
                gain = (exit_px - pos["entry"]) * d
                be = pos["entry"] + d * cfg["BREAKEVEN_BUFFER"]
                already = (pos["stop"] - be) * d >= -1e-9
                if np.isfinite(P.atr[i]) and not already and gain >= cfg["BREAKEVEN_ATR"] * P.atr[i] and (exit_px - be) * d > 0:
                    pos["stop"] = be
                    pos["stop_moved"] = True
            eq_t.append(t_close); eq_v.append(bal)
            continue          # le bot ne cherche pas d'entrée tant qu'une position est ouverte

        eq_t.append(t_close); eq_v.append(bal)

        # 3) Recherche d'une entrée.
        if not P.window[i] or P.sig[i] == 0 or i + 1 >= end:
            continue
        if P.t[i + 1] - t_close > 2 * MIN_NS:      # marché fermé / trou de données : pas d'ordre
            continue
        pnl_day = sum(x["pnl"] for x in day_trades)
        if pnl_day <= -bal * cfg["MAX_DAILY_LOSS_PCT"] / 100 or len(day_trades) >= cfg["MAX_TRADES_DAY"]:
            continue
        streak = 0
        for x in reversed(day_trades):
            if x["pnl"] < 0: streak += 1
            else: break
        if streak >= cfg["MAX_CONSEC_LOSSES"]:
            continue
        if day_trades and t_close - day_trades[-1]["time"] < cfg["COOLDOWN_MIN"] * MIN_NS:
            continue
        if P.spread[i] > cfg["MAX_SPREAD"]:
            continue

        d = int(P.sig[i])
        vol = P.atr[i]
        stop_dist, tp_dist = cfg["SL_ATR"] * vol, cfg["TP_ATR"] * vol
        risk_amt = bal * cfg["RISK_PCT"] / 100
        size = np.floor(min(risk_amt / (stop_dist * pv), cfg["MAX_SIZE"]) * f) / f
        if size < min_size:
            continue
        j = i + 1
        entry = P.o[j] + d * (P.spread[j] / 2 + slippage)
        pos = {"dir": d, "size": size, "entry": entry, "bar": i, "open_ns": t_close,
               "open_time": pd.Timestamp(t_close, tz="UTC"),
               "stop": entry - d * stop_dist, "tp": entry + d * tp_dist, "stop_moved": False,
               "atr": vol, "risk": size * stop_dist * pv}
        # La bougie j est la première où le stop et le take profit peuvent être touchés : on la marque
        # comme « bar = i » pour que l'étape 1 la teste au tour suivant.

    if pos is not None:            # position encore ouverte à la fin des données
        close_pos(end - 1, P.c[end - 1] - pos["dir"] * P.spread[end - 1] / 2, "fin des données", P.t[end - 1] + MIN_NS)
    eq = pd.Series(eq_v, index=pd.to_datetime(eq_t, utc=True), dtype=float)
    return trades, eq


# ── Statistiques ─────────────────────────────────────────────────────────────

def metrics(trades: list[dict], eq: pd.Series, capital: float) -> dict:
    if not trades:
        return {"trades": 0}
    pnl = np.array([t["pnl"] for t in trades])
    wins, losses = pnl[pnl > 0], pnl[pnl < 0]
    curve = np.r_[capital, capital + np.cumsum(pnl)]
    peak = np.maximum.accumulate(curve)
    dd = (curve - peak) / peak
    daily = eq.resample("1D").last().dropna()
    dret = daily.pct_change().dropna()
    sharpe = float(dret.mean() / dret.std() * np.sqrt(252)) if len(dret) > 2 and dret.std() > 0 else float("nan")
    paris_days = eq.index.tz_convert("Europe/Paris").normalize()
    trading_days = len({d for d in paris_days.unique() if d.dayofweek < 5})
    per_day = pd.Series([t["open_time"].tz_convert("Europe/Paris").date() for t in trades]).value_counts().to_dict()
    return {
        "trades": len(trades),
        "trades_par_jour": round(len(trades) / max(trading_days, 1), 1),
        "trades_par_jour_max": int(max(per_day.values(), default=0)),
        "taux_reussite_%": round(100 * len(wins) / len(pnl), 1),
        "profit_factor": round(wins.sum() / -losses.sum(), 2) if len(losses) else float("inf"),
        "gain_moyen": round(wins.mean(), 2) if len(wins) else 0.0,
        "perte_moyenne": round(losses.mean(), 2) if len(losses) else 0.0,
        "esperance_R": round(float(np.mean([t["r_mult"] for t in trades])), 3),
        "resultat_net": round(pnl.sum(), 2),
        "rendement_%": round(100 * pnl.sum() / capital, 2),
        "drawdown_max_%": round(100 * dd.min(), 2),
        "sharpe_journalier_annualise": round(sharpe, 2),
        "pertes_consecutives_max": int(max((len(list(g)) for k, g in itertools.groupby(pnl < 0) if k), default=0)),
        "sorties": pd.Series([t["reason"] for t in trades]).value_counts().to_dict(),
    }


def print_report(title: str, m: dict):
    print(f"\n═══ {title} ═══")
    if not m.get("trades"):
        print("Aucun trade sur la période.")
        return
    labels = {
        "trades": "Trades", "trades_par_jour": "Trades / jour (moyenne)", "trades_par_jour_max": "Trades sur la meilleure journée", "taux_reussite_%": "Taux de réussite (%)",
        "profit_factor": "Profit factor", "gain_moyen": "Gain moyen", "perte_moyenne": "Perte moyenne",
        "esperance_R": "Espérance par trade (en R)", "resultat_net": "Résultat net", "rendement_%": "Rendement (%)",
        "drawdown_max_%": "Drawdown max (%)", "sharpe_journalier_annualise": "Sharpe (annualisé)",
        "pertes_consecutives_max": "Pertes consécutives max", "sorties": "Sorties",
    }
    for k, v in m.items():
        print(f"  {labels.get(k, k):<30} {v}")


def verdict(m: dict) -> str:
    if not m.get("trades"):
        return "Pas assez de données."
    if m["trades"] < 100:
        return f"⚠️  Seulement {m['trades']} trades : échantillon trop petit pour conclure (visez 100+)."
    if m["profit_factor"] >= 1.2 and m["esperance_R"] > 0.05:
        return "✅ Résultat encourageant. Confirmez en démo plusieurs semaines avant le réel."
    if m["profit_factor"] >= 1.0:
        return "➖ À peine rentable : les frais réels (spread variable, slippage) peuvent suffire à le rendre perdant."
    return "❌ Perdant sur cette période : ne pas passer en réel avec ces réglages."


# ── Optimisation avec validation hors échantillon ────────────────────────────

def optimize(df: pd.DataFrame, cfg: dict, args) -> dict:
    grid_sl = [0.8, 1.0, 1.2, 1.5, 2.0]
    grid_tp = [1.0, 1.5, 1.8, 2.5, 3.0]
    P = prepare(df, cfg, args.spread)        # le signal ne dépend pas de SL/TP : un seul pré-calcul
    split = int(len(P.c) * args.in_sample)
    split_day = pd.Timestamp(P.t[split], tz="UTC")
    print(f"\nOptimisation SL_ATR × TP_ATR sur {len(grid_sl) * len(grid_tp)} combinaisons.")
    print(f"In-sample : début → {split_day:%Y-%m-%d} | hors échantillon : {split_day:%Y-%m-%d} → fin")
    rows = []
    for sl, tp in itertools.product(grid_sl, grid_tp):
        c2 = {**cfg, "SL_ATR": sl, "TP_ATR": tp}
        tr, eq = simulate(P, c2, args.capital, args.slippage, args.min_size, 0, split)
        m = metrics(tr, eq, args.capital)
        rows.append({"SL_ATR": sl, "TP_ATR": tp, "trades": m.get("trades", 0), "pf": m.get("profit_factor", 0),
                     "R": m.get("esperance_R", 0), "ret_%": m.get("rendement_%", 0), "dd_%": m.get("drawdown_max_%", 0)})
    tab = pd.DataFrame(rows)
    ok = tab[tab.trades >= 30]
    print(tab.sort_values("R", ascending=False).head(10).to_string(index=False))
    if ok.empty:
        print("Moins de 30 trades in-sample pour toutes les combinaisons : impossible de choisir.")
        return cfg
    best = ok.sort_values("R", ascending=False).iloc[0]
    c2 = {**cfg, "SL_ATR": float(best.SL_ATR), "TP_ATR": float(best.TP_ATR)}
    tr, eq = simulate(P, c2, args.capital, args.slippage, args.min_size, split, None)
    m = metrics(tr, eq, args.capital)
    print_report(f"HORS ÉCHANTILLON avec SL_ATR={best.SL_ATR} TP_ATR={best.TP_ATR}", m)
    print("  " + verdict(m))
    if m.get("trades") and m["esperance_R"] < best.R / 2:
        print("  ⚠️  Nette dégradation hors échantillon : probable surapprentissage.")
    return c2


# ── Programme principal ──────────────────────────────────────────────────────

def main(argv=None):
    ap = argparse.ArgumentParser(description="Backtest du bot or (XAU/USD) de Bolt.new / Capital.com")
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--csv", help="fichier CSV de bougies M1 (lu, ou écrit avec --download-capital)")
    src.add_argument("--demo", action="store_true", help="données synthétiques pour tester le script")
    ap.add_argument("--download-capital", action="store_true", help="télécharger l'historique M1 depuis Capital.com vers --csv")
    ap.add_argument("--from", dest="start", help="date de début (AAAA-MM-JJ, UTC)")
    ap.add_argument("--to", dest="end", help="date de fin (AAAA-MM-JJ, UTC)")
    ap.add_argument("--capital", type=float, default=10_000, help="capital de départ (défaut 10000)")
    ap.add_argument("--spread", type=float, default=0.35, help="spread en $ si le CSV n'a pas de colonne spread (défaut 0.35)")
    ap.add_argument("--slippage", type=float, default=0.05, help="slippage en $ par exécution au marché (défaut 0.05)")
    ap.add_argument("--min-size", type=float, default=0.01, help="taille minimale Capital.com (défaut 0.01)")
    ap.add_argument("--profile", default="prudent", help="profil de config.ts : prudent (défaut) ou rapide")
    ap.add_argument("--set", action="append", default=[], metavar="CLE=VALEUR", help="surcharge un paramètre de config.ts")
    ap.add_argument("--config", default=str(CONFIG_TS), help="chemin de gold/config.ts")
    ap.add_argument("--optimize", action="store_true", help="optimise SL/TP in-sample puis vérifie hors échantillon")
    ap.add_argument("--in-sample", type=float, default=0.7, help="part in-sample pour --optimize (défaut 0.7)")
    ap.add_argument("--out", default="resultats", help="dossier de sortie (trades.csv, equity.csv, equity.png)")
    args = ap.parse_args(argv)

    cfg = apply_overrides(load_config(Path(args.config), args.profile), args.set)

    if args.demo:
        df = synthetic()
    elif args.download_capital:
        if not (args.start and args.end):
            raise SystemExit("--download-capital demande --from et --to")
        df = download_capital(args.start, args.end, args.csv, str(cfg["EPIC"]))
    else:
        df = load_csv(args.csv)
    if args.start:
        df = df[df.index >= pd.Timestamp(args.start, tz="UTC")]
    if args.end:
        df = df[df.index < pd.Timestamp(args.end, tz="UTC")]
    if len(df) < 2000:
        raise SystemExit(f"Seulement {len(df)} bougies : il en faut au moins quelques milliers.")

    print(f"Données : {len(df):_} bougies M1, du {df.index[0]:%Y-%m-%d %H:%M} au {df.index[-1]:%Y-%m-%d %H:%M} UTC".replace("_", " "))
    print(f"Coûts : spread {'du fichier' if 'spread' in df else f'{args.spread} $'}, slippage {args.slippage} $")
    print(f"Profil : {cfg.get('PROFILE', 'prudent')}")
    print("Paramètres : " + ", ".join(f"{k}={cfg[k]}" for k in
          ("SL_ATR", "TP_ATR", "BREAKEVEN_ATR", "MAX_HOLD_MIN", "RISK_PCT", "MAX_TRADES_DAY", "SESSIONS_PARIS")))

    if args.optimize:
        cfg = optimize(df, cfg, args)

    t0 = time.time()
    P = prepare(df, cfg, args.spread)
    trades, eq = simulate(P, cfg, args.capital, args.slippage, args.min_size)
    m = metrics(trades, eq, args.capital)
    print_report("PÉRIODE COMPLÈTE", m)
    print("  " + verdict(m))
    print(f"  (calcul : {time.time() - t0:.1f} s)")

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    if trades:
        tdf = pd.DataFrame(trades).drop(columns=["bar", "open_ns", "stop_moved"])
        tdf.to_csv(out / "trades.csv", index=False)
        tdf["heure_paris"] = tdf["open_time"].dt.tz_convert("Europe/Paris").dt.hour
        by_h = tdf.groupby("heure_paris")["pnl"].agg(["count", "sum", "mean"]).round(2)
        print("\nRésultat par heure d'entrée (Paris) :")
        print(by_h.to_string())
        tdf["mois"] = tdf["open_time"].dt.strftime("%Y-%m")
        print("\nRésultat par mois :")
        print(tdf.groupby("mois")["pnl"].agg(["count", "sum"]).round(2).to_string())
    eq.resample("1h").last().dropna().to_csv(out / "equity.csv", header=["solde"])
    (out / "resume.json").write_text(json.dumps({"parametres": cfg, "resultats": m}, indent=2, ensure_ascii=False, default=str))
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(11, 4))
        eq.resample("1h").last().dropna().plot(ax=ax, color="#b8860b", lw=1.2)
        ax.set_title("Bot or : évolution du solde")
        ax.set_ylabel("Solde")
        ax.grid(alpha=.3)
        fig.tight_layout()
        fig.savefig(out / "equity.png", dpi=130)
        print(f"\nFichiers : {out}/trades.csv, equity.csv, equity.png, resume.json")
    except ImportError:
        print(f"\nFichiers : {out}/trades.csv, equity.csv, resume.json (installez matplotlib pour le graphique)")
    return m


if __name__ == "__main__":
    main()
