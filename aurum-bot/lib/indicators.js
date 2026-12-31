// Indicateurs techniques (Wilder) calculés sur des bougies { t, o, h, l, c }.

/** Moyenne lissée de Wilder. */
function wilder(values, n) {
  const out = new Array(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    if (i < n) {
      sum += values[i];
      if (i === n - 1) out[i] = sum / n;
    } else {
      out[i] = (out[i - 1] * (n - 1) + values[i]) / n;
    }
  }
  return out;
}

export function atr(candles, n = 14) {
  const tr = candles.map((c, i) => (i === 0 ? c.h - c.l
    : Math.max(c.h - c.l, Math.abs(c.h - candles[i - 1].c), Math.abs(c.l - candles[i - 1].c))));
  return wilder(tr, n);
}

/** ADX + DI+ / DI- (directional movement index de Wilder). */
export function adx(candles, n = 14) {
  const len = candles.length;
  const tr = [0], pdm = [0], ndm = [0];
  for (let i = 1; i < len; i++) {
    const c = candles[i], p = candles[i - 1];
    const up = c.h - p.h, down = p.l - c.l;
    pdm.push(up > down && up > 0 ? up : 0);
    ndm.push(down > up && down > 0 ? down : 0);
    tr.push(Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c)));
  }
  const s = (arr) => wilder(arr.slice(1), n);
  const str = s(tr), spdm = s(pdm), sndm = s(ndm);
  const pdi = [NaN], ndi = [NaN], dx = [];
  for (let i = 0; i < str.length; i++) {
    const p = str[i] ? (100 * spdm[i]) / str[i] : NaN;
    const m = str[i] ? (100 * sndm[i]) / str[i] : NaN;
    pdi.push(p); ndi.push(m);
    dx.push(Number.isFinite(p) && p + m > 0 ? (100 * Math.abs(p - m)) / (p + m) : NaN);
  }
  // ADX = moyenne de Wilder des DX valides
  const adxArr = new Array(len).fill(NaN);
  const first = dx.findIndex(Number.isFinite);
  if (first >= 0) {
    const sm = wilder(dx.slice(first), n);
    sm.forEach((v, k) => { adxArr[first + k + 1] = v; });
  }
  return { adx: adxArr, pdi, ndi };
}

export function ema(values, n) {
  const k = 2 / (n + 1);
  const out = [];
  values.forEach((v, i) => out.push(i === 0 ? v : v * k + out[i - 1] * (1 - k)));
  return out;
}

/** Dernières valeurs utiles pour le radar de signal. */
export function snapshot(candles, n = 14) {
  if (!candles || candles.length < n * 3) return null;
  const a = adx(candles, n);
  const at = atr(candles, n);
  const closes = candles.map((c) => c.c);
  const e50 = ema(closes, 50);
  const i = candles.length - 1;
  return {
    adx: a.adx[i], pdi: a.pdi[i], ndi: a.ndi[i],
    atr: at[i],
    atrSlow: at.slice(-60).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0) / Math.min(60, at.length),
    ema50: e50[i], close: closes[i],
  };
}
