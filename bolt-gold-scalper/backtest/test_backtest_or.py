"""Tests du moteur de backtest : python3 -m unittest test_backtest_or.py"""
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backtest_or as bt  # noqa: E402

CFG = bt.load_config()
T0 = pd.Timestamp("2026-12-08 14:00", tz="UTC")   # mardi, 15:00 à Paris


def make(prices, sig_at=None, d=1, atr_val=1.0, spread=0.0, window=True, start=T0):
    """Bougies plates (o=h=l=c) sauf indication (o, h, l, c). Signal `d` sur la bougie `sig_at`."""
    n = len(prices)
    rows = [p if isinstance(p, tuple) else (p, p, p, p) for p in prices]
    o, h, l, c = (np.array([r[k] for r in rows], float) for k in range(4))
    t = (start + pd.to_timedelta(np.arange(n), unit="min")).as_unit("ns").asi8
    sig = np.zeros(n, np.int8)
    for i in ([sig_at] if isinstance(sig_at, int) else (sig_at or [])):
        sig[i] = d
    day = pd.DatetimeIndex(t).tz_localize("UTC").tz_convert("Europe/Paris").normalize().tz_localize(None).to_numpy()
    return bt.Prepared(t=t, o=o, h=h, l=l, c=c, spread=np.full(n, spread), atr=np.full(n, atr_val),
                       sig=sig, window=np.full(n, window), day=day, paris_min=np.zeros(n, int))


def run(P, **cfg):
    trades, _ = bt.simulate(P, {**CFG, **cfg}, 10_000, slippage=0.0)
    return trades


class TestSimulate(unittest.TestCase):
    def test_take_profit(self):
        # entrée à 100 (ouverture bougie 1), TP 101.8, touché bougie 3
        P = make([100, 100, (100, 100.5, 99.9, 100.4), (100.4, 102, 100.3, 101.9), 101.9], sig_at=0)
        tr = run(P)
        self.assertEqual(len(tr), 1)
        self.assertEqual(tr[0]["reason"], "take profit")
        self.assertAlmostEqual(tr[0]["exit"], 101.8)
        self.assertAlmostEqual(tr[0]["r_mult"], 1.5)

    def test_stop_prioritaire_si_les_deux_sont_touches(self):
        P = make([100, 100, (100, 102, 98, 100), 100], sig_at=0)
        tr = run(P)
        self.assertEqual(tr[0]["reason"], "stop")
        self.assertAlmostEqual(tr[0]["exit"], 98.8)
        self.assertAlmostEqual(tr[0]["r_mult"], -1.0)

    def test_gap_sous_le_stop_execute_a_l_ouverture(self):
        P = make([100, 100, (97, 97.5, 96.5, 97), 97], sig_at=0)
        tr = run(P)
        self.assertAlmostEqual(tr[0]["exit"], 97.0)
        self.assertLess(tr[0]["r_mult"], -1.0)

    def test_vente(self):
        P = make([100, 100, (100, 100.1, 98, 98.5), 98.5], sig_at=0, d=-1)
        tr = run(P)
        self.assertEqual(tr[0]["dir"], -1)
        self.assertEqual(tr[0]["reason"], "take profit")
        self.assertAlmostEqual(tr[0]["exit"], 98.2)

    def test_spread_paye_a_l_entree_et_a_la_sortie(self):
        P = make([100, 100, (100, 101, 100, 101), 101, 101], sig_at=0, spread=0.4,
                 atr_val=10)   # stop et TP loin : sortie en fin de données
        tr = run(P)
        self.assertAlmostEqual(tr[0]["entry"], 100.2)       # ask
        self.assertAlmostEqual(tr[0]["exit"], 100.8)        # bid

    def test_stop_au_prix_d_entree(self):
        # +1.2 $ ≥ 1 ATR à la clôture de la bougie 2 → stop à 100.1, puis retour à 99.5
        P = make([100, 100, (100, 101.2, 100, 101.2), (101.2, 101.2, 99.5, 99.5), 99.5], sig_at=0)
        tr = run(P)
        self.assertEqual(tr[0]["reason"], "stop (entrée)")
        self.assertAlmostEqual(tr[0]["exit"], 100.1)
        self.assertGreater(tr[0]["pnl"], 0)

    def test_duree_max(self):
        P = make([100] * 60, sig_at=0)
        tr = run(P)
        self.assertEqual(tr[0]["reason"], "durée max")
        held = (tr[0]["exit_time"] - tr[0]["open_time"]).total_seconds() / 60
        self.assertEqual(held, 45)

    def test_taille_selon_le_risque(self):
        P = make([100, 100, 100, 100], sig_at=0, atr_val=2.0)
        tr = run(P, MAX_SIZE=100)
        # 0,5 % de 10 000 = 50 ; stop = 1,2 × 2 = 2,4 $ → 20,83
        self.assertAlmostEqual(tr[0]["size"], 20.83)
        self.assertAlmostEqual(tr[0]["risk"], 20.83 * 2.4)

    def test_une_seule_position_et_pause_apres_cloture(self):
        prices = [100, 100, (100, 100, 98, 98.5)] + [98.5] * 10
        P = make(prices, sig_at=list(range(0, 12)))
        tr = run(P)
        # 1er trade arrêté sur la bougie 2 ; pause de 5 min ; le suivant part de la bougie 7 (ouverture 8)
        self.assertEqual(tr[0]["reason"], "stop")
        self.assertEqual(tr[1]["open_time"], pd.Timestamp(P.t[7] + bt.MIN_NS, tz="UTC"))

    def test_arret_apres_pertes_consecutives(self):
        # chaque trade perd : stop touché sur la bougie suivant l'entrée
        prices = []
        for _ in range(10):
            prices += [100, 100, (100, 100, 98, 100)] + [100] * 5
        P = make(prices, sig_at=list(range(len(prices))))
        tr = run(P, MAX_CONSEC_LOSSES=3, MAX_DAILY_LOSS_PCT=100)
        self.assertEqual(len(tr), 3)

    def test_hors_horaires(self):
        P = make([100, 100, (100, 102, 99.9, 102), 102], sig_at=0, window=False)
        self.assertEqual(run(P), [])

    def test_trou_de_donnees_pas_d_entree(self):
        P = make([100, 100, 100], sig_at=0)
        P.t[1:] += 60 * bt.MIN_NS     # 1 h de trou après la bougie signal
        self.assertEqual(run(P), [])


