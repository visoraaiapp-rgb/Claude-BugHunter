export interface Candle {
  time: number;   // ms UTC (ouverture de la bougie)
  open: number;
  high: number;
  low: number;
  close: number;
}

/** EMA classique, initialisée sur la SMA des `period` premières valeurs. */
export function ema(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length < period) return out;
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** MACD : ligne = EMA rapide − EMA lente ; signal = EMA de la ligne. */
export function macd(values: number[], fast: number, slow: number, signal: number) {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line = values.map((_, i) => f[i] - s[i]);           // NaN tant que l'EMA lente n'existe pas
  const start = slow - 1;
  const sig = new Array<number>(values.length).fill(NaN);
  if (values.length > start) {
    const part = ema(line.slice(start), signal);
    part.forEach((v, j) => { sig[start + j] = v; });
  }
  return { line, signal: sig };
}
