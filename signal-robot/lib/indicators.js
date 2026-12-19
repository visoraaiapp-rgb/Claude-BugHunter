// Indicateurs techniques (fonctions pures). Chaque fonction renvoie un tableau
// de même longueur que l'entrée, avec NaN tant que la période n'est pas remplie.

export function sma(v, n) {
  const out = new Array(v.length).fill(NaN);
  let s = 0;
  for (let i = 0; i < v.length; i++) {
    s += v[i];
    if (i >= n) s -= v[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

export function ema(v, n) {
  const out = new Array(v.length).fill(NaN);
  const k = 2 / (n + 1);
  let prev = NaN;
  for (let i = 0; i < v.length; i++) {
    if (i === n - 1) {
      let s = 0;
      for (let j = 0; j < n; j++) s += v[j];
      prev = s / n;
    } else if (i >= n) {
      prev = v[i] * k + prev * (1 - k);
    }
    if (i >= n - 1) out[i] = prev;
  }
  return out;
}

/** Lissage de Wilder (RSI, ATR, ADX). */
function wilder(v, n, start = 0) {
  const out = new Array(v.length).fill(NaN);
  let prev = NaN;
  for (let i = start; i < v.length; i++) {
    const k = i - start;
    if (k === n - 1) {
      let s = 0;
      for (let j = start; j <= i; j++) s += v[j];
      prev = s / n;
    } else if (k >= n) {
      prev = (prev * (n - 1) + v[i]) / n;
    }
    if (k >= n - 1) out[i] = prev;
  }
  return out;
}

export function rsi(close, n = 14) {
  const up = [0], dn = [0];
  for (let i = 1; i < close.length; i++) {
    const d = close[i] - close[i - 1];
    up.push(Math.max(d, 0));
    dn.push(Math.max(-d, 0));
  }
  const au = wilder(up, n, 1), ad = wilder(dn, n, 1);
  return au.map((u, i) => (Number.isNaN(u) ? NaN : ad[i] === 0 ? 100 : 100 - 100 / (1 + u / ad[i])));
}

export function trueRange(h, l, c) {
  return h.map((hi, i) => (i === 0 ? hi - l[i] : Math.max(hi - l[i], Math.abs(hi - c[i - 1]), Math.abs(l[i] - c[i - 1]))));
}

export function atr(h, l, c, n = 14) {
  return wilder(trueRange(h, l, c), n);
}

export function macd(close, fast = 12, slow = 26, signal = 9) {
  const f = ema(close, fast), s = ema(close, slow);
  const line = f.map((x, i) => x - s[i]);
  const firstValid = line.findIndex((x) => !Number.isNaN(x));
  const sig = new Array(close.length).fill(NaN);
  if (firstValid >= 0) {
    const e = ema(line.slice(firstValid), signal);
    e.forEach((x, k) => { sig[firstValid + k] = x; });
  }
  return { line, signal: sig, hist: line.map((x, i) => x - sig[i]) };
}

export function bollinger(close, n = 20, mult = 2) {
  const mid = sma(close, n);
  const up = [], lo = [];
  for (let i = 0; i < close.length; i++) {
    if (Number.isNaN(mid[i])) { up.push(NaN); lo.push(NaN); continue; }
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (close[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / n);
    up.push(mid[i] + mult * sd);
    lo.push(mid[i] - mult * sd);
  }
  return { mid, up, lo };
}

/** Stochastique %K lissé et %D. */
export function stochastic(h, l, c, n = 14, smoothK = 3, smoothD = 3) {
  const raw = c.map((x, i) => {
    if (i < n - 1) return NaN;
    let hh = -Infinity, ll = Infinity;
    for (let j = i - n + 1; j <= i; j++) { hh = Math.max(hh, h[j]); ll = Math.min(ll, l[j]); }
    return hh === ll ? 50 : (100 * (x - ll)) / (hh - ll);
  });
  const k = smaNaN(raw, smoothK);
  return { k, d: smaNaN(k, smoothD) };
}

function smaNaN(v, n) {
  const first = v.findIndex((x) => !Number.isNaN(x));
  const out = new Array(v.length).fill(NaN);
  if (first < 0) return out;
  sma(v.slice(first), n).forEach((x, k) => { out[first + k] = x; });
  return out;
}

export function adx(h, l, c, n = 14) {
  const pdm = [0], ndm = [0];
  for (let i = 1; i < h.length; i++) {
    const upMove = h[i] - h[i - 1], dnMove = l[i - 1] - l[i];
    pdm.push(upMove > dnMove && upMove > 0 ? upMove : 0);
    ndm.push(dnMove > upMove && dnMove > 0 ? dnMove : 0);
  }
  const tr = trueRange(h, l, c);
  const atrW = wilder(tr, n, 1), p = wilder(pdm, n, 1), m = wilder(ndm, n, 1);
  const dx = atrW.map((a, i) => {
    if (Number.isNaN(a) || a === 0) return NaN;
    const pdi = (100 * p[i]) / a, ndi = (100 * m[i]) / a;
    return pdi + ndi === 0 ? 0 : (100 * Math.abs(pdi - ndi)) / (pdi + ndi);
  });
  const first = dx.findIndex((x) => !Number.isNaN(x));
  const out = new Array(h.length).fill(NaN);
  if (first >= 0) wilder(dx.slice(first), n).forEach((x, k) => { out[first + k] = x; });
  return out;
}

export function highest(v, n, i) {
  let m = -Infinity;
  for (let j = Math.max(0, i - n + 1); j <= i; j++) m = Math.max(m, v[j]);
  return m;
}

export function lowest(v, n, i) {
  let m = Infinity;
  for (let j = Math.max(0, i - n + 1); j <= i; j++) m = Math.min(m, v[j]);
  return m;
}
