#!/usr/bin/env python3
"""
Backtest du bot or (XAU/USD) — stratégie MACD en bougies de 1 heure,
même logique que gold/strategy.ts et gold/runTick.ts.

  * bougies regroupées en 1 h (le CSV peut être en M1, M5 ou H1) ;
  * signal à la clôture de chaque bougie de 1 h : le MACD (12, 26, 9) croise sa ligne de signal,
    dans le sens de l'EMA 200 (achat au-dessus, vente en dessous) ;
  * entrée à l'ouverture de la bougie suivante (le bot entre dans les 10 min qui suivent la clôture),
    au prix ask (achat) ou bid (vente), plus le slippage ;
  * stop à SL_PCT %, objectif à TP_PCT % du prix d'entrée, testés à l'intérieur de chaque bougie
    (le stop l'emporte si les deux sont touchés dans la même bougie ; exécution à l'ouverture si le prix
    saute par-dessus) ; clôture forcée au bout de MAX_HOLD_H heures ;
  * une seule position à la fois, garde-fous journaliers, filtre de spread et annonces identiques au bot.

Paramètres : lus dans ../gold/config.ts (mêmes valeurs que le bot), modifiables avec --set CLE=VALEUR.

Exemples :
  python3 backtest_or.py --csv xauusd_h1.csv
  python3 backtest_or.py --csv xauusd_m1.csv --from 2025-01-01 --set SL_PCT=0.5 --set TP_PCT=1
  python3 backtest_or.py --csv xauusd_h1.csv --optimize
  python3 backtest_or.py --download-capital --from 2026-01-01 --to 2026-12-01 --csv gold_capital_h1.csv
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
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
CONFIG_TS = HERE.parent / "gold" / "config.ts"
HOUR = pd.Timedelta(hours=1)

# Valeurs de secours si config.ts est introuvable (identiques à gold/config.ts).
FALLBACK = {
    "EPIC": "GOLD", "POINT_VALUE": 1,
    "MACD_FAST": 12, "MACD_SLOW": 26, "MACD_SIGNAL": 9, "TREND_EMA": 200, "ENTRY_WINDOW_MIN": 10,
    "SL_PCT": 0.7, "TP_PCT": 1.4, "MAX_HOLD_H": 48,
    "MAX_SPREAD": 1.0, "NEWS_BLACKOUTS": "", "NEWS_WINDOW_MIN": 30,
    "RISK_PCT": 0.5, "MAX_DAILY_LOSS_PCT": 2.0, "MAX_CONSEC_LOSSES": 4, "MAX_SIZE": 5,
}


# ── Configuration ────────────────────────────────────────────────────────────

def load_config(path: Path = CONFIG_TS) -> dict:
    """Lit GOLD_DEFAULTS (gold/config.ts) ou les paramètres d'un autre bot (--config ../dax/config.ts,
    ../silver/config.ts, ../bots/gbpusd.ts, ../bots/us100.ts ou ../bots/us500.ts),
    pour que le backtest et le bot aient les mêmes réglages."""
    cfg = dict(FALLBACK)
    if not path.exists():
        print("(config.ts introuvable : valeurs par défaut intégrées)", file=sys.stderr)
        return cfg
    body = path.read_text(encoding="utf-8")
    m = re.search(r"(?:GOLD|DAX|SILVER|GBPUSD|US100|US500)_DEFAULTS[^=\n]*=\s*\{(.*?)\n\};", body, re.S)
    for line in (m.group(1) if m else "").splitlines():
        mm = re.match(r"\s*([A-Z_][A-Z0-9_]*)\s*:\s*('([^']*)'|-?[\d.]+)\s*,", line)
        if mm:
            k, raw, s = mm.group(1), mm.group(2), mm.group(3)
            cfg[k] = s if s is not None else float(raw)
    return cfg


def apply_overrides(cfg: dict, pairs: list[str]) -> dict:
    out = dict(cfg)
    for p in pairs or []:
        if "=" not in p:
            raise SystemExit(f"--set attend CLE=VALEUR (reçu « {p} »)")
        k, v = p.split("=", 1)
        k = k.strip().upper().removeprefix("GOLD_").removeprefix("DAX_").removeprefix("SILVER_")
        for pre in ("GBPUSD_", "US100_", "US500_"):
            k = k.removeprefix(pre)
        if k not in out:
            raise SystemExit(f"Paramètre inconnu : {k}")
        out[k] = float(v) if isinstance(out[k], (int, float)) else v
    return out


# ── Données ──────────────────────────────────────────────────────────────────

def load_csv(path: str) -> pd.DataFrame:
    """CSV de bougies (M1, M5, H1… : regroupées en 1 h ensuite) : colonne de temps (time/date/timestamp/datetime, ISO ou secondes/millisecondes UTC),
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
    """Télécharge l'historique en bougies de 1 h depuis l'API Capital.com (identifiants dans les variables d'environnement
    CAPITAL_API_KEY, CAPITAL_IDENTIFIER, CAPITAL_PASSWORD, CAPITAL_ENV)."""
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
    step = pd.Timedelta(hours=1000)
    cur = t0
    while cur < t1:
        nxt = min(cur + step, t1)
        url = (f"{base}/prices/{epic}?resolution=HOUR&max=1000"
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


def to_hourly(df: pd.DataFrame) -> pd.DataFrame:
    """Regroupe en bougies de 1 h (horodatées à l'ouverture, comme Capital.com)."""
    agg = {"open": "first", "high": "max", "low": "min", "close": "last"}
    if "spread" in df:
        agg["spread"] = "mean"
    return df.resample("1h", label="left", closed="left").agg(agg).dropna(subset=["open", "close"])


def synthetic(days: int = 400, seed: int = 7) -> pd.DataFrame:
    """Marche aléatoire horaire avec tendances, uniquement pour tester le script (aucune valeur prédictive)."""
    rng = np.random.default_rng(seed)
    idx = pd.date_range("2025-10-01", periods=days * 24, freq="1h", tz="UTC")
    idx = idx[idx.dayofweek < 5]
    n = len(idx)
    drift = np.repeat(rng.normal(0, 0.6, n // 48 + 1), 48)[:n]      # régimes de tendance de 2 jours
    close = 3800 + np.cumsum(drift + rng.normal(0, 9, n))
    open_ = np.r_[close[0], close[:-1]]
    wick = np.abs(rng.normal(0, 4, (2, n)))
    return pd.DataFrame({"open": open_, "high": np.maximum(open_, close) + wick[0],
                         "low": np.minimum(open_, close) - wick[1], "close": close}, index=idx)


# ── Indicateurs (identiques à gold/indicators.ts) ────────────────────────────

def ema(x: np.ndarray, p: int) -> np.ndarray:
    """EMA amorcée par la moyenne simple des p premières valeurs finies ; NaN avant."""
    x = np.asarray(x, float)
    out = np.full(len(x), np.nan)
    ok = np.flatnonzero(np.isfinite(x))
    if len(ok) < p:
        return out
    s = ok[0]
    if len(x) - s < p:
        return out
    k = 2 / (p + 1)
    out[s + p - 1] = x[s:s + p].mean()
    for i in range(s + p, len(x)):
        out[i] = x[i] * k + out[i - 1] * (1 - k)
    return out


def macd(x: np.ndarray, fast: int, slow: int, sig: int) -> tuple[np.ndarray, np.ndarray]:
    line = ema(x, fast) - ema(x, slow)
    return line, ema(line, sig)


def signals(h1: pd.DataFrame, cfg: dict) -> np.ndarray:
    """+1 / −1 à la clôture de la bougie i si le bot ouvrirait une position, sinon 0."""
    c = h1["close"].to_numpy(float)
    trend = ema(c, int(cfg["TREND_EMA"]))
    line, sig = macd(c, int(cfg["MACD_FAST"]), int(cfg["MACD_SLOW"]), int(cfg["MACD_SIGNAL"]))
    prev_l, prev_s = np.r_[np.nan, line[:-1]], np.r_[np.nan, sig[:-1]]
    ok = np.isfinite(trend) & np.isfinite(line) & np.isfinite(sig) & np.isfinite(prev_l) & np.isfinite(prev_s)
    with np.errstate(invalid="ignore"):
        up = ok & (prev_l <= prev_s) & (line > sig) & (c > trend)
        dn = ok & (prev_l >= prev_s) & (line < sig) & (c < trend)
    return np.where(up, 1, np.where(dn, -1, 0))


def news_times(cfg: dict) -> list[pd.Timestamp]:
    out = []
    for s in str(cfg.get("NEWS_BLACKOUTS") or "").split(","):
        s = s.strip()
        if s:
            t = pd.Timestamp(s)
            out.append(t.tz_localize("UTC") if t.tzinfo is None else t.tz_convert("UTC"))
    return out


# ── Simulation ───────────────────────────────────────────────────────────────

def simulate(h1: pd.DataFrame, cfg: dict, capital: float, spread: float, slippage: float,
             min_size: float = 0.01, start: int = 0, stop: int | None = None,
             sig: np.ndarray | None = None) -> tuple[list[dict], pd.Series]:
    """Rejoue le bot bougie par bougie entre les indices [start, stop[ de `h1`
    (`sig` : signaux imposés, pour les tests ; sinon calculés par `signals`)."""
    sig = signals(h1, cfg) if sig is None else sig
    t = h1.index
    o, hi, lo, c = (h1[k].to_numpy(float) for k in ("open", "high", "low", "close"))
    spr = h1["spread"].fillna(spread).to_numpy(float) if "spread" in h1 else np.full(len(h1), spread)
    stop = len(h1) if stop is None else stop
    news = news_times(cfg)
    news_win = pd.Timedelta(minutes=float(cfg["NEWS_WINDOW_MIN"]))
    sl_pct, tp_pct = float(cfg["SL_PCT"]) / 100, float(cfg["TP_PCT"]) / 100
    max_hold = int(round(float(cfg["MAX_HOLD_H"])))
    dec = len(str(min_size).split(".")[1]) if "." in str(min_size) else 0
    pv = float(cfg["POINT_VALUE"])

    balance = capital
    pos = None
    trades: list[dict] = []
    eq_t, eq_v = [t[start]], [balance]
    day_key, day_trades = None, []

    def close_pos(j: int, px: float, reason: str):
        nonlocal balance, pos
        exit_px = px - pos["dir"] * slippage
        pnl = (exit_px - pos["entry"]) * pos["dir"] * pos["size"] * pv
        balance += pnl
        trades.append({**{k: pos[k] for k in ("open_time", "dir", "entry", "stop", "target", "size")},
                       "close_time": t[j], "exit": round(exit_px, 2),
                       "pnl": round(pnl, 2), "r_mult": round(pnl / pos["risk"], 3) if pos["risk"] else 0.0,
                       "reason": reason, "bars": j - pos["bar"] + 1})
        day_trades.append(pnl)
        eq_t.append(t[j]); eq_v.append(balance)
        pos = None

    for j in range(max(start, 1), stop):
        bar_t = t[j]
        dk = bar_t.tz_convert("Europe/Paris").date()
        if dk != day_key:
            day_key, day_trades = dk, []
        half = spr[j] / 2

        # 1) durée maximale : le bot ferme au premier passage après MAX_HOLD_H heures
        if pos is not None and (bar_t - pos["open_time"]) >= max_hold * HOUR:
            close_pos(j, o[j] - pos["dir"] * half, "durée max")

        # 2) entrée sur le signal de la bougie précédente (si elle vient de se clôturer)
        d = int(sig[j - 1])
        if pos is None and d and t[j - 1] + HOUR == bar_t:
            daily = sum(day_trades)
            streak = 0
            for p in reversed(day_trades):
                if p < 0:
                    streak += 1
                else:
                    break
            blocked = (daily <= -balance * float(cfg["MAX_DAILY_LOSS_PCT"]) / 100
                       or streak >= int(cfg["MAX_CONSEC_LOSSES"])
                       or spr[j] > float(cfg["MAX_SPREAD"])
                       or any(abs(bar_t - n) <= news_win for n in news))
            if not blocked:
                entry = o[j] + d * (half + slippage)
                sd, td = entry * sl_pct, entry * tp_pct
                risk_amt = balance * float(cfg["RISK_PCT"]) / 100
                size = np.floor(min(risk_amt / (sd * pv), float(cfg["MAX_SIZE"])) * 10 ** dec) / 10 ** dec
                if size >= min_size:
                    pos = {"dir": d, "entry": round(entry, 2), "stop": round(entry - d * sd, 2),
                           "target": round(entry + d * td, 2), "size": float(size), "risk": sd * size * pv,
                           "open_time": bar_t, "bar": j}

        # 3) stop / objectif dans la bougie (prix bid pour un achat, ask pour une vente)
        if pos is not None:
            d, s_, tg = pos["dir"], pos["stop"], pos["target"]
            op, h_, l_ = o[j] - d * half, hi[j] - d * half, lo[j] - d * half
            if d == 1:
                if l_ <= s_:
                    close_pos(j, min(op, s_) if pos["bar"] != j else s_, "stop")
                elif h_ >= tg:
                    close_pos(j, max(op, tg) if pos["bar"] != j else tg, "objectif")
            else:
                if h_ >= s_:
                    close_pos(j, max(op, s_) if pos["bar"] != j else s_, "stop")
                elif l_ <= tg:
                    close_pos(j, min(op, tg) if pos["bar"] != j else tg, "objectif")

    if pos is not None:                       # position encore ouverte à la fin : clôturée au dernier cours
        j = stop - 1
        close_pos(j, c[j] - pos["dir"] * spr[j] / 2, "fin des données")
    eq_t.append(t[stop - 1]); eq_v.append(balance)
    eq = pd.Series(eq_v, index=pd.DatetimeIndex(eq_t), dtype=float)
    eq = eq[~eq.index.duplicated(keep="last")]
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
        return "✅ Résultat encourageant (à confirmer sur une autre période)."
    if m["profit_factor"] >= 1.0:
        return "➖ À peine rentable : les frais réels (spread variable, slippage) peuvent suffire à le rendre perdant."
    return "❌ Perdant sur cette période : ne pas trader ces réglages en réel."


# ── Optimisation avec validation hors échantillon ────────────────────────────

def optimize(h1: pd.DataFrame, cfg: dict, args) -> dict:
    grid_sl = [0.4, 0.5, 0.7, 1.0]
    grid_tp = [0.8, 1.0, 1.4, 2.0, 2.8]
    split = int(len(h1) * args.in_sample)
    print(f"\nOptimisation SL_PCT × TP_PCT sur {len(grid_sl) * len(grid_tp)} combinaisons.")
    print(f"In-sample : début → {h1.index[split]:%Y-%m-%d} | hors échantillon : {h1.index[split]:%Y-%m-%d} → fin")
    rows = []
    for sl, tp in itertools.product(grid_sl, grid_tp):
        tr, eq = simulate(h1, {**cfg, "SL_PCT": sl, "TP_PCT": tp}, args.capital, args.spread, args.slippage,
                          args.min_size, 0, split)
        m = metrics(tr, eq, args.capital)
        rows.append({"SL_PCT": sl, "TP_PCT": tp, "trades": m.get("trades", 0), "pf": m.get("profit_factor", 0),
                     "R": m.get("esperance_R", 0), "ret_%": m.get("rendement_%", 0), "dd_%": m.get("drawdown_max_%", 0)})
    tab = pd.DataFrame(rows)
    print(tab.sort_values("R", ascending=False).head(10).to_string(index=False))
    ok = tab[tab.trades >= 30]
    if ok.empty:
        print("Moins de 30 trades in-sample pour toutes les combinaisons : impossible de choisir.")
        return cfg
    best = ok.sort_values("R", ascending=False).iloc[0]
    c2 = {**cfg, "SL_PCT": float(best.SL_PCT), "TP_PCT": float(best.TP_PCT)}
    tr, eq = simulate(h1, c2, args.capital, args.spread, args.slippage, args.min_size, split, None)
    m = metrics(tr, eq, args.capital)
    print_report(f"HORS ÉCHANTILLON avec SL_PCT={best.SL_PCT} TP_PCT={best.TP_PCT}", m)
    print("  " + verdict(m))
    if m.get("trades") and m["esperance_R"] < best.R / 2:
        print("  ⚠️  Nette dégradation hors échantillon : probable surapprentissage.")
    return c2


# ── Programme principal ──────────────────────────────────────────────────────

def main(argv=None):
    ap = argparse.ArgumentParser(description="Backtest du bot or (XAU/USD) MACD 1 h — Bolt.new / Capital.com")
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--csv", help="fichier CSV de bougies M1/M5/H1 (lu, ou écrit avec --download-capital)")
    src.add_argument("--demo", action="store_true", help="données synthétiques pour tester le script")
    ap.add_argument("--download-capital", action="store_true", help="télécharger l'historique 1 h depuis Capital.com vers --csv")
    ap.add_argument("--from", dest="start", help="date de début (AAAA-MM-JJ, UTC)")
    ap.add_argument("--to", dest="end", help="date de fin (AAAA-MM-JJ, UTC)")
    ap.add_argument("--capital", type=float, default=10_000, help="capital de départ (défaut 10000)")
    ap.add_argument("--spread", type=float, default=0.35, help="spread en $ si le CSV n'a pas de colonne spread (défaut 0.35)")
    ap.add_argument("--slippage", type=float, default=0.10, help="slippage en $ par exécution au marché (défaut 0.10)")
    ap.add_argument("--min-size", type=float, default=0.01, help="taille minimale Capital.com (défaut 0.01)")
    ap.add_argument("--set", action="append", default=[], metavar="CLE=VALEUR", help="surcharge un paramètre de config.ts")
    ap.add_argument("--config", default=str(CONFIG_TS), help="chemin de gold/config.ts")
    ap.add_argument("--optimize", action="store_true", help="optimise SL/TP in-sample puis vérifie hors échantillon")
    ap.add_argument("--in-sample", type=float, default=0.7, help="part in-sample pour --optimize (défaut 0.7)")
    ap.add_argument("--out", default="resultats", help="dossier de sortie (trades.csv, equity.csv, equity.png)")
    args = ap.parse_args(argv)

    cfg = apply_overrides(load_config(Path(args.config)), args.set)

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
    h1 = to_hourly(df)
    need = int(cfg["TREND_EMA"]) + 300
    if len(h1) < need:
        raise SystemExit(f"Seulement {len(h1)} bougies de 1 h : il en faut au moins {need} (environ 2 mois).")

    print(f"Données : {len(h1):_} bougies 1 h, du {h1.index[0]:%Y-%m-%d %H:%M} au {h1.index[-1]:%Y-%m-%d %H:%M} UTC".replace("_", " "))
    print(f"Coûts : spread {'du fichier' if 'spread' in h1 else f'{args.spread} $'}, slippage {args.slippage} $")
    print("Paramètres : " + ", ".join(f"{k}={cfg[k]}" for k in
          ("MACD_FAST", "MACD_SLOW", "MACD_SIGNAL", "TREND_EMA", "SL_PCT", "TP_PCT", "MAX_HOLD_H", "RISK_PCT")))

    if args.optimize:
        cfg = optimize(h1, cfg, args)

    t0 = time.time()
    trades, eq = simulate(h1, cfg, args.capital, args.spread, args.slippage, args.min_size)
    m = metrics(trades, eq, args.capital)
    print_report("PÉRIODE COMPLÈTE", m)
    print("  " + verdict(m))
    print(f"  (calcul : {time.time() - t0:.1f} s)")

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    if trades:
        tdf = pd.DataFrame(trades)
        tdf.to_csv(out / "trades.csv", index=False)
        tdf["mois"] = tdf["open_time"].dt.strftime("%Y-%m")
        print("\nRésultat par mois :")
        print(tdf.groupby("mois")["pnl"].agg(["count", "sum"]).round(2).to_string())
        print("\nRésultat par sens :")
        print(tdf.groupby(tdf["dir"].map({1: "achat", -1: "vente"}))["pnl"].agg(["count", "sum", "mean"]).round(2).to_string())
    eq.to_csv(out / "equity.csv", header=["solde"])
    (out / "resume.json").write_text(json.dumps({"parametres": cfg, "resultats": m}, indent=2, ensure_ascii=False, default=str))
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(11, 4))
        eq.plot(ax=ax, color="#b8860b", lw=1.2, drawstyle="steps-post")
        ax.set_title("Bot or MACD 1 h : évolution du solde")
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
