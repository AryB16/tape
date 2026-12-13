import type { Series } from './series.ts';

/** Vertical mapping: price range → plot pixels. y grows downward. */
export interface PriceScale {
  min: number;
  max: number;
}

export function priceToY(p: number, ps: PriceScale, top: number, height: number): number {
  return top + ((ps.max - p) / (ps.max - ps.min)) * height;
}

export function yToPrice(y: number, ps: PriceScale, top: number, height: number): number {
  return ps.max - ((y - top) / height) * (ps.max - ps.min);
}

export interface AutoscaleResult {
  scale: PriceScale;
  /** true min/max of the visible wicks */
  dataMin: number;
  dataMax: number;
  /** true when robust mode clipped a wick on that side */
  clippedHigh: boolean;
  clippedLow: boolean;
}

export interface AutoscaleOptions {
  robust: boolean;
  /** fraction of the range added above and below */
  padding: number;
  /** a wick is an outlier if it reaches past the 95th/5th percentile by more than k typical candle ranges */
  k: number;
}

export const DEFAULT_AUTOSCALE: AutoscaleOptions = { robust: true, padding: 0.08, k: 8 };

/**
 * Fit the price range to bars [from, to) (indices into `s`).
 *
 * Strict mode: min(low) … max(high).
 * Robust mode: bodies (open/close) are always fully visible; wicks too, unless a wick sticks
 * out past the 95th percentile of highs (5th of lows) by more than k × the median candle
 * range. Such a wick is clipped at that bound and the renderer marks it. One bad print then
 * can't flatten the whole view, and nothing about where price opened or closed is hidden.
 */
export function autoscale(
  s: Series,
  from: number,
  to: number,
  extra: readonly number[] = [],
  opts: AutoscaleOptions = DEFAULT_AUTOSCALE,
): AutoscaleResult | null {
  from = Math.max(0, from);
  to = Math.min(s.length, to);
  const n = to - from;
  if (n <= 0) return null;

  let dataMin = Infinity;
  let dataMax = -Infinity;
  let bodyMin = Infinity;
  let bodyMax = -Infinity;
  for (let i = from; i < to; i++) {
    if (s.low[i] < dataMin) dataMin = s.low[i];
    if (s.high[i] > dataMax) dataMax = s.high[i];
    const bl = s.open[i] < s.close[i] ? s.open[i] : s.close[i];
    const bh = s.open[i] < s.close[i] ? s.close[i] : s.open[i];
    if (bl < bodyMin) bodyMin = bl;
    if (bh > bodyMax) bodyMax = bh;
  }
  for (const v of extra) {
    if (!Number.isFinite(v)) continue;
    if (v < bodyMin) bodyMin = v;
    if (v > bodyMax) bodyMax = v;
  }

  let lo = dataMin;
  let hi = dataMax;
  let clippedHigh = false;
  let clippedLow = false;
  if (opts.robust && n >= 8) {
    const highs = s.high.slice(from, to).sort((a, b) => a - b);
    const lows = s.low.slice(from, to).sort((a, b) => a - b);
    const ranges = new Array<number>(n);
    for (let i = 0; i < n; i++) ranges[i] = s.high[from + i] - s.low[from + i];
    ranges.sort((a, b) => a - b);
    const typical = Math.max(quantile(ranges, 0.5), Math.abs(quantile(highs, 0.5)) * 1e-6);
    const hiBound = Math.max(bodyMax, quantile(highs, 0.95) + opts.k * typical);
    const loBound = Math.min(bodyMin, quantile(lows, 0.05) - opts.k * typical);
    if (dataMax > hiBound) {
      hi = hiBound;
      clippedHigh = true;
    }
    if (dataMin < loBound) {
      lo = loBound;
      clippedLow = true;
    }
  }
  lo = Math.min(lo, bodyMin);
  hi = Math.max(hi, bodyMax);

  let range = hi - lo;
  if (!(range > 0)) {
    // flat: show ±0.1% (or ±1 for a zero price) so a single price isn't a divide by zero
    const half = Math.abs(hi) * 0.001 || 1;
    lo -= half;
    hi += half;
    range = hi - lo;
  }
  const pad = range * opts.padding;
  return {
    scale: { min: lo - pad, max: hi + pad },
    dataMin,
    dataMax,
    clippedHigh,
    clippedLow,
  };
}

/** Linear-interpolated quantile of a sorted array. */
export function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const i = Math.floor(pos);
  const f = pos - i;
  return i + 1 < sorted.length ? sorted[i] + (sorted[i + 1] - sorted[i]) * f : sorted[i];
}

/**
 * "Nice" tick values covering the scale: steps of 1, 2, 2.5, 5 × 10^k, about one every
 * `minGapPx` pixels.
 */
export function niceTicks(ps: PriceScale, heightPx: number, minGapPx = 48): { step: number; ticks: number[]; decimals: number } {
  const range = ps.max - ps.min;
  const maxTicks = Math.max(2, Math.floor(heightPx / minGapPx));
  const raw = range / maxTicks;
  const step = niceStep(raw);
  const ticks: number[] = [];
  const first = Math.ceil(ps.min / step) * step;
  for (let v = first, k = 0; v <= ps.max + step * 1e-9 && k < 1000; k++, v = first + k * step) {
    ticks.push(roundTo(v, step));
  }
  return { step, ticks, decimals: decimalsFor(step) };
}

export function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const exp = Math.floor(Math.log10(raw));
  const base = Math.pow(10, exp);
  const f = raw / base;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * base;
}

export function decimalsFor(step: number): number {
  if (step >= 1) return Number.isInteger(step) ? 0 : 1;
  // 0.25 → 2, 0.5 → 1, 0.01 → 2
  let d = 0;
  let v = step;
  while (d < 10 && Math.abs(Math.round(v) - v) > 1e-9) {
    v *= 10;
    d++;
  }
  return d;
}

function roundTo(v: number, step: number): number {
  const d = decimalsFor(step);
  return Number(v.toFixed(d));
}

/** Decimals that make sense for a price level (used for labels/legend). */
export function priceDecimals(price: number): number {
  const a = Math.abs(price);
  if (!Number.isFinite(a) || a === 0 || a >= 10) return 2;
  // 1–10 is where FX majors live (EUR/USD 1.0842): four decimals
  if (a >= 1) return 4;
  // below 1: keep four significant digits, so OHLC of a 0.00001234 coin don't all read the same
  return Math.min(12, Math.ceil(-Math.log10(a)) + 3);
}