class TestIndicateurs(unittest.TestCase):
    def test_valeurs_identiques_au_bot(self):
        np.testing.assert_allclose(bt.ema(np.array([1, 2, 3, 4.]), 2)[1:], [1.5, 2.5, 3.5])
        self.assertEqual(bt.rsi(np.arange(1, 7, dtype=float), 3)[5], 100)
        c = np.full(30, 10.0)
        self.assertAlmostEqual(bt.atr(c + 0.3, c - 0.3, c, 14)[29], 0.6)

    def test_config_lue_depuis_config_ts(self):
        self.assertEqual(CFG["EPIC"], "GOLD")
        self.assertEqual(CFG["SL_ATR"], 1.2)
        self.assertIs(CFG["NFP_AUTO"], True)
        c = bt.apply_overrides(CFG, ["GOLD_TP_ATR=2.5", "NFP_AUTO=false"])
        self.assertEqual((c["TP_ATR"], c["NFP_AUTO"]), (2.5, False))

    def test_horaires_paris_et_nfp(self):
        idx = pd.DatetimeIndex([
            "2026-12-08 13:59", "2026-12-08 10:59", "2026-12-04 12:59", "2026-07-07 12:59", "2026-12-12 13:59",
        ], tz="UTC")  # décision à la minute suivante
        df = pd.DataFrame({"open": 1., "high": 1., "low": 1., "close": 1.}, index=idx)
        P = bt.prepare(df, CFG, 0.3)
        # mardi 15:00 ✓, mardi 12:00 ✗, 1er vendredi 14:00 (NFP) ✗, été 15:00 ✓, samedi ✗
        self.assertEqual(P.window.tolist(), [True, False, False, True, False])


if __name__ == "__main__":
    unittest.main()
