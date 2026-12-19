"""Télécharge l'historique public Binance (sans clé) pour le backtest.

Usage : python3 scripts/fetch-binance.py <dossier de sortie>
Écrit <MARCHÉ>_<UT>.json au format attendu par backtest-report.mjs.
PAXGUSDT sert de substitut à l'or, EURUSDT à l'EUR/USD.
"""
import json
import os
import sys
import time
import urllib.request

MARKETS = {"BTC": "BTCUSDT", "ETH": "ETHUSDT", "GOLD": "PAXGUSDT", "EURUSD": "EURUSDT"}
# unité de temps → (intervalle Binance, nombre de bougies)
TFS = {"M15": ("15m", 12000), "H1": ("1h", 9000), "H4": ("4h", 3000)}


def klines(symbol, interval, total):
    out, end = [], None
    while len(out) < total:
        url = f"https://data-api.binance.vision/api/v3/klines?symbol={symbol}&interval={interval}&limit=1000"
        if end:
            url += f"&endTime={end}"
        with urllib.request.urlopen(url, timeout=30) as r:
            batch = json.load(r)
        if not batch:
            break
        out = batch + out
        end = batch[0][0] - 1
        time.sleep(0.2)
    out = out[-total:]
    # la dernière bougie peut être en cours : on l'écarte
    return [
        {"time": k[0] // 1000, "open": float(k[1]), "high": float(k[2]), "low": float(k[3]), "close": float(k[4])}
        for k in out[:-1]
    ]


def main():
    dest = sys.argv[1]
    os.makedirs(dest, exist_ok=True)
    for name, sym in MARKETS.items():
        for tf, (interval, n) in TFS.items():
            data = klines(sym, interval, n)
            with open(os.path.join(dest, f"{name}_{tf}.json"), "w") as f:
                json.dump(data, f)
            print(f"{name} {tf} : {len(data)} bougies")


if __name__ == "__main__":
    main()
