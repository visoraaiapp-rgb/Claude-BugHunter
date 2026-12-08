"""Tests du moteur de backtest MACD 1 h : python3 -m unittest test_backtest_or.py"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backtest_or as bt  # noqa: E402

CFG = bt.load_config()
T0 = pd.Timestamp("2026-12-08 10:00", tz="UTC")   # mardi


def make(prices, start=T0, spread=0.0):
    """Bougies de 1 h plates (o=h=l=c) sauf indication (o, h, l, c)."""
    rows = [p if isinstance(p, tuple) else (p, p, p, p) for p in prices]
    idx = pd.date_range(start, periods=len(rows), freq="1h")
    df = pd.DataFrame(rows, columns=["open", "high", "low", "close"], index=idx, dtype=float)
    df["spread"] = spread
    return df


def run(h1, sig_at=0, d=1, sigs=None, **cfg):
    sig = np.zeros(len(h1), int)
    for i in (sigs if sigs is not None else [sig_at]):
        sig[i] = d
    trades, _ = bt.simulate(h1, {**CFG, **cfg}, 10_000, spread=0.0, slippage=0.0, sig=sig)
    return trades


class TestConfig(unittest.TestCase):
    def test_lit_config_ts(self):
        self.assertEqual((CFG["SL_PCT"], CFG["TP_PCT"], CFG["MAX_HOLD_H"], CFG["TREND_EMA"]), (0.7, 1.4, 48, 200))
        self.assertEqual((CFG["MACD_FAST"], CFG["MACD_SLOW"], CFG["MACD_SIGNAL"]), (12, 26, 9))

    def test_lit_config_dax(self):
        c = bt.load_config(Path(__file__).resolve().parent.parent / "dax" / "config.ts")
        self.assertEqual((c["EPIC"], c["MAX_SPREAD"], c["SL_PCT"], c["TP_PCT"]), ("DE40", 4.0, 0.7, 1.4))
        self.assertEqual(bt.apply_overrides(c, ["DAX_RISK_PCT=0.25"])["RISK_PCT"], 0.25)

    def test_lit_config_argent(self):
        c = bt.load_config(Path(__file__).resolve().parent.parent / "silver" / "config.ts")
        self.assertEqual((c["EPIC"], c["MAX_SPREAD"], c["MAX_SIZE"]), ("SILVER", 0.05, 2000.0))

    def test_lit_config_gbpusd_us100_us500(self):
        bots = Path(__file__).resolve().parent.parent / "bots"
        for f, epic, spread in (("gbpusd.ts", "GBPUSD", 0.0003), ("us100.ts", "US100", 3.0), ("us500.ts", "US500", 1.2)):
            c = bt.load_config(bots / f)
            self.assertEqual((c["EPIC"], c["MAX_SPREAD"], c["SL_PCT"], c["TP_PCT"]), (epic, spread, 0.7, 1.4))
            self.assertEqual(bt.apply_overrides(c, [f"{epic}_RISK_PCT=0.25"])["RISK_PCT"], 0.25)

    def test_surcharges(self):
        c = bt.apply_overrides(CFG, ["GOLD_SL_PCT=0.5", "TP_PCT=1"])
        self.assertEqual((c["SL_PCT"], c["TP_PCT"]), (0.5, 1.0))
        with self.assertRaises(SystemExit):
            bt.apply_overrides(CFG, ["INCONNU=1"])


class TestIndicateurs(unittest.TestCase):
    def test_ema_et_macd(self):
        np.testing.assert_allclose(bt.ema(np.array([1, 2, 3, 4.]), 2)[1:], [1.5, 2.5, 3.5])
        line, sig = bt.macd(np.full(60, 100.0), 12, 26, 9)
        self.assertEqual(line[59], 0)
        self.assertTrue(np.isnan(sig[32]) and np.isfinite(sig[33]))

    def test_signal_croisement_dans_la_tendance(self):
        i = np.arange(600)
        for d in (1, -1):
            c = 4000 + d * i * 0.8 + np.sin(i / 6) * 12
            h1 = make(list(c))
            s = bt.signals(h1, CFG)
            self.assertTrue((s == d).any())
            self.assertFalse((s == -d).any())       # aucun signal contre la tendance
            self.assertTrue((s[:200] == 0).all())   # rien avant l'EMA 200

    def test_regroupement_en_1h(self):
        idx = pd.date_range(T0, periods=120, freq="1min")
        df = pd.DataFrame({"open": np.arange(120.), "high": np.arange(120.) + 1, "low": np.arange(120.) - 1,
                           "close": np.arange(120.) + .5}, index=idx)
        h1 = bt.to_hourly(df)
        self.assertEqual(len(h1), 2)
        self.assertEqual(list(h1.iloc[0]), [0, 60, -1, 59.5])


class TestSimulation(unittest.TestCase):
    def test_objectif(self):
        # signal à la clôture de la bougie 0 → entrée à 100 à l'ouverture de la bougie 1 ; objectif 101,4
        tr = run(make([100, 100, (100, 101.5, 99.9, 101.45), 101]))
        self.assertEqual(len(tr), 1)
        self.assertEqual(tr[0]["reason"], "objectif")
        self.assertAlmostEqual(tr[0]["exit"], 101.4)
        self.assertAlmostEqual(tr[0]["r_mult"], 2.0, places=2)

    def test_stop_prioritaire(self):
        tr = run(make([100, 100, (100, 102, 99, 100), 100]))
        self.assertEqual(tr[0]["reason"], "stop")
        self.assertAlmostEqual(tr[0]["exit"], 99.3)
        self.assertAlmostEqual(tr[0]["r_mult"], -1.0, places=2)

    def test_gap_sous_le_stop(self):
        tr = run(make([100, 100, (98, 98.5, 97.5, 98), 98]))
        self.assertAlmostEqual(tr[0]["exit"], 98.0)
        self.assertLess(tr[0]["r_mult"], -1.0)

    def test_vente(self):
        tr = run(make([100, 100, (100, 100.1, 98.5, 98.7), 98.7]), d=-1)
        self.assertEqual((tr[0]["dir"], tr[0]["reason"]), (-1, "objectif"))
        self.assertAlmostEqual(tr[0]["exit"], 98.6)

    def test_duree_max_48h(self):
        tr = run(make([100] * 60))
        self.assertEqual(tr[0]["reason"], "durée max")
        self.assertEqual(tr[0]["close_time"] - tr[0]["open_time"], pd.Timedelta(hours=48))

    def test_une_seule_position(self):
        # nouveaux signaux pendant la position : ignorés ; après la clôture : nouvelle entrée
        prices = [100] * 4 + [(100, 102, 100, 101.5)] + [101.5] * 4
        tr = run(make(prices), sigs=[0, 1, 2, 5])
        self.assertEqual(len(tr), 2)
        self.assertEqual(tr[1]["open_time"], T0 + pd.Timedelta(hours=6))

    def test_spread_et_taille(self):
        tr = run(make([4000, 4000, (4000, 4000, 3900, 3950), 3950], spread=0.5))
        t = tr[0]
        self.assertAlmostEqual(t["entry"], 4000.25)               # achat au prix ask
        self.assertLessEqual(t["size"] * (t["entry"] - t["stop"]), 50.01)   # 0,5 % de 10 000
        self.assertGreater(t["size"] * (t["entry"] - t["stop"]), 45)

    def test_spread_trop_large(self):
        self.assertEqual(run(make([100] * 4, spread=2.0)), [])

    def test_perte_max_du_jour(self):
        # 4 pertes d'affilée le même jour : la 5ᵉ entrée est refusée
        drop = (100, 100, 99, 99.5)
        prices = [100, 100, drop, 100, drop, 100, drop, 100, drop, 100, 100, 100]
        tr = run(make(prices, start=pd.Timestamp("2026-12-08 06:00", tz="UTC")), sigs=[0, 2, 4, 6, 8])
        self.assertEqual(len(tr), 4)
        self.assertTrue(all(t["reason"] == "stop" for t in tr))

    def test_annonce_bloque(self):
        tr = run(make([100] * 4), NEWS_BLACKOUTS="2026-12-08T11:10")
        self.assertEqual(tr, [])


class TestBoutEnBout(unittest.TestCase):
    def test_demo(self):
        h1 = bt.to_hourly(bt.synthetic(days=200))
        trades, eq = bt.simulate(h1, CFG, 10_000, 0.35, 0.1)
        self.assertGreater(len(trades), 20)
        m = bt.metrics(trades, eq, 10_000)
        self.assertAlmostEqual(eq.iloc[-1], 10_000 + sum(t["pnl"] for t in trades), places=2)
        self.assertEqual(m["trades"], len(trades))


if __name__ == "__main__":
    unittest.main()
